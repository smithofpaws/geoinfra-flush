import { describe, expect, it } from 'vitest';
import { curveSeg, intersect, lineSeg, pointAt, samePoint, type Point } from './geometry';
import { GAP_LIMIT_PX, gapClosures, gapWidth, insertClosures, type GapClosure } from './gaps';
import { emptyShape, fillAt, lineShape, mergeShapes, ovalShape, rectangleShape, type Shape } from './shape';

const BLACK = { color: '#000000', thickness: 1 };
const GREEN = { color: '#00ff00' };

const L = (a: Point, b: Point): Shape => lineShape(a, b, BLACK);
const draw = (...parts: Shape[]): Shape => parts.reduce(mergeShapes, emptyShape());
/** Retângulo de 4 retas (25,30)-(95,90) com a falha de `from` a `to` no lado de cima. */
const gapBox = (from: number, to: number): Shape => draw(L([25, 30], [25, 90]), L([95, 30], [95, 90]), L([25, 90], [95, 90]), L([25, 30], [from, 30]), L([to, 30], [95, 30]));
const ends = (list: GapClosure[]): Point[][] => list.map((c) => [c.a.point, c.b.point]);
const near = (actual: Point[][], expected: Point[][], tol = 1e-9) => {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((pair, i) => pair.forEach((p, k) => expect(samePoint(p, expected[i]![k]!, tol), `${JSON.stringify(actual)} contra ${JSON.stringify(expected)}`).toBe(true)));
};

describe('gapWidth', () => {
  it('gapWidth: limite em pixels de tela vezes o pixel; Don\'t é 0', () => {
    expect(GAP_LIMIT_PX).toEqual({ none: 0, small: 2, medium: 6, large: 10 });
    expect(gapWidth('none', 1)).toBe(0);
    expect(gapWidth('small', 1)).toBe(2);
    expect(gapWidth('medium', 0.5)).toBe(3);
    expect(gapWidth('large', 2)).toBe(20);
    expect(gapWidth('none', 4)).toBe(0);
  });
});

