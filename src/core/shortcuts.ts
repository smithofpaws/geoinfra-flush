// Atalhos de teclado: o nome da tecla como o original escreve, os conjuntos de atalhos, a consulta
// tecla -> comandos por escopo, o conflito e o Reassign, o arquivo de preferências e a página do Export Set as HTML. Puro: o catálogo dos
// comandos vive em shortcutCatalog.ts e a janela como máquina de estados em shortcutsDialog.ts.

import { ALL_TOOLS, type ToolId } from './tools';
import {
  SHORTCUT_COMMANDS,
  SHORTCUT_GROUPS,
  commandsOfGroup,
  scopeOfGroup,
  shortcutCommand,
  type ShortcutCommand,
  type ShortcutGroupId,
  type ShortcutScope,
} from './shortcutCatalog';
import { APP_NAME } from './packaging';
import type { Unavailable } from './unavailable';

/** O que o App sabe do keydown (sem DOM). */
export interface KeyStroke {
  readonly key: string;
  readonly code: string;
  readonly ctrl: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
  readonly meta?: boolean;
}

const NAMED_KEYS: Readonly<Record<string, string>> = {
  Enter: 'Enter', Backspace: 'Backspace', Delete: 'Delete', Insert: 'Insert', Home: 'Home', End: 'End', PageUp: 'Page Up', PageDown: 'Page Down',
  ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Clear: 'Clear', ' ': 'Spacebar',
};
/** A forma de cima de cada tecla de pontuação volta à de baixo (a do original nomeia pela tecla, não pelo caractere). */
const UNSHIFTED: Readonly<Record<string, string>> = { '?': '/', '<': ',', '>': '.', ':': ';', '"': "'", '+': '=', _: '-', '{': '[', '}': ']', '|': '\\', '~': '`' };
const PUNCTUATION = new Set(['/', ',', '.', ';', "'", '=', '-', '[', ']', '\\', '`']);
const CODE_PUNCTUATION: Readonly<Record<string, string>> = {
  Slash: '/', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Equal: '=', Minus: '-', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Backquote: '`', IntlRo: '/',
};
const NUMPAD_CODES: Readonly<Record<string, string>> = { NumpadAdd: '=', NumpadSubtract: '-', NumpadDecimal: '.', NumpadDivide: '/', NumpadEnter: 'Enter' };

/**
 * "Ctrl+Alt+Shift+Tecla" como o original escreve. Letras e dígitos pelo `code` (vale com Alt e Shift); F1 a F24, Enter, Backspace,
 * Delete, Insert, Home, End, Page Up, Page Down, Up, Down, Left, Right, Clear e Spacebar pelo `key`; pontuação pelo `key` (a forma de cima volta à de baixo) e
 * pelo `code` quando o `key` não é um caractere (Dead). O numérico tem o nome das teclas principais. null: só modificadores, Escape, Tab, Meta ou tecla sem nome.
 */
export function keyName(s: KeyStroke): string | null {
  if (s.meta) return null;
  const base = baseKeyName(s);
  if (base === null) return null;
  return `${s.ctrl ? 'Ctrl+' : ''}${s.alt ? 'Alt+' : ''}${s.shift ? 'Shift+' : ''}${base}`;
}

function baseKeyName(s: KeyStroke): string | null {
  const numpad = /^Numpad(\d)$/.exec(s.code);
  if (numpad) return numpad[1]!;
  const numpadPunct = NUMPAD_CODES[s.code];
  if (numpadPunct) return numpadPunct;
  const letter = /^Key([A-Z])$/.exec(s.code);
  if (letter) return letter[1]!;
  const digit = /^Digit(\d)$/.exec(s.code);
  if (digit) return digit[1]!;
  if (/^F([1-9]|1\d|2[0-4])$/.test(s.key)) return s.key;
  const named = NAMED_KEYS[s.key];
  if (named) return named;
  if (s.key.length === 1) {
    const unshifted = UNSHIFTED[s.key] ?? s.key;
    if (PUNCTUATION.has(unshifted)) return unshifted;
    // Evento sem `code` (sintético): letra e número pelo `key`.
    if (s.code === '' && /^[a-zA-Z0-9]$/.test(s.key)) return s.key.toUpperCase();
  }
  return CODE_PUNCTUATION[s.code] ?? null;
}

// ---------- Conjuntos ----------

