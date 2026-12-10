import { describe, expect, it } from 'vitest';
import { mp4Timing, mp4UsesLargeOffsets, muxMp4, readMp4, type EncodedVideo } from './mp4';
import type { EncodedSample } from './videoExport';

// Um avcC de exemplo escrito à mão: versão 1, High (0x64), restrições 0, nível 5.1 (0x33), tamanho de NAL 4 bytes, sem SPS nem PPS.
const AVCC = Uint8Array.of(1, 0x64, 0x00, 0x33, 0xff, 0xe0, 0x00);
const COLOR = { primaries: 6, transfer: 6, matrix: 6, fullRange: false };

/** N amostras de tamanhos diferentes com o número do quadro nos bytes; chave nos múltiplos de 15. */
const samplesOf = (n: number): EncodedSample[] => Array.from({ length: n }, (_, k) => ({ data: Uint8Array.from({ length: 3 + (k % 5) }, (_, i) => (k + i) & 255), key: k % 15 === 0 }));
const videoOf = (over: Partial<EncodedVideo> = {}): EncodedVideo => ({ width: 320, height: 234, fps: 24, description: AVCC, color: COLOR, samples: samplesOf(20), ...over });

describe('mp4Timing', () => {
  it('24 → 24000/1000, 29,97 → 29970/1000, 0,01 → 10/1000', () => {
    expect(mp4Timing(24)).toEqual({ timescale: 24000, delta: 1000 });
    expect(mp4Timing(29.97)).toEqual({ timescale: 29970, delta: 1000 });
    expect(mp4Timing(0.01)).toEqual({ timescale: 10, delta: 1000 });
  });
});

describe('muxMp4 + readMp4', () => {
  it('ftyp, moov e mdat nessa ordem; N amostras com os tamanhos e os dados nos offsets', () => {
    const v = videoOf();
    const bytes = muxMp4(v);
    const info = readMp4(bytes);
    expect(info.topBoxes).toEqual(['ftyp', 'moov', 'mdat']);
    expect(info.brands).toEqual(['isom', 'isom', 'iso2', 'avc1', 'mp41']);
    expect(info.samples).toHaveLength(20);
    info.samples.forEach((s, k) => {
      expect(s.size).toBe(v.samples[k]!.data.length);
      expect(Array.from(bytes.subarray(s.offset, s.offset + s.size))).toEqual(Array.from(v.samples[k]!.data));
    });
  });

  it('stts com uma entrada; duração = N·delta e N/fps a 24, 60, 1, 12 e 29,97 fps', () => {
    for (const fps of [24, 60, 1, 12, 29.97]) {
      const info = readMp4(muxMp4(videoOf({ fps, samples: samplesOf(20) })));
      expect(info.duration / info.timescale).toBeCloseTo(20 / fps, 9);
      expect(info.samples.every((s) => s.duration === info.samples[0]!.duration)).toBe(true);
      expect(info.timescale / info.samples[0]!.duration).toBeCloseTo(fps, 9);
    }
  });

  it('stss com os quadros 1, 16, 31 (índices 0, 15, 30)', () => {
    const info = readMp4(muxMp4(videoOf({ samples: samplesOf(40) })));
    expect(info.samples.flatMap((s, i) => (s.key ? [i] : []))).toEqual([0, 15, 30]);
  });

  it('avcC e colr nclx do encoder; codec avc1.PPCCLL do avcC; tkhd e avc1 com W x H', () => {
    const info = readMp4(muxMp4(videoOf()));
    expect(Array.from(info.avcC)).toEqual(Array.from(AVCC));
    expect(info.color).toEqual(COLOR);
    expect(info.codec).toBe('avc1.640033');
    expect([info.width, info.height]).toEqual([320, 234]);
  });

  it('sem cor do encoder não escreve o colr', () => {
    expect(readMp4(muxMp4(videoOf({ color: null }))).color).toBeNull();
    expect(readMp4(muxMp4(videoOf({ color: { ...COLOR, fullRange: true } }))).color?.fullRange).toBe(true);
  });

  it('um quadro só: uma amostra chave de 1/fps', () => {
    const info = readMp4(muxMp4(videoOf({ samples: samplesOf(1) })));
    expect(info.samples).toHaveLength(1);
    expect(info.samples[0]!.key).toBe(true);
    expect(info.duration / info.timescale).toBeCloseTo(1 / 24, 9);
  });

  it('o offset do mdat bate com o que moov declara (o moov vem antes)', () => {
    const bytes = muxMp4(videoOf());
    const info = readMp4(bytes);
    const mdat = bytes.length - videoOf().samples.reduce((n, s) => n + s.data.length, 0);
    expect(info.samples[0]!.offset).toBe(mdat);
  });

  it('o muxer não muda as amostras e dá os mesmos bytes duas vezes', () => {
    const v = videoOf();
    const before = v.samples.map((s) => Array.from(s.data));
    const a = muxMp4(v);
    const b = muxMp4(v);
    expect(Array.from(a)).toEqual(Array.from(b));
    expect(v.samples.map((s) => Array.from(s.data))).toEqual(before);
  });

  it('sem amostras, sem avcC ou primeira não chave: erro', () => {
    expect(() => muxMp4(videoOf({ samples: [] }))).toThrow();
    expect(() => muxMp4(videoOf({ description: null }))).toThrow();
    expect(() => muxMp4(videoOf({ samples: [{ data: Uint8Array.of(1), key: false }] }))).toThrow();
  });

  it('readMp4: arquivo sem moov dá erro com o nome da caixa', () => {
    expect(() => readMp4(Uint8Array.of(0, 0, 0, 8, 102, 116, 121, 112))).toThrow(/moov/);
  });
});

describe('mp4UsesLargeOffsets', () => {
  it('passa a co64 acima de 2^32 − 1', () => {
    expect(mp4UsesLargeOffsets(1000, 2 ** 32 - 1 - 1000)).toBe(false);
    expect(mp4UsesLargeOffsets(1000, 2 ** 32 - 1000)).toBe(true);
  });
});
