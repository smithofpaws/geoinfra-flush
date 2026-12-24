// Gradientes na seleção e na barra: o repintar ajusta a matriz de cada região e do traço, a barra guarda a
// aparência e o Eyedropper leva o gradiente pego. Os nomes dos testes seguem o (repaint.test.ts, em arquivo à parte).

import { describe, expect, it } from 'vitest';
import { IDENTITY } from './affine';
import type { FrameContent } from './document';
import { paintSummary } from './drawingObject';
import { DEFAULT_GRADIENT, linearAxis, withMatrix, type Gradient } from './gradient';
import { repaintFrameSelection, repaintLifted, repaintShape, DEFAULT_TOOLBAR, toolbarAfter, toolbarAfterEyedropper, toolbarStyle, type PaintChange } from './repaint';
import { lift, partsAt, selectAll } from './selection';
import { gradientFill, lineShape, mergeShapes, ovalShape, rectangleShape, shapeFaces, withStrokePaint, type Shape, type Stroke } from './shape';

const GRAY = { color: '#7b7b7b' };
const BLUE = { color: '#3366cc' };
const YELLOW = { color: '#ffcc00' };
const RED = { color: '#ff0000' };
const BLACK: Stroke = { color: '#000000', thickness: 1 };

const scene = (): Shape =>
  [
    rectangleShape({ left: 100, top: 100, right: 300, bottom: 250 }, GRAY, BLACK),
    ovalShape({ left: 220, top: 170, right: 380, bottom: 300 }, BLUE, BLACK),
    rectangleShape({ left: 420, top: 40, right: 520, bottom: 120 }, YELLOW, BLACK),
  ].reduce((acc, s) => mergeShapes(acc, s), { edges: [] } as Shape);

const strokesAt = (s: Shape, p: [number, number]) => lift(s, partsAt(s, p, 2, true)!);
const strokeOf = (s: Shape) => s.edges.flatMap((e) => (e.stroke ? [e.stroke] : []));
const sides = (s: Shape) => s.edges.flatMap((e) => [e.left, e.right]).filter((f): f is NonNullable<typeof f> => !!f);
const content = (shape: Shape): FrameContent => ({ shape, elements: [] });

const g = (kind: 'linear' | 'radial' = 'linear'): Gradient => ({ ...DEFAULT_GRADIENT, kind });
const change = (gradient: Gradient, fit: 'refit' | 'keep' = 'refit'): PaintChange => ({ kind: 'fillGradient', gradient, fit, gesture: 'sample' });
const strokeChange = (gradient: Gradient, fit: 'refit' | 'keep' = 'refit'): PaintChange => ({ kind: 'strokeGradient', gradient, fit, gesture: 'sample' });

