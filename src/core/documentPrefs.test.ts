import { describe, expect, it } from 'vitest';
import { createDocument, FACTORY_DOCUMENT_DEFAULTS, type DocumentDefaults } from './document';
import {
  FACTORY_DOCUMENT_PREFS,
  makeDefault,
  parseDocumentPrefs,
  rememberFrameRate,
  rememberGridSnap,
  saveGridDefault,
  saveGuideDefault,
  saveSnapAlignDefault,
  serializeDocumentPrefs,
  setGridOver,
  setSnappingAdvanced,
  toggleSection,
} from './documentPrefs';
import { FACTORY_GUIDE_SETTINGS } from './guides';

const freeze = <T,>(o: T): T => {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o as object)) freeze(v);
  }
  return o;
};

describe('documentPrefs', () => {
  it('parseDocumentPrefs: ausente, inválido, outra versão e campo fora da faixa = fábrica; ida e volta', () => {
    expect(parseDocumentPrefs(null)).toEqual(FACTORY_DOCUMENT_PREFS);
    expect(parseDocumentPrefs('')).toEqual(FACTORY_DOCUMENT_PREFS);
    expect(parseDocumentPrefs('{não é json')).toEqual(FACTORY_DOCUMENT_PREFS);
    expect(parseDocumentPrefs('[1,2]')).toEqual(FACTORY_DOCUMENT_PREFS);
    expect(parseDocumentPrefs(JSON.stringify({ version: 2, defaults: { width: 400 } }))).toEqual(FACTORY_DOCUMENT_PREFS);
    const custom = { ...FACTORY_DOCUMENT_PREFS, defaults: { width: 400, height: 300.25, frameRate: 30, backgroundColor: '#336699', rulerUnits: 'points' as const, embedFonts: false }, sections: { publish: false, properties: true }, guides: FACTORY_GUIDE_SETTINGS };
    const text = serializeDocumentPrefs(custom);
    expect(JSON.parse(text)).toEqual({ version: 1, ...custom });
    expect(parseDocumentPrefs(text)).toEqual(custom);
    // Um campo ruim volta ao de fábrica, os outros ficam.
    const mixed = parseDocumentPrefs(JSON.stringify({ version: 1, defaults: { width: 0, height: 300, frameRate: 500, backgroundColor: 'azul', rulerUnits: 'furlongs' }, sections: { publish: 'sim', properties: false } }));
    expect(mixed).toEqual({ ...FACTORY_DOCUMENT_PREFS, defaults: { ...FACTORY_DOCUMENT_DEFAULTS, height: 300 }, sections: { publish: true, properties: false }, guides: FACTORY_GUIDE_SETTINGS });
    expect(parseDocumentPrefs(JSON.stringify({ version: 1, defaults: { width: 2881, height: 1 } })).defaults).toMatchObject({ width: 550, height: 1 });
    // O fundo é sempre opaco: com alfa não vale.
    expect(parseDocumentPrefs(JSON.stringify({ version: 1, defaults: { backgroundColor: '#336699cc' } })).defaults.backgroundColor).toBe('#ffffff');
  });

  it('rememberFrameRate muda só o fps; makeDefault grava os cinco', () => {
    const p = freeze({ ...FACTORY_DOCUMENT_PREFS });
    const r = rememberFrameRate(p, 12);
    expect(r.defaults).toEqual({ ...FACTORY_DOCUMENT_DEFAULTS, frameRate: 12 });
    expect(r.sections).toEqual(p.sections);
    const defaults: DocumentDefaults = { width: 400, height: 300, frameRate: 30, backgroundColor: '#ff0000', rulerUnits: 'points', embedFonts: false };
    const m = makeDefault(r, defaults);
    expect(m.defaults).toEqual(defaults);
    expect(m.sections).toEqual(p.sections);
    expect(FACTORY_DOCUMENT_PREFS.defaults).toEqual(FACTORY_DOCUMENT_DEFAULTS);
  });

  it('createDocument(name, defaults): tamanho, fps, fundo e unidade do padrão; sem defaults = fábrica', () => {
    const d = createDocument('x', { width: 400, height: 300, frameRate: 30, backgroundColor: '#ff0000', rulerUnits: 'points', embedFonts: false });
    expect([d.width, d.height, d.frameRate, d.backgroundColor, d.rulerUnits]).toEqual([400, 300, 30, '#ff0000', 'points']);
    const f = createDocument('x');
    expect([f.width, f.height, f.frameRate, f.backgroundColor, 'rulerUnits' in f]).toEqual([550, 400, 24, '#ffffff', false]);
    expect('rulerUnits' in createDocument('x', FACTORY_DOCUMENT_DEFAULTS)).toBe(false);
  });
});

