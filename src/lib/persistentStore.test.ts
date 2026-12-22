import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Stand-in for the Rust side (src-tauri/src/settings.rs), seeded by whatever
// `fakeStoreData` the test sets before calling `initPersistentStore()`.
let fakeStoreData: Record<string, unknown> = {};
let recovered: string | null = null;
let failApply = false;
let commands: string[] = [];

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (command: string, args?: { changes: Record<string, unknown> }) => {
    commands.push(command);
    if (command === 'settings_load') return { entries: { ...fakeStoreData }, recovered };
    if (command === 'settings_clear') fakeStoreData = {};
    if (command === 'settings_apply') {
      if (failApply) throw new Error('disk full');
      for (const [key, value] of Object.entries(args!.changes)) {
        if (value === null) delete fakeStoreData[key];
        else fakeStoreData[key] = value;
      }
    }
    return undefined;
  }),
}));

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  fakeStoreData = {};
  recovered = null;
  failApply = false;
  commands = [];
  // This file exercises persistentStore.ts's Tauri code path (the mocked
  // commands above) — `@/lib/platform`'s `isTauri` reads
  // `window.__TAURI_INTERNALS__` once at import time, so it has to be set
  // before the `import('./persistentStore')` in each test, and `platform.ts`
  // has to be freshly re-evaluated (via the vi.resetModules() above) to
  // actually pick it up. web-mode behavior (no Tauri) has its own tests below.
  (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {};
});

afterEach(() => {
  vi.restoreAllMocks();
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
});

describe('setThemePreference / getThemePreference', () => {
  it('defaults to "system" when nothing has ever been stored', async () => {
    const mod = await import('./persistentStore');
    expect(mod.getThemePreference()).toBe('system');
  });

  it('round-trips a valid value and mirrors it into the shadow localStorage key', async () => {
    const mod = await import('./persistentStore');
    mod.setThemePreference('dark');
    expect(mod.getThemePreference()).toBe('dark');
    expect(localStorage.getItem('devtool-theme-shadow')).toBe('dark');

    mod.setThemePreference('light');
    expect(mod.getThemePreference()).toBe('light');
    expect(localStorage.getItem('devtool-theme-shadow')).toBe('light');
  });

  it('throws on a value outside the enum', async () => {
    const mod = await import('./persistentStore');
    expect(() => mod.setThemePreference('blue' as unknown as 'light')).toThrow();
  });

  it('self-heals a corrupted stored value back to "system"', async () => {
    const mod = await import('./persistentStore');
    // Simulate a corrupted store value written outside the wrapper (e.g. a
    // future schema change gone wrong) by poking the cache directly.
    mod.storageSet('devtool-theme', 'not-a-real-theme');

    expect(mod.getThemePreference()).toBe('system');
    // Self-heal must persist, not just paper over the read.
    expect(mod.storageGet('devtool-theme')).toBe('system');
    expect(localStorage.getItem('devtool-theme-shadow')).toBe('system');
  });
});

describe('devtool-dark-mode -> devtool-theme migration (initPersistentStore)', () => {
  it('maps devtool-dark-mode="true" to "dark" and removes the old key', async () => {
    fakeStoreData = { 'devtool-dark-mode': 'true' };
    const mod = await import('./persistentStore');
    await mod.initPersistentStore();

    expect(mod.getThemePreference()).toBe('dark');
    expect(mod.storageGet('devtool-dark-mode')).toBeNull();
  });

  it('maps devtool-dark-mode="false" to "light"', async () => {
    fakeStoreData = { 'devtool-dark-mode': 'false' };
    const mod = await import('./persistentStore');
    await mod.initPersistentStore();

    expect(mod.getThemePreference()).toBe('light');
  });

  it('maps a missing devtool-dark-mode key to "system"', async () => {
    fakeStoreData = {};
    const mod = await import('./persistentStore');
    await mod.initPersistentStore();

    expect(mod.getThemePreference()).toBe('system');
  });

  it('maps a corrupt devtool-dark-mode value to "system"', async () => {
    fakeStoreData = { 'devtool-dark-mode': 'yes-please' };
    const mod = await import('./persistentStore');
    await mod.initPersistentStore();

    expect(mod.getThemePreference()).toBe('system');
  });

  it('does not overwrite an already-valid devtool-theme value', async () => {
    fakeStoreData = { 'devtool-dark-mode': 'true', 'devtool-theme': 'light' };
    const mod = await import('./persistentStore');
    await mod.initPersistentStore();

    expect(mod.getThemePreference()).toBe('light');
  });

  it('is a no-op once __migratedThemeKey_v1 has already been set', async () => {
    fakeStoreData = {
      'devtool-dark-mode': 'true',
      __migratedThemeKey_v1: true,
    };
    const mod = await import('./persistentStore');
    await mod.initPersistentStore();

    // Migration skipped entirely: old key untouched, new key never written
    // (falls back to the default via self-heal on read).
    expect(mod.storageGet('devtool-dark-mode')).toBe('true');
    expect(mod.getThemePreference()).toBe('system');
  });
});

