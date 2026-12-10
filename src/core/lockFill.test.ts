import { describe, expect, it } from 'vitest';
import { IDENTITY } from './affine';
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
  it('lockFillAfterEyedropper: gradiente liga e põe a matriz da origem; sólido desliga; traço não muda', () => {
    const origin = gradientFill(withMatrix(RAINBOW, { a: 0.2, b: 0, c: 0, d: 0.1, tx: 275, ty: 200 }));
    expect(lockFillAfterEyedropper(FACTORY_LOCK_FILL, { kind: 'fill', fill: origin })).toEqual({ on: true, matrix: origin.gradient!.matrix });
    const on = { on: true, matrix: M };
    expect(lockFillAfterEyedropper(on, { kind: 'fill', fill: solid })).toEqual({ on: false, matrix: M });
    expect(lockFillAfterEyedropper(on, { kind: 'stroke', stroke: { color: '#000000', thickness: 1 } })).toBe(on);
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
