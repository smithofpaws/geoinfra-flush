// Telas: o documento de Slide Presentation e de Form Application como o original o abre. Regra pura e imutável.
//
// A ideia central: a TELA ATUAL é a única sem `timeline` na lista; a timeline dela mora em `doc.timelines[0]`. Todo código que edita
// `doc.timelines[0]` passa a editar a tela atual sem mudança (palco, Timeline, seleção, tweens, MCP, Desfazer). Trocar de tela só gira
// as timelines (`switchScreen`): não é passo de Desfazer e não suja o documento, como no original.
import { IDENTITY, translation } from './affine';
import type { ScreenChain } from './bitmapSampling';
import { type Doc, type FrameElement, type Layer, type Screen, keyframeAt } from './document';
import type { BackdropContent, EditBackdrop } from './editInPlace';
import type { Box, Point } from './geometry';
import { transformElement } from './group';
import { translateShape } from './shape';
import { canInsertScreen } from './screenEdit';
import { currentScreen, MAX_SCREEN_DEPTH, screenById, screenChain, screenMatrix, screenPath, screenTimeline, screensKind, paramText, type ScreenOutlineRow } from './screenTree';
import { textBoxesIn } from './text/element';
import type { FrameContent } from './document';
import type { EditScope } from './editInPlace';
import { tidySeparators } from './menuPrune';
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
  const [ox, oy] = stage.offset;
  for (const layer of timeline.layers) {
    if (!layer.visible || layer.layerType === 'folder') continue;
    const k = keyframeAt(layer, 0);
    if (k) boxes.push(...textBoxesIn(k.elements, translation(ox, oy)));
  }
  for (const c of [...stage.backdrop.below, ...stage.backdrop.above]) boxes.push(...textBoxesIn(c.elements, IDENTITY));
  return boxes;
}

// ---- O Screen Outline ----

export type ScreenOutlineKey = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight' | 'Home' | 'End' | 'Delete' | 'Backspace' | 'F2';
export type ScreenOutlineMove =
  | { readonly kind: 'pick'; readonly id: string }
  | { readonly kind: 'collapse'; readonly id: string }
  | { readonly kind: 'expand'; readonly id: string }
  | { readonly kind: 'delete'; readonly id: string }
  | { readonly kind: 'rename'; readonly id: string }
  | { readonly kind: 'none' };

const NONE: ScreenOutlineMove = { kind: 'none' };

/** A tecla no painel, como uma árvore do Windows. Recolher e expandir não trocam de tela. Delete e Backspace apagam a atual (na raiz, nada, como o −); F2 renomeia a atual. */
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
    case 'Delete':
    case 'Backspace':
      return row.depth === 0 ? NONE : { kind: 'delete', id: row.id };
    case 'F2':
      return { kind: 'rename', id: row.id };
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

/** O item do Flush no Control: toca a apresentação a partir da tela atual (o original só começa na primeira). */
export const TEST_FROM_CURRENT_SLIDE_LABEL = 'Test Movie from Current Slide';

/**
 * Desligados em todo documento de telas: as saídas do filme que a apresentação não tem (o Test Movie toca pela página e o Test Scene age só pela tecla, então ficam
 * de fora; o Play All Scenes não tem cenas a tocar em sequência). O Insert Screen e o Insert Nested Screen só se desligam no formulário.
 */
export const SCREENS_DOCUMENT_DISABLED: readonly string[] = [
  'Publish', 'Publish Preview', 'Export Image...', 'Export Movie...', 'Print...', 'Play All Scenes',
];
/** O formulário fica sem o Test Movie e o Test Scene (nada a tocar), sem o Export HTML Canvas (só a apresentação tem a página) e sem os dois Insert (a tela nova seria Form). */
const SCREENS_FORM_DISABLED: readonly string[] = [...SCREENS_DOCUMENT_DISABLED, 'Test Movie', 'Test Scene', 'Export HTML Canvas...', 'Insert Screen', 'Insert Nested Screen'];

/**
 * `flushOptions` = "Enable Flush specific options" efetivo (preferência como parâmetro).
 * - Sem telas: disabled ['Screens', ITEM], hidden ['Insert Screen', 'Insert Nested Screen', ITEM] (ITEM = TEST_FROM_CURRENT_SLIDE_LABEL).
 * - Apresentação: disabled SCREENS_DOCUMENT_DISABLED (mais ITEM sem as opções), hidden ['Insert Scene', 'Test Scene', 'Play All Scenes'] (mais ITEM sem as opções). Como o original, o Control
 *   de um documento de telas não tem Test Scene nem Play All Scenes; o Test Scene escondido não fica cinza, porque o atalho dele continua valendo.
 * - Formulário: disabled SCREENS_FORM_DISABLED mais ITEM (a tela nova seria Form e não há o que tocar: fora do escopo), hidden ['Insert Scene', 'Test Scene', 'Play All Scenes', ITEM].
 * - checked ['Screens'] se o painel está visível.
 */
