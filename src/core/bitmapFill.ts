// Como pintar um preenchimento de bitmap: ladrilhado, borda estendida ou nada. Puro: quem desenha (contentDraw.ts) recebe o plano e põe os pixels. Regras
// como no original.
import { invert, applyMatrix, type Matrix } from './affine';
import type { BitmapItem, MediaItem } from './document';
import { roundHalfUp } from './fixedMatrix';
import type { Box, Point } from './geometry';
import { bitmapFill, type BitmapFill, type Fill } from './shape';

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

// ---------- O bitmap escolhido no Color ----------

/** O bitmap escolhido no Color para a barra: o item e o tamanho dele (px), que centram o preenchimento. */
export interface BarBitmap {
  readonly mediaId: string;
  readonly width: number;
  readonly height: number;
}
export type BitmapSize = { readonly width: number; readonly height: number };
/** O tamanho do bitmap de um item da Library; undefined = não existe (ou não é bitmap). */
export type BitmapSizes = (mediaId: string) => BitmapSize | undefined;
export const NO_BITMAPS: BitmapSizes = () => undefined;

/** Os tamanhos dos itens bitmap da Library (som e fonte não entram). */
export function bitmapSizesOf(media: readonly MediaItem[]): BitmapSizes {
  const sizes = new Map<string, BitmapSize>();
  for (const m of media) if (m.kind === 'bitmap') sizes.set(m.id, { width: m.width, height: m.height });
  return (id) => sizes.get(id);
}

/** A matriz-base do Color: 1 pixel do bitmap por pixel do palco, o bitmap centrado na origem. */
export const originBitmapMatrix = (size: BitmapSize): Matrix => ({ a: 1, b: 0, c: 0, d: 1, tx: -size.width / 2, ty: -size.height / 2 });

/** O preenchimento da barra com o bitmap escolhido (a base da origem; cada ferramenta o põe no lugar). */
export const barBitmapFill = (b: BarBitmap): Fill => bitmapFill({ mediaId: b.mediaId, matrix: originBitmapMatrix(b) });

/** O preenchimento cuja matriz é a base da origem, transladado para `c` (px na grade de twips): o mesmo item, só tx e ty mudam. */
export function bitmapCenteredAt(fill: Fill, c: Point): Fill {
  const b = fill.bitmap!;
  return { ...fill, bitmap: { ...b, matrix: { ...b.matrix, tx: roundHalfUp((b.matrix.tx + c[0]) * 20) / 20, ty: roundHalfUp((b.matrix.ty + c[1]) * 20) / 20 } } };
}

/** O Lock Fill guarda a matriz nas unidades do gradiente (20 = 1 pixel por pixel); a do BitmapFill tem a..d ÷ 20. */
export const lockedBitmapMatrix = (lock: Matrix): Matrix => ({ a: lock.a / 20, b: lock.b / 20, c: lock.c / 20, d: lock.d / 20, tx: lock.tx, ty: lock.ty });
export const bitmapLockMatrix = (m: Matrix): Matrix => ({ a: m.a * 20, b: m.b * 20, c: m.c * 20, d: m.d * 20, tx: m.tx, ty: m.ty });

const GRID_STEP = 20 * 65536;
/** A grade do arquivo: a..d no múltiplo de 1/(20·65536) mais próximo, tx e ty no twip (meio para cima, como gridMatrix). */
export function gridBitmapMatrix(m: Matrix): Matrix {
  const q = (v: number): number => roundHalfUp(v * GRID_STEP) / GRID_STEP;
  return { a: q(m.a), b: q(m.b), c: q(m.c), d: q(m.d), tx: roundHalfUp(m.tx * 20) / 20, ty: roundHalfUp(m.ty * 20) / 20 };
}
