// O som da página com um motor e um relógio de mentira: o que abre, quando, e em que ponto.
import { describe, expect, it } from 'vitest';
import { bytesToBase64 } from '../../core/base64';
import { createDocument, FACTORY_FRAME_SOUND, type SoundItem } from '../../core/document';
import { buildHtmlMovie } from '../../core/htmlCanvas/build';
import { at, deckDocument, instance, key, layer, pageMovie, rect, symbol, timeline } from '../../core/htmlCanvas/htmlScenario';
import { initialPlayerState, openHtmlMovie, playerPointer, playerSlide, playerTick } from '../../core/htmlCanvas/player';
import { htmlSoundPlan } from '../../core/htmlCanvas/sounds';
import { publishSettingsOf, setPublishSettings } from '../../core/publish';
import { emptyShape } from '../../core/shape';
import { resolveInstances } from '../../core/symbol';
import type { HtmlMovie, HtmlSoundKey } from '../../core/htmlCanvas/movie';
import type { PlayerState } from '../../core/htmlCanvas/player';
import { cueUntil, type SoundCue } from '../../core/soundPlay';
import { wavFile } from '../../core/soundImport';
import type { SoundEngine } from '../soundEngine';
import { createPageSound } from './pageSound';

const uri = `data:audio/wav;base64,${bytesToBase64(wavFile({ rate: 2, bits: 16, stereo: false, samples: new Uint8Array(200) }))}`;
/** Um filme de 100 quadros a 10 fps: um som de 3 s no quadro 1 e um Button (`btn`) que toca no Down. */
const movie = (keys: HtmlSoundKey[] = [{ f: 0, n: 100, i: 0, y: 'event', r: 1 }]): HtmlMovie =>
  ({
    frameRate: 10,
    scenes: [{ frames: Array.from({ length: 100 }, () => 0) }],
    sound: {
      items: [{ rate: 2, bits: 16, stereo: false, count: 66150, uri }],
      keys,
      buttons: { btn: { n: 4, keys: [{ f: 2, n: 1, i: 0, y: 'event', r: 1 }] } },
    },
  }) as unknown as HtmlMovie;

function fake(broken = false) {
  const log: (readonly SoundCue[])[] = [];
  const world = { perf: 0, started: false, taps: 0, jitter: 0 };
  /** O contexto começa a andar no gesto: o instante dele é o tempo desde o gesto. */
  let startedAt = 0;
  const contextTime = (): number => (world.started ? (world.perf - startedAt) / 1000 : 0);
  const engine: SoundEngine = {
    start: () => contextTime() + 0.05,
    now: contextTime,
    stamp: () => (world.started ? { contextTime: contextTime() + world.jitter, performanceTime: world.perf } : null),
    apply: (_, cues) => void log.push(cues),
    tap: () => {
      if (broken) return null;
      world.taps++;
      if (!world.started) {
        world.started = true;
        startedAt = world.perf;
      }
      return {} as never;
    },
    dispose: () => undefined,
  };
  return { engine, log, world };
}

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 5));
/** Anda o relógio da imagem de `from` a `to` ms, de 16 em 16, com o filme começado em 0. */
function run(sound: ReturnType<typeof createPageSound>, world: { perf: number }, from: number, to: number): void {
  for (world.perf = from; world.perf <= to; world.perf += 16) {
    const t = Math.floor(world.perf / 100);
    sound!.follow({ tick: t, frame: t % 100, at: t * 100 }, world.perf, state(null, null));
  }
}
const state = (over: string | null, down: string | null): PlayerState => ({ over, down }) as PlayerState;

