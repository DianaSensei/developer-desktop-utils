// Postman Collection v2.1 import / export.
//
// The internal model (types.ts) mirrors Postman's shape closely, so this is
// mostly field mapping plus a recursive walk of the `item` tree. Postman uses
// the same {{var}} token syntax we do, so variables survive a round-trip.
//
// v2.0 files (an older export format, still offered) are read too. They
// differ in one place that matters here: an auth block's parameters are an
// object, not a key/value list (see `authParam`).
//
// Reference: https://schema.postman.com/json/collection/v2.1.0/collection.json

import {
  type ApiRequest,
  type Auth,
  type AuthType,
  type Collection,
  type Folder,
  type HttpMethod,
  type KeyValue,
  type RequestBody,
  type RequestScript,
  type RequestSettings,
  type TreeItem,
  HTTP_METHODS,
  newAuth,
  newKeyValue,
  newSettings,
  uid,
} from './types';

// ─── loose types for the incoming JSON ──────────────────────────────────────

interface PmKeyValue {
  key?: string;
  value?: unknown;        // usually a string, but numbers and booleans occur
  disabled?: boolean;
  type?: string;          // form-data: 'text' | 'file'; variables: 'secret'
  src?: string | string[] | null;  // form-data file: path(s) on the author's machine
  contentType?: string;   // form-data
}
type PmAuthParams = PmKeyValue[] | Record<string, unknown>;
// `variable` is Postman's path-variable array — its own convention is `:name`
// directly in `raw`, paired with `{key, value}` entries here. Some other
// tools (often OpenAPI-derived) instead write `{name}` in `raw` for the same
// purpose; rewriteBraceStylePathParams below normalizes that on import so
// this app's engine (which only understands `:name`) sees one consistent
// syntax either way.
interface PmUrl { raw?: string; query?: PmKeyValue[]; variable?: PmKeyValue[] }
interface PmBody {
  mode?: string;
  raw?: string;
  urlencoded?: PmKeyValue[];
  formdata?: PmKeyValue[];
  graphql?: { query?: string; variables?: string };
  file?: { src?: string | null };
  options?: { raw?: { language?: string } };
}
interface PmAuth {
  type?: string;
  bearer?: PmAuthParams;
  basic?: PmAuthParams;
  digest?: PmAuthParams;
  apikey?: PmAuthParams;
  oauth2?: PmAuthParams;
}
interface PmRequest {
  method?: string;
  header?: PmKeyValue[];
  url?: PmUrl | string;
  body?: PmBody;
  auth?: PmAuth;
}
interface PmEvent {
  listen?: string;        // 'prerequest' | 'test'
  script?: { exec?: string[] | string };
}
interface PmItem {
  name?: string;
  item?: PmItem[];        // present → folder
  request?: PmRequest;    // present → request
  auth?: PmAuth;
  event?: PmEvent[];
  response?: unknown[];   // saved examples
  protocolProfileBehavior?: { followRedirects?: boolean; maxRedirects?: number };
}
interface PmCollection {
  info?: { name?: string };
  item?: PmItem[];
  auth?: PmAuth;
  event?: PmEvent[];
  variable?: PmKeyValue[];
}

export interface PostmanImport {
  collection: Collection;
  // Notes about anything not mapped one-to-one: auth schemes with no
  // equivalent, files to attach again, saved examples. Shown after import,
  // as openapi.ts does.
  warnings: string[];
}

// ─── import ─────────────────────────────────────────────────────────────────

type Warn = (msg: string) => void;

const str = (v: unknown): string => {
  if (v === null || v === undefined) return '';
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
};

const mapKv = (list?: PmKeyValue[]): KeyValue[] =>
  (Array.isArray(list) ? list : []).map((p) => ({
    id: uid(),
    key: str(p.key),
    value: str(p.value),
    enabled: p.disabled !== true,
  }));

// One auth parameter, from either format: v2.1's [{key, value}] or v2.0's
// plain object.
function findKv(params: PmAuthParams | undefined, key: string): string {
  if (Array.isArray(params)) return str(params.find((p) => p.key === key)?.value);
  return params && Object.hasOwn(params, key) ? str(params[key]) : '';
}

// Collection variables. A nameless row can't be referenced, so it is dropped.
const importVariables = (list?: PmKeyValue[]): KeyValue[] => mapKv(list).filter((v) => v.key);

