import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { mp4Timing, mp4UsesLargeOffsets, muxMp4, readMp4, type EncodedVideo } from './mp4';
import type { EncodedSample } from './videoExport';
import type { EncodedSound } from './videoSound';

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

describe('sem som', () => {
  it('sem som o arquivo é o mesmo de sempre, byte a byte', () => {
    const bytes = muxMp4(videoOf({ samples: samplesOf(40) }));
    expect(bytes.length).toBe(1029);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe('7bd5007bc1fc4706525ba51a4d57b6912ec4e685ad207f016c78a652cc022f59');
  });
});

/** Uma faixa AAC de mentira: cada pacote com o número dele. */
const soundOf = (seconds: number, channels: 1 | 2 = 2): EncodedSound => {
  const samples = Math.round(seconds * 44100);
  const packets = Array.from({ length: Math.ceil((1024 + samples) / 1024) }, (_, i) => Uint8Array.of(200, i & 255, i >> 8));
  return { channels, description: Uint8Array.of(0x12, 0x10), hz: 44100, packetSamples: 1024, packets, skip: 1024, samples };
};

describe('com som', () => {
  const read = (bytes: Uint8Array, s: { offset: number; size: number }) => [...bytes.subarray(s.offset, s.offset + s.size)];

  it('com som: segunda faixa, lista de edição, blocos intercalados e última duração encurtada', () => {
    const video = videoOf({ samples: samplesOf(60) });
    const sound = soundOf(60 / 24);
    const bytes = muxMp4(video, sound);
    const info = readMp4(bytes);
    const audio = info.sound!;
    expect([audio.hz, audio.channels, audio.skip, audio.duration]).toEqual([44100, 2, 1024, 1024 + 110250]);
    expect([...audio.config]).toEqual([0x12, 0x10]);
    expect(audio.samples.length).toBe(sound.packets.length);
    expect(audio.samples.reduce((n, s) => n + s.duration, 0)).toBe(1024 + 110250);
    expect(audio.samples.at(-1)!.duration).toBeLessThan(1024);
    info.samples.forEach((s, k) => expect(read(bytes, s)).toEqual([...video.samples[k]!.data]));
    audio.samples.forEach((s, i) => expect(read(bytes, s)).toEqual([...sound.packets[i]!]));
    // Três blocos de imagem (24 quadros) com o som de cada um em seguida.
    const order = [...info.samples.map((s) => ({ at: s.offset, kind: 'v' })), ...audio.samples.map((s) => ({ at: s.offset, kind: 'a' }))].sort((a, b) => a.at - b.at).map((s) => s.kind).join('');
    expect(order.match(/v+|a+/g)!.map((run) => [run[0], run.length])).toEqual([['v', 24], ['a', 45], ['v', 24], ['a', 43], ['v', 12], ['a', 21]]);
  });

  it('quadros muito longos: os pacotes respeitam o cluster e o bloco', () => {
    const bytes = muxMp4(videoOf({ fps: 0.01, samples: samplesOf(2) }), soundOf(200, 1));
    const info = readMp4(bytes);
    expect(info.samples.length).toBe(2);
    expect(info.sound!.samples.length).toBe(soundOf(200).packets.length);
    // Um quadro, os 100 s de som dele, o outro quadro e o resto.
    expect(info.sound!.samples[0]!.offset).toBe(info.samples[0]!.offset + info.samples[0]!.size);
    expect(info.samples[1]!.offset).toBeGreaterThan(info.sound!.samples[4306]!.offset);
  });

  it('um pacote só', () => {
    const info = readMp4(muxMp4(videoOf({ samples: samplesOf(1) }), { ...soundOf(0), packets: [Uint8Array.of(1)] }));
    expect(info.sound!.samples.map((s) => s.duration)).toEqual([1024]);
  });
});

describe('filme longo', () => {
  it('40 min com som: as tabelas saem inteiras, sem estourar a pilha', () => {
    const video = videoOf({ samples: samplesOf(40 * 60 * 24) });
    const sound = soundOf(40 * 60);
    const info = readMp4(muxMp4(video, sound));
    expect(info.samples).toHaveLength(video.samples.length);
    expect(info.sound!.samples).toHaveLength(sound.packets.length);
    expect(info.samples.at(-1)!.size).toBe(video.samples.at(-1)!.data.length);
    expect(info.sound!.samples.at(-1)!.size).toBe(sound.packets.at(-1)!.length);
  });
});
