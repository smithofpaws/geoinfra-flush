import { describe, expect, it } from 'vitest';
import { IDENTITY } from '../affine';
import type { Rgba } from '../color';
import { parseXml, type XmlElement } from '../xml';
import type { SvgNoteKind } from './svgImport';
import { computeStyle, INITIAL_SVG_STYLE, parseStyleSheet } from './svgStyle';
import { readSvgText, SVG_TEXT_CHARACTER_LIMIT, type SvgTextInput, type SvgTextRead } from './svgText';

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const noop = (): void => {};

interface Run {
  readonly result: SvgTextRead;
  /** "kind" ou "kind detail", na ordem em que as notas saíram. */
  readonly notes: string[];
  /** As propriedades de estilo ignoradas que a leitura avisou. */
  readonly ignored: string[];
  readonly input: SvgTextInput;
  readonly el: XmlElement;
}

/** O primeiro `text` do `xml` (dentro de um svg com `rootAttrs`), lido com a cor sólida e o estilo computado como o importador faz. */
function readText(xml: string, over: Partial<SvgTextInput> & { readonly rootAttrs?: string; readonly css?: string } = {}): Run {
  const parsed = parseXml(`<svg ${NS} ${over.rootAttrs ?? ''}>${xml}</svg>`);
  if (!parsed.ok) throw new Error(parsed.error.message);
  const find = (el: XmlElement): XmlElement | null => {
    for (const c of el.children) {
      if (c.kind !== 'element') continue;
      if (c.local === 'text') return c;
      const inner = find(c);
      if (inner) return inner;
    }
    return null;
  };
  const el = find(parsed.root)!;
  const rules = parseStyleSheet(over.css ?? '').rules;
  const notes: string[] = [];
  const ignored: string[] = [];
  const rootStyle = computeStyle(parsed.root, INITIAL_SVG_STYLE, rules, noop);
  // Os ancestrais do text entre o svg e ele (g): o estilo herdado passa por cada um.
  const chain: XmlElement[] = [];
  const climb = (node: XmlElement): boolean => {
    if (node === el) return true;
    for (const c of node.children) {
      if (c.kind === 'element' && climb(c)) {
        if (c !== el) chain.unshift(c);
        return true;
      }
    }
    return false;
  };
  climb(parsed.root);
  let parent = rootStyle;
  for (const g of chain) parent = computeStyle(g, parent, rules, noop);
  const style = computeStyle(el, parent, rules, (p) => ignored.push(p));
  const input: SvgTextInput = {
    style,
    ctm: IDENTITY,
    viewport: { width: 550, height: 400 },
    opacity: style.opacity,
    clips: [],
    preserve: false,
    styleOf: (child, from, quiet) => computeStyle(child, from, rules, quiet ? noop : (p) => ignored.push(p)),
    paint: (paint, fillOpacity, chainOpacity): Rgba | null => {
      if (paint.kind === 'none') return null;
      const base: Rgba = paint.kind === 'color' ? paint.rgba : { r: 10, g: 20, b: 30, a: 255 };
      return { ...base, a: Math.round(base.a * fillOpacity * chainOpacity) };
    },
    // Uma entrada por chamada; a contagem (quando passa de 1) vai no fim: "element tref x3".
    note: (kind: SvgNoteKind, detail?: string, count?: number) => notes.push(`${detail === undefined ? kind : `${kind} ${detail}`}${count !== undefined && count > 1 ? ` x${count}` : ''}`),
    characters: SVG_TEXT_CHARACTER_LIMIT,
    budget: null,
    memo: new Map(),
    ...over,
  };
  return { result: readSvgText(el, input), notes, ignored, input, el };
}

/** Os caracteres de cada trecho. */
const spansOf = (run: Run): string[] => run.result.text?.spans.map((s) => s.characters) ?? [];
/** O texto inteiro. */
const allOf = (run: Run): string => spansOf(run).join('');

