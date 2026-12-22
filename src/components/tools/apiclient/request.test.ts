import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_USER_AGENT, authQueryParam, autoHeaders, buildUrl, paramsFromUrl, prettyBody, resolveRequest, sendRequest, substituteVars, urlWithParams, withTransportDefaults } from './request';
import { newAuth, newKeyValue, newRequest, type ApiRequest } from './types';

// A minimal stand-in for the parts of `Response` that sendRequest reads.
function fakeResponse(bytes: Uint8Array, headers: Record<string, string>, init: { status?: number; statusText?: string; url?: string } = {}) {
  const status = init.status ?? 200;
  return {
    status,
    statusText: init.statusText ?? 'OK',
    ok: status >= 200 && status < 300,
    url: init.url ?? 'https://api.test/x',
    headers: new Headers(headers),
    // Copy into a fresh buffer so the view's offset never leaks into the result.
    arrayBuffer: async () => bytes.slice().buffer,
  } as unknown as Response;
}

function stubFetch(res: Response) {
  const spy = vi.fn(async () => res);
  vi.stubGlobal('fetch', spy);
  return spy;
}

afterEach(() => { vi.unstubAllGlobals(); });

const req = (over: Partial<ApiRequest> = {}): ApiRequest =>
  newRequest({ url: 'https://api.test/x', ...over });

describe('sendRequest — timings', () => {
  it('splits the standard engine total into waiting + download with no rounding gap', async () => {
    stubFetch(fakeResponse(new Uint8Array([1, 2, 3]), { 'content-type': 'text/plain' }));
    for (let i = 0; i < 20; i++) {
      const res = await sendRequest(req(), {});
      expect(res.timings!.ttfbMs + res.timings!.downloadMs).toBe(res.timeMs);
      expect(res.timings!.ttfbMs).toBeLessThanOrEqual(res.timeMs);
    }
  });

  it('does not label a standard-engine response with an engine', async () => {
    stubFetch(fakeResponse(new Uint8Array(), {}));
    const res = await sendRequest(req(), {});
    expect(res.engine).toBeUndefined();
    expect(res.httpVersion).toBeUndefined();
  });
});

describe('sendRequest — response decoding', () => {
  it('decodes text bodies and reports the exact decoded size', async () => {
    // 'héllo' is 6 bytes in UTF-8 but 5 characters.
    const bytes = new TextEncoder().encode('héllo');
    stubFetch(fakeResponse(bytes, { 'content-type': 'text/plain' }));

    const res = await sendRequest(req(), {});
    expect(res.body).toBe('héllo');
    expect(res.sizeBytes).toBe(6);
    expect(res.binary).toBe(false);
    expect(res.bodyBase64).toBeUndefined();
  });

  it('ignores a content-length that describes the compressed transfer', async () => {
    const bytes = new TextEncoder().encode('0123456789');
    stubFetch(fakeResponse(bytes, { 'content-type': 'text/plain', 'content-length': '4' }));

    const res = await sendRequest(req(), {});
    expect(res.sizeBytes).toBe(10);
  });

  it('preserves binary payloads as base64 instead of corrupting them', async () => {
    // A PNG signature — invalid UTF-8, so a text decode would lose the bytes.
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0x00]);
    stubFetch(fakeResponse(png, { 'content-type': 'image/png' }));

    const res = await sendRequest(req(), {});
    expect(res.binary).toBe(true);
    expect(res.bodyBase64).toBeTruthy();

    const decoded = Uint8Array.from(atob(res.bodyBase64!), (c) => c.charCodeAt(0));
    expect(Array.from(decoded)).toEqual(Array.from(png));
  });

  it('treats an unlabelled payload containing NUL bytes as binary', async () => {
    stubFetch(fakeResponse(new Uint8Array([1, 0, 2]), {}));
    const res = await sendRequest(req(), {});
    expect(res.binary).toBe(true);
  });

  it('treats JSON as text even without a charset', async () => {
    stubFetch(fakeResponse(new TextEncoder().encode('{"a":1}'), { 'content-type': 'application/json' }));
    const res = await sendRequest(req(), {});
    expect(res.binary).toBe(false);
    expect(res.body).toBe('{"a":1}');
  });

  it('splits the round trip into TTFB and download', async () => {
    stubFetch(fakeResponse(new TextEncoder().encode('ok'), { 'content-type': 'text/plain' }));
    const res = await sendRequest(req(), {});
    expect(res.timings).toBeDefined();
    expect(res.timings!.ttfbMs).toBeGreaterThanOrEqual(0);
    expect(res.timings!.downloadMs).toBeGreaterThanOrEqual(0);
    // The parts must not exceed the whole (allowing for rounding of each part).
    expect(res.timings!.ttfbMs + res.timings!.downloadMs).toBeLessThanOrEqual(res.timeMs + 2);
  });
});

