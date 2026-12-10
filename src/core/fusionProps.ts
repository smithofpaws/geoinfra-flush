// As propriedades da fusão: a linguagem dos casos que o fast-check sorteia (`FusionCase`), a forma de cada peça (`fusionPieceShape`, pelos mesmos construtores que o
// programa usa), a fusão de cada passo (`fusionMerge`) e os conferidores das cinco propriedades de `mergeShapes` e do planar.ts: não lança, o preenchimento fecha, as pontas caem na
// grade, fundir duas vezes dá o mesmo que uma e o documento passa no `checkDocument`. Puro e SEM fast-check (só `fusionProps.test.ts` o importa: a ferramenta de teste nunca entra
// num módulo que o programa importa); os testes fixos dos contraexemplos usam o caso literal daqui.
import { checkDocument, unbalancedFillVertices } from './checkDocument';
import { deepFreeze } from './deepFreeze';
import { createDocument, setLayerShape } from './document';
import { drawingDifference, edgeSetDifference } from './documentDiff';
import { curveSeg, intersect, lineSeg, quantizeHalfTwip, samePoint, tangentAt, type Point, type Segment } from './geometry';
import { closedPathShape, layeredRegionsOfLoops, regionOfLoops, splitSelfCrossings, unionOfLoops } from './planar';
import { emptyShape, lineShape, mergeShapes, mergeShapesAt, ovalShape, paintKey, rectangleShape, roundedRectangleShape, type Fill, type Shape, type Stroke } from './shape';

/** Ponto em twips inteiros, relativo à origem do caso. */
export type TwipPoint = readonly [number, number];
export type FusionGrid = 'twip' | 'halfTwip';
export interface FusionStroke {
  readonly color: string;
  readonly thickness: number;
}
/** Reta sem `control`; curva quadrática com ele. */
export interface FusionSegment {
  readonly to: TwipPoint;
  readonly control?: TwipPoint;
}
export interface FusionPath {
  readonly start: TwipPoint;
  readonly segments: readonly FusionSegment[];
}
export type FusionRule = 'nonzero' | 'evenodd';
export interface FusionLayer {
  readonly loops: readonly FusionPath[];
  readonly rule: FusionRule;
  readonly fill: string;
}
export type FusionPiece =
  | { readonly kind: 'empty' }
  | { readonly kind: 'rect'; readonly box: readonly [TwipPoint, TwipPoint]; readonly radius: number; readonly fill: string | null; readonly stroke: FusionStroke | null }
  | { readonly kind: 'oval'; readonly box: readonly [TwipPoint, TwipPoint]; readonly fill: string | null; readonly stroke: FusionStroke | null }
  | { readonly kind: 'line'; readonly from: TwipPoint; readonly to: TwipPoint; readonly stroke: FusionStroke }
  | { readonly kind: 'path'; readonly path: FusionPath; readonly closed: boolean; readonly fill: string | null; readonly stroke: FusionStroke | null }
  | { readonly kind: 'loops'; readonly loops: readonly FusionPath[]; readonly rule: FusionRule; readonly fill: string }
  | { readonly kind: 'layers'; readonly layers: readonly FusionLayer[] };
export interface FusionStep {
  readonly piece: FusionPiece;
  readonly grid: FusionGrid;
}
/** `origin` em twips: perto do palco, na borda dele ou longe (±2.000.000 twips = MCP_COORD_LIMIT). */
export interface FusionCase {
  readonly origin: TwipPoint;
  readonly steps: readonly FusionStep[];
}

export type FusionProperty = 'throws' | 'loops' | 'grid' | 'idempotent' | 'checkDocument';
export const FUSION_PROPERTIES: readonly FusionProperty[] = ['throws', 'loops', 'grid', 'idempotent', 'checkDocument'];
export interface FusionProblem {
  readonly property: FusionProperty;
  /** Índice do passo em `steps`. */
  readonly step: number;
  /** 'piece': a forma da peça (saída do planar.ts ou da primitiva); 'merge': a fusão do passo. */
  readonly stage: 'piece' | 'merge';
  /** Em inglês curto, com o lugar: "fill #ff0000 does not close at (0, 35.3)". */
  readonly detail: string;
}

/** A semente e o número de casos do `npm test`: poucos, para a suíte continuar rápida; a rodada longa é o `npm run props`. */
export const FUSION_PROPS_NPM_TEST: { readonly seed: 153; readonly runs: 40 } = { seed: 153, runs: 40 };

