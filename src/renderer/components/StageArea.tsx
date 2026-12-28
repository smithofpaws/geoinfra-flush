import { sizeCanvas } from '../canvasSize';
import type { CellSelection } from '../../core/frames';
import { clickAddsToSelection, type Preferences } from '../../core/preferences';
import { bitmapStoredPixel, useBitmapTick } from '../bitmapCache';
import { beginVideoDraw, countStaleVideoDraw, useVideoViewer, videoBudget } from '../videoCache';
import { documentHasVideo } from '../../core/embeddedVideo';
import { VIDEO_AHEAD, videoWantsAhead } from '../../core/videoFrames';
import { editLayoutOf, fontEnvironment, textLayoutOf, useFontTick } from '../fontCache';
import { caretBox } from '../../core/text/caret';
import { IDENTITY, applyMatrix } from '../../core/affine';
import type { TextStageProps } from '../textEditActions';
import type { TextPress } from '../../core/text/textTool';
import { frameContentAt as textFrameContentAt } from '../../core/document';
import { stageDeviceBox, stagePaintSize } from '../../core/stageBorder';
import { formatInfoCursor, infoColorAt, infoColorTexts, infoCursorPoint } from '../../core/infoPanel';
import { freezeInfo, infoPointerWatched, setInfoPointer, thawInfo } from '../infoCursor';
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode, type MutableRefObject, type PointerEvent } from 'react';
import { anchorToolClick, convertDragAt, convertDragStart, penEraseSegment, penJoinTarget, penLayerTarget, penOrigin, penShapeClick, type AnchorToolId, type PenTarget } from '../../core/anchorTools';
import { frameContentAt, keyframeAt, layerShapeAt, timelineFrameCount, type Timeline, pickableLayers, rulerUnitOf, type Doc, type FrameContent, type Guide, type GroupElement, type GridSettings, type GuideSettings, type Layer, type SnapAlignSettings } from '../../core/document';
import { hitsText } from '../../core/text/element';
import { pickGuide, type PlacedGuide } from '../../core/guides';
import { instanceMarks } from '../../core/symbol';
import { eraseOnLayers, paintContent, stageHighlightColor, type PaintResult } from '../../core/drawingObject';
import { DRAWING_TOOLS, shapeFromDrag, type DrawStyle } from '../../core/drawingTools';
import type { OvalOptions } from '../../core/ovalOptions';
import { arrowRadiusDirection, nudgeCornerRadii, radiusArrowSteps, type RectangleOptions } from '../../core/rectangleOptions';
import { grayPress, grayReceivesMouse, moveReleaseOffset, onStage, viewToDocument, type PasteboardInput } from '../../core/pasteboard';
import { copiesOnRelease, copyPreview, duplicateFrameSelection, duplicateStageSelection, insertsCornerOnPress, moveRelease, recordsOnDrag, stageCopyPreview } from '../../core/duplicate';
import type { ScreenStage } from '../../core/screens';
import { fadeColor, fadeContent, type BackdropContent, type EditBackdrop } from '../../core/editInPlace';
import { faucetClick, type EraserOptions, type EraserTip, type EraseTarget } from '../../core/eraser';
import { tipBox, tipPolygon, type BrushOptions, type BrushTip } from '../../core/brush';
import { lockToAxis } from '../../core/freehand';
import { pencilShape, type PencilOptions } from '../../core/pencil';
import { quantize, type Box, type Point } from '../../core/geometry';
import { bucketStepAction, freeTransformStepAction, pressEndsNudge, type StepAction } from '../../core/historyPanel';
import type { ReplayOp } from '../../core/replayOp';
import {
  groupAt,
  pickableGroupAt,
  groupBounds,
  groupsOnly,
  isInstance,
  frameSelectionOf,
  moveFrameSelection,
  placeFrameSelection,
  selectionBox,
  stageSelectionBox,
  type FrameEdit,
  type FrameSelection,
  multiFrameCurrent,
} from '../../core/group';
import { BLOCKED_CURSORS, DRAW_ALERT_TOOLS, drawingNotice, layerBlocksDrawing, frameOutlineColor, outlineDrawColor, type LayerSelection } from '../../core/layers';
import { exceedsDragThreshold, LASSO_PATH_COLOR, lassoInput, lassoPreview, startLasso, type LassoGesture, type LassoStep } from '../../core/lasso';
import {
  lassoMoveStage,
  lassoOnLayers,
  marqueeOnLayers,
  moveStageSelection,
  shiftClickOnLayers,
  stageHitsFloating,
  stageHoldsEdits,
  stageSelectionChanged,
  stageSelectionHit,
  beginStageGesture,
  stageGestureAt,
  distortEnvelopeEnabled,
  stageTransformView,
  stepStageGesture,
  type StageGesture,
} from '../../core/multiLayer';
import {
  beginGesture,
  ctrlDistortZone,
  envelopeAfterDrag,
  gestureAt,
  handleArrow,
  resetPivot,
  SHOWS_ORIGINAL_WHILE_DRAGGING,
  stepGesture,
  transformView,
  zoneAt,
  type TransformGesture,
  type TransformView,
  type TransformZone,
} from '../../core/freeTransform';
import type { Envelope } from '../../core/envelope';
import { beginElementGesture, beginMultiGesture, canDistortFrame, elementGestureAt, frameTransformView, resetElementPivot, stepElementGesture, type ElementGesture } from '../../core/groupTransform';
import {
  clickTolerancePx,
  floatingAtOffset,
  hasOtherParts,
  hitsFloating,
  isMultiFrame,
  isMultiLayer,
  lift,
  mainKeyFrame,
  outlinePartsAt,
  partOn,
  partsAt,
  reliftParts,
  selectionChanged,
  stagePartFrame,
  stageParts,
  unionParts,
  withLayerPart,
  type PlacedSelection,
  type Quad,
} from '../../core/selection';
import { selectedPaintSteps } from '../../core/selectionPaint';
import { eyedropperOnStage, pixelColorSource } from '../../core/eyedropper';
import { inkBottle, type PickedStyle } from '../../core/paint';
import { applyHandleDrag, tiledTargetHandles, gradientHandles, gradientHoverAt, gradientPickAt, gradientTargetNow, isTiledTarget, targetAxes, targetHandleAt, type GradientHandle, type GradientHover, type GradientTarget } from '../../core/gradientTransform';
import { bitmapSizesOf } from '../../core/bitmapFill';
import { hatchBoxesOf } from '../../core/hatch';
import { beginHatchLibrary } from '../hatchStore';
import type { BitmapHandle, BitmapTile } from '../../core/bitmapTransform';
import { bucketClick, type LockFillState } from '../../core/lockFill';
import { isPenDoubleClick, penClosesAt, penInput, penRepeatsAt, penSecondPressIgnored, penSegmentShape, penView, type PenEdit, type PenInput, type PenPath, type PenPressMark, type PlacedPen } from '../../core/pen';
import {
  EMPTY_SUBSELECTION,
  handleHit,
  isEmptySubselection,
  marqueeSubselection,
  pressSubselection,
  setEndArrival,
  showPath,
  storedOnSubselectionPress,
  subselectionDragAt,
  subselectionHit,
  subselectionTargetAt,
  subselectionView,
  type PlacedSubselection,
  type SubDrag,
  type Subselection,
  type SubselectionTarget,
} from '../../core/subselection';
import { frameScroll, outlinesTimeline, scrollbarsAt, scrollFrame, screenScale, unitViewScale, viewMargin, type PreviewMode, type ViewCommand, type ViewFrame, type ViewSpace } from '../../core/view';
import { gridLines, gridSnapOf, pixelGridLines, showsPixelGrid } from '../../core/grid';
import { ZoomCombo } from './ZoomCombo';
import { Rulers } from './Rulers';
import { cornerClick, finishReshape, insertCorner, reshapePreview, reshapeTargetAt, type ReshapeTarget } from '../../core/reshape';
import type { Shape } from '../../core/shape';
import {
  snapDistancesFor,
  NO_SNAP_TARGETS,
  boxCenter,
  instanceMoveSource,
  moveSnapSource,
  reshapeSnapShape,
  selectionSnapTargets,
  stageSelectionSnapTargets,
  snapDrawEnd,
  snapDrawStart,
  snapMove,
  pixelSnapOffset,
  snapPivot,
  snapPointWith,
  snapReshape,
  snapToTargets,
  stageSnapTargets,
  withoutEdgesAt,
  type AlignGuide,
  type DrawSnap,
  type GuideSnap,
  type MoveSnap,
  type PixelSnap,
  type PointSnaps,
  type SnapSettings,
  type SnapTargets,
  type StageSnapOptions,
  type Snapped,
} from '../../core/snap';
import type { FreeTransformMode, GapSize } from '../../core/toolOptions';
import { PLAIN_SELECTION_TOOLS, SHOWS_PATHS_TOOLS, type ToolId } from '../../core/tools';
import { playbackStagePress } from '../../core/playback';
import { onionPlan, type OnionSkin } from '../../core/onion';
import { currentKeys, placeKeySelection, stageShownOptions, stageSteps, type MultiFrameView, type StageKey } from '../../core/multiFrame';
import { paintLayers } from '../maskPaint';
import { drawsText, frameReadsBackdrop, pieceMoves, RUNS_START, sameBackdrop, samePlan, stepRuns, stillPlan, textAbove, type RunState, type StillFrame, type StillPiece, type StillPlan } from '../../core/stillPlan';
import { applyCtxState, captureCtxState, closePair, compositeCanvas, compositePair, copyCanvas, openPair, peekStillCanvas, releaseStillCanvases, stillCanvas, teeContext, type CtxState, type StillRole } from '../stillCanvas';
import { countEditMiss, countFallback, countStagePaint, noteDocPaint, setBelowReady, setStillImages, stageLayersOn, useDevicePixelRatio, useStagePaintTick } from '../stagePaintProbe';
import { belowStill, deviceRegion, editFrameReady, editRegion, singleLayerEdit, stillSplit, type EditFrameSide } from '../../core/stillEdit';
import { useDrawCacheTick } from '../drawCacheProbe';
import { frameCacheKey, frameCacheable, frameViewKey, objectId, type EditKeyInput } from '../../core/frameCache';
import { countFrameCache, frameCacheOn, framePrefetchOn, useFrameCacheTick, useFrameRedrawTick } from '../frameCacheProbe';
import { dropBelow, frameCache, peekBelow, storeBelow, storeFrame, type BelowRecord, type FrameImage } from '../frameCacheStore';
import { PrefetchAbort, clearPrefetchSource, inputPending, patchPrefetchGate, setPrefetchSource, type PrefetchPainter } from '../framePrefetch';
import { beginScreenSampling, beginStageCull, beginStageSampling, beginVideoMedia, beginTextAuthoring, withScreenSampling, drawShown, drawBitmapHighlight, drawVideoHighlight, drawTextHighlight, drawTextEditing, drawRegistrationCross, drawInstanceHighlight, drawAlignGuides, drawBrushPreview, drawElements, drawEraserTrail, drawFills, drawFreehandPreview, drawGhost, drawBitmapHandles, drawGradientHandles, drawElementsOutline, drawGroupHighlight, drawHintMarkers, drawLassoPath, drawMarquee, drawOnionFrame, drawOutline, drawOutlineSelection, drawPenPath, drawPreview, drawReshapePreview, drawSelectedShape, drawShape, drawSnapRing, drawStrokes, drawSubselection, drawTransformBox, drawEnvelope, drawTweenFrame, drawTweenOutline } from '../drawShape';
import { guideLayerOf } from '../../core/guidePath';
import { isTweenFrame, shownFrameAt } from '../../core/shapeTween';
import { interpolatedElementAt } from '../../core/classicTween';
import { BUTTON_POINTER_IDLE, buttonPassages, buttonPressOf, simpleButtonAt, type ButtonPassage, type ButtonPointer, type ButtonTarget } from '../../core/button';
import { stagePressStep, type StagePressInput, type StagePressState } from '../../core/stagePress';
import { NO_SYMBOLS, stageShownDoc, type ButtonPress } from '../../core/looping';
import { HINT_HIT_RADIUS, hintAt, hintDropPoint, hintMarkers, type HintMarker, type HintSite, type HintVisibilityEvent } from '../../core/shapeHints';
import { stageContextMode, stageContextPick, stageMenuTarget, textEditMenuTarget, type StageMenuTarget } from '../../core/stageContextMenu';
import { CURSOR_EYEDROPPER, cursorFromSvg } from '../cursors';
import { useEditTransition } from '../editTransition';
import type { SymbolEditRoute, SymbolTransition } from '../../core/symbolTransition';
import { Icon } from '../icons';
import { uiColor } from '../uiColor';
import { UiThemeContext } from '../themeActions';
import { DocumentTabs, type DocumentTabsProps } from './DocumentTabs';
import { SYMBOL_ICONS } from './LibraryPanel';
import type { SymbolType } from '../../core/document';

/** Opacidade da forma original, desenhada esmaecida no lugar antigo enquanto se move ou gira. */
const GHOST_ALPHA = 0.25;

/**
 * O que o desenho do palco guarda de um quadro para o seguinte. `build` = as imagens paradas do gesto de mover em curso: o plano e o quadro de
 * onde saíram, onde cada pedaço que anda entra (quantas imagens paradas já foram compostas antes dele), o estado do contexto no começo de cada corrida
 * que anda e no fim do documento (os auxílios herdam o estado que o documento deixou). `pairs`: as imagens paradas de cima são pares (multiplicador e preto), por haver texto.
 */
interface StillBuild {
  readonly plan: StillPlan;
  readonly base: StillFrame;
  readonly images: number;
  readonly order: ReadonlyMap<string, number>;
  readonly stateAt: ReadonlyMap<number, CtxState>;
  readonly endState: CtxState;
  readonly endStatic: boolean;
  readonly pairs: boolean;
}
interface PaintMemo {
  readonly key: readonly unknown[];
  readonly multi: MultiFrameView | null;
  readonly editing: StageEditing | null;
  readonly frame: StillFrame;
  /** O plano que o quadro anterior calculou (o quadro de agora constrói se o dele for igual). */
  readonly plan: StillPlan | null;
  /** A imagem `shot` guarda o documento deste quadro (não durante a reprodução). */
  readonly shotValid: boolean;
  readonly shotState: CtxState | null;
  readonly build: StillBuild | null;
  /** O que o quadro de edição exige do lado da vista (seleção, Alt, fantasma...) e a cena mostrada (para os elementos mostrados da região). */
  readonly side: EditFrameSide;
  readonly shown: Timeline;
}
/** Um quadro de mover que não bate com o que a construção viu: o desenho volta a ser inteiro. */
class StillAbort extends Error {}
/** O desenho do pintor ocioso chegou à camada atual: a imagem de baixo está pronta, o resto não se desenha. */
class BelowStop extends Error {}
/** Um número por vista (o Duplicate Window abre outras): o slot da imagem de baixo no cache. */
let nextViewId = 1;
/**
 * O que o desenho do documento lê do QUADRO que desenha: o quadro, a cena mostrada nele (com Preview Mode), o onion dele e a tela. O quadro mostrado usa o de agora;
 * o adiantamento troca estes campos para desenhar outro quadro na tela de trabalho com o mesmo código. `visible` falso: não escreve o `dataset` da tela do palco.
 * `check` (só no adiantamento) desiste do desenho se há entrada esperando.
 */
interface FramePaintEnv {
  frame: number;
  scene: Timeline;
  onion: ReturnType<typeof onionPlan> | null;
  canvas: HTMLCanvasElement;
  visible: boolean;
  check: (() => void) | null;
}
const sameKey = (a: readonly unknown[], b: readonly unknown[]): boolean => a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
const sameStill = (a: StillFrame, b: StillFrame): boolean =>
  a.doc === b.doc && a.frame === b.frame && a.selection === b.selection && a.copy === b.copy && a.onion === b.onion && a.copyOffset?.[0] === b.copyOffset?.[0] && a.copyOffset?.[1] === b.copyOffset?.[1];
const sameMulti = (a: MultiFrameView | null, b: MultiFrameView | null): boolean =>
  a === b || (!!a && !!b && JSON.stringify(a.range) === JSON.stringify(b.range) && a.drawn.length === b.drawn.length && a.drawn.every((l, i) => l.length === b.drawn[i]!.length && l.every((v, j) => v === b.drawn[i]![j])));
/** A edição no lugar igual no que o desenho usa: o `editing` do App é refeito a cada mudança do documento, mesmo sem mudar de valor. */
const sameEditingView = (a: StageEditing | null, b: StageEditing | null): boolean =>
  a === b ||
  (!!a &&
    !!b &&
    a.layer === b.layer &&
    a.isolated === b.isolated &&
    a.offset[0] === b.offset[0] &&
    a.offset[1] === b.offset[1] &&
    a.registration?.[0] === b.registration?.[0] &&
    a.registration?.[1] === b.registration?.[1] &&
    sameBackdrop(a.backdrop, b.backdrop) &&
    sameBackdrop(a.outer, b.outer));

const ZERO_OFFSET: Point = [0, 0];

/** Seleção ativa: em que camada e quadro está, e a parte levantada da forma. */
export type StageSelection = PlacedSelection;

/** Um nível da barra de edição: o texto e o ícone (um Drawing Object tem o ícone próprio). */
export interface EditCrumb {
  label: string;
  /** O ícone: Group, Drawing Object ou o tipo do símbolo. */
  kind: 'group' | 'drawingObject' | SymbolType;
}

/** A edição no lugar vista pelo palco (null na cena). */
export interface StageEditing {
  /** Camada do grupo editado (a única com conteúdo no documento focado); null = nenhum grupo aberto (o símbolo inteiro). */
  layer: number | null;
  /** O resto, cru, na ordem de desenho (editBackdrop); o palco esmaece com fadeContent. */
  backdrop: EditBackdrop;
  /** Cada nível, de fora para dentro: os símbolos (nome e tipo) e depois os grupos ("Group" ou "Drawing Object"). */
  trail: readonly EditCrumb[];
  /** O que fica em volta do símbolo editado no lugar, em coordenadas do palco (symbolBackdrop); o palco esmaece. Vazio no isolado. */
  outer: EditBackdrop;
  /** Onde a origem da vista fica no palco (a translação da edição de símbolo); [0, 0] na cena. */
  offset: Point;
  /** Edição isolada: só o símbolo, sem a sombra do palco. */
  isolated: boolean;
  /** A cruz do registro do símbolo editado, nas coordenadas da vista; null na cena e na edição de grupo sem símbolo. */
  registration: Point | null;
}

/** O que o palco oferece aos de fora: o ponto da vista sob um ponto da janela (soltar da Library); null fora do canvas. */
/**
 * O que o palco precisa das réguas e das guias. A regra (dono, posição na vista, snap) é de core/guides.ts e core/rulers.ts, aplicada pelo App; criar, mover e
 * tirar guias não são passos de Desfazer.
 */
export interface GuidesProps {
  /** View > Rulers (do documento). */
  rulers: boolean;
  /** Onde fica o zero das réguas, na coordenada da vista (rulerOrigin). */
  origin: Point;
  /** Cor, Show e Lock do documento. */
  settings: GuideSettings;
  /** As guias da vista: as do dono (pegáveis) e as esmaecidas da edição no lugar de uma instância. */
  placed: { readonly active: readonly PlacedGuide[]; readonly faded: readonly PlacedGuide[] };
  /** O valor gravado para o ponto `p` da vista (guideValueFromView). */
  valueAt: (direction: Guide['direction'], p: Point) => number;
  onCreate: (direction: Guide['direction'], at: number) => void;
  onMove: (index: number, at: number) => void;
  onRemove: (index: number) => void;
  /** As guias que atraem agora (guideSnapOf), com o raio em unidades da vista; null = Snap to Guides desligado ou sem guias. */
  snapOf: (pixel: number) => GuideSnap | null;
}

/** O que o palco precisa da grade; a regra é de core/grid.ts e core/snap.ts. */
export interface GridProps {
  /** Do documento (gridSettingsOf). */
  settings: GridSettings;
  /** Show over objects (do programa). */
  over: boolean;
  /** Snap to Pixels (do programa). */
  pixels: boolean;
  /** Valores avançados da Edit Snapping (do documento). */
  align: SnapAlignSettings;
}

export interface StageApi {
  clientToView: (x: number, y: number) => Point | null;
  /** Centro da área visível do pasteboard (clientWidth/clientHeight, sem as barras), em coordenadas da vista (toStage: zoom, rolagem e o deslocamento da edição de símbolo); null sem o palco montado. */
  viewCenter: () => Point | null;
  /** A vista de agora (o documento, o Pasteboard, o tamanho com o lugar das barras) e o quadro que a rolagem mostra; null sem o palco medido. */
  measure: () => { space: ViewSpace; frame: ViewFrame } | null;
  /** Põe a rolagem que mostra o quadro, no próximo layout (depois de o zoom novo ter entrado no DOM). */
  setFrame: (frame: ViewFrame) => void;
  /** A transição de entrar ou sair da edição no lugar: o retrato do palco de agora e o retângulo pontilhado por cima (useEditTransition.begin); chamada antes de a vista trocar. */
  beginTransition: (t: SymbolTransition) => void;
}

/** Um item do menu do botão Edit Symbols da barra. */
export interface SymbolMenuItem {
  id: string;
  name: string;
  type: SymbolType;
  checked: boolean;
}

/** O que o passo de Desfazer grava além do documento; cada campo ausente (undefined) = o atual. */
export interface CheckpointBefore {
  selection?: StageSelection | null;
  subselection?: PlacedSubselection | null;
  pen?: PlacedPen | null;
  /** A seleção de linhas da Timeline (o aperto numa linha selecionada entre várias a faz atual e o Desfazer devolve assim). */
  layers?: LayerSelection;
  /** O documento de antes, quando um gesto grava mais de um passo (Move Library Item por item, Create New Folder + Move). */
  doc?: Doc;
  /** As células e o cursor de antes do gesto (o Resize Span aperta com o Ctrl, que já mexe nas células: o Desfazer devolve as de antes do aperto). */
  cells?: CellSelection | null;
  frame?: number;
  /** Grava o passo sem parar a reprodução (só o "Modify FLA Document", que o original grava tocando). */
  keepPlaying?: true;
  /** O passo não liga o asterisco (o OK da janela de vários itens sem caixa marcada). */
  keepsFile?: true;
  /**
   * O documento real (as cenas na ordem real) gravado como está: o passo grava symbolLevels [], scope null e a cena atual. É o que o Replace All grava
   * nas linhas 2 a N (cada uma com o estado de antes dela, que já não é o do palco).
   */
  real?: Doc;
  /** O que o Replay repete deste passo (a cor, o deslocamento, o comando); ausente = o passo não se repete. */
  replay?: readonly ReplayOp[];
  /** O Desfazer e o Refazer deste passo devolvem a camada atual gravada no estado (Group, Ungroup, Break Apart e W/H com várias camadas). */
  restoresLayers?: true;
  /** O Refazer devolve o estado de depois com esta seleção e estas linhas (o Ctrl+Y do Break Apart de várias camadas, que seleciona tudo). */
  redoWith?: { selection: StageSelection | null; layers: LayerSelection };
}

interface Props {
  /** A ferramenta Text: a edição em curso e o que o palco pede ao App (aperto, arraste, duplo clique, cursor, texto digitado). Ausente = sem a Text. */
  text?: TextStageProps;
  /** Window > Toolbars > Edit Bar; false = sem a faixa (a zoom combo e os menus Edit Scene/Edit Symbols vão junto, como no original). */
  editBar?: boolean;
  /** Muda quando o palco deve ser centrado de novo na vista (documento novo, aberto ou fechado; entrar e sair da edição de símbolo). */
  centerKey?: string;
  /** Os marcadores do quadro na camada atual quando o Show Shape Hints está ligado, sem tocar e fora da edição de grupo; null = nenhum. */
  hints?: { readonly site: HintSite; readonly markers: readonly HintMarker[] } | null;
  /** Soltou o marcador `index`: `to` = o ponto (hintDropPoint já aplicado); null = solto fora da vista (tira o par). */
  onHintDrop?: (index: number, to: Point | null) => void;
  /** Botão direito no marcador `index` (posição da janela para o menu). */
  onHintMenu?: (index: number, at: { x: number; y: number }) => void;
  /** O botão direito (solto) no palco: abre o menu de contexto em `at` (px da janela) para `target`; a seleção que ele deixou já foi posta. */
  onStageMenu?: (at: { x: number; y: number }, target: StageMenuTarget) => void;
  /** Um gesto do palco que mexe na visibilidade dos hints (hoje só 'selectShape': o clique da Selection que selecionou forma ou elemento). */
  onHintVisibility?: (event: HintVisibilityEvent) => void;
  /** Control > Enable Simple Buttons (do documento): a instância Button reage ao mouse com a Selection. */
  simpleButtons: boolean;
  /** Onion skin: o que desenhar, ou null quando o palco não mostra onion (desligado, tocando, edição no lugar). */
  onion: OnionSkin | null;
  /** O que o Edit Multiple Frames desenha e deixa pegar no quadro atual; null = o modo não vale (desligado, tocando, edição no lugar). */
  multiFrame: MultiFrameView | null;
  /** Documento das ferramentas: o focado durante a edição (as outras camadas travadas, o grupo editado no lugar do quadro). */
  doc: Doc;
  editing: StageEditing | null;
  /** A tela atual (deslocamento, fundo das mães e caminho); null/ausente num documento comum. */
  screen?: ScreenStage | null;
  /** O Screen Outline, à esquerda do palco e abaixo da barra de edição. */
  outline?: ReactNode;
  /** Escolher uma tela do caminho; a seta de voltar sem símbolo aberto escolhe a mãe. */
  onPickScreen?: (id: string) => void;
  /** Onde a origem do símbolo isolado mais de dentro fica no palco (isolatedOrigin); null fora da edição isolada. O Info mostra o mouse nas coordenadas do símbolo isolado. */
  infoIsolated?: Point | null;
  /** O nome da cena (a barra), o menu do botão Edit Symbols, os comandos dele e do Edit Scene, o duplo clique numa instância e o que o palco oferece. */
  sceneName?: string;
  /** As cenas do menu Edit Scene na ordem do documento, todas habilitadas, com a marca na atual (nenhuma na edição de símbolo); escolher uma troca de cena (onPickScene recebe o índice). */
  scenes?: readonly { name: string; checked: boolean }[];
  onPickScene?: (index: number) => void;
  symbolsMenu?: readonly SymbolMenuItem[];
  onEditSymbol?: (id: string) => void;
  onEnterInstance?: (layer: number, index: number) => void;
  /** O duplo clique da Selection num bitmap não entra em nada; grava só a linha "Double Click" do History. */
  onBitmapDoubleClick?: () => void;
  api?: MutableRefObject<StageApi | null>;
  /** Duplo clique da Selection num grupo da camada `layer` (índice nos elementos do nível atual). */
  /** `frame` = o keyFrameId do keyframe do grupo quando não é o do quadro atual (Edit Multiple Frames). */
  onEnterGroup: (layer: number, index: number, frame?: number) => void;
  /** Sai até sobrarem `depth` níveis (0 = cena); `route` diz de onde veio: o item da barra, a seta de voltar ou o duplo clique fora. */
  onExitTo: (depth: number, route: Extract<SymbolEditRoute, 'emptyDoubleClick' | 'back' | 'editBar'>) => void;
  /** As preferências do programa que o palco segue (Shift select, Contact-sensitive, as cores de destaque, as caixas da Pen). */
  prefs: Preferences;
  /** A barra de abas (os documentos abertos, o da frente e a aba do filme do Test Movie). */
  tabs: DocumentTabsProps;
  currentFrame: number;
  selectedLayer: number;
  zoom: number;
  /** O modo Fit in Window (sem barras nem rolagem, a Hand não rola), o Pasteboard e o Preview Mode do documento, e o Hide Edges. */
  fitInWindow: boolean;
  pasteboard: boolean;
  previewMode: PreviewMode;
  hideEdges: boolean;
  /** O que o palco pede à vista: a Zoom (clique e arraste), a vista que mudou de tamanho (refit) e o centerKey novo (reset). */
  onViewCommand: (cmd: ViewCommand) => void;
  /** As réguas e as guias. */
  guides: GuidesProps;
  /** A grade, a grade de pixels e os valores avançados do Snap Align. */
  grid: GridProps;
  /** A lista de zoom da barra de edição: o texto mostrado, a escolha de um item e o texto digitado. */
  zoomList: { text: string; onChoose: (item: string) => void; onTyped: (text: string) => void };
  activeTool: ToolId;
  drawStyle: DrawStyle;
  onDraw: (shape: Shape) => void;
  selection: StageSelection | null;
  onSelectionChange: (selection: StageSelection | null) => void;
  /** Solta a seleção atual (fundindo-a no documento) e devolve o documento resultante. */
  onCommitSelection: () => Doc;
  onSelectLayer: (index: number) => void;
  /** O aperto de uma ferramenta de desenho com a camada atual travada ou escondida: o App abre o aviso Yes/No e o gesto não começa. */
  onBlockedDraw: () => void;
  /** Desenhar num quadro interpolado de Shape Tween: o aviso só com OK. */
  onInterpolatedDraw: () => void;
  /**
   * Guarda o estado atual como passo de Desfazer, logo antes de uma mudança feita no palco. `action` dá o nome da linha no painel History
   * (e se as setas somam); `before` diz o que gravar no lugar do atual: a seleção (o Lasso grava a do começo do arraste), a Subselection
   * (o arraste de pontos grava a de antes do aperto) e o caminho da Pen (um segmento grava o de antes do aperto).
   */
  /**
   * O arraste da instância num quadro do meio de um Classic Tween passou do limite: o App cria o keyframe ali (passo "Change Selection") e devolve o
   * documento e a seleção da instância; o arraste continua como um Move. null = não é meio de Classic Tween.
   */
  onInterpolatedDrag: (layer: number) => { doc: Doc; selection: PlacedSelection } | null;
  onCheckpoint: (action: StepAction, before?: CheckpointBefore) => void;
  /** O arraste que já gravou o passo terminou com outro nome (Alt ao soltar: Duplicate; sem Alt: Move). */
  onRenameStep: (action: StepAction) => void;
  /** O arraste da Selection soltou (sem Alt/Ctrl): o deslocamento total é o que a linha Move do History repete. */
  onStepReplay: (ops: readonly ReplayOp[]) => void;
  /** O arraste que gravou o passo no primeiro movimento ao vivo foi solto de volta no ponto do aperto: o passo sai (unrecord). */
  onDiscardStep: () => void;
  /** Aperto do botão esquerdo na área do palco (canvas e cinza em volta), antes de qualquer ferramenta agir: encerra a soma das setas. */
  onStagePress: (press: { shift: boolean }) => void;
  /** Tocando: aperto e duplo clique no palco passam por playbackStagePress na fase de captura; só a Hand e a Zoom agem. */
  playing: boolean;
  /** A sessão do documento mostrado (`tabs.docs.current`): dono das imagens do cache de quadros, que saem quando a aba fecha. */
  frameCacheOwner: number; // id do DOCUMENTO (não da vista): vistas do mesmo documento dividem as imagens e o fechamento solta por documento
  /** Tocando com uma ferramenta de desenho: o App abre o aviso (a reprodução continua e nada é desenhado). */
  onPlaybackDraw: () => void;
  /** Uma passagem do mouse num Button com o Enable Simple Buttons (o som dele). */
  onButtonPassage: (target: ButtonTarget, passage: ButtonPassage) => void;
  /** Caminhos e pontos mostrados pela Subselection (null = nada). */
  subselection: PlacedSubselection | null;
  onSubselectionChange: (subselection: PlacedSubselection | null) => void;
  /** Caminho da Pen em construção (null = nenhum). */
  pen: PlacedPen | null;
  onPenChange: (pen: PlacedPen | null) => void;
  /**
   * Um segmento da Pen ficou pronto: entra no desenho da camada num passo de Desfazer gravado com `before`. Devolve o Drawing Object em que
   * ele entrou (índice em elements do quadro), ou undefined no desenho solto.
   */
  onPenSegment: (layer: number, frame: number, segment: Shape, before: PlacedPen) => number | undefined;
  /** Pencil Mode e Smoothing: `pencilShape` ajusta o traço (as medidas são de tela) conforme eles. */
  pencilOptions: PencilOptions;
  /** Diâmetro do pincel em pixels de tela. */
  /** Forma, tamanho, modo e Smoothing do Brush: o cursor e o rastro usam a ponta; a pincelada inteira sai por `onBrush`. */
  brushOptions: BrushOptions;
  /** Os raios dos cantos da Rectangle (preferência do programa) e a troca deles quando as setas mexem no raio durante o arraste. */
  rectangleOptions: RectangleOptions;
  onRectangleOptions: (o: RectangleOptions) => void;
  ovalOptions: OvalOptions;
  /** Soltou a pincelada: os pontos do caminho, em coordenadas do desenho (o App aplica o `brushStroke` com um passo de Desfazer). */
  onBrush: (points: Point[]) => void;
  /** Eraser Mode, ponta (em pixels de tela) e Faucet. */
  eraserOptions: EraserOptions;
  /** Polygon Mode do Lasso. */
  lassoPolygon: boolean;
  /** Gap Size do Paint Bucket: quão estreita tem de ser uma falha no contorno (em pixels de tela) para ser fechada ao pintar. */
  gapSize: GapSize;
  /** Lock Fill (o botão e a matriz travada do Brush e do Paint Bucket; estado do App) e a troca dele pelo balde. */
  lockFill: LockFillState;
  onLockFillChange: (next: LockFillState) => void;
  /** Opção Reduce da ferramenta Zoom (o Alt inverte). */
  zoomReduce: boolean;
  /** Snap to Objects e Snap Align ligados ou não (preferência do programa, no App). */
  snap: SnapSettings;
  /** Eyedropper pegou um traço, um preenchimento ou o pixel de um bitmap; `shift`: o Shift estava apertado (a cor vai para o traço e o preenchimento). */
  onPickStyle: (picked: PickedStyle, shift: boolean) => void;
  /** Troca o desenho solto de uma camada (remodelagem com a Selection). */
  onShapeChange: (layer: number, frame: number, shape: Shape) => void;
  /** Troca o desenho solto e os grupos de uma camada (arraste de grupos). */
  onContentChange: (layer: number, frame: number, content: FrameContent) => void;
  /** Um arraste da Free Transform começou ou terminou (o Esc não cancela no meio dele). */
  onDragActiveChange: (active: boolean) => void;
  /** O modo da Free Transform ligado nas Options (null = nenhum): as zonas e o que cada arraste faz seguem o modo (zoneAt, stepGesture). */
  freeTransformMode: FreeTransformMode | null;
}

