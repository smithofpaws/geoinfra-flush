// Export HTML Canvas: a página. O código que roda no navegador de quem abre o .html: lê os dados do script, instala as fontes e os bitmaps, põe o canvas na janela (Fit to window, densidade da
// tela), toca o filme (um tique por 1000/fps ms, o ponteiro e os Buttons) e pinta cada quadro pelo mesmo pintor do Export Image (paintExportFrame). Vira o build IIFE que o módulo virtual
// `virtual:html-canvas-player` entrega ao arquivo. Só alcança o desenho do palco e o core: nada de React, componentes, ponte do Electron nem cache de interface (pageImports.test.ts barra).
// A regra (estado, tique, ponteiro, quadro) é do core (src/core/htmlCanvas/player.ts); aqui só se liga ao DOM. Nenhum fetch, Worker nem import: abre de file:// e de http.
// Numa apresentação (`movie.slides`) a página também anda pelos slides: as teclas (slides.ts), o clique, a tela cheia e o número no canto; o slide novo aparece no próximo tique, como no original.

import { base64Of } from './base64Of';
import { fromDataUri } from '../../core/htmlCanvas/dataUri';
import { htmlCanvasLayout, htmlCanvasPlan, htmlCanvasPoint, type HtmlCanvasLayout } from '../../core/htmlCanvas/layout';
import { readHtmlMovie, type HtmlMovie } from '../../core/htmlCanvas/movie';
import { HTML_CANVAS_ID, HTML_MOVIE_SCRIPT_ID, HTML_SLIDE_NUMBER_ID } from '../../core/htmlCanvas/page';
import { htmlFontPayload } from '../../core/htmlCanvas/pageFonts';
import {
  initialPlayerState,
  openHtmlMovie,
  playerClick,
  playerFrame,
  playerPointer,
  playerSeek,
  playerScreenFrame,
  playerSeekSlide,
  playerSlide,
  playerSlideFrame,
  playerTick,
  type PlayerMovie,
  type PlayerState,
} from '../../core/htmlCanvas/player';
import { slideKeyAction, slideNumberText } from '../../core/htmlCanvas/slides';
import { elapsedFrames } from '../../core/frameClock';
import { installShownBitmap } from '../bitmapStore';
import { context2d, newCanvas } from '../canvasFactory';
import { installFontPayload } from '../fontStore';
import { decodeMp3 } from '../mp3Decode';
import { createSoundEngine } from '../soundEngine';
import { createPageSound, type PageSound, type PageSoundState } from './pageSound';
import { paintExportFrame, paintSlideFrame } from '../framePaint';

/** O que a página mostra do filme para quem a testa (só leitura: nada do documento). */
interface CanvasPlayerApi {
  ready: boolean;
  error?: string;
  version: number;
  layout(): HtmlCanvasLayout & { readonly dpr: number };
  state(): { scene: number; frame: number; movieFrame: number; total: number; playing: boolean; over: string | null; down: string | null; clips: Record<string, number>; slides?: SlidesState; sound?: PageSoundState };
  pause(): void;
  play(): void;
  seek(movieFrame: number, clips?: 'first' | 'keep'): void;
  renderFrame(request: { movieFrame: number; scale: number; clips?: 'first' | 'keep'; pointer?: { at: readonly [number, number]; down?: boolean } }): { width: number; height: number; rgba: string };
  /** Só numa apresentação: o slide da parada e do tique dados, na escala dada, em RGBA (como renderFrame). */
  renderSlide?(request: { stop: number; tick: number; scale: number; clips?: 'first' | 'keep' }): { width: number; height: number; rgba: string };
}

