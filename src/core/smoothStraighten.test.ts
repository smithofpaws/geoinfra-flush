import { describe, expect, it } from 'vitest';
import type { FrameContent } from './document';
import { curveSeg, lineSeg, type Point } from './geometry';
import type { FrameSelection } from './group';
import { emptyHistory, historyRows, record, redo, undo } from './history';
import { adjustStepAction, stepRecord } from './historyPanel';
import { lift, moveSelection, noParts, selectAll } from './selection';
import { mergeShapes, ovalShape, rectangleShape, type Edge, type Shape } from './shape';
import { adjustFrameSelection, adjustFrameSelectionWith, adjustShape, type AdjustMode } from './smoothStraighten';

const RED = { color: '#ff0000' };
const STROKE = { color: '#000000', thickness: 1 };
const HALF = 1e-6;

/** Congela o objeto e tudo dentro dele (menos Set e Map): as funções não podem mutar a entrada. */
function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value) && !(value instanceof Set) && !(value instanceof Map)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

const all = (s: Shape) => selectAll(s).parts;
const run = (s: Shape, mode: AdjustMode, pixel = 1) => adjustShape(s, all(s), mode, pixel);
const polyline = (points: readonly Point[]): Shape => ({ edges: points.slice(1).map((p, i) => ({ seg: lineSeg(points[i]!, p), left: null, right: null, stroke: STROKE })) });
const polygon = (points: readonly Point[], fill: { color: string } | null = RED): Shape => ({
  edges: points.map((p, i) => ({ seg: lineSeg(p, points[(i + 1) % points.length]!), left: null, right: fill, stroke: STROKE })),
});
const regular = (sides: number, r: number, cx = 200, cy = 200): Point[] =>
  Array.from({ length: sides }, (_, k) => [Math.round((cx + r * Math.sin((2 * Math.PI * k) / sides)) * 20) / 20, Math.round((cy - r * Math.cos((2 * Math.PI * k) / sides)) * 20) / 20] as Point);
const onHalfTwip = (p: Point) => Math.abs(p[0] * 40 - Math.round(p[0] * 40)) < HALF && Math.abs(p[1] * 40 - Math.round(p[1] * 40)) < HALF;
const onTwip = (p: Point) => Math.abs(p[0] * 20 - Math.round(p[0] * 20)) < HALF && Math.abs(p[1] * 20 - Math.round(p[1] * 20)) < HALF;
const bounds = (s: Shape) => {
  const xs = s.edges.flatMap((e) => [e.seg.a[0], e.seg.b[0]]);
  const ys = s.edges.flatMap((e) => [e.seg.a[1], e.seg.b[1]]);
  return { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys), cx: (Math.max(...xs) + Math.min(...xs)) / 2, cy: (Math.max(...ys) + Math.min(...ys)) / 2 };
};
/** Uma onda de quadráticas ligadas por vértices lisos (como o traço Ink do Pencil). */
function wave(count: number): Shape {
  const edges: Edge[] = [];
  const point = (k: number): Point => [20 + k * 12, 100 + Math.round(Math.sin(k / 2) * 30 * 20) / 20];
  for (let k = 0; k < count; k++) {
    const a = point(k);
    const b = point(k + 1);
    const t = (x: number): Point => [x, 100 + Math.round(Math.sin(x / 24 - 0.83) * 30 * 20) / 20];
    const m = t((a[0] + b[0]) / 2 + 0);
    edges.push({ seg: curveSeg(a, [Math.round((a[0] + b[0]) * 10) / 20, Math.round(((m[1] * 2 - (a[1] + b[1]) / 2)) * 20) / 20], b), left: null, right: null, stroke: STROKE });
  }
  return { edges };
}

