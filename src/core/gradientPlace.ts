// Onde o gradiente cai: a matriz que cada ferramenta dá ao gradiente da barra, como o original.
// A regra vive aqui; as ferramentas só a chamam no fim do que já fazem. Puro e
// imutável: só troca o Fill/Stroke das arestas, nunca a geometria.

import type { Matrix } from './affine';
import { boxMatrix, circleMatrix, withMatrix, type Gradient, gradientLookKey } from './gradient';
import { barBitmapFill, bitmapCenteredAt, lockedBitmapMatrix, type BarBitmap } from './bitmapFill';
import { gridMatrix } from './fixedMatrix';
import { halfDownTwips, segmentBounds, type Box, type Point, type Segment } from './geometry';
import { shapeFaces, directedSeg, type Edge, type EdgeSide, type Fill, type Shape, type Stroke, sideKey } from './shape';

const union = (a: Box | null, b: Box): Box =>
  a ? { minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) } : b;

const inflate = (b: Box, by: number): Box => ({ minX: b.minX - by, minY: b.minY - by, maxX: b.maxX + by, maxY: b.maxY + by });

/** Caixa exata (curvas pela própria curva) dos segmentos; null sem segmentos. */
function boxOfSegs(segs: readonly Segment[]): Box | null {
  let box: Box | null = null;
  for (const s of segs) box = union(box, segmentBounds(s));
  return box;
}

/** O meio da caixa na grade de twips (meio twip para baixo, como o original: o retângulo 40–199,95 tem centro 119,95). */
export const boxCenter = (b: Box): Point => [halfDownTwips((b.minX + b.maxX) * 10) / 20, halfDownTwips((b.minY + b.maxY) * 10) / 20];

/** A maior distância de `c` às âncoras e aos controles dos segmentos. */
function farthest(c: Point, segs: readonly Segment[]): number {
  let best = 0;
  for (const s of segs) for (const p of s.line ? [s.a, s.b] : [s.a, s.c, s.b]) best = Math.max(best, Math.hypot(p[0] - c[0], p[1] - c[1]));
  return best;
}

// f(M): o raio do radial de um Oval depende só do meio eixo maior M (em twips), pela tabela de 17 pontos tirada do original (escolha do Flush). Os limites de k ficam no meio dos intervalos medidos e
// não foram isolados; acima de 4000 twips continua k = 3 (não medido).
const OVAL_K_LIMITS = [550, 1750, 2800] as const;
const OVAL_SLOPE = 0.983;
const OVAL_STEP = 31;

/** f(M) do radial do Oval, em px, a partir do meio eixo maior em px. */
export function ovalRadialRadius(major: number): number {
  const m = major * 20;
  const k = OVAL_K_LIMITS.filter((limit) => m > limit).length;
  return Math.max(m, Math.round(OVAL_SLOPE * m + OVAL_STEP * k)) / 20;
}

/** A matriz de uma pintura que cobre `box` (centerline) com `extra` de folga; radial: círculo no meio. */
function paintMatrix(g: Gradient, box: Box, segs: readonly Segment[], extra: number, radius?: number) {
  const fat = inflate(box, extra);
  if (g.kind === 'linear') return withMatrix(g, boxMatrix(fat));
  const c = boxCenter(box);
  return withMatrix(g, circleMatrix(c, (radius ?? farthest(c, segs)) + extra));
}

/**
 * A forma recém-desenhada com os gradientes e bitmaps ajustados, uma matriz por gesto (todas as arestas com o mesmo Fill ou Stroke passam
 * a compartilhar o novo). Preenchimento: caixa exata das arestas com esse preenchimento (linear) ou círculo no meio dela com a
 * maior distância às âncoras e controles (radial; `oval`: ovalRadialRadius); bitmap: 1:1 centrado nessa caixa (`lock`: a matriz travada
 * dividida por 20; `brush`: como veio, a base centrada na origem do palco). Traço: caixa das arestas com traço mais meia
 * espessura (linear) ou maior distância + e/2 (radial; `oval`: f(M) + e/2). `penSegment`: traço sem a espessura, radial = meia
 * diagonal. Traço de bitmap: 1:1 centrado na caixa das arestas com ele, sem a espessura; com `penSegment` fica na base (penSegmentOver o põe no lugar).
 * Sem gradiente nem bitmap, a própria forma.
 */
