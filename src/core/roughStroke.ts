// Os estilos de traço Ragged, Stipple e Hatched: as marcas de cada cadeia (polilinhas e pontos), a largura de desenho e o
// que pintar de um lote. A parte aleatória é determinística: a semente sai da geometria da cadeia (o mesmo traço no mesmo lugar dá as
// mesmas marcas; noutro lugar, outras), como o original. A regra exata do original não é copiada
// as tabelas abaixo foram calibradas contra as medidas
// (tinta por comprimento, meia largura e espaçamento das marcas). Código puro: nada aqui vai para
// a grade de twips, tudo é só desenho.

import { applyMatrix, invert, type Matrix } from './affine';
import type { FrameContent, FrameElement } from './document';
import { pointAt, segmentLength, type Point, type Segment } from './geometry';
import { placedElement, placedFrame, type PlacedFrame } from './group';
import type { HatchedParams, RaggedParams, StippleParams } from './roughParams';
import { isRoughPattern, type Shape, type Stroke } from './shape';
import { strokeBatches, type StrokeBatch, type StrokeChain } from './strokePaint';
import { strokeScaleFactor } from './strokeStyle';

/** Uma linha do Ragged (pedaço ou ponto) ou do Hatched (tracinho), nas coordenadas da forma posta, e as arestas de onde saiu. */
export interface RoughLine {
  readonly points: readonly Point[];
  readonly edges: readonly number[];
}
/** Um ponto do Stipple: centro nas coordenadas da forma posta; raio nas coordenadas do conteúdo (a parte linear da matriz o leva). */
export interface RoughDisc {
  readonly center: Point;
  readonly r: number;
  readonly edge: number;
}
export interface RoughMarks {
  readonly lines: readonly RoughLine[];
  readonly discs: readonly RoughDisc[];
}
const NO_MARKS: RoughMarks = { lines: [], discs: [] };
/** Teto de marcas por cadeia: espaçamento mínimo num caminho enorme não trava o desenho. */
export const MAX_ROUGH_MARKS = 20000;

// ---- Semente e gerador ----

/** Semente de uma cadeia: FNV-1a dos pontos a, c, b das arestas em twips inteiros, na ordem e no sentido dados. */
export function chainSeed(segs: readonly Segment[]): number {
  let h = 0x811c9dc5;
  const mix = (v: number) => {
    const n = Math.round(v * 20) | 0;
    for (let k = 0; k < 4; k++) {
      h ^= (n >>> (k * 8)) & 0xff;
      h = Math.imul(h, 0x01000193);
    }
  };
  for (const s of segs) {
    mix(s.a[0]);
    mix(s.a[1]);
    mix(s.c[0]);
    mix(s.c[1]);
    mix(s.b[0]);
    mix(s.b[1]);
  }
  return h >>> 0;
}

