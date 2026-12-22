// Encrypted secret store for TOTP seeds, bearer tokens and similar values.
//
// Key model: data lives in `<app_data>/secrets.enc`, encrypted with
// AES-256-GCM. The 32-byte key is kept in the OS keychain (Keychain on
// macOS, Credential Manager on Windows, Secret Service on Linux), not next
// to the data.
//
// Fallback (fails open): when no keychain is available on first use (e.g. Linux
// without Secret Service), the key is stored in `<app_data>/secrets.key` with mode
// 0600. Anyone who can read the app data directory can then read the secrets
// (code in the webview cannot: it has no fs scope there); it only protects a
// copied `secrets.enc`. Failing closed would break 2FA and JWT tools on those
// machines. The active mode is reported by `secret_vault_status` and shown in
// Settings.
//
// The vault is never re-initialized automatically when it cannot be
// decrypted (e.g. the keychain entry was deleted, or access to it denied): no
// new key is made while a vault exists, and commands return an error instead.
// `secret_vault_reset` discards it on explicit user request.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use aes_gcm::aead::{Aead, KeyInit, Nonce};
use aes_gcm::Aes256Gcm;
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

const KEYRING_SERVICE: &str = "devtool";
const KEYRING_USER: &str = "secret-vault-key";
const VAULT_FILE: &str = "secrets.enc";
const KEY_FILE: &str = "secrets.key";
const KEY_LEN: usize = 32;
const NONCE_LEN: usize = 12;
const FORMAT_VERSION: u32 = 1;

/// Where the key comes from. Shown to the user because the two modes
/// protect very differently.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum KeyMode {
    /// Key stored in the OS keychain (preferred).
    Keychain,
    /// Key stored in a 0600 file next to the data.
    File,
}

#[derive(Debug, Serialize)]
pub struct VaultStatus {
    pub encrypted: bool,
    pub key_mode: KeyMode,
    /// `false` when a vault exists but cannot be opened: the keychain is
    /// locked or denied, or its entry was deleted or replaced.
    pub readable: bool,
    /// Why it cannot be opened.
    pub error: Option<String>,
}

#[derive(Serialize, Deserialize)]
struct VaultFile {
    version: u32,
    nonce: String,
    ciphertext: String,
}

type ResolvedKey = ([u8; KEY_LEN], KeyMode);

#[derive(Default)]
pub struct VaultState {
    /// `None` until first use; see `key_for` for why a failure is kept.
    key: Mutex<Option<Result<ResolvedKey, String>>>,
    // Held for the whole command, including key resolution: two first-time
    // writes racing could otherwise each create a different key and leave
    // `secrets.enc` encrypted with a key that no longer matches.
    write_lock: Mutex<()>,
}

fn random_bytes(len: usize) -> Result<Vec<u8>, String> {
    let mut buf = vec![0u8; len];
    getrandom::fill(&mut buf).map_err(|e| format!("Không lấy được số ngẫu nhiên từ hệ điều hành: {e}"))?;
    Ok(buf)
}

