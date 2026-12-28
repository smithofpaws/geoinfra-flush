// A árvore de telas sem dependência de desenho: caminho, matriz composta, timelines guardadas e troca de tela. Folha do núcleo: os percursos do
// documento (símbolos, Library, camadas, texto) a importam sem puxar o desenho do palco, que mora em screens.ts.
import { compose, IDENTITY, type Matrix } from './affine';
import type { ScreenChain } from './bitmapSampling';
import type { Doc, Screen, ScreenTree, Timeline } from './document';

export const SCREEN_ID_PREFIX = 'screen-';
/** O mesmo teto do aninhamento de símbolos (checkDocument.MAX_NESTING_DEPTH). */
export const MAX_SCREEN_DEPTH = 100;

// ---- Caminho, matriz e timelines ----

/** A tela atual (a única sem timeline); null sem telas. */
export function currentScreen(doc: Doc): Screen | null {
  return doc.screens?.screens.find((s) => !s.timeline) ?? null;
}

/** A tela pelo id; null se não existe. */
export function screenById(doc: Doc, id: string): Screen | null {
  return doc.screens?.screens.find((s) => s.id === id) ?? null;
}

/** Da raiz até `id`, inclusive. [] se o id não existe. Iterativo, parado em MAX_SCREEN_DEPTH. */
export function screenPath(doc: Doc, id: string): readonly Screen[] {
  const screens = doc.screens?.screens;
  if (!screens) return [];
  const byId = new Map(screens.map((s) => [s.id, s]));
  const path: Screen[] = [];
  let at = byId.get(id);
  while (at && path.length <= MAX_SCREEN_DEPTH) {
    path.push(at);
    at = at.parent === null ? undefined : byId.get(at.parent);
  }
  return at ? [] : path.reverse();
}

/** O parâmetro de componente `name` de uma tela, como texto (numa List, o item escolhido); undefined se não existe. */
export function paramText(screen: Screen, name: string): string | undefined {
  const p = screen.params.find((x) => x.name === name);
  if (!p) return undefined;
  if (typeof p.value === 'string') return p.value;
  return p.value[p.listIndex ?? 0];
}

/** A timeline de `id`: doc.timelines[0] na atual, a guardada nas outras; null se o id não existe. */
export function screenTimeline(doc: Doc, id: string): Timeline | null {
  const screen = screenById(doc, id);
  if (!screen) return null;
  return screen.timeline ?? doc.timelines[0] ?? null;
}

/**
 * As timelines guardadas (todas menos a da atual), em pré-ordem. [] sem telas.
 * Os percursos do documento as somam a doc.timelines e às da Library: assim cada timeline é vista uma vez.
 */
export function screenTimelines(doc: Doc): readonly Timeline[] {
  const out: Timeline[] = [];
  for (const s of doc.screens?.screens ?? []) if (s.timeline) out.push(s.timeline);
  return out;
}

/** Troca cada timeline guardada por f(timeline). Devolve o mesmo doc quando nada muda (para os percursos que reescrevem). */
export function mapScreenTimelines(doc: Doc, f: (t: Timeline) => Timeline): Doc {
  const tree = doc.screens;
  if (!tree) return doc;
  let changed = false;
  const screens = tree.screens.map((s) => {
    if (!s.timeline) return s;
    const t = f(s.timeline);
    if (t === s.timeline) return s;
    changed = true;
    return { ...s, timeline: t };
  });
  return changed ? { ...doc, screens: { ...tree, screens } } : doc;
}

/** Coordenadas de `id` (padrão: a atual) → coordenadas do palco: as matrizes compostas da raiz até ela. IDENTITY sem telas ou com id inexistente. */
export function screenMatrix(doc: Doc, id?: string): Matrix {
  const target = id ?? currentScreen(doc)?.id;
  if (target === undefined) return IDENTITY;
  return screenPath(doc, target).reduce<Matrix>((m, s) => compose(m, s.matrix), IDENTITY);
}