/** Teclas de cada comando, inclusive '' (= "<empty>", só dentro da janela). Ausente = sem atalho. */
export type ShortcutKeys = Readonly<Record<string, readonly string[]>>;
export interface ShortcutSet {
  readonly name: string;
  readonly keys: ShortcutKeys;
}

/** O original dá a marca ao conjunto de fábrica; o Flush usa outro nome (decisão). */
export const FACTORY_SET_NAME = `${APP_NAME} Standard`;

/** Congelado; keys = as teclas de fábrica de cada comando do catálogo (explícitas, também as vazias). */
export const FACTORY_SHORTCUT_SET: ShortcutSet = Object.freeze({
  name: FACTORY_SET_NAME,
  keys: Object.freeze(Object.fromEntries(SHORTCUT_COMMANDS.map((c) => [c.id, Object.freeze([...c.factory])]))),
});

/** O conjunto de fábrica não se muda, não se renomeia e não se apaga. */
export function isFactorySet(set: ShortcutSet): boolean {
  return set.name === FACTORY_SET_NAME;
}

const keysOf = (set: ShortcutSet, id: string): readonly string[] => set.keys[id] ?? [];

// ---------- O arquivo ----------

/** O que o programa lembra: o nome do atual e os conjuntos do usuário (nunca o de fábrica). */
export interface ShortcutPrefs {
  readonly current: string;
  readonly sets: readonly ShortcutSet[];
}
export const FACTORY_SHORTCUT_PREFS: ShortcutPrefs = Object.freeze({ current: FACTORY_SET_NAME, sets: Object.freeze([]) });
export const SHORTCUTS_FILE_VERSION = 1;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Lê as teclas de um conjunto: id desconhecido some, '' some, comando que o arquivo não tem recebe as teclas de fábrica (comando novo). */
function readKeys(raw: unknown): ShortcutKeys {
  const file = isRecord(raw) ? raw : {};
  return Object.fromEntries(
    SHORTCUT_COMMANDS.map((c) => {
      const v = file[c.id];
      const keys = Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string' && k !== '') : c.factory;
      return [c.id, [...keys]];
    }),
  );
}

/** JSON { version, current, sets: [{ name, keys }] }. Inválido, de outra versão ou null → fábrica; o atual que não existe → fábrica. */
export function parseShortcutPrefs(text: string | null): ShortcutPrefs {
  if (text === null) return FACTORY_SHORTCUT_PREFS;
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return FACTORY_SHORTCUT_PREFS;
  }
  if (!isRecord(data) || data.version !== SHORTCUTS_FILE_VERSION || typeof data.current !== 'string' || !Array.isArray(data.sets)) return FACTORY_SHORTCUT_PREFS;
  const sets: ShortcutSet[] = [];
  const seen = new Set<string>([FACTORY_SET_NAME.toLowerCase()]);
  for (const s of data.sets) {
    if (!isRecord(s) || typeof s.name !== 'string' || s.name.trim() === '' || seen.has(s.name.trim().toLowerCase())) continue;
    seen.add(s.name.trim().toLowerCase());
    sets.push({ name: s.name, keys: readKeys(s.keys) });
  }
  const current = data.current === FACTORY_SET_NAME || sets.some((s) => s.name === data.current) ? data.current : FACTORY_SET_NAME;
  return { current, sets };
}

export function serializeShortcutPrefs(p: ShortcutPrefs): string {
  const sets = p.sets.map((s) => ({ name: s.name, keys: Object.fromEntries(SHORTCUT_COMMANDS.map((c) => [c.id, [...keysOf(s, c.id)]])) }));
  return JSON.stringify({ version: SHORTCUTS_FILE_VERSION, current: p.current, sets }, null, 1);
}

export function activeShortcutSet(p: ShortcutPrefs): ShortcutSet {
  return p.current === FACTORY_SET_NAME ? FACTORY_SHORTCUT_SET : (p.sets.find((s) => s.name === p.current) ?? FACTORY_SHORTCUT_SET);
}

// ---------- Consultas ----------

/** Os comandos que têm a tecla no escopo, na ordem do catálogo (vários só com ferramentas, ou no conjunto de fábrica). */
export function commandsForKey(set: ShortcutSet, scope: ShortcutScope, name: string, hidden?: ReadonlySet<string>): readonly ShortcutCommand[] {
  if (name === '') return [];
  // `hidden` (hiddenShortcutIds) tira os comandos que a interface esconde, mesmo com tecla dada a eles no conjunto do usuário.
  return SHORTCUT_COMMANDS.filter((c) => scopeOfGroup(c.group) === scope && keysOf(set, c.id).includes(name) && !hidden?.has(c.id));
}

