import { describe, expect, it } from 'vitest';
import { applyMatrix, compose, IDENTITY, rotateAbout, scaleAbout, translation, type Matrix } from '../affine';
import { cubicPoint, type Cubic } from '../cubic';
import { distanceToSegment, lineSeg, pointAt, TWIP, type Point, type Segment } from '../geometry';
import { fillAt } from '../shape';
import {
  arcSegments,
  commandsBox,
  cubicSegments,
  drawableShape,
  elementCommands,
  parseLength,
  parsePathData,
  parseTransform,
  readLength,
  resolveLength,
  pathSubpaths,
  pathSubpathsWithin,
  rectCommands,
  SVG_CURVE_MAX_ERROR_PX,
  SVG_CURVE_TOLERANCE_PX,
  viewBoxMatrix,
  type PathCommand,
} from './svgGeometry';
import { parseXml } from '../xml';

const cmd = (op: PathCommand['op'], ...args: number[]): PathCommand => ({ op, args });
const onGrid = (p: Point): boolean => p.every((v) => Math.abs(v / TWIP - Math.round(v / TWIP)) < 1e-6);
const close = (p: Point, q: Point, tol = 1e-9): boolean => Math.abs(p[0] - q[0]) <= tol && Math.abs(p[1] - q[1]) <= tol;
const RED = { color: '#ff0000' };
const stroke = { color: '#000000', thickness: 1, cap: 'round' as const, join: 'round' as const, miterLimit: 3 };

describe('parsePathData', () => {
  it('path: M, L, H, V, C, S, Q, T, A e Z, absolutos e relativos, lineto implícito e números colados', () => {
    expect(parsePathData('M10 20 L30 40 H50 V60 C1 2 3 4 5 6 S17 18 9 10 Q11 12 13 14 T21 22 A1 2 3 1 0 17 18 Z')).toEqual({
      error: false,
      commands: [
        cmd('M', 10, 20),
        cmd('L', 30, 40),
        cmd('L', 50, 40),
        cmd('L', 50, 60),
        cmd('C', 1, 2, 3, 4, 5, 6),
        // o S reflete a segunda alça do C anterior em torno do ponto atual: (2·5 − 3, 2·6 − 4).
        cmd('C', 7, 8, 17, 18, 9, 10),
        cmd('Q', 11, 12, 13, 14),
        // o T reflete a alça do Q: (2·13 − 11, 2·14 − 12).
        cmd('Q', 15, 16, 21, 22),
        cmd('A', 1, 2, 3, 1, 0, 17, 18),
        cmd('Z'),
      ],
    });
    // Relativos: cada um parte do ponto atual; o 1º m conta como absoluto.
    expect(parsePathData('m10 20 l5 5 h5 v5 c1 1 2 2 3 3 s1 1 2 2 q1 1 2 2 t3 3 a1 1 0 0 1 2 2 z').commands).toEqual([
      cmd('M', 10, 20),
      cmd('L', 15, 25),
      cmd('L', 20, 25),
      cmd('L', 20, 30),
      cmd('C', 21, 31, 22, 32, 23, 33),
      cmd('C', 24, 34, 24, 34, 25, 35),
      cmd('Q', 26, 36, 27, 37),
      cmd('Q', 28, 38, 30, 40),
      cmd('A', 1, 1, 0, 0, 1, 32, 42),
      cmd('Z'),
    ]);
    // O S sem C antes e o T sem Q antes usam o ponto atual como alça.
    expect(parsePathData('M0 0 S1 1 2 2 M5 5 T6 6').commands).toEqual([cmd('M', 0, 0), cmd('C', 0, 0, 1, 1, 2, 2), cmd('M', 5, 5), cmd('Q', 5, 5, 6, 6)]);
    // Lineto implícito depois do M (relativo também) e repetição dos outros comandos.
    expect(parsePathData('M0 0 10 10 20 0').commands).toEqual([cmd('M', 0, 0), cmd('L', 10, 10), cmd('L', 20, 0)]);
    expect(parsePathData('m0 0 10 10 10 -10').commands).toEqual([cmd('M', 0, 0), cmd('L', 10, 10), cmd('L', 20, 0)]);
    expect(parsePathData('M0 0 C1 2 3 4 5 6 7 8 9 10 11 12').commands).toEqual([cmd('M', 0, 0), cmd('C', 1, 2, 3, 4, 5, 6), cmd('C', 7, 8, 9, 10, 11, 12)]);
    // Números colados, vírgulas, expoente, sinal e ponto.
    expect(parsePathData('M1.5.5-1-2e1L3,4').commands).toEqual([cmd('M', 1.5, 0.5), cmd('L', -1, -20), cmd('L', 3, 4)]);
    expect(parsePathData('M 1e1 +2 l-.5.5').commands).toEqual([cmd('M', 10, 2), cmd('L', 9.5, 2.5)]);
    // As flags do arco podem vir coladas ao resto.
    expect(parsePathData('M0 0a1 1 0 0110 10').commands).toEqual([cmd('M', 0, 0), cmd('A', 1, 1, 0, 0, 1, 10, 10)]);
    expect(parsePathData('M0 0A5,5,0,1,0,10,0').commands).toEqual([cmd('M', 0, 0), cmd('A', 5, 5, 0, 1, 0, 10, 0)]);
    // Depois do Z, o desenho recomeça no início do subcaminho.
    expect(parsePathData('M10 10 L20 10 L20 20 Z L30 30').commands).toEqual([cmd('M', 10, 10), cmd('L', 20, 10), cmd('L', 20, 20), cmd('Z'), cmd('M', 10, 10), cmd('L', 30, 30)]);
    expect(parsePathData('M10 10 l10 0 z l5 5').commands.slice(-2)).toEqual([cmd('M', 10, 10), cmd('L', 15, 15)]);
    // Vazio e só espaço não desenham e não são erro.
    expect(parsePathData('')).toEqual({ commands: [], error: false });
    expect(parsePathData(' \n ')).toEqual({ commands: [], error: false });
  });

  it('path com erro desenha até o erro', () => {
    expect(parsePathData('M0 0 L10 10 L20')).toEqual({ commands: [cmd('M', 0, 0), cmd('L', 10, 10)], error: true });
    expect(parsePathData('M0 0 L10 10 X')).toEqual({ commands: [cmd('M', 0, 0), cmd('L', 10, 10)], error: true });
    expect(parsePathData('M0 0 L1 2 3 4 5')).toEqual({ commands: [cmd('M', 0, 0), cmd('L', 1, 2), cmd('L', 3, 4)], error: true });
    // Um path que não começa em M não desenha nada.
    expect(parsePathData('L10 10')).toEqual({ commands: [], error: true });
    expect(parsePathData('10 10 L1 1')).toEqual({ commands: [], error: true });
    // Flag de arco inválida.
    expect(parsePathData('M0 0 A1 1 0 2 0 5 5')).toEqual({ commands: [cmd('M', 0, 0)], error: true });
    // Número sem dígitos e expoente solto.
    expect(parsePathData('M0 0 L1e 2').error).toBe(true);
    expect(parsePathData('M0 0 L- 2').error).toBe(true);
    expect(parsePathData('M0 0 L1 2 #').commands).toHaveLength(2);
  });
});