describe('readSvgText: espaço em branco', () => {
  it('espaço em branco padrão: tab e fim de linha viram espaço, espaços seguidos viram um (também entre tspans), os do começo e do fim do text somem', () => {
    expect(allOf(readText('<text>  a\tb\n  c   d  </text>'))).toBe('a b c d');
    expect(allOf(readText('<text>a\r\nb</text>'))).toBe('a b');
    // O fim de linha e o tab viram espaço (não somem), e um depois do outro se juntam.
    expect(allOf(readText('<text>a&#10;&#10;b&#9;&#13;&#10;c</text>'))).toBe('a b c');
    // Entre elementos: o espaço depois de outro espaço some, mesmo em outro tspan.
    expect(spansOf(readText('<text>a <tspan> b</tspan> c</text>'))).toEqual(['a b c']);
    expect(spansOf(readText('<text>a <tspan fill="red"> b </tspan> c</text>'))).toEqual(['a ', 'b ', 'c']);
    // O começo e o fim do text, também dentro de um tspan.
    expect(allOf(readText('<text><tspan> a</tspan></text>'))).toBe('a');
    expect(allOf(readText('<text>a<tspan> </tspan></text>'))).toBe('a');
    expect(allOf(readText('<text>a <tspan>b </tspan></text>'))).toBe('a b');
    expect(allOf(readText('<text><tspan>  </tspan>  x</text>'))).toBe('x');
    // O nó que ficou vazio (o espaço do fim saiu) não vira trecho.
    expect(spansOf(readText('<text>a<tspan fill="red"> </tspan></text>'))).toEqual(['a']);
    // CDATA conta como texto.
    expect(allOf(readText('<text><![CDATA[  a  b  ]]></text>'))).toBe('a b');
    // Nenhum caractere: o text não entra, sem nota.
    for (const empty of ['<text/>', '<text>   </text>', '<text>\n\t\n</text>', '<text><tspan/></text>']) {
      const run = readText(empty);
      expect(run.result, empty).toMatchObject({ text: null, over: null });
      expect(run.notes, empty).toEqual([]);
    }
  });

  it('xml:space preserve no text, num ancestral ou só num tspan: tab e fim de linha viram espaço, nada se junta nem some; CRLF conta um', () => {
    expect(allOf(readText('<text xml:space="preserve">  a\t\tb\n c  </text>'))).toBe('  a  b  c  ');
    expect(allOf(readText('<text xml:space="preserve">a&#13;&#10;b&#10;&#10;c</text>'))).toBe('a b  c');
    // Herdado dos ancestrais do text no XML (quem chama diz) e o do próprio text vale mais.
    expect(allOf(readText('<g xml:space="preserve"><text> a  b </text></g>', { preserve: true }))).toBe(' a  b ');
    expect(allOf(readText('<text xml:space="default"> a  b </text>', { preserve: true }))).toBe('a b');
    // Só num tspan: ali nada se junta, fora dele continua o padrão.
    expect(allOf(readText('<text>a  <tspan xml:space="preserve">b  c</tspan>  d</text>'))).toBe('a b  c d');
    expect(allOf(readText('<text xml:space="preserve">a<tspan xml:space="default">  b  </tspan>c</text>'))).toBe('a b c');
    // Valor que não é nenhum dos dois: vale o de fora.
    expect(allOf(readText('<text xml:space="preserve">a<tspan xml:space="outro">  b</tspan></text>'))).toBe('a  b');
    // No preserve nenhum espaço some, nem no fim; só de espaços não entra.
    expect(allOf(readText('<text xml:space="preserve">a  </text>'))).toBe('a  ');
    expect(readText('<text xml:space="preserve">   </text>').result.text).toBeNull();
  });
});

