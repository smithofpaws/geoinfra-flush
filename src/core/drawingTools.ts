// O que as ferramentas de desenho produzem a partir de um arraste no palco.
import type { Point } from './geometry';
import { fitDrawnPaints } from './gradientPlace';
import { isPlainOval, ovalArcShape, type OvalOptions } from './ovalOptions';
import type { CornerRadii } from './rectangleOptions';
import { lineShape, ovalShape, roundedRectangleShape, type Fill, type Rect, type Shape, type Stroke } from './shape';
import type { ToolId } from './tools';

export interface DrawStyle {
  fill: Fill | null;
  stroke: Stroke | null;
}

export const DRAWING_TOOLS: ReadonlySet<ToolId> = new Set(['rectangle', 'oval', 'line']);

/** Com Shift: retângulo e oval viram quadrado e círculo, mantendo o canto inicial. */
export function constrainBox(start: Point, end: Point): Point {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const side = Math.max(Math.abs(dx), Math.abs(dy));
  return [start[0] + Math.sign(dx || 1) * side, start[1] + Math.sign(dy || 1) * side];
}

/** Com Shift: a linha fica presa a múltiplos de 45°, mantendo o comprimento. */
export function constrainLine(start: Point, end: Point): Point {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const step = Math.PI / 4;
  const angle = Math.round(Math.atan2(dy, dx) / step) * step;
  const len = Math.hypot(dx, dy);
  return [start[0] + Math.round(Math.cos(angle) * len * 1e6) / 1e6, start[1] + Math.round(Math.sin(angle) * len * 1e6) / 1e6];
}

export interface DragOptions {
  /** Rectangle: os raios de cada canto (ausente = 0 nos quatro). */
  radii?: CornerRadii;
  /** Oval: Start/End angle, Inner radius e Close path (ausente = a oval de sempre). */
  oval?: OvalOptions;
  /** Rectangle e Oval: Alt apertado = a caixa a partir do centro (o ponto de partida é o centro). */
  alt?: boolean;
  /** O gesto do mouse: Rectangle e Oval não desenham quando largura ou altura é 0, ou as duas ≤ RECTANGLE_MIN_DRAG. */
  mouse?: boolean;
}

/** Arraste do mouse com as duas medidas até este tamanho (px do palco) não desenha retângulo (como o original). */
export const RECTANGLE_MIN_DRAG = 4;

/** A caixa do arraste da Rectangle e da Oval: Shift = quadrado do lado maior, Alt = espelhada em volta do começo; os dois juntos compõem. */
export function rectangleDragBox(start: Point, end: Point, shift: boolean, alt: boolean): Rect {
  const b = shift ? constrainBox(start, end) : end;
  if (!alt) return { left: start[0], top: start[1], right: b[0], bottom: b[1] };
  return { left: 2 * start[0] - b[0], top: 2 * start[1] - b[1], right: b[0], bottom: b[1] };
}

/** O arraste do mouse que não desenha retângulo. */
export function rectangleDragTooSmall(box: Rect): boolean {
  const w = Math.abs(box.right - box.left);
  const h = Math.abs(box.bottom - box.top);
  return w < 0.05 || h < 0.05 || (w <= RECTANGLE_MIN_DRAG && h <= RECTANGLE_MIN_DRAG);
}

/** Forma criada pela ferramenta, ou null se o arraste não produz nada (tamanho zero, sem cor). */
export function shapeFromDrag(tool: ToolId, start: Point, end: Point, shift: boolean, style: DrawStyle, opts: DragOptions = {}): Shape | null {
  if (tool === 'line') {
    const b = shift ? constrainLine(start, end) : end;
    if (!style.stroke || Math.hypot(b[0] - start[0], b[1] - start[1]) < 0.05) return null;
    return fitDrawnPaints(lineShape(start, b, style.stroke));
  }
  if (tool !== 'rectangle' && tool !== 'oval') return null;
  const b = opts.alt || opts.mouse ? null : shift ? constrainBox(start, end) : end;
  const box = b ? { left: start[0], top: start[1], right: b[0], bottom: b[1] } : rectangleDragBox(start, end, shift, !!opts.alt);
  if (opts.mouse ? rectangleDragTooSmall(box) : Math.abs(box.right - box.left) < 0.05 || Math.abs(box.bottom - box.top) < 0.05) return null;
  if (!style.fill && !style.stroke) return null;
  // O gradiente da barra ganha a matriz de cada gesto (caixa do retângulo; o raio do radial do Oval é f(M)).
  if (tool === 'rectangle') return fitDrawnPaints(roundedRectangleShape(box, opts.radii ?? 0, style.fill, style.stroke));
  const oval = opts.oval && !isPlainOval(opts.oval) ? ovalArcShape(box, opts.oval, style.fill, style.stroke) : ovalShape(box, style.fill, style.stroke);
  if (!oval) return null;
  return fitDrawnPaints(oval, { oval: Math.max(Math.abs(box.right - box.left), Math.abs(box.bottom - box.top)) / 2 });
}
