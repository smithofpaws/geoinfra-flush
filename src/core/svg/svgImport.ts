// A leitura do SVG: percorre a árvore do XML, aplica estilo e geometria e devolve os itens do que foi desenhado, mais as notas do que não foi lido (o painel Output).
// Cada elemento desenhado vira um Drawing Object, na ordem do arquivo; `g`, `a` e `svg` aninhado não viram grupos (o transform e o estilo deles vão para os filhos). O `use` do que é
// usado mais de uma vez (e todo `symbol`) vira uma instância de um Graphic; o `clipPath` corta a geometria pelo motor; a `mask` vira um Graphic com uma camada Mask. Puro e determinístico:
// o mesmo texto dá o mesmo resultado, e nada lança.
import { compose, invert, isIdentity, translation, type Matrix } from '../affine';
import { toColor, type Rgba } from '../color';
import type { GroupElement } from '../document';
import { gridMatrix } from '../fixedMatrix';
import { segmentBounds, type Box } from '../geometry';
import { MAX_STOPS, type Gradient } from '../gradient';
import { clampMiterLimit, clampThickness } from '../repaint';
import { emptyShape, gradientFill, HAIRLINE_THICKNESS, withStrokePaint, type Fill, type Shape, type Stroke } from '../shape';
import { attributeOf, decodeXmlBytes, parseXml, shown, textOf, XML_NS, xmlErrorText, type XmlElement, type XmlError } from '../xml';
import { clipRegionOf, cutShape, EMPTY_REGION, intersectRegions, regionOfSubpaths, regionsToCut, unionRegions, type ClipRegion } from './svgClip';
import {
  commandsBox,
  drawableShape,
  elementCommands,
  parseLength,
  parseTransform,
  pathSubpaths,
  pathSubpathsWithin,
  readLength,
  rectCommands,
  resolveLength,
  type PathCommand,
  type SvgSubpath,
  type Viewport,
  viewBoxMatrix,
} from './svgGeometry';
import { averageRampColor, gradientPeriods, hrefOf, paintServerTable, SVG_GRADIENT_PERIOD_LIMIT, stopReducer, svgGradientPaint, treeStyleTable, type PaintServer, type StopReducer, type SvgGradientNote, type SvgGradientUse, type SvgTree } from './svgGradient';
import { maskSilhouette } from './svgMask';
import { computeStyle, inheritedStyleKey, INITIAL_SVG_STYLE, parseStyleSheet, type CssRule, type SvgPaint, type SvgReference, type SvgStyle } from './svgStyle';
import { readSvgText, SVG_TEXT_CHARACTER_LIMIT, type SvgText } from './svgText';
import { APP_NAME } from '../packaging';

export type SvgNoteKind =
  | 'element'
  | 'paint'
  | 'missingPaint'
  | 'degenerate'
  | 'stops'
  | 'focal'
  | 'focalRadius'
  | 'periods'
  | 'dash'
  | 'property'
  | 'opacity'
  | 'nonUniformStroke'
  | 'clamped'
  | 'pathError'
  | 'zeroLength'
  | 'selector'
  | 'atRule'
  | 'stylesheet'
  | 'viewport'
  | 'range'
  | 'complex'
  | 'useTarget'
  | 'externalUse'
  | 'cycle'
  | 'nesting'
  | 'repeat'
  | 'missingClip'
  | 'missingMask'
  | 'maskApprox'
  | 'verticalText'
  | 'fontFace'
  | 'missingFont'
  | 'textPaint'
  | 'textStroke'
  | 'textClip'
  | 'textClamped'
  | 'textLimit';
/** Uma coisa que o arquivo tinha e não foi lida, com quantas vezes; `detail` é a tag ou a propriedade (no `cycle`: `use`, `clip-path` ou `mask`). */
export interface SvgNote {
  readonly kind: SvgNoteKind;
  readonly detail?: string;
  readonly count: number;
}

export const SVG_MAX_BYTES = 32 * 1024 * 1024;
/** Ponto do elemento fora de ±100000 px (ou não finito): o elemento não entra. */
export const SVG_COORD_LIMIT = 100000;
/**
 * Segmentos de um elemento depois da conversão: acima disso o elemento não entra, e a conversão para ao passar (a conta das regiões é quadrática no número de segmentos).
 * Medido no teto: um contorno de 2000 pontos com preenchimento e traço lê em 1,7 s e o pior que cabe (cúbicas de 100000 px que cruzam todas, 1968 segmentos) em 4,8 s.
 * Vale também para a região de um `clipPath` e para o conteúdo de uma `mask`.
 */
export const SVG_ELEMENT_SEGMENT_LIMIT = 2000;
/** Níveis de Graphic encaixados (instância dentro de Graphic, máscara dentro de máscara): acima disso o elemento não entra. */
export const SVG_NESTING_LIMIT = 16;
/** A árvore expandida (níveis do XML mais os saltos de `use`, `clipPath` e `mask`): acima disso o elemento não entra (a recursão do percurso fica limitada). */
export const SVG_TREE_DEPTH_LIMIT = 512;
/**
 * O trabalho repetido de uma leitura: cada elemento visitado de novo custa 1 e a conversão de novo dele custa `regionCost(segmentos)`; acabou, o elemento repetido não entra. Também gastam dele a remontagem
 * da região de um `clipPath` (outra matriz ou caixa), cada interseção de região com região (também na primeira montagem), a releitura do conteúdo de uma máscara (outra matriz ou caixa: a silhueta que
 * sai), cada corte que a região faz (`regionCost`), o corte da silhueta de uma máscara pela região de cada elemento e cada Graphic de máscara
 * (1 mais as arestas da silhueta que ele copia na Library): o que cresce com elementos × tamanho da região ou da silhueta. E cada conta repetida da caixa do `objectBoundingBox` (elemento e filho
 * percorrido: `enterBox`, `childrenBox`), que num DAG de `use` com tamanhos em % cresce em potência de 2.
 */
export const SVG_REPEAT_LIMIT = 200_000;
/**
 * O tamanho expandido que as instâncias de uma leitura somam (todas as listas juntas: a do arquivo, a de cada Graphic e a do embrulho de cada máscara). Cada forma pesa 1 e cada instância o peso
 * do Graphic dela (as formas que a árvore expandida dele tem); instância que passaria do teto não entra (nota `repeat`). `use` encaixados com vários `use` por nível crescem em potência (20 por nível,
 * 5 níveis: 3,2 milhões de formas em 3 KB de texto) e o documento expande cada instância (caixa, desenho, Desfazer): o teto é da leitura toda, não de cada lista, senão mil Graphics que instanciam o
 * mesmo Graphic grande somariam mil vezes o tamanho dele. O peso de um Graphic satura aqui: uma instância sozinha sempre cabe. Medido: ~13 µs por nó expandido no Import (cada forma de um Graphic
 * de uma forma só são 2 nós), então o teto gasta poucos segundos no pior caso.
 */
export const SVG_EXPANDED_LIMIT = 100_000;
/** O nome de um Graphic novo (o id do alvo) é cortado nisto. */
export const SVG_SYMBOL_NAME_LIMIT = 128;

const plural = (n: number, one: string): string => `${n} ${one}`;
/** Os textos do Output, em inglês como a interface; `count` é quantas vezes e `detail` a tag ou a propriedade. */
export const SVG_NOTE_TEXT: Readonly<Record<SvgNoteKind, (count: number, detail?: string) => string>> = {
  element: (n, tag) => `${plural(n, `<${tag ?? '?'}> element(s)`)} not imported.`,
  paint: (n) => `${plural(n, 'pattern or mesh paint(s)')} not imported (fallback color used when given).`,
  missingPaint: (n) => `${plural(n, 'paint(s)')} referring to a missing gradient (fallback color used when given).`,
  degenerate: (n) => `${plural(n, 'gradient(s)')} without area or out of range not applied (fallback color used when given).`,
  stops: (n) => `${plural(n, 'gradient(s)')} with more than ${MAX_STOPS} stops reduced to ${MAX_STOPS}.`,
  focal: (n) => `${plural(n, 'focal point(s)')} outside the gradient circle moved to its edge.`,
  focalRadius: (n) => `${plural(n, 'focal radius value(s)')} approximated.`,
  periods: (n) => `${plural(n, 'repeating gradient(s)')} with more than ${SVG_GRADIENT_PERIOD_LIMIT} repetitions replaced by their average color.`,
  dash: (n) => `${plural(n, 'dashed stroke(s)')} imported as solid strokes.`,
  property: (n, name) => `Property ${name ?? '?'} ignored on ${plural(n, 'element(s)')}.`,
  opacity: (n) => `${plural(n, 'opacity value(s)')} applied to each fill and stroke separately.`,
  nonUniformStroke: (n) => `${plural(n, 'stroke(s)')} under a non-uniform transform drawn with an even width.`,
  clamped: (n) => `${plural(n, 'stroke width or miter value(s)')} clamped to the ${APP_NAME} limits.`,
  pathError: (n) => `${plural(n, 'path(s)')} with invalid data imported up to the error.`,
  zeroLength: (n) => `${plural(n, 'zero-length subpath(s)')} not imported.`,
  selector: (n) => `${plural(n, 'CSS rule(s)')} with unsupported selectors ignored.`,
  atRule: (n) => `${plural(n, 'CSS at-rule(s)')} ignored.`,
  stylesheet: () => 'External style sheets are not read.',
  viewport: (n) => `${plural(n, 'viewport clip(s)')} not applied.`,
  range: (n) => `${plural(n, 'element(s)')} outside the drawing area not imported.`,
  complex: (n) => `${plural(n, 'element(s)')} with more than ${SVG_ELEMENT_SEGMENT_LIMIT} segments not imported.`,
  useTarget: (n) => `${plural(n, '<use> element(s)')} referring to a missing element not imported.`,
  externalUse: (n) => `${plural(n, '<use> element(s)')} referring to other files not imported.`,
  cycle: (n, what) => (what === 'clip-path' ? `${plural(n, 'clip-path reference(s)')} to themselves ignored.` : what === 'mask' ? `${plural(n, 'mask reference(s)')} to themselves ignored.` : `${plural(n, '<use> element(s)')} referring to themselves not imported.`),
  nesting: (n) => `${plural(n, 'element(s)')} nested too deep not imported.`,
  repeat: (n) => `${plural(n, 'element(s)')} repeated by <use> beyond the file limit not imported.`,
  missingClip: (n) => `${plural(n, 'clip-path reference(s)')} to a missing clipPath ignored.`,
  missingMask: (n) => `${plural(n, 'mask reference(s)')} to a missing mask ignored.`,
  maskApprox: (n) => `${plural(n, 'mask(s)')} with partial luminance or alpha approximated as fully on or off.`,
  verticalText: (n) => `${plural(n, 'vertical text element(s)')} not imported.`,
  fontFace: (n) => `${plural(n, '@font-face rule(s)')} ignored (embedded fonts are not imported).`,
  missingFont: (n) => `${plural(n, 'text element(s)')} use fonts that are not installed (drawn with the font mapping).`,
  textPaint: (n) => `${plural(n, 'text gradient paint(s)')} replaced by their average color.`,
  textStroke: (n) => `${plural(n, 'text stroke(s)')} not imported.`,
  textClip: (n) => `${plural(n, 'text field(s)')} not clipped by a clip path.`,
  textClamped: (n) => `${plural(n, 'font size or letter spacing value(s)')} clamped to the ${APP_NAME} limits.`,
  textLimit: (n) => `${plural(n, 'text element(s)')} beyond the ${SVG_TEXT_CHARACTER_LIMIT}-character limit not imported.`,
};

/**
 * Um item do grupo do arquivo ou de um Graphic: um Drawing Object, a instância do Graphic `symbols[symbol]` (a matriz já na grade de `gridMatrix`; null = identidade), ou um `text`: o que a
 * leitura tirou dele, sem fontes. `fields` (os campos de texto Static) só existem depois de `placeSvgTexts`; sem eles o item não vira nada.
 */
export type SvgItem =
  | { readonly kind: 'shape'; readonly shape: Shape }
  | { readonly kind: 'instance'; readonly symbol: number; readonly matrix: Matrix | null }
  | { readonly kind: 'text'; readonly text: SvgText; readonly fields?: readonly GroupElement[] };