const baseName = (path: string): string => path.split(/[\\/]/).pop() ?? path;

// A Postman file holds the path of an uploaded file, not its content. The
// field is kept, named after the file, and the user is told to pick it again.
const FILES_NOTE = 'Files are not part of a Postman export. Attach them again in the Body tab of the requests that send one.';

function importFormData(list: PmKeyValue[] | undefined, warn: Warn): KeyValue[] {
  return mapKv(list).map((row, i) => {
    const source = list![i];
    const contentType = source.contentType ? { contentType: source.contentType } : {};
    if (source.type !== 'file') return { ...row, ...contentType };
    warn(FILES_NOTE);
    const src = Array.isArray(source.src) ? source.src[0] : source.src;
    return { ...row, ...contentType, value: '', kind: 'file', ...(src ? { fileName: baseName(src) } : {}) };
  });
}

// Auth types this app can reproduce. Others (awsv4, ntlm, oauth1, hawk,
// edgegrid, asap, akamai) cannot be signed here, so they are reported
// through `warn` rather than imported as "No Auth" without explanation.
const SUPPORTED_AUTH_TYPES = new Set(['bearer', 'basic', 'digest', 'apikey', 'oauth2']);

// A missing `auth` means the item inherits from its parent folder or
// the collection (this app's 'inherit'); `type: 'noauth'` means auth is
// deliberately off ('none'). Collection-level auth is the usual Postman
// setup, so the two must stay distinct.
function importAuth(auth: PmAuth | undefined, warn: Warn): Auth {
  const base = newAuth();
  if (!auth) return { ...base, type: 'inherit' };
  const type = auth.type as AuthType | undefined;
  if (!type || type === ('noauth' as AuthType)) return base;
  if (type === 'bearer') return { ...base, type, token: findKv(auth.bearer, 'token') };
  if (type === 'basic') {
    return { ...base, type, username: findKv(auth.basic, 'username'), password: findKv(auth.basic, 'password') };
  }
  if (type === 'digest') {
    return { ...base, type, username: findKv(auth.digest, 'username'), password: findKv(auth.digest, 'password') };
  }
  if (type === 'apikey') {
    return {
      ...base, type,
      apiKey: {
        key: findKv(auth.apikey, 'key'),
        value: findKv(auth.apikey, 'value'),
        placement: findKv(auth.apikey, 'in') === 'query' ? 'query' : 'header',
      },
    };
  }
  if (type === 'oauth2') {
    // Postman's own default is authorization_code, and it leaves an unset
    // grant out of the file. That flow needs a browser sign-in, which isn't
    // available here, so say so rather than quietly swap in another grant.
    const grant = findKv(auth.oauth2, 'grant_type');
    if (grant !== 'client_credentials' && grant !== 'password_credentials') {
      warn(`OAuth 2.0 grant "${grant || 'authorization_code'}" isn't supported here. It was imported as Client Credentials. Check the Auth tab before sending.`);
    }
    return {
      ...base, type,
      oauth2: {
        ...base.oauth2,
        grantType: grant === 'password_credentials' ? 'password' : 'client_credentials',
        tokenUrl: findKv(auth.oauth2, 'accessTokenUrl'),
        clientId: findKv(auth.oauth2, 'clientId'),
        clientSecret: findKv(auth.oauth2, 'clientSecret'),
        scope: findKv(auth.oauth2, 'scope'),
        username: findKv(auth.oauth2, 'username'),
        password: findKv(auth.oauth2, 'password'),
      },
    };
  }
  if (!SUPPORTED_AUTH_TYPES.has(type)) {
    warn(`Auth type "${type}" isn't supported here and was imported as No Auth — set it up manually.`);
  }
  return base;
}

// Raw languages with no body mode of their own here. The body is kept as text
// and the Content-Type Postman would have sent is written out as a header.
const RAW_LANGUAGE_TYPE: Record<string, string> = {
  html: 'text/html',
  javascript: 'application/javascript',
};

