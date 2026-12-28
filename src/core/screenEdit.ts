// Criar e organizar as telas de uma apresentação: a apresentação nova, inserir, apagar, renomear e mover uma tela (arrastar no Screen Outline), cada ação
// como função pura que devolve o documento novo. A tela atual é a única sem `timeline` (screenTree.ts); aqui só se reconstrói `screens.screens` e se troca a atual
// por switchScreen. Nenhuma forma é tocada: as timelines das telas vão inteiras com elas.
import { compose, IDENTITY, invert, type Matrix } from './affine';
import { createDocument, createLayer, type Doc, type DocumentDefaults, type Screen, type ScreenParam } from './document';
import { FACTORY_PUBLISH, setPublishSettings } from './publish';
import {
  currentScreen,
  isScreenHidden,
  MAX_SCREEN_DEPTH,
  SCREEN_ID_PREFIX,
  screenById,
  screenOutlineRows,
  screenPath,
  screensKind,
  screenTreeIndex,
  switchScreen,
  withScreenHidden,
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

/** 'type' = Insert Screen Type > Slide: o lugar do 'screen', com a linha Insert Screen também na raiz. */
export type ScreenInsertMode = 'screen' | 'nested' | 'type';
/** Os comandos do menu Insert de um documento de telas e o modo de cada um. */
export const INSERT_SCREEN_COMMANDS: Readonly<Record<string, ScreenInsertMode>> = { 'Insert Screen': 'screen', 'Insert Nested Screen': 'nested' };
export type ScreenStepAction =
  | 'screen.insert'
  | 'screen.insertNested'
  | 'screen.delete'
  | 'screen.rename'
  | 'screen.move'
  | 'screen.cut'
  | 'screen.copy'
  | 'screen.paste'
  | 'screen.property';
/** O resultado de uma ação na árvore: o documento novo, a linha do History e a tela tocada (a nova, a apagada, a colada...). */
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
  return { doc: switchScreen({ ...doc, screens: { ...tree, screens } }, id), action: nested && mode !== 'type' ? 'screen.insertNested' : 'screen.insert', id };
}

/** `collapsed` sem as mães de todas as `ids` (a tela escolhida fica visível). O mesmo conjunto quando nada muda. */
export function revealScreens(doc: Doc, collapsed: ReadonlySet<string>, ids: readonly string[]): ReadonlySet<string> {
  const tree = doc.screens;
  if (!tree || collapsed.size === 0) return collapsed;
  const { at, parent } = screenTreeIndex(tree);
  // Cada mãe é vista uma vez, por muitas que sejam as telas.
  const seen = new Set<number>();
  let next: Set<string> | null = null;
  for (const id of ids) {
    for (let i = parent[at.get(id) ?? 0]!; i >= 0 && !seen.has(i); i = parent[i]!) {
      seen.add(i);
      const mother = tree.screens[i]!.id;
      if (collapsed.has(mother)) (next ??= new Set(collapsed)).delete(mother);
    }
  }
  return next ?? collapsed;
}

/** Existe e não é a raiz. */
export function canDeleteScreen(doc: Doc, id: string): boolean {
  const s = screenById(doc, id);
  return !!s && s.parent !== null;
}

/** O −, Cut e Delete Screen ligados: a atual não é a raiz e há escolhida que não é a raiz. */
export function canDeleteScreens(doc: Doc, ids: readonly string[]): boolean {
  const current = currentScreen(doc);
  if (!current || current.parent === null) return false;
  const { at } = screenTreeIndex(doc.screens!);
  return ids.some((id) => (at.get(id) ?? 0) > 0);
}

/** Os ids de `tops` e das descendentes delas, numa passada da pré-ordem. */
function withDescendants(screens: readonly Screen[], tops: ReadonlySet<string>): ReadonlySet<string> {
  const gone = new Set<string>();
  for (const s of screens) if (tops.has(s.id) || (s.parent !== null && gone.has(s.parent))) gone.add(s.id);
  return gone;
}

function without(doc: Doc, gone: ReadonlySet<string>): Doc {
  const tree = doc.screens!;
  return { ...doc, screens: { ...tree, screens: tree.screens.filter((s) => !gone.has(s.id)) } };
}

/** A linha visível que fica no lugar de `top`: a primeira depois dela que sobra, senão a logo antes. `top` sem linha (mãe recolhida): a pré-ordem faz o papel das linhas. */
function screenAfterRemoval(doc: Doc, top: string, gone: ReadonlySet<string>, collapsed: ReadonlySet<string>): string {
  const rows = screenOutlineRows(doc, collapsed);
  const shown = rows.findIndex((r) => r.id === top);
  const list: readonly { readonly id: string }[] = shown >= 0 ? rows : doc.screens!.screens;
  const at = shown >= 0 ? shown : list.findIndex((s) => s.id === top);
  for (let i = at + 1; i < list.length; i++) if (!gone.has(list[i]!.id)) return list[i]!.id;
  return list[at - 1]!.id;
}