/** Gerador determinístico em [0, 1) (mulberry32). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- Tabelas calibradas (px; três valores = espessuras 1, 4 e 10; entre elas linear, abaixo de 1 vale a de 1, acima de 10 cresce com t/10) ----

function byT(v: readonly [number, number, number], thickness: number): number {
  const t = Math.max(thickness, 1);
  if (t <= 4) return v[0] + ((v[1] - v[0]) * (t - 1)) / 3;
  if (t <= 10) return v[1] + ((v[2] - v[1]) * (t - 4)) / 6;
  return (v[2] * t) / 10;
}

// Os números destas tabelas saíram de uma calibração contra (as medidas do original para 42 variações
// nas espessuras 1, 4 e 10): cada item de cada lista tem os seus, e o desenho a partir deles bate a tinta por comprimento, a meia largura e o
// espaçamento das marcas dentro da tolerância do original. Não são a regra do original, só o que a medida pede.
// Ragged: period = distância entre começos de pedaços (o que a medida de marcas conta), gap = vão, wf = fator da largura (acerta a tinta),
// amp = amplitude da onda, hs = fator da distância entre ondas por Wave height, pf = fator do período por Wave height e Wave length.
// Stipple: r = raio, ex = quanto os pontos passam de t / 2, sf = fator do espaçamento, sp = espaçamento, rf = fator do raio, pair = segundo
// disco encostado (os Tiny de 1 px), vs = quanto o raio varia. Hatched: s = espaço entre tracinhos, ph = fase, wf = fator da largura.
type Trio = [number, number, number];
interface RgPattern { period: Trio; gap: Trio; wf: Trio; dots: 0 | 1 | 3; rand: number }
interface RgHeight { amp: Trio; hs: Trio; pf: Trio; wf: Trio }
interface RgLength { half: Trio; gain: Trio; pf: Trio; wf: Trio }
const RG_PATTERN: Record<RaggedParams['pattern'], RgPattern> = {
  solid: { period: [1, 1, 1], gap: [0, 0, 0], wf: [1.008, 1.014, 1.003], dots: 0, rand: 0 },
  simple: { period: [18.943, 153.175, 160.085], gap: [2.3, 6, 13], wf: [1.005, 1, 0.995], dots: 0, rand: 0 },
  random: { period: [16.07, 150.958, 117.26], gap: [2.3, 6, 13], wf: [1.015, 1.001, 1.008], dots: 0, rand: 0.5 },
  dotted: { period: [32, 118.749, 252.33], gap: [4.9, 10, 28], wf: [0.86, 0.97, 0.978], dots: 1, rand: 0 },
  'random-dotted': { period: [22.474, 74.462, 177.284], gap: [4, 10, 28], wf: [0.928, 0.98, 0.994], dots: 1, rand: 0.5 },
  'triple-dotted': { period: [42.988, 112.412, 235.321], gap: [8, 17, 40], wf: [1.01, 0.973, 0.962], dots: 3, rand: 0 },
  'random-triple-dotted': { period: [38.01, 82.563, 205.703], gap: [8, 17, 40], wf: [1.026, 0.997, 0.977], dots: 3, rand: 0.5 },
};
const RG_HEIGHT: Record<RaggedParams['waveHeight'], RgHeight> = {
  flat: { amp: [0.073, 0.115, 0.55], hs: [1, 1, 3], pf: [0.911, 0.82, 0.998], wf: [1.007, 1, 1.008] },
  wavy: { amp: [0.2, 0.75, 2.95], hs: [1, 1, 1], pf: [1, 1, 1], wf: [1, 1, 1] },
  'very-wavy': { amp: [0.65, 2.65, 6.2], hs: [0.628, 0.818, 0.933], pf: [1.282, 1.614, 0.985], wf: [1.02, 0.978, 0.986] },
  wild: { amp: [1.25, 4.55, 10.05], hs: [0.455, 0.744, 0.933], pf: [1.614, 1.618, 1.322], wf: [1.041, 0.933, 0.921] },
};
/** half = metade da distância entre ondas (nó a nó); gain = quanto as ondas longas são mais altas. */
const RG_LENGTH: Record<RaggedParams['waveLength'], RgLength> = {
  'very-short': { half: [28.326, 11.028, 19.88], gain: [1.113, 1, 1.115], pf: [1.114, 0.951, 1.048], wf: [1.007, 1.021, 1.008] },
  short: { half: [20.94, 19.637, 31.999], gain: [1, 1, 1], pf: [1, 1, 1], wf: [1, 1, 1] },
  medium: { half: [41.256, 33.755, 50.803], gain: [1.3, 2.369, 2.817], pf: [0.945, 0.79, 0.84], wf: [1.007, 0.99, 0.943] },
  long: { half: [58.713, 42.481, 72.385], gain: [2, 5.289, 4.924], pf: [0.878, 0.817, 0.612], wf: [1.008, 0.965, 0.928] },
};

interface StSize { r: Trio; ex: Trio; sf: Trio; pair: Trio; vs: Trio }
interface StDensity { sp: Trio; rf: Trio }
interface StVariation { lo: number; hi: number; rf: Trio; sf: Trio; ex: Trio }
const ST_SIZE: Record<StippleParams['dotSize'], StSize> = {
  tiny: { r: [0.95, 0.349, 0.346], ex: [-0.3, 0.861, 0.263], sf: [6.672, 0.487, 0.55], pair: [1.6, 0, 0], vs: [0.15, 1, 1] },
  small: { r: [0.907, 0.92, 1.667], ex: [0.526, 0.65, 1.645], sf: [1, 1, 1], pair: [0, 0, 0], vs: [1, 1, 1] },
  medium: { r: [0.97, 1.29, 2.396], ex: [0.874, 0.944, 2.5], sf: [0.514, 0.946, 0.828], pair: [0, 0, 0], vs: [1, 1, 1] },
  large: { r: [1.26, 1.699, 3.098], ex: [0.947, 0.5, 3.537], sf: [0.48, 1, 0.902], pair: [0, 0, 0], vs: [1, 1, 1] },
};
/** Distância média entre pontos ao longo do caminho (sp) e fator do raio (rf). */
const ST_DENSITY: Record<StippleParams['density'], StDensity> = {
  'very-dense': { sp: [1.326, 2.193, 1.603], rf: [0.895, 1.164, 1.04] },
  dense: { sp: [5.588, 2.931, 2.216], rf: [1.496, 1.062, 0.971] },
  sparse: { sp: [3.449, 3.706, 3.211], rf: [1, 1, 1] },
  'very-sparse': { sp: [3.938, 4.626, 4.035], rf: [0.922, 0.977, 1.011] },
};
/** Fator do raio de cada Dot variation: [lo, hi] sorteado, mais fator de tinta (rf) e de espaçamento (sf). */
const ST_VARIATION: Record<StippleParams['variation'], StVariation> = {
  'one-size': { lo: 1, hi: 1, rf: [0.887, 0.923, 1.006], sf: [0.787, 0.839, 1.003], ex: [0, 0, 0] },
  'small-variation': { lo: 0.85, hi: 1.15, rf: [0.933, 0.947, 0.996], sf: [0.878, 0.914, 0.987], ex: [0, 0, 0] },
  'varied-sizes': { lo: 0.6, hi: 1.4, rf: [1, 1, 1], sf: [1, 1, 1], ex: [0, 0, 0] },
  'random-sizes': { lo: 0.4, hi: 1.6, rf: [0.759, 0.94, 1.051], sf: [0.615, 0.908, 1.094], ex: [0.92, 0, 0] },
};

