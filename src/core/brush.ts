// Brush: as pontas (forma e tamanho), a área que a pincelada varre, o Smoothing e os cinco Brush Modes.
//. Nada aqui conhece o ponteiro nem o zoom, a não ser pelo `pixel` (1 / zoom) que mede a ponta em pixels
// de tela. Mesmo papel que `eraser.ts` tem para a Eraser.

import type { Matrix } from './affine';
import { fitClosedQuadratics } from './curvefit';
import { BRUSH_SIZES, averagePath, resample } from './freehand';
import { convexHull, distanceToSegment, intersect, lineSeg, quantize, type Point, type Segment } from './geometry';
import { fitDrawnPaints } from './gradientPlace';
import type { FrameContent } from './document';
import { addDrawingObject } from './drawingObject';
import { hasShapeParts, type FrameEdit, type FrameSelection } from './group';
import { regionLocator } from './paint';
import { unionOfLoops } from './planar';
import { commitSelection, type LiftedSelection } from './selection';
import { buildEdgeIndex, fillAt, joinCollinear, loopArea, mergeShapes, ovalShape, sameFill, type Edge, type Fill, type Shape } from './shape';
import { chosenFills, remainingSelection, rewriteInSweep, type SweepRules } from './sweep';
import type { BrushMode, BrushShape } from './toolOptions';

/** As opções do Brush (área Options e Properties): preferência do programa, fora do documento e do Desfazer. */
export interface BrushOptions {
  mode: BrushMode;
  shape: BrushShape;
  /** Maior dimensão da ponta em pixels de tela: um de BRUSH_SIZES. */
  size: number;
  /** Smoothing do Properties, inteiro de 0 a 100. */
  smoothing: number;
}

/** O estado do original: Paint Normal, redonda, 2º tamanho, Smoothing 50. */
export const DEFAULT_BRUSH_OPTIONS: BrushOptions = { mode: 'normal', shape: 'round', size: BRUSH_SIZES[1], smoothing: 50 };

/** A ponta: forma do menu Brush Shape e maior dimensão em pixels de tela. */
export interface BrushTip {
  shape: BrushShape;
  size: number;
}

/**
 * Largura × altura da ponta em pixels de tela, com L = `size` (como no original). Elipses e retângulos têm o
 * lado fino em 3/8 de L; a quadrada é L × L; as três diagonais têm altura L e largura 3/4, 1 e 4/3 de L (a 3ª passa de L).
 */
export function tipBox(tip: BrushTip): [number, number] {
  const L = tip.size;
  const thin = (3 * L) / 8;
  switch (tip.shape) {
    case 'round':
    case 'square':
    case 'diagonal45':
      return [L, L];
    case 'tallEllipse':
    case 'tallRectangle':
      return [thin, L];
    case 'wideEllipse':
    case 'wideRectangle':
      return [L, thin];
    case 'steepDiagonal':
      return [(3 * L) / 4, L];
    case 'shallowDiagonal':
      return [(4 * L) / 3, L];
  }
}

/** Lados do polígono inscrito que faz as vezes do círculo e das elipses no rastro e no cursor (a varredura e as marcas de um clique usam a elipse exata). */
export const ROUND_TIP_SIDES = 32;

/**
 * Contorno da ponta centrado na origem, em pixels do desenho (tamanho × pixel), sentido horário na tela. Redonda e elipses: polígono regular
 * inscrito de `ROUND_TIP_SIDES` lados; quadrada e retângulos: 4 cantos; diagonais: paralelogramo de baixo-esquerda para cima-direita com
 * espessura horizontal L/8 (a fatia fina que o original pinta, ~i/4 px).
 */
export function tipPolygon(tip: BrushTip, pixel: number): Point[] {
  return tipOutline(tip, pixel, tip.size / 8);
}

/** `tipPolygon` com a espessura horizontal da fatia das diagonais dada (`slant`, em pixels de tela); as outras pontas não a usam. */
function tipOutline(tip: BrushTip, pixel: number, slant: number): Point[] {
  const [w, h] = tipBox(tip);
  const [hw, hh] = [(w * pixel) / 2, (h * pixel) / 2];
  switch (tip.shape) {
    case 'round':
    case 'tallEllipse':
    case 'wideEllipse':
      return Array.from({ length: ROUND_TIP_SIDES }, (_, k): Point => {
        const angle = (2 * Math.PI * k) / ROUND_TIP_SIDES;
        return [Math.cos(angle) * hw, Math.sin(angle) * hh];
      });
    case 'square':
    case 'tallRectangle':
    case 'wideRectangle':
      return [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]];
    case 'steepDiagonal':
    case 'diagonal45':
    case 'shallowDiagonal': {
      const t = slant * pixel;
      // O lado de cima para a direita, a ponta de cima-direita, o lado de baixo para a esquerda e a ponta de baixo-esquerda: horário na tela.
      return [[hw - t, -hh], [hw, -hh], [-hw + t, hh], [-hw, hh]];
    }
  }
}

