// O bitmap do Color na seleção e na barra: o repintar centra cada região na própria caixa, a barra lembra o último bitmap e
// volta a sólido ao trocar de documento, ao apagar da Library e ao trocar as cores.

import { describe, expect, it } from 'vitest';
import type { Matrix } from './affine';
import { barBitmapFill, type BarBitmap } from './bitmapFill';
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
  toolbarAfterSwap,
  toolbarStyle,
  type PaintChange,
  type ToolbarPaint,
} from './repaint';
import { lift, partsAt, selectAll } from './selection';
import { bitmapFill, gradientFill, mergeShapes, ovalShape, rectangleShape, type Fill, type Shape, type Stroke } from './shape';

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