/** O Snap to Objects de um gesto da Free Transform no ponto de transformação: os alvos com a seleção onde está e a caixa e o ponto do começo. */
interface PivotSnap {
  targets: SnapTargets;
  box: Quad;
  from: Point;
}

/**
 * A prévia do arraste do Envelope: o Envelope novo (desenhado tracejado), o mouse que o produziu (já grudado) e o Alt do último evento. A forma
 * e a seleção ficam paradas até soltar o botão; só então vira passo de Desfazer.
 */
interface EnvelopePreview {
  env: Envelope;
  at: Point;
  alt: boolean;
  ring: Snapped | null;
}

/** O último ponto do mouse na janela (px CSS de cliente), os botões e o Alt e o Ctrl de então. */
type PointerNow = { clientX: number; clientY: number; buttons: number; alt: boolean; ctrl: boolean };

/** O que o mover precisa do aperto para grudar: os alvos sem a seleção, o ponto da seleção que gruda e a caixa dela (moveSnapSource). */
interface MoveSetup {
  others: SnapTargets;
  source: Point;
  box: Box | null;
}

/** Onde o mouse e a rolagem estavam no aperto da Hand (a da ferramenta e a do botão do meio): `panView` rola a partir disso. */
interface ViewPan {
  client: Point;
  scroll: Point;
}

type Drag =
  // Gradient Transform: uma alça apertada. Tudo recalculado a partir do conteúdo, da seleção e do alvo do aperto; `recorded`: o passo "Fill Transform" já foi gravado.
  | { mode: 'gradient'; layer: number; handle: GradientHandle | BitmapHandle; start: Point; target: GradientTarget; content: FrameContent; sel: FrameSelection | null; recorded: boolean }
  // Line, Rectangle e Oval: `start` já é o ponto grudado; `snap` null = ímã desligado. `ring`: o círculo de snap, só depois do 1º movimento.
  // Rectangle: `alt` = a partir do centro; `radiusDelta` = o que as setas somaram aos raios no arraste (o Properties só o recebe ao soltar).
  | { mode: 'draw'; start: Point; end: Point; shift: boolean; alt: boolean; radiusDelta: number; snap: DrawSnap | null; ring: Snapped | null }
  // Arrastar a seleção (a parte solta e os grupos): tudo parte do conteúdo e da seleção do aperto (`origin`), com o deslocamento total no
  // twip (`offset`). `recorded`: o passo de Desfazer já foi guardado (no primeiro movimento de verdade). `copy`: Alt ou Ctrl apertado
  // no último evento, com a Selection: o documento e a seleção ficam como em `origin` e a prévia da cópia é desenhada.
  // `snap`, `ring` e `guides`: o Snap to Objects e o Snap Align; o círculo e as linhas pontilhadas vão para a camada invertida.
  // `multi`: a seleção de várias camadas e o documento do aperto; o arraste move todas as partes (moveStageSelection), nunca copia, e `origin` é só a
  // parte principal.
  | { mode: 'move'; start: Point; recorded: boolean; origin: { content: FrameContent; sel: FrameSelection }; offset: Point; copy: boolean; snap: MoveSetup; ring: Snapped | null; guides: readonly AlignGuide[]; multi?: { doc: Doc; selection: PlacedSelection } }
  // Free Transform: tudo é calculado a partir da seleção do começo do arraste (`gesture.base`). `pivotSnap`: só no gesto do ponto de transformação com o ímã ligado.
  | { mode: 'transform'; gesture: TransformGesture; recorded: boolean; pivotSnap: PivotSnap | null; ring: Snapped | null; envelope?: EnvelopePreview }
  // Free Transform num grupo ou Drawing Object sozinho: tudo é calculado a partir do conteúdo e da seleção do começo (`gesture`); a matriz do elemento muda.
  | { mode: 'elementTransform'; gesture: ElementGesture; recorded: boolean; pivotSnap: PivotSnap | null; ring: Snapped | null; envelope?: EnvelopePreview }
  // Free Transform com a seleção em várias camadas: uma caixa só, a mesma transformação em cada parte (stageGestureAt); o ponto não grudia.
  | { mode: 'stageTransform'; gesture: StageGesture; recorded: boolean; envelope?: EnvelopePreview }
  // `add`: o Shift+retângulo soma a esta seleção parada.
  | { mode: 'marquee'; start: Point; end: Point; add?: PlacedSelection }
  // Apertar sobre a instância de um quadro do meio de um Classic Tween (não se seleciona): ao passar do limite vira keyframe e Move (onInterpolatedDrag).
  | { mode: 'interpolated'; start: Point; layer: number }
  // Subselection: arrastar pontos, alças ou puxar alças de um ponto com Alt (tudo calculado a partir de `base`, o desenho do aperto; `before` é a Subselection de antes do aperto, para o Desfazer).
  // `snap`: os alvos sem as arestas que andam, só ao arrastar pontos com o ímã ligado (as alças não grudam).
  | { mode: 'subPoints'; layer: number; base: Shape; start: Point; placed: PlacedSubselection; before: PlacedSubselection | null; drag: SubDrag; moved: boolean; snap: SnapTargets | null }
  | { mode: 'subMarquee'; start: Point; end: Point; shift: boolean }
  // Convert Anchor Point: o aperto num ponto. `anchor` = convertDragStart (null: o soltar é só um clique); `sub` = os caminhos mostrados
  // da camada no aperto e `before` a Subselection de antes dele (para o Desfazer); tudo calculado a partir de `base`.
  | { mode: 'convert'; layer: number; base: Shape; start: Point; anchor: Point | null; sub: Subselection; before: PlacedSubselection | null; moved: boolean }
  // Pencil (e Brush): `snap` = os alvos do aperto para as pontas do traço grudarem (só o Pencil com o ímã ligado).
  | { mode: 'freehand'; points: Point[]; snap: SnapTargets | null }
  // Eraser: o caminho do mouse (o Shift do último evento trava o eixo); o apagamento é aplicado ao soltar.
  | { mode: 'erase'; points: Point[]; shift: boolean }
  // Lasso: apertar sobre a seleção e arrastar a move; `started` quando o mouse passou do limite, e só então ela anda.
  | { mode: 'lassoMove'; from: Point; start: StageSelection; started: boolean; dx: number; dy: number }
  | { mode: 'zoom'; start: Point; end: Point; alt: boolean }
  // O aperto da Text (o plano já calculado). `anchor` = o limite de letra do aperto num 'caret' (o arraste escolhe o trecho a partir dele).
  | { mode: 'text'; plan: TextPress; start: Point; end: Point; anchor: number }
  | ({ mode: 'hand' } & ViewPan)
  // Pressionado sobre uma borda ou vértice: vira remodelagem se o mouse andar, seleção se não andar. Como no original o desenho só muda ao soltar
  // (`finishReshape`): durante o arraste ele guarda o mouse (`at`) e a camada invertida mostra só o contorno novo (`reshapePreview`).
  // `snap`: os alvos sem as arestas que andam (reshapeSnapShape), com o ímã ligado; o canto ou o ponto agarrado da borda gruda neles (snapReshape).
  | { mode: 'press'; start: Point; at: Point; layer: number; frame: number; base: Shape; target: ReshapeTarget; moved: boolean; recorded: boolean; snap: SnapTargets | null; click: Shape | null };

/** Distância, em pixels de tela, que o mouse precisa andar para um clique virar arraste. */
const DRAG_THRESHOLD_PX = 2;

// Cursores desenhados aqui: a seta da Selection sobre bordas (com arco) e cantos (com canto), o balde
// e o frasco de tinta. (x, y) é a ponta ativa.
const svgCursor = (extra: string) =>
  cursorFromSvg(`<path d='M1 1 L1 15 L4.5 11.5 L7 17 L9 16 L6.5 10.5 L11 10.5 Z' fill='black' stroke='white'/>${extra}`, 1, 1);
// Os cursores da Gradient Transform (desenhos próprios): a alça sob o mouse; as de largura, altura e inclinação giram com os eixos (`axis` é o u; `axisV` o v do bitmap).
const gradientCursor = (hover: GradientHover, axis: Point, axisV: Point = [-axis[1], axis[0]]): string => {
  const ink = "fill='none' stroke='black' stroke-width='1.4'";
  const halo = "fill='none' stroke='white' stroke-width='3'";
  const both = (d: string) => `<path d='${d}' ${halo}/><path d='${d}' ${ink}/>`;
  switch (hover) {
    case 'center':
      return cursorFromSvg(both('M12 3 L12 21 M3 12 L21 12 M9 6 L12 3 L15 6 M9 18 L12 21 L15 18 M6 9 L3 12 L6 15 M18 9 L21 12 L18 15'), 12, 12);
    case 'width': {
      const deg = (Math.atan2(axis[1], axis[0]) * 180) / Math.PI;
      return cursorFromSvg(`<g transform='rotate(${deg.toFixed(1)} 12 12)'>${both('M3 12 L21 12 M6 9 L3 12 L6 15 M18 9 L21 12 L18 15 M12 8 L12 16')}</g>`, 12, 12);
    }
    case 'height': {
      // A seta da altura anda no eixo v do ladrilho: o desenho da largura girado até ele.
      const deg = (Math.atan2(axisV[1], axisV[0]) * 180) / Math.PI;
      return cursorFromSvg(`<g transform='rotate(${deg.toFixed(1)} 12 12)'>${both('M3 12 L21 12 M6 9 L3 12 L6 15 M18 9 L21 12 L18 15 M12 8 L12 16')}</g>`, 12, 12);
    }
    case 'skewH':
    case 'skewV': {
      // As duas setas inclinadas correm ao longo da borda (u na de cima, v na da direita) e cada ponta se afasta da outra.
      const dir = hover === 'skewH' ? axis : axisV;
      const deg = (Math.atan2(dir[1], dir[0]) * 180) / Math.PI;
      return cursorFromSvg(`<g transform='rotate(${deg.toFixed(1)} 12 12)'>${both('M3 9 L21 9 M6 6 L3 9 L6 12 M18 15 L21 15 M3 15 L21 15 M18 12 L21 15 L18 18')}</g>`, 12, 12);
    }
    case 'rotate':
      return cursorFromSvg(both('M6 14 A7 7 0 1 1 18 14 M15 15 L18 14 L19 11'), 12, 12);
    case 'size':
      return cursorFromSvg(`${both('M12 5 A7 7 0 1 0 12 19 A7 7 0 1 0 12 5')}${both('M13 11 L19 5 M15 5 L19 5 L19 9')}`, 12, 12);
    case 'focal':
      return cursorFromSvg(`${both('M4 4 L20 4 L12 14 Z')}${both('M12 17 L12 22 M9.5 19.5 L14.5 19.5')}`, 12, 12);
    case 'paint':
      return svgCursor("<rect x='11' y='12' width='9' height='6' fill='white' stroke='black'/><path d='M11 15 L20 15' stroke='gray'/>");
    default:
      return 'default';
  }
};
const CURSOR_BUCKET = cursorFromSvg(
  `<path d='M7 9 L13 3 L21 11 L15 17 Z' fill='white' stroke='black'/><path d='M7 9 Q3 13 3 19' fill='none' stroke='black' stroke-width='1.5'/><circle cx='3' cy='21' r='1.5'/>`,
  3, 22,
);
const CURSOR_INK = cursorFromSvg(
  `<path d='M10 12 L15 7 L21 13 L16 18 Z' fill='white' stroke='black'/><path d='M10 12 L7 15 L9 17 L12 14' fill='black'/><path d='M7 16 L2 21' stroke='black' stroke-width='1.5'/>`,
  2, 21,
);
const CURSOR_PENCIL = cursorFromSvg(
  `<path d='M2 22 L3.5 16.5 L16 4 L20 8 L7.5 20.5 Z' fill='white' stroke='black'/><path d='M2 22 L3.5 16.5 L7.5 20.5 Z' fill='black'/>`,
  2, 22,
);
/** Círculo cortado (o sinal de proibido) com o centro em (cx, cy): o que os cursores do lápis e do pincel ganham com a camada atual travada ou escondida. */
const blockedSign = (cx: number, cy: number) =>
  `<circle cx='${cx}' cy='${cy}' r='5' fill='none' stroke='white' stroke-width='3'/><circle cx='${cx}' cy='${cy}' r='5' fill='none' stroke='black' stroke-width='1.3'/>` +
  `<path d='M${cx - 3.5} ${cy + 3.5} L${cx + 3.5} ${cy - 3.5}' stroke='white' stroke-width='3'/><path d='M${cx - 3.5} ${cy + 3.5} L${cx + 3.5} ${cy - 3.5}' stroke='black' stroke-width='1.3'/>`;
/** O cursor do Brush é o próprio pincel, da forma, do tamanho e da cor que vai pintar (desenho próprio: o do original não foi conferido). `blocked`: com o círculo cortado ao lado (camada atual travada ou escondida). */
function brushCursor(tip: BrushTip, color: string, blocked = false) {
  const [w, h] = [Math.max(tipBox(tip)[0], 3), Math.max(tipBox(tip)[1], 3)];
  const points = tipPolygon(tip, 1)
    .map((p) => `${(p[0] + w / 2 + 1).toFixed(2)},${(p[1] + h / 2 + 1).toFixed(2)}`)
    .join(' ');
  const [cw, ch] = blocked ? [Math.max(w + 2, 24), Math.max(h + 2, 24)] : [w + 2, h + 2];
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${cw}' height='${ch}'><polygon points='${points}' fill='${color}'/>${blocked ? blockedSign(cw - 7, ch - 7) : ''}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${Math.round(w / 2 + 1)} ${Math.round(h / 2 + 1)}, crosshair`;
}
/** O cursor da Eraser é o contorno da ponta, do tamanho de tela dela, com o ponto ativo no centro. */
function eraserCursor(tip: EraserTip) {
  const d = tip.size;
  const shape = (extra: string) =>
    tip.kind === 'round'
      ? `<circle cx='${d / 2 + 2}' cy='${d / 2 + 2}' r='${d / 2}' ${extra}/>`
      : `<rect x='2' y='2' width='${d}' height='${d}' ${extra}/>`;
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${d + 4}' height='${d + 4}'>${shape("fill='none' stroke='white' stroke-width='3'")}${shape("fill='none' stroke='black' stroke-width='1'")}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${d / 2 + 2} ${d / 2 + 2}, crosshair`;
}
/** O lápis com o círculo cortado: Line, Rectangle, Oval e Pencil com a camada atual travada ou escondida; o ponto ativo é a ponta. */
const CURSOR_PENCIL_BLOCKED = cursorFromSvg(
  `<path d='M2 22 L3.5 16.5 L16 4 L20 8 L7.5 20.5 Z' fill='white' stroke='black'/><path d='M2 22 L3.5 16.5 L7.5 20.5 Z' fill='black'/>${blockedSign(18, 18)}`,
  2, 22,
);
/** Torneira do Faucet; o ponto ativo é a gota. */
const CURSOR_FAUCET = cursorFromSvg(
  `<path d='M3 8 L14 8 C18 8 20 10 20 14 L20 15' fill='none' stroke='white' stroke-width='4'/><path d='M3 8 L14 8 C18 8 20 10 20 14 L20 15' fill='none' stroke='black' stroke-width='2'/><path d='M6 8 L6 4 L11 4 L11 8' fill='white' stroke='black'/><path d='M20 17 C17.5 19.5 17.5 21 20 22 C22.5 21 22.5 19.5 20 17 Z' fill='black' stroke='white'/>`,
  20, 22,
);
// Cursores da Free Transform (desenhos próprios): setas de escala, de giro e de inclinação; a ponta da
// seta de seleção leva um sinal da zona (cruz = mover, círculo = ponto de transformação).
const rotatedCursor = (body: string, degrees: number) => cursorFromSvg(`<g transform='rotate(${degrees} 12 12)'>${body}</g>`, 12, 12);
const ARROW_BOTH = `<path d='M2 12 L7 7 L7 10 L17 10 L17 7 L22 12 L17 17 L17 14 L7 14 L7 17 Z' fill='black' stroke='white'/>`;
const SKEW_BOTH = `<path d='M2 7 L6 4 L6 6 L14 6 L14 4 L18 7 L14 10 L14 8 L6 8 L6 10 Z M6 17 L10 14 L10 16 L18 16 L18 14 L22 17 L18 20 L18 18 L10 18 L10 20 Z' fill='black' stroke='white' stroke-width='0.8'/>`;
const ROTATE_ARROW = `<path d='M5 17 A9 9 0 0 1 17 5' fill='none' stroke='white' stroke-width='4'/><path d='M5 17 A9 9 0 0 1 17 5' fill='none' stroke='black' stroke-width='2'/><path d='M13 2 L21 5 L15 11 Z' fill='black' stroke='white'/>`;
// Seta com o sinal de mover (cruz de quatro pontas) no canto: Selection sobre uma forma ou sobre a
// seleção, e o miolo da caixa da Free Transform.
const MOVE_SIGN =
  'M17.5 12 L19.5 14 L18 14 L18 17 L21 17 L21 15.5 L23 17.5 L21 19.5 L21 18 L18 18 L18 21 L19.5 21 L17.5 23 ' +
  'L15.5 21 L17 21 L17 18 L14 18 L14 19.5 L12 17.5 L14 15.5 L14 17 L17 17 L17 14 L15.5 14 Z';
const CURSOR_MOVE = svgCursor(
  `<path d='${MOVE_SIGN}' fill='white' stroke='white' stroke-width='2' stroke-linejoin='round'/><path d='${MOVE_SIGN}' fill='black'/>`,
);
// Alt+arrastar e Ctrl+arrastar a seleção: a seta com um "+" pequeno embaixo à direita.
const COPY_SIGN = 'M17 14 V22 M13 18 H21';
const CURSOR_COPY = svgCursor(
  `<path d='${COPY_SIGN}' fill='none' stroke='white' stroke-width='4'/><path d='${COPY_SIGN}' fill='none' stroke='black' stroke-width='1.5'/>`,
);
/** A Text no vazio: a cruz com um "T" pequeno (desenho próprio), a ponta ativa no centro da cruz (7, 7). */
const CURSOR_TEXT_CREATE = cursorFromSvg(
  "<path d='M1 7.5 H14 M7.5 1 V14' stroke='white' stroke-width='3'/><path d='M1 7.5 H14 M7.5 1 V14' stroke='black' stroke-width='1'/><path d='M14 14 H22 M18 14 V22 M16 22 H20' fill='none' stroke='black' stroke-width='1.5'/>",
  7, 7,
);
const CURSOR_PIVOT = svgCursor(`<circle cx='17' cy='18' r='3.5' fill='white' stroke='black'/>`);
const angleDegrees = (from: Point, to: Point) => (Math.atan2(to[1] - from[1], to[0] - from[0]) * 180) / Math.PI;
/** Cursor da zona sob o mouse. A seta de escala tem quatro direções e vem do core (`handleArrow`); a de inclinar segue o lado da caixa. */
function zoneCursor(zone: TransformZone, view: TransformView): string {
  if (zone.kind === 'move') return CURSOR_MOVE;
  // No Distort (e com o Ctrl) as oito alças mostram a seta vazada (desenho próprio, o da Subselection).
  if (zone.kind === 'distort') return CURSOR_SUB;
  // As alças do Envelope mostram a mesma seta vazada do Distort.
  if (zone.kind === 'envelope') return CURSOR_SUB;
  if (zone.kind === 'pivot') return CURSOR_PIVOT;
  if (zone.kind === 'rotate') return cursorFromSvg(ROTATE_ARROW, 12, 12);
  if (zone.kind === 'skew') {
    const [tl, tr, , bl] = view.box;
    const along = zone.side === 't' || zone.side === 'b' ? angleDegrees(tl, tr) : angleDegrees(tl, bl);
    return rotatedCursor(SKEW_BOTH, along);
  }
  return rotatedCursor(ARROW_BOTH, handleArrow(view.box, zone.handle));
}
// Lasso: a laçada com a corda; o ponto ativo é a ponta da corda (embaixo à esquerda). Com o Polygon Mode ligado, leva uma marca de polígono.
const LASSO_LOOP =
  "<ellipse cx='12' cy='8' rx='8' ry='5.5' fill='none' stroke='white' stroke-width='3'/><path d='M6 12 C3 15 5 18 8 17.5 C10 17 8 21 3 22' fill='none' stroke='white' stroke-width='3'/>" +
  "<ellipse cx='12' cy='8' rx='8' ry='5.5' fill='none' stroke='black' stroke-width='1.2'/><path d='M6 12 C3 15 5 18 8 17.5 C10 17 8 21 3 22' fill='none' stroke='black' stroke-width='1.2'/>";
const CURSOR_LASSO = cursorFromSvg(LASSO_LOOP, 3, 22);
const CURSOR_LASSO_POLYGON = cursorFromSvg(`${LASSO_LOOP}<path d='M15 15 L20 14 L22 19 L16 21 Z' fill='white' stroke='black'/>`, 3, 22);
// Subselection (desenhos próprios): a seta vazada; com um quadradinho vazado sobre um ponto e cheio sobre o caminho.
const SUB_ARROW = "<path d='M1 1 L1 15 L4.5 11.5 L7 17 L9 16 L6.5 10.5 L11 10.5 Z' fill='white' stroke='black'/>";
const CURSOR_SUB = cursorFromSvg(SUB_ARROW, 1, 1);
const CURSOR_SUB_POINT = cursorFromSvg(`${SUB_ARROW}<rect x='15.5' y='15.5' width='5' height='5' fill='white' stroke='black'/>`, 1, 1);
const CURSOR_SUB_PATH = cursorFromSvg(`${SUB_ARROW}<rect x='15.5' y='15.5' width='5' height='5' fill='black' stroke='black'/>`, 1, 1);
// Pen (desenhos próprios): a ponta de pena de bico, com a ponta ativa embaixo à esquerda; sobre o primeiro ponto, com um pequeno círculo.
const PEN_NIB =
  "<path d='M3 21 L5.5 12 L14 3.5 L20.5 10 L12 18.5 Z' fill='white' stroke='black'/><path d='M3 21 L9.5 14.5' stroke='black'/><circle cx='10.5' cy='13.5' r='1.4' fill='black'/>";
const CURSOR_PEN = cursorFromSvg(PEN_NIB, 3, 21);
/** Show precise cursors: a cruz fina de 1 px (desenho próprio) com o ponto ativo no centro; o original a desenha invertendo a tela. */
const CURSOR_PRECISE = cursorFromSvg("<path d='M1 12.5 H23 M12.5 1 V23' stroke='white' stroke-width='3'/><path d='M1 12.5 H23 M12.5 1 V23' stroke='black' stroke-width='1'/>", 12, 12);
const CURSOR_PEN_CLOSE = cursorFromSvg(`${PEN_NIB}<circle cx='19.5' cy='19.5' r='2.5' fill='white' stroke='black'/>`, 3, 21);
// Sub-ferramentas da Pen (desenhos próprios): a pena com uma marca embaixo à direita (conferido e
// ): "+" acrescenta, "−" tira, ângulo converte, "x" é o vazio (o clique começa um caminho), "/" é a ponta de um caminho aberto.
const penMark = (path: string) => `${PEN_NIB}<path d='${path}' fill='none' stroke='white' stroke-width='3.5'/><path d='${path}' fill='none' stroke='black' stroke-width='1.5'/>`;
const CURSOR_PEN_ADD = cursorFromSvg(penMark('M16.5 18 H21.5 M19 15.5 V20.5'), 3, 21);
const CURSOR_PEN_DELETE = cursorFromSvg(penMark('M16.5 18 H21.5'), 3, 21);
const CURSOR_PEN_CONVERT = cursorFromSvg(penMark('M16.5 21 L19 16 L21.5 21'), 3, 21);
const CURSOR_PEN_START = cursorFromSvg(penMark('M16.5 15.5 L21.5 20.5 M21.5 15.5 L16.5 20.5'), 3, 21);
const CURSOR_PEN_END = cursorFromSvg(penMark('M17 21 L21 15'), 3, 21);
/** Ponta de outro caminho aberto durante a continuação: a pena com um círculo entre dois tracinhos. */
const CURSOR_PEN_JOIN = cursorFromSvg(penMark("M14.5 18 H16 M23 18 H24.5 M17.3 18 a2.2 2.2 0 1 0 4.4 0 a2.2 2.2 0 1 0 -4.4 0"), 3, 21);
/** Convert Anchor Point: um ângulo vazado (ponta de seta aberta); o ponto ativo é o vértice dele. */
const CURSOR_CONVERT = cursorFromSvg(
  "<path d='M4 19 L12 5 L20 19' fill='none' stroke='white' stroke-width='4.5'/><path d='M4 19 L12 5 L20 19' fill='none' stroke='black' stroke-width='1.5'/>",
  12, 5,
);
const TOOL_CURSORS: Partial<Record<ToolId, string>> = {
  paintBucket: CURSOR_BUCKET,
  inkBottle: CURSOR_INK,
  eyedropper: CURSOR_EYEDROPPER,
  pencil: CURSOR_PENCIL,
  // Fixos: não mudam com o que está embaixo do mouse.
  addAnchor: CURSOR_PEN_ADD,
  deleteAnchor: CURSOR_PEN_DELETE,
  convertAnchor: CURSOR_CONVERT,
  hand: 'inherit',
};
/** O cursor da Pen sobre uma forma, pelo que o clique faria (`penTarget`). */
const PEN_TARGET_CURSORS: Record<Exclude<PenTarget['kind'], 'empty'>, string> = {
  show: CURSOR_PEN,
  add: CURSOR_PEN_ADD,
  convert: CURSOR_PEN_CONVERT,
  delete: CURSOR_PEN_DELETE,
  end: CURSOR_PEN_END,
};
const CURSOR_EDGE = svgCursor(`<path d='M12 21 Q17 13 22 21' fill='none' stroke='black' stroke-width='1.5'/>`);
const CURSOR_VERTEX = svgCursor(`<path d='M13 21 L17 14 L21 21' fill='none' stroke='black' stroke-width='1.5'/>`);

