import { describe, expect, it } from 'vitest';
import { curveSeg, lineSeg, segmentLength, type Point, type Segment } from './geometry';
import { noParts, selectAll } from './selection';
import { fillAt, lineShape, loopArea, ovalShape, rectangleShape, summarizeShape, type Edge, type Shape, type Stroke } from './shape';
import { strokeChains, type StrokeChain } from './strokePaint';
import { CLF_MIN_WIDTH_PX, convertLinesToFillsShape, fillOfStroke, strokeOutlineLoops, strokePaintLoops } from './strokeToFill';

const BLACK: Stroke = { color: '#000000', thickness: 10, cap: 'none', join: 'miter', miterLimit: 3 };
const withStroke = (s: Partial<Stroke>): Stroke => ({ ...BLACK, ...s });
const chainOf = (...segs: Segment[]): StrokeChain => ({
  edges: segs.map((seg): Edge => ({ seg, left: null, right: null, stroke: BLACK })),
  indices: segs.map((_, i) => i),
  closed: false,
});
/** O retângulo (x, y, largura, altura) do laço aberto de segmentos. */
const boundsOf = (loops: Segment[][]) => {
  const pts = loops.flat().flatMap((s) => [s.a, s.b]);
  return { minX: Math.min(...pts.map((p) => p[0])), maxX: Math.max(...pts.map((p) => p[0])), minY: Math.min(...pts.map((p) => p[1])), maxY: Math.max(...pts.map((p) => p[1])) };
};
const onHalfTwip = (p: Point) => [p[0], p[1]].every((v) => Math.abs(v * 40 - Math.round(v * 40)) < 1e-6);
const deepFreeze = <T>(o: T): T => {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
};

describe('strokeOutlineLoops', () => {
  it('strokeOutlineLoops: laços horários; Cap None é a faixa só, Square estende h, Round acrescenta duas meias-voltas de 4 quadráticas', () => {
    const line = chainOf(lineSeg([100, 100], [200, 100]));
    const none = strokeOutlineLoops(line, withStroke({ cap: 'none' }));
    expect(none.length).toBe(1);
    expect(boundsOf(none)).toEqual({ minX: 100, maxX: 200, minY: 95, maxY: 105 });
    const square = strokeOutlineLoops(line, withStroke({ cap: 'square' }));
    expect(square.length).toBe(1);
    expect(boundsOf(square)).toEqual({ minX: 95, maxX: 205, minY: 95, maxY: 105 });
    const round = strokeOutlineLoops(line, withStroke({ cap: 'round' }));
    expect(round.length).toBe(3);
    expect(round.slice(1).every((l) => l.filter((s) => !s.line).length === 4)).toBe(true);
    expect(boundsOf(round)).toEqual({ minX: 95, maxX: 205, minY: 95, maxY: 105 });
    for (const loop of [...none, ...square, ...round]) expect(loopArea(loop)).toBeGreaterThan(0);
  });

  it('strokeOutlineLoops: Join Round com ceil(giro/45°) quadráticas; Bevel um triângulo; Miter ponta se 1/sen(θ/2) ≤ miter, senão corte a miter·h na perpendicular da bissetriz', () => {
    // V de 90 graus: o giro de 90° dá 2 quadráticas no Round
    const corner = chainOf(lineSeg([100, 100], [200, 100]), lineSeg([200, 100], [200, 200]));
    const arcs = (loops: Segment[][]) => loops.flat().filter((s) => !s.line).length;
    expect(arcs(strokeOutlineLoops(corner, withStroke({ join: 'round' })))).toBe(2);
    const bevel = strokeOutlineLoops(corner, withStroke({ join: 'bevel' }));
    expect(bevel.some((l) => l.length === 3 && l.every((s) => s.line))).toBe(true);
    // Miter 3 num ângulo de 90° (razão 1,414): ponta em (205, 95)
    const pointed = strokeOutlineLoops(corner, withStroke({ join: 'miter', miterLimit: 3 }));
    expect(pointed.flat().some((s) => s.a[0] === 205 && s.a[1] === 95)).toBe(true);
    // V agudo de 36,9 graus (razão 3,16): Miter 3 corta o bico a 3·h = 15 do vértice; Miter 60 deixa a ponta
    const v = chainOf(lineSeg([150, 230], [200, 80]), lineSeg([200, 80], [250, 230]));
    const cut = strokeOutlineLoops(v, withStroke({ join: 'miter', miterLimit: 3 }));
    expect(boundsOf(cut).minY).toBe(65);
    const tip = strokeOutlineLoops(v, withStroke({ join: 'miter', miterLimit: 60 }));
    expect(boundsOf(tip).minY).toBeCloseTo(64.2, 3);
    // Miter 1: o corte fica a 1·h = 5 do vértice (y = 75)
    expect(boundsOf(strokeOutlineLoops(v, withStroke({ join: 'miter', miterLimit: 1 }))).minY).toBe(75);
  });

  it('strokeOutlineLoops: espessura mínima de 0,25 px (h = 0,125) e a paralela de uma quadrática se divide quando o erro passa da tolerância', () => {
    expect(CLF_MIN_WIDTH_PX).toBe(0.25);
    const hair = strokeOutlineLoops(chainOf(lineSeg([100, 100], [200, 100])), withStroke({ thickness: 0.05 }));
    expect(boundsOf(hair).maxY - boundsOf(hair).minY).toBeCloseTo(0.25, 6);
    // um arco fechado de uma quadrática só (o do clf-j-C): 2 por lado; uma quase reta: 1 por lado
    const arc = strokeOutlineLoops(chainOf(curveSeg([100, 200], [200, 50], [300, 200])), withStroke({}));
    expect(arc[0]!.filter((s) => !s.line).length).toBe(4);
    const flat = strokeOutlineLoops(chainOf(curveSeg([100, 100], [150, 99], [200, 100])), withStroke({}));
    expect(flat[0]!.filter((s) => !s.line).length).toBe(2);
  });

  it('strokePaintLoops: Dashed vira tracinhos de pontas redondas, Dotted círculos de 8 quadráticas; sólido é o contorno', () => {
    const line = chainOf(lineSeg([100, 100], [200, 100]));
    const solid = strokePaintLoops(line, withStroke({ cap: 'round' }));
    expect(solid.length).toBe(3);
    const dashed = strokePaintLoops(line, withStroke({ thickness: 4, pattern: { kind: 'dashed', dash: 10, gap: 10 } }));
    expect(dashed.length).toBeGreaterThanOrEqual(10);
    const dotted = strokePaintLoops(line, withStroke({ thickness: 4, pattern: { kind: 'dotted', space: 6 } }));
    expect(dotted.every((l) => l.length === 8 && l.every((s) => !s.line))).toBe(true);
    expect(dotted.length).toBeGreaterThanOrEqual(8);
  });
});

