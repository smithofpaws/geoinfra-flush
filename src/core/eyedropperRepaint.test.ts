// O clique do Eyedropper com uma seleção no palco: que mudanças grava, em que ordem, e o que fica de cada uma.
import { describe, expect, it } from 'vitest';
import { translation } from './affine';
import { NO_BITMAPS, type BitmapSizes } from './bitmapFill';
import { createDocument, frameContentAt, setFrameContent, type Doc, type FrameContent, type FrameElement } from './document';
import { pickedChanges, repaintWithPicked, type PickContext } from './eyedropperRepaint';
import { gradientLook, DEFAULT_GRADIENT } from './gradient';
import { stepRecord } from './historyPanel';
import { commitStageSelection, selectAllOnLayers } from './multiLayer';
import type { PickedStyle } from './paint';
import { DEFAULT_TOOLBAR, toolbarStroke } from './repaint';
import { fillAt, mergeShapes, rectangleShape, type Shape, type Stroke } from './shape';
import { fakeEnvironment, sampleField, sampleRun, textElement } from './text/fixtures';
import { TextSim } from './text/textScenario';
import { TEXT_TOOL_FACTORY } from './text/textTool';

const GRAY = { color: '#cccccc' };
const BLACK: Stroke = { color: '#000000', thickness: 1 };
const DASHED: Stroke = { color: '#0000ff', thickness: 4, pattern: { kind: 'dashed', dash: 10, gap: 4 } };
const rects = (stroke: Stroke | null = BLACK): Shape =>
  mergeShapes(rectangleShape({ left: 0, top: 0, right: 40, bottom: 60 }, GRAY, stroke), rectangleShape({ left: 100, top: 0, right: 170, bottom: 30 }, GRAY, stroke));
const docWith = (shape: Shape, elements: readonly FrameElement[] = []): Doc => setFrameContent(createDocument(), 0, 0, { shape, elements });
const all = (doc: Doc) => selectAllOnLayers(doc, 0).selection!;
const BITMAPS: BitmapSizes = (id) => (id === 'media-1' ? { width: 20, height: 10 } : undefined);
const ctx = (over: Partial<PickContext> = {}): PickContext => ({ bar: DEFAULT_TOOLBAR, hatchOn: true, bitmaps: BITMAPS, ...over });
const committed = (_doc: Doc, steps: ReturnType<typeof repaintWithPicked>): FrameContent => {
  const last = steps[steps.length - 1]!;
  return frameContentAt(commitStageSelection(last.doc, last.selection), 0, 0)!;
};
const names = (steps: ReturnType<typeof repaintWithPicked>) => steps.map((s) => s.action);

