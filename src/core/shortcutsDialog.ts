// A janela Edit > Keyboard Shortcuts como máquina de estados pura (precedente: toolSlots.ts, Customize Tools
// Panel). O diálogo trabalha numa cópia dos conjuntos: nada vale fora dele até `confirmShortcutsDialog`. Todas as funções devolvem um estado novo.

import { SHORTCUT_GROUPS, shortcutCommand, type ShortcutCommand, type ShortcutGroupId } from './shortcutCatalog';
import {
  FACTORY_SHORTCUT_SET,
  addEmptyRow,
  assignKey,
  conflictsOf,
  dropEmptyRows,
  groupNodes,
  isFactorySet,
  keyAllowed,
  removeKeyRow,
  type ShortcutPrefs,
  type ShortcutSet,
  type ShortcutTreeNode,
} from './shortcuts';

export type ShortcutsNotice = { readonly kind: 'conflict'; readonly command: string } | { readonly kind: 'needsCtrl' } | null;
export type ShortcutsAlert = 'factoryLocked' | 'nameExists' | null;

export interface ShortcutsDialog {
  /** Os conjuntos na ordem da lista (fábrica primeiro; os do usuário em ordem alfabética ao abrir; o duplicado no fim). */
  readonly sets: readonly ShortcutSet[];
  readonly current: string;
  readonly group: ShortcutGroupId;
  /** Caminhos dos nós abertos ("Modify", "Modify > Transform"). */
  readonly expanded: ReadonlySet<string>;
  readonly selected: { readonly kind: 'folder'; readonly path: string } | { readonly kind: 'command'; readonly id: string } | null;
  /** A linha escolhida na lista Shortcuts. */
  readonly row: number | null;
  /** O Press key: null = vazio e cinza; '' = "<empty>"; senão o nome da tecla apertada. */
  readonly pressKey: string | null;
  readonly notice: ShortcutsNotice;
  readonly alert: ShortcutsAlert;
  /** Reassign? aberto: a tecla e o comando citado (o escolhido é `selected`). */
  readonly reassign: { readonly name: string; readonly cited: string } | null;
  readonly nameDialog: { readonly kind: 'duplicate' | 'rename'; readonly text: string } | null;
  readonly deleteDialog: { readonly chosen: string | null } | null;
  /** Os ids que a interface esconde (hiddenShortcutIds): fora da árvore. Ausente = nada escondido (o objeto de antes). */
  readonly hidden?: ReadonlySet<string>;
}

/** Os grupos da lista Commands sem os de `hiddenGroups` (Unavailable.shortcutGroups); vazio: a constante. */
export function shortcutGroupsShown(hiddenGroups: ReadonlySet<ShortcutGroupId>): typeof SHORTCUT_GROUPS {
  return hiddenGroups.size === 0 ? SHORTCUT_GROUPS : SHORTCUT_GROUPS.filter((g) => !hiddenGroups.has(g.id));
}

const byName = (a: ShortcutSet, b: ShortcutSet) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
const lastName = (c: ShortcutCommand): string => c.path[c.path.length - 1]!;

/** Abre sempre no Drawing Menu Commands, com a árvore toda fechada e nada escolhido. */
export function openShortcutsDialog(prefs: ShortcutPrefs, hidden?: ReadonlySet<string>): ShortcutsDialog {
  const user = [...prefs.sets].sort(byName);
  const sets = [FACTORY_SHORTCUT_SET, ...user];
  return {
    sets,
    current: sets.some((s) => s.name === prefs.current) ? prefs.current : FACTORY_SHORTCUT_SET.name,
    group: 'drawingMenu',
    expanded: new Set(),
    selected: null,
    row: null,
    pressKey: null,
    notice: null,
    alert: null,
    reassign: null,
    nameDialog: null,
    deleteDialog: null,
    ...(hidden !== undefined && hidden.size > 0 ? { hidden } : {}),
  };
}

const currentSet = (d: ShortcutsDialog): ShortcutSet => d.sets.find((s) => s.name === d.current) ?? FACTORY_SHORTCUT_SET;
const keysOfCommand = (d: ShortcutsDialog, id: string): readonly string[] => currentSet(d).keys[id] ?? [];
const selectedCommand = (d: ShortcutsDialog): ShortcutCommand | undefined => (d.selected?.kind === 'command' ? shortcutCommand(d.selected.id) : undefined);

const replaceSet = (d: ShortcutsDialog, set: ShortcutSet): ShortcutsDialog => ({ ...d, sets: d.sets.map((s) => (s.name === set.name ? set : s)) });

/** Uma linha "<empty>" deixada sem tecla some ao sair do comando, do grupo ou do conjunto e no OK (defeito do original não copiado, decisão 7). */
function dropEmpty(d: ShortcutsDialog): ShortcutsDialog {
  return replaceSet(d, dropEmptyRows(currentSet(d)));
}

