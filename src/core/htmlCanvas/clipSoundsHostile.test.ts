// O custo de andar as linhas do tempo dos Movie Clips na conta do som: cresce com o que leva som, não com o que há no palco.
import { describe, expect, it } from 'vitest';
import { createDocument, FACTORY_FRAME_SOUND, type FrameElement, type Keyframe, type SoundItem, type SymbolItem } from '../document';
import { emptyShape } from '../shape';
import { SILENT } from '../soundPlay';
import { resolveInstances } from '../symbol';
import { buildHtmlMovie } from './build';
import { advanceClipSounds, type HeldButton } from './clipSounds';
import { deckDocument, instance, key, layer, pageMovie, rect, symbol, timeline } from './htmlScenario';
import type { HtmlMovie } from './movie';
import { initialPlayerState, openHtmlMovie, playerPointer, playerSlide, playerTick } from './player';
import { htmlSoundPlan, openHtmlSounds, type SoundHead } from './sounds';

const item: SoundItem = { kind: 'sound', id: 'a', name: 'a', rate: 2, bits: 16, stereo: false, sampleCount: 2205, samples: new Uint8Array(4410) };
const sounded = (k: Keyframe): Keyframe => ({ ...k, sound: { ...FACTORY_FRAME_SOUND, mediaId: 'a', sync: 'event' } });
const sounding = (id: string): SymbolItem => symbol(id, 'movieClip', layer(1, [key(0, 4, rect(0, 0, 9, 9))]), layer(2, [sounded(key(0, 4))]));
const mute = (id: string): SymbolItem => symbol(id, 'movieClip', layer(1, [key(0, 4, rect(0, 0, 9, 9))]));

function open(elements: FrameElement[], library: SymbolItem[]) {
  const doc = resolveInstances({ ...createDocument('teste'), media: [item], timelines: [timeline('Scene 1', layer(1, [key(0, 48, emptyShape(), elements)]))], library });
  const built = buildHtmlMovie(doc, true);
  const plan = htmlSoundPlan(doc, built.movie.elements, new Set());
  const items = plan.items.map(({ item: s }) => ({ rate: s.rate, bits: s.bits, stereo: s.stereo, count: s.sampleCount, uri: '' }));
  const page: HtmlMovie = { ...pageMovie(built.movie), sound: { items, keys: plan.keys, buttons: plan.buttons, clips: plan.clips } };
  return { page, opened: openHtmlSounds(page)! };
}

/** Os milissegundos de `ticks` tiques, um de cada vez. */
function measure(m: ReturnType<typeof open>, ticks: number, held: (tick: number) => HeldButton = () => ({ over: null, down: null })): number {
  let head: SoundHead = { sounding: SILENT, next: 0 };
  const start = performance.now();
  for (let tick = 0; tick < ticks; tick++) {
    const clock = { tick, frame: tick % 48, at: tick / 24 };
    head = advanceClipSounds(m.opened.clips!, head, clock, clock.at, clock.at + 0.5, { held: held(tick), from: clock.at });
  }
  expect(head.next).toBeGreaterThanOrEqual(ticks);
  return performance.now() - start;
}

describe('o custo do som dos Movie Clips', () => {
  it('quatrocentos clipes com som andam em tempo proporcional', () => {
    const m = open(Array.from({ length: 400 }, () => instance('s', 'movieClip')), [sounding('s')]);
    expect(measure(m, 480)).toBeLessThan(2000);
  });

  it('clipes sem som não custam', () => {
    const m = open([...Array.from({ length: 1000 }, () => instance('mudo', 'movieClip')), instance('s', 'movieClip')], [mute('mudo'), sounding('s')]);
    expect(measure(m, 480)).toBeLessThan(500);
  });

  it('Buttons um dentro do outro não multiplicam as linhas do tempo sem teto', () => {
    // Em ActionScript 3.0 os três estados vivem juntos: sem teto seriam 3 elevado a 14.
    const nest = (i: number): SymbolItem => symbol(`b${i}`, 'button', layer(1, [key(0, 4, emptyShape(), [i ? instance(`b${i - 1}`, 'button') : instance('s', 'movieClip')])]));
    const m = open([instance('b13', 'button')], [sounding('s'), ...Array.from({ length: 14 }, (_, i) => nest(i))]);
    expect(measure(m, 96)).toBeLessThan(5000);
  });

  it('muitas telas com som e clipes, a parada trocando a cada tique', () => {
    const own = () => layer(1, [sounded(key(0, 4, emptyShape(), Array.from({ length: 5 }, () => instance('s', 'movieClip'))))]);
    const doc = deckDocument(
      [
        { name: 'presentation', parent: null, timeline: timeline('presentation', layer(1, [sounded(key(0, 4))])) },
        ...Array.from({ length: 100 }, (_, i) => ({ name: `slide${i}`, parent: 'presentation', timeline: timeline(`slide${i}`, own()) })),
      ],
      [item],
      [sounding('s')],
      24,
    );
    const built = buildHtmlMovie(doc, true);
    const plan = htmlSoundPlan(doc, built.movie.elements, new Set());
    const items = plan.items.map(({ item: s }) => ({ rate: s.rate, bits: s.bits, stereo: s.stereo, count: s.sampleCount, uri: '' }));
    const page: HtmlMovie = { ...pageMovie(built.movie), sound: { items, keys: [], buttons: {}, clips: plan.clips, screens: plan.screenKeys! } };
    const opened = openHtmlSounds(page)!;
    const player = openHtmlMovie(page);
    let state = initialPlayerState(player);
    let head: SoundHead = { sounding: SILENT, next: 0 };
    let spent = 0;
    for (let tick = 0; tick < 200; tick++) {
      if (tick > 0) state = playerTick(player, playerSlide(player, state, state.stop === 99 ? 'first' : 'next'));
      const at = tick / 24;
      const start = performance.now();
      head = advanceClipSounds(opened.clips!, head, { tick, frame: 0, at }, at, at + 0.5, { held: { over: null, down: null }, from: at, state });
      spent += performance.now() - start;
    }
    expect(head.next).toBeGreaterThanOrEqual(200);
    expect(spent).toBeLessThan(5000);
  });

  it('o ponteiro que entra e sai a cada quadro', () => {
    const button = symbol('b', 'button', layer(1, [key(0, 4, rect(0, 0, 9, 9))]), layer(2, [key(0, 4, emptyShape(), [instance('s', 'movieClip')])]));
    const m = open(Array.from({ length: 100 }, () => instance('b', 'button')), [sounding('s'), button]);
    const player = openHtmlMovie(m.page);
    const over = playerPointer(player, initialPlayerState(player), { kind: 'move', at: [2, 2] }).over;
    expect(over).not.toBeNull();
    expect(measure(m, 600, (tick) => ({ over: tick % 2 ? over : null, down: null }))).toBeLessThan(5000);
  });
});