/**
 * As translações de cada tela da raiz até `id` (padrão: a atual), por eixo: o que a amostragem do bitmap precisa, porque o original arredonda a da raiz e a de cada tela filha à parte
 * e a soma (screenMatrix) não basta. Vale para telas de escala 1, as dos arquivos; uma tela com escala deixaria a origem errada pela diferença. Vazia sem telas ou com id inexistente.
 */
export function screenChain(doc: Doc, id?: string): ScreenChain {
  const target = id ?? currentScreen(doc)?.id;
  const path = target === undefined ? [] : screenPath(doc, target);
  return { x: path.map((s) => s.matrix.tx), y: path.map((s) => s.matrix.ty) };
}

/**
 * Torna `id` a tela atual: doc.timelines[0] volta para a atual de antes e a timeline de `id` vem para timelines[0].
 * Devolve o mesmo objeto quando `id` já é a atual ou não existe. Puro; não é passo de Desfazer e não suja o documento.
 */
export function switchScreen(doc: Doc, id: string): Doc {
  const tree = doc.screens;
  const target = screenById(doc, id);
  const before = currentScreen(doc);
  if (!tree || !target || !target.timeline || !before) return doc;
  const { timeline: incoming, ...targetBare } = target;
  void incoming;
  const screens = tree.screens.map((s): Screen => {
    if (s.id === id) return targetBare;
    if (s.id === before.id) return { ...s, timeline: doc.timelines[0]! };
    return s;
  });
  return { ...doc, timelines: [target.timeline, ...doc.timelines.slice(1)], screens: { ...tree, screens } };
}

/** As cenas para o Scene panel, o Edit Scene, o Go To e o MCP: [sceneName] com telas; senão o nome de cada timeline. */
export function sceneNames(doc: Doc): readonly string[] {
  return doc.screens ? [doc.screens.sceneName] : doc.timelines.map((t) => t.name);
}

/** 'application' quando a raiz é Form; 'presentation' nos outros casos; null sem telas. */
export function screensKind(doc: Doc): 'presentation' | 'application' | null {
  const root = doc.screens?.screens[0];
  if (!root) return null;
  return root.screenType === 'Form' ? 'application' : 'presentation';
}

// ---- Hide Screen ----

/** A marca Hide Screen de uma tela: a gravada, senão a de nascença do tipo (Slide marcada, as outras não). */
export function isScreenHidden(screen: Pick<Screen, 'hidden' | 'screenType'>): boolean {
  return screen.hidden ?? screen.screenType === 'Slide';
}

/** A tela com a marca `hidden`; o campo some quando a marca é a de nascença do tipo. O mesmo objeto se nada muda. */
export function withScreenHidden(screen: Screen, hidden: boolean): Screen {
  const stored = hidden === (screen.screenType === 'Slide') ? undefined : hidden;
  if (stored === screen.hidden) return screen;
  const { hidden: _old, ...bare } = screen;
  return stored === undefined ? bare : { ...bare, hidden: stored };
}

// ---- O índice da árvore ----

/** Posições de uma árvore, numa passada só sobre a pré-ordem. */
export interface ScreenTreeIndex {
  /** id -> índice em screens. */
  readonly at: ReadonlyMap<string, number>;
  /** Índice da mãe; -1 na raiz. */
  readonly parent: readonly number[];
  /** Índice depois da última descendente. */
  readonly end: readonly number[];
  /** Coordenadas da tela -> palco (igual a screenMatrix). */
  readonly matrix: readonly Matrix[];
}

// A árvore é imutável: o índice vale enquanto ela existir.
const indexes = new WeakMap<ScreenTree, ScreenTreeIndex>();

export function screenTreeIndex(tree: ScreenTree): ScreenTreeIndex {
  const known = indexes.get(tree);
  if (known) return known;
  const at = new Map<string, number>();
  const parent: number[] = [];
  const end: number[] = [];
  const matrix: Matrix[] = [];
  tree.screens.forEach((s, i) => {
    at.set(s.id, i);
    const p = s.parent === null ? -1 : (at.get(s.parent) ?? -1);
    parent[i] = p;
    end[i] = i + 1;
    matrix[i] = compose(p < 0 ? IDENTITY : matrix[p]!, s.matrix);
  });
  for (let i = tree.screens.length - 1; i > 0; i--) {
    const p = parent[i]!;
    if (p >= 0 && end[i]! > end[p]!) end[p] = end[i]!;
  }
  const index = { at, parent, end, matrix };
  indexes.set(tree, index);
  return index;
}