export function fitDrawnPaints(
  shape: Shape,
  rule: { oval?: number; penSegment?: true; /** os preenchimentos com esta matriz, como está (Lock Fill do Brush) */ lock?: Matrix; /** o bitmap fica como veio (Brush) */ brush?: true } = {},
): Shape {
  if (!shape.edges.some((e) => e.left?.gradient || e.right?.gradient || e.stroke?.gradient || e.left?.bitmap || e.right?.bitmap || e.stroke?.bitmap)) return shape;
  const fills = new Map<Fill, Fill>();
  const strokes = new Map<Stroke, Stroke>();
  for (const e of shape.edges) {
    for (const f of [e.left, e.right]) if ((f?.gradient || f?.bitmap) && !fills.has(f)) fills.set(f, f);
    if ((e.stroke?.gradient || e.stroke?.bitmap) && !strokes.has(e.stroke)) strokes.set(e.stroke, e.stroke);
  }
  for (const f of fills.keys()) {
    const segs = shape.edges.filter((e) => e.left === f || e.right === f).map((e) => e.seg);
    const box = boxOfSegs(segs)!;
    if (f.bitmap) {
      fills.set(f, rule.lock ? { ...f, bitmap: { ...f.bitmap, matrix: lockedBitmapMatrix(rule.lock) } } : rule.brush ? f : bitmapCenteredAt(f, boxCenter(box)));
      continue;
    }
    const radius = rule.oval !== undefined ? ovalRadialRadius(rule.oval) : undefined;
    fills.set(f, { ...f, gradient: rule.lock ? withMatrix(f.gradient!, rule.lock) : paintMatrix(f.gradient!, box, segs, 0, radius) });
  }
  for (const t of strokes.keys()) {
    const segs = shape.edges.filter((e) => e.stroke === t).map((e) => e.seg);
    const box = boxOfSegs(segs)!;
    if (t.bitmap) {
      // O bitmap do traço fica no meio do próprio desenho, sem a espessura; o segmento da Pen espera o que já havia (penSegmentOver).
      if (!rule.penSegment) strokes.set(t, centeredStroke(t, boxCenter(box)));
      continue;
    }
    const half = rule.penSegment ? 0 : t.thickness / 2;
    let radius: number | undefined;
    if (rule.oval !== undefined) radius = ovalRadialRadius(rule.oval);
    else if (rule.penSegment) radius = Math.hypot(box.maxX - box.minX, box.maxY - box.minY) / 2;
    strokes.set(t, { ...t, gradient: paintMatrix(t.gradient!, box, segs, half, radius) });
  }
  const edges = shape.edges.map((e): Edge => ({
    ...e,
    left: e.left && (fills.get(e.left) ?? e.left),
    right: e.right && (fills.get(e.right) ?? e.right),
    stroke: e.stroke && (strokes.get(e.stroke) ?? e.stroke),
  }));
  return { edges };
}

/** O traço (com o bitmap na base da barra) com o bitmap centrado em `c`. */
export function centeredStroke(stroke: Stroke, c: Point): Stroke {
  return stroke.bitmap ? { ...stroke, bitmap: bitmapCenteredAt({ color: stroke.color, bitmap: stroke.bitmap }, c).bitmap! } : stroke;
}

/**
 * O traço com o bitmap (na base da barra) centrado na caixa de TODAS as arestas de `whole`, com ou sem traço, sem a espessura: o que o original faz ao pôr
 * o bitmap num traço que já existe (Color e Ink Bottle). Sem bitmap ou com `whole` vazia, o próprio traço.
 */
export function centeredStrokeBitmap(stroke: Stroke, whole: Shape): Stroke {
  const box = stroke.bitmap ? boxOfSegs(whole.edges.map((e) => e.seg)) : null;
  return box ? centeredStroke(stroke, boxCenter(box)) : stroke;
}

/**
 * O ponto em que a Pen centra o bitmap de um segmento, pelo que a forma já tinha: [0, 0] (a origem) numa forma vazia; senão o meio da caixa do desenho ligado
 * (vértices em comum) que tem a primeira aresta, trocada pela do mais de fora que o contém. Com ou sem traço.
 */
