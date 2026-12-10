// Ferramenta Subselection: o caminho de uma forma, os pontos de ancoragem, selecionar, mover e apagar
// pontos. Comportamentos como o original.
//
// Modelo: o original guarda por aresta o trecho cúbico de onde ela saiu (`Edge.run`). Os pontos de ancoragem
// são as pontas dos trechos; o fim de uma aresta no meio de um trecho é uma emenda escondida. A edição
// refaz um pedaço entre dois pontos como cúbica e a reaproxima por quadráticas (`cubicToSegments`).

import {
  closestOnCubic,
  cubicFromSegment,
  cubicPoint,
  cubicToSegments,
  fitCubic,
  reverseCubic,
  subCubic,
  translateCubic,
  type Cubic,
} from './cubic';
import { curveSeg, distanceToSegment, lineSeg, quantize, reverse, sameGeometry, samePoint, type Point, type Segment } from './geometry';
import type { FrameContent } from './document';
import { pickableGroupAt } from './group';
import { CLICK_TOLERANCE_PX } from './selection';
import { directedSeg, paintKey, pointKey, sameFill, type CubicRun, type Edge, type FreeHandles, type Rect, type Shape, type Side } from './shape';

/** O que a Subselection mostra num desenho. Pontos sempre na grade de twips (são vértices). */
export interface Subselection {
  /** Um ponto de ancoragem de cada caminho mostrado; o caminho é o conjunto de arestas ligado a ele. */
  paths: readonly Point[];
  /** Pontos de ancoragem selecionados (todo selecionado tem o caminho mostrado). */
  points: readonly Point[];
}
export const EMPTY_SUBSELECTION: Subselection = { paths: [], points: [] };
export const isEmptySubselection = (s: Subselection): boolean => s.paths.length === 0;

/** Subselection e onde ela está: camada e quadro (como PlacedSelection). */
export interface PlacedSubselection {
  layer: number;
  frame: number;
  sub: Subselection;
}

/** Lado da marca de ponto, em pixels de tela. */
export const ANCHOR_SIZE_PX = 5;
/** Miolo do ponto vazado (opaco, cobre o preenchimento). Cor do palco do original, não da interface. */
export const ANCHOR_FILL = '#ffffff';
/** Distância, em pixels de tela (em x e em y), em que um clique pega um ponto. */
export const ANCHOR_HIT_PX = 3;
/** Ponto movido a até esta distância de um vértice parado junta os dois. */
export const MERGE_DISTANCE = 0.05; // 1 twip

/** Folga de comparação em torno de 1 twip (a grade vem de arredondamentos em ponto flutuante). */
const TWIP_EPS = 0.0501;

// ---------- Vértices, pontos de ancoragem, caminhos ----------

interface End {
  edge: number;
  end: 0 | 1;
}
interface Vertex {
  point: Point;
  ends: End[];
}

/** Pontas de aresta agrupadas por vértice (chave `pointKey`). */
function vertexMap(shape: Shape): Map<string, Vertex> {
  const map = new Map<string, Vertex>();
  shape.edges.forEach((e, edge) => {
    for (const end of [0, 1] as const) {
      const point = end === 0 ? e.seg.a : e.seg.b;
      const key = pointKey(point);
      const v = map.get(key);
      if (v) v.ends.push({ edge, end });
      else map.set(key, { point, ends: [{ edge, end }] });
    }
  });
  return map;
}

/** Emenda escondida: duas pontas de arestas diferentes do mesmo trecho e de mais nada. */
function isHidden(shape: Shape, v: Vertex): boolean {
  if (v.ends.length !== 2) return false;
  const [x, y] = v.ends as [End, End];
  if (x.edge === y.edge) return false;
  const run = shape.edges[x.edge]!.run;
  return !!run && run === shape.edges[y.edge]!.run;
}

/**
 * Pontos de ancoragem da forma (sem repetir, pela `pointKey`). Um vértice é emenda escondida só se nele se
 * encontram exatamente duas pontas de aresta, de arestas diferentes, as duas com `run` definido e o mesmo
 * objeto. Todo o resto é ponto: pontas, cantos, cruzamentos, junções, vértices de arestas sem trecho.
 */
export function anchorPoints(shape: Shape): Point[] {
  const out: Point[] = [];
  for (const v of vertexMap(shape).values()) if (!isHidden(shape, v)) out.push(v.point);
  return out;
}

export function isAnchor(shape: Shape, p: Point): boolean {
  const v = vertexMap(shape).get(pointKey(p));
  return !!v && !isHidden(shape, v);
}

/** Índices das arestas ligadas (por vértices, com ou sem traço) às que tocam o vértice `seed`. */
export function pathEdges(shape: Shape, seed: Point): number[] {
  return componentOf(shape, vertexMap(shape), seed);
}

function componentOf(shape: Shape, vmap: Map<string, Vertex>, seed: Point): number[] {
  const start = vmap.get(pointKey(seed));
  if (!start) return [];
  const seen = new Set<number>();
  const queue = start.ends.map((x) => x.edge);
  while (queue.length) {
    const i = queue.pop()!;
    if (seen.has(i)) continue;
    seen.add(i);
    const e = shape.edges[i]!;
    for (const p of [e.seg.a, e.seg.b]) for (const x of vmap.get(pointKey(p))!.ends) if (!seen.has(x.edge)) queue.push(x.edge);
  }
  return [...seen].sort((a, b) => a - b);
}

/** Pedaço de caminho entre dois pontos de ancoragem consecutivos, passando só por emendas escondidas. */
export interface Chain {
  edges: readonly number[];
  /** Aresta percorrida de b para a. */
  reversed: readonly boolean[];
  from: Point;
  to: Point;
}

const startOf = (shape: Shape, edge: number, reversed: boolean): Point => (reversed ? shape.edges[edge]!.seg.b : shape.edges[edge]!.seg.a);
const endOf = (shape: Shape, edge: number, reversed: boolean): Point => (reversed ? shape.edges[edge]!.seg.a : shape.edges[edge]!.seg.b);

function buildChains(shape: Shape, vmap: Map<string, Vertex>, wanted: Iterable<number>): Chain[] {
  const taken = new Set<number>();
  const chains: Chain[] = [];
  for (const first of wanted) {
    if (taken.has(first)) continue;
    taken.add(first);
    const walk: { edge: number; reversed: boolean }[] = [{ edge: first, reversed: false }];
    // Estende para a frente e para trás enquanto o vértice da ponta for emenda escondida.
    for (const dir of ['forward', 'backward'] as const) {
      for (;;) {
        const edge = dir === 'forward' ? walk.at(-1)! : walk[0]!;
        const v = vmap.get(pointKey(dir === 'forward' ? endOf(shape, edge.edge, edge.reversed) : startOf(shape, edge.edge, edge.reversed)))!;
        if (!isHidden(shape, v)) break;
        const other = v.ends.find((x) => x.edge !== edge.edge)!;
        if (taken.has(other.edge)) break; // laço fechado só de emendas
        taken.add(other.edge);
        if (dir === 'forward') walk.push({ edge: other.edge, reversed: other.end === 1 });
        else walk.unshift({ edge: other.edge, reversed: other.end === 0 });
      }
    }
    chains.push({
      edges: walk.map((w) => w.edge),
      reversed: walk.map((w) => w.reversed),
      from: startOf(shape, walk[0]!.edge, walk[0]!.reversed),
      to: endOf(shape, walk.at(-1)!.edge, walk.at(-1)!.reversed),
    });
  }
  return chains;
}

/** Os pedaços dos caminhos que contêm `edges` (cada aresta em exatamente um pedaço). */
export function chainsOf(shape: Shape, edges: readonly number[]): Chain[] {
  return buildChains(shape, vertexMap(shape), edges);
}

