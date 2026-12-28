// Credentials in what MCP clients read. An answer to a client ends up in a
// model's context and in the client's own logs, so a stored password, token
// or secret variable is answered as a mask. A client that edits something and
// sends the mask back keeps the stored value: `keep…` puts it back in place.
//
// A `{{variable}}` is a name, not a secret, and is always shown.

import { REDACTED_PLACEHOLDER as MASK } from './redact';
import type { ApiRequest, Auth, KeyValue, TreeItem } from './types';

const SECRET_HEADERS = new Set([
  'authorization', 'proxy-authorization', 'cookie', 'x-api-key', 'api-key', 'apikey', 'x-auth-token', 'x-access-token',
]);

const mask = (value: string) => (value === '' || value.includes('{{') ? value : MASK);
const keep = (value: string, stored: string | undefined) => (value === MASK ? stored ?? '' : value);

function mapAuth(auth: Auth, change: (value: string, field: (a: Auth) => string) => string): Auth {
  return {
    ...auth,
    token: change(auth.token, (a) => a.token),
    password: change(auth.password, (a) => a.password),
    apiKey: { ...auth.apiKey, value: change(auth.apiKey.value, (a) => a.apiKey.value) },
    oauth2: {
      ...auth.oauth2,
      clientSecret: change(auth.oauth2.clientSecret, (a) => a.oauth2.clientSecret),
      password: change(auth.oauth2.password, (a) => a.oauth2.password),
    },
  };
}

export const maskAuth = (auth: Auth): Auth => mapAuth(auth, mask);
export const keepAuth = (auth: Auth, stored: Auth | undefined): Auth =>
  mapAuth(auth, (value, field) => keep(value, stored && field(stored)));

/** Rows marked secret, and headers that carry a credential. */
export function maskRows(rows: KeyValue[]): KeyValue[] {
  return rows.map((r) => (r.secret || SECRET_HEADERS.has(r.key.trim().toLowerCase()) ? { ...r, value: mask(r.value) } : r));
}

/**
 * By row id, or by name for a client that made the rows anew. A row that was
 * secret stays secret unless the client says otherwise, and it can only say so
 * with a new value: taking the mark off a kept value would show it.
 */
export function keepRows(rows: KeyValue[], stored: KeyValue[]): KeyValue[] {
  return rows.map((r) => {
    const old = stored.find((s) => s.id === r.id && s.key === r.key) ?? stored.find((s) => s.key === r.key);
    const kept = r.value === MASK;
    if (old?.secret && kept && r.secret === false) {
      throw new Error(`"${r.key}" is a secret, so its stored value cannot be shown. Pass a new value to make it a plain variable, or ask the user to change it in DevTool. Nothing was changed.`);
    }
    const secret = r.secret ?? old?.secret;
    return { ...r, value: kept ? old?.value ?? '' : r.value, ...(secret === undefined ? {} : { secret }) };
  });
}

export function maskRequest(request: ApiRequest): ApiRequest {
  return { ...request, auth: maskAuth(request.auth), headers: maskRows(request.headers) };
}

/** A collection's or folder's own auth, headers and variables. */
export function maskNode<T extends { auth?: Auth; headers?: KeyValue[]; variables?: KeyValue[]; items?: TreeItem[] }>(node: T): T {
  return {
    ...node,
    ...(node.auth ? { auth: maskAuth(node.auth) } : {}),
    ...(node.headers ? { headers: maskRows(node.headers) } : {}),
    ...(node.variables ? { variables: maskRows(node.variables) } : {}),
  };
}
