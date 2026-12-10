import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { curveSeg, lineSeg, reverse, type Point } from './geometry';
import { joinCollinear, pointKey, sameFill, sameStroke, type CubicRun, type Edge, type Fill, type Stroke } from './shape';

// O `joinCollinear` era O(J x E) (cada junção refazia o mapa e a lista); agora é O(E log E) com a MESMA saída, aresta por aresta. O oráculo abaixo é o código de
// antes, copiado só para o teste.
function joinCollinearQuadratic(edgesIn: Edge[]): { edges: Edge[] } {
  const flip = (e: Edge): Edge => ({ ...e, seg: reverse(e.seg), left: e.right, right: e.left });
  let edges = edgesIn;
  for (let changed = true; changed; ) {
    changed = false;
    const at = new Map<string, number[]>();
    edges.forEach((e, i) => {
      for (const p of [e.seg.a, e.seg.b]) at.set(pointKey(p), [...(at.get(pointKey(p)) ?? []), i]);
    });
    for (const [key, list] of at) {
      if (list.length !== 2 || list[0] === list[1]) continue;
      if (edges[list[0]!]!.run !== edges[list[1]!]!.run) continue;
      let e1 = edges[list[0]!]!;
      let e2 = edges[list[1]!]!;
      if (!e1.seg.line || !e2.seg.line) continue;
      if (pointKey(e1.seg.b) !== key) e1 = flip(e1);
      if (pointKey(e2.seg.a) !== key) e2 = flip(e2);
      const [p, v, q] = [e1.seg.a, e1.seg.b, e2.seg.b];
      const cross = (v[0] - p[0]) * (q[1] - v[1]) - (v[1] - p[1]) * (q[0] - v[0]);
      const dot = (v[0] - p[0]) * (q[0] - v[0]) + (v[1] - p[1]) * (q[1] - v[1]);
      const scale = Math.hypot(v[0] - p[0], v[1] - p[1]) * Math.hypot(q[0] - v[0], q[1] - v[1]);
      if (dot <= 0 || Math.abs(cross) > 1e-9 * scale) continue;
      if (!sameFill(e1.left, e2.left) || !sameFill(e1.right, e2.right) || !sameStroke(e1.stroke, e2.stroke)) continue;
      const joined: Edge = { ...e1, seg: lineSeg(p, q) };
      edges = edges.filter((_, i) => i !== list[0] && i !== list[1]).concat(joined);
      changed = true;
      break;
    }
  }
  return { edges };
}

const RED: Fill = { color: '#ff0000' };
const BLUE: Fill = { color: '#0000ff' };
const ST_A: Stroke = { color: '#000000', thickness: 1 };
const ST_B: Stroke = { color: '#000000', thickness: 2 };
const RUN_A = { cubic: {} } as unknown as CubicRun;
const RUN_B = { cubic: {} } as unknown as CubicRun;

