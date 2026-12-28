// A apresentação gravada como filme (Export Movie em GIF, MP4 e WebM): as paradas em sequência, cada uma pelo mesmo tempo, e o quadro de cada tela como a página o mostra com o
// avanço nas trocas. O original não exporta a apresentação passando os slides por tempo. Puro e imutável: não muta o documento.

import { timelineFrameCount, type Doc } from './document';
import { slideScreenFrame, type SlideExportFrame } from './htmlCanvas/slides';
import { screenTimeline } from './screenTree';
import { slideExportFrame, slideShowPlan, type SlideShowPlan } from './slideshow';

export interface SlideMovie {
  readonly plan: SlideShowPlan;
  /** O tempo pedido por parada. */
  readonly seconds: number;
  readonly fps: number;
  /** paradas + 1: starts[i] = round(i × seconds × fps); a última é frameCount. Estritamente crescente. */
  readonly starts: readonly number[];
  readonly frameCount: number;
  /** Por tela de plan.screens, o quadro do filme em que ela aparece pela primeira vez; −1 = nunca. */
  readonly first: readonly number[];
}

/**
 * null num documento comum e num formulário. As fronteiras são acumuladas: um tempo que não dá quadros inteiros alterna paradas com um quadro a mais ou a menos e o erro não soma.
 * Lança com menos de um quadro por parada (quem chama já conferiu o campo).
 */
export function slideMovieOf(doc: Doc, seconds: number): SlideMovie | null {
  const plan = slideShowPlan(doc);
  if (!plan) return null;
  const fps = doc.frameRate;
  // A folga cobre 1 / fps × fps, que pode dar um nada abaixo de 1.
  if (!Number.isFinite(seconds) || !(seconds * fps >= 1 - 1e-9)) throw new RangeError(`Tempo por slide sem um quadro: ${seconds} s a ${fps} fps.`);
  const starts = Array.from({ length: plan.stops.length + 1 }, (_, i) => Math.round(i * seconds * fps));
  const first = plan.screens.map((_, screen) => {
    const stop = plan.shown.findIndex((shown) => shown.includes(screen));
    return stop < 0 ? -1 : starts[stop]!;
  });
  return { plan, seconds, fps, starts, frameCount: starts[plan.stops.length]!, first };
}

/** A parada do quadro (busca binária em starts). Lança fora de 0..frameCount−1. */
export function slideMovieStopAt(movie: SlideMovie, frame: number): number {
  if (!(frame >= 0 && frame < movie.frameCount)) throw new RangeError(`O quadro ${frame} não existe (há ${movie.frameCount}).`);
  let low = 0;
  let high = movie.starts.length - 2;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (movie.starts[mid]! <= frame) low = mid;
    else high = mid - 1;
  }
  return low;
}

/** O quadro do filme para o pintor. O objeto é novo a cada chamada (os de dentro são memos): quem quer reaproveitar o desenho usa slideMovieKey. */
export function slideMovieFrame(doc: Doc, movie: SlideMovie, frame: number): SlideExportFrame {
  return slideExportFrame(doc, movie.plan, slideMovieStopAt(movie, frame), frame, movie.first);
}

/** Igual em dois quadros ⇒ mesma imagem: a parada e o quadro da timeline de cada tela à vista. */
export function slideMovieKey(doc: Doc, movie: SlideMovie, frame: number): string {
  const stop = slideMovieStopAt(movie, frame);
  const frames = movie.plan.shown[stop]!.map((i) => {
    const timeline = screenTimeline(doc, movie.plan.screens[i]!.id);
    return slideScreenFrame(timeline ? timelineFrameCount(timeline) : 1, frame, movie.first[i]!);
  });
  return `${stop}:${frames.join(',')}`;
}

/** Centésimos desde o começo até o começo do quadro (0..frameCount). Não decrescente; nas trocas de slide, round(100 × seconds × i). */
export function slideMovieCentiseconds(movie: SlideMovie, frame: number): number {
  const at = (i: number): number => Math.round(100 * movie.seconds * i);
  if (frame >= movie.frameCount) return at(movie.starts.length - 1);
  const stop = slideMovieStopAt(movie, frame);
  const start = movie.starts[stop]!;
  return Math.round(at(stop) + ((at(stop + 1) - at(stop)) * (frame - start)) / (movie.starts[stop + 1]! - start));
}
