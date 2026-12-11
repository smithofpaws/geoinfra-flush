import { describe, expect, it } from 'vitest';
import { applyMatrix, IDENTITY, type Matrix } from '../affine';
import { pointAt, type Point, type Segment } from '../geometry';
import { DXF_CURVE_MAX_DEPTH, DXF_CURVE_MAX_ERROR_PX, DXF_CURVE_TOLERANCE_PX, ellipseSegments, ocsMatrix, splineCurve, splinePoint, splineSegments, type DxfBSpline } from './dxfCurves';
import type { DxfSplineData } from './dxfParse';

const data = (o: Partial<DxfSplineData>): DxfSplineData => ({ degree: 3, closed: false, periodic: false, rational: false, knots: [], weights: [], controls: [], fit: [], startTangent: null, endTangent: null, ...o });
/** O desenho para o símbolo como o import faz: o Y vira para baixo e o canto sai do zero. */
const FLIP: Matrix = { a: 2, b: 0, c: 0, d: -2, tx: 30, ty: 400 };

/** Os dois pontos coincidem (o zero e o −zero não contam diferente). */
const near = (p: Point, q: Point, digits = 9): void => {
  expect(p[0]).toBeCloseTo(q[0], digits);
  expect(p[1]).toBeCloseTo(q[1], digits);
};
const onGrid = (v: number): boolean => Math.abs(v * 20 - Math.round(v * 20)) < 1e-6;
const gridded = (segs: readonly Segment[]): boolean => segs.every((s) => (s.line ? [s.a, s.b] : [s.a, s.c, s.b]).every((p) => p.every(onGrid)));
const contiguous = (segs: readonly Segment[]): boolean => segs.every((s, i) => i === 0 || (segs[i - 1]!.b[0] === s.a[0] && segs[i - 1]!.b[1] === s.a[1]));

/** A cadeia de segmentos em pontos densos (a quadrática em 48 partes: o erro da corda some perto da tolerância medida). */
function chainPoints(segs: readonly Segment[]): Point[] {
  const out: Point[] = [];
  for (const s of segs) for (let i = 0; i <= 48; i++) out.push(pointAt(s, i / 48));
  return out;
}
function distanceToChain(p: Point, chain: readonly Point[]): number {
  let best = Infinity;
  for (let i = 0; i + 1 < chain.length; i++) {
    const [a, b] = [chain[i]!, chain[i + 1]!];
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
    best = Math.min(best, Math.hypot(p[0] - (a[0] + dx * t), p[1] - (a[1] + dy * t)));
  }
  return best;
}
/** O erro máximo, depois da grade, entre a curva verdadeira (u de 0 a 1) e a cadeia de segmentos, medido em amostras densas. */
function deviation(truth: (u: number) => Point, segs: readonly Segment[], samples = 1200): number {
  const chain = chainPoints(segs);
  let worst = 0;
  for (let i = 0; i <= samples; i++) worst = Math.max(worst, distanceToChain(truth(i / samples), chain));
  return worst;
}

describe('ocsMatrix', () => {
  it('(0, 0, −1) espelha x; (0, 0, 1) e ausente são a identidade; inclinada projeta no XY; nula é inválida', () => {
    expect(ocsMatrix(undefined, 5)).toEqual(IDENTITY);
    expect(ocsMatrix([0, 0, 1], 5)).toEqual(IDENTITY);
    const mirror = ocsMatrix([0, 0, -1], 0)!;
    expect(applyMatrix(mirror, [3, 4])).toEqual([-3, 4]);
    // O comprimento da normal não importa.
    expect(ocsMatrix([0, 0, -7], 0)).toEqual(mirror);
    // Normal paralela ao eixo X: o eixo x do OCS vira o Y do mundo e o y do OCS sai do plano (projeta num ponto): a figura vira uma reta.
    const lying = ocsMatrix([1, 0, 0], 0)!;
    const [p, q] = [applyMatrix(lying, [3, 4]), applyMatrix(lying, [3, 9])];
    expect(p).toEqual(q);
    // A elevação anda ao longo da normal: na vista de cima, só a parte dela no plano.
    const tilted = ocsMatrix([1, 0, 0], 6)!;
    expect(tilted.tx).toBeCloseTo(6, 12);
    expect(tilted.ty).toBeCloseTo(0, 12);
    // Normal quase vertical (dentro de 1/64): o eixo x é o Y do mundo vezes a normal, e tudo segue finito e inversível.
    const near = ocsMatrix([0.001, 0.002, -1], 0)!;
    expect(Object.values(near).every(Number.isFinite)).toBe(true);
    expect(near.a * near.d - near.b * near.c).toBeLessThan(0);
    for (const bad of [[0, 0, 0], [Number.NaN, 0, 1], [0, Infinity, 1], [0, 0, -Infinity]] as const) expect(ocsMatrix(bad, 0), String(bad)).toBeNull();
  });
});