/**
 * Tira `id` com as descendentes (as timelines guardadas delas vão junto). Se a atual está na subárvore, a nova atual é a linha visível logo depois da subárvore;
 * sem ela, a logo antes (a regra do painel, não a da irmã nem a da mãe). A Library não muda. null: raiz ou id inexistente.
 */
export function deleteScreen(doc: Doc, id: string, collapsed: ReadonlySet<string> = new Set()): ScreenEdit | null {
  const tree = doc.screens;
  if (!tree || !canDeleteScreen(doc, id)) return null;
  const gone = withDescendants(tree.screens, new Set([id]));
  const base = gone.has(currentScreen(doc)!.id) ? switchScreen(doc, screenAfterRemoval(doc, id, gone, collapsed)) : doc;
  return { doc: without(base, gone), action: 'screen.delete', id };
}

/**
 * Tira todas as `ids` com as descendentes; a raiz fica. A atual depois, como no original: com a raiz em `ids`, a raiz; senão a primeira linha que sobra depois da
 * escolhida mais alta; sem ela, a logo antes. A atual de agora não conta. Não olha canDeleteScreens: a tecla Delete não é barrada pela raiz atual. null: nada a apagar.
 */
export function deleteScreens(doc: Doc, ids: readonly string[], collapsed: ReadonlySet<string> = new Set()): ScreenEdit | null {
  const tree = doc.screens;
  if (!tree) return null;
  const root = tree.screens[0]!.id;
  const asked = new Set(ids);
  const tops = tree.screens.filter((s) => s.parent !== null && asked.has(s.id));
  if (tops.length === 0) return null;
  const top = tops[0]!.id;
  const gone = withDescendants(tree.screens, new Set(tops.map((s) => s.id)));
  const next = asked.has(root) ? root : screenAfterRemoval(doc, top, gone, collapsed);
  // A troca vem antes do corte: só a atual está sem timeline.
  return { doc: without(switchScreen(doc, next), gone), action: 'screen.delete', id: top };
}

/** O corte da árvore: o mesmo de apagar, com a linha Cut. Quem chama copia antes. */
export function cutScreens(doc: Doc, ids: readonly string[], collapsed: ReadonlySet<string> = new Set()): ScreenEdit | null {
  const out = deleteScreens(doc, ids, collapsed);
  return out && { ...out, action: 'screen.cut' };
}

