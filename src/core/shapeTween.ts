// Shape Tween: a interpolação de forma entre dois keyframes, como o original a faz.
// Fonte do tween, contornos normalizados, correspondência (ordem, sobras, corte pelas frações do perímetro), interpolação de arestas, cores,
// traços e gradientes, Ease, o estado (funciona ou quebrado) e o quadro mostrado. Código puro e imutável: só devolve objetos novos; os memos
// são WeakMap por identidade de Keyframe, que é imutável.

import { keyframeAt, type FrameContent, type Keyframe, type Layer, type ShapeHint } from './document';
import { easedFraction } from './ease';
import { classicFrameAt, classicTweenState } from './classicTween';
import { gridMatrix } from './fixedMatrix';
import type { Gradient } from './gradient';
import { parseColor, toColor } from './color';
import {
  closestPoint,
  lineSeg,
  curveSeg,
  pointAt,
  quantize,
  reverse,
  sameGeometry,
  segmentLength,
  subSegment,
  tAtLength,
  type Point,
  type Segment,
} from './geometry';
import { placedElement } from './group';
import { unionOfLoops } from './planar';
import {
  directedSeg,
  emptyShape,
  gradientFill,
  hatchFill,
  loopArea,
  mergeShapes,
  paintKey,
  sameHatchSource,
  shapeFaces,
  strokePaintOf,
  withStrokePaint,
  type Edge,
  type Fill,
  type Shape,
  type Stroke,
} from './shape';
import { strokeChains } from './strokePaint';

// O Ease passou para ease.ts, que também serve o Classic Tween; quem já importa daqui não muda.
export { EASE_MIN, EASE_MAX, easedFraction } from './ease';

/** A fração já com o Ease do quadro `frame` no trecho de `key` (start < frame < start + duration). */
export function tweenFraction(key: Keyframe, frame: number): number {
  return easedFraction((frame - key.start) / key.duration, key.ease ?? 0);
}

// ---- Fonte e contornos ----

/**
 * A fonte do tween: a forma solta (se tem arestas) e cada Drawing Object posto (placedElement), na ordem da pilha. Grupos e instâncias não
 * entram. [] = o keyframe não serve de ponta do tween.
 */
export function tweenSources(content: FrameContent): Shape[] {
  const out: Shape[] = [];
  if (content.shape.edges.length > 0) out.push(content.shape);
  for (const e of content.elements) {
    if (!e.drawingObject || e.instance) continue;
    const shape = placedElement(e).shape;
    if (shape.edges.length > 0) out.push(shape);
  }
  return out;
}

/** Um contorno normalizado: sentido horário da tela, começa no vértice mais à esquerda (empate: o de cima); `hole` = era buraco. */
export interface TweenContour {
  readonly segs: readonly Segment[];
  readonly closed: boolean;
  readonly hole: boolean;
}
export interface FillContour extends TweenContour {
  readonly fill: Fill;
}
export interface StrokeContour extends TweenContour {
  readonly stroke: Stroke;
}

/** a vem antes de b: mais à esquerda, empate o de cima. */
const before = (a: Point, b: Point): boolean => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);

const reverseLoop = (segs: readonly Segment[]): Segment[] => segs.map(reverse).reverse();

function rotateToLeftmost(segs: readonly Segment[]): Segment[] {
  let best = 0;
  segs.forEach((s, i) => {
    if (before(s.a, segs[best]!.a)) best = i;
  });
  return [...segs.slice(best), ...segs.slice(0, best)];
}

const byStart = <T extends TweenContour>(list: T[]): T[] =>
  list
    .map((c, i) => [c, i] as const)
    .sort(([a, i], [b, j]) => a.segs[0]!.a[0] - b.segs[0]!.a[0] || a.segs[0]!.a[1] - b.segs[0]!.a[1] || i - j)
    .map(([c]) => c);

/**
 * Os contornos das fontes: cada laço de cada região (o de fora e os buracos) com a cor da região e cada cadeia de traço (aberta ou fechada) com o
 * traço dela, normalizados e ordenados pelo ponto de partida (x, depois y).
 */