/** A parte da API de teste que só existe numa apresentação: a parada e a tela parada, as paradas, o tique, a parada do último desenho, o texto do canto (null = sem o elemento) e a tela cheia. */
interface SlidesState {
  stop: number;
  screen: string;
  count: number;
  tick: number;
  painted: number;
  number: string | null;
  fullscreen: boolean;
  /** Por parada já pintada: o quadro (a partir de 1) em que a tela dela apareceu. */
  firstFrames: Record<string, number>;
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

/** O slide na escala dada numa tela à parte, em RGBA. Não toca o que está na tela. */
function paintSlideToPixels(player: PlayerMovie, state: PlayerState, scale: number): { width: number; height: number; data: Uint8ClampedArray } {
  const { movie } = player;
  const plan = htmlCanvasPlan({ width: movie.width, height: movie.height }, scale);
  const ctx = context2d(newCanvas(plan.width, plan.height), { willReadFrequently: true });
  paintSlideFrame(ctx, playerSlideFrame(player, state), plan, movie.background);
  const image = ctx.getImageData(0, 0, plan.width, plan.height);
  return { width: plan.width, height: plan.height, data: image.data };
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
  const slides = player.slides;
  // O número no canto: só existe se a exportação o pediu (a página não o cria).
  const numberElement = slides?.number ? document.getElementById(HTML_SLIDE_NUMBER_ID) : null;
  let state = initialPlayerState(player);
  let painted = -1;
  const firstFrames: Record<string, number> = {};
  let dirty = true;
  let clock = { startedAt: performance.now(), applied: 0 };
  // Só num filme com sons; nasce depois do primeiro desenho.
  let sound: PageSound | null = null;
  const movieFrameOf = (s: PlayerState): number => player.lengths.slice(0, s.scene).reduce((a, b) => a + b, 0) + s.frame;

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
    if (slides) paintSlideFrame(scratch, playerSlideFrame(player, state), plan, movie.background);
    else paintExportFrame(scratch, playerFrame(player, state), plan, movie.background);
    scratch.restore();
    visible.setTransform(1, 0, 0, 1, 0, 0);
    visible.drawImage(scratch.canvas, 0, 0);
    const hand = state.over !== null && (state.down === null || state.down === state.over);
    canvas.style.cursor = hand ? 'pointer' : 'default';
    painted = state.stop;
    if (slides) firstFrames[state.stop] ??= playerScreenFrame(player, state, slides.stops[Math.min(state.stop, slides.stops.length - 1)]!.s, state.tick) + 1;
    if (numberElement && slides) numberElement.textContent = slideNumberText(state.stop, slides.stops.length);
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
      // O instante em que o tique de agora entrou na tela, pelo relógio do filme.
      sound?.follow({ tick: state.tick, frame: movieFrameOf(state), at: clock.startedAt + (clock.applied * 1000) / movie.frameRate }, now, state);
    }
    if (dirty) {
      dirty = false;
      draw();
    }
    requestAnimationFrame(loop);
  };

  // clientX é da janela e a caixa do canvas é do documento: sem Fit to window a página rola, e a rolagem entra na conta.
  const pointAt = (e: PointerEvent): readonly [number, number] => htmlCanvasPoint(layout, dpr, e.clientX, e.clientY, [window.scrollX, window.scrollY]);
  /** O ponteiro muda o estado e, com som, dispara os sons dos Buttons. */
  const point = (event: Parameters<typeof playerPointer>[2]): void => {
    const before = state;
    state = playerPointer(player, state, event);
    sound?.pointer(before, state);
    dirty = true;
  };
  canvas.addEventListener('pointermove', (e) => point({ kind: 'move', at: pointAt(e) }));
  if (!slides) {
    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId);
      point({ kind: 'down', at: pointAt(e) });
    });
    canvas.addEventListener('pointerup', (e) => point({ kind: 'up', at: pointAt(e) }));
  } else {
    // Numa apresentação o aperto e o soltar valem em qualquer lugar da página (a faixa em volta também): o Button faz o que fazia, e o clique fora de um Button avança (playerClick).
    window.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (e.target === canvas) canvas.setPointerCapture(e.pointerId);
      point({ kind: 'down', at: pointAt(e) });
    });
    window.addEventListener('pointerup', (e) => {
      if (e.button !== 0) return;
      const at = pointAt(e);
      // O som do Button é o do soltar, antes de o clique trocar de slide.
      sound?.pointer(state, playerPointer(player, state, { kind: 'up', at }));
      state = playerClick(player, state, at);
      dirty = true;
    });
    window.addEventListener('keydown', (e) => {
      const action = slideKeyAction(e);
      if (action === null) return;
      // Só as teclas que a página trata: Space, Home e End não rolam a página; as outras ficam com o navegador.
      e.preventDefault();
      if (action === 'fullscreen') {
        toggleFullscreen();
        return;
      }
      // O estado muda na hora, mas o slide novo só aparece no próximo tique (como no original); parada pela API de teste, repinta já.
      state = playerSlide(player, state, action);
      if (!state.playing) dirty = true;
    });
  }
  canvas.addEventListener('pointerleave', () => point({ kind: 'leave' }));
  window.addEventListener('resize', relayout);

  relayout();
  draw();
  dirty = false;

  if (movie.sound) {
    sound = createPageSound(movie, { engine: createSoundEngine(), decodeMp3 });
    // Na captura: o gesto abre a saída antes de o Button receber o mesmo clique. Esc o navegador não conta como gesto.
    const gesture = (): void => sound?.gesture();
    window.addEventListener('pointerdown', gesture, true);
    window.addEventListener('pointerup', gesture, true);
    window.addEventListener('keydown', (e) => (e.key === 'Escape' ? undefined : gesture()), true);
  }
  const slidesState = (): SlidesState | undefined =>
    slides
      ? {
          stop: state.stop,
          screen: slides.screens[slides.stops[Math.min(state.stop, slides.stops.length - 1)]!.s]!.name,
          count: slides.stops.length,
          tick: state.tick,
          painted,
          number: numberElement ? (numberElement.textContent ?? '') : null,
          fullscreen: !!document.fullscreenElement,
          firstFrames: { ...firstFrames },
        }
      : undefined;
  window.CanvasPlayer = {
    ready: true,
    version: movie.v,
    layout: () => ({ ...layout, dpr }),
    state: () => ({
      scene: state.scene,
      frame: state.frame,
      movieFrame: movieFrameOf(state),
      total: player.total,
      playing: state.playing,
      over: state.over,
      down: state.down === 'outside' ? null : state.down,
      clips: Object.fromEntries(state.clips),
      ...(slides ? { slides: slidesState()! } : {}),
      ...(sound ? { sound: sound.state() } : {}),
    }),
    pause() {
      state = { ...state, playing: false };
      sound?.halt();
    },
    play() {
      state = { ...state, playing: true };
      clock = { startedAt: performance.now(), applied: 0 };
    },
    seek(movieFrame, clips = 'keep') {
      state = playerSeek(player, state, movieFrame, clips);
      sound?.halt();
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
    ...(slides
      ? {
          renderSlide({ stop, tick, scale, clips = 'first' }: { stop: number; tick: number; scale: number; clips?: 'first' | 'keep' }) {
            // Um estado à parte: o do começo (ou o de agora com os clipes que tocam) na parada e no tique dados; a tela não muda.
            const s = playerSeekSlide(player, clips === 'first' ? initialPlayerState(player) : state, stop, tick, clips);
            const image = paintSlideToPixels(player, s, scale);
            return { width: image.width, height: image.height, rgba: base64Of(new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength)) };
          },
        }
      : {}),
  };
  requestAnimationFrame(loop);
}

/** F liga e desliga a tela cheia da página inteira (Esc sai, pelo navegador). A recusa do navegador (sem gesto, sem permissão) é engolida sem mensagem. */
function toggleFullscreen(): void {
  try {
    const result = document.fullscreenElement ? document.exitFullscreen?.() : document.documentElement.requestFullscreen?.();
    void Promise.resolve(result).catch(() => undefined);
  } catch {
    // Sem a API de tela cheia: a tecla fica sem efeito.
  }
}

void start();