export function penBitmapAnchor(before: Shape): Point {
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    let at = k;
    for (let p = parent.get(at); p !== undefined && p !== at; p = parent.get(at)) at = p;
    if (at !== k) parent.set(k, at);
    return at;
  };
  const key = (p: Point) => `${p[0]},${p[1]}`;
  for (const e of before.edges) {
    const [a, b] = [find(key(e.seg.a)), find(key(e.seg.b))];
    if (!parent.has(a)) parent.set(a, a);
    parent.set(b, a);
  }
  const boxes = new Map<string, Box>();
  for (const e of before.edges) {
    const k = find(key(e.seg.a));
    boxes.set(k, union(boxes.get(k) ?? null, segmentBounds(e.seg)));
  }
  let box = boxes.values().next().value;
  if (!box) return [0, 0];
  for (const other of boxes.values()) if (other.minX <= box.minX && other.minY <= box.minY && other.maxX >= box.maxX && other.maxY >= box.maxY) box = other;
  return boxCenter(box);
}

/** Ink Bottle: o traço na caixa das arestas `segs` mais a meia espessura; linear e radial com a mesma matriz (elipse). */
export function fitInkStroke(stroke: Stroke, segs: readonly Segment[]): Stroke {
  if (!stroke.gradient) return stroke;
  const box = boxOfSegs(segs);
  if (!box) return stroke;
  return { ...stroke, gradient: withMatrix(stroke.gradient, boxMatrix(inflate(box, stroke.thickness / 2))) };
}

/** Pontos de ancoragem e controle dos segmentos, projetados em (u, v): o menor e o maior de cada eixo (curvas pelo extremo). */
function extentIn(segs: readonly Segment[], cos: number, sin: number): { u: [number, number]; v: [number, number] } {
  const u: [number, number] = [Infinity, -Infinity];
  const v: [number, number] = [Infinity, -Infinity];
  const take = (r: [number, number], x: number) => {
    r[0] = Math.min(r[0], x);
    r[1] = Math.max(r[1], x);
  };
  const pu = (p: Point) => p[0] * cos + p[1] * sin;
  const pv = (p: Point) => -p[0] * sin + p[1] * cos;
  for (const s of segs) {
    for (const [proj, r] of [[pu, u], [pv, v]] as const) {
      const a = proj(s.a);
      const b = proj(s.b);
      take(r, a);
      take(r, b);
      if (!s.line) {
        const c = proj(s.c);
        const den = a - 2 * c + b;
        const t = den === 0 ? -1 : (a - c) / den;
        if (t > 0 && t < 1) take(r, (1 - t) * (1 - t) * a + 2 * (1 - t) * t * c + t * t * b);
      }
    }
  }
  return { u, v };
}

/**
 * Paint Bucket: linear com o giro θ = atan2(b, a) da matriz que veio da barra, tamanho = extensão da região nesses eixos,
 * centro no meio da caixa da região; radial com centro no clique (na grade de twips) e raio = maior distância do clique às
 * âncoras e controles da borda.
 */
export function fitBucketFill(fill: Fill, region: readonly Segment[], click: Point): Fill {
  const g = fill.gradient;
  if (!g || !region.length) return fill;
  if (g.kind === 'radial') {
    const c: Point = [halfDownTwips(click[0] * 20) / 20, halfDownTwips(click[1] * 20) / 20];
    return { ...fill, gradient: withMatrix(g, circleMatrix(c, farthest(c, region))) };
  }
  const theta = Math.atan2(g.matrix.b, g.matrix.a);
  if (theta === 0) {
    const box = boxOfSegs(region)!;
    return { ...fill, gradient: withMatrix(g, boxMatrix(box)) };
  }
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const { u, v } = extentIn(region, cos, sin);
  const w = Math.round((u[1] - u[0]) * 20) / 32768;
  const h = Math.round((v[1] - v[0]) * 20) / 32768;
  const uc = (u[0] + u[1]) / 2;
  const vc = (v[0] + v[1]) / 2;
  const center: Point = [uc * cos - vc * sin, uc * sin + vc * cos];
  return { ...fill, gradient: withMatrix(g, gridMatrix({ a: w * cos, b: w * sin, c: -h * sin, d: h * cos, tx: center[0], ty: center[1] })) };
}