describe('sendRequest — request building', () => {
  it('substitutes variables into the URL and headers', async () => {
    const spy = stubFetch(fakeResponse(new TextEncoder().encode('{}'), { 'content-type': 'application/json' }));
    await sendRequest(
      req({ url: 'https://{{host}}/users', headers: [newKeyValue('X-Key', '{{key}}')] }),
      { host: 'api.test', key: 'secret' },
    );
    const [url, init] = spy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.test/users');
    expect((init.headers as Record<string, string>)['X-Key']).toBe('secret');
  });

  it('applies inherited collection/folder headers ahead of the request\'s own', async () => {
    const spy = stubFetch(fakeResponse(new TextEncoder().encode('{}'), { 'content-type': 'application/json' }));
    await sendRequest(
      req({ headers: [newKeyValue('X-Own', 'request')] }),
      {},
      undefined,
      [],
      [[newKeyValue('X-Collection', 'collection')], [newKeyValue('X-Folder', 'folder')]],
    );
    const [, init] = spy.mock.calls[0] as unknown as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(headers['X-Collection']).toBe('collection');
    expect(headers['X-Folder']).toBe('folder');
    expect(headers['X-Own']).toBe('request');
  });

  it('lets a request header override an inherited one of the same name, case-insensitively', async () => {
    const spy = stubFetch(fakeResponse(new TextEncoder().encode('{}'), { 'content-type': 'application/json' }));
    await sendRequest(
      req({ headers: [newKeyValue('x-shared', 'from-request')] }),
      {},
      undefined,
      [],
      [[newKeyValue('X-Shared', 'from-collection')]],
    );
    const [, init] = spy.mock.calls[0] as unknown as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(Object.keys(headers).filter((k) => k.toLowerCase() === 'x-shared')).toHaveLength(1);
    expect(headers['x-shared']).toBe('from-request');
  });

  it('lets an inner folder header override the collection\'s own of the same name', async () => {
    const spy = stubFetch(fakeResponse(new TextEncoder().encode('{}'), { 'content-type': 'application/json' }));
    await sendRequest(
      req(),
      {},
      undefined,
      [],
      [[newKeyValue('X-Shared', 'from-collection')], [newKeyValue('X-Shared', 'from-folder')]],
    );
    const [, init] = spy.mock.calls[0] as unknown as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(headers['X-Shared']).toBe('from-folder');
  });

  it('rejects an empty URL', async () => {
    stubFetch(fakeResponse(new Uint8Array(), {}));
    await expect(sendRequest(req({ url: '   ' }), {})).rejects.toThrow('Enter a request URL');
  });

  it('defaults to http when no scheme is given', async () => {
    const spy = stubFetch(fakeResponse(new TextEncoder().encode('ok'), { 'content-type': 'text/plain' }));
    await sendRequest(req({ url: 'localhost:3000/health' }), {});
    expect((spy.mock.calls[0] as unknown as [string])[0]).toBe('http://localhost:3000/health');
  });

  it('aborts with a timeout message when the per-request timeout fires', async () => {
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => {
        const err = new Error('aborted');
        err.name = 'AbortError';
        reject(err);
      });
    }));
    const settings = { ...newRequest().settings, timeout: 10 };
    await expect(sendRequest(req({ settings }), {})).rejects.toThrow(/timed out after 10 ms/);
  });

  it('passes a danger flag to disable cert verification when verifyTls is off', async () => {
    const spy = stubFetch(fakeResponse(new TextEncoder().encode('{}'), { 'content-type': 'application/json' }));
    const settings = { ...newRequest().settings, verifyTls: false };
    await sendRequest(req({ settings }), {});
    const [, init] = spy.mock.calls[0] as unknown as [string, RequestInit & { danger?: unknown }];
    expect(init.danger).toEqual({ acceptInvalidCerts: true, acceptInvalidHostnames: true });
  });

  it('omits the danger flag by default (verifyTls left at its default)', async () => {
    const spy = stubFetch(fakeResponse(new TextEncoder().encode('{}'), { 'content-type': 'application/json' }));
    await sendRequest(req(), {});
    const [, init] = spy.mock.calls[0] as unknown as [string, RequestInit & { danger?: unknown }];
    expect(init.danger).toBeUndefined();
  });
});

