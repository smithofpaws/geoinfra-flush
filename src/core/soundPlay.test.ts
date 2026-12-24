import { describe, expect, it } from 'vitest';
import { FACTORY_FRAME_SOUND, SOUND_LOOP, type FrameSound, type Keyframe, type Layer, type SoundItem, type SoundSync, type SymbolItem, type Timeline } from './document';
import {
  buttonSounds,
  cueSegments,
  envelopeSound,
  cueUntil,
  endClipStreams,
  endScreenSounds,
  enterClipFrame,
  enterSoundFrame,
  joinSounding,
  soundTrackOf,
  haltPlaybackSounds,
  MAX_SOUNDING,
  passHasSound,
  passKind,
  passSeconds,
  previewSound,
  resumePass,
  schedulePass,
  scrubPieces,
  settle,
  silence,
  SILENT,
  type SoundCue,
  type SoundSource,
} from './soundPlay';

const sound = (id: string, seconds: number, rate: 0 | 1 | 2 | 3 = 2): SoundItem => {
  const hz = [5512.5, 11025, 22050, 44100][rate]!;
  return { kind: 'sound', id, name: id, rate, bits: 16, stereo: false, sampleCount: Math.round(seconds * hz), samples: new Uint8Array(0) };
};

const key = (start: number, duration: number, id?: string, sync: SoundSync = 'event', repeat = 1): Keyframe => {
  const s: FrameSound = { ...FACTORY_FRAME_SOUND, mediaId: id, sync, repeat };
  return { start, duration, tween: 'none', shape: { edges: [], fills: [] } as unknown as Keyframe['shape'], elements: [], ...(id ? { sound: s } : {}) };
};

const layer = (keyframes: Keyframe[], extra: Partial<Layer> = {}): Layer => ({ layerType: 'normal', visible: true, keyframes, ...extra }) as Layer;
const timeline = (...layers: Layer[]): Timeline => ({ name: 'S', layers });
const source = (timelines: Timeline[], media = [sound('a', 3), sound('b', 1)], fps = 10): SoundSource => ({ timelines, media, fps, owner: 1 });
const brief = (cues: readonly SoundCue[]) => cues.map((c) => [c.item.id, c.kind, +c.at.toFixed(4), +c.from.toFixed(4), +(cueUntil(c) - c.at).toFixed(4)]);
const play = (src: SoundSource, from = 0) => schedulePass(SILENT, src, { from, origin: 0 });

