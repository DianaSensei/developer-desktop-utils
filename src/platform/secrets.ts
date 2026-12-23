import { isTauri } from '@/lib/platform';
import { storageGet, storageRemove } from '@/lib/persistentStore';

/**
 * Secret storage, separate from the app's shared settings store.
 *
 * `persistentStore` loads all of `app-settings.json` into an in-memory cache
 * and writes it to disk in plaintext, so TOTP seeds, tokens and passwords
 * must not live there.
 *
 * - In Tauri: the encrypted Rust vault (`src-tauri/src/secrets_vault.rs`),
 *   AES-256-GCM with the key in the OS keychain. Per-plugin separation is
 *   enforced only by sdk.ts: any webview code can call `secret_vault_*`
 *   directly.
 * - On the web (`npm run dev`): an in-memory map. Not `localStorage`, which
 *   the web build mirrors into the shared cache, and not `sessionStorage`,
 *   which still writes the values in clear text where any script on the
 *   origin can read them (CodeQL js/clear-text-storage-of-sensitive-data).
 *   Secrets last until the page reloads; the web build is for development.
 *
 * Without a keychain the vault key falls back to a 0600 file; `vaultStatus()`
 * reports which mode is active so Settings can show it.
 */

/** Web-build fallback vault; lives only as long as the page. */
const webVault = new Map<string, string>();

/** Where the key comes from; see `KeyMode` in secrets_vault.rs. */
export type VaultKeyMode = 'keychain' | 'file';

export interface VaultStatus {
  encrypted: boolean;
  keyMode: VaultKeyMode;
  /** `false` when data exists but cannot be opened (see `error`). */
  readable: boolean;
  /** Why the vault cannot be opened, for display. */
  error: string | null;
}

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(command, args);
}

/** Vault key `<pluginId>/<key>`. Deliberately unlike the shared store's
 *  `devtool:` prefix, so a key copied to the wrong store stands out. */
export function vaultKey(pluginId: string, key: string): string {
  return `${pluginId}/${key}`;
}

export async function secretGet(pluginId: string, key: string): Promise<string | null> {
  const k = vaultKey(pluginId, key);
  if (!isTauri) return webVault.get(k) ?? null;
  return (await call<string | null>('secret_vault_get', { key: k })) ?? null;
}

export async function secretSet(pluginId: string, key: string, value: string): Promise<void> {
  const k = vaultKey(pluginId, key);
  if (!isTauri) {
    webVault.set(k, value);
    return;
  }
  await call<void>('secret_vault_set', { key: k, value });
}

export async function secretDelete(pluginId: string, key: string): Promise<void> {
  const k = vaultKey(pluginId, key);
  if (!isTauri) {
    webVault.delete(k);
    return;
  }
  await call<void>('secret_vault_delete', { key: k });
}

/** Key names (without the plugin prefix) this plugin holds. */
export async function secretKeys(pluginId: string): Promise<string[]> {
  const prefix = `${pluginId}/`;
  const all = isTauri
    ? await call<string[]>('secret_vault_keys')
    : [...webVault.keys()];
  return all
    .filter((k) => k.startsWith(prefix))
    .map((k) => k.slice(prefix.length))
    .sort((a, b) => (a < b ? -1 : 1));
}

/**
 * Current key mode, so Settings can state the protection in effect. Also
 * tries again to open a vault that could not be opened (e.g. the keychain was
 * locked at startup).
 */
export async function vaultStatus(): Promise<VaultStatus | null> {
  if (!isTauri) return null;
  const raw = await call<{ encrypted: boolean; key_mode: VaultKeyMode; readable: boolean; error?: string | null }>(
    'secret_vault_status',
  );
  return { encrypted: raw.encrypted, keyMode: raw.key_mode, readable: raw.readable, error: raw.error ?? null };
}

/** Deletes the vault and its key, so secrets can be saved again after the old
 *  ones became unreadable. Only on the user's explicit choice. */
export async function resetVault(): Promise<void> {
  if (!isTauri) {
    webVault.clear();
    return;
  }
  await call<void>('secret_vault_reset');
}

/** No-op: the vault writes to disk on every command. Kept as the call site
 *  used by the migration flow. */
export async function flushSecrets(): Promise<void> {}

/** Empties the vault. Used by main.tsx's dev reset alongside
 *  `clearPersistentStore()`. */
export async function clearSecrets(): Promise<void> {
  if (!isTauri) {
    webVault.clear();
    return;
  }
  await call<void>('secret_vault_clear');
}

/**
 * Shared-store keys that actually hold secrets, and where they belong.
 * Listed explicitly: matching on names like "secret" would miss some keys
 * and catch user input fields.
 */