describe('URL ⇄ params sync', () => {
  it('reads params out of a URL, preserving {{vars}} verbatim', () => {
    const params = paramsFromUrl('https://api.test/x?a=1&b={{token}}', []);
    expect(params.map((p) => [p.key, p.value])).toEqual([['a', '1'], ['b', '{{token}}']]);
  });

  it('keeps disabled rows that the URL cannot represent', () => {
    const existing = [{ ...newKeyValue('off', 'v'), enabled: false }];
    const params = paramsFromUrl('https://api.test/x?a=1', existing);
    expect(params.map((p) => p.key)).toEqual(['a', 'off']);
    expect(params[1].enabled).toBe(false);
  });

  it('rebuilds the query from enabled params only', () => {
    const rows = [newKeyValue('a', '1'), { ...newKeyValue('b', '2'), enabled: false }, newKeyValue('', 'x')];
    expect(urlWithParams('https://api.test/x?old=1#frag', rows)).toBe('https://api.test/x?a=1#frag');
  });

  it('drops the query entirely when no params remain', () => {
    expect(urlWithParams('https://api.test/x?a=1', [])).toBe('https://api.test/x');
  });
});

describe('substituteVars', () => {
  it('leaves unknown tokens in place so they stay visible', () => {
    expect(substituteVars('{{known}}/{{missing}}', { known: 'ok' })).toBe('ok/{{missing}}');
  });

  it('tolerates whitespace inside the braces', () => {
    expect(substituteVars('{{ name }}', { name: 'x' })).toBe('x');
  });
});

describe('authQueryParam', () => {
  it('returns null when auth is not an api-key-in-query', () => {
    expect(authQueryParam(req())).toBeNull();
    expect(authQueryParam(req({ auth: { ...newAuth(), type: 'apikey', apiKey: { key: 'k', value: 'v', placement: 'header' } } }))).toBeNull();
  });

  it('returns null when the key is blank', () => {
    const auth = { ...newAuth(), type: 'apikey' as const, apiKey: { key: '  ', value: 'v', placement: 'query' as const } };
    expect(authQueryParam(req({ auth }))).toBeNull();
  });

  it('surfaces the key/value when auth places the api key in the query', () => {
    const auth = { ...newAuth(), type: 'apikey' as const, apiKey: { key: 'apiKey', value: 'secret-1', placement: 'query' as const } };
    expect(authQueryParam(req({ auth }))).toEqual({ key: 'apiKey', value: 'secret-1' });
  });
});


