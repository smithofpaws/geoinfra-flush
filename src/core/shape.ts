// Formas no modelo do original: um conjunto de arestas, cada uma com o preenchimento de cada lado e um
// traço opcional. Não há "objetos" separados: regiões são implícitas nas arestas, e formas desenhadas
// por cima se fundem (mesma cor) ou recortam (cor diferente) as de baixo.

import { compose, translation, type Matrix } from './affine';
import type { BitmapRecolor } from './document';
import { translateCubic, type Cubic } from './cubic';
import { gridApply } from './fixedMatrix';
import type { CornerRadii } from './rectangleOptions';
import type { HatchedParams, RaggedParams, RoughKind, StippleParams } from './roughParams';
import { gradientLookKey, gradientKey, sameGradient, transformGradient, translateGradient, type Gradient } from './gradient';
import { closeSlivers, splitOverlaps } from './sliverRepair';
import { spendWork } from './workBudget';
import {
  areaTerm,
  crossingsAtY,
  curveSeg,
  halfDownTwips,
  hullBox,
  closestPoint,
  foldedMinima,
  isSpike,
  lineSeg,
  nearSameGeometry,
  pointAt,
  quantize,
  reverse,
  samePoint,
  sameGeometry,
  SNAP,
  snappedIntersect,
  segmentBounds,
  segmentLength,
  splitMany,
  tangentAt,
  translateSeg,
  type Box,
  type Piece,
  type Point,
  type Segment,
} from './geometry';

export interface Fill {
  /** "#rrggbb" ou "#rrggbbaa" (alfa < ff), canônica: minúscula e sem "ff" no fim. */
  color: string;
  /** Preenchimento com gradiente; ausente = cor sólida. Com gradiente, `color` é a do 1º ponteiro e só serve de amostra: a identidade é sameFill/paintKey. */
  gradient?: Gradient;
  /**
   * Só com `gradient` — a cor sólida que ficou no estilo quando o gradiente foi posto (a da barra naquele momento, como no original: o
   * painel Info a mostra sobre o gradiente). Canônica como `color`. Ausente = desconhecida (Info "-"); nunca com cor sólida nem `undefined`
   * explícito. NÃO faz parte da identidade (sameFill, paintKey e paintLook a ignoram).
   */
  solid?: string;
  /** Preenchimento de bitmap; com ele `color` é só a amostra transparente (BITMAP_FILL_SAMPLE). Nunca junto de `gradient`. */
  bitmap?: BitmapFill;
  /** Hachura; com ela `color` é a amostra HATCH_FILL_SAMPLE. Nunca junto de `gradient` nem de `bitmap`. */
  hatch?: HatchFill;
  /** Só para desenhar: os laços desta cor são pintados por par-ímpar (o quadro do meio de um Shape Tween dentro de um símbolo). Ausente = nonzero. Nunca no documento. */
  readonly evenOdd?: true;
}

/** A regra com que o preenchimento é pintado e recortado. */
export const fillRuleOf = (fill: Fill): 'nonzero' | 'evenodd' => (fill.evenOdd ? 'evenodd' : 'nonzero');

/** Preenchimento de bitmap. A matriz leva o pixel (u, v) do bitmap ao espaço da forma, em px (a 1:1 é a identidade). */
export interface BitmapFill {
  readonly mediaId: string;
  readonly matrix: Matrix;
  /** Não repetido (`bitmapIsClipped`): fora do bitmap a última linha e coluna se estendem. Ausente = ladrilhado; nunca `false`. */
  readonly clipped?: true;
  /** Só para desenhar (Color Effect de fora e esmaecido da edição no lugar), como BitmapRef.recolor: nunca no documento, no Desfazer nem no .nfl. */
  readonly recolor?: BitmapRecolor;
}

/** A `color` de um preenchimento de bitmap: transparente, o desenho das versões anteriores para quem ainda não conhece `Fill.bitmap`. */
export const BITMAP_FILL_SAMPLE = '#00000000';
export const bitmapFill = (b: BitmapFill): Fill => ({ color: BITMAP_FILL_SAMPLE, bitmap: b });

/** As hachuras prontas, na ordem da lista do painel Color. */
export type HatchPreset = 'diagonal' | 'diagonalReverse' | 'crosshatch' | 'horizontal' | 'vertical' | 'grid' | 'dots' | 'brick';
/** De onde vem o ladrilho: uma pronta ou um símbolo Hatch da Library. */
export type HatchSource = { readonly preset: HatchPreset } | { readonly symbolId: string };

/** Preenchimento de hachura (função do Flush). A matriz leva o espaço do símbolo (origem no registro) ao da forma, em px; nasce identidade. */
export interface HatchFill {
  readonly source: HatchSource;
  readonly matrix: Matrix;
  /** Só da pronta: a cor das linhas ("#rrggbb" ou "#rrggbbaa" canônica). Ausente na de símbolo; nunca `undefined` explícito. */
  readonly color?: string;
  /** Só para desenhar (Color Effect de fora e esmaecido), como BitmapFill.recolor: nunca no documento, no Desfazer nem no .nfl. */
  readonly recolor?: BitmapRecolor;
}

/** A `color` de um preenchimento de hachura: transparente, como a do bitmap (quem não conhece a hachura não pinta área sólida). */
export const HATCH_FILL_SAMPLE = BITMAP_FILL_SAMPLE;
export const hatchFill = (h: HatchFill): Fill => ({ color: HATCH_FILL_SAMPLE, hatch: h });

const sameMatrix = (m: Matrix, n: Matrix): boolean => m.a === n.a && m.b === n.b && m.c === n.c && m.d === n.d && m.tx === n.tx && m.ty === n.ty;

/** Mesmo item, matriz exata e repetição; o `recolor` (só de desenho) não conta. */
export function sameBitmapFill(a: BitmapFill | undefined, b: BitmapFill | undefined): boolean {
  if (a === b) return true;
  return a !== undefined && b !== undefined && a.mediaId === b.mediaId && a.clipped === b.clipped && sameMatrix(a.matrix, b.matrix);
}

export function sameHatchSource(a: HatchSource, b: HatchSource): boolean {
  if ('preset' in a) return 'preset' in b && a.preset === b.preset;
  return 'symbolId' in b && a.symbolId === b.symbolId;
}

/** Mesma fonte, matriz exata e cor; o `recolor` (só de desenho) não conta. */
export function sameHatchFill(a: HatchFill | undefined, b: HatchFill | undefined): boolean {
  if (a === b) return true;
  return a !== undefined && b !== undefined && a.color === b.color && sameHatchSource(a.source, b.source) && sameMatrix(a.matrix, b.matrix);
}

export type CapType = 'none' | 'round' | 'square';
export type JoinType = 'miter' | 'round' | 'bevel';

export interface Stroke {
  /** Como Fill.color: "#rrggbb" ou "#rrggbbaa" canônica. */
  color: string;
  /** Tinta em gradiente (a mesma regra de Fill.gradient). */
  gradient?: Gradient;
  /** Tinta em bitmap (a mesma regra de Fill.bitmap): `color` é a amostra BITMAP_FILL_SAMPLE. Nunca junto de `gradient`. */
  bitmap?: BitmapFill;
  thickness: number;
  /** Pontas e cantos; sem valor = os padrões do original (round, round, miter 3). */
  cap?: CapType;
  join?: JoinType;
  miterLimit?: number;
  /** Dashed ou Dotted. Ausente = Solid (o Hairline é o Solid de HAIRLINE_THICKNESS). Nunca `undefined` explícito. */
  pattern?: StrokePattern;
  /** Sharp corners: o padrão recomeça em cada aresta. Ausente = desligado; nunca `false`. */
  sharpCorners?: true;
  /** Scale; ausente = 'normal'. Só muda o desenho dentro de instância de símbolo. */
  scale?: Exclude<StrokeScale, 'normal'>;
  /** Hinting; ausente = desligado; nunca `false`. */
  hinting?: true;
}

/** O padrão de um traço Dashed ou Dotted, em pixels do palco a 100% ("pts" da janela), com decimais. */
export type StrokePattern =
  | { readonly kind: 'dashed'; readonly dash: number; readonly gap: number }
  | { readonly kind: 'dotted'; readonly space: number }
  /** Os três estilos aleatórios, com os parâmetros da janela. */
  | ({ readonly kind: 'ragged' } & RaggedParams)
  | ({ readonly kind: 'stipple' } & StippleParams)
  | ({ readonly kind: 'hatched' } & HatchedParams);
export type StrokeScale = 'normal' | 'horizontal' | 'vertical' | 'none';
export type StrokeStyleItem = 'hairline' | 'solid' | 'dashed' | 'dotted' | 'ragged' | 'stippled' | 'hatched';

/** O Hairline: Solid de 1 twip (o original lê 0,05). */
export const HAIRLINE_THICKNESS = 0.05;
export const strokeScale = (s: Stroke): StrokeScale => s.scale ?? 'normal';

