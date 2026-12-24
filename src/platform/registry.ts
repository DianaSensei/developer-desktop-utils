import { lazy } from 'react';
import { withPluginSdk } from './context';
import { validateManifest } from './manifest';
import { createPluginSdk } from './sdk';
import { isTauri } from '@/lib/platform';
import { installedPluginManifests } from './installer';
import type { PluginLoadError, PluginManifest, PluginRecord } from './types';

/**
 * Plugin registry. Built-in plugins are discovered from
 * `src/plugins/<id>/plugin.ts` at build time; installed plugins are added at
 * startup by `initInstalledPlugins()`. Both go through `registerManifest`,
 * so they share the same validation and uniqueness rules.
 *
 * `eager: true` only imports manifests (metadata plus an uncalled `load`),
 * so tool code still lives in its own lazily loaded chunk while sidebar,
 * command palette and settings can read metadata synchronously.
 */
const modules = import.meta.glob<{ default: PluginManifest }>('../plugins/*/plugin.ts', {
  eager: true,
});

const errors: PluginLoadError[] = [];
const records: PluginRecord[] = [];

/** Declared before the glob loop below because `registerManifest`, called in
 *  that loop, writes to it. */
export const PLUGIN_MAP: Map<string, PluginRecord> = new Map();

// Ids are unique app-wide (installer.ts rejects an id owned by another
// group), so one flat map is enough.
const seenIds = new Map<string, string>();
const seenRoutes = new Map<string, string>();
const seenOrders = new Map<number, string>();

/**
 * Registers a manifest, built-in or installed. `requireFolderMatch` applies
 * to built-in plugins only: the folder name must equal the id.
 */
function registerManifest(
  manifest: unknown,
  source: string,
  options: { requireFolderMatch?: boolean } = {},
): void {
  const problems = validateManifest(manifest);
  if (problems.length > 0) {
    errors.push({ source, id: (manifest as PluginManifest | undefined)?.id, reason: problems.join('; ') });
    return;
  }

  const m = manifest as PluginManifest;
  if (options.requireFolderMatch) {
    // The folder is the identity: `src/plugins/json/plugin.ts` must
    // declare id 'json'.
    const folder = /\/plugins\/([^/]+)\/plugin\.ts$/.exec(source)?.[1];
    if (folder && folder !== m.id) {
      errors.push({ source, id: m.id, reason: `id "${m.id}" không khớp tên thư mục "${folder}"` });
      return;
    }
  }

  const clash =
    (seenIds.has(m.id) && `id "${m.id}" đã dùng ở ${seenIds.get(m.id)}`) ||
    (seenRoutes.has(m.route) && `route "${m.route}" đã dùng ở ${seenRoutes.get(m.route)}`) ||
    (seenOrders.has(m.order) && `order ${m.order} đã dùng ở ${seenOrders.get(m.order)}`);
  if (clash) {
    errors.push({ source, id: m.id, reason: clash });
    return;
  }
  seenIds.set(m.id, source);
  seenRoutes.set(m.route, source);
  seenOrders.set(m.order, source);

  const sdk = createPluginSdk(m);
  const record: PluginRecord = {
    ...m,
    // Built-in manifests omit `group`; installed ones always set it.
    group: m.group ?? 'core',
    keywords: m.keywords ?? [],
    experimental: m.experimental ?? false,
    fullHeight: m.fullHeight ?? true,
    permissions: m.permissions ?? [],
    commands: m.commands ?? [],
    component: lazy(async () => ({ default: withPluginSdk(sdk, await m.load()) })),
    loadMcpBridge: m.loadMcpBridge && (async () => {
      const Bridge = await m.loadMcpBridge!();
      return Bridge && withPluginSdk(sdk, Bridge);
    }),
  };
  records.push(record);
  records.sort((a, b) => a.order - b.order);
  // Keep the map in sync: installed plugins are registered after the
  // initial build of `records`.
  PLUGIN_MAP.set(record.id, record);
}

// By code unit, not locale, so plugins register in the same order everywhere.
for (const source of Object.keys(modules).sort((a, b) => (a < b ? -1 : 1))) {
  registerManifest(modules[source]?.default, source, { requireFolderMatch: true });
}

/** Every valid plugin, sorted by `order`. Installed plugins are pushed into
 *  this same array at startup, before anything reads it. */
export const PLUGINS: readonly PluginRecord[] = records;

/**
 * Rejected manifests and why. Empty for built-in plugins in a healthy build
 * (enforced by `registry.test.ts`); rejected installed plugins are listed
 * here and shown in Settings → Extensions.
 */
export const PLUGIN_ERRORS: PluginLoadError[] = errors;

/** Sidebar order for new installs. */
export const DEFAULT_PLUGIN_ORDER: readonly string[] = records.map((p) => p.id);

/** Default enabled state for new installs, keyed like FeatureContext. */
export const DEFAULT_PLUGIN_FEATURES: Readonly<Record<string, boolean>> = Object.fromEntries(
  records.map((p) => [p.id, p.defaultEnabled]),
);

export function getPlugin(id: string): PluginRecord | undefined {
  return PLUGIN_MAP.get(id);
}

/**
 * Registers installed plugins. Called once in main.tsx before rendering, so
 * every consumer of `PLUGINS` sees the full list on first paint. No-op on
 * the web. Installing or removing a plugin takes effect after a restart,
 * which Settings asks for.
 */
export async function initInstalledPlugins(): Promise<void> {
  if (!isTauri) return;
  let manifests: Awaited<ReturnType<typeof installedPluginManifests>>;
  try {
    manifests = await installedPluginManifests();
  } catch (e) {
    // Never block startup; Settings → Extensions shows why nothing loaded.
    errors.push({ source: 'installed', reason: `không đọc được danh sách tiện ích đã cài: ${describe(e)}` });
    return;
  }
  for (const { manifest, source } of manifests) {
    const id = (manifest as PluginManifest | undefined)?.id;
    try {
      registerManifest(manifest, source);
      if (id && PLUGIN_MAP.get(id)) loadedSources.set(id, source);
    } catch (e) {
      // One broken plugin must not take the others (or the app) down with it.
      errors.push({ source, id, reason: describe(e) });
    }
  }
  for (const err of errors) {
    if (err.source.startsWith('installed')) console.warn(`[plugins] ${err.id ?? err.source} không nạp được: ${err.reason}`);
  }
}

const describe = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Installed plugin id → registry source ("installed:<group>:<id>@<version>") of what this session runs. */
const loadedSources = new Map<string, string>();

/**
 * What this session did with an installed plugin record, for Settings →
 * Extensions: running (that exact version), running an older version,
 * rejected (with the reason), or not loaded yet (installed after startup).
 * Installed plugins only load at startup, so the last two need a restart.
 */
export type InstalledLoadState =
  | { state: 'running' }
  | { state: 'stale'; runningVersion: string }
  | { state: 'rejected'; reason: string }
  | { state: 'pending' };

export function installedLoadState(id: string, version: string, marketId: string | undefined): InstalledLoadState {
  const group = marketId ?? 'url';
  const source = loadedSources.get(id);
  if (source) {
    const m = /^installed:(.+):[^:@]+@(.+)$/.exec(source);
    if (m && m[1] === group) return m[2] === version ? { state: 'running' } : { state: 'stale', runningVersion: m[2] };
  }
  const err = errors.find((e) => e.id === id && e.source.startsWith(`installed:${group}:`));
  if (err) return { state: 'rejected', reason: err.reason };
  return { state: 'pending' };
}
