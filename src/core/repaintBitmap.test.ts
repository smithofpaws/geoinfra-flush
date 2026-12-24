// O bitmap do Color na seleção e na barra: o repintar centra cada região na própria caixa, a barra lembra o último bitmap e
// volta a sólido ao trocar de documento, ao apagar da Library e ao trocar as cores.

import { describe, expect, it } from 'vitest';
import type { Matrix } from './affine';
import { barBitmapFill, bitmapSizesOf, type BarBitmap } from './bitmapFill';
import type { FrameContent, GroupElement, MediaItem } from './document';
import { DEFAULT_GRADIENT } from './gradient';
import { groupsOnly } from './group';
import {
  DEFAULT_TOOLBAR,
  repaintFrameSelection,
  repaintLifted,
  repaintShape,
  toolbarAfter,
  toolbarAfterBitmapDelete,
  toolbarAfterBlackWhite,
  toolbarAfterDocumentSwitch,
  toolbarAfterEyedropper,
  toolbarAfterEyedropperShift,
  toolbarAfterSwap,
  toolbarStyle,
  type PaintChange,
  type ToolbarPaint,
} from './repaint';
import { lift, partsAt, selectAll } from './selection';
import { bitmapFill, gradientFill, hatchFill, mergeShapes, ovalShape, rectangleShape, type Fill, type Shape, type Stroke } from './shape';

const AZULEJO: BarBitmap = { mediaId: 'media-1', width: 120, height: 80 };
const FAIXAS: BarBitmap = { mediaId: 'media-2', width: 48, height: 96 };
const GRAY: Fill = { color: '#cccccc' };
const BLACK: Stroke = { color: '#000000', thickness: 1 };
const M = (a: number, b: number, c: number, d: number, tx: number, ty: number): Matrix => ({ a, b, c, d, tx, ty });
const change = (bitmap: BarBitmap): PaintChange => ({ kind: 'fillBitmap', bitmap });

// A (50,40)-(250,160), B (300,180)-(530,390) e o oval C (60,220)-(240,380): três regiões disjuntas numa forma só.
const scene = (stroke: Stroke | null = BLACK): Shape =>
  [
    rectangleShape({ left: 50, top: 40, right: 250, bottom: 160 }, GRAY, stroke),
    rectangleShape({ left: 300, top: 180, right: 530, bottom: 390 }, GRAY, stroke),
    ovalShape({ left: 60, top: 220, right: 240, bottom: 380 }, GRAY, stroke),
  ].reduce((acc, s) => mergeShapes(acc, s), { edges: [] } as Shape);
const content = (shape: Shape): FrameContent => ({ shape, elements: [] });
const fillsOf = (s: Shape): Fill[] => s.edges.flatMap((e) => [e.left, e.right]).filter((f): f is Fill => !!f);
const matricesOf = (s: Shape): Matrix[] => {
  const out: Matrix[] = [];
  for (const f of fillsOf(s)) if (f.bitmap && !out.some((m) => m.tx === f.bitmap!.matrix.tx && m.ty === f.bitmap!.matrix.ty)) out.push(f.bitmap.matrix);
  return out;
};
const strokesOf = (s: Shape): Stroke[] => s.edges.flatMap((e) => (e.stroke ? [e.stroke] : []));