export function tweenContours(sources: readonly Shape[]): { fills: FillContour[]; strokes: StrokeContour[] } {
  const fills: FillContour[] = [];
  const strokes: StrokeContour[] = [];
  for (const shape of sources) {
    /** Os laços de preenchimento desta forma, no sentido horário e do vértice mais à esquerda (os mesmos de `fills`). */
    const loops: Segment[][] = [];
    for (const face of shapeFaces(shape)) {
      face.loops.forEach((loop, k) => {
        let segs = loop.map((es) => directedSeg(shape, es));
        if (segs.length === 0) return;
        if (loopArea(segs) < 0) segs = reverseLoop(segs);
        const normalized = rotateToLeftmost(segs);
        loops.push(normalized);
        fills.push({ segs: normalized, closed: true, hole: k > 0, fill: face.fill });
      });
    }
    const wholeLoops = new Set<Segment[]>();
    for (const chain of strokeChains(shape)) {
      let segs = chain.edges.map((e) => e.seg);
      if (segs.length === 0) continue;
      const stroke = chain.edges[0]!.stroke!;
      // Cadeia aberta que corre só por arestas de um laço de preenchimento (um trapézio com o traço em três lados): nos quadros do meio o original traça o laço
      // inteiro, também o lado que não tem traço em nenhum dos dois keyframes ("Aula 02 - sobrecarga", camadas Aterro, F6 dos quadros
      // 4 a 6); o laço vale como contorno fechado e entra uma vez só, com o traço da primeira cadeia dele.
      if (!chain.closed) {
        const along = loops.find((l) => segs.every((s) => l.some((t) => sameGeometry(s, t))));
        if (along) {
          if (!wholeLoops.has(along)) {
            wholeLoops.add(along);
            strokes.push({ segs: along, closed: true, hole: false, stroke });
          }
          continue;
        }
      }
      if (chain.closed) {
        if (loopArea(segs) < 0) segs = reverseLoop(segs);
        strokes.push({ segs: rotateToLeftmost(segs), closed: true, hole: false, stroke });
      } else {
        if (before(segs.at(-1)!.b, segs[0]!.a)) segs = reverseLoop(segs);
        strokes.push({ segs, closed: false, hole: false, stroke });
      }
    }
  }
  return { fills: byStart(fills), strokes: byStart(strokes) };
}

// ---- Correspondência ----

/** Um par já cortado nas mesmas frações: from[k] vai em to[k]. */
export interface PathPair {
  readonly from: readonly Segment[];
  readonly to: readonly Segment[];
  readonly closed: boolean;
  readonly hole: boolean;
}
export interface FillPair extends PathPair {
  readonly fromFill: Fill;
  readonly toFill: Fill;
}
export interface StrokePair extends PathPair {
  readonly fromStroke: Stroke;
  readonly toStroke: Stroke;
}
export interface TweenPairing {
  readonly fills: readonly FillPair[];
  readonly strokes: readonly StrokePair[];
}

/**
 * Dois vértices a menos disto de distância ao longo do perímetro (px) contam como o mesmo ponto: o original não deixa um pedaço de décimos de pixel entre
 * dois cortes quase iguais (st-two-one junta dois de 0,6 px; o corte de st-rect-oval cai a ~2 twips do exato). Valor medido grosso, não isolado.
 */
const SAME_POINT_PX = 0.15;
const perimeter = (segs: readonly Segment[]): number => segs.reduce((sum, s) => sum + segmentLength(s), 0);

/** As frações (0 a 1, exclusivo) do perímetro em que cada vértice interno do contorno fica. */
function vertexFractions(segs: readonly Segment[]): number[] {
  const lens = segs.map(segmentLength);
  const total = lens.reduce((a, b) => a + b, 0);
  if (total <= 0) return [];
  const out: number[] = [];
  let run = 0;
  for (let i = 0; i < segs.length - 1; i++) {
    run += lens[i]!;
    out.push(run / total);
  }
  return out;
}

/** Corta um contorno nas frações dadas (0 < u < 1, crescentes) do perímetro; as que caem num vértice dele não cortam. */
export function cutAtFractions(segs: readonly Segment[], fractions: readonly number[], same = 1e-6): Segment[] {
  const lens = segs.map(segmentLength);
  const total = lens.reduce((a, b) => a + b, 0);
  if (total <= 0) return [...segs];
  const out: Segment[] = [];
  let run = 0;
  segs.forEach((s, i) => {
    const c0 = run / total;
    run += lens[i]!;
    const c1 = run / total;
    const inside = fractions.filter((u) => u > c0 + same && u < c1 - same);
    if (inside.length === 0) {
      out.push(s);
      return;
    }
    // Os pontos dos cortes vão para a grade de twips, como nos registros do .swf (st-line-rect: o corte da reta cai em 157,2 e não em 157,14).
    let t0 = 0;
    for (const u of inside) {
      const t = tAtLength(s, ((u - c0) / (c1 - c0)) * lens[i]!);
      out.push(gridSegment(subSegment(s, t0, t), t0 === 0 ? s.a : undefined));
      t0 = t;
    }
    out.push(gridSegment(subSegment(s, t0, 1), undefined, s.b));
  });
  return out;
}

