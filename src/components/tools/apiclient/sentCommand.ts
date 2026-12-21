// The Console's record of what a send put on the wire, written as a curl
// command so it can be set next to the command the request came from (a
// browser's "Copy as cURL", a terminal) and compared line by line.
//
// It describes what the engine was handed — after variables, auth, cookies
// and script changes — not what the request looked like when authored. The
// curl engine's options come from Rust (`http_curl_command`), the same list
// the real command line is built from; the other two engines get an
// equivalent built here.

import type { Transport } from './nativeTransport';

export type SentBody =
  | { kind: 'none' }
  | { kind: 'text'; text: string }
  | { kind: 'file'; name: string }
  | { kind: 'multipart'; fields: { key: string; value?: string; file?: string; contentType?: string }[] };

export interface SentRequest {
  engine: Transport;
  method: string;
  url: string;
  headers: [string, string][];
  body: SentBody;
  followRedirects: boolean;
  maxRedirects: number;
  verifyTls: boolean;
}

/** A body longer than this is not printed inline; the command points at a file. */
export const MAX_INLINE_BODY = 8 * 1024;

const SAFE = /^[A-Za-z0-9_@%+=:,./-]+$/;

/** POSIX shell quoting, only where the text needs it. */
export const quoteArg = (s: string): string => (s !== '' && SAFE.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);

// Options that describe how curl behaves rather than what is sent; they share
// the first line.
const SETUP = new Set(['-q', '--silent', '--show-error', '--globoff', '--proto', '--proto-redir', '--compressed', '-k', '-L', '--max-redirs']);

const ENGINE_NOTE: Record<Transport, string> = {
  standard: 'Standard engine. It may also add Host, Accept, Accept-Encoding and Content-Length.',
  native: 'Native engine. It also adds Host, Accept, Accept-Encoding and Content-Length unless set above.',
  curl: 'curl engine. Options as run; its output options are left out.',
};

const headerLine = ([k, v]: [string, string]) => (v === '' ? `${k};` : `${k}: ${v}`);

const hasBodyMethod = (m: string) => m === 'POST' || m === 'PUT' || m === 'PATCH';

// The body as curl options, plus a note when it is not shown in full.
function bodyGroups(body: SentBody, method: string, flag: '--data-raw' | '--data-binary'): { groups: string[][]; notes: string[] } {
  switch (body.kind) {
    case 'text':
      if (body.text.length > MAX_INLINE_BODY) {
        return { groups: [['--data-binary', '@body.txt']], notes: [`Body: ${(body.text.length / 1024).toFixed(1)} KB, not printed. Save it as body.txt to run this.`] };
      }
      return { groups: [[flag, body.text]], notes: [] };
    case 'file':
      return { groups: [['--data-binary', `@${body.name}`]], notes: [`Body: the contents of ${body.name}.`] };
    case 'multipart':
      return {
        groups: body.fields.map((f) => {
          const type = f.contentType ? `;type=${f.contentType}` : '';
          return ['-F', f.file !== undefined ? `${f.key}=@${f.file}${type}` : `${f.key}=${f.value ?? ''}${type}`];
        }),
        notes: ['Multipart: the boundary and Content-Type are set by the engine.'],
      };
    case 'none':
      return { groups: hasBodyMethod(method) ? [[flag, '']] : [], notes: [] };
  }
}

function standardGroups(s: SentRequest, method: string, body: string[][]): string[][] {
  const g: string[][] = [];
  if (s.followRedirects && s.maxRedirects > 0) g.push(['-L'], ['--max-redirs', String(s.maxRedirects)]);
  if (!s.verifyTls) g.push(['-k']);
  if (method === 'HEAD') g.push(['--head']);
  else if (method !== 'GET' || body.length) g.push(['-X', method]);
  for (const h of s.headers) g.push(['-H', headerLine(h)]);
  g.push(...body);
  g.push(['--url', s.url]);
  return g;
}

/** Lays option groups out one per line, set-up options together on the first. */
export function formatCommand(groups: string[][]): string {
  const head: string[] = ['curl'];
  const lines: string[] = [];
  for (const g of groups) {
    const text = g.map(quoteArg).join(' ');
    if (SETUP.has(g[0])) head.push(text);
    else lines.push(text);
  }
  if (head.length === 1 && lines.length) head.push(lines.shift() as string);
  return [head.join(' '), ...lines].join(' \\\n  ');
}

/**
 * The text the Console prints: a `#` note, then the command. `curlGroups` is
 * Rust's option list for the curl engine; without it (curl missing, or the
 * other engines) the command is built here.
 */
export function describeSentRequest(s: SentRequest, curlGroups?: string[][] | null): string {
  const method = s.method.toUpperCase();
  const flag = s.engine === 'curl' ? '--data-binary' : '--data-raw';
  const { groups: body, notes } = bodyGroups(s.body, method, flag);

  let groups: string[][];
  if (s.engine === 'curl' && curlGroups) {
    // Rust sends the body over stdin (`@-`); show the body itself instead.
    groups = curlGroups.flatMap((g) => (g[0] === '--data-binary' && g[1] === '@-' ? body : [g]));
  } else {
    // Whatever the engine, an empty Origin only tells the engine to send none.
    const sent: SentRequest = { ...s, headers: s.headers.filter(([k, v]) => !(k.toLowerCase() === 'origin' && v === '')) };
    groups = standardGroups(sent, method, body);
  }
  const note = [ENGINE_NOTE[s.engine], ...notes].map((n) => `# ${n}`);
  return [...note, formatCommand(groups)].join('\n');
}

/** The runnable part only (what a Copy button should put on the clipboard). */
export const commandOnly = (text: string): string => text.split('\n').filter((l) => !l.startsWith('# ')).join('\n');
