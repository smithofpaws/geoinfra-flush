// Gap Size do Paint Bucket: achar as passagens mais estreitas que o limite e fechá-las com arestas retas sem traço.
// Regras como o original: a largura da
// passagem é a distância entre as linhas centrais dos dois traços, medida em pixels de tela (então depende do zoom),
// e a aresta de fechamento liga os pontos mais próximos dos dois traços. TypeScript puro e imutável.

import {
  closestPoint,
  hullBox,
  intersect,
  lineSeg,
  pointAt,
  quantizeHalfTwip,
  samePoint,
  splitMany,
  tangentAt,
  type Box,
  type Point,
  type Segment,
} from './geometry';
// Só o tipo: toolOptions → eraser → paint → gaps não pode virar um ciclo em tempo de execução.
import type { GapSize } from './toolOptions';
import { buildEdgeIndex, fillAt, pointKey, type Edge, type Shape } from './shape';

/** Largura (exclusiva) da passagem que cada opção fecha, em pixels de tela. */
export const GAP_LIMIT_PX: Readonly<Record<GapSize, number>> = { none: 0, small: 2, medium: 6, large: 10 };

/** A largura no desenho: GAP_LIMIT_PX[gap] × pixel (pixel = tamanho de um pixel de tela em pixels do desenho, 1 / zoom). */
export function gapWidth(gap: GapSize, pixel: number): number {
  return GAP_LIMIT_PX[gap] * pixel;
}

/** Uma ponta de fechamento: o ponto (grade de meio twip) e onde cai na forma de entrada (aresta e parâmetro; t 0 ou 1 = vértice). */
export interface GapEnd {
  point: Point;
  edge: number;
  t: number;
}

/** Aresta reta sem traço que fecha uma passagem mais estreita que a largura. */
export interface GapClosure {
  a: GapEnd;
  b: GapEnd;
}

/** Só absorve o erro de ponto flutuante na comparação com a largura (61,1 − 59,1 = 2,0000000000000036). */
const EPS = 1e-6;
/** Distância mínima de uma passagem: abaixo disso os dois traços se tocam. */
const MIN_GAP = 1e-9;
/** Quanto andar pelo traço de um vértice para ver se a distância ao outro traço cai (px). */
const STEP = 1e-3;
/** Folga da comparação "não chega mais perto". */
const PLATEAU = 1e-9;
/** Um cruzamento a menos disso da ponta do fechamento é a própria ponta (px). */
const END_TOL = 1e-3;

/** Grade uniforme de caixas: `near` devolve os ids cujas células tocam a caixa pedida (sem repetir). */
class BoxGrid {
  private readonly cells = new Map<number, number[]>();
  private readonly big: number[] = [];
  private readonly all: number[] = [];
  private seen = new Uint32Array(0);
  private clock = 0;

  constructor(private readonly cell: number, private readonly minX: number, private readonly minY: number) {}

  /** Uma grade vazia com a mesma origem e outro tamanho de célula (para os fechamentos, que são curtos). */
  sibling(cell: number): BoxGrid {
    return new BoxGrid(cell, this.minX, this.minY);
  }

  /** A grade com uma caixa por id (o índice na lista). */
  static of(boxes: readonly Box[], cell: number): BoxGrid {
    let minX = 0;
    let minY = 0;
    for (const b of boxes) [minX, minY] = [Math.min(minX, b.minX), Math.min(minY, b.minY)];
    const grid = new BoxGrid(cell, minX, minY);
    boxes.forEach((b, i) => grid.insert(i, b));
    return grid;
  }

  private range(b: Box): [number, number, number, number] {
    return [
      Math.floor((b.minX - this.minX) / this.cell),
      Math.floor((b.maxX - this.minX) / this.cell),
      Math.floor((b.minY - this.minY) / this.cell),
      Math.floor((b.maxY - this.minY) / this.cell),
    ];
  }

  private static key(x: number, y: number): number {
    return (x + 1e6) * 4e6 + (y + 1e6);
  }

