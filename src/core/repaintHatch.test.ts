// A hachura do Color na seleção e na barra: o repintar troca a fonte e a cor das linhas sem mexer na matriz da região, a barra lembra a última
// hachura, o balde, o Brush e as formas novas a recebem com a identidade, e Swap, Black and white, outro documento e a Library apagada a tiram.

import { describe, expect, it } from 'vitest';
import { IDENTITY, type Matrix } from './affine';
import { DEFAULT_BRUSH_OPTIONS, brushStroke } from './brush';
import { createLayer, type FrameContent, type GroupElement, type SymbolItem } from './document';
import type { Point } from './geometry';
import { gradientFill } from './shape';
import { DEFAULT_GRADIENT } from './gradient';
import { groupsOnly } from './group';
import { FACTORY_LOCK_FILL, bucketClick, lockedMatrix } from './lockFill';
import { paintBucket } from './paint';
import {
  DEFAULT_TOOLBAR,
  repaintFrameSelection,
  repaintLifted,
  repaintShape,
  toolbarAfter,
  toolbarAfterBlackWhite,
  toolbarAfterDocumentSwitch,
  toolbarAfterEyedropper,
  toolbarAfterHatchDelete,
  toolbarAfterSwap,
  toolbarStyle,
  toolbarWithoutHatch,
  type PaintChange,
  type ToolbarPaint,
} from './repaint';
import { lift, partsAt, selectAll } from './selection';
import { emptyShape, fillAt, hatchFill, mergeShapes, rectangleShape, sameFill, type Fill, type HatchFill, type HatchSource, type Shape, type Stroke } from './shape';

const GRAY: Fill = { color: '#cccccc' };
const BLACK: Stroke = { color: '#000000', thickness: 1 };
const M = (a: number, b: number, c: number, d: number, tx: number, ty: number): Matrix => ({ a, b, c, d, tx, ty });
const preset = (name: Extract<HatchSource, { preset: unknown }>['preset'], color?: string): PaintChange => ({ kind: 'fillHatch', source: { preset: name }, ...(color ? { color } : {}) });
const symbolChange = (symbolId: string): PaintChange => ({ kind: 'fillHatch', source: { symbolId } });

// Duas regiões disjuntas numa forma só.
const scene = (stroke: Stroke | null = BLACK, fill: Fill = GRAY): Shape =>
  [
    rectangleShape({ left: 50, top: 40, right: 250, bottom: 160 }, { ...fill }, stroke),
    rectangleShape({ left: 300, top: 180, right: 530, bottom: 390 }, { ...fill }, stroke),
  ].reduce((acc, s) => mergeShapes(acc, s), { edges: [] } as Shape);
const content = (shape: Shape): FrameContent => ({ shape, elements: [] });
const fillsOf = (s: Shape): Fill[] => s.edges.flatMap((e) => [e.left, e.right]).filter((f): f is Fill => !!f);
const hatchesOf = (s: Shape): HatchFill[] => fillsOf(s).flatMap((f) => (f.hatch ? [f.hatch] : []));
const strokesOf = (s: Shape): Stroke[] => s.edges.flatMap((e) => (e.stroke ? [e.stroke] : []));
const bar = (over: Partial<ToolbarPaint> = {}): ToolbarPaint => ({ ...DEFAULT_TOOLBAR, ...over });
const symbol = (id: string, hatch = true): SymbolItem => ({ id, name: id, symbolType: 'graphic', ...(hatch ? { hatch: true as const } : {}), timeline: { name: id, layers: [createLayer(1)] } });

