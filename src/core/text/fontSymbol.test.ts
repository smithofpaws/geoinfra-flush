import { describe, expect, it } from 'vitest';
import { createDocument, type Doc, type FontItem } from '../document';
import { libraryUseCounts, renameLibraryItem, unusedLibraryItems } from '../library';
import { fontItemsOf } from './fontSymbol';
import { fontFamilyLabel, missingFonts, resolveFace } from './fonts';
import {
  confirmFontSymbolDialog, fontItemRunFont, fontSymbolChange, fontSymbolDialogView, fontSymbolGlyphCodes, fontSymbolRef, fontSymbolSwfFont, openFontItemDialog, openNewFontDialog, pickFontSymbolFamily,
  resolveFontItems, rewriteFontSymbolRuns,
} from './fontSymbol';
import { sampleField, sampleRun, textElement } from './fixtures';
import type { FontFaceInfo } from './sfnt';
import { applyTextChange, applyToToolAttributes, textChangeStep } from './textProps';
import { runStyleName, textPanelView } from './textPanel';
import { TEXT_TOOL_FACTORY } from './textTool';

const face = (family: string, style: string, postScript: string, over: Partial<FontFaceInfo> = {}): FontFaceInfo => ({
  file: `${postScript}.ttf`, index: 0, family, style, postScript, fullName: `${family} ${style}`, bold: /Bold/.test(style), italic: /Italic/.test(style), outlines: 'truetype', ...over,
});
const catalog: FontFaceInfo[] = [
  face('Arial', 'Regular', 'ArialMT'),
  face('Arial', 'Italic', 'Arial-ItalicMT'),
  face('Arial', 'Bold', 'Arial-BoldMT'),
  face('Arial', 'Bold Italic', 'Arial-BoldItalicMT'),
  face('Arial', 'Black', 'Arial-Black'),
  face('Tahoma', 'Regular', 'Tahoma'),
  face('Tahoma', 'Bold', 'Tahoma-Bold'),
  face('Gabriola', 'Regular', 'Gabriola'),
  face('Verdana', 'Regular', 'Verdana'),
];
const env = { catalog, mapping: [], defaultFont: 'Times New Roman' };
const tool = { ...TEXT_TOOL_FACTORY, face: 'Verdana', postScript: 'Verdana', size: 8 };

const withText = (doc: Doc, ...runs: ReturnType<typeof sampleRun>[]): Doc => {
  const t = doc.timelines[0]!;
  return { ...doc, timelines: [{ ...t, layers: t.layers.map((l, i) => (i === 0 ? { ...l, keyframes: [{ ...l.keyframes[0]!, elements: [textElement(sampleField({ runs }))] }] } : l)) }] };
};
const created = (name: string, family: string, style: string, over: Partial<ReturnType<typeof openNewFontDialog>> = {}) => {
  const doc = createDocument('t.nfl');
  const d = { ...pickFontSymbolFamily(openNewFontDialog(doc, tool, env, undefined), family, catalog), name, ...over };
  d.style === style || Object.assign(d, { style });
  const r = confirmFontSymbolDialog(doc, d, catalog, undefined, 1000);
  if ('refused' in r) throw new Error(r.refused);
  return r;
};