describe('repaintWithPicked', () => {
  it('bitmap pego repinta cada região na própria caixa e mantém a seleção', () => {
    const doc = docWith(rects());
    const picked: PickedStyle = { kind: 'fill', fill: { color: '#ff0000', bitmap: { mediaId: 'media-1', matrix: { a: 0.8, b: 0.4, c: -0.4, d: 0.8, tx: 3, ty: 4 } } } };
    const steps = repaintWithPicked(doc, all(doc), picked, false, ctx());
    expect(names(steps)).toEqual(['paint.fillBitmap']);
    expect(steps[0]!.selection.lifted.parts.fills.size).toBeGreaterThan(0);
    const shape = committed(doc, steps).shape;
    expect(fillAt(shape, [20, 30])!.bitmap!.matrix).toEqual({ a: 1, b: 0, c: 0, d: 1, tx: 10, ty: 25 });
    expect(fillAt(shape, [135, 15])!.bitmap!.matrix).toEqual({ a: 1, b: 0, c: 0, d: 1, tx: 125, ty: 10 });
    // A mesma origem de novo: as regiões já têm o bitmap e nada é gravado.
    expect(repaintWithPicked(steps[0]!.doc, steps[0]!.selection, picked, false, ctx())).toEqual([]);
    // Item que não existe mais: a cor do original.
    const gone = repaintWithPicked(doc, all(doc), picked, false, ctx({ bitmaps: NO_BITMAPS }));
    expect(names(gone)).toEqual(['paint.fillColor']);
    expect(fillAt(committed(doc, gone).shape, [20, 30])).toEqual({ color: '#ff0000' });
  });

  it('a cor pega leva o alfa às regiões selecionadas', () => {
    const doc = docWith(rects());
    for (const picked of [{ kind: 'fill', fill: { color: '#3366cc80' } }, { kind: 'pixel', color: '#3366cc80' }] as PickedStyle[]) {
      const steps = repaintWithPicked(doc, all(doc), picked, false, ctx());
      expect(names(steps)).toEqual(['paint.fillColor']);
      expect(fillAt(committed(doc, steps).shape, [20, 30])).toEqual({ color: '#3366cc80' });
      expect(repaintWithPicked(steps[0]!.doc, steps[0]!.selection, picked, false, ctx())).toEqual([]);
    }
  });

  it('traço pego com a barra em outro estilo dá duas linhas; no mesmo estilo, só a cor', () => {
    const doc = docWith(rects());
    const picked: PickedStyle = { kind: 'stroke', stroke: DASHED };
    const two = repaintWithPicked(doc, all(doc), picked, false, ctx());
    expect(names(two)).toEqual(['paint.strokeColor', 'paint.strokeDialog']);
    const strokes = (s: Doc, sel: (typeof two)[number]['selection']) => frameContentAt(commitStageSelection(s, sel), 0, 0)!.shape.edges.flatMap((e) => (e.stroke ? [e.stroke] : []));
    // Depois da primeira linha só a cor mudou.
    expect(strokes(two[0]!.doc, two[0]!.selection)[0]).toMatchObject({ color: '#0000ff', thickness: 1 });
    expect(strokes(two[1]!.doc, two[1]!.selection)[0]).toEqual(DASHED);
    expect(fillAt(committed(doc, two).shape, [20, 30])).toEqual(GRAY);
    const bar = { ...DEFAULT_TOOLBAR, stroke: { ...DEFAULT_TOOLBAR.stroke, thickness: 4, style: 'dashed' as const, dash: { dash: 10, gap: 4 } } };
    expect(toolbarStroke(bar).pattern).toEqual(DASHED.pattern);
    expect(names(repaintWithPicked(doc, all(doc), picked, false, ctx({ bar })))).toEqual(['paint.strokeColor']);
    // O próprio traço: a linha é gravada mesmo sem mudar nada.
    const own = repaintWithPicked(doc, all(doc), { kind: 'stroke', stroke: BLACK }, false, ctx());
    expect(names(own)).toEqual(['paint.strokeColor']);
    // Sem traço selecionado, nada.
    const bare = docWith(rects(null));
    expect(repaintWithPicked(bare, all(bare), picked, false, ctx())).toEqual([]);
  });

  it('traço em gradiente pego com outro estilo termina com a matriz identidade', () => {
    const doc = docWith(rects());
    const gradient = { ...DEFAULT_GRADIENT, matrix: translation(5, 5) };
    const steps = repaintWithPicked(doc, all(doc), { kind: 'stroke', stroke: { ...BLACK, thickness: 6, gradient } }, false, ctx());
    expect(steps.map((s) => stepRecord(s.action).name)).toEqual(['Stroke Color', 'Edit Stroke']);
    const stroke = committed(doc, steps).shape.edges.find((e) => e.stroke)!.stroke!;
    expect(stroke.gradient).toEqual(gradientLook(gradient));
    expect(stroke.thickness).toBe(6);
  });

  it('com o Shift a cor vai aos preenchimentos e depois aos traços', () => {
    const doc = docWith(rects());
    const steps = repaintWithPicked(doc, all(doc), { kind: 'stroke', stroke: DASHED }, true, ctx());
    expect(names(steps)).toEqual(['paint.fillColor', 'paint.strokeColor']);
    const shape = committed(doc, steps).shape;
    expect(fillAt(shape, [20, 30])).toEqual({ color: '#0000ff' });
    expect(shape.edges.find((e) => e.stroke)!.stroke).toEqual({ ...BLACK, color: '#0000ff' });
  });

  it('seleção misturada: o texto numa linha própria antes das formas e o grupo intacto', () => {
    const group: FrameElement = { kind: 'group', shape: rectangleShape({ left: 200, top: 0, right: 240, bottom: 40 }, GRAY, null), elements: [] };
    const text = textElement(sampleField({ runs: [sampleRun({ characters: 'ab', fillColor: '#000000' })] }), { matrix: translation(10, 100) });
    const doc = docWith(rects(), [group, text]);
    const sel = all(doc);
    const steps = repaintWithPicked(doc, sel, { kind: 'fill', fill: { color: '#ff0000' } }, false, ctx());
    expect(names(steps)).toEqual(['paint.fillColor', 'paint.fillColor']);
    // A primeira linha é só a do texto.
    expect(frameContentAt(steps[0]!.doc, 0, 0)!.elements[1]!.text!.runs[0]!.fillColor).toBe('#ff0000');
    expect(steps[0]!.selection).toEqual(sel);
    const content = committed(doc, steps);
    expect(content.elements[0]).toBe(group);
    expect(fillAt(content.shape, [20, 30])).toEqual({ color: '#ff0000' });
    // Gradiente não mexe no texto e não grava linha por ele.
    const grad = repaintWithPicked(doc, sel, { kind: 'fill', fill: { color: '#ffffff', gradient: DEFAULT_GRADIENT } }, false, ctx());
    expect(names(grad)).toEqual(['paint.fillGradient']);
  });

  it('o gradiente leva a cor sólida lembrada da origem (sem ela, a da barra) e não muda o documento de entrada', () => {
    const kept = pickedChanges({ kind: 'fill', fill: { color: '#ffffff', gradient: DEFAULT_GRADIENT, solid: '#3366cc' } }, false, ctx());
    expect(kept[0]!.change).toMatchObject({ solid: '#3366cc' });
    const changes = pickedChanges({ kind: 'fill', fill: { color: '#ffffff', gradient: { ...DEFAULT_GRADIENT, matrix: translation(9, 9) } } }, false, ctx());
    expect(changes).toHaveLength(1);
    expect(changes[0]!.change).toEqual({ kind: 'fillGradient', gradient: gradientLook(DEFAULT_GRADIENT), fit: 'others', gesture: 'sample', solid: DEFAULT_TOOLBAR.fillColor });
    const doc = docWith(rects());
    const before = JSON.stringify(doc);
    repaintWithPicked(doc, all(doc), { kind: 'fill', fill: { color: '#ff0000' } }, false, ctx());
    expect(JSON.stringify(doc)).toBe(before);
  });

  it('o primeiro clique da Text solta a seleção mantida sem perder a repintura', () => {
    const doc = docWith(rects());
    const last = repaintWithPicked(doc, all(doc), { kind: 'fill', fill: { color: '#ff0000' } }, false, ctx()).at(-1)!;
    const sim = new TextSim(fakeEnvironment(), TEXT_TOOL_FACTORY, '#000000', last.doc);
    sim.state = { ...sim.state, selection: last.selection };
    expect(sim.textPress([300, 300])).toBe('deselect');
    expect(sim.state.selection).toBeNull();
    expect(fillAt(frameContentAt(sim.state.doc, 0, 0)!.shape, [20, 30])).toEqual({ color: '#ff0000' });
  });
});

describe('repaintWithPicked: traço com bitmap', () => {
  it('traço com bitmap repinta a seleção com o bitmap, nunca com a amostra transparente', () => {
    const doc = docWith(rects());
    const stroke: Stroke = { color: '#00000000', thickness: 1, bitmap: { mediaId: 'media-1', matrix: translation(3, 4) } };
    const steps = repaintWithPicked(doc, all(doc), { kind: 'stroke', stroke } as PickedStyle, false, ctx());
    expect(names(steps)).toContain('paint.strokeBitmap');
    expect(committed(doc, steps).shape.edges.filter((e) => e.stroke).every((e) => e.stroke!.bitmap?.mediaId === 'media-1')).toBe(true);
    const gone = repaintWithPicked(doc, all(doc), { kind: 'stroke', stroke } as PickedStyle, false, ctx({ bitmaps: NO_BITMAPS }));
    expect(committed(doc, gone).shape.edges.filter((e) => e.stroke).every((e) => e.stroke!.color === '#ff0000' && !e.stroke!.bitmap)).toBe(true);
  });
});