describe('gapClosures: o que conta como passagem', () => {
  it('pontas alinhadas fecham ponta a ponta só se mais estreitas que a largura (estrito)', () => {
    const one = gapBox(59, 60);
    near(ends(gapClosures(one, 2)), [[[59, 30], [60, 30]]]);
    expect(gapClosures(one, 1)).toEqual([]);
    expect(gapClosures(one, 0)).toEqual([]);
    // 2 px de falha não fecha com largura 2, e a 2,01 fecha.
    expect(gapClosures(gapBox(58, 60), 2)).toEqual([]);
    near(ends(gapClosures(gapBox(58, 60), 2.01)), [[[58, 30], [60, 30]]]);
    // O erro de ponto flutuante não decide: 64,1 − 62,1 dá 1,999999999999993 e 64,15 − 62,15 dá 2,000000000000007.
    expect(gapClosures(gapBox(62.1, 64.1), 2)).toEqual([]);
    expect(gapClosures(gapBox(62.15, 64.15), 2)).toEqual([]);
    near(ends(gapClosures(gapBox(62.1, 64), 2)), [[[62.1, 30], [64, 30]]]);
  });

  it('o zoom entra na largura: a mesma falha de 4 px fecha com Medium a 100% e não a 200%', () => {
    const s = gapBox(58, 62);
    expect(gapClosures(s, gapWidth('medium', 1))).toHaveLength(1);
    expect(gapClosures(s, gapWidth('medium', 0.5))).toEqual([]);
    expect(gapClosures(s, gapWidth('large', 0.5))).toHaveLength(1);
  });

  it('canto aberto e pontas desalinhadas: ponta a ponta', () => {
    const corner = draw(L([235, 33], [235, 90]), L([235, 90], [305, 90]), L([305, 30], [305, 90]), L([238, 30], [305, 30]));
    near(ends(gapClosures(corner, 6)), [[[235, 33], [238, 30]]]);
    // E9: a de cima termina em y 150 e a outra começa em y 152.
    const skew = draw(L([340, 150], [340, 210]), L([340, 210], [410, 210]), L([410, 152], [410, 210]), L([340, 150], [373, 150]), L([376, 152], [410, 152]));
    near(ends(gapClosures(skew, 6)), [[[373, 150], [376, 152]]]);
  });

  it('falha em T: ponta ao pé da perpendicular, também com a reta chegando inclinada', () => {
    const t = draw(L([340, 33], [340, 90]), L([340, 90], [410, 90]), L([410, 30], [410, 90]), L([328, 30], [422, 30]));
    near(ends(gapClosures(t, 6)), [[[340, 30], [340, 33]]]);
    // E5: o prolongamento da reta inclinada daria x = 492,37; o fechamento é perpendicular, em x = 490.
    const slanted = draw(L([445, 90], [490, 33]), L([445, 90], [515, 90]), L([515, 30], [515, 90]), L([433, 30], [527, 30]));
    near(ends(gapClosures(slanted, 6)), [[[490, 30], [490, 33]]]);
  });

  it('pé fora da grade vai para o meio twip mais próximo (E11)', () => {
    const s = draw(L([13, 30], [107, 40]), L([25, 90], [25, 34.3]), L([25, 90], [95, 90]), L([95, 36], [95, 90]));
    // O pé calculado é (25,318, 31,3104): em twips (506,36, 626,21) e em meio twip (506,5, 626) = (25,325, 31,3).
    near(ends(gapClosures(s, 6)), [[[25, 34.3], [25.325, 31.3]]]);
  });

  it('vértice de curva contra reta (E18) e ponta contra curva (E12)', () => {
    // O oval tem vértices em (140,230) e (80,230); as retas passam a 1,5 px deles.
    const e18 = draw(ovalShape({ left: 80, top: 200, right: 140, bottom: 260 }, null, BLACK), L([141.5, 170], [141.5, 290]), L([78.5, 170], [78.5, 290]));
    near(ends(gapClosures(e18, 2)), [[[78.5, 230], [80, 230]], [[140, 230], [141.5, 230]]]);
    // A corda para a 3 px do arco da direita: o fechamento sai da ponta e cai no arco, no ponto mais próximo (meio twip).
    const e12 = draw(ovalShape({ left: 130, top: 30, right: 200, bottom: 90 }, null, BLACK), L([125, 50], [195, 50]));
    const [closure] = gapClosures(e12, 6);
    expect(closure).toBeDefined();
    expect(closure!.a.point).toEqual([195, 50]);
    expect(Math.hypot(closure!.b.point[0] - 197.589, closure!.b.point[1] - 48.795)).toBeLessThan(0.03);
    expect(closure!.b.t).toBeGreaterThan(0);
    expect(closure!.b.t).toBeLessThan(1);
    expect(gapClosures(e12, 2.8)).toEqual([]);
  });

  it('curva × reta longe de vértices: o segmento mais curto', () => {
    // Círculo de raio 30 e uma reta que passa a ~1,41 px dele no meio de um arco (E17).
    const s = draw(ovalShape({ left: 80, top: 60, right: 140, bottom: 120 }, null, BLACK), L([119.25, 30], [168.95, 150]));
    const [closure, ...rest] = gapClosures(s, 2);
    expect(rest).toEqual([]);
    expect(closure).toBeDefined();
    const [on, off] = closure!.a.t > 0 && closure!.a.t < 1 && closure!.a.point[0] < closure!.b.point[0] ? [closure!.a, closure!.b] : [closure!.b, closure!.a];
    expect(Math.abs(on.point[0] - 137.8)).toBeLessThan(0.05);
    expect(Math.abs(on.point[1] - 78.475)).toBeLessThan(0.05);
    expect(Math.abs(off.point[0] - 139.1)).toBeLessThan(0.05);
    expect(Math.abs(off.point[1] - 77.925)).toBeLessThan(0.05);
    expect(Math.hypot(on.point[0] - off.point[0], on.point[1] - off.point[1])).toBeCloseTo(1.41, 1);
    expect(gapClosures(s, 1.3)).toEqual([]);
  });

  it('curva × curva: dois arcos que se aproximam no meio fecham no ponto de menor distância', () => {
    // Dois arcos de 100 px, um sobe e o outro desce, a 3 px no meio (sem vértice perto).
    const s: Shape = {
      edges: [
        { seg: curveSeg([0, 0], [50, 6], [100, 0]), left: null, right: null, stroke: BLACK },
        { seg: curveSeg([0, 20], [50, 14], [100, 20]), left: null, right: null, stroke: BLACK },
      ],
    };
    // Pontas a 20 px, no meio 3 + 3 = o arco de cima fica em y 3 e o de baixo em y 17: 14 px, longe do limite.
    expect(gapClosures(s, 6)).toEqual([]);
    const near2: Shape = {
      edges: [
        { seg: curveSeg([0, 0], [50, 8], [100, 0]), left: null, right: null, stroke: BLACK },
        { seg: curveSeg([0, 10], [50, 2], [100, 10]), left: null, right: null, stroke: BLACK },
      ],
    };
    // y = 4 no meio do primeiro e y = 6 no do segundo: 2 px de passagem, mínimo no meio de cada um.
    const [closure, ...rest] = gapClosures(near2, 6);
    expect(rest).toEqual([]);
    expect(closure).toBeDefined();
    for (const end of [closure!.a, closure!.b]) {
      expect(end.t).toBeGreaterThan(0.45);
      expect(end.t).toBeLessThan(0.55);
    }
    const mid = [closure!.a.point, closure!.b.point].map((p) => p[1]).sort((x, y) => x - y);
    expect(mid[0]).toBeCloseTo(4, 1);
    expect(mid[1]).toBeCloseTo(6, 1);
    expect(gapClosures(near2, 2)).toEqual([]);
  });
});

