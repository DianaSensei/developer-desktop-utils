// Pipeline step execution — pure, async, no React.
//
// Every step reuses the code its dedicated tab runs: codecs, hashes and
// ciphers come from encodeCore.ts / lib/aesGcm.ts, JWT and JWS from
// jwt/jwtCrypto.ts. A pipeline is therefore never a second implementation
// that can drift from what the tabs produce.

import CryptoJS from 'crypto-js';
import { CompactSign, compactVerify, base64url } from 'jose';
import {
  CODECS, HMAC_ALGORITHMS, ALGORITHMS, ENCRYPT_ALGOS,
  base64Decode, computeHash, computeHmac, doEncrypt, doDecrypt,
  type AlgoId, type CryptoJsAlgo, type EncryptAlgo,
} from './encodeCore';
import { decryptAesGcm, encryptAesGcm } from '@/lib/aesGcm';
import { ExactNumber, parseExact, reformatJson, stringifyExact } from '@/lib/exactJson';
import {
  JWT_ALGORITHMS, decodeSecret, normalizeToken, resolveKey, signToken, verifyToken,
  type JwtAlgorithm, type SecretEncoding,
} from './jwt/jwtCrypto';

// ─── Types ─────────────────────────────────────────────────────────────────────

/**
 * One row in the field table.
 * 'json'   → key from JSON object, value auto-read from parsed JSON
 * 'custom' → key + value both user-defined; can sit anywhere in the list
 */
export interface FieldConfig {
  id: string;
  type: 'json' | 'custom';
  key: string;
  customValue?: string;
  enabled: boolean;
}

export type StepOp =
  // Input
  | 'text-sunk' | 'json-input'
  // Encode
  | 'encode' | 'decode'
  // Sign / Hash / Encrypt
  | 'hash' | 'hmac' | 'encrypt' | 'decrypt'
  // JWT / JWS
  | 'jwt-decode' | 'jwt-sign' | 'jwt-verify' | 'jws-sign' | 'jws-verify'
  // Extract
  | 'json-path' | 'regex-extract' | 'split-pick' | 'compose'
  // Transform
  | 'uppercase' | 'lowercase' | 'trim' | 'prepend' | 'append' | 'replace'
  // JSON
  | 'json-format' | 'json-minify' | 'json-stringify' | 'json-parse-string' | 'json-sort-keys'
  | 'json-to-yaml' | 'yaml-to-json';

/** How JSON output is written: 2 spaces, 4 spaces, tabs, or one line. */
export type JsonIndent = 'pretty' | 'pretty4' | 'tab' | 'minify';

/** Where one part of a Compose step reads its value from. */
export type ComposeSource = 'json-path' | 'regex' | 'text' | 'step';

/**
 * One part of a Compose step: a value read from the step's input (or written
 * out, or taken from an earlier step), put through its own small chain of
 * transforms, then written as `label=value` (or just the value).
 */
export interface ComposePart {
  id: string;
  enabled: boolean;
  source: ComposeSource;
  /** json-path: the path · regex: the pattern (group 1 when it has one) · text: the literal · step: an earlier step's id. */
  value: string;
  /** Written before the value as `label=` in key=value format; empty = the value alone. */
  label: string;
  /** Transforms for this part only, in order. Limited to PART_OPS. */
  steps?: PipelineStep[];
}

export type X5cTrust = 'apple' | 'custom' | 'none';
export type DigestFormat = 'hex' | 'base64' | 'base64url';
export type JwtPart = 'payload' | 'header' | 'signature' | 'all';

