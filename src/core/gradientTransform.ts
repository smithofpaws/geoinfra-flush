// Gradient Transform (F): o alvo da ferramenta (gradiente ou bitmap), as alças do gradiente no palco, o que cada alça faz com a matriz
// e o foco, o clique e a escrita no quadro. Regras como o original. Código puro e
// imutável: só a pintura (Fill/Stroke) das arestas muda, nunca a geometria.

import { applyMatrix, compose, IDENTITY, invert, type Matrix } from './affine';
import type { BitmapSizes } from './bitmapFill';
import { bitmapHandleAt, bitmapHandles, bitmapTileAt, dragBitmapHandle, type BitmapHandle, type BitmapHandles, type BitmapTile } from './bitmapTransform';
import type { FrameContent, GroupElement } from './document';
import {
  GRADIENT_HALF_PX,
  sameGradient,
  withFocalPoint,
  withMatrix,
  type Gradient,
  type GradientKind,
} from './gradient';
import { distanceToSegment, segmentBounds, type Box, type Point, type Segment } from './geometry';
import { groupsOnly, hasShapeParts, isMatrixOnly, pickableGroupAt, type FrameEdit, type FrameSelection } from './group';
import { hitTest, lift, partsAt, reliftParts, selectionChanged, type SelectionParts } from './selection';
import { directedSeg, fillAt, sameBitmapFill, sameFill, sameStroke, shapeBounds, shapeFaces, type Edge, type Fill, type Shape, type Stroke } from './shape';

export type GradientHandle = 'center' | 'focal' | 'width' | 'size' | 'rotate';

/** Alcance das alças em px de tela (escolha do Flush; e w-re). */
export const GRADIENT_HANDLE_REACH_PX = { center: 4, width: 5.5, size: 5, rotate: 5 } as const;
/** O triângulo do foco: largura 11, altura 10, ponta 1 px acima do ponto focal. */
export const FOCAL_TRIANGLE_PX = { halfWidth: 5.5, height: 10, gap: 1 } as const;
/** Desenho das alças em px de tela. */
export const GRADIENT_HANDLE_PX = { center: 9, width: 11, size: 10, rotate: 10 } as const;
/** Menor comprimento de uma coluna da matriz: a largura levada ao centro (decisão 4). */
export const MIN_GRADIENT_SCALE = 8 / 65536;
/** Ângulos das alças do radial na borda, no espaço do gradiente (y para baixo). */
export const RADIAL_SIZE_DEGREES = 15;
export const RADIAL_ROTATE_DEGREES = 30;
/** Cores medidas nos PNGs do original (como GROUP_HIGHLIGHT_COLOR: desenho do palco, não da interface). */
export const GRADIENT_LINE_COLOR = '#00a8ff';
export const GRADIENT_AXIS_COLOR = '#0066ff';
export const GRADIENT_CIRCLE_COLOR = '#404040';

/** A pintura editada, como está guardada: a identidade de "mesmo preenchimento" (sameFill / sameStroke). */
export type GradientPaintRef = { readonly kind: 'fill'; readonly fill: Fill } | { readonly kind: 'stroke'; readonly stroke: Stroke };

/** O que a ferramenta edita. */
export interface GradientTarget {
  /** Elementos a partir do conteúdo do quadro: [] = desenho solto; [i] = elements[i]; [i, j] = elements[i].elements[j]… */
  readonly path: readonly number[];
  readonly paint: GradientPaintRef;
  /** Caixa (coordenadas da forma em `path`, sem traço) cuja projeção dá o comprimento das retas do linear e a altura das alças. */
  readonly box: Box;
  /** Conteúdo → palco: as matrizes dos elementos de `path` compostas (IDENTITY no desenho solto). */
  readonly place: Matrix;
  /** Preenchimento de bitmap: o ladrilho das alças (fixo do clique até soltar a seleção). Ausente nos gradientes. */
  readonly tile?: BitmapTile;
}

