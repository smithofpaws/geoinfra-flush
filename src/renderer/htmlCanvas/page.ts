// Export HTML Canvas: a página. O código que roda no navegador de quem abre o .html: lê os dados do script, instala as fontes e os bitmaps, põe o canvas na janela (Fit to window, densidade da
// tela), toca o filme (um tique por 1000/fps ms, o ponteiro e os Buttons) e pinta cada quadro pelo mesmo pintor do Export Image (paintExportFrame). Vira o build IIFE que o módulo virtual
// `virtual:html-canvas-player` entrega ao arquivo. Só alcança o desenho do palco e o core: nada de React, componentes, ponte do Electron nem cache de interface (pageImports.test.ts barra).
// A regra (estado, tique, ponteiro, quadro) é do core (src/core/htmlCanvas/player.ts); aqui só se liga ao DOM. Nenhum fetch, Worker nem import: abre de file:// e de http.

import { base64Of } from './base64Of';
import { fromDataUri } from '../../core/htmlCanvas/dataUri';
import { htmlCanvasLayout, htmlCanvasPlan, htmlCanvasPoint, type HtmlCanvasLayout } from '../../core/htmlCanvas/layout';
import { readHtmlMovie, type HtmlMovie } from '../../core/htmlCanvas/movie';
import { HTML_CANVAS_ID, HTML_MOVIE_SCRIPT_ID } from '../../core/htmlCanvas/page';
import { htmlFontPayload } from '../../core/htmlCanvas/pageFonts';
import { initialPlayerState, openHtmlMovie, playerFrame, playerPointer, playerSeek, playerTick, type PlayerMovie, type PlayerState } from '../../core/htmlCanvas/player';
import { elapsedFrames } from '../../core/frameClock';
import { installShownBitmap } from '../bitmapStore';
import { context2d, newCanvas } from '../canvasFactory';
import { installFontPayload } from '../fontStore';
import { paintExportFrame } from '../framePaint';

/** O que a página mostra do filme para quem a testa (só leitura: nada do documento). */
interface CanvasPlayerApi {
  ready: boolean;
  error?: string;
  version: number;
  layout(): HtmlCanvasLayout & { readonly dpr: number };
  state(): { scene: number; frame: number; movieFrame: number; total: number; playing: boolean; over: string | null; down: string | null; clips: Record<string, number> };
  pause(): void;
  play(): void;
  seek(movieFrame: number, clips?: 'first' | 'keep'): void;
  renderFrame(request: { movieFrame: number; scale: number; clips?: 'first' | 'keep'; pointer?: { at: readonly [number, number]; down?: boolean } }): { width: number; height: number; rgba: string };
}

declare global {
  interface Window {
    CanvasPlayer?: CanvasPlayerApi;
  }
}

/** Mais quadros atrasados que um segundo de filme (a aba ficou escondida): recomeça o relógio e anda um só, em vez de correr o filme. */
const lateLimit = (fps: number): number => Math.max(1, Math.round(fps));