fn app_data(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn write_key_file(path: &Path, key: &[u8]) -> Result<(), String> {
    crate::private_file::write(path, BASE64.encode(key)).map_err(|e| e.to_string())
}

fn decode_key(raw: &str) -> Option<[u8; KEY_LEN]> {
    let bytes = BASE64.decode(raw.trim()).ok()?;
    <[u8; KEY_LEN]>::try_from(bytes.as_slice()).ok()
}

/// Returns the key, creating it if needed. Cached in state because keychain
/// access can be slow and the vault is used on every tool operation. A failure
/// is cached too: on macOS each keychain read may show a password prompt, and
/// the app reads many secrets at startup. `secret_vault_status` tries again.
fn key_for(app: &AppHandle, state: &VaultState) -> Result<ResolvedKey, String> {
    let mut slot = state.key.lock().map_err(|e| e.to_string())?;
    if slot.is_none() {
        *slot = Some(load_or_create_key(app));
    }
    slot.clone().unwrap_or_else(|| Err("Kho bí mật chưa có khoá".into()))
}

/// What the keychain answered.
enum KeychainRead {
    Found([u8; KEY_LEN]),
    /// The entry exists but does not hold a key.
    Malformed,
    /// The keychain works and has no entry.
    Missing,
    /// No Secret Service, locked, or access denied.
    Unavailable(String),
}

/// What is on disk under `VAULT_FILE`.
enum VaultOnDisk {
    None,
    Sealed(VaultFile),
    /// Present but unreadable or not a vault file; it must not be replaced.
    Unreadable,
}

#[derive(Debug, PartialEq, Eq)]
enum KeyChoice {
    Use([u8; KEY_LEN], KeyMode),
    CreateInKeychain,
    CreateInFile,
}

/// Decides which key to use. A new key is only ever made when there is no
/// vault yet: with one on disk, a new key would leave its contents unreadable
/// for good, while the old key may only be locked away for the moment.
fn choose_key(keychain: KeychainRead, file_key: Option<[u8; KEY_LEN]>, vault: &VaultOnDisk) -> Result<KeyChoice, String> {
    let opens = |key: &[u8; KEY_LEN]| matches!(vault, VaultOnDisk::Sealed(file) if open(key, file).is_ok());
    let file_choice = file_key.map(|key| KeyChoice::Use(key, KeyMode::File));
    let no_vault = matches!(vault, VaultOnDisk::None);

    match keychain {
        KeychainRead::Found(key) => match file_key {
            // The vault was written while the keychain was out of reach.
            Some(from_file) if !opens(&key) && opens(&from_file) => Ok(KeyChoice::Use(from_file, KeyMode::File)),
            _ => Ok(KeyChoice::Use(key, KeyMode::Keychain)),
        },
        // Reported rather than overwritten, which would make existing data
        // unreadable.
        KeychainRead::Malformed => Err(
            "Mục khoá trong keychain không hợp lệ. Xoá mục \"devtool / secret-vault-key\" \
             rồi mở lại app để tạo kho mới (dữ liệu bí mật cũ sẽ không đọc lại được)."
                .to_string(),
        ),
        KeychainRead::Missing if no_vault => Ok(KeyChoice::CreateInKeychain),
        KeychainRead::Missing => file_choice.ok_or_else(|| {
            "Có kho bí mật trên máy nhưng khoá của nó không còn trong keychain. \
             Dữ liệu cũ được giữ nguyên, app không tạo khoá mới đè lên."
                .to_string()
        }),
        KeychainRead::Unavailable(_) if no_vault => Ok(file_choice.unwrap_or(KeyChoice::CreateInFile)),
        KeychainRead::Unavailable(reason) => file_choice.ok_or_else(|| {
            format!(
                "Không đọc được khoá của kho bí mật từ keychain ({reason}). \
                 Mở khoá keychain hoặc cho phép DevTool truy cập rồi thử lại."
            )
        }),
    }
}

fn read_keychain(entry: &Result<keyring::Entry, keyring::Error>) -> KeychainRead {
    match entry.as_ref().map(keyring::Entry::get_password) {
        Ok(Ok(raw)) => decode_key(&raw).map_or(KeychainRead::Malformed, KeychainRead::Found),
        Ok(Err(keyring::Error::NoEntry)) => KeychainRead::Missing,
        Ok(Err(e)) => KeychainRead::Unavailable(e.to_string()),
        Err(e) => KeychainRead::Unavailable(e.to_string()),
    }
}

fn read_vault_file(path: &Path) -> VaultOnDisk {
    match std::fs::read_to_string(path) {
        Ok(raw) => serde_json::from_str(&raw).map_or(VaultOnDisk::Unreadable, VaultOnDisk::Sealed),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => VaultOnDisk::None,
        Err(_) => VaultOnDisk::Unreadable,
    }
}

fn load_or_create_key(app: &AppHandle) -> Result<ResolvedKey, String> {
    let dir = app_data(app)?;
    let key_path = dir.join(KEY_FILE);
    let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER);
    let file_key = std::fs::read_to_string(&key_path).ok().and_then(|raw| decode_key(&raw));

    let choice = choose_key(read_keychain(&entry), file_key, &read_vault_file(&dir.join(VAULT_FILE)))?;
    if let KeyChoice::Use(key, mode) = choice {
        return Ok((key, mode));
    }
    let raw = random_bytes(KEY_LEN)?;
    let key = <[u8; KEY_LEN]>::try_from(raw.as_slice()).map_err(|e| e.to_string())?;
    if choice == KeyChoice::CreateInKeychain
        && entry.is_ok_and(|e| e.set_password(&BASE64.encode(key)).is_ok())
    {
        return Ok((key, KeyMode::Keychain));
    }
    // No keychain, or it refused the write.
    write_key_file(&key_path, &key)?;
    Ok((key, KeyMode::File))
}

