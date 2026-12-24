// Swap colors e Black and white com seleção: a barra e a seleção, numa linha.
import { describe, expect, it } from 'vitest';
import { applyBarCommand } from './barRepaint';
import { createDocument, type Doc } from './document';
import { DEFAULT_TOOLBAR, type ToolbarPaint } from './repaint';
import { selectAll, type PlacedSelection } from './selection';
import { BITMAP_FILL_SAMPLE, rectangleShape, type Shape, type Stroke } from './shape';

const TILE: Stroke = { color: BITMAP_FILL_SAMPLE, thickness: 8, bitmap: { mediaId: 'media-1', matrix: { a: 1, b: 0, c: 0, d: 1, tx: 10, ty: 20 } } };
const scene = (stroke: Stroke | null, fill = true): { doc: Doc; sel: PlacedSelection; shape: Shape } => {
  const shape = rectangleShape({ left: 0, top: 0, right: 100, bottom: 50 }, fill ? { color: '#00ff00' } : null, stroke);
  const d = createDocument('t');
  const layer = d.timelines[0]!.layers[0]!;
  const doc = { ...d, timelines: [{ ...d.timelines[0]!, layers: [{ ...layer, keyframes: [{ ...layer.keyframes[0]!, shape }] }] }] };
  return { doc, sel: { layer: 0, frame: 0, lifted: selectAll(shape), groups: [] }, shape };
};
const painted = (r: ReturnType<typeof applyBarCommand>) => {
  const s = r.edit!.selection as PlacedSelection;
  return (s as { lifted: { original: Shape } }).lifted.original;
};
const BAR: ToolbarPaint = { ...DEFAULT_TOOLBAR, fillColor: '#808000', strokeBitmap: { mediaId: 'media-2', width: 48, height: 96 } };

describe('Swap colors e Black and white com seleção', () => {
  it('trocar pinta a seleção com a barra trocada numa linha; o traço que já tinha bitmap mantém a matriz', () => {
    const { doc, sel } = scene(TILE);
    const r = applyBarCommand('swap', BAR, doc, sel);
    expect(r.action).toBe('paint.swap');
    const shape = painted(r);
    expect(shape.edges[0]!.stroke!.color).toBe('#808000');
    const fill = shape.edges.flatMap((e) => [e.left, e.right]).find((f) => f)!;
    expect(fill.bitmap?.mediaId).toBe('media-2');
    const back = applyBarCommand('swap', { ...BAR, fillColor: '#111111', fillBitmap: BAR.strokeBitmap }, doc, sel);
    expect(painted(back).edges[0]!.stroke!.bitmap).toEqual({ mediaId: 'media-2', matrix: TILE.bitmap!.matrix });
  });

  it('sem seleção só a barra troca', () => {
    const r = applyBarCommand('swap', BAR, createDocument('t'), null);
    expect(r.edit).toBeNull();
    expect(r.toolbar.fillBitmap?.mediaId).toBe('media-2');
  });

  it('Black and white só muda o que a seleção tem', () => {
    const { doc, sel } = scene(TILE, false);
    const shape = painted(applyBarCommand('blackWhite', BAR, doc, sel));
    expect(shape.edges[0]!.stroke!.color).toBe('#000000');
    expect(shape.edges.every((e) => !e.left && !e.right)).toBe(true);
  });

  it('No color por último apaga o atributo e solta a seleção; nas duas caixas nada muda', () => {
    const { doc, sel } = scene(TILE);
    const r = applyBarCommand('swap', { ...BAR, noFill: true }, doc, sel);
    expect(r.edit!.selection).toBeNull();
    const shape = r.edit!.doc.timelines[0]!.layers[0]!.keyframes[0]!.shape;
    expect(shape.edges.every((e) => !e.stroke)).toBe(true);
    expect(applyBarCommand('swap', { ...BAR, noFill: true, noStroke: true }, doc, sel).edit).toBeNull();
  });
});
