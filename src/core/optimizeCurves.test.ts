import { describe, expect, it } from 'vitest';
import { cubicToSegments, type Cubic } from './cubic';
import type { FrameContent, GroupElement } from './document';
import { lineSeg, type Point, type Segment } from './geometry';
import { groupsOnly, selectAllContent, type FrameSelection } from './group';
import { addTotals, curveCount, NO_TOTALS, optimizeFrameSelection, optimizeShape, optimizeTolerancePx } from './optimizeCurves';
import { lift, noParts, selectAll } from './selection';
import { ovalShape, rectangleShape, type Edge, type Shape, type Stroke } from './shape';

const BLACK: Stroke = { color: '#000000', thickness: 1 };
const edgesOf = (segs: Segment[], stroke: Stroke | null = BLACK): Edge[] => segs.map((seg) => ({ seg, left: null, right: null, stroke }));
/** Um S de muitas quadráticas pequenas: o que um traço de mão deixa. */
const S_CUBIC: Cubic = [[100, 200], [160, 100], [200, 300], [260, 200]];
const sChain = (): Shape => ({ edges: edgesOf(cubicToSegments(S_CUBIC, { tolerance: 0.01 })) });
const deepFreeze = <T>(o: T): T => {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
};
const key = (p: Point) => `${Math.round(p[0] * 40)},${Math.round(p[1] * 40)}`;

describe('curveCount e a tolerância', () => {
  it('curveCount: cada aresta sem trecho conta 1 (curva ou reta) e as arestas do mesmo trecho cúbico contam 1 por valor da cúbica', () => {
    const plain = edgesOf([lineSeg([0, 0], [10, 0]), lineSeg([10, 0], [10, 10])]);
    expect(curveCount(plain)).toBe(2);
    const run = { cubic: S_CUBIC };
    const same = { cubic: [...S_CUBIC] as unknown as Cubic };
    const quads = cubicToSegments(S_CUBIC, { tolerance: 1 });
    expect(quads.length).toBeGreaterThan(1);
    const runEdges = quads.map((seg): Edge => ({ seg, left: null, right: null, stroke: BLACK, run }));
    expect(curveCount(runEdges)).toBe(1);
    // outro objeto com a mesma cúbica = o mesmo trecho (por valor)
    expect(curveCount([...runEdges.slice(0, 1), { ...runEdges[1]!, run: same }])).toBe(1);
    expect(curveCount([...runEdges, ...plain])).toBe(3);
    expect(curveCount([])).toBe(0);
    expect(addTotals({ original: 3, optimized: 1 }, { original: 5, optimized: 2 })).toEqual({ original: 8, optimized: 3 });
    expect(NO_TOTALS).toEqual({ original: 0, optimized: 0 });
  });

  it('optimizeTolerancePx: 0 com força < 1 e cresce com a força (truncada e presa em 0..100)', () => {
    expect(optimizeTolerancePx(0)).toBe(0);
    expect(optimizeTolerancePx(0.9)).toBe(0);
    expect(optimizeTolerancePx(1)).toBeGreaterThan(0);
    expect(optimizeTolerancePx(50)).toBeGreaterThan(optimizeTolerancePx(1));
    expect(optimizeTolerancePx(100)).toBeGreaterThan(optimizeTolerancePx(50));
    expect(optimizeTolerancePx(150)).toBe(optimizeTolerancePx(100));
    expect(optimizeTolerancePx(12.9)).toBe(optimizeTolerancePx(12));
  });
});