describe('Smooth', () => {
  it('Smooth: V de retas de 50 px com giro de 20° e 25° vira duas quadráticas (controles no meio das retas, em twip; vértice no meio dos controles, em meio twip); 30° fica (null)', () => {
    const v = (deg: number) => {
      const r = (deg * Math.PI) / 180;
      const a: Point = [0, 100];
      const b: Point = [50, 100];
      const c: Point = [Math.round((50 + 50 * Math.cos(r)) * 20) / 20, Math.round((100 + 50 * Math.sin(r)) * 20) / 20];
      return polyline([a, b, c]);
    };
    for (const deg of [20, 25]) {
      const s = v(deg);
      const out = run(s, 'smooth')!;
      expect(out, `${deg}°`).not.toBeNull();
      expect(out.shape.edges).toHaveLength(2);
      const [first, second] = out.shape.edges;
      expect(first!.seg.line && second!.seg.line).toBe(false);
      const [e0, e1] = s.edges;
      // Os controles são o meio das retas de antes (twip) e o vértice novo o meio dos controles (meio twip).
      const mid = (p: Point, q: Point): Point => [Math.round(((p[0] + q[0]) / 2) * 20) / 20, Math.round(((p[1] + q[1]) / 2) * 20) / 20];
      expect(first!.seg.c).toEqual(mid(e0!.seg.a, e0!.seg.b));
      expect(second!.seg.c).toEqual(mid(e1!.seg.a, e1!.seg.b));
      expect(first!.seg.b).toEqual(second!.seg.a);
      expect(onHalfTwip(first!.seg.b)).toBe(true);
      expect(onTwip(first!.seg.c) && onTwip(second!.seg.c)).toBe(true);
      // As pontas soltas não andam.
      expect(first!.seg.a).toEqual(e0!.seg.a);
      expect(second!.seg.b).toEqual(e1!.seg.b);
    }
    expect(run(v(30), 'smooth')).toBeNull();
  });

  it('Smooth: oval da API (ovalShape) muda só os 4 pontos diagonais; o segundo clique devolve null', () => {
    const oval = ovalShape({ left: 100, top: 100, right: 300, bottom: 250 }, RED, STROKE);
    const one = run(oval, 'smooth')!;
    expect(one).not.toBeNull();
    expect(one.shape.edges).toHaveLength(8);
    const changed = one.shape.edges.filter((e, i) => JSON.stringify(e.seg) !== JSON.stringify(oval.edges[i]!.seg) && !(e.seg.a === oval.edges[i]!.seg.a));
    expect(changed.length).toBeGreaterThan(0);
    const moved = one.shape.edges.flatMap((e) => [e.seg.a, e.seg.b]).filter((p) => !oval.edges.some((o) => o.seg.a[0] === p[0] && o.seg.a[1] === p[1]));
    expect(new Set(moved.map((p) => `${p}`)).size).toBe(4);
    moved.forEach((p) => expect(onHalfTwip(p)).toBe(true));
    expect(run(one.shape, 'smooth')).toBeNull();
  });

  it('Smooth: retângulo, reta solta e zigue-zague de 90° devolvem null; curvas de junção lisa juntam num clique e juntam mais no seguinte', () => {
    expect(run(rectangleShape({ left: 0, top: 0, right: 100, bottom: 50 }, RED, STROKE), 'smooth')).toBeNull();
    expect(run(polyline([[0, 0], [80, 40]]), 'smooth')).toBeNull();
    expect(run(polyline([[0, 50], [30, 20], [60, 50], [90, 20], [120, 50]]), 'smooth')).toBeNull();
    const w = wave(24);
    const one = run(w, 'smooth')!;
    expect(one).not.toBeNull();
    expect(one.shape.edges.length).toBeLessThan(w.edges.length);
    const two = run(one.shape, 'smooth');
    expect(two === null || two.shape.edges.length <= one.shape.edges.length).toBe(true);
    // As pontas da cadeia não andam.
    const ends = (s: Shape) => [s.edges[0]!.seg.a, s.edges[s.edges.length - 1]!.seg.b];
    expect(ends(one.shape)).toEqual(ends(w));
  });

  it('só alcança as arestas selecionadas: o traço do oval sozinho dá a mesma geometria que o preenchimento sozinho', () => {
    const oval = ovalShape({ left: 100, top: 100, right: 300, bottom: 250 }, RED, STROKE);
    const strokes = new Set(oval.edges.map((_, i) => i));
    const fills = new Set(oval.edges.map((_, i) => `${i}R`));
    const [a, b] = [adjustShape(oval, { fills: new Set(), strokes }, 'smooth', 1)!, adjustShape(oval, { fills, strokes: new Set() }, 'smooth', 1)!];
    expect(a.shape).toEqual(b.shape);
    expect(a.parts.strokes.size).toBe(8);
    expect(b.parts.fills.size).toBe(8);
    expect(a.parts.fills.size).toBe(0);
    expect(b.parts.strokes.size).toBe(0);
    // Nada selecionado: nada muda.
    expect(adjustShape(oval, { fills: new Set(), strokes: new Set() }, 'smooth', 1)).toBeNull();
  });
});

