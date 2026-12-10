// Cúbicas de Bézier. O original guarda por aresta o trecho cúbico de onde ela saiu (Pencil Smooth, edição
// pela Subselection) e refaz as quadráticas a partir dele; aqui ficam as contas disso, sem DOM.

import { distanceToSegment, curveSeg, lineSeg, quantize, quantizeHalfDown, samePoint, tangentAt, type Point, type Segment } from './geometry';

/** Cúbica de Bézier: ponta, alça da ponta, alça do fim, fim. */
export type Cubic = readonly [Point, Point, Point, Point];

export function cubicPoint(c: Cubic, t: number): Point {
  const u = 1 - t;
  const [w0, w1, w2, w3] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  return [w0 * c[0][0] + w1 * c[1][0] + w2 * c[2][0] + w3 * c[3][0], w0 * c[0][1] + w1 * c[1][1] + w2 * c[2][1] + w3 * c[3][1]];
}

export function cubicTangent(c: Cubic, t: number): Point {
  const u = 1 - t;
  const [w0, w1, w2] = [3 * u * u, 6 * u * t, 3 * t * t];
  return [
    w0 * (c[1][0] - c[0][0]) + w1 * (c[2][0] - c[1][0]) + w2 * (c[3][0] - c[2][0]),
    w0 * (c[1][1] - c[0][1]) + w1 * (c[2][1] - c[1][1]) + w2 * (c[3][1] - c[2][1]),
  ];
}

/** A mesma cúbica de trás para a frente. */
export function reverseCubic(c: Cubic): Cubic {
  return [c[3], c[2], c[1], c[0]];
}

export function translateCubic(c: Cubic, dx: number, dy: number): Cubic {
  const t = (p: Point): Point => [p[0] + dx, p[1] + dy];
  return [t(c[0]), t(c[1]), t(c[2]), t(c[3])];
}

const third = (a: number, c: number) => a + (2 / 3) * (c - a);

/**
 * Cúbica equivalente de uma aresta: quadrática → alças a 2/3 do controle; reta → alças em cima das
 * pontas. Alças na grade de twips.
 */
export function cubicFromSegment(s: Segment): Cubic {
  if (s.line) return [s.a, s.a, s.b, s.b];
  return [s.a, quantize([third(s.a[0], s.c[0]), third(s.a[1], s.c[1])]), quantize([third(s.b[0], s.c[0]), third(s.b[1], s.c[1])]), s.b];
}

const mid = (p: Point, q: Point): Point => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];

/** Parte [t0, t1] da cúbica (de Casteljau); t0 > t1 devolve no sentido inverso. Pontas e alças no twip. */
export function subCubic(c: Cubic, t0: number, t1: number): Cubic {
  if (t0 > t1) return reverseCubic(subCubic(c, t1, t0));
  const rest = subCubicExact(c, t0, t1);
  return [quantize(rest[0]), quantize(rest[1]), quantize(rest[2]), quantize(rest[3])];
}

const lerp = (p: Point, q: Point, t: number): Point => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];

/** Parâmetro do ponto da cúbica mais perto de p (amostragem + refinamento) e a distância até ele. */
export function closestOnCubic(c: Cubic, p: Point): { t: number; distance: number } {
  const dist = (t: number) => {
    const q = cubicPoint(c, t);
    return Math.hypot(q[0] - p[0], q[1] - p[1]);
  };
  const N = 64;
  let best = 0;
  for (let i = 1; i <= N; i++) if (dist(i / N) < dist(best)) best = i / N;
  let lo = Math.max(0, best - 1 / N);
  let hi = Math.min(1, best + 1 / N);
  for (let i = 0; i < 40; i++) {
    const m1 = lo + (hi - lo) / 3;
    const m2 = hi - (hi - lo) / 3;
    if (dist(m1) < dist(m2)) hi = m2;
    else lo = m1;
  }
  const t = (lo + hi) / 2;
  return { t, distance: dist(t) };
}

/** Distância máxima, em pixels do documento, entre a cúbica e as quadráticas que a substituem. */
export const REFIT_TOLERANCE_PX = 0.1;
/** Teto de partes da reaproximação. */
export const MAX_REFIT_PARTS = 16;

const cross = (u: Point, v: Point) => u[0] * v[1] - u[1] * v[0];

