// Menu de contexto do palco: as listas do original por alvo, o que o botão direito faz com a seleção, o que cada ferramenta faz com ele, para onde
// cada item vai (o comando do menu principal ou uma ação própria) e como o item habilita. Como o original
//. Puro e imutável; o `StageArea` só desenha, o `useStageMenu` roteia.

import { isDrawingObject } from './drawingObject';
import { frameContentAt, type Doc, type FrameContent } from './document';
import { groupsOnly, hasShapeParts, isInstance, pickableGroupAt, placeFrameSelection, type FrameSelection } from './group';
import type { Point } from './geometry';
import type { StepAction } from './historyPanel';
import { commitStageSelection, stageSelectionHit, stageSelectionChanged } from './multiLayer';
import { placeKeySelection, type StageKey } from './multiFrame';
import {
  isMultiLayer,
  lift,
  outlinePartsAt,
  partsAt,
  reliftParts,
  stagePartFrame,
  stageParts,
  mainKeyFrame,
  type PlacedSelection,
} from './selection';
import type { ToolId } from './tools';
import { tidySeparators } from './menuPrune';

// ---- As listas ----

/** O que está sob o mouse depois do botão direito, pela seleção que ele deixou. */
export type StageMenuTarget = 'empty' | 'shape' | 'group' | 'drawingObject' | 'mixed' | 'instance' | 'bitmap' | 'video' | 'staticText' | 'dynamicText' | 'textEdit';

export type StageSubmenu = 'Grid' | 'Guides' | 'Snapping' | 'Arrange' | 'Motion Path';

/** Os rótulos do original, sem "&" (o Paste é o Paste do original: o comando é o Paste in Center, STAGE_MENU_ROUTES). */
export type StageMenuItem =
  | 'Create Motion Tween' | 'Create Shape Tween' | 'Remove Tween'
  | 'Cut' | 'Copy' | 'Paste' | 'Paste in Place'
  | 'Copy Motion' | 'Copy Motion as ActionScript 3.0...' | 'Paste Motion' | 'Paste Motion Special...' | 'Save as Motion Preset...'
  | 'Select All' | 'Deselect All'
  | 'Free Transform' | 'Distort' | 'Envelope'
  | 'Bring to Front' | 'Bring Forward' | 'Send Backward' | 'Send to Back' | 'Lock' | 'Unlock All'
  | 'Break Apart' | 'Distribute to Layers'
  | 'Edit Selected' | 'Edit' | 'Edit in Place' | 'Edit in New Window'
  | 'Switch keyframes to roving' | 'Switch keyframes to non-roving' | 'Reverse Path'
  | 'Actions'
  | 'Swap Symbol...' | 'Duplicate Symbol...' | 'Swap Bitmap...'
  | 'Set Transformation Point' | 'Reset Transformation Point'
  | 'Convert to Symbol...' | 'Show in Library'
  | 'Rulers' | 'Show Grid' | 'Edit Grid...'
  | 'Show Guides' | 'Lock Guides' | 'Edit Guides...' | 'Clear Guides'
  | 'Snap Align' | 'Snap to Grid' | 'Snap to Guides' | 'Snap to Pixels' | 'Snap to Objects' | 'Edit Snapping...'
  | 'Document Properties...' | 'File Info...'
  | 'Scrollable' | 'Check Spelling...';

export type StageMenuLeaf = StageMenuItem | 'separator';
export type StageMenuEntry = StageMenuLeaf | { readonly submenu: StageSubmenu; readonly items: readonly StageMenuLeaf[] };

const S = 'separator' as const;
const sub = (submenu: StageSubmenu, items: readonly StageMenuLeaf[]): StageMenuEntry => ({ submenu, items });

const ARRANGE = sub('Arrange', ['Bring to Front', 'Bring Forward', 'Send Backward', 'Send to Back', S, 'Lock', 'Unlock All']);
const MOTION_PATH = sub('Motion Path', ['Switch keyframes to roving', 'Switch keyframes to non-roving', S, 'Reverse Path']);
const TWEENS: readonly StageMenuEntry[] = ['Create Motion Tween', 'Create Shape Tween', S, 'Cut', 'Copy', 'Paste', S];
const MOTION_COPY: readonly StageMenuEntry[] = ['Copy Motion', 'Copy Motion as ActionScript 3.0...', 'Paste Motion', 'Paste Motion Special...'];
const SELECT: readonly StageMenuEntry[] = ['Select All', 'Deselect All', S];