export interface PipelineStep {
  id: string;
  op: StepOp;
  // Text input step
  textValue?: string;
  // JSON input step
  jsonText?: string;
  jsonFields?: FieldConfig[];
  jsonSeparator?: string;
  jsonSort?: 'none' | 'asc' | 'desc';
  jsonFormat?: 'key=value' | 'value';
  // Hash / HMAC
  algorithm?: string;
  /** Secret, passphrase or PEM/JWK. Never persisted in the steps: the tab keeps it in the vault. */
  key?: string;
  /** How an HMAC key (HMAC step, HS* JWT/JWS) is written down. */
  keyEncoding?: SecretEncoding;
  upperHex?: boolean;
  digest?: DigestFormat;
  // Encode / Decode
  codec?: string;
  // Encrypt / Decrypt
  cipher?: EncryptAlgo;
  // JWT / JWS
  jwtAlg?: JwtAlgorithm;
  /** Extra protected-header fields as JSON (kid, typ, cty…). */
  jwtHeader?: string;
  jwtIssuedAt?: boolean;
  jwtExpiresIn?: string;
  jwtPart?: JwtPart;
  /** jws-sign: output `header..signature`. */
  jwsDetached?: boolean;
  /** jws-verify: payload of a detached JWS. */
  detachedPayload?: string;
  /** jwt-verify / jws-verify: the pasted key, or the leaf certificate in the token's own `x5c` header. */
  keySource?: 'key' | 'x5c';
  /** With `x5c`: which root the chain must end at. Default 'apple'; 'none' checks the leaf signature only. */
  x5cTrust?: X5cTrust;
  /** With x5cTrust 'custom': the trusted root certificate (PEM). Public, so it is kept in the step. */
  trustRoot?: string;
  // Extract
  path?: string;
  pattern?: string;
  regexFlags?: string;
  /** Capture group; empty = group 1 when the pattern has one, else the whole match. */
  group?: string;
  matchAll?: boolean;
  splitSep?: string;
  splitIndex?: string;
  /** Compose: the parts, joined with `jsonSeparator`, sorted by `jsonSort`, written as `jsonFormat`. */
  composeParts?: ComposePart[];
  // Prepend / Append
  text?: string;
  // Replace
  find?: string;
  replacement?: string;
  regex?: boolean;
  // JSON format / sort keys / YAML → JSON
  jsonIndent?: JsonIndent;
  // JSON → string
  /** Minify the input first when it is valid JSON (default true). */
  stringifyMinify?: boolean;
  /** Keep the surrounding quotes (default true); off = escaped content only. */
  stringifyQuotes?: boolean;
  // String → JSON
  /** Pretty-print the unescaped text when it is JSON (default true). */
  unescapePretty?: boolean;
}

export interface StepResult { output: string; error?: string; }

/** Steps whose `key` is a credential, kept in the vault by step id. */
export const SECRET_OPS: ReadonlySet<StepOp> = new Set<StepOp>([
  'hmac', 'encrypt', 'decrypt', 'jwt-sign', 'jwt-verify', 'jws-sign', 'jws-verify',
]);

/** Steps that make their own value instead of transforming the previous one. */
const SOURCE_OPS: ReadonlySet<StepOp> = new Set<StepOp>(['text-sunk', 'json-input', 'prepend', 'append', 'compose']);

/**
 * What a Compose part may run on its own value: pure, keyless transforms.
 * No credential steps — their keys live in the vault by top-level step id —
 * and no input or nested Compose steps.
 */
export const PART_OPS: readonly StepOp[] = [
  'trim', 'uppercase', 'lowercase', 'prepend', 'append', 'replace',
  'encode', 'decode', 'hash', 'json-path', 'regex-extract', 'split-pick',
  'json-format', 'json-minify', 'json-stringify', 'json-parse-string', 'json-sort-keys',
];
const PART_OP_SET: ReadonlySet<StepOp> = new Set(PART_OPS);

/** Outputs of the steps that already ran, by step id — what a Compose part with source `step` reads. */
export interface RunContext {
  outputs?: Readonly<Record<string, string>>;
}

// ─── Codecs ────────────────────────────────────────────────────────────────────

export interface PipelineCodec { id: string; label: string; encode: (s: string) => string; decode: (s: string) => string; }

const enc = new TextEncoder(), dec = new TextDecoder();

function base64urlEncode(input: string) {
  return base64url.encode(enc.encode(input));
}

// Compact hex (no spaces) is what signatures and APIs exchange; the Encode
// tab's spaced hex stays available as "Hex (spaced)".
function hexEncode(input: string) {
  return Array.from(enc.encode(input), (b) => b.toString(16).padStart(2, '0')).join('');
}
function hexDecode(input: string) {
  const clean = input.replace(/\s+/g, '').replace(/^0x/i, '');
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) {
    throw new Error('Not valid hex — expected an even number of 0-9 a-f characters.');
  }
  return dec.decode(Uint8Array.from(clean.match(/../g) ?? [], (t) => Number.parseInt(t, 16)));
}

const byId = (id: string) => CODECS.find((c) => c.id === id)!;

