import { describe, expect, it } from 'vitest';
import { ADV_CORNER_MIN_TURN_DEG, advancedAdjustShape, advancedCutFraction, advancedFrameSelection, curveHeight, straightenLimitPx, type AdvancedParams } from './advancedAdjust';
import type { FrameContent } from './document';
import { curveSeg, lineSeg, segmentLength, type Point } from './geometry';
import type { FrameSelection } from './group';
import { lift, noParts, selectAll, type SelectionParts } from './selection';
import { ovalShape, type Edge, type Shape } from './shape';

const RED = { color: '#ff0000' };
const STROKE = { color: '#000000', thickness: 1 };

/** Congela o objeto e tudo dentro dele (menos Set e Map): as funções não podem mutar a entrada. */
function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value) && !(value instanceof Set) && !(value instanceof Map)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

const sm = (below: number | null, above: number | null, strength: number): AdvancedParams => ({ kind: 'smooth', below, above, strength });
const st = (strength: number): AdvancedParams => ({ kind: 'straighten', strength });
const all = (s: Shape): SelectionParts => selectAll(s).parts;
const polyline = (points: readonly Point[]): Shape => ({ edges: points.slice(1).map((p, i) => ({ seg: lineSeg(points[i]!, p), left: null, right: null, stroke: STROKE })) });

/** Um V de braços 100 e 100 com o vértice em (200, 300) e o ângulo `deg` entre eles (o braço da esquerda sobe para a esquerda). */
function vee(deg: number, arm = 100): Shape {
  const half = ((deg / 2) * Math.PI) / 180;
  const dx = arm * Math.sin(half);
  const dy = arm * Math.cos(half);
  return polyline([[200 - dx, 300 - dy], [200, 300], [200 + dx, 300 - dy]].map(([x, y]) => [Math.round(x! * 20) / 20, Math.round(y! * 20) / 20] as Point));
}

