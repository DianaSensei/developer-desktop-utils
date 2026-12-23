import { describe, expect, it } from 'vitest';
import { ExactNumber, parseExact, reformatJson, stringifyExact } from './exactJson';

const ORDER = '{"orderId":12345678901234567890,"amount":10000.00,"rate":1.10,"n":7,"e":1e5}';

describe('reformatJson', () => {
  it('keeps every number as written', () => {
    expect(reformatJson(ORDER, '')).toBe(ORDER);
    expect(reformatJson(ORDER, '  ')).toBe(
      '{\n  "orderId": 12345678901234567890,\n  "amount": 10000.00,\n  "rate": 1.10,\n  "n": 7,\n  "e": 1e5\n}',
    );
  });

  it.each([
    '{}', '[]', '[[],{}]', '"x"', ' 12 ', 'null',
    '{"a":[1,2,{"b":null}],"c":{"d":[]},"e":"x, y: {z}"}',
    '{ "a" : "\\u1ea1\\n\\"q\\"" , "b\\u0041":true }',
    '[ -1.5, 0, false ,\r\n\t"\\\\" ]',
  ])('lays out %s like JSON.stringify', (text) => {
    for (const indent of ['', '  ', '\t']) {
      expect(reformatJson(text, indent)).toBe(JSON.stringify(JSON.parse(text), null, indent));
    }
  });

  it('throws on text that is not JSON', () => {
    for (const bad of ['', '{', '{"a":01}', '{a:1}', '[1,]']) expect(() => reformatJson(bad, '  ')).toThrow(SyntaxError);
  });

  it('handles a large body', () => {
    const big = JSON.stringify(Array.from({ length: 20_000 }, (_, i) => ({ i, s: 'a "b" \\ c' })));
    expect(reformatJson(big, '')).toBe(big);
  });
});

describe('parseExact', () => {
  it('uses plain numbers when nothing is lost and ExactNumber otherwise', () => {
    const v = parseExact(ORDER) as Record<string, unknown>;
    expect(v.n).toBe(7);
    expect(v.orderId).toBeInstanceOf(ExactNumber);
    expect(String(v.orderId)).toBe('12345678901234567890');
    expect(String(v.amount)).toBe('10000.00');
  });

  it('round-trips through stringifyExact', () => {
    expect(stringifyExact(parseExact(ORDER), '')).toBe(ORDER);
    const text = '{"a":[1,{"b":[]}],"c":{},"d":"\u1ea1"}';
    expect(stringifyExact(parseExact(text), '  ')).toBe(JSON.stringify(JSON.parse(text), null, 2));
  });

  it('keeps a __proto__ key as data', () => {
    expect(stringifyExact(parseExact('{"__proto__":{"x":1}}'), '')).toBe('{"__proto__":{"x":1}}');
  });
});
