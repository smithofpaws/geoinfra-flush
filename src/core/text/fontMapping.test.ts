import { describe, expect, it } from 'vitest';
import { createDocument, type Doc } from '../document';
import { deleteFontMappingRow, editFontMappingPlan, GLOBAL_FONT_MAPPING_MESSAGE, openFontMappingAction, rememberFontMapping, replaceFontMapping, resolveFace, startupHiddenMappings, SYSTEM_DEFAULT_FONT, unhideMappings, type FontMappingPrefs } from './fonts';
import { fontMappingMessage } from './fonts';
import { sampleField, sampleRun, textElement } from './fixtures';
import type { FontFaceInfo } from './sfnt';

const face = (family: string, style: string, postScript: string): FontFaceInfo => ({
  file: `${postScript}.ttf`, index: 0, family, style, postScript, fullName: `${family} ${style}`, bold: /Bold/.test(style), italic: /Italic/.test(style), outlines: 'truetype',
});
const catalog = [
  face('Arial', 'Regular', 'ArialMT'),
  face('Tahoma', 'Regular', 'Tahoma'),
  face('Tahoma', 'Bold', 'Tahoma-Bold'),
  face('Times New Roman', 'Regular', 'TimesNewRomanPSMT'),
  face('Times New Roman', 'Bold', 'TimesNewRomanPS-BoldMT'),
  face('Georgia', 'Regular', 'Georgia'),
];
const stored: FontMappingPrefs = [
  { missing: 'FrutigerBold', to: 'Tahoma-Bold', style: 'Bold' },
  { missing: 'ZyxwvMT', to: SYSTEM_DEFAULT_FONT, style: 'Regular' },
  { missing: 'QwpvkMT', to: 'Georgia', style: 'Regular' },
];
const docWith = (...runs: ReturnType<typeof sampleRun>[]): Doc => {
  const doc = createDocument('t.fla');
  const t = doc.timelines[0]!;
  return { ...doc, timelines: [{ ...t, layers: t.layers.map((l, i) => (i === 0 ? { ...l, keyframes: [{ ...l.keyframes[0]!, elements: [textElement(sampleField({ runs }))] }] } : l)) }] };
};

describe('Font Mapping: sem documento (a lista guardada)', () => {
  it('sem documento: guardadas sem as System Default do início', () => {
    const hidden = startupHiddenMappings(stored);
    expect([...hidden]).toEqual(['ZyxwvMT']);
    const plan = editFontMappingPlan(null, { catalog, mapping: stored }, hidden);
    expect(plan).toMatchObject({ mode: 'global', message: GLOBAL_FONT_MAPPING_MESSAGE, showDelete: true, okEnabled: true });
    expect(plan.rows).toEqual([
      { missing: 'FrutigerBold', mappedTo: 'Tahoma', style: 'Bold' },
      { missing: 'QwpvkMT', mappedTo: 'Georgia', style: 'Regular' },
    ]);
  });

  it('System Default da sessão aparece (a linha volta à lista até fechar)', () => {
    const hidden = startupHiddenMappings(stored);
    const next = unhideMappings(hidden, [{ missing: 'ZyxwvMT', mappedTo: SYSTEM_DEFAULT_FONT, style: '' }]);
    expect(next.size).toBe(0);
    expect(editFontMappingPlan(null, { catalog, mapping: stored }, next).rows.map((r) => r.missing)).toEqual(['FrutigerBold', 'ZyxwvMT', 'QwpvkMT']);
    expect(unhideMappings(hidden, [{ missing: 'Outra', mappedTo: SYSTEM_DEFAULT_FONT, style: '' }])).toBe(hidden);
  });

  it('Delete tira a linha', () => {
    const rows = editFontMappingPlan(null, { catalog, mapping: stored }, new Set()).rows;
    expect(deleteFontMappingRow(rows, 1).map((r) => r.missing)).toEqual(['FrutigerBold', 'QwpvkMT']);
    expect(rows).toHaveLength(3);
  });

  it('OK grava só as linhas (as escondidas somem); Cancel não muda', () => {
    const rows = editFontMappingPlan(null, { catalog, mapping: stored }, startupHiddenMappings(stored)).rows;
    const saved = replaceFontMapping(rows, catalog);
    expect(saved).toEqual([
      { missing: 'FrutigerBold', to: 'Tahoma-Bold', style: 'Bold' },
      { missing: 'QwpvkMT', to: 'Georgia', style: 'Regular' },
    ]);
    // Cancel não chama nada: a lista guardada continua a mesma.
    expect(stored).toHaveLength(3);
    expect(replaceFontMapping([{ missing: 'Zz', mappedTo: SYSTEM_DEFAULT_FONT, style: '' }], catalog)).toEqual([{ missing: 'Zz', to: SYSTEM_DEFAULT_FONT, style: 'Regular' }]);
  });
});

