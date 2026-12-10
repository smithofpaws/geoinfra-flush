import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { InflateError, inflateRaw } from './inflate';

/** Gerador com semente (mulberry32): o teste repete igual. */
function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const random = (n: number, seed: number, alphabet = 256): Uint8Array => {
  const r = rng(seed);
  return Uint8Array.from({ length: n }, () => Math.floor(r() * alphabet));
};
const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((x, i) => x === b[i]);
const MAX = 1 << 26;

describe('inflateRaw', () => {
  it('igual ao node:zlib em dados aleatórios, stored, fixo e dinâmico', () => {
    const cases: [string, Uint8Array, number][] = [
      ['vazio', new Uint8Array(0), 6],
      ['aleatório puro (stored)', random(70000, 1), 0],
      ['aleatório puro comprimido', random(3000, 2), 9],
      ['poucas letras (dinâmico)', random(50000, 3, 4), 9],
      ['texto repetido (distâncias longas)', new TextEncoder().encode('abcdefghij'.repeat(9000)), 6],
      ['zeros', new Uint8Array(200000), 9],
      ['curto (bloco fixo)', new TextEncoder().encode('Hello, hello, hello'), 6],
    ];
    for (const [name, data, level] of cases) {
      const packed = deflateRawSync(data, { level });
      expect(same(inflateRaw(new Uint8Array(packed), MAX), data), name).toBe(true);
    }
  });

  it('estratégia fixa (Z_FIXED) e dados mistos em vários blocos', () => {
    const data = new Uint8Array([...random(40000, 5, 8), ...random(40000, 6), ...new Uint8Array(30000)]);
    for (const strategy of [4, 0, 1, 2]) {
      const packed = deflateRawSync(data, { level: 6, strategy, chunkSize: 1024 });
      expect(same(inflateRaw(new Uint8Array(packed), MAX), data), `strategy ${strategy}`).toBe(true);
    }
  });

  it('para no teto sem alocar além (too-big)', () => {
    const packed = new Uint8Array(deflateRawSync(new Uint8Array(1_000_000)));
    let problem = '';
    try {
      inflateRaw(packed, 999_999);
    } catch (e) {
      expect(e).toBeInstanceOf(InflateError);
      problem = (e as InflateError).problem;
    }
    expect(problem).toBe('too-big');
    expect(inflateRaw(packed, 1_000_000).length).toBe(1_000_000);
  });

  it('entrada cortada (cut) e código inválido (data)', () => {
    const packed = new Uint8Array(deflateRawSync(random(5000, 7, 6)));
    expect(() => inflateRaw(packed.subarray(0, packed.length - 6), MAX)).toThrowError(expect.objectContaining({ problem: 'cut' }));
    expect(() => inflateRaw(new Uint8Array(0), MAX)).toThrowError(expect.objectContaining({ problem: 'cut' }));
    // Bloco tipo 3 não existe.
    expect(() => inflateRaw(new Uint8Array([0b111, 0, 0]), MAX)).toThrowError(expect.objectContaining({ problem: 'data' }));
    // Stored com LEN e NLEN que não se complementam.
    expect(() => inflateRaw(new Uint8Array([0b001, 5, 0, 0, 0, 1, 2, 3, 4, 5]), MAX)).toThrowError(expect.objectContaining({ problem: 'data' }));
  });

  it('nunca lança outra coisa em bytes aleatórios', () => {
    for (let seed = 0; seed < 200; seed++) {
      try {
        inflateRaw(random(1 + (seed % 60), seed + 100), 1 << 16);
      } catch (e) {
        expect(e).toBeInstanceOf(InflateError);
      }
    }
  });
});