/** O padrão é um dos três aleatórios (desenhado por roughStroke, não por strokeMarks). */
export function isRoughPattern(p: StrokePattern | undefined): p is Extract<StrokePattern, { kind: RoughKind }> {
  return p?.kind === 'ragged' || p?.kind === 'stipple' || p?.kind === 'hatched';
}

export function samePattern(a: StrokePattern | undefined, b: StrokePattern | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.kind !== b.kind) return false;
  const x = a as unknown as Record<string, unknown>;
  const y = b as unknown as Record<string, unknown>;
  const keys = Object.keys(x);
  return keys.length === Object.keys(y).length && keys.every((k) => x[k] === y[k]);
}

/** O item da lista Style de um traço: o do padrão ('stipple' é 'stippled' na lista); sem padrão, 'hairline' com HAIRLINE_THICKNESS, senão 'solid'. */
export function strokeStyleItem(s: Stroke): StrokeStyleItem {
  if (s.pattern) return s.pattern.kind === 'stipple' ? 'stippled' : s.pattern.kind;
  return s.thickness === HAIRLINE_THICKNESS ? 'hairline' : 'solid';
}

/**
 * O traço com o estilo trocado, normalizado (sem chave para Solid, Sharp corners desligado, Scale normal e Hinting
 * desligado), e o mesmo objeto quando nada muda. `style` só troca o que traz; `pattern: null` volta a Solid.
 */
export function withStrokeStyle(s: Stroke, style: { pattern?: StrokePattern | null; sharpCorners?: boolean; scale?: StrokeScale; hinting?: boolean }): Stroke {
  const { pattern: _p, sharpCorners: _c, scale: _s, hinting: _h, ...rest } = s;
  const pattern = style.pattern === undefined ? s.pattern : style.pattern ?? undefined;
  const sharp = style.sharpCorners === undefined ? !!s.sharpCorners : style.sharpCorners;
  const scale = style.scale === undefined ? strokeScale(s) : style.scale;
  const hint = style.hinting === undefined ? !!s.hinting : style.hinting;
  const next: Stroke = {
    ...rest,
    ...(pattern ? { pattern } : {}),
    ...(sharp ? { sharpCorners: true as const } : {}),
    ...(scale !== 'normal' ? { scale } : {}),
    ...(hint ? { hinting: true as const } : {}),
  };
  return sameStroke(next, s) ? s : next;
}

export const strokeCap = (s: Stroke): CapType => s.cap ?? 'round';
export const strokeJoin = (s: Stroke): JoinType => s.join ?? 'round';
export const strokeMiter = (s: Stroke) => s.miterLimit ?? 3;

/** Alças livres guardadas nas pontas de um trecho: `start` na ponta cubic[0], `end` na cubic[3]. Na grade de twips. */
export interface FreeHandles {
  readonly start?: Point;
  readonly end?: Point;
}

/**
 * Trecho cúbico de onde a aresta saiu (o original guarda um índice por aresta e uma cúbica por trecho).
 * Arestas do mesmo trecho compartilham o MESMO objeto (identidade = mesmo trecho). Imutável.
 */
export interface CubicRun {
  readonly cubic: Cubic;
  /**
   * Alça livre da Pen numa ponta do caminho: a alça de saída que nenhum segmento usa, por onde a Pen continua o caminho
   *. Ausente = nenhuma (sai de canto). Só vale enquanto aquela ponta do trecho é ponta do caminho.
   */
  readonly free?: FreeHandles;
}

/** Esquerda/direita no sentido de a para b, como visto na tela (y para baixo). */
export interface Edge {
  seg: Segment;
  left: Fill | null;
  right: Fill | null;
  stroke: Stroke | null;
  /** Ausente = a aresta é o próprio trecho (a cúbica é `cubicFromSegment(seg)`): formas por API, fusões, arquivos antigos. */
  run?: CubicRun;
}

export interface Shape {
  edges: Edge[];
}

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export const emptyShape = (): Shape => ({ edges: [] });

/** A alça livre levada por `g` ponto a ponto; a chave de uma ponta sem alça não aparece (nem como `undefined`). */
function mapFree(free: FreeHandles, g: (p: Point) => Point): FreeHandles {
  return { ...(free.start ? { start: g(free.start) } : {}), ...(free.end ? { end: g(free.end) } : {}) };
}

/**
 * Troca cada trecho por `f(trecho.cubic)`, mantendo a identidade: arestas que compartilhavam um trecho
 * continuam compartilhando o novo (um Map por chamada). Não mexe na geometria das arestas. `g`, se dado, leva
 * também as alças livres do trecho; sem `g` elas somem do trecho novo.
 */
export function mapRuns(shape: Shape, f: (c: Cubic) => Cubic, g?: (p: Point) => Point): Shape {
  const made = new Map<CubicRun, CubicRun>();
  const next = (r: CubicRun): CubicRun => {
    let n = made.get(r);
    if (!n) made.set(r, (n = r.free && g ? { cubic: f(r.cubic), free: mapFree(r.free, g) } : { cubic: f(r.cubic) }));
    return n;
  };
  return { edges: shape.edges.map((e) => (e.run ? { ...e, run: next(e.run) } : e)) };
}

/** A aresta sem trecho (o campo some, não fica `undefined`). */
export function withoutRun(e: Edge): Edge {
  if (!e.run) return e;
  const { run: _run, ...rest } = e;
  return rest;
}

/** Cor, gradiente, bitmap e hachura (com a matriz: o original não junta regiões de matrizes diferentes). */
export function sameFill(f: Fill | null, g: Fill | null): boolean {
  return f === g || (f !== null && g !== null && f.color === g.color && sameGradient(f.gradient, g.gradient) && sameBitmapFill(f.bitmap, g.bitmap) && sameHatchFill(f.hatch, g.hatch));
}

/** O preenchimento em gradiente `g`; `color` é a do 1º ponteiro (amostra); `solid` só entra quando dado. */
export const gradientFill = (g: Gradient, solid?: string): Fill => ({ color: g.stops[0]!.color, gradient: g, ...(solid ? { solid } : {}) });

/** A pintura (cor, gradiente ou bitmap) de um traço, como um Fill. */
export const strokePaintOf = (s: Stroke): Fill => (s.gradient ? { color: s.color, gradient: s.gradient } : s.bitmap ? { color: s.color, bitmap: s.bitmap } : { color: s.color });

/** O traço com a pintura trocada; a chave do que `paint` não tem some. */
export function withStrokePaint(s: Stroke, paint: Fill): Stroke {
  const { gradient: _old, bitmap: _tile, ...rest } = s;
  return { ...rest, color: paint.color, ...(paint.gradient ? { gradient: paint.gradient } : paint.bitmap ? { bitmap: paint.bitmap } : {}) };
}

const paintKeys = new WeakMap<Fill, string>();
const hatchSourceText = (s: HatchSource): string => ('preset' in s ? `p:${s.preset}` : `s:${s.symbolId}`);

/** Identidade de pintura com a matriz: a cor, "g:" + gradientKey, "b:" + item, matriz e repetição ou "h:" + fonte, matriz e cor. */
export function paintKey(p: Fill): string {
  if (!p.gradient && !p.bitmap && !p.hatch) return p.color;
  let k = paintKeys.get(p);
  if (k === undefined) {
    const b = p.bitmap;
    const h = p.hatch;
    paintKeys.set(
      p,
      (k = b
        ? `b:${b.mediaId}|${b.matrix.a},${b.matrix.b},${b.matrix.c},${b.matrix.d},${b.matrix.tx},${b.matrix.ty}|${b.clipped ? 'c' : 'r'}`
        : h
          ? `h:${hatchSourceText(h.source)}|${h.matrix.a},${h.matrix.b},${h.matrix.c},${h.matrix.d},${h.matrix.tx},${h.matrix.ty}|${h.color ?? ''}`
          : 'g:' + gradientKey(p.gradient!)),
    );
  }
  return k;
}

/** Aparência sem a matriz: a cor, "g:" + gradientLookKey, "b:" + item e repetição ou "h:" + fonte e cor. */
export const paintLook = (p: Fill): string =>
  p.bitmap ? `b:${p.bitmap.mediaId}|${p.bitmap.clipped ? 'c' : 'r'}` : p.hatch ? `h:${hatchSourceText(p.hatch.source)}|${p.hatch.color ?? ''}` : p.gradient ? 'g:' + gradientLookKey(p.gradient) : p.color;

function normalizeRect(r: Rect): Rect {
  return {
    left: Math.min(r.left, r.right),
    right: Math.max(r.left, r.right),
    top: Math.min(r.top, r.bottom),
    bottom: Math.max(r.top, r.bottom),
  };
}

/** Retângulo com 4 retas em sentido horário na tela, com o preenchimento à direita (como o original). */
export function rectangleShape(rect: Rect, fill: Fill | null, stroke: Stroke | null): Shape {
  const r = normalizeRect(rect);
  const corners: Point[] = [[r.left, r.top], [r.right, r.top], [r.right, r.bottom], [r.left, r.bottom]];
  const pts = corners.map(quantize);
  return {
    edges: pts.map((p, i) => ({ seg: lineSeg(p, pts[(i + 1) % 4]!), left: null, right: fill, stroke })),
  };
}

