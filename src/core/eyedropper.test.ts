// O clique do Eyedropper num conteúdo de quadro: o elemento de cima sob o ponto decide (bitmap → pixel; grupo, instância, Drawing Object,
// texto → nada); sem elemento, o desenho solto. Os pixels entram por PixelColorSource, sem DOM.

import { describe, expect, it } from 'vitest';
import { barBitmapFill, bitmapSizesOf } from './bitmapFill';
import { bitmapElement } from './bitmap';
import type { BitmapItem, FrameContent, GroupElement, MediaItem } from './document';
import { NO_PIXEL_COLORS, eyedropperOnContent, eyedropperOnElements, eyedropperOnStage, pixelColorSource, type EyedropperClick, type PixelColorSource } from './eyedropper';
import { emptyShape, rectangleShape, type Fill, type Shape } from './shape';
import { toolbarAfterEyedropper, toolbarStyle, DEFAULT_TOOLBAR } from './repaint';
import { bucketStepAction, stepRecord } from './historyPanel';
import { FACTORY_LOCK_FILL, bucketClick, lockFillAfterEyedropper } from './lockFill';
import { IDENTITY, translation } from './affine';
import { createDocument, setFrameContent } from './document';
import { repaintStageSelection, selectAllOnLayers } from './multiLayer';
import { fakeEnvironment, sampleField, sampleRun, textElement } from './text/fixtures';

const item = (id: string, over: Partial<BitmapItem> = {}): BitmapItem => ({
  kind: 'bitmap',
  id,
  name: `${id}.png`,
  width: 40,
  height: 30,
  compression: 'lossless',
  data: { format: 'lossless', hasAlpha: true, zlib: new Uint8Array(0) },
  ...over,
});
const MEDIA: readonly MediaItem[] = [item('media-1'), item('media-2', { width: 48, height: 96, data: { format: 'lossless', hasAlpha: false, zlib: new Uint8Array(0) } })];

// Pixel guardado fictício: R = x, G = y, B = 7 e alfa 200; o item sem alfa devolve o alfa que o arquivo não tem (17).
const pixelOf = (id: string, x: number, y: number) => [x, y, 7, id === 'media-2' ? 17 : 200] as const;
const colors: PixelColorSource = pixelColorSource(MEDIA, pixelOf);

const BLACK = { color: '#000000', thickness: 1 };
const content = (shape: Shape = emptyShape(), elements: readonly GroupElement[] = []): FrameContent => ({ shape, elements });
// Escala 3 em (20, 120): o pixel é floor((x − 20) / 3), floor((y − 120) / 3).
const at3 = (id: string, w: number, h: number): GroupElement => bitmapElement({ id, width: w, height: h }, { a: 3, b: 0, c: 0, d: 3, tx: 20, ty: 120 });

describe('pixelColorSource', () => {
  it('pixelColorSource: a cor do pixel do item (com alfa só no que tem), e nada para item que não existe ou pixel não decodificado', () => {
    expect(colors('media-1', 5, 9)).toBe('#050907c8');
    expect(colors('media-2', 5, 9)).toBe('#050907');
    expect(colors('media-9', 0, 0)).toBeNull();
    expect(pixelColorSource(MEDIA, () => null)('media-1', 0, 0)).toBeNull();
    expect(NO_PIXEL_COLORS('media-1', 0, 0)).toBeNull();
    // JPEG: sem alfa mesmo que o pixel dê 255.
    const jpeg = pixelColorSource([item('media-3', { compression: 'photo', data: { format: 'jpeg', bytes: new Uint8Array(0) } })], () => [1, 2, 3, 128]);
    expect(jpeg('media-3', 0, 0)).toBe('#010203');
  });
});

