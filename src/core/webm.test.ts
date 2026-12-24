import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { EncodedVideo } from './mp4';
import type { EncodedSample } from './videoExport';
import type { EncodedSound } from './videoSound';
import { muxWebm, readWebm } from './webm';

const COLOR = { primaries: 6, transfer: 6, matrix: 6, fullRange: false };
const samplesOf = (n: number, size = (k: number) => 3 + (k % 5)): EncodedSample[] => Array.from({ length: n }, (_, k) => ({ data: Uint8Array.from({ length: size(k) }, (_, i) => (k + i) & 255), key: k % 15 === 0 }));
const videoOf = (over: Partial<EncodedVideo> = {}): EncodedVideo => ({ width: 321, height: 233, fps: 24, description: null, color: COLOR, samples: samplesOf(20), ...over });

describe('muxWebm + readWebm', () => {
  it('EBML webm 4/2, SeekHead aponta para Info, Tracks e Cues, TimestampScale 1 ms, Duration N·1000/fps exato, DefaultDuration, V_VP9, tamanho ímpar, Colour', () => {
    const bytes = muxWebm(videoOf(), 'V_VP9');
    const info = readWebm(bytes);
    expect(info.docType).toBe('webm');
    expect(info.sections).toEqual(['SeekHead', 'Info', 'Tracks', 'Cluster', 'Cluster', 'Cues']);
    expect(info.timestampScale).toBe(1000000);
    expect(info.duration).toBe((20 * 1000) / 24);
    expect(info.defaultDuration).toBe(Math.round(1e9 / 24));
    expect(info.codecId).toBe('V_VP9');
    expect([info.width, info.height]).toEqual([321, 233]);
    expect(info.color).toEqual(COLOR);
    expect(Object.keys(info.seek).sort()).toEqual(['Cues', 'Info', 'Tracks']);
    // As posições do SeekHead partem do começo dos dados do Segment: cada uma cai em um elemento do nome certo.
    const cluster = bytes.findIndex((_, i) => bytes[i] === 0x1f && bytes[i + 1] === 0x43 && bytes[i + 2] === 0xb6 && bytes[i + 3] === 0x75);
    const segmentData = cluster - info.clusters[0]!.position;
    expect(Array.from(bytes.subarray(segmentData + info.seek.Info!, segmentData + info.seek.Info! + 4))).toEqual([0x15, 0x49, 0xa9, 0x66]);
    expect(Array.from(bytes.subarray(segmentData + info.seek.Tracks!, segmentData + info.seek.Tracks! + 4))).toEqual([0x16, 0x54, 0xae, 0x6b]);
    expect(Array.from(bytes.subarray(segmentData + info.seek.Cues!, segmentData + info.seek.Cues! + 4))).toEqual([0x1c, 0x53, 0xbb, 0x6b]);
  });

  it('N SimpleBlocks com o tempo round(k·1000/fps) ms, a marca de chave nos múltiplos de 15 e os dados nos offsets', () => {
    const v = videoOf({ fps: 60, samples: samplesOf(32) });
    const bytes = muxWebm(v, 'V_VP9');
    const info = readWebm(bytes);
    expect(info.blocks).toHaveLength(32);
    info.blocks.forEach((b, k) => {
      expect(b.time).toBe(Math.round((k * 1000) / 60));
      expect(b.key).toBe(k % 15 === 0);
      expect(Array.from(bytes.subarray(b.offset, b.offset + b.size))).toEqual(Array.from(v.samples[k]!.data));
    });
  });

  it('cluster novo em cada quadro-chave e quando passaria de 32767 ms; Cues com um ponto por cluster que começa em quadro-chave', () => {
    const a = readWebm(muxWebm(videoOf({ samples: samplesOf(40) }), 'V_VP9'));
    expect(a.clusters.map((c) => c.timestamp)).toEqual([0, 625, 1250]);
    expect(a.cues).toEqual(a.clusters.map((c) => ({ time: c.timestamp, clusterPosition: c.position })));
    // 0,4 fps: 2500 ms por quadro; só o primeiro é chave, e o int16 relativo estoura a cada 14 quadros.
    const slow = readWebm(muxWebm(videoOf({ fps: 0.4, samples: samplesOf(20).map((s, k) => ({ ...s, key: k === 0 })) }), 'V_VP9'));
    expect(slow.clusters.length).toBeGreaterThan(1);
    expect(slow.clusters.every((c, i) => i === 0 || c.timestamp - slow.clusters[i - 1]!.timestamp <= 32767 + 2500)).toBe(true);
    expect(slow.cues).toHaveLength(1);
    expect(slow.blocks.map((b) => b.time)).toEqual(Array.from({ length: 20 }, (_, k) => k * 2500));
  });

  it('tamanhos EBML no menor comprimento (126/127 e 16382/16383 bytes)', () => {
    const lengthOfSizeField = (n: number) => {
      const bytes = muxWebm(videoOf({ samples: [{ data: new Uint8Array(n), key: true }] }), 'V_VP9');
      const start = readWebm(bytes).blocks[0]!.offset - 4; // começo do conteúdo do SimpleBlock
      // anda para trás até o id 0xA3 (o tamanho tem de 1 a 3 bytes aqui)
      for (let len = 1; len <= 3; len++) if (bytes[start - len - 1] === 0xa3) return len;
      throw new Error('id do SimpleBlock não achado');
    };
    // O bloco tem 4 bytes de cabeçalho: dados de 122 → 126 (1 byte), 123 → 127 (2 bytes); 16378 → 16382 (2), 16379 → 16383 (3).
    expect([122, 123, 16378, 16379].map(lengthOfSizeField)).toEqual([1, 2, 2, 3]);
  });

  it('o muxer não muda as amostras e dá os mesmos bytes duas vezes', () => {
    const v = videoOf();
    const before = v.samples.map((s) => Array.from(s.data));
    expect(Array.from(muxWebm(v, 'V_VP9'))).toEqual(Array.from(muxWebm(v, 'V_VP9')));
    expect(v.samples.map((s) => Array.from(s.data))).toEqual(before);
  });

  it('sem cor não escreve Colour; sem amostras ou primeira não chave: erro', () => {
    expect(readWebm(muxWebm(videoOf({ color: null }), 'V_VP9')).color).toBeNull();
    expect(readWebm(muxWebm(videoOf({ color: { ...COLOR, fullRange: true } }), 'V_VP9')).color?.fullRange).toBe(true);
    expect(() => muxWebm(videoOf({ samples: [] }), 'V_VP9')).toThrow();
    expect(() => muxWebm(videoOf({ samples: [{ data: Uint8Array.of(1), key: false }] }), 'V_VP9')).toThrow();
  });
});