const MIGRATIONS: ReadonlyArray<{ from: string; pluginId: string; key: string }> = [
  // TOTP/HOTP seeds: enough to generate the user's login codes.
  { from: 'devtool:2fa:accounts', pluginId: '2fa', key: 'accounts' },
  // Tokens pasted into the JWT debugger are usually real bearer tokens. The
  // debugger is now the JWT tab of `base64` (see VAULT_MOVES).
  { from: 'devtool:jwt:token', pluginId: 'base64', key: 'jwt:token' },
  // The API Client vault exists to hold values kept out of environments.
  { from: 'devtool:apiclient:vault', pluginId: 'api-client', key: 'vault' },
  // HMAC and AES keys typed into Encode·Hash·Encrypt. The pre-namespace key
  // comes first so the newer namespaced value wins when both exist.
  { from: 'devtool:hash:hmacKey', pluginId: 'base64', key: 'hmac-key' },
  { from: 'devtool:base64:hash:hmacKey', pluginId: 'base64', key: 'hmac-key' },
  { from: 'devtool:hash:key', pluginId: 'base64', key: 'aes-key' },
  { from: 'devtool:base64:hash:key', pluginId: 'base64', key: 'aes-key' },
  // The plaintext typed into the Encrypt tab.
  { from: 'devtool:hash:encryptInput', pluginId: 'base64', key: 'encrypt-input' },
  { from: 'devtool:base64:hash:encryptInput', pluginId: 'base64', key: 'encrypt-input' },
];

/**
 * Moves secrets from the shared store into the vault at startup. The source
 * is deleted after each successful copy, so re-running is a no-op and an
 * interrupted run resumes next time; no "migrated" flag is needed.
 */
export async function migrateSecretsFromSharedStore(): Promise<string[]> {
  // Not on the web: the web vault lives only in memory, so "moving" would
  // delete persistent data. It stays in place until the desktop app
  // migrates it.
  if (!isTauri) return [];

  const moved: string[] = [];
  for (const { from, pluginId, key } of MIGRATIONS) {
    const raw = storageGet(from);
    if (raw === null) continue;
    await secretSet(pluginId, key, raw);
    storageRemove(from);
    moved.push(from);
  }
  if (moved.length > 0) await flushSecrets();
  return moved;
}

/**
 * Vault entries whose owner changed: the JWT Debugger was its own `jwt`
 * plugin and is now the JWT tab of `base64`, keeping its keys under `jwt:`.
 */
const VAULT_MOVES: ReadonlyArray<{ from: [string, string]; to: [string, string] }> = [
  ...['token', 'hmac-secret', 'private-key', 'public-key'].map((k) => ({
    from: ['jwt', k] as [string, string],
    to: ['base64', `jwt:${k}`] as [string, string],
  })),
];

/**
 * Moves vault entries to their new owner at startup. The destination wins
 * when both exist; the source is deleted after each copy, so re-running is a
 * no-op. Desktop only, like the shared-store migration.
 */
export async function migrateVaultMoves(): Promise<string[]> {
  if (!isTauri) return [];
  const moved: string[] = [];
  for (const { from, to } of VAULT_MOVES) {
    const value = await secretGet(...from);
    if (value === null) continue;
    if ((await secretGet(...to)) === null) await secretSet(...to, value);
    await secretDelete(...from);
    moved.push(vaultKey(...from));
  }
  if (moved.length > 0) await flushSecrets();
  return moved;
}

/**
 * Moves secrets from the earlier unencrypted `secrets.json` into the
 * encrypted vault, then deletes that file. A no-op for new installs.
 */
export async function migrateSecretsFromPlainStore(): Promise<number> {
  // Same reason as above; the plain store only existed in Tauri builds.
  if (!isTauri) return 0;
  let moved = 0;
  const entries = await call<Record<string, unknown> | null>('settings_legacy_secrets');
  for (const [key, value] of Object.entries(entries ?? {})) {
    if (typeof value !== 'string') continue;
    await call<void>('secret_vault_set', { key, value });
    moved += 1;
  }
  // Only once every value is in the vault; a failure above leaves the file
  // for the next launch.
  if (moved > 0) await call<void>('settings_legacy_secrets_done');
  return moved;
}

let startupError: string | null = null;

/** Why the vault could not be opened when the app started, or null. */
export function vaultStartupError(): string | null {
  return startupError;
}

/**
 * All secret migrations, in order: the plain legacy vault first, then
 * leftovers in the shared store, then entries whose owning plugin changed.
 *
 * Never throws. Each step can run again, so one that fails is picked up at
 * the next launch; stopping startup here would leave a blank window with no
 * way to fix the vault from inside the app (StartupProblems.tsx offers one).
 */
export async function migrateSecrets(): Promise<void> {
  startupError = null;
  try {
    await migrateSecretsFromPlainStore();
    await migrateSecretsFromSharedStore();
    await migrateVaultMoves();
  } catch (e) {
    startupError = e instanceof Error ? e.message : String(e);
    console.error('[secrets] the vault could not be opened at startup', e);
  }
}

/** Test hook; there is no module state left to reset. */
export function __resetSecretsForTest(): void {}