describe('Fill Hatch na seleção', () => {
  it('Fill Hatch troca cada preenchimento selecionado e não toca o traço nem o texto', () => {
    const s = scene();
    const before = JSON.stringify(s);
    const edit = repaintFrameSelection(content(s), { lifted: selectAll(s), groups: [] }, preset('grid', '#336699'))!;
    expect(edit).not.toBeNull();
    const painted = edit.selection!.lifted.original;
    const hatches = hatchesOf(painted);
    expect(hatches.length).toBeGreaterThan(0);
    expect(hatches.every((h) => 'preset' in h.source && h.source.preset === 'grid' && h.color === '#336699')).toBe(true);
    expect(hatches.every((h) => h.matrix === IDENTITY || (h.matrix.a === 1 && h.matrix.d === 1 && h.matrix.tx === 0 && h.matrix.ty === 0))).toBe(true);
    expect(fillsOf(painted).every((f) => f.hatch !== undefined && f.color === '#00000000')).toBe(true);
    // O traço fica como estava e o original não é mexido.
    expect(strokesOf(painted)).toEqual(strokesOf(s));
    expect(JSON.stringify(s)).toBe(before);
    // Um Fill novo por Fill de origem: as regiões continuam com um objeto cada.
    expect(new Set(fillsOf(painted)).size).toBe(2);

    // O texto não muda.
    const text: GroupElement = { kind: 'group', shape: emptyShape(), elements: [], text: { runs: [{ text: 'a', fillColor: '#000000' }] } } as unknown as GroupElement;
    const withText: FrameContent = { shape: emptyShape(), elements: [text] };
    expect(repaintFrameSelection(withText, groupsOnly(withText.shape, [0]), preset('grid', '#336699'))).toBeNull();
  });

  it('a mesma hachura com a mesma cor devolve null', () => {
    const s = scene();
    const first = repaintFrameSelection(content(s), { lifted: selectAll(s), groups: [] }, preset('diagonal', '#ff0000'))!;
    expect(repaintFrameSelection(first.content, first.selection!, preset('diagonal', '#ff0000'))).toBeNull();
    // Outra pronta troca; outra cor troca; a de símbolo no lugar da pronta troca.
    expect(repaintFrameSelection(first.content, first.selection!, preset('dots', '#ff0000'))).not.toBeNull();
    expect(repaintFrameSelection(first.content, first.selection!, preset('diagonal', '#00ff00'))).not.toBeNull();
    expect(repaintFrameSelection(first.content, first.selection!, symbolChange('sym-1'))).not.toBeNull();
    // Voltar à cor sólida tira a hachura.
    const solid = repaintFrameSelection(first.content, first.selection!, { kind: 'fillColor', color: '#00ff00' })!;
    expect(fillsOf(solid.selection!.lifted.original).every((f) => !f.hatch && f.color === '#00ff00')).toBe(true);
    // O mesmo vale para a forma inteira.
    const hatched = repaintShape(s, preset('diagonal', '#ff0000'));
    expect(repaintShape(hatched, preset('diagonal', '#ff0000'))).toBe(hatched);
  });

  it('recolorir a pronta mantém a matriz da região', () => {
    const moved = M(2, 0, 0, 2, 5, 7);
    const shape = rectangleShape({ left: 50, top: 40, right: 250, bottom: 160 }, hatchFill({ source: { preset: 'grid' }, matrix: moved, color: '#ff0000' }), null);
    const lifted = lift(shape, partsAt(shape, [100, 80], 2, false)!);
    const recolored = repaintLifted(lifted, preset('grid', '#00ff00'))!;
    expect(recolored.original.edges[0]!.right!.hatch).toEqual({ source: { preset: 'grid' }, matrix: moved, color: '#00ff00' });
    // Outra fonte: a região recebe a identidade.
    const other = repaintLifted(lifted, preset('dots', '#00ff00'))!;
    expect(other.original.edges[0]!.right!.hatch!.matrix).toEqual(IDENTITY);
    // A cor de um bitmap ou de um sólido que vira hachura: identidade.
    const solid = rectangleShape({ left: 0, top: 0, right: 10, bottom: 10 }, GRAY, null);
    expect(repaintShape(solid, preset('brick', '#000000')).edges[0]!.right!.hatch!.matrix).toEqual(IDENTITY);
    // O de símbolo não leva cor.
    const bySymbol = repaintShape(solid, symbolChange('sym-1')).edges[0]!.right!;
    expect(bySymbol.hatch).toEqual({ source: { symbolId: 'sym-1' }, matrix: IDENTITY });
    expect('color' in bySymbol.hatch!).toBe(false);
  });

  it('o lado sem preenchimento continua vazio e a forma sem preenchimento não muda', () => {
    const lineOnly = rectangleShape({ left: 0, top: 0, right: 10, bottom: 10 }, null, BLACK);
    expect(repaintShape(lineOnly, preset('grid', '#000000'))).toBe(lineOnly);
  });
});

