// Os elementos de um quadro do XFL: DOMShape, Drawing Object, DOMGroup e o que ainda não se lê (contado), no FlaElement que o leitor do original produz.
// Carga um para um: o XFL, como o .fla, já é o resultado da fusão do original (sem mergeShapes). Regras e o que o sucessor fez em cada caso
import type { FlaEdge, FlaElement, FlaFill, FlaMatrix, FlaGeometry, FlaStroke, FlaUnits } from '../fla/elements';
import type { XmlElement } from '../xml';
import { attr, boolAttr, elementKids, kid, kids } from './dom';
import { parseXflEdges } from './edges';
import { pointOf, xflBitmapInstance, xflInstance } from './instances';
import type { XflItems } from './library';
import { xflPrimitive } from './primitives';
import { xflText } from './text';
import { styleIndex, xflFills, xflMatrix, xflStrokes } from './styles';

export type XflExtraKind =
  | 'instance'
  | 'bitmap'
  | 'text'
  | 'tween'
  | 'filters'
  | 'libraryItem'
  | 'unreadableMedia'
  | 'bitmapFill'
  | 'edgeNotation'
  | 'variableWidth'
  | 'laterFeature'
  | 'stageClamped'
  | 'frameRateClamped';

type Count = (kind: XflExtraKind, n?: number) => void;

const HALF_TWIP = 128;
const TRANSPARENT_FILL: FlaFill = { color: '#00000000', gradient: null };
const TRANSPARENT_STROKE: FlaStroke = {
  color: '#00000000',
  thickness: 0,
  style: { pattern: { kind: 'solid' }, sharpCorners: false, hinting: false, scale: 'none', cap: 'round', join: 'round', miter: 3 },
  fill: TRANSPARENT_FILL,
};
const EMPTY: FlaGeometry = { edgeCount: 0, fills: [], strokes: [], edges: [], cubicRuns: [] };

// ---- Matrizes (a..d sem unidade, tx e ty em twips) ----

const grid = (v: number): number => Math.round(v * 65536) / 65536 + 0;
const isIdentity = (m: FlaMatrix): boolean => m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1 && m[4] === 0 && m[5] === 0;
const isTranslation = (m: FlaMatrix): boolean => m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1;

/** m · n: n primeiro, depois m. a..d na grade de 1/65536 e translação em twips inteiros. */
function multiply(m: FlaMatrix, n: FlaMatrix): FlaMatrix {
  return [
    grid(m[0] * n[0] + m[2] * n[1]),
    grid(m[1] * n[0] + m[3] * n[1]),
    grid(m[0] * n[2] + m[2] * n[3]),
    grid(m[1] * n[2] + m[3] * n[3]),
    Math.round(m[0] * n[4] + m[2] * n[5] + m[4]) + 0,
    Math.round(m[1] * n[4] + m[3] * n[5] + m[5]) + 0,
  ];
}

/** null = sem inversa. */
function invert(m: FlaMatrix): FlaMatrix | null {
  const det = m[0] * m[3] - m[1] * m[2];
  if (!Number.isFinite(det) || Math.abs(det) < 1e-9) return null;
  const [a, b, c, d] = [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det];
  return [grid(a), grid(b), grid(c), grid(d), Math.round(-(a * m[4] + c * m[5])) + 0, Math.round(-(b * m[4] + d * m[5])) + 0];
}

const halfTwip = (u: number): number => Math.round(u / HALF_TWIP) * HALF_TWIP + 0;

/** O ponto (unidades de 1/256 de twip) levado por m; a translação inteira é exata, o resto arredonda a ponta ao meio twip e o controle à unidade. */
function movePoint(m: FlaMatrix, p: FlaUnits, end: boolean): FlaUnits {
  if (isTranslation(m)) return [p[0] + m[4] * 256, p[1] + m[5] * 256];
  const x = m[0] * p[0] + m[2] * p[1] + m[4] * 256;
  const y = m[1] * p[0] + m[3] * p[1] + m[5] * 256;
  return end ? [halfTwip(x), halfTwip(y)] : [Math.round(x) + 0, Math.round(y) + 0];
}

