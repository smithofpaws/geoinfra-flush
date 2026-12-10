// Pencil: o caminho do mouse vira arestas. Três modos (Pencil Mode): Straighten (reconhece formas e retas), Smooth (curvas lisas,
// com o Smoothing do Properties) e Ink (quase como o desenhado). A regra do original vem e
//; distâncias são de pixels de tela (o desenho recebe × `pixel`).

import { cubicToSegments, type Cubic } from './cubic';
import { simplifyPath, resample, curvesThrough, type PencilMode } from './freehand';
import { fitQuadratics } from './curvefit';
import { curveSeg, lineSeg, quantize, samePoint, type Point, type Segment } from './geometry';
import { fitDrawnPaints } from './gradientPlace';
import { splitSelfCrossings } from './planar';
import { snapPointWith, snapToGrid, snapToTargets, type GridSnap, type GuideSnap, type SnapTargets } from './snap';
import type { DrawingLists } from './preferences';
import { joinCollinear, ovalShape, type CubicRun, type Edge, type Rect, type Shape, type Stroke } from './shape';

export type { PencilMode };

/** As opções do Pencil (área Options e Properties): preferência do programa, fora do documento e do Desfazer. */
export interface PencilOptions {
  mode: PencilMode;
  /** Smoothing do Properties, inteiro de 0 a 100 (só vale no Smooth). */
  smoothing: number;
}

/** O estado do original: Straighten, Smoothing 50. */
export const DEFAULT_PENCIL_OPTIONS: PencilOptions = { mode: 'straighten', smoothing: 50 };

/** O número do Smoothing só fica habilitado (e só tem efeito) no Smooth. */
export function pencilSmoothingEnabled(mode: PencilMode): boolean {
  return mode === 'smooth';
}

// ---------- Preferences > Drawing ----------

/** As três listas de Edit > Preferences > Drawing que mudam o Straighten. `Preferences.drawing` serve direto (tipo estrutural). */
export type PencilPrefs = Pick<DrawingLists, 'smoothCurves' | 'recognizeLines' | 'recognizeShapes'>;
export const NORMAL_PENCIL_PREFS: PencilPrefs = { smoothCurves: 'normal', recognizeLines: 'normal', recognizeShapes: 'normal' };

/** Os limiares do Straighten que as listas mudam; Normal = as constantes de hoje. */
export interface StraightenTuning {
  /** Recognize lines Off → false: nenhum trecho vira reta (cada trecho entre cantos vira quadráticas por fitQuadratics); só as formas reconhecidas têm retas. */
  readonly lines: boolean;
  /**
   * Recognize lines: multiplica os dois limites do trecho SEM cantos (o CURVE_TURN da decisão "curva" e o PENCIL_LINE_PX do desvio da corda em
   * `smooth` de splitPieces). Não multiplica `axisLine`, `nearAxis`, ONE_CORNER_LINE_PX nem o fechamento no começo (o zigue-zague não muda). Normal 1.
   */
  readonly lineScale: number;
  /** Recognize shapes Off → false: `recognizeShape` devolve null sempre. */
  readonly shapes: boolean;
  /** Recognize shapes: inclinação máxima do lado do retângulo, em graus (RECT_TILT). Normal 12,5. */
  readonly rectTilt: number;
  /** Recognize shapes: falha máxima entre as pontas, em fração do comprimento, para a forma contar como fechada (CLOSE_GAP). Normal 0,1. */
  readonly closeGap: number;
  /**
   * Recognize shapes: o retângulo girado leva mais pontos de um lado para a zona do canto vizinho; `rectSlack` (fração da caixa que conta como "perto de um
   * lado", RECT_SLACK, Normal 0,2) e `sideCover` (fração da caixa que os pontos de um lado têm de cobrir, Normal 0,4) acompanham a inclinação aceita.
   */
  readonly rectSlack: number;
  readonly sideCover: number;
  /** Recognize shapes: um caminho que dá a volta (giro de 330° ou mais) conta como fechado mesmo com a falha maior que `closeGap` (Normal sim; Strict não). */
  readonly closeByTurn: boolean;
  /** Recognize shapes Strict: um caminho com cantos de retângulo não é oval (fica o quadrilátero desenhado). Normal não olha os cantos. */
  readonly ovalRefusesCorners: boolean;
  /** Recognize shapes: desvio radial médio e máximo do oval (OVAL_MEAN, OVAL_MAX). Normal 0,18 e 0,45. */
  readonly ovalMean: number;
  readonly ovalMax: number;
  /** Smooth curves: tolerância (px de tela) do fitQuadratics dos trechos curvos (CURVE_TOLERANCE_PX). Normal 2. */
  readonly curveTolerance: number;
}

/**
 * A tabela por valor (cada lista mexe só nos seus campos). Smooth curves: 0,6 / 1,1 / 2 / 3,5 px; Recognize lines: escala 0,5 / 1 / 2 (Off sem
 * retas); Recognize shapes: Strict recusa o lado girado 9° ou mais e a falha de 2,7%, Tolerant aceita o 140×80 girado 15°.
 */
export function straightenTuning(prefs: PencilPrefs): StraightenTuning {
  const lineScale = { off: 1, strict: 0.75, normal: 1, tolerant: 3 }[prefs.recognizeLines];
  const shapes = {
    off: { rectTilt: 12.5, closeGap: 0.1, rectSlack: RECT_SLACK, sideCover: RECT_COVER, closeByTurn: true, ovalRefusesCorners: false },
    strict: { rectTilt: 7.5, closeGap: 0.02, rectSlack: RECT_SLACK, sideCover: RECT_COVER, closeByTurn: false, ovalRefusesCorners: true },
    normal: { rectTilt: 12.5, closeGap: 0.1, rectSlack: RECT_SLACK, sideCover: RECT_COVER, closeByTurn: true, ovalRefusesCorners: false },
    tolerant: { rectTilt: 20, closeGap: 0.1, rectSlack: 0.3, sideCover: 0.3, closeByTurn: true, ovalRefusesCorners: false },
  }[prefs.recognizeShapes];
  return {
    lines: prefs.recognizeLines !== 'off',
    lineScale,
    shapes: prefs.recognizeShapes !== 'off',
    ...shapes,
    ovalMean: OVAL_MEAN,
    ovalMax: OVAL_MAX,
    curveTolerance: { off: 0.6, rough: 1.1, normal: CURVE_TOLERANCE_PX, smooth: 3.5 }[prefs.smoothCurves],
  };
}

// ---------- Distâncias de tela ----------

/** Fechar no começo e levar a ponta de um trecho ao eixo: menos que isso (estrito; 5 px vai, 6 não) —. */
export const PENCIL_CONNECT_PX = 6;
/**
 * Um trecho vira reta quando todos os pontos ficam a até isso da reta: 5 px vira e 6 não, e o fundo da elipse, a 5,8 px
 * da corda, ficou reta no original; o limite de 5,5 não bastava.
 */
export const PENCIL_LINE_PX = 5.9;
/** Smooth mais curto que isso (comprimento do traço) não deixa nada: 2 px some, 5 px fica —. */
export const SMOOTH_MIN_PX = 3;

type Pt = readonly [number, number];

const sub = (p: Pt, q: Pt): Pt => [p[0] - q[0], p[1] - q[1]];
const dist = (p: Pt, q: Pt) => Math.hypot(p[0] - q[0], p[1] - q[1]);
const pathLength = (points: readonly Pt[]) => points.slice(1).reduce((sum, p, i) => sum + dist(p, points[i]!), 0);
const TAU = Math.PI * 2;
/** Diferença de ângulos levada para (-π, π]. */
const wrap = (a: number) => a - TAU * Math.round(a / TAU);
const deg = (r: number) => (r * 180) / Math.PI;

