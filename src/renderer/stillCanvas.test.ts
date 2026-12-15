import { describe, expect, it } from 'vitest';
import { applyCtxState, captureCtxState, closePair, compositePair, openPair, teeContext } from './stillCanvas';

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

/**
 * Um contexto que só registra: cada atribuição ("campo=valor") e cada chamada ("método(args)") entra em `log`. O que não é campo vira método, e o método devolve
 * "nome:método" (para saber de qual contexto veio o resultado).
 */
function recorder(name: string) {
  const log: string[] = [];
  const show = (v: unknown): string => (v && typeof v === 'object' && 'name' in v ? String((v as { name: unknown }).name) : String(v));
  const state: Record<string, unknown> = { canvas: { name: `canvas-${name}`, width: 8, height: 4 }, fillStyle: '#000000', globalAlpha: 1, globalCompositeOperation: 'source-over', filter: 'none', shadowColor: 'rgba(0, 0, 0, 0)' };
  const ctx = new Proxy(state, {
    get: (t, p) => (typeof p === 'string' && !(p in t) ? (...args: unknown[]) => (log.push(`${p}(${args.map(show).join(',')})`), `${name}:${p}`) : t[p as string]),
    set: (t, p, v) => ((t[p as string] = v), log.push(`${String(p)}=${show(v)}`), true),
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, log, state, canvas: (state.canvas as { name: string }) as unknown as HTMLCanvasElement };
}

describe('teeContext', () => {
  it('teeContext repete atribuições e chamadas nas duas telas e lê da primeira', () => {
    const a = recorder('a');
    const b = recorder('b');
    const tee = teeContext(a.ctx, b.ctx);
    tee.fillStyle = '#336699';
    tee.globalCompositeOperation = 'multiply';
    tee.setTransform(2, 0, 0, 2, 5, 6);
    tee.fillRect(1, 2, 3, 4);
    tee.save();
    expect(a.log).toEqual(['fillStyle=#336699', 'globalCompositeOperation=multiply', 'setTransform(2,0,0,2,5,6)', 'fillRect(1,2,3,4)', 'save()']);
    expect(b.log).toEqual(a.log);
    // O resultado de uma chamada é o da primeira.
    expect(tee.fillRect(0, 0, 1, 1)).toBe('a:fillRect');
    // A leitura de campo vem da primeira, mesmo que a segunda tenha outro valor.
    a.state.globalAlpha = 0.3;
    b.state.globalAlpha = 0.9;
    expect(tee.globalAlpha).toBe(0.3);
    expect(tee.canvas).toBe(a.canvas);
    expect(tee.fillStyle).toBe('#336699');
  });

  it('teeContext manda get, is, measureText e create só para a primeira', () => {
    const a = recorder('a');
    const b = recorder('b');
    const tee = teeContext(a.ctx, b.ctx);
    expect(tee.getTransform()).toBe('a:getTransform');
    tee.getLineDash();
    tee.getImageData(0, 0, 1, 1);
    tee.isPointInPath(1, 2);
    tee.isPointInStroke(1, 2);
    tee.measureText('x');
    tee.createLinearGradient(0, 0, 1, 1);
    tee.createRadialGradient(0, 0, 1, 1, 1, 2);
    tee.createPattern(a.canvas, 'repeat');
    tee.createImageData(1, 1);
    expect(a.log).toHaveLength(10);
    expect(b.log).toEqual([]);
    // O que escreve vai para as duas, também putImageData e drawImage.
    tee.putImageData({ name: 'img' } as unknown as ImageData, 0, 0);
    tee.drawImage(a.canvas, 0, 0);
    expect(b.log).toEqual(['putImageData(img,0,0)', 'drawImage(canvas-a,0,0)']);
  });

  it('teeContext chama os métodos com o contexto de verdade como this', () => {
    // Um campo privado só se lê no objeto de verdade: com o proxy como `this` o navegador também diria "Illegal invocation".
    class Real {
      #calls = 0;
      readonly canvas = { width: 1, height: 1 };
      save(): void {
        this.#calls++;
      }
      get calls(): number {
        return this.#calls;
      }
      measureText(): number {
        return this.#calls;
      }
    }
    const a = new Real();
    const b = new Real();
    const tee = teeContext(a as unknown as CanvasRenderingContext2D, b as unknown as CanvasRenderingContext2D);
    tee.save();
    tee.save();
    expect(a.calls).toBe(2);
    expect(b.calls).toBe(2);
    expect(tee.measureText('x')).toBe(2);
  });

  it('teeContext leva o estado capturado às duas telas (o switchTo do palco)', () => {
    const a = fakeCtx();
    const b = fakeCtx();
    const tee = teeContext(a.ctx, b.ctx);
    const state = captureCtxState(fakeCtx({ fillStyle: '#112233', lineWidth: 4, globalAlpha: 0.5 }).ctx);
    applyCtxState(tee, state);
    for (const side of [a, b]) {
      expect(side.raw.fillStyle).toBe('#112233');
      expect(side.raw.lineWidth).toBe(4);
      expect(side.raw.globalAlpha).toBe(0.5);
    }
    // E o estado que o palco lê de volta é o da primeira.
    expect(captureCtxState(tee).lineWidth).toBe(4);
  });
});

describe('o par branco e preto', () => {
  const RESET = ['save()', 'setTransform(1,0,0,1,0,0)'];
  const CLEAN = ['globalAlpha=1', 'filter=none', 'shadowColor=rgba(0, 0, 0, 0)'];

  it('openPair, closePair e compositePair: branco, preto, difference, multiply e lighter na identidade, com save e restore', () => {
    const white = recorder('w');
    const black = recorder('k');
    openPair(white.ctx, black.ctx);
    expect(white.log).toEqual([...RESET, 'globalCompositeOperation=source-over', ...CLEAN, 'fillStyle=#ffffff', 'fillRect(0,0,8,4)', 'restore()']);
    expect(black.log).toEqual([...RESET, 'globalCompositeOperation=source-over', ...CLEAN, 'fillStyle=#000000', 'fillRect(0,0,8,4)', 'restore()']);

    white.log.length = 0;
    closePair(white.ctx, black.canvas);
    // branco - preto, canal a canal: o multiplicador.
    expect(white.log).toEqual([...RESET, 'globalCompositeOperation=difference', ...CLEAN, 'drawImage(canvas-k,0,0)', 'restore()']);

    const to = recorder('to');
    compositePair(to.ctx, white.canvas, black.canvas);
    expect(to.log).toEqual([...RESET, ...CLEAN, 'globalCompositeOperation=multiply', 'drawImage(canvas-w,0,0)', 'globalCompositeOperation=lighter', 'drawImage(canvas-k,0,0)', 'restore()']);
  });
});