const allEdges = (shape: Shape): number[] => shape.edges.map((_, i) => i);

/** Todos os pedaços da forma, na ordem de `chainsOf(shape, 0..n-1)`. O índice é estável enquanto a forma não muda. */
export function allChains(shape: Shape): Chain[] {
  return buildChains(shape, vertexMap(shape), allEdges(shape));
}
const orient = (shape: Shape, edge: number, reversed: boolean): Segment => (reversed ? reverse(shape.edges[edge]!.seg) : shape.edges[edge]!.seg);

/**
 * Cúbica do pedaço, de `from` para `to`:
 * 1. as arestas têm o mesmo `run` e as pontas da cúbica dele batem (1 twip) com `from`/`to` → ela
 *    (invertida se preciso);
 * 2. mesmo `run`, pontas não batem (pedaço de um trecho cortado) → `subCubic` entre os parâmetros
 *    de `from` e `to` (`closestOnCubic`), se os dois estiverem a até 1 twip da cúbica;
 * 3. uma aresta só → `cubicFromSegment` (orientada);
 * 4. senão → `fitCubic` das arestas do pedaço.
 */
export function chainCubic(shape: Shape, chain: Chain): Cubic {
  const run = shape.edges[chain.edges[0]!]!.run;
  if (run && chain.edges.every((i) => shape.edges[i]!.run === run)) {
    const c = run.cubic;
    if (samePoint(c[0], chain.from, TWIP_EPS) && samePoint(c[3], chain.to, TWIP_EPS)) return c;
    if (samePoint(c[3], chain.from, TWIP_EPS) && samePoint(c[0], chain.to, TWIP_EPS)) return reverseCubic(c);
    const f = closestOnCubic(c, chain.from);
    const g = closestOnCubic(c, chain.to);
    // O cruzamento de um corte pode ficar meio twip fora da cúbica: 1,5 twip de folga.
    if (f.distance <= 0.0751 && g.distance <= 0.0751 && Math.abs(f.t - g.t) > 1e-6) return subCubic(c, f.t, g.t);
  }
  if (chain.edges.length === 1) return cubicFromSegment(orient(shape, chain.edges[0]!, chain.reversed[0]!));
  return fitCubic(chain.edges.map((e, k) => orient(shape, e, chain.reversed[k]!)));
}

// ---------- O que mostrar ----------

export type AnchorMark = 'hollow' | 'selected' | 'between';
export interface SubselectionView {
  /** Arestas dos caminhos mostrados (o caminho é desenhado pelas arestas, não pelas cúbicas). */
  segments: Segment[];
  /**
   * Pontos dos caminhos mostrados. 'selected' = selecionado; 'between' = não selecionado com
   * exatamente dois pontos vizinhos (pelos pedaços) e os dois selecionados; 'hollow' = os outros.
   */
  anchors: { point: Point; mark: AnchorMark }[];
  /** `tangentHandles(shape, sub)` (vazio sem ponto selecionado). */
  handles: TangentHandle[];
}

/** Alça de tangente mostrada. */
export interface TangentHandle {
  /** Ponto de ancoragem de onde a alça sai. */
  anchor: Point;
  /** Ponta da alça: c[1] da cúbica do pedaço se `end` = 'from', c[2] se 'to' (`chainCubic`). Na grade de twips. */
  handle: Point;
  /** Pedaço dono: índice em `allChains(shape)` da forma em que a alça foi calculada. */
  chain: number;
  /** Ponta do pedaço que é `anchor`. */
  end: 'from' | 'to';
}

/** Alça mais perto que isto do próprio ponto (px do documento) não aparece: reta, canto, ponta solta. */
const HANDLE_EPS = 1e-9;

/** A alça da cúbica do pedaço na ponta `end`. */
const handleOf = (c: Cubic, end: 'from' | 'to'): Point => (end === 'from' ? c[1] : c[2]);

/**
 * Alças a mostrar. Para cada ponto selecionado e cada pedaço com uma ponta nele: a alça desse lado; e a
 * alça do mesmo pedaço na outra ponta (o vizinho), se o vizinho não está selecionado. Só entram alças a mais
 * de 1e-9 do próprio ponto. Sem repetir (pedaço, ponta). Ordem: a de `allChains`, `from` antes de `to`.
 */
export function tangentHandles(shape: Shape, sub: Subselection): TangentHandle[] {
  if (!sub.points.length) return [];
  const selected = new Set(sub.points.map(pointKey));
  const out: TangentHandle[] = [];
  allChains(shape).forEach((chain, index) => {
    const [fromSel, toSel] = [selected.has(pointKey(chain.from)), selected.has(pointKey(chain.to))];
    if (!fromSel && !toSel) return;
    const cubic = chainCubic(shape, chain);
    for (const end of ['from', 'to'] as const) {
      const anchor = chain[end];
      const handle = handleOf(cubic, end);
      if (Math.hypot(handle[0] - anchor[0], handle[1] - anchor[1]) <= HANDLE_EPS) continue;
      out.push({ anchor, handle, chain: index, end });
    }
  });
  return out;
}

/**
 * Alça sob p: a mais perto com |dx| e |dy| ≤ ANCHOR_HIT_PX · pixel, entre `tangentHandles(shape, sub)`,
 * ignorando a alça a até ANCHOR_HIT_PX · pixel (nos dois eixos) do próprio ponto (o ponto ganha, senão não
 * daria para agarrar o ponto de uma alça encolhida). null se nenhuma. `pixel` = 1 / zoom. Também decide o cursor.
 */
export function handleHit(shape: Shape, sub: Subselection, p: Point, pixel: number, reachPx = ANCHOR_HIT_PX): TangentHandle | null {
  const reach = reachPx * pixel + 1e-9;
  let best: TangentHandle | null = null;
  let bestDist = Infinity;
  for (const h of tangentHandles(shape, sub)) {
    if (Math.abs(h.handle[0] - h.anchor[0]) <= reach && Math.abs(h.handle[1] - h.anchor[1]) <= reach) continue;
    if (Math.abs(h.handle[0] - p[0]) > reach || Math.abs(h.handle[1] - p[1]) > reach) continue;
    const d = Math.hypot(h.handle[0] - p[0], h.handle[1] - p[1]);
    if (d < bestDist) [best, bestDist] = [h, d];
  }
  return best;
}

/** Arestas dos caminhos mostrados; seed que não é mais ponto de ancoragem é ignorado. */
function shownEdges(shape: Shape, vmap: Map<string, Vertex>, sub: Subselection): Set<number> {
  const shown = new Set<number>();
  for (const seed of sub.paths) {
    const v = vmap.get(pointKey(seed));
    if (!v || isHidden(shape, v)) continue;
    for (const i of componentOf(shape, vmap, seed)) shown.add(i);
  }
  return shown;
}

export function subselectionView(shape: Shape, sub: Subselection): SubselectionView {
  const vmap = vertexMap(shape);
  const shown = shownEdges(shape, vmap, sub);
  const edges = [...shown].sort((a, b) => a - b);
  const selected = new Set(sub.points.map(pointKey));
  const chains = buildChains(shape, vmap, edges);
  const neighbours = new Map<string, Set<string>>();
  const link = (a: string, b: string) => {
    if (a === b) return;
    if (!neighbours.has(a)) neighbours.set(a, new Set());
    neighbours.get(a)!.add(b);
  };
  for (const c of chains) {
    const [a, b] = [pointKey(c.from), pointKey(c.to)];
    link(a, b);
    link(b, a);
  }
  const anchors: SubselectionView['anchors'] = [];
  const done = new Set<string>();
  for (const i of edges) {
    for (const p of [shape.edges[i]!.seg.a, shape.edges[i]!.seg.b]) {
      const key = pointKey(p);
      if (done.has(key)) continue;
      done.add(key);
      if (isHidden(shape, vmap.get(key)!)) continue;
      const near = neighbours.get(key);
      const mark: AnchorMark = selected.has(key) ? 'selected' : near && near.size === 2 && [...near].every((k) => selected.has(k)) ? 'between' : 'hollow';
      anchors.push({ point: vmap.get(key)!.point, mark });
    }
  }
  return { segments: edges.map((i) => shape.edges[i]!.seg), anchors, handles: tangentHandles(shape, sub) };
}