describe('gapClosures: o que não é passagem', () => {
  it('traços que se tocam num vértice não formam passagem', () => {
    // Cunha: duas retas que partem do mesmo ponto abrindo 3°; as pontas ficam a 5 px uma da outra.
    const wedge = draw(L([0, 0], [100, 0]), L([0, 0], [100, 5]));
    expect(gapClosures(wedge, 10)).toEqual([]);
    // Cadeia de retas curtas (Pencil): os vértices vizinhos não fecham uns com os outros.
    const chain = draw(L([0, 0], [2, 1]), L([2, 1], [4, 0]), L([4, 0], [6, 1]), L([6, 1], [8, 0]));
    expect(gapClosures(chain, 6)).toEqual([]);
  });

  it('retângulo pequeno fechado não é cortado', () => {
    const small = draw(rectangleShape({ left: 10, top: 10, right: 14, bottom: 20 }, null, BLACK));
    expect(gapClosures(small, 6)).toEqual([]);
    const tiny = draw(ovalShape({ left: 10, top: 10, right: 20, bottom: 20 }, null, BLACK));
    expect(gapClosures(tiny, 6)).toEqual([]);
  });

  it('forma sem arestas e largura 0 não têm fechamentos', () => {
    expect(gapClosures(emptyShape(), 6)).toEqual([]);
    expect(gapClosures(gapBox(59, 60), -1)).toEqual([]);
  });
});