/** O alvo é um preenchimento de bitmap (com o ladrilho): as alças são as do bitmap, não as do gradiente. */
export const isBitmapTarget = (t: GradientTarget): t is GradientTarget & { readonly tile: BitmapTile } => t.tile !== undefined && t.paint.kind === 'fill' && !!t.paint.fill.bitmap;

/** O gradiente do alvo (o da pintura). Só para alvo de gradiente: quem chama testa isBitmapTarget antes. */
export const targetGradient = (t: GradientTarget): Gradient => (t.paint.kind === 'fill' ? t.paint.fill.gradient! : t.paint.stroke.gradient!);

// ---------- Alças ----------

/** As alças no palco (place ∘ espaço do conteúdo). */
export interface GradientHandles {
  readonly kind: GradientKind;
  /** Linear: as duas retas [esquerda, direita], cada uma [ponta de cima (vmin), ponta de baixo (vmax)]. Radial: [eixo de −H a +H]. */
  readonly lines: readonly (readonly [Point, Point])[];
  /** Radial: place ∘ matriz do gradiente (o círculo de raio GRADIENT_HALF_PX levado por ela é a elipse); linear: null. */
  readonly ellipse: Matrix | null;
  readonly center: Point;
  readonly width: Point;
  readonly rotate: Point;
  /** Radial. */
  readonly size: Point | null;
  /** Radial: o ponto focal no eixo (o triângulo fica acima dele). */
  readonly focal: Point | null;
  /** Direção unitária do eixo x do gradiente no palco (o giro do triângulo do foco). */
  readonly axis: Point;
}

const unit = (v: Point, fallback: Point = [1, 0]): Point => {
  const len = Math.hypot(v[0], v[1]);
  return len < 1e-12 ? fallback : [v[0] / len, v[1] / len];
};

/** As alças no espaço do conteúdo, levadas por `place`. */
function handlesOf(g: Gradient, box: Box, place: Matrix): GradientHandles {
  const m = g.matrix;
  const H = GRADIENT_HALF_PX;
  const at = (p: Point): Point => applyMatrix(place, p);
  const axisOf = (): Point => {
    const d = unit([place.a * m.a + place.c * m.b, place.b * m.a + place.d * m.b]);
    return d;
  };
  if (g.kind === 'radial') {
    const rad = (deg: number): Point => at(applyMatrix(m, [H * Math.cos((deg * Math.PI) / 180), H * Math.sin((deg * Math.PI) / 180)]));
    return {
      kind: 'radial',
      lines: [[at(applyMatrix(m, [-H, 0])), at(applyMatrix(m, [H, 0]))]],
      ellipse: compose(place, m),
      center: at([m.tx, m.ty]),
      width: at(applyMatrix(m, [H, 0])),
      rotate: rad(RADIAL_ROTATE_DEGREES),
      size: rad(RADIAL_SIZE_DEGREES),
      focal: at(applyMatrix(m, [(H * (g.focalPoint ?? 0)) / 255, 0])),
      axis: axisOf(),
    };
  }
  const len = Math.hypot(m.a, m.b);
  const u: Point = unit([m.a, m.b]);
  const v: Point = [-u[1], u[0]];
  const corners: Point[] = [[box.minX, box.minY], [box.maxX, box.minY], [box.minX, box.maxY], [box.maxX, box.maxY]];
  const vs = corners.map((c) => c[0] * v[0] + c[1] * v[1]);
  const vmin = Math.min(...vs);
  const vmax = Math.max(...vs);
  const vmid = (vmin + vmax) / 2;
  const cu = m.tx * u[0] + m.ty * u[1];
  const uL = cu - H * len;
  const uR = cu + H * len;
  const pt = (s: number, w: number): Point => at([s * u[0] + w * v[0], s * u[1] + w * v[1]]);
  return {
    kind: 'linear',
    lines: [
      [pt(uL, vmin), pt(uL, vmax)],
      [pt(uR, vmin), pt(uR, vmax)],
    ],
    ellipse: null,
    center: pt(cu, vmid),
    width: pt(uR, vmid),
    rotate: pt(uR, vmin),
    size: null,
    focal: null,
    axis: axisOf(),
  };
}