/** A linha escolhida e o Press key de um comando recém-escolhido: a 1ª tecla, ou vazio e cinza sem atalho. */
function reselect(d: ShortcutsDialog): ShortcutsDialog {
  const cmd = selectedCommand(d);
  if (!cmd) return { ...d, row: null, pressKey: null, notice: null };
  const keys = keysOfCommand(d, cmd.id);
  return { ...d, row: keys.length > 0 ? 0 : null, pressKey: keys.length > 0 ? keys[0]! : null, notice: null };
}

// ---------- A árvore ----------

const pathParts = (n: ShortcutTreeNode): readonly string[] => (n.kind === 'folder' ? n.key.split(' > ') : n.command!.path);

/** As linhas visíveis: um nó só aparece com todos os menus acima abertos. */
function visibleNodes(d: ShortcutsDialog): readonly ShortcutTreeNode[] {
  return groupNodes(d.group, d.hidden).filter((n) => {
    const parts = pathParts(n);
    for (let i = 1; i < parts.length; i++) if (!d.expanded.has(parts.slice(0, i).join(' > '))) return false;
    return true;
  });
}

const keysText = (keys: readonly string[]): string => keys.map((k) => (k === '' ? '<empty>' : k)).join(', ');

export function shortcutTreeRows(d: ShortcutsDialog): readonly { readonly depth: number; readonly kind: 'folder' | 'command'; readonly key: string; readonly label: string; readonly keys: string; readonly open?: boolean }[] {
  const set = currentSet(d);
  return visibleNodes(d).map((n) =>
    n.kind === 'folder'
      ? { depth: n.depth, kind: n.kind, key: n.key, label: n.label, keys: '', open: d.expanded.has(n.key) }
      : { depth: n.depth, kind: n.kind, key: n.key, label: n.label, keys: keysText(set.keys[n.command!.id] ?? []) },
  );
}

export function dialogControls(d: ShortcutsDialog): {
  readonly add: boolean;
  readonly remove: boolean;
  readonly pressKey: boolean;
  readonly change: boolean;
  readonly rename: boolean;
  readonly description: string;
  readonly rows: readonly { readonly text: string; readonly shared: boolean }[];
} {
  const set = currentSet(d);
  const cmd = selectedCommand(d);
  const factory = isFactorySet(set);
  const keys = cmd ? (set.keys[cmd.id] ?? []) : [];
  const needsCtrl = d.notice?.kind === 'needsCtrl';
  return {
    add: !!cmd && !factory && !needsCtrl,
    remove: !!cmd && keys.length > 0,
    pressKey: !!cmd && !factory && (d.pressKey !== null || keys.length === 0),
    change: !!cmd && d.pressKey !== null && d.pressKey !== '' && !needsCtrl,
    rename: !factory,
    description: cmd?.description ?? '',
    rows: cmd ? keys.map((k) => ({ text: k === '' ? '<empty>' : k, shared: k !== '' && conflictsOf(set, cmd.id, k).length > 0 })) : [],
  };
}

export function pickSet(d: ShortcutsDialog, name: string): ShortcutsDialog {
  if (!d.sets.some((s) => s.name === name) || name === d.current) return d;
  return reselect({ ...dropEmpty(d), current: name, alert: null, reassign: null });
}

export function pickGroup(d: ShortcutsDialog, group: ShortcutGroupId): ShortcutsDialog {
  if (!SHORTCUT_GROUPS.find((g) => g.id === group)?.enabled) return d;
  return { ...dropEmpty(d), group, expanded: new Set(), selected: null, row: null, pressKey: null, notice: null };
}

function selectNode(d: ShortcutsDialog, node: ShortcutTreeNode): ShortcutsDialog {
  const left = dropEmpty(d);
  if (node.kind === 'folder') return { ...left, selected: { kind: 'folder', path: node.key }, row: null, pressKey: null, notice: null };
  return reselect({ ...left, selected: { kind: 'command', id: node.command!.id } });
}

/** Nó: escolhe e abre ou fecha; comando: escolhe, com a 1ª linha e a tecla dela no Press key. */
export function pickTreeRow(d: ShortcutsDialog, key: string): ShortcutsDialog {
  const node = groupNodes(d.group, d.hidden).find((n) => n.key === key);
  if (!node) return d;
  const next = selectNode(d, node);
  if (node.kind !== 'folder') return next;
  const expanded = new Set(next.expanded);
  if (expanded.has(key)) expanded.delete(key);
  else expanded.add(key);
  return { ...next, expanded };
}