describe('convertLinesToFillsShape', () => {
  const rect = () => rectangleShape({ left: 100, top: 100, right: 300, bottom: 200 }, { color: '#ff0000' }, BLACK);

  it('convertLinesToFillsShape: null sem traço selecionado; a tinta é a do traço (alfa e gradiente) e nenhum traço sobra', () => {
    const shape = rect();
    expect(convertLinesToFillsShape(shape, noParts())).toBeNull();
    expect(convertLinesToFillsShape(shape, { fills: selectAll(shape).parts.fills, strokes: new Set() })).toBeNull();
    const alpha = lineShape([100, 100], [300, 100], withStroke({ color: '#ff000080' }));
    const done = convertLinesToFillsShape(alpha, selectAll(alpha).parts)!;
    expect(done.shape.edges.every((e) => !e.stroke)).toBe(true);
    expect(fillOfStroke(withStroke({ color: '#ff000080' }))).toEqual({ color: '#ff000080' });
    expect(done.shape.edges.flatMap((e) => [e.left, e.right]).filter(Boolean).every((f) => f!.color === '#ff000080')).toBe(true);
  });

  it('convertLinesToFillsShape: traço não selecionado no vértice termina a cadeia (Cap); dois traços de cores diferentes fundem na ordem de strokeBatches', () => {
    const shape = rect();
    // só o lado de cima: a cadeia é uma aresta e as pontas são redondas (Cap Round do traço)
    const round = withStroke({ cap: 'round', join: 'round' });
    const r2 = rectangleShape({ left: 100, top: 100, right: 300, bottom: 200 }, { color: '#ff0000' }, round);
    const topIndex = r2.edges.findIndex((e) => e.seg.a[1] === 100 && e.seg.b[1] === 100);
    const done = convertLinesToFillsShape(r2, { fills: new Set(), strokes: new Set([topIndex]) })!;
    expect(done.shape.edges.filter((e) => !e.seg.line).length).toBe(8);
    expect(done.shape.edges.filter((e) => e.stroke).length).toBe(3);
    expect(strokeChains(shape).length).toBe(1);

    // duas linhas de cores diferentes que se cruzam: a segunda (a de cima na pilha) fica por cima no cruzamento
    const a = lineShape([100, 150], [300, 150], withStroke({ color: '#0000ff' }));
    const b = lineShape([200, 100], [200, 200], withStroke({ color: '#00ff00' }));
    const both: Shape = { edges: [...a.edges, ...b.edges] };
    const out = convertLinesToFillsShape(both, selectAll(both).parts)!;
    expect(summarizeShape(out.shape).fills['#0000ff']).toBeDefined();
    expect(summarizeShape(out.shape).fills['#00ff00']).toBeDefined();
    // o cruzamento (200,150) leva o verde, a cor do lote fundido por último
    expect(fillAt(out.shape, [200, 150])?.color).toBe('#00ff00');
  });

  it('Invariantes: não muda o recebido (congelado); toda ponta do contorno cai no meio twip (× 40 inteiro) e os controles são livres', () => {
    const shape = deepFreeze(ovalShape({ left: 100, top: 100, right: 200, bottom: 160 }, { color: '#808080' }, withStroke({ thickness: 10, cap: 'round', join: 'round' })));
    const parts = deepFreeze(selectAll(shape).parts);
    const done = convertLinesToFillsShape(shape, parts)!;
    expect(done.shape).not.toBe(shape);
    for (const e of done.shape.edges) {
      expect(onHalfTwip(e.seg.a), JSON.stringify(e.seg.a)).toBe(true);
      expect(onHalfTwip(e.seg.b), JSON.stringify(e.seg.b)).toBe(true);
    }
    // os controles das curvas não vão para a grade
    expect(done.shape.edges.some((e) => !e.seg.line && !onHalfTwip(e.seg.c))).toBe(true);
    expect(segmentLength(done.shape.edges[0]!.seg)).toBeGreaterThan(0);
    // a mesma conta duas vezes dá o mesmo
    expect(convertLinesToFillsShape(shape, parts)!.shape).toEqual(done.shape);
  });
});

