// , 3ª corrida: quando o readability e o Custom perdem a cor de subpixel (r-xform, r-xform2, r-vertical).
import { describe, expect, it } from 'vitest';
import type { Matrix } from '../affine';
import { drawModeOf, drawsInFirstFamily, hasSubpixelColor, isSingleFormat, screenDrawMode, SUBPIXEL_SKEW_LIMIT, type TextRenderingMode } from './field';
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

describe('família do parágrafo e formato único', () => {
  const of = (over: Parameters<typeof sampleField>[0]) => sampleField(over);
  it('o Static com link e o Dynamic com Render as HTML desenham na família do 1º trecho; o Dynamic sem HTML tem formato único', () => {
    const link = sampleRun({ url: 'http://a.b' });
    expect(drawsInFirstFamily(of({ textType: 'static', runs: [link] }))).toBe(true);
    expect(drawsInFirstFamily(of({ textType: 'static', runs: [sampleRun()] }))).toBe(false);
    expect(drawsInFirstFamily(of({ textType: 'dynamic', renderAsHTML: true }))).toBe(true);
    expect(drawsInFirstFamily(of({ textType: 'dynamic', renderAsHTML: false }))).toBe(false);
    expect(drawsInFirstFamily(of({ textType: 'input', renderAsHTML: true }))).toBe(false);
    expect(isSingleFormat(of({ textType: 'dynamic', renderAsHTML: false }))).toBe(true);
    expect(isSingleFormat(of({ textType: 'dynamic', renderAsHTML: true }))).toBe(false);
    expect(isSingleFormat(of({ textType: 'static' }))).toBe(false);
    expect(isSingleFormat(of({ textType: 'input' }))).toBe(false);
  });
});

describe('drawModeOf', () => {
  const sym = (fontKind: number) => sampleRun({ face: 'Symbol', postScript: 'SymbolMT', fontKind });
  const of = (over: Parameters<typeof sampleField>[0], run = sampleRun()) => drawModeOf(sampleField({ runs: [run], ...over }), run);

  it('o tipo de fonte do trecho não decide: família comum com tipo 1 desenha com o anti-alias do campo; _sans, _serif e _typewriter são de dispositivo com qualquer tipo', () => {
    for (const fontKind of [0x40000000, 1]) {
      expect(of({ renderingMode: 'advanced' }, sym(fontKind))).toBe('readability');
      expect(of({ renderingMode: 'standard' }, sym(fontKind))).toBe('animation');
      expect(of({ renderingMode: 'bitmap' }, sym(fontKind))).toBe('bitmap');
      expect(of({ renderingMode: 'customThicknessSharpness' }, sym(fontKind))).toBe('custom');
      expect(of({ renderingMode: 'device' }, sym(fontKind))).toBe('device');
      for (const name of ['_sans', '_serif', '_typewriter', '_ゴシック', '_等幅']) {
        expect(of({ renderingMode: 'advanced' }, sampleRun({ face: name, postScript: name, fontKind }))).toBe('device');
        expect(of({ renderingMode: 'bitmap' }, sampleRun({ face: name, postScript: name, fontKind }))).toBe('device');
      }
    }
    // Os dois valores dão o mesmo desenho em todo trecho que só difere neles.
    expect(drawModeOf(sampleField({ runs: [sym(1)] }), sym(1))).toBe(drawModeOf(sampleField({ runs: [sym(0x40000000)] }), sym(0x40000000)));
  });

  it('Dynamic e Input com caracteres embutidos e trecho de tipo 1 desenham com contorno; sem embutidos e com Use device fonts, dispositivo', () => {
    for (const textType of ['dynamic', 'input'] as const) {
      const embedded = { textType, embedRanges: [1, 2] };
      expect(of({ ...embedded }, sym(1))).toBe('readability');
      expect(of({ ...embedded, embedRanges: [], embeddedCharacters: 'abc' }, sym(1))).toBe('readability');
      expect(of({ ...embedded, renderingMode: 'bitmap' }, sym(1))).toBe('bitmap');
      expect(of({ ...embedded, renderingMode: 'device' }, sym(1))).toBe('device');
      expect(of({ textType }, sym(1))).toBe('device');
      expect(of({ textType }, sym(0x40000000))).toBe('device');
      // _sans no Dynamic com embutidos continua de dispositivo, com qualquer tipo.
      for (const fontKind of [0x40000000, 1]) expect(of({ ...embedded }, sampleRun({ face: '_sans', postScript: '_sans', fontKind }))).toBe('device');
    }
  });

  it('o Static com só um trecho de dispositivo desenha esse trecho como dispositivo e os outros pelo anti-alias do campo', () => {
    const f = sampleField({ runs: [sampleRun({ characters: 'Area = ' }), sym(1), sampleRun({ face: '_sans', postScript: '_sans', fontKind: 0x40000000 })] });
    expect(f.runs.map((r) => drawModeOf(f, r))).toEqual(['readability', 'readability', 'device']);
  });
});
