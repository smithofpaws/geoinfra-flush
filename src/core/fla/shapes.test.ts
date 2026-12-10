// A conversão dos registros do .fla para o modelo do Flush (src/core/fla/shapes.ts), com registros montados à mão.
import { describe, expect, it } from 'vitest';
import { IDENTITY, type Matrix } from '../affine';
import { HAIRLINE_THICKNESS } from '../shape';
import type { FlaCubicRun, FlaEdge, FlaElement, FlaFill, FlaGradient, FlaPrimitive, FlaGeometry, FlaStroke, FlaStrokeStyle } from './elements';
import { fillFromFla, flaMatrix, frameContentFromFla, gradientFromFla, groupFromFla, relativeMatrix, shapeFromFla, strokeFromFla } from './shapes';

const U = 256; // unidades por twip
const style = (over: Partial<FlaStrokeStyle> = {}): FlaStrokeStyle => ({ pattern: { kind: 'solid' }, sharpCorners: false, hinting: false, scale: 'normal', cap: 'round', join: 'round', miter: 3, ...over });
const solid = (color: string): FlaFill => ({ color, gradient: null });
const stroke = (color = '#000000', thickness = 20, st: Partial<FlaStrokeStyle> = {}, fill: FlaFill = solid(color)): FlaStroke => ({ color, thickness, style: style(st), fill });
const grad = (over: Partial<FlaGradient> = {}): FlaGradient => ({
  kind: 'linear',
  matrix: [0.5, 0, 0, 0.25, 8000, 4000],
  stops: [
    { position: 0, color: '#ff0000' },
    { position: 255, color: '#0000ff80' },
  ],
  focalPoint: 0,
  linearRGB: false,
  overflow: 'extend',
  ...over,
});
/** Aresta em twips (x U = unidades). */
const edge = (from: [number, number], to: [number, number], over: Partial<FlaEdge> = {}, control: [number, number] | null = null): FlaEdge => ({
  from: [from[0] * U, from[1] * U],
  control: control && [control[0] * U, control[1] * U],
  to: [to[0] * U, to[1] * U],
  stroke: 0,
  left: 0,
  right: 0,
  ...over,
});
const data = (parts: Partial<FlaGeometry>): FlaGeometry => ({ edgeCount: (parts.edges ?? []).length, fills: [], strokes: [], edges: [], cubicRuns: [], ...parts });
const PRIMITIVE: FlaPrimitive = {
  kind: 'rectanglePrimitive',
  data: data({ fills: [solid('#ff0000')], edges: [edge([0, 0], [20, 0], { right: 1 })] }),
  measures: { kind: 'rectangle', box: null, radii: { topLeft: 0, topRight: 0, bottomLeft: 0, bottomRight: 0 }, lockFlag: false },
  drawing: 'edges',
  matrix: [1, 0, 0, 1, 0, 0],
  point: null,
  locked: false,
};
const POINT = { matrix: [1, 0, 0, 1, 0, 0] as const, point: null, locked: false };
const INSTANCE = {
  kind: 'graphic' as const,
  libraryItem: 1,
  ...POINT,
  loop: { first: 0, mode: 0 as const },
  color: { style: 0 as const, value: 0, tint: '#ffffffff', mult: [256, 256, 256, 256] as const, add: [0, 0, 0, 0] as const },
  filters: [],
  blend: 1,
  cacheAsBitmap: false,
};
const BITMAP: FlaElement = { kind: 'bitmap', media: 1, ...POINT };
const TEXT: FlaElement = {
  kind: 'text',
  textType: 'static',
  length: 3,
  ...POINT,
  record: { matrix: [1, 0, 0, 1, 0, 0], area: [0, 0, 0, 0], autoExpand: true, marks: 0, marks2: 0, maxChars: 0, variable: '', embeddedChars: null, emptyStyle: null, runs: [], name: '', accessibility: null, scrollable: false, ranges: '', filters: [] },
};
const run = (cubic: [number, number][], chain: [number, number, boolean][], freeStart: [number, number] | null = null, freeEnd: [number, number] | null = null): FlaCubicRun => ({
  cubic: cubic as unknown as FlaCubicRun['cubic'],
  chain: chain.map(([x, y, control]) => ({ point: [x, y], control })),
  freeStart,
  freeEnd,
});