/** O trecho com as pontas e o controle na grade de twips; `a` e `b` dados são as pontas originais do trecho (já na grade, intocadas). */
function gridSegment(s: Segment, a?: Point, b?: Point): Segment {
  const [pa, pb] = [a ?? quantize(s.a), b ?? quantize(s.b)];
  return s.line ? lineSeg(pa, pb) : curveSeg(pa, quantize(s.c), pb);
}

/** Cada ponta do par cortada na união das frações dos vértices das duas. */
function cutPair(a: TweenContour, b: TweenContour, hinted = false): { from: Segment[]; to: Segment[] } {
  // O mesmo número de trechos, os dois fechados ou os dois abertos: o k-ésimo vai no k-ésimo, sem corte pelas frações.
  // Com shape hints (e nos trechos entre dois hints) a regra não vale: o original corta pela união (shg-2); a regra com hints não foi conferida.
  if (!hinted && a.segs.length === b.segs.length && a.closed === b.closed) return { from: [...a.segs], to: [...b.segs] };
  const all = [...vertexFractions(a.segs), ...vertexFractions(b.segs)].sort((x, y) => x - y);
  const cutWith = (same: number): { from: Segment[]; to: Segment[] } => {
    const union: number[] = [];
    for (const u of all) if (union.length === 0 || u - union.at(-1)! > same) union.push(u);
    return { from: cutAtFractions(a.segs, union, same), to: cutAtFractions(b.segs, union, same) };
  };
  const cut = cutWith(Math.max(1e-6, SAME_POINT_PX / Math.max(1e-9, Math.min(perimeter(a.segs), perimeter(b.segs)))));
  // O limite de "mesmo ponto" é uma fração do contorno MENOR: com um lado de uns décimos de pixel (um traço de 0,16 px contra um laço de 250 px) o limite passa de 100 % do
  // perímetro, nenhum vértice corta ninguém e os dois lados saem com números de trechos diferentes (9 contra 2), que o desenho do quadro do meio não aguenta (lerpSegment
  // lê o par que não existe). Só o corte por vértices distintos (1e-6, o do mesmo ponto exato) fecha as contas; sem o descompasso nada muda.
  return cut.from.length === cut.to.length ? cut : cutWith(1e-6);
}

// ---- Shape hints ----

/** Um hint vale num contorno a até isto (px) de alguma aresta dele; o mesmo limite da cor do marcador (2 twips). */
export const HINT_CONTOUR_TOLERANCE = 0.1;

/** Um contorno fechado com o comprimento de arco de cada vértice: cum = [0, l0, l0 + l1, …, P]. */
interface Loop {
  readonly segs: readonly Segment[];
  readonly cum: readonly number[];
  readonly total: number;
}
function loopOf(segs: readonly Segment[]): Loop {
  const cum = [0];
  for (const s of segs) cum.push(cum.at(-1)! + segmentLength(s));
  return { segs, cum, total: cum.at(-1)! };
}

/**
 * A posição de `p` no contorno: o comprimento de arco do ponto mais perto, de 0 (exclusivo) a P: no começo vale P. A menos de SAME_POINT_PX de um
 * vértice vai para o vértice (absorve o y = 5999 dos pontos do original e evita pedaços de 1 twip). null se `p` está a mais de HINT_CONTOUR_TOLERANCE de
 * qualquer aresta.
 */
function loopPosition(loop: Loop, p: Point): number | null {
  let best = Infinity;
  let pos = 0;
  loop.segs.forEach((s, i) => {
    const c = closestPoint(s, p);
    if (c.distance < best) {
      best = c.distance;
      pos = loop.cum[i]! + segmentLength(subSegment(s, 0, c.t));
    }
  });
  if (best > HINT_CONTOUR_TOLERANCE + 1e-9 || loop.total <= 0) return null;
  for (const v of loop.cum) if (Math.abs(pos - v) <= SAME_POINT_PX) pos = v;
  return pos <= 0 ? loop.total : pos;
}

/** O trecho do contorno entre os comprimentos de arco from e to (0 ≤ from ≤ to ≤ P); os pontos de corte novos vão para a grade de twips. */
function subPath(loop: Loop, from: number, to: number): Segment[] {
  const out: Segment[] = [];
  loop.segs.forEach((s, i) => {
    const [c0, c1] = [loop.cum[i]!, loop.cum[i + 1]!];
    const [lo, hi] = [Math.max(from, c0), Math.min(to, c1)];
    if (hi - lo <= 1e-9) return;
    const [t0, t1] = [lo <= c0 + 1e-9 ? 0 : tAtLength(s, lo - c0), hi >= c1 - 1e-9 ? 1 : tAtLength(s, hi - c0)];
    out.push(t0 === 0 && t1 === 1 ? s : gridSegment(subSegment(s, t0, t1), t0 === 0 ? s.a : undefined, t1 === 1 ? s.b : undefined));
  });
  return out;
}

