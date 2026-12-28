// O estilo de canvas de uma pintura com gradiente: sem conta nova, só liga as funções do core (rampa, Overflow, eixo,
// círculo e paradas) ao CanvasGradient. Radial em elipse (a matriz não é uma semelhança) é pintado com a matriz no contexto.

import { applyMatrix, invert } from '../core/affine';
import type { Box, Point, Segment } from '../core/geometry';
import { segmentBounds } from '../core/geometry';
import { GRADIENT_HALF_PX, gradientCanvasStops, gradientSpan, linearAxis, overflowScale, radialCircle, type Gradient } from '../core/gradient';
import type { Fill } from '../core/shape';
import { context2d, newCanvas, type ScratchCanvas } from './canvasFactory';

type Stops = { offset: number; color: string }[];
const stopsCache = new WeakMap<Gradient, Map<string, Stops>>();

/** As paradas do gradiente para [from, to] em s, guardadas por gradiente (o palco redesenha a cada movimento do mouse). */
function stopsFor(g: Gradient, from: number, to: number): Stops {
  let byRange = stopsCache.get(g);
  if (!byRange) stopsCache.set(g, (byRange = new Map()));
  const key = `${from}|${to}`;
  let stops = byRange.get(key);
  if (!stops) byRange.set(key, (stops = gradientCanvasStops(g, from, to)));
  return stops;
}

function withStops(grad: CanvasGradient, stops: Stops): CanvasGradient {
  for (const s of stops) grad.addColorStop(s.offset, s.color);
  return grad;
}

/** A caixa que cobre os segmentos; null sem segmentos. */
export function boxOfSegments(segs: readonly Segment[]): Box | null {
  let box: Box | null = null;
  for (const s of segs) {
    const b = segmentBounds(s);
    box = box ? { minX: Math.min(box.minX, b.minX), minY: Math.min(box.minY, b.minY), maxX: Math.max(box.maxX, b.maxX), maxY: Math.max(box.maxY, b.maxY) } : b;
  }
  return box;
}

/**
 * O estilo de canvas de `paint` sobre a caixa `box` (px do palco): a cor sólida; o linear pelo eixo da matriz; o radial semelhança pelo
 * círculo. As paradas cobrem o intervalo de s que a caixa alcança (Repeat e Reflect repetem a rampa). null = radial em elipse: quem chama
 * usa fillEllipse ou strokeEllipse.
 */
export function canvasPaint(ctx: CanvasRenderingContext2D, paint: Fill, box: Box): string | CanvasGradient | null {
  const g = paint.gradient;
  if (!g) return paint.color;
  const { from, to } = gradientSpan(g, box);
  if (g.kind === 'linear') {
    const axis = linearAxis(g);
    if (!axis) return paint.color;
    const at = (s: number): Point => [axis.p0[0] + s * (axis.p1[0] - axis.p0[0]), axis.p0[1] + s * (axis.p1[1] - axis.p0[1])];
    const a = at(from);
    const b = at(to);
    // Medido f-grad-stops: o original dá ao pixel a cor da rampa na quina dele, não no centro (o canvas amostra no centro).
    // Com as células de 1/256 isso desloca a rampa meio pixel para a direita e para baixo; só se vê onde a rampa muda mais de 8 por célula.
    // O Repeat e o Reflect já têm o ajuste de REPEAT_SCALE, medido sem separar esta causa.
    const o = g.overflow === 'extend' ? 0.5 : 0;
    return withStops(ctx.createLinearGradient(a[0] + o, a[1] + o, b[0] + o, b[1] + o), stopsFor(g, from, to));
  }
  // O radial com foco é pintado no espaço do gradiente (o cone do foco), como a elipse.
  if (g.focalPoint) return null;
  const circle = radialCircle(g);
  if (!circle) return null;
  const [cx, cy] = circle.center;
  return withStops(ctx.createRadialGradient(cx, cy, from * circle.radius, cx, cy, to * circle.radius), stopsFor(g, from, to));
}