/** Distância de p à reta (infinita) por a e b; sem corda, até a. */
function lineDistance(a: Pt, b: Pt, p: Pt): number {
  const len = dist(a, b);
  if (len < 1e-9) return dist(a, p);
  return Math.abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])) / len;
}

/** Os pontos sem repetição seguida, em pixels de tela (o desenho dividido por `pixel`). */
function toScreen(points: readonly Point[], pixel: number): Pt[] {
  const out: Pt[] = [];
  for (const p of points) {
    const s: Pt = [p[0] / pixel, p[1] / pixel];
    if (!out.length || dist(out.at(-1)!, s) > 1e-9) out.push(s);
  }
  return out;
}

/**
 * Se o traço é longo (mais de 3 × PENCIL_CONNECT_PX) e a ponta final fica a menos de PENCIL_CONNECT_PX do começo, a ponta
 * final passa a ser o começo (os triângulos que fecham a 2 ou 3 px). Trabalha numa cópia.
 */
function closeAtStart(points: readonly Point[], pixel: number): Point[] {
  const q = toScreen(points, pixel);
  if (q.length < 3 || pathLength(q) <= 3 * PENCIL_CONNECT_PX) return points.map((p): Point => [p[0], p[1]]);
  const gap = dist(q[0]!, q.at(-1)!);
  if (gap >= PENCIL_CONNECT_PX - 1e-6) return points.map((p): Point => [p[0], p[1]]);
  const out = points.map((p): Point => [p[0], p[1]]);
  out[out.length - 1] = points[0]!;
  return out;
}

// ---------- Formas ----------

/**
 * Forma que o Straighten reconhece. `rect` é sempre a caixa da elipse inteira (ou do retângulo); no arco, `from` é o
 * índice do primeiro dos 8 trechos de `ovalShape(rect)` (0 = da ponta direita, sentido horário na tela) e `count` quantos
 * seguem (4 = meia oval, 2 = quarto).
 */
export type RecognizedShape =
  | { kind: 'rectangle'; rect: Rect }
  | { kind: 'oval'; rect: Rect }
  | { kind: 'arc'; rect: Rect; from: number; count: 2 | 4 };

/** Medidas do caminho para o reconhecimento (pixels de tela, ângulos em graus). */
interface PathStats {
  length: number;
  /** Distância entre as pontas. */
  gap: number;
  /** Giro total com sinal (positivo = sentido horário na tela); num caminho quase fechado entra também o giro da emenda. */
  turn: number;
  /** O maior giro contra o sentido do giro total (o rumo de um arco não volta; o de um laço com tremor, pouco). */
  drawdown: number;
}

/** As amostras do caminho a cada `step` px de arco (as pontas entram). */
function dense(q: readonly Pt[], step: number): Pt[] {
  return resample(q as Point[], step) as Pt[];
}


/** Giro total e recuo do rumo, por rumos de corda de ~18 px (o tremor de 1 ou 2 px não conta). */
function pathStats(q: readonly Pt[], closeGap: number): PathStats {
  const length = pathLength(q);
  const gap = dist(q[0]!, q.at(-1)!);
  const d = dense(q, 3);
  const k = 3;
  const h = d.map((_, i) => {
    const a = d[Math.max(0, i - k)]!;
    const b = d[Math.min(d.length - 1, i + k)]!;
    return Math.atan2(b[1] - a[1], b[0] - a[0]);
  });
  const series = [0];
  for (let i = 1; i < h.length; i++) series.push(series.at(-1)! + wrap(h[i]! - h[i - 1]!));
  let turn = series.at(-1)!;
  if (gap <= closeGap * length) turn += wrap(h[0]! - h.at(-1)!);
  const sign = turn < 0 ? -1 : 1;
  let extreme = 0;
  let drawdown = 0;
  for (const s of series) {
    extreme = sign > 0 ? Math.max(extreme, s) : Math.min(extreme, s);
    drawdown = Math.max(drawdown, Math.abs(extreme - s));
  }
  return { length, gap, turn: deg(turn), drawdown: deg(drawdown) };
}

/** Caixa (mínimo e máximo de x e y) dos pontos. */
function boxOf(q: readonly Pt[]): Rect {
  return {
    left: Math.min(...q.map((p) => p[0])),
    top: Math.min(...q.map((p) => p[1])),
    right: Math.max(...q.map((p) => p[0])),
    bottom: Math.max(...q.map((p) => p[1])),
  };
}

/** Quanto um lado do retângulo pode girar em relação ao eixo (10° girado ainda é retângulo, 15° é oval): 12,5° em Normal, em `StraightenTuning.rectTilt`. */
/** Abaixo disso o lado é tratado como no eixo. */
const RECT_FLAT = (2.5 * Math.PI) / 180;
/** Folga dos pontos de um lado em relação à caixa, em fração do tamanho da caixa; perto de dois lados é a zona de um canto (Normal). */
const RECT_SLACK = 0.2;
/** Fração da caixa que os pontos de um lado têm de cobrir (Normal). */
const RECT_COVER = 0.4;
/** Inclinação mínima dos quatro lados na passada larga do Tolerant (5°): abaixo disso o desenho é eixo-alinhado e a passada de sempre decide. */
const LOOSE_MIN_TILT = (5 * Math.PI) / 180;

/**
 * O valor do lado (a coordenada da reta que atravessa a caixa): reta de mínimos quadrados dos pontos do lado, no meio da caixa,
 * mais o centro da faixa do tremor (o meio entre o menor e o maior desvio; com poucos pontos, a mediana). Um lado de tremor
 * simétrico fica no meio dele e um lado inclinado, no meio da inclinação.
 */
function sideValue(points: readonly Pt[], along: 0 | 1, lo: number, hi: number, maxTilt: number, cover: number, minTilt = 0): number | null {
  const across: 0 | 1 = along === 0 ? 1 : 0;
  const xs = points.map((p) => p[along]);
  const ys = points.map((p) => p[across]);
  const n = points.length;
  if (n < 3) return null;
  // O trecho de cada lado tem de cobrir boa parte da caixa.
  if (Math.max(...xs) - Math.min(...xs) < cover * (hi - lo)) return null;
  const mx = xs.reduce((s, v) => s + v, 0) / n;
  const my = ys.reduce((s, v) => s + v, 0) / n;
  let cov = 0;
  let varx = 0;
  for (let i = 0; i < n; i++) {
    cov += (xs[i]! - mx) * (ys[i]! - my);
    varx += (xs[i]! - mx) ** 2;
  }
  const fitted = varx === 0 ? Infinity : cov / varx;
  // O lado fica perto do eixo, e é reto (um arco de círculo não é).
  if (Math.abs(Math.atan(fitted)) > maxTilt || Math.abs(Math.atan(fitted)) < minTilt) return null;
  // Até ~2,5° é tremor, não inclinação: o lado é horizontal (ou vertical) e o centro da faixa vale em qualquer ponto dele.
  const slope = Math.abs(Math.atan(fitted)) <= RECT_FLAT ? 0 : fitted;
  const residual = ys.map((y, i) => y - (my + slope * (xs[i]! - mx)));
  if (Math.max(...residual.map(Math.abs)) > 6) return null;
  const sorted = [...residual].sort((a, b) => a - b);
  const band = n >= 10 ? (sorted[0]! + sorted[n - 1]!) / 2 : sorted[Math.floor(n / 2)]!;
  return my + slope * ((lo + hi) / 2 - mx) + band;
}