fn cipher(key: &[u8; KEY_LEN]) -> Result<Aes256Gcm, String> {
    Aes256Gcm::new_from_slice(key).map_err(|e| e.to_string())
}

fn nonce_of(bytes: &[u8]) -> Result<Nonce<Aes256Gcm>, String> {
    Nonce::<Aes256Gcm>::try_from(bytes).map_err(|_| format!("nonce phải dài đúng {NONCE_LEN} byte"))
}

type Entries = BTreeMap<String, String>;

/// Encrypts `entries` with a fresh nonce. Reusing a nonce with the same key
/// breaks GCM entirely.
fn seal(key: &[u8; KEY_LEN], entries: &Entries) -> Result<VaultFile, String> {
    let nonce = random_bytes(NONCE_LEN)?;
    let plain = serde_json::to_vec(entries).map_err(|e| e.to_string())?;
    let ciphertext = cipher(key)?
        .encrypt(&nonce_of(&nonce)?, plain.as_ref())
        .map_err(|e| e.to_string())?;
    Ok(VaultFile {
        version: FORMAT_VERSION,
        nonce: BASE64.encode(&nonce),
        ciphertext: BASE64.encode(&ciphertext),
    })
}

/// Decrypts a vault file. Fails if it was sealed with another key or modified.
fn open(key: &[u8; KEY_LEN], file: &VaultFile) -> Result<Entries, String> {
    if file.version != FORMAT_VERSION {
        return Err(format!(
            "Kho bí mật ở định dạng v{} còn bản app này đọc v{FORMAT_VERSION}",
            file.version
        ));
    }
    let nonce = BASE64.decode(&file.nonce).map_err(|e| e.to_string())?;
    let ciphertext = BASE64.decode(&file.ciphertext).map_err(|e| e.to_string())?;
    let plain = cipher(key)?
        .decrypt(&nonce_of(&nonce)?, ciphertext.as_ref())
        .map_err(|_| {
            "Không giải mã được kho bí mật bằng khoá hiện tại — nhiều khả năng mục trong keychain \
             đã bị xoá hoặc thay. Dữ liệu cũ không khôi phục được nếu không có khoá gốc."
                .to_string()
        })?;
    serde_json::from_slice(&plain).map_err(|e| e.to_string())
}

fn read_entries(app: &AppHandle, key: &[u8; KEY_LEN]) -> Result<Entries, String> {
    let path = app_data(app)?.join(VAULT_FILE);
    let raw = match std::fs::read_to_string(&path) {
        Ok(raw) => raw,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Entries::new()),
        // Not "empty": the next write would replace a vault that is only
        // unreadable right now.
        Err(e) => return Err(format!("Không đọc được kho bí mật: {e}")),
    };
    let file: VaultFile = serde_json::from_str(&raw).map_err(|e| format!("Kho bí mật hỏng: {e}"))?;
    open(key, &file)
}

