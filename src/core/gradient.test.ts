import { describe, expect, it } from 'vitest';
import { IDENTITY } from './affine';
import type { Point } from './geometry';
import {
  addStop,
  barPosition,
  boxMatrix,
  circleMatrix,
  DEFAULT_GRADIENT,
  GRADIENT_HALF_PX,
  draggedStopPosition,
  gradientCanvasStops,
  gradientColorAt,
  gradientKey,
  gradientLook,
  gradientLookKey,
  gradientRamp,
  gradientRatio,
  gradientSpan,
  linearAxis,
  moveStop,
  overflowRatio,
  overflowScale,
  radialCircle,
  releaseStop,
  removeStop,
  sameGradient,
  stopAtBar,
  stopColorAt,
  stopX,
  transformGradient,
  translateGradient,
  withFocalPoint,
  withMatrix,
  type Gradient,
} from './gradient';
import { rectangleShape, transformShape, translateShape, gradientFill } from './shape';
import { scaleAbout } from './affine';

const two = (a: string, b: string, extra: Partial<Gradient> = {}): Gradient => ({
  ...DEFAULT_GRADIENT,
  stops: [{ color: a, position: 0 }, { color: b, position: 255 }],
  ...extra,
});

describe('gradiente: ponteiros', () => {
  it('ponteiro novo: cor interpolada truncando para o da esquerda (#bf0040, #d2002d, #1dd80a93)', () => {
    const g = two('#ff0000', '#0000ff');
    expect(stopColorAt(g, 0)).toBe('#ff0000');
    expect(stopColorAt(g, 255)).toBe('#0000ff');
    expect(stopColorAt(g, 64)).toBe('#bf0040');
    const alpha = two('#00ff0000', '#ff00ffff');
    expect(stopColorAt(alpha, 128)).toBe('#807f8080');
  });

  it('no máximo 15 ponteiros; com 2 não tira; tirar seleciona o anterior', () => {
    let g = DEFAULT_GRADIENT;
    for (let i = 0; i < 13; i++) g = addStop(g, 10 + i * 10)!.gradient;
    expect(g.stops).toHaveLength(15);
    expect(addStop(g, 100)).toBeNull();
    expect(removeStop(DEFAULT_GRADIENT, 0)).toBeNull();
    const r = releaseStop(DEFAULT_GRADIENT, 1, 100, 60);
    expect(r.gradient.stops).toHaveLength(2);
    const three = addStop(DEFAULT_GRADIENT, 100)!.gradient;
    const out = releaseStop(three, 1, 100, 60);
    expect(out.gradient.stops).toHaveLength(2);
    expect(out.index).toBe(0);
  });

  it('arrastar reordena, prende em 0–255 e fica depois do que já está na ponta', () => {
    const three = addStop(DEFAULT_GRADIENT, 100)!.gradient;
    const past = moveStop(three, 1, 300);
    expect(past.gradient.stops.map((s) => s.position)).toEqual([0, 255, 255]);
    expect(past.index).toBe(2);
    const back = moveStop(three, 1, -20);
    expect(back.gradient.stops.map((s) => s.position)).toEqual([0, 0, 255]);
    expect(back.index).toBe(1);
    const cross = moveStop(addStop(three, 200)!.gradient, 1, 220);
    expect(cross.gradient.stops.map((s) => s.position)).toEqual([0, 200, 220, 255]);
  });

  it('barra: floor(x·255/191), alcance de 4 px e soltar a mais de 20 px tira', () => {
    expect(barPosition(0)).toBe(0);
    expect(barPosition(95.5)).toBe(127);
    expect(barPosition(191)).toBe(255);
    expect(barPosition(400)).toBe(255);
    expect(barPosition(-5)).toBe(0);
    const three = addStop(DEFAULT_GRADIENT, 85)!.gradient;
    expect(stopAtBar(three, stopX(85) + 3.9)).toBe(1);
    expect(stopAtBar(three, stopX(85) + 4.06)).toBeNull();
    expect(releaseStop(three, 1, 60, 20).gradient.stops).toHaveLength(3);
    expect(releaseStop(three, 1, 60, 21).gradient.stops).toHaveLength(2);
  });

  it('arrastar: o ponteiro anda o mesmo que o mouse a partir do pixel em que estava (os 7 arrastes medidos)', () => {
    // [posição do ponteiro agarrado, x do aperto, x do solto (px da barra), posição do original]
    const drags: [number, number, number, number][] = [
      [128, 96, 118, 156], //  drag (a conta do x do solto dá 157)
      [156, 118, 28, 34], //  cross (37)
      [34, 28, 248, 255], //  clamp
      [0, 1, 5, 5], //  (6)
      [170, 128, 148, 196], //  e sdrag (197)
    ];
    for (const [position, press, release, want] of drags) expect(draggedStopPosition(position, press, release, false), `${position} ${press}→${release}`).toBe(want);
    // Sem o mouse andar o ponteiro fica onde estava (o clique no de 93, desenhado no pixel 69, não o leva a 92).
    expect(draggedStopPosition(93, 68, 68, false)).toBe(93);
    // O ponteiro acrescentado no aperto nasce sob o mouse e o acompanha: e fdrag (170 → 197).
    expect(draggedStopPosition(170, 128, 148, true)).toBe(197);
  });
});