/**
 * Para cada par de pontos seguidos de `spine`, o fecho convexo das duas cópias de `polygon` (a soma de Minkowski do trecho com a ponta); um
 * ponto só dá a própria ponta. Pontos sem arredondar: quem monta forma quantiza. Usado por brushSweep nas pontas de cantos e pelo rastro do StageArea.
 */
export function sweepHulls(spine: readonly Point[], polygon: readonly Point[]): Point[][] {
  const at = (c: Point): Point[] => polygon.map((p): Point => [p[0] + c[0], p[1] + c[1]]);
  if (spine.length === 1) return [convexHull(at(spine[0]!))];
  return spine.slice(1).map((p, i) => convexHull([...at(spine[i]!), ...at(p)]));
}

/**
 * Como a pincelada é ajustada (o Smoothing do Properties; medidas em pixels de tela, que a varredura multiplica pelo `pixel`). O caminho do
 * mouse é reamostrado a cada `step` e suavizado por uma média móvel de `average` amostras de cada lado; o contorno da região varrida vira
 * quadráticas com erro até `centreTol` (a tolerância do ajuste, `curvefit.ts`). De 75 em diante `sideTol` entra: a tolerância sobe e cada
 * lado do contorno se ajusta por si, então a largura da pincelada passa a variar (o original faz isso com Smoothing 75 e 100).
 */
export interface SmoothingFit {
  /** Passo da reamostragem do caminho. */
  step: number;
  /** Raio, em amostras, da média móvel do caminho antes do ajuste (0 = sem média). */
  average: number;
  /** Tolerância do ajuste das curvas do contorno (0 = o contorno da varredura quase sem simplificar). */
  centreTol: number;
  /** null: só `centreTol` vale; número: a tolerância dos lados, que vale quando passa de `centreTol` (75 e 100). */
  sideTol: number | null;
}

/** Os cinco Smoothing como o original (`smoothing`) afinados pelos testes; entre eles, interpolação linear. */
const FIT_TABLE: readonly { at: number; step: number; average: number; centreTol: number; sideTol: number | null }[] = [
  { at: 0, step: 1, average: 0, centreTol: 0, sideTol: null },
  { at: 25, step: 1, average: 0, centreTol: 0.05, sideTol: null },
  { at: 50, step: 1, average: 0, centreTol: 0.6, sideTol: null },
  { at: 75, step: 1, average: 0, centreTol: 0.6, sideTol: 2 },
  { at: 100, step: 1, average: 2, centreTol: 0.6, sideTol: 3 },
];

/**
 * O ajuste do contorno para um valor de Smoothing (medidas em pixels de tela). Até 50 só o caminho central é ajustado e a largura fica
 * constante; de 75 em diante os dois lados do contorno se ajustam cada um por si (`sideTol`), que entre 50 e 75 cresce a partir de 0.
 * Fora de 0..100 vale a ponta mais próxima.
 */
export function smoothingFit(smoothing: number): SmoothingFit {
  const v = Math.min(100, Math.max(0, smoothing));
  const hi = Math.max(1, FIT_TABLE.findIndex((row) => row.at >= v));
  const [a, b] = [FIT_TABLE[hi - 1]!, FIT_TABLE[hi]!];
  const t = (v - a.at) / (b.at - a.at);
  const mix = (x: number, y: number) => x + (y - x) * t;
  // Antes de 75 os lados saem do centro; de 50 a 75 o ajuste por lado entra, partindo de zero.
  const sideTol = b.sideTol === null ? null : mix(a.sideTol ?? 0, b.sideTol);
  return { step: mix(a.step, b.step), average: mix(a.average, b.average), centreTol: mix(a.centreTol, b.centreTol), sideTol };
}

/** Texto do campo Smoothing: inteiro arredondado e limitado a 0..100; vazio ou não numérico → null (o valor fica). */
export function parseSmoothing(text: string): number | null {
  const t = text.trim();
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(t)) return null;
  return Math.min(100, Math.max(0, Math.round(Number(t))));
}

// ---------- A área varrida ----------

const apart = (p: Point, q: Point) => Math.hypot(p[0] - q[0], p[1] - q[1]);

/** Laço fechado de retas pelos pontos, em sentido horário na tela (área positiva), como o `unionOfLoops` pede. */
function polygonLoop(points: readonly Point[]): Segment[] {
  const loop = points.map((p, i) => lineSeg(p, points[(i + 1) % points.length]!));
  return loopArea(loop) > 0 ? loop : [...loop].reverse().map((s) => lineSeg(s.b, s.a));
}

/**
 * O laço de retas pelos pontos NA ORDEM RECEBIDA, sem reorientar: os laços de `sweptContours` já vêm com a região à direita (os de fora no
 * sentido horário, os buracos no anti-horário), e `polygonLoop` inverteria o buraco e o preencheria (o miolo de um traçado que se fecha). Pontos
 * que a grade de twips põe no mesmo lugar do vizinho saem; sem três pontos distintos não há laço.
 */
