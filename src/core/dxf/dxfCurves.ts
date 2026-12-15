// A geometria das curvas que o DXF atual traz além do original: o OCS (o algoritmo do eixo arbitrário), a elipse e a B-spline (de Boor, racional ou não, por pontos de controle ou só por
// pontos de ajuste) em quadráticas na grade de twips, a mesma forma que o resto do desenho usa. Cada curva é cortada em partes até ficar a DXF_CURVE_TOLERANCE_PX da verdadeira, e há um
// orçamento de segmentos para a entrada hostil. Puro: nunca lança e não muta nada.
import { applyMatrix, IDENTITY, type Matrix } from '../affine';
import { REFIT_TOLERANCE_PX } from '../cubic';
import { curveSeg, distanceToSegment, lineSeg, quantize, samePoint, type Point, type Segment } from '../geometry';
import { cubicSegments } from '../svg/svgGeometry';
import { DXF_SPLINE_MAX_DEGREE, type DxfNormal, type DxfSplineData } from './dxfParse';

/** Desvio máximo, em px do símbolo, entre a curva do arquivo e as quadráticas, antes da grade (o da Pen e do SVG). */
export const DXF_CURVE_TOLERANCE_PX = REFIT_TOLERANCE_PX;
/** A tolerância mais o arredondamento das pontas e controles ao twip: o erro máximo que os testes medem. */
export const DXF_CURVE_MAX_ERROR_PX = 0.14;
/** Bisseção da curva genérica (grau ≥ 4 ou racional): até 2^12 partes por trecho entre nós. */
export const DXF_CURVE_MAX_DEPTH = 12;

/** A B-spline pronta para avaliar: `knots` tem `controls + degree + 1` valores; `weights` null = não racional. */
export interface DxfBSpline {
  readonly degree: number;
  readonly knots: readonly number[];
  readonly controls: readonly Point[];
  readonly weights: readonly number[] | null;
}
export type DxfSplineCheck = { readonly ok: true; readonly curve: DxfBSpline } | { readonly ok: false; readonly reason: 'invalid' | 'degree' };

type Vec3 = readonly [number, number, number];
const cross3 = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const normalize3 = (v: Vec3): Vec3 => {
  const len = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / len, v[1] / len, v[2] / len];
};

/**
 * O OCS de `normal` (o algoritmo do eixo arbitrário da norma) com a elevação, visto de cima (projetado no XY), como matriz 2D: o ponto (x, y) do OCS vai a (a·x + c·y + tx, b·x + d·y + ty)
 * no mundo. Sem normal a identidade; normal nula ou não finita: null. A normal (0, 0, −1) espelha o x.
 */
export function ocsMatrix(normal: DxfNormal | undefined, elevation: number): Matrix | null {
  if (!normal) return IDENTITY;
  const len = Math.hypot(normal[0], normal[1], normal[2]);
  if (!Number.isFinite(len) || len === 0) return null;
  const n = normalize3(normal);
  // O eixo x do OCS: o Y do mundo vezes a normal, ou o Z do mundo vezes ela quando a normal está longe do eixo Z (a 1/64 de folga da norma).
  const ax = normalize3(Math.abs(n[0]) < 1 / 64 && Math.abs(n[1]) < 1 / 64 ? cross3([0, 1, 0], n) : cross3([0, 0, 1], n));
  const ay = cross3(n, ax);
  return { a: ax[0], b: ax[1], c: ay[0], d: ay[1], tx: elevation * n[0], ty: elevation * n[1] };
}

const cross = (a: Point, c: Point, b: Point): number => (c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0]);

/** A quadrática, ou a reta se o controle está alinhado com as pontas (na grade de twips o produto vetorial é exatamente 0); null se as pontas coincidem. */
function quadSegment(a: Point, c: Point, b: Point): Segment | null {
  if (samePoint(a, b)) return null;
  return Math.abs(cross(a, c, b)) < 1e-6 ? lineSeg(a, b) : curveSeg(a, c, b);
}