/** Os pontos da curva exata (no documento), densos. */
function dense(count: number, at: (t: number) => Point): Point[] {
  return Array.from({ length: count + 1 }, (_, i) => at(i / count));
}
/**
 * O desvio máximo, nos dois sentidos, entre a curva exata (pontos densos, em ordem) e as quadráticas (em ordem). As buscas olham só a vizinhança do mesmo trecho da curva: o
 * começo de cada quadrática vale o ponto denso mais perto dele (em ordem), e a quadrática só é comparada com os pontos entre o começo dela e o da seguinte.
 */
function maxDeviation(exact: readonly Point[], segs: readonly Segment[]): number {
  const m = segs.length;
  const starts: number[] = [];
  let from = 0;
  for (const s of segs) {
    let best = from;
    for (let i = from; i < exact.length; i++) if (Math.hypot(exact[i]![0] - s.a[0], exact[i]![1] - s.a[1]) < Math.hypot(exact[best]![0] - s.a[0], exact[best]![1] - s.a[1])) best = i;
    starts.push(best);
    from = best;
  }
  starts.push(exact.length - 1);
  let worst = 0;
  // Da curva exata para as quadráticas.
  const step = Math.max(1, Math.floor(exact.length / 600));
  let j = 0;
  for (let i = 0; i < exact.length; i += step) {
    while (j + 1 < m && starts[j + 1]! <= i) j++;
    let best = Infinity;
    for (let k = Math.max(0, j - 1); k <= Math.min(m - 1, j + 1); k++) best = Math.min(best, distanceToSegment(segs[k]!, exact[i]!));
    worst = Math.max(worst, best);
  }
  // Das quadráticas para a curva exata (a poligonal densa).
  const polyline = exact.slice(1).map((p, i) => lineSeg(exact[i]!, p));
  segs.forEach((s, k) => {
    const [lo, hi] = [Math.max(0, starts[k]! - 20), Math.min(polyline.length - 1, starts[k + 1]! + 20)];
    for (let q = 0; q <= 16; q++) {
      const p = pointAt(s, q / 16);
      let best = Infinity;
      for (let i = lo; i <= hi; i++) best = Math.min(best, distanceToSegment(polyline[i]!, p));
      worst = Math.max(worst, best);
    }
  });
  return worst;
}

/** Um arco dado pelo centro e pelos ângulos (rad): as pontas no espaço do usuário, as flags e a curva exata no documento. */
function arcCase(cx: number, cy: number, rx: number, ry: number, phiDegrees: number, theta: number, delta: number, ctm: Matrix) {
  const phi = (phiDegrees * Math.PI) / 180;
  const user = (t: number): Point => [cx + Math.cos(phi) * rx * Math.cos(t) - Math.sin(phi) * ry * Math.sin(t), cy + Math.sin(phi) * rx * Math.cos(t) + Math.cos(phi) * ry * Math.sin(t)];
  return {
    from: user(theta),
    to: user(theta + delta),
    large: Math.abs(delta) > Math.PI,
    sweep: delta > 0,
    exact: dense(3000, (t) => applyMatrix(ctm, user(theta + t * delta))),
  };
}

const MATRICES: [string, Matrix][] = [
  ['identidade', IDENTITY],
  ['escala desigual', { a: 3, b: 0, c: 0, d: 0.5, tx: 10, ty: -7 }],
  ['rotação e inclinação', compose(rotateAbout([0, 0], 25), { a: 1, b: 0, c: Math.tan(0.5), d: 1, tx: 100.123, ty: 50.77 })],
  ['espelho', { a: -1.5, b: 0, c: 0, d: 1.5, tx: 33.3, ty: 0.01 }],
];