function orderedLoop(points: readonly Point[]): Segment[] {
  const q: Point[] = [];
  for (const p of points.map(quantize)) if (!q.length || apart(q.at(-1)!, p) > 0) q.push(p);
  if (q.length > 1 && apart(q.at(-1)!, q[0]!) === 0) q.pop();
  return q.length < 3 ? [] : q.map((p, i) => lineSeg(p, q[(i + 1) % q.length]!));
}

/**
 * Douglas-Peucker com a distância ao SEGMENTO entre as pontas do trecho, não ao prolongamento da reta (o `simplifyPath` do Pencil): num caminho
 * de ida e volta pela mesma linha o ponto de virada fica sobre o prolongamento e saía, e a pincelada perdia a ida (o original
 * pinta a ida inteira). Local do Brush; o Pencil e a Eraser seguem com o `simplifyPath`.
 */
function simplifySpine(points: readonly Point[], tol: number): Point[] {
  if (points.length <= 2) return [...points];
  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = keep[points.length - 1] = true;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop()!;
    const chord = lineSeg(points[i]!, points[j]!);
    let worst = -1;
    let worstDist = tol;
    for (let k = i + 1; k < j; k++) {
      const d = distanceToSegment(chord, points[k]!);
      if (d > worstDist) [worst, worstDist] = [k, d];
    }
    if (worst < 0) continue;
    keep[worst] = true;
    stack.push([i, worst], [worst, j]);
  }
  return points.filter((_, k) => keep[k]);
}

/** A marca de um clique: o oval exato da ponta (8 quadráticas) na redonda e nas elipses, o polígono de retas nas outras. */
function clickMark(centre: Point, tip: BrushTip, fill: Fill, pixel: number): Shape | null {
  const [w, h] = tipBox(tip);
  let loop: Segment[];
  if (tip.shape === 'round' || tip.shape === 'tallEllipse' || tip.shape === 'wideEllipse') {
    const [hw, hh] = [(w * pixel) / 2, (h * pixel) / 2];
    loop = ovalShape({ left: centre[0] - hw, top: centre[1] - hh, right: centre[0] + hw, bottom: centre[1] + hh }, null, null).edges.map((e) => e.seg);
  } else loop = polygonLoop(tipPolygon(tip, pixel).map((p): Point => quantize([p[0] + centre[0], p[1] + centre[1]])));
  const shape = unionOfLoops([loop], fill);
  return shape.edges.length ? shape : null;
}

/** O passo da grade do marching squares, em pixels de tela: 1/8 da parte mais fina da ponta, entre 0,25 (cantos e fios) e 0,5 (pinceladas grossas, onde ele pesa). */
const sweepGrid = (tip: BrushTip) => Math.min(0.5, Math.max(0.25, thinSide(tip) / 8));

/** Uma parte da varredura (a ponta ao longo de um trecho do caminho): a caixa que ela cobre e a margem de dentro de cada ponto (positiva dentro). */
interface SweepPart {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  margin: (x: number, y: number) => number;
}

/**
 * As partes da varredura de `tip` ao longo de `spine`. Redonda e elipses: a ponta é uma elipse, a varredura dela ao longo de um trecho é, com
 * o desenho esticado para a elipse virar círculo, o que fica a menos de um raio do trecho; a margem é 1 menos essa distância (na escala do
 * desenho de volta), exata e sem polígono de 32 lados. As outras pontas: o fecho convexo da ponta nas duas pontas do trecho (`sweepHulls`),
 * com a margem de cada ponto até a aresta mais próxima (a menor das distâncias com sinal às arestas).
 */
