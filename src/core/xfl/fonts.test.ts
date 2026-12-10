// Os itens de fonte do XFL (`<fonts>`, DOMFontItem) como FontItem da Library. Regras conferidas no Animate ("Item de fonte").
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { Doc, FontItem } from '../document';
import { documentDifference } from '../documentDiff';
import { importFla } from '../fla/import';
import { omittedNotice } from '../fla/omitted';
import { flaSaveOmissions } from '../fla/write/fromDocument';
import { writeFla } from '../fla/write/writeFla';
import { parseDocument, serializeDocument } from '../nfl';
import { sampleField, sampleRun, textElement } from '../text/fixtures';
import { missingFonts } from '../text/fonts';
import { fontItemsOf } from '../text/fontSymbol';
import type { FontFaceInfo } from '../text/sfnt';
import { parseXml } from '../xml';
import { importXflZip } from './import';
import { readXflFonts, xflFontSizeTwips } from './fonts';
import { XFL_LIBRARY_LIMITS } from './library';
import { buildZip } from './zipFixture';

const root = (xml: string) => {
  const r = parseXml(xml);
  if (!r.ok) throw new Error(r.error.message);
  return r.root;
};
const doc = (body: string) => `<DOMDocument xmlns="http://ns.adobe.com/xfl/2008/" width="400" height="300">${body}</DOMDocument>`;
const fonts = (inner: string) => `<fonts>${inner}</fonts>`;
const font = (attrs: string) => `<DOMFontItem ${attrs}/>`;
const read = (body: string) => {
  const counts: Record<string, number> = {};
  const items = readXflFonts(root(doc(body)), (k, n = 1) => void (counts[k] = (counts[k] ?? 0) + n), XFL_LIBRARY_LIMITS.maxItems);
  return { items, counts };
};
const zipOf = (document: string): Uint8Array =>
  buildZip([{ name: 'mimetype', data: 'application/x-xfl', method: 0 }, { name: 'DOMDocument.xml', data: document }], { deflate: (d) => new Uint8Array(deflateRawSync(d)) });
const opened = (body: string) => {
  const r = importXflZip(zipOf(doc(body)), 'a.xfl');
  if (!r.ok) throw new Error(r.error.message);
  return r;
};

const EMEC_FONT = font('name="Fonte 1" itemID="63470fdc-00000129" font="FrutigerLTPro-Black" size="0" id="1" sourceLastImported="1665601500" embedRanges="9999"');
const RECT = '!0 0|200 0!200 0|200 200!200 200|0 200!0 200|0 0';
const SHAPE = `<DOMShape><fills><FillStyle index="1"><SolidColor color="#FF0000"/></FillStyle></fills><edges><Edge fillStyle1="1" edges="${RECT}"/></edges></DOMShape>`;
const scene = `<timelines><DOMTimeline name="Scene 1"><layers><DOMLayer name="L"><frames><DOMFrame index="0"><elements>${SHAPE}</elements></DOMFrame></frames></DOMLayer></layers></DOMTimeline></timelines>`;

describe('xflFontSizeTwips', () => {
  it('xflFontSizeTwips: 0, 10.5, ausente 12, −5 → 65436, não finito 240', () => {
    expect(xflFontSizeTwips(0)).toBe(0);
    expect(xflFontSizeTwips(10.5)).toBe(210);
    expect(xflFontSizeTwips(12)).toBe(240);
    expect(xflFontSizeTwips(-5)).toBe(65436);
    expect(xflFontSizeTwips(Number.NaN)).toBe(240);
    expect(xflFontSizeTwips(Number.POSITIVE_INFINITY)).toBe(240);
  });
});

