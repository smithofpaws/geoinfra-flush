// Distort da Free Transform: a forma é levada por uma transformação projetiva (perspectiva) que leva a caixa de origem
// ao quadrilátero novo. Regras como o original: o canto
// agarrado vai à alça mostrada + deslocamento, o meio de um lado leva os dois cantos dele, o Shift afunila no eixo maior e o
// quadrilátero nunca dobra. Puro e imutável; quem monta a seleção e o gesto é `freeTransform.ts`.

import { compose, type Matrix } from './affine';
import type { Cubic } from './cubic';
import { curveSeg, lineSeg, quantizeHalfTwip, samePoint, type Point } from './geometry';
import type { BoxSide, Corner } from './freeTransform';
import { transformGradient } from './gradient';
import type { Quad } from './selection';
import { mapGradients, type CubicRun, type Edge, type FreeHandles, type Shape } from './shape';

/** Homografia 3×3 (linha a linha), x' = (m0·x + m1·y + m2) / (m6·x + m7·y + m8). */
export type Projective = readonly [number, number, number, number, number, number, number, number, number];

const EPS = 1e-9;
/** Produto vetorial (em px²) abaixo do qual três cantos contam como alinhados. */
const CONVEX_EPS = 1e-6;

/**
 * Resolve o sistema 8×8 da homografia (m8 = 1) por eliminação com pivô parcial; null se algum pivô some (quadrilátero degenerado:
 * três pontos alinhados, dois iguais ou caixa de extensão zero).
 */
function solve8(rows: number[][]): number[] | null {
  const n = 8;
  for (let col = 0; col < n; col++) {
    let best = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(rows[r]![col]!) > Math.abs(rows[best]![col]!)) best = r;
    if (Math.abs(rows[best]![col]!) < EPS) return null;
    [rows[col], rows[best]] = [rows[best]!, rows[col]!];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = rows[r]![col]! / rows[col]![col]!;
      if (f === 0) continue;
      for (let c = col; c <= n; c++) rows[r]![c] = rows[r]![c]! - f * rows[col]![c]!;
    }
  }
  return rows.map((row, i) => row[n]! / row[i]!);
}

/** A projetiva que leva os cantos `from` (tl, tr, br, bl) aos `to`; null se algum dos dois for degenerado. */
export function projectiveFromQuads(from: Quad, to: Quad): Projective | null {
  const rows: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = from[i]!;
    const [u, v] = to[i]!;
    rows.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    rows.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  const m = solve8(rows);
  if (!m) return null;
  const h = [...m, 1] as unknown as Projective;
  // Um quadrilátero de chegada degenerado dá uma matriz singular: o determinante 3×3 pega o caso.
  const det = h[0] * (h[4] * h[8] - h[5] * h[7]) - h[1] * (h[3] * h[8] - h[5] * h[6]) + h[2] * (h[3] * h[7] - h[4] * h[6]);
  return Math.abs(det) < EPS ? null : h;
}

export function applyProjective(h: Projective, p: Point): Point {
  const w = h[6] * p[0] + h[7] * p[1] + h[8];
  return [(h[0] * p[0] + h[1] * p[1] + h[2]) / w, (h[3] * p[0] + h[4] * p[1] + h[5]) / w];
}

/** A área com sinal (shoelace): positiva na caixa normal (horária na tela), negativa na espelhada. */
export function quadOrientation(q: Quad): 1 | -1 {
  let area = 0;
  for (let i = 0; i < 4; i++) {
    const [a, b] = [q[i]!, q[(i + 1) % 4]!];
    area += a[0] * b[1] - b[0] * a[1];
  }
  return area < 0 ? -1 : 1;
}

/** Quatro cantos com produtos vetoriais consecutivos todos do mesmo sinal que `orientation` e |·| > EPS (alinhados, coincidentes ou dobrados = false). */
export function isStrictlyConvex(q: Quad, orientation: 1 | -1): boolean {
  for (let i = 0; i < 4; i++) {
    const [a, b, c] = [q[i]!, q[(i + 1) % 4]!, q[(i + 2) % 4]!];
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (cross * orientation <= CONVEX_EPS) return false;
  }
  return true;
}

export type DistortHandle = Corner | BoxSide;

const CORNER_INDEX: Record<Corner, number> = { tl: 0, tr: 1, br: 2, bl: 3 };
const SIDE_CORNERS: Record<BoxSide, readonly [number, number]> = { t: [0, 1], r: [1, 2], b: [3, 2], l: [0, 3] };
/** O vizinho que divide a borda horizontal (eixo x) ou vertical (eixo y) com o canto: tr/tl e br/bl; tr/br e tl/bl. */
const HORIZONTAL_NEIGHBOR = [1, 0, 3, 2] as const;
const VERTICAL_NEIGHBOR = [3, 2, 1, 0] as const;

/**
 * O quadrilátero do Distort: `source` = S (a caixa de partida, com meia espessura do traço quando é o caso), `shown` = V (a caixa
 * que a tela mostra), `delta` = mouse − aperto, `shift` = afunilar no eixo maior (só em canto; no meio do lado é ignorado). Canto:
 * V[canto] + δ e os outros três em S; meio de um lado: os dois cantos dele em S + δ; Shift: só o eixo de maior |δ| conta e o vizinho
 * daquela borda vai ao lado oposto (V[vizinho] − δ nesse eixo) com o outro eixo em S.
 */
