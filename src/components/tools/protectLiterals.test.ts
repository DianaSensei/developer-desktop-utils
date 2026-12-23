import { describe, expect, it } from 'vitest';
import { protectLiterals, type LiteralDialect } from '@/components/tools/protectLiterals';

const literals = (code: string, dialect: LiteralDialect) => protectLiterals(code, dialect)[1];

describe('protectLiterals', () => {
  it('cuts out strings, names and comments, and leaves numbered placeholders', () => {
    expect(protectLiterals("a = 'x' -- note\nand `b c`", 'sql')).toEqual([
      'a = \x000\x00 \x001\x00and \x002\x00',
      ["'x'", '-- note\n', '`b c`'],
    ]);
  });

  it('SQL: reads doubled and escaped quotes as part of the string', () => {
    expect(literals(String.raw`'it''s' 'a\'b' "x""y"`, 'sql')).toEqual(["'it''s'", String.raw`'a\'b'`, '"x""y"']);
  });

  it('SQL: a dollar-quoted body ends at its own tag', () => {
    expect(literals('$fn$ select $$ $fn$ $1', 'sql')).toEqual(['$fn$ select $$ $fn$']);
  });

  it('Mongo: a // inside a string is not a comment, and a template may hold quotes', () => {
    expect(literals('{u: "http://x", t: `it\'s`} // done', 'mongo')).toEqual(['"http://x"', "`it's`", '// done']);
  });

  it('leaves an opener that is never closed as code, and still finds what follows it', () => {
    expect(literals("it's /* 5 -- c", 'sql')).toEqual(['-- c']);
    expect(literals("'a' 'b", 'sql')).toEqual(["'a'"]);
  });
});