describe('gradiente: igualdade e chaves', () => {
  it('a matriz entra na igualdade e na chave, não na aparência', () => {
    const a = DEFAULT_GRADIENT;
    const b = withMatrix(a, { ...IDENTITY, tx: 10 });
    expect(sameGradient(a, a)).toBe(true);
    expect(sameGradient(a, b)).toBe(false);
    expect(gradientKey(a)).not.toBe(gradientKey(b));
    expect(gradientLookKey(a)).toBe(gradientLookKey(b));
    expect(sameGradient(gradientLook(b), a)).toBe(true);
    expect(sameGradient(undefined, undefined)).toBe(true);
    expect(sameGradient(a, undefined)).toBe(false);
  });
});

describe('gradiente: desenho', () => {
  it('rampa: vermelho → verde no meio (128,127,0) sem e (187,187,0) com Linear RGB; ponteiros iguais cortam seco; alfa interpolado', () => {
    const g = two('#ff0000', '#00ff00');
    const mid = gradientRamp(g)[127]!;
    expect([mid.r, mid.g, mid.b]).toEqual([128, 127, 0]);
    const lin = gradientRamp({ ...g, linearRGB: true })[127]!;
    expect(lin.r).toBeGreaterThan(184);
    expect(lin.r).toBeLessThan(190);
    expect(Math.abs(lin.r - lin.g)).toBeLessThanOrEqual(1);
    const cut: Gradient = { ...g, stops: [{ color: '#ff0000', position: 0 }, { color: '#ff0000', position: 100 }, { color: '#0000ff', position: 100 }, { color: '#0000ff', position: 255 }] };
    const r = gradientRamp(cut);
    expect([r[99]!.r, r[99]!.b]).toEqual([255, 0]);
    expect([r[100]!.r, r[100]!.b]).toEqual([0, 255]);
    const half = gradientRamp(two('#ff000000', '#ff0000ff'))[128]!;
    expect(half.a).toBe(128);
  });

  it('Overflow: Extend, Reflect e Repeat em gradientColorAt; matriz singular pelo eixo x', () => {
    expect(overflowRatio('extend', 1.5)).toBe(1);
    expect(overflowRatio('extend', -2)).toBe(0);
    expect(overflowRatio('repeat', 1.25)).toBeCloseTo(0.25);
    expect(overflowRatio('reflect', 1.25)).toBeCloseTo(0.75);
    expect(overflowRatio('reflect', 2.25)).toBeCloseTo(0.25);
    const g = withMatrix(two('#000000', '#ffffff'), { a: 0.1, b: 0, c: 0, d: 0.1, tx: 100, ty: 100 });
    // O quadrado vai de 100 − 81,92 a 100 + 81,92 no x.
    expect(gradientColorAt(g, [100, 100]).r).toBe(128);
    expect(gradientColorAt(g, [-500, 100]).r).toBe(0);
    expect(gradientColorAt(g, [900, 100]).r).toBe(255);
    const rep = { ...g, overflow: 'repeat' as const };
    // Repeat: a escala como o original (overflowScale) leva a emenda um pouco para dentro; o centro de um radial Repeat desce com ela.
    expect(gradientColorAt(rep, [100 + 163.9, 100]).r).toBe(128);
    expect(overflowScale(g)).toBe(1);
    expect(overflowScale(rep)).toBeLessThan(1);
    const radialRep = { ...rep, kind: 'radial' as const, matrix: { ...g.matrix, tx: 0, ty: 1000 } };
    expect(radialCircle(radialRep)!.center[1]).toBeCloseTo(1000 * overflowScale(rep), 6);
    const singular = withMatrix(two('#000000', '#ffffff'), { a: 0.1, b: 0, c: 0, d: 0, tx: 100, ty: 100 });
    expect(gradientRatio(singular, [100, 7])).toBeCloseTo(0.5, 5);
    expect(gradientRatio({ ...singular, kind: 'radial' }, [100, 7])).toBe(1);
  });

  it('gradientCanvasStops cobre os períodos com corte seco no Repeat', () => {
    const g = { ...two('#000000', '#ffffff'), overflow: 'repeat' as const };
    const stops = gradientCanvasStops(g, 0, 2);
    expect(stops.every((s) => s.offset >= 0 && s.offset <= 1)).toBe(true);
    expect(stops.every((s, i) => i === 0 || s.offset >= stops[i - 1]!.offset)).toBe(true);
    const seam = stops.filter((s) => Math.abs(s.offset - 0.5) < 1e-9);
    expect(new Set(seam.map((s) => s.color)).size).toBe(2);
    expect(gradientCanvasStops(two('#000000', '#ffffff'), 0, 1)[0]!.offset).toBe(0);
    expect(gradientSpan(g, { minX: 0, minY: 0, maxX: 3000, maxY: 100 }).to).toBeGreaterThan(1);
    expect(gradientSpan(two('#000000', '#ffffff'), { minX: 0, minY: 0, maxX: 5, maxY: 5 })).toEqual({ from: 0, to: 1 });
  });
});

