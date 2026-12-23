// Alternative request engines. The default engine is `sdk.http.fetch`
// (tauri-plugin-http, a browser-shaped fetch). These two run the request from
// Rust with the exact header list the tool built, and are wrapped back into a
// `Response` so everything downstream (cookie jar, scripts, tests, rendering)
// is the same code whatever sent the request:
//
//   native — in-process reqwest client (`http_native_send`)
//   curl   — the machine's own curl executable (`http_curl_send`)
//
// See src-tauri/src/net_transport.rs for what each does and guarantees.

import { getPluginSdk, type PluginFetchInit } from '@/platform';

export type Transport = 'standard' | 'native' | 'curl';
export const TRANSPORTS: readonly Transport[] = ['standard', 'native', 'curl'];

/** Older saved requests have no `transport`; they use the standard engine. */
export const transportOf = (settings: { transport?: Transport } | undefined): Transport =>
  settings?.transport && TRANSPORTS.includes(settings.transport) ? settings.transport : 'standard';

export interface CurlCheckItem {
  id: string;
  status: 'pass' | 'warn' | 'fail' | 'info';
  detail: string;
}

export interface CurlReport {
  ok: boolean;
  path: string | null;
  version: string | null;
  tls: string | null;
  os: string;
  arch: string;
  checks: CurlCheckItem[];
}

interface NetResponseWire {
  status: number;
  statusText: string;
  headers: [string, string][];
  bodyBase64: string;
  url: string;
  httpVersion: string | null;
  ttfbMs: number;
  totalMs: number;
}

export interface TransportMeta {
  ttfbMs: number;
  totalMs: number;
  httpVersion: string | null;
}

const META = Symbol.for('devtool.transportMeta');

/** Timing/protocol details the engine measured itself, if it did. */
export function transportMeta(res: Response): TransportMeta | undefined {
  return (res as unknown as Record<symbol, TransportMeta | undefined>)[META];
}

const abortError = () => new DOMException('The request was aborted', 'AbortError');

// Chunked so a multi-MB body doesn't blow the argument limit of fromCodePoint.
function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) binary += String.fromCodePoint(...bytes.subarray(i, i + CHUNK));
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.codePointAt(i) ?? 0;
  return out;
}

// A FormData or Blob body only becomes bytes (and, for multipart, gets its
// boundary) when a Request serialises it.
async function encodeBody(body: BodyInit | null | undefined): Promise<{ bytes: Uint8Array | null; contentType: string | null }> {
  if (body == null) return { bytes: null, contentType: null };
  if (typeof body === 'string') return { bytes: new TextEncoder().encode(body), contentType: null };
  const probe = new Request('http://localhost/', { method: 'POST', body });
  return { bytes: new Uint8Array(await probe.arrayBuffer()), contentType: probe.headers.get('content-type') };
}

function headerPairs(headers: HeadersInit | undefined): [string, string][] {
  if (!headers) return [];
  if (Array.isArray(headers)) return headers.map(([k, v]) => [k, v] as [string, string]);
  if (typeof Headers !== 'undefined' && headers instanceof Headers) {
    const out: [string, string][] = [];
    headers.forEach((v, k) => out.push([k, v]));
    return out;
  }
  return Object.entries(headers as Record<string, string>);
}

// A header value the Headers class refuses (it only takes Latin-1) is
// retried as its UTF-8 bytes, which is what a browser would show.
const utf8AsLatin1 = (s: string) => unescape(encodeURIComponent(s));

function toResponse(w: NetResponseWire): Response {
  if (w.status < 200 || w.status > 599) throw new Error(`Unsupported response status ${w.status}`);
  const bytes = fromBase64(w.bodyBase64);
  const nullBody = w.status === 204 || w.status === 205 || w.status === 304;
  const res = new Response(nullBody ? null : bytes, { status: w.status, statusText: w.statusText });
  // `new Response(…, { headers })` silently drops Set-Cookie (a forbidden
  // response-header name); a standalone Headers object keeps it, and the
  // cookie jar depends on it. tauri-plugin-http does the same.
  const headers = new Headers();
  for (const [k, v] of w.headers) {
    try { headers.append(k, v); } catch {
      try { headers.append(k, utf8AsLatin1(v)); } catch { /* an unrepresentable header is skipped */ }
    }
  }
  Object.defineProperty(res, 'headers', { value: headers });
  Object.defineProperty(res, 'url', { value: w.url });
  Object.defineProperty(res, META, { value: { ttfbMs: w.ttfbMs, totalMs: w.totalMs, httpVersion: w.httpVersion } satisfies TransportMeta });
  return res;
}

