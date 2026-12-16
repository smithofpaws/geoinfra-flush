// Criar e organizar as telas de uma apresentação: a apresentação nova, inserir, apagar, renomear e mover uma tela (arrastar no Screen Outline), cada ação
// como função pura que devolve o documento novo. A tela atual é a única sem `timeline` (screenTree.ts); aqui só se reconstrói `screens.screens` e se troca a atual
// por switchScreen. Nenhuma forma é tocada: as timelines das telas vão inteiras com elas.
import { compose, IDENTITY, invert } from './affine';
import { createDocument, createLayer, type Doc, type DocumentDefaults, type Screen, type ScreenParam } from './document';
import { FACTORY_PUBLISH, setPublishSettings } from './publish';
import {
  currentScreen,
  MAX_SCREEN_DEPTH,
  SCREEN_ID_PREFIX,
  screenById,
  screenMatrix,
  screenOutlineRows,
  screenPath,
  screensKind,
  switchScreen,
  type ScreenOutlineRow,
} from './screenTree';

/** Os cinco parâmetros de componente de uma tela Slide nova, como o original grava. */
export const SLIDE_PARAMS: readonly ScreenParam[] = [
  { name: 'autoKeyNav', valueType: 'List', value: ['true', 'false', 'inherit'], listIndex: 2 },
  { name: 'autoLoad', valueType: 'Boolean', value: 'true' },
  { name: 'contentPath', valueType: 'String', value: '' },
  { name: 'overlayChildren', valueType: 'Boolean', value: 'false' },
  { name: 'playHidden', valueType: 'Boolean', value: 'true' },
];

/** Uma tela Slide vazia (uma camada, um quadro) com a timeline guardada: a matriz é a identidade (o original recentra o registro, o Flush lê a matriz e basta). */
const slide = (id: string, name: string, parent: string | null): Screen => ({
  id,
  name,
  parent,
  screenType: 'Slide',
  className: 'mx.screens.Slide',
  matrix: IDENTITY,
  params: SLIDE_PARAMS,
  timeline: { name, layers: [createLayer(1)] },
});

/**
 * A apresentação nova: presentation > slide1, as duas Slide, e o slide1 é a tela atual (o original abre assim; ao abrir um arquivo a atual é a raiz).
 * ActionScript 2.0 nas Publish Settings, como o original.
 */
export function newPresentation(name: string, defaults: DocumentDefaults): Doc {
  const base = setPublishSettings(createDocument(name, defaults), { ...FACTORY_PUBLISH, script: 2 });
  const { timeline, ...current } = slide('screen-2', 'slide1', 'screen-1');
  return { ...base, timelines: [timeline!], screens: { sceneName: 'Scene 1', screens: [slide('screen-1', 'presentation', null), current] } };
}

/** 'slideN' com o menor N ≥ 1 que nenhuma tela do documento usa (comparação exata). */
export function nextSlideName(doc: Doc): string {
  const used = new Set((doc.screens?.screens ?? []).map((s) => s.name));
  let n = 1;
  while (used.has(`slide${n}`)) n++;
  return `slide${n}`;
}

/** 'screen-<n>' com n = 1 + o maior n dos ids 'screen-<n>' do documento. */
export function nextScreenId(doc: Doc): string {
  let max = 0;
  for (const s of doc.screens?.screens ?? []) {
    if (!s.id.startsWith(SCREEN_ID_PREFIX)) continue;
    const n = Number(s.id.slice(SCREEN_ID_PREFIX.length));
    if (Number.isInteger(n) && n > max) max = n;
  }
  return `${SCREEN_ID_PREFIX}${max + 1}`;
}

export type ScreenInsertMode = 'screen' | 'nested';
/** Os comandos do menu Insert de um documento de telas e o modo de cada um. */
export const INSERT_SCREEN_COMMANDS: Readonly<Record<string, ScreenInsertMode>> = { 'Insert Screen': 'screen', 'Insert Nested Screen': 'nested' };
export type ScreenStepAction = 'screen.insert' | 'screen.insertNested' | 'screen.delete' | 'screen.rename' | 'screen.move';
/** O resultado de uma ação na árvore: o documento novo, a linha do History e a tela tocada (a nova, a apagada, a renomeada, a movida). */
export interface ScreenEdit {
  readonly doc: Doc;
  readonly action: ScreenStepAction;
  readonly id: string;
}

