// , 3ª corrida: quando o readability e o Custom perdem a cor de subpixel (r-xform, r-xform2, r-vertical).
import { describe, expect, it } from 'vitest';
import type { Matrix } from '../affine';
import { hasSubpixelColor, screenDrawMode, SUBPIXEL_SKEW_LIMIT, type TextRenderingMode } from './field';
import { sampleField, sampleRun } from './fixtures';

const m = (over: Partial<Matrix> = {}): Matrix => ({ a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0, ...over });
const field = (mode: TextRenderingMode, fontKind = 0x40000000) =>
  sampleField({ renderingMode: mode, runs: [sampleRun({ fontKind })] });

describe('hasSubpixelColor', () => {
  it('escala e c até 1/3 com cor; rotação de 0,2°, b ≠ 0, espelho em x ou em y e c além de 1/3 sem cor', () => {
    expect(hasSubpixelColor(m())).toBe(true);
    expect(hasSubpixelColor(m({ a: 2, d: 2 }))).toBe(true);
    expect(hasSubpixelColor(m({ a: 0.25, d: 3 }))).toBe(true);
    expect(hasSubpixelColor(m({ c: 0.306 }))).toBe(true);
    expect(hasSubpixelColor(m({ c: -SUBPIXEL_SKEW_LIMIT }))).toBe(true);
    expect(hasSubpixelColor(m({ c: 0.344 }))).toBe(false);
    const rad = (0.2 * Math.PI) / 180;
    expect(hasSubpixelColor(m({ a: Math.cos(rad), b: Math.sin(rad), c: -Math.sin(rad), d: Math.cos(rad) }))).toBe(false);
    expect(hasSubpixelColor(m({ b: 0.01 }))).toBe(false);
    expect(hasSubpixelColor(m({ a: -1 }))).toBe(false);
    expect(hasSubpixelColor(m({ d: -1 }))).toBe(false);
  });
});

describe('screenDrawMode', () => {
  it('readability e Custom ficam cinza com a matriz de tela girada; device e bitmap não mudam; c × zoom passa do limite a 200%', () => {
    const rot = m({ a: 0, b: 1, c: -1, d: 0 });
    for (const mode of ['advanced', 'customThicknessSharpness'] as const) {
      const f = field(mode);
      const run = f.runs[0]!;
      expect(screenDrawMode(f, run, m()).gray).toBe(false);
      expect(screenDrawMode(f, run, rot).gray).toBe(true);
      // o mesmo campo: c = 0,2 na tela a 100% (cor) e c × 2 = 0,4 a 200% (cinza)
      expect(screenDrawMode(f, run, m({ c: 0.2 })).gray).toBe(false);
      expect(screenDrawMode(f, run, m({ a: 2, d: 2, c: 0.4 })).gray).toBe(true);
    }
    expect(screenDrawMode(field('advanced'), field('advanced').runs[0]!, rot)).toEqual({ mode: 'readability', gray: true });
    expect(screenDrawMode(field('customThicknessSharpness'), field('customThicknessSharpness').runs[0]!, rot).mode).toBe('custom');
    expect(screenDrawMode(field('device'), field('device').runs[0]!, rot)).toEqual({ mode: 'device', gray: false });
    expect(screenDrawMode(field('bitmap'), field('bitmap').runs[0]!, rot)).toEqual({ mode: 'bitmap', gray: false });
    expect(screenDrawMode(field('standard'), field('standard').runs[0]!, rot)).toEqual({ mode: 'animation', gray: false });
  });
});