describe('Straighten', () => {
  it('Straighten: polígono fechado de 5+ retas vira ovalShape da caixa com os pontos diagonais em meio twip; razão até 1,1 vira círculo de diâmetro (w + h) / 2; triângulo, losango e retângulo de retas devolvem null', () => {
    const hexagon = polygon([[340, 150], [370, 98], [430, 98], [460, 150], [430, 202], [370, 202]]);
    const oval = run(hexagon, 'straighten')!;
    expect(oval.shape.edges).toHaveLength(8);
    expect(oval.shape.edges.every((e) => !e.seg.line)).toBe(true);
    const b = bounds(oval.shape);
    expect([b.w, b.h]).toEqual([120, 104]);
    expect(oval.shape.edges.flatMap((e) => [e.seg.a, e.seg.b]).every(onHalfTwip)).toBe(true);
    // O pentágono quase redondo vira círculo de diâmetro (w + h) / 2 com o centro da caixa.
    const pentagon = polygon(regular(5, 44));
    const before = bounds(pentagon);
    const circle = bounds(run(pentagon, 'straighten')!.shape);
    expect(circle.w).toBeCloseTo((before.w + before.h) / 2, 1);
    expect(circle.h).toBeCloseTo((before.w + before.h) / 2, 1);
    expect(circle.cx).toBeCloseTo(before.cx, 1);
    expect(circle.cy).toBeCloseTo(before.cy, 1);
    // Triângulo, losango e retângulo de retas ficam.
    expect(run(polygon(regular(3, 50)), 'straighten')).toBeNull();
    expect(run(polygon(regular(4, 50)), 'straighten')).toBeNull();
    expect(run(rectangleShape({ left: 0, top: 0, right: 100, bottom: 50 }, RED, STROKE), 'straighten')).toBeNull();
  });

  it('Straighten: caminho aberto de curvas quase reto vira uma reta entre as pontas; retas soltas e o oval de 200 × 150 não mudam; um oval de 8 quadráticas com razão 1,15 vira círculo', () => {
    const almost: Shape = {
      edges: [
        { seg: curveSeg([0, 0], [20, 1], [40, 0.5]), left: null, right: null, stroke: STROKE },
        { seg: curveSeg([40, 0.5], [60, 0], [80, 0]), left: null, right: null, stroke: STROKE },
      ],
    };
    const line = run(almost, 'straighten')!;
    expect(line.shape.edges).toHaveLength(1);
    expect(line.shape.edges[0]!.seg.line).toBe(true);
    expect(line.shape.edges[0]!.seg.a).toEqual([0, 0]);
    expect(line.shape.edges[0]!.seg.b).toEqual([80, 0]);
    expect(run(polyline([[0, 0], [30, 20], [90, 10]]), 'straighten')).toBeNull();
    expect(run(ovalShape({ left: 100, top: 100, right: 300, bottom: 250 }, RED, STROKE), 'straighten')?.shape.edges).toHaveLength(8);
    const oval = ovalShape({ left: 100, top: 100, right: 300, bottom: 250 }, RED, STROKE);
    const settled = run(oval, 'straighten')!.shape;
    expect(run(settled, 'straighten')).toBeNull();
    const almostRound = run(ovalShape({ left: 100, top: 100, right: 215, bottom: 200 }, RED, STROKE), 'straighten')!.shape;
    const round = bounds(almostRound);
    expect(round.w).toBeCloseTo(round.h, 1);
  });

  it('Straighten: círculo de curvas aberto 3 px de tela fecha no oval reconhecido; com pixel 0,5 a mesma folga (6 px de tela) fica aberta (PENCIL_CONNECT_PX, estrito)', () => {
    const closed = ovalShape({ left: 100, top: 100, right: 220, bottom: 220 }, null, STROKE);
    // O traço dá a volta e termina 3 px antes do começo.
    const edges = closed.edges.map((e, i) => (i === closed.edges.length - 1 ? { ...e, seg: curveSeg(e.seg.a, e.seg.c, [e.seg.b[0], e.seg.b[1] - 3]) } : e));
    const open: Shape = { edges };
    const out = run(open, 'straighten', 1);
    expect(out).not.toBeNull();
    const degree = new Map<string, number>();
    for (const e of out!.shape.edges) for (const p of [e.seg.a, e.seg.b]) degree.set(`${p}`, (degree.get(`${p}`) ?? 0) + 1);
    expect([...degree.values()].every((d) => d === 2)).toBe(true);
    // Com o pixel 0,5 a folga de 3 vale 6 px de tela: não é menor que PENCIL_CONNECT_PX e o traço não é reconhecido como oval.
    const far = run(open, 'straighten', 0.5);
    if (far) {
      const d = new Map<string, number>();
      for (const e of far.shape.edges) for (const p of [e.seg.a, e.seg.b]) d.set(`${p}`, (d.get(`${p}`) ?? 0) + 1);
      expect([...d.values()].some((n) => n !== 2)).toBe(true);
    }
  });
});

