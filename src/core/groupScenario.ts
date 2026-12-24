// Refaz os roteiros de grupos, edição no lugar e Drawing Objects (a cena e as ações de teclado e mouse
// que o original executou) com as mesmas funções do core que o StageArea e o App chamam, para comparar o
// resultado com a geometria exportada. O roteamento do ponteiro aqui é o do
// StageArea; o e2e cobre a fiação de verdade.
import { compose, rotateAbout, scaleAbout, translation, type Matrix } from './affine';
import { parseHex, toHex } from './color';
import {
  barAt,
  barPress as spectrumBarPress,
  onBrightnessBar,
  onSpectrum,
  spectrumAt,
  spectrumColor,
  spectrumGestureColor,
  spectrumPanelKey,
  spectrumRecordsUnchanged,
  syncSpectrumPanel,
  type BarGesture,
  type SpectrumPanel,
  type SpectrumPositions,
} from './colorSpectrum';
import { systemPickerInitial, systemPickerResult } from './systemColorPicker';
import {
  ARRANGE_COMMANDS,
  ARRANGE_LABELS,
  LOCK_LABELS,
  arrangeEnabled,
  arrangeSelection,
  hasLockedElements,
  lockEnabled,
  lockFrameSelection,
  unlockFrame,
  type ArrangeCommand,
} from './arrange';
import { DEFAULT_BRUSH_OPTIONS, brushStroke, parseSmoothing, type BrushOptions } from './brush';
import type { FrameContent, FrameElement } from './document';
import { ALIGN_MENU_COMMANDS, TO_STAGE_LABEL, alignFrameSelection, alignShortcut, alignStageRect, alignStepAction, type AlignCommand } from './align';
import { createDocument, type GroupElement } from './document';
import {
  COMBINE_COMMANDS,
  DELETE_ENVELOPE_LABEL,
  addDrawingObject,
  combineEnabled,
  combineObjects,
  deleteEnvelopeEnabled,
  deleteEnvelopeOnFrame,
  drawIntoObject,
  eraseContent,
  firstPaintColors,
  firstPaints,
  isDrawingObject,
  paintContent,
  penSegmentPlace,
  propertiesPanel,
  propertiesTarget,
  selectionPaintShapes,
  type CombineCommand,
  type PaintResult,
  type PropertiesPanelKind,
  type PropertiesTarget,
} from './drawingObject';
import { shapeFromDrag } from './drawingTools';
import { copiesOnRelease, duplicateFrameSelection, insertsCornerOnPress, moveRelease, recordsOnDrag } from './duplicate';
import {
  EDIT_MENU_LABELS,
  editMenuState,
  editMenuTarget,
  enterGroup,
  enterNewGroup,
  exitLevels,
  levelContent,
  planHistoryStep,
  replaceLevelContent,
  settleLevels,
  type EditLevel,
  type EditMenuState,
} from './editInPlace';
import { DEFAULT_ERASER_OPTIONS } from './eraser';
import { gridMatrix } from './fixedMatrix';
import { BRUSH_SIZES } from './freehand';
import { pencilShape } from './pencil';
import { TRANSFORM_COMMANDS, beginGesture, gestureAt, stepGesture, transformView, resetPivot, zoneAt, type TransformCommand, type TransformModifiers, type TransformView } from './freeTransform';
import {
  breakApartSelection,
  deleteFrameSelection,
  isInstance,
  isLocked,
  pickableGroupAt,
  groupBounds,
  groupSelection,
  groupsInsideRect,
  groupsOnly,
  groupsTouchedBy,
  hasShapeParts,
  moveFrameSelection,
  parsePropertyValue,
  selectAllContent,
  selectionBox,
  selectionHit,
  toggleGroup,
  type FrameEdit,
  type FrameSelection,
} from './group';
import {
  alignDistortedFrameSelection,
  beginElementGesture,
  canDistortFrame,
  elementGestureAt,
  beginMultiGesture,
  stepElementGesture,
  frameTransformView,
  redoneSelection,
  REMOVE_TRANSFORM_LABEL,
  removeTransformEnabled,
  removeTransformOnFrame,
  resetElementPivot,
  resizeSelectionTo,
  transformCommandOnFrame,
  transformFrameSelectionBy,
  transformMenuState,
  type SizeAxis,
  type TransformMenuState,
} from './groupTransform';
import { emptyHistory, endMerge, historyRows, record, redo, renameLastStep, undo, unrecord, type History, type HistoryRow, type StepRecord } from './history';
import { ALPHA_RANGE_MESSAGE, acceptsAlphaText, alphaFieldText, alphaFromField, alphaOf, alphaPercent, draggedAlpha, draggedAlphaPercent, withAlpha, withChannel } from './color';
import {
  STEP_ACTIONS,
  adjustStepAction,
  arrangeStepAction,
  bucketStepAction,
  freeTransformStepAction,
  paintStepAction,
  paintStepLines,
  pressEndsNudge,
  stepRecord,
  transformCommandStepAction,
} from './historyPanel';
import { adjustFrameSelection, type AdjustMode } from './smoothStraighten';
import { lassoInput, lassoSelect, startLasso, type LassoGesture } from './lasso';
import { quantize, type Box, type Point } from './geometry';
import { NO_BITMAPS, barBitmapFill, type BitmapSizes } from './bitmapFill';
import { bitmapElement } from './bitmap';
import { inkBottle } from './paint';
import { NO_PIXEL_COLORS, eyedropperOnContent, eyedropperOnElements, type PixelColorSource } from './eyedropper';
import { pickedChanges } from './eyedropperRepaint';
import type { FontEnvironment } from './text/fonts';
import { applyGradientEdit, dragGradientHandle, gradientHandleAt, gradientHandles, gradientPickAt, gradientTargetNow, gradientToolKeepsSelection, type GradientTarget } from './gradientTransform';
import { FACTORY_LOCK_FILL, bucketClick, lockFillAfterBarGradient, lockFillAfterEyedropper, lockFillAfterPaint, lockedMatrix, toggleLockFill, type LockFillState } from './lockFill';
import { penInput, penSegmentOver, penSegmentShape, type PenInput, type PenPath } from './pen';
import { cornerClick, finishReshape, insertCorner, reshapeTargetAt, type ReshapeTarget } from './reshape';
import {
  DEFAULT_STROKE_SETTINGS,
  DEFAULT_TOOLBAR,
  clampThickness,
  miterFieldStep,
  miterFieldText,
  colorChangeFor,
  colorPanelColor,
  repaintFrameSelection,
  swatchesChange,
  toggleSelectedParts,
  toolbarAfter,
  toolbarAfterEyedropper,
  toolbarAfterEyedropperShift,
  toolbarStyle,
  type PaintChange,
  type ToolbarPaint,
} from './repaint';
import { driverPath, stepShape } from './scenario';
import {
  CLICK_TOLERANCE_PX,
  commitSelection,
  lift,
  marqueeRect,
  marqueeSelect,
  partsAt,
  reliftParts,
  selectionChanged,
  selectionHoldsEdits,
  unionParts,
} from './selection';
import { storedOnSubselectionPress, subselectionTargetAt } from './subselection';
import { emptyShape, gradientFill, mergeShapes, ovalShape, rectangleShape, strokePaintOf, withStrokePaint, type CapType, type Fill, type JoinType, type Rect, type Shape, type Stroke } from './shape';
import { BRUSH_MODES, BRUSH_SHAPES, nextFreeTransformMode, selectionHasShape, toolOptions, type ActiveTransformMode, type FreeTransformMode } from './toolOptions';
import { GRADIENT_SWATCHES } from './swatches';
import { colorPanelPaint, gradientEditChange, gradientSwatchChange, PAINT_TYPES, typeChange, type PaintType } from './colorPanel';
import { gradientFromSpec, isGradientSpec, type GradientSpec } from './frameScenario';
import {
  addStop,
  barPosition,
  draggedStopPosition,
  gradientLook,
  gradientLookKey,
  releaseStop,
  setStopColor,
  stopAtBar,
  STOP_REACH_PX,
  withLinearRGB,
  withOverflow,
  type Gradient,
  type GradientOverflow,
} from './gradient';
import { HIDES_SELECTION_TOOLS, OBJECT_DRAWING_TOOLS, STROKE_ONLY_TOOLS, keepsSelectionOnSwitch, objectDrawingKey, type ToolId } from './tools';

export type GroupUiStep =
  /** O 5º elemento é a espessura do traço (padrão 1). preenchimento e traço podem ser o gradiente do roteiro (GradientSpec). */
  | ['rect' | 'oval', [number, number, number, number], string | GradientSpec | null, string | GradientSpec | null, number?]
  /** Reta na cor dada, de espessura 1 ou a do 5º item (a montagem). */
  | ['line', [Point, Point], null, string, number?]
  /** Modo Object Drawing para os passos de montagem seguintes; volta a false antes das ações. */
  | ['on']
  | ['off']
  | ['selectall']
  | ['group']
  | ['deselect']
  /** setSelectionRect do original: corta o solto e pega só grupos inteiros dentro (groupsInsideRect). */
  | ['selectrect', [number, number, number, number]]
  /** scaleSelection e depois rotateSelection do original: em volta do centro da caixa da seleção, os dois; o 5º item gira em volta desse canto da caixa (medida depois da escala), em vez do centro. */
  | ['transform', number, number, number, JsflRotationPoint?]
  /** mouseClick do original com a Selection: solta a seleção e pega o que o clique pega em p, sem deslocamento do mouse. */
  | ['click', Point]
  /** moveSelectionBy do original: moveFrameSelection(content, sel, dx, dy), sem passo de Desfazer. */
  | ['move', number, number]
  /** setCustomStroke do original com algo selecionado: repinta os traços da parte solta selecionada e os de todo elemento selecionado (recursivo); a seleção some. */
  | ['restroke', string, number]
  /** importLib do ui-setup: o item vem de ReplayOptions.bitmaps (o replay não lê arquivo); não faz nada. */
  | ['importLib', string]
  /** placeBitmap do ui-setup: o bitmap `nome` (ReplayOptions.bitmaps) posto por cima de tudo com a matriz [a, b, c, d, tx, ty] em px, na grade do original. */
  | ['placeBitmap', string, readonly [number, number, number, number, number, number]];

export type JsflRotationPoint = 'top left' | 'top right' | 'bottom left' | 'bottom right';

export interface GroupUiScenario {
  steps: GroupUiStep[];
  /** O preenchimento e o traço da barra podem ser um gradiente (matriz ausente = identidade, como o ui-setup). */
  toolbar?: { fill?: string | GradientSpec | null; stroke?: string | GradientSpec | null; thickness?: number };
  actions: Record<string, unknown>[];
}

/** O que um probe do original diz da seleção: as caixas dos grupos (sem traço) e se há parte solta. */
export interface GroupProbe {
  groups: Box[];
  shape: boolean;
}

/** O que um probe do original diz durante e depois da edição (os<roteiro>-<passo>.json). */
export interface EditProbe {
  /** Níveis de edição no momento (0 = cena); o original não exporta, os testes comparam com a barra das capturas. */
  depth: number;
  /** Caixa da seleção do nível atual (selectionBox: parte solta no deslocamento + grupos, sem traço); null = nada. Compara com `selectionRect`. */
  rect: Box | null;
  /** Caixas dos grupos da cena (nível 0), de baixo para cima; null para grupo vazio. Compara com os `isGroup` de `elements`. */
  sceneGroups: (Box | null)[];
}

/** Um elemento (grupo ou Drawing Object) como os probes do original o contam: a marca e a caixa sem traço. */
export interface ObjectBox {
  drawingObject: boolean;
  box: Box | null;
}

/** O que um probe do original diz dos Drawing Objects (<roteiro>-<passo>.json e `probes` dos dobj-*.json). */
export interface ObjectProbe {
  /** Compara com `objectDrawingMode`. */
  objectDrawing: boolean;
  /** Elementos selecionados do nível atual, em ordem crescente de índice; compara com os `isGroup` de `selection` (na cena). */
  selected: ObjectBox[];
  /** Elementos da cena (nível 0) como o documento os mostra, de baixo para cima; compara com os `isGroup` de `elements`. */
  sceneElements: ObjectBox[];
}

/** Onde ficam, na janela do original da sessão do roteiro, a seta de voltar e os itens da barra (clickWindow): crumbs[0] = Scene 1, crumbs[k] = nível k. */
export interface EditBarLayout {
  back: Point;
  crumbs: readonly Point[];
}

/** O que um probe do original diz de cada elemento da cena e da seleção (os). */
export interface ElementProbe {
  /**
   * Elementos da cena (nível 0), como o documento os mostra (raiz com a parte solta da seleção já fundida, o
   * `releasedRoot` do replay), de baixo para cima: marca, groupBounds, a, b, c, d da matriz (identidade sem matriz) e se
   * está selecionado (só na cena; dentro da edição, false). Compara com os `isGroup` de `elements` do probe do original, que
   * também são os da cena durante a edição.
   */
  elements: { drawingObject: boolean; box: Box | null; abcd: [number, number, number, number]; selected: boolean; locked: boolean }[];
  /** selectionBox da seleção no nível atual; null = nada. Compara com `selectionRect`. */
  rect: Box | null;
}

/** Onde ficam, na janela do original dos roteiros props-*, os controles de cor e de traço (clickWindow). */
export interface PaintUiLayout {
  /** Caixas que abrem o seletor. As do Properties só existem com FILL AND STROKE e ficam inertes sem o atributo; as do Tools sempre abrem. */
  chips: { at: Point; target: 'stroke' | 'fill'; panel: 'properties' | 'tools' | 'toolProperties' | 'color' }[];
  /** Com o seletor aberto pela caixa em `opener`: a cor clicada, null = "No color", undefined = fora (fecha sem mudar). */
  pickerAt: (opener: Point, click: Point) => string | null | undefined;
  /** O número Alpha da faixa de cima do seletor aberto por `opener` (o ponto `p` está em cima dele) e o hex dessa faixa. */
  pickerAlpha?: (opener: Point, p: Point) => boolean;
  pickerHex?: (opener: Point, p: Point) => boolean;
  /** Painel Color: lápis, balde, "No color" e o campo hex (as teclas até o Enter vão para ele); o campo Alpha e o campo R. */
  color: { stroke: Point; fill: Point; none: Point; hex: Point; alpha?: Point; r?: Point };
  /** Aba Swatches, volta para a aba Color e a cor de um clique com a aba Swatches aberta (undefined = fora). */
  swatches: { tab: Point; back: Point; at: (click: Point) => string | undefined };
  /** Properties: campo Stroke e campo Miter (as teclas até o Enter), listas Cap e Join (um clique abre, o seguinte escolhe). */
  fields: { thickness: Point; miter: Point; cap: { at: Point; items: [Point, CapType][] }; join: { at: Point; items: [Point, JoinType][] } };
  /** O Color em gradiente (Type, Overflow, Linear RGB, a barra dos ponteiros) e a fileira de gradientes do Swatches. */
  gradient?: GradientUiLayout;
  /** Canto de cima à esquerda do miolo do espectro e da barra de brilho, na janela (clickWindow, hoverWindow + mouse). */
  spectrum?: { square: Point; bar: Point };
  /** O botão System color picker do seletor aberto pela caixa em `opener`. */
  systemButton?: (opener: Point) => Point;
  /** A cor que a janela do sistema tem depois de cada `dialogInfo` "<nome>-pick" (o -pick.txt do original). */
  systemPick?: (name: string) => string | undefined;
}

