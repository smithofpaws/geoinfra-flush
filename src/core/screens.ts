// Telas: o documento de Slide Presentation e de Form Application como o original o abre. Regra pura e imutável.
//
// A ideia central: a TELA ATUAL é a única sem `timeline` na lista; a timeline dela mora em `doc.timelines[0]`. Todo código que edita
// `doc.timelines[0]` passa a editar a tela atual sem mudança (palco, Timeline, seleção, tweens, MCP, Desfazer). Trocar de tela só gira
// as timelines (`switchScreen`): não é passo de Desfazer e não suja o documento, como no original.
import { compose, IDENTITY, translation } from './affine';
import type { ScreenChain } from './bitmapSampling';
import { type Doc, type FrameElement, type Layer, type Screen, keyframeAt } from './document';
import type { BackdropContent, EditBackdrop } from './editInPlace';
import type { Box, Point } from './geometry';
import type { Matrix } from './affine';
import { transformElement } from './group';
import { translateShape } from './shape';
import { currentScreen, MAX_SCREEN_DEPTH, screenById, screenChain, screenMatrix, screenPath, screenTimeline, screensKind } from './screenTree';
import { textBox } from './text/element';
import type { FrameContent } from './document';
import type { EditScope } from './editInPlace';
import { planSymbolHistoryStep, type SymbolHistoryPlan, type SymbolLevel } from './symbolEdit';

export * from './screenTree';

// ---- O palco da tela atual ----

/** O que o palco precisa para mostrar a tela atual. */
export interface ScreenStage {
  /** Onde a origem da tela fica no palco: a translação de screenMatrix. */
  readonly offset: Point;
  /**
   * As outras telas, no quadro 1 delas e em coordenadas do palco, cruas (o palco esmaece com fadeContent):
   * - apresentação: as mães, da raiz para dentro, em `below`;
   * - formulário: todas as visíveis menos a atual, em pré-ordem; as de antes da atual em `below` e as de depois em `above`.
   */
  readonly backdrop: EditBackdrop;
  /** O caminho da barra de edição: raiz → atual. */
  readonly crumbs: readonly { readonly id: string; readonly name: string }[];
  /** As translações de cada tela da raiz até esta, por eixo, para a amostragem do bitmap (screenChain). */
  readonly sampling: ScreenChain;
}

const shiftContent = (layer: Layer, dx: number, dy: number): BackdropContent | null => {
  const k = keyframeAt(layer, 0);
  if (!k) return null;
  if (dx === 0 && dy === 0) return { shape: k.shape, elements: k.elements };
  const m = translation(dx, dy);
  return { shape: translateShape(k.shape, dx, dy), elements: k.elements.map((e): FrameElement => transformElement(e, m)) };
};

/** O quadro 1 de uma tela (camadas visíveis de baixo para cima), levado ao palco. Só a translação da matriz composta (escolha do Flush). */
function screenFrameOne(doc: Doc, screen: Screen): readonly BackdropContent[] {
  const timeline = screen.timeline ?? doc.timelines[0];
  if (!timeline) return [];
  const m = screenMatrix(doc, screen.id);
  const out: BackdropContent[] = [];
  for (let i = timeline.layers.length - 1; i >= 0; i--) {
    const layer = timeline.layers[i]!;
    if (!layer.visible || layer.layerType === 'folder') continue;
    const c = shiftContent(layer, m.tx, m.ty);
    if (c) out.push(c);
  }
  return out;
}

/** O parâmetro de componente `name` de uma tela, como texto; undefined se não existe. */
function paramText(screen: Screen, name: string): string | undefined {
  const p = screen.params.find((x) => x.name === name);
  if (!p) return undefined;
  if (typeof p.value === 'string') return p.value;
  return p.value[p.listIndex ?? 0];
}

/** O quadro 1 da própria tela `id`, em coordenadas do palco, cru: o que a miniatura do Screen Outline desenha entre o fundo de baixo e o de cima. [] se o id não existe. */
export function screenOwnContent(doc: Doc, id: string): readonly BackdropContent[] {
  const s = screenById(doc, id);
  return s ? screenFrameOne(doc, s) : [];
}