function importBody(body: PmBody | undefined, warn: Warn): RequestBody {
  if (!body?.mode) return { mode: 'none', raw: '', form: [] };
  if (body.mode === 'raw') {
    const lang = body.options?.raw?.language;
    const mode = lang === 'json' ? 'json' : lang === 'xml' ? 'xml' : 'text';
    return { mode, raw: body.raw ?? '', form: [] };
  }
  if (body.mode === 'urlencoded') return { mode: 'urlencoded', raw: '', form: mapKv(body.urlencoded) };
  if (body.mode === 'formdata') return { mode: 'multipart', raw: '', form: importFormData(body.formdata, warn) };
  if (body.mode === 'file') {
    const src = body.file?.src;
    if (src) warn(FILES_NOTE);
    return { mode: 'file', raw: '', form: [], ...(src ? { fileName: baseName(src) } : {}) };
  }
  if (body.mode === 'graphql') {
    return { mode: 'graphql', raw: '', form: [], graphql: { query: body.graphql?.query ?? '', variables: body.graphql?.variables ?? '' } };
  }
  return { mode: 'none', raw: '', form: [] };
}

function rawUrl(url?: PmUrl | string): string {
  if (!url) return '';
  if (typeof url === 'string') return url;
  return url.raw ?? '';
}

// Rewrites literal `{name}` (single-brace) occurrences of a declared path
// variable to `:name`, without touching `{{...}}` tokens (ordinary {{var}}
// substitution, never a path variable) — done by masking them out first
// rather than a regex lookbehind, since WKWebView (macOS's WebView engine)
// didn't support lookbehind assertions until Safari 16.4.
function rewriteBraceStylePathParams(raw: string, names: string[]): string {
  if (!names.length || !raw.includes('{')) return raw;
  const placeholders: string[] = [];
  let masked = raw.replace(/\{\{[^{}]*\}\}/g, (m) => {
    placeholders.push(m);
    return ` ${placeholders.length - 1} `;
  });
  for (const name of names) masked = masked.split(`{${name}}`).join(`:${name}`);
  return masked.replace(/ (\d+) /g, (_m, i: string) => placeholders[Number(i)]);
}

const execText = (e?: PmEvent): string => {
  const exec = e?.script?.exec;
  if (!exec) return '';
  return Array.isArray(exec) ? exec.join('\n') : String(exec);
};

const eventText = (events: PmEvent[] | undefined, listen: string): string =>
  execText(events?.find((e) => e.listen === listen));

// Scripts on a collection or folder. Undefined when there are none, so the
// node looks the same as one that never had any.
function importNodeScript(events?: PmEvent[]): RequestScript | undefined {
  const script = { req: eventText(events, 'prerequest'), res: eventText(events, 'test') };
  return script.req.trim() || script.res.trim() ? script : undefined;
}

// Per-request settings with an equivalent here. `strictSSL: false` is left
// out on purpose: a file must not switch off certificate checks by itself.
function importSettings(behavior: PmItem['protocolProfileBehavior']): RequestSettings {
  const settings = newSettings();
  if (behavior?.followRedirects === false) settings.followRedirects = false;
  if (typeof behavior?.maxRedirects === 'number' && behavior.maxRedirects >= 0) settings.maxRedirects = behavior.maxRedirects;
  return settings;
}

function importHeaders(r: PmRequest): KeyValue[] {
  const headers = mapKv(r.header);
  const type = r.body?.mode === 'raw' ? RAW_LANGUAGE_TYPE[r.body.options?.raw?.language ?? ''] : undefined;
  const hasType = headers.some((h) => h.enabled && h.key.toLowerCase() === 'content-type');
  return type && !hasType ? [...headers, newKeyValue('Content-Type', type)] : headers;
}

function importRequest(item: PmItem, warn: Warn): ApiRequest {
  const r = item.request ?? {};
  const method = (r.method ?? 'GET').toUpperCase();
  const knownMethod = (HTTP_METHODS as readonly string[]).includes(method);
  if (!knownMethod) warn(`Method "${method}" isn't supported here. "${item.name ?? 'Request'}" was imported as GET.`);
  if (item.response?.length) warn("Saved examples aren't imported.");
  const url = typeof r.url === 'object' ? r.url : undefined;
  // Postman scripts use the `pm.*` API; the text is preserved so it can be
  // adapted to this app's `dt`/`req`/`res` API after import (`pm.*` itself
  // keeps working unmodified via the compatibility shim — see runtime.ts).
  const preReq = eventText(item.event, 'prerequest');
  const test = eventText(item.event, 'test');
  const pathParams = mapKv(url?.variable);
  const normalizedUrl = rewriteBraceStylePathParams(rawUrl(r.url), pathParams.map((p) => p.key));
  return {
    type: 'request',
    id: uid(),
    name: item.name ?? 'Request',
    method: knownMethod ? (method as HttpMethod) : 'GET',
    url: normalizedUrl,
    params: mapKv(url?.query),
    pathParams,
    headers: importHeaders(r),
    body: importBody(r.body, warn),
    auth: importAuth(r.auth ?? item.auth, warn),
    script: { req: preReq, res: '' },
    assertions: [],
    tests: test,
    settings: importSettings(item.protocolProfileBehavior),
  };
}