/**
 * Os quatro lados do retângulo que o caminho desenha, ou null. Cada ponto fora das zonas dos cantos fica no lado da caixa
 * mais perto dele (folga `rectSlack` do tamanho da caixa) e os pontos de cada lado têm de formar uma reta quase no eixo.
 */
function rectangleSides(q: readonly Pt[], tuning: StraightenTuning, loose: boolean): Rect | null {
  const box = boxOf(q);
  const [w, h] = [box.right - box.left, box.bottom - box.top];
  // Folga e cobertura largas (Tolerant) só valem para o retângulo de fato girado: os quatro lados inclinados; a elipse tem lados horizontais e verticais.
  const [slack, cover, minTilt] = loose ? [tuning.rectSlack, tuning.sideCover, LOOSE_MIN_TILT] : [RECT_SLACK, RECT_COVER, 0];
  if (w < 8 || h < 8) return null;
  const groups: Record<'top' | 'bottom' | 'left' | 'right', Pt[]> = { top: [], bottom: [], left: [], right: [] };
  for (const p of q) {
    const horizontal: ('top' | 'bottom')[] = [];
    const vertical: ('left' | 'right')[] = [];
    if (p[1] - box.top <= slack * h) horizontal.push('top');
    if (box.bottom - p[1] <= slack * h) horizontal.push('bottom');
    if (p[0] - box.left <= slack * w) vertical.push('left');
    if (box.right - p[0] <= slack * w) vertical.push('right');
    // Perto de um lado horizontal e de um vertical é a zona de um canto: não conta para nenhum.
    if (horizontal.length && vertical.length) continue;
    const near = [...horizontal, ...vertical];
    if (near.length === 1) groups[near[0]!].push(p);
  }
  const tilt = (tuning.rectTilt * Math.PI) / 180;
  const top = sideValue(groups.top, 0, box.left, box.right, tilt, cover, minTilt);
  const bottom = sideValue(groups.bottom, 0, box.left, box.right, tilt, cover, minTilt);
  const left = sideValue(groups.left, 1, box.top, box.bottom, tilt, cover, minTilt);
  const right = sideValue(groups.right, 1, box.top, box.bottom, tilt, cover, minTilt);
  if (top === null || bottom === null || left === null || right === null) return null;
  return { left, right, top, bottom };
}

/** Quantos cantos fortes (giro de 70° ou mais num trecho de ~8 px de cada lado, fora das pontas do caminho) o caminho tem; o círculo e a elipse quase não têm. */
function cornerCount(q: readonly Pt[]): number {
  const d = dense(q, 2);
  const k = 4;
  const turns = d.map((p, i) => {
    if (i < k || i >= d.length - k) return 0;
    const [a, b] = [sub(p, d[i - k]!), sub(d[i + k]!, p)];
    return Math.abs(Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]));
  });
  let corners = 0;
  turns.forEach((t, i) => {
    if (t < (70 * Math.PI) / 180) return;
    // O máximo da vizinhança conta uma vez só (o canto aparece em vários pontos seguidos).
    for (let j = Math.max(0, i - 2 * k); j <= Math.min(turns.length - 1, i + 2 * k); j++) if (turns[j]! > t || (turns[j]! === t && j < i)) return;
    corners++;
  });
  return corners;
}

/** Desvio radial em relação à elipse inscrita na caixa: média e máximo de |r − 1| (r = distância normalizada ao centro). */
function radialDeviation(q: readonly Pt[], box: Rect): { mean: number; max: number } {
  const [cx, cy] = [(box.left + box.right) / 2, (box.top + box.bottom) / 2];
  const [a, b] = [(box.right - box.left) / 2, (box.bottom - box.top) / 2];
  const d = dense(q, 2);
  let sum = 0;
  let max = 0;
  for (const p of d) {
    const r = Math.hypot((p[0] - cx) / a, (p[1] - cy) / b);
    sum += Math.abs(r - 1);
    max = Math.max(max, Math.abs(r - 1));
  }
  return { mean: sum / d.length, max };
}

/** Oval: o desvio radial médio e máximo até aqui separa o círculo e a elipse (até 0,14 / 0,32 com tremor e o retângulo girado 15°) do triângulo (0,25 / 0,56). */
const OVAL_MEAN = 0.18;
const OVAL_MAX = 0.45;
/** O mesmo para o arco, medido na elipse inteira: o das duas ondas é 0,03 / 0,09. */
const ARC_MEAN = 0.12;
const ARC_MAX = 0.3;

/**
 * O arco de meia-volta ou de quarto de volta que o caminho aberto desenha: a caixa da elipse inteira e os trechos de
 * `ovalShape` que ele ocupa. Meia-volta: a corda fica perto de um eixo, o centro é o meio dela. Quarto: o centro é o canto
 * da caixa mais longe da barriga.
 */
function recognizeArc(q: readonly Pt[], stats: PathStats): RecognizedShape | null {
  const box = boxOf(q);
  const [first, last] = [q[0]!, q.at(-1)!];
  // A barriga é o ponto mais longe da corda.
  let belly = q[0]!;
  let far = -1;
  for (const p of q) {
    const d = lineDistance(first, last, p);
    if (d > far) [far, belly] = [d, p];
  }
  const turn = Math.abs(stats.turn);
  if (turn >= 140 && turn <= 215) {
    const [dx, dy] = [last[0] - first[0], last[1] - first[1]];
    const tilt = Math.atan2(Math.min(Math.abs(dx), Math.abs(dy)), Math.max(Math.abs(dx), Math.abs(dy)));
    if (tilt > (15 * Math.PI) / 180) return null;
    const mid: Pt = [(first[0] + last[0]) / 2, (first[1] + last[1]) / 2];
    if (Math.abs(dx) >= Math.abs(dy)) {
      // Corda horizontal: a barriga é para cima ou para baixo; a oval inteira é simétrica em torno da corda.
      const up = belly[1] < mid[1];
      const ry = up ? mid[1] - box.top : box.bottom - mid[1];
      const rect = { left: box.left, right: box.right, top: mid[1] - ry, bottom: mid[1] + ry };
      return { kind: 'arc', rect, from: up ? 4 : 0, count: 4 };
    }
    const left = belly[0] < mid[0];
    const rx = left ? mid[0] - box.left : box.right - mid[0];
    const rect = { left: mid[0] - rx, right: mid[0] + rx, top: box.top, bottom: box.bottom };
    return { kind: 'arc', rect, from: left ? 2 : 6, count: 4 };
  }
  if (turn >= 65 && turn <= 115) {
    // As pontas do arco ficam nas pontas do traço (no original, a de cima #2 fica 1 px abaixo da caixa): o centro é o canto do
    // retângulo das duas pontas mais longe da barriga, e a oval inteira tem o dobro desse retângulo em cada eixo.
    const [rx, ry] = [Math.abs(last[0] - first[0]), Math.abs(last[1] - first[1])];
    const [minX, minY] = [Math.min(first[0], last[0]), Math.min(first[1], last[1])];
    const [maxX, maxY] = [minX + rx, minY + ry];
    const centre: Pt = [belly[0] - minX > maxX - belly[0] ? minX : maxX, belly[1] - minY > maxY - belly[1] ? minY : maxY];
    const rect = { left: centre[0] - rx, right: centre[0] + rx, top: centre[1] - ry, bottom: centre[1] + ry };
    // Quadrante do arco (o oposto ao centro): centro embaixo à esquerda → quarto de cima à direita.
    const below = centre[1] === maxY;
    const leftSide = centre[0] === minX;
    const from = below ? (leftSide ? 6 : 4) : leftSide ? 0 : 2;
    return { kind: 'arc', rect, from, count: 2 };
  }
  return null;
}

