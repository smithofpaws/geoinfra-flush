import { describe, expect, it } from 'vitest';
import { base64ToBytes, bytesToBase64 } from './base64';

describe('base64', () => {
  it('dá o mesmo texto que o do Node, em qualquer resto e num bloco grande, e volta aos mesmos bytes', () => {
    for (const n of [0, 1, 2, 3, 4, 5, 100_003]) {
      const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 7919 + (i >> 5)) & 255);
      const text = bytesToBase64(bytes);
      expect(text).toBe(Buffer.from(bytes).toString('base64'));
      expect(base64ToBytes(text)).toEqual(bytes);
    }
  });

  it('recusa o tamanho que não fecha, o caractere de fora e o = no meio', () => {
    for (const bad of ['A', 'AAA', 'AA A', 'AA_A', 'AAAé', 'AAĀA', '=AAA', 'AA=A', 'A===', 'AAA=AAAA']) expect(base64ToBytes(bad), bad).toBeNull();
    expect(base64ToBytes('AB==')).toEqual(new Uint8Array([0]));
  });
});