// Construção do oval do original, conferida ponto a ponto
// pontas a cada 45°, com sen 45° aproximado por 0,707, e controles no cruzamento
// das tangentes (tan 22,5°). As contas são em twips, e meios-twips são arredondados para baixo.
const S45 = 0.707;
const T22 = Math.tan(Math.PI / 8);
const OVAL_ANCHORS: Point[] = [[1, 0], [S45, S45], [0, 1], [-S45, S45], [-1, 0], [-S45, -S45], [0, -1], [S45, -S45]];
const OVAL_CONTROLS: Point[] = [[1, T22], [T22, 1], [-T22, 1], [-1, T22], [-1, -T22], [-T22, -1], [T22, -1], [1, -T22]];
const roundHalfDown = halfDownTwips;

/** Oval com 8 quadráticas, a partir da ponta direita, em sentido horário na tela. */
export function ovalShape(rect: Rect, fill: Fill | null, stroke: Stroke | null): Shape {
  const r = normalizeRect(rect);
  const cx = (r.left + r.right) * 10;
  const cy = (r.top + r.bottom) * 10;
  const rx = (r.right - r.left) * 10;
  const ry = (r.bottom - r.top) * 10;
  const at = ([ox, oy]: Point): Point => [roundHalfDown(cx + rx * ox) / 20, roundHalfDown(cy + ry * oy) / 20];
  const edges: Edge[] = OVAL_ANCHORS.map((anchor, i) => ({
    seg: curveSeg(at(anchor), at(OVAL_CONTROLS[i]!), at(OVAL_ANCHORS[(i + 1) % 8]!)),
    left: null,
    right: fill,
    stroke,
  }));
  return { edges };
}

export const ONE_CURVE_RADIUS_MAX = 20;

/** 1 ou 2 quadráticas num canto de raio ρ (> 0, já cortado) numa caixa de lado menor `minSide` (como o original). */
export function cornerCurveCount(rho: number, minSide: number): 1 | 2 {
  return rho <= ONE_CURVE_RADIUS_MAX && 3 * rho <= minSide ? 1 : 2;
}

/**
 * Retângulo da ferramenta Rectangle com raio por canto. `radii` em pixels do palco: um número vale para os
 * quatro; v > 0 é convexo, v < 0 côncavo com o centro no canto da caixa, 0 é reto; cada |v| é cortado em meio lado menor, canto a canto
 * (sem repartir entre vizinhos). Uma quadrática por canto quando ρ ≤ 20 e 3ρ ≤ lado menor (controle no canto, ou no ponto de dentro
 * quando côncavo), senão duas, partidas a 45° com a construção do ovalShape (pontas com 0,707, controles com tan 22,5°, meio twip
 * para baixo). Sentido horário na tela, preenchimento à direita; lados retos só com comprimento. Todos 0 = rectangleShape.
 */
export function roundedRectangleShape(rect: Rect, radii: CornerRadii | number, fill: Fill | null, stroke: Stroke | null): Shape {
  const r = normalizeRect(rect);
  const given: CornerRadii = typeof radii === 'number' ? { topLeft: radii, topRight: radii, bottomLeft: radii, bottomRight: radii } : radii;
  const minSide = Math.min(r.right - r.left, r.bottom - r.top);
  const cut = (v: number): number => Math.min(Math.abs(v), minSide / 2) * Math.sign(v);
  // Do canto de cima à direita em sentido horário; `first` = a ponta do círculo onde o arco convexo começa (índice de OVAL_ANCHORS).
  const corners = [
    { corner: [r.right, r.top] as Point, c: [-1, 1], first: 6, v: cut(given.topRight) },
    { corner: [r.right, r.bottom] as Point, c: [-1, -1], first: 0, v: cut(given.bottomRight) },
    { corner: [r.left, r.bottom] as Point, c: [1, -1], first: 2, v: cut(given.bottomLeft) },
    { corner: [r.left, r.top] as Point, c: [1, 1], first: 4, v: cut(given.topLeft) },
  ];
  if (corners.every((k) => k.v === 0)) return rectangleShape(rect, fill, stroke);
  const mod8 = (n: number): number => ((n % 8) + 8) % 8;
  const pieces = corners.map(({ corner, c, first, v }) => {
    const rho = Math.abs(v);
    if (rho === 0) {
      const p = quantize(corner);
      return { entry: p, exit: p, curves: [] as Segment[] };
    }
    // Convexo: centro para dentro da caixa; côncavo: o centro é o próprio canto e o arco corre ao contrário.
    const centre: Point = v > 0 ? [corner[0] + c[0]! * rho, corner[1] + c[1]! * rho] : corner;
    const at = ([ox, oy]: Point): Point => [roundHalfDown(centre[0] * 20 + rho * 20 * ox) / 20, roundHalfDown(centre[1] * 20 + rho * 20 * oy) / 20];
    const idx = v > 0 ? [first, first + 1, first + 2] : [first - 2, first - 3, first - 4];
    const [i0, i1, i2] = idx.map(mod8) as [number, number, number];
    const entry = at(OVAL_ANCHORS[i0]!);
    const exit = at(OVAL_ANCHORS[i2]!);
    if (cornerCurveCount(rho, minSide) === 1) {
      const sum: Point = [OVAL_ANCHORS[i0]![0] + OVAL_ANCHORS[i2]![0], OVAL_ANCHORS[i0]![1] + OVAL_ANCHORS[i2]![1]];
      return { entry, exit, curves: [curveSeg(entry, at(sum), exit)] };
    }
    const mid = at(OVAL_ANCHORS[i1]!);
    // O arco convexo usa o controle i de cada par (i, i+1); o côncavo percorre os mesmos pares de trás para a frente.
    const k0 = v > 0 ? i0 : i1;
    const k1 = v > 0 ? i1 : i2;
    return { entry, exit, curves: [curveSeg(entry, at(OVAL_CONTROLS[k0]!), mid), curveSeg(mid, at(OVAL_CONTROLS[k1]!), exit)] };
  });
  const edges: Edge[] = [];
  const add = (seg: Segment): void => void edges.push({ seg, left: null, right: fill, stroke });
  pieces.forEach((piece, i) => {
    for (const seg of piece.curves) add(seg);
    const next = pieces[(i + 1) % 4]!;
    if (!samePoint(piece.exit, next.entry)) add(lineSeg(piece.exit, next.entry));
  });
  return { edges };
}

export function lineShape(a: Point, b: Point, stroke: Stroke): Shape {
  return { edges: [{ seg: lineSeg(quantize(a), quantize(b)), left: null, right: null, stroke }] };
}

/**
 * Preenchimento no ponto p: lança um raio para a direita e olha de que lado da primeira aresta
 * atingida o ponto está. O raio é levemente deslocado em y para não passar exatamente por vértices,
 * que ficam sempre na grade de twips. Com duas arestas atingidas no mesmo lugar (a borda que vai e volta), a ordem entre elas não diz nada: aí conta o saldo de cada tinta no raio
 * inteiro; vale a da aresta mais próxima, se sobra saldo dela, senão a que sobrar, senão nada.
 */
export function fillAt(shape: Shape, p: Point, index?: EdgeIndex): Fill | null {
  const y = p[1] + 1.37e-6;
  let bestX = Infinity;
  let best: Fill | null = null;
  let tied = false;
  const candidates = index ? edgesNearY(index, shape, y) : shape.edges;
  spendWork(candidates.length);
  for (const e of candidates) {
    for (const t of crossingsAtY(e.seg, y)) {
      const x = pointAt(e.seg, t)[0];
      if (x <= p[0] || x > bestX + SAME_X) continue;
      const dy = tangentAt(e.seg, t)[1];
      if (dy === 0) continue;
      tied = x >= bestX - SAME_X;
      if (x >= bestX) continue;
      bestX = x;
      // Descendo na tela, o que fica a oeste (onde está p) é o lado direito da aresta.
      best = dy > 0 ? e.right : e.left;
    }
  }
  return tied ? fillByWinding(candidates, p, y, best) : best;
}

/** Dois encontros do raio a menos disto em x (px) são no mesmo lugar. */
const SAME_X = 1e-9;

function fillByWinding(candidates: readonly Edge[], p: Point, y: number, nearest: Fill | null): Fill | null {
  spendWork(candidates.length);
  const flow = new FillFlow();
  for (const e of candidates) {
    if (sameFill(e.left, e.right)) continue;
    for (const t of crossingsAtY(e.seg, y)) {
      const dy = pointAt(e.seg, t)[0] > p[0] ? tangentAt(e.seg, t)[1] : 0;
      if (dy !== 0) flow.add(e, dy > 0 ? 1 : -1);
    }
  }
  return nearest && flow.of(nearest) !== 0 ? nearest : flow.first((n) => n !== 0);
}

