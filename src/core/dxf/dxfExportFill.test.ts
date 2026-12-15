import { describe, expect, it } from 'vitest';
import type { Gradient } from '../gradient';
import type { Point } from '../geometry';
import type { Fill } from '../shape';
import { DXF_GRADIENT_STRIPES, dxfFillPaths, dxfGradientBands } from './dxfExportFill';

const square = (x: number, y: number, side: number): Point[] => [[x, y], [x + side, y], [x + side, y + side], [x, y + side]];
/** O furo é o laço no sentido contrário ao de fora (a área com o outro sinal). */
const holeIn = (x: number, y: number, side: number): Point[] => [[x, y], [x, y + side], [x + side, y + side], [x + side, y]];

describe('os caminhos do preenchimento', () => {
  it('um laço vira um caminho fechado no sentido contrário ao do motor, o 1º vértice primeiro e repetido no fim', () => {
    expect(dxfFillPaths([[[1000, 1000], [3000, 1000], [3000, 2000], [1000, 2000]]])).toEqual([
      [[1000, 1000], [1000, 2000], [3000, 2000], [3000, 1000], [1000, 1000]],
    ]);
  });

  it('laço com menos de três pontos ou sem área não sai', () => {
    expect(dxfFillPaths([])).toEqual([]);
    expect(dxfFillPaths([[[0, 0], [5, 5]]])).toEqual([]);
    expect(dxfFillPaths([[[0, 0], [5, 0], [10, 0]]])).toEqual([]);
  });

  it('dois contornos de fora dão dois caminhos, na ordem dos laços', () => {
    const paths = dxfFillPaths([square(0, 0, 100), square(500, 0, 100)]);
    expect(paths).toHaveLength(2);
    expect(paths[0]![0]).toEqual([0, 0]);
    expect(paths[1]![0]).toEqual([500, 0]);
  });

  it('o furo entra no mesmo caminho por uma ponte que vai e volta pelo mesmo trecho', () => {
    const [path] = dxfFillPaths([square(0, 0, 1000), holeIn(300, 300, 400)]);
    expect(path).toEqual([[0, 0], [0, 1000], [1000, 1000], [700, 700], [300, 700], [300, 300], [700, 300], [700, 700], [1000, 1000], [1000, 0], [0, 0]]);
    // O vértice da ponte, no caminho de fora, aparece duas vezes e o do furo também (o furo fecha nele).
    expect(path!.filter((p) => p[0] === 1000 && p[1] === 1000)).toHaveLength(2);
    expect(path!.filter((p) => p[0] === 700 && p[1] === 700)).toHaveLength(2);
  });

  it('cada furo vai para o contorno de fora que o contém', () => {
    const paths = dxfFillPaths([square(0, 0, 1000), square(5000, 0, 1000), holeIn(5300, 300, 400)]);
    expect(paths[0]).toHaveLength(5);
    expect(paths[1]!.length).toBeGreaterThan(5);
    expect(paths[1]!.some((p) => p[0] === 5300 && p[1] === 300)).toBe(true);
  });

  it('a ponte procura só entre as âncoras: os pontos do achatamento não servem de ponta', () => {
    const outer = square(0, 0, 1000);
    // Um furo com um ponto a mais no meio de uma aresta (300, 500): sem a marca, é o mais perto do canto de cima de uma ponte; com a marca, a ponte sai de um canto.
    const hole: Point[] = [[300, 300], [300, 500], [300, 700], [700, 700], [700, 300]];
    const [every] = dxfFillPaths([outer, hole]);
    const [anchored] = dxfFillPaths([outer, hole], [outer.map(() => true), [true, false, true, true, true]]);
    expect(every).toEqual([[0, 0], [0, 1000], [300, 700], [300, 500], [300, 300], [700, 300], [700, 700], [300, 700], [0, 1000], [1000, 1000], [1000, 0], [0, 0]]);
    expect(anchored).toEqual([[0, 0], [0, 1000], [1000, 1000], [700, 700], [300, 700], [300, 500], [300, 300], [700, 300], [700, 700], [1000, 1000], [1000, 0], [0, 0]]);
  });

  it('não muda o que recebe', () => {
    const outer = square(0, 0, 1000);
    const hole = holeIn(300, 300, 400);
    dxfFillPaths([outer, hole]);
    expect(outer).toEqual(square(0, 0, 1000));
    expect(hole).toEqual(holeIn(300, 300, 400));
  });
});

