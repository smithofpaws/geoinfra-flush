// Lock Fill: o botão das Options do Brush e do Paint Bucket e a matriz travada. Regras como o original.
// Estado do programa: fora do documento, do arquivo e do Desfazer. Código puro.

import { IDENTITY, type Matrix } from './affine';
import { bitmapLockMatrix } from './bitmapFill';
import type { FrameContent } from './document';
import { paintContent, type PaintResult } from './drawingObject';
import type { Point } from './geometry';
import { bakeElement, groupAt } from './group';
import { paintBucket, type BucketOptions, type PickedStyle } from './paint';
import { fillAt, type Fill } from './shape';

export interface LockFillState {
  readonly on: boolean;
  /** M: a matriz com que o balde e o Brush pintam o gradiente (ou o bitmap, a..d ÷ 20) com o Lock Fill ligado (palco, grade de gridMatrix). */
  readonly matrix: Matrix;
}

/** De fábrica: desligado (lf-*, "estava desligado no começo"), M = identidade. */
export const FACTORY_LOCK_FILL: LockFillState = { on: false, matrix: IDENTITY };

export const toggleLockFill = (s: LockFillState): LockFillState => ({ ...s, on: !s.on });

/** A matriz que a ferramenta deve usar como está: M com o Lock Fill ligado e preenchimento com gradiente ou bitmap; undefined = ajustar como sempre. */
export function lockedMatrix(s: LockFillState, fill: Fill | null): Matrix | undefined {
  return s.on && (fill?.gradient || fill?.bitmap) ? s.matrix : undefined;
}

/**
 * Depois de uma pintura do balde ou do Brush (`painted` = o preenchimento que ela pôs): desligado e com gradiente, M = a matriz dela; com
 * bitmap, a matriz dele nas unidades do gradiente (a..d × 20); senão nada muda. O original guarda uma M só para os dois.
 */
export function lockFillAfterPaint(s: LockFillState, painted: Fill | null): LockFillState {
  if (s.on) return s;
  if (painted?.gradient) return { ...s, matrix: painted.gradient.matrix };
  return painted?.bitmap ? { ...s, matrix: bitmapLockMatrix(painted.bitmap.matrix) } : s;
}

/** Um gradiente ou bitmap escolhido para a barra de preenchimento (Swatches, Type, célula da lista, amostra do seletor): M = identidade. */
export const lockFillAfterBarGradient = (s: LockFillState): LockFillState => ({ ...s, matrix: IDENTITY });

/**
 * Eyedropper, como o original: todo preenchimento pego (cor sólida, gradiente, bitmap, hachura) liga o Lock Fill. O gradiente põe M = a matriz da origem; o bitmap
 * põe M = a matriz da origem nas unidades do gradiente (a..d × 20: o balde a divide de volta e pinta com a da origem exata); sólido e hachura deixam M. Traço e
 * pixel de um bitmap não separado não mexem em nada (o mesmo objeto).
 */
export function lockFillAfterEyedropper(s: LockFillState, picked: PickedStyle): LockFillState {
  if (picked.kind !== 'fill') return s;
  const { fill } = picked;
  if (fill.gradient) return { on: true, matrix: fill.gradient.matrix };
  if (fill.bitmap) return { on: true, matrix: bitmapLockMatrix(fill.bitmap.matrix) };
  return { ...s, on: true };
}

/**
 * O clique do Paint Bucket num conteúdo de quadro (paintContent + paintBucket, como o paintAt do StageArea), com o Lock Fill: `options.lock`
 * = lockedMatrix(lock, fill). Pintou algo (kind 'painted', mudando ou não) com gradiente e o Lock Fill desligado: `lock` = lockFillAfterPaint
 * com o preenchimento que ficou no ponto (o do Drawing Object de cima sob p, já incorporado, ou o do desenho solto).
 */
export function bucketClick(
  content: FrameContent,
  p: Point,
  fill: Fill,
  tolerance: number,
  options: BucketOptions,
  lock: LockFillState,
): { result: PaintResult; lock: LockFillState } {
  const matrix = lockedMatrix(lock, fill);
  const result = paintContent(content, p, tolerance, (shape) => paintBucket(shape, p, fill, { ...options, ...(matrix ? { lock: matrix } : {}) }));
  if (result.kind !== 'painted' || (!fill.gradient && !fill.bitmap) || lock.on) return { result, lock };
  const index = groupAt(result.content.elements, p, tolerance);
  const shape = index !== null ? bakeElement(result.content.elements[index]!).shape : result.content.shape;
  return { result, lock: lockFillAfterPaint(lock, fillAt(shape, p)) };
}