describe('seções', () => {
  it('toggleSection alterna só a seção pedida; fábrica com as duas abertas; seções lidas e gravadas', () => {
    expect(FACTORY_DOCUMENT_PREFS.sections).toEqual({ publish: true, properties: true });
    const p = freeze({ ...FACTORY_DOCUMENT_PREFS });
    const a = toggleSection(p, 'publish');
    expect(a.sections).toEqual({ publish: false, properties: true });
    expect(a.defaults).toBe(p.defaults);
    const b = toggleSection(a, 'properties');
    expect(b.sections).toEqual({ publish: false, properties: false });
    expect(toggleSection(b, 'publish').sections).toEqual({ publish: true, properties: false });
    expect(parseDocumentPrefs(serializeDocumentPrefs(b)).sections).toEqual({ publish: false, properties: false });
  });
});

describe('guides: Save Default da janela Edit Guides', () => {
  const custom = { color: '#ff0000', show: false, lock: true, snap: false, accuracy: 'canBeDistant' as const };

  it('guides: Save Default grava, inválido volta à fábrica, Make Default não apaga', () => {
    expect(FACTORY_DOCUMENT_PREFS.guides).toEqual(FACTORY_GUIDE_SETTINGS);
    const p = freeze({ ...FACTORY_DOCUMENT_PREFS });
    const saved = saveGuideDefault(p, { ...custom, color: '#FF0000FF' });
    expect(saved.guides).toEqual(custom);
    expect(saved.defaults).toBe(p.defaults);
    expect(saved.sections).toBe(p.sections);
    // Ida e volta pelo arquivo.
    expect(parseDocumentPrefs(serializeDocumentPrefs(saved)).guides).toEqual(custom);
    // Make Default e o fps lembrado não apagam os valores das guias.
    expect(makeDefault(saved, { width: 400, height: 300, frameRate: 30, backgroundColor: '#ff0000', rulerUnits: 'points', embedFonts: false }).guides).toEqual(custom);
    expect(rememberFrameRate(saved, 12).guides).toEqual(custom);
    expect(toggleSection(saved, 'publish').guides).toEqual(custom);
    // Cada campo inválido volta ao de fábrica; arquivo das versões anteriores (sem `guides`) = fábrica.
    const bad = parseDocumentPrefs(JSON.stringify({ version: 1, guides: { color: 'verde', show: 'sim', lock: true, snap: 2, accuracy: 'perto' } }));
    expect(bad.guides).toEqual({ ...FACTORY_GUIDE_SETTINGS, lock: true });
    expect(parseDocumentPrefs(JSON.stringify({ version: 1, defaults: { width: 400 } })).guides).toEqual(FACTORY_GUIDE_SETTINGS);
    expect(parseDocumentPrefs(JSON.stringify({ version: 1, guides: 'nada' })).guides).toEqual(FACTORY_GUIDE_SETTINGS);
  });
});