/**
 * Sends `url` through the native or curl engine and returns a `Response`.
 * Mirrors the parts of `fetch` the request pipeline uses: `method`,
 * `headers`, `body`, `signal`, `redirect`, `maxRedirections`, `danger`.
 * Sends the headers as given — nothing is added.
 */
export async function sendViaTransport(kind: 'native' | 'curl', url: string, init: PluginFetchInit): Promise<Response> {
  const sdk = getPluginSdk('api-client');
  if (!sdk.env.isTauri) throw new Error('The Native and curl engines run from the desktop app. Switch this request to Standard.');

  const signal = init.signal ?? undefined;
  if (signal?.aborted) throw abortError();

  const { bytes, contentType } = await encodeBody(init.body as BodyInit | null | undefined);
  const headers = headerPairs(init.headers);
  if (contentType && !headers.some(([k]) => k.toLowerCase() === 'content-type')) headers.push(['Content-Type', contentType]);

  const id = crypto.randomUUID();
  const follow = init.redirect !== 'manual';
  const req = {
    id,
    method: (init.method ?? 'GET').toUpperCase(),
    url,
    headers,
    bodyBase64: bytes && bytes.length ? toBase64(bytes) : null,
    followRedirects: follow,
    maxRedirects: init.maxRedirections ?? 5,
    verifyTls: !init.danger?.acceptInvalidCerts,
  };

  const cancel = () => {
    const send = () => { sdk.native.invoke('http_cancel', { id }).catch(() => {}); };
    send();
    // A cancel that lands before Rust has registered the id finds nothing.
    setTimeout(send, 150);
  };

  const call = sdk.native.invoke<NetResponseWire>(kind === 'curl' ? 'http_curl_send' : 'http_native_send', { req });
  let onAbort: (() => void) | undefined;
  const aborted = new Promise<never>((_, reject) => {
    if (!signal) return;
    onAbort = () => { cancel(); reject(abortError()); };
    signal.addEventListener('abort', onAbort, { once: true });
  });
  // When the abort wins the race the invoke still settles; keep that quiet.
  call.catch(() => {});
  try {
    const wire = await (signal ? Promise.race([call, aborted]) : call);
    return toResponse(wire);
  } catch (e) {
    if (e === 'cancelled') throw abortError();
    throw e;
  } finally {
    if (onAbort) signal?.removeEventListener('abort', onAbort);
  }
}

/**
 * The options the curl engine would run `url` with, as `[flag, value?]`
 * groups (see sentCommand.ts), or null when curl cannot be asked — the send
 * itself reports that. Never throws: it only feeds the Console.
 */
export async function curlCommandGroups(url: string, init: PluginFetchInit, hasBody: boolean): Promise<string[][] | null> {
  try {
    const sdk = getPluginSdk('api-client');
    if (!sdk.env.isTauri) return null;
    return await sdk.native.invoke<string[][]>('http_curl_command', {
      spec: {
        method: (init.method ?? 'GET').toUpperCase(),
        url,
        headers: headerPairs(init.headers),
        hasBody,
        followRedirects: init.redirect !== 'manual',
        maxRedirects: init.maxRedirections ?? 5,
        verifyTls: !init.danger?.acceptInvalidCerts,
      },
    });
  } catch {
    return null;
  }
}

/** Runs the curl readiness checks on this machine (desktop app only). */
export async function checkCurl(): Promise<CurlReport> {
  const sdk = getPluginSdk('api-client');
  if (!sdk.env.isTauri) throw new Error('The curl engine runs from the desktop app.');
  return sdk.native.invoke<CurlReport>('http_curl_check');
}