describe('ellipseSegments', () => {
  const trueEllipse = (m: Matrix, center: Point, major: Point, minor: Point, from: number, sweep: number) => (u: number): Point => {
    const t = from + sweep * u;
    return applyMatrix(m, [center[0] + major[0] * Math.cos(t) + minor[0] * Math.sin(t), center[1] + major[1] * Math.cos(t) + minor[1] * Math.sin(t)]);
  };

  it('elipse inteira, arco com o fim antes do início e razão 1 ficam a até DXF_CURVE_MAX_ERROR_PX da curva, com raios de 0,5 a 5000 px', () => {
    expect(DXF_CURVE_TOLERANCE_PX).toBe(0.1);
    expect(DXF_CURVE_MAX_ERROR_PX).toBe(0.14);
    for (const r of [0.5, 3, 40, 288, 1500, 5000]) {
      const cases: { label: string; major: Point; minor: Point; from: number; sweep: number }[] = [
        { label: 'inteira', major: [r * 0.8, r * 0.6], minor: [-0.3 * r * 0.6, 0.3 * r * 0.8], from: 0.4, sweep: 2 * Math.PI },
        { label: 'arco que passa do fim da volta', major: [r, 0], minor: [0, 0.5 * r], from: 5.5, sweep: 2.2 },
        { label: 'razão 1', major: [r, 0], minor: [0, r], from: 0, sweep: 2 * Math.PI },
        { label: 'sentido horário', major: [r, 0], minor: [0, 0.7 * r], from: 1, sweep: -4 },
      ];
      for (const c of cases) {
        const center: Point = [10.3, 20.7];
        const segs = ellipseSegments(FLIP, center, c.major, c.minor, c.from, c.sweep, 100_000);
        expect(segs, `${c.label} r=${r}`).not.toBeNull();
        const truth = trueEllipse(FLIP, center, c.major, c.minor, c.from, c.sweep);
        expect(gridded(segs!), `${c.label} r=${r} grade`).toBe(true);
        expect(contiguous(segs!), `${c.label} r=${r} contígua`).toBe(true);
        expect(deviation(truth, segs!), `${c.label} r=${r}`).toBeLessThanOrEqual(DXF_CURVE_MAX_ERROR_PX);
        // As pontas são a curva verdadeira na grade (o arco começa e termina onde diz).
        const [first, last] = [segs![0]!.a, segs!.at(-1)!.b];
        const [t0, t1] = [truth(0), truth(1)];
        expect(Math.hypot(first[0] - t0[0], first[1] - t0[1])).toBeLessThan(0.04);
        if (Math.abs(c.sweep) < 2 * Math.PI - 1e-9) expect(Math.hypot(last[0] - t1[0], last[1] - t1[1])).toBeLessThan(0.04);
        else expect(last).toEqual(first);
      }
    }
  });

  it('raio maior pede mais partes e a elipse achatada pelo espelho e pelo giro vale pelo maior valor singular', () => {
    const small = ellipseSegments(IDENTITY, [0, 0], [10, 0], [0, 10], 0, 2 * Math.PI, 1000)!;
    const big = ellipseSegments(IDENTITY, [0, 0], [1000, 0], [0, 1000], 0, 2 * Math.PI, 1000)!;
    expect(big.length).toBeGreaterThan(small.length);
    // Uma matriz que estica 100 vezes um dos eixos conta o esticamento.
    const stretched = ellipseSegments({ a: 100, b: 0, c: 0, d: 1, tx: 0, ty: 0 }, [0, 0], [3, 0], [0, 3], 0, 2 * Math.PI, 10_000)!;
    expect(stretched.length).toBeGreaterThan(ellipseSegments(IDENTITY, [0, 0], [3, 0], [0, 3], 0, 2 * Math.PI, 10_000)!.length);
    expect(deviation(trueEllipse({ a: 100, b: 0, c: 0, d: 1, tx: 0, ty: 0 }, [0, 0], [3, 0], [0, 3], 0, 2 * Math.PI), stretched)).toBeLessThanOrEqual(DXF_CURVE_MAX_ERROR_PX);
  });

  it('passou de budget: null; elipse sem tamanho: nenhum segmento; valores não finitos não travam', () => {
    expect(ellipseSegments(IDENTITY, [0, 0], [1e6, 0], [0, 1e6], 0, 2 * Math.PI, 5)).toBeNull();
    expect(ellipseSegments(IDENTITY, [0, 0], [0, 0], [0, 0], 0, 2 * Math.PI, 5)).toEqual([]);
    const started = Date.now();
    expect(ellipseSegments(IDENTITY, [0, 0], [1e300, 0], [0, 1e300], 0, 2 * Math.PI, 1000)).toBeNull();
    const weird = ellipseSegments(IDENTITY, [0, 0], [Number.NaN, 0], [0, 1], 0, 2 * Math.PI, 1000);
    expect(weird === null || weird.length >= 0).toBe(true);
    expect(Date.now() - started).toBeLessThan(500);
  });
});