/** Setas: cima e baixo andam pelas linhas visíveis; direita abre o nó, esquerda fecha. */
export function treeKey(d: ShortcutsDialog, key: 'Up' | 'Down' | 'Right' | 'Left'): ShortcutsDialog {
  const nodes = visibleNodes(d);
  const selectedKey = d.selected?.kind === 'folder' ? d.selected.path : d.selected?.id;
  const at = nodes.findIndex((n) => n.key === selectedKey);
  if (key === 'Up' || key === 'Down') {
    if (nodes.length === 0) return d;
    const to = at < 0 ? (key === 'Down' ? 0 : nodes.length - 1) : at + (key === 'Down' ? 1 : -1);
    const node = nodes[to];
    return node ? selectNode(d, node) : d;
  }
  const node = nodes[at];
  if (!node || node.kind !== 'folder') return d;
  const open = d.expanded.has(node.key);
  if (key === 'Right' && open) return d;
  if (key === 'Left' && !open) return d;
  const expanded = new Set(d.expanded);
  if (key === 'Right') expanded.add(node.key);
  else expanded.delete(node.key);
  return { ...d, expanded };
}

export function pickRow(d: ShortcutsDialog, row: number): ShortcutsDialog {
  const cmd = selectedCommand(d);
  const keys = cmd ? keysOfCommand(d, cmd.id) : [];
  if (!cmd || row < 0 || row >= keys.length) return d;
  return { ...d, row, pressKey: keys[row]!, notice: null };
}

// ---------- Teclar, trocar, acrescentar e tirar ----------

/** A tecla apertada no Press key; o aviso é ao vivo (letra sem Ctrl num menu, ou tecla de outro comando). */
export function pressKey(d: ShortcutsDialog, name: string): ShortcutsDialog {
  const cmd = selectedCommand(d);
  if (!cmd || isFactorySet(currentSet(d))) return d;
  if (!keyAllowed(cmd, name)) return { ...d, pressKey: name, notice: { kind: 'needsCtrl' } };
  const other = conflictsOf(currentSet(d), cmd.id, name)[0];
  return { ...d, pressKey: name, notice: other ? { kind: 'conflict', command: lastName(other) } : null };
}

/** Esc no Press key só esvazia e acinzenta o campo; com ele já vazio, o Esc seguinte fecha a janela como Cancel (decisão 7). */
export function escapeInPressKey(d: ShortcutsDialog): { readonly dialog: ShortcutsDialog; readonly close: boolean } {
  if (d.pressKey === null) return { dialog: d, close: true };
  return { dialog: { ...d, pressKey: null, notice: null }, close: false };
}

/** O + : uma linha "<empty>" no fim e "<empty>" no Press key. De fábrica o botão é cinza: nada. */
export function addShortcut(d: ShortcutsDialog): ShortcutsDialog {
  const cmd = selectedCommand(d);
  const set = currentSet(d);
  if (!cmd || isFactorySet(set) || d.notice?.kind === 'needsCtrl') return d;
  const keys = set.keys[cmd.id] ?? [];
  const existing = keys.indexOf('');
  if (existing >= 0) return { ...d, row: existing, pressKey: '', notice: null };
  return { ...replaceSet(d, addEmptyRow(set, cmd.id)), row: keys.length, pressKey: '', notice: null };
}

/** O - : tira a linha escolhida (a única deixa o comando sem atalho). De fábrica abre o alerta. */
export function removeShortcut(d: ShortcutsDialog): ShortcutsDialog {
  const cmd = selectedCommand(d);
  const set = currentSet(d);
  if (!cmd) return d;
  const keys = set.keys[cmd.id] ?? [];
  if (keys.length === 0) return d;
  if (isFactorySet(set)) return { ...d, alert: 'factoryLocked' };
  const row = d.row ?? keys.length - 1;
  const next = replaceSet(d, removeKeyRow(set, cmd.id, row));
  const left = keysOfCommand(next, cmd.id);
  const to = left.length === 0 ? null : Math.min(row, left.length - 1);
  return { ...next, row: to, pressKey: to === null ? null : left[to]!, notice: null };
}

function applyChange(d: ShortcutsDialog, cmd: ShortcutCommand, name: string, reassign: boolean): ShortcutsDialog {
  const set = currentSet(d);
  const keys = set.keys[cmd.id] ?? [];
  const row = d.row ?? keys.length;
  const next = replaceSet(d, assignKey(set, cmd.id, row, name, reassign));
  return { ...next, row: Math.min(row, keysOfCommand(next, cmd.id).length - 1), pressKey: name, notice: null, reassign: null };
}