describe('eyedropperOnContent', () => {
  it('eyedropperOnContent: bitmap não separado dá a cor do pixel sob o clique pela inversa da matriz', () => {
    const c = content(emptyShape(), [at3('media-1', 40, 30)]);
    const before = JSON.stringify(c);
    // O ponto (36, 150.5) é o pixel (5, 10).
    expect(eyedropperOnContent(c, [36, 150.5], 3, colors)).toEqual({ kind: 'picked', picked: { kind: 'pixel', color: '#050a07c8' } });
    expect(eyedropperOnContent(c, [20.5, 120.5], 0, colors)).toEqual({ kind: 'picked', picked: { kind: 'pixel', color: '#000007c8' } });
    // O clique um pouco fora, dentro da tolerância, pega o pixel da borda.
    expect(eyedropperOnContent(c, [19, 119], 3, colors)).toEqual({ kind: 'picked', picked: { kind: 'pixel', color: '#000007c8' } });
    // O pixel transparente guardado dá a cor do original.
    const clear = pixelColorSource(MEDIA, () => [9, 9, 9, 0]);
    expect(eyedropperOnContent(c, [36, 150.5], 3, clear)).toEqual({ kind: 'picked', picked: { kind: 'pixel', color: '#01010100' } });
    expect(JSON.stringify(c)).toBe(before);
  });

  it('eyedropperOnContent: o bitmap de cima vence o desenho solto embaixo; o de baixo, só onde o de cima não está', () => {
    const under = rectangleShape({ left: 0, top: 100, right: 100, bottom: 200 }, { color: '#00ff00' }, null);
    const c = content(under, [at3('media-1', 40, 30)]);
    expect(eyedropperOnContent(c, [36, 150.5], 3, colors).kind).toBe('picked');
    expect(eyedropperOnContent(c, [36, 150.5], 3, colors)).toMatchObject({ picked: { kind: 'pixel' } });
    expect(eyedropperOnContent(c, [10, 110], 0, colors)).toEqual({ kind: 'picked', picked: { kind: 'fill', fill: { color: '#00ff00' } } });
  });

  it('eyedropperOnContent: pixel sem dados bloqueia e fora de tudo não acha nada', () => {
    const c = content(rectangleShape({ left: 200, top: 200, right: 260, bottom: 240 }, { color: '#ff0000' }, null), [at3('media-1', 40, 30)]);
    // Bitmap ainda não decodificado, ou sem item: o clique não faz nada e não passa ao desenho de baixo.
    expect(eyedropperOnContent(c, [36, 150.5], 3, NO_PIXEL_COLORS)).toEqual({ kind: 'blocked' });
    expect(eyedropperOnContent(c, [36, 150.5], 3, pixelColorSource([], pixelOf))).toEqual({ kind: 'blocked' });
    // Fora de tudo: 'none' (quem chama passa à camada de baixo).
    expect(eyedropperOnContent(c, [400, 400], 3, colors)).toEqual({ kind: 'none' });
    expect(eyedropperOnContent(content(), [10, 10], 3, colors)).toEqual({ kind: 'none' });
  });

  it('eyedropperOnContent: preenchimento de bitmap da forma solta vem com a matriz da origem', () => {
    const matrix = { a: 1.0392, b: 0.6, c: -0.6, d: 1.0392, tx: 90, ty: 20 };
    const origin: Fill = { ...barBitmapFill({ mediaId: 'media-1', width: 40, height: 30 }), bitmap: { mediaId: 'media-1', matrix } };
    const c = content(rectangleShape({ left: 30, top: 30, right: 130, bottom: 110 }, origin, null));
    const hit = eyedropperOnContent(c, [80, 60], 3, colors);
    expect(hit).toEqual({ kind: 'picked', picked: { kind: 'fill', fill: origin } });
    if (hit.kind === 'picked' && hit.picked.kind === 'fill') expect(hit.picked.fill.bitmap!.matrix).toEqual(matrix);
    // O traço (perto da borda) também é pego, como sempre.
    const stroked = content(rectangleShape({ left: 30, top: 30, right: 130, bottom: 110 }, origin, BLACK));
    expect(eyedropperOnContent(stroked, [80, 30.2], 2, colors)).toEqual({ kind: 'picked', picked: { kind: 'stroke', stroke: BLACK } });
  });

  it('eyedropperOnContent: grupo, instância e Drawing Object por cima bloqueiam, mesmo com bitmap dentro', () => {
    const inner = rectangleShape({ left: 50, top: 50, right: 150, bottom: 150 }, barBitmapFill({ mediaId: 'media-1', width: 40, height: 30 }), null);
    const under = rectangleShape({ left: 0, top: 0, right: 300, bottom: 300 }, { color: '#00ff00' }, null);
    const group: GroupElement = { kind: 'group', shape: inner, elements: [] };
    const withBitmap: GroupElement = { kind: 'group', shape: emptyShape(), elements: [bitmapElement({ id: 'media-1', width: 100, height: 100 }, { ...IDENTITY, tx: 50, ty: 50 })] };
    const drawing: GroupElement = { kind: 'group', shape: inner, elements: [], drawingObject: true };
    const instance: GroupElement = { kind: 'group', shape: inner, elements: [], instance: { symbolId: 'sym-1', type: 'graphic' } };
    for (const element of [group, withBitmap, drawing, instance]) {
      // O desenho solto embaixo também fica de fora: o clique não faz nada.
      expect(eyedropperOnContent(content(under, [element]), [100, 100], 3, colors)).toEqual({ kind: 'blocked' });
    }
    // Fora do elemento, o desenho solto continua sendo pego.
    expect(eyedropperOnContent(content(under, [group]), [250, 250], 3, colors)).toEqual({ kind: 'picked', picked: { kind: 'fill', fill: { color: '#00ff00' } } });
  });

  it('o balde com o bitmap pego grava Fill Bitmap e o Eyedropper não grava nada', () => {
    const matrix = { a: 1.0392, b: 0.6, c: -0.6, d: 1.0392, tx: 90, ty: 20 };
    const origin: Fill = { ...barBitmapFill({ mediaId: 'media-1', width: 40, height: 30 }), bitmap: { mediaId: 'media-1', matrix } };
    const c = content({ edges: [...rectangleShape({ left: 30, top: 30, right: 130, bottom: 110 }, origin, null).edges, ...rectangleShape({ left: 200, top: 30, right: 300, bottom: 110 }, null, BLACK).edges] });
    const before = JSON.stringify(c);
    const hit = eyedropperOnContent(c, [80, 60], 3, colors);
    expect(hit.kind).toBe('picked');
    const picked = (hit as { picked: Parameters<typeof lockFillAfterEyedropper>[1] }).picked;
    const after = toolbarAfterEyedropper(DEFAULT_TOOLBAR, picked, true, bitmapSizesOf(MEDIA));
    const lock = lockFillAfterEyedropper(FACTORY_LOCK_FILL, picked);
    // O Eyedropper só mexe na barra e no Lock Fill: o conteúdo é o mesmo e nenhum passo nasce dele.
    expect(JSON.stringify(c)).toBe(before);
    expect(after.tool).toBe('paintBucket');
    const fill = toolbarStyle(after.toolbar, 'paintBucket').fill!;
    expect(stepRecord(bucketStepAction(fill)).name).toBe('Fill Bitmap');
    // O balde seguinte pinta com a matriz da origem (Lock Fill ligado), uma linha "Fill Bitmap" por clique.
    const painted = bucketClick(c, [250, 70], fill, 3, { gap: 'none', pixel: 1 }, lock);
    expect(painted.result.kind).toBe('painted');
  });
});