describe('B-splines', () => {
  const ok = (d: DxfSplineData): DxfBSpline => {
    const r = splineCurve(d);
    if (!r.ok) throw new Error(`recusada: ${r.reason}`);
    return r.curve;
  };
  /** O domínio [k[p], k[n]] mapeado em u de 0 a 1, e a curva no desenho levada por `m`. */
  const truthOf = (curve: DxfBSpline, m: Matrix) => (u: number): Point => {
    const lo = curve.knots[curve.degree]!;
    const hi = curve.knots[curve.controls.length]!;
    return applyMatrix(m, splinePoint(curve, lo + (hi - lo) * u));
  };
  const flatten = (p: readonly Point[]): [number, number][] => p.map((q) => [q[0], q[1]]);

  it('spline de grau 1, 2, 3 e 5, racional e fechada periódica fica a até DXF_CURVE_MAX_ERROR_PX da curva de de Boor', () => {
    const wave: [number, number][] = [[0, 0], [20, 90], [50, 10], [90, 80], [140, 0], [200, 70], [260, 20], [300, 100]];
    const cases: { label: string; d: DxfSplineData }[] = [
      { label: 'grau 1', d: data({ degree: 1, controls: flatten(wave) }) },
      { label: 'grau 2', d: data({ degree: 2, controls: flatten(wave) }) },
      { label: 'grau 3', d: data({ degree: 3, controls: flatten(wave) }) },
      { label: 'grau 5', d: data({ degree: 5, controls: flatten(wave) }) },
      { label: 'grau 3 com nós do arquivo', d: data({ degree: 3, controls: flatten(wave), knots: [0, 0, 0, 0, 1, 2, 4, 7, 9, 9, 9, 9] }) },
      { label: 'racional de grau 3', d: data({ degree: 3, rational: true, controls: flatten(wave.slice(0, 6)), weights: [1, 3, 0.4, 2, 1, 1] }) },
      { label: 'racional de grau 2', d: data({ degree: 2, rational: true, controls: flatten(wave.slice(0, 5)), weights: [1, 0.2, 5, 1, 1] }) },
      {
        label: 'fechada periódica de grau 3 (nós uniformes, três primeiros controles repetidos no fim)',
        d: data({ degree: 3, closed: true, periodic: true, controls: [...flatten(wave.slice(0, 5)), ...flatten(wave.slice(0, 3))], knots: Array.from({ length: 12 }, (_, i) => i) }),
      },
    ];
    for (const c of cases) {
      const curve = ok(c.d);
      const segs = splineSegments(FLIP, curve, 100_000);
      expect(segs, c.label).not.toBeNull();
      expect(gridded(segs!), `${c.label} grade`).toBe(true);
      expect(contiguous(segs!), `${c.label} contígua`).toBe(true);
      expect(deviation(truthOf(curve, FLIP), segs!), c.label).toBeLessThanOrEqual(DXF_CURVE_MAX_ERROR_PX);
    }
    // A fechada fecha: o fim volta ao começo.
    const closed = ok(cases[7]!.d);
    const segs = splineSegments(FLIP, closed, 100_000)!;
    expect(segs.at(-1)!.b).toEqual(segs[0]!.a);
  });

  it('a spline racional de pesos 1, √2/2, 1 é um quarto de círculo', () => {
    const curve = ok(data({ degree: 2, rational: true, controls: [[1, 0], [1, 1], [0, 1]], weights: [1, Math.SQRT1_2, 1], knots: [0, 0, 0, 1, 1, 1] }));
    for (let i = 0; i <= 20; i++) {
      const p = splinePoint(curve, i / 20);
      expect(Math.hypot(p[0], p[1])).toBeCloseTo(1, 12);
    }
    near(splinePoint(curve, 0), [1, 0], 12);
    near(splinePoint(curve, 1), [0, 1], 12);
    const [x, y] = splinePoint(curve, 0.5);
    expect(x).toBeCloseTo(Math.SQRT1_2, 12);
    expect(y).toBeCloseTo(Math.SQRT1_2, 12);
    const segs = splineSegments({ a: 100, b: 0, c: 0, d: 100, tx: 0, ty: 0 }, curve, 1000)!;
    for (const s of segs) expect(Math.abs(Math.hypot(s.a[0], s.a[1]) - 100)).toBeLessThan(0.1);
    expect(deviation((u) => [100 * Math.cos((u * Math.PI) / 2), 100 * Math.sin((u * Math.PI) / 2)], segs)).toBeLessThanOrEqual(DXF_CURVE_MAX_ERROR_PX);
  });

  it('grau 2 sai em quadráticas exatas, grau 1 em retas', () => {
    const controls: [number, number][] = [[0, 0], [10, 20], [20, 0], [30, 20], [40, 0]];
    // Grau 2 com 5 controles e nós presos: 3 trechos, um segmento (quadrática) por trecho.
    const quad = splineSegments(IDENTITY, ok(data({ degree: 2, controls })), 100)!;
    expect(quad).toHaveLength(3);
    expect(quad.every((s) => !s.line)).toBe(true);
    // O primeiro trecho (nós 0, 0, 0, 1, 2, 3, 3, 3): vai de P0 ao ponto médio de P1 e P2 (15, 10) com o controle em P1.
    expect(quad[0]!.a).toEqual([0, 0]);
    expect(quad[0]!.b).toEqual([15, 10]);
    expect(quad[0]!.c[0]).toBeCloseTo(10, 1);
    expect(quad[0]!.c[1]).toBeCloseTo(20, 1);
    // Grau 1: as retas do polígono de controle.
    const lines = splineSegments(IDENTITY, ok(data({ degree: 1, controls })), 100)!;
    expect(lines).toHaveLength(4);
    expect(lines.every((s) => s.line)).toBe(true);
    expect(lines.map((s) => s.b)).toEqual([[10, 20], [20, 0], [30, 20], [40, 0]]);
    // Três controles de grau 2 são a quadrática do polígono, e uma spline de pontos todos iguais não deixa segmento.
    const one = splineSegments(IDENTITY, ok(data({ degree: 2, controls: [[0, 0], [50, 100], [100, 0]] })), 100)!;
    expect(one).toHaveLength(1);
    expect(one[0]!.c).toEqual([50, 100]);
    expect(splineSegments(IDENTITY, ok(data({ degree: 2, controls: [[5, 5], [5, 5], [5, 5]] })), 100)).toEqual([]);
  });

  it('spline só por ajuste passa por todos os pontos, com e sem tangentes, aberta e fechada; dois pontos dão reta', () => {
    const fit: [number, number][] = [[0, 0], [30, 50], [70, 55], [110, 10], [160, 40], [200, 0]];
    const through = (curve: DxfBSpline, points: readonly Point[]): void => {
      const dense: Point[] = [];
      const lo = curve.knots[curve.degree]!;
      const hi = curve.knots[curve.controls.length]!;
      for (let i = 0; i <= 6000; i++) dense.push(splinePoint(curve, lo + ((hi - lo) * i) / 6000));
      for (const p of points) expect(distanceToChain(p, dense), JSON.stringify(p)).toBeLessThan(0.05);
      near(splinePoint(curve, lo), points[0]!);
      near(splinePoint(curve, hi), points.at(-1)!);
    };
    const free = ok(data({ fit }));
    expect(free.degree).toBe(3);
    through(free, fit);
    // Sem tangentes as segundas derivadas das pontas são nulas: a curva não dobra na ponta.
    const second = (curve: DxfBSpline, t: number): number => {
      const h = 1e-4;
      const [a, b, c] = [splinePoint(curve, t - h), splinePoint(curve, t), splinePoint(curve, t + h)];
      return Math.hypot(a[0] - 2 * b[0] + c[0], a[1] - 2 * b[1] + c[1]) / (h * h);
    };
    expect(second(free, 2e-4)).toBeLessThan(second(free, 0.5));
    // Com as duas tangentes a curva sai e chega na direção delas.
    const tangent = ok(data({ fit, startTangent: [0, 1], endTangent: [1, 0] }));
    through(tangent, fit);
    const [s0, s1] = [splinePoint(tangent, 0), splinePoint(tangent, 1e-6)];
    expect(Math.abs(s1[0] - s0[0])).toBeLessThan(Math.abs(s1[1] - s0[1]) * 1e-3);
    expect(s1[1]).toBeGreaterThan(s0[1]);
    const [e0, e1] = [splinePoint(tangent, 1 - 1e-6), splinePoint(tangent, 1)];
    expect(Math.abs(e1[1] - e0[1])).toBeLessThan(Math.abs(e1[0] - e0[0]) * 1e-3);
    expect(e1[0]).toBeGreaterThan(e0[0]);
    // Só uma das tangentes: vale como se não houvesse nenhuma.
    expect(ok(data({ fit, startTangent: [0, 1] })).controls).toEqual(free.controls);
    // Fechada só por ajuste: o primeiro ponto volta no fim, a curva fecha liso (as duas tangentes na direção do penúltimo para o segundo ponto).
    const closed = ok(data({ fit, closed: true }));
    through(closed, [...fit, fit[0]!]);
    const lo = closed.knots[3]!;
    const hi = closed.knots[closed.controls.length]!;
    const [head, tail] = [splinePoint(closed, lo + 1e-6), splinePoint(closed, hi - 1e-6)];
    const [a0, a1] = [splinePoint(closed, lo), splinePoint(closed, hi)];
    near(a0, a1);
    const [d0, d1] = [[head[0] - a0[0], head[1] - a0[1]], [a1[0] - tail[0], a1[1] - tail[1]]];
    const cos = (d0[0]! * d1[0]! + d0[1]! * d1[1]!) / (Math.hypot(d0[0]!, d0[1]!) * Math.hypot(d1[0]!, d1[1]!));
    expect(cos).toBeGreaterThan(0.999999);
    // A direção é a do penúltimo para o segundo ponto.
    const want: Point = [fit[1]![0] - fit.at(-1)![0], fit[1]![1] - fit.at(-1)![1]];
    expect(Math.abs(d0[0]! * want[1] - d0[1]! * want[0])).toBeLessThan(1e-3 * Math.hypot(d0[0]!, d0[1]!) * Math.hypot(want[0], want[1]));
    // Dois pontos: uma reta; três: passa pelos três.
    const line = ok(data({ fit: [[0, 0], [10, 5]] }));
    expect(line.degree).toBe(1);
    const lineSegs = splineSegments(IDENTITY, line, 10)!;
    expect(lineSegs).toHaveLength(1);
    expect(lineSegs[0]!.line).toBe(true);
    through(ok(data({ fit: [[0, 0], [10, 20], [30, 0]] })), [[0, 0], [10, 20], [30, 0]]);
    // O ponto repetido em seguida não conta (corda zero), e o repetido no fim de uma fechada também não.
    through(ok(data({ fit: [[0, 0], [0, 0], [10, 20], [30, 0], [30, 0]] })), [[0, 0], [10, 20], [30, 0]]);
    through(ok(data({ fit: [...fit, fit[0]!], closed: true })), [...fit, fit[0]!]);
    expect(splineCurve(data({ fit: [[3, 3], [3, 3]] }))).toEqual({ ok: false, reason: 'invalid' });
  });

  it('os pontos de controle mandam quando o arquivo traz os dois', () => {
    const controls: [number, number][] = [[0, 0], [10, 10], [20, 0], [30, 10]];
    const curve = ok(data({ controls, fit: [[100, 100], [200, 200]] }));
    expect(curve.controls).toEqual(controls);
  });

  it('nós ausentes viram o vetor uniforme preso; nós decrescentes, em número errado ou sem domínio são inválidos', () => {
    const controls: [number, number][] = [[0, 0], [1, 2], [2, 0], [3, 2], [4, 0], [5, 2]];
    expect(ok(data({ degree: 3, controls })).knots).toEqual([0, 0, 0, 0, 1, 2, 3, 3, 3, 3]);
    expect(ok(data({ degree: 2, controls })).knots).toEqual([0, 0, 0, 1, 2, 3, 4, 4, 4]);
    expect(ok(data({ degree: 1, controls })).knots).toEqual([0, 0, 1, 2, 3, 4, 5, 5]);
    const withKnots = (knots: number[], degree = 3, extra: Partial<DxfSplineData> = {}) => splineCurve(data({ degree, controls, knots, ...extra }));
    expect(withKnots([0, 0, 0, 0, 1, 2, 3, 3, 3, 3])).toMatchObject({ ok: true });
    expect(withKnots([0, 0, 0, 0, 2, 1, 3, 3, 3, 3])).toEqual({ ok: false, reason: 'invalid' });
    expect(withKnots([0, 0, 0, 0, 1, 2, 3, 3, 3])).toEqual({ ok: false, reason: 'invalid' });
    expect(withKnots([0, 0, 0, 0, 1, 2, 3, 3, 3, 3, 3])).toEqual({ ok: false, reason: 'invalid' });
    expect(withKnots([5, 5, 5, 5, 5, 5, 5, 5, 5, 5])).toEqual({ ok: false, reason: 'invalid' });
    expect(withKnots([0, 0, 0, 0, 0, 0, 1, 1, 1, 1], 3)).toMatchObject({ ok: true });
    expect(withKnots([0, 1, 2, 3, 4, 5, 6, 7, 8, Number.NaN])).toEqual({ ok: false, reason: 'invalid' });
  });

  it('spline inválida ou de grau acima do limite não vira curva', () => {
    const three: [number, number][] = [[0, 0], [1, 1], [2, 0]];
    expect(splineCurve(data({ degree: 0, controls: three }))).toEqual({ ok: false, reason: 'invalid' });
    expect(splineCurve(data({ degree: -2, controls: three }))).toEqual({ ok: false, reason: 'invalid' });
    expect(splineCurve(data({ degree: 2.5, controls: three }))).toEqual({ ok: false, reason: 'invalid' });
    // Menos controles que grau + 1, sem controle nem ajuste, com um só ponto de ajuste.
    expect(splineCurve(data({ degree: 3, controls: three }))).toEqual({ ok: false, reason: 'invalid' });
    expect(splineCurve(data({ degree: 3 }))).toEqual({ ok: false, reason: 'invalid' });
    expect(splineCurve(data({ degree: 3, fit: [[1, 1]] }))).toEqual({ ok: false, reason: 'invalid' });
    // Racional: pesos em número diferente dos controles, zero, negativos e não finitos.
    for (const weights of [[1, 1], [1, 1, 1, 1], [1, 0, 1], [1, -1, 1], [1, Number.NaN, 1]]) expect(splineCurve(data({ degree: 2, rational: true, controls: three, weights })), String(weights)).toEqual({ ok: false, reason: 'invalid' });
    // Sem a marca de racional os pesos não valem nada.
    expect(splineCurve(data({ degree: 2, rational: false, controls: three, weights: [1, -1] }))).toMatchObject({ ok: true });
    // Coordenadas não finitas.
    expect(splineCurve(data({ degree: 2, controls: [[0, 0], [Number.NaN, 1], [2, 0]] }))).toEqual({ ok: false, reason: 'invalid' });
    expect(splineCurve(data({ fit: [[0, 0], [Infinity, 1]] }))).toEqual({ ok: false, reason: 'invalid' });
    // O grau acima do limite tem o motivo próprio; o limite ainda vale.
    expect(splineCurve(data({ degree: 16, controls: Array.from({ length: 20 }, (_, i): [number, number] => [i, i % 2]) }))).toEqual({ ok: false, reason: 'degree' });
    expect(splineCurve(data({ degree: 15, controls: Array.from({ length: 20 }, (_, i): [number, number] => [i, i % 2]) }))).toMatchObject({ ok: true });
    expect(splineCurve(data({ degree: 1e9, controls: three }))).toEqual({ ok: false, reason: 'degree' });
  });

  it('o ponto fora do domínio vale o da ponta e a curva racional de pesos iguais é a não racional', () => {
    const controls: [number, number][] = [[0, 0], [10, 20], [20, 0], [30, 20]];
    const plain = ok(data({ degree: 3, controls }));
    const weighted = ok(data({ degree: 3, rational: true, controls, weights: [2, 2, 2, 2] }));
    for (const t of [-5, 0, 0.3, 0.77, 1, 4]) {
      const [p, q] = [splinePoint(plain, t), splinePoint(weighted, t)];
      expect(q[0]).toBeCloseTo(p[0], 9);
      expect(q[1]).toBeCloseTo(p[1], 9);
    }
    near(splinePoint(plain, -5), [0, 0]);
    near(splinePoint(plain, 4), [30, 20]);
    expect(DXF_CURVE_MAX_DEPTH).toBe(12);
  });

  it('a curva que não cabe no orçamento de segmentos devolve null, e a de controles muito afastados não trava', () => {
    const curve = ok(data({ degree: 5, controls: [[0, 0], [1e6, 5e5], [-1e6, 3e5], [2e6, -1e6], [0, 1e6], [1e6, 0], [-5e5, 5e5]] }));
    const started = Date.now();
    expect(splineSegments(IDENTITY, curve, 50)).toBeNull();
    expect(Date.now() - started).toBeLessThan(1000);
    expect(splineSegments(IDENTITY, ok(data({ degree: 3, controls: [[0, 0], [1e6, 5e5], [-1e6, 3e5], [2e6, -1e6]] })), 3)).toBeNull();
    expect(splineSegments(IDENTITY, ok(data({ degree: 1, controls: [[0, 0], [1, 1], [2, 0], [3, 1]] })), 2)).toBeNull();
    expect(splineSegments(IDENTITY, ok(data({ degree: 2, controls: [[0, 0], [1, 1], [2, 0], [3, 1]] })), 1)).toBeNull();
  });

  it('muitos pontos de ajuste (a conta de interpolação é em faixa) terminam rápido e passam pelos pontos', () => {
    const fit: [number, number][] = Array.from({ length: 3000 }, (_, i) => [i, 40 * Math.sin(i / 7)]);
    const started = Date.now();
    const curve = ok(data({ fit }));
    expect(Date.now() - started).toBeLessThan(2000);
    expect(curve.controls).toHaveLength(3002);
    const lo = curve.knots[3]!;
    const hi = curve.knots[curve.controls.length]!;
    // Em cada ponto de ajuste (parâmetro pelo comprimento da corda) a curva está nele; confere uns poucos pelas amostras.
    const dense: Point[] = [];
    for (let i = 0; i <= 30_000; i++) dense.push(splinePoint(curve, lo + ((hi - lo) * i) / 30_000));
    for (const k of [0, 17, 1500, 2999]) expect(distanceToChain(fit[k]!, dense), String(k)).toBeLessThan(0.02);
  });
});