describe('gradiente: matrizes', () => {
  it('boxMatrix e circleMatrix levam o quadrado para a caixa e o círculo', () => {
    const m = boxMatrix({ minX: 40, minY: 20, maxX: 199.95, maxY: 100 });
    expect(m.a).toBeCloseTo((159.95 * 20) / 32768, 4);
    expect(m.d).toBeCloseTo((80 * 20) / 32768, 4);
    expect(m.tx).toBeCloseTo(119.95, 5);
    expect(m.ty).toBe(60);
    const g = withMatrix(DEFAULT_GRADIENT, m);
    expect(linearAxis(g)!.p0[0]).toBeCloseTo(40, 0);
    expect(linearAxis(g)!.p1[0]).toBeCloseTo(199.95, 0);
    const c = withMatrix({ ...DEFAULT_GRADIENT, kind: 'radial' }, circleMatrix([50, 60], 25));
    const circle = radialCircle(c)!;
    expect(circle.center).toEqual([50, 60]);
    expect(circle.radius).toBeCloseTo(25, 1);
    expect(radialCircle(withMatrix(DEFAULT_GRADIENT, { ...IDENTITY, a: 2 }))).toBeNull();
  });


  it('linearAxis com inclinação: o segmento é perpendicular ao eixo y da matriz e a projeção dá o mesmo s', () => {
    const m = { a: 0.0964, b: 0.0193, c: -0.0257, d: 0.0723, tx: 200, ty: 175 };
    const g = withMatrix(DEFAULT_GRADIENT, m);
    const { p0, p1 } = linearAxis(g)!;
    const dir: Point = [p1[0] - p0[0], p1[1] - p0[1]];
    expect(dir[0] * m.c + dir[1] * m.d).toBeCloseTo(0, 2);
    // Um ponto com s = 0,5 (x' = metade do meio-eixo, y' qualquer) cai na mesma posição do segmento que o do eixo x.
    const at = (x: number, y: number): Point => [m.a * x + m.c * y + m.tx, m.b * x + m.d * y + m.ty];
    const t = (p: Point) => ((p[0] - p0[0]) * dir[0] + (p[1] - p0[1]) * dir[1]) / (dir[0] ** 2 + dir[1] ** 2);
    expect(t(at(GRADIENT_HALF_PX / 2, 0))).toBeCloseTo(t(at(GRADIENT_HALF_PX / 2, 700)), 3);
    expect(t(at(GRADIENT_HALF_PX / 2, 0))).toBeCloseTo(0.75, 3);
  });
  it('transformGradient e translateGradient ficam na grade do original', () => {
    const g = withMatrix(DEFAULT_GRADIENT, circleMatrix([10, 10], 10));
    const moved = translateGradient(g, 5.01, 0);
    expect(moved.matrix.tx).toBeCloseTo(15, 1);
    expect(Math.round(moved.matrix.tx * 20)).toBe(moved.matrix.tx * 20);
    const scaled = transformGradient(g, scaleAbout([0, 0], 2, 2));
    expect(scaled.matrix.a).toBeCloseTo(g.matrix.a * 2, 4);
    expect(scaled.matrix.tx).toBeCloseTo(20, 4);
  });

  it('mover, transformar e pôr num grupo leva o gradiente junto (translateShape, transformShape)', () => {
    const fill = gradientFill(withMatrix(DEFAULT_GRADIENT, boxMatrix({ minX: 0, minY: 0, maxX: 10, maxY: 10 })));
    const shape = rectangleShape({ left: 0, top: 0, right: 10, bottom: 10 }, fill, null);
    const moved = translateShape(shape, 20, 5);
    expect(moved.edges[0]!.right!.gradient!.matrix.tx).toBeCloseTo(25, 4);
    expect(moved.edges[0]!.right!.gradient!.matrix.ty).toBeCloseTo(10, 4);
    // O compartilhamento continua: as 4 arestas apontam para o mesmo Fill.
    expect(new Set(moved.edges.map((e) => e.right)).size).toBe(1);
    expect(shape.edges[0]!.right!.gradient!.matrix.tx).toBeCloseTo(5, 4);
    const scaled = transformShape(shape, scaleAbout([0, 0], 2, 2));
    expect(scaled.edges[0]!.right!.gradient!.matrix.a).toBeCloseTo(fill.gradient!.matrix.a * 2, 4);
    expect(new Set(scaled.edges.map((e) => e.right)).size).toBe(1);
  });
});