/** null sem telas. `id` padrão: a atual. A miniatura pede o palco de cada tela. */
export function screenStage(doc: Doc, id?: string): ScreenStage | null {
  const tree = doc.screens;
  if (!tree) return null;
  const target = id ?? currentScreen(doc)?.id;
  const path = target === undefined ? [] : screenPath(doc, target);
  const at = path.at(-1);
  if (!at) return null;
  const m = screenMatrix(doc, at.id);
  const below: BackdropContent[] = [];
  const above: BackdropContent[] = [];
  const byId = new Map(tree.screens.map((s) => [s.id, s]));
  const application = screensKind(doc) === 'application';
  {
    const mothers = new Set(path.slice(0, -1).map((s) => s.id));
    const visible = (s: Screen): boolean => {
      for (let cur: Screen | undefined = s, n = 0; cur && n <= MAX_SCREEN_DEPTH; cur = cur.parent === null ? undefined : byId.get(cur.parent), n++) {
        if (paramText(cur, 'visible') === 'false') return false;
      }
      return true;
    };
    let seen = false;
    const extras: Screen[] = [];
    const own: Screen[] = [];
    const motherContent: BackdropContent[] = [];
    const inSubtree = (s: Screen): boolean => {
      for (let cur: Screen | undefined = s, n = 0; cur && n <= MAX_SCREEN_DEPTH; cur = cur.parent === null ? undefined : byId.get(cur.parent), n++) {
        if (cur.id === at.id) return true;
      }
      return false;
    };
    for (const s of tree.screens) {
      if (s.id === at.id) {
        seen = true;
        continue;
      }
      // Apresentação: as mães e, como o original desenha, toda tela visível que não é Slide (telas sem tipo; as Slide que não são mães ficam de fora).
      if (!application && !mothers.has(s.id) && s.screenType === 'Slide') continue;
      if ((application || !mothers.has(s.id)) && !visible(s)) continue;
      if (application) (seen ? above : below).push(...screenFrameOne(doc, s));
      else if (mothers.has(s.id)) motherContent.push(...screenFrameOne(doc, s));
      else (inSubtree(s) ? own : extras).push(s);
    }
    // Ordem conferida em scr-raw: as telas sem tipo de fora da subárvore da atual por baixo, depois as mães, depois as descendentes da atual; tudo abaixo dela.
    const stacked = (list: readonly Screen[]): BackdropContent[] => list.flatMap((x) => screenFrameOne(doc, x));
    below.push(...stacked(extras), ...motherContent, ...stacked(own));
  }
  return {
    offset: [m.tx, m.ty],
    backdrop: { below, above },
    crumbs: path.map((s) => ({ id: s.id, name: s.name })),
    sampling: screenChain(doc, at.id),
  };
}

/** As caixas dos textos que o palco de `id` desenha (a tela e o fundo), em coordenadas do palco: o `ignore` do compare. */
export function screenTextBoxes(doc: Doc, id: string): readonly Box[] {
  const stage = screenStage(doc, id);
  const timeline = screenTimeline(doc, id);
  if (!stage || !timeline) return [];
  const boxes: Box[] = [];
  // A matriz de cada elemento é relativa à do grupo de fora: o texto de dentro de grupos e instâncias leva a composição de todas.
  const walk = (elements: readonly FrameElement[], outer: Matrix): void => {
    for (const e of elements) {
      const total = compose(outer, e.matrix ?? IDENTITY);
      const b = textBox({ ...e, matrix: total });
      if (b) boxes.push(b);
      else if (e.elements.length) walk(e.elements, total);
    }
  };
  const [ox, oy] = stage.offset;
  for (const layer of timeline.layers) {
    if (!layer.visible || layer.layerType === 'folder') continue;
    const k = keyframeAt(layer, 0);
    if (k) walk(k.elements, translation(ox, oy));
  }
  for (const c of [...stage.backdrop.below, ...stage.backdrop.above]) walk(c.elements, IDENTITY);
  return boxes;
}

// ---- O Screen Outline ----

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
}

/** As linhas visíveis em pré-ordem: as filhas de uma tela recolhida não entram. */
export function screenOutlineRows(doc: Doc, collapsed: ReadonlySet<string>): readonly ScreenOutlineRow[] {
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
    rows.push({ id: screen.id, name: screen.name, depth, hasChildren: kids.length > 0, open, current: screen.id === current, last });
    if (open) for (let i = kids.length - 1; i >= 0; i--) stack.push({ screen: kids[i]!, depth: depth + 1, last: i === kids.length - 1 });
  }
  return rows;
}

export type ScreenOutlineKey = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight' | 'Home' | 'End';
export type ScreenOutlineMove =
  | { readonly kind: 'pick'; readonly id: string }
  | { readonly kind: 'collapse'; readonly id: string }
  | { readonly kind: 'expand'; readonly id: string }
  | { readonly kind: 'none' };

const NONE: ScreenOutlineMove = { kind: 'none' };

/** A tecla no painel, como uma árvore do Windows. Recolher e expandir não trocam de tela. */
export function screenOutlineKey(rows: readonly ScreenOutlineRow[], key: ScreenOutlineKey): ScreenOutlineMove {
  const at = rows.findIndex((r) => r.current);
  const row = rows[at];
  if (!row) return NONE;
  const pick = (i: number): ScreenOutlineMove => {
    const to = rows[i];
    return to && i !== at ? { kind: 'pick', id: to.id } : NONE;
  };
  switch (key) {
    case 'ArrowDown':
      return pick(at + 1);
    case 'ArrowUp':
      return pick(at - 1);
    case 'Home':
      return pick(0);
    case 'End':
      return pick(rows.length - 1);
    case 'ArrowLeft': {
      if (row.open) return { kind: 'collapse', id: row.id };
      for (let i = at - 1; i >= 0; i--) if (rows[i]!.depth < row.depth) return pick(i);
      return NONE;
    }
    case 'ArrowRight': {
      if (row.hasChildren && !row.open) return { kind: 'expand', id: row.id };
      return row.open ? pick(at + 1) : NONE;
    }
  }
}

