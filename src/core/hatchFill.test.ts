// O preenchimento de hachura no modelo: identidade, fusão, transformação da forma, troca de ids e a lista de símbolos citados. Quem desenha o
// ladrilho e quem grava o arquivo têm testes à parte.
import { describe, expect, it } from 'vitest';
import { IDENTITY, type Matrix } from './affine';
import { lineSeg } from './geometry';
import {
  bitmapFill,
  BITMAP_FILL_SAMPLE,
  hatchFill,
  hatchFillIds,
  HATCH_FILL_SAMPLE,
  mapFillIds,
  mapBitmapFillIds,
  mergeShapes,
  paintKey,
  paintLook,
  sameFill,
  sameHatchFill,
  sameHatchSource,
  transformShape,
  translateShape,
  withBitmapRecolor,
  type Edge,
  type Fill,
  type HatchFill,
  type Shape,
} from './shape';

const M = (a: number, b: number, c: number, d: number, tx: number, ty: number): Matrix => ({ a, b, c, d, tx, ty });
const hatch = (over: Partial<HatchFill> = {}): Fill => hatchFill({ source: { preset: 'diagonal' }, matrix: IDENTITY, color: '#ff0000', ...over });
const rect = (f: Fill | null, x = 0, y = 0, w = 10, h = 10): Shape => {
  const p = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]] as const;
  const edges: Edge[] = p.map((a, i) => ({ seg: lineSeg([...a], [...p[(i + 1) % 4]!]), left: null, right: f, stroke: null }));
  return { edges };
};
const hatchOf = (s: Shape): HatchFill => s.edges[0]!.right!.hatch!;

describe('identidade do preenchimento de hachura', () => {
  it('a hachura não é o sólido da mesma amostra', () => {
    const h = hatch();
    expect(h.color).toBe(HATCH_FILL_SAMPLE);
    expect(HATCH_FILL_SAMPLE).toBe(BITMAP_FILL_SAMPLE);
    expect(sameFill(h, { color: HATCH_FILL_SAMPLE })).toBe(false);
    expect(sameFill({ color: HATCH_FILL_SAMPLE }, h)).toBe(false);
    expect(paintKey(h)).not.toBe(paintKey({ color: HATCH_FILL_SAMPLE }));
    expect(paintLook(h)).not.toBe(paintLook({ color: HATCH_FILL_SAMPLE }));
    // Hachura e bitmap com a mesma amostra também são pinturas diferentes.
    expect(sameFill(h, bitmapFill({ mediaId: 'media-1', matrix: IDENTITY }))).toBe(false);
  });

  it('sameFill, paintKey e paintLook distinguem fonte, matriz e cor; o recolor não conta', () => {
    const base = hatch();
    expect(sameFill(base, hatch())).toBe(true);
    expect(sameFill(base, hatch({ source: { preset: 'grid' } }))).toBe(false);
    expect(sameFill(base, hatch({ matrix: M(2, 0, 0, 1, 0, 0) }))).toBe(false);
    expect(sameFill(base, hatch({ color: '#00ff00' }))).toBe(false);
    expect(sameFill(base, hatch({ recolor: { faded: true } }))).toBe(true);
    expect(paintKey(base)).toBe(paintKey(hatch({ recolor: { faded: true } })));
    expect(paintKey(base)).not.toBe(paintKey(hatch({ matrix: M(1, 0, 0, 1, 1, 0) })));
    expect(paintKey(base)).not.toBe(paintKey(hatch({ color: '#00ff00' })));
    expect(paintKey(base)).not.toBe(paintKey(hatch({ source: { symbolId: 'sym-1' }, color: undefined })));
    // Sem a matriz o aspecto é o mesmo; a fonte e a cor mudam o aspecto.
    expect(paintLook(base)).toBe(paintLook(hatch({ matrix: M(3, 0, 0, 3, 5, 5) })));
    expect(paintLook(base)).not.toBe(paintLook(hatch({ color: '#00ff00' })));
    expect(paintLook(base)).not.toBe(paintLook(hatch({ source: { preset: 'dots' } })));
  });

  it('sameHatchSource compara a pronta pelo nome e o símbolo pelo id', () => {
    expect(sameHatchSource({ preset: 'grid' }, { preset: 'grid' })).toBe(true);
    expect(sameHatchSource({ preset: 'grid' }, { preset: 'dots' })).toBe(false);
    expect(sameHatchSource({ symbolId: 'a' }, { symbolId: 'a' })).toBe(true);
    expect(sameHatchSource({ symbolId: 'a' }, { symbolId: 'b' })).toBe(false);
    expect(sameHatchSource({ symbolId: 'a' }, { preset: 'grid' })).toBe(false);
    expect(sameHatchFill(undefined, undefined)).toBe(true);
    expect(sameHatchFill(hatchOf(rect(hatch())), undefined)).toBe(false);
  });
});

