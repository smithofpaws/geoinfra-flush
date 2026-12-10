// Refaz um roteiro do roteiro de ações ft-*.json (a cena e as ações de teclado e mouse que o original de
// verdade executou) com as mesmas funções do core que o StageArea chama, para comparar o resultado
// com a geometria exportada. O roteamento do ponteiro aqui é o do StageArea:
// o que decide é beginGesture/gestureAt/zoneAt; o e2e cobre a fiação de verdade.
import {
  applyTransformCommand,
  beginGesture,
  gestureAt,
  resetPivot,
  stepGesture,
  zoneAt,
  transformView,
  type TransformCommand,
  type TransformModifiers,
} from './freeTransform';
import { parseSmoothing } from './brush';
import { addDrawingObject, drawIntoObject, penSegmentPlace } from './drawingObject';
import { anchorToolClick, convertDragAt, convertDragStart, penEraseSegment, penJoinTarget, penOrigin, penShapeClick, penTarget, type AnchorToolId } from './anchorTools';
import type { FrameElement } from './document';
import { shapeFromDrag } from './drawingTools';
import {
  DEFAULT_OVAL_OPTIONS,
  parseOvalField,
  resetOvalOptions,
  setOvalClosePath,
  setOvalField,
  type OvalField,
  type OvalOptions,
} from './ovalOptions';
import {
  DEFAULT_RECTANGLE_OPTIONS,
  RECTANGLE_CORNERS,
  cornerFieldEnabled,
  parseCornerRadiusField,
  resetRectangleOptions,
  setCornerRadius,
  toggleCornerLock,
  type RectangleCorner,
  type RectangleOptions,
} from './rectangleOptions';
import { DEFAULT_ERASER_OPTIONS, eraserPass, faucetClick, faucetTolerance, type EraserOptions } from './eraser';
import { lockToAxis } from './freehand';
import { emptyHistory, record, redo, undo, type History } from './history';
import { quantize, type Point } from './geometry';
import { endLassoMove, exceedsDragThreshold, lassoInput, lassoSelect, startLasso, type LassoGesture, type LassoInput, type LassoStep } from './lasso';
import { paintBucket } from './paint';
import { DEFAULT_PENCIL_OPTIONS, pencilShape, pencilSmoothingEnabled, type PencilMode, type PencilOptions } from './pencil';
import { penAfterHistory, penClosesAt, penInput, penSecondPressIgnored, penSegmentShape, type PenInput, type PenPath } from './pen';
import { driverPath, stepShape } from './scenario';
import {
  CLICK_TOLERANCE_PX,
  clickTolerancePx,
  commitSelection,
  deleteSelection,
  floatingAtOffset,
  hitsFloating,
  lift,
  marqueeSelect,
  moveSelection,
  partsAt,
  selectAll,
  selectionChanged,
  toggleParts,
  type LiftedSelection,
} from './selection';
import { emptyShape, mergeShapes, type Shape } from './shape';
import type { DrawingLists } from './preferences';
import { snapDrawEnd, snapDrawStart, snapDistancesFor, snapPivot, snapTargets, type DrawSnap, type SnapDistances, type SnapTargets } from './snap';
import {
  deleteAnchors,
  EMPTY_SUBSELECTION,
  isEmptySubselection,
  marqueeSubselection,
  nudgeAnchors,
  pressSubselection,
  setEndArrival,
  showPath,
  subselectionDragAt,
  type SubPress,
  type Subselection,
} from './subselection';
import { nextFreeTransformMode, type ActiveTransformMode, type FreeTransformMode, type GapSize } from './toolOptions';
import { HIDES_SELECTION_TOOLS, SHOWS_PATHS_TOOLS, keepsSelectionOnSwitch, type ToolId } from './tools';

export type UiStep =
  | ['rect' | 'oval', [number, number, number, number], string | null, string | null]
  /** O 5º elemento é a espessura (pontas e cantos redondos, miter 3); sem ele, a espessura 1 de sempre. */
  | ['line', [Point, Point], null, string, number?]
  | ['selectall']
  | ['restroke', string, number]
  /** Clique da Selection na montagem: levanta o que estiver ali (o `restroke` seguinte age só nisso). */
  | ['click', Point]
  /** Cor de fundo do documento: não muda a geometria. */
  | ['background', string]
  | ['deselect']
  /** Apaga a seleção da montagem (o `click` anterior): deixa o buraco. */
  | ['delete'];

export interface UiScenario {
  steps: UiStep[];
  /** Zoom do palco (1 = 100%); dá o tamanho de um pixel de tela. */
  zoom?: number;
  /** Cores da barra na montagem (os roteiro de ações): a Pen desenha com `stroke` e `thickness` (padrão #000000, 1). */
  toolbar?: { fill?: string | null; stroke?: string | null; thickness?: number };
  /** `.fla` aberto antes das ações (os roteiro de ações com "open"); quem refaz passa a forma em `opts.start`. */
  open?: string;
  actions: Record<string, unknown>[];
}

/**
 * O roteiro com cada ponto de `click`, `move` e `path` deslocado por d. Com zoom 100% o mouse do original chega 1 twip
 * à esquerda às vezes: os testes refazem o roteiro com esse desvio; o app não o imita.
 */
export function offsetMouse(s: UiScenario, d: Point): UiScenario {
  const shift = (p: Point): Point => [p[0] + d[0], p[1] + d[1]];
  return {
    ...s,
    actions: s.actions.map((a) => {
      if (Array.isArray(a.path)) return { ...a, path: (a.path as Point[]).map(shift) };
      if (Array.isArray(a.move)) return { ...a, move: (a.move as Point[]).map(shift) };
      if (Array.isArray(a.click)) return { ...a, click: shift(a.click as unknown as Point) };
      return a;
    }),
  };
}