describe('arcos e cúbicas', () => {
  it('arcos: raios corrigidos, rx ou ry 0 viram reta, pontas iguais somem, large-arc e sweep', () => {
    // Meia circunferência de (0, 0) a (100, 0): sweep 1 passa por cima (y negativo na tela), sweep 0 por baixo.
    const up = arcSegments([0, 0], 50, 50, 0, false, true, [100, 0], IDENTITY);
    const down = arcSegments([0, 0], 50, 50, 0, false, false, [100, 0], IDENTITY);
    expect(up.length).toBeGreaterThanOrEqual(2);
    expect(up.every((s) => s.a[1] <= 0 && s.b[1] <= 0)).toBe(true);
    expect(down.every((s) => s.a[1] >= 0 && s.b[1] >= 0)).toBe(true);
    expect(up[0]!.a).toEqual([0, 0]);
    expect(up.at(-1)!.b).toEqual([100, 0]);
    up.slice(1).forEach((s, i) => expect(s.a).toEqual(up[i]!.b));
    // Raios pequenos demais crescem até o arco caber (rx = ry = 10 vira 50), e o arco sai igual ao de raio 50.
    expect(arcSegments([0, 0], 10, 10, 0, false, true, [100, 0], IDENTITY)).toEqual(up);
    // A razão dos raios se mantém: rx = 20, ry = 10 de (0,0) a (100,0) vira uma meia elipse de 50 por 25.
    const half = arcSegments([0, 0], 20, 10, 0, false, true, [100, 0], IDENTITY);
    expect(Math.min(...half.flatMap((s) => [0, 0.25, 0.5, 0.75, 1].map((t) => pointAt(s, t)[1])))).toBeCloseTo(-25, 0);
    expect(arcSegments([0, 0], 200, 100, 0, false, true, [100, 0], IDENTITY).every((s) => s.a[1] > -100)).toBe(true);
    // rx ou ry 0 viram uma reta; raios negativos valem como positivos.
    expect(arcSegments([0, 0], 0, 50, 0, false, true, [100, 0], IDENTITY)).toEqual([lineSeg([0, 0], [100, 0])]);
    expect(arcSegments([0, 0], 50, 0, 0, true, false, [100, 30], IDENTITY)).toEqual([lineSeg([0, 0], [100, 30])]);
    expect(arcSegments([0, 0], -50, -50, 0, false, true, [100, 0], IDENTITY)).toEqual(up);
    // Pontas iguais somem (e a mesma ponta depois do arredondamento para o twip também).
    expect(arcSegments([5, 5], 10, 10, 0, true, true, [5, 5], IDENTITY)).toEqual([]);
    expect(arcSegments([5, 5], 0, 10, 0, true, true, [5, 5], IDENTITY)).toEqual([]);
    expect(arcSegments([5, 5], 10, 10, 0, false, true, [5.001, 5.001], IDENTITY)).toEqual([]);
    // Large-arc e sweep: de (50, 0) a (0, 50) com raio 50 há dois centros, (0, 0) e (50, 50).
    const around = (large: boolean, sweep: boolean) => arcSegments([50, 0], 50, 50, 0, large, sweep, [0, 50], IDENTITY);
    const length = (segs: Segment[]) => segs.reduce((sum, s) => sum + Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]), 0);
    const centreOf = (segs: Segment[], centre: Point) => segs.every((s) => Math.abs(Math.hypot(s.b[0] - centre[0], s.b[1] - centre[1]) - 50) < 0.04);
    expect(centreOf(around(false, true), [0, 0])).toBe(true);
    expect(centreOf(around(true, false), [0, 0])).toBe(true);
    expect(centreOf(around(false, false), [50, 50])).toBe(true);
    expect(centreOf(around(true, true), [50, 50])).toBe(true);
    expect(length(around(true, true))).toBeGreaterThan(length(around(false, true)) * 2.5);
    // O ponto do meio do arco curto com centro (0, 0) está em (35,36; 35,36); o do longo com sweep 0, do outro lado.
    const mid = (segs: Segment[]) => pointAt(segs[Math.floor(segs.length / 2)]!, 0);
    expect(mid(around(false, true))[0]).toBeGreaterThan(30);
    expect(mid(around(true, false))[0]).toBeLessThan(0);
    // Rotação do eixo: o arco de uma elipse girada passa pelas mesmas pontas.
    const turned = arcSegments([0, 0], 80, 30, 45, false, true, [60, 40], IDENTITY);
    expect(turned[0]!.a).toEqual([0, 0]);
    expect(turned.at(-1)!.b).toEqual([60, 40]);
  });

  it('erro máximo: arcos e cúbicas a até SVG_CURVE_MAX_ERROR_PX da curva exata, nos dois sentidos, raios de 0,5 a 5000 px, escala e inclinação', () => {
    expect(SVG_CURVE_MAX_ERROR_PX).toBeGreaterThanOrEqual(SVG_CURVE_TOLERANCE_PX + 0.0354);
    let cases = 0;
    let worstArc = 0;
    for (const [name, ctm] of MATRICES) {
      for (const radius of [0.5, 3, 40, 500, 5000]) {
        for (const [rx, ry, phi] of [[radius, radius, 0], [radius, radius / 3, 30]] as const) {
          for (const [theta, delta] of [[0.35, 1.8], [-0.5, -3.4], [3, 5.9], [0, Math.PI / 2], [1, -Math.PI]] as const) {
            const c = arcCase(12, -8, rx, ry, phi, theta, delta, ctm);
            const segs = arcSegments(c.from, rx, ry, phi, c.large, c.sweep, c.to, ctm);
            expect(segs.length, `${name} r=${radius} ${theta}`).toBeGreaterThan(0);
            const worst = maxDeviation(c.exact, segs);
            worstArc = Math.max(worstArc, worst);
            expect(worst, `${name} r=${radius} rx/ry=${rx}/${ry} θ=${theta} Δ=${delta}`).toBeLessThanOrEqual(SVG_CURVE_MAX_ERROR_PX);
            cases++;
          }
        }
      }
    }
    expect(cases).toBe(4 * 5 * 2 * 5);
    expect(worstArc).toBeGreaterThan(0);
    // Cúbicas: o quarto de círculo (κ = 0,5523) e uma curva em S, por pathSubpaths (as pontas na grade, as alças exatas).
    const K = 0.5522847498;
    for (const [name, ctm] of MATRICES) {
      for (const r of [0.5, 40, 500, 5000]) {
        const user: Cubic = [[r, 0], [r, K * r], [K * r, r], [0, r]];
        const doc = user.map((p) => applyMatrix(ctm, p)) as unknown as Cubic;
        const sub = pathSubpaths([cmd('M', ...user[0]), cmd('C', ...user[1], ...user[2], ...user[3])], ctm);
        const segs = [...sub[0]!.segs];
        expect(maxDeviation(dense(3000, (t) => cubicPoint(doc, t)), segs), `${name} cúbica r=${r}`).toBeLessThanOrEqual(SVG_CURVE_MAX_ERROR_PX);
      }
      const s: Cubic = [[0, 0], [2000, 1500], [-1000, 2500], [1500, 4000]];
      const doc = s.map((p) => applyMatrix(ctm, p)) as unknown as Cubic;
      const segs = [...pathSubpaths([cmd('M', ...s[0]), cmd('C', ...s[1], ...s[2], ...s[3])], ctm)[0]!.segs];
      expect(maxDeviation(dense(3000, (t) => cubicPoint(doc, t)), segs), `${name} curva em S`).toBeLessThanOrEqual(SVG_CURVE_MAX_ERROR_PX);
    }
  }, 60_000);

  it('pontas e controles na grade de twips; Q do arquivo entra sem reaproximar', () => {
    const ctm = compose(translation(0.0123, 7.777), rotateAbout([0, 0], 17));
    const commands = [cmd('M', 3.333, 4.444), cmd('L', 50.123, 9.87), cmd('C', 60.11, 20.22, 80.33, 40.44, 90.55, 70.66), cmd('A', 20, 30, 10, 0, 1, 20.1, 80.2), cmd('Q', 5.5, 90.9, 3.333, 4.444), cmd('Z')];
    const [sub] = pathSubpaths(commands, ctm);
    expect(sub!.segs.length).toBeGreaterThan(4);
    for (const s of sub!.segs) {
      expect(onGrid(s.a) && onGrid(s.b), JSON.stringify(s)).toBe(true);
      // Os controles das cúbicas e arcos divididos também ficam no twip (só as emendas das cúbicas vão com meio twip para baixo, e ainda na grade).
      if (!s.line) expect(onGrid(s.c), JSON.stringify(s)).toBe(true);
    }
    // Nenhum -0 (o toEqual distingue).
    expect(JSON.stringify(sub!.segs)).not.toContain('-0,');
    // O Q do arquivo é um segmento só, com as três pontas arredondadas: nada é reaproximado.
    const q = pathSubpaths([cmd('M', 0, 0), cmd('Q', 30.04, 60.07, 100, 0)], IDENTITY)[0]!.segs;
    expect(q).toHaveLength(1);
    expect(q[0]).toEqual({ a: [0, 0], c: [30.05, 60.05], b: [100, 0], line: false });
    // Controle alinhado com as pontas: reta.
    expect(pathSubpaths([cmd('M', 0, 0), cmd('Q', 50, 0, 100, 0)], IDENTITY)[0]!.segs).toEqual([lineSeg([0, 0], [100, 0])]);
    // Retas de comprimento zero somem; só desenhou pontos: zeroLength.
    expect(pathSubpaths([cmd('M', 5, 5), cmd('L', 5, 5)], IDENTITY)).toEqual([{ segs: [], closed: false, zeroLength: true }]);
    expect(pathSubpaths([cmd('M', 5, 5), cmd('Z')], IDENTITY)).toEqual([{ segs: [], closed: true, zeroLength: true }]);
    expect(pathSubpaths([cmd('M', 5, 5)], IDENTITY)).toEqual([]);
    expect(pathSubpaths([cmd('M', 5, 5), cmd('M', 6, 6), cmd('L', 9, 6)], IDENTITY)).toHaveLength(1);
  });

  it('cubicSegments e a cúbica que volta ao ponto de partida', () => {
    const loop = pathSubpaths([cmd('M', 0, 0), cmd('C', 100, 100, -100, 100, 0, 0)], IDENTITY)[0]!;
    expect(loop.segs.length).toBeGreaterThan(1);
    expect(loop.segs[0]!.a).toEqual([0, 0]);
    expect(loop.segs.at(-1)!.b).toEqual([0, 0]);
    const flat = cubicSegments([[0, 0], [10, 0], [20, 0], [30, 0]]);
    expect(flat).toEqual([lineSeg([0, 0], [30, 0])]);
    expect(pathSubpaths([cmd('M', 1, 1), cmd('C', 1, 1, 1, 1, 1, 1)], IDENTITY)).toEqual([{ segs: [], closed: false, zeroLength: true }]);
  });

  it('pathSubpathsWithin: o orçamento de segmentos para a conversão no comando que o passa, com over', () => {
    const total = (r: ReturnType<typeof pathSubpathsWithin>): number => r.subpaths.reduce((sum, s) => sum + s.segs.length, 0);
    const zig = [cmd('M', 0, 0), ...Array.from({ length: 10 }, (_, k) => cmd('L', k + 1, k % 2 === 0 ? 5 : 0))];
    // Dentro do orçamento (e exatamente nele), nada muda: os mesmos subcaminhos de pathSubpaths.
    expect(pathSubpathsWithin(zig, IDENTITY, 10)).toEqual({ subpaths: pathSubpaths(zig, IDENTITY), over: false });
    expect(pathSubpathsWithin(zig, IDENTITY, Infinity).over).toBe(false);
    // Um a menos: converte até o comando que passa (o 6º lineto) e para, com os subcaminhos pela metade.
    const cut = pathSubpathsWithin(zig, IDENTITY, 5);
    expect(cut.over).toBe(true);
    expect(total(cut)).toBe(6);
    // O Z que fecha também conta.
    expect(pathSubpathsWithin([cmd('M', 0, 0), cmd('L', 9, 0), cmd('L', 9, 9), cmd('Z')], IDENTITY, 2).over).toBe(true);
    expect(pathSubpathsWithin([cmd('M', 0, 0), cmd('L', 9, 0), cmd('L', 9, 9), cmd('Z')], IDENTITY, 3).over).toBe(false);
    // Mil cúbicas de 100000 px (dezenas de segmentos cada): para na primeira que passa do orçamento, sem converter as outras 999.
    const huge = [cmd('M', -100000, -100000), ...Array.from({ length: 1000 }, () => cmd('C', 100000, -100000, -100000, 100000, 100000, 100000))];
    const started = Date.now();
    const big = pathSubpathsWithin(huge, IDENTITY, 10);
    expect(big.over).toBe(true);
    expect(big.subpaths).toHaveLength(1);
    expect(total(big)).toBeLessThan(2048);
    expect(Date.now() - started).toBeLessThan(2000);
    // Subcaminhos acabados também contam, e o que já foi convertido fica.
    const two = pathSubpathsWithin([cmd('M', 0, 0), cmd('L', 1, 0), cmd('L', 1, 1), cmd('M', 5, 5), cmd('L', 6, 5), cmd('L', 6, 6)], IDENTITY, 3);
    expect(two.over).toBe(true);
    expect(two.subpaths.map((s) => s.segs.length)).toEqual([2, 2]);
  });
});