interface HtSpace { s: number; wf: Trio; ph: number }
interface HtJiggle { lateral: Trio; space: Trio }
interface HtLength { gain: Trio; vary: number; drop: Trio }
/** Espaço ao longo do caminho entre tracinhos (não depende da espessura) e fator da largura que acerta a tinta. */
const HT_SPACE: Record<HatchedParams['space'], HtSpace> = {
  'very-close': { s: 1, wf: [1.06, 1, 1], ph: 0.2 },
  close: { s: 1.52, wf: [1.07, 1.04, 1.04], ph: 0.4 },
  distant: { s: 2, wf: [1.06, 1, 1], ph: 0.5 },
  'very-distant': { s: 4, wf: [1, 1, 1], ph: 0 },
};
/** Largura de cada tracinho como parte da espessura (o Hairline é 1 pixel de tela). */
const HT_THICKNESS: Record<HatchedParams['hatchThickness'], number> = { hairline: 0, thin: 0.05, medium: 0.1, thick: 0.143 };
/** Jiggle: deslocamento lateral máximo (px) e irregularidade do espaçamento (parte do espaço). */
const HT_JIGGLE: Record<HatchedParams['jiggle'], HtJiggle> = {
  none: { lateral: [0, 0, 0], space: [0, 0, 0] },
  bounce: { lateral: [0, 0.3, 0.75], space: [0, 0, 0] },
  loose: { lateral: [0, 0.3, 0.8], space: [0, 0, 0.3] },
  wild: { lateral: [0, 0.3, 2.3], space: [0, 0.1, 0.35] },
};
/** Rotate: ângulo máximo (a, em graus; o Free gira para qualquer lado), fator da largura (wr) e do comprimento (lg) do tracinho, que acertam a tinta e a meia largura. */
const HT_ROTATE: Record<HatchedParams['rotate'], { a: Trio; wr: Trio; lg: Trio }> = {
  none: { a: [0, 0, 0], wr: [1, 1, 1], lg: [1, 1, 1] },
  slight: { a: [8, 8, 8], wr: [1, 1, 1], lg: [1, 1, 1] },
  medium: { a: [30, 30, 29], wr: [1.27, 1, 1.06], lg: [1, 1.08, 1] },
  free: { a: [180, 180, 180], wr: [1.34, 0.97, 1.02], lg: [1, 1.15, 1] },
};
/** Curve: quanto o tracinho se arqueia (bow, parte do comprimento), em que parte dos tracinhos (p) e o ganho do comprimento (lg) que acerta a tinta. */
const HT_CURVE: Record<HatchedParams['curve'], { bow: Trio; lg: Trio; p: Trio }> = {
  straight: { bow: [0, 0, 0], lg: [1, 1, 1], p: [1, 1, 1] },
  'slight-curve': { bow: [0.1, 0.1, 0.1], lg: [1.03, 1.01, 1], p: [1, 1, 1] },
  'medium-curve': { bow: [0.2, 0.2, 0.05], lg: [1.12, 1.05, 1.045], p: [1, 1, 1] },
  'very-curved': { bow: [0.25, 0.25, 0.25], lg: [1.04, 1.07, 1.065], p: [1, 1, 0.8] },
};
/** Comprimento a mais (px) por pixel de largura do tracinho acima de 1 pixel (o Thick). */
const HT_LEN_PER_WIDTH = 3.5;
/** Length: parte do comprimento que varia (só para mais) e ganho do comprimento sobre a espessura. */
const HT_LENGTH: Record<HatchedParams['length'], HtLength> = {
  equal: { gain: [1.14, 1.04, 1.02], vary: 0, drop: [0, 0, 0] },
  'slight-variation': { gain: [1.14, 1.04, 1.02], vary: 0.15, drop: [0, 0, 0] },
  'medium-variation': { gain: [1.14, 1.04, 1.02], vary: 0.18, drop: [0, 0, 0] },
  random: { gain: [1.03, 1.15, 1.02], vary: 0.35, drop: [0, 0.1, 0] },
};