/** O maior valor singular de uma matriz 2×2 [[m11, m12], [m21, m22]]. */
function largestSingular(m11: number, m12: number, m21: number, m22: number): number {
  const sum = m11 * m11 + m12 * m12 + m21 * m21 + m22 * m22;
  const det = m11 * m22 - m12 * m21;
  return Math.sqrt((sum + Math.sqrt(Math.max(0, sum * sum - 4 * det * det))) / 2);
}

/** O ponto levado por `m` e arredondado para o twip (sem o −0, que o toEqual distingue). */
function snap(m: Matrix, p: Point): Point {
  const q = quantize(applyMatrix(m, p));
  return [q[0] + 0, q[1] + 0];
}
const quantized = (p: Point): Point => {
  const q = quantize(p);
  return [q[0] + 0, q[1] + 0];
};

/**
 * O arco de elipse de centro `center`, semieixos `major` e `minor` (vetores do desenho), de `from` com varredura `sweep` (rad, com sinal), levado por `m`, em `n` partes iguais de
 * parâmetro, cada uma uma quadrática com o controle no cruzamento das tangentes. A quadrática é invariante por transformação afim, então o desvio é o do círculo unitário,
 * (cos h + sec h)/2 − 1 com h = |sweep|/(2n), vezes o maior valor singular σ de m·[major minor]: `n` é o menor inteiro com σ·desvio ≤ `tolerance` (DXF_CURVE_TOLERANCE_PX, ou a fração dele quando
 * o desenho vai ser ampliado depois, como o Graphic de um bloco; e h abaixo de 90°). null = passou de `budget` segmentos. A volta inteira fecha na ponta exata.
 */
export function ellipseSegments(m: Matrix, center: Point, major: Point, minor: Point, from: number, sweep: number, budget: number, tolerance: number = DXF_CURVE_TOLERANCE_PX): Segment[] | null {
  const lin = (v: Point): Point => [m.a * v[0] + m.c * v[1], m.b * v[0] + m.d * v[1]];
  const [ma, mi] = [lin(major), lin(minor)];
  const sigma = largestSingular(ma[0], mi[0], ma[1], mi[1]);
  if (!Number.isFinite(sigma) || !Number.isFinite(sweep)) return null;
  let n = 1;
  for (; n <= budget; n++) {
    const h = Math.abs(sweep) / (2 * n);
    if (h < Math.PI / 2 - 1e-3 && sigma * ((Math.cos(h) + 1 / Math.cos(h)) / 2 - 1) <= tolerance) break;
  }
  if (n > budget) return null;
  const onEllipse = (t: number, scale = 1): Point => [center[0] + scale * (major[0] * Math.cos(t) + minor[0] * Math.sin(t)), center[1] + scale * (major[1] * Math.cos(t) + minor[1] * Math.sin(t))];
  const full = Math.abs(sweep) >= 2 * Math.PI - 1e-9;
  const anchors: Point[] = [];
  for (let k = 0; k <= n; k++) anchors.push(k === n && full ? anchors[0]! : snap(m, onEllipse(from + (sweep * k) / n)));
  const reach = 1 / Math.cos(Math.abs(sweep) / (2 * n));
  const out: Segment[] = [];
  for (let k = 0; k < n; k++) {
    const seg = quadSegment(anchors[k]!, snap(m, onEllipse(from + (sweep * (k + 0.5)) / n, reach)), anchors[k + 1]!);
    if (seg) out.push(seg);
  }
  return out;
}

// ---- B-splines ----

/** O vetor de nós uniforme preso nas pontas: p+1 zeros, 1, 2, ..., n−p−1 e p+1 vezes n−p. */
function uniformKnots(n: number, p: number): number[] {
  const knots: number[] = new Array<number>(p + 1).fill(0);
  for (let i = 1; i < n - p; i++) knots.push(i);
  for (let i = 0; i <= p; i++) knots.push(n - p);
  return knots;
}