export function distortQuad(source: Quad, shown: Quad, handle: DistortHandle, delta: Point, shift: boolean): Quad {
  const out: Point[] = source.map((p) => p);
  if (handle.length === 1) {
    for (const i of SIDE_CORNERS[handle as BoxSide]) out[i] = [source[i]![0] + delta[0], source[i]![1] + delta[1]];
    return out as unknown as Quad;
  }
  const i = CORNER_INDEX[handle as Corner];
  if (!shift) {
    out[i] = [shown[i]![0] + delta[0], shown[i]![1] + delta[1]];
    return out as unknown as Quad;
  }
  const axis = Math.abs(delta[0]) >= Math.abs(delta[1]) ? 0 : 1;
  const j = (axis === 0 ? HORIZONTAL_NEIGHBOR : VERTICAL_NEIGHBOR)[i]!;
  const set = (k: number, v: number): void => {
    const p = out[k]!;
    out[k] = axis === 0 ? [v, p[1]] : [p[0], v];
  };
  set(i, shown[i]![axis]! + delta[axis]!);
  set(j, shown[j]![axis]! - delta[axis]!);
  return out as unknown as Quad;
}

/** A matriz afim tangente à projetiva em `at` (a que o gradiente recebe: ele não tem como seguir a perspectiva). */
function tangentAffine(h: Projective, at: Point): Matrix {
  const w = h[6] * at[0] + h[7] * at[1] + h[8];
  const nx = h[0] * at[0] + h[1] * at[1] + h[2];
  const ny = h[3] * at[0] + h[4] * at[1] + h[5];
  const w2 = w * w;
  const a = (h[0] * w - nx * h[6]) / w2;
  const c = (h[1] * w - nx * h[7]) / w2;
  const b = (h[3] * w - ny * h[6]) / w2;
  const d = (h[4] * w - ny * h[7]) / w2;
  return { a, b, c, d, tx: nx / w - (a * at[0] + c * at[1]), ty: ny / w - (b * at[0] + d * at[1]) };
}

/** `h` conjugada com a translação (dx, dy): a projetiva que age nas coordenadas locais da parte levantada (antes de dx, dy). */
export function localProjective(h: Projective, dx: number, dy: number): Projective {
  // H_local = T(−d) · H · T(d)
  const [m0, m1, m2, m3, m4, m5, m6, m7, m8] = h;
  // H·T(d): colunas 0 e 1 iguais, coluna 2 = H·(dx, dy, 1).
  const c2 = [m0 * dx + m1 * dy + m2, m3 * dx + m4 * dy + m5, m6 * dx + m7 * dy + m8];
  // T(−d)·(H·T(d)): a linha 0 perde dx vezes a linha 2, a 1 perde dy vezes a 2.
  return [m0 - dx * m6, m1 - dx * m7, c2[0]! - dx * c2[2]!, m3 - dy * m6, m4 - dy * m7, c2[1]! - dy * c2[2]!, m6, m7, c2[2]!];
}

const toTip = (p: Point): Point => quantizeHalfTwip(p);

/**
 * A forma levada por `h`: vértices em quantizeHalfTwip(h(p)); reta → lineSeg entre os novos extremos; curva → curveSeg com h(c) sem
 * arredondar; aresta que encolhe a um ponto some (como transformShape); lados e traços iguais (o quadrilátero convexo não espelha);
 * Edge.run pelos quatro pontos; gradientes pela afim tangente em `at`. Não funde nada. Não muta.
 */
export function distortShape(shape: Shape, h: Projective, at: Point): Shape {
  const go = (p: Point): Point => applyProjective(h, p);
  const runs = new Map<CubicRun, CubicRun>();
  const freeOf = (f: FreeHandles): FreeHandles => ({ ...(f.start ? { start: go(f.start) } : {}), ...(f.end ? { end: go(f.end) } : {}) });
  const runOf = (r: CubicRun): CubicRun => {
    let n = runs.get(r);
    if (!n) {
      const [p0, p1, p2, p3] = r.cubic;
      const cubic: Cubic = [toTip(go(p0)), go(p1), go(p2), toTip(go(p3))];
      runs.set(r, (n = r.free ? { cubic, free: freeOf(r.free) } : { cubic }));
    }
    return n;
  };
  const edges: Edge[] = [];
  for (const e of shape.edges) {
    const a = toTip(go(e.seg.a));
    const b = toTip(go(e.seg.b));
    const c = e.seg.line ? lineSeg(a, b).c : go(e.seg.c);
    if (samePoint(a, b) && (e.seg.line || samePoint(a, c))) continue;
    const out: Edge = { seg: e.seg.line ? lineSeg(a, b) : curveSeg(a, c, b), left: e.left, right: e.right, stroke: e.stroke };
    if (e.run) out.run = runOf(e.run);
    edges.push(out);
  }
  const tangent = tangentAffine(h, at);
  return mapGradients({ edges }, (g) => transformGradient(g, tangent), (b) => compose(tangent, b));
}
