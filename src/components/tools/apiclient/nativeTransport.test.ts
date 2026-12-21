import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newKeyValue, newRequest, newSettings } from './types';

const invoke = vi.fn();
const httpFetch = vi.fn();
let isTauri = true;

vi.mock('@/platform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/platform')>()),
  getPluginSdk: () => ({ env: { isTauri }, native: { invoke }, http: { fetch: httpFetch } }),
}));

import { checkCurl, sendViaTransport, transportMeta, transportOf } from './nativeTransport';
import { sendRequest } from './request';
import { commandOnly } from './sentCommand';

const b64 = (s: string) => btoa(s);
const wire = (over: Record<string, unknown> = {}) => ({
  status: 200,
  statusText: 'OK',
  headers: [['content-type', 'application/json']],
  bodyBase64: b64('{"ok":true}'),
  url: 'https://api.test/final',
  httpVersion: '2',
  ttfbMs: 40,
  totalMs: 55,
  ...over,
});

beforeEach(() => { isTauri = true; invoke.mockReset(); httpFetch.mockReset(); });
afterEach(() => { vi.useRealTimers(); });

describe('transportOf', () => {
  it('defaults to standard for requests saved before the setting existed', () => {
    expect(transportOf(undefined)).toBe('standard');
    expect(transportOf({})).toBe('standard');
    expect(transportOf({ transport: 'bogus' as never })).toBe('standard');
  });
  it('reads a stored engine', () => {
    expect(transportOf({ transport: 'curl' })).toBe('curl');
    expect(transportOf({ transport: 'native' })).toBe('native');
  });
  it('new requests start on the standard engine', () => {
    expect(newSettings().transport).toBe('standard');
  });
});