function pointAtLength(loop: Loop, pos: number): Point {
  for (let i = 0; i < loop.segs.length; i++) {
    const s = loop.segs[i]!;
    if (pos <= loop.cum[i + 1]! + 1e-9) return pos <= loop.cum[i]! + 1e-9 ? s.a : quantize(pointAt(s, tAtLength(s, pos - loop.cum[i]!)));
  }
  return loop.segs.at(-1)!.b;
}

/** O mesmo contorno começando no comprimento de arco `pos` (pos = P: como está). */
const rotatedLoop = (loop: Loop, pos: number): Loop => loopOf([...subPath(loop, pos, loop.total), ...subPath(loop, 0, pos)]);

const asCurve = (s: Segment): Segment => (s.line ? curveSeg(s.a, s.c, s.b) : s);

/**
 * Os dois lados de um par cortados pelos hints: from[k] vai em to[k]. null = nenhum hint válido para este par
 * (contornos fechados dos dois lados, partida sobre o de partida e chegada sobre o de chegada): o chamador usa o corte.
 */
export function hintedCut(a: TweenContour, b: TweenContour, hints: readonly ShapeHint[]): { from: Segment[]; to: Segment[] } | null {
  if (!a.closed || !b.closed || hints.length === 0) return null;
  const [la, lb] = [loopOf(a.segs), loopOf(b.segs)];
  const valid: { posA: number; posB: number; end: Point }[] = [];
  for (const h of hints) {
    const [pa, pb] = [loopPosition(la, h.start), loopPosition(lb, h.end)];
    if (pa !== null && pb !== null) valid.push({ posA: pa, posB: pb, end: h.end });
  }
  if (valid.length === 0) return null;
  let fromLoop = la;
  let toLoop = lb;
  let posA = valid.map((v) => v.posA);
  let posB = valid.map((v) => v.posB);
  if (valid.length >= 2) {
    // Os contornos passam a começar no primeiro hint válido (o a), que fica na posição 0; os outros ocupam (0, P].
    const rel = (pos: number, base: number, total: number): number => (pos - base <= 1e-9 ? pos - base + total : pos - base);
    const relative = (loop: Loop, list: readonly number[]): number[] => list.slice(1).map((p) => rel(p, list[0]!, loop.total));
    const startA = rotatedLoop(la, posA[0]!);
    const othersA = relative(la, posA);
    const cw = { loop: rotatedLoop(lb, posB[0]!), others: relative(lb, posB) };
    let chosen = cw;
    if (valid.length >= 3) {
      // O sentido de chegada em que as posições (fração do perímetro) ficam mais perto das de partida; empate: anti-horário.
      const rev = loopOf(lb.segs.map(reverse).reverse());
      const revPos = valid.map((v) => loopPosition(rev, v.end)!);
      const ccw = { loop: rotatedLoop(rev, revPos[0]!), others: relative(rev, revPos) };
      const cost = (o: { loop: Loop; others: number[] }): number => {
        const [x, y] = [othersA.map((p) => p / startA.total).sort((p, q) => p - q), o.others.map((p) => p / o.loop.total).sort((p, q) => p - q)];
        return x.reduce((sum, p, i) => sum + Math.abs(p - y[i]!), 0);
      };
      chosen = cost(cw) < cost(ccw) - 1e-9 ? cw : ccw;
    }
    fromLoop = startA;
    toLoop = chosen.loop;
    posA = othersA;
    posB = chosen.others;
  }
  const limits = (loop: Loop, list: readonly number[]): number[] => [0, ...[...list].sort((x, y) => x - y), loop.total];
  const [limA, limB] = [limits(fromLoop, posA), limits(toLoop, posB)];
  const from: Segment[] = [];
  const to: Segment[] = [];
  for (let k = 0; k + 1 < limA.length; k++) {
    const [pa, pb] = [subPath(fromLoop, limA[k]!, limA[k + 1]!), subPath(toLoop, limB[k]!, limB[k + 1]!)];
    if (pa.length === 0 && pb.length === 0) continue;
    // Trecho vazio: o lado vazio vira uma reta de comprimento zero no ponto e o outro, uma reta só do começo ao fim dele.
    if (pa.length === 0 || pb.length === 0) {
      const [dotA, dotB] = [pointAtLength(fromLoop, limA[k]!), pointAtLength(toLoop, limB[k]!)];
      from.push(pa.length === 0 ? lineSeg(dotA, dotA) : lineSeg(pa[0]!.a, pa.at(-1)!.b));
      to.push(pb.length === 0 ? lineSeg(dotB, dotB) : lineSeg(pb[0]!.a, pb.at(-1)!.b));
      continue;
    }
    const cut = cutPair({ segs: pa, closed: false, hole: false }, { segs: pb, closed: false, hole: false }, true);
    // Com hints o original faz de cada reta um trecho curvo (controle no meio): os quadros do meio saem com a curva arredondada na grade de twips
    // (shg-3, F6 do quadro 5: [163.15,100] [236.85,110.55] [310.55,121.05]); só o par com um lado vazio fica reto.
    from.push(...cut.from.map(asCurve));
    to.push(...cut.to.map(asCurve));
  }
  return { from, to };
}

