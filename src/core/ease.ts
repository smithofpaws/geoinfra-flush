// Ease e Custom Ease: a fração de um quadro do tween, a curva do Custom Ease (cúbicas por segmento, de (0, 0) a (1, 1)) e as operações da
// janela "Custom Ease In / Ease Out", em coordenadas normalizadas 0..1 (a conversão para pixels é do componente). Segue o original. Código puro e imutável.

import type { CustomEase, EaseCurve, EaseProperty } from './document';

export const EASE_MIN = -100;
export const EASE_MAX = 100;

/** f(t) = t + (e/100)·t·(1 − t): e = 100 no quadro 2 de 19 dá 0,1025; e = −100 dá t². */
export function easedFraction(t: number, ease: number): number {
  return t + (ease / 100) * t * (1 - t);
}

type Pt = readonly [number, number];

/** A reta de (0, 0) a (1, 1) com as alças em 1/3 e 2/3: a curva de fábrica de toda propriedade. */
export const DEFAULT_EASE_CURVE: EaseCurve = [
  [0, 0],
  [1 / 3, 1 / 3],
  [2 / 3, 2 / 3],
  [1, 1],
];

/** A curva que vale para a propriedade: `single` usa a de `all`; curva ausente = a de fábrica. */
export function easeCurveFor(ease: CustomEase, prop: EaseProperty): EaseCurve {
  return (ease.single ? ease.curves.all : ease.curves[prop]) ?? DEFAULT_EASE_CURVE;
}

const bez = (a: number, b: number, c: number, d: number, u: number): number => {
  const v = 1 - u;
  return v * v * v * a + 3 * v * v * u * b + 3 * v * u * u * c + u * u * u * d;
};

/** O ponto da cúbica do segmento `k` (pontas 3k e 3k + 3) em `u`. */
function segPoint(curve: EaseCurve, k: number, u: number): Pt {
  const [p0, c0, c1, p1] = [curve[3 * k]!, curve[3 * k + 1]!, curve[3 * k + 2]!, curve[3 * k + 3]!];
  return [bez(p0[0], c0[0], c1[0], p1[0], u), bez(p0[1], c0[1], c1[1], p1[1], u)];
}

const segmentCount = (curve: EaseCurve): number => Math.max(0, (curve.length - 1) / 3);

/** O segmento cujas pontas cercam x (o último vale para x = 1). */
function segmentAt(curve: EaseCurve, x: number): number {
  const n = segmentCount(curve);
  for (let k = 0; k < n; k++) if (x <= curve[3 * k + 3]![0]) return k;
  return n - 1;
}

/** y da curva no x dado, sem o preso a 0..1 (a janela precisa do y verdadeiro). */
function rawY(curve: EaseCurve, x: number): number {
  const k = segmentAt(curve, x);
  let [lo, hi] = [0, 1];
  for (let i = 0; i < 48; i++) {
    const mid = (lo + hi) / 2;
    if (segPoint(curve, k, mid)[0] < x) lo = mid;
    else hi = mid;
  }
  return segPoint(curve, k, (lo + hi) / 2)[1];
}

/** y da curva no x = t (segmento cujas pontas cercam t, x(u) = t por bisseção), preso a 0..1 (ct-cease-over). */
export function customEaseY(curve: EaseCurve, t: number): number {
  if (curve.length < 4) return t;
  return Math.max(0, Math.min(1, rawY(curve, Math.max(0, Math.min(1, t)))));
}

/** Espelho (Reverse Frames): cada ponto (1 − x, 1 − y), ordem invertida. */
export function mirrorEaseCurve(curve: EaseCurve): EaseCurve {
  return [...curve].reverse().map(([x, y]) => [1 - x, 1 - y] as const);
}

export function mirrorCustomEase(ease: CustomEase): CustomEase {
  const curves: Partial<Record<'all' | EaseProperty, EaseCurve>> = {};
  for (const [key, curve] of Object.entries(ease.curves) as ['all' | EaseProperty, EaseCurve][]) curves[key] = mirrorEaseCurve(curve);
  return { single: ease.single, curves };
}