describe('Event, Start, Stop e Stream', () => {
  it('Event toca inteiro, Start não recomeça se o som toca, Stop cala e o Stream fica no trecho', () => {
    const src = source([
      timeline(
        layer([key(0, 30, 'a')]),
        layer([key(0, 5), key(5, 25, 'a', 'start')]),
        layer([key(0, 11), key(11, 19, 'a', 'stop')]),
        layer([key(0, 17), key(17, 7, 'b', 'stream')]),
      ),
    ]);
    expect(brief(play(src).cues)).toEqual([
      ['a', 'event', 0, 0, 1.1],
      ['b', 'stream', 1.7, 0, 0.7],
    ]);
  });

  it('camada escondida e pasta não tocam; começar no meio do trecho dá o ponto do Stream e não dispara o Event', () => {
    const src = source([timeline(layer([key(0, 20, 'a')]), layer([key(0, 20, 'a', 'stream')]), layer([key(0, 20, 'b')], { visible: false }))]);
    expect(brief(play(src, 5).cues)).toEqual([['a', 'stream', 0, 0.5, 1.5]]);
    expect(passHasSound(src, 19)).toBe(true);
    expect(passHasSound(src, 20)).toBe(false);
  });

  it('um Stop antes do quadro de partida, no mesmo trecho, deixa o Stream calado', () => {
    const src = source([timeline(layer([key(0, 2), key(2, 18, 'a', 'stop')]), layer([key(0, 20, 'a', 'stream')]))]);
    expect(play(src, 5).cues).toEqual([]);
  });

  it('Repeat 0 vale uma passada e Loop não acaba', () => {
    const src = source([timeline(layer([key(0, 2, 'b', 'event', 0)]), layer([key(0, 2, 'a', 'event', SOUND_LOOP)]))]);
    expect(play(src).cues.map((c) => cueUntil(c))).toEqual([1, Infinity]);
  });

  it('no mesmo quadro as camadas valem de cima para baixo', () => {
    const before = [key(0, 5, 'a'), key(5, 5)];
    const stopOnTop = source([timeline(layer([key(0, 5), key(5, 5, 'a', 'stop')]), layer([key(0, 5), key(5, 5, 'a')]), layer(before))]);
    expect(brief(play(stopOnTop).cues)).toEqual([
      ['a', 'event', 0, 0, 0.5],
      ['a', 'event', 0.5, 0, 3],
    ]);
    const eventOnTop = source([timeline(layer([key(0, 5), key(5, 5, 'a')]), layer([key(0, 5), key(5, 5, 'a', 'stop')]), layer(before))]);
    expect(brief(play(eventOnTop).cues)).toEqual([['a', 'event', 0, 0, 0.5]]);
  });

  it('uma passada só com Stop à frente ainda é marcada e cala o Loop que sobrou', () => {
    const src = source([timeline(layer([key(0, 11, 'a', 'event', SOUND_LOOP)]), layer([key(0, 11), key(11, 9, 'a', 'stop')]))]);
    const left = haltPlaybackSounds(play(src), 0.5);
    expect(passHasSound(src, 4)).toBe(false);
    expect(passKind(left, src, 4, false)).toBe('stops');
    expect(brief(schedulePass(left, src, { from: 4, origin: 1 }).cues)).toEqual([['a', 'event', 0, 0, 1.7]]);
    expect(passKind(SILENT, src, 4, false)).toBe('none');
    expect(passKind(SILENT, src, 4, true)).toBe('heard');
  });

  it('parar desfaz o Stop que ainda não chegou, corta o Stream e tira o que não começou', () => {
    const src = source([
      timeline(layer([key(0, 30, 'a')]), layer([key(0, 20), key(20, 10, 'a', 'stop')]), layer([key(0, 30, 'b', 'stream', 9)]), layer([key(0, 25), key(25, 5, 'b')])),
    ]);
    expect(brief(haltPlaybackSounds(play(src), 1).cues)).toEqual([
      ['a', 'event', 0, 0, 3],
      ['b', 'stream', 0, 0, 1],
    ]);
  });

  it('o mesmo id noutro documento é outro som', () => {
    const src = source([timeline(layer([key(0, 5, 'a', 'start')]))]);
    const two = schedulePass(play(src), { ...src, owner: 2 }, { from: 0, origin: 0 });
    expect(two.cues).toHaveLength(2);
    expect(silence(two, 1).cues.map((c) => c.owner)).toEqual([2]);
    expect(silence(two).cues).toEqual([]);
    expect(silence(two, 3)).toBe(two);
    expect(settle(two, 1)).toBe(two);
    expect(settle(two, 3).cues).toEqual([]);
  });

  it('a volta seguinte soma os Events e recomeça os Streams', () => {
    const src = source([timeline(layer([key(0, 10, 'a')]), layer([key(0, 10, 'b', 'stream')]))]);
    expect(passSeconds(src, 4)).toBeCloseTo(0.6);
    const two = schedulePass(play(src), src, { from: 0, origin: passSeconds(src, 0) });
    expect(brief(two.cues)).toEqual([
      ['a', 'event', 0, 0, 3],
      ['b', 'stream', 0, 0, 1],
      ['a', 'event', 1, 0, 3],
      ['b', 'stream', 1, 0, 1],
    ]);
    expect(new Set(two.cues.map((c) => c.id)).size).toBe(4);
  });

  it('as cenas em sequência', () => {
    const src = source([timeline(layer([key(0, 5, 'a')])), timeline(layer([key(0, 5, 'a', 'start')]), layer([key(0, 5, 'b')]))]);
    expect(brief(play(src).cues)).toEqual([
      ['a', 'event', 0, 0, 3],
      ['b', 'event', 0.5, 0, 1],
    ]);
  });

  it('desligar o Mute no meio traz o Stream no ponto e só os Events dos quadros seguintes', () => {
    const src = source([timeline(layer([key(0, 20, 'a', 'stream')]), layer([key(0, 10, 'b'), key(10, 10, 'b')]))]);
    expect(brief(resumePass(SILENT, src, { from: 0, origin: 0 }, 0.55).cues)).toEqual([
      ['a', 'stream', 0.55, 0.55, 1.45],
      ['b', 'event', 1, 0, 1],
    ]);
  });

  it('o arraste toca o pedaço de um quadro do Stream e nunca o Event', () => {
    const src = source([timeline(layer([key(0, 20, 'a', 'stream')]), layer([key(0, 20, 'b')]))]);
    expect(brief(scrubPieces(SILENT, src, 7, 2).cues)).toEqual([['a', 'piece', 2, 0.7, 0.1]]);
    const none = source([timeline(layer([key(0, 20, 'b')]))]);
    expect(scrubPieces(SILENT, none, 7, 2)).toBe(SILENT);
  });

  it('o preview toca o som uma vez do começo', () => {
    expect(brief(previewSound(SILENT, 4, sound('b', 1), 2).cues)).toEqual([['b', 'event', 2, 0, 1]]);
  });

  it('teto de vozes', () => {
    const src = source([timeline(...Array.from({ length: MAX_SOUNDING + 8 }, () => layer([key(0, 5, 'a')])), layer([key(0, 2), key(2, 3, 'a', 'stop')]))]);
    const cues = play(src).cues;
    expect(cues).toHaveLength(MAX_SOUNDING);
    expect(cues.every((c) => c.cut === 0.2)).toBe(true);
  });

  it('mil camadas com som e dezesseis mil quadros', () => {
    const layers = Array.from({ length: 1000 }, (_, i) => layer(Array.from({ length: 16 }, (_, k) => key(k * 1000, 1000, 'a', k % 2 ? 'stop' : i % 2 ? 'event' : 'stream'))));
    const src = source([timeline(...layers)]);
    const t = performance.now();
    play(src, 500);
    expect(performance.now() - t).toBeLessThan(2000);
  });
});

