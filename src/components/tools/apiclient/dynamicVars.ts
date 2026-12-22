// Postman's dynamic variables: {{$guid}}, {{$timestamp}}, {{$randomInt}}, …
//
// Each occurrence gets its own freshly generated value, so two
// {{$randomUUID}} in one body differ. A request is expanded once, before it is
// built (see `expandRequest`), so the URL, the body, a digest retry and the
// Console's copy of the command all carry the same values.
//
// Only the commonly used names are covered. An unknown `$name` stays as
// written, like any other variable with no value.

import { type ApiRequest, type Auth, type KeyValue, type VarMap, uid } from './types';

// `crypto`, not Math.random: these end up as ids and test data, and a scanner
// flags Math.random wherever it appears in this tool (see types.ts `uid`).
function randomBelow(max: number): number {
  const buf = new Uint32Array(1);
  globalThis.crypto.getRandomValues(buf);
  return buf[0] % max;
}
const pick = <T,>(list: readonly T[]): T => list[randomBelow(list.length)];

const FIRST = ['Anna', 'Ben', 'Chloe', 'David', 'Emma', 'Felix', 'Grace', 'Henry', 'Iris', 'Jack', 'Lan', 'Minh'] as const;
const LAST = ['Adams', 'Brown', 'Clark', 'Davis', 'Evans', 'Foster', 'Green', 'Hughes', 'Le', 'Nguyen', 'Tran', 'Walker'] as const;
const ALNUM = 'abcdefghijklmnopqrstuvwxyz0123456789';

const uuid = (): string => globalThis.crypto.randomUUID?.() ?? uid();

const GENERATORS: Record<string, { about: string; make: () => string }> = {
  $guid: { about: 'New UUID v4 for each use', make: uuid },
  $randomUUID: { about: 'New UUID v4 for each use', make: uuid },
  $timestamp: { about: 'Current Unix time in seconds', make: () => String(Math.floor(Date.now() / 1000)) },
  $isoTimestamp: { about: 'Current time in ISO 8601, UTC', make: () => new Date().toISOString() },
  $randomInt: { about: 'Random integer from 0 to 1000', make: () => String(randomBelow(1001)) },
  $randomBoolean: { about: 'true or false', make: () => String(randomBelow(2) === 1) },
  $randomAlphaNumeric: { about: 'One random letter or digit', make: () => pick([...ALNUM]) },
  $randomFirstName: { about: 'Random first name', make: () => pick(FIRST) },
  $randomLastName: { about: 'Random last name', make: () => pick(LAST) },
  $randomFullName: { about: 'Random first and last name', make: () => `${pick(FIRST)} ${pick(LAST)}` },
  $randomUserName: { about: 'Random user name', make: () => `${pick(FIRST)}.${pick(LAST)}${randomBelow(100)}`.toLowerCase() },
  // example.com is reserved (RFC 2606): a test run can never mail a real person.
  $randomEmail: { about: 'Random address at example.com', make: () => `${pick(FIRST)}.${pick(LAST)}${randomBelow(1000)}@example.com`.toLowerCase() },
  $randomExampleEmail: { about: 'Random address at example.com', make: () => `${pick(FIRST)}.${pick(LAST)}${randomBelow(1000)}@example.com`.toLowerCase() },
};

/** Name → what it generates, for highlighting, autocomplete and hover. */
export const DYNAMIC_VAR_HINTS: VarMap = Object.fromEntries(
  Object.entries(GENERATORS).map(([name, g]) => [name, g.about]),
);

const TOKEN = /\{\{\s*(\$\w+)\s*\}\}/g;

export function expandDynamicVars(text: string): string {
  if (!text?.includes('{{')) return text;
  return text.replace(TOKEN, (whole, name: string) =>
    (Object.hasOwn(GENERATORS, name) ? GENERATORS[name].make() : whole));
}

export const expandRows = (rows: KeyValue[]): KeyValue[] =>
  (rows ?? []).map((r) => ({ ...r, key: expandDynamicVars(r.key), value: expandDynamicVars(r.value) }));

function expandAuth(auth: Auth): Auth {
  return {
    ...auth,
    token: expandDynamicVars(auth.token),
    username: expandDynamicVars(auth.username),
    password: expandDynamicVars(auth.password),
    apiKey: { ...auth.apiKey, key: expandDynamicVars(auth.apiKey.key), value: expandDynamicVars(auth.apiKey.value) },
  };
}

/** A copy of `req` with every dynamic variable replaced by a value. */
export function expandRequest(req: ApiRequest): ApiRequest {
  const { body } = req;
  return {
    ...req,
    url: expandDynamicVars(req.url),
    params: expandRows(req.params),
    pathParams: expandRows(req.pathParams),
    headers: expandRows(req.headers),
    auth: expandAuth(req.auth),
    body: {
      ...body,
      raw: expandDynamicVars(body.raw),
      form: expandRows(body.form),
      ...(body.graphql
        ? { graphql: { query: expandDynamicVars(body.graphql.query), variables: expandDynamicVars(body.graphql.variables) } }
        : {}),
    },
  };
}
