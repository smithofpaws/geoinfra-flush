import { describe, expect, it } from 'vitest';
import { createDocument } from '../document';
import { fakeEnvironment, fakeFont, sampleField, sampleRun, textElement } from './fixtures';
import { layoutText, lineMetricsOf, resolveTexts } from './layout';
import type { TextField, TextRun } from './field';
import { TEXT_TOOL_FACTORY, newTextFieldWithText, type TextToolAttributes } from './textTool';

// Fonte falsa: A 600, B 500, espaço 300, W 1000 por 1000; a 10 px (200 twips) A = 120, B = 100, espaço = 60 twips.
const run = (over: Partial<TextRun> = {}) => sampleRun({ face: 'Fake', postScript: 'Fake', fontKind: 0x40000000, size: 10, lineSpacing: 2, ...over });
const field = (text: string, over: Partial<TextField> = {}, runOver: Partial<TextRun> = {}): TextField =>
  sampleField({ area: { minX: 0, minY: 0, maxX: 100, maxY: 20 }, autoExpand: false, runs: [run({ characters: text, ...runOver })], ...over });
const xs = (f: TextField, env = fakeEnvironment()) => layoutText(f, env).glyphs.map((g) => g.x);

describe('layout: linhas e medidas', () => {
  it('1ª linha arredondada em twips e depois em pixels (meio pixel sobe)', () => {
    // ascent 840 por 1000 a 12,5 px (250 twips) = 210 twips = 10,5 px → 11 px
    const env = fakeEnvironment(fakeFont({ ascender: 840 }));
    expect(layoutText(field('A', {}, { size: 12.5 }), env).lines[0]!.baseline).toBe(220);
    // a 12 px: 192 twips = 9,6 px → 10 px
    expect(layoutText(field('A', {}, { size: 12 }), fakeEnvironment()).lines[0]!.baseline).toBe(200);
  });

  it('linha k pela hhea: floor(1ª + k × ((ascent + descent) × tamanho + entrelinha)) em pixels', () => {
    // 10 px: (800 + 200) × 200 / 1000 = 200 twips = 10 px + entrelinha 2 = passo de 12 px; 1ª linha em 8 px
    expect(layoutText(field('A\rA\rA'), fakeEnvironment()).lines.map((x) => x.baseline)).toEqual([160, 400, 640]);
    // entrelinha 2,5: o passo de 12,5 px vira pixel por floor a cada linha (8, 20,5, 33, 45,5)
    expect(layoutText(field('A\rA\rA\rA', {}, { lineSpacing: 2.5 }), fakeEnvironment()).lines.map((x) => x.baseline)).toEqual([160, 400, 660, 900]);
  });

  it('altura da linha: VDMX no ppem, senão hhea arredondada (cada lado); área do Static com a entrelinha entre as linhas', () => {
    // por lado: 160 + 40 = 200 por linha; 2 linhas + 1 entrelinha de 2 px = 440 twips = 22 px
    expect(layoutText(field('A\rA'), fakeEnvironment()).area.maxY).toBe(22);
    const vdmx = layoutText(field('A'), fakeEnvironment(fakeFont({ vdmx: { yMax: 215, yMin: -52 } })));
    expect(vdmx.area.maxY).toBe(267 / 20);
  });

  it('largura do que cresce = avanços + 4 twips; Dynamic e Input mantêm a área gravada', () => {
    expect(layoutText(field('AB', { autoExpand: true }), fakeEnvironment()).area.maxX).toBe((120 + 100 + 4) / 20);
    const dyn = layoutText(field('AB', { textType: 'dynamic', autoExpand: true }), fakeEnvironment());
    expect(dyn.area).toEqual({ minX: 0, minY: 0, maxX: 100, maxY: 20 });
  });
});

describe('layout: Static que cresce prende a borda do alinhamento', () => {
  // "AB" = 220 twips + 4 = 224 (11,2 px) numa caixa guardada de 0 a 100 px (2000 twips)
  const grow = (alignment: TextRun['alignment']) => layoutText(field('AB', { autoExpand: true }, { alignment }), fakeEnvironment());
  it('esquerda: a caixa nova começa onde a guardada começava', () => {
    expect(grow('left').area.minX).toBe(0);
    expect(grow('left').glyphs[0]!.x).toBe(0);
  });
  it('centro: a caixa nova fica no centro da guardada e o texto vai junto', () => {
    const l = grow('center');
    expect(l.area.minX).toBe((1000 - 112) / 20);
    expect(l.area.maxX).toBeCloseTo((1000 + 112) / 20, 9);
    expect(l.glyphs[0]!.x).toBe(888);
  });
  it('direita: a borda direita da guardada fica onde estava', () => {
    const l = grow('right');
    expect(l.area.maxX).toBe(100);
    expect(l.glyphs[0]!.x).toBe(2000 - 224);
  });
});