describe('Advanced Smooth num V', () => {
  it('Smooth num V de 60° 100/100: força 100 corta a 48,16 px (twip), canto em quadráticas tangentes aos braços, braços restantes retos; giro de 3° não é canto; ângulo exatamente no limite não entra; vértice de 3 arestas não é canto', () => {
    const v = vee(60);
    const out = advancedAdjustShape(v, all(v), sm(90, null, 100))!.shape;
    const lines = out.edges.filter((e) => e.seg.line);
    const curves = out.edges.filter((e) => !e.seg.line);
    expect(lines).toHaveLength(2);
    expect(curves.length).toBeGreaterThanOrEqual(1);
    // o braço reto que sobra tem 100 − 48,16 = 51,84 (no twip)
    for (const l of lines) expect(Math.abs(segmentLength(l.seg) - (100 - advancedCutFraction(100) * 100))).toBeLessThan(0.1);
    // o canto sai de uma ponta de braço e chega na outra, e cada ponta tem a tangente do braço
    const chain = curves.map((e) => e.seg);
    const first = chain.find((s) => lines.some((l) => Math.hypot(l.seg.a[0] - s.a[0], l.seg.a[1] - s.a[1]) < 1e-6 || Math.hypot(l.seg.b[0] - s.a[0], l.seg.b[1] - s.a[1]) < 1e-6))!;
    const arm = lines.find((l) => Math.hypot(l.seg.a[0] - first.a[0], l.seg.a[1] - first.a[1]) < 1e-6 || Math.hypot(l.seg.b[0] - first.a[0], l.seg.b[1] - first.a[1]) < 1e-6)!;
    const armDir = [arm.seg.b[0] - arm.seg.a[0], arm.seg.b[1] - arm.seg.a[1]];
    const ctrlDir = [first.c[0] - first.a[0], first.c[1] - first.a[1]];
    const cross = armDir[0]! * ctrlDir[1]! - armDir[1]! * ctrlDir[0]!;
    expect(Math.abs(cross) / (Math.hypot(armDir[0]!, armDir[1]!) * Math.hypot(ctrlDir[0]!, ctrlDir[1]!))).toBeLessThan(5e-3);

    // giro de 3° (ângulo interno 177°): não é canto, mesmo com above 110
    expect(180 - 177).toBeLessThanOrEqual(ADV_CORNER_MIN_TURN_DEG);
    const flat = vee(177);
    expect(advancedAdjustShape(flat, all(flat), sm(null, 110, 100))).toBeNull();
    // o ângulo exatamente no limite não entra (estrito dos dois lados)
    const right = vee(90);
    expect(advancedAdjustShape(right, all(right), sm(90, null, 100))).toBeNull();
    expect(advancedAdjustShape(right, all(right), sm(null, 90, 100))).toBeNull();
    expect(advancedAdjustShape(right, all(right), sm(91, null, 100))).not.toBeNull();
    expect(advancedAdjustShape(right, all(right), sm(null, 89, 100))).not.toBeNull();
    // força 0 não muda nada
    expect(advancedAdjustShape(v, all(v), sm(90, null, 0))).toBeNull();
    // vértice de 3 arestas nunca é canto
    const star: Shape = { edges: [...v.edges, { seg: lineSeg([200, 300], [200, 400]), left: null, right: null, stroke: STROKE }] };
    expect(advancedAdjustShape(star, all(star), sm(90, 180, 100))).toBeNull();
  });

  it('Smooth: o corte de centésimos não muda nada (V 20/20 com força 5 corta 0,035; um braço de 160 com 2 corta 0,046 e muda)', () => {
    const tiny = vee(60, 20);
    expect(advancedAdjustShape(tiny, all(tiny), sm(90, null, 5))).toBeNull();
    const long = vee(60, 160);
    expect(advancedAdjustShape(long, all(long), sm(90, null, 2))).not.toBeNull();
  });

  it('Smooth só muda o que está selecionado: um canto só com os dois braços selecionados', () => {
    const v = vee(60);
    const one = { fills: new Set<string>(), strokes: new Set([0]) };
    expect(advancedAdjustShape(v, one, sm(90, null, 100))).toBeNull();
    const both = advancedAdjustShape(v, { fills: new Set<string>(), strokes: new Set([0, 1]) }, sm(90, null, 100));
    expect(both).not.toBeNull();
    // a seleção segue as arestas novas (traço selecionado nas retas e nas curvas)
    expect(both!.parts.strokes.size).toBe(both!.shape.edges.length);
  });

  it('Smooth: o canto de um polígono com preenchimento troca a borda do preenchimento e deixa a lasca sem preenchimento (só o preenchimento selecionado)', () => {
    const tri: Shape = {
      edges: ([
        [[100, 100], [300, 100]],
        [[300, 100], [200, 273.2]],
        [[200, 273.2], [100, 100]],
      ] as [Point, Point][]).map(([a, b]) => ({ seg: lineSeg(a, b), left: null, right: RED, stroke: STROKE })),
    };
    const fillOnly: SelectionParts = { fills: new Set(['0R', '1R', '2R']), strokes: new Set() };
    const r = advancedAdjustShape(tri, fillOnly, sm(90, null, 100))!;
    // os traços do triângulo continuam (3 lados); a borda do preenchimento anda para as curvas sem traço
    expect(r.shape.edges.filter((e) => e.stroke && e.seg.line).length).toBeGreaterThanOrEqual(3);
    expect(r.shape.edges.some((e) => !e.seg.line && !e.stroke && (e.left || e.right))).toBe(true);
  });
});

describe('Advanced Straighten', () => {
  it('Straighten: curveHeight; altura no limite vira reta, acima fica; retas não mudam; força 0 com altura 1,02 fica', () => {
    expect(curveHeight(lineSeg([0, 0], [10, 0]))).toBe(0);
    const h = (height: number): Shape => ({ edges: [{ seg: curveSeg([0, 0], [50, height * 2], [100, 0]), left: null, right: null, stroke: STROKE }] });
    expect(curveHeight(h(2).edges[0]!.seg)).toBeCloseTo(2, 9);
    // força 0: limite 1,015
    expect(advancedAdjustShape(h(1), all(h(1)), st(0))!.shape.edges[0]!.seg.line).toBe(true);
    expect(advancedAdjustShape(h(1.02), all(h(1.02)), st(0))).toBeNull();
    // força 10: limite 2,865
    expect(straightenLimitPx(10)).toBeCloseTo(2.865, 9);
    expect(advancedAdjustShape(h(2.86), all(h(2.86)), st(10))).not.toBeNull();
    expect(advancedAdjustShape(h(2.9), all(h(2.9)), st(10))).toBeNull();
    // reta e V (só retas): nada muda
    const v = vee(60);
    expect(advancedAdjustShape(v, all(v), st(100))).toBeNull();
  });

  it('Straighten: o oval vira octógono de 8 retas (nada vira forma, os vértices ficam) e a seleção continua nas arestas novas', () => {
    const oval = ovalShape({ left: 100, top: 100, right: 300, bottom: 250 }, RED, STROKE);
    const r = advancedAdjustShape(oval, all(oval), st(100))!;
    expect(r.shape.edges).toHaveLength(8);
    expect(r.shape.edges.every((e) => e.seg.line)).toBe(true);
    // os vértices do octógono são os mesmos do oval
    const before = new Set(oval.edges.map((e) => `${e.seg.a}`));
    for (const e of r.shape.edges) expect(before.has(`${e.seg.a}`)).toBe(true);
    expect(r.parts.strokes.size).toBe(8);
    expect(r.parts.fills.size).toBe(8);
  });
});