/** Arestas agrupadas por faixas horizontais, para os raios de `fillAt` não varrerem a forma inteira. */
export interface EdgeIndex {
  minY: number;
  band: number;
  bands: number[][];
}

export function buildEdgeIndex(shape: Shape): EdgeIndex {
  const boxes = shape.edges.map((e) => hullBox(e.seg));
  if (!boxes.length) return { minY: 0, band: 1, bands: [] };
  let minY = Infinity;
  let maxY = -Infinity;
  for (const b of boxes) [minY, maxY] = [Math.min(minY, b.minY), Math.max(maxY, b.maxY)];
  const count = Math.min(4096, Math.ceil(Math.sqrt(boxes.length) * 4));
  const band = Math.max((maxY - minY) / count, 1e-6);
  const bands: number[][] = Array.from({ length: count + 1 }, () => []);
  boxes.forEach((b, i) => {
    const last = Math.min(count, Math.floor((b.maxY - minY) / band));
    for (let k = Math.floor((b.minY - minY) / band); k <= last; k++) bands[k]!.push(i);
  });
  return { minY, band, bands };
}

function edgesNearY(index: EdgeIndex, shape: Shape, y: number): Edge[] {
  const k = Math.floor((y - index.minY) / index.band);
  return (index.bands[k] ?? []).map((i) => shape.edges[i]!);
}

const boxOf = (edges: Edge[]): Box | null =>
  edges.length
    ? edges.map((e) => hullBox(e.seg)).reduce((u, b) => ({
        minX: Math.min(u.minX, b.minX),
        minY: Math.min(u.minY, b.minY),
        maxX: Math.max(u.maxX, b.maxX),
        maxY: Math.max(u.maxY, b.maxY),
      }))
    : null;

const SIDE_EPS = 0.004;

/**
 * Pontos logo à esquerda e logo à direita do segmento no parâmetro t. As amostras são tiradas da curva
 * original, não do pedaço já arredondado para twips, para ficarem dos dois lados da curva verdadeira. `eps` é a distância até a
 * aresta: quem compara com OUTRA forma (a de antes de um corte na grade de twips) precisa de uma maior que o erro do arredondamento.
 */
export function sideSamples(s: Segment, t = 0.5, eps = SIDE_EPS): { mid: Point; left: Point; right: Point } {
  const mid = pointAt(s, t);
  const d = tangentAt(s, t);
  const len = Math.hypot(d[0], d[1]) || 1;
  const n: Point = [(d[1] / len) * eps, (-d[0] / len) * eps];
  return { mid, left: [mid[0] + n[0], mid[1] + n[1]], right: [mid[0] - n[0], mid[1] - n[1]] };
}

/** O preenchimento de cada lado de uma aresta. */
export interface Sides {
  left: Fill | null;
  right: Fill | null;
}

/**
 * O resultado de `mergePieces`: as arestas (antes de juntar retas) e, com o rastreio ligado, o que veio da forma nova. Os
 * índices valem para `edges`.
 */
interface MergedPieces {
  edges: Edge[];
  fills: Set<string>;
  strokes: Set<number>;
  keep: Set<number>;
}

/**
 * O parâmetro do corte em `point` (o cruzamento já na grade): numa curva, o do ponto dela mais perto de `point`, e não o do cruzamento exato (`t`). O ponto da grade é o
 * mesmo quando a fusão roda de novo sobre o próprio resultado, o cruzamento exato não (ele é calculado contra o pedaço já arredondado); com o parâmetro do ponto, o pedaço
 * cortado sai com o mesmo controle nas duas. Na reta o parâmetro só ordena os cortes. O corte que já está numa ponta (t 0 ou 1: arestas coincidentes, preenchimento
 * e traço sobre a mesma curva) fica onde está, sem a busca do ponto mais perto (a conta mais cara da fusão). Na curva que dobra, o ponto da grade fica perto dos dois ramos e
 * vale o do ramo de `t`: senão o corte da volta caía na ida, a volta ficava sem vértice e o preenchimento não fechava.
 */
export function cutParam(seg: Segment, point: Point, t: number, snap: number): number {
  if (seg.line || t <= 1e-9 || t >= 1 - 1e-9) return t;
  const near = closestPoint(seg, point);
  const fold = foldedMinima(seg, point);
  if (fold && near.t <= fold.turn !== t <= fold.turn) {
    const own = t <= fold.turn ? fold.first : fold.second;
    const q = pointAt(seg, own);
    return Math.hypot(q[0] - point[0], q[1] - point[1]) <= snap ? own : t;
  }
  return near.distance <= snap ? near.t : t;
}

/** Até onde (px) o cruzamento calculado de duas curvas pode parar do ponto em que elas se encontram. */
const CROSSING_ERROR = 1e-4;

/**
 * O ponto em que as duas arestas de um encontro são cortadas: o cruzamento novo vai para a grade de `crossing`, e o que já é um vértice de uma delas fica nele. O vértice não se
 * move; se fosse arredondado (o meio twip de um arquivo aberto ou do Distort numa fusão no twip), o corte da outra aresta cairia ao lado dele, o trecho comum ficaria com pontas
 * diferentes nas duas formas, contado duas vezes, e o preenchimento não fecharia.
 * Menos quando o vértice só encosta na aresta de cima por folga e o ponto da grade está nela: cortada no vértice, ela se dobraria e sairia de cima das outras da mesma reta.
 * O encontro a até `CROSSING_ERROR` de um vértice é o vértice: é onde a busca do cruzamento de duas curvas para.
 */
export function cutPoint(under: Segment, over: Segment, p: Point, crossing: (p: Point) => Point): Point {
  const point = crossing(p);
  const at = (q: Point, tolerance = CROSSING_ERROR): boolean => Math.abs(q[0] - p[0]) <= tolerance && Math.abs(q[1] - p[1]) <= tolerance;
  if (at(point, 1e-6)) return point;
  const on = (q: Point): boolean => closestPoint(over, q).distance <= 1e-6;
  if (!on(p) && on(point)) return point;
  if (at(under.a)) return under.a;
  if (at(under.b)) return under.b;
  if (at(over.a)) return over.a;
  if (at(over.b)) return over.b;
  return point;
}

const flipSides = (s: Sides): Sides => ({ left: s.right, right: s.left });

/** O saldo de cada tinta: +1 por lado direito, −1 por lado esquerdo, na orientação de quem conta. */
class FillFlow {
  private readonly net = new Map<string, { fill: Fill; n: number }>();
  add(sides: Sides, times: number): void {
    for (const [fill, n] of [[sides.right, times], [sides.left, -times]] as const) {
      if (!fill) continue;
      const key = paintKey(fill);
      const had = this.net.get(key);
      if (had) had.n += n;
      else this.net.set(key, { fill, n });
    }
  }
  of(fill: Fill): number {
    return this.net.get(paintKey(fill))?.n ?? 0;
  }
  first(test: (n: number) => boolean): Fill | null {
    for (const { fill, n } of this.net.values()) if (test(n)) return fill;
    return null;
  }
}

/**
 * Os lados de cada lugar em que caiu mais de um pedaço (`stacks`, todos na orientação do que ficou): o saldo de cada tinta, positivo à direita e negativo à esquerda. O que vai
 * e volta se cancela, e dos dois lados há então a mesma coisa, que só o que está em volta diz qual é: a tinta que `rest` (as arestas sem os lugares cancelados) tem no meio do
 * pedaço, ou nada, numa ponta de área zero. Somar os lados deixava a tinta dos dois, o pedaço sumia e levava a aresta de baixo no mesmo lugar, e o preenchimento dela abria.
 */
export function stackedSides(stacks: ReadonlyMap<number, readonly Sides[]>, segOf: (i: number) => Segment, rest: (gone: ReadonlySet<number>) => Edge[]): Map<number, Sides> {
  const out = new Map<number, Sides>();
  const cancelled = new Set<number>();
  for (const [i, stack] of stacks) {
    if (stack.length === 1) {
      out.set(i, stack[0]!);
      continue;
    }
    const flow = new FillFlow();
    for (const s of stack) flow.add(s, 1);
    const sides: Sides = { left: flow.first((n) => n < 0), right: flow.first((n) => n > 0) };
    out.set(i, sides);
    if (!sides.left && !sides.right && stack.some((s) => s.left || s.right)) cancelled.add(i);
  }
  if (cancelled.size === 0) return out;
  const others: Shape = { edges: rest(cancelled) };
  spendWork(others.edges.length);
  const index = buildEdgeIndex(others);
  for (const i of cancelled) {
    const around = fillAt(others, pointAt(segOf(i), 0.5), index);
    out.set(i, { left: around, right: around });
  }
  return out;
}

/**
 * A conta da fusão (`mergeShapes`) com o rastreio opcional que `mergeTracked` usa. Sem `track` descarta o pedaço da forma
 * nova que não separa nada (sem traço e com a mesma cor dos dois lados); com `track` o pedaço fica e é marcado.
 */
