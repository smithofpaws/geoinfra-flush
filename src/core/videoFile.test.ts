import { describe, expect, it } from 'vitest';
import { muxMp4 } from './mp4';
import { colorSpaceOf, readVideoFile, videoColorOf } from './videoFile';
import { muxWebm } from './webm';

const AVCC = Uint8Array.of(1, 0x42, 0xc0, 0x1e, 0xff, 0xe0, 0x00);
const samples = (n: number) => Array.from({ length: n }, (_, k) => ({ data: Uint8Array.of(k, k + 1, k + 2), key: k % 15 === 0 }));

describe('readVideoFile', () => {
  it('reconhece o MP4 pela assinatura e dá codec, tamanho, quadros, fps, duração, quadros-chave e os tempos em µs', () => {
    const info = readVideoFile(muxMp4({ width: 320, height: 234, fps: 24, description: AVCC, color: null, samples: samples(20) }));
    expect(info.container).toBe('mp4');
    expect(info.codec).toBe('avc1.42c01e');
    expect(Array.from(info.description!)).toEqual(Array.from(AVCC));
    expect([info.width, info.height, info.frames]).toEqual([320, 234, 20]);
    expect(info.fps).toBe(24);
    expect(info.durationSeconds).toBeCloseTo(20 / 24, 9);
    expect(info.keyFrames).toEqual([0, 15]);
    expect(info.samples[3]!.timestampUs).toBe(125000);
    expect(info.samples[3]!.durationUs).toBe(41667);
    expect(Array.from(info.samples[3]!.data)).toEqual([3, 4, 5]);
  });

  it('reconhece o WebM pela assinatura e dá codec, tamanho, quadros, fps, duração, quadros-chave e os tempos em µs', () => {
    const info = readVideoFile(muxWebm({ width: 321, height: 233, fps: 60, description: null, color: null, samples: samples(6) }, 'V_VP9'));
    expect(info.container).toBe('webm');
    expect(info.codec).toBe('vp09.00.10.08');
    expect(info.description).toBeNull();
    expect([info.width, info.height, info.frames]).toEqual([321, 233, 6]);
    expect(info.fps).toBeCloseTo(60, 4);
    expect(info.durationSeconds).toBeCloseTo(0.1, 9);
    expect(info.keyFrames).toEqual([0]);
    expect(info.samples.map((s) => s.timestampUs)).toEqual([0, 17000, 33000, 50000, 67000, 83000]);
  });

  it('outra assinatura é erro', () => {
    expect(() => readVideoFile(Uint8Array.from({ length: 32 }, () => 7))).toThrow(/desconhecido/);
    expect(() => readVideoFile(new Uint8Array(2))).toThrow();
  });
});

describe('videoColorOf e colorSpaceOf', () => {
  it('smpte170m limitado → 6/6/6/false; bt709; sRGB (iec61966-2-1)', () => {
    expect(videoColorOf({ primaries: 'smpte170m', transfer: 'smpte170m', matrix: 'smpte170m', fullRange: false })).toEqual({ primaries: 6, transfer: 6, matrix: 6, fullRange: false });
    expect(videoColorOf({ primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: true })).toEqual({ primaries: 1, transfer: 1, matrix: 1, fullRange: true });
    expect(videoColorOf({ primaries: 'bt709', transfer: 'iec61966-2-1', matrix: 'rgb', fullRange: true })).toEqual({ primaries: 1, transfer: 13, matrix: 0, fullRange: true });
  });

  it('nome desconhecido ou ausente → null; ida e volta', () => {
    expect(videoColorOf({ primaries: 'x', transfer: 'bt709', matrix: 'bt709' })).toBeNull();
    expect(videoColorOf({ primaries: 'bt709', transfer: 'bt709' })).toBeNull();
    expect(videoColorOf(null)).toBeNull();
    expect(colorSpaceOf(null)).toBeNull();
    const c = { primaries: 9, transfer: 16, matrix: 9, fullRange: false };
    expect(videoColorOf(colorSpaceOf(c))).toEqual(c);
  });
});

describe('readVideoFile com som', () => {
  const head = Uint8Array.from([...'OpusHead'].map((c) => c.charCodeAt(0)).concat([1, 1, 312 & 255, 312 >> 8, 0x44, 0xac, 0, 0, 0, 0, 0]));
  const packets = (n: number) => Array.from({ length: n }, (_, i) => Uint8Array.of(i));
  const video = { width: 320, height: 234, fps: 24, description: AVCC, color: null, samples: samples(24) };

  it('a faixa de imagem é achada pelo tipo e a de som traz a duração', () => {
    const mp4 = readVideoFile(muxMp4(video, { channels: 1, description: Uint8Array.of(0x12, 0x08), hz: 44100, packetSamples: 1024, packets: packets(45), skip: 1024, samples: 44100 }));
    expect([mp4.frames, mp4.sound]).toEqual([24, { codec: 'mp4a.40.2', hz: 44100, channels: 1, packets: 45, durationSeconds: 1 }]);
    const webm = readVideoFile(muxWebm(video, 'V_VP9', { channels: 1, description: head, hz: 48000, packetSamples: 960, packets: packets(51), skip: 312, samples: 48000 }));
    expect([webm.frames, webm.sound!.codec, webm.sound!.packets, webm.sound!.channels]).toEqual([24, 'opus', 51, 1]);
    expect(webm.sound!.durationSeconds).toBeCloseTo(1, 6);
  });

  it('sem faixa de som é null', () => {
    expect(readVideoFile(muxMp4(video)).sound).toBeNull();
    expect(readVideoFile(muxWebm(video, 'V_VP9')).sound).toBeNull();
  });
});