/**
 * Repintar: para cada região (shapeFaces) com lados em `sides` ('all' = todas), o preenchimento com `g` ajustado à caixa
 * dela (linear) ou ao círculo da maior distância (radial). `keep`: o lado que já tem gradiente fica com a matriz dele.
 * Devolve sideKey → Fill (um objeto por região).
 */
export function fittedSideFills(shape: Shape, sides: ReadonlySet<string> | 'all', g: Gradient, keep: boolean, solid?: string, others = false): Map<string, Fill> {
  const out = new Map<string, Fill>();
  for (const face of shapeFaces(shape)) {
    const inFace: EdgeSide[] = face.loops.flat();
    const mine = inFace.filter((es) => sides === 'all' || sides.has(sideKey(es)));
    if (!mine.length) continue;
    // `others`: a região que já tem este gradiente (sem contar a matriz) fica inteira como está.
    if (others && mine.some((es) => { const old = shape.edges[es.edge]![es.side]?.gradient; return !!old && gradientLookKey(old) === gradientLookKey(g); })) continue;
    const segs = inFace.map((es) => directedSeg(shape, es));
    const box = boxOfSegs(segs)!;
    const fresh: Fill = { color: g.stops[0]!.color, gradient: paintMatrix(g, box, segs, 0), ...(solid ? { solid } : {}) };
    for (const es of mine) {
      const old = shape.edges[es.edge]![es.side];
      // Com `keep` o lado que já tinha gradiente guarda o `solid` dele (senão o da mudança).
      const kept = old?.gradient ? (old.solid ?? solid) : solid;
      out.set(sideKey(es), keep && old?.gradient ? { color: g.stops[0]!.color, gradient: withMatrix(g, old.gradient.matrix), ...(kept ? { solid: kept } : {}) } : fresh);
    }
  }
  return out;
}

/**
 * Repintar com bitmap: para cada região (shapeFaces) com lados em `sides` ('all' = todas), o bitmap 1:1 centrado na caixa dela (a caixa
 * exata das arestas, buracos incluídos). Devolve sideKey → Fill (um objeto por região).
 */
export function fittedSideBitmapFills(shape: Shape, sides: ReadonlySet<string> | 'all', bar: BarBitmap, others = false): Map<string, Fill> {
  const out = new Map<string, Fill>();
  const base = barBitmapFill(bar);
  for (const face of shapeFaces(shape)) {
    const inFace: EdgeSide[] = face.loops.flat();
    const mine = inFace.filter((es) => sides === 'all' || sides.has(sideKey(es)));
    if (!mine.length) continue;
    if (others && mine.some((es) => shape.edges[es.edge]![es.side]?.bitmap?.mediaId === bar.mediaId)) continue;
    const fresh = bitmapCenteredAt(base, boxCenter(boxOfSegs(inFace.map((es) => directedSeg(shape, es)))!));
    for (const es of mine) out.set(sideKey(es), fresh);
  }
  return out;
}

/** Paint Bucket com bitmap: a base da barra centrada na caixa da região clicada, onde quer que seja o clique. */
export function fitBucketBitmap(fill: Fill, region: readonly Segment[]): Fill {
  const box = boxOfSegs(region);
  return box ? bitmapCenteredAt(fill, boxCenter(box)) : fill;
}

/**
 * O traço da forma inteira: a caixa da linha do centro de todas as arestas (também as sem traço) com a meia espessura e/2 de
 * cada lado; radial = maior distância do meio dela às âncoras e controles + e/2. e = a maior espessura de traço da forma (o original só foi
 * medido com uma: 384×244, 464×244, 464×344, ss).
 */
export function wholeShapeStrokeGradient(shape: Shape, g: Gradient): Gradient {
  let box: Box | null = null;
  let half = 0;
  for (const e of shape.edges) {
    box = union(box, segmentBounds(e.seg));
    half = Math.max(half, (e.stroke?.thickness ?? 0) / 2);
  }
  if (!box) return g;
  if (g.kind === 'linear') return withMatrix(g, boxMatrix(inflate(box, half)));
  const c = boxCenter(box);
  return withMatrix(g, circleMatrix(c, farthest(c, shape.edges.map((e) => e.seg)) + half));
}
