import { describe, expect, it } from 'vitest';
import { SHORTCUT_GROUPS } from './shortcutCatalog';
import { FACTORY_SET_NAME, FACTORY_SHORTCUT_PREFS, FACTORY_SHORTCUT_SET, assignKey, type ShortcutPrefs, type ShortcutSet } from './shortcuts';
import {
  addShortcut,
  answerReassign,
  cancelDeleteSet,
  cancelName,
  changeShortcut,
  confirmDeleteSet,
  confirmName,
  confirmShortcutsDialog,
  deleteSetChoices,
  dialogControls,
  dismissAlert,
  escapeInPressKey,
  nameText,
  openShortcutsDialog,
  pickDeleteSet,
  pickGroup,
  pickRow,
  pickSet,
  pickTreeRow,
  pressKey,
  removeShortcut,
  shortcutTreeRows,
  startDeleteSet,
  startDuplicate,
  startRename,
  treeKey,
  type ShortcutsDialog,
} from './shortcutsDialog';

const copyOf = (name: string): ShortcutSet => ({ name, keys: FACTORY_SHORTCUT_SET.keys });
const prefs = (current = FACTORY_SET_NAME, ...names: string[]): ShortcutPrefs => ({ current, sets: names.map(copyOf) });
/** Um diálogo no conjunto "Meu" (editável) com o comando escolhido. */
function editing(id = 'Modify > Group'): ShortcutsDialog {
  let d = openShortcutsDialog(prefs('Meu', 'Meu'));
  if (id.startsWith('tool:')) return pickTreeRow(pickGroup(d, 'toolsPanel'), id);
  if (id.startsWith('Test Movie > ')) d = pickGroup(d, 'testMovieMenu');
  const path = id.replace(/^Test Movie > /, '').split(' > ');
  let open = d;
  for (let i = 1; i < path.length; i++) open = pickTreeRow(open, path.slice(0, i).join(' > '));
  return pickTreeRow(open, id);
}
const rowsOf = (d: ShortcutsDialog) => dialogControls(d).rows.map((r) => r.text);

describe('abrir', () => {
  it('abre no Drawing Menu Commands, árvore fechada, nada escolhido, +/-/Press key/Change cinza', () => {
    const d = openShortcutsDialog(FACTORY_SHORTCUT_PREFS);
    expect(d.group).toBe('drawingMenu');
    expect(d.current).toBe(FACTORY_SET_NAME);
    expect(d.selected).toBeNull();
    expect(d.pressKey).toBeNull();
    expect(d.expanded.size).toBe(0);
    expect(shortcutTreeRows(d).map((r) => r.label)).toEqual(['File', 'Edit', 'View', 'Insert', 'Modify', 'Text', 'Control', 'Window', 'Help']);
    expect(shortcutTreeRows(d).every((r) => r.kind === 'folder' && r.depth === 0 && !r.open)).toBe(true);
    expect(dialogControls(d)).toEqual({ add: false, remove: false, pressKey: false, change: false, rename: false, description: '', rows: [] });
  });

  it('os 7 grupos na ordem do original, 3 de ActionScript e Workspace Accessibility desabilitados', () => {
    expect(SHORTCUT_GROUPS.map((g) => g.label)).toEqual([
      'Actions Panel Commands', 'Debug Movie Commands', 'Drawing Menu Commands', 'Script Edit Commands', 'Test Movie Menu Commands', 'Tools Panel', 'Workspace Accessibility Commands',
    ]);
    const d = openShortcutsDialog(FACTORY_SHORTCUT_PREFS);
    for (const g of ['actionsPanel', 'debugMovie', 'scriptEdit', 'workspaceAccessibility'] as const) expect(pickGroup(d, g)).toBe(d);
    expect(pickGroup(d, 'toolsPanel').group).toBe('toolsPanel');
  });

  it('ordem: fábrica, depois alfabética ao abrir', () => {
    const d = openShortcutsDialog(prefs(FACTORY_SET_NAME, 'zeta', 'Beta', 'alfa'));
    expect(d.sets.map((s) => s.name)).toEqual([FACTORY_SET_NAME, 'alfa', 'Beta', 'zeta']);
    expect(openShortcutsDialog(prefs('Sumiu', 'x')).current).toBe(FACTORY_SET_NAME);
  });

  it('Tools Panel é lista simples; Test Movie tem a árvore dele', () => {
    const tools = shortcutTreeRows(pickGroup(openShortcutsDialog(FACTORY_SHORTCUT_PREFS), 'toolsPanel'));
    expect(tools).toHaveLength(31);
    expect(tools.every((r) => r.kind === 'command' && r.depth === 0)).toBe(true);
    expect(tools.find((r) => r.label === 'Object Drawing')?.keys).toBe('J');
    expect(tools.find((r) => r.label === 'Magnifier')?.keys).toBe('Z');
    const movie = shortcutTreeRows(pickGroup(openShortcutsDialog(FACTORY_SHORTCUT_PREFS), 'testMovieMenu'));
    expect(movie.map((r) => r.label)).toEqual(['File', 'View', 'Control']);
  });
});