describe('as faixas do gradiente', () => {
  const linear = (stops: Gradient['stops'], over: Partial<Gradient> = {}): Fill => ({
    color: stops[0]!.color,
    gradient: { kind: 'linear', stops, overflow: 'extend', linearRGB: true, matrix: { a: 100 / 1638.4, b: 0, c: 0, d: 0.030517578125, tx: 100, ty: 75 }, ...over },
  });
  const redBlue = linear([{ color: '#ff0000', position: 0 }, { color: '#0000ff', position: 255 }]);
  /** O palco (px) no arquivo em twips, com o y de baixo para cima a partir de 2000. */
  const toDxf = (p: Point): Point => [p[0] * 20, 2000 - p[1] * 20];
  /** O retângulo de x 1000 a 3000 e y 0 a 1000 do arquivo (o gradiente cobre exatamente 50 a 150 px). */
  const region: Point[] = [[1000, 0], [3000, 0], [3000, 1000], [1000, 1000], [1000, 0]];
  const xs = (paths: readonly Point[][]): [number, number] => [Math.min(...paths.flat().map((p) => p[0])), Math.max(...paths.flat().map((p) => p[0]))];

  it('62 faixas por trecho entre ponteiros e uma última que vai até a borda: 63 para duas cores', () => {
    expect(DXF_GRADIENT_STRIPES).toBe(62);
    const bands = dxfGradientBands(redBlue, [region], toDxf);
    expect(bands).toHaveLength(63);
    expect(bands.every((b) => b.paths.length === 1 && b.paths[0]!.length === 5)).toBe(true);
  });

  it('as faixas dividem a largura de 2000 twips em passos iguais, a 1ª começa na borda e a última acaba nela', () => {
    const bands = dxfGradientBands(redBlue, [region], toDxf);
    const cuts = bands.map((b) => xs(b.paths));
    expect(cuts[0]).toEqual([1000, 1033]);
    expect(cuts[1]).toEqual([1033, 1065]);
    expect(cuts[2]).toEqual([1065, 1098]);
    expect(cuts[61]).toEqual([2967, 2999]);
    expect(cuts[62]).toEqual([2999, 3000]);
    // Cada faixa começa onde a anterior acaba.
    for (let i = 1; i < cuts.length; i++) expect(cuts[i]![0]).toBe(cuts[i - 1]![1]);
  });

  it('a cor da faixa é a do fim dela na rampa, em RGB comum; a última faixa tem a cor do último ponteiro', () => {
    const bands = dxfGradientBands(redBlue, [region], toDxf);
    expect(bands[0]!.color).toBe('#fb0004');
    expect(bands[1]!.color).toBe('#f70008');
    expect(bands[61]!.color).toBe('#0000ff');
    expect(bands[62]!.color).toBe('#0000ff');
  });

  it('três ponteiros dão 125 faixas e o ponteiro do meio (posição 128) cai no meio da largura', () => {
    const three = linear([{ color: '#ff0000', position: 0 }, { color: '#00ff00', position: 128 }, { color: '#0000ff', position: 255 }]);
    const wide: Point[] = [[1000, 0], [5000, 0], [5000, 1000], [1000, 1000], [1000, 0]];
    const wideFill = { ...three, gradient: { ...three.gradient!, matrix: { ...three.gradient!.matrix, a: 200 / 1638.4, tx: 150 } } };
    const bands = dxfGradientBands(wideFill, [wide], toDxf);
    expect(bands).toHaveLength(125);
    // A faixa de número 62 acaba no meio (3000) e tem a cor do ponteiro do meio.
    expect(xs(bands[61]!.paths)[1]).toBe(3000);
    expect(bands[61]!.color).toBe('#00ff00');
    expect(bands[62]!.paths[0]![0]![0]).toBe(3000);
  });

  it('uma região menor que o gradiente só tem as faixas que a tocam, cortadas por ela', () => {
    const half: Point[] = [[1000, 0], [2000, 0], [2000, 1000], [1000, 1000], [1000, 0]];
    const bands = dxfGradientBands(redBlue, [half], toDxf);
    expect(bands.length).toBeLessThan(63);
    expect(bands.length).toBeGreaterThan(25);
    expect(Math.max(...bands.map((b) => xs(b.paths)[1]))).toBe(2000);
  });

  it('o radial vira 62 discos concêntricos e a região inteira por último (63 faixas), do centro para fora', () => {
    const radial = linear([{ color: '#ffffff', position: 0 }, { color: '#000000', position: 255 }], { kind: 'radial', matrix: { a: 200 / 1638.4, b: 0, c: 0, d: 200 / 1638.4, tx: 150, ty: 100 } });
    const box: Point[] = [[1000, 0], [5000, 0], [5000, 4000], [1000, 4000], [1000, 0]];
    const around = (px: Point) => (p: Point): Point => [p[0] * 20 + px[0], 4000 - p[1] * 20 + px[1]];
    const bands = dxfGradientBands(radial, [box], around([0, 0]));
    expect(bands).toHaveLength(63);
    expect(bands[0]!.color).toBe('#fbfbfb');
    expect(bands[62]!.color).toBe('#000000');
    // O último é o contorno da região; os outros são polígonos de 64 lados mais o fechamento, cada vez maiores.
    expect(bands[62]!.paths[0]).toEqual(box);
    const widths = bands.slice(0, 62).map((b) => xs(b.paths)[1] - xs(b.paths)[0]);
    expect(widths.every((w, i) => i === 0 || w > widths[i - 1]!)).toBe(true);
  });

  it('sem gradiente, ou região vazia, não há faixa', () => {
    expect(dxfGradientBands({ color: '#ff0000' }, [region], toDxf)).toEqual([]);
    expect(dxfGradientBands(redBlue, [], toDxf)).toEqual([]);
  });
});