describe('strokeOutlineLoops com minWidth', () => {
  it('minWidth 0: traço de 0,05 px dá faixa de 0,05 (meia largura 0,025); sem o parâmetro continua 0,25', () => {
    const line = chainOf(lineSeg([100, 100], [200, 100]));
    const hair = withStroke({ cap: 'none', thickness: 0.05 });
    const exact = boundsOf(strokeOutlineLoops(line, hair, 0));
    expect(exact.maxY - exact.minY).toBeCloseTo(0.05, 6);
    const dflt = boundsOf(strokeOutlineLoops(line, hair));
    expect(dflt.maxY - dflt.minY).toBeCloseTo(CLF_MIN_WIDTH_PX, 6);
  });
});

describe('o traço com bitmap', () => {
  const matrix = { a: 1, b: 0, c: 0, d: 1, tx: 10, ty: 20 };
  const tiled = withStroke({ color: '#00000000', bitmap: { mediaId: 'media-1', matrix } });
  const bitmapsOf = (shape: Shape) => [...new Set(shape.edges.flatMap((e) => [e.left, e.right]).flatMap((f) => (f?.bitmap ? [f.bitmap.matrix] : [])))];
  const converted = (stroke: Stroke) => {
    const shape = lineShape([0, 0], [100, 0], stroke);
    return convertLinesToFillsShape(shape, selectAll(shape).parts)!.shape;
  };

  it('vira preenchimento com a mesma matriz', () => {
    expect(bitmapsOf(converted(tiled))).toEqual([matrix]);
  });

  it('no Dotted é um preenchimento por ponto, com a matriz deslocada pelo centro dele', () => {
    const found = bitmapsOf(converted({ ...tiled, pattern: { kind: 'dotted', space: 40 } }));
    expect(found.length).toBeGreaterThan(1);
    expect(found.every((m) => Math.abs(m.ty - matrix.ty) < 0.05)).toBe(true);
    expect(new Set(found.map((m) => m.tx)).size).toBe(found.length);
  });
});