/** Tangente da cúbica em t; nas pontas com alça em cima da ponta, usa a alça seguinte. */
function tangentOf(c: Cubic, t: number): Point {
  let d = cubicTangent(c, t);
  if (Math.hypot(d[0], d[1]) < 1e-9) d = t < 0.5 ? [c[2][0] - c[0][0], c[2][1] - c[0][1]] : [c[3][0] - c[1][0], c[3][1] - c[1][1]];
  return d;
}

/** Os 4 pontos estão numa reta (as alças sobre a reta entre as pontas)? */
function isFlat(c: Cubic): boolean {
  const d: Point = [c[3][0] - c[0][0], c[3][1] - c[0][1]];
  const len = Math.hypot(d[0], d[1]);
  const off = (p: Point) => (len < 1e-9 ? Math.hypot(p[0] - c[0][0], p[1] - c[0][1]) : Math.abs(cross(d, [p[0] - c[0][0], p[1] - c[0][1]])) / len);
  return off(c[1]) < 1e-6 && off(c[2]) < 1e-6;
}

/** Ponto da emenda em t: as pontas exatas, o resto no twip com meio twip para baixo. */
const seamPoint = (c: Cubic, t: number): Point => (t <= 0 ? c[0] : t >= 1 ? c[3] : quantizeHalfDown(cubicPoint(c, t)));

/**
 * A quadrática (ou reta) da parte [t0, t1] da cúbica; null se a parte colapsa (as duas pontas no mesmo
 * twip). Controle no cruzamento das tangentes nas pontas da parte, à frente da primeira e atrás da segunda;
 * sem cruzamento (inflexão): a alça de começo da sub-cúbica se a parte começa no começo do trecho e não
 * o termina, a do fim se termina o trecho sem o começar, o meio das duas nos outros casos.
 */
function partOf(c: Cubic, t0: number, t1: number): Segment | null {
  const [a, b] = [seamPoint(c, t0), seamPoint(c, t1)];
  if (samePoint(a, b)) return null;
  const [p0, p1] = [cubicPoint(c, t0), cubicPoint(c, t1)];
  const [d0, d1] = [tangentOf(c, t0), tangentOf(c, t1)];
  const den = cross(d0, d1);
  let control: Point | null = null;
  if (Math.abs(den) > 1e-9 * Math.hypot(d0[0], d0[1]) * Math.hypot(d1[0], d1[1])) {
    const w: Point = [p1[0] - p0[0], p1[1] - p0[1]];
    const s = cross(w, d1) / den;
    const u = cross(w, d0) / den;
    // O cruzamento tem de ficar à frente da primeira ponta e atrás da segunda.
    if (s > 0 && u < 0) control = [p0[0] + d0[0] * s, p0[1] + d0[1] * s];
  }
  if (!control) {
    // Parte com inflexão (não como o original além).
    const sub = subCubicExact(c, t0, t1);
    control = t0 <= 0 && t1 < 1 ? sub[1] : t1 >= 1 && t0 > 0 ? sub[2] : mid(sub[1], sub[2]);
  }
  const q = quantize(control);
  const flat = Math.abs(cross([q[0] - a[0], q[1] - a[1]], [b[0] - a[0], b[1] - a[1]])) < 1e-6;
  return flat ? lineSeg(a, b) : curveSeg(a, q, b);
}

/** As quadráticas de `parts` partes iguais de t (sem juntar nada, sem tirar nada). */
function partsOf(c: Cubic, n: number): Segment[] {
  const out: Segment[] = [];
  for (let i = 0; i < n; i++) {
    const seg = partOf(c, i / n, (i + 1) / n);
    if (seg) out.push(seg);
  }
  return out;
}

/** Profundidade máxima da bisseção por padrão (2^4 = MAX_REFIT_PARTS partes). O SVG pede mais: a cúbica grande não cabe na tolerância com 16 partes. */
const MAX_REFIT_DEPTH = 4;

/** Desvio máximo (amostrado, 12 pontos) entre a parte [t0, t1] da cúbica e a quadrática que a substitui. */
function partDeviation(c: Cubic, seg: Segment, t0: number, t1: number): number {
  let worst = 0;
  const per = 12;
  for (let i = 0; i < per; i++) worst = Math.max(worst, distanceToSegment(seg, cubicPoint(c, t0 + ((t1 - t0) * (i + 0.5)) / per)));
  return worst;
}

