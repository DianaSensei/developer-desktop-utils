// The API Client's and Mock Server's MCP bridges, mounted once at the app root
// inside their runtime providers: they answer while the app is open, whatever
// is on screen, on the same store the two tools show (mcpRuntimeContext.tsx).

import { useMcpBridge as useApiClientMcpBridge } from './tools/apiclient/mcpBridge';
import { useApiClientRuntime } from './tools/apiclient/mcpRuntimeContext';
import { useMcpBridge as useMockServerMcpBridge } from './tools/mockserver/mcpBridge';
import { useMockServerRuntime } from './tools/mockserver/mcpRuntimeContext';

export function McpToolBridges(): null {
  const { store, runRequest } = useApiClientRuntime();
  useApiClientMcpBridge(store, runRequest);
  useMockServerMcpBridge(useMockServerRuntime());
  return null;
}