/** Aba do documento, barra de edição (cena e zoom) e o palco sobre a área de trabalho. */
export function StageArea(props: Props) {
  const { doc, currentFrame, zoom, activeTool, drawStyle, selection, subselection, editing } = props;
  // Onde a origem da vista fica no palco: a do símbolo editado, senão a da tela atual (a matriz composta dela), senão zero.
  const viewOffset: Point = editing?.offset ?? props.screen?.offset ?? ZERO_OFFSET;
  // O tema entra na chave da vista: o desenho do documento que lê um token (o Pasteboard desligado, por uiColor) é refeito quando ele muda.
  const uiTheme = useContext(UiThemeContext);
  const scene = doc.timelines[0]!;
  const library = doc.library ?? NO_SYMBOLS;
  // A mídia dos vídeos embutidos (só quando o documento tem algum: sem vídeo, nada muda no desenho).
  const videoMedia = useMemo(() => (documentHasVideo(doc) ? doc.media : undefined), [doc]);
  // O palco desenha e testa cliques numa vista SÓ PARA LER do documento, com o conteúdo das instâncias no quadro mostrado (Looping, onion, estado do
  // botão sob o mouse). O que grava (arraste, Shift+clique, Free Transform, Subselection) continua no conteúdo guardado.
  const [buttonPress, setButtonPress] = useState<ButtonPress | null>(null);
  /** O ponteiro sobre os botões com o Enable Simple Buttons (o aperto e o soltar num botão não selecionam nada). */
  const esbPointer = useRef<ButtonPointer>(BUTTON_POINTER_IDLE);
  /** Leva o ponteiro a `next`: avisa as passagens (o som) e redesenha o estado do botão. */
  const moveButtonPointer = (next: ButtonPointer): void => {
    const passages = buttonPassages(esbPointer.current, next);
    esbPointer.current = next;
    for (const { target, passage } of passages) props.onButtonPassage(target, passage);
    const press = buttonPressOf(next);
    setButtonPress((old) => (old?.layer === press?.layer && old?.index === press?.index && old?.state === press?.state ? old : press));
  };
  /** O botão apertado agora; null = nenhum. */
  const heldButton = (): ButtonTarget | null => (esbPointer.current.held === 'outside' ? null : esbPointer.current.held);
  const preDoubleClick = useRef<{ at: number; selection: StageSelection | null }>({ at: -Infinity, selection: null });
  const esbActive = props.simpleButtons && activeTool === 'selection' && !props.playing && (!editing || (editing.isolated && editing.layer === null));
  useEffect(() => {
    if (esbActive) return;
    esbPointer.current = BUTTON_POINTER_IDLE;
    setButtonPress(null);
  }, [esbActive]);
  useEffect(() => {
    esbPointer.current = BUTTON_POINTER_IDLE;
    setButtonPress(null);
  }, [currentFrame]);
  // O onion de um quadro qualquer (o adiantamento desenha outro quadro com a mesma fórmula do mostrado).
  const onionFor = (frame: number) =>
    props.onion && (!editing || editing.layer === null) ? onionPlan(props.previewMode === 'outlines' ? outlinesTimeline(scene) : scene, frame, props.onion, library, props.multiFrame?.drawn) : null;
  const onionNow = useMemo(
    () => onionFor(currentFrame),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scene, currentFrame, props.onion, library, editing, props.multiFrame, props.previewMode],
  );
  const shownOf = (d: Doc) => stageShownDoc(d, currentFrame, { ...stageShownOptions(onionNow, props.multiFrame ?? null), button: buttonPress });
  const shownDoc = shownOf(doc);
  const shownScene = shownDoc.timelines[0]!;
  /** O elemento que recebe o ponteiro e dá o lugar do palco (toStage); o desenho sai no `paintRef`, do tamanho da vista. */
  const canvasRef = useRef<HTMLCanvasElement>(null);
  /** A tela do desenho, fixa sobre a área visível da vista, sem eventos: o que está fora do palco aparece com o Pasteboard ligado. */
  const paintRef = useRef<HTMLCanvasElement>(null);
  const pasteboardRef = useRef<HTMLDivElement>(null);
  /** A vista inteira com o lugar das barras (offsetWidth e offsetHeight: não muda quando uma barra aparece), medida pelo ResizeObserver. */
  const [outer, setOuter] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const pb = pasteboardRef.current;
    if (!pb) return;
    const update = () => setOuter((s) => (s.w === pb.offsetWidth && s.h === pb.offsetHeight ? s : { w: pb.offsetWidth, h: pb.offsetHeight }));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(pb);
    return () => observer.disconnect();
  }, []);
  /** A vista como o core a conta: o documento, o Pasteboard do documento e a vista inteira (px de tela). */
  // Com uma unidade física na régua o zoom vale 4/3 (tamanho real a 96 dpi); a escala de tela passa por screenScale.
  const unitScale = unitViewScale(rulerUnitOf(doc));
  const viewSpace = (): ViewSpace => ({ doc: { width: doc.width, height: doc.height }, pasteboard: props.pasteboard, outer: { width: outer.w, height: outer.h }, unitScale });
  const bars = scrollbarsAt(viewSpace(), zoom, props.fitInWindow);
  // O quadro pedido por um comando de vista (StageApi.setFrame): vale no layout depois de o zoom novo entrar no DOM, também quando o zoom não muda.
  const pendingFrame = useRef<ViewFrame | null>(null);
  const [frameTick, setFrameTick] = useState(0);
  const [scrollTick, setScrollTick] = useState(0);
  useLayoutEffect(() => {
    const frame = pendingFrame.current;
    const pb = pasteboardRef.current;
    if (!frame || !pb || outer.w === 0 || Math.abs(frame.zoom - zoom) > 1e-6) return;
    pendingFrame.current = null;
    const at = frameScroll(viewSpace(), frame, props.fitInWindow);
    pb.scrollLeft = at[0];
    pb.scrollTop = at[1];
    setScrollTick((t) => t + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frameTick, zoom, props.fitInWindow, props.pasteboard, outer.w, outer.h]);
  // A vista mudou de tamanho (Timeline, F4, janela), o documento mudou de tamanho (Modify > Document, Undo e Redo dele) ou o centerKey é novo (documento
  // novo ou aberto, entrar e sair de símbolo): o Fit in Window é refeito; sem ele o palco fica parado (a rolagem é só presa) ou, no centerKey novo,
  // centrado.
  const centeredFor = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (outer.w === 0 || outer.h === 0) return;
    const key = props.centerKey ?? '';
    const reset = centeredFor.current !== key;
    centeredFor.current = key;
    props.onViewCommand({ kind: reset ? 'reset' : 'refit' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outer.w, outer.h, doc.width, doc.height, props.centerKey]);
  // A unidade da régua mudou (o OK do Document Properties e o Desfazer dele): a vista de antes (a de um commit atrás: a rolagem de agora já é a do layout novo)
  // vira o comando unitScale, que mantém a escala de tela e o centro. Documento novo ou aberto (centerKey novo) é do 'reset', não deste.
  const unitSeen = useRef<{ key: string; unitScale: number; space: ViewSpace; zoom: number; fit: boolean; scroll: Point } | null>(null);
  const unitChange = useRef<{ space: ViewSpace; frame: ViewFrame } | null>(null);
  useLayoutEffect(() => {
    const pb = pasteboardRef.current;
    if (!pb || outer.w === 0 || outer.h === 0) return;
    const key = props.centerKey ?? '';
    const seen = unitSeen.current;
    if (seen && seen.key === key && Math.abs(seen.unitScale - unitScale) > 1e-9) {
      unitChange.current = { space: seen.space, frame: scrollFrame(seen.space, seen.zoom, seen.scroll, seen.fit) };
      props.onViewCommand({ kind: 'unitScale', unitScale });
      unitChange.current = null;
    }
    unitSeen.current = { key, unitScale, space: viewSpace(), zoom, fit: props.fitInWindow, scroll: [pb.scrollLeft, pb.scrollTop] };
  });
  const [drag, setDrag] = useState<Drag | null>(null);
  /** Seta de raio apertada no arraste da Rectangle: o sentido, o instante do keydown e os passos já somados. */
  const radiusArrow = useRef<{ dir: 1 | -1; downAt: number; applied: number } | null>(null);
  /** A guia arrastada (nova da régua ou uma existente, `index`); `at` = a posição da vista sob o mouse, null fora da vista (a guia nova não nasce, a existente sai). */
  const [guideDrag, setGuideDrag] = useState<{ direction: Guide['direction']; index: number | null; at: number | null } | null>(null);
  /** O marcador de shape hint arrastado com a Selection (o ponto já grudado) e o ponto de soltar mais recente. */
  const [hintDrag, setHintDrag] = useState<{ index: number; to: Point } | null>(null);
  const hintDragRef = useRef<{ index: number; to: Point } | null>(null);
  const selectionNow = useRef<StageSelection | null>(null);
  selectionNow.current = selection;
  // O ponto do último clique da Gradient Transform que achou um alvo (escolhe a pintura dentro de um Drawing Object e acha o grupo comum, que não
  // tem seleção). Estado de interface: some ao trocar de ferramenta, de quadro e num clique sem alvo; fora do Desfazer e do arquivo.
  const [gradientAt, setGradientAt] = useState<{ layer: number; frame: number; at: Point; tile?: BitmapTile } | null>(null);
  useEffect(() => setGradientAt(null), [activeTool, currentFrame]);
  // Lasso: o laço em andamento (o polígono sobrevive a soltar o botão) e o arraste da seleção. Os dois também ficam
  // em refs, que os eventos seguintes leem sem esperar o React redesenhar.
  const [lasso, setLasso] = useState<LassoGesture | null>(null);
  const lassoRef = useRef<LassoGesture | null>(null);
  const lassoMoveRef = useRef<Extract<Drag, { mode: 'lassoMove' }> | null>(null);
  // Pen: o caminho em construção (props.pen a cada render e atualizado na hora em cada evento, que não espera o React),
  // o id do próximo caminho e o mouse do elástico.
  const penRef = useRef<PlacedPen | null>(null);
  penRef.current = props.pen;
  const penIds = useRef(0);
  /** O último aperto da Pen (instante e posição de tela): o segundo, perto no tempo e no espaço, é o de um duplo clique. */
  const lastPenDown = useRef<PenPressMark | null>(null);
  /** O último aperto da Pen juntou o caminho à ponta de outro: o 2º aperto de um duplo clique não faz nada. */
  const penJoined = useRef(false);
  /** Quanto o Snap to Objects levou o aperto da Pen: o arraste de alças e o soltar andam o mesmo, para um clique sem mover não virar arraste. */
  const penShift = useRef<Point>([0, 0]);
  const [penHover, setPenHover] = useState<{ p: Point; shift: boolean } | null>(null);
  /**
   * O último ponto do mouse na janela, com os botões e o Alt e o Ctrl de então: trocar de ferramenta, a barra de espaço e o Alt ou o Ctrl apertados ou
   * soltos sem o mouse andar refazem o cursor ali (`refreshCursor`). Vem da janela, e não do canvas: o mouse pode ter parado sobre o palco vindo
   * por cima de um menu, que recebeu os movimentos.
   */
  const pointerRef = useRef<PointerNow | null>(null);
  useEffect(() => {
    const note = (e: globalThis.PointerEvent) => {
      pointerRef.current = { clientX: e.clientX, clientY: e.clientY, buttons: e.buttons, alt: e.altKey, ctrl: e.ctrlKey };
    };
    // O aperto entra porque o clique sem movimento antes (o roteiro e2e, um toque) também deixa o mouse parado num ponto.
    const noteKey = (e: KeyboardEvent) => {
      const at = pointerRef.current;
      if (at) pointerRef.current = { ...at, alt: e.altKey, ctrl: e.ctrlKey };
    };
    const options = { capture: true, passive: true };
    window.addEventListener('pointermove', note, options);
    window.addEventListener('pointerdown', note, options);
    window.addEventListener('pointerup', note, options);
    window.addEventListener('keydown', noteKey, options);
    window.addEventListener('keyup', noteKey, options);
    return () => {
      window.removeEventListener('pointermove', note, options);
      window.removeEventListener('pointerdown', note, options);
      window.removeEventListener('pointerup', note, options);
      window.removeEventListener('keydown', noteKey, options);
      window.removeEventListener('keyup', noteKey, options);
    };
  }, []);
  /** Quem fica com o gesto do mouse (a ferramenta ou a rolagem do botão do meio) e o gesto da vista em curso; fora da ferramenta ativa, que a barra de espaço troca. */
  const pressRef = useRef<StagePressState>('idle');
  const panRef = useRef<(ViewPan & { pointerId: number }) | null>(null);
  const [panning, setPanning] = useState(false);
  const lassoOverlayRef = useRef<HTMLCanvasElement>(null);
  const lassoInvertedRef = useRef<HTMLCanvasElement>(null);
  /** Os menus da barra de edição: Edit Scene (a cena) e Edit Symbols (os símbolos, com a marca no editado). */
  const [barMenu, setBarMenu] = useState<'scene' | 'symbols' | null>(null);
  useEffect(() => {
    if (!barMenu) return;
    const close = (e: globalThis.PointerEvent) => {
      if (!(e.target instanceof HTMLElement) || !e.target.closest('.edit-bar-menu, .edit-bar-menu-button')) setBarMenu(null);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setBarMenu(null);
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', esc);
    };
  }, [barMenu]);
  const scale = screenScale(zoom, unitScale);
  const width = doc.width * scale;
  const height = doc.height * scale;
  // A transição de entrar e sair da edição no lugar: o retrato do palco de origem e o retângulo pontilhado por cima; acaba se o zoom, a rolagem, o tamanho da vista ou o centerKey mudam.
  const transition = useEditTransition({ paint: paintRef, pasteboard: pasteboardRef, stage: canvasRef, scale, viewKey: `${scale}:${scrollTick}:${outer.w}x${outer.h}:${props.centerKey ?? ''}` });
  // Edit > Preferences > Drawing: o Click accuracy dá a tolerância do clique e o alcance da Subselection; o Connect lines e o Click accuracy dão as
  // distâncias do snap (as de fábrica do original com as listas em Normal). A regra de cada lista é de core.
  const clickPx = clickTolerancePx(props.prefs.drawing.clickAccuracy);
  const SNAP_DISTANCES = snapDistancesFor(props.prefs.drawing);
  const tolerance = clickPx / scale;
  // Rectangle e Oval: o Alt do centro e o limite do arraste pequeno; só a Rectangle tem os raios, só a Oval tem os ângulos. A Line segue como antes.
  const drawOptions = (radiusDelta: number, alt: boolean) =>
    activeTool === 'rectangle'
      ? { radii: nudgeCornerRadii(props.rectangleOptions, radiusDelta).radii, alt, mouse: true }
      : activeTool === 'oval'
        ? { oval: props.ovalOptions, alt, mouse: true }
        : {};
  const preview = drag?.mode === 'draw' ? shapeFromDrag(activeTool, drag.start, drag.end, drag.shift, drawStyle, drawOptions(drag.radiusDelta, drag.alt)) : null;
  /** O arraste de remodelar já passado do limite (a prévia dele); null nos outros arrastes, para a camada invertida não se refazer à toa. */
  const reshaping = drag?.mode === 'press' && drag.moved ? drag : null;
  // Snap to Objects e Snap Align: as medidas são de tela, então o raio no desenho é a distância × `snapPixel`. Os alvos são montados no aperto de
  // cada gesto (o documento não muda durante o arraste) e guardados no `Drag`; a regra inteira é de core/snap.ts.
  const snapPixel = 1 / scale;
  // O Snap to Guides: as guias do dono com o raio da precisão da janela Edit Guides; vale sem o Snap to Objects e vence os alvos dele (guideFirst).
  const guideSnap = props.guides.snapOf(snapPixel);
  const objectsOn = props.snap.snapToObjects;
  // Snap to Grid (do documento, vale com a grade escondida) e Snap to Pixels (do programa, o offset segue o traço atual). A grade fica nas coordenadas do palco:
  // na edição de símbolo o canto dele está em −offset. O que gruda um ponto é a prioridade de core/snap.ts (snapPointWith).
  const gridSnap = gridSnapOf(props.grid.settings, [-viewOffset[0], -viewOffset[1]], snapPixel);
  const pixelSnap: PixelSnap | null = props.grid.pixels ? { offset: pixelSnapOffset(drawStyle.stroke) } : null;
  const pointSnaps: PointSnaps = { ...(guideSnap ? { guides: guideSnap } : {}), ...(gridSnap ? { grid: gridSnap } : {}), ...(pixelSnap ? { pixels: pixelSnap } : {}) };
  /** Algum snap de ponto além dos alvos dos objetos está ligado (as condições de "não há o que montar"). */
  const pointSnapOn = !!guideSnap || !!gridSnap || !!pixelSnap;
  // As réguas. `viewAt` = onde o palco começa na tela a partir do canto de cima à esquerda da vista (a rolagem e o centro entram aqui): com ele o zero e as
  // bordas da caixa arrastada caem nas réguas. Medido depois de cada layout (só com réguas), sem refazer nada quando não mudou.
  const rulersOn = props.guides.rulers;
  const [viewAt, setViewAt] = useState<Point | null>(null);
  useLayoutEffect(() => {
    if (!rulersOn) return;
    const pb = pasteboardRef.current;
    const stageEl = canvasRef.current;
    if (!pb || !stageEl) return;
    const pr = pb.getBoundingClientRect();
    const cr = stageEl.getBoundingClientRect();
    const next: Point = [cr.left - pr.left - pb.clientLeft, cr.top - pr.top - pb.clientTop];
    setViewAt((prev) => (prev && prev[0] === next[0] && prev[1] === next[1] ? prev : next));
  });
  const [viewOx, viewOy] = viewOffset;
  const rulerZero: Point | null = viewAt ? [viewAt[0] + (props.guides.origin[0] + viewOx) * scale, viewAt[1] + (props.guides.origin[1] + viewOy) * scale] : null;
  /** As bordas da caixa que o mover arrasta (sem o traço), em px de tela a partir do canto da vista: as linhas invertidas das réguas. */
  const rulerLines = (() => {
    if (!rulersOn || !viewAt || drag?.mode !== 'move' || drag.multi || (drag.offset[0] === 0 && drag.offset[1] === 0)) return null;
    const box = selectionBox(drag.origin.content, drag.origin.sel);
    if (!box) return null;
    const x = (v: number) => viewAt[0] + (v + drag.offset[0] + viewOx) * scale;
    const y = (v: number) => viewAt[1] + (v + drag.offset[1] + viewOy) * scale;
    return { x: [x(box.minX), x(box.maxX)] as const, y: [y(box.minY), y(box.maxY)] as const };
  })();
  /** Os alvos do que o palco mostra no quadro atual (na edição no lugar, só o conteúdo do grupo editado). */
  const targetsFor = (d: Doc, opts: StageSnapOptions): SnapTargets => stageSnapTargets(d, currentFrame, editing?.layer ?? null, opts);
  const drawSnapFor = (d: Doc): DrawSnap | null => {
    if (!objectsOn && !pointSnapOn) return null;
    return {
      targets: objectsOn ? targetsFor(d, { selection, includeSelection: true }) : NO_SNAP_TARGETS,
      distances: SNAP_DISTANCES,
      pixel: snapPixel,
      ...(objectsOn ? {} : { objects: false as const }),
      ...(guideSnap ? { guides: guideSnap } : {}),
      ...(gridSnap ? { grid: gridSnap } : {}),
      ...(pixelSnap ? { pixels: pixelSnap } : {}),
    };
  };
  /** O círculo de snap e as linhas do Snap Align do arraste de agora, para a camada invertida (referências estáveis entre os movimentos parados). */
  const snapRing = drag && 'envelope' in drag && drag.envelope?.ring ? drag.envelope.ring : drag && 'ring' in drag ? drag.ring : null;
  const snapGuides = drag?.mode === 'move' ? drag.guides : null;
  /** Sobe quando um bitmap termina de decodificar (o palco desenha de novo). */
  const bitmapTick = useBitmapTick();
  /** Sobe quando chega um quadro de vídeo que o desenho não teve. */
  // O palco e o adiantamento dos quadros em ocioso seguram, cada um, os quadros de vídeo do próprio desenho.
  const video = useVideoViewer('stage');
  const videoAhead = useVideoViewer('ahead');
  /** Sobe quando um arquivo de fonte chega ou o mapeamento muda (o palco desenha o texto de novo). */
  const fontTick = useFontTick();
  /** Sobe quando a chave de teste do caminho guardado e do pulo troca (o palco desenha de novo). */
  const drawCacheTick = useDrawCacheTick();
  /** Sobem com a chave de teste do cache de quadros (liga/desliga e redesenhar); entram na chave e não na do cache. */
  const frameCacheTick = useFrameCacheTick();
  const frameRedrawTick = useFrameRedrawTick();
  /** O relógio de uso do cache quando a reprodução começou (a rodada dela); null fora da reprodução. */
  const playSince = useRef<number | null>(null);
  useEffect(() => {
    patchPrefetchGate({ playing: props.playing });
  }, [props.playing]);
  useEffect(() => {
    const el = paintRef.current;
    return () => clearPrefetchSource(el);
  }, []);
  /** O texto em composição (IME), sublinhado no cursor e fora do documento; entra ao confirmar. */
  const [composing, setComposing] = useState('');
  const sinkRef = useRef<HTMLTextAreaElement>(null);

  // O desenho vai numa tela do tamanho da vista (fixa sobre a área visível, como as camadas do laço): o palco no lugar dele, o conteúdo fora do palco
  // também (Pasteboard ligado) e, com o Pasteboard desligado, o cinza em volta e o corte pelo palco. Layout effect: a rolagem que o comando de vista põe (acima) e o
  // desenho novo saem no mesmo quadro.
  // O desenho do documento é guardado numa imagem (`shot`) e um quadro em que só um auxílio mudou copia a imagem e desenha os auxílios por cima
  // (`paintAids`). Num gesto em que só a seleção anda, o que está parado vira imagens uma vez por gesto e cada quadro só copia a de baixo, desenha o que
  // anda e compõe a de cima. A regra do que anda é de core/stillPlan.ts; aqui só se desenha. A chave de teste (`stageLayersOn`) volta ao caminho de antes.
  const stagePaintTick = useStagePaintTick();
  const dprNow = useDevicePixelRatio();
  const paintMemo = useRef<PaintMemo | null>(null);
  /** O documento do último efeito de desenho (o tempo do desenho com documento novo vai para a sonda). */
  const lastPaintedDoc = useRef<Doc | null>(null);
  const viewId = useRef(0);
  if (viewId.current === 0) viewId.current = nextViewId++;
  const belowSlot = `below|${props.frameCacheOwner}|${viewId.current}`;
  useEffect(() => () => dropBelow(belowSlot), [belowSlot]);
  useLayoutEffect(() => {
    const paint = paintRef.current;
    const pb = pasteboardRef.current;
    const stageEl = canvasRef.current;
    const canvasCtx = paint?.getContext('2d');
    if (!paint || !pb || !stageEl || !canvasCtx) return;
    const effectStart = performance.now();
    // Este desenho é o do palco: a caixa pontilhada do Dynamic e do Input aparece (só autoria).
    const endTextAuthoring = beginTextAuthoring();
    // E os bitmaps sem suavização saem pela regra do original no palco (a escala dele, não a do canvas).
    const endSampling = beginStageSampling();
    const endHatch = beginHatchLibrary(doc.library);
    const endVideo = beginVideoMedia(videoMedia);
    // O que o desenho pedir de vídeo: com um quadro faltando, a imagem feita agora não é guardada.
    const videoDraw = beginVideoDraw();
    // A tela atual de um documento de telas tem outra conta de posição (as translações das telas, a escala exata e o buffer do filtro no pixel inteiro); a edição no lugar fica na do palco comum.
    const screenChain = props.screen && !editing ? props.screen.sampling : null;
    const endScreenSampling = beginScreenSampling(screenChain);
    // Só o desenho do palco pula o que está inteiro fora da tela do contexto.
    const endCull = beginStageCull();
    // A camada mascarada é desenhada numa tela à parte (paintLayers): `ctx` é o contexto em que drawLayer e highlightElement desenham agora.
    let ctx: CanvasRenderingContext2D = canvasCtx;
    const dpr = window.devicePixelRatio || 1;
    const pixel = 1 / (scale * dpr);
    const pr = pb.getBoundingClientRect();
    const cr = stageEl.getBoundingClientRect();
    paint.style.left = `${pr.left + pb.clientLeft}px`;
    paint.style.top = `${pr.top + pb.clientTop}px`;
    paint.style.width = `${pb.clientWidth}px`;
    paint.style.height = `${pb.clientHeight}px`;
    const cw = Math.max(1, Math.round(pb.clientWidth * dpr));
    const ch = Math.max(1, Math.round(pb.clientHeight * dpr));
    sizeCanvas(paint, cw, ch);
    // Onde o palco começa na tela, em pixels de dispositivo inteiros (como o canvas de antes, o desenho do palco não fica entre pixels).
    const stageX = Math.round((cr.left - pr.left - pb.clientLeft) * dpr);
    const stageY = Math.round((cr.top - pr.top - pb.clientTop) * dpr);
    // O palco em pixels inteiros de dispositivo; o fundo é pintado exatamente nele, sem a matriz de zoom (no zoom fracionário ela deixaria uma coluna e uma linha de antialias).
    const box = stageDeviceBox(stageX, stageY, width, height, dpr);
    const offset: Point = viewOffset;
    /** A pilha em que o documento (a partir das camadas) e os auxílios se desenham: transformação do palco, recorte sem Pasteboard e a translação da edição. */
    const openPile = (c: CanvasRenderingContext2D) => {
      c.setTransform(scale * dpr, 0, 0, scale * dpr, stageX, stageY);
      c.save();
      if (!props.pasteboard) {
        c.beginPath();
        c.rect(0, 0, doc.width, doc.height);
        c.clip();
      }
      c.save();
      c.translate(offset[0], offset[1]);
    };

    /** Para a medida da borda no e2e (ação expectStageBorder): onde o palco foi pintado, em pixels de dispositivo da .stage-paint, e com que fundo. */
    const writeStageDataset = () => {
      paint.dataset.stageBox = `${box.x} ${box.y} ${box.w} ${box.h}`;
      paint.dataset.stageBackground = doc.backgroundColor;
      paint.dataset.stageSize = `${box.w} ${box.h}`;
    };

    // ---- o cache de quadros ----
    // Só o quadro em que nada do que se desenha depende da seleção ou de um gesto lê e grava imagem. Os auxílios vão por cima (paintAids) e ficam fora da imagem e da chave.
    const cacheOn = frameCacheOn();
    if (props.playing) playSince.current ??= frameCache().now();
    else playSince.current = null;
    const cacheable =
      cacheOn &&
      frameCacheable({ selection: selection !== null, drag: drag !== null, buttonPress: buttonPress !== null, multiFrame: !!props.multiFrame, textSession: !!props.text?.session || composing !== '', guideDrag: guideDrag !== null });
    const editKey: EditKeyInput | null = editing
      ? { layer: editing.layer, offset: editing.offset, isolated: editing.isolated, registration: editing.registration, parts: [editing.backdrop.below, editing.backdrop.above, editing.outer.below, editing.outer.above] }
      : null;
    const keyView = {
      owner: props.frameCacheOwner,
      doc,
      scene: props.scenes ? props.scenes.findIndex((entry) => entry.checked) : -1,
      view: { cw, ch, stageX, stageY, scale, dpr, pasteboard: props.pasteboard },
      onion: props.onion,
      previewMode: props.previewMode as string,
      editing: editKey,
      extra: [
        zoom, JSON.stringify(props.grid.settings), props.grid.over, props.grid.pixels, JSON.stringify(props.guides.settings), JSON.stringify(props.guides.placed), objectId(props.prefs),
        bitmapTick, fontTick, drawCacheTick, stagePaintTick, uiTheme, props.screen ? objectId(props.screen) : 0,
      ],
    };
    const cacheKeyOf = (frame: number) => frameCacheKey({ ...keyView, frame });

    // ---- a decisão do quadro ----
    // Com o fundo das telas o desenho não vai pelo quadro parado (os planos não conhecem o fundo): sempre inteiro (e o cache de quadros leva o fundo na chave).
    const screenBackdrop = props.screen && (props.screen.backdrop.below.length > 0 || props.screen.backdrop.above.length > 0) ? props.screen.backdrop : null;
    const stillOn = stageLayersOn() && !screenBackdrop;
    const copying0 = drag?.mode === 'move' && drag.copy ? drag : null;
    const frameNow: StillFrame = { doc, frame: currentFrame, selection, copy: !!copying0, ...(copying0 ? { copyOffset: copying0.offset } : {}), onion: onionNow !== null };
    const ghostBase = drag?.mode === 'transform' && SHOWS_ORIGINAL_WHILE_DRAGGING.has(drag.gesture.zone.kind) ? drag.gesture.base : null;
    const keyNow: readonly unknown[] = [
      props.pasteboard, props.previewMode, props.hideEdges, scrollTick, outer.w, outer.h, bars.horizontal, bars.vertical, currentFrame, width, height, scale, zoom, dpr, cw, ch, stageX, stageY,
      activeTool, props.onion, guideDrag?.index ?? null, guideDrag !== null, ghostBase, buttonPress, video.tick, bitmapTick, fontTick, drawCacheTick, stagePaintTick, frameCacheTick, frameRedrawTick,
      props.prefs, props.grid.settings, props.grid.over, props.grid.pixels, props.guides.settings, JSON.stringify(props.guides.placed), uiTheme,
      // O arraste vai por último: o quadro de edição compara a chave sem ele (ao soltar o Brush o arraste some no quadro em que o documento muda).
      drag !== null,
    ];
    /** A chave da vista sem a entrada do arraste. */
    const viewKeyOf = (k: readonly unknown[]): readonly unknown[] => k.slice(0, -1);
    const memo = paintMemo.current;
    let decision: 'aids' | 'move' | 'build' | 'full' | 'cached' | 'edit' = 'full';
    let plan: StillPlan | null = null;
    let nextPlan: StillPlan | null = null;
    const shotKept = peekStillCanvas('shot');
    if (stillOn && memo && sameKey(memo.key, keyNow) && sameMulti(memo.multi, props.multiFrame) && sameEditingView(memo.editing, editing)) {
      if (memo.shotValid && memo.shotState && shotKept && shotKept.width === cw && shotKept.height === ch && sameStill(memo.frame, frameNow)) decision = 'aids';
      else if (props.previewMode !== 'outlines') {
        const built = memo.build;
        const keep = built && stillPlan(built.base, frameNow);
        if (built && keep && samePlan(keep, built.plan)) {
          decision = 'move';
          plan = keep;
        } else {
          nextPlan = stillPlan(memo.frame, frameNow);
          if (nextPlan && memo.plan && samePlan(nextPlan, memo.plan)) {
            if (frameReadsBackdrop(doc, currentFrame)) countFallback('blend');
            else {
              decision = 'build';
              plan = nextPlan;
            }
          }
        }
      }
    }

    // O quadro que ia ser desenhado inteiro e está no cache vira cópia da imagem guardada.
    let cachedImage: FrameImage | undefined;
    if (decision === 'full' && cacheable) {
      cachedImage = frameCache().get(cacheKeyOf(currentFrame));
      if (cachedImage) decision = 'cached';
      else countFrameCache('misses');
    }

    // ---- o quadro de edição ----
    // Só a camada atual e as de cima, só na região que a edição mudou, sobre o desenho do quadro anterior (fora da região) e a imagem de baixo (dentro dela).
    const editingLayer = editing && editing.layer !== null ? editing.layer : null;
    const belowLayer = editingLayer ?? props.selectedLayer;
    const nowSide: EditFrameSide = {
      frame: currentFrame, selection: selection !== null, copy: !!copying0, ghost: ghostBase !== null, multiFrame: !!props.multiFrame,
      outlines: props.previewMode === 'outlines', textSession: !!props.text?.session || composing !== '', playing: props.playing,
    };
    /** A imagem de baixo guardada vale para a camada, o quadro, a vista, a edição no lugar e o documento de agora (e passa a valer com ele). */
    const belowValid = (): BelowRecord | undefined => {
      const rec = peekBelow(belowSlot);
      if (!rec || rec.layer !== belowLayer || rec.frame !== currentFrame || !sameKey(rec.key, viewKeyOf(keyNow)) || !sameEditingView(rec.editing as StageEditing | null, editing)) return undefined;
      if (!belowStill(rec.doc as Doc, doc, belowLayer, { only: editingLayer !== null })) return undefined;
      rec.doc = doc;
      return rec;
    };
    let editPlan: { readonly below: BelowRecord; readonly region: ReturnType<typeof deviceRegion> } | null = null;
    if (decision === 'full' && stillOn && memo && memo.frame.doc !== doc) {
      if (!memo.shotValid || !memo.shotState || !shotKept || shotKept.width !== cw || shotKept.height !== ch || !editFrameReady(memo.side, nowSide)) countEditMiss('frame');
      else if (!sameKey(viewKeyOf(memo.key), viewKeyOf(keyNow)) || !sameMulti(memo.multi, props.multiFrame) || !sameEditingView(memo.editing, editing)) countEditMiss('view');
      else {
        const rec = belowValid();
        if (!rec) countEditMiss('below');
        else {
          const e = singleLayerEdit(memo.frame.doc, doc, currentFrame, { onion: onionNow !== null, ...(editingLayer !== null ? { only: editingLayer } : {}) });
          if (!e || e.layer > belowLayer) countEditMiss('change');
          else {
            // A transformação em que a camada é desenhada: a do palco com a translação da edição no lugar.
            const k = scale * dpr;
            const shownKeyframe = (t: Timeline) => (t.layers[e.layer] ? keyframeAt(t.layers[e.layer]!, currentFrame) : undefined);
            const box = editRegion(e.before, e.after, pixel, { shownBefore: shownKeyframe(memo.shown), shownAfter: shownKeyframe(shownScene), layoutOf: textLayoutOf });
            const region = e.visible ? deviceRegion(box, { a: k, b: 0, c: 0, d: k, tx: stageX + offset[0] * k, ty: stageY + offset[1] * k }, cw, ch) : null;
            editPlan = { below: rec, region };
            decision = 'edit';
          }
        }
      }
    }
    /** A foto da imagem de baixo no desenho inteiro: só quando ela não existe ainda para esta camada e o quadro é "limpo" (sem seleção, gesto nem reprodução). */
    const belowSnapshot = stillOn && decision === 'full' && editFrameReady(nowSide, nowSide) && !belowValid() && (editingLayer !== null || stillSplit(shownScene, belowLayer) !== null);

    // ---- o documento ----
    // O Outlines desenha toda camada em contorno (só no desenho; os cliques seguem a cena de verdade); o Hide Edges só pula os destaques da seleção.
    const drawnScene = props.previewMode === 'outlines' ? outlinesTimeline(shownScene) : shownScene;
    const env: FramePaintEnv = { frame: currentFrame, scene: drawnScene, onion: onionNow, canvas: paint, visible: true, check: null };
    const hideEdges = props.hideEdges;
    // O que o desenho do documento faz a cada pedaço: 'full' desenha tudo direto (o caminho de antes), 'build' desenha tudo e guarda o que está parado em imagens,
    // 'move' só desenha o que anda em cima da imagem de baixo (as outras imagens entram onde o 'build' viu a corrida parada acabar).
    let mode: 'full' | 'build' | 'move' | 'edit' | 'below' = 'full';
    let cur: CanvasRenderingContext2D = canvasCtx;
    let runs: RunState = RUNS_START;
    let abandoned = false;
    let order = new Map<string, number>();
    let stateAt = new Map<number, CtxState>();
    let composited = 0;
    let moveRec: StillBuild | null = null;
    let planLayers: ReadonlySet<number> = new Set();
    // Texto no que se desenha depois do que anda (ou no fundo de cima da edição no lugar): o texto mistura canal a canal com o que está embaixo, o que uma imagem transparente
    // não guarda (sairia uma caixa branca). Cada imagem parada de cima (a partir da 1) é desenhada então em par, sobre branco e sobre preto, e composta pela conta exata.
    const pairsWanted =
      decision === 'build' && (textAbove(frameNow.doc, plan!) || (editing !== null && [...editing.backdrop.above, ...editing.outer.above].some((c) => drawsText(c.elements, doc.library ?? []))));
    /** A construção em curso desenha as imagens paradas em par. */
    let pairing = false;
    const stillPlanNow = (): StillPlan => plan!;
    /** Troca a imagem em que se desenha: o estado do contexto (que os desenhos seguintes herdam) vai junto. */
    const switchTo = (next: CanvasRenderingContext2D) => {
      const follow = ctx === cur;
      applyCtxState(next, captureCtxState(cur));
      cur = next;
      if (follow) ctx = next;
    };
    const pieceKey = (p: StillPiece) => `${p.kind}:${p.layer}:${p.at}:${p.index ?? ''}`;
    const peekImage = (k: number): HTMLCanvasElement => peekStillCanvas(`still${k}` as StillRole)!;
    const peekBlack = (k: number): HTMLCanvasElement => peekStillCanvas(`black${k}` as StillRole)!;
    /** Compõe no visível a imagem parada `k` (a partir da 1): a transparente, ou o par (multiplicador e preto) com `pair`. */
    const composeStill = (k: number, pair: boolean) => {
      if (pair) compositePair(canvasCtx, peekImage(k), peekBlack(k));
      else compositeCanvas(canvasCtx, peekImage(k));
    };
    /** Vai desenhar algo parado: se o último pedaço andou, abre a imagem parada seguinte (passou do máximo: segue direto no visível e a construção cai). */
    const enterStatic = () => {
      if (mode !== 'build' || abandoned || !runs.moving) return;
      const next = stepRuns(runs, false);
      if (next.overflow) {
        abandoned = true;
        return;
      }
      runs = next;
      const k = runs.images - 1;
      const c = stillCanvas(`still${k}` as StillRole, cw, ch).getContext('2d')!;
      if (pairing) {
        // O par: a mesma pilha desenhada na imagem sobre branco (c) e na sobre preto, de uma vez.
        const black = stillCanvas(`black${k}` as StillRole, cw, ch).getContext('2d')!;
        openPair(c, black);
        openPile(c);
        openPile(black);
        switchTo(teeContext(c, black));
      } else {
        openPile(c);
        switchTo(c);
      }
    };
    /** Fecha a imagem parada `k` que ficou aberta (a construção chegou a um pedaço que anda ou ao fim) e a compõe no visível. */
    const closeStatic = (k: number) => {
      switchTo(canvasCtx);
      if (pairing) closePair(peekImage(k).getContext('2d')!, peekBlack(k));
      composeStill(k, pairing);
    };
    /** Vai desenhar um pedaço que anda: a imagem parada em aberto entra no visível (a de antes de todos é cópia do que já foi desenhado). */
    const enterMoving = (key: string) => {
      if (mode !== 'build' || abandoned) return;
      if (!runs.moving) {
        if (runs.mRun < 0) copyCanvas(stillCanvas('still0', cw, ch).getContext('2d')!, paint);
        else closeStatic(runs.images - 1);
        runs = stepRuns(runs, true);
        stateAt.set(runs.images - 1, captureCtxState(canvasCtx));
      }
      order.set(key, runs.images - 1);
    };
    /** Quadro de mover: compõe as imagens paradas que vêm antes do pedaço que anda, e leva o estado de onde a corrida começou. */
    const flushTo = (need: number) => {
      if (composited >= need) return;
      while (composited < need) {
        composited++;
        composeStill(composited, moveRec!.pairs);
      }
      const state = moveRec!.stateAt.get(need);
      if (state) applyCtxState(canvasCtx, state);
    };
    /**
     * O desenho chegou à camada atual. No pintor ocioso ('below') é o fim do trabalho; no desenho inteiro da vista o palco, como está agora (o fundo, a grade e as camadas de
     * baixo), vira a imagem de baixo, se ela ainda não existe para esta camada.
     */
    const atBelow = () => {
      if (mode === 'below') throw new BelowStop();
      if (mode !== 'full' || !env.visible || !belowSnapshot || videoDraw.missing()) return;
      if (storeBelow(belowSlot, props.frameCacheOwner, paint, captureCtxState(canvasCtx), { layer: belowLayer, frame: currentFrame, doc, key: viewKeyOf(keyNow), editing })) countStagePaint('belowBuilds');
    };
    const gate = {
      /** O desenho do documento inteiro (fundo, grade, camadas que não andam...) acontece neste quadro. */
      get statics() {
        return mode !== 'move' && mode !== 'edit';
      },
      get mode() {
        return mode;
      },
      /** Antes de desenhar a camada `i`: uma camada que não anda é desenho parado. */
      layer(i: number) {
        env.check?.();
        if (i === belowLayer) atBelow();
        if (mode === 'build' && !planLayers.has(i)) enterStatic();
      },
      /** Antes de desenhar algo parado que não é um pedaço (onion, quadro de tween, destaques de fora): no quadro de mover isso não existe. */
      still() {
        env.check?.();
        if (mode === 'move') throw new StillAbort();
        if (mode === 'build') {
          const follow = ctx === cur;
          enterStatic();
          if (follow) ctx = cur;
        }
      },
      piece(p: StillPiece, draw: () => void) {
        // Só a construção e o mover têm plano: o desenho inteiro, o de edição e o da imagem de baixo (pintor ocioso, sem plano) desenham o pedaço direto.
        if (mode !== 'build' && mode !== 'move') return draw();
        const moves = pieceMoves(stillPlanNow(), p);
        if (mode === 'move') {
          if (!moves) return;
          const need = moveRec!.order.get(pieceKey(p));
          if (need === undefined) throw new StillAbort();
          flushTo(need);
          return draw();
        }
        const follow = ctx === cur;
        if (moves) enterMoving(pieceKey(p));
        else enterStatic();
        if (follow) ctx = cur;
        draw();
      },
    };
    // A grade e a grade de pixels (só no palco, 1 px de tela, na cor da grade do documento): atrás do desenho, ou por cima com Show over objects. A grade
    // de pixels (a partir de 400%, só com o Snap to Pixels) é de baixo sempre. Não são alvo de clique nem saem na exportação (não são do documento desenhado).
    const drawGrid = () => {
      const k = scale * dpr;
      const visible = { minX: -stageX / k, minY: -stageY / k, maxX: (env.canvas.width - stageX) / k, maxY: (env.canvas.height - stageY) / k };
      const stage = { width: doc.width, height: doc.height };
      const strokeLines = (l: { readonly vertical: readonly number[]; readonly horizontal: readonly number[] }, color: string) => {
        ctx.fillStyle = color;
        // As linhas vão até a borda pintada do palco (round(tamanho × k)), não até o tamanho decimal: sem meio pixel no pasteboard.
        const paint = stagePaintSize(box, k);
        for (const x of l.vertical) ctx.fillRect(Math.round(x / pixel) * pixel, 0, pixel, paint.height);
        for (const y of l.horizontal) ctx.fillRect(0, Math.round(y / pixel) * pixel, paint.width, pixel);
      };
      const color = props.grid.settings.color;
      if (showsPixelGrid(zoom, props.grid.pixels)) strokeLines(pixelGridLines(stage, visible), color);
      if (props.grid.settings.show && !props.grid.over) strokeLines(gridLines(props.grid.settings, stage, visible), color);
    };
    /**
     * A seleção desta camada e deste quadro com destaque: a `unmarked` (depois de F6 que leva o cursor a um keyframe novo, ao entrar num grupo
     * no meio de um trecho) vale para tudo, mas não se desenha com pontinhos, traço grosso nem caixa de grupo.
     */
    const marking = (i: number, at = env.frame) => (selection && !selection.unmarked ? partOn(selection, i, at) : null);
    /**
     * O destaque de um elemento selecionado, logo depois dele na pilha: a caixa de 1 px de um grupo ou Drawing Object, ou o quadrilátero, a cruz
     * e o círculo de uma instância; com a Free Transform ativa a instância mostra a caixa dela, sem o destaque azul (a cruz cobriria a alça).
     */
    const highlightElement = (element: GroupElement, layerOutline: string) => {
      if (hideEdges) return;
      const hiColor = stageHighlightColor(element, props.prefs, layerOutline);
      // O bitmap é como uma instância, mas o destaque é só o retângulo azul de 1 px (sem cruz nem círculo).
      if (element.bitmap) {
        if (activeTool !== 'freeTransform') drawBitmapHighlight(ctx, element, hiColor, pixel);
        return;
      }
      // O vídeo embutido também: o mesmo retângulo azul de 1 px.
      if (element.video) {
        if (activeTool !== 'freeTransform') drawVideoHighlight(ctx, element, hiColor, pixel);
        return;
      }
      // O texto também: o retângulo azul de 1 px com um quadrado de 5 × 5 em cada canto (sem destaque com a Free Transform ligada, como o bitmap).
      if (element.text) {
        if (activeTool !== 'freeTransform') drawTextHighlight(ctx, element, hiColor, pixel);
        return;
      }
      if (isInstance(element)) {
        const marks = activeTool === 'freeTransform' ? null : instanceMarks(element);
        if (marks) drawInstanceHighlight(ctx, marks, pixel, hiColor);
        return;
      }
      const box = groupBounds(element);
      if (box) drawGroupHighlight(ctx, box, hiColor, pixel);
    };
    /** Os elementos que o quadro de mover visita na camada: os que o plano lista e onde a prévia do Alt entra. */
    const moveIndices = (i: number, at: number, copying: ReturnType<typeof copyPreview> | null, count: number): number[] => {
      const part = stillPlanNow().parts.find((p) => p.layer === i && p.at === at);
      const set = new Set<number>(part?.elements ?? []);
      for (const c of copying?.elements ?? []) set.add(c.after);
      return [...set].filter((n) => n >= 0 && n < count).sort((a, b) => a - b);
    };
    /** Uma camada: o desenho solto (ou a seleção levantada), os grupos por cima e o destaque dos grupos selecionados. Cada pedaço passa pelo `gate`. */
    // `at` = o keyFrameId de outro keyframe que o Edit Multiple Frames desenha (opaco, o conteúdo guardado: sem quadro interpolado nem prévia de cópia).
    const drawLayer = (i: number, at = env.frame) => {
      const layer = env.scene.layers[i]!;
      if (!layer.visible) return;
      // Num quadro interpolado a camada desenha a forma do tween (sem seleção nem destaque) e, com o tween quebrado, nada.
      // O quadro do meio de uma guiada anda pelo caminho da guia.
      const shown = at === env.frame ? shownFrameAt(layer, env.frame, guideLayerOf(env.scene, i)) : keyframeAt(layer, at);
      if (!shown) return;
      if (isTweenFrame(shown)) {
        gate.still();
        if (layer.outline) drawTweenOutline(ctx, shown, frameOutlineColor(layer, env.frame), pixel);
        else drawTweenFrame(ctx, shown, pixel);
        return;
      }
      const key = keyframeAt(layer, at)!;
      // O quadro do meio de um Classic Tween (o interpolado, ou a partida parada se quebrado) é um conteúdo à parte: desenhado, sem seleção nem destaque.
      if (shown !== key) {
        gate.still();
        drawShown(ctx, shown, pixel, layer.outline ? frameOutlineColor(layer, env.frame) : undefined);
        return;
      }
      // Camada em contorno: cada aresta vira uma linha de 1 px na cor da camada com vermelho e azul trocados; o que está selecionado, uma
      // linha de ~3 px na cor verdadeira com os pontinhos da seleção só na linha do meio (drawOutlineSelection); nenhum preenchimento.
      if (layer.outline) {
        gate.still();
        let pastedOutline: (() => void) | null = null as (() => void) | null;
        const line = outlineDrawColor(layer.outlineColor);
        const here = marking(i, at);
        if (here) {
          const floating = floatingAtOffset(here.lifted);
          drawOutline(ctx, here.lifted.rest, line, pixel);
          // A cópia de um Paste fica por cima dos elementos da camada, como a camada normal.
          // Hide Edges: o destaque (a linha grossa e os pontinhos) some e a seleção fica como as outras linhas da camada.
          const outlineSelection = () => (hideEdges ? drawOutline(ctx, floating, line, pixel) : drawOutlineSelection(ctx, floating, layer.outlineColor, pixel, !PLAIN_SELECTION_TOOLS.has(activeTool)));
          if (here.lifted.pasted) pastedOutline = outlineSelection;
          else outlineSelection();
        } else drawOutline(ctx, key.shape, line, pixel);
        const picked = here && activeTool !== 'subselection' ? new Set(here.groups ?? []) : undefined;
        key.elements.forEach((group, index) => {
          drawElementsOutline(ctx, [group], line, pixel);
          if (picked?.has(index)) highlightElement(group, layer.outlineColor);
        });
        pastedOutline?.();
        return;
      }
      // Com a seleção em várias camadas cada camada tem a própria prévia, do documento e da seleção do aperto.
      const copying =
        drag?.mode !== 'move' || !drag.copy
          ? null
          : drag.multi
            ? stageCopyPreview(drag.multi.doc, drag.multi.selection, i, at, drag.offset[0], drag.offset[1])
            : at === env.frame && selection && selection.layer === i && selection.frame === env.frame
              ? copyPreview(drag.origin.content, drag.origin.sel, drag.offset[0], drag.offset[1])
              : null;
      const afterElements: (() => void)[] = [];
      const piece = (kind: StillPiece['kind'], draw: () => void, index?: number) => gate.piece({ kind, layer: i, at, ...(index !== undefined ? { index } : {}) }, draw);
      const sel = marking(i, at);
      if (sel) {
        const { rest } = sel.lifted;
        const floating = floatingAtOffset(sel.lifted);
        // Parada no lugar, a seleção ainda faz parte da forma e os traços de `rest` vão por cima de tudo, uma vez só (com alfa, pintar duas vezes escureceria).
        const parked = !selectionChanged(sel.lifted);
        // Parada e não colada, os traços saem todos de `original` (o padrão de um tracejado não muda ao selecionar um pedaço do caminho).
        const wholeStrokes = parked && !sel.lifted.pasted;
        piece('rest', () => {
          if (parked) drawFills(ctx, rest);
          else drawShape(ctx, rest, pixel);
        });
        // Ao mover e girar, a original continua desenhada, esmaecida, no lugar antigo até soltar o botão.
        if (drag?.mode === 'transform' && SHOWS_ORIGINAL_WHILE_DRAGGING.has(drag.gesture.zone.kind)) {
          const base = drag.gesture.base;
          piece('ghost', () => drawGhost(ctx, floatingAtOffset(base), pixel, GHOST_ALPHA));
        }
        // Com a Subselection a seleção da Selection fica guardada, sem destaque.
        const highlight = !hideEdges && !PLAIN_SELECTION_TOOLS.has(activeTool);
        // Os pontos do preenchimento entram antes dos traços (como no original), o traço fica por cima, inteiro.
        const drawFloating = () =>
          drawSelectedShape(
            ctx,
            selectedPaintSteps(
              wholeStrokes
                ? { fills: floating, strokes: sel.lifted.original, picked: sel.lifted.parts.strokes, highlight }
                : { fills: floating, strokes: floating, highlight },
            ),
            pixel,
          );
        // A cópia de um Paste ou Duplicate é um pedaço à parte desenhado por cima de tudo da camada, até dos grupos, até ser solta.
        if (sel.lifted.pasted) afterElements.push(() => piece('pasted', drawFloating));
        else piece('lifted', drawFloating);
        if (parked && !wholeStrokes) piece('restStrokes', () => drawStrokes(ctx, rest, pixel));
        // Alt ou Ctrl apertado no arraste: o original continua desenhado e selecionado, e a cópia aparece por cima, também selecionada.
        if (copying?.shape) {
          const copied = copying.shape;
          piece('copyShape', () => drawSelectedShape(ctx, selectedPaintSteps({ fills: copied, strokes: copied, highlight }), pixel));
        }
      } else {
        piece('shape', () => drawShape(ctx, key.shape, pixel));
      }
      // Grupos por cima do desenho solto, de baixo para cima. O destaque de um grupo selecionado (1 px na caixa) fica na
      // posição dele na pilha, como no original: logo depois do grupo, então quem está acima o esconde.
      const marked = sel && activeTool !== 'subselection' ? new Set(sel.groups ?? []) : undefined;
      const drawElementAt = (group: GroupElement, index: number) => {
        piece(
          'element',
          () => {
            drawElements(ctx, [group], pixel);
            if (marked?.has(index)) highlightElement(group, layer.outlineColor);
          },
          index,
        );
        // A prévia de um grupo copiado fica no nível do original (só ao soltar a cópia vai para o topo).
        for (const c of copying?.elements ?? []) if (c.after === index) piece('elementCopy', () => drawElements(ctx, [c.element], pixel), index);
      };
      // O quadro de mover só visita os elementos que andam (não percorre os milhares que estão parados).
      if (mode === 'move') for (const index of moveIndices(i, at, copying, key.elements.length)) drawElementAt(key.elements[index]!, index);
      else key.elements.forEach(drawElementAt);
      for (const draw of afterElements) draw();
    };
    // Na edição no lugar de um símbolo tudo o que não é dele sai esmaecido (cada cor até a metade do caminho para o branco, uma vez só, mesmo num
    // aninhado), na ordem de desenho; o conteúdo editado, com as cores normais, vai no meio.
    const faded = (contents: readonly BackdropContent[]) => {
      for (const c of contents) {
        const f = fadeContent(c);
        // A camada de fora em contorno continua em contorno, com a cor trocada esmaecida.
        if (c.outline) {
          drawOutline(ctx, f.shape, fadeColor(c.outline), pixel);
          drawElementsOutline(ctx, f.elements, fadeColor(c.outline), pixel);
          continue;
        }
        drawShape(ctx, f.shape, pixel);
        drawElements(ctx, f.elements, pixel);
      }
    };
    // As guias por cima do desenho e do onion, antes do destaque das ferramentas: 1 px de tela de ponta a ponta da vista, na cor da janela Edit Guides (as da edição no
    // lugar de uma instância, que são de fora, esmaecidas). Hide Edges, F4 e a reprodução não as escondem. A que está sendo arrastada vai para onde o mouse está.
    const guideColor = props.guides.settings.color;
    const guideLine = (direction: Guide['direction'], at: number, color: string) => {
      ctx.fillStyle = color;
      const along = Math.round(at / pixel) * pixel;
      if (direction === 'vertical') ctx.fillRect(along, -1e6, pixel, 2e6);
      else ctx.fillRect(-1e6, along, 2e6, pixel);
    };
    const placedGuides = props.guides.settings.show ? props.guides.placed.active.filter((g) => !guideDrag || guideDrag.index !== g.index) : [];
    const fadedGuides = props.guides.settings.show ? props.guides.placed.faded : [];

    /** O documento desenhado pelo modo de agora. Os pedaços que andam e os que ficam passam por `gate`. */
    const paintDocument = () => {
      if (gate.statics) {
        const rootStyle = getComputedStyle(document.documentElement);
        if (props.pasteboard) {
          // O cinza em volta do palco é pixel da tela, não o fundo do CSS atrás dela: o texto mistura canal a canal com o que está embaixo, e sobre alfa 0 sairia uma caixa branca.
          ctx.fillStyle = uiColor('--pasteboard', rootStyle);
          ctx.fillRect(0, 0, env.canvas.width, env.canvas.height);
        } else {
          // Pasteboard desligado: cinza em toda a vista e uma linha preta de 1 px em volta do palco.
          ctx.fillStyle = uiColor('--pasteboard-off', rootStyle);
          ctx.fillRect(0, 0, env.canvas.width, env.canvas.height);
          ctx.fillStyle = uiColor('--pasteboard-off-edge', rootStyle);
          ctx.fillRect(box.x - dpr, box.y - dpr, box.w + 2 * dpr, dpr);
          ctx.fillRect(box.x - dpr, box.y + box.h, box.w + 2 * dpr, dpr);
          ctx.fillRect(box.x - dpr, box.y, dpr, box.h);
          ctx.fillRect(box.x + box.w, box.y, dpr, box.h);
        }
        ctx.fillStyle = doc.backgroundColor;
        ctx.fillRect(box.x, box.y, box.w, box.h);
        // Para a medida da borda no e2e (ação expectStageBorder): onde o palco foi pintado, em pixels de dispositivo da .stage-paint, e com que fundo.
        if (env.visible) writeStageDataset();
        ctx.setTransform(scale * dpr, 0, 0, scale * dpr, stageX, stageY);
        ctx.save();
        // Sem o Pasteboard o que está fora do palco não é desenhado.
        if (!props.pasteboard) {
          ctx.beginPath();
          ctx.rect(0, 0, doc.width, doc.height);
          ctx.clip();
        }
        drawGrid();
        // As telas em volta da atual (as mães; no formulário, as outras visíveis), esmaecidas, antes do resto da cena.
        // O fundo esmaecido das outras telas é desenhado sem a translação da tela atual: fica na conta do palco comum.
        if (screenBackdrop && !editing?.isolated) withScreenSampling(null, () => faded(screenBackdrop.below));
        if (editing) faded(editing.outer.below);
        ctx.save();
        ctx.translate(offset[0], offset[1]);
      }
      if (mode === 'move') {
        // Só as camadas do plano, de baixo para cima, no que elas têm de móvel; o que não é pedaço nem existe aqui (um quadro assim não vira plano).
        const layers = [...new Set(stillPlanNow().parts.map((p) => p.layer))].sort((a, b) => b - a);
        if (editing && editing.layer !== null) {
          if (layers.some((l) => l !== editing.layer)) throw new StillAbort();
          drawLayer(editing.layer);
        } else {
          for (const i of layers) {
            for (const step of stageSteps(i, env.frame, env.onion, props.multiFrame ?? null)) if (step.kind === 'layer') drawLayer(i, step.at);
          }
        }
        return;
      }
      if (!editing || editing.layer === null) {
        // A camada 0 é a do topo, então desenhamos de baixo para cima.
        // O onion de cada camada: os quadros de antes embaixo do atual dela e os de depois por cima.
        const onion = env.onion;
        paintLayers(
          (i) => {
            gate.layer(i);
            return cur;
          },
          env.scene,
          env.frame,
          (target, i) => {
            ctx = target;
            try {
              // Com o Edit Multiple Frames, os keyframes opacos e os quadros do onion saem na ordem dos quadros (stageSteps).
              for (const step of stageSteps(i, env.frame, onion, props.multiFrame ?? null)) {
                if (step.kind === 'layer') drawLayer(i, step.at);
                else {
                  gate.still();
                  drawOnionFrame(ctx, step.draw, pixel);
                }
              }
            } finally {
              ctx = cur;
            }
          },
          undefined,
          undefined,
          // O quadro de edição não passa pelas camadas de baixo (estão na imagem de baixo).
          mode === 'edit' ? (i) => i > belowLayer : undefined,
        );
      } else {
        if (mode !== 'edit') faded(editing.backdrop.below);
        atBelow();
        drawLayer(editing.layer);
        if (editing.backdrop.above.length) gate.still();
        faded(editing.backdrop.above);
      }
      // A cruz do registro do símbolo editado e, por cima do conteúdo, o resto da cena (em coordenadas do palco, fora da translação).
      if (editing?.registration) {
        gate.still();
        drawRegistrationCross(ctx, editing.registration, pixel);
      }
      if (editing) {
        if (editing.outer.above.length) gate.still();
        ctx.translate(-offset[0], -offset[1]);
        faded(editing.outer.above);
        ctx.translate(offset[0], offset[1]);
      }
      if (screenBackdrop && screenBackdrop.above.length > 0 && !editing?.isolated) {
        ctx.translate(-offset[0], -offset[1]);
        withScreenSampling(null, () => faded(screenBackdrop.above));
        ctx.translate(offset[0], offset[1]);
      }
      // A grade por cima dos objetos (Show over objects), embaixo das guias.
      if (props.grid.settings.show && props.grid.over) {
        gate.still();
        const k = scale * dpr;
        const visible = { minX: -stageX / k, minY: -stageY / k, maxX: (env.canvas.width - stageX) / k, maxY: (env.canvas.height - stageY) / k };
        const l = gridLines(props.grid.settings, { width: doc.width, height: doc.height }, visible);
        ctx.save();
        ctx.translate(-offset[0], -offset[1]);
        ctx.fillStyle = props.grid.settings.color;
        const paintSize = stagePaintSize(box, k);
        for (const x of l.vertical) ctx.fillRect(Math.round(x / pixel) * pixel, 0, pixel, paintSize.height);
        for (const y of l.horizontal) ctx.fillRect(0, Math.round(y / pixel) * pixel, paintSize.width, pixel);
        ctx.restore();
      }
      if (fadedGuides.length || placedGuides.length) gate.still();
      for (const g of fadedGuides) guideLine(g.direction, g.at, fadeColor(guideColor));
      for (const g of placedGuides) guideLine(g.direction, g.at, guideColor);
    };

    // ---- os auxílios: vão por cima do documento, copiado de volta da imagem guardada ou desenhado agora ----
    const paintAids = () => {
      ctx = canvasCtx;
      if (guideDrag && guideDrag.at !== null) guideLine(guideDrag.direction, guideDrag.at, guideColor);
      if (activeTool === 'freeTransform') {
        const box = freeTransformView();
        if (box && props.freeTransformMode === 'envelope') {
          // O Envelope não tem caixa nem ponto: só as alças; no arraste, as alças e o contorno tracejado do Envelope novo.
          const preview = drag && (drag.mode === 'transform' || drag.mode === 'elementTransform' || drag.mode === 'stageTransform') ? drag.envelope : undefined;
          if (preview) drawEnvelope(ctx, preview.env, pixel, true);
          else if (box.envelope) drawEnvelope(ctx, box.envelope.shown, pixel, false);
        } else if (box) drawTransformBox(ctx, box, pixel, props.freeTransformMode !== 'distort');
      }
      // As alças do gradiente do alvo (a seleção ou o grupo clicado), por cima das camadas.
      if (activeTool === 'gradientTransform') {
        const now = gradientNow();
        if (now) {
          if (isTiledTarget(now.target)) drawBitmapHandles(ctx, tiledTargetHandles(now.target), pixel);
          else drawGradientHandles(ctx, gradientHandles(now.target), pixel);
        }
      }
      // Caminhos e pontos mostrados (Subselection e grupo da Pen) por cima de tudo, na cor de contorno da camada.
      if (SHOWS_PATHS_TOOLS.has(activeTool) && subselection && subselection.frame === currentFrame) {
        const layer = scene.layers[subselection.layer];
        const shape = layer && layer.visible ? keyframeAt(layer, currentFrame)?.shape : undefined;
        if (layer && shape) drawSubselection(ctx, subselectionView(shape, subselection.sub), layer.outlineColor, pixel);
      }
      if (preview) drawPreview(ctx, preview, 1 / scale);
      if (drag?.mode === 'marquee' || drag?.mode === 'subMarquee' || drag?.mode === 'zoom') drawMarquee(ctx, drag.start, drag.end, 1 / scale);
      if (drag?.mode === 'freehand') {
        const brush = activeTool === 'brush';
        const color = (brush ? drawStyle.fill?.color : drawStyle.stroke?.color) ?? '#000000'; // doc-color: cor de reserva do traço e do preenchimento
        if (brush && props.brushOptions.shape !== 'round') drawBrushPreview(ctx, drag.points, tipPolygon({ shape: props.brushOptions.shape, size: props.brushOptions.size }, 1 / scale), color);
        else drawFreehandPreview(ctx, drag.points, color, brush ? props.brushOptions.size / scale : Math.max(drawStyle.stroke?.thickness ?? 1, 1 / scale), brush ? undefined : drawStyle.stroke?.bitmap);
      }
      // O campo em edição (caixa, alça, trecho e cursor) e a prévia do campo novo que o arraste da Text desenha.
      if (props.text?.session) {
        const ts = props.text.session;
        const te = textFrameContentAt(doc, ts.layer, ts.frame)?.elements[ts.element];
        if (te?.text) {
          const range: readonly [number, number] = ts.anchor <= ts.caret ? [ts.anchor, ts.caret] : [ts.caret, ts.anchor];
          drawTextEditing(ctx, te, editLayoutOf(te.text), fontEnvironment(), range, composing, pixel);
        }
      }
      if (drag?.mode === 'text' && drag.plan.kind === 'create' && Math.abs(drag.end[0] - drag.start[0]) > 2 / scale) {
        drawMarquee(ctx, drag.start, [drag.end[0], drag.start[1] + 24], 1 / scale);
      }
      // O rastro da Eraser vai por último: por cima de tudo, em qualquer modo (como o original).
      if (drag?.mode === 'erase') drawEraserTrail(ctx, drag.shift ? lockToAxis(drag.points, 1 / scale) : drag.points, props.eraserOptions.tip, 1 / scale);
    };

    // ---- executa a decisão ----
    const out: { record: StillBuild | null; shotState: CtxState | null } = { record: null, shotState: null };
    if (decision === 'aids') {
      countStagePaint('aidPasses');
      copyCanvas(canvasCtx, shotKept!);
      openPile(canvasCtx);
      applyCtxState(canvasCtx, memo!.shotState!);
      out.shotState = memo!.shotState;
      out.record = memo!.build;
    } else if (decision === 'edit') {
      // O desenho do quadro anterior vale fora da região; dentro dela entram a imagem de baixo e a camada atual com as de cima, recortadas na região.
      const plan = editPlan!;
      const region = plan.region;
      countStagePaint('editPasses');
      copyCanvas(canvasCtx, shotKept!);
      let endState = memo!.shotState!;
      if (region) {
        canvasCtx.save();
        canvasCtx.setTransform(1, 0, 0, 1, 0, 0);
        canvasCtx.beginPath();
        canvasCtx.rect(region.x, region.y, region.w, region.h);
        canvasCtx.clip();
        canvasCtx.clearRect(region.x, region.y, region.w, region.h);
        // Composição source-over sobre pixels zerados: cópia exata da imagem de baixo, inclusive onde o palco é transparente (Pasteboard ligado).
        canvasCtx.drawImage(plan.below.canvas, 0, 0);
        openPile(canvasCtx);
        applyCtxState(canvasCtx, plan.below.state);
        mode = 'edit';
        cur = canvasCtx;
        ctx = canvasCtx;
        const endRegion = beginStageCull(region, [cw, ch]);
        try {
          paintDocument();
        } finally {
          endRegion();
          mode = 'full';
        }
        ctx = canvasCtx;
        endState = captureCtxState(canvasCtx);
        canvasCtx.restore();
        canvasCtx.restore();
        canvasCtx.restore();
      }
      openPile(canvasCtx);
      applyCtxState(canvasCtx, endState);
      writeStageDataset();
      out.shotState = endState;
      if (memo?.build) releaseStillCanvases();
      copyCanvas(stillCanvas('shot', cw, ch).getContext('2d')!, paint);
      // O documento do quadro (sem auxílios) também entra no cache de quadros, como no desenho inteiro.
      if (cacheable && !videoDraw.missing()) storeFrame(cacheKeyOf(currentFrame), props.frameCacheOwner, paint, endState, { prefetched: false });
    } else if (decision === 'cached') {
      // A imagem do documento guardada volta como cópia exata, com o estado do contexto que os auxílios herdam.
      const image = cachedImage!;
      copyCanvas(canvasCtx, image.canvas);
      openPile(canvasCtx);
      applyCtxState(canvasCtx, image.state);
      writeStageDataset();
      countFrameCache('hits');
      if (image.prefetched && !image.shown) countFrameCache('prefetchHits');
      image.shown = true;
      out.shotState = image.state;
      if (memo?.build) releaseStillCanvases();
      if (stillOn && !props.playing) copyCanvas(stillCanvas('shot', cw, ch).getContext('2d')!, paint);
    } else {
      const run = (m: 'full' | 'build' | 'move') => {
        mode = m;
        pairing = m === 'build' && pairsWanted;
        cur = canvasCtx;
        ctx = canvasCtx;
        runs = RUNS_START;
        abandoned = false;
        order = new Map();
        stateAt = new Map();
        composited = 0;
        planLayers = plan ? new Set(plan.parts.map((p) => p.layer)) : new Set();
        if (m === 'move') {
          moveRec = memo!.build!;
          copyCanvas(canvasCtx, peekStillCanvas('still0')!);
          openPile(canvasCtx);
          applyCtxState(canvasCtx, moveRec.stateAt.get(0)!);
        }
        paintDocument();
        if (m === 'move') {
          flushTo(moveRec!.images - 1);
          if (moveRec!.endStatic) applyCtxState(canvasCtx, moveRec!.endState);
        } else if (m === 'build' && !abandoned && runs.mRun >= 0) {
          // A última corrida parada ainda não entrou no visível.
          if (!runs.moving) closeStatic(runs.images - 1);
          // `pairs` só vale se alguma imagem parada ficou em par (a partir da 1): só elas existem em par.
          out.record = { plan: plan!, base: frameNow, images: runs.images, order, stateAt, endState: captureCtxState(canvasCtx), endStatic: !runs.moving, pairs: pairing && runs.images > 1 };
        }
        ctx = canvasCtx;
      };
      try {
        run(decision);
      } catch (e) {
        // Um quadro de mover que não bate com o que o `build` viu volta ao desenho inteiro.
        if (!(e instanceof StillAbort)) throw e;
        sizeCanvas(paint, cw, ch);
        decision = 'full';
        plan = null;
        out.record = null;
        run('full');
      }
      if (decision === 'move') {
        countStagePaint('movePasses');
        out.record = moveRec;
      } else {
        countStagePaint('documentDraws');
        if (decision === 'build') {
          if (out.record) {
            countStagePaint('stillBuilds');
            if (out.record.pairs) countStagePaint('pairBuilds');
          } else {
            // Passou do máximo de imagens (ou nada andou): o quadro saiu inteiro e a construção cai.
            if (abandoned) countFallback('images');
            decision = 'full';
          }
        }
      }
      if (decision === 'full' && (memo?.build || abandoned)) releaseStillCanvases();
      if (stillOn) {
        out.shotState = captureCtxState(canvasCtx);
        if (!props.playing) copyCanvas(stillCanvas('shot', cw, ch).getContext('2d')!, paint);
      }
      // O documento sem auxílios (eles vão por cima, depois) fica guardado. Na reprodução entra pela regra da rodada: só tira o que não foi usado desde o Play.
      if (decision === 'full' && cacheable && !videoDraw.missing()) {
        storeFrame(cacheKeyOf(currentFrame), props.frameCacheOwner, paint, out.shotState ?? captureCtxState(canvasCtx), { prefetched: false, ...(props.playing ? { since: playSince.current! } : {}) });
      }
    }
    setStillImages(out.record ? out.record.images : 0);
    const abortWithoutVideo = (work: ReturnType<typeof beginVideoDraw>) => {
      if (!videoMedia) return;
      // Faltando, os quadros ficam seguros até a próxima tentativa do pintor, que os encontra.
      const drawn = work();
      videoAhead.viewer.drew(drawn, videoMedia);
      if (drawn.missing) throw new PrefetchAbort();
    };
    // O pintor do adiantamento, preso a esta vista: desenha OUTRO quadro na tela de trabalho com o mesmo paintDocument, trocando só o `env`.
    const render = (frame: number, target: HTMLCanvasElement): CtxState => {
      const tctx = target.getContext('2d')!;
      const onion = onionFor(frame);
      const shown = stageShownDoc(doc, frame, { ...stageShownOptions(onion, null), button: null }).timelines[0]!;
      const saved = { ...env };
      env.frame = frame;
      env.scene = props.previewMode === 'outlines' ? outlinesTimeline(shown) : shown;
      env.onion = onion;
      env.canvas = target;
      env.visible = false;
      env.check = () => {
        if (inputPending()) throw new PrefetchAbort();
      };
      mode = 'full';
      cur = tctx;
      ctx = tctx;
      const endText = beginTextAuthoring();
      const endSampling = beginStageSampling();
      const endHatch = beginHatchLibrary(doc.library);
      const endScreenWork = beginScreenSampling(screenChain);
      const endCullWork = beginStageCull();
      const endVideoWork = beginVideoMedia(videoMedia);
      const work = beginVideoDraw();
      try {
        paintDocument();
        const state = captureCtxState(tctx);
        tctx.restore();
        tctx.restore();
        // Com um quadro de vídeo faltando nada é guardado: pede e tenta de novo depois.
        abortWithoutVideo(work);
        return state;
      } finally {
        work();
        endVideoWork();
        endCullWork();
        endScreenWork();
        endSampling();
        endHatch();
        endText();
        Object.assign(env, saved);
        cur = canvasCtx;
        ctx = canvasCtx;
      }
    };
    // A imagem de baixo que falta (a vista trocou de camada ou de quadro por um caminho que não desenhou inteiro): o pintor ocioso a faz, com o portão dela.
    const belowReadyNow = stillOn && !!belowValid();
    const renderBelow = (target: HTMLCanvasElement): CtxState => {
      const tctx = target.getContext('2d')!;
      const saved = { ...env };
      env.canvas = target;
      env.visible = false;
      env.check = () => {
        if (inputPending()) throw new PrefetchAbort();
      };
      mode = 'below';
      cur = tctx;
      ctx = tctx;
      let stopped = false;
      const endText = beginTextAuthoring();
      const endSampling = beginStageSampling();
      const endHatch = beginHatchLibrary(doc.library);
      const endScreenWork = beginScreenSampling(screenChain);
      const endCullWork = beginStageCull();
      const endVideoWork = beginVideoMedia(videoMedia);
      const work = beginVideoDraw();
      try {
        try {
          paintDocument();
        } catch (e) {
          if (!(e instanceof BelowStop)) throw e;
          stopped = true;
        }
        // Não chegou à camada atual (papel hidden, índice fora): nada a guardar.
        if (!stopped) throw new PrefetchAbort();
        const state = captureCtxState(tctx);
        tctx.restore();
        tctx.restore();
        abortWithoutVideo(work);
        return state;
      } finally {
        work();
        endVideoWork();
        endCullWork();
        endScreenWork();
        endSampling();
        endHatch();
        endText();
        Object.assign(env, saved);
        mode = 'full';
        cur = canvasCtx;
        ctx = canvasCtx;
      }
    };
    const belowNeeded = stillOn && !props.playing && selection === null && editFrameReady(nowSide, nowSide) && !belowReadyNow && (editingLayer !== null || stillSplit(shownScene, belowLayer) !== null);
    const painter: PrefetchPainter = {
      owner: props.frameCacheOwner,
      viewKey: frameViewKey(keyView),
      current: currentFrame,
      count: timelineFrameCount(scene),
      keyFor: cacheKeyOf,
      render,
      ...(belowNeeded
        ? {
            below: {
              slot: belowSlot,
              render: renderBelow,
              done: (canvas: HTMLCanvasElement, state: CtxState) => {
                if (storeBelow(belowSlot, props.frameCacheOwner, canvas, state, { layer: belowLayer, frame: currentFrame, doc, key: viewKeyOf(keyNow), editing })) {
                  countStagePaint('belowBuilds');
                  setBelowReady(true);
                  paint.dataset.below = 'ready';
                }
              },
            },
          }
        : {}),
    };
    paintAids();
    canvasCtx.restore();
    canvasCtx.restore();
    paintMemo.current = stillOn
      ? {
          key: keyNow,
          multi: props.multiFrame,
          editing,
          frame: frameNow,
          plan: decision === 'aids' ? null : decision === 'move' ? plan : nextPlan,
          shotValid: !props.playing,
          shotState: out.shotState,
          build: out.record,
          side: nowSide,
          shown: shownScene,
        }
      : null;
    endCull();
    endScreenSampling();
    endSampling();
    endHatch();
    endTextAuthoring();
    const videoDrawn = videoDraw();
    endVideo();
    if (videoDrawn.missing) countStaleVideoDraw();
    // Os quadros que faltaram e, à frente do cursor, os que vêm a seguir.
    // Um desenho que reaproveita a imagem anterior (só os auxílios, o movimento) não solta o que ainda falta, senão a caixa ficaria presa no palco.
    if (videoMedia) {
      const ahead = videoWantsAhead(doc, currentFrame, props.playing ? VIDEO_AHEAD.playing : VIDEO_AHEAD.still, props.playing, { bytes: videoBudget(), drawn: videoDrawn.wants });
      video.viewer.drew(videoDrawn, videoMedia, { ahead, partial: decision !== 'full' && decision !== 'cached' });
    } else video.viewer.clear();
    // O desenho do palco solta o que o pintor ocioso segurava.
    videoAhead.viewer.clear();
    // A imagem de baixo da camada atual existe (o roteiro espera por isto) e o tempo do desenho com documento novo.
    if (!stillOn) dropBelow(belowSlot);
    setBelowReady(belowReadyNow);
    paint.dataset.below = belowReadyNow ? 'ready' : 'none';
    if (lastPaintedDoc.current !== doc) {
      noteDocPaint(performance.now() - effectStart, decision);
      lastPaintedDoc.current = doc;
    }
    // Todo quadro do palco é atividade (a reprodução e um arraste parado mantêm a interface ocupada); o adiantamento espera ela parar.
    setPrefetchSource(painter, { playing: props.playing, gesture: drag !== null || guideDrag !== null, textSession: !!props.text?.session || composing !== '', cacheOn, prefetchOn: framePrefetchOn(), cacheable, selection: selection !== null }, paint);
  }, [props.frameCacheOwner, props.selectedLayer, frameCacheTick, frameRedrawTick, props.pasteboard, props.previewMode, props.hideEdges, scrollTick, outer.w, outer.h, bars.horizontal, bars.vertical, doc, scene, shownScene, onionNow, currentFrame, width, height, scale, preview, selection, subselection, drag, gradientAt, activeTool, drawStyle, props.freeTransformMode, props.brushOptions.shape, props.brushOptions.size, props.eraserOptions.tip, editing, props.onion, props.multiFrame, props.guides.settings, props.guides.placed, guideDrag, video.tick, bitmapTick, fontTick, drawCacheTick, stagePaintTick, dprNow, props.prefs, props.grid.settings, props.grid.over, props.grid.pixels, zoom, props.text?.session, composing, uiTheme]);

  // As duas camadas do contorno ficam sobre a área visível do pasteboard, em pixels de dispositivo: o caminho
  // em preto e o elástico em branco com mix-blend-mode: difference (o invertido do original). Assim o contorno
  // também aparece fora do palco.
  useLayoutEffect(() => {
    const pb = pasteboardRef.current;
    const canvas = canvasRef.current;
    const layers = [lassoOverlayRef.current, lassoInvertedRef.current];
    if (!pb || !canvas || !layers[0] || !layers[1]) return;
    const dpr = window.devicePixelRatio || 1;
    const pr = pb.getBoundingClientRect();
    const cr = canvas.getBoundingClientRect();
    for (const layer of layers) {
      if (!layer) continue;
      layer.style.left = `${pr.left + pb.clientLeft}px`;
      layer.style.top = `${pr.top + pb.clientTop}px`;
      layer.style.width = `${pb.clientWidth}px`;
      layer.style.height = `${pb.clientHeight}px`;
      sizeCanvas(layer, Math.max(1, Math.round(pb.clientWidth * dpr)), Math.max(1, Math.round(pb.clientHeight * dpr)));
    }
    const [ox, oy] = viewOffset;
    const toScreen = (q: Point): Point => [(cr.left - pr.left - pb.clientLeft + (q[0] + ox) * scale) * dpr, (cr.top - pr.top - pb.clientTop + (q[1] + oy) * scale) * dpr];
    const path = layers[0].getContext('2d');
    if (lasso) {
      const view = lassoPreview(lasso);
      const elastic = layers[1].getContext('2d');
      if (path) drawLassoPath(path, view.path, LASSO_PATH_COLOR, toScreen);
      if (elastic && view.elastic) drawLassoPath(elastic, view.elastic, '#ffffff', toScreen); // doc-color: o laço elástico do Lasso, branco na camada que inverte
    }
    // Remodelando (Selection): o desenho continua igual até soltar e por cima só aparece o contorno novo, invertido, com o circulinho no vértice.
    // Com o Snap to Objects o canto (ou o ponto agarrado da borda) gruda e o circulinho vira o anel grande (snapReshape).
    if (reshaping) {
      const inverted = layers[1].getContext('2d');
      if (inverted) {
        const raw: Point = [reshaping.at[0] - reshaping.start[0], reshaping.at[1] - reshaping.start[1]];
        const snapped = reshaping.snap ? snapReshape(reshaping.base, reshaping.target, raw, reshaping.snap, SNAP_DISTANCES.objects * snapPixel, pointSnaps) : null;
        const preview = reshapePreview(reshaping.base, reshaping.target, snapped?.delta ?? raw);
        const grabbed = snapped?.ring?.snapped ? snapped.ring : null;
        drawReshapePreview(inverted, grabbed ? { ...preview, vertex: null } : preview, toScreen, dpr);
        if (grabbed) drawSnapRing(inverted, grabbed, toScreen, dpr);
      }
    }
    // Snap Align (as linhas pontilhadas) e o círculo de snap de Line, Rectangle, Oval, do mover e do ponto de transformação, também invertidos.
    const invertedLayer = layers[1].getContext('2d');
    if (invertedLayer && snapGuides?.length) drawAlignGuides(invertedLayer, snapGuides, toScreen, dpr);
    if (invertedLayer && snapRing) drawSnapRing(invertedLayer, snapRing, toScreen, dpr);
    // O caminho da Pen na cor de contorno da camada dele, por cima do traço de verdade dos segmentos já colocados.
    const penLayer = props.pen && scene.layers[props.pen.layer];
    if (props.pen && penLayer && path) drawPenPath(path, penView(props.pen.path, penHover, 1 / scale, { preview: props.prefs.pen.showPenPreview, solidPoints: props.prefs.pen.showSolidPoints }), penLayer.outlineColor, toScreen, dpr);
    // Os marcadores dos shape hints, por cima de tudo, em pixels de tela (também fora do palco); no arraste o marcador acompanha o mouse.
    const hintLayer = scene.layers[props.selectedLayer];
    const liveHints = !props.hints || !hintLayer ? [] : hintDrag ? hintMarkers(hintLayer, currentFrame, hintDrag) : props.hints.markers;
    if (path && liveHints.length > 0) drawHintMarkers(path, liveHints, toScreen, dpr);
  }, [lasso, reshaping, props.pen, penHover, scene, scale, scrollTick, width, height, snapRing, snapGuides, viewOffset, props.hints, hintDrag, props.selectedLayer, currentFrame, bitmapTick, props.prefs]);

  // Trocar de ferramenta descarta o laço (o polígono em andamento não seleciona nada).
  useEffect(() => {
    if (activeTool === 'lasso') return;
    const had = !!lassoRef.current;
    lassoRef.current = null;
    lassoMoveRef.current = null;
    setLasso(null);
    setDrag((d) => (d?.mode === 'lassoMove' ? null : d));
    if (had) props.onDragActiveChange(false);
    if (pasteboardRef.current && activeTool !== 'hand') pasteboardRef.current.style.cursor = '';
  }, [activeTool]);
  // O que o cursor mostra mudou sem o mouse andar: a ferramenta (tecla, Tools, menu; a barra de espaço chega como a Hand) ou o modo da Free Transform, que
  // troca as zonas. Depois do efeito acima, que limpa o cursor do cinza, para o cursor certo ser o último escrito.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => refreshCursor(), [activeTool, props.freeTransformMode]);

  // O cursor volta ao da ferramenta quando a rolagem do botão do meio acaba, sem o mouse andar.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => (panning ? undefined : refreshCursor()), [panning]);
  // A janela perdeu o foco no meio da rolagem: o soltar não chega, então termina aqui.
  useEffect(() => {
    if (!panning) return;
    const onBlur = () => {
      if (pressStep({ kind: 'cancel' }).act !== 'panEnd') return;
      if (pointerRef.current) pointerRef.current = { ...pointerRef.current, buttons: 0 };
      endPan();
    };
    window.addEventListener('blur', onBlur);
    return () => window.removeEventListener('blur', onBlur);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panning]);
  // Trocar de ferramenta no meio de um arraste da Subselection ou da Convert o descarta.
  useEffect(() => {
    if (activeTool === 'subselection') return;
    setDrag((d) => (d?.mode === 'subPoints' || d?.mode === 'subMarquee' ? null : d));
  }, [activeTool]);
  useEffect(() => {
    if (activeTool === 'convertAnchor') return;
    setDrag((d) => (d?.mode === 'convert' ? null : d));
  }, [activeTool]);

  // Esc no meio do aperto da Convert o descarta (o que já mudou fica; o App esconde os caminhos).
  const convertDragging = drag?.mode === 'convert';
  useEffect(() => {
    if (!convertDragging) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrag(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [convertDragging]);

  // Soltar o Alt fecha o laço dos trechos retos; preventDefault para o Windows não ir para a barra de menus.
  useEffect(() => {
    if (!lasso) return;
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key !== 'Alt' || !lassoRef.current) return;
      e.preventDefault();
      applyLasso(lassoInput(lassoRef.current, { kind: 'altUp' }), e.shiftKey);
    };
    window.addEventListener('keyup', onKeyUp);
    return () => window.removeEventListener('keyup', onKeyUp);
  });

  // Rectangle: no meio do arraste, ArrowDown soma e ArrowUp tira 1 do raio dos quatro cantos a cada ~31 ms de tecla apertada (o original conta
  // tempo, não keydown). Registrado na captura para a seta não chegar ao onKey do App (que moveria a seleção).
  const drawingRectangle = drag?.mode === 'draw' && activeTool === 'rectangle';
  useEffect(() => {
    if (!drawingRectangle) return;
    const settle = (at: number) => {
      const held = radiusArrow.current;
      if (!held) return;
      const steps = radiusArrowSteps(at - held.downAt);
      if (steps === held.applied) return;
      const inc = held.dir * (steps - held.applied);
      radiusArrow.current = { ...held, applied: steps };
      setDrag((d) => (d?.mode === 'draw' ? { ...d, radiusDelta: d.radiusDelta + inc } : d));
    };
    const onDown = (e: KeyboardEvent) => {
      const dir = arrowRadiusDirection(e.key);
      if (!dir) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat && !radiusArrow.current) radiusArrow.current = { dir, downAt: e.timeStamp, applied: 0 };
    };
    const onUp = (e: KeyboardEvent) => {
      const dir = arrowRadiusDirection(e.key);
      if (!dir) return;
      e.preventDefault();
      e.stopPropagation();
      if (radiusArrow.current?.dir === dir) {
        settle(e.timeStamp);
        radiusArrow.current = null;
      }
    };
    const timer = window.setInterval(() => settle(performance.now()), 8);
    window.addEventListener('keydown', onDown, true);
    window.addEventListener('keyup', onUp, true);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('keydown', onDown, true);
      window.removeEventListener('keyup', onUp, true);
      radiusArrow.current = null;
    };
  }, [drawingRectangle]);

  // O Alt da Pen quebra a alça no meio do arraste e o da Selection copia; preventDefault para o Windows não ir para a barra de menus
  // (soltar o Alt depois do Alt+arrastar não ativa nada).
  useEffect(() => {
    if (activeTool !== 'pen' && activeTool !== 'selection' && activeTool !== 'rectangle' && activeTool !== 'oval') return;
    const onAlt = (e: KeyboardEvent) => {
      if (e.key === 'Alt') e.preventDefault();
    };
    window.addEventListener('keydown', onAlt);
    window.addEventListener('keyup', onAlt);
    return () => {
      window.removeEventListener('keydown', onAlt);
      window.removeEventListener('keyup', onAlt);
    };
  }, [activeTool]);

  // Alt ou Ctrl apertado ou solto sem o mouse andar: no meio de um arraste da seleção a prévia acompanha (copia ou move, ao vivo, como no
  // O original); sem botão, o cursor se refaz no último ponto do mouse (com Alt é a seta simples sobre a forma).
  useEffect(() => {
    if (activeTool !== 'selection' && activeTool !== 'freeTransform') return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== 'Alt' && e.key !== 'Control') || e.repeat) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      if (drag?.mode === 'move') {
        const copy = mayCopy() && copiesOnRelease({ alt: e.altKey, ctrl: e.ctrlKey });
        continueMove(drag, drag.offset, copy);
        setDragCursor(canvas, copy ? CURSOR_COPY : CURSOR_MOVE);
      } else if (!drag) refreshCursor({ alt: e.altKey, ctrl: e.ctrlKey });
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
    };
  });

  /**
   * O ponto em que o marcador arrastado fica com o mouse em `e`: o Snap to Objects sobre o conteúdo do keyframe do marcador (partida ou chegada) com o
   * raio de tela de SNAP_DISTANCES, ou só a grade de twips com o ímã desligado.
   */
  const hintPoint = (e: { clientX: number; clientY: number }): Point => {
    const site = props.hints?.site;
    const layer = scene.layers[props.selectedLayer];
    const content = site && layer?.keyframes[site.role === 'start' ? site.key : site.key + 1];
    const p = toStage(e);
    return content ? hintDropPoint(content, p, props.snap.snapToObjects ? SNAP_DISTANCES.objects * snapPixel : null) : p;
  };
  const hintMoved = (e: { clientX: number; clientY: number }) => {
    const live = hintDragRef.current;
    if (!live) return;
    const to = hintPoint(e);
    if (to[0] === live.to[0] && to[1] === live.to[1]) return;
    hintDragRef.current = { index: live.index, to };
    setHintDrag(hintDragRef.current);
  };
  /** Soltar o marcador: dentro da vista do documento (o pasteboard sem as barras de rolagem) fica no ponto; fora dela tira o par. */
  const hintReleased = (e: { clientX: number; clientY: number; currentTarget: HTMLElement }) => {
    const live = hintDragRef.current;
    if (!live) return;
    hintDragRef.current = null;
    setHintDrag(null);
    const r = e.currentTarget.getBoundingClientRect();
    const [x, y] = [e.clientX - r.left, e.clientY - r.top];
    const inside = x >= 0 && y >= 0 && x < e.currentTarget.clientWidth && y < e.currentTarget.clientHeight;
    props.onHintDrop?.(live.index, inside ? hintPoint(e) : null);
  };

  /** O ponto da vista sob o mouse: o do palco menos o deslocamento da edição de símbolo. */
  const toStage = (e: { clientX: number; clientY: number }): Point => {
    const r = canvasRef.current!.getBoundingClientRect();
    return viewToDocument([e.clientX, e.clientY], [r.left, r.top], scale, viewOffset);
  };
  // O cinza recebe o mouse como o palco (ou não, com o Pasteboard desligado); a captura do ponteiro vai sempre para o canvas, venha o aperto dele ou do cinza.
  const pasteboardInput: PasteboardInput = { pasteboard: props.pasteboard, isolated: !!editing?.isolated };
  const capture = (e: { pointerId: number }) => canvasRef.current!.setPointerCapture(e.pointerId);
  /** O cursor de um arraste do palco: o canvas e, com o cinza recebendo o mouse, também o `.pasteboard` (o cursor não troca ao sair do palco). */
  const setDragCursor = (el: HTMLElement, cursor: string) => {
    el.style.cursor = cursor;
    const pb = pasteboardRef.current;
    if (pb && grayReceivesMouse(pasteboardInput) && activeTool !== 'hand') pb.style.cursor = cursor;
  };
  // A caixa escondida que recebe o teclado da edição (letras, teclas mortas e IME chegam compostos): fica no cursor, com o foco, e some com a edição.
  const textSession = props.text?.session ?? null;
  useLayoutEffect(() => {
    const sink = sinkRef.current;
    const canvas = canvasRef.current;
    if (!sink || !canvas || !textSession) return;
    const element = textFrameContentAt(doc, textSession.layer, textSession.frame)?.elements[textSession.element];
    if (!element?.text) return;
    const box = caretBox(element.text, editLayoutOf(element.text), fontEnvironment(), textSession.caret);
    const m = element.matrix ?? IDENTITY;
    const [x, y] = applyMatrix(m, [box.x, box.top]);
    const r = canvas.getBoundingClientRect();
    const [ox, oy] = viewOffset;
    sink.style.left = `${r.left + (x + ox) * scale}px`;
    sink.style.top = `${r.top + (y + oy) * scale}px`;
    sink.style.height = `${Math.max(8, (box.bottom - box.top) * scale)}px`;
  });
  // Sem o foco (o clique no canvas o tira) a caixa o retoma, a menos que ele esteja num campo de verdade (Properties, Library...).
  useEffect(() => {
    const sink = sinkRef.current;
    if (!sink || !textSession) return;
    const active = document.activeElement;
    if (active !== sink && (!active || active === document.body || active.tagName === 'CANVAS')) sink.focus({ preventScroll: true });
  });
  /** O texto que a caixa entrega: de uma vez (teclas mortas, insertText) ou ao confirmar a composição. */
  const sinkTyped = (sink: HTMLTextAreaElement) => {
    const value = sink.value;
    sink.value = '';
    setComposing('');
    if (value !== '') props.text?.typed(value);
  };
  /**
   * Os textos do painel Info para um ponto da janela: o ponto do documento (X e Y do mouse, a cena na edição no lugar, o símbolo na isolada) e a cor
   * guardada do que está mais em cima (R, G, B, A; na edição no lugar de um grupo só a camada editada conta). Só calcula com um Info montado ouvindo.
   */
  const infoTextsAt = (e: { clientX: number; clientY: number }) => {
    const p = toStage(e);
    const at = infoCursorPoint(p, editing || props.screen ? { offset: viewOffset, isolated: props.infoIsolated ?? null } : null);
    const color = infoColorTexts(
      infoColorAt(doc, p, { frame: currentFrame, selection, ...(editing && editing.layer !== null ? { onlyLayer: editing.layer } : {}), pixel: 1 / scale, pixelOf: bitmapStoredPixel }),
    );
    return { x: formatInfoCursor(at[0]), y: formatInfoCursor(at[1]), ...color };
  };
  /** O mouse está na área da vista (palco ou cinza), não na barra de rolagem. */
  const inView = (e: { clientX: number; clientY: number }): boolean => {
    const pb = pasteboardRef.current;
    if (!pb || !canvasRef.current) return false;
    const r = pb.getBoundingClientRect();
    return e.clientX >= r.left && e.clientY >= r.top && e.clientX - r.left < pb.clientWidth && e.clientY - r.top < pb.clientHeight;
  };
  /** Rola a vista pelo quanto o mouse andou desde o aperto; no Fit in Window não há barras e não rola. */
  const panView = (el: HTMLElement, from: ViewPan, at: { clientX: number; clientY: number }): void => {
    if (props.fitInWindow) return;
    el.scrollLeft = from.scroll[0] - (at.clientX - from.client[0]);
    el.scrollTop = from.scroll[1] - (at.clientY - from.client[1]);
  };
  /** Uma ferramenta tem um gesto em curso com o botão apertado: o botão do meio não o interrompe. */
  const pressBusy = (): boolean =>
    !!drag || !!hintDragRef.current || !!lassoMoveRef.current || !!lassoRef.current?.button || !!guideDrag || !!penRef.current?.path.press || !!heldButton();
  const endPan = (): void => {
    const pan = panRef.current;
    panRef.current = null;
    const el = pasteboardRef.current;
    if (pan && el?.hasPointerCapture(pan.pointerId)) el.releasePointerCapture(pan.pointerId);
    setPanning(false);
  };
  /** O botão da ferramenta soltou com outro ainda apertado (o navegador não manda pointerup): termina o gesto dela como um soltar de verdade neste ponto. */
  const endToolPress = (e: PointerEvent<HTMLElement>): void => {
    const n = e.nativeEvent;
    e.target.dispatchEvent(
      new PointerEvent('pointerup', {
        bubbles: true,
        cancelable: true,
        composed: true,
        pointerId: n.pointerId,
        pointerType: n.pointerType,
        isPrimary: n.isPrimary,
        clientX: n.clientX,
        clientY: n.clientY,
        screenX: n.screenX,
        screenY: n.screenY,
        button: 0,
        buttons: 0,
        shiftKey: n.shiftKey,
        ctrlKey: n.ctrlKey,
        altKey: n.altKey,
        metaKey: n.metaKey,
      }),
    );
  };
  /** Aplica uma entrada à regra de quem fica com o gesto e guarda o estado novo. */
  const pressStep = (input: StagePressInput) => {
    const r = stagePressStep(pressRef.current, input);
    pressRef.current = r.state;
    return r;
  };
  /**
   * O botão direito foi apertado na vista. O menu abre ao SOLTAR, pelo que está sob o ponto de soltar (apertar no preenchimento e soltar no vazio abre o do
   * vazio); com o esquerdo apertado num arraste, ou outro gesto em curso, o direito não faz nada (middrag). A barra de rolagem não conta. Os ouvintes ficam na janela: o
   * soltar pode ser fora do elemento. Sempre o tratador mais novo (stageMenuRelease), porque a seleção pode mudar entre apertar e soltar.
   */
  const beginStageMenuPress = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    if (e.clientX - r.left >= e.currentTarget.clientWidth || e.clientY - r.top >= e.currentTarget.clientHeight) return;
    if ((e.buttons & 1) !== 0 || drag || hintDragRef.current || lassoRef.current || lassoMoveRef.current || guideDrag) return;
    const done = (ev: globalThis.PointerEvent) => {
      window.removeEventListener('pointerup', done, true);
      window.removeEventListener('pointercancel', cancel, true);
      if (ev.button === 2) stageMenuRelease.current(ev);
    };
    const cancel = () => {
      window.removeEventListener('pointerup', done, true);
      window.removeEventListener('pointercancel', cancel, true);
    };
    window.addEventListener('pointerup', done, true);
    window.addEventListener('pointercancel', cancel, true);
  };
  const stageMenuRelease = useRef<(e: { clientX: number; clientY: number }) => void>(() => undefined);
  stageMenuRelease.current = (ev) => {
    if (!inView(ev)) return;
    const at = { x: ev.clientX, y: ev.clientY };
    const p = toStage(ev);
    // O marcador de shape hint abre o menu dele, antes de qualquer outra coisa; fora de um marcador abre o do palco.
    if (activeTool === 'selection' && props.hints && props.onHintMenu) {
      const index = hintAt(props.hints.markers, p, HINT_HIT_RADIUS / scale);
      if (index !== null) {
        props.onHintMenu(index, at);
        return;
      }
    }
    if (!props.onStageMenu) return;
    // Com a edição de texto aberta e o clique dentro do campo, o menu é o do texto (Cut, Copy, Paste, Select All, Check Spelling).
    const editedField = props.text?.session ? frameContentAt(doc, props.text.session.layer, props.text.session.frame)?.elements[props.text.session.element] : undefined;
    if (editedField && hitsText(editedField, p, tolerance)) {
      props.onStageMenu(at, textEditMenuTarget());
      return;
    }
    const input = { doc, shown: shownDoc, selection, frame: currentFrame, p, tolerance, pixel: 1 / scale, keys: selectionKeys(doc) };
    if (stageContextMode(activeTool, props.playing) === 'empty') {
      // A Pen no vazio termina o caminho aberto, como o Esc; sobre uma forma o caminho continua. Nada é selecionado nem solto.
      if (activeTool === 'pen' && penRef.current && !penRef.current.path.closed && stageContextPick(input).kind === 'none') penStep({ kind: 'end' });
      props.onStageMenu(at, 'empty');
      return;
    }
    // Como o aperto do palco: encerra a soma das setas e tira as células; nada disso é passo de Desfazer.
    props.onStagePress({ shift: false });
    const pick = stageContextPick(input);
    let after: Doc = doc;
    let result: PlacedSelection | null = selection;
    // 'keep': a seleção fica como está; o App só devolve as células do trecho dela, que o aperto tirou (o Insert > Shape Tween do menu as lê).
    if (pick.kind === 'keep' && selection) props.onSelectionChange(selection);
    else if (pick.kind === 'relift') {
      props.onSelectionChange(pick.selection);
      result = pick.selection;
    } else if (pick.kind === 'select') {
      after = selection ? props.onCommitSelection() : doc;
      props.onSelectionChange(pick.selection);
      if (!editing) props.onSelectLayer(pick.layer);
      result = pick.selection;
    } else if (pick.kind === 'none') {
      if (selection) after = props.onCommitSelection();
      result = null;
    }
    props.onStageMenu(at, stageMenuTarget(after, result));
  };
  /**
   * Arrasta uma guia: a nova da régua (`index` null) ou uma existente. Soltar na vista (palco ou cinza) cria ou move; soltar na régua ou fora da vista não cria e tira a
   * existente. Nenhum passo de Desfazer (o App só grava o documento). Os ouvintes ficam na janela: o arraste sai do elemento onde começou.
   */
  const startGuideDrag = (direction: Guide['direction'], index: number | null) => {
    const along = (ev: { clientX: number; clientY: number }): number => {
      const p = toStage(ev);
      return direction === 'vertical' ? p[0] : p[1];
    };
    let moved = false;
    setGuideDrag({ direction, index, at: props.guides.placed.active.find((g) => g.index === index)?.at ?? null });
    const finish = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', finish);
      setGuideDrag(null);
    };
    const onMove = (ev: globalThis.PointerEvent) => {
      moved = true;
      setGuideDrag({ direction, index, at: inView(ev) ? along(ev) : null });
    };
    const onUp = (ev: globalThis.PointerEvent) => {
      finish();
      const inside = inView(ev);
      if (index === null) {
        if (inside) props.guides.onCreate(direction, props.guides.valueAt(direction, toStage(ev)));
      } else if (moved) {
        if (inside) props.guides.onMove(index, props.guides.valueAt(direction, toStage(ev)));
        else props.guides.onRemove(index);
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', finish);
  };
  if (props.api) {
    props.api.current = {
      clientToView: (x, y) => {
        // Com o cinza recebendo o mouse a vista é a área cliente do `.pasteboard` (sem as barras de rolagem, como o viewCenter); senão, só o palco.
        const pb = pasteboardRef.current;
        if (pb && grayReceivesMouse(pasteboardInput)) {
          const pr = pb.getBoundingClientRect();
          const left = pr.left + pb.clientLeft;
          const top = pr.top + pb.clientTop;
          if (x < left || x > left + pb.clientWidth || y < top || y > top + pb.clientHeight) return null;
          return toStage({ clientX: x, clientY: y });
        }
        const r = canvasRef.current?.getBoundingClientRect();
        if (!r || x < r.left || x > r.right || y < r.top || y > r.bottom) return null;
        return toStage({ clientX: x, clientY: y });
      },
      viewCenter: () => {
        const pb = pasteboardRef.current;
        const pr = pb?.getBoundingClientRect();
        if (!pb || !pr) return null;
        return toStage({ clientX: pr.left + pb.clientLeft + pb.clientWidth / 2, clientY: pr.top + pb.clientTop + pb.clientHeight / 2 });
      },
      measure: () => {
        // No commit em que a unidade da régua mudou a vista medida é a de antes dela (unitSeen).
        if (unitChange.current) return unitChange.current;
        const pb = pasteboardRef.current;
        if (!pb || outer.w === 0 || outer.h === 0) return null;
        const space = viewSpace();
        return { space, frame: scrollFrame(space, zoom, [pb.scrollLeft, pb.scrollTop], props.fitInWindow) };
      },
      setFrame: (frame) => {
        pendingFrame.current = frame;
        setFrameTick((t) => t + 1);
      },
      beginTransition: transition.begin,
    };
  }

  /** Camadas de cima para baixo que podem ser selecionadas no quadro atual (visíveis, destravadas e com quadro: pickableLayers). */
  const selectableLayers = (d: Doc) => pickableLayers(d.timelines[0]!, currentFrame).map((i) => ({ l: d.timelines[0]!.layers[i]!, i }));
  /**
   * Os keyframes que os gestos da Selection e do Lasso alcançam, de cima para baixo: com o Edit Multiple Frames os que cobrem algum quadro do
   * intervalo, senão as camadas de selectableLayers. `at` = o keyFrameId (o quadro atual quando é o keyframe do cursor).
   */
  const selectionKeys = (d: Doc): readonly StageKey[] => props.multiFrame?.keys ?? currentKeys(d.timelines[0]!, currentFrame);
  /** O que um clique em p seleciona no desenho solto da camada: numa camada em contorno o miolo do preenchimento não conta (outlinePartsAt). */
  const partsFor = (layer: Layer | undefined, shape: Shape, p: Point, double: boolean) =>
    layer?.outline ? outlinePartsAt(shape, p, tolerance, 1 / scale, double) : partsAt(shape, p, tolerance, double);

  /**
   * O que o mover precisa do aperto para grudar: os alvos de tudo menos a seleção (`d` é o documento em que ela está, `layer` a camada), o ponto
   * da seleção que gruda (o vértice, a aresta ou o centro mais perto do mouse, com o raio maior de moveSnapSource) e a caixa dela. Com o ímã e o
   * Snap Align desligados não há o que montar.
   */
  const moveSetup = (d: Doc, layer: number, content: FrameContent, sel: FrameSelection, p: Point): MoveSetup => {
    if (!props.snap.snapToObjects && !props.snap.snapAlign && !pointSnapOn) return { others: NO_SNAP_TARGETS, source: p, box: null };
    const box = selectionBox(content, sel);
    const others = targetsFor(d, { selection: placeFrameSelection({ layer, frame: currentFrame }, sel), includeSelection: false });
    const radius = SNAP_DISTANCES.sourceFactor * SNAP_DISTANCES.objects * snapPixel;
    // Uma instância sozinha gruda pelo ponto de transformação, de onde o mouse a pegou.
    const source = instanceMoveSource(content, sel) ?? moveSnapSource(selectionSnapTargets(content, sel), box && boxCenter(box), p, radius);
    return { others, box, source };
  };

  /** O mesmo de moveSetup para a seleção de várias camadas: os alvos sem nenhuma parte, o ponto que gruda em qualquer uma e a caixa de tudo. */
  const moveSetupStage = (d: Doc, sel: PlacedSelection, p: Point): MoveSetup => {
    if (!props.snap.snapToObjects && !props.snap.snapAlign && !pointSnapOn) return { others: NO_SNAP_TARGETS, source: p, box: null };
    const box = stageSelectionBox(d, sel);
    const others = targetsFor(d, { selection: sel, includeSelection: false });
    const radius = SNAP_DISTANCES.sourceFactor * SNAP_DISTANCES.objects * snapPixel;
    return { others, box, source: moveSnapSource(stageSelectionSnapTargets(d, sel), box && boxCenter(box), p, radius) };
  };

  /**
   * O arraste da seleção com o mouse em `p`: o deslocamento no twip, com o Snap to Objects e o Snap Align (snapMove); `null` se o mouse não saiu do
   * ponto do aperto (um clique não gruda nem anda a seleção). Sem nenhum dos dois ligados o deslocamento é o do mouse.
   */
  const moveSnapAt = (d: Extract<Drag, { mode: 'move' }>, p: Point): MoveSnap | null => {
    const delta: Point = [p[0] - d.start[0], p[1] - d.start[1]];
    const raw = quantize(delta);
    if (raw[0] === 0 && raw[1] === 0) return null;
    return snapMove({ ...d.snap, stage: editing?.isolated ? null : { width: doc.width, height: doc.height, ...(viewOffset[0] !== 0 || viewOffset[1] !== 0 ? { origin: [-viewOffset[0], -viewOffset[1]] as Point } : {}) }, delta, settings: props.snap, distances: SNAP_DISTANCES, pixel: snapPixel, align: props.grid.align, ...(guideSnap ? { guides: guideSnap } : {}), ...(gridSnap ? { grid: gridSnap } : {}), ...(pixelSnap ? { pixels: pixelSnap } : {}) });
  };

  /** `reshape`: bordas e cantos de algo não selecionado remodelam (só a Selection; a Free Transform não). */
  const startSelectionDrag = (e: PointerEvent<HTMLElement>, p: Point, reshape = true) => {
    // Clique sobre a seleção atual (a parte levantada ou um grupo selecionado): arrastar move a seleção toda.
    const selected = selection && selection.frame === currentFrame ? frameContentAt(doc, selection.layer, mainKeyFrame(selection)) : undefined;
    // Apertar sobre qualquer parte da seleção (de qualquer camada) arrasta a seleção toda.
    if (selection && selected && !e.shiftKey && stageSelectionHit(shownDoc, selection, p, tolerance)) {
      const sel = frameSelectionOf(selection);
      const multi = isMultiLayer(selection);
      setDrag({
        mode: 'move',
        start: p,
        recorded: false,
        origin: { content: selected, sel },
        offset: [0, 0],
        copy: false,
        snap: multi ? moveSetupStage(doc, selection, p) : moveSetup(doc, selection.layer, selected, sel, p),
        ring: null,
        guides: [],
        ...(multi ? { multi: { doc, selection } } : {}),
      });
      return;
    }
    if (selection && selection.frame === currentFrame && clickAddsToSelection(e.shiftKey, props.prefs) && !stageSelectionChanged(selection)) {
      // Shift+clique (ou o clique, com Shift select desmarcada) num objeto de qualquer camada, com a seleção parada: soma, ou tira se já estava selecionado (a camada dele vira a atual).
      const keys = selectionKeys(doc);
      const edit = shiftClickOnLayers(doc, selection, p, tolerance, 1 / scale, keys);
      if (edit) {
        if (edit.doc !== doc) {
          // O Shift+clique pode ter fundido a cor repintada no conteúdo de qualquer keyframe alcançado.
          for (const key of keys) {
            const next = frameContentAt(edit.doc, key.layer, key.frame)!;
            const was = frameContentAt(doc, key.layer, key.frame)!;
            if (next.shape !== was.shape || next.elements !== was.elements) props.onContentChange(key.layer, key.frame, next);
          }
        }
        props.onSelectionChange(edit.selection);
        if (!editing) props.onSelectLayer(edit.current!);
        return;
      }
      // Nada clicável sob o mouse: o Shift+arraste soma o retângulo à seleção parada, sem soltá-la. Sem Shift (Shift select desmarcada) o clique no vazio segue como sempre.
      if (e.shiftKey) {
        setDrag({ mode: 'marquee', start: p, end: p, add: selection });
        return;
      }
    }
    const committed = selection ? props.onCommitSelection() : doc;
    for (const { layer: i, frame: at } of selectionKeys(committed)) {
      // Um grupo está em cima do desenho solto: ele ganha, mesmo sobre uma borda ou um canto.
      const content = frameContentAt(committed, i, at)!;
      // Num keyframe que não é o do cursor a seleção nasce com `keyFrame` e anda pelo caminho de várias partes.
      const place = (sel: FrameSelection) => (at === currentFrame ? placeFrameSelection({ layer: i, frame: currentFrame }, sel) : placeKeySelection(currentFrame, { layer: i, frame: at }, sel));
      const multiMove = (sel: FrameSelection) => {
        const placed = place(sel);
        return { snap: moveSetupStage(committed, placed, p), multi: { doc: committed, selection: placed } };
      };
      // O travado (Modify > Arrange > Lock) não existe para a Selection: o clique passa para o que está embaixo. O teste de clique é na vista.
      const g = pickableGroupAt(frameContentAt(shownOf(committed), i, at)!.elements, p, tolerance);
      if (g !== null) {
        const sel = groupsOnly(content.shape, [g]);
        props.onSelectLayer(i);
        props.onSelectionChange(place(sel));
        setDrag({ mode: 'move', start: p, recorded: false, origin: { content, sel }, offset: [0, 0], copy: false, ring: null, guides: [], ...(at === currentFrame ? { snap: moveSetup(committed, i, content, sel, p) } : multiMove(sel)) });
        return;
      }
      let shape = content.shape;
      // Bordas e cantos de algo não selecionado: arrastar remodela.
      const hit = reshape ? reshapeTargetAt(shape, p, tolerance) : null;
      const edge = hit?.kind === 'edge' ? hit : null;
      if (hit) {
        let target: ReshapeTarget = hit;
        // Ctrl ou Alt apertado no meio de uma borda cria um canto ali (o Alt faz o mesmo que o Ctrl).
        const insertsCorner = !!edge && insertsCornerOnPress({ alt: e.altKey, ctrl: e.ctrlKey });
        // O clique parado no meio de uma reta não muda o desenho e não seleciona nada (cornerClick).
        let click: Shape | null = null;
        if (insertsCorner) {
          setDragCursor(e.currentTarget, CURSOR_VERTEX);
          props.onCheckpoint('selection.reshape');
          const before = shape;
          const inserted = insertCorner(shape, edge!.edge, edge!.t);
          shape = inserted.shape;
          click = cornerClick(before, edge!.edge, shape);
          target = { kind: 'vertex', vertex: inserted.vertex };
          props.onShapeChange(i, at, shape);
        }
        props.onSelectLayer(i);
        const snap = objectsOn ? targetsFor(committed, { selection: null, includeSelection: true, replaceShape: { layer: i, shape: reshapeSnapShape(shape, target) } }) : pointSnapOn ? NO_SNAP_TARGETS : null;
        // `frame: at` = o keyframe alcançado: com o Edit Multiple Frames pode não ser o do cursor, e é nele que o remodelar grava.
        setDrag({ mode: 'press', start: p, at: p, layer: i, frame: at, base: shape, target, moved: false, recorded: insertsCorner, snap, click });
        return;
      }
      const parts = partsFor(scene.layers[i], shape, p, false);
      if (!parts) continue;
      const sel: FrameSelection = { lifted: lift(shape, parts), groups: [] };
      props.onSelectLayer(i);
      props.onSelectionChange(place(sel));
      // Como no original, clicar e arrastar um preenchimento não selecionado já o move.
      setDrag({ mode: 'move', start: p, recorded: false, origin: { content, sel }, offset: [0, 0], copy: false, ring: null, guides: [], ...(at === currentFrame ? { snap: moveSetup(committed, i, content, sel, p) } : multiMove(sel)) });
      return;
    }
    // A instância de um quadro do meio de um Classic Tween não se seleciona (o clique parado não faz nada); arrastar cria o keyframe e a move.
    if (reshape && activeTool === 'selection' && !editing && !props.multiFrame) {
      const mid = interpolatedElementAt(shownScene, currentFrame, p, tolerance);
      if (mid !== null) {
        setDrag({ mode: 'interpolated', start: p, layer: mid });
        return;
      }
    }
    setDrag({ mode: 'marquee', start: p, end: p });
  };

  /**
   * A caixa e o ponto da Free Transform para a seleção atual (null = sem caixa): a da parte solta, sem grupos; um grupo ou Drawing Object
   * sozinho tem a caixa dele, que gira junto; vários elementos ou parte solta + elemento têm uma caixa só, sem traço; com a seleção
   * em várias camadas ou keyframes a caixa é uma só, sem traço, de tudo (stageTransformView). Um elemento sozinho noutro keyframe é o caso de um só.
   */
  const freeTransformView = (): TransformView | null => {
    if (!selection || selection.frame !== currentFrame) return null;
    if (hasOtherParts(selection)) return stageTransformView(doc, selection);
    if (!selection.groups?.length) return transformView(selection.lifted);
    const content = frameContentAt(doc, selection.layer, mainKeyFrame(selection));
    return content ? frameTransformView(content, frameSelectionOf(selection)) : null;
  };

  /** O Distort aceita a seleção de agora (forma solta ou Drawing Object): o Ctrl no modo livre só faz o Distort com ela. */
  const canDistortNow = (): boolean => {
    if (!selection || selection.frame !== currentFrame) return false;
    if (hasOtherParts(selection)) return distortEnvelopeEnabled(doc, selection);
    const content = frameContentAt(doc, selection.layer, mainKeyFrame(selection));
    return !!content && canDistortFrame(content, frameSelectionOf(selection));
  };

  /** A zona sob p com o modo ligado e, no modo livre, o Ctrl sobre uma alça = Distort (o cursor e o aperto concordam). */
  const freeTransformZoneAt = (view: TransformView, p: Point, ctrl: boolean): TransformZone | null => {
    const zone = zoneAt(view, p, 1 / scale, props.freeTransformMode);
    return zone && ctrl && !props.freeTransformMode ? ctrlDistortZone(zone, canDistortNow()) : zone;
  };

  /** Com a seleção em vários quadros o passo da Free Transform devolve no Desfazer a camada atual de antes. */
  const transformStepExtras = (): CheckpointBefore | undefined => (!editing && isMultiFrame(selection) ? { restoresLayers: true } : undefined);

  /** Free Transform: uma zona da caixa começa o arraste; fora de todas, solta a seleção e segue como a Selection. */
  const startFreeTransformDrag = (e: PointerEvent<HTMLElement>, p: Point) => {
    const mods = { shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey };
    const mode = props.freeTransformMode;
    if (selection && selection.frame === currentFrame && hasOtherParts(selection)) {
      // Várias camadas ou keyframes: uma caixa só e a mesma transformação em cada parte.
      const gesture = beginStageGesture(doc, selection, p, 1 / scale, mode, mods);
      if (gesture) {
        liveGesture.current = gesture;
        setDrag({ mode: 'stageTransform', gesture, recorded: false });
        props.onDragActiveChange(true);
        return;
      }
    } else if (selection && selection.frame === currentFrame) {
      if (selection.groups?.length) {
        // Um grupo ou Drawing Object sozinho, ou vários elementos / parte solta + elemento: o gesto muda a matriz deles, o conteúdo não é refeito.
        const content = frameContentAt(doc, selection.layer, mainKeyFrame(selection));
        const sel = frameSelectionOf(selection);
        const gesture = content && (beginElementGesture(content, sel, p, 1 / scale, mode, mods) ?? beginMultiGesture(content, sel, p, 1 / scale, mode, mods));
        if (gesture) {
          liveGesture.current = gesture;
          setDrag({ mode: 'elementTransform', gesture, recorded: false, pivotSnap: pivotSnapFor(gesture.zone, gesture.view), ring: null });
          props.onDragActiveChange(true);
          return;
        }
      } else {
        const gesture = beginGesture(selection.lifted, p, 1 / scale, mode, mods);
        if (gesture) {
          liveGesture.current = gesture;
          setDrag({ mode: 'transform', gesture, recorded: false, pivotSnap: pivotSnapFor(gesture.zone, transformView(selection.lifted)), ring: null });
          props.onDragActiveChange(true);
          return;
        }
      }
    }
    startSelectionDrag(e, p, false);
  };

  /**
   * O mouse (ou o Alt e o Ctrl) mudou no arraste da seleção: tudo parte da seleção do aperto. Sem `copy` o conteúdo e a seleção andam ao
   * vivo; com `copy` ficam como no aperto e só a prévia da cópia anda (o Alt no instante de soltar é que decide). O passo de
   * Desfazer é gravado no primeiro movimento de verdade, com a seleção do aperto.
   */
  /** Manda o conteúdo de cada camada da seleção cujos grupos andaram (a forma solta só anda na seleção levantada, o documento não muda). */
  const changedGroups = (to: Doc, sel: PlacedSelection) => {
    for (const part of stageParts(sel)) {
      if (!part.selection.groups.length) continue;
      const at = stagePartFrame(sel, part);
      const content = frameContentAt(to, part.layer, at);
      if (content) props.onContentChange(part.layer, at, content);
    }
  };
  /** Alt ou Ctrl copia só com a Selection. */
  const mayCopy = (): boolean => activeTool === 'selection';
  /** Com várias camadas o passo do arraste devolve no Desfazer a camada atual de antes e no Refazer a de depois. */
  const moveStepExtras = (d: Extract<Drag, { mode: 'move' }>): CheckpointBefore | undefined =>
    d.multi && !editing && isMultiLayer(d.multi.selection) ? { restoresLayers: true } : undefined;
  const continueMove = (d: Extract<Drag, { mode: 'move' }>, offset: Point, copy: boolean, snapState: { ring: Snapped | null; guides: readonly AlignGuide[] } = d) => {
    if (!selection) return;
    if (offset[0] === d.offset[0] && offset[1] === d.offset[1] && copy === d.copy) return;
    // Um tremor de volta ao ponto do aperto (ou o Alt antes de o mouse andar) ainda não é arraste.
    if (!d.recorded && offset[0] === 0 && offset[1] === 0) return;
    // O passo só é gravado no primeiro movimento ao vivo; a prévia da cópia espera o soltar (recordsOnDrag).
    const record = recordsOnDrag(d.recorded, offset, copy);
    if (record) props.onCheckpoint('selection.move', moveStepExtras(d));
    setDrag({ ...d, offset, copy, recorded: d.recorded || record, ring: snapState.ring, guides: snapState.guides });
    if (d.multi) {
      // A seleção de várias camadas anda ao vivo, cada parte na própria camada. Na cópia o desenho e a seleção ficam como no aperto.
      if (copy) {
        if (!d.copy && (d.offset[0] !== 0 || d.offset[1] !== 0)) {
          changedGroups(d.multi.doc, d.multi.selection);
          props.onSelectionChange(d.multi.selection);
        }
        return;
      }
      const edit = moveStageSelection(d.multi.doc, d.multi.selection, offset[0], offset[1]);
      changedGroups(edit.doc, d.multi.selection);
      props.onSelectionChange(edit.selection);
      return;
    }
    const { content, sel } = d.origin;
    if (copy) {
      // Vindo de um movimento ao vivo, volta ao aperto: o original fica onde estava, selecionado.
      if (!d.copy && (d.offset[0] !== 0 || d.offset[1] !== 0)) {
        if (sel.groups.length) props.onContentChange(selection.layer, mainKeyFrame(selection), content);
        props.onSelectionChange(placeFrameSelection(selection, sel));
      }
      return;
    }
    const edit = moveFrameSelection(content, sel, offset[0], offset[1]);
    if (sel.groups.length) props.onContentChange(selection.layer, selection.frame, edit.content);
    props.onSelectionChange(placeFrameSelection(selection, edit.selection!));
  };

  /**
   * Soltou o botão no arraste da seleção. Alt ou Ctrl apertado nesse instante (só com a Selection) copia: o original fica, a cópia funde
   * onde parou e fica selecionada (duplicateFrameSelection); senão a seleção vai para onde o mouse parou. Um passo de Desfazer só se o
   * mouse saiu do lugar; Alt+clique sem mover não faz nada.
   */
  const finishMove = (d: Extract<Drag, { mode: 'move' }>, p: Point, e: PointerEvent<HTMLCanvasElement>) => {
    if (!selection) return;
    // O soltar também gruda, como o último movimento (moveSnapAt).
    // Com o Pasteboard desligado só vale solto no palco; solto no cinza a seleção volta (offset zero cai no 'discard').
    const offset = moveReleaseOffset(moveSnapAt(d, p)?.offset ?? quantize([p[0] - d.start[0], p[1] - d.start[1]]), pasteboardInput, onStage(p, { width: doc.width, height: doc.height }, viewOffset));
    // Soltar no ponto do aperto não deixa passo (moveRelease): sem nada gravado nada muda; gravado ao vivo, o aperto volta e o passo sai.
    const release = moveRelease(d.recorded, offset);
    if (release === 'none') return;
    if (release === 'discard') {
      if (d.multi) {
        changedGroups(d.multi.doc, d.multi.selection);
        props.onSelectionChange(d.multi.selection);
      } else {
        if (d.origin.sel.groups.length) props.onContentChange(selection.layer, selection.frame, d.origin.content);
        props.onSelectionChange(placeFrameSelection(selection, d.origin.sel));
      }
      props.onDiscardStep();
      return;
    }
    if (d.multi) {
      // Várias camadas: um passo Move (ou Duplicate, com Alt ou Ctrl); cada parte funde na própria camada e a atual vira a mais de baixo com forma solta.
      const copies = mayCopy() && copiesOnRelease({ alt: e.altKey, ctrl: e.ctrlKey });
      const edit = copies
        ? duplicateStageSelection(d.multi.doc, d.multi.selection, offset[0], offset[1])
        : moveStageSelection(d.multi.doc, d.multi.selection, offset[0], offset[1]);
      if (!edit) return;
      if (release === 'record') props.onCheckpoint(copies ? 'selection.duplicate' : 'selection.move', moveStepExtras(d));
      else props.onRenameStep(copies ? 'selection.duplicate' : 'selection.move');
      if (copies) {
        // A cópia solta funde no desenho: toda camada com parte muda de conteúdo.
        for (const part of stageParts(d.multi.selection)) {
          const at = stagePartFrame(d.multi.selection, part);
          const content = frameContentAt(edit.doc, part.layer, at);
          if (content) props.onContentChange(part.layer, at, content);
        }
      } else {
        props.onStepReplay([{ kind: 'move', dx: offset[0], dy: offset[1] }]);
        changedGroups(edit.doc, d.multi.selection);
      }
      props.onSelectionChange(edit.selection);
      if (!editing && edit.current !== null) props.onSelectLayer(edit.current);
      return;
    }
    const { content, sel } = d.origin;
    const copies = mayCopy() && copiesOnRelease({ alt: e.altKey, ctrl: e.ctrlKey });
    const edit: FrameEdit = copies
      ? (duplicateFrameSelection(content, sel, offset[0], offset[1]) ?? { content, selection: sel })
      : moveFrameSelection(content, sel, offset[0], offset[1]);
    // O passo já gravado no arraste (continueMove) ganha o nome de agora: Alt ao soltar é Duplicate, sem Alt é Move.
    if (release === 'record') props.onCheckpoint(copies ? 'selection.duplicate' : 'selection.move');
    else props.onRenameStep(copies ? 'selection.duplicate' : 'selection.move');
    // O Duplicate não se repete; a Move guarda o deslocamento total do arraste.
    if (!copies) props.onStepReplay([{ kind: 'move', dx: offset[0], dy: offset[1] }]);
    if (copies || sel.groups.length) props.onContentChange(selection.layer, selection.frame, edit.content);
    props.onSelectionChange(edit.selection && placeFrameSelection(selection, edit.selection));
  };

  /**
   * O Snap to Objects do ponto de transformação (só no gesto dele, com o ímã ligado): os alvos de tudo no palco, com a seleção onde está, e a caixa e o
   * ponto de partida (snapPivot). Nos outros gestos e com o ímã desligado, null.
   */
  const pivotSnapFor = (zone: TransformZone, view: TransformView): PivotSnap | null =>
    zone.kind === 'pivot' && (objectsOn || pointSnapOn) ? { targets: objectsOn ? targetsFor(doc, { selection, includeSelection: true }) : NO_SNAP_TARGETS, box: view.box, from: view.pivot } : null;

  /**
   * O mouse `p` de um gesto da Free Transform. No ponto de transformação gruda (snapPivot) e mostra sempre o círculo, livre com o ímã desligado; nos
   * outros gestos é o próprio mouse e não há círculo.
   */
  const transformMouse = (zone: TransformZone, pivotSnap: PivotSnap | null, p: Point): { point: Point; ring: Snapped | null } => {
    if (zone.kind !== 'pivot') return { point: p, ring: null };
    const ring: Snapped = pivotSnap ? snapPivot(pivotSnap.targets, pivotSnap.box, pivotSnap.from, p, objectsOn ? SNAP_DISTANCES.objects * snapPixel : 0, pointSnaps) : { point: p, snapped: false };
    return { point: ring.point, ring };
  };
  /** O raio do giro do ímã em pixels de tela (0 = desligado). */
  const rotationSnapPx = props.snap.snapToObjects ? SNAP_DISTANCES.rotation : 0;

  /**
   * O último gesto de cada tipo, mesmo entre dois quadros do React: o Distort guarda o último deslocamento aceito no gesto (stepGesture) e dois eventos
   * seguidos do mouse antes de redesenhar não podem perder o do primeiro.
   */
  const liveGesture = useRef<unknown>(null);

  /** O arraste da Free Transform num elemento: o primeiro movimento de verdade guarda o passo de Desfazer, e cada movimento parte da base. */
  /**
   * O movimento de um arraste do Envelope. Só guarda a prévia (o Envelope novo): a forma, a seleção e o Desfazer não mudam até soltar o botão.
   * O ponto (não a tangente) gruda pelo Snap to Objects e pelo Snap Align (snapMove com o ponto mostrado como origem e a caixa de tamanho zero nele).
   * Devolve false se o arraste não é de Envelope.
   */
  const continueEnvelope = (d: Extract<Drag, { mode: 'transform' | 'elementTransform' | 'stageTransform' }>, e: PointerEvent<HTMLCanvasElement>, p: Point): boolean => {
    const zone = d.gesture.zone;
    if (zone.kind !== 'envelope' || !selection) return false;
    const view = (d.mode === 'transform' ? transformView(d.gesture.base) : d.gesture.view).envelope;
    if (!view) return true;
    const start = d.gesture.start;
    if (!d.envelope && Math.hypot(p[0] - start[0], p[1] - start[1]) < DRAG_THRESHOLD_PX / scale) return true;
    let at = p;
    let ring: Snapped | null = null;
    if (zone.handle.kind === 'point' && (props.snap.snapToObjects || props.snap.snapAlign || pointSnapOn)) {
      const source = view.shown.points[zone.handle.index]!;
      const snapped = snapMove({
        others: targetsFor(doc, { selection, includeSelection: false }),
        source,
        box: { minX: source[0], minY: source[1], maxX: source[0], maxY: source[1] },
        stage: editing?.isolated ? null : { width: doc.width, height: doc.height, ...(viewOffset[0] !== 0 || viewOffset[1] !== 0 ? { origin: [-viewOffset[0], -viewOffset[1]] as Point } : {}) },
        delta: [p[0] - start[0], p[1] - start[1]],
        settings: props.snap,
        distances: SNAP_DISTANCES,
        pixel: snapPixel,
        align: props.grid.align,
        ...(guideSnap ? { guides: guideSnap } : {}),
        ...(gridSnap ? { grid: gridSnap } : {}),
        ...(pixelSnap ? { pixels: pixelSnap } : {}),
      });
      at = [start[0] + snapped.offset[0], start[1] + snapped.offset[1]];
      ring = snapped.ring;
    }
    const env = envelopeAfterDrag(view, zone, start, at, { shift: e.shiftKey, alt: e.altKey });
    if (env) setDrag({ ...d, envelope: { env, at, alt: e.altKey, ring } });
    return true;
  };

  /**
   * Soltar o botão num arraste do Envelope: agora sim a forma muda, com um passo de Desfazer (`freeTransform.envelope`) gravado com a seleção
   * de antes. Sem prévia (o mouse não saiu do aperto) ou sem deslocamento: nada.
   */
  const finishEnvelope = (d: Extract<Drag, { mode: 'transform' | 'elementTransform' | 'stageTransform' }>) => {
    const preview = d.envelope;
    if (!preview || !selection) return;
    const mods = { shift: false, alt: preview.alt };
    if (d.mode === 'transform') {
      const lifted = gestureAt(d.gesture, preview.at, mods);
      if (lifted === d.gesture.base) return;
      props.onCheckpoint('freeTransform.envelope', transformStepExtras());
      props.onSelectionChange({ ...selection, lifted });
    } else if (d.mode === 'elementTransform') {
      const edit = elementGestureAt(d.gesture, preview.at, mods);
      if (edit.content === d.gesture.content && edit.selection === d.gesture.sel) return;
      props.onCheckpoint('freeTransform.envelope', transformStepExtras());
      if (edit.content !== d.gesture.content) props.onContentChange(selection.layer, mainKeyFrame(selection), edit.content);
      props.onSelectionChange(edit.selection && placeFrameSelection(selection, edit.selection));
    } else {
      const edit = stageGestureAt(d.gesture, preview.at, mods);
      if (edit.selection === d.gesture.sel) return;
      props.onCheckpoint('freeTransform.envelope', transformStepExtras());
      if (edit.selection) changedGroups(edit.doc, edit.selection);
      props.onSelectionChange(edit.selection);
      if (!editing && edit.current !== null) props.onSelectLayer(edit.current);
    }
  };

  const continueElementTransform = (d: Extract<Drag, { mode: 'elementTransform' }>, e: PointerEvent<HTMLCanvasElement>, p: Point) => {
    if (continueEnvelope(d, e, p)) return;
    if (!selection) return;
    const moved = Math.hypot(p[0] - d.gesture.start[0], p[1] - d.gesture.start[1]) >= DRAG_THRESHOLD_PX / scale;
    if (!d.recorded && !moved) return;
    const at = transformMouse(d.gesture.zone, d.pivotSnap, p);
    const mods = { shift: e.shiftKey, alt: e.altKey };
    if (!d.recorded) props.onCheckpoint(freeTransformStepAction(d.gesture.zone.kind), transformStepExtras());
    const gesture = stepElementGesture((liveGesture.current as ElementGesture | null) ?? d.gesture, at.point, mods);
    liveGesture.current = gesture;
    if (!d.recorded || at.ring !== d.ring || gesture !== d.gesture) setDrag({ ...d, gesture, recorded: true, ring: at.ring });
    const edit = elementGestureAt(gesture, at.point, mods, rotationSnapPx);
    if (edit.content !== gesture.content) props.onContentChange(selection.layer, mainKeyFrame(selection), edit.content);
    props.onSelectionChange(edit.selection && placeFrameSelection(selection, edit.selection));
  };

  const continueTransform = (d: Extract<Drag, { mode: 'transform' }>, e: PointerEvent<HTMLCanvasElement>, p: Point) => {
    if (continueEnvelope(d, e, p)) return;
    if (!selection) return;
    // Como no mover: um tremor de 1 pixel não conta como arraste (nem vira passo de Desfazer).
    const moved = Math.hypot(p[0] - d.gesture.start[0], p[1] - d.gesture.start[1]) >= DRAG_THRESHOLD_PX / scale;
    if (!d.recorded && !moved) return;
    const at = transformMouse(d.gesture.zone, d.pivotSnap, p);
    const mods = { shift: e.shiftKey, alt: e.altKey };
    if (!d.recorded) props.onCheckpoint(freeTransformStepAction(d.gesture.zone.kind), transformStepExtras());
    // No Distort cada movimento passa pelo gesto (o que dobra a forma é ignorado).
    const gesture = stepGesture((liveGesture.current as TransformGesture | null) ?? d.gesture, at.point, mods);
    liveGesture.current = gesture;
    if (!d.recorded || at.ring !== d.ring || gesture !== d.gesture) setDrag({ ...d, gesture, recorded: true, ring: at.ring });
    props.onSelectionChange({ ...selection, lifted: gestureAt(gesture, at.point, mods, rotationSnapPx) });
  };

  /** O arraste da Free Transform com a seleção em várias camadas: o documento e a seleção saem de stageGestureAt a cada movimento. */
  const continueStageTransform = (d: Extract<Drag, { mode: 'stageTransform' }>, e: PointerEvent<HTMLCanvasElement>, p: Point) => {
    if (continueEnvelope(d, e, p)) return;
    if (!selection) return;
    const moved = Math.hypot(p[0] - d.gesture.start[0], p[1] - d.gesture.start[1]) >= DRAG_THRESHOLD_PX / scale;
    if (!d.recorded && !moved) return;
    const mods = { shift: e.shiftKey, alt: e.altKey };
    if (!d.recorded) props.onCheckpoint(freeTransformStepAction(d.gesture.zone.kind), transformStepExtras());
    const gesture = stepStageGesture((liveGesture.current as StageGesture | null) ?? d.gesture, p, mods);
    liveGesture.current = gesture;
    if (!d.recorded || gesture !== d.gesture) setDrag({ ...d, gesture, recorded: true });
    const edit = stageGestureAt(gesture, p, mods, rotationSnapPx);
    if (edit.selection) changedGroups(edit.doc, edit.selection);
    props.onSelectionChange(edit.selection);
  };

  /**
   * O alvo da Gradient Transform à vista agora (fora da reprodução e num quadro que tem conteúdo): da seleção de uma camada no quadro atual, ou, sem
   * seleção, do grupo comum sob o ponto do último clique (gradientAt). A regra é de core/gradientTransform.ts.
   */
  const gradientNow = (): { layer: number; target: GradientTarget } | null => {
    if (activeTool !== 'gradientTransform' || props.playing) return null;
    if (selection) {
      if (selection.frame !== currentFrame || isMultiLayer(selection)) return null;
      const content = frameContentAt(doc, selection.layer, currentFrame);
      if (!content) return null;
      const at = gradientAt && gradientAt.layer === selection.layer && gradientAt.frame === currentFrame ? gradientAt.at : null;
      const target = gradientTargetNow(content, frameSelectionOf(selection), at, tolerance, bitmapSizesOf(doc.media ?? []), at ? gradientAt!.tile : undefined, hatchBoxesOf(library));
      return target && { layer: selection.layer, target };
    }
    if (!gradientAt || gradientAt.frame !== currentFrame) return null;
    const content = frameContentAt(doc, gradientAt.layer, currentFrame);
    const target = content && gradientTargetNow(content, null, gradientAt.at, tolerance, bitmapSizesOf(doc.media ?? []), gradientAt.tile, hatchBoxesOf(library));
    return target ? { layer: gradientAt.layer, target } : null;
  };

  /** Gradient Transform: uma alça sob o mouse começa o arraste; senão é um clique que seleciona (ou tira) o preenchimento, o traço ou o objeto com gradiente. */
  const startGradientDrag = (p: Point) => {
    const now = gradientNow();
    if (now) {
      const handle = targetHandleAt(now.target, p, 1 / scale);
      const content = handle && frameContentAt(doc, now.layer, currentFrame);
      if (handle && content) {
        setDrag({ mode: 'gradient', layer: now.layer, handle, start: p, target: now.target, content, sel: selection ? frameSelectionOf(selection) : null, recorded: false });
        return;
      }
    }
    const committed = selection ? props.onCommitSelection() : doc;
    for (const { i } of selectableLayers(committed)) {
      const content = frameContentAt(committed, i, currentFrame)!;
      const pick = gradientPickAt(content, p, tolerance, bitmapSizesOf(committed.media ?? []), hatchBoxesOf(committed.library ?? []));
      if (!pick.hit) continue;
      props.onSelectionChange(pick.selection && placeFrameSelection({ layer: i, frame: currentFrame }, pick.selection));
      // O preenchimento de bitmap guarda o ladrilho do clique: as alças ficam nele até a seleção sair, mesmo depois de a matriz mudar.
      setGradientAt(pick.target ? { layer: i, frame: currentFrame, at: p, ...(pick.target.tile ? { tile: pick.target.tile } : {}) } : null);
      if (pick.selection || pick.target) props.onSelectLayer(i);
      return;
    }
    props.onSelectionChange(null);
    setGradientAt(null);
  };

  /** O arraste da alça: o gradiente vai ao ponto do mouse (só depende dele), um passo "Fill Transform" gravado no primeiro movimento além do limiar. */
  const continueGradient = (d: Extract<Drag, { mode: 'gradient' }>, p: Point) => {
    if (!d.recorded && Math.hypot(p[0] - d.start[0], p[1] - d.start[1]) < DRAG_THRESHOLD_PX / scale) return;
    if (!d.recorded) {
      props.onCheckpoint('gradientTransform.drag');
      setDrag({ ...d, recorded: true });
    }
    const edit = applyHandleDrag(d.content, d.sel, d.target, d.handle, p);
    if (edit.content !== d.content) props.onContentChange(d.layer, currentFrame, edit.content);
    if (selection && edit.selection && edit.selection !== d.sel) props.onSelectionChange(placeFrameSelection(selection, edit.selection));
  };

  /** Paint Bucket e Ink Bottle: aplicam na camada de cima que tiver algo no ponto. */
  const paintAt = (p: Point) => {
    const committed = selection ? props.onCommitSelection() : doc;
    for (const { i } of selectableLayers(committed)) {
      // Sobre um Drawing Object pintam a forma dele, sem entrar; sobre um grupo comum não fazem nada (nem pintam o desenho solto escondido
      // embaixo): só dentro da edição no lugar (duplo clique no grupo).
      const content = frameContentAt(committed, i, currentFrame)!;
      // O balde passa pelo Lock Fill (bucketClick: a matriz travada, e a pintura sem Lock Fill vira a matriz travada).
      let result: PaintResult;
      if (activeTool === 'paintBucket') {
        if (!drawStyle.fill) continue;
        const clicked = bucketClick(content, p, drawStyle.fill, tolerance, { gap: props.gapSize, pixel: 1 / scale }, props.lockFill);
        result = clicked.result;
        if (clicked.lock !== props.lockFill) props.onLockFillChange(clicked.lock);
      } else result = paintContent(content, p, tolerance, (shape) => drawStyle.stroke && inkBottle(shape, p, drawStyle.stroke, tolerance));
      if (result.kind === 'none') continue;
      if (result.kind === 'blocked') return;
      // Agem na forma de qualquer camada visível e destravada sob o mouse sem trocar a camada atual.
      if (result.changed) {
        // O balde com gradiente grava "Fill Gradient" (bucketStepAction).
        props.onCheckpoint(activeTool === 'paintBucket' ? bucketStepAction(drawStyle.fill!) : 'inkBottle');
        props.onContentChange(i, currentFrame, result.content);
      }
      return;
    }
  };

  /**
   * Eyedropper: pega o estilo na camada de cima que tiver algo no ponto (eyedropperOnStage). Com uma seleção também pega o fundo do palco, o Drawing Object
   * e a letra de um texto. Os pixels dos bitmaps vêm do bitmap decodificado (bitmapStoredPixel).
   */
  const pickAt = (p: Point, shift: boolean) => {
    const picked = eyedropperOnStage(doc, selection, {
      frame: currentFrame,
      p,
      tolerance,
      colorOf: pixelColorSource(doc.media ?? [], bitmapStoredPixel),
      fonts: fontEnvironment(),
      onStage: pasteboardInput.isolated || onStage(p, { width: doc.width, height: doc.height }, viewOffset),
    });
    if (picked) props.onPickStyle(picked, shift);
  };

  /** Ferramenta Zoom: clique aproxima (Alt ou Reduce afasta) centrando no ponto; arraste enquadra o retângulo. */
  const finishZoom = (d: Extract<Drag, { mode: 'zoom' }>, end: Point) => {
    const w = Math.abs(end[0] - d.start[0]);
    const h = Math.abs(end[1] - d.start[1]);
    // O clique centra no ponto e dobra (ou divide); o arraste enquadra o retângulo sem margem. A conta é de core/view.ts.
    // Os pontos do arraste são os da vista; a vista do core é a do palco (a edição de símbolo desloca a origem).
    const [ox, oy] = viewOffset;
    if (w * scale < 4 && h * scale < 4) {
      props.onViewCommand({ kind: 'zoomClick', at: [end[0] + ox, end[1] + oy], out: d.alt !== props.zoomReduce });
      return;
    }
    props.onViewCommand({
      kind: 'zoomRect',
      rect: { minX: Math.min(d.start[0], end[0]) + ox, minY: Math.min(d.start[1], end[1]) + oy, maxX: Math.max(d.start[0], end[0]) + ox, maxY: Math.max(d.start[1], end[1]) + oy },
    });
  };

  /** Uma passada ou um clique do Faucet que apagou algo: um passo de Desfazer, o desenho novo e a seleção que sobrou. */
  const applyErase = (layer: number, result: EraseTarget) => {
    props.onCheckpoint('eraser.faucetFill');
    props.onShapeChange(layer, currentFrame, result.shape);
    // Só a parte desta camada muda; as outras partes da seleção continuam.
    props.onSelectionChange(withLayerPart(selection, currentFrame, layer, result.selection ? { lifted: result.selection, groups: [] } : null, props.selectedLayer));
  };

  const finishErase = (d: Extract<Drag, { mode: 'erase' }>, end: Point, shift: boolean) => {
    props.onDragActiveChange(false);
    const points = [...d.points, end];
    // A passada apaga o desenho solto, a seleção levantada e cada Drawing Object de toda camada visível e destravada, sem entrar neles e sem trocar a
    // camada atual; um passo de Desfazer só, e uma mudança de conteúdo por camada que mudou.
    const edit = eraseOnLayers(doc, currentFrame, selection, shift ? lockToAxis(points, 1 / scale) : points, props.eraserOptions, 1 / scale);
    if (!edit) return;
    props.onCheckpoint('eraser.stroke');
    for (const change of edit.changes) props.onContentChange(change.layer, currentFrame, change.content);
    props.onSelectionChange(edit.selection);
  };

  const finishFreehand = (points: Point[], snap: SnapTargets | null) => {
    // O Brush não devolve uma forma: a pincelada inteira (modo, ponta, seleção, Object Drawing e o passo de Desfazer) é do App.
    if (activeTool === 'brush') {
      props.onBrush(points);
      return;
    }
    // Com o ímã ligado as pontas de um traço aberto grudam (o raio do Pencil, o dele, não o do Snap to Objects).
    const shape =
      drawStyle.stroke &&
      pencilShape(points, props.pencilOptions.mode, drawStyle.stroke, 1 / scale, props.pencilOptions.smoothing, snap ? { targets: snap, radius: SNAP_DISTANCES.pencil * snapPixel, ...(guideSnap ? { guides: guideSnap } : {}), ...(gridSnap ? { grid: gridSnap } : {}) } : undefined, props.prefs.drawing);
    if (shape) props.onDraw(shape);
  };

  /** O mouse andou no aperto sobre uma borda ou vértice: passado o limite vira remodelagem, e o desenho só muda ao soltar (a prévia é o contorno novo). */
  const continuePress = (d: Extract<Drag, { mode: 'press' }>, p: Point) => {
    const delta: Point = [p[0] - d.start[0], p[1] - d.start[1]];
    if (!d.moved && Math.hypot(delta[0], delta[1]) < DRAG_THRESHOLD_PX / scale) return;
    setDrag({ ...d, at: p, moved: true });
  };

  /**
   * Soltou o aperto sobre uma borda ou vértice. Sem ter arrastado é um clique, que seleciona o que está ali. Arrastado, o desenho se refaz
   * de uma vez (cortes nos cruzamentos e cores das regiões, `finishReshape`) num passo de Desfazer só, gravado agora, antes da forma
   * mudar; com Ctrl ou Alt o passo já foi gravado no aperto. Nada fica selecionado. Soltar onde apertou não muda nada nem grava passo.
   */
  const finishPress = (d: Extract<Drag, { mode: 'press' }>, p: Point) => {
    if (!d.moved) {
      // Alt ou Ctrl+clique parado no meio de uma borda: o desenho que o clique deixa, sem seleção (cornerClick).
      if (d.click) {
        if (d.click !== d.base) props.onShapeChange(d.layer, d.frame, d.click);
        return;
      }
      // Numa camada em contorno o clique perto da borda segue a regra do contorno (partsFor), não a do preenchimento.
      const parts = partsFor(scene.layers[d.layer], d.base, d.start, false);
      if (parts) {
        const sel: FrameSelection = { lifted: lift(d.base, parts), groups: [] };
        // Num keyframe que não é o do cursor a seleção nasce com `keyFrame`, como no clique sobre o preenchimento.
        props.onSelectionChange(d.frame === currentFrame ? { layer: d.layer, frame: currentFrame, lifted: sel.lifted } : placeKeySelection(currentFrame, { layer: d.layer, frame: d.frame }, sel));
      }
      return;
    }
    // O canto (ou o ponto agarrado da borda) gruda como na prévia (snapReshape).
    const raw: Point = [p[0] - d.start[0], p[1] - d.start[1]];
    const delta = d.snap ? snapReshape(d.base, d.target, raw, d.snap, SNAP_DISTANCES.objects * snapPixel, pointSnaps).delta : raw;
    if (delta[0] === 0 && delta[1] === 0) return;
    if (!d.recorded) props.onCheckpoint('selection.reshape');
    props.onShapeChange(d.layer, d.frame, finishReshape(d.base, d.target, delta));
  };

  /** A Subselection que vale numa camada e quadro: a atual, se é dali; senão vazia. */
  const subselectionHere = (layer: number): Subselection =>
    subselection && subselection.layer === layer && subselection.frame === currentFrame ? subselection.sub : EMPTY_SUBSELECTION;
  const placeSubselection = (layer: number, sub: Subselection) =>
    props.onSubselectionChange(isEmptySubselection(sub) ? null : { layer, frame: currentFrame, sub });

  /**
   * Aperto da Subselection: uma alça sob o mouse vence (vale como caminho); senão a camada de cima com algo sob o mouse decide
   * (subselectionTargetAt: um grupo ou Drawing Object, um caminho ou ponto, ou nada). O que o aperto faz com a seleção guardada da Selection
   * é de storedOnSubselectionPress: um elemento vira a seleção, o vazio solta a guardada, e um caminho mantém (ou solta, se ela tem edição,
   * que gravaria no desenho de antes). Sem nenhum caminho, é um retângulo de seleção. Nada disso é passo de Desfazer.
   */
  const startSubselectionDrag = (e: PointerEvent<HTMLElement>, p: Point) => {
    const pixel = 1 / scale;
    const layers = selectableLayers(doc);
    const grabbed = layers.find(({ i }) => handleHit(layerShapeAt(doc, i, currentFrame)!, subselectionHere(i), p, pixel, clickPx));
    let hit: { i: number; target: NonNullable<SubselectionTarget> } | null = grabbed ? { i: grabbed.i, target: { kind: 'path' } } : null;
    if (!hit) {
      for (const { i } of layers) {
        const target = subselectionTargetAt(frameContentAt(doc, i, currentFrame)!, p, tolerance, pixel, clickPx);
        if (target) {
          hit = { i, target };
          break;
        }
      }
    }
    const holds = !!selection && stageHoldsEdits(selection);
    const action = storedOnSubselectionPress(hit?.target ?? null, holds);
    if (hit && hit.target.kind === 'element' && action === 'selectElement') {
      const committed = selection ? props.onCommitSelection() : doc;
      props.onSelectLayer(hit.i);
      props.onSelectionChange(placeFrameSelection({ layer: hit.i, frame: currentFrame }, groupsOnly(frameContentAt(committed, hit.i, currentFrame)!.shape, [hit.target.index])));
      props.onSubselectionChange(null);
      return;
    }
    // Solta a seleção guardada (o desenho que o resto do aperto vê já a tem fundida); os caminhos mostrados eram da forma de antes.
    let base = doc;
    const released = action === 'release';
    if (released) {
      if (selection) base = props.onCommitSelection();
      if (holds) props.onSubselectionChange(null);
    }
    if (hit) {
      const { i } = hit;
      const shape = layerShapeAt(base, i, currentFrame)!;
      const sub = released && holds ? EMPTY_SUBSELECTION : subselectionHere(i);
      const press = pressSubselection(shape, sub, p, pixel, e.shiftKey, e.altKey, clickPx);
      props.onSelectLayer(i);
      placeSubselection(i, press.sub);
      if (press.drag && press.drag.kind !== 'marquee') {
        const placed = { layer: i, frame: currentFrame, sub: press.sub };
        // Só os pontos arrastados grudam (as alças e o Alt+puxar não): os alvos são o desenho sem as arestas que andam com eles.
        const snap = (objectsOn || pointSnapOn) && press.drag.kind === 'points' ? (objectsOn ? targetsFor(base, { selection: released ? null : selection, includeSelection: true, replaceShape: { layer: i, shape: withoutEdgesAt(shape, press.drag.points) } }) : NO_SNAP_TARGETS) : null;
        setDrag({ mode: 'subPoints', layer: i, base: shape, start: p, placed, before: subselection, drag: press.drag, moved: false, snap });
      }
      return;
    }
    setDrag({ mode: 'subMarquee', start: p, end: p, shift: e.shiftKey });
  };

  /** O mouse anda com pontos agarrados: depois de 2 px de tela, um passo de Desfazer (com a Subselection de antes do aperto) e o desenho a partir da base. */
  const continueSubPoints = (d: Extract<Drag, { mode: 'subPoints' }>, p: Point, alt: boolean) => {
    if (!d.moved && Math.hypot(p[0] - d.start[0], p[1] - d.start[1]) < DRAG_THRESHOLD_PX / scale) return;
    if (!d.moved) {
      props.onCheckpoint('subselection.move', { subselection: d.before });
      setDrag({ ...d, moved: true });
    }
    const to = d.snap ? snapPointWith(pointSnaps, p, () => snapToTargets(d.snap!, p, SNAP_DISTANCES.objects * snapPixel, 'points', gridSnap ?? undefined)).point : p;
    const edit = subselectionDragAt(d.base, d.placed.sub, d.drag, to, alt);
    props.onShapeChange(d.layer, currentFrame, edit.shape);
    placeSubselection(d.layer, edit.sub);
  };

  /** Soltou o retângulo da Subselection (ou clicou no vazio, que é um retângulo sem tamanho). Selecionar não é passo de Desfazer. */
  const finishSubMarquee = (d: Extract<Drag, { mode: 'subMarquee' }>, end: Point) => {
    const layer = props.selectedLayer;
    const shape = layerShapeAt(doc, layer, currentFrame);
    const l = scene.layers[layer];
    if (!shape || !l || l.locked || !l.visible) {
      props.onSubselectionChange(null);
      return;
    }
    const next = marqueeSubselection(shape, subselectionHere(layer), { left: d.start[0], top: d.start[1], right: end[0], bottom: end[1] }, d.shift);
    placeSubselection(layer, next);
  };

  /**
   * Add e Delete Anchor Point: agem no aperto, na camada de cima em que o clique acha algo (como o Paint Bucket, soltam a
   * seleção antes). Mudar o desenho é um passo de Desfazer; só mostrar o caminho não é.
   */
  const anchorPress = (tool: AnchorToolId, p: Point) => {
    const committed = selection ? props.onCommitSelection() : doc;
    const pixel = 1 / scale;
    for (const { i } of selectableLayers(committed)) {
      // Um grupo está em cima do desenho solto: o clique não chega nele.
      if (groupAt(frameContentAt(committed, i, currentFrame)!.elements, p, tolerance) !== null) return;
      const shape = layerShapeAt(committed, i, currentFrame)!;
      const edit = anchorToolClick(tool, shape, subselectionHere(i), p, pixel);
      if (!edit) continue;
      if (edit.edited) {
        props.onCheckpoint(tool === 'addAnchor' ? 'anchor.add' : 'anchor.delete');
        props.onShapeChange(i, currentFrame, edit.shape);
      }
      props.onSelectLayer(i);
      placeSubselection(i, edit.sub);
      return;
    }
  };

  /** Aperto da Convert: guarda o ponto agarrado (se houver) e decide ao soltar (clique) ou no primeiro movimento (arraste). */
  const startConvertDrag = (p: Point) => {
    const committed = selection ? props.onCommitSelection() : doc;
    const pixel = 1 / scale;
    for (const { i } of selectableLayers(committed)) {
      if (groupAt(frameContentAt(committed, i, currentFrame)!.elements, p, tolerance) !== null) return;
      const shape = layerShapeAt(committed, i, currentFrame)!;
      if (!subselectionHit(shape, p, pixel, clickPx)) continue;
      setDrag({ mode: 'convert', layer: i, base: shape, start: p, anchor: convertDragStart(shape, p, pixel), sub: subselectionHere(i), before: subselection, moved: false });
      return;
    }
  };

  /** O mouse anda com a Convert apertada num ponto: depois de 2 px de tela, um passo de Desfazer e o desenho a partir da base. */
  const continueConvert = (d: Extract<Drag, { mode: 'convert' }>, p: Point, canvas: HTMLElement) => {
    if (!d.anchor) return;
    if (!d.moved && !exceedsDragThreshold(d.start, p, 1 / scale)) return;
    if (!d.moved) {
      props.onCheckpoint('anchor.convertDrag', { subselection: d.before });
      setDrag({ ...d, moved: true });
      // Arrastando com a Convert o cursor é a seta comum.
      setDragCursor(canvas, 'default');
    }
    const edit = convertDragAt(d.base, d.sub, d.anchor, p);
    props.onShapeChange(d.layer, currentFrame, edit.shape);
    placeSubselection(d.layer, edit.sub);
  };

  /** Soltou a Convert sem arrastar: é um clique, que age sobre o desenho do aperto (nada mudou desde então). */
  const finishConvert = (d: Extract<Drag, { mode: 'convert' }>) => {
    if (d.moved) return;
    const edit = anchorToolClick('convertAnchor', d.base, d.sub, d.start, 1 / scale);
    if (!edit) return;
    if (edit.edited) {
      props.onCheckpoint('anchor.convertClick');
      props.onShapeChange(d.layer, currentFrame, edit.shape);
    }
    props.onSelectLayer(d.layer);
    placeSubselection(d.layer, edit.sub);
  };

  /**
   * O retângulo de seleção soltou: pega o conteúdo de todas as camadas visíveis e destravadas do quadro (marqueeOnLayers) e a atual vira a de cima
   * que o gesto pegou; sem nada, nada muda. Com `add` (Shift+arraste) soma à seleção parada; sem arrastar de verdade, o Shift solta a seleção.
   */
  const finishMarquee = (start: Point, end: Point, add?: PlacedSelection) => {
    if (Math.abs(end[0] - start[0]) < 1 / scale && Math.abs(end[1] - start[1]) < 1 / scale) {
      if (add) props.onCommitSelection();
      return;
    }
    const rect = { left: start[0], top: start[1], right: end[0], bottom: end[1] };
    const pick = marqueeOnLayers(shownDoc, currentFrame, rect, add ?? null, props.multiFrame?.keys, { contactSensitive: props.prefs.contactSensitive });
    if (pick.current === null) return;
    props.onSelectionChange(pick.selection);
    if (!editing) props.onSelectLayer(pick.current);
  };

  const setLassoGesture = (g: LassoGesture | null) => {
    lassoRef.current = g;
    setLasso(g);
  };

  /** O laço fechou: seleciona o que ficou dentro das formas soltas de todas as camadas. Shift (do evento que fechou) soma a uma seleção parada. */
  const finishLasso = (points: readonly Point[], shift: boolean) => {
    const pixel = 1 / scale;
    const add = selection && shift && selection.frame === currentFrame && !stageSelectionChanged(selection) ? selection : null;
    const base = add ? doc : selection ? props.onCommitSelection() : doc;
    const pick = lassoOnLayers(shownOf(base), currentFrame, points, pixel, add, props.multiFrame?.keys);
    props.onSelectionChange(pick.selection);
    if (pick.current !== null && !editing) props.onSelectLayer(pick.current);
  };

  const applyLasso = (step: LassoStep, shift: boolean) => {
    if ('gesture' in step) {
      setLassoGesture(step.gesture);
      return;
    }
    setLassoGesture(null);
    props.onDragActiveChange(false);
    finishLasso(step.closed, shift);
  };

  const lassoDown = (e: PointerEvent<HTMLDivElement>, p: Point) => {
    const g = lassoRef.current;
    if (g) return applyLasso(lassoInput(g, { kind: 'down', p }), e.shiftKey);
    // Apertar sobre a seleção (sem laço em andamento): arrastar a move.
    if (selection && !e.shiftKey && selection.frame === currentFrame && stageHitsFloating(selection, p, tolerance)) {
      const m = { mode: 'lassoMove' as const, from: p, start: selection, started: false, dx: 0, dy: 0 };
      lassoMoveRef.current = m;
      setDrag(m);
      props.onDragActiveChange(true);
      return;
    }
    setLassoGesture(startLasso(p, props.lassoPolygon));
    props.onDragActiveChange(true);
  };

  const lassoMoved = (e: PointerEvent<HTMLDivElement>, p: Point) => {
    const m = lassoMoveRef.current;
    if (m) {
      const started = m.started || exceedsDragThreshold(m.from, p, 1 / scale);
      if (!started) return;
      const [dx, dy] = quantize([p[0] - m.from[0], p[1] - m.from[1]]);
      const next = { ...m, started, dx, dy };
      lassoMoveRef.current = next;
      setDrag(next);
      // O Lasso só conhece a parte solta: mexer com ele desseleciona os grupos; cada camada com parte solta anda junto.
      props.onSelectionChange(lassoMoveStage(m.start, dx, dy).selection);
      return;
    }
    const g = lassoRef.current;
    if (!g) {
      e.currentTarget.style.cursor = lassoCursor(p);
      return;
    }
    // No laço livre o navegador agrupa os eventos entre dois quadros: o caminho fica com todos os pontos.
    const events = g.phase === 'free' && g.button ? (e.nativeEvent.getCoalescedEvents?.() ?? []).map(toStage) : [];
    let step: LassoStep = { gesture: g };
    for (const q of events.length ? events : [p]) {
      if (!('gesture' in step)) break;
      step = lassoInput(step.gesture, { kind: 'move', p: q, alt: e.altKey });
    }
    applyLasso(step, e.shiftKey);
    e.currentTarget.style.cursor = lassoCursor(p);
  };

  const lassoReleased = (e: PointerEvent<HTMLDivElement>, p: Point) => {
    const m = lassoMoveRef.current;
    if (m) {
      lassoMoveRef.current = null;
      setDrag(null);
      props.onDragActiveChange(false);
      if (m.started && (m.dx !== 0 || m.dy !== 0)) {
        // Mover é um passo de Desfazer, gravado com a seleção do começo do arraste; cada camada com parte solta andou e a atual vira a de baixo.
        const moved = lassoMoveStage(m.start, m.dx, m.dy);
        props.onCheckpoint('lasso.move', { selection: m.start });
        props.onSelectionChange(moved.selection);
        if (isMultiLayer(m.start) && !editing && moved.current !== null) props.onSelectLayer(moved.current);
      } else {
        // Apertar e soltar (ou mexer 2 px e voltar): a forma volta como estava e a seleção se desfaz.
        props.onCommitSelection();
      }
      return;
    }
    const g = lassoRef.current;
    if (g) applyLasso(lassoInput(g, { kind: 'up', p, alt: e.altKey }), e.shiftKey);
  };

  /** Laço no meio de um polígono ou de trechos retos: seta comum; sobre a seleção, mover; senão o laço. */
  const lassoCursor = (p: Point) => {
    const g = lassoRef.current;
    if (g) return g.phase === 'free' ? CURSOR_LASSO : 'default';
    if (selection && selection.frame === currentFrame && stageHitsFloating(selection, p, tolerance)) return CURSOR_MOVE;
    return props.lassoPolygon ? CURSOR_LASSO_POLYGON : CURSOR_LASSO;
  };

  /**
   * Pen: uma entrada do ponteiro ou do teclado; cada segmento pronto entra no desenho num passo de Desfazer. A camada é a do caminho
   * aberto ou, num caminho novo (ou depois de fechar), a atual: a Pen só vê a camada atual (`penLayerTarget`).
   */
  const penStep = (input: PenInput) => {
    const current = penRef.current;
    const step = penInput(current?.path ?? null, input, { pixel: 1 / scale, newId: penIds.current + 1 });
    if (step.commit) penJoined.current = !!step.commit.joined;
    if (step.path && step.path.id === penIds.current + 1) penIds.current++;
    // Um caminho fechado terminou: o que vem depois é de outro caminho, na camada atual.
    const own = current && !current.path.closed ? current : null;
    const at = { layer: own?.layer ?? props.selectedLayer, frame: own?.frame ?? currentFrame };
    const stroke = drawStyle.stroke;
    // O Drawing Object em que o caminho entra: o do caminho atual, e só se o commit é dele (um caminho novo não herda o objeto do anterior).
    const sameObjectPath = step.commit?.before.id === current?.path.id;
    let object = sameObjectPath ? current?.object : undefined;
    if (step.commit && stroke) {
      const segment = penSegmentShape(step.commit.segment, stroke, step.commit.free);
      if (segment) {
        const before: PlacedPen = { ...at, path: step.commit.before, ...(object !== undefined ? { object } : {}) };
        object = props.onPenSegment(at.layer, at.frame, segment, before) ?? object;
      }
    }
    const path = step.edit ? penEdit(step.edit, at, step.path) : step.path;
    if (path !== (current?.path ?? null)) {
      const kept = path?.id === current?.path.id ? object ?? current?.object : object;
      const next = path && { ...at, path, ...(kept !== undefined ? { object: kept } : {}) };
      penRef.current = next;
      props.onPenChange(next);
    }
  };

  /**
   * A mudança no desenho que a continuação de uma ponta pede (`PenStep.edit`): apagar o segmento que chega no ponto atual (e
   * encerrar) ou refazer o segmento que chega na ponta depois de um arraste. Cada uma é um passo de Desfazer gravado antes, com o caminho de
   * antes do aperto. Devolve o caminho que fica: `after` (o do passo), ou o de antes quando não havia o que apagar (nada muda e segue).
   */
  const penEdit = (edit: PenEdit, at: { layer: number; frame: number }, after: PenPath | null): PenPath | null => {
    const shape = layerShapeAt(doc, at.layer, at.frame);
    const placed = (path: PenPath | null): PlacedPen | null => path && { ...at, path };
    if (edit.kind === 'erase') {
      const erased = shape && penEraseSegment(shape, subselectionHere(at.layer), edit.to);
      if (!erased) return edit.before;
      props.onCheckpoint('pen.eraseSegment', { pen: placed(edit.before) });
      props.onShapeChange(at.layer, at.frame, erased.shape);
      placeSubselection(at.layer, erased.sub);
      return null;
    }
    const redone = shape && setEndArrival(shape, edit.end, edit.arrival);
    if (redone) {
      props.onCheckpoint('pen.endArrival', { pen: placed(edit.before) });
      props.onShapeChange(at.layer, at.frame, redone);
    }
    return after;
  };

  /**
   * Cursor da Pen. Caminho em andamento: a pena; sobre o primeiro ponto, a pena com o círculo; sobre o ponto atual de uma continuação, a
   * pena com a marca de ângulo (o clique de novo); arrastando uma alça, a seta comum. Sem
   * caminho (ou fechado): pelo que o clique faria sobre a forma (pena simples se só mostra, "+", "−", ângulo, "/") e a pena com "x" no vazio.
   */
  /** A ponta de outro caminho aberto em que o aperto em p juntaria o caminho atual (`penJoinTarget` sobre o desenho solto dele), ou null. */
  const penJoinHere = (p: Point): Point | null => {
    const placed = penRef.current;
    const shape = placed && layerShapeAt(doc, placed.layer, placed.frame);
    return placed && shape ? penJoinTarget(shape, placed.path, p, 1 / scale) : null;
  };

  /** O que a Pen faz com um aperto em p sobre a camada atual, sem caminho aberto (`penLayerTarget`); null = vazio (caminho novo, ou o aviso se a camada está travada). */
  const penHere = (p: Point) => penLayerTarget(doc, props.selectedLayer, currentFrame, subselectionHere(props.selectedLayer), p, 1 / scale);

  /** O cursor da Pen: com Show precise cursors a cruz fina no lugar de todos eles (o arraste de alça também, prf-pen-boxes-sheet). */
  const penCursor = (p: Point) => (props.prefs.pen.showPreciseCursors ? CURSOR_PRECISE : penCursorShape(p));
  const penCursorShape = (p: Point) => {
    const path = penRef.current?.path ?? null;
    if ((path?.press?.kind === 'anchor' || path?.press?.kind === 'end') && path.press.dragged) return 'default';
    if (path && !path.closed) return penClosesAt(path, p, 1 / scale) ? CURSOR_PEN_CLOSE : penRepeatsAt(path, p, 1 / scale) ? CURSOR_PEN_CONVERT : penJoinHere(p) ? CURSOR_PEN_JOIN : CURSOR_PEN;
    const hit = penHere(p);
    return hit ? PEN_TARGET_CURSORS[hit.target.kind] : CURSOR_PEN_START;
  };

  const penDown = (e: PointerEvent<HTMLDivElement>, p: Point) => {
    // Sem caminho da Pen em andamento e sem Alt nem Ctrl, o aperto sobre uma forma age sobre o caminho dela: acrescenta,
    // converte ou tira um ponto, ou só mostra o caminho. Na ponta de um caminho aberto, mostrado ou não, a Pen continua o caminho.
    const current = penRef.current?.path ?? null;
    // O aperto é o segundo de um duplo clique? (`isPenDoubleClick`; o terceiro aperto não forma outro.)
    const mark: PenPressMark = { time: e.timeStamp, x: e.clientX, y: e.clientY };
    const double = isPenDoubleClick(lastPenDown.current, mark);
    lastPenDown.current = double ? null : mark;
    penShift.current = [0, 0];
    // O 2º aperto de um duplo clique logo depois de fechar o caminho ou de juntá-lo à ponta de outro não faz nada.
    const justJoined = penJoined.current;
    penJoined.current = false;
    if (penSecondPressIgnored(current, double, justJoined)) return;
    if ((!current || current.closed) && !e.altKey && !e.ctrlKey) {
      // A Pen só vê as formas da camada atual: a ponta ou o meio de um traço de outra camada é como o vazio.
      const hit = penHere(p);
      if (hit && hit.target.kind === 'end') {
        e.currentTarget.setPointerCapture(e.pointerId);
        // O clique mostra o caminho; o resto do caminho vale como a parte já desenhada e a ponta é o ponto atual.
        placeSubselection(props.selectedLayer, showPath(hit.shape, subselectionHere(props.selectedLayer), hit.target.point));
        penStep({ kind: 'down', p, shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey, origin: penOrigin(hit.shape, hit.target.point) ?? undefined });
        return;
      }
      if (hit && hit.target.kind !== 'end') {
        // O caminho fechado termina; o clique age sobre a forma e o botão não fica preso.
        if (current) penStep({ kind: 'end' });
        const edit = penShapeClick(hit.shape, subselectionHere(props.selectedLayer), hit.target, p, 1 / scale);
        if (edit.edited) {
          props.onCheckpoint('pen.onShownPath');
          props.onShapeChange(props.selectedLayer, currentFrame, edit.shape);
        }
        placeSubselection(props.selectedLayer, edit.sub);
        return;
      }
    }
    // Sem caminho aberto (nenhum, ou fechado), o aperto numa camada travada ou escondida abre o aviso (e o gesto não começa); sem quadro, também não começa um.
    if (!penRef.current || penRef.current.path.closed) {
      const layer = scene.layers[props.selectedLayer];
      const notice = drawingNotice(layer, currentFrame);
      if (notice) {
        if (notice === 'blocked') props.onBlockedDraw();
        else props.onInterpolatedDraw();
        return;
      }
      if (!layer || !keyframeAt(layer, currentFrame)) return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    // O clique que começa ou acrescenta um ponto gruda (Snap to Objects); o que fecha o caminho no primeiro ponto não: o ponto é o do próprio caminho. O
    // arraste das alças e o soltar andam o mesmo que o aperto andou (penShift), para um clique sem mover não virar arraste de alça.
    const join = penJoinHere(p);
    const snapped = join ?? (current && penClosesAt(current, p, 1 / scale) ? p : snapDrawStart(drawSnapFor(doc), p).point);
    penShift.current = [snapped[0] - p[0], snapped[1] - p[1]];
    penStep({ kind: 'down', p: snapped, shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey, ...(double ? { double } : {}), ...(join ? { join } : {}) });
  };
  /** O mouse de um evento da Pen com o botão apertado: o deslocamento que o snap deu ao aperto vale até soltar. */
  const penDragPoint = (p: Point): Point => (penRef.current?.path.press ? [p[0] + penShift.current[0], p[1] + penShift.current[1]] : p);

  const penMoved = (e: PointerEvent<HTMLDivElement>, p: Point) => {
    setPenHover({ p, shift: e.shiftKey });
    penStep({ kind: 'move', p: penDragPoint(p), shift: e.shiftKey, alt: e.altKey });
    e.currentTarget.style.cursor = penCursor(p);
  };

  const updateCursor = (canvas: HTMLElement, p: Point, altKey = false, ctrlKey = false) => {
    // Com a camada atual travada ou escondida, Line, Rectangle, Oval e Pencil mostram o lápis com o círculo cortado e o Brush a ponta com ele (a Pen, não).
    const blocked = BLOCKED_CURSORS[activeTool];
    if (blocked && layerBlocksDrawing(scene.layers[props.selectedLayer])) {
      canvas.style.cursor =
        blocked === 'pencil' ? CURSOR_PENCIL_BLOCKED : brushCursor({ shape: props.brushOptions.shape, size: props.brushOptions.size }, drawStyle.fill?.color ?? '#000000', true); // doc-color: cor de reserva do traço e do preenchimento
      return;
    }
    if (activeTool === 'pen') {
      canvas.style.cursor = penCursor(p);
      return;
    }
    if (activeTool === 'lasso') {
      canvas.style.cursor = lassoCursor(p);
      return;
    }
    if (activeTool === 'subselection') {
      let cursor = CURSOR_SUB;
      // Sobre uma alça: a seta com o quadradinho vazado, como sobre um ponto.
      if (selectableLayers(doc).some(({ i }) => handleHit(layerShapeAt(doc, i, currentFrame)!, subselectionHere(i), p, 1 / scale, clickPx))) {
        canvas.style.cursor = CURSOR_SUB_POINT;
        return;
      }
      for (const { i } of selectableLayers(doc)) {
        const hit = subselectionHit(layerShapeAt(doc, i, currentFrame)!, p, 1 / scale, clickPx);
        if (!hit) continue;
        cursor = hit.kind === 'point' ? CURSOR_SUB_POINT : CURSOR_SUB_PATH;
        break;
      }
      canvas.style.cursor = cursor;
      return;
    }
    if (activeTool === 'gradientTransform') {
      // A alça sob o mouse, a seta com o quadradinho de gradiente sobre a pintura do alvo, a seta nos outros lugares.
      const now = gradientNow();
      const content = now && frameContentAt(doc, now.layer, currentFrame);
      const hover = now && content ? gradientHoverAt(content, now.target, p, 1 / scale, tolerance) : null;
      const axes = now ? targetAxes(now.target) : null;
      canvas.style.cursor = gradientCursor(hover, axes ? axes.u : [1, 0], axes?.v);
      return;
    }
    if (activeTool === 'freeTransform') {
      const box = freeTransformView();
      const zone = box && freeTransformZoneAt(box, p, ctrlKey);
      if (box && zone) {
        canvas.style.cursor = zoneCursor(zone, box);
        return;
      }
    }
    if (activeTool === 'text' && props.text) {
      // Sobre o campo e a borda da caixa o I-beam do sistema; sobre a alça da edição a seta dupla; no vazio a cruz com o "T".
      const hover = props.text.hover(p, 1 / scale);
      canvas.style.cursor = hover === 'handle' ? 'ew-resize' : hover === 'text' ? 'text' : CURSOR_TEXT_CREATE;
      return;
    }
    if (activeTool !== 'selection' && activeTool !== 'freeTransform') {
      canvas.style.cursor =
        activeTool === 'eraser'
          ? props.eraserOptions.faucet ? CURSOR_FAUCET : eraserCursor(props.eraserOptions.tip)
          : activeTool === 'brush'
          ? brushCursor({ shape: props.brushOptions.shape, size: props.brushOptions.size }, drawStyle.fill?.color ?? '#000000') // doc-color: cor de reserva do traço e do preenchimento
          : activeTool === 'zoom'
            ? props.zoomReduce ? 'zoom-out' : 'zoom-in'
            : TOOL_CURSORS[activeTool] ?? '';
      return;
    }
    // Com Alt apertado (Selection), antes do botão: sobre uma forma solta a seta é a simples, sem a cruz de mover nem os sinais de canto e
    // de curva; sobre um grupo continua a cruz.
    const alt = activeTool === 'selection' && altKey;
    const selected = selection && selection.frame === currentFrame ? frameContentAt(shownDoc, selection.layer, currentFrame) : undefined;
    if (selection && selected && stageSelectionHit(shownDoc, selection, p, tolerance)) {
      canvas.style.cursor = alt && !isMultiLayer(selection) && hitsFloating(selection.lifted, p, tolerance) && pickableGroupAt(selected.elements, p, tolerance) === null ? 'default' : CURSOR_MOVE;
      return;
    }
    let cursor = 'default';
    let hitTarget: ReshapeTarget | null;
    for (const { layer: i, frame: at } of selectionKeys(doc)) {
      const shape = layerShapeAt(doc, i, at)!;
      if (pickableGroupAt(frameContentAt(shownDoc, i, at)!.elements, p, tolerance) !== null) cursor = CURSOR_MOVE;
      else if (activeTool === 'selection' && (hitTarget = reshapeTargetAt(shape, p, tolerance))) cursor = alt ? 'default' : hitTarget.kind === 'vertex' ? CURSOR_VERTEX : CURSOR_EDGE;
      else if (partsFor(scene.layers[i], shape, p, false)) cursor = alt ? 'default' : CURSOR_MOVE;
      else continue;
      break;
    }
    canvas.style.cursor = cursor;
  };

  /**
   * O cursor do cinza sem botão no ponto de cliente `at`: o que o mover sem botão põe ali. A Hand fica com o estilo da vista (`grab`, pelo React); a Lasso e
   * a Pen, com o cursor delas, sem andar o gesto; as que agem no cinza como no palco, dentro da vista, com o `updateCursor`; o resto, sem cursor.
   */
  const grayHoverCursor = (pb: HTMLElement, at: { clientX: number; clientY: number }, alt: boolean, ctrl: boolean): void => {
    if (activeTool === 'hand') return;
    if (activeTool === 'lasso') pb.style.cursor = lassoCursor(toStage(at));
    else if (activeTool === 'pen') pb.style.cursor = penCursor(toStage(at));
    else if (grayPress(activeTool, pasteboardInput) === 'stage' && inView(at)) updateCursor(pb, toStage(at), alt, ctrl);
    else pb.style.cursor = '';
  };

  /**
   * Refaz o cursor da vista no último ponto do mouse sem ele andar: o que o mover poria ali agora. Nada com o mouse fora da vista (o elemento sob o ponto não é
   * o canvas nem o cinza), com um botão apertado ou um gesto em curso (o arraste, o marcador de shape hint, o laço, o aperto da Pen). Sem `mods`, o Alt e o
   * Ctrl são os do último evento do mouse.
   */
  const refreshCursor = (mods?: { alt: boolean; ctrl: boolean }): void => {
    const at = pointerRef.current;
    const canvas = canvasRef.current;
    const pb = pasteboardRef.current;
    if (!at || !canvas || !pb) return;
    if (at.buttons !== 0 || drag || hintDragRef.current || lassoRef.current || penRef.current?.path.press) return;
    const { alt, ctrl } = mods ?? at;
    const el = document.elementFromPoint(at.clientX, at.clientY);
    if (el === canvas) {
      // O ponto do palco de agora: a rolagem e o zoom podem ter mudado depois do último movimento.
      const p = toStage(at);
      if (esbActive && simpleButtonAt(doc, currentFrame, p)) canvas.style.cursor = 'pointer';
      else updateCursor(canvas, p, alt, ctrl);
    } else if (el === pb) grayHoverCursor(pb, at, alt, ctrl);
  };

  /** O aperto no palco, ou no cinza que age como ele: `e.currentTarget` é o canvas ou o `.pasteboard`; a captura vai sempre para o canvas. */
  const stagePointerDown = (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || activeTool === 'hand') return;
    const p = toStage(e);
    // Com a camada em que se desenharia travada ou escondida, as ferramentas de desenho abrem o aviso em vez de começar o gesto (a Pen tem o dela
    // em penDown, que também age sobre os caminhos de outras camadas); as outras ferramentas agem sem aviso.
    const notice = activeTool !== 'pen' && DRAW_ALERT_TOOLS.has(activeTool) ? drawingNotice(scene.layers[props.selectedLayer], currentFrame) : null;
    if (notice) {
      if (notice === 'blocked') props.onBlockedDraw();
      else props.onInterpolatedDraw();
      return;
    }
    if (activeTool === 'text' && props.text) {
      // O plano do aperto (aviso da camada, sair, tirar a seleção, entrar, cursor, alça ou campo novo); o efeito de 'create' e 'handle' é ao soltar.
      const plan = props.text.plan(p, 1 / scale);
      props.text.press(plan);
      if (plan.kind === 'blocked' || plan.kind === 'interpolated' || plan.kind === 'exit' || plan.kind === 'deselect') return;
      capture(e);
      setDrag({ mode: 'text', plan, start: p, end: p, anchor: plan.kind === 'caret' || plan.kind === 'enter' ? plan.index : 0 });
      return;
    }
    if (DRAWING_TOOLS.has(activeTool)) {
      capture(e);
      // O começo grudado (Snap to Objects); o círculo só aparece depois do primeiro movimento.
      const snap = drawSnapFor(doc);
      const start = snapDrawStart(snap, p).point;
      setDrag({ mode: 'draw', start, end: start, shift: e.shiftKey, alt: e.altKey, radiusDelta: 0, snap, ring: null });
    } else if (activeTool === 'selection') {
      capture(e);
      // O que estava selecionado antes do 1º clique de um duplo (o 1º clique já seleciona o campo; o 2º aperto parte dessa seleção).
      if (e.timeStamp - preDoubleClick.current.at > 600) preDoubleClick.current = { at: e.timeStamp, selection };
      else preDoubleClick.current = { ...preDoubleClick.current, at: e.timeStamp };
      // Com o Enable Simple Buttons o aperto num botão ativo mostra o Down e mais nada (não seleciona, não arrasta, não começa retângulo).
      const target = esbActive ? simpleButtonAt(doc, currentFrame, p) : null;
      if (target) {
        moveButtonPointer({ over: target, held: target });
        return;
      }
      if (esbActive) moveButtonPointer({ over: null, held: 'outside' });
      startSelectionDrag(e, p);
    } else if (activeTool === 'subselection') {
      capture(e);
      startSubselectionDrag(e, p);
    } else if (activeTool === 'addAnchor' || activeTool === 'deleteAnchor') {
      // Agem no aperto, sem arraste.
      anchorPress(activeTool, p);
    } else if (activeTool === 'convertAnchor') {
      capture(e);
      startConvertDrag(p);
    } else if (activeTool === 'gradientTransform') {
      capture(e);
      startGradientDrag(p);
    } else if (activeTool === 'freeTransform') {
      capture(e);
      startFreeTransformDrag(e, p);
    } else if (activeTool === 'paintBucket' || activeTool === 'inkBottle') {
      paintAt(p);
    } else if (activeTool === 'eyedropper') {
      pickAt(p, e.shiftKey);
    } else if (activeTool === 'pencil' || activeTool === 'brush') {
      capture(e);
      // Só o Pencil solta a seleção no aperto. O Brush a deixa para o onBrush (App): Paint Selection precisa dela ao soltar, e o passo de
      // Desfazer da pincelada tem de guardar a seleção de antes.
      const base = selection && activeTool === 'pencil' ? props.onCommitSelection() : doc;
      const snap = activeTool === 'pencil' && (objectsOn || guideSnap || gridSnap) ? (objectsOn ? targetsFor(base, { selection: null, includeSelection: true }) : NO_SNAP_TARGETS) : null;
      setDrag({ mode: 'freehand', points: [p], snap });
    } else if (activeTool === 'eraser') {
      if (props.eraserOptions.faucet) {
        // O Faucet apaga num clique, sem arrastar (como o Paint Bucket), na camada de cima que tiver algo sob o mouse.
        for (const i of pickableLayers(scene, currentFrame)) {
          const lifted = partOn(selection, i, currentFrame)?.lifted ?? null;
          const result = faucetClick({ shape: layerShapeAt(doc, i, currentFrame)!, selection: lifted }, p, tolerance);
          if (!result) continue;
          applyErase(i, result);
          return;
        }
        return;
      }
      capture(e);
      props.onDragActiveChange(true);
      setDrag({ mode: 'erase', points: [p], shift: e.shiftKey });
    } else if (activeTool === 'zoom') {
      capture(e);
      setDrag({ mode: 'zoom', start: p, end: p, alt: e.altKey });
    }
  };

  /** O duplo clique no palco, ou no cinza que age como ele. */
  const stageDoubleClick = (e: MouseEvent<HTMLElement>) => {
    if (activeTool === 'text') {
      // Na edição, o duplo clique escolhe a palavra (ou, na alça quadrada, volta a crescer).
      props.text?.doubleClick(toStage(e), 1 / scale, e.shiftKey);
      return;
    }
    if (activeTool !== 'selection' && activeTool !== 'freeTransform') return;
    const p = toStage(e);
    // Duplo clique no ponto de transformação de um grupo ou Drawing Object: volta ao centro da caixa (um passo só se o ponto estava fora dele).
    if (activeTool === 'freeTransform' && selection && selection.frame === currentFrame && !hasOtherParts(selection) && selection.groups?.length) {
      const box = freeTransformView();
      if (box && zoneAt(box, p, 1 / scale, props.freeTransformMode)?.kind === 'pivot') {
        const content = frameContentAt(doc, selection.layer, mainKeyFrame(selection));
        const edit = content && resetElementPivot(content, frameSelectionOf(selection));
        if (edit) {
          props.onCheckpoint('freeTransform.pivotReset');
          if (edit.content !== content) props.onContentChange(selection.layer, mainKeyFrame(selection), edit.content);
          props.onSelectionChange(edit.selection && placeFrameSelection(selection, edit.selection));
        }
        return;
      }
    }
    // Duplo clique no ponto de transformação: volta ao centro da caixa.
    if (activeTool === 'freeTransform' && selection && selection.frame === currentFrame && !hasOtherParts(selection) && !selection.groups?.length) {
      if (zoneAt(transformView(selection.lifted), p, 1 / scale, props.freeTransformMode)?.kind === 'pivot') {
        const next = resetPivot(selection.lifted);
        const before = selection.lifted.transform?.pivot;
        if (before && next.transform && (before[0] !== next.transform.pivot[0] || before[1] !== next.transform.pivot[1])) {
          props.onCheckpoint('freeTransform.pivotReset');
          props.onSelectionChange({ ...selection, lifted: next });
        }
        return;
      }
    }
    // Shift+duplo clique no desenho solto da camada da seleção parada: soma o que o duplo clique pegaria (os dois Shift+cliques de antes se desfazem).
    if (activeTool === 'selection' && e.shiftKey && selection && selection.frame === currentFrame && !isMultiLayer(selection) && !selectionChanged(selection.lifted)) {
      const here = frameContentAt(doc, selection.layer, currentFrame);
      const parts = here && pickableGroupAt(here.elements, p, tolerance) === null ? partsFor(scene.layers[selection.layer], selection.lifted.original, p, true) : null;
      if (parts) {
        // A seleção nova nasce sem a caixa e o ponto da Free Transform.
        const { box: _box, pivot: _pivot, ...rest } = selection;
        props.onSelectionChange({ ...rest, lifted: reliftParts(selection.lifted, unionParts(selection.lifted.parts, parts)) });
        return;
      }
    }
    // Com o Enable Simple Buttons o duplo clique num botão ativo não faz nada (não entra na edição).
    if (esbActive && simpleButtonAt(doc, currentFrame, p)) return;
    const committed = selection ? props.onCommitSelection() : doc;
    for (const { layer: i, frame: at } of selectionKeys(committed)) {
      const content = frameContentAt(committed, i, at)!;
      const g = pickableGroupAt(frameContentAt(shownOf(committed), i, at)!.elements, p, tolerance);
      if (g !== null) {
        // Com a Selection, o duplo clique num grupo entra na edição dele; a Free Transform só o seleciona, como o clique. Uma instância só
        // é selecionada: a edição do símbolo é.
        if (activeTool === 'selection') {
          // O duplo clique num texto entra na edição (troca para a Text; cursor no fim, ou a palavra se o campo já estava selecionado).
          if (content.elements[g]!.text) {
            const before = preDoubleClick.current.selection;
            const wasSelected = !!before && before.layer === i && !!before.groups?.includes(g);
            props.text?.enterByDoubleClick(i, g, p, wasSelected);
            return;
          }
          if (content.elements[g]!.bitmap || content.elements[g]!.video) props.onBitmapDoubleClick?.();
          else if (isInstance(content.elements[g]!)) props.onEnterInstance?.(i, g);
          else props.onEnterGroup(i, g, at === currentFrame ? undefined : at);
          return;
        }
        props.onSelectLayer(i);
        props.onSelectionChange(placeKeySelection(currentFrame, { layer: i, frame: at }, groupsOnly(content.shape, [g])));
        return;
      }
      const shape = content.shape;
      const parts = partsFor(scene.layers[i], shape, p, true);
      if (!parts) continue;
      props.onSelectLayer(i);
      props.onSelectionChange(placeKeySelection(currentFrame, { layer: i, frame: at }, { lifted: lift(shape, parts), groups: [] }));
      return;
    }
    // Nada achado: dentro da edição, o duplo clique no vazio ou no esmaecido sai (só com a Selection).
    if (activeTool === 'selection' && editing) props.onExitTo(editing.trail.length - 1, 'emptyDoubleClick');
  };

  const crumbs = props.screen?.crumbs ?? [];
  return (
    <section className="stage-area">
      <DocumentTabs {...props.tabs} />
      {props.editBar !== false && (
      <div className="edit-bar" data-layout="editbar">
        <button className="icon-button icon-colored" data-layout="editbar.back" title="Back" disabled={!editing && !(crumbs.length > 1)} onClick={() => (editing ? props.onExitTo(editing.trail.length - 1, 'back') : crumbs.length > 1 && props.onPickScreen?.(crumbs[crumbs.length - 2]!.id))}>{Icon.back}</button>
        {/* Scene 1 e um item por nível (Group, Group...): clicar num deles volta até ele; o último é o nível atual e não faz nada. */}
        {/* num documento de telas a barra mostra o caminho da raiz até a tela atual (com o ícone de tela), no lugar do nome da cena. */}
        {crumbs.length === 0 && <span className="scene-icon icon-colored" data-layout="editbar.sceneIcon">{Icon.scene}</span>}
        {crumbs.length === 0 && <span className={`scene-label${editing ? ' crumb' : ''}`} data-layout="editbar.scene" data-level={0} onClick={() => editing && props.onExitTo(0, 'editBar')}>{props.sceneName ?? scene.name}</span>}
        {crumbs.map((c, k) => (
          <span key={c.id} className="scene-label crumb screen-crumb" data-screen={c.id} onClick={() => (k === crumbs.length - 1 ? editing && props.onExitTo(0, 'editBar') : props.onPickScreen?.(c.id))}>
            {Icon.screen}
            {c.name}
          </span>
        ))}
        {editing?.trail.map(({ kind, label }, k) => (
          <span key={k} className="scene-label crumb" data-level={k + 1} onClick={() => k + 1 < editing.trail.length && props.onExitTo(k + 1, 'editBar')}>
            {kind === 'drawingObject' ? Icon.drawingObject : kind === 'group' ? Icon.group : SYMBOL_ICONS[kind]}
            {label}
          </span>
        ))}
        <div className="edit-bar-spacer" />
        <div className="edit-bar-menu-anchor">
          <button className="icon-button icon-colored edit-bar-menu-button" data-layout="editbar.editScene" title="Edit Scene" onClick={() => setBarMenu(barMenu === 'scene' ? null : 'scene')}>{Icon.editScene}</button>
          {barMenu === 'scene' && (
            <div className="edit-bar-menu" role="menu">
              {(props.scenes ?? [{ name: scene.name, checked: !editing }]).map((entry, i) => (
                <button
                  key={i}
                  role="menuitem"
                  className="edit-bar-menu-item"
                  data-scene={i}
                  onClick={() => {
                    setBarMenu(null);
                    props.onPickScene?.(i);
                  }}
                >
                  <span className="edit-bar-menu-check">{entry.checked ? '✓' : ''}</span>
                  {entry.name}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="edit-bar-menu-anchor">
          <button className="icon-button icon-colored edit-bar-menu-button" data-layout="editbar.editSymbols" title="Edit Symbols" onClick={() => setBarMenu(barMenu === 'symbols' ? null : 'symbols')}>{Icon.editSymbols}</button>
          {barMenu === 'symbols' && (
            <div className="edit-bar-menu" role="menu">
              {(props.symbolsMenu ?? []).length === 0 && <div className="edit-bar-menu-empty">No symbols</div>}
              {(props.symbolsMenu ?? []).map((item) => (
                <button
                  key={item.id}
                  role="menuitem"
                  className="edit-bar-menu-item"
                  data-symbol={item.id}
                  onClick={() => {
                    setBarMenu(null);
                    props.onEditSymbol?.(item.id);
                  }}
                >
                  <span className="edit-bar-menu-check">{item.checked ? '\u2713' : ''}</span>
                  <span className="edit-bar-menu-icon">{SYMBOL_ICONS[item.type]}</span>
                  {item.name}
                </button>
              ))}
            </div>
          )}
        </div>
        <ZoomCombo text={props.zoomList.text} onChoose={props.zoomList.onChoose} onTyped={props.zoomList.onTyped} />
      </div>
      )}
      <div className={`stage-body${props.outline ? ' with-outline' : ''}`}>
      {props.outline}
      <div className={`stage-frame${rulersOn ? ' with-rulers' : ''}`} {...(rulersOn ? { 'data-layout': 'stageview' } : {})}>
      {rulersOn && (
        <Rulers
          unit={rulerUnitOf(doc)}
          scale={scale}
          origin={rulerZero}
          size={{ w: outer.w, h: outer.h }}
          lines={rulerLines}
          onGuidePress={(direction, e) => {
            e.preventDefault();
            startGuideDrag(direction, null);
          }}
        />
      )}
      <div
        className={`pasteboard${panning ? ' panning' : ''}${editing?.isolated ? ' isolated' : ''}${DRAWING_TOOLS.has(activeTool) && grayReceivesMouse(pasteboardInput) ? ' crosshair' : ''}`}
        ref={pasteboardRef}
        data-layout={rulersOn ? 'stageview.view' : 'stageview'}
        data-layout-client="stageview.pasteboard"
        data-layout-vscroll="stageview.vscroll"
        data-layout-hscroll="stageview.hscroll"
        style={{ overflowX: bars.horizontal ? 'scroll' : 'hidden', overflowY: bars.vertical ? 'scroll' : 'hidden', ...(activeTool === 'hand' ? { cursor: drag?.mode === 'hand' ? 'grabbing' : 'grab' } : {}) }}
        // O original grava uma mudança de seleção a cada clique no palco, mesmo na própria seleção: isso encerra a soma das setas (pressEndsNudge).
        // Na captura, antes do tratador da ferramenta e do canvas; a barra de rolagem não conta.
        // O Info acompanha o mouse em toda a vista; antes dos tratadores das ferramentas e sem tirar nada deles.
        onPointerMoveCapture={(e) => {
          const pan = panRef.current;
          if (pan && e.pointerId !== pan.pointerId) return e.stopPropagation();
          const step = pressStep({ kind: 'move', buttons: e.buttons, busy: pressBusy() });
          if (step.act === 'panMove') {
            panView(e.currentTarget, pan!, e);
            return e.stopPropagation();
          }
          if (step.act === 'panEnd') {
            endPan();
            return e.stopPropagation();
          }
          if (step.act === 'ignore') return e.stopPropagation();
          if (step.act === 'toolEnd') {
            // O pointerup sintético precisa do estado 'idle' para ser tratado; 'spent' vale depois dele.
            pressRef.current = 'idle';
            endToolPress(e);
            pressRef.current = 'spent';
            return e.stopPropagation();
          }
          if (e.buttons === 0 && infoPointerWatched() && inView(e)) setInfoPointer(infoTextsAt(e));
        }}
        onPointerDownCapture={(e) => {
          const was = pressRef.current;
          const bounds = e.currentTarget.getBoundingClientRect();
          const inBars = e.clientX - bounds.left >= e.currentTarget.clientWidth || e.clientY - bounds.top >= e.currentTarget.clientHeight;
          const step = pressStep({ kind: 'down', button: e.button, inView: !inBars, busy: pressBusy() });
          if (step.act === 'panStart') {
            panRef.current = { client: [e.clientX, e.clientY], scroll: [e.currentTarget.scrollLeft, e.currentTarget.scrollTop], pointerId: e.pointerId };
            setPanning(true);
            // Por último: se a captura falhar, o gesto já está guardado e termina normalmente.
            e.currentTarget.setPointerCapture(e.pointerId);
            return;
          }
          if (step.act === 'ignore') {
            if (was === 'pan') {
              e.stopPropagation();
              e.preventDefault();
            }
            return;
          }
          if (e.button === 2) return beginStageMenuPress(e);
          if (e.button !== 0) return;
          const r = e.currentTarget.getBoundingClientRect();
          if (e.clientX - r.left >= e.currentTarget.clientWidth || e.clientY - r.top >= e.currentTarget.clientHeight) return;
          // O aperto congela o painel Info (W, H, X, Y e a cor ficam como estavam) até soltar; o cursor mostra o ponto do aperto e, ao soltar, o de soltar.
          if (infoPointerWatched()) {
            setInfoPointer(infoTextsAt(e));
            freezeInfo();
            const thaw = (up: globalThis.PointerEvent) => {
              window.removeEventListener('pointerup', thaw);
              window.removeEventListener('pointercancel', thaw);
              const at = infoCursorPoint(toStage(up), editing || props.screen ? { offset: viewOffset, isolated: props.infoIsolated ?? null } : null);
              thawInfo({ x: formatInfoCursor(at[0]), y: formatInfoCursor(at[1]) });
            };
            window.addEventListener('pointerup', thaw);
            window.addEventListener('pointercancel', thaw);
          }
          // O cinza que não recebe o mouse (Pasteboard desligado) não é um clique no palco: nem aviso, nem guia, nem tirar a seleção.
          if (e.target === e.currentTarget && !grayReceivesMouse(pasteboardInput) && grayPress(activeTool, pasteboardInput) === 'ignore') return;
          // Tocando: nenhuma ferramenta nem o aperto do palco rodam; o aviso das de desenho, e só a Hand e a Zoom agem.
          if (props.playing) {
            const press = playbackStagePress(activeTool);
            if (press !== 'allow') {
              if (press === 'notice') props.onPlaybackDraw();
              e.stopPropagation();
              e.preventDefault();
              return;
            }
          }
          // Com a Selection, o aperto numa guia visível e destravada a agarra antes de qualquer outro tratamento (ela está por cima do desenho); travada, o aperto segue
          // o caminho normal e vira retângulo de seleção.
          if (activeTool === 'selection' && !props.playing && props.guides.settings.show && !props.guides.settings.lock && inView(e)) {
            const hit = pickGuide(props.guides.placed.active, toStage(e), tolerance);
            const guide = hit === null ? undefined : props.guides.placed.active.find((g) => g.index === hit);
            if (guide) {
              e.stopPropagation();
              e.preventDefault();
              startGuideDrag(guide.direction, guide.index);
              return;
            }
          }
          // Com a Selection, o aperto num marcador de shape hint o agarra (antes de qualquer gesto da Selection); fora deles, o clique que
          // selecionar forma ou elemento esconde os hints (o 'selectShape' depois de soltar, com a seleção que o gesto deixou).
          if (props.hints && activeTool === 'selection') {
            const index = hintAt(props.hints.markers, toStage(e), HINT_HIT_RADIUS / scale);
            if (index !== null) {
              props.onStagePress({ shift: e.shiftKey });
              e.stopPropagation();
              e.preventDefault();
              e.currentTarget.setPointerCapture(e.pointerId);
              hintDragRef.current = { index, to: props.hints.markers.find((m) => m.index === index)!.at };
              setHintDrag(hintDragRef.current);
              return;
            }
            const onVisibility = props.onHintVisibility;
            window.addEventListener('pointerup', () => setTimeout(() => selectionNow.current && onVisibility?.('selectShape'), 0), { once: true });
          }
          if (!pressEndsNudge(activeTool)) return;
          props.onStagePress({ shift: e.shiftKey });
        }}
        // Pasteboard desligado com uma edição de texto aberta: o aperto no cinza não faz nada, e o campo segue recebendo o que se digita (como o original).
        // Sem isto o aperto tira o foco da caixa escondida e, como nada muda de estado (não há renderização que o devolva), o que vem depois se perde.
        onMouseDown={(e) => {
          // O meio nunca liga a rolagem automática do navegador (nem cola a seleção no Linux); com o gesto na vista, o foco também fica onde estava (a caixa escondida do texto).
          if (e.button === 1 || pressRef.current !== 'idle') e.preventDefault();
          if (textSession && e.button === 0 && e.target === e.currentTarget && !grayReceivesMouse(pasteboardInput) && inView(e)) e.preventDefault();
        }}
        onMouseUp={(e) => {
          if (e.button === 1) e.preventDefault();
        }}
        onAuxClick={(e) => {
          if (e.button === 1) e.preventDefault();
        }}
        onPointerUpCapture={(e) => {
          const step = pressStep({ kind: 'up', button: e.button });
          if (step.act === 'panEnd') endPan();
          if (step.act === 'panEnd' || step.act === 'ignore') e.stopPropagation();
        }}
        onPointerCancelCapture={(e) => {
          const step = pressStep({ kind: 'cancel' });
          if (step.act === 'panEnd') endPan();
          if (step.act === 'panEnd') e.stopPropagation();
        }}
        // O menu abre ao soltar o botão direito (stageMenuRelease); o do sistema nunca abre sobre a vista.
        onContextMenu={(e) => e.preventDefault()}
        onDoubleClickCapture={(e) => {
          // O duplo clique do esquerdo com o meio apertado não faz nada.
          if (pressRef.current !== 'idle') e.stopPropagation();
          // Tocando, o duplo clique também não faz nada (não entra em grupo).
          if (props.playing && playbackStagePress(activeTool) !== 'allow') e.stopPropagation();
        }}
        // Hand: arrastar em qualquer lugar, dentro ou fora do palco, rola a área de trabalho.
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          // O aperto no cinza vazio que age como o palco chama o mesmo tratador (a captura vai para o canvas); o do palco chega ao canvas.
          if (e.target === e.currentTarget && inView(e)) {
            const press = grayPress(activeTool, pasteboardInput);
            if (press === 'ignore') return;
            if (press === 'stage') return stagePointerDown(e);
          }
          if (activeTool === 'lasso') {
            // O laço começa e passa também fora do palco; apertar na barra de rolagem não conta.
            const r = e.currentTarget.getBoundingClientRect();
            if (e.clientX - r.left >= e.currentTarget.clientWidth || e.clientY - r.top >= e.currentTarget.clientHeight) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            lassoDown(e, toStage(e));
            return;
          }
          if (activeTool === 'pen') {
            // Como o laço, a Pen começa e passa também fora do palco; apertar na barra de rolagem não conta.
            const r = e.currentTarget.getBoundingClientRect();
            if (e.clientX - r.left >= e.currentTarget.clientWidth || e.clientY - r.top >= e.currentTarget.clientHeight) return;
            penDown(e, toStage(e));
            return;
          }
          if (activeTool !== 'hand') return;
          e.currentTarget.setPointerCapture(e.pointerId);
          setDrag({ mode: 'hand', client: [e.clientX, e.clientY], scroll: [e.currentTarget.scrollLeft, e.currentTarget.scrollTop] });
        }}
        onPointerMove={(e) => {
          if (hintDragRef.current) return hintMoved(e);
          // Sem botão no cinza, o cursor da ferramenta como no palco; com o Pasteboard desligado, a seta padrão. Com botão o evento vem do canvas capturado.
          if (e.buttons === 0 && e.target === e.currentTarget && activeTool !== 'hand' && activeTool !== 'lasso' && activeTool !== 'pen') {
            grayHoverCursor(e.currentTarget, e, e.altKey, e.ctrlKey);
            return;
          }
          if (activeTool === 'lasso') return lassoMoved(e, toStage(e));
          if (activeTool === 'pen') return penMoved(e, toStage(e));
          // No Fit in Window não há barras e a Hand não rola (panView).
          if (drag?.mode === 'hand') panView(e.currentTarget, drag, e);
        }}
        onPointerUp={(e) => {
          if (hintDragRef.current) return hintReleased(e);
          if (activeTool === 'lasso') return lassoReleased(e, toStage(e));
          if (activeTool === 'pen') {
            penStep({ kind: 'up', p: penDragPoint(toStage(e)), shift: e.shiftKey, alt: e.altKey });
            penShift.current = [0, 0];
            return;
          }
          if (drag?.mode === 'hand') setDrag(null);
        }}
        onPointerLeave={() => setPenHover(null)}
        onPointerCancel={() => {
          if (hintDragRef.current) {
            hintDragRef.current = null;
            setHintDrag(null);
            return;
          }
          if (activeTool === 'pen') return penStep({ kind: 'end' });
          if (activeTool !== 'lasso') return;
          if (lassoRef.current || lassoMoveRef.current) props.onDragActiveChange(false);
          lassoMoveRef.current = null;
          setLassoGesture(null);
          setDrag(null);
        }}
        onDoubleClick={(e) => {
          const g = lassoRef.current;
          if (activeTool === 'lasso' && g) applyLasso(lassoInput(g, { kind: 'double', p: toStage(e) }), e.shiftKey);
          if (activeTool === 'pen') penStep({ kind: 'double' });
          // No cinza que age como o palco o duplo clique é o do palco (que já sai da edição no vazio); o do canvas chega aqui por bolha e o alvo o ignora.
          if (e.target !== e.currentTarget) return;
          if (grayPress(activeTool, pasteboardInput) === 'stage' && inView(e)) return stageDoubleClick(e);
          // Sem ele (Pasteboard desligado) a saída da edição segue como era (escolha do Flush).
          if (activeTool === 'selection' && editing) props.onExitTo(editing.trail.length - 1, 'emptyDoubleClick');
        }}
        // O desenho sai numa tela do tamanho da vista: a rolagem o refaz.
        onScroll={() => setScrollTick((t) => t + 1)}
      >
        <canvas
          ref={canvasRef}
          className={`stage${DRAWING_TOOLS.has(activeTool) ? ' crosshair' : ''}`}
          data-layout="stage"
          data-scale={scale}
          // Este elemento só recebe o ponteiro e marca o lugar do palco; o desenho sai em `.stage-paint` (tela do tamanho da vista).
          width={1}
          height={1}
          style={{ width, height, margin: viewMargin(viewSpace()) * scale }}
          onPointerDown={stagePointerDown}
          onPointerMove={(e) => {
            const p = toStage(e);
            if (!drag && esbActive) {
              // Com o botão apertado, Down dentro da área e Up fora; sem apertar, Over e a mão sobre a área do Hit.
              const target = simpleButtonAt(doc, currentFrame, p);
              const held = e.buttons === 0 ? null : esbPointer.current.held;
              moveButtonPointer({ over: target, held });
              if (held && held !== 'outside') return;
              if (target && !held) {
                e.currentTarget.style.cursor = 'pointer';
                return;
              }
            }
            if (!drag) return updateCursor(e.currentTarget, p, e.altKey, e.ctrlKey);
            if (drag.mode === 'draw') {
              const end = snapDrawEnd(drag.snap, activeTool as 'line' | 'rectangle' | 'oval', drag.start, p, e.shiftKey);
              setDrag({ ...drag, end: end.point, shift: e.shiftKey, alt: e.altKey, ring: end });
            }
            else if (drag.mode === 'marquee' || drag.mode === 'subMarquee') setDrag({ ...drag, end: p });
            else if (drag.mode === 'subPoints') continueSubPoints(drag, p, e.altKey);
            else if (drag.mode === 'convert') continueConvert(drag, p, e.currentTarget);
            else if (drag.mode === 'press') continuePress(drag, p);
            else if (drag.mode === 'interpolated') {
              if (Math.hypot(p[0] - drag.start[0], p[1] - drag.start[1]) < DRAG_THRESHOLD_PX / scale) return;
              const made = props.onInterpolatedDrag(drag.layer);
              const placed = made && made.selection.frame === currentFrame ? frameContentAt(made.doc, made.selection.layer, currentFrame) : undefined;
              if (!made || !placed) return setDrag(null);
              const sel = frameSelectionOf(made.selection);
              // O arraste segue como o de sempre a partir do aperto, com a seleção nova (o App a põe no estado; o próximo movimento já a enxerga).
              setDrag({ mode: 'move', start: drag.start, recorded: false, origin: { content: placed, sel }, offset: [0, 0], copy: false, snap: moveSetup(made.doc, made.selection.layer, placed, sel, drag.start), ring: null, guides: [] });
            }
            else if (drag.mode === 'gradient') {
              continueGradient(drag, p);
              const axes = targetAxes(drag.target);
              setDragCursor(e.currentTarget, gradientCursor(drag.handle, axes.u, axes.v));
            }
            else if (drag.mode === 'transform') continueTransform(drag, e, p);
            else if (drag.mode === 'elementTransform') continueElementTransform(drag, e, p);
            else if (drag.mode === 'stageTransform') continueStageTransform(drag, e, p);
            else if (drag.mode === 'freehand') {
              // Eventos agrupados pelo navegador entre dois quadros: o caminho fica com todos os pontos.
              const events = e.nativeEvent.getCoalescedEvents?.() ?? [];
              setDrag({ ...drag, points: [...drag.points, ...(events.length ? events.map(toStage) : [p])] });
            } else if (drag.mode === 'erase') {
              const events = e.nativeEvent.getCoalescedEvents?.() ?? [];
              setDrag({ ...drag, points: [...drag.points, ...(events.length ? events.map(toStage) : [p])], shift: e.shiftKey });
            } else if (drag.mode === 'zoom') setDrag({ ...drag, end: p });
            else if (drag.mode === 'text') {
              setDrag({ ...drag, end: p });
              if (drag.plan.kind === 'caret' || drag.plan.kind === 'enter') props.text?.dragSelect(drag.anchor, p);
            }
            else if (drag.mode === 'move') {
              // O Alt (ou o Ctrl) do último evento decide se este arraste copia; o cursor acompanha.
              const copy = mayCopy() && copiesOnRelease({ alt: e.altKey, ctrl: e.ctrlKey });
              const snapped = moveSnapAt(drag, p);
              continueMove(drag, snapped?.offset ?? quantize([p[0] - drag.start[0], p[1] - drag.start[1]]), copy, snapped ?? { ring: null, guides: [] });
              setDragCursor(e.currentTarget, copy ? CURSOR_COPY : CURSOR_MOVE);
            }
          }}
          onPointerUp={(e) => {
            // Soltar o botão apertado do Enable Simple Buttons: Over se o mouse está em cima, senão Up. Nada é selecionado.
            if (esbPointer.current.held) {
              const held = heldButton();
              moveButtonPointer({ over: esbActive ? simpleButtonAt(doc, currentFrame, toStage(e)) : null, held: null });
              if (held) return;
            }
            if (!drag) return;
            const p = toStage(e);
            setDrag(null);
            if (drag.mode === 'transform' || drag.mode === 'elementTransform' || drag.mode === 'stageTransform') {
              props.onDragActiveChange(false);
              if (drag.gesture.zone.kind === 'envelope') finishEnvelope(drag);
              // Vários quadros: ao soltar, a atual vai para a camada mais de baixo com forma solta, como o original.
              else if (drag.recorded && !editing && selection) {
                const current = multiFrameCurrent(selection);
                if (current !== null) props.onSelectLayer(current);
              }
            }
            if (drag.mode === 'draw') {
              const end = snapDrawEnd(drag.snap, activeTool as 'line' | 'rectangle' | 'oval', drag.start, p, e.shiftKey);
              // As setas ainda apertadas fecham a conta aqui; o Properties só mostra o raio novo agora, e o valor fica para os próximos.
              const held = radiusArrow.current;
              radiusArrow.current = null;
              const delta = drag.radiusDelta + (held ? held.dir * (radiusArrowSteps(e.timeStamp - held.downAt) - held.applied) : 0);
              if (delta !== 0 && activeTool === 'rectangle') props.onRectangleOptions(nudgeCornerRadii(props.rectangleOptions, delta));
              const shape = shapeFromDrag(activeTool, drag.start, end.point, e.shiftKey, drawStyle, drawOptions(delta, e.altKey));
              if (shape) props.onDraw(shape);
            } else if (drag.mode === 'marquee') {
              finishMarquee(drag.start, p, drag.add);
            } else if (drag.mode === 'subMarquee') {
              finishSubMarquee(drag, p);
            } else if (drag.mode === 'convert') {
              finishConvert(drag);
            } else if (drag.mode === 'press') {
              finishPress(drag, p);
            } else if (drag.mode === 'erase') {
              finishErase(drag, p, e.shiftKey);
            } else if (drag.mode === 'freehand') {
              finishFreehand([...drag.points, p], drag.snap);
            } else if (drag.mode === 'zoom') {
              finishZoom(drag, p);
            } else if (drag.mode === 'text') {
              props.text?.release(drag.plan, drag.start, p);
            } else if (drag.mode === 'move') {
              finishMove(drag, p, e);
            }
          }}
          onPointerCancel={() => {
            esbPointer.current = BUTTON_POINTER_IDLE;
            setButtonPress(null);
            if (drag?.mode === 'transform' || drag?.mode === 'elementTransform' || drag?.mode === 'stageTransform' || drag?.mode === 'erase') props.onDragActiveChange(false);
            setDrag(null);
          }}
          onPointerLeave={() => {
            if (!esbPointer.current.held && esbPointer.current.over) moveButtonPointer({ over: null, held: null });
          }}
          onDoubleClick={stageDoubleClick}
        />
        <canvas ref={paintRef} className="stage-paint" />
        <canvas ref={transition.holdRef} className="edit-transition-hold" width={1} height={1} />
        {textSession && (
          <textarea
            ref={sinkRef}
            className="text-input-sink"
            aria-label="Text input"
            rows={1}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            onInput={(e) => {
              const sink = e.currentTarget;
              if ((e.nativeEvent as InputEvent).isComposing) setComposing(sink.value);
              else sinkTyped(sink);
            }}
            onCompositionUpdate={(e) => setComposing(e.data)}
            // A confirmação: o input que o Chromium manda depois já levou o texto; se não levou, ele ainda está na caixa.
            onCompositionEnd={(e) => {
              const sink = e.currentTarget;
              setTimeout(() => sinkTyped(sink), 0);
            }}
          />
        )}
        <canvas ref={lassoOverlayRef} className="lasso-overlay" />
        <canvas ref={lassoInvertedRef} className="lasso-overlay inverted" />
        <canvas ref={transition.ringRef} className="edit-transition" data-transition="none" width={1} height={1} />
      </div>
      </div>
      </div>
    </section>
  );
}
