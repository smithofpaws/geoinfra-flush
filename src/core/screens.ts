// Telas: o documento de Slide Presentation e de Form Application como o original o abre. Regra pura e imutável.
//
// A ideia central: a TELA ATUAL é a única sem `timeline` na lista; a timeline dela mora em `doc.timelines[0]`. Todo código que edita
// `doc.timelines[0]` passa a editar a tela atual sem mudança (palco, Timeline, seleção, tweens, MCP, Desfazer). Trocar de tela só gira
// as timelines (`switchScreen`): não é passo de Desfazer e não suja o documento, como no original.
import { IDENTITY, translation } from './affine';
import type { ScreenChain } from './bitmapSampling';
import { type Doc, type FrameElement, type Layer, keyframeAt } from './document';
import type { BackdropContent, EditBackdrop } from './editInPlace';
import type { Box, Point } from './geometry';
import { transformElement } from './group';
import { translateShape } from './shape';
import { canDeleteScreens, canInsertScreen } from './screenEdit';
import { areScreensHidden, chosenScreens, currentScreen, isScreenHidden, screenById, screenChoiceOf, screenChain, screenMatrix, screenPath, screenTimeline, screenTreeIndex, paramText, type ScreenChoice, type ScreenOutlineRow } from './screenTree';
import { textBoxesIn } from './text/element';
import type { FrameContent } from './document';
import type { EditScope } from './editInPlace';
import { singleLayer } from './layers';
import { tidySeparators } from './menuPrune';
import { commitStageSelection, stageHoldsEdits } from './multiLayer';
import { enterScene, leaveScene, sceneView, unSceneView, type SceneMemories, type SceneTrack } from './scenes';
import { exitSymbolLevels, planSymbolHistoryStep, type StageViewState, type SymbolHistoryPlan, type SymbolLevel, type SymbolMemories, type SymbolSession } from './symbolEdit';

export * from './screenTree';

// ---- O palco da tela atual ----

