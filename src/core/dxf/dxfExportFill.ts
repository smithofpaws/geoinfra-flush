// Os contornos de preenchimento do DXF exportado. O arquivo não tem região preenchida: cada preenchimento vira o contorno, uma POLYLINE por contorno
// de fora de cada cor, e os furos entram no mesmo caminho por uma ponte que vai e volta pelo mesmo trecho. Puro; pontos em twips inteiros do arquivo.

import { applyMatrix } from '../affine';
import type { Point } from '../geometry';
import { GRADIENT_HALF_PX, type GradientStop } from '../gradient';
import type { Fill } from '../shape';
import { parseColor } from '../color';

type Loop = readonly Point[];

/** O dobro da área com sinal do polígono (fórmula do cadarço). */
function doubleArea(loop: Loop): number {
  let sum = 0;
  for (let i = 0; i < loop.length; i++) {
    const p = loop[i]!;
    const q = loop[(i + 1) % loop.length]!;
    sum += p[0] * q[1] - q[0] * p[1];
  }
  return sum;
}

/** O ponto está dentro do polígono (par-ímpar); ponto na borda conta como dentro ou fora sem regra. */
function inside(loop: Loop, p: Point): boolean {
  let hit = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const a = loop[i]!;
    const b = loop[j]!;
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) hit = !hit;
  }
  return hit;
}

const distance2 = (a: Point, b: Point): number => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;

/** Um contorno com a marca de quais vértices são âncoras (pontas dos segmentos): os pontos do achatamento não entram na escolha da ponte. */
export interface DxfLoop {
  readonly points: readonly Point[];
  readonly anchors: readonly boolean[];
}

/** Um caminho em construção: os pontos e, de cada um, se é âncora. */
interface Trace {
  readonly points: readonly Point[];
  readonly anchors: readonly boolean[];
}

/** O contorno no sentido do arquivo: o 1º vértice e depois os outros de trás para a frente (o original grava o contrário do que o motor guarda). */
function inFileOrder(loop: DxfLoop): Trace {
  const order = [0, ...loop.points.map((_, i) => i).slice(1).reverse()];
  return { points: order.map((i) => loop.points[i]!), anchors: order.map((i) => loop.anchors[i]!) };
}

/**
 * Onde o furo `hole` (já no sentido do arquivo) se liga ao caminho: olhando as âncoras do furo a partir da penúltima e dando a volta, cada uma procura a âncora
 * do caminho mais perto (distância ao quadrado, a 1ª menor) e vale a dupla mais perto de todas, a 1ª que empata (a ordem que desempata os furos simétricos como
 * o original: o furo quadrado liga pelo 3º canto, o redondo pela 1ª âncora dos quatro pontos a 45 graus). Devolve o índice no caminho e no furo.
 */
function nearestBridge(path: Trace, hole: Trace): { readonly at: number; readonly from: number } {
  const own = hole.points.map((_, i) => i).filter((i) => hole.anchors[i]);
  const outer = path.points.map((_, i) => i).filter((i) => path.anchors[i]);
  let best = { at: outer[0] ?? 0, from: own[0] ?? 0 };
  let bestDistance = Infinity;
  const n = own.length;
  for (let step = 0; step < n; step++) {
    const from = own[(n - 2 + step + n) % n]!;
    const h = hole.points[from]!;
    for (const at of outer) {
      const d = distance2(path.points[at]!, h);
      if (d < bestDistance) {
        bestDistance = d;
        best = { at, from };
      }
    }
  }
  return best;
}

/** `path` com o furo ligado: o caminho até o vértice da ponte, o furo a partir do vértice dele (fechado), de volta ao vértice do caminho e o resto. */
function bridged(path: Trace, hole: Trace): Trace {
  const { at, from } = nearestBridge(path, hole);
  const turn = <T>(list: readonly T[]): T[] => [...list.slice(from), ...list.slice(0, from), list[from]!];
  return {
    points: [...path.points.slice(0, at + 1), ...turn(hole.points), path.points[at]!, ...path.points.slice(at + 1)],
    anchors: [...path.anchors.slice(0, at + 1), ...turn(hole.anchors), path.anchors[at]!, ...path.anchors.slice(at + 1)],
  };
}

/**
 * Os caminhos fechados de um preenchimento: um por contorno de fora, com os furos dentro dele ligados por ponte, cada um no sentido do arquivo e com o 1º ponto
 * repetido no fim. `loops` são os contornos de uma cor (fillLoops do motor, um vértice por ponto, sem repetir o 1º) já em pontos do arquivo; os de fora têm o
 * sinal da área do maior e os furos o contrário. `anchors` diz, por contorno, quais vértices são âncoras (sem ele, todos são).
 */
