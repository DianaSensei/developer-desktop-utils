// Request execution engine.
//
// Requests go through `sdk.http.fetch`, which routes to the Tauri HTTP plugin so
// the request is made from Rust — no browser `Origin` header, no CORS preflight —
// letting the tool hit any API like Postman/Bruno would, and records the call in
// the Platform's audit log. On the web build it falls back to the standard
// `fetch` (subject to the target's CORS policy). Requests only ever fire when the
// user clicks Send.

import { getPluginSdk, type PluginFetchInit } from '@/platform';
import type { ApiRequest, ApiResponse, KeyValue, OAuth2Auth, VarMap } from './types';
import { newKeyValue } from './types';
import { substituteVars } from './vars';
import { reformatJson } from '@/lib/exactJson';
import { expandRequest, expandRows } from './dynamicVars';
import { buildDigestHeader, parseDigestChallenge } from './digest';
import { type Cookie, cookieHeader } from './cookies';
import { curlCommandGroups, sendViaTransport, transportMeta, transportOf, type Transport } from './nativeTransport';
import { describeSentRequest, type SentBody } from './sentCommand';
// A plain module used by the store and engine, so it gets the SDK via
// `getPluginSdk`. `sdk.http.fetch` handles Tauri/web and supports
// `maxRedirections`/`danger` (see `PluginFetchInit`).
type NetFetchInit = PluginFetchInit;

function netFetch(input: string, init: NetFetchInit): Promise<Response> {
  return getPluginSdk('api-client').http.fetch(input, init);
}

// One send, by the engine the request chose. Only the standard engine goes
// through the webview-shaped fetch; the others run in Rust with exactly the
// headers given (see nativeTransport.ts).
function fetchVia(transport: Transport, input: string, init: NetFetchInit): Promise<Response> {
  return transport === 'standard' ? netFetch(input, init) : sendViaTransport(transport, input, init);
}

// ─── variable substitution ──────────────────────────────────────────────────

// Lives in vars.ts (shared with the scripting sandbox); re-exported here so the
// long-standing `from './request'` import sites keep working.
export { substituteVars };

const enabledPairs = (list: KeyValue[]): [string, string][] =>
  list.filter((kv) => kv.enabled && kv.key.trim()).map((kv) => [kv.key, kv.value]);

type Sub = (s: string) => string;

// API-key auth placed in the query is not part of `req.params`; buildUrl
// adds it. Exposed so the Params tab can show it as a read-only row.
export function authQueryParam(req: ApiRequest): { key: string; value: string } | null {
  const { auth } = req;
  if (auth.type === 'apikey' && auth.apiKey.placement === 'query' && auth.apiKey.key.trim()) {
    return { key: auth.apiKey.key, value: auth.apiKey.value };
  }
  return null;
}

// Build the final URL: substitute vars, then append enabled query params.
// When the request's URL-encoding setting is off, params are appended raw so the
// user keeps full control of the query string (Bruno's "URL Encoding" toggle).
export function buildUrl(req: ApiRequest, sub: Sub): string {
  let base = sub(req.url).trim();

  // Substitute :placeholders in the path (only after a '/', so ports like :8080
  // are untouched). Encoding follows the URL-encoding setting.
  const pathMap: Record<string, string> = {};
  for (const p of req.pathParams ?? []) if (p.enabled && p.key) pathMap[p.key] = sub(p.value);
  const enc = (v: string) => (req.settings?.encodeUrl === false ? v : encodeURIComponent(v));
  // Names may contain '-' (OpenAPI `{file-id}` imports as `:file-id`); a
  // name that isn't defined still falls back to the part before the first
  // '-', so `/:id-v2` keeps working.
  base = base.replace(/(\/):([A-Za-z_][\w-]*)/g, (m, slash, name: string) => {
    if (name in pathMap) return slash + enc(pathMap[name]);
    const dash = name.indexOf('-');
    const head = dash > 0 ? name.slice(0, dash) : '';
    return head && head in pathMap ? slash + enc(pathMap[head]) + name.slice(dash) : m;
  });

  const params = enabledPairs(req.params).map(
    ([k, v]) => [sub(k), sub(v)] as [string, string],
  );
  if (req.auth.type === 'apikey' && req.auth.apiKey.placement === 'query' && req.auth.apiKey.key.trim()) {
    params.push([sub(req.auth.apiKey.key), sub(req.auth.apiKey.value)]);
  }
  // With no params table at all, the URL's own query is all there is — leave
  // it untouched (a script that set `req.url` outright, say).
  if (!req.params.length && !params.length) return base;

  // The params table mirrors the query string, so build the query *only* from
  // the params (dropping the URL's own query) to avoid duplicating them.
  const head = base.split('#')[0].split('?')[0];

  // A table whose rows are all disabled still applies: the query is
  // removed. Imported requests keep the raw query in the URL while the
  // table carries the enabled flags (see postman.ts `rawUrl`).
  if (!params.length) return head;

  if (req.settings?.encodeUrl === false) {
    return `${head}?${params.map(([k, v]) => `${k}=${v}`).join('&')}`;
  }
  return `${head}?${params.map(([k, v]) => `${encodeQueryPart(k)}=${encodeQueryPart(v)}`).join('&')}`;
}