/** Um Graphic novo da Library: o de um `use`/`symbol` (o conteúdo) ou o de uma `mask` (o conteúdo mascarado e a silhueta da camada Mask). */
export interface SvgSymbol {
  /** O id do alvo (`use`, `symbol`) ou da `mask`, ainda sem limpar; '' = sem id ("Symbol N"). */
  readonly name: string;
  readonly kind: 'use' | 'mask';
  /** `use`: o conteúdo; `mask`: o conteúdo mascarado. */
  readonly items: readonly SvgItem[];
  /** Só `mask`: a forma solta da camada Mask. */
  readonly silhouette?: Shape;
}
export interface SvgDrawing {
  /** O que vai no grupo do arquivo, de baixo para cima: Drawing Objects (em px do documento com a origem do SVG em (0, 0), na grade de twips) e instâncias. */
  readonly items: readonly SvgItem[];
  /** Os Graphics novos, cada um antes de quem o usa (`instance.symbol` sempre aponta para um índice anterior ao de quem o usa). */
  readonly symbols: readonly SvgSymbol[];
  /** As formas de `items`, na ordem, sem as instâncias: igual a `items` num arquivo sem `use` nem `mask`. */
  readonly objects: readonly Shape[];
  readonly notes: readonly SvgNote[];
}
export type SvgReadFailure = { readonly kind: 'xml'; readonly error: XmlError } | { readonly kind: 'root'; readonly name: string } | { readonly kind: 'size' };
export type SvgRead = { readonly ok: true; readonly drawing: SvgDrawing } | { readonly ok: false; readonly failure: SvgReadFailure };

const SVG_NS = 'http://www.w3.org/2000/svg';
const DRAWN = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon']);
const CONTAINERS = new Set(['g', 'a', 'svg', 'switch']);
/** Não lidos, com a nota `element`. */
const UNREAD = new Set(['image', 'foreignObject', 'animate', 'animateMotion', 'animateTransform', 'set']);
const isSvgElement = (el: XmlElement): boolean => el.ns === null || el.ns === SVG_NS;

/** As notas, na ordem em que cada tipo apareceu pela primeira vez (a tag ou a propriedade conta como outro tipo). */
class Notes {
  private readonly map = new Map<string, { kind: SvgNoteKind; detail?: string; count: number }>();
  add(kind: SvgNoteKind, detail?: string, count = 1): void {
    if (count <= 0) return;
    const key = `${kind}\u0000${detail ?? ''}`;
    const had = this.map.get(key);
    if (had) had.count += count;
    else this.map.set(key, { kind, ...(detail !== undefined ? { detail } : {}), count });
  }
  list(): SvgNote[] {
    return [...this.map.values()].map((n) => ({ kind: n.kind, ...(n.detail !== undefined ? { detail: n.detail } : {}), count: n.count }));
  }
}

/** O conteúdo de uma máscara sendo lido achatado: os segmentos já convertidos e se passou do teto (o conteúdo todo não entra). */
interface Flat {
  segments: number;
  over: boolean;
}

/** O que a leitura leva de um elemento para os filhos. */
interface Ctx {
  readonly style: SvgStyle;
  /** Do espaço do usuário do elemento para o documento (o espaço da conversão: no conteúdo de um Graphic, o do Graphic). */
  readonly ctm: Matrix;
  /** O viewport do sistema de coordenadas de dentro (as porcentagens). */
  readonly viewport: Viewport;
  /** O produto das `opacity` dos contêineres de fora (com a do próprio elemento, nos filhos). */
  readonly opacity: number;
  /** A lista que recebe os itens desenhados: a do arquivo ou a do Graphic em montagem. */
  readonly out: SvgItem[];
  /** As regiões de recorte em vigor, no espaço da conversão (as dos ancestrais e a do elemento): a forma desenhada é cortada por todas. */
  readonly clips: readonly ClipRegion[];
  /** Níveis de Graphic encaixados (0 no arquivo). */
  readonly graphics: number;
  /** Níveis da árvore expandida (XML mais os saltos de `use`, `clipPath` e `mask`). */
  readonly depth: number;
  /** Conteúdo de uma `mask`: `use` sempre no lugar, nenhuma instância, `mask` de dentro vira interseção. */
  readonly flat: Flat | null;
}

/** Um Graphic de `use` já montado: o índice em `symbols` (null = conteúdo vazio) e a parte linear da colocação do primeiro uso, em que o conteúdo foi convertido. */
interface GraphicEntry {
  readonly index: number | null;
  readonly linear: Matrix;
}

interface State {
  readonly notes: Notes;
  readonly sheet: readonly CssRule[];
  readonly tree: SvgTree;
  /** O estilo computado de um elemento pelos ancestrais no arquivo (o `use` herda o do `use`, mas o `clipPath`, a `mask` e o `symbol` sem uso herdam o do arquivo). */
  readonly styleOf: (el: XmlElement) => SvgStyle;
  /** Quantos `use` do arquivo apontam para cada elemento. */
  readonly useCount: ReadonlyMap<XmlElement, number>;
  /** Os servidores de pintura (gradientes) por id, memorizados. */
  readonly servers: (id: string) => PaintServer;
  /** As paradas do original dos gradientes (a redução, memorizada pelo conteúdo e com o teto de custo do arquivo). */
  readonly reduce: StopReducer;
  /** Os gradientes (por id) cujas notas já saíram: as notas por gradiente contam uma vez, na primeira vez que ele é usado. */
  readonly noted: Set<string>;
  readonly ignore: (property: string) => void;
  /** Os Graphics novos, na ordem em que ficaram prontos (cada um depois dos de dentro dele). Só `addSymbol` acrescenta. */
  readonly symbols: SvgSymbol[];
  /** A altura de cada Graphic de `symbols` (mesmo índice): 1 mais a maior dos Graphics que ele instancia. Quem reutiliza um Graphic pronto num nível mais fundo confere nível + altura (D6). */
  readonly heights: number[];
  /** O peso expandido de cada Graphic de `symbols` (mesmo índice): as formas da árvore expandida dele, a silhueta da Mask incluída, saturando em SVG_EXPANDED_LIMIT. */
  readonly weights: number[];
  /** O que as instâncias da leitura já somaram (o peso expandido de cada uma, em todas as listas): a instância que passaria de SVG_EXPANDED_LIMIT não entra. As formas contam no peso do Graphic, não aqui. */
  expanded: number;
  /** Os Graphics de `use` por alvo e chave (D4). */
  readonly graphics: Map<XmlElement, Map<string, GraphicEntry>>;
  /** Os alvos que já tiveram um Graphic montado (mesmo vazio): o `symbol` que não está aqui ganha o dele no fim da leitura (D5). */
  readonly made: Set<XmlElement>;
  /** As regiões de recorte por `clipPath` e (matriz, caixa, viewport), no máximo poucas por elemento. */
  readonly regions: Map<XmlElement, Map<string, ClipRegion | RegionFailure>>;
  /** Os `clipPath` que já tiveram uma região montada: a montagem seguinte (outra chave) gasta do teto de trabalho repetido (D7). */
  readonly assembled: Set<XmlElement>;
  /** As silhuetas (cortadas pela região) das máscaras por `mask` e (matriz, caixa, viewport). */
  readonly silhouettes: Map<XmlElement, Map<string, Silhouette>>;
  /** O conteúdo de cada máscara já lido e reduzido à silhueta, por `mask` e (matriz, caixa do conteúdo, viewport): ainda sem o corte pela região. */
  readonly maskContents: Map<XmlElement, Map<string, Silhouette>>;
  /** As caixas `objectBoundingBox` por elemento e viewport. */
  readonly boxes: Map<XmlElement, Map<string, Box | null>>;
  /** Os elementos em visita (contêiner, alvo de `use`, `clipPath` e `mask` em montagem): o que volta a pedir um deles é laço. */
  readonly active: Set<XmlElement>;
  /** Os elementos cuja caixa está sendo calculada (um `use` que volta a si mesmo não trava a conta). */
  readonly boxing: Set<XmlElement>;
  /** Os elementos cuja caixa já foi calculada alguma vez: a primeira conta é do arquivo, as outras (outro viewport, memória cheia) gastam do teto de trabalho repetido (`enterBox`). */
  readonly boxed: Set<XmlElement>;
  /** Acabou o teto de trabalho repetido no meio de uma conta de caixa: o que veio dela não vale e não fica guardado. Quem pediu a caixa (`boxFor`) lê e zera. */
  boxOver: boolean;
  /** Os elementos já visitados: a segunda visita custa do teto de trabalho repetido. */
  readonly visited: Set<XmlElement>;
  /** O que resta de SVG_REPEAT_LIMIT. */
  budget: number;
  /** As máscaras cuja nota `maskApprox` já saiu (uma por `mask`). */
  readonly maskNoted: Set<XmlElement>;
  /** As máscaras que já tiveram o conteúdo lido alguma vez: a leitura seguinte (outra matriz ou caixa) gasta do teto de trabalho repetido. */
  readonly maskRead: Set<XmlElement>;
  /** O que ainda cabe de SVG_TEXT_CHARACTER_LIMIT (cada `text`, também o relido por `use`, gasta os caracteres dele). */
  textCharacters: number;
  /** O texto de cada `text` depois do espaço em branco, guardado por elemento (a releitura por `use` não percorre o texto cru de novo). */
  readonly textMemo: Map<XmlElement, unknown>;
  /** O `xml:space` que vale dentro de cada ancestral de `text` já resolvido (o dele ou, sem ele, o herdado): cada ancestral tem os atributos varridos uma vez só. */
  readonly spaceMemo: Map<XmlElement, boolean>;
}

const det = (m: Matrix): number => m.a * m.d - m.b * m.c;

/** O peso expandido de uma lista de itens (e da silhueta da camada Mask, quando é a de um Graphic de máscara): forma 1, instância o peso do Graphic dela, texto o limite superior dos campos que pode dar; satura em SVG_EXPANDED_LIMIT. */
function weightOf(st: State, items: readonly SvgItem[], silhouette: boolean): number {
  let weight = silhouette ? 1 : 0;
  for (const item of items) weight += item.kind === 'instance' ? st.weights[item.symbol]! : item.kind === 'text' ? textWeight(item.text) : 1;
  return Math.min(weight, SVG_EXPANDED_LIMIT);
}

/** Os campos que um `text` pode dar, no máximo: o 1º e um por caractere com `x`, `y`, `dx` ou `dy` (`positions`). Os pedaços (`chunks`) não bastam: `dx`/`dy` por letra também quebram o campo (D10, passo 4), e sem valor a posição é a natural e não quebra. */
const textWeight = (text: SvgText): number => text.positions.length + 1;

/** Põe um Graphic novo em `symbols` (com a altura dele, de `heights`, e o peso, de `weights`) e devolve o índice. */
function addSymbol(st: State, symbol: SvgSymbol): number {
  let tallest = 0;
  for (const item of symbol.items) if (item.kind === 'instance') tallest = Math.max(tallest, st.heights[item.symbol]!);
  st.heights.push(1 + tallest);
  st.weights.push(weightOf(st, symbol.items, symbol.silhouette !== undefined));
  return st.symbols.push(symbol) - 1;
}

/** A instância de peso `weight` cabe (o que as instâncias da leitura já somaram mais `weight` não passa de SVG_EXPANDED_LIMIT)? Cabendo, o peso fica somado; senão, nada muda e sai a nota `repeat`. */
function charge(st: State, weight: number): boolean {
  if (st.expanded + weight > SVG_EXPANDED_LIMIT) {
    st.notes.add('repeat');
    return false;
  }
  st.expanded += weight;
  return true;
}

/** Os dois valores singulares da parte linear da matriz, o maior primeiro. */
function singularValues(m: Matrix): [number, number] {
  const sum = m.a * m.a + m.b * m.b + m.c * m.c + m.d * m.d;
  const d = Math.abs(det(m));
  const big = Math.sqrt((sum + Math.sqrt(Math.max(0, sum * sum - 4 * d * d))) / 2);
  return [big, big === 0 ? 0 : d / big];
}

