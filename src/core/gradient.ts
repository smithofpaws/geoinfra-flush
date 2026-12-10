// Gradientes linear e radial: o modelo guardado no preenchimento e no traço, a edição dos ponteiros do Color, a
// rampa de 256 cores, o Overflow e as matrizes. Regras como o original.
// Código puro e imutável: nenhuma função muda o que recebe.

import { applyMatrix, compose, IDENTITY, invert, type Matrix } from './affine';
import { parseColor, toColor, type Rgba } from './color';
import { gridMatrix } from './fixedMatrix';
import { halfDownTwips, type Box, type Point } from './geometry';

export type GradientKind = 'linear' | 'radial';
export type GradientOverflow = 'extend' | 'reflect' | 'repeat';

/** Ponteiro: cor canônica (#rrggbb ou #rrggbbaa) e posição inteira 0–255. */
export interface GradientStop {
  readonly color: string;
  readonly position: number;
}

export interface Gradient {
  readonly kind: GradientKind;
  /** 2 a 15, em ordem de posição (posições iguais valem, na ordem em que ficaram). */
  readonly stops: readonly GradientStop[];
  readonly overflow: GradientOverflow;
  readonly linearRGB: boolean;
  /** Quadrado do gradiente (±GRADIENT_HALF_PX) → palco (px); sempre na grade de gridMatrix. */
  readonly matrix: Matrix;
  /**
   * O ponto focal do radial, inteiro de −255 a 255 (fração do raio no eixo x do gradiente, como o `focalPoint` do original).
   * Ausente = 0; nunca 0 explícito (toEqual dos arquivos lidos e dos gradientes de hoje). O linear o guarda e o ignora.
   */
  readonly focalPoint?: number;
}

export const FOCAL_POINT_MAX = 255;

/** 32768 twips: o lado do quadrado do gradiente. Um gradiente de W twips de largura tem a = W / 32768. */
export const GRADIENT_SIZE_PX = 1638.4;
export const GRADIENT_HALF_PX = 819.2;
export const MIN_STOPS = 2;
export const MAX_STOPS = 15;

/** Preto (0) → branco (255), linear, Extend, sem Linear RGB, identidade. */
export const DEFAULT_GRADIENT: Gradient = {
  kind: 'linear',
  stops: [
    { color: '#000000', position: 0 },
    { color: '#ffffff', position: 255 },
  ],
  overflow: 'extend',
  linearRGB: false,
  matrix: IDENTITY,
};

const sameMatrix = (m: Matrix, n: Matrix): boolean => m === n || (m.a === n.a && m.b === n.b && m.c === n.c && m.d === n.d && m.tx === n.tx && m.ty === n.ty);

const sameLook = (a: Gradient, b: Gradient): boolean =>
  a.kind === b.kind &&
  (a.focalPoint ?? 0) === (b.focalPoint ?? 0) &&
  a.overflow === b.overflow &&
  a.linearRGB === b.linearRGB &&
  a.stops.length === b.stops.length &&
  a.stops.every((s, i) => s.color === b.stops[i]!.color && s.position === b.stops[i]!.position);

/** Igualdade com a matriz (a fusão do original só junta a mesma matriz). */
export function sameGradient(a: Gradient | undefined, b: Gradient | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return sameLook(a, b) && sameMatrix(a.matrix, b.matrix);
}

/** Aparência sem a matriz: tipo, Overflow, Linear RGB e ponteiros. */
export const gradientLookKey = (g: Gradient): string =>
  `${g.kind}|${g.overflow}|${g.linearRGB ? 1 : 0}|f${g.focalPoint ?? 0}|${g.stops.map((s) => `${s.color}@${s.position}`).join(',')}`;

export const gradientKey = (g: Gradient): string => `${gradientLookKey(g)}|${g.matrix.a},${g.matrix.b},${g.matrix.c},${g.matrix.d},${g.matrix.tx},${g.matrix.ty}`;

/** O gradiente com a matriz `m` (levada para a grade do original). */
export function withMatrix(g: Gradient, m: Matrix): Gradient {
  return { ...g, matrix: gridMatrix(m) };
}

/** O que a barra do Color guarda: a aparência com matriz identidade. */
export const gradientLook = (g: Gradient): Gradient => (sameMatrix(g.matrix, IDENTITY) ? g : withMatrix(g, IDENTITY));

