// The tools an AI client can reach, for Settings → MCP and devtool_mcp_status.

import { BUILT_IN_MCP_IDS, getPlugin, mcpPlugins } from '@/platform';

export interface McpToolRow {
  id: string;
  label: string;
  plugin: boolean;
}

/** The JWT tool is a tab of Encode·Hash·Encrypt, so it has no manifest. */
const LABELS: Record<string, string> = { jwt: 'JWT' };

export function mcpToolRows(): McpToolRow[] {
  return [
    ...BUILT_IN_MCP_IDS.map((id) => ({ id, label: getPlugin(id)?.label ?? LABELS[id] ?? id, plugin: false })),
    ...mcpPlugins().map((p) => ({ id: p.id, label: p.label, plugin: true })),
  ];
}
