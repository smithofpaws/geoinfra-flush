// Gradient Transform no preenchimento de bitmap: o ladrilho do clique, as sete alças em volta dele, o alcance e o que cada arraste faz
// com a matriz. Regras como o original. Código puro e imutável: só a matriz do preenchimento muda, nunca a geometria.

import { applyMatrix, compose, invert, type Matrix } from './affine';
import { gridBitmapMatrix, type BitmapSize } from './bitmapFill';
import type { Point } from './geometry';

/** Um ladrilho do bitmap repetido: índices no espaço do bitmap (coluna e linha, podem ser negativos) e o tamanho de cada um (px do bitmap). */
export interface BitmapTile {
  readonly col: number;
  readonly row: number;
  readonly width: number;
  readonly height: number;
}

/** centro (move), inclinação horizontal (meio de cima), giro (canto de cima à direita), inclinação vertical (meio da direita), largura (meio da esquerda), altura (meio de baixo), tamanho (canto de baixo à esquerda). */
export type BitmapHandle = 'center' | 'skewH' | 'rotate' | 'skewV' | 'width' | 'height' | 'size';

export interface BitmapHandles {
  /** Os cantos do ladrilho no palco: cima-esquerda, cima-direita, baixo-direita, baixo-esquerda (a moldura). */
  readonly frame: readonly [Point, Point, Point, Point];
  readonly center: Point;
  readonly skewH: Point;
  readonly rotate: Point;
  readonly skewV: Point;
  readonly width: Point;
  readonly height: Point;
  readonly size: Point;
  /** Direções unitárias dos eixos u e v do ladrilho no palco (giro dos desenhos e dos cursores). */
  readonly axisU: Point;
  readonly axisV: Point;
}

/** Alcance das alças em px de tela (escolha do Flush, como o do gradiente: o centro 4, as outras 5). */
export const BITMAP_HANDLE_REACH_PX: Readonly<Record<BitmapHandle, number>> = { center: 4, skewH: 5, rotate: 5, skewV: 5, width: 5, height: 5, size: 5 };
/** Desenho das alças em px de tela (o lado maior de cada uma). */
export const BITMAP_HANDLE_PX: Readonly<Record<BitmapHandle, number>> = { center: 9, skewH: 12, rotate: 10, skewV: 12, width: 11, height: 11, size: 10 };
/** O menor comprimento de uma coluna da matriz do bitmap depois de uma escala: 8/65536 na unidade em que 20 é um pixel do bitmap por pixel (a..d ÷ 20 na do BitmapFill). A matriz nunca perde a inversa. */
export const MIN_BITMAP_SCALE = 8 / 65536 / 20;

/** O ladrilho (índices no espaço do bitmap) que contém `p` (espaço da forma); null se a matriz não tem inversa. */
export function bitmapTileAt(matrix: Matrix, size: BitmapSize, p: Point): BitmapTile | null {
  const inverse = invert(matrix);
  if (!inverse) return null;
  const [u, v] = applyMatrix(inverse, p);
  if (!Number.isFinite(u) || !Number.isFinite(v)) return null;
  return { col: Math.floor(u / size.width), row: Math.floor(v / size.height), width: size.width, height: size.height };
}

const unit = (v: Point, fallback: Point): Point => {
  const len = Math.hypot(v[0], v[1]);
  return len < 1e-12 ? fallback : [v[0] / len, v[1] / len];
};

/** As alças no palco: place ∘ matrix aplicada aos cantos e meios do ladrilho. */
export function bitmapHandles(matrix: Matrix, tile: BitmapTile, place: Matrix): BitmapHandles {
  const to = compose(place, matrix);
  const left = tile.col * tile.width;
  const top = tile.row * tile.height;
  const right = left + tile.width;
  const bottom = top + tile.height;
  const midU = (left + right) / 2;
  const midV = (top + bottom) / 2;
  const at = (u: number, v: number): Point => applyMatrix(to, [u, v]);
  return {
    frame: [at(left, top), at(right, top), at(right, bottom), at(left, bottom)],
    center: at(midU, midV),
    skewH: at(midU, top),
    rotate: at(right, top),
    skewV: at(right, midV),
    width: at(left, midV),
    height: at(midU, bottom),
    size: at(left, bottom),
    axisU: unit([to.a, to.b], [1, 0]),
    axisV: unit([to.c, to.d], [0, 1]),
  };
}

const dist = (a: Point, b: Point): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** A alça sob `p` (palco); pixel = 1 / zoom. Ordem: centro, giro, tamanho, largura, altura, inclinações; null = nenhuma. */
export function bitmapHandleAt(h: BitmapHandles, p: Point, pixel: number): BitmapHandle | null {
  const order: readonly BitmapHandle[] = ['center', 'rotate', 'size', 'width', 'height', 'skewH', 'skewV'];
  return order.find((k) => dist(p, h[k]) <= BITMAP_HANDLE_REACH_PX[k] * pixel) ?? null;
}