describe('a barra com a hachura', () => {
  it('Type Hatch dá à barra a hachura escolhida e lembra a última', () => {
    const t = toolbarAfter(bar({ fillColor: '#336699' }), preset('grid', '#ff0000'));
    expect(t.fillHatch).toEqual({ preset: 'grid' });
    expect(t.lastHatch).toEqual({ preset: 'grid' });
    expect(t.fillColor).toBe('#ff0000');
    expect(t.noFill).toBe(false);
    // A hachura de símbolo não mexe na cor da barra.
    const sym = toolbarAfter(bar({ fillColor: '#336699' }), symbolChange('sym-1'));
    expect(sym.fillHatch).toEqual({ symbolId: 'sym-1' });
    expect(sym.fillColor).toBe('#336699');
    // Cor, gradiente e bitmap tiram a hachura da barra e a última fica lembrada.
    for (const c of [{ kind: 'fillColor', color: '#00ff00' }, { kind: 'fillGradient', gradient: DEFAULT_GRADIENT, fit: 'refit', gesture: 'typeFromSolid' }, { kind: 'fillBitmap', bitmap: { mediaId: 'm', width: 1, height: 1 } }] as PaintChange[]) {
      const next = toolbarAfter(t, c);
      expect(next.fillHatch, c.kind).toBeUndefined();
      expect(next.lastHatch).toEqual({ preset: 'grid' });
    }
    // E a hachura tira o gradiente e o bitmap (nunca os dois).
    const fromGradient = toolbarAfter(bar({ fillGradient: DEFAULT_GRADIENT }), preset('dots', '#000000'));
    expect(fromGradient.fillGradient).toBeUndefined();
    const fromBitmap = toolbarAfter(bar({ fillBitmap: { mediaId: 'm', width: 1, height: 1 } }), preset('dots', '#000000'));
    expect(fromBitmap.fillBitmap).toBeUndefined();
  });

  it('a barra com hachura pinta pelo balde, pelo Brush e pelo retângulo com a identidade', () => {
    const t = toolbarAfter(bar(), preset('crosshatch', '#336699'));
    const { fill } = toolbarStyle(t, 'paintBucket');
    expect(fill).toEqual(hatchFill({ source: { preset: 'crosshatch' }, matrix: IDENTITY, color: '#336699' }));
    expect(toolbarStyle(t, 'brush').fill).toEqual(fill);
    expect(toolbarStyle(t, 'rectangle').fill).toEqual(fill);
    // "No color" desliga as ferramentas que respeitam; o balde pinta mesmo assim.
    expect(toolbarStyle({ ...t, noFill: true }, 'rectangle').fill).toBeNull();
    expect(toolbarStyle({ ...t, noFill: true }, 'paintBucket').fill).toEqual(fill);
    // Símbolo: sem cor, a identidade.
    const sym = toolbarAfter(bar(), symbolChange('sym-1'));
    expect(toolbarStyle(sym, 'oval').fill).toEqual(hatchFill({ source: { symbolId: 'sym-1' }, matrix: IDENTITY }));

    // O balde: a região recebe a hachura como veio (sem centrar) e a mesma de novo não muda nada.
    const region = rectangleShape({ left: 30, top: 30, right: 180, bottom: 130 }, null, BLACK);
    const painted = paintBucket(region, [100, 60], fill!)!;
    expect(fillAt(painted, [100, 60])!.hatch).toEqual(fill!.hatch);
    expect(sameFill(fillAt(painted, [100, 60]), fill!)).toBe(true);
    expect(paintBucket(painted, [100, 60], fill!)).toBe(painted);
    // O Brush: a pincelada leva a hachura sem mexer na matriz.
    const path: Point[] = [[100, 100], [200, 120]];
    const edit = brushStroke({ shape: emptyShape(), elements: [] }, null, path, DEFAULT_BRUSH_OPTIONS, fill!, 1, false)!;
    expect(edit.fill.hatch).toEqual(fill!.hatch);
  });

  it('o Lock Fill não muda a hachura', () => {
    const fill = hatchFill({ source: { preset: 'grid' }, matrix: IDENTITY, color: '#000000' });
    expect(lockedMatrix({ on: true, matrix: M(20, 0, 0, 20, 45, 40) }, fill)).toBeUndefined();
    const shape = { edges: [...rectangleShape({ left: 30, top: 30, right: 180, bottom: 130 }, null, BLACK).edges] };
    const out = bucketClick(content(shape), [100, 60], fill, 3, { gap: 'none', pixel: 1 }, { on: true, matrix: M(20, 0, 0, 20, 45, 40) });
    const result = out.result as { content: FrameContent };
    expect(fillAt(result.content.shape, [100, 60])!.hatch).toEqual(fill.hatch);
    // A matriz travada não muda com o balde da hachura.
    expect(out.lock).toEqual({ on: true, matrix: M(20, 0, 0, 20, 45, 40) });
    const off = bucketClick(content(shape), [100, 60], fill, 3, { gap: 'none', pixel: 1 }, FACTORY_LOCK_FILL);
    expect(off.lock).toEqual(FACTORY_LOCK_FILL);
  });
});