describe('foco do radial', () => {
  const radial = (extra: Partial<Gradient> = {}): Gradient => ({ ...DEFAULT_GRADIENT, kind: 'radial', matrix: withMatrix(DEFAULT_GRADIENT, { a: 0.1, b: 0, c: 0, d: 0.1, tx: 100, ty: 100 }).matrix, ...extra });
  const R = radial().matrix.a * GRADIENT_HALF_PX;

  it('foco 0 dá a conta de antes; withFocalPoint 0 tira a chave e prende em ±255', () => {
    const g = radial();
    expect(gradientRatio(g, [100 + R / 2, 100])).toBeCloseTo(0.5, 5);
    expect('focalPoint' in withFocalPoint(withFocalPoint(g, 90), 0)).toBe(false);
    expect(withFocalPoint(g, 999).focalPoint).toBe(255);
    expect(withFocalPoint(g, -999).focalPoint).toBe(-255);
    expect(withFocalPoint(g, 12.9).focalPoint).toBe(12);
  });
  it('com foco: s = 0 no foco, 1 na borda do círculo (também no lado oposto) e passa de 1 fora', () => {
    const g = radial({ focalPoint: 255 });
    // Foco na borda direita: o cone vai do ponto (100 + R, 100) ao círculo todo.
    expect(gradientRatio(g, [100 + R, 100])).toBeCloseTo(0, 5);
    expect(gradientRatio(g, [100 - R, 100])).toBeCloseTo(1, 6);
    const half = radial({ focalPoint: 128 });
    const fx = 100 + (R * 128) / 255;
    expect(gradientRatio(half, [fx, 100])).toBeCloseTo(0, 6);
    expect(gradientRatio(half, [100 + R, 100])).toBeCloseTo(1, 6);
    expect(gradientRatio(half, [100 - R, 100])).toBeCloseTo(1, 6);
    expect(gradientRatio(half, [100 + 2 * R, 100])).toBeGreaterThan(1);
  });
  it('foco 255 com Repeat/Reflect fica finito atrás do foco', () => {
    for (const overflow of ['repeat', 'reflect'] as const) {
      for (const focalPoint of [255, -255]) {
        const g = radial({ focalPoint, overflow });
        const behind = [100 - Math.sign(focalPoint) * R * 2, 100] as [number, number];
        expect(Number.isFinite(gradientRatio(g, behind))).toBe(true);
        const c = gradientColorAt(g, behind);
        expect(Number.isFinite(c.r)).toBe(true);
        const span = gradientSpan(g, { minX: 0, minY: 0, maxX: 300, maxY: 200 });
        expect(Number.isFinite(span.to)).toBe(true);
      }
    }
  });
  it('sameGradient e gradientLookKey separam focos diferentes', () => {
    expect(sameGradient(radial({ focalPoint: 10 }), radial())).toBe(false);
    expect(sameGradient(radial({ focalPoint: 10 }), radial({ focalPoint: 10 }))).toBe(true);
    expect(gradientLookKey(radial({ focalPoint: 10 }))).not.toBe(gradientLookKey(radial()));
  });
});