describe('gapClosures: trecho paralelo e cruzamentos', () => {
  it('trecho paralelo: fechamentos nas pontas do trecho', () => {
    // E15: um retângulo pequeno só de traço 2 px abaixo de uma falha de 4 px (do 58 ao 62).
    const s = draw(
      L([25, 30], [25, 90]),
      L([25, 90], [95, 90]),
      L([95, 30], [95, 90]),
      L([25, 30], [58, 30]),
      L([62, 30], [95, 30]),
      rectangleShape({ left: 55, top: 32, right: 65, bottom: 40 }, null, BLACK),
    );
    const pairs = ends(gapClosures(s, 6));
    const has = (a: Point, b: Point) => pairs.some(([p, q]) => (samePoint(p!, a) && samePoint(q!, b)) || (samePoint(p!, b) && samePoint(q!, a)));
    // Dos cantos do retângulo pequeno até o lado de cima, não só das pontas da falha.
    expect(has([55, 32], [55, 30])).toBe(true);
    expect(has([65, 32], [65, 30])).toBe(true);
    // O canto não fecha com a ponta da falha na diagonal (a distância diminui andando pelo traço).
    expect(has([55, 32], [58, 30])).toBe(false);
    expect(has([65, 32], [62, 30])).toBe(false);
  });

  it('fechamento que cruza aresta sai; entre dois que se cruzam fica o mais curto', () => {
    // Uma reta solta vertical atravessa a falha de 4 px: o fechamento de ponta a ponta a cruzaria.
    const s = draw(L([0, 30], [50, 30]), L([54, 30], [100, 30]), L([52, 10], [52, 50]));
    const pairs = ends(gapClosures(s, 6));
    expect(pairs.some(([p, q]) => samePoint(p!, [50, 30]) && samePoint(q!, [54, 30]))).toBe(false);
    near(pairs, [[[50, 30], [52, 30]], [[52, 30], [54, 30]]]);

    // Dois fechamentos que se cruzam: o de (0,1) até a reta de cima (4 px) corta o de (-2,2) até a reta vertical (3 px). Fica o mais curto.
    const x = draw(L([0, -30], [0, 1]), L([-30, 2], [-2, 2]), L([-20, 5], [20, 5]), L([1, -30], [1, 30]));
    const crossing = ends(gapClosures(x, 6));
    const hasPair = (list: Point[][], a: Point, b: Point) => list.some(([p, q]) => (samePoint(p!, a) && samePoint(q!, b)) || (samePoint(p!, b) && samePoint(q!, a)));
    expect(hasPair(crossing, [-2, 2], [1, 2])).toBe(true);
    expect(hasPair(crossing, [0, 1], [0, 5])).toBe(false);
    // Os que sobram não se cruzam entre si.
    const left = crossing.map(([p, q]) => lineSeg(p!, q!));
    left.forEach((s1, i) => left.slice(i + 1).forEach((s2) => intersect(s1, s2).forEach((h) => expect([s1.a, s1.b].some((e) => samePoint(h.point, e)) && [s2.a, s2.b].some((e) => samePoint(h.point, e))).toBe(true))));

    // Propriedade: em cenas aleatórias nenhum fechamento cruza uma aresta nem outro fechamento, e a ordem é estável.
    let seed = 12345;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let n = 0; n < 60; n++) {
      const parts: Shape[] = [];
      for (let k = 0; k < 7; k++) {
        const a: Point = [Math.round(rnd() * 400) / 20, Math.round(rnd() * 400) / 20];
        const b: Point = [Math.round(rnd() * 400) / 20, Math.round(rnd() * 400) / 20];
        if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 2) parts.push(L(a, b));
      }
      const scene = draw(...parts);
      const list = gapClosures(scene, 3);
      const segs = list.map((c) => lineSeg(c.a.point, c.b.point));
      segs.forEach((s1, i) => {
        // As pontas foram para o meio twip (até ~0,018 px do traço), então o cruzamento com a ponta pode cair um pouco antes dela.
        const own = (p: Point, ...of: Point[]) => of.some((q) => samePoint(p, q, 0.03));
        for (const e of scene.edges) {
          for (const h of intersect(s1, e.seg)) expect(own(h.point, s1.a, s1.b), `fechamento ${i} cruza uma aresta em ${h.point}`).toBe(true);
        }
        segs.slice(i + 1).forEach((s2) => {
          for (const h of intersect(s1, s2)) expect(own(h.point, s1.a, s1.b) && own(h.point, s2.a, s2.b), `dois fechamentos se cruzam em ${h.point}`).toBe(true);
        });
      });
      expect(gapClosures(scene, 3)).toEqual(list);
    }
  });
});