/**
 * Percent-encodes a query key or value, leaving what is already encoded as
 * it is: valid `%XX` escapes and `+`. Pasted or imported URLs carry encoded
 * values (`redirect=https%3A%2F%2F…`, `q=a+b`); encoding them again sent
 * `%253A` and `%2B`, a different value. A literal `%` or space is still
 * encoded (`50%` → `50%25`, `a b` → `a%20b`).
 */
export function encodeQueryPart(s: string): string {
  return s
    .split(/(%[0-9A-Fa-f]{2})/)
    .map((part, i) => (i % 2 === 1 ? part : encodeURIComponent(part).replace(/%2B/g, '+')))
    .join('');
}

// Assemble headers from the collection/folder chain (outer→inner), the
// request's own headers list, auth, and the body content-type. Later sources
// override an earlier one of the same name (case-insensitively, since HTTP
// header names aren't case-sensitive) — matching Bruno's collection → folder →
// request precedence.
function buildHeaders(req: ApiRequest, sub: Sub, inheritedHeaders: KeyValue[][] = []): Record<string, string> {
  const headers: Record<string, string> = {};
  const keyByLower: Record<string, string> = {};
  const setHeader = (k: string, v: string) => {
    if (!k) return;
    const lower = k.toLowerCase();
    const prevKey = keyByLower[lower];
    if (prevKey && prevKey !== k) delete headers[prevKey];
    headers[k] = v;
    keyByLower[lower] = k;
  };

  for (const list of inheritedHeaders) {
    for (const [k, v] of enabledPairs(list)) setHeader(sub(k), sub(v));
  }
  for (const [k, v] of enabledPairs(req.headers)) setHeader(sub(k), sub(v));

  if (req.auth.type === 'bearer' && req.auth.token.trim()) {
    setHeader('Authorization', `Bearer ${sub(req.auth.token).trim()}`);
  } else if (req.auth.type === 'basic') {
    const user = sub(req.auth.username);
    const pass = sub(req.auth.password);
    setHeader('Authorization', `Basic ${toBase64Utf8(`${user}:${pass}`)}`);
  } else if (req.auth.type === 'apikey' && req.auth.apiKey.placement === 'header' && req.auth.apiKey.key.trim()) {
    setHeader(sub(req.auth.apiKey.key), sub(req.auth.apiKey.value));
  }

  const hasContentType = 'content-type' in keyByLower;
  if (!hasContentType && req.method !== 'GET' && req.method !== 'HEAD') {
    const ct = BODY_CONTENT_TYPE[req.body.mode];
    // multipart is intentionally omitted so fetch can set the boundary itself.
    if (ct) setHeader('Content-Type', ct === 'file' ? (req.body.fileType || 'application/octet-stream') : ct);
  }
  return headers;
}

// Base64 of the UTF-8 bytes (RFC 7617). `btoa` alone throws on any character
// outside Latin-1, which a Vietnamese password has.
function toBase64Utf8(text: string): string {
  let bin = '';
  for (const b of new TextEncoder().encode(text)) bin += String.fromCodePoint(b);
  return btoa(bin);
}

/** A header Send adds that isn't a row in the request's Headers table. */
export interface AutoHeader { key: string; value: string; from: 'auth' | 'body' | 'parent' | 'default' }

