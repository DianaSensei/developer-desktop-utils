// The app's settings file, `<app_data>/app-settings.json`: every tool's saved
// state and the shell's preferences, as one JSON object of string values.
//
// Why not tauri-plugin-store, which this replaces:
// - It wrote the file in place. A crash or power cut mid-write left half a
//   file, which was then read as "empty" and overwritten: everything lost.
//   Here a save goes to a temporary file that is renamed over the old one,
//   and the last file that opened well is kept as a backup.
// - Its commands take a path from the webview, so any script there could
//   write JSON anywhere the user can, including the list of folders the Text
//   Editor may open (editor.rs). These commands name no file at all.
//
// Changes go to memory at once and to disk shortly after, so a burst of
// edits is one write; `RunEvent::Exit` saves what is left.

use std::collections::BTreeMap;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager, State};

const SETTINGS_FILE: &str = "app-settings.json";
/// The file as it was at the last launch that read it without trouble.
const BACKUP_FILE: &str = "app-settings.backup.json";
/// A file that could not be read is moved here rather than overwritten.
const DAMAGED_FILE: &str = "app-settings.damaged.json";
/// Secrets from versions before the encrypted vault (secrets_vault.rs).
const LEGACY_SECRETS_FILE: &str = "secrets.json";
const SAVE_DELAY: Duration = Duration::from_millis(300);

type Entries = BTreeMap<String, Value>;

/// What happened when the settings file turned out to be damaged.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Recovery {
    /// The backup was used: changes since the previous launch are gone.
    Backup,
    /// No usable backup: the app starts empty.
    Lost,
}

#[derive(Default)]
pub struct SettingsState {
    entries: Mutex<Option<Entries>>,
    /// Held while writing, so two saves cannot interleave.
    writing: Mutex<()>,
    dirty: AtomicBool,
    scheduled: AtomicBool,
}

#[derive(Serialize)]
pub struct LoadedSettings {
    entries: Entries,
    /// Set once, by the load that had to recover.
    recovered: Option<Recovery>,
}

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn parse(bytes: &[u8]) -> Option<Entries> {
    serde_json::from_slice(bytes).ok()
}

/// Reads the settings, falling back to the backup when the file is damaged.
/// A file that exists but cannot be opened is an error, not an empty store:
/// starting empty would end with it being overwritten.
fn read(dir: &Path) -> Result<(Entries, Option<Recovery>), String> {
    let path = dir.join(SETTINGS_FILE);
    let bytes = match std::fs::read(&path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok((Entries::new(), None)),
        Err(e) => return Err(format!("{}: {e}", path.display())),
    };
    let backup = dir.join(BACKUP_FILE);
    if let Some(entries) = parse(&bytes) {
        // Best effort: without a backup the app works as before.
        let _ = crate::private_file::replace(&backup, &bytes);
        return Ok((entries, None));
    }
    let _ = std::fs::rename(&path, dir.join(DAMAGED_FILE));
    match std::fs::read(&backup).ok().and_then(|bytes| parse(&bytes)) {
        Some(entries) => {
            write(dir, &entries)?;
            Ok((entries, Some(Recovery::Backup)))
        }
        None => Ok((Entries::new(), Some(Recovery::Lost))),
    }
}

fn write(dir: &Path, entries: &Entries) -> Result<(), String> {
    let bytes = serde_json::to_vec(entries).map_err(|e| e.to_string())?;
    crate::private_file::replace(&dir.join(SETTINGS_FILE), bytes).map_err(|e| e.to_string())
}

/// Applies changes; `null` removes a key.
fn apply(entries: &mut Entries, changes: Entries) {
    for (key, value) in changes {
        if value.is_null() {
            entries.remove(&key);
        } else {
            entries.insert(key, value);
        }
    }
}

/// Writes pending changes now. Also called when the app exits (main.rs).
pub fn save_now(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<SettingsState>();
    let _writing = state.writing.lock().map_err(|e| e.to_string())?;
    if !state.dirty.swap(false, Ordering::SeqCst) {
        return Ok(());
    }
    // Cloned so that changes are not held up while the disk is busy.
    let snapshot = state.entries.lock().map_err(|e| e.to_string())?.clone();
    let Some(entries) = snapshot else { return Ok(()) };
    let result = data_dir(app).and_then(|dir| write(&dir, &entries));
    if result.is_err() {
        // Still unsaved: the next change or the exit tries again.
        state.dirty.store(true, Ordering::SeqCst);
    }
    result
}

fn schedule_save(app: &AppHandle) {
    let state = app.state::<SettingsState>();
    state.dirty.store(true, Ordering::SeqCst);
    if state.scheduled.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(SAVE_DELAY).await;
        app.state::<SettingsState>().scheduled.store(false, Ordering::SeqCst);
        let saved = tauri::async_runtime::spawn_blocking(move || save_now(&app)).await;
        if let Ok(Err(e)) = saved {
            eprintln!("could not save the settings: {e}");
        }
    });
}

