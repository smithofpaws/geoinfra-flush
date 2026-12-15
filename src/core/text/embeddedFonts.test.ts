import { describe, expect, it } from 'vitest';
import { createDocument, type Doc } from '../document';
import { embeddedFaceInfo, embeddedFontFrom, embeddedFontOf, EMBEDDED_FONT_FILE, facesToEmbed, withEmbeddedFonts, type EmbeddedFont } from './embeddedFonts';
import { sampleField, sampleRun, textElement } from './fixtures';
import { buildTrueType } from './fontBuilder';
import { fontFamilyEntries } from './fontMenus';
import { resolveFace, type FontEnvironment } from './fonts';
import { layoutText } from './layout';
import { rasterizeText } from './raster';
import { IDENTITY } from '../affine';
import { parseFontFile, readFontFaces, type FontFaceInfo, type FontFile } from './sfnt';

const infoOf = (bytes: Uint8Array, file: string): FontFaceInfo[] => readFontFaces((o, l) => bytes.subarray(o, o + l), bytes.length, file);
const system = (bytes: Uint8Array, file: string): { catalog: FontFaceInfo[]; files: Map<string, FontFile> } => {
  const catalog = infoOf(bytes, file);
  const files = new Map<string, FontFile>();
  for (const info of catalog) files.set(`${info.file}#${info.index}`, parseFontFile(bytes, info.index, file)!);
  return { catalog, files };
};
const docWith = (fields: ReturnType<typeof sampleField>[], extra: Partial<Doc> = {}): Doc => {
  const doc = createDocument('t.nfl');
  const t = doc.timelines[0]!;
  return { ...doc, ...extra, timelines: [{ ...t, layers: t.layers.map((l, i) => (i === 0 ? { ...l, keyframes: [{ ...l.keyframes[0]!, elements: fields.map((f) => textElement(f)) }] } : l)) }] };
};
const run = (family: string, postScript: string, over: Partial<ReturnType<typeof sampleRun>> = {}) => sampleRun({ face: family, postScript, characters: 'AB', ...over });

const arialR = buildTrueType({ family: 'Arial', style: 'Regular', postScript: 'ArialMT', selection: 0 });
const arialB = buildTrueType({ family: 'Arial', style: 'Bold', postScript: 'Arial-BoldMT', selection: 32 });
const georgia = buildTrueType({ family: 'Georgia', style: 'Regular', postScript: 'Georgia', selection: 0 });
const gothic = buildTrueType({ family: 'MS PGothic', style: 'Regular', postScript: 'MS-PGothic', selection: 0 });
const catalog = [...infoOf(arialR, 'arial.ttf'), ...infoOf(arialB, 'arialbd.ttf'), ...infoOf(georgia, 'georgia.ttf'), ...infoOf(gothic, 'msgothic.ttf')];
const env = { catalog, mapping: [], defaultFont: '_sans' };

describe('embeddedFonts: a face da embutida', () => {
  it('embeddedFaceInfo: file com o prefixo e o CRC; null se não é uma face só', () => {
    const font: EmbeddedFont = { postScript: 'ArialMT', family: 'Arial', style: 'Regular', bytes: arialR };
    const info = embeddedFaceInfo(font)!;
    expect(info.file.startsWith(EMBEDDED_FONT_FILE)).toBe(true);
    expect(info.file.endsWith(`-${arialR.length}`)).toBe(true);
    expect(info).toMatchObject({ index: 0, postScript: 'ArialMT' });
    expect(embeddedFaceInfo(font)).toBe(info);
    expect(embeddedFaceInfo({ ...font, bytes: buildTrueType({ collection: 2 }) })).toBeNull();
    expect(embeddedFaceInfo({ ...font, bytes: new Uint8Array(50).fill(1) })).toBeNull();
    expect(embeddedFaceInfo({ ...font, bytes: arialB })!.file).not.toBe(info.file);
  });

  it('coleção: só a face usada (singleFaceFont)', () => {
    const ttc = buildTrueType({ collection: 3 });
    const [, , third] = infoOf(ttc, 'c.ttc');
    const embedded = embeddedFontFrom(third!, ttc)!;
    expect(embedded.bytes.length).toBeLessThan(ttc.length);
    expect(embeddedFaceInfo(embedded)).toMatchObject({ index: 0, postScript: 'Montada-BoldItalic' });
    expect(embeddedFontFrom({ ...third!, index: 9 }, ttc)).toBeNull();
  });
});

