import { describe, expect, it } from 'vitest';
import { FACTORY_FRAME_SOUND, type Doc, type SoundItem } from './document';
import type { VideoMovie } from './videoExport';
import {
  audioEncoderSettings,
  encodedSoundOf,
  MAX_VIDEO_SOUND_SECONDS,
  proposedVideoSound,
  SOUND_PADDING,
  VIDEO_SOUND_LIST,
  videoSoundLines,
  videoSoundPlan,
} from './videoSound';
import { screensDocument } from './screensScenario';

const item = (id: string, more: Partial<SoundItem> = {}): SoundItem => ({ kind: 'sound', id, name: id, rate: 1, bits: 8, stereo: false, sampleCount: 10, samples: new Uint8Array(10), ...more });
/** Um documento com uma cena por lista; cada id vira um keyframe numa camada. */
const docOf = (media: SoundItem[], ...scenes: string[][]): Doc =>
  ({
    media,
    timelines: scenes.map((ids) => ({ name: 'S', layers: ids.map((id) => ({ layerType: 'normal', visible: false, keyframes: [{ start: 0, duration: 1, sound: { ...FACTORY_FRAME_SOUND, mediaId: id } }] })) })),
  }) as unknown as Doc;

describe('a proposta da lista', () => {
  const media = [item('m'), item('s', { stereo: true }), item('mp3', { mp3: new Uint8Array(4) })];

  it('um som estéreo em qualquer taxa propõe Stereo', () => {
    expect(proposedVideoSound(docOf(media, ['m', 's']), 0)).toBe('stereo');
    expect(proposedVideoSound(docOf(media, ['m']), 0)).toBe('mono');
    expect(proposedVideoSound(docOf(media, []), 0)).toBe('disable');
  });

  it('o MP3 conta como os outros sons', () => {
    expect(proposedVideoSound(docOf(media, ['mp3']), 0)).toBe('mono');
  });

  it('a proposta depende só do documento e da cena', () => {
    const doc = docOf(media, [], ['s']);
    expect([proposedVideoSound(doc, 0), proposedVideoSound(doc, 1), proposedVideoSound(doc, null), proposedVideoSound(doc, 0)]).toEqual(['disable', 'stereo', 'stereo', 'disable']);
  });

  it('os três itens da lista', () => {
    expect(VIDEO_SOUND_LIST).toEqual([
      { value: 'disable', label: 'Disable' },
      { value: 'mono', label: '44kHz Mono' },
      { value: 'stereo', label: '44kHz Stereo' },
    ]);
  });
});

describe('o plano e o encoder', () => {
  const movie = (format: 'mp4' | 'webm', frameCount = 48, fps = 24) => ({ format, frameCount, fps }) as VideoMovie;

  it('Disable não pede nada; Mono e Stereo dão os canais', () => {
    expect(videoSoundPlan(movie('mp4'), 'disable', false)).toBeNull();
    expect(videoSoundPlan(movie('mp4'), 'mono', true)).toEqual({ channels: 1 });
    expect(videoSoundPlan(movie('webm'), 'stereo', true)).toEqual({ channels: 2 });
  });

  it('sem encoder de áudio ou com mais de 3 horas o vídeo sai sem som e diz por quê', () => {
    expect(videoSoundPlan(movie('mp4'), 'stereo', false)).toEqual({ lost: { format: 'mp4', reason: 'encoder' } });
    expect(videoSoundPlan(movie('webm', MAX_VIDEO_SOUND_SECONDS * 24 + 1), 'mono', false)).toEqual({ lost: { format: 'webm', reason: 'length' } });
    expect(videoSoundPlan(movie('webm', MAX_VIDEO_SOUND_SECONDS * 24), 'mono', true)).toEqual({ channels: 1 });
    expect(videoSoundLines('x.mp4', { format: 'mp4', reason: 'encoder' })).toEqual(['"x.mp4" was exported without sound: this computer cannot encode AAC audio. WebM keeps the sound.']);
    expect(videoSoundLines('x.webm', { format: 'webm', reason: 'encoder' })).toEqual(['"x.webm" was exported without sound: this computer cannot encode Opus audio.']);
    expect(videoSoundLines('x.mp4', { format: 'mp4', reason: 'length' })).toEqual(['"x.mp4" was exported without sound: the movie is longer than 3 hours.']);
  });

  it('AAC no MP4 e Opus no WebM, 96 kbps por canal', () => {
    expect(audioEncoderSettings('mp4', 2)).toEqual({ codec: 'mp4a.40.2', sampleRate: 44100, numberOfChannels: 2, bitrate: 192000, aac: { format: 'aac' } });
    expect(audioEncoderSettings('webm', 1)).toEqual({ codec: 'opus', sampleRate: 44100, numberOfChannels: 1, bitrate: 96000, opus: { format: 'opus' } });
    expect(SOUND_PADDING).toEqual({ mp4: { lead: 1024, tail: 1024 }, webm: { lead: 0, tail: 1764 } });
  });

  const packets = (n: number) => Array.from({ length: n }, (_, i) => Uint8Array.of(i));
  const opusHead = Uint8Array.from([...'OpusHead'].map((c) => c.charCodeAt(0)).concat([1, 2, 312 & 255, 312 >> 8, 0x44, 0xac, 0, 0, 0, 0, 0]));

  it('só os pacotes precisos, o que se descarta na frente e no fim', () => {
    const aac = encodedSoundOf('mp4', 2, 88200, { packets: packets(100), description: Uint8Array.of(0x12, 0x10) });
    expect([aac.hz, aac.packetSamples, aac.skip, aac.samples, aac.packets.length]).toEqual([44100, 1024, 1024, 88200, 88]);
    const opus = encodedSoundOf('webm', 1, 88200, { packets: packets(120), description: opusHead });
    expect([opus.hz, opus.packetSamples, opus.skip, opus.samples, opus.packets.length]).toEqual([48000, 960, 312, 96000, 101]);
  });

  it('erro sem a configuração do encoder ou com pacotes de menos', () => {
    expect(() => encodedSoundOf('mp4', 2, 1000, { packets: packets(9), description: new Uint8Array(0) })).toThrow();
    expect(() => encodedSoundOf('mp4', 2, 88200, { packets: packets(87), description: Uint8Array.of(0x12, 0x10) })).toThrow(/87/);
  });
});

describe('a proposta numa apresentação', () => {
  it('olha as telas que aparecem, qualquer que seja a atual', () => {
    const doc = screensDocument();
    const on = (name: string, stereo: boolean): Doc => ({
      ...doc,
      media: [item('s', { stereo })],
      screens: {
        ...doc.screens!,
        screens: doc.screens!.screens.map((x) =>
          x.name === name && x.timeline ? { ...x, timeline: { ...x.timeline, layers: x.timeline.layers.map((l) => ({ ...l, keyframes: l.keyframes.map((k) => ({ ...k, sound: { ...FACTORY_FRAME_SOUND, mediaId: 's' } })) })) } } : x,
        ),
      },
    });
    expect(proposedVideoSound(on('slide2b', true), 0)).toBe('stereo');
    expect(proposedVideoSound(on('slide1', false), null)).toBe('mono');
    expect(proposedVideoSound(doc, 0)).toBe('disable');
  });
});