describe('seleção de quadro', () => {
  const ovalShapeSel = (): Shape => mergeShapes({ edges: [] }, ovalShape({ left: 100, top: 100, right: 300, bottom: 250 }, RED, STROKE));
  const contentOf = (shape: Shape): FrameContent => ({ shape, elements: [] });
  const selOf = (shape: Shape): FrameSelection => ({ lifted: selectAll(shape), groups: [] });
  const dobj = (shape: Shape): FrameContent => ({ shape: { edges: [] }, elements: [{ kind: 'group', shape, elements: [], drawingObject: true }] });

  it('um passo por clique, também quando nada muda: seis Smooth no retângulo dão seis passos Smooth (record + stepRecord(adjustStepAction)); o Ctrl+Z volta ao clique anterior com a mesma seleção e o Ctrl+Y refaz; o mesmo com Straighten', () => {
    for (const mode of ['smooth', 'straighten'] as const) {
      const rect = mergeShapes({ edges: [] }, rectangleShape({ left: 0, top: 0, right: 100, bottom: 50 }, RED, STROKE));
      type State = { content: FrameContent; selection: FrameSelection };
      let state: State = { content: contentOf(rect), selection: selOf(rect) };
      let history = emptyHistory<State>();
      for (let k = 0; k < 6; k++) {
        const edit = adjustFrameSelection(state.content, state.selection, mode, 1)!;
        expect(edit, `clique ${k + 1}`).not.toBeNull();
        history = record(history, state, stepRecord(adjustStepAction(mode)));
        state = { content: edit.content, selection: edit.selection! };
      }
      const name = mode === 'smooth' ? 'Smooth' : 'Straighten';
      expect(historyRows(history).map((r) => r.name)).toEqual(Array(6).fill(name));
      // Nada mudou: o mesmo conteúdo e a mesma seleção (objetos iguais).
      expect(state.content.shape).toBe(rect);
      const undone = undo(history, state)!;
      expect(undone.present.selection).toBe(state.selection);
      expect(historyRows(undone.history)).toHaveLength(6);
      expect(redo(undone.history, undone.present)!.present).toBe(state);
    }
    // O oval muda no 1º clique e o Ctrl+Z devolve o estado de antes, ainda selecionado.
    const oval = ovalShapeSel();
    const start = { content: contentOf(oval), selection: selOf(oval) };
    const edit = adjustFrameSelection(start.content, start.selection, 'smooth', 1)!;
    const history = record(emptyHistory<typeof start>(), start, stepRecord('selection.smooth'));
    const back = undo(history, { content: edit.content, selection: edit.selection! })!;
    expect(back.present).toBe(start);
    expect(back.present.selection.lifted.parts.strokes.size).toBe(8);
  });

  it('a seleção continua: Ctrl+A no oval fica com tudo selecionado na forma nova; só o preenchimento continua só o preenchimento e só o traço só o traço; Drawing Object e grupo comum continuam em groups (o grupo intacto); pivot fica', () => {
    const oval = ovalShapeSel();
    const edit = adjustFrameSelection(contentOf(oval), selOf(oval), 'smooth', 1)!;
    const lifted = edit.selection!.lifted;
    expect(lifted.parts.strokes.size).toBe(8);
    expect(lifted.parts.fills.size).toBe(8);
    expect(edit.content.shape).not.toBe(oval);
    // Só o preenchimento e só o traço.
    const fills = new Set(oval.edges.map((_, i) => `${i}R`));
    const onlyFill = adjustFrameSelection(contentOf(oval), { lifted: lift(oval, { fills, strokes: new Set() }), groups: [] }, 'straighten', 1)!;
    expect(onlyFill.selection!.lifted.parts.strokes.size).toBe(0);
    expect(onlyFill.selection!.lifted.parts.fills.size).toBe(8);
    const onlyStroke = adjustFrameSelection(contentOf(oval), { lifted: lift(oval, { fills: new Set(), strokes: new Set(oval.edges.map((_, i) => i)) }), groups: [] }, 'straighten', 1)!;
    expect(onlyStroke.selection!.lifted.parts.fills.size).toBe(0);
    expect(onlyStroke.selection!.lifted.parts.strokes.size).toBe(8);
    // Drawing Object: continua em groups com a marca e o grupo comum fica intacto.
    const inner = ovalShape({ left: 100, top: 100, right: 300, bottom: 250 }, RED, STROKE);
    const common = { kind: 'group' as const, shape: rectangleShape({ left: 0, top: 0, right: 20, bottom: 20 }, RED, STROKE), elements: [] };
    const content: FrameContent = { shape: { edges: [] }, elements: [{ kind: 'group', shape: inner, elements: [], drawingObject: true }, common] };
    const sel: FrameSelection = { lifted: lift(content.shape, noParts()), groups: [0, 1], pivot: [10, 10] };
    const grouped = adjustFrameSelection(content, sel, 'smooth', 1)!;
    expect(grouped.selection!.groups).toEqual([0, 1]);
    expect(grouped.selection!.pivot).toEqual([10, 10]);
    expect(grouped.content.elements[0]!.drawingObject).toBe(true);
    expect(grouped.content.elements[0]!.shape.edges).toHaveLength(8);
    expect(grouped.content.elements[0]!.shape).not.toBe(inner);
    expect(grouped.content.elements[1]).toBe(common);
    // O Drawing Object sozinho dá a mesma geometria da forma solta.
    expect(adjustFrameSelection(dobj(inner), { lifted: lift({ edges: [] }, noParts()), groups: [0] }, 'smooth', 1)!.content.elements[0]!.shape.edges.length).toBe(8);
  });

  it('seleção movida é fundida no lugar e continua selecionada antes do ajuste; repintada: a cor vai para o desenho e a seleção continua; parada sem mudança: o mesmo conteúdo e a mesma seleção (objetos iguais)', () => {
    const oval = ovalShapeSel();
    const moved: FrameSelection = { lifted: moveSelection(selectAll(oval), 30, 0), groups: [] };
    const edit = adjustFrameSelection(contentOf(oval), moved, 'smooth', 1)!;
    const b = bounds(edit.content.shape);
    expect(b.cx).toBeCloseTo(230, 1);
    expect(edit.selection!.lifted.dx).toBe(0);
    expect(edit.selection!.lifted.parts.fills.size).toBe(8);
    // Movido, mas sem o que ajustar (retângulo): só a fusão, a seleção continua.
    const rect = mergeShapes({ edges: [] }, rectangleShape({ left: 0, top: 0, right: 100, bottom: 50 }, RED, STROKE));
    const rectMoved = adjustFrameSelection(contentOf(rect), { lifted: moveSelection(selectAll(rect), 10, 5), groups: [] }, 'smooth', 1)!;
    expect(bounds(rectMoved.content.shape).cx).toBeCloseTo(60, 1);
    expect(rectMoved.selection!.lifted.dx).toBe(0);
    // Parada e sem mudança: os mesmos objetos.
    const content = contentOf(rect);
    const sel = selOf(rect);
    const same = adjustFrameSelection(content, sel, 'smooth', 1)!;
    expect(same.content).toBe(content);
    expect(same.selection).toBe(sel);
  });

  it('adjustFrameSelection devolve null só sem forma solta e sem Drawing Object (só grupos)', () => {
    const rect = mergeShapes({ edges: [] }, rectangleShape({ left: 0, top: 0, right: 100, bottom: 50 }, RED, STROKE));
    const content: FrameContent = { shape: { edges: [] }, elements: [{ kind: 'group', shape: rect, elements: [] }] };
    expect(adjustFrameSelection(content, { lifted: lift(content.shape, noParts()), groups: [0] }, 'smooth', 1)).toBeNull();
    expect(adjustFrameSelection(content, { lifted: lift(content.shape, noParts()), groups: [] }, 'straighten', 1)).toBeNull();
    expect(adjustFrameSelection(contentOf(rect), selOf(rect), 'straighten', 1)).not.toBeNull();
  });
});