/** A marca Hide Screen em todas (a raiz também), num passo só. A atual, a árvore e as timelines não mudam. null: nenhuma muda. */
export function setScreensHidden(doc: Doc, ids: readonly string[], hidden: boolean): ScreenEdit | null {
  const tree = doc.screens;
  if (!tree) return null;
  const asked = new Set(ids);
  let first: string | null = null;
  const screens = tree.screens.map((s) => {
    if (!asked.has(s.id) || isScreenHidden(s) === hidden) return s;
    first ??= s.id;
    return withScreenHidden(s, hidden);
  });
  return first === null ? null : { doc: { ...doc, screens: { ...tree, screens } }, action: 'screen.property', id: first };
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
 * A regra do arraste, como o original: o lugar é sempre uma fronteira entre duas linhas visíveis (A em cima, B embaixo), escolhida pelo meio das linhas. O x à direita
 * do começo do nome leva para dentro de A (última filha). À esquerda: na metade de baixo, depois de A; na de cima, depois de A se as duas são do mesmo nível, senão
 * antes de B. Com a raiz como A, só antes de B; abaixo de todas, o fim da raiz. Recusas silenciosas (null, sem indicador): a raiz arrastada, A arrastada, o destino
 * dentro de uma arrastada e o mesmo lugar.
 */
export function screenDropAt(doc: Doc, rows: readonly ScreenOutlineRow[], dragged: readonly string[], pointer: ScreenDropPointer): { readonly drop: ScreenDrop; readonly mark: ScreenDropMark } | null {
  const asked = new Set(dragged);
  // Por linha: arrastada ou descendente de uma.
  const inside: boolean[] = [];
  let under: number | null = null;
  let found = false;
  for (const r of rows) {
    if (under !== null && r.depth <= under) under = null;
    if (asked.has(r.id)) {
      if (r.depth === 0) return null;
      found = true;
      under ??= r.depth;
    }
    inside.push(under !== null);
  }
  if (!found) return null;
  const { row, lower, pastName } = pointer;
  const done = (drop: ScreenDrop, mark: ScreenDropMark) => (moveScreens(doc, dragged, drop) ? { drop, mark } : null);
  if (row >= rows.length) {
    if (asked.has(rows.at(-1)!.id)) return null;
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
  if (a.depth === 0) return b ? done({ kind: 'before', target: b.id }, { row: aRow + 1, edge: 'top', inside: false }) : null;
  if (asked.has(a.id)) return null;
  if (pastName) return inside[aRow] ? null : done({ kind: 'into', target: a.id }, { row: aRow, edge: 'bottom', inside: true });
  const afterA = () => done({ kind: 'after', target: a.id }, { row: aRow, edge: 'bottom', inside: false });
  if (lower) return inside[aRow] || (b && b.depth > a.depth && asked.has(b.id)) ? null : afterA();
  if (!b) return null;
  return a.depth === b.depth ? afterA() : done({ kind: 'before', target: b.id }, { row: aRow + 1, edge: 'top', inside: false });
}

const twip = (n: number): number => (Math.round(n * 20) / 20 || 0);

/** A matriz local que põe uma tela de matriz de palco `stage` no mesmo lugar sob uma mãe de matriz de palco `mother`: tx e ty em twips; null se `mother` não inverte. */
export function matrixUnder(mother: Matrix, stage: Matrix): Matrix | null {
  const inverse = invert(mother);
  if (!inverse) return null;
  const m = compose(inverse, stage);
  return { a: m.a || 0, b: m.b || 0, c: m.c || 0, d: m.d || 0, tx: twip(m.tx), ty: twip(m.ty) };
}

/**
 * Move todas as `ids` para `drop`, seguidas, na ordem do painel. Cada uma leva as descendentes que não estão em `ids`: mãe e filha escolhidas viram irmãs. Cada uma
 * fica no mesmo lugar do palco: a matriz nova leva a origem ao mesmo ponto sob a mãe nova, com tx e ty na grade de twips (se a mãe nova não inverte, a matriz fica).
 * A tela atual não muda. null: `ids` vazia ou com a raiz, destino numa arrastada ou dentro de uma, a árvore ficaria igual, ou alguma passaria de MAX_SCREEN_DEPTH.
 */
export function moveScreens(doc: Doc, ids: readonly string[], drop: ScreenDrop): ScreenEdit | null {
  const tree = doc.screens;
  if (!tree) return null;
  const screens = tree.screens;
  const asked = new Set(ids);
  if (asked.has(screens[0]!.id)) return null;
  const index = screenTreeIndex(tree);
  // O dono de cada tela é a arrastada mais próxima acima dela (ou ela mesma); as sem dono são o resto.
  const owner: (number | null)[] = [];
  const depth: number[] = [];
  const units = new Map<number, Screen[]>();
  const height = new Map<number, number>();
  const rest: Screen[] = [];
  screens.forEach((s, i) => {
    const p = index.parent[i]!;
    depth[i] = p < 0 ? 0 : depth[p]! + 1;
    const own = asked.has(s.id) ? i : p < 0 ? null : owner[p]!;
    owner[i] = own;
    if (own === null) {
      rest.push(s);
      return;
    }
    if (own === i) units.set(i, []);
    units.get(own)!.push(s);
    height.set(own, Math.max(height.get(own) ?? 0, depth[i]! - depth[own]!));
  });
  if (units.size === 0) return null;

  let parent: string;
  let insertAt: number;
  if (drop.kind === 'end') {
    parent = screens[0]!.id;
    insertAt = rest.length;
  } else {
    const t = rest.findIndex((s) => s.id === drop.target);
    if (t < 0) return null;
    const target = rest[t]!;
    if (drop.kind === 'into') {
      parent = target.id;
      insertAt = subtreeEnd(rest, t);
    } else {
      if (target.parent === null) return null;
      parent = target.parent;
      insertAt = drop.kind === 'before' ? t : subtreeEnd(rest, t);
    }
  }

  const mother = index.at.get(parent)!;
  const block: Screen[] = [];
  for (const [at, unit] of units) {
    if (depth[mother]! + 1 + height.get(at)! > MAX_SCREEN_DEPTH) return null;
    const head = unit[0]!;
    const matrix = parent === head.parent ? head.matrix : (matrixUnder(index.matrix[mother]!, index.matrix[at]!) ?? head.matrix);
    block.push({ ...head, parent, matrix });
    for (let i = 1; i < unit.length; i++) block.push(unit[i]!);
  }
  const next = [...rest.slice(0, insertAt), ...block, ...rest.slice(insertAt)];
  if (next.every((s, i) => s.id === screens[i]!.id && s.parent === screens[i]!.parent)) return null;
  return { doc: { ...doc, screens: { ...tree, screens: next } }, action: 'screen.move', id: screens[units.keys().next().value!]!.id };
}

/** Uma só, que fica atual (o MCP). */
export function moveScreen(doc: Doc, id: string, drop: ScreenDrop): ScreenEdit | null {
  const out = moveScreens(doc, [id], drop);
  return out && { ...out, doc: switchScreen(out.doc, id) };
}