// ---------- Clique ----------

/**
 * O que está sob p. `pixel` = 1 / zoom. Primeiro o ponto de ancoragem mais perto com |dx| e |dy|
 * ≤ ANCHOR_HIT_PX · pixel (qualquer ponto da forma, mostrado ou não); depois a aresta mais perto a até
 * CLICK_TOLERANCE_PX · pixel (menos meia espessura do traço, como `hitTest`), com ou sem traço →
 * caminho, com `seed` = a ponta `from` do pedaço dela. Senão null (vazio ou miolo do preenchimento).
 */
export type SubHit = { kind: 'point'; point: Point } | { kind: 'path'; seed: Point } | null;

export function subselectionHit(shape: Shape, p: Point, pixel: number, reachPx = ANCHOR_HIT_PX): SubHit {
  const vmap = vertexMap(shape);
  const reach = reachPx * pixel;
  let bestPoint: Point | null = null;
  let bestDist = Infinity;
  for (const v of vmap.values()) {
    if (Math.abs(v.point[0] - p[0]) > reach + 1e-9 || Math.abs(v.point[1] - p[1]) > reach + 1e-9 || isHidden(shape, v)) continue;
    const d = Math.hypot(v.point[0] - p[0], v.point[1] - p[1]);
    if (d < bestDist) [bestPoint, bestDist] = [v.point, d];
  }
  if (bestPoint) return { kind: 'point', point: bestPoint };
  const edge = edgeUnder(shape, p, pixel, reachPx);
  if (edge < 0) return null;
  return { kind: 'path', seed: buildChains(shape, vmap, [edge])[0]!.from };
}

/**
 * O que está sob o aperto da Subselection num quadro: o elemento de cima sob p (grupo ou Drawing Object, por cima do desenho
 * solto; o travado não conta), senão um caminho ou ponto do desenho solto (subselectionHit não nulo), senão null (vazio ou miolo de
 * preenchimento). `pixel` = 1 / zoom; `tolerance` = CLICK_TOLERANCE_PX · pixel.
 */
export type SubselectionTarget = { kind: 'element'; index: number } | { kind: 'path' } | null;
export function subselectionTargetAt(content: FrameContent, p: Point, tolerance: number, pixel: number, reachPx = ANCHOR_HIT_PX): SubselectionTarget {
  const index = pickableGroupAt(content.elements, p, tolerance);
  if (index !== null) return { kind: 'element', index };
  return subselectionHit(content.shape, p, pixel, reachPx) ? { kind: 'path' } : null;
}

/** O que o aperto da Subselection faz com a seleção guardada da Selection. */
export type StoredOnSubPress = 'keep' | 'release' | 'selectElement';
/**
 * Elemento: o elemento vira a seleção; nada: a guardada é solta; caminho ou
 * ponto: a guardada fica, ou é solta se tem edição (`holdsEdits`: a edição gravaria no desenho de antes).
 */
export function storedOnSubselectionPress(target: SubselectionTarget, holdsEdits: boolean): StoredOnSubPress {
  if (!target) return 'release';
  if (target.kind === 'element') return 'selectElement';
  return holdsEdits ? 'release' : 'keep';
}

/**
 * A aresta mais perto de p a até CLICK_TOLERANCE_PX · pixel, menos meia espessura do traço (como `hitTest`),
 * com ou sem traço. -1 se nenhuma. A Subselection e a Add Anchor Point usam a mesma regra.
 */
function edgeUnder(shape: Shape, p: Point, pixel: number, reachPx = CLICK_TOLERANCE_PX): number {
  let edge = -1;
  let edgeDist = Infinity;
  shape.edges.forEach((e, i) => {
    const d = distanceToSegment(e.seg, p) - (e.stroke ? e.stroke.thickness / 2 : 0);
    if (d <= reachPx * pixel && d < edgeDist) [edge, edgeDist] = [i, d];
  });
  return edge;
}

/** O arraste que um aperto começa (o retângulo de seleção fica à parte em `SubPress`). */
export type SubDrag =
  /** Arrastar move `points` (fixados no aperto); `anchor` = o ponto agarrado, que vai para o mouse. */
  | { kind: 'points'; anchor: Point; points: readonly Point[] }
  /** Uma alça agarrada (calculada sobre a forma do aperto). */
  | { kind: 'handle'; handle: TangentHandle }
  /** Alt (antes do botão) + ponto: puxa alças novas do ponto `anchor`. */
  | { kind: 'pull'; anchor: Point };

/** O que o aperto do botão fez e o arraste que ele começa. */
export interface SubPress {
  sub: Subselection;
  /**
   * Aperto no vazio ou no preenchimento: 'marquee' (o resultado vem de `marqueeSubselection` ao soltar).
   * null: clique no traço (soltar não faz mais nada).
   */
  drag: SubDrag | { kind: 'marquee' } | null;
}

/** O caminho que contém o vértice `p` já está entre os mostrados? */
export function isShown(shape: Shape, sub: Subselection, p: Point): boolean {
  const vmap = vertexMap(shape);
  const v = vmap.get(pointKey(p));
  return !!v && v.ends.some((x) => shownEdges(shape, vmap, sub).has(x.edge));
}

/**
 * `sub` com o caminho de `seed` (vértice da forma) entre os mostrados: se já estava, a própria `sub` (mesmo
 * objeto); senão { paths: [...sub.paths, seed], points: sub.points }. Mostrar acrescenta (os outros caminhos
 * continuam), como o clique da Subselection com Shift. Pura.
 */
export function showPath(shape: Shape, sub: Subselection, seed: Point): Subselection {
  return isShown(shape, sub, seed) ? sub : { paths: [...sub.paths, seed], points: sub.points };
}

/**
 * Aperto com a Subselection sobre `shape` com a seleção `sub` (vazia se a Subselection estava noutra
 * camada ou quadro). Regras:
 * - ponto q, sem Shift: q selecionado → `sub` igual; não selecionado → points = [q], o caminho de q
 *   acrescentado a `paths` se ainda não mostrado. drag 'points' com os selecionados.
 * - ponto q, com Shift: não selecionado → acrescentado (e o caminho dele); selecionado → nada.
 * - traço/borda de um caminho já mostrado → nada; de outro caminho: sem Shift → paths = [ele],
 *   points = []; com Shift → caminho acrescentado. drag null.
 * - nada → `sub` igual por enquanto; drag 'marquee'.
 * Duas regras na frente: alça sob p (`handleHit`) → `sub` igual e drag 'handle' (Shift e Alt não
 * mudam nada); ponto com `alt` (apertado antes do botão) → a seleção muda como sem Alt e drag 'pull'.
 */
export function pressSubselection(shape: Shape, sub: Subselection, p: Point, pixel: number, shift: boolean, alt = false, reachPx = ANCHOR_HIT_PX): SubPress {
  const grabbed = handleHit(shape, sub, p, pixel, reachPx);
  if (grabbed) return { sub, drag: { kind: 'handle', handle: grabbed } };
  const hit = subselectionHit(shape, p, pixel, reachPx);
  if (!hit) return { sub, drag: { kind: 'marquee' } };
  if (hit.kind === 'path') {
    if (isShown(shape, sub, hit.seed)) return { sub, drag: null };
    return { sub: shift ? { paths: [...sub.paths, hit.seed], points: sub.points } : { paths: [hit.seed], points: [] }, drag: null };
  }
  const key = pointKey(hit.point);
  const selected = sub.points.some((q) => pointKey(q) === key);
  let next = sub;
  if (!selected) {
    const paths = isShown(shape, sub, hit.point) ? sub.paths : [...sub.paths, hit.point];
    next = { paths, points: shift ? [...sub.points, hit.point] : [hit.point] };
  }
  return { sub: next, drag: alt ? { kind: 'pull', anchor: hit.point } : { kind: 'points', anchor: hit.point, points: next.points } };
}

