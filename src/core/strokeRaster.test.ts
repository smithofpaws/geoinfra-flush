// O rasterizador das marcas dos estilos aleatórios: cobertura com 4×4 amostras por pixel.
import { describe, expect, it } from 'vitest';
import type { RgbaImage } from './png';
import type { RoughPaint } from './roughStroke';
import { rasterizeRough } from './strokeRaster';

const paint = (over: Partial<RoughPaint>): RoughPaint => ({
  stroke: { color: '#000000', thickness: 4 },
  lines: [],
  discs: [],
  lineWidth: 4,
  cap: 'butt',
  join: 'round',
  linear: [1, 0, 0, 1],
  ...over,
});
const ink = (img: RgbaImage) => {
  let sum = 0;
  for (let i = 3; i < img.data.length; i += 4) sum += img.data[i]! / 255;
  return sum;
};
const maxAlpha = (img: RgbaImage) => Math.max(...Array.from({ length: img.width * img.height }, (_, i) => img.data[i * 4 + 3]!));

describe('strokeRaster', () => {
  it('reta de 100 px com largura 4: tinta 400 ± 1%', () => {
    const img = rasterizeRough(130, 30, [paint({ lines: [{ points: [[10.25, 15.1], [110.25, 15.1]], edges: [0] }] })]);
    expect(ink(img)).toBeGreaterThan(396);
    expect(ink(img)).toBeLessThan(404);
  });

  it('com ponta redonda a reta ganha as duas meias-luas (400 + π·4)', () => {
    const img = rasterizeRough(130, 30, [paint({ cap: 'round', lines: [{ points: [[10, 15], [110, 15]], edges: [0] }] })]);
    expect(ink(img)).toBeGreaterThan((400 + Math.PI * 4) * 0.98);
    expect(ink(img)).toBeLessThan((400 + Math.PI * 4) * 1.02);
  });

  it('disco de raio 3: área π·9 ± 2%', () => {
    const img = rasterizeRough(20, 20, [paint({ discs: [{ center: [10.3, 9.7], r: 3, edge: 0 }] })]);
    expect(ink(img)).toBeGreaterThan(Math.PI * 9 * 0.98);
    expect(ink(img)).toBeLessThan(Math.PI * 9 * 1.02);
  });

  it('disco com a parte linear 2× (elipse): área 4 vezes maior', () => {
    const img = rasterizeRough(40, 40, [paint({ linear: [2, 0, 0, 2], discs: [{ center: [20, 20], r: 3, edge: 0 }] })]);
    expect(ink(img)).toBeGreaterThan(Math.PI * 36 * 0.98);
    expect(ink(img)).toBeLessThan(Math.PI * 36 * 1.02);
  });

  it('lote com alfa 50%: metade da tinta e sem escurecer na sobreposição', () => {
    const base = { lines: [{ points: [[10, 15], [60, 15]] as const, edges: [0] }, { points: [[40, 15], [90, 15]] as const, edges: [0] }] };
    const full = rasterizeRough(100, 30, [paint(base)]);
    const half = rasterizeRough(100, 30, [paint({ ...base, stroke: { color: '#00000080', thickness: 4 } })]);
    // A união vale 80 px de comprimento, a sobreposição não conta duas vezes.
    expect(ink(full)).toBeCloseTo(320, -1);
    expect(ink(half) / ink(full)).toBeCloseTo(128 / 255, 2);
    expect(maxAlpha(half)).toBe(128);
  });

  it('dois lotes se compõem: o segundo vai por cima do primeiro', () => {
    const line = { lines: [{ points: [[10, 15], [60, 15]] as const, edges: [0] }] };
    const img = rasterizeRough(100, 30, [paint({ ...line, stroke: { color: '#00000080', thickness: 4 } }), paint({ ...line, stroke: { color: '#00000080', thickness: 4 } })]);
    // 128 por cima de 128: 255 · (1 − 0,5 · 0,5) = 191,6.
    expect(maxAlpha(img)).toBeGreaterThanOrEqual(191);
    expect(maxAlpha(img)).toBeLessThanOrEqual(192);
  });

  it('o zoom escala marcas e largura', () => {
    const one = rasterizeRough(120, 40, [paint({ lines: [{ points: [[10, 10], [50, 10]], edges: [0] }] })], 1);
    const two = rasterizeRough(240, 80, [paint({ lines: [{ points: [[10, 10], [50, 10]], edges: [0] }] })], 2);
    expect(ink(two) / ink(one)).toBeCloseTo(4, 1);
  });
});
