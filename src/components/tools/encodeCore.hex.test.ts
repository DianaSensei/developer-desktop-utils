import { describe, expect, it } from 'vitest';
import { CODECS } from './encodeCore';

const hex = CODECS.find((c) => c.id === 'hex')!;

describe('hex decode', () => {
  it('reads hex with spaces, without them, and with 0x', () => {
    expect(hex.decode('68 65 6c 6c 6f')).toBe('hello');
    expect(hex.decode('68656c6c6f')).toBe('hello');
    expect(hex.decode('0x68656C6C6F')).toBe('hello');
    expect(hex.decode('0x68 0x69')).toBe('hi');
  });

  it('still refuses what is not hex', () => {
    expect(() => hex.decode('zz')).toThrow();
    expect(() => hex.decode('abc')).toThrow();
  });
});