/** Onde ficam, na janela do original dos roteiros grad-*, os controles de gradiente do Color e do Swatches (clickWindow, pathWindow, hoverWindow). */
export interface GradientUiLayout {
  /** Lista Type: o botão e os itens (um clique abre, o seguinte escolhe; fora dos itens só fecha). */
  type: { at: Point; items: Readonly<Record<Exclude<PaintType, 'hatch'>, Point>> };
  /** Lista Overflow (só existe com gradiente). */
  overflow: { at: Point; items: Readonly<Record<GradientOverflow, Point>> };
  linearRGB: Point;
  /**
   * A barra: x da posição 0 e da 255, a faixa dos ponteiros (`stripY`, de onde se mede a distância que tira) e a área que recebe o clique
   * (da barra colorida, `top`, até acima da prévia, `bottom`).
   */
  bar: { x0: number; x1: number; stripY: number; top: number; bottom: number };
  /** Com a aba Swatches aberta: o índice em GRADIENT_SWATCHES do clique; undefined = fora. */
  swatchAt: (click: Point) => number | undefined;
}

/** O que um `snap` do roteiro grava (os JSON props-<roteiro>-<snap>.json do original). */
export interface PaintSnap {
  /** A raiz como o documento a mostra (releasedRoot: a parte solta fundida onde está, sem soltar a seleção). */
  content: FrameContent;
  selection: FrameSelection | null;
  toolbar: ToolbarPaint;
  /** propertiesTarget da seleção (null sem seleção). */
  target: PropertiesTarget | null;
  /** O Lock Fill (botão e matriz), a ferramenta e o alvo da Gradient Transform (null = sem alças) naquele instante. */
  lockFill: LockFillState;
  tool: ToolId;
  gradientTarget: GradientTarget | null;
}

/** Onde ficam, na janela do original dos roteiros brm-*, os menus do Brush e o número do Smoothing (clickWindow). */
export interface BrushUiLayout {
  /** Botão que abre cada menu e os itens, na ordem de BRUSH_MODES, BRUSH_SIZES e BRUSH_SHAPES. */
  menus: Record<'mode' | 'size' | 'shape', { button: Point; items: readonly Point[] }>;
  /** O número do Smoothing: um clique abre o campo, as teclas vão para ele e '\r' aplica (parseSmoothing). */
  smoothing: Point;
}

export interface GroupReplay {
  /** A cor inicial da janela do sistema em cada `dialogInfo` "<nome>-dlg" (comparada com Red/Green/Blue do -dlg.txt). */
  systemDialogs: Record<string, string>;
  /** O Lock Fill no fim e em cada probe (pelo nome), e o alvo da Gradient Transform em cada probe. */
  lockFill: LockFillState;
  probeLockFills: Record<string, LockFillState>;
  probeGradientTargets: Record<string, GradientTarget | null>;
  /** O conteúdo do quadro (a raiz) no fim, com a seleção já solta no nível dela. */
  content: FrameContent;
  /** A seleção no fim, no nível em que o roteiro terminou, antes de soltar (null = nada selecionado). */
  selection: FrameSelection | null;
  /** Níveis em que o roteiro terminou ([] = cena). */
  levels: readonly EditLevel[];
  probes: Record<string, GroupProbe>;
  /** Os mesmos probes, com o nível e a caixa da seleção (mapa separado: `probes` continua igual para o). */
  editProbes: Record<string, EditProbe>;
  /** Os mesmos probes, com os Drawing Objects. */
  objectProbes: Record<string, ObjectProbe>;
  /** combineEnabled em cada `capture` (nome sem ".png"): o menu que o roteiro abriu ali. */
  combineMenus: Record<string, Record<CombineCommand, boolean>>;
  /** DeleteEnvelopeEnabled (Modify > Combine Objects > Delete Envelope) em cada `capture`, com a ferramenta de então. */
  deleteEnvelopeMenus: Record<string, boolean>;
  /** Os mesmos probes, com a matriz de cada elemento. */
  elementProbes: Record<string, ElementProbe>;
  /**
   * O palco inteiro em cada `{ "probe" }`: a raiz como o documento a mostra (releasedRoot) e a seleção do nível de então. Os testes de
   * instância comparam o que o ElementProbe não guarda (a translação da matriz, o ponto de transformação e a marca de instância).
   */
  stages: Record<string, { content: FrameContent; selection: FrameSelection | null }>;
  /**
   * A vista da Free Transform em cada `{ "probe" }` e `{ "capture" }` (nome sem ".png"), com a ferramenta de então: freeTransform
   * com seleção → frameTransformView(content(), sel) ?? (só parte solta ? transformView(sel.lifted) : null); outra ferramenta ou
   * sem seleção → null.
   */
  transformViews: Record<string, TransformView | null>;
  /** O que os menus Modify > Arrange e Modify > Transform deixam habilitado em cada `capture` (nome sem ".png"), + lock (lockEnabled(sel)) e unlockAll (hasLockedElements(content())). */
  menus: Record<string, { arrange: boolean; transform: TransformMenuState; lock: boolean; unlockAll: boolean; removeTransform: boolean; shape: boolean }>;
  /** editMenuState em cada `capture` (nome sem ".png"), com currentLayerBlocked false (o replay é de uma camada). */
  editMenus: Record<string, EditMenuState>;
  /** editProbe() em cada `capture`: muitos cenários grp-esel só têm captura, e o Properties do recorte diz a seleção. */
  captureProbes: Record<string, EditProbe>;
  /** O painel que o Properties mostra em cada `{ "probe" }` (propertiesPanel com a seleção e a ferramenta de então). */
  panels: Record<string, PropertiesPanelKind>;
  /** O painel que o Properties mostra em cada `{ "capture" }` (nome sem ".png"; propertiesPanel com a seleção e a ferramenta de então). */
  capturePanels: Record<string, PropertiesPanelKind>;
  /** O modo Object Drawing no fim. */
  objectDrawing: boolean;
  /** Um registro por `{ "snap": nome }` do roteiro. */
  snaps: Record<string, PaintSnap>;
  /** A barra de ferramentas no fim. */
  toolbar: ToolbarPaint;
  /** As opções em uso em cada pincelada (path ou click com o Brush), na ordem; a que não pinta nada também conta. */
  brushPasses: BrushOptions[];
  /** As linhas do Desfazer no fim (historyRows): o gesto do mouse da Selection grava com o nome do App (Move, Duplicate, Reshape). */
  history: HistoryRow[];
  /** A barra em cada `{ "probe" }` (os probes do original trazem toolbarFill e toolbarStroke). */
  probeToolbars: Record<string, ToolbarPaint>;
  /** A ferramenta ativa em cada `{ "probe" }` (o Eyedropper passa ao Paint Bucket ou ao Ink Bottle). */
  probeTools: Record<string, ToolId>;
  /** O To stage em cada `{ "probe" }` (compara com `alignToDocument` do original). */
  probeAlignToStage: Record<string, boolean>;
  /** As linhas do Desfazer (historyRows, com as desfeitas) em cada `{ "probe" }`. */
  probeHistory: Record<string, HistoryRow[]>;
  /** O texto de cada aviso aberto, na ordem (o do campo Alpha fora de 0–100). */
  notices: string[];
  /** O que o painel Color mostra no fim (a cor da seleção ou da barra, null = "sem cor"), por atributo. */
  colorPanel: { stroke: string | null; fill: string | null };
  /** O modo da Free Transform no fim e em cada `{ "probe" }` e `{ "capture" }` (nome sem ".png"); null = nenhum. */
  freeTransformMode: FreeTransformMode | null;
  freeTransformModes: Record<string, FreeTransformMode | null>;
}

export interface ReplayOptions {
  mouseOffset?: Point;
  /**
   * Os botões Rotate and Skew, Scale e Distort das Options da Free Transform (clickWindow): um clique liga, troca ou solta o modo com a
   * Free Transform ativa e uma seleção (o Distort, só com forma solta ou Drawing Object). O modo volta a nenhum ao trocar de ferramenta, em
   * Ctrl+Z e Ctrl+Y e quando a seleção some ou desabilita o Distort (nextFreeTransformMode).
   */
  modeButtons?: Readonly<Partial<Record<ActiveTransformMode, Point>>>;
  /** Raio do giro do Snap to Objects em pixels de tela (0 = ímã desligado, o padrão); usa FACTORY_SNAP_DISTANCES.rotation. */
  rotationSnapPx?: number;
  editBar?: EditBarLayout;
  /**
   * O primeiro botão da área Options (clickWindow): alterna o Object Drawing se a ferramenta ativa o tem como primeiro botão
   * (toolOptions; com a Selection ali é o Snap to Objects: ignorado).
   */
  optionsButton?: Point;
  /**
   * Botões do painel Tools (clickWindow): um clique num desses pontos troca de ferramenta pelo mesmo caminho da tecla (o botão da
   * Selection em dobj-ui-v-tools).
   */
  toolButtons?: readonly { at: Point; tool: ToolId }[];
  /**
   * Os botões Smooth e Straighten da área Options da Selection (clickWindow): um clique, com a seleção que os habilita, grava o passo
   * Smooth ou Straighten (também sem mudança) e ajusta como o App (pixel de tela 1: zoom 100%). Sem a opção, nada muda.
   */
  adjustButtons?: Readonly<Record<AdjustMode, Point>>;
  /** Itens do submenu Modify > Combine Objects (clickWindow). */
  combineMenu?: Partial<Record<CombineCommand, Point>>;
  /**
   * Itens de menu (clickWindow) pelo rótulo do Flush: 'Send to Back', 'Flip Horizontal', 'Undo'… Cada um chama o mesmo
   * caminho do App.
   */
  menuItems?: Record<string, Point>;
  /**
   * Campos do Properties (clickWindow): clicar em W/H abre um campo, as teclas seguintes vão para ele e '\r' aplica
   * (resizeSelectionTo com o cadeado de agora); clicar no cadeado alterna (começa aberto).
   */
  properties?: { w?: Point; h?: Point; lock?: Point };
  /** Os controles de cor e de traço (clickWindow) dos roteiros props-*. */
  paint?: PaintUiLayout;
  /** Os menus Brush Mode, Brush Size e Brush Shape e o número do Smoothing (clickWindow) dos roteiros brm-*. */
  brush?: BrushUiLayout;
  /**
   * O conteúdo de partida (a cena exportada pelo original, no lugar dos `steps` do roteiro): serve às provas que comparam só o que o
   * repintar muda, sem a diferença que o motor de fusão ainda tem em contatos quase tangentes curva×reta.
   */
  start?: FrameContent;
  /** O botão Lock Fill (clickWindow): alterna quando a ferramenta ativa o tem nas Options (Brush, Paint Bucket); senão ignorado. */
  lockFillButton?: Point;
  /** O Lock Fill no começo (começa ligado); a matriz é a do gradiente da barra do roteiro, identidade sem ela. */
  lockFillOn?: boolean;
  /** Os botões do painel Align (clickWindow) por comando, e o To stage. */
  alignButtons?: Partial<Record<AlignCommand | 'toStage', Point>>;
  /** O To stage no começo (padrão false). */
  alignToStage?: boolean;
  /** O zoom do roteiro ("zoom": 2): o px de tela do alcance das alças. Padrão 1. */
  zoom?: number;
  /** Os bitmaps da Library dos roteiros com placeBitmap, pelo nome do item: id e tamanho em pixels. */
  bitmaps?: Readonly<Record<string, { readonly mediaId: string; readonly width: number; readonly height: number }>>;
  /** A cor dos pixels dos bitmaps (o Eyedropper num bitmap não separado). Ausente = NO_PIXEL_COLORS: o clique no bitmap não pega nada. */
  pixels?: PixelColorSource;
  /** As fontes do Eyedropper numa letra de texto com seleção. Ausente = nenhum arquivo de fonte: letra nenhuma é pega. */
  fonts?: FontEnvironment;
}

const NO_FONTS: FontEnvironment = { catalog: [], files: new Map(), mapping: [], defaultFont: '_sans' };

const ARROWS: Record<number, Point> = { 37: [-1, 0], 38: [0, -1], 39: [1, 0], 40: [0, 1] };

/** Teclas de ferramenta que os roteiros usam. */
const KEY_TOOLS: Record<string, ToolId> = {
  V: 'selection',
  A: 'subselection',
  O: 'oval',
  E: 'eraser',
  R: 'rectangle',
  N: 'line',
  Y: 'pencil',
  B: 'brush',
  P: 'pen',
  I: 'eyedropper',
  K: 'paintBucket',
  S: 'inkBottle',
  Q: 'freeTransform',
  F: 'gradientTransform',
  L: 'lasso',
};

/** O estado de um passo de Desfazer: a raiz, a seleção (nas coordenadas do nível) e os níveis em que foi gravado. */
type Snapshot = { root: FrameContent; sel: FrameSelection | null; levels: EditLevel[] };

const samePoint = (a: unknown, b: Point) => Array.isArray(a) && a[0] === b[0] && a[1] === b[1];

/** skewSelection do original em volta de c: { a: 1, b: tan(y), c: −tan(x), d: 1 } (grp-tx-skew20: c = −0,364). */
const skewAbout = (c: Point, xDegrees: number, yDegrees: number): Matrix => {
  const tan = (degrees: number) => Math.tan((degrees * Math.PI) / 180);
  return compose(translation(c[0], c[1]), compose({ a: 1, b: tan(yDegrees), c: -tan(xDegrees), d: 1, tx: 0, ty: 0 }, translation(-c[0], -c[1])));
};

/** O mouse do os roteiro de ações (movido para scenario.ts); os testes que o importam daqui continuam iguais. */
export { driverPath };

/**
 * O gesto da Selection aberto pelo aperto do botão (a ordem do `startSelectionDrag` do StageArea). `move`: arrasta a seleção, e
 * `origin` é o conteúdo e a seleção do aperto; `press`: aperto sobre um canto ou uma borda (vira remodelagem se o mouse andar, seleção se
 * não); `marquee`: retângulo de seleção.
 */
type MouseGesture =
  | { mode: 'move'; start: Point; origin: { content: FrameContent; sel: FrameSelection }; recorded: boolean; before: History<Snapshot> | null }
  | { mode: 'press'; start: Point; base: Shape; target: ReshapeTarget; recorded: boolean; click: Shape | null }
  | { mode: 'marquee'; start: Point };