// ---- A cadeia como polilinha ----

interface Path {
  /** Pontos nas coordenadas locais do elemento (onde o padrão é medido). */
  readonly pts: readonly Point[];
  readonly cum: readonly number[];
  /** Índice (em chain.edges) de cada trecho entre dois pontos. */
  readonly edgeOf: readonly number[];
  /** Início de cada aresta da cadeia em comprimento. */
  readonly edgeStart: readonly number[];
  readonly total: number;
  readonly closed: boolean;
  /** Posições dos cantos (vértices entre arestas com mudança de direção) em comprimento. */
  readonly corners: readonly number[];
}

const mapSeg = (s: Segment, m: Matrix): Segment => ({ a: applyMatrix(m, s.a), c: applyMatrix(m, s.c), b: applyMatrix(m, s.b), line: s.line });

/** A direção unitária da aresta no começo (end falso) ou no fim. */
function tangentOf(s: Segment, end: boolean): Point {
  const from = end ? (s.line ? s.a : s.c) : s.a;
  const to = end ? s.b : s.line ? s.b : s.c;
  let dx = to[0] - from[0];
  let dy = to[1] - from[1];
  if (Math.hypot(dx, dy) < 1e-9) {
    dx = s.b[0] - s.a[0];
    dy = s.b[1] - s.a[1];
  }
  const len = Math.hypot(dx, dy) || 1;
  return [dx / len, dy / len];
}

function flatten(chain: StrokeChain, toLocal?: Matrix): Path {
  const pts: Point[] = [];
  const cum: number[] = [0];
  const edgeOf: number[] = [];
  const edgeStart: number[] = [];
  const corners: number[] = [];
  const locals = chain.edges.map((e) => (toLocal ? mapSeg(e.seg, toLocal) : e.seg));
  let at = 0;
  locals.forEach((seg, i) => {
    edgeStart.push(at);
    const len = segmentLength(seg);
    const n = seg.line ? 1 : Math.max(8, Math.ceil(len / 2));
    if (i === 0) pts.push(seg.a);
    for (let k = 1; k <= n; k++) {
      const p = k === n ? seg.b : pointAt(seg, k / n);
      const last = pts[pts.length - 1]!;
      at += Math.hypot(p[0] - last[0], p[1] - last[1]);
      pts.push(p);
      cum.push(at);
      edgeOf.push(i);
    }
  });
  const turn = (a: Segment, b: Segment) => {
    const t0 = tangentOf(a, true);
    const t1 = tangentOf(b, false);
    return t0[0] * t1[0] + t0[1] * t1[1] < Math.cos((5 * Math.PI) / 180);
  };
  for (let i = 0; i + 1 < locals.length; i++) if (turn(locals[i]!, locals[i + 1]!)) corners.push(edgeStart[i + 1]!);
  if (chain.closed && locals.length > 1 && turn(locals[locals.length - 1]!, locals[0]!)) corners.push(0);
  return { pts, cum, edgeOf, edgeStart, total: at, closed: chain.closed, corners };
}

interface Sample {
  readonly p: Point;
  /** Índice do trecho (em edgeOf). */
  readonly seg: number;
}

/** O ponto em comprimento s (fechado dá a volta; aberto prende em [0, total]). */
function sampleAt(path: Path, s0: number): Sample {
  const total = path.total;
  let s = s0;
  if (path.closed && total > 0) s = ((s % total) + total) % total;
  else s = Math.max(0, Math.min(total, s));
  let lo = 0;
  let hi = path.cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (path.cum[mid]! <= s) lo = mid;
    else hi = mid;
  }
  const a = path.pts[lo]!;
  const b = path.pts[hi]!;
  const span = path.cum[hi]! - path.cum[lo]!;
  const u = span > 1e-12 ? (s - path.cum[lo]!) / span : 0;
  return { p: [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u], seg: lo };
}

