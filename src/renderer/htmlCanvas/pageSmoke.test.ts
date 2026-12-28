import { runInNewContext } from 'node:vm';
import { it, expect } from 'vitest';
import { buildHtmlMovie } from '../../core/htmlCanvas/build';
import { nestedDocument, pageMovie, slidesDocument } from '../../core/htmlCanvas/htmlScenario';
import { scriptSafeJson } from '../../core/htmlCanvas/page';
import { loadPlayerSource } from './playerSource';

// O player de verdade (o build do módulo virtual) rodando num DOM de mentira: lê os dados, põe o canvas na janela, responde à API de teste e ao ponteiro, e recusa dados de outra versão.
// O que só o Chromium mostra (os pixels) é do roteiro e2e; aqui se pega o erro de execução da página sem abrir o Electron.
async function boot(dataText: string, extra: Record<string, unknown> = {}) {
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
  const numberElement = { textContent: '' };
  const frames: ((t: number) => void)[] = [];
  const body: { textContent?: string } = {};
  // A tela cheia de mentira: quem pediu e se está ligada.
  const fullscreen = { on: false, requests: 0, exits: 0 };
  const documentElement = {
    clientWidth: 800,
    clientHeight: 600,
    requestFullscreen: () => {
      fullscreen.requests++;
      fullscreen.on = true;
      return Promise.resolve();
    },
  };
  const sandbox: Record<string, unknown> = {
    document: {
      getElementById: (id: string) => (id === 'nf-stage' ? canvas : id === 'nf-movie' ? dataScript : id === 'nf-slide-number' ? numberElement : null),
      documentElement,
      get fullscreenElement() {
        return fullscreen.on ? documentElement : null;
      },
      exitFullscreen: () => {
        fullscreen.exits++;
        fullscreen.on = false;
        return Promise.resolve();
      },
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
  Object.assign(sandbox, extra);
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.devicePixelRatio = 2;
  const windowListeners: Record<string, ((e: unknown) => void)[]> = {};
  sandbox.addEventListener = (type: string, f: (e: unknown) => void) => (windowListeners[type] ??= []).push(f);
  runInNewContext(player, sandbox);
  await new Promise((r) => setTimeout(r, 50));
  const api = (sandbox as { CanvasPlayer?: PageApi }).CanvasPlayer!;
  return { api, canvas, body, frames, listeners, windowListeners, numberElement, fullscreen, calls };
}

interface PageApi {
  ready: boolean;
  error?: string;
  layout(): Record<string, number>;
  state(): Record<string, unknown>;
  renderFrame(r: unknown): { width: number; height: number; rgba: string };
  renderSlide?(r: unknown): { width: number; height: number; rgba: string };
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

/** Os dados de uma apresentação como a página os lê (sete telas, quatro paradas): o número do canto ligado ou não. */
const slidesData = (number: boolean): string => {
  const built = buildHtmlMovie(slidesDocument());
  return scriptSafeJson({ ...pageMovie(built.movie, true, number), bitmaps: built.bitmapIds.map((id) => ({ id, w: 4, h: 3, smooth: true, uri: '' })) });
};

const key = (name: string, over: Record<string, unknown> = {}) => ({ key: name, ctrlKey: false, altKey: false, metaKey: false, preventDefault() { (over.prevented as { n: number }).n++; }, ...over });

it('a apresentação anda pelas teclas e pelo clique e repinta no tique seguinte', async () => {
  const { api, canvas, frames, windowListeners } = await boot(slidesData(true));
  expect(api.error).toBeUndefined();
  const slides = () => (api.state() as { slides: Record<string, unknown> }).slides;
  expect(slides()).toMatchObject({ stop: 0, screen: 'slide1', count: 4, painted: 0, fullscreen: false });
  const prevented = { n: 0 };
  const press = (name: string, over: Record<string, unknown> = {}) => (windowListeners.keydown ?? []).forEach((f) => f(key(name, { prevented, ...over })));
  // O tique do relógio a 24 quadros por segundo: cada chamada com 42 ms a mais é um período.
  let now = 0;
  const tick = () => frames.shift()!((now += 42));
  // A tecla muda a parada na hora; o slide novo (o que o canvas mostra) só vem no tique seguinte.
  press('ArrowRight');
  expect(slides()).toMatchObject({ stop: 1, screen: 'slide2a1', painted: 0 });
  expect(prevented.n).toBe(1);
  tick();
  expect(slides()).toMatchObject({ stop: 1, painted: 1, tick: 1 });
  // Space avança, Left volta, Home e End vão às pontas; no último, avançar não faz nada.
  press(' ');
  expect(slides().stop).toBe(2);
  press('ArrowLeft');
  expect(slides().stop).toBe(1);
  press('End');
  expect(slides().stop).toBe(3);
  press('ArrowRight');
  expect(slides().stop).toBe(3);
  press('Home');
  expect(slides().stop).toBe(0);
  press('ArrowLeft');
  expect(slides().stop).toBe(0);
  // Page Down e Page Up, as teclas dos controles sem fio, andam como as setas e não rolam a página.
  const paged = prevented.n;
  press('PageDown');
  expect(slides().stop).toBe(1);
  press('PageUp');
  expect(slides().stop).toBe(0);
  expect(prevented.n).toBe(paged + 2);
  // Duas teclas no mesmo intervalo andam duas paradas; o desenho mostra a última no tique seguinte.
  press('ArrowRight');
  press('ArrowRight');
  expect(slides()).toMatchObject({ stop: 2, painted: 1 });
  tick();
  expect(slides()).toMatchObject({ stop: 2, painted: 2 });
  // O que o original não usa, e as teclas com Ctrl, Alt ou Meta, ficam sem efeito e com o navegador (nenhum preventDefault).
  const before = prevented.n;
  for (const name of ['ArrowDown', 'ArrowUp', 'Enter', 'Escape', 'Tab', 'Backspace', 'a']) press(name);
  press('ArrowRight', { ctrlKey: true });
  press('ArrowLeft', { altKey: true });
  press('Home', { metaKey: true });
  expect(slides().stop).toBe(2);
  expect(prevented.n).toBe(before);
  // O clique: o botão principal solto fora de um Button avança; o botão direito e o do meio não.
  const mouse = (type: 'pointerdown' | 'pointerup', button: number, at: [number, number] = [5, 5]) => (windowListeners[type] ?? []).forEach((f) => f({ button, clientX: at[0], clientY: at[1], pointerId: 1, target: canvas }));
  mouse('pointerdown', 2);
  mouse('pointerup', 2);
  mouse('pointerdown', 1);
  mouse('pointerup', 1);
  expect(slides().stop).toBe(2);
  mouse('pointerdown', 0);
  mouse('pointerup', 0);
  expect(slides().stop).toBe(3);
  // No último slide o clique não faz nada (sem volta ao primeiro).
  mouse('pointerdown', 0);
  mouse('pointerup', 0);
  expect(slides().stop).toBe(3);
  // Um clique na faixa em volta do canvas (fora do palco) também avança.
  press('Home');
  mouse('pointerdown', 0, [-40, -40]);
  mouse('pointerup', 0, [-40, -40]);
  expect(slides().stop).toBe(1);
  // O quadro do slide pela API de teste: a mesma tela, em qualquer escala.
  const r = api.renderSlide!({ stop: 1, tick: 2, scale: 1 });
  expect([r.width, r.height]).toEqual([550, 400]);
  expect(Buffer.from(r.rgba, 'base64').length).toBe(550 * 400 * 4);
});

it('F liga e desliga a tela cheia; a recusa do navegador não derruba a página', async () => {
  const { api, windowListeners, fullscreen } = await boot(slidesData(false));
  const slides = () => (api.state() as { slides: { fullscreen: boolean } }).slides;
  const prevented = { n: 0 };
  const press = (name: string) => (windowListeners.keydown ?? []).forEach((f) => f(key(name, { prevented })));
  press('f');
  expect(fullscreen.requests).toBe(1);
  expect(slides().fullscreen).toBe(true);
  press('F');
  expect(fullscreen.exits).toBe(1);
  expect(slides().fullscreen).toBe(false);
  expect(prevented.n).toBe(2);
});

it('o canto mostra o número da parada e acompanha as teclas', async () => {
  const { api, frames, windowListeners, numberElement } = await boot(slidesData(true));
  const slides = () => (api.state() as { slides: { number: string | null } }).slides;
  expect(numberElement.textContent).toBe('1 / 4');
  expect(slides().number).toBe('1 / 4');
  const prevented = { n: 0 };
  (windowListeners.keydown ?? []).forEach((f) => f(key('ArrowRight', { prevented })));
  // O número muda junto com o desenho do slide novo, no tique seguinte.
  expect(numberElement.textContent).toBe('1 / 4');
  frames.shift()!(42);
  expect(numberElement.textContent).toBe('2 / 4');
  (windowListeners.keydown ?? []).forEach((f) => f(key('End', { prevented })));
  frames.shift()!(84);
  expect(slides().number).toBe('4 / 4');
});

it('sem o número ligado a página não tem o canto; um filme comum não trata as teclas de slide', async () => {
  const off = await boot(slidesData(false));
  expect(off.numberElement.textContent).toBe('');
  expect((off.api.state() as { slides: { number: string | null } }).slides.number).toBeNull();
  const plain = await boot(dataOf());
  expect(plain.windowListeners.keydown).toBeUndefined();
  expect(plain.api.state()).not.toHaveProperty('slides');
  expect(plain.api.renderSlide).toBeUndefined();
});

it('a página com som só cria a saída no primeiro gesto', async () => {
  let contexts = 0;
  class FakeContext {
    state = 'suspended';
    currentTime = 0;
    destination = {};
    constructor() {
      contexts++;
    }
    createGain() {
      return { connect: () => undefined };
    }
    resume() {
      return Promise.resolve();
    }
    getOutputTimestamp() {
      return { contextTime: 0, performanceTime: 0 };
    }
  }
  const sound = { items: [{ rate: 2, bits: 16, stereo: false, count: 4, uri: '' }], keys: [{ f: 0, n: 6, i: 0, y: 'event', r: 1 }], buttons: {} };
  const { api, frames, windowListeners } = await boot(dataOf(nestedDocument(6), { sound }), { AudioContext: FakeContext, setTimeout, setInterval: () => 1, clearInterval: () => undefined });
  expect(api.error).toBeUndefined();
  frames.shift()!(42);
  expect([contexts, api.state().sound]).toEqual([0, { on: false }]);
  windowListeners.keydown!.forEach((f) => f({ key: 'Escape' }));
  expect(contexts).toBe(0);
  windowListeners.keydown!.forEach((f) => f({ key: 'a' }));
  expect(contexts).toBe(1);
  frames.shift()!(84);
  expect(api.state().sound).toEqual({ on: false });
});