/** Pontos a cada `step` ao longo dos vértices (as pontas ficam), como o mouse mandaria. */
function mousePath(corners: Point[], step: number): Point[] {
  const out: Point[] = [corners[0]!];
  for (let i = 1; i < corners.length; i++) {
    const [a, b] = [corners[i - 1]!, corners[i]!];
    const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let k = 1; k <= n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  return out;
}

/** Onde ficam, na janela do original dos roteiros pcl-*, o botão Pencil Mode, os itens dele e o número do Smoothing (clickWindow). */
export interface PencilUiLayout {
  modeButton: Point;
  modeItems: Readonly<Record<PencilMode, Point>>;
  /** O número do Smoothing: um clique abre o campo (só no Smooth), as teclas vão para ele e '\r' aplica (parseSmoothing). */
  smoothing: Point;
}

/** Um traço do Pencil refeito: os pontos que o driver mandou, as opções e o pixel de então e o que saiu (null = nada). */
export interface PencilPass {
  points: Point[];
  options: PencilOptions;
  pixel: number;
  shape: Shape | null;
}

/** Onde ficam, na janela do original dos roteiros ro-*, os campos, o cadeado e o Reset do Rectangle Options (clickWindow). */
export interface RectangleFieldsLayout {
  fields: Readonly<Record<RectangleCorner, Point>>;
  lock: Point;
  reset: Point;
}

/** Os pontos de tela do Properties do original (janela 1920 × 1080 dos cenários ro-*) conferidos no . */
export const RECTANGLE_FIELDS_LAYOUT: RectangleFieldsLayout = {
  fields: { topLeft: [1405, 762], topRight: [1531, 762], bottomLeft: [1405, 788], bottomRight: [1531, 788] },
  lock: [1370, 816],
  reset: [1531, 813],
};

/** Onde ficam, na janela do original dos roteiros oo-*, os campos, a caixa Close path e o Reset do Oval Options (clickWindow). */
export interface OvalFieldsLayout {
  fields: Readonly<Record<OvalField, Point>>;
  closePath: Point;
  reset: Point;
}

/** Os pontos de tela do Properties do original (janela 1920 × 1080 dos cenários oo-*) conferidos no . */
export const OVAL_FIELDS_LAYOUT: OvalFieldsLayout = {
  fields: { startAngle: [1530, 762], endAngle: [1530, 788], innerRadius: [1530, 817] },
  closePath: [1388, 844],
  reset: [1530, 844],
};

export interface UiReplay {
  /** O desenho no fim, com a seleção que sobrar já solta. */
  shape: Shape;
  /** A seleção no fim (null = solta). */
  selection: LiftedSelection | null;
  /** Seleção no momento de cada `{ "probe": nome }`, para comparar /. */
  probes: Record<string, LiftedSelection | null>;
  /** A seleção ainda levantada em cada `{ "snap": nome }` (fora de `probes`: os testes antigos percorrem as chaves dele). */
  selectionAt: Record<string, LiftedSelection | null>;
  /** Subselection em cada `{ "capture": "<nome>.png" }` (chave sem ".png"); null = nada mostrado. */
  subProbes: Record<string, Subselection | null>;
  /** Caminho da Pen em cada `{ "capture" }` (chave sem ".png"); null = nenhum. */
  penProbes: Record<string, PenPath | null>;
  /** Desenho da camada em cada `{ "capture" }` (a seleção levantada não é fundida). */
  shapeProbes: Record<string, Shape>;
  /** Um item por traço (ou clique) do Pencil, na ordem do roteiro; só com `opts.pencil` o caminho é o do driver. */
  pencilPasses: PencilPass[];
  /** Os Drawing Objects que a Pen criou com o Object Drawing ligado (tecla J), na ordem (`addDrawingObject`/`drawIntoObject`); vazio sem J. */
  elements: FrameElement[];
  /** O modo da Free Transform no fim do roteiro (null = nenhum). */
  mode: FreeTransformMode | null;
  /** O modo da Free Transform em cada `{ "probe" }` e `{ "capture" }` (chave sem ".png"). */
  modes: Record<string, FreeTransformMode | null>;
}

/** Os ids das listas da página Drawing no roteiro de teste do original e os valores por posição. */
const DRAWING_DIALOG_LISTS: Readonly<Record<number, { field: keyof DrawingLists; values: readonly string[] }>> = {
  14603: { field: 'connectLines', values: ['mustBeClose', 'normal', 'canBeDistant'] },
  14617: { field: 'smoothCurves', values: ['off', 'rough', 'normal', 'smooth'] },
  15182: { field: 'recognizeLines', values: ['off', 'strict', 'normal', 'tolerant'] },
  15619: { field: 'recognizeShapes', values: ['off', 'strict', 'normal', 'tolerant'] },
  15811: { field: 'clickAccuracy', values: ['strict', 'normal', 'tolerant'] },
};

const ARROWS: Record<number, Point> = { 37: [-1, 0], 38: [0, -1], 39: [1, 0], 40: [0, 1] };
const KEY_TOOLS: Record<string, ToolId> = { N: 'line', R: 'rectangle', O: 'oval', V: 'selection', A: 'subselection', Q: 'freeTransform', H: 'hand', E: 'eraser', L: 'lasso', Y: 'pencil', P: 'pen', C: 'convertAnchor', K: 'paintBucket' };
/** `=` e `-` chegam como `vk` (teclas de pontuação do original/AutoHotkey): 187 e 189. */
const VK_TOOLS: Record<number, ToolId> = { 187: 'addAnchor', 189: 'deleteAnchor' };
const PENCIL_STROKE = { color: '#000000', thickness: 1 };

/**
 * `menu`: comando executado no lugar dos `hoverWindow` (cliques de menu em pixels da janela).
 * `eraser`: Eraser Mode, ponta e Faucet em uso (os cliques no flyout das opções, `clickWindow`, não são
 * interpretados aqui); o padrão é DEFAULT_ERASER_OPTIONS.
 * `polygonButton`: ponto (pixels da janela do original) do botão Polygon Mode nos `clickWindow` dos roteiros do
 * Lasso; um `clickWindow` nele liga ou desliga o Polygon Mode.
 * `pencilMode`: modo do Pencil nos `path` com a ferramenta Y (padrão 'straighten').
 * `setupUndoable`: a montagem (`steps`) vira o primeiro passo de Desfazer, como no original, onde o original que a monta é
 * desfazível. `'each'`: um passo de Desfazer por passo da montagem (no original cada chamada do
 * original é um passo: desfaz o retângulo e depois a segunda reta). Padrão false: os outros roteiros não mudam.
 * `start`: o desenho de partida (a cena do `.fla` de `s.open`), antes dos `steps`.
 * `pencil`: onde ficam o botão Pencil Mode, os itens dele e o número do Smoothing nos `clickWindow` dos roteiros pcl-*. Com ele, o `path`
 * do Pencil vira os pontos do driver do original (`driverPath`, em pixels de tela) e o `click` vira um traço de um ponto; sem ele, `mousePath` de 2 px
 * (os roteiros pcont-*).
 * `gapItems`: ponto (pixels da janela do original) de cada item do menu Gap Size do Paint Bucket; um `clickWindow` num deles escolhe
 * aquele Gap Size (padrão 'none'). O `click` do balde pinta com a cor de preenchimento da barra (`toolbar.fill`) e o zoom do roteiro.
 * `modeButtons`: ponto (pixels da janela do original) dos botões Rotate and Skew, Scale e Distort das Options da Free Transform; um
 * `clickWindow` num deles liga ou desliga o modo (com a Free Transform ativa e uma seleção, como o botão habilitado). O modo volta a nenhum
 * ao trocar de ferramenta, em Ctrl+Z e Ctrl+Y e quando a seleção some; o roteiro lê o que sobrou em `UiReplay.mode`.
 * `snap`: o Snap to Objects ligado com essas distâncias: o começo e o fim da Line, cada clique da Pen, as pontas do Pencil, o giro
 * da Free Transform e o ponto de transformação grudam nos alvos que o desenho tem naquele momento (a seleção levantada entra onde está, só no
 * ponto de transformação). Sem ele nada gruda, como no original com o ímã desligado (os).
 * `drawing`: as listas de Edit > Preferences > Drawing no começo do roteiro. Com ele os `dialogSelect` e `dialogButton` da página Drawing
 * (pd-*) mudam as listas no meio, e o Pencil, o clique e o snap as seguem: o Pencil recebe as listas, a tolerância do clique é
 * `clickTolerancePx(clickAccuracy)`, a Subselection alcança o mesmo e, com `snap` (que então só diz "ímã ligado"), as distâncias são `snapDistancesFor`.
 * Sem ele nada disso muda (as constantes de Normal) e os `dialog*` não fazem nada.
 */
export function replayUiScenario(
  s: UiScenario,
  opts: {
    menu?: TransformCommand;
    eraser?: EraserOptions;
    polygonButton?: Point;
    pencilMode?: PencilMode;
    setupUndoable?: boolean | 'each';
    start?: Shape;
    gapItems?: Readonly<Partial<Record<GapSize, Point>>>;
    pencil?: PencilUiLayout;
    snap?: SnapDistances;
    drawing?: DrawingLists;
    modeButtons?: Readonly<Partial<Record<ActiveTransformMode, Point>>>;
    /** Onde ficam os campos do Rectangle Options nos `clickWindow` (sem isso o Properties não existe no replay). */
    rectangleFields?: RectangleFieldsLayout;
    /** O estado do Rectangle Options no começo (padrão: o de fábrica). */
    rectangle?: RectangleOptions;
    /** Onde ficam os campos, o Close path e o Reset do Oval Options nos `clickWindow`. */
    ovalFields?: OvalFieldsLayout;
    /** O estado do Oval Options no começo (padrão: o de fábrica). */
    oval?: OvalOptions;
    /** O cenário tirou o traço pelo painel Color (No color), que o replay não lê: Rectangle e Oval desenham sem traço. */
    drawStroke?: null;
  } = {},
): UiReplay {
  const pixel = 1 / (s.zoom ?? 1);
  // Edit > Preferences > Drawing: as listas de agora e o rascunho da janela; sem `opts.drawing` valem as constantes de Normal.
  let lists: DrawingLists | undefined = opts.drawing;
  let draft: DrawingLists | undefined = opts.drawing;
  const clickPx = () => (lists ? clickTolerancePx(lists.clickAccuracy) : CLICK_TOLERANCE_PX);
  const snapNow = (): SnapDistances | undefined => (opts.snap && lists ? snapDistancesFor(lists) : opts.snap);
  let tolerance = clickPx() * pixel;
  const eraser = opts.eraser ?? DEFAULT_ERASER_OPTIONS;
  let shape = opts.start ?? emptyShape();
  let sel: LiftedSelection | null = null;
  let tool: ToolId = 'selection';
  /** Botão preso (`hold`) até um `up`: o Esc nesse intervalo não faz nada. */
  let holding = false;
  /** Passada da Eraser com o botão preso: aplicada no `up`. */
  let pendingErase: Point[] | null = null;
  let pendingShift = false;
  // Lasso: o laço em andamento, o arraste da seleção, o mouse e as teclas Alt e Shift como o roteiro deixou.
  let lasso: LassoGesture | null = null;
  let lassoMove: { start: LiftedSelection; from: Point; started: boolean; dx: number; dy: number } | null = null;
  let lassoPolygon = false;
  // Paint Bucket: o Gap Size escolhido no menu da área Options (preferência do programa, como o Polygon Mode).
  let gap: GapSize = 'none';
  // Pencil: o modo e o Smoothing escolhidos (preferência do programa), o menu Pencil Mode aberto e o texto do campo Smoothing (null = fechado).
  let pencilOptions: PencilOptions = { ...DEFAULT_PENCIL_OPTIONS, mode: opts.pencilMode ?? DEFAULT_PENCIL_OPTIONS.mode };
  let pencilMenu = false;
  let smoothingText = null as string | null;
  // Rectangle Options: os valores da sessão, o campo aberto (canto e texto) e o Object Drawing do original. Com um Drawing Object recém-desenhado
  // selecionado o Properties mostra o objeto (sem a seção) até soltar a seleção.
  let rectOptions: RectangleOptions = opts.rectangle ?? DEFAULT_RECTANGLE_OPTIONS;
  let rectField = null as { corner: RectangleCorner; text: string } | null;
  let objectSelected = false;
  // Oval Options: os valores da sessão, o campo aberto, o preenchimento da barra (o original `ink~fill~` o muda) e o Drawing Object recém-desenhado.
  let ovalOptions: OvalOptions = opts.oval ?? DEFAULT_OVAL_OPTIONS;
  let ovalField = null as { field: OvalField; text: string } | null;
  let barFill: string | null = s.toolbar?.fill ?? null;
  let pendingObject: Shape | null = null;
  const pencilPasses: PencilPass[] = [];
  let mouse: Point = [0, 0];
  let altHeld = false;
  let shiftHeld = false;
  let ctrlHeld = false;
  // Free Transform: o modo ligado nas Options (memória do programa, como no App).
  let mode: FreeTransformMode | null = null;
  const modes: Record<string, FreeTransformMode | null> = {};
  // Subselection: o que está mostrado, o aperto em andamento e a pilha de Desfazer (só dela, como o roteiro).
  let sub: Subselection | null = null;
  let subGesture: { base: Shape; start: Point; press: SubPress; before: Subselection | null; moved: boolean } | null = null;
  // Convert Anchor Point: o aperto em andamento (`anchor` null = o soltar é só um clique) e o que estava mostrado antes dele.
  let convert: { base: Shape; start: Point; anchor: Point | null; before: Subselection | null; moved: boolean } | null = null;
  // Pen: o caminho em construção, o botão apertado e o traço (cores da barra do roteiro).
  let pen: PenPath | null = null;
  let penIds = 0;
  let penButton = false;
  /** Quanto o Snap to Objects levou o aperto da Pen: o arraste de alças e o soltar andam o mesmo, para um clique sem mover não virar arraste. */
  let penShift: Point = [0, 0];
  /** O último aperto da Pen juntou o caminho à ponta de outro: o 2º aperto de um duplo clique logo depois não faz nada. */
  let penJustJoined = false;
  // Object Drawing (tecla J, desligado no começo): os segmentos da Pen entram num Drawing Object (penSegmentPlace) em vez do desenho solto.
  let objectDrawing = false;
  let elements: FrameElement[] = [];
  /** O Drawing Object do caminho da Pen em andamento (o id é o do caminho): o segmento seguinte entra nele. */
  let penObject: { path: number; index: number } | null = null;
  const drawStroke = (): { color: string; thickness: number } | null => (opts.drawStroke === null ? null : penStroke);
  const penStroke = { color: s.toolbar?.stroke ?? '#000000', thickness: s.toolbar?.thickness ?? 1 };
  /** Os alvos do desenho de agora; com `withSelection` a parte solta da seleção entra onde está (o ponto de transformação grudou na própria forma). */
  const targetsNow = (withSelection: boolean): SnapTargets =>
    snapTargets([{ shape: withSelection && sel ? { edges: [...sel.rest.edges, ...floatingAtOffset(sel).edges] } : shape, elements: [] }]);
  const drawSnap = (): DrawSnap | null => (snapNow() ? { targets: targetsNow(false), distances: snapNow()!, pixel } : null);
  type UndoState = { shape: Shape; sel: LiftedSelection | null; sub: Subselection | null; pen: PenPath | null; elements: FrameElement[] };
  let undoStack: History<UndoState> = emptyHistory();

  const commit = () => {
    if (sel) shape = commitSelection(sel);
    sel = null;
  };

  if (opts.setupUndoable === true && s.steps.length) undoStack = record(undoStack, { shape, sel, sub, pen, elements });

  for (const step of s.steps) {
    if (opts.setupUndoable === 'each') undoStack = record(undoStack, { shape, sel, sub, pen, elements });
    if (step[0] === 'rect' || step[0] === 'oval') {
      const [left, top, right, bottom] = step[1];
      shape = mergeShapes(shape, stepShape([step[0], { left, top, right, bottom }, step[2], step[3]]));
    } else if (step[0] === 'line') {
      const stroke = step[4] === undefined ? step[3] : { color: step[3], thickness: step[4], cap: 'round' as const, join: 'round' as const, miter: 3 };
      shape = mergeShapes(shape, stepShape(['line', step[1], null, stroke]));
    } else if (step[0] === 'selectall') sel = selectAll(shape);
    else if (step[0] === 'click') {
      // Clique da Selection na montagem: levanta o que estiver sob o ponto.
      commit();
      const parts = partsAt(shape, step[1], tolerance, false);
      if (parts) sel = lift(shape, parts);
    } else if (step[0] === 'restroke') {
      // O original (setCustomStroke) repinta a seleção, se houver uma; sem seleção, todos os traços.
      const base = sel ? sel.original : shape;
      const only = sel?.parts.strokes;
      shape = {
        edges: base.edges.map((e, i) => (e.stroke && (!only || only.has(i)) ? { ...e, stroke: { ...e.stroke, color: step[1], thickness: step[2] } } : e)),
      };
      sel = null;
    } else if (step[0] === 'deselect') {
      commit();
    } else if (step[0] === 'delete') {
      if (sel) [shape, sel] = [deleteSelection(sel), null];
    }
  }

  const moveTo = (from: LiftedSelection, p0: Point, p1: Point): LiftedSelection => {
    const [dx, dy] = quantize([from.dx + p1[0] - p0[0], from.dy + p1[1] - p0[1]]);
    return { ...from, dx, dy };
  };

  /** A Selection (e a Free Transform fora das zonas): mover o que está sob o ponto, selecionar, retângulo. */
  const selectionDrag = (p0: Point, p1: Point, shift: boolean) => {
    if (sel && !shift && hitsFloating(sel, p0, tolerance)) {
      sel = moveTo(sel, p0, p1);
      return;
    }
    if (sel && shift && !selectionChanged(sel)) {
      const parts = partsAt(sel.original, p0, tolerance, false);
      if (parts) {
        sel = lift(sel.original, toggleParts(sel.parts, parts));
        return;
      }
    }
    commit();
    const parts = partsAt(shape, p0, tolerance, false);
    if (parts) {
      // Como no original, clicar e arrastar um preenchimento não selecionado já o move.
      sel = moveTo(lift(shape, parts), p0, p1);
      return;
    }
    if (Math.abs(p1[0] - p0[0]) < pixel && Math.abs(p1[1] - p0[1]) < pixel) return;
    const lifted = marqueeSelect(shape, { left: p0[0], top: p0[1], right: p1[0], bottom: p1[1] });
    if (lifted.floating.edges.length) sel = lifted;
  };

  /** Fecha o laço: com Shift e uma seleção parada soma a ela; senão solta a seleção e o laço novo a substitui. */
  const closeLasso = (points: readonly Point[], shift: boolean) => {
    if (sel && shift && !selectionChanged(sel)) {
      sel = lassoSelect(sel.original, points, pixel, sel);
      return;
    }
    commit();
    sel = lassoSelect(shape, points, pixel);
  };
  const lassoEvent = (input: LassoInput, shift: boolean) => {
    if (!lasso) return;
    const step: LassoStep = lassoInput(lasso, input);
    if ('gesture' in step) lasso = step.gesture;
    else {
      lasso = null;
      closeLasso(step.closed, shift);
    }
  };
  const lassoPress = (p: Point, shift: boolean) => {
    mouse = p;
    if (lasso) lassoEvent({ kind: 'down', p }, shift);
    else if (sel && !shift && hitsFloating(sel, p, tolerance)) lassoMove = { start: sel, from: p, started: false, dx: 0, dy: 0 };
    else lasso = startLasso(p, lassoPolygon);
  };
  const lassoMoveTo = (p: Point, shift: boolean) => {
    mouse = p;
    if (lassoMove) {
      lassoMove.started ||= exceedsDragThreshold(lassoMove.from, p, pixel);
      if (lassoMove.started) [lassoMove.dx, lassoMove.dy] = quantize([p[0] - lassoMove.from[0], p[1] - lassoMove.from[1]]);
    } else lassoEvent({ kind: 'move', p, alt: altHeld }, shift);
  };
  const lassoRelease = (p: Point, shift: boolean) => {
    mouse = p;
    if (lassoMove) {
      const m = lassoMove;
      lassoMove = null;
      const end = endLassoMove(m.start, m.dx, m.dy, m.started);
      if (end.kind === 'moved') sel = end.selection;
      else [shape, sel] = [end.shape, null];
    } else lassoEvent({ kind: 'up', p, alt: altHeld }, shift);
  };

  const press = (p0: Point, p1: Point, mods: TransformModifiers & { ctrl?: boolean }, route: readonly Point[] = [p0, p1]) => {
    if (tool === 'freeTransform' && sel) {
      // Os modificadores de keyDown valem também (Ctrl e Ctrl+Shift do modo livre fazem o Distort).
      const held: TransformModifiers = { shift: mods.shift || shiftHeld, alt: mods.alt || altHeld, ctrl: !!mods.ctrl || ctrlHeld };
      let g = beginGesture(sel, p0, pixel, mode, held);
      if (g) {
        if (p1[0] !== p0[0] || p1[1] !== p0[1]) {
          // O Distort depende do caminho: cada ponto do mouse passa pelo gesto (o movimento que dobra a forma é ignorado).
          if (g.zone.kind === 'distort') for (const q of route) g = stepGesture(g, q, held);
          // O ponto de transformação gruda nos alvos, no centro e nos meios dos lados da caixa e nos eixos de onde saiu (snapPivot).
          const view = transformView(sel);
          const to = g.zone.kind === 'pivot' && snapNow() ? snapPivot(targetsNow(true), view.box, view.pivot, p1, snapNow()!.objects * pixel).point : p1;
          sel = gestureAt(g, to, held, snapNow()?.rotation ?? 0);
        }
        return;
      }
      commit();
    }
    selectionDrag(p0, p1, mods.shift);
  };

  const doubleClick = (p: Point) => {
    if (tool === 'freeTransform' && sel && zoneAt(transformView(sel), p, pixel, mode)?.kind === 'pivot') {
      sel = resetPivot(sel);
      return;
    }
    commit();
    const parts = partsAt(shape, p, tolerance, true);
    if (parts) sel = lift(shape, parts);
  };

  /** Uma passada (ou clique do Faucet) da Eraser sobre o desenho e a seleção de agora. */
  const erase = (points: Point[], shift: boolean) => {
    const target = { shape, selection: sel };
    const r = eraser.faucet && points.length === 1 ? faucetClick(target, points[0]!, faucetTolerance(pixel, clickPx())) : eraserPass(target, shift ? lockToAxis(points, pixel) : points, eraser, pixel);
    if (r) [shape, sel] = [r.shape, r.selection];
  };

  /** Passo de Desfazer: o estado de antes (a Subselection e o caminho da Pen podem ser os de antes do aperto). */
  const checkpoint = (before: Subselection | null = sub, penBefore: PenPath | null = pen) => {
    undoStack = record(undoStack, { shape, sel, sub: before, pen: penBefore, elements });
  };
  /** Ctrl+Z e Ctrl+Y: troca o estado pelo do histórico; o caminho da Pen só volta se ainda for o mesmo aberto. */
  const stepHistory = (direction: 'undo' | 'redo') => {
    mode = nextFreeTransformMode(mode, { kind: 'history' });
    const back = (direction === 'undo' ? undo : redo)(undoStack, { shape, sel, sub, pen, elements });
    if (!back) return;
    [undoStack, shape, sel, sub, elements] = [back.history, back.present.shape, back.present.sel, back.present.sub, back.present.elements];
    pen = penAfterHistory(pen, back.present.pen);
  };

  // Pen: as entradas do ponteiro como o StageArea as manda; cada segmento pronto entra no desenho no soltar,
  // num passo de Desfazer gravado com o caminho de antes do aperto.
  const penEvent = (input: PenInput) => {
    const step = penInput(pen, input, { pixel, newId: penIds + 1 });
    if (step.path && step.path.id === penIds + 1) penIds++;
    if (step.commit) penJustJoined = !!step.commit.joined;
    if (step.commit) {
      checkpoint(sub, step.commit.before);
      const drawn = penSegmentShape(step.commit.segment, penStroke, step.commit.free);
      if (drawn) {
        const { before } = step.commit;
        const place = penSegmentPlace(penObject?.path === before.id ? penObject.index : undefined, objectDrawing);
        if (place.kind === 'object' && elements[place.index]) elements = [...drawIntoObject({ shape, elements }, place.index, drawn).elements];
        else if (place.kind === 'newObject') {
          const added = addDrawingObject({ shape, elements }, drawn);
          if (added) {
            elements = [...added.content.elements];
            penObject = { path: before.id, index: elements.length - 1 };
          }
        } else if (place.kind === 'loose') shape = mergeShapes(shape, drawn);
      }
    }
    const edit = step.edit;
    if (edit?.kind === 'erase') {
      // O clique de novo no ponto atual apaga o segmento que chega nele e encerra; sem o que apagar nada muda e a continuação segue.
      const erased = penEraseSegment(shape, subBase(), edit.to);
      if (!erased) {
        pen = edit.before;
        return;
      }
      checkpoint(sub, edit.before);
      subEdited();
      shape = erased.shape;
      sub = isEmptySubselection(erased.sub) ? null : erased.sub;
    } else if (edit?.kind === 'arrival') {
      // Soltar o arraste na ponta: o segmento que chega é refeito com a alça de chegada nova, num passo de Desfazer próprio.
      const next = setEndArrival(shape, edit.end, edit.arrival);
      if (next) {
        checkpoint(sub, edit.before);
        subEdited();
        shape = next;
      }
    }
    pen = step.path;
  };
  const penDown = (p: Point, shift: boolean, alt: boolean, ctrl: boolean, double = false) => {
    mouse = p;
    penShift = [0, 0];
    const justJoined = penJustJoined;
    penJustJoined = false;
    if (penSecondPressIgnored(pen, double, justJoined)) {
      penButton = false;
      return;
    }
    // Sem caminho da Pen em andamento (nenhum, ou fechado) e sem Alt nem Ctrl, o aperto sobre a forma age sobre o caminho dela.
    if ((!pen || pen.closed) && !alt && !ctrl) {
      const target = penTarget(shape, subBase(), p, pixel);
      if (target.kind === 'end') {
        // A ponta de um caminho aberto, mostrado ou não: o clique mostra o caminho e a Pen o continua por ela.
        sub = showPath(shape, subBase(), target.point);
        penEvent({ kind: 'down', p, shift, alt, ctrl, origin: penOrigin(shape, target.point) ?? undefined });
        penButton = true;
        return;
      }
      if (target.kind !== 'empty') {
        if (pen) pen = null;
        const edit = penShapeClick(shape, subBase(), target, p, pixel);
        if (edit.edited) {
          checkpoint();
          subEdited();
          shape = edit.shape;
        }
        sub = isEmptySubselection(edit.sub) ? null : edit.sub;
        penButton = false;
        return;
      }
    }
    // O clique que começa ou acrescenta um ponto gruda (o que fecha o caminho no primeiro ponto não: o ponto é o do próprio caminho).
    const join = penJoinTarget(shape, pen, p, pixel);
    const snapped = join ?? (pen && penClosesAt(pen, p, pixel) ? p : snapDrawStart(drawSnap(), p).point);
    penShift = [snapped[0] - p[0], snapped[1] - p[1]];
    penEvent({ kind: 'down', p: snapped, shift, alt, ctrl, ...(double ? { double } : {}), ...(join ? { join } : {}) });
    penButton = true;
  };
  const penMove = (p: Point, shift: boolean, alt: boolean) => {
    mouse = p;
    if (penButton) penEvent({ kind: 'move', p: [p[0] + penShift[0], p[1] + penShift[1]], shift, alt });
  };
  const penUp = (p: Point, shift: boolean, alt: boolean) => {
    mouse = p;
    if (penButton) penEvent({ kind: 'up', p: [p[0] + penShift[0], p[1] + penShift[1]], shift, alt });
    penButton = false;
    penShift = [0, 0];
  };
  /** A primeira edição da Subselection descarta a seleção guardada da Selection (senão a forma original voltaria por cima). */
  const subEdited = () => {
    sel = null;
  };
  const subBase = (): Subselection => sub ?? EMPTY_SUBSELECTION;
  const subDown = (p: Point, shift: boolean) => {
    const press = pressSubselection(shape, subBase(), p, pixel, shift, altHeld, clickPx());
    subGesture = { base: shape, start: p, press, before: sub, moved: false };
    sub = isEmptySubselection(press.sub) ? null : press.sub;
  };
  const subMove = (p: Point, alt: boolean) => {
    const g = subGesture;
    const drag = g?.press.drag;
    if (!g || !drag || drag.kind === 'marquee') return;
    if (!g.moved && !exceedsDragThreshold(g.start, p, pixel)) return;
    if (!g.moved) {
      g.moved = true;
      checkpoint(g.before);
      subEdited();
    }
    const edit = subselectionDragAt(g.base, g.press.sub, drag, p, alt);
    [shape, sub] = [edit.shape, edit.sub];
  };
  const subUp = (p: Point, shift: boolean) => {
    const g = subGesture;
    subGesture = null;
    if (!g || g.press.drag?.kind !== 'marquee') return;
    const next = marqueeSubselection(shape, subBase(), { left: g.start[0], top: g.start[1], right: p[0], bottom: p[1] }, shift);
    sub = isEmptySubselection(next) ? null : next;
  };
  const subKey = (edit: { shape: Shape; sub: Subselection } | null) => {
    if (!edit || !sub) return;
    checkpoint();
    subEdited();
    [shape, sub] = [edit.shape, edit.sub];
  };

  // Add, Delete e Convert Anchor Point: o clique age no aperto (Add e Delete) ou ao soltar (Convert, que também arrasta).
  // Cada ação que muda o desenho é um passo de Desfazer gravado antes, com os caminhos mostrados de antes; mostrar não é passo.
  const anchorClick = (id: AnchorToolId, p: Point) => {
    mouse = p;
    const edit = anchorToolClick(id, shape, subBase(), p, pixel);
    if (!edit) return;
    if (edit.edited) {
      checkpoint();
      subEdited();
      shape = edit.shape;
    }
    sub = isEmptySubselection(edit.sub) ? null : edit.sub;
  };
  const convertDown = (p: Point) => {
    mouse = p;
    convert = { base: shape, start: p, anchor: convertDragStart(shape, p, pixel), before: sub, moved: false };
  };
  const convertMove = (p: Point) => {
    mouse = p;
    const g = convert;
    if (!g?.anchor) return;
    if (!g.moved && !exceedsDragThreshold(g.start, p, pixel)) return;
    if (!g.moved) {
      g.moved = true;
      checkpoint(g.before);
      subEdited();
    }
    const edit = convertDragAt(g.base, g.before ?? EMPTY_SUBSELECTION, g.anchor, p);
    [shape, sub] = [edit.shape, edit.sub];
  };
  const convertUp = (p: Point) => {
    const g = convert;
    convert = null;
    mouse = p;
    if (g && !g.moved) anchorClick('convertAnchor', g.start);
  };

  /** Troca de ferramenta (teclas): entre as que mostram caminhos eles ficam; para fora delas somem e não voltam. */
  const switchTool = (next: ToolId) => {
    if (next !== tool) {
      objectSelected = false;
      mode = nextFreeTransformMode(mode, { kind: 'toolChange' });
      [lasso, lassoMove] = [null, null];
      if (tool === 'pen') [pen, penButton] = [null, false];
      [subGesture, convert] = [null, null];
      if (SHOWS_PATHS_TOOLS.has(tool) && !SHOWS_PATHS_TOOLS.has(next)) sub = null;
      // Entrar na Subselection com a seleção movida ou transformada a funde; parada, fica guardada sem aparecer.
      if (HIDES_SELECTION_TOOLS.has(next) && sel && selectionChanged(sel)) commit();
      if (!keepsSelectionOnSwitch(tool, next)) commit();
    }
    tool = next;
  };

  /** O Gap Size cujo item do menu está em `at` (pixels da janela), se algum. */
  const gapItemAt = (at: number[]): GapSize | undefined =>
    (Object.entries(opts.gapItems ?? {}) as [GapSize, Point][]).find(([, p]) => p[0] === at[0] && p[1] === at[1])?.[0];

  /** Paint Bucket: pinta com a cor de preenchimento da barra a região do clique, fechando as passagens do Gap Size; um passo de Desfazer. */
  const bucket = (p: Point) => {
    commit();
    const fill = s.toolbar?.fill;
    if (!fill) return;
    const painted = paintBucket(shape, p, { color: fill }, { gap, pixel });
    if (!painted || painted === shape) return;
    checkpoint();
    shape = painted;
  };

  /** Um clique na janela do original no botão Pencil Mode, num item dele ou no número do Smoothing. true = o clique foi desses controles. */
  const pencilWindowClick = (at: Point, layout: PencilUiLayout): boolean => {
    const same = (q: Point) => q[0] === at[0] && q[1] === at[1];
    if (pencilMenu) {
      // Com o menu aberto o clique escolhe o item; fora dos itens só fecha.
      pencilMenu = false;
      const item = (Object.entries(layout.modeItems) as [PencilMode, Point][]).find(([, q]) => same(q));
      if (item) pencilOptions = { ...pencilOptions, mode: item[0] };
      return true;
    }
    if (same(layout.modeButton)) {
      pencilMenu = true;
      return true;
    }
    if (same(layout.smoothing)) {
      // O número só fica habilitado no Smooth: nos outros modos o clique não abre campo nenhum.
      if (pencilSmoothingEnabled(pencilOptions.mode)) smoothingText = '';
      return true;
    }
    return false;
  };

  /** Clique no Rectangle Options: só com a Rectangle e sem Drawing Object selecionado; campo cinza não abre. */
  const rectangleWindowClick = (at: Point, layout: RectangleFieldsLayout): boolean => {
    const same = (q: Point) => q[0] === at[0] && q[1] === at[1];
    const corner = RECTANGLE_CORNERS.find((c) => same(layout.fields[c]));
    if (!corner && !same(layout.lock) && !same(layout.reset)) return false;
    if (tool !== 'rectangle' || objectSelected) return true;
    if (corner) rectField = cornerFieldEnabled(rectOptions, corner) ? { corner, text: '' } : null;
    else if (same(layout.lock)) rectOptions = toggleCornerLock(rectOptions);
    else rectOptions = resetRectangleOptions();
    return true;
  };

  /** Clique no Oval Options: só com a Oval e sem Drawing Object selecionado. */
  const ovalWindowClick = (at: Point, layout: OvalFieldsLayout): boolean => {
    const same = (q: Point) => q[0] === at[0] && q[1] === at[1];
    const field = (Object.keys(layout.fields) as OvalField[]).find((f) => same(layout.fields[f]));
    if (!field && !same(layout.closePath) && !same(layout.reset)) return false;
    if (tool !== 'oval' || objectSelected) return true;
    if (field) ovalField = { field, text: '' };
    else if (same(layout.closePath)) ovalOptions = setOvalClosePath(ovalOptions, !ovalOptions.closePath);
    else ovalOptions = resetOvalOptions();
    return true;
  };

  const probes: UiReplay['probes'] = {};
  const selectionAt: UiReplay['selectionAt'] = {};
  const subProbes: UiReplay['subProbes'] = {};
  const penProbes: UiReplay['penProbes'] = {};
  const shapeProbes: UiReplay['shapeProbes'] = {};
  const lastHover = s.actions.map((a) => 'hoverWindow' in a).lastIndexOf(true);
  /** Um botão de modo da Free Transform (clickWindow): só com a ferramenta ativa e uma seleção (os botões ficam desabilitados sem ela). */
  const modeButtonAt = (at: number[]): ActiveTransformMode | undefined =>
    (Object.entries(opts.modeButtons ?? {}) as [ActiveTransformMode, Point][]).find(([, p]) => p[0] === at[0] && p[1] === at[1])?.[0];
  const runAction = (a: Record<string, unknown>, index: number) => {
    const mods: TransformModifiers & { ctrl?: boolean } = { shift: !!a.shift, alt: !!a.alt, ctrl: !!a.ctrl };
    // As teclas de um campo do Rectangle Options aberto (Enter aplica, Esc descarta); o sinal de menos é a tecla 189.
    if (rectField && (typeof a.key === 'string' || typeof a.vk === 'number')) {
      if (a.key === '\r') {
        rectOptions = setCornerRadius(rectOptions, rectField.corner, parseCornerRadiusField(rectField.text));
        rectField = null;
      } else if (a.key === '\u001b') rectField = null;
      else if (typeof a.key === 'string' && /^[0-9.]$/.test(a.key)) rectField.text += a.key;
      else if (a.vk === 189) rectField.text += '-';
      return;
    }
    // As teclas de um campo do Oval Options aberto: Enter aplica, Esc descarta; Home e Shift+End só selecionam (o texto já começa vazio).
    if (ovalField && (typeof a.key === 'string' || typeof a.vk === 'number')) {
      if (a.key === '\r') {
        ovalOptions = setOvalField(ovalOptions, ovalField.field, parseOvalField(ovalField.field, ovalField.text));
        ovalField = null;
      } else if (a.key === '\u001b') ovalField = null;
      else if (typeof a.key === 'string' && a.key.length === 1) ovalField.text += a.key;
      else if (a.vk === 189) ovalField.text += '-';
      else if (a.vk === 190) ovalField.text += '.';
      return;
    }
    // Um clique na janela com o campo do Oval Options aberto o confirma como o Enter (sair do campo); depois o clique segue seu caminho.
    if (ovalField && Array.isArray(a.clickWindow)) {
      ovalOptions = setOvalField(ovalOptions, ovalField.field, parseOvalField(ovalField.field, ovalField.text));
      ovalField = null;
    }
    // As teclas do campo Smoothing aberto no Properties do Pencil vão para ele (Enter aplica, Esc cancela) e não chegam ao resto.
    if (smoothingText !== null && typeof a.key === 'string') {
      if (a.key === '\r') {
        const value = parseSmoothing(smoothingText);
        smoothingText = null;
        if (value !== null) pencilOptions = { ...pencilOptions, smoothing: value };
      } else if (a.key === '\u001b') smoothingText = null;
      else if (/^[0-9.]$/.test(a.key)) smoothingText += a.key;
      return;
    }
    // A página Drawing das Preferences: cada lista muda o rascunho; OK aplica, Cancel descarta. Os outros `dialog*` não fazem nada.
    if (lists && draft && (Array.isArray(a.dialogSelect) || typeof a.dialogButton === 'number')) {
      if (Array.isArray(a.dialogSelect)) {
        const [id, k] = a.dialogSelect as [number, number];
        const list = DRAWING_DIALOG_LISTS[id];
        const value = list?.values[k];
        if (list && value) draft = { ...draft, [list.field]: value };
      } else if (a.dialogButton === 1) {
        lists = draft;
        tolerance = clickPx() * pixel;
      } else if (a.dialogButton === 2) draft = lists;
      return;
    }
    if (typeof a.key === 'string') {
      const key = a.key;
      if (key === '\u001b') {
        // Esc: a Pen termina o caminho; todas as ferramentas que mostram caminhos os escondem (e descartam o aperto da Convert).
        if (tool === 'pen') [pen, penButton, sub] = [null, false, null];
        else if (tool === 'subselection') sub = null;
        else if (tool === 'addAnchor' || tool === 'deleteAnchor' || tool === 'convertAnchor') [sub, convert] = [null, null];
        else if (!holding && !lasso && !lassoMove) commit();
      } else if (key === 'J' && !a.ctrl) {
        // J liga e desliga o Object Drawing em qualquer ferramenta; no meio de um caminho da Pen o termina como o Esc, sem esconder o que está mostrado.
        objectDrawing = !objectDrawing;
        if (tool === 'pen') [pen, penButton] = [null, false];
      } else if (a.ctrl && !a.shift && key === 'B') {
        // Break Apart do Drawing Object recém-desenhado: vira forma solta e se funde ao desenho.
        if (pendingObject) shape = mergeShapes(shape, pendingObject);
        [pendingObject, objectSelected] = [null, false];
      } else if (a.ctrl && !a.shift && (key === 'Z' || key === 'Y')) {
        stepHistory(key === 'Z' ? 'undo' : 'redo');
      } else if (a.ctrl && !a.shift && key === 'A') {
        // Select All: pega todo o desenho da camada; a ferramenta não muda.
        commit();
        sel = selectAll(shape);
      } else if (a.ctrl && a.shift && key === 'A') {
        commit();
        objectSelected = false;
      } else if (a.ctrl && a.shift && (key === '9' || key === '7')) {
        if (sel) sel = applyTransformCommand(sel, key === '9' ? 'Rotate 90° CW' : 'Rotate 90° CCW');
      } else if (KEY_TOOLS[key]) {
        switchTool(KEY_TOOLS[key]!);
      }
    } else if (typeof a.vk === 'number' && VK_TOOLS[a.vk]) {
      switchTool(VK_TOOLS[a.vk]!);
    } else if (typeof a.vk === 'number' && tool === 'subselection') {
      // Setas e Delete da Subselection: um passo de Desfazer cada; sem ponto selecionado não fazem nada.
      const arrow = ARROWS[a.vk];
      const current = subBase();
      if (a.vk === 46) subKey(deleteAnchors(shape, current));
      else if (arrow) subKey(nudgeAnchors(shape, current, arrow[0] * (mods.shift ? 10 : 1), arrow[1] * (mods.shift ? 10 : 1)));
    } else if (typeof a.vk === 'number' && a.vk === 46) {
      if (sel) [shape, sel] = [deleteSelection(sel), null];
      // Select All e Delete levam também o Drawing Object recém-desenhado.
      [pendingObject, objectSelected] = [null, false];
    } else if (typeof a.vk === 'number') {
      const arrow = ARROWS[a.vk];
      if (sel && arrow) sel = moveSelection(sel, arrow[0] * (mods.shift ? 10 : 1), arrow[1] * (mods.shift ? 10 : 1));
    } else if ((tool === 'addAnchor' || tool === 'deleteAnchor') && (Array.isArray(a.path) || Array.isArray(a.click) || Array.isArray(a.move) || typeof a.mouse === 'string')) {
      // Mouse da Add e da Delete: agem no aperto; mover só anda o mouse e soltar não faz nada.
      if (Array.isArray(a.path)) {
        const points = a.path as Point[];
        anchorClick(tool, points[0]!);
        mouse = points.at(-1)!;
      } else if (Array.isArray(a.click)) anchorClick(tool, a.click as unknown as Point);
      else if (Array.isArray(a.move)) mouse = (a.move as Point[]).at(-1)!;
      else if (a.mouse === 'down') anchorClick(tool, mouse);
    } else if (tool === 'convertAnchor' && (Array.isArray(a.path) || Array.isArray(a.click) || Array.isArray(a.move) || typeof a.mouse === 'string')) {
      // Mouse da Convert: aperta, move e solta como o roteiro mandou; o clique decide ao soltar, o arraste no primeiro movimento.
      if (Array.isArray(a.path)) {
        const points = a.path as Point[];
        convertDown(points[0]!);
        for (const p of points.slice(1)) convertMove(p);
        convertUp(points.at(-1)!);
      } else if (Array.isArray(a.click)) {
        const p = a.click as unknown as Point;
        convertDown(p);
        convertUp(p);
      } else if (Array.isArray(a.move)) {
        for (const p of a.move as Point[]) convertMove(p);
      } else if (a.mouse === 'down') convertDown(mouse);
      else if (a.mouse === 'up') convertUp(mouse);
    } else if (tool === 'subselection' && (Array.isArray(a.path) || Array.isArray(a.click) || Array.isArray(a.move) || typeof a.mouse === 'string')) {
      // Mouse da Subselection: aperta, move e solta como o roteiro mandou (Shift de keyDown ou do próprio passo).
      const shift = shiftHeld || !!a.shift;
      if (Array.isArray(a.path)) {
        const points = a.path as Point[];
        subDown(points[0]!, shift);
        // O `alt` do próprio passo é o Alt apertado depois do botão.
        subMove(points.at(-1)!, altHeld || !!a.alt);
        subUp(points.at(-1)!, shift);
        mouse = points.at(-1)!;
      } else if (Array.isArray(a.click)) {
        const p = a.click as unknown as Point;
        subDown(p, shift);
        subUp(p, shift);
        mouse = p;
      } else if (Array.isArray(a.move)) {
        mouse = (a.move as Point[]).at(-1)!;
      } else if (a.mouse === 'down') subDown(mouse, shift);
      else if (a.mouse === 'up') subUp(mouse, shift);
    } else if (tool === 'lasso' && (Array.isArray(a.path) || Array.isArray(a.move) || Array.isArray(a.click) || a.up || typeof a.mouse === 'string')) {
      // Mouse do Lasso: aperta, move e solta como o roteiro mandou (sem `direct`, um ponto a cada ~2 px).
      const shift = shiftHeld || !!a.shift;
      const route = (points: Point[]) => (a.direct ? points : mousePath(points, 2 * pixel));
      if (Array.isArray(a.path)) {
        const points = route(a.path as Point[]);
        lassoPress(points[0]!, shift);
        for (const p of points.slice(1)) lassoMoveTo(p, shift);
        if (!a.hold) lassoRelease(points.at(-1)!, shift);
      } else if (Array.isArray(a.move)) {
        for (const p of route(a.move as Point[])) lassoMoveTo(p, shift);
      } else if (a.mouse === 'down') lassoPress(mouse, shift);
      else if (a.mouse === 'up' || a.up) lassoRelease(mouse, shift);
      else if (Array.isArray(a.click)) {
        const p = a.click as unknown as Point;
        lassoMoveTo(p, shift);
        lassoPress(p, shift);
        lassoRelease(p, shift);
        if (a.double) {
          lassoPress(p, shift);
          lassoRelease(p, shift);
          lassoEvent({ kind: 'double', p }, shift);
        }
      }
      if (a.up) holding = false;
    } else if (tool === 'pen' && (Array.isArray(a.path) || Array.isArray(a.move) || Array.isArray(a.click) || a.up || typeof a.mouse === 'string')) {
      // Mouse da Pen: aperta, move e solta como o roteiro mandou (Shift, Alt e Ctrl de keyDown ou do próprio passo).
      const shift = shiftHeld || !!a.shift;
      const ctrl = ctrlHeld || !!a.ctrl;
      if (Array.isArray(a.path)) {
        // O `alt` do próprio passo vale a partir do ponto `altFrom` (o Alt apertado depois do botão); sem `altFrom`, desde o aperto.
        const points = a.path as Point[];
        const altAt = (i: number) => altHeld || (!!a.alt && i >= (typeof a.altFrom === 'number' ? a.altFrom : 0));
        penDown(points[0]!, shift, altAt(0), ctrl);
        points.slice(1).forEach((p, i) => penMove(p, shift, altAt(i + 1)));
        if (!a.hold) penUp(points.at(-1)!, shift, altAt(points.length - 1));
      } else if (Array.isArray(a.move)) {
        for (const p of a.move as Point[]) penMove(p, shift, altHeld || !!a.alt);
      } else if (a.mouse === 'down') penDown(mouse, shift, altHeld || !!a.alt, ctrl);
      else if (a.mouse === 'up' || a.up) penUp(mouse, shift, altHeld || !!a.alt);
      else if (Array.isArray(a.click)) {
        const p = a.click as unknown as Point;
        const alt = altHeld || !!a.alt;
        penMove(p, shift, alt);
        penDown(p, shift, alt, ctrl);
        penUp(p, shift, alt);
        if (a.double) {
          penDown(p, shift, alt, ctrl, true);
          penUp(p, shift, alt);
          penEvent({ kind: 'double' });
        }
      }
    } else if (typeof a.keyDown === 'string' || typeof a.keyUp === 'string') {
      const down = typeof a.keyDown === 'string';
      const name = (down ? a.keyDown : a.keyUp) as string;
      if (name === 'shift') shiftHeld = down;
      if (name === 'alt') altHeld = down;
      if (name === 'ctrl') ctrlHeld = down;
      if (name === 'alt' && !down && tool === 'lasso') lassoEvent({ kind: 'altUp' }, shiftHeld);
    } else if (Array.isArray(a.clickWindow) && modeButtonAt(a.clickWindow as number[])) {
      // Rotate and Skew, Scale ou Distort: liga, troca ou solta o modo; sem Free Transform ou sem seleção o botão não existe ou está desabilitado.
      const id = modeButtonAt(a.clickWindow as number[])!;
      if (tool === 'freeTransform' && sel && (id !== 'distort' || sel.floating.edges.length > 0)) mode = nextFreeTransformMode(mode, { kind: 'button', mode: id });
    } else if (typeof a.jsfl === 'string' && typeof a.name === 'string') {
      // O original dos cenários ro-*: `tool@tool~rect` escolhe a ferramenta; `…@odm~true|false` liga ou desliga o Object Drawing.
      const [, kind, value] = /@(\w+)~(\w+)$/.exec(a.name) ?? [];
      const [, ink] = /@ink~fill~(.+)$/.exec(a.name) ?? [];
      if (kind === 'tool' && (value === 'rect' || value === 'oval')) {
        switchTool(value === 'rect' ? 'rectangle' : 'oval');
        objectSelected = false;
      } else if (kind === 'odm') objectDrawing = value === 'true';
      else if (ink) barFill = ink === 'none' ? null : ink;
    } else if (opts.ovalFields && Array.isArray(a.clickWindow) && ovalWindowClick(a.clickWindow as unknown as Point, opts.ovalFields)) {
      // Campo, Close path ou Reset: tratado em ovalWindowClick.
    } else if (opts.rectangleFields && Array.isArray(a.clickWindow) && rectangleWindowClick(a.clickWindow as unknown as Point, opts.rectangleFields)) {
      // Campo, cadeado ou Reset: tratado em rectangleWindowClick.
    } else if (typeof a.clip === 'string') {
      probes[a.clip] = sel;
    } else if (opts.pencil && Array.isArray(a.clickWindow) && pencilWindowClick(a.clickWindow as unknown as Point, opts.pencil)) {
      // Botão Pencil Mode, item do menu ou número do Smoothing: tratado em pencilWindowClick.
    } else if (Array.isArray(a.clickWindow) && gapItemAt(a.clickWindow as number[])) {
      gap = gapItemAt(a.clickWindow as number[])!;
    } else if (tool === 'lasso' && Array.isArray(a.clickWindow) && opts.polygonButton && a.clickWindow[0] === opts.polygonButton[0] && a.clickWindow[1] === opts.polygonButton[1]) {
      lassoPolygon = !lassoPolygon;
    } else if (tool === 'line' && Array.isArray(a.path)) {
      // Line: o arraste do mouse vira uma reta no traço da barra, fundida ao desenho.
      const points = a.path as Point[];
      commit();
      // Com o ímã o começo e o fim grudam nos alvos e o fim também na horizontal ou vertical do começo (snapDrawStart e snapDrawEnd).
      const ds = drawSnap();
      const start = snapDrawStart(ds, points[0]!).point;
      const end = snapDrawEnd(ds, 'line', start, points.at(-1)!, mods.shift).point;
      const drawn = shapeFromDrag('line', start, end, mods.shift, { fill: null, stroke: penStroke });
      if (drawn) shape = mergeShapes(shape, drawn);
    } else if ((tool === 'rectangle' || tool === 'oval') && Array.isArray(a.path)) {
      // Rectangle e Oval (só com o ímã): os dois cantos do arraste, com o preenchimento e o traço da barra, fundidos ao desenho.
      const points = a.path as Point[];
      commit();
      const ds = drawSnap();
      const start = snapDrawStart(ds, points[0]!).point;
      const end = snapDrawEnd(ds, tool, start, points.at(-1)!, mods.shift).point;
      const drawn = shapeFromDrag(tool, start, end, mods.shift, { fill: barFill ? { color: barFill } : null, stroke: drawStroke() }, { radii: rectOptions.radii, oval: ovalOptions, alt: mods.alt, mouse: true });
      // Com o Object Drawing ligado o retângulo e a oval são um objeto à parte (o original o lista sem arestas): não se fundem ao desenho solto
      // até o Break Apart (Ctrl+B).
      if (drawn && objectDrawing) [pendingObject, objectSelected] = [drawn, true];
      else if (drawn) shape = mergeShapes(shape, drawn);
    } else if (tool === 'pencil' && Array.isArray(a.path)) {
      // Pencil: o caminho do mouse vira traço preto de espessura 1 e se funde ao desenho. Com `opts.pencil` os pontos são os que o driver do
      // O original manda (pixels inteiros de tela, de 4 em 4: `driverPath`); sem ele, um ponto a cada 2 px.
      commit();
      const raw = a.path as Point[];
      const zoom = s.zoom ?? 1;
      const points = opts.pencil ? driverPath(raw.map((p): Point => [p[0] * zoom, p[1] * zoom])).map((p): Point => [p[0] / zoom, p[1] / zoom]) : mousePath(raw, 2 * pixel);
      const drawn = pencilShape(points, pencilOptions.mode, PENCIL_STROKE, pixel, pencilOptions.smoothing, snapNow() && { targets: targetsNow(false), radius: snapNow()!.pencil * pixel }, lists);
      pencilPasses.push({ points, options: { ...pencilOptions }, pixel, shape: drawn });
      if (drawn) shape = mergeShapes(shape, drawn);
    } else if (tool === 'pencil' && opts.pencil && Array.isArray(a.click)) {
      // Um clique do Pencil é um traço de um ponto: não deixa nada.
      const p = a.click as unknown as Point;
      pencilPasses.push({ points: [p], options: { ...pencilOptions }, pixel, shape: pencilShape([p], pencilOptions.mode, PENCIL_STROKE, pixel, pencilOptions.smoothing, undefined, lists) });
    } else if (typeof a.snap === 'string') {
      // Marca o desenho naquele momento (como `capture`, sem a imagem): os pd-* separam os conjuntos de traços por ela.
      shapeProbes[a.snap] = shape;
      // A seleção ainda levantada naquele momento (o original exporta a parte solta como outro elemento).
      selectionAt[a.snap] = sel;
    } else if (typeof a.capture === 'string') {
      const name = a.capture.replace(/.png$/, '');
      subProbes[name] = SHOWS_PATHS_TOOLS.has(tool) ? sub : null;
      modes[name] = mode;
      penProbes[name] = pen;
      shapeProbes[name] = shape;
    } else if (Array.isArray(a.path)) {
      const points = a.path as Point[];
      if (tool === 'eraser') {
        // O mouse manda um ponto a cada ~2 px de tela (o original recebe a passada assim).
        const mouse = mousePath(points, 2 * pixel);
        if (a.hold) pendingErase = mouse;
        else erase(mouse, mods.shift);
        if (a.hold) pendingShift = mods.shift;
      } else press(points[0]!, points.at(-1)!, mods, a.direct ? points : driverPath(points));
      if (a.hold) holding = true;
    } else if (a.up) {
      holding = false;
      if (pendingErase) erase(pendingErase, pendingShift);
      pendingErase = null;
    } else if (Array.isArray(a.click)) {
      const p = a.click as unknown as Point;
      if (tool === 'eraser') erase([p], false);
      else if (tool === 'paintBucket') bucket(p);
      else {
        press(p, p, mods);
        if (a.double) doubleClick(p);
      }
    } else if (typeof a.probe === 'string') {
      probes[a.probe] = sel;
      modes[a.probe] = mode;
    } else if ('hoverWindow' in a && index === lastHover && sel && opts.menu) {
      sel = applyTransformCommand(sel, opts.menu);
    }
  };
  s.actions.forEach((a, index) => {
    runAction(a, index);
    // A seleção sumiu (clique no vazio, Delete, Esc): o modo volta a nenhum.
    mode = nextFreeTransformMode(mode, { kind: 'selection', any: !!sel, distortEnabled: !!sel && sel.floating.edges.length > 0 });
  });

  const selection = sel;
  const endMode = mode;
  commit();
  return { shape, selection, probes, selectionAt, subProbes, penProbes, shapeProbes, pencilPasses, elements, mode: endMode, modes };
}