/** A normal (suavizada numa janela de ±3) em s, para o lado esquerdo do sentido da cadeia. */
function normalAt(path: Path, s: number): Point {
  const w = Math.min(3, path.total / 2);
  const a = sampleAt(path, s - w).p;
  const b = sampleAt(path, s + w).p;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  return len > 1e-9 ? [-dy / len, dx / len] : [0, 1];
}

const edgesIn = (path: Path, chain: StrokeChain, a: number, b: number): number[] => {
  const i = sampleAt(path, Math.min(a, b)).seg;
  const j = sampleAt(path, Math.max(a, b)).seg;
  const out = new Set<number>();
  for (let k = i; k <= j && k < path.edgeOf.length; k++) out.add(chain.indices[path.edgeOf[k]!]!);
  return [...out];
};

// ---- Ragged ----

/** Nós da onda: deslocamentos de sinais alternados, com amplitude sorteada, a cada `half` (com sorteio); a volta fecha no primeiro. */
function waveNodes(total: number, closed: boolean, half: number, amp: number, rnd: () => number): { at: number[]; w: number[] } {
  const at = [0];
  const w = [amp * (rnd() * 0.4 + 0.6) * (rnd() < 0.5 ? -1 : 1)];
  while (at[at.length - 1]! < total + half) {
    at.push(at[at.length - 1]! + half * (0.7 + 0.6 * rnd()));
    w.push(-Math.sign(w[w.length - 1]! || 1) * amp * (rnd() * 0.4 + 0.6));
  }
  if (closed) w[w.length - 1] = w[0]!;
  return { at, w };
}

function waveValue(nodes: { at: number[]; w: number[] }, s: number): number {
  let k = 0;
  while (k + 2 < nodes.at.length && nodes.at[k + 1]! <= s) k++;
  const span = nodes.at[k + 1]! - nodes.at[k]!;
  const u = span > 0 ? Math.max(0, Math.min(1, (s - nodes.at[k]!) / span)) : 0;
  const e = 0.5 - 0.5 * Math.cos(Math.PI * u);
  return nodes.w[k]! + (nodes.w[k + 1]! - nodes.w[k]!) * e;
}

/** Os pedaços (e os pontos dos vãos) de um Pattern ao longo de [0, total]. */
function raggedPieces(total: number, p: RaggedParams, thickness: number, pf: number, corners: readonly number[], closed: boolean, rnd: () => number): { pieces: [number, number][]; dots: number[] } {
  const pat = RG_PATTERN[p.pattern];
  if (p.pattern === 'solid') {
    // Num contorno fechado com cantos (o retângulo) o original deixa os cantos abertos: três dos quatro cantos têm uma falha
    // (rg-p-solid: o retângulo tem 3 marcas com 4 e 10 px). O canto do começo do caminho continua ligado.
    const cuts = closed ? [...corners].filter((c) => c > 0.5).sort((a, b) => a - b) : [];
    if (cuts.length < 2) return { pieces: [[0, total]], dots: [] };
    const e = thickness + 2;
    const pieces: [number, number][] = [];
    cuts.forEach((c, k) => {
      const next = cuts[k + 1];
      if (next !== undefined) pieces.push([c + e, next - e]);
      else pieces.push([c + e, total], [0, cuts[0]! - e]);
    });
    return { pieces: pieces.filter(([a, b]) => b > a), dots: [] };
  }
  const gap = byT(pat.gap, thickness);
  const period = byT(pat.period, thickness) * pf;
  const piece = Math.max(0.5, period - gap);
  const pieces: [number, number][] = [];
  const dots: number[] = [];
  const vary = (v: number) => v * (1 + pat.rand * (rnd() * 2 - 1) * 0.8);
  let s = 0;
  for (let k = 0; s < total - 1e-9 && k < MAX_ROUGH_MARKS; k++) {
    const len = Math.max(0.5, vary(piece));
    pieces.push([s, Math.min(s + len, total)]);
    s += len;
    const g = Math.max(0.2, vary(gap));
    if (s + g / 2 < total) {
      if (pat.dots === 1) dots.push(s + g / 2);
      else if (pat.dots === 3) dots.push(s + g * 0.2, s + g * 0.5, s + g * 0.8);
    }
    s += g;
  }
  return { pieces, dots };
}