const fillOf = (color: string | null): Fill | null => (color === null ? null : { color });
const strokeOf = (s: FusionStroke | null): Stroke | null => (s === null ? null : { color: s.color, thickness: s.thickness });
/** Do twip do caso (relativo à origem) para o pixel do palco. */
const px = (origin: TwipPoint, p: TwipPoint): Point => [(origin[0] + p[0]) / 20, (origin[1] + p[1]) / 20];
const gridFn = (grid: FusionGrid): ((p: Point) => Point) | undefined => (grid === 'halfTwip' ? quantizeHalfTwip : undefined);
/** Segmento sem comprimento nenhum: a reta de pontas iguais, ou a curva de pontas e controle iguais. A curva de pontas iguais e controle fora é um laço de verdade. */
const isZeroLine = (s: Segment): boolean => samePoint(s.a, s.b) && (s.line || samePoint(s.a, s.c));

/** Os segmentos do caminho como ele foi dado (retas e curvas, comprimento zero inclusive). */
function pathSegments(path: FusionPath, origin: TwipPoint): Segment[] {
  const out: Segment[] = [];
  let at = px(origin, path.start);
  for (const s of path.segments) {
    const to = px(origin, s.to);
    out.push(s.control ? curveSeg(at, px(origin, s.control), to) : lineSeg(at, to));
    at = to;
  }
  return out;
}

/** O laço fechado do caminho: ele mais a reta que volta ao começo, sem os segmentos de comprimento zero (como o draw_path os tira). */
function loopOf(path: FusionPath, origin: TwipPoint): Segment[] {
  const segs = pathSegments(path, origin);
  const start = px(origin, path.start);
  const end = segs.length > 0 ? segs[segs.length - 1]!.b : start;
  if (!samePoint(end, start)) segs.push(lineSeg(end, start));
  return segs.filter((s) => !isZeroLine(s));
}

const outlineOf = (segs: readonly Segment[], stroke: Stroke | null): Shape => {
  const shape: Shape = { edges: segs.map((seg) => ({ seg, left: null, right: null, stroke })) };
  return segs.length > 1 ? splitSelfCrossings(shape) : shape;
};

/**
 * A forma limpa que o programa entregaria ao `mergeShapes` para a peça: pelos construtores de sempre (`rectangleShape`, `roundedRectangleShape`, `ovalShape`, `lineShape`, a Pen com o
 * `splitSelfCrossings`, o `closedPathShape` do draw_path e as regiões do planar.ts). `grid` vale onde a função aceita (o `splitSelfCrossings` e o `closedPathShape` ficam no twip,
 * como a Pen e o draw_path).
 */
export function fusionPieceShape(piece: FusionPiece, origin: TwipPoint, grid: FusionGrid): Shape {
  switch (piece.kind) {
    case 'empty':
      return emptyShape();
    case 'rect': {
      const [p, q] = [px(origin, piece.box[0]), px(origin, piece.box[1])];
      const rect = { left: p[0], top: p[1], right: q[0], bottom: q[1] };
      return piece.radius === 0 ? rectangleShape(rect, fillOf(piece.fill), strokeOf(piece.stroke)) : roundedRectangleShape(rect, piece.radius, fillOf(piece.fill), strokeOf(piece.stroke));
    }
    case 'oval': {
      const [p, q] = [px(origin, piece.box[0]), px(origin, piece.box[1])];
      return ovalShape({ left: p[0], top: p[1], right: q[0], bottom: q[1] }, fillOf(piece.fill), strokeOf(piece.stroke));
    }
    case 'line':
      return lineShape(px(origin, piece.from), px(origin, piece.to), strokeOf(piece.stroke)!);
    case 'path': {
      if (!piece.closed) return outlineOf(pathSegments(piece.path, origin), strokeOf(piece.stroke));
      const loop = loopOf(piece.path, origin);
      const fill = fillOf(piece.fill);
      return fill ? closedPathShape(loop, fill, strokeOf(piece.stroke)) : outlineOf(loop, strokeOf(piece.stroke));
    }
    case 'loops': {
      const loops = piece.loops.map((l) => loopOf(l, origin)).filter((l) => l.length > 0);
      const fill = { color: piece.fill };
      return piece.rule === 'nonzero' ? unionOfLoops(loops, fill, gridFn(grid)) : regionOfLoops([loops], (w) => w[0]! % 2 !== 0, fill, gridFn(grid));
    }
    case 'layers':
      return layeredRegionsOfLoops(
        piece.layers.map((l) => ({
          groups: [l.loops.map((loop) => loopOf(loop, origin)).filter((loop) => loop.length > 0)],
          inside: l.rule === 'nonzero' ? (w: readonly number[]) => w[0] !== 0 : (w: readonly number[]) => w[0]! % 2 !== 0,
          fill: { color: l.fill },
        })),
        gridFn(grid),
      );
  }
}