describe('layout: avanços, kerning e espaçamento', () => {
  it('kerning do par entra no avanço da letra de antes (arredondado em twips)', () => {
    const env = fakeEnvironment(fakeFont({ kerning: { 'A,B': -100 } }));
    expect(xs(field('AB'), env)).toEqual([0, 100]);
    expect(xs(field('AB', {}, { autoKern: false }), env)).toEqual([0, 120]);
  });

  it('Letter spacing soma a cada letra, também à última', () => {
    expect(xs(field('AB', {}, { letterSpacing: 1 }))).toEqual([0, 140]);
    expect(layoutText(field('AB', { autoExpand: true }, { letterSpacing: 1 }), fakeEnvironment()).area.maxX).toBe((140 + 120 + 4) / 20);
  });

  it('sub e sobrescrito a 0,65 do tamanho', () => {
    const size = (position: TextRun['characterPosition']) => layoutText(field('A', {}, { characterPosition: position }), fakeEnvironment()).glyphs[0]!.size;
    expect(size('superscript')).toBe(130);
    expect(size('subscript')).toBe(130);
    expect(size('normal')).toBe(200);
  });

  it('emoji = duas .notdef (cada metade UTF-16); Password = asteriscos', () => {
    const emoji = layoutText(field('\u{1F600}'), fakeEnvironment());
    expect(emoji.glyphs.map((g) => [g.glyph, g.code])).toEqual([[0, 0xd83d], [0, 0xde00]]);
    expect(emoji.glyphs.map((g) => g.x)).toEqual([0, 100]);
    expect(layoutText(field('AB', { textType: 'input', lineType: 'password' }), fakeEnvironment()).glyphs.map((g) => g.code)).toEqual([42, 42]);
  });

  it('margem esquerda e recuo deslocam a 1ª linha (o recuo só nela)', () => {
    expect(xs(field('A', {}, { leftMargin: 3, indent: 2 }))[0]).toBe(100);
    expect(xs(field('A\rA', {}, { leftMargin: 3, indent: 2 }))).toEqual([100, 100]);
    expect(xs(field('AAAAA', { area: { minX: 0, minY: 0, maxX: 20, maxY: 20 } }, { leftMargin: 3, indent: 2 })).filter((_, i) => i === 0 || i === 2)).toEqual([100, 60]);
  });
});