describe('trechos emendam na amostra em toda taxa', () => {
  it.each([0, 1, 2, 3] as const)('código de taxa %i', (rate) => {
    const hz = [5512.5, 11025, 22050, 44100][rate]!;
    const cue: SoundCue = { id: 1, owner: 1, item: sound('a', 0.3, rate), kind: 'event', at: 2, from: 0.1, end: 6.5 };
    const parts = cueSegments(cue, -Infinity, 100);
    expect(parts[0]).toMatchObject({ at: 2, start: Math.round(0.1 * hz) });
    for (let i = 1; i < parts.length; i++) {
      expect(parts[i]!.start).toBe(parts[i - 1]!.start + parts[i - 1]!.count);
      expect(parts[i]!.at).toBeCloseTo(parts[i - 1]!.at + parts[i - 1]!.count / hz, 9);
    }
    expect(parts.reduce((n, p) => n + p.count, 0)).toBe(Math.round(4.5 * hz));
    expect([...cueSegments(cue, -Infinity, parts[2]!.at), ...cueSegments(cue, parts[2]!.at, 100)]).toEqual(parts);
  });

  it('um Loop de dez amostras rende um trecho por segundo', () => {
    const item = { ...sound('a', 1, 3), sampleCount: 10 };
    expect(cueSegments({ id: 1, owner: 1, item, kind: 'event', at: 0, from: 0, end: Infinity }, 100, 103)).toHaveLength(3);
  });
});