/** O i-ésimo de um lado vai no min(i, m − 1)-ésimo do outro: as sobras vão para o último. */
function pairIndices(n: number, m: number): [number, number][] {
  if (n === 0 || m === 0) return [];
  return Array.from({ length: Math.max(n, m) }, (_, i): [number, number] => [Math.min(i, n - 1), Math.min(i, m - 1)]);
}

/** O traço de um lado que não tem traço nenhum: o do outro, com espessura 0 e alfa 0 (st-stroke-appear, st-stroke-vanish). */
function vanishedStroke(of: Stroke): Stroke {
  const paint = withStrokePaint({ ...of, thickness: 0 }, { color: toColor({ ...(parseColor(of.color) ?? { r: 0, g: 0, b: 0, a: 255 }), a: 0 }) });
  return paint;
}

/** A correspondência do original: ordem, sobras, lado sem o tipo e corte pela união das frações dos vértices. */
export function pairTween(from: readonly Shape[], to: readonly Shape[], hints: readonly ShapeHint[] = []): TweenPairing {
  const a = tweenContours(from);
  const b = tweenContours(to);
  const fills: FillPair[] = pairIndices(a.fills.length, b.fills.length).map(([i, j]) => {
    const [x, y] = [a.fills[i]!, b.fills[j]!];
    const cut = hintedCut(x, y, hints) ?? cutPair(x, y, hints.length > 0);
    return { ...cut, closed: true, hole: x.hole || y.hole, fromFill: x.fill, toFill: y.fill };
  });
  // Traço que só existe num lado: o outro usa os laços de preenchimento dele como caminho.
  const left: TweenContour[] = a.strokes.length > 0 || b.strokes.length === 0 ? a.strokes : a.fills;
  const right: TweenContour[] = b.strokes.length > 0 || a.strokes.length === 0 ? b.strokes : b.fills;
  const strokes: StrokePair[] = pairIndices(left.length, right.length).map(([i, j]) => {
    const [x, y] = [left[i]!, right[j]!];
    let cut = hintedCut(x, y, hints) ?? cutPair(x, y, hints.length > 0);
    // Cadeia aberta contra fechada (st-line-rect): a aberta ganha um trecho que volta do fim ao começo e a fechada, um trecho de comprimento zero.
    if (x.closed !== y.closed) {
      const open = x.closed ? cut.to : cut.from;
      const closing = lineSeg(open.at(-1)!.b, open[0]!.a);
      const point = lineSeg((x.closed ? cut.from : cut.to)[0]!.a, (x.closed ? cut.from : cut.to)[0]!.a);
      cut = x.closed ? { from: [...cut.from, point], to: [...cut.to, closing] } : { from: [...cut.from, closing], to: [...cut.to, point] };
    }
    const xs = 'stroke' in x ? (x as StrokeContour).stroke : undefined;
    const ys = 'stroke' in y ? (y as StrokeContour).stroke : undefined;
    return {
      ...cut,
      closed: x.closed && y.closed,
      hole: false,
      fromStroke: xs ?? vanishedStroke(ys!),
      toStroke: ys ?? vanishedStroke(xs!),
    };
  });
  return { fills, strokes };
}

// ---- Interpolação ----

const lerp = (a: number, b: number, f: number): number => a + (b - a) * f;
const lerpPoint = (a: Point, b: Point, f: number): Point => [lerp(a[0], b[0], f), lerp(a[1], b[1], f)];

/** a, c e b em linha reta; reta com reta continua reta, reta com curva vira quadrática (o controle da reta é o meio dela). */
export function lerpSegment(a: Segment, b: Segment, f: number): Segment {
  const [pa, pc, pb] = [lerpPoint(a.a, b.a, f), lerpPoint(a.c, b.c, f), lerpPoint(a.b, b.b, f)];
  return a.line && b.line ? lineSeg(pa, pb) : curveSeg(pa, pc, pb);
}

function lerpColor(a: string, b: string, f: number): string {
  const x = parseColor(a) ?? { r: 0, g: 0, b: 0, a: 255 };
  const y = parseColor(b) ?? { r: 0, g: 0, b: 0, a: 255 };
  return toColor({ r: Math.round(lerp(x.r, y.r, f)), g: Math.round(lerp(x.g, y.g, f)), b: Math.round(lerp(x.b, y.b, f)), a: Math.round(lerp(x.a, y.a, f)) });
}

