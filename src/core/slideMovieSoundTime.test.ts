// A agenda do som de uma apresentação grande sai em tempo linear: o motor anda um tique por quadro do filme.
import { describe, expect, it } from 'vitest';
import { FACTORY_FRAME_SOUND, type Doc, type Screen, type SoundItem } from './document';
import { screensDocument, screenTimeline } from './screensScenario';
import { slideMovieOf } from './slideMovie';
import { slideMovieCues } from './slideMovieSound';

describe('o custo da agenda de uma apresentação', () => {
  it('400 slides com som', () => {
    const base = screensDocument();
    const item: SoundItem = { kind: 'sound', id: 's', name: 's', rate: 3, bits: 8, stereo: false, sampleCount: 44100, samples: new Uint8Array(44100) };
    const timeline = screenTimeline('s', null);
    const sounding = { ...timeline, layers: timeline.layers.map((l) => ({ ...l, keyframes: l.keyframes.map((k) => ({ ...k, sound: { ...FACTORY_FRAME_SOUND, mediaId: 's' } })) })) };
    const slide = (i: number): Screen => ({ ...base.screens!.screens[1]!, id: `s${i}`, name: `s${i}`, parent: 'screen-1', timeline: sounding });
    const doc: Doc = { ...base, media: [item], screens: { ...base.screens!, screens: [base.screens!.screens[0]!, ...Array.from({ length: 400 }, (_, i) => slide(i + 2))] } };
    const movie = slideMovieOf(doc, 5)!;
    expect(movie.frameCount).toBe(48_000);
    const start = performance.now();
    expect(slideMovieCues(doc, movie).length).toBe(400);
    expect(performance.now() - start).toBeLessThan(5000);
  });
});
