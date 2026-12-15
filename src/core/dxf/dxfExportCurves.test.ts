import { describe, expect, it } from 'vitest';
import { IDENTITY, type Matrix } from '../affine';
import type { Point } from '../geometry';
import { bandInFileSpace, controlOffset, DXF_FLATTEN_LIMIT, dxfCurveFlattened, flattenDxfQuadratic } from './dxfExportCurves';

/** A curva de curvatura `bend` (|A - 2C + B|, par) com as pontas iguais: a = b = (0, 0) e o controle em (0, bend / 2). */
const bent = (bend: number): Point[] => flattenDxfQuadratic([0, 0], [0, bend / 2], [0, 0]);

describe('achatar a quadrática', () => {
  it('curva com o controle a até 10 twips do meio da corda dá só o ponto final', () => {
    expect(DXF_FLATTEN_LIMIT).toBe(10);
    expect(flattenDxfQuadratic([0, 0], [100, 0], [200, 0])).toEqual([[200, 0]]);
    expect(bent(20)).toEqual([[0, 0]]);
  });

  it('a curvatura que cabe exata no limite de cada nível dá 2^k trechos; um pouco acima divide só os pedaços que passam do limite', () => {
    expect([20, 80, 320, 1280, 5120].map((n) => bent(n).length)).toEqual([1, 2, 4, 8, 16]);
    // Dois twips a mais: o arredondamento do meio deixa uns pedaços no limite e outros acima, então a conta não é mais uma potência de 2.
    expect([22, 82, 322, 1282].map((n) => bent(n).length)).toEqual([2, 4, 6, 10]);
  });

  it('a distância do controle ao meio da corda é o maior eixo mais a metade do menor, com a metade arredondada para baixo (o lado negativo pesa mais)', () => {
    expect(controlOffset([0, 0], [0, 0], [10, 0])).toBe(5);
    expect(controlOffset([0, 0], [0, 0], [20, 8])).toBe(12);
    expect(controlOffset([0, 0], [0, 0], [19, 5])).toBe(10);
    expect(controlOffset([0, 0], [0, 0], [-19, 5])).toBe(11);
    expect(controlOffset([0, 0], [0, 0], [-18, 5])).toBe(10);
    expect(controlOffset([0, 0], [0, 0], [-18, -5])).toBe(10.5);
    expect(controlOffset([0, 0], [0, 0], [18, 5])).toBe(10);
  });

  it('o ponto do meio de cada divisão sobe para o meio twip seguinte, e o último ponto é o b', () => {
    // Controle em 21: o meio de a e c (10,5) sobe para 11, o de c e b também, e o meio dos dois fica em 11.
    expect(flattenDxfQuadratic([0, 0], [0, 21], [0, 0])).toEqual([[0, 11], [0, 0]]);
    expect(flattenDxfQuadratic([0, 0], [100, 100], [200, 0])).toEqual([[50, 38], [100, 50], [150, 38], [200, 0]]);
  });

  it('um quarto de elipse de 1000 x 600 twips lido do lado esquerdo dá quatro trechos', () => {
    expect(flattenDxfQuadratic([2800, 3750], [2800, 3501], [3093, 3326])).toEqual([[2819, 3631], [2874, 3520], [2966, 3419], [3093, 3326]]);
  });

  it('um quarto de círculo de 100 px dá oito trechos', () => {
    expect(flattenDxfQuadratic([6107, 1707], [6400, 1414], [6400, 1000])).toHaveLength(8);
  });

  it('cada pedaço é medido com os pontos já arredondados: um quarto de elipse de 1000 x 600 twips divide três quartos em dois e deixa o último inteiro', () => {
    // Os quatro pedaços do segundo nível têm A - 2C + B de (-19, 5), (-19, 5), (-19, 5) e (-18, 5): os três primeiros passam de 10 e se dividem, o
    // último fica reto e perde o ponto do meio (4796, 3690).
    expect(flattenDxfQuadratic([4507, 3326], [4800, 3501], [4800, 3750])).toEqual([
      [4577, 3372], [4636, 3419], [4687, 3469], [4727, 3520], [4760, 3575], [4782, 3631], [4800, 3750],
    ]);
  });

  it('não muda o que recebe e a mesma curva dá a mesma lista', () => {
    const a: Point = [3093, 3326];
    const c: Point = [2800, 3501];
    const b: Point = [2800, 3750];
    const first = flattenDxfQuadratic(a, c, b);
    expect(flattenDxfQuadratic(a, c, b)).toEqual(first);
    expect([a, c, b]).toEqual([[3093, 3326], [2800, 3501], [2800, 3750]]);
  });
});

