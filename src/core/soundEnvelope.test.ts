import { describe, expect, it } from 'vitest';
import type { SoundEnvelopePoint, SoundItem } from './document';
import { effectOfPoints, effectPoints, envelopeGains, soundEnvelopeEnd, soundSection, soundShapeOf } from './soundEnvelope';

const F = 32768;
const p = (at: number, left = F, right = F): SoundEnvelopePoint => ({ at, left, right });
const sound = (rate: 0 | 1 | 2 | 3, sampleCount: number): SoundItem => ({ kind: 'sound', id: 'a', name: 'a', rate, bits: 16, stereo: false, sampleCount, samples: new Uint8Array(0) });
/** 1 s a 22 kHz: 44100 posições. */
const ONE = sound(2, 22050);
const gains = (points: readonly SoundEnvelopePoint[], start: number, step: number, count: number) => envelopeGains(points, start, step, count).map((c) => Array.from(c));

describe('os pontos de cada Effect', () => {
  it('Fade in acaba no primeiro quarto e Fade out começa no último, para baixo', () => {
    expect(effectPoints('fadeIn', 24690, [])).toEqual([p(0, 0, 0), p(6172)]);
    expect(effectPoints('fadeOut', 24690, [])).toEqual([p(18517), p(24690, 0, 0)]);
  });

  it('Custom mantém os pontos e sem eles nasce a 100%', () => {
    const current = [p(10, 5, 6)];
    expect(effectPoints('custom', 100, current)).toBe(current);
    expect(effectPoints('custom', 100, [])).toEqual([p(0)]);
  });

  it('o Effect sai dos pontos só quando são exatamente os dele', () => {
    expect(effectOfPoints([p(0)], 100)).toBe('none');
    expect(effectOfPoints([p(0, F, 0)], 100)).toBe('left');
    expect(effectOfPoints([p(0, 0, 0), p(25)], 100)).toBe('fadeIn');
    expect(effectOfPoints([p(0, 0, 0), p(26)], 100)).toBe('custom');
    expect(effectOfPoints([p(0), p(50)], 100)).toBe('custom');
  });
});

describe('o trecho e o volume de um som', () => {
  it('o som inteiro a 100% não tem forma', () => {
    expect(soundShapeOf(ONE, { in: 0, out: 0x3fffffff, envelope: [p(0)] })).toBeNull();
    expect(soundShapeOf(ONE, { in: 0, out: 44100, envelope: [] })).toBeNull();
  });

  it('o Out fica preso ao fim do som e os pontos fora de ordem são ordenados sem trocar os empatados', () => {
    expect(soundShapeOf(ONE, { in: 10, out: 0x3fffffff, envelope: [p(50, 1, 1), p(20, 2, 2), p(50, 3, 3)] })).toEqual({
      in: 10,
      out: 44100,
      points: [p(20, 2, 2), p(50, 1, 1), p(50, 3, 3)],
    });
  });

  it('o trecho conta em amostras do arquivo', () => {
    expect(soundEnvelopeEnd(sound(0, 100))).toBe(800);
    expect(soundSection(sound(0, 100), { in: 80, out: 10000, points: [] })).toEqual({ from: 10, to: 100 });
    expect(soundSection(ONE, null)).toEqual({ from: 0, to: 22050 });
    const empty = soundSection(sound(2, 10), { in: 44100, out: 20, points: [] });
    expect(empty.to).toBeLessThanOrEqual(empty.from);
  });

  it('o ganho é uma reta entre pontos e um degrau em posições iguais', () => {
    expect(gains([p(10, 0, F), p(20, F, F)], 0, 5, 6)).toEqual([
      [0, 0, 0, 0.5, 1, 1],
      [1, 1, 1, 1, 1, 1],
    ]);
    expect(gains([p(0, F, 0), p(10, F, 0), p(10, 0, F)], 9, 1, 3)[0]).toEqual([1, 0, 0]);
  });

  it('sem pontos o ganho é 1 e um nível acima de 100% amplifica', () => {
    expect(gains([], 5, 1, 2)).toEqual([[1, 1], [1, 1]]);
    expect(gains([p(0, 65535, F / 2)], 0, 1, 1)).toEqual([[Math.fround(65535 / F)], [0.5]]);
  });

  it('pontos além do fim não mudam o que se ouve', () => {
    const inside = gains([p(0), p(44100)], 0, 441, 101);
    expect(gains([p(0), p(44100), p(400000, 0, 0)], 0, 441, 101)).toEqual(inside);
  });
});
