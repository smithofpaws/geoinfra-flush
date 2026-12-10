import { describe, expect, it } from 'vitest';
import { ALL_TOOLS } from './tools';
import { SHORTCUT_COMMANDS } from './shortcutCatalog';
import { FACTORY_SHORTCUT_SET, type ShortcutSet } from './shortcuts';
import { HELP_NOT_AVAILABLE, HELP_PANEL_OPENERS, filterHelp, helpPage, helpPanelAnchor, type HelpInput, type HelpMenuEntry, type HelpRow } from './help';

const sep = 'separator' as const;
const menus = [
  {
    label: 'Modify',
    items: [
      { label: 'Group', shortcut: 'Ctrl+G' },
      { label: 'Ungroup', shortcut: 'Ctrl+Shift+G' },
      sep,
      { label: 'Arrange', submenu: [{ label: 'Bring to Front', shortcut: 'Ctrl+Shift+Up' }, { label: 'Lock' }] as HelpMenuEntry[] },
    ] as HelpMenuEntry[],
  },
  {
    label: 'View',
    items: [{ label: 'Go to', submenu: true }, { label: 'Hide Edges', shortcut: 'Ctrl+H' }] as HelpMenuEntry[],
  },
  { label: 'Window', items: [{ label: 'Actions', shortcut: 'F9', disabled: true }, { label: 'Workspace', submenu: true }] as HelpMenuEntry[] },
  { label: 'File', items: [{ label: 'Open Recent', submenu: true }] as HelpMenuEntry[] },
];
const input = (set: ShortcutSet = FACTORY_SHORTCUT_SET): HelpInput => ({
  menus,
  panels: [
    { panel: 'color', items: [{ label: 'RGB' }, sep, { label: 'Help' }, { label: 'Close' }] },
    { panel: 'findReplace', items: [{ label: 'Help' }] },
    { panel: 'motionEditor', items: [{ label: 'Help' }] },
  ],
  set,
});
const rowsOf = (id: string, i = input()): readonly HelpRow[] => helpPage(i).sections.find((s) => s.id === id)!.rows;
const row = (id: string, key: string, i = input()): HelpRow => rowsOf(id, i).find((r) => r.key === key)!;
const shortcutsOf = (id: string): readonly string[] => (FACTORY_SHORTCUT_SET.keys[id] ?? []).filter((k) => k !== '');

describe('helpPage', () => {
  it('a seção Tools tem toda ferramenta de ALL_TOOLS, na ordem, com as teclas do conjunto e available = inScope', () => {
    const rows = rowsOf('tools');
    const listed = ALL_TOOLS;
    expect(rows.map((r) => r.key)).toEqual(listed.map((t) => `tool:${t.id}`));
    expect(rows.map((r) => r.label)).toEqual(listed.map((t) => t.label));
    expect(rows.map((r) => r.available)).toEqual(listed.map((t) => t.inScope));
    expect(row('tools', 'tool:selection').shortcuts).toEqual(['V']);
    expect(row('tools', 'tool:selection').description).toBeTruthy();
    expect(row('tools', 'tool:deco').available).toBe(false);
  });

  it('menus: pastas, submenus fixos e dinâmicos, teclas e descrição do catálogo, disabled vira indisponível', () => {
    const page = helpPage(input());
    expect(page.sections.map((s) => s.id)).toEqual(['tools', 'menu-modify', 'menu-view', 'menu-window', 'menu-file', 'panel-color', 'panel-findReplace', 'panel-motionEditor']);
    const modify = rowsOf('menu-modify');
    expect(modify.map((r) => [r.key, r.kind, r.depth, r.parent])).toEqual([
      ['menu:Modify > Group', 'item', 0, undefined],
      ['menu:Modify > Ungroup', 'item', 0, undefined],
      ['menu:Modify > Arrange', 'folder', 0, undefined],
      ['menu:Modify > Arrange > Bring to Front', 'item', 1, 'menu:Modify > Arrange'],
      ['menu:Modify > Arrange > Lock', 'item', 1, 'menu:Modify > Arrange'],
    ]);
    expect(row('menu-modify', 'menu:Modify > Group').shortcuts).toEqual(['Ctrl+G']);
    expect(row('menu-modify', 'menu:Modify > Group').description).toBeTruthy();
    expect(modify.filter((r) => r.kind === 'folder').every((r) => r.shortcuts.length === 0 && r.available)).toBe(true);
    // Submenu montado pelo AppBar: os filhos vêm do catálogo.
    expect(rowsOf('menu-view').filter((r) => r.parent === 'menu:View > Go to').map((r) => r.label)).toEqual(['First', 'Previous', 'Next', 'Last']);
    expect(row('menu-view', 'menu:View > Go to > First').shortcuts).toEqual(['Home']);
    expect(rowsOf('menu-window').filter((r) => r.parent === 'menu:Window > Workspace').length).toBeGreaterThanOrEqual(8);
    // Open Recent: pasta sem filhos.
    expect(rowsOf('menu-file').map((r) => r.kind)).toEqual(['folder']);
    expect(row('menu-window', 'menu:Window > Actions').available).toBe(false);
    // As teclas de fábrica do conjunto, não o texto de MenuEntry.shortcut.
    expect(row('menu-view', 'menu:View > Hide Edges').shortcuts).toEqual(shortcutsOf('View > Hide Edges'));
  });

  it('os atalhos vêm do conjunto: um conjunto com Modify > Group em Ctrl+Alt+G mostra Ctrl+Alt+G e o nome do conjunto', () => {
    const set: ShortcutSet = { name: 'Meu conjunto', keys: { ...FACTORY_SHORTCUT_SET.keys, 'Modify > Group': ['Ctrl+Alt+G', ''] } };
    const page = helpPage(input(set));
    expect(row('menu-modify', 'menu:Modify > Group', input(set)).shortcuts).toEqual(['Ctrl+Alt+G']);
    expect(page.setName).toBe('Meu conjunto');
    expect(page.intro).toContain('Keyboard shortcuts: Meu conjunto.');
  });

  it('painéis: título, abridor com as teclas, inerte e itens sem atalho', () => {
    const sections = helpPage(input()).sections;
    const color = sections.find((s) => s.id === 'panel-color')!;
    expect(color.title).toBe('Color panel');
    expect(color.opener).toEqual({ path: 'Window > Color', shortcuts: shortcutsOf('Window > Color') });
    expect(color.rows.map((r) => r.label)).toEqual(['RGB', 'Help', 'Close']);
    expect(color.rows.every((r) => r.available && r.shortcuts.length === 0)).toBe(true);
    expect(sections.find((s) => s.id === 'panel-findReplace')!.title).toBe('Find and Replace panel');
    const inert = sections.find((s) => s.id === 'panel-motionEditor')!;
    expect(inert.available).toBe(false);
    expect(inert.opener).toBeNull();
    expect(inert.rows.every((r) => !r.available)).toBe(true);
  });

  it('todo abridor de painel é um comando do catálogo', () => {
    for (const path of Object.values(HELP_PANEL_OPENERS)) expect(SHORTCUT_COMMANDS.some((c) => c.id === path), path).toBe(true);
  });

  it('helpPanelAnchor: fixos, library-N e extlib-N', () => {
    expect(helpPanelAnchor('swatches')).toBe('panel-swatches');
    expect(helpPanelAnchor('findReplace')).toBe('panel-findReplace');
    expect(helpPanelAnchor('library-2')).toBe('panel-library');
    expect(helpPanelAnchor('extlib-1')).toBe('panel-library');
  });
});

