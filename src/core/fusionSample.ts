// Desenhos sorteados para medir a fusão com vértices na meia grade (o que um .fla aberto ou o Distort deixam): quantas fusões ficam com um preenchimento aberto, na mesma
// entrada, por duas versões da conta. Puro e sem `Math.random` (a semente repete o desenho); só os testes e as medidas o importam.
import { unbalancedFillVertices } from './checkDocument';
import { fusionMerge, fusionPieceShape, type FusionPiece, type FusionSegment, type TwipPoint } from './fusionProps';
import { closestPoint, type Point, type Segment } from './geometry';
import { windingNumber } from './planar';
import { emptyShape, fillLoops, mergeShapes, paintKey, shapeBounds, type Shape } from './shape';

export interface FusionSampleOptions {
  readonly seed: number;
  /** O lado do desenho, em px. */
  readonly size: number;
  /** Coordenadas em múltiplos de `size / 8`, para as formas dividirem vértices e lados. */
  readonly shared: boolean;
  readonly fusions: number;
  /** A grade das peças; o padrão é `mixed`. */
  readonly grid?: SampleGrid;
}

/** `mixed`: metade das peças no twip e metade na meia grade. `twip`: todas no twip, o que as ferramentas desenham. */
export type SampleGrid = 'mixed' | 'twip';

export interface FusionOpening {
  readonly drawing: number;
  readonly step: number;
  readonly open: readonly Point[];
  /** A distância entre os dois vértices abertos; `null` se não são dois. */
  readonly gap: number | null;
  /** px² em que a pintura difere das formas de cima para baixo. */
  readonly area: number;
}

export interface FusionTally {
  readonly fusions: number;
  readonly openBefore: number;
  readonly openAfter: number;
  readonly onlyAfter: readonly FusionOpening[];
}

export type Merge = (base: Shape, added: Shape) => Shape;

const PIECES = 6;
const COLORS = ['#ff0000', '#0000ff', '#00cc00']; // doc-color
const LINE = { color: '#000000', thickness: 1 }; // doc-color