function moveFill(f: FlaFill, m: FlaMatrix): FlaFill {
  if (f.bitmap) return { ...f, bitmap: { ...f.bitmap, matrix: multiply(m, f.bitmap.matrix) } };
  return f.gradient ? { ...f, gradient: { ...f.gradient, matrix: multiply(m, f.gradient.matrix) } } : f;
}

const keepSegment = (e: FlaEdge): boolean => e.from[0] !== e.to[0] || e.from[1] !== e.to[1] || (e.control !== null && (e.control[0] !== e.from[0] || e.control[1] !== e.from[1]));

/** Os dados levados pela matriz (de dentro para o espaço de fora). Identidade devolve os mesmos dados. */
function moveData(data: FlaGeometry, m: FlaMatrix): FlaGeometry {
  if (isIdentity(m) || data.edges.length === 0) return data;
  const edges = data.edges.map((e): FlaEdge => ({ ...e, from: movePoint(m, e.from, true), to: movePoint(m, e.to, true), control: e.control ? movePoint(m, e.control, false) : null })).filter(keepSegment);
  return { ...data, edges, edgeCount: edges.length, fills: data.fills.map((f) => moveFill(f, m)), strokes: data.strokes.map((s) => ({ ...s, fill: moveFill(s.fill, m) })) };
}

/** Os dados de vários DOMShape numa forma só: cada um com a sua tabela de estilos (os índices das arestas passam a apontar para a tabela somada), sem fusão. */
function concatData(list: readonly FlaGeometry[]): FlaGeometry {
  if (list.length === 1) return list[0]!;
  const fills: FlaFill[] = [];
  const strokes: FlaStroke[] = [];
  const edges: FlaEdge[] = [];
  for (const d of list) {
    const [fo, so] = [fills.length, strokes.length];
    for (const f of d.fills) fills.push(f);
    for (const st of d.strokes) strokes.push(st);
    for (const e of d.edges) edges.push({ ...e, left: e.left > 0 ? e.left + fo : 0, right: e.right > 0 ? e.right + fo : 0, stroke: e.stroke > 0 ? e.stroke + so : 0 });
  }
  return { edgeCount: edges.length, fills, strokes, edges, cubicRuns: [] };
}

// ---- DOMShape ----

const key = (p: FlaUnits): string => `${p[0]},${p[1]}`;

/**
 * Tira o preenchimento que não fecha (por cor e gradiente): o sucessor guarda a aresta com o estilo e não pinta; o `loops` do checkDocument recusaria o documento.
 * Antes disso poda as pontas soltas (lado de aresta cujo ponto só tem esse lado da cor, repetido): o sucessor pinta a região fechada e ignora o fio que sobra
 * (a Library tem um L azul com uma aresta fillStyle0 de volta solta no canto); o resto que continua aberto perde a cor inteira.
 */
function dropOpenFills(edges: readonly FlaEdge[], fills: readonly FlaFill[]): FlaEdge[] {
  const paints = fills.map((f) => JSON.stringify(f));
  const paintOf = (index: number): string => paints[index - 1]!;
  interface Side {
    readonly edge: number;
    readonly side: 'left' | 'right';
    readonly paint: string;
    readonly a: string; // de onde o contorno da cor sai
    readonly b: string; // para onde chega
  }
  const sides: Side[] = [];
  edges.forEach((e, edge) => {
    if (e.right > 0) sides.push({ edge, side: 'right', paint: paintOf(e.right), a: key(e.from), b: key(e.to) });
    if (e.left > 0) sides.push({ edge, side: 'left', paint: paintOf(e.left), a: key(e.to), b: key(e.from) });
  });
  // Poda das pontas soltas: ponto da cor com um lado só.
  let live = sides;
  for (;;) {
    const degree = new Map<string, number>();
    const bump = (paint: string, k: string): void => {
      const id = `${paint}|${k}`;
      degree.set(id, (degree.get(id) ?? 0) + 1);
    };
    for (const s of live) {
      bump(s.paint, s.a);
      bump(s.paint, s.b);
    }
    const kept = live.filter((s) => degree.get(`${s.paint}|${s.a}`)! > 1 && degree.get(`${s.paint}|${s.b}`)! > 1);
    if (kept.length === live.length) break;
    live = kept;
  }
  const net = new Map<string, number>();
  const add = (paint: string, k: string, by: number): void => {
    const id = `${paint}|${k}`;
    net.set(id, (net.get(id) ?? 0) + by);
  };
  for (const s of live) {
    add(s.paint, s.a, 1);
    add(s.paint, s.b, -1);
  }
  const open = new Set<string>();
  for (const [k, v] of net) if (v !== 0) open.add(k.slice(0, k.indexOf('|')));
  const alive = new Set(live.map((s) => `${s.edge}${s.side}`));
  if (open.size === 0 && live.length === sides.length) return [...edges];
  return edges.map((e, i) => {
    const keep = (side: 'left' | 'right'): number => {
      const index = e[side];
      return index > 0 && alive.has(`${i}${side}`) && !open.has(paintOf(index)) ? index : 0;
    };
    return { ...e, left: keep('left'), right: keep('right') };
  });
}