// What the Headers tab lists as added automatically. Built by the same
// buildHeaders as the send, with the {{variables}} left as written, so it
// can't drift from what goes out. `value` is empty where it is only known (or
// should only be shown) at send time: credentials, and a form's boundary.
export function autoHeaders(req: ApiRequest, inheritedHeaders: KeyValue[][] = []): AutoHeader[] {
  const asWritten: Sub = (s) => s;
  const names = (h: Record<string, string>) => new Set(Object.keys(h).map((k) => k.toLowerCase()));
  const noAuth: ApiRequest = { ...req, auth: { ...req.auth, type: 'none' } };
  const own = names(buildHeaders({ ...noAuth, body: { ...req.body, mode: 'none' } }, asWritten));
  const parent = names(buildHeaders({ ...noAuth, headers: [], body: { ...req.body, mode: 'none' } }, asWritten, inheritedHeaders));
  const out: AutoHeader[] = [];

  // Digest and OAuth 2.0 are added during the send, after buildHeaders.
  const authNames = req.auth.type === 'digest' || req.auth.type === 'oauth2'
    ? ['Authorization']
    : Object.keys(buildHeaders({ ...req, headers: [], body: { ...req.body, mode: 'none' } }, asWritten));
  for (const key of authNames) out.push({ key, value: '', from: 'auth' });
  const taken = new Set(authNames.map((k) => k.toLowerCase()));

  const sent = buildHeaders(noAuth, asWritten, inheritedHeaders);
  for (const [key, value] of Object.entries(sent)) {
    const name = key.toLowerCase();
    if (own.has(name) || taken.has(name)) continue;
    out.push({ key, value, from: parent.has(name) ? 'parent' : 'body' });
  }
  const has = (name: string) => own.has(name) || out.some((h) => h.key.toLowerCase() === name);
  if (req.body.mode === 'multipart' && req.method !== 'GET' && req.method !== 'HEAD' && !has('content-type')) {
    out.push({ key: 'Content-Type', value: 'multipart/form-data', from: 'body' });
  }
  if ((req.settings?.transport ?? 'standard') === 'standard' && !has('user-agent')) {
    out.push({ key: 'User-Agent', value: DEFAULT_USER_AGENT, from: 'default' });
  }
  return out;
}

// Sent when a request sets no User-Agent of its own. Without it the Tauri HTTP
// plugin substitutes `tauri-plugin-http/<version>`, which WAFs tend to block.
export const DEFAULT_USER_AGENT = 'DevTool/1.0';

// What the transport would otherwise decide for us. The Tauri HTTP plugin adds
// `Origin: tauri://localhost` (the webview's origin) to every request that has
// none, and servers with CORS/CSRF checks or a WAF answer that with a 403 — a
// native client such as curl or Postman sends no Origin at all. An empty
// `Origin` is the plugin's documented way to suppress it (needs the
// `unsafe-headers` feature); a header the request sets itself is left alone.
export function withTransportDefaults(headers: Record<string, string>): Record<string, string> {
  const has = (name: string) => Object.keys(headers).some((k) => k.toLowerCase() === name);
  const out = { ...headers };
  if (!has('origin')) out['Origin'] = '';
  if (!has('user-agent')) out['User-Agent'] = DEFAULT_USER_AGENT;
  return out;
}

// Content-type per raw/form body mode. `null` means "don't set" (e.g. multipart,
// where the browser must add the boundary). 'file' is resolved at call site.
const BODY_CONTENT_TYPE: Record<string, string | null> = {
  json: 'application/json',
  xml: 'application/xml',
  text: 'text/plain',
  sparql: 'application/sparql-query',
  graphql: 'application/json',
  urlencoded: 'application/x-www-form-urlencoded',
  multipart: null,
  file: 'file',
  none: null,
};

// Decode base64 file content into a Blob for upload.
function base64ToBlob(base64: string, type: string): Blob {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: type || 'application/octet-stream' });
}

// The variables go in as written (minified), so a 64-bit id is not rounded on
// its way out. Text that is not JSON is sent as no variables, as before.
function graphqlBody(query: string, variables: string): string {
  let vars = '{}';
  try { if (variables.trim()) vars = reformatJson(variables, ''); } catch { /* not JSON */ }
  return `{"query":${JSON.stringify(query)},"variables":${vars}}`;
}