describe('commandsBox', () => {
  const box = (...commands: PathCommand[]) => commandsBox(commands);
  const near = (b: ReturnType<typeof commandsBox>, expected: number[], tol = 1e-9): void => {
    expect(b).not.toBeNull();
    expect([b!.minX, b!.minY, b!.maxX, b!.maxY].map((v, i) => Math.abs(v - expected[i]!) <= tol)).toEqual([true, true, true, true]);
  };

  it('commandsBox: caixa justa de retas, Q, C e arcos no espaço do usuário; só M dá null', () => {
    // Retas: as pontas; o Z volta ao começo do subcaminho sem estender nada.
    near(box(cmd('M', 10, 20), cmd('L', 30, 5), cmd('L', 25, 40), cmd('Z')), [10, 5, 30, 40]);
    // Vários subcaminhos: a união. O M solto no fim não é geometria.
    near(box(cmd('M', 0, 0), cmd('L', 10, 10), cmd('M', 50, 60), cmd('L', 55, 65), cmd('M', 500, 500)), [0, 0, 55, 65]);
    // Só M (um ou vários) e a lista vazia: sem caixa. Um ponto desenhado (M L no mesmo lugar) é uma caixa sem tamanho.
    expect(box(cmd('M', 5, 5))).toBeNull();
    expect(box(cmd('M', 5, 5), cmd('M', 8, 8))).toBeNull();
    expect(commandsBox([])).toBeNull();
    near(box(cmd('M', 5, 5), cmd('L', 5, 5)), [5, 5, 5, 5]);
    // Q: o extremo no meio da curva (t = 0,5), não o ponto de controle.
    near(box(cmd('M', 0, 0), cmd('Q', 50, 100, 100, 0)), [0, 0, 100, 50]);
    // Q com extremo só em x (t = 4/9): x = −160/9.
    near(box(cmd('M', 0, 0), cmd('Q', -40, 20, 10, 40)), [-160 / 9, 0, 10, 40]);
    // C: o abaulado de 75 de um C de controles a 100 (3/4 da altura dos controles).
    near(box(cmd('M', 0, 0), cmd('C', 0, 100, 100, 100, 100, 0)), [0, 0, 100, 75]);
    // C contra uma amostragem densa: a caixa contém todos os pontos e encosta neles (tight) nos quatro lados.
    const cubics: Cubic[] = [
      [[0, 0], [100, -50], [-60, 120], [40, 30]],
      [[10, 10], [200, 10], [-150, 80], [20, 90]],
      [[0, 0], [30, 90], [60, -90], [90, 0]],
      [[5, 5], [5, 5], [50, 70], [60, 5]],
    ];
    for (const c of cubics) {
      const samples = Array.from({ length: 20001 }, (_, k) => cubicPoint(c, k / 20000));
      const [xs, ys] = [samples.map((p) => p[0]), samples.map((p) => p[1])];
      near(box(cmd('M', ...c[0]), cmd('C', ...c[1], ...c[2], ...c[3])), [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], 2e-3);
    }
    // Arcos: a semicircunferência com os raios corrigidos (rx = ry = 1 vira 5), por cima (sweep 1) ou por baixo (sweep 0); só a parte que o arco percorre.
    near(box(cmd('M', 0, 0), cmd('A', 1, 1, 0, 0, 1, 10, 0)), [0, -5, 10, 0]);
    near(box(cmd('M', 0, 0), cmd('A', 1, 1, 0, 0, 0, 10, 0)), [0, 0, 10, 5]);
    // O círculo inteiro em dois arcos: o quadrado do diâmetro.
    near(box(cmd('M', 0, 5), cmd('A', 5, 5, 0, 1, 1, 10, 5), cmd('A', 5, 5, 0, 1, 1, 0, 5)), [0, 0, 10, 10]);
    // Um quarto de círculo não inclui os extremos que ele não percorre: de (10, 0) a (0, 10) com centro (0, 0); e um arco menor, só até 60°.
    near(box(cmd('M', 10, 0), cmd('A', 10, 10, 0, 0, 1, 0, 10)), [0, 0, 10, 10]);
    near(box(cmd('M', 10, 0), cmd('A', 10, 10, 0, 0, 1, 5, 8.660254037844386)), [5, 0, 10, 8.660254037844386]);
    // A elipse girada: a meia largura é √(rx²cos²φ + ry²sin²φ) e a meia altura √(rx²sin²φ + ry²cos²φ).
    const phi = (30 * Math.PI) / 180;
    const [rx, ry] = [20, 8];
    const [hw, hh] = [Math.hypot(rx * Math.cos(phi), ry * Math.sin(phi)), Math.hypot(rx * Math.sin(phi), ry * Math.cos(phi))];
    const start: Point = [50 + rx * Math.cos(phi), 40 + rx * Math.sin(phi)];
    const end: Point = [50 - rx * Math.cos(phi), 40 - rx * Math.sin(phi)];
    near(box(cmd('M', ...start), cmd('A', rx, ry, 30, 0, 1, ...end), cmd('A', rx, ry, 30, 0, 1, ...start)), [50 - hw, 40 - hh, 50 + hw, 40 + hh], 1e-9);
    // rx ou ry 0 é uma reta; pontas iguais não desenham arco.
    near(box(cmd('M', 0, 0), cmd('A', 0, 9, 0, 0, 1, 10, 7)), [0, 0, 10, 7]);
    near(box(cmd('M', 3, 4), cmd('A', 9, 9, 0, 0, 1, 3, 4)), [3, 4, 3, 4]);
    // As formas básicas (rect arredondado, circle, ellipse): a caixa é a do elemento.
    const shape = (xml: string) => {
      const r = parseXml(xml);
      if (!r.ok) throw new Error(r.error.message);
      return elementCommands(r.root, { width: 100, height: 100 })!.commands;
    };
    near(commandsBox(shape('<circle cx="50" cy="60" r="25"/>')), [25, 35, 75, 85]);
    near(commandsBox(shape('<ellipse cx="50" cy="60" rx="40" ry="10"/>')), [10, 50, 90, 70]);
    near(commandsBox(shape('<rect x="10" y="20" width="30" height="40" rx="5"/>')), [10, 20, 40, 60]);
    // Coordenadas que não são finitas não lançam.
    expect(() => box(cmd('M', 0, 0), cmd('A', Infinity, 5, 0, 0, 1, 10, 0), cmd('C', NaN, 1, 2, 3, Infinity, 5), cmd('Q', 1, 2, 3, 4))).not.toThrow();
  });
});