/** Gerador com semente (mulberry32), em [0, 1). */
function randomOf(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Uma peça qualquer; `half` admite coordenadas ",5" twip. */
function samplePiece(random: () => number, size: number, shared: boolean, half: boolean): FusionPiece {
  const side = size * 20;
  const int = (n: number): number => Math.floor(random() * n);
  const coord = (): number =>
    shared ? Math.round((int(9) * side) / 8) + (half && random() < 0.3 ? 0.5 : 0) : Math.round(random() * side) + (half && random() < 0.5 ? 0.5 : 0);
  const point = (): TwipPoint => [coord(), coord()];
  const box = (): readonly [TwipPoint, TwipPoint] => {
    const p = point();
    const [x, y] = point();
    const step = shared ? side / 4 : 2;
    return [p, [x === p[0] ? x + step : x, y === p[1] ? y + step : y]];
  };
  const fill = (): string => COLORS[int(COLORS.length)]!;
  const stroke = () => (random() < 0.4 ? LINE : null);
  const segment = (): FusionSegment => (random() < 0.5 ? { to: point(), control: point() } : { to: point() });
  const loop = () => ({ start: point(), segments: Array.from({ length: 2 + int(3) }, segment) });
  const kind = random();
  if (kind < 0.25) return { kind: 'rect', box: box(), radius: 0, fill: fill(), stroke: stroke() };
  if (kind < 0.35) return { kind: 'oval', box: box(), fill: fill(), stroke: stroke() };
  if (kind < 0.45) return { kind: 'path', path: loop(), closed: true, fill: fill(), stroke: stroke() };
  if (kind < 0.5) return { kind: 'line', from: point(), to: point(), stroke: LINE };
  return { kind: 'loops', loops: Array.from({ length: random() < 0.8 ? 1 : 2 }, loop), rule: 'nonzero', fill: fill() };
}

/** As peças de um desenho: com `mixed`, as pares no twip, as ímpares na meia grade (40% delas, duas peças já fundidas). */
export function sampleFusionDrawing(seed: number, size: number, shared: boolean, grid: SampleGrid = 'mixed'): readonly Shape[] {
  const random = randomOf(seed);
  return Array.from({ length: PIECES }, (_, k) => {
    const half = grid === 'mixed' && k % 2 === 1;
    const on = half ? 'halfTwip' : 'twip';
    const shape = (): Shape => fusionPieceShape(samplePiece(random, size, shared, half), [0, 0], on);
    const first = shape();
    return half && random() < 0.4 ? fusionMerge(first, shape(), on) : first;
  });
}

/** A tinta de cada ponto pelos laços do palco; `null` = sem preenchimento. */
function painterOf(shape: Shape): (p: Point) => string | null {
  const groups = fillLoops(shape).map((g) => ({ key: paintKey(g.fill), segs: g.loops.flat() }));
  return (p) => groups.find((g) => windingNumber(g.segs, p) !== 0)?.key ?? null;
}

const AREA_CELLS = 200;
const EDGE_MARGIN = 0.05;

/** px² em que `merged` difere de `added` sobre `base`, por uma malha, fora de `EDGE_MARGIN` das bordas das duas. */
function wrongArea(base: Shape, added: Shape, merged: Shape): number {
  const segs: Segment[] = [...base.edges, ...added.edges].map((e) => e.seg);
  const bounds = shapeBounds({ edges: [...base.edges, ...added.edges] });
  if (!bounds) return 0;
  const [w, h] = [(bounds.maxX - bounds.minX) / AREA_CELLS, (bounds.maxY - bounds.minY) / AREA_CELLS];
  const [under, over, got] = [painterOf(base), painterOf(added), painterOf(merged)];
  let wrong = 0;
  for (let i = 0; i < AREA_CELLS; i++) {
    for (let j = 0; j < AREA_CELLS; j++) {
      const p: Point = [bounds.minX + (i + 0.37) * w, bounds.minY + (j + 0.41) * h];
      if (got(p) === (over(p) ?? under(p))) continue;
      if (segs.every((s) => closestPoint(s, p).distance > EDGE_MARGIN)) wrong++;
    }
  }
  return wrong * w * h;
}

/**
 * Funde os desenhos sorteados peça a peça até contar `fusions` fusões. A peça que já nasce aberta é pulada e o desenho para na primeira fusão aberta. Com `before`, a mesma
 * entrada passa nas duas versões, e `onlyAfter` lista o que só a de `after` deixa aberto.
 */
export function tallyFusions(o: FusionSampleOptions, after: Merge = mergeShapes, before?: Merge): FusionTally {
  let fusions = 0;
  let openBefore = 0;
  let openAfter = 0;
  const onlyAfter: FusionOpening[] = [];
  for (let drawing = 0; fusions < o.fusions; drawing++) {
    const pieces = sampleFusionDrawing((Math.imul(o.seed, 1000003) + drawing) | 0, o.size, o.shared, o.grid);
    let base = emptyShape();
    for (let step = 0; step < pieces.length && fusions < o.fusions; step++) {
      const added = pieces[step]!;
      if (unbalancedFillVertices(added).length) continue;
      const old = before && unbalancedFillVertices(before(base, added)).length > 0;
      const merged = after(base, added);
      const open = unbalancedFillVertices(merged);
      fusions++;
      if (old) openBefore++;
      if (open.length === 0) {
        base = merged;
        continue;
      }
      openAfter++;
      if (before && !old) {
        const gap = open.length === 2 ? Math.hypot(open[0]![0] - open[1]![0], open[0]![1] - open[1]![1]) : null;
        onlyAfter.push({ drawing, step, open, gap, area: wrongArea(base, added, merged) });
      }
      break;
    }
  }
  return { fusions, openBefore, openAfter, onlyAfter };
}
