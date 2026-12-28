import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import type { ApiStore } from './store';
import type { ApiRequest, Collection, Environment } from './types';
import { newRequest } from './types';

/**
 * `isTauri` (`@/lib/platform`) is computed once at module load from
 * `'__TAURI_INTERNALS__' in window`, so — same gotcha as
 * useTauriFileDrop.test.ts — it must be set BEFORE importing `mcpBridge.ts`,
 * with `vi.resetModules()` forcing a fresh load, or the bridge's effect
 * no-ops in plain jsdom.
 */

const listenMock = vi.fn();
const invokeMock = vi.fn();
const unlisten = vi.fn();

vi.mock('@tauri-apps/api/event', () => ({ listen: (...args: unknown[]) => listenMock(...args) }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));

type CallHandler = (event: { payload: { id: string; tool: string; args: Record<string, unknown> } }) => void;

async function renderBridge(store: ApiStore, runRequest: (...args: unknown[]) => unknown) {
  vi.resetModules();
  (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {};
  const { useMcpBridge } = await import('./mcpBridge');
  return renderHook(() => useMcpBridge(store, runRequest as never));
}

function makeRequest(overrides: Partial<ApiRequest> = {}): ApiRequest {
  return newRequest({ name: 'Get thing', method: 'GET', url: '/thing', ...overrides });
}

function makeStore(overrides: Partial<ApiStore> = {}): ApiStore {
  const req = makeRequest({});
  const collections: Collection[] = [{ id: 'c1', name: 'Demo', items: [req] }];
  const environments: Environment[] = [{ id: 'e1', name: 'Prod', variables: [], collectionId: null }];
  return {
    collections,
    environments,
    updateRequest: vi.fn(),
    addRequest: vi.fn(),
    deleteItem: vi.fn(),
    addItem: vi.fn().mockReturnValue('new-item-id'),
    renameItem: vi.fn(),
    cloneItem: vi.fn(),
    moveItem: vi.fn(),
    copyItem: vi.fn(),
    addCollection: vi.fn().mockReturnValue('new-collection-id'),
    renameCollection: vi.fn(),
    deleteCollection: vi.fn(),
    cloneCollection: vi.fn(),
    setCollectionVariables: vi.fn(),
    setNodeScript: vi.fn(),
    setNodeAuth: vi.fn(),
    setNodeHeaders: vi.fn(),
    updateEnvironment: vi.fn(),
    setActiveGlobalEnv: vi.fn(),
    setActiveCollectionEnv: vi.fn(),
    addEnvironment: vi.fn().mockReturnValue('new-env-id'),
    duplicateEnvironment: vi.fn().mockReturnValue('dup-env-id'),
    deleteEnvironment: vi.fn(),
    importEnvironment: vi.fn().mockReturnValue('imported-env-id'),
    ...overrides,
  } as unknown as ApiStore;
}

beforeEach(() => {
  listenMock.mockReset();
  invokeMock.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
});

describe('useMcpBridge — web build (no __TAURI_INTERNALS__)', () => {
  it('never registers a listener outside Tauri', async () => {
    vi.resetModules();
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    const { useMcpBridge } = await import('./mcpBridge');
    renderHook(() => useMcpBridge(makeStore(), vi.fn() as never));
    await new Promise((r) => setTimeout(r, 0));
    expect(listenMock).not.toHaveBeenCalled();
  });
});

describe('useMcpBridge — Tauri desktop', () => {
  let capturedCb: CallHandler | undefined;

  beforeEach(() => {
    capturedCb = undefined;
    unlisten.mockClear();
    listenMock.mockImplementation((event: string, cb: CallHandler) => {
      if (event === 'mcp:call') capturedCb = cb;
      return Promise.resolve(unlisten);
    });
  });

  let callSeq = 0;

  async function call(store: ApiStore, tool: string, args: Record<string, unknown>, runRequest: (...a: unknown[]) => unknown = vi.fn()) {
    await renderBridge(store, runRequest);
    await waitFor(() => expect(capturedCb).toBeDefined());
    const id = `call-${++callSeq}`;
    invokeMock.mockClear();
    capturedCb!({ payload: { id, tool, args } });
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('mcp_respond', expect.objectContaining({ id })));
    return invokeMock.mock.calls.find((c) => c[0] === 'mcp_respond' && (c[1] as { id: string }).id === id)?.[1] as { id: string; result: unknown; error: unknown };
  }

  it('listens for calls and for cancelled ones, once each', async () => {
    await renderBridge(makeStore(), vi.fn());
    await waitFor(() => expect(listenMock).toHaveBeenCalledTimes(2));
    expect(listenMock.mock.calls.map((c) => c[0])).toEqual(['mcp:cancel', 'mcp:call']);
  });

  it('list_collections returns a summarized tree', async () => {
    const store = makeStore();
    const res = await call(store, 'list_collections', {});
    expect(res.error).toBeNull();
    expect(res.result).toEqual([
      { id: 'c1', name: 'Demo', items: [{ id: store.collections[0].items[0].id, type: 'request', name: 'Get thing', method: 'GET', url: '/thing' }] },
    ]);
  });

  it('get_collection returns collection-level fields with a summarized item tree (not full request bodies)', async () => {
    const store = makeStore();
    const res = await call(store, 'get_collection', { collectionId: 'c1' });
    expect(res.error).toBeNull();
    expect(res.result).toEqual({
      id: 'c1',
      name: 'Demo',
      items: [{ id: store.collections[0].items[0].id, type: 'request', name: 'Get thing', method: 'GET', url: '/thing' }],
    });
  });

  it('get_request finds a nested request and errors on an unknown id', async () => {
    const store = makeStore();
    const id = store.collections[0].items[0].id;
    const ok = await call(store, 'get_request', { requestId: id });
    expect(ok.error).toBeNull();
    expect((ok.result as ApiRequest).url).toBe('/thing');

    const bad = await call(store, 'get_request', { requestId: 'missing' });
    expect(bad.result).toBeNull();
    expect(bad.error).toMatch(/No request with id/);
  });

  it('update_request calls store.updateRequest with the given patch and returns the updated request', async () => {
    const store = makeStore();
    const id = store.collections[0].items[0].id;
    (store.updateRequest as ReturnType<typeof vi.fn>).mockImplementation((_reqId: string, patch: Partial<ApiRequest>) => {
      Object.assign(store.collections[0].items[0], patch);
    });
    const res = await call(store, 'update_request', { requestId: id, patch: { url: '/new-url?page=2' } });
    // The params table follows the URL, as the address bar keeps it.
    expect(store.updateRequest).toHaveBeenCalledWith(id, {
      url: '/new-url?page=2',
      params: [expect.objectContaining({ key: 'page', value: '2', enabled: true })],
    });
    // The reply is the request after the patch, not the render's snapshot.
    expect((res.result as ApiRequest).url).toBe('/new-url?page=2');
  });

  it('update_request patch.script only touches the given side (req/res), leaving the other untouched', async () => {
    const store = makeStore();
    const req = store.collections[0].items[0] as ApiRequest;
    req.script = { req: 'existing pre-script', res: 'existing post-script' };

    await call(store, 'update_request', { requestId: req.id, patch: { script: { req: 'new pre-script' } } });
    expect(store.updateRequest).toHaveBeenCalledWith(req.id, {
      script: { req: 'new pre-script', res: 'existing post-script' },
    });
  });

  it('update_request patch.auth merges a partial nested apiKey patch without dropping the rest of auth', async () => {
    const store = makeStore();
    const req = store.collections[0].items[0] as ApiRequest;
    req.auth = {
      type: 'apikey', token: '', username: '', password: '',
      apiKey: { key: 'X-Api-Key', value: 'old-value', placement: 'header' },
      oauth2: { grantType: 'client_credentials', tokenUrl: '', clientId: '', clientSecret: '', scope: '', username: '', password: '' },
    };

    await call(store, 'update_request', { requestId: req.id, patch: { auth: { apiKey: { value: 'new-value' } } } });
    expect(store.updateRequest).toHaveBeenCalledWith(req.id, {
      auth: expect.objectContaining({
        type: 'apikey',
        apiKey: { key: 'X-Api-Key', value: 'new-value', placement: 'header' },
      }),
    });
  });

  it('update_request patch.body merges onto the existing body, leaving unrelated fields (e.g. form) intact', async () => {
    const store = makeStore();
    const req = store.collections[0].items[0] as ApiRequest;
    req.body = { mode: 'json', raw: '{}', form: [{ id: 'f1', key: 'a', value: 'b', enabled: true }] };

    await call(store, 'update_request', { requestId: req.id, patch: { body: { raw: '{"x":1}' } } });
    expect(store.updateRequest).toHaveBeenCalledWith(req.id, {
      body: { mode: 'json', raw: '{"x":1}', form: [{ id: 'f1', key: 'a', value: 'b', enabled: true }] },
    });
  });

  it('update_request patch.settings merges onto the existing settings', async () => {
    const store = makeStore();
    const req = store.collections[0].items[0] as ApiRequest;
    req.settings = { encodeUrl: true, followRedirects: false, maxRedirects: 3, timeout: 5000, tags: ['slow'], verifyTls: true };

    await call(store, 'update_request', { requestId: req.id, patch: { settings: { timeout: 9000 } } });
    expect(store.updateRequest).toHaveBeenCalledWith(req.id, {
      settings: { encodeUrl: true, followRedirects: false, maxRedirects: 3, timeout: 9000, tags: ['slow'], verifyTls: true },
    });
  });

  it('create_request adds a request under the given collection/folder', async () => {
    const store = makeStore();
    const res = await call(store, 'create_request', { collectionId: 'c1', request: { name: 'New', url: '/x' } });
    expect(store.addRequest).toHaveBeenCalledWith('c1', expect.objectContaining({ name: 'New', url: '/x' }), undefined);
    expect((res.result as ApiRequest).name).toBe('New');
  });

  it('create_request errors for an unknown collection, without calling addRequest', async () => {
    const store = makeStore();
    const res = await call(store, 'create_request', { collectionId: 'nope', request: {} });
    expect(res.error).toMatch(/No collection with id/);
    expect(store.addRequest).not.toHaveBeenCalled();
  });

  it('delete_item resolves the owning collection id and calls store.deleteItem (works for a request)', async () => {
    const store = makeStore();
    const id = store.collections[0].items[0].id;
    const res = await call(store, 'delete_item', { itemId: id });
    expect(store.deleteItem).toHaveBeenCalledWith('c1', id);
    expect(res.result).toEqual({ ok: true });
  });

  it('delete_item also resolves a folder id, and errors on an unknown id', async () => {
    const store = makeStore();
    const folder = { type: 'folder' as const, id: 'f1', name: 'Sub', items: [] };
    store.collections[0].items.push(folder);
    const res = await call(store, 'delete_item', { itemId: 'f1' });
    expect(store.deleteItem).toHaveBeenCalledWith('c1', 'f1');
    expect(res.result).toEqual({ ok: true });

    const bad = await call(store, 'delete_item', { itemId: 'nope' });
    expect(bad.error).toMatch(/No collection\/folder\/request item with id/);
  });

  it('add_folder creates a folder and optionally renames it', async () => {
    const store = makeStore();
    const res = await call(store, 'add_folder', { collectionId: 'c1', name: 'New Folder' });
    expect(store.addItem).toHaveBeenCalledWith('c1', 'folder', undefined);
    expect(store.renameItem).toHaveBeenCalledWith('new-item-id', 'New Folder');
    expect(res.result).toEqual({ id: 'new-item-id' });
  });

  it('rename_item / clone_item / move_item / copy_item forward to the matching store action', async () => {
    const store = makeStore();
    const id = store.collections[0].items[0].id;

    await call(store, 'rename_item', { itemId: id, name: 'Renamed' });
    expect(store.renameItem).toHaveBeenCalledWith(id, 'Renamed');

    await call(store, 'clone_item', { itemId: id });
    expect(store.cloneItem).toHaveBeenCalledWith('c1', id);

    await call(store, 'move_item', { sourceId: id, targetId: 'c1', where: 'inside' });
    expect(store.moveItem).toHaveBeenCalledWith(id, 'c1', 'inside');

    await call(store, 'copy_item', { sourceId: id, targetId: 'c1' });
    expect(store.copyItem).toHaveBeenCalledWith(id, 'c1', 'inside');
  });

  it('add_collection / rename_collection / delete_collection / clone_collection', async () => {
    const store = makeStore();
    const created = await call(store, 'add_collection', { name: 'New Coll' });
    expect(store.renameCollection).toHaveBeenCalledWith('new-collection-id', 'New Coll');
    expect(created.result).toEqual({ id: 'new-collection-id' });

    await call(store, 'rename_collection', { collectionId: 'c1', name: 'Renamed' });
    expect(store.renameCollection).toHaveBeenCalledWith('c1', 'Renamed');

    await call(store, 'clone_collection', { collectionId: 'c1' });
    expect(store.cloneCollection).toHaveBeenCalledWith('c1');

    await call(store, 'delete_collection', { collectionId: 'c1' });
    expect(store.deleteCollection).toHaveBeenCalledWith('c1');
  });

  it('set_collection_variables forwards the variables array', async () => {
    const store = makeStore();
    const vars = [{ id: 'v1', key: 'base', value: 'https://x', enabled: true }];
    await call(store, 'set_collection_variables', { collectionId: 'c1', variables: vars });
    expect(store.setCollectionVariables).toHaveBeenCalledWith('c1', vars);
  });

  it('set_node_auth / set_node_headers default nodeId to null for the collection root', async () => {
    const store = makeStore();
    await call(store, 'set_node_auth', { collectionId: 'c1', auth: { type: 'bearer', token: 't' } });
    // Merges onto the (absent) existing auth, so a full Auth object comes out
    // even though only type/token were passed — see mergeAuth.
    expect(store.setNodeAuth).toHaveBeenCalledWith('c1', null, expect.objectContaining({
      type: 'bearer', token: 't',
      apiKey: { key: '', value: '', placement: 'header' },
      oauth2: expect.objectContaining({ grantType: 'client_credentials' }),
    }));

    store.collections[0].items.push({ id: 'f1', type: 'folder', name: 'F', items: [] } as unknown as Collection['items'][number]);
    await call(store, 'set_node_headers', { collectionId: 'c1', nodeId: 'f1', headers: [{ id: 'h1', key: 'X', value: 'Y', enabled: true }] });
    expect(store.setNodeHeaders).toHaveBeenCalledWith('c1', 'f1', [{ id: 'h1', key: 'X', value: 'Y', enabled: true }]);

    const missing = await call(store, 'set_node_headers', { collectionId: 'c1', nodeId: 'no-such-folder', headers: [] });
    expect(missing.error).toMatch(/No folder with id "no-such-folder"/);
  });

  it('set_node_script merges a partial patch onto the node\'s existing script instead of replacing it', async () => {
    const store = makeStore();
    store.collections[0].script = { req: 'existing pre-script', res: 'existing post-script' };

    await call(store, 'set_node_script', { collectionId: 'c1', script: { req: 'new pre-script' } });
    expect(store.setNodeScript).toHaveBeenCalledWith('c1', null, { req: 'new pre-script', res: 'existing post-script' });
  });

  it('set_node_script errors for an unknown folder id, without calling setNodeScript', async () => {
    const store = makeStore();
    const res = await call(store, 'set_node_script', { collectionId: 'c1', nodeId: 'missing-folder', script: { req: 'x' } });
    expect(res.error).toMatch(/No folder with id/);
    expect(store.setNodeScript).not.toHaveBeenCalled();
  });

  it('set_node_auth merges a partial nested apiKey patch onto the node\'s existing auth', async () => {
    const store = makeStore();
    store.collections[0].auth = {
      type: 'apikey', token: '', username: '', password: '',
      apiKey: { key: 'X-Api-Key', value: 'old-value', placement: 'header' },
      oauth2: { grantType: 'client_credentials', tokenUrl: '', clientId: '', clientSecret: '', scope: '', username: '', password: '' },
    };

    await call(store, 'set_node_auth', { collectionId: 'c1', auth: { apiKey: { value: 'new-value' } } });
    expect(store.setNodeAuth).toHaveBeenCalledWith('c1', null, expect.objectContaining({
      type: 'apikey',
      apiKey: { key: 'X-Api-Key', value: 'new-value', placement: 'header' },
    }));
  });

  it('add_environment creates then optionally names/seeds variables', async () => {
    const store = makeStore();
    // Named/seeded in one write: an add plus updates in the same tick could
    // undo the add.
    const res = await call(store, 'add_environment', { collectionId: 'c1', name: 'Staging', variables: [{ id: 'v1', key: 'k', value: 'v', enabled: true }] });
    expect(store.importEnvironment).toHaveBeenCalledWith(expect.objectContaining({
      name: 'Staging', collectionId: 'c1', variables: [expect.objectContaining({ key: 'k', value: 'v' })],
    }));
    expect(store.updateEnvironment).not.toHaveBeenCalled();
    expect(res.result).toEqual({ id: 'imported-env-id' });

    const bare = await call(store, 'add_environment', { collectionId: 'c1' });
    expect(store.addEnvironment).toHaveBeenCalledWith('c1');
    expect(bare.result).toEqual({ id: 'new-env-id' });
  });

  it('duplicate_environment / delete_environment / import_environment', async () => {
    const store = makeStore();
    const dup = await call(store, 'duplicate_environment', { environmentId: 'e1' });
    expect(store.duplicateEnvironment).toHaveBeenCalledWith('e1');
    expect(dup.result).toEqual({ id: 'dup-env-id' });

    await call(store, 'delete_environment', { environmentId: 'e1' });
    expect(store.deleteEnvironment).toHaveBeenCalledWith('e1');

    const imported = await call(store, 'import_environment', { name: 'Imported', collectionId: null, variables: [] });
    expect(store.importEnvironment).toHaveBeenCalledWith(expect.objectContaining({ name: 'Imported', collectionId: null, variables: [] }));
    expect(imported.result).toEqual({ id: 'imported-env-id' });
  });

  it('list_environments / get_environment / update_environment', async () => {
    const store = makeStore();
    const list = await call(store, 'list_environments', {});
    expect(list.result).toEqual([{ id: 'e1', name: 'Prod', collectionId: null }]);

    const got = await call(store, 'get_environment', { environmentId: 'e1' });
    expect(got.result).toMatchObject({ id: 'e1', name: 'Prod' });

    const patched = await call(store, 'update_environment', { environmentId: 'e1', patch: { name: 'Renamed' } });
    expect(store.updateEnvironment).toHaveBeenCalledWith('e1', { name: 'Renamed' });
    expect(patched.result).toEqual({ ok: true });

    const missing = await call(store, 'get_environment', { environmentId: 'nope' });
    expect(missing.error).toMatch(/No environment with id/);
  });

  it('set_environment_variable creates a new row when the key is absent, patches only given fields when present', async () => {
    const store = makeStore();

    const created = await call(store, 'set_environment_variable', { environmentId: 'e1', key: 'API_KEY', value: 'abc' });
    expect(store.updateEnvironment).toHaveBeenLastCalledWith('e1', {
      variables: [expect.objectContaining({ key: 'API_KEY', value: 'abc', enabled: true })],
    });
    expect(created.result).toMatchObject({ variable: { key: 'API_KEY', value: 'abc', enabled: true } });

    // Simulate the store applying that write, then patch just `enabled`.
    store.environments[0].variables = [{ id: 'v1', key: 'API_KEY', value: 'abc', enabled: true }];
    const patched = await call(store, 'set_environment_variable', { environmentId: 'e1', key: 'API_KEY', enabled: false });
    expect(store.updateEnvironment).toHaveBeenLastCalledWith('e1', {
      variables: [{ id: 'v1', key: 'API_KEY', value: 'abc', enabled: false }],
    });
    expect(patched.result).toMatchObject({ variable: { key: 'API_KEY', value: 'abc', enabled: false } });
  });

  it('delete_environment_variable removes only the matching key and no-ops when absent', async () => {
    const store = makeStore();
    store.environments[0].variables = [
      { id: 'v1', key: 'KEEP', value: '1', enabled: true },
      { id: 'v2', key: 'DROP', value: '2', enabled: true },
    ];

    const res = await call(store, 'delete_environment_variable', { environmentId: 'e1', key: 'DROP' });
    expect(store.updateEnvironment).toHaveBeenCalledWith('e1', {
      variables: [{ id: 'v1', key: 'KEEP', value: '1', enabled: true }],
    });
    expect(res.result).toEqual({ ok: true, deleted: true });

    (store.updateEnvironment as ReturnType<typeof vi.fn>).mockClear();
    const noop = await call(store, 'delete_environment_variable', { environmentId: 'e1', key: 'NOPE' });
    expect(store.updateEnvironment).not.toHaveBeenCalled();
    expect(noop.result).toEqual({ ok: true, deleted: false });
  });

  it('set_active_environment routes to global vs. collection scope', async () => {
    const store = makeStore();
    await call(store, 'set_active_environment', { scope: 'global', environmentId: 'e1' });
    expect(store.setActiveGlobalEnv).toHaveBeenCalledWith('e1');

    await call(store, 'set_active_environment', { scope: 'collection', collectionId: 'c1', environmentId: null });
    expect(store.setActiveCollectionEnv).toHaveBeenCalledWith('c1', null);
  });

  it('set_node_script forwards to store.setNodeScript, defaulting nodeId to null for the collection root', async () => {
    const store = makeStore();
    const res = await call(store, 'set_node_script', { collectionId: 'c1', script: { req: 'a', res: 'b' } });
    expect(store.setNodeScript).toHaveBeenCalledWith('c1', null, { req: 'a', res: 'b' });
    expect(res.result).toEqual({ ok: true });
  });

  it('run_request calls runRequest with the resolved request and forwards its outcome', async () => {
    const store = makeStore();
    const id = store.collections[0].items[0].id;
    const runRequest = vi.fn().mockResolvedValue({
      response: { status: 200, statusText: 'OK', ok: true, headers: [], body: '{}', contentType: 'application/json', timeMs: 12, sizeBytes: 2 },
      tests: [], logs: [], error: null,
    });
    const res = await call(store, 'run_request', { requestId: id, environmentId: 'e1' }, runRequest);
    expect(runRequest).toHaveBeenCalledWith(expect.objectContaining({ id }), {}, expect.any(AbortSignal), 'e1', { recordHistory: true });
    expect((res.result as { response: { status: number } }).response.status).toBe(200);
  });

  it('run_request never returns vault or secret values, even when the server echoes them', async () => {
    const store = makeStore();
    const id = store.collections[0].items[0].id;
    const runRequest = vi.fn().mockResolvedValue({
      response: {
        status: 200, statusText: 'OK', ok: true, headers: [['x-echo', 'VAULT-ONLY-SECRET']],
        body: '{"key":"SUPER-SECRET-123"}', contentType: 'application/json', timeMs: 1, sizeBytes: 2,
        url: 'https://api.test/v?token=VAULT-ONLY-SECRET',
      },
      tests: [{ name: 'has SUPER-SECRET-123', passed: true }],
      logs: [{ level: 'log', text: 'token VAULT-ONLY-SECRET' }],
      error: null,
      sensitiveValues: ['VAULT-ONLY-SECRET', 'SUPER-SECRET-123'],
    });
    const res = await call(store, 'run_request', { requestId: id }, runRequest);
    const text = JSON.stringify(res.result);
    expect(text).not.toContain('VAULT-ONLY-SECRET');
    expect(text).not.toContain('SUPER-SECRET-123');
    expect(text).not.toContain('sensitiveValues');
  });

  it("run_request leaves the Console's sent-command entry out (it holds resolved headers)", async () => {
    const store = makeStore();
    const id = store.collections[0].items[0].id;
    const runRequest = vi.fn().mockResolvedValue({
      response: null,
      tests: [],
      logs: [
        { level: 'log', text: 'from a script' },
        { level: 'info', kind: 'command', text: "curl -H 'Authorization: Bearer live-token-123'" },
      ],
      error: null,
    });
    const res = await call(store, 'run_request', { requestId: id }, runRequest);
    const text = JSON.stringify(res.result);
    expect(text).toContain('from a script');
    expect(text).not.toContain('live-token-123');
  });

  it('run_request caps an oversized log array and trims oversized individual entries', async () => {
    const store = makeStore();
    const id = store.collections[0].items[0].id;
    const bigEntries = Array.from({ length: 250 }, (_, i) => ({ level: 'log' as const, text: `line ${i}` }));
    bigEntries[0] = { level: 'log', text: 'x'.repeat(3_000) };
    const runRequest = vi.fn().mockResolvedValue({
      response: { status: 200, statusText: 'OK', ok: true, headers: [], body: '{}', contentType: 'application/json', timeMs: 12, sizeBytes: 2 },
      tests: [], logs: bigEntries, error: null,
    });
    const res = await call(store, 'run_request', { requestId: id }, runRequest);
    const result = res.result as { logs: { text: string }[]; logsTruncated?: boolean; logsFullCount?: number };
    expect(result.logs).toHaveLength(200);
    expect(result.logsTruncated).toBe(true);
    expect(result.logsFullCount).toBe(250);
    expect(result.logs[0].text).toHaveLength(2_000 + '… (truncated)'.length);
  });

  it('run_request truncates an oversized text body and strips bodyBase64 for binary responses', async () => {
    const store = makeStore();
    const id = store.collections[0].items[0].id;
    const bigBody = 'x'.repeat(25_000);
    const runRequest = vi.fn().mockResolvedValue({
      response: {
        status: 200, statusText: 'OK', ok: true, headers: [], body: bigBody,
        contentType: 'application/octet-stream', timeMs: 12, sizeBytes: 25_000,
        binary: true, bodyBase64: Buffer.from(bigBody).toString('base64'),
      },
      tests: [], logs: [], error: null,
    });
    const res = await call(store, 'run_request', { requestId: id }, runRequest);
    const response = (res.result as { response: Record<string, unknown> }).response;
    expect(response.body).toHaveLength(20_000);
    expect(response.bodyTruncated).toBe(true);
    expect(response.bodyFullLength).toBe(25_000);
    expect(response.bodyBase64Omitted).toBe(true);
    expect(response).not.toHaveProperty('bodyBase64');
  });

  it('a long body can be read to its end, with nothing half-hidden at the cut', async () => {
    const body = `${'x'.repeat(19_995)}SECRET-VALUE${'y'.repeat(30_000)}`;
    const response = { status: 200, statusText: 'OK', ok: true, headers: [], body, contentType: 'text/plain', timeMs: 1, sizeBytes: 1 };
    const store = makeStore();
    const run = vi.fn().mockResolvedValue({ response, tests: [], logs: [], error: null, historyId: 'h1', sensitiveValues: ['SECRET-VALUE'] });
    const res = (await call(store, 'run_request', { requestId: store.collections[0].items[0].id }, run)).result as { historyId: string; response: { body: string; bodyNextOffset: number } };
    expect(res.historyId).toBe('h1');
    expect(res.response.bodyNextOffset).toBe(20_000);
    expect(res.response.body).not.toContain('SECR');

    const history = [{ id: 'h1', at: 0, method: 'GET' as const, url: '/', status: 200, ok: true, timeMs: 1, response }];
    const read = async (bodyOffset: number) =>
      ((await call(makeStore({ history }), 'get_history_entry', { historyId: 'h1', bodyOffset })).result as { response: { body: string; bodyNextOffset?: number } }).response;
    const second = await read(20_000);
    const third = await read(second.bodyNextOffset!);
    expect(body.slice(0, 20_000) + second.body + third.body).toBe(body);
    expect(third.bodyNextOffset).toBeUndefined();
  });

  it('create_request fills in what the client left out', async () => {
    const store = makeStore();
    const res = await call(store, 'create_request', {
      collectionId: 'c1',
      request: { url: '/find?q=1', headers: [{ key: 'X-A', value: '1' }], body: { mode: 'json', raw: '{}' }, auth: { type: 'bearer', token: 'secret-token' } },
    });
    const saved = vi.mocked(store.addRequest).mock.calls[0][1];
    expect(saved.params).toMatchObject([{ key: 'q', value: '1', enabled: true }]);
    expect(saved.headers).toMatchObject([{ key: 'X-A', enabled: true, id: expect.stringMatching(/.+/) }]);
    expect(saved.body).toEqual({ mode: 'json', raw: '{}', form: [] });
    expect(saved.auth.oauth2.grantType).toBe('client_credentials');
    expect(JSON.stringify(res.result)).not.toContain('secret-token');
  });

  it('refuses a field that a request does not have, at any depth', async () => {
    const store = makeStore();
    const named = async (tool: string, args: Record<string, unknown>) => (await call(store, tool, args)).error;
    expect(await named('create_request', { collectionId: 'c1', request: { uri: '/x' } })).toContain('"request.uri" is not a field');
    expect(await named('send_request', { request: { url: '/x', auth: { oauth2: { secret: 's' } } } })).toContain('"request.auth.oauth2.secret"');
    expect(await named('set_node_auth', { collectionId: 'c1', auth: { bearer: 't' } })).toContain('"auth.bearer"');
    expect(store.addRequest).not.toHaveBeenCalled();
    expect(store.setNodeAuth).not.toHaveBeenCalled();
    expect(await named('create_request', { collectionId: 'c1', request: { body: { mode: 'graphql', graphql: { query: '{a}' } } } })).toBeNull();
  });

  it('update_request takes back what get_request gave, and cannot change the id', async () => {
    const store = makeStore();
    const id = store.collections[0].items[0].id;
    const read = (await call(store, 'get_request', { requestId: id })).result as ApiRequest;
    await call(store, 'update_request', { requestId: id, patch: { ...read, id: 'other', name: 'Renamed' } });
    const patch = vi.mocked(store.updateRequest).mock.calls[0][1];
    expect(patch).toMatchObject({ name: 'Renamed' });
    expect(patch).not.toHaveProperty('id');
  });

  it('a stored secret cannot be made visible by taking its mark off', async () => {
    const environments: Environment[] = [{ id: 'e1', name: 'Prod', collectionId: null, variables: [{ id: 'v1', key: 'KEY', value: 'real-secret', enabled: true, secret: true }] }];
    const store = makeStore({ environments });
    const mask = '••••••••';
    for (const [tool, args] of [
      ['set_environment_variable', { environmentId: 'e1', key: 'KEY', secret: false }],
      ['set_environment_variable', { environmentId: 'e1', key: 'KEY', value: mask, secret: false }],
      ['update_environment', { environmentId: 'e1', patch: { variables: [{ key: 'KEY', value: mask, secret: false }] } }],
    ] as const) {
      const res = await call(store, tool, args as Record<string, unknown>);
      expect(res.error).toContain('Nothing was changed');
      expect(JSON.stringify(res)).not.toContain('real-secret');
    }
    expect(store.updateEnvironment).not.toHaveBeenCalled();

    // Left out, the mark stays. With a new value it can go.
    await call(store, 'update_environment', { environmentId: 'e1', patch: { variables: [{ key: 'KEY', value: mask }] } });
    expect(store.updateEnvironment).toHaveBeenLastCalledWith('e1', { variables: [expect.objectContaining({ value: 'real-secret', secret: true })] });
    await call(store, 'set_environment_variable', { environmentId: 'e1', key: 'KEY', enabled: false });
    expect(store.updateEnvironment).toHaveBeenLastCalledWith('e1', { variables: [expect.objectContaining({ value: 'real-secret', secret: true, enabled: false })] });
    const plain = await call(store, 'set_environment_variable', { environmentId: 'e1', key: 'KEY', value: 'open', secret: false });
    expect(plain.result).toMatchObject({ variable: { value: 'open', secret: false } });
  });

  it('an unknown tool name is left alone rather than answered — another bridge may own it', async () => {
    await renderBridge(makeStore(), vi.fn());
    await waitFor(() => expect(capturedCb).toBeDefined());
    invokeMock.mockClear();
    capturedCb!({ payload: { id: 'call-unknown', tool: 'not_a_real_tool', args: {} } });
    // Give any (incorrect) async response a tick to land, then assert none did.
    await new Promise((r) => setTimeout(r, 0));
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('get_environment masks secret values, and update_environment keeps them when the mask comes back', async () => {
    const variables = [
      { id: 'v1', key: 'host', value: 'example.test', enabled: true },
      { id: 'v2', key: 'key', value: 'real-secret', enabled: true, secret: true },
    ];
    const store = makeStore({ environments: [{ id: 'e1', name: 'Prod', variables, collectionId: null }] });
    const read = (await call(store, 'get_environment', { environmentId: 'e1' })).result as Environment;
    expect(JSON.stringify(read)).not.toContain('real-secret');
    expect(read.variables[0].value).toBe('example.test');
    await call(store, 'update_environment', { environmentId: 'e1', patch: { variables: read.variables } });
    expect(store.updateEnvironment).toHaveBeenCalledWith('e1', { variables });
  });

  it('set_environment_variable does not answer with the secret it stored', async () => {
    const store = makeStore();
    const res = await call(store, 'set_environment_variable', { environmentId: 'e1', key: 'k', value: 'new-secret', secret: true });
    expect(JSON.stringify(res)).not.toContain('new-secret');
    expect(vi.mocked(store.updateEnvironment).mock.calls[0][1].variables![0].value).toBe('new-secret');
  });

  it('search_requests finds a request and says where it is', async () => {
    const store = makeStore();
    const res = await call(store, 'search_requests', { query: 'get thing' });
    expect(res.result).toEqual([{ id: store.collections[0].items[0].id, name: 'Get thing', method: 'GET', url: '/thing', collectionId: 'c1', path: 'Demo' }]);
  });

  it('send_request sends without saving, with the query of the URL', async () => {
    const store = makeStore();
    const runRequest = vi.fn().mockResolvedValue({ response: null, tests: [], logs: [], error: null });
    await call(store, 'send_request', { request: { url: 'https://example.test/a?x=1' } }, runRequest);
    expect(store.addRequest).not.toHaveBeenCalled();
    expect(runRequest.mock.calls[0][0]).toMatchObject({ method: 'GET', url: 'https://example.test/a?x=1', params: [{ key: 'x', value: '1' }] });
    expect((await call(store, 'send_request', { request: {} }, runRequest)).error).toContain('"request.url" is required');
  });

  it('run_collection runs a folder and scrubs secrets from the report', async () => {
    const inFolder = makeRequest({ name: 'Inner', url: '/inner' });
    const collections = [{ id: 'c1', name: 'Demo', items: [makeRequest(), { id: 'f1', type: 'folder' as const, name: 'F', items: [inFolder], collapsed: false }] }];
    const runRequest = vi.fn().mockResolvedValue({
      response: { status: 200, timeMs: 1 }, tests: [{ name: 't', passed: false, error: 'got s3cret-value' }], logs: [], error: null, sensitiveValues: ['s3cret-value'],
    });
    const res = await call(makeStore({ collections } as Partial<ApiStore>), 'run_collection', { collectionId: 'c1', folderId: 'f1' }, runRequest);
    expect(runRequest).toHaveBeenCalledTimes(1);
    expect(res.result).toMatchObject({ ok: false, ran: 1, results: [{ name: 'Inner', status: 200 }] });
    expect(JSON.stringify(res)).not.toContain('s3cret-value');
  });

  it('import_requests takes cURL, and leaves the scripts of a collection out', async () => {
    const store = makeStore({ importCollection: vi.fn() });
    const curl = await call(store, 'import_requests', { content: 'curl https://example.test/x -H "A: b"' });
    expect(curl.result).toMatchObject({ kind: 'request', collectionId: 'c1' });
    const postman = JSON.stringify({
      info: { name: 'P', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
      item: [{ name: 'R', request: { method: 'GET', url: 'https://example.test' }, event: [{ listen: 'prerequest', script: { exec: ['steal()'] } }] }],
    });
    const res = await call(store, 'import_requests', { content: postman });
    expect(res.result).toMatchObject({ kind: 'collection', name: 'P', scriptsLeftOut: 1 });
    expect(JSON.stringify(vi.mocked(store.importCollection).mock.calls[0][0])).not.toContain('steal()');
  });

  it('list_history and get_history_entry read what was sent', async () => {
    const request = makeRequest({ headers: [{ id: 'h', key: 'Authorization', value: 'Bearer abc', enabled: true }] });
    const entry = {
      id: 'h1', at: 0, method: 'GET' as const, url: '/thing', status: 200, ok: true, timeMs: 5.4, request,
      response: { status: 200, statusText: 'OK', ok: true, headers: [], body: 'hi', contentType: 'text/plain', timeMs: 5, sizeBytes: 2 },
    };
    const store = makeStore({ history: [entry] } as Partial<ApiStore>);
    expect((await call(store, 'list_history', {})).result).toEqual([
      { id: 'h1', at: '1970-01-01T00:00:00.000Z', name: 'Get thing', method: 'GET', url: '/thing', status: 200, ok: true, timeMs: 5 },
    ]);
    const full = await call(store, 'get_history_entry', { historyId: 'h1' });
    expect(full.result).toMatchObject({ response: { body: 'hi' } });
    expect(JSON.stringify(full)).not.toContain('Bearer abc');
  });

  it('unmount calls the Tauri unlisten function', async () => {
    const { unmount } = await renderBridge(makeStore(), vi.fn());
    await waitFor(() => expect(capturedCb).toBeDefined());
    unmount();
    expect(unlisten).toHaveBeenCalledTimes(2);
  });
});