describe('drawableShape', () => {
  /** O desenho de um path no documento. */
  const shapeOf = (d: string, rule: 'nonzero' | 'evenodd', fill = true, withStroke = false, ctm: Matrix = IDENTITY) => drawableShape(pathSubpaths(parsePathData(d).commands, ctm), fill ? RED : null, rule, withStroke ? stroke : null);

  it('fill-rule nonzero e evenodd por regionOfLoops: estrela e quadrados encaixados nos dois sentidos', () => {
    // O pentagrama: o pentágono do meio tem 2 voltas (nonzero pinta, evenodd não), as pontas têm 1 volta.
    const star = 'M50 0 L81 95 L0 36 L100 36 L19 95 Z';
    expect(fillAt(shapeOf(star, 'nonzero'), [50, 50])).toEqual(RED);
    expect(fillAt(shapeOf(star, 'evenodd'), [50, 50])).toBeNull();
    for (const rule of ['nonzero', 'evenodd'] as const) {
      expect(fillAt(shapeOf(star, rule), [50, 20]), `ponta de cima ${rule}`).toEqual(RED);
      expect(fillAt(shapeOf(star, rule), [3, 3]), `fora ${rule}`).toBeNull();
    }
    // Quadrados encaixados no mesmo sentido: nonzero pinta o miolo, evenodd faz buraco; no sentido contrário os dois fazem buraco.
    const outer = 'M0 0 L100 0 L100 100 L0 100 Z';
    const innerSame = 'M25 25 L75 25 L75 75 L25 75 Z';
    const innerBack = 'M25 25 L25 75 L75 75 L75 25 Z';
    const at = (shape: ReturnType<typeof shapeOf>) => [fillAt(shape, [10, 10]), fillAt(shape, [50, 50]), fillAt(shape, [150, 50])];
    expect(at(shapeOf(`${outer} ${innerSame}`, 'nonzero'))).toEqual([RED, RED, null]);
    expect(at(shapeOf(`${outer} ${innerSame}`, 'evenodd'))).toEqual([RED, null, null]);
    expect(at(shapeOf(`${outer} ${innerBack}`, 'nonzero'))).toEqual([RED, null, null]);
    expect(at(shapeOf(`${outer} ${innerBack}`, 'evenodd'))).toEqual([RED, null, null]);
    // Com o laço de fora no sentido contrário (anti-horário na tela) o resultado é o mesmo.
    const outerBack = 'M0 0 L0 100 L100 100 L100 0 Z';
    expect(at(shapeOf(`${outerBack} ${innerBack}`, 'nonzero'))).toEqual([RED, RED, null]);
    expect(at(shapeOf(`${outerBack} ${innerBack}`, 'evenodd'))).toEqual([RED, null, null]);
    expect(at(shapeOf(`${outerBack} ${innerSame}`, 'nonzero'))).toEqual([RED, null, null]);
    // A forma sai limpa: toda aresta separa o preenchimento do nada e nenhuma tem traço.
    for (const e of shapeOf(star, 'evenodd').edges) {
      expect(e.stroke).toBeNull();
      expect((e.left === null) !== (e.right === null)).toBe(true);
    }
    // Curvas: um anel de dois círculos (arcos) com buraco.
    const ring = 'M0 50 A50 50 0 1 1 100 50 A50 50 0 1 1 0 50 Z M25 50 A25 25 0 1 1 75 50 A25 25 0 1 1 25 50 Z';
    expect(fillAt(shapeOf(ring, 'evenodd'), [50, 50])).toBeNull();
    expect(fillAt(shapeOf(ring, 'evenodd'), [50, 15])).toEqual(RED);
  });

  it('subcaminho aberto fecha só no preenchimento', () => {
    const open = 'M0 0 L100 0 L100 100';
    const filled = shapeOf(open, 'nonzero', true, true);
    expect(fillAt(filled, [70, 30])).toEqual(RED);
    expect(fillAt(filled, [30, 70])).toBeNull();
    // O traço só nos dois lados desenhados; a diagonal que fecha o preenchimento não leva traço.
    expect(filled.edges.filter((e) => e.stroke)).toHaveLength(2);
    expect(filled.edges.filter((e) => !e.stroke)).toHaveLength(1);
    // Sem preenchimento só sobram os dois lados.
    const only = shapeOf(open, 'nonzero', false, true);
    expect(only.edges).toHaveLength(2);
    expect(only.edges.every((e) => e.stroke && e.left === null && e.right === null)).toBe(true);
    // Um subcaminho fechado leva o traço nos três lados e no que fecha.
    expect(shapeOf('M0 0 L100 0 L100 100 Z', 'nonzero', true, true).edges.filter((e) => e.stroke)).toHaveLength(3);
    // Sem preenchimento nem traço: nada.
    expect(shapeOf(open, 'nonzero', false, false).edges).toEqual([]);
    expect(drawableShape([], RED, 'nonzero', stroke).edges).toEqual([]);
  });

  it('traço que cruza a si mesmo é cortado no cruzamento e o trecho percorrido duas vezes conta uma', () => {
    const cross = shapeOf('M0 0 L100 100 M0 100 L100 0', 'nonzero', false, true);
    expect(cross.edges).toHaveLength(4);
    expect(cross.edges.every((e) => [e.seg.a, e.seg.b].some((p) => close(p, [50, 50])))).toBe(true);
    const twice = shapeOf('M0 0 L100 0 L0 0', 'nonzero', false, true);
    expect(twice.edges).toHaveLength(1);
    // O quadrado com o traço por cima: 4 lados com traço e o preenchimento dentro.
    const square = shapeOf('M10 10 L90 10 L90 90 L10 90 Z', 'nonzero', true, true);
    expect(square.edges).toHaveLength(4);
    expect(square.edges.every((e) => e.stroke !== null && ((e.left === null) !== (e.right === null)))).toBe(true);
  });
});