/** Pipeline codecs: the Encode tab's, plus base64url and compact hex. Ids of earlier versions are kept. */
export const PIPELINE_CODECS: PipelineCodec[] = [
  byId('base64'),
  { id: 'base64url', label: 'Base64 URL', encode: base64urlEncode, decode: base64Decode },
  byId('url'),
  { id: 'hex', label: 'Hex', encode: hexEncode, decode: hexDecode },
  { ...byId('hex'), id: 'hex-spaced', label: 'Hex (spaced)' },
  ...CODECS.filter((c) => !['base64', 'url', 'hex'].includes(c.id)),
];

// ─── Algorithm lists ───────────────────────────────────────────────────────────

export { ALGORITHMS as HASH_ALGORITHMS, HMAC_ALGORITHMS, ENCRYPT_ALGOS, JWT_ALGORITHMS };

/** JWS signs arbitrary bytes, so `none` (an unsigned JWT) has no place there. */
export const JWS_ALGORITHMS = JWT_ALGORITHMS.filter((a) => a.alg !== 'none');

// ─── JSON helpers ──────────────────────────────────────────────────────────────

export function compareCodeUnits(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/**
 * Recursively flatten any JSON value into a flat string map.
 * Objects use dot notation (user.name), arrays use bracket notation (items[0]).
 */
export function flattenJson(value: unknown, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  if (value === null || value === undefined) {
    if (prefix) out[prefix] = '';
  } else if (typeof value !== 'object' || value instanceof ExactNumber) {
    if (prefix) out[prefix] = String(value);
  } else if (Array.isArray(value)) {
    if (value.length === 0 && prefix) { out[prefix] = '[]'; }
    else value.forEach((item, i) => Object.assign(out, flattenJson(item, prefix ? `${prefix}[${i}]` : `[${i}]`)));
  } else {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj);
    if (keys.length === 0 && prefix) { out[prefix] = '{}'; }
    else keys.forEach((k) => Object.assign(out, flattenJson(obj[k], prefix ? `${prefix}.${k}` : k)));
  }
  return out;
}

function jsonOr<T>(what: string, read: () => T): T {
  try { return read(); }
  catch (e) { throw new Error(`${what} is not valid JSON: ${(e as Error).message}`); }
}

const parseJson = (text: string, what: string): unknown => jsonOr(what, () => JSON.parse(text));

/** The step input as a tree. A pipeline signs and hashes what it is given, so
 *  numbers a double would change (long ids, `10000.00`) stay as written. */
const parseInputJson = (text: string): unknown => jsonOr('Input', () => parseExact(text));

/** The fields of a JSON text, as the JSON input step lists them. */
export const flattenJsonText = (text: string): Record<string, string> => flattenJson(parseExact(text));

const INDENT_UNIT: Record<JsonIndent, string> = { minify: '', tab: '\t', pretty4: '    ', pretty: '  ' };

/** JSON text in the chosen layout. */
export function formatJson(value: unknown, indent: JsonIndent): string {
  return stringifyExact(value, INDENT_UNIT[indent]);
}

/** Object keys sorted at every depth (arrays keep their order). */
export function sortKeysDeep(value: unknown, order: 'asc' | 'desc' = 'asc'): unknown {
  if (Array.isArray(value)) return value.map((v) => sortKeysDeep(v, order));
  if (value === null || typeof value !== 'object' || value instanceof ExactNumber) return value;
  const keys = Object.keys(value).sort(compareCodeUnits);
  if (order === 'desc') keys.reverse();
  const out: Record<string, unknown> = {};
  for (const k of keys) out[k] = sortKeysDeep((value as Record<string, unknown>)[k], order);
  return out;
}

/** Input as a JSON string literal — `{"a":1}` → `"{\"a\":1}"` — for pasting
 *  JSON into a string field, an env var or source code. Valid JSON is
 *  minified first unless told not to; `quotes: false` drops the outer quotes. */
export function jsonStringLiteral(input: string, opts: { minify: boolean; quotes: boolean }): string {
  let text = input;
  if (opts.minify) {
    try { text = reformatJson(input, ''); } catch { /* not JSON: escape as is */ }
  }
  const literal = JSON.stringify(text);
  return opts.quotes ? literal : literal.slice(1, -1);
}

/** The reverse: a JSON string literal, with or without its quotes, back to
 *  text — pretty-printed when that text is itself JSON (unless turned off). */
export function parseJsonStringLiteral(input: string, pretty: boolean): string {
  const t = input.trim();
  let text: unknown;
  try {
    text = JSON.parse(t.startsWith('"') ? t : `"${t}"`);
  } catch (e) {
    throw new Error(`Input is not a JSON string: ${(e as Error).message}`);
  }
  if (typeof text !== 'string') throw new Error('Input is not a JSON string');
  if (!pretty) return text;
  try { return reformatJson(text, '  '); } catch { return text; }
}