export function dxfFillPaths(loops: readonly Loop[], anchors?: readonly (readonly boolean[])[]): Point[][] {
  const traced = loops.map((points, i): DxfLoop => ({ points, anchors: anchors?.[i] ?? points.map(() => true) }));
  const real = traced.filter((l) => l.points.length >= 3 && doubleArea(l.points) !== 0);
  if (real.length === 0) return [];
  const biggest = real.reduce((a, b) => (Math.abs(doubleArea(b.points)) > Math.abs(doubleArea(a.points)) ? b : a));
  const outerSign = Math.sign(doubleArea(biggest.points));
  const outers = real.filter((l) => Math.sign(doubleArea(l.points)) === outerSign);
  const holes = real.filter((l) => Math.sign(doubleArea(l.points)) !== outerSign);
  const owned = new Map<DxfLoop, DxfLoop[]>(outers.map((o) => [o, []]));
  for (const hole of holes) {
    // O dono é o menor contorno de fora que contém o meio da 1ª aresta do furo.
    const [p, q] = [hole.points[0]!, hole.points[1]!];
    const probe: Point = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    const candidates = outers.filter((o) => inside(o.points, probe)).sort((a, b) => Math.abs(doubleArea(a.points)) - Math.abs(doubleArea(b.points)));
    const owner = candidates[0];
    if (owner) owned.get(owner)!.push(hole);
  }
  return outers.map((outer) => {
    let path = inFileOrder(outer);
    for (const hole of owned.get(outer)!) path = bridged(path, inFileOrder(hole));
    return [...path.points, path.points[0]!];
  });
}

// ---------- Gradiente ----------

/** Quantas faixas cada trecho entre dois ponteiros vira: o original não olha o tamanho (100, 200 e 400 px dão o mesmo número). */
export const DXF_GRADIENT_STRIPES = 62;

/** Uma faixa do gradiente: a cor (#rrggbb) e os caminhos fechados dela (pontos do arquivo). */
export interface DxfBand {
  readonly color: string;
  readonly paths: Point[][];
}

/** O recuo nas duas pontas do gradiente, em fração da meia-largura (1/1024): a 1ª faixa começa e a última acaba um pouco para dentro da caixa do gradiente. */
const DXF_GRADIENT_INSET = 1024;

/** O ponto do ponteiro na régua de 0 a 1: 128 cai exatamente no meio (posição / 256) e 255 é o fim. */
const fractionOf = (position: number): number => (position >= 255 ? 1 : position / 256);

const hex2 = (v: number): string => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0');

/** A cor da rampa em `t` (0 a 1), canal a canal pelo arredondamento, em RGB comum; o alfa não conta no arquivo. */
function rampColor(stops: readonly GradientStop[], t: number): string {
  const ts = stops.map((s) => fractionOf(s.position));
  let i = 0;
  while (i < stops.length - 2 && t > ts[i + 1]!) i++;
  const [a, b] = [parseColor(stops[i]!.color), parseColor(stops[Math.min(i + 1, stops.length - 1)]!.color)];
  if (!a || !b) return '#000000';
  const span = ts[Math.min(i + 1, stops.length - 1)]! - ts[i]!;
  const u = span <= 0 ? 1 : Math.max(0, Math.min(1, (t - ts[i]!) / span));
  const mix = (x: number, y: number): number => Math.round(x + (y - x) * u);
  return `#${hex2(mix(a.r, b.r))}${hex2(mix(a.g, b.g))}${hex2(mix(a.b, b.b))}`;
}

/** Os pontos de divisão na régua de 0 a 1: 62 por trecho entre ponteiros, o último de um trecho é o primeiro do seguinte. */
function cutFractions(stops: readonly GradientStop[]): number[] {
  const cuts: number[] = [];
  for (let i = 0; i + 1 < stops.length; i++) {
    const [from, to] = [fractionOf(stops[i]!.position), fractionOf(stops[i + 1]!.position)];
    for (let k = 1; k <= DXF_GRADIENT_STRIPES; k++) cuts.push(from + ((to - from) * k) / DXF_GRADIENT_STRIPES);
  }
  return cuts;
}

/** O polígono (sem repetir o 1º ponto) cortado pelo semiplano `n · p >= c` (Sutherland-Hodgman); serve a polígono côncavo, com arestas de ligação onde o corte o separa. */
function clipHalfPlane(poly: readonly Point[], n: Point, c: number): Point[] {
  const out: Point[] = [];
  for (let i = 0; i < poly.length; i++) {
    const [p, q] = [poly[i]!, poly[(i + 1) % poly.length]!];
    const [dp, dq] = [n[0] * p[0] + n[1] * p[1] - c, n[0] * q[0] + n[1] * q[1] - c];
    if (dp >= 0) out.push(p);
    if (dp >= 0 !== dq >= 0) {
      const k = dp / (dp - dq);
      out.push([p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k]);
    }
  }
  return out;
}

/** O polígono cortado por um convexo (cada aresta é um semiplano, o convexo no sentido anti-horário do arquivo). */
function clipConvex(poly: readonly Point[], convex: readonly Point[]): Point[] {
  const sign = Math.sign(doubleArea(convex)) || 1;
  let out: Point[] = [...poly];
  for (let i = 0; i < convex.length && out.length > 0; i++) {
    const [a, b] = [convex[i]!, convex[(i + 1) % convex.length]!];
    const n: Point = [-(b[1] - a[1]) * sign, (b[0] - a[0]) * sign];
    out = clipHalfPlane(out, n, n[0] * a[0] + n[1] * a[1]);
  }
  return out;
}