// ---- A sessão ----

/** O que cada aba lembra das telas. É sessão: fora do documento, do arquivo e do Desfazer. */
export interface ScreenSession {
  readonly collapsed: ReadonlySet<string>;
  /** Largura do painel em px (a divisória arrasta). */
  readonly outlineWidth: number;
  /** Window > Other Panels > Screens desmarcado. */
  readonly outlineHidden: boolean;
  /** Uma linha foi clicada ou escolhida pelo teclado: o Properties mostra "Screen" até o palco ganhar um clique ou a seleção mudar. */
  readonly picked: boolean;
  /** O quadro e a camada (pelo id) de cada tela ao sair dela. Ao voltar: o lembrado, senão o quadro 0 e a camada 0. */
  readonly memory: ReadonlyMap<string, { readonly frame: number; readonly layerId: string }>;
}
export const SCREEN_OUTLINE_WIDTH = 95;
export const SCREEN_OUTLINE_MIN_WIDTH = 60;
export const SCREEN_OUTLINE_MAX_WIDTH = 400;

export function initialScreenSession(): ScreenSession {
  return { collapsed: new Set(), outlineWidth: SCREEN_OUTLINE_WIDTH, outlineHidden: false, picked: false, memory: new Map() };
}

// ---- Properties ----

/** O que o Properties mostra para uma tela. */
export interface ScreenPropertiesView {
  readonly name: string;
  readonly instanceName: string;
  readonly className: string;
  /** Marcado na Slide; desmarcado na Form e na sem tipo. */
  readonly autoSnap: boolean;
}

export function screenProperties(doc: Doc, id: string): ScreenPropertiesView | null {
  const s = screenById(doc, id);
  if (!s) return null;
  return { name: s.name, instanceName: s.instanceName ?? s.name, className: s.className ?? '', autoSnap: s.screenType === 'Slide' };
}

// ---- Menus ----

/** O que um documento de telas muda nos menus. As chaves casam com o rótulo ou com o `command` do item (AppBar). */
export interface ScreensMenuState {
  readonly disabled: readonly string[];
  readonly hidden: readonly string[];
  readonly checked: readonly string[];
}

/** Desligados num documento de telas até o. */
export const SCREENS_DOCUMENT_DISABLED: readonly string[] = [
  'Test Movie', 'Test Scene', 'Publish', 'Publish Preview', 'Export Image...', 'Export Movie...', 'Export HTML Canvas...', 'Print...',
  'Insert Screen', 'Insert Nested Screen',
];

/**
 * - Sem telas: disabled ['Screens'], hidden ['Insert Screen', 'Insert Nested Screen'].
 * - Com telas: disabled SCREENS_DOCUMENT_DISABLED, hidden ['Insert Scene'], checked ['Screens'] se o painel está visível.
 */
export function screensMenuState(doc: Doc, outlineHidden: boolean): ScreensMenuState {
  if (!doc.screens) return { disabled: ['Screens'], hidden: ['Insert Screen', 'Insert Nested Screen'], checked: [] };
  return { disabled: SCREENS_DOCUMENT_DISABLED, hidden: ['Insert Scene'], checked: outlineHidden ? [] : ['Screens'] };
}

// ---- Nomes (regra do original; criar e renomear são, a regra vale já para o .nfl) ----

/** Nome de tela válido: não vazio e sem espaço (acento e hífen passam). */
export function isValidScreenName(name: string): boolean {
  return name.length > 0 && !/\s/.test(name);
}

// ---- Desfazer ----

/** O plano do Ctrl+Z e do Ctrl+Y com telas: os de symbolEdit mais a troca para a tela do passo. */
export type ScreenHistoryPlan = SymbolHistoryPlan | { readonly kind: 'switchScreen' };

/**
 * Decisão 1: o Ctrl+Z sempre desfaz e mostra a tela onde o passo foi feito (o original alterna as telas sem desfazer). Quando o passo foi
 * gravado noutra tela e não há símbolo aberto agora: 'switchScreen' (o App devolve o documento do passo, que já leva a tela atual dele, e a vista
 * dele). Nos outros casos, o plano do símbolo sem mudança: com um símbolo aberto o Ctrl+Z continua parando no começo da edição.
 */
export function planScreenHistoryStep(
  direction: 'undo' | 'redo',
  target: { readonly doc: Doc; readonly levels: readonly SymbolLevel[]; readonly scope: EditScope | null } | undefined,
  current: { readonly doc: Doc; readonly levels: readonly SymbolLevel[]; readonly scope: EditScope | null },
  root: FrameContent | undefined,
): ScreenHistoryPlan {
  if (target && current.levels.length === 0 && currentScreen(target.doc)?.id !== currentScreen(current.doc)?.id) return { kind: 'switchScreen' };
  return planSymbolHistoryStep(direction, target, current, root);
}
