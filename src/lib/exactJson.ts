// JSON without number loss.
//
// `JSON.parse` turns every number into a double: a 19-digit order id comes
// back with its last digits changed and `10000.00` becomes `10000`. That is
// fine for code that computes, and wrong for a tool that shows, signs or
// sends what the user gave it. Two ways to avoid it:
//
// - `reformatJson` only moves whitespace; numbers are copied as written.
// - `parseExact` / `stringifyExact` give a tree to work on, with each number
//   a double cannot hold as written kept as `ExactNumber`.

/** A number kept as the text it was written with. */
export class ExactNumber {
  constructor(readonly text: string) {}
  toString(): string { return this.text; }
}

/** Characters that end a number or a literal: JSON's punctuation and spaces. */
const endsScalar = (c: number | undefined) =>
  c === 0x2c || c === 0x7d || c === 0x5d || c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09;

/** Tokens of a text that `JSON.parse` has already accepted. A plain scan: on
 *  megabytes it is several times faster than a tokenizing regex. */
function* tokens(text: string): Generator<string> {
  let i = 0;
  while (i < text.length) {
    const c = text.codePointAt(i);
    const start = i++;
    if (c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09) continue;
    if (c === 0x22) {
      for (;;) {
        i = text.indexOf('"', i) + 1;
        let slashes = i - 2;
        while (text.codePointAt(slashes) === 0x5c) slashes--;
        // An even number of backslashes before it: the quote is not escaped.
        if ((i - 2 - slashes) % 2 === 0) break;
      }
    } else if (c !== 0x7b && c !== 0x7d && c !== 0x5b && c !== 0x5d && c !== 0x3a && c !== 0x2c) {
      while (i < text.length && !endsScalar(text.codePointAt(i))) i++;
    }
    yield text.slice(start, i);
  }
}

/** Escapes are normalised as `JSON.stringify` writes them (`\u1ea1` → `ạ`). */
const normalizeString = (token: string) =>
  token.includes('\\') ? JSON.stringify(JSON.parse(token)) : token;

/**
 * Same layout as `JSON.stringify(JSON.parse(text), null, indent)`, with every
 * number, key order and duplicate key left as written. An empty `indent`
 * minifies. Throws JSON.parse's own error when the text is not JSON.
 */
export function reformatJson(text: string, indent: string): string {
  JSON.parse(text);
  const colon = indent ? ': ' : ':';
  const breaks: string[] = [];
  const newline = (depth: number) => (breaks[depth] ??= indent ? `\n${indent.repeat(depth)}` : '');
  let out = '';
  let depth = 0;
  let previous = '';
  for (const token of tokens(text)) {
    const opened = previous === '{' || previous === '[';
    if (token === '}' || token === ']') {
      depth--;
      out += opened ? token : newline(depth) + token;
    } else if (token === ':') {
      out += colon;
    } else if (token === ',') {
      out += token;
    } else {
      if (opened || previous === ',') out += newline(depth);
      if (token === '{' || token === '[') depth++;
      out += token[0] === '"' ? normalizeString(token) : token;
    }
    previous = token;
  }
  return out;
}

/** `JSON.parse`, with numbers that would change kept as `ExactNumber`. */
export function parseExact(text: string): unknown {
  JSON.parse(text);
  const it = tokens(text);
  const next = () => it.next().value as string;

  const value = (token: string): unknown => {
    switch (token[0]) {
      case '{': {
        const obj: Record<string, unknown> = {};
        for (let t = next(); t !== '}'; t = next()) {
          if (t === ',') continue;
          const key = JSON.parse(t) as string;
          next(); // ':'
          // defineProperty: a `__proto__` key must stay a key.
          Object.defineProperty(obj, key, { value: value(next()), writable: true, enumerable: true, configurable: true });
        }
        return obj;
      }
      case '[': {
        const arr: unknown[] = [];
        for (let t = next(); t !== ']'; t = next()) if (t !== ',') arr.push(value(t));
        return arr;
      }
      case '"': return JSON.parse(token);
      case 't': return true;
      case 'f': return false;
      case 'n': return null;
      default: {
        const n = Number(token);
        return String(n) === token ? n : new ExactNumber(token);
      }
    }
  };
  return value(next());
}

/** `JSON.stringify(value, null, indent)` for a tree that may hold `ExactNumber`s. */
export function stringifyExact(value: unknown, indent: string): string {
  const write = (v: unknown, pad: string): string => {
    if (v instanceof ExactNumber) return v.text;
    if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
    const inner = pad + indent;
    const nl = indent ? `\n${inner}` : '';
    const end = indent ? `\n${pad}` : '';
    if (Array.isArray(v)) {
      return v.length ? `[${v.map((x) => nl + write(x, inner)).join(',')}${end}]` : '[]';
    }
    const entries = Object.entries(v).filter(([, x]) => x !== undefined);
    const colon = indent ? ': ' : ':';
    return entries.length
      ? `{${entries.map(([k, x]) => nl + JSON.stringify(k) + colon + write(x, inner)).join(',')}${end}}`
      : '{}';
  };
  return write(value, '');
}
