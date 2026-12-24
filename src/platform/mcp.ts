// Which tools answer AI clients over MCP, and how an installed plugin's MCP
// bridge stays up while its screen is closed (McpPluginHost.tsx).

import { PLUGINS } from './registry';
import type { PluginRecord } from './types';

/** Built-in tools with MCP tools of their own, in the order Settings lists them. */
export const BUILT_IN_MCP_IDS: readonly string[] = [
  'api-client', 'mock-server', 'base64', 'jwt', 'json', 'data-converter', 'unix-time', 'network',
];

/** An installed plugin that registers MCP tools: it declares the `mcp_` commands. */
export function isMcpPlugin(plugin: PluginRecord): boolean {
  return plugin.group !== 'core' && plugin.commands.some((c) => c.startsWith('mcp_'));
}

export function mcpPlugins(): PluginRecord[] {
  return PLUGINS.filter(isMcpPlugin);
}

/** How a plugin answers right now. */
export type PluginBridgeState =
  /** Its screen is mounted and answers itself. */
  | 'screen'
  /** Its background bridge answers. */
  | 'background'
  /** Released before background bridges existed: answers only while open. */
  | 'needs-update'
  /** Its bundle did not load. */
  | 'failed';

const screens = new Map<string, number>();
const background = new Map<string, Exclude<PluginBridgeState, 'screen'>>();
const listeners = new Set<() => void>();
let snapshot: ReadonlyMap<string, PluginBridgeState> = new Map();

function publish() {
  const next = new Map<string, PluginBridgeState>(background);
  for (const id of screens.keys()) next.set(id, 'screen');
  snapshot = next;
  for (const listener of listeners) listener();
}

export const pluginBridges = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  snapshot: () => snapshot,

  /** A plugin's screen took over answering; call the result when it is gone. */
  screenMounted(id: string): () => void {
    screens.set(id, (screens.get(id) ?? 0) + 1);
    publish();
    return () => {
      const left = (screens.get(id) ?? 1) - 1;
      if (left > 0) screens.set(id, left);
      else screens.delete(id);
      publish();
    };
  },

  setBackground(id: string, state: Exclude<PluginBridgeState, 'screen'> | null): void {
    if (state === null ? !background.has(id) : background.get(id) === state) return;
    if (state === null) background.delete(id);
    else background.set(id, state);
    publish();
  },
};