describe('Font Mapping: com documento e o próximo arquivo', () => {
  it('com documento: só as que faltam, sem Delete', () => {
    const doc = docWith(sampleRun({ face: 'Zyxwv', postScript: 'ZyxwvMT' }), sampleRun({ face: 'Qwpvk', postScript: 'QwpvkMT' }), sampleRun());
    const plan = editFontMappingPlan({ doc, fileName: 'ac3.fla' }, { catalog, mapping: stored }, new Set());
    expect(plan).toMatchObject({ mode: 'document', message: fontMappingMessage('ac3.fla'), showDelete: false, okEnabled: true });
    expect(plan.rows).toEqual([
      { missing: 'ZyxwvMT', mappedTo: SYSTEM_DEFAULT_FONT, style: '' },
      { missing: 'QwpvkMT', mappedTo: 'Georgia', style: 'Regular' },
    ]);
  });

  it('documento sem fonte que falta: lista vazia e OK desligado', () => {
    const plan = editFontMappingPlan({ doc: docWith(sampleRun({ postScript: 'ArialMT' })), fileName: 'a.fla' }, { catalog, mapping: stored }, new Set());
    expect(plan).toMatchObject({ rows: [], okEnabled: false, showDelete: false });
  });

  it('o mapeamento vale no próximo arquivo', () => {
    const lost = sampleRun({ face: 'Zyxwv', postScript: 'ZyxwvMT' });
    const env = { catalog, mapping: [] as FontMappingPrefs, defaultFont: '_sans' };
    expect(resolveFace(lost, env)?.info.family).toBe('Arial');
    const saved = replaceFontMapping([{ missing: 'ZyxwvMT', mappedTo: 'Georgia', style: 'Regular' }], catalog);
    expect(resolveFace(lost, { ...env, mapping: saved })?.info.postScript).toBe('Georgia');
  });

  it('Show for missing fonts desmarcada: abre sem janela e não grava', () => {
    expect(openFontMappingAction(['ZyxwvMT'], true)).toBe('dialog');
    expect(openFontMappingAction(['ZyxwvMT'], false)).toBe('silent');
    expect(openFontMappingAction([], true)).toBe('none');
    expect(openFontMappingAction([], false)).toBe('none');
  });
});

describe('Font Mapping: a Font mapping default das Preferences', () => {
  it('System Default Font desenha na padrão com o estilo', () => {
    const lost = sampleRun({ face: 'Zyxwv', postScript: 'ZyxwvMT' });
    const mapped: FontMappingPrefs = [{ missing: 'ZyxwvMT', to: SYSTEM_DEFAULT_FONT, style: 'Regular' }];
    const env = { catalog, mapping: mapped, defaultFont: 'Times New Roman', defaultStyle: 'Bold' as const };
    expect(resolveFace(lost, env)).toMatchObject({ info: { postScript: 'TimesNewRomanPS-BoldMT' }, missing: true });
    // Sem linha guardada vale o mesmo destino.
    expect(resolveFace(lost, { ...env, mapping: [] })?.info.postScript).toBe('TimesNewRomanPS-BoldMT');
    // Padrão de dispositivo: o estilo do trecho.
    expect(resolveFace({ ...lost, bold: false }, { ...env, defaultFont: '_sans', defaultStyle: '' })?.info.family).toBe('Arial');
    // A linha de um destino escolhido não muda.
    expect(resolveFace(lost, { ...env, mapping: [{ missing: 'ZyxwvMT', to: 'Georgia', style: 'Regular' }] })?.info.postScript).toBe('Georgia');
  });
});

describe('Load Font File... na Font Mapping', () => {
  const loadedFace: FontFaceInfo = { ...face('Frutiger', 'Black', 'FrutigerLTPro-Black'), file: 'U:\FrutigerLTPro-Black.otf' };
  it('rememberFontMapping: linha exata não grava entrada e tira a antiga', () => {
    const prefs: FontMappingPrefs = [{ missing: 'FrutigerLTPro-Black', to: 'Georgia', style: 'Regular' }, { missing: 'Outra', to: 'Tahoma', style: 'Regular' }];
    const rows = [{ missing: 'FrutigerLTPro-Black', mappedTo: 'Frutiger', style: '' as const, loaded: { path: 'U:/x.otf', postScript: 'FrutigerLTPro-Black', styleLabel: 'Black', exact: true } }];
    expect(rememberFontMapping(prefs, rows, [...catalog, loadedFace])).toEqual([{ missing: 'Outra', to: 'Tahoma', style: 'Regular' }]);
    expect(replaceFontMapping(rows, [...catalog, loadedFace])).toEqual([]);
  });
  it('substituta carregada grava o PostScript da face', () => {
    const rows = [{ missing: 'Falta', mappedTo: 'Frutiger', style: 'Regular' as const, loaded: { path: 'U:/x.otf', postScript: 'FrutigerLTPro-Black', styleLabel: 'Black', exact: false } }];
    expect(rememberFontMapping([], rows, [loadedFace, ...catalog])).toEqual([{ missing: 'Falta', to: 'FrutigerLTPro-Black', style: 'Regular' }]);
  });
});