describe('o trecho In a Out', () => {
  // 'b' tem 1 s: In em 0,25 s e Out em 0,75 s (posições de 44,1 kHz).
  const trimmed = (start: number, duration: number, sync: SoundSync, repeat = 1, id = 'b'): Keyframe => {
    const k = key(start, duration, id, sync, repeat);
    return { ...k, sound: { ...k.sound!, in: 11025, out: 33075 } };
  };
  const shape = { in: 11025, out: 33075, points: [] };

  it('a passada vale o trecho In a Out em Event, Stream, arraste e Button', () => {
    const src = source([timeline(layer([trimmed(0, 20, 'event', 3)]), layer([trimmed(0, 20, 'stream', 3)]))]);
    const cues = play(src).cues;
    expect(brief(cues)).toEqual([
      ['b', 'event', 0, 0, 1.5],
      ['b', 'stream', 0, 0, 1.5],
    ]);
    expect(cues.map((c) => c.shape)).toEqual([shape, shape]);
    const piece = scrubPieces(SILENT, src, 3, 0).cues;
    expect(brief(piece)).toEqual([['b', 'piece', 0, 0.3, 0.1]]);
    expect(piece[0]!.shape).toEqual(shape);
    expect(scrubPieces(SILENT, src, 15, 0).cues).toEqual([]);
    const button = { kind: 'symbol', timeline: timeline(layer([key(0, 1), key(1, 1), trimmed(2, 2, 'event')])) } as unknown as SymbolItem;
    const down = buttonSounds(SILENT, { media: src.media, fps: 10, owner: 1 }, button, 'down', 0).cues;
    expect(brief(down)).toEqual([['b', 'event', 0, 0, 0.5]]);
    expect(down[0]!.shape).toEqual(shape);
    expect(brief(envelopeSound(SILENT, 1, sound('b', 1), { in: 11025, out: 33075, envelope: [], repeat: 2 }, 4).cues)).toEqual([['b', 'event', 4, 0, 1]]);
  });

  it('trecho vazio não toca, mas o Stop dele cala', () => {
    const empty = (start: number, duration: number, sync: SoundSync): Keyframe => {
      const k = key(start, duration, 'a', sync, SOUND_LOOP);
      return { ...k, sound: { ...k.sound!, in: 200000 } };
    };
    for (const sync of ['event', 'stream'] as const) {
      const src = source([timeline(layer([empty(0, 10, sync)]))]);
      expect(play(src).cues).toEqual([]);
      expect(passHasSound(src, 0)).toBe(false);
    }
    const stopped = source([timeline(layer([key(0, 5), empty(5, 5, 'stop')]), layer([key(0, 10, 'a')]))]);
    expect(brief(play(stopped).cues)).toEqual([['a', 'event', 0, 0, 0.5]]);
    const s = SILENT;
    expect(envelopeSound(s, 1, sound('a', 1), { in: 50000, out: 0x3fffffff, envelope: [], repeat: 1 }, 0)).toBe(s);
  });
});

describe('a agenda um quadro por vez', () => {
  const env = (k: Keyframe): Keyframe => ({ ...k, sound: { ...k.sound!, in: 11025, out: 66150, envelope: [{ at: 0, left: 32768, right: 0 }] } });
  const src = source([
    timeline(
      layer([key(0, 30, 'a')]),
      layer([key(0, 5), key(5, 25, 'a', 'start')]),
      layer([key(0, 11), key(11, 19, 'a', 'stop')]),
      layer([key(0, 17), key(17, 7, 'b', 'stream', 3)]),
      layer([env(key(0, 20, 'a', 'stream', SOUND_LOOP))]),
      layer([key(0, 2), key(2, 28, 'b', 'event', SOUND_LOOP)]),
      layer([key(0, 30, 'a')], { visible: false }),
      layer([], { layerType: 'folder' }),
    ),
    timeline(layer([key(0, 3, 'b', 'start'), key(3, 4, 'a', 'stream')]), layer([key(0, 3), env(key(3, 4, 'a', 'event', 2))])),
  ]);

  it('entrar quadro a quadro dá a mesma agenda da passada inteira', () => {
    const track = soundTrackOf(src);
    expect(track.frames).toBe(37);
    let s = SILENT;
    for (let f = 0; f < track.frames; f++) s = enterSoundFrame(s, track, f, f / track.fps);
    const whole = play(src).cues;
    expect(s.cues.length).toBe(whole.length);
    s.cues.forEach((c, i) => {
      const w = whole[i]!;
      expect([c.id, c.item.id, c.kind, c.shape]).toEqual([w.id, w.item.id, w.kind, w.shape]);
      for (const [a, b] of [[c.at, w.at], [c.from, w.from], [cueUntil(c), cueUntil(w)]] as const) {
        if (Number.isFinite(b)) expect(a).toBeCloseTo(b, 9);
        else expect(a).toBe(b);
      }
    });
    expect(enterSoundFrame(s, track, 1, 9)).toBe(s);
  });

  it('a saída que abre no meio pega cada som no ponto em que estaria', () => {
    const s = play(source([timeline(layer([key(0, 40, 'a', 'event', SOUND_LOOP)]), layer([env(key(0, 40, 'a'))]), layer([key(0, 5, 'b')]), layer([key(0, 5), key(5, 35, 'b')]))]));
    // O relógio anda 100 s e a saída só abre 3600 s depois do começo do filme.
    const joined = joinSounding(s, 100, 3700);
    expect(joined.cues.map((c) => [c.item.id, c.at, c.from, cueUntil(c)])).toEqual([['a', 3700, 3600, Infinity]]);
    const early = joinSounding(s, 100, 100.75);
    expect(brief(early.cues)).toEqual([
      ['a', 'event', 100.75, 0.75, Infinity],
      ['a', 'event', 100.75, 0.75, 0.5],
      ['b', 'event', 100.75, 0.75, 0.25],
      ['b', 'event', 100.75, 0.25, 0.75],
    ]);
    expect(early.cues[1]!.shape).toEqual(s.cues[1]!.shape);
    expect(joinSounding(s, 100, 99).cues.map((c) => c.from)).toEqual([0, 0, 0, 0]);
  });
});