export function gradientHandles(t: GradientTarget): GradientHandles {
  return handlesOf(targetGradient(t), t.box, t.place);
}

const dist = (a: Point, b: Point): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** A alça sob p (palco); `pixel` = px do palco por px de tela (1 / zoom). Ordem: centro, foco, largura, tamanho, giro; null = nenhuma. */
export function gradientHandleAt(h: GradientHandles, p: Point, pixel: number): GradientHandle | null {
  const R = GRADIENT_HANDLE_REACH_PX;
  if (dist(p, h.center) <= R.center * pixel) return 'center';
  if (h.focal) {
    const perp: Point = [-h.axis[1], h.axis[0]];
    const d: Point = [p[0] - h.focal[0], p[1] - h.focal[1]];
    const along = d[0] * h.axis[0] + d[1] * h.axis[1];
    const across = d[0] * perp[0] + d[1] * perp[1];
    const T = FOCAL_TRIANGLE_PX;
    if (Math.abs(along) <= T.halfWidth * pixel && across <= -T.gap * pixel && across >= -(T.gap + T.height) * pixel) return 'focal';
  }
  {
    const perp: Point = [-h.axis[1], h.axis[0]];
    const d: Point = [p[0] - h.width[0], p[1] - h.width[1]];
    const along = d[0] * h.axis[0] + d[1] * h.axis[1];
    const across = d[0] * perp[0] + d[1] * perp[1];
    if (Math.abs(along) <= R.width * pixel && Math.abs(across) <= R.width * pixel) return 'width';
  }
  if (h.size && dist(p, h.size) <= R.size * pixel) return 'size';
  if (dist(p, h.rotate) <= R.rotate * pixel) return 'rotate';
  return null;
}

// ---------- Arrastar ----------

/**
 * O gradiente depois de arrastar `handle` até `mouse` (palco), a partir de `t` como estava no aperto. Só depende do ponto (não do caminho,
 * nem do Shift). O mouse vai ao espaço do conteúdo por place⁻¹ (singular: devolve o gradiente igual). Resultado em withMatrix (grade
 * 16.16 e twips) e withFocalPoint.
 */
export function dragGradientHandle(t: GradientTarget, handle: GradientHandle, mouse: Point): Gradient {
  const g = targetGradient(t);
  const inv = invert(t.place);
  if (!inv) return g;
  const M = applyMatrix(inv, mouse);
  const m = g.matrix;
  const H = GRADIENT_HALF_PX;
  const C: Point = [m.tx, m.ty];
  const len = Math.hypot(m.a, m.b);
  const u = unit([m.a, m.b]);
  if (handle === 'center') return withMatrix(g, { ...m, tx: M[0], ty: M[1] });
  if (handle === 'width') {
    const half = Math.abs((M[0] - C[0]) * u[0] + (M[1] - C[1]) * u[1]);
    const target = Math.max(half / H, MIN_GRADIENT_SCALE);
    return withMatrix(g, len < 1e-12 ? { ...m, a: target, b: 0 } : { ...m, a: (m.a * target) / len, b: (m.b * target) / len });
  }
  if (handle === 'size') {
    const base = handlesOf(g, t.box, IDENTITY).size;
    if (!base) return g;
    const k = dist(M, C) / Math.max(dist(base, C), 1e-12);
    const col = (x: number, y: number): [number, number] => {
      const l = Math.hypot(x, y);
      if (l < 1e-12) return [x, y];
      const f = Math.max(k, MIN_GRADIENT_SCALE / l);
      return [x * f, y * f];
    };
    const [a, b] = col(m.a, m.b);
    const [c, d] = col(m.c, m.d);
    return withMatrix(g, { ...m, a, b, c, d });
  }
  if (handle === 'rotate') {
    const R0 = handlesOf(g, t.box, IDENTITY).rotate;
    const theta = Math.atan2(M[1] - C[1], M[0] - C[0]) - Math.atan2(R0[1] - C[1], R0[0] - C[0]);
    const cos = Math.cos(theta);
    const sin = Math.sin(theta);
    return withMatrix(g, { ...m, a: cos * m.a - sin * m.b, b: sin * m.a + cos * m.b, c: cos * m.c - sin * m.d, d: sin * m.c + cos * m.d });
  }
  // Foco: só no radial.
  if (g.kind !== 'radial' || len < 1e-12) return g;
  const p = ((M[0] - C[0]) * u[0] + (M[1] - C[1]) * u[1]) / (len * H);
  return withFocalPoint(g, Math.trunc(255 * p));
}