// Build the request body. Returns undefined for methods/modes without a body.
function buildBody(req: ApiRequest, sub: Sub): BodyInit | undefined {
  if (req.method === 'GET' || req.method === 'HEAD') return undefined;
  switch (req.body.mode) {
    case 'json':
    case 'xml':
    case 'text':
    case 'sparql':
      return req.body.raw ? sub(req.body.raw) : undefined;
    case 'graphql': {
      const gql = req.body.graphql ?? { query: '', variables: '' };
      return graphqlBody(sub(gql.query), sub(gql.variables));
    }
    case 'urlencoded': {
      const p = new URLSearchParams();
      for (const [k, v] of enabledPairs(req.body.form)) p.append(sub(k), sub(v));
      return p.toString();
    }
    case 'multipart': {
      const fd = new FormData();
      for (const f of req.body.form) {
        if (!f.enabled || !f.key.trim()) continue;
        const key = sub(f.key);
        if (f.kind === 'file' && f.fileContent) {
          fd.append(key, base64ToBlob(f.fileContent, f.contentType || f.fileType || ''), f.fileName);
        } else if (f.contentType) {
          // Wrap text in a Blob so the part carries the explicit Content-Type.
          fd.append(key, new Blob([sub(f.value)], { type: f.contentType }));
        } else {
          fd.append(key, sub(f.value));
        }
      }
      return fd;
    }
    case 'file':
      return req.body.fileContent ? base64ToBlob(req.body.fileContent, req.body.fileType ?? '') : undefined;
    default:
      return undefined;
  }
}

// ─── OAuth2 ─────────────────────────────────────────────────────────────────

// Access tokens are cached in memory (never persisted) for the lifetime of the
// app session, keyed by the resolved grant parameters. Without this every send
// pays for a full token round-trip, which both slows runs down and hammers the
// authorization server. Tokens expire 30 s early to avoid edge-of-validity 401s.
interface CachedToken { token: string; expiresAt: number }
const tokenCache = new Map<string, CachedToken>();
const TOKEN_SKEW_MS = 30_000;

// Exposed so the UI can offer a "forget cached tokens" action.
export function clearOAuthTokenCache(): void {
  tokenCache.clear();
}

const oauthCacheKey = (o: OAuth2Auth, sub: Sub): string =>
  JSON.stringify([sub(o.tokenUrl).trim(), o.grantType, sub(o.clientId), sub(o.clientSecret), sub(o.scope), sub(o.username)]);

// The still-valid cached token for these grant parameters, without fetching.
export function cachedOAuthToken(o: OAuth2Auth, sub: Sub): string | null {
  const hit = tokenCache.get(oauthCacheKey(o, sub));
  return hit && hit.expiresAt > Date.now() ? hit.token : null;
}

// Fetch an OAuth2 access token (client-credentials or password grant).
async function fetchOAuthToken(o: OAuth2Auth, sub: Sub, signal?: AbortSignal, verifyTls = true, transport: Transport = 'standard'): Promise<string> {
  const url = sub(o.tokenUrl).trim();
  if (!url) throw new Error('OAuth2: token URL is required');

  const clientId = sub(o.clientId);
  const clientSecret = sub(o.clientSecret);
  const scope = sub(o.scope);
  const username = sub(o.username);
  const cacheKey = oauthCacheKey(o, sub);
  const hit = cachedOAuthToken(o, sub);
  if (hit) return hit;

  const form = new URLSearchParams();
  form.set('grant_type', o.grantType);
  if (clientId) form.set('client_id', clientId);
  if (clientSecret) form.set('client_secret', clientSecret);
  if (scope) form.set('scope', scope);
  if (o.grantType === 'password') { form.set('username', username); form.set('password', sub(o.password)); }

  const res = await fetchVia(transport, url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: form.toString(),
    signal,
    ...(verifyTls === false ? { danger: { acceptInvalidCerts: true, acceptInvalidHostnames: true } } : {}),
  });
  const raw = await res.text();
  let json: { access_token?: string; expires_in?: number; error?: string; error_description?: string };
  try {
    json = JSON.parse(raw);
  } catch {
    throw new Error(`OAuth2 token request failed (${res.status}): ${raw.slice(0, 200) || res.statusText}`);
  }
  if (!json.access_token) {
    throw new Error(`OAuth2 token request failed: ${json.error_description || json.error || res.status}`);
  }
  // `expires_in` is seconds; fall back to a short cache window when absent.
  const ttlMs = Number(json.expires_in) > 0 ? Number(json.expires_in) * 1000 : 60_000;
  tokenCache.set(cacheKey, { token: json.access_token, expiresAt: Date.now() + Math.max(0, ttlMs - TOKEN_SKEW_MS) });
  return json.access_token;
}

// ─── response decoding ──────────────────────────────────────────────────────