describe('achatar ou ficar na corda', () => {
  const band = { minX: 1000, maxX: 3000, minY: 500, maxY: 2500 };
  const curve = (x: [number, number, number], y: [number, number, number]): readonly [Point, Point, Point] => [[x[0], y[0]], [x[1], y[1]], [x[2], y[2]]];
  const move = (tx: number, ty: number): Matrix => ({ ...IDENTITY, tx, ty });

  it('sem matriz a curva é achatada quando a caixa dos três pontos cruza a faixa, as bordas contam', () => {
    expect(dxfCurveFlattened(curve([1500, 1600, 1700], [1000, 1100, 1200]), IDENTITY, band)).toBe(true);
    // Um canto só da caixa dentro, ou as pontas dos dois lados da faixa sem nenhum ponto dentro: a caixa cruza.
    expect(dxfCurveFlattened(curve([3000, 4000, 5000], [2500, 4000, 5000]), IDENTITY, band)).toBe(true);
    expect(dxfCurveFlattened(curve([0, 2000, 4000], [1000, 1000, 1000]), IDENTITY, band)).toBe(true);
    expect(dxfCurveFlattened(curve([500, 600, 700], [0, 500, 100]), IDENTITY, band)).toBe(false);
  });

  it('fora da faixa por qualquer dos quatro lados sai só a corda', () => {
    expect(dxfCurveFlattened(curve([999, 800, 700], [1000, 1100, 1200]), IDENTITY, band)).toBe(false);
    expect(dxfCurveFlattened(curve([3001, 3500, 4000], [1000, 1100, 1200]), IDENTITY, band)).toBe(false);
    expect(dxfCurveFlattened(curve([1500, 1600, 1700], [499, 300, 0]), IDENTITY, band)).toBe(false);
    expect(dxfCurveFlattened(curve([1500, 1600, 1700], [2501, 3000, 4000]), IDENTITY, band)).toBe(false);
  });

  it('num grupo movido a faixa anda para o outro lado: o x do grupo conta de novo e o y volta a ser o de dentro', () => {
    // Movido 100 px para a direita (2000 twips): o ponto do arquivo já tem o x do grupo, então a faixa vai para x de -1000 a 1000.
    expect(dxfCurveFlattened(curve([1500, 1600, 1700], [1000, 1100, 1200]), move(100, 0), band)).toBe(false);
    expect(dxfCurveFlattened(curve([-500, 0, 500], [1000, 1100, 1200]), move(100, 0), band)).toBe(true);
    // Movido 10 px para baixo (200 twips): a faixa vai para y de 300 a 2300.
    expect(dxfCurveFlattened(curve([1500, 1600, 1700], [2350, 2400, 2450]), move(0, 10), band)).toBe(false);
    expect(dxfCurveFlattened(curve([1500, 1600, 1700], [250, 280, 299]), move(0, 10), band)).toBe(false);
    expect(dxfCurveFlattened(curve([1500, 1600, 1700], [250, 280, 300]), move(0, 10), band)).toBe(true);
  });

  it('com escala e espelho a faixa encolhe, cresce ou troca de lado', () => {
    expect(bandInFileSpace({ ...IDENTITY, a: 2 }, band)).toEqual({ minX: 500, maxX: 1500, minY: 500, maxY: 2500 });
    expect(bandInFileSpace({ ...IDENTITY, a: -1, tx: 100 }, band)).toEqual({ minX: -1000, maxX: 1000, minY: 500, maxY: 2500 });
    expect(bandInFileSpace({ ...IDENTITY, d: 0.5 }, band)).toEqual({ minX: 1000, maxX: 3000, minY: 1000, maxY: 5000 });
  });

  it('com giro a faixa é o retângulo girado de volta, e a caixa dele cresce quando o giro não é de 90 graus', () => {
    // 90 graus: x e y trocam de lugar, o retângulo continua alinhado aos eixos.
    expect(bandInFileSpace({ a: 0, b: 1, c: -1, d: 0, tx: 0, ty: 0 }, band)).toEqual({ minX: 500, maxX: 2500, minY: -3000, maxY: -1000 });
    // 30 graus: um quadrado de 2000 de lado ganha a caixa de 2000 x (cos + sen) = 2732.
    const turned = bandInFileSpace({ a: Math.cos(Math.PI / 6), b: 0.5, c: -0.5, d: Math.cos(Math.PI / 6), tx: 0, ty: 0 }, { minX: -1000, maxX: 1000, minY: -1000, maxY: 1000 })!;
    expect(turned.maxX).toBeCloseTo(1366.03, 1);
    expect(turned.minX).toBeCloseTo(-1366.03, 1);
    expect(turned.maxY).toBeCloseTo(1366.03, 1);
    expect(turned.minY).toBeCloseTo(-1366.03, 1);
  });

  it('um círculo de 100 px girado 30 graus e movido 100 px: só os arcos do lado esquerdo são achatados (a faixa é a caixa do conteúdo)', () => {
    const m: Matrix = { a: 0.86602783203125, b: 0.5, c: -0.5, d: 0.86602783203125, tx: 163.5, ty: -116.95 };
    const box = { minX: 5998, maxX: 8003, minY: 198, maxY: 2203 };
    const arcs: [Point, Point, Point][] = [
      [[7259, 36], [6859, -70], [6500, 137]],
      [[6500, 137], [6142, 344], [6035, 743]],
      [[6035, 743], [5927, 1144], [6134, 1503]],
      [[6134, 1503], [6341, 1861], [6742, 1968]],
      [[6742, 1968], [7142, 2076], [7500, 1869]],
      [[7500, 1869], [7859, 1662], [7966, 1261]],
      [[7966, 1261], [8073, 861], [7866, 503]],
      [[7866, 503], [7659, 144], [7259, 36]],
    ];
    expect(arcs.map((arc) => dxfCurveFlattened(arc, m, box))).toEqual([false, true, true, true, false, false, false, false]);
  });

  it('matriz que achata tudo numa reta não tem inversa: só a corda', () => {
    expect(bandInFileSpace({ ...IDENTITY, a: 0 }, band)).toBeNull();
    expect(dxfCurveFlattened(curve([1500, 1600, 1700], [1000, 1100, 1200]), { ...IDENTITY, a: 0 }, band)).toBe(false);
  });

  it('a matriz de identidade devolve a própria faixa', () => {
    expect(bandInFileSpace(IDENTITY, band)).toBe(band);
    expect(bandInFileSpace(move(0, 0), band)).toEqual(band);
  });
});
