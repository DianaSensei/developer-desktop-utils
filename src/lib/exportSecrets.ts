// Keeps credentials out of exported settings files (configTransfer.ts).
//
// Most secrets live in the vault and never reach the settings store. The API
// Client is the exception: a token or password typed straight into a request
// is part of the request, and cookies and responses are kept as the server
// sent them. An exported file gets copied and mailed around, so those are
// left out of it. A `{{variable}}` is a name, not a secret, and stays.

/** Saved data that is not exported at all, per tool. */
const NOT_EXPORTED: Record<string, ReadonlySet<string>> = {
  'api-client': new Set(['apiclient:cookies', 'apiclient:history']),
};

const COLLECTIONS_KEY = 'apiclient:collections';

const SECRET_HEADERS = new Set([
  'authorization', 'proxy-authorization', 'cookie', 'x-api-key', 'api-key', 'apikey', 'x-auth-token', 'x-access-token',
]);
/** Fields of a request's `auth` block (apiclient/types.ts) that hold a credential. */
const SECRET_AUTH_FIELDS = new Set(['token', 'password', 'clientSecret', 'value']);

/** Import must not treat these keys as "missing from the file": they never are in one. */
export function isExported(toolId: string, key: string): boolean {
  return !NOT_EXPORTED[toolId]?.has(key);
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v);

const blank = (value: unknown) => (typeof value === 'string' && !value.includes('{{') ? '' : value);

function withoutAuthSecrets(auth: unknown): unknown {
  if (!isObject(auth)) return auth;
  return Object.fromEntries(Object.entries(auth).map(([k, v]) => [
    k,
    isObject(v) ? withoutAuthSecrets(v) : SECRET_AUTH_FIELDS.has(k) ? blank(v) : v,
  ]));
}

/** Rows of a key/value table: credential headers and values marked secret. */
function withoutRowSecrets(row: unknown, isHeader: boolean): unknown {
  if (!isObject(row)) return row;
  const secret = row.secret === true
    || (isHeader && typeof row.key === 'string' && SECRET_HEADERS.has(row.key.trim().toLowerCase()));
  return secret ? { ...row, value: blank(row.value) } : row;
}

function clean(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(clean);
  if (!isObject(node)) return node;
  return Object.fromEntries(Object.entries(node).map(([k, v]) => {
    if (k === 'auth') return [k, withoutAuthSecrets(v)];
    if ((k === 'headers' || k === 'variables') && Array.isArray(v)) {
      return [k, v.map((row) => withoutRowSecrets(row, k === 'headers'))];
    }
    return [k, clean(v)];
  }));
}

/** One tool's saved values as they may be written to a file. */
export function withoutSecrets(toolId: string, data: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(data)) {
    if (!isExported(toolId, key)) continue;
    if (toolId !== 'api-client' || key !== COLLECTIONS_KEY) {
      out[key] = value;
      continue;
    }
    try {
      out[key] = JSON.stringify(clean(JSON.parse(value)));
    } catch {
      // Not readable, so not checkable: leave it out.
    }
  }
  return out;
}