/** O índice i, p ≤ i < n, com k[i] ≤ u < k[i+1] (trecho de comprimento positivo); em u = k[n], o último trecho. */
function spanOf(k: readonly number[], p: number, n: number, u: number): number {
  if (u >= k[n]!) {
    let i = n - 1;
    while (i > p && k[i]! >= k[i + 1]!) i--;
    return i;
  }
  let lo = p;
  let hi = n;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (u < k[mid]!) hi = mid;
    else lo = mid;
  }
  return lo;
}

/** O ponto em t no domínio [k[p], k[n]] (de Boor, nas coordenadas homogêneas quando racional); fora do domínio vale a ponta. */
export function splinePoint(curve: DxfBSpline, t: number): Point {
  const { degree: p, knots: k, controls, weights } = curve;
  const n = controls.length;
  const lo = k[p]!;
  const hi = k[n]!;
  const u = t <= lo ? lo : t >= hi ? hi : t;
  const i = spanOf(k, p, n, u);
  const d: [number, number, number][] = [];
  for (let j = 0; j <= p; j++) {
    const c = controls[j + i - p]!;
    const w = weights ? weights[j + i - p]! : 1;
    d.push([c[0] * w, c[1] * w, w]);
  }
  for (let r = 1; r <= p; r++) {
    for (let j = p; j >= r; j--) {
      const left = k[j + i - p]!;
      const den = k[j + 1 + i - r]! - left;
      const alpha = den === 0 ? 0 : (u - left) / den;
      const [a, b] = [d[j - 1]!, d[j]!];
      d[j] = [(1 - alpha) * a[0] + alpha * b[0], (1 - alpha) * a[1] + alpha * b[1], (1 - alpha) * a[2] + alpha * b[2]];
    }
  }
  const [x, y, w] = d[p]!;
  return [x / w, y / w];
}

/** Os p+1 valores das funções de base não nulas em u no trecho `span` (a base de Cox-de Boor). */
function basisValues(k: readonly number[], p: number, span: number, u: number): number[] {
  const out: number[] = new Array<number>(p + 1).fill(0);
  const left: number[] = new Array<number>(p + 1).fill(0);
  const right: number[] = new Array<number>(p + 1).fill(0);
  out[0] = 1;
  for (let j = 1; j <= p; j++) {
    left[j] = u - k[span + 1 - j]!;
    right[j] = k[span + j]! - u;
    let saved = 0;
    for (let r = 0; r < j; r++) {
      const temp = out[r]! / (right[r + 1]! + left[j - r]!);
      out[r] = saved + right[r + 1]! * temp;
      saved = left[j - r]! * temp;
    }
    out[j] = saved;
  }
  return out;
}

/**
 * Resolve o sistema esparso em faixa A·x = b (duas colunas de b: x e y dos pontos) por eliminação com pivô parcial nas linhas vizinhas. As linhas da interpolação cúbica só têm
 * valores perto da diagonal, então a conta é linear no número de linhas. null = singular.
 */
function solveBanded(rows: Map<number, number>[], rhs: [number, number][]): [number, number][] | null {
  const n = rows.length;
  const REACH = 4;
  for (let c = 0; c < n; c++) {
    let pivot = c;
    for (let r = c + 1; r <= Math.min(c + REACH, n - 1); r++) if (Math.abs(rows[r]!.get(c) ?? 0) > Math.abs(rows[pivot]!.get(c) ?? 0)) pivot = r;
    const diag = rows[pivot]!.get(c) ?? 0;
    if (!(Math.abs(diag) > 1e-12)) return null;
    if (pivot !== c) {
      [rows[c], rows[pivot]] = [rows[pivot]!, rows[c]!];
      [rhs[c], rhs[pivot]] = [rhs[pivot]!, rhs[c]!];
    }
    const head = rows[c]!;
    for (let r = c + 1; r <= Math.min(c + REACH, n - 1); r++) {
      const row = rows[r]!;
      const v = row.get(c);
      if (!v) continue;
      const f = v / diag;
      for (const [col, val] of head) if (col > c) row.set(col, (row.get(col) ?? 0) - f * val);
      row.delete(c);
      rhs[r] = [rhs[r]![0] - f * rhs[c]![0], rhs[r]![1] - f * rhs[c]![1]];
    }
  }
  const x: [number, number][] = new Array<[number, number]>(n);
  for (let r = n - 1; r >= 0; r--) {
    let [sx, sy] = rhs[r]!;
    for (const [col, val] of rows[r]!) {
      if (col <= r) continue;
      sx -= val * x[col]![0];
      sy -= val * x[col]![1];
    }
    const d = rows[r]!.get(r)!;
    x[r] = [sx / d, sy / d];
  }
  return x.every((p) => Number.isFinite(p[0]) && Number.isFinite(p[1])) ? x : null;
}

