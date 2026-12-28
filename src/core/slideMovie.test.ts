// A apresentação gravada como filme: as paradas em sequência, cada uma pelo tempo dado, com o quadro de cada tela como a página o mostra.
import { describe, expect, it } from 'vitest';
import { deepFreeze } from './deepFreeze';
import { createDocument, type Doc, type Screen } from './document';
import { buildHtmlMovie } from './htmlCanvas/build';
import { pageMovie } from './htmlCanvas/htmlScenario';
import { initialPlayerState, openHtmlMovie, playerSlide, playerTick } from './htmlCanvas/player';
import { slideScreenFrame } from './htmlCanvas/slides';
import { screensDocument, screenTimeline } from './screensScenario';
import { slideMovieCentiseconds, slideMovieFrame, slideMovieKey, slideMovieOf, slideMovieStopAt, type SlideMovie } from './slideMovie';

const retype = (doc: Doc, f: (s: Screen) => Screen): Doc => ({ ...doc, screens: { ...doc.screens!, screens: doc.screens!.screens.map(f) } });
/** A timeline da tela `name` com `frames` quadros. */
const lengthen = (doc: Doc, name: string, frames: number): Doc =>
  retype(doc, (s) => {
    if (s.name !== name) return s;
    const t = s.timeline ?? screenTimeline(name, null);
    const layers = t.layers.map((l) => ({ ...l, keyframes: l.keyframes.map((k, i) => (i === l.keyframes.length - 1 ? { ...k, duration: frames } : k)) }));
    return { ...s, timeline: { ...t, layers } };
  });
const rootOnly = (): Doc => {
  const doc = screensDocument();
  return { ...doc, screens: { ...doc.screens!, screens: doc.screens!.screens.slice(0, 1) } };
};
/** O quadro de cada tela à vista, por parada e quadro do filme. */
const framesAt = (movie: SlideMovie, frame: number, lengths: readonly number[]): number[] =>
  movie.plan.shown[slideMovieStopAt(movie, frame)]!.map((i) => slideScreenFrame(lengths[i]!, frame, movie.first[i]!));