/**
 * Retângulo de seleção (ou clique, retângulo de tamanho ~0) começado no vazio: pontos de ancoragem
 * da forma dentro do retângulo ampliado em 1 twip (como `marqueeSelect`). Sem Shift: só eles, com os
 * caminhos deles (nenhum → EMPTY_SUBSELECTION). Com Shift: soma pontos e caminhos (nenhum → `sub`).
 */
export function marqueeSubselection(shape: Shape, sub: Subselection, rect: Rect, shift: boolean): Subselection {
  const twips = (v: number) => Math.round(v * 20);
  const left = (twips(Math.min(rect.left, rect.right)) - 1) / 20;
  const right = (twips(Math.max(rect.left, rect.right)) + 1) / 20;
  const top = (twips(Math.min(rect.top, rect.bottom)) - 1) / 20;
  const bottom = (twips(Math.max(rect.top, rect.bottom)) + 1) / 20;
  const inside = anchorPoints(shape).filter((q) => q[0] >= left - 1e-9 && q[0] <= right + 1e-9 && q[1] >= top - 1e-9 && q[1] <= bottom + 1e-9);
  if (!inside.length) return shift ? sub : EMPTY_SUBSELECTION;
  const vmap = vertexMap(shape);
  // Um ponto de cada caminho que tem ponto dentro; os caminhos que já estavam ficam como estão.
  const base = shift ? sub.paths : [];
  const covered = shownEdges(shape, vmap, { paths: base, points: [] });
  const paths = [...base];
  for (const q of inside) {
    const v = vmap.get(pointKey(q))!;
    if (v.ends.some((x) => covered.has(x.edge))) continue;
    paths.push(q);
    for (const i of componentOf(shape, vmap, q)) covered.add(i);
  }
  const selected = new Set(shift ? sub.points.map(pointKey) : []);
  const points = [...(shift ? sub.points : [])];
  for (const q of inside) if (!selected.has(pointKey(q))) points.push(q);
  return { paths, points };
}

// ---------- Mover ----------

const round6 = (v: number) => Math.round(v * 1e6) / 1e6;
const offset = (p: Point, d: Point): Point => [round6(p[0] + d[0]), round6(p[1] + d[1])];

/** Mesmas pontas trocadas pela função; retas continuam retas, curvas mantêm o controle. */
function moveSegEnds(s: Segment, f: (p: Point) => Point): Segment {
  const [a, b] = [f(s.a), f(s.b)];
  return s.line ? lineSeg(a, b) : curveSeg(a, s.c, b);
}

const isZeroLength = (s: Segment) => samePoint(s.a, s.b, 1e-9) && (s.line || samePoint(s.a, s.c, 1e-9));

/** Limpeza depois de uma edição: tira arestas de comprimento zero e as que não separam nada. Sem `joinCollinear`. */
function tidy(edges: readonly Edge[]): Shape {
  return { edges: edges.filter((e) => !isZeroLength(e.seg) && (e.stroke || !sameFill(e.left, e.right))) };
}

/**
 * No original não existe preenchimento sem borda fechada (o lado de cima do retângulo some e o vermelho vai
 * junto). Cada lado preenchido vira um segmento com a cor à direita (`directedSeg`, a orientação do `shapeFaces`); repete-se,
 * por cor, tirando o lado cujo fim não tem saída ou cujo começo não tem chegada entre os que sobram, até estabilizar. Os que ficam
 * formam laços fechados; os tirados viram null (o `tidy` depois tira a aresta que ficou sem traço nem cor). Um traço solto dentro de uma
 * região não é podado: os dois lados dele têm a mesma cor e um dá a saída ao outro. Só troca preenchimento por null: as arestas que não
 * mudam continuam o mesmo objeto.
 */
function dropOpenFills(edges: Edge[]): Edge[] {
  const shape: Shape = { edges };
  interface FillSide {
    edge: number;
    side: Side;
    color: string;
    from: string;
    to: string;
  }
  const all: FillSide[] = [];
  edges.forEach((e, edge) => {
    for (const side of ['left', 'right'] as const) {
      const fill = e[side];
      if (!fill) continue;
      const seg = directedSeg(shape, { edge, side });
      all.push({ edge, side, color: paintKey(fill), from: pointKey(seg.a), to: pointKey(seg.b) });
    }
  });
  let alive = all;
  for (;;) {
    const starts = new Set(alive.map((f) => `${f.color}|${f.from}`));
    const ends = new Set(alive.map((f) => `${f.color}|${f.to}`));
    const next = alive.filter((f) => starts.has(`${f.color}|${f.to}`) && ends.has(`${f.color}|${f.from}`));
    if (next.length === alive.length) break;
    alive = next;
  }
  if (alive.length === all.length) return edges;
  const kept = new Set(alive.map((f) => `${f.edge}${f.side}`));
  return edges.map((e, i) => {
    const left = e.left && !kept.has(`${i}left`) ? null : e.left;
    const right = e.right && !kept.has(`${i}right`) ? null : e.right;
    return left === e.left && right === e.right ? e : { ...e, left, right };
  });
}

/** Lados da aresta `edge` no sentido percorrido (esquerda e direita trocam se percorrida de b para a). */
const sidesOf = (e: Edge, reversed: boolean) => (reversed ? { left: e.right, right: e.left } : { left: e.left, right: e.right });

/** Arestas novas de uma cúbica refeita em quadráticas, num trecho novo compartilhado (com as alças livres `free`, se houver). */
function edgesFromCubic(cubic: Cubic, style: { left: Edge['left']; right: Edge['right']; stroke: Edge['stroke'] }, free?: FreeHandles): Edge[] {
  const run: CubicRun = free ? { cubic, free } : { cubic };
  return cubicToSegments(cubic).map((seg) => ({ seg, left: style.left, right: style.right, stroke: style.stroke, run }));
}

/**
 * As alças livres do trecho de um pedaço que é o trecho inteiro (as duas pontas da cúbica do trecho batem com as do pedaço), já em
 * ordem de pedaço: `from` na ponta `from` do pedaço e `to` na `to`. null se o pedaço não é um trecho inteiro ou o trecho não tem alça
 * livre (um trecho cortado por outra forma não leva as dele).
 */
function wholeRunFree(shape: Shape, chain: Chain): { from?: Point; to?: Point } | null {
  const run = shape.edges[chain.edges[0]!]!.run;
  if (!run?.free || !chain.edges.every((i) => shape.edges[i]!.run === run)) return null;
  const c = run.cubic;
  if (samePoint(c[0], chain.from, TWIP_EPS) && samePoint(c[3], chain.to, TWIP_EPS)) return { ...(run.free.start ? { from: run.free.start } : {}), ...(run.free.end ? { to: run.free.end } : {}) };
  if (samePoint(c[3], chain.from, TWIP_EPS) && samePoint(c[0], chain.to, TWIP_EPS)) return { ...(run.free.end ? { from: run.free.end } : {}), ...(run.free.start ? { to: run.free.start } : {}) };
  return null;
}

/** As alças livres de `wholeRunFree` de volta ao trecho que corre de `from` a `to`, cada uma deslocada o mesmo que a ponta dela andou. */
function movedFree(free: { from?: Point; to?: Point } | null, dFrom: Point, dTo: Point): FreeHandles | undefined {
  if (!free || (!free.from && !free.to)) return undefined;
  return { ...(free.from ? { start: offset(free.from, dFrom) } : {}), ...(free.to ? { end: offset(free.to, dTo) } : {}) };
}