/** A pintura de um elemento depois de resolvida: nada, uma cor (o alfa já com as opacidades, inteiro) ou um gradiente do original. */
type Resolved = { readonly kind: 'none' } | { readonly kind: 'color'; readonly rgba: Rgba } | { readonly kind: 'gradient'; readonly gradient: Gradient };
const NO_PAINT: Resolved = { kind: 'none' };

/** Onde a nota de um gradiente cai na lista do Output. */
const GRADIENT_NOTE: Readonly<Record<SvgGradientNote, readonly [SvgNoteKind, string?]>> = {
  stops: ['stops'],
  focal: ['focal'],
  focalRadius: ['focalRadius'],
  colorInterpolation: ['property', 'color-interpolation'],
};

/**
 * Resolve `fill` ou `stroke` de um elemento. A cor sólida leva o alfa vezes `opacity` (a do próprio `fill-opacity` ou `stroke-opacity`) vezes `chain` (o produto das `opacity`), arredondado uma
 * vez. `url(#id)` vai para os servidores de pintura: o gradiente vira o do original (as notas dele saem uma vez por id); `pattern`, malha e `hatch` (nota `paint`), o id que falta
 * (nota `missingPaint`) e o gradiente sem área (nota `degenerate`) dão a reserva do `url()`, ou nada; o gradiente sem paradas não pinta nada, nem a reserva (norma).
 */
function resolvePaint(paint: SvgPaint, opacity: number, chain: number, place: Omit<SvgGradientUse, 'opacity'>, st: State): Resolved {
  if (paint.kind === 'none') return NO_PAINT;
  if (paint.kind === 'color') return { kind: 'color', rgba: { r: paint.rgba.r, g: paint.rgba.g, b: paint.rgba.b, a: Math.round(paint.rgba.a * opacity * chain) } };
  const fallback = (): Resolved => (paint.fallback ? resolvePaint(paint.fallback, opacity, chain, place, st) : NO_PAINT);
  const server = st.servers(paint.id);
  if (server.kind !== 'gradient') {
    st.notes.add(server.kind === 'unsupported' ? 'paint' : 'missingPaint');
    return fallback();
  }
  const { paint: made, notes } = svgGradientPaint(server.def, { ...place, opacity: opacity * chain }, st.reduce);
  if (made.kind === 'degenerate') {
    st.notes.add('degenerate');
    return fallback();
  }
  if (made.kind === 'none') return NO_PAINT;
  if (made.kind === 'color') return { kind: 'color', rgba: made.rgba };
  // As notas do gradiente (não do uso) saem na primeira vez que ele aparece desenhado como gradiente.
  if (!st.noted.has(paint.id)) {
    st.noted.add(paint.id);
    for (const note of notes) st.notes.add(...GRADIENT_NOTE[note]);
  }
  return { kind: 'gradient', gradient: made.gradient };
}

/** Os períodos do Repeat ou do Reflect sobre `box` (a caixa do que a pintura cobre, no documento) acima do teto: a cor média da rampa, com a nota `periods` (D8). */
function cappedPeriods(paint: Resolved, box: Box | null, st: State): Resolved {
  if (paint.kind !== 'gradient' || paint.gradient.overflow === 'extend' || box === null || gradientPeriods(paint.gradient, box) <= SVG_GRADIENT_PERIOD_LIMIT) return paint;
  st.notes.add('periods');
  return { kind: 'color', rgba: averageRampColor(paint.gradient) };
}

/** A caixa dos segmentos convertidos de um elemento, no documento; null sem nenhum. */
function segmentsBox(subpaths: readonly SvgSubpath[]): Box | null {
  let box: Box | null = null;
  for (const sp of subpaths) {
    for (const seg of sp.segs) {
      const b = segmentBounds(seg);
      box = box ? { minX: Math.min(box.minX, b.minX), minY: Math.min(box.minY, b.minY), maxX: Math.max(box.maxX, b.maxX), maxY: Math.max(box.maxY, b.maxY) } : b;
    }
  }
  return box;
}

const grown = (b: Box, by: number): Box => ({ minX: b.minX - by, minY: b.minY - by, maxX: b.maxX + by, maxY: b.maxY + by });

/** O `Fill` de uma pintura resolvida; null = sem preenchimento. */
const fillOf = (paint: Resolved): Fill | null => (paint.kind === 'none' ? null : paint.kind === 'gradient' ? gradientFill(paint.gradient) : { color: toColor(paint.rgba) });

/** Algum ponto do elemento fora do limite (ou não finito) depois da matriz? Os raios dos arcos só precisam ser finitos. */
function outOfRange(commands: readonly PathCommand[], ctm: Matrix): boolean {
  const bad = (x: number, y: number): boolean => {
    const [px, py] = [ctm.a * x + ctm.c * y + ctm.tx, ctm.b * x + ctm.d * y + ctm.ty];
    return !(Math.abs(px) <= SVG_COORD_LIMIT && Math.abs(py) <= SVG_COORD_LIMIT);
  };
  for (const { op, args } of commands) {
    if (op === 'A') {
      if (!Number.isFinite(args[0]!) || !Number.isFinite(args[1]!) || !Number.isFinite(args[2]!) || bad(args[5]!, args[6]!)) return true;
    } else for (let k = 0; k + 1 < args.length; k += 2) if (bad(args[k]!, args[k + 1]!)) return true;
  }
  return false;
}

const attrTransform = (el: XmlElement): Matrix | null => {
  const text = attributeOf(el, 'transform');
  return text === undefined ? null : parseTransform(text);
};

// ---- Chaves e memórias ----

const matrixKey = (m: Matrix): string => `${m.a},${m.b},${m.c},${m.d},${m.tx},${m.ty}`;
const boxKey = (b: Box | null): string => (b ? `${b.minX},${b.minY},${b.maxX},${b.maxY}` : '-');
const viewportKey = (v: Viewport): string => `${v.width},${v.height}`;
/** Quantas entradas cada elemento guarda nas suas memórias (regiões e silhuetas podem ter milhares de segmentos: a memória fica limitada, e quem se repete em seguida acha). */
const MEMORY_PER_ELEMENT = 8;

function memoryOf<V>(table: Map<XmlElement, Map<string, V>>, el: XmlElement): Map<string, V> {
  let memory = table.get(el);
  if (!memory) table.set(el, (memory = new Map()));
  return memory;
}
function remember<V>(memory: Map<string, V>, key: string, value: V): V {
  if (memory.size >= MEMORY_PER_ELEMENT) memory.delete(memory.keys().next().value!);
  memory.set(key, value);
  return value;
}

// ---- A caixa do objeto (objectBoundingBox) ----

const unionBox = (a: Box | null, b: Box): Box => (a ? { minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) } : b);

/** A caixa de um `use` (que `objectBox` devolve com o `translate(x, y)` dele) no espaço onde esse `translate` já está somado na matriz (`offset`); sem `offset`, a mesma caixa. */
function unplaced(box: Box | null, offset: readonly [number, number] | null): Box | null {
  if (!box || !offset) return box;
  return { minX: box.minX - offset[0], minY: box.minY - offset[1], maxX: box.maxX - offset[0], maxY: box.maxY - offset[1] };
}

/** A caixa dos quatro cantos de `box` levados por `m`. */
function transformBox(box: Box, m: Matrix): Box {
  const corners: [number, number][] = [
    [box.minX, box.minY],
    [box.maxX, box.minY],
    [box.maxX, box.maxY],
    [box.minX, box.maxY],
  ];
  let out: Box | null = null;
  for (const [x, y] of corners) {
    const [px, py] = [m.a * x + m.c * y + m.tx, m.b * x + m.d * y + m.ty];
    out = unionBox(out, { minX: px, minY: py, maxX: px, maxY: py });
  }
  return out!;
}

/** O alvo de um `use`: o elemento do `href` (só o fragmento do próprio arquivo, no namespace do SVG); null se não há. */
function targetOfUse(el: XmlElement, st: State): XmlElement | null {
  const href = hrefOf(el);
  if (href === undefined || !href.startsWith('#')) return null;
  const target = st.tree.ids.get(href.slice(1));
  return target !== undefined && isSvgElement(target) ? target : null;
}

/** `x` e `y` de um `use` ou de um `svg` alvo, em unidades do viewport de fora; 0 sem eles. */
function offsetOf(el: XmlElement, viewport: Viewport): readonly [number, number] {
  return [parseLength(attributeOf(el, 'x'), 'x', viewport) ?? 0, parseLength(attributeOf(el, 'y'), 'y', viewport) ?? 0];
}

/** A caixa justa de um elemento no espaço do usuário dele (sem o `transform` dele), a do `objectBoundingBox`: a forma, ou a união dos filhos levados pelos `transform` deles (diferença aceita 6). Guardada por elemento e viewport. */
function objectBox(el: XmlElement, viewport: Viewport, st: State, hop: number): Box | null {
  const memory = memoryOf(st.boxes, el);
  const key = viewportKey(viewport);
  if (memory.has(key)) return memory.get(key)!;
  if (hop > SVG_TREE_DEPTH_LIMIT || st.boxing.has(el) || st.boxOver) return null;
  // A conta de um elemento que já teve a caixa calculada (outro viewport: o `use` de `symbol` sem viewBox com tamanho em % dá um por caminho) gasta do teto de trabalho repetido, a dos filhos também.
  const again = st.boxed.has(el);
  if (!enterBox(el, st)) return null;
  st.boxing.add(el);
  let box: Box | null = null;
  const name = el.local;
  if (DRAWN.has(name)) {
    const spec = elementCommands(el, viewport);
    box = spec ? commandsBox(spec.commands) : null;
  } else if (name === 'use') box = useBox(el, viewport, st, hop, again);
  else if (name === 'svg') {
    const place = svgViewport(el, viewport);
    const inside = place ? childrenBox(el, place.inner, st, hop, again) : null;
    box = inside && place ? transformBox(inside, place.matrix) : null;
  } else if (CONTAINERS.has(name)) box = childrenBox(el, viewport, st, hop, again);
  st.boxing.delete(el);
  // Acabou o teto no meio da conta: a caixa de um pedaço dos filhos não é a deste elemento, e não fica guardada.
  if (st.boxOver) return null;
  if (box && !Number.isFinite(box.minX + box.minY + box.maxX + box.maxY)) box = null;
  return remember(memory, key, box);
}

/** A primeira conta da caixa de um elemento é grátis (o custo do arquivo, como a primeira conversão); as outras gastam 1 do teto de trabalho repetido, e sem teto marcam `boxOver`. false = não calcula. */
function enterBox(el: XmlElement, st: State): boolean {
  if (!st.boxed.has(el)) {
    st.boxed.add(el);
    return true;
  }
  if (spend(st, 1)) return true;
  st.boxOver = true;
  return false;
}

/**
 * A caixa do `objectBoundingBox` de `el` com o aviso do teto: 'repeat' = acabou o teto de trabalho repetido no meio da conta (null seria "sem caixa", que deixa a máscara vazia e o recorte sem nada
 * em silêncio); quem recebe 'repeat' tira o elemento com a nota `repeat`.
 */
function boxFor(el: XmlElement, viewport: Viewport, st: State, hop: number): Box | null | 'repeat' {
  const box = objectBox(el, viewport, st, hop);
  if (!st.boxOver) return box;
  st.boxOver = false;
  return 'repeat';
}

/**
 * A união das caixas dos filhos que desenham (o `display: none` e `text`, `image` não contam), cada uma levada pelo `transform` do filho. `again` = a conta de `el` é uma repetição: cada filho
 * percorrido custa 1 do teto de trabalho repetido (os filhos já guardados também: o laço sobre um grupo grande refeito por mil viewports não sai de graça).
 */
function childrenBox(el: XmlElement, viewport: Viewport, st: State, hop: number, again: boolean): Box | null {
  let box: Box | null = null;
  const children = el.local === 'switch' ? [switchChoice(el)] : el.children;
  for (const child of children) {
    if (st.boxOver) return null;
    if (child === null || child.kind !== 'element' || !isSvgElement(child)) continue;
    if (!DRAWN.has(child.local) && !CONTAINERS.has(child.local) && child.local !== 'use') continue;
    if (again && !spend(st, 1)) {
      st.boxOver = true;
      return null;
    }
    if (!st.styleOf(child).display) continue;
    const inner = objectBox(child, viewport, st, hop + 1);
    if (!inner) continue;
    const t = attrTransform(child);
    box = unionBox(box, t ? transformBox(inner, t) : inner);
  }
  return box;
}

