// Break Apart de texto em duas etapas (letras em campos, depois forma) com a fonte falsa (1000 por em; A 600, B 500, espaço 300).
import { describe, expect, it } from 'vitest';
import { breakApartSelection } from '../group';
import { groupsOnly } from '../group';
import { commitSelection } from '../selection';
import { emptyShape } from '../shape';
import { isBlankGlyph, letterCount, textLetters, textOutline, breakApartTexts, letterColorAt } from './breakApart';
import { fakeEnvironment, fakeFont, sampleField, sampleRun, textElement } from './fixtures';
import { textOf } from './field';

const env = fakeEnvironment();
const run = (characters: string, over = {}) => sampleRun({ characters, postScript: 'Fake', face: 'Fake', size: 100, ...over });
const field = (characters: string, over = {}) => textElement(sampleField({ area: { minX: 0, minY: 0, maxX: 0, maxY: 0 }, runs: [run(characters)], ...over }), { matrix: { a: 1, b: 0, c: 0, d: 1, tx: 102, ty: 102 } });

describe('breakApart: textLetters', () => {
  it('um Static por letra, na ordem, espaço some', () => {
    const e = field('A B');
    expect(letterCount(e, env)).toBe(2);
    const list = textLetters(e, env)!;
    expect(list.map((l) => textOf(l.text!))).toEqual(['A', 'B']);
    // A em (102,102); B avança 60 + 30 (espaço) = 90 px.
    expect(list.map((l) => [l.matrix!.tx, l.matrix!.ty])).toEqual([[102, 102], [192, 102]]);
    expect(list[0]!.text).toMatchObject({ textType: 'static', autoExpand: true, name: '' });
    expect(list[0]!.text!.runs[0]).toMatchObject({ alignment: 'left', lineSpacing: 0, leftMargin: 0 });
  });
  it('campo de uma letra ou de espaços não vira letras', () => {
    expect(textLetters(field('A'), env)).toBeNull();
    expect(textLetters(field('  '), env)).toBeNull();
    expect(isBlankGlyph(0x20)).toBe(true);
    expect(isBlankGlyph(65)).toBe(false);
  });
  it('Dynamic vira Static sem nome nem filtros', () => {
    const e = field('AB', { textType: 'dynamic', name: 'x', filters: [] });
    const list = textLetters(e, env)!;
    expect(list[0]!.text).toMatchObject({ textType: 'static', name: '' });
    expect(list[0]!.text!.filters).toBeUndefined();
  });
  it('não muta a entrada', () => {
    const e = field('AB');
    const before = JSON.stringify(e);
    textLetters(e, env);
    textOutline(e, env);
    expect(JSON.stringify(e)).toBe(before);
  });
});

describe('breakApart: textOutline e breakApartTexts', () => {
  it('retângulos da fonte falsa na grade, cor com alfa, sem traço', () => {
    const e = field('A', { runs: [run('A', { fillColor: '#ff000080' })] });
    const shape = textOutline(e, env);
    expect(shape.edges.length).toBe(4);
    expect(shape.edges.every((s) => s.stroke === null && (s.left?.color === '#ff000080' || s.right?.color === '#ff000080'))).toBe(true);
    const xs = shape.edges.flatMap((s) => [s.seg.a[0], s.seg.b[0]]);
    // A: 600 por em a 100 px = 60 de largura; começa em 102.
    expect(Math.min(...xs)).toBe(102);
    expect(Math.max(...xs)).toBe(162);
  });
  it('1ª vez: letras, a primeira em cima na pilha, todas selecionadas', () => {
    const content = { shape: emptyShape(), elements: [field('AB')] };
    const edit = breakApartTexts(content, groupsOnly(content.shape, [0]), env)!;
    expect(edit.content.elements.map((e) => textOf(e.text!))).toEqual(['B', 'A']);
    expect(edit.selection!.groups).toEqual([0, 1]);
  });
  it('campo de uma letra vira parte solta selecionada que se funde ao soltar', () => {
    const content = { shape: emptyShape(), elements: [field('A')] };
    const edit = breakApartTexts(content, groupsOnly(content.shape, [0]), env)!;
    expect(edit.content.elements).toHaveLength(0);
    const sel = edit.selection!;
    expect(sel.lifted.floating.edges.length).toBe(4);
    expect(commitSelection(sel.lifted).edges.length).toBe(4);
  });
  it('breakApartSelection com texto: sem env = null; com env quebra', () => {
    const content = { shape: emptyShape(), elements: [field('AB')] };
    const sel = groupsOnly(content.shape, [0]);
    expect(breakApartSelection(content, sel)).toBeNull();
    expect(breakApartSelection(content, sel, env)!.content.elements).toHaveLength(2);
  });
});

describe('letterColorAt', () => {
  it('a cor da letra só dentro do contorno', () => {
    // A haste de um T: a letra ocupa 60 px de avanço e o contorno só o terço do meio.
    const stem = fakeEnvironment(fakeFont({ boxes: { 84: [200, 0, 400, 700] } }));
    const e = field('TT', { runs: [run('T', { fillColor: '#ff000080' }), run('T', { fillColor: '#00ff00' })] });
    const { edges } = textOutline(e, stem);
    const ys = edges.flatMap((s) => [s.seg.a[1], s.seg.b[1]]);
    const y = (Math.min(...ys) + Math.max(...ys)) / 2;
    expect(letterColorAt(e, [132, y], stem)).toBe('#ff000080');
    expect(letterColorAt(e, [192, y], stem)).toBe('#00ff00');
    // Ao lado da haste, ainda dentro da caixa do campo, e acima dela.
    expect(letterColorAt(e, [145, y], stem)).toBeNull();
    expect(letterColorAt(e, [132, Math.min(...ys) - 1], stem)).toBeNull();
    // Campo longo: a última letra é achada.
    const long = field('T'.repeat(500));
    expect(letterColorAt(long, [132 + 499 * 60, y], stem)).toBe('#000000');
    // Sem o arquivo da fonte e sem texto, nada.
    expect(letterColorAt(e, [132, y], { ...stem, files: new Map() })).toBeNull();
    expect(letterColorAt({ kind: 'group', shape: emptyShape(), elements: [] }, [132, y], stem)).toBeNull();
  });
});