/**
 * A interpolação cúbica global pelos pontos de ajuste (os de comprimento de corda nulo já tirados, 3 ou mais), como os programas de CAD a fazem: parâmetros pelo comprimento das cordas,
 * nós presos com os do meio nos próprios parâmetros e n+3 controles. Sem tangentes as segundas derivadas das pontas são nulas (a curva "natural"); com elas as primeiras derivadas das
 * pontas são as tangentes (módulo = o comprimento total das cordas, no parâmetro de 0 a 1). null = o sistema é singular.
 */
function interpolate(points: readonly Point[], tangents: readonly [Point, Point] | null): DxfBSpline | null {
  const n = points.length - 1;
  const p = 3;
  const chords = points.slice(1).map((q, i) => Math.hypot(q[0] - points[i]![0], q[1] - points[i]![1]));
  const total = chords.reduce((s, c) => s + c, 0);
  if (!(total > 0) || !Number.isFinite(total)) return null;
  const t: number[] = [0];
  let run = 0;
  for (let i = 0; i < chords.length; i++) {
    run += chords[i]!;
    t.push(i === chords.length - 1 ? 1 : run / total);
  }
  const knots = [0, 0, 0, 0, ...t.slice(1, n), 1, 1, 1, 1];
  const count = n + 3;
  const rows: Map<number, number>[] = [];
  const rhs: [number, number][] = [];
  const basisRow = (k: number): void => {
    const span = spanOf(knots, p, count, t[k]!);
    const row = new Map<number, number>();
    basisValues(knots, p, span, t[k]!).forEach((v, j) => v !== 0 && row.set(span - p + j, v));
    rows.push(row);
    rhs.push([points[k]![0], points[k]![1]]);
  };
  basisRow(0);
  if (tangents) {
    rows.push(new Map([[0, -1], [1, 1]]));
    const s = knots[p + 1]! / p;
    rhs.push([tangents[0][0] * s, tangents[0][1] * s]);
  } else {
    // C''(0) = 0: p(p−1)/u₁ · ((P₂ − P₁)/u₂ − (P₁ − P₀)/u₁) com u₁ = k[p+1] e u₂ = k[p+2].
    const [u1, u2] = [knots[p + 1]!, knots[p + 2]!];
    const f = (p * (p - 1)) / u1;
    rows.push(new Map([[0, f / u1], [1, (-f * (u1 + u2)) / (u1 * u2)], [2, f / u2]]));
    rhs.push([0, 0]);
  }
  for (let k = 1; k < n; k++) basisRow(k);
  if (tangents) {
    rows.push(new Map([[count - 2, -1], [count - 1, 1]]));
    const s = (1 - knots[knots.length - p - 2]!) / p;
    rhs.push([tangents[1][0] * s, tangents[1][1] * s]);
  } else {
    const [v1, v2] = [knots[knots.length - p - 2]!, knots[knots.length - p - 3]!];
    const f = (p * (p - 1)) / (1 - v1);
    rows.push(new Map([[count - 3, f / (1 - v2)], [count - 2, (-f * (2 - v1 - v2)) / ((1 - v1) * (1 - v2))], [count - 1, f / (1 - v1)]]));
    rhs.push([0, 0]);
  }
  basisRow(n);
  const solved = solveBanded(rows, rhs);
  return solved ? { degree: p, knots, controls: solved, weights: null } : null;
}