describe('a árvore', () => {
  it("nó de menu abre ao clicar, sem descrição; submenu com ' >'", () => {
    let d = pickTreeRow(openShortcutsDialog(FACTORY_SHORTCUT_PREFS), 'Modify');
    expect(d.selected).toEqual({ kind: 'folder', path: 'Modify' });
    expect(dialogControls(d).description).toBe('');
    expect(dialogControls(d).add).toBe(false);
    const rows = shortcutTreeRows(d);
    expect(rows.slice(0, 5).map((r) => `${r.depth}:${r.label}`)).toEqual(['0:File', '0:Edit', '0:View', '0:Insert', '0:Modify']);
    expect(rows.find((r) => r.key === 'Modify')?.open).toBe(true);
    expect(rows.filter((r) => r.depth === 1).map((r) => r.label)).toEqual(
      ['Document...', 'Convert to Symbol...', 'Break Apart', 'Symbol >', 'Shape >', 'Combine Objects >', 'Timeline >', 'Transform >', 'Arrange >', 'Align >', 'Group', 'Ungroup'],
    );
    expect(rows.some((r) => r.key === 'Modify > Transform > Flip Vertical')).toBe(false);
    d = pickTreeRow(d, 'Modify > Transform');
    expect(shortcutTreeRows(d).some((r) => r.key === 'Modify > Transform > Flip Vertical' && r.depth === 2)).toBe(true);
    // Clicar de novo fecha.
    expect(pickTreeRow(d, 'Modify').expanded.has('Modify')).toBe(false);
    // Fechado o menu, o submenu aberto some junto.
    expect(shortcutTreeRows(pickTreeRow(d, 'Modify')).some((r) => r.depth === 2)).toBe(false);
  });

  it('comando escolhido: Description, linhas, 1ª escolhida, Press key com a tecla', () => {
    const d = pickTreeRow(pickTreeRow(openShortcutsDialog(prefs('Meu', 'Meu')), 'Window'), 'Window > Library');
    const c = dialogControls(d);
    expect(c.description).toMatch(/\.$/);
    expect(c.rows).toEqual([{ text: 'Ctrl+L', shared: false }, { text: 'F11', shared: false }]);
    expect(d.row).toBe(0);
    expect(d.pressKey).toBe('Ctrl+L');
    expect(c).toMatchObject({ add: true, remove: true, pressKey: true, change: true, rename: true });
    expect(shortcutTreeRows(d).find((r) => r.key === 'Window > Library')?.keys).toBe('Ctrl+L, F11');
    // Outra linha.
    const second = pickRow(d, 1);
    expect(second.row).toBe(1);
    expect(second.pressKey).toBe('F11');
    expect(pickRow(d, 5)).toBe(d);
  });

  it('comando sem atalho: lista vazia, Press key vazio mas pronto, Change cinza', () => {
    const d = editing('Modify > Transform > Flip Vertical');
    expect(dialogControls(d)).toMatchObject({ add: true, remove: false, pressKey: true, change: false, rows: [] });
    expect(d.row).toBeNull();
    expect(d.pressKey).toBeNull();
  });

  it('setas andam, seta para a direita abre o nó', () => {
    let d = openShortcutsDialog(FACTORY_SHORTCUT_PREFS);
    d = treeKey(d, 'Down');
    expect(d.selected).toEqual({ kind: 'folder', path: 'File' });
    d = treeKey(d, 'Down');
    expect(d.selected).toEqual({ kind: 'folder', path: 'Edit' });
    d = treeKey(d, 'Right');
    expect(d.expanded.has('Edit')).toBe(true);
    expect(treeKey(d, 'Right')).toBe(d);
    d = treeKey(d, 'Down');
    expect(d.selected).toEqual({ kind: 'command', id: 'Edit > Undo' });
    expect(d.pressKey).toBe('Ctrl+Z');
    d = treeKey(d, 'Up');
    expect(d.selected).toEqual({ kind: 'folder', path: 'Edit' });
    d = treeKey(d, 'Left');
    expect(d.expanded.has('Edit')).toBe(false);
    expect(treeKey(openShortcutsDialog(FACTORY_SHORTCUT_PREFS), 'Right').selected).toBeNull();
  });

  it('trocar de grupo fecha a árvore e solta a escolha', () => {
    const d = pickGroup(editing(), 'toolsPanel');
    expect(d.selected).toBeNull();
    expect(d.expanded.size).toBe(0);
    expect(d.pressKey).toBeNull();
  });
});

