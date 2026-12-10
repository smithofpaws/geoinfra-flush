// Como pintar um preenchimento de bitmap: ladrilhado, borda estendida ou nada. Puro: quem desenha (contentDraw.ts) recebe o plano e põe os pixels. Regras
// como no original.
import { invert, applyMatrix, type Matrix } from './affine';
import type { BitmapItem } from './document';
import type { Box } from './geometry';
import type { BitmapFill } from './shape';

/** O original pinta de vermelho puro a forma cujo item de bitmap não existe. */
export const MISSING_BITMAP_FILL_COLOR = '#ff0000'; // doc-color

/** Origem em pixels do bitmap e destino em pixels do bitmap (antes da matriz). */
export interface BitmapPatch {
  readonly sx: number;
  readonly sy: number;
  readonly sw: number;
  readonly sh: number;
  readonly dx: number;
  readonly dy: number;
  readonly dw: number;
  readonly dh: number;
}

export type BitmapFillPlan =
  | { readonly kind: 'missing' } // o item não existe (ou não é bitmap): vermelho
  | { readonly kind: 'none' } // matriz sem inversa (det 0 ou não finito): nada
  | { readonly kind: 'tiled'; readonly matrix: Matrix; readonly smooth: boolean }
  | { readonly kind: 'clamped'; readonly matrix: Matrix; readonly smooth: boolean; readonly patches: readonly BitmapPatch[] };

const finite = (m: Matrix): boolean => [m.a, m.b, m.c, m.d, m.tx, m.ty].every(Number.isFinite);

/**
 * `item` = o bitmap da Library (undefined = ausente); `region` = a caixa da região pintada, no espaço da forma. Repetido: o padrão do canvas com a matriz. Não repetido: o
 * miolo, as 4 faixas de 1 px esticadas e os 4 cantos de 1 px que cobrem o que a região tem fora do bitmap (nenhum pedaço vazio); quem desenha recorta pelo caminho antes.
 */
export function bitmapFillPlan(fill: BitmapFill, item: Pick<BitmapItem, 'width' | 'height' | 'smoothing'> | undefined, region: Box): BitmapFillPlan {
  if (!item) return { kind: 'missing' };
  const m = fill.matrix;
  const inverse = finite(m) ? invert(m) : null;
  if (!inverse) return { kind: 'none' };
  const smooth = item.smoothing === true;
  if (!fill.clipped) return { kind: 'tiled', matrix: m, smooth };
  // A região no espaço do bitmap.
  const corners = [applyMatrix(inverse, [region.minX, region.minY]), applyMatrix(inverse, [region.maxX, region.minY]), applyMatrix(inverse, [region.minX, region.maxY]), applyMatrix(inverse, [region.maxX, region.maxY])];
  const us = corners.map((p) => p[0]);
  const vs = corners.map((p) => p[1]);
  if (![...us, ...vs].every(Number.isFinite)) return { kind: 'none' };
  const [minU, maxU, minV, maxV] = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)];
  const [w, h] = [item.width, item.height];
  const patches: BitmapPatch[] = [{ sx: 0, sy: 0, sw: w, sh: h, dx: 0, dy: 0, dw: w, dh: h }];
  const left = minU < 0;
  const right = maxU > w;
  const top = minV < 0;
  const bottom = maxV > h;
  if (left) patches.push({ sx: 0, sy: 0, sw: 1, sh: h, dx: minU, dy: 0, dw: -minU, dh: h });
  if (right) patches.push({ sx: w - 1, sy: 0, sw: 1, sh: h, dx: w, dy: 0, dw: maxU - w, dh: h });
  if (top) patches.push({ sx: 0, sy: 0, sw: w, sh: 1, dx: 0, dy: minV, dw: w, dh: -minV });
  if (bottom) patches.push({ sx: 0, sy: h - 1, sw: w, sh: 1, dx: 0, dy: h, dw: w, dh: maxV - h });
  if (left && top) patches.push({ sx: 0, sy: 0, sw: 1, sh: 1, dx: minU, dy: minV, dw: -minU, dh: -minV });
  if (right && top) patches.push({ sx: w - 1, sy: 0, sw: 1, sh: 1, dx: w, dy: minV, dw: maxU - w, dh: -minV });
  if (left && bottom) patches.push({ sx: 0, sy: h - 1, sw: 1, sh: 1, dx: minU, dy: h, dw: -minU, dh: maxV - h });
  if (right && bottom) patches.push({ sx: w - 1, sy: h - 1, sw: 1, sh: 1, dx: w, dy: h, dw: maxU - w, dh: maxV - h });
  return { kind: 'clamped', matrix: m, smooth, patches };
}