/** `tool:<id>` das ferramentas de u.tools e os comandos de menu do Drawing Menu cuja ação tem o rótulo em u.menuItems. */
export function hiddenShortcutIds(u: Pick<Unavailable, 'tools' | 'menuItems'>): ReadonlySet<string> {
  const ids = new Set<string>([...u.tools].map((t) => `tool:${t}`));
  for (const c of commandsOfGroup('drawingMenu')) if (c.action.kind === 'menu' && u.menuItems.has(c.action.label)) ids.add(c.id);
  return ids;
}

/** A 1ª tecla do comando (o texto do menu e o "(Tecla)" do Tools); undefined sem atalho. */
export function shortcutText(set: ShortcutSet, id: string): string | undefined {
  return keysOf(set, id).find((k) => k !== '');
}

/** Todas as teclas do comando no conjunto, sem as linhas vazias ('' do Keyboard Shortcuts); [] sem atalho. */
export function shortcutKeys(set: ShortcutSet, id: string): readonly string[] {
  return keysOf(set, id).filter((k) => k !== '');
}

export function toolShortcutText(set: ShortcutSet, tool: ToolId): string | undefined {
  return shortcutText(set, `tool:${tool}`);
}

const inScopeTool = (tool: ToolId): boolean => ALL_TOOLS.find((t) => t.id === tool)?.inScope ?? false;

/**
 * A ferramenta que a tecla escolhe: as candidatas são as ferramentas com a tecla, só as `inScope` se houver alguma (a R do original alterna para a Rectangle
 * Primitive, que aqui é inerte); com a ativa entre elas, a seguinte (em volta); senão, a que a casa mostra (`shows`), senão a primeira. null se a tecla
 * não é de ferramenta.
 */
export function toolForKey(set: ShortcutSet, name: string, active: ToolId, shows: (tool: ToolId) => boolean, hidden?: ReadonlySet<string>): ToolId | null {
  const all = commandsForKey(set, 'main', name, hidden).flatMap((c) => (c.action.kind === 'tool' ? [c.action.tool] : []));
  if (all.length === 0) return null;
  const scoped = all.filter(inScopeTool);
  const list = scoped.length > 0 ? scoped : all;
  const at = list.indexOf(active);
  if (at >= 0) return list[(at + 1) % list.length]!;
  return list.find(shows) ?? list[0]!;
}

// ---------- O que a janela aceita ----------

/** A tecla sem os modificadores e os modificadores (o nome nunca termina em "+": o "+" do teclado é o "="). */
function splitName(name: string): { readonly base: string; readonly mods: readonly string[] } {
  const parts = name.split('+');
  return { base: parts[parts.length - 1] ?? '', mods: parts.slice(0, -1) };
}

/** Num comando de menu, letra ou número sem Ctrl é recusado; numa ferramenta, tudo vale. */
export function keyAllowed(cmd: ShortcutCommand, name: string): boolean {
  if (cmd.group === 'toolsPanel') return true;
  const { base, mods } = splitName(name);
  return !(/^[A-Z0-9]$/.test(base) && !mods.includes('Ctrl'));
}

/** Os outros comandos do mesmo escopo com a tecla (ordem do catálogo: o 1º é o citado na mensagem). */
export function conflictsOf(set: ShortcutSet, id: string, name: string): readonly ShortcutCommand[] {
  const cmd = shortcutCommand(id);
  if (!cmd) return [];
  return commandsForKey(set, scopeOfGroup(cmd.group), name).filter((c) => c.id !== id);
}

// ---------- Editar ----------

const withKeys = (set: ShortcutSet, id: string, keys: readonly string[]): ShortcutSet => ({ ...set, keys: { ...set.keys, [id]: keys } });

/** Tecla nova na linha `row` (row === linhas → acrescenta). reassign: tira a tecla de todos os outros do escopo. Devolve conjunto novo. */
export function assignKey(set: ShortcutSet, id: string, row: number, name: string, reassign: boolean): ShortcutSet {
  if (isFactorySet(set) || !shortcutCommand(id)) return set;
  const own = [...keysOf(set, id)];
  if (row >= 0 && row < own.length) own[row] = name;
  else own.push(name);
  let next = withKeys(set, id, own);
  if (reassign) for (const other of conflictsOf(set, id, name)) next = withKeys(next, other.id, keysOf(next, other.id).filter((k) => k !== name));
  return next;
}

