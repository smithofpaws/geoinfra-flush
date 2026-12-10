import { describe, expect, it } from 'vitest';
import type { FrameContent, GroupElement } from './document';
import {
  expandFillShape,
  expandFrameSelection,
  FILL_EDGE_MIN_AREA,
  offsetRegion,
  ringLoops,
  selectedRegions,
  softenAlpha,
  softenFill,
  softenFillShape,
  softenStepPx,
} from './expandSoften';
import { DEFAULT_GRADIENT } from './gradient';
import type { FrameSelection } from './group';
import { noParts, partsAt, selectAll } from './selection';
import { rectangleShape, shapeBounds, type Fill, type Shape } from './shape';
import { fillLoops } from './shape';

const GRAY: Fill = { color: '#7b7b7b' };
const RED: Fill = { color: '#ff0000' };
const BLUE: Fill = { color: '#0000ff' };
const rect = (x: number, y: number, w: number, h: number, fill: Fill = GRAY): Shape => rectangleShape({ left: x, top: y, right: x + w, bottom: y + h }, fill, null);
const deepFreeze = <T>(o: T): T => {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
};
const loopsOf = (shape: Shape) => fillLoops(shape).flatMap((f) => f.loops);
const half = (v: number) => Math.abs(v * 40 - Math.round(v * 40)) < 1e-6;

describe('selectedRegions e offsetRegion', () => {
  it('selectedRegions: só os lados de parts.fills, traços ignorados, ordem pela caixa (esquerda → direita)', () => {
    const two = unionShape(rect(200, 100, 100, 100, BLUE), rect(100, 100, 100, 100, RED));
    const all = selectAll(two);
    const regions = selectedRegions(two, all.parts);
    expect(regions.map((r) => r.fill.color)).toEqual(['#ff0000', '#0000ff']);
    // só a vermelha selecionada
    const onlyRed = partsAt(two, [150, 150], 3, false)!;
    expect(selectedRegions(two, onlyRed).map((r) => r.fill.color)).toEqual(['#ff0000']);
    expect(selectedRegions(two, { fills: new Set(), strokes: new Set([0]) })).toEqual([]);
  });

  it('offsetRegion: offset 0 = a região; Expand de um quadrado = 4 retas + 8 quadráticas de 45°; Inset maior que a meia espessura = vazio', () => {
    const square = rect(100, 100, 100, 100);
    const loops = loopsOf(square);
    expect(offsetRegion(loops, GRAY, 0, false).edges.length).toBe(4);
    const grown = offsetRegion(loops, GRAY, 2.5, false);
    expect(grown.edges.filter((e) => e.seg.line).length).toBe(4);
    expect(grown.edges.filter((e) => !e.seg.line).length).toBe(8);
    expect(shapeBounds(grown)).toMatchObject({ minX: 97.5, minY: 97.5, maxX: 202.5, maxY: 202.5 });
    expect(offsetRegion(loops, GRAY, 60, true).edges.length).toBe(0);
    const shrunk = offsetRegion(loops, GRAY, 10, true);
    expect(shrunk.edges.length).toBe(4);
    expect(shapeBounds(shrunk)).toMatchObject({ minX: 110, minY: 110, maxX: 190, maxY: 190 });
  });

  it('Inset de um L: o canto côncavo vira arco (quarto de círculo) e os convexos ficam em ponta', () => {
    const l: Shape = unionShape(rect(100, 100, 50, 150), rect(100, 200, 150, 50));
    const inset = offsetRegion(loopsOf(l), GRAY, 5, true);
    expect(inset.edges.filter((e) => !e.seg.line).length).toBeGreaterThanOrEqual(2);
    expect(shapeBounds(inset)).toMatchObject({ minX: 105, minY: 105, maxX: 245, maxY: 245 });
  });

  it('uma lasca menor que FILL_EDGE_MIN_AREA sai do Inset', () => {
    expect(FILL_EDGE_MIN_AREA).toBeGreaterThan(0);
    const thin = rect(100, 100, 100, 0.2);
    expect(offsetRegion(loopsOf(thin), GRAY, 0.2, true).edges.length).toBe(0);
  });

  it('ringLoops: o contorno de largura 2h em volta de um retângulo tem laços horários', () => {
    const ring = ringLoops(loopsOf(rect(100, 100, 100, 100)), 2.5);
    expect(ring.length).toBeGreaterThan(4);
  });
});

/** As duas formas juntas num desenho só (união de laços, para montar cenas). */
function unionShape(...shapes: Shape[]): Shape {
  const edges = shapes.flatMap((s) => s.edges);
  const merged: Shape = { edges };
  // formas que se encostam têm de passar pela fusão do original
  return shapes.slice(1).reduce((acc, s) => mergeOf(acc, s), shapes[0]!) ?? merged;
}
import { mergeShapes } from './shape';
const mergeOf = (a: Shape, b: Shape): Shape => mergeShapes(a, b);