  insert(id: number, b: Box): void {
    if (id >= this.seen.length) {
      const grown = new Uint32Array(Math.max(id + 1, this.seen.length * 2));
      grown.set(this.seen);
      this.seen = grown;
    }
    this.all.push(id);
    const [x0, x1, y0, y1] = this.range(b);
    // Uma caixa gigante (curva ou reta muito longa) não vai para milhares de células: é sempre candidata.
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 1024) {
      this.big.push(id);
      return;
    }
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        const key = BoxGrid.key(x, y);
        const list = this.cells.get(key);
        if (list) list.push(id);
        else this.cells.set(key, [id]);
      }
    }
  }

  near(b: Box): number[] {
    const [x0, x1, y0, y1] = this.range(b);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 4096) return [...this.all];
    const out: number[] = [];
    const clock = ++this.clock;
    for (const id of this.big) {
      this.seen[id] = clock;
      out.push(id);
    }
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        for (const id of this.cells.get(BoxGrid.key(x, y)) ?? []) {
          if (this.seen[id] === clock) continue;
          this.seen[id] = clock;
          out.push(id);
        }
      }
    }
    return out;
  }
}

const grow = (b: Box, r: number): Box => ({ minX: b.minX - r, minY: b.minY - r, maxX: b.maxX + r, maxY: b.maxY + r });

/** Distância do ponto à caixa (0 dentro dela). */
function pointBoxDistance(p: Point, b: Box): number {
  return Math.hypot(Math.max(b.minX - p[0], 0, p[0] - b.maxX), Math.max(b.minY - p[1], 0, p[1] - b.maxY));
}

/** Distância entre duas caixas (0 se se tocam). */
function boxDistance(p: Box, q: Box): number {
  return Math.hypot(Math.max(p.minX - q.maxX, 0, q.minX - p.maxX), Math.max(p.minY - q.maxY, 0, q.minY - p.maxY));
}

/**
 * `closestPoint`, ou null quando a aresta com certeza está a `limit` ou mais de `p`. Numa curva, amostras e o limite de
 * velocidade (|B'| <= 2 · maior lado do polígono de controle) dão um piso da distância sem a busca fina, que é cara: a maioria
 * das arestas perto de um vértice não passa do piso (primeiro com 9 amostras, depois com 33).
 */
function closestWithin(s: Segment, p: Point, limit: number): ReturnType<typeof closestPoint> | null {
  if (!s.line) {
    const speed = 2 * Math.max(Math.hypot(s.c[0] - s.a[0], s.c[1] - s.a[1]), Math.hypot(s.b[0] - s.c[0], s.b[1] - s.c[1]));
    let nearest = Infinity;
    let at = 0;
    for (const n of [8, 32]) {
      nearest = Infinity;
      for (let i = 0; i <= n; i++) {
        const q = pointAt(s, i / n);
        const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
        if (d < nearest) [nearest, at] = [d, i / n];
      }
      if (nearest - speed / (2 * n) >= limit) return null;
    }
    // O mais próximo é uma ponta e a distância só cresce andando para dentro: é a ponta (o caso comum de arestas vizinhas de uma
    // cadeia), sem a busca fina.
    if (at === 0 || at === 1) {
      const end = at === 0 ? s.a : s.b;
      const inward = at === 0 ? tangentAt(s, 0) : [-tangentAt(s, 1)[0], -tangentAt(s, 1)[1]];
      if ((end[0] - p[0]) * inward[0] + (end[1] - p[1]) * inward[1] >= 0) return { t: at, point: end, distance: nearest };
    }
  }
  return closestPoint(s, p);
}

interface Vertex {
  key: string;
  point: Point;
  /** Arestas que terminam aqui e em que ponta (0 = a, 1 = b). */
  edges: { edge: number; end: 0 | 1 }[];
}

/** O ponto a `STEP` px da ponta `end` da aresta, andando por ela. */
function stepAlong(s: Segment, end: 0 | 1): Point {
  const d = tangentAt(s, end);
  const m = Math.hypot(d[0], d[1]);
  const dt = Math.min(0.5, m > 1e-9 ? STEP / m : STEP);
  return pointAt(s, end === 0 ? dt : 1 - dt);
}

/** Candidato: as duas pontas (já na ordem estável) e os pontos exatos, antes de ir para a grade de meio twip. */
interface Candidate {
  a: GapEnd;
  b: GapEnd;
  exact: readonly [Point, Point];
  length: number;
}

const pointOrder = (p: Point, q: Point): number => p[0] - q[0] || p[1] - q[1];
const gridKey = (p: Point): string => `${Math.round(p[0] * 40)},${Math.round(p[1] * 40)}`;