function mergePieces(base: Shape, added: Shape, track: boolean, crossing: (p: Point) => Point = quantize): MergedPieces {
  type Cut = { t: number; point: Point };
  // Arestas de baixo fora da caixa da forma nova não são cortadas nem cobertas, e o preenchimento dos
  // lados delas não muda: ficam como estão, sem entrar nas contas (desenhos grandes ficam rápidos).
  const area = boxOf(added.edges);
  // A folga é o erro do arredondamento da grade de quem chama: o twip (padrão) ou uma grade mais fina (o meio twip do Distort, do Lasso e do Gap Size).
  const snap = crossing === quantize ? SNAP : SNAP / 2;
  const margin = snap;
  const near = (e: Edge) => {
    if (!area) return false;
    const b = hullBox(e.seg);
    return b.maxX >= area.minX - margin && b.minX <= area.maxX + margin && b.maxY >= area.minY - margin && b.minY <= area.maxY + margin;
  };
  const kept = base.edges.filter((e) => !near(e));
  const touched = base.edges.filter(near);
  const baseCuts: Cut[][] = touched.map(() => []);
  const addedCuts: Cut[][] = added.edges.map(() => []);
  touched.forEach((be, i) => {
    spendWork(added.edges.length);
    added.edges.forEach((ae, j) => {
      for (const hit of snappedIntersect(be.seg, ae.seg, snap)) {
        const point = cutPoint(be.seg, ae.seg, hit.point, crossing);
        baseCuts[i]!.push({ t: cutParam(be.seg, point, hit.t1, snap), point });
        addedCuts[j]!.push({ t: cutParam(ae.seg, point, hit.t2, snap), point });
      }
    });
  });

  const baseIndex = buildEdgeIndex(base);
  const addedIndex = buildEdgeIndex(added);
  const result: Edge[] = [...kept];
  const fills = new Set<string>();
  const strokes = new Set<number>();
  const keep = new Set<number>();
  // As arestas de baixo fora da caixa que já não separavam nada: mergeShapes as conserva, quem limpar o resultado do rastreio tem de as manter.
  if (track) kept.forEach((e, i) => !e.stroke && sameFill(e.left, e.right) && keep.add(i));
  const place = (piece: Piece, samples: ReturnType<typeof sideSamples>, stroke: Stroke | null, origin: Edge, fromAdded: boolean, under?: Sides, cover: Fill | null = null, own: Sides = origin) => {
    // A ponta que vai e volta (`isSpike`) sem traço não separa nada; com traço fica, e sai e chega no mesmo vértice.
    if (samePoint(piece.seg.a, piece.seg.b) && (piece.seg.line || (!stroke && isSpike(piece.seg)))) return;
    // O preenchimento de cada lado do pedaço vem do próprio pedaço, não de pontos 0,004 px ao lado dele: uma aresta rente a outra (uma curva tangente a uma reta, a menos
    // de 0,004 px) deixa a amostra lateral do outro lado da vizinha, e a cor sai errada.
    // - Pedaço de baixo: o que a forma nova cobre no ponto do meio dele (`cover`) vale para os dois lados; descoberto, ficam os lados da aresta de baixo.
    // - Pedaço da forma nova: os lados dela onde tem preenchimento; onde não tem, o que havia embaixo no ponto do meio (ou o lado do trecho de baixo no mesmo lugar, `under`).
    let left: Fill | null;
    let right: Fill | null;
    if (fromAdded) {
      const below = !under && (own.left === null || own.right === null) ? fillAt(base, samples.mid, baseIndex) : null;
      left = own.left ?? (under ? under.left : below);
      right = own.right ?? (under ? under.right : below);
    } else {
      left = cover ?? origin.left;
      right = cover ?? origin.right;
    }
    const tracked = track && fromAdded;
    if (!stroke && sameFill(left, right) && !tracked) return;
    // O pedaço leva o trecho da aresta de que saiu (o corte divide o trecho no cruzamento).
    const k = result.push(origin.run ? { seg: piece.seg, left, right, stroke, run: origin.run } : { seg: piece.seg, left, right, stroke }) - 1;
    if (!tracked) return;
    // Os lados em que a forma nova tem preenchimento e o traço dela.
    if (own.left) fills.add(`${k}L`);
    if (own.right) fills.add(`${k}R`);
    if (stroke) strokes.add(k);
  };

  // Dois pedaços da forma nova no mesmo lugar (o caminho que vai e volta pela mesma reta) são um só: com os dois, cada lado do que há embaixo ficaria contado duas vezes e o
  // preenchimento não fecharia. Fica o primeiro, ou o segundo se só ele tem traço, e os lados vêm do saldo de todos (`stackedSides`).
  const addedPieces: { e: Edge; piece: Piece; left: Fill | null; right: Fill | null }[] = [];
  const addedStacks = new Map<number, Sides[]>();
  const placed = new Map<string, number[]>();
  const rawPieces = added.edges.flatMap((e, j) => splitMany(e.seg, addedCuts[j]!, true).map((piece) => ({ e, piece })));
  // O pedaço com uma ponta num corte (o cruzamento levado à grade) é o único que a grade pode deitar sobre outra reta (a cauda de 0,35 px de uma curva rasa, K35): só os pares
  // com um pedaço cortado passam pelo `splitOverlaps`. Cortar todo par de retas colineares deixava a fusão de N escalonadas O(N²); as inteiras ficam como estão.
  for (const { e, piece } of splitOverlaps(rawPieces, ({ piece: p }) => p.t0 > 0 || p.t1 < 1)) {
    const [ka, kb] = [pointKey(piece.seg.a), pointKey(piece.seg.b)];
    const key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
    const twin = placed.get(key)?.find((i) => sameGeometry(addedPieces[i]!.piece.seg, piece.seg));
    if (twin === undefined) {
      placed.set(key, [...(placed.get(key) ?? []), addedPieces.push({ e, piece, left: e.left, right: e.right }) - 1]);
      continue;
    }
    const kept = addedPieces[twin]!;
    const flipped = !(samePoint(kept.piece.seg.a, piece.seg.a, 1e-6) && samePoint(kept.piece.seg.b, piece.seg.b, 1e-6));
    const stack = addedStacks.get(twin) ?? [{ left: kept.left, right: kept.right }];
    stack.push(flipped ? flipSides(e) : { left: e.left, right: e.right });
    // O pedaço com traço toma o lugar do sem traço, e a pilha passa à orientação dele.
    const swap = !kept.e.stroke && e.stroke !== null;
    if (swap) addedPieces[twin] = { e, piece, left: e.left, right: e.right };
    addedStacks.set(twin, swap && flipped ? stack.map(flipSides) : stack);
  }
  const addedSides = stackedSides(
    addedStacks,
    (i) => addedPieces[i]!.piece.seg,
    (gone) => addedPieces.flatMap((a, i) => (gone.has(i) ? [] : [{ seg: a.piece.seg, left: a.left, right: a.right, stroke: null }])),
  );
  for (const [i, sides] of addedSides) addedPieces[i] = { ...addedPieces[i]!, ...sides };
  // O trecho de baixo de cada pedaço da forma nova que cai no mesmo lugar (a mesma geometria, ou a mesma a menos do arredondamento da grade: `nearSameGeometry`).
  const basePieces = touched.flatMap((e, i) => splitMany(e.seg, baseCuts[i]!, true).map((piece) => ({ e, piece, twin: -1 })));
  const claims = new Map<number, number>();
  for (const b of basePieces) {
    spendWork(addedPieces.length);
    b.twin = addedPieces.findIndex((a) => nearSameGeometry(a.piece.seg, b.piece.seg, snap));
    if (b.twin >= 0) claims.set(b.twin, (claims.get(b.twin) ?? 0) + 1);
  }
  // Dois pedaços de baixo no mesmo pedaço novo: o que tem um igual a ele vai para o igual. Preferir o igual sempre abriria outras cenas, por isso só na disputa.
  for (const b of basePieces) {
    if (b.twin < 0 || claims.get(b.twin)! < 2) continue;
    spendWork(addedPieces.length);
    const exact = addedPieces.findIndex((a) => sameGeometry(a.piece.seg, b.piece.seg));
    if (exact >= 0) b.twin = exact;
  }
  const underStacks = new Map<number, Sides[]>();
  for (const { e, piece, twin } of basePieces) {
    // Trecho comum com a forma nova (formas encostadas): fica só a aresta nova, com o traço dela,
    // mesmo que seja nenhum. O que havia embaixo vai na orientação do pedaço novo.
    if (twin >= 0) {
      const { a, b } = addedPieces[twin]!.piece.seg;
      const flipped = !(samePoint(a, piece.seg.a, 1e-6) && samePoint(b, piece.seg.b, 1e-6));
      underStacks.set(twin, [...(underStacks.get(twin) ?? []), flipped ? flipSides(e) : { left: e.left, right: e.right }]);
      continue;
    }
    const samples = sideSamples(e.seg, (piece.t0 + piece.t1) / 2);
    const cover = fillAt(added, samples.mid, addedIndex);
    place(piece, samples, cover !== null ? null : e.stroke, e, false, undefined, cover);
  }
  // Vários pedaços de baixo no mesmo lugar (a aresta de baixo que vai e volta) também valem pelo saldo.
  const under = stackedSides(
    underStacks,
    (k) => addedPieces[k]!.piece.seg,
    (gone) => [...kept, ...basePieces.flatMap((b) => (gone.has(b.twin) ? [] : [{ ...b.e, seg: b.piece.seg }]))],
  );
  addedPieces.forEach(({ e, piece, left, right }, k) => place(piece, sideSamples(e.seg, (piece.t0 + piece.t1) / 2), e.stroke, e, true, under.get(k), null, { left, right }));
  return { edges: result, fills, strokes, keep };
}

