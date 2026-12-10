// O caminho da camada guia: as cadeias, o ponto do traço mais perto, a tolerância de 4 px, o lado mais curto do traço fechado e o ponto e a
// direção numa fração do comprimento. as.
import { describe, expect, it } from 'vitest';
import { createLayer, type Layer, type Timeline } from './document';
import { arcLength, curveSeg, lineSeg, type Point } from './geometry';
import { GUIDE_TOLERANCE, guideLayerOf, guideRoute, routeAt } from './guidePath';
import { ovalShape, rectangleShape, type Edge, type Shape } from './shape';
import { edgeChains, strokeChains } from './strokePaint';

const STROKE = { color: '#000000', thickness: 1 };
const edge = (seg: ReturnType<typeof lineSeg>, stroke: typeof STROKE | null = STROKE): Edge => ({ seg, left: null, right: null, stroke });
const open = (...pts: Point[]): Shape => ({ edges: pts.slice(1).map((p, i) => edge(lineSeg(pts[i]!, p))) });
const near = (p: Point, q: Point, tol = 1e-6) => Math.hypot(p[0] - q[0], p[1] - q[1]) < tol;

describe('edgeChains e guideRoute: aberta, fechada, vértice de 3 arestas corta, aresta sem traço entra', () => {
  it('edgeChains com todas as arestas dá as cadeias; strokeChains continua dando o mesmo', () => {
    const line = open([0, 0], [10, 0], [10, 10]);
    const chains = edgeChains(line, () => true, () => true);
    expect(chains).toHaveLength(1);
    expect(chains[0]!.closed).toBe(false);
    expect(strokeChains(line)).toEqual(edgeChains(line, (e) => !!e.stroke, () => true));
    // Um T (3 pontas num vértice) termina as cadeias ali.
    const tee: Shape = { edges: [edge(lineSeg([0, 0], [10, 0])), edge(lineSeg([10, 0], [20, 0])), edge(lineSeg([10, 0], [10, 10]))] };
    expect(edgeChains(tee, () => true, () => true)).toHaveLength(3);
    const loop = rectangleShape({ left: 0, top: 0, right: 10, bottom: 10 }, null, STROKE);
    expect(edgeChains(loop, () => true, () => true).map((c) => c.closed)).toEqual([true]);
  });

  it('traço aberto: do ponto da partida ao da chegada, nos dois sentidos', () => {
    const line = open([0, 0], [100, 0], [100, 100]);
    const forward = guideRoute(line, [0, 1], [101, 100])!;
    expect(forward.total).toBeCloseTo(200, 6);
    expect(near(routeAt(forward, 0).point, [0, 0])).toBe(true);
    expect(near(routeAt(forward, 0.5).point, [100, 0])).toBe(true);
    expect(near(routeAt(forward, 1).point, [100, 100])).toBe(true);
    const back = guideRoute(line, [101, 100], [0, 1])!;
    expect(back.total).toBeCloseTo(200, 6);
    expect(near(routeAt(back, 0.25).point, [100, 50])).toBe(true);
    expect(near(routeAt(back, 1).point, [0, 0])).toBe(true);
  });

  it('aresta sem traço entra; a curva anda pelo comprimento exato do arco', () => {
    const curve: Shape = { edges: [edge(curveSeg([0, 0], [50, 100], [100, 0]), null)] };
    const route = guideRoute(curve, [0, 0], [100, 0])!;
    expect(route.total).toBeCloseTo(arcLength(curve.edges[0]!.seg), 6);
    expect(near(routeAt(route, 0.5).point, [50, 50], 1e-3)).toBe(true);
    // Forma só de preenchimento (arestas sem traço) também guia.
    expect(guideRoute(rectangleShape({ left: 0, top: 0, right: 10, bottom: 10 }, { color: '#ff0000' }, null), [0, 0], [10, 0])).not.toBeNull();
  });
});

describe('guideRoute: 4 px estritos (3,95 segue, 4 não), cada ponta conta', () => {
  const line = open([0, 0], [100, 0]);
  it('a distância é euclidiana ao traço e estrita', () => {
    expect(GUIDE_TOLERANCE).toBe(4);
    expect(guideRoute(line, [10, 3.95], [90, 0])).not.toBeNull();
    expect(guideRoute(line, [10, 4], [90, 0])).toBeNull();
    expect(guideRoute(line, [10, 0], [90, 4])).toBeNull();
    expect(guideRoute(line, [10, 0], [90, -3.95])).not.toBeNull();
    // Depois da ponta a distância é até a ponta.
    expect(guideRoute(line, [-2.8, 2.8], [90, 0])).not.toBeNull();
    expect(guideRoute(line, [-3, 3], [90, 0])).toBeNull();
  });
  it('sem arestas: null', () => {
    expect(guideRoute({ edges: [] }, [0, 0], [1, 1])).toBeNull();
  });
});