describe('o som da página', () => {
  it('sem sons não há som de página', () => {
    expect(createPageSound({} as HtmlMovie, { engine: fake().engine, decodeMp3: async () => [] })).toBeNull();
  });

  it('nada abre antes do gesto', async () => {
    const { engine, log, world } = fake();
    const sound = createPageSound(movie(), { engine, decodeMp3: async () => [] });
    await tick();
    run(sound, world, 0, 1000);
    sound!.pointer(state(null, null), state('0@btn', null));
    expect([world.taps, log.length, sound!.state()]).toEqual([0, 0, { on: false }]);
  });

  it('no gesto o som entra no ponto do filme', async () => {
    const { engine, log, world } = fake();
    const sound = createPageSound(movie(), { engine, decodeMp3: async () => [] });
    await tick();
    run(sound, world, 0, 1000);
    world.perf = 1008;
    sound!.gesture();
    run(sound, world, 1008, 1300);
    const now = sound!.state();
    expect(now.on).toBe(true);
    // O quadro 1 teria sido ouvido no instante -1,008 do contexto (ele começou em 1008 ms).
    expect(now.origin).toBeCloseTo(-1.008, 6);
    const cue = log.at(-1)![0]!;
    expect(cue.at).toBeCloseTo(now.since!, 9);
    expect(cue.from).toBeCloseTo(cue.at - now.origin!, 6);
    expect(cueUntil(cue) - cue.at + cue.from).toBeCloseTo(3, 6);
  });

  it('o Button do primeiro clique toca do começo', async () => {
    const { engine, log, world } = fake();
    const sound = createPageSound(movie([]), { engine, decodeMp3: async () => [] });
    await tick();
    sound!.gesture();
    sound!.pointer(state('0@btn', null), state('0@btn', '0@btn'));
    expect(log).toHaveLength(0);
    run(sound, world, 0, 300);
    const [cue] = log.at(-1)!;
    expect([cue!.from, cue!.at]).toEqual([0, sound!.state().since]);
    // Depois de aberta, a passagem sai na hora.
    sound!.pointer(state('0@btn', '0@btn'), state('0@btn', null));
    sound!.pointer(state('0@btn', null), state('0@btn', '0@btn'));
    expect(log.at(-1)!.length).toBe(2);
  });

  it('a leitura do relógio que oscila não move o som', async () => {
    const { engine, log, world } = fake();
    const sound = createPageSound(movie([{ f: 0, n: 10, i: 0, y: 'event', r: 1 }, { f: 30, n: 10, i: 0, y: 'event', r: 1 }]), { engine, decodeMp3: async () => [] });
    await tick();
    sound!.gesture();
    for (let t = 0; t <= 3200; t += 16) {
      world.perf = t;
      world.jitter = (t / 16) % 2 ? 0.004 : -0.004;
      const k = Math.floor(t / 100);
      sound!.follow({ tick: k, frame: k, at: k * 100 }, t, state(null, null));
    }
    const second = log.at(-1)!.find((c) => c.id === 2)!;
    expect(second.at - sound!.state().origin!).toBeCloseTo(3, 6);
  });

  it('halt para o Stream e deixa o Event ir ao fim; sem saída de áudio a página segue muda', async () => {
    const { engine, log, world } = fake();
    const sound = createPageSound(movie([{ f: 0, n: 50, i: 0, y: 'stream', r: 1 }, { f: 0, n: 50, i: 0, y: 'event', r: 1 }]), { engine, decodeMp3: async () => [] });
    await tick();
    sound!.gesture();
    run(sound, world, 0, 400);
    sound!.halt();
    const [stream, event] = log.at(-1)!;
    expect(cueUntil(stream!)).toBeCloseTo(engine.now(), 6);
    expect(cueUntil(event!)).toBeGreaterThan(2);

    const mute = fake(true);
    const none = createPageSound(movie(), { engine: mute.engine, decodeMp3: async () => [] });
    await tick();
    none!.gesture();
    run(none, mute.world, 0, 500);
    expect([mute.log.length, none!.state()]).toEqual([0, { on: false }]);
  });
});

/** Um filme de 100 quadros a 10 fps com um Movie Clip de 20 quadros (um Stream e um Event) e um Button com outro clipe no Over. */
function clipMovie(): { page: HtmlMovie; over: string } {
  const media: SoundItem = { kind: 'sound', id: 'a', name: 'a', rate: 2, bits: 16, stereo: false, sampleCount: 66150, samples: new Uint8Array(132300) };
  const sounded = (frames: number, sync: 'event' | 'stream') => ({ ...key(0, frames), sound: { ...FACTORY_FRAME_SOUND, mediaId: 'a', sync } });
  const clip = symbol('m', 'movieClip', layer(1, [key(0, 20, rect(0, 0, 9, 9))]), layer(2, [sounded(20, 'event')]), layer(3, [sounded(20, 'stream')]));
  const shown = symbol('o', 'movieClip', layer(1, [sounded(20, 'event')]));
  const button = symbol('btn', 'button', layer(1, [key(0, 4, rect(0, 0, 40, 40))]), layer(2, [key(0, 1), key(1, 1, emptyShape(), [instance('o', 'movieClip')]), key(2, 2)]));
  const root = layer(1, [key(0, 100, emptyShape(), [instance('m', 'movieClip'), instance('btn', 'button', at(100, 100))])]);
  const base = resolveInstances({ ...createDocument('teste'), frameRate: 10, media: [media], library: [clip, shown, button], timelines: [timeline('s', root)] });
  const doc = setPublishSettings(base, { ...publishSettingsOf(base), script: 2 });
  const built = buildHtmlMovie(doc, true);
  const plan = htmlSoundPlan(doc, built.movie.elements, new Set());
  const items = [{ rate: 2 as const, bits: 16 as const, stereo: false, count: 66150, uri }];
  const page: HtmlMovie = { ...pageMovie(built.movie), sound: { items, keys: plan.keys, buttons: plan.buttons, clips: plan.clips, oneState: true } };
  const player = openHtmlMovie(page);
  return { page, over: playerPointer(player, initialPlayerState(player), { kind: 'move', at: [110, 110] }).over! };
}