describe('buildUrl — disabled query params', () => {
  const id = (s: string) => s;

  it('drops the URL query when every param row is disabled', () => {
    // Reachable on any Postman/OpenAPI import: the URL keeps the full raw
    // query while the params table carries the enabled flags.
    const req = newRequest({
      url: 'https://api.test/search?q=secret',
      params: [{ ...newKeyValue('q', 'secret'), enabled: false }],
    });
    expect(buildUrl(req, id)).toBe('https://api.test/search');
  });

  it('keeps the enabled ones and drops only the disabled', () => {
    const req = newRequest({
      url: 'https://api.test/search?q=a&page=2',
      params: [newKeyValue('q', 'a'), { ...newKeyValue('page', '2'), enabled: false }],
    });
    expect(buildUrl(req, id)).toBe('https://api.test/search?q=a');
  });

  it('leaves the URL alone when there is no params table to govern it', () => {
    const req = newRequest({ url: 'https://api.test/search?q=raw', params: [] });
    expect(buildUrl(req, id)).toBe('https://api.test/search?q=raw');
  });
});

describe('buildUrl — already-encoded query values are sent as they are', () => {
  const make = (url: string) => {
    const req = newRequest({ url });
    return { ...req, params: paramsFromUrl(url, []) };
  };

  it('does not encode a pasted percent-escape or + a second time', () => {
    const req = make('https://api.test/cb?redirect=https%3A%2F%2Fy.com%2Fz&q=a+b');
    expect(buildUrl(req, (v: string) => v)).toBe('https://api.test/cb?redirect=https%3A%2F%2Fy.com%2Fz&q=a+b');
  });

  it('still encodes what is not encoded yet', () => {
    const req = make('https://api.test/s');
    req.params = [
      { id: '1', key: 'q', value: 'a b&c', enabled: true },
      { id: '2', key: 'pct', value: '50%', enabled: true },
      { id: '3', key: 'url', value: 'https://y.com/z?x=1', enabled: true },
    ];
    expect(buildUrl(req, (v: string) => v)).toBe('https://api.test/s?q=a%20b%26c&pct=50%25&url=https%3A%2F%2Fy.com%2Fz%3Fx%3D1');
  });
});

describe('buildUrl — path params with a hyphen', () => {
  it('substitutes :file-id and keeps :id-v2 working', () => {
    const req = newRequest({ url: 'https://api.test/files/:file-id/v/:id-v2' });
    req.pathParams = [
      { id: 'a', key: 'file-id', value: 'abc', enabled: true },
      { id: 'b', key: 'id', value: '7', enabled: true },
    ];
    expect(buildUrl(req, (v: string) => v)).toBe('https://api.test/files/abc/v/7-v2');
  });
});

describe('withTransportDefaults', () => {
  it('suppresses the transport-injected Origin and sets a default User-Agent', () => {
    expect(withTransportDefaults({ Accept: '*/*' })).toEqual({ Accept: '*/*', Origin: '', 'User-Agent': DEFAULT_USER_AGENT });
  });

  it("keeps the request's own Origin and User-Agent, whatever their case", () => {
    const h = { origin: 'https://abc.test', 'user-agent': 'curl/8' };
    expect(withTransportDefaults(h)).toEqual(h);
  });

  it('does not mutate its input', () => {
    const h = { Accept: '*/*' };
    withTransportDefaults(h);
    expect(h).toEqual({ Accept: '*/*' });
  });
});

describe('sendRequest — transport headers', () => {
  it('sends an empty Origin and the default User-Agent when the request sets neither', async () => {
    const spy = stubFetch(fakeResponse(new Uint8Array(), {}));
    await sendRequest(req(), {});
    const init = (spy.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.headers).toMatchObject({ Origin: '', 'User-Agent': DEFAULT_USER_AGENT });
  });

  it('passes a pasted Origin, Cookie and Referer through untouched', async () => {
    const spy = stubFetch(fakeResponse(new Uint8Array(), {}));
    await sendRequest(req({
      headers: [newKeyValue('Origin', 'https://abc.test'), newKeyValue('Cookie', 'a=b'), newKeyValue('Referer', 'https://abc.test/x')],
    }), {});
    const init = (spy.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.headers).toMatchObject({ Origin: 'https://abc.test', Cookie: 'a=b', Referer: 'https://abc.test/x' });
  });
});