describe('Press key', () => {
  it('Esc no Press key esvazia; 2º Esc fecha', () => {
    const d = editing();
    const first = escapeInPressKey(d);
    expect(first.close).toBe(false);
    expect(first.dialog.pressKey).toBeNull();
    expect(dialogControls(first.dialog)).toMatchObject({ pressKey: false, change: false });
    // O atalho continua na lista.
    expect(rowsOf(first.dialog)).toEqual(['Ctrl+G']);
    expect(escapeInPressKey(first.dialog).close).toBe(true);
  });

  it('Enter no Press key é a tecla Enter', () => {
    const d = pressKey(editing('Control > Play'), 'Enter');
    expect(d.pressKey).toBe('Enter');
    expect(d.notice).toBeNull();
    expect(dialogControls(d).change).toBe(true);
  });

  it('letra sem Ctrl num menu: aviso needsCtrl, Change e + cinza', () => {
    for (const k of ['Q', 'Shift+Q', 'Alt+Q', '5']) {
      const d = pressKey(editing(), k);
      expect(d.notice, k).toEqual({ kind: 'needsCtrl' });
      expect(dialogControls(d), k).toMatchObject({ add: false, change: false });
      expect(changeShortcut(d, false)).toBe(d);
    }
    expect(pressKey(editing(), 'F13').notice).toBeNull();
    // Numa ferramenta qualquer tecla vale.
    expect(pressKey(editing('tool:rectangle'), '5').notice).toBeNull();
    expect(pressKey(editing('tool:rectangle'), 'Q').notice?.kind).not.toBe('needsCtrl');
  });

  it('tecla de outro comando: aviso conflict citando o 1º do catálogo; triângulo nas linhas compartilhadas', () => {
    const d = pressKey(editing('Modify > Ungroup'), 'Ctrl+B');
    expect(d.notice).toEqual({ kind: 'conflict', command: 'Break Apart' });
    expect(dialogControls(d).change).toBe(true);
    const tool = editing('tool:rectangle');
    expect(dialogControls(tool).rows).toEqual([{ text: 'R', shared: true }]);
    expect(dialogControls(editing('Modify > Group')).rows).toEqual([{ text: 'Ctrl+G', shared: false }]);
  });
});