describe('fusão de regiões com hachura', () => {
  it('duas regiões com a mesma hachura e a mesma matriz se fundem', () => {
    const merged = mergeShapes(rect(hatch(), 0, 0), rect(hatch(), 10, 0));
    // O lado comum some: sobra o contorno do retângulo 20 × 10.
    expect(merged.edges.every((e) => (e.left === null) !== (e.right === null))).toBe(true);
    const xs = merged.edges.flatMap((e) => [e.seg.a[0], e.seg.b[0]]);
    expect(Math.max(...xs)).toBe(20);
    expect(merged.edges.some((e) => e.seg.a[0] === 10 && e.seg.b[0] === 10)).toBe(false);
  });

  it('matrizes diferentes não se fundem', () => {
    const merged = mergeShapes(rect(hatch(), 0, 0), rect(hatch({ matrix: M(1, 0, 0, 1, 4, 0) }), 10, 0));
    expect(merged.edges.some((e) => e.seg.a[0] === 10 && e.seg.b[0] === 10)).toBe(true);
  });

  it('a hachura ao lado do sólido da mesma amostra não se funde', () => {
    const merged = mergeShapes(rect(hatch(), 0, 0), rect({ color: HATCH_FILL_SAMPLE }, 10, 0));
    expect(merged.edges.some((e) => e.seg.a[0] === 10 && e.seg.b[0] === 10)).toBe(true);
  });
});

describe('a matriz da hachura acompanha a forma', () => {
  it('mover, escalar e girar a forma leva a matriz da hachura', () => {
    const shape = rect(hatch({ matrix: M(2, 0, 0, 2, 1, 1) }));
    expect(hatchOf(translateShape(shape, 10, 20)).matrix).toEqual(M(2, 0, 0, 2, 11, 21));
    expect(hatchOf(transformShape(shape, M(3, 0, 0, 3, 0, 0))).matrix).toEqual(M(6, 0, 0, 6, 3, 3));
    const turned = hatchOf(transformShape(shape, M(0, 1, -1, 0, 0, 0))).matrix;
    expect(turned).toEqual(M(0, 2, -2, 0, -1, 1));
    const moved = translateShape(shape, 10, 20);
    expect(new Set(moved.edges.map((e) => e.right)).size).toBe(1);
    // Fonte e cor ficam.
    expect(hatchOf(moved)).toMatchObject({ source: { preset: 'diagonal' }, color: '#ff0000' });
  });

  it('a forma sem hachura é a mesma', () => {
    const solid = rect({ color: '#ff0000' });
    expect(translateShape(solid, 0, 0).edges[0]!.right).toBe(solid.edges[0]!.right);
  });
});

describe('símbolos citados pela hachura', () => {
  it('mapFillIds troca o símbolo da hachura e o bitmap pelo mesmo mapa', () => {
    const shape = rect(hatch({ source: { symbolId: 'sym-1' }, color: undefined }));
    const moved = mapFillIds(shape, new Map([['sym-1', 'sym-9']]));
    expect(hatchOf(moved).source).toEqual({ symbolId: 'sym-9' });
    expect(mapFillIds(shape, new Map([['outro', 'x']]))).toBe(shape);
    expect(mapFillIds(shape, new Map([['sym-1', 'sym-1']]))).toBe(shape);
    const bmp = rect(bitmapFill({ mediaId: 'media-1', matrix: IDENTITY }));
    expect(mapFillIds(bmp, new Map([['media-1', 'media-9']])).edges[0]!.right!.bitmap!.mediaId).toBe('media-9');
    expect(mapBitmapFillIds).toBe(mapFillIds);
    // A pronta não tem id: fica.
    const preset = rect(hatch());
    expect(mapFillIds(preset, new Map([['diagonal', 'x']]))).toBe(preset);
  });

  it('hatchFillIds lista os símbolos citados sem repetir e ignora as prontas', () => {
    const a = rect(hatch({ source: { symbolId: 'sym-1' }, color: undefined }));
    const b = rect(hatch({ source: { symbolId: 'sym-2' }, color: undefined }), 20, 0);
    const c = rect(hatch());
    const all: Shape = { edges: [...a.edges, ...b.edges, ...c.edges, ...a.edges] };
    expect(hatchFillIds(all).sort()).toEqual(['sym-1', 'sym-2']);
    expect(hatchFillIds(c)).toEqual([]);
  });

  it('withBitmapRecolor vale também para a hachura', () => {
    const shape = rect(hatch());
    expect(hatchOf(withBitmapRecolor(shape, { faded: true })).recolor).toEqual({ faded: true });
  });
});