function sweepParts(spine: readonly Point[], tip: BrushTip, polygon: readonly Point[], pixel: number): SweepPart[] {
  if (tip.shape === 'round' || tip.shape === 'tallEllipse' || tip.shape === 'wideEllipse') {
    const [w, h] = tipBox(tip);
    const [rx, ry] = [(w * pixel) / 2, (h * pixel) / 2];
    const scale = (rx + ry) / 2;
    const segments = spine.length === 1 ? [[spine[0]!, spine[0]!] as const] : spine.slice(1).map((p, i) => [spine[i]!, p] as const);
    return segments.map(([a, b]) => {
      const [ax, ay, dx, dy] = [a[0] / rx, a[1] / ry, (b[0] - a[0]) / rx, (b[1] - a[1]) / ry];
      const dd = dx * dx + dy * dy;
      return {
        minX: Math.min(a[0], b[0]) - rx,
        maxX: Math.max(a[0], b[0]) + rx,
        minY: Math.min(a[1], b[1]) - ry,
        maxY: Math.max(a[1], b[1]) + ry,
        margin: (x, y) => {
          const [px, py] = [x / rx - ax, y / ry - ay];
          const t = dd === 0 ? 0 : Math.min(1, Math.max(0, (px * dx + py * dy) / dd));
          return (1 - Math.hypot(px - dx * t, py - dy * t)) * scale;
        },
      };
    });
  }
  return sweepHulls(spine, polygon)
    .filter((hull) => hull.length >= 3)
    .map((hull) => {
      const edges = hull.flatMap((a, k) => {
        const b = hull[(k + 1) % hull.length]!;
        const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
        const len = Math.hypot(dx, dy);
        return len > 1e-12 ? [{ x: a[0], y: a[1], nx: -dy / len, ny: dx / len }] : [];
      });
      const hx = hull.map((p) => p[0]);
      const hy = hull.map((p) => p[1]);
      return {
        minX: hx.reduce((m, v) => Math.min(m, v), Infinity),
        maxX: hx.reduce((m, v) => Math.max(m, v), -Infinity),
        minY: hy.reduce((m, v) => Math.min(m, v), Infinity),
        maxY: hy.reduce((m, v) => Math.max(m, v), -Infinity),
        margin: (x, y) => {
          let inside = Infinity;
          for (const e of edges) inside = Math.min(inside, e.nx * (x - e.x) + e.ny * (y - e.y));
          return inside;
        },
      };
    });
}

/** Lado dos blocos de nós da grade da margem. */
const TILE = 64;

/**
 * A margem de cada nó da grade (o maior valor entre as partes), guardada em blocos de TILE × TILE que só existem onde alguma parte chegou:
 * uma pincelada comprida e fina não paga a caixa inteira dela. Fora dos blocos, e onde nada chegou, vale `outside` (negativo).
 */
class MarginField {
  private readonly tiles = new Map<number, Float32Array>();
  private lastKey = -1;
  private last: Float32Array | undefined;

  constructor(readonly outside: number) {}

  private tile(i: number, j: number, create: boolean): Float32Array | undefined {
    const key = (j >> 6) * 1_000_000 + (i >> 6);
    if (key === this.lastKey) return this.last;
    let tile = this.tiles.get(key);
    if (!tile && create) {
      tile = new Float32Array(TILE * TILE).fill(-Infinity);
      this.tiles.set(key, tile);
    }
    this.lastKey = key;
    this.last = tile;
    return tile;
  }

  get(i: number, j: number): number {
    const v = this.tile(i, j, false)?.[(j & 63) * TILE + (i & 63)];
    return v === undefined || v === -Infinity ? this.outside : v;
  }

  /** O nó passa a valer o maior entre o que valia e `value`. */
  raise(i: number, j: number, value: number): void {
    const tile = this.tile(i, j, true)!;
    const at = (j & 63) * TILE + (i & 63);
    if (value > tile[at]!) tile[at] = value;
  }

  /** Os nós de margem positiva (dentro). */
  positives(): [number, number][] {
    const out: [number, number][] = [];
    for (const [key, tile] of this.tiles) {
      const [ti, tj] = [key % 1_000_000, Math.floor(key / 1_000_000)];
      for (let k = 0; k < tile.length; k++) if (tile[k]! > 0) out.push([ti * TILE + (k % TILE), tj * TILE + Math.floor(k / TILE)]);
    }
    return out;
  }
}

/**
 * Os contornos da região varrida (a união das `parts`), por marching squares sobre a margem de dentro: em cada nó da grade vale o maior valor
 * entre as partes, que é linear em cada borda reta, então o cruzamento de cada aresta da grade sai exato nelas. Devolve laços fechados,
 * sempre com a região à direita (os de fora no sentido horário na tela e os buracos no anti-horário), sem cruzamentos nem pontas de largura
 * zero: a união de muitos polígonos que se encostam em arestas quase paralelas não se resolve de forma estável por interseção de arestas.
 */
