// A área Options do painel Tools: os botões de cada ferramenta, na ordem do original, o tipo de cada um, a dica, o estado
// inicial, a regra de habilitação e os itens dos sete menus. O que cada botão faz fica com a interface e com os de cada
// ferramenta; aqui só está o que o original mostra.

import type { FrameContent } from './document';
import { isDrawingObject } from './drawingObject';
import { DEFAULT_BRUSH_OPTIONS } from './brush';
import { DEFAULT_ERASER_OPTIONS, ERASER_MODES, ERASER_TIPS, type EraserMode, type EraserTip } from './eraser';
import { BRUSH_SIZES, type PencilMode } from './freehand';
import { DEFAULT_PENCIL_OPTIONS } from './pencil';
import { hasShapeParts, type FrameSelection } from './group';
import { FACTORY_SNAP_SETTINGS } from './snap';
import type { ToolId } from './tools';

export type ToolOptionId =
  | 'snapToObjects' | 'smooth' | 'straighten'
  | 'rotateSkew' | 'scale' | 'distort' | 'envelope'
  | 'globalTransform'
  | 'magicWand' | 'magicWandSettings' | 'polygonMode'
  | 'objectDrawing' | 'pencilMode' | 'lockFill' | 'brushMode' | 'brushSize' | 'brushShape'
  | 'gapSize' | 'eraserMode' | 'faucet' | 'eraserShape'
  | 'enlarge' | 'reduce';

/** Os tipos (`kinds`). */
export type ToolOptionKind = 'toggle' | 'push' | 'exclusive' | 'radio' | 'menu';
export type OptionMenuId = 'pencilMode' | 'brushMode' | 'brushSize' | 'brushShape' | 'gapSize' | 'eraserMode' | 'eraserShape';
/** Estados que valem para todas as ferramentas que mostram o botão. */
export type SharedOption = 'snapToObjects' | 'objectDrawing' | 'lockFill' | 'globalTransform';
export type FreeTransformMode = 'rotateSkew' | 'scale' | 'distort' | 'envelope';
export type BrushMode = 'normal' | 'fills' | 'behind' | 'selection' | 'inside';
export type BrushShape =
  | 'round' | 'tallEllipse' | 'wideEllipse' | 'square' | 'tallRectangle' | 'wideRectangle'
  | 'steepDiagonal' | 'diagonal45' | 'shallowDiagonal';
export type GapSize = 'none' | 'small' | 'medium' | 'large';

export interface ToolOptionInfo {
  id: ToolOptionId;
  /** Nome do original (o da dica, sem atalho): "Snap to Objects", "Rotate and Skew"… */
  name: string;
  /** Dica do botão: o nome, com o atalho só onde o original o mostra ("Object Drawing (J)", "Global Transform (D)"). */
  tooltip: string;
  kind: ToolOptionKind;
  shared?: SharedOption;
  /** Grupo de `exclusive` / `radio`. */
  group?: 'freeTransformMode' | 'zoomDirection';
  /** Só em `kind: 'menu'`. */
  menu?: OptionMenuId;
  /** Habilitado só com forma solta ou Drawing Object selecionado (Smooth, Straighten, Distort, Envelope). */
  needsShape?: true;
  /** Desabilitado sem nenhuma seleção (os quatro modos da Free Transform). */
  needsSelection?: true;
  /** Fora do escopo: visível e sempre desabilitado (Magic Wand e Magic Wand Settings; Global Transform, 3D). */
  outOfScope?: true;
}

const button = (id: ToolOptionId, name: string, kind: ToolOptionKind, extra: Partial<ToolOptionInfo> = {}): ToolOptionInfo => ({
  id,
  name,
  tooltip: name,
  kind,
  ...extra,
});