/** O que o palco precisa para mostrar a tela atual. */
export interface ScreenStage {
  /** Onde a origem da tela fica no palco: a translação de screenMatrix. */
  readonly offset: Point;
  /**
   * As outras telas, no quadro 1 delas e em coordenadas do palco, cruas (o palco esmaece com fadeContent), na ordem do screenPaintOrder:
   * as mães e as demais em `below`, as descendentes da atual em `above`.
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
function screenFrameOne(doc: Doc, id: string): readonly BackdropContent[] {
  const tree = doc.screens!;
  const index = screenTreeIndex(tree);
  const at = index.at.get(id)!;
  const timeline = tree.screens[at]!.timeline ?? doc.timelines[0];
  if (!timeline) return [];
  const m = index.matrix[at]!;
  const out: BackdropContent[] = [];
  for (let i = timeline.layers.length - 1; i >= 0; i--) {
    const layer = timeline.layers[i]!;
    if (!layer.visible || layer.layerType === 'folder') continue;
    const c = shiftContent(layer, m.tx, m.ty);
    if (c) out.push(c);
  }
  return out;
}

/**
 * As outras telas que o palco de `id` (padrão: a atual) mostra, de baixo para cima: `below` antes dela, `above` depois (as descendentes
 * dela). Como o original: cada mãe por baixo das filhas, irmãs na ordem do painel, com a filha do caminho até a atual por último. As mães
 * aparecem sempre; fora do caminho, uma tela marcada (Hide Screen) ou com `visible` "false" some com as descendentes. null sem telas ou com
 * id inexistente.
 */
export function screenPaintOrder(doc: Doc, id?: string): { readonly below: readonly string[]; readonly above: readonly string[] } | null {
  const tree = doc.screens;
  const target = id ?? currentScreen(doc)?.id;
  if (!tree || target === undefined) return null;
  const { at, parent, end } = screenTreeIndex(tree);
  const self = at.get(target);
  if (self === undefined) return null;
  const path: number[] = [];
  for (let i = self; i >= 0; i = parent[i]!) path.push(i);
  path.reverse();
  const range = (out: string[], from: number, to: number): void => {
    for (let i = from; i < to; ) {
      const s = tree.screens[i]!;
      if (isScreenHidden(s) || paramText(s, 'visible') === 'false') i = end[i]!;
      else {
        out.push(s.id);
        i++;
      }
    }
  };
  const below: string[] = [];
  const above: string[] = [];
  for (let k = 0; k < path.length - 1; k++) {
    const mother = path[k]!;
    const child = path[k + 1]!;
    below.push(tree.screens[mother]!.id);
    range(below, mother + 1, child);
    range(below, end[child]!, end[mother]!);
  }
  range(above, self + 1, end[self]!);
  return { below, above };
}

/** O que a miniatura desenha, em coordenadas do palco e cru: o conteúdo da tela (`faded` = marcada, vai a 50%) e o das descendentes que o palco dela mostra (sempre a 50%). As mães e as irmãs não entram. */
export interface ScreenThumbnail {
  readonly own: readonly BackdropContent[];
  readonly faded: boolean;
  readonly children: readonly BackdropContent[];
}

export function screenThumbnail(doc: Doc, id: string): ScreenThumbnail | null {
  const screen = screenById(doc, id);
  const order = screenPaintOrder(doc, id);
  if (!screen || !order) return null;
  return { own: screenFrameOne(doc, id), faded: isScreenHidden(screen), children: order.above.flatMap((x) => screenFrameOne(doc, x)) };
}

/** null sem telas. `id` padrão: a atual. */
export function screenStage(doc: Doc, id?: string): ScreenStage | null {
  const tree = doc.screens;
  if (!tree) return null;
  const target = id ?? currentScreen(doc)?.id;
  const order = target === undefined ? null : screenPaintOrder(doc, target);
  if (!order) return null;
  const path = screenPath(doc, target!);
  const at = path.at(-1);
  if (!at) return null;
  const m = screenMatrix(doc, at.id);
  return {
    offset: [m.tx, m.ty],
    backdrop: { below: order.below.flatMap((x) => screenFrameOne(doc, x)), above: order.above.flatMap((x) => screenFrameOne(doc, x)) },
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
  /** Shift+Up e Shift+Down: a escolha muda, a atual fica. */
  | { readonly kind: 'choose'; readonly choice: ScreenChoice }
  | { readonly kind: 'collapse'; readonly id: string }
  | { readonly kind: 'expand'; readonly id: string }
  /** Apaga as escolhidas. */
  | { readonly kind: 'delete' }
  | { readonly kind: 'rename'; readonly id: string }
  | { readonly kind: 'none' };

const NONE: ScreenOutlineMove = { kind: 'none' };

/**
 * A tecla no painel, como uma árvore do Windows. Recolher e expandir não trocam de tela. Delete e Backspace apagam as escolhidas (só a raiz: nada, como o −);
 * F2 renomeia a atual. Como o original, Shift+Up e Shift+Down escolhem a atual mais a linha vizinha, sem estender, e Shift com Home ou End não faz nada.
 */
export function screenOutlineKey(rows: readonly ScreenOutlineRow[], key: ScreenOutlineKey, shift = false): ScreenOutlineMove {
  const at = rows.findIndex((r) => r.current);
  const row = rows[at];
  if (!row) return NONE;
  const pick = (i: number): ScreenOutlineMove => {
    const to = rows[i];
    return to && i !== at ? { kind: 'pick', id: to.id } : NONE;
  };
  if (shift) {
    if (key === 'Home' || key === 'End') return NONE;
    if (key === 'ArrowUp' || key === 'ArrowDown') {
      const near = rows[key === 'ArrowUp' ? at - 1 : at + 1];
      return near ? { kind: 'choose', choice: screenChoiceOf(row.id, [row.id, near.id]) } : NONE;
    }
  }
  // Com várias escolhidas, Home e End na própria atual deixam só ela.
  const many = rows.some((r) => r.chosen !== r.current);
  const edge = (i: number): ScreenOutlineMove => (i === at && many ? { kind: 'pick', id: row.id } : pick(i));
  switch (key) {
    case 'ArrowDown':
      return pick(at + 1);
    case 'ArrowUp':
      return pick(at - 1);
    case 'Home':
      return edge(0);
    case 'End':
      return edge(rows.length - 1);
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
      return rows.some((r) => r.chosen && r.depth > 0) ? { kind: 'delete' } : NONE;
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
  /** As telas escolhidas no painel; null = só a atual. */
  readonly choice: ScreenChoice;
  /** O quadro e a camada (pelo id) de cada tela ao sair dela. Ao voltar: o lembrado, senão o quadro 0 e a camada 0. */
  readonly memory: ReadonlyMap<string, { readonly frame: number; readonly layerId: string }>;
}
export const SCREEN_OUTLINE_WIDTH = 95;
export const SCREEN_OUTLINE_MIN_WIDTH = 60;
export const SCREEN_OUTLINE_MAX_WIDTH = 400;

export function initialScreenSession(): ScreenSession {
  return { collapsed: new Set(), outlineWidth: SCREEN_OUTLINE_WIDTH, outlineHidden: false, picked: false, choice: null, memory: new Map() };
}

// ---- Sair e entrar numa tela ----

/** O que fica ao sair da tela atual: símbolo e edição no lugar fechados, a seleção com edição FUNDIDA, a memória de quadro e camada da tela gravada. */
export interface ScreenLeave {
  readonly real: Doc;
  /** A memória de cenas com a atual dentro. */
  readonly scenes: SceneMemories;
  readonly symbols: SymbolMemories;
  readonly memory: ScreenSession['memory'];
  /** Havia edição: a vista vai a Show Frame. */
  readonly edited: boolean;
}

/**
 * Sai da tela atual. A memória da tela guarda só o quadro e a camada, então a seleção levantada é fundida aqui: sem isto a forma movida e não solta se
 * perderia na troca. Não grava passo.
 */
export function leaveScreen(session: SymbolSession, track: SceneTrack, scenes: SceneMemories, memory: ScreenSession['memory']): ScreenLeave {
  const exited = exitSymbolLevels(session, 0);
  const left = leaveScene(exited.state);
  const sceneId = track.ids[track.current]!;
  const nextScenes = new Map(scenes);
  nextScenes.set(sceneId, left.memory);
  const selection = left.memory.state.selection;
  const doc = selection && stageHoldsEdits(selection) ? commitStageSelection(left.doc, selection) : left.doc;
  const real = unSceneView(doc, track.current);
  const nextMemory = new Map(memory);
  const screen = currentScreen(real);
  if (screen) nextMemory.set(screen.id, { frame: left.memory.state.frame, layerId: left.memory.layerId });
  return { real, scenes: nextScenes, symbols: exited.memory, memory: nextMemory, edited: left.exitedEdit || session.levels.length > 0 };
}

/** O palco da tela atual de `next`: quadro e camada lembrados, senão quadro 0 e camada 0; sem seleção. */
export function enterScreen(next: Doc, track: SceneTrack, memory: ScreenSession['memory']): StageViewState {
  const screen = currentScreen(next);
  const back = screen ? memory.get(screen.id) : undefined;
  return enterScene(
    sceneView(next, track.current),
    back ? { state: { selection: null, subselection: null, pen: null, scope: null, layers: singleLayer(0), parked: [], frame: back.frame, cells: null }, layerId: back.layerId, contents: [] } : undefined,
  );
}

// ---- Properties ----

/** O que o Properties mostra para uma tela. */
export interface ScreenPropertiesView {
  readonly name: string;
  readonly instanceName: string;
  readonly className: string;
  /** Marcado na Slide; desmarcado na Form e na sem tipo. */
  readonly autoSnap: boolean;
  /** Só com duas ou mais telas escolhidas: o nome fica vazio e só de leitura. */
  readonly many?: true;
}

export function screenProperties(doc: Doc, id: string): ScreenPropertiesView | null {
  const s = screenById(doc, id);
  if (!s) return null;
  return { name: s.name, instanceName: s.instanceName ?? s.name, className: s.className ?? '', autoSnap: s.screenType === 'Slide' };
}

/** O painel das escolhidas. Uma: o dela. Duas ou mais, como o original: sem nome, a Class comum ou '---' e o Autosnap só se todas têm. null sem nenhuma. */
export function chosenScreenProperties(doc: Doc, ids: readonly string[]): ScreenPropertiesView | null {
  if (ids.length < 2) return ids.length === 1 ? screenProperties(doc, ids[0]!) : null;
  const byId = new Map((doc.screens?.screens ?? []).map((s) => [s.id, s]));
  const views = ids.map((id) => byId.get(id)!);
  const className = views[0]!.className ?? '';
  return {
    name: '---',
    instanceName: '',
    className: views.every((s) => (s.className ?? '') === className) ? className : '---',
    autoSnap: views.every((s) => s.screenType === 'Slide'),
    many: true,
  };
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
  'Publish', 'Publish Preview', 'Print...', 'Play All Scenes',
];
/** O formulário fica sem o Test Movie e o Test Scene (nada a tocar), sem o Export HTML Canvas, o Export Movie e o Export Image (só a apresentação tem a página, o filme e a imagem de slides) e sem os dois Insert (a tela nova seria Form). */
const SCREENS_FORM_DISABLED: readonly string[] = [...SCREENS_DOCUMENT_DISABLED, 'Export Image...', 'Export Movie...', 'Test Movie', 'Test Scene', 'Export HTML Canvas...', 'Insert Screen', 'Insert Nested Screen'];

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
  | 'Insert Screen' | 'Insert Nested Screen' | 'Form' | 'Slide'
  | 'Cut' | 'Copy' | 'Paste' | 'Paste Nested Screen' | 'Delete Screen' | 'Hide Screen';
export type ScreenMenuEntry = ScreenMenuItem | 'separator' | { readonly submenu: 'Insert Screen Type'; readonly items: readonly (ScreenMenuItem | 'separator')[] };

/** O menu de uma linha, na ordem do original (o do vazio do painel não existe), sem os templates de tela. */
export const SCREEN_CONTEXT_MENU: readonly ScreenMenuEntry[] = [
  'Insert Screen', 'Insert Nested Screen',
  { submenu: 'Insert Screen Type', items: ['Form', 'Slide'] },
  'separator',
  'Cut', 'Copy', 'Paste', 'Paste Nested Screen',
  'separator',
  'Delete Screen', 'Hide Screen',
];

export type ScreenMenuRoute = 'insert' | 'insertNested' | 'insertType' | 'cut' | 'copy' | 'paste' | 'pasteNested' | 'delete' | 'toggleHidden';

/** O que cada item pede ao App (o Form fica de fora: Form Application não é do escopo). */
export const SCREEN_MENU_ROUTES: Readonly<Record<Exclude<ScreenMenuItem, 'Form'>, ScreenMenuRoute>> = {
  'Insert Screen': 'insert',
  'Insert Nested Screen': 'insertNested',
  Slide: 'insertType',
  Cut: 'cut',
  Copy: 'copy',
  Paste: 'paste',
  'Paste Nested Screen': 'pasteNested',
  'Delete Screen': 'delete',
  'Hide Screen': 'toggleHidden',
};

/** As telas em que o Ctrl+C e o Ctrl+X agem: as escolhidas, com o foco no Screen Outline; null = o palco, como sempre. */
export function screenKeyTargets(doc: Doc, choice: ScreenChoice, outlineActive: boolean): readonly string[] | null {
  return outlineActive && currentScreen(doc) ? chosenScreens(doc, choice) : null;
}

export interface ScreenMenuView {
  readonly items: readonly ScreenMenuEntry[];
  readonly enabled: ReadonlySet<ScreenMenuItem>;
  readonly checked: ReadonlySet<ScreenMenuItem>;
}

const ALL_MENU_ITEMS: readonly ScreenMenuItem[] = SCREEN_CONTEXT_MENU.flatMap((e) => (typeof e === 'object' ? e.items : [e])).filter((e): e is ScreenMenuItem => e !== 'separator');

/**
 * O menu de contexto de uma linha, com as escolhidas `ids`. items: SCREEN_CONTEXT_MENU sem os de `hidden` (os separadores sobrando e o submenu vazio saem). enabled: todos menos Cut e Delete Screen com a raiz atual ou
 * só a raiz escolhida (ela não se corta nem se apaga), o Form sempre (Form Application fica fora) e os três Insert no formulário; Paste e Paste Nested Screen ficam
 * ligados, como no original. checked: Hide Screen quando todas as escolhidas têm a marca.
 */
export function screenContextMenu(doc: Doc, ids: readonly string[], hidden: ReadonlySet<ScreenMenuItem>): ScreenMenuView {
  const off = new Set<ScreenMenuItem>(['Form']);
  if (!canDeleteScreens(doc, ids)) for (const item of ['Cut', 'Delete Screen'] as const) off.add(item);
  if (!canInsertScreen(doc)) for (const item of ['Insert Screen', 'Insert Nested Screen', 'Slide'] as const) off.add(item);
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
    checked: new Set<ScreenMenuItem>(areScreensHidden(doc, ids) ? ['Hide Screen'] : []),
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
