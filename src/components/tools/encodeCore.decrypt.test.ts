import { describe, expect, it } from 'vitest';
import { doDecrypt, doEncrypt, type CryptoJsAlgo } from './encodeCore';

const PADDED: CryptoJsAlgo[] = ['aes-cbc', 'aes-ecb', 'aes-cfb', 'aes-ofb', 'tripledes'];

// A wrong key must never come back as text. crypto-js's own unpad let roughly
// 1 in 300 wrong-key decrypts through as short garbage, which made the
// pipeline's "wrong key" test fail now and then on CI.
function wrongKeyResult(algo: CryptoJsAlgo, ciphertext: string): string {
  try {
    return doDecrypt(algo, ciphertext, 'wrong');
  } catch {
    return '';
  }
}

describe('doDecrypt — padding', () => {
  it('round-trips every padded cipher, including whole-block plaintexts', () => {
    for (const algo of PADDED) {
      for (const plain of ['top secret', 'x', '0123456789abcdef', 'exactly8', 'Tiếng Việt ✓']) {
        expect(doDecrypt(algo, doEncrypt(algo, plain, 'right'), 'right'), `${algo} ${plain}`).toBe(plain);
      }
    }
  });

  it('never returns text for a wrong key (2000 random salts)', () => {
    const leaks: string[] = [];
    for (let i = 0; i < 2000; i++) {
      const out = wrongKeyResult('aes-cbc', doEncrypt('aes-cbc', 'top secret', 'right'));
      if (out) leaks.push(out);
    }
    expect(leaks).toEqual([]);
  });
});