export const TOOL_OPTION_INFO: Readonly<Record<ToolOptionId, ToolOptionInfo>> = {
  snapToObjects: button('snapToObjects', 'Snap to Objects', 'toggle', { shared: 'snapToObjects' }),
  smooth: button('smooth', 'Smooth', 'push', { needsShape: true }),
  straighten: button('straighten', 'Straighten', 'push', { needsShape: true }),
  rotateSkew: button('rotateSkew', 'Rotate and Skew', 'exclusive', { group: 'freeTransformMode', needsSelection: true }),
  scale: button('scale', 'Scale', 'exclusive', { group: 'freeTransformMode', needsSelection: true }),
  distort: button('distort', 'Distort', 'exclusive', { group: 'freeTransformMode', needsShape: true, needsSelection: true }),
  envelope: button('envelope', 'Envelope', 'exclusive', { group: 'freeTransformMode', needsShape: true, needsSelection: true }),
  // 3D está fora do escopo: no original sem movie clip o ícone também aparece acinzentado.
  globalTransform: button('globalTransform', 'Global Transform', 'toggle', { shared: 'globalTransform', tooltip: 'Global Transform (D)', outOfScope: true }),
  // Dependem de bitmaps: fora do escopo.
  magicWand: button('magicWand', 'Magic Wand', 'toggle', { outOfScope: true }),
  magicWandSettings: button('magicWandSettings', 'Magic Wand Settings', 'push', { outOfScope: true }),
  polygonMode: button('polygonMode', 'Polygon Mode', 'toggle'),
  objectDrawing: button('objectDrawing', 'Object Drawing', 'toggle', { shared: 'objectDrawing', tooltip: 'Object Drawing (J)' }),
  pencilMode: button('pencilMode', 'Pencil Mode', 'menu', { menu: 'pencilMode' }),
  lockFill: button('lockFill', 'Lock Fill', 'toggle', { shared: 'lockFill' }),
  brushMode: button('brushMode', 'Brush Mode', 'menu', { menu: 'brushMode' }),
  brushSize: button('brushSize', 'Brush Size', 'menu', { menu: 'brushSize' }),
  brushShape: button('brushShape', 'Brush Shape', 'menu', { menu: 'brushShape' }),
  gapSize: button('gapSize', 'Gap Size', 'menu', { menu: 'gapSize' }),
  eraserMode: button('eraserMode', 'Eraser Mode', 'menu', { menu: 'eraserMode' }),
  faucet: button('faucet', 'Faucet', 'toggle'),
  eraserShape: button('eraserShape', 'Eraser Shape', 'menu', { menu: 'eraserShape' }),
  enlarge: button('enlarge', 'Enlarge', 'radio', { group: 'zoomDirection' }),
  reduce: button('reduce', 'Reduce', 'radio', { group: 'zoomDirection' }),
};

/** Botões de cada ferramenta, de cima para baixo (como o original); [] = área vazia. */
export const TOOL_OPTIONS: Readonly<Record<ToolId, readonly ToolOptionId[]>> = {
  selection: ['snapToObjects', 'smooth', 'straighten'],
  subselection: [],
  freeTransform: ['snapToObjects', 'rotateSkew', 'scale', 'distort', 'envelope'],
  gradientTransform: ['snapToObjects'],
  rotate3d: ['snapToObjects', 'globalTransform'],
  translate3d: ['snapToObjects', 'globalTransform'],
  lasso: ['magicWand', 'magicWandSettings', 'polygonMode'],
  pen: ['objectDrawing', 'snapToObjects'],
  addAnchor: ['objectDrawing', 'snapToObjects'],
  deleteAnchor: ['objectDrawing', 'snapToObjects'],
  convertAnchor: ['objectDrawing', 'snapToObjects'],
  text: [],
  line: ['objectDrawing', 'snapToObjects'],
  rectangle: ['objectDrawing', 'snapToObjects'],
  oval: ['objectDrawing', 'snapToObjects'],
  rectanglePrimitive: ['snapToObjects'],
  ovalPrimitive: ['snapToObjects'],
  pencil: ['objectDrawing', 'pencilMode'],
  brush: ['objectDrawing', 'lockFill', 'brushMode', 'brushSize', 'brushShape'],
  sprayBrush: [],
  deco: [],
  bone: ['snapToObjects'],
  bind: ['snapToObjects'],
  paintBucket: ['gapSize', 'lockFill'],
  inkBottle: [],
  eyedropper: [],
  eraser: ['eraserMode', 'faucet', 'eraserShape'],
  hand: [],
  zoom: ['enlarge', 'reduce'],
};