export function recognizeShape(points: readonly Point[], pixel: number, tuning: StraightenTuning = straightenTuning(NORMAL_PENCIL_PREFS)): RecognizedShape | null {
  if (!tuning.shapes) return null;
  const q = toScreen(points, pixel);
  if (q.length < 4) return null;
  const stats = pathStats(q, tuning.closeGap);
  if (stats.length < 40) return null;
  const scale = (r: Rect): Rect => ({ left: r.left * pixel, top: r.top * pixel, right: r.right * pixel, bottom: r.bottom * pixel });
  const closed = stats.gap <= tuning.closeGap * stats.length || (tuning.closeByTurn && Math.abs(stats.turn) >= 330);
  if (closed) {
    // Dá a volta toda (360°, ou 400° passando do começo), num sentido só.
    if (Math.abs(stats.turn) < 300) return null;
    const rect = rectangleSides(q, tuning, false) ?? (tuning.rectSlack > RECT_SLACK ? rectangleSides(q, tuning, true) : null);
    if (rect) return { kind: 'rectangle', rect: scale(rect) };
    // Recognize shapes Strict: o retângulo girado que deixou de ser retângulo é um quadrilátero, não um oval (o canto onde o traço começa e termina não entra na conta: três de dentro).
    if (tuning.ovalRefusesCorners && cornerCount(q) >= 3) return null;
    const box = boxOf(q);
    const dev = radialDeviation(q, box);
    if (dev.mean <= tuning.ovalMean && dev.max <= tuning.ovalMax) return { kind: 'oval', rect: scale(box) };
    return null;
  }
  if (stats.drawdown > 25) return null;
  const arc = recognizeArc(q, stats);
  // O arco tem de estar na elipse inteira que ele diz ser: duas retas com um canto (um V) também giram 65°, mas não ficam nela.
  if (!arc || arc.rect.right - arc.rect.left < 10 || arc.rect.bottom - arc.rect.top < 10) return null;
  const dev = radialDeviation(q, arc.rect);
  if (dev.mean > ARC_MEAN || dev.max > ARC_MAX) return null;
  return { ...arc, rect: scale(arc.rect) };
}

/** As arestas da forma reconhecida: 4 retas em twips; oval e arco = as quadráticas de `ovalShape(rect)` (mesmo arredondamento). */
export function recognizedSegments(shape: RecognizedShape): Segment[] {
  if (shape.kind === 'rectangle') {
    const r = shape.rect;
    const corners = ([[r.left, r.top], [r.right, r.top], [r.right, r.bottom], [r.left, r.bottom]] as Point[]).map(quantize);
    return corners.map((p, i) => lineSeg(p, corners[(i + 1) % 4]!));
  }
  const segs = ovalShape(shape.rect, null, null).edges.map((e) => e.seg);
  if (shape.kind === 'oval') return segs;
  return Array.from({ length: shape.count }, (_, k) => segs[(shape.from + k) % 8]!);
}

// ---------- Straighten: retas e curvas ----------

/**
 * Giro (entre o segmento que chega e o que sai) a partir do qual um ponto é canto: 30°. Os cenários pcl-* separam: nos pontos de
 * 31° a 37° o original tem vértice (a reta tremida a 45°, o topo da senoide) e nos de 26° a 28° não.
 */
const CORNER_TURN = (30 * Math.PI) / 180;
/** Desvio até o qual dois segmentos (um canto) perto do eixo viram uma reta só. */
const ONE_CORNER_LINE_PX = 2.5;
/** Giro total, no mesmo sentido, a partir do qual um trecho sem cantos é curva e não reta (a S de dois arcos e o arco). */
const CURVE_TURN = (28 * Math.PI) / 180;
/** Giro por ponto (no sentido da curva) que conta como "a curva está virando aqui": 8°. */
const CURVE_BEND = (8 * Math.PI) / 180;
/** Tolerância (px) do ajuste de quadráticas dos trechos curvos. */
const CURVE_TOLERANCE_PX = 2;
/** Pontos mais perto que isso do anterior saem (um mouse lento manda um ponto por pixel; o original trabalha com ~4 px entre pontos). */
const MIN_STEP_PX = 3.5;
/** Giro (rad) a partir do qual um ponto pode ser a ponta de um canto que o corte de `thin` não deve perder. */
const TIP_TURN = (20 * Math.PI) / 180;

/** Giro com sinal (rad; positivo = sentido horário na tela) no ponto i entre o segmento que chega e o que sai. */
function signedTurnAt(q: readonly Pt[], i: number): number {
  const u = sub(q[i]!, q[i - 1]!);
  const w = sub(q[i + 1]!, q[i]!);
  return Math.atan2(u[0] * w[1] - u[1] * w[0], u[0] * w[0] + u[1] * w[1]);
}

/** O eixo em que a ponta `b` fica a menos de PENCIL_CONNECT_PX da reta horizontal ou vertical que passa por `a` (a mais perto); null se nenhum. */
function nearAxis(a: Pt, b: Pt): 'h' | 'v' | null {
  const [dx, dy] = [Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])];
  const lim = PENCIL_CONNECT_PX - 1e-6;
  if (dy < lim && dy <= dx) return 'h';
  if (dx < lim && dx < dy) return 'v';
  return null;
}

/** Um trecho do traço entre os pontos `from` e `to`: reta ou curva. */
interface Piece {
  from: number;
  to: number;
  kind: 'line' | 'curve';
}

/**
 * Giro (rad, módulo) de cada ponto medido com os vizinhos a pelo menos MIN_STEP_PX dele para cada lado (o do segmento que chega e do que sai
 * quando os pontos já ficam a ~4 px, como os do original); um ponto sem vizinho tão longe de um lado (as pontas) tem giro 0.
 */
function windowTurns(q: readonly Pt[]): number[] {
  return q.map((p, i) => {
    let a = i - 1;
    while (a > 0 && dist(q[a]!, p) < MIN_STEP_PX - 1e-6) a--;
    let b = i + 1;
    while (b < q.length - 1 && dist(q[b]!, p) < MIN_STEP_PX - 1e-6) b++;
    if (a < 0 || b >= q.length || dist(q[a]!, p) < MIN_STEP_PX - 1e-6 || dist(q[b]!, p) < MIN_STEP_PX - 1e-6) return 0;
    const [u, w] = [sub(p, q[a]!), sub(q[b]!, p)];
    return Math.abs(Math.atan2(u[0] * w[1] - u[1] * w[0], u[0] * w[0] + u[1] * w[1]));
  });
}

/**
 * Tira os pontos a menos de MIN_STEP_PX do último que ficou (as pontas ficam): um mouse lento manda um ponto por pixel e o original trabalha com
 * pontos a ~4 px, com os do roteiro intactos. A ponta de um canto não pode se perder no corte (um zigue-zague de ±3 px a cada 10 px com um
 * ponto por pixel viraria uma reta): o ponto de maior giro da vizinhança, a partir de 20°, fica e leva o lugar do que estava perto dele.
 */