/** js-yaml writes only what a double holds, so exact numbers go through it as
 *  plain words that appear nowhere in the input, then get their digits back. */
function holdExactNumbers(root: unknown, input: string): { value: unknown; restore: (yaml: string) => string } {
  let mark = 'exactnum';
  while (input.includes(mark)) mark += 'x';
  const held: string[] = [];
  const hold = (v: unknown): unknown => {
    if (v instanceof ExactNumber) return `${mark}_${held.push(v.text) - 1}_`;
    if (Array.isArray(v)) return v.map(hold);
    if (v === null || typeof v !== 'object') return v;
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, hold(x)]));
  };
  return {
    value: hold(root),
    restore: (yaml) => yaml.replace(new RegExp(`${mark}_(\\d+)_`, 'g'), (_m, i: string) => held[Number(i)]),
  };
}

/** A value as the next step should see it: strings raw, everything else as JSON. */
function stringify(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === undefined) return '';
  return typeof value === 'object' && value !== null ? stringifyExact(value, '  ') : String(value);
}

/**
 * Reads `data.items[0].id`, `$.data["a.b"]`, `items[-1]` — the same dot /
 * bracket notation the JSON Input step shows for its fields.
 */
export function readJsonPath(root: unknown, path: string): unknown {
  const p = path.trim().replace(/^\$\.?/, '');
  if (!p) return root;
  const tokens: (string | number)[] = [];
  const re = /\[\s*(-?\d+)\s*\]|\[\s*(["'])(.*?)\2\s*\]|([^.[\]]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(p)) !== null) {
    if (m[1] !== undefined) tokens.push(Number(m[1]));
    else if (m[3] !== undefined) tokens.push(m[3]);
    else tokens.push(m[4]);
  }
  let cur: unknown = root;
  for (const t of tokens) {
    if (Array.isArray(cur) && typeof t === 'number') {
      const idx = t < 0 ? cur.length + t : t;
      if (idx < 0 || idx >= cur.length) throw new Error(`Path not found: index ${t} is out of range (length ${cur.length}).`);
      cur = cur[idx];
    } else if (cur !== null && typeof cur === 'object' && !(cur instanceof ExactNumber) && String(t) in (cur as object)) {
      cur = (cur as Record<string, unknown>)[String(t)];
    } else {
      throw new Error(`Path not found: no "${t}" in ${Array.isArray(cur) ? 'array' : cur === null ? 'null' : typeof cur}.`);
    }
  }
  return cur;
}

/** `\n`, `\t` typed into a one-line box mean newline / tab. */
function unescapeSep(sep: string) {
  return sep.replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/\\r/g, '\r');
}

// ─── Digest formatting ─────────────────────────────────────────────────────────

function formatDigest(hex: string, step: PipelineStep): string {
  const format = step.digest ?? 'hex';
  if (format === 'hex') return step.upperHex ? hex.toUpperCase() : hex;
  const b64 = CryptoJS.enc.Hex.parse(hex).toString(CryptoJS.enc.Base64);
  return format === 'base64' ? b64 : b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/={1,2}$/, '');
}

// ─── JWT / JWS helpers ─────────────────────────────────────────────────────────

function parseHeader(text: string | undefined): Record<string, unknown> | undefined {
  if (!text?.trim()) return undefined;
  const parsed = parseJson(text, 'Header');
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Header must be a JSON object.');
  return parsed as Record<string, unknown>;
}

function decodeSegment(segment: string, name: string): string {
  try { return dec.decode(base64url.decode(segment)); }
  catch { throw new Error(`The ${name} part is not valid base64url.`); }
}

/** Decodes a JWT or any compact JWS (payload need not be JSON). Never verifies. */
export function decodeCompact(token: string, part: JwtPart): string {
  const t = normalizeToken(token);
  const parts = t.split('.');
  if (parts.length === 5) throw new Error('This is an encrypted token (JWE, 5 parts); only signed tokens (3 parts) can be decoded.');
  if (parts.length !== 3) throw new Error(`A JWT/JWS has 3 parts separated by dots; this has ${parts.length}.`);
  const header = jsonOr('Header', () => parseExact(decodeSegment(parts[0], 'header')));
  const payloadText = decodeSegment(parts[1], 'payload');
  let payload: unknown = payloadText;
  try { payload = parseExact(payloadText); } catch { /* a JWS payload may be any bytes */ }
  switch (part) {
    case 'header':    return stringifyExact(header, '  ');
    case 'payload':   return stringify(payload);
    case 'signature': return parts[2];
    case 'all':       return stringifyExact({ header, payload, signature: parts[2] }, '  ');
  }
}

