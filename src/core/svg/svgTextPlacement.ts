// A colocação do texto do SVG: o que a leitura (`svgText.ts`) tirou de cada `text` vira campos de texto Static do Flush. A fonte de cada trecho vem do catálogo (a que falta vai para
// a Font Mapping), os avanços vêm do `layoutText` (por isso o ambiente de fontes já com as faces lidas), as posições absolutas e o `text-anchor` do SVG 2 dão os pedaços, e os pedaços que o
// layout não reproduz viram campos separados. Puro e determinístico: nada lança e o que recebe não muda.
import { compose, translation, type Matrix } from '../affine';
import type { GroupElement } from '../document';
import { gridMatrix } from '../fixedMatrix';
import type { Box } from '../geometry';
import { emptyShape } from '../shape';
import { DEVICE_FONT_KIND, type TextField, type TextRun } from '../text/field';
import { cjkFallbackFace, faceKey, isCjk, resolveFace, type FontEnvironment } from '../text/fonts';
import { layoutText } from '../text/layout';
import type { FontFaceInfo } from '../text/sfnt';
import { clampFontSize, clampLetterSpacing, FONT_SIZE_RANGE, LETTER_SPACING_RANGE } from '../text/textProps';
import { boxInside, type ClipRegion } from './svgClip';
import { mergeSvgNotes, SVG_COORD_LIMIT, type SvgDrawing, type SvgItem, type SvgNote, type SvgNoteKind } from './svgImport';
import type { SvgFontFamily } from './svgStyle';
import type { SvgText, SvgTextSpan } from './svgText';

/** Letras com a posição natural do layout a até isto (px do documento) de onde o SVG as põe ficam no mesmo campo; mais longe, começam outro. */
export const SVG_TEXT_JOIN_TOLERANCE_PX = 0.25;

/** As famílias que cada palavra-chave genérica pede, na ordem: a primeira instalada vence (as padrões do Chromium no Windows e as de dispositivo do Linux). */
const SERIF = ['Times New Roman', 'Liberation Serif', 'DejaVu Serif'];
const SANS = ['Arial', 'Liberation Sans', 'DejaVu Sans'];
const MONO = ['Consolas', 'Courier New', 'Liberation Mono', 'DejaVu Sans Mono'];
export const SVG_GENERIC_FAMILIES: Readonly<Record<string, readonly string[]>> = {
  serif: SERIF,
  'sans-serif': SANS,
  monospace: MONO,
  cursive: ['Comic Sans MS'],
  fantasy: ['Impact'],
  'system-ui': ['Segoe UI', ...SANS],
  'ui-sans-serif': ['Segoe UI', ...SANS],
  'ui-serif': SERIF,
  'ui-monospace': MONO,
};

/** A fonte de dispositivo de uma palavra-chave genérica (a que o original desenha sem nenhuma família instalada). */
const DEVICE_OF: Readonly<Record<string, string>> = { serif: '_serif', 'ui-serif': '_serif', monospace: '_typewriter', 'ui-monospace': '_typewriter' };

/** O catálogo indexado uma vez pelo nome (minúsculo) de cada família que a face tem (ID 1, 16 e os locais): achar uma família é O(1). */
export type FontIndex = ReadonlyMap<string, readonly FontFaceInfo[]>;

export function indexCatalog(catalog: readonly FontFaceInfo[]): FontIndex {
  const index = new Map<string, FontFaceInfo[]>();
  for (const face of catalog) {
    const seen = new Set<string>();
    for (const name of [face.family, face.typographicFamily, face.localFamily, face.localTypographicFamily]) {
      if (name === undefined) continue;
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const list = index.get(key);
      if (list) list.push(face);
      else index.set(key, [face]);
    }
  }
  return index;
}

/** A fonte escolhida para um trecho; `missing` = o nome que não está instalado (a Font Mapping o desenha), null quando achou ou é de dispositivo. */
export interface SvgRunFont {
  readonly face: string;
  readonly postScript: string;
  readonly fontKind: number;
  readonly missing: string | null;
}