describe('o filme de slides', () => {
  const doc = screensDocument();

  it('as paradas na ordem da página, cada uma pelo tempo dado', () => {
    deepFreeze(doc);
    const movie = slideMovieOf(doc, 2)!;
    expect(movie.plan.stops.length).toBe(4);
    expect(movie.starts).toEqual([0, 48, 96, 144, 192]);
    expect(movie.frameCount).toBe(192);
    expect([0, 47, 48, 191].map((f) => slideMovieStopAt(movie, f))).toEqual([0, 0, 1, 3]);
    expect(() => slideMovieStopAt(movie, 192)).toThrow(RangeError);
    expect(slideMovieFrame(doc, movie, 50).screens.length).toBe(movie.plan.shown[1]!.length);
  });

  it('tempo que não dá quadros inteiros: o erro não soma', () => {
    for (const fps of [0.5, 7, 12.5, 24, 29.97, 120]) {
      for (const seconds of [2.3, 5, 7.77, 600]) {
        const movie = slideMovieOf({ ...doc, frameRate: fps }, seconds)!;
        const n = movie.plan.stops.length;
        expect(Math.abs(movie.frameCount - n * seconds * fps)).toBeLessThanOrEqual(0.5);
        movie.starts.slice(1).forEach((s, i) => expect(s).toBeGreaterThan(movie.starts[i]!));
      }
    }
    expect(() => slideMovieOf(doc, 0.01)).toThrow(RangeError);
    expect(() => slideMovieOf(doc, Infinity)).toThrow(RangeError);
  });

  it('o primeiro slide começa no quadro 1, os outros no 2, e a raiz e a mãe continuam', () => {
    const long = ['presentation', 'slide1', 'slide2', 'slide2a1', 'slide2b'].reduce((d, name) => lengthen(d, name, 10), doc);
    const movie = slideMovieOf(long, 1)!;
    const lengths = movie.plan.screens.map((s) => (['presentation', 'slide1', 'slide2', 'slide2a1', 'slide2b'].includes(s.name) ? 10 : 1));
    const name = (i: number) => movie.plan.screens[i]!.name;
    const at = (frame: number) => Object.fromEntries(movie.plan.shown[slideMovieStopAt(movie, frame)]!.map((i, j) => [name(i), framesAt(movie, frame, lengths)[j]]));
    expect(at(0)).toMatchObject({ presentation: 0, slide1: 0 });
    // Aparecem no tique 24: a espera no segundo quadro.
    expect(at(24)).toMatchObject({ presentation: 4, slide2: 1, slide2a1: 1 });
    expect(at(48)).toMatchObject({ presentation: 8, slide2: 5, slide2b: 1 });
  });

  it('só a raiz, um slide só, slide vazio, tela sem tipo e visible false', () => {
    expect(slideMovieOf(rootOnly(), 5)!.frameCount).toBe(120);
    const one = { ...doc, screens: { ...doc.screens!, screens: doc.screens!.screens.slice(0, 2) } };
    expect(slideMovieOf(one, 5)!.plan.stops.length).toBe(1);
    const hidden = retype(doc, (s) => (s.name === 'slide1' ? { ...s, params: [...s.params.filter((p) => p.name !== 'visible'), { name: 'visible', valueType: 'Boolean', value: 'false' }] } : s));
    const untyped = retype(hidden, (s) => (s.name === 'tela_ação' ? { ...s, screenType: undefined, className: undefined } : s));
    const movie = slideMovieOf(untyped, 1)!;
    const slide1 = movie.plan.screens.findIndex((s) => s.name === 'slide1');
    expect(movie.first[slide1]).toBe(-1);
    // A tela sem tipo aparece em todas as paradas, desde o começo.
    expect(movie.first[movie.plan.screens.findIndex((s) => s.name === 'tela_ação')]).toBe(0);
    for (let f = 0; f < movie.frameCount; f++) expect(() => slideMovieFrame(untyped, movie, f)).not.toThrow();
  });

  it('o mesmo quadro que o player da página mostra, tique a tique', () => {
    const long = lengthen(lengthen(lengthen(doc, 'presentation', 7), 'slide2', 5), 'slide2b', 3);
    const movie = slideMovieOf(long, 0.5)!;
    const player = openHtmlMovie(JSON.parse(JSON.stringify(pageMovie(buildHtmlMovie(long).movie))));
    let state = initialPlayerState(player);
    const lengths = movie.plan.screens.map((s) => ({ presentation: 7, slide2: 5, slide2b: 3 })[s.name] ?? 1);
    for (let tick = 0; tick < movie.frameCount; tick++) {
      if (tick > 0) {
        while (state.stop < slideMovieStopAt(movie, tick)) state = playerSlide(player, state, 'next');
        state = playerTick(player, state);
      }
      const shown = movie.plan.shown[state.show!.stop]!;
      expect([tick, state.show!.stop, shown.map((i) => slideScreenFrame(lengths[i]!, state.tick, state.show!.first[i]!))]).toEqual([tick, slideMovieStopAt(movie, tick), framesAt(movie, tick, lengths)]);
    }
  });

  it('documento comum e formulário não têm filme de slides', () => {
    expect(slideMovieOf(createDocument(), 5)).toBeNull();
    const form = retype(doc, (s) => (s.parent === null ? { ...s, screenType: 'Form', className: 'mx.screens.Form' } : s));
    expect(slideMovieOf(form, 5)).toBeNull();
  });

  it('um slide parado pede uma imagem só', () => {
    const slide = (i: number): Screen => ({ ...doc.screens!.screens[1]!, id: `s${i}`, name: `s${i}`, parent: 'screen-1', timeline: screenTimeline(`s${i}`, [0, 0, 10, 10]) });
    const many = { ...doc, screens: { ...doc.screens!, screens: [doc.screens!.screens[0]!, ...Array.from({ length: 100 }, (_, i) => slide(i + 2))] } };
    const movie = slideMovieOf(many, 1)!;
    expect(new Set(Array.from({ length: movie.frameCount }, (_, k) => slideMovieKey(many, movie, k))).size).toBe(100);
  });

  it('o tempo em centésimos não volta atrás e cai nas trocas', () => {
    const movie = slideMovieOf({ ...doc, frameRate: 120 }, 2.3)!;
    const cs = Array.from({ length: movie.frameCount + 1 }, (_, k) => slideMovieCentiseconds(movie, k));
    cs.slice(1).forEach((v, i) => expect(v).toBeGreaterThanOrEqual(cs[i]!));
    expect(movie.starts.map((s) => cs[s])).toEqual([0, 230, 460, 690, 920]);
  });
});