export function replayGroupScenario(s: GroupUiScenario, opts: ReplayOptions = {}): GroupReplay {
  const offset = opts.mouseOffset ?? [0, 0];
  const at = (p: Point): Point => [p[0] + offset[0], p[1] + offset[1]];
  const pixel = 1;
  const tolerance = CLICK_TOLERANCE_PX * pixel;
  // O tamanho dos bitmaps da Library do roteiro (o Eyedropper num preenchimento de bitmap leva item e tamanho para a barra).
  const bitmapSizes: BitmapSizes = (id) => Object.values(opts.bitmaps ?? {}).find((b) => b.mediaId === id);
  let root: FrameContent = opts.start ?? { shape: emptyShape(), elements: [] };
  let levels: EditLevel[] = [];
  let sel: FrameSelection | null = null;
  let tool = 'selection' as ToolId;
  let shiftHeld = false;
  let altHeld = false;
  let ctrlHeld = false;
  // O modo da Free Transform (memória do programa) e o que ele era em cada probe e captura.
  let ftMode: FreeTransformMode | null = null;
  const ftModes: Record<string, FreeTransformMode | null> = {};
  let objectDrawing = false;
  let undoStack: History<Snapshot> = emptyHistory();
  // O caminho da Pen em construção e o Drawing Object em que ele entra (o `object` do PlacedPen do App).
  let penPath: PenPath | null = null;
  let penObject: number | undefined;
  let penIds = 0;
  // O campo W ou H do Properties em edição (o texto digitado até o Enter) e o cadeado de proporção, que começa aberto.
  let field: SizeAxis | null = null;
  let fieldText = '';
  let sizeLocked = false;
  // A barra de ferramentas (a cor da próxima forma): muda com cada repintura, com ou sem seleção, e não entra no Desfazer.
  // Um gradiente na barra (o setColors do ui-setup) deixa a cor sólida guardada como estava (#7b7b7b, `solid`) e passa
  // a ser o último gradiente do Color.
  const barFill = s.toolbar?.fill;
  const barStroke = s.toolbar?.stroke;
  const fillGradient = isGradientSpec(barFill) ? gradientFromSpec(barFill) : undefined;
  const strokeGradient = isGradientSpec(barStroke) ? gradientFromSpec(barStroke) : undefined;
  const lastGradient = fillGradient ?? strokeGradient;
  // O Lock Fill (preferência do programa) e o ponto do último clique da Gradient Transform que achou um alvo (gradientAt do StageArea).
  let lockFillState: LockFillState = { on: opts.lockFillOn ?? false, matrix: fillGradient?.matrix ?? FACTORY_LOCK_FILL.matrix };
  let gradientAt: Point | null = null;
  const gradientPixel = 1 / (opts.zoom ?? 1);
  let toolbar: ToolbarPaint = {
    fillColor: typeof barFill === 'string' ? barFill : DEFAULT_TOOLBAR.fillColor,
    noFill: !barFill,
    strokeColor: typeof barStroke === 'string' ? barStroke : '#000000',
    noStroke: false,
    stroke: { ...DEFAULT_STROKE_SETTINGS, thickness: s.toolbar?.thickness ?? 1 },
    ...(fillGradient ? { fillGradient } : {}),
    ...(strokeGradient ? { strokeGradient } : {}),
    ...(lastGradient ? { lastGradient: gradientLook(lastGradient) } : {}),
  };
  // Os controles de cor: o seletor aberto (e por qual caixa), o atributo ativo do Color, a aba Swatches, o campo de
  // texto aberto (Stroke, Miter ou hex) e a lista Cap ou Join aberta.
  // `alpha` é o alfa da faixa de cima (0–255), `color` a cor da caixa, `drag` o arraste do número Alpha e `hex` o texto digitado na faixa.
  let picker = null as { opener: Point; target: 'stroke' | 'fill'; alpha: number; color: string | null; drag: { start: number; x0: number; percent: number } | null; hex: string | null } | null;
  // O campo Alpha do Color em edição (o texto e se está tudo marcado), os avisos abertos e onde o mouse está na janela (hoverWindow).
  let alphaField = null as { text: string; selected: boolean } | null;
  const notices: string[] = [];
  let windowMouse: Point = [0, 0];
  const probeToolbars: Record<string, ToolbarPaint> = {};
  const probeTools: Record<string, ToolId> = {};
  const probeLockFills: Record<string, LockFillState> = {};
  const probeAlignToStage: Record<string, boolean> = {};
  const probeHistory: Record<string, HistoryRow[]> = {};
  // O To stage é um estado só do programa (fora do documento e do Desfazer).
  let alignToStage = opts.alignToStage ?? false;
  const probeGradientTargets: Record<string, GradientTarget | null> = {};
  let colorTarget: 'stroke' | 'fill' = 'fill';
  let swatchesOpen = false;
  let paintField = null as { kind: 'thickness' | 'hex' | 'r'; text: string } | null;
  let paintList: 'cap' | 'join' | null = null;
  // A lista Type ou Overflow do Color aberta e o arraste de um ponteiro na barra do gradiente (o `Drag` do GradientEditor).
  let gradientList: 'type' | 'overflow' | null = null;
  let barDrag = null as { base: Gradient; index: number; added: boolean; pressX: number } | null;
  // O campo Miter do Properties: o texto, se está "tudo selecionado" (a próxima tecla substitui) e se algo foi digitado.
  let miterField = null as { text: string; selected: boolean; typed: boolean } | null;
  let gestureRecorded = false;
  // As posições do espectro (estado do painel), o gesto aberto no quadrado ou na barra e a janela de cores do sistema aberta.
  let spectrumPanel: SpectrumPanel | null = null;
  let spectrumGesture = null as
    | { kind: 'spectrum'; base: SpectrumPositions; last: SpectrumPositions }
    | { kind: 'bar'; bar: BarGesture; last: SpectrumPositions }
    | null;
  let systemDialog = null as { target: 'stroke' | 'fill'; initial: string; picked: string | null } | null;
  const systemDialogs: Record<string, string> = {};
  // O Brush: as opções, o menu aberto (clickWindow no botão dele) e o texto do campo Smoothing (null = fechado).
  let brushOptions: BrushOptions = { ...DEFAULT_BRUSH_OPTIONS };
  let brushMenu = null as 'mode' | 'size' | 'shape' | null;
  let smoothingText = null as string | null;
  const brushPasses: BrushOptions[] = [];
  // O mouse está sobre a janela, não sobre o palco (hoverWindow): o aperto e o solto seguintes são de um botão da janela e não agem no palco.
  let mouseOnStage = true;
  // O mouse da Selection: onde está (`move` com pontos) e o gesto aberto pelo `mouse: "down"`, que o `mouse: "up"` fecha.
  let mouse: Point = [0, 0];
  let gesture: MouseGesture | null = null;

  /** O conteúdo do nível em que a edição está (a raiz na cena): o que as ferramentas enxergam. */
  const content = (): FrameContent => levelContent(root, levels)!;
  const setContent = (next: FrameContent) => {
    root = replaceLevelContent(root, levels, next);
  };

  /** A raiz com a parte solta da seleção fundida onde está, sem soltar a seleção: o documento como a tela e o arquivo o mostram. */
  const releasedRoot = (): FrameContent =>
    sel && hasShapeParts(sel) ? replaceLevelContent(root, levels, { shape: commitSelection(sel.lifted), elements: content().elements }) : root;
  /** Solta a seleção: a parte solta levantada se funde onde está; grupos não ficam levantados. */
  const commit = () => {
    root = releasedRoot();
    sel = null;
  };
  const snapshot = (): Snapshot => ({ root, sel, levels });
  // `step`: o nome e a soma do passo, como no App; só as setas dão um (somam numa linha só, e um Ctrl+Z as desfaz juntas), o resto
  // grava sem nome. Um aperto do mouse ou o Ctrl+A encerram a soma (endMerge), como no original.
  const checkpoint = (before: Snapshot = snapshot(), step?: StepRecord) => {
    undoStack = record(undoStack, before, step);
  };
  /** O aperto do mouse no palco (clique, arraste, `mouse: "down"`) encerra a soma das setas, menos com a Hand e a Zoom (pressEndsNudge). */
  const pressStage = () => {
    if (pressEndsNudge(tool)) undoStack = endMerge(undoStack);
  };
  const apply = (edit: { content: FrameContent; selection: FrameSelection | null }) => {
    setContent(edit.content);
    sel = edit.selection;
  };
  /** Sai até sobrarem `depth` níveis (o App: exitScope), com a seleção que a regra do original deixa. */
  const exitTo = (depth: number) => {
    const out = exitLevels(root, levels, depth, sel);
    [root, levels, sel] = [out.root, out.levels, out.selection];
  };
  /** Termina o caminho da Pen (Esc, trocar de ferramenta, Desfazer): o que já entrou no desenho fica. */
  const endPen = () => {
    penPath = null;
    penObject = undefined;
  };

  /** Rect e Oval da montagem e das ações de API: solta a seleção e desenha; com o modo ligado vira Drawing Object, sem fundir. Nunca deixa seleção. */
  const drawStep = (step: Extract<GroupUiStep, { 0: 'rect' | 'oval' | 'line' }>) => {
    commit();
    let drawn: Shape;
    if (step[0] === 'line') {
      const spec = step[4] === undefined ? step[3] : { color: step[3], thickness: step[4], cap: 'round' as const, join: 'round' as const, miter: 3 };
      drawn = stepShape(['line', step[1], null, spec]);
    }
    else {
      const [kind, [left, top, right, bottom], fill, stroke, thickness] = step;
      if (isGradientSpec(fill) || isGradientSpec(stroke)) {
        // Gradiente com a matriz do roteiro (a do setCustomFill do ui-setup), sem ajuste à forma.
        const paintOf = (v: string | GradientSpec | null): Fill | null => (isGradientSpec(v) ? gradientFill(gradientFromSpec(v)) : v ? { color: v } : null);
        const ink = paintOf(stroke);
        const line: Stroke | null = ink && withStrokePaint({ color: ink.color, thickness: thickness ?? 1, ...(thickness === undefined ? {} : { cap: 'round' as const, join: 'round' as const, miterLimit: 3 }) }, ink);
        drawn = (kind === 'rect' ? rectangleShape : ovalShape)({ left, top, right, bottom }, paintOf(fill), line);
      } else {
        const spec = thickness === undefined || !stroke ? stroke : { color: stroke, thickness, cap: 'round' as const, join: 'round' as const, miter: 3 };
        drawn = stepShape([kind, { left, top, right, bottom }, fill, spec]);
      }
    }
    if (objectDrawing) {
      const edit = addDrawingObject(content(), drawn);
      if (edit) setContent(edit.content);
    } else setContent({ shape: mergeShapes(content().shape, drawn), elements: content().elements });
  };

  /** Repinta os traços da parte solta selecionada e os de todo elemento selecionado (recursivo); a seleção some. */
  const restroke = (color: string, thickness: number) => {
    if (!sel) return;
    const paint = (shape: FrameContent['shape'], only?: ReadonlySet<number>) => ({
      edges: shape.edges.map((e, i) => (e.stroke && (!only || only.has(i)) ? { ...e, stroke: { ...e.stroke, color, thickness } } : e)),
    });
    const repaint = (g: FrameElement): FrameElement => ({ ...g, shape: paint(g.shape), elements: g.elements.map(repaint) });
    const parts = hasShapeParts(sel);
    const picked = new Set(sel.groups);
    setContent({
      shape: parts ? paint(sel.lifted.original, sel.lifted.parts.strokes) : content().shape,
      elements: content().elements.map((g, i) => (picked.has(i) ? repaint(g) : g)),
    });
    sel = null;
  };

  /**
   * Uma mudança dos controles de cor (o `applyPaint` do App): a barra muda sempre; com seleção, repaintFrameSelection, e só se
   * algo mudou grava um passo de Desfazer (antes) e aplica. `gesture`: o arraste do slider, que grava um passo só.
   */
  const paint = (change: PaintChange, gesture = false, recordUnchanged = false) => {
    toolbar = toolbarAfter(toolbar, change);
    if (change.kind === 'fillGradient' && change.fit === 'refit') lockFillState = lockFillAfterBarGradient(lockFillState);
    if (!sel) return;
    const edit = repaintFrameSelection(content(), sel, change);
    if (!edit) {
      // O gesto do espectro grava a linha mesmo sem mudança (o applyPaint do App), sem tocar documento nem seleção.
      if (recordUnchanged) {
        undoStack = endMerge(undoStack);
        checkpoint(undefined, stepRecord(paintStepAction(change)));
      }
      return;
    }
    const records = !gesture || !gestureRecorded;
    if (records) checkpoint(undefined, stepRecord(paintStepAction(change)));
    if (gesture) gestureRecorded = true;
    apply(edit);
    // As linhas "Stroke Color" a mais de um gesto de gradiente no traço, vazias, com o estado depois da mudança (o applyPaint do App).
    if (records) for (let k = 1; k < paintStepLines(change); k++) checkpoint(snapshot(), stepRecord(paintStepAction(change)));
  };
  const selectionTarget = (): PropertiesTarget | null => (sel ? propertiesTarget(content(), sel) : null);
  /** A pintura que o Color mostra (colorPanelPaint): a da primeira selecionada com o atributo, senão a da barra para a ferramenta ativa. */
  const shownPaint = (target: 'stroke' | 'fill'): Fill | null => {
    const bar = toolbarStyle(toolbar, tool);
    return colorPanelPaint(target, sel ? firstPaints(selectionPaintShapes(content(), sel)) : null, target === 'fill' ? bar.fill : bar.stroke && strokePaintOf(bar.stroke));
  };
  // O ponteiro selecionado do Color (o `stopIndex` do ColorMixer): 0 ao entrar num gradiente, preso ao número de ponteiros.
  let stopIndex = 0;
  let showedGradient = false;
  /** O gradiente que o Color mostra no atributo ativo (null = cor sólida ou "sem cor"); entrar num gradiente volta o ponteiro ao 0. */
  const shownGradient = (): Gradient | null => {
    const g = shownPaint(colorTarget)?.gradient ?? null;
    if (g && !showedGradient) stopIndex = 0;
    showedGradient = !!g;
    return g;
  };
  const currentStop = (g: Gradient): number => Math.min(stopIndex, g.stops.length - 1);
  /** O que o painel Color mostra para o atributo: a cor da primeira selecionada ou a da barra; com gradiente, a do ponteiro selecionado. */
  const shownColor = (target: 'stroke' | 'fill'): string | null => {
    const g = target === colorTarget ? shownGradient() : null;
    if (g) return g.stops[currentStop(g)]!.color;
    return colorPanelColor(target, sel ? firstPaintColors(selectionPaintShapes(content(), sel)) : null, toolbarStyle(toolbar, tool)[target]?.color ?? null);
  };
  const paintColor = (target: 'stroke' | 'fill', color: string | null) => paint(colorChangeFor(target, color));
  /** Os campos hex, Alpha e R do Color: com gradiente editam o ponteiro selecionado (setStopColor, gesto `stopColor`), senão a cor. */
  const panelColor = (color: string) => {
    const g = shownGradient();
    if (g) paint(gradientEditChange(colorTarget, setStopColor(g, currentStop(g), color), 'stopColor'));
    else paintColor(colorTarget, color);
  };
  /** A cor mostrada vira a chave do painel do espectro (o ColorMixer) e devolve as posições de agora; null = "sem cor" (sem espectro). */
  const syncSpectrum = (): { shown: string; positions: SpectrumPositions } | null => {
    const shown = shownColor(colorTarget);
    if (shown === null) return null;
    const g = shownGradient();
    spectrumPanel = syncSpectrumPanel(spectrumPanel, spectrumPanelKey(colorTarget, g ? currentStop(g) : null, shown), shown);
    return { shown, positions: spectrumPanel.positions };
  };
  /** O aperto no quadrado ou na barra (pixels relativos ao miolo); false = fora das duas áreas. */
  const spectrumPress = (point: Point, area: { square: Point; bar: Point }): boolean => {
    const now = syncSpectrum();
    if (!now) return false;
    const [sx, sy] = [point[0] - area.square[0], point[1] - area.square[1]];
    if (onSpectrum(sx, sy)) {
      spectrumGesture = { kind: 'spectrum', base: now.positions, last: spectrumAt(now.positions, sx, sy) };
      return true;
    }
    const [bx, by] = [point[0] - area.bar[0], point[1] - area.bar[1]];
    if (!onBrightnessBar(bx, by)) return false;
    const bar = spectrumBarPress(now.positions, by);
    spectrumGesture = { kind: 'bar', bar, last: barAt(bar, by) };
    return true;
  };
  const spectrumMove = (point: Point, area: { square: Point; bar: Point }) => {
    const g = spectrumGesture;
    if (!g) return;
    if (g.kind === 'spectrum') g.last = spectrumAt(g.base, point[0] - area.square[0], point[1] - area.square[1]);
    else g.last = barAt(g.bar, point[1] - area.bar[1]);
  };
  /** O solto: a cor das posições finais com o alfa mostrado chega à caixa ativa (ponteiro do gradiente) num passo; as posições ficam no painel. */
  const spectrumRelease = () => {
    const g = spectrumGesture;
    spectrumGesture = null;
    const now = syncSpectrum();
    if (!g || !now) return;
    const final = g.last;
    const gradient = shownGradient();
    const stop = gradient ? currentStop(gradient) : null;
    spectrumPanel = { key: spectrumPanelKey(colorTarget, stop, spectrumColor(final)), positions: final };
    const color = spectrumGestureColor(final, now.shown);
    const change = gradient ? gradientEditChange(colorTarget, setStopColor(gradient, stop!, color), 'stopColor') : colorChangeFor(colorTarget, color);
    const own = sel ? firstPaints(selectionPaintShapes(content(), sel)) : null;
    paint(change, false, spectrumRecordsUnchanged(own ? own[colorTarget] : null));
  };
  /** Os controles de traço do Properties estão habilitados: forma ou Drawing Object com pelo menos um traço. */
  const strokeControls = (): boolean => {
    const t = selectionTarget();
    return !!t && t.kind !== 'group' && t.paint.stroke !== null;
  };
  /** O campo Miter só habilita com Join Miter em todos os traços selecionados. */
  const miterEnabled = (): boolean => {
    const t = selectionTarget();
    return strokeControls() && t !== null && t.kind !== 'group' && t.paint.stroke !== null && t.paint.stroke.join === 'miter';
  };
  /** Um gesto no campo Miter (o `miterField` do App): a barra muda com a confirmação; com seleção, o passo é gravado antes da mudança. */
  const miterGesture = (g: Parameters<typeof miterFieldStep>[0]) => {
    const { records, change } = miterFieldStep(g);
    if (change) toolbar = toolbarAfter(toolbar, change);
    if (!sel) return;
    const edit = change && repaintFrameSelection(content(), sel, change);
    if (records) {
      undoStack = endMerge(undoStack);
      checkpoint(undefined, stepRecord('paint.miter'));
    }
    if (edit) apply(edit);
  };
  const openMiter = () => {
    const t = selectionTarget();
    const v = t && t.kind !== 'group' && t.paint.stroke ? t.paint.stroke.miterLimit : 'mixed';
    miterField = { text: miterFieldText(v), selected: true, typed: false };
    miterGesture({ kind: 'open' });
  };
  const confirmMiter = () => {
    const f = miterField;
    miterField = null;
    if (f) miterGesture({ kind: 'confirm', text: f.typed ? f.text : null });
  };
  /** Enter (ou tirar o foco) no campo de texto aberto: Stroke ou hex, o último no atributo ativo do Color. */
  const applyPaintField = () => {
    const f = paintField;
    paintField = null;
    if (!f) return;
    if (f.kind === 'hex') {
      const rgb = parseHex(f.text);
      // O hex digitado não tem alfa (leva a cor a 100%) e com "sem cor" o campo não existe.
      if (rgb && shownColor(colorTarget) !== null) panelColor(toHex(rgb));
      return;
    }
    if (f.kind === 'r') {
      const shown = shownColor(colorTarget);
      if (shown !== null && f.text !== '' && Number.isFinite(Number(f.text))) panelColor(withChannel(shown, 'r', Number(f.text)));
      return;
    }
    const v = Number(f.text);
    if (!Number.isFinite(v) || f.text === '' || v <= 0) return;
    paint({ kind: 'thickness', thickness: clampThickness(v) });
  };

  /** Enter (ou um clique noutro ponto) no campo Alpha do Color: aplica a cor mostrada com o alfa novo; fora de 0–100 abre o aviso e nada muda. */
  const applyAlphaField = () => {
    const f = alphaField;
    alphaField = null;
    const shown = shownColor(colorTarget);
    if (!f || shown === null) return;
    const byte = alphaFromField(f.text);
    if (byte === null) notices.push(ALPHA_RANGE_MESSAGE);
    else panelColor(withAlpha(shown, byte));
  };

  /** O ponto (janela) está na área da barra do gradiente que recebe o aperto (a barra colorida e a faixa dos ponteiros). */
  const onGradientBar = (p: Point, bar: GradientUiLayout['bar']): boolean =>
    p[0] >= bar.x0 - STOP_REACH_PX && p[0] <= bar.x1 + STOP_REACH_PX && p[1] >= bar.top && p[1] <= bar.bottom;
  /**
   * O aperto na barra do gradiente (o `press` do GradientEditor): num ponteiro (stopAtBar) o seleciona e começa o arraste; fora de ponteiro
   * acrescenta um (addStop; nada com 15). true = o aperto foi da barra.
   */
  const barPress = (p: Point, bar: GradientUiLayout['bar']): boolean => {
    const g = shownGradient();
    if (!g || !onGradientBar(p, bar)) return false;
    const x = p[0] - bar.x0;
    const hit = stopAtBar(g, x, bar.x1 - bar.x0);
    if (hit !== null) {
      stopIndex = hit;
      barDrag = { base: g, index: hit, added: false, pressX: x };
      return true;
    }
    const added = addStop(g, barPosition(x, bar.x1 - bar.x0));
    if (added) barDrag = { base: added.gradient, index: added.index, added: true, pressX: x };
    return true;
  };
  /**
   * O solto do arraste (o `release` do GradientEditor): releaseStop com a posição do arraste (draggedStopPosition) e a distância à faixa; o acrescentado é um gesto
   * `addStop`; sem mudança (clique num ponteiro) só seleciona; senão `dragStop` ou `removeStop`. Uma mudança só, ao soltar.
   */
  const barRelease = (p: Point, bar: GradientUiLayout['bar']) => {
    const drag = barDrag;
    barDrag = null;
    if (!drag) return;
    const width = bar.x1 - bar.x0;
    const position = draggedStopPosition(drag.base.stops[drag.index]!.position, drag.pressX, p[0] - bar.x0, drag.added, width);
    const done = releaseStop(drag.base, drag.index, position, Math.abs(p[1] - bar.stripY));
    stopIndex = done.index;
    if (drag.added) paint(gradientEditChange(colorTarget, done.gradient, 'addStop'));
    else if (gradientLookKey(done.gradient) !== gradientLookKey(drag.base))
      paint(gradientEditChange(colorTarget, done.gradient, done.gradient.stops.length < drag.base.stops.length ? 'removeStop' : 'dragStop'));
  };

  /**
   * Um clique nos controles de gradiente do Color e do Swatches. A lista aberta recebe o clique primeiro (num item escolhe, fora só
   * fecha). Type: typeChange; Overflow e Linear RGB e a barra só existem com gradiente. true = o clique foi de um desses controles.
   */
  const gradientClick = (point: Point, layout: GradientUiLayout): boolean => {
    const at = (p: Point) => samePoint(point, p);
    if (gradientList) {
      const list = gradientList;
      gradientList = null;
      if (list === 'type') {
        const type = PAINT_TYPES.find((t) => t !== 'hatch' && at(layout.type.items[t]));
        const change = type && typeChange(colorTarget, type, shownPaint(colorTarget), toolbar);
        if (change) paint(change);
      } else {
        const g = shownGradient();
        const overflow = (['extend', 'reflect', 'repeat'] as const).find((o) => at(layout.overflow.items[o]));
        // A lista só muda com outro valor (o `onChange` do select).
        if (g && overflow && overflow !== g.overflow) paint(gradientEditChange(colorTarget, withOverflow(g, overflow), 'overflow'));
      }
      return true;
    }
    // Com a aba Swatches aberta, só a fileira de gradientes; o resto é da aba Color.
    if (swatchesOpen) {
      const i = layout.swatchAt(point);
      if (i === undefined) return false;
      // O Swatches põe o gradiente sempre no preenchimento e ativa a caixa de preenchimento.
      const change = gradientSwatchChange(shownPaint('fill'), GRADIENT_SWATCHES[i]!);
      if (change) {
        colorTarget = 'fill';
        paint(change);
      }
      return true;
    }
    if (at(layout.type.at)) {
      gradientList = 'type';
      return true;
    }
    const g = shownGradient();
    if (!g) return false;
    if (at(layout.overflow.at)) gradientList = 'overflow';
    else if (at(layout.linearRGB)) paint(gradientEditChange(colorTarget, withLinearRGB(g, !g.linearRGB), 'linearRGB'));
    else if (barPress(point, layout.bar)) barRelease(point, layout.bar);
    else return false;
    return true;
  };

  /**
   * Um clique na janela do original num controle de cor ou de traço. O seletor aberto, a lista aberta e o campo de texto
   * aberto são os primeiros a receber o clique. Devolve true se o clique foi de um desses controles.
   */
  const paintClick = (point: Point, layout: PaintUiLayout): boolean => {
    const at = (p: Point) => samePoint(point, p);
    if (paintField) applyPaintField();
    if (alphaField) applyAlphaField();
    // Um clique em qualquer outro ponto confirma o campo Miter aberto (blur); no próprio campo ele continua aberto.
    if (miterField) {
      if (at(layout.fields.miter)) return true;
      confirmMiter();
    }
    if (picker) {
      const { opener, target, alpha, color: own } = picker;
      // O hex da faixa de cima recebe as teclas até o Enter; o número Alpha só arrasta (hoverWindow e mouse).
      if (layout.pickerHex?.(opener, point)) {
        picker.hex = '';
        return true;
      }
      if (layout.pickerAlpha?.(opener, point)) return true;
      picker = null;
      // O botão System color picker fecha o seletor e abre a janela de cores do sistema com a cor da caixa.
      if (layout.systemButton && samePoint(point, layout.systemButton(opener))) {
        systemDialog = { target, initial: systemPickerInitial(own), picked: null };
        return true;
      }
      const color = layout.pickerAt(opener, point);
      // A amostra leva o alfa da faixa de cima: o da caixa, ou o guardado na barra com "sem cor".
      if (color !== undefined) paintColor(target, color === null ? null : withAlpha(color, alpha));
      return true;
    }
    if (paintList) {
      const list = paintList;
      paintList = null;
      if (list === 'cap') {
        const item = layout.fields.cap.items.find(([p]) => at(p));
        if (item) paint({ kind: 'cap', cap: item[1] });
      } else {
        const item = layout.fields.join.items.find(([p]) => at(p));
        if (item) paint({ kind: 'join', join: item[1] });
      }
      return true;
    }
    // Um clique no quadrado ou na barra é aperto e solto no mesmo ponto.
    if (layout.spectrum && !swatchesOpen && spectrumPress(point, layout.spectrum)) {
      spectrumRelease();
      return true;
    }
    if (layout.gradient && gradientClick(point, layout.gradient)) return true;
    const chip = layout.chips.find((c) => at(c.at));
    if (chip) {
      const t = selectionTarget();
      const exists = !!t && t.kind !== 'group' && (chip.target === 'stroke' ? t.paint.stroke !== null : t.paint.fill !== null);
      // A caixa do Color também ativa o atributo (o clique sobe até a caixa).
      if (chip.panel === 'color') colorTarget = chip.target;
      if (chip.panel !== 'properties' || exists) {
        // O alfa da faixa: o da caixa; as do Tools e do Properties de ferramenta usam o guardado na barra (também com "sem cor"), as do Properties de
        // seleção o da seleção (255 com "---").
        const barColor = chip.target === 'fill' ? toolbar.fillColor : toolbar.strokeColor;
        const selColor = t && t.kind !== 'group' ? (chip.target === 'fill' ? t.paint.fill : t.paint.stroke?.color) : null;
        const own = chip.panel === 'color' ? (shownPaint(chip.target)?.color ?? null) : chip.panel === 'properties' ? (selColor === 'mixed' || !selColor ? null : typeof selColor === 'string' ? selColor : selColor.color) : barColor;
        picker = { opener: chip.at, target: chip.target, alpha: own ? alphaOf(own) : 255, color: own, drag: null, hex: null };
      }
      return true;
    }
    const { color, swatches, fields } = layout;
    if (at(color.stroke)) colorTarget = 'stroke';
    else if (at(color.fill)) colorTarget = 'fill';
    else if (at(color.none)) paintColor(colorTarget, null);
    else if (at(color.hex)) paintField = { kind: 'hex', text: '' };
    else if (color.r && at(color.r)) paintField = shownColor(colorTarget) === null ? null : { kind: 'r', text: '' };
    else if (color.alpha && at(color.alpha)) alphaField = shownColor(colorTarget) === null ? null : { text: alphaFieldText(alphaOf(shownColor(colorTarget)!)), selected: false };
    else if (at(swatches.tab)) swatchesOpen = true;
    else if (at(swatches.back)) swatchesOpen = false;
    else if (swatchesOpen && swatches.at(point) !== undefined) {
      const change = swatchesChange(colorTarget, shownColor(colorTarget), swatches.at(point)!);
      if (change) paint(change);
    }
    else if (at(fields.thickness)) {
      if (strokeControls()) paintField = { kind: 'thickness', text: '' };
    } else if (at(fields.miter)) {
      if (miterEnabled()) openMiter();
    } else if (at(fields.cap.at)) {
      if (strokeControls()) paintList = 'cap';
    } else if (at(fields.join.at)) {
      if (strokeControls()) paintList = 'join';
    } else return false;
    return true;
  };

  /** Troca de ferramenta (tecla ou botão do Tools, o `selectTool` do App): o caminho da Pen termina; a seleção só fica se keepsSelectionOnSwitch. */
  const switchTool = (next: ToolId) => {
    if (next !== tool) ftMode = nextFreeTransformMode(ftMode, { kind: 'toolChange' });
    // Entrar na Subselection com a seleção movida ou transformada a funde antes; parada (também repintada) ela fica guardada.
    if (next !== tool && HIDES_SELECTION_TOOLS.has(next) && sel && selectionChanged(sel.lifted)) commit();
    else if (next !== tool && next === 'gradientTransform') {
      // A Gradient Transform mantém uma região, um trecho ou um Drawing Object com gradiente, parado; senão solta.
      if (!sel || !gradientToolKeepsSelection(content(), sel, tolerance, NO_BITMAPS)) commit();
    } else if (next !== tool && !keepsSelectionOnSwitch(tool, next)) commit();
    if (next !== tool && tool === 'pen') endPen();
    if (next !== tool) gradientAt = null;
    tool = next;
  };

  /** O alvo da Gradient Transform à vista agora (a seleção, ou o grupo comum do último clique). */
  const gradientNow = (): GradientTarget | null => (tool === 'gradientTransform' ? gradientTargetNow(content(), sel, gradientAt, tolerance, NO_BITMAPS) : null);
  /** O clique da Gradient Transform: seleciona (ou tira) a pintura sob o ponto; sobre uma alça só aperta (nada muda). */
  const gradientToolClick = (p: Point) => {
    const now = gradientNow();
    if (now && gradientHandleAt(gradientHandles(now), p, gradientPixel)) return;
    commit();
    const pick = gradientPickAt(content(), p, tolerance, NO_BITMAPS);
    sel = pick.selection;
    gradientAt = pick.target ? p : null;
  };
  /** O arraste da Gradient Transform: aperto numa alça e solto no último ponto (um passo "Fill Transform"); sem alça, o clique no primeiro ponto. */
  const gradientDrag = (from: Point, to: Point) => {
    const now = gradientNow();
    const handle = now && gradientHandleAt(gradientHandles(now), from, gradientPixel);
    if (!now || !handle) return gradientToolClick(from);
    const edit = applyGradientEdit(content(), sel, now, dragGradientHandle(now, handle, to));
    checkpoint(snapshot(), stepRecord('gradientTransform.drag'));
    apply(edit);
  };

  const runStep = (step: GroupUiStep) => {
    if (step[0] === 'rect' || step[0] === 'oval' || step[0] === 'line') drawStep(step);
    else if (step[0] === 'on') objectDrawing = true;
    else if (step[0] === 'off') objectDrawing = false;
    else if (step[0] === 'selectall') sel = selectAllContent(content());
    else if (step[0] === 'group') {
      const edit = groupSelection(content(), sel);
      if (edit) apply(edit);
    } else if (step[0] === 'deselect') commit();
    else if (step[0] === 'importLib') {
      // O item já está em opts.bitmaps: nada a fazer.
    } else if (step[0] === 'placeBitmap') {
      const item = opts.bitmaps?.[step[1]];
      if (!item) throw new Error(`placeBitmap: o item ${step[1]} não está em ReplayOptions.bitmaps`);
      const [a, b, c, d, tx, ty] = step[2];
      // Como o ui-setup: solta a seleção e põe o bitmap por cima de tudo, na grade que o original dá à matriz de um elemento.
      commit();
      setContent({ shape: content().shape, elements: [...content().elements, bitmapElement({ id: item.mediaId, width: item.width, height: item.height }, gridMatrix({ a, b, c, d, tx, ty }))] });
    } else if (step[0] === 'transform') {
      // O original escala a seleção em volta do ponto de transformação (o centro da caixa) e gira em volta do novo centro.
      const [, sx, sy, degrees, corner] = step;
      // A API do original guarda a matriz na grade (16.16 e twips) a cada transformação; o replay a imita para o W/H partir do mesmo ponto.
      const gridded = (edit: FrameEdit) => {
        const picked = new Set(sel?.groups ?? []);
        apply({ ...edit, content: { shape: edit.content.shape, elements: edit.content.elements.map((e, i) => (picked.has(i) && e.matrix ? { ...e, matrix: gridMatrix(e.matrix) } : e)) } });
      };
      const centered = (make: (c: Point) => Matrix) => {
        if (!sel) return;
        const box = selectionBox(content(), sel);
        if (box) gridded(transformFrameSelectionBy(content(), sel, make([(box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2])));
      };
      if (sx !== 1 || sy !== 1) centered((c) => scaleAbout(c, sx, sy));
      if (degrees && corner) {
        if (sel) {
          const box = selectionBox(content(), sel);
          if (box) gridded(transformFrameSelectionBy(content(), sel, rotateAbout([corner.endsWith('left') ? box.minX : box.maxX, corner.startsWith('top') ? box.minY : box.maxY], degrees)));
        }
      } else if (degrees) centered((c) => rotateAbout(c, degrees));
    } else if (step[0] === 'click') {
      commit();
      const p = step[1];
      const g = pickableGroupAt(content().elements, p, tolerance);
      if (g !== null) sel = groupsOnly(content().shape, [g]);
      else {
        const parts = partsAt(content().shape, p, tolerance, false);
        sel = parts ? { lifted: lift(content().shape, parts), groups: [] } : null;
      }
    } else if (step[0] === 'move') {
      if (sel) apply(moveFrameSelection(content(), sel, step[1], step[2]));
    } else if (step[0] === 'restroke') restroke(step[1], step[2]);
    else if (step[0] === 'selectrect') {
      commit();
      const [l, t, r, b] = step[1];
      const rect: Rect = { left: l, top: t, right: r, bottom: b };
      const lifted = marqueeSelect(content().shape, rect);
      const groups = groupsInsideRect(content().elements, marqueeRect(rect));
      if (lifted.floating.edges.length || groups.length) sel = lifted.floating.edges.length ? { lifted, groups } : groupsOnly(content().shape, groups);
    }
  };

  // ---- Montagem (original) ----
  for (const step of s.steps) runStep(step);
  // As ações sempre começam com o modo desligado.
  objectDrawing = false;

  const probes: GroupReplay['probes'] = {};
  const editProbes: GroupReplay['editProbes'] = {};
  const objectProbes: GroupReplay['objectProbes'] = {};
  const combineMenus: GroupReplay['combineMenus'] = {};
  const deleteEnvelopeMenus: GroupReplay['deleteEnvelopeMenus'] = {};
  const elementProbes: GroupReplay['elementProbes'] = {};
  const stages: GroupReplay['stages'] = {};
  const transformViews: GroupReplay['transformViews'] = {};
  const menus: GroupReplay['menus'] = {};
  const panels: GroupReplay['panels'] = {};
  const capturePanels: GroupReplay['capturePanels'] = {};
  const editMenus: GroupReplay['editMenus'] = {};
  const captureProbes: GroupReplay['captureProbes'] = {};
  const probe = (): GroupProbe => ({
    groups: (sel?.groups ?? []).flatMap((i) => {
      const b = groupBounds(content().elements[i]!);
      return b ? [b] : [];
    }),
    shape: !!sel && hasShapeParts(sel),
  });
  const editProbe = (): EditProbe => ({
    depth: levels.length,
    rect: sel && selectionBox(content(), sel),
    // Os grupos da cena como o documento os mostra: com a parte solta da seleção fundida onde está (o original já a aplicou no grupo).
    sceneGroups: releasedRoot().elements.map(groupBounds),
  });
  const objectProbe = (): ObjectProbe => ({
    objectDrawing,
    selected: [...(sel?.groups ?? [])]
      .sort((a, b) => a - b)
      .map((i) => ({ drawingObject: isDrawingObject(content().elements[i]!), box: groupBounds(content().elements[i]!) })),
    sceneElements: releasedRoot().elements.map((e) => ({ drawingObject: isDrawingObject(e), box: groupBounds(e) })),
  });

  const elementProbe = (): ElementProbe => ({
    elements: releasedRoot().elements.map((e, i) => ({
      drawingObject: isDrawingObject(e),
      box: groupBounds(e),
      abcd: e.matrix ? [e.matrix.a, e.matrix.b, e.matrix.c, e.matrix.d] : [1, 0, 0, 1],
      selected: levels.length === 0 && !!sel && sel.groups.includes(i),
      locked: isLocked(e),
    })),
    rect: sel && selectionBox(content(), sel),
  });

  /** Shift+clique com a seleção parada: num grupo soma ou tira o grupo, numa parte solta alterna a parte. false = nada alternou (o aperto segue). */
  const shiftToggle = (p0: Point, shift: boolean): boolean => {
    if (!sel || !shift || selectionChanged(sel.lifted)) return false;
    const g = pickableGroupAt(content().elements, p0, tolerance);
    if (g !== null) {
      sel = toggleGroup(sel, g);
      return true;
    }
    const parts = partsAt(sel.lifted.original, p0, tolerance, false);
    if (!parts) return false;
    // Tirou a última parte solta: toggleSelectedParts funde a cor repintada em vez de descartá-la (com grupos ainda selecionados também).
    apply(toggleSelectedParts(content(), sel, parts));
    return true;
  };

  /**
   * Aperto da Subselection (o `startSubselectionDrag` do StageArea, na parte que decide a seleção guardada): um elemento vira a seleção, o vazio
   * solta a guardada, um caminho ou ponto a mantém (ou a solta se tem edição). Os caminhos e pontos não são modelados aqui (uiScenario).
   */
  const subselectionPress = (p: Point) => {
    const target = subselectionTargetAt(content(), p, tolerance, pixel);
    const action = storedOnSubselectionPress(target, !!sel && selectionHoldsEdits(sel.lifted));
    if (action === 'selectElement' && target?.kind === 'element') {
      commit();
      sel = groupsOnly(content().shape, [target.index]);
    } else if (action === 'release') commit();
  };

  /** O retângulo de seleção do mouse de p0 a p1 (sem tamanho: nada). */
  const marquee = (p0: Point, p1: Point) => {
    if (Math.abs(p1[0] - p0[0]) < pixel && Math.abs(p1[1] - p0[1]) < pixel) return;
    const rect: Rect = { left: p0[0], top: p0[1], right: p1[0], bottom: p1[1] };
    const lifted = marqueeSelect(content().shape, rect);
    const groups = groupsTouchedBy(content().elements, marqueeRect(rect));
    if (lifted.floating.edges.length) sel = { lifted, groups };
    else if (groups.length) sel = groupsOnly(content().shape, groups);
  };

  /**
   * Aperto da Selection (a ordem do StageArea): arrasta o que está selecionado, soma com Shift, ou seleciona o que está sob o ponto. `copy`: o
   * Alt (ou o Ctrl) segurado o arraste todo, que copia ao soltar (copiesOnRelease; o `path` com "alt").
   */
  const selectionDrag = (p0: Point, p1: Point, shift: boolean, copy = false) => {
    const delta: Point = [p1[0] - p0[0], p1[1] - p0[1]];
    const drag = () => {
      if (!sel) return;
      if (delta[0] === 0 && delta[1] === 0) return;
      const edit = copy ? duplicateFrameSelection(content(), sel, delta[0], delta[1]) : moveFrameSelection(content(), sel, delta[0], delta[1]);
      if (!edit) return;
      checkpoint(undefined, stepRecord(copy ? 'selection.duplicate' : 'selection.move'));
      apply(edit);
    };
    if (sel && !shift && selectionHit(content(), sel, p0, tolerance)) {
      drag();
      return;
    }
    if (shiftToggle(p0, shift)) return;
    commit();
    const g = pickableGroupAt(content().elements, p0, tolerance);
    if (g !== null) {
      sel = groupsOnly(content().shape, [g]);
      drag();
      return;
    }
    const parts = partsAt(content().shape, p0, tolerance, false);
    if (parts) {
      // Como no original, clicar e arrastar um preenchimento não selecionado já o move.
      sel = { lifted: lift(content().shape, parts), groups: [] };
      drag();
      return;
    }
    marquee(p0, p1);
  };

  /**
   * O botão apertado com a Selection em `mouse` (a ordem do `startSelectionDrag` do StageArea): arrastar o que está selecionado, somar com
   * Shift, ou o que está sob o ponto — um grupo (seleciona e arrasta), um canto ou o meio de uma borda (remodela; Alt ou Ctrl no meio de uma
   * borda cria o canto no aperto), uma parte do desenho solto (seleciona e arrasta) ou o vazio (retângulo de seleção).
   */
  const mouseDown = () => {
    const p = mouse;
    gesture = null;
    if (sel && !shiftHeld && selectionHit(content(), sel, p, tolerance)) {
      gesture = { mode: 'move', start: p, origin: { content: content(), sel }, recorded: false, before: null };
      return;
    }
    if (shiftToggle(p, shiftHeld)) return;
    commit();
    const g = pickableGroupAt(content().elements, p, tolerance);
    if (g !== null) {
      sel = groupsOnly(content().shape, [g]);
      gesture = { mode: 'move', start: p, origin: { content: content(), sel }, recorded: false, before: null };
      return;
    }
    let shape = content().shape;
    const hit = reshapeTargetAt(shape, p, tolerance);
    if (hit) {
      const edge = hit.kind === 'edge' ? hit : null;
      let target: ReshapeTarget = hit;
      const insertsCorner = !!edge && insertsCornerOnPress({ alt: altHeld, ctrl: ctrlHeld });
      let click: Shape | null = null;
      if (insertsCorner) {
        checkpoint(snapshot(), stepRecord('selection.reshape'));
        const before = shape;
        const inserted = insertCorner(shape, edge!.edge, edge!.t);
        shape = inserted.shape;
        target = { kind: 'vertex', vertex: inserted.vertex };
        // O clique parado no meio de uma reta não muda o desenho e não seleciona nada.
        click = cornerClick(before, edge!.edge, shape);
        setContent({ shape, elements: content().elements });
      }
      gesture = { mode: 'press', start: p, base: shape, target, recorded: insertsCorner, click };
      return;
    }
    const parts = partsAt(shape, p, tolerance, false);
    if (parts) {
      // Como no original, clicar e arrastar um preenchimento não selecionado já o move.
      sel = { lifted: lift(shape, parts), groups: [] };
      gesture = { mode: 'move', start: p, origin: { content: content(), sel }, recorded: false, before: null };
      return;
    }
    gesture = { mode: 'marquee', start: p };
  };

  /**
   * O botão solto: com Alt ou Ctrl apertado nesse instante o arraste copia (duplicateFrameSelection), senão move; um passo de Desfazer só se
   * saiu do lugar (no twip). O aperto sobre um canto ou borda vira remodelagem se o mouse andou 2 px, e seleção se não.
   */
  const mouseUp = () => {
    const g = gesture;
    gesture = null;
    if (!g) return;
    const p = mouse;
    const delta: Point = [p[0] - g.start[0], p[1] - g.start[1]];
    if (g.mode === 'move') {
      const [dx, dy] = quantize(delta);
      const end = moveRelease(g.recorded, [dx, dy]);
      if (end === 'none') return;
      if (end === 'discard') {
        // Voltou ao ponto do aperto depois de gravar ao vivo: o passo sai e nada mudou.
        undoStack = unrecord(undoStack, g.before!);
        return;
      }
      const copies = copiesOnRelease({ alt: altHeld, ctrl: ctrlHeld });
      const edit = copies ? duplicateFrameSelection(g.origin.content, g.origin.sel, dx, dy) : moveFrameSelection(g.origin.content, g.origin.sel, dx, dy);
      if (!edit) return;
      const action = copies ? 'selection.duplicate' : 'selection.move';
      if (end === 'record') checkpoint(snapshot(), stepRecord(action));
      else undoStack = renameLastStep(undoStack, STEP_ACTIONS[action]);
      apply(edit);
    } else if (g.mode === 'press') {
      if (Math.hypot(delta[0], delta[1]) >= 2 * pixel) {
        if (!g.recorded) checkpoint(snapshot(), stepRecord('selection.reshape'));
        // Só ao soltar o desenho se refaz: cortes nos cruzamentos e cores das regiões como no original.
        setContent({ shape: finishReshape(g.base, g.target, delta), elements: content().elements });
        return;
      }
      // Alt ou Ctrl+clique parado no meio de uma borda: o desenho que o clique deixa, sem seleção (cornerClick).
      if (g.click) {
        setContent({ shape: g.click, elements: content().elements });
        return;
      }
      const parts = partsAt(g.base, g.start, tolerance, false);
      if (parts) sel = { lifted: lift(g.base, parts), groups: [] };
    } else marquee(g.start, p);
  };

  /**
   * O mouse ou o Alt/Ctrl mudou com o botão apertado e o gesto de mover aberto: o `continueMove` do StageArea. O primeiro movimento ao
   * vivo grava o passo (Move) com o estado do aperto, o replay não muda o desenho antes de soltar; a prévia da cópia não grava nada.
   */
  const moveLive = () => {
    const g = gesture;
    if (!g || g.mode !== 'move') return;
    const offset = quantize([mouse[0] - g.start[0], mouse[1] - g.start[1]]);
    if (recordsOnDrag(g.recorded, offset, copiesOnRelease({ alt: altHeld, ctrl: ctrlHeld }))) {
      g.before = undoStack;
      checkpoint(snapshot(), stepRecord('selection.move'));
      g.recorded = true;
    }
  };

  /** O laço livre pelos pontos do roteiro (startLasso e lassoInput, como o StageArea): fecha ao soltar e seleciona o que o laço pegou. */
  const lassoPath = (points: readonly Point[]) => {
    let g: LassoGesture = startLasso(points[0]!, false);
    for (const p of points.slice(1)) {
      const step = lassoInput(g, { kind: 'move', p, alt: altHeld });
      if ('gesture' in step) g = step.gesture;
    }
    const closed = lassoInput(g, { kind: 'up', p: points.at(-1)!, alt: false });
    commit();
    if (!('closed' in closed)) return;
    const lifted = lassoSelect(content().shape, closed.closed, pixel);
    sel = lifted ? { lifted, groups: [] } : null;
  };

  /**
   * Duplo clique da Selection (o `onDoubleClick` do canvas e do cinza): os dois apertos de antes, depois solta a seleção e
   * decide: um grupo sob o ponto entra; partes do desenho solto do nível selecionam região e traços; no vazio ou no
   * esmaecido, dentro de uma edição, sai um nível.
   */
  const doubleClick = (p: Point, shift = false) => {
    // Shift+duplo clique num traço ou região do desenho solto: soma à seleção o que o duplo clique pegaria.
    if (shift && sel && !selectionChanged(sel.lifted) && pickableGroupAt(content().elements, p, tolerance) === null) {
      const parts = partsAt(sel.lifted.original, p, tolerance, true);
      if (parts) {
        sel = { lifted: reliftParts(sel.lifted, unionParts(sel.lifted.parts, parts)), groups: sel.groups };
        return;
      }
    }
    selectionDrag(p, p, false);
    selectionDrag(p, p, false);
    commit();
    const g = pickableGroupAt(content().elements, p, tolerance);
    // O duplo clique numa instância só a seleciona (a edição do símbolo é), como o StageArea.
    if (g !== null && isInstance(content().elements[g]!)) {
      sel = groupsOnly(content().shape, [g]);
      return;
    }
    if (g !== null) {
      const entered = enterGroup(root, levels, g, null)!;
      [root, levels, sel] = [entered.root, entered.levels, entered.selection];
      return;
    }
    const parts = partsAt(content().shape, p, tolerance, true);
    if (parts) {
      sel = { lifted: lift(content().shape, parts), groups: [] };
      return;
    }
    if (levels.length) exitTo(levels.length - 1);
  };

  /** Ctrl+Z e Ctrl+Shift+Z: o passo só é restaurado se a edição atual o alcança (planHistoryStep); um de dentro já fechado volta como se tivesse saído. */
  const stepHistory = (direction: 'undo' | 'redo') => {
    // Qualquer Ctrl+Z ou Ctrl+Y zera o modo da Free Transform, também de um passo que não é dela.
    ftMode = nextFreeTransformMode(ftMode, { kind: 'history' });
    // O caminho da Pen aberto não volta com o Desfazer neste replay: nenhum roteiro desfaz no meio de um caminho.
    endPen();
    const target = direction === 'undo' ? undoStack.past.at(-1) : undoStack.future[0];
    const plan = planHistoryStep(direction, target?.state.levels, levels, levels.length ? root : undefined);
    if (plan.kind === 'restore') {
      const back = (direction === 'undo' ? undo : redo)(undoStack, { root, sel, levels });
      if (!back) return;
      undoStack = back.history;
      const settled = settleLevels(back.present.root, back.present.levels, back.present.sel, levels.length);
      [root, sel] = [settled.root, settled.selection];
      // O Refazer devolve a seleção múltipla com a caixa alinhada e o ponto no centro.
      if (direction === 'redo') sel = redoneSelection(sel);
      // A caixa de um Distort (o quadrilátero) volta alinhada depois de Ctrl+Z e Ctrl+Y (ftm-d-twice).
      sel = alignDistortedFrameSelection(sel);
      return;
    }
    // Sem passo alcançável, o Ctrl+Z no começo da edição do grupo do Ctrl+G o desfaz (o original volta para a cena).
    if (plan.kind === 'exitNewGroup') exitTo(levels.length - 1);
  };

  /**
   * O que a ferramenta desenha com a barra de agora. Preenchimento null com "No color"; traço null com "No color", menos nas
   * ferramentas que só pintam com traço (Line, Pencil, Pen e Ink Bottle). Cap, Join e Miter só entram no traço quando diferem
   * do padrão: os roteiros das versões anteriores continuam idênticos.
   */
  const style = (forTool: ToolId = tool): { fill: Fill | null; stroke: Stroke | null } => {
    const { thickness, cap, join, miterLimit } = toolbar.stroke;
    const base: Stroke = {
      color: toolbar.strokeColor,
      thickness,
      ...(cap !== DEFAULT_STROKE_SETTINGS.cap ? { cap } : {}),
      ...(join !== DEFAULT_STROKE_SETTINGS.join ? { join } : {}),
      ...(miterLimit !== DEFAULT_STROKE_SETTINGS.miterLimit ? { miterLimit } : {}),
    };
    // Os gradientes e o bitmap da barra (toolbarStyle).
    const stroke = toolbar.strokeGradient ? withStrokePaint(base, gradientFill(toolbar.strokeGradient)) : base;
    const fill = toolbar.fillBitmap ? barBitmapFill(toolbar.fillBitmap) : toolbar.fillGradient ? gradientFill(toolbar.fillGradient) : { color: toolbar.fillColor };
    return { fill: toolbar.noFill ? null : fill, stroke: toolbar.noStroke && !STROKE_ONLY_TOOLS.has(forTool) ? null : stroke };
  };

  /** O desenho de um arraste com as ferramentas de forma: o que o `onDraw` do App recebe. */
  const drawnBy = (points: Point[], shift: boolean) => {
    const [p0, p1] = [points[0]!, points.at(-1)!];
    const drawStyle = style();
    if (tool === 'pencil') return pencilShape(points, 'straighten', drawStyle.stroke!, pixel);
    return shapeFromDrag(tool, p0, p1, shift, drawStyle);
  };

  /**
   * `onDraw` do App: um passo de Desfazer gravado antes de soltar a seleção. Com o Object Drawing ligado e a ferramenta com o botão, a forma
   * vira um Drawing Object novo por cima de tudo, que fica selecionado; senão funde no desenho solto do nível, sem selecionar.
   */
  const draw = (drawn: NonNullable<ReturnType<typeof drawnBy>>) => {
    checkpoint();
    commit();
    if (objectDrawing && OBJECT_DRAWING_TOOLS.has(tool)) {
      const edit = addDrawingObject(content(), drawn);
      if (edit) apply(edit);
    } else setContent({ shape: mergeShapes(content().shape, drawn), elements: content().elements });
  };

  /**
   * `onBrush` do App: uma pincelada (path ou click com o Brush). O passo de Desfazer só existe se algo mudou, e a seleção que fica é a que o
   * modo manda (brushStroke). Sem preenchimento na barra não pinta (o Brush recusa "No color").
   */
  const brushAt = (points: Point[]) => {
    brushPasses.push({ ...brushOptions });
    const fill = style().fill;
    if (!fill) return;
    const edit = brushStroke(content(), sel, points, brushOptions, fill, pixel, objectDrawing, lockedMatrix(lockFillState, fill));
    if (!edit) return;
    lockFillState = lockFillAfterPaint(lockFillState, edit.fill);
    checkpoint();
    apply(edit);
  };

  /** Um clique na janela do original num menu do Brush ou no número do Smoothing. true = o clique foi desses controles. */
  const brushClick = (point: Point, layout: BrushUiLayout): boolean => {
    if (brushMenu) {
      // Com a lista aberta o clique é da lista: num item escolhe, fora dos itens só a fecha.
      const id = brushMenu;
      brushMenu = null;
      const k = layout.menus[id].items.findIndex((p) => samePoint(point, p));
      if (k < 0) return true;
      if (id === 'mode') brushOptions = { ...brushOptions, mode: BRUSH_MODES[k]!.mode };
      else if (id === 'size') brushOptions = { ...brushOptions, size: BRUSH_SIZES[k]! };
      else brushOptions = { ...brushOptions, shape: BRUSH_SHAPES[k]! };
      return true;
    }
    const menu = (['mode', 'size', 'shape'] as const).find((id) => samePoint(point, layout.menus[id].button));
    if (menu) {
      brushMenu = menu;
      return true;
    }
    if (samePoint(point, layout.smoothing)) {
      smoothingText = '';
      return true;
    }
    return false;
  };
  /** Enter no campo Smoothing: o texto vira o valor (parseSmoothing); texto que não vale deixa o que estava. */
  const applySmoothing = () => {
    const value = parseSmoothing(smoothingText ?? '');
    smoothingText = null;
    if (value !== null) brushOptions = { ...brushOptions, smoothing: value };
  };

  /**
   * Um segmento pronto da Pen (`onPenSegment` do App): um passo de Desfazer por segmento. Quem
   * decide onde ele entra é penSegmentPlace (o objeto do caminho nasce no primeiro segmento com o modo ligado). Nunca seleciona.
   */
  const penSegment = (segment: NonNullable<ReturnType<typeof penSegmentShape>>) => {
    checkpoint();
    commit();
    const place = penSegmentPlace(penObject, objectDrawing);
    if (place.kind === 'object') setContent(drawIntoObject(content(), place.index, penSegmentOver(segment, (content().elements[place.index] as GroupElement).shape)));
    else if (place.kind === 'newObject') {
      const edit = addDrawingObject(content(), penSegmentOver(segment, emptyShape()));
      if (edit) {
        setContent(edit.content);
        penObject = edit.content.elements.length - 1;
      }
    } else setContent({ shape: mergeShapes(content().shape, penSegmentOver(segment, content().shape)), elements: content().elements });
  };
  const penStep = (input: PenInput) => {
    const step = penInput(penPath, input, { pixel, newId: penIds + 1 });
    if (step.path && step.path.id === penIds + 1) penIds++;
    const segment = step.commit && penSegmentShape(step.commit.segment, style('pen').stroke!);
    if (segment) penSegment(segment);
    penPath = step.path;
    if (!penPath) penObject = undefined;
  };

  /** Paint Bucket e Ink Bottle (o `paintAt` do StageArea): soltam a seleção; um Drawing Object é pintado sem entrar. */
  const paintAt = (p: Point) => {
    const before = snapshot();
    commit();
    let result: PaintResult;
    if (tool === 'paintBucket') {
      // O balde passa pelo Lock Fill (bucketClick, como o StageArea).
      const fill = style().fill;
      if (!fill) return;
      const clicked = bucketClick(content(), p, fill, tolerance, { gap: 'none', pixel }, lockFillState);
      result = clicked.result;
      lockFillState = clicked.lock;
    } else result = paintContent(content(), p, tolerance, (shape) => inkBottle(shape, p, style('inkBottle').stroke!, tolerance));
    if (result.kind !== 'painted' || !result.changed) return;
    // O balde com gradiente grava "Fill Gradient" (bucketStepAction).
    checkpoint(before, stepRecord(tool === 'paintBucket' ? bucketStepAction(style().fill!) : 'inkBottle'));
    setContent(result.content);
  };

  /** Um item do submenu Combine Objects (o `runCommand` do App): sem passo de Desfazer quando nada muda. */
  const combine = (cmd: CombineCommand) => {
    const edit = combineObjects(content(), sel, cmd);
    if (!edit) return;
    checkpoint();
    apply(edit);
  };

  /** Smooth e Straighten (os botões das Options): um passo por clique, também quando nada muda; sem forma na seleção, nada. */
  const adjust = (mode: AdjustMode) => {
    if (!sel) return;
    const edit = adjustFrameSelection(content(), sel, mode, 1);
    if (!edit) return;
    checkpoint(snapshot(), stepRecord(adjustStepAction(mode)));
    apply(edit);
  };

  /** Modify > Arrange (menu e Ctrl+setas): sem passo de Desfazer quando nada muda ou está desabilitado. */
  const arrange = (cmd: ArrangeCommand) => {
    const edit = arrangeSelection(content(), sel, cmd);
    if (!edit) return;
    checkpoint(undefined, stepRecord(arrangeStepAction(cmd)));
    apply(edit);
  };
  /** Modify > Arrange > Lock: trava os elementos selecionados (um passo); com forma solta na seleção ou sem elemento não faz nada. */
  const lock = () => {
    const edit = lockFrameSelection(content(), sel);
    if (!edit) return;
    checkpoint(undefined, stepRecord('arrange.lock'));
    apply(edit);
  };
  /** Modify > Arrange > Unlock All: com a parte solta da seleção fundida (a soltura só vale se algo destrava), seleciona os destravados. */
  const unlockAll = () => {
    const base: FrameContent = sel && hasShapeParts(sel) ? { shape: commitSelection(sel.lifted), elements: content().elements } : content();
    const edit = unlockFrame(base);
    if (!edit) return;
    checkpoint(undefined, stepRecord('arrange.unlockAll'));
    apply(edit);
  };
  /** Um comando do Align (painel, menu e atalho): o alignStageSelection do App numa camada só; sem alvo ou um alvo sem To stage não grava passo. */
  const alignCommand = (cmd: AlignCommand) => {
    if (!sel) return;
    const edit = alignFrameSelection(content(), sel, cmd, alignToStage ? alignStageRect(createDocument(), false) : null);
    if (!edit) return;
    checkpoint(undefined, stepRecord(alignStepAction(cmd)));
    apply(edit);
  };
  /** Modify > Transform (Flip, Rotate 90°): o transformSelected do App. */
  const transformCommand = (cmd: TransformCommand) => {
    const edit = transformCommandOnFrame(content(), sel, cmd);
    if (!edit) return;
    checkpoint(undefined, stepRecord(transformCommandStepAction(cmd)));
    apply(edit);
  };
  /** Modify > Transform > Remove Transform (menu e Ctrl+Shift+Z): o removeTransformSelected do App; o passo vale também com o conteúdo igual (passo vazio do original). */
  const removeTransform = () => {
    const edit = removeTransformOnFrame(content(), sel);
    if (!edit) return;
    checkpoint(undefined, stepRecord('transform.removeTransform'));
    apply(edit);
  };
  /** Uma afim em volta do centro da caixa da seleção (a API do original: scaleSelection, rotateSelection, skewSelection). */
  const aboutCenter = (make: (c: Point) => Matrix) => {
    if (!sel) return;
    const box = selectionBox(content(), sel);
    if (!box) return;
    checkpoint();
    apply(transformFrameSelectionBy(content(), sel, make([(box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2])));
  };
  /** Enter no campo W ou H do Properties: um passo de Desfazer só se mudou. */
  const applyField = () => {
    const axis = field;
    const value = parsePropertyValue(fieldText);
    field = null;
    if (!axis || value === null || !sel) return;
    const edit = resizeSelectionTo(content(), sel, axis, value, sizeLocked);
    if (!edit) return;
    checkpoint();
    apply(edit);
  };
  /** O item de menu de rótulo `label`: o mesmo caminho do runCommand do App. */
  const menuItem = (label: string) => {
    const cmd = ARRANGE_COMMANDS.find((c) => ARRANGE_LABELS[c] === label);
    if (label in ALIGN_MENU_COMMANDS) alignCommand(ALIGN_MENU_COMMANDS[label]!);
    else if (label === TO_STAGE_LABEL) alignToStage = !alignToStage;
    else if (cmd) arrange(cmd);
    else if (label === LOCK_LABELS.lock) lock();
    else if (label === LOCK_LABELS.unlockAll) unlockAll();
    else if (TRANSFORM_COMMANDS.has(label)) transformCommand(label as TransformCommand);
    else if (label === REMOVE_TRANSFORM_LABEL) removeTransform();
    else if (label === DELETE_ENVELOPE_LABEL) {
      // Como o deleteEnvelopeSelected do App: desabilitado (outra ferramenta, nenhum objeto com o guardado) não faz nada nem grava passo.
      const edit = deleteEnvelopeOnFrame(content(), sel, tool);
      if (!edit) return;
      checkpoint(undefined, stepRecord('modify.deleteEnvelope'));
      apply(edit);
    } else if (label === EDIT_MENU_LABELS.editAll) {
      // Edit All vai direto para a cena; na cena não faz nada (e não grava passo:).
      if (levels.length) {
        undoStack = endMerge(undoStack);
        exitTo(0);
      }
    } else if (label === EDIT_MENU_LABELS.editSelected || label === EDIT_MENU_LABELS.editInPlace) {
      const target = editMenuTarget(content(), sel, label === EDIT_MENU_LABELS.editSelected ? 'editSelected' : 'editInPlace');
      if (!target) return;
      undoStack = endMerge(undoStack);
      const entered = enterGroup(root, levels, target.index, sel, target.reselect)!;
      [root, levels, sel] = [entered.root, entered.levels, entered.selection];
    } else if (label === 'Undo') stepHistory('undo');
    else if (label === 'Redo') stepHistory('redo');
  };

  /**
   * Aperto da Free Transform (a ordem do StageArea): um elemento sozinho tem a caixa e o gesto dele; só a parte solta, o
   * gesto; fora de todas as zonas (ou com vários elementos) segue como a Selection. Um passo de Desfazer só se
   * o mouse andou.
   */
  const freeTransformPress = (p0: Point, p1: Point, shift: boolean, alt = false, ctrl = false, route: readonly Point[] = [p0, p1]) => {
    const mods: TransformModifiers = { shift, alt, ctrl };
    const moved = p1[0] !== p0[0] || p1[1] !== p0[1];
    if (sel) {
      let gesture = beginElementGesture(content(), sel, p0, pixel, ftMode, mods) ?? beginMultiGesture(content(), sel, p0, pixel, ftMode, mods);
      if (gesture) {
        if (moved) {
          // O Distort depende do caminho do mouse: cada ponto passa pelo gesto (o movimento que dobra a forma é ignorado).
          if (gesture.zone.kind === 'distort') for (const q of route) gesture = stepElementGesture(gesture, q, mods);
          // O nome do passo pela zona apertada, como o StageArea (mover o ponto é Set Transformation Point).
          checkpoint(undefined, stepRecord(freeTransformStepAction(gesture.zone.kind)));
          apply(elementGestureAt(gesture, p1, mods, opts.rotationSnapPx ?? 0));
        }
        return;
      }
      if (sel.groups.length === 0) {
        let loose = beginGesture(sel.lifted, p0, pixel, ftMode, mods);
        if (loose) {
          if (moved) {
            if (loose.zone.kind === 'distort') for (const q of route) loose = stepGesture(loose, q, mods);
            checkpoint(undefined, stepRecord(freeTransformStepAction(loose.zone.kind)));
            sel = { ...sel, lifted: gestureAt(loose, p1, mods, opts.rotationSnapPx ?? 0) };
          }
          return;
        }
      }
    }
    selectionDrag(p0, p1, shift);
  };

  /** A vista que a Free Transform mostra agora (null com outra ferramenta, sem seleção ou sem caixa). */
  const currentTransformView = (): TransformView | null => {
    if (tool !== 'freeTransform' || !sel) return null;
    return frameTransformView(content(), sel) ?? (sel.groups.length === 0 && hasShapeParts(sel) ? transformView(sel.lifted) : null);
  };

  /** Duplo clique com a Free Transform: no ponto de transformação volta ao centro; no resto, como a Selection. */
  const freeTransformDoubleClick = (p: Point) => {
    if (sel) {
      const view = frameTransformView(content(), sel);
      if (view && zoneAt(view, p, pixel, ftMode)?.kind === 'pivot') {
        const next = resetElementPivot(content(), sel);
        if (next) {
          checkpoint(undefined, stepRecord('freeTransform.pivotReset'));
          apply(next);
        }
        return;
      }
      if (sel.groups.length === 0 && hasShapeParts(sel) && zoneAt(transformView(sel.lifted), p, pixel, ftMode)?.kind === 'pivot') {
        if (sel.lifted.transform) {
          checkpoint(undefined, stepRecord('freeTransform.pivotReset'));
          sel = { ...sel, lifted: resetPivot(sel.lifted) };
        }
        return;
      }
    }
    doubleClick(p);
  };

  const snaps: GroupReplay['snaps'] = {};

  // Depois de uma captura da tela com o menu aberto (`screen`), os dois Esc seguintes fecham o submenu e o menu: não chegam ao palco
  // (o Esc do palco solta a seleção; o Lock em I vem depois de um menu fechado e a seleção continua).
  let menuEsc = 0;
  // O arraste da Free Transform com o botão preso (`path` com `hold`, depois `move` e `up`) só se resolve ao soltar, no último ponto: o
  // Envelope refaz a forma no up, e as capturas do meio mostram a forma parada.
  let heldTransform: { raw: Point[]; shift: boolean; alt: boolean; ctrl: boolean } | null = null;
  // `text` (o original digita uma cadeia) vale como uma tecla por caractere, como os campos do Color já recebem.
  const typed = s.actions.flatMap((act) => (typeof act.text === 'string' ? [...act.text].map((ch) => ({ key: ch })) : [act]));
  /** A seleção que sobrou depois da ação anterior: sumiu, ou o Distort ficou desabilitado nela. */
  const settleFreeTransformMode = () => {
    ftMode = nextFreeTransformMode(ftMode, { kind: 'selection', any: !!sel, distortEnabled: !!sel && canDistortFrame(content(), sel) });
  };
  for (const a of typed) {
    settleFreeTransformMode();
    // O ColorMixer acompanha a pintura mostrada a cada mudança (volta o ponteiro ao 0 ao entrar num gradiente).
    if (opts.paint?.gradient) shownGradient();
    if (a.capture !== undefined && a.screen === true) menuEsc = 2;
    else if (a.key === '' && menuEsc > 0) {
      menuEsc--;
      continue;
    } else if (a.wait === undefined && a.hoverWindow === undefined && a.clickWindow === undefined) menuEsc = 0;
    // As teclas do campo Miter aberto: Enter e Tab confirmam, Esc descarta, Ctrl+A marca tudo, o resto digita (a primeira tecla
    // substitui o texto marcado). O ponto e o menos chegam como `vk` 190 e 189 (a ação `key` manda o código do caractere).
    if (miterField && (typeof a.key === 'string' || typeof a.vk === 'number')) {
      const f = miterField;
      const typedChar = (c: string) => {
        f.text = f.selected ? c : f.text + c;
        f.selected = false;
        f.typed = true;
      };
      if (a.key === '\r' || a.vk === 9) confirmMiter();
      else if (a.key === '\u001b') {
        miterField = null;
        miterGesture({ kind: 'cancel' });
      } else if (a.ctrl && a.key === 'A') f.selected = true;
      else if (typeof a.key === 'string' && !a.ctrl && a.key.length === 1) typedChar(a.key);
      else if (a.vk === 190) typedChar('.');
      else if (a.vk === 189) typedChar('-');
      continue;
    }
    // As teclas do campo Alpha do Color. Home e Shift+End marcam tudo; só entram algarismos, "-" e "%" (a outra tecla não muda nada e a marca fica);
    // Enter aplica, Esc devolve o valor de antes; o ponto chega como `vk` 190 (recusado) e o menos como 189.
    if (alphaField && (typeof a.key === 'string' || typeof a.vk === 'number')) {
      const f = alphaField;
      const typedChar = (c: string) => {
        if (!acceptsAlphaText(c)) return;
        f.text = f.selected ? c : f.text + c;
        f.selected = false;
      };
      if (a.key === '\r') applyAlphaField();
      else if (a.key === '\u001b') alphaField = null;
      else if (a.vk === 35 && a.shift) f.selected = true;
      else if (a.vk === 189) typedChar('-');
      else if (typeof a.key === 'string' && !a.ctrl && a.key.length === 1) typedChar(a.key);
      continue;
    }
    // As teclas do hex da faixa do seletor: Enter aplica a cor com o alfa da faixa e fecha o seletor.
    if (picker?.hex != null && typeof a.key === 'string') {
      if (a.key === '\r') {
        const rgb = parseHex(picker.hex);
        const { target, alpha } = picker;
        picker = null;
        if (rgb) paintColor(target, withAlpha(toHex(rgb), alpha));
      } else if (a.key === '\u001b') picker.hex = null;
      else if (!a.ctrl && /^[0-9A-Fa-f]$/.test(a.key)) picker.hex += a.key;
      continue;
    }
    // As teclas do campo de texto aberto (Stroke ou hex do Color) vão para ele: Enter aplica, Esc cancela, Ctrl+A é só
    // "selecionar tudo" do campo e não faz nada aqui.
    if (paintField && typeof a.key === 'string') {
      if (a.key === '\r') applyPaintField();
      else if (a.key === '\u001b') paintField = null;
      else if (!a.ctrl && (paintField.kind === 'hex' ? /^[0-9A-Fa-f]$/ : /^[0-9.]$/).test(a.key)) paintField.text += a.key;
      continue;
    }
    if (paintField && a.vk === 9) {
      applyPaintField();
      continue;
    }
    // As teclas do campo Smoothing aberto no Properties do Brush vão para ele (Enter aplica, Esc cancela).
    if (smoothingText !== null && typeof a.key === 'string') {
      if (a.key === '\r') applySmoothing();
      else if (a.key === '\u001b') smoothingText = null;
      else if (/^[0-9.]$/.test(a.key)) smoothingText += a.key;
      continue;
    }
    // As teclas do campo W/H aberto no Properties vão para ele (Enter aplica).
    if (field && typeof a.key === 'string') {
      if (a.key === '\r') applyField();
      else if (a.key === '\u001b') field = null;
      else if (/^[0-9.]$/.test(a.key)) fieldText += a.key;
      continue;
    }
    if (typeof a.key === 'string') {
      const key = a.key;
      if (key === '\u001b') {
        if (tool === 'pen') endPen();
        // A Subselection só esconde os caminhos: a seleção guardada continua.
        if (tool !== 'subselection') commit();
      } else if (a.ctrl && a.alt && /^[0-9]$/.test(key) && alignShortcut({ code: `Digit${key}`, ctrl: true, alt: true, shift: !!a.shift })) {
        // Ctrl+Alt+1 a 9 (Ctrl+Alt+Shift+7 e 9 igualam o tamanho); o 8 só liga e desliga o To stage.
        const shortcut = alignShortcut({ code: `Digit${key}`, ctrl: true, alt: true, shift: !!a.shift })!;
        if (shortcut === 'toStage') alignToStage = !alignToStage;
        else alignCommand(shortcut);
      } else if (a.ctrl && a.alt && key === 'L') {
        // Ctrl+Alt+L trava e Ctrl+Alt+Shift+L destrava tudo.
        if (a.shift) unlockAll();
        else lock();
      } else if (a.ctrl && !a.shift && key === 'Z') stepHistory('undo');
      else if (a.ctrl && !a.shift && key === 'Y') stepHistory('redo');
      else if (a.ctrl && a.shift && key === 'Z') removeTransform();
      else if (a.ctrl && key === 'A') {
        // Edit > Select All: solta a seleção e seleciona o desenho solto e todos os elementos do nível.
        undoStack = endMerge(undoStack);
        commit();
        sel = selectAllContent(content());
      } else if (a.ctrl && key === 'G' && !a.shift && !sel) {
        // Ctrl+G sem seleção cria um grupo vazio e entra nele; não é passo de Desfazer (o documento visível não mudou).
        const created = enterNewGroup(root, levels);
        [root, levels] = [created.root, created.levels];
      } else if (a.ctrl && key === 'G') {
        const edit = a.shift ? breakApartSelection(content(), sel) : groupSelection(content(), sel);
        if (edit) {
          checkpoint();
          apply(edit);
        }
      } else if (a.ctrl && a.shift && (key === '9' || key === '7')) transformCommand(key === '9' ? 'Rotate 90° CW' : 'Rotate 90° CCW');
      else if (a.ctrl && key === 'B') {
        const edit = breakApartSelection(content(), sel);
        if (edit) {
          checkpoint(snapshot(), stepRecord('modify.breakApart'));
          apply(edit);
        }
      } else if (!a.ctrl && key === 'J') {
        // O J alterna o modo e termina o caminho da Pen aberto (objectDrawingKey); o replay não tem repetição de teclado.
        const next = objectDrawingKey(objectDrawing, false);
        objectDrawing = next.objectDrawing;
        if (next.endsPenPath) endPen();
      } else if (KEY_TOOLS[key]) switchTool(KEY_TOOLS[key]!);
    } else if (typeof a.vk === 'number') {
      const arrow = ARROWS[a.vk];
      if (a.ctrl && (a.vk === 38 || a.vk === 40)) {
        // Ctrl+Up/Down: Modify > Arrange (com Shift vai ao topo / ao fundo), antes do tratamento das setas.
        arrange(a.vk === 38 ? (a.shift ? 'front' : 'forward') : a.shift ? 'back' : 'backward');
      } else if (sel && arrow && !a.alt && !altHeld) {
        // Alt+seta não faz nada (o App ignora as setas com Alt).
        const px = a.shift ? 10 : 1;
        checkpoint(undefined, stepRecord('selection.nudge'));
        apply(moveFrameSelection(content(), sel, arrow[0] * px, arrow[1] * px));
      } else if (sel && a.vk === 46) {
        // Delete: apaga a seleção (um passo de Desfazer).
        checkpoint(undefined, stepRecord('selection.delete'));
        setContent(deleteFrameSelection(content(), sel));
        sel = null;
      }
    } else if (typeof a.keyDown === 'string' || typeof a.keyUp === 'string') {
      const down = typeof a.keyDown === 'string';
      const held = a.keyDown ?? a.keyUp;
      if (held === 'shift') shiftHeld = down;
      else if (held === 'alt') altHeld = down;
      else if (held === 'ctrl') ctrlHeld = down;
      if (held === 'alt' || held === 'ctrl') moveLive();
    } else if (typeof a.dialogInfo === 'string') {
      // A janela do sistema aberta: "-dlg" grava a cor inicial, "-pick" lê a cor que o roteiro escolheu nela.
      if (systemDialog && a.dialogInfo.endsWith('-dlg')) systemDialogs[a.dialogInfo] = systemDialog.initial;
      else if (systemDialog && a.dialogInfo.endsWith('-pick')) systemDialog.picked = opts.paint?.systemPick?.(a.dialogInfo) ?? null;
    } else if (typeof a.dialogButton === 'number') {
      // OK aplica a cor opaca pelo caminho de uma amostra do seletor; Cancel não muda nada.
      const dialog = systemDialog;
      systemDialog = null;
      if (dialog && a.dialogButton === 1) paintColor(dialog.target, systemPickerResult(dialog.picked ?? dialog.initial));
    } else if (typeof a.snap === 'string') {
      snaps[a.snap] = { content: releasedRoot(), selection: sel, toolbar, target: selectionTarget(), lockFill: lockFillState, tool, gradientTarget: gradientNow() };
    } else if (Array.isArray(a.strokeGesture)) {
      // O arraste do slider de espessura: cada valor é aplicado ao vivo e o gesto todo é um passo de Desfazer só.
      gestureRecorded = false;
      for (const v of a.strokeGesture as number[]) paint({ kind: 'thickness', thickness: clampThickness(v) }, true);
    } else if (typeof a.probe === 'string') {
      probeToolbars[a.probe] = toolbar;
      probeTools[a.probe] = tool;
      probeLockFills[a.probe] = lockFillState;
      probeAlignToStage[a.probe] = alignToStage;
      probeHistory[a.probe] = historyRows(undoStack);
      probeGradientTargets[a.probe] = gradientNow();
      probes[a.probe] = probe();
      editProbes[a.probe] = editProbe();
      objectProbes[a.probe] = objectProbe();
      elementProbes[a.probe] = elementProbe();
      stages[a.probe] = { content: releasedRoot(), selection: sel };
      transformViews[a.probe] = currentTransformView();
      ftModes[a.probe] = ftMode;
      panels[a.probe] = propertiesPanel(selectionTarget(), tool);
    } else if (typeof a.capture === 'string') {
      // A captura do menu aberto: o que o Combine Objects deixa habilitado com esta seleção (capture.png → "capture").
      combineMenus[a.capture.replace(/\.png$/, '')] = combineEnabled(content(), sel);
      deleteEnvelopeMenus[a.capture.replace(/\.png$/, '')] = deleteEnvelopeEnabled(content(), sel, tool);
      menus[a.capture.replace(/\.png$/, '')] = { arrange: arrangeEnabled(sel), transform: transformMenuState(content(), sel), lock: lockEnabled(sel), unlockAll: hasLockedElements(content()), removeTransform: removeTransformEnabled(sel), shape: sel !== null && selectionHasShape(content(), sel) };
      editMenus[a.capture.replace(/\.png$/, '')] = editMenuState(content(), sel, levels.length > 0, false);
      captureProbes[a.capture.replace(/\.png$/, '')] = editProbe();
      transformViews[a.capture.replace(/\.png$/, '')] = currentTransformView();
      ftModes[a.capture.replace(/\.png$/, '')] = ftMode;
      capturePanels[a.capture.replace(/\.png$/, '')] = propertiesPanel(selectionTarget(), tool);
    } else if (a.draw) {
      runStep(a.draw as GroupUiStep);
    } else if (typeof a.mode === 'boolean') {
      objectDrawing = a.mode;
    } else if (heldTransform && Array.isArray(a.move) && Array.isArray(a.move[0])) {
      heldTransform.raw.push(...(a.move as Point[]));
    } else if (heldTransform && a.up === true) {
      const { raw, shift, alt, ctrl } = heldTransform;
      heldTransform = null;
      const points = raw.map(at);
      freeTransformPress(points[0]!, points.at(-1)!, shift, alt, ctrl, driverPath(raw).map(at));
    } else if (Array.isArray(a.move) && Array.isArray(a.move[0])) {
      // O mouse anda pelos pontos: só o último conta, o gesto da Selection parte sempre da base.
      for (const point of a.move as Point[]) {
        mouse = at(point);
        moveLive();
      }
      mouseOnStage = true;
    } else if (Array.isArray(a.hoverWindow)) {
      windowMouse = a.hoverWindow as unknown as Point;
      if (spectrumGesture && opts.paint?.spectrum) spectrumMove(windowMouse, opts.paint.spectrum);
      // O arraste do número Alpha do seletor: 1 ponto a cada 2 px para o lado, preso entre 0 e 100.
      if (picker?.drag) picker.drag.percent = draggedAlphaPercent(picker.drag.start, windowMouse[0] - picker.drag.x0);
      // O mouse sai do palco para a janela (o botão do Tools): o aperto e o solto seguintes são do botão, não do palco.
      mouseOnStage = false;
    } else if ((a.mouse === 'down' || a.mouse === 'up') && picker && opts.paint) {
      // Com o seletor aberto o aperto é da janela: no número Alpha começa o arraste, e soltar aplica a cor com o alfa novo e fecha o seletor.
      if (a.mouse === 'down' && picker.color !== null && opts.paint.pickerAlpha?.(picker.opener, windowMouse)) {
        const start = alphaPercent(picker.alpha);
        picker.drag = { start, x0: windowMouse[0], percent: start };
      } else if (a.mouse === 'up' && picker.drag) {
        const { target, color, drag } = picker;
        picker = null;
        paintColor(target, withAlpha(color!, draggedAlpha(drag.percent)));
      }
    } else if (a.mouse === 'down' && !mouseOnStage && opts.paint?.spectrum && spectrumPress(windowMouse, opts.paint.spectrum)) {
      // O aperto no quadrado ou na barra (o campo de texto aberto perde o foco antes); o solto grava.
      if (paintField) applyPaintField();
      if (alphaField) applyAlphaField();
    } else if (a.mouse === 'up' && spectrumGesture) {
      spectrumRelease();
    } else if (a.mouse === 'down' && !mouseOnStage && opts.paint?.gradient && onGradientBar(windowMouse, opts.paint.gradient.bar)) {
      // O aperto na barra do gradiente do Color (o campo de texto aberto perde o foco antes).
      if (paintField) applyPaintField();
      if (alphaField) applyAlphaField();
      barPress(windowMouse, opts.paint.gradient.bar);
    } else if (a.mouse === 'up' && barDrag && opts.paint?.gradient) {
      barRelease(windowMouse, opts.paint.gradient.bar);
    } else if (a.mouse === 'down' || a.mouse === 'up') {
      if (a.mouse === 'down') pressStage();
      // Só a Selection tem gesto de botão aqui; com outra ferramenta o aperto é da tela.
      if (tool === 'selection' && mouseOnStage) {
        if (a.mouse === 'down') mouseDown();
        else mouseUp();
      }
    } else if (Array.isArray(a.move)) {
      // Mover a seleção de uma vez (moveSelectionBy do original): um passo de Desfazer.
      if (sel) {
        checkpoint();
        apply(moveFrameSelection(content(), sel, (a.move as number[])[0]!, (a.move as number[])[1]!));
      }
    } else if (typeof a.combine === 'string') {
      combine(a.combine as CombineCommand);
    } else if (typeof a.arrange === 'string') {
      arrange(a.arrange as ArrangeCommand);
    } else if (Array.isArray(a.scale)) {
      aboutCenter((c) => scaleAbout(c, (a.scale as number[])[0]!, (a.scale as number[])[1]!));
    } else if (typeof a.rotate === 'number') {
      aboutCenter((c) => rotateAbout(c, a.rotate as number));
    } else if (Array.isArray(a.skew)) {
      // skewSelection do original: { a: 1, b: tan(y), c: −tan(x), d: 1 } em volta do centro (grp-tx-skew20: c = −0,364).
      const [x, y] = a.skew as number[];
      aboutCenter((c) => skewAbout(c, x!, y!));
    } else if (a.breakApart === 'break' || a.breakApart === 'ungroup') {
      const edit = breakApartSelection(content(), sel);
      if (edit) {
        // A forma que sai se funde com o desenho solto que já estava no quadro?
        const meets = content().shape.edges.length > 0;
        checkpoint();
        apply(edit);
        // O breakApart() do original perde a seleção quando a forma se funde com desenho solto; sozinha,
        // fica selecionada (grp-tx-break-dobj-rot30). O unGroup() deixa a região selecionada.
        if (a.breakApart === 'break' && meets) commit();
      }
    } else if (Array.isArray(a.path)) {
      pressStage();
      mouseOnStage = true;
      const raw = a.path as Point[];
      const points = (tool === 'eraser' || tool === 'pencil' || tool === 'brush' ? driverPath(raw) : raw).map(at);
      const [p0, p1] = [points[0]!, points.at(-1)!];
      if (tool === 'eraser') {
        // A passada da Eraser age no desenho solto do nível, na seleção levantada e em cada Drawing Object (sem entrar).
        const edit = eraseContent(content(), sel, points, DEFAULT_ERASER_OPTIONS, pixel);
        if (edit) {
          checkpoint();
          apply(edit);
        }
      } else if (tool === 'brush') brushAt(points);
      else if (tool === 'rectangle' || tool === 'oval' || tool === 'line' || tool === 'pencil') {
        const drawn = drawnBy(points, !!a.shift);
        if (drawn) draw(drawn);
      } else if (tool === 'freeTransform' && a.hold === true) heldTransform = { raw: [...raw], shift: shiftHeld || !!a.shift, alt: altHeld || !!a.alt, ctrl: ctrlHeld || !!a.ctrl };
      else if (tool === 'freeTransform') freeTransformPress(p0, p1, shiftHeld || !!a.shift, altHeld || !!a.alt, ctrlHeld || !!a.ctrl, a.direct ? points : driverPath(raw).map(at));
      else if (tool === 'gradientTransform') gradientDrag(p0, p1);
      else if (tool === 'lasso') lassoPath(points);
      else if (tool === 'subselection') {
        // Os caminhos e pontos da Subselection não são modelados aqui.
      } else selectionDrag(p0, p1, shiftHeld || !!a.shift, copiesOnRelease({ alt: altHeld || !!a.alt, ctrl: ctrlHeld || !!a.ctrl }));
    } else if (Array.isArray(a.click)) {
      pressStage();
      mouseOnStage = true;
      const p = at(a.click as unknown as Point);
      if (tool === 'brush') brushAt([p]);
      else if (tool === 'pen') {
        penStep({ kind: 'down', p, shift: shiftHeld || !!a.shift, alt: false, ctrl: false });
        penStep({ kind: 'up', p, shift: shiftHeld || !!a.shift, alt: false });
        if (a.double) penStep({ kind: 'double' });
      } else if (tool === 'paintBucket' || tool === 'inkBottle') paintAt(p);
      else if (tool === 'eyedropper') {
        // Pega o traço, o preenchimento ou o pixel do bitmap sob o ponto, com o alfa; vai para a barra e não grava passo. Com o Shift a ferramenta fica e a cor vai para as duas caixas.
        // Com seleção o clique também pega o Drawing Object e a letra, e repinta a seleção (o pickStyle do App).
        const colors = opts.pixels ?? NO_PIXEL_COLORS;
        const hit = sel ? eyedropperOnElements(releasedRoot(), p, tolerance, colors, opts.fonts ?? NO_FONTS) : eyedropperOnContent(releasedRoot(), p, tolerance, colors);
        if (hit.kind === 'picked') {
          const withShift = shiftHeld || !!a.shift;
          const ctx = { bar: toolbar, hatchOn: true, bitmaps: bitmapSizes };
          const after = withShift ? null : toolbarAfterEyedropper(toolbar, hit.picked, true, bitmapSizes);
          toolbar = after ? after.toolbar : toolbarAfterEyedropperShift(toolbar, hit.picked);
          if (after) lockFillState = lockFillAfterEyedropper(lockFillState, hit.picked);
          for (const { change, only, records } of sel ? pickedChanges(hit.picked, withShift, ctx) : []) {
            const has = only === 'text' ? sel!.groups.some((i) => !!content().elements[i]?.text) : sel!.lifted.parts.strokes.size > 0 || sel!.groups.some((i) => content().elements[i]?.shape.edges.some((e) => e.stroke));
            if (records === 'always' && !has) continue;
            const edit = repaintFrameSelection(content(), sel!, change, only);
            if (!edit && records === 'changed') continue;
            checkpoint(undefined, stepRecord(paintStepAction(change)));
            if (edit) apply(edit);
          }
          if (after) switchTool(after.tool);
        }
      }
      else if (tool === 'gradientTransform') gradientToolClick(p);
      else if (tool === 'subselection') subselectionPress(p);
      else if (a.double && tool === 'selection') doubleClick(p, shiftHeld || !!a.shift);
      else if (a.double && tool === 'freeTransform') freeTransformDoubleClick(p);
      else if (tool === 'freeTransform') freeTransformPress(p, p, shiftHeld || !!a.shift, altHeld || !!a.alt, ctrlHeld || !!a.ctrl);
      else selectionDrag(p, p, shiftHeld || !!a.shift);
    } else if (Array.isArray(a.pathWindow) && opts.paint?.gradient) {
      // Arraste na janela (aperto no primeiro ponto, solto no último): um ponteiro da barra do gradiente.
      const path = a.pathWindow as Point[];
      if (paintField) applyPaintField();
      if (alphaField) applyAlphaField();
      if (barPress(path[0]!, opts.paint.gradient.bar)) barRelease(path.at(-1)!, opts.paint.gradient.bar);
    } else if (Array.isArray(a.clickWindow)) {
      const point = a.clickWindow as unknown;
      const modeButton = (Object.entries(opts.modeButtons ?? {}) as [ActiveTransformMode, Point][]).find(([, at]) => samePoint(point, at))?.[0];
      if (modeButton) {
        // O botão de um modo da Free Transform: só habilitado com a ferramenta ativa e uma seleção (o Distort, com forma solta ou Drawing Object).
        if (tool === 'freeTransform' && sel && (modeButton !== 'distort' || canDistortFrame(content(), sel))) ftMode = nextFreeTransformMode(ftMode, { kind: 'button', mode: modeButton });
        continue;
      }
      if (opts.optionsButton && samePoint(point, opts.optionsButton)) {
        // A mesma tabela do App: o primeiro botão é o Object Drawing nas ferramentas que o têm (as de ponto também), senão o Snap to Objects.
        if (toolOptions(tool)[0]?.id === 'objectDrawing') objectDrawing = !objectDrawing;
        continue;
      }
      if (opts.lockFillButton && samePoint(point, opts.lockFillButton)) {
        // O botão Lock Fill: só onde a ferramenta ativa o tem nas Options (Brush e Paint Bucket); um estado só.
        if (toolOptions(tool).some((o) => o.id === 'lockFill')) lockFillState = toggleLockFill(lockFillState);
        continue;
      }
      const alignButton = (Object.entries(opts.alignButtons ?? {}) as [AlignCommand | 'toStage', Point][]).find(([, at]) => samePoint(point, at));
      if (alignButton) {
        if (alignButton[0] === 'toStage') alignToStage = !alignToStage;
        else alignCommand(alignButton[0]);
        continue;
      }
      const adjustMode = (['smooth', 'straighten'] as const).find((m) => opts.adjustButtons && samePoint(point, opts.adjustButtons[m]));
      if (adjustMode) {
        adjust(adjustMode);
        continue;
      }
      const button = opts.toolButtons?.find((b) => samePoint(point, b.at));
      if (button) {
        switchTool(button.tool);
        continue;
      }
      const item = COMBINE_COMMANDS.find((cmd) => opts.combineMenu?.[cmd] && samePoint(point, opts.combineMenu[cmd]!));
      if (item) {
        combine(item);
        continue;
      }
      const menu = Object.entries(opts.menuItems ?? {}).find(([, at]) => samePoint(point, at));
      if (menu) {
        menuItem(menu[0]);
        continue;
      }
      if (opts.paint && paintClick(point as Point, opts.paint)) continue;
      if (opts.brush && brushClick(point as Point, opts.brush)) continue;
      const fields = opts.properties;
      if (fields?.lock && samePoint(point, fields.lock)) {
        sizeLocked = !sizeLocked;
        continue;
      }
      const axis: SizeAxis | null = fields?.w && samePoint(point, fields.w) ? 'w' : fields?.h && samePoint(point, fields.h) ? 'h' : null;
      if (axis) {
        // Só elementos selecionados (sem parte solta) têm W e H editáveis.
        if (sel && sel.groups.length > 0 && !hasShapeParts(sel)) [field, fieldText] = [axis, ''];
        continue;
      }
      if (!opts.editBar) continue;
      // A barra de edição (coordenadas da janela do original): a seta de voltar e os níveis; outros pontos são da tela, não do modelo.
      const { back, crumbs } = opts.editBar;
      if (samePoint(point, back)) {
        if (levels.length) exitTo(levels.length - 1);
      } else {
        const k = crumbs.findIndex((c) => samePoint(point, c));
        if (k >= 0 && k < levels.length) exitTo(k);
      }
    }
    // `wait` e as teclas do campo X do Properties são da tela, não do modelo.
  }

  settleFreeTransformMode();
  const selection = sel;
  commit();
  return { freeTransformMode: ftMode, freeTransformModes: ftModes, systemDialogs, lockFill: lockFillState, probeLockFills, probeGradientTargets, content: root, selection, levels, probes, editProbes, objectProbes, combineMenus, deleteEnvelopeMenus, elementProbes, stages, transformViews, menus, editMenus, captureProbes, panels, capturePanels, objectDrawing, snaps, toolbar, brushPasses, history: historyRows(undoStack), probeAlignToStage, probeHistory, probeToolbars, probeTools, notices, colorPanel: { stroke: shownColor('stroke'), fill: shownColor('fill') } };
}

/** Um passo, os `steps`. */
export type DrawObjApiStep =
  | ['on']
  | ['off']
  | ['rect' | 'oval', { left: number; top: number; right: number; bottom: number }, string | null, string | null, number?]
  | ['click' | 'shiftclick', [number, number]]
  | ['all']
  | ['deselect']
  | ['group']
  | ['ungroup']
  | ['break']
  | ['union' | 'intersect' | 'punch' | 'crop']
  | ['move', [number, number]]
  | ['probe', string]
  /** setSelectionRect do original: o `selectrect` da montagem. */
  | ['marquee', { left: number; top: number; right: number; bottom: number }]
  | ['arrange', ArrangeCommand]
  | ['scale', number, number]
  | ['rotate', number]
  | ['skew', number, number]
  /** document.resetTransformation() do original: a ação Ctrl+Shift+Z (Remove Transform). */
  | ['reset'];

/** O roteiro de API como roteiro do replay: sem montagem, uma ação por passo (sem deslocamento do mouse, como os cenários de API). */
export function apiScenario(steps: readonly DrawObjApiStep[]): GroupUiScenario {
  const actions = steps.flatMap((step): Record<string, unknown>[] => {
    switch (step[0]) {
      case 'on':
        return [{ mode: true }];
      case 'off':
        return [{ mode: false }];
      case 'rect':
      case 'oval': {
        const { left, top, right, bottom } = step[1];
        return [{ draw: [step[0], [left, top, right, bottom], step[2], step[3], ...(step[4] === undefined ? [] : [step[4]])] }];
      }
      case 'click':
        return [{ click: step[1] }];
      case 'shiftclick':
        return [{ keyDown: 'shift' }, { click: step[1] }, { keyUp: 'shift' }];
      case 'all':
        return [{ key: 'A', ctrl: true }];
      case 'deselect':
        return [{ key: '\u001b' }];
      case 'group':
        return [{ key: 'G', ctrl: true }];
      case 'ungroup':
        return [{ breakApart: 'ungroup' }];
      case 'break':
        return [{ breakApart: 'break' }];
      case 'move':
        return [{ move: step[1] }];
      case 'probe':
        return [{ probe: step[1] }];
      case 'marquee':
        return [{ draw: ['selectrect', [step[1].left, step[1].top, step[1].right, step[1].bottom]] }];
      case 'arrange':
        return [{ arrange: step[1] }];
      case 'scale':
        return [{ scale: [step[1], step[2]] }];
      case 'rotate':
        return [{ rotate: step[1] }];
      case 'skew':
        return [{ skew: [step[1], step[2]] }];
      case 'reset':
        return [{ key: 'Z', ctrl: true, shift: true }];
      default:
        return [{ combine: step[0] }];
    }
  });
  return { steps: [], actions };
}