/**
 * Move os pontos de ancoragem `points` por `delta` (múltiplo de twip; o resultado vai ao twip).
 * Para cada pedaço com pelo menos uma ponta movida:
 * - uma reta sem trecho → reta entre as pontas novas;
 * - as duas pontas movidas → arestas e cúbica deslocadas (trecho novo com a cúbica deslocada se havia trecho);
 * - uma ponta movida → `chainCubic` com essa ponta e a alça dela deslocadas, a outra parada; vira
 *   `cubicToSegments(cúbica)` num trecho novo `{ cubic }` compartilhado pelas arestas novas, com os
 *   lados e o traço da primeira aresta do pedaço (no sentido do pedaço).
 * Um pedaço que era o trecho inteiro leva as alças livres da Pen dele, cada uma deslocada o mesmo que a sua ponta andou
 * um pedaço de trecho cortado não tem alça livre. Pedaços sem ponta movida ficam como estão (mesmos objetos). Depois: vértice parado a até
 * MERGE_DISTANCE de um ponto movido passa a ser esse ponto; arestas de comprimento zero saem; arestas
 * sem traço com o mesmo preenchimento dos dois lados saem. NÃO funde nem recalcula cruzamentos
 * (non-goal, como `moveVertex`) e não junta retas alinhadas. Pura.
 */
export function moveAnchors(shape: Shape, points: readonly Point[], delta: Point): Shape {
  const vmap = vertexMap(shape);
  const moved = new Map<string, Point>();
  for (const p of points) {
    const v = vmap.get(pointKey(p));
    if (v && !isHidden(shape, v)) moved.set(pointKey(p), quantize(offset(v.point, delta)));
  }
  if (!moved.size || (delta[0] === 0 && delta[1] === 0)) return shape;

  const replaced = new Map<number, Edge[]>();
  const dropped = new Set<number>();
  for (const chain of buildChains(shape, vmap, allEdges(shape))) {
    const [fromTo, toTo] = [moved.get(pointKey(chain.from)), moved.get(pointKey(chain.to))];
    if (!fromTo && !toTo) continue;
    const first = shape.edges[chain.edges[0]!]!;
    let made: Edge[];
    if (chain.edges.length === 1 && first.seg.line && !first.run) {
      // Reta sem trecho: reta entre as pontas novas.
      const [a, b] = chain.reversed[0]! ? [toTo ?? chain.to, fromTo ?? chain.from] : [fromTo ?? chain.from, toTo ?? chain.to];
      made = [{ ...first, seg: lineSeg(a, b) }];
    } else if (fromTo && toTo) {
      // As duas pontas andam juntas: o pedaço é deslocado inteiro, sem reaproximar.
      const moved = movedFree(wholeRunFree(shape, chain), delta, delta);
      const run = first.run && chain.edges.every((i) => shape.edges[i]!.run === first.run) ? ({ cubic: translateCubic(chainCubic(shape, chain), delta[0], delta[1]), ...(moved ? { free: moved } : {}) } as CubicRun) : undefined;
      const f = (p: Point): Point => (samePoint(p, chain.from, 1e-9) ? fromTo : samePoint(p, chain.to, 1e-9) ? toTo : offset(p, delta));
      made = chain.edges.map((i) => {
        const e = shape.edges[i]!;
        const seg = e.seg.line ? lineSeg(f(e.seg.a), f(e.seg.b)) : curveSeg(f(e.seg.a), offset(e.seg.c, delta), f(e.seg.b));
        const { run: _old, ...rest } = e;
        return run ? { ...rest, seg, run } : { ...rest, seg };
      });
    } else {
      // Uma ponta movida: a alça dela anda junto, a outra fica.
      const c = chainCubic(shape, chain);
      const d: Point = fromTo ? [fromTo[0] - chain.from[0], fromTo[1] - chain.from[1]] : [toTo![0] - chain.to[0], toTo![1] - chain.to[1]];
      const next: Cubic = fromTo ? [fromTo, offset(c[1], d), c[2], c[3]] : [c[0], c[1], offset(c[2], d), toTo!];
      const sides = sidesOf(first, chain.reversed[0]!);
      const free = movedFree(wholeRunFree(shape, chain), fromTo ? d : [0, 0], toTo ? d : [0, 0]);
      made = edgesFromCubic(next, { ...sides, stroke: first.stroke }, free);
    }
    replaced.set(chain.edges[0]!, made);
    for (const i of chain.edges) dropped.add(i);
  }

  const targets = [...moved.values()];
  const snap = (p: Point): Point => {
    for (const t of targets) if (!samePoint(p, t, 1e-9) && Math.hypot(p[0] - t[0], p[1] - t[1]) <= MERGE_DISTANCE + 1e-9) return t;
    return p;
  };
  const out: Edge[] = [];
  const push = (e: Edge) => {
    const seg = moveSegEnds(e.seg, snap);
    out.push(samePoint(seg.a, e.seg.a, 0) && samePoint(seg.b, e.seg.b, 0) ? e : { ...e, seg });
  };
  shape.edges.forEach((e, i) => {
    const made = replaced.get(i);
    if (made) made.forEach(push);
    else if (!dropped.has(i)) push(e);
  });
  return tidy(out);
}

/** Resultado de uma edição: o desenho novo e a Subselection que fica. */
export interface SubEdit {
  shape: Shape;
  sub: Subselection;
}

/** Os pontos e caminhos que estavam em pontos movidos andam o mesmo delta. */
function movedSub(sub: Subselection, moving: readonly Point[], delta: Point): Subselection {
  const keys = new Set(moving.map(pointKey));
  const f = (p: Point): Point => (keys.has(pointKey(p)) ? quantize(offset(p, delta)) : p);
  return { paths: sub.paths.map(f), points: sub.points.map(f) };
}

/**
 * Arraste: delta = quantize(mouse) − drag.anchor (o agarrado vai para o mouse); `moveAnchors(base,
 * drag.points, delta)`; na `sub`, os pontos e os `paths` que estavam em pontos movidos andam o mesmo
 * delta. Sempre calculado a partir de `base` (o desenho do aperto), não do quadro anterior.
 */
export function dragAnchors(base: Shape, sub: Subselection, drag: { anchor: Point; points: readonly Point[] }, mouse: Point): SubEdit {
  const to = quantize(mouse);
  const delta: Point = [round6(to[0] - drag.anchor[0]), round6(to[1] - drag.anchor[1])];
  return { shape: moveAnchors(base, drag.points, delta), sub: movedSub(sub, drag.points, delta) };
}

/** Setas: move os selecionados por (dx, dy). null sem ponto selecionado. */
export function nudgeAnchors(shape: Shape, sub: Subselection, dx: number, dy: number): SubEdit | null {
  if (!sub.points.length) return null;
  return { shape: moveAnchors(shape, sub.points, [dx, dy]), sub: movedSub(sub, sub.points, [dx, dy]) };
}

// ---------- Alças ----------

/** As pontas de pedaço (índice em `chains` e ponta) que tocam `anchor` (as alças que saem dele); um pedaço fechado conta as duas pontas. */
export function handlesAt(chains: readonly Chain[], anchor: Point): { chain: number; end: 'from' | 'to' }[] {
  const key = pointKey(anchor);
  const out: { chain: number; end: 'from' | 'to' }[] = [];
  chains.forEach((c, chain) => {
    for (const end of ['from', 'to'] as const) if (pointKey(c[end]) === key) out.push({ chain, end });
  });
  return out;
}