describe('o som da página com Movie Clips', () => {
  const playing = async () => {
    const { engine, log, world } = fake();
    const { page, over } = clipMovie();
    const sound = createPageSound(page, { engine, decodeMp3: async () => [] })!;
    await tick();
    return { engine, log, world, page, over, sound };
  };

  it('no gesto os sons dos clipes entram no ponto do filme', async () => {
    const { log, world, sound } = await playing();
    run(sound, world, 0, 1000);
    world.perf = 1008;
    sound.gesture();
    run(sound, world, 1008, 1300);
    const now = sound.state();
    const cues = log.at(-1)!;
    expect(cues.map((c) => c.kind).sort()).toEqual(['event', 'stream']);
    for (const c of cues) {
      expect(c.at).toBeCloseTo(now.since!, 9);
      expect(c.from).toBeCloseTo(c.at - now.origin!, 6);
    }
  });

  it('um Button que muda depois não mexe no que já soa', async () => {
    const { engine, log, world, over, sound } = await playing();
    sound.gesture();
    run(sound, world, 0, 400);
    const before = log.at(-1)!;
    const from = engine.start();
    sound.pointer(state(null, null), state(over, null));
    const after = log.at(-1)!;
    for (const c of before) expect(after).toContainEqual(c);
    const added = after.filter((c) => !before.some((b) => b.id === c.id));
    expect(added).toHaveLength(1);
    expect(added[0]!.at).toBeGreaterThanOrEqual(from - 1e-9);
  });

  it('parar e ir a um quadro recomeça os clipes de onde o player está', async () => {
    const { log, world, page, sound } = await playing();
    sound.gesture();
    run(sound, world, 0, 400);
    sound.halt();
    expect(log.at(-1)!.filter((c) => c.kind === 'stream').every((c) => cueUntil(c) <= 0.5)).toBe(true);
    const known = new Set(log.at(-1)!.map((c) => c.id));
    // O player volta a andar no tique 5, com o clipe no quadro 18: a volta dele é no tique 7.
    const player = openHtmlMovie(page);
    const clips = new Map([...initialPlayerState(player).clips.keys()].map((k) => [k, 18]));
    for (let t = 5; t <= 9; t++) {
      world.perf = t * 100;
      sound.follow({ tick: t, frame: t, at: t * 100 }, t * 100, { ...state(null, null), scene: 0, frame: t, tick: t, clips } as PlayerState);
    }
    const added = log.at(-1)!.filter((c) => !known.has(c.id));
    expect(added.map((c) => c.kind).sort()).toEqual(['event', 'stream']);
    expect(added[0]!.at - sound.state().origin!).toBeCloseTo(0.7, 6);
  });
});

describe('o som da página de uma apresentação', () => {
  /** Dois slides a 10 fps, o segundo com um Event de 3 s no quadro 1. */
  const deck = (auto: boolean) => {
    const long: SoundItem = { kind: 'sound', id: 'a', name: 'a', rate: 2, bits: 16, stereo: false, sampleCount: 66150, samples: new Uint8Array(132300) };
    const event = { ...key(0, 1, emptyShape()), sound: { ...FACTORY_FRAME_SOUND, mediaId: 'a', sync: 'event' as const } };
    const doc = deckDocument(
      [
        { name: 'presentation', parent: null, timeline: timeline('presentation', layer(1, [key(0, 1)])) },
        { name: 'slide1', parent: 'presentation', timeline: timeline('slide1', layer(1, [key(0, 1)])) },
        { name: 'slide2', parent: 'presentation', timeline: timeline('slide2', layer(1, [event])) },
      ],
      [long],
    );
    const built = buildHtmlMovie(doc, true);
    const plan = htmlSoundPlan(doc, built.movie.elements, new Set());
    const items = plan.items.map(({ item: s }) => ({ rate: s.rate, bits: s.bits, stereo: s.stereo, count: s.sampleCount, uri }));
    return { ...pageMovie(built.movie), sound: { items, keys: [], buttons: {}, screens: plan.screenKeys!, ...(auto ? { auto: true as const } : {}) } } as HtmlMovie;
  };

  /** Anda até `to` ms; a tecla chega em `key` ms e abre a saída. */
  async function walk(auto: boolean, key: number, to: number) {
    const page = deck(auto);
    const { engine, log, world } = fake();
    const sound = createPageSound(page, { engine, decodeMp3: async () => [] })!;
    await tick();
    const player = openHtmlMovie(page);
    let s = initialPlayerState(player);
    let pressed = false;
    for (world.perf = 0; world.perf <= to; world.perf += 16) {
      if (!pressed && world.perf >= key) {
        pressed = true;
        sound.gesture();
        s = playerSlide(player, s, 'next');
      }
      while (s.tick < Math.floor(world.perf / 100)) s = playerTick(player, s);
      sound.follow({ tick: s.tick, frame: 0, at: s.tick * 100 }, world.perf, s);
    }
    return { sound, log };
  }

  it('o avanço que libera a saída toca o Event do slide desde o começo', async () => {
    const { sound, log } = await walk(false, 320, 900);
    const [cue] = log.at(-1)!;
    expect([cue!.from, cue!.screen]).toEqual([0, 2]);
    const state = sound.state();
    expect(cue!.at).toBeCloseTo(state.since!, 9);
    expect(state.visits!.map((v) => v.stop)).toEqual([0, 1]);
    expect(state.visits![1]!.from).toBeCloseTo(state.since!, 9);
  });

  it('com auto a saída abre sem gesto', async () => {
    const { sound } = await walk(true, 100000, 400);
    expect(sound.state().on).toBe(true);
  });
});