/** O caminho fechado de um polígono cortado: pontos arredondados ao twip, sem repetir vizinhos, 1º ponto repetido no fim; menos de 3 pontos ou sem área = nada. */
function closedPath(poly: readonly Point[]): Point[] | null {
  const rounded: Point[] = [];
  for (const p of poly) {
    const q: Point = [Math.round(p[0]), Math.round(p[1])];
    const last = rounded[rounded.length - 1];
    if (!last || last[0] !== q[0] || last[1] !== q[1]) rounded.push(q);
  }
  while (rounded.length > 1 && rounded[0]![0] === rounded[rounded.length - 1]![0] && rounded[0]![1] === rounded[rounded.length - 1]![1]) rounded.pop();
  if (rounded.length < 3 || doubleArea(rounded) === 0) return null;
  return [...rounded, rounded[0]!];
}

const withoutClosing = (path: readonly Point[]): Point[] => {
  const last = path[path.length - 1]!;
  return path.length > 1 && last[0] === path[0]![0] && last[1] === path[0]![1] ? path.slice(0, -1) : [...path];
};

/**
 * As faixas de um preenchimento de gradiente: o gradiente vira cerca de 62 faixas por trecho entre ponteiros, de mesma largura, cada uma o contorno da região
 * cortada pela faixa e a cor mais perto da cor do fim dela (a 1ª vai da borda da região ao 1º corte, a última do último corte à outra borda). No linear as faixas
 * são perpendiculares ao eixo do gradiente; no radial são discos concêntricos (o arquivo só tem contornos, e os discos aninhados desenham as mesmas linhas
 * dos anéis do original). `region` são os caminhos fechados da região (pontos do arquivo) e `toDxf` leva um ponto do palco (px) ao arquivo sem arredondar.
 */
export function dxfGradientBands(fill: Fill, region: readonly Loop[], toDxf: (p: Point) => Point): readonly DxfBand[] {
  const gradient = fill.gradient;
  const polygons = region.map(withoutClosing).filter((p) => p.length >= 3);
  if (!gradient || polygons.length === 0) return [];
  const m = gradient.matrix;
  const origin = toDxf(applyMatrix(m, [0, 0]));
  const along = toDxf(applyMatrix(m, [1, 0]));
  const unit: Point = [along[0] - origin[0], along[1] - origin[1]];
  const scale = Math.hypot(unit[0], unit[1]);
  if (scale === 0) return [];
  const cuts = cutFractions(gradient.stops);
  const colors = [...cuts.map((t) => rampColor(gradient.stops, t)), rampColor(gradient.stops, 1)];
  const half = GRADIENT_HALF_PX;
  const band = (index: number, shape: (polygon: Point[]) => Point[]): DxfBand => ({
    color: colors[index]!,
    paths: polygons.map((p) => closedPath(shape(p))).filter((p): p is Point[] => p !== null),
  });
  if (gradient.kind === 'radial') {
    const rim = half - half / DXF_GRADIENT_INSET;
    const disc = (r: number): Point[] =>
      Array.from({ length: 64 }, (_, i) => toDxf(applyMatrix(m, [r * Math.cos((i * Math.PI) / 32), r * Math.sin((i * Math.PI) / 32)])));
    const rings = cuts.map((t, i) => band(i, (p) => clipConvex(p, disc(t * rim))));
    return [...rings, band(cuts.length, (p) => p)].filter((b) => b.paths.length > 0);
  }
  const axis: Point = [unit[0] / scale, unit[1] / scale];
  const length = 2 * half * scale;
  const inset = length / (2 * DXF_GRADIENT_INSET);
  const centre = origin[0] * axis[0] + origin[1] * axis[1];
  // Eixo na horizontal ou na vertical: o corte cai na grade de twips do arquivo, como no original.
  const snap = (d: number): number => {
    for (const k of [0, 1] as const) {
      if (Math.abs(axis[k]) > 1 - 1e-9) return (Math.round(origin[k] + d * axis[k]) - origin[k]) / axis[k];
    }
    return d;
  };
  const at = cuts.map((t) => snap(-length / 2 + inset + t * (length - 2 * inset)));
  const along0 = (d: number): number => centre + d;
  const slab = (lo: number | null, hi: number | null) => (p: Point[]): Point[] => {
    let out = p;
    if (lo !== null) out = clipHalfPlane(out, axis, along0(lo));
    if (hi !== null) out = clipHalfPlane(out, [-axis[0], -axis[1]], -along0(hi));
    return out;
  };
  return colors.map((_, i) => band(i, slab(i === 0 ? null : at[i - 1]!, i === at.length ? null : at[i]!))).filter((b) => b.paths.length > 0);
}