describe('readSvgText: posições, trechos e cor', () => {
  it('x, y, dx e dy em lista: um valor por caractere, o tspan de dentro vence, o que falta vem do ancestral; par substituto conta um; lista inválida é ignorada', () => {
    const positions = (xml: string, over: Parameters<typeof readText>[1] = {}) => readText(xml, over).result.text?.positions;
    expect(positions('<text x="10 20 30" y="5">abc</text>')).toEqual([{ index: 0, x: 10, y: 5 }, { index: 1, x: 20 }, { index: 2, x: 30 }]);
    expect(positions('<text dx="5 6" dy="7">ab</text>')).toEqual([{ index: 0, dx: 5, dy: 7 }, { index: 1, dx: 6 }]);
    expect(positions('<text>ab</text>')).toEqual([]);
    // Separadores: espaço, vírgula, os dois.
    expect(positions('<text x="1,2 , 3">abc</text>')!.map((p) => p.x)).toEqual([1, 2, 3]);
    // O tspan de dentro vence, cada lista por si; o que ele não tem vem do ancestral.
    expect(positions('<text x="10 20 30 40" y="1 2 3 4">a<tspan x="200 300">bc</tspan>d</text>')).toEqual([
      { index: 0, x: 10, y: 1 },
      { index: 1, x: 200, y: 2 },
      { index: 2, x: 300, y: 3 },
      { index: 3, x: 40, y: 4 },
    ]);
    expect(positions('<text x="10 20 30 40">a<tspan x="200">bc</tspan>d</text>')!.map((p) => p.x)).toEqual([10, 200, 30, 40]);
    // O tspan conta os caracteres dele e dos descendentes, a partir do primeiro.
    expect(positions('<text>ab<tspan x="5 6 7">c<tspan x="9">de</tspan>f</tspan></text>')).toEqual([{ index: 2, x: 5 }, { index: 3, x: 9 }, { index: 4, x: 7 }]);
    // Par substituto conta um caractere (o índice guardado é o UTF-16).
    expect(positions('<text x="1 2 3">a😀b</text>')).toEqual([{ index: 0, x: 1 }, { index: 1, x: 2 }, { index: 3, x: 3 }]);
    // Lista com um valor inválido é ignorada inteira, sem nota; a de dentro, inválida, deixa a de fora valer.
    const bad = readText('<text x="10 abc 30" y="2 3">abc</text>');
    expect(bad.result.text?.positions).toEqual([{ index: 0, y: 2 }, { index: 1, y: 3 }]);
    expect(bad.notes).toEqual([]);
    expect(positions('<text x="1 2 3">a<tspan x="9 oi">bc</tspan></text>')!.map((p) => p.x)).toEqual([1, 2, 3]);
    // Unidades: em e ex pelo font-size do próprio elemento, % do viewport (550 × 400), px e número.
    expect(positions('<text font-size="20" x="1em 10% 3ex 4px 5">abcde</text>')!.map((p) => p.x)).toEqual([20, 55, 30, 4, 5]);
    expect(positions('<text font-size="20" y="1em"><tspan font-size="10" dy="2em" dx="25%">a</tspan></text>')).toEqual([{ index: 0, y: 20, dx: 137.5, dy: 20 }]);
    // Só os valores dos caracteres do elemento são lidos: milhões de valores num text curto.
    const t0 = performance.now();
    const many = readText(`<text x="${'1 '.repeat(1_000_000)}">abc</text>`);
    expect(many.result.text?.positions).toHaveLength(3);
    expect(performance.now() - t0).toBeLessThan(1000);
    // O que não existe (display none) não conta para o índice.
    expect(positions('<text x="1 2 3">a<tspan display="none">X</tspan>bc</text>')!.map((p) => [p.index, p.x])).toEqual([[0, 1], [1, 2], [2, 3]]);
  });

  it('D13 espaço Unicode (NBSP, EM SPACE, BOM, U+2028) numa lista não separa nada e não lança: a lista inválida é ignorada inteira, sem nota', () => {
    // Só o espaço ASCII, o tab, o fim de linha e a vírgula separam (como o Chromium; o avanço de página nem existe no XML): o resto fica dentro do valor, que não é número.
    for (const sep of [' ', ' ', '﻿', ' ']) {
      const name = `U+${sep.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`;
      const positions = (xml: string) => readText(xml).result.text?.positions;
      expect(positions(`<text x="10${sep}20" y="5">ab</text>`), `x ${name}`).toEqual([{ index: 0, y: 5 }]);
      expect(positions(`<text x="5" y="10${sep}20">ab</text>`), `y ${name}`).toEqual([{ index: 0, x: 5 }]);
      expect(positions(`<text dx="10${sep}20" dy="7">ab</text>`), `dx ${name}`).toEqual([{ index: 0, dy: 7 }]);
      expect(positions(`<text dx="3" dy="10${sep}20">ab</text>`), `dy ${name}`).toEqual([{ index: 0, dx: 3 }]);
      // O separador no começo da lista, depois do valor e logo antes de uma vírgula também não lançam.
      expect(() => readText(`<text x="${sep}10, 20${sep}">ab</text>`), `x nas pontas ${name}`).not.toThrow();
      // `rotate` com ângulo != 0 dá a nota; a lista inválida (separada pelo espaço Unicode) é ignorada, como a de x.
      const rotated = readText(`<text rotate="10${sep}20">ab</text>`);
      expect(rotated.notes, `rotate ${name}`).toEqual([]);
      expect(rotated.result.text?.positions, `rotate ${name}`).toEqual([]);
    }
    // O controle: os separadores de verdade, juntos.
    expect(readText('<text x="1\t2\n3 4,5">abcde</text>').result.text?.positions.map((p) => p.x)).toEqual([1, 2, 3, 4, 5]);
    expect(readText('<text rotate="10 20">ab</text>').notes).toEqual(['property rotate']);
  });

  it('tspan com posição própria começa outro pedaço; o text-anchor do pedaço é o do caractere que o começa', () => {
    const run = readText('<text text-anchor="middle" x="100" y="50">ab<tspan x="200" text-anchor="end">cd</tspan>e</text>');
    const text = run.result.text!;
    expect(text.chunks).toBe(2);
    expect(text.spans.map((s) => [s.characters, s.anchor])).toEqual([['ab', 'middle'], ['cd', 'end'], ['e', 'middle']]);
    expect(text.positions).toEqual([{ index: 0, x: 100, y: 50 }, { index: 2, x: 200 }]);
    // Sem posição absoluta fora do 1º caractere (nem dx e dy): um pedaço só.
    expect(readText('<text x="10" dx="5 5 5">abc</text>').result.text!.chunks).toBe(1);
    // x ou y absoluto começam pedaço; dx e dy não.
    expect(readText('<text y="1 2 3">abc</text>').result.text!.chunks).toBe(3);
    expect(readText('<text x="1" dy="2 3 4">abc</text>').result.text!.chunks).toBe(1);
    expect(readText('<text x="1 2 3 4"><tspan x="5">ab</tspan></text>').result.text!.chunks).toBe(2);
  });

  it('trechos: tspan com outra cor, peso, tamanho, itálico ou família vira outro trecho; trechos iguais seguidos se juntam; a vira tspan sem link', () => {
    const run = readText('<text font-family="Arial" fill="#112233">a<tspan fill="red">b</tspan><tspan font-weight="bold">c</tspan><tspan font-size="30">d</tspan><tspan font-style="italic">e</tspan><tspan font-family="Courier">f</tspan><tspan>g</tspan><tspan>h</tspan></text>');
    const spans = run.result.text!.spans;
    expect(spans.map((s) => s.characters)).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'gh']);
    expect(spans[0]).toMatchObject({ families: [{ name: 'Arial', generic: false }], size: 16, bold: false, italic: false, color: '#112233', letterSpacing: 0, kerning: true, anchor: 'start' });
    expect(spans[1]!.color).toBe('#ff0000');
    expect(spans[2]).toMatchObject({ bold: true, color: '#112233' });
    expect(spans[3]!.size).toBe(30);
    expect(spans[4]!.italic).toBe(true);
    expect(spans[5]!.families).toEqual([{ name: 'Courier', generic: false }]);
    // Peso 600 já é negrito; 500 não.
    expect(readText('<text font-weight="600">a<tspan font-weight="500">b</tspan></text>').result.text!.spans.map((s) => s.bold)).toEqual([true, false]);
    // Letter spacing e kerning também separam trechos (o do tspan de antes não passa para o irmão).
    expect(readText('<text>a<tspan letter-spacing="3">b</tspan><tspan font-kerning="none">c</tspan></text>').result.text!.spans.map((s) => [s.letterSpacing, s.kerning])).toEqual([[0, true], [3, true], [0, false]]);
    // Iguais seguidos se juntam, mesmo vindo de elementos diferentes.
    expect(spansOf(readText('<text>a<tspan>b</tspan>c<tspan fill="black">d</tspan></text>'))).toEqual(['abcd']);
    // `a` dentro do text é lido como tspan, sem link.
    const link = readText('<text>ir <a href="http://x" fill="blue">aqui</a> já</text>');
    expect(link.result.text!.spans.map((s) => [s.characters, s.color])).toEqual([['ir ', '#000000'], ['aqui', '#0000ff'], [' já', '#000000']]);
    expect(link.notes).toEqual([]);
  });

  it('cor: fill, fill-opacity e a opacity do text, dos contêineres e dos tspan num arredondamento; currentColor; fill none e visibility hidden ocupam lugar com alfa 0; display none não conta', () => {
    const colors = (xml: string, over: Parameters<typeof readText>[1] = {}): string[] => readText(xml, over).result.text!.spans.map((s) => s.color);
    expect(colors('<text fill="#336699">a</text>')).toEqual(['#336699']);
    expect(colors('<text>a</text>')).toEqual(['#000000']);
    expect(colors('<text fill="red" fill-opacity="0.5">a</text>')).toEqual(['#ff000080']);
    // A opacity do text e dos contêineres entra pela cadeia que quem chama monta (aqui 0,5) junto com a fill-opacity: um arredondamento só.
    expect(colors('<text fill="red" fill-opacity="0.5">a</text>', { opacity: 0.5 })).toEqual(['#ff000040']);
    expect(colors('<text fill="red" opacity="0.5">a</text>')).toEqual(['#ff000080']);
    // A opacity de cada tspan multiplica, de fora para dentro.
    expect(colors('<text fill="red" opacity="0.5">a<tspan opacity="0.5">b<tspan opacity="0.5">c</tspan></tspan></text>')).toEqual(['#ff000080', '#ff000040', '#ff000020']);
    expect(colors('<text fill="#0000ff80">a</text>')).toEqual(['#0000ff80']);
    // currentColor: a cor do elemento.
    expect(colors('<text color="blue" fill="currentColor">a<tspan color="lime">b</tspan></text>')).toEqual(['#0000ff']);
    expect(colors('<text color="blue">a<tspan fill="currentColor" color="lime">b</tspan></text>')).toEqual(['#000000', '#00ff00']);
    // fill none, fill-opacity 0 e visibility hidden ocupam lugar sem pintar.
    expect(colors('<text fill="none">a</text>')).toEqual(['#00000000']);
    expect(colors('<text fill="red" fill-opacity="0">a</text>')).toEqual(['#ff000000']);
    expect(colors('<text visibility="hidden" fill="red">a<tspan visibility="visible">b</tspan></text>')).toEqual(['#00000000', '#ff0000']);
    expect(allOf(readText('<text fill="none">abc</text>'))).toBe('abc');
    // O gradiente (e o que a leitura de fora resolve para uma cor) vem do `paint` de quem chama.
    expect(colors('<text fill="url(#g)">a</text>')).toEqual(['#0a141e']);
    // display none: os caracteres não existem.
    expect(spansOf(readText('<text>a<tspan display="none">XX</tspan>b</text>'))).toEqual(['ab']);
    expect(spansOf(readText('<text>a <tspan display="none"> </tspan> b</text>'))).toEqual(['a b']);
  });

  it('text vazio, só de espaços ou só de tamanho 0 não entra', () => {
    for (const xml of ['<text></text>', '<text> </text>', '<text font-size="0">abc</text>', '<text><tspan font-size="0">a</tspan></text>', '<text font-size="0"><tspan font-size="0px">a</tspan>b</text>']) {
      const run = readText(xml);
      expect(run.result.text, xml).toBeNull();
      expect(run.result.over, xml).toBeNull();
      expect(run.notes, xml).toEqual([]);
    }
    // Um trecho de tamanho 0 entre outros: o text entra com os dois trechos.
    const mixed = readText('<text font-size="0">a<tspan font-size="10">b</tspan></text>');
    expect(mixed.result.text!.spans.map((s) => [s.characters, s.size])).toEqual([['a', 0], ['b', 10]]);
  });
});

