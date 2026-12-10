// A grade do original para a matriz de um elemento: a, b, c, d em ponto fixo 16.16 e tx, ty em twips inteiros, com cada
// produto arredondado à parte ao pôr um ponto. Fica fora
// de affine.ts, que promete "sem arredondamento". Código puro.

import type { Matrix } from './affine';
import type { Point } from './geometry';

/** O 1 dos coeficientes a, b, c, d da matriz de um elemento no original: ponto fixo 16.16. */
export const FIXED_ONE = 65536;

/** Meio para cima; o epsilon é o mesmo do transformPoint de shape.ts (um meio twip que a conta errou por um bit). */
export const roundHalfUp = (v: number): number => Math.floor(v + 0.5 + 1e-7);
const round = roundHalfUp;

/**
 * `m` na grade do original: a, b, c, d no múltiplo de 1/65536 mais próximo, tx e ty no twip mais próximo (meio para cima).
 * Idempotente; não muta.
 */
export function gridMatrix(m: Matrix): Matrix {
  return {
    a: round(m.a * FIXED_ONE) / FIXED_ONE,
    b: round(m.b * FIXED_ONE) / FIXED_ONE,
    c: round(m.c * FIXED_ONE) / FIXED_ONE,
    d: round(m.d * FIXED_ONE) / FIXED_ONE,
    tx: round(m.tx * 20) / 20,
    ty: round(m.ty * 20) / 20,
  };
}

/**
 * O ponto `p` (px) posto pela matriz como o original põe um ponto de elemento: com A..D = gridMatrix(m)·65536 e TX, TY em twips,
 * X, Y = p·20, em twips x = TX + arred(A·X/65536) + arred(C·Y/65536) e y = TY + arred(B·X/65536) + arred(D·Y/65536). Devolve
 * px, sempre múltiplos de 1/20.
 */
export function gridApply(m: Matrix, p: Point): Point {
  const [x, y] = [p[0] * 20, p[1] * 20];
  const a = round(m.a * FIXED_ONE);
  const b = round(m.b * FIXED_ONE);
  const c = round(m.c * FIXED_ONE);
  const d = round(m.d * FIXED_ONE);
  const tx = round(m.tx * 20);
  const ty = round(m.ty * 20);
  return [(tx + round((a * x) / FIXED_ONE) + round((c * y) / FIXED_ONE)) / 20, (ty + round((b * x) / FIXED_ONE) + round((d * y) / FIXED_ONE)) / 20];
}