/** A cor sólida vista como gradiente do outro lado: a cor dela em todos os ponteiros (st-solid-grad). */
const solidAs = (color: string, g: Gradient): Gradient => ({ ...g, stops: g.stops.map((s) => ({ color, position: s.position })) });

function lerpGradient(a: Gradient, b: Gradient, f: number): Gradient {
  const n = Math.max(a.stops.length, b.stops.length);
  const stops = Array.from({ length: n }, (_, i) => {
    const [x, y] = [a.stops[Math.min(i, a.stops.length - 1)]!, b.stops[Math.min(i, b.stops.length - 1)]!];
    return { color: lerpColor(x.color, y.color, f), position: Math.round(lerp(x.position, y.position, f)) };
  });
  const [m, k] = [a.matrix, b.matrix];
  // O foco como as posições dos ponteiros (inteiro); 0 sem chave.
  const focal = Math.round(lerp(a.focalPoint ?? 0, b.focalPoint ?? 0, f));
  return {
    ...(focal ? { focalPoint: focal } : {}),
    kind: a.kind,
    overflow: a.overflow,
    linearRGB: a.linearRGB,
    stops,
    matrix: { a: lerp(m.a, k.a, f), b: lerp(m.b, k.b, f), c: lerp(m.c, k.c, f), d: lerp(m.d, k.d, f), tx: lerp(m.tx, k.tx, f), ty: lerp(m.ty, k.ty, f) },
  };
}

/** Cada canal (com o alfa) em linha reta, arredondado; gradientes pelos ponteiros e pela matriz (grad-*); a hachura da mesma fonte pela matriz e pela cor das linhas, qualquer outro par com hachura fica na pintura de partida. */
export function lerpFill(a: Fill, b: Fill, f: number): Fill {
  if (a.hatch || b.hatch) {
    if (!a.hatch || !b.hatch || !sameHatchSource(a.hatch.source, b.hatch.source)) return a;
    const [m, k] = [a.hatch.matrix, b.hatch.matrix];
    // Só a pronta tem cor (o símbolo traz as próprias); sem a cor num dos lados, o preto de uma pronta sem cor.
    const color = 'preset' in a.hatch.source && (a.hatch.color !== undefined || b.hatch.color !== undefined) ? lerpColor(a.hatch.color ?? '#000000', b.hatch.color ?? '#000000', f) : undefined; // doc-color: a pronta sem cor desenha em preto
    return hatchFill({
      source: a.hatch.source,
      matrix: { a: lerp(m.a, k.a, f), b: lerp(m.b, k.b, f), c: lerp(m.c, k.c, f), d: lerp(m.d, k.d, f), tx: lerp(m.tx, k.tx, f), ty: lerp(m.ty, k.ty, f) },
      ...(color !== undefined ? { color } : {}),
    });
  }
  if (!a.gradient && !b.gradient) return { color: lerpColor(a.color, b.color, f) };
  const ga = a.gradient ?? solidAs(a.color, b.gradient!);
  const gb = b.gradient ?? solidAs(b.color, a.gradient!);
  return gradientFill(lerpGradient(ga, gb, f));
}

/** Cor (ou gradiente) e espessura em linha reta; Cap, Join, Miter, padrão, Scale e Hinting vêm do lado de partida. */
export function lerpStroke(a: Stroke, b: Stroke, f: number): Stroke {
  return withStrokePaint({ ...a, thickness: lerp(a.thickness, b.thickness, f) }, lerpFill(strokePaintOf(a), strokePaintOf(b), f));
}

/** Um preenchimento do quadro interpolado: pintado de uma vez com a regra par-ímpar sobre todos os laços (o de fora no horário, o buraco no anti-horário). */
export interface TweenFill {
  readonly fill: Fill;
  readonly loops: readonly (readonly Segment[])[];
}
/** O quadro interpolado: não é planar e não se seleciona. `strokes` só tem arestas com traço, cada contorno em sequência. */
export interface TweenFrame {
  readonly kind: 'tween';
  readonly fills: readonly TweenFill[];
  readonly strokes: Shape;
}

export const isTweenFrame = (v: FrameContent | TweenFrame): v is TweenFrame => (v as TweenFrame).kind === 'tween';

