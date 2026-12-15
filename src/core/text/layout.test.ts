import { describe, expect, it } from 'vitest';
import { createDocument } from '../document';
import { fakeEnvironment, fakeEnvironmentOf, fakeFont, sampleField, sampleRun, textElement } from './fixtures';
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

describe('layout: fontes de símbolo', () => {
  // Symbol falsa (só a, b, A, B, espaço e * na tabela, ascent 1000 e descent 300 no Windows) e Times falsa (a, é, espaço).
  const symbolFont = fakeFont({ family: 'Symbol', symbol: true, familyClass: 0x0c03, serifStyle: 5, codePages: 0x80000000, advances: { 97: 700, 98: 650, 233: 900 }, win: [1000, 300] });
  const timesFont = fakeFont({ family: 'Times New Roman', advances: { 97: 450, 233: 440 } });
  const env = fakeEnvironmentOf([timesFont, symbolFont]);
  const times = (characters: string, over: Partial<TextRun> = {}): TextRun => run({ characters, face: 'Times New Roman', postScript: 'Times New Roman', ...over });
  const symbol = (characters: string, over: Partial<TextRun> = {}): TextRun => run({ characters, face: 'Symbol', postScript: 'Symbol', ...over });
  const area = (runs: TextRun[], over: Partial<TextField> = {}): TextField => sampleField({ area: { minX: 0, minY: 0, maxX: 100, maxY: 20 }, autoExpand: false, runs, ...over });
  const TIMES = 'Times New Roman.ttf#0';
  const SYMBOL = 'Symbol.ttf#0';

  it('letra que a fonte de símbolo não procura sai da substituta, com o avanço dela; a fonte de símbolo só entra na altura da linha quando desenha', () => {
    const l = layoutText(area([times('a'), symbol('a'), symbol('é')]), env);
    // a letra da tabela fica no Symbol (700 por 1000 a 10 px); o é (0xE9) não é procurado nele: Times New Roman, 440
    expect(l.glyphs.map((g) => [g.code, g.face, g.advance])).toEqual([[97, TIMES, 90], [97, SYMBOL, 140], [233, TIMES, 88]]);
    expect(l.glyphs.map((g) => g.substitute)).toEqual([undefined, undefined, 'Times New Roman']);
    expect(l.glyphs[2]!.x).toBe(90 + 140);
    // o Symbol que desenha sobe a linha: 1000 + 300 contra 800 + 200 da Times (10 px = 200 twips)
    expect(l.area.maxY).toBe((200 + 60) / 20);
    // só a substituta desenha o trecho em Symbol: a altura é a da Times
    const onlyAccent = layoutText(area([times('a'), symbol('é')]), env);
    expect(onlyAccent.area.maxY).toBe(10);
    expect(onlyAccent.glyphs.map((g) => g.face)).toEqual([TIMES, TIMES]);
    // negrito do trecho: a substituta leva o estilo (sem a face em negrito, o sintético)
    const bold = layoutText(area([symbol('é', { bold: true })]), env);
    expect(bold.glyphs[0]).toMatchObject({ face: TIMES, syntheticBold: true });
  });

  it('a letra sem glifo na fonte de símbolo nem na substituta fica no retângulo e a sem substituta (classe que não é de símbolo) desenha o glifo vazio da própria fonte', () => {
    // o ¥ (0xA5) não está na Times falsa: o retângulo dela (avanço 500)
    const l = layoutText(area([symbol('¥')]), env);
    expect(l.glyphs[0]).toMatchObject({ code: 0xa5, glyph: 0, face: TIMES, advance: 100, substitute: 'Times New Roman' });
    // fonte de símbolo sem substituta (classe 0, o Marlett): o glifo 0 da própria fonte
    const marlett = fakeFont({ family: 'Marlett', symbol: true, familyClass: 0, serifStyle: 0, codePages: 0x80000000, advances: { 97: 500 } });
    const alone = layoutText(area([run({ characters: 'é', face: 'Marlett', postScript: 'Marlett' })]), fakeEnvironmentOf([timesFont, marlett]));
    expect(alone.glyphs[0]).toMatchObject({ glyph: 0, face: 'Marlett.ttf#0' });
    expect(alone.glyphs[0]!.substitute).toBeUndefined();
    // sem a face da substituta lida (não está nos arquivos): como antes, a própria fonte
    const noTimes = layoutText(area([symbol('é')]), { ...env, files: new Map([[SYMBOL, symbolFont]]) });
    expect(noTimes.glyphs[0]).toMatchObject({ glyph: 0, face: SYMBOL });
  });

  it('Dynamic com Render as HTML desenha cada parágrafo na família do 1º trecho; a letra que a fonte de símbolo do próprio trecho não procura vai para a substituta e nunca é pulada', () => {
    const html = { textType: 'dynamic', renderAsHTML: true } as const;
    // Times primeiro: o "a" do trecho em Symbol sai da Times (90, não 140); o Z (que a Times não tem) desenha o retângulo dela, com o avanço dele (100), em vez de sumir; o é vai
    // para a substituta; o ¥ fica no retângulo da substituta
    const l = layoutText(area([times('a'), symbol('aZé¥')], html), env);
    expect(l.glyphs.map((g) => [g.code, g.face, g.glyph])).toEqual([[97, TIMES, 97], [97, TIMES, 97], [90, TIMES, 0], [233, TIMES, 233], [0xa5, TIMES, 0]]);
    expect(l.glyphs.map((g) => g.substitute)).toEqual([undefined, undefined, undefined, 'Times New Roman', 'Times New Roman']);
    expect(l.glyphs.map((g) => g.advance)).toEqual([90, 90, 100, 88, 100]);
    expect(l.glyphs[3]!.x).toBe(90 + 90 + 100);
    // Symbol primeiro: o trecho em Times sai do Symbol (a do Symbol, 140) e a letra que ele não procura vai para a substituta dele
    const first = layoutText(area([symbol('a'), times('a é')], html), env);
    expect(first.glyphs.map((g) => [g.code, g.face, g.substitute])).toEqual([[97, SYMBOL, undefined], [97, SYMBOL, undefined], [32, SYMBOL, undefined], [233, TIMES, 'Times New Roman']]);
    // cada parágrafo tem a sua família: o 2º começa em Times
    const two = layoutText(area([symbol('a\r'), times('a')], html), env);
    expect(two.glyphs.map((g) => g.face)).toEqual([SYMBOL, TIMES]);
    // sem HTML no Dynamic e no Static sem link cada trecho tem a sua fonte
    for (const own of [{ textType: 'dynamic', renderAsHTML: false } as const, {}]) {
      expect(layoutText(area([times('a'), symbol('a')], own), env).glyphs.map((g) => g.face)).toEqual([TIMES, SYMBOL]);
    }
  });

  it('Dynamic com Render as HTML: a letra sem glifo na família do 1º trecho desenha o retângulo da fonte com o avanço dele, ou o CJK quando a fonte japonesa a tem; o Static com link a pula', () => {
    const html = { textType: 'dynamic', renderAsHTML: true } as const;
    const gothic = fakeFont({ family: 'MS Gothic', advances: { 0x65e5: 1000 } });
    const cjkEnv = fakeEnvironmentOf([timesFont, symbolFont, gothic]);
    // "[" "Z" "]" em Times: o Z (sem glifo na Times) fica no retângulo, 100 de avanço a 10 px, e o "]" vem depois dele
    const rect = layoutText(area([times('a'), times('Z'), times('a')], html), env);
    expect(rect.glyphs.map((g) => [g.code, g.glyph, g.advance])).toEqual([[97, 97, 90], [90, 0, 100], [97, 97, 90]]);
    expect(rect.glyphs[2]!.x).toBe(90 + 100);
    // Times primeiro e o 日 no trecho seguinte: o fallback japonês o desenha (1000 por 1000 a 10 px = 200 twips), a substituta não se aplica
    const jp = layoutText(area([times('a'), times('日')], html), cjkEnv);
    expect(jp.glyphs.map((g) => [g.code, g.face, g.advance])).toEqual([[97, TIMES, 90], [0x65e5, 'MS Gothic.ttf#0', 200]]);
    // o mesmo trecho no Static com link: a letra que a Times não tem não aparece nem ocupa lugar
    const linked = layoutText(area([times('a', { url: 'x' }), times('Z', { url: 'x' }), times('a', { url: 'x' })]), env);
    expect(linked.glyphs.map((g) => g.code)).toEqual([97, 97]);
    expect(linked.glyphs[1]!.x).toBe(90);
  });

  it('medidas da linha pelo OS/2 do Windows quando ele difere da hhea (ascent 2048 em 2048, descent 0)', () => {
    // hhea 940 por 1000 (o Marlett tem 1920 por 2048 na hhea e 2048 no OS/2); a 10 px (200 twips): OS/2 200 e 0 contra hhea 188 e 40
    const font = fakeFont({ ascender: 940, win: [1000, 0] });
    const l = layoutText(area([run({ characters: 'A' })]), fakeEnvironment(font));
    expect(l.lines[0]).toMatchObject({ baseline: 200, ascent: 200, descent: 0 });
    expect(l.area.maxY).toBe(10);
    expect(lineMetricsOf(run(), fakeEnvironment(font))).toMatchObject({ ascent: 200, descent: 0 });
    // 2ª linha: o passo é (ascent + descent) × tamanho + entrelinha = 10 + 2 px
    expect(layoutText(area([run({ characters: 'A\rA' })]), fakeEnvironment(font)).lines.map((x) => x.baseline)).toEqual([200, 440]);
  });
});