describe('conversão: forma', () => {
  it('shapeFromFla: px = unidades / 5120, reta com o controle no meio, lados e traço pelos índices, um objeto por estilo, arestas sem nada ficam', () => {
    const shape = shapeFromFla(
      data({
        fills: [solid('#ff0000'), solid('#00ff00')],
        strokes: [stroke('#112233', 40)],
        edges: [
          edge([20, 40], [220, 40], { stroke: 1, left: 1, right: 2 }),
          edge([220, 40], [220, 140], { stroke: 1, left: 0, right: 1 }, [260, 90]),
          edge([220, 140], [20, 140]), // sem preenchimento nem traço: fica como lida
        ],
      }),
    );
    expect(shape.edges).toHaveLength(3);
    const [a, b, c] = shape.edges;
    expect(a!.seg).toEqual({ a: [1, 2], c: [6, 2], b: [11, 2], line: true });
    expect(b!.seg).toEqual({ a: [11, 2], c: [13, 4.5], b: [11, 7], line: false });
    expect(c).toEqual({ seg: { a: [11, 7], c: [6, 7], b: [1, 7], line: true }, left: null, right: null, stroke: null });
    expect(a!.left).toEqual({ color: '#ff0000' });
    expect(a!.right).toEqual({ color: '#00ff00' });
    expect(b!.left).toBeNull();
    expect(a!.stroke).toMatchObject({ color: '#112233', thickness: 2 });
    // um objeto por estilo, compartilhado pelas arestas
    expect(a!.stroke).toBe(b!.stroke);
    expect(a!.right).not.toBe(b!.right);
    expect(a!.left).toBe(b!.right);
    expect(shapeFromFla(data({})).edges).toEqual([]);
  });

  it('coordenadas fora da grade de twips ficam como estão (meio twip e 1/256)', () => {
    const shape = shapeFromFla(data({ edges: [{ from: [128, 0], control: [129, 5], to: [128 + 256, 7], stroke: 0, left: 0, right: 0 }] }));
    expect(shape.edges[0]!.seg.a[0]).toBe(128 / 5120);
    expect(shape.edges[0]!.seg.c).toEqual([129 / 5120, 5 / 5120]);
    expect(shape.edges[0]!.seg.b[0]).toBe(384 / 5120);
  });

  it('strokeFromFla: Hairline, Dashed com gap 0, Dotted de 13 bits, Ragged/Stipple/Hatched pelos ids, Miter abaixo de 1 vira 1, gradiente no traço', () => {
    const hair = strokeFromFla(stroke('#000000', 1));
    expect(hair).toEqual({ color: '#000000', thickness: HAIRLINE_THICKNESS, cap: 'round', join: 'round', miterLimit: 3 });
    expect(strokeFromFla(stroke('#000000', 80, { pattern: { kind: 'dashed', dash: 120, gap: 0 }, cap: 'none', join: 'bevel', miter: 2.5 }))).toEqual({
      color: '#000000',
      thickness: 4,
      cap: 'none',
      join: 'bevel',
      miterLimit: 2.5,
      pattern: { kind: 'dashed', dash: 6, gap: 0 },
    });
    expect(strokeFromFla(stroke('#000000', 20, { pattern: { kind: 'dotted', space: 4096 + 60 }, sharpCorners: true })).pattern).toEqual({ kind: 'dotted', space: 207.8 });
    expect(strokeFromFla(stroke('#000000', 20, { pattern: { kind: 'dotted', space: 60 }, sharpCorners: true })).sharpCorners).toBe(true);
    const ragged = { kind: 'ragged', pattern: 'random', waveHeight: 'wild', waveLength: 'long' } as const;
    expect(strokeFromFla(stroke('#000000', 20, { pattern: ragged })).pattern).toEqual(ragged);
    const hatched = { kind: 'hatched', hatchThickness: 'thick', space: 'close', jiggle: 'wild', rotate: 'slight', curve: 'straight', length: 'equal' } as const;
    expect(strokeFromFla(stroke('#000000', 20, { pattern: hatched })).pattern).toEqual(hatched);
    expect(strokeFromFla(stroke('#000000', 20, { miter: 0 })).miterLimit).toBe(1);
    expect(strokeFromFla(stroke('#000000', 20, { miter: 0.5 })).miterLimit).toBe(1);
    expect(strokeFromFla(stroke('#000000', 20, { hinting: true, scale: 'vertical' }))).toMatchObject({ hinting: true, scale: 'vertical' });
    expect(strokeFromFla(stroke('#000000', 20))).not.toHaveProperty('pattern');
    expect(strokeFromFla(stroke('#000000', 20))).not.toHaveProperty('scale');
    // com gradiente: a cor é a do 1º ponteiro
    const g = strokeFromFla(stroke('#000000', 20, {}, { color: '#000000', gradient: grad() }));
    expect(g.color).toBe('#ff0000');
    expect(g.gradient?.kind).toBe('linear');
  });

  it('gradientFromFla e fillFromFla: matriz em px na grade, foco ausente quando 0, cor = 1º ponteiro', () => {
    const g = gradientFromFla(grad({ focalPoint: 0 }));
    expect(g.matrix).toEqual({ a: 0.5, b: 0, c: 0, d: 0.25, tx: 400, ty: 200 });
    expect(g).not.toHaveProperty('focalPoint');
    expect(g.stops).toEqual([
      { position: 0, color: '#ff0000' },
      { position: 255, color: '#0000ff80' },
    ]);
    expect(gradientFromFla(grad({ kind: 'radial', focalPoint: -100, linearRGB: true, overflow: 'reflect' }))).toMatchObject({ kind: 'radial', focalPoint: -100, linearRGB: true, overflow: 'reflect' });
    // a, b, c, d vão para a grade 16.16 (idempotente)
    expect(gradientFromFla(grad({ matrix: [1 / 3, 0, 0, 1, 0, 0] })).matrix.a).toBe(Math.round(65536 / 3) / 65536);
    expect(fillFromFla(solid('#abcdef80'))).toEqual({ color: '#abcdef80' });
    const f = fillFromFla({ color: '#123456', gradient: grad() });
    expect(f.color).toBe('#ff0000');
    expect(f.gradient).toEqual(gradientFromFla(grad()));
  });

  it('trechos: a aresta pega o trecho cuja cadeia a contém, em qualquer sentido; trecho sem aresta some; alça livre vai para CubicRun.free', () => {
    const edges = [
      edge([0, 0], [10, 0], {}, [5, 5]), // no sentido da cadeia
      edge([20, 0], [10, 0], {}, [15, 5]), // no sentido contrário
      edge([100, 100], [110, 100]), // reta de outro trecho
      edge([500, 500], [510, 500]), // sem trecho
    ];
    const first = run([[0, 0], [3, 3], [7, 3], [20, 0]], [[0, 0, false], [5, 5, true], [10, 0, false], [15, 5, true], [20, 0, false]], [1, 2], null);
    const second = run([[100, 100], [103, 100], [107, 100], [110, 100]], [[100, 100, false], [110, 100, false]], null, [9, 9]);
    const orphan = run([[900, 900], [901, 900], [902, 900], [903, 900]], [[900, 900, false], [903, 900, false]]);
    const shape = shapeFromFla(data({ edges, cubicRuns: [orphan, first, second] }));
    const [a, b, c, d] = shape.edges;
    expect(a!.run).toBe(b!.run); // o mesmo trecho: a identidade é o trecho
    expect(a!.run).toEqual({ cubic: [[0, 0], [0.15, 0.15], [0.35, 0.15], [1, 0]], free: { start: [0.05, 0.1] } });
    expect(c!.run).toEqual({ cubic: [[5, 5], [5.15, 5], [5.35, 5], [5.5, 5]], free: { end: [0.45, 0.45] } });
    expect(c!.run).not.toBe(a!.run);
    expect(d).not.toHaveProperty('run');
    const bare = shapeFromFla(data({ edges: [edge([100, 100], [110, 100])], cubicRuns: [second.freeEnd ? { ...second, freeEnd: null } : second] }));
    expect(bare.edges[0]!.run).toEqual({ cubic: [[5, 5], [5.15, 5], [5.35, 5], [5.5, 5]] }); // sem alça: nada de `free`
    expect(Object.keys(bare.edges[0]!.run!)).toEqual(['cubic']);
  });
});