/** A curva por pontos de ajuste (decisão da interpolação): reta com dois pontos, cúbica global com mais; fechada = o primeiro ponto repetido no fim. */
function fitCurve(d: DxfSplineData): DxfBSpline | null {
  const distinct: Point[] = [];
  for (const q of d.fit) if (distinct.length === 0 || q[0] !== distinct.at(-1)![0] || q[1] !== distinct.at(-1)![1]) distinct.push(q);
  if (d.closed && distinct.length > 1 && (distinct[0]![0] !== distinct.at(-1)![0] || distinct[0]![1] !== distinct.at(-1)![1])) distinct.push(distinct[0]!);
  if (distinct.length < 2) return null;
  if (distinct.length === 2) return { degree: 1, knots: [0, 0, 1, 1], controls: distinct, weights: null };
  const total = distinct.slice(1).reduce((s, q, i) => s + Math.hypot(q[0] - distinct[i]![0], q[1] - distinct[i]![1]), 0);
  /** Uma tangente do arquivo (ou estimada) como derivada: a direção com o módulo do comprimento total das cordas; null se não tem direção. */
  const scaled = (v: Point): Point | null => {
    const len = Math.hypot(v[0], v[1]);
    return len > 0 && Number.isFinite(len) ? [(v[0] / len) * total, (v[1] / len) * total] : null;
  };
  let tangents: [Point, Point] | null = null;
  if (d.startTangent && d.endTangent) {
    const [s, e] = [scaled(d.startTangent), scaled(d.endTangent)];
    if (s && e) tangents = [s, e];
  } else if (d.closed) {
    // Fechada: a curva sai e chega na direção do penúltimo para o segundo ponto, liso no fechamento.
    const around = scaled([distinct[1]![0] - distinct.at(-2)![0], distinct[1]![1] - distinct.at(-2)![1]]);
    if (around) tangents = [around, around];
  }
  return interpolate(distinct, tangents);
}

/**
 * Valida e monta a curva: pontos de controle mandam quando existem (o arquivo traz os dois), senão os de ajuste (2 ou mais). Inválida (`invalid`): grau < 1 ou fracionário, menos de
 * grau + 1 controles, nós em número diferente de controles + grau + 1, decrescentes, não finitos ou sem domínio (k[p] ≥ k[n]), racional com pesos em número diferente dos controles ou ≤ 0,
 * coordenada não finita. Grau acima de DXF_SPLINE_MAX_DEGREE: `degree`. Sem nós, o vetor uniforme preso nas pontas.
 */
export function splineCurve(d: DxfSplineData): DxfSplineCheck {
  const invalid = { ok: false, reason: 'invalid' } as const;
  const p = d.degree;
  if (Number.isFinite(p) && p > DXF_SPLINE_MAX_DEGREE) return { ok: false, reason: 'degree' };
  if (!Number.isInteger(p) || p < 1) return invalid;
  const finite = (points: readonly Point[]): boolean => points.every((q) => Number.isFinite(q[0]) && Number.isFinite(q[1]));
  if (!finite(d.controls) || !finite(d.fit)) return invalid;
  const n = d.controls.length;
  if (n === 0) {
    const curve = fitCurve(d);
    return curve ? { ok: true, curve } : invalid;
  }
  if (n < p + 1) return invalid;
  let weights: readonly number[] | null = null;
  if (d.rational) {
    if (d.weights.length !== n || !d.weights.every((w) => Number.isFinite(w) && w > 0)) return invalid;
    weights = d.weights;
  }
  let knots: readonly number[] = d.knots;
  if (knots.length === 0) knots = uniformKnots(n, p);
  else if (knots.length !== n + p + 1 || !knots.every((v, i) => Number.isFinite(v) && (i === 0 || v >= knots[i - 1]!)) || !(knots[p]! < knots[n]!)) return invalid;
  return { ok: true, curve: { degree: p, knots, controls: d.controls, weights } };
}

/** Os trechos de comprimento positivo do domínio [k[p], k[n]]: de um nó ao próximo diferente. */
function spansOf(curve: DxfBSpline): [number, number][] {
  const { degree: p, knots: k, controls } = curve;
  const out: [number, number][] = [];
  for (let i = p; i < controls.length; i++) if (k[i]! < k[i + 1]!) out.push([k[i]!, k[i + 1]!]);
  return out;
}