/** O quadro da fração `f` do tween (já com o Ease). Os pontos não vão para a grade: o TweenFrame só é desenhado. */
export function tweenFrameOf(pairing: TweenPairing, f: number): TweenFrame {
  const groups = new Map<string, { fill: Fill; loops: Segment[][] }>();
  for (const pair of pairing.fills) {
    let loop = pair.from.map((s, k) => lerpSegment(s, pair.to[k]!, f));
    if (pair.hole) loop = reverseLoop(loop);
    const fill = lerpFill(pair.fromFill, pair.toFill, f);
    const key = paintKey(fill);
    const g = groups.get(key) ?? { fill, loops: [] };
    g.loops.push(loop);
    groups.set(key, g);
  }
  const edges: Edge[] = [];
  for (const pair of pairing.strokes) {
    const stroke = lerpStroke(pair.fromStroke, pair.toStroke, f);
    pair.from.forEach((s, k) => edges.push({ seg: lerpSegment(s, pair.to[k]!, f), left: null, right: null, stroke }));
  }
  return { kind: 'tween', fills: [...groups.values()], strokes: { edges } };
}

// ---- Estado e quadro mostrado ----

export type TweenState = 'shape' | 'classic' | 'broken';

/**
 * O tween do keyframe `index` da camada: null sem tween; 'classic' = Classic Tween que funciona; 'broken' sem keyframe seguinte ou com a fonte vazia num dos dois (chegada
 * vazia, só grupo, só instância, partida só com grupo).
 */
export function tweenState(layer: Layer, index: number): TweenState | null {
  const k = layer.keyframes[index];
  if (k?.tween === 'classic') return classicTweenState(layer, index);
  if (!k || k.tween !== 'shape') return null;
  const next = layer.keyframes[index + 1];
  return next && tweenSources(k).length > 0 && tweenSources(next).length > 0 ? 'shape' : 'broken';
}

interface TweenMemo {
  readonly next: Keyframe;
  readonly pairing: TweenPairing;
  readonly frames: Map<number, TweenFrame>;
  /** As formas de tweenedShapeAt: o mesmo objeto por quadro, que os caches de desenho conhecem pela identidade. */
  readonly drawn: Map<number, Shape>;
}
const memos = new WeakMap<Keyframe, TweenMemo>();

function memoOf(k: Keyframe, next: Keyframe): TweenMemo {
  let m = memos.get(k);
  if (!m || m.next !== next) {
    m = { next, pairing: pairTween(tweenSources(k), tweenSources(next), k.hints), frames: new Map(), drawn: new Map() };
    memos.set(k, m);
  }
  return m;
}

/**
 * O que a camada mostra no quadro: no keyframe e nos trechos sem tween, o conteúdo do keyframe; num quadro interpolado de tween que funciona, o
 * TweenFrame; num quadro interpolado de tween quebrado, null (a camada não desenha nada) e além do fim da camada, null. Memo
 * por keyframe: o par por (keyframe, seguinte) e o TweenFrame por quadro, para o desenho reaproveitar os caches por identidade de Shape. `guide` =
 * a camada guia da camada, que o Classic Tween segue; o Shape Tween a ignora.
 */
export function shownFrameAt(layer: Layer, frame: number, guide?: Layer): FrameContent | TweenFrame | null {
  const k = keyframeAt(layer, frame);
  if (!k) return null;
  if (k.tween === 'classic' && frame > k.start) {
    // O quadro do meio do Classic Tween é um conteúdo comum (o quebrado, a partida parada); partida vazia: nada.
    const mid = classicFrameAt(layer, frame, guide)!.shown;
    return mid.shape.edges.length === 0 && mid.elements.length === 0 ? null : mid;
  }
  if (k.tween !== 'shape' || frame === k.start) return k;
  const index = layer.keyframes.indexOf(k);
  if (tweenState(layer, index) !== 'shape') return null;
  const m = memoOf(k, layer.keyframes[index + 1]!);
  let shown = m.frames.get(frame);
  if (!shown) m.frames.set(frame, (shown = tweenFrameOf(m.pairing, tweenFraction(k, frame))));
  return shown;
}

// ---- A forma planar do F6 ----

/**
 * O quadro do meio de um Shape Tween como forma só para desenhar, para o símbolo que o tem dentro: os laços interpolados crus, na grade de twips,
 * sem a fusão de tweenFrameShape (que custa centenas de ms numa forma grande, e aqui roda em todo quadro de todo símbolo). Cada laço tem o
 * preenchimento à direita e cada cor leva a marca par-ímpar. NÃO é forma do documento: não passou por mergeShapes. null fora do meio de um tween
 * que funciona.
 */
export function tweenedShapeAt(layer: Layer, frame: number): Shape | null {
  const k = keyframeAt(layer, frame);
  if (!k || k.tween !== 'shape' || frame === k.start) return null;
  const index = layer.keyframes.indexOf(k);
  if (tweenState(layer, index) !== 'shape') return null;
  const m = memoOf(k, layer.keyframes[index + 1]!);
  let shape = m.drawn.get(frame);
  if (!shape) m.drawn.set(frame, (shape = drawnShapeOf(m.pairing, tweenFraction(k, frame))));
  return shape;
}