describe('+, Change e -', () => {
  it('+ acrescenta <empty> e Change grava; - tira a linha', () => {
    let d = addShortcut(editing());
    expect(rowsOf(d)).toEqual(['Ctrl+G', '<empty>']);
    expect(d.row).toBe(1);
    expect(d.pressKey).toBe('');
    expect(dialogControls(d).change).toBe(false);
    // A árvore ainda mostra a tecla de antes mais o <empty>.
    expect(shortcutTreeRows(d).find((r) => r.key === 'Modify > Group')?.keys).toBe('Ctrl+G, <empty>');
    d = changeShortcut(pressKey(d, 'Ctrl+Shift+1'), false);
    expect(rowsOf(d)).toEqual(['Ctrl+G', 'Ctrl+Shift+1']);
    expect(shortcutTreeRows(d).find((r) => r.key === 'Modify > Group')?.keys).toBe('Ctrl+G, Ctrl+Shift+1');
    d = removeShortcut(pickRow(d, 0));
    expect(rowsOf(d)).toEqual(['Ctrl+Shift+1']);
    expect(d.row).toBe(0);
    expect(d.pressKey).toBe('Ctrl+Shift+1');
    // Tirar a única deixa o comando sem atalho.
    d = removeShortcut(d);
    expect(rowsOf(d)).toEqual([]);
    expect(d.row).toBeNull();
    expect(dialogControls(d).remove).toBe(false);
  });

  it('Change troca a tecla da linha escolhida e a árvore só muda no Change', () => {
    let d = pressKey(editing(), 'Ctrl+Shift+1');
    expect(shortcutTreeRows(d).find((r) => r.key === 'Modify > Group')?.keys).toBe('Ctrl+G');
    d = changeShortcut(d, false);
    expect(shortcutTreeRows(d).find((r) => r.key === 'Modify > Group')?.keys).toBe('Ctrl+Shift+1');
  });

  it('Change num comando sem nenhuma linha acrescenta a linha', () => {
    const d = changeShortcut(pressKey(editing('Modify > Transform > Flip Vertical'), 'Ctrl+Alt+Shift+V'), false);
    expect(rowsOf(d)).toEqual(['Ctrl+Alt+Shift+V']);
    expect(d.row).toBe(0);
  });

  it('<empty> deixado some ao trocar de comando e no OK', () => {
    const d = addShortcut(editing());
    expect(rowsOf(d)).toEqual(['Ctrl+G', '<empty>']);
    const other = pickTreeRow(d, 'Modify > Ungroup');
    expect(confirmShortcutsDialog(other).sets[0]!.keys['Modify > Group']).toEqual(['Ctrl+G']);
    expect(rowsOf(pickTreeRow(other, 'Modify > Group'))).toEqual(['Ctrl+G']);
    expect(confirmShortcutsDialog(d).sets[0]!.keys['Modify > Group']).toEqual(['Ctrl+G']);
    // Também ao trocar de grupo e de conjunto.
    expect(confirmShortcutsDialog(pickGroup(d, 'toolsPanel')).sets[0]!.keys['Modify > Group']).toEqual(['Ctrl+G']);
    const two = addShortcut(pickTreeRow(openShortcutsDialog(prefs('Meu', 'Meu', 'Outro')), 'Modify'));
    expect(two).toBeDefined();
  });

  it('Reassign? : Change com conflito abre o aviso; Cancel não muda; Reassign muda', () => {
    const base = pressKey(editing('Modify > Ungroup'), 'Ctrl+B');
    const asked = changeShortcut(base, false);
    expect(asked.reassign).toEqual({ name: 'Ctrl+B', cited: 'Break Apart' });
    expect(rowsOf(asked)).toEqual(['Ctrl+Shift+G']);
    const canceled = answerReassign(asked, false);
    expect(canceled.reassign).toBeNull();
    expect(rowsOf(canceled)).toEqual(['Ctrl+Shift+G']);
    const done = answerReassign(asked, true);
    expect(done.reassign).toBeNull();
    expect(rowsOf(done)).toEqual(['Ctrl+B']);
    const breakApart = pickTreeRow(pickTreeRow(done, 'Modify > Group'), 'Modify > Break Apart');
    expect(rowsOf(breakApart)).toEqual([]);
    expect(shortcutTreeRows(breakApart).find((r) => r.key === 'Modify > Break Apart')?.keys).toBe('');
  });

  it('Ctrl+clique no Change reatribui sem perguntar', () => {
    const d = changeShortcut(pressKey(editing('Modify > Ungroup'), 'Ctrl+B'), true);
    expect(d.reassign).toBeNull();
    expect(rowsOf(d)).toEqual(['Ctrl+B']);
    const sets = confirmShortcutsDialog(d).sets;
    expect(sets[0]!.keys['Modify > Break Apart']).toEqual([]);
  });

  it('reassign de uma ferramenta tira a tecla da outra (R do Rectangle Primitive)', () => {
    const d = changeShortcut(pressKey(editing('tool:brush'), 'R'), true);
    expect(confirmShortcutsDialog(d).sets[0]!.keys['tool:rectangle']).toEqual([]);
    expect(confirmShortcutsDialog(d).sets[0]!.keys['tool:rectanglePrimitive']).toEqual([]);
  });
});

