import { describe, expect, it } from 'vitest';
import { brushSweep } from './brush';
import { shapeFromDrag } from './drawingTools';
import { DEFAULT_GRADIENT, linearAxis, radialCircle, withMatrix, type Gradient } from './gradient';
import { fitBucketFill, fitInkStroke, ovalRadialRadius, wholeShapeStrokeGradient } from './gradientPlace';
import { inkBottle, paintBucket } from './paint';
import { penSegmentShape } from './pen';
import { pencilShape } from './pencil';
import { gradientFill, lineShape, mergeShapes, rectangleShape, withStrokePaint, type Fill, type Stroke } from './shape';
import { IDENTITY } from './affine';
import type { Point } from './geometry';

const linear: Gradient = DEFAULT_GRADIENT;
const radial: Gradient = { ...DEFAULT_GRADIENT, kind: 'radial' };
const gStroke = (g: Gradient, thickness = 10): Stroke => withStrokePaint({ color: '#000000', thickness }, gradientFill(g));
const twips = (v: number) => Math.round(v * 20);

describe('onde o gradiente cai', () => {
  it('Rectangle e Oval: linear na caixa exata do preenchimento sem o traço; radial do retângulo na meia diagonal', () => {
    const style = { fill: gradientFill(linear), stroke: { color: '#000000', thickness: 10 } };
    const rect = shapeFromDrag('rectangle', [40, 20], [200, 100], false, style)!;
    const fill = rect.edges[0]!.right!;
    const axis = linearAxis(fill.gradient!)!;
    expect(axis.p0[0]).toBeCloseTo(40, 1);
    expect(axis.p1[0]).toBeCloseTo(200, 1);
    expect(fill.gradient!.matrix.d * 32768).toBeCloseTo(80 * 20, 0);
    expect(fill.gradient!.matrix.ty).toBeCloseTo(60, 2);
    // As quatro arestas compartilham o mesmo Fill (uma matriz por gesto).
    expect(new Set(rect.edges.map((e) => e.right)).size).toBe(1);
    const rad = shapeFromDrag('rectangle', [0, 0], [160, 120], false, { fill: gradientFill(radial), stroke: null })!;
    const circle = radialCircle(rad.edges[0]!.right!.gradient!)!;
    expect(circle.center).toEqual([80, 60]);
    expect(circle.radius).toBeCloseTo(100, 1);
    // Sem gradiente a forma é a mesma de sempre.
    const plain = shapeFromDrag('rectangle', [0, 0], [10, 10], false, { fill: { color: '#ff0000' }, stroke: null })!;
    expect(plain.edges[0]!.right).toEqual({ color: '#ff0000' });
  });

  it('raio radial do Oval: f(M) a 1 twip nos meios eixos medidos', () => {
    // f(M) = max(M, round(0,983·M + 31·k)): os pontos da tabela do original com k = 0..3.
    expect(twips(ovalRadialRadius(10))).toBe(200);
    expect(twips(ovalRadialRadius(10))).toBeGreaterThanOrEqual(200);
    expect(twips(ovalRadialRadius(50))).toBe(Math.round(0.983 * 1000 + 31));
    expect(twips(ovalRadialRadius(120))).toBe(Math.round(0.983 * 2400 + 62));
    expect(twips(ovalRadialRadius(200))).toBe(Math.round(0.983 * 4000 + 93));
    const shape = shapeFromDrag('oval', [0, 0], [200, 100], false, { fill: gradientFill(radial), stroke: null })!;
    const g = shape.edges[0]!.right!.gradient!;
    expect(radialCircle(g)!.radius).toBeCloseTo(ovalRadialRadius(100), 1);
    expect(radialCircle(g)!.center).toEqual([100, 50]);
  });

  it('Paint Bucket: linear no meio da caixa com o giro da barra; radial no clique até o ponto mais longe', () => {
    const region = rectangleShape({ left: 0, top: 0, right: 100, bottom: 60 }, null, { color: '#000000', thickness: 1 });
    const bar: Fill = gradientFill(linear);
    const painted = paintBucket(region, [50, 30], bar)!;
    const g = painted.edges.find((e) => e.left || e.right)!;
    const fill = (g.right ?? g.left)!;
    expect(fill.gradient!.matrix.tx).toBeCloseTo(50, 2);
    expect(fill.gradient!.matrix.a * 32768).toBeCloseTo(100 * 20, 0);
    const rad = paintBucket(region, [20, 10], gradientFill(radial))!;
    const rf = rad.edges.flatMap((e) => [e.left, e.right]).find((f) => f)!;
    const circle = radialCircle(rf.gradient!)!;
    expect(circle.center).toEqual([20, 10]);
    expect(circle.radius).toBeCloseTo(Math.hypot(80, 50), 1);
    // A barra girada 90°: o linear mede a região nos eixos girados.
    const turned = withMatrix(linear, { a: 0, b: 1, c: -1, d: 0, tx: 0, ty: 0 });
    const out = fitBucketFill(gradientFill(turned), [...region.edges.map((e) => e.seg)], [50, 30]);
    expect(out.gradient!.matrix.a * 32768).toBeCloseTo(0, 0);
    expect(out.gradient!.matrix.b * 32768).toBeCloseTo(60 * 20, 0);
    // Clicar de novo com o mesmo gradiente não muda nada.
    const again = paintBucket(painted, [50, 30], bar);
    expect(again).toBe(painted);
  });

  it('Brush: uma matriz por pincelada; os modos pintam com a da passada', () => {
    const path: Point[] = [[20, 20], [120, 20]];
    const sweep = brushSweep(path, { shape: 'round', size: 8 }, 50, gradientFill(linear), 1)!;
    const fills = new Set(sweep.edges.map((e) => e.right));
    expect(fills.size).toBe(1);
    const g = [...fills][0]!.gradient!;
    expect(linearAxis(g)!.p0[0]).toBeLessThan(20);
    expect(linearAxis(g)!.p1[0]).toBeGreaterThan(120);
    expect(g.matrix).not.toEqual(IDENTITY);
  });

  it('traço: caixa da linha do centro + espessura; radial maior distância + e/2; Oval f(M) + e/2; Ink Bottle elipse; Pen por segmento sem espessura', () => {
    const style = { fill: null, stroke: gStroke(linear, 10) };
    const rect = shapeFromDrag('rectangle', [40, 20], [200, 100], false, style)!;
    const axis = linearAxis(rect.edges[0]!.stroke!.gradient!)!;
    expect(axis.p0[0]).toBeCloseTo(35, 1);
    expect(axis.p1[0]).toBeCloseTo(205, 1);
    const rad = shapeFromDrag('rectangle', [0, 0], [160, 120], false, { fill: null, stroke: gStroke(radial, 10) })!;
    expect(radialCircle(rad.edges[0]!.stroke!.gradient!)!.radius).toBeCloseTo(105, 1);
    const oval = shapeFromDrag('oval', [0, 0], [200, 100], false, { fill: null, stroke: gStroke(radial, 10) })!;
    expect(radialCircle(oval.edges[0]!.stroke!.gradient!)!.radius).toBeCloseTo(ovalRadialRadius(100) + 5, 1);
    const line = shapeFromDrag('line', [10, 10], [110, 10], false, style)!;
    expect(linearAxis(line.edges[0]!.stroke!.gradient!)!.p1[0]).toBeCloseTo(115, 1);
    const pen = penSegmentShape([[0, 0], [0, 0], [100, 80], [100, 80]], gStroke(radial, 10))!;
    expect(radialCircle(pen.edges[0]!.stroke!.gradient!)!.radius).toBeCloseTo(64.03, 1);
    const penLin = penSegmentShape([[0, 0], [0, 0], [100, 80], [100, 80]], gStroke(linear, 10))!;
    expect(linearAxis(penLin.edges[0]!.stroke!.gradient!)!.p1[0]).toBeCloseTo(100, 1);
    // Ink Bottle: a mesma matriz do linear e do radial (elipse).
    const target = lineShape([0, 0], [100, 0], { color: '#000000', thickness: 2 });
    const inked = inkBottle(target, [50, 0], gStroke(radial, 10), 3)!;
    const g = inked.edges[0]!.stroke!.gradient!;
    expect(radialCircle(g)).toBeNull();
    expect(g.matrix.a * 32768).toBeCloseTo(110 * 20, 0);
    expect(g.matrix.d * 32768).toBeCloseTo(10 * 20, 0);
    expect(fitInkStroke({ color: '#000000', thickness: 1 }, [])).toEqual({ color: '#000000', thickness: 1 });
  });

  it('Pencil com gradiente no traço leva uma matriz por gesto', () => {
    const shape = pencilShape([[10, 10], [60, 10], [110, 10]], 'ink', gStroke(linear, 4), 1)!;
    expect(new Set(shape.edges.map((e) => e.stroke)).size).toBe(1);
    expect(shape.edges[0]!.stroke!.gradient!.matrix).not.toEqual(IDENTITY);
  });

  it('traço da forma inteira: a caixa da linha do centro de todo o desenho com meia espessura de cada lado', () => {
    //  slin: retângulo com traço 4 em (40,200)–(200,280) e um sem traço em (300,40)–(500,200): 464×244 px em (270,160),
    // a meia espessura também do lado do retângulo sem traço.
    const shape = mergeShapes(
      rectangleShape({ left: 40, top: 200, right: 200, bottom: 280 }, { color: '#ffff00' }, { color: '#000000', thickness: 4 }),
      rectangleShape({ left: 300, top: 40, right: 500, bottom: 200 }, { color: '#00ffff' }, null),
    );
    const g = wholeShapeStrokeGradient(shape, linear);
    expect([g.matrix.a * 32768, g.matrix.d * 32768, g.matrix.tx, g.matrix.ty]).toEqual([9280, 4880, 270, 160]);
    //  ss: o radial no meio da caixa, até o canto mais longe mais e/2 (10458 twips no original: 1 twip a mais).
    const r = wholeShapeStrokeGradient(shape, radial);
    expect(Math.abs(r.matrix.a * 32768 - 10458)).toBeLessThanOrEqual(2);
    expect([r.matrix.tx, r.matrix.ty]).toEqual([270, 160]);
  });
});