const EMPTY: readonly StageMenuEntry[] = [
  'Cut', 'Copy', 'Paste', 'Paste in Place', S,
  'Select All', 'Deselect All', S,
  'Rulers',
  sub('Grid', ['Show Grid', 'Edit Grid...']),
  sub('Guides', ['Show Guides', 'Lock Guides', S, 'Edit Guides...', 'Clear Guides']),
  sub('Snapping', ['Snap Align', 'Snap to Grid', 'Snap to Guides', 'Snap to Pixels', 'Snap to Objects', S, 'Edit Snapping...']),
  S, 'Document Properties...', 'File Info...',
];

const SHAPE: readonly StageMenuEntry[] = [
  ...TWEENS, ...MOTION_COPY, 'Save as Motion Preset...', S,
  ...SELECT, 'Free Transform', 'Distort', 'Envelope', S,
  'Distribute to Layers', S, MOTION_PATH, S, 'Convert to Symbol...',
];

const GROUP: readonly StageMenuEntry[] = [
  ...TWEENS, ...MOTION_COPY, S,
  ...SELECT, 'Free Transform', ARRANGE, S,
  'Break Apart', 'Distribute to Layers', S, 'Edit Selected', S, MOTION_PATH, S, 'Convert to Symbol...',
];

const DRAWING_OBJECT: readonly StageMenuEntry[] = [
  ...TWEENS, ...MOTION_COPY, S,
  ...SELECT, 'Free Transform', ARRANGE, S,
  'Break Apart', 'Distribute to Layers', S, MOTION_PATH, S, 'Convert to Symbol...',
];

const INSTANCE: readonly StageMenuEntry[] = [
  ...TWEENS, ...MOTION_COPY, 'Save as Motion Preset...', S,
  ...SELECT, 'Free Transform', ARRANGE, S,
  'Break Apart', 'Distribute to Layers', S, MOTION_PATH, S,
  'Edit', 'Edit in Place', 'Edit in New Window', S, 'Actions', S,
  'Swap Symbol...', 'Duplicate Symbol...', 'Set Transformation Point', 'Reset Transformation Point', 'Convert to Symbol...', S, 'Show in Library',
];

const BITMAP: readonly StageMenuEntry[] = [
  'Create Motion Tween', S, 'Cut', 'Copy', 'Paste', S,
  ...MOTION_COPY, S,
  ...SELECT, 'Free Transform', ARRANGE, S,
  'Break Apart', 'Distribute to Layers', S, 'Edit', 'Swap Bitmap...', S, MOTION_PATH, S, 'Convert to Symbol...', S, 'Show in Library',
];

// Três listas para o texto. O Edit do Static fica cinza (não há símbolo).
const STATIC_TEXT: readonly StageMenuEntry[] = [
  ...TWEENS, ...MOTION_COPY, 'Save as Motion Preset...', S,
  ...SELECT, 'Free Transform', ARRANGE, S,
  'Break Apart', 'Distribute to Layers', S, 'Edit', S, MOTION_PATH, S, 'Convert to Symbol...', S, 'Check Spelling...',
];
const DYNAMIC_TEXT: readonly StageMenuEntry[] = [
  'Create Motion Tween', S, 'Cut', 'Copy', 'Paste', S,
  ...SELECT, 'Free Transform', ARRANGE, S,
  'Break Apart', 'Distribute to Layers', S, 'Scrollable', 'Check Spelling...', S, MOTION_PATH, S, 'Convert to Symbol...',
];
const TEXT_EDIT: readonly StageMenuEntry[] = ['Cut', 'Copy', 'Paste', S, 'Select All', S, 'Edit', S, 'Check Spelling...'];

/** As listas do original por alvo, na ordem; 'mixed' é a lista do Drawing Object. */
export const STAGE_CONTEXT_MENUS: Readonly<Record<StageMenuTarget, readonly StageMenuEntry[]>> = {
  empty: EMPTY,
  shape: SHAPE,
  group: GROUP,
  drawingObject: DRAWING_OBJECT,
  mixed: DRAWING_OBJECT,
  instance: INSTANCE,
  bitmap: BITMAP,
  // A lista do bitmap (o que o original mostra para o vídeo não foi conferido).
  video: BITMAP,
  staticText: STATIC_TEXT,
  dynamicText: DYNAMIC_TEXT,
  textEdit: TEXT_EDIT,
};