describe('advancedFrameSelection', () => {
  const oval = ovalShape({ left: 100, top: 100, right: 300, bottom: 250 }, RED, STROKE);
  const content: FrameContent = { shape: oval, elements: [] };

  it('advancedFrameSelection: FrameEdit também sem mudança (o mesmo content e a mesma seleção); a seleção continua; grupo comum intacto; null só com grupos', () => {
    const sel: FrameSelection = { lifted: selectAll(oval), groups: [] };
    const nothing = advancedFrameSelection(content, sel, sm(90, null, 100))!;
    expect(nothing.content).toBe(content);
    expect(nothing.selection).toBe(sel);
    const edit = advancedFrameSelection(content, sel, st(100))!;
    expect(edit.content.shape.edges.every((e) => e.seg.line)).toBe(true);
    // tudo continua selecionado na forma nova
    expect(edit.selection!.lifted.parts.strokes.size).toBe(edit.content.shape.edges.length);
    // grupo comum fica intacto
    const withGroup: FrameContent = { shape: oval, elements: [{ kind: 'group', shape: oval, elements: [] }] };
    const keep = advancedFrameSelection(withGroup, { lifted: selectAll(oval), groups: [0] }, st(100))!;
    expect(keep.content.elements[0]).toBe(withGroup.elements[0]);
    // só grupos: null
    expect(advancedFrameSelection(withGroup, { lifted: lift(withGroup.shape, noParts()), groups: [0] }, st(100))).toBeNull();
  });
});

describe('Invariantes', () => {
  it('Invariantes: advancedAdjustShape e advancedFrameSelection não mudam o recebido (congelado); A, B, emendas e controles novos no twip, cruzamentos em meio twip', () => {
    const v = deepFreeze(vee(60));
    const parts = deepFreeze({ fills: new Set<string>(), strokes: new Set([0, 1]) }) as SelectionParts;
    expect(() => advancedAdjustShape(v, parts, sm(90, null, 100))).not.toThrow();
    const oval = deepFreeze(ovalShape({ left: 100, top: 100, right: 300, bottom: 250 }, RED, STROKE));
    expect(() => advancedAdjustShape(oval, all(oval), st(100))).not.toThrow();
    const content = deepFreeze<FrameContent>({ shape: v, elements: [] });
    const sel = deepFreeze<FrameSelection>({ lifted: selectAll(v), groups: [] });
    expect(() => advancedFrameSelection(content, sel, sm(90, null, 100))).not.toThrow();

    const out = advancedAdjustShape(v, parts, sm(90, null, 100))!.shape;
    const onGrid = (n: number, factor: number) => Math.abs(n * factor - Math.round(n * factor)) < 1e-6;
    // pontas das arestas no twip (um cruzamento aqui só aparece em meio twip), controles das quadráticas do canto no twip
    for (const e of out.edges) {
      for (const p of [e.seg.a, e.seg.b]) expect(onGrid(p[0], 20) && onGrid(p[1], 20)).toBe(true);
      if (!e.seg.line) expect(onGrid(e.seg.c[0], 20) && onGrid(e.seg.c[1], 20)).toBe(true);
    }
    // arestas que não mudam são os mesmos objetos
    const star: Shape = { edges: [...v.edges, { seg: lineSeg([500, 500], [600, 600]), left: null, right: null, stroke: STROKE } as Edge] };
    const r = advancedAdjustShape(star, { fills: new Set(), strokes: new Set([0, 1]) }, sm(90, null, 100))!;
    expect(r.shape.edges).toContain(star.edges[2]);
  });
});
