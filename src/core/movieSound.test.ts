import { describe, expect, it } from 'vitest';
import { FACTORY_FRAME_SOUND, SOUND_LOOP, type Doc, type FrameSound, type Keyframe, type Layer, type SoundItem, type SoundSync, type Timeline } from './document';
import { MIX_HZ, movieMixer, movieSampleAt, movieSoundOf, type MixChannels } from './movieSound';
import { screensDocument } from './screensScenario';
import { slideMovieOf } from './slideMovie';
import { cueUntil, MAX_SOUNDING, type SoundCue } from './soundPlay';

/** Som de 44 kHz e 16 bits com todas as amostras iguais a `value` (em estéreo, o direito vale `right`). */
function sound(id: string, seconds: number, value = 0.25, right?: number): SoundItem {
  const stereo = right !== undefined;
  const count = Math.round(seconds * MIX_HZ);
  const samples = new Uint8Array(count * (stereo ? 4 : 2));
  const view = new DataView(samples.buffer);
  for (let i = 0; i < count; i++) {
    view.setInt16(i * (stereo ? 4 : 2), Math.round(value * 32768), true);
    if (stereo) view.setInt16(i * 4 + 2, Math.round(right * 32768), true);
  }
  return { kind: 'sound', id, name: id, rate: 3, bits: 16, stereo, sampleCount: count, samples };
}

const key = (start: number, duration: number, id?: string, sync: SoundSync = 'event', repeat = 1, more: Partial<FrameSound> = {}): Keyframe => ({
  start,
  duration,
  tween: 'none',
  shape: { edges: [], fills: [] } as unknown as Keyframe['shape'],
  elements: [],
  ...(id ? { sound: { ...FACTORY_FRAME_SOUND, mediaId: id, sync, repeat, ...more } } : {}),
});
const layer = (keyframes: Keyframe[], extra: Partial<Layer> = {}): Layer => ({ layerType: 'normal', visible: true, keyframes, ...extra }) as Layer;
const scene = (...layers: Layer[]): Timeline => ({ name: 'S', layers });
const docOf = (timelines: Timeline[], media: SoundItem[], fps = 10): Doc => ({ name: 'd', width: 100, height: 100, frameRate: fps, backgroundColor: '#ffffff', timelines, media }) as Doc;

const brief = (cues: readonly SoundCue[]) => cues.map((c) => [c.item.id, c.kind, +c.at.toFixed(4), Number.isFinite(cueUntil(c)) ? +(cueUntil(c) - c.at).toFixed(4) : Infinity]);
const cuesOf = (timelines: Timeline[], media: SoundItem[] = [sound('a', 3), sound('b', 1)]) => brief(movieSoundOf(docOf(timelines, media), 2).cues);
const mixAll = (doc: Doc, frames: number, channels: MixChannels = 2) => movieMixer(movieSoundOf(doc, channels)).next(movieSampleAt(frames, doc.frameRate));