/** `TOOL_OPTIONS[tool]` já resolvido em `ToolOptionInfo`. */
export function toolOptions(tool: ToolId): readonly ToolOptionInfo[] {
  return TOOL_OPTIONS[tool].map((id) => TOOL_OPTION_INFO[id]);
}

export interface OptionMenuItem {
  /** Chave estável do item: o `data-item` do renderer e o índice dos desenhos. */
  key: string;
  /** Texto do item; null nos menus só de desenho (Brush Size, Brush Shape, Eraser Shape). */
  label: string | null;
}

export const PENCIL_MODES: readonly { mode: PencilMode; label: string }[] = [
  { mode: 'straighten', label: 'Straighten' },
  { mode: 'smooth', label: 'Smooth' },
  { mode: 'ink', label: 'Ink' },
];
export const BRUSH_MODES: readonly { mode: BrushMode; label: string }[] = [
  { mode: 'normal', label: 'Paint Normal' },
  { mode: 'fills', label: 'Paint Fills' },
  { mode: 'behind', label: 'Paint Behind' },
  { mode: 'selection', label: 'Paint Selection' },
  { mode: 'inside', label: 'Paint Inside' },
];
/** Na ordem do menu: redonda, elipses, quadrada, retângulos e as três diagonais subindo para a direita. */
export const BRUSH_SHAPES: readonly BrushShape[] = [
  'round', 'tallEllipse', 'wideEllipse', 'square', 'tallRectangle', 'wideRectangle', 'steepDiagonal', 'diagonal45', 'shallowDiagonal',
];
export const GAP_SIZES: readonly { size: GapSize; label: string }[] = [
  { size: 'none', label: "Don't Close Gaps" },
  { size: 'small', label: 'Close Small Gaps' },
  { size: 'medium', label: 'Close Medium Gaps' },
  { size: 'large', label: 'Close Large Gaps' },
];

/**
 * Itens de cada menu, na ordem do original. Chaves: pencilMode = PencilMode; brushMode = BrushMode; brushSize = String(BRUSH_SIZES[i]);
 * brushShape = BrushShape; gapSize = GapSize; eraserMode = EraserMode; eraserShape = `${tip.kind} ${tip.size}`.
 */
export const OPTION_MENUS: Readonly<Record<OptionMenuId, readonly OptionMenuItem[]>> = {
  pencilMode: PENCIL_MODES.map((m) => ({ key: m.mode, label: m.label })),
  brushMode: BRUSH_MODES.map((m) => ({ key: m.mode, label: m.label })),
  brushSize: BRUSH_SIZES.map((size) => ({ key: String(size), label: null })),
  brushShape: BRUSH_SHAPES.map((shape) => ({ key: shape, label: null })),
  gapSize: GAP_SIZES.map((g) => ({ key: g.size, label: g.label })),
  eraserMode: ERASER_MODES.map((m) => ({ key: m.mode, label: m.label })),
  eraserShape: ERASER_TIPS.map((tip) => ({ key: `${tip.kind} ${tip.size}`, label: null })),
};

/** Tudo o que a área Options mostra. Os que ainda não funcionam ficam nos valores iniciais. */
export interface ToolOptionValues {
  snapToObjects: boolean;
  objectDrawing: boolean;
  lockFill: boolean;
  globalTransform: boolean;
  magicWand: boolean;
  polygonMode: boolean;
  faucet: boolean;
  freeTransformMode: FreeTransformMode | null;
  zoomReduce: boolean;
  pencilMode: PencilMode;
  brushMode: BrushMode;
  brushSize: number;
  brushShape: BrushShape;
  gapSize: GapSize;
  eraserMode: EraserMode;
  eraserTip: EraserTip;
}