/**
 * Desenha `added` por cima de `base` no modo de fusão do original:
 * - onde a forma nova tem preenchimento, ele substitui o que havia embaixo, inclusive os traços;
 * - os traços da forma nova sempre ficam e cortam os preenchimentos de baixo em regiões separadas;
 * - arestas sem traço com a mesma cor dos dois lados desaparecem (é assim que cores iguais se unem).
 */
export function mergeShapes(base: Shape, added: Shape): Shape {
  return joinCollinear({ edges: closeSlivers(mergePieces(base, added, false).edges) });
}

/** mergeShapes com os cruzamentos na grade de `crossing` (o soltar do Distort usa o meio twip). Função à parte: mergeShapes entra em `reduce` e `map`. */
export function mergeShapesAt(base: Shape, added: Shape, crossing: (p: Point) => Point): Shape {
  return joinCollinear({ edges: closeSlivers(mergePieces(base, added, false, crossing).edges) });
}

/** A fusão de mergeShapes com o que veio da forma nova marcado (Alt+arrastar). */
export interface TrackedMerge {
  /**
   * O resultado da fusão **antes da limpeza**: todos os pedaços de `added` ficam, mesmo os que não separam nada (sem traço e com a
   * mesma cor dos dois lados, que mergeShapes tira), e não passa por joinCollinear (os índices de `fills`, `strokes` e `keep` valem
   * para esta lista). Os pedaços de `base` são os mesmos de mergeShapes.
   */
  shape: Shape;
  /** Lados (`${i}L`/`${i}R`) de pedaços de `added` em que `added` tem preenchimento (amostra lateral da aresta original de `added`). */
  fills: ReadonlySet<string>;
  /** Pedaços de `added` que trazem o traço de `added`. */
  strokes: ReadonlySet<number>;
  /** Arestas de `base` fora da caixa de `added` que já não separavam nada (o `keep` do repintar): mergeShapes as conserva. */
  keep: ReadonlySet<number>;
}

/**
 * A mesma fusão de `mergeShapes(base, added)`, dizendo quais pedaços vieram de `added`: o Alt+arrastar a usa para deixar selecionada
 * só a cópia, sem cortar a forma já fundida pelo contorno dela (o corte por contorno não dá conta de curva sobre pedaço da própria curva).
 * `cleanupShape(r.shape, r.keep)` tem as mesmas arestas que `mergeShapes(base, added)`. `added` é uma forma limpa. `crossing` leva os cruzamentos para
 * a grade (padrão: `quantize`, o twip; o Convert Lines to Fills usa o meio twip).
 */
export function mergeTracked(base: Shape, added: Shape, crossing?: (p: Point) => Point): TrackedMerge {
  const { edges, fills, strokes, keep } = mergePieces(base, added, true, crossing);
  return { shape: { edges }, fills, strokes, keep };
}

/**
 * Remove arestas que não separam nada (sem traço e com a mesma cor dos dois lados), menos as de `keep` (índices de
 * `shape`: o que repintar deixou igual), e junta retas.
 */
export function cleanupShape(shape: Shape, keep?: ReadonlySet<number>): Shape {
  return joinCollinear({ edges: shape.edges.filter((e, i) => e.stroke || !sameFill(e.left, e.right) || keep?.has(i)) });
}

/** Espessura, pontas, cantos, miter, padrão, Sharp corners, Scale e Hinting iguais (valores efetivos), sem olhar a tinta. */
export const sameStrokeStyle = (s: Stroke, t: Stroke): boolean =>
  s.thickness === t.thickness &&
  strokeCap(s) === strokeCap(t) &&
  strokeJoin(s) === strokeJoin(t) &&
  strokeMiter(s) === strokeMiter(t) &&
  samePattern(s.pattern, t.pattern) &&
  !!s.sharpCorners === !!t.sharpCorners &&
  strokeScale(s) === strokeScale(t) &&
  !!s.hinting === !!t.hinting;

export const sameStroke = (s: Stroke | null, t: Stroke | null) =>
  s === t || (s !== null && t !== null && s.color === t.color && sameGradient(s.gradient, t.gradient) && sameBitmapFill(s.bitmap, t.bitmap) && sameStrokeStyle(s, t));

/**
 * Junta duas retas em sequência numa só quando o vértice entre elas não toca mais nada, elas estão
 * alinhadas e têm os mesmos preenchimentos e traço (como o original faz com retângulos encostados da mesma cor).
 *
 * O resultado é o do laço antigo (cada junção refazia o mapa de vértices e a lista inteira, O(J x E)), aresta por aresta e na mesma ordem: a ordem das arestas vira
 * índice de âncora e de seleção. Cada aresta tem uma posição (o índice; a juntada da k-ésima junção fica em E + k, depois de todas). O laço antigo juntava sempre o primeiro
 * vértice juntável na ordem de inserção do mapa, isto é, o de menor (posição da menor aresta que o toca, ponta a antes de b); uma junção só muda as incidências das duas pontas
 * de fora (p e q), então uma fila de prioridade com essas duas reavaliadas dá a mesma ordem em O(E log E).
 */
export function joinCollinear(shape: Shape): Shape {
  spendWork(shape.edges.length);
  const all: (Edge | null)[] = shape.edges.slice();
  const at = new Map<string, number[]>();
  const add = (key: string, id: number): void => {
    const list = at.get(key);
    if (list) list.push(id);
    else at.set(key, [id]);
  };
  shape.edges.forEach((e, i) => {
    add(pointKey(e.seg.a), i);
    add(pointKey(e.seg.b), i);
  });
  /** O que o laço antigo faria neste vértice, ou null se ele não é juntável. `prio` é a posição dele na ordem do mapa antigo. */
  const plan = (key: string): { lo: number; hi: number; e1: Edge; e2: Edge; prio: number } | null => {
    const list = at.get(key);
    if (!list || list.length !== 2 || list[0] === list[1]) return null;
    const [lo, hi] = list[0]! < list[1]! ? [list[0]!, list[1]!] : [list[1]!, list[0]!];
    let e1 = all[lo]!;
    let e2 = all[hi]!;
    if (e1.run !== e2.run) return null;
    if (!e1.seg.line || !e2.seg.line) return null;
    const prio = lo * 2 + (pointKey(e1.seg.a) === key ? 0 : 1);
    if (pointKey(e1.seg.b) !== key) e1 = flipEdge(e1);
    if (pointKey(e2.seg.a) !== key) e2 = flipEdge(e2);
    const [p, v, q] = [e1.seg.a, e1.seg.b, e2.seg.b];
    const cross = (v[0] - p[0]) * (q[1] - v[1]) - (v[1] - p[1]) * (q[0] - v[0]);
    const dot = (v[0] - p[0]) * (q[0] - v[0]) + (v[1] - p[1]) * (q[1] - v[1]);
    const scale = Math.hypot(v[0] - p[0], v[1] - p[1]) * Math.hypot(q[0] - v[0], q[1] - v[1]);
    if (dot <= 0 || Math.abs(cross) > 1e-9 * scale) return null;
    if (!sameFill(e1.left, e2.left) || !sameFill(e1.right, e2.right) || !sameStroke(e1.stroke, e2.stroke)) return null;
    return { lo, hi, e1, e2, prio };
  };
  // Fila de prioridade (heap binário) de [prio, vértice, versão]; entrada velha (versão trocada) se descarta ao sair.
  const heap: [number, string, number][] = [];
  const version = new Map<string, number>();
  const push = (key: string): void => {
    const found = plan(key);
    if (!found) return;
    const item: [number, string, number] = [found.prio, key, version.get(key) ?? 0];
    let i = heap.push(item) - 1;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (heap[up]![0] <= item[0]) break;
      heap[i] = heap[up]!;
      i = up;
    }
    heap[i] = item;
  };
  const pop = (): [number, string, number] => {
    const top = heap[0]!;
    const last = heap.pop()!;
    if (heap.length) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= heap.length) break;
        if (c + 1 < heap.length && heap[c + 1]![0] < heap[c]![0]) c++;
        if (heap[c]![0] >= last[0]) break;
        heap[i] = heap[c]!;
        i = c;
      }
      heap[i] = last;
    }
    return top;
  };
  for (const key of at.keys()) push(key);
  let joins = 0;
  while (heap.length) {
    const [, key, ver] = pop();
    if ((version.get(key) ?? 0) !== ver) continue;
    const found = plan(key);
    if (!found) continue;
    const { lo, hi, e1, e2 } = found;
    const [p, q] = [e1.seg.a, e2.seg.b];
    const joined: Edge = { ...e1, seg: lineSeg(p, q) };
    for (const id of [lo, hi]) {
      const dead = all[id]!;
      all[id] = null;
      for (const k of new Set([pointKey(dead.seg.a), pointKey(dead.seg.b)])) {
        const rest = at.get(k)!.filter((x) => x !== id);
        if (rest.length) at.set(k, rest);
        else at.delete(k);
      }
    }
    const id = all.push(joined) - 1;
    add(pointKey(p), id);
    add(pointKey(q), id);
    joins++;
    for (const k of new Set([pointKey(p), pointKey(q)])) {
      version.set(k, (version.get(k) ?? 0) + 1);
      push(k);
    }
  }
  if (joins === 0) return { edges: shape.edges };
  return { edges: all.filter((e): e is Edge => e !== null) };
}