// ---- A janela ----

/** O índice do segmento que passa a menos de `tol` de p, ou null. */
export function easeCurveHit(curve: EaseCurve, p: Pt, tol: number): number | null {
  let best: { k: number; d: number } | null = null;
  for (let k = 0; k < segmentCount(curve); k++) {
    for (let i = 0; i <= 64; i++) {
      const q = segPoint(curve, k, i / 64);
      const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (d < tol && (!best || d < best.d)) best = { k, d };
    }
  }
  return best ? best.k : null;
}

/**
 * Ponto novo no x de p sobre o segmento `seg`, no y da curva ali, com os dois segmentos retos e as alças a 1/3 do comprimento de cada um
 * (o ponto em 0,5 deixa 1/6 e 1/3 de um lado). Devolve a curva e o índice do ponto novo.
 */
export function addEasePoint(curve: EaseCurve, seg: number, x: number): { curve: EaseCurve; point: number } {
  const [a, b] = [curve[3 * seg]!, curve[3 * seg + 3]!];
  const nx = Math.max(a[0], Math.min(b[0], x));
  const p: Pt = [nx, rawY(curve, nx)];
  const third = (from: Pt, to: Pt): [Pt, Pt] => [
    [from[0] + (to[0] - from[0]) / 3, from[1] + (to[1] - from[1]) / 3],
    [from[0] + ((to[0] - from[0]) * 2) / 3, from[1] + ((to[1] - from[1]) * 2) / 3],
  ];
  const [l1, l2] = third(a, p);
  const [r1, r2] = third(p, b);
  const out: Pt[] = [...curve.slice(0, 3 * seg + 1), l1, l2, p, r1, r2, ...curve.slice(3 * seg + 3)];
  return { curve: out, point: 3 * seg + 3 };
}

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

/** O ponto (índice de ponta, não a primeira nem a última) e as alças dele por `to`: x preso entre os vizinhos, y em 0..1. */
export function moveEasePoint(curve: EaseCurve, point: number, to: Pt): EaseCurve {
  if (point % 3 !== 0 || point <= 0 || point >= curve.length - 1) return curve;
  const cur = curve[point]!;
  const x = Math.max(curve[point - 3]![0], Math.min(curve[point + 3]![0], to[0]));
  const y = clamp01(to[1]);
  const [dx, dy] = [x - cur[0], y - cur[1]];
  return curve.map((c, i) => (i >= point - 1 && i <= point + 1 ? ([c[0] + dx, c[1] + dy] as const) : c));
}

/** Só a alça `handle` (índice de controle) vai a `to`, presa a 0..1. */
export function moveEaseHandle(curve: EaseCurve, handle: number, to: Pt): EaseCurve {
  if (handle % 3 === 0 || handle < 0 || handle >= curve.length) return curve;
  return curve.map((c, i) => (i === handle ? ([clamp01(to[0]), clamp01(to[1])] as const) : c));
}

/** Tira o ponto do meio e as alças dele; ponta ou índice que não é ponta: a própria curva. */
export function removeEasePoint(curve: EaseCurve, point: number): EaseCurve {
  if (point % 3 !== 0 || point <= 0 || point >= curve.length - 1) return curve;
  return [...curve.slice(0, point - 1), ...curve.slice(point + 2)];
}

/** "Frame 10.5, 50 %": o x em quadros (1 + x·duração, uma casa) e o y em porcentagem inteira. */
export function easeReadout(p: Pt, duration: number): string {
  const frame = Math.round((1 + p[0] * duration) * 10) / 10;
  return `Frame ${frame}, ${Math.round(p[1] * 100)} %`;
}

/** Os rótulos do eixo x: os quadros pares de 2 até 1 + duração. */
export function easeAxisFrames(duration: number): number[] {
  const out: number[] = [];
  for (let f = 2; f <= 1 + duration; f += 2) out.push(f);
  return out;
}
