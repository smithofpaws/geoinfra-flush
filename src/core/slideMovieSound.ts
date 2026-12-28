// O som de uma apresentação gravada como filme: a agenda sai do mesmo motor que toca a página (clipSounds.ts), um tique por quadro, com o avanço nas fronteiras das paradas. O som
// do slide começa quando ele entra e para quando sai; o da tela que continua à vista não recomeça. Os sons de dentro de Movie Clip e Button não entram: no filme eles ficam parados.
// Puro e imutável.

import { timelineFrameCount, type Doc } from './document';
import { advanceClipSounds, openClipSounds } from './htmlCanvas/clipSounds';
import type { HtmlMovie } from './htmlCanvas/movie';
import type { PlayerState } from './htmlCanvas/player';
import { slideSoundTracks, type SoundHead } from './htmlCanvas/sounds';
import { screenTimeline } from './screenTree';
import type { SlideMovie } from './slideMovie';
import { settle, SILENT, type SoundCue } from './soundPlay';

/** Só o que o motor lê: as telas (cada uma com os seus quadros, todos sem desenho) e as paradas. */
function engineMovie(doc: Doc, movie: SlideMovie): HtmlMovie {
  const { screens, stops, shown } = movie.plan;
  const index = new Map(screens.map((s, i) => [s.id, i]));
  return {
    frameRate: movie.fps,
    symbols: [],
    elements: [],
    contents: [],
    frames: [{ l: [] }],
    scenes: screens.map((s) => {
      const timeline = screenTimeline(doc, s.id);
      return { frames: new Array<number>(Math.max(1, timeline ? timelineFrameCount(timeline) : 1)).fill(0) };
    }),
    slides: {
      screens: screens.map((s, i) => ({ name: s.name, parent: s.parent === null ? -1 : (index.get(s.parent) ?? -1), scene: i, m: [1, 0, 0, 1, 0, 0] })),
      stops: stops.map((s, i) => ({ s, shown: shown[i]! })),
      number: false,
    },
  } as unknown as HtmlMovie;
}

/** Os sons do filme, ordenados por `at` (segundos do filme); `cut` nos cortados pela saída do slide. */
export function slideMovieCues(doc: Doc, movie: SlideMovie): readonly SoundCue[] {
  const { fps, starts, first, frameCount } = movie;
  const { tracks } = slideSoundTracks(doc, movie.plan);
  if (!tracks.some((t) => t.keys.length > 0)) return [];
  const engine = openClipSounds(engineMovie(doc, movie), { keys: [], frames: 1, fps, owner: 1 }, new Map(), false, tracks);
  const heard = new Map<number, SoundCue>();
  const clips = new Map<string, number>();
  const held = { over: null, down: null };
  let head: SoundHead = { sounding: SILENT, next: 0 };
  let stop = 0;
  for (let tick = 0; tick < frameCount; tick++) {
    while (tick >= starts[stop + 1]!) stop++;
    const at = tick / fps;
    // O instante do tique anterior: com o deste, o motor cortaria e descartaria na mesma chamada o som do slide que sai.
    const now = (tick - 1) / fps;
    // O que acabou é recolhido pela regra de descarte do motor, antes que ele o tire.
    const kept = settle(head.sounding, now);
    if (kept !== head.sounding) {
      const alive = new Set(kept.cues.map((c) => c.id));
      for (const c of head.sounding.cues) if (!alive.has(c.id)) heard.set(c.id, c);
    }
    const state: PlayerState = { show: { stop, since: starts[stop]!, first }, scene: 0, frame: 0, stop, tick, playing: true, clips, pointer: null, over: null, down: null };
    head = advanceClipSounds(engine, head, { tick, frame: 0, at }, now, (tick + 0.5) / fps, { held, from: at, state });
  }
  for (const c of head.sounding.cues) heard.set(c.id, c);
  return [...heard.values()].sort((a, b) => a.at - b.at || a.id - b.id);
}