/** A caixa de um `use` no espaço dele: a do alvo levada por `translate(x, y)`, pela matriz do viewBox (`symbol` e `svg`) e pelo `transform` do alvo. `again`: ver `childrenBox`. */
function useBox(el: XmlElement, viewport: Viewport, st: State, hop: number, again: boolean): Box | null {
  const target = targetOfUse(el, st);
  if (!target || st.boxing.has(target)) return null;
  const [x, y] = offsetOf(el, viewport);
  let m = translation(x, y);
  if (target.local === 'symbol' || target.local === 'svg') {
    const size = useSize(el, target, viewport);
    const vb = size && viewBoxMatrix(attributeOf(target, 'viewBox'), attributeOf(target, 'preserveAspectRatio'), size);
    if (!vb) return null;
    // O `svg` alvo leva o x e o y dele, como o `svg` aninhado (o do `symbol` não é lido).
    if (target.local === 'svg') {
      const [sx, sy] = offsetOf(target, viewport);
      m = compose(m, translation(sx, sy));
    }
    // Os filhos do alvo percorridos de novo (já foram, ou o `use` já repete) custam do teto; `symbol` não passa por `objectBox`, então a marca é feita aqui.
    const targetAgain = again || st.boxed.has(target);
    st.boxed.add(target);
    st.boxing.add(target);
    const inside = childrenBox(target, vb.inner, st, hop + 1, targetAgain);
    st.boxing.delete(target);
    return inside && transformBox(inside, compose(m, vb.matrix));
  }
  if (!DRAWN.has(target.local) && !CONTAINERS.has(target.local) && target.local !== 'use') return null;
  const inside = objectBox(target, viewport, st, hop + 1);
  const t = attrTransform(target);
  if (t) m = compose(m, t);
  return inside && transformBox(inside, m);
}

/** O tamanho do viewport que um `use` dá ao `symbol` ou `svg` que ele usa: `width` e `height` do `use`, senão (só `svg`) os do próprio alvo, senão 100% do viewport; null = 0 ou negativo, não desenha. */
function useSize(use: XmlElement, target: XmlElement, viewport: Viewport): Viewport | null {
  const own = target.local === 'svg';
  const w = parseLength(attributeOf(use, 'width'), 'x', viewport) ?? (own ? parseLength(attributeOf(target, 'width'), 'x', viewport) : null) ?? viewport.width;
  const h = parseLength(attributeOf(use, 'height'), 'y', viewport) ?? (own ? parseLength(attributeOf(target, 'height'), 'y', viewport) : null) ?? viewport.height;
  return w > 0 && h > 0 ? { width: w, height: h } : null;
}

/** O viewport de um `svg` aninhado: o tamanho x e y dele, a matriz do viewBox (translate(x, y) já dentro dela) e o tamanho de dentro. null = não desenha. */
function svgViewport(el: XmlElement, viewport: Viewport): { readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly matrix: Matrix; readonly inner: Viewport } | null {
  const [x, y] = [parseLength(attributeOf(el, 'x'), 'x', viewport) ?? 0, parseLength(attributeOf(el, 'y'), 'y', viewport) ?? 0];
  const [w, h] = [parseLength(attributeOf(el, 'width'), 'x', viewport) ?? viewport.width, parseLength(attributeOf(el, 'height'), 'y', viewport) ?? viewport.height];
  if (!(w > 0) || !(h > 0)) return null;
  const box = viewBoxMatrix(attributeOf(el, 'viewBox'), attributeOf(el, 'preserveAspectRatio'), { width: w, height: h });
  return box ? { x, y, width: w, height: h, matrix: compose(translation(x, y), box.matrix), inner: box.inner } : null;
}

// ---- Regiões de recorte (D8, D9) ----

/** A região de um retângulo (o viewport) no espaço da conversão; null se algum canto passa do limite (nenhum recorte). */
function rectRegion(ctm: Matrix, x: number, y: number, width: number, height: number): ClipRegion | null {
  const commands = rectCommands(x, y, width, height);
  return outOfRange(commands, ctm) ? null : regionOfSubpaths(pathSubpaths(commands, ctm), 'nonzero');
}

const MUTE = (): void => {};
const NO_REFERENCE: SvgReference = { kind: 'none' };

/** Por que não há região: passou de SVG_ELEMENT_SEGMENT_LIMIT segmentos, a árvore expandida passou do teto, ou acabou o teto de trabalho repetido (a nota é a do mesmo nome). */
type RegionFailure = 'complex' | 'nesting' | 'repeat';

/**
 * O custo, em unidades do teto de trabalho repetido (D7), de montar uma região ou cortar uma forma por ela. Cada montagem de uma região que já foi montada antes (outra matriz ou caixa) e cada
 * corte que a caixa da forma não dispensa (`regionsToCut`) pagam isto: um clipPath grande aplicado a milhares de elementos de matrizes diferentes não multiplica o trabalho sem limite.
 * O custo real cresce com o quadrado dos segmentos (a fusão cruza todos com todos) e a unidade do teto vale uns 9 µs (SVG_REPEAT_LIMIT gasta ~1,8 s): medido, uma borda de 203 segmentos monta em
 * ~4 ms, de 403 em ~16 ms, de 703 em ~45 ms e de 1403 em ~130 ms (o corte da forma custa o mesmo que a montagem). `n + n² / 128` acompanha isso: 4 segmentos custam 4, 1403 custam 16,8 mil
 * (uma dúzia de elementos esgota o teto, uns 2 s no pior caso).
 */
const regionCost = (segments: number): number => segments + Math.ceil((segments * segments) / 128);

/** O custo de um Graphic de máscara: 1 mais as arestas da silhueta que ele leva (a cópia que fica no documento e no .nfl). */
const maskWrapCost = (silhouette: Shape): number => 1 + silhouette.edges.length;

/** Gasta `cost` do teto de trabalho repetido; false (e nada gasto) quando não cabe. */
function spend(st: State, cost: number): boolean {
  if (cost > st.budget) return false;
  st.budget -= cost;
  return true;
}

/**
 * A região de um `clipPath` (D8) aplicado a um elemento de matriz `ctm` e caixa `box`: a união dos filhos (`path`, as formas básicas e o `use` que aponta direto para uma), cada um pela
 * `clip-rule` dele, na matriz `ctm · [caixa] · transform do clipPath · transform do filho`; o `clip-path` de um filho o corta, o do próprio `clipPath` corta a união. Guardada por (matriz, caixa, viewport).
 * A primeira montagem de cada `clipPath` é grátis (o custo do arquivo); as outras (chave diferente) gastam do teto de trabalho repetido os segmentos convertidos e a conversão para no que resta.
 * 'complex' = a região passa de SVG_ELEMENT_SEGMENT_LIMIT segmentos; 'nesting' = a árvore expandida passou do teto; 'repeat' = acabou o teto de trabalho repetido (não fica guardado).
 */
function clipRegionFor(clipEl: XmlElement, ctm: Matrix, box: Box | null, viewport: Viewport, depth: number, st: State): ClipRegion | RegionFailure {
  const memory = memoryOf(st.regions, clipEl);
  const key = `${matrixKey(ctm)}|${boxKey(box)}|${viewportKey(viewport)}`;
  const had = memory.get(key);
  if (had !== undefined) return had;
  if (depth > SVG_TREE_DEPTH_LIMIT) return 'nesting';
  const repeated = st.assembled.has(clipEl);
  st.assembled.add(clipEl);
  if (repeated && st.budget <= 0) return 'repeat';
  st.active.add(clipEl);
  const work = { segments: 0 };
  const result = buildClipRegion(clipEl, ctm, box, viewport, depth, st, repeated, work);
  st.active.delete(clipEl);
  if (repeated) st.budget = result === 'repeat' ? 0 : Math.max(0, st.budget - regionCost(work.segments));
  return result === 'repeat' ? result : remember(memory, key, result);
}

function buildClipRegion(clipEl: XmlElement, ctm: Matrix, box: Box | null, viewport: Viewport, depth: number, st: State, repeated: boolean, work: { segments: number }): ClipRegion | RegionFailure {
  // O que cabe de segmentos nesta montagem: o teto do elemento, e na remontagem também o que resta do trabalho repetido.
  const room = repeated ? Math.min(SVG_ELEMENT_SEGMENT_LIMIT, st.budget) : SVG_ELEMENT_SEGMENT_LIMIT;
  const tooMany: RegionFailure = room < SVG_ELEMENT_SEGMENT_LIMIT ? 'repeat' : 'complex';
  // A ordem do Chromium (conferida): o `transform` do próprio `clipPath` fica por fora da caixa, `ctm · transform do clipPath · caixa · filho`.
  const own = attrTransform(clipEl);
  let base = own ? compose(ctm, own) : ctm;
  if (attributeOf(clipEl, 'clipPathUnits')?.trim() === 'objectBoundingBox') {
    const [w, h] = box ? [box.maxX - box.minX, box.maxY - box.minY] : [0, 0];
    if (!box || !(w > 0) || !(h > 0)) return EMPTY_REGION;
    base = compose(base, { a: w, b: 0, c: 0, d: h, tx: box.minX, ty: box.minY });
  }
  const clipStyle = st.styleOf(clipEl);
  const regions: ClipRegion[] = [];
  let segments = 0;

  /**
   * A interseção de duas regiões, gastando do teto de trabalho repetido (D7) também na primeira montagem: o corte de cada filho pela região inteira de outro `clipPath` cresce com o quadrado dos
   * segmentos (a fusão cruza todos com todos) e com o número de filhos, não importa quantas vezes o `clipPath` foi montado. null = não cabe no que resta.
   */
  const intersect = (a: ClipRegion, b: ClipRegion): ClipRegion | null => (spend(st, regionCost(a.segments + b.segments)) ? intersectRegions(a, b) : null);

  /**
   * O filho de forma (ou o alvo do `use`) na matriz `matrix` e no estilo `style`: a região dele pela clip-rule, cortada pelo `clip-path` dele. `cutSpace` = o espaço do usuário desse `clip-path` quando não é
   * `matrix` (o do `use` que o carrega: sem o `transform` do alvo, com o x e o y já somados; `offset` é esse x e y).
   */
  const add = (shapeEl: XmlElement, matrix: Matrix, style: SvgStyle, carrier: XmlElement, cutSpace?: { readonly space: Matrix; readonly offset: readonly [number, number] }): RegionFailure | null => {
    const spec = elementCommands(shapeEl, viewport);
    if (!spec || outOfRange(spec.commands, matrix)) {
      if (spec) st.notes.add('range');
      return null;
    }
    const { subpaths, over } = pathSubpathsWithin(spec.commands, matrix, room - segments);
    const converted = subpaths.reduce((sum, s) => sum + s.segs.length, 0);
    segments += converted;
    work.segments += converted;
    if (over || segments > room) return tooMany;
    let region = regionOfSubpaths(subpaths, style.clipRule);
    if (region.contour.length > 0 && style.clipPath.kind === 'url') {
      const cut = referencedRegion(style.clipPath.id, carrier, cutSpace?.space ?? matrix, viewport, depth + 1, st, cutSpace?.offset ?? null);
      if (typeof cut === 'string') return cut;
      if (cut !== null) {
        const crossed = intersect(region, cut);
        if (crossed === null) return 'repeat';
        region = crossed;
      }
    }
    regions.push(region);
    return null;
  };

  for (const child of clipEl.children) {
    if (child.kind !== 'element' || !isSvgElement(child)) continue;
    const name = child.local;
    if (name === 'text') {
      st.notes.add('element', 'text');
      continue;
    }
    if (!DRAWN.has(name) && name !== 'use') continue;
    const style = computeStyle(child, clipStyle, st.sheet, MUTE, viewport);
    if (!style.display || !style.visible) continue;
    const local = attrTransform(child);
    const matrix = local ? compose(base, local) : base;
    if (name !== 'use') {
      const failed = add(child, matrix, style, child);
      if (failed) return failed;
      continue;
    }
    // O `use` dentro do `clipPath` aponta direto para uma forma: x, y e o `transform` do alvo entram na matriz, e o alvo herda o estilo do `use`.
    const target = targetOfUse(child, st);
    if (!target || !DRAWN.has(target.local)) continue;
    const offset = offsetOf(child, viewport);
    const shapeStyle = computeStyle(target, style, st.sheet, MUTE, viewport);
    if (!shapeStyle.display || !shapeStyle.visible) continue;
    const targetLocal = attrTransform(target);
    const placed = compose(matrix, translation(offset[0], offset[1]));
    // O clip-path do `use` corta a região do alvo (o `use` é quem o carrega, no espaço dele: com o x e o y, sem o `transform` do alvo).
    const failed = add(target, targetLocal ? compose(placed, targetLocal) : placed, { ...shapeStyle, clipPath: style.clipPath }, child, { space: placed, offset });
    if (failed) return failed;
  }
  let region = unionRegions(regions);
  if (clipStyle.clipPath.kind === 'url' && region.contour.length > 0) {
    const cut = referencedRegion(clipStyle.clipPath.id, clipEl, ctm, viewport, depth + 1, st);
    if (typeof cut === 'string') return cut;
    if (cut !== null) {
      const crossed = intersect(region, cut);
      if (crossed === null) return 'repeat';
      region = crossed;
    }
  }
  return region.segments > room ? tooMany : region;
}