describe('fontSymbol: a janela New Font', () => {
  it('New Font: Font 1, a família e o tamanho da Text', () => {
    const d = openNewFontDialog(createDocument(), tool, env, undefined);
    expect(d).toMatchObject({ itemId: null, name: 'Font 1', family: 'Verdana', style: 'Regular', fauxBold: false, fauxItalic: false, bitmapText: false, sizeText: '8', advanced: false });
  });

  it('o nome é o primeiro Font N livre na pasta', () => {
    const { doc } = created('Font 1', 'Arial', 'Regular');
    expect(openNewFontDialog(doc, tool, env, undefined).name).toBe('Font 2');
  });

  it('sem a família da Text no catálogo: a Font mapping default', () => {
    const d = openNewFontDialog(createDocument(), { ...tool, face: 'Nenhuma', postScript: 'Nenhuma' }, { ...env, defaultFont: 'Tahoma', defaultStyle: 'Bold' }, undefined);
    expect(d).toMatchObject({ family: 'Tahoma', style: 'Bold' });
  });

  it('estilo da Text: o da face quando a família o tem', () => {
    const d = openNewFontDialog(createDocument(), { ...tool, face: 'Arial', postScript: 'Arial-Black', bold: true }, env, undefined);
    expect(d.style).toBe('Black');
    expect(openNewFontDialog(createDocument(), { ...tool, face: 'Tahoma', postScript: '', bold: true }, env, undefined).style).toBe('Bold');
  });

  it('Style desligada e vazia na de dispositivo', () => {
    const d = pickFontSymbolFamily(openNewFontDialog(createDocument(), tool, env, undefined), '_sans', catalog);
    expect(d.style).toBe('');
    expect(fontSymbolDialogView(d, catalog, false)).toMatchObject({ styles: [], styleEnabled: false, fauxEnabled: false });
  });

  it('Faux só na família de um estilo', () => {
    const arial = fontSymbolDialogView(pickFontSymbolFamily(openNewFontDialog(createDocument(), tool, env, undefined), 'Arial', catalog), catalog, false);
    expect(arial).toMatchObject({ styleEnabled: true, fauxEnabled: false });
    expect(arial.styles).toEqual(['Regular', 'Italic', 'Bold', 'Bold Italic', 'Black']);
    const gabriola = fontSymbolDialogView(pickFontSymbolFamily(openNewFontDialog(createDocument(), tool, env, undefined), 'Gabriola', catalog), catalog, false);
    expect(gabriola).toMatchObject({ styles: ['Regular'], styleEnabled: false, fauxEnabled: true });
    expect(fontSymbolDialogView(openNewFontDialog(createDocument(), tool, env, undefined), catalog, false).fonts.some((f) => f.group === 'symbol')).toBe(false);
  });

  it('trocar a fonte volta o estilo a Regular e desmarca as Faux', () => {
    let d = pickFontSymbolFamily(openNewFontDialog(createDocument(), tool, env, undefined), 'Gabriola', catalog);
    d = { ...d, fauxBold: true, fauxItalic: true };
    const arial = pickFontSymbolFamily({ ...d, style: 'Bold' }, 'Arial', catalog);
    expect(arial).toMatchObject({ family: 'Arial', style: 'Regular', fauxBold: false, fauxItalic: false });
    expect(pickFontSymbolFamily(d, 'Tahoma', catalog).fauxBold).toBe(false);
  });

  it('OK recusa nome vazio, tomado e Size fora da faixa', () => {
    const { doc } = created('Fonte A', 'Arial', 'Bold');
    const base = openNewFontDialog(doc, tool, env, undefined);
    expect(confirmFontSymbolDialog(doc, { ...base, name: '' }, catalog, undefined, 1)).toEqual({ refused: 'empty' });
    expect(confirmFontSymbolDialog(doc, { ...base, name: 'fonte a' }, catalog, undefined, 1)).toEqual({ refused: 'taken' });
    expect(confirmFontSymbolDialog(doc, { ...base, sizeText: '2600' }, catalog, undefined, 1)).toEqual({ refused: 'size' });
    expect(confirmFontSymbolDialog(doc, { ...base, sizeText: 'abc' }, catalog, undefined, 1)).toEqual({ refused: 'size' });
    expect(confirmFontSymbolDialog(doc, { ...base, sizeText: '-1' }, catalog, undefined, 1)).toEqual({ refused: 'size' });
  });
});