function drawnShapeOf(pairing: TweenPairing, f: number): Shape {
  const fills = new Map<string, Fill>();
  const edges: Edge[] = [];
  for (const pair of pairing.fills) {
    let loop = pair.from.map((s, k) => quantSeg(lerpSegment(s, pair.to[k]!, f))).filter((s) => !collapsed(s));
    if (loop.length === 0) continue;
    // O de fora com área positiva e o buraco com negativa, o preenchimento à direita que fillLoops lê.
    if (loopArea(loop) < 0 !== pair.hole) loop = reverseLoop(loop);
    const paint = lerpFill(pair.fromFill, pair.toFill, f);
    const key = paintKey(paint);
    let fill = fills.get(key);
    if (!fill) fills.set(key, (fill = { ...gridPaint(paint), evenOdd: true }));
    for (const seg of loop) edges.push({ seg, left: null, right: fill, stroke: null });
  }
  const strokes: Edge[] = [];
  for (const pair of pairing.strokes) {
    const stroke = lerpStroke(pair.fromStroke, pair.toStroke, f);
    pair.from.forEach((s, k) => strokes.push({ seg: lerpSegment(s, pair.to[k]!, f), left: null, right: null, stroke }));
  }
  return { edges: [...edges, ...gridStrokes(strokes)] };
}

const quantSeg = (s: Segment): Segment => (s.line ? lineSeg(quantize(s.a), quantize(s.b)) : curveSeg(quantize(s.a), quantize(s.c), quantize(s.b)));
/** Um trecho que a grade de twips reduziu a um ponto: sai do laço (as pontas vizinhas já coincidem). */
const collapsed = (s: Segment): boolean => s.a[0] === s.b[0] && s.a[1] === s.b[1] && (s.line || (s.c[0] === s.a[0] && s.c[1] === s.a[1]));

function gridPaint(p: Fill): Fill {
  if (p.hatch) return { ...p, hatch: { ...p.hatch, matrix: gridMatrix(p.hatch.matrix) } };
  return p.gradient ? { ...p, gradient: { ...p.gradient, matrix: gridMatrix(p.gradient.matrix) } } : p;
}

/** As arestas de traço na grade de twips, com a espessura em twips; as que a grade reduz a um ponto saem. */
const gridStrokes = (edges: readonly Edge[]): Edge[] =>
  edges
    .map((e) => ({
      seg: quantSeg(e.seg),
      left: null,
      right: null,
      stroke: { ...withStrokePaint(e.stroke!, gridPaint(strokePaintOf(e.stroke!))), thickness: Math.round(e.stroke!.thickness * 20) / 20 },
    }))
    .filter((e) => !collapsed(e.seg));

const shapes = new WeakMap<TweenFrame, Shape>();

/**
 * A forma planar do quadro interpolado (o que o F6 cria ali): a, c e b na grade de twips, as espessuras em twips e a matriz de cada gradiente
 * em 16.16; os laços de cada cor unidos (nonzero), as cores fundidas na ordem e os traços fundidos por cima com `mergeShapes`.
 */
export function tweenFrameShape(frame: TweenFrame): Shape {
  let shape = shapes.get(frame);
  if (shape) return shape;
  shape = emptyShape();
  for (const f of frame.fills) {
    const union = unionOfLoops(
      f.loops.map((loop) => loop.map(quantSeg).filter((s) => !collapsed(s))),
      gridPaint(f.fill),
    );
    shape = mergeShapes(shape, union);
  }
  const strokes: Shape = { edges: gridStrokes(frame.strokes.edges) };
  if (strokes.edges.length > 0) shape = mergeShapes(shape, strokes);
  shapes.set(frame, shape);
  return shape;
}

/**
 * O conteúdo do keyframe novo que o F6 (e Insert > Keyframe) põe no quadro interpolado `frame`: tween que funciona → a forma planar do quadro,
 * sem elementos; quebrado com chegada → vazio; sem chegada → o do keyframe de partida. undefined se o quadro
 * não é interpolado.
 */
export function keyframeContentAt(layer: Layer, frame: number, guide?: Layer): FrameContent | undefined {
  const k = keyframeAt(layer, frame);
  if (k?.tween === 'classic') return classicFrameAt(layer, frame, guide)?.content;
  if (!k || k.tween !== 'shape' || frame === k.start) return undefined;
  const index = layer.keyframes.indexOf(k);
  if (tweenState(layer, index) === 'shape') {
    const shown = shownFrameAt(layer, frame);
    return shown && isTweenFrame(shown) ? { shape: tweenFrameShape(shown), elements: [] } : undefined;
  }
  return layer.keyframes[index + 1] ? { shape: emptyShape(), elements: [] } : { shape: k.shape, elements: [...k.elements] };
}