function raggedMarks(path: Path, chain: StrokeChain, stroke: Stroke, p: RaggedParams, seed: number, sharp: boolean, toWorld: (q: Point) => Point): RoughMarks {
  const t = Math.max(stroke.thickness, 1);
  const total = path.total;
  if (!(total > 0)) return NO_MARKS;
  const len = RG_LENGTH[p.waveLength];
  const height = RG_HEIGHT[p.waveHeight];
  const amp = byT(height.amp, t) * byT(len.gain, t);
  const nodes = waveNodes(total, path.closed, byT(len.half, t) * byT(height.hs, t), amp, seededRandom(seed ^ 0x9e3779b9));
  const { pieces, dots } = raggedPieces(total, p, t, byT(height.pf, t) * byT(len.pf, t), path.corners, path.closed, seededRandom(seed ^ 0x85ebca6b));
  const ramp = 8;
  const displaced = (s: number): Point => {
    const c = sampleAt(path, s).p;
    let w = waveValue(nodes, s);
    if (sharp) for (const k of path.corners) w *= Math.min(1, Math.abs(s - k) / ramp, path.closed ? Math.abs(s - k - total) / ramp : 1);
    const n = normalAt(path, s);
    return toWorld([c[0] + n[0] * w, c[1] + n[1] * w]);
  };
  const lines: RoughLine[] = [];
  const step = 1;
  for (const [a, b] of pieces) {
    const n = Math.max(2, Math.ceil((b - a) / step) + 1);
    const points: Point[] = [];
    for (let k = 0; k < n; k++) points.push(displaced(a + ((b - a) * k) / (n - 1)));
    lines.push({ points, edges: edgesIn(path, chain, a, b) });
  }
  for (const s of dots) {
    // O canvas ignora subcaminho de comprimento zero: dois pontos a 0,01 px, que a ponta redonda desenha como disco da espessura.
    const c = displaced(s);
    lines.push({ points: [c, [c[0] + 0.01, c[1]]], edges: edgesIn(path, chain, s, s) });
  }
  return { lines, discs: [] };
}

// ---- Stipple ----

function stippleMarks(path: Path, chain: StrokeChain, stroke: Stroke, p: StippleParams, seed: number, toWorld: (q: Point) => Point): RoughMarks {
  const t = Math.max(stroke.thickness, 1);
  const total = path.total;
  if (!(total > 0)) return NO_MARKS;
  const rnd = seededRandom(seed ^ 0xc2b2ae35);
  const size = ST_SIZE[p.dotSize];
  const density = ST_DENSITY[p.density];
  const variation = ST_VARIATION[p.variation];
  const radius = byT(size.r, t) * byT(density.rf, t) * byT(variation.rf, t);
  const spacing = byT(density.sp, t) * byT(variation.sf, t) * byT(size.sf, t);
  const { lo, hi } = variation;
  const extent = t / 2 + byT(size.ex, t) + byT(variation.ex, t);
  const pair = byT(size.pair, t);
  const spread = byT(size.vs, t);
  const discs: RoughDisc[] = [];
  for (let s = spacing * rnd(); s < total && discs.length < MAX_ROUGH_MARKS; s += spacing * (0.5 + rnd())) {
    const r = radius * (1 + (lo + (hi - lo) * rnd() - 1) * spread);
    const lateral = (rnd() * 2 - 1) * Math.max(0, extent - r);
    const c = sampleAt(path, s);
    const n = normalAt(path, s);
    discs.push({ center: toWorld([c.p[0] + n[0] * lateral, c.p[1] + n[1] * lateral]), r, edge: chain.indices[path.edgeOf[c.seg]!]! });
    // Os pontos Tiny finos de 1 px são dois discos encostados ao longo do caminho (um só ficaria sem tinta ou largo demais).
    if (pair > 0) {
      const d = sampleAt(path, s + pair);
      const m = normalAt(path, s + pair);
      discs.push({ center: toWorld([d.p[0] + m[0] * lateral, d.p[1] + m[1] * lateral]), r, edge: chain.indices[path.edgeOf[d.seg]!]! });
    }
  }
  return { lines: [], discs };
}

// ---- Hatched ----