describe('Fill Bitmap na seleção', () => {
  it('Fill Bitmap centra cada região selecionada na própria caixa e não toca o traço', () => {
    const s = scene();
    const before = JSON.stringify(s);
    const edit = repaintFrameSelection(content(s), { lifted: selectAll(s), groups: [] }, change(AZULEJO))!;
    expect(edit).not.toBeNull();
    const painted = edit.selection!.lifted.original;
    expect(matricesOf(painted)).toEqual(expect.arrayContaining([M(1, 0, 0, 1, 355, 245), M(1, 0, 0, 1, 90, 60), M(1, 0, 0, 1, 90, 260)]));
    expect(matricesOf(painted)).toHaveLength(3);
    expect(fillsOf(painted).every((f) => f.bitmap?.mediaId === 'media-1' && f.bitmap.clipped === undefined)).toBe(true);
    // O traço fica como estava e o original não é mexido.
    expect(strokesOf(painted)).toEqual(strokesOf(s));
    expect(JSON.stringify(s)).toBe(before);
    // Uma região só: o mesmo Fill nos lados dela (as regiões iguais ainda se juntam).
    expect(new Set(fillsOf(painted)).size).toBe(3);
  });

  it('o mesmo bitmap centrado devolve null e outro bitmap troca', () => {
    const s = scene();
    const first = repaintFrameSelection(content(s), { lifted: selectAll(s), groups: [] }, change(AZULEJO))!;
    expect(repaintFrameSelection(first.content, first.selection!, change(AZULEJO))).toBeNull();
    const second = repaintFrameSelection(first.content, first.selection!, change(FAIXAS))!;
    expect(second).not.toBeNull();
    expect(matricesOf(second.selection!.lifted.original)).toEqual(expect.arrayContaining([M(1, 0, 0, 1, 391, 237), M(1, 0, 0, 1, 126, 52), M(1, 0, 0, 1, 126, 252)]));
    // Voltar à cor sólida tira o bitmap.
    const solid = repaintFrameSelection(second.content, second.selection!, { kind: 'fillColor', color: '#00ff00' })!;
    expect(fillsOf(solid.selection!.lifted.original).every((f) => !f.bitmap && f.color === '#00ff00')).toBe(true);
  });

  it('outro bitmap recentra uma região girada e o mesmo bitmap movido também', () => {
    const rect = rectangleShape({ left: 50, top: 40, right: 250, bottom: 160 }, bitmapFill({ mediaId: 'media-1', matrix: M(0.8, 0.5, -0.5, 0.8, 120, 10) }), null);
    const lifted = lift(rect, partsAt(rect, [100, 80], 2, false)!);
    const other = repaintLifted(lifted, change(FAIXAS))!;
    expect(other.original.edges[0]!.right!.bitmap!.matrix).toEqual(M(1, 0, 0, 1, 126, 52));
    // O mesmo item numa matriz que não é a centrada recentra (o balde faz igual).
    const same = repaintLifted(lifted, change(AZULEJO))!;
    expect(same.original.edges[0]!.right!.bitmap!.matrix).toEqual(M(1, 0, 0, 1, 90, 60));
    // O que já está centrado fica (nada para gravar).
    expect(repaintLifted(same, change(AZULEJO))).toBeNull();
  });

  it('o Drawing Object selecionado recebe o bitmap por região', () => {
    const shape = scene();
    const object: GroupElement = { kind: 'group', shape, elements: [], drawingObject: true };
    const c: FrameContent = { shape: { edges: [] }, elements: [object] };
    const edit = repaintFrameSelection(c, groupsOnly(c.shape, [0]), change(AZULEJO))!;
    const painted = edit.content.elements[0]!.shape;
    expect(matricesOf(painted)).toHaveLength(3);
    expect(matricesOf(painted)).toEqual(expect.arrayContaining([M(1, 0, 0, 1, 90, 60)]));
    expect(strokesOf(painted)).toEqual(strokesOf(shape));
    expect(repaintFrameSelection(edit.content, groupsOnly(edit.content.shape, [0]), change(AZULEJO))).toBeNull();
    // repaintShape devolve a mesma forma quando nada muda.
    expect(repaintShape(painted, change(AZULEJO))).toBe(painted);
  });

  it('com o traço selecionado junto só o preenchimento muda', () => {
    const s = scene();
    const lifted = selectAll(s);
    const out = repaintLifted(lifted, change(AZULEJO))!;
    expect(out.parts).toBe(lifted.parts);
    expect(strokesOf(out.original)).toEqual(strokesOf(s));
    // Só o traço selecionado: o preenchimento não tem o que mudar.
    const onlyStroke = lift(s, { fills: new Set(), strokes: new Set(s.edges.flatMap((e, i) => (e.stroke ? [i] : []))) });
    expect(repaintLifted(onlyStroke, change(AZULEJO))).toBeNull();
  });
});

