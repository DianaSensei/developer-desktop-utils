import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * Updates of a plugin by itself (`sdk.updates`) and the market-aware update
 * check behind them: a market install follows the market's catalog, because
 * a release manifest URL names its version and never changes.
 */

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));
const catalogMock = vi.fn();
vi.mock('@/lib/market', () => ({
  listMarkets: () => [{ id: 'official', label: 'Official', catalogUrl: 'https://example.com/catalog.json', builtin: true }],
  fetchMarketCatalog: (url: string) => catalogMock(url),
}));

const manifest = (version: string) => ({
  id: 'game',
  version,
  sdk: '^1.0.0',
  entry: `https://example.com/game-v${version}/bundle.mjs`,
  integrity: 'a'.repeat(64),
  label: 'Game',
  description: 'x',
  icon: 'dices',
  keywords: [],
  route: '/game',
  permissions: [],
  commands: [],
  hosts: [],
});
const OLD_URL = 'https://example.com/game-v0.4.0/manifest.json';
const NEW_URL = 'https://example.com/game-v0.5.0/manifest.json';
const installedRaw = { kind: 'plugin', manifest: manifest('0.4.0'), source_url: OLD_URL, bundle_path: '/b', installed_at: 1, market_id: 'official' };

async function load() {
  vi.resetModules();
  (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {};
  return { installer: await import('./installer'), self: await import('./selfUpdate') };
}

/** Rust answers: the install index, and each manifest by URL. */
function rust(manifests: Record<string, string>) {
  invokeMock.mockImplementation(async (cmd: string, args?: { url?: string }) => {
    if (cmd === 'artifact_installer_list') return [installedRaw];
    if (cmd === 'artifact_installer_fetch_manifest' && args?.url && manifests[args.url]) return { kind: 'plugin', ...manifest(manifests[args.url]) };
    throw new Error(`unexpected ${cmd} ${args?.url ?? ''}`);
  });
}

afterEach(() => {
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  invokeMock.mockReset();
  catalogMock.mockReset();
});

describe('market-aware update check', () => {
  it('a market install is compared with the catalog, not with its own (versioned) install URL', async () => {
    const { installer } = await load();
    catalogMock.mockResolvedValue([{ id: 'game', version: '0.5.0', pluginManifestUrl: NEW_URL, label: 'Game', description: 'x', keywords: [] }]);
    rust({ [OLD_URL]: '0.4.0', [NEW_URL]: '0.5.0' });
    const [record] = await installer.listInstalledPlugins();
    const r = await installer.checkForUpdate(record);
    expect(r.available).toBe(true);
    expect(r.remote?.version).toBe('0.5.0');
    expect(r.updateUrls).toEqual([NEW_URL]);
  });

  it('falls back to the install URL when the market cannot be read', async () => {
    const { installer } = await load();
    catalogMock.mockRejectedValue(new Error('offline'));
    rust({ [OLD_URL]: '0.4.0' });
    const [record] = await installer.listInstalledPlugins();
    await expect(installer.checkForUpdate(record)).resolves.toMatchObject({ available: false, updateUrls: [OLD_URL] });
  });
});

describe('sdk.updates (self update)', () => {
  it('check reports installed and latest; install opens the shell dialog with the new build', async () => {
    const { self } = await load();
    catalogMock.mockResolvedValue([{ id: 'game', version: '0.5.0', pluginManifestUrl: NEW_URL, label: 'Game', description: 'x', keywords: [] }]);
    rust({ [OLD_URL]: '0.4.0', [NEW_URL]: '0.5.0' });

    await expect(self.checkSelfUpdate('game', 'official')).resolves.toEqual({ installed: '0.4.0', latest: '0.5.0', available: true });
    expect(self.getSelfUpdateRequest()).toBeNull();
    const seen = vi.fn();
    self.subscribeSelfUpdate(seen);
    await expect(self.requestSelfUpdate('game', 'official')).resolves.toBe(true);
    expect(seen).toHaveBeenCalled();
    expect(self.getSelfUpdateRequest()).toMatchObject({ id: 'game', urls: [NEW_URL], marketId: 'official' });
    self.clearSelfUpdateRequest();
    expect(self.getSelfUpdateRequest()).toBeNull();
  });

  it('a built-in plugin, or another install group, has nothing to update', async () => {
    const { self } = await load();
    rust({});
    await expect(self.checkSelfUpdate('game', 'core')).resolves.toEqual({ installed: null, latest: null, available: false });
    await expect(self.checkSelfUpdate('game', 'url')).resolves.toEqual({ installed: null, latest: null, available: false });
    await expect(self.requestSelfUpdate('game', 'url')).resolves.toBe(false);
  });
});