/**
 * Refaz os pedaços de `cubics` (índice em `chains` → cúbica nova): cada um vira `edgesFromCubic` com os
 * lados e o traço da primeira aresta do pedaço, no sentido do pedaço, num trecho novo. Os outros pedaços
 * ficam com os mesmos objetos `Edge`. Depois `tidy` (sem fundir nem recalcular cruzamentos, como `moveAnchors`).
 */
function rebuildChains(base: Shape, chains: readonly Chain[], cubics: ReadonlyMap<number, Cubic>): Shape {
  return rebuildChainsInto(base, chains, new Map([...cubics].map(([index, cubic]) => [index, [cubic]])));
}

/** Como `rebuildChains`, mas cada pedaço vira uma sequência de cúbicas (cada uma num trecho próprio): a Add Anchor Point parte um pedaço em dois. */
function rebuildChainsInto(base: Shape, chains: readonly Chain[], parts: ReadonlyMap<number, readonly Cubic[]>): Shape {
  const replaced = new Map<number, Edge[]>();
  const dropped = new Set<number>();
  for (const [index, cubics] of parts) {
    const chain = chains[index]!;
    const first = base.edges[chain.edges[0]!]!;
    const style = { ...sidesOf(first, chain.reversed[0]!), stroke: first.stroke };
    replaced.set(chain.edges[0]!, cubics.flatMap((cubic) => edgesFromCubic(cubic, style)));
    for (const i of chain.edges) dropped.add(i);
  }
  const out: Edge[] = [];
  base.edges.forEach((e, i) => {
    const made = replaced.get(i);
    if (made) out.push(...made);
    else if (!dropped.has(i)) out.push(e);
  });
  return tidy(out);
}

/** Troca a alça (`chain`, `end`) por `to` na cúbica do pedaço, acumulando em `cubics`. */
function setHandle(base: Shape, chains: readonly Chain[], cubics: Map<number, Cubic>, chain: number, end: 'from' | 'to', to: Point): void {
  const c = cubics.get(chain) ?? chainCubic(base, chains[chain]!);
  cubics.set(chain, end === 'from' ? [c[0], to, c[2], c[3]] : [c[0], c[1], to, c[3]]);
}

/**
 * Arraste de alça. `grab` foi calculada sobre `base`.
 * - h = quantize(mouse) vira a alça `grab.end` do pedaço `grab.chain`.
 * - Sem `alt`, se em `grab.anchor` se encontram exatamente dois pedaços (um pedaço fechado conta duas
 *   vezes) e a alça o do outro está fora do ponto: com |h − anchor| > 1e-9, o' = quantize(anchor − (h −
 *   anchor) · |o − anchor| / |h − anchor|) (oposta colinear, guardando o próprio comprimento); sem direção
 *   (h em cima do ponto) a outra fica onde estava. Se o' = o (mesmo twip) o outro pedaço não muda.
 * - `sub` volta igual (o ponto continua selecionado; as alças saem da forma nova).
 * Sempre a partir de `base`. Pura.
 */
export function dragHandle(base: Shape, sub: Subselection, grab: TangentHandle, mouse: Point, alt: boolean): SubEdit {
  const chains = allChains(base);
  if (!chains[grab.chain]) return { shape: base, sub };
  const h = quantize(mouse);
  const cubics = new Map<number, Cubic>();
  const own = handleOf(chainCubic(base, chains[grab.chain]!), grab.end);
  if (!samePoint(h, own, 1e-9)) setHandle(base, chains, cubics, grab.chain, grab.end, h);

  if (!alt) {
    const here = handlesAt(chains, grab.anchor);
    const other = here.length === 2 ? here.find((x) => x.chain !== grab.chain || x.end !== grab.end) : undefined;
    if (other) {
      const o = handleOf(chainCubic(base, chains[other.chain]!), other.end);
      const [hv, ov]: [Point, Point] = [[h[0] - grab.anchor[0], h[1] - grab.anchor[1]], [o[0] - grab.anchor[0], o[1] - grab.anchor[1]]];
      const [hl, ol] = [Math.hypot(hv[0], hv[1]), Math.hypot(ov[0], ov[1])];
      if (hl > HANDLE_EPS && ol > HANDLE_EPS) {
        const next = quantize([grab.anchor[0] - (hv[0] * ol) / hl, grab.anchor[1] - (hv[1] * ol) / hl]);
        if (!samePoint(next, o, 1e-9)) setHandle(base, chains, cubics, other.chain, other.end, next);
      }
    }
  }
  if (!cubics.size) return { shape: base, sub };
  return { shape: rebuildChains(base, chains, cubics), sub };
}

/**
 * Alt + arrastar um ponto. m = quantize(mouse); espelho = 2·anchor − m. Pedaços com uma ponta em
 * `anchor` (um pedaço fechado conta as duas pontas): 1 → a alça desse lado vira m; 2 → o de menor índice de
 * aresta (a ordem interna da forma) recebe m e o outro o espelho; 0 ou 3+ → nada. A outra ponta de cada
 * pedaço guarda a alça que tinha. m = anchor → nada. `sub` é a do aperto. Sempre a partir de `base`. Pura.
 */
export function pullHandles(base: Shape, sub: Subselection, anchor: Point, mouse: Point): SubEdit {
  const m = quantize(mouse);
  if (samePoint(m, anchor, 1e-9)) return { shape: base, sub };
  const chains = allChains(base);
  const here = handlesAt(chains, anchor);
  const cubics = new Map<number, Cubic>();
  if (here.length === 1) setHandle(base, chains, cubics, here[0]!.chain, here[0]!.end, m);
  else if (here.length === 2) {
    const mirror = quantize([round6(2 * anchor[0] - m[0]), round6(2 * anchor[1] - m[1])]);
    const lowest = (x: { chain: number }) => Math.min(...chains[x.chain]!.edges);
    // Empate (pedaço fechado, as duas pontas no ponto): a ponta `from` fica com o mouse.
    const [first, second] = lowest(here[1]!) < lowest(here[0]!) ? [here[1]!, here[0]!] : [here[0]!, here[1]!];
    setHandle(base, chains, cubics, first.chain, first.end, m);
    setHandle(base, chains, cubics, second.chain, second.end, mirror);
  } else return { shape: base, sub };
  return { shape: rebuildChains(base, chains, cubics), sub };
}

/**
 * Um movimento de um arraste da Subselection, sempre a partir de `base` (o desenho do aperto): 'points' →
 * `dragAnchors`; 'handle' → `dragHandle` (o Alt de agora conta); 'pull' → `pullHandles` (valeu o Alt do aperto).
 * `sub` = `press.sub`. Pura.
 */
export function subselectionDragAt(base: Shape, sub: Subselection, drag: SubDrag, mouse: Point, alt: boolean): SubEdit {
  if (drag.kind === 'points') return dragAnchors(base, sub, drag, mouse);
  if (drag.kind === 'handle') return dragHandle(base, sub, drag.handle, mouse, alt);
  return pullHandles(base, sub, drag.anchor, mouse);
}

// ---------- Pontos de ancoragem: tipo, acrescentar, recolher alças (Pen, Add e Convert Anchor Point) ----------

/** 'end' = ponta de caminho aberto; 'corner' = ponto sem alça própria entre dois pedaços; 'curve' = com alça própria; 'junction' = três ou mais pedaços. */
export type AnchorKind = 'end' | 'corner' | 'curve' | 'junction';

/**
 * Tipo do ponto de ancoragem `p` pelos pedaços com uma ponta nele, um pedaço fechado contando as duas: 1 → 'end';
 * 2 → 'curve' se alguma das duas alças dele (c[1] da cúbica do pedaço na ponta `from`, c[2] na `to`) está fora do
 * ponto, senão 'corner'; 3 ou mais → 'junction'. null se `p` não é ponto de ancoragem. Também decide o cursor e a
 * ação da Pen sobre um caminho. Pura.
 */