describe('a barra com o bitmap', () => {
  const bar = (over: Partial<ToolbarPaint> = {}): ToolbarPaint => ({ ...DEFAULT_TOOLBAR, ...over });

  it('Type Bitmap dá à barra o bitmap escolhido com a base 1:1 centrada na origem', () => {
    const t = toolbarAfter(bar(), change(AZULEJO));
    expect(t.fillBitmap).toEqual(AZULEJO);
    expect(t.lastBitmap).toBe('media-1');
    expect(t.noFill).toBe(false);
    const { fill } = toolbarStyle(t, 'paintBucket');
    expect(fill).toEqual(barBitmapFill(AZULEJO));
    expect(fill!.bitmap!.matrix).toEqual(M(1, 0, 0, 1, -60, -40));
    // O Brush e as formas novas pegam a mesma base.
    expect(toolbarStyle(t, 'brush').fill).toEqual(barBitmapFill(AZULEJO));
    // Sem "No color" na frente: None desliga o preenchimento das ferramentas que respeitam.
    expect(toolbarStyle({ ...t, noFill: true }, 'rectangle').fill).toBeNull();
    expect(toolbarStyle({ ...t, noFill: true }, 'paintBucket').fill).toEqual(barBitmapFill(AZULEJO));
  });

  it('a barra lembra o último bitmap depois de Solid e de um gradiente', () => {
    const t = toolbarAfter(bar(), change(FAIXAS));
    const solid = toolbarAfter(t, { kind: 'fillColor', color: '#123456' });
    expect(solid.fillBitmap).toBeUndefined();
    expect(solid.lastBitmap).toBe('media-2');
    expect(toolbarStyle(solid, 'rectangle').fill).toEqual({ color: '#123456' });
    const grad = toolbarAfter(t, { kind: 'fillGradient', gradient: DEFAULT_GRADIENT, fit: 'refit', gesture: 'typeFromSolid' });
    expect(grad.fillBitmap).toBeUndefined();
    expect(grad.fillGradient).toBeDefined();
    expect(grad.lastBitmap).toBe('media-2');
    // E o bitmap de volta tira o gradiente (nunca os dois).
    const back = toolbarAfter(grad, change(AZULEJO));
    expect(back.fillGradient).toBeUndefined();
    expect(back.fillBitmap).toEqual(AZULEJO);
    expect(back.lastGradient).toBeDefined();
    // O Eyedropper num gradiente também tira o bitmap da barra.
    const picked = toolbarAfterEyedropper(t, { kind: 'fill', fill: gradientFill(DEFAULT_GRADIENT) });
    expect(picked.toolbar.fillBitmap).toBeUndefined();
    expect(picked.toolbar.fillGradient).toBeDefined();
  });

  it('trocar de documento devolve a barra em bitmap a sólido preto', () => {
    const t = toolbarAfter(bar({ fillColor: '#ff0000' }), change(FAIXAS));
    const next = toolbarAfterDocumentSwitch(t);
    expect(next.fillBitmap).toBeUndefined();
    expect(next.lastBitmap).toBeUndefined();
    expect(next.fillColor).toBe('#000000');
    expect(toolbarStyle(next, 'rectangle').fill).toEqual({ color: '#000000' });
    // O traço não muda.
    expect(next.strokeColor).toBe(t.strokeColor);
    // Sem bitmap na barra só esquece o último; sem nada, é o mesmo objeto.
    const solid = toolbarAfter(t, { kind: 'fillColor', color: '#00ff00' });
    expect(toolbarAfterDocumentSwitch(solid)).toEqual({ ...solid, lastBitmap: undefined });
    expect('lastBitmap' in toolbarAfterDocumentSwitch(solid)).toBe(false);
    const plain = bar();
    expect(toolbarAfterDocumentSwitch(plain)).toBe(plain);
  });

  it('Swap e Black and white tiram o bitmap da barra', () => {
    const t = toolbarAfter(bar({ fillColor: '#ff8800', strokeColor: '#0000ff' }), change(AZULEJO));
    const swapped = toolbarAfterSwap(t);
    expect(swapped.fillBitmap).toBeUndefined();
    expect(swapped.strokeColor).toBe('#ff8800');
    expect(swapped.fillColor).toBe('#0000ff');
    expect(swapped.lastBitmap).toBe('media-1');
    // As regras de antes: "No color" e o gradiente trocam de caixa.
    const g = toolbarAfterSwap(bar({ noFill: true, fillGradient: DEFAULT_GRADIENT }));
    expect(g.noStroke).toBe(true);
    expect(g.noFill).toBe(false);
    expect(g.strokeGradient).toBeDefined();
    expect(g.fillGradient).toBeUndefined();
    const bw = toolbarAfterBlackWhite(t);
    expect(bw.fillBitmap).toBeUndefined();
    expect(bw.fillColor).toBe('#ffffff');
    expect(bw.strokeColor).toBe('#000000');
    expect(bw.noFill).toBe(false);
    expect(toolbarAfterBlackWhite(bar({ fillGradient: DEFAULT_GRADIENT, strokeGradient: DEFAULT_GRADIENT })).fillGradient).toBeUndefined();
  });

  it('apagar um bitmap da Library devolve a barra em bitmap a sólido preto', () => {
    const left: MediaItem[] = [{ kind: 'bitmap', id: 'media-2', name: 'faixas.png', width: 48, height: 96, compression: 'lossless', data: { format: 'lossless', hasAlpha: false, zlib: new Uint8Array(1) } }];
    const t = toolbarAfter(bar(), change(FAIXAS));
    const next = toolbarAfterBitmapDelete(t, left);
    expect(next.fillBitmap).toBeUndefined();
    expect(next.fillColor).toBe('#000000');
    // O último bitmap que saiu da Library é esquecido; o que ficou, lembrado.
    expect(next.lastBitmap).toBe('media-2');
    expect(toolbarAfterBitmapDelete(toolbarAfter(bar(), change(AZULEJO)), left).lastBitmap).toBeUndefined();
    // Sem bitmap na barra: só o lastBitmap.
    const solid = toolbarAfter(t, { kind: 'fillColor', color: '#00ff00' });
    expect(toolbarAfterBitmapDelete(solid, left).fillColor).toBe('#00ff00');
    const plain = bar();
    expect(toolbarAfterBitmapDelete(plain, left)).toBe(plain);
    // Só o bitmap na barra importa para o traço: ele não muda.
    expect(next.strokeColor).toBe(t.strokeColor);
  });
});