// ---- A escolha do Screen Outline ----

/**
 * As telas escolhidas no painel. null = só a atual (o de sempre). Um conjunto = exatamente essas: a atual pode ficar de fora.
 * É sessão: fora do documento e do arquivo; o passo do Desfazer a guarda, como a seleção do palco.
 */
export type ScreenChoice = ReadonlySet<string> | null;

/** A escolha com `ids`: null quando fica vazia ou só com a atual. */
export function screenChoiceOf(current: string, ids: Iterable<string>): ScreenChoice {
  const set = new Set(ids);
  return set.size === 0 || (set.size === 1 && set.has(current)) ? null : set;
}

/** As escolhidas que existem, em pré-ordem; sem nenhuma, a atual. [] sem telas. */
export function chosenScreens(doc: Doc, choice: ScreenChoice): readonly string[] {
  const screens = doc.screens?.screens;
  if (!screens) return [];
  const out = choice ? screens.filter((s) => choice.has(s.id)).map((s) => s.id) : [];
  if (out.length > 0) return out;
  const current = currentScreen(doc);
  return current ? [current.id] : [];
}

/** Todas têm a marca Hide Screen (o visto do menu). false com a lista vazia. */
export function areScreensHidden(doc: Doc, ids: readonly string[]): boolean {
  const tree = doc.screens;
  if (!tree || ids.length === 0) return false;
  const { at } = screenTreeIndex(tree);
  return ids.every((id) => {
    const i = at.get(id);
    return i !== undefined && isScreenHidden(tree.screens[i]!);
  });
}

// ---- As linhas do Screen Outline ----

/** Uma linha do Screen Outline. */
export interface ScreenOutlineRow {
  readonly id: string;
  readonly name: string;
  /** 0 na raiz. */
  readonly depth: number;
  readonly hasChildren: boolean;
  /** Com filhas e não recolhida. */
  readonly open: boolean;
  readonly current: boolean;
  /** Última filha da mãe: a linha pontilhada termina nela. */
  readonly last: boolean;
  /** A marca Hide Screen da tela. */
  readonly hidden: boolean;
  /** Está na escolha do painel; a atual pode ficar de fora. */
  readonly chosen: boolean;
}

/** As linhas visíveis em pré-ordem: as filhas de uma tela recolhida não entram. */
export function screenOutlineRows(doc: Doc, collapsed: ReadonlySet<string>, choice: ScreenChoice = null): readonly ScreenOutlineRow[] {
  const screens = doc.screens?.screens;
  if (!screens) return [];
  const children = new Map<string | null, Screen[]>();
  for (const s of screens) {
    const list = children.get(s.parent);
    if (list) list.push(s);
    else children.set(s.parent, [s]);
  }
  const current = currentScreen(doc)?.id;
  const rows: ScreenOutlineRow[] = [];
  // Pilha explícita (a árvore pode ser funda): cada item sabe a profundidade e se é a última filha.
  const stack: { screen: Screen; depth: number; last: boolean }[] = [];
  const roots = children.get(null) ?? [];
  for (let i = roots.length - 1; i >= 0; i--) stack.push({ screen: roots[i]!, depth: 0, last: i === roots.length - 1 });
  while (stack.length && rows.length <= screens.length) {
    const { screen, depth, last } = stack.pop()!;
    const kids = children.get(screen.id) ?? [];
    const open = kids.length > 0 && !collapsed.has(screen.id);
    rows.push({ id: screen.id, name: screen.name, depth, hasChildren: kids.length > 0, open, current: screen.id === current, last, hidden: isScreenHidden(screen), chosen: choice ? choice.has(screen.id) : screen.id === current });
    if (open) for (let i = kids.length - 1; i >= 0; i--) stack.push({ screen: kids[i]!, depth: depth + 1, last: i === kids.length - 1 });
  }
  return rows;
}