describe('o som de um Movie Clip', () => {
  it('o Stream repetido de um clipe dura no máximo o trecho do keyframe em cada passada e acaba com a linha do tempo dele', () => {
    const track = soundTrackOf(source([timeline(layer([key(0, 5, 'a', 'stream', 3), key(5, 15)]))]));
    let s = enterClipFrame(SILENT, track, track.keys, 1, 7);
    expect(brief(s.cues)).toEqual([['a', 'stream', 1, 0, 1.5]]);
    expect(s.cues[0]!.line).toBe(7);
    expect(endClipStreams(s, new Set([8]), 2)).toBe(s);
    s = endClipStreams(s, new Set([7]), 2);
    expect(brief(s.cues)).toEqual([['a', 'stream', 1, 0, 1]]);
    // Começa e acaba no mesmo instante: sai da lista.
    expect(endClipStreams(enterClipFrame(SILENT, track, track.keys, 1, 7), new Set([7]), 1).cues).toEqual([]);
    // Uma vez: acaba no keyframe seguinte.
    const once = soundTrackOf(source([timeline(layer([key(0, 5, 'a', 'stream'), key(5, 15)]))]));
    expect(brief(enterClipFrame(SILENT, once, once.keys, 0, 1).cues)).toEqual([['a', 'stream', 0, 0, 0.5]]);
    // No quadro 1 dado de novo o Stream não recomeça, e num clipe de um quadro ele é mudo.
    expect(enterClipFrame(SILENT, once, once.keys, 0, null)).toBe(SILENT);
    expect(enterClipFrame(SILENT, { ...once, frames: 1 }, once.keys, 0, 1)).toBe(SILENT);
  });

  it('o Stream de um clipe não é visto por Start nem Stop, e o clipe não vê Stream nenhum', () => {
    const track = (sync: SoundSync) => soundTrackOf(source([timeline(layer([key(0, 30, 'a', sync)]))]));
    const root = (s: ReturnType<typeof enterSoundFrame>, sync: SoundSync, at: number) => enterSoundFrame(s, track(sync), 0, at);
    const inClip = (s: ReturnType<typeof enterSoundFrame>, sync: SoundSync, at: number) => enterClipFrame(s, track(sync), track(sync).keys, at, 1);
    const clipStream = inClip(SILENT, 'stream', 0);
    expect(root(clipStream, 'stop', 1)).toBe(clipStream);
    expect(root(clipStream, 'start', 1).cues).toHaveLength(2);
    const rootStream = root(SILENT, 'stream', 0);
    expect(inClip(rootStream, 'stop', 1)).toBe(rootStream);
    expect(inClip(rootStream, 'start', 1).cues).toHaveLength(2);
    // Entre Events o Start e o Stop são do filme inteiro.
    const event = root(SILENT, 'event', 0);
    expect(inClip(event, 'start', 1)).toBe(event);
    expect(brief(inClip(event, 'stop', 1).cues)).toEqual([['a', 'event', 0, 0, 1]]);
    const clipEvent = inClip(SILENT, 'event', 0);
    expect(root(clipEvent, 'start', 1)).toBe(clipEvent);
    expect(brief(root(clipEvent, 'stop', 1).cues)).toEqual([['a', 'event', 0, 0, 1]]);
  });
});

describe('endScreenSounds', () => {
  const cue = (id: number, at: number, screen?: number, end = 10) => ({ id, owner: 1, item: {} as SoundItem, kind: 'event' as const, at, from: 0, end, ...(screen === undefined ? {} : { screen }) });

  it('corta o que já soa nas telas dadas, tira o que ia começar e não toca no resto', () => {
    const s = { cues: [cue(1, 0, 2), cue(2, 5, 2), cue(3, 0, 1), cue(4, 0), cue(5, 0, 3, Infinity)], nextId: 6 };
    const got = endScreenSounds(s, new Set([2, 3]), 4);
    expect(got.cues.map((c) => [c.id, c.cut])).toEqual([[1, 4], [3, undefined], [4, undefined], [5, 4]]);
    expect(endScreenSounds(s, new Set([9]), 4)).toBe(s);
  });
});