function hatchedMarks(path: Path, chain: StrokeChain, stroke: Stroke, p: HatchedParams, seed: number, sharp: boolean, toWorld: (q: Point) => Point, locals: readonly Segment[]): RoughMarks {
  const t = Math.max(stroke.thickness, 1);
  const total = path.total;
  if (!(total > 0)) return NO_MARKS;
  let rnd = seededRandom(seed ^ 0x27d4eb2f);
  const space = HT_SPACE[p.space].s;
  const phase = HT_SPACE[p.space].ph;
  const jiggle = HT_JIGGLE[p.jiggle];
  const lateralMax = byT(jiggle.lateral, t);
  const spaceJitter = byT(jiggle.space, t);
  const rotate = HT_ROTATE[p.rotate];
  const maxAngle = (byT(rotate.a, t) * Math.PI) / 180;
  const curve = HT_CURVE[p.curve];
  const bow = byT(curve.bow, t);
  const bowProb = byT(curve.p, t);
  const length = HT_LENGTH[p.length];
  const vary = length.vary;
  const dropMax = byT(length.drop, t);
  const widthPx = HT_THICKNESS[p.hatchThickness] * stroke.thickness;
  const half = (t * byT(length.gain, t) * byT(curve.lg, t) * byT(rotate.lg, t) + HT_LEN_PER_WIDTH * Math.max(0, widthPx - 1)) / 2;
  const lines: RoughLine[] = [];
  // Com Sharp corners cada aresta recomeça o espaçamento no próprio começo.
  const spans: [number, number][] = sharp ? path.edgeStart.map((s, i) => [s, i + 1 < path.edgeStart.length ? path.edgeStart[i + 1]! : total]) : [[0, total]];
  for (const [i, [from, to]] of spans.entries()) {
    // Sharp corners: semente por aresta.
    if (sharp) rnd = seededRandom(chainSeed([locals[i]!]) ^ 0x27d4eb2f);
    for (let k = 0; lines.length < MAX_ROUGH_MARKS; k++) {
      const s = from + phase + k * space + (spaceJitter ? (rnd() * 2 - 1) * spaceJitter * space : 0);
      if (s > to + 1e-9) break;
      const c = sampleAt(path, s);
      const n = normalAt(path, s);
      // Length Random: alguns tracinhos faltam (a medida do original acha menos marcas com 4 px).
      if (dropMax > 0 && rnd() < dropMax) continue;
      const lateral = lateralMax ? (rnd() * 2 - 1) * lateralMax : 0;
      const angle = maxAngle ? (rnd() * 2 - 1) * maxAngle : 0;
      // Length: o comprimento varia em volta do normal (a média, e com ela a tinta, não muda; a extensão cresce).
      const h = half * (1 + vary * (2 * rnd() - 1));
      const center: Point = [c.p[0] + n[0] * lateral, c.p[1] + n[1] * lateral];
      // A direção do tracinho: a normal girada por `angle`.
      const dx = n[0] * Math.cos(angle) - n[1] * Math.sin(angle);
      const dy = n[0] * Math.sin(angle) + n[1] * Math.cos(angle);
      const pts: Point[] = [[center[0] - dx * h, center[1] - dy * h]];
      if (bow && rnd() < bowProb) {
        const sign = rnd() < 0.5 ? -1 : 1;
        pts.push([center[0] - dy * bow * h * sign, center[1] + dx * bow * h * sign]);
      }
      pts.push([center[0] + dx * h, center[1] + dy * h]);
      lines.push({ points: pts.map(toWorld), edges: [chain.indices[path.edgeOf[c.seg]!]!] });
    }
  }
  return { lines, discs: [] };
}

/**
 * As marcas de uma cadeia com padrão Ragged, Stipple ou Hatched. `toLocal` leva as arestas para as coordenadas do conteúdo
 * do elemento (inversa da matriz de placedFrame; ausente = as próprias): a semente, o espaçamento, a onda e o comprimento dos
 * tracinhos são medidos lá, e as marcas voltam para as coordenadas de `chain`. Não depende do zoom: o mesmo traço dá sempre as
 * mesmas marcas (sem tremer). Os índices de `edges`/`edge` são os de `chain.indices`. Outros padrões: vazio.
 * Nada vai para a grade de twips.
 */
export function roughMarks(chain: StrokeChain, stroke: Stroke, toLocal?: Matrix): RoughMarks {
  const pattern = stroke.pattern;
  if (!isRoughPattern(pattern) || chain.edges.length === 0) return NO_MARKS;
  const toBack = toLocal ? invert(toLocal) : null;
  const toWorld = (q: Point): Point => (toBack ? applyMatrix(toBack, q) : q);
  const sharp = !!stroke.sharpCorners;
  const locals = chain.edges.map((e) => (toLocal ? mapSeg(e.seg, toLocal) : e.seg));
  const path = flatten(chain, toLocal);
  const seed = chainSeed(locals);
  switch (pattern.kind) {
    case 'ragged':
      return raggedMarks(path, chain, stroke, pattern, seed, sharp, toWorld);
    case 'stipple':
      return stippleMarks(path, chain, stroke, pattern, seed, toWorld);
    case 'hatched':
      return hatchedMarks(path, chain, stroke, pattern, seed, sharp, toWorld, locals);
  }
}