/** O Change: grava a tecla na linha escolhida. De fábrica abre o alerta; com conflito abre o Reassign?, salvo Ctrl+clique, que reatribui direto. */
export function changeShortcut(d: ShortcutsDialog, ctrlClick: boolean): ShortcutsDialog {
  const cmd = selectedCommand(d);
  const set = currentSet(d);
  if (!cmd || d.pressKey === null || d.pressKey === '' || d.notice?.kind === 'needsCtrl') return d;
  if (isFactorySet(set)) return { ...d, alert: 'factoryLocked' };
  const others = conflictsOf(set, cmd.id, d.pressKey);
  if (others.length > 0 && !ctrlClick) return { ...d, reassign: { name: d.pressKey, cited: lastName(others[0]!) } };
  return applyChange(d, cmd, d.pressKey, others.length > 0);
}

/** Reassign? : Reassign dá a tecla ao escolhido e a tira de todos os outros do escopo; Cancel não muda nada. */
export function answerReassign(d: ShortcutsDialog, reassign: boolean): ShortcutsDialog {
  const cmd = selectedCommand(d);
  if (!d.reassign) return d;
  if (!reassign || !cmd) return { ...d, reassign: null };
  return applyChange(d, cmd, d.reassign.name, true);
}

export function dismissAlert(d: ShortcutsDialog): ShortcutsDialog {
  return { ...d, alert: null };
}

// ---------- Conjuntos ----------

export function startDuplicate(d: ShortcutsDialog): ShortcutsDialog {
  return { ...d, nameDialog: { kind: 'duplicate', text: `${d.current} copy` } };
}

export function startRename(d: ShortcutsDialog): ShortcutsDialog {
  return isFactorySet(currentSet(d)) ? d : { ...d, nameDialog: { kind: 'rename', text: d.current } };
}

export function nameText(d: ShortcutsDialog, text: string): ShortcutsDialog {
  return d.nameDialog ? { ...d, nameDialog: { ...d.nameDialog, text } } : d;
}

/** Vazio: nada; repetido (sem diferenciar maiúsculas, com o texto aparado): alerta e a janela de nome fica; senão cria ou renomeia. */
export function confirmName(d: ShortcutsDialog): ShortcutsDialog {
  if (!d.nameDialog) return d;
  const name = d.nameDialog.text.trim();
  if (name === '') return d;
  if (d.sets.some((s) => s.name.trim().toLowerCase() === name.toLowerCase())) return { ...d, alert: 'nameExists' };
  const left = dropEmpty(d);
  const set = currentSet(left);
  if (d.nameDialog.kind === 'rename') {
    if (isFactorySet(set)) return { ...left, nameDialog: null };
    return { ...left, sets: left.sets.map((s) => (s.name === set.name ? { ...s, name } : s)), current: name, nameDialog: null };
  }
  const copy: ShortcutSet = { name, keys: Object.fromEntries(Object.entries(set.keys).map(([id, keys]) => [id, [...keys]])) };
  return reselect({ ...left, sets: [...left.sets, copy], current: name, nameDialog: null });
}

export function cancelName(d: ShortcutsDialog): ShortcutsDialog {
  return { ...d, nameDialog: null };
}

export function startDeleteSet(d: ShortcutsDialog): ShortcutsDialog {
  return { ...d, deleteDialog: { chosen: null } };
}

/** A lista do Delete Set: sem o de fábrica, na ordem da lista. */
export function deleteSetChoices(d: ShortcutsDialog): readonly string[] {
  return d.sets.filter((s) => !isFactorySet(s)).map((s) => s.name);
}

export function pickDeleteSet(d: ShortcutsDialog, name: string): ShortcutsDialog {
  return d.deleteDialog && deleteSetChoices(d).includes(name) ? { ...d, deleteDialog: { chosen: name } } : d;
}

/** Delete apaga sem confirmar e fecha; apagado o atual, vira atual o que ficou na mesma posição (ou o último). */
export function confirmDeleteSet(d: ShortcutsDialog): ShortcutsDialog {
  const chosen = d.deleteDialog?.chosen;
  if (!chosen) return d;
  const at = d.sets.findIndex((s) => s.name === chosen);
  if (at < 0) return { ...d, deleteDialog: null };
  const sets = d.sets.filter((_, i) => i !== at);
  const next = { ...d, sets, deleteDialog: null };
  if (chosen !== d.current) return next;
  return reselect({ ...next, current: sets[Math.min(at, sets.length - 1)]!.name });
}

export function cancelDeleteSet(d: ShortcutsDialog): ShortcutsDialog {
  return { ...d, deleteDialog: null };
}

/** OK: os conjuntos do usuário sem linhas vazias e o atual. Cancel e Esc não chamam nada (o App só fecha). */
export function confirmShortcutsDialog(d: ShortcutsDialog): ShortcutPrefs {
  return { current: d.current, sets: d.sets.filter((s) => !isFactorySet(s)).map((s) => dropEmptyRows(s)) };
}