export function removeKeyRow(set: ShortcutSet, id: string, row: number): ShortcutSet {
  const own = keysOf(set, id);
  if (isFactorySet(set) || row < 0 || row >= own.length) return set;
  return withKeys(set, id, own.filter((_, i) => i !== row));
}

/** O "+" da janela: uma linha "<empty>" ('') no fim. */
export function addEmptyRow(set: ShortcutSet, id: string): ShortcutSet {
  if (isFactorySet(set) || !shortcutCommand(id)) return set;
  return withKeys(set, id, [...keysOf(set, id), '']);
}

/** Tira as linhas "<empty>" deixadas sem tecla: as de um comando, ou de todos. */
export function dropEmptyRows(set: ShortcutSet, id?: string): ShortcutSet {
  if (isFactorySet(set)) return set;
  const ids = id === undefined ? Object.keys(set.keys) : [id];
  let next = set;
  for (const k of ids) if (keysOf(next, k).includes('')) next = withKeys(next, k, keysOf(next, k).filter((x) => x !== ''));
  return next;
}

// ---------- Teclado do App ----------

/** As teclas que valem com o foco num campo de texto: Window > painéis, Other Panels > History e Scene, Hide Panels, Find and Replace e Find Next. */
export const TEXT_FIELD_COMMANDS: ReadonlySet<string> = new Set([
  'Window > Timeline', 'Window > Tools', 'Window > Properties', 'Window > Library', 'Window > Align', 'Window > Color', 'Window > Info', 'Window > Swatches',
  'Window > Transform', 'Window > Other Panels > History', 'Window > Other Panels > Scene', 'Window > Hide Panels', 'Edit > Find and Replace', 'Edit > Find Next',
  `Help > ${APP_NAME} Help`,
]);

/** Os comandos que agem a cada repetição da tecla segurada (os de hoje); os outros, uma vez por aperto. */
export const REPEATING_COMMANDS: ReadonlySet<string> = new Set([
  'File > New...', 'File > Open...', 'File > Close', 'File > Save', 'File > Save As...', 'File > Print...',
  'Edit > Undo', 'Edit > Redo', 'Edit > Cut', 'Edit > Copy', 'Edit > Paste in Center', 'Edit > Paste in Place', 'Edit > Clear', 'Edit > Duplicate',
  'Edit > Select All', 'Edit > Deselect All', 'Edit > Edit Symbols', 'Edit > Timeline > Cut Frames', 'Edit > Timeline > Copy Frames',
  'Edit > Timeline > Paste Frames', 'Edit > Timeline > Clear Frames', 'Edit > Timeline > Select All Frames', 'Edit > Timeline > Remove Frames',
  'View > Zoom In', 'View > Zoom Out', 'Insert > New Symbol...', 'Insert > Timeline > Frame', 'Modify > Convert to Symbol...', 'Modify > Break Apart',
  'Modify > Group', 'Modify > Ungroup', 'Modify > Timeline > Convert to Keyframes', 'Modify > Timeline > Clear Keyframe',
  'Modify > Timeline > Convert to Blank Keyframes', 'Modify > Transform > Rotate 90° CW', 'Modify > Transform > Rotate 90° CCW',
  'Modify > Transform > Remove Transform', 'Modify > Arrange > Bring to Front', 'Modify > Arrange > Bring Forward', 'Modify > Arrange > Send Backward',
  'Modify > Arrange > Send to Back', 'Modify > Arrange > Lock', 'Modify > Arrange > Unlock All', 'Modify > Align > Left', 'Modify > Align > Horizontal Center',
  'Modify > Align > Right', 'Modify > Align > Top', 'Modify > Align > Vertical Center', 'Modify > Align > Bottom', 'Modify > Align > Distribute Widths',
  'Modify > Align > Distribute Heights', 'Modify > Align > Make Same Width', 'Modify > Align > Make Same Height', 'Control > Rewind', 'Control > Go To End',
  'Control > Step Forward One Frame', 'Control > Step Backward One Frame', 'Control > Enable Simple Buttons', 'View > Snapping > Snap to Objects',
]);