function sweptContours(parts: readonly SweepPart[], h: number): Point[][] {
  if (!parts.length) return [];
  // A grade começa fora da região e deslocada por frações irracionais do passo: as bordas retas dos fechos (nos eixos, a 45°, na quadrada e nos
  // retângulos) nunca caem exatamente sobre uma linha da grade, onde o valor zero daria dentro e fora ao acaso. Nem a soma nem a diferença
  // das duas defasagens pode ser racional (1/φ² + 1/φ³ = 1/φ e 1/φ² − 1/φ³ = 1/φ⁴): com 0,382 e 0,618 a soma dava 1 e as bordas a 45° para
  // cima à direita caíam todas sobre nós da grade.
  const [ox, oy] = [parts.reduce((m, p) => Math.min(m, p.minX), Infinity) - 3 * h + h * 0.3819660113, parts.reduce((m, p) => Math.min(m, p.minY), Infinity) - 3 * h + h * 0.2360679775];
  const field = new MarginField(-2 * h);
  for (const part of parts) {
    const [i0, i1] = [Math.floor((part.minX - h - ox) / h), Math.ceil((part.maxX + h - ox) / h)];
    const [j0, j1] = [Math.floor((part.minY - h - oy) / h), Math.ceil((part.maxY + h - oy) / h)];
    for (let j = j0; j <= j1; j++) {
      const y = oy + j * h;
      for (let i = i0; i <= i1; i++) field.raise(i, j, part.margin(ox + i * h, y));
    }
  }
  const g = (i: number, j: number) => field.get(i, j);
  const at = (i: number, j: number): Point => [ox + i * h, oy + j * h];
  const width = 1_000_000;
  // Cruzamento de uma aresta da grade a partir do nó (i, j): a horizontal vai para a direita, a vertical para baixo; o id é único por aresta.
  const cross = (i: number, j: number, horizontal: boolean): Crossing => {
    const [i2, j2] = horizontal ? [i + 1, j] : [i, j + 1];
    const [ga, gb] = [g(i, j), g(i2, j2)];
    const t = ga / (ga - gb);
    const [a, b] = [at(i, j), at(i2, j2)];
    return { id: 2 * (j * width + i) + (horizontal ? 0 : 1), p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t] };
  };
  const pieces: Piece[] = [];
  // As células com cantos dos dois lados da borda: cada uma toca algum nó de dentro.
  const cells = new Set<number>();
  for (const [i, j] of field.positives()) {
    for (const [ci, cj] of [[i, j], [i - 1, j], [i, j - 1], [i - 1, j - 1]] as const) {
      const signs = [g(ci, cj) > 0, g(ci + 1, cj) > 0, g(ci + 1, cj + 1) > 0, g(ci, cj + 1) > 0];
      if (signs.some(Boolean) && !signs.every(Boolean)) cells.add(cj * width + ci);
    }
  }
  const sides = ['top', 'right', 'bottom', 'left'] as const;
  for (const key of cells) {
    const [i, j] = [key % width, Math.floor(key / width)];
    const corners = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]] as const; // tl, tr, br, bl
    const inside = corners.map(([ci, cj]) => g(ci, cj) > 0) as [boolean, boolean, boolean, boolean];
    const [tl, tr, br, bl] = inside;
    const edge = { top: () => cross(i, j, true), right: () => cross(i + 1, j, false), bottom: () => cross(i, j + 1, true), left: () => cross(i, j, false) };
    // O pedaço entre dois cruzamentos, orientado com a região à direita. Os cantos 0 a 3 (tl, tr, br, bl) e as arestas 0 a 3 (top, right, bottom,
    // left) vão no sentido horário na tela, e a aresta k vai do canto k ao k+1. `corner` é um dos cantos que o pedaço separa dos outros, `arrive`
    // o cruzamento da aresta que chega a ele e `leave` o da que sai dele: o laço formado pelo pedaço e pelo perímetro da célula entre os dois
    // cruzamentos é horário, então o canto fica à direita de `leave` → `arrive` (dentro da região, o pedaço vai nesse sentido; fora, no
    // contrário). A ordem vem das bandeiras e das arestas, não de um produto vetorial: com os dois cruzamentos no mesmo ponto (ou o canto em
    // cima do pedaço) o produto dá zero e o sentido saía ao acaso.
    const piece = (corner: number, arrive: Crossing, leave: Crossing): void => {
      const [first, second] = inside[corner]! ? [leave, arrive] : [arrive, leave];
      pieces.push({ from: first.id, to: second.id, a: first.p, b: second.p });
    };
    const crossed = [tl !== tr ? 0 : -1, tr !== br ? 1 : -1, bl !== br ? 2 : -1, tl !== bl ? 3 : -1].filter((k) => k >= 0);
    if (crossed.length === 2) {
      // Os cantos entre a primeira e a segunda aresta cruzada (no sentido horário) ficam de um lado do pedaço e os outros do outro.
      const [ea, eb] = crossed as [number, number];
      piece((ea + 1) % 4, edge[sides[ea]!](), edge[sides[eb]!]());
      continue;
    }
    // Sela (dois cantos opostos dentro): o centro decide se eles se ligam, cortando os dois cantos de fora, ou ficam isolados.
    const joined = (g(i, j) + g(i + 1, j) + g(i + 1, j + 1) + g(i, j + 1)) / 4 > 0;
    if (tl === joined) {
      piece(0, edge.left(), edge.top());
      piece(2, edge.right(), edge.bottom());
    } else {
      piece(1, edge.top(), edge.right());
      piece(3, edge.bottom(), edge.left());
    }
  }
  const byFrom = new Map(pieces.map((pc) => [pc.from, pc] as const));
  const used = new Set<Piece>();
  const loops: Point[][] = [];
  for (const start of pieces) {
    if (used.has(start)) continue;
    const loop: Point[] = [];
    let cur: Piece | undefined = start;
    while (cur && !used.has(cur)) {
      used.add(cur);
      // Um pedaço de comprimento zero (dois cruzamentos no mesmo ponto) liga os ids sem repetir o ponto no laço.
      if (!loop.length || apart(loop.at(-1)!, cur.a) > 1e-12) loop.push(cur.a);
      cur = byFrom.get(cur.to);
    }
    if (loop.length >= 3) loops.push(loop);
  }
  return loops;
}

