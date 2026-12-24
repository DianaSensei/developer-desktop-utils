// Hands the user's MCP choices (Settings → MCP) to the Rust side, which
// enforces them, and answers the `devtool_mcp_*` tools, with which a client
// can see those choices and lower its own access, never raise it.

import { useEffect, useRef, useSyncExternalStore } from 'react';
import { isTauri } from '@/lib/platform';
import { startMcpBridge, type McpToolHandler } from '@/lib/mcpBridge';
import { mcpToolRows } from '@/lib/mcpToolRows';
import { pluginBridges, type PluginBridgeState } from '@/platform';
import { useFeatures } from '@/contexts/FeatureContext';
import { limitedAccess, useMcpAccess, useMcpEnabled, type McpAccess } from '@/hooks/useMcpAccess';
import { useMockServerRuntime } from '@/components/tools/mockserver/mcpRuntimeContext';
import { META_MCP_TOOLS } from './mcpMetaTools';

/** Not a tool of the user's; mcp_policy.rs knows this id (PLATFORM_ID). */
const PLATFORM_ID = 'devtool-platform';

const WHY_NOT: Record<Exclude<PluginBridgeState, 'screen' | 'background'>, string> = {
  'needs-update': 'This version of the plugin answers only while it is open in DevTool. Ask the user to update it in Settings → Extensions, or to open it.',
  failed: 'The plugin did not start. Ask the user to open it in DevTool to see why.',
};

interface Deps {
  enabled: boolean;
  accessOf: (id: string) => McpAccess;
  setAccess: (id: string, access: McpAccess) => void;
  isFeatureEnabled: (id: string) => boolean;
  plugins: ReadonlyMap<string, PluginBridgeState>;
  mockServer: { running: boolean; host: string; port: number };
}

const RANK: Record<McpAccess, number> = { off: 0, read: 1, full: 2 };

function buildHandlers(deps: Deps): Record<string, McpToolHandler> {
  return {
    devtool_mcp_status: async () => ({
      enabled: deps.enabled,
      ...(deps.enabled ? {} : { note: 'The user has turned MCP off. Only they can turn it on, in DevTool → Settings → MCP.' }),
      tools: mcpToolRows().map(({ id, label, plugin }) => {
        const access = deps.enabled ? deps.accessOf(id) : 'off';
        if (!plugin || access === 'off') return { id, label, access, answers: access !== 'off' };
        const state = deps.plugins.get(id);
        if (state === 'screen' || state === 'background') return { id, label, access, answers: true };
        const why = !deps.isFeatureEnabled(id)
          ? 'The user has hidden this plugin in DevTool → Settings → Plugins.'
          : state ? WHY_NOT[state] : 'The plugin is still starting. Try again in a moment.';
        return { id, label, access, answers: false, why };
      }),
      mockServer: {
        running: deps.mockServer.running,
        url: deps.mockServer.running ? `http://${deps.mockServer.host}:${deps.mockServer.port}` : null,
      },
    }),

    devtool_mcp_limit_tool: async ({ tool, access }) => {
      const row = mcpToolRows().find((r) => r.id === tool);
      if (!row) throw new Error(`"tool" must be one of ${mcpToolRows().map((r) => r.id).join(', ')}`);
      if (access !== 'read' && access !== 'off') throw new Error('"access" must be "read" or "off"');
      const now = deps.accessOf(row.id);
      if (RANK[access] > RANK[now]) {
        throw new Error(`${row.label} is "${now}". Only the user can raise its access, in DevTool → Settings → MCP.`);
      }
      deps.setAccess(row.id, access);
      return { ok: true, tool: row.id, access };
    },
  };
}

export function McpManageBridge(): null {
  const { enabled } = useMcpEnabled();
  const { map, accessOf, setAccess } = useMcpAccess();
  const { isFeatureEnabled } = useFeatures();
  const plugins = useSyncExternalStore(pluginBridges.subscribe, pluginBridges.snapshot);
  const { status: mockServer } = useMockServerRuntime();

  const deps = useRef<Deps>(null!);
  deps.current = { enabled, accessOf, setAccess, isFeatureEnabled, plugins, mockServer };

  useEffect(() => {
    if (!isTauri) return;
    void (async () => {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('mcp_set_policy', { policy: { enabled, access: limitedAccess(map) } });
    })().catch((e: unknown) => console.error('[mcp] could not apply the MCP settings', e));
  }, [enabled, map]);

  useEffect(() => {
    if (!isTauri) return;
    return startMcpBridge({ tools: { [PLATFORM_ID]: META_MCP_TOOLS }, handlers: () => buildHandlers(deps.current) });
  }, []);

  return null;
}