/** A fusão do passo: `mergeShapes` no twip (a função que o programa usa) e `mergeShapesAt` com o meio twip (o soltar do Distort). */
export function fusionMerge(base: Shape, added: Shape, grid: FusionGrid): Shape {
  return grid === 'halfTwip' ? mergeShapesAt(base, added, quantizeHalfTwip) : mergeShapes(base, added);
}

/** As pontas (`seg.a`, `seg.b`) fora da grade do passo (twip: `x·20` inteiro; meio twip: `x·40`; folga 1e-6 na unidade da grade) e todo número não finito, pontas e controles. */
export function offGridPoints(shape: Shape, grid: FusionGrid): readonly string[] {
  const unit = grid === 'halfTwip' ? 40 : 20;
  const onGrid = (v: number): boolean => Math.abs(v * unit - Math.round(v * unit)) <= 1e-6;
  const out: string[] = [];
  shape.edges.forEach((e, i) => {
    for (const [name, p] of [['a', e.seg.a], ['c', e.seg.c], ['b', e.seg.b]] as const) {
      const finite = Number.isFinite(p[0]) && Number.isFinite(p[1]);
      if (!finite || (name !== 'c' && !(onGrid(p[0]) && onGrid(p[1])))) out.push(`edges[${i}].seg.${name} (${p[0]}, ${p[1]})`);
    }
  });
  return out;
}

const round3 = (n: number): number => Math.round(n * 1000) / 1000;

/** As pinturas que não fecham no vértice `at` (ponto exato, meio twip), para dizer a cor no aviso. */
function unbalancedPaints(shape: Shape, at: Point): string[] {
  const keyOf = (p: Point): string => `${Math.round(p[0] * 40)},${Math.round(p[1] * 40)}`;
  const key = keyOf(at);
  const net = new Map<string, number>();
  const count = (fill: Fill | null, from: Point, to: Point): void => {
    if (!fill) return;
    const k = paintKey(fill);
    if (keyOf(from) === key) net.set(k, (net.get(k) ?? 0) + 1);
    if (keyOf(to) === key) net.set(k, (net.get(k) ?? 0) - 1);
  };
  for (const e of shape.edges) {
    count(e.right, e.seg.a, e.seg.b);
    count(e.left, e.seg.b, e.seg.a);
  }
  const open = [...net].filter(([, n]) => n !== 0).map(([k]) => k);
  return open.length > 0 ? open : ['?'];
}

type Checked = { property: FusionProperty; detail: string };

/** Os problemas de `loops`, `grid` e `checkDocument` de uma forma (a peça ou a fusão). Não lança. */
function shapeProblems(shape: Shape, grid: FusionGrid): Checked[] {
  const found: Checked[] = [];
  try {
    for (const v of unbalancedFillVertices(shape)) {
      for (const paint of unbalancedPaints(shape, v)) found.push({ property: 'loops', detail: `fill ${paint} does not close at (${round3(v[0])}, ${round3(v[1])})` });
    }
  } catch (error) {
    found.push({ property: 'throws', detail: `loops check threw: ${String(error)}` });
  }
  for (const text of offGridPoints(shape, grid)) found.push({ property: 'grid', detail: `${text} is off the ${grid === 'halfTwip' ? 'half-twip' : 'twip'} grid` });
  const doc = setLayerShape(createDocument('fusion'), 0, 0, shape);
  for (const p of checkDocument(doc, 10)) found.push({ property: 'checkDocument', detail: `${p.rule} at ${p.where || '(root)'}: ${p.message}` });
  return found;
}

/**
 * As arestas de `twice` e `once` diferem? (2026-11-30): lasca abaixo de 1 twip é limite da grade, não defeito. Só conta a diferença que se vê: a lista de arestas
 * tem de ser igual, ou (arestas repartidas de outro jeito) o desenho, pela assinatura de área e traço na tolerância de `DRAWING_TOLERANCE` (1 twip de espessura por px de
 * perímetro; a pintura que só existe de um lado é área zero, a caixa não conta), tem de ser o mesmo. Aresta a mais que muda a área, o traço ou a caixa continua sendo achada.
 */