describe('embeddedFonts: o que embutir', () => {
  it('facesToEmbed: faces dos trechos e dos itens, sem dispositivo nem substituta', () => {
    const doc = docWith(
      [
        sampleField({ runs: [run('Arial', 'ArialMT'), run('Arial', 'ArialMT', { characters: 'x' })] }),
        sampleField({ runs: [run('_sans', '_sans', { fontKind: 1 })] }),
        sampleField({ runs: [run('Sumiu', 'SumiuMT')] }),
        sampleField({ runs: [run('Georgia', 'Fonte A*')] }),
      ],
      { media: [{ kind: 'font', id: 'media-1', name: 'Fonte A', family: 'Georgia', font: 'Georgia', style: 'Regular', fauxBold: false, fauxItalic: false, bitmapText: false, size: 8 }, { kind: 'font', id: 'media-2', name: 'Dev', family: '_serif', font: '_serif', style: '', fauxBold: false, fauxItalic: false, bitmapText: false, size: 8 }] },
    );
    expect(facesToEmbed(doc, env).map((f) => f.postScript)).toEqual(['ArialMT', 'Georgia']);
  });

  it('facesToEmbed: o tipo de fonte do trecho não decide; família instalada com tipo 1 embute, _sans com 0x40000000 não', () => {
    for (const fontKind of [0x40000000, 1]) {
      const doc = docWith([
        sampleField({ runs: [run('Arial', 'ArialMT', { fontKind })] }),
        sampleField({ runs: [run('_sans', '_sans', { fontKind })] }),
        sampleField({ runs: [run('_serif', '_serif', { fontKind })] }),
        sampleField({ runs: [run('Georgia', 'Georgia', { fontKind })] }),
        sampleField({ runs: [run('Sumiu', 'SumiuMT', { fontKind })] }),
      ]);
      expect(facesToEmbed(doc, env).map((f) => f.postScript), `tipo ${fontKind}`).toEqual(['ArialMT', 'Georgia']);
    }
  });

  it('só os estilos usados', () => {
    const doc = docWith([sampleField({ runs: [run('Arial', 'Arial-BoldMT', { bold: true })] })]);
    expect(facesToEmbed(doc, env).map((f) => f.postScript)).toEqual(['Arial-BoldMT']);
  });

  it('o item de fonte sem campo também embute a face dele; o símbolo "Nome*" usa a família do trecho', () => {
    const doc = docWith([], { media: [{ kind: 'font', id: 'media-1', name: 'F', family: 'Arial', font: 'Arial-BoldMT', style: 'Bold', fauxBold: false, fauxItalic: false, bitmapText: false, size: 8 }] });
    expect(facesToEmbed(doc, env).map((f) => f.postScript)).toEqual(['Arial-BoldMT']);
    const viaRef = docWith([sampleField({ runs: [run('Arial', 'F*', { bold: true })] })]);
    expect(facesToEmbed(viaRef, env).map((f) => f.postScript)).toEqual(['Arial-BoldMT']);
  });

  it('CJK de reserva com letra CJK; Use device fonts não embute', () => {
    const doc = docWith([sampleField({ runs: [run('Arial', 'ArialMT', { characters: 'A日' })] })]);
    expect(facesToEmbed(doc, env).map((f) => f.postScript)).toEqual(['ArialMT', 'MS-PGothic']);
    const device = docWith([sampleField({ renderingMode: 'device', runs: [run('Arial', 'ArialMT', { characters: 'A日' })] })]);
    expect(facesToEmbed(device, env)).toEqual([]);
  });

  it('documento sem texto: nada', () => {
    expect(facesToEmbed(createDocument(), env)).toEqual([]);
  });
});