describe('sendViaTransport', () => {
  it('refuses outside the desktop app', async () => {
    isTauri = false;
    await expect(sendViaTransport('curl', 'https://a.test', {})).rejects.toThrow(/desktop app/);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('picks the command by engine and passes the headers exactly as given', async () => {
    invoke.mockResolvedValue(wire());
    await sendViaTransport('curl', 'https://a.test/x', {
      method: 'post',
      headers: { Cookie: 'sid=1', Origin: 'https://a.test', 'sec-ch-ua': '"Chromium"' },
      body: '{"a":1}',
    });
    const [command, args] = invoke.mock.calls[0] as [string, { req: Record<string, unknown> }];
    expect(command).toBe('http_curl_send');
    expect(args.req).toMatchObject({
      method: 'POST',
      url: 'https://a.test/x',
      headers: [['Cookie', 'sid=1'], ['Origin', 'https://a.test'], ['sec-ch-ua', '"Chromium"']],
      bodyBase64: b64('{"a":1}'),
      followRedirects: true,
      maxRedirects: 5,
      verifyTls: true,
    });
    await sendViaTransport('native', 'https://a.test/x', {});
    expect(invoke.mock.calls[1][0]).toBe('http_native_send');
  });

  it('maps redirect and TLS options', async () => {
    invoke.mockResolvedValue(wire());
    await sendViaTransport('native', 'https://a.test', { redirect: 'manual', danger: { acceptInvalidCerts: true, acceptInvalidHostnames: true } });
    await sendViaTransport('native', 'https://a.test', { maxRedirections: 9 });
    const [first, second] = invoke.mock.calls.map((c) => (c[1] as { req: Record<string, unknown> }).req);
    expect(first).toMatchObject({ followRedirects: false, verifyTls: false });
    expect(second).toMatchObject({ followRedirects: true, maxRedirects: 9, verifyTls: true });
  });

  it("adds a Blob body's own Content-Type only when the headers have none", async () => {
    invoke.mockResolvedValue(wire());
    const blob = new Blob(['xyz'], { type: 'image/png' });
    await sendViaTransport('curl', 'https://a.test', { method: 'PUT', body: blob });
    await sendViaTransport('curl', 'https://a.test', { method: 'PUT', body: blob, headers: { 'content-type': 'text/x' } });
    const reqs = invoke.mock.calls.map((c) => (c[1] as { req: { headers: [string, string][]; bodyBase64: string } }).req);
    expect(reqs[0].headers).toEqual([['Content-Type', 'image/png']]);
    expect(reqs[0].bodyBase64).toBe(b64('xyz'));
    expect(reqs[1].headers).toEqual([['content-type', 'text/x']]);
  });

  it('sends no body field for an empty body', async () => {
    invoke.mockResolvedValue(wire());
    await sendViaTransport('curl', 'https://a.test', { method: 'GET' });
    expect((invoke.mock.calls[0][1] as { req: { bodyBase64: unknown } }).req.bodyBase64).toBeNull();
  });

  it('turns the answer back into a Response, keeping Set-Cookie and the timings', async () => {
    invoke.mockResolvedValue(wire({
      status: 201,
      statusText: 'Created',
      headers: [['content-type', 'text/plain'], ['set-cookie', 'a=1'], ['set-cookie', 'b=2'], ['x-name', 'Nguyễn']],
      bodyBase64: b64('hi'),
    }));
    const res = await sendViaTransport('curl', 'https://a.test', {});
    expect(res.status).toBe(201);
    expect(res.statusText).toBe('Created');
    expect(res.url).toBe('https://api.test/final');
    expect(await res.text()).toBe('hi');
    expect(res.headers.getSetCookie()).toEqual(['a=1', 'b=2']);
    expect(res.headers.get('x-name')).toBeTruthy();
    expect(transportMeta(res)).toEqual({ ttfbMs: 40, totalMs: 55, httpVersion: '2' });
  });

  it('builds a null-body response for 204 and 304', async () => {
    invoke.mockResolvedValue(wire({ status: 204, statusText: 'No Content', bodyBase64: '' }));
    const res = await sendViaTransport('native', 'https://a.test', {});
    expect(res.status).toBe(204);
    expect(await res.text()).toBe('');
  });

  it('rejects a status outside 200-599 with a clear message', async () => {
    invoke.mockResolvedValue(wire({ status: 101 }));
    await expect(sendViaTransport('native', 'https://a.test', {})).rejects.toThrow(/Unsupported response status 101/);
  });

  it('passes a Rust error string through untouched', async () => {
    invoke.mockRejectedValue('Could not resolve host: nope.test');
    await expect(sendViaTransport('curl', 'https://nope.test', {})).rejects.toBe('Could not resolve host: nope.test');
  });

  it('reports a Rust-side cancel as an AbortError', async () => {
    invoke.mockRejectedValue('cancelled');
    await expect(sendViaTransport('curl', 'https://a.test', {})).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('aborts at once and cancels the Rust request', async () => {
    vi.useFakeTimers();
    invoke.mockImplementation((cmd: string) => (cmd === 'http_cancel' ? Promise.resolve(true) : new Promise(() => {})));
    const ctl = new AbortController();
    const p = sendViaTransport('curl', 'https://a.test', { signal: ctl.signal });
    const settled = p.catch((e) => e);
    await Promise.resolve();
    await Promise.resolve();
    ctl.abort();
    expect(await settled).toMatchObject({ name: 'AbortError' });
    const sendId = (invoke.mock.calls[0][1] as { req: { id: string } }).req.id;
    expect(invoke).toHaveBeenCalledWith('http_cancel', { id: sendId });
    vi.advanceTimersByTime(200);
    expect(invoke.mock.calls.filter((c) => c[0] === 'http_cancel')).toHaveLength(2);
  });

  it('does not start when the signal is already aborted', async () => {
    const ctl = new AbortController();
    ctl.abort();
    await expect(sendViaTransport('curl', 'https://a.test', { signal: ctl.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe('checkCurl', () => {
  it('returns the Rust report', async () => {
    const report = { ok: true, path: '/usr/bin/curl', version: '8.5.0', tls: 'OpenSSL/3', os: 'linux', arch: 'x86_64', checks: [] };
    invoke.mockResolvedValue(report);
    await expect(checkCurl()).resolves.toEqual(report);
    expect(invoke).toHaveBeenCalledWith('http_curl_check');
  });
  it('is desktop-only', async () => {
    isTauri = false;
    await expect(checkCurl()).rejects.toThrow(/desktop app/);
  });
});

describe('sendRequest on the curl and native engines', () => {
  const make = (transport: 'standard' | 'native' | 'curl') =>
    newRequest({
      method: 'POST',
      url: 'https://abc.test/api',
      headers: [newKeyValue('Cookie', 'accessToken=x'), newKeyValue('Origin', 'https://abc.test')],
      body: { mode: 'json', raw: '{"a":1}', form: [] },
      settings: { ...newSettings(), transport },
    });

  it('sends the listed headers as they are — no empty Origin, no default User-Agent', async () => {
    invoke.mockResolvedValue(wire());
    const res = await sendRequest(make('curl'), {});
    const sent = (invoke.mock.calls[0][1] as { req: { headers: [string, string][] } }).req.headers;
    expect(invoke.mock.calls[0][0]).toBe('http_curl_send');
    expect(sent).toEqual([['Cookie', 'accessToken=x'], ['Origin', 'https://abc.test'], ['Content-Type', 'application/json']]);
    expect(res.status).toBe(200);
    expect(res.body).toBe('{"ok":true}');
    expect(res.url).toBe('https://api.test/final');
  });

  it("uses one clock — the engine's — so waiting + download is exactly the total", async () => {
    invoke.mockResolvedValue(wire({ ttfbMs: 40, totalMs: 55 }));
    const res = await sendRequest(make('native'), {});
    expect(res.timeMs).toBe(55);
    expect(res.timings).toEqual({ ttfbMs: 40, downloadMs: 15 });
  });

  it('never reports a first byte after the end', async () => {
    invoke.mockResolvedValue(wire({ ttfbMs: 70, totalMs: 55 }));
    const res = await sendRequest(make('curl'), {});
    expect(res.timings).toEqual({ ttfbMs: 55, downloadMs: 0 });
  });

  it('records which engine sent the request and the HTTP version', async () => {
    invoke.mockResolvedValue(wire({ httpVersion: '2' }));
    const res = await sendRequest(make('curl'), {});
    expect(res.engine).toBe('curl');
    expect(res.httpVersion).toBe('2');
  });

  it('keeps Set-Cookie headers for the cookie jar', async () => {
    invoke.mockResolvedValue(wire({ headers: [['set-cookie', 'sid=1; Path=/']] }));
    const res = await sendRequest(make('curl'), {});
    expect(res.setCookies).toEqual(['sid=1; Path=/']);
  });

  it('surfaces an engine error as the request error', async () => {
    invoke.mockRejectedValue('curl was not found');
    await expect(sendRequest(make('curl'), {})).rejects.toBe('curl was not found');
  });
});

describe('the command sendRequest reports for the Console', () => {
  const make = (transport: 'standard' | 'native' | 'curl', over = {}) =>
    newRequest({
      method: 'POST',
      url: 'https://abc.test/api?x=1',
      headers: [newKeyValue('Cookie', 'accessToken=x'), newKeyValue('Origin', 'https://abc.test')],
      body: { mode: 'json', raw: '{"a":1}', form: [] },
      settings: { ...newSettings(), transport },
      ...over,
    });

  it('is reported before the request goes out, even when the send then fails', async () => {
    invoke.mockImplementation((cmd: string) => (cmd === 'http_curl_command' ? Promise.resolve(null) : Promise.reject('boom')));
    const seen: string[] = [];
    await expect(sendRequest(make('native'), {}, undefined, [], [], (c) => seen.push(c))).rejects.toBe('boom');
    expect(seen).toHaveLength(1);
    expect(commandOnly(seen[0])).toContain("-H 'Cookie: accessToken=x'");
  });

  it('lists the headers the Native engine is given, exactly, and the real body', async () => {
    invoke.mockResolvedValue(wire());
    let cmd = '';
    await sendRequest(make('native'), {}, undefined, [], [], (c) => { cmd = c; });
    expect(commandOnly(cmd)).toBe([
      'curl -L --max-redirs 5 \\',
      '  -X POST \\',
      "  -H 'Cookie: accessToken=x' \\",
      "  -H 'Origin: https://abc.test' \\",
      "  -H 'Content-Type: application/json' \\",
      "  --data-raw '{\"a\":1}' \\",
      "  --url 'https://abc.test/api?x=1'",
    ].join('\n'));
  });

  it("uses Rust's option list for the curl engine, with the body shown in place of stdin", async () => {
    invoke.mockImplementation((cmd: string) =>
      cmd === 'http_curl_command'
        ? Promise.resolve([['-q'], ['--compressed'], ['-L'], ['--max-redirs', '5'], ['-H', 'Cookie: accessToken=x'], ['--data-binary', '@-'], ['--url', 'https://abc.test/api?x=1']])
        : Promise.resolve(wire()));
    let cmd = '';
    await sendRequest(make('curl'), {}, undefined, [], [], (c) => { cmd = c; });
    const spec = (invoke.mock.calls.find((c) => c[0] === 'http_curl_command')![1] as { spec: Record<string, unknown> }).spec;
    expect(spec).toMatchObject({ method: 'POST', hasBody: true, followRedirects: true, maxRedirects: 5, verifyTls: true });
    expect(commandOnly(cmd)).toContain("--data-binary '{\"a\":1}'");
    expect(commandOnly(cmd)).toContain('curl -q --compressed -L --max-redirs 5');
    expect(commandOnly(cmd)).not.toContain('@-');
  });

  it('standard engine: the empty Origin the engine is told to drop is not shown, the default User-Agent is', async () => {
    httpFetch.mockResolvedValue(new Response('', { status: 200 }));
    const noOrigin = newRequest({ url: 'https://abc.test/', settings: { ...newSettings(), transport: 'standard' } });
    let cmd = '';
    await sendRequest(noOrigin, {}, undefined, [], [], (c) => { cmd = c; });
    expect(cmd).not.toMatch(/Origin/);
    expect(cmd).toContain("-H 'User-Agent: DevTool/1.0'");
  });

  it('costs nothing when nobody is listening', async () => {
    invoke.mockResolvedValue(wire());
    await sendRequest(make('curl'), {});
    expect(invoke.mock.calls.map((c) => c[0])).toEqual(['http_curl_send']);
  });
});