/** O gradiente com o foco `f` (inteiro preso em ±255); 0 tira a chave. */
export function withFocalPoint(g: Gradient, f: number): Gradient {
  const v = Math.max(-FOCAL_POINT_MAX, Math.min(FOCAL_POINT_MAX, Math.trunc(f)));
  const { focalPoint: _old, ...rest } = g;
  return v === 0 ? rest : { ...rest, focalPoint: v };
}

export const withKind = (g: Gradient, kind: GradientKind): Gradient => (g.kind === kind ? g : { ...g, kind });
export const withOverflow = (g: Gradient, overflow: GradientOverflow): Gradient => (g.overflow === overflow ? g : { ...g, overflow });
export const withLinearRGB = (g: Gradient, on: boolean): Gradient => (g.linearRGB === on ? g : { ...g, linearRGB: on });

/** Cada cor de ponteiro por `f` (o esmaecido da edição no lugar). */
export function mapStopColors(g: Gradient, f: (color: string) => string): Gradient {
  return { ...g, stops: g.stops.map((s) => ({ color: f(s.color), position: s.position })) };
}

// ---------- Ponteiros (Color,) ----------

const rgbaOf = (color: string): Rgba => parseColor(color) ?? { r: 0, g: 0, b: 0, a: 255 };

/** O canal entre cE e cD no ponto n de m, truncando para o lado de cE (o original trunca: #bf0040, #d2002d). */
const lerpTrunc = (cE: number, cD: number, n: number, m: number): number => cE + Math.trunc(((cD - cE) * n) / m);

/** Cor interpolada em `position` (canal a canal, alfa junto, em RGB comum); fora dos ponteiros, a do mais perto. */
export function stopColorAt(g: Gradient, position: number): string {
  return toColor(rampColor(g.stops, position, false));
}

function rampColor(stops: readonly GradientStop[], i: number, linear: boolean): Rgba {
  let e = -1;
  for (let k = 0; k < stops.length; k++) if (stops[k]!.position <= i) e = k;
  if (e === -1) return rgbaOf(stops[0]!.color);
  if (e === stops.length - 1) return rgbaOf(stops[e]!.color);
  const d = stops[e + 1]!;
  const sE = stops[e]!;
  const cE = rgbaOf(sE.color);
  const cD = rgbaOf(d.color);
  const n = i - sE.position;
  const m = d.position - sE.position;
  const chan = (k: 'r' | 'g' | 'b'): number => (linear ? fromLinear(toLinear(cE[k]) + ((toLinear(cD[k]) - toLinear(cE[k])) * n) / m) : lerpTrunc(cE[k], cD[k], n, m));
  return { r: chan('r'), g: chan('g'), b: chan('b'), a: lerpTrunc(cE.a, cD.a, n, m) };
}

const toLinear = (c: number): number => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const fromLinear = (l: number): number => {
  const v = l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055;
  return Math.max(0, Math.min(255, Math.floor(v * 255 + 1e-6)));
};

/** Índice onde um ponteiro em `position` entra: depois dos que já estão nessa posição. */
const insertIndex = (stops: readonly GradientStop[], position: number): number => {
  let at = 0;
  stops.forEach((s, k) => {
    if (s.position <= position) at = k + 1;
  });
  return at;
};

/** Ponteiro novo em `position` (inteiro 0–255); null com MAX_STOPS. `index` = o ponteiro novo. */
export function addStop(g: Gradient, position: number): { gradient: Gradient; index: number } | null {
  if (g.stops.length >= MAX_STOPS) return null;
  const p = Math.max(0, Math.min(255, Math.floor(position)));
  const color = stopColorAt(g, p);
  const index = insertIndex(g.stops, p);
  const stops = [...g.stops.slice(0, index), { color, position: p }, ...g.stops.slice(index)];
  return { gradient: { ...g, stops }, index };
}

/** Move o ponteiro para `position` (presa em 0–255) e reordena; o movido fica depois dos que já estão na posição. */
export function moveStop(g: Gradient, index: number, position: number): { gradient: Gradient; index: number } {
  const p = Math.max(0, Math.min(255, Math.floor(position)));
  const moved = g.stops[index]!;
  const rest = g.stops.filter((_, k) => k !== index);
  const at = insertIndex(rest, p);
  const stops = [...rest.slice(0, at), { color: moved.color, position: p }, ...rest.slice(at)];
  return { gradient: { ...g, stops }, index: at };
}

/** Tira o ponteiro; null com MIN_STOPS. */
export function removeStop(g: Gradient, index: number): Gradient | null {
  if (g.stops.length <= MIN_STOPS) return null;
  return { ...g, stops: g.stops.filter((_, k) => k !== index) };
}

