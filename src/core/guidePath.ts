// O caminho de uma camada guia: por onde o ponto de transformação de uma instância guiada anda no Classic Tween. As cadeias de arestas da
// forma solta da guia, o ponto do traço mais perto de cada keyframe (a menos de 4 px), o trecho entre os dois (aberto nos dois sentidos, fechado
// pelo lado mais curto) e o ponto e a direção numa fração do comprimento. Comportamento como o original
//. Código puro e imutável; só importa document, geometry, shape e strokePaint.

import type { Layer, Timeline } from './document';
import { arcLength, closestPoint, pointAt, reverse, subSegment, tAtLength, tangentAt, type Point, type Segment } from './geometry';
import type { Shape } from './shape';
import { edgeChains, type StrokeChain } from './strokePaint';

/** Distância máxima (px do palco, estrita) do ponto de transformação de cada keyframe ao traço (3,95 segue, 4 não). */
export const GUIDE_TOLERANCE = 4;
/** Diferença de comprimento abaixo da qual os dois lados de um traço fechado empatam (1 twip). */
export const GUIDE_TIE = 0.05;

/** A guia de uma guiada: a linha do parentId dela, se é 'guide'; undefined nos outros casos. */
export function guideLayerOf(t: Timeline, index: number): Layer | undefined {
  const l = t.layers[index];
  if (!l || l.layerType !== 'guided') return undefined;
  const guide = t.layers.find((x) => x.id === l.parentId);
  return guide && guide.layerType === 'guide' ? guide : undefined;
}

/** Os trechos por onde o ponto anda, na ordem e no sentido do movimento, com o comprimento de arco de cada um. */
export interface GuideRoute {
  readonly segs: readonly Segment[];
  readonly lengths: readonly number[];
  readonly total: number;
}

const chainsMemo = new WeakMap<Shape, readonly StrokeChain[]>();
/** Cadeias de todas as arestas (com ou sem traço, de qualquer estilo): vértice de 2 pontas continua, 1 ou 3+ termina. */
function chainsOf(shape: Shape): readonly StrokeChain[] {
  let chains = chainsMemo.get(shape);
  if (!chains) chainsMemo.set(shape, (chains = edgeChains(shape, () => true, () => true)));
  return chains;
}

/** Uma posição numa cadeia: a aresta, o parâmetro e a distância desde o começo da cadeia. */
interface Spot {
  readonly distance: number;
  readonly s: number;
}

/** Menor distância de `p` a uma aresta de `chain` e a posição ao longo dela (`cum` = comprimento acumulado antes de cada aresta). */
function spotOn(chain: StrokeChain, cum: readonly number[], p: Point): Spot {
  let best: Spot = { distance: Infinity, s: 0 };
  chain.edges.forEach((e, k) => {
    const c = closestPoint(e.seg, p);
    if (c.distance < best.distance) best = { distance: c.distance, s: cum[k]! + arcLength(e.seg, c.t) };
  });
  return best;
}

const cumulative = (chain: StrokeChain): number[] => {
  const cum = [0];
  for (const e of chain.edges) cum.push(cum[cum.length - 1]! + arcLength(e.seg));
  return cum;
};

/** Sinal da área da cadeia fechada (x·y' − x'·y, y para baixo): negativo = anti-horário na tela. */
function screenArea(chain: StrokeChain): number {
  let sum = 0;
  for (const e of chain.edges) {
    let prev = e.seg.a;
    for (let i = 1; i <= 8; i++) {
      const q = pointAt(e.seg, i / 8);
      sum += prev[0] * q[1] - q[0] * prev[1];
      prev = q;
    }
  }
  return sum;
}

/** Os trechos da cadeia entre as distâncias lo e hi (lo ≤ hi), no sentido da cadeia. */
function piecesBetween(chain: StrokeChain, cum: readonly number[], lo: number, hi: number): Segment[] {
  const out: Segment[] = [];
  chain.edges.forEach((e, k) => {
    const [from, to] = [Math.max(lo, cum[k]!), Math.min(hi, cum[k + 1]!)];
    if (to - from <= 1e-9) return;
    out.push(subSegment(e.seg, tAtLength(e.seg, from - cum[k]!), tAtLength(e.seg, to - cum[k]!)));
  });
  return out;
}

const routeOf = (segs: Segment[]): GuideRoute => {
  const lengths = segs.map((s) => arcLength(s));
  return { segs, lengths, total: lengths.reduce((a, b) => a + b, 0) };
};