describe('grid, gridSnap, gridOver, snapAlign e snappingAdvanced', () => {
  const freeze = <T extends object>(o: T): T => Object.freeze(o);

  it('grid, gridSnap e gridOver: gravam, inválido volta à fábrica, arquivo antigo sem os campos', () => {
    expect(FACTORY_DOCUMENT_PREFS.grid).toEqual({ color: '#949494', show: false, horizontal: 10, vertical: 10, accuracy: 'normal' });
    expect(FACTORY_DOCUMENT_PREFS.gridSnap).toBe(false);
    expect(FACTORY_DOCUMENT_PREFS.gridOver).toBe(false);
    const p = freeze({ ...FACTORY_DOCUMENT_PREFS });
    const saved = saveGridDefault(p, { color: '#00FF00', show: true, horizontal: 37, vertical: 23.75, accuracy: 'canBeDistant' });
    expect(saved.grid).toEqual({ color: '#00ff00', show: true, horizontal: 37, vertical: 23.75, accuracy: 'canBeDistant' });
    expect(p.grid).toEqual(FACTORY_DOCUMENT_PREFS.grid);
    const on = setGridOver(rememberGridSnap(saved, true), true);
    expect(on.gridSnap).toBe(true);
    expect(on.gridOver).toBe(true);
    // Ida e volta.
    expect(parseDocumentPrefs(serializeDocumentPrefs(on))).toEqual(on);
    // Mesmo objeto quando nada muda.
    expect(rememberGridSnap(on, true)).toBe(on);
    expect(setGridOver(on, true)).toBe(on);
    // Campo inválido volta à fábrica sozinho, os outros ficam.
    const bad = parseDocumentPrefs(JSON.stringify({ version: 1, grid: { color: 'azul', show: 'sim', horizontal: 0, vertical: 33.3333, accuracy: 'perto' }, gridSnap: 'sim', gridOver: 1 }));
    expect(bad.grid).toEqual(FACTORY_DOCUMENT_PREFS.grid);
    expect(bad.gridSnap).toBe(false);
    expect(bad.gridOver).toBe(false);
    const mixed = parseDocumentPrefs(JSON.stringify({ version: 1, grid: { color: '#FF0000', horizontal: 289, vertical: 12.35, accuracy: 'alwaysSnap' } }));
    expect(mixed.grid).toEqual({ color: '#ff0000', show: false, horizontal: 10, vertical: 12.35, accuracy: 'alwaysSnap' });
    // O arquivo das versões anteriores (sem nenhum dos campos): fábrica.
    const old = parseDocumentPrefs(JSON.stringify({ version: 1, defaults: { width: 400 }, sections: { publish: true, properties: true } }));
    expect(old.grid).toEqual(FACTORY_DOCUMENT_PREFS.grid);
    expect(old.snapAlign).toEqual(FACTORY_DOCUMENT_PREFS.snapAlign);
    expect(old.snappingAdvanced).toBe(false);
    // Make Default e o fps não apagam.
    expect(makeDefault(on, FACTORY_DOCUMENT_PREFS.defaults).grid).toEqual(on.grid);
    expect(rememberFrameRate(on, 12).gridOver).toBe(true);
  });

  it('snapAlign e snappingAdvanced: Save Default da Edit Snapping e o modo lembrado', () => {
    const p = freeze({ ...FACTORY_DOCUMENT_PREFS });
    const saved = saveSnapAlignDefault(p, { stageBorder: 7, spacingH: 10, spacingV: 12, hCenter: true, vCenter: false });
    expect(saved.snapAlign).toEqual({ stageBorder: 7, spacingH: 10, spacingV: 12, hCenter: true, vCenter: false });
    expect(p.snapAlign).toEqual(FACTORY_DOCUMENT_PREFS.snapAlign);
    const adv = setSnappingAdvanced(saved, true);
    expect(adv.snappingAdvanced).toBe(true);
    expect(setSnappingAdvanced(adv, true)).toBe(adv);
    expect(parseDocumentPrefs(serializeDocumentPrefs(adv))).toEqual(adv);
    // Fora da faixa, não inteiro ou de outro tipo: o campo volta a 0.
    const bad = parseDocumentPrefs(JSON.stringify({ version: 1, snapAlign: { stageBorder: -1, spacingH: 1441, spacingV: 2.5, hCenter: 'sim', vCenter: true }, snappingAdvanced: 'sim' }));
    expect(bad.snapAlign).toEqual({ stageBorder: 0, spacingH: 0, spacingV: 0, hCenter: false, vCenter: true });
    expect(bad.snappingAdvanced).toBe(false);
  });
});

describe('Embed fonts como padrão do documento novo', () => {
  it('defaults.embedFonts vai e volta; ausente ou inválido = false', () => {
    const on = makeDefault(FACTORY_DOCUMENT_PREFS, { ...FACTORY_DOCUMENT_DEFAULTS, embedFonts: true });
    expect(parseDocumentPrefs(serializeDocumentPrefs(on)).defaults.embedFonts).toBe(true);
    expect(parseDocumentPrefs(JSON.stringify({ version: 1, defaults: { width: 400 } })).defaults.embedFonts).toBe(false);
    expect(parseDocumentPrefs(JSON.stringify({ version: 1, defaults: { embedFonts: 'sim' } })).defaults.embedFonts).toBe(false);
    expect(FACTORY_DOCUMENT_DEFAULTS.embedFonts).toBe(false);
  });

  it('Make Default fora do twip volta ao de fábrica', () => {
    expect(parseDocumentPrefs(JSON.stringify({ version: 1, defaults: { width: 397.85, height: 133.45 } })).defaults).toMatchObject({ width: 397.85, height: 133.45 });
    expect(parseDocumentPrefs(JSON.stringify({ version: 1, defaults: { width: 397.851, height: 133.4501 } })).defaults).toMatchObject({ width: 550, height: 400 });
  });
});
