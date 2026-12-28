// MCP bridge — frontend half.
//
// The Rust side (src-tauri/src/mcp_bridge.rs) runs a small loopback HTTP
// server that the MCP stdio sidecar
// (src-tauri/src/bin/devtool-mcp-server.rs) talks to. Each MCP tool call it
// receives is handed to the webview as an `mcp:call` Tauri
// event; `useMcpBridge` answers it by running the matching handler below
// against the *live* API Client store, then reports the result back via the
// `mcp_respond` command — so an MCP tool call runs through the exact same
// store and request-sending engine (`runRequest`) the user's own UI uses,
// and shows up in the UI/History like any other send.
//
// Deliberately excluded from this surface: the Vault (`store.vault`). It
// holds secrets the UI itself keeps out of generated code, cURL export, and
// history — an MCP client reading or editing it would defeat that boundary,
// so it stays UI-only.

import { useEffect, useRef } from 'react';
import { usePluginSdkFor } from '@/platform';
import { isTauri } from '@/lib/platform';
import { refuseUnknown, startMcpBridge, type McpToolHandler } from '@/lib/mcpBridge';
import { REDACTED_PLACEHOLDER } from './redact';
import { redactText, type ApiStore } from './store';
import type { ApiRequest, Assertion, Auth, Environment, HistoryEntry, KeyValue, LogEntry, RequestBody, RequestScript, RequestSettings, TreeItem } from './types';
import { API_CLIENT_MCP_TOOLS } from './mcpTools';
import { newAssertion, newAuth, newEnvironment, newRequest, uid } from './types';
import { keepAuth, keepRows, maskNode, maskRequest, maskRows } from './mcpSecrets';
import { runInOrder } from './mcpRun';
import { searchRequests } from './quickOpen';
import { findScripts, stripScripts } from './collectionScripts';
import { readImport } from './importFile';
import { paramsFromUrl } from './request';
import type { ExecResult } from './engine';

export type RunRequestFn = (
  req: ApiRequest,
  dataVars?: Record<string, string>,
  signal?: AbortSignal,
  envId?: string | null,
  options?: { recordHistory?: boolean },
) => Promise<ExecResult & { sensitiveValues?: string[]; historyId?: string }>;

/** Every string in a JSON-shaped value, with sensitive literals replaced. */
function redactStrings<T>(value: T, sensitiveValues: string[] = []): T {
  if (sensitiveValues.length === 0) return value;
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return redactText(v, sensitiveValues);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(value) as T;
}

function findRequestIn(items: TreeItem[], id: string): ApiRequest | null {
  for (const item of items) {
    if (item.id === id) return item.type === 'request' ? item : null;
    if (item.type === 'folder') {
      const found = findRequestIn(item.items, id);
      if (found) return found;
    }
  }
  return null;
}

function findRequestWithCollection(store: ApiStore, id: string): { request: ApiRequest; collectionId: string } {
  for (const c of store.collections) {
    const found = findRequestIn(c.items, id);
    if (found) return { request: found, collectionId: c.id };
  }
  throw new Error(`No request with id "${id}"`);
}

// Same walk as findRequestIn, but for any tree node (folder or request) — used
// by the tools below that operate on either kind (rename/move/copy/delete).
function findItemIn(items: TreeItem[], id: string): TreeItem | null {
  for (const item of items) {
    if (item.id === id) return item;
    if (item.type === 'folder') {
      const found = findItemIn(item.items, id);
      if (found) return found;
    }
  }
  return null;
}

function findItemWithCollection(store: ApiStore, id: string): { item: TreeItem; collectionId: string } {
  for (const c of store.collections) {
    const found = findItemIn(c.items, id);
    if (found) return { item: found, collectionId: c.id };
  }
  throw new Error(`No collection/folder/request item with id "${id}"`);
}