const ELECTRON_KEYS: Readonly<Record<string, string>> = { 'Page Up': 'PageUp', 'Page Down': 'PageDown', Spacebar: 'Space' };

/** "Ctrl+Alt+Shift+Q" → acelerador do Electron ("Page Up" → "PageUp"; "Spacebar" → "Space"). */
export function electronAccelerator(name: string): string {
  const { base, mods } = splitName(name);
  return [...mods, ELECTRON_KEYS[base] ?? base].join('+');
}

export interface TestMovieKeys {
  readonly close: readonly string[];
  readonly exit: readonly string[];
  /** Por id do catálogo do Test Movie (sem o Close): as teclas do conjunto atual. */
  readonly commands: Readonly<Record<string, readonly string[]>>;
}

/** As teclas da janela do filme: o Close e os comandos de View e Control do Test Movie e o Exit do Drawing. */
export function testMovieKeys(set: ShortcutSet): TestMovieKeys {
  const named = (id: string) => keysOf(set, id).filter((k) => k !== '');
  const commands: Record<string, readonly string[]> = {};
  for (const c of SHORTCUT_COMMANDS) {
    if (c.group === 'testMovieMenu' && c.id !== 'Test Movie > File > Close') commands[c.id] = named(c.id);
  }
  return { close: named('Test Movie > File > Close'), exit: named('File > Exit'), commands };
}

// ---------- A árvore e o Export Set as HTML ----------

export interface ShortcutTreeNode {
  /** Caminho do nó (pasta) ou id do comando. */
  readonly key: string;
  readonly depth: number;
  readonly kind: 'folder' | 'command';
  /** Menus pelo nome; submenus com " >" no fim; comandos pelo último nome do caminho. */
  readonly label: string;
  readonly command?: ShortcutCommand;
}

/** Os nós de um grupo na ordem da árvore: cada menu e submenu uma vez, antes dos itens. Tools Panel é lista simples (sem pastas). */
export function groupNodes(group: ShortcutGroupId, hidden?: ReadonlySet<string>): readonly ShortcutTreeNode[] {
  const nodes: ShortcutTreeNode[] = [];
  const seen = new Set<string>();
  // `hidden` tira o comando; a pasta que ficaria sem comando nem aparece (as pastas nascem dos comandos).
  for (const c of commandsOfGroup(group)) {
    if (hidden?.has(c.id)) continue;
    // O Test Movie guarda o "Test Movie" no id; o caminho mostrado começa no menu.
    for (let i = 0; i < c.path.length - 1; i++) {
      const key = c.path.slice(0, i + 1).join(' > ');
      if (seen.has(key)) continue;
      seen.add(key);
      nodes.push({ key, depth: i, kind: 'folder', label: i === 0 ? c.path[0]! : `${c.path[i]} >` });
    }
    nodes.push({ key: c.id, depth: c.path.length - 1, kind: 'command', label: c.path[c.path.length - 1]!, command: c });
  }
  return nodes;
}

const escapeHtml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** A página do Export Set as HTML: título e cabeçalho com o nome, uma tabela por grupo habilitado (menus em negrito, itens recuados), teclas com ", ". Texto escapado. */
export function shortcutSetHtml(set: ShortcutSet): string {
  const name = escapeHtml(set.name);
  const tables = SHORTCUT_GROUPS.filter((g) => g.enabled).map((g) => {
    const rows = groupNodes(g.id).map((n) => {
      const pad = `padding-left:${n.depth * 1.5}em`;
      if (n.kind === 'folder') return `<tr><td style="${pad}"><b>${escapeHtml(n.label)}</b></td><td></td></tr>`;
      const keys = keysOf(set, n.command!.id).map((k) => (k === '' ? '<empty>' : k)).join(', ');
      return `<tr><td style="${pad}">${escapeHtml(n.label)}</td><td>${escapeHtml(keys)}</td></tr>`;
    });
    return `<h2>${escapeHtml(g.label)}</h2>\n<table border="1" cellspacing="0" cellpadding="3">\n${rows.join('\n')}\n</table>`;
  });
  return `<!DOCTYPE html>\n<html>\n<head>\n<meta charset="utf-8">\n<title>${name}</title>\n</head>\n<body>\n<h1>${name}</h1>\n${tables.join('\n')}\n</body>\n</html>\n`;
}