/** O índice, em `screens`, depois da última descendente da tela em `at` (a pré-ordem deixa a subárvore contígua). */
function subtreeEnd(screens: readonly Screen[], at: number): number {
  const inside = new Set([screens[at]!.id]);
  let end = at + 1;
  while (end < screens.length && screens[end]!.parent !== null && inside.has(screens[end]!.parent!)) {
    inside.add(screens[end]!.id);
    end++;
  }
  return end;
}

/** Só na apresentação: no formulário a tela nova seria Form (fora do escopo). */
export function canInsertScreen(doc: Doc): boolean {
  return screensKind(doc) === 'presentation';
}

/**
 * 'screen': irmã depois da atual e das descendentes dela ("Insert Screen"); com a raiz atual (não tem irmã), última filha da raiz ("Insert Nested Screen").
 * 'nested': última filha da atual ("Insert Nested Screen"). A nova vira a atual. null: sem telas, formulário, ou a nova passaria de MAX_SCREEN_DEPTH.
 */
export function insertScreen(doc: Doc, mode: ScreenInsertMode): ScreenEdit | null {
  const tree = doc.screens;
  const current = currentScreen(doc);
  if (!tree || !current || !canInsertScreen(doc)) return null;
  const nested = mode === 'nested' || current.parent === null;
  const parent = nested ? current.id : current.parent!;
  if (screenPath(doc, parent).length > MAX_SCREEN_DEPTH) return null;
  const end = subtreeEnd(tree.screens, tree.screens.indexOf(current));
  const id = nextScreenId(doc);
  const screens = [...tree.screens.slice(0, end), slide(id, nextSlideName(doc), parent), ...tree.screens.slice(end)];
  return { doc: switchScreen({ ...doc, screens: { ...tree, screens } }, id), action: nested ? 'screen.insertNested' : 'screen.insert', id };
}

/** `collapsed` sem as mães de `id` (a tela que virou atual fica visível). O mesmo conjunto quando nada muda. */
export function revealScreen(doc: Doc, collapsed: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const mothers = screenPath(doc, id).slice(0, -1).filter((s) => collapsed.has(s.id));
  if (mothers.length === 0) return collapsed;
  const next = new Set(collapsed);
  for (const s of mothers) next.delete(s.id);
  return next;
}

/** Existe e não é a raiz. */
export function canDeleteScreen(doc: Doc, id: string): boolean {
  const s = screenById(doc, id);
  return !!s && s.parent !== null;
}

/**
 * Tira `id` com as descendentes (as timelines guardadas delas vão junto). Se a atual está na subárvore, a nova atual é a linha visível logo depois da subárvore;
 * sem ela, a logo antes (a regra do painel, não a da irmã nem a da mãe). A Library não muda. null: raiz ou id inexistente.
 */
export function deleteScreen(doc: Doc, id: string, collapsed: ReadonlySet<string> = new Set()): ScreenEdit | null {
  const tree = doc.screens;
  if (!tree || !canDeleteScreen(doc, id)) return null;
  const at = tree.screens.findIndex((s) => s.id === id);
  const end = subtreeEnd(tree.screens, at);
  const gone = new Set(tree.screens.slice(at, end).map((s) => s.id));
  let base = doc;
  if (gone.has(currentScreen(doc)!.id)) {
    const rows = screenOutlineRows(doc, collapsed);
    const row = rows.findIndex((r) => r.id === id);
    // `id` escondida por uma mãe recolhida não tem linha: a pré-ordem faz o papel das linhas.
    const next = row >= 0 ? (rows.slice(row + 1).find((r) => !gone.has(r.id))?.id ?? rows[row - 1]!.id) : (tree.screens[end]?.id ?? tree.screens[at - 1]!.id);
    base = switchScreen(doc, next);
  }
  const screens = base.screens!.screens.filter((s) => !gone.has(s.id));
  return { doc: { ...base, screens: { ...base.screens!, screens } }, action: 'screen.delete', id };
}

// ---- Renomear ----

export type ScreenNameProblem = 'blank' | 'space' | 'identifierStart' | 'identifier' | 'taken';

/**
 * A regra do renomear, nesta ordem: vazio, espaço, dígito no começo, fora de identificador (letras com acento, dígitos fora do começo, _ e $ passam; hífen e ponto não),
 * nome de outra tela em qualquer nível (o texto exato: maiúsculas contam). null = aceito. Ao abrir um arquivo a regra é a de isValidScreenName (hífen passa).
 */