/**
 * A lista do alvo; `tweenStart` (keyframe de partida com tween no trecho selecionado) troca Create Motion Tween por Remove Tween.
 * `hidden` (Unavailable.stageMenuItems) tira os itens, o submenu que ficou vazio e os separadores sobrando, depois da troca
 * (Remove Tween fica). Sem `hidden` (ou vazio, ou nada a tirar) é a lista de hoje.
 */
export function stageContextMenu(target: StageMenuTarget, tweenStart: boolean, hidden?: ReadonlySet<StageMenuItem>): readonly StageMenuEntry[] {
  const list = STAGE_CONTEXT_MENUS[target];
  const swapped = tweenStart ? list.map((e) => (e === 'Create Motion Tween' ? 'Remove Tween' : e)) : list;
  if (hidden === undefined || hidden.size === 0) return swapped;
  let changed = false;
  const kept: StageMenuEntry[] = [];
  for (const e of swapped) {
    if (typeof e === 'string') {
      if (e !== 'separator' && hidden.has(e)) changed = true;
      else kept.push(e);
      continue;
    }
    const items = tidySeparators(e.items.filter((i) => i === 'separator' || !hidden.has(i)));
    if (items.length === e.items.length) kept.push(e);
    else {
      changed = true;
      if (items.length > 0) kept.push({ submenu: e.submenu, items });
    }
  }
  return changed ? tidySeparators(kept) : swapped;
}

// ---- Rotas e habilitação ----

/** Fora do escopo sempre desabilitados (Motion Tween do original, Motion Path e Actions). */
export const STAGE_MENU_OUT_OF_SCOPE: ReadonlySet<StageMenuItem> = new Set<StageMenuItem>([
  'Create Motion Tween', 'Copy Motion', 'Copy Motion as ActionScript 3.0...', 'Paste Motion', 'Paste Motion Special...', 'Save as Motion Preset...',
  'Switch keyframes to roving', 'Switch keyframes to non-roving', 'Reverse Path', 'Actions',
]);

/** As ações que só existem no menu de contexto. */
export type StageMenuOwnAction = 'editSymbol' | 'showInLibrary' | 'swapBitmap' | 'setTransformPoint' | 'resetTransformPoint';

/**
 * Para onde cada item vai: `command` = o rótulo (ou `command`) do item do menu principal que o App roteia em `runCommand` e cuja habilitação e marca o item
 * copia; `own` = ação própria; `inert` = visível e sem ação; o texto diz o que falta; `outOfScope` = desabilitado. Todo StageMenuItem tem uma rota (teste).
 */
export type StageMenuRoute =
  | { readonly command: string }
  | { readonly own: StageMenuOwnAction }
  | { readonly inert: string }
  | { readonly outOfScope: true };

const cmd = (command: string): StageMenuRoute => ({ command });
const OUT: StageMenuRoute = { outOfScope: true };