function flipEdge(e: Edge): Edge {
  return { ...e, seg: reverse(e.seg), left: e.right, right: e.left };
}

/**
 * Troca os preenchimentos e traços com gradiente por `f`, mantendo o compartilhamento (um Map por chamada). Com `bitmap`, a matriz dos preenchimentos e traços de bitmap
 * também é trocada; sem ele os de bitmap ficam como estão.
 */
export function mapGradients(shape: Shape, f: (g: Gradient) => Gradient, bitmap?: (m: Matrix) => Matrix): Shape {
  const hasBitmap = bitmap !== undefined && shape.edges.some((e) => e.left?.bitmap || e.right?.bitmap || e.left?.hatch || e.right?.hatch || e.stroke?.bitmap);
  if (!hasBitmap && !shape.edges.some((e) => e.left?.gradient || e.right?.gradient || e.stroke?.gradient)) return shape;
  const fills = new Map<Fill, Fill>();
  const strokes = new Map<Stroke, Stroke>();
  const fillOf = (x: Fill | null): Fill | null => {
    if (!x || (!x.gradient && !(bitmap && (x.bitmap || x.hatch)))) return x;
    let n = fills.get(x);
    if (!n)
      fills.set(
        x,
        (n = x.bitmap
          ? { ...x, bitmap: { ...x.bitmap, matrix: bitmap!(x.bitmap.matrix) } }
          : x.hatch
            ? { ...x, hatch: { ...x.hatch, matrix: bitmap!(x.hatch.matrix) } }
            : { ...x, gradient: f(x.gradient!) }),
      );
    return n;
  };
  const strokeOf = (x: Stroke | null): Stroke | null => {
    if (!x || (!x.gradient && !(bitmap && x.bitmap))) return x;
    let n = strokes.get(x);
    if (!n) strokes.set(x, (n = x.bitmap ? { ...x, bitmap: { ...x.bitmap, matrix: bitmap!(x.bitmap.matrix) } } : { ...x, gradient: f(x.gradient!) }));
    return n;
  };
  return { edges: shape.edges.map((e) => ({ ...e, left: fillOf(e.left), right: fillOf(e.right), stroke: strokeOf(e.stroke) })) };
}

/**
 * Troca cada preenchimento de bitmap por `f(b)` e cada um de hachura por `g(h)` (um objeto novo por Fill distinto); a mesma forma quando não há
 * nenhum dos dois ou quando nada muda.
 */
function mapTiledFills(shape: Shape, f: (b: BitmapFill) => BitmapFill, g: (h: HatchFill) => HatchFill = (h) => h): Shape {
  if (!shape.edges.some((e) => e.left?.bitmap || e.right?.bitmap || e.left?.hatch || e.right?.hatch || e.stroke?.bitmap)) return shape;
  const fills = new Map<Fill, Fill>();
  const strokes = new Map<Stroke, Stroke>();
  let changed = false;
  const fillOf = (x: Fill | null): Fill | null => {
    if (!x?.bitmap && !x?.hatch) return x;
    let n = fills.get(x);
    if (!n) {
      if (x.bitmap) {
        const b = f(x.bitmap);
        n = b === x.bitmap ? x : { ...x, bitmap: b };
      } else {
        const h = g(x.hatch!);
        n = h === x.hatch ? x : { ...x, hatch: h };
      }
      if (n !== x) changed = true;
      fills.set(x, n);
    }
    return n;
  };
  const strokeOf = (x: Stroke | null): Stroke | null => {
    if (!x?.bitmap) return x;
    let n = strokes.get(x);
    if (!n) {
      const b = f(x.bitmap);
      n = b === x.bitmap ? x : { ...x, bitmap: b };
      if (n !== x) changed = true;
      strokes.set(x, n);
    }
    return n;
  };
  const edges = shape.edges.map((e) => ({ ...e, left: fillOf(e.left), right: fillOf(e.right), stroke: strokeOf(e.stroke) }));
  return changed ? { edges } : shape;
}

/** O `recolor` (só de desenho) dos preenchimentos de bitmap e de hachura, somado ao que já tem; a mesma forma quando não há nenhum. */
export const withBitmapRecolor = (shape: Shape, patch: BitmapRecolor): Shape =>
  mapTiledFills(
    shape,
    (b) => ({ ...b, recolor: { ...b.recolor, ...patch } }),
    (h) => ({ ...h, recolor: { ...h.recolor, ...patch } }),
  );

/**
 * O `mediaId` dos preenchimentos de bitmap e o `symbolId` dos de hachura pelos de `ids` (os ids são únicos entre símbolos e mídias; id que não está no
 * mapa fica); a mesma forma quando nada muda.
 */
export const mapFillIds = (shape: Shape, ids: ReadonlyMap<string, string>): Shape =>
  mapTiledFills(
    shape,
    (b) => {
      const id = ids.get(b.mediaId);
      return id === undefined || id === b.mediaId ? b : { ...b, mediaId: id };
    },
    (h) => {
      if (!('symbolId' in h.source)) return h;
      const id = ids.get(h.source.symbolId);
      return id === undefined || id === h.source.symbolId ? h : { ...h, source: { symbolId: id } };
    },
  );

/** O nome antigo de `mapFillIds`: os usos do bitmap continuam. */
export const mapBitmapFillIds = mapFillIds;

/** Os ids de símbolo citados pelos preenchimentos de hachura da forma (sem repetir). */
export function hatchFillIds(shape: Shape): string[] {
  const ids = new Set<string>();
  for (const e of shape.edges) {
    for (const f of [e.left, e.right]) if (f?.hatch && 'symbolId' in f.hatch.source) ids.add(f.hatch.source.symbolId);
  }
  return [...ids];
}

/** Os `mediaId` dos preenchimentos e traços de bitmap da forma (sem repetir). */
export function bitmapFillIds(shape: Shape): string[] {
  const ids = new Set<string>();
  for (const e of shape.edges) {
    if (e.left?.bitmap) ids.add(e.left.bitmap.mediaId);
    if (e.right?.bitmap) ids.add(e.right.bitmap.mediaId);
    if (e.stroke?.bitmap) ids.add(e.stroke.bitmap.mediaId);
  }
  return [...ids];
}

export function translateShape(shape: Shape, dx: number, dy: number): Shape {
  return mapRuns(
    mapGradients({ edges: shape.edges.map((e) => ({ ...e, seg: translateSeg(e.seg, dx, dy) })) }, (g) => translateGradient(g, dx, dy), (m) => compose(translation(dx, dy), m)),
    (c) => translateCubic(c, dx, dy),
    (p) => [p[0] + dx, p[1] + dy],
  );
}

/** Caixa da geometria (sem a espessura do traço); null numa forma vazia. */
export function shapeBounds(shape: Shape): Box | null {
  let box: Box | null = null;
  for (const e of shape.edges) {
    const b = segmentBounds(e.seg);
    box = box
      ? { minX: Math.min(box.minX, b.minX), minY: Math.min(box.minY, b.minY), maxX: Math.max(box.maxX, b.maxX), maxY: Math.max(box.maxY, b.maxY) }
      : b;
  }
  return box;
}

/**
 * Pontos e controles passam pela afim em twips e vão para o twip mais próximo (meio twip para cima),
 * como no original. O epsilon evita que um meio twip que a conta em ponto flutuante
 * errou por um bit (2063,4999999) caia para baixo.
 */
function transformPoint(m: Matrix, p: Point): Point {
  const [x, y] = [p[0] * 20, p[1] * 20];
  const round = (v: number) => Math.floor(v + 0.5 + 1e-7);
  return [round(m.a * x + m.c * y + m.tx * 20) / 20, round(m.b * x + m.d * y + m.ty * 20) / 20];
}