describe('o que tira a hachura da barra', () => {
  it('Swap, Black and white e outro documento tiram a hachura de símbolo da barra', () => {
    const withSymbol = toolbarAfter(bar({ fillColor: '#ff8800', strokeColor: '#0000ff' }), symbolChange('sym-1'));
    const swapped = toolbarAfterSwap(withSymbol);
    expect(swapped.fillHatch).toBeUndefined();
    expect(swapped.strokeColor).toBe('#ff8800');
    expect(swapped.fillColor).toBe('#0000ff');
    expect(swapped.lastHatch).toEqual({ symbolId: 'sym-1' });
    const bw = toolbarAfterBlackWhite(withSymbol);
    expect(bw.fillHatch).toBeUndefined();
    expect(bw.fillColor).toBe('#ffffff');
    // Outro documento: a de símbolo sai e a cor sólida da barra fica; a pronta continua.
    const next = toolbarAfterDocumentSwitch(withSymbol);
    expect(next.fillHatch).toBeUndefined();
    expect(next.lastHatch).toBeUndefined();
    expect(next.fillColor).toBe('#ff8800');
    expect(toolbarStyle(next, 'rectangle').fill).toEqual({ color: '#ff8800' });
    const presetBar = toolbarAfter(bar(), preset('dots', '#336699'));
    expect(toolbarAfterDocumentSwitch(presetBar)).toBe(presetBar);
    // Sem hachura na barra, o mesmo objeto.
    const plain = bar();
    expect(toolbarAfterDocumentSwitch(plain)).toBe(plain);
    // O Swap e o Black and white deixam as regras de antes (No color e gradiente trocam de caixa).
    const g = toolbarAfterSwap(bar({ noFill: true, fillGradient: DEFAULT_GRADIENT }));
    expect(g.noStroke).toBe(true);
    expect(g.strokeGradient).toBeDefined();
  });

  it('a Library sem o símbolo da barra volta a barra a sólido', () => {
    const t = toolbarAfter(bar({ fillColor: '#336699' }), symbolChange('sym-1'));
    const gone = toolbarAfterHatchDelete(t, [symbol('sym-2')]);
    expect(gone.fillHatch).toBeUndefined();
    expect(gone.lastHatch).toBeUndefined();
    expect(gone.fillColor).toBe('#336699');
    expect(toolbarStyle(gone, 'rectangle').fill).toEqual({ color: '#336699' });
    // O símbolo que deixou de ser Hatch também sai.
    expect(toolbarAfterHatchDelete(t, [symbol('sym-1', false)]).fillHatch).toBeUndefined();
    // O símbolo que continua na Library, e a pronta, ficam; sem hachura o mesmo objeto.
    expect(toolbarAfterHatchDelete(t, [symbol('sym-1')])).toBe(t);
    const presetBar = toolbarAfter(bar(), preset('grid', '#000000'));
    expect(toolbarAfterHatchDelete(presetBar, [])).toBe(presetBar);
    const plain = bar();
    expect(toolbarAfterHatchDelete(plain, [])).toBe(plain);
  });

  it('desligar as opções do Flush tira a hachura da barra e lembra a última', () => {
    const t = toolbarAfter(bar({ fillColor: '#336699' }), preset('brick', '#ff0000'));
    const off = toolbarWithoutHatch(t);
    expect(off.fillHatch).toBeUndefined();
    expect(off.lastHatch).toEqual({ preset: 'brick' });
    expect(off.fillColor).toBe('#ff0000');
    const plain = bar();
    expect(toolbarWithoutHatch(plain)).toBe(plain);
    expect(toolbarWithoutHatch(off)).toBe(off);
  });
});