export function idempotentDifference(twice: Shape, once: Shape): string | null {
  const edges = edgeSetDifference(twice, once);
  if (edges === null) return null;
  return drawingDifference(twice, once, true) === null ? null : edges;
}

/**
 * Roda o caso: a base começa vazia e cada passo faz `added = fusionPieceShape(...)`, confere a peça, `once = fusionMerge(base, added)`, confere `once` e funde `added` de novo
 * (`twice`), que tem de ter as mesmas arestas que `once`; segue com `base = once`. As entradas de cada chamada vão congeladas (`deepFreeze`): mutar uma lança `TypeError` e aparece
 * como `throws`. O grid acumula: depois de um passo `halfTwip`, a base só precisa estar no meio twip. Para em `limit` problemas; nunca lança. `merge` troca a fusão (só os
 * testes dos conferidores o usam, com uma fusão defeituosa de propósito).
 */
export function runFusionCase(c: FusionCase, limit = 20, merge: typeof fusionMerge = fusionMerge): readonly FusionProblem[] {
  const problems: FusionProblem[] = [];
  const add = (step: number, stage: FusionProblem['stage'], list: readonly Checked[]): boolean => {
    for (const p of list) if (problems.length < limit) problems.push({ property: p.property, step, stage, detail: p.detail });
    return problems.length >= limit;
  };
  try {
    let base = emptyShape();
    let accumulated: FusionGrid = 'twip';
    for (let step = 0; step < c.steps.length; step++) {
      const { piece, grid } = c.steps[step]!;
      if (grid === 'halfTwip') accumulated = 'halfTwip';
      let added: Shape;
      try {
        added = fusionPieceShape(piece, c.origin, grid);
      } catch (error) {
        add(step, 'piece', [{ property: 'throws', detail: `building the piece threw: ${String(error)}` }]);
        return problems;
      }
      if (add(step, 'piece', shapeProblems(added, grid))) return problems;
      deepFreeze(added);
      deepFreeze(base);
      let once: Shape;
      try {
        once = merge(base, added, grid);
      } catch (error) {
        add(step, 'merge', [{ property: 'throws', detail: `mergeShapes threw: ${String(error)}` }]);
        return problems;
      }
      if (add(step, 'merge', shapeProblems(once, accumulated))) return problems;
      deepFreeze(once);
      try {
        const twice = merge(once, added, grid);
        const difference = idempotentDifference(twice, once);
        if (difference !== null && add(step, 'merge', [{ property: 'idempotent', detail: `merging twice differs: ${difference}` }])) return problems;
      } catch (error) {
        add(step, 'merge', [{ property: 'throws', detail: `merging twice threw: ${String(error)}` }]);
        return problems;
      }
      base = once;
    }
  } catch (error) {
    add(0, 'merge', [{ property: 'throws', detail: `unexpected: ${String(error)}` }]);
  }
  return problems;
}

export type FusionFeature =
  | 'line' | 'curve' | 'stroke' | 'fill' | 'selfCrossing' | 'collinear' | 'tangent' | 'zeroLength'
  | 'degenerateCurve' | 'empty' | 'rounded' | 'loops' | 'layers' | 'halfTwip' | 'stageEdge' | 'far';

/** Os cantos do palco (550 × 400 px, o de 2880 px) em twips: uma origem aí põe as formas na borda dele. */
const STAGE_CORNERS: readonly TwipPoint[] = [[0, 0], [11000, 8000], [57600, 57600]];

/** O controle `c` está na reta de `a` a `b` (inclusive em cima de uma ponta): a curva sem curvatura. */
const flatControl = (a: TwipPoint, c: TwipPoint, b: TwipPoint): boolean => (c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0]) === 0;

/** Os caminhos de entrada de uma peça (os que ela traz, como foram dados). */
function inputPaths(piece: FusionPiece): readonly FusionPath[] {
  if (piece.kind === 'path') return [piece.path];
  if (piece.kind === 'loops') return piece.loops;
  if (piece.kind === 'layers') return piece.layers.flatMap((l) => l.loops);
  return [];
}