/**
 * A região do `clip-path="url(#id)"` de um elemento (ou de um filho de `clipPath`): null = a referência é ignorada (id que falta, ou laço), com a nota; senão a região, 'complex' ou 'nesting'.
 * `carrier` é o elemento que carrega o `clip-path` (a caixa do `objectBoundingBox` é a dele); `ctm` o espaço do usuário dele. `offset` = o `x` e o `y` do `use` já somados em `ctm`: a caixa do
 * `use` (`useBox`) os traz também, então sai deles aqui para não os contar duas vezes (`unplaced`).
 */
function referencedRegion(id: string, carrier: XmlElement, ctm: Matrix, viewport: Viewport, depth: number, st: State, offset: readonly [number, number] | null = null): ClipRegion | RegionFailure | null {
  const target = st.tree.ids.get(id);
  if (target === undefined || !isSvgElement(target) || target.local !== 'clipPath') {
    st.notes.add('missingClip');
    return null;
  }
  if (st.active.has(target)) {
    st.notes.add('cycle', 'clip-path');
    return null;
  }
  let box: Box | null = null;
  if (attributeOf(target, 'clipPathUnits')?.trim() === 'objectBoundingBox') {
    const boxed = boxFor(carrier, viewport, st, depth);
    // Acabou o teto de trabalho repetido na conta da caixa: sem caixa a região sairia vazia e o elemento sumiria em silêncio; ele sai com a nota `repeat`.
    if (boxed === 'repeat') return 'repeat';
    box = unplaced(boxed, offset);
  }
  return clipRegionFor(target, ctm, box, viewport, depth, st);
}

// ---- A silhueta da máscara (D10, D11) ----

/** A região x, y, width, height de uma `mask` no espaço de `ctm`: `maskUnits` objectBoundingBox (padrão: frações da caixa) ou userSpaceOnUse; padrão −10%, −10%, 120%, 120%. null = região sem área. */
function maskRegion(maskEl: XmlElement, ctm: Matrix, box: Box | null, viewport: Viewport): ClipRegion | null {
  const bounding = attributeOf(maskEl, 'maskUnits')?.trim() !== 'userSpaceOnUse';
  const read = (name: string, fallback: number, axis: 'x' | 'y'): number => {
    const length = readLength(attributeOf(maskEl, name)) ?? { value: fallback, percent: true };
    if (bounding) return length.percent ? length.value / 100 : length.value;
    return resolveLength(length, axis, viewport);
  };
  let [x, y, w, h] = [read('x', -10, 'x'), read('y', -10, 'y'), read('width', 120, 'x'), read('height', 120, 'y')];
  if (bounding) {
    if (!box) return null;
    const [bw, bh] = [box.maxX - box.minX, box.maxY - box.minY];
    [x, y, w, h] = [box.minX + x * bw, box.minY + y * bh, w * bw, h * bh];
  }
  if (!(w > 0) || !(h > 0) || !Number.isFinite(x + y + w + h)) return null;
  return rectRegion(ctm, x, y, w, h);
}

/** O que a leitura da silhueta devolve: a forma, ou por que não há (conteúdo grande demais, árvore funda demais, acabou o teto de trabalho repetido). */
interface Silhouette {
  readonly shape: Shape;
  readonly status: 'ok' | RegionFailure;
}

/**
 * A silhueta da `mask` sobre o elemento `carrier` de matriz `ctm` (D11; para o `use`, o `ctm` já leva o `translate(x, y)` dele e `offset` é esse x e y: ver `referencedRegion`): o conteúdo da máscara desenhado achatado (`use` no lugar, nenhuma instância, `mask` de dentro como interseção), a silhueta
 * binária dele e o corte pela região da máscara. O conteúdo é guardado por (matriz, caixa só se o conteúdo usa objectBoundingBox, viewport): mil elementos de caixas diferentes com a mesma máscara
 * leem o conteúdo uma vez e só cortam pela região de cada um. A silhueta cortada é guardada por (matriz, caixa, viewport). 'complex' = o conteúdo passou de SVG_ELEMENT_SEGMENT_LIMIT segmentos.
 */
function silhouetteFor(maskEl: XmlElement, carrier: XmlElement, ctm: Matrix, ctx: Ctx, st: State, offset: readonly [number, number] | null): Silhouette {
  const boxed = boxFor(carrier, ctx.viewport, st, ctx.depth);
  // Acabou o teto de trabalho repetido na conta da caixa: sem caixa a máscara sairia vazia sem aviso; o elemento sai com a nota `repeat` (e a silhueta não fica guardada).
  if (boxed === 'repeat') return { shape: emptyShape(), status: 'repeat' };
  const box = unplaced(boxed, offset);
  const memory = memoryOf(st.silhouettes, maskEl);
  const key = `${matrixKey(ctm)}|${boxKey(box)}|${viewportKey(ctx.viewport)}`;
  const had = memory.get(key);
  if (had) return had;
  if (ctx.depth > SVG_TREE_DEPTH_LIMIT) return { shape: emptyShape(), status: 'nesting' };
  const nothing: Silhouette = { shape: emptyShape(), status: 'ok' };
  const [w, h] = box ? [box.maxX - box.minX, box.maxY - box.minY] : [0, 0];
  const contentBounding = attributeOf(maskEl, 'maskContentUnits')?.trim() === 'objectBoundingBox';
  const region = maskRegion(maskEl, ctm, box, ctx.viewport);
  if (!region || region.contour.length === 0 || (contentBounding && (!box || !(w > 0) || !(h > 0)))) return remember(memory, key, nothing);

  const contents = memoryOf(st.maskContents, maskEl);
  const contentKey = `${matrixKey(ctm)}|${contentBounding ? boxKey(box) : '-'}|${viewportKey(ctx.viewport)}`;
  let content = contents.get(contentKey);
  if (!content) {
    // A primeira leitura do conteúdo de cada máscara é grátis (o custo do arquivo); as outras (outra matriz ou caixa) gastam do teto de trabalho repetido a silhueta que sai (`regionCost`: a fusão das
    // camadas cruza todas as arestas com todas), e sem teto o conteúdo nem é relido.
    const again = st.maskRead.has(maskEl);
    st.maskRead.add(maskEl);
    if (again && st.budget <= 0) return { shape: emptyShape(), status: 'repeat' };
    const flat: Flat = { segments: 0, over: false };
    const out: SvgItem[] = [];
    const inner: Ctx = {
      style: st.styleOf(maskEl),
      ctm: contentBounding ? compose(ctm, { a: w, b: 0, c: 0, d: h, tx: box!.minX, ty: box!.minY }) : ctm,
      viewport: ctx.viewport,
      opacity: 1,
      out,
      clips: [],
      graphics: ctx.graphics,
      depth: ctx.depth + 1,
      flat,
    };
    st.active.add(maskEl);
    for (const child of maskEl.children) if (child.kind === 'element') visit(child, inner, st);
    st.active.delete(maskEl);
    if (flat.over) content = { shape: emptyShape(), status: 'complex' };
    else {
      const { shape, approx } = maskSilhouette(
        out.flatMap((item) => (item.kind === 'shape' ? [item.shape] : [])),
        inner.style.maskType,
      );
      if (approx && !st.maskNoted.has(maskEl)) {
        st.maskNoted.add(maskEl);
        st.notes.add('maskApprox');
      }
      content = { shape, status: 'ok' };
      if (again) st.budget = Math.max(0, st.budget - regionCost(shape.edges.length));
    }
    remember(contents, contentKey, content);
  }
  if (content.status !== 'ok') return remember(memory, key, content);
  // O corte pela região de cada elemento (a caixa dele muda a região) percorre as arestas da silhueta inteira: gasta do teto de trabalho repetido, e sem teto a silhueta não sai (e não fica guardada).
  const cut = clipCharged(content.shape, [region], st, 2 * content.shape.edges.length);
  return cut === null ? { shape: emptyShape(), status: 'repeat' } : remember(memory, key, { shape: cut, status: 'ok' });
}

// ---- O desenho de um elemento ----