describe('o Eyedropper com bitmap', () => {
  const bar = (over: Partial<ToolbarPaint> = {}): ToolbarPaint => ({ ...DEFAULT_TOOLBAR, ...over });
  const sizes = bitmapSizesOf([
    { kind: 'bitmap', id: 'media-1', name: 'azulejo.png', width: 120, height: 80, compression: 'lossless', data: { format: 'lossless', hasAlpha: false, zlib: new Uint8Array(1) } },
    { kind: 'bitmap', id: 'media-2', name: 'faixas.png', width: 48, height: 96, compression: 'lossless', data: { format: 'lossless', hasAlpha: false, zlib: new Uint8Array(1) } },
  ]);
  // A origem: 1,2× girado 30°, como o Break Apart o deixa.
  const origin: Fill = bitmapFill({ mediaId: 'media-1', matrix: M(1.0392, 0.6, -0.6, 1.0392, 90, 20) });

  it('toolbarAfterEyedropper num preenchimento de bitmap: a barra fica com o item e o tamanho dele, Paint Bucket, e o último bitmap da lista não muda', () => {
    // Antes: faixas escolhida na lista, cor sólida na barra por cima dela e um gradiente e uma hachura lembrados.
    const before = bar({ fillColor: '#3366cc', lastBitmap: 'media-2', fillGradient: DEFAULT_GRADIENT, noFill: true });
    const after = toolbarAfterEyedropper(before, { kind: 'fill', fill: origin }, true, sizes);
    expect(after.tool).toBe('paintBucket');
    expect(after.toolbar.fillBitmap).toEqual(AZULEJO);
    expect(after.toolbar.fillGradient).toBeUndefined();
    expect(after.toolbar.fillHatch).toBeUndefined();
    expect(after.toolbar.noFill).toBe(false);
    // A lista do Color continua marcando o último bitmap escolhido nela; a cor sólida de antes fica.
    expect(after.toolbar.lastBitmap).toBe('media-2');
    expect(after.toolbar.fillColor).toBe('#3366cc');
    // O balde pinta a base do bitmap (a matriz da origem vai para o Lock Fill), não a da origem.
    expect(toolbarStyle(after.toolbar, 'paintBucket').fill).toEqual(barBitmapFill(AZULEJO));
    // O traço não muda; a barra de antes não é mutada.
    expect(after.toolbar.strokeColor).toBe(before.strokeColor);
    expect(before.fillGradient).toBeDefined();
    // Sem nada lembrado, continua sem lembrar.
    expect('lastBitmap' in toolbarAfterEyedropper(bar(), { kind: 'fill', fill: origin }, true, sizes).toolbar).toBe(false);
    // Recortado: a barra não guarda o recorte, vai repetido.
    const clipped: Fill = { ...origin, bitmap: { ...origin.bitmap!, clipped: true } };
    expect(toolbarAfterEyedropper(bar(), { kind: 'fill', fill: clipped }, true, sizes).toolbar.fillBitmap).toEqual(AZULEJO);
    // Depois de um bitmap na barra, outro bitmap pego troca só o item da barra.
    const withFaixas = toolbarAfter(bar(), change(FAIXAS));
    const other = toolbarAfterEyedropper(withFaixas, { kind: 'fill', fill: origin }, true, sizes);
    expect(other.toolbar.fillBitmap).toEqual(AZULEJO);
    expect(other.toolbar.lastBitmap).toBe('media-2');
  });

  it('toolbarAfterEyedropper num bitmap de item que não existe: sólido #ff0000', () => {
    const after = toolbarAfterEyedropper(bar({ fillColor: '#3366cc' }), { kind: 'fill', fill: origin }, true, bitmapSizesOf([]));
    expect(after.tool).toBe('paintBucket');
    expect(after.toolbar.fillBitmap).toBeUndefined();
    expect(after.toolbar.fillColor).toBe('#ff0000');
    expect(after.toolbar.noFill).toBe(false);
    // O padrão (testes antigos, sem a lista) também não acha o item.
    expect(toolbarAfterEyedropper(bar(), { kind: 'fill', fill: origin }).toolbar.fillColor).toBe('#ff0000');
  });

  it('toolbarAfterEyedropper num pixel: cor sólida com o alfa e Paint Bucket', () => {
    const t = toolbarAfter(bar({ strokeColor: '#112233' }), change(AZULEJO));
    const after = toolbarAfterEyedropper(t, { kind: 'pixel', color: '#3c3c5f84' }, true, sizes);
    expect(after.tool).toBe('paintBucket');
    expect(after.toolbar.fillColor).toBe('#3c3c5f84');
    expect(after.toolbar.fillBitmap).toBeUndefined();
    expect(after.toolbar.noFill).toBe(false);
    // O traço e o último bitmap da lista ficam.
    expect(after.toolbar.strokeColor).toBe('#112233');
    expect(after.toolbar.lastBitmap).toBe('media-1');
    expect(toolbarStyle(after.toolbar, 'paintBucket').fill).toEqual({ color: '#3c3c5f84' });
    // O transparente guardado.
    expect(toolbarAfterEyedropper(bar(), { kind: 'pixel', color: '#01010100' }, true, sizes).toolbar.fillColor).toBe('#01010100');
  });

  it('toolbarAfterEyedropperShift: a cor nas duas caixas e a ferramenta fica; no preenchimento de bitmap, #ff0000', () => {
    const before = bar({ fillColor: '#808000', strokeColor: '#000000', noStroke: true, noFill: true, stroke: { ...DEFAULT_TOOLBAR.stroke, thickness: 8 } });
    const solid = toolbarAfterEyedropperShift(before, { kind: 'fill', fill: { color: '#3366cc' } });
    expect([solid.fillColor, solid.strokeColor]).toEqual(['#3366cc', '#3366cc']);
    // Sem No color nas duas caixas; a espessura e o estilo do traço não mudam.
    expect([solid.noFill, solid.noStroke]).toEqual([false, false]);
    expect(solid.stroke).toBe(before.stroke);
    // O pixel de um bitmap não separado: a cor dele.
    const pixel = toolbarAfterEyedropperShift(before, { kind: 'pixel', color: '#ff00ff' });
    expect([pixel.fillColor, pixel.strokeColor]).toEqual(['#ff00ff', '#ff00ff']);
    // O preenchimento de bitmap: a cor lembrada no registro, onde quer que seja o clique; o bitmap sai das duas caixas, e o último da lista fica.
    const withBitmap = toolbarAfter(before, change(FAIXAS));
    const shifted = toolbarAfterEyedropperShift(withBitmap, { kind: 'fill', fill: origin });
    expect([shifted.fillColor, shifted.strokeColor]).toEqual(['#ff0000', '#ff0000']);
    expect(shifted.fillBitmap).toBeUndefined();
    expect(shifted.lastBitmap).toBe('media-2');
    // Gradiente: a cor sólida lembrada, senão a do 1º ponteiro; sai das duas caixas.
    const grad = { ...before, fillGradient: DEFAULT_GRADIENT, strokeGradient: DEFAULT_GRADIENT };
    const remembered = toolbarAfterEyedropperShift(grad, { kind: 'fill', fill: gradientFill(DEFAULT_GRADIENT, '#336699') });
    expect([remembered.fillColor, remembered.strokeColor]).toEqual(['#336699', '#336699']);
    expect(remembered.fillGradient).toBeUndefined();
    expect(remembered.strokeGradient).toBeUndefined();
    const first = toolbarAfterEyedropperShift(before, { kind: 'fill', fill: gradientFill(DEFAULT_GRADIENT) });
    expect(first.fillColor).toBe(DEFAULT_GRADIENT.stops[0]!.color);
    // Traço: a pintura dele nas duas caixas.
    const stroke = toolbarAfterEyedropperShift(before, { kind: 'stroke', stroke: { color: '#aa5500', thickness: 3 } });
    expect([stroke.fillColor, stroke.strokeColor]).toEqual(['#aa5500', '#aa5500']);
    expect(stroke.stroke).toBe(before.stroke);
    // Hachura: as linhas da pronta; a de símbolo, o vermelho lembrado como o bitmap.
    const preset = toolbarAfterEyedropperShift(before, { kind: 'fill', fill: hatchFill({ source: { preset: 'diagonal' }, matrix: M(1, 0, 0, 1, 0, 0), color: '#00aa00' }) });
    expect(preset.fillColor).toBe('#00aa00');
    const symbol = toolbarAfterEyedropperShift(before, { kind: 'fill', fill: hatchFill({ source: { symbolId: 'sym-1' }, matrix: M(1, 0, 0, 1, 0, 0) }) });
    expect(symbol.fillColor).toBe('#ff0000');
    expect(symbol.fillHatch).toBeUndefined();
  });
});