describe('guideRoute: traços diferentes e cruzamento dão null', () => {
  it('dois traços separados: pontos em traços diferentes', () => {
    const two: Shape = { edges: [edge(lineSeg([0, 0], [100, 0])), edge(lineSeg([0, 50], [100, 50]))] };
    expect(guideRoute(two, [10, 0], [90, 0])).not.toBeNull();
    expect(guideRoute(two, [10, 0], [90, 50])).toBeNull();
  });
  it('passando por um cruzamento (3 ou mais pontas) a cadeia termina', () => {
    const cross: Shape = {
      edges: [edge(lineSeg([0, 50], [50, 50])), edge(lineSeg([50, 50], [100, 50])), edge(lineSeg([50, 0], [50, 50])), edge(lineSeg([50, 50], [50, 100]))],
    };
    expect(guideRoute(cross, [10, 50], [90, 50])).toBeNull();
    expect(guideRoute(cross, [50, 10], [50, 90])).toBeNull();
    // Dois pontos antes do cruzamento, no mesmo braço, seguem.
    expect(guideRoute(cross, [5, 50], [40, 50])).not.toBeNull();
  });
});

describe('guideRoute: fechado pelo lado mais curto, empate anti-horário, mesmo ponto com total 0', () => {
  const rect = rectangleShape({ left: 0, top: 0, right: 100, bottom: 100 }, null, STROKE);
  it('vai pelo lado mais curto', () => {
    const r = guideRoute(rect, [10, 0], [0, 10])!; // perto do canto: 20 por cima, 280 pelo outro lado
    expect(r.total).toBeCloseTo(20, 6);
    const r2 = guideRoute(rect, [0, 10], [10, 0])!;
    expect(r2.total).toBeCloseTo(20, 6);
  });
  it('metades iguais: no sentido anti-horário da tela', () => {
    // Do meio do lado de cima ao meio do lado de baixo: 200 por qualquer lado; anti-horário (na tela) passa pelo lado esquerdo.
    const r = guideRoute(rect, [50, 0], [50, 100])!;
    expect(r.total).toBeCloseTo(200, 6);
    expect(near(routeAt(r, 0.5).point, [0, 50], 1e-6)).toBe(true);
    // E de baixo para cima passa pela direita.
    const up = guideRoute(rect, [50, 100], [50, 0])!;
    expect(near(routeAt(up, 0.5).point, [100, 50], 1e-6)).toBe(true);
  });
  it('mesmo ponto: total 0, parado, sem ângulo', () => {
    const r = guideRoute(rect, [30, 0], [30, 0])!;
    expect(r.total).toBe(0);
    expect(routeAt(r, 0.5)).toEqual({ point: [30, 0], angle: null });
    const oval = ovalShape({ left: 0, top: 0, right: 100, bottom: 100 }, null, STROKE);
    expect(guideRoute(oval, [100, 50], [100, 50])!.total).toBe(0);
  });
  it('o oval inteiro é uma cadeia fechada', () => {
    const oval = ovalShape({ left: 0, top: 0, right: 100, bottom: 100 }, null, STROKE);
    const r = guideRoute(oval, [100, 50], [0, 50])!;
    expect(r.total).toBeGreaterThan(150);
    expect(r.total).toBeLessThan(160);
  });
});

describe('routeAt: comprimento de arco, ângulo no sentido do movimento, f preso a 0..1', () => {
  it('ponto e direção; f fora de 0..1 é preso', () => {
    const line = open([0, 0], [100, 0], [100, 100]);
    const r = guideRoute(line, [0, 0], [100, 100])!;
    expect(routeAt(r, 0.25)).toEqual({ point: [50, 0], angle: 0 });
    const turn = routeAt(r, 0.75);
    expect(near(turn.point, [100, 50])).toBe(true);
    expect(turn.angle).toBeCloseTo(Math.PI / 2, 9);
    expect(near(routeAt(r, -1).point, [0, 0])).toBe(true);
    expect(near(routeAt(r, 7).point, [100, 100])).toBe(true);
    // No sentido contrário o ângulo vira.
    const back = guideRoute(line, [100, 100], [0, 0])!;
    expect(routeAt(back, 0.25).angle).toBeCloseTo(-Math.PI / 2, 9);
  });
});

describe('guideLayerOf', () => {
  const row = (name: string, o: Partial<Layer> = {}): Layer => ({ ...createLayer(1), id: name, name, ...o });
  const t: Timeline = { name: 'Scene 1', layers: [row('G', { layerType: 'guide' }), row('A', { layerType: 'guided', parentId: 'G' }), row('B')] };
  it('a guia da guiada; undefined nos outros casos', () => {
    expect(guideLayerOf(t, 1)).toBe(t.layers[0]);
    expect(guideLayerOf(t, 0)).toBeUndefined();
    expect(guideLayerOf(t, 2)).toBeUndefined();
    expect(guideLayerOf(t, 9)).toBeUndefined();
  });
});