describe('Invariantes', () => {
  it('Invariantes: adjustShape e adjustFrameSelection não mudam o recebido (congelado); pontas novas em meio twip e controles novos em twip nos cenários sst-*', () => {
    const oval = deepFreeze(ovalShape({ left: 100, top: 100, right: 300, bottom: 250 }, RED, STROKE));
    const parts = deepFreeze(all(oval));
    for (const mode of ['smooth', 'straighten'] as const) expect(() => adjustShape(oval, parts, mode, 1)).not.toThrow();
    const hex = deepFreeze(polygon([[340, 150], [370, 98], [430, 98], [460, 150], [430, 202], [370, 202]]));
    const out = adjustShape(hex, deepFreeze(all(hex)), 'straighten', 1)!;
    expect(out.shape.edges.flatMap((e) => [e.seg.a, e.seg.b]).every(onHalfTwip)).toBe(true);
    expect(out.shape.edges.map((e) => e.seg.c).every(onTwip)).toBe(true);
    const w = deepFreeze(wave(24));
    const smooth = adjustShape(w, deepFreeze(all(w)), 'smooth', 1)!;
    expect(smooth.shape.edges.flatMap((e) => [e.seg.a, e.seg.b]).every(onHalfTwip)).toBe(true);
    expect(smooth.shape.edges.map((e) => e.seg.c).every(onTwip)).toBe(true);
    const content = deepFreeze<FrameContent>({ shape: oval, elements: [] });
    const sel = deepFreeze<FrameSelection>({ lifted: selectAll(oval), groups: [] });
    expect(() => adjustFrameSelection(content, sel, 'smooth', 1)).not.toThrow();
  });
});