// ---------- Trocar a pintura ----------

/**
 * Troca, em toda a forma, cada lado com sameFill (ou cada traço com sameStroke) igual a `paint` pela mesma pintura com `next` (um objeto
 * só, compartilhado). Geometria e `run` intactos; nada mudou → a própria forma. Sem cleanupShape.
 */
export function retargetPaint(shape: Shape, paint: GradientPaintRef, next: Gradient): Shape {
  let changed = false;
  let newFill: Fill | undefined;
  let newStroke: Stroke | undefined;
  const fillFor = (f: Fill): Fill => (newFill ??= { ...f, gradient: next });
  const strokeFor = (s: Stroke): Stroke => (newStroke ??= { ...s, gradient: next });
  const edges = shape.edges.map((e): Edge => {
    let left = e.left;
    let right = e.right;
    let stroke = e.stroke;
    if (paint.kind === 'fill') {
      if (left && sameFill(left, paint.fill)) left = fillFor(left);
      if (right && sameFill(right, paint.fill)) right = fillFor(right);
    } else if (stroke && sameStroke(stroke, paint.stroke)) stroke = strokeFor(stroke);
    if (left === e.left && right === e.right && stroke === e.stroke) return e;
    changed = true;
    return { ...e, left, right, stroke };
  });
  if (!changed || (paint.kind === 'fill' ? sameGradient(paint.fill.gradient, next) : sameGradient(paint.stroke.gradient, next))) return shape;
  return { edges };
}

// ---------- O clique ----------

/** O clique da ferramenta num conteúdo de quadro já sem seleção levantada. */
export interface GradientPick {
  /** Há algo sob p (forma, traço ou elemento): quem chama não desce para a camada de baixo. */
  readonly hit: boolean;
  /** null = cor sólida, vazio, instância ou nada. */
  readonly target: GradientTarget | null;
  /** Desenho solto: lift das partes clicadas; Drawing Object: groupsOnly; grupo comum e sem alvo: null. */
  readonly selection: FrameSelection | null;
}

const unionBox = (a: Box | null, b: Box): Box =>
  a ? { minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) } : b;

const boxOfEdges = (edges: readonly Edge[]): Box | null => edges.reduce<Box | null>((box, e) => unionBox(box, segmentBounds(e.seg)), null);
const boxOfSegs = (segs: readonly Segment[]): Box | null => segs.reduce<Box | null>((box, s) => unionBox(box, segmentBounds(s)), null);
const NO_BOX: Box = { minX: 0, minY: 0, maxX: 0, maxY: 0 };

/**
 * O que o clique em p pega numa forma: a pintura sob o ponto (com gradiente ou bitmap, ou não) e a caixa da parte clicada. Um bitmap
 * sem item na Library (apagado) conta como sólido; o com item leva o ladrilho que contém o ponto.
 */
function paintAt(shape: Shape, p: Point, tolerance: number, bitmaps: BitmapSizes): { paint: GradientPaintRef | null; box: Box; parts: SelectionParts; tile?: BitmapTile } | null {
  const parts = partsAt(shape, p, tolerance, false);
  const hit = hitTest(shape, p, tolerance);
  if (!parts || !hit) return null;
  if (hit.kind === 'stroke') {
    const stroke = shape.edges[hit.edge]!.stroke!;
    const box = boxOfEdges([...parts.strokes].map((i) => shape.edges[i]!)) ?? NO_BOX;
    return { paint: stroke.gradient ? { kind: 'stroke', stroke } : null, box, parts };
  }
  const box = boxOfSegs(hit.face.loops.flat().map((es) => directedSeg(shape, es))) ?? NO_BOX;
  const fill = hit.face.fill;
  if (fill.bitmap) {
    const size = bitmaps(fill.bitmap.mediaId);
    const tile = size ? bitmapTileAt(fill.bitmap.matrix, size, p) : null;
    return tile ? { paint: { kind: 'fill', fill }, box, parts, tile } : { paint: null, box, parts };
  }
  return { paint: fill.gradient ? { kind: 'fill', fill } : null, box, parts };
}

