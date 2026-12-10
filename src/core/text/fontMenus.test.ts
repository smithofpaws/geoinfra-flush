import { describe, expect, it } from 'vitest';
import type { FontItem } from '../document';
import { entryOfRun, entryStyles, FONT_PREVIEW_SIZES, FONT_PREVIEW_SIZE_LABELS, fontFamilyEntries, fontScriptOf } from './fontMenus';
import type { FontFaceInfo } from './sfnt';

const face = (family: string, style: string, postScript: string, over: Partial<FontFaceInfo> = {}): FontFaceInfo => ({
  file: `${postScript}.ttf`, index: 0, family, style, postScript, fullName: `${family} ${style}`, bold: /Bold/.test(style), italic: /Italic/.test(style), outlines: 'truetype', ...over,
});
const bit = (...n: number[]): number => n.reduce((a, b) => (a | (1 << b)) >>> 0, 0);
const JP = bit(17, 0);
const LATIN = bit(0);

const catalog: FontFaceInfo[] = [
  face('Tahoma', 'Regular', 'Tahoma', { codePages: bit(0, 1, 2, 16) }),
  face('Tahoma', 'Bold', 'Tahoma-Bold', { codePages: bit(0, 1, 2, 16) }),
  face('Arial', 'Regular', 'ArialMT', { codePages: LATIN }),
  face('Arial', 'Bold', 'Arial-BoldMT', { codePages: LATIN }),
  face('Segoe UI', 'Regular', 'SegoeUI', { codePages: LATIN, typographicFamily: 'Segoe UI', typographicStyle: 'Regular' }),
  face('Segoe UI Light', 'Regular', 'SegoeUI-Light', { codePages: LATIN, typographicFamily: 'Segoe UI', typographicStyle: 'Light' }),
  face('Leelawadee UI', 'Regular', 'LeelawadeeUI', { codePages: bit(16) }),
  face('Yu Gothic UI', 'Regular', 'YuGothicUI-Regular', { codePages: JP, typographicFamily: 'Yu Gothic UI', typographicStyle: 'Regular' }),
  face('Yu Gothic UI Light', 'Regular', 'YuGothicUI-Light', { codePages: JP, typographicFamily: 'Yu Gothic UI', typographicStyle: 'Light' }),
  face('MS Gothic', 'Regular', 'MS-Gothic', { codePages: JP, localFamily: 'ＭＳ ゴシック' }),
  face('SimSun', 'Regular', 'SimSun', { codePages: bit(18), localFamily: '宋体' }),
  face('MingLiU', 'Regular', 'MingLiU', { codePages: bit(20) }),
  face('Malgun Gothic', 'Regular', 'MalgunGothic', { codePages: bit(19) }),
];

describe('fontMenus: grupos de escrita pelo OS/2 ulCodePageRange1', () => {
  it('japonesa, tradicional, simplificada, coreana', () => {
    expect(fontScriptOf({ codePages: bit(17) })).toBe('japanese');
    expect(fontScriptOf({ codePages: bit(20) })).toBe('chineseTraditional');
    expect(fontScriptOf({ codePages: bit(18) })).toBe('chineseSimplified');
    expect(fontScriptOf({ codePages: bit(19) })).toBe('korean');
    expect(fontScriptOf({ codePages: bit(21) })).toBe('korean');
  });

  it('grupos pelo OS/2 (Tahoma latina, Leelawadee UI tailandesa)', () => {
    expect(fontScriptOf({ codePages: bit(0, 1, 2, 16) })).toBe('latin');
    expect(fontScriptOf({ codePages: bit(16) })).toBe('thai');
    expect(fontScriptOf({})).toBe('latin');
  });
});