// Content types whose bytes must not go through a text decoder, which
// would replace invalid UTF-8 with U+FFFD and corrupt the payload.
const BINARY_CONTENT_TYPE =
  /^(image|audio|video|font)\/|^application\/(octet-stream|pdf|zip|gzip|x-tar|x-7z|x-rar|wasm|vnd\.(ms-|openxmlformats))/i;

// Above this size we skip the base64 copy: it would double the memory footprint
// of an already-huge payload for no practical benefit in the viewer.
const MAX_BASE64_BYTES = 16 * 1024 * 1024;

function isBinaryPayload(contentType: string, bytes: Uint8Array): boolean {
  if (BINARY_CONTENT_TYPE.test(contentType)) return true;
  if (/text\/|json|xml|javascript|ecmascript|csv|x-www-form-urlencoded|graphql/i.test(contentType)) return false;
  // Unlabelled payload: a NUL byte in the first KB means it isn't text.
  const probe = bytes.subarray(0, 1024);
  return probe.includes(0);
}

// Chunked so a multi-MB body doesn't blow the argument limit of fromCharCode.
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

// What the Console shows for the body: the request's own fields, since a
// FormData or Blob can no longer be read once it is handed to the engine.
function sentBody(req: ApiRequest, sub: Sub, body: BodyInit | undefined): SentBody {
  if (body === undefined) return { kind: 'none' };
  if (typeof body === 'string') return { kind: 'text', text: body };
  if (req.body.mode === 'multipart') {
    return {
      kind: 'multipart',
      fields: req.body.form.filter((f) => f.enabled && f.key.trim()).map((f) => {
        const contentType = f.contentType || undefined;
        return f.kind === 'file' && f.fileName
          ? { key: sub(f.key), file: f.fileName, contentType }
          : { key: sub(f.key), value: sub(f.value), contentType };
      }),
    };
  }
  return { kind: 'file', name: req.body.fileName ?? 'file' };
}

