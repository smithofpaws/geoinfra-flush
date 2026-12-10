import { describe, expect, it } from 'vitest';
import { lineSeg, quantizeHalfTwip, type Point } from './geometry';
import { brushShape, lockToAxis, simplifyPath } from './freehand';
import { pencilShape } from './pencil';
import { paintBucket } from './paint';
import { unionOfLoops } from './planar';
import { emptyShape, mergeShapes, rectangleShape, summarizeShape, type Edge } from './shape';
import { anchorPoints } from './subselection';

const RED = { color: '#ff0000' };
const BLACK = { color: '#000000', thickness: 1 };

/** Pontos a cada `step` px ao longo dos vértices dados, como o mouse mandaria. */
function path(corners: Point[], step = 2): Point[] {
  const out: Point[] = [corners[0]!];
  for (let i = 1; i < corners.length; i++) {
    const [a, b] = [corners[i - 1]!, corners[i]!];
    const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let k = 1; k <= n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  return out;
}

describe('simplifyPath', () => {
  it('reduz uma reta a duas pontas e mantém os cantos', () => {
    expect(simplifyPath(path([[0, 0], [100, 0]]), 0.5)).toEqual([[0, 0], [100, 0]]);
    expect(simplifyPath(path([[0, 0], [100, 0], [100, 50]]), 0.5)).toEqual([[0, 0], [100, 0], [100, 50]]);
  });
});

describe('pencilShape', () => {
  it('Straighten: um zigue-zague vira retas, divididas onde o traço se cruza', () => {
    const s = pencilShape(path([[0, 0], [100, 100], [100, 0], [0, 100]]), 'straighten', BLACK)!;
    expect(s.edges.every((e) => e.seg.line && e.stroke === BLACK)).toBe(true);
    expect(s.edges.length).toBe(5);
  });

  it('Straighten: tremor de ±1,5 px some, ±3 px fica; trechos quase no eixo são endireitados (como no original)', () => {
    const zig = (amp: number, dir: Point, side: Point) =>
      Array.from({ length: 21 }, (_, i): Point => [50 + dir[0] * i + (i % 2 ? amp : -amp) * side[0], 100 + dir[1] * i + (i % 2 ? amp : -amp) * side[1]]);
    expect(pencilShape(zig(1.5, [10, 0], [0, 1]), 'straighten', BLACK)!.edges.length).toBe(1);
    expect(pencilShape(zig(3, [10, 0], [0, 1]), 'straighten', BLACK)!.edges.length).toBe(20);
    const stairs = pencilShape(zig(3, [7.07, 7.07], [0.707, -0.707]), 'straighten', BLACK)!;
    expect(stairs.edges.every((e) => e.seg.a[0] === e.seg.b[0] || e.seg.a[1] === e.seg.b[1])).toBe(true);
  });

  it('Smooth e Ink fazem curvas', () => {
    const arc = path(Array.from({ length: 30 }, (_, i): Point => [100 + 50 * Math.cos(i / 10), 100 + 50 * Math.sin(i / 10)]));
    for (const mode of ['smooth', 'ink'] as const) expect(pencilShape(arc, mode, BLACK)!.edges.some((e) => !e.seg.line)).toBe(true);
  });

  it('um laço fechado de lápis pode ser pintado com o balde', () => {
    const loop = pencilShape(path([[50, 50], [150, 50], [150, 150], [50, 150], [50, 50]]), 'straighten', BLACK)!;
    const painted = paintBucket(mergeShapes(emptyShape(), loop), [100, 100], RED)!;
    expect(summarizeShape(painted).fills[RED.color]!.area).toBeCloseTo(10000, 3);
  });

  it('um clique sem movimento não desenha nada', () => {
    expect(pencilShape([[10, 10], [10, 10]], 'ink', BLACK)).toBeNull();
  });
});

describe('unionOfLoops', () => {
  it('junta laços sobrepostos sem arestas internas', () => {
    const a = rectangleShape({ left: 0, top: 0, right: 100, bottom: 100 }, null, null).edges.map((e) => e.seg);
    const b = rectangleShape({ left: 50, top: 50, right: 150, bottom: 150 }, null, null).edges.map((e) => e.seg);
    const u = unionOfLoops([a, b], RED);
    expect(summarizeShape(u).fills[RED.color]).toEqual({ area: expect.closeTo(17500, 3), regions: 1 });
    expect(u.edges.length).toBe(8);
  });

  it('Invariantes unionOfLoops sem grade dá o resultado de hoje (twip); com quantizeHalfTwip os cruzamentos ficam no meio twip', () => {
    // dois triângulos que se cruzam fora da grade de twips
    const tri = (dx: number): Point[] => [[dx, 0], [dx + 100, 3], [dx + 50, 100]];
    const loop = (pts: Point[]) => pts.map((p, i) => lineSeg(p, pts[(i + 1) % pts.length]!));
    const a = loop(tri(0));
    const b = loop(tri(31.35));
    const def = unionOfLoops([a, b], RED);
    expect(unionOfLoops([a, b], RED, undefined)).toEqual(def);
    const half = unionOfLoops([a, b], RED, quantizeHalfTwip);
    const onGrid = (shape: typeof def, step: number) => shape.edges.every((e) => [e.seg.a, e.seg.b].every((p) => Math.abs(p[0] * step - Math.round(p[0] * step)) < 1e-6 && Math.abs(p[1] * step - Math.round(p[1] * step)) < 1e-6));
    expect(onGrid(def, 20)).toBe(true);
    expect(onGrid(half, 40)).toBe(true);
    expect(onGrid(half, 20)).toBe(false);
    expect(summarizeShape(half).fills[RED.color]!.regions).toBe(1);
  });
});

describe('brushShape', () => {
  it('uma pincelada reta tem a área de uma cápsula', () => {
    const s = brushShape(path([[50, 100], [150, 100]]), 10, RED)!;
    const f = summarizeShape(s).fills[RED.color]!;
    expect(f.regions).toBe(1);
    expect(f.area).toBeGreaterThan(100 * 10 + 0.95 * Math.PI * 25);
    expect(f.area).toBeLessThan(100 * 10 + 1.05 * Math.PI * 25);
  });

  it('como no original, uma pincelada reta tem 10 arestas: os dois lados retos e 4 curvas em cada ponta', () => {
    const s = brushShape(path([[50, 200], [300, 200]]), 5, RED)!;
    expect(s.edges.length).toBe(10);
    expect(s.edges.filter((e) => e.seg.line).length).toBe(2);
  });

  it('uma pincelada que passa por cima dela mesma continua uma região só', () => {
    const s = brushShape(path([[50, 50], [150, 150], [150, 50], [50, 150]]), 8, RED)!;
    expect(summarizeShape(s).fills[RED.color]!.regions).toBe(1);
    expect(s.edges.every((e) => (e.left === null) !== (e.right === null))).toBe(true);
  });

  it('um clique deixa um ponto redondo do tamanho do pincel', () => {
    const s = brushShape([[100, 100]], 10, RED)!;
    expect(summarizeShape(s).fills[RED.color]!.area).toBeCloseTo(Math.PI * 25, 0);
  });

  it('o tamanho é medido na tela: com zoom de 200%, a pincelada fica com metade da largura', () => {
    const s = brushShape([[100, 100]], 10, RED, 0.5)!;
    expect(summarizeShape(s).fills[RED.color]!.area).toBeCloseTo(Math.PI * 6.25, 0);
  });
});

describe('lockToAxis', () => {
  it('o primeiro movimento decide o eixo, na linha do ponto de partida', () => {
    // Começa para a direita e depois desce muito: continua horizontal.
    expect(lockToAxis([[100, 100], [140, 100], [140, 300]])).toEqual([[100, 100], [140, 100], [140, 100]]);
    // Começa para baixo e depois vai para a direita: vertical.
    expect(lockToAxis([[100, 100], [100, 140], [300, 140]])).toEqual([[100, 100], [100, 140], [100, 140]]);
    expect(lockToAxis([[100, 100], [300, 130]])).toEqual([[100, 100], [300, 100]]);
    expect(lockToAxis([[100, 100], [130, 300]])).toEqual([[100, 100], [100, 300]]);
  });

  it('antes de o ponteiro andar um pixel, fica no início; sem andar nunca, tudo no início', () => {
    expect(lockToAxis([[10, 10], [10.2, 10.4], [50, 12]])).toEqual([[10, 10], [10, 10], [50, 10]]);
    expect(lockToAxis([[10, 10], [10.2, 10.4]])).toEqual([[10, 10], [10, 10]]);
    expect(lockToAxis([[10, 10]])).toEqual([[10, 10]]);
    expect(lockToAxis([])).toEqual([]);
  });

  it('o pixel de tela muda o limiar: com zoom 200% meio pixel de palco já decide', () => {
    expect(lockToAxis([[0, 0], [0.6, 0.1], [0.6, 9]], 0.5)).toEqual([[0, 0], [0.6, 0], [0.6, 0]]);
  });
});

describe('Pencil Smooth e os trechos', () => {
  const arch = path([[100, 300], [130, 270], [160, 250], [190, 240], [220, 240], [250, 250], [280, 270], [300, 290], [320, 300], [350, 290], [380, 260], [400, 240], [430, 230], [460, 240]]);

  it('Pencil Smooth: cada intervalo do Smooth tem 1 reta ou 2 quadráticas com o mesmo `run` (a cúbica liga as pontas do intervalo); pontos de ancoragem = intervalos + 1; Straighten e Ink sem trechos', () => {
    const smooth = pencilShape(arch, 'smooth', BLACK)!;
    // As arestas de um intervalo compartilham o mesmo `run` (o mesmo objeto): um grupo por intervalo, de 1 ou 2 arestas.
    const groups: Edge[][] = [];
    for (const edge of smooth.edges) {
      expect(edge.run).toBeDefined();
      const last = groups.at(-1);
      if (last && last[0]!.run === edge.run) last.push(edge);
      else groups.push([edge]);
    }
    expect(groups.length).toBeGreaterThan(2);
    expect(new Set(groups.map((g) => g[0]!.run)).size).toBe(groups.length);
    for (const group of groups) {
      expect(group.length).toBeLessThanOrEqual(2);
      // A cúbica liga as pontas do intervalo.
      expect(group[0]!.run!.cubic[0]).toEqual(group[0]!.seg.a);
      expect(group[0]!.run!.cubic[3]).toEqual(group.at(-1)!.seg.b);
    }
    // Um traço aberto de n intervalos: n + 1 pontos de ancoragem.
    expect(anchorPoints(smooth)).toHaveLength(groups.length + 1);
    expect(pencilShape(arch, 'straighten', BLACK)!.edges.every((e) => e.run === undefined)).toBe(true);
    expect(pencilShape(arch, 'ink', BLACK)!.edges.every((e) => e.run === undefined)).toBe(true);
    expect(anchorPoints(pencilShape(arch, 'ink', BLACK)!)).toHaveLength(pencilShape(arch, 'ink', BLACK)!.edges.length + 1);
  });

  it('um traço Smooth que se cruza: o cruzamento vira ponto e o trecho continua nos pedaços', () => {
    const loop = pencilShape(path([[100, 100], [200, 100], [200, 200], [100, 200], [100, 60], [250, 60], [250, 250]]), 'smooth', BLACK)!;
    expect(loop.edges.some((e) => e.run)).toBe(true);
    expect(anchorPoints(loop).length).toBeGreaterThanOrEqual(3);
  });
});