describe('fontMenus: a lista de fontes', () => {
  it('grupo do símbolo entre as japonesas de dispositivo e as instaladas', () => {
    const symbols: FontItem[] = [{ kind: 'font', id: 'media-1', name: 'Fonte A', family: 'Arial', font: 'Arial-BoldMT', style: 'Bold', fauxBold: false, fauxItalic: false, bitmapText: false, size: 12 }];
    const list = fontFamilyEntries(catalog, { english: false, symbols });
    expect(list.slice(0, 7).map((e) => [e.group, e.label])).toEqual([
      ['device', '_sans'], ['device', '_serif'], ['device', '_typewriter'], ['japaneseDevice', '_ゴシック'], ['japaneseDevice', '_等幅'], ['symbol', 'Fonte A*'], ['installed', 'Arial'],
    ]);
    expect(list.find((e) => e.group === 'symbol')).toMatchObject({ key: 'Fonte A*', kind: 'symbol' });
  });

  it('inglês: ID 16 junta os pesos e as de dispositivo viram _gothic e _gothicMono', () => {
    const list = fontFamilyEntries(catalog, { english: true });
    expect(list.filter((e) => e.group === 'japaneseDevice').map((e) => e.label)).toEqual(['_gothic', '_gothicMono']);
    const labels = list.filter((e) => e.group === 'installed').map((e) => e.label);
    expect(labels).toContain('Segoe UI');
    expect(labels).not.toContain('Segoe UI Light');
    expect(labels).toContain('Yu Gothic UI');
    expect(labels).not.toContain('Yu Gothic UI Light');
    expect(labels).toContain('MS Gothic');
    expect(labels).toContain('SimSun');
  });

  it('local: nome local; CJK sem nome local separa os pesos; latina junta', () => {
    const list = fontFamilyEntries(catalog, { english: false }).filter((e) => e.group === 'installed');
    const labels = list.map((e) => e.label);
    expect(labels).toContain('ＭＳ ゴシック');
    expect(labels).toContain('宋体');
    expect(labels).toContain('Yu Gothic UI');
    expect(labels).toContain('Yu Gothic UI Light');
    expect(labels).toContain('Segoe UI');
    expect(labels).not.toContain('Segoe UI Light');
    // O que vai no trecho continua sendo a família inglesa.
    expect(list.find((e) => e.label === 'ＭＳ ゴシック')!.key).toBe('MS Gothic');
  });

  it('ordem dos grupos: latina, japonesa, tradicional, simplificada, coreana, tailandesa; alfabética dentro', () => {
    const scripts = fontFamilyEntries(catalog, { english: true }).filter((e) => e.group === 'installed').map((e) => e.script);
    const firstOf = (s: string): number => scripts.indexOf(s as never);
    expect(firstOf('latin')).toBeLessThan(firstOf('japanese'));
    expect(firstOf('japanese')).toBeLessThan(firstOf('chineseTraditional'));
    expect(firstOf('chineseTraditional')).toBeLessThan(firstOf('chineseSimplified'));
    expect(firstOf('chineseSimplified')).toBeLessThan(firstOf('korean'));
    expect(firstOf('korean')).toBeLessThan(firstOf('thai'));
    const latin = fontFamilyEntries(catalog, { english: true }).filter((e) => e.group === 'installed' && e.script === 'latin').map((e) => e.label);
    expect(latin).toEqual(['Arial', 'Segoe UI', 'Tahoma']);
  });

  it('amostra por escrita', () => {
    const list = fontFamilyEntries(catalog, { english: true });
    const sample = (label: string): string => list.find((e) => e.label === label)!.sample;
    expect(sample('Arial')).toBe('Sample');
    expect(sample('MS Gothic')).toBe('文字もじモジ');
    expect(sample('MingLiU')).toBe('字體樣式');
    expect(sample('SimSun')).toBe('字体样式');
    expect(sample('_gothic')).toBe('文字もじモジ');
  });

  it('tamanhos da prévia', () => {
    expect(Object.values(FONT_PREVIEW_SIZE_LABELS)).toEqual(['Small', 'Medium', 'Large', 'Extra Large', 'Huge']);
    const rows = Object.values(FONT_PREVIEW_SIZES).map((s) => s.rowPx);
    expect([...rows].sort((a, b) => a - b)).toEqual(rows);
    expect(FONT_PREVIEW_SIZES.small.samplePx).toBeLessThan(FONT_PREVIEW_SIZES.huge.samplePx);
  });
});

describe('fontMenus: item do trecho e estilos', () => {
  const list = fontFamilyEntries(catalog, { english: false, symbols: [{ kind: 'font', id: 'm', name: 'Fonte A', family: 'Arial', font: 'ArialMT', style: 'Regular', fauxBold: false, fauxItalic: false, bitmapText: false, size: 8 }] });

  it('entryOfRun: pelo PostScript, pela referência e pelo nome de dispositivo', () => {
    expect(entryOfRun(list, { face: 'Arial', postScript: 'Arial-BoldMT' })?.key).toBe('Arial');
    expect(entryOfRun(list, { face: 'Arial', postScript: 'Fonte A*' })?.key).toBe('Fonte A*');
    expect(entryOfRun(list, { face: '_sans', postScript: '_sans' })?.key).toBe('_sans');
    expect(entryOfRun(list, { face: 'Segoe UI', postScript: 'SegoeUI-Light' })?.key).toBe('Segoe UI');
    expect(entryOfRun(list, { face: 'Nada', postScript: 'Nada' })).toBeNull();
  });

  it('entryStyles: padrão primeiro, depois alfabético (ID 17); dispositivo os quatro; símbolo nenhum', () => {
    expect(entryStyles(list.find((e) => e.key === 'Tahoma')!)).toEqual(['Regular', 'Bold']);
    expect(entryStyles(list.find((e) => e.key === 'Segoe UI')!)).toEqual(['Regular', 'Light']);
    expect(entryStyles(list.find((e) => e.key === '_sans')!)).toEqual(['Regular', 'Italic', 'Bold', 'Bold Italic']);
    expect(entryStyles(list.find((e) => e.group === 'symbol')!)).toEqual([]);
  });
});

describe('fontFamilyEntries guarda as instaladas por catálogo', () => {
  it('o mesmo catálogo devolve as mesmas entradas instaladas, e os símbolos novos não as refazem', () => {
    const catalog = [face('Arial', 'Regular', 'Arial'), face('Verdana', 'Regular', 'Verdana')];
    const a = fontFamilyEntries(catalog, { english: false });
    const b = fontFamilyEntries(catalog, { english: false });
    expect(a.filter((e) => e.group === 'installed')[0]).toBe(b.filter((e) => e.group === 'installed')[0]);
    const en = fontFamilyEntries(catalog, { english: true });
    expect(en.filter((e) => e.group === 'installed').map((e) => e.label)).toEqual(['Arial', 'Verdana']);
  });
});

describe('fontFamilyEntries: nomes repetidos', () => {
  it('grupo symbol: Fonte 1* uma vez, mesmo com dois itens com o mesmo nome', () => {
    const item = (id: string, font: string): FontItem => ({ kind: 'font', id, name: 'Fonte 1', family: 'Arial', font, style: 'Regular', fauxBold: false, fauxItalic: false, bitmapText: false, size: 12 });
    const list = fontFamilyEntries([], { english: false, symbols: [item('media-1', 'ArialMT'), item('media-2', 'Arial-BoldMT'), { ...item('media-3', 'x'), name: 'fonte 1' }] });
    expect(list.filter((e) => e.group === 'symbol').map((e) => e.key)).toEqual(['Fonte 1*']);
  });
});
