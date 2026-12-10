import { describe, expect, it } from 'vitest';
import { fitClosedQuadratics, fitQuadratics } from './curvefit';
import { distanceToSegment, pointAt, tangentAt, type Point, type Segment } from './geometry';
import { loopArea } from './shape';

/** Pontos a cada 0,5 px de um arco de raio `r` centrado em (200, 200), de `from` a `to` graus (y para baixo). */
const arc = (r: number, from: number, to: number): Point[] => {
  const n = Math.max(2, Math.ceil((r * Math.abs(to - from) * (Math.PI / 180)) / 0.5));
  return Array.from({ length: n + 1 }, (_, k): Point => {
    const a = ((from + ((to - from) * k) / n) * Math.PI) / 180;
    return [200 + r * Math.cos(a), 200 + r * Math.sin(a)];
  });
};
/** A distância mais curta do ponto a qualquer aresta. */
const gap = (segs: readonly Segment[], p: Point) => Math.min(...segs.map((s) => distanceToSegment(s, p)));
const direction = (s: Segment, t: 0 | 1) => {
  const d = tangentAt(s, t);
  const l = Math.hypot(d[0], d[1]);
  return [d[0] / l, d[1] / l] as const;
};

describe('fitQuadratics', () => {
  it('um caminho reto comprido vira uma reta só, de ponta a ponta', () => {
    const line: Point[] = Array.from({ length: 201 }, (_, k): Point => [50 + k * 0.5, 100 + k * 0.1]);
    const segs = fitQuadratics(line, 0.5);
    expect(segs).toHaveLength(1);
    expect(segs[0]!.line).toBe(true);
    expect(segs[0]!.a).toEqual([50, 100]);
    expect(segs[0]!.b).toEqual([150, 120]);
  });

  it('cada quadrática cobre os pontos dela a até a tolerância (mais a grade de twips) e as pontas ficam nos pontos', () => {
    const points = arc(30, 0, 160);
    for (const tol of [0.1, 0.5, 1.5]) {
      const segs = fitQuadratics(points, tol);
      expect(segs.length).toBeGreaterThan(0);
      for (const p of points) expect(gap(segs, p), `tol ${tol}`).toBeLessThanOrEqual(tol + 0.05);
      expect(segs[0]!.a).toEqual([Math.round(points[0]![0] * 20) / 20, Math.round(points[0]![1] * 20) / 20]);
      segs.slice(1).forEach((s, i) => expect(s.a, `emenda ${i}`).toEqual(segs[i]!.b));
    }
  });

  it('a tangente é a mesma dos dois lados de cada emenda, e quanto maior a tolerância, menos trechos', () => {
    const points = arc(30, 0, 270);
    const counts = [0.05, 0.3, 1, 3].map((tol) => fitQuadratics(points, tol).length);
    counts.slice(1).forEach((n, i) => expect(n, `tolerância ${i + 1}`).toBeLessThanOrEqual(counts[i]!));
    expect(counts[0]!).toBeGreaterThan(counts[3]!);
    const segs = fitQuadratics(points, 1);
    segs.slice(1).forEach((s, i) => {
      const [before, after] = [direction(segs[i]!, 1), direction(s, 0)];
      expect(before[0] * after[0] + before[1] * after[1], `emenda ${i}`).toBeGreaterThan(0.98);
    });
  });

  it('com tolerância 0 sobra uma aresta entre cada par de pontos, e uma curva fechada demais não vira um trecho só', () => {
    const points = arc(30, 0, 90);
    expect(fitQuadratics(points, 0)).toHaveLength(points.length - 1);
    // Uma meia-volta de raio 4 não cabe numa quadrática (as tangentes das pontas são paralelas): sai em pelo menos duas.
    expect(fitQuadratics(arc(4, -90, 90), 2).length).toBeGreaterThanOrEqual(2);
  });

  it('pontos repetidos saem e menos de dois pontos não dão trecho', () => {
    expect(fitQuadratics([[10, 10]], 0.5)).toEqual([]);
    expect(fitQuadratics([[10, 10], [10, 10]], 0.5)).toEqual([]);
    expect(fitQuadratics([[10, 10], [10, 10], [20, 10]], 0.5)).toHaveLength(1);
  });

  it('um trecho reto comprido fica reta e a curva que chega a ele chega tangente (a borda reta de uma pincelada de ponta redonda)', () => {
    // A meia-volta da ponta esquerda (raio 4, de baixo, pela esquerda, até em cima) e a borda de cima, reta, de x = 100 a 400.
    const cap = arc(4, 90, 270).map((p): Point => [p[0] - 100, p[1] - 0]);
    const edge: Point[] = Array.from({ length: 600 }, (_, k): Point => [100.5 + k * 0.5, 196]);
    const segs = fitQuadratics([...cap, ...edge], 0.6);
    const longest = segs.reduce((best, s) => (Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]) > Math.hypot(best.b[0] - best.a[0], best.b[1] - best.a[1]) ? s : best));
    expect(longest.line).toBe(true);
    expect(Math.hypot(longest.b[0] - longest.a[0], longest.b[1] - longest.a[1])).toBeGreaterThanOrEqual(290);
    const k = segs.indexOf(longest);
    expect(k).toBeGreaterThan(0);
    const [before, after] = [direction(segs[k - 1]!, 1), direction(longest, 0)];
    expect(before[0] * after[0] + before[1] * after[1]).toBeGreaterThan(0.98);
  });
});