describe('layout: família do 1º trecho do parágrafo', () => {
  // Arial (a = 500), Arial Bold (a = 560) e Times (a = 450) falsas; a 10 px (200 twips) o a tem 100, 112 e 90 twips.
  const arial = fakeFont({ family: 'Arial', postScript: 'ArialMT', advances: { 97: 500 } });
  const arialBold = fakeFont({ family: 'Arial', postScript: 'Arial-BoldMT', bold: true, advances: { 97: 560 } });
  const timesFont = fakeFont({ family: 'Times New Roman', postScript: 'TimesNewRomanPSMT', advances: { 97: 450 } });
  const env = fakeEnvironmentOf([arial, arialBold, timesFont]);
  const ARIAL = 'Arial.ttf#0';
  const ARIAL_BOLD = 'Arial Bold.ttf#0';
  const inArial = (characters: string, over: Partial<TextRun> = {}): TextRun => run({ characters, face: 'Arial', postScript: 'ArialMT', ...over });
  const inArialBold = (characters: string, over: Partial<TextRun> = {}): TextRun => run({ characters, face: 'Arial', postScript: 'Arial-BoldMT', bold: true, ...over });
  const inTimes = (characters: string, over: Partial<TextRun> = {}): TextRun => run({ characters, face: 'Times New Roman', postScript: 'TimesNewRomanPSMT', ...over });
  const area = (runs: TextRun[], over: Partial<TextField> = {}): TextField => sampleField({ area: { minX: 0, minY: 0, maxX: 100, maxY: 20 }, autoExpand: false, runs, ...over });
  const html = { textType: 'dynamic', renderAsHTML: true } as const;

  it('Dynamic com Render as HTML: o trecho em negrito ou itálico desenha na face de verdade da família do 1º trecho, sem estilo sintético', () => {
    const l = layoutText(area([inArial('a'), inArialBold('a')], html), env);
    expect(l.glyphs.map((g) => [g.face, g.syntheticBold, g.advance])).toEqual([[ARIAL, false, 100], [ARIAL_BOLD, false, 112]]);
    // o trecho de outra família também: a família é a do 1º trecho, o estilo é o dele
    const other = layoutText(area([inArial('a'), inTimes('a', { bold: true })], html), env);
    expect(other.glyphs.map((g) => [g.face, g.syntheticBold, g.advance])).toEqual([[ARIAL, false, 100], [ARIAL_BOLD, false, 112]]);
    // o 1º trecho em negrito e o seguinte normal: a família é Arial, o estilo do seguinte é o normal
    const reverse = layoutText(area([inArialBold('a'), inTimes('a')], html), env);
    expect(reverse.glyphs.map((g) => [g.face, g.syntheticBold, g.advance])).toEqual([[ARIAL_BOLD, false, 112], [ARIAL, false, 100]]);
    // o itálico que a família não tem fica sintético (só Arial normal e Bold instaladas)
    const italic = layoutText(area([inArial('a'), inArial('a', { italic: true })], html), env);
    expect(italic.glyphs[1]).toMatchObject({ face: ARIAL, syntheticItalic: true, syntheticBold: false });
  });

  it('Static com link mantém a face do 1º trecho e o estilo sintético sobre ela (o negrito do trecho não troca a face)', () => {
    const l = layoutText(area([inArial('a', { url: 'x' }), inArialBold('a', { url: 'x' })]), env);
    expect(l.glyphs.map((g) => [g.face, g.syntheticBold, g.advance])).toEqual([[ARIAL, false, 100], [ARIAL, true, 101]]);
  });

  it('escolha por letra com catálogo de 1500 faces: a face do trecho e a substituta saem de uma busca por trecho, não por letra', () => {
    // Symbol falsa (só a e b na tabela) e Times falsa (a, é); o resto do catálogo é de enchimento, com as leituras do nome contadas
    const symbolFont = fakeFont({ family: 'Symbol', postScript: 'SymbolMT', symbol: true, familyClass: 0x0c03, serifStyle: 5, codePages: 0x80000000, advances: { 97: 700, 98: 650 } });
    const times2 = fakeFont({ family: 'Times New Roman', postScript: 'TimesNewRomanPSMT', advances: { 97: 450, 233: 440 } });
    let reads = 0;
    const filler = Array.from({ length: 1500 }, (_, i) => {
      const info = { ...times2.info, file: `filler${i}.ttf` };
      for (const key of ['family', 'postScript'] as const) Object.defineProperty(info, key, { enumerable: true, get: () => (reads++, `Filler ${i}`) });
      return info;
    });
    const big = { ...fakeEnvironmentOf([times2, symbolFont]), catalog: [...filler, times2.info, symbolFont.info] };
    const letters = 20_000;
    const field2 = area([inTimes('a', { postScript: 'TimesNewRomanPSMT' }), run({ characters: 'é'.repeat(letters), face: 'Symbol', postScript: 'SymbolMT' })], html);
    const started = performance.now();
    const l = layoutText(field2, big);
    const ms = performance.now() - started;
    expect(l.glyphs).toHaveLength(letters + 1);
    expect(l.glyphs[letters]).toMatchObject({ code: 233, face: 'Times New Roman.ttf#0', substitute: 'Times New Roman' });
    // cada busca no catálogo lê o nome das 1500 faces: o texto inteiro faz só uma ou duas por trecho, nunca uma por letra
    expect(reads).toBeLessThan(40 * 1500);
    expect(ms).toBeLessThan(5000);
  });
});