describe('layout: quebra e alinhamento', () => {
  // largura 20 px = 400 twips: "AAA" = 360
  const narrow = (text: string, runOver: Partial<TextRun> = {}) => field(text, { area: { minX: 0, minY: 0, maxX: 20, maxY: 20 } }, runOver);

  it('quebra gulosa por palavra: a linha sem os espaços do fim cabe', () => {
    const l = layoutText(narrow('AAA AAA'), fakeEnvironment());
    expect(l.lines.map((x) => x.count)).toEqual([4, 3]);
    expect(l.glyphs[4]!.x).toBe(0);
  });

  it('palavra maior que a linha é cortada na letra', () => {
    expect(layoutText(narrow('AAAAA'), fakeEnvironment()).lines.map((x) => x.count)).toEqual([3, 2]);
    const tiny = layoutText(field('AAAAA', { area: { minX: 0, minY: 0, maxX: 10, maxY: 20 } }), fakeEnvironment());
    expect(tiny.lines.map((x) => x.count)).toEqual([1, 1, 1, 1, 1]);
  });

  it('Multiline no wrap só quebra nos parágrafos; Single line não quebra; Multiline quebra', () => {
    const dyn = (lineType: TextField['lineType']) => sampleField({ textType: 'dynamic', lineType, area: { minX: 0, minY: 0, maxX: 20, maxY: 20 }, runs: [run({ characters: 'AAA AAA' })] });
    expect(layoutText(dyn('multilineNoWrap'), fakeEnvironment()).lines).toHaveLength(1);
    expect(layoutText(dyn('singleLine'), fakeEnvironment()).lines).toHaveLength(1);
    expect(layoutText(dyn('multiline'), fakeEnvironment()).lines).toHaveLength(2);
  });

  it('centro e direita por pixels inteiros, round da sobra sem os espaços do fim (meio pixel sobe)', () => {
    const w = (px: number, alignment: TextRun['alignment']) => field('AA ', { area: { minX: 0, minY: 0, maxX: px, maxY: 20 } }, { alignment });
    // "AA" = 240 twips = 12 px; largura 40 px: sobra 28 px
    expect(xs(w(40, 'center'))[0]).toBe(280);
    expect(xs(w(41, 'center'))[0]).toBe(300); // 29 / 2 = 14,5 → 15
    expect(xs(w(40, 'right'))[0]).toBe(560);
  });

  it('justificado: floor(sobra / espaços) a cada espaço; a última linha do parágrafo fica à esquerda', () => {
    // 35 px = 700 twips: "AA AA " (540) e "AA"; sobra 160 com 1 espaço
    const l = layoutText(field('AA AA AA', { area: { minX: 0, minY: 0, maxX: 35, maxY: 20 } }, { alignment: 'justify' }), fakeEnvironment());
    expect(l.lines.map((x) => x.count)).toEqual([6, 2]);
    expect(l.glyphs[3]!.x).toBe(240 + 60 + 160);
    expect(l.glyphs[6]!.x).toBe(0);
  });

  it('Static com link: a letra que a família do 1º trecho não tem some sem ocupar lugar; link é sublinhado', () => {
    const f = sampleField({ area: { minX: 0, minY: 0, maxX: 100, maxY: 20 }, runs: [run({ characters: 'A', url: 'x' }), run({ characters: 'Z', url: 'x' }), run({ characters: 'B', url: 'x' })] });
    const l = layoutText(f, fakeEnvironment());
    expect(l.glyphs.map((g) => g.code)).toEqual([65, 66]);
    expect(l.glyphs[1]!.x).toBe(120);
    expect(l.underlines.map((u) => [u.x0, u.x1])).toEqual([[0, 120], [120, 220]]);
  });
});

describe('resolveTexts', () => {
  const doc = (e: ReturnType<typeof textElement>) => {
    const d = createDocument('t.fla');
    const t = d.timelines[0]!;
    return { ...d, timelines: [{ ...t, layers: t.layers.map((l, i) => (i === 0 ? { ...l, keyframes: [{ ...l.keyframes[0]!, elements: [e] }] } : l)) }] };
  };
  it('a área de cada Static horizontal vira a do layout; Dynamic e vertical ficam; sem mudança devolve o mesmo documento', () => {
    const env = fakeEnvironment();
    const st = textElement(field('AB', { autoExpand: true, area: { minX: 2, minY: 0, maxX: 99, maxY: 99 } }));
    const out = resolveTexts(doc(st), env);
    expect(out.timelines[0]!.layers[0]!.keyframes[0]!.elements[0]!.text!.area).toEqual({ minX: 2, minY: 0, maxX: 2 + 224 / 20, maxY: 10 });
    expect(resolveTexts(out, env)).toBe(out);
    const dyn = doc(textElement(field('AB', { textType: 'dynamic' })));
    expect(resolveTexts(dyn, env)).toBe(dyn);
    const vert = doc(textElement(field('AB', { orientation: 'verticalRightToLeft', autoExpand: true })));
    expect(resolveTexts(vert, env)).toBe(vert);
  });
});