function keyInput(step: PipelineStep) {
  return { material: step.key ?? '', encoding: step.keyEncoding ?? 'utf8' };
}

function tokenHeader(token: string): Record<string, unknown> {
  const [h] = normalizeToken(token).split('.');
  return parseJson(decodeSegment(h ?? '', 'header'), 'Header') as Record<string, unknown>;
}

/** The leaf certificate of a token's `x5c` header, as PEM. */
export function x5cLeafPem(token: string): string {
  const x5c = tokenHeader(token).x5c;
  const leaf = Array.isArray(x5c) ? x5c[0] : undefined;
  if (typeof leaf !== 'string' || !leaf) throw new Error('The token header has no x5c certificate chain to verify with.');
  const body = leaf.replace(/\s+/g, '').match(/.{1,64}/g)!.join('\n');
  return `-----BEGIN CERTIFICATE-----\n${body}\n-----END CERTIFICATE-----`;
}

/**
 * When the chain is checked: Apple payloads carry `signedDate` (ms), and
 * Apple's own library validates certificates at that time, so a transaction
 * signed last year still verifies after its leaf certificate expired. The
 * claim is read before the signature is checked, but the signature check
 * that follows still has to pass with the chained key.
 */
function effectiveDate(token: string): Date {
  try {
    const payload = JSON.parse(decodeSegment(normalizeToken(token).split('.')[1] ?? '', 'payload')) as { signedDate?: unknown };
    if (typeof payload.signedDate === 'number' && Number.isFinite(payload.signedDate)) return new Date(payload.signedDate);
  } catch { /* not JSON: use now */ }
  return new Date();
}

/**
 * Key for a verify step. With `x5c`, the leaf certificate of the token —
 * after checking that the chain ends at the trusted root, unless the step
 * says not to (then it proves only that SOME key signed the token: anyone can
 * put a certificate in x5c).
 */
async function verifyKeyInput(step: PipelineStep, token: string) {
  if (step.keySource !== 'x5c') return keyInput(step);
  const leaf = x5cLeafPem(token);
  const trust = step.x5cTrust ?? 'apple';
  if (trust !== 'none') {
    const { verifyX5cChain, APPLE_ROOT_CA_G3 } = await import('./jwt/x5cChain');
    if (trust === 'custom' && !step.trustRoot?.trim()) throw new Error('Paste the trusted root certificate (PEM) to check the chain against.');
    await verifyX5cChain(tokenHeader(token).x5c, {
      roots: trust === 'apple' ? [APPLE_ROOT_CA_G3] : [step.trustRoot!],
      apple: trust === 'apple',
      at: effectiveDate(token),
    });
  }
  return { material: leaf };
}

async function jwsSign(step: PipelineStep, input: string): Promise<string> {
  const alg = step.jwtAlg ?? 'HS256';
  if (alg === 'none') throw new Error('JWS needs a signing algorithm; "none" exists only for unsigned JWTs.');
  const key = await resolveKey(keyInput(step), alg, 'sign');
  // `alg` last, as in signToken: the header box can't contradict the key.
  const jws = await new CompactSign(enc.encode(input))
    .setProtectedHeader({ ...parseHeader(step.jwtHeader), alg })
    .sign(key as never);
  if (!step.jwsDetached) return jws;
  const [h, , s] = jws.split('.');
  return `${h}..${s}`;
}

async function jwsVerify(step: PipelineStep, input: string): Promise<string> {
  const alg = step.jwtAlg ?? 'HS256';
  if (alg === 'none') throw new Error('An unsigned token has nothing to verify.');
  let token = normalizeToken(input);
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error(`A JWS has 3 parts separated by dots; this has ${parts.length}.`);
  if (!parts[1]) {
    // Detached payload (`header..signature`), as Open Banking-style APIs send it.
    if (!step.detachedPayload) throw new Error('This JWS has a detached payload — enter it to verify.');
    token = `${parts[0]}.${base64urlEncode(step.detachedPayload)}.${parts[2]}`;
  }
  const header = parseJson(decodeSegment(parts[0], 'header'), 'Header') as { alg?: unknown };
  // Reported, never obeyed — see the algorithm-confusion note in jwtCrypto.ts.
  if (typeof header.alg === 'string' && header.alg !== alg) {
    throw new Error(`Token header says alg "${header.alg}" but this step verifies as ${alg}.`);
  }
  const key = await resolveKey(await verifyKeyInput(step, token), alg, 'verify');
  try {
    const { payload } = await compactVerify(token, key as never, { algorithms: [alg] });
    return dec.decode(payload);
  } catch (e) {
    if ((e as { code?: string }).code === 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED') {
      throw new Error('Signature does not match — wrong key, or the payload was altered.');
    }
    throw e;
  }
}

