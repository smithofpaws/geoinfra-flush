// O traço com tinta de bitmap: a identidade, o que mover e cortar fazem com a matriz, e os arquivos. A regra de onde o bitmap cai e o que o
// original grava têm teste próprio contra as medidas.
import { describe, expect, it } from 'vitest';
import { IDENTITY, type Matrix } from './affine';
import { checkDocument } from './checkDocument';
import { recolorContent } from './colorEffect';
import { createDocument, setFrameContent, type Doc } from './document';
import { exportSource } from './exportImage';
import { findHits } from './findReplace';
import { lerpStroke } from './shapeTween';
import { exportSvg } from './svgExport';
import { shapeFromDrag } from './drawingTools';
import { inkBottle } from './paint';
import { penSegmentOver } from './pen';
import { repaintShape } from './repaint';
import { lineSeg } from './geometry';
import { solidifyMissingFills } from './library';
import { parseDocument, serializeDocument, NFL_VERSION } from './nfl';
import {
  BITMAP_FILL_SAMPLE,
  bitmapFillIds,
  emptyShape,
  lineShape,
  rectangleShape,
  mapFillIds,
  sameStroke,
  strokePaintOf,
  translateShape,
  withBitmapRecolor,
  withStrokePaint,
  type BitmapFill,
  type Shape,
  type Stroke,
} from './shape';

const M = (a: number, b: number, c: number, d: number, tx: number, ty: number): Matrix => ({ a, b, c, d, tx, ty });
const stroke = (over: Partial<BitmapFill> = {}): Stroke => ({ color: BITMAP_FILL_SAMPLE, bitmap: { mediaId: 'media-1', matrix: IDENTITY, ...over }, thickness: 8 });
const line = (s: Stroke): Shape => ({ edges: [{ seg: lineSeg([0, 0], [10, 0]), left: null, right: null, stroke: s }] });
const BLUE: Stroke = { color: '#0000ff', thickness: 8 };

describe('o traço com bitmap no modelo', () => {
  it('a identidade leva o item, a matriz e a repetição', () => {
    expect(sameStroke(stroke(), stroke())).toBe(true);
    expect(sameStroke(stroke(), stroke({ mediaId: 'media-2' }))).toBe(false);
    expect(sameStroke(stroke(), stroke({ matrix: M(1, 0, 0, 1, 1, 0) }))).toBe(false);
    expect(sameStroke(stroke(), stroke({ clipped: true }))).toBe(false);
    expect(sameStroke(stroke(), { color: BITMAP_FILL_SAMPLE, thickness: 8 })).toBe(false);
  });

  it('a pintura vai e volta por strokePaintOf e withStrokePaint, sem sobrar a chave antiga', () => {
    expect(strokePaintOf(stroke()).bitmap?.mediaId).toBe('media-1');
    expect(withStrokePaint(BLUE, strokePaintOf(stroke()))).toEqual(stroke());
    const back = withStrokePaint(stroke(), { color: '#0000ff' });
    expect(back).toEqual(BLUE);
    expect('bitmap' in back).toBe(false);
  });

  it('mover leva a matriz, um objeto por traço; recolor, ids e usos veem o traço', () => {
    const s = stroke();
    const shape: Shape = { edges: [...line(s).edges, ...line(s).edges] };
    const moved = translateShape(shape, 5, 7);
    expect(moved.edges[0]!.stroke!.bitmap!.matrix).toEqual(M(1, 0, 0, 1, 5, 7));
    expect(moved.edges[0]!.stroke).toBe(moved.edges[1]!.stroke);
    expect(moved.edges[0]!.stroke!.thickness).toBe(8);
    expect(bitmapFillIds(shape)).toEqual(['media-1']);
    expect(mapFillIds(shape, new Map([['media-1', 'media-9']])).edges[0]!.stroke!.bitmap!.mediaId).toBe('media-9');
    expect(withBitmapRecolor(shape, { faded: true }).edges[0]!.stroke!.bitmap!.recolor).toEqual({ faded: true });
    expect(mapFillIds(shape, new Map([['outro', 'x']]))).toBe(shape);
  });

  it('o Color Effect vai no recolor e a amostra não muda', () => {
    const content = recolorContent({ shape: line(stroke()), elements: [] }, { mult: [128, 128, 128, 256], add: [0, 0, 0, 0] });
    const got = content.shape.edges[0]!.stroke!;
    expect(got.color).toBe(BITMAP_FILL_SAMPLE);
    expect(got.bitmap!.recolor?.transform).toBeDefined();
  });
});

const docWith = (shape: Shape): Doc => {
  const d = createDocument('t');
  const layer = d.timelines[0]!.layers[0]!;
  const keyframes = [{ ...layer.keyframes[0]!, shape }];
  return { ...d, timelines: [{ ...d.timelines[0]!, layers: [{ ...layer, keyframes }] }] };
};
const reopen = (text: string) => parseDocument(text, 't');
const shapeOfDoc = (d: Doc): Shape => d.timelines[0]!.layers[0]!.keyframes[0]!.shape;

