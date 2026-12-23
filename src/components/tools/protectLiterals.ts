// Finds the parts of SQL and Mongo/JS code that a formatter must not touch:
// string literals, quoted names and comments.
//
// A scanner instead of one regex: with a regex, every quote or `/*` that is
// never closed makes the search run to the end of the text again, which takes
// quadratic time on a large paste. Here an opener known to have no closer is
// not searched for twice.

export type LiteralDialect = 'sql' | 'mongo';

/** End of the quoted text that opens at `start`, or -1 when it never closes.
 *  A backslash escapes the next character; with `doubled`, so does writing
 *  the quote twice, as in SQL's `'it''s'`. */
function quoteEnd(code: string, start: number, doubled: boolean): number {
  const quote = code[start];
  let lastDoubled = -1;
  let i = start + 1;
  while (i < code.length) {
    if (code[i] === '\\') {
      i += 2;
    } else if (code[i] !== quote) {
      i++;
    } else if (doubled && code[i + 1] === quote) {
      lastDoubled = i;
      i += 2;
    } else {
      return i + 1;
    }
  }
  // Nothing closes it unless the last doubled quote was a closing one with
  // another string right after it.
  return lastDoubled < 0 ? -1 : lastDoubled + 1;
}

/** End of a line comment, including the newline that ends it. */
function lineEnd(code: string, start: number): number {
  const newline = code.indexOf('\n', start);
  return newline < 0 ? code.length : newline + 1;
}

/**
 * Replaces each literal and comment with a `\x00<index>\x00` placeholder and
 * returns the text with the originals. A line comment keeps its newline,
 * otherwise collapsing whitespace pulls the next line into the comment.
 */
export function protectLiterals(code: string, dialect: LiteralDialect): [text: string, store: string[]] {
  const sql = dialect === 'sql';
  const lineComment = sql ? '--' : '//';
  const store: string[] = [];
  /** Openers already searched to the end of the text without a closer. */
  const unclosed = new Set<string>();

  const closedBy = (opener: string, closer: string, from: number): number => {
    const at = code.indexOf(closer, from);
    if (at < 0) { unclosed.add(opener); return -1; }
    return at + closer.length;
  };

  const literalEnd = (i: number): number => {
    const c = code[i];
    if (code.startsWith(lineComment, i)) return lineEnd(code, i);
    if (code.startsWith('/*', i)) return unclosed.has('/*') ? -1 : closedBy('/*', '*/', i + 2);
    if (c === "'" || c === '"' || c === '`') {
      if (unclosed.has(c)) return -1;
      // SQL's `quoted name` has no escapes.
      if (sql && c === '`') return closedBy(c, c, i + 1);
      const end = quoteEnd(code, i, sql);
      if (end < 0) unclosed.add(c);
      return end;
    }
    if (sql && c === '$') {
      // `$tag$…$tag$` is a Postgres function body, not SQL to reformat.
      let j = i + 1;
      while (j < code.length && /[A-Za-z_]/.test(code[j])) j++;
      if (code[j] !== '$') return -1;
      const tag = code.slice(i, j + 1);
      return unclosed.has(tag) ? -1 : closedBy(tag, tag, j + 1);
    }
    return -1;
  };

  let text = '';
  let copied = 0;
  let i = 0;
  while (i < code.length) {
    const end = literalEnd(i);
    if (end < 0) { i++; continue; }
    text += `${code.slice(copied, i)}\x00${store.length}\x00`;
    store.push(code.slice(i, end));
    i = end;
    copied = end;
  }
  return [text + code.slice(copied), store];
}