describe('eyedropperOnStage', () => {
  const fonts = fakeEnvironment();
  const object: GroupElement = { kind: 'group', drawingObject: true, shape: rectangleShape({ left: 0, top: 0, right: 40, bottom: 40 }, { color: '#00ff00' }, null), elements: [], matrix: translation(100, 0) };
  const group: GroupElement = { kind: 'group', shape: emptyShape(), elements: [object] };
  const text = textElement(sampleField({ area: { minX: 0, minY: 0, maxX: 60, maxY: 100 }, runs: [sampleRun({ characters: 'A', postScript: 'Fake', face: 'Fake', size: 100, fillColor: '#cc3366' })] }), { matrix: translation(200, 0) });
  const base = rectangleShape({ left: 0, top: 100, right: 40, bottom: 140 }, { color: '#999999' }, null);
  const doc = setFrameContent(createDocument(), 0, 0, content(base, [object, text]));
  const click = (p: [number, number], onStage = true): EyedropperClick => ({ frame: 0, p, tolerance: 3, colorOf: NO_PIXEL_COLORS, fonts, onStage });
  const sel = selectAllOnLayers(doc, 0).selection!;

  it('com seleção o clique pega o fundo, o Drawing Object e a letra; sem seleção, não', () => {
    expect(eyedropperOnStage(doc, sel, click([120, 20]))).toEqual({ kind: 'fill', fill: { color: '#00ff00' } });
    expect(eyedropperOnStage(doc, sel, click([230, 50]))).toEqual({ kind: 'text', color: '#cc3366' });
    expect(eyedropperOnStage(doc, sel, click([400, 300]))).toEqual({ kind: 'fill', fill: { color: doc.backgroundColor } });
    expect(eyedropperOnStage(doc, sel, click([400, 300], false))).toBeNull();
    for (const p of [[120, 20], [230, 50], [400, 300]] as const) expect(eyedropperOnStage(doc, null, click([...p])), `${p}`).toBeNull();
    expect(eyedropperOnStage(doc, null, click([20, 120]))).toEqual({ kind: 'fill', fill: { color: '#999999' } });
    // Grupo comum não deixa pegar nem o que está embaixo, nem o fundo.
    expect(eyedropperOnElements(content(base, [group]), [120, 20], 3, NO_PIXEL_COLORS, fonts)).toEqual({ kind: 'blocked' });
  });

  it('a origem é o desenho como aparece, com a seleção repintada', () => {
    const edit = repaintStageSelection(doc, sel, { kind: 'fillColor', color: '#123456' })!;
    const before = JSON.stringify(edit.doc);
    expect(eyedropperOnStage(edit.doc, edit.selection, click([20, 120]))).toEqual({ kind: 'fill', fill: { color: '#123456' } });
    expect(JSON.stringify(edit.doc)).toBe(before);
  });
});