export function anchorKind(shape: Shape, p: Point): AnchorKind | null {
  if (!isAnchor(shape, p)) return null;
  const chains = allChains(shape);
  const here = handlesAt(chains, p);
  if (here.length === 0) return null;
  if (here.length === 1) return 'end';
  if (here.length > 2) return 'junction';
  const own = here.some(({ chain, end }) => {
    const [anchor, h] = [chains[chain]![end], handleOf(chainCubic(shape, chains[chain]!), end)];
    return Math.hypot(h[0] - anchor[0], h[1] - anchor[1]) > HANDLE_EPS;
  });
  return own ? 'curve' : 'corner';
}

/**
 * Add Anchor Point. Aresta sob p (a mesma regra da aresta de `subselectionHit`, com ou sem traço); null se
 * nenhuma. O pedaço dela tem a cúbica c = `chainCubic`; t = o ponto de c mais perto de p; q = quantize(B(t)). q no
 * twip de uma ponta do pedaço → null. Senão o pedaço vira dois, cada um em `edgesFromCubic` num trecho NOVO e
 * próprio, com os lados (no sentido do pedaço) e o traço da primeira aresta do pedaço:
 * - c com as alças nas pontas (retas de retângulo, da Pen, da API) → [a, a, q, q] e [q, q, b, b] (o original guarda
 *   assim; de Casteljau deixaria as alças no meio). As retas ganham trecho porque
 *   duas retas alinhadas sem trecho seriam juntadas pelo `joinCollinear` da próxima fusão e o ponto sumiria;
 * - senão, de Casteljau em t com as alças no twip: [a, h1, h2, q] e [q, h3, h4, b].
 * As outras arestas ficam com os mesmos objetos. NÃO funde nem recalcula cruzamentos (como `moveAnchors`). Pura.
 */
export function insertAnchor(shape: Shape, p: Point, pixel: number): { shape: Shape; point: Point } | null {
  const edge = edgeUnder(shape, p, pixel);
  if (edge < 0) return null;
  const chains = allChains(shape);
  const index = chains.findIndex((c) => c.edges.includes(edge));
  const chain = chains[index]!;
  const c = chainCubic(shape, chain);
  const { t } = closestOnCubic(c, p);
  const q = quantize(cubicPoint(c, t));
  if (pointKey(q) === pointKey(chain.from) || pointKey(q) === pointKey(chain.to)) return null;
  const [a, b] = [chain.from, chain.to];
  let halves: [Cubic, Cubic];
  if (samePoint(c[1], c[0], 1e-9) && samePoint(c[2], c[3], 1e-9)) halves = [[a, a, q, q], [q, q, b, b]];
  else {
    const [head, tail] = [subCubic(c, 0, t), subCubic(c, t, 1)];
    halves = [[a, head[1], head[2], q], [q, tail[1], tail[2], b]];
  }
  return { shape: rebuildChainsInto(shape, chains, new Map([[index, halves]])), point: q };
}

/**
 * Convert Anchor Point com clique num ponto de curva: as alças do próprio ponto `anchor` vão para cima dele. Em
 * cada pedaço com uma ponta em `anchor` (um pedaço fechado conta as duas) a alça desse lado passa a ser `anchor`;
 * a da outra ponta fica. Os pedaços mudados são refeitos (`rebuildChains`); os outros ficam com os mesmos objetos.
 * null se nenhuma alça do ponto estava fora dele (canto, ponta de reta, ponto que não é de ancoragem). Pura.
 */
export function collapseHandles(shape: Shape, anchor: Point): Shape | null {
  if (!isAnchor(shape, anchor)) return null;
  const chains = allChains(shape);
  const cubics = new Map<number, Cubic>();
  for (const { chain, end } of handlesAt(chains, anchor)) {
    const point = chains[chain]![end];
    const h = handleOf(cubics.get(chain) ?? chainCubic(shape, chains[chain]!), end);
    if (Math.hypot(h[0] - point[0], h[1] - point[1]) <= HANDLE_EPS) continue;
    setHandle(shape, chains, cubics, chain, end, point);
  }
  return cubics.size ? rebuildChains(shape, chains, cubics) : null;
}

/**
 * A alça livre guardada na ponta `end`: o trecho (`run`) da aresta do pedaço que toca a ponta; `free.end` se
 * `run.cubic[3]` é `end` (1 twip), `free.start` se `run.cubic[0]` é. só quando o pedaço da ponta é o trecho inteiro (as
 * duas pontas da cúbica do trecho batem, 1 twip, com as do pedaço); o pedaço de um trecho cortado por outra forma não tem alça livre
 *. null se `end` não é ponta de caminho ou não há. Pura.
 */
export function freeHandleAt(shape: Shape, end: Point): Point | null {
  const chains = allChains(shape);
  const here = handlesAt(chains, end);
  if (here.length !== 1) return null;
  const chain = chains[here[0]!.chain]!;
  const key = pointKey(end);
  // A aresta do pedaço que tem a ponta em `end`: a primeira ou a última do pedaço.
  const edge = [chain.edges[0]!, chain.edges.at(-1)!].map((i) => shape.edges[i]!).find((e) => pointKey(e.seg.a) === key || pointKey(e.seg.b) === key);
  const run = edge?.run;
  if (!run?.free) return null;
  // Só vale enquanto o pedaço da ponta é o trecho inteiro: o corte por outra forma deixa o pedaço menor e a alça some.
  const whole = wholeRunFree(shape, chain);
  if (!whole) return null;
  return (pointKey(chain.from) === key ? whole.from : whole.to) ?? null;
}

/**
 * Arraste em cima da ponta de um caminho aberto: a alça do pedaço da ponta `end`, do lado de `end`, passa a
 * `arrival` (`setHandle` + `rebuildChains`: trecho novo, sem alça livre, sem fundir nem recalcular cruzamentos). null se
 * `end` não é ponta (um pedaço só) ou a alça já é `arrival`. Pura.
 */
export function setEndArrival(shape: Shape, end: Point, arrival: Point): Shape | null {
  const chains = allChains(shape);
  const here = handlesAt(chains, end);
  if (here.length !== 1) return null;
  const { chain, end: at } = here[0]!;
  if (samePoint(handleOf(chainCubic(shape, chains[chain]!), at), arrival, 1e-9)) return null;
  const cubics = new Map<number, Cubic>();
  setHandle(shape, chains, cubics, chain, at, arrival);
  return rebuildChains(shape, chains, cubics);
}

// ---------- Apagar ----------

interface Link {
  chain: number;
  /** Ponta do pedaço que toca o nó. */
  at: 'from' | 'to';
}

/**
 * Delete: apaga os pontos selecionados. Em cada caminho, cada sequência de pontos apagados entre dois
 * pontos que ficam (p antes, q depois, no sentido do caminho) vira UM pedaço de p a q:
 * - todos os pedaços trocados são retas sem trecho → `lineSeg(p, q)`;
 * - senão → cúbica [p, alça de p do pedaço que sai de p, alça de q do pedaço que chega em q, q]
 *   (a alça de uma reta é a própria ponta) em `cubicToSegments`, num trecho novo.
 * Lados do pedaço novo: os do pedaço que sai de p (no sentido do caminho); traço: o dele.
 * Ponto apagado na ponta de um caminho aberto, ou num vértice de 3+ pedaços: os pedaços que saem dele
 * até os próximos pontos somem. Caminho fechado com um ponto só ou nenhum: some inteiro.
 * Pedaço novo com a mesma geometria de uma aresta que já existe: fica a existente, com o traço dela; em
 * cada lado, o preenchimento em que as duas concordam (o preso entre as duas some).
 * Depois, o preenchimento que ficou sem borda fechada some (`dropOpenFills`: o retângulo cruzado que perde o lado de cima perde
 * também o vermelho) e vem a mesma limpeza de `moveAnchors`. `sub`: points = []; paths = os que ainda têm o seed como
 * ponto, ou outro ponto do mesmo caminho. null sem ponto selecionado.
 */