describe('readSvgText: notas, elementos que não entram e tetos', () => {
  it('textPath, tref e altGlyph vão para as notas, e o texto depois do textPath não entra; animate dentro do text também', () => {
    const run = readText('<text>ab<textPath href="#p">XX</textPath>cd</text>');
    expect(allOf(run)).toBe('ab');
    expect(run.notes).toEqual(['element textPath']);
    const tspanPath = readText('<text>a<tspan>b<textPath>XX</textPath>c</tspan>d</text>');
    expect(allOf(tspanPath)).toBe('ab');
    const other = readText('<text>a<tref href="#t">XX</tref><altGlyph>YY</altGlyph>b<animate/><title>t</title><desc>d</desc><g>z</g>c</text>');
    expect(allOf(other)).toBe('abc');
    expect(other.notes).toEqual(['element tref', 'element altGlyph', 'element animate']);
    // O que sobra do text com só textPath: nada, mas a nota sai.
    const only = readText('<text><textPath>XX</textPath></text>');
    expect(only.result.text).toBeNull();
    expect(only.notes).toEqual(['element textPath']);
  });

  it('as notas do fluxo saem uma vez por tipo, com a contagem, na ordem da 1ª aparição; a releitura repassa o mesmo', () => {
    const many = readText('<text>a<tref/>b<altGlyph/><tref/><tref/><animate/><altGlyph/>c</text>');
    expect(many.notes).toEqual(['element tref x3', 'element altGlyph x2', 'element animate']);
    // Muitas notas: no máximo uma entrada por tipo (tref, altGlyph, animate, animateMotion, animateTransform, set e textPath), nunca uma por elemento.
    const hostile = readText(`<text>a${'<tref/>'.repeat(10_000)}${'<set/>'.repeat(5_000)}</text>`);
    expect(hostile.notes).toEqual(['element tref x10000', 'element set x5000']);
    // A releitura (budget) repassa as mesmas entradas, sem cobrar delas do teto.
    const again = readText('<text>a<tref/><tref/></text>', { budget: 5 });
    expect(again.notes).toEqual(['element tref x2']);
    expect(again.result).toMatchObject({ over: null, spent: 0 });
  });

  it('writing-mode vertical no text: não entra, nota verticalText; no tspan não conta', () => {
    const run = readText('<text writing-mode="tb">abc</text>');
    expect(run.result).toMatchObject({ text: null, over: null });
    expect(run.notes).toEqual(['verticalText']);
    expect(readText('<text>a<tspan writing-mode="tb">b</tspan></text>').notes).toEqual([]);
    expect(allOf(readText('<text>a<tspan writing-mode="tb">b</tspan></text>'))).toBe('ab');
  });

  it('rotate, textLength e traço dão nota; o traço uma vez por text', () => {
    expect(readText('<text rotate="10">ab</text>').notes).toEqual(['property rotate']);
    expect(readText('<text>a<tspan rotate="0 5">bc</tspan></text>').notes).toEqual(['property rotate']);
    expect(readText('<text rotate="0">ab</text>').notes).toEqual([]);
    expect(readText('<text rotate="0 0">ab</text>').notes).toEqual([]);
    expect(readText('<text rotate="x">ab</text>').notes).toEqual([]);
    expect(readText('<text textLength="100">ab</text>').notes).toEqual(['property textLength']);
    expect(readText('<text>a<tspan textLength="5" lengthAdjust="spacing">b</tspan></text>').notes).toEqual(['property textLength']);
    expect(readText('<text stroke="red" stroke-width="2">a<tspan>b</tspan></text>').notes).toEqual(['textStroke']);
    expect(readText('<text stroke="red" stroke-width="0">a</text>').notes).toEqual([]);
    expect(readText('<text stroke="none">a</text>').notes).toEqual([]);
    // text-decoration e afins: as notas de propriedade vêm do estilo (computeStyle), uma por elemento que usa.
    expect(readText('<text text-decoration="underline">a</text>').ignored).toEqual(['text-decoration']);
  });

  it('teto de caracteres: o text que passa do que cabe não entra; os espaços que somem não contam', () => {
    expect(readText('<text>abcd</text>', { characters: 4 }).result).toMatchObject({ over: null, characters: 4 });
    const over = readText('<text>abcde</text>', { characters: 4 });
    expect(over.result).toEqual({ text: null, characters: 0, spent: 0, over: 'characters' });
    // Par substituto conta um.
    expect(readText('<text>😀😀😀</text>', { characters: 3 }).result.over).toBeNull();
    expect(readText('<text>😀😀😀😀</text>', { characters: 3 }).result.over).toBe('characters');
    // Depois do espaço em branco: 100 espaços seguidos são um (e somem no começo e no fim).
    expect(readText(`<text>a${' '.repeat(100)}b</text>`, { characters: 3 }).result).toMatchObject({ over: null, characters: 3 });
    // 30 MB de espaços leem em tempo linear (a montagem para no teto no modo preserve e junta no padrão).
    const t0 = performance.now();
    const spaces = ' '.repeat(30_000_000);
    expect(readText(`<text>a${spaces}b</text>`).result.characters).toBe(3);
    expect(readText(`<text xml:space="preserve">${spaces}</text>`).result.over).toBe('characters');
    expect(performance.now() - t0).toBeLessThan(8000);
    expect(SVG_TEXT_CHARACTER_LIMIT).toBe(100_000);
  });

  it('releitura: o texto depois do espaço em branco fica no memo, cada tspan gasta do teto de trabalho repetido e sem teto o text não entra', () => {
    const first = readText('<text>a<tspan>b</tspan><tspan>c</tspan> d</text>');
    expect(first.result).toMatchObject({ over: null, spent: 0, characters: 5 });
    expect(first.input.memo.has(first.el)).toBe(true);
    // A segunda leitura com o mesmo memo: o mesmo texto, gastando 2 (os dois tspan).
    const again = readSvgText(first.el, { ...first.input, budget: 10 });
    expect(again.spent).toBe(2);
    expect(again.text).toEqual(first.result.text);
    expect(again.characters).toBe(5);
    // Sem teto: não entra (nem gasta).
    expect(readSvgText(first.el, { ...first.input, budget: 1 })).toEqual({ text: null, characters: 0, spent: 0, over: 'repeat' });
    expect(readSvgText(first.el, { ...first.input, budget: 2 }).over).toBeNull();
    // O text sem tspan não gasta nada na releitura.
    const plain = readText('<text>abc</text>');
    expect(readSvgText(plain.el, { ...plain.input, budget: 0 })).toMatchObject({ over: null, spent: 0 });
    // O memo vale mesmo com o teto de caracteres menor depois: o text que não cabe mais não entra.
    expect(readSvgText(first.el, { ...first.input, characters: 4 }).over).toBe('characters');
  });

  it('nunca lança e é determinístico', () => {
    for (const xml of ['<text x="a b c" y=",,," dx="" dy=" ">xyz</text>', '<text><tspan><tspan><tspan>a</tspan></tspan></tspan></text>', '<text>a😀 b</text>']) {
      expect(() => readText(xml), xml).not.toThrow();
    }
    const xml = '<text x="1 2" y="3" font-size="12"><tspan dx="1" fill="red">a</tspan>b c </text>';
    expect(readText(xml).result).toEqual(readText(xml).result);
  });
});