/** O Drawing Object de um elemento de forma, ou nada (e a nota do porquê, quando há). `ctx.opacity` já leva a `opacity` do próprio elemento; `again` = o elemento já foi visitado (o teto de trabalho repetido). */
function drawElement(el: XmlElement, ctx: Ctx, st: State, style: SvgStyle, again: boolean): void {
  if (!style.visible) return;
  if (ctx.flat?.over) return;
  const ctm = ctx.ctm;
  if (Math.abs(det(ctm)) < 1e-12) return;
  const spec = elementCommands(el, ctx.viewport);
  if (!spec) return;
  const chain = ctx.opacity;

  // A linha só tem traço; o resto tem preenchimento (o do subcaminho aberto fecha sozinho). As pinturas se resolvem antes da conversão: o elemento que depois sai por `range` ou `complex`
  // ainda conta a nota do gradiente (e a caixa justa, só para o objectBoundingBox, vem dos comandos, sem converter nada).
  const [wantFill, wantStroke] = [el.local === 'line' ? null : style.fill, style.strokeWidth > 0 ? style.stroke : null];
  const boxed = [wantFill, wantStroke].some((paint) => {
    const server = paint?.kind === 'server' ? st.servers(paint.id) : null;
    return server?.kind === 'gradient' && server.def.units === 'objectBoundingBox';
  });
  const place = { ctm, box: boxed ? commandsBox(spec.commands) : null, viewport: ctx.viewport };
  let fillPaint = wantFill ? resolvePaint(wantFill, style.fillOpacity, chain, place, st) : NO_PAINT;
  let strokePaint = wantStroke ? resolvePaint(wantStroke, style.strokeOpacity, chain, place, st) : NO_PAINT;
  if (fillPaint.kind === 'none' && strokePaint.kind === 'none') return;
  if (spec.error) st.notes.add('pathError');
  if (outOfRange(spec.commands, ctm)) {
    st.notes.add('range');
    return;
  }
  // A conversão para no teto (`over`): o `d` hostil não é convertido até o fim só para receber a nota. O elemento visitado de novo converte só com o que resta do teto de trabalho repetido.
  const limit = again ? Math.min(SVG_ELEMENT_SEGMENT_LIMIT, st.budget) : SVG_ELEMENT_SEGMENT_LIMIT;
  const { subpaths, over } = pathSubpathsWithin(spec.commands, ctm, limit);
  // Os segmentos depois da conversão; o que fecha o preenchimento de um subcaminho aberto também conta.
  const segments = subpaths.reduce((sum, s) => sum + s.segs.length + (fillPaint.kind !== 'none' && s.segs.length > 0 && !s.closed ? 1 : 0), 0);
  if (over || segments > limit) {
    st.notes.add(limit < SVG_ELEMENT_SEGMENT_LIMIT ? 'repeat' : 'complex');
    return;
  }
  // A reconversão custa o que a fusão do elemento custa (regionCost, quadrática nos segmentos), não só o número deles.
  if (again) {
    const cost = regionCost(segments);
    if (cost > st.budget) {
      st.notes.add('repeat');
      return;
    }
    st.budget -= cost;
  }
  if (!subpaths.every((s) => s.segs.every((q) => [q.a, q.c, q.b].every((p) => Math.abs(p[0]) <= SVG_COORD_LIMIT && Math.abs(p[1]) <= SVG_COORD_LIMIT)))) {
    st.notes.add('range');
    return;
  }
  if (ctx.flat) {
    // O conteúdo de uma máscara conta junto: mais de SVG_ELEMENT_SEGMENT_LIMIT segmentos no total e a máscara toda sai.
    ctx.flat.segments += segments;
    if (ctx.flat.segments > SVG_ELEMENT_SEGMENT_LIMIT) {
      ctx.flat.over = true;
      return;
    }
  }

  // Repeat e Reflect com períodos demais sobre o que o elemento pinta (o traço, com a meia espessura a mais) viram a cor média da rampa.
  const root = Math.sqrt(Math.abs(det(ctm)));
  const hairline = style.nonScaling && style.strokeWidth === 1;
  const raw = style.nonScaling ? style.strokeWidth : style.strokeWidth * root;
  const thickness = hairline ? HAIRLINE_THICKNESS : clampThickness(raw);
  if ([fillPaint, strokePaint].some((paint) => paint.kind === 'gradient' && paint.gradient.overflow !== 'extend')) {
    const drawn = segmentsBox(subpaths);
    fillPaint = cappedPeriods(fillPaint, drawn, st);
    strokePaint = cappedPeriods(strokePaint, drawn && grown(drawn, thickness / 2), st);
  }

  const fill = fillOf(fillPaint);
  let stroke: Stroke | null = null;
  if (strokePaint.kind !== 'none') {
    const [big, small] = singularValues(ctm);
    if (!style.nonScaling && big - small > 1e-6 * big) st.notes.add('nonUniformStroke');
    const miterLimit = clampMiterLimit(style.miterlimit);
    if ((!hairline && Math.abs(thickness - raw) > 0.005 + 1e-9) || miterLimit !== style.miterlimit) st.notes.add('clamped');
    if (style.dashed) st.notes.add('dash');
    const ink = fillOf(strokePaint)!;
    stroke = withStrokePaint({ color: ink.color, thickness, cap: style.linecap === 'butt' ? 'none' : style.linecap, join: style.linejoin, miterLimit }, ink);
    // Dentro de um Graphic o traço que não escala (`vector-effect`) leva Scale None: a instância esticada não o engrossa.
    if (ctx.graphics > 0 && style.nonScaling) stroke = { ...stroke, scale: 'none' };
    st.notes.add('zeroLength', undefined, subpaths.filter((s) => s.zeroLength).length);
  }
  // A opacity que vale aqui é o produto da cadeia (o contêiner conta): o Chromium compõe o grupo uma vez, o Flush põe o alfa em cada um dos dois.
  if (chain < 1 && fill && stroke) st.notes.add('opacity');

  let shape = drawableShape(subpaths, fill, style.fillRule, stroke);
  if (shape.edges.length > 0 && ctx.clips.length > 0) {
    const cut = clipCharged(shape, ctx.clips, st, 0);
    if (cut === null) {
      st.notes.add('repeat');
      return;
    }
    shape = cut;
  }
  if (shape.edges.length > 0) ctx.out.push({ kind: 'shape', shape });
}

/**
 * O corte da forma pelas regiões (`clipShape`) com a conta do teto de trabalho repetido: cada região que a caixa da forma não dispensa (`regionsToCut`) custa `regionCost`, mais `extra` (o que o corte
 * percorre da própria forma, quando isso importa: o corte da silhueta de uma máscara por uma região pequena leva ~2 unidades por aresta). Não cabendo, null e nada é cortado: quem chamou dá a nota
 * `repeat` e o elemento não entra.
 */
function clipCharged(shape: Shape, regions: readonly ClipRegion[], st: State, extra: number): Shape | null {
  if (shape.edges.length === 0) return shape;
  if (regions.some((r) => r.contour.length === 0)) return emptyShape();
  const pending = regionsToCut(shape, regions);
  if (pending.length === 0) return shape;
  if (!spend(st, pending.reduce((sum, r) => sum + regionCost(r.segments) + extra, 0))) return null;
  return cutShape(shape, pending);
}

// ---- O texto ----

/** A caixa unitária: o gradiente do texto é resolvido nela (a caixa do texto só existe depois das fontes) e vira a cor média da rampa. */
const UNIT_BOX: Box = { minX: 0, minY: 0, maxX: 1, maxY: 1 };

/**
 * `xml:space` do ancestral mais perto do `text` no XML (o `default` e o que falta valem false). A subida para no primeiro ancestral já resolvido e o valor vale para todos os que ela
 * percorreu (nenhum deles tem `xml:space` próprio, senão a subida teria parado nele): sem isso, cada `text` varreria os atributos de todos os ancestrais (raiz com n atributos e n `text` custava n²).
 */
function inheritedSpace(el: XmlElement, st: State): boolean {
  const walked: XmlElement[] = [];
  let preserve = false;
  for (let at = st.tree.parents.get(el); at !== undefined; at = st.tree.parents.get(at)) {
    const known = st.spaceMemo.get(at);
    if (known !== undefined) {
      preserve = known;
      break;
    }
    walked.push(at);
    const value = attributeOf(at, 'space', XML_NS)?.trim();
    if (value === 'preserve' || value === 'default') {
      preserve = value === 'preserve';
      break;
    }
  }
  for (const at of walked) st.spaceMemo.set(at, preserve);
  return preserve;
}

/**
 * O `text` (D2): a leitura de `readSvgText` (estilo, espaço em branco, trechos, posições) vira um item `text`, na ordem do arquivo entre os Drawing Objects. O `ctx` já leva o estilo, a matriz e a
 * opacidade do próprio `text` e os recortes dos ancestrais. Os caracteres gastam do teto da leitura toda e a releitura (`again`) gasta do teto de trabalho repetido.
 */
function drawText(el: XmlElement, ctx: Ctx, st: State, style: SvgStyle, again: boolean): void {
  let gradientNoted = false;
  const result = readSvgText(el, {
    style,
    ctm: ctx.ctm,
    viewport: ctx.viewport,
    opacity: ctx.opacity,
    clips: ctx.clips,
    preserve: inheritedSpace(el, st),
    styleOf: (child, parent, quiet) => computeStyle(child, parent, st.sheet, quiet ? MUTE : st.ignore, ctx.viewport),
    paint: (paint, fillOpacity, chain) => {
      const done = resolvePaint(paint, fillOpacity, chain, { ctm: ctx.ctm, box: UNIT_BOX, viewport: ctx.viewport }, st);
      if (done.kind === 'none') return null;
      if (done.kind === 'color') return done.rgba;
      if (!gradientNoted) {
        gradientNoted = true;
        st.notes.add('textPaint');
      }
      return averageRampColor(done.gradient);
    },
    note: (kind, detail, count) => st.notes.add(kind, detail, count),
    characters: st.textCharacters,
    budget: again ? st.budget : null,
    memo: st.textMemo,
  });
  st.textCharacters -= result.characters;
  if (again) st.budget -= result.spent;
  if (result.over === 'characters') st.notes.add('textLimit');
  else if (result.over === 'repeat') st.notes.add('repeat');
  else if (result.text) ctx.out.push({ kind: 'text', text: result.text });
}

/** O `switch` escolhe o primeiro filho elemento sem `requiredExtensions` e com `systemLanguage` ausente ou contendo "en". */
function switchChoice(el: XmlElement): XmlElement | null {
  for (const child of el.children) {
    if (child.kind !== 'element' || (child.ns !== null && child.ns !== SVG_NS)) continue;
    if (attributeOf(child, 'requiredExtensions') !== undefined) continue;
    const languages = attributeOf(child, 'systemLanguage');
    if (languages !== undefined && !languages.split(',').some((l) => /^en(?:-|$)/i.test(l.trim()))) continue;
    return child;
  }
  return null;
}

/** Os filhos elemento de `el`, cada um visitado em `ctx`. */
function visitChildren(el: XmlElement, ctx: Ctx, st: State): void {
  for (const child of el.children) if (child.kind === 'element') visit(child, ctx, st);
}

/** O contêiner (`g`, `a`, `svg` aninhado, `switch`): o estilo e a matriz dele valem para os filhos. O `ctx` já leva o estilo, a matriz, a opacidade e os recortes do próprio contêiner. */
function enter(el: XmlElement, ctx: Ctx, st: State): void {
  let next = ctx;
  if (el.local === 'svg') {
    // Novo viewport: x, y, width, height, viewBox e preserveAspectRatio, e o recorte dele quando o overflow recorta (D9).
    const place = svgViewport(el, ctx.viewport);
    if (!place) return;
    const region = ctx.style.overflowClips ? rectRegion(compose(ctx.ctm, translation(place.x, place.y)), 0, 0, place.width, place.height) : null;
    next = { ...ctx, ctm: compose(ctx.ctm, place.matrix), viewport: place.inner, clips: region ? [...ctx.clips, region] : ctx.clips };
  }
  if (el.local === 'switch') {
    const chosen = switchChoice(el);
    if (chosen) visit(chosen, next, st);
  } else visitChildren(el, next, st);
}

// ---- use e symbol (D2 a D6) ----

/** A conversão de um alvo de `use`: um `symbol` ou `svg` entra como contêiner (o viewport já posto em `ctx`), o resto é visitado (o `transform` e o estilo dele valem). */
function runTarget(target: XmlElement, targetStyle: SvgStyle | null, ctx: Ctx, st: State): void {
  st.active.add(target);
  if (targetStyle) visitChildren(target, { ...ctx, style: targetStyle, opacity: ctx.opacity * targetStyle.opacity }, st);
  else visit(target, ctx, st);
  st.active.delete(target);
}

/** O que é preciso para montar o Graphic de um alvo (D4). */
interface GraphicSpec {
  readonly target: XmlElement;
  /** O espaço do alvo (depois do viewBox) para o documento da conversão do chamador. */
  readonly place: Matrix;
  /** O viewport de dentro do alvo (as porcentagens dos filhos). */
  readonly inner: Viewport;
  /** O estilo posto no alvo: o do `use` (ou, num `symbol` sem uso, o dos ancestrais dele). */
  readonly style: SvgStyle;
  /** O estilo do próprio `symbol` ou `svg` alvo (já herdado do `style`); null nos outros alvos. */
  readonly targetStyle: SvgStyle | null;
  /** O produto das `opacity` até o `use` (a do alvo vai em `targetStyle`). */
  readonly opacity: number;
  /** O retângulo do viewport no espaço do alvo (x, y, w, h), quando o `overflow` recorta; null = não recorta. */
  readonly clipRect: readonly [number, number, number, number] | null;
}

/**
 * O Graphic de um alvo (D4): a chave é (alvo, viewport de dentro, retângulo de recorte, parte herdada do estilo, produto das opacidades); a primeira vez que a chave aparece o conteúdo é convertido
 * com a parte linear de `place` (o Graphic fica na escala do primeiro uso, registro na origem) e guardado. A matriz da instância é `gridMatrix(place · L⁻¹)`. null = nada a desenhar (conteúdo vazio, colocação
 * singular, nota `nesting`); 'range' = a matriz passa do limite (o chamador dá a nota). Um Graphic sem instância (o `symbol` sem uso, D5) passa `place` e ignora a matriz.
 */
