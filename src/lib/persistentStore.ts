// Tauri-backed replacement for localStorage with the same synchronous API.
//
// Tauri commands are async, but usePersistentState and other callers read
// synchronously, so all settings are loaded into an in-memory string cache at
// boot (initPersistentStore, awaited in main.tsx) and every read is served
// from it. Writes update the cache immediately and go to the Rust side
// (src-tauri/src/settings.rs) in batches; it saves the file shortly after, on
// an explicit flush, and when the app exits. Values are opaque strings, as
// with localStorage.

import { isTauri } from '@/lib/platform';

const MIGRATION_FLAG = '__migratedFromLocalStorage';
const THEME_MIGRATION_FLAG = '__migratedThemeKey_v1';
const OLD_DARK_MODE_KEY = 'devtool-dark-mode';
const THEME_KEY = 'devtool-theme';
const THEME_SHADOW_KEY = 'devtool-theme-shadow';

export type ThemePreference = 'light' | 'dark' | 'system';
const VALID_THEME_VALUES: ThemePreference[] = ['light', 'dark', 'system'];

const cache = new Map<string, string>();

/** What the Rust side had to do about a damaged settings file. */
export type SettingsRecovery = 'backup' | 'lost';
let recovery: SettingsRecovery | null = null;
/** Set when this launch could not read the settings file as it was. */
export function settingsRecovery(): SettingsRecovery | null {
  return recovery;
}

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(command, args);
}

/** Changes not handed to the Rust side yet; `null` removes the key. */
let pending: Record<string, unknown> = {};
let sending: Promise<void> | null = null;

/** Hands over everything pending, one batch at a time so that a later value
 *  can never be overtaken by an earlier one. */
async function send(): Promise<void> {
  await Promise.resolve(); // let the current burst of changes finish
  while (Object.keys(pending).length > 0) {
    const changes = pending;
    pending = {};
    try {
      await call<void>('settings_apply', { changes });
    } catch (e) {
      // Kept for the next change or flush to send again.
      pending = { ...changes, ...pending };
      console.error('[settings] could not save', e);
      break;
    }
  }
  sending = null;
}

function sendSoon(): Promise<void> {
  sending ??= send();
  return sending;
}

function queue(key: string, value: unknown): void {
  pending[key] = value;
  void sendSoon();
}

// Set once at the end of initPersistentStore, before any provider writes
// its defaults: `true` means the store was empty at boot (a new install).
let freshInstall = false;

async function migrateFromLocalStorage(saved: Record<string, unknown>): Promise<void> {
  if (saved[MIGRATION_FLAG]) return;

  const keys = Object.keys(localStorage).filter(
    (k) => k.startsWith('devtool-') || k.startsWith('devtool:')
  );
  for (const key of keys) {
    const value = localStorage.getItem(key);
    if (value === null) continue;
    saved[key] = value;
    queue(key, value);
  }
  queue(MIGRATION_FLAG, true);
  await flushPersistentStore();
  for (const key of keys) localStorage.removeItem(key);
}

// One-time migration of the boolean `devtool-dark-mode` key to the
// three-state `devtool-theme` key.
async function migrateThemeKey(saved: Record<string, unknown>): Promise<void> {
  if (saved[THEME_MIGRATION_FLAG]) return;

  const old = cache.get(OLD_DARK_MODE_KEY);
  const mapped: ThemePreference =
    old === 'true' ? 'dark' : old === 'false' ? 'light' : 'system';

  const existing = cache.get(THEME_KEY);
  const alreadyValid =
    typeof existing === 'string' &&
    (VALID_THEME_VALUES as string[]).includes(existing);

  if (!alreadyValid) {
    setThemePreference(mapped);
  }

  storageRemove(OLD_DARK_MODE_KEY);

  queue(THEME_MIGRATION_FLAG, true);
  await flushPersistentStore();
}

export async function initPersistentStore(): Promise<void> {
  // Web build: no Tauri IPC, and localStorage already works, so load it
  // into the cache and skip the store migrations.
  if (!isTauri) {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key === null) continue;
      const value = localStorage.getItem(key);
      if (value !== null) cache.set(key, value);
    }
    freshInstall = cache.size === 0;
    return;
  }

  const { entries: saved, recovered } = await call<{
    entries: Record<string, unknown>;
    recovered: SettingsRecovery | null;
  }>('settings_load');
  recovery = recovered;
  await migrateFromLocalStorage(saved);

  for (const [key, value] of Object.entries(saved)) {
    if (key === MIGRATION_FLAG || key === THEME_MIGRATION_FLAG) continue;
    if (typeof value === 'string') cache.set(key, value);
  }

  freshInstall = cache.size === 0;

  await migrateThemeKey(saved);
}

// True only for a new install. Use it for one-time defaults (onboarding,
// tool intros) so upgrades do not re-trigger first-run behavior.
export function wasFreshInstall(): boolean {
  return freshInstall;
}

/** Every key currently in the store (e.g. to clear one plugin's namespace). */
export function storageKeys(): string[] {
  return [...cache.keys()];
}

export function storageGet(key: string): string | null {
  return cache.has(key) ? cache.get(key)! : null;
}

// Set by an import just before it reloads the app: whatever the page still
// writes while it unloads (a tool's debounced save) must not overwrite what
// was imported. Never unset; the reload starts a fresh module.
let frozen = false;
export function freezeWrites(): void {
  frozen = true;
}

export function storageSet(key: string, value: string): void {
  if (frozen) return;
  cache.set(key, value);
  if (isTauri) queue(key, value);
  else try { localStorage.setItem(key, value); } catch { /* unavailable — cache is still authoritative for this session */ }
}

export function storageRemove(key: string): void {
  if (frozen) return;
  cache.delete(key);
  if (isTauri) queue(key, null);
  else try { localStorage.removeItem(key); } catch { /* unavailable */ }
}

export async function flushPersistentStore(): Promise<void> {
  if (isTauri) {
    await sendSoon();
    await call<void>('settings_flush');
  }
  // Web: storageSet already writes localStorage synchronously — nothing to flush.
}

export async function clearPersistentStore(): Promise<void> {
  cache.clear();
  if (isTauri) {
    await sending;
    pending = {};
    await call<void>('settings_clear');
    await call<void>('settings_flush');
  } else {
    try { localStorage.clear(); } catch { /* unavailable */ }
  }
}

// --- Theme preference (`devtool-theme`) ---
//
// Always use these two functions. setThemePreference also mirrors the value
// to localStorage (`devtool-theme-shadow`) so index.html's pre-React script
// can apply the theme before first paint; only that script reads the shadow.

export function setThemePreference(value: ThemePreference): void {
  if (!VALID_THEME_VALUES.includes(value)) {
    throw new Error(`Invalid theme preference: ${value}`);
  }
  storageSet(THEME_KEY, value);
  try {
    localStorage.setItem(THEME_SHADOW_KEY, value);
  } catch {
    // localStorage may be unavailable (some test environments); the store
    // write above is authoritative.
  }
}

export function getThemePreference(): ThemePreference {
  const raw = storageGet(THEME_KEY);
  if (raw === 'light' || raw === 'dark' || raw === 'system') return raw;
  // Missing or invalid value: write back a valid default.
  setThemePreference('system');
  return 'system';
}