describe('gradientes na seleção e na barra', () => {
  it('mesmo gradiente e mesma matriz juntam; matrizes diferentes não; sólido e gradiente da mesma cor de amostra não', () => {
    const grad = gradientFill(g());
    const a = rectangleShape({ left: 0, top: 0, right: 50, bottom: 50 }, grad, null);
    const b = rectangleShape({ left: 50, top: 0, right: 100, bottom: 50 }, grad, null);
    expect(mergeShapes(a, b).edges).toHaveLength(4);
    const other = rectangleShape({ left: 50, top: 0, right: 100, bottom: 50 }, gradientFill(withMatrix(g(), { ...IDENTITY, tx: 25 })), null);
    expect(mergeShapes(a, other).edges.length).toBeGreaterThan(4);
    // Um sólido da cor do 1º ponteiro encostado no gradiente continua com a aresta e com duas faces.
    const solid = rectangleShape({ left: 50, top: 0, right: 100, bottom: 50 }, { color: '#000000' }, null);
    const merged = mergeShapes(a, solid);
    expect(merged.edges.length).toBeGreaterThan(4);
    expect(shapeFaces(merged)).toHaveLength(2);
  });

  it('repintar ajusta cada região à sua caixa; mudar ponteiros mantém a matriz; Linear → Radial reajusta; cor sólida tira o gradiente', () => {
    const s = scene();
    const r = repaintShape(s, change(g()));
    const fills = sides(r);
    expect(new Set(fills.map((f) => f.gradient!.matrix.tx)).size).toBeGreaterThan(1);
    const stops: Gradient = { ...g(), stops: [{ color: '#ff0000', position: 0 }, { color: '#0000ff', position: 255 }] };
    const kept = repaintShape(r, change(stops, 'keep'));
    sides(kept).forEach((f, i) => expect(f.gradient!.matrix).toEqual(fills[i]!.gradient!.matrix));
    expect(sides(kept)[0]!.gradient!.stops[0]!.color).toBe('#ff0000');
    const radial = repaintShape(r, change(g('radial')));
    expect(sides(radial).every((f) => f.gradient!.kind === 'radial')).toBe(true);
    const solid = repaintShape(r, { kind: 'fillColor', color: '#00ff00' });
    expect(sides(solid).every((f) => f.color === '#00ff00' && !f.gradient)).toBe(true);
    // O mesmo gradiente com a mesma matriz: nada muda.
    expect(repaintShape(r, change(g(), 'keep'))).toBe(r);
    // O traço não mudou.
    expect(strokeOf(r)).toEqual(strokeOf(s));
  });

  it('repintar o traço ajusta à forma inteira (com a espessura); com keep o traço mantém a matriz', () => {
    const s = scene();
    const r = repaintShape(s, strokeChange(g()));
    expect(new Set(strokeOf(r).map((t) => t.gradient)).size).toBe(1);
    const grad = strokeOf(r)[0]!.gradient!;
    const axis = linearAxis(grad)!;
    // A forma inteira vai de 100 a 520 em x, com meio pixel de traço de cada lado.
    expect(axis.p0[0]).toBeCloseTo(99.5, 1);
    expect(axis.p1[0]).toBeCloseTo(520.5, 1);
    const kept = repaintShape(r, strokeChange({ ...g(), overflow: 'repeat' }, 'keep'));
    expect(strokeOf(kept)[0]!.gradient!.matrix).toEqual(grad.matrix);
    expect(strokeOf(kept)[0]!.gradient!.overflow).toBe('repeat');
    // Só um traço selecionado: a mesma matriz da forma inteira, no que foi repintado.
    const lifted = repaintLifted(strokesAt(s, [200, 100]), strokeChange(g()))!;
    const painted = strokeOf(lifted.original).filter((t) => t.gradient);
    expect(painted.length).toBeGreaterThan(0);
    expect(painted.every((t) => JSON.stringify(t.gradient!.matrix) === JSON.stringify(grad.matrix))).toBe(true);
  });

  it('toolbarAfter muda só a barra; repaintFrameSelection com a mesma aparência e a mesma matriz devolve null (sem passo)', () => {
    const t = toolbarAfter(DEFAULT_TOOLBAR, change(g('radial')));
    expect(t.fillGradient).toEqual(g('radial'));
    expect(t.noFill).toBe(false);
    expect(t.fillColor).toBe(DEFAULT_TOOLBAR.fillColor);
    expect(toolbarStyle(t, 'rectangle').fill!.gradient).toEqual(g('radial'));
    const t2 = toolbarAfter(t, strokeChange(g()));
    expect(toolbarStyle(t2, 'line').stroke!.gradient).toEqual(g());
    expect(toolbarStyle(toolbarAfter(t2, { kind: 'noFill' }), 'rectangle').fill).toBeNull();
    const first = repaintFrameSelection(content(scene()), { lifted: selectAll(scene()), groups: [] }, change(g()))!;
    expect(repaintFrameSelection(first.content, first.selection!, change(g(), 'keep'))).toBeNull();
  });

  it('paintSummary "---" com dois gradientes ou gradiente + sólido; mesma aparência com matrizes diferentes não', () => {
    const grad = gradientFill(g());
    const other = gradientFill(g('radial'));
    const a = rectangleShape({ left: 0, top: 0, right: 10, bottom: 10 }, grad, null);
    const b = rectangleShape({ left: 20, top: 0, right: 30, bottom: 10 }, other, null);
    const c = rectangleShape({ left: 40, top: 0, right: 50, bottom: 10 }, RED, null);
    expect(paintSummary([a, b]).fill).toBe('mixed');
    expect(paintSummary([a, c]).fill).toBe('mixed');
    const moved = rectangleShape({ left: 20, top: 0, right: 30, bottom: 10 }, gradientFill(withMatrix(g(), { ...IDENTITY, tx: 20 })), null);
    expect(paintSummary([a, moved]).fill).toBe(grad);
    const sa = lineShape([0, 0], [10, 0], withStrokePaint(BLACK, grad));
    const sb = lineShape([0, 5], [10, 5], withStrokePaint(BLACK, other));
    expect(paintSummary([sa, sb]).stroke!.color).toBe('mixed');
    expect(paintSummary([sa]).stroke!.gradient).toBe(grad.gradient);
  });

  it('Eyedropper leva o gradiente à barra e passa ao Paint Bucket (traço: Ink Bottle) sem mexer no Lock Fill', () => {
    const grad = gradientFill(withMatrix(g(), { ...IDENTITY, tx: 70 }));
    const r = toolbarAfterEyedropper(DEFAULT_TOOLBAR, { kind: 'fill', fill: grad });
    expect(r.tool).toBe('paintBucket');
    // (decisão 10): a barra do preenchimento fica com a aparência (identidade); a matriz da origem vai para o Lock Fill.
    expect(r.toolbar.fillGradient).toEqual(g());
    expect(r.toolbar.lastGradient).toEqual(g());
    expect(r.toolbar.fillColor).toBe(DEFAULT_TOOLBAR.fillColor);
    const ink = toolbarAfterEyedropper(DEFAULT_TOOLBAR, { kind: 'stroke', stroke: withStrokePaint({ ...BLACK, thickness: 4 }, grad) });
    expect(ink.tool).toBe('inkBottle');
    expect(ink.toolbar.strokeGradient).toBe(grad.gradient);
    expect(ink.toolbar.stroke.thickness).toBe(4);
    // Sólido tira o gradiente da barra.
    expect(toolbarAfterEyedropper(r.toolbar, { kind: 'fill', fill: RED }).toolbar.fillGradient).toBeUndefined();
  });
});