describe('adjustFrameSelectionWith', () => {
  it('Invariantes: adjustFrameSelectionWith com adjustShape dá o mesmo FrameEdit que adjustFrameSelection (oval, seleção movida, Drawing Object, só grupos)', () => {
    const oval = ovalShape({ left: 100, top: 100, right: 300, bottom: 250 }, RED, STROKE);
    const viaWith = (content: FrameContent, sel: FrameSelection, mode: AdjustMode) => adjustFrameSelectionWith(content, sel, (s, p, k) => adjustShape(s, p, mode, 1, k));
    for (const mode of ['smooth', 'straighten'] as const) {
      const content: FrameContent = { shape: oval, elements: [] };
      const still: FrameSelection = { lifted: selectAll(oval), groups: [] };
      expect(viaWith(content, still, mode)).toEqual(adjustFrameSelection(content, still, mode, 1));
      // seleção movida: funde no lugar novo antes de ajustar
      const moved: FrameSelection = { lifted: moveSelection(selectAll(oval), 5, 7), groups: [] };
      expect(viaWith(content, moved, mode)).toEqual(adjustFrameSelection(content, moved, mode, 1));
      // Drawing Object inteiro
      const dobj: FrameContent = { shape: { edges: [] }, elements: [{ kind: 'group', shape: oval, elements: [], drawingObject: true }] };
      const picked: FrameSelection = { lifted: lift(dobj.shape, noParts()), groups: [0] };
      expect(viaWith(dobj, picked, mode)).toEqual(adjustFrameSelection(dobj, picked, mode, 1));
      // só grupos: null nos dois
      const group: FrameContent = { shape: { edges: [] }, elements: [{ kind: 'group', shape: oval, elements: [] }] };
      const onlyGroup: FrameSelection = { lifted: lift(group.shape, noParts()), groups: [0] };
      expect(viaWith(group, onlyGroup, mode)).toBeNull();
      expect(adjustFrameSelection(group, onlyGroup, mode, 1)).toBeNull();
    }
  });
});