describe('fitClosedQuadratics', () => {
  /** Os pontos de um retângulo, a cada 0,5 px, no sentido horário na tela. */
  const rect = (w: number, h: number): Point[] => {
    const out: Point[] = [];
    const walk = (a: Point, b: Point) => {
      const n = Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.5);
      for (let k = 0; k < n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
    };
    const [x, y] = [100, 100];
    walk([x, y], [x + w, y]);
    walk([x + w, y], [x + w, y + h]);
    walk([x + w, y + h], [x, y + h]);
    walk([x, y + h], [x, y]);
    return out;
  };

  it('os cantos de um retângulo ficam vértices e os lados, retas: quatro arestas', () => {
    const segs = fitClosedQuadratics(rect(40, 24), 0.5);
    expect(segs).toHaveLength(4);
    expect(segs.every((s) => s.line)).toBe(true);
    expect(new Set(segs.map((s) => `${s.a}`))).toEqual(new Set(['100,100', '140,100', '140,124', '100,124']));
  });

  it('o laço volta fechado e com a mesma orientação (horário na tela, área positiva)', () => {
    for (const loop of [rect(40, 24), arc(20, 0, 360).slice(0, -1)]) {
      const segs = fitClosedQuadratics(loop, 0.5);
      expect(segs.length).toBeGreaterThanOrEqual(3);
      segs.forEach((s, i) => expect(s.b, `aresta ${i}`).toEqual(segs[(i + 1) % segs.length]!.a));
      expect(loopArea(segs)).toBeGreaterThan(0);
    }
  });

  it('um círculo sem cantos vira poucas quadráticas lisas, a até a tolerância, com a emenda do começo também lisa', () => {
    const circle = arc(30, 0, 360).slice(0, -1);
    const segs = fitClosedQuadratics(circle, 0.3);
    expect(segs.length).toBeLessThan(circle.length / 4);
    for (const p of circle) expect(gap(segs, p)).toBeLessThanOrEqual(0.35);
    const last = segs.length - 1;
    const [before, after] = [direction(segs[last]!, 1), direction(segs[0]!, 0)];
    expect(before[0] * after[0] + before[1] * after[1]).toBeGreaterThan(0.98);
    // O ponto médio de cada aresta está sobre o círculo, a até a tolerância.
    for (const s of segs) expect(Math.abs(Math.hypot(pointAt(s, 0.5)[0] - 200, pointAt(s, 0.5)[1] - 200) - 30)).toBeLessThanOrEqual(0.4);
  });

  it('um laço com menos de três pontos não dá aresta', () => {
    expect(fitClosedQuadratics([[0, 0], [1, 1]], 0.5)).toEqual([]);
  });
});