function thin(q: readonly Pt[]): Pt[] {
  if (q.length <= 2) return [...q];
  const turns = windowTurns(q);
  const isTip = (i: number) => {
    if (turns[i]! < TIP_TURN) return false;
    for (let j = i - 1; j >= 0 && dist(q[j]!, q[i]!) < MIN_STEP_PX; j--) if (turns[j]! >= turns[i]!) return false;
    for (let j = i + 1; j < q.length && dist(q[j]!, q[i]!) < MIN_STEP_PX; j++) if (turns[j]! > turns[i]!) return false;
    return true;
  };
  const out: Pt[] = [q[0]!];
  for (let i = 1; i < q.length - 1; i++) {
    const p = q[i]!;
    if (dist(out.at(-1)!, p) >= MIN_STEP_PX - 1e-6) out.push(p);
    else if (out.length > 1 && isTip(i)) out[out.length - 1] = p;
  }
  const last = q.at(-1)!;
  // A última ponta fica; se sobrou perto da anterior, ela a substitui (o traço termina onde o mouse parou).
  if (out.length > 1 && dist(out.at(-1)!, last) < MIN_STEP_PX - 1e-6) out.pop();
  out.push(last);
  return out;
}

/**
 * Divide o traço (pontos em pixels de tela) em trechos retos e curvos, como o original:
 *  - nos cantos (giro de 30° ou mais entre dois segmentos) o traço se parte, do canto mais forte para o mais fraco;
 *  - um trecho com cantos dentro só vale reta quando, perto do eixo, todos os pontos ficam na faixa de PENCIL_LINE_PX (o zigue-zague
 *  de ±5 que começa no meio, o fundo da elipse);
 *  - um trecho sem cantos é reta quando todos os pontos ficam a até PENCIL_LINE_PX da corda, curva quando gira no mesmo sentido
 *    CURVE_TURN ou mais, e senão se parte onde o giro acumulado é maior (a emenda de uma S) ou no ponto mais longe da corda.
 */
function splitPieces(q: readonly Pt[], tuning: StraightenTuning): { pieces: Piece[]; hasCorners: boolean } {
  const n = q.length;
  const signed = q.map((_, i) => (i > 0 && i < n - 1 ? signedTurnAt(q, i) : 0));
  const isCorner = (k: number) => Math.abs(signed[k]!) >= CORNER_TURN - 1e-9;
  const corners = signed.map((_, k) => k).filter(isCorner);
  const hasCorners = corners.length > 0;

  /** Desvio máximo dos pontos de i a j da reta candidata (a corda do primeiro ao último, levada ao eixo num traço com cantos). */
  const deviation = (i: number, j: number): { max: number; at: number } => {
    const [a, b] = [q[i]!, q[j]!];
    const axis = hasCorners ? nearAxis(a, b) : null;
    const end: Pt = axis === 'h' ? [b[0], a[1]] : axis === 'v' ? [a[0], b[1]] : b;
    let max = 0;
    let at = i;
    for (let k = i + 1; k < j; k++) {
      const d = lineDistance(a, end, q[k]!);
      if (d > max) [max, at] = [d, k];
    }
    return { max, at };
  };

  /** Um trecho sem cantos dentro: o que ele vira (uma reta, uma curva ou, partido na emenda ou no ponto mais longe, vários). */
  const smooth = (i: number, j: number): Piece[] => {
    if (j - i <= 1) return [{ from: i, to: j, kind: 'line' }];
    const dev = deviation(i, j);
    // O giro acumulado diz se o trecho é curva (um sentido só), S (vai e volta) ou reta.
    let acc = 0;
    let peak = i + 1;
    let peakValue = 0;
    let biggest = 0;
    const series: number[] = [];
    const bends: number[] = [];
    for (let k = i + 1; k < j; k++) {
      acc += signed[k]!;
      biggest = Math.max(biggest, Math.abs(signed[k]!));
      bends.push(signed[k]!);
      series.push(acc);
      if (Math.abs(acc) > peakValue) [peak, peakValue] = [k, Math.abs(acc)];
    }
    const sign = acc < 0 ? -1 : 1;
    let extreme = 0;
    let drawdown = 0;
    for (const s of series) {
      extreme = sign > 0 ? Math.max(extreme, s) : Math.min(extreme, s);
      drawdown = Math.max(drawdown, Math.abs(extreme - s));
    }
    // Curva de verdade gira um pouco a cada ponto e por todo o trecho: um canto só (um trecho reto que começa torto) não é curva.
    const bending = bends.filter((b) => Math.sign(b) === sign && Math.abs(b) >= CURVE_BEND).length;
    if (Math.abs(acc) >= CURVE_TURN * tuning.lineScale && drawdown <= Math.max(0.3 * Math.abs(acc), 0.3) && biggest <= 0.7 * Math.abs(acc) && bending >= 3) {
      return [{ from: i, to: j, kind: 'curve' }];
    }
    if (dev.max <= PENCIL_LINE_PX * tuning.lineScale) return [{ from: i, to: j, kind: 'line' }];
    const at = peakValue >= CURVE_TURN && peak > i && peak < j ? peak : dev.at;
    return [...smooth(i, at), ...smooth(at, j)];
  };

  /** Perto do eixo, com todos os pontos na faixa, de i a j é uma reta só, mesmo com cantos no meio (zigue-zague ±5 que começa no meio). */
  const axisLine = (i: number, j: number): boolean => nearAxis(q[i]!, q[j]!) !== null && deviation(i, j).max <= PENCIL_LINE_PX;

  const pieces: Piece[] = [];
  const split = (i: number, j: number): void => {
    if (j - i <= 1) {
      pieces.push({ from: i, to: j, kind: 'line' });
      return;
    }
    const inner = corners.filter((k) => k > i && k < j);
    if (!inner.length) {
      pieces.push(...smooth(i, j));
      return;
    }
    // Com um canto só (dois segmentos) o degrau do começo fica um degrau (o desvio dele é 4 px) e o do fim
    // vira uma reta (1,95 px): um canto só junta quando os pontos ficam bem perto do eixo.
    if (axisLine(i, j) && (inner.length >= 2 || deviation(i, j).max <= ONE_CORNER_LINE_PX)) {
      pieces.push({ from: i, to: j, kind: 'line' });
      return;
    }
    // Senão, parte no canto mais forte (empate: o mais perto do meio).
    const mid = (i + j) / 2;
    let strongest = inner[0]!;
    for (const k of inner) {
      const [tk, tb] = [Math.abs(signed[k]!), Math.abs(signed[strongest]!)];
      if (tk > tb + 1e-9 || (Math.abs(tk - tb) <= 1e-9 && Math.abs(k - mid) < Math.abs(strongest - mid))) strongest = k;
    }
    split(i, strongest);
    split(strongest, j);
  };
  split(0, n - 1);
  return { pieces, hasCorners };
}

/**
 * Straighten sem forma reconhecida: retas e quadráticas, vértices em twips, retas seguidas alinhadas juntas numa só.
 * `splitPieces` decide os trechos e aqui se montam as arestas na ordem: cada trecho começa onde o anterior terminou.
 */