describe('expandFillShape e softenFillShape', () => {
  it('null com parts vazia; o traço selecionado sai de rest e não há parte nova', () => {
    const r = rect(100, 100, 100, 100);
    expect(expandFillShape(r, noParts(), { distance: 5, inset: false })).toBeNull();
    expect(softenFillShape(r, noParts(), { distance: 4, steps: 4, inset: false })).toBeNull();
  });

  it('Expand 5 num retângulo: rest vazio e added com 12 arestas', () => {
    const r = rect(100, 100, 200, 100);
    const out = expandFillShape(r, selectAll(r).parts, { distance: 5, inset: false })!;
    expect(out.rest.edges.length).toBe(0);
    expect(out.added.edges.length).toBe(12);
  });

  it('softenFill: cor sólida com o alfa novo e canônica (sem "ff"); gradiente com cada ponteiro escalado e a mesma matriz', () => {
    expect(softenFill(GRAY, 0, 4).color).toBe('#7b7b7b');
    expect(softenFill(GRAY, 1, 4).color).toBe('#7b7b7bbf');
    expect(softenFill({ color: '#ff000080' }, 3, 4).color).toBe('#ff000020');
    const g: Fill = { color: '#000000', gradient: DEFAULT_GRADIENT };
    const soft = softenFill(g, 2, 4);
    expect(soft.gradient!.matrix).toBe(DEFAULT_GRADIENT.matrix);
    expect(soft.gradient!.stops.map((s) => s.color)).toEqual(DEFAULT_GRADIENT.stops.map((s) => s.color.slice(0, 7) + '7f'));
    expect(softenAlpha(255, 3, 4)).toBe(0x3f);
    expect(softenStepPx(4, 3)).toBeCloseTo(0.65, 9);
  });

  it('ordem: o anel de fora embaixo e o de dentro em cima; 1 passo Inset devolve a região igual', () => {
    const r = rect(100, 100, 200, 100);
    const four = softenFillShape(r, selectAll(r).parts, { distance: 4, steps: 4, inset: false })!;
    const colors = fillLoops(four.added).map((f) => f.fill.color).sort();
    expect(colors).toEqual(['#7b7b7b', '#7b7b7b3f', '#7b7b7b7f', '#7b7b7bbf']);
    const same = softenFillShape(r, selectAll(r).parts, { distance: 4, steps: 1, inset: true })!;
    expect(shapeBounds(same.added)).toEqual(shapeBounds(r));
    expect(same.added.edges.length).toBe(4);
  });
});

describe('Invariantes', () => {
  it('Invariantes: forma, partes e conteúdo congelados não mudam; as pontas de added ficam no meio twip e os controles ficam livres', () => {
    const r = deepFreeze(rect(100, 100, 200, 100));
    const parts = deepFreeze(selectAll(r).parts);
    const e = expandFillShape(r, parts, { distance: 5, inset: false })!;
    for (const edge of e.added.edges) for (const p of [edge.seg.a, edge.seg.b]) for (const v of p) expect(half(v), String(v)).toBe(true);
    expect(e.added.edges.some((edge) => !edge.seg.line && !(half(edge.seg.c[0]) && half(edge.seg.c[1])))).toBe(true);
    softenFillShape(r, parts, { distance: 4, steps: 4, inset: true });
  });

  it('Invariantes: expandFrameSelection deixa a parte nova levantada (pasted) e content.shape = rest; sem parte solta nem Drawing Object é null', () => {
    const r = rect(100, 100, 200, 100);
    const content: FrameContent = deepFreeze({ shape: r, elements: [] });
    const sel: FrameSelection = deepFreeze({ lifted: selectAll(r), groups: [] });
    const e = expandFrameSelection(content, sel, { distance: 5, inset: false })!;
    expect(e.content.shape.edges.length).toBe(0);
    expect(e.selection!.lifted.pasted).toBe(true);
    expect(e.selection!.lifted.floating.edges.length).toBe(12);
    expect(e.selection).not.toHaveProperty('box');
    expect(expandFrameSelection({ shape: r, elements: [] }, { lifted: selectAll({ edges: [] }), groups: [] }, { distance: 5, inset: false })).toBeNull();
  });

  it('Invariantes: Drawing Object que fica vazio sai e groups é refeito; o grupo comum continua intacto', () => {
    const small = rect(100, 100, 20, 20);
    const dobj: GroupElement = { kind: 'group', shape: small, elements: [], drawingObject: true };
    const plain: GroupElement = { kind: 'group', shape: rect(300, 300, 20, 20), elements: [] };
    const content: FrameContent = { shape: { edges: [] }, elements: [dobj, plain] };
    const sel: FrameSelection = { lifted: selectAll({ edges: [] }), groups: [0, 1] };
    const e = expandFrameSelection(content, sel, { distance: 100, inset: true });
    expect(e).not.toBeNull();
    expect(e!.content.elements.length).toBe(1);
    expect(e!.content.elements[0]).toBe(plain);
    expect(e!.selection!.groups).toEqual([0]);
    const grown = expandFrameSelection(content, sel, { distance: 10, inset: false })!;
    expect(grown.content.elements[1]).toBe(plain);
    expect(grown.content.elements[0]!.shape).not.toBe(small);
    expect(grown.selection!.groups).toEqual([0, 1]);
  });
});
