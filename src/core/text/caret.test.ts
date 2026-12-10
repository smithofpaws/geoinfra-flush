import { describe, expect, it } from 'vitest';
import { caretBox, caretNavigator, indexAt, selectionRects } from './caret';
import { fakeEnvironment, sampleField, sampleRun } from './fixtures';
import { layoutText } from './layout';
import type { TextField } from './field';

// Fonte falsa a 10 px: A 6 px, B 5 px, espaço 3 px; linha de 10 px (ascent 8, descent 2), passo de 12 px.
const run = (text: string) => sampleRun({ characters: text, face: 'Fake', postScript: 'Fake', size: 10, lineSpacing: 2 });
const field = (text: string, over: Partial<TextField> = {}): TextField =>
  sampleField({ area: { minX: 0, minY: 0, maxX: 100, maxY: 20 }, autoExpand: false, runs: [run(text)], ...over });
const env = fakeEnvironment();
const lay = (f: TextField) => layoutText(f, env, { editing: true });

describe('caret: caretBox, indexAt e selectionRects', () => {
  it('caretBox: x do limite de letra e a altura da linha (baseline − ascent a baseline + descent)', () => {
    const f = field('AB');
    const l = lay(f);
    expect(caretBox(f, l, env, 0)).toMatchObject({ x: 0, top: 0, bottom: 10, line: 0 });
    expect(caretBox(f, l, env, 1).x).toBe(6);
    expect(caretBox(f, l, env, 2).x).toBe(11);
  });

  it('o cursor depois do \\r final vai para a linha de baixo; o campo vazio tem a linha do 1º trecho', () => {
    const f = field('A\r');
    expect(caretBox(f, lay(f), env, 2)).toMatchObject({ x: 0, line: 1 });
    const e = field('');
    expect(caretBox(e, lay(e), env, 0)).toMatchObject({ x: 0, line: 0, bottom: 10 });
  });

  it('indexAt: o limite mais perto (meio de cada letra), a linha pelo y, antes da 1ª e depois da última', () => {
    const f = field('AB\rBA');
    const l = lay(f);
    expect(indexAt(f, l, env, [2, 5])).toBe(0);
    expect(indexAt(f, l, env, [4, 5])).toBe(1); // o meio do A é 3 px
    expect(indexAt(f, l, env, [2.9, 5])).toBe(0);
    expect(indexAt(f, l, env, [50, 5])).toBe(2);
    expect(indexAt(f, l, env, [50, 30])).toBe(5);
    expect(indexAt(f, l, env, [-9, -9])).toBe(0);
    expect(indexAt(f, l, env, [1, 15])).toBe(3);
  });

  it('selectionRects: um retângulo por linha tocada; vazio = []', () => {
    const f = field('AB\rBA');
    const l = lay(f);
    expect(selectionRects(f, l, env, 1, 1)).toEqual([]);
    const r = selectionRects(f, l, env, 1, 4);
    expect(r).toHaveLength(2);
    expect(r[0]).toEqual({ minX: 6, maxX: 11, minY: 0, maxY: 10 });
    expect(r[1]!.minX).toBe(0);
    expect(r[1]!.maxX).toBe(5);
    expect(r[1]!.minY).toBeGreaterThanOrEqual(10);
  });
});

describe('caret: caretNavigator', () => {
  const narrow = field('AAA AAA', { area: { minX: 0, minY: 0, maxX: 20, maxY: 20 } });

  it('Home/End da linha visual, inclusive na quebra automática', () => {
    const n = caretNavigator(narrow, lay(narrow), env);
    expect(n.lineStart(2)).toBe(0);
    expect(n.lineStart(6)).toBe(4);
    expect(n.lineEnd(2)).toBe(3); // antes do espaço que fecha a linha
    expect(n.lineEnd(6)).toBe(7);
  });

  it('↑/↓ no mesmo x; nas pontas, 0 e o fim', () => {
    const f = field('AAAA\rBB\rAAAA');
    const n = caretNavigator(f, lay(f), env);
    expect(n.vertical(3, 1)).toBe(7); // x = 18 px: depois dos dois B (10 px) já é o fim da linha
    expect(n.vertical(2, -1)).toBe(0);
    expect(n.vertical(0, -1)).toBe(0);
    expect(n.vertical(12, 1)).toBe(12);
    expect(n.vertical(7, 1)).toBe(10); // x = 10 px na linha de baixo: depois do 2º A (12 px) pelo meio da letra
  });
});
