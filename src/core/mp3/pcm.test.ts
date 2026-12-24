import { describe, expect, it } from 'vitest';
import type { SoundItem } from '../document';
import { mp3PcmOf } from './pcm';

const item = (values: (i: number) => number[], count: number, stereo: boolean, rate: 1 | 2 | 3 = 3): SoundItem => {
  const channels = stereo ? 2 : 1;
  const samples = new Uint8Array(count * channels * 2);
  const view = new DataView(samples.buffer);
  for (let i = 0; i < count; i++) values(i).forEach((v, c) => view.setInt16((i * channels + c) * 2, Math.round(v * 32767), true));
  return { kind: 'sound', id: 'media-1', name: 's.wav', rate, bits: 16, stereo, sampleCount: count, samples };
};
const pull = (source: ReturnType<typeof mp3PcmOf>, length: number, channels: number): Float64Array[] => {
  const out = Array.from({ length: channels }, () => new Float64Array(length));
  // Em pedaços, como o codificador pede.
  for (let at = 0; at < length; at += 576) source(out.map((c) => c.subarray(at, Math.min(length, at + 576))), Math.min(576, length - at));
  return out;
};
const level = (x: Float64Array, from: number, to: number): number => Math.sqrt(x.slice(from, to).reduce((s, v) => s + v * v, 0) / (to - from));

describe('o PCM do MP3', () => {
  it('a troca de taxa tira o que passa do corte e mantém o resto', () => {
    const tone = (hz: number) => item((i) => [0.5 * Math.sin((2 * Math.PI * hz * i) / 44100)], 8000, false);
    const [low] = pull(mp3PcmOf(tone(1000), 0, 8000, 1, 1), 2000, 1);
    const [high] = pull(mp3PcmOf(tone(9000), 0, 8000, 1, 1), 2000, 1);
    expect(level(low!, 100, 1900)).toBeGreaterThan(0.34);
    expect(level(high!, 100, 1900)).toBeLessThan(0.01);
    // Fase zero: a amostra 4n do som é a n da saída.
    for (const n of [100, 500, 1001]) expect(low![n]).toBeCloseTo(0.5 * Math.sin((2 * Math.PI * 1000 * n * 4) / 44100), 2);
  });

  it('na mesma taxa não filtra, mistura para mono pela média e cala fora do trecho', () => {
    const two = item(() => [0.5, -0.25], 100, true);
    const [mixed] = pull(mp3PcmOf(two, 10, 20, 3, 1), 40, 1);
    expect(mixed![0]).toBeCloseTo(0.125, 4);
    expect(mixed![9]).toBeCloseTo(0.125, 4);
    expect(mixed![10]).toBe(0);
    const [left, right] = pull(mp3PcmOf(two, 0, 100, 3, 2), 120, 2);
    expect([left![99], right![99]]).toEqual([expect.closeTo(0.5, 4), expect.closeTo(-0.25, 4)]);
    expect(left![100]).toBe(0);
  });
});