/**
 * A face da família `name` com o negrito e o itálico pedidos: entre as que têm o nome (por qualquer um dos nomes), as de `family` (ID 1) igual ao pedido vêm antes (a Arial Black tem a
 * família tipográfica Arial, mas `Arial` regular fica na Arial); a de mesmo negrito e itálico, senão a mais parecida (o mesmo itálico, depois o mesmo negrito).
 */
function pickFace(faces: readonly FontFaceInfo[], name: string, bold: boolean, italic: boolean): FontFaceInfo {
  const lower = name.toLowerCase();
  const own = faces.filter((f) => f.family.toLowerCase() === lower);
  const pool = own.length > 0 ? own : faces;
  const exact = pool.find((f) => f.bold === bold && f.italic === italic);
  if (exact) return exact;
  const score = (f: FontFaceInfo): number => Number(f.italic === italic) * 2 + Number(f.bold === bold);
  return [...pool].sort((a, b) => score(b) - score(a))[0]!;
}

export function runFontIn(index: FontIndex, families: readonly SvgFontFamily[], bold: boolean, italic: boolean): SvgRunFont {
  for (const family of families) {
    const names = family.generic ? (Object.hasOwn(SVG_GENERIC_FAMILIES, family.name) ? SVG_GENERIC_FAMILIES[family.name]! : []) : [family.name];
    for (const name of names) {
      const faces = index.get(name.toLowerCase());
      if (faces && faces.length > 0) {
        const face = pickFace(faces, name, bold, italic);
        return { face: face.family, postScript: face.postScript, fontKind: 0x40000000, missing: null };
      }
    }
  }
  // Nenhuma instalada: o primeiro nome da lista vira o PostScript que falta (a Font Mapping o desenha, como o de um .fla); o `*` do fim é a referência de símbolo de fonte, não faz parte do nome.
  const named = families.find((f) => !f.generic);
  if (named) {
    const name = named.name.replace(/\*+$/, '') || named.name;
    return { face: name, postScript: name, fontKind: 0x40000000, missing: name };
  }
  const device = families.length > 0 ? (DEVICE_OF[families[0]!.name] ?? '_sans') : '_sans';
  return { face: device, postScript: device, fontKind: DEVICE_FONT_KIND, missing: null };
}

/** A fonte de um trecho (D8) pelo catálogo: a primeira família da lista que está instalada (a genérica pela tabela `SVG_GENERIC_FAMILIES`); sem nenhuma, o nome que falta ou a fonte de dispositivo. */
export function svgRunFont(families: readonly SvgFontFamily[], bold: boolean, italic: boolean, catalog: readonly FontFaceInfo[]): SvgRunFont {
  return runFontIn(indexCatalog(catalog), families, bold, italic);
}

/** A fonte de cada trecho, memorizada por (lista, negrito, itálico): a lista herdada é a mesma de muitos trechos. */
function fontMemo(catalog: readonly FontFaceInfo[]): (families: readonly SvgFontFamily[], bold: boolean, italic: boolean) => SvgRunFont {
  const index = indexCatalog(catalog);
  const memo = new WeakMap<readonly SvgFontFamily[], Map<number, SvgRunFont>>();
  return (families, bold, italic) => {
    let byStyle = memo.get(families);
    if (!byStyle) memo.set(families, (byStyle = new Map()));
    const key = Number(bold) * 2 + Number(italic);
    let hit = byStyle.get(key);
    if (!hit) byStyle.set(key, (hit = runFontIn(index, families, bold, italic)));
    return hit;
  };
}

/** Os `text` do desenho: os do arquivo e os de cada Graphic. */
function forEachText(drawing: SvgDrawing, visit: (item: Extract<SvgItem, { kind: 'text' }>) => void): void {
  for (const item of drawing.items) if (item.kind === 'text') visit(item);
  for (const symbol of drawing.symbols) for (const item of symbol.items) if (item.kind === 'text') visit(item);
}

const hasCjk = (text: string): boolean => {
  for (const ch of text) if (isCjk(ch.codePointAt(0)!)) return true;
  return false;
};