function requireCollection(store: ApiStore, id: string) {
  const c = store.collections.find((c) => c.id === id);
  if (!c) throw new Error(`No collection with id "${id}"`);
  return c;
}

// Resolves the collection root (nodeId=null) or a folder within it — the two
// kinds of node set_node_script/set_node_auth/set_node_headers can target —
// so their own current script/auth can be read for a partial-patch merge.
function requireNode(store: ApiStore, collectionId: string, nodeId: string | null): { script?: RequestScript; auth?: Auth; headers?: KeyValue[] } {
  const c = requireCollection(store, collectionId);
  if (!nodeId) return c;
  const item = findItemIn(c.items, nodeId);
  if (!item || item.type !== 'folder') throw new Error(`No folder with id "${nodeId}" in collection "${collectionId}"`);
  return item;
}

function requireFolder(store: ApiStore, collectionId: string, folderId: string) {
  const item = findItemIn(requireCollection(store, collectionId).items, folderId);
  if (!item || item.type !== 'folder') throw new Error(`No folder with id "${folderId}" in collection "${collectionId}"`);
  return item;
}

const WHERE = ['before', 'after', 'inside'] as const;
function requireWhere(v: unknown): (typeof WHERE)[number] {
  if (v === undefined) return 'inside';
  if (!WHERE.includes(v as (typeof WHERE)[number])) throw new Error(`"where" must be one of ${WHERE.join(', ')}`);
  return v as (typeof WHERE)[number];
}

/** A move/copy target: a collection or any item in one. */
function requireTarget(store: ApiStore, id: string) {
  if (store.collections.some((c) => c.id === id)) return;
  findItemWithCollection(store, id);
}

function requireEnvironment(store: ApiStore, id: string) {
  const e = store.environments.find((e) => e.id === id);
  if (!e) throw new Error(`No environment with id "${id}"`);
  return e;
}

function requireString(v: unknown, name: string): string {
  if (typeof v !== 'string' || !v) throw new Error(`"${name}" is required and must be a string`);
  return v;
}

// update_request/set_node_script/set_node_auth accept a full object or a
// partial patch for these nested fields (script, auth, body, settings).
// The store merges only top-level fields, so these merge one level deeper:
// patching script.req keeps script.res. A full object still replaces.

function mergeScript(current: RequestScript | undefined, patch: unknown): RequestScript {
  const base = current ?? { req: '', res: '' };
  return { ...base, ...((patch ?? {}) as Partial<RequestScript>) };
}

function mergeAuth(current: Auth | undefined, patch: unknown): Auth {
  const base = current ?? newAuth();
  const p = (patch ?? {}) as Partial<Auth>;
  return keepAuth({
    ...base,
    ...p,
    apiKey: { ...base.apiKey, ...(p.apiKey ?? {}) },
    oauth2: { ...base.oauth2, ...(p.oauth2 ?? {}) },
  }, current);
}

function mergeBody(current: RequestBody, patch: unknown): RequestBody {
  const p = (patch ?? {}) as Partial<RequestBody>;
  return {
    ...current,
    ...p,
    ...(p.form ? { form: fillRows(p.form) } : {}),
    ...(p.graphql ? { graphql: { ...(current.graphql ?? { query: '', variables: '' }), ...p.graphql } } : {}),
  };
}

function mergeSettings(current: RequestSettings, patch: unknown): RequestSettings {
  return { ...current, ...((patch ?? {}) as Partial<RequestSettings>) };
}

/** Rows as the app stores them. A client may leave out what it has no opinion
 *  on; without an id two rows would be edited as one. */
function fillRows(rows: Partial<KeyValue>[]): KeyValue[] {
  return rows.map((r) => ({ ...r, id: r.id || uid(), key: r.key ?? '', value: r.value ?? '', enabled: r.enabled ?? true }));
}

const fillAssertions = (rows: Partial<Assertion>[]): Assertion[] => rows.map((r) => ({ ...newAssertion(), ...r, id: r.id || uid() }));