/**
 * Curva `a` contra reta `b` longe de vértices: a distância com sinal até a reta de `b` é quadrática em s; o ponto crítico
 * (derivada linear) onde a curva mais se aproxima da reta e cujo pé cai dentro de `b` é o mínimo local.
 */
function curveLineApproach(a: Segment, b: Segment): { s: number; u: number; pa: Point; pb: Point; d: number } | null {
  const dir: Point = [b.b[0] - b.a[0], b.b[1] - b.a[1]];
  const len2 = dir[0] * dir[0] + dir[1] * dir[1];
  if (len2 < 1e-18) return null;
  const len = Math.sqrt(len2);
  const signed = (p: Point) => ((p[0] - b.a[0]) * dir[1] - (p[1] - b.a[1]) * dir[0]) / len;
  const [f0, f1, f2] = [signed(a.a), signed(a.c), signed(a.b)];
  const den = f0 - 2 * f1 + f2;
  if (Math.abs(den) < 1e-12) return null;
  const s = (f0 - f1) / den;
  if (!(s > 1e-6 && s < 1 - 1e-6)) return null;
  const pa = pointAt(a, s);
  const fs = signed(pa);
  // Mínimo de |f|: o extremo tem o mesmo sinal da curvatura (se for o máximo de |f| é o ponto mais longe da reta).
  if (fs * den <= 0) return null;
  const u = ((pa[0] - b.a[0]) * dir[0] + (pa[1] - b.a[1]) * dir[1]) / len2;
  if (!(u > 1e-9 && u < 1 - 1e-9)) return null;
  return { s, u, pa, pb: [b.a[0] + dir[0] * u, b.a[1] + dir[1] * u], d: Math.abs(fs) };
}

/**
 * Curva contra curva: mínimos locais estritos de |A(s) − B(t)| no interior de (0, 1)². Sementes numa grade de amostras e
 * refinamento por Newton com passo reduzido; só vale onde a hessiana é positiva (plateau, como arcos concêntricos, não vale).
 */