describe('o bitmap no traço', () => {
  const tile = (mediaId: string): Stroke => ({ color: '#00000000', thickness: 8, bitmap: { mediaId, matrix: M(1, 0, 0, 1, 5, 6) } });
  const stroke: PaintChange = { kind: 'strokeBitmap', bitmap: AZULEJO };

  it('o traço em bitmap: o que tem bitmap mantém a matriz, os outros centram na forma inteira', () => {
    const solid = repaintShape(scene(), stroke);
    expect(strokesOf(solid)[0]!.bitmap!.mediaId).toBe('media-1');
    const tiled = repaintShape(scene(tile('media-2')), stroke);
    expect(strokesOf(tiled)[0]!.bitmap).toEqual({ mediaId: 'media-1', matrix: M(1, 0, 0, 1, 5, 6) });
    const same = scene(tile('media-1'));
    expect(repaintShape(same, stroke)).toBe(same);
  });

  it('sem seleção só a barra muda', () => {
    const bar = toolbarAfter(DEFAULT_TOOLBAR, stroke);
    expect(bar.strokeBitmap).toEqual(AZULEJO);
    expect(bar.lastBitmap).toBe('media-1');
    expect(bar.noStroke).toBe(false);
    expect(toolbarStyle(bar, 'line').stroke!.bitmap!.mediaId).toBe('media-1');
    expect(toolbarAfter(bar, { kind: 'strokeColor', color: '#ff0000' }).strokeBitmap).toBeUndefined();
  });

  it('um grupo comum fica como está', () => {
    const shape = scene();
    const group: GroupElement = { kind: 'group', shape, elements: [] };
    const edit = repaintFrameSelection({ shape: { edges: [] }, elements: [group] }, { lifted: selectAll({ edges: [] }), groups: [0] }, stroke);
    expect(edit).toBeNull();
  });

  it('a barra do traço volta ao preto quando o item sai ou o documento muda', () => {
    const bar = toolbarAfter(DEFAULT_TOOLBAR, stroke);
    for (const after of [toolbarAfterBitmapDelete(bar, []), toolbarAfterDocumentSwitch(bar)]) {
      expect(after.strokeBitmap).toBeUndefined();
      expect(after.strokeColor).toBe('#000000');
    }
  });

  it('trocar as cores leva o bitmap para a outra caixa', () => {
    const bar = toolbarAfter(DEFAULT_TOOLBAR, stroke);
    const swapped = toolbarAfterSwap(bar);
    expect(swapped.fillBitmap).toEqual(AZULEJO);
    expect(swapped.strokeBitmap).toBeUndefined();
    expect(toolbarAfterSwap(swapped).strokeBitmap).toEqual(AZULEJO);
  });
});
