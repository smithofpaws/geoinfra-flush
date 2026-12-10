// O estragador com semente (damage.ts). O que cada tipo faz, a mesma semente dando os mesmos bytes e a entrada que nunca muda.
import { describe, expect, it } from 'vitest';
import { BYTE_DAMAGES, damageBytes, damageJson, damagedCopies, HOSTILE_NUMBERS, JSON_DAMAGES } from './damage';
import { seededRandom } from './stress';

const sample = (n = 4096): Uint8Array => Uint8Array.from({ length: n }, (_, i) => (i * 7 + 3) & 0xff);
const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

describe('damage: bytes', () => {
  it('a mesma semente dá os mesmos bytes', () => {
    const a = damagedCopies(sample(), 151, 16);
    const b = damagedCopies(sample(), 151, 16);
    expect(a).toHaveLength(16);
    a.forEach((copy, i) => {
      expect(copy.kind).toBe(b[i]!.kind);
      expect([copy.from, copy.to]).toEqual([b[i]!.from, b[i]!.to]);
      expect(same(copy.bytes, b[i]!.bytes)).toBe(true);
    });
    const other = damagedCopies(sample(), 152, 16);
    expect(a.some((copy, i) => !same(copy.bytes, other[i]!.bytes))).toBe(true);
  });

  it('os quatro tipos em rodízio: cut, scramble, remove e duplicate', () => {
    expect(damagedCopies(sample(), 1, 9).map((c) => c.kind)).toEqual(['cut', 'scramble', 'remove', 'duplicate', 'cut', 'scramble', 'remove', 'duplicate', 'cut']);
    expect(BYTE_DAMAGES).toEqual(['cut', 'scramble', 'remove', 'duplicate']);
  });

  it('cut, scramble, remove e duplicate fazem o que dizem', () => {
    const source = sample();
    for (let seed = 1; seed <= 20; seed++) {
      const rand = seededRandom(seed);
      const cut = damageBytes(source, 'cut', rand);
      expect(same(cut.bytes, source.subarray(0, cut.from))).toBe(true);
      expect(cut.bytes.length).toBeLessThan(source.length);

      const scramble = damageBytes(source, 'scramble', rand);
      expect(scramble.bytes).toHaveLength(source.length);
      expect(scramble.to - scramble.from).toBeGreaterThanOrEqual(1);
      expect(scramble.to - scramble.from).toBeLessThanOrEqual(2048);
      // Fora do trecho, igual; dentro, são bytes sorteados (algum difere: 1/256 de chance de um trecho de 1 byte cair igual, então só se confere o fora).
      expect(same(scramble.bytes.subarray(0, scramble.from), source.subarray(0, scramble.from))).toBe(true);
      expect(same(scramble.bytes.subarray(scramble.to), source.subarray(scramble.to))).toBe(true);

      const remove = damageBytes(source, 'remove', rand);
      expect(remove.bytes).toHaveLength(source.length - (remove.to - remove.from));
      expect(same(remove.bytes.subarray(0, remove.from), source.subarray(0, remove.from))).toBe(true);
      expect(same(remove.bytes.subarray(remove.from), source.subarray(remove.to))).toBe(true);

      const dup = damageBytes(source, 'duplicate', rand);
      const span = dup.to - dup.from;
      expect(dup.bytes).toHaveLength(source.length + span);
      expect(same(dup.bytes.subarray(0, dup.to), source.subarray(0, dup.to))).toBe(true);
      expect(same(dup.bytes.subarray(dup.to, dup.to + span), source.subarray(dup.from, dup.to))).toBe(true);
      expect(same(dup.bytes.subarray(dup.to + span), source.subarray(dup.to))).toBe(true);
    }
  });

  it('o trecho é de 1 a min(2048, resto) e puxado para os pequenos; o começo cobre o arquivo todo', () => {
    const rand = seededRandom(7);
    const sizes: number[] = [];
    const starts: number[] = [];
    for (let i = 0; i < 400; i++) {
      const c = damageBytes(sample(30_000), 'remove', rand);
      sizes.push(c.to - c.from);
      starts.push(c.from);
    }
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(1);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(2048);
    expect(sizes.filter((n) => n <= 512).length).toBeGreaterThan(sizes.length / 2);
    expect(Math.min(...starts)).toBeLessThan(3000);
    expect(Math.max(...starts)).toBeGreaterThan(27_000);
    // Perto do fim o trecho é só o que resta.
    const tiny = damageBytes(sample(5), 'scramble', () => 0.99);
    expect(tiny.to).toBeLessThanOrEqual(5);
  });

  it('a entrada não muda', () => {
    const source = sample();
    const before = source.slice();
    for (const copy of damagedCopies(source, 151, 16)) expect(copy.bytes).not.toBe(source);
    expect(same(source, before)).toBe(true);
    for (const kind of BYTE_DAMAGES) expect(damageBytes(new Uint8Array(0), kind, seededRandom(1)).bytes).toHaveLength(0);
  });
});