const BODY_EXTRAS = ['graphql', 'fileName', 'fileType', 'fileContent'].map((f) => `request.body.${f}`);

/** A new request from the fields a client gave, each part complete. */
function requestFrom(fields: unknown): ApiRequest {
  const given = (fields ?? {}) as Partial<ApiRequest>;
  const blank = newRequest();
  refuseUnknown(given, blank, 'request', BODY_EXTRAS);
  return newRequest({
    ...given,
    // The params table is what gets sent, so the query in the URL goes there.
    params: given.params ? fillRows(given.params) : paramsFromUrl(given.url ?? '', []),
    pathParams: fillRows(given.pathParams ?? []),
    headers: fillRows(given.headers ?? []),
    body: mergeBody(blank.body, given.body),
    auth: mergeAuth(undefined, given.auth),
    script: mergeScript(undefined, given.script),
    assertions: fillAssertions(given.assertions ?? []),
    settings: mergeSettings(blank.settings, given.settings),
  });
}

function summarizeItems(items: TreeItem[]): unknown[] {
  return items.map((item) =>
    item.type === 'folder'
      ? { id: item.id, type: 'folder', name: item.name, items: summarizeItems(item.items) }
      : { id: item.id, type: 'request', name: item.name, method: item.method, url: item.url },
  );
}

// Response bodies can be arbitrarily large (a multi-MB JSON dump, an image's
// base64) — returning them verbatim to an MCP client burns tokens (or blows
// past the model's context) for no benefit, since a human isn't reading raw
// base64 either way. Cap text bodies and drop bodyBase64 entirely in favor of
// a note, mirroring what get_request/get_collection already do by omitting
// bulk fields the caller didn't ask for.
const MAX_RESPONSE_BODY_CHARS = 20_000;

function summarizeResponseForMcp(response: ExecResult['response'], offset = 0): unknown {
  if (!response) return response;
  const { bodyBase64: _bodyBase64, body, ...rest } = response;
  const end = offset + MAX_RESPONSE_BODY_CHARS;
  const more = body.length > end;
  return {
    ...rest,
    body: body.slice(offset, end),
    ...(more || offset > 0 ? { bodyTruncated: true, bodyFullLength: body.length } : {}),
    ...(more ? { bodyNextOffset: end } : {}),
    ...(response.binary ? { bodyBase64Omitted: true } : {}),
  };
}

// A pre/post-request script's console.log output is just as unbounded as a
// response body (a loop over a large array, an accidental full-object dump) —
// cap entry count and each entry's own length the same way, rather than
// shipping whatever the script happened to log verbatim.
const MAX_LOG_ENTRIES = 200;
const MAX_LOG_ENTRY_CHARS = 2_000;

function summarizeLogsForMcp(allLogs: LogEntry[]): { logs: LogEntry[]; logsTruncated?: true; logsFullCount?: number } {
  // The sent-command entry carries resolved headers (cookies, tokens) for the
  // person reading the Console; it is not script output and stays out of
  // what an MCP client receives.
  const logs = allLogs.filter((l) => l.kind !== 'command');
  const overflowed = logs.length > MAX_LOG_ENTRIES;
  const capped = (overflowed ? logs.slice(0, MAX_LOG_ENTRIES) : logs).map((l) =>
    l.text.length > MAX_LOG_ENTRY_CHARS ? { ...l, text: `${l.text.slice(0, MAX_LOG_ENTRY_CHARS)}… (truncated)` } : l,
  );
  return { logs: capped, ...(overflowed ? { logsTruncated: true, logsFullCount: logs.length } : {}) };
}