export function straightenSegments(points: readonly Point[], pixel: number, tuning: StraightenTuning = straightenTuning(NORMAL_PENCIL_PREFS)): Segment[] {
  const q = thin(toScreen(points, pixel));
  if (q.length < 2) return [];
  const { pieces, hasCorners } = splitPieces(q, tuning);
  const out: Segment[] = [];
  let start: Pt = q[0]!;
  for (const piece of pieces) {
    const end0 = q[piece.to]!;
    if (piece.kind === 'curve' || !tuning.lines) {
      const chain: Pt[] = [start, ...q.slice(piece.from + 1, piece.to), end0];
      const fitted = fitQuadratics(dense(chain, 1) as Point[], tuning.curveTolerance);
      // Com a tolerância apertada (Smooth curves Off e Rough) o ajuste de um trecho curvo corta em pedaços tão curtos que alguns saem retos; o original
      // devolve só quadráticas nele (pd-p-S0, pd-p-S1: nenhuma reta nas curvas).
      out.push(...(tuning.curveTolerance < CURVE_TOLERANCE_PX ? fitted.map(asCurve) : fitted));
      start = end0;
      continue;
    }
    const axis = hasCorners ? nearAxis(start, end0) : null;
    const end: Pt = axis === 'h' ? [end0[0], start[1]] : axis === 'v' ? [start[0], end0[1]] : end0;
    if (dist(start, end) > 1e-9) out.push(lineSeg(start as Point, end as Point));
    start = end;
  }
  // Recognize lines Off: nada fica reta fora das formas; o trecho reto vira uma quadrática com o controle no meio (o original exporta curva).
  const kept = tuning.lines ? out : out.map(asCurve);
  return mergeAligned(kept.map((s) => scaleSeg(s, pixel)));
}

/** A reta como quadrática com o controle no meio (o mesmo traço, só que curva para o original). */
const asCurve = (s: Segment): Segment => (s.line ? curveSeg(s.a, [(s.a[0] + s.b[0]) / 2, (s.a[1] + s.b[1]) / 2], s.b) : s);

function scaleSeg(s: Segment, pixel: number): Segment {
  const f = (p: Point): Point => quantize([p[0] * pixel, p[1] * pixel]);
  return s.line ? lineSeg(f(s.a), f(s.b)) : curveSeg(f(s.a), f(s.c), f(s.b));
}

/** Retas seguidas, alinhadas e no mesmo sentido, viram uma só (o tremor de ±1,5 num traço horizontal vira 1 reta); arestas de comprimento zero saem. */
function mergeAligned(segs: readonly Segment[]): Segment[] {
  const out: Segment[] = [];
  for (const s of segs) {
    if (s.a[0] === s.b[0] && s.a[1] === s.b[1]) continue;
    const prev = out.at(-1);
    if (prev && prev.line && s.line) {
      const [u, w] = [sub(prev.b, prev.a), sub(s.b, s.a)];
      const cross = u[0] * w[1] - u[1] * w[0];
      if (Math.abs(cross) <= 1e-9 * Math.hypot(u[0], u[1]) * Math.hypot(w[0], w[1]) && u[0] * w[0] + u[1] * w[1] > 0) {
        out[out.length - 1] = lineSeg(prev.a, s.b);
        continue;
      }
    }
    out.push(s);
  }
  return out;
}

// ---------- Smooth ----------

/** O valor de uma tabela de 0, 25, 50, 75 e 100 (`table`) para um Smoothing, linear entre os pontos. */
function smoothingTable(table: readonly number[], smoothing: number): number {
  const at = Math.max(0, Math.min(100, smoothing)) / 25;
  const k = Math.min(3, Math.floor(at));
  return table[k]! + (table[k + 1]! - table[k]!) * (at - k);
}

/**
 * Tolerância da simplificação do Smooth, em pixels de tela, para um Smoothing de 0 a 100: a tabela de 0, 25, 50, 75 e 100 (linear entre
 * eles), com 75 = 100 (com 75 e 100 o original dá a mesma geometria) e sempre abaixo de 3 px (o zigue-zague de ±3 px fica
 * inteiro em qualquer valor). Quanto mais Smoothing, mais pontos do tremor fino saem.
 */
const SMOOTH_TOLERANCES = [0.8, 1.2, 1.5, 1.8, 1.8] as const;
/**
 * Giro acumulado (graus) de um intervalo do Smooth, também pela tabela do Smoothing: os pontos que ficam depois da simplificação se juntam
 * em intervalos de até esse giro. Com 43° cada ponto de um zigue-zague de ±3 px a cada 10 px (62°, e 44° no primeiro ponto depois de um
 * canto) é ponta de intervalo, e uma curva lisa só tem uma a cada 43°.
 */
const SMOOTH_SPAN_TURNS = [40, 43, 43, 43, 43] as const;
/** Giro (graus) a partir do qual virar para o outro lado, depois de virar para um, faz do ponto ponta de intervalo. */
const SMOOTH_FLIP_TURN = 20;

export function smoothTolerance(smoothing: number): number {
  return smoothingTable(SMOOTH_TOLERANCES, smoothing);
}

/** Um intervalo do Smooth entre dois pontos que ficaram: a cúbica e as arestas dela (2 quadráticas, ou 1 reta se for reto). */
export interface SmoothSpan {
  cubic: Cubic;
  segs: Segment[];
}

/** Quanto uma quadrática pode se afastar da cúbica do intervalo antes de o intervalo virar duas (as S do original têm intervalos de 1 e de 2). */
const SMOOTH_QUAD_TOLERANCE_PX = 0.3;
/** Alça de um ponto entre dois pontos vizinhos que ficaram: 1/8 da corda dos vizinhos, na direção dela (no original, o zigue-zague de ±3 px a cada 10 px dá o controle a 1,25 px do pico). */
const SMOOTH_HANDLE = 1 / 8;
/** Alças das pontas do traço e dos cantos: 0,3 da corda do intervalo (4,1 px numa corda de 13,3). */
const SMOOTH_END_HANDLE = 0.3;
/** Alça de chegada ao fim do traço ou a um canto vindo de um zigue-zague: metade da corda (5,7 px numa corda de 11,5). */
const SMOOTH_ARRIVE_HANDLE = 0.5;
/** Giro (rad) a partir do qual um ponto do Smooth é canto de verdade e não é arredondado: o canto de 108° fica, o zigue-zague de 62° não. */
const SMOOTH_SHARP_TURN = (85 * Math.PI) / 180;
/** Giro (rad) do ponto vizinho a partir do qual a alça da ponta do traço é zero: o primeiro ponto (62°) sai de uma reta; o do vertical (44°) sai com 0,3 da corda. */
const SMOOTH_PEAK_TURN = (50 * Math.PI) / 180;

const unit = (v: Pt): Pt => {
  const len = Math.hypot(v[0], v[1]) || 1;
  return [v[0] / len, v[1] / len];
};

/**
 * As alças (comprimentos, ao longo de d0 saindo de `data[0]` e de d1 chegando em `data.at(-1)`) da cúbica que melhor segue os pontos
 * `data`, por mínimos quadrados: cada ponto leva o parâmetro do comprimento de arco e ele é refinado algumas vezes. null se o sistema é singular.
 */