describe('optimizeShape', () => {
  it('optimizeShape: a cadeia de quadráticas de um S vira menos trechos cúbicos, com run em cada quadrática; força 0 devolve null e os totais {N, 0}', () => {
    const shape = sChain();
    const all = selectAll(shape).parts;
    const r = optimizeShape(shape, all, 50);
    expect(r.adjusted).not.toBeNull();
    const out = r.adjusted!.shape;
    expect(out.edges.length).toBeLessThan(shape.edges.length);
    expect(r.totals.original).toBe(shape.edges.length);
    expect(r.totals.optimized).toBeLessThan(r.totals.original);
    expect(curveCount(out.edges)).toBe(r.totals.optimized);
    // toda aresta nova que não é reta carrega o trecho cúbico de onde saiu
    expect(out.edges.filter((e) => !e.seg.line).every((e) => !!e.run)).toBe(true);
    // as pontas do S continuam nos mesmos lugares
    const pts = new Set(out.edges.flatMap((e) => [key(e.seg.a), key(e.seg.b)]));
    expect(pts.has(key(shape.edges[0]!.seg.a)) && pts.has(key(shape.edges.at(-1)!.seg.b))).toBe(true);
    // força 0: nada muda, e o total "otimizado" é 0
    const zero = optimizeShape(shape, all, 0);
    expect(zero.adjusted).toBeNull();
    expect(zero.totals).toEqual({ original: shape.edges.length, optimized: 0 });
  });

  it('optimizeShape: um canto acima de OPTIMIZE_CORNER_DEG termina a cadeia (o vértice fica); retas e retângulo não entram', () => {
    // duas curvas coladas num canto de uns 40 graus: o vértice do meio é um canto e sobrevive
    const a = cubicToSegments([[100, 200], [140, 150], [180, 150], [220, 200]], { tolerance: 0.01 });
    const b = cubicToSegments([[220, 200], [220, 260], [240, 300], [300, 320]], { tolerance: 0.01 });
    const shape: Shape = { edges: edgesOf([...a, ...b]) };
    const out = optimizeShape(shape, selectAll(shape).parts, 100).adjusted;
    if (out) expect(new Set(out.shape.edges.flatMap((e) => [key(e.seg.a), key(e.seg.b)])).has(key([220, 200]))).toBe(true);
    const rect = rectangleShape({ left: 100, top: 100, right: 300, bottom: 200 }, { color: '#ff0000' }, BLACK);
    const rr = optimizeShape(rect, selectAll(rect).parts, 100);
    expect(rr.adjusted).toBeNull();
    expect(rr.totals).toEqual({ original: 4, optimized: 4 });
  });

  it('optimizeShape: só o preenchimento selecionado = só o traço = tudo e a seleção continua só com o que estava', () => {
    const oval = ovalShape({ left: 100, top: 100, right: 300, bottom: 240 }, { color: '#808080' }, BLACK);
    const all = selectAll(oval).parts;
    const fillOnly = { fills: all.fills, strokes: new Set<number>() };
    const strokeOnly = { fills: new Set<string>(), strokes: all.strokes };
    for (const strength of [5, 50]) {
      const t = optimizeShape(oval, all, strength);
      const f = optimizeShape(oval, fillOnly, strength);
      const s = optimizeShape(oval, strokeOnly, strength);
      expect(f.totals, `${strength} preenchimento`).toEqual(t.totals);
      expect(s.totals, `${strength} traço`).toEqual(t.totals);
      if (f.adjusted) {
        expect(f.adjusted.parts.strokes.size).toBe(0);
        expect(f.adjusted.parts.fills.size).toBeGreaterThan(0);
      }
      if (s.adjusted) {
        expect(s.adjusted.parts.fills.size).toBe(0);
        expect(s.adjusted.parts.strokes.size).toBeGreaterThan(0);
      }
    }
    // nada selecionado: nada para ajustar
    expect(optimizeShape(oval, noParts(), 50).totals).toEqual({ original: 0, optimized: 0 });
  });

  it('Invariantes: não muda o recebido (congelado); as pontas das arestas novas ficam na grade do twip (× 20 inteiro), salvo cruzamentos (× 40)', () => {
    const shape = deepFreeze(sChain());
    const parts = deepFreeze(selectAll(shape).parts);
    const r = optimizeShape(shape, parts, 50);
    expect(r.adjusted).not.toBeNull();
    for (const e of r.adjusted!.shape.edges) {
      for (const p of [e.seg.a, e.seg.b]) {
        expect(Math.abs(p[0] * 40 - Math.round(p[0] * 40)), JSON.stringify(p)).toBeLessThan(1e-6);
        expect(Math.abs(p[1] * 40 - Math.round(p[1] * 40)), JSON.stringify(p)).toBeLessThan(1e-6);
      }
    }
    // a mesma conta duas vezes dá o mesmo
    expect(optimizeShape(shape, parts, 50).adjusted!.shape).toEqual(r.adjusted!.shape);
  });
});

describe('optimizeFrameSelection', () => {
  const content = (shape: Shape, elements: GroupElement[] = []): FrameContent => ({ shape, elements });
  const drawingObject = (shape: Shape): GroupElement => ({ kind: 'group', shape, elements: [], drawingObject: true, matrix: { a: 0.8, b: 0.5, c: -0.5, d: 0.8, tx: 10, ty: 20 } });
  const none = (shape: Shape): FrameSelection => groupsOnly(shape, []);

  it('optimizeFrameSelection: FrameEdit também sem mudança (mesmo content e seleção); força 0 também; null sem parte solta nem Drawing Object', () => {
    const shape = sChain();
    const c = content(shape);
    const sel: FrameSelection = { lifted: selectAll(shape), groups: [] };
    const r = optimizeFrameSelection(c, sel, 50)!;
    expect(r.edit.content.shape.edges.length).toBeLessThan(shape.edges.length);
    expect(r.totals.original).toBe(shape.edges.length);
    const zero = optimizeFrameSelection(c, sel, 0)!;
    expect(zero.edit.content).toBe(c);
    expect(zero.edit.selection).toBe(sel);
    expect(zero.totals.optimized).toBe(0);
    expect(optimizeFrameSelection(c, none(shape), 50)).toBeNull();
    // retângulo: o FrameEdit existe e nada muda
    const rect = rectangleShape({ left: 0, top: 0, right: 50, bottom: 50 }, { color: '#ff0000' }, BLACK);
    const rc = content(rect);
    const same = optimizeFrameSelection(rc, { lifted: selectAll(rect), groups: [] }, 100)!;
    expect(same.edit.content).toBe(rc);
  });

  it('optimizeFrameSelection: Drawing Object com a mesma matriz (objeto) e os totais somados; grupo comum intacto', () => {
    const loose = sChain();
    const dobj = drawingObject(sChain());
    const { drawingObject: _marca, ...rest } = drawingObject(sChain());
    const plain: GroupElement = rest;
    const c = content(loose, [dobj, plain]);
    const sel = selectAllContent(c)!;
    const r = optimizeFrameSelection(c, { ...sel, groups: [0, 1], lifted: lift(loose, selectAll(loose).parts) }, 50)!;
    const out = r.edit.content.elements;
    expect(out[0]!.matrix).toBe(dobj.matrix);
    expect(out[0]!.shape.edges.length).toBeLessThan(dobj.shape.edges.length);
    // o grupo comum não muda
    expect(out[1]).toBe(plain);
    // totais: a forma solta e o Drawing Object (o grupo comum não conta)
    expect(r.totals.original).toBe(loose.edges.length + dobj.shape.edges.length);
  });
});