describe('a agenda do filme gravado', () => {
  it('Event e Start: o Start não repete o que já soa', () => {
    expect(cuesOf([scene(layer([key(0, 30, 'a')]), layer([key(0, 5), key(5, 25, 'a', 'start')]), layer([key(0, 9), key(9, 21, 'a')]))])).toEqual([
      ['a', 'event', 0, 3],
      ['a', 'event', 0.9, 3],
    ]);
  });

  it('Stop cala', () => {
    expect(cuesOf([scene(layer([key(0, 30, 'a')]), layer([key(0, 11), key(11, 19, 'a', 'stop')]))])).toEqual([['a', 'event', 0, 1.1]]);
  });

  it('Stream acaba no keyframe', () => {
    expect(cuesOf([scene(layer([key(0, 7, 'a', 'stream'), key(7, 13)]))])).toEqual([['a', 'stream', 0, 0.7]]);
  });

  it('Stream repetido passa do keyframe e repete só o trecho', () => {
    expect(cuesOf([scene(layer([key(0, 7, 'a', 'stream', 3), key(7, 3)])), scene(layer([key(0, 5)]))])).toEqual([['a', 'stream', 0, 2.1]]);
  });

  it('Stream repetido é calado por um Stop', () => {
    expect(cuesOf([scene(layer([key(0, 5, 'b', 'stream', SOUND_LOOP), key(5, 25)]), layer([key(0, 12), key(12, 18, 'b', 'stop')]))])).toEqual([['b', 'stream', 0, 1.2]]);
  });

  it('Loop vai até o fim do filme', () => {
    const media = [sound('b', 0.1)];
    expect(cuesOf([scene(layer([key(0, 5, 'b', 'event', SOUND_LOOP)]))], media)).toEqual([['b', 'event', 0, Infinity]]);
    const [left] = mixAll(docOf([scene(layer([key(0, 5, 'b', 'event', SOUND_LOOP)]))], media), 5);
    expect([left!.length, left!.at(-1)]).toEqual([22050, 0.25]);
  });

  it('camada escondida soa e pasta não', () => {
    expect(cuesOf([scene(layer([key(0, 5, 'a')], { visible: false }), layer([key(0, 5, 'b')], { layerType: 'folder' }))])).toEqual([['a', 'event', 0, 3]]);
  });

  it('todas as cenas em sequência', () => {
    expect(cuesOf([scene(layer([key(0, 5)])), scene(layer([key(0, 3), key(3, 2, 'b')]))])).toEqual([['b', 'event', 0.8, 1]]);
  });

  it('documento sem som não tem cue e a mistura é silêncio', () => {
    const doc = docOf([scene(layer([key(0, 5)]))], []);
    expect(movieSoundOf(doc, 1).cues).toEqual([]);
    expect(mixAll(doc, 5, 1)).toEqual([new Float32Array(22050)]);
  });
});