describe('insertClosures', () => {
  it('insertClosures divide a aresta no ponto (curva com controles exatos) e põe a cor de onde está dos dois lados', () => {
    // Reta: a ponta ao pé (E4) divide a reta de cima em duas, e o fechamento fica sem traço.
    const t = draw(L([340, 33], [340, 90]), L([340, 90], [410, 90]), L([410, 30], [410, 90]), L([328, 30], [422, 30]));
    const closures = gapClosures(t, 6);
    const out = insertClosures(t, closures);
    expect(out.shape.edges).toHaveLength(t.edges.length + 2);
    const closure = out.shape.edges[out.closureEdges[0]!]!;
    expect(closure.stroke).toBeNull();
    expect(closure.seg.line).toBe(true);
    expect([closure.left, closure.right]).toEqual([null, null]);
    const top = out.shape.edges.filter((e) => e.seg.a[1] === 30 && e.seg.b[1] === 30 && e !== closure);
    expect(top.map((e) => [e.seg.a[0], e.seg.b[0]].sort((a, b) => a - b)).sort((a, b) => a[0]! - b[0]!)).toEqual([[328, 340], [340, 410], [410, 422]]);
    expect(top.every((e) => e.stroke === BLACK)).toBe(true);

    // Curva: o oval é dividido no ponto do fechamento; as pontas vão para a grade de meio twip e os controles ficam exatos.
    const o = draw(ovalShape({ left: 130, top: 30, right: 200, bottom: 90 }, null, BLACK), L([125, 50], [195, 50]));
    const [c] = gapClosures(o, 6);
    const arcEnd = c!.a.t > 0 && c!.a.t < 1 ? c!.a : c!.b;
    const arc = o.edges[arcEnd.edge]!.seg;
    const ins = insertClosures(o, [c!]);
    expect(ins.shape.edges).toHaveLength(o.edges.length + 2);
    const pieces = ins.shape.edges.filter((e) => !e.seg.line && samePoint(e.seg.a, arcEnd.point, 1e-9) !== samePoint(e.seg.b, arcEnd.point, 1e-9));
    expect(pieces).toHaveLength(2);
    const [head, tail] = pieces.sort((p, q) => (samePoint(p.seg.b, arcEnd.point) ? -1 : 1) - (samePoint(q.seg.b, arcEnd.point) ? -1 : 1));
    const c1: Point = [arc.a[0] + (arc.c[0] - arc.a[0]) * arcEnd.t, arc.a[1] + (arc.c[1] - arc.a[1]) * arcEnd.t];
    const c2: Point = [arc.c[0] + (arc.b[0] - arc.c[0]) * arcEnd.t, arc.c[1] + (arc.b[1] - arc.c[1]) * arcEnd.t];
    expect(samePoint(head!.seg.c, c1, 1e-12)).toBe(true);
    expect(samePoint(tail!.seg.c, c2, 1e-12)).toBe(true);
    expect(samePoint(head!.seg.b, arcEnd.point)).toBe(true);
    expect(samePoint(tail!.seg.a, arcEnd.point)).toBe(true);
    // O traço do oval e os lados passam para os dois pedaços.
    expect(pieces.every((e) => e.stroke === BLACK)).toBe(true);

    // Cor de onde está: um preenchimento verde sob o fechamento fica dos dois lados dele.
    const filled = draw(rectangleShape({ left: 0, top: 0, right: 100, bottom: 100 }, GREEN, null), L([50, 100], [50, 60]), L([50, 10], [50, 0]));
    const [inside] = gapClosures(filled, 60);
    expect(inside).toBeDefined();
    const withInside = insertClosures(filled, gapClosures(filled, 60));
    for (const idx of withInside.closureEdges) {
      const e = withInside.shape.edges[idx]!;
      const mid = pointAt(e.seg, 0.5);
      expect(e.left).toEqual(fillAt(filled, mid));
      expect(e.right).toEqual(fillAt(filled, mid));
    }
  });

  it('não muda a forma de entrada', () => {
    const deepFreeze = <T,>(v: T): T => {
      if (v && typeof v === 'object') {
        Object.values(v as object).forEach(deepFreeze);
        Object.freeze(v);
      }
      return v;
    };
    const s = deepFreeze(draw(ovalShape({ left: 130, top: 30, right: 200, bottom: 90 }, null, BLACK), L([125, 50], [195, 50]), L([340, 33], [340, 90]), L([328, 30], [422, 30])));
    const before = JSON.stringify(s);
    const closures = gapClosures(s, 6);
    expect(closures.length).toBeGreaterThan(0);
    const out = insertClosures(s, closures);
    expect(JSON.stringify(s)).toBe(before);
    expect(out.shape).not.toBe(s);
    expect(out.closureEdges).toHaveLength(closures.length);
    // Sem fechamentos devolve uma forma com as mesmas arestas.
    expect(insertClosures(s, []).shape.edges).toEqual(s.edges);
  });
});
