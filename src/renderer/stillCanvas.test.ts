import { describe, expect, it } from 'vitest';
import { applyCtxState, captureCtxState } from './stillCanvas';

/** Um contexto falso (sem DOM): os campos de estado são propriedades comuns; o tracejado e a transformação ficam em métodos. */
function fakeCtx(over: Record<string, unknown> = {}) {
  let dash: number[] = [];
  const calls: string[] = [];
  const ctx = {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    miterLimit: 10,
    lineDashOffset: 0,
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    font: '10px sans-serif',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    direction: 'inherit',
    fontKerning: 'auto',
    letterSpacing: '0px',
    wordSpacing: '0px',
    imageSmoothingEnabled: true,
    imageSmoothingQuality: 'low',
    filter: 'none',
    shadowBlur: 0,
    shadowColor: 'rgba(0, 0, 0, 0)',
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    getLineDash: () => dash,
    setLineDash: (d: number[]) => {
      dash = [...d];
    },
    setTransform: () => calls.push('setTransform'),
    transform: () => calls.push('transform'),
    translate: () => calls.push('translate'),
    scale: () => calls.push('scale'),
    save: () => calls.push('save'),
    restore: () => calls.push('restore'),
    clip: () => calls.push('clip'),
    ...over,
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls, raw: ctx as Record<string, unknown> };
}

describe('stillCanvas', () => {
  it('captureCtxState e applyCtxState levam todos os campos, inclusive o tracejado', () => {
    const a = fakeCtx();
    Object.assign(a.raw, {
      fillStyle: '#336699',
      strokeStyle: '#ff0000',
      lineWidth: 3.5,
      lineCap: 'round',
      lineJoin: 'bevel',
      miterLimit: 2,
      lineDashOffset: 4,
      globalAlpha: 0.4,
      globalCompositeOperation: 'destination-over',
      font: 'bold 12px serif',
      textAlign: 'center',
      textBaseline: 'top',
      direction: 'rtl',
      fontKerning: 'none',
      letterSpacing: '2px',
      wordSpacing: '3px',
      imageSmoothingEnabled: false,
      imageSmoothingQuality: 'high',
      filter: 'blur(2px)',
      shadowBlur: 5,
      shadowColor: 'red',
      shadowOffsetX: 1,
      shadowOffsetY: 2,
    });
    a.ctx.setLineDash([4, 2, 1]);
    const state = captureCtxState(a.ctx);
    // O estado é uma cópia: mexer no contexto depois não muda o que foi capturado.
    a.ctx.setLineDash([9]);
    a.raw.lineWidth = 99;
    expect(state.lineDash).toEqual([4, 2, 1]);
    expect(state.lineWidth).toBe(3.5);
    const b = fakeCtx();
    applyCtxState(b.ctx, state);
    const { getLineDash: _g, setLineDash: _s, setTransform: _t, transform: _x, translate: _y, scale: _z, save: _a, restore: _b, clip: _c, ...fields } = b.raw;
    const { lineDash: _d, ...expected } = state as unknown as Record<string, unknown>;
    expect(fields).toEqual(expected);
    expect(b.ctx.getLineDash()).toEqual([4, 2, 1]);
  });

  it('applyCtxState não mexe na transformação', () => {
    const a = fakeCtx();
    const state = captureCtxState(a.ctx);
    const b = fakeCtx();
    applyCtxState(b.ctx, state);
    expect(b.calls).toEqual([]);
  });

  it('applyCtxState não escreve o que o contexto não conhece', () => {
    const a = fakeCtx();
    const state = captureCtxState(a.ctx);
    const old = fakeCtx();
    delete old.raw.letterSpacing;
    applyCtxState(old.ctx, state);
    expect('letterSpacing' in old.raw).toBe(false);
  });
});