/**
 * Bisseção em t = 1/2: a parte [t0, t1] cuja quadrática passa de `tolerance` da sub-cúbica é dividida
 * ao meio, até a profundidade `maxDepth`. Partes vizinhas podem ter tamanhos diferentes.
 */
function bisect(c: Cubic, t0: number, t1: number, depth: number, tolerance: number, maxDepth: number): Segment[] {
  const seg = partOf(c, t0, t1);
  if (!seg) return [];
  if (depth >= maxDepth || partDeviation(c, seg, t0, t1) <= tolerance) return [seg];
  const m = (t0 + t1) / 2;
  return [...bisect(c, t0, m, depth + 1, tolerance, maxDepth), ...bisect(c, m, t1, depth + 1, tolerance, maxDepth)];
}

/** `subCubic` sem arredondar (para as contas de controle). */
function subCubicExact(c: Cubic, t0: number, t1: number): Cubic {
  const left = (k: Cubic, t: number): Cubic => {
    const a = lerp(k[0], k[1], t);
    const b = lerp(k[1], k[2], t);
    const d = lerp(k[2], k[3], t);
    const e = lerp(a, b, t);
    const f = lerp(b, d, t);
    return [k[0], a, e, lerp(e, f, t)];
  };
  const head = t1 >= 1 ? c : left(c, t1);
  const local = t1 <= 0 ? 0 : t0 / t1;
  return reverseCubic(left(reverseCubic(head), 1 - local));
}

/**
 * A cúbica em quadráticas. Com `parts`: `parts` partes iguais de t. Sem `parts`: bisseção em t = 1/2 (as
 * emendas do original caem em 0,5, 0,25, 0,75), parando quando a parte fica a até `tolerance` da sub-cúbica
 * (o critério de parada do original não saiu dos cenários) ou na profundidade `maxDepth` (padrão MAX_REFIT_DEPTH = 4: MAX_REFIT_PARTS partes). Pontas exatas, emendas
 * no twip com meio twip para baixo, controle no cruzamento das tangentes nas pontas da parte (ou a regra da
 * inflexão). Cúbica alinhada → uma reta. Sempre ≥ 1 segmento.
 */
export function cubicToSegments(c: Cubic, opts: { parts?: number; tolerance?: number; maxDepth?: number } = {}): Segment[] {
  if (isFlat(c)) return [lineSeg(c[0], c[3])];
  const out = opts.parts ? partsOf(c, opts.parts) : bisect(c, 0, 1, 0, opts.tolerance ?? REFIT_TOLERANCE_PX, opts.maxDepth ?? MAX_REFIT_DEPTH);
  return out.length ? out : [lineSeg(c[0], c[3])];
}

/**
 * Cúbica que passa pelas quadráticas encadeadas `segs` (a → … → b): pontas = a e b, alças na direção da
 * tangente de saída de a e de chegada em b, comprimentos por mínimos quadrados sobre amostras
 * parametrizadas pelo comprimento (8 por quadrática); sistema singular → alças a 1/3 da corda.
 */
