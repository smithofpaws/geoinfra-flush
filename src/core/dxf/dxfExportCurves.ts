// As curvas no DXF exportado: o arquivo só tem retas, então cada quadrática vira trechos retos. O original divide a curva ao meio (de Casteljau) nas
// coordenadas do arquivo (twips inteiros) até cada pedaço ficar quase reto, e só faz isso para curvas que cruzam a faixa do conteúdo; fora dela sai só a corda.
// Puro; entradas e saídas em twips inteiros.

import { IDENTITY, type Matrix } from '../affine';
import type { Point } from '../geometry';

/** O quanto o controle pode estar do meio da corda (twips, na medida de `controlOffset`) e o pedaço ainda passar por reto: meio pixel. */
export const DXF_FLATTEN_LIMIT = 10;

/** O meio de dois valores inteiros, arredondado para cima (o meio twip sobe). */
const mid = (a: number, b: number): number => Math.ceil((a + b) / 2);
const midPoint = (p: Point, q: Point): Point => [mid(p[0], q[0]), mid(p[1], q[1])];

/**
 * A distância do controle ao meio da corda, na conta barata do original: com h = metade (arredondada para baixo) de A − 2C + B por eixo, o maior |h| mais a
 * metade do menor. O arredondamento para baixo é o que faz o lado negativo pesar um pouco mais que o positivo; a conta não é a distância de verdade
 * (num eixo só dá o mesmo, na diagonal dá menos que a hipotenusa).
 */
export function controlOffset(a: Point, c: Point, b: Point): number {
  const hx = Math.abs(Math.floor((a[0] - 2 * c[0] + b[0]) / 2));
  const hy = Math.abs(Math.floor((a[1] - 2 * c[1] + b[1]) / 2));
  return Math.max(hx, hy) + Math.min(hx, hy) / 2;
}

/** Divide (a, c, b) em duas quadráticas pelo meio da curva, cada ponto novo arredondado para cima. */
function split(a: Point, c: Point, b: Point): readonly [readonly [Point, Point, Point], readonly [Point, Point, Point]] {
  const left = midPoint(a, c);
  const right = midPoint(c, b);
  const middle = midPoint(left, right);
  return [
    [a, left, middle],
    [middle, right, b],
  ];
}

/**
 * Os pontos depois de `a` até `b` (b incluído) da quadrática (a, c, b). Cada pedaço é medido sobre os pontos já arredondados: se o controle fica a até o
 * limite do meio da corda, sai só o ponto final dele; senão divide ao meio (o ponto novo arredondado para cima por coordenada) e cada metade é medida de
 * novo. Sem o arredondamento seriam 2^k trechos iguais; com ele uma metade pode passar do limite quando a outra não, e só essa se divide mais. Assume
 * entradas inteiras.
 */
export function flattenDxfQuadratic(a: Point, c: Point, b: Point): Point[] {
  const out: Point[] = [];
  const walk = (p: Point, q: Point, r: Point): void => {
    if (controlOffset(p, q, r) <= DXF_FLATTEN_LIMIT) {
      out.push(r);
      return;
    }
    const [first, second] = split(p, q, r);
    walk(first[0], first[1], first[2]);
    walk(second[0], second[1], second[2]);
  };
  walk(a, c, b);
  return out;
}

/** A faixa em que as curvas são achatadas: a caixa do conteúdo no palco, em twips (x de minX a maxX, y de minY a maxY). */
export interface DxfBand {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

/**
 * A faixa no espaço dos pontos do arquivo: o retângulo da faixa levado de volta pela inversa da matriz (primeiro tira a translação) e a caixa, alinhada aos
 * eixos, que o contém; com giro o retângulo gira e a caixa dele cresce. Sem inversa (matriz que achata tudo numa reta) a faixa não volta: `null`.
 */
export function bandInFileSpace(matrix: Matrix, band: DxfBand): DxfBand | null {
  if (matrix === IDENTITY) return band;
  const det = matrix.a * matrix.d - matrix.b * matrix.c;
  if (!det || !Number.isFinite(det)) return null;
  const back = ([x, y]: Point): Point => {
    const u = x - matrix.tx * 20;
    const v = y - matrix.ty * 20;
    return [(matrix.d * u - matrix.c * v) / det, (matrix.a * v - matrix.b * u) / det];
  };
  const corners = [back([band.minX, band.minY]), back([band.maxX, band.minY]), back([band.minX, band.maxY]), back([band.maxX, band.maxY])];
  const xs = corners.map((q) => q[0]);
  const ys = corners.map((q) => q[1]);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
}

/**
 * Achatar ou ficar na corda. O original acha a curva quando a caixa dos três pontos dela (âncora, controle, âncora), já nas coordenadas do arquivo, cruza a
 * caixa do conteúdo no palco levada de volta pela inversa da matriz do grupo ou da instância (`bandInFileSpace`); fora dela sai só a corda. Sem matriz, o y do
 * arquivo é maxY - y do palco, então a faixa vira o y do palco entre 0 e a altura da caixa. Num grupo movido o ponto do arquivo já carrega o x do grupo e a
 * faixa anda para o outro lado: movido para o lado ele sai da faixa, movido para baixo o y do arquivo volta a ser o de dentro do grupo e continua dentro.
 */
export function dxfCurveFlattened(points: readonly [Point, Point, Point], matrix: Matrix, band: DxfBand): boolean {
  const region = bandInFileSpace(matrix, band);
  if (!region) return false;
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return Math.max(...xs) >= region.minX && Math.min(...xs) <= region.maxX && Math.max(...ys) >= region.minY && Math.min(...ys) <= region.maxY;
}