export async function sendRequest(
  source: ApiRequest,
  vars: VarMap,
  signal?: AbortSignal,
  cookieJar: Cookie[] = [],
  sourceHeaders: KeyValue[][] = [],
  // Called with the command each send is about to run, before it goes out, so
  // it is available even when the send then fails.
  onCommand?: (command: string) => void,
): Promise<ApiResponse> {
  const sub: Sub = (s) => substituteVars(s, vars);
  // Once, up front: everything below (URL, body, a digest retry, the Console's
  // command) then agrees on the {{$guid}}-style values of this send.
  const req = expandRequest(source);
  const inheritedHeaders = sourceHeaders.map(expandRows);
  const url = buildUrl(req, sub);
  if (!url) throw new Error('Enter a request URL');
  // Default to http:// if the user omitted the scheme.
  const finalUrl = /^https?:\/\//i.test(url) ? url : `http://${url}`;

  // A per-request timeout aborts the send; merge it with the caller's signal.
  const timeout = req.settings?.timeout ?? 0;
  const timeoutCtl = timeout > 0 ? new AbortController() : null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Detach the bridge listener once the send finishes, so a long-lived caller
  // signal doesn't accumulate one listener per request.
  let detachAbortBridge = () => {};
  if (timeoutCtl) {
    timer = setTimeout(() => timeoutCtl.abort(new DOMException('Request timed out', 'TimeoutError')), timeout);
    const forward = () => timeoutCtl.abort();
    signal?.addEventListener('abort', forward, { once: true });
    detachAbortBridge = () => signal?.removeEventListener('abort', forward);
  }
  const clearTimers = () => {
    if (timer) clearTimeout(timer);
    timer = undefined;
    detachAbortBridge();
  };

  const transport = transportOf(req.settings);
  const reqHeaders = buildHeaders(req, sub, inheritedHeaders);
  // OAuth2: fetch an access token first, then send the request as Bearer.
  if (req.auth.type === 'oauth2') {
    reqHeaders['Authorization'] = `Bearer ${await fetchOAuthToken(req.auth.oauth2, sub, timeoutCtl ? timeoutCtl.signal : signal, req.settings?.verifyTls !== false, transport)}`;
  }

  // Auto-attach jar cookies unless the request sets its own Cookie header.
  if (cookieJar.length && !Object.keys(reqHeaders).some((h) => h.toLowerCase() === 'cookie')) {
    const header = cookieHeader(cookieJar, finalUrl);
    if (header) reqHeaders['Cookie'] = header;
  }

  const init: NetFetchInit = {
    method: req.method,
    // Only the standard engine has transport-injected headers to override;
    // the others send precisely what the request lists.
    headers: transport === 'standard' ? withTransportDefaults(reqHeaders) : reqHeaders,
    signal: timeoutCtl ? timeoutCtl.signal : signal,
    redirect: req.settings?.followRedirects === false ? 'manual' : 'follow',
  };
  // Tauri's HTTP plugin honours `maxRedirections`; harmless on web fetch.
  if (req.settings?.followRedirects !== false) init.maxRedirections = req.settings?.maxRedirects ?? 5;
  // "SSL certificate verification" off (Postman/Insomnia's term) — accepts a
  // self-signed/expired/hostname-mismatched cert. Tauri-only; ignored by the
  // web build's plain `fetch`, which has no equivalent escape hatch.
  if (req.settings?.verifyTls === false) init.danger = { acceptInvalidCerts: true, acceptInvalidHostnames: true };
  const body = buildBody(req, sub);
  if (body !== undefined) init.body = body;

  // The Console's copy of what is about to be sent (see sentCommand.ts). Built
  // before the clock starts, and again for a digest retry, whose headers differ.
  const report = async (headers: HeadersInit | undefined, b: BodyInit | undefined) => {
    if (!onCommand) return;
    const pairs = Object.entries((headers ?? {}) as Record<string, string>);
    const sent = {
      engine: transport,
      method: req.method,
      url: finalUrl,
      headers: pairs,
      body: sentBody(req, sub, b),
      followRedirects: init.redirect !== 'manual',
      maxRedirects: init.maxRedirections ?? 5,
      verifyTls: req.settings?.verifyTls !== false,
    };
    const groups = transport === 'curl' ? await curlCommandGroups(finalUrl, { ...init, headers }, sent.body.kind !== 'none') : null;
    onCommand(describeSentRequest(sent, groups));
  };
  await report(init.headers, body);

  const start = performance.now();
  let res: Response;
  let bytes: Uint8Array;
  let headersAt: number;
  try {
    res = await fetchVia(transport, finalUrl, init);
    // Digest auth: the first send is unauthenticated; on a 401 challenge,
    // compute the Authorization header and resend once.
    if (req.auth.type === 'digest' && res.status === 401) {
      const challenge = parseDigestChallenge(res.headers.get('www-authenticate') ?? '');
      const user = sub(req.auth.username);
      if (challenge && user) {
        const u = new URL(finalUrl);
        const header = buildDigestHeader({
          username: user,
          password: sub(req.auth.password),
          method: req.method,
          uri: u.pathname + u.search,
          challenge,
        });
        const retryInit: typeof init = { ...init, headers: transport === 'standard' ? withTransportDefaults({ ...reqHeaders, Authorization: header }) : { ...reqHeaders, Authorization: header } };
        const retryBody = buildBody(req, sub);
        if (retryBody !== undefined) retryInit.body = retryBody;
        await report(retryInit.headers, retryBody);
        res = await fetchVia(transport, finalUrl, retryInit);
      }
    }
    headersAt = performance.now();
    // Read the raw bytes rather than res.text(): a text decode would replace
    // every invalid UTF-8 sequence in a binary payload with U+FFFD, so images
    // and downloads could never be recovered afterwards. The timeout stays
    // armed across the download — a server that stalls mid-body must still hit it.
    bytes = new Uint8Array(await res.arrayBuffer());
  } catch (e) {
    if ((e as Error).name === 'TimeoutError' || (timeoutCtl?.signal.aborted && !signal?.aborted)) {
      throw new Error(`Request timed out after ${timeout} ms`);
    }
    throw e;
  } finally {
    clearTimers();
  }
  const doneAt = performance.now();
  // One clock per response, so the parts always add up to the total. The
  // native engines report their own (network time only — not the IPC and
  // base64 hop back to the UI); the standard engine is timed here.
  const meta = transportMeta(res);
  const timeMs = meta ? meta.totalMs : Math.round(doneAt - start);
  const ttfbMs = Math.min(meta ? meta.ttfbMs : Math.round(headersAt - start), timeMs);
  const timings = { ttfbMs, downloadMs: timeMs - ttfbMs };

  const headers: [string, string][] = [];
  res.headers.forEach((value, key) => headers.push([key, value]));

  // Capture Set-Cookie. getSetCookie() returns them un-collapsed (preferred);
  // fall back to the single combined header otherwise.
  const hdrs = res.headers as Headers & { getSetCookie?: () => string[] };
  let setCookies: string[] | undefined;
  if (typeof hdrs.getSetCookie === 'function') {
    const list = hdrs.getSetCookie();
    if (list.length) setCookies = list;
  } else {
    const sc = res.headers.get('set-cookie');
    if (sc) setCookies = [sc];
  }

  const contentType = res.headers.get('content-type') ?? '';
  const binary = isBinaryPayload(contentType, bytes);
  // The decoded byte count is the truth: content-length may describe the
  // compressed transfer, which under-reports what the viewer actually shows.
  const sizeBytes = bytes.byteLength;
  const text = new TextDecoder('utf-8').decode(bytes);

  return {
    status: res.status,
    statusText: res.statusText,
    ok: res.ok,
    headers,
    body: text,
    contentType,
    timeMs,
    timings,
    engine: transport === 'standard' ? undefined : transport,
    httpVersion: meta?.httpVersion ?? undefined,
    sizeBytes,
    url: res.url || finalUrl,
    setCookies,
    binary,
    bodyBase64: binary && bytes.byteLength <= MAX_BASE64_BYTES ? bytesToBase64(bytes) : undefined,
  };
}