/**
 * A spline levada por `m` (desenho → px do símbolo) em segmentos na grade de twips: grau 1 são retas (também a racional), grau 2 não racional uma quadrática exata por trecho entre nós
 * (o controle pelo ponto do meio), grau 3 não racional cúbicas pelas mesmas contas do SVG (`cubicSegments`, bisseção até 2^8), e o resto (grau ≥ 4 ou racional) bisseção até
 * DXF_CURVE_MAX_DEPTH com a quadrática de cada parte passando pelas pontas e pelo meio. null = passou de `budget` segmentos. `tolerance` é o desvio máximo antes da grade (o padrão, ou a fração dele).
 */
export function splineSegments(m: Matrix, curve: DxfBSpline, budget: number, tolerance: number = DXF_CURVE_TOLERANCE_PX): Segment[] | null {
  const out: Segment[] = [];
  const at = (t: number): Point => applyMatrix(m, splinePoint(curve, t));
  const rational = curve.weights !== null;
  const spans = spansOf(curve);
  const push = (seg: Segment | null): void => {
    if (seg) out.push(seg);
  };

  /** A parte [t0, t1] com as pontas já calculadas (sem arredondar): bisseção até caber na tolerância; false = estourou o orçamento. */
  const refine = (t0: number, t1: number, p0: Point, p1: Point, depth: number): boolean => {
    if (out.length > budget) return false;
    const mid = at((t0 + t1) / 2);
    const [a, b] = [quantized(p0), quantized(p1)];
    const seg = quadSegment(a, quantized([2 * mid[0] - (p0[0] + p1[0]) / 2, 2 * mid[1] - (p0[1] + p1[1]) / 2]), b);
    let fits = depth >= DXF_CURVE_MAX_DEPTH;
    if (!fits) {
      fits = true;
      for (const s of [1 / 8, 2 / 8, 3 / 8, 5 / 8, 6 / 8, 7 / 8]) {
        const q = at(t0 + (t1 - t0) * s);
        const away = seg ? distanceToSegment(seg, q) : Math.hypot(q[0] - a[0], q[1] - a[1]);
        if (!(away <= tolerance)) {
          fits = false;
          break;
        }
      }
    }
    if (fits) {
      push(seg);
      return out.length <= budget;
    }
    const tm = (t0 + t1) / 2;
    return refine(t0, tm, p0, mid, depth + 1) && refine(tm, t1, mid, p1, depth + 1);
  };

  for (const [t0, t1] of spans) {
    const [p0, p1] = [at(t0), at(t1)];
    if (curve.degree === 1) {
      const [a, b] = [quantized(p0), quantized(p1)];
      if (!samePoint(a, b)) push(lineSeg(a, b));
    } else if (curve.degree === 2 && !rational) {
      const mid = at((t0 + t1) / 2);
      push(quadSegment(quantized(p0), quantized([2 * mid[0] - (p0[0] + p1[0]) / 2, 2 * mid[1] - (p0[1] + p1[1]) / 2]), quantized(p1)));
    } else if (curve.degree === 3 && !rational) {
      // O trecho é uma cúbica exata: os pontos de Bézier saem de duas amostras interiores.
      const [q1, q2] = [at(t0 + (t1 - t0) / 3), at(t0 + ((t1 - t0) * 2) / 3)];
      const [ax, ay] = [27 * q1[0] - 8 * p0[0] - p1[0], 27 * q1[1] - 8 * p0[1] - p1[1]];
      const [bx, by] = [27 * q2[0] - p0[0] - 8 * p1[0], 27 * q2[1] - p0[1] - 8 * p1[1]];
      out.push(...cubicSegments([quantized(p0), [(2 * ax - bx) / 18, (2 * ay - by) / 18], [(2 * bx - ax) / 18, (2 * by - ay) / 18], quantized(p1)], tolerance));
    } else if (!refine(t0, t1, p0, p1, 0)) return null;
    if (out.length > budget) return null;
  }
  return out;
}