describe('fontSymbol: o item', () => {
  it('o item guarda o PostScript da face e as Faux', () => {
    const { doc, step } = created('Fonte A', 'Arial', 'Bold', { bitmapText: true, sizeText: '12' });
    expect(step).toBe('font.new');
    expect(fontItemsOf(doc)).toEqual([
      { kind: 'font', id: 'media-1', name: 'Fonte A', modified: 1000, family: 'Arial', font: 'Arial-BoldMT', style: 'Bold', fauxBold: false, fauxItalic: false, bitmapText: true, size: 12 },
    ]);
    const device = created('Dev', '_sans', '');
    expect(fontItemsOf(device.doc)[0]).toMatchObject({ family: '_sans', font: '_sans', style: '' });
  });

  it('duplo clique no ícone reabre a janela com os valores', () => {
    const item = fontItemsOf(created('Fonte A', 'Arial', 'Bold', { bitmapText: true, sizeText: '12' }).doc)[0]!;
    expect(openFontItemDialog(item)).toEqual({ itemId: 'media-1', name: 'Fonte A', family: 'Arial', style: 'Bold', fauxBold: false, fauxItalic: false, bitmapText: true, sizeText: '12', advanced: false });
  });

  it('o trecho leva a família real, "Nome*" no PostScript e o negrito da face', () => {
    const item = fontItemsOf(created('Fonte A', 'Arial', 'Bold').doc)[0]!;
    expect(fontItemRunFont(item, catalog)).toEqual({ face: 'Arial', postScript: 'Fonte A*', bold: true, italic: false });
    const gab = fontItemsOf(created('Gab', 'Gabriola', 'Regular', { fauxBold: true, fauxItalic: true }).doc)[0]!;
    expect(fontItemRunFont(gab, catalog)).toMatchObject({ face: 'Gabriola', bold: true, italic: true });
    expect(fontSymbolRef(item)).toBe('Fonte A*');
  });

  it('fontSymbol grava face, Nome* e flags; passo como o family', () => {
    const item = fontItemsOf(created('Fonte A', 'Arial', 'Bold').doc)[0]!;
    const change = fontSymbolChange(item, catalog, 'menu');
    expect(textChangeStep(change)).toBe('text.removeItalic');
    expect(textChangeStep(fontSymbolChange(item, catalog, 'panel'))).toBe('text.applyFont');
    const field = applyTextChange(sampleField(), change, null, catalog);
    expect(field.runs[0]).toMatchObject({ face: 'Arial', postScript: 'Fonte A*', bold: true, italic: false });
    expect(applyTextChange(field, change, null, catalog)).toBe(field);
    const attrs = applyToToolAttributes(tool, change, catalog);
    expect(attrs).toMatchObject({ face: 'Arial', postScript: 'Fonte A*', bold: true });
  });

  it('referência Nome* resolve pela família e pelos flags, não falta', () => {
    const run = sampleRun({ face: 'Arial', postScript: 'Fonte A*', bold: true });
    expect(resolveFace(run, env)).toMatchObject({ info: { postScript: 'Arial-BoldMT' }, missing: false });
    expect(missingFonts(withText(createDocument(), run), catalog)).toEqual([]);
    // Sem a família: cai na System Default (sem janela).
    expect(resolveFace(sampleRun({ face: 'Sumiu', postScript: 'Fonte A*' }), { ...env, defaultFont: 'Tahoma' })).toMatchObject({ info: { family: 'Tahoma' }, missing: true });
  });

  it('fontFamilyLabel da referência e o painel com Style vazio', () => {
    const run = sampleRun({ face: 'Arial', postScript: 'Fonte A*', bold: true });
    expect(fontFamilyLabel(run, env)).toBe('Fonte A*');
    expect(runStyleName(run, catalog)).toBe('');
    const view = textPanelView({ kind: 'fields', fields: [sampleField({ runs: [run] })] }, catalog, { ...env, files: new Map() }, 3);
    expect(view.character.family.value).toBe('Fonte A*');
    expect(view.character.style.value).toBe('');
    expect(view.character.styles).toEqual([]);
  });

  it('OK de item existente reescreve os trechos (fonte e renomear no mesmo passo)', () => {
    const { doc: base } = created('Fonte A', 'Arial', 'Bold');
    const doc = withText(base, sampleRun({ face: 'Arial', postScript: 'Fonte A*', bold: true, characters: 'Abc' }), sampleRun({ characters: 'x' }));
    const item = fontItemsOf(doc)[0]!;
    const changed = confirmFontSymbolDialog(doc, { ...openFontItemDialog(item), name: 'Nova', family: 'Tahoma', style: 'Bold' }, catalog, undefined, 2000);
    if ('refused' in changed) throw new Error('recusou');
    expect(changed.step).toBe('font.properties');
    expect(fontItemsOf(changed.doc)[0]).toMatchObject({ id: 'media-1', name: 'Nova', family: 'Tahoma', font: 'Tahoma-Bold' });
    const runs = changed.doc.timelines[0]!.layers[0]!.keyframes[0]!.elements[0]!.text!.runs;
    expect(runs[0]).toMatchObject({ face: 'Tahoma', postScript: 'Nova*', bold: true });
    expect(runs[1]).toMatchObject({ face: 'Arial', postScript: 'ArialMT' });
    // O mesmo nome no mesmo item não é "tomado".
    expect('refused' in confirmFontSymbolDialog(doc, openFontItemDialog(item), catalog, undefined, 3)).toBe(false);
  });

  it('rewriteFontSymbolRuns devolve o mesmo documento quando ninguém usa a referência', () => {
    const doc = withText(createDocument(), sampleRun());
    expect(rewriteFontSymbolRuns(doc, 'Nada*', { postScript: 'Outra*' })).toBe(doc);
  });
});