function importItems(items: PmItem[] | undefined, warn: Warn): TreeItem[] {
  return (items ?? []).map((item): TreeItem => {
    if (Array.isArray(item.item)) {
      const folder: Folder = {
        type: 'folder',
        id: uid(),
        name: item.name ?? 'Folder',
        items: importItems(item.item, warn),
      };
      // Only set when the folder itself declares an auth block — leaving it
      // unset (rather than 'inherit') is what lets a request further down
      // keep walking up past this folder to the collection root, exactly as
      // it would if the field were never read at all. See collectInherited
      // in store.ts, which skips a node whose auth is unset.
      if (item.auth) folder.auth = importAuth(item.auth, warn);
      const script = importNodeScript(item.event);
      if (script) folder.script = script;
      return folder;
    }
    return importRequest(item, warn);
  });
}

// Parse a Postman collection JSON string into our Collection model. Throws on
// malformed JSON or a shape that clearly isn't a Postman collection.
export function importPostman(jsonText: string): PostmanImport {
  let data: PmCollection;
  try {
    data = JSON.parse(jsonText) as PmCollection;
  } catch {
    throw new Error('File is not valid JSON');
  }
  if (!data || !Array.isArray(data.item)) {
    throw new Error('Not a Postman collection (missing "item" array). In Postman, export it as Collection v2.1.');
  }
  const warnings: string[] = [];
  const warn: Warn = (msg) => { if (!warnings.includes(msg)) warnings.push(msg); };
  const collection: Collection = {
    id: uid(),
    name: data.info?.name ?? 'Imported Collection',
    items: importItems(data.item, warn),
  };
  if (data.auth) collection.auth = importAuth(data.auth, warn);
  const script = importNodeScript(data.event);
  if (script) collection.script = script;
  // {{baseUrl}} and friends usually live here, so without them most imported
  // requests have an address that resolves to nothing.
  const variables = importVariables(data.variable);
  if (variables.length) collection.variables = variables;
  return { collection, warnings };
}

// ─── export ─────────────────────────────────────────────────────────────────

const exportKv = (list: KeyValue[]): PmKeyValue[] =>
  list.map((kv) => ({ key: kv.key, value: kv.value, ...(kv.enabled ? {} : { disabled: true }) }));

// The inverse of importFormData: a file row is written as a file field, so it
// comes back as one instead of as an empty text field.
const exportFormData = (list: KeyValue[]): PmKeyValue[] =>
  list.map((kv) => ({
    key: kv.key,
    ...(kv.kind === 'file' ? { type: 'file', src: kv.fileName ?? null } : { type: 'text', value: kv.value }),
    ...(kv.contentType ? { contentType: kv.contentType } : {}),
    ...(kv.enabled ? {} : { disabled: true }),
  }));

// A request's own auth. Postman reads a missing block as "inherit from
// parent", so No Auth has to be written out or it turns into the parent's.
const exportRequestAuth = (auth: Auth): PmAuth | undefined =>
  (auth.type === 'none' ? { type: 'noauth' } : exportAuth(auth));

