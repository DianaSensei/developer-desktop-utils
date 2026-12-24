// MCP tools that are pure functions of their arguments, or read something
// from this computer: Encode·Hash·Encrypt, JWT, JSON, Data Converter,
// Date/Time and Network. No saved state is involved, so there is one bridge
// for all of them, registered per tool so that each has its own access level.

import { useEffect } from 'react';
import { isTauri } from '@/lib/platform';
import { startMcpBridge, type McpToolHandler } from '@/lib/mcpBridge';
import { buildCodecHandlers } from './tools/codecMcpBridge';
import { buildJwtHandlers } from './tools/jwtMcpBridge';
import { buildJsonHandlers } from './tools/jsonMcpBridge';
import { utilityHandlers } from './mcpUtilityHandlers';
import { UTILITY_MCP_TOOLS } from './mcpUtilityTools';

export const UTILITY_HANDLERS: Record<string, McpToolHandler> = {
  ...buildCodecHandlers(),
  ...buildJwtHandlers(),
  ...buildJsonHandlers(),
  ...utilityHandlers,
};

export function McpUtilityBridge(): null {
  useEffect(() => {
    if (!isTauri) return;
    return startMcpBridge({ tools: UTILITY_MCP_TOOLS, handlers: () => UTILITY_HANDLERS });
  }, []);
  return null;
}
