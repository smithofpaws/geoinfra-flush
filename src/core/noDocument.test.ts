// O programa sem documento (src/core/noDocument.ts).
import { describe, expect, it } from 'vitest';
import { LAUNCH_MENU_ITEMS, noDocumentCommandEnabled, noDocumentMenus, noDocumentPanel, type NoDocMenu, type NoDocMenuEntry, type NoDocumentPanel } from './noDocument';

const sep = 'separator' as const;
const MENUS: NoDocMenu<NoDocMenuEntry & { shortcut?: string }>[] = [
  { label: 'File', items: [{ label: 'New...' }, { label: 'Open Recent', submenu: true }, sep, { label: 'Save' }, sep, { label: 'Import', submenu: [{ label: 'Import to Stage...' }, { label: 'Open External Library...' }] }, sep, { label: 'Revert' }, sep, { label: 'Exit' }] },
  { label: 'Edit', items: [{ label: 'Undo' }, sep, { label: 'Paste in Center' }, { label: 'Paste in Place' }, sep, { label: 'Find and Replace' }, sep, { label: 'Preferences...' }] },
  { label: 'View', items: [{ label: 'Zoom In' }] },
  { label: 'Window', items: [{ label: 'Duplicate Window' }, sep, { label: 'Toolbars', submenu: [{ label: 'Main' }, { label: 'Edit Bar' }] }, { label: 'Timeline' }] },
  { label: 'Help', items: [{ label: 'Flush Help' }, sep, { label: 'About Flush' }] },
];

describe('noDocumentCommandEnabled', () => {
  it('só New, Open, Open Recent, Open External Library, Exit, Preferences, Font Mapping, Keyboard Shortcuts, painéis e Help; Find and Replace só em closed', () => {
    for (const c of ['New...', 'Open...', 'Open Recent', 'Open External Library...', 'Exit', 'Preferences...', 'Font Mapping...', 'Keyboard Shortcuts...', 'Timeline', 'Tools', 'Library', 'Hide Panels', 'Flush Help', 'Updates...', 'About Flush']) {
      expect(noDocumentCommandEnabled(c, 'launch'), c).toBe(true);
      expect(noDocumentCommandEnabled(c, 'closed'), c).toBe(true);
    }
    for (const c of ['Close', 'Close All', 'Save', 'Save As...', 'Undo', 'Redo', 'Cut', 'Paste in Center', 'Edit Bar', 'Scene', 'Duplicate Window', 'Test Movie', 'Zoom In', 'Group']) {
      expect(noDocumentCommandEnabled(c, 'launch'), c).toBe(false);
      expect(noDocumentCommandEnabled(c, 'closed'), c).toBe(false);
    }
    expect(noDocumentCommandEnabled('Find and Replace', 'launch')).toBe(false);
    expect(noDocumentCommandEnabled('Find and Replace', 'closed')).toBe(true);
  });
});

describe('noDocumentMenus', () => {
  it('launch: separadores repetidos e das pontas caem; o pai com submenu nunca é cinza; Paste in Center vira Paste', () => {
    const r = noDocumentMenus(MENUS, 'launch');
    expect(r.menus.map((m) => m.label)).toEqual(['File', 'Edit', 'Window', 'Help']);
    const file = r.menus[0]!.items;
    expect(file.map((i) => (i === 'separator' ? '-' : i.label))).toEqual(['New...', 'Open Recent', '-', 'Save', '-', 'Import', '-', 'Exit']);
    const imp = file.find((i) => i !== 'separator' && i.label === 'Import');
    expect(imp !== 'separator' && imp?.submenu).toEqual([{ label: 'Open External Library...' }]);
    const edit = r.menus[1]!.items.map((i) => (i === 'separator' ? '-' : i.label));
    expect(edit).toEqual(['Undo', '-', 'Paste in Center', '-', 'Preferences...']);
    expect(r.labels.get('Paste in Center')).toBe('Paste');
    expect(r.disabled.has('Save')).toBe(true);
    expect(r.disabled.has('Open Recent')).toBe(false);
    expect(r.disabled.has('Import')).toBe(false);
    expect(r.disabled.has('Toolbars')).toBe(false);
    expect(r.disabled.has('Edit Bar')).toBe(false); // fora da barra curta: nem aparece
    expect(r.menus[2]!.items.map((i) => (i === 'separator' ? '-' : i.label))).toEqual(['Toolbars']); // Timeline e Duplicate Window não estão no Window ao abrir o programa
    // Help inteiro.
    expect(r.menus[3]).toBe(MENUS[4]);
  });
  it('closed: a barra completa; só o que precisa de documento fica cinza; sem rótulo trocado', () => {
    const r = noDocumentMenus(MENUS, 'closed');
    expect(r.menus.map((m) => m.label)).toEqual(['File', 'Edit', 'View', 'Window', 'Help']);
    expect([...r.disabled].sort()).toEqual(['Edit Bar', 'Duplicate Window', 'Paste in Center', 'Paste in Place', 'Revert', 'Save', 'Undo', 'Zoom In', 'Import to Stage...'].sort());
    expect(r.disabled.has('Find and Replace')).toBe(false);
    expect(r.labels.size).toBe(0);
  });
  it('LAUNCH_MENU_ITEMS: só File, Edit, Window e Help (o Commands não existe no Flush)', () => {
    expect(Object.keys(LAUNCH_MENU_ITEMS)).toEqual(['File', 'Edit', 'Window', 'Help']);
  });
});

describe('noDocumentPanel', () => {
  it('Timeline vazia, Properties em branco, Tools/Color/Info cinza, Library vazia na launch e cinza na closed, Edit Bar e abas escondidas', () => {
    const at = (p: NoDocumentPanel) => [noDocumentPanel(p, 'launch'), noDocumentPanel(p, 'closed')];
    expect(at('timeline')).toEqual(['empty', 'empty']);
    expect(at('properties')).toEqual(['blank', 'blank']);
    for (const p of ['tools', 'color', 'info', 'swatches', 'align', 'transform', 'scene', 'findReplace'] as const) expect(at(p), p).toEqual(['disabled', 'disabled']);
    expect(at('library')).toEqual(['empty', 'disabled']);
    expect(at('history')).toEqual(['empty', 'empty']);
    expect(at('editBar')).toEqual(['hidden', 'hidden']);
    expect(at('documentTabs')).toEqual(['hidden', 'hidden']);
  });
});

describe('Updates...', () => {
  it('Updates... age sem documento (programa recém-aberto e sem documentos)', () => {
    expect(noDocumentCommandEnabled('Updates...', 'launch')).toBe(true);
    expect(noDocumentCommandEnabled('Updates...', 'closed')).toBe(true);
  });
});