// ─── Step execution ────────────────────────────────────────────────────────────

/** Error produced by the pipeline itself; translated for display. */
export const KEY_REQUIRED = '\u0000secretKeyRequired';
export const STEP_FAILED = '\u0000stepFailed';

function hmacKey(step: PipelineStep): string | CryptoJS.lib.WordArray {
  const encoding = step.keyEncoding ?? 'utf8';
  if (encoding === 'utf8') return step.key ?? '';
  const bytes = decodeSecret(step.key ?? '', encoding);
  return CryptoJS.enc.Hex.parse(Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(''));
}

/** How a part is named in an error when it has no label. */
function partName(part: ComposePart, index: number): string {
  if (part.label) return part.label;
  if (part.source === 'text') return `part ${index + 1}`;
  return part.value ? `${part.source} ${part.value}` : `part ${index + 1}`;
}

async function partValue(part: ComposePart, input: string, json: () => unknown, ctx: RunContext): Promise<string> {
  switch (part.source) {
    case 'text':
      return part.value;
    case 'step': {
      const out = ctx.outputs?.[part.value];
      if (out === undefined) throw new Error('The step it reads is gone or comes after this one.');
      return out;
    }
    case 'json-path':
      // An empty input yields an empty part, as an empty input yields an
      // empty step: a half-built pipeline shows dashes, not errors.
      return input ? stringify(readJsonPath(json(), part.value)) : '';
    case 'regex':
      return input ? run({ id: part.id, op: 'regex-extract', pattern: part.value }, input, ctx) : '';
  }
}

/**
 * Builds one string out of several values: each enabled part is read, run
 * through its own transforms, written as `label=value` (or the value alone)
 * and joined — e.g. the string a payment gateway signs, before an HMAC step.
 */
async function compose(step: PipelineStep, input: string, ctx: RunContext): Promise<string> {
  let parsed: { value: unknown } | undefined;
  const json = () => (parsed ??= { value: parseInputJson(input) }).value;

  let parts = (step.composeParts ?? []).filter((p) => p.enabled);
  // Byte order, as in the JSON Input step: what gateways sign by.
  const sort = step.jsonSort ?? 'none';
  if (sort === 'asc')  parts = [...parts].sort((a, b) => compareCodeUnits(a.label, b.label));
  if (sort === 'desc') parts = [...parts].sort((a, b) => compareCodeUnits(b.label, a.label));
  const keyValue = (step.jsonFormat ?? 'key=value') === 'key=value';

  const out: string[] = [];
  for (const [i, part] of parts.entries()) {
    let value: string;
    try {
      value = await partValue(part, input, json, ctx);
      for (const sub of part.steps ?? []) {
        if (!PART_OP_SET.has(sub.op)) throw new Error(`"${sub.op}" can't run inside a Compose part.`);
        if (!value && !SOURCE_OPS.has(sub.op)) continue;
        value = await run(sub, value, ctx);
      }
    } catch (e) {
      throw new Error(`${partName(part, i)}: ${e instanceof Error ? e.message : String(e)}`);
    }
    out.push(keyValue && part.label ? `${part.label}=${value}` : value);
  }
  return out.join(unescapeSep(step.jsonSeparator ?? '&'));
}