/**
 * As faces que `placeSvgTexts` vai ler: a de cada trecho (pelo PostScript escolhido, ou a substituta da que falta) e o fallback CJK quando alguma letra o pede, sem repetir. O renderer as
 * carrega antes da colocação (o layout mede com os arquivos).
 */
export function svgTextFaces(drawing: SvgDrawing, env: FontEnvironment): readonly FontFaceInfo[] {
  const fontOf = fontMemo(env.catalog);
  const out = new Map<string, FontFaceInfo>();
  let cjk: FontFaceInfo | null | undefined;
  forEachText(drawing, ({ text }) => {
    for (const span of text.spans) {
      const font = fontOf(span.families, span.bold, span.italic);
      const face = resolveFace({ face: font.face, postScript: font.postScript, bold: span.bold, italic: span.italic }, env);
      if (face) out.set(faceKey(face.info), face.info);
      if (hasCjk(span.characters)) {
        cjk ??= cjkFallbackFace(env.catalog);
        if (cjk) out.set(faceKey(cjk), cjk);
      }
    }
  });
  return [...out.values()];
}

// ---- Um `text` em campos ----

/** O fator (unidade do campo = unidade do usuário × f) de um campo que começa num trecho de tamanho `s0`: o tamanho dele, na grade do original, fica exato; abaixo de 1/20 de ponto, a escala sozinha. */
function factorOf(s0: number, sigma: number): number {
  const size = clampFontSize(s0 * sigma);
  return size === null || size === 0 || s0 === 0 ? sigma : size / s0;
}

/** A área guardada antes do layout: o ponto de âncora cai em x = 0 do campo depois que a largura cresce prendendo a borda do alinhamento (`layoutText` centra `largura + 4 twips`). */
const GUARDED_AREA: Readonly<Record<'left' | 'center' | 'right', Box>> = {
  left: { minX: 0, minY: 0, maxX: 0, maxY: 0 },
  center: { minX: 0.1, minY: 0, maxX: 0.1, maxY: 0 },
  right: { minX: 0.2, minY: 0, maxX: 0.2, maxY: 0 },
};

const fieldOf = (runs: readonly TextRun[], area: Box): TextField => ({
  textType: 'static',
  area,
  autoExpand: true,
  orientation: 'horizontal',
  lineType: 'multiline',
  renderingMode: 'standard',
  antiAliasThickness: 0,
  antiAliasSharpness: 0,
  selectable: false,
  renderAsHTML: false,
  border: false,
  scrollable: false,
  name: '',
  variableName: '',
  maxCharacters: 0,
  embedRanges: [],
  embeddedCharacters: '',
  runs,
});

/** Onde a colocação põe as notas dela (somadas às da leitura no fim). */
type NoteSink = (kind: SvgNoteKind, detail?: string) => void;

/** O teto de trabalho do teste "o campo cabe nas regiões de recorte", um para a `placeSvgTexts` toda, em segmentos de região percorridos (~10 ns cada, uns 100 ms ao todo). */
const CLIP_TEST_WORK_LIMIT = 10_000_000;

/** O que ainda cabe do teto do teste de recorte. */
interface ClipWork {
  left: number;
}