/** Um cruzamento de aresta da grade (id único) e onde ele cai; e um pedaço de contorno entre dois cruzamentos. */
interface Crossing {
  id: number;
  p: Point;
}
interface Piece {
  from: number;
  to: number;
  a: Point;
  b: Point;
}

/** O laço como arestas com a região à direita (os laços de `sweptContours` já vêm assim). */
function loopEdges(loop: readonly Segment[], fill: Fill): Edge[] {
  return loop.map((seg) => ({ seg, left: null, right: fill, stroke: null }));
}

/**
 * Tolerância com que o caminho é simplificado antes de virar fechos da ponta, em pixels de tela. É só para poupar fechos: o ajuste do Smoothing
 * é o das curvas do contorno, e simplificar o caminho aqui o afastaria do original (medido: 0,58 com 0,1 contra 0,72 com 1, a quadrada).
 */
const SPINE_TOLERANCE = 0.1;

/** Distância entre os pontos de um laço antes do ajuste de curvas, em pixels de tela, e a das retas do Smoothing 0. */
const FIT_SPACING = 0.5;
const RAW_FIT_SPACING = 1;

/** O laço com pontos a cada `step` ao longo dele (sem repetir o primeiro no fim). */
function resampleClosed(loop: readonly Point[], step: number): Point[] {
  const out = resample([...loop, loop[0]!], step);
  if (out.length > 1 && apart(out.at(-1)!, out[0]!) < 1e-9) out.pop();
  return out;
}

/** Alguma aresta cruza ou encosta numa que não é vizinha dela? */
function selfCrosses(loop: readonly Segment[]): boolean {
  const n = loop.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (intersect(loop[i]!, loop[j]!).length) return true;
    }
  }
  return false;
}

/**
 * A varredura de um caminho contínuo é uma região só: os laços de fora menores que o maior são pedaços que a grade soltou das pontas
 * finas (a ponta afilada das diagonais) e saem, e buracos de poucos pixels de tela quadrados são frestas da grade, não furos.
 */
function withoutFragments(loops: Point[][], pixel: number): Point[][] {
  const area = (loop: Point[]) => loop.reduce((sum, p, k) => sum + (p[0] * loop[(k + 1) % loop.length]![1] - loop[(k + 1) % loop.length]![0] * p[1]), 0) / 2;
  const areas = loops.map(area);
  const main = Math.max(...areas);
  return loops.filter((_, k) => (areas[k]! > 0 ? areas[k] === main : -areas[k]! >= MIN_HOLE_AREA * pixel * pixel));
}

/** O menor buraco que fica numa pincelada, em pixels de tela quadrados. */
const MIN_HOLE_AREA = 4;

/** Até que fração do perímetro de um contorno a tolerância do ajuste pode chegar. */
const PERIMETER_FRACTION = 0.008;

/** Até que fração da parte mais fina da ponta a tolerância do ajuste pode chegar. */
const THIN_TIP_FRACTION = 0.5;

/**
 * Espessura horizontal mínima da fatia das diagonais numa varredura, em pixels de tela. A fatia do tamanho 1 (L/8 = 0,25 px) varrida ao longo
 * dela mesma é um fio de 0,2 px, mais fino que a grade do contorno; o original não deixa a pincelada ficar mais fina que ~0,5 px (
 * S1: 0,45 a 0,7 px no ponto mais fino), então só as pontas pequenas mudam (L/8 abaixo disso).
 */
const MIN_SLICE_SLANT = 0.8;

/** A parte mais fina da ponta em pixels de tela: o lado menor da caixa; nas diagonais, a espessura horizontal da fatia. */
function thinSide(tip: BrushTip): number {
  if (tip.shape === 'steepDiagonal' || tip.shape === 'diagonal45' || tip.shape === 'shallowDiagonal') return Math.max(tip.size / 8, MIN_SLICE_SLANT);
  return Math.min(...tipBox(tip));
}

/**
 * A região que a ponta varre ao longo do caminho, de qualquer forma: o caminho é reamostrado a cada `fit.step` e suavizado pela média de
 * `fit.average` amostras (só para poupar partes, depois, a simplificação de SPINE_TOLERANCE); os contornos da região saem de `sweptContours` e
 * cada um é refeito em quadráticas com erro limitado pelo Smoothing, guardando os cantos (`fitClosedQuadratics`). Se o ajuste faz um laço se
 * cruzar, tenta de novo com metade da tolerância e, no fim, fica com o polígono do contorno. A regra exata do ajuste do original não é
 * reproduzível: diferença aceita do original.
 */
