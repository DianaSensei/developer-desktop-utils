import { describe, expect, it, vi } from 'vitest';
import { API_CLIENT_MCP_TOOLS } from './tools/apiclient/mcpTools';
import { buildHandlers as apiClientHandlers } from './tools/apiclient/mcpBridge';
import { MOCK_SERVER_MCP_TOOLS } from './tools/mockserver/mcpTools';
import { buildHandlers as mockServerHandlers } from './tools/mockserver/mcpBridge';
import { UTILITY_HANDLERS } from './McpUtilityBridge';
import { UTILITY_MCP_TOOLS } from './mcpUtilityTools';
import { META_MCP_TOOLS } from './mcpMetaTools';
import { BUILT_IN_MCP_IDS } from '@/platform';

/** The catalogues are written by hand beside their handlers. A tool that is
 *  listed but not handled hangs until the call times out, and one that is
 *  handled but not listed cannot be called at all. */

const catalogues = {
  'api-client': { tools: API_CLIENT_MCP_TOOLS, handlers: apiClientHandlers({} as never, vi.fn() as never) },
  'mock-server': { tools: MOCK_SERVER_MCP_TOOLS, handlers: mockServerHandlers({} as never) },
  utilities: { tools: Object.values(UTILITY_MCP_TOOLS).flat(), handlers: UTILITY_HANDLERS },
};
const all = [...Object.values(catalogues).flatMap((c) => c.tools), ...META_MCP_TOOLS];

describe('built-in MCP catalogue', () => {
  it.each(Object.entries(catalogues))('%s: every tool has a handler and the other way round', (_id, { tools, handlers }) => {
    expect(tools.map((t) => t.name).sort()).toEqual(Object.keys(handlers).sort());
  });

  it('has one tool per name, each with an object schema, a description and hints', () => {
    expect(new Set(all.map((t) => t.name)).size).toBe(all.length);
    for (const tool of all) {
      expect(tool.inputSchema.type, tool.name).toBe('object');
      expect(tool.description.length, tool.name).toBeGreaterThan(10);
      expect(tool.annotations?.readOnlyHint, tool.name).toBeTypeOf('boolean');
    }
  });

  it('says what every object argument may hold, so that a misspelt field is refused', () => {
    const open: string[] = [];
    const walk = (schema: unknown, at: string) => {
      if (!schema || typeof schema !== 'object') return;
      const s = schema as { type?: unknown; properties?: Record<string, unknown>; items?: unknown; additionalProperties?: unknown };
      if (s.type === 'object' && s.additionalProperties === undefined) open.push(at);
      for (const [name, inner] of Object.entries(s.properties ?? {})) walk(inner, `${at}.${name}`);
      walk(s.items, `${at}[]`);
    };
    // The top level is closed in Rust, for plugins too.
    for (const tool of all) for (const [name, inner] of Object.entries(tool.inputSchema.properties ?? {})) walk(inner, `${tool.name}.${name}`);
    // Claims are the caller's own, and the others are checked by their handlers.
    expect(open.sort()).toEqual([
      'create_request.request', 'jwt_sign.payload', 'mock_update_stub.patch', 'send_request.request', 'set_node_auth.auth',
    ]);
  });

  it('read-only access never covers a tool whose name says that it changes something', () => {
    const changes = /(^|_)(add|create|update|set|delete|rename|clone|duplicate|move|copy|import|run|send|start|stop|clear|limit)(_|$)/;
    const reads = all.filter((t) => t.annotations?.readOnlyHint).map((t) => t.name);
    expect(reads.filter((name) => changes.test(name))).toEqual([]);
  });

  it('every registered id is one that Settings lists', () => {
    expect(['api-client', 'mock-server', ...Object.keys(UTILITY_MCP_TOOLS)].sort()).toEqual([...BUILT_IN_MCP_IDS].sort());
  });
});