function fitHandles(data: readonly Pt[], d0: Pt, d1: Pt): [number, number] | null {
  const [p0, p3] = [data[0]!, data.at(-1)!];
  const acc = [0];
  for (let i = 1; i < data.length; i++) acc.push(acc[i - 1]! + dist(data[i]!, data[i - 1]!));
  const total = acc.at(-1)!;
  if (total < 1e-9) return null;
  let ts = acc.map((a) => a / total);
  let best: [number, number] | null = null;
  for (let pass = 0; pass < 6; pass++) {
    let [c11, c12, c22, x1, x2] = [0, 0, 0, 0, 0];
    data.forEach((p, i) => {
      const t = ts[i]!;
      const u = 1 - t;
      const [b0, b1, b2, b3] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
      const rest: Pt = [p[0] - (p0[0] * (b0 + b1) + p3[0] * (b2 + b3)), p[1] - (p0[1] * (b0 + b1) + p3[1] * (b2 + b3))];
      const e0: Pt = [b1 * d0[0], b1 * d0[1]];
      const e1: Pt = [-b2 * d1[0], -b2 * d1[1]];
      c11 += e0[0] * e0[0] + e0[1] * e0[1];
      c12 += e0[0] * e1[0] + e0[1] * e1[1];
      c22 += e1[0] * e1[0] + e1[1] * e1[1];
      x1 += e0[0] * rest[0] + e0[1] * rest[1];
      x2 += e1[0] * rest[0] + e1[1] * rest[1];
    });
    const det = c11 * c22 - c12 * c12;
    if (Math.abs(det) < 1e-9) return best;
    const alpha = (x1 * c22 - x2 * c12) / det;
    const beta = (c11 * x2 - c12 * x1) / det;
    if (!(alpha > 0) || !(beta > 0)) return best;
    best = [alpha, beta];
    // Reparametriza: cada ponto vai para o t da curva mais perto (um passo de Newton).
    const h0: Pt = [p0[0] + d0[0] * alpha, p0[1] + d0[1] * alpha];
    const h1: Pt = [p3[0] - d1[0] * beta, p3[1] - d1[1] * beta];
    const cubic = (t: number): Pt => {
      const u = 1 - t;
      return [u * u * u * p0[0] + 3 * u * u * t * h0[0] + 3 * u * t * t * h1[0] + t * t * t * p3[0], u * u * u * p0[1] + 3 * u * u * t * h0[1] + 3 * u * t * t * h1[1] + t * t * t * p3[1]];
    };
    ts = data.map((p, i) => {
      const t = ts[i]!;
      const [h, e] = [1e-4, cubic(t)];
      const [lo, hi] = [cubic(Math.max(0, t - h)), cubic(Math.min(1, t + h))];
      const tangent: Pt = [(hi[0] - lo[0]) / (2 * h), (hi[1] - lo[1]) / (2 * h)];
      const denom = tangent[0] * tangent[0] + tangent[1] * tangent[1];
      return denom < 1e-12 ? t : Math.max(0, Math.min(1, t + ((p[0] - e[0]) * tangent[0] + (p[1] - e[1]) * tangent[1]) / denom));
    });
  }
  return best;
}

/**
 * Os intervalos do Smooth: o caminho perde os pontos a menos de `smoothTolerance` da reta entre os que ficam (Douglas-Peucker), os que
 * ficam se juntam em intervalos de até o giro do Smoothing e cada intervalo é uma cúbica com a tangente de cada ponta paralela à corda dos
 * vizinhos dele (nas pontas do traço, para o vizinho); as alças seguem os pontos do intervalo (mínimos quadrados) e, entre dois pontos
 * vizinhos sem nada no meio, são 1/8 da corda dos vizinhos (o zigue-zague). Cada cúbica vira 1 ou 2 quadráticas (uma reta, se for reta).
 * Vazio: o traço é mais curto que SMOOTH_MIN_PX.
 */
export function smoothSpans(points: readonly Point[], pixel: number, smoothing: number): SmoothSpan[] {
  const q = toScreen(points, pixel);
  if (q.length < 2 || pathLength(q) < SMOOTH_MIN_PX) return [];
  const simplified = simplifyPath(q as Point[], smoothTolerance(smoothing)) as Pt[];
  // Os intervalos: o giro (em módulo) dos pontos que ficaram se acumula e, ao chegar ao giro do intervalo, o ponto vira ponta de intervalo.
  const spanTurn = smoothingTable(SMOOTH_SPAN_TURNS, smoothing);
  const marks = [0];
  let acc = 0;
  let side = 0;
  for (let i = 1; i < simplified.length - 1; i++) {
    const turn = deg(signedTurnAt(simplified, i));
    // O giro soma enquanto a curva vira para o mesmo lado; quando ela vira para o outro (um zigue-zague, o tremor de uma lateral) o
    // ponto já é ponta de intervalo: o retângulo à mão fica com todos os pontos que sobraram.
    const flips = Math.abs(turn) >= SMOOTH_FLIP_TURN && side !== 0 && Math.sign(turn) !== side;
    acc += Math.abs(turn);
    if (Math.abs(turn) >= SMOOTH_FLIP_TURN) side = Math.sign(turn);
    if (acc >= spanTurn || flips) {
      marks.push(i);
      acc = 0;
    }
  }
  marks.push(simplified.length - 1);
  const to = (p: Pt): Point => quantize([p[0] * pixel, p[1] * pixel]);
  /** A tangente (unitária, para a frente) e a corda dos vizinhos do ponto `i` do caminho simplificado. */
  const around = (i: number): { tangent: Pt; chord: number } => {
    const [a, b] = [simplified[Math.max(0, i - 1)]!, simplified[Math.min(simplified.length - 1, i + 1)]!];
    return { tangent: unit(sub(b, a)), chord: dist(a, b) };
  };
  /** O giro (rad, módulo) no ponto i do caminho simplificado; nas pontas do traço, 0. */
  const turnOf = (i: number) => (i > 0 && i < simplified.length - 1 ? Math.abs(signedTurnAt(simplified, i)) : 0);
  const spans: SmoothSpan[] = [];
  for (let m = 0; m + 1 < marks.length; m++) {
    const [i, j] = [marks[m]!, marks[m + 1]!];
    const [p, r] = [simplified[i]!, simplified[j]!];
    const chordDir = unit(sub(r, p));
    const chord = dist(p, r);
    // A tangente de cada ponta do intervalo: a corda dos vizinhos; num canto de verdade (SMOOTH_SHARP_TURN ou mais) o intervalo sai
    // do canto na direção da própria corda (o original não arredonda o canto: 108°, e arredonda o zigue-zague de 62°).
    const start = around(i);
    const end = around(j);
    const sharpStart = i > 0 && turnOf(i) >= SMOOTH_SHARP_TURN;
    const sharpEnd = j < simplified.length - 1 && turnOf(j) >= SMOOTH_SHARP_TURN;
    const [t0, t1] = [sharpStart ? chordDir : start.tangent, sharpEnd ? chordDir : end.tangent];
    // As alças: 1/8 da corda dos vizinhos num ponto do meio. Numa ponta livre (a do traço ou a de um canto) o original usa 0,3 da corda e,
    // quando o outro ponto do intervalo é um pico de zigue-zague (62°), muda: o começo do traço sai de uma reta (alça 0) e o fim do
    // traço e a chegada a um canto têm metade da corda.
    const peak = turnOf(j) >= SMOOTH_PEAK_TURN;
    const peakBefore = turnOf(i) >= SMOOTH_PEAK_TURN;
    const freeStart = i === 0 || sharpStart;
    const freeEnd = j === simplified.length - 1 || sharpEnd;
    let alpha = freeStart ? (peak ? 0 : SMOOTH_END_HANDLE * chord) : start.chord * SMOOTH_HANDLE;
    let beta = freeEnd ? (peakBefore ? SMOOTH_ARRIVE_HANDLE * chord : SMOOTH_END_HANDLE * chord) : end.chord * SMOOTH_HANDLE;
    if (j - i > 1) {
      // Com pontos no meio, as alças seguem a curva deles.
      const fitted = fitHandles(dense(simplified.slice(i, j + 1), 1), t0, t1);
      if (fitted) [alpha, beta] = [Math.min(fitted[0], chord), Math.min(fitted[1], chord)];
    }
    const cubic: Cubic = [to(p), to([p[0] + t0[0] * alpha, p[1] + t0[1] * alpha]), to([r[0] - t1[0] * beta, r[1] - t1[1] * beta]), to(r)];
    // Entre dois pontos vizinhos (o zigue-zague) o original dá sempre duas quadráticas; com pontos no meio, 1 ou 2 conforme a curva.
    const one = j - i > 1 ? cubicToSegments(cubic, { tolerance: SMOOTH_QUAD_TOLERANCE_PX }) : null;
    spans.push({ cubic, segs: one && one.length <= 2 ? one : cubicToSegments(cubic, { parts: 2 }) });
  }
  return spans;
}

