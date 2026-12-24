import { useCallback } from 'react';
import { useSharedSetting } from './useSharedSetting';

/**
 * What AI clients may do over MCP, as the user set it in Settings → MCP:
 * one switch for all of MCP and a level per tool. Both start open, so opening
 * the app is all it takes. The rules are enforced in Rust (mcp_policy.rs);
 * McpManageBridge passes them on.
 */
export type McpAccess = 'off' | 'read' | 'full';

const ENABLED_KEY = 'devtool-mcp-enabled';
const ACCESS_KEY = 'devtool-mcp-tool-enabled';

/** Stored as `false` (off), `'read'` or `true` (full). The booleans are what
 *  earlier versions wrote, and still read correctly if one is installed again. */
type StoredAccess = Record<string, boolean | 'read'>;
const NONE: StoredAccess = {};

const parse = (stored: boolean | 'read' | undefined): McpAccess =>
  stored === false ? 'off' : stored === 'read' ? 'read' : 'full';
const STORED = { off: false, read: 'read', full: true } as const;

export function useMcpEnabled() {
  const [enabled, setEnabled] = useSharedSetting<boolean>(ENABLED_KEY, true);
  return { enabled, setEnabled };
}

export function useMcpAccess() {
  const [map, setMap] = useSharedSetting<StoredAccess>(ACCESS_KEY, NONE);
  const accessOf = useCallback((id: string) => parse(map[id]), [map]);
  const setAccess = useCallback(
    (id: string, access: McpAccess) => setMap((prev) => ({ ...prev, [id]: STORED[access] })),
    [setMap],
  );
  return { map, accessOf, setAccess };
}

/** The `access` part of `mcp_set_policy`: only what is not the default. */
export function limitedAccess(map: StoredAccess): Record<string, McpAccess> {
  return Object.fromEntries(Object.entries(map).map(([id, v]) => [id, parse(v)] as const).filter(([, v]) => v !== 'full'));
}