/**
 * O estado do original: Snap to Objects e Global Transform ligados, o resto
 * desligado, nenhum modo da Free Transform, Enlarge, Straighten, Don't Close Gaps e os campos do Brush (Paint Normal, o 2º tamanho,
 * redonda), da Eraser e do Pencil lidos de DEFAULT_BRUSH_OPTIONS, DEFAULT_ERASER_OPTIONS e DEFAULT_PENCIL_OPTIONS (que já guardam o
 * estado deles). O Snap to Objects vem de FACTORY_SNAP_SETTINGS: o de fábrica foi conferido apagando o registro.
 */
export const INITIAL_TOOL_OPTION_VALUES: ToolOptionValues = {
  snapToObjects: FACTORY_SNAP_SETTINGS.snapToObjects,
  objectDrawing: false,
  lockFill: false,
  globalTransform: true,
  magicWand: false,
  polygonMode: false,
  faucet: DEFAULT_ERASER_OPTIONS.faucet,
  freeTransformMode: null,
  zoomReduce: false,
  pencilMode: DEFAULT_PENCIL_OPTIONS.mode,
  brushMode: DEFAULT_BRUSH_OPTIONS.mode,
  brushSize: DEFAULT_BRUSH_OPTIONS.size,
  brushShape: DEFAULT_BRUSH_OPTIONS.shape,
  gapSize: 'none',
  eraserMode: DEFAULT_ERASER_OPTIONS.mode,
  eraserTip: DEFAULT_ERASER_OPTIONS.tip,
};

/** Afundado: alternar = o valor; exclusive = é o modo escolhido; Enlarge = !zoomReduce, Reduce = zoomReduce; ação e menu = false. */
export function optionPressed(id: ToolOptionId, v: ToolOptionValues): boolean {
  switch (id) {
    case 'snapToObjects': return v.snapToObjects;
    case 'objectDrawing': return v.objectDrawing;
    case 'lockFill': return v.lockFill;
    case 'globalTransform': return v.globalTransform;
    case 'magicWand': return v.magicWand;
    case 'polygonMode': return v.polygonMode;
    case 'faucet': return v.faucet;
    case 'rotateSkew':
    case 'scale':
    case 'distort':
    case 'envelope': return v.freeTransformMode === id;
    case 'enlarge': return !v.zoomReduce;
    case 'reduce': return v.zoomReduce;
    default: return false;
  }
}

/**
 * outOfScope → false; needsSelection sem nenhuma seleção → false (`anySelected`, padrão true: o foi gravado com seleção);
 * needsShape → shapeSelected; o resto → true.
 */
export function optionEnabled(id: ToolOptionId, shapeSelected: boolean, anySelected = true, distortEnabled = shapeSelected): boolean {
  const info = TOOL_OPTION_INFO[id];
  if (info.outOfScope) return false;
  if (info.needsSelection && !anySelected) return false;
  if (id === 'distort' || id === 'envelope') return distortEnabled;
  return info.needsShape ? shapeSelected : true;
}

/** Índice do item marcado no menu (a escolha atual em `v`); -1 se nenhum casa. */
export function menuChoice(menu: OptionMenuId, v: ToolOptionValues): number {
  switch (menu) {
    case 'pencilMode': return PENCIL_MODES.findIndex((m) => m.mode === v.pencilMode);
    case 'brushMode': return BRUSH_MODES.findIndex((m) => m.mode === v.brushMode);
    case 'brushSize': return BRUSH_SIZES.findIndex((size) => size === v.brushSize);
    case 'brushShape': return BRUSH_SHAPES.indexOf(v.brushShape);
    case 'gapSize': return GAP_SIZES.findIndex((g) => g.size === v.gapSize);
    case 'eraserMode': return ERASER_MODES.findIndex((m) => m.mode === v.eraserMode);
    case 'eraserShape': return ERASER_TIPS.findIndex((tip) => tip.kind === v.eraserTip.kind && tip.size === v.eraserTip.size);
  }
}

