import { checkForUpdate, latestPluginSource, listInstalledPlugins, type InstalledPluginRecord } from './installer';

/**
 * Lets a plugin check for, and ask for, a newer build of ITSELF (`sdk.updates`).
 * The plugin never installs anything: `requestSelfUpdate` only asks the shell
 * to open the usual install dialog (`SelfUpdateHost`), where the user sees the
 * new version, permissions and hosts and confirms, then restarts — the same
 * steps as Settings → Extensions.
 */

export interface SelfUpdateStatus {
  /** Installed version, or null for a built-in plugin (updated with the app). */
  installed: string | null;
  /** Newest published version, or null when it could not be read. */
  latest: string | null;
  available: boolean;
}

export interface SelfUpdateRequest {
  id: string;
  label: string;
  urls: string[];
  marketId?: string;
}

let pending: SelfUpdateRequest | null = null;
const listeners = new Set<() => void>();

export function subscribeSelfUpdate(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export const getSelfUpdateRequest = (): SelfUpdateRequest | null => pending;
export function clearSelfUpdateRequest(): void {
  pending = null;
  for (const l of listeners) l();
}

async function findRecord(id: string, group: string): Promise<InstalledPluginRecord | undefined> {
  if (group === 'core') return undefined;
  const records = await listInstalledPlugins();
  return records.find((r) => r.manifest.id === id && (r.marketId ?? 'url') === group);
}

export async function checkSelfUpdate(id: string, group: string): Promise<SelfUpdateStatus> {
  const record = await findRecord(id, group);
  if (!record) return { installed: null, latest: null, available: false };
  try {
    const { available, remote } = await checkForUpdate(record);
    return { installed: record.manifest.version, latest: remote?.version ?? null, available };
  } catch {
    return { installed: record.manifest.version, latest: null, available: false };
  }
}

/** Opens the shell's install dialog for the newest build. Resolves false if there is nothing to update from. */
export async function requestSelfUpdate(id: string, group: string): Promise<boolean> {
  const record = await findRecord(id, group);
  if (!record) return false;
  pending = { id, label: record.manifest.label, urls: await latestPluginSource(record), marketId: record.marketId };
  for (const l of listeners) l();
  return true;
}