describe('transform, viewBox e unidades', () => {
  const near = (m: Matrix | null, expected: Partial<Matrix>) => {
    expect(m).not.toBeNull();
    for (const [k, v] of Object.entries(expected)) expect(m![k as keyof Matrix], k).toBeCloseTo(v, 9);
  };

  it('transform: matrix, translate, scale, rotate com centro, skewX e skewY; lista inválida é ignorada', () => {
    near(parseTransform('matrix(1 2 3 4 5 6)'), { a: 1, b: 2, c: 3, d: 4, tx: 5, ty: 6 });
    near(parseTransform('matrix(1,2,3,4,5,6)'), { a: 1, b: 2, c: 3, d: 4, tx: 5, ty: 6 });
    near(parseTransform('translate(10 20)'), { tx: 10, ty: 20 });
    near(parseTransform('translate(10)'), { tx: 10, ty: 0 });
    near(parseTransform('scale(2)'), { a: 2, d: 2 });
    near(parseTransform('scale(2, 3)'), { a: 2, d: 3 });
    near(parseTransform('rotate(90)'), { a: 0, b: 1, c: -1, d: 0 });
    near(parseTransform('skewX(45)'), { a: 1, c: 1, b: 0 });
    near(parseTransform('skewY(45)'), { b: 1, c: 0 });
    const turned = parseTransform('rotate(90 10 10)')!;
    expect(applyMatrix(turned, [10, 10])).toEqual([10, 10]);
    expect(applyMatrix(turned, [20, 10])).toEqual([10, 20]);
    // A primeira da lista é a de fora: translate(10,0) scale(2) leva (1,1) a (12, 2).
    const chain = parseTransform('translate(10,0) scale(2)')!;
    expect(applyMatrix(chain, [1, 1])).toEqual([12, 2]);
    const same = parseTransform('translate(10,0),scale(2) ')!;
    expect(applyMatrix(same, [1, 1])).toEqual([12, 2]);
    // Rotação e escala: o ponto acompanha a conta à mão.
    const rs = parseTransform('rotate(30) scale(2 1)')!;
    const q = applyMatrix(rotateAbout([0, 0], 30), applyMatrix(scaleAbout([0, 0], 2, 1), [3, 4]));
    expect(close(applyMatrix(rs, [3, 4]), q, 1e-9)).toBe(true);
    expect(parseTransform('')).toEqual(IDENTITY);
    expect(parseTransform('  ')).toEqual(IDENTITY);
    // Lista inválida: null (quem lê a ignora inteira, mesmo a parte boa).
    for (const bad of ['foo(1)', 'translate(1', 'translate()', 'scale(1 2 3)', 'rotate(1 2)', 'matrix(1 2 3)', 'translate(1) foo', 'translate(a)', 'constructor(1)', 'translate 10']) expect(parseTransform(bad), bad).toBeNull();
  });

  it('readLength lê o texto uma vez (px já convertido, % crua) e resolveLength dá o mesmo que parseLength em qualquer viewport', () => {
    expect(readLength('1in')).toEqual({ value: 96, percent: false });
    expect(readLength(' 10 ')).toEqual({ value: 10, percent: false });
    expect(readLength('50%')).toEqual({ value: 50, percent: true });
    expect(readLength('-5%')).toEqual({ value: -5, percent: true });
    for (const bad of ['10foo', '', 'abc', '1 2', '--1', undefined]) expect(readLength(bad), String(bad)).toBeNull();
    // O comprimento de 100.000 caracteres lê numa vez e fica um valor pequeno (quem usa não guarda nem relê o texto).
    expect(readLength('0'.repeat(100_000) + '5')).toEqual({ value: 5, percent: false });
    for (const vp of [{ width: 200, height: 100 }, { width: 1, height: 1 }, { width: 550, height: 400 }]) {
      for (const text of ['10', '12pt', '1pc', '2.54cm', '1em', '50%', '-5%', '0%', '100%']) {
        for (const axis of ['x', 'y', 'other'] as const) expect(resolveLength(readLength(text)!, axis, vp), `${text} ${axis}`).toBe(parseLength(text, axis, vp));
      }
    }
  });

  it('readLength e parseLength com em: ex é a metade; sem em, 16 e 8 como antes', () => {
    // Sem o argumento, o 16 px fixo de antes.
    expect(readLength('2em')).toEqual({ value: 32, percent: false });
    expect(readLength('2ex')).toEqual({ value: 16, percent: false });
    // Com o `font-size` do elemento: em é o próprio, ex a metade; as outras unidades não mudam.
    expect(readLength('2em', 20)).toEqual({ value: 40, percent: false });
    expect(readLength('3ex', 20)).toEqual({ value: 30, percent: false });
    expect(readLength('1.5EM', 10)).toEqual({ value: 15, percent: false });
    expect(readLength('1in', 20)).toEqual({ value: 96, percent: false });
    expect(readLength('10', 20)).toEqual({ value: 10, percent: false });
    expect(readLength('50%', 20)).toEqual({ value: 50, percent: true });
    const vp = { width: 200, height: 100 };
    expect(parseLength('2em', 'x', vp)).toBe(32);
    expect(parseLength('2em', 'x', vp, 12)).toBe(24);
    expect(parseLength('2ex', 'y', vp, 12)).toBe(12);
    expect(parseLength('10%', 'x', vp, 12)).toBe(20);
    expect(parseLength('foo', 'x', vp, 12)).toBeNull();
  });

  it('viewBox e preserveAspectRatio; width e height em px, pt, pc, mm, cm, in, em, ex e %', () => {
    const vp = { width: 200, height: 100 };
    const length = (t: string | undefined, axis: 'x' | 'y' | 'other' = 'x') => parseLength(t, axis, vp);
    expect(length('10')).toBe(10);
    expect(length(' 10px ')).toBe(10);
    expect(length('12pt')).toBeCloseTo(16, 9);
    expect(length('1pc')).toBe(16);
    expect(length('25.4mm')).toBeCloseTo(96, 9);
    expect(length('2.54cm')).toBeCloseTo(96, 9);
    expect(length('1in')).toBe(96);
    expect(length('1em')).toBe(16);
    expect(length('2ex')).toBe(16);
    expect(length('1e1')).toBe(10);
    expect(length('-3.5')).toBe(-3.5);
    expect(length('50%', 'x')).toBe(100);
    expect(length('50%', 'y')).toBe(50);
    expect(length('50%', 'other')).toBeCloseTo((Math.sqrt((200 ** 2 + 100 ** 2) / 2) * 50) / 100, 9);
    for (const bad of ['10foo', '', 'abc', '1 2', '10 px', '--1', undefined]) expect(length(bad), String(bad)).toBeNull();

    // viewBox sem preserveAspectRatio: xMidYMid meet.
    const square = { width: 100, height: 100 };
    expect(viewBoxMatrix('0 0 50 50', undefined, square)).toEqual({ matrix: { a: 2, b: 0, c: 0, d: 2, tx: 0, ty: 0 }, inner: { width: 50, height: 50 }, clips: false });
    const wide = (preserve?: string) => viewBoxMatrix('0 0 100 50', preserve, square)!;
    expect(wide().matrix).toEqual({ a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 25 });
    expect(wide('xMinYMin').matrix).toMatchObject({ a: 1, d: 1, tx: 0, ty: 0 });
    expect(wide('xMaxYMax').matrix).toMatchObject({ a: 1, d: 1, tx: 0, ty: 50 });
    expect(wide('xMidYMin meet').matrix).toMatchObject({ ty: 0 });
    expect(wide('none').matrix).toEqual({ a: 1, b: 0, c: 0, d: 2, tx: 0, ty: 0 });
    expect(wide('none').clips).toBe(false);
    // slice: a escala maior, o excesso sai pelos lados e o conteúdo passa do viewport.
    expect(wide('xMidYMid slice')).toEqual({ matrix: { a: 2, b: 0, c: 0, d: 2, tx: -50, ty: 0 }, inner: { width: 100, height: 50 }, clips: true });
    expect(wide('defer xMinYMin slice').matrix).toMatchObject({ a: 2, tx: 0, ty: 0 });
    // slice com a mesma proporção não passa de nada.
    expect(viewBoxMatrix('0 0 50 50', 'xMidYMid slice', square)!.clips).toBe(false);
    // Origem do viewBox, alinhamento e valor inválido (volta ao padrão).
    expect(viewBoxMatrix('10 20 100 100', undefined, square)!.matrix).toMatchObject({ a: 1, tx: -10, ty: -20 });
    expect(viewBoxMatrix('0,0,100,50', 'foo', square)!.matrix).toEqual(wide().matrix);
    expect(viewBoxMatrix('0 0 100 50', 'xMinYMin bar', square)!.clips).toBe(false);
    // viewBox ausente, inválido ou negativo é ignorado; de largura ou altura zero desliga o desenho.
    const ignored = { matrix: IDENTITY, inner: square, clips: false };
    expect(viewBoxMatrix(undefined, undefined, square)).toEqual(ignored);
    for (const bad of ['0 0 100', 'a b c d', '0 0 -5 10', '0 0 10 -5', '0 0 10 10 10']) expect(viewBoxMatrix(bad, undefined, square), bad).toEqual(ignored);
    expect(viewBoxMatrix('0 0 0 10', undefined, square)).toBeNull();
    expect(viewBoxMatrix('0 0 10 0', undefined, square)).toBeNull();
  });
});