describe('embeddedFonts: a embutida manda', () => {
  const other = buildTrueType({ family: 'Arial', style: 'Regular', postScript: 'ArialMT', cmap12: true, selection: 0 });
  const embedded: EmbeddedFont[] = [{ postScript: 'ArialMT', family: 'Arial', style: 'Regular', bytes: arialR }];

  it('a embutida manda sobre outra versão do sistema', () => {
    const sys = system(other, 'arial.ttf');
    const e0: FontEnvironment = { ...env, catalog: sys.catalog, files: sys.files };
    const e1 = withEmbeddedFonts(e0, embedded);
    expect(e1.catalog.filter((f) => f.postScript === 'ArialMT')).toHaveLength(1);
    expect(e1.catalog[0]!.file.startsWith(EMBEDDED_FONT_FILE)).toBe(true);
    expect(resolveFace(run('Arial', 'ArialMT'), e1)?.info.file.startsWith(EMBEDDED_FONT_FILE)).toBe(true);
    // O ambiente recebido não muda.
    expect(e0.catalog[0]!.file).toBe('arial.ttf');
    expect(e0.files.size).toBe(1);
    expect(withEmbeddedFonts(e0, [])).toBe(e0);
  });

  it('sem a fonte no sistema: layout e raster iguais aos do sistema', () => {
    const sys = system(arialR, 'arial.ttf');
    const withSystem: FontEnvironment = { catalog: sys.catalog, files: sys.files, mapping: [], defaultFont: '_sans' };
    const withEmbedded = withEmbeddedFonts({ catalog: [], files: new Map(), mapping: [], defaultFont: '_sans' }, embedded);
    const field = sampleField({ runs: [run('Arial', 'ArialMT', { size: 24 })] });
    const a = layoutText(field, withSystem);
    const b = layoutText(field, withEmbedded);
    // Só o nome do arquivo difere (a chave da face); a geometria é a mesma.
    const bare = (l: typeof a) => JSON.parse(JSON.stringify(l, (k, v) => (k === 'face' ? undefined : v)));
    expect(bare(b)).toEqual(bare(a));
    const ra = rasterizeText(field, a, withSystem, IDENTITY, 1);
    const rb = rasterizeText(field, b, withEmbedded, IDENTITY, 1);
    expect(rb.width).toBe(ra.width);
    expect(Buffer.from(rb.coverage).equals(Buffer.from(ra.coverage))).toBe(true);
    expect(rb.coverage.some((v) => v > 0)).toBe(true);
  });

  it('sem fonte que falta para a Font Mapping; letra que não estava no campo tem glifo', () => {
    const e = withEmbeddedFonts({ catalog: [], files: new Map(), mapping: [], defaultFont: '_sans' }, embedded);
    expect(resolveFace(run('Arial', 'ArialMT'), e)).toMatchObject({ missing: false });
    const file = [...e.files.values()][0]!;
    // 'A' e 'B' existem na fonte montada; digitar uma letra nova usa o mesmo arquivo (o glifo vem do cmap dele).
    expect(file.glyphOf(65)).toBeGreaterThan(0);
    expect(file.glyphOf(66)).toBeGreaterThan(0);
  });

  it('a embutida aparece em fontFamilyEntries como as do sistema e embeddedFontOf a devolve', () => {
    const e = withEmbeddedFonts({ catalog: [], files: new Map(), mapping: [], defaultFont: '_sans' }, embedded);
    expect(fontFamilyEntries(e.catalog, { english: false }).some((x) => x.key === 'Arial' && x.group === 'installed')).toBe(true);
    const doc = { ...createDocument(), embeddedFonts: embedded };
    expect(embeddedFontOf(doc, e.catalog[0]!)).toBe(embedded[0]);
    expect(embeddedFontOf(doc, catalog[0]!)).toBeNull();
    expect(embeddedFontOf(createDocument(), e.catalog[0]!)).toBeNull();
  });
});

describe('embeddedFonts: a fonte carregada de arquivo', () => {
  const fr = buildTrueType({ family: 'Frutiger', style: 'Black', postScript: 'FrutigerLTPro-Black', selection: 0 });
  const loaded = infoOf(fr, 'U:/fonts/FrutigerLTPro-Black.ttf');
  const withLoaded = { ...env, catalog: [...loaded, ...catalog] };
  it('facesToEmbed leva a carregada exata', () => {
    const doc = docWith([sampleField({ runs: [run('Frutiger', 'FrutigerLTPro-Black')] })]);
    expect(facesToEmbed(doc, withLoaded).map((f) => f.postScript)).toEqual(['FrutigerLTPro-Black']);
  });
  it('a carregada como substituta não é embutida', () => {
    const doc = docWith([sampleField({ runs: [run('Falta', 'Falta-Regular')] })]);
    const mapped = { ...withLoaded, mapping: [{ missing: 'Falta-Regular', to: 'FrutigerLTPro-Black', style: 'Regular' as const }] };
    expect(facesToEmbed(doc, mapped)).toEqual([]);
  });
  it('a embutida da carregada vale sem ela no catálogo (withEmbeddedFonts)', () => {
    const embedded: EmbeddedFont[] = [{ postScript: 'FrutigerLTPro-Black', family: 'Frutiger', style: 'Black', bytes: fr }];
    const e1 = withEmbeddedFonts({ ...env, files: new Map() }, embedded);
    expect(resolveFace(run('Frutiger', 'FrutigerLTPro-Black'), e1)?.missing).toBe(false);
  });
});