/**
 * Os dados de um DOMShape: estilos por index remapeados para posições compactas (só os usados; usado e ausente = transparente), pontas no meio twip, controles em
 * 1/256, trecho de comprimento zero fora, preenchimento que não fecha tirado. Sem a matriz do elemento (os dados ficam no espaço dele).
 */
export function xflShapeData(shape: XmlElement, count: Count, items?: XflItems): FlaGeometry {
  const fillTable = xflFills(kid(shape, 'fills'), items);
  const strokeTable = xflStrokes(kid(shape, 'strokes'));
  if (fillTable.bitmap > 0) count('bitmapFill', fillTable.bitmap);
  if (fillTable.unknown + strokeTable.unknown > 0) count('laterFeature', fillTable.unknown + strokeTable.unknown);
  if (strokeTable.variableWidth > 0) count('variableWidth', strokeTable.variableWidth);

  interface Raw {
    readonly seg: ReturnType<typeof parseXflEdges>['segments'][number];
    readonly left: number | undefined;
    readonly right: number | undefined;
    readonly stroke: number | undefined;
  }
  const raws: Raw[] = [];
  const usedFills = new Set<number>();
  const usedStrokes = new Set<number>();
  for (const edge of kids(kid(shape, 'edges'), 'Edge')) {
    const text = attr(edge, 'edges');
    // `Edge` só com `cubics` é ignorada: a geometria vem só de `edges` (não conta: as três amostras têm `cubics` em todo `Edge` sem estilo).
    if (text === undefined) continue;
    const parsed = parseXflEdges(text);
    if (parsed.unknown) count('edgeNotation');
    const left = styleIndex(attr(edge, 'fillStyle0'));
    const right = styleIndex(attr(edge, 'fillStyle1'));
    const stroke = styleIndex(attr(edge, 'strokeStyle'));
    for (const seg of parsed.segments) raws.push({ seg, left, right, stroke });
    if (parsed.segments.length > 0) {
      if (left !== undefined) usedFills.add(left);
      if (right !== undefined) usedFills.add(right);
      if (stroke !== undefined) usedStrokes.add(stroke);
    }
  }

  // Estilo usado que não existe na tabela: preenchimento #00000000 e traço de largura 0 transparente; preenchimento de bitmap ou desconhecido: o lado fica sem nada.
  const fillIndexes = [...usedFills].sort((a, b) => a - b).filter((i) => fillTable.byIndex.get(i) !== null);
  const strokeIndexes = [...usedStrokes].sort((a, b) => a - b);
  const fills = fillIndexes.map((i) => fillTable.byIndex.get(i) ?? TRANSPARENT_FILL);
  const strokes = strokeIndexes.map((i) => strokeTable.byIndex.get(i) ?? TRANSPARENT_STROKE);
  const fillAt = new Map(fillIndexes.map((index, i) => [index, i + 1]));
  const strokeAt = new Map(strokeIndexes.map((index, i) => [index, i + 1]));

  const edges: FlaEdge[] = [];
  for (const { seg, left, right, stroke } of raws) {
    const edge: FlaEdge = {
      from: [halfTwip(seg.from[0]), halfTwip(seg.from[1])],
      control: seg.control,
      to: [halfTwip(seg.to[0]), halfTwip(seg.to[1])],
      stroke: stroke === undefined ? 0 : (strokeAt.get(stroke) ?? 0),
      left: left === undefined ? 0 : (fillAt.get(left) ?? 0),
      right: right === undefined ? 0 : (fillAt.get(right) ?? 0),
    };
    if (keepSegment(edge)) edges.push(edge);
  }
  const closed = dropOpenFills(edges, fills);
  return { edgeCount: closed.length, fills, strokes, edges: closed, cubicRuns: [] };
}