export const STAGE_MENU_ROUTES: Readonly<Record<StageMenuItem, StageMenuRoute>> = {
  'Create Motion Tween': OUT,
  'Create Shape Tween': cmd('Shape Tween'),
  'Remove Tween': cmd('Remove Tween'),
  Cut: cmd('Cut'),
  Copy: cmd('Copy'),
  // O Paste do menu de contexto é o Paste in Center: não usa o ponto do mouse (ctx-items).
  Paste: cmd('Paste in Center'),
  'Paste in Place': cmd('Paste in Place'),
  'Copy Motion': OUT,
  'Copy Motion as ActionScript 3.0...': OUT,
  'Paste Motion': OUT,
  'Paste Motion Special...': OUT,
  'Save as Motion Preset...': OUT,
  'Select All': cmd('Select All'),
  'Deselect All': cmd('Deselect All'),
  'Free Transform': cmd('Free Transform'),
  Distort: cmd('Distort'),
  Envelope: cmd('Envelope'),
  'Bring to Front': cmd('Bring to Front'),
  'Bring Forward': cmd('Bring Forward'),
  'Send Backward': cmd('Send Backward'),
  'Send to Back': cmd('Send to Back'),
  Lock: cmd('Lock'),
  'Unlock All': cmd('Unlock All'),
  'Break Apart': cmd('Break Apart'),
  'Distribute to Layers': cmd('Distribute to Layers'),
  'Edit Selected': cmd('Edit Selected'),
  // Não pode ser o 'Edit Symbols' do menu principal: dentro da edição isolada ele vira Edit Document e sai.
  Edit: { own: 'editSymbol' },
  'Edit in Place': cmd('Edit in Place'),
  'Edit in New Window': { inert: 'open the symbol in a new window' },
  'Switch keyframes to roving': OUT,
  'Switch keyframes to non-roving': OUT,
  'Reverse Path': OUT,
  Actions: OUT,
  'Swap Symbol...': cmd('Swap Symbol...'),
  'Duplicate Symbol...': cmd('Duplicate Symbol...'),
  'Swap Bitmap...': { own: 'swapBitmap' },
  'Set Transformation Point': { own: 'setTransformPoint' },
  'Reset Transformation Point': { own: 'resetTransformPoint' },
  'Convert to Symbol...': cmd('Convert to Symbol...'),
  'Show in Library': { own: 'showInLibrary' },
  Rulers: cmd('Rulers'),
  'Show Grid': cmd('Show Grid'),
  'Edit Grid...': cmd('Edit Grid...'),
  'Show Guides': cmd('Show Guides'),
  'Lock Guides': cmd('Lock Guides'),
  'Edit Guides...': cmd('Edit Guides...'),
  'Clear Guides': cmd('Clear Guides'),
  'Snap Align': cmd('Snap Align'),
  'Snap to Grid': cmd('Snap to Grid'),
  'Snap to Guides': cmd('Snap to Guides'),
  'Snap to Pixels': cmd('Snap to Pixels'),
  'Snap to Objects': cmd('Snap to Objects'),
  'Edit Snapping...': cmd('Edit Snapping...'),
  'Document Properties...': cmd('Document...'),
  'File Info...': cmd('File Info...'),
  // O Scrollable alterna como o do menu Text; o Check Spelling é o mesmo comando do menu Text.
  Scrollable: cmd('Text Scrollable'),
  'Check Spelling...': cmd('Check Spelling...'),
};

/** O que habilita as ações próprias (o App calcula pelo estado; o resto vem do menu principal). */
export interface StageMenuOwnState {
  /** Uma instância de símbolo sozinha selecionada (instanceMenuTarget, symbolEdit.ts). */
  readonly editSymbol: boolean;
  /** Instância ou bitmap sozinho selecionado: o item da Library que ele usa. */
  readonly libraryItem: boolean;
  /** bitmapSwapTarget(...) !== null (o mesmo do Swap... do Properties). */
  readonly swapBitmap: boolean;
  /** Uma instância de símbolo sozinha selecionada (Set/Reset Transformation Point). */
  readonly transformPoint: boolean;
}

/** Os itens (folhas) de `entries`, dentro dos submenus também. */
function leaves(entries: readonly StageMenuEntry[]): StageMenuItem[] {
  return entries.flatMap((e): StageMenuItem[] => (e === 'separator' ? [] : typeof e === 'string' ? [e] : e.items.filter((i): i is StageMenuItem => i !== 'separator')));
}

/**
 * Os itens habilitados de `entries` (também dentro dos submenus): `command` = não está em `mainDisabled` (o mesmo Set que o AppBar recebe); `own` = pelo
 * `own`; `inert` = sempre; `outOfScope` = nunca. O Edit do bitmap e o do texto ficam sempre desabilitados.
 */
export function stageMenuEnabled(entries: readonly StageMenuEntry[], target: StageMenuTarget, mainDisabled: ReadonlySet<string>, own: StageMenuOwnState): ReadonlySet<StageMenuItem> {
  const out = new Set<StageMenuItem>();
  for (const item of leaves(entries)) {
    const route = STAGE_MENU_ROUTES[item];
    // O Break Apart não faz nada com o vídeo: fica desabilitado quando só há ele.
    if (target === 'video' && item === 'Break Apart') continue;
    if ('command' in route) {
      if (!mainDisabled.has(route.command)) out.add(item);
    } else if ('own' in route) {
      const on = { editSymbol: own.editSymbol && target !== 'bitmap' && target !== 'video' && target !== 'staticText' && target !== 'textEdit', showInLibrary: own.libraryItem, swapBitmap: own.swapBitmap, setTransformPoint: own.transformPoint, resetTransformPoint: own.transformPoint }[route.own];
      if (on) out.add(item);
    } else if ('inert' in route) out.add(item);
  }
  return out;
}