export function screenNameProblem(doc: Doc, id: string, name: string): ScreenNameProblem | null {
  if (name === '') return 'blank';
  if (/\s/.test(name)) return 'space';
  if (/^\p{Nd}/u.test(name)) return 'identifierStart';
  if (!/^[\p{L}_$][\p{L}\p{Nd}_$]*$/u.test(name)) return 'identifier';
  if ((doc.screens?.screens ?? []).some((s) => s.id !== id && s.name === name)) return 'taken';
  return null;
}

/** O texto do aviso, com o nome digitado onde cabe. */
export function screenNameMessage(problem: ScreenNameProblem, name: string): string {
  switch (problem) {
    case 'blank':
      return 'Type a name for the screen.';
    case 'space':
      return 'Screen names cannot have spaces.';
    case 'taken':
      return `The name "${name}" is already in use. Type a different name.`;
    case 'identifier':
      return `"${name}" cannot be a screen name: use letters, digits, _ and $ only.`;
    case 'identifierStart':
      return `"${name}" cannot be a screen name: it starts with a digit.`;
  }
}

/**
 * Muda `name`, tira `instanceName` (ausente = o nome) e dá o nome novo à timeline da tela (a guardada, ou doc.timelines[0] na atual), como o renomear de símbolo.
 * null = o mesmo nome ou id inexistente (nenhum passo); `{ problem }` = recusado (o aviso fica com quem chama).
 */
export function renameScreen(doc: Doc, id: string, name: string): ScreenEdit | { readonly problem: ScreenNameProblem } | null {
  const tree = doc.screens;
  const screen = screenById(doc, id);
  if (!tree || !screen || screen.name === name) return null;
  const problem = screenNameProblem(doc, id, name);
  if (problem) return { problem };
  const screens = tree.screens.map((s): Screen => {
    if (s.id !== id) return s;
    const { instanceName, ...rest } = s;
    void instanceName;
    return { ...rest, name, ...(s.timeline ? { timeline: { ...s.timeline, name } } : {}) };
  });
  const timelines = screen.timeline ? doc.timelines : [{ ...doc.timelines[0]!, name }, ...doc.timelines.slice(1)];
  return { doc: { ...doc, timelines, screens: { ...tree, screens } }, action: 'screen.rename', id };
}

// ---- Arrastar ----

/** Onde o mouse está no painel, já medido pela interface: `row` = índice da linha visível sob o mouse (rows.length = abaixo de todas); `lower` = metade de baixo dela; `pastName` = x à direita do começo do nome DESSA linha. */
export interface ScreenDropPointer {
  readonly row: number;
  readonly lower: boolean;
  readonly pastName: boolean;
}
export type ScreenDrop =
  | { readonly kind: 'before'; readonly target: string } // irmã de target, logo antes dele
  | { readonly kind: 'after'; readonly target: string } // irmã de target, logo depois da subárvore dele
  | { readonly kind: 'into'; readonly target: string } // última filha de target
  | { readonly kind: 'end' }; // última filha da raiz
/** O indicador: a borda de cima ou de baixo da linha `row` (índice em rows); `inside` = começa depois da miniatura (dentro de A). */
export interface ScreenDropMark {
  readonly row: number;
  readonly edge: 'top' | 'bottom';
  readonly inside: boolean;
}

/**
 * A regra do arraste, como o original: o lugar é sempre uma fronteira entre duas linhas visíveis (A em cima, B embaixo), escolhida pelo meio das linhas; o x à direita
 * do começo do nome leva para dentro de A (última filha), à esquerda para depois de A ou antes de B; com a raiz como A, só antes de B; abaixo de todas, o fim da raiz.
 * Recusas silenciosas (null, sem indicador): a raiz, a própria linha, as duas fronteiras que a tocam, as descendentes e o mesmo lugar.
 */