describe('elementCommands', () => {
  const el = (xml: string) => {
    const r = parseXml(xml);
    if (!r.ok) throw new Error(r.error.message);
    return r.root;
  };
  const vp = { width: 200, height: 100 };
  const commandsOf = (xml: string) => elementCommands(el(xml), vp);

  it('as formas básicas como os caminhos da norma', () => {
    expect(commandsOf('<rect x="1" y="2" width="10" height="20"/>')).toEqual({ commands: [cmd('M', 1, 2), cmd('L', 11, 2), cmd('L', 11, 22), cmd('L', 1, 22), cmd('Z')], error: false });
    // rx e ry: um vale pelo outro e são cortados na metade do lado.
    const rounded = commandsOf('<rect width="10" height="20" rx="2"/>')!.commands;
    expect(rounded.filter((c) => c.op === 'A')).toHaveLength(4);
    expect(rounded.filter((c) => c.op === 'A').every((c) => c.args[0] === 2 && c.args[1] === 2)).toBe(true);
    expect(commandsOf('<rect width="10" height="20" ry="3"/>')!.commands.filter((c) => c.op === 'A')[0]!.args.slice(0, 2)).toEqual([3, 3]);
    expect(commandsOf('<rect width="10" height="20" rx="50" ry="1"/>')!.commands.filter((c) => c.op === 'A')[0]!.args.slice(0, 2)).toEqual([5, 1]);
    expect(commandsOf('<rect width="10" height="20" rx="auto" ry="0"/>')!.commands.some((c) => c.op === 'A')).toBe(false);
    // Largura ou altura ≤ 0 ou ausente: não desenha.
    for (const bad of ['<rect width="0" height="5"/>', '<rect width="5"/>', '<rect width="-1" height="5"/>', '<rect width="5" height="x"/>']) expect(commandsOf(bad), bad).toBeNull();
    // Porcentagens: x pela largura do viewport, y pela altura.
    expect(commandsOf('<rect width="50%" height="50%"/>')!.commands[1]).toEqual(cmd('L', 100, 0));
    // circle e ellipse: quatro arcos a partir do ponto da direita.
    expect(commandsOf('<circle cx="10" cy="20" r="5"/>')).toEqual({
      commands: [cmd('M', 15, 20), cmd('A', 5, 5, 0, 0, 1, 10, 25), cmd('A', 5, 5, 0, 0, 1, 5, 20), cmd('A', 5, 5, 0, 0, 1, 10, 15), cmd('A', 5, 5, 0, 0, 1, 15, 20), cmd('Z')],
      error: false,
    });
    expect(commandsOf('<ellipse rx="4" ry="2"/>')!.commands[0]).toEqual(cmd('M', 4, 0));
    expect(commandsOf('<ellipse rx="4"/>')!.commands[1]).toEqual(cmd('A', 4, 4, 0, 0, 1, 0, 4));
    expect(commandsOf('<ellipse ry="4"/>')!.commands[0]).toEqual(cmd('M', 4, 0));
    for (const bad of ['<circle r="0"/>', '<circle/>', '<circle r="-2"/>', '<ellipse/>', '<ellipse rx="0" ry="3"/>', '<foo/>', '<path/>']) expect(commandsOf(bad), bad).toBeNull();
    expect(commandsOf('<line x1="1" y1="2" x2="3" y2="4"/>')).toEqual({ commands: [cmd('M', 1, 2), cmd('L', 3, 4)], error: false });
    expect(commandsOf('<line x2="3"/>')!.commands).toEqual([cmd('M', 0, 0), cmd('L', 3, 0)]);
    expect(commandsOf('<polyline points="0,0 10,0 10,10"/>')).toEqual({ commands: [cmd('M', 0, 0), cmd('L', 10, 0), cmd('L', 10, 10)], error: false });
    expect(commandsOf('<polygon points="0 0 10 0 10 10"/>')!.commands.at(-1)).toEqual(cmd('Z'));
    // Número ímpar de coordenadas: a última some, com erro; ponto inválido: vale o que veio antes.
    expect(commandsOf('<polyline points="0 0 10 0 5"/>')).toEqual({ commands: [cmd('M', 0, 0), cmd('L', 10, 0)], error: true });
    expect(commandsOf('<polygon points="0 0 10 0 x 4"/>')).toEqual({ commands: [cmd('M', 0, 0), cmd('L', 10, 0), cmd('Z')], error: true });
    expect(commandsOf('<path d="M0 0 L1 1"/>')).toEqual({ commands: [cmd('M', 0, 0), cmd('L', 1, 1)], error: false });
  });
});

