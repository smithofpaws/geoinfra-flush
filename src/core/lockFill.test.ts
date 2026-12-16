import { describe, expect, it } from 'vitest';
import { IDENTITY } from './affine';
import { barBitmapFill, bitmapLockMatrix, lockedBitmapMatrix } from './bitmapFill';
import { createDocument, setLayerShape, type FrameContent, type GroupElement } from './document';
import { DEFAULT_BRUSH_OPTIONS, brushStroke } from './brush';
import { DEFAULT_GRADIENT, withMatrix, type Gradient } from './gradient';
import type { Point } from './geometry';
import { paintBucket } from './paint';
import { serializeDocument } from './nfl';
import { emptyShape, fillAt, gradientFill, rectangleShape, type Fill, type Shape } from './shape';
import {
  FACTORY_LOCK_FILL,
  bucketClick,
  lockFillAfterBarGradient,
  lockFillAfterEyedropper,
  lockFillAfterPaint,
  lockedMatrix,
  toggleLockFill,
} from './lockFill';
import { INITIAL_TOOL_OPTION_VALUES } from './toolOptions';

const RAINBOW: Gradient = { ...DEFAULT_GRADIENT, stops: [{ color: '#ff0000', position: 0 }, { color: '#0000ff', position: 255 }] };
const bar = gradientFill(RAINBOW);
const solid: Fill = { color: '#00ff00' };
const M = withMatrix(RAINBOW, { a: 0.2, b: 0, c: 0, d: 0.1, tx: 275, ty: 200 }).matrix;
const content = (shape: Shape, elements: readonly GroupElement[] = []): FrameContent => ({ shape, elements });
const widthPx = (f: Fill | null) => (f?.gradient ? f.gradient.matrix.a * 1638.4 : NaN);

describe('toggleLockFill e lockedMatrix', () => {
  it('toggleLockFill e lockedMatrix: ligado com gradiente dá M; desligado ou cor sólida, undefined', () => {
    const on = toggleLockFill({ on: false, matrix: M });
    expect(on.on).toBe(true);
    expect(lockedMatrix(on, bar)).toBe(M);
    expect(lockedMatrix(toggleLockFill(on), bar)).toBeUndefined();
    expect(lockedMatrix(on, solid)).toBeUndefined();
    expect(lockedMatrix(on, null)).toBeUndefined();
  });
});

describe('matriz travada', () => {
  it('matriz travada: identidade de fábrica; pintura com o Lock Fill desligado a troca, ligado não; gradiente escolhido (refit) volta à identidade', () => {
    expect(FACTORY_LOCK_FILL).toEqual({ on: false, matrix: IDENTITY });
    const painted = gradientFill(withMatrix(RAINBOW, { a: 0.3, b: 0, c: 0, d: 0.3, tx: 10, ty: 20 }));
    const off = lockFillAfterPaint(FACTORY_LOCK_FILL, painted);
    expect(off.matrix).toBe(painted.gradient!.matrix);
    expect(lockFillAfterPaint({ on: true, matrix: M }, painted).matrix).toBe(M);
    expect(lockFillAfterPaint(FACTORY_LOCK_FILL, solid)).toBe(FACTORY_LOCK_FILL);
    expect(lockFillAfterBarGradient({ on: true, matrix: M })).toEqual({ on: true, matrix: IDENTITY });
  });
});