describe('layout: índice, intervalo das linhas e a opção editing', () => {
  const narrow = (text: string, runOver: Partial<TextRun> = {}) => field(text, { area: { minX: 0, minY: 0, maxX: 20, maxY: 20 } }, runOver);

  it('cada letra leva a posição no texto e cada linha o intervalo [start, end) sem o \r', () => {
    const l = layoutText(field('AB\rA'), fakeEnvironment());
    expect(l.glyphs.map((g) => g.index)).toEqual([0, 1, 3]);
    expect(l.lines.map((x) => [x.start, x.end])).toEqual([[0, 2], [3, 4]]);
  });

  it('a quebra automática parte o intervalo na primeira letra da linha de baixo', () => {
    const l = layoutText(narrow('AAA AAA'), fakeEnvironment());
    expect(l.lines.map((x) => [x.start, x.end])).toEqual([[0, 4], [4, 7]]);
  });

  it('ascent e descent da linha: hhea arredondada por lado (10 px = 200 twips: 160 e 40)', () => {
    const l = layoutText(field('A'), fakeEnvironment());
    expect([l.lines[0]!.ascent, l.lines[0]!.descent]).toEqual([160, 40]);
  });

  it('o index conta a posição real em vários trechos', () => {
    const f = sampleField({ area: { minX: 0, minY: 0, maxX: 100, maxY: 20 }, runs: [run({ characters: 'AB' }), run({ characters: 'BA', size: 12 })] });
    expect(layoutText(f, fakeEnvironment()).glyphs.map((g) => g.index)).toEqual([0, 1, 2, 3]);
  });

  it('editing: o \r final ganha a linha vazia de baixo e a área cresce uma linha', () => {
    const f = field('A\r', { autoExpand: true });
    const plain = layoutText(f, fakeEnvironment());
    const edit = layoutText(f, fakeEnvironment(), { editing: true });
    expect(plain.lines).toHaveLength(1);
    expect(edit.lines).toHaveLength(2);
    expect([edit.lines[1]!.start, edit.lines[1]!.end]).toEqual([2, 2]);
    expect(edit.area.maxY).toBeGreaterThan(plain.area.maxY);
  });

  it('editing: o campo vazio tem a linha do 1º trecho e, se cresce, 6 px + 4 twips de largura', () => {
    const f = field('', { autoExpand: true });
    expect(layoutText(f, fakeEnvironment()).lines).toHaveLength(0);
    const edit = layoutText(f, fakeEnvironment(), { editing: true });
    expect(edit.lines).toHaveLength(1);
    expect(edit.area.maxX - edit.area.minX).toBe(124 / 20);
    expect(edit.area.maxY).toBe(10);
  });

  it('lineMetricsOf: ascent da fonte, lados da linha e a 1ª linha de base', () => {
    const m = lineMetricsOf(run(), fakeEnvironment());
    expect(m).toEqual({ ascentExact: 160, ascent: 160, descent: 40, firstBaseline: 160 });
    expect(lineMetricsOf(run({ postScript: 'Nada', face: 'Nada' }), fakeEnvironment()).ascentExact).toBe(180);
  });
});

describe('layout: campo rolável', () => {
  const area = { minX: 0, minY: 0, maxX: 100, maxY: 25 };
  const three = (over: Partial<TextField> = {}) => layoutText(field('A\rA\rA', { textType: 'dynamic', area, ...over }), fakeEnvironment());
  it('rolável não desenha as linhas que passam da altura; a lista de linhas fica inteira', () => {
    const plain = three();
    expect(plain.glyphs).toHaveLength(3);
    const scroll = three({ scrollable: true });
    expect(scroll.glyphs).toHaveLength(2);
    expect(scroll.lines.map((l) => l.count)).toEqual([1, 1, 0]);
    expect(scroll.lines).toHaveLength(3);
  });
  it('no Static o Scrollable é só dado: nada muda; a 1ª linha sempre aparece', () => {
    expect(three({ textType: 'static', scrollable: true }).glyphs).toHaveLength(3);
    expect(three({ scrollable: true, area: { ...area, maxY: 3 } }).glyphs).toHaveLength(1);
  });
});

describe('layout de um texto enorme', () => {
  it('newTextFieldWithText com 200.000 caracteres numa linha não estoura a pilha', () => {
    const env = fakeEnvironment();
    const attrs: TextToolAttributes = { ...TEXT_TOOL_FACTORY, face: 'Fake', size: 10 };
    const text = 'A'.repeat(200_000);
    // O MCP limita o texto a 10.000 caracteres, mas a Text da interface (colar) e o .fla passam pelo mesmo caminho.
    const el = newTextFieldWithText(attrs, '#000000', env, [0, 0], text);
    expect(el.text!.runs[0]!.characters).toHaveLength(200_000);
    // Cada A tem 6 px (600 por 1000 a 10 px) e a área leva a mesma folga do texto curto: a medida cresce com o texto, linha só.
    const short = newTextFieldWithText(attrs, '#000000', env, [0, 0], 'A'.repeat(100));
    expect(el.text!.area.maxX - 200_000 * 6).toBeCloseTo(short.text!.area.maxX - 100 * 6, 3);
    // O layout direto, sem a área que cresce: uma linha de 200.000 itens.
    const lines = layoutText(field('A'.repeat(200_000), { area: { minX: 0, minY: 0, maxX: 1e9, maxY: 20 } }), env).lines;
    expect(lines).toHaveLength(1);
    expect(lines[0]!.count).toBe(200_000);
  });
});