describe('o traço com bitmap no .nfl', () => {
  it('o .nfl guarda e devolve o traço com bitmap, sem o recolor', () => {
    const painted = line({ ...stroke({ matrix: M(2, 0, 0, 2, 3, 4), clipped: true }) });
    const text = serializeDocument(docWith(withBitmapRecolor(painted, { faded: true })));
    expect(text).not.toContain('faded');
    const got = reopen(text);
    expect(got.ok).toBe(true);
    if (got.ok) expect(shapeOfDoc(got.doc).edges[0]!.stroke).toEqual(painted.edges[0]!.stroke);
  });

  it('o documento com traço de bitmap é da versão 7 e os outros não mudam', () => {
    expect(NFL_VERSION).toBe(7);
    expect(JSON.parse(serializeDocument(docWith(line(stroke())))).version).toBe(7);
    expect(JSON.parse(serializeDocument(docWith(line(BLUE)))).version).toBe(1);
  });

  it('o bitmap do traço precisa nomear um item', () => {
    expect(checkDocument(docWith(line(stroke())), 5)).toEqual([]);
    expect(checkDocument(docWith(line(stroke({ mediaId: '' }))), 5).map((p) => p.rule)).toContain('bitmapFill');
    const text = serializeDocument(docWith(line(stroke()))).replace('"mediaId": "media-1"', '"mediaId": ""');
    expect(reopen(text).ok).toBe(false);
  });
});

describe('apagar o item do traço', () => {
  it('apagar o bitmap deixa o traço vermelho, com a espessura e o estilo', () => {
    const s: Stroke = { ...stroke(), cap: 'none', pattern: { kind: 'dotted', space: 3 } };
    const out = shapeOfDoc(solidifyMissingFills(docWith(line(s)), new Set(['media-1']))).edges[0]!.stroke;
    expect(out).toEqual({ color: '#ff0000', thickness: 8, cap: 'none', pattern: { kind: 'dotted', space: 3 } });
  });
});

describe('onde a tinta do traço cai', () => {
  const TILE: Stroke = { color: BITMAP_FILL_SAMPLE, thickness: 8, bitmap: { mediaId: 'media-1', matrix: M(1, 0, 0, 1, -60, -40) } };
  const txOf = (s: Shape) => [s.edges[0]!.stroke!.bitmap!.matrix.tx, s.edges[0]!.stroke!.bitmap!.matrix.ty];
  const box = (l: number, t: number, r: number, b: number) => rectangleShape({ left: l, top: t, right: r, bottom: b }, null, BLUE).edges;

  it('o bitmap de cada segmento fica no centro do que já havia: vazio, dois separados, dois que se tocam, um dentro do outro', () => {
    const segment = lineShape([0, 0], [10, 10], TILE);
    expect(txOf(penSegmentOver(segment, emptyShape()))).toEqual([-60, -40]);
    expect(txOf(penSegmentOver(segment, { edges: [...box(100, 100, 200, 200), ...box(400, 400, 500, 500)] }))).toEqual([90, 110]);
    expect(txOf(penSegmentOver(segment, { edges: [...box(100, 100, 200, 200), ...box(200, 200, 300, 300)] }))).toEqual([140, 160]);
    expect(txOf(penSegmentOver(segment, { edges: [...box(140, 140, 160, 160), ...box(100, 100, 300, 300)] }))).toEqual([140, 160]);
  });

  it('sem traço de bitmap o segmento é o mesmo objeto', () => {
    const segment = lineShape([0, 0], [10, 10], BLUE);
    expect(penSegmentOver(segment, emptyShape())).toBe(segment);
  });

  it('o bitmap do traço fica no centro do desenho novo, sem a espessura', () => {
    const shape = shapeFromDrag('rectangle', [100, 100], [200, 160], false, { fill: null, stroke: TILE });
    expect(txOf(shape!)).toEqual([90, 90]);
  });

  it('o Ink Bottle centra o bitmap na forma inteira', () => {
    const shape: Shape = { edges: [...box(0, 0, 100, 100), ...box(300, 0, 400, 100)] };
    const out = inkBottle(shape, [0, 50], TILE, 2)!;
    expect(txOf(out)).toEqual([140, 10]);
  });

  it('um passo de Desfazer devolve o traço anterior', () => {
    const before = lineShape([0, 0], [10, 10], BLUE);
    const snapshot = JSON.stringify(before);
    const after = repaintShape(before, { kind: 'strokeBitmap', bitmap: { mediaId: 'media-1', width: 120, height: 80 } });
    expect(after).not.toBe(before);
    expect(JSON.stringify(before)).toBe(snapshot);
  });

  it('SVG e Shape Tween tratam o traço com bitmap como o preenchimento', () => {
    const tiled = lineShape([0, 0], [100, 0], TILE);
    const doc = setFrameContent(createDocument('t'), 0, 0, { shape: tiled, elements: [] });
    expect(exportSvg(exportSource(doc, null, 0))).toContain('stroke-opacity="0"');
    expect(lerpStroke(TILE, TILE, 0.5)).toEqual({ color: BITMAP_FILL_SAMPLE, thickness: 8 });
  });

  it('Find and Replace por cor não casa', () => {
    const doc = setFrameContent(createDocument('t'), 0, 0, { shape: lineShape([0, 0], [100, 0], TILE), elements: [] });
    const query = { kind: 'color', color: BITMAP_FILL_SAMPLE, strokes: true, fills: true, texts: true, liveEdit: false } as const;
    expect(findHits(doc, query as never, 'document', 0)).toEqual([]);
  });

  it('o ladrilho do traço é o do preenchimento de mesma matriz', () => {
    const bitmap = TILE.bitmap!;
    expect(strokePaintOf(TILE).bitmap).toBe(bitmap);
  });
});