describe('o Eyedropper numa hachura', () => {
  it('o Eyedropper numa hachura a põe na barra e passa ao Paint Bucket', () => {
    const picked = hatchFill({ source: { preset: 'grid' }, matrix: M(2, 0, 0, 2, 1, 1), color: '#336699' });
    const got = toolbarAfterEyedropper(bar(), { kind: 'fill', fill: picked });
    expect(got.tool).toBe('paintBucket');
    expect(got.toolbar.fillHatch).toEqual({ preset: 'grid' });
    expect(got.toolbar.fillColor).toBe('#336699');
    expect(got.toolbar.lastHatch).toEqual({ preset: 'grid' });
    // De símbolo: a cor sólida da barra fica.
    const bySymbol = toolbarAfterEyedropper(bar({ fillColor: '#123456' }), { kind: 'fill', fill: hatchFill({ source: { symbolId: 'sym-1' }, matrix: IDENTITY }) });
    expect(bySymbol.toolbar.fillHatch).toEqual({ symbolId: 'sym-1' });
    expect(bySymbol.toolbar.fillColor).toBe('#123456');
    // Com as opções do Flush desligadas é o de hoje: a cor das linhas da pronta (o de símbolo dá a amostra).
    const off = toolbarAfterEyedropper(bar(), { kind: 'fill', fill: picked }, false);
    expect(off.toolbar.fillHatch).toBeUndefined();
    expect(off.toolbar.fillColor).toBe('#336699');
    expect(off.tool).toBe('paintBucket');
    const offSymbol = toolbarAfterEyedropper(bar(), { kind: 'fill', fill: hatchFill({ source: { symbolId: 'sym-1' }, matrix: IDENTITY }) }, false);
    expect(offSymbol.toolbar.fillHatch).toBeUndefined();
    expect(offSymbol.toolbar.fillColor).toBe('#00000000');
    // A cor sólida e o gradiente seguem como antes.
    expect(toolbarAfterEyedropper(bar({ fillHatch: { preset: 'grid' } }), { kind: 'fill', fill: gradientFill(DEFAULT_GRADIENT) }).toolbar.fillHatch).toBeUndefined();
    expect(toolbarAfterEyedropper(bar({ fillHatch: { preset: 'grid' } }), { kind: 'fill', fill: { color: '#00ff00' } }).toolbar.fillHatch).toBeUndefined();
  });
});