describe('rectCommands', () => {
  it('o retângulo do viewport e da região da máscara: M, L, L, L, Z, igual ao do rect sem cantos', () => {
    expect(rectCommands(1, 2, 10, 20)).toEqual([cmd('M', 1, 2), cmd('L', 11, 2), cmd('L', 11, 22), cmd('L', 1, 22), cmd('Z')]);
    const rect = parseXml('<rect x="1" y="2" width="10" height="20"/>');
    expect(rect.ok && elementCommands(rect.root, { width: 1, height: 1 })!.commands).toEqual(rectCommands(1, 2, 10, 20));
  });
});

describe('texto hostil: leitura em tempo linear', () => {
  const N = 200_000;
  const vp = { width: 200, height: 100 };

  it('width com 200.000 dígitos e um sufixo que não vale lê em menos de 1 s (dois quantificadores de dígito seguidos, com uma falha depois, eram quadráticos)', () => {
    const digits = '1'.repeat(N);
    for (const text of [`${digits}x`, `${digits}.${digits}x`, `${digits}e${digits}x`, `${' '.repeat(N)}${digits}x`, `${digits}px${' '.repeat(N)}x`]) {
      const started = Date.now();
      expect(parseLength(text, 'x', vp), text.slice(0, 20)).toBeNull();
      expect(Date.now() - started).toBeLessThan(1000);
    }
    // O mesmo número, bem formado, ainda lê (e a lista de pontos usa o scanner do mesmo número).
    const started = Date.now();
    expect(parseLength(`${digits}`, 'x', vp)).toBe(Infinity);
    expect(parseLength(`${digits}px`, 'x', vp)).toBe(Infinity);
    expect(parsePathData(`M${digits} 0`).commands).toHaveLength(1);
    expect(parseTransform(`translate(${digits})`)).not.toBeNull();
    expect(Date.now() - started).toBeLessThan(1000);
  });
});