// ---- Objetos ----

const hasFilters = (el: XmlElement): boolean => elementKids(kid(el, 'filters')).length > 0;
const TEXTS = new Set(['DOMStaticText', 'DOMDynamicText', 'DOMInputText', 'DOMTLFText']);
const READABLE_TEXTS = new Set(['DOMStaticText', 'DOMDynamicText', 'DOMInputText']);

/** O conteúdo de um `<elements>` (de baixo para cima, a ordem do arquivo, que é a do original) como FlaElement; `count` recebe o que fica de fora. `items` = a Library. */
export function xflElements(elements: XmlElement | undefined, count: Count, items?: XflItems): FlaElement[] {
  const out: FlaElement[] = [];
  const loose: FlaGeometry[] = [];
  for (const el of elementKids(elements)) {
    switch (el.local) {
      case 'DOMShape': {
        const matrix = xflMatrix(kid(el, 'matrix'));
        const data = xflShapeData(el, count, items);
        if (boolAttr(el, 'isDrawingObject', false)) {
          out.push({ kind: 'drawingObject', data, children: [], matrix, point: pointOf(el, matrix), locked: boolAttr(el, 'locked', false) });
        } else if (data.edges.length > 0) {
          loose.push(moveData(data, matrix));
        }
        break;
      }
      case 'DOMGroup': {
        out.push(groupOf(el, count, items));
        break;
      }
      case 'DOMRectangleObject':
      case 'DOMOvalObject':
        out.push(xflPrimitive(el, count, items));
        break;
      case 'DOMSymbolInstance':
        // Com o índice da Library a instância é lida; sem ele, só conta.
        if (items) out.push(xflInstance(el, items, count));
        else {
          count('instance');
          if (hasFilters(el)) count('filters');
        }
        break;
      case 'DOMBitmapInstance':
        // Com a Library o bitmap é lido; sem ela, só conta.
        if (items) out.push(xflBitmapInstance(el, items));
        else count('bitmap');
        break;
      default:
        if (items && READABLE_TEXTS.has(el.local)) {
          // Com a Library o campo é lido como o do .fla; sem ela, só conta. O TLF continua contado (o sucessor o converte).
          out.push(xflText(el, count));
        } else if (TEXTS.has(el.local)) {
          count('text');
          if (hasFilters(el)) count('filters');
        } else count('laterFeature');
    }
  }
  // Vários DOMShape comuns do quadro são uma forma só, cada um com a sua tabela de estilos, sem fusão; a forma solta vem primeiro.
  return loose.length > 0 ? [{ kind: 'shape', data: concatData(loose) }, ...out] : out;
}

/**
 * DOMGroup: cada membro vale pela própria matriz, já absoluta (a do grupo não entra no desenho e grupos aninhados não compõem). Os DOMShape comuns dos membros ficam
 * em `data`, no espaço do grupo (G⁻¹ · M do membro); Drawing Objects e grupos de dentro viram `children` com a matriz própria.
 */
function groupOf(el: XmlElement, count: Count, items?: XflItems): FlaElement {
  const inner = xflElements(kid(el, 'members'), count, items);
  let matrix = xflMatrix(kid(el, 'matrix'));
  const inverse = isIdentity(matrix) ? matrix : invert(matrix);
  // Sem inversa o grupo não tem espaço próprio: fica com a identidade e os dados no espaço do quadro.
  if (!inverse) matrix = [1, 0, 0, 1, 0, 0];
  const looseElement = inner.find((e) => e.kind === 'shape');
  const data = looseElement && looseElement.kind === 'shape' ? moveData(looseElement.data, inverse ?? matrix) : EMPTY;
  const children = inner.filter((e) => e.kind !== 'shape');
  return { kind: 'group', matrix, data, children, point: pointOf(el, matrix), locked: boolAttr(el, 'locked', false) };
}
