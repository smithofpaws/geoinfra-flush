// Matrizes e pontos de transformação dos elementos do .fla no modelo do Flush: a matriz do arquivo em px, a relativa ao
// elemento de fora e o ponto de transformação nas coordenadas do conteúdo. Puro e total.
import { applyMatrix, compose, invert, type Matrix } from '../affine';
import { quantize, type Point } from '../geometry';
import type { FlaMatrix, FlaTwips } from './elements';

/** a, b, c, d como estão; tx, ty de twips para px. */
export function flaMatrix(m: FlaMatrix): Matrix {
  return { a: m[0], b: m[1], c: m[2], d: m[3], tx: m[4] / 20, ty: m[5] / 20 };
}

/** Cada coeficiente a até 1e-9 da grade (a..d em 1/65536, tx e ty em 1/20) vai a ela, e -0 vira 0. */
function tidy(m: Matrix): Matrix {
  const snap = (v: number, unit: number): number => {
    const g = Math.round(v * unit) / unit;
    const out = Math.abs(v - g) <= 1e-9 ? g : v;
    return out === 0 ? 0 : out;
  };
  return { a: snap(m.a, 65536), b: snap(m.b, 65536), c: snap(m.c, 65536), d: snap(m.d, 65536), tx: snap(m.tx, 20), ty: snap(m.ty, 20) };
}

const isIdentity = (m: Matrix): boolean => m.a === 1 && m.b === 0 && m.c === 0 && m.d === 1 && m.tx === 0 && m.ty === 0;

/**
 * `parent⁻¹ · child`, com cada coeficiente a até 1e-9 da grade (a..d em 1/65536, tx/ty em 1/20) levado a ela e -0 trocado por 0; null
 * quando o resultado é a identidade. Pai identidade devolve `child` sem conta (null se `child` é identidade); pai sem inversa devolve
 * `child`.
 */
export function relativeMatrix(parent: Matrix, child: Matrix): Matrix | null {
  const inverse = isIdentity(parent) ? null : invert(parent);
  const rel = tidy(inverse ? compose(inverse, child) : child);
  return isIdentity(rel) ? null : rel;
}

/** O ponto de transformação do arquivo (palco, twips) nas coordenadas do conteúdo do elemento: M⁻¹·p no twip; null quando nunca foi definido. */
export function pivotFromFla(point: FlaTwips | null, absolute: Matrix): Point | null {
  const inverse = point ? invert(absolute) : null;
  if (!point || !inverse) return null;
  const p = quantize(applyMatrix(inverse, [point[0] / 20, point[1] / 20]));
  return [p[0] === 0 ? 0 : p[0], p[1] === 0 ? 0 : p[1]];
}