// ─── resolved request (for code generation) ───────────────────────────────────

export type ResolvedBody =
  | { type: 'none' }
  | { type: 'raw'; text: string; contentType: string }
  | { type: 'urlencoded'; fields: [string, string][] }
  | { type: 'multipart'; fields: { key: string; value?: string; file?: string }[] }
  | { type: 'file'; fileName?: string };

export interface ResolvedRequest {
  method: string;
  url: string;
  headers: [string, string][];
  body: ResolvedBody;
}

// The Content-Type a body mode implies, for display in generated code. Unlike the
// send path this also labels multipart, matching how Bruno renders code snippets.
const DISPLAY_CONTENT_TYPE: Record<string, string | null> = {
  json: 'application/json', xml: 'application/xml', text: 'text/plain',
  sparql: 'application/sparql-query', graphql: 'application/json', urlencoded: 'application/x-www-form-urlencoded',
  multipart: 'multipart/form-data', none: null, file: null,
};

function resolveBody(req: ApiRequest, sub: Sub): ResolvedBody {
  // buildBody sends none for these (fetch refuses a GET/HEAD body), so the
  // generated code must not show one either.
  if (req.method === 'GET' || req.method === 'HEAD') return { type: 'none' };
  const b = req.body;
  switch (b.mode) {
    case 'json': case 'xml': case 'text': case 'sparql':
      return b.raw ? { type: 'raw', text: sub(b.raw), contentType: DISPLAY_CONTENT_TYPE[b.mode] ?? 'text/plain' } : { type: 'none' };
    case 'graphql': {
      const gql = b.graphql ?? { query: '', variables: '' };
      const text = reformatJson(graphqlBody(sub(gql.query), sub(gql.variables)), '  ');
      return { type: 'raw', text, contentType: 'application/json' };
    }
    case 'urlencoded':
      return { type: 'urlencoded', fields: enabledPairs(b.form).map(([k, v]) => [sub(k), sub(v)]) };
    case 'multipart':
      return {
        type: 'multipart',
        fields: b.form.filter((f) => f.enabled && f.key.trim()).map((f) =>
          f.kind === 'file' && f.fileName ? { key: sub(f.key), file: f.fileName } : { key: sub(f.key), value: sub(f.value) },
        ),
      };
    case 'file':
      return { type: 'file', fileName: b.fileName };
    default:
      return { type: 'none' };
  }
}

// Resolve a request into the concrete method/url/headers/body used to render a
// code snippet. `interpolate` toggles {{var}} substitution (Bruno's checkbox).
//
// Takes a request from engine.ts's prepareRequest (auth resolved, pre-request
// scripts applied) — the same input sendRequest gets — and builds it with the
// same buildUrl/buildHeaders. `context` carries what sendRequest adds at the
// transport step: jar cookies, and an OAuth2 token if one is cached (fetching
// one is a network call, which only Send makes).
export interface ResolveContext {
  cookieJar?: Cookie[];
}