describe('bucketClick', () => {
  const three = (): Shape => ({
    edges: [
      ...rectangleShape({ left: 40, top: 40, right: 140, bottom: 100 }, null, { color: '#000000', thickness: 1 }).edges,
      ...rectangleShape({ left: 200, top: 150, right: 350, bottom: 250 }, null, { color: '#000000', thickness: 1 }).edges,
      ...rectangleShape({ left: 400, top: 300, right: 500, bottom: 380 }, null, { color: '#000000', thickness: 1 }).edges,
    ],
  });
  const opts = { gap: 'none' as const, pixel: 1 };
  const points: Point[] = [[275, 200], [90, 70], [450, 340]];

  it('bucketClick: ligado, três regiões com a mesma matriz (contínuo)', () => {
    let lock = { on: true, matrix: IDENTITY };
    let c = content(three());
    for (const p of points) {
      const r = bucketClick(c, p, bar, 3, opts, lock);
      expect(r.result.kind).toBe('painted');
      if (r.result.kind === 'painted') c = r.result.content;
      lock = r.lock;
    }
    for (const p of points) expect(fillAt(c.shape, p)!.gradient!.matrix).toEqual(IDENTITY);
    expect(lock.matrix).toEqual(IDENTITY);
  });
  it('bucketClick: desligado ajusta à região e ela vira M; a mesma região igual não muda (changed false)', () => {
    const r = bucketClick(content(three()), [90, 70], bar, 3, opts, FACTORY_LOCK_FILL);
    expect(r.result.kind === 'painted' && r.result.changed).toBe(true);
    const c = (r.result as { content: FrameContent }).content;
    expect(widthPx(fillAt(c.shape, [90, 70]))).toBeCloseTo(100, 1);
    expect(r.lock.matrix).toEqual(fillAt(c.shape, [90, 70])!.gradient!.matrix);
    const on = { on: true, matrix: r.lock.matrix };
    const again = bucketClick(c, [90, 70], bar, 3, opts, on);
    expect(again.result.kind === 'painted' && again.result.changed).toBe(false);
  });
  it('bucketClick: Drawing Object pintado na geometria posta e M da pintura', () => {
    const el: GroupElement = {
      kind: 'group',
      drawingObject: true,
      shape: rectangleShape({ left: 0, top: 0, right: 100, bottom: 60 }, { color: '#cccccc' }, { color: '#000000', thickness: 1 }),
      elements: [],
    };
    const r = bucketClick(content(emptyShape(), [el]), [50, 30], bar, 3, opts, FACTORY_LOCK_FILL);
    expect(r.result.kind).toBe('painted');
    expect(r.lock.matrix.a * 1638.4).toBeCloseTo(100, 1);
  });
});

describe('paintBucket com options.lock', () => {
  const box = rectangleShape({ left: 0, top: 0, right: 100, bottom: 60 }, null, { color: '#000000', thickness: 1 });
  it('paintBucket com options.lock: o gradiente com a matriz como está, sem fitBucketFill; cor sólida igual', () => {
    const out = paintBucket(box, [50, 30], bar, { gap: 'none', pixel: 1, lock: M })!;
    expect(fillAt(out, [50, 30])!.gradient!.matrix).toEqual(M);
    const fitted = paintBucket(box, [50, 30], bar, { gap: 'none', pixel: 1 })!;
    expect(fillAt(fitted, [50, 30])!.gradient!.matrix).not.toEqual(M);
    const plain = paintBucket(box, [50, 30], solid, { gap: 'none', pixel: 1, lock: M })!;
    expect(fillAt(plain, [50, 30])).toEqual(solid);
  });
});

describe('brushStroke com o Lock Fill', () => {
  it('brushStroke com o Lock Fill: a passada com a matriz travada; edit.fill é o preenchimento da passada', () => {
    const path: Point[] = [[60, 300], [160, 300], [260, 300], [360, 300]];
    const opts = { ...DEFAULT_BRUSH_OPTIONS, size: 8 };
    const locked = brushStroke(content(emptyShape()), null, path, opts, bar, 1, false, M)!;
    expect(locked.fill.gradient!.matrix).toEqual(M);
    expect(fillAt(locked.content.shape, [200, 300])!.gradient!.matrix).toEqual(M);
    const free = brushStroke(content(emptyShape()), null, path, opts, bar, 1, false)!;
    expect(free.fill.gradient!.matrix).not.toEqual(M);
  });
});

describe('lockFillAfterEyedropper', () => {
  it('lockFillAfterEyedropper: gradiente liga e põe a matriz da origem; sólido liga e mantém a matriz; traço não muda', () => {
    const origin = gradientFill(withMatrix(RAINBOW, { a: 0.2, b: 0, c: 0, d: 0.1, tx: 275, ty: 200 }));
    expect(lockFillAfterEyedropper(FACTORY_LOCK_FILL, { kind: 'fill', fill: origin })).toEqual({ on: true, matrix: origin.gradient!.matrix });
    const on = { on: true, matrix: M };
    const off = { on: false, matrix: M };
    // A cor sólida também liga (vindo desligado ou ligado), e a matriz de antes fica.
    expect(lockFillAfterEyedropper(off, { kind: 'fill', fill: solid })).toEqual({ on: true, matrix: M });
    expect(lockFillAfterEyedropper(on, { kind: 'fill', fill: solid })).toEqual({ on: true, matrix: M });
    // O mesmo vale para a hachura.
    expect(lockFillAfterEyedropper(off, { kind: 'fill', fill: { color: '#cccccc', hatch: { source: { preset: 'diagonal' }, matrix: IDENTITY } } })).toEqual({ on: true, matrix: M });
    expect(lockFillAfterEyedropper(on, { kind: 'stroke', stroke: { color: '#000000', thickness: 1 } })).toBe(on);
    expect(lockFillAfterEyedropper(off, { kind: 'stroke', stroke: { color: '#000000', thickness: 1 } })).toBe(off);
  });
});

