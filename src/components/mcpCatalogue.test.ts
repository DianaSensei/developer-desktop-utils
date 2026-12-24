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

  it('read-only access never covers a tool whose name says that it changes something', () => {
    const changes = /(^|_)(add|create|update|set|delete|rename|clone|duplicate|move|copy|import|run|send|start|stop|clear|limit)(_|$)/;
    const reads = all.filter((t) => t.annotations?.readOnlyHint).map((t) => t.name);
    expect(reads.filter((name) => changes.test(name))).toEqual([]);
  });

  it('every registered id is one that Settings lists', () => {
    expect(['api-client', 'mock-server', ...Object.keys(UTILITY_MCP_TOOLS)].sort()).toEqual([...BUILT_IN_MCP_IDS].sort());
  });
});