describe('conversão: grupos', () => {
  type Group = Extract<FlaElement, { kind: 'group' | 'drawingObject' }>;
  const group = (over: Partial<Group> = {}): Group => ({
    kind: 'group',
    data: data({ fills: [solid('#ff0000')], edges: [edge([0, 0], [200, 0], { right: 1 })] }),
    children: [],
    matrix: [1, 0, 0, 1, 0, 0],
    point: null,
    locked: false,
    ...over,
  });

  it('flaMatrix: a, b, c, d como estão e tx, ty de twips para px', () => {
    expect(flaMatrix([0.5, 0.25, -0.25, 0.5, 100, -40])).toEqual({ a: 0.5, b: 0.25, c: -0.25, d: 0.5, tx: 5, ty: -2 });
  });

  it('relativeMatrix: pai identidade não faz conta, identidade some, ruído vai para a grade, fora da grade fica, sem -0', () => {
    const child: Matrix = { a: 0.5, b: 0, c: 0, d: 2, tx: 7, ty: -3 };
    expect(relativeMatrix(IDENTITY, child)).toEqual(child);
    expect(relativeMatrix(IDENTITY, IDENTITY)).toBeNull();
    const parent: Matrix = { a: 0.5, b: 0.25, c: -0.25, d: 0.5, tx: 10, ty: 20 };
    expect(relativeMatrix(parent, parent)).toBeNull(); // ruído de ponto flutuante: a conta devolve a identidade
    // o ruído da conta (0,3 / 0,6 não dá 0,5 exato em ponto flutuante) vai para a grade
    const noisy = relativeMatrix({ a: 0.6, b: 0, c: 0, d: 0.6, tx: 3, ty: 0 }, { a: 0.3, b: 0, c: 0, d: 0.3, tx: 6, ty: 6 })!;
    expect(noisy).toEqual({ a: 0.5, b: 0, c: 0, d: 0.5, tx: 5, ty: 10 });
    // fora da grade (1/3 não é múltiplo de 1/65536): fica como a conta deu
    const odd = relativeMatrix({ a: 3, b: 0, c: 0, d: 3, tx: 0, ty: 0 }, { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 })!;
    expect(odd.a).toBeCloseTo(1 / 3, 12);
    expect(odd.a * 65536).not.toBeCloseTo(Math.round(odd.a * 65536), 3);
    // sem -0 em lugar nenhum
    const flipped = relativeMatrix({ a: 1, b: 0, c: 0, d: 1, tx: 5, ty: 0 }, { a: 1, b: -0, c: -0, d: 1, tx: 5, ty: 0 });
    expect(flipped).toBeNull();
    const m = relativeMatrix(IDENTITY, { a: 2, b: -0, c: 0, d: 1, tx: -0, ty: 0 })!;
    for (const v of Object.values(m)) expect(Object.is(v, -0)).toBe(false);
    // pai sem inversa devolve o filho
    expect(relativeMatrix({ a: 0, b: 0, c: 0, d: 0, tx: 1, ty: 1 }, child)).toEqual(child);
  });

  it('groupFromFla: Drawing Object, trava, matriz relativa, pivot = M⁻¹·p no twip, indefinido ausente, grupo vazio some', () => {
    expect(groupFromFla(group(), IDENTITY)).toEqual({ kind: 'group', shape: shapeFromFla(group().data), elements: [] });
    const dobj = groupFromFla(group({ kind: 'drawingObject', locked: true, matrix: [0, 1, -1, 0, 2000, 0], point: [2000, 400] }), IDENTITY)!;
    expect(dobj).toMatchObject({ drawingObject: true, locked: true, matrix: { a: 0, b: 1, c: -1, d: 0, tx: 100, ty: 0 } });
    // M = giro de 90° + (100, 0): M⁻¹·(100, 20) = (20, 0)
    expect(dobj.pivot).toEqual([20, 0]);
    expect(Object.keys(groupFromFla(group(), IDENTITY)!).sort()).toEqual(['elements', 'kind', 'shape']);
    // aninhado: o filho guarda a matriz absoluta; a relativa é pai⁻¹ · filho
    const inner = group({ matrix: [1, 0, 0, 1, 1000, 400] });
    const outer = groupFromFla(group({ matrix: [1, 0, 0, 1, 600, 200], children: [inner] }), IDENTITY)!;
    expect(outer.matrix).toEqual({ a: 1, b: 0, c: 0, d: 1, tx: 30, ty: 10 });
    expect(outer.elements[0]!.matrix).toEqual({ a: 1, b: 0, c: 0, d: 1, tx: 20, ty: 10 });
    // vazio
    expect(groupFromFla(group({ data: data({}) }), IDENTITY)).toBeNull();
    expect(groupFromFla(group({ data: data({}), children: [BITMAP] }), IDENTITY)).toBeNull();
    expect(groupFromFla(group({ data: data({}), children: [group({ data: data({}) })] }), IDENTITY)).toBeNull();
    // sem forma, mas com um grupo de dentro
    expect(groupFromFla(group({ data: data({}), children: [group()] }), IDENTITY)!.elements).toHaveLength(1);
    // pivot sem -0 e ausente com matriz sem inversa
    expect(groupFromFla(group({ point: [0, 0] }), IDENTITY)!.pivot).toEqual([0, 0]);
    expect(Object.is(groupFromFla(group({ point: [0, 0] }), IDENTITY)!.pivot![0], -0)).toBe(false);
    expect(groupFromFla(group({ matrix: [0, 0, 0, 0, 0, 0], point: [20, 20] }), IDENTITY)).not.toHaveProperty('pivot');
  });

  it('frameContentFromFla: forma solta embaixo, grupos e Drawing Objects na ordem, instâncias, bitmaps e textos dentro, primitivos viram Drawing Object no lugar deles, null dá quadro vazio', () => {
    const loose: FlaElement = { kind: 'shape', data: data({ fills: [solid('#0000ff')], edges: [edge([0, 0], [20, 0], { left: 1 })] }) };
    const content = frameContentFromFla([
      loose,
      group(),
      { ...INSTANCE, kind: 'graphic', libraryItem: 1 },
      group({ kind: 'drawingObject' }),
      TEXT,
      { ...PRIMITIVE, kind: 'ovalPrimitive' },
      { ...PRIMITIVE, kind: 'rectanglePrimitive' },
      { ...INSTANCE, kind: 'movieClip', libraryItem: 2 },
      { ...INSTANCE, kind: 'button', libraryItem: 3 },
      { ...BITMAP, media: 4 },
    ]);
    expect(content.shape.edges).toHaveLength(1);
    expect(content.elements.map((e) => !!e.drawingObject)).toEqual([false, true, false, true, true]);
    expect(content.elements.map((e) => e.text !== undefined)).toEqual([false, false, true, false, false]);
    expect(frameContentFromFla(null)).toEqual({ shape: { edges: [] }, elements: [] });
    expect(frameContentFromFla([])).toEqual({ shape: { edges: [] }, elements: [] });
    expect(frameContentFromFla([group()]).shape.edges).toEqual([]);
  });
});