export function fitCubic(segs: readonly Segment[]): Cubic {
  const a = segs[0]!.a;
  const b = segs.at(-1)!.b;
  const unit = (v: Point): Point => {
    const len = Math.hypot(v[0], v[1]);
    return len < 1e-12 ? [0, 0] : [v[0] / len, v[1] / len];
  };
  const first = segs[0]!;
  const last = segs.at(-1)!;
  const dir = (s: Segment, t: 0 | 1): Point => {
    const d = tangentAt(s, t);
    return unit(Math.hypot(d[0], d[1]) < 1e-12 ? [s.b[0] - s.a[0], s.b[1] - s.a[1]] : d);
  };
  const d0 = dir(first, 0);
  const d1 = dir(last, 1);
  const corda = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const fallback = (): Cubic => [a, quantize([a[0] + (b[0] - a[0]) / 3, a[1] + (b[1] - a[1]) / 3]), quantize([a[0] + ((b[0] - a[0]) * 2) / 3, a[1] + ((b[1] - a[1]) * 2) / 3]), b];

  // Amostras com o comprimento acumulado.
  const samples: { p: Point; at: number }[] = [];
  let total = 0;
  const lengths = segs.map((s) => {
    let len = 0;
    let prev = s.a;
    for (let k = 1; k <= 8; k++) {
      const q = quadPoint(s, k / 8);
      len += Math.hypot(q[0] - prev[0], q[1] - prev[1]);
      prev = q;
    }
    return len;
  });
  segs.forEach((s, i) => {
    let acc = 0;
    let prev = s.a;
    for (let k = 1; k <= 8; k++) {
      const q = quadPoint(s, k / 8);
      acc += Math.hypot(q[0] - prev[0], q[1] - prev[1]);
      prev = q;
      samples.push({ p: q, at: total + acc });
    }
    total += lengths[i]!;
  });
  if (total < 1e-9 || (d0[0] === 0 && d0[1] === 0) || (d1[0] === 0 && d1[1] === 0)) return fallback();

  // B(t) = a·B0 + P1·B1 + P2·B2 + b·B3, com P1 = a + α·d0, P2 = b − β·d1. Os comprimentos α e β saem de
  // mínimos quadrados; o parâmetro de cada amostra começa pelo comprimento do arco e é refinado por Newton.
  const pts = samples.slice(0, -1).map((x) => x.p);
  let ts = samples.slice(0, -1).map((x) => x.at / total);
  let best: Cubic | null = null;
  for (let pass = 0; pass < 8; pass++) {
    let [c11, c12, c22, x1, x2] = [0, 0, 0, 0, 0];
    pts.forEach((p, k) => {
      const t = ts[k]!;
      const u = 1 - t;
      const [b0, b1, b2, b3] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
      const e0: Point = [b1 * d0[0], b1 * d0[1]];
      const e1: Point = [-b2 * d1[0], -b2 * d1[1]];
      const rest: Point = [p[0] - (a[0] * (b0 + b1) + b[0] * (b2 + b3)), p[1] - (a[1] * (b0 + b1) + b[1] * (b2 + b3))];
      c11 += e0[0] * e0[0] + e0[1] * e0[1];
      c12 += e0[0] * e1[0] + e0[1] * e1[1];
      c22 += e1[0] * e1[0] + e1[1] * e1[1];
      x1 += e0[0] * rest[0] + e0[1] * rest[1];
      x2 += e1[0] * rest[0] + e1[1] * rest[1];
    });
    const det = c11 * c22 - c12 * c12;
    if (Math.abs(det) < 1e-9 * Math.max(1, c11 * c22)) return best ?? fallback();
    const alpha = (x1 * c22 - x2 * c12) / det;
    const beta = (c11 * x2 - c12 * x1) / det;
    if (!(alpha > corda * 1e-3) || !(beta > corda * 1e-3)) return best ?? fallback();
    const raw: Cubic = [a, [a[0] + d0[0] * alpha, a[1] + d0[1] * alpha], [b[0] - d1[0] * beta, b[1] - d1[1] * beta], b];
    best = [a, quantize(raw[1]), quantize(raw[2]), b];
    ts = ts.map((t, k) => newton(raw, pts[k]!, t));
  }
  return best ?? fallback();
}

/** Um passo de Newton: o parâmetro de c mais perto de p, a partir de t. */
function newton(c: Cubic, p: Point, t: number): number {
  const q = cubicPoint(c, t);
  const d1 = cubicTangent(c, t);
  const u = 1 - t;
  // Segunda derivada.
  const d2: Point = [
    6 * u * (c[2][0] - 2 * c[1][0] + c[0][0]) + 6 * t * (c[3][0] - 2 * c[2][0] + c[1][0]),
    6 * u * (c[2][1] - 2 * c[1][1] + c[0][1]) + 6 * t * (c[3][1] - 2 * c[2][1] + c[1][1]),
  ];
  const diff: Point = [q[0] - p[0], q[1] - p[1]];
  const num = diff[0] * d1[0] + diff[1] * d1[1];
  const den = d1[0] * d1[0] + d1[1] * d1[1] + diff[0] * d2[0] + diff[1] * d2[1];
  if (Math.abs(den) < 1e-12) return t;
  return Math.min(1, Math.max(0, t - num / den));
}

function quadPoint(s: Segment, t: number): Point {
  const u = 1 - t;
  return [u * u * s.a[0] + 2 * u * t * s.c[0] + t * t * s.b[0], u * u * s.a[1] + 2 * u * t * s.c[1] + t * t * s.b[1]];
}