/** O elemento no caminho `path` a partir do conteúdo. */
function elementAtPath(content: FrameContent, path: readonly number[]): GroupElement | undefined {
  let list: readonly GroupElement[] = content.elements;
  let e: GroupElement | undefined;
  for (const i of path) {
    e = list[i];
    if (!e) return undefined;
    list = e.elements;
  }
  return e;
}

/** A forma do alvo: o desenho solto ou a do elemento em `path`. */
function shapeOfTarget(content: FrameContent, path: readonly number[]): Shape | undefined {
  return path.length === 0 ? content.shape : elementAtPath(content, path)?.shape;
}

/** Desce num elemento (Drawing Object ou grupo) procurando a pintura com gradiente sob `p` (coordenadas do pai). Instâncias não entram. */
function targetInElement(e: GroupElement, p: Point, tolerance: number, path: readonly number[], outer: Matrix, drawingObject: boolean, bitmaps: BitmapSizes): GradientTarget | null | 'solid' {
  const place = e.matrix ? compose(outer, e.matrix) : outer;
  const inv = e.matrix ? invert(e.matrix) : IDENTITY;
  if (!inv) return null;
  const q = applyMatrix(inv, p);
  // Os de dentro ficam por cima da forma do elemento.
  const inner = pickableGroupAt(e.elements, q, tolerance);
  if (inner !== null && !isMatrixOnly(e.elements[inner]!)) {
    const found = targetInElement(e.elements[inner]!, q, tolerance, [...path, inner], place, false, bitmaps);
    if (found) return found;
  }
  const at = paintAt(e.shape, q, tolerance, bitmaps);
  if (!at) return null;
  if (!at.paint) return 'solid';
  return { path, paint: at.paint, box: drawingObject ? (shapeBounds(e.shape) ?? NO_BOX) : at.box, place, ...(at.tile ? { tile: at.tile } : {}) };
}

export function gradientPickAt(content: FrameContent, p: Point, tolerance: number, bitmaps: BitmapSizes): GradientPick {
  const index = pickableGroupAt(content.elements, p, tolerance);
  if (index !== null) {
    const e = content.elements[index]!;
    if (isMatrixOnly(e)) return { hit: true, target: null, selection: null };
    const found = targetInElement(e, p, tolerance, [index], IDENTITY, e.drawingObject === true, bitmaps);
    const target = found && found !== 'solid' ? found : null;
    return { hit: true, target, selection: target && e.drawingObject ? groupsOnly(content.shape, [index]) : null };
  }
  const at = paintAt(content.shape, p, tolerance, bitmaps);
  if (!at) return { hit: false, target: null, selection: null };
  if (!at.paint) return { hit: true, target: null, selection: null };
  return {
    hit: true,
    target: { path: [], paint: at.paint, box: at.box, place: IDENTITY, ...(at.tile ? { tile: at.tile } : {}) },
    selection: { lifted: lift(content.shape, at.parts), groups: [] },
  };
}

/** A primeira pintura com gradiente (ou bitmap com item na Library) de uma forma: preenchimentos, depois traços (a ordem de arestas). */
function firstGradientPaint(shape: Shape, bitmaps: BitmapSizes): GradientPaintRef | null {
  for (const e of shape.edges) for (const f of [e.left, e.right]) if (f?.gradient || (f?.bitmap && bitmaps(f.bitmap.mediaId))) return { kind: 'fill', fill: f };
  for (const e of shape.edges) if (e.stroke?.gradient) return { kind: 'stroke', stroke: e.stroke };
  return null;
}