function summarizeRun(raw: Awaited<ReturnType<RunRequestFn>>): unknown {
  // Vault and secret-variable values never leave the app: the server can
  // echo them back (the final URL with an API key, a debug body), so the
  // result gets the same scrub as History. Before anything is cut short: half
  // a secret would no longer be recognised.
  const { response, tests, logs, error } = redactStrings(
    { response: raw.response && { ...raw.response, bodyBase64: undefined }, tests: raw.tests, logs: raw.logs, error: raw.error },
    raw.sensitiveValues,
  );
  return {
    ...(raw.historyId ? { historyId: raw.historyId } : {}),
    response: summarizeResponseForMcp(response),
    tests,
    ...summarizeLogsForMcp(logs),
    error,
  };
}

function summarizeHistory(e: HistoryEntry) {
  return {
    id: e.id, at: new Date(e.at).toISOString(), name: e.request?.name, method: e.method, url: e.url,
    status: e.status, ok: e.ok, timeMs: Math.round(e.timeMs), ...(e.error ? { error: e.error } : {}),
  };
}

/** The requests of a collection, or of one folder in it, in tree order. */
function requestsUnder(store: ApiStore, collectionId: string, folderId?: string): ApiRequest[] {
  const flat = (items: TreeItem[]): ApiRequest[] => items.flatMap((i) => (i.type === 'folder' ? flat(i.items) : [i]));
  return flat(folderId ? requireFolder(store, collectionId, folderId).items : requireCollection(store, collectionId).items);
}

const envIdArg = (args: Record<string, unknown>) =>
  (args.environmentId === undefined ? undefined : (args.environmentId as string | null));

const limitArg = (v: unknown, fallback: number, max: number) =>
  (typeof v === 'number' && Number.isFinite(v) ? Math.min(Math.max(Math.trunc(v), 1), max) : fallback);