async function run(step: PipelineStep, input: string, ctx: RunContext = {}): Promise<string> {
  switch (step.op) {
    case 'compose':
      return compose(step, input, ctx);
    case 'text-sunk':
      return step.textValue ?? '';
    case 'json-input': {
      let flatMap: Record<string, string> = {};
      try { flatMap = flattenJsonText(step.jsonText ?? ''); } catch { /* empty */ }
      let active = (step.jsonFields ?? []).filter((f) => f.enabled);
      const sort = step.jsonSort ?? 'none';
      // Byte (ASCII) order, as payment gateways sign it (OnePay vpc_*,
      // Alipay, WeChat Pay): `Version` < `amount`, `vpc_MerchTxnRef` <
      // `vpc_Merchant`. localeCompare would put lowercase first.
      if (sort === 'asc')  active = [...active].sort((a, b) => compareCodeUnits(a.key, b.key));
      if (sort === 'desc') active = [...active].sort((a, b) => compareCodeUnits(b.key, a.key));
      const sep = step.jsonSeparator ?? '&';
      const fmt = step.jsonFormat ?? 'key=value';
      return active.map((f) => {
        const val = f.type === 'custom' ? (f.customValue ?? '') : (flatMap[f.key] ?? '');
        return fmt === 'key=value' ? `${f.key}=${val}` : val;
      }).join(sep);
    }

    // Encode
    case 'encode':
    case 'decode': {
      const codec = PIPELINE_CODECS.find((c) => c.id === (step.codec ?? 'base64')) ?? PIPELINE_CODECS[0];
      return step.op === 'encode' ? codec.encode(input) : codec.decode(input);
    }

    // Sign / Hash / Encrypt
    case 'hash':
      return formatDigest(computeHash((step.algorithm ?? 'sha256') as AlgoId, input), step);
    case 'hmac':
      if (!step.key) throw new Error(KEY_REQUIRED);
      if (!HMAC_ALGORITHMS.some((a) => a.id === (step.algorithm ?? 'sha256'))) {
        throw new Error(`HMAC is not available for ${step.algorithm} — pick another algorithm.`);
      }
      return formatDigest(computeHmac((step.algorithm ?? 'sha256') as AlgoId, input, hmacKey(step)), step);
    case 'encrypt':
    case 'decrypt': {
      if (!step.key) throw new Error(KEY_REQUIRED);
      const cipher = step.cipher ?? 'aes-gcm';
      if (cipher === 'aes-gcm') {
        return step.op === 'encrypt' ? encryptAesGcm(input, step.key) : decryptAesGcm(input, step.key);
      }
      if (step.op === 'encrypt') return doEncrypt(cipher as CryptoJsAlgo, input, step.key);
      let plain = '';
      try { plain = doDecrypt(cipher as CryptoJsAlgo, input.trim(), step.key); } catch { /* malformed UTF-8 */ }
      // crypto-js answers a wrong key with garbage or nothing, not an error.
      if (!plain) throw new Error('Decryption failed — wrong key, algorithm or ciphertext.');
      return plain;
    }

    // JWT / JWS
    case 'jwt-decode':
      return decodeCompact(input, step.jwtPart ?? 'payload');
    case 'jwt-sign':
      return signToken({
        algorithm: step.jwtAlg ?? 'HS256',
        payload: input,
        key: keyInput(step),
        header: parseHeader(step.jwtHeader),
        issuedAt: step.jwtIssuedAt ?? true,
        expiresIn: step.jwtExpiresIn || undefined,
      });
    case 'jwt-verify': {
      const outcome = await verifyToken({ token: input, algorithm: step.jwtAlg ?? 'HS256', key: await verifyKeyInput(step, input) });
      if (!outcome.valid) throw new Error(outcome.message);
      return decodeCompact(input, 'payload');
    }
    case 'jws-sign':
      return jwsSign(step, input);
    case 'jws-verify':
      return jwsVerify(step, input);

    // Extract
    case 'json-path':
      return stringify(readJsonPath(parseInputJson(input), step.path ?? ''));
    case 'regex-extract': {
      if (!step.pattern) return input;
      const flags = (step.regexFlags ?? '').replace(/[^dimsuvy]/g, '');
      const groupOf = (m: RegExpMatchArray) => {
        const g = step.group?.trim();
        const value = g ? (/^\d+$/.test(g) ? m[Number(g)] : m.groups?.[g]) : m[m.length > 1 ? 1 : 0];
        return value ?? '';
      };
      if (step.matchAll) {
        const all = [...input.matchAll(new RegExp(step.pattern, flags + 'g'))];
        if (all.length === 0) throw new Error('No match.');
        return all.map(groupOf).join('\n');
      }
      const m = input.match(new RegExp(step.pattern, flags));
      if (!m) throw new Error('No match.');
      return groupOf(m);
    }
    case 'split-pick': {
      const pieces = input.split(unescapeSep(step.splitSep ?? ','));
      const raw = Number.parseInt(step.splitIndex ?? '0', 10);
      const n = Number.isNaN(raw) ? 0 : raw;
      const idx = n < 0 ? pieces.length + n : n;
      if (idx < 0 || idx >= pieces.length) throw new Error(`Index ${n} is out of range — the split gave ${pieces.length} piece(s).`);
      return pieces[idx];
    }

    // Transform
    case 'uppercase': return input.toUpperCase();
    case 'lowercase': return input.toLowerCase();
    case 'trim':      return input.trim();
    case 'prepend':   return (step.text ?? '') + input;
    case 'append':    return input + (step.text ?? '');
    case 'replace':
      if (step.regex) return step.find ? input.replace(new RegExp(step.find, 'g'), step.replacement ?? '') : input;
      return input.split(step.find ?? '').join(step.replacement ?? '');
    case 'json-format':
      return jsonOr('Input', () => reformatJson(input, INDENT_UNIT[step.jsonIndent ?? 'pretty']));
    case 'json-minify':
      return jsonOr('Input', () => reformatJson(input, ''));
    case 'json-stringify':
      return jsonStringLiteral(input, { minify: step.stringifyMinify ?? true, quotes: step.stringifyQuotes ?? true });
    case 'json-parse-string':
      return parseJsonStringLiteral(input, step.unescapePretty ?? true);
    case 'json-sort-keys':
      return formatJson(sortKeysDeep(parseInputJson(input), step.jsonSort === 'desc' ? 'desc' : 'asc'), step.jsonIndent ?? 'pretty');
    case 'json-to-yaml': {
      const { value, restore } = holdExactNumbers(parseInputJson(input), input);
      const { dump } = await import('js-yaml');
      return restore(dump(value, { indent: 2, lineWidth: -1, noRefs: true }).replace(/\n$/, ''));
    }
    case 'yaml-to-json': {
      const { load, CORE_SCHEMA, mergeTag } = await import('js-yaml');
      let value: unknown;
      try {
        // js-yaml 5's default schema leaves `<<: *anchor` as a literal key.
        value = load(input, { schema: CORE_SCHEMA.withTags(mergeTag) });
      } catch (e) {
        throw new Error(`Input is not valid YAML: ${(e as Error).message}`);
      }
      return formatJson(value ?? null, step.jsonIndent ?? 'pretty');
    }
    default:
      return input;
  }
}