describe('filterHelp', () => {
  const page = helpPage(input());
  const keysOfResult = (q: string) => filterHelp(page, q).sections.flatMap((s) => s.rows.map((r) => r.key));

  it('filterHelp: vazio e só espaços são sem filtro', () => {
    for (const q of ['', '   ']) {
      const r = filterHelp(page, q);
      expect(r.query).toBe('');
      expect(r.sections).toBe(page.sections);
      expect(r.message).toBeNull();
      expect(r.matches).toBe(page.sections.reduce((n, s) => n + s.rows.filter((x) => x.kind === 'item').length, 0));
    }
  });

  it('filterHelp: sem diferenciar maiúsculas', () => {
    expect(keysOfResult('GROUP')).toEqual(keysOfResult('group'));
    expect(keysOfResult('group')).toContain('menu:Modify > Group');
  });

  it('filterHelp: o atalho Ctrl+G acha Group e não Ungroup (Ctrl+Shift+G)', () => {
    const keys = keysOfResult('Ctrl+G');
    expect(keys).toContain('menu:Modify > Group');
    expect(keys).not.toContain('menu:Modify > Ungroup');
  });

  it('filterHelp: item fora do escopo, pelo nome e pela marca', () => {
    const r = filterHelp(page, 'deco');
    const deco = r.sections.flatMap((s) => s.rows).find((x) => x.key === 'tool:deco')!;
    expect(deco.available).toBe(false);
    expect(keysOfResult(HELP_NOT_AVAILABLE.toLowerCase())).toContain('tool:rotate3d');
  });

  it('filterHelp: item que combina leva as pastas acima; pasta que combina leva os filhos; seção que combina fica inteira', () => {
    expect(keysOfResult('bring to front')).toEqual(['menu:Modify > Arrange', 'menu:Modify > Arrange > Bring to Front']);
    expect(keysOfResult('arrange')).toEqual(['menu:Modify > Arrange', 'menu:Modify > Arrange > Bring to Front', 'menu:Modify > Arrange > Lock']);
    const whole = filterHelp(page, 'Find and Replace panel');
    expect(whole.sections.map((s) => s.id)).toEqual(['panel-findReplace']);
    expect(whole.sections[0]!.rows).toEqual(page.sections.find((s) => s.id === 'panel-findReplace')!.rows);
  });

  it('filterHelp: nada combina', () => {
    const r = filterHelp(page, '  zzqx ');
    expect(r).toEqual({ query: 'zzqx', sections: [], matches: 0, message: 'No topics match "zzqx".' });
  });

  it('filterHelp: não muta a página', () => {
    const before = JSON.stringify(page);
    filterHelp(page, 'group');
    expect(JSON.stringify(page)).toBe(before);
  });
});
