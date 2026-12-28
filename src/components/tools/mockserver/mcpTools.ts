// The Mock Server's MCP tools, registered by ./mcpBridge.ts. Kept in sync by
// hand with `buildHandlers()` there; mcpCatalogue.test.ts checks the names.
import { withHints, type McpToolDef } from '@/lib/mcpBridge';
import { STUB_METHODS } from './types';

const text = { type: 'string' };
const flag = { type: 'boolean' };
/** Every field optional, and no others. */
const fields = (properties: Record<string, unknown>) => ({ type: 'object', properties, additionalProperties: false });
const status = { type: 'integer', minimum: 100, maximum: 599 };
const textMap = { type: 'object', additionalProperties: text };

const stubFields = {
  enabled: flag,
  name: text,
  method: { type: 'string', enum: STUB_METHODS },
  path: { ...text, description: 'For example /users/:id' },
  matchers: {
    type: 'array',
    items: {
      ...fields({
        id: text,
        target: { type: 'string', enum: ['query', 'header', 'body', 'path'] },
        op: { type: 'string', enum: ['equals', 'contains', 'regex', 'exists'] },
        key: { ...text, description: 'Name of the query, header or path value, or of a JSON field of the body; empty for the whole body' },
        value: text,
        bodyMode: { type: 'string', enum: ['whole', 'field'] },
      }),
      required: ['target', 'op'],
    },
  },
  mode: { type: 'string', enum: ['static', 'script'] },
  status,
  headers: { type: 'array', items: { ...fields({ id: text, key: text, value: text, enabled: { ...flag, default: true } }), required: ['key', 'value'] } },
  body: text,
  bodyType: { type: 'string', enum: ['text', 'json', 'base64'] },
  fileName: text,
  script: { ...text, description: 'Rhai, for mode "script"' },
  delayMs: { type: 'integer', minimum: 0 },
};

const TOOLS: McpToolDef[] = [
        {
            "name": "mock_get_config",
            "description": "Get the mock server's bind (host/port), fallback response, running status, and a summarized stub list (id/enabled/name/method/path/mode/status — not matchers/headers/body/script). Use mock_get_stub for one stub's full definition.",
            "inputSchema": { "type": "object", "properties": {} }
        },
        {
            "name": "mock_get_stub",
            "description": "Get one stub's full definition: matchers, response mode, status, headers, body (or script for scripted responses), delay.",
            "inputSchema": { "type": "object", "properties": { "stubId": { "type": "string" } }, "required": ["stubId"] }
        },
        {
            "name": "mock_add_stub",
            "description": "Add a new stub. `stub` is a partial Stub object for the initial values (defaults: enabled=true, method=GET, mode=static). Returns the created stub, appended to the end; reorder with mock_move_stub since stub order matters (first match wins).",
            "inputSchema": { "type": "object", "properties": { "stub": fields(stubFields) } }
        },
        {
            "name": "mock_update_stub",
            "description": "Patch a stub in place. `patch` is a partial Stub object — only the fields you include are changed.",
            "inputSchema": {
                "type": "object",
                "properties": { "stubId": { "type": "string" }, "patch": { "type": "object", "description": "Fields as in mock_add_stub, `stub`" } },
                "required": ["stubId", "patch"]
            }
        },
        {
            "name": "mock_duplicate_stub",
            "description": "Duplicate a stub (fresh id, \"<name> copy\") as the next stub right after the original. Returns the new stub.",
            "inputSchema": { "type": "object", "properties": { "stubId": { "type": "string" } }, "required": ["stubId"] }
        },
        {
            "name": "mock_delete_stub",
            "description": "Delete a stub by id.",
            "inputSchema": { "type": "object", "properties": { "stubId": { "type": "string" } }, "required": ["stubId"] }
        },
        {
            "name": "mock_move_stub",
            "description": "Move a stub up or down one position relative to its siblings. Stub order matters — the first enabled stub whose matchers all pass wins — so this is how to reprioritize overlapping stubs.",
            "inputSchema": {
                "type": "object",
                "properties": { "stubId": { "type": "string" }, "direction": { "type": "string", "enum": ["up", "down"] } },
                "required": ["stubId", "direction"]
            }
        },
        {
            "name": "mock_set_fallback",
            "description": "Patch the \"no stub matched\" response. `patch` may include any of notFoundStatus (number), notFoundBody (string), notFoundContentType (string).",
            "inputSchema": { "type": "object", "properties": { "patch": fields({ "notFoundStatus": status, "notFoundBody": text, "notFoundContentType": text }) }, "required": ["patch"] }
        },
        {
            "name": "mock_set_bind",
            "description": "Set the host and/or port the server binds to on the next mock_start. Does NOT hot-swap an already-running server (unlike stubs/fallback, which apply live) — call mock_stop then mock_start to rebind. 127.0.0.1 answers this computer only, 0.0.0.0 the whole network.",
            "inputSchema": { "type": "object", "properties": { "host": { "type": "string" }, "port": { "type": "integer", "minimum": 1, "maximum": 65535 } } }
        },
        {
            "name": "mock_start",
            "description": "Start the mock server with the current config (stubs + bind address). Returns the resulting status (running/host/port). Errors if the port is already in use.",
            "inputSchema": { "type": "object", "properties": {} }
        },
        {
            "name": "mock_stop",
            "description": "Stop the mock server.",
            "inputSchema": { "type": "object", "properties": {} }
        },
        {
            "name": "mock_status",
            "description": "Get the mock server's current running status (running/host/port), without the config/stub list mock_get_config also returns.",
            "inputSchema": { "type": "object", "properties": {} }
        },
        {
            "name": "mock_test_script",
            "description": "Run a Rhai response script against a synthetic request, without saving it to a stub — for iterating before mock_add_stub/mock_update_stub. `sample` is { method, path, query, headers, params, body } (all optional, defaults to GET /); see get_scripting_reference for the req/return shape.",
            "inputSchema": {
                "type": "object",
                "properties": { "script": { "type": "string" }, "sample": fields({ "method": text, "path": text, "query": textMap, "headers": textMap, "params": textMap, "body": text }) },
                "required": ["script"]
            }
        },
        {
            "name": "mock_get_request_log",
            "description": "Get the most recent requests the mock server handled (newest first, capped at `limit`, default 50), each with which stub matched (or null for the fallback), status, timing, and truncated request/response bodies.",
            "inputSchema": { "type": "object", "properties": { "limit": { "type": "integer", "minimum": 1, "maximum": 500, "default": 50 } } }
        },
        {
            "name": "mock_clear_request_log",
            "description": "Clear the mock server's request log.",
            "inputSchema": { "type": "object", "properties": {} }
        },

];

export const MOCK_SERVER_MCP_TOOLS = withHints(TOOLS, {
  reads: ['mock_get_config', 'mock_get_stub', 'mock_status', 'mock_test_script', 'mock_get_request_log'],
  adds: ['mock_add_stub', 'mock_duplicate_stub', 'mock_move_stub', 'mock_start'],
  repeatable: ['mock_update_stub', 'mock_set_fallback', 'mock_set_bind', 'mock_start', 'mock_stop', 'mock_clear_request_log'],
  outside: ['mock_get_request_log'],
});