/**
 * O alvo de bitmap com o ladrilho: o dado (`tile`, o do clique), senão o do ponto `at` (coordenadas do pai do elemento), senão o que contém o
 * centro da caixa do alvo. O ladrilho dado ou do alvo só vale com o tamanho do bitmap de agora: depois de trocar o bitmap pelo Color (a
 * seleção fica), o do clique é de outro tamanho e as alças sairiam com a moldura e as escalas do bitmap anterior. Alvo que não é de bitmap
 * volta igual; bitmap sem item ou sem inversa: null (sem alças).
 */
function withBitmapTile(t: GradientTarget, at: Point | null, tile: BitmapTile | undefined, bitmaps: BitmapSizes): GradientTarget | null {
  const fill = t.paint.kind === 'fill' ? t.paint.fill : null;
  if (!fill?.bitmap) return t;
  const size = bitmaps(fill.bitmap.mediaId);
  if (!size) return null;
  const inverse = invert(t.place);
  const local: Point | null = at && inverse ? applyMatrix(inverse, at) : null;
  const center: Point = [(t.box.minX + t.box.maxX) / 2, (t.box.minY + t.box.maxY) / 2];
  const ofSize = (k: BitmapTile | undefined): BitmapTile | undefined => (k && k.width === size.width && k.height === size.height ? k : undefined);
  const found = ofSize(tile) ?? ofSize(t.tile) ?? bitmapTileAt(fill.bitmap.matrix, size, local ?? center);
  return found ? { ...t, tile: found } : null;
}

/**
 * As alças à vista agora: da seleção (uma região ou um trecho com gradiente da parte solta parada, lido em `lifted.floating`; um Drawing
 * Object, a pintura com gradiente sob `at` dentro dele, senão a primeira em ordem de arestas), ou, sem seleção, o grupo comum sob `at`
 * (gradientPickAt). null nos outros casos.
 */
export function gradientTargetNow(content: FrameContent, sel: FrameSelection | null, at: Point | null, tolerance: number, bitmaps: BitmapSizes, tile?: BitmapTile): GradientTarget | null {
  if (!sel) {
    if (!at) return null;
    const target = gradientPickAt(content, at, tolerance, bitmaps).target;
    return target && target.path.length > 0 ? withBitmapTile(target, at, tile, bitmaps) : null;
  }
  if (hasShapeParts(sel)) {
    if (sel.groups.length > 0 || selectionChanged(sel.lifted)) return null;
    const floating = sel.lifted.floating;
    if (shapeFaces(floating).length > 1) return null;
    const paint = firstGradientPaint(floating, bitmaps);
    if (!paint) return null;
    // Os traços soltos com o preenchimento ao lado: só a pintura achada manda; a caixa é a da parte selecionada.
    return withBitmapTile({ path: [], paint, box: shapeBounds(floating) ?? NO_BOX, place: IDENTITY }, at, tile, bitmaps);
  }
  if (sel.groups.length !== 1) return null;
  const index = sel.groups[0]!;
  const e = content.elements[index];
  if (!e || isMatrixOnly(e) || !e.drawingObject) return null;
  const found = at ? targetInElement(e, at, tolerance, [index], IDENTITY, true, bitmaps) : null;
  if (found && found !== 'solid') return withBitmapTile(found, at, tile, bitmaps);
  const paint = firstGradientPaint(e.shape, bitmaps);
  if (!paint) return null;
  return withBitmapTile({ path: [index], paint, box: shapeBounds(e.shape) ?? NO_BOX, place: e.matrix ?? IDENTITY }, at, tile, bitmaps);
}

// ---------- Escrever no quadro ----------

/**
 * A pintura `t` com `next` no quadro. Desenho solto: a seleção levantada parada é refeita sobre o `original` trocado (retargetPaint +
 * lift, `repainted: true`); `content` não muda (como repaintLifted). Drawing Object e grupo: o elemento em `path` recebe
 * `{ ...e, shape: retargetPaint(e.shape, …) }` (matriz, lastSelection, pivot e marcas ficam; nada é incorporado); a seleção não muda.
 * Pré-condição: a seleção não foi movida nem transformada (selectionChanged false).
 */