export function buildHandlers(store: ApiStore, runRequest: RunRequestFn): Record<string, McpToolHandler> {
  return {
    list_collections: async () =>
      store.collections.map((c) => ({ id: c.id, name: c.name, items: summarizeItems(c.items) })),

    // Returns collection-level fields (script/auth/variables/headers) plus a
    // summarized item tree (id/name/method/url) — not full nested request
    // bodies/scripts/tests, which would multiply token cost with the number
    // of requests in the collection. Use get_request for a specific one.
    get_collection: async (args) => {
      const c = requireCollection(store, requireString(args.collectionId, 'collectionId'));
      return { ...maskNode(c), items: summarizeItems(c.items) };
    },

    list_environments: async () =>
      store.environments.map((e) => ({ id: e.id, name: e.name, collectionId: e.collectionId ?? null })),

    get_environment: async (args) => maskNode(requireEnvironment(store, requireString(args.environmentId, 'environmentId'))),

    // Whole-environment patch — `patch.variables` replaces the entire array,
    // same contract as set_collection_variables/set_node_headers. `patch` may
    // also include `collectionId` to move the environment between global
    // (null) and a collection's scope. For touching one or a few variables
    // without resending the rest, use set_environment_variable /
    // delete_environment_variable instead.
    update_environment: async (args) => {
      const id = requireString(args.environmentId, 'environmentId');
      const env = requireEnvironment(store, id);
      const { name, collectionId, variables } = (args.patch ?? {}) as Partial<Environment>;
      if (collectionId) requireCollection(store, collectionId);
      const patch: Partial<Environment> = {
        ...(name === undefined ? {} : { name }),
        ...(collectionId === undefined ? {} : { collectionId }),
        ...(variables === undefined ? {} : { variables: keepRows(fillRows(variables), env.variables) }),
      };
      store.updateEnvironment(id, patch);
      return { ok: true };
    },

    // Upsert one variable by key — creates it (enabled by default) if no
    // existing row has that key, otherwise patches only the fields passed.
    // Only replaces the one row; every other variable is left untouched.
    set_environment_variable: async (args) => {
      const id = requireString(args.environmentId, 'environmentId');
      const env = requireEnvironment(store, id);
      const key = requireString(args.key, 'key');
      const idx = env.variables.findIndex((v) => v.key === key);
      const variables = [...env.variables];
      if (idx >= 0) {
        const stored = variables[idx];
        // Without a new value it is as if the client had sent the mask.
        [variables[idx]] = keepRows([{
          ...stored,
          value: typeof args.value === 'string' ? args.value : stored.secret ? REDACTED_PLACEHOLDER : stored.value,
          ...(typeof args.enabled === 'boolean' ? { enabled: args.enabled } : {}),
          ...(typeof args.secret === 'boolean' ? { secret: args.secret } : {}),
        }], [stored]);
      } else {
        variables.push({
          id: uid(),
          key,
          value: typeof args.value === 'string' ? args.value : '',
          enabled: typeof args.enabled === 'boolean' ? args.enabled : true,
          ...(typeof args.secret === 'boolean' ? { secret: args.secret } : {}),
        });
      }
      store.updateEnvironment(id, { variables });
      return { ok: true, variable: maskRows([variables[idx >= 0 ? idx : variables.length - 1]])[0] };
    },

    // Remove one variable by key. No-op (ok:true, deleted:false) if the key
    // wasn't present, rather than erroring.
    delete_environment_variable: async (args) => {
      const id = requireString(args.environmentId, 'environmentId');
      const env = requireEnvironment(store, id);
      const key = requireString(args.key, 'key');
      const variables = env.variables.filter((v) => v.key !== key);
      const deleted = variables.length !== env.variables.length;
      if (deleted) store.updateEnvironment(id, { variables });
      return { ok: true, deleted };
    },

    set_active_environment: async (args) => {
      const envId = (args.environmentId ?? null) as string | null;
      if (envId !== null) requireEnvironment(store, envId);
      if (args.scope === 'global') {
        store.setActiveGlobalEnv(envId);
      } else {
        const collectionId = requireString(args.collectionId, 'collectionId');
        requireCollection(store, collectionId);
        store.setActiveCollectionEnv(collectionId, envId);
      }
      return { ok: true };
    },

    get_request: async (args) => maskRequest(findRequestWithCollection(store, requireString(args.requestId, 'requestId')).request),

    // `patch.script`/`.auth`/`.body`/`.settings` may be a full object (same
    // as a plain replace) or a partial one — e.g. { script: { req: "..." } }
    // changes only the pre-request script and leaves the post-response one
    // (script.res) as-is, rather than clobbering it. See mergeScript/
    // mergeAuth/mergeBody/mergeSettings above.
    update_request: async (args) => {
      const id = requireString(args.requestId, 'requestId');
      const { request } = findRequestWithCollection(store, id);
      // `id` and `type` come along when a client sends back what it read.
      const { id: _id, type: _type, ...patch } = (args.patch ?? {}) as Partial<ApiRequest>;
      const merged: Partial<ApiRequest> = { ...patch };
      if (patch.params) merged.params = fillRows(patch.params);
      if (patch.pathParams) merged.pathParams = fillRows(patch.pathParams);
      if (patch.assertions) merged.assertions = fillAssertions(patch.assertions);
      // The params table is what gets sent; the address bar keeps it in step
      // with the URL, so a URL patch has to as well.
      if (typeof patch.url === 'string' && !('params' in patch)) merged.params = paramsFromUrl(patch.url, request.params);
      if ('script' in patch) merged.script = mergeScript(request.script, patch.script);
      if ('auth' in patch) merged.auth = mergeAuth(request.auth, patch.auth);
      if (patch.headers) merged.headers = keepRows(fillRows(patch.headers), request.headers);
      if ('body' in patch) merged.body = mergeBody(request.body, patch.body);
      if ('settings' in patch) merged.settings = mergeSettings(request.settings, patch.settings);
      store.updateRequest(id, merged);
      // `store` is this render's snapshot and does not have the update yet.
      return maskRequest({ ...request, ...merged });
    },

    create_request: async (args) => {
      const collectionId = requireString(args.collectionId, 'collectionId');
      requireCollection(store, collectionId);
      const folderId = typeof args.folderId === 'string' ? args.folderId : undefined;
      if (folderId) requireFolder(store, collectionId, folderId);
      const req = requestFrom(args.request);
      store.addRequest(collectionId, req, folderId);
      return maskRequest(req);
    },

    run_request: async (args, { signal }) => {
      const id = requireString(args.requestId, 'requestId');
      const { request } = findRequestWithCollection(store, id);
      // Recorded in History like a Send, as the tool description says.
      return summarizeRun(await runRequest(request, {}, signal, envIdArg(args), { recordHistory: true }));
    },

    // A request that is not saved anywhere but History.
    send_request: async (args, { signal }) => {
      const request = requestFrom(args.request);
      if (!request.url.trim()) throw new Error('"request.url" is required');
      return summarizeRun(await runRequest(request, {}, signal, envIdArg(args), { recordHistory: true }));
    },

    run_collection: async (args, { signal, progress }) => {
      const collectionId = requireString(args.collectionId, 'collectionId');
      const requests = requestsUnder(store, collectionId, typeof args.folderId === 'string' ? args.folderId : undefined);
      if (requests.length === 0) throw new Error('There are no requests to run there.');
      const sensitive = new Set<string>();
      const report = await runInOrder(
        requests,
        async (request, stop) => {
          const result = await runRequest(request, {}, stop, envIdArg(args));
          for (const v of result.sensitiveValues ?? []) sensitive.add(v);
          return result;
        },
        {
          stopOnFailure: args.stopOnFailure === true,
          ...(typeof args.maxSeconds === 'number' ? { timeLimitMs: args.maxSeconds * 1000 } : {}),
          signal,
          // A script can jump back, so more requests may run than there are.
          onStep: (done, row) => progress(done, Math.max(done, requests.length), `${row.name}: ${row.ok ? 'ok' : 'failed'}`),
        },
      );
      return redactStrings(report, [...sensitive]);
    },

    search_requests: async (args) =>
      searchRequests(store.collections, requireString(args.query, 'query'), limitArg(args.limit, 20, 100)).map((hit) => ({
        id: hit.request.id, name: hit.request.name, method: hit.request.method, url: hit.request.url,
        collectionId: hit.collectionId, path: hit.path.join(' / '),
      })),

    // What the Import dialog takes. Scripts are someone else's code that would
    // run on the next send; the dialog shows them for review first, which
    // nobody can do here, so they are left out.
    import_requests: async (args) => {
      const imported = await readImport(requireString(args.content, 'content'), typeof args.fileName === 'string' ? args.fileName : '');
      if (imported.kind === 'environment') {
        return { kind: 'environment', environmentId: store.importEnvironment(imported.environment), name: imported.environment.name };
      }
      if (imported.kind === 'request') {
        const wanted = typeof args.collectionId === 'string' ? requireCollection(store, args.collectionId).id : store.collections[0]?.id;
        const collectionId = wanted ?? store.addCollection();
        store.addRequest(collectionId, imported.request);
        return { kind: 'request', requestId: imported.request.id, collectionId };
      }
      const scripts = findScripts(imported.collection).length;
      const collection = scripts > 0 ? stripScripts(imported.collection) : imported.collection;
      store.importCollection(collection);
      return {
        kind: 'collection', collectionId: collection.id, name: collection.name, items: summarizeItems(collection.items),
        warnings: imported.warnings,
        ...(scripts > 0 ? { scriptsLeftOut: scripts, note: 'Scripts were not imported. The user can import the file in the API Client to review and keep them.' } : {}),
      };
    },

    list_history: async (args) => store.history.slice(0, limitArg(args.limit, 20, 50)).map(summarizeHistory),

    get_history_entry: async (args) => {
      const id = requireString(args.historyId, 'historyId');
      const entry = store.history.find((h) => h.id === id);
      if (!entry) throw new Error(`No history entry with id "${id}"`);
      return {
        ...summarizeHistory(entry),
        request: entry.request && maskRequest(entry.request),
        response: summarizeResponseForMcp(entry.response ?? null, typeof args.bodyOffset === 'number' ? args.bodyOffset : 0),
        tests: entry.tests ?? [],
        ...summarizeLogsForMcp(entry.logs ?? []),
      };
    },

    // ── folders & tree structure ────────────────────────────────────────

    add_folder: async (args) => {
      const collectionId = requireString(args.collectionId, 'collectionId');
      requireCollection(store, collectionId);
      const parentId = typeof args.parentId === 'string' ? args.parentId : undefined;
      if (parentId) requireFolder(store, collectionId, parentId);
      const id = store.addItem(collectionId, 'folder', parentId);
      if (typeof args.name === 'string' && args.name) store.renameItem(id, args.name);
      return { id };
    },

    rename_item: async (args) => {
      const id = requireString(args.itemId, 'itemId');
      findItemWithCollection(store, id); // throws if unknown
      store.renameItem(id, requireString(args.name, 'name'));
      return { ok: true };
    },

    // Deletes a request OR a folder (and everything inside it).
    delete_item: async (args) => {
      const id = requireString(args.itemId, 'itemId');
      const { collectionId } = findItemWithCollection(store, id);
      store.deleteItem(collectionId, id);
      return { ok: true };
    },

    clone_item: async (args) => {
      const id = requireString(args.itemId, 'itemId');
      const { collectionId } = findItemWithCollection(store, id);
      store.cloneItem(collectionId, id);
      return { ok: true };
    },

    // Move (cut) an item to a new spot. `targetId` may be a collection,
    // folder, or request/folder sibling; `where` says where relative to it.
    move_item: async (args) => {
      const sourceId = requireString(args.sourceId, 'sourceId');
      const targetId = requireString(args.targetId, 'targetId');
      const where = requireWhere(args.where);
      findItemWithCollection(store, sourceId);
      requireTarget(store, targetId);
      store.moveItem(sourceId, targetId, where);
      return { ok: true };
    },

    // Copy (not cut) an item to a new spot — same targeting as move_item.
    copy_item: async (args) => {
      const sourceId = requireString(args.sourceId, 'sourceId');
      const targetId = requireString(args.targetId, 'targetId');
      const where = requireWhere(args.where);
      findItemWithCollection(store, sourceId);
      requireTarget(store, targetId);
      store.copyItem(sourceId, targetId, where);
      return { ok: true };
    },

    // ── collections ──────────────────────────────────────────────────────

    add_collection: async (args) => {
      const id = store.addCollection();
      if (typeof args.name === 'string' && args.name) store.renameCollection(id, args.name);
      return { id };
    },

    rename_collection: async (args) => {
      const id = requireString(args.collectionId, 'collectionId');
      requireCollection(store, id);
      store.renameCollection(id, requireString(args.name, 'name'));
      return { ok: true };
    },

    delete_collection: async (args) => {
      const id = requireString(args.collectionId, 'collectionId');
      requireCollection(store, id);
      store.deleteCollection(id);
      return { ok: true };
    },

    clone_collection: async (args) => {
      const id = requireString(args.collectionId, 'collectionId');
      requireCollection(store, id);
      store.cloneCollection(id);
      return { ok: true };
    },

    set_collection_variables: async (args) => {
      const collectionId = requireString(args.collectionId, 'collectionId');
      const stored = requireCollection(store, collectionId).variables ?? [];
      store.setCollectionVariables(collectionId, keepRows(fillRows((args.variables ?? []) as KeyValue[]), stored));
      return { ok: true };
    },

    // ── folder/collection-level script, auth, and headers — inherited by ──
    // ── every request under them. A request's OWN script/auth/headers are ──
    // ── just fields on it (see update_request's patch.script/.auth/.headers) ──

    // `script` may be a full { req, res } object or a partial one — merges
    // onto whatever this node's own script already is, same as
    // update_request's patch.script (see mergeScript above).
    set_node_script: async (args) => {
      const collectionId = requireString(args.collectionId, 'collectionId');
      const nodeId = typeof args.nodeId === 'string' ? args.nodeId : null;
      const node = requireNode(store, collectionId, nodeId);
      store.setNodeScript(collectionId, nodeId, mergeScript(node.script, args.script));
      return { ok: true };
    },

    // `auth` may be a full Auth object or a partial one — merges onto
    // whatever this node's own auth already is, same as update_request's
    // patch.auth (see mergeAuth above).
    set_node_auth: async (args) => {
      const collectionId = requireString(args.collectionId, 'collectionId');
      const nodeId = typeof args.nodeId === 'string' ? args.nodeId : null;
      const node = requireNode(store, collectionId, nodeId);
      refuseUnknown(args.auth, newAuth(), 'auth');
      store.setNodeAuth(collectionId, nodeId, mergeAuth(node.auth, args.auth));
      return { ok: true };
    },

    set_node_headers: async (args) => {
      const collectionId = requireString(args.collectionId, 'collectionId');
      const nodeId = typeof args.nodeId === 'string' ? args.nodeId : null;
      const node = requireNode(store, collectionId, nodeId);
      store.setNodeHeaders(collectionId, nodeId, keepRows(fillRows((args.headers ?? []) as KeyValue[]), node.headers ?? []));
      return { ok: true };
    },

    // ── environments ─────────────────────────────────────────────────────

    add_environment: async (args) => {
      const collectionId = (typeof args.collectionId === 'string' ? args.collectionId : null);
      if (collectionId) requireCollection(store, collectionId);
      // One write: an add followed by updates in the same tick could undo
      // the add (it read the environments from this render).
      const name = typeof args.name === 'string' && args.name ? args.name : undefined;
      const variables = fillRows((args.variables ?? []) as KeyValue[]);
      if (name === undefined && variables.length === 0) return { id: store.addEnvironment(collectionId) };
      const id = store.importEnvironment(newEnvironment(name ?? 'New Environment', collectionId, variables));
      return { id };
    },

    duplicate_environment: async (args) => {
      const id = requireString(args.environmentId, 'environmentId');
      requireEnvironment(store, id);
      const newId = store.duplicateEnvironment(id);
      return { id: newId };
    },

    delete_environment: async (args) => {
      const id = requireString(args.environmentId, 'environmentId');
      requireEnvironment(store, id);
      store.deleteEnvironment(id);
      return { ok: true };
    },

    import_environment: async (args) => {
      const name = requireString(args.name, 'name');
      const collectionId = (typeof args.collectionId === 'string' ? args.collectionId : null);
      if (collectionId) requireCollection(store, collectionId);
      const env = newEnvironment(name, collectionId, fillRows((args.variables ?? []) as KeyValue[]));
      const id = store.importEnvironment(env);
      return { id };
    },
  };
}

// Mounted once at the app root (McpToolBridges.tsx), on the same store the
// screen uses. Handlers are read through a ref, so the one listener always
// answers with the latest state.
export function useMcpBridge(store: ApiStore, runRequest: RunRequestFn): void {
  const sdk = usePluginSdkFor('api-client');
  const handlersRef = useRef<Record<string, McpToolHandler>>({});
  handlersRef.current = buildHandlers(store, runRequest);

  useEffect(() => {
    if (!isTauri) return;
    return startMcpBridge({
      tools: { [sdk.id]: API_CLIENT_MCP_TOOLS },
      handlers: () => handlersRef.current,
      io: sdk.native,
      serial: { long: ['run_request', 'send_request', 'run_collection'] },
    });
  }, [sdk]);
}