export function resolveRequest(
  source: ApiRequest, vars: VarMap, interpolate: boolean, sourceHeaders: KeyValue[][] = [],
  context: ResolveContext = {},
): ResolvedRequest {
  const req = interpolate ? expandRequest(source) : source;
  const inheritedHeaders = interpolate ? sourceHeaders.map(expandRows) : sourceHeaders;
  const sub: Sub = interpolate ? (s) => substituteVars(s, vars) : (s) => s;
  const url = buildUrl(req, sub) || sub(req.url);
  const finalUrl = url && !/^https?:\/\//i.test(url) ? `http://${url}` : url;

  const headers: [string, string][] = Object.entries(buildHeaders(req, sub, inheritedHeaders));
  if (req.auth.type === 'oauth2') {
    const token = cachedOAuthToken(req.auth.oauth2, sub);
    if (token) headers.push(['Authorization', `Bearer ${token}`]);
  }
  if (!headers.some(([k]) => k.toLowerCase() === 'content-type')) {
    const ct = DISPLAY_CONTENT_TYPE[req.body.mode] ?? (req.body.mode === 'file' ? req.body.fileType : null);
    if (ct) headers.push(['Content-Type', ct]);
  }
  if (context.cookieJar?.length && finalUrl && !headers.some(([k]) => k.toLowerCase() === 'cookie')) {
    const cookie = cookieHeader(context.cookieJar, finalUrl);
    if (cookie) headers.push(['Cookie', cookie]);
  }
  return { method: req.method, url: finalUrl, headers, body: resolveBody(req, sub) };
}

export const shellQuote = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;

// ─── URL ⇄ query-params sync (Postman/Bruno) ──────────────────────────────────
// Kept as raw string ops (no URL/URLSearchParams) so {{var}} tokens survive
// verbatim — encoding only happens at send time, per the request's settings.

function splitUrl(url: string): { base: string; query: string; hash: string } {
  const hashIdx = url.indexOf('#');
  const hash = hashIdx >= 0 ? url.slice(hashIdx) : '';
  const noHash = hashIdx >= 0 ? url.slice(0, hashIdx) : url;
  const qIdx = noHash.indexOf('?');
  return {
    base: qIdx >= 0 ? noHash.slice(0, qIdx) : noHash,
    query: qIdx >= 0 ? noHash.slice(qIdx + 1) : '',
    hash,
  };
}

// Derive the query-params table from a URL. Enabled rows are taken from the URL's
// query (reusing existing rows by position to keep ids/focus stable); disabled
// rows aren't represented in the URL, so they're preserved as-is at the end.
export function paramsFromUrl(url: string, existing: KeyValue[]): KeyValue[] {
  const { query } = splitUrl(url);
  const pairs = query
    ? query.split('&').filter((s) => s !== '').map((seg) => {
        const eq = seg.indexOf('=');
        return { key: eq === -1 ? seg : seg.slice(0, eq), value: eq === -1 ? '' : seg.slice(eq + 1) };
      })
    : [];
  const enabledPrev = existing.filter((p) => p.enabled);
  const disabledPrev = existing.filter((p) => !p.enabled);
  const next = pairs.map((p, i) => {
    const reuse = enabledPrev[i];
    return reuse ? { ...reuse, key: p.key, value: p.value, enabled: true } : newKeyValue(p.key, p.value);
  });
  return [...next, ...disabledPrev];
}

// Rebuild a URL's query string from the enabled params (raw — {{var}} preserved).
export function urlWithParams(url: string, params: KeyValue[]): string {
  const { base, hash } = splitUrl(url);
  const query = params
    .filter((p) => p.enabled && p.key.trim() !== '')
    .map((p) => `${p.key}=${p.value}`)
    .join('&');
  return base + (query ? `?${query}` : '') + hash;
}

// ─── formatting helpers ─────────────────────────────────────────────────────

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(2)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

// Pretty-print JSON bodies; leave everything else untouched. Only whitespace
// changes: the result is shown as the server's answer and, from the Format
// button, sent as the body, so a long id or `10000.00` must stay as it is.
export function prettyBody(body: string, contentType: string): string {
  if (/json/i.test(contentType) || /^\s*[[{]/.test(body)) {
    try {
      return reformatJson(body, '  ');
    } catch {
      return body;
    }
  }
  return body;
}

// Text class for an HTTP status family, from the kit's status palette:
// 2xx ok, 3xx warn, 4xx/5xx (and network failure) bad.
export function statusColor(status: number): string {
  if (status === 0) return 'text-bad';
  if (status < 300) return 'text-ok';
  if (status < 400) return 'text-warn';
  return 'text-bad';
}