describe('readXflFonts', () => {
  it('o DOMFontItem do EMEC: nome, pasta, PostScript, size 0, sem Faux nem Bitmap text', () => {
    const { items, counts } = read(fonts(EMEC_FONT));
    expect(counts).toEqual({});
    expect(items).toHaveLength(1);
    const f = items[0]!;
    expect([f.name, f.folder, f.n, f.time]).toEqual(['Fonte 1', '', 1, 1665601500]);
    expect(f.attributes).toMatchObject({ face: 'FrutigerLTPro-Black', postScript: 'FrutigerLTPro-Black', sizeTwips: 0, bold: false, italic: false, bitmapText: false });
  });

  it('sem font ou sem id some sem contar; font vazio entra', () => {
    const { items, counts } = read(fonts([font('name="A" id="1"'), font('name="B" font="ArialMT"'), font('name="C" font="" id="3"')].join('')));
    expect(items.map((f) => f.name)).toEqual(['C']);
    expect(items[0]!.attributes.postScript).toBe('');
    expect(counts).toEqual({});
  });

  it('sem size = 12 pt, fracionário fica, bold/italic/bitmap viram flags, sem itemID entra', () => {
    const { items } = read(fonts([font('name="A" font="ArialMT" id="1"'), font('name="B" font="ArialMT" id="2" size="10.5" bold="true" italic="true" bitmap="true"')].join('')));
    expect(items[0]!.attributes.sizeTwips).toBe(240);
    expect(items[1]!.attributes).toMatchObject({ sizeTwips: 210, bold: true, italic: true, bitmapText: true });
  });

  it('nome vazio, outro elemento em <fonts> e acima do teto contam libraryItem', () => {
    const { items, counts } = read(fonts([font('font="ArialMT" id="1"'), font('name="//" font="ArialMT" id="2"'), '<Estranho/>', font('name="Ok" font="ArialMT" id="3"')].join('')));
    expect(items.map((f) => f.name)).toEqual(['Ok']);
    expect(counts).toEqual({ libraryItem: 3 });
    const over = { counts: {} as Record<string, number> };
    const few = readXflFonts(root(doc(fonts([1, 2, 3].map((i) => font(`name="F${i}" font="ArialMT" id="${i}"`)).join('')))), (k, n = 1) => void (over.counts[k] = (over.counts[k] ?? 0) + n), 2);
    expect(few).toHaveLength(2);
    expect(over.counts).toEqual({ libraryItem: 1 });
  });

  it('dois itens com o mesmo nome ficam, com ids diferentes', () => {
    const { items, counts } = read(fonts([font('name="Fonte 1" font="ArialMT" id="1"'), font('name="Fonte 1" font="Arial-BoldMT" id="2"')].join('')));
    expect(items.map((f) => f.name)).toEqual(['Fonte 1', 'Fonte 1']);
    expect(new Set(items.map((f) => f.id)).size).toBe(2);
    expect(counts).toEqual({});
  });

  it('o nome com pasta: folha e caminho (barras repetidas somem)', () => {
    const { items } = read(fonts(font('name="Fontes//Sub/Dentro/" font="ArialMT" id="1"')));
    expect([items[0]!.name, items[0]!.folder]).toEqual(['Dentro', 'Fontes/Sub']);
  });

  it('size negativo dá a volta em 16 bits (a diferença conhecida do modelo fica em fontItemFromFla)', () => {
    expect(read(fonts(font('name="N" font="ArialMT" id="1" size="-5"'))).items[0]!.attributes.sizeTwips).toBe(65436);
  });
});

