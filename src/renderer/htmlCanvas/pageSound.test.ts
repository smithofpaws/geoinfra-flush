// O som da página com um motor e um relógio de mentira: o que abre, quando, e em que ponto.
import { afterEach, describe, expect, it, vi } from 'vitest';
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
import { steppedOutput } from '../audio.fixtures';
import { createSoundEngine, type SoundEngine } from '../soundEngine';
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
    lead: () => 0.05,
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

describe('o som da página numa saída em passos', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  /** Dois slides a 10 fps. O segundo chega no quadro 2 (o player já andou um) e dá um Event de 3 s no quadro 3, um depois. */
  const deck = (): HtmlMovie => {
    const long: SoundItem = { kind: 'sound', id: 'a', name: 'a', rate: 2, bits: 16, stereo: false, sampleCount: 66150, samples: new Uint8Array(132300) };
    const event = { ...key(2, 28, emptyShape()), sound: { ...FACTORY_FRAME_SOUND, mediaId: 'a', sync: 'event' as const } };
    const doc = deckDocument(
      [
        { name: 'presentation', parent: null, timeline: timeline('presentation', layer(1, [key(0, 1)])) },
        { name: 'slide1', parent: 'presentation', timeline: timeline('slide1', layer(1, [key(0, 1)])) },
        { name: 'slide2', parent: 'presentation', timeline: timeline('slide2', layer(1, [key(0, 2), event])) },
      ],
      [long],
    );
    const built = buildHtmlMovie(doc, true);
    const plan = htmlSoundPlan(doc, built.movie.elements, new Set());
    const items = plan.items.map(({ item: s }) => ({ rate: s.rate, bits: s.bits, stereo: s.stereo, count: s.sampleCount, uri }));
    return { ...pageMovie(built.movie), sound: { items, keys: [], buttons: {}, screens: plan.screenKeys! } } as HtmlMovie;
  };

  it('o som de um quadro logo depois da chegada espera a saída e toca inteiro', async () => {
    const page = deck();
    const bad: string[] = [];
    const step = (14 * 128) / 44100;
    for (const latency of [0.09, 0.13, 0.17]) {
      for (let phase = 0; phase < step; phase += 0.004) {
        const out = steppedOutput({ timers: (ms) => void vi.advanceTimersByTime(ms), step, phase, latency, declared: 1882 / 44100, cost: 1 });
        const engine = createSoundEngine(out.open);
        const sound = createPageSound(page, { engine, decodeMp3: async () => [] })!;
        await tick();
        vi.useFakeTimers();
        // O performance.now volta a ser o da saída: os temporizadores falsos o tomam.
        vi.spyOn(performance, 'now').mockImplementation(out.now);
        const player = openHtmlMovie(page);
        let s = initialPlayerState(player);
        sound.gesture();
        let advanced = false;
        for (let k = 0; k < 90; k++) {
          const now = performance.now();
          if (!advanced && now >= 600) {
            advanced = true;
            s = playerSlide(player, s, 'next');
          }
          while (s.tick < Math.floor(now / 100)) s = playerTick(player, s);
          sound.follow({ tick: s.tick, frame: 0, at: s.tick * 100 }, now, s);
          out.advance(16);
        }
        const [first] = out.nodes;
        // Um quadro (0,1 s) depois do som que a chegada daria.
        const due = sound.state().visits![1]!.from + 0.1;
        if (!first) bad.push(`${latency}/${phase.toFixed(3)}: nada tocou`);
        else if (first.offset > 1e-9 || Math.abs(first.heard - due) > 2 / 44100 || first.slack < step - 1e-6) {
          bad.push(`${latency}/${phase.toFixed(3)}: perde ${(first.offset * 1000).toFixed(1)} ms, ${((first.heard - due) * 1000).toFixed(1)} ms da chegada, folga ${(first.slack * 1000).toFixed(1)} ms`);
        }
        engine.dispose();
        vi.restoreAllMocks();
        vi.useRealTimers();
      }
    }
    expect(bad).toEqual([]);
  });
});