/** T(c) · S · T(−c) para uma parte linear S (a, b, c, d): S com o ponto `c` parado. */
const about = (c: Point, s: { a: number; b: number; c: number; d: number }): Matrix => ({
  ...s,
  tx: c[0] - (s.a * c[0] + s.c * c[1]),
  ty: c[1] - (s.b * c[0] + s.d * c[1]),
});

/** O comprimento mínimo de uma coluna de `matrix` depois da escala `k`: nenhum fator leva uma coluna abaixo de MIN_BITMAP_SCALE. */
const clampFactor = (k: number, ...columns: Array<[number, number]>): number =>
  columns.reduce((best, [x, y]) => Math.max(best, MIN_BITMAP_SCALE / Math.max(Math.hypot(x, y), 1e-12)), k);

/**
 * A matriz depois de arrastar `handle` até `mouse` (palco), a partir de `matrix` do aperto. Só depende do ponto (não do caminho, nem do
 * Shift). c = centro do ladrilho (espaço do bitmap), P = matrix(c) o pivô na forma, q = matrix⁻¹(place⁻¹(mouse)) e d = q − c:
 * - centro: a matriz levada por (mouse − P);
 * - largura: M·T(c)·diag(k, 1)·T(−c), k = |d.u| / (meia largura); altura: diag(1, k), k = |d.v| / (meia altura);
 * - tamanho: diag(k, k), k = o menor dos dois fatores (a alça em só um eixo não muda nada);
 * - giro: T(P)·R(θ)·T(−P)·M, θ = ângulo do mouse em volta de P menos o da alça;
 * - inclinação vertical: M·T(c)·[[1, 0], [d.v / (meia largura), 1]]·T(−c); horizontal: [[1, −d.u / (meia altura)], [0, 1]].
 * O resultado passa por gridBitmapMatrix. Place singular ou matriz sem inversa: a matriz igual.
 */
export function dragBitmapHandle(matrix: Matrix, tile: BitmapTile, place: Matrix, handle: BitmapHandle, mouse: Point): Matrix {
  const placeInverse = invert(place);
  const inverse = invert(matrix);
  if (!placeInverse || !inverse) return matrix;
  const m = applyMatrix(placeInverse, mouse);
  const halfW = tile.width / 2;
  const halfH = tile.height / 2;
  const c: Point = [(tile.col + 0.5) * tile.width, (tile.row + 0.5) * tile.height];
  const P = applyMatrix(matrix, c);
  const q = applyMatrix(inverse, m);
  const d: Point = [q[0] - c[0], q[1] - c[1]];
  const out = (next: Matrix): Matrix => {
    const grid = gridBitmapMatrix(next);
    return Object.values(grid).every(Number.isFinite) && invert(grid) ? grid : matrix;
  };
  const col1: [number, number] = [matrix.a, matrix.b];
  const col2: [number, number] = [matrix.c, matrix.d];
  switch (handle) {
    case 'center':
      return out({ ...matrix, tx: matrix.tx + m[0] - P[0], ty: matrix.ty + m[1] - P[1] });
    case 'width':
      return out(compose(matrix, about(c, { a: clampFactor(Math.abs(d[0]) / halfW, col1), b: 0, c: 0, d: 1 })));
    case 'height':
      return out(compose(matrix, about(c, { a: 1, b: 0, c: 0, d: clampFactor(Math.abs(d[1]) / halfH, col2) })));
    case 'size': {
      const k = clampFactor(Math.min(Math.abs(d[0]) / halfW, Math.abs(d[1]) / halfH), col1, col2);
      return out(compose(matrix, about(c, { a: k, b: 0, c: 0, d: k })));
    }
    case 'rotate': {
      const grip = applyMatrix(matrix, [(tile.col + 1) * tile.width, tile.row * tile.height]);
      const theta = Math.atan2(m[1] - P[1], m[0] - P[0]) - Math.atan2(grip[1] - P[1], grip[0] - P[0]);
      const cos = Math.cos(theta);
      const sin = Math.sin(theta);
      return out(compose(about(P, { a: cos, b: sin, c: -sin, d: cos }), matrix));
    }
    case 'skewV':
      return out(compose(matrix, about(c, { a: 1, b: d[1] / halfW, c: 0, d: 1 })));
    case 'skewH':
      return out(compose(matrix, about(c, { a: 1, b: 0, c: -d[0] / halfH, d: 1 })));
  }
}
