import { describe, expect, it } from 'vitest';
import { mp3FrameBytes, mp3FrameCount, mp3FrameSamples, mp3OutputOf, mp3SeekOf, mp3StreamSlot } from './plan';

const cd = { rate: 3, stereo: true } as const;

describe('os parâmetros do MP3', () => {
  it('o Bit rate é um teto por taxa e canais', () => {
    expect(mp3OutputOf(cd, 8, false)).toEqual({ rate: 1, channels: 1, kbps: [8] });
    expect(mp3OutputOf(cd, 20, false)).toEqual({ rate: 1, channels: 2, kbps: [24, 16] });
    expect(mp3OutputOf(cd, 160, true)).toEqual({ rate: 3, channels: 1, kbps: [128] });
    expect(mp3OutputOf({ rate: 2, stereo: false }, 160, false)).toEqual({ rate: 2, channels: 1, kbps: [40] });
    expect(mp3OutputOf({ rate: 0, stereo: false }, 16, true)).toBeNull();
  });

  it('a 32 kbps o estéreo só fica num som de 11 kHz', () => {
    expect(mp3OutputOf(cd, 32, false)?.channels).toBe(1);
    expect(mp3OutputOf({ rate: 1, stereo: true }, 32, false)).toEqual({ rate: 1, channels: 2, kbps: [24] });
  });

  it('o número de quadros só depende do tamanho', () => {
    const high = mp3OutputOf(cd, 128, false)!;
    expect(mp3FrameCount(high, 'fast', false, 1)).toBe(3);
    expect(mp3FrameCount(high, 'fast', false, 220500)).toBe(194);
    const pair = mp3OutputOf(cd, 20, false)!;
    expect(mp3FrameCount(pair, 'fast', true, 0.25)).toBe(6);
    expect(mp3FrameBytes(pair, 0)).toBe(156);
    expect(mp3FrameBytes(pair, 1)).toBe(104);
    expect(mp3SeekOf(high, 'fast', false)).toBe(1633);
    expect(mp3SeekOf(mp3OutputOf(cd, 16, true)!, 'fast', true)).toBe(1661);
  });

  it('os blocos do Stream somam todos os quadros', () => {
    for (const rate of [1, 2, 3] as const) {
      for (const fps of [0.01, 1, 10, 12, 24, 29.97, 60, 120]) {
        const F = mp3FrameSamples(rate);
        let next = 0;
        let groups = 0;
        for (let i = 0; i < 400; i++) {
          const slot = mp3StreamSlot(rate, 1633, fps, i);
          expect(slot.samples).toBe(slot.frames * F);
          if (!slot.samples && !slot.frames) continue;
          expect(slot.first, `${rate} ${fps} ${i}`).toBe(next);
          next += slot.frames;
          groups++;
        }
        expect(groups).toBeGreaterThan(0);
      }
    }
  });
});