function placeText(text: SvgText, env: FontEnvironment, fontOf: ReturnType<typeof fontMemo>, note: NoteSink, work: ClipWork): readonly GroupElement[] {
  const { ctm, spans } = text;
  const sigma = Math.sqrt(Math.abs(ctm.a * ctm.d - ctm.b * ctm.c));
  if (!(sigma >= 1e-6)) return [];
  const tolerance = SVG_TEXT_JOIN_TOLERANCE_PX / sigma;

  // Os caracteres (pontos de código), o trecho e o índice UTF-16 de cada um, e a posição dada a ele.
  const units: string[] = [];
  const spanOf: number[] = [];
  const index16: number[] = [];
  let u = 0;
  spans.forEach((span, k) => {
    for (const ch of span.characters) {
      units.push(ch);
      spanOf.push(k);
      index16.push(u);
      u += ch.length;
    }
  });
  const count = units.length;
  if (count === 0) return [];
  const given: (SvgText['positions'][number] | undefined)[] = new Array(count);
  {
    let at = 0;
    for (let i = 0; i < count && at < text.positions.length; i++) {
      if (text.positions[at]!.index === index16[i]) given[i] = text.positions[at++];
    }
  }
  const fonts = spans.map((s) => fontOf(s.families, s.bold, s.italic));
  if (fonts.some((f) => f.missing !== null)) note('missingFont');

  /** Um trecho como trecho do campo, no fator `f`; o corte por um dos limites do original (fora do 1º trecho do campo) conta `textClamped` quando `count` é verdadeiro. */
  const runOf = (k: number, characters: string, f: number, alignment: TextRun['alignment'], countClamps: boolean): TextRun => {
    const span: SvgTextSpan = spans[k]!;
    const font = fonts[k]!;
    const wantedSize = span.size * f;
    const wantedSpacing = span.letterSpacing * f;
    if (countClamps) {
      if (wantedSize > FONT_SIZE_RANGE[1] + 1e-9) note('textClamped');
      if (Math.abs(wantedSpacing) > LETTER_SPACING_RANGE[1] + 1e-9) note('textClamped');
    }
    return {
      characters,
      face: font.face,
      postScript: font.postScript,
      fontKind: font.fontKind,
      pitchFamily: 0,
      size: clampFontSize(wantedSize) ?? 0,
      bold: span.bold,
      italic: span.italic,
      fillColor: span.color,
      letterSpacing: clampLetterSpacing(wantedSpacing) ?? 0,
      lineSpacing: 2,
      alignment,
      indent: 0,
      leftMargin: 0,
      rightMargin: 0,
      autoKern: span.kerning,
      characterPosition: 'normal',
      rotation: false,
      url: '',
      target: '',
    };
  };

  // 1. Os avanços: o layout de todos os trechos como um campo que cresce, à esquerda, no fator do 1º trecho.
  const f0 = factorOf(spans[0]!.size, sigma);
  const everything: TextRun[] = [];
  {
    let from = 0;
    for (let i = 1; i <= count; i++) {
      if (i === count || spanOf[i] !== spanOf[from]) {
        everything.push(runOf(spanOf[from]!, units.slice(from, i).join(''), f0, 'left', false));
        from = i;
      }
    }
  }
  const advance16 = new Float64Array(u + 1);
  for (const glyph of layoutText(fieldOf(everything, GUARDED_AREA.left), env).glyphs) if (glyph.index <= u) advance16[glyph.index] = advance16[glyph.index]! + glyph.advance;
  const advance: number[] = units.map((ch, i) => {
    let twips = 0;
    for (let k = 0; k < ch.length; k++) twips += advance16[index16[i]! + k]!;
    return twips / 20 / f0;
  });

  // 2. A caneta: x e y absolutos trocam a posição, dx e dy somam, e ela anda o avanço de cada letra.
  const px: number[] = new Array(count);
  const py: number[] = new Array(count);
  const starts: boolean[] = new Array(count);
  {
    let [x, y] = [0, 0];
    for (let i = 0; i < count; i++) {
      const g = given[i];
      if (g?.x !== undefined) x = g.x;
      if (g?.y !== undefined) y = g.y;
      if (g?.dx !== undefined) x += g.dx;
      if (g?.dy !== undefined) y += g.dy;
      px[i] = x;
      py[i] = y;
      starts[i] = i === 0 || g?.x !== undefined || g?.y !== undefined;
      x += advance[i]!;
    }
  }

  // 3. A âncora de cada pedaço (SVG 2): o pedaço começa em A (o x da 1ª letra, com o dx dela) e desliza para que o começo, o meio ou o fim dele caia em A.
  const qx: number[] = new Array(count);
  const chunkOf: number[] = new Array(count);
  const chunkAnchor: SvgTextSpan['anchor'][] = [];
  const chunkPoint: [number, number][] = [];
  for (let i = 0, chunk = -1; i < count; ) {
    chunk++;
    let end = i + 1;
    while (end < count && !starts[end]) end++;
    const anchor = spans[spanOf[i]!]!.anchor;
    let [low, high] = [Infinity, -Infinity];
    for (let j = i; j < end; j++) {
      low = Math.min(low, px[j]!, px[j]! + advance[j]!);
      high = Math.max(high, px[j]!, px[j]! + advance[j]!);
    }
    const shift = anchor === 'start' ? px[i]! - low : anchor === 'middle' ? px[i]! - (low + high) / 2 : px[i]! - high;
    for (let j = i; j < end; j++) {
      qx[j] = px[j]! + shift;
      chunkOf[j] = chunk;
    }
    chunkAnchor.push(anchor);
    chunkPoint.push([px[i]!, py[i]!]);
    i = end;
  }

  // 4. As quebras: um campo novo onde a posição final não é a natural (depois da letra de antes), ou onde um pedaço ancorado (o dele ou o de antes) começa.
  const breaks: number[] = [0];
  for (let i = 1; i < count; i++) {
    const anchored = starts[i]! && (chunkAnchor[chunkOf[i]!] !== 'start' || chunkAnchor[chunkOf[i - 1]!] !== 'start');
    const off = Math.abs(qx[i]! - (qx[i - 1]! + advance[i - 1]!)) > tolerance || Math.abs(py[i]! - py[i - 1]!) > tolerance;
    if (anchored || off) breaks.push(i);
  }
  breaks.push(count);

  // 5. Cada campo: o alinhamento, a âncora, o fator, o layout e a matriz.
  const fields: GroupElement[] = [];
  /** A caixa de cada campo no documento, só quando há recorte de ancestral (a nota `textClip` sai depois do laço, de uma vez por `text`). */
  const boxes: Box[] = [];
  for (let b = 0; b + 1 < breaks.length; b++) {
    const [from, to] = [breaks[b]!, breaks[b + 1]!];
    const content = units.slice(from, to).join('');
    // O campo só de espaços não desenha nada; o de só tamanho 0 não ocupa lugar.
    if (!/[^ ]/.test(content) || spans.slice(spanOf[from]!, spanOf[to - 1]! + 1).every((s) => s.size === 0)) continue;
    // O campo que é exatamente um pedaço `middle` ou `end` vira center ou right, posto no ponto de âncora; qualquer outro, left no lugar da 1ª letra.
    const chunk = chunkOf[from]!;
    const whole = starts[from]! && chunkOf[to - 1] === chunk && (to === count || starts[to]!);
    const alignment: TextRun['alignment'] = whole && chunkAnchor[chunk] === 'middle' ? 'center' : whole && chunkAnchor[chunk] === 'end' ? 'right' : 'left';
    const [ax, ay] = alignment === 'left' ? [qx[from]!, py[from]!] : chunkPoint[chunk]!;
    const f = factorOf(spans[spanOf[from]!]!.size, sigma);
    const runs: TextRun[] = [];
    for (let i = from, start = from; i <= to; i++) {
      if (i === to || spanOf[i] !== spanOf[start]) {
        runs.push(runOf(spanOf[start]!, units.slice(start, i).join(''), f, alignment, true));
        start = i;
      }
    }
    const field = fieldOf(runs, GUARDED_AREA[alignment]);
    const layout = layoutText(field, env);
    const baseline = (layout.lines[0]?.baseline ?? 0) / 20;
    const matrix = gridMatrix(compose(compose(compose(ctm, translation(ax, ay)), { a: 1 / f, b: 0, c: 0, d: 1 / f, tx: 0, ty: 0 }), translation(0, -baseline)));
    if (![matrix.a, matrix.b, matrix.c, matrix.d].every((v) => Number.isFinite(v) && Math.abs(v) < 32768) || !(Math.abs(matrix.tx) <= SVG_COORD_LIMIT) || !(Math.abs(matrix.ty) <= SVG_COORD_LIMIT)) {
      note('range');
      continue;
    }
    // O recorte de um ancestral não corta o texto: o campo entra inteiro, e a nota diz quando a caixa dele sai de alguma região.
    if (text.clips.length > 0) boxes.push(deviceBox(layout.area, matrix));
    fields.push({ kind: 'group', shape: emptyShape(), elements: [], text: { ...field, area: layout.area }, matrix });
  }
  if (boxes.length > 0) for (let outside = fieldsOutside(boxes, text.clips, work); outside > 0; outside--) note('textClip');
  return fields;
}