export function screenDropAt(doc: Doc, rows: readonly ScreenOutlineRow[], dragged: string, pointer: ScreenDropPointer): { readonly drop: ScreenDrop; readonly mark: ScreenDropMark } | null {
  const d = rows.findIndex((r) => r.id === dragged);
  if (d < 0 || rows[d]!.depth === 0) return null;
  let e = d;
  while (e + 1 < rows.length && rows[e + 1]!.depth > rows[d]!.depth) e++;
  const { row, lower, pastName } = pointer;
  if (row >= d && row <= e) return null;
  const done = (drop: ScreenDrop, mark: ScreenDropMark) => (moveScreen(doc, dragged, drop) ? { drop, mark } : null);
  if (row >= rows.length) {
    if (rows.at(-1)!.id === dragged) return null;
    let last = -1;
    rows.forEach((r, i) => {
      if (r.depth === 1) last = i;
    });
    return last < 0 ? null : done({ kind: 'end' }, { row: last, edge: 'bottom', inside: false });
  }
  if (row < 0 || (!lower && row === 0)) return null;
  const aRow = lower ? row : row - 1;
  const a = rows[aRow]!;
  const b = rows[aRow + 1];
  if (a.id === dragged || b?.id === dragged) return null;
  if (a.depth === 0) return b ? done({ kind: 'before', target: b.id }, { row: aRow + 1, edge: 'top', inside: false }) : null;
  if (pastName) return aRow >= d && aRow <= e ? null : done({ kind: 'into', target: a.id }, { row: aRow, edge: 'bottom', inside: true });
  if (lower) return done({ kind: 'after', target: a.id }, { row: aRow, edge: 'bottom', inside: false });
  return b ? done({ kind: 'before', target: b.id }, { row: aRow + 1, edge: 'top', inside: false }) : null;
}

const twip = (n: number): number => (Math.round(n * 20) / 20 || 0);

/**
 * Move `id` com as descendentes para `drop`, mantendo a pré-ordem e o lugar no palco: a matriz nova leva a origem da tela ao mesmo ponto do palco sob a mãe nova
 * (compose(invert(screenMatrix(mãe nova)), screenMatrix(tela))), com tx e ty na grade de twips; se a mãe nova não inverte, a matriz fica. A tela fica atual.
 * null: raiz, destino dentro da própria subárvore, mesmo lugar, ou profundidade além de MAX_SCREEN_DEPTH.
 */
export function moveScreen(doc: Doc, id: string, drop: ScreenDrop): ScreenEdit | null {
  const tree = doc.screens;
  const screens = tree?.screens ?? [];
  const from = screens.findIndex((s) => s.id === id);
  if (!tree || from <= 0) return null;
  const to = subtreeEnd(screens, from);
  const moved = screens.slice(from, to);
  const rest = [...screens.slice(0, from), ...screens.slice(to)];
  const indexOf = (target: string): number => rest.findIndex((s) => s.id === target);
  // Depois da última descendente de `rest[i]`.
  const after = (i: number): number => subtreeEnd(rest, i);

  let parent: string;
  let insertAt: number;
  if (drop.kind === 'end') {
    parent = screens[0]!.id;
    insertAt = rest.length;
  } else {
    const t = indexOf(drop.target);
    if (t < 0) return null;
    const target = rest[t]!;
    if (drop.kind === 'into') {
      parent = target.id;
      insertAt = after(t);
    } else {
      if (target.parent === null) return null;
      parent = target.parent;
      insertAt = drop.kind === 'before' ? t : after(t);
    }
  }

  // Profundidade: a da mãe nova, mais 1, mais a altura da subárvore movida.
  const depthOf = new Map<string, number>([[id, 0]]);
  let height = 0;
  for (const s of moved.slice(1)) {
    const depth = depthOf.get(s.parent!)! + 1;
    depthOf.set(s.id, depth);
    if (depth > height) height = depth;
  }
  if (screenPath(doc, parent).length + height > MAX_SCREEN_DEPTH) return null;

  const head = screens[from]!;
  let matrix = head.matrix;
  if (parent !== head.parent) {
    const inverse = invert(screenMatrix(doc, parent));
    if (inverse) {
      const m = compose(inverse, screenMatrix(doc, id));
      matrix = { a: m.a || 0, b: m.b || 0, c: m.c || 0, d: m.d || 0, tx: twip(m.tx), ty: twip(m.ty) };
    }
  }
  const placed = moved.map((s): Screen => (s.id === id ? { ...s, parent, matrix } : s));
  const next = [...rest.slice(0, insertAt), ...placed, ...rest.slice(insertAt)];
  if (next.every((s, i) => s.id === screens[i]!.id && s.parent === screens[i]!.parent)) return null;
  return { doc: switchScreen({ ...doc, screens: { ...tree, screens: next } }, id), action: 'screen.move', id };
}