describe('Lock Fill é do programa', () => {
  it('Lock Fill é do programa: FACTORY_LOCK_FILL desligado = INITIAL_TOOL_OPTION_VALUES.lockFill; serializeDocument não muda com ele', () => {
    expect(FACTORY_LOCK_FILL.on).toBe(INITIAL_TOOL_OPTION_VALUES.lockFill);
    const doc = setLayerShape(createDocument('g'), 0, 0, rectangleShape({ left: 0, top: 0, right: 10, bottom: 10 }, solid, null));
    const before = serializeDocument(doc);
    toggleLockFill(FACTORY_LOCK_FILL);
    expect(serializeDocument(doc)).toBe(before);
    expect(before).not.toContain('lockFill');
  });
});

describe('Lock Fill com bitmap', () => {
  const azulejo = barBitmapFill({ mediaId: 'media-1', width: 120, height: 80 });
  const faixas = barBitmapFill({ mediaId: 'media-2', width: 48, height: 96 });
  const jsfl = { a: 20, b: 0, c: 0, d: 20, tx: 45, ty: 40 };
  const rect = (left: number, top: number, right: number, bottom: number): Shape => rectangleShape({ left, top, right, bottom }, null, { color: '#000000', thickness: 1 });
  const bitmapAt = (c: FrameContent, p: Point) => fillAt(c.shape, p)!.bitmap!.matrix;

  it('o Lock Fill com bitmap usa a matriz travada dividida por 20', () => {
    // Ligado com bitmap dá M; desligado ou cor sólida, undefined.
    const on = { on: true, matrix: jsfl };
    expect(lockedMatrix(on, azulejo)).toBe(jsfl);
    expect(lockedMatrix({ on: false, matrix: jsfl }, azulejo)).toBeUndefined();
    expect(lockedMatrix(on, solid)).toBeUndefined();
    // Depois de uma pintura sem o Lock Fill a matriz dela vira M (a..d × 20).
    const painted: Fill = { ...azulejo, bitmap: { ...azulejo.bitmap!, matrix: { a: 1, b: 0, c: 0, d: 1, tx: 45, ty: 40 } } };
    expect(lockFillAfterPaint(FACTORY_LOCK_FILL, painted).matrix).toEqual(jsfl);
    expect(lockFillAfterPaint({ on: true, matrix: M }, painted).matrix).toBe(M);
    // Escolher da lista volta M à identidade, que dá um pixel do bitmap por twip.
    expect(lockFillAfterBarGradient({ on: true, matrix: jsfl })).toEqual({ on: true, matrix: IDENTITY });
  });

  it('o balde com bitmap: sem Lock Fill centra e a matriz vira M; com ele a região seguinte recebe a mesma matriz', () => {
    const shapes = { edges: [...rect(30, 30, 180, 130).edges, ...rect(220, 30, 380, 130).edges] };
    const first = bucketClick(content(shapes), [100, 60], azulejo, 3, { gap: 'none', pixel: 1 }, FACTORY_LOCK_FILL);
    expect(first.result.kind === 'painted' && first.result.changed).toBe(true);
    const c1 = (first.result as { content: FrameContent }).content;
    expect(bitmapAt(c1, [100, 60])).toEqual({ a: 1, b: 0, c: 0, d: 1, tx: 45, ty: 40 });
    expect(first.lock.matrix).toEqual(jsfl);
    const second = bucketClick(c1, [300, 60], azulejo, 3, { gap: 'none', pixel: 1 }, { ...first.lock, on: true });
    const c2 = (second.result as { content: FrameContent }).content;
    expect(bitmapAt(c2, [300, 60])).toEqual({ a: 1, b: 0, c: 0, d: 1, tx: 45, ty: 40 });
    expect(second.lock.matrix).toEqual(jsfl);
    // Desligado de novo, o balde volta a centrar (faixas).
    const third = bucketClick(c2, [300, 60], faixas, 3, { gap: 'none', pixel: 1 }, { ...second.lock, on: false });
    expect(bitmapAt((third.result as { content: FrameContent }).content, [300, 60])).toEqual({ a: 1, b: 0, c: 0, d: 1, tx: 276, ty: 32 });
  });

  it('a pincelada com bitmap leva a matriz travada e, sem Lock Fill, a da origem vira M', () => {
    const path: Point[] = [[100, 100], [200, 120]];
    const edit = brushStroke(content(emptyShape()), null, path, DEFAULT_BRUSH_OPTIONS, azulejo, 1, false)!;
    expect(edit.fill.bitmap!.matrix).toEqual({ a: 1, b: 0, c: 0, d: 1, tx: -60, ty: -40 });
    expect(lockFillAfterPaint(FACTORY_LOCK_FILL, edit.fill).matrix).toEqual({ a: 20, b: 0, c: 0, d: 20, tx: -60, ty: -40 });
    const locked = brushStroke(content(emptyShape()), null, path, DEFAULT_BRUSH_OPTIONS, azulejo, 1, false, jsfl)!;
    expect(locked.fill.bitmap!.matrix).toEqual({ a: 1, b: 0, c: 0, d: 1, tx: 45, ty: 40 });
  });

  // A origem do Eyedropper: o bitmap 1,2× e girado 30°, a..d na grade de 1/65536 do arquivo (em unidades de 1 pixel por pixel ÷ 20).
  const origin: Fill = { ...azulejo, bitmap: { ...azulejo.bitmap!, matrix: { a: 1362140 / 65536 / 20, b: 786420 / 65536 / 20, c: -786420 / 65536 / 20, d: 1362140 / 65536 / 20, tx: 90, ty: 20 } } };
  const pickedOrigin = { kind: 'fill' as const, fill: origin };

  it('lockFillAfterEyedropper com bitmap: liga com a matriz da origem nas unidades do gradiente; pixel de bitmap não separado não muda nada', () => {
    const state = lockFillAfterEyedropper(FACTORY_LOCK_FILL, pickedOrigin);
    expect(state).toEqual({ on: true, matrix: bitmapLockMatrix(origin.bitmap!.matrix) });
    // Dividida por 20 de novo, a matriz volta exatamente à da origem (é o que o balde pinta).
    expect(lockedBitmapMatrix(state.matrix)).toEqual(origin.bitmap!.matrix);
    expect(lockedMatrix(state, origin)).toBe(state.matrix);
    // Vindo ligado, a matriz de antes é trocada pela da origem.
    expect(lockFillAfterEyedropper({ on: true, matrix: jsfl }, pickedOrigin)).toEqual(state);
    // O pixel de um bitmap não separado: o mesmo estado (o mesmo objeto), ligado ou desligado.
    const off = { on: false, matrix: jsfl };
    const on = { on: true, matrix: jsfl };
    expect(lockFillAfterEyedropper(off, { kind: 'pixel', color: '#3c3c5f84' })).toBe(off);
    expect(lockFillAfterEyedropper(on, { kind: 'pixel', color: '#01010100' })).toBe(on);
  });

  it('o balde depois do Eyedropper num bitmap: ligado pinta com a matriz exata da origem, desligado centra na região, religado usa a do último balde', () => {
    const shapes: Shape = { edges: [...rect(30, 30, 180, 130).edges, ...rect(220, 30, 380, 130).edges, ...rect(30, 170, 180, 270).edges] };
    const input = content(shapes);
    const before = JSON.stringify(input);
    const options = { gap: 'none' as const, pixel: 1 };
    const matrixAt = (c: FrameContent, p: Point) => fillAt(c.shape, p)!.bitmap!.matrix;
    // Uma barra do Eyedropper: o bitmap com a matriz base (o original mostra a identidade; a da origem fica no Lock Fill).
    const bar = barBitmapFill({ mediaId: 'media-1', width: 120, height: 80 });
    const lock0 = lockFillAfterEyedropper(FACTORY_LOCK_FILL, pickedOrigin);

    const first = bucketClick(input, [100, 60], bar, 3, options, lock0);
    const c1 = (first.result as { content: FrameContent }).content;
    expect(matrixAt(c1, [100, 60])).toEqual(origin.bitmap!.matrix);
    expect(first.lock).toBe(lock0);
    // Desligado à mão: 1:1, sem giro, no meio da caixa da região (centro 300, 80); o desenho fica sem a escala e o giro da origem.
    const second = bucketClick(c1, [300, 60], bar, 3, options, toggleLockFill(first.lock));
    const c2 = (second.result as { content: FrameContent }).content;
    expect(matrixAt(c2, [300, 60])).toEqual({ a: 1, b: 0, c: 0, d: 1, tx: 240, ty: 40 });
    expect(second.lock).toEqual({ on: false, matrix: { a: 20, b: 0, c: 0, d: 20, tx: 240, ty: 40 } });
    // Religado: a região seguinte recebe a matriz do último balde sem o Lock Fill.
    const third = bucketClick(c2, [100, 200], bar, 3, options, toggleLockFill(second.lock));
    expect(matrixAt((third.result as { content: FrameContent }).content, [100, 200])).toEqual({ a: 1, b: 0, c: 0, d: 1, tx: 240, ty: 40 });
    // O conteúdo de entrada não muda.
    expect(JSON.stringify(input)).toBe(before);
  });
});
