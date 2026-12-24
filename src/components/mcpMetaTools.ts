// MCP tools about MCP itself, answered by McpManageBridge.tsx.
import { withHints } from '@/lib/mcpBridge';

export const META_MCP_TOOLS = withHints(
  [
    {
      name: 'devtool_mcp_status',
      description:
        'What DevTool lets you do over MCP right now: whether MCP is on, and for each tool and installed plugin its access (off, read or full), whether it answers and, if not, why. Call it first when a tool is missing or refuses.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'devtool_mcp_limit_tool',
      description:
        'Lower the MCP access of one tool to "read" (it can no longer change anything) or "off", when the user asks for that. It cannot be raised over MCP: only the user can do that, in DevTool → Settings → MCP. `tool` is an id from devtool_mcp_status.',
      inputSchema: {
        type: 'object',
        properties: { tool: { type: 'string' }, access: { type: 'string', enum: ['read', 'off'] } },
        required: ['tool', 'access'],
      },
    },
  ],
  { reads: ['devtool_mcp_status'], adds: ['devtool_mcp_limit_tool'] },
);