function sweepShape(path: readonly Point[], tip: BrushTip, fit: SmoothingFit, fill: Fill, pixel: number): Shape | null {
  const dense = averagePath(resample([...path], fit.step * pixel), Math.round(fit.average));
  const spine = simplifySpine(dense, SPINE_TOLERANCE * pixel).filter((p, i, all) => i === 0 || apart(p, all[i - 1]!) > 0.05);
  const polygon = tipOutline(tip, pixel, Math.max(tip.size / 8, MIN_SLICE_SLANT));
  const loops = withoutFragments(sweptContours(sweepParts(spine, tip, polygon, pixel), sweepGrid(tip) * pixel), pixel);
  const tol = Math.min(Math.max(fit.centreTol, fit.sideTol ?? 0) * pixel, THIN_TIP_FRACTION * thinSide(tip) * pixel);
  // Com Smoothing 0 o original segue o contorno quase amostra por amostra (419 arestas na S): uma reta por pixel de contorno, sem curva nenhuma.
  const spacing = (tol <= 0 ? RAW_FIT_SPACING : FIT_SPACING) * pixel;
  // A janela das tangentes e dos cantos (em pontos) não passa de uma volta de uma ponta pequena: com a ponta de 2 px, 2 px de cada lado é ela toda.
  const window = Math.max(2, Math.min(4, Math.round(thinSide(tip) / (2 * (spacing / pixel)))));
  const fitted = loops.map((points) => {
    const dense = resampleClosed(points, spacing);
    if (tol <= 0) return orderedLoop(dense);
    // Um contorno pequeno (a marca de um arraste de 3 px) não aguenta a tolerância de uma S: o erro vale uma fração do perímetro dele.
    const perimeter = dense.reduce((sum, p, i) => sum + apart(p, dense[(i + 1) % dense.length]!), 0);
    for (let t = Math.min(tol, PERIMETER_FRACTION * perimeter); t > 0.01 * pixel; t /= 2) {
      const loop = fitClosedQuadratics(dense, t, window);
      if (loop.length >= 3 && !selfCrosses(loop)) return loop;
    }
    return orderedLoop(points);
  });
  const shape = joinCollinear({ edges: fitted.flatMap((loop) => loopEdges(loop, fill)) });
  return shape.edges.length ? shape : null;
}

/**
 * A área que a pincelada pinta: forma fechada com `fill` do lado de dentro, sem traço. `path` em coordenadas do desenho; `pixel` = 1 / zoom
 * (o tamanho da ponta é de tela). null quando não há o que pintar: caminho vazio, ou clique (todos os pontos a menos de 0,5 px de tela do
 * primeiro) com a ponta de maior dimensão ≤ 2 px de tela.
 *
 * - Clique: a própria ponta (redonda e elipses como `ovalShape`, 8 quadráticas; as outras como polígono de retas).
 * - Qualquer ponta, a redonda também: o contorno da região varrida (grade de marching squares sobre os fechos da ponta ao longo do caminho
 *   reamostrado e com média), refeito em quadráticas com erro limitado pelo Smoothing (`smoothingFit`) guardando os cantos.
 * Pontos e controles das arestas na grade de twips (como os do original). Não muda nada do que recebe.
 */
export function brushSweep(path: readonly Point[], tip: BrushTip, smoothing: number, fill: Fill, pixel: number, lock?: Matrix): Shape | null {
  const first = path[0];
  if (!first) return null;
  if (path.every((p) => apart(p, first) < 0.5 * pixel)) {
    const mark = Math.max(...tipBox(tip)) <= 2 ? null : clickMark(first, tip, fill, pixel);
    return mark && fitDrawnPaints(mark, { lock, brush: true });
  }
  const swept = sweepShape(path, tip, smoothingFit(smoothing), fill, pixel);
  return swept && fitDrawnPaints(swept, { lock, brush: true });
}

// ---------- Os modos ----------

/**
 * Paint Fills, Behind e Inside sobre `shape`, dentro de `sweep` (resultado de brushSweep), com `fill`. Os traços nunca mudam (ficam
 * inteiros, divididos onde a borda da faixa os cruza). `start` = primeiro ponto da pincelada (só o Inside usa, com `regionLocator` do
 * desenho de antes). null = nada pintado. Não muda `shape`.
 * - fills: todo lado dentro da faixa recebe `fill` (preenchimentos e vazio; a tinta vai até a linha central de cada traço).
 * - behind: só os lados vazios dentro da faixa.
 * - inside: só os lados dentro da faixa cuja região é a de `start` ('outside' = o vazio de fora).
 */
