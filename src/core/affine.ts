// Transformação afim do plano, na convenção da matriz do original: x' = a·x + c·y + tx, y' = b·x + d·y + ty
// (a mesma). Funções puras e sem arredondamento: quem leva o
// resultado para a grade de twips é `transformShape`.
import type { Point } from './geometry';

export interface Matrix {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
  readonly tx: number;
  readonly ty: number;
}

export const IDENTITY: Matrix = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };

export function applyMatrix(m: Matrix, p: Point): Point {
  return [m.a * p[0] + m.c * p[1] + m.tx, m.b * p[0] + m.d * p[1] + m.ty];
}

/** `outer` depois de `inner`: applyMatrix(compose(o, i), p) = applyMatrix(o, applyMatrix(i, p)). */
export function compose(outer: Matrix, inner: Matrix): Matrix {
  return {
    a: outer.a * inner.a + outer.c * inner.b,
    b: outer.b * inner.a + outer.d * inner.b,
    c: outer.a * inner.c + outer.c * inner.d,
    d: outer.b * inner.c + outer.d * inner.d,
    tx: outer.a * inner.tx + outer.c * inner.ty + outer.tx,
    ty: outer.b * inner.tx + outer.d * inner.ty + outer.ty,
  };
}

export function invert(m: Matrix): Matrix | null {
  const det = m.a * m.d - m.b * m.c;
  if (Math.abs(det) < 1e-12) return null;
  const a = m.d / det;
  const b = -m.b / det;
  const c = -m.c / det;
  const d = m.a / det;
  return { a, b, c, d, tx: -(a * m.tx + c * m.ty), ty: -(b * m.tx + d * m.ty) };
}

export const translation = (dx: number, dy: number): Matrix => ({ ...IDENTITY, tx: dx, ty: dy });

/** Escala (sx, sy) com `origin` parado. */
export function scaleAbout(origin: Point, sx: number, sy: number): Matrix {
  return { a: sx, b: 0, c: 0, d: sy, tx: origin[0] * (1 - sx), ty: origin[1] * (1 - sy) };
}

/** Ângulo em graus, positivo no sentido horário da tela (y para baixo). */
export function rotateAbout(origin: Point, degrees: number): Matrix {
  // Múltiplos de 90° saem exatos (sem o 6e-17 de cos(90°)), para o arredondamento ao twip não depender disso.
  const quarter = degrees / 90;
  const exact = Number.isInteger(quarter);
  const cos = exact ? [1, 0, -1, 0][((quarter % 4) + 4) % 4]! : Math.cos((degrees * Math.PI) / 180);
  const sin = exact ? [0, 1, 0, -1][((quarter % 4) + 4) % 4]! : Math.sin((degrees * Math.PI) / 180);
  return {
    a: cos,
    b: sin,
    c: -sin,
    d: cos,
    tx: origin[0] - (cos * origin[0] - sin * origin[1]),
    ty: origin[1] - (sin * origin[0] + cos * origin[1]),
  };
}

export const isIdentity = (m: Matrix): boolean =>
  m.a === 1 && m.b === 0 && m.c === 0 && m.d === 1 && m.tx === 0 && m.ty === 0;