describe('a mistura', () => {
  it('o quadro k começa em round(k · 44100 / fps) e o total é o do filme', () => {
    expect([movieSampleAt(0, 24), movieSampleAt(1, 24), movieSampleAt(3, 24), movieSampleAt(48, 24)]).toEqual([0, 1838, 5513, 88200]);
    expect(movieSampleAt(52, 29.97)).toBe(Math.round((52 * 44100) / 29.97));
    const [left] = mixAll(docOf([scene(layer([key(0, 2), key(2, 3, 'b')]))], [sound('b', 0.1)]), 5);
    expect([left![8819], left![8820], left![8820 + 4409], left![8820 + 4410]]).toEqual([0, 0.25, 0.25, 0]);
  });

  it('a leitura em pedaços dá as mesmas amostras', () => {
    const ramp = { ...sound('r', 0.4), rate: 1 as const, sampleCount: 4410, samples: Uint8Array.from({ length: 8820 }, (_, i) => (i % 2 ? (i >> 9) & 127 : i & 255)) };
    const doc = docOf([scene(layer([key(0, 3, 'r', 'event', 4), key(3, 7)]), layer([key(0, 2), key(2, 8, 'r', 'event', 2, { effect: 'fadeOut', envelope: [{ at: 0, left: 32768, right: 0 }, { at: 17000, left: 0, right: 32768 }] })]))], [ramp]);
    const whole = mixAll(doc, 10);
    const mixer = movieMixer(movieSoundOf(doc, 2));
    const parts: number[][] = [[], []];
    for (let left = whole[0]!.length, n = 1; left > 0; left -= n, n = Math.min(left, n * 3 + 1)) mixer.next(n).forEach((c, k) => parts[k]!.push(...c));
    expect(parts).toEqual(whole.map((c) => [...c]));
  });

  it('taxa menor sobe por interpolação linear e segura a última amostra', () => {
    const item: SoundItem = { ...sound('s', 0), rate: 2, sampleCount: 2, samples: new Uint8Array(new Int16Array([8192, 16384]).buffer) };
    const [left] = mixAll(docOf([scene(layer([key(0, 1, 's')]))], [item]), 1, 1);
    expect([...left!.subarray(0, 5)]).toEqual([0.25, 0.375, 0.5, 0.5, 0]);
  });

  it('o envelope e o trecho entram na mistura', () => {
    const sounding = { envelope: [{ at: 0, left: 16384, right: 0 }], in: 4410, out: 8820 };
    const [left, right] = mixAll(docOf([scene(layer([key(0, 5, 'a', 'event', 1, sounding)]))], [sound('a', 1)]), 5);
    expect([left![0], left![4409], left![4410], right![0]]).toEqual([0.125, 0.125, 0, 0]);
  });

  it('o som que passa do fim é cortado', () => {
    const pcm = mixAll(docOf([scene(layer([key(0, 2, 'a')]))], [sound('a', 3)]), 2);
    expect([pcm[0]!.length, pcm[0]!.at(-1)]).toEqual([8820, 0.25]);
  });

  it('o corte nos extremos vem depois da soma', () => {
    const media = [sound('p', 0.1, 0.75), sound('q', 0.1, 0.75), sound('n', 0.1, -0.75)];
    const together = (...ids: string[]) => mixAll(docOf([scene(...ids.map((id) => layer([key(0, 1, id)])))], media), 1)[0]![0];
    expect([together('p', 'q'), together('p', 'q', 'n')]).toEqual([1, 0.75]);
  });

  it('Mono é a média e o som mono vai aos dois canais', () => {
    const doc = docOf([scene(layer([key(0, 1, 's')]))], [sound('s', 0.1, 0.5, -0.25)]);
    expect(mixAll(doc, 1, 1)[0]![0]).toBe(0.125);
    const mono = mixAll(docOf([scene(layer([key(0, 1, 'b')]))], [sound('b', 0.1)]), 1);
    expect([mono.length, mono[0]![0], mono[1]![0]]).toEqual([2, 0.25, 0.25]);
  });

  it('16 000 keyframes com som e 32 em Loop: o pedaço custa pelos que soam', () => {
    const media = [sound('loop', 0.05, 0.001), ...Array.from({ length: 16 }, (_, i) => sound(`t${i}`, 0.001, 0.001))];
    const loops = Array.from({ length: MAX_SOUNDING / 2 }, () => layer([key(0, 1000, 'loop', 'event', SOUND_LOOP)]));
    const many = Array.from({ length: 16 }, (_, l) => layer(Array.from({ length: 1000 }, (_, f) => key(f, 1, `t${l}`))));
    const movie = movieSoundOf(docOf([scene(...loops, ...many)], media, 100), 2);
    expect(movie.cues.length).toBeGreaterThan(15000);
    const mixer = movieMixer(movie);
    const started = performance.now();
    for (let f = 0; f < 1000; f++) mixer.next(441);
    // 10 s de filme com até 32 sons juntos: a lista inteira percorrida a cada pedaço passaria muito disto.
    expect(performance.now() - started).toBeLessThan(3000);
  });
});

describe('a mistura de uma apresentação', () => {
  it('silencia no quadro da troca de slide', () => {
    const base = screensDocument();
    const doc: Doc = {
      ...base,
      media: [sound('s', 20)],
      screens: {
        ...base.screens!,
        screens: base.screens!.screens.map((x) =>
          x.name === 'slide1' && x.timeline ? { ...x, timeline: { ...x.timeline, layers: x.timeline.layers.map((l) => ({ ...l, keyframes: l.keyframes.map((k) => ({ ...k, sound: { ...FACTORY_FRAME_SOUND, mediaId: 's' } })) })) } } : x,
        ),
      },
    };
    const slides = slideMovieOf(doc, 1)!;
    const [left] = movieMixer(movieSoundOf(doc, 1, slides)).next(2 * MIX_HZ);
    expect([left![0], left![MIX_HZ - 1], left![MIX_HZ], left![2 * MIX_HZ - 1]]).toEqual([0.25, 0.25, 0, 0]);
  });
});