describe('o conjunto de fábrica', () => {
  const factory = (): ShortcutsDialog => pickTreeRow(pickTreeRow(openShortcutsDialog(FACTORY_SHORTCUT_PREFS), 'Modify'), 'Modify > Group');

  it('fábrica: Rename cinza, + e Press key cinza, - e Change abrem factoryLocked', () => {
    const d = factory();
    expect(dialogControls(d)).toMatchObject({ add: false, remove: true, pressKey: false, change: true, rename: false });
    expect(d.pressKey).toBe('Ctrl+G');
    expect(startRename(d)).toBe(d);
    expect(addShortcut(d)).toBe(d);
    expect(pressKey(d, 'Q')).toBe(d);
    expect(removeShortcut(d).alert).toBe('factoryLocked');
    expect(changeShortcut(d, false).alert).toBe('factoryLocked');
    expect(changeShortcut(d, true).alert).toBe('factoryLocked');
    expect(dismissAlert(removeShortcut(d)).alert).toBeNull();
    // Nada mudou.
    expect(rowsOf(removeShortcut(d))).toEqual(['Ctrl+G']);
  });

  it('Duplicate vale para a fábrica: cópia editável vira a atual', () => {
    const d = confirmName(startDuplicate(factory()));
    expect(d.current).toBe(`${FACTORY_SET_NAME} copy`);
    expect(dialogControls(d).rename).toBe(true);
    expect(dialogControls(d).add).toBe(true);
  });
});