function exportAuth(auth: Auth): PmAuth | undefined {
  if (auth.type === 'bearer') return { type: 'bearer', bearer: [{ key: 'token', value: auth.token }] };
  if (auth.type === 'basic') {
    return {
      type: 'basic',
      basic: [
        { key: 'username', value: auth.username },
        { key: 'password', value: auth.password },
      ],
    };
  }
  if (auth.type === 'digest') {
    return {
      type: 'digest',
      digest: [
        { key: 'username', value: auth.username },
        { key: 'password', value: auth.password },
      ],
    };
  }
  if (auth.type === 'apikey') {
    return {
      type: 'apikey',
      apikey: [
        { key: 'key', value: auth.apiKey.key },
        { key: 'value', value: auth.apiKey.value },
        { key: 'in', value: auth.apiKey.placement },
      ],
    };
  }
  if (auth.type === 'oauth2') {
    return {
      type: 'oauth2',
      oauth2: [
        { key: 'grant_type', value: auth.oauth2.grantType === 'password' ? 'password_credentials' : 'client_credentials' },
        { key: 'accessTokenUrl', value: auth.oauth2.tokenUrl },
        { key: 'clientId', value: auth.oauth2.clientId },
        { key: 'clientSecret', value: auth.oauth2.clientSecret },
        { key: 'scope', value: auth.oauth2.scope },
        { key: 'username', value: auth.oauth2.username },
        { key: 'password', value: auth.oauth2.password },
      ],
    };
  }
  return undefined;
}

function exportBody(body: RequestBody): PmBody | undefined {
  switch (body.mode) {
    case 'json':
      return { mode: 'raw', raw: body.raw, options: { raw: { language: 'json' } } };
    case 'xml':
      return { mode: 'raw', raw: body.raw, options: { raw: { language: 'xml' } } };
    case 'text':
    case 'sparql':
      return { mode: 'raw', raw: body.raw };
    case 'urlencoded':
      return { mode: 'urlencoded', urlencoded: exportKv(body.form) };
    case 'multipart':
      return { mode: 'formdata', formdata: exportFormData(body.form) };
    case 'file':
      return { mode: 'file', file: { src: body.fileName ?? null } };
    case 'graphql':
      return { mode: 'graphql', graphql: { query: body.graphql?.query ?? '', variables: body.graphql?.variables ?? '' } };
    default:
      return undefined;
  }
}

function exportEvents(pre = '', ...post: string[]): PmEvent[] | undefined {
  const events: PmEvent[] = [];
  if (pre.trim()) events.push({ listen: 'prerequest', script: { exec: pre.split('\n') } });
  const testText = post.filter((s) => s.trim()).join('\n\n');
  if (testText) events.push({ listen: 'test', script: { exec: testText.split('\n') } });
  return events.length ? events : undefined;
}

function exportSettings({ followRedirects, maxRedirects }: RequestSettings): PmItem['protocolProfileBehavior'] {
  const standard = newSettings();
  const out = {
    ...(followRedirects === false ? { followRedirects } : {}),
    ...(maxRedirects !== standard.maxRedirects ? { maxRedirects } : {}),
  };
  return Object.keys(out).length ? out : undefined;
}

function exportRequest(req: ApiRequest): PmItem {
  const out: PmItem = {
    name: req.name,
    event: exportEvents(req.script.req, req.script.res, req.tests),
    protocolProfileBehavior: exportSettings(req.settings),
    request: {
      method: req.method,
      header: exportKv(req.headers),
      url: {
        raw: req.url,
        query: req.params.length ? exportKv(req.params) : undefined,
        variable: req.pathParams.length ? exportKv(req.pathParams) : undefined,
      },
      body: exportBody(req.body),
      auth: exportRequestAuth(req.auth),
    },
  };
  return out;
}

function exportItems(items: TreeItem[]): PmItem[] {
  return items.map((item) =>
    item.type === 'folder'
      ? {
        name: item.name,
        item: exportItems(item.items),
        auth: exportAuth(item.auth ?? newAuth()),
        event: exportEvents(item.script?.req, item.script?.res ?? ''),
      }
      : exportRequest(item),
  );
}

// Serialize our Collection back to a Postman v2.1 collection object.
export function exportPostman(collection: Collection): unknown {
  return {
    info: {
      name: collection.name,
      schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
    },
    // Folder/collection auth (inherited by requests) maps to Postman's
    // `auth` block on the folder/collection item, so it survives a round
    // trip.
    auth: exportAuth(collection.auth ?? newAuth()),
    item: exportItems(collection.items),
    event: exportEvents(collection.script?.req, collection.script?.res ?? ''),
    variable: collection.variables?.length ? exportKv(collection.variables) : undefined,
  };
}