/** 'sum': cada ponto vai ao twip pela soma (o de sempre, forma solta); 'products': gridApply (elemento posto). */
export type PointRounding = 'sum' | 'products';

/**
 * A forma pela afim `m`: a, c e b de cada aresta vão para o twip mais próximo; retas continuam retas
 * (`lineSeg` das pontas arredondadas); com determinante negativo (espelho) os preenchimentos trocam de
 * lado; o traço não muda (nem a espessura); arestas que colapsam num ponto saem. Não funde nem limpa:
 * isso é do `commitSelection`.
 */
export function transformShape(shape: Shape, m: Matrix, rounding: PointRounding = 'sum'): Shape {
  const place = rounding === 'products' ? (q: Point): Point => gridApply(m, q) : (q: Point): Point => transformPoint(m, q);
  const mirrored = m.a * m.d - m.b * m.c < 0;
  const edges: Edge[] = [];
  const runs = new Map<CubicRun, CubicRun>();
  const runOf = (r: CubicRun): CubicRun => {
    let n = runs.get(r);
    if (!n) {
      const [p0, p1, p2, p3] = r.cubic;
      const cubic: Cubic = [place(p0), place(p1), place(p2), place(p3)];
      runs.set(r, (n = r.free ? { cubic, free: mapFree(r.free, (p) => place(p)) } : { cubic }));
    }
    return n;
  };
  for (const e of shape.edges) {
    const a = place(e.seg.a);
    const b = place(e.seg.b);
    const c = place(e.seg.c);
    if (samePoint(a, b) && (e.seg.line || samePoint(a, c))) continue;
    const out: Edge = {
      seg: e.seg.line ? lineSeg(a, b) : curveSeg(a, c, b),
      left: mirrored ? e.right : e.left,
      right: mirrored ? e.left : e.right,
      stroke: e.stroke,
    };
    if (e.run) out.run = runOf(e.run);
    edges.push(out);
  }
  return mapGradients({ edges }, (g) => transformGradient(g, m), (b) => compose(m, b));
}

// ---------- Regiões (faces) ----------

export type Side = 'left' | 'right';

/** Um lado de uma aresta: a unidade que compõe a borda de uma região. */
export interface EdgeSide {
  edge: number;
  side: Side;
}

export const sideKey = (es: EdgeSide) => `${es.edge}${es.side === 'left' ? 'L' : 'R'}`;

/** Segmento orientado com o lado dado à direita. */
export function directedSeg(shape: Shape, es: EdgeSide): Segment {
  const seg = shape.edges[es.edge]!.seg;
  return es.side === 'right' ? seg : reverse(seg);
}

/** Uma região preenchida: o laço externo primeiro, depois os buracos. */
export interface Face {
  fill: Fill;
  loops: EdgeSide[][];
  area: number;
}

export const pointKey = (p: Point) => `${Math.round(p[0] * 20)},${Math.round(p[1] * 20)}`;

function direction(s: Segment, t: 0 | 1): number {
  let d = tangentAt(s, t);
  // Controle a menos de `CROSSING_ERROR` da ponta (a curva cortada onde dobra): a tangente é só o erro do corte e pode sair ao contrário; vale a corda.
  if (Math.hypot(d[0], d[1]) < 2 * CROSSING_ERROR) d = [s.b[0] - s.a[0], s.b[1] - s.a[1]];
  return Math.atan2(d[1], d[0]);
}

/**
 * Com o preenchimento sempre à direita, a fronteira de uma única região é obtida virando o máximo
 * possível para a direita em cada vértice. Ângulos de tela (y para baixo): a partir da direção de
 * volta, a primeira saída encontrada girando no sentido anti-horário da tela é a curva mais fechada.
 */
export function sharpestRightTurn(incoming: Segment, candidates: (readonly [number, Segment])[]): number {
  const back = direction(incoming, 1) + Math.PI;
  let best = -1;
  let bestDelta = Infinity;
  for (const [k, s] of candidates) {
    let delta = (back - direction(s, 0)) % (2 * Math.PI);
    if (delta <= 1e-9) delta += 2 * Math.PI;
    if (delta < bestDelta) {
      bestDelta = delta;
      best = k;
    }
  }
  return best;
}

/** Ponto dentro do laço fechado (paridade de cruzamentos com um raio para a direita). */
export function insideLoop(segs: Segment[], p: Point): boolean {
  const y = p[1] + 1.37e-6;
  let crossings = 0;
  for (const s of segs) for (const t of crossingsAtY(s, y)) if (pointAt(s, t)[0] > p[0]) crossings++;
  return crossings % 2 === 1;
}

export const loopArea = (segs: Segment[]) => segs.reduce((sum, s) => sum + areaTerm(s), 0);

export function shapeFaces(shape: Shape): Face[] {
  const groups = new Map<string, { fill: Fill; sides: EdgeSide[] }>();
  shape.edges.forEach((e, edge) => {
    for (const side of ['right', 'left'] as const) {
      const fill = e[side];
      if (!fill) continue;
      const key = paintKey(fill);
      const g = groups.get(key) ?? { fill, sides: [] };
      g.sides.push({ edge, side });
      groups.set(key, g);
    }
  });

  const faces: Face[] = [];
  for (const { fill, sides } of groups.values()) {
    const segs = sides.map((es) => directedSeg(shape, es));
    const byStart = new Map<string, number[]>();
    segs.forEach((s, i) => byStart.set(pointKey(s.a), [...(byStart.get(pointKey(s.a)) ?? []), i]));
    const used = new Set<number>();
    const outer: { loop: number[]; area: number; holes: number[][] }[] = [];
    const holes: { loop: number[]; area: number }[] = [];
    for (let i = 0; i < segs.length; i++) {
      if (used.has(i)) continue;
      const loop: number[] = [];
      let cur = i;
      while (cur !== -1 && !used.has(cur)) {
        used.add(cur);
        loop.push(cur);
        const seg = segs[cur]!;
        if (pointKey(seg.b) === pointKey(segs[loop[0]!]!.a)) break;
        const candidates = (byStart.get(pointKey(seg.b)) ?? []).filter((k) => !used.has(k));
        cur = sharpestRightTurn(seg, candidates.map((k) => [k, segs[k]!] as const));
      }
      const area = loopArea(loop.map((k) => segs[k]!));
      if (area > 1e-9) outer.push({ loop, area, holes: [] });
      else if (area < -1e-9) holes.push({ loop, area });
    }
    // Cada buraco pertence à menor região externa da mesma cor que contém um ponto logo do lado
    // preenchido da sua borda.
    for (const hole of holes) {
      const probe = sideSamples(segs[hole.loop[0]!]!).right;
      const container = outer
        .filter((o) => insideLoop(o.loop.map((k) => segs[k]!), probe))
        .sort((x, y) => x.area - y.area)[0];
      container?.holes.push(hole.loop);
    }
    for (const o of outer) {
      const loops = [o.loop, ...o.holes].map((loop) => loop.map((k) => sides[k]!));
      const holeArea = o.holes.reduce((sum, h) => sum + loopArea(h.map((k) => segs[k]!)), 0);
      faces.push({ fill, loops, area: o.area + holeArea });
    }
  }
  return faces;
}

/** Laços de cada cor como segmentos orientados (preenchimento à direita), para renderizar. */
export interface FillLoops {
  fill: Fill;
  loops: Segment[][];
}

export function fillLoops(shape: Shape): FillLoops[] {
  const byColor = new Map<string, FillLoops>();
  for (const face of shapeFaces(shape)) {
    const key = paintKey(face.fill);
    const g = byColor.get(key) ?? { fill: face.fill, loops: [] };
    for (const loop of face.loops) g.loops.push(loop.map((es) => directedSeg(shape, es)));
    byColor.set(key, g);
  }
  return [...byColor.values()];
}

/** O contorno das regiões preenchidas (fillLoops achatado): o que o cutSelect usa para cortar "pela forma". */
export function fillContour(shape: Shape): Segment[] {
  return fillLoops(shape).flatMap((f) => f.loops.flat());
}

/** Resumo comparável com o original: área e número de regiões por cor, comprimento de traço por cor. */
export interface ShapeSummary {
  fills: Record<string, { area: number; regions: number }>;
  strokes: Record<string, { length: number; edges: number }>;
  edges: number;
}

export function summarizeShape(shape: Shape): ShapeSummary {
  const fills: ShapeSummary['fills'] = {};
  for (const face of shapeFaces(shape)) {
    const f = (fills[paintLook(face.fill)] ??= { area: 0, regions: 0 });
    f.area += face.area;
    f.regions++;
  }
  const strokes: ShapeSummary['strokes'] = {};
  for (const e of shape.edges) {
    if (!e.stroke) continue;
    const s = (strokes[paintLook(strokePaintOf(e.stroke))] ??= { length: 0, edges: 0 });
    s.length += segmentLength(e.seg);
    s.edges++;
  }
  return { fills, strokes, edges: shape.edges.length };
}