export function paintArea(shape: Shape, sweep: Shape, mode: 'fills' | 'behind' | 'inside', start: Point, fill: Fill): Shape | null {
  const paint = (current: Fill | null) => (sameFill(current, fill) ? current : fill);
  // Só o Brush devolve inteira a aresta que a passada corta sem mudar nada (restoreUntouched): é o que o original faz aqui, e a Eraser não.
  const rules = (side: SweepRules['side']): SweepRules => ({ side, stroke: () => false, restoreUntouched: true });
  if (mode === 'fills') return rewriteInSweep(shape, sweep, rules((_, current) => paint(current)));
  if (mode === 'behind') return rewriteInSweep(shape, sweep, rules((_, current) => (current ? current : fill)));
  // Inside: a região de partida vem do desenho de antes (o vazio de fora é a região 'outside').
  const locate = regionLocator(shape);
  const from = locate(start);
  return rewriteInSweep(shape, sweep, rules((sample, current) => (locate(sample) === from ? paint(current) : current)));
}

/**
 * Paint Selection: pinta com `fill` só os lados dentro de `sweep` que estão no preenchimento selecionado (o que a seleção mostra,
 * `floatingAtOffset`: seleção movida pinta onde aparece). Devolve a seleção nova, parada, cujo `original` é o desenho inteiro já pintado e
 * cujas partes são o que sobrou do preenchimento selecionado (fora da faixa) mais os traços que estavam selecionados; a tinta nova não
 * entra. null = nada pintado. Não muda `sel`.
 */
export function paintSelectedFills(sel: LiftedSelection, sweep: Shape, fill: Fill): LiftedSelection | null {
  const chosen = chosenFills(sel);
  const painted = rewriteInSweep(commitSelection(sel), sweep, {
    side: (sample, current) => (chosen.has(sample) && !sameFill(current, fill) ? fill : current),
    stroke: () => false,
    restoreUntouched: true,
  });
  if (!painted) return null;
  const swept = buildEdgeIndex(sweep);
  return remainingSelection(painted, chosen.shape, (p) => fillAt(sweep, p, swept) !== null);
}

/** O que a pincelada fez com o quadro; `drawingObject` diz se nasceu um Drawing Object (nome do passo no History). */
export interface BrushStrokeEdit extends FrameEdit {
  drawingObject: boolean;
  /** O preenchimento da passada (com a matriz posta): o Lock Fill guarda a matriz dele. */
  fill: Fill;
}

/**
 * Uma pincelada inteira sobre o conteúdo do quadro (ou do grupo editado), como o App a aplica ao soltar o botão. `sel` = a seleção no mesmo
 * quadro (null se não houver). `pixel` = 1 / zoom. null = nada muda (nenhum passo de Desfazer, a seleção fica como estava).
 * - normal, objectDrawing: a parte solta selecionada é fundida onde está e a pincelada vira um Drawing Object novo por cima
 *   (`addDrawingObject`), selecionado; drawingObject: true.
 * - normal: base = desenho solto com a parte solta selecionada fundida; shape = mergeShapes(base, sweep); seleção null.
 * - fills, behind, inside: base como no normal; shape = paintArea(...); seleção null (Object Drawing ignorado: pintam no desenho solto).
 * - selection: sem parte solta selecionada → null; senão paintSelectedFills(sel.lifted, ...) e a seleção fica { lifted, groups: sel.groups }.
 *   Object Drawing ignorado.
 * Grupos e Drawing Objects do quadro não mudam. Não muda o que recebe.
 */
export function brushStroke(
  content: FrameContent,
  sel: FrameSelection | null,
  path: readonly Point[],
  options: BrushOptions,
  fill: Fill,
  pixel: number,
  objectDrawing: boolean,
  /** Lock Fill ligado: o gradiente da passada com esta matriz, como está. */
  lock?: Matrix,
): BrushStrokeEdit | null {
  const sweep = brushSweep(path, { shape: options.shape, size: options.size }, options.smoothing, fill, pixel, lock);
  if (!sweep) return null;
  // Os modos pintam com o Fill da própria passada (a matriz já ajustada), não com o da barra.
  fill = sweep.edges.find((e) => e.right)?.right ?? fill;
  const loose = sel && hasShapeParts(sel) ? sel.lifted : null;
  if (options.mode === 'selection') {
    if (!loose) return null;
    const lifted = paintSelectedFills(loose, sweep, fill);
    return lifted && { content: { shape: lifted.original, elements: content.elements }, selection: { lifted, groups: sel!.groups }, drawingObject: false, fill };
  }
  // A seleção solta é fundida onde está antes de tudo, como ao desenhar com qualquer ferramenta.
  const base = loose ? commitSelection(loose) : content.shape;
  if (options.mode === 'normal') {
    if (objectDrawing) {
      const edit = addDrawingObject({ shape: base, elements: content.elements }, sweep);
      return edit && { ...edit, drawingObject: true, fill };
    }
    return { content: { shape: mergeShapes(base, sweep), elements: content.elements }, selection: null, drawingObject: false, fill };
  }
  const painted = paintArea(base, sweep, options.mode, path[0]!, fill);
  return painted && { content: { shape: painted, elements: content.elements }, selection: null, drawingObject: false, fill };
}