describe('damage: JSON (.nfl)', () => {
  const doc = JSON.stringify({ format: 'x', width: 550, list: [{ a: 1, b: [2, 3] }, { a: 4 }], nested: { n: 0.5, s: 'texto' } });

  it('drop tira uma chave ou um item, duplicate repete um item de lista e number troca um número', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const dropped = damageJson(doc, 'drop', seededRandom(seed));
      expect(dropped.text.length).toBeLessThan(doc.length);
      expect(dropped.path).not.toBe('');

      const dup = damageJson(doc, 'duplicate', seededRandom(seed));
      expect(dup.text.length).toBeGreaterThan(doc.length);
      expect(dup.path).toMatch(/\[\d+\]$/);

      const num = damageJson(doc, 'number', seededRandom(seed));
      expect(HOSTILE_NUMBERS.some((h) => num.text.includes(h)) || num.text !== doc).toBe(true);
    }
    expect(JSON_DAMAGES).toEqual(['drop', 'duplicate', 'number']);
  });

  it('damageJson tira, duplica e troca número (1e999 vira Infinity)', () => {
    // Um número só: o sorteado é ele, e o texto traz o literal hostil.
    const one = '{"x": 1}';
    const literals = new Set<string>();
    for (let seed = 1; seed <= 200; seed++) {
      const r = damageJson(one, 'number', seededRandom(seed));
      expect(r.path).toBe('x');
      const literal = /\{"x":(.*)\}/.exec(r.text)![1]!;
      literals.add(literal);
      expect(HOSTILE_NUMBERS).toContain(literal);
    }
    // Todos os literais hostis aparecem em algum sorteio.
    expect([...literals].sort()).toEqual([...HOSTILE_NUMBERS].sort());
    const infinite = damageJson(one, 'number', () => 0);
    expect(JSON.parse(infinite.text.replace(/"x":.*\}/, '"x":1e999}')).x).toBe(Number.POSITIVE_INFINITY);
    const dropped = damageJson('{"a":1,"b":2}', 'drop', () => 0);
    expect(JSON.parse(dropped.text)).toEqual({ b: 2 });
    const doubled = damageJson('{"l":[1,2]}', 'duplicate', () => 0);
    expect(JSON.parse(doubled.text)).toEqual({ l: [1, 1, 2] });
    expect(doubled.path).toBe('l[0]');
  });

  it('a mesma semente dá o mesmo texto; texto que não é JSON, ou sem lugar para o estrago, volta igual', () => {
    for (const kind of JSON_DAMAGES) expect(damageJson(doc, kind, seededRandom(9)).text).toBe(damageJson(doc, kind, seededRandom(9)).text);
    expect(damageJson('isto não é JSON', 'drop', seededRandom(1))).toEqual({ kind: 'drop', path: '', text: 'isto não é JSON' });
    expect(damageJson('{"a":true}', 'number', seededRandom(1))).toEqual({ kind: 'number', path: '', text: '{"a":true}' });
    expect(damageJson('{"a":1}', 'duplicate', seededRandom(1))).toEqual({ kind: 'duplicate', path: '', text: '{"a":1}' });
  });

  it('a entrada não muda (a string é imutável, e o JSON parseado é uma cópia)', () => {
    const before = doc;
    damageJson(doc, 'drop', seededRandom(1));
    expect(doc).toBe(before);
  });
});