describe('wasFreshInstall', () => {
  it('is true when the store was empty at boot', async () => {
    fakeStoreData = {};
    const mod = await import('./persistentStore');
    await mod.initPersistentStore();

    expect(mod.wasFreshInstall()).toBe(true);
  });

  it('is false when the store already had data at boot', async () => {
    fakeStoreData = { 'devtool-theme': 'dark' };
    const mod = await import('./persistentStore');
    await mod.initPersistentStore();

    expect(mod.wasFreshInstall()).toBe(false);
  });
});

describe('saving', () => {
  it('hands a burst of changes over as one batch with the latest values', async () => {
    const mod = await import('./persistentStore');
    await mod.initPersistentStore();
    commands = [];
    mod.storageSet('devtool:a', '1');
    mod.storageSet('devtool:a', '2');
    mod.storageSet('devtool:b', 'x');
    mod.storageRemove('devtool:b');
    await mod.flushPersistentStore();
    expect(commands).toEqual(['settings_apply', 'settings_flush']);
    expect(fakeStoreData['devtool:a']).toBe('2');
    expect('devtool:b' in fakeStoreData).toBe(false);
  });

  it('keeps changes that could not be handed over and sends them again', async () => {
    const mod = await import('./persistentStore');
    await mod.initPersistentStore();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    failApply = true;
    mod.storageSet('devtool:a', '1');
    await mod.flushPersistentStore();
    expect(fakeStoreData['devtool:a']).toBeUndefined();
    failApply = false;
    mod.storageSet('devtool:b', '2');
    await mod.flushPersistentStore();
    expect(fakeStoreData).toMatchObject({ 'devtool:a': '1', 'devtool:b': '2' });
  });

  it('says when the settings file had to be recovered', async () => {
    recovered = 'backup';
    const mod = await import('./persistentStore');
    await mod.initPersistentStore();
    expect(mod.settingsRecovery()).toBe('backup');
  });
});

// The `npm run dev`/`vite preview` path — no Tauri IPC bridge, so the
// `settings_load` command would throw before ever resolving (confirmed live: it
// blocked the whole app from rendering). Falls back to plain `localStorage`
// instead, which already works natively in a real browser.
describe('web mode (no Tauri)', () => {
  beforeEach(() => {
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  });

  it('reads whatever is already in localStorage into the cache at boot, without touching the Tauri store', async () => {
    localStorage.setItem('devtool-theme', 'dark');
    localStorage.setItem('devtool:some-tool:input', 'hello');
    const mod = await import('./persistentStore');
    await mod.initPersistentStore();

    expect(mod.storageGet('devtool-theme')).toBe('dark');
    expect(mod.storageGet('devtool:some-tool:input')).toBe('hello');
    expect(mod.wasFreshInstall()).toBe(false);
  });

  it('is a fresh install when localStorage is empty at boot', async () => {
    const mod = await import('./persistentStore');
    await mod.initPersistentStore();
    expect(mod.wasFreshInstall()).toBe(true);
  });

  it('storageSet/storageRemove write straight through to localStorage', async () => {
    const mod = await import('./persistentStore');
    await mod.initPersistentStore();

    mod.storageSet('devtool-theme', 'light');
    expect(localStorage.getItem('devtool-theme')).toBe('light');

    mod.storageRemove('devtool-theme');
    expect(localStorage.getItem('devtool-theme')).toBeNull();
    expect(mod.storageGet('devtool-theme')).toBeNull();
  });

  it('clearPersistentStore clears localStorage too', async () => {
    localStorage.setItem('devtool-theme', 'dark');
    const mod = await import('./persistentStore');
    await mod.initPersistentStore();

    await mod.clearPersistentStore();
    expect(localStorage.getItem('devtool-theme')).toBeNull();
    expect(mod.storageGet('devtool-theme')).toBeNull();
  });
});