function curveCurveApproaches(a: Segment, b: Segment, limit: number): { s: number; t: number; pa: Point; pb: Point; d: number }[] {
  const N = 8;
  const pa = Array.from({ length: N + 1 }, (_, i) => pointAt(a, i / N));
  const pb = Array.from({ length: N + 1 }, (_, j) => pointAt(b, j / N));
  const dist2 = pa.map((p) => pb.map((q) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2));
  // Quanto a amostra pode estar acima do mínimo verdadeiro: meio passo de cada curva, com o limite de velocidade |B'| <= 2 · maior
  // lado do polígono de controle.
  const speed = (s: Segment) => 2 * Math.max(Math.hypot(s.c[0] - s.a[0], s.c[1] - s.a[1]), Math.hypot(s.b[0] - s.c[0], s.b[1] - s.c[1]));
  const slack = (speed(a) + speed(b)) / (2 * N);
  const out: { s: number; t: number; pa: Point; pb: Point; d: number }[] = [];
  const ddA: Point = [2 * (a.a[0] - 2 * a.c[0] + a.b[0]), 2 * (a.a[1] - 2 * a.c[1] + a.b[1])];
  const ddB: Point = [2 * (b.a[0] - 2 * b.c[0] + b.b[0]), 2 * (b.a[1] - 2 * b.c[1] + b.b[1])];
  const value = (s: number, t: number) => {
    const p = pointAt(a, s);
    const q = pointAt(b, t);
    return (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2;
  };
  for (let i = 0; i <= N; i++) {
    for (let j = 0; j <= N; j++) {
      const here = dist2[i]![j]!;
      if (Math.sqrt(here) >= limit + slack) continue;
      let lowest = true;
      for (let di = -1; di <= 1 && lowest; di++) {
        for (let dj = -1; dj <= 1; dj++) {
          const v = dist2[i + di]?.[j + dj];
          if ((di !== 0 || dj !== 0) && v !== undefined && v < here) {
            lowest = false;
            break;
          }
        }
      }
      if (!lowest) continue;
      let s = i / N;
      let t = j / N;
      let onEdge = 0;
      for (let it = 0; it < 60; it++) {
        const p = pointAt(a, s);
        const q = pointAt(b, t);
        const r: Point = [p[0] - q[0], p[1] - q[1]];
        const da = tangentAt(a, s);
        const db = tangentAt(b, t);
        const g: Point = [r[0] * da[0] + r[1] * da[1], -(r[0] * db[0] + r[1] * db[1])];
        const hss = da[0] * da[0] + da[1] * da[1] + r[0] * ddA[0] + r[1] * ddA[1];
        const hst = -(da[0] * db[0] + da[1] * db[1]);
        const htt = db[0] * db[0] + db[1] * db[1] - (r[0] * ddB[0] + r[1] * ddB[1]);
        const det = hss * htt - hst * hst;
        // Newton onde a hessiana é positiva; senão desce pelo gradiente, com o passo na escala da curvatura.
        const scale = Math.max(Math.abs(hss), Math.abs(htt), 1e-9);
        let step: Point = hss > 0 && det > 1e-12 ? [-(htt * g[0] - hst * g[1]) / det, -(-hst * g[0] + hss * g[1]) / det] : [-g[0] / scale, -g[1] / scale];
        const before = value(s, t);
        let accepted = false;
        for (let h = 0; h < 12; h++) {
          const ns = Math.min(1, Math.max(0, s + step[0]));
          const nt = Math.min(1, Math.max(0, t + step[1]));
          if (value(ns, nt) <= before) {
            [s, t] = [ns, nt];
            accepted = true;
            break;
          }
          step = [step[0] / 2, step[1] / 2];
        }
        if (!accepted || Math.abs(step[0]) + Math.abs(step[1]) < 1e-13) break;
        // Encostou na ponta de uma das curvas e ficou: o mínimo não é interior (é um vértice, que os candidatos de vértice cobrem).
        onEdge = s <= 0 || s >= 1 || t <= 0 || t >= 1 ? onEdge + 1 : 0;
        if (onEdge >= 3) break;
      }
      if (!(s > 1e-6 && s < 1 - 1e-6 && t > 1e-6 && t < 1 - 1e-6)) continue;
      const p = pointAt(a, s);
      const q = pointAt(b, t);
      const r: Point = [p[0] - q[0], p[1] - q[1]];
      const da = tangentAt(a, s);
      const db = tangentAt(b, t);
      const hss = da[0] * da[0] + da[1] * da[1] + r[0] * ddA[0] + r[1] * ddA[1];
      const hst = -(da[0] * db[0] + da[1] * db[1]);
      const htt = db[0] * db[0] + db[1] * db[1] - (r[0] * ddB[0] + r[1] * ddB[1]);
      const grad = Math.hypot(r[0] * da[0] + r[1] * da[1], r[0] * db[0] + r[1] * db[1]);
      const d = Math.hypot(r[0], r[1]);
      // Estrito: hessiana positiva com folga e gradiente nulo (senão é plateau ou a busca não chegou).
      if (!(hss > 1e-9 && htt > 1e-9 && hss * htt - hst * hst > 1e-9 * (hss * htt)) || grad > 1e-6 * Math.max(1, d)) continue;
      if (out.some((o) => Math.abs(o.s - s) < 1e-4 && Math.abs(o.t - t) < 1e-4)) continue;
      out.push({ s, t, pa: p, pb: q, d });
    }
  }
  return out;
}

/**
 * Todos os fechamentos de `shape` para passagens mais estreitas que `width` (pixels do desenho), sem repetição,
 * sem cruzar arestas nem uns aos outros, em ordem estável (comprimento, depois coordenadas). [] se width <= 0.
 *
 * Uma passagem é um par de pontos, um de cada traço, que fica a menos de `width` um do outro e é um mínimo local da
 * distância: andando pelo traço do vértice para os dois lados não se chega mais perto do outro traço (um trecho paralelo
 * vale, uma cunha que converge não). Pontas soltas, cantos abertos, falhas em T e o encontro de uma curva com uma reta
 * saem todos dessa mesma conta. Assume forma limpa (saída de `mergeShapes`/`cleanupShape`).
 */
export function gapClosures(shape: Shape, width: number): GapClosure[] {
  if (!(width > 0) || shape.edges.length === 0) return [];
  const limit = width - EPS;
  const edges = shape.edges;
  const boxes = edges.map((e) => hullBox(e.seg));
  const extent = boxes.reduce((m, b) => Math.max(m, b.maxX - b.minX, b.maxY - b.minY), 0);
  const grid = BoxGrid.of(boxes, Math.max(width, extent / 256, 1e-3));
  const keyA = edges.map((e) => pointKey(e.seg.a));
  const keyB = edges.map((e) => pointKey(e.seg.b));
  const touches = (edge: number, key: string) => keyA[edge] === key || keyB[edge] === key;

  const vertices = new Map<string, Vertex>();
  edges.forEach((e, edge) => {
    for (const end of [0, 1] as const) {
      const key = end === 0 ? keyA[edge]! : keyB[edge]!;
      const v = vertices.get(key) ?? { key, point: end === 0 ? e.seg.a : e.seg.b, edges: [] };
      v.edges.push({ edge, end });
      vertices.set(key, v);
    }
  });
  const vertexEnd = (v: Vertex): GapEnd => ({ point: v.point, edge: v.edges[0]!.edge, t: v.edges[0]!.end });

  const found = new Map<string, Candidate>();
  const add = (a: GapEnd, exactA: Point, b: GapEnd, exactB: Point) => {
    if (samePoint(a.point, b.point)) return;
    const swap = pointOrder(a.point, b.point) > 0;
    const [first, second] = swap ? [b, a] : [a, b];
    const exact: readonly [Point, Point] = swap ? [exactB, exactA] : [exactA, exactB];
    const key = `${gridKey(first.point)}|${gridKey(second.point)}`;
    if (found.has(key)) return;
    found.set(key, { a: first, b: second, exact, length: Math.hypot(second.point[0] - first.point[0], second.point[1] - first.point[1]) });
  };
  /** A ponta no ponto `p` (exato) da aresta: vértice se `t` é 0 ou 1, senão ponto de meio twip. */
  const endOn = (edge: number, t: number, p: Point): [GapEnd, Point] => {
    if (t === 0 || t === 1) {
      const v = vertices.get(t === 0 ? keyA[edge]! : keyB[edge]!)!;
      return [vertexEnd(v), v.point];
    }
    return [{ point: quantizeHalfTwip(p), edge, t }, p];
  };

  // Candidatos de vértice: um vértice contra uma aresta que não o toca.
  for (const v of vertices.values()) {
    for (const bi of grid.near(grow({ minX: v.point[0], minY: v.point[1], maxX: v.point[0], maxY: v.point[1] }, width))) {
      if (touches(bi, v.key) || pointBoxDistance(v.point, boxes[bi]!) >= limit) continue;
      const seg = edges[bi]!.seg;
      const c = closestWithin(seg, v.point, limit);
      if (!c || !(c.distance > MIN_GAP && c.distance < limit)) continue;
      // Andar pelos traços do vértice não pode chegar mais perto da outra aresta.
      if (v.edges.some(({ edge, end }) => closestPoint(seg, stepAlong(edges[edge]!.seg, end)).distance < c.distance - PLATEAU)) continue;
      // Se o mais próximo é o vértice w da outra aresta, andar pelos traços de w também não chega mais perto de v.
      if (c.t === 0 || c.t === 1) {
        const w = vertices.get(c.t === 0 ? keyA[bi]! : keyB[bi]!)!;
        if (w.edges.some(({ edge, end }) => {
          const p = stepAlong(edges[edge]!.seg, end);
          return Math.hypot(p[0] - v.point[0], p[1] - v.point[1]) < c.distance - PLATEAU;
        })) continue;
      }
      const [end, exact] = endOn(bi, c.t, c.point);
      add(vertexEnd(v), v.point, end, exact);
    }
  }

  // Candidatos de curva: o encontro mais próximo no meio das arestas (sem vértice no ponto mais próximo).
  edges.forEach((ea, ai) => {
    if (ea.seg.line) return;
    for (const bi of grid.near(grow(boxes[ai]!, width))) {
      if (bi === ai || boxDistance(boxes[ai]!, boxes[bi]!) >= limit) continue;
      const eb = edges[bi]!;
      if (!eb.seg.line && bi < ai) continue;
      if (keyA[ai] === keyA[bi] || keyA[ai] === keyB[bi] || keyB[ai] === keyA[bi] || keyB[ai] === keyB[bi]) continue;
      if (eb.seg.line) {
        const r = curveLineApproach(ea.seg, eb.seg);
        if (r && r.d > MIN_GAP && r.d < limit) {
          const [ca, xa] = endOn(ai, r.s, r.pa);
          const [cb, xb] = endOn(bi, r.u, r.pb);
          add(ca, xa, cb, xb);
        }
      } else {
        for (const r of curveCurveApproaches(ea.seg, eb.seg, limit)) {
          if (!(r.d > MIN_GAP && r.d < limit)) continue;
          const [ca, xa] = endOn(ai, r.s, r.pa);
          const [cb, xb] = endOn(bi, r.t, r.pb);
          add(ca, xa, cb, xb);
        }
      }
    }
  });

  // Fora os que cruzam ou encostam numa aresta fora das próprias pontas.
  const isEnd = (c: Candidate, p: Point) => samePoint(p, c.exact[0], END_TOL) || samePoint(p, c.exact[1], END_TOL);
  const crossesEdge = (c: Candidate): boolean => {
    const seg = lineSeg(c.exact[0], c.exact[1]);
    const box = hullBox(seg);
    return grid.near(grow(box, 1e-6)).some((i) => intersect(seg, edges[i]!.seg).some((h) => !isEnd(c, h.point)));
  };
  const viable = [...found.values()].filter((c) => !crossesEdge(c));

  // Entre dois que se cruzam (ou se tocam fora das pontas) fica o mais curto; o empate vai para a ordem estável.
  viable.sort(
    (x, y) =>
      (Math.abs(x.length - y.length) > 1e-9 ? x.length - y.length : 0) ||
      pointOrder(x.a.point, y.a.point) ||
      pointOrder(x.b.point, y.b.point),
  );
  const kept: Candidate[] = [];
  const keptGrid = grid.sibling(Math.max(2 * width, 1e-3));
  const conflict = (x: Candidate, y: Candidate) =>
    intersect(lineSeg(x.exact[0], x.exact[1]), lineSeg(y.exact[0], y.exact[1])).some((h) => !(isEnd(x, h.point) && isEnd(y, h.point)));
  for (const c of viable) {
    const box = grow(hullBox(lineSeg(c.exact[0], c.exact[1])), 1e-6);
    if (keptGrid.near(box).some((k) => conflict(kept[k]!, c))) continue;
    keptGrid.insert(kept.length, box);
    kept.push(c);
  }
  return kept.map(({ a, b }) => ({ a, b }));
}

/**
 * `shape` com os fechamentos inseridos: cada aresta atingida dividida nas pontas (`splitMany` com o ponto da ponta
 * como junção e o t do ponto mais próximo: controles exatos, como `splitAt`), os pedaços com traço, lados e `run`
 * da aresta de origem; cada fechamento como `lineSeg(a.point, b.point)` sem traço, com o preenchimento de onde
 * está (`fillAt(shape, meio)`) dos dois lados. `closureEdges[i]` = índice da aresta do fechamento i no resultado.
 * **Não limpa** (um fechamento sem cor dos dois lados sumiria no `cleanupShape`).
 *
 * O fechamento não cruza aresta nenhuma (`gapClosures`), então fica dentro de uma região só da forma de entrada e um
 * preenchimento serve para os dois lados.
 */
export function insertClosures(shape: Shape, closures: readonly GapClosure[]): { shape: Shape; closureEdges: number[] } {
  const cuts = new Map<number, { t: number; point: Point }[]>();
  for (const closure of closures) {
    for (const end of [closure.a, closure.b]) {
      if (end.t <= 0 || end.t >= 1) continue;
      const list = cuts.get(end.edge) ?? [];
      list.push({ t: end.t, point: end.point });
      cuts.set(end.edge, list);
    }
  }
  const edges: Edge[] = [];
  shape.edges.forEach((e, i) => {
    const edgeCuts = cuts.get(i);
    if (!edgeCuts) {
      edges.push(e);
      return;
    }
    for (const piece of splitMany(e.seg, edgeCuts)) edges.push({ ...e, seg: piece.seg });
  });
  const index = closures.length ? buildEdgeIndex(shape) : undefined;
  const closureEdges = closures.map((closure) => {
    const seg = lineSeg(closure.a.point, closure.b.point);
    const fill = fillAt(shape, pointAt(seg, 0.5), index);
    return edges.push({ seg, left: fill, right: fill, stroke: null }) - 1;
  });
  return { shape: { edges }, closureEdges };
}