describe('fontSymbol: Library (linha, Use Count, Rename, itens sem uso)', () => {
  it('item de fonte: Use Count pelos campos, Select Unused e Rename reescrevem as referências', () => {
    const { doc: base } = created('Fonte A', 'Arial', 'Bold');
    expect(libraryUseCounts(base).get('media-1')).toBe(0);
    expect(unusedLibraryItems(base)).toEqual(['media-1']);
    const doc = withText(base, sampleRun({ face: 'Arial', postScript: 'Fonte A*', bold: true, characters: 'Abc' }));
    expect(libraryUseCounts(doc).get('media-1')).toBe(1);
    expect(unusedLibraryItems(doc)).toEqual([]);
    const r = renameLibraryItem(doc, 'media-1', 'Fonte B');
    if (!r || 'refused' in r) throw new Error('rename');
    expect(fontItemsOf(r.doc)[0]!.name).toBe('Fonte B');
    expect(r.doc.timelines[0]!.layers[0]!.keyframes[0]!.elements[0]!.text!.runs[0]!.postScript).toBe('Fonte B*');
    expect(fontSymbolGlyphCodes(r.doc, fontItemsOf(r.doc)[0]!)).toEqual([65, 98, 99]);
  });
});

describe('fontSymbol: o que o SWF leva', () => {
  it('nome da fonte real, negrito e as letras usadas (sem \\r), em ordem', () => {
    const { doc: base } = created('Fonte A', 'Arial', 'Bold');
    const doc = withText(base, sampleRun({ face: 'Arial', postScript: 'Fonte A*', bold: true, characters: 'cbA\rAb' }));
    const item = fontItemsOf(doc)[0] as FontItem;
    expect(fontSymbolSwfFont(item, catalog)).toMatchObject({ name: 'Arial', bold: true, italic: false, face: { postScript: 'Arial-BoldMT' } });
    expect(fontSymbolGlyphCodes(doc, item)).toEqual([65, 98, 99]);
  });
});