export function applyGradientEdit(content: FrameContent, sel: FrameSelection | null, t: GradientTarget, next: Gradient): FrameEdit {
  return applyShapeEdit(content, sel, t, (shape) => retargetPaint(shape, t.paint, next));
}

// ---------- As duas famílias de alça pelo mesmo caminho (o palco não sabe qual é) ----------

/** As alças do bitmap do alvo (o ladrilho do clique), no palco. Só para alvo de bitmap. */
export function bitmapTargetHandles(t: GradientTarget & { readonly tile: BitmapTile }): BitmapHandles {
  return bitmapHandles((t.paint as { readonly fill: Fill }).fill.bitmap!.matrix, t.tile, t.place);
}

/** A alça sob p, do gradiente ou do bitmap do alvo; null = nenhuma. */
export function targetHandleAt(t: GradientTarget, p: Point, pixel: number): GradientHandle | BitmapHandle | null {
  return isBitmapTarget(t) ? bitmapHandleAt(bitmapTargetHandles(t), p, pixel) : gradientHandleAt(gradientHandles(t), p, pixel);
}

/** Os eixos u e v unitários das alças no palco: o giro dos cursores (o do gradiente tem só o eixo e o perpendicular). */
export function targetAxes(t: GradientTarget): { readonly u: Point; readonly v: Point } {
  if (isBitmapTarget(t)) {
    const h = bitmapTargetHandles(t);
    return { u: h.axisU, v: h.axisV };
  }
  const { axis } = gradientHandles(t);
  return { u: axis, v: [-axis[1], axis[0]] };
}

/** O arraste da alça `handle` até o mouse `p` aplicado ao alvo (gradiente ou bitmap): a edição do quadro. */
export function applyHandleDrag(content: FrameContent, sel: FrameSelection | null, t: GradientTarget, handle: GradientHandle | BitmapHandle, p: Point): FrameEdit {
  if (isBitmapTarget(t)) return applyBitmapEdit(content, sel, t, dragBitmapHandle((t.paint as { readonly fill: Fill }).fill.bitmap!.matrix, t.tile, t.place, handle as BitmapHandle, p));
  return applyGradientEdit(content, sel, t, dragGradientHandle(t, handle as GradientHandle, p));
}

/** Como retargetPaint: cada lado com sameFill igual a `fill` (de bitmap) ganha o mesmo bitmap com `matrix` (um objeto só, compartilhado). */
export function retargetBitmap(shape: Shape, fill: Fill, matrix: Matrix): Shape {
  if (!fill.bitmap) return shape;
  let changed = false;
  let made: Fill | undefined;
  const swap = (f: Fill): Fill => (made ??= { ...f, bitmap: { ...f.bitmap!, matrix } });
  const edges = shape.edges.map((e): Edge => {
    const left = e.left && sameFill(e.left, fill) ? swap(e.left) : e.left;
    const right = e.right && sameFill(e.right, fill) ? swap(e.right) : e.right;
    if (left === e.left && right === e.right) return e;
    changed = true;
    return { ...e, left, right };
  });
  return !changed || sameBitmapFill(fill.bitmap, made!.bitmap) ? shape : { edges };
}

/** Como applyGradientEdit, com a matriz nova do bitmap do alvo (a pintura `t.paint.fill`). */
export function applyBitmapEdit(content: FrameContent, sel: FrameSelection | null, t: GradientTarget, matrix: Matrix): FrameEdit {
  const fill = t.paint.kind === 'fill' ? t.paint.fill : null;
  return fill ? applyShapeEdit(content, sel, t, (shape) => retargetBitmap(shape, fill, matrix)) : { content, selection: sel };
}