export async function executeStep(step: PipelineStep, input: string, ctx: RunContext = {}): Promise<StepResult> {
  // An empty value flows through untouched, so a half-built pipeline shows
  // dashes rather than a wall of "invalid input" errors.
  if (!input && !SOURCE_OPS.has(step.op)) return { output: '' };
  try {
    return { output: await run(step, input, ctx) };
  } catch (err) {
    return { output: '', error: err instanceof Error && err.message ? err.message : STEP_FAILED };
  }
}

/**
 * Remembers each step's result by (step, input): editing step 5 does not
 * re-run the 600k-iteration PBKDF2 of step 2, and a step whose output is
 * random (AES-GCM salt + IV) or time-based (JWT `iat`) holds still until
 * something it depends on changes. In memory only, never persisted.
 */
export class StepCache {
  private map = new Map<string, StepResult>();
  constructor(private limit = 200) {}

  async run(step: PipelineStep, input: string, ctx: RunContext = {}): Promise<StepResult> {
    const { id: _id, ...config } = step;
    // A Compose step also depends on the earlier outputs its parts read.
    const refs = (step.composeParts ?? [])
      .filter((p) => p.enabled && p.source === 'step')
      .map((p) => ctx.outputs?.[p.value] ?? '\u0001');
    const k = `${JSON.stringify(config)}\u0000${input}\u0000${JSON.stringify(refs)}`;
    const hit = this.map.get(k);
    if (hit) return hit;
    const res = await executeStep(step, input, ctx);
    if (this.map.size >= this.limit) this.map.delete(this.map.keys().next().value!);
    this.map.set(k, res);
    return res;
  }
}

export async function executePipeline(steps: PipelineStep[], cache?: StepCache): Promise<StepResult[]> {
  const results: StepResult[] = [];
  const outputs: Record<string, string> = {};
  let current = '';
  for (const step of steps) {
    const ctx: RunContext = { outputs };
    const res = cache ? await cache.run(step, current, ctx) : await executeStep(step, current, ctx);
    results.push(res);
    if (res.error) break;
    current = res.output;
    outputs[step.id] = res.output;
  }
  return results;
}