/** Os bitmaps da página: cada data URI vira pixels (sem converter a cor nem pré-multiplicar) e entra no estado de bitmaps do desenho. */
async function installBitmaps(movie: HtmlMovie): Promise<void> {
  for (const b of movie.bitmaps) {
    const data = fromDataUri(b.uri);
    if (!data) continue;
    const bitmap = await createImageBitmap(new Blob([data.bytes as BlobPart], { type: data.mime }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const ctx = context2d(newCanvas(bitmap.width, bitmap.height), { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0);
    const px = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    bitmap.close();
    installShownBitmap(b.id, { width: b.w, height: b.h, smooth: b.smooth }, { width: px.width, height: px.height, data: new Uint8Array(px.data.buffer) });
  }
}

/** O quadro na escala dada numa tela à parte (a do Export Image: CPU, mesmo desenho), em RGBA. Não toca o que está na tela. */
function paintToPixels(player: PlayerMovie, state: PlayerState, scale: number): { width: number; height: number; data: Uint8ClampedArray } {
  const { movie } = player;
  const plan = htmlCanvasPlan({ width: movie.width, height: movie.height }, scale);
  const ctx = context2d(newCanvas(plan.width, plan.height), { willReadFrequently: true });
  paintExportFrame(ctx, playerFrame(player, state), plan, movie.background);
  const image = ctx.getImageData(0, 0, plan.width, plan.height);
  return { width: plan.width, height: plan.height, data: image.data };
}

async function start(): Promise<void> {
  const canvas = document.getElementById(HTML_CANVAS_ID) as HTMLCanvasElement;
  const script = document.getElementById(HTML_MOVIE_SCRIPT_ID);
  const fail = (message: string): void => {
    window.CanvasPlayer = { ready: false, error: message, version: 0 } as unknown as CanvasPlayerApi;
    document.body.textContent = message;
  };
  if (!canvas || !script) return fail('The movie data was not found in this page.');
  let read;
  try {
    read = readHtmlMovie(JSON.parse(script.textContent ?? ''));
  } catch {
    return fail('The movie data could not be read.');
  }
  if (!read.ok) return fail(read.message);
  const movie = read.movie;
  const player = openHtmlMovie(movie);
  const { payload, embedded } = htmlFontPayload(movie.fonts);
  installFontPayload(payload, embedded);
  await installBitmaps(movie);

  const stage = { width: movie.width, height: movie.height };
  const visible = context2d(canvas);
  let layout = htmlCanvasLayout(stage, { width: 0, height: 0 }, 1, movie.fit);
  let dpr = 1;
  let scratch: CanvasRenderingContext2D | null = null;
  let state = initialPlayerState(player);
  let dirty = true;
  let clock = { startedAt: performance.now(), applied: 0 };

  /** O canvas na janela: Fit to window ou 100%, na densidade da tela (a tela de desenho tem os pixels do dispositivo, a caixa CSS é a de antes). */
  const relayout = (): void => {
    dpr = window.devicePixelRatio || 1;
    layout = htmlCanvasLayout(stage, { width: document.documentElement.clientWidth, height: document.documentElement.clientHeight }, dpr, movie.fit);
    canvas.width = layout.pixelWidth;
    canvas.height = layout.pixelHeight;
    canvas.style.width = `${layout.cssWidth}px`;
    canvas.style.height = `${layout.cssHeight}px`;
    canvas.style.left = `${layout.left}px`;
    canvas.style.top = `${layout.top}px`;
    scratch = context2d(newCanvas(layout.pixelWidth, layout.pixelHeight), { willReadFrequently: true });
    dirty = true;
  };

  const draw = (): void => {
    if (!scratch) return;
    const plan = htmlCanvasPlan(stage, layout.scale);
    // O quadro na tela à parte (CPU, como as exportações) e daí 1:1 para a visível; o estado do contexto da tela à parte não passa de um quadro para o outro.
    scratch.save();
    paintExportFrame(scratch, playerFrame(player, state), plan, movie.background);
    scratch.restore();
    visible.setTransform(1, 0, 0, 1, 0, 0);
    visible.drawImage(scratch.canvas, 0, 0);
    const hand = state.over !== null && (state.down === null || state.down === state.over);
    canvas.style.cursor = hand ? 'pointer' : 'default';
  };

  const loop = (now: number): void => {
    if (state.playing) {
      const due = elapsedFrames(clock.startedAt, now, movie.frameRate);
      let todo = due - clock.applied;
      if (todo > lateLimit(movie.frameRate)) {
        clock = { startedAt: now, applied: 0 };
        todo = 1;
      } else clock.applied = due;
      for (let i = 0; i < todo; i++) state = playerTick(player, state);
      if (todo > 0) dirty = true;
    }
    if (dirty) {
      dirty = false;
      draw();
    }
    requestAnimationFrame(loop);
  };

  // clientX é da janela e a caixa do canvas é do documento: sem Fit to window a página rola, e a rolagem entra na conta.
  const pointAt = (e: PointerEvent): readonly [number, number] => htmlCanvasPoint(layout, dpr, e.clientX, e.clientY, [window.scrollX, window.scrollY]);
  canvas.addEventListener('pointermove', (e) => {
    state = playerPointer(player, state, { kind: 'move', at: pointAt(e) });
    dirty = true;
  });
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    state = playerPointer(player, state, { kind: 'down', at: pointAt(e) });
    dirty = true;
  });
  canvas.addEventListener('pointerup', (e) => {
    state = playerPointer(player, state, { kind: 'up', at: pointAt(e) });
    dirty = true;
  });
  canvas.addEventListener('pointerleave', () => {
    state = playerPointer(player, state, { kind: 'leave' });
    dirty = true;
  });
  window.addEventListener('resize', relayout);

  relayout();
  draw();
  dirty = false;

  const movieFrameOf = (s: PlayerState): number => player.lengths.slice(0, s.scene).reduce((a, b) => a + b, 0) + s.frame;
  window.CanvasPlayer = {
    ready: true,
    version: movie.v,
    layout: () => ({ ...layout, dpr }),
    state: () => ({ scene: state.scene, frame: state.frame, movieFrame: movieFrameOf(state), total: player.total, playing: state.playing, over: state.over, down: state.down === 'outside' ? null : state.down, clips: Object.fromEntries(state.clips) }),
    pause() {
      state = { ...state, playing: false };
    },
    play() {
      state = { ...state, playing: true };
      clock = { startedAt: performance.now(), applied: 0 };
    },
    seek(movieFrame, clips = 'keep') {
      state = playerSeek(player, state, movieFrame, clips);
      dirty = true;
    },
    renderFrame({ movieFrame, scale, clips = 'first', pointer }) {
      // Um estado à parte: o do primeiro quadro (ou o de agora com os clipes que tocam), o ponteiro dado; a tela não muda.
      let s = playerSeek(player, clips === 'first' ? initialPlayerState(player) : state, movieFrame, clips);
      if (pointer) {
        s = playerPointer(player, s, { kind: 'move', at: [pointer.at[0], pointer.at[1]] });
        if (pointer.down) s = playerPointer(player, s, { kind: 'down', at: [pointer.at[0], pointer.at[1]] });
      }
      const image = paintToPixels(player, s, scale);
      return { width: image.width, height: image.height, rgba: base64Of(new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength)) };
    },
  };
  requestAnimationFrame(loop);
}

void start();