describe('fillFromFla guarda a cor antes do tipo como solid', () => {
  it('fillFromFla: gradiente leva a cor lembrada em `solid`; sólido não leva', () => {
    const f = fillFromFla({ color: '#7b7b7b', gradient: grad() });
    expect(f.solid).toBe('#7b7b7b');
    expect(f.color).toBe('#ff0000');
    expect(fillFromFla(solid('#abcdef80'))).not.toHaveProperty('solid');
  });
});

describe('2026-11-26 a matriz da forma solta do keyframe', () => {
  const rect = data({ fills: [solid('#999999')], edges: [edge([2000, 4000], [6000, 4000], { right: 1 }), edge([6000, 4000], [6000, 8000], { right: 1 }, [6200, 5000]), edge([6000, 8000], [2000, 4000], { right: 1 })] });
  const pts = (s: ReturnType<typeof shapeFromFla>) => s.edges.map((e) => [e.seg.a, e.seg.b, e.seg.line ? null : e.seg.c]);

  it('sem matriz (ou identidade) a forma é a de sempre', () => {
    const plain = shapeFromFla(rect);
    expect(frameContentFromFla([{ kind: 'shape', data: rect }]).shape).toEqual(plain);
  });

  it('translação em twips desloca arestas e controles sem arredondar: (-2653, -2860) twips = (-132,65, -143) px', () => {
    const moved = frameContentFromFla([{ kind: 'shape', data: rect, matrix: [1, 0, 0, 1, -2653, -2860] }]).shape;
    const plain = shapeFromFla(rect);
    moved.edges.forEach((e, i) => {
      const p = plain.edges[i]!;
      expect(e.seg.a[0]).toBeCloseTo(p.seg.a[0] - 132.65, 9);
      expect(e.seg.a[1]).toBeCloseTo(p.seg.a[1] - 143, 9);
      expect(e.seg.b[0]).toBeCloseTo(p.seg.b[0] - 132.65, 9);
      expect(e.seg.b[1]).toBeCloseTo(p.seg.b[1] - 143, 9);
      expect(e.seg.line).toBe(p.seg.line);
      expect(e.right).toEqual(p.right);
    });
    // O controle da curva anda junto.
    expect(moved.edges[1]!.seg.c[0]).toBeCloseTo(plain.edges[1]!.seg.c[0] - 132.65, 9);
    // 1/256 de twip do arquivo continua nas coordenadas: a conta é na unidade do arquivo (soma de inteiros).
    const fine = frameContentFromFla([{ kind: 'shape', data: data({ edges: [edge([100.5, 0], [200, 0])] }), matrix: [1, 0, 0, 1, 20, 0] }]).shape;
    expect(fine.edges[0]!.seg.a[0] * 20).toBeCloseTo(100.5 + 20, 9);
  });

  it('o gradiente anda com a forma', () => {
    const g = data({ fills: [{ color: '#ff0000', gradient: grad({ matrix: [0.5, 0, 0, 0.25, 8000, 4000] }) }], edges: [edge([0, 0], [100, 0], { right: 1 })] });
    const moved = frameContentFromFla([{ kind: 'shape', data: g, matrix: [1, 0, 0, 1, 400, -200] }]).shape;
    const before = shapeFromFla(g).edges[0]!.right!.gradient!.matrix;
    expect(moved.edges[0]!.right!.gradient!.matrix.tx).toBeCloseTo(before.tx + 20, 6);
    expect(moved.edges[0]!.right!.gradient!.matrix.ty).toBeCloseTo(before.ty - 10, 6);
  });

  it('matriz com escala passa por transformShape (twips): metade do tamanho em torno da origem', () => {
    const half = frameContentFromFla([{ kind: 'shape', data: rect, matrix: [0.5, 0, 0, 0.5, 0, 0] }]).shape;
    const plain = shapeFromFla(rect);
    expect(pts(half)[0]![0]).toEqual([plain.edges[0]!.seg.a[0] / 2, plain.edges[0]!.seg.a[1] / 2]);
  });
});