describe('item de fonte lido do XFL', () => {
  const item = (over: Partial<FontItem> = {}): FontItem => ({ kind: 'font', id: 'media-1', name: 'Fonte 1', family: 'ArialMT', font: 'ArialMT', style: 'Regular', fauxBold: false, fauxItalic: false, bitmapText: false, size: 12, ...over });
  const docWith = (...items: FontItem[]): Doc => ({ ...createDocument('t.fla'), media: items });
  const only = (d: Doc): FontItem => fontItemsOf(d)[0]!;

  it('openFontItemDialog do item lido do XFL: Name Fonte 1, family FrutigerLTPro-Black, sizeText 0; OK sem mudar devolve o mesmo item', () => {
    const it0 = item({ family: 'FrutigerLTPro-Black', font: 'FrutigerLTPro-Black', size: 0 });
    const dlg = openFontItemDialog(it0);
    expect([dlg.name, dlg.family, dlg.sizeText]).toEqual(['Fonte 1', 'FrutigerLTPro-Black', '0']);
    const doc = docWith(it0);
    const r = confirmFontSymbolDialog(doc, dlg, catalog, undefined, 5);
    if ('refused' in r) throw new Error(r.refused);
    expect({ ...only(r.doc), modified: undefined }).toEqual({ ...it0, modified: undefined });
  });

  it('resolveFontItems: item do XFL com family = PostScript ganha a família do catálogo; font = Arial acha pela família e vira ArialMT; arialmt continua faltando; item do original não muda', () => {
    const byPs = only(resolveFontItems(docWith(item()), catalog));
    expect([byPs.family, byPs.font, byPs.style]).toEqual(['Arial', 'ArialMT', 'Regular']);
    const byFamily = only(resolveFontItems(docWith(item({ family: 'Arial', font: 'Arial' })), catalog));
    expect([byFamily.family, byFamily.font]).toEqual(['Arial', 'ArialMT']);
    const lower = docWith(item({ family: 'arialmt', font: 'arialmt' }));
    expect(resolveFontItems(lower, catalog)).toBe(lower);
    const orig = docWith(item({ family: 'Arial', font: 'Arial-BoldMT', style: 'Bold' }));
    expect(resolveFontItems(orig, catalog)).toBe(orig);
    const once = resolveFontItems(docWith(item()), catalog);
    expect(resolveFontItems(once, catalog)).toBe(once);
  });

  it('resolveFontItems: o negrito do XFL numa face sem negrito vira Faux (Gabriola), numa face negrita (Arial-BoldMT) fica Bold', () => {
    const gab = only(resolveFontItems(docWith(item({ family: 'Gabriola', font: 'Gabriola', style: 'Bold Italic' })), catalog));
    expect([gab.style, gab.fauxBold, gab.fauxItalic]).toEqual(['Regular', true, true]);
    const bold = only(resolveFontItems(docWith(item({ family: 'Arial-BoldMT', font: 'Arial-BoldMT', style: 'Bold' })), catalog));
    expect([bold.family, bold.style, bold.fauxBold]).toEqual(['Arial', 'Bold', false]);
  });
});

describe('item de fonte com a fonte carregada', () => {
  it('resolveFontItems acha o item pela carregada', () => {
    const loaded = face('Frutiger LT Pro', '95 Black', 'FrutigerLTPro-Black', { file: 'U:/fonts/f.otf', outlines: 'cff' });
    const doc = { ...createDocument('t.fla'), media: [{ kind: 'font' as const, id: 'media-1', name: 'Fonte 1', family: 'FrutigerLTPro-Black', font: 'FrutigerLTPro-Black', style: 'Regular', fauxBold: false, fauxItalic: false, bitmapText: false, size: 8 }] };
    expect(resolveFontItems(doc, catalog)).toBe(doc);
    const out = resolveFontItems(doc, [loaded, ...catalog]);
    expect(fontItemsOf(out)[0]).toMatchObject({ family: 'Frutiger LT Pro', font: 'FrutigerLTPro-Black' });
  });
});