export function screensMenuState(doc: Doc, outlineHidden: boolean, flushOptions: boolean): ScreensMenuState {
  if (!doc.screens) return { disabled: ['Screens', TEST_FROM_CURRENT_SLIDE_LABEL], hidden: ['Insert Screen', 'Insert Nested Screen', TEST_FROM_CURRENT_SLIDE_LABEL], checked: [] };
  const checked = outlineHidden ? [] : ['Screens'];
  const hidden = ['Insert Scene', 'Test Scene', 'Play All Scenes'];
  if (!canInsertScreen(doc)) return { disabled: [...SCREENS_FORM_DISABLED, TEST_FROM_CURRENT_SLIDE_LABEL], hidden: [...hidden, TEST_FROM_CURRENT_SLIDE_LABEL], checked };
  if (!flushOptions) return { disabled: [...SCREENS_DOCUMENT_DISABLED, TEST_FROM_CURRENT_SLIDE_LABEL], hidden: [...hidden, TEST_FROM_CURRENT_SLIDE_LABEL], checked };
  return { disabled: SCREENS_DOCUMENT_DISABLED, hidden, checked };
}

// ---- O menu de contexto do Screen Outline ----

/** Os rótulos do original, sem "&". */
export type ScreenMenuItem =
  | 'Insert Screen' | 'Insert Nested Screen' | 'Form' | 'Slide' | 'Saved Templates...'
  | 'Cut' | 'Copy' | 'Paste' | 'Paste Nested Screen' | 'Delete Screen' | 'Hide Screen';
export type ScreenMenuEntry = ScreenMenuItem | 'separator' | { readonly submenu: 'Insert Screen Type'; readonly items: readonly (ScreenMenuItem | 'separator')[] };

/** O menu de uma linha, na ordem do original (o do vazio do painel não existe). */
export const SCREEN_CONTEXT_MENU: readonly ScreenMenuEntry[] = [
  'Insert Screen', 'Insert Nested Screen',
  { submenu: 'Insert Screen Type', items: ['Form', 'Slide', 'separator', 'Saved Templates...'] },
  'separator',
  'Cut', 'Copy', 'Paste', 'Paste Nested Screen',
  'separator',
  'Delete Screen', 'Hide Screen',
];

/** O que cada item que funciona pede ao App; os outros ficam visíveis e inertes (a tabela, não um `if`). */
export const SCREEN_MENU_ROUTES: Readonly<Partial<Record<ScreenMenuItem, 'insert' | 'insertNested' | 'delete'>>> = {
  'Insert Screen': 'insert',
  'Insert Nested Screen': 'insertNested',
  'Delete Screen': 'delete',
};

export interface ScreenMenuView {
  readonly items: readonly ScreenMenuEntry[];
  readonly enabled: ReadonlySet<ScreenMenuItem>;
  readonly checked: ReadonlySet<ScreenMenuItem>;
}

const ALL_MENU_ITEMS: readonly ScreenMenuItem[] = SCREEN_CONTEXT_MENU.flatMap((e) => (typeof e === 'object' ? e.items : [e])).filter((e): e is ScreenMenuItem => e !== 'separator');

/**
 * O menu de contexto de uma linha. items: SCREEN_CONTEXT_MENU sem os de `hidden` (os separadores sobrando e o submenu vazio saem). enabled: todos menos Cut e Delete Screen na raiz
 * (que não se corta nem se apaga), o Form sempre (Form Application fica fora) e Insert Screen e Insert Nested Screen no formulário. checked: Hide Screen nas telas Slide.
 */
export function screenContextMenu(doc: Doc, id: string, hidden: ReadonlySet<ScreenMenuItem>): ScreenMenuView {
  const screen = screenById(doc, id);
  const root = screen?.parent === null;
  const off = new Set<ScreenMenuItem>(['Form']);
  if (root) for (const item of ['Cut', 'Delete Screen'] as const) off.add(item);
  if (!canInsertScreen(doc)) for (const item of ['Insert Screen', 'Insert Nested Screen'] as const) off.add(item);
  const shown = (list: readonly (ScreenMenuItem | 'separator')[]) => tidySeparators(list.filter((item) => item === 'separator' || !hidden.has(item)));
  const items = tidySeparators(
    SCREEN_CONTEXT_MENU.flatMap((entry): ScreenMenuEntry[] => {
      if (typeof entry !== 'object') return entry === 'separator' || !hidden.has(entry) ? [entry] : [];
      const inside = shown(entry.items);
      return inside.length > 0 ? [{ submenu: entry.submenu, items: inside }] : [];
    }),
  );
  return {
    items,
    enabled: new Set(ALL_MENU_ITEMS.filter((item) => !off.has(item))),
    checked: new Set<ScreenMenuItem>(screen?.screenType === 'Slide' ? ['Hide Screen'] : []),
  };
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