describe('abrir o XFL com <fonts>', () => {
  const library = (r: { doc: Doc }) => fontItemsOf(r.doc);

  it('o DOMFontItem do EMEC vira FontItem Fonte 1, raiz, FrutigerLTPro-Black, size 0, sem Faux nem Bitmap text, e o aviso fica vazio', () => {
    const r = opened(`${fonts(EMEC_FONT)}${scene}`);
    expect(omittedNotice('a.xfl', r.omitted)).toBeNull();
    const items = library(r);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: 'font', name: 'Fonte 1', family: 'FrutigerLTPro-Black', font: 'FrutigerLTPro-Black', size: 0, fauxBold: false, fauxItalic: false, bitmapText: false, modified: 1665601500 });
    expect(items[0]!.folder).toBeUndefined();
  });

  it('o mesmo XFL com e sem <fonts>: documentDifference sem o item de fonte = nenhuma', () => {
    const with_ = opened(`${fonts(EMEC_FONT)}${scene}`);
    const without = opened(scene);
    const { media, ...rest } = with_.doc;
    const kept = (media ?? []).filter((m) => m.kind !== 'font');
    expect(documentDifference(kept.length > 0 ? { ...rest, media: kept } : rest, without.doc, 'exact')).toBeNull();
  });

  it('pasta fora de <folders> é criada; ordem de <fonts> = ordem dos media-N', () => {
    const r = opened(`${fonts([font('name="Nao/Existe/A" font="ArialMT" id="1"'), font('name="B" font="ArialMT" id="2"')].join(''))}${scene}`);
    const items = library(r);
    expect(items.map((f) => [f.id, f.name])).toEqual([['media-1', 'A'], ['media-2', 'B']]);
    const folders = r.doc.libraryFolders ?? [];
    expect(folders.map((f) => f.name)).toEqual(['Nao', 'Existe']);
    expect(items[0]!.folder).toBe(folders[1]!.id);
    expect(folders[1]!.folder).toBe(folders[0]!.id);
  });

  it('40 itens: todos', () => {
    const many = Array.from({ length: 40 }, (_, i) => font(`name="F${i}" font="ArialMT" id="${i + 1}"`)).join('');
    expect(library(opened(`${fonts(many)}${scene}`))).toHaveLength(40);
  });

  it('o item lido do XFL volta igual do .nfl (serializar e ler) e do .fla do original (writeFla → importFla)', () => {
    const r = opened(`${fonts([EMEC_FONT, font('name="Pasta/Dois" font="Arial-BoldMT" id="2" size="10.5" bitmap="true"')].join(''))}${scene}`);
    const nfl = parseDocument(serializeDocument(r.doc), 'a.nfl');
    if (!nfl.ok) throw new Error(nfl.error.message);
    expect(fontItemsOf(nfl.doc)).toEqual(fontItemsOf(r.doc));
    expect(flaSaveOmissions(r.doc)).toEqual({ counts: {}, settings: [] });
    const fla = importFla(writeFla(r.doc, r.view), 'a.fla');
    if (!fla.ok) throw new Error(fla.error.message);
    const strip = (items: readonly FontItem[]) => items.map(({ id: _id, folder: _folder, modified: _m, ...rest }) => rest);
    expect(strip(fontItemsOf(fla.doc))).toEqual(strip(fontItemsOf(r.doc)));
    expect(fontItemsOf(fla.doc).map((f) => f.name)).toEqual(['Fonte 1', 'Dois']);
  });
});

describe('fonte que falta', () => {
  const face = (family: string, postScript: string): FontFaceInfo => ({ file: `${postScript}.ttf`, index: 0, family, style: 'Regular', postScript, fullName: family, bold: false, italic: false, outlines: 'truetype' });
  const catalog = [face('Arial', 'ArialMT')];

  it('item com fonte que falta: font como veio; missingFonts só com o texto (sem texto = [], com texto = a do texto)', () => {
    const r = opened(`${fonts(EMEC_FONT)}${scene}`);
    expect(fontItemsOf(r.doc)[0]!.font).toBe('FrutigerLTPro-Black');
    expect(missingFonts(r.doc, catalog)).toEqual([]);
    const t = r.doc.timelines[0]!;
    const withText: Doc = {
      ...r.doc,
      timelines: [{ ...t, layers: t.layers.map((l, i) => (i === 0 ? { ...l, keyframes: [{ ...l.keyframes[0]!, elements: [textElement(sampleField({ runs: [sampleRun({ face: 'Zyx', postScript: 'ZyxMT' })] }))] }] } : l)) }],
    };
    expect(missingFonts(withText, catalog)).toEqual(['ZyxMT']);
  });
});