export function setStopColor(g: Gradient, index: number, color: string): Gradient {
  if (g.stops[index]?.color === color) return g;
  return { ...g, stops: g.stops.map((s, k) => (k === index ? { color, position: s.position } : s)) };
}

// ---------- A barra do Color ----------

export const GRADIENT_BAR_PX = 191;
/** Um clique a menos que isto do x de um ponteiro o seleciona (`max`). */
export const STOP_REACH_PX = 4;
/** Soltar a mais que isto (acima ou abaixo) da faixa dos ponteiros tira o ponteiro. */
export const STOP_REMOVE_PX = 20;

export const barPosition = (x: number, width = GRADIENT_BAR_PX): number => Math.max(0, Math.min(255, Math.floor((x * 255) / width)));
export const stopX = (position: number, width = GRADIENT_BAR_PX): number => (position * width) / 255;

/** O ponteiro sob x (o mais perto a menos de STOP_REACH_PX), ou null. */
export function stopAtBar(g: Gradient, x: number, width = GRADIENT_BAR_PX): number | null {
  let best: number | null = null;
  let bestD = STOP_REACH_PX;
  g.stops.forEach((s, k) => {
    const d = Math.abs(stopX(s.position, width) - x);
    if (d < bestD) {
      bestD = d;
      best = k;
    }
  });
  return best;
}

/**
 * A posição do ponteiro arrastado com o mouse em `x` (px da barra) depois do aperto em `pressX`. O que já estava na barra não vai para
 * debaixo do mouse: anda o mesmo que o mouse a partir do pixel inteiro em que estava desenhado, floor(stopX), e sem o mouse andar fica
 * onde estava (o clique no ponteiro de 93 não o muda). Bate nos 7 arrastes medidos, rápidos e lentos
 * (drag 156, cross 34 e clamp; 5; e sdrag 196), em que a conta
 * do x do solto erra até 3. O acrescentado no aperto (`added`) nasce sob o mouse e o acompanha (e
 *  fdrag 197).
 */
export function draggedStopPosition(position: number, pressX: number, x: number, added: boolean, width = GRADIENT_BAR_PX): number {
  if (added) return barPosition(x, width);
  if (x === pressX) return position;
  return barPosition(Math.floor(stopX(position, width)) + x - pressX, width);
}

/** Soltar o ponteiro `index` arrastado até `position` (draggedStopPosition): `away` = distância vertical (px) à faixa. Longe e com mais de MIN_STOPS: tirado. */
export function releaseStop(g: Gradient, index: number, position: number, away: number): { gradient: Gradient; index: number } {
  if (away > STOP_REMOVE_PX && g.stops.length > MIN_STOPS) {
    const next = removeStop(g, index);
    if (next) return { gradient: next, index: Math.max(0, index - 1) };
  }
  return moveStop(g, index, position);
}

// ---------- Desenho ----------

const rampCache = new WeakMap<Gradient, readonly Rgba[]>();

/** 256 cores RGBA da rampa; com Linear RGB, R, G e B são misturados em luz linear (alfa como sem). */
export function gradientRamp(g: Gradient): readonly Rgba[] {
  let ramp = rampCache.get(g);
  if (!ramp) {
    ramp = Array.from({ length: 256 }, (_, i) => rampColor(g.stops, i, g.linearRGB));
    rampCache.set(g, ramp);
  }
  return ramp;
}

/**
 * Como o original (a 100% e a 200%): em Repeat e Reflect o desenho inteiro (centro, eixo e raio) fica um pouco mais perto
 * da origem do palco do que a matriz diz, como se a matriz fosse multiplicada por ~0,998. Uma emenda a 400 px da origem sai ~1 px
 * antes e o centro de um radial em y = 330 sobe ~1 px. O Extend não tem o desvio (oval com ty = 330 sem desvio). O fator vem de
 * varredura: 0,9961 (255/256) deixa 2 px fora a 100%, de 0,9973 a 0,9980 zera, abaixo de 0,9950 erra milhares. Causa não isolada.
 */
export const REPEAT_SCALE = 0.9979;

export function overflowScale(g: Gradient): number {
  return g.overflow === 'extend' ? 1 : REPEAT_SCALE;
}