fn write_entries(app: &AppHandle, key: &[u8; KEY_LEN], entries: &Entries) -> Result<(), String> {
    let json = serde_json::to_string(&seal(key, entries)?).map_err(|e| e.to_string())?;
    // Atomic, so a crash cannot leave a truncated vault.
    crate::private_file::replace(&app_data(app)?.join(VAULT_FILE), json).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn secret_vault_get(
    app: AppHandle,
    state: tauri::State<'_, VaultState>,
    key: String,
) -> Result<Option<String>, String> {
    let _guard = state.write_lock.lock().map_err(|e| e.to_string())?;
    let (k, _) = key_for(&app, &state)?;
    Ok(read_entries(&app, &k)?.get(&key).cloned())
}

#[tauri::command]
pub fn secret_vault_set(
    app: AppHandle,
    state: tauri::State<'_, VaultState>,
    key: String,
    value: String,
) -> Result<(), String> {
    let _guard = state.write_lock.lock().map_err(|e| e.to_string())?;
    let (k, _) = key_for(&app, &state)?;
    let mut entries = read_entries(&app, &k)?;
    entries.insert(key, value);
    write_entries(&app, &k, &entries)
}

#[tauri::command]
pub fn secret_vault_delete(
    app: AppHandle,
    state: tauri::State<'_, VaultState>,
    key: String,
) -> Result<(), String> {
    let _guard = state.write_lock.lock().map_err(|e| e.to_string())?;
    let (k, _) = key_for(&app, &state)?;
    let mut entries = read_entries(&app, &k)?;
    if entries.remove(&key).is_some() {
        write_entries(&app, &k, &entries)?;
    }
    Ok(())
}

#[tauri::command]
pub fn secret_vault_keys(app: AppHandle, state: tauri::State<'_, VaultState>) -> Result<Vec<String>, String> {
    let _guard = state.write_lock.lock().map_err(|e| e.to_string())?;
    let (k, _) = key_for(&app, &state)?;
    Ok(read_entries(&app, &k)?.into_keys().collect())
}

/// Clears all entries but keeps the key. Used by the frontend's dev mode.
#[tauri::command]
pub fn secret_vault_clear(app: AppHandle, state: tauri::State<'_, VaultState>) -> Result<(), String> {
    let _guard = state.write_lock.lock().map_err(|e| e.to_string())?;
    let (k, _) = key_for(&app, &state)?;
    write_entries(&app, &k, &Entries::new())
}

/// Deletes the vault and its key. Only for when the vault can no longer be
/// decrypted and the user accepts losing its contents.
#[tauri::command]
pub fn secret_vault_reset(app: AppHandle, state: tauri::State<'_, VaultState>) -> Result<(), String> {
    let _guard = state.write_lock.lock().map_err(|e| e.to_string())?;
    let dir = app_data(&app)?;
    let _ = std::fs::remove_file(dir.join(VAULT_FILE));
    let _ = std::fs::remove_file(dir.join(KEY_FILE));
    if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER) {
        let _ = entry.delete_credential();
    }
    *state.key.lock().map_err(|e| e.to_string())? = None;
    Ok(())
}