/** Duas retas na mesma reta, com um trecho em comum de comprimento positivo. */
function collinearOverlap(s: Segment, t: Segment): boolean {
  if (!s.line || !t.line || samePoint(s.a, s.b) || samePoint(t.a, t.b)) return false;
  const d: Point = [s.b[0] - s.a[0], s.b[1] - s.a[1]];
  const len = Math.hypot(d[0], d[1]);
  const off = (p: Point): number => Math.abs(d[0] * (p[1] - s.a[1]) - d[1] * (p[0] - s.a[0])) / len;
  if (off(t.a) > 1e-6 || off(t.b) > 1e-6) return false;
  const along = (p: Point): number => ((p[0] - s.a[0]) * d[0] + (p[1] - s.a[1]) * d[1]) / (len * len);
  const [lo, hi] = [Math.min(along(t.a), along(t.b)), Math.max(along(t.a), along(t.b))];
  return Math.min(hi, 1) - Math.max(lo, 0) > 1e-9;
}

/** A curva `curve` toca a reta `line` com a tangente paralela a ela (uma ponta sobre a reta, ou a reta pelo ápice). */
function tangentTouch(curve: Segment, line: Segment): boolean {
  if (curve.line || !line.line || samePoint(line.a, line.b)) return false;
  const d: Point = [line.b[0] - line.a[0], line.b[1] - line.a[1]];
  return intersect(curve, line).some((hit) => {
    const t = tangentAt(curve, hit.t1);
    const len = Math.hypot(t[0], t[1]) * Math.hypot(d[0], d[1]);
    return len > 0 && Math.abs(t[0] * d[1] - t[1] * d[0]) / len < 1e-6;
  });
}

/**
 * O que o caso tem, tirado das formas montadas e dos caminhos de entrada: reta, curva, traço, preenchimento, autocruzamento, retas colineares com trecho comum e tangência entre
 * peças diferentes, comprimento zero, curva degenerada, forma vazia, canto arredondado, loops, layers, meio twip, origem na borda do palco e longe dele. É o que o teste de cobertura
 * dos geradores confere.
 */
export function fusionCaseFeatures(c: FusionCase): ReadonlySet<FusionFeature> {
  const found = new Set<FusionFeature>();
  const shapes: Shape[] = [];
  for (const step of c.steps) {
    try {
      shapes.push(fusionPieceShape(step.piece, c.origin, step.grid));
    } catch {
      shapes.push(emptyShape());
    }
    const { piece } = step;
    if (step.grid === 'halfTwip') found.add('halfTwip');
    if (piece.kind === 'empty') found.add('empty');
    if (piece.kind === 'rect' && piece.radius !== 0) found.add('rounded');
    if (piece.kind === 'loops') found.add('loops');
    if (piece.kind === 'layers') found.add('layers');
    if (piece.kind === 'line' && piece.from[0] === piece.to[0] && piece.from[1] === piece.to[1]) found.add('zeroLength');
    const closes = piece.kind === 'loops' || piece.kind === 'layers' || (piece.kind === 'path' && piece.closed);
    for (const path of inputPaths(piece)) {
      let at = path.start;
      for (const s of path.segments) {
        if (!s.control && s.to[0] === at[0] && s.to[1] === at[1]) found.add('zeroLength');
        if (s.control && flatControl(at, s.control, s.to)) found.add('degenerateCurve');
        at = s.to;
      }
      const segs = pathSegments(path, c.origin);
      if (segs.length > 1) {
        const edges = (closes ? loopOf(path, c.origin) : segs).map((seg) => ({ seg, left: null, right: null, stroke: null }));
        if (splitSelfCrossings({ edges }).edges.length > edges.length) found.add('selfCrossing');
      }
    }
  }
  const edges = shapes.flatMap((s) => s.edges);
  for (const e of edges) {
    found.add(e.seg.line ? 'line' : 'curve');
    if (e.stroke) found.add('stroke');
    if (e.left || e.right) found.add('fill');
  }
  for (let i = 0; i < shapes.length; i++) {
    for (let j = i + 1; j < shapes.length; j++) {
      for (const e of shapes[i]!.edges) {
        for (const f of shapes[j]!.edges) {
          if (collinearOverlap(e.seg, f.seg)) found.add('collinear');
          if (tangentTouch(e.seg, f.seg) || tangentTouch(f.seg, e.seg)) found.add('tangent');
        }
      }
    }
  }
  if (STAGE_CORNERS.some((k) => k[0] === c.origin[0] && k[1] === c.origin[1])) found.add('stageEdge');
  if (Math.abs(c.origin[0]) >= 1_000_000 || Math.abs(c.origin[1]) >= 1_000_000) found.add('far');
  return found;
}