/** Eixo x da matriz no palco: pontos com s = 0 e s = 1 no linear; null se o eixo é nulo. */
export function linearAxis(g: Gradient): { p0: Point; p1: Point } | null {
  const k = overflowScale(g);
  const at = (x: number): Point => {
    const p = applyMatrix(g.matrix, [x, 0]);
    return [p[0] * k, p[1] * k];
  };
  const p0 = at(-GRADIENT_HALF_PX);
  const end = at(GRADIENT_HALF_PX);
  const u: Point = [end[0] - p0[0], end[1] - p0[1]];
  if (Math.hypot(u[0], u[1]) < 1e-9) return null;
  // Com inclinação (matriz que não é semelhança) as linhas de mesmo s seguem o eixo y da matriz, não a perpendicular ao eixo x: o gradiente do
  // canvas só tem linhas perpendiculares ao segmento, então o segmento é a projeção do eixo x na perpendicular a esse eixo y (st-grad-lin-lin3).
  const v: Point = [g.matrix.c * k, g.matrix.d * k];
  const vLen = Math.hypot(v[0], v[1]);
  if (vLen < 1e-9) return { p0, p1: end };
  let n: Point = [v[1] / vLen, -v[0] / vLen];
  let along = u[0] * n[0] + u[1] * n[1];
  if (along < 0) [n, along] = [[-n[0], -n[1]], -along];
  if (along < 1e-9) return { p0, p1: end };
  return { p0, p1: [p0[0] + n[0] * along, p0[1] + n[1] * along] };
}

/** Centro e raio (s = 1) do radial quando a matriz é uma semelhança (a = d, b = −c); null numa elipse ou inclinação. */
export function radialCircle(g: Gradient): { center: Point; radius: number } | null {
  const m = g.matrix;
  if (Math.abs(m.a - m.d) > 1e-4 || Math.abs(m.b + m.c) > 1e-4) return null;
  const k = overflowScale(g);
  const radius = GRADIENT_HALF_PX * Math.hypot(m.a, m.b) * k;
  return radius < 1e-9 ? null : { center: [m.tx * k, m.ty * k], radius };
}

/** s do ponto do palco antes do Overflow. Matriz singular: linear pela projeção no eixo x; radial = 1. */
export function gradientRatio(g: Gradient, p: Point): number {
  const inv = invert(g.matrix);
  if (!inv) {
    if (g.kind === 'radial') return 1;
    const axis = linearAxis(g);
    if (!axis) return 0;
    const dx = axis.p1[0] - axis.p0[0];
    const dy = axis.p1[1] - axis.p0[1];
    return ((p[0] - axis.p0[0]) * dx + (p[1] - axis.p0[1]) * dy) / (dx * dx + dy * dy);
  }
  const k = overflowScale(g);
  const q = applyMatrix(inv, [p[0] / k, p[1] / k]);
  if (g.kind === 'linear') return (q[0] + GRADIENT_HALF_PX) / GRADIENT_SIZE_PX;
  const f = g.focalPoint ?? 0;
  if (f === 0) return Math.hypot(q[0], q[1]) / GRADIENT_HALF_PX;
  // Com foco, s é a razão do círculo que passa pelo ponto: o de razão s tem centro F + s(C − F) e raio s (cone do foco).
  const qx = q[0] / GRADIENT_HALF_PX - f / FOCAL_POINT_MAX;
  const qy = q[1] / GRADIENT_HALF_PX;
  const len = Math.hypot(qx, qy);
  if (len < 1e-12) return 0;
  const fx = f / FOCAL_POINT_MAX;
  const dot = -(fx * (qx / len));
  const lambda = dot + Math.sqrt(dot * dot - fx * fx + 1);
  // Com foco em ±255 o semiplano de trás tem lambda 0 (razão infinita): limita a um valor finito para Repeat/Reflect e o canvas.
  return Math.min(MAX_FOCAL_RATIO, len / Math.max(lambda, 1e-9));
}

/** Teto da razão do radial com foco (o lado de trás do foco no limite não tem círculo; o teto mantém tudo finito). */
const MAX_FOCAL_RATIO = 256;

/** Extend: preso em 0–1; Repeat: parte fracionária; Reflect: k = floor(s), par → s − k, ímpar → 1 − (s − k). */
export function overflowRatio(overflow: GradientOverflow, s: number): number {
  if (overflow === 'extend') return Math.max(0, Math.min(1, s));
  const k = Math.floor(s);
  const f = s - k;
  if (overflow === 'repeat') return f;
  return k % 2 === 0 ? f : 1 - f;
}

const rampIndex = (g: Gradient, s: number): number => Math.min(255, Math.floor(overflowRatio(g.overflow, s) * 256));