/// Also how the app tries again after a failure: the key is looked up anew
/// when the vault could not be opened (see `key_for`).
#[tauri::command]
pub fn secret_vault_status(app: AppHandle, state: tauri::State<'_, VaultState>) -> Result<VaultStatus, String> {
    let _guard = state.write_lock.lock().map_err(|e| e.to_string())?;
    let read = |resolved: &ResolvedKey| read_entries(&app, &resolved.0).map(|_| resolved.1);
    let mut result = key_for(&app, &state).and_then(|k| read(&k));
    if result.is_err() {
        *state.key.lock().map_err(|e| e.to_string())? = None;
        result = key_for(&app, &state).and_then(|k| read(&k));
    }
    Ok(VaultStatus {
        encrypted: true,
        key_mode: *result.as_ref().unwrap_or(&KeyMode::Keychain),
        readable: result.is_ok(),
        error: result.err(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key() -> [u8; KEY_LEN] {
        <[u8; KEY_LEN]>::try_from(random_bytes(KEY_LEN).unwrap().as_slice()).unwrap()
    }

    #[test]
    fn encrypt_then_decrypt_round_trips() {
        let k = key();
        let mut entries = Entries::new();
        entries.insert("2fa/accounts".into(), "JBSWY3DPEHPK3PXP".into());

        let restored = open(&k, &seal(&k, &entries).unwrap()).unwrap();
        assert_eq!(restored, entries);
    }

    #[test]
    fn ciphertext_does_not_contain_plaintext() {
        let k = key();
        let mut entries = Entries::new();
        entries.insert("2fa/accounts".into(), "JBSWY3DPEHPK3PXP".into());

        let file = seal(&k, &entries).unwrap();
        // Key names must not leak either: they reveal which plugins hold
        // secrets.
        assert!(!file.ciphertext.contains("JBSWY3DPEHPK3PXP"));
        assert!(!file.ciphertext.contains("2fa"));
    }

    #[test]
    fn wrong_key_cannot_decrypt() {
        let mut entries = Entries::new();
        entries.insert("a".into(), "b".into());
        let file = seal(&key(), &entries).unwrap();
        assert!(open(&key(), &file).is_err());
    }

    #[test]
    fn every_write_uses_a_new_nonce() {
        // Nonce reuse with the same key breaks GCM, so guard it with a test.
        let k = key();
        let entries = Entries::new();
        let a = seal(&k, &entries).unwrap();
        let b = seal(&k, &entries).unwrap();
        assert_ne!(a.nonce, b.nonce);
        assert_ne!(a.ciphertext, b.ciphertext);
    }

    #[test]
    fn tampered_ciphertext_is_rejected() {
        // GCM is authenticated: a modified byte must fail decryption.
        let k = key();
        let mut entries = Entries::new();
        entries.insert("a".into(), "b".into());
        let mut file = seal(&k, &entries).unwrap();

        let mut raw = BASE64.decode(&file.ciphertext).unwrap();
        raw[0] ^= 0xff;
        file.ciphertext = BASE64.encode(&raw);

        assert!(open(&k, &file).is_err());
    }

    #[test]
    fn unknown_format_version_is_rejected() {
        let k = key();
        let mut file = seal(&k, &Entries::new()).unwrap();
        file.version = FORMAT_VERSION + 1;
        assert!(open(&k, &file).is_err());
    }

    fn vault_sealed_with(k: &[u8; KEY_LEN]) -> VaultOnDisk {
        let mut entries = Entries::new();
        entries.insert("a".into(), "b".into());
        VaultOnDisk::Sealed(seal(k, &entries).unwrap())
    }

    fn unavailable() -> KeychainRead {
        KeychainRead::Unavailable("denied".into())
    }

    #[test]
    fn a_first_run_creates_a_key() {
        assert_eq!(choose_key(KeychainRead::Missing, None, &VaultOnDisk::None), Ok(KeyChoice::CreateInKeychain));
        assert_eq!(choose_key(unavailable(), None, &VaultOnDisk::None), Ok(KeyChoice::CreateInFile));
    }

    #[test]
    fn an_existing_vault_never_gets_a_new_key() {
        // The keychain entry is gone, or the user pressed Deny after an
        // update: both used to make a new key and strand the vault.
        for vault in [vault_sealed_with(&key()), VaultOnDisk::Unreadable] {
            assert!(choose_key(KeychainRead::Missing, None, &vault).is_err());
            assert!(choose_key(unavailable(), None, &vault).is_err());
            assert!(choose_key(KeychainRead::Malformed, None, &vault).is_err());
        }
    }

    #[test]
    fn the_key_that_opens_the_vault_is_used() {
        let (from_keychain, from_file) = (key(), key());
        let keychain = || KeychainRead::Found(from_keychain);
        assert_eq!(
            choose_key(keychain(), Some(from_file), &vault_sealed_with(&from_file)),
            Ok(KeyChoice::Use(from_file, KeyMode::File))
        );
        assert_eq!(
            choose_key(keychain(), Some(from_file), &vault_sealed_with(&from_keychain)),
            Ok(KeyChoice::Use(from_keychain, KeyMode::Keychain))
        );
        // The keychain became available after the vault was made without it.
        assert_eq!(
            choose_key(KeychainRead::Missing, Some(from_file), &vault_sealed_with(&from_file)),
            Ok(KeyChoice::Use(from_file, KeyMode::File))
        );
    }

    #[test]
    fn a_file_that_is_not_a_vault_is_not_taken_for_no_vault() {
        let path = std::env::temp_dir().join(format!("devtool-vault-{}", uuid::Uuid::new_v4()));
        assert!(matches!(read_vault_file(&path), VaultOnDisk::None));
        std::fs::write(&path, "{").unwrap();
        assert!(matches!(read_vault_file(&path), VaultOnDisk::Unreadable));
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn key_of_wrong_length_is_rejected() {
        assert!(decode_key(&BASE64.encode([0u8; 16])).is_none());
        assert!(decode_key("khong-phai-base64!!").is_none());
        assert!(decode_key(&BASE64.encode([0u8; KEY_LEN])).is_some());
    }
}