describe('conjuntos', () => {
  it("Duplicate sugere '<atual> copy', vira o atual e entra no fim", () => {
    const d0 = openShortcutsDialog(prefs('Meu', 'Meu', 'Zeta'));
    const dup = startDuplicate(d0);
    expect(dup.nameDialog).toEqual({ kind: 'duplicate', text: 'Meu copy' });
    const d = confirmName(dup);
    expect(d.nameDialog).toBeNull();
    expect(d.current).toBe('Meu copy');
    expect(d.sets.map((s) => s.name)).toEqual([FACTORY_SET_NAME, 'Meu', 'Zeta', 'Meu copy']);
    expect(d.sets[3]!.keys).toEqual(d.sets[1]!.keys);
    expect(d.sets[3]!.keys).not.toBe(d.sets[1]!.keys);
    // A escolhida na árvore acompanha o novo conjunto.
    expect(confirmShortcutsDialog(d).current).toBe('Meu copy');
  });

  it('Rename fica no mesmo lugar; o texto vem selecionado com o nome atual', () => {
    const d0 = openShortcutsDialog(prefs('Meu', 'Meu', 'Zeta'));
    const ren = nameText(startRename(d0), '  Novo ');
    expect(startRename(d0).nameDialog).toEqual({ kind: 'rename', text: 'Meu' });
    const d = confirmName(ren);
    expect(d.sets.map((s) => s.name)).toEqual([FACTORY_SET_NAME, 'Novo', 'Zeta']);
    expect(d.current).toBe('Novo');
    expect(cancelName(ren).nameDialog).toBeNull();
    expect(cancelName(ren).sets).toBe(ren.sets);
  });

  it('Rename e Duplicate: nome repetido abre nameExists e a janela fica; vazio não faz nada', () => {
    const d0 = openShortcutsDialog(prefs('Meu', 'Meu', 'Zeta'));
    for (const typed of ['zeta', ' ZETA ', FACTORY_SET_NAME.toLowerCase()]) {
      for (const start of [startDuplicate, startRename]) {
        const d = confirmName(nameText(start(d0), typed));
        expect(d.alert, typed).toBe('nameExists');
        expect(d.nameDialog?.text, typed).toBe(typed);
        expect(d.sets).toBe(d0.sets);
        expect(dismissAlert(d).nameDialog).not.toBeNull();
      }
    }
    for (const start of [startDuplicate, startRename]) {
      const d = confirmName(nameText(start(d0), '   '));
      expect(d.alert).toBeNull();
      expect(d.nameDialog).not.toBeNull();
      expect(d.sets).toBe(d0.sets);
    }
  });

  it('Delete Set: lista sem o de fábrica; apagar o atual no meio dá o seguinte, o último dá o novo último; sem usuário volta à fábrica', () => {
    const d0 = openShortcutsDialog(prefs('B', 'A', 'B', 'C'));
    const del = startDeleteSet(d0);
    expect(deleteSetChoices(d0)).toEqual(['A', 'B', 'C']);
    expect(del.deleteDialog).toEqual({ chosen: null });
    expect(confirmDeleteSet(del)).toBe(del);
    expect(pickDeleteSet(del, FACTORY_SET_NAME)).toBe(del);
    // Outro que não é o atual: o atual não muda.
    const other = confirmDeleteSet(pickDeleteSet(del, 'A'));
    expect(other.sets.map((s) => s.name)).toEqual([FACTORY_SET_NAME, 'B', 'C']);
    expect(other.current).toBe('B');
    expect(other.deleteDialog).toBeNull();
    // O atual, no meio: fica o que ocupava a posição (o seguinte).
    expect(confirmDeleteSet(pickDeleteSet(del, 'B')).current).toBe('C');
    // O atual, o último: o novo último.
    const last = openShortcutsDialog(prefs('C', 'A', 'B', 'C'));
    expect(confirmDeleteSet(pickDeleteSet(startDeleteSet(last), 'C')).current).toBe('B');
    // O único do usuário: volta à fábrica.
    const only = openShortcutsDialog(prefs('A', 'A'));
    const gone = confirmDeleteSet(pickDeleteSet(startDeleteSet(only), 'A'));
    expect(gone.current).toBe(FACTORY_SET_NAME);
    expect(confirmShortcutsDialog(gone)).toEqual({ current: FACTORY_SET_NAME, sets: [] });
    expect(cancelDeleteSet(del).deleteDialog).toBeNull();
  });

  it('trocar de conjunto troca os atalhos mostrados', () => {
    const custom = assignKey(copyOf('Meu'), 'Modify > Group', 0, 'Ctrl+Shift+1', false);
    const p: ShortcutPrefs = { current: FACTORY_SET_NAME, sets: [custom] };
    let d = pickTreeRow(pickTreeRow(openShortcutsDialog(p), 'Modify'), 'Modify > Group');
    expect(rowsOf(d)).toEqual(['Ctrl+G']);
    d = pickSet(d, 'Meu');
    expect(d.current).toBe('Meu');
    expect(rowsOf(d)).toEqual(['Ctrl+Shift+1']);
    expect(d.pressKey).toBe('Ctrl+Shift+1');
    expect(pickSet(d, 'Nao existe')).toBe(d);
  });

  it('Cancel não muda as prefs; OK devolve os conjuntos e o atual', () => {
    const p = prefs('Meu', 'Meu');
    const edited = changeShortcut(pressKey(editing(), 'Ctrl+Shift+1'), false);
    // O OK devolve o editado; o que se tinha antes (p) continua intacto (o App só fecha no Cancel).
    expect(confirmShortcutsDialog(edited).sets[0]!.keys['Modify > Group']).toEqual(['Ctrl+Shift+1']);
    expect(p.sets[0]!.keys['Modify > Group']).toEqual(['Ctrl+G']);
    expect(confirmShortcutsDialog(edited).current).toBe('Meu');
    expect(confirmShortcutsDialog(openShortcutsDialog(p))).toEqual(p);
    expect(FACTORY_SHORTCUT_SET.keys['Modify > Group']).toEqual(['Ctrl+G']);
  });

  it('nenhuma função muta o diálogo recebido', () => {
    const d = editing();
    const frozen = JSON.stringify([d.sets, d.row, d.pressKey, [...d.expanded]]);
    addShortcut(d);
    removeShortcut(d);
    changeShortcut(pressKey(d, 'Ctrl+Shift+1'), true);
    pickSet(d, FACTORY_SET_NAME);
    expect(JSON.stringify([d.sets, d.row, d.pressKey, [...d.expanded]])).toBe(frozen);
  });
});

