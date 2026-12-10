// As fontes do filme (swfFont.ts). Fonte falsa: 1000 unidades por em, toda letra um retângulo do avanço por 700 (y para cima).
import { describe, expect, it } from 'vitest';
import { fakeEnvironment, fakeFont } from './fixtures';
import { bitmapGlyphOf, swfFontsOf, swfGlyphOf } from './swfFont';
import type { SwfFontUse } from './swfText';

const font = fakeFont();
const use = (over: Partial<SwfFontUse> = {}): SwfFontUse => ({ key: 'font:Fake|||', face: font.info, name: 'Fake', bold: false, italic: false, bitmapSize: null, codes: [65], editOutlines: false, ...over });
const env = fakeEnvironment(font);

describe('swfFont: contornos', () => {
  it('contorno TrueType em 20480 por em: os pontos × 20,48 na fonte de 1000, y para baixo, fechado com uma reta', () => {
    const g = swfGlyphOf(font, font.glyphOf(65), 65);
    expect(g.code).toBe(65);
    expect(g.contours).toHaveLength(1);
    const c = g.contours[0]!;
    expect(c.map((s) => s.a)).toEqual([[0, 0], [0, -14336], [12288, -14336], [12288, 0]]);
    // O último segmento volta ao ponto inicial.
    expect(c.at(-1)!.b).toEqual([0, 0]);
    expect(c.every((s) => s.line)).toBe(true);
  });

  it('o ponto da fonte com .5 arredonda para a unidade da fonte antes da escala (meio para cima, como o original grava)', () => {
    const odd = { ...font, metrics: { ...font.metrics, unitsPerEm: 2048 }, outlineOf: () => [['M', 0, 0], ['Q', 10.5, 1046.5, 20, 0]] as const };
    const g = swfGlyphOf(odd as never, 1, 66);
    const q = g.contours[0]![0]!;
    expect(q.c).toEqual([110, -10460]);
  });

  it('letra que falta: o .notdef (glifo 0), um por código', () => {
    const [def] = [...swfFontsOf([use({ codes: [90, 91] })], env).values()];
    expect(def!.glyphs.map((g) => g.code)).toEqual([90, 91]);
    expect(def!.glyphs.every((g) => g.contours.length === 0)).toBe(true);
  });

  it('Bitmap text: laços de quadrados de 20480 / tamanho unidades por pixel, avanço em pixel inteiro', () => {
    const g = bitmapGlyphOf(font, font.glyphOf(65), 65, 10);
    expect(g.contours).toHaveLength(1);
    const xs = g.contours[0]!.map((s) => s.a[0]);
    const ys = g.contours[0]!.map((s) => s.a[1]);
    // 6 × 7 pixels de 2048 unidades; a linha de base em y = 0 (acima dela é negativo).
    expect(Math.max(...xs) - Math.min(...xs)).toBe(6 * 2048);
    expect(Math.min(...ys)).toBe(-7 * 2048);
    expect(Math.max(...ys)).toBe(0);
    expect(g.advance).toBe(6 * 2048);
  });
});

describe('swfFont: a união por fonte', () => {
  it('códigos em ordem crescente e sem repetir na união de dois campos', () => {
    const fonts = swfFontsOf([use({ codes: [66, 65] }), use({ codes: [65, 87] })], env);
    expect(fonts.size).toBe(1);
    expect(fonts.get('font:Fake|||')!.glyphs.map((g) => g.code)).toEqual([65, 66, 87]);
  });

  it('Dynamic sem embutidos não acrescenta glifos: a fonte só com ele sai com 0 glifos e sem DefineFontName', () => {
    const def = swfFontsOf([use({ codes: [] })], env).get('font:Fake|||')!;
    expect(def.glyphs).toEqual([]);
    expect(def.zones).toEqual([]);
    expect(def.copyright).toBeNull();
    expect(def.layout).toBeNull();
  });

  it('fonte de dispositivo sem glifos, sem zonas e sem DefineFontName, mesmo com códigos pedidos', () => {
    const def = swfFontsOf([use({ key: 'font:_sans|||d', name: '_sans', face: null, codes: [65] })], env).get('font:_sans|||d')!;
    expect(def.name).toBe('_sans');
    expect(def.glyphs).toEqual([]);
    expect(def.copyright).toBeNull();
  });

  it('layout só quando um DefineEditText desenha por contornos', () => {
    expect(swfFontsOf([use()], env).get('font:Fake|||')!.layout).toBeNull();
    const withLayout = swfFontsOf([use(), use({ editOutlines: true })], env).get('font:Fake|||')!;
    expect(withLayout.layout).not.toBeNull();
    // ascent e descent da hhea na grade de 20: 800 × 20,48 = 16384; 200 × 20,48 = 4096.
    expect(withLayout.layout).toMatchObject({ ascent: 16380, descent: 4100 });
    // O avanço também vai (600 × 20,48 = 12288, na grade de 20).
    expect(withLayout.glyphs[0]!.advance).toBe(12280);
  });

  it('kerning: os pares da tabela kern, por código, ordenados pelo lado direito e arredondados na grade de 20', () => {
    const kerned = { ...font, kerningPairs: () => [[65, 66, -50], [66, 65, -30]] as const };
    const e = { ...env, files: new Map([['fake.ttf#0', kerned]]) };
    const def = swfFontsOf([use({ codes: [65, 66], editOutlines: true })], e).get('font:Fake|||')!;
    expect(def.layout!.kerning).toEqual([[66, 65, -620], [65, 66, -1020]]);
  });

  it('Bitmap text: fonte <família>_<tamanho>pt_st com smallText e laços de quadrados', () => {
    const def = swfFontsOf([use({ key: 'font:Fake_10pt_st|||10|', name: 'Fake_10pt_st', bitmapSize: 10 })], env).get('font:Fake_10pt_st|||10|')!;
    expect(def.name).toBe('Fake_10pt_st');
    expect(def.smallText).toBe(true);
    expect(def.glyphs[0]!.contours[0]!.length).toBe(4);
  });
});