/// Everything saved, for the webview's in-memory copy. A page reload gets
/// what is in memory, which may be newer than the file.
#[tauri::command]
pub fn settings_load(app: AppHandle, state: State<'_, SettingsState>) -> Result<LoadedSettings, String> {
    let mut slot = state.entries.lock().map_err(|e| e.to_string())?;
    if let Some(entries) = slot.as_ref() {
        return Ok(LoadedSettings { entries: entries.clone(), recovered: None });
    }
    let (entries, recovered) = read(&data_dir(&app)?)?;
    *slot = Some(entries.clone());
    Ok(LoadedSettings { entries, recovered })
}

#[tauri::command]
pub fn settings_apply(app: AppHandle, state: State<'_, SettingsState>, changes: Entries) -> Result<(), String> {
    match state.entries.lock().map_err(|e| e.to_string())?.as_mut() {
        Some(entries) => apply(entries, changes),
        // Saving a few keys over a file nobody has read would drop the rest.
        None => return Err("settings are not loaded yet".into()),
    }
    schedule_save(&app);
    Ok(())
}

#[tauri::command(async)]
pub fn settings_flush(app: AppHandle) -> Result<(), String> {
    save_now(&app)
}

/// Empties the settings (dev mode's clean start).
#[tauri::command]
pub fn settings_clear(app: AppHandle, state: State<'_, SettingsState>) -> Result<(), String> {
    *state.entries.lock().map_err(|e| e.to_string())? = Some(Entries::new());
    schedule_save(&app);
    Ok(())
}

/// Secrets an old version left unencrypted, for the one-time move into the
/// vault (platform/secrets.ts). Empty when there are none.
#[tauri::command]
pub fn settings_legacy_secrets(app: AppHandle) -> Result<Entries, String> {
    let bytes = std::fs::read(data_dir(&app)?.join(LEGACY_SECRETS_FILE)).unwrap_or_default();
    Ok(parse(&bytes).unwrap_or_default())
}

/// Deletes that file, once its contents are in the vault.
#[tauri::command]
pub fn settings_legacy_secrets_done(app: AppHandle) -> Result<(), String> {
    match std::fs::remove_file(data_dir(&app)?.join(LEGACY_SECRETS_FILE)) {
        Err(e) if e.kind() != ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Dir(PathBuf);
    impl Dir {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(format!("devtool-settings-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
        fn put(&self, name: &str, text: &str) {
            std::fs::write(self.0.join(name), text).unwrap();
        }
        fn text(&self, name: &str) -> Option<String> {
            std::fs::read_to_string(self.0.join(name)).ok()
        }
    }
    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn entries(pairs: &[(&str, &str)]) -> Entries {
        pairs.iter().map(|(k, v)| (k.to_string(), Value::from(*v))).collect()
    }

    #[test]
    fn a_new_install_starts_empty() {
        let dir = Dir::new();
        assert_eq!(read(&dir.0).unwrap(), (Entries::new(), None));
    }

    #[test]
    fn a_save_is_read_back_and_backed_up() {
        let dir = Dir::new();
        let saved = entries(&[("devtool-theme", "dark"), ("devtool:json:input", "ạ\n\"x\"")]);
        write(&dir.0, &saved).unwrap();
        assert_eq!(read(&dir.0).unwrap(), (saved, None));
        assert_eq!(dir.text(BACKUP_FILE), dir.text(SETTINGS_FILE));
        // Nothing left behind by the write.
        assert_eq!(std::fs::read_dir(&dir.0).unwrap().count(), 2);
    }

    #[test]
    fn a_truncated_file_is_replaced_by_the_backup() {
        let dir = Dir::new();
        dir.put(BACKUP_FILE, r#"{"a":"1"}"#);
        for damaged in ["", r#"{"a":"1","b":"#, "[]"] {
            dir.put(SETTINGS_FILE, damaged);
            assert_eq!(read(&dir.0).unwrap(), (entries(&[("a", "1")]), Some(Recovery::Backup)), "{damaged:?}");
            assert_eq!(dir.text(DAMAGED_FILE).as_deref(), Some(damaged));
            assert_eq!(dir.text(SETTINGS_FILE).as_deref(), Some(r#"{"a":"1"}"#));
        }
    }

    #[test]
    fn a_damaged_file_without_a_backup_is_kept_and_reported() {
        let dir = Dir::new();
        dir.put(SETTINGS_FILE, "{");
        assert_eq!(read(&dir.0).unwrap(), (Entries::new(), Some(Recovery::Lost)));
        assert_eq!(dir.text(DAMAGED_FILE).as_deref(), Some("{"));
    }

    #[test]
    fn a_file_that_cannot_be_opened_is_not_an_empty_one() {
        let dir = Dir::new();
        std::fs::create_dir(dir.0.join(SETTINGS_FILE)).unwrap();
        assert!(read(&dir.0).is_err());
    }

    #[test]
    fn null_removes_a_key() {
        let mut all = entries(&[("a", "1"), ("b", "2")]);
        apply(&mut all, BTreeMap::from([("a".into(), Value::Null), ("c".into(), Value::Bool(true))]));
        assert_eq!(all, BTreeMap::from([("b".into(), Value::from("2")), ("c".into(), Value::Bool(true))]));
    }
}