describe('Export Image', () => {
  it('a árvore do Drawing mostra Ctrl+Alt+Shift+E na linha File > Export > Export Image... do conjunto de fábrica', () => {
    let d = pickTreeRow(openShortcutsDialog(FACTORY_SHORTCUT_PREFS), 'File');
    d = pickTreeRow(d, 'File > Export');
    expect(shortcutTreeRows(d).find((r) => r.key === 'File > Export > Export Image...')?.keys).toBe('Ctrl+Alt+Shift+E');
  });
});

import { hiddenShortcutIds as hiddenIds0214 } from './shortcuts';
import { UNAVAILABLE as UNAVAILABLE_0214 } from './unavailable';
import { openShortcutsDialog as open0214, pickTreeRow as pickTree0214, shortcutTreeRows as treeRows0214, shortcutGroupsShown } from './shortcutsDialog';

describe('Keyboard Shortcuts sem o que o Flush não tem', () => {
  it('árvore Drawing Menu Commands sem os itens escondidos (File sem ActionScript Settings...); shortcutGroupsShown sem Actions Panel, Debug Movie e Script Edit', () => {
    const ids = hiddenIds0214(UNAVAILABLE_0214);
    const d = open0214(FACTORY_SHORTCUT_PREFS, ids);
    expect(d.hidden).toBe(ids);
    const file = pickTree0214(d, 'File');
    const labels = treeRows0214(file).map((r) => r.label);
    expect(labels).toContain('Save');
    expect(labels).not.toContain('ActionScript Settings...');
    // O item escondido não escolhe por chave direta.
    expect(pickTree0214(d, 'File > ActionScript Settings...')).toBe(d);
    // Sem hidden o objeto é o de antes e o item aparece.
    const plain = open0214(FACTORY_SHORTCUT_PREFS);
    expect(plain.hidden).toBeUndefined();
    expect(treeRows0214(pickTree0214(plain, 'File')).map((r) => r.label)).toContain('ActionScript Settings...');
    const shown = shortcutGroupsShown(UNAVAILABLE_0214.shortcutGroups).map((g) => g.id);
    expect(shown).not.toContain('actionsPanel');
    expect(shown).not.toContain('debugMovie');
    expect(shown).not.toContain('scriptEdit');
    expect(shown).toContain('drawingMenu');
    expect(shortcutGroupsShown(new Set())).toBe(SHORTCUT_GROUPS);
  });
});