describe('sem som', () => {
  it('sem som o arquivo é o mesmo de sempre, byte a byte', () => {
    const bytes = muxWebm(videoOf({ samples: samplesOf(40) }), 'V_VP9');
    expect(bytes.length).toBe(728);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe('fa0faa7b774a2add9cae4caa4dd930b4be17d9addd531b4463fc741ae5afcc12');
  });
});

/** Uma faixa Opus de mentira: OpusHead com pre-skip 312 e cada pacote com o número dele. */
const opusHead = Uint8Array.from([...'OpusHead'].map((c) => c.charCodeAt(0)).concat([1, 2, 312 & 255, 312 >> 8, 0x44, 0xac, 0, 0, 0, 0, 0]));
const soundOf = (seconds: number): EncodedSound => {
  const samples = Math.round(seconds * 48000);
  const packets = Array.from({ length: Math.ceil((312 + samples) / 960) }, (_, i) => Uint8Array.of(200, i & 255, i >> 8));
  return { channels: 2, description: opusHead, hz: 48000, packetSamples: 960, packets, skip: 312, samples };
};

describe('com som', () => {
  it('com som: A_OPUS, CodecDelay, blocos em ordem de tempo e DiscardPadding no último', () => {
    const video = videoOf({ samples: samplesOf(48) });
    const sound = soundOf(2);
    const bytes = muxWebm(video, 'V_VP9', sound);
    const info = readWebm(bytes);
    const audio = info.sound!;
    expect([audio.codecId, audio.hz, audio.channels, audio.codecDelay, audio.seekPreRoll]).toEqual(['A_OPUS', 48000, 2, 6_500_000, 80_000_000]);
    expect([...audio.codecPrivate]).toEqual([...opusHead]);
    expect(audio.discardPadding).toBe(Math.round(((sound.packets.length * 960 - 312 - 96000) * 1e9) / 48000));
    expect(audio.blocks.map((b) => b.time)).toEqual(sound.packets.map((_, i) => i * 20));
    audio.blocks.forEach((b, i) => expect([...bytes.subarray(b.offset, b.offset + b.size)]).toEqual([...sound.packets[i]!]));
    expect(info.blocks.length).toBe(48);
    info.blocks.forEach((b, k) => expect([...bytes.subarray(b.offset, b.offset + b.size)]).toEqual([...video.samples[k]!.data]));
    const order = [...info.blocks.map((b) => ({ time: b.time, at: b.offset, kind: 1 })), ...audio.blocks.map((b) => ({ time: b.time, at: b.offset, kind: 0 }))].sort((a, b) => a.at - b.at);
    expect(order).toEqual([...order].sort((a, b) => a.time - b.time || a.kind - b.kind));
    // Os Cues seguem só a imagem.
    expect(info.cues.map((c) => c.time)).toEqual([0, 625, 1250, 1875]);
  });

  it('quadros muito longos: os pacotes respeitam o cluster e o bloco', () => {
    const info = readWebm(muxWebm(videoOf({ fps: 0.01, samples: samplesOf(2) }), 'V_VP9', soundOf(200)));
    expect(info.sound!.blocks.map((b) => b.time)).toEqual(soundOf(200).packets.map((_, i) => i * 20));
    expect(info.blocks.map((b) => b.time)).toEqual([0, 100000]);
    expect(info.clusters.length).toBeGreaterThanOrEqual(6);
  });
});