// ---- Largura e lote ----

/**
 * Largura de desenho das linhas de um lote, em unidades da forma posta, com `pixel` = um pixel do dispositivo (1 / zoom).
 * Ragged: espessura × fator Normal da instância (o Scale não vale), no mínimo 1 pixel; grupo e Drawing Object não engrossam.
 * Hatched: Hairline = 1 pixel; os outros max(k(item) · espessura · fator, 1 pixel). Stipple: 0 (só pontos).
 */
export function roughLineWidth(stroke: Stroke, frame: PlacedFrame | undefined, pixel: number): number {
  const p = stroke.pattern;
  if (!isRoughPattern(p) || p.kind === 'stipple') return 0;
  const factor = frame?.inInstance ? Math.abs(strokeScaleFactor('normal', frame.matrix)) : 1;
  const t = Math.max(stroke.thickness, 1);
  if (p.kind === 'ragged') {
    // O fator de largura de cada item acerta a tinta por comprimento (calibração).
    const wf = byT(RG_PATTERN[p.pattern].wf, t) * byT(RG_HEIGHT[p.waveHeight].wf, t) * byT(RG_LENGTH[p.waveLength].wf, t);
    return Math.max(stroke.thickness * factor * wf, pixel);
  }
  const k = HT_THICKNESS[p.hatchThickness];
  const wf = byT(HT_SPACE[p.space].wf, t) * byT(HT_ROTATE[p.rotate].wr, t);
  return k === 0 ? pixel * wf : Math.max(k * stroke.thickness * factor * wf, pixel);
}

/** O que desenhar de um lote: as marcas de todas as cadeias, a largura, pontas e junções e a parte linear da matriz para os pontos. */
export interface RoughPaint {
  readonly stroke: Stroke;
  readonly lines: readonly RoughLine[];
  readonly discs: readonly RoughDisc[];
  readonly lineWidth: number;
  /** Ragged 'round'; Hatched 'butt'. */
  readonly cap: 'round' | 'butt';
  /** Ragged com Sharp corners 'miter'; o resto 'round'. */
  readonly join: 'round' | 'miter';
  /** [a, b, c, d] da matriz de placedFrame(shape) (identidade sem matriz): o círculo de cada ponto vira elipse. */
  readonly linear: readonly [number, number, number, number];
}

const marksCache = new WeakMap<StrokeChain, RoughMarks>();

/** O lote `batch` (de strokeBatches(shape), padrão aleatório) no pixel dado; as marcas ficam guardadas por cadeia (WeakMap). */
export function roughPaint(shape: Shape, batch: StrokeBatch, pixel: number): RoughPaint {
  const frame = placedFrame(shape);
  const toLocal = frame ? (invert(frame.matrix) ?? undefined) : undefined;
  const lines: RoughLine[] = [];
  const discs: RoughDisc[] = [];
  for (const chain of batch.chains) {
    let marks = marksCache.get(chain);
    if (!marks) marksCache.set(chain, (marks = roughMarks(chain, batch.stroke, toLocal)));
    lines.push(...marks.lines);
    discs.push(...marks.discs);
  }
  const m = frame?.matrix;
  const p = batch.stroke.pattern;
  return {
    stroke: batch.stroke,
    lines,
    discs,
    lineWidth: roughLineWidth(batch.stroke, frame, pixel),
    cap: p?.kind === 'hatched' ? 'butt' : 'round',
    join: p?.kind === 'ragged' && batch.stroke.sharpCorners ? 'miter' : 'round',
    linear: [m?.a ?? 1, m?.b ?? 0, m?.c ?? 0, m?.d ?? 1],
  };
}

/** Todos os lotes Ragged/Stipple/Hatched de um conteúdo (desenho solto e elementos postos por placedElement, de baixo para cima). */
export function roughPaintsOf(content: FrameContent, pixel: number): RoughPaint[] {
  const out: RoughPaint[] = [];
  const add = (shape: Shape) => {
    for (const batch of strokeBatches(shape)) if (isRoughPattern(batch.stroke.pattern)) out.push(roughPaint(shape, batch, pixel));
  };
  const walk = (elements: readonly FrameElement[]) => {
    for (const element of elements) {
      const g = placedElement(element);
      add(g.shape);
      walk(g.elements);
    }
  };
  add(content.shape);
  walk(content.elements);
  return out;
}
