import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { zlibStored } from './zlibStore';

describe('zlibStored', () => {
  it('o zlib do Node abre o stream e devolve os mesmos bytes, vazio, pequeno e acima de um bloco', () => {
    for (const n of [0, 1, 100, 65535, 65536, 140_000]) {
      const raw = new Uint8Array(n).map((_, i) => (i * 31 + 7) & 255);
      expect(new Uint8Array(inflateSync(zlibStored(raw)))).toEqual(raw);
    }
  });
});