/** As marcas: o item com rota `command` cujo rótulo está em `mainChecked` (o Set de checkedLabels do AppBar). */
export function stageMenuChecked(entries: readonly StageMenuEntry[], mainChecked: ReadonlySet<string>): ReadonlySet<StageMenuItem> {
  const out = new Set<StageMenuItem>();
  for (const item of leaves(entries)) {
    const route = STAGE_MENU_ROUTES[item];
    if ('command' in route && mainChecked.has(route.command)) out.add(item);
  }
  return out;
}

// ---- O alvo ----

/**
 * O alvo pela seleção que o botão direito deixou: sem seleção 'empty'; só forma solta (uma ou várias camadas) 'shape'; um elemento só e nenhuma forma: grupo
 * comum 'group', `drawingObject` 'drawingObject', `instance` 'instance', `bitmap` 'bitmap', `video` 'video'; o resto (dois ou mais elementos, forma + elemento, várias
 * camadas com elemento) 'mixed'.
 */
export function stageMenuTarget(doc: Doc, sel: PlacedSelection | null): StageMenuTarget {
  const parts = stageParts(sel);
  let shapes = 0;
  const elements = [];
  for (const part of parts) {
    if (hasShapeParts(part.selection)) shapes++;
    const content = frameContentAt(doc, part.layer, stagePartFrame(sel!, part));
    for (const i of part.selection.groups) {
      const e = content?.elements[i];
      if (e) elements.push(e);
    }
  }
  if (elements.length === 0) return shapes > 0 ? 'shape' : 'empty';
  if (elements.length > 1 || shapes > 0) return 'mixed';
  const only = elements[0]!;
  if (only.bitmap) return 'bitmap';
  if (only.video) return 'video';
  if (only.text) return only.text.textType === 'static' ? 'staticText' : 'dynamicText';
  if (isInstance(only)) return 'instance';
  return isDrawingObject(only) ? 'drawingObject' : 'group';
}

// ---- O que o botão direito faz ----

/** O que o botão direito faz com a ferramenta ativa: 'select' = escolhe pela regra de seleção; 'empty' = menu do vazio, seleção intacta. */
export type StageContextMode = 'select' | 'empty';

/** Pen e Subselection: 'empty'; tocando: 'empty' para todas; as outras: 'select'. */
export function stageContextMode(tool: ToolId, playing: boolean): StageContextMode {
  return playing || tool === 'pen' || tool === 'subselection' ? 'empty' : 'select';
}

export interface StageContextInput {
  /** O documento como o StageArea o vê (na edição no lugar, o focado: o esmaecido não é pegável), com a seleção ainda levantada. */
  readonly doc: Doc;
  /** A vista do quadro para o teste de clique nos elementos (shownOf, Looping), como o clique esquerdo. */
  readonly shown: Doc;
  readonly selection: PlacedSelection | null;
  readonly frame: number;
  readonly p: Point;
  readonly tolerance: number;
  /** 1 / zoom: o px de tela no documento (outlinePartsAt numa camada em contorno). */
  readonly pixel: number;
  /** Os keyframes pegáveis de cima para baixo (selectionKeys do StageArea: currentKeys ou os do Edit Multiple Frames). */
  readonly keys: readonly StageKey[];
}

/**
 * O que o botão direito em `p` faz com a seleção, sem mudar o documento:
 * - 'keep': o que está sob o mouse já está selecionado: nada muda;
 * - 'relift': seleção de uma camada, parada, e o mouse sobre outra parte da mesma forma (`lifted.original`, com as arestas do corte): a seleção passa a ser
 *   só essa parte, sem soltar, e o corte continua (i-part-out e o traço de um preenchimento selecionado, b-fillsel-stroke);
 * - 'select': outra coisa sob o mouse: quem chama solta a seleção (commit) e põe `selection`; `layer` vira a atual;
 * - 'none': nada pegável sob o mouse (vazio, travado, camada travada/escondida, quadro do meio de tween): quem chama solta tudo.
 * A escolha em 'select' é feita sobre `commitStageSelection(doc, selection)`, na mesma ordem do clique esquerdo (de cima para baixo pelas `keys`; em cada uma
 * o elemento pegável ganha da forma). Shift não é parâmetro: o botão direito nunca soma.
 */
export type StageContextPick =
  | { readonly kind: 'keep' }
  | { readonly kind: 'relift'; readonly selection: PlacedSelection }
  | { readonly kind: 'select'; readonly selection: PlacedSelection; readonly layer: number }
  | { readonly kind: 'none' };