/**
 * Quanto subir (px, >= 0) uma lista de opções que abre com o 1º item na altura do botão (`top` = topo dela na tela) para o fundo
 * (`top + height`) caber na janela com `margin` de folga. Só sobe o que passa: a lista que cabe fica onde o original a põe, e uma
 * lista mais alta que a janela não sobe além do topo (também com a folga).
 */
export function flyoutShift(top: number, height: number, viewportHeight: number, margin: number): number {
  const overflow = top + height - (viewportHeight - margin);
  return Math.max(0, Math.min(overflow, top - margin));
}

/**
 * A seleção tem forma solta (preenchimento ou traço) ou algum Drawing Object: o que habilita Smooth, Straighten, Distort e Envelope
 *. Com grupo comum sozinho, ou sem seleção, não.
 */
export function selectionHasShape(content: FrameContent, sel: FrameSelection): boolean {
  if (hasShapeParts(sel)) return true;
  return sel.groups.some((i) => {
    const element = content.elements[i];
    return !!element && isDrawingObject(element);
  });
}

// ---------- Modos da Free Transform ----------

export type ActiveTransformMode = FreeTransformMode;

/** O que mexe no modo da Free Transform. */
export type FreeTransformModeEvent =
  /** Clique num botão habilitado (Rotate and Skew, Scale, Distort ou Envelope). */
  | { kind: 'button'; mode: ActiveTransformMode }
  /** Modify > Transform: o item escolhe o modo (null = Free Transform, nenhum modo). */
  | { kind: 'menu'; mode: ActiveTransformMode | null }
  /** A ferramenta ativa mudou (tecla ou botão do Tools, mesmo voltando à Free Transform). */
  | { kind: 'toolChange' }
  /** Ctrl+Z, Ctrl+Y, o trilho e o slider do History: qualquer passo, também os que não são da Free Transform. */
  | { kind: 'history' }
  /** Outro documento passou para a frente (aba, Ctrl+Tab, New, Open, fechar): o modo é do programa mas não atravessa documentos. */
  | { kind: 'documentSwitch' }
  /** A seleção mudou: `any` = ainda há seleção; `distortEnabled` = o Distort (e o Envelope) continua habilitado nela. */
  | { kind: 'selection'; any: boolean; distortEnabled: boolean };

/**
 * O modo depois de um evento. Botão: o mesmo modo solta, outro liga; menu: o modo (escolher o ligado não alterna); troca de ferramenta
 * e History zeram; seleção vazia zera e o Distort ligado com o Distort desabilitado também (voltar a habilitar não religa); o resto
 * (seta, clique noutro objeto) mantém. Envelope fica de fora: um modo 'envelope' recebido segue só até o próximo evento.
 */
export function nextFreeTransformMode(mode: FreeTransformMode | null, ev: FreeTransformModeEvent): FreeTransformMode | null {
  switch (ev.kind) {
    case 'button': return mode === ev.mode ? null : ev.mode;
    case 'menu': return ev.mode;
    case 'toolChange':
    case 'history':
    case 'documentSwitch': return null;
    case 'selection':
      if (!ev.any) return null;
      return (mode === 'distort' || mode === 'envelope') && !ev.distortEnabled ? null : mode;
  }
}

/** Os itens do Modify > Transform que escolhem modo, na ordem do menu. */
export const TRANSFORM_MODE_ITEMS: readonly { label: 'Free Transform' | 'Distort' | 'Envelope' | 'Scale' | 'Rotate and Skew'; mode: ActiveTransformMode | null }[] = [
  { label: 'Free Transform', mode: null },
  { label: 'Distort', mode: 'distort' },
  { label: 'Envelope', mode: 'envelope' },
  { label: 'Scale', mode: 'scale' },
  { label: 'Rotate and Skew', mode: 'rotateSkew' },
];

/** O item marcado: com a Free Transform ativa, o do modo (nenhum modo = 'Free Transform'); com outra ferramenta, null. */
export function checkedTransformItem(tool: ToolId, mode: FreeTransformMode | null): string | null {
  if (tool !== 'freeTransform') return null;
  return TRANSFORM_MODE_ITEMS.find((item) => item.mode === mode)?.label ?? null;
}