// ---------- Snap to Objects ----------

/** O Snap to Objects do Pencil: os alvos do palco e o raio das pontas, já em unidades do desenho (`distances.pencil × pixel`). */
export interface PencilSnap {
  targets: SnapTargets;
  radius: number;
  /** Snap to Guides; a guia vence o objeto (o raio do Pencil vale só para os objetos). */
  guides?: GuideSnap;
  /**
   * Cada vértice do traço (fim de aresta) gruda por eixo na grade (o mesmo ponto vai para o mesmo lugar, a ligação das arestas fica); as
   * pontas usam a prioridade inteira (snapPointWith). Os controles das curvas não andam.
   */
  grid?: GridSnap;
}

/**
 * As duas pontas de um traço ABERTO vão para onde o Snap to Objects as leva (snapToTargets, com o raio do Pencil: o original tem regra
 * própria de ~6 px, e só prefere as pontas das retas, não o meio delas); o resto do traço não muda. Traço fechado (a ponta final no começo: forma
 * reconhecida ou fechado por closeAtStart) não gruda. Uma aresta de um trecho cúbico (Smooth) leva a ponta também para a cúbica, e as
 * arestas do mesmo trecho continuam compartilhando o mesmo objeto. Os pontos que grudaram vão para o twip.
 * Com a grade, os vértices do meio também gruda por eixo (só os que não ficam no meio de um trecho cúbico: o trecho segue o traço).
 */
function snapStrokeEnds(edges: Edge[], snap: PencilSnap): Edge[] {
  const first = edges[0]!;
  const last = edges.at(-1)!;
  if (samePoint(first.seg.a, last.seg.b, 1e-6)) return edges;
  const ends = (p: Point): Point | null => {
    const hit = snapPointWith({ guides: snap.guides, grid: snap.grid }, p, () => snapToTargets(snap.targets, p, snap.radius, 'vertices', snap.grid));
    return hit.snapped ? quantize(hit.point) : null;
  };
  const middle = (p: Point): Point | null => {
    const hit = snapToGrid(snap.grid, p);
    return hit.x || hit.y ? quantize(hit.point) : null;
  };
  // joints[i] = para onde vai o vértice entre a aresta i − 1 e a i (0 e n = as pontas); null = fica.
  const joints: (Point | null)[] = edges.map((e, i) => (i === 0 ? ends(first.seg.a) : edges[i - 1]!.run && edges[i - 1]!.run === e.run ? null : middle(e.seg.a)));
  joints.push(ends(last.seg.b));
  if (joints.every((j) => !j)) return edges;
  const from = (i: number): Point => joints[i] ?? edges[i]!.seg.a;
  const to = (i: number): Point => joints[i + 1] ?? edges[i]!.seg.b;
  // Cada trecho cúbico leva as pontas novas da sua primeira e da sua última aresta.
  const runs = new Map<CubicRun, CubicRun>();
  const moved = (run: CubicRun): CubicRun => {
    let next = runs.get(run);
    if (!next) {
      const at = edges.map((e, i) => (e.run === run ? i : -1)).filter((i) => i >= 0);
      const cubic: Cubic = [from(at[0]!), run.cubic[1], run.cubic[2], to(at[at.length - 1]!)];
      // Trecho cujas pontas não andaram continua o mesmo objeto.
      runs.set(run, (next = samePoint(cubic[0], run.cubic[0], 1e-9) && samePoint(cubic[3], run.cubic[3], 1e-9) ? run : { ...run, cubic }));
    }
    return next;
  };
  return edges
    .map((e, i): Edge => {
      const [a, b] = [from(i), to(i)];
      const seg = a === e.seg.a && b === e.seg.b ? e.seg : e.seg.line ? lineSeg(a, b) : curveSeg(a, e.seg.c, b);
      return e.run ? { ...e, seg, run: moved(e.run) } : seg === e.seg ? e : { ...e, seg };
    })
    .filter((e) => e.seg.a[0] !== e.seg.b[0] || e.seg.a[1] !== e.seg.b[1]);
}

// ---------- O traço ----------

/**
 * Traço de lápis (movido de freehand.ts). `pixel` = 1 / zoom: as medidas são de tela. `smoothing` só conta no Smooth. `snap`: com o Snap to
 * Objects ligado, as pontas de um traço aberto grudam depois do ajuste (snapStrokeEnds). null: clique, Smooth mais curto que
 * SMOOTH_MIN_PX, ou nada sobrou.
 */
export function pencilShape(
  path: readonly Point[],
  mode: PencilMode,
  stroke: Stroke,
  pixel = 1,
  smoothing = DEFAULT_PENCIL_OPTIONS.smoothing,
  snap?: PencilSnap,
  prefs: PencilPrefs = NORMAL_PENCIL_PREFS,
): Shape | null {
  if (path.length < 2 || pathLength(path) < 0.5 * pixel) return null;
  const edge = (seg: Segment, run?: CubicRun): Edge => (run ? { seg, left: null, right: null, stroke, run } : { seg, left: null, right: null, stroke });
  let edges: Edge[];
  if (mode === 'smooth') {
    // Cada intervalo é um trecho (`run`) de verdade: a Subselection mostra só as pontas dos intervalos, e uma reta de um intervalo reto
    // tem o trecho próprio (senão a fusão a juntaria com a reta vizinha e o ponto de ancoragem sumiria).
    edges = smoothSpans(path, pixel, smoothing).flatMap((span) => {
      const run: CubicRun = { cubic: span.cubic };
      return span.segs.filter((s) => s.a[0] !== s.b[0] || s.a[1] !== s.b[1]).map((seg) => edge(seg, run));
    });
  } else if (mode === 'straighten') {
    // A forma se mede no caminho como foi desenhado (a ponta final, que o fechamento troca pelo começo, conta na caixa: a oval de
    //  chega ao topo que o traço tocou); as retas, no caminho já fechado.
    const tuning = straightenTuning(prefs);
    const shape = recognizeShape(path, pixel, tuning);
    edges = (shape ? recognizedSegments(shape) : straightenSegments(closeAtStart(path, pixel), pixel, tuning)).filter((s) => s.a[0] !== s.b[0] || s.a[1] !== s.b[1]).map((seg) => edge(seg));
  } else {
    // Ink: o desenhado, só simplificado (decisão,: sem ajuste).
    edges = curvesThrough(simplifyPath([...path], 0.5 * pixel))
      .filter((s) => s.a[0] !== s.b[0] || s.a[1] !== s.b[1])
      .map((seg) => edge(seg));
  }
  if (!edges.length) return null;
  if (snap) {
    edges = snapStrokeEnds(edges, snap);
    if (!edges.length) return null;
  }
  const split = splitSelfCrossings({ edges });
  return fitDrawnPaints(mode === 'straighten' ? joinCollinear(split) : split);
}