/** A caixa da área do campo levada pela matriz (o menor retângulo alinhado aos eixos que contém os quatro cantos). */
function deviceBox(area: Box, m: Matrix): Box {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const [x, y] of [[area.minX, area.minY], [area.maxX, area.minY], [area.maxX, area.maxY], [area.minX, area.maxY]] as const) {
    xs.push(m.a * x + m.c * y + m.tx);
    ys.push(m.b * x + m.d * y + m.ty);
  }
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}

/** As regiões de cada lista de recortes sem as repetidas (o mesmo `clipPath` em dois níveis), por lista: os `text` irmãos compartilham a lista. */
const distinctRegions = new WeakMap<readonly ClipRegion[], readonly ClipRegion[]>();

/** A caixa cabe inteira em cada região? null = o teto de trabalho acabou antes de saber (e fica zerado: nenhum teste seguinte roda). */
function fitsRegions(box: Box, regions: readonly ClipRegion[], work: ClipWork): boolean | null {
  for (const region of regions) {
    const cost = region.segments + 1;
    if (work.left < cost) {
      work.left = 0;
      return null;
    }
    work.left -= cost;
    if (!boxInside(box, region)) return false;
  }
  return true;
}

/**
 * Quantos campos (as caixas no documento) saem de alguma região de recorte dos ancestrais. A caixa que junta todos os campos dentro de cada região diz que nenhum sai (custo: as regiões, uma
 * vez por `text`); senão cada campo é testado contra as regiões distintas, até o teto de trabalho, e o campo que o teto deixou sem teste conta como fora (a nota `textClip` é só um aviso).
 */