function graphicFor(spec: GraphicSpec, ctx: Ctx, st: State): { readonly index: number; readonly matrix: Matrix | null } | null | 'range' {
  const { place } = spec;
  if (![place.a, place.b, place.c, place.d, place.tx, place.ty].every(Number.isFinite)) return null;
  const table = memoryOf(st.graphics, spec.target);
  const key = [viewportKey(spec.inner), spec.clipRect ? spec.clipRect.join(',') : '-', inheritedStyleKey(spec.style), spec.opacity].join('|');
  let entry = table.get(key);
  if (!entry) {
    // L com determinante que some: nada desenhado (lembrado, para os outros usos da mesma chave).
    const linear: Matrix = { a: place.a, b: place.b, c: place.c, d: place.d, tx: 0, ty: 0 };
    if (!(Math.abs(det(linear)) >= 1e-12)) return null;
    if (ctx.graphics + 1 > SVG_NESTING_LIMIT) {
      st.notes.add('nesting');
      return null;
    }
    const items: SvgItem[] = [];
    const region = spec.clipRect ? rectRegion(linear, ...spec.clipRect) : null;
    const inner: Ctx = { style: spec.style, ctm: linear, viewport: spec.inner, opacity: spec.opacity, out: items, clips: region ? [region] : [], graphics: ctx.graphics + 1, depth: ctx.depth + 1, flat: null };
    runTarget(spec.target, spec.targetStyle, inner, st);
    const index = items.length > 0 ? addSymbol(st, { name: attributeOf(spec.target, 'id') ?? '', kind: 'use', items }) : null;
    entry = { index, linear };
    // O mapa de chaves de um alvo não é limitado como as outras memórias: cada chave é um Graphic que fica no documento.
    table.set(key, entry);
    st.made.add(spec.target);
  }
  if (entry.index === null) return null;
  // O Graphic pronto leva os níveis dele para onde é reutilizado: nível de quem o instancia mais a altura dele não passa do teto (o que acabou de nascer aqui já passa: cada nível de dentro foi conferido).
  if (ctx.graphics + st.heights[entry.index]! > SVG_NESTING_LIMIT) {
    st.notes.add('nesting');
    return null;
  }
  const back = invert(entry.linear);
  if (!back) return null;
  const matrix = gridMatrix(compose(place, back));
  if (![matrix.a, matrix.b, matrix.c, matrix.d].every((v) => Number.isFinite(v) && Math.abs(v) < 32768) || Math.abs(matrix.tx) > SVG_COORD_LIMIT || Math.abs(matrix.ty) > SVG_COORD_LIMIT) return 'range';
  return { index: entry.index, matrix: isIdentity(matrix) ? null : matrix };
}

/** O `clip-path` e a `mask` do próprio `symbol` ou `svg` alvo de um `use` não são lidos: cada um que o alvo traz dá a nota de propriedade ignorada, em vez de sumir sem aviso. */
function noteTargetEffects(style: SvgStyle, st: State): void {
  if (style.clipPath.kind === 'url') st.notes.add('property', 'clip-path');
  if (style.mask.kind === 'url') st.notes.add('property', 'mask');
}

/**
 * O `use` (D2, D3): o alvo (`href` sem namespace vence o `xlink:href`; só o fragmento do próprio arquivo) entra como instância de Graphic quando é um `symbol` ou é usado 2 ou mais vezes, fora de recorte
 * e de máscara; senão é desenhado no lugar, na colocação `CTM · transform do use · translate(x, y)`. O `ctx` já leva o estilo do `use`, a matriz dele (sem o x e o y), a opacidade e os recortes.
 */
function useElement(el: XmlElement, ctx: Ctx, st: State): void {
  const href = hrefOf(el);
  if (href === undefined || href === '') {
    st.notes.add('useTarget');
    return;
  }
  if (!href.startsWith('#')) {
    st.notes.add('externalUse');
    return;
  }
  const target = targetOfUse(el, st);
  if (!target) {
    st.notes.add('useTarget');
    return;
  }
  const name = target.local;
  const drawable = DRAWN.has(name) || CONTAINERS.has(name) || name === 'symbol' || name === 'use' || name === 'text';
  if (!drawable) {
    // Imagem e afins: a nota de sempre do elemento; gradiente, defs, clipPath e o resto não são conteúdo.
    if (UNREAD.has(name)) st.notes.add('element', name);
    else st.notes.add('useTarget');
    return;
  }
  if (st.active.has(target)) {
    st.notes.add('cycle', 'use');
    return;
  }

  const [x, y] = offsetOf(el, ctx.viewport);
  const at = compose(ctx.ctm, translation(x, y));
  const container = name === 'symbol' || name === 'svg';
  let place = at;
  let inner = ctx.viewport;
  let targetStyle: SvgStyle | null = null;
  let clipRect: readonly [number, number, number, number] | null = null;
  let size: Viewport | null = null;
  // Onde o viewport do alvo começa no espaço do `use`: o `svg` alvo leva o x e o y dele (o `symbol` não: o x e o y do `use` já o põem).
  let origin: readonly [number, number] = [0, 0];
  if (container) {
    size = useSize(el, target, ctx.viewport);
    const vb = size && viewBoxMatrix(attributeOf(target, 'viewBox'), attributeOf(target, 'preserveAspectRatio'), size);
    if (!size || !vb) return;
    targetStyle = computeStyle(target, ctx.style, st.sheet, st.ignore, ctx.viewport);
    if (!targetStyle.display) return;
    // O `clip-path` e a `mask` postos no próprio `symbol` ou `svg` alvo não são lidos (valem no espaço de dentro do viewBox): a nota de propriedade ignorada.
    noteTargetEffects(targetStyle, st);
    if (target.local === 'svg') origin = offsetOf(target, ctx.viewport);
    place = compose(at, compose(translation(origin[0], origin[1]), vb.matrix));
    inner = vb.inner;
    // O retângulo do viewport no espaço do alvo (a matriz do viewBox só escala e desloca): de volta pela inversa.
    if (targetStyle.overflowClips) clipRect = [(0 - vb.matrix.tx) / vb.matrix.a, (0 - vb.matrix.ty) / vb.matrix.d, size.width / vb.matrix.a, size.height / vb.matrix.d];
  }
  const instanced = ctx.flat === null && ctx.clips.length === 0 && (name === 'symbol' || (st.useCount.get(target) ?? 0) >= 2);
  if (!instanced) {
    // No lugar: o `symbol` e o `svg` com o viewport e o recorte dele; o resto com o `transform` dele.
    const region = clipRect && size ? rectRegion(at, origin[0], origin[1], size.width, size.height) : null;
    runTarget(target, targetStyle, { ...ctx, ctm: place, viewport: inner, clips: region ? [...ctx.clips, region] : ctx.clips }, st);
    return;
  }
  const made = graphicFor({ target, place, inner, style: ctx.style, targetStyle, opacity: ctx.opacity, clipRect }, ctx, st);
  if (made === 'range') st.notes.add('range');
  // A instância de um Graphic pronto leva o peso expandido dele (D6): sem lugar no teto, o `use` não entra (o Graphic fica na Library, sem esta instância).
  else if (made && charge(st, st.weights[made.index]!)) ctx.out.push({ kind: 'instance', symbol: made.index, matrix: made.matrix });
}

// ---- Os efeitos de um elemento: estilo, transform, clip-path, mask ----

/** O conteúdo de um elemento depois dos efeitos: o desenho, o contêiner ou o `use`. */
type Content = (ctx: Ctx, style: SvgStyle) => void;

/**
 * Passa um elemento (desenhado, contêiner ou `use`) pelos efeitos, na ordem: o estilo, o `transform`, o `clip-path` (a região entra nos recortes em vigor) e a `mask` (um Graphic com a camada Mask e a mascarada;
 * dentro do conteúdo de uma máscara, uma região a mais), e roda o `content`. Um recorte vazio, ou que passou do teto, tira o elemento (sem nota quando vazio).
 */
function withEffects(el: XmlElement, ctx: Ctx, st: State, content: Content): void {
  const style = computeStyle(el, ctx.style, st.sheet, st.ignore, ctx.viewport);
  if (!style.display) return;
  // O `clip-path` e a `mask` postos no próprio `text` não são lidos (a região em objectBoundingBox pediria a caixa do texto, que só existe depois das fontes): a nota e o texto entra sem eles.
  const ownText = el.local === 'text';
  const clipPath = ownText ? NO_REFERENCE : style.clipPath;
  const maskRef = ownText ? NO_REFERENCE : style.mask;
  if (ownText) {
    if (style.clipPath.kind === 'url') st.notes.add('property', 'clip-path');
    if (style.mask.kind === 'url') st.notes.add('property', 'mask');
  }
  const local = attrTransform(el);
  const ctm = local ? compose(ctx.ctm, local) : ctx.ctm;
  let clips = ctx.clips;
  const depth = ctx.depth + 1;
  // O espaço do usuário do recorte e da máscara de um `use` já tem o `translate(x, y)` dele: pela norma (SVG 1.1, 5.6) o x e o y entram no fim do `transform` do `g` que o `use` gera, e o `clip-path` e a
  // `mask` ficam nesse `g` (o Chromium faz igual). O conteúdo continua na matriz sem ele: `useElement` soma o x e o y para pôr o alvo.
  const offset = el.local === 'use' && (clipPath.kind === 'url' || maskRef.kind === 'url') ? offsetOf(el, ctx.viewport) : null;
  const space = offset ? compose(ctm, translation(offset[0], offset[1])) : ctm;

  if (clipPath.kind === 'url') {
    const region = referencedRegion(clipPath.id, el, space, ctx.viewport, depth, st, offset);
    if (region === 'complex') {
      st.notes.add('complex');
      return;
    }
    if (region === 'nesting' || region === 'repeat') {
      st.notes.add(region);
      return;
    }
    if (region !== null) {
      if (region.contour.length === 0) return;
      clips = [...clips, region];
    }
  }

  const inner: Ctx = { ...ctx, style, ctm, opacity: ctx.opacity * style.opacity, clips, depth };
  let wrap: { readonly maskEl: XmlElement; readonly silhouette: Shape } | null = null;
  if (maskRef.kind === 'url') {
    const maskEl = st.tree.ids.get(maskRef.id);
    if (maskEl === undefined || !isSvgElement(maskEl) || maskEl.local !== 'mask') st.notes.add('missingMask');
    else if (st.active.has(maskEl)) st.notes.add('cycle', 'mask');
    else if (st.budget <= 0) {
      // Acabou o teto de trabalho repetido: nem a silhueta deste elemento é montada.
      st.notes.add('repeat');
      return;
    } else {
      const made = silhouetteFor(maskEl, el, space, inner, st, offset);
      if (made.status !== 'ok') {
        st.notes.add(made.status);
        return;
      }
      if (made.shape.edges.length === 0) return;
      if (ctx.flat) {
        // Dentro do conteúdo de uma máscara a de dentro é uma interseção geométrica: a silhueta dela entra como mais um recorte.
        const region = clipRegionOf(made.shape);
        if (region.contour.length === 0) return;
        clips = [...clips, region];
      } else wrap = { maskEl, silhouette: made.shape };
    }
  }
  const run = (target: Ctx): void => content({ ...target, clips }, style);
  if (!wrap) {
    run(inner);
    return;
  }
  // A máscara vira um Graphic de duas camadas: a silhueta (Mask) e o conteúdo de `el` sem ela (mascarada), no espaço onde `el` está (a instância vai sem matriz).
  if (ctx.graphics + 1 > SVG_NESTING_LIMIT) {
    st.notes.add('nesting');
    return;
  }
  // A silhueta é copiada na Library para cada elemento mascarado (o Graphic não é dividido): cada embrulho gasta do teto de trabalho repetido, antes de ler o conteúdo. O conteúdo mascarado não conta
  // (são os desenhos do próprio arquivo, a primeira conversão; o que um `use` repete já gastou na visita).
  const cost = maskWrapCost(wrap.silhouette);
  if (!spend(st, cost)) {
    st.notes.add('repeat');
    return;
  }
  const items: SvgItem[] = [];
  run({ ...inner, out: items, graphics: ctx.graphics + 1 });
  if (items.length === 0) {
    // Nada mascarado, nada criado: o custo volta.
    st.budget += cost;
    return;
  }
  // O Graphic de máscara também leva o peso expandido do que instancia (mais a silhueta): sem lugar no teto, o elemento não entra e o custo do embrulho volta.
  if (!charge(st, weightOf(st, items, true))) {
    st.budget += cost;
    return;
  }
  const index = addSymbol(st, { name: attributeOf(wrap.maskEl, 'id') ?? '', kind: 'mask', items, silhouette: wrap.silhouette });
  ctx.out.push({ kind: 'instance', symbol: index, matrix: null });
}

