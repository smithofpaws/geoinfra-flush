import { describe, expect, it } from 'vitest';
import { cffOutlines } from './cff';
import { parseFontFile, readFontFaces, singleFaceFont } from './sfnt';
import { buildTrueType, cffTable } from './fontBuilder';

describe('sfnt: TrueType montado', () => {
  const font = buildTrueType();
  const parsed = parseFontFile(font, 0, 'montada.ttf')!;

  it('lê nomes, estilo e métricas', () => {
    expect(parsed.info).toMatchObject({ family: 'Montada', style: 'Bold Italic', postScript: 'Montada-BoldItalic', fullName: 'Montada Bold Italic', bold: true, italic: true, outlines: 'truetype' });
    expect(parsed.metrics).toMatchObject({ unitsPerEm: 1000, ascender: 800, descender: -200, lineGap: 0, underlinePosition: -100, underlineThickness: 50 });
  });

  it('cmap formato 4 e formato 12, hmtx', () => {
    expect(parsed.glyphOf(65)).toBe(1);
    expect(parsed.glyphOf(66)).toBe(2);
    expect(parsed.glyphOf(90)).toBe(0);
    expect(parsed.advanceOf(1)).toBe(600);
    expect(parsed.advanceOf(2)).toBe(500);
    const wide = parseFontFile(buildTrueType({ cmap12: true }), 0, 'w.ttf')!;
    expect(wide.glyphOf(65)).toBe(1);
    expect(wide.glyphOf(0x1f600)).toBe(2);
    expect(wide.glyphOf(0x1f601)).toBe(0);
  });

  it('glyf simples (curvas implícitas) e composto (deslocado)', () => {
    expect(parsed.outlineOf(1)).toEqual([['M', 0, 0], ['L', 0, 700], ['L', 500, 700], ['L', 500, 0], ['L', 0, 0]]);
    // contorno só com pontos fora da curva: o início é o meio entre o 1º e o último
    expect(parsed.outlineOf(2).map((c) => c[0])).toEqual(['M', 'Q', 'Q', 'Q', 'Q']);
    expect(parsed.outlineOf(3)).toEqual([['M', 100, 50], ['L', 100, 750], ['L', 600, 750], ['L', 600, 50], ['L', 100, 50]]);
  });

  it('copyright (name ID 0) e a tabela kern inteira', () => {
    expect(parsed.copyright).toBe('');
    const withCopyright = parseFontFile(buildTrueType({ copyright: '© Teste' }), 0, 'c.ttf')!;
    expect(withCopyright.copyright).toBe('© Teste');
    expect(parsed.kerningPairs()).toEqual([[1, 2, -50]]);
  });

  it('kern formato 0 e VDMX 1:1', () => {
    expect(parsed.kerningOf(1, 2)).toBe(-50);
    expect(parsed.kerningOf(2, 1)).toBe(0);
    expect(parsed.vdmxAt(240)).toEqual({ yMax: 215, yMin: -52 });
    expect(parsed.vdmxAt(320)).toBeNull();
  });

  it('.ttc: a face do índice', () => {
    const ttc = buildTrueType({ collection: 2 });
    const faces = readFontFaces((o, l) => ttc.subarray(o, o + l), ttc.length, 'c.ttc');
    expect(faces.map((f) => [f.index, f.family])).toEqual([[0, 'Montada'], [1, 'Montada']]);
    expect(parseFontFile(ttc, 1, 'c.ttc')?.info.index).toBe(1);
    expect(parseFontFile(ttc, 2, 'c.ttc')).toBeNull();
  });

  it('arquivo que não é fonte: []/null', () => {
    const junk = new Uint8Array(200).fill(7);
    expect(readFontFaces((o, l) => junk.subarray(o, o + l), junk.length, 'x.fon')).toEqual([]);
    expect(parseFontFile(junk, 0, 'x.fon')).toBeNull();
    expect(parseFontFile(new Uint8Array(4), 0, 'x')).toBeNull();
    expect(parseFontFile(font.subarray(0, 300), 0, 'cortada.ttf')).toBeNull();
  });
});

describe('cff: charstring Type 2', () => {
  it('rmoveto, rlineto e uma subrotina local (com a largura na frente)', () => {
    const table = cffTable();
    const cff = cffOutlines(table)!;
    expect(cff.glyphCount).toBe(2);
    expect(cff.outlineOf(0)).toEqual([]);
    expect(cff.outlineOf(1)).toEqual([['M', 100, 0], ['L', 100, 700], ['L', 600, 700], ['C', 600, 800, 650, 850, 650, 900], ['L', 650, 1000]]);
    expect(cffOutlines(new Uint8Array(10))).toBeNull();
  });
});

describe('sfnt: nomes 16 e 17, nomes locais, code pages e singleFaceFont', () => {
  const read = (b: Uint8Array) => readFontFaces((o, l) => b.subarray(o, o + l), b.length, 'f.ttf')[0]!;

  it('lê ID 16, 17, nomes locais e code pages', () => {
    const f = read(buildTrueType({ family: 'Segoe UI Light', style: 'Regular', postScript: 'SegoeUI-Light', typographic: ['Segoe UI', 'Light'], local: { family: 'セゴ', typographic: 'セゴ UI' }, codePages: 0x20000 | 1 }));
    expect(f).toMatchObject({ family: 'Segoe UI Light', typographicFamily: 'Segoe UI', typographicStyle: 'Light', localFamily: 'セゴ', localTypographicFamily: 'セゴ UI', codePages: 0x20001 });
  });

  it('sem os nomes e sem OS/2 versão 1: os campos ficam ausentes', () => {
    const f = read(buildTrueType());
    expect('typographicFamily' in f).toBe(false);
    expect('localFamily' in f).toBe(false);
    expect('codePages' in f).toBe(false);
  });

  it('singleFaceFont: arquivo simples volta o mesmo; coleção vira um arquivo só com a face', () => {
    const one = buildTrueType();
    expect(singleFaceFont(one, 0)).toBe(one);
    expect(singleFaceFont(one, 1)).toBeNull();
    const ttc = buildTrueType({ collection: 3 });
    const before = ttc.slice();
    const face = singleFaceFont(ttc, 2)!;
    expect(ttc).toEqual(before);
    const parsed = parseFontFile(face, 0, 'solo.ttf')!;
    expect(parsed.info.family).toBe('Montada');
    expect(parsed.glyphOf(65)).toBe(1);
    expect(parsed.advanceOf(1)).toBe(600);
    expect(parsed.kerningOf(1, 2)).toBe(-50);
    expect(parsed.outlineOf(1)).toHaveLength(5);
    expect(face.length).toBeLessThan(ttc.length);
    // checksum do arquivo inteiro = 0xB1B0AFBA
    let sum = 0;
    for (let i = 0; i < face.length; i += 4) sum = (sum + (((face[i]! << 24) | (face[i + 1]! << 16) | (face[i + 2]! << 8) | face[i + 3]!) >>> 0)) >>> 0;
    expect(sum).toBe(0xb1b0afba);
    expect(singleFaceFont(junk(), 0)).toBeNull();
  });
});
const junk = () => new Uint8Array(100).fill(3);