function fieldsOutside(boxes: readonly Box[], clips: readonly ClipRegion[], work: ClipWork): number {
  let regions = distinctRegions.get(clips);
  if (!regions) distinctRegions.set(clips, (regions = [...new Set(clips)]));
  const all = boxes.reduce((u, b) => ({ minX: Math.min(u.minX, b.minX), minY: Math.min(u.minY, b.minY), maxX: Math.max(u.maxX, b.maxX), maxY: Math.max(u.maxY, b.maxY) }));
  if (fitsRegions(all, regions, work) === true) return 0;
  // Um campo só: a caixa junta é a dele e o teste já disse.
  if (boxes.length === 1) return 1;
  let outside = 0;
  for (const box of boxes) if (fitsRegions(box, regions, work) !== true) outside++;
  return outside;
}

/**
 * Os campos de cada item `text` do desenho (nos do arquivo e em cada Graphic): a fonte de cada trecho, os avanços do layout, a âncora e as quebras dos pedaços e a matriz (D8 a D12). Devolve o
 * desenho com `fields` em cada item `text` e as notas desta fase (`missingFont`, `textClip`, `textClamped`, `range`) somadas às da leitura. Pura e determinística; um desenho sem `text` volta o mesmo.
 */
export function placeSvgTexts(drawing: SvgDrawing, env: FontEnvironment): SvgDrawing {
  let any = false;
  forEachText(drawing, () => (any = true));
  if (!any) return drawing;
  const fontOf = fontMemo(env.catalog);
  const counts = new Map<string, SvgNote>();
  const note: NoteSink = (kind, detail) => {
    const key = `${kind}\u0000${detail ?? ''}`;
    const had = counts.get(key);
    counts.set(key, had ? { ...had, count: had.count + 1 } : { kind, ...(detail !== undefined ? { detail } : {}), count: 1 });
  };
  const work: ClipWork = { left: CLIP_TEST_WORK_LIMIT };
  const place = (items: readonly SvgItem[]): readonly SvgItem[] => items.map((item) => (item.kind === 'text' ? { ...item, fields: placeText(item.text, env, fontOf, note, work) } : item));
  const items = place(drawing.items);
  const symbols = drawing.symbols.map((symbol) => ({ ...symbol, items: place(symbol.items) }));
  return { ...drawing, items, symbols, notes: mergeSvgNotes(drawing.notes, [...counts.values()]) };
}