describe('o som da página enquanto a saída se enche', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  /** Um motor de mentira: a leitura e o relógio do contexto vêm do teste, e a antecedência é a que o teste pede. */
  function scripted(lead: number) {
    const log: (readonly SoundCue[])[] = [];
    const world = { perf: 0, context: 0, stamp: null as { contextTime: number; performanceTime: number } | null };
    const engine: SoundEngine = {
      start: () => world.context + lead,
      lead: () => lead,
      now: () => world.context,
      stamp: () => world.stamp,
      apply: (_, cues) => void log.push(cues),
      tap: () => ({}) as never,
      dispose: () => undefined,
    };
    return { engine, log, world };
  }

  it('com as leituras de uma saída enchendo o som entra no instante da imagem', async () => {
    const rows = [
      [13.8, 0.000138, 8.8], [30.5, 0.000138, 8.8], [52.7, 0.00054, 51.9], [69.4, 0.00054, 51.9], [86.1, 0.00054, 51.9], [102.8, 0.000488, 94.5], [119.4, 0.000488, 94.5],
      [130.4, 0.000488, 94.5], [147.1, 0.043299, 137.3], [163.7, 0.043299, 137.3], [180.5, 0.085838, 180], [197.1, 0.085838, 180], [213.8, 0.085838, 180], [230.5, 0.128496, 222.5],
    ] as const;
    const firm = -0.093996;
    const { engine, log, world } = scripted(0.09);
    const sound = createPageSound(movie(), { engine, decodeMp3: async () => [] })!;
    await tick();
    sound.gesture();
    for (const [now, contextTime, performanceTime] of rows) {
      world.perf = now;
      world.context = contextTime + 0.128;
      world.stamp = { contextTime, performanceTime };
      const k = Math.floor(now / 100);
      sound.follow({ tick: k, frame: k, at: k * 100 }, now, state(null, null));
    }
    const [cue] = log.at(-1)!;
    expect(Math.abs(sound.state().offset! - firm)).toBeLessThan(0.0002);
    expect(Math.abs(cue!.at - cue!.from - firm)).toBeLessThan(0.0002);
  });

  it('sem leitura nenhuma o som abre em 1 s pelo relógio do contexto', async () => {
    const { engine, world } = scripted(0.05);
    const sound = createPageSound(movie(), { engine, decodeMp3: async () => [] })!;
    await tick();
    sound.gesture();
    const turn = (now: number): void => {
      world.perf = now;
      world.context = now / 1000 + 0.02;
      const k = Math.floor(now / 100);
      sound.follow({ tick: k, frame: k, at: k * 100 }, now, state(null, null));
    };
    for (let now = 0; now < 1000; now += 16) turn(now);
    expect(sound.state().on).toBe(false);
    turn(1008);
    expect(sound.state().offset).toBeCloseTo(0.02, 9);
  });

  const STEP = (14 * 128) / 44100;

  /** A página sobre o motor de verdade e uma saída que se enche, com o gesto no instante 0. `skip` = o `follow` não é chamado. */
  async function filled(page: HtmlMovie, o: { latency: number; phase: number; turn: number; ms?: number; skip?: (now: number) => boolean }) {
    const out = steppedOutput({ timers: (ms) => void vi.advanceTimersByTime(ms), step: STEP, phase: o.phase, latency: o.latency * STEP, declared: STEP, filling: true });
    const engine = createSoundEngine(out.open);
    const sound = createPageSound(page, { engine, decodeMp3: async () => [] })!;
    await tick();
    vi.useFakeTimers();
    vi.spyOn(performance, 'now').mockImplementation(out.now);
    if (!page.sound!.auto) sound.gesture();
    for (let now = 0; now <= (o.ms ?? 2500); now = out.now()) {
      if (!o.skip?.(now)) {
        const k = Math.floor(now / 100);
        sound.follow({ tick: k, frame: k % 100, at: k * 100 }, now, state(null, null));
      }
      out.advance(o.turn);
    }
    const result = { state: sound.state(), nodes: out.nodes, firm: o.phase + STEP - o.latency * STEP };
    engine.dispose();
    vi.restoreAllMocks();
    vi.useRealTimers();
    return result;
  }

  /** O que há de errado no que soou: antes de `since`, fora da imagem, com folga de menos de um passo ou com emenda torta. */
  function wrong({ state, nodes, firm }: Awaited<ReturnType<typeof filled>>): string | null {
    const heard = nodes.filter((n) => n.until > n.when);
    const [first] = heard;
    if (!state.on || !first) return 'nada soou';
    if (Math.abs(state.offset! - firm) > 0.001) return `diferença ${((state.offset! - firm) * 1000).toFixed(1)} ms fora`;
    if (Math.abs(state.origin! - firm) > 0.001) return `imagem ${((state.origin! - firm) * 1000).toFixed(1)} ms fora`;
    if (Math.abs(first.when - state.since!) > 2 / 44100 || first.slack < STEP - 1e-6) return `primeiro nó ${((first.when - state.since!) * 1000).toFixed(1)} ms de since, folga ${(first.slack * 1000).toFixed(1)} ms`;
    for (let k = 1; k < heard.length; k++) {
      const gap = heard[k]!.heard - heard[k - 1]!.until;
      if (Math.abs(gap) > 2 / 44100) return `emenda ${k}: ${(gap * 1000).toFixed(2)} ms`;
    }
    return null;
  }

  it('numa saída que demora a firmar nada se ouve antes, e o som entra inteiro e no instante da imagem', async () => {
    const bad: string[] = [];
    let undone = 0;
    for (let latency = 3; latency <= 18; latency += 3) {
      for (let phase = 0; phase < STEP; phase += 0.003) {
        for (const turn of [7, 16, 25, 60]) {
          const got = await filled(movie(), { latency, phase, turn });
          if (got.nodes.some((n) => n.until <= n.when)) undone++;
          const problem = wrong(got);
          if (problem) bad.push(`${latency}/${phase.toFixed(3)}/${turn}: ${problem}`);
        }
      }
    }
    expect(bad).toEqual([]);
    // A varredura passa por aberturas desfeitas.
    expect(undone).toBeGreaterThan(0);
  });

  it('com auto a saída que se enche abre certa sem gesto', async () => {
    const page = movie();
    const auto = { ...page, sound: { ...page.sound!, auto: true as const } };
    for (const latency of [3, 6]) {
      for (let phase = 0; phase < STEP; phase += 0.006) expect(wrong(await filled(auto, { latency, phase, turn: 16 }))).toBeNull();
    }
  });

  it('a aba escondida na abertura', async () => {
    for (const from of [0, 40, 90, 300]) {
      for (let phase = 0; phase < STEP; phase += 0.006) {
        const got = await filled(movie(), { latency: 6, phase, turn: 16, skip: (now) => now > from && now < 1500 });
        expect(wrong(got)).toBeNull();
      }
    }
  });

  it('escondida logo depois de abrir numa saída lenta, o que soa segue e o som seguinte sai certo', async () => {
    const page = movie([{ f: 0, n: 10, i: 0, y: 'event', r: 1 }, { f: 30, n: 10, i: 0, y: 'event', r: 1 }]);
    const got = await filled(page, { latency: 12, phase: 0.01, turn: 16, ms: 4500, skip: (now) => now > 110 && now < 1500 });
    const next = got.nodes.find((n) => n.until > n.when && n.when > 2.5 + got.firm)!;
    expect(Math.abs(got.state.offset! - got.firm)).toBeLessThan(0.001);
    // O quadro 31 entra 3 s depois do começo do filme.
    expect(Math.abs(next.when - (3 + got.firm))).toBeLessThan(0.001);
  });

  /** Um filme ou uma apresentação com um Button (em 110, 110) que mostra um Movie Clip com som no Over. */
  function overScene(kind: 'filme' | 'clipes' | 'apresentação'): HtmlMovie {
    if (kind === 'filme') return movie([{ f: 0, n: 100, i: 0, y: 'event', r: 1 }, { f: 2, n: 98, i: 0, y: 'stream', r: 1 }]);
    if (kind === 'clipes') return clipMovie().page;
    const long: SoundItem = { kind: 'sound', id: 'a', name: 'a', rate: 2, bits: 16, stereo: false, sampleCount: 66150, samples: new Uint8Array(132300) };
    const event = { ...key(0, 1, emptyShape()), sound: { ...FACTORY_FRAME_SOUND, mediaId: 'a', sync: 'event' as const } };
    const doc = deckDocument(
      [
        { name: 'presentation', parent: null, timeline: timeline('presentation', layer(1, [key(0, 1)])) },
        { name: 'slide1', parent: 'presentation', timeline: timeline('slide1', layer(1, [event])) },
        { name: 'slide2', parent: 'presentation', timeline: timeline('slide2', layer(1, [event])) },
      ],
      [long],
    );
    const built = buildHtmlMovie(doc, true);
    const plan = htmlSoundPlan(doc, built.movie.elements, new Set());
    const items = plan.items.map(({ item: s }) => ({ rate: s.rate, bits: s.bits, stereo: s.stereo, count: s.sampleCount, uri }));
    return { ...pageMovie(built.movie), sound: { items, keys: [], buttons: {}, screens: plan.screenKeys! } } as HtmlMovie;
  }

  /**
   * A página aberta cedo com uma leitura parada (`early`) e desfeita quando a saída anda, contra a que só abre nesse instante. `change` = o
   * instante do avanço de slide ou do ponteiro sobre o Button.
   */
  async function opened(page: HtmlMovie, over: string | null, o: { early: boolean; firmAt: number; change: number; auto: boolean }) {
    const { engine, log, world } = scripted(0.5);
    const sound = createPageSound(o.auto ? { ...page, sound: { ...page.sound!, auto: true as const } } : page, { engine, decodeMp3: async () => [] })!;
    await tick();
    const slides = page.sound!.screens ? openHtmlMovie(page) : null;
    const player = slides ?? (over === null ? null : openHtmlMovie(page));
    let s = player ? initialPlayerState(player) : state(null, null);
    if (!o.auto) sound.gesture();
    let changed = false;
    let now = 0;
    const follow = (): void => sound.follow({ tick: s.tick ?? 0, frame: s.frame ?? 0, at: (s.tick ?? 0) * 100 }, now, s);
    for (let k = 0; k <= 45; k++) {
      now = world.perf = k * 16;
      world.context = 1 + now / 1000;
      // Parada: o contexto não anda. Cedo, o relógio dela ainda não passou de 100 ms; tarde, já passou, e o som espera.
      world.stamp = now >= o.firmAt ? { contextTime: 1 + now / 1000, performanceTime: now } : { contextTime: 0.0001, performanceTime: o.early ? 0 : now * 2 };
      if (!changed && now >= o.change) {
        changed = true;
        if (slides) s = playerSlide(slides, s as ReturnType<typeof initialPlayerState>, 'next');
        else {
          const before = s;
          s = { ...s, over };
          sound.pointer(before, s);
        }
      }
      if (player) while (s.tick < Math.floor(now / 100)) s = playerTick(player, s as ReturnType<typeof initialPlayerState>);
      else s = { ...s, tick: Math.floor(now / 100), frame: Math.floor(now / 100) };
      follow();
    }
    return { cues: log.at(-1) ?? [], state: sound.state(), undone: log.some((c) => c.length === 0) };
  }

  it('desfazer a abertura e abrir de novo dá a agenda de quem abre uma vez só', async () => {
    const bad: string[] = [];
    let undone = 0;
    let cases = 0;
    for (const kind of ['filme', 'clipes', 'apresentação'] as const) {
      const page = overScene(kind);
      const over = kind === 'clipes' ? clipMovie().over : null;
      for (const auto of kind === 'apresentação' ? [false, true] : [false]) {
        for (let change = 16; change <= 400; change += 16) {
          // A saída anda dentro da janela de desfazer: até 0,25 s depois de abrir.
          for (const firmAt of [128, 208, 320]) {
            const twice = await opened(page, over, { early: true, firmAt, change, auto });
            const once = await opened(page, over, { early: false, firmAt, change, auto });
            cases++;
            if (twice.undone) undone++;
            const name = `${kind}${auto ? ' auto' : ''}/${change}/${firmAt}`;
            const plain = (c: SoundCue) => [c.id, c.kind, c.screen ?? 0, c.at, c.from, cueUntil(c)] as const;
            const a = twice.cues.map(plain);
            const b = once.cues.map(plain);
            const same = a.length === b.length && a.every((row, i) => row.every((v, j) => (typeof v === 'number' ? Math.abs(v - (b[i]![j] as number)) < 1e-9 : v === b[i]![j])));
            if (!same) bad.push(`${name}: ${JSON.stringify(a)} contra ${JSON.stringify(b)}`);
            else if (Math.abs(twice.state.since! - once.state.since!) > 1e-9) bad.push(`${name}: since`);
          }
        }
      }
    }
    expect(bad.slice(0, 5)).toEqual([]);
    expect(undone).toBe(cases);
  });
});