describe('fit others', () => {
  it('a região que já tem o gradiente fica com a matriz dela e as outras são ajustadas', () => {
    const own = gradientFill(withMatrix(g(), { a: 0.02, b: 0.01, c: -0.01, d: 0.02, tx: 5, ty: 5 }));
    const shape = mergeShapes(rectangleShape({ left: 0, top: 0, right: 70, bottom: 60 }, own, null), rectangleShape({ left: 100, top: 0, right: 170, bottom: 60 }, GRAY, null));
    const out = repaintShape(shape, { kind: 'fillGradient', gradient: g(), fit: 'others', gesture: 'sample' });
    const fills = sides(out);
    expect(fills.some((f) => f.gradient && f.gradient.matrix.b !== 0)).toBe(true);
    expect(fills.some((f) => f.gradient && f.gradient.matrix.tx === 135 && f.gradient.matrix.b === 0)).toBe(true);
    // Só com o gradiente já posto nada muda.
    const only = rectangleShape({ left: 0, top: 0, right: 70, bottom: 60 }, own, null);
    expect(repaintShape(only, { kind: 'fillGradient', gradient: g(), fit: 'others', gesture: 'sample' })).toBe(only);
    // 'refit' continua ajustando a mesma região.
    expect(repaintShape(only, change(g()))).not.toBe(only);
  });
});