/** A escrita no quadro das duas edições: `retarget` troca a pintura na forma do alvo. */
function applyShapeEdit(content: FrameContent, sel: FrameSelection | null, t: GradientTarget, retarget: (shape: Shape) => Shape): FrameEdit {
  if (t.path.length === 0) {
    if (!sel) return { content, selection: sel };
    const original = retarget(sel.lifted.original);
    if (original === sel.lifted.original) return { content, selection: sel };
    const relifted = reliftParts({ ...sel.lifted, original }, sel.lifted.parts);
    return { content, selection: { ...sel, lifted: { ...relifted, repainted: true } } };
  }
  const update = (list: readonly GroupElement[], path: readonly number[]): readonly GroupElement[] =>
    list.map((e, i) => {
      if (i !== path[0]) return e;
      if (path.length === 1) {
        const shape = retarget(e.shape);
        return shape === e.shape ? e : { ...e, shape };
      }
      const elements = update(e.elements, path.slice(1));
      return elements === e.elements ? e : { ...e, elements };
    });
  const elements = update(content.elements, t.path);
  const changed = elements.some((e, i) => e !== content.elements[i]);
  return { content: changed ? { shape: content.shape, elements } : content, selection: sel };
}

/** Escolher a ferramenta com esta seleção a mantém: parada e com alvo (gradientTargetNow sem ponto). Senão quem chama solta. */
export function gradientToolKeepsSelection(content: FrameContent, sel: FrameSelection | null, tolerance: number, bitmaps: BitmapSizes): boolean {
  if (!sel) return false;
  if (hasShapeParts(sel) && selectionChanged(sel.lifted)) return false;
  return gradientTargetNow(content, sel, null, tolerance, bitmaps) !== null;
}

// ---------- Cursor ----------

/** O cursor: a alça (do gradiente ou do bitmap); 'paint' sobre a pintura do alvo ou a até 2 px de tela de uma reta do linear; null = a seta. */
export type GradientHover = GradientHandle | BitmapHandle | 'paint' | null;

const sameAppearance = (a: Gradient, b: Gradient): boolean =>
  a.kind === b.kind && a.stops.length === b.stops.length && a.stops.every((s, i) => s.color === b.stops[i]!.color && s.position === b.stops[i]!.position);

export function gradientHoverAt(content: FrameContent, t: GradientTarget, p: Point, pixel: number, tolerance: number): GradientHover {
  if (isBitmapTarget(t)) return bitmapHoverAt(content, t, p, pixel, tolerance);
  const h = gradientHandles(t);
  const handle = gradientHandleAt(h, p, pixel);
  if (handle) return handle;
  if (h.kind === 'linear') {
    for (const [a, b] of h.lines) {
      const seg: Segment = { a, b, c: a, line: true } as Segment;
      if (distanceToSegment(seg, p) <= 2 * pixel) return 'paint';
    }
  }
  const shape = shapeOfTarget(content, t.path);
  const inv = invert(t.place);
  if (!shape || !inv) return null;
  const q = applyMatrix(inv, p);
  const g = targetGradient(t);
  const hit = hitTest(shape, q, tolerance);
  if (!hit) return null;
  if (hit.kind === 'stroke') {
    const s = shape.edges[hit.edge]!.stroke!;
    return s.gradient && sameAppearance(s.gradient, g) ? 'paint' : null;
  }
  const f = fillAt(shape, q);
  return f?.gradient && sameAppearance(f.gradient, g) ? 'paint' : null;
}

/** O cursor sobre o alvo de bitmap: a alça do ladrilho ou o mesmo bitmap sob o ponto. */
function bitmapHoverAt(content: FrameContent, t: GradientTarget & { readonly tile: BitmapTile }, p: Point, pixel: number, tolerance: number): GradientHover {
  const fill = (t.paint as { readonly fill: Fill }).fill;
  const handle = bitmapHandleAt(bitmapHandles(fill.bitmap!.matrix, t.tile, t.place), p, pixel);
  if (handle) return handle;
  const shape = shapeOfTarget(content, t.path);
  const inv = invert(t.place);
  if (!shape || !inv) return null;
  const q = applyMatrix(inv, p);
  const hit = hitTest(shape, q, tolerance);
  if (!hit || hit.kind === 'stroke') return null;
  return fillAt(shape, q)?.bitmap?.mediaId === fill.bitmap!.mediaId ? 'paint' : null;
}