export function deleteAnchors(shape: Shape, sub: Subselection): SubEdit | null {
  if (!sub.points.length) return null;
  const vmap = vertexMap(shape);
  const deleted = new Set<string>();
  for (const p of sub.points) {
    const v = vmap.get(pointKey(p));
    if (v && !isHidden(shape, v)) deleted.add(pointKey(p));
  }
  if (!deleted.size) return null;

  const chains = buildChains(shape, vmap, allEdges(shape));
  const nodes = new Map<string, Link[]>();
  chains.forEach((c, chain) => {
    for (const at of ['from', 'to'] as const) {
      const key = pointKey(c[at]);
      if (!nodes.has(key)) nodes.set(key, []);
      nodes.get(key)!.push({ chain, at });
    }
  });

  // Pedaços que somem: os que saem de um ponto apagado que não é de passagem (ponta, junção), e, em cascata,
  // os que ficam do outro lado de um ponto de passagem apagado que perdeu um dos pedaços.
  const removed = new Set<number>();
  for (const key of deleted) {
    const links = nodes.get(key) ?? [];
    if (links.length !== 2) for (const l of links) removed.add(l.chain);
  }
  for (let changed = true; changed; ) {
    changed = false;
    for (const key of deleted) {
      const links = nodes.get(key) ?? [];
      if (links.length === 2 && links.some((l) => removed.has(l.chain)) && links.some((l) => !removed.has(l.chain))) {
        for (const l of links) removed.add(l.chain);
        changed = true;
      }
    }
  }

  // Grupos: sequências de pedaços ligados por pontos de passagem apagados; cada uma vira um pedaço de p a q.
  const passing = (key: string) => deleted.has(key) && (nodes.get(key)?.length ?? 0) === 2 && !nodes.get(key)!.some((l) => removed.has(l.chain));
  const grouped = new Set<number>();
  const fresh: Edge[] = [];
  const dropped = new Set<number>();
  for (const c of removed) for (const i of chains[c]!.edges) dropped.add(i);

  /** Do pedaço `start`, a partir da ponta que fica (`startAt`), até a próxima ponta que fica. */
  const walkFrom = (start: number, startAt: 'from' | 'to') => {
    const walk: { chain: number; backward: boolean }[] = [];
    let chain = start;
    let backward = startAt === 'to';
    for (;;) {
      walk.push({ chain, backward });
      grouped.add(chain);
      const exitAt = backward ? 'from' : 'to';
      const end = chains[chain]![exitAt];
      if (!passing(pointKey(end))) return { walk, end };
      const next = nodes.get(pointKey(end))!.find((l) => l.chain !== chain || l.at !== exitAt)!;
      if (grouped.has(next.chain)) return { walk, end: null };
      chain = next.chain;
      backward = next.at === 'to';
    }
  };

  chains.forEach((c, index) => {
    if (removed.has(index) || grouped.has(index)) return;
    const [fromPassing, toPassing] = [passing(pointKey(c.from)), passing(pointKey(c.to))];
    if (fromPassing === toPassing) return; // sem ponto apagado, ou pedaço do meio de um grupo
    const startAt = fromPassing ? 'to' : 'from';
    const { walk, end } = walkFrom(index, startAt);
    for (const w of walk) for (const i of chains[w.chain]!.edges) dropped.add(i);
    const p = c[startAt];
    // Caminho fechado que fica com um ponto só: some inteiro.
    if (end && pointKey(end) !== pointKey(p)) fresh.push(...bridge(shape, chains, walk, p, end));
  });
  // Laços só de pontos apagados de passagem (nenhum ponto fica): somem.
  chains.forEach((c, index) => {
    if (removed.has(index) || grouped.has(index)) return;
    if (passing(pointKey(c.from)) && passing(pointKey(c.to))) for (const i of c.edges) dropped.add(i);
  });

  const kept = shape.edges.filter((_, i) => !dropped.has(i));
  const edges = [...kept];
  for (const f of fresh) {
    const k = edges.findIndex((e) => sameGeometry(e.seg, f.seg));
    if (k < 0) {
      edges.push(f);
      continue;
    }
    // Sobre uma aresta que já existe: fica ela, com o traço dela, e só os lados em que as duas concordam.
    const e = edges[k]!;
    const same = samePoint(e.seg.a, f.seg.a, 1e-6);
    const [fl, fr] = same ? [f.left, f.right] : [f.right, f.left];
    edges[k] = { ...e, left: sameFill(e.left, fl) ? e.left : null, right: sameFill(e.right, fr) ? e.right : null };
  }
  const next = tidy(dropOpenFills(edges));

  // Caminhos que ficam: o seed, se ainda é ponto; senão outro ponto do mesmo caminho de antes.
  const nextVmap = vertexMap(next);
  const stillAnchor = (p: Point) => {
    const v = nextVmap.get(pointKey(p));
    return !!v && !isHidden(next, v) && !deleted.has(pointKey(p));
  };
  const paths: Point[] = [];
  const covered = new Set<number>();
  for (const seed of sub.paths) {
    const pick = stillAnchor(seed)
      ? seed
      : componentOf(shape, vmap, seed)
          .flatMap((i) => [shape.edges[i]!.seg.a, shape.edges[i]!.seg.b])
          .find(stillAnchor);
    // Dois caminhos antigos que viraram um só mostram um seed só.
    if (!pick || nextVmap.get(pointKey(pick))!.ends.some((x) => covered.has(x.edge))) continue;
    paths.push(pick);
    for (const i of componentOf(next, nextVmap, pick)) covered.add(i);
  }
  return { shape: next, sub: { paths, points: [] } };
}

/** A primeira aresta que o pedaço percorre ao ser seguido no sentido do passo, e se é percorrida de b para a. */
function leadOf(chain: Chain, backward: boolean): { edge: number; reversed: boolean } {
  return backward ? { edge: chain.edges.at(-1)!, reversed: !chain.reversed.at(-1)! } : { edge: chain.edges[0]!, reversed: chain.reversed[0]! };
}

/** O pedaço novo entre p e q no lugar de uma sequência de pedaços (`walk`, de p a q). */
function bridge(shape: Shape, chains: readonly Chain[], walk: readonly { chain: number; backward: boolean }[], p: Point, q: Point): Edge[] {
  // Sentido do caminho: o da primeira aresta do primeiro pedaço, como guardada. Se vier ao contrário, vira.
  const flip = leadOf(chains[walk[0]!.chain]!, walk[0]!.backward).reversed;
  const steps = flip ? [...walk].reverse().map((w) => ({ chain: w.chain, backward: !w.backward })) : walk;
  const [from, to] = flip ? [q, p] : [p, q];

  // Lados e traço do pedaço que sai de `from`, no sentido do caminho.
  const lead = leadOf(chains[steps[0]!.chain]!, steps[0]!.backward);
  const e0 = shape.edges[lead.edge]!;
  const style = { ...sidesOf(e0, lead.reversed), stroke: e0.stroke };

  const plainLine = (c: Chain) => c.edges.length === 1 && shape.edges[c.edges[0]!]!.seg.line && !shape.edges[c.edges[0]!]!.run;
  if (steps.every((s) => plainLine(chains[s.chain]!))) return [{ seg: lineSeg(from, to), ...style }];
  const cubicOf = (s: { chain: number; backward: boolean }): Cubic => {
    const c = chainCubic(shape, chains[s.chain]!);
    return s.backward ? reverseCubic(c) : c;
  };
  const first = cubicOf(steps[0]!);
  const last = cubicOf(steps.at(-1)!);
  return edgesFromCubic([from, first[1], last[2], to], style);
}