/**
 * O caminho de `from` a `to` (pontos de transformação no palco) pela forma `shape` (a forma solta da guia no quadro em que o tween começa):
 * 1. cadeias = arestas ligadas por vértices com exatamente duas pontas (qualquer estilo, com ou sem traço);
 * 2. o ponto mais perto de `from` e o de `to`; null se algum fica a GUIDE_TOLERANCE ou mais, ou se não há cadeia que contenha os dois (traços
 *    diferentes ou separados por cruzamento);
 * 3. aberta: os trechos entre os dois, no sentido de `from` para `to`; fechada: o lado mais curto, empate (< GUIDE_TIE) no sentido anti-horário da
 *    tela; mesmo ponto (comprimento < 1 twip): total 0, parado no ponto do traço mais perto de `from`.
 * Não arredonda nada (é só posição de desenho; a matriz vai à grade em classicMatrix).
 */
export function guideRoute(shape: Shape, from: Point, to: Point): GuideRoute | null {
  const limit = GUIDE_TOLERANCE - 1e-9;
  let nearest: { chain: StrokeChain; cum: number[]; a: Spot; b: Spot } | null;
  const all = chainsOf(shape);
  if (all.length === 0) return null;
  // As distâncias mínimas no desenho inteiro: um ponto num vértice de 3+ pontas pertence a todas as cadeias que terminam ali.
  const spots = all.map((chain) => {
    const cum = cumulative(chain);
    return { chain, cum, a: spotOn(chain, cum, from), b: spotOn(chain, cum, to) };
  });
  const [minA, minB] = [Math.min(...spots.map((s) => s.a.distance)), Math.min(...spots.map((s) => s.b.distance))];
  if (minA >= limit || minB >= limit) return null;
  nearest = spots.find((s) => s.a.distance <= minA + 1e-6 && s.b.distance <= minB + 1e-6) ?? null;
  if (!nearest) return null;
  const { chain, cum, a, b } = nearest;
  const total = cum[cum.length - 1]!;
  const [s0, s1] = [a.s, b.s];
  if (!chain.closed) {
    if (Math.abs(s1 - s0) < GUIDE_TIE) return stay(chain, cum, s0);
    return s0 <= s1 ? routeOf(piecesBetween(chain, cum, s0, s1)) : routeOf(piecesBetween(chain, cum, s1, s0).reverse().map(reverse));
  }
  const forward = (((s1 - s0) % total) + total) % total;
  const backward = total - forward;
  if (Math.min(forward, backward) < GUIDE_TIE) return stay(chain, cum, s0);
  // Empate: no sentido anti-horário da tela (a cadeia anda nele se a área com sinal é negativa).
  const ccwIsForward = screenArea(chain) < 0;
  const goForward = Math.abs(forward - backward) < GUIDE_TIE ? ccwIsForward : forward < backward;
  if (goForward) {
    return routeOf(s0 <= s1 ? piecesBetween(chain, cum, s0, s1) : [...piecesBetween(chain, cum, s0, total), ...piecesBetween(chain, cum, 0, s1)]);
  }
  const reversed = s1 <= s0 ? piecesBetween(chain, cum, s1, s0) : [...piecesBetween(chain, cum, s1, total), ...piecesBetween(chain, cum, 0, s0)];
  return routeOf(reversed.reverse().map(reverse));
}

/** Mesmo ponto: o caminho de comprimento 0 no ponto do traço mais perto. */
function stay(chain: StrokeChain, cum: readonly number[], s: number): GuideRoute {
  const k = Math.max(0, cum.findLastIndex((c, i) => i < chain.edges.length && c <= s));
  const seg = chain.edges[k]!.seg;
  const p = pointAt(seg, tAtLength(seg, s - cum[k]!));
  return { segs: [{ a: p, c: p, b: p, line: true }], lengths: [0], total: 0 };
}

/**
 * O ponto na fração `f` (presa a 0..1) do comprimento (o comprimento de arco, tAtLength no trecho) e a direção do movimento ali (atan2 da tangente,
 * radianos, horário na tela); angle null com total 0.
 */
export function routeAt(route: GuideRoute, f: number): { point: Point; angle: number | null } {
  if (route.total <= 0) return { point: route.segs[0]!.a, angle: null };
  const target = Math.max(0, Math.min(1, f)) * route.total;
  let before = 0;
  for (let i = 0; i < route.segs.length; i++) {
    const len = route.lengths[i]!;
    if (target <= before + len + 1e-12 || i === route.segs.length - 1) {
      const seg = route.segs[i]!;
      const t = tAtLength(seg, Math.min(len, Math.max(0, target - before)));
      let d = tangentAt(seg, t);
      // Controle em cima da ponta (tangente nula): vale a corda.
      if (Math.hypot(d[0], d[1]) < 1e-9) d = [seg.b[0] - seg.a[0], seg.b[1] - seg.a[1]];
      return { point: pointAt(seg, t), angle: Math.atan2(d[1], d[0]) };
    }
    before += len;
  }
  return { point: route.segs[0]!.a, angle: null };
}