function visit(el: XmlElement, ctx: Ctx, st: State): void {
  if (!isSvgElement(el)) return;
  const name = el.local;
  const drawn = DRAWN.has(name);
  const container = CONTAINERS.has(name);
  const text = name === 'text';
  if (!drawn && !container && name !== 'use' && !text) {
    if (UNREAD.has(name)) st.notes.add('element', name);
    // Nunca desenhados, sem nota e com os filhos (defs, title, desc, metadata, style, script, symbol, os gradientes e padrões, clipPath, mask, marker, filter e os fe*, view) e as tags
    // desconhecidas: o que eles trazem vem por outro caminho (o `use`, o `clip-path`, a `mask`, a pintura) ou é de um seguinte.
    return;
  }
  // O `text` no conteúdo de uma máscara continua fora (a silhueta pediria os contornos das letras, e a leitura não tem fontes).
  if (text && ctx.flat) {
    st.notes.add('element', 'text');
    return;
  }
  if (ctx.depth > SVG_TREE_DEPTH_LIMIT) {
    st.notes.add('nesting');
    return;
  }
  // O elemento visitado de novo (um `use` que o expande outra vez) custa 1 do teto de trabalho repetido; acabou, ele não entra.
  let again = false;
  if (st.visited.has(el)) {
    if (st.budget <= 0) {
      st.notes.add('repeat');
      return;
    }
    st.budget -= 1;
    again = true;
  } else st.visited.add(el);

  if (drawn) {
    withEffects(el, ctx, st, (inner, style) => drawElement(el, inner, st, style, again));
    return;
  }
  if (text) {
    withEffects(el, ctx, st, (inner, style) => drawText(el, inner, st, style, again));
    return;
  }
  st.active.add(el);
  withEffects(el, ctx, st, (inner, style) => {
    if (container) {
      const before = inner.out.length;
      enter(el, inner, st);
      if (style.opacity < 1 && inner.out.length - before >= 2) st.notes.add('opacity');
    } else useElement(el, inner, st);
  });
  st.active.delete(el);
}

/** O primeiro elemento de cada id (namespace SVG ou nenhum), o pai de cada elemento, quantos `use` apontam para cada elemento e os `symbol`, numa passada só e sem recursão; os `<style>` (o texto junto). */
function collect(root: XmlElement): { css: string; tree: SvgTree; useCount: Map<XmlElement, number>; symbols: XmlElement[] } {
  const sheets: string[] = [];
  const ids = new Map<string, XmlElement>();
  const parents = new Map<XmlElement, XmlElement>();
  const uses: XmlElement[] = [];
  const symbols: XmlElement[] = [];
  const stack: XmlElement[] = [root];
  while (stack.length > 0) {
    const el = stack.pop()!;
    if (el.ns === null || el.ns === SVG_NS) {
      if (el.local === 'style') {
        const type = attributeOf(el, 'type');
        if (type === undefined || type === '' || type.trim().toLowerCase() === 'text/css') sheets.push(textOf(el));
      } else if (el.local === 'use') uses.push(el);
      else if (el.local === 'symbol') symbols.push(el);
      const id = attributeOf(el, 'id');
      if (id !== undefined && !ids.has(id)) ids.set(id, el);
    }
    // A pilha pega os filhos de trás para frente: o texto das folhas (e o primeiro elemento de cada id) saem na ordem do arquivo.
    for (let k = el.children.length - 1; k >= 0; k--) {
      const c = el.children[k]!;
      if (c.kind === 'element') {
        parents.set(c, el);
        stack.push(c);
      }
    }
  }
  // Os alvos só se conhecem depois de achar todos os ids (o `use` pode vir antes do que ele usa).
  const useCount = new Map<XmlElement, number>();
  for (const use of uses) {
    const href = hrefOf(use);
    const target = href !== undefined && href.startsWith('#') ? ids.get(href.slice(1)) : undefined;
    if (target !== undefined) useCount.set(target, (useCount.get(target) ?? 0) + 1);
  }
  return { css: sheets.join('\n'), tree: { ids, parents }, useCount, symbols };
}

/** O viewport e a matriz da raiz: `width` e `height` em unidades absolutas; ausentes ou em %, o tamanho do viewBox (com a proporção dele se só um vem); sem viewBox, 300 × 150. */
function rootBox(root: XmlElement): { readonly matrix: Matrix; readonly inner: Viewport; readonly clips: boolean } | null {
  const none: Viewport = { width: -1, height: -1 };
  const vb = viewBoxMatrix(attributeOf(root, 'viewBox'), undefined, none);
  if (vb === null) return null;
  const hasBox = vb.inner.width !== -1;
  const absolute = (name: string, axis: 'x' | 'y'): number | null => {
    const text = attributeOf(root, name);
    return text === undefined || text.trim().endsWith('%') ? null : parseLength(text, axis, { width: 300, height: 150 });
  };
  let [w, h] = [absolute('width', 'x'), absolute('height', 'y')];
  if (hasBox) {
    const [bw, bh] = [vb.inner.width, vb.inner.height];
    if (w === null && h === null) [w, h] = [bw, bh];
    else if (w === null) w = ((h ?? 0) * bw) / bh;
    else if (h === null) h = (w * bh) / bw;
  }
  const viewport: Viewport = { width: w ?? 300, height: h ?? 150 };
  if (!(viewport.width > 0) || !(viewport.height > 0)) return null;
  return viewBoxMatrix(attributeOf(root, 'viewBox'), attributeOf(root, 'preserveAspectRatio'), viewport);
}

/**
 * Lê o texto SVG: um Drawing Object por elemento desenhado (`path`, `rect`, `circle`, `ellipse`, `line`, `polyline` e `polygon`), na ordem do arquivo, em px com a origem do SVG
 * (depois do viewBox da raiz) em (0, 0), e os Graphics de `use`, `symbol` e `mask`; o que não foi lido vem em `notes`. XML malformado, raiz que não é `svg` e arquivo grande demais dão `ok: false`.
 */
export function readSvg(text: string): SvgRead {
  if (text.length > SVG_MAX_BYTES) return { ok: false, failure: { kind: 'size' } };
  const parsed = parseXml(text);
  if (!parsed.ok) return { ok: false, failure: { kind: 'xml', error: parsed.error } };
  const root = parsed.root;
  if (root.local !== 'svg' || (root.ns !== null && root.ns !== SVG_NS)) return { ok: false, failure: { kind: 'root', name: root.name } };

  const notes = new Notes();
  const { css, tree, useCount, symbols: symbolElements } = collect(root);
  if (parsed.instructions.some((i) => i.target === 'xml-stylesheet')) notes.add('stylesheet');
  const sheet = parseStyleSheet(css);
  notes.add('selector', undefined, sheet.unsupportedSelectors);
  notes.add('atRule', undefined, sheet.atRules);
  notes.add('fontFace', undefined, sheet.fontFaces);
  const st: State = {
    notes,
    sheet: sheet.rules,
    tree,
    styleOf: treeStyleTable(tree, sheet.rules),
    useCount,
    servers: paintServerTable(tree, sheet.rules),
    reduce: stopReducer(),
    noted: new Set(),
    ignore: (p) => notes.add('property', p),
    symbols: [],
    heights: [],
    weights: [],
    expanded: 0,
    graphics: new Map(),
    made: new Set(),
    regions: new Map(),
    assembled: new Set(),
    silhouettes: new Map(),
    maskContents: new Map(),
    boxes: new Map(),
    active: new Set(),
    boxing: new Set(),
    boxed: new Set(),
    boxOver: false,
    visited: new Set(),
    budget: SVG_REPEAT_LIMIT,
    maskNoted: new Set(),
    maskRead: new Set(),
    textCharacters: SVG_TEXT_CHARACTER_LIMIT,
    textMemo: new Map(),
    spaceMemo: new Map(),
  };

  const items: SvgItem[] = [];
  const box = rootBox(root);
  if (box) {
    if (attributeOf(root, 'transform') !== undefined) notes.add('property', 'transform');
    const style = computeStyle(root, INITIAL_SVG_STYLE, st.sheet, st.ignore, box.inner);
    if (box.clips) notes.add('viewport');
    if (style.display) {
      const ctx: Ctx = { style, ctm: box.matrix, viewport: box.inner, opacity: style.opacity, out: items, clips: [], graphics: 0, depth: 0, flat: null };
      visitChildren(root, ctx, st);
      if (style.opacity < 1 && items.length >= 2) notes.add('opacity');
      // D5: todo `symbol` que nenhum `use` pôs como instância vira um Graphic na Library, como se a raiz o usasse (largura e altura 100% do viewport).
      for (const symbol of symbolElements) {
        if (st.made.has(symbol)) continue;
        const parent = tree.parents.get(symbol);
        const parentStyle = parent ? st.styleOf(parent) : style;
        const targetStyle = computeStyle(symbol, parentStyle, st.sheet, MUTE, box.inner);
        if (!targetStyle.display) continue;
        noteTargetEffects(targetStyle, st);
        const vb = viewBoxMatrix(attributeOf(symbol, 'viewBox'), attributeOf(symbol, 'preserveAspectRatio'), box.inner);
        if (!vb) continue;
        const clipRect: [number, number, number, number] | null = targetStyle.overflowClips ? [(0 - vb.matrix.tx) / vb.matrix.a, (0 - vb.matrix.ty) / vb.matrix.d, box.inner.width / vb.matrix.a, box.inner.height / vb.matrix.d] : null;
        graphicFor({ target: symbol, place: compose(box.matrix, vb.matrix), inner: vb.inner, style: parentStyle, targetStyle, opacity: 1, clipRect }, ctx, st);
      }
    }
  }
  return { ok: true, drawing: { items, symbols: st.symbols, objects: items.flatMap((i) => (i.kind === 'shape' ? [i.shape] : [])), notes: notes.list() } };
}

/** Os bytes do arquivo: o teto de tamanho, a codificação (decodeXmlBytes) e readSvg. */
export function readSvgBytes(bytes: Uint8Array): SvgRead {
  if (bytes.length > SVG_MAX_BYTES) return { ok: false, failure: { kind: 'size' } };
  const decoded = decodeXmlBytes(bytes);
  if (!decoded.ok) return { ok: false, failure: { kind: 'xml', error: decoded.error } };
  return readSvg(decoded.text);
}

/** As linhas do Output de uma leitura, `"<label>: <texto>"`: o erro, as notas e "Nothing to draw."; [] quando leu bem, sem notas e com itens. */
export function svgOutputLines(label: string, read: SvgRead): string[] {
  if (!read.ok) {
    const f = read.failure;
    const text =
      f.kind === 'xml' ? `The SVG could not be read: ${xmlErrorText(f.error)}.` : f.kind === 'root' ? `The file is not an SVG document (the root element is <${shown(f.name)}>).` : `The file is larger than ${SVG_MAX_BYTES / (1024 * 1024)} MB.`;
    return [`${label}: ${text}`];
  }
  const lines = read.drawing.notes.map((n) => `${label}: ${SVG_NOTE_TEXT[n.kind](n.count, n.detail)}`);
  if (read.drawing.items.length === 0 && read.drawing.symbols.length === 0) lines.push(`${label}: Nothing to draw.`);
  return lines;
}

/** As notas de `extra` somadas às de `notes`: o mesmo tipo e detalhe soma a contagem, o tipo novo vai para o fim (a colocação do texto soma as dela às da leitura). */
export function mergeSvgNotes(notes: readonly SvgNote[], extra: readonly SvgNote[]): readonly SvgNote[] {
  const merged = new Notes();
  for (const n of [...notes, ...extra]) merged.add(n.kind, n.detail, n.count);
  return merged.list();
}

/** O grupo comum (sem matriz) com um Drawing Object (sem matriz) por forma, na ordem recebida: o que o Import to Stage põe no quadro e o Import to Library no Graphic. */
export function svgGroupElement(objects: readonly Shape[]): GroupElement {
  return { kind: 'group', shape: emptyShape(), elements: objects.map((shape): GroupElement => ({ kind: 'group', shape, elements: [], drawingObject: true })) };
}
