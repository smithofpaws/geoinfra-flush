import { runInNewContext } from 'node:vm';
import { it, expect } from 'vitest';
import { buildHtmlMovie } from '../../core/htmlCanvas/build';
import { nestedDocument } from '../../core/htmlCanvas/htmlScenario';
import { scriptSafeJson } from '../../core/htmlCanvas/page';
import { loadPlayerSource } from './playerSource';

// O player de verdade (o build do módulo virtual) rodando num DOM de mentira: lê os dados, põe o canvas na janela, responde à API de teste e ao ponteiro, e recusa dados de outra versão.
// O que só o Chromium mostra (os pixels) é do roteiro e2e; aqui se pega o erro de execução da página sem abrir o Electron.
async function boot(dataText: string) {
  const player = await loadPlayerSource();
  const calls: string[] = [];
  const ctxFor = (canvas: unknown) =>
    new Proxy(
      { canvas },
      {
        get(target, prop) {
          if (prop in target) return (target as Record<string | symbol, unknown>)[prop];
          if (prop === 'getImageData') return (_x: number, _y: number, w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) });
          if (prop === 'getTransform') return () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });
          if (prop === 'getContextAttributes') return () => ({ willReadFrequently: true });
          return (..._args: unknown[]) => {
            calls.push(String(prop));
            return undefined;
          };
        },
        set() {
          return true;
        },
      },
    );
  const listeners: Record<string, ((e: unknown) => void)[]> = {};
  const makeCanvas = () => {
    const c: Record<string, unknown> = { width: 300, height: 150, style: {}, addEventListener: (t: string, f: (e: unknown) => void) => (listeners[t] ??= []).push(f), setPointerCapture: () => undefined };
    c.getContext = () => ctxFor(c);
    return c;
  };
  const canvas = makeCanvas();
  const dataScript = { textContent: dataText };
  const frames: ((t: number) => void)[] = [];
  const body: { textContent?: string } = {};
  const sandbox: Record<string, unknown> = {
    document: {
      getElementById: (id: string) => (id === 'nf-stage' ? canvas : id === 'nf-movie' ? dataScript : null),
      documentElement: { clientWidth: 800, clientHeight: 600 },
      body,
      createElement: () => makeCanvas(),
    },
    requestAnimationFrame: (cb: (t: number) => void) => frames.push(cb),
    performance: { now: () => 0 },
    btoa: (s: string) => Buffer.from(s, 'latin1').toString('base64'),
    Path2D: class { addPath() {} moveTo() {} lineTo() {} quadraticCurveTo() {} closePath() {} arc() {} rect() {} },
    DOMMatrix: class { constructor(public a: unknown) {} },
    ImageData: class { constructor(public data: unknown, public width: number, public height: number) {} },
    Blob: class {},
    createImageBitmap: async () => ({ width: 1, height: 1, close() {} }),
    JSON,
    Math,
    Object,
    Array,
    Map,
    Set,
    WeakMap,
    WeakSet,
    Uint8Array,
    Uint8ClampedArray,
    Uint32Array,
    Float64Array,
    Number,
    String,
    Error,
    Promise,
    TextEncoder,
    TextDecoder,
    DataView,
    ArrayBuffer,
    Symbol,
    RegExp,
    Date,
    Infinity,
    NaN,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    console,
    Boolean,
    Int32Array,
    Float32Array,
    Uint16Array,
    Int16Array,
    Int8Array,
    BigInt,
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.devicePixelRatio = 2;
  sandbox.addEventListener = () => undefined;
  runInNewContext(player, sandbox);
  await new Promise((r) => setTimeout(r, 50));
  const api = (sandbox as { CanvasPlayer?: PageApi }).CanvasPlayer!;
  return { api, canvas, body, frames, listeners, calls };
}

interface PageApi {
  ready: boolean;
  error?: string;
  layout(): Record<string, number>;
  state(): Record<string, unknown>;
  renderFrame(r: unknown): { width: number; height: number; rgba: string };
  seek(n: number, c?: string): void;
  pause(): void;
}

const dataOf = (doc = nestedDocument(6), over: Record<string, unknown> = {}) => {
  const { movie } = buildHtmlMovie(doc);
  return scriptSafeJson({ ...movie, fit: true, bitmaps: [], fonts: { mapping: [], defaultFont: '_sans', defaultStyle: '', faces: [], embedded: [] }, ...over });
};

it('smoke da página com um DOM de mentira', async () => {
  const { api, canvas, body, frames, listeners, calls } = await boot(dataOf());
  expect(body.textContent).toBeUndefined();
  expect(api.error).toBeUndefined();
  expect(api.ready).toBe(true);
  // O canvas na janela: 550 x 400 em 800 x 600, dpr 2: escala 1,4545 x 2.
  expect(api.layout()).toMatchObject({ pixelWidth: 1600, pixelHeight: 1164, cssWidth: 800, cssHeight: 582 });
  expect((canvas.width as number)).toBe(1600);
  expect(api.state()).toMatchObject({ scene: 0, frame: 0, total: 6, playing: true });
  const r = api.renderFrame({ movieFrame: 1, scale: 1, clips: 'first' });
  expect([r.width, r.height]).toEqual([550, 400]);
  expect(Buffer.from(r.rgba, 'base64').length).toBe(550 * 400 * 4);
  api.seek(3, 'keep');
  api.pause();
  // Um tique do relógio: 0 ms -> 3 quadros depois (24 fps: 125 ms).
  frames.shift()!(0);
  expect(api.state()).toMatchObject({ frame: 3, playing: false });
  // O ponteiro: um movimento no canto não acha botão.
  for (const f of listeners.pointermove ?? []) f({ clientX: 5, clientY: 5, pointerId: 1 });
  expect(api.state().over).toBeNull();
  expect(calls.length).toBeGreaterThan(0);
});

it('dados de outra versão: a página diz o erro e não toca', async () => {
  const { api, body } = await boot(dataOf(nestedDocument(6), { v: 99 }));
  expect(api.ready).toBe(false);
  expect(api.error).toContain('version 99');
  expect(body.textContent).toContain('version 99');
});