/** O retângulo de `box` levado ao espaço do gradiente (matriz⁻¹); null com a matriz singular. */
function boxInGradientSpace(g: Gradient, box: Box): { x: number; y: number; w: number; h: number } | null {
  const inv = invert(g.matrix);
  if (!inv) return null;
  const k = overflowScale(g);
  const pts = ([[box.minX, box.minY], [box.maxX, box.minY], [box.minX, box.maxY], [box.maxX, box.maxY]] as Point[]).map((p) => applyMatrix(inv, [p[0] / k, p[1] / k]));
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const x = Math.min(...xs) - 1;
  const y = Math.min(...ys) - 1;
  return { x, y, w: Math.max(...xs) + 1 - x, h: Math.max(...ys) + 1 - y };
}

/** O radial em elipse: círculo de raio GRADIENT_HALF_PX no espaço do gradiente, com a matriz no contexto. */
function paintInGradientSpace(ctx: CanvasRenderingContext2D, g: Gradient, box: Box): void {
  const r = boxInGradientSpace(g, box);
  if (!r) return;
  const m = g.matrix;
  const { to } = gradientSpan(g, box);
  ctx.save();
  const k = overflowScale(g);
  ctx.transform(m.a * k, m.b * k, m.c * k, m.d * k, m.tx * k, m.ty * k);
  // O círculo de razão s tem centro F + s(C − F) e raio s·H (F = o foco no eixo x); sem foco, F = 0 e é o de sempre.
  const fx = (GRADIENT_HALF_PX * (g.focalPoint ?? 0)) / 255;
  ctx.fillStyle = withStops(ctx.createRadialGradient(fx, 0, 0, fx * (1 - to), 0, GRADIENT_HALF_PX * to), stopsFor(g, 0, to));
  ctx.fillRect(r.x, r.y, r.w, r.h);
  ctx.restore();
}

/** Preenche `path` com um radial em elipse: recorte pelo caminho e o gradiente no espaço dele. */
export function fillEllipse(ctx: CanvasRenderingContext2D, path: Path2D, g: Gradient, box: Box, rule: CanvasFillRule = 'nonzero'): void {
  ctx.save();
  ctx.clip(path, rule);
  paintInGradientSpace(ctx, g, box);
  ctx.restore();
}

/** O canvas à parte do strokeEllipse, um só para todos os lotes: criar um do tamanho da tela a cada lote pesava no arraste. */
let ellipseLayer: ScratchCanvas | null = null;

/** O canvas à parte do tamanho da tela, limpo: redimensionado só quando a tela muda (mudar o tamanho já limpa). Sem contexto 2D (o context2d lança), null: o traço é pulado, como antes. */
function ellipseLayerFor(width: number, height: number): CanvasRenderingContext2D | null {
  ellipseLayer ??= newCanvas();
  let lc: CanvasRenderingContext2D;
  try {
    lc = context2d(ellipseLayer);
  } catch {
    return null;
  }
  if (ellipseLayer.width !== width || ellipseLayer.height !== height) {
    ellipseLayer.width = width;
    ellipseLayer.height = height;
  } else {
    lc.setTransform(1, 0, 0, 1, 0, 0);
    lc.globalCompositeOperation = 'source-over';
    lc.clearRect(0, 0, width, height);
  }
  return lc;
}

/** Traça `path` (largura, pontas e cantos já no ctx) com um radial em elipse. */
export function strokeEllipse(ctx: CanvasRenderingContext2D, path: Path2D, g: Gradient, box: Box): void {
  strokeMasked(ctx, path, (layer) => paintInGradientSpace(layer, g, box));
}

/**
 * Traça `path` (largura, pontas e cantos já no ctx) com o que `paint` desenhar: a máscara do traço num canvas à parte e 'source-in'. `paint` recebe o contexto
 * já na matriz de `ctx`.
 */
export function strokeMasked(ctx: CanvasRenderingContext2D, path: Path2D, paint: (layer: CanvasRenderingContext2D) => void): void {
  const { width, height } = ctx.canvas;
  const lc = ellipseLayerFor(width, height);
  if (!lc) return;
  const layer = lc.canvas;
  lc.setTransform(ctx.getTransform());
  lc.lineWidth = ctx.lineWidth;
  lc.lineCap = ctx.lineCap;
  lc.lineJoin = ctx.lineJoin;
  lc.miterLimit = ctx.miterLimit;
  lc.strokeStyle = '#000000'; // doc-color: máscara do traço
  lc.stroke(path);
  lc.globalCompositeOperation = 'source-in';
  lc.save();
  paint(lc);
  lc.restore();
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(layer, 0, 0);
  ctx.restore();
}