export function stageContextPick(input: StageContextInput): StageContextPick {
  const { doc, shown, selection, frame, p, tolerance, pixel, keys } = input;
  const active = selection && selection.frame === frame ? selection : null;
  // Seleção de uma parte só e parada: a parte solta dela pode ser refeita sobre o mesmo `original` (o corte do retângulo continua).
  const relifting = active && !isMultiLayer(active) && !stageSelectionChanged(active) ? active : null;
  const layers = doc.timelines[0]!.layers;
  if (active && stageSelectionHit(shown, active, p, tolerance)) {
    // O traço de uma forma selecionada sem ele (a região, sem a borda) não conta como já selecionado: passa a ser só o traço (b-fillsel-stroke).
    if (relifting && !relifting.groups?.length) {
      const shape = relifting.lifted.original;
      const parts = layers[relifting.layer]?.outline ? outlinePartsAt(shape, p, tolerance, pixel, false) : partsAt(shape, p, tolerance, false);
      if (parts && [...parts.strokes].some((i) => !relifting.lifted.parts.strokes.has(i))) return { kind: 'relift', selection: { layer: relifting.layer, frame, lifted: reliftParts(relifting.lifted, parts) } };
    }
    return { kind: 'keep' };
  }
  const committed = commitStageSelection(doc, active);
  for (const key of keys) {
    const content: FrameContent = frameContentAt(committed, key.layer, key.frame)!;
    const place = (sel: FrameSelection): PlacedSelection =>
      key.frame === frame ? placeFrameSelection({ layer: key.layer, frame }, sel) : placeKeySelection(frame, key, sel);
    // O travado não existe para a Selection (pickableGroupAt); o teste de clique é na vista (Looping).
    const g = pickableGroupAt(frameContentAt(shown, key.layer, key.frame)!.elements, p, tolerance);
    if (g !== null) return { kind: 'select', selection: place(groupsOnly(content.shape, [g])), layer: key.layer };
    const mine = relifting && relifting.layer === key.layer && mainKeyFrame(relifting) === key.frame ? relifting : null;
    const shape = mine ? mine.lifted.original : content.shape;
    const parts = layers[key.layer]?.outline ? outlinePartsAt(shape, p, tolerance, pixel, false) : partsAt(shape, p, tolerance, false);
    if (!parts) continue;
    if (mine) return { kind: 'relift', selection: { layer: mine.layer, frame, lifted: reliftParts(mine.lifted, parts) } };
    return { kind: 'select', selection: place({ lifted: lift(shape, parts), groups: [] }), layer: key.layer };
  }
  return { kind: 'none' };
}

/** O alvo com a sessão de edição de texto ativa e o clique dentro do campo (m3-edit): o App escolhe este em vez de stageMenuTarget. */
export const textEditMenuTarget = (): StageMenuTarget => 'textEdit';

// ---- Break Apart ----

/**
 * A linha do Break Apart escolhido no menu de contexto: 'modify.ungroup' quando a seleção é só de grupos comuns (sem Drawing Object, instância, bitmap nem forma
 * solta; ctx-items "Ungroup"), senão 'modify.breakApart' (o do menu principal).
 */
export function stageBreakApartAction(content: FrameContent, sel: FrameSelection): StepAction {
  // Com campo de texto o Break Apart é o do menu principal (letras e forma), nunca Ungroup.
  if (sel.groups.some((i) => content.elements[i]?.text)) return 'modify.breakApart';
  const plain = sel.groups.length > 0 && !hasShapeParts(sel) && sel.groups.every((i) => {
    const e = content.elements[i];
    return !!e && !e.bitmap && !e.video && !isInstance(e) && !isDrawingObject(e);
  });
  return plain ? 'modify.ungroup' : 'modify.breakApart';
}

/**
 * A linha do Break Apart do menu de contexto para a seleção do palco: 'modify.ungroup' se toda parte é só de grupos comuns (a regra de
 * stageBreakApartAction em cada uma), senão 'modify.breakApart'. Uma parte só: stageBreakApartAction.
 */
export function stageSelectionBreakApartAction(doc: Doc, sel: PlacedSelection): StepAction {
  const parts = stageParts(sel);
  const plain = parts.length > 0 && parts.every((part) => {
    const content = frameContentAt(doc, part.layer, stagePartFrame(sel, part));
    return !!content && stageBreakApartAction(content, part.selection) === 'modify.ungroup';
  });
  return plain ? 'modify.ungroup' : 'modify.breakApart';
}