describe('joinCollinear', () => {
  it('junta 8000 pedaços colineares encostados em menos de 300 ms (era 17 s)', () => {
    const edges: Edge[] = Array.from({ length: 8000 }, (_, i) => ({ seg: lineSeg([i * 5, 0], [i * 5 + 5, 0]), left: null, right: RED, stroke: ST_A }));
    const t = performance.now();
    const out = joinCollinear({ edges });
    expect(performance.now() - t).toBeLessThan(300);
    expect(out.edges).toHaveLength(1);
    // O sentido é o do laço antigo (a aresta de menor posição vira e termina no vértice): só as pontas importam aqui.
    expect([out.edges[0]!.seg.a[0], out.edges[0]!.seg.b[0]].sort((x, y) => x - y)).toEqual([0, 40000]);
  }, 60000);

  it('sem junção nenhuma devolve a mesma lista, sem copiar', () => {
    const edges: Edge[] = [{ seg: lineSeg([0, 0], [5, 0]), left: null, right: RED, stroke: null }, { seg: lineSeg([5, 0], [5, 5]), left: null, right: RED, stroke: null }];
    expect(joinCollinear({ edges }).edges).toBe(edges);
  });

  it('não toca as arestas recebidas', () => {
    const e1: Edge = Object.freeze({ seg: lineSeg([0, 0], [5, 0]), left: null, right: RED, stroke: null });
    const e2: Edge = Object.freeze({ seg: lineSeg([5, 0], [9, 0]), left: null, right: RED, stroke: null });
    const out = joinCollinear({ edges: [e1, e2] });
    expect(out.edges).toHaveLength(1);
    expect(e1.seg.b).toEqual([5, 0]);
  });

  it('dá a mesma saída do código antigo (propriedade)', () => {
    const pt = fc.oneof(
      fc.tuple(fc.integer({ min: 0, max: 6 }), fc.integer({ min: 0, max: 3 })).map(([x, y]): Point => [x * 5, y * 5]),
      fc.tuple(fc.integer({ min: 0, max: 6 }), fc.integer({ min: 0, max: 3 })).map(([x, y]): Point => [x * 5 + 0.05, y * 5 - 0.05]),
    );
    const paint = fc.constantFrom<Fill | null>(null, RED, BLUE);
    const edge = fc
      .record({
        a: pt,
        b: pt,
        curve: fc.boolean(),
        left: paint,
        right: paint,
        stroke: fc.constantFrom<Stroke | null>(null, ST_A, ST_B),
        run: fc.constantFrom<CubicRun | undefined>(undefined, undefined, RUN_A, RUN_B),
      })
      .map(({ a, b, curve, left, right, stroke, run }): Edge => ({ seg: curve ? curveSeg(a, [(a[0] + b[0]) / 2 + 1, (a[1] + b[1]) / 2 + 2], b) : lineSeg(a, b), left, right, stroke, ...(run ? { run } : {}) }));
    // Cadeias na mesma reta (graus 2 com sentidos misturados) para a junção acontecer de verdade.
    const chain = fc
      .record({ n: fc.integer({ min: 2, max: 7 }), y: fc.integer({ min: 0, max: 2 }), flips: fc.array(fc.boolean(), { minLength: 7, maxLength: 7 }), fill: paint, stroke: fc.constantFrom<Stroke | null>(null, ST_A) })
      .map(({ n, y, flips, fill, stroke }): Edge[] =>
        Array.from({ length: n }, (_, i): Edge => {
          const [a, b]: [Point, Point] = [[i * 5, y * 5], [i * 5 + 5, y * 5]];
          return flips[i] ? { seg: lineSeg(b, a), left: fill, right: null, stroke } : { seg: lineSeg(a, b), left: null, right: fill, stroke };
        }),
      );
    const input = fc.tuple(fc.array(edge, { maxLength: 14 }), chain, chain).chain(([loose, c1, c2]) => fc.shuffledSubarray([...loose, ...c1, ...c2]).map((s): Edge[] => [...s]));
    const input2 = fc.tuple(fc.array(edge, { maxLength: 14 }), chain, chain).chain(([loose, c1, c2]) => fc.constant([...c1, ...loose, ...c2]));
    // Quase colinear na borda de 1e-9 x escala.
    const edgeCase: Edge[] = [
      { seg: lineSeg([0, 0], [10, 0]), left: null, right: RED, stroke: null },
      { seg: lineSeg([10, 0], [20, 1e-9 * 100]), left: null, right: RED, stroke: null },
      { seg: lineSeg([20, 0], [20, 0]), left: null, right: RED, stroke: null },
      { seg: lineSeg([20, 1e-8], [30, 0]), left: null, right: RED, stroke: null },
    ];
    expect(joinCollinear({ edges: edgeCase }).edges).toEqual(joinCollinearQuadratic(edgeCase).edges);
    fc.assert(
      fc.property(fc.oneof(input, input2), (list) => {
        const edges = [...list];
        expect(joinCollinear({ edges }).edges).toEqual(joinCollinearQuadratic(edges).edges);
      }),
      { numRuns: 3000 },
    );
  });
});