describe('what is sent is what was typed', () => {
  async function sent(over: Partial<ApiRequest>) {
    const spy = stubFetch(fakeResponse(new Uint8Array(), {}));
    await sendRequest(req(over), {});
    return (spy.mock.calls as unknown as [string, RequestInit][])[0][1];
  }

  it('Basic auth takes any character, as UTF-8', async () => {
    const init = await sent({ auth: { ...newAuth(), type: 'basic', username: 'an', password: 'mật khẩu' } });
    const value = new Headers(init.headers).get('authorization')!;
    expect(Buffer.from(value.replace('Basic ', ''), 'base64').toString('utf8')).toBe('an:mật khẩu');
  });

  it('GraphQL variables keep long ids', async () => {
    const body = { mode: 'graphql' as const, raw: '', form: [], graphql: { query: 'q "x"', variables: '{ "id": 12345678901234567890 }' } };
    expect((await sent({ method: 'POST', body })).body).toBe('{"query":"q \\"x\\"","variables":{"id":12345678901234567890}}');
    const shown = resolveRequest(req({ method: 'POST', body }), {}, true).body;
    expect(shown).toMatchObject({ type: 'raw', text: '{\n  "query": "q \\"x\\"",\n  "variables": {\n    "id": 12345678901234567890\n  }\n}' });
    const empty = { ...body, graphql: { query: 'q', variables: 'not json' } };
    expect((await sent({ method: 'POST', body: empty })).body).toBe('{"query":"q","variables":{}}');
  });

  it('Format changes only the layout', () => {
    expect(prettyBody('{"id":12345678901234567890,"amount":10000.00}', 'application/json'))
      .toBe('{\n  "id": 12345678901234567890,\n  "amount": 10000.00\n}');
    expect(prettyBody('{broken', 'application/json')).toBe('{broken');
  });
});

describe('autoHeaders', () => {
  const list = (r: Partial<ApiRequest>, inherited?: Parameters<typeof autoHeaders>[1]) =>
    autoHeaders(req(r), inherited).map((h) => [h.key, h.value, h.from]);

  it('lists the default User-Agent on a bare request', () => {
    expect(list({})).toEqual([['User-Agent', DEFAULT_USER_AGENT, 'default']]);
  });

  it('names the auth header but never its value', () => {
    const rows = list({ auth: { ...newAuth(), type: 'bearer', token: 'secret-token' } });
    expect(rows[0]).toEqual(['Authorization', '', 'auth']);
    expect(JSON.stringify(rows)).not.toContain('secret-token');
  });

  it('counts digest and OAuth 2.0, which are added during the send', () => {
    for (const type of ['digest', 'oauth2'] as const) {
      expect(list({ auth: { ...newAuth(), type } })[0]).toEqual(['Authorization', '', 'auth']);
    }
  });

  it('adds the Content-Type the body type implies, not on GET', () => {
    const body = { ...req().body, mode: 'json' as const, raw: '{}' };
    expect(list({ method: 'POST', body })).toContainEqual(['Content-Type', 'application/json', 'body']);
    expect(list({ method: 'GET', body }).map((r) => r[0])).not.toContain('Content-Type');
  });

  it('leaves out what the request sets itself, whatever the case', () => {
    const body = { ...req().body, mode: 'json' as const, raw: '{}' };
    const headers = [newKeyValue('content-type', 'application/hal+json'), newKeyValue('user-agent', 'mine')];
    expect(list({ method: 'POST', body, headers })).toEqual([]);
  });

  it('shows inherited headers with their variables as written, unless overridden', () => {
    const inherited = [[newKeyValue('X-Team', '{{team}}'), newKeyValue('X-Trace', 'a')]];
    const rows = list({ headers: [newKeyValue('x-trace', 'b')] }, inherited);
    expect(rows).toContainEqual(['X-Team', '{{team}}', 'parent']);
    expect(rows.map((r) => r[0].toLowerCase())).not.toContain('x-trace');
  });

  it('lists no User-Agent for the engines that add none', () => {
    expect(list({ settings: { ...req().settings, transport: 'native' } })).toEqual([]);
  });
});