export function gradientColorAt(g: Gradient, p: Point): Rgba {
  return gradientRamp(g)[rampIndex(g, gradientRatio(g, p))]!;
}

/** A cor da amostra no ponto (u, v) ∈ [0,1]²: linear na horizontal, radial com centro no meio e raio meia largura. */
export function chipColorAt(g: Gradient, u: number, v: number): Rgba {
  const s = g.kind === 'linear' ? u : Math.hypot(u - 0.5, v - 0.5) / 0.5;
  return gradientRamp(g)[rampIndex(g, s)]!;
}

/** O intervalo de s que a caixa (px) cobre; Extend devolve 0–1 (o canvas já estende as pontas). */
export function gradientSpan(g: Gradient, box: Box): { from: number; to: number } {
  if (g.overflow === 'extend') return { from: 0, to: 1 };
  const corners: Point[] = [[box.minX, box.minY], [box.maxX, box.minY], [box.minX, box.maxY], [box.maxX, box.maxY]];
  const s = corners.map((c) => gradientRatio(g, c));
  if (g.kind === 'radial') return { from: 0, to: Math.max(1, ...s) };
  return { from: Math.min(0, ...s), to: Math.max(1, ...s) };
}

/**
 * Paradas de um CanvasGradient que cobre [from, to] em s (offset 0–1 nesse intervalo): cada célula da rampa (1/256) vira um
 * trecho de cor constante, com corte seco nas emendas; acima de 16 períodos, células mais largas.
 */
export function gradientCanvasStops(g: Gradient, from: number, to: number): { offset: number; color: string }[] {
  const ramp = gradientRamp(g);
  const span = to - from || 1;
  const periods = Math.max(1, Math.ceil(to) - Math.floor(from));
  const cells = periods > 16 ? 32 : 256;
  const out: { offset: number; color: string }[] = [];
  const css = (c: Rgba): string => `rgba(${c.r},${c.g},${c.b},${c.a / 255})`;
  const push = (s: number, c: Rgba): void => {
    out.push({ offset: Math.max(0, Math.min(1, (s - from) / span)), color: css(c) });
  };
  const first = g.overflow === 'extend' ? 0 : Math.floor(from);
  const last = g.overflow === 'extend' ? 1 : Math.max(Math.ceil(to), first + 1);
  for (let k = first; k < last; k++) {
    // Reflect: períodos ímpares percorrem a rampa ao contrário.
    const flip = g.overflow === 'reflect' && k % 2 !== 0;
    for (let j = 0; j < cells; j++) {
      const lo = k + j / cells;
      const hi = k + (j + 1) / cells;
      if (hi < from || lo > to) continue;
      const idx = Math.min(255, Math.floor(((flip ? cells - 1 - j : j) * 256) / cells));
      const color = ramp[idx]!;
      push(lo, color);
      push(hi, color);
    }
  }
  return out;
}

// ---------- Matrizes ----------

/** A caixa (px) vira o quadrado: a = W/1638,4, d = H/1638,4; tamanho ao twip inteiro, centro em halfDownTwips. */
export function boxMatrix(box: Box): Matrix {
  const w = Math.round((box.maxX - box.minX) * 20);
  const h = Math.round((box.maxY - box.minY) * 20);
  const cx = halfDownTwips((box.minX + box.maxX) * 10) / 20;
  const cy = halfDownTwips((box.minY + box.maxY) * 10) / 20;
  return gridMatrix({ a: w / 32768, b: 0, c: 0, d: h / 32768, tx: cx, ty: cy });
}

/** Círculo de raio `radius` em `center`: a = d = 2r/1638,4 (2r em twips inteiros), centro em halfDownTwips. */
export function circleMatrix(center: Point, radius: number): Matrix {
  const s = Math.round(radius * 2 * 20) / 32768;
  return gridMatrix({ a: s, b: 0, c: 0, d: s, tx: halfDownTwips(center[0] * 20) / 20, ty: halfDownTwips(center[1] * 20) / 20 });
}

/** A matriz composta com `m` (m depois da do gradiente), na grade do original. */
export function transformGradient(g: Gradient, m: Matrix): Gradient {
  return withMatrix(g, compose(m, g.matrix));
}

export function translateGradient(g: Gradient, dx: number, dy: number): Gradient {
  return withMatrix(g, { ...g.matrix, tx: g.matrix.tx + dx, ty: g.matrix.ty + dy });
}
