// Edição de símbolo: a lente que põe a Timeline de um símbolo no lugar da da cena, entrar e sair (isolado e no lugar), a memória por
// símbolo, o esmaecido em volta, a barra de edição, o Desfazer dentro da edição, arrastar da Library, Swap e salvar no meio. Comportamento
// como o original. Código puro e imutável.
//
// A ideia central: a edição de símbolo é uma lente sobre o documento, um nível acima do focusDocument. O App guarda o documento de
// verdade (`root`) e a pilha de níveis; tudo o que lê e escreve `doc.timelines[0]` recebe `symbolView(root, levels)` e o que for escrito volta
// por `unSymbolView`, que põe a Timeline de volta no símbolo e roda `resolveInstances`.

import { screenMatrix } from './screenTree';
import { bitmapElement } from './bitmap';
import { compose, IDENTITY, invert, isIdentity, translation, type Matrix } from './affine';
import {
  frameContentAt,
  setFrameContent,
  type ContentSelection,
  type Doc,
  type FrameContent,
  type FrameElement,
  type GroupElement,
  type Keyframe,
  type Layer,
  type SymbolItem,
  type SymbolType,
  type Timeline,
} from './document';
import {
  focusDocument,
  editBackdrop,
  enteringSelection,
  planHistoryStep,
  rememberSelection,
  unfocusDocument,
  type BackdropContent,
  type EditBackdrop,
  type EditScope,
  type HistoryStepPlan,
} from './editInPlace';
import { clampCursor, exitEditing, releaseForFrames, stageSpanCells, type FramesStageState } from './frames';
import { gridMatrix } from './fixedMatrix';
import { quantize, type Box, type Point } from './geometry';
import { groupsOnly, hasShapeParts, placeFrameSelection, transformElement, type FrameSelection } from './group';
import { dropTargetBlocked, isFolder, singleLayer } from './layers';
import { placeSoundOnKeyframe } from './frameSound';
import { keepSoundsMuted } from './soundMute';
import { compareLibraryNames, centerPivot, findSymbol, libraryOf, resolveInstances, selectionAfterSymbolDelete, symbolBox, symbolContent, symbolKindOf, type SymbolKind } from './symbol';
import { commitStageSelection, selectAllOnLayers, stageHoldsEdits } from './multiLayer';
import { documentForSave } from './nfl';
import { pickableLayers } from './document';
import { placeStageSelection, stageParts, type PlacedSelection, type StagePart } from './selection';
import { transformShape, translateShape, type Shape } from './shape';
import { duplicateSymbol, findLibraryEntry, isInsideFolder, mediaItemsOf } from './library';
import type { StepAction } from './historyPanel';


export type SymbolEditMode = 'isolated' | 'inPlace';
/** O estado de um nível sem o documento (que muda durante a edição de dentro). */
export type StageViewState = Omit<FramesStageState, 'doc'>;

/** Um nível da edição de símbolo. Imutável. */
export interface SymbolLevel {
  readonly symbolId: string;
  readonly mode: SymbolEditMode;
  /** Número único da entrada na sessão (o App o dá). O Ctrl+Z só alcança passos gravados com as mesmas entradas. Trocar de símbolo porque o
   *  editado foi apagado mantém o número (o Ctrl+Z devolve o símbolo e fica no outro). */
  readonly entry: number;
  /** Coordenadas do símbolo → coordenadas do palco. Isolado: isolatedViewMatrix(doc); no lugar: a `view` do nível de fora composta com a matriz da instância. */
  readonly view: Matrix;
  /** O nível de fora como a saída o devolve: isolado = como estava ao entrar; no lugar = com a instância editada selecionada e a camada dela atual. */
  readonly outer: StageViewState;
  /** Só no lugar: a instância editada no conteúdo do nível de fora focado por outer.scope. */
  readonly host?: { readonly layer: number; readonly frame: number; readonly index: number };
}

/** O que um símbolo lembra entre as edições: sessão (fora do documento, do arquivo e do Desfazer). */
export interface SymbolMemory {
  readonly frame: number;
  readonly layerId: string;
  /** A seleção na saída, por camada, no quadro `frame`. Ausente = como o Ctrl+A (símbolo recém-convertido); [] = nada. */
  readonly selection?: readonly { readonly layerId: string; readonly content: ContentSelection }[];
}
export type SymbolMemories = ReadonlyMap<string, SymbolMemory>;

/** O editor em volta da edição de símbolo. Invariante: state.doc === symbolView(root, levels). */
export interface SymbolSession {
  readonly root: Doc;
  readonly levels: readonly SymbolLevel[];
  readonly state: FramesStageState;
  readonly memory: SymbolMemories;
}

// ---- A lente ----

/** A translação que leva o símbolo editado sozinho ao centro do palco: registro em (largura/2, altura/2), no twip. */
export const isolatedViewMatrix = (doc: Doc): Matrix => translation(Math.round((doc.width / 2) * 20) / 20, Math.round((doc.height / 2) * 20) / 20);

/** A translação da vista (onde a origem do símbolo fica no palco) e a parte linear dela (null = identidade). Na cena: [0, 0] e null. */
export function viewSplit(levels: readonly SymbolLevel[]): { offset: Point; linear: Matrix | null } {
  const inner = levels.at(-1);
  if (!inner) return { offset: [0, 0], linear: null };
  const m = inner.view;
  const linear: Matrix = { a: m.a, b: m.b, c: m.c, d: m.d, tx: 0, ty: 0 };
  return { offset: [m.tx, m.ty], linear: isIdentity(linear) ? null : linear };
}

/** O símbolo do nível de dentro; null na cena. */
export const hostSymbol = (levels: readonly SymbolLevel[]): string | null => levels.at(-1)?.symbolId ?? null;

/**
 * O que, na edição de símbolo, pede a vista refeita (o centerKey do palco): só a edição isolada, pelo símbolo dela (`levels[0]`, o único nível
 * que pode ser isolado). Entrar e sair no lugar mantêm a vista onde está, como o original, que não rola; '' na cena e na edição só no lugar.
 */
export const viewResetKey = (levels: readonly SymbolLevel[]): string => (levels[0]?.mode === 'isolated' ? levels[0].symbolId : '');

const linearKey = (m: Matrix): string => `${m.a},${m.b},${m.c},${m.d}`;

// O que veio da vista e de onde: a volta devolve os MESMOS objetos para tudo o que a edição não tocou.
const origins = new WeakMap<object, { orig: object; key: string }>();
const shapeViews = new WeakMap<Shape, Map<string, Shape>>();
const elementViews = new WeakMap<FrameElement, Map<string, FrameElement>>();
const timelineViews = new WeakMap<Timeline, Map<string, Timeline>>();
const docViews = new WeakMap<Doc, Map<string, Doc>>();

function viewShape(s: Shape, linear: Matrix, key: string): Shape {
  let byKey = shapeViews.get(s);
  if (!byKey) shapeViews.set(s, (byKey = new Map()));
  let v = byKey.get(key);
  if (!v) {
    v = s.edges.length === 0 ? s : transformShape(s, linear);
    byKey.set(key, v);
    if (v !== s) origins.set(v, { orig: s, key });
  }
  return v;
}

function viewElement(e: FrameElement, linear: Matrix, key: string): FrameElement {
  let byKey = elementViews.get(e);
  if (!byKey) elementViews.set(e, (byKey = new Map()));
  let v = byKey.get(key);
  if (!v) {
    v = transformElement(e, linear);
    byKey.set(key, v);
    origins.set(v, { orig: e, key });
  }
  return v;
}

function viewTimeline(t: Timeline, linear: Matrix): Timeline {
  const key = linearKey(linear);
  let byKey = timelineViews.get(t);
  if (!byKey) timelineViews.set(t, (byKey = new Map()));
  let v = byKey.get(key);
  if (v) return v;
  const layers = t.layers.map((l): Layer => {
    if (isFolder(l)) return l;
    const keyframes = l.keyframes.map((k): Keyframe => {
      const kv: Keyframe = { ...k, shape: viewShape(k.shape, linear, key), elements: k.elements.map((e) => viewElement(e, linear, key)) };
      origins.set(kv, { orig: k, key });
      return kv;
    });
    const lv: Layer = { ...l, keyframes };
    origins.set(lv, { orig: l, key });
    return lv;
  });
  v = { ...t, layers };
  origins.set(v, { orig: t, key });
  byKey.set(key, v);
  return v;
}

/**
 * O documento que o resto do editor enxerga: `levels` vazio devolve `root` (o mesmo objeto); senão a Timeline do símbolo do nível de dentro no
 * lugar da da cena (com a parte linear da vista aplicada quando a instância editada gira ou escala). A translação NUNCA vai à geometria: é o
 * `offset` que o palco aplica ao desenhar e ao ler o mouse. Símbolo que não existe → `root`. Estável: o mesmo `root` e a mesma pilha dão o mesmo objeto.
 */
export function symbolView(root: Doc, levels: readonly SymbolLevel[]): Doc {
  const inner = levels.at(-1);
  if (!inner) return root;
  const item = findSymbol(root, inner.symbolId);
  if (!item) return root;
  const { linear } = viewSplit(levels);
  const key = `${inner.symbolId}|${linear ? linearKey(linear) : ''}`;
  let byKey = docViews.get(root);
  if (!byKey) docViews.set(root, (byKey = new Map()));
  let v = byKey.get(key);
  if (!v || v.timelines[0] !== (linear ? viewTimeline(item.timeline, linear) : item.timeline)) {
    v = { ...root, timelines: [linear ? viewTimeline(item.timeline, linear) : item.timeline] };
    byKey.set(key, v);
  }
  return v;
}

function unviewElement(e: FrameElement, inverse: Matrix, key: string): FrameElement {
  const o = origins.get(e);
  if (o && o.key === key) return o.orig as FrameElement;
  const back = transformElement(e, inverse);
  return back.matrix ? { ...back, matrix: gridMatrix(back.matrix) } : back;
}

function unviewTimeline(vt: Timeline, linear: Matrix): Timeline {
  const key = linearKey(linear);
  const o = origins.get(vt);
  if (o && o.key === key) return o.orig as Timeline;
  const inverse = invert(linear) ?? IDENTITY;
  const layers = vt.layers.map((l): Layer => {
    const lo = origins.get(l);
    if (lo && lo.key === key) return lo.orig as Layer;
    if (isFolder(l)) return l;
    return {
      ...l,
      keyframes: l.keyframes.map((k): Keyframe => {
        const ko = origins.get(k);
        if (ko && ko.key === key) return ko.orig as Keyframe;
        const so = origins.get(k.shape);
        return {
          ...k,
          shape: so && so.key === key ? (so.orig as Shape) : transformShape(k.shape, inverse),
          elements: k.elements.map((e) => unviewElement(e, inverse, key)),
        };
      }),
    };
  });
  return { ...vt, layers };
}

/**
 * A vista de volta no documento de verdade. `levels` vazio devolve `view`. Senão a Timeline da vista (a parte linear desfeita: o que a edição não
 * tocou volta o mesmo objeto) vai para o item do símbolo na Library DA VISTA (F8, Break Apart, renomear e apagar dentro mudam a Library), a
 * Library, as pastas e o Loop Playback da vista passam para o root, e resolveInstances põe o conteúdo novo em todas as instâncias. Nada mudou →
 * o próprio `root`. Pré-condição: a vista não põe o símbolo dentro de si (placeLibraryItem, swapSymbol e o colar quadros recusam antes).
 */
export function unSymbolView(root: Doc, levels: readonly SymbolLevel[], view: Doc): Doc {
  const inner = levels.at(-1);
  if (!inner) return view;
  const { linear } = viewSplit(levels);
  const vt = view.timelines[0]!;
  const timeline = linear ? unviewTimeline(vt, linear) : vt;
  const library = view.library;
  const item = library?.find((i) => i.id === inner.symbolId);
  // Import to Library / Import to Stage com o símbolo aberto escrevem o bitmap ou som em `media` da vista; ele volta ao root.
  const sameMeta = view.screens === root.screens && view.library === root.library && view.libraryFolders === root.libraryFolders && view.media === root.media && view.loopPlayback === root.loopPlayback && view.playAllScenes === root.playAllScenes && view.simpleButtons === root.simpleButtons && view.soundsMuted === root.soundsMuted && view.publish === root.publish
    // Page Setup e File Info também valem com o símbolo aberto.
    && view.pageSetup === root.pageSetup && view.fileInfo === root.fileInfo
    // View > Preview Mode e Pasteboard são do documento e valem com o símbolo aberto.
    && view.previewMode === root.previewMode && view.pasteboardOff === root.pasteboardOff
    // Modify > Document... vale com o símbolo aberto (o OK muda o documento e a edição continua).
    && view.width === root.width && view.height === root.height && view.frameRate === root.frameRate && view.backgroundColor === root.backgroundColor && view.rulerUnits === root.rulerUnits;
  const rootItem = findSymbol(root, inner.symbolId);
  if (sameMeta && rootItem && timeline === rootItem.timeline) return root;
  const next: Doc = { ...root };
  // As telas valem com o símbolo aberto (a vista as leva como vieram).
  if (view.screens) next.screens = view.screens;
  else delete next.screens;
  if (library) next.library = item ? library.map((i) => (i.id === item.id ? { ...i, timeline: { ...timeline, name: i.name } } : i)) : library;
  else delete next.library;
  if (view.libraryFolders) next.libraryFolders = view.libraryFolders;
  else delete next.libraryFolders;
  if (view.media) next.media = view.media;
  else delete next.media;
  if (view.loopPlayback !== undefined) next.loopPlayback = view.loopPlayback;
  else delete next.loopPlayback;
  if (view.playAllScenes !== undefined) next.playAllScenes = view.playAllScenes;
  else delete next.playAllScenes;
  if (view.simpleButtons !== undefined) next.simpleButtons = view.simpleButtons;
  else delete next.simpleButtons;
  if (view.publish !== undefined) next.publish = view.publish;
  else delete next.publish;
  if (view.pageSetup !== undefined) next.pageSetup = view.pageSetup;
  else delete next.pageSetup;
  if (view.fileInfo !== undefined) next.fileInfo = view.fileInfo;
  else delete next.fileInfo;
  if (view.previewMode !== undefined) next.previewMode = view.previewMode;
  else delete next.previewMode;
  if (view.pasteboardOff !== undefined) next.pasteboardOff = view.pasteboardOff;
  else delete next.pasteboardOff;
  next.width = view.width;
  next.height = view.height;
  next.frameRate = view.frameRate;
  next.backgroundColor = view.backgroundColor;
  if (view.rulerUnits !== undefined) next.rulerUnits = view.rulerUnits;
  else delete next.rulerUnits;
  return resolveInstances(keepSoundsMuted(view, next));
}

/** Escreve `next` (o estado já na vista) no root e devolve a sessão com a vista nova. É o `setDoc` do App. */
export function updateSymbolSession(s: SymbolSession, next: FramesStageState): SymbolSession {
  const root = unSymbolView(s.root, s.levels, next.doc);
  return { ...s, root, state: { ...next, doc: symbolView(root, s.levels) } };
}

// ---- Ciclos ----

const usesSymbols = (t: Timeline, visit: (id: string) => boolean): boolean => {
  const inElements = (list: readonly FrameElement[]): boolean => list.some((e) => (e.instance ? visit(e.instance.symbolId) : inElements(e.elements)));
  return t.layers.some((l) => l.keyframes.some((k) => inElements(k.elements)));
};

/** `candidate` é `host`, ou contém (em qualquer camada, quadro ou grupo) um símbolo que depende de `host`. Não lança com ciclo. */
export function symbolDependsOn(doc: Doc, candidate: string, host: string): boolean {
  const seen = new Set<string>();
  const visit = (id: string): boolean => {
    if (id === host) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    const item = findSymbol(doc, id);
    return !!item && usesSymbols(item.timeline, visit);
  };
  return visit(candidate);
}

// ---- Entrar e sair ----

const sameContent = (a: FrameContent, b: FrameContent): boolean => a.shape === b.shape && a.elements.length === b.elements.length && a.elements.every((g, i) => g === b.elements[i]);

/** Qual instância (índice) uma seleção de uma instância sozinha aponta; null senão. */
export function instanceMenuTarget(content: FrameContent, sel: FrameSelection | null): number | null {
  if (!sel || hasShapeParts(sel) || sel.groups.length !== 1) return null;
  const i = sel.groups[0]!;
  return content.elements[i]?.instance ? i : null;
}

/** Ctrl+E fora de símbolo: a instância selecionada sozinha → o símbolo dela; senão o último item de `librarySelected` que é símbolo; senão null. */
export function editSymbolTarget(view: Doc, sel: PlacedSelection | null, frame: number, librarySelected: readonly string[]): string | null {
  if (sel && sel.frame === frame) {
    const parts = stageParts(sel);
    if (parts.length === 1) {
      const part = parts[0]!;
      const content = frameContentAt(view, part.layer, frame);
      const index = content ? instanceMenuTarget(content, part.selection) : null;
      if (content && index !== null) return content.elements[index]!.instance!.symbolId;
    }
  }
  for (let i = librarySelected.length - 1; i >= 0; i--) if (findSymbol(view, librarySelected[i]!)) return librarySelected[i]!;
  return null;
}

const fillKeys = (shape: Shape): string[] => shape.edges.flatMap((e, i) => [...(e.left ? [`${i}L`] : []), ...(e.right ? [`${i}R`] : [])]);
const strokeKeys = (shape: Shape): number[] => shape.edges.flatMap((e, i) => (e.stroke ? [i] : []));
const everything = (c: FrameContent): ContentSelection => ({ fills: fillKeys(c.shape), strokes: strokeKeys(c.shape), groups: c.elements.map((_, i) => i) });

/** A seleção que o símbolo mostra ao ser aberto, o quadro, a camada atual e as células. `view` é a vista do símbolo (symbolView). */
export function enteringSymbolState(view: Doc, memory: SymbolMemory | undefined): Pick<FramesStageState, 'selection' | 'layers' | 'frame' | 'cells'> {
  const t = view.timelines[0]!;
  const frame = memory ? clampCursor(t, memory.frame) : 0;
  const found = memory ? t.layers.findIndex((l) => l.id === memory.layerId) : -1;
  const current = found >= 0 && !isFolder(t.layers[found]!) ? found : 0;
  let selection: PlacedSelection | null;
  if (!memory || memory.selection === undefined) selection = selectAllOnLayers(view, frame).selection;
  else {
    const parts: StagePart[] = [];
    for (const m of memory.selection) {
      const layer = t.layers.findIndex((l) => l.id === m.layerId);
      const content = layer >= 0 ? frameContentAt(view, layer, frame) : undefined;
      if (!content) continue;
      const group: GroupElement = { kind: 'group', shape: content.shape, elements: content.elements, lastSelection: m.content };
      const picked = enteringSelection(group, group);
      if (picked) parts.push({ layer, selection: picked });
    }
    selection = parts.length ? placeStageSelection(frame, parts, current) : null;
  }
  const cells = selection ? stageSpanCells(t, selection.layer, frame) : null;
  return { selection, layers: singleLayer(current), frame, cells };
}

/** O que o símbolo guarda ao sair: o quadro, a camada atual e a seleção por camada (`released`: o estado com o documento já solto). */
export function rememberSymbolState(released: FramesStageState): SymbolMemory {
  const t = released.doc.timelines[0]!;
  const layerId = t.layers[released.layers.current]?.id ?? t.layers[0]?.id ?? '';
  const sel = released.selection;
  if (!sel || sel.frame !== released.frame) return { frame: released.frame, layerId, selection: [] };
  const parts = stageParts(sel).flatMap((p) => {
    const content = frameContentAt(released.doc, p.layer, sel.frame);
    const layer = t.layers[p.layer];
    if (!content || !layer) return [];
    return [{ layerId: layer.id, content: rememberSelection(content, p.selection) ?? everything(content) }];
  });
  // Todas as camadas pegáveis inteiras: como o Ctrl+A (sem a chave).
  const pickable = pickableLayers(t, released.frame).filter((i) => {
    const c = frameContentAt(released.doc, i, released.frame);
    return !!c && (c.shape.edges.length > 0 || c.elements.length > 0);
  });
  const whole = pickable.every((i) => {
    const part = parts.find((p) => p.layerId === t.layers[i]!.id);
    const c = frameContentAt(released.doc, i, released.frame)!;
    const all = everything(c);
    return !!part && part.content.fills.length === all.fills.length && part.content.strokes.length === all.strokes.length && part.content.groups.length === all.groups.length;
  });
  return whole && parts.length === pickable.length ? { frame: released.frame, layerId } : { frame: released.frame, layerId, selection: parts };
}

/** Solta o que a seleção tem de edição e termina a Subselection e a Pen; a seleção parada fica. */
function releasedForSymbol(state: FramesStageState): FramesStageState {
  if (state.selection && stageHoldsEdits(state.selection)) return releaseForFrames(state);
  return { ...state, subselection: null, pen: null };
}

const stripDoc = ({ doc: _doc, ...rest }: FramesStageState): StageViewState => rest;

function enterWith(s: SymbolSession, root: Doc, levels: readonly SymbolLevel[], symbolId: string): SymbolSession {
  const doc = symbolView(root, levels);
  const entering = enteringSymbolState(doc, s.memory.get(symbolId));
  return { root, levels, memory: s.memory, state: { doc, subselection: null, pen: null, scope: null, parked: [], ...entering } };
}

/** Edição isolada de `symbolId`. Com níveis abertos sai antes até a cena (a pilha é trocada, nunca empilhada). null = o símbolo não existe. */
export function enterSymbolIsolated(s: SymbolSession, symbolId: string, entry: number): SymbolSession | null {
  if (!findSymbol(s.root, symbolId)) return null;
  const scene = s.levels.length ? exitSymbolLevels(s, 0) : s;
  const released = releasedForSymbol(scene.state);
  const root = released.doc;
  const level: SymbolLevel = { symbolId, mode: 'isolated', entry, view: isolatedViewMatrix(root), outer: stripDoc(released) };
  return enterWith(scene, root, [level], symbolId);
}

/** Edição no lugar da instância `index` do quadro `at` do nível atual. null se não existe, não é instância ou está travada. */
export function enterSymbolInPlace(s: SymbolSession, at: { layer: number; frame: number }, index: number, entry: number): SymbolSession | null {
  const st = s.state;
  if (st.scope && (st.scope.layer !== at.layer || st.scope.frame !== at.frame)) return null;
  const viewNow = st.scope ? focusDocument(st.doc, st.scope) : st.doc;
  const element = frameContentAt(viewNow, at.layer, at.frame)?.elements[index];
  if (!element || !element.instance || element.locked || !findSymbol(s.root, element.instance.symbolId)) return null;
  const released = releasedForSymbol(st);
  const rootNext = unSymbolView(s.root, s.levels, released.doc);
  const here = released.scope ? focusDocument(released.doc, released.scope) : released.doc;
  const content = frameContentAt(here, at.layer, at.frame)!;
  const t = released.doc.timelines[0]!;
  const outer: StageViewState = {
    ...stripDoc(released),
    selection: placeFrameSelection(at, groupsOnly(content.shape, [index])),
    layers: singleLayer(at.layer),
    cells: released.scope ? null : stageSpanCells(t, at.layer, at.frame),
  };
  // Numa tela, a vista de fora parte da matriz composta da tela atual (não da identidade): o símbolo aparece onde a tela está no palco.
  const outerView = s.levels.at(-1)?.view ?? screenMatrix(s.root);
  const level: SymbolLevel = {
    symbolId: element.instance.symbolId,
    mode: 'inPlace',
    entry,
    view: compose(outerView, element.matrix ?? IDENTITY),
    outer,
    host: { layer: at.layer, frame: at.frame, index },
  };
  return enterWith(s, rootNext, [...s.levels, level], level.symbolId);
}

/** Sai até sobrarem `depth` níveis (0 = cena), de dentro para fora; grava a memória de cada símbolo. Nunca grava passo. */
export function exitSymbolLevels(s: SymbolSession, depth: number): SymbolSession {
  if (depth >= s.levels.length) return s;
  let { root, levels, state } = s;
  const memory = new Map(s.memory);
  while (levels.length > depth) {
    const level = levels.at(-1)!;
    if (state.scope) state = exitEditing(state, 0);
    // Parada, a seleção fica como está (soltá-la recriaria o desenho solto): só o que tem edição é fundido.
    const doc = state.selection && stageHoldsEdits(state.selection) ? commitStageSelection(state.doc, state.selection) : state.doc;
    memory.set(level.symbolId, rememberSymbolState({ ...state, doc }));
    root = unSymbolView(root, levels, doc);
    levels = levels.slice(0, -1);
    const outerDoc = symbolView(root, levels);
    state = { ...level.outer, doc: outerDoc, parked: stillParked(level.outer, outerDoc) };
  }
  return { root, levels, memory, state };
}

const stillParked = (outer: StageViewState, doc: Doc): FramesStageState['parked'] =>
  outer.parked.filter((p) => {
    const index = doc.timelines[0]!.layers.findIndex((l) => l.id === p.layerId);
    const content = index >= 0 ? frameContentAt(doc, index, p.frame) : undefined;
    return !!content && sameContent(content, p.content);
  });

// ---- O que a tela mostra ----

const shifted = new WeakMap<object, Map<string, object>>();
function shiftOnce<T extends object>(o: T, dx: number, dy: number, make: () => T): T {
  const key = `${dx},${dy}`;
  let byKey = shifted.get(o);
  if (!byKey) shifted.set(o, (byKey = new Map()));
  let v = byKey.get(key) as T | undefined;
  if (!v) byKey.set(key, (v = make()));
  return v;
}

/** O pedaço levado às coordenadas do palco por uma translação (só desenho). */
function shiftBackdrop(c: BackdropContent, dx: number, dy: number): BackdropContent {
  if (dx === 0 && dy === 0) return c;
  const m = translation(dx, dy);
  return {
    shape: shiftOnce(c.shape, dx, dy, () => translateShape(c.shape, dx, dy)),
    elements: c.elements.map((e) => shiftOnce(e, dx, dy, () => transformElement(e, m))),
    ...(c.outline ? { outline: c.outline } : {}),
  };
}

/**
 * O que fica em volta do símbolo editado, em coordenadas do palco. Isolado: nada. No lugar: a vista do nível de fora em volta da instância
 * editada (a mesma montagem de editBackdrop, com a instância no lugar do grupo do caminho) e, recursivamente, o que está em volta do nível
 * de fora. A instância editada não entra; as outras do mesmo símbolo entram e mudam ao vivo (o conteúdo delas vem do root a cada desenho).
 */
export function symbolBackdrop(root: Doc, levels: readonly SymbolLevel[]): EditBackdrop {
  const level = levels.at(-1);
  if (!level || level.mode === 'isolated' || !level.host) return { below: [], above: [] };
  const outerLevels = levels.slice(0, -1);
  const outerDoc = symbolView(root, outerLevels);
  const scope: EditScope = {
    layer: level.host.layer,
    frame: level.host.frame,
    levels: [...(level.outer.scope?.levels ?? []), { index: level.host.index, createdEmpty: false }],
  };
  const own = editBackdrop(outerDoc, scope);
  const base = screenMatrix(root);
  const [dx, dy] = outerLevels.length === 0 ? [base.tx, base.ty] : viewSplit(outerLevels).offset;
  const outer = symbolBackdrop(root, outerLevels);
  return {
    below: [...outer.below, ...own.below.map((c) => shiftBackdrop(c, dx, dy))],
    above: [...own.above.map((c) => shiftBackdrop(c, dx, dy)), ...outer.above],
  };
}

/** Um item por nível: o tipo do símbolo e o nome de agora (renomear dentro aparece na barra). */
export function symbolTrail(root: Doc, levels: readonly SymbolLevel[]): { kind: SymbolType; label: string }[] {
  return levels.flatMap((l) => {
    const item = findSymbol(root, l.symbolId);
    return item ? [{ kind: item.symbolType, label: item.name }] : [];
  });
}

const ascending = (library: readonly SymbolItem[]): SymbolItem[] => [...library].sort((a, b) => compareLibraryNames(a.name, b.name));

/** O menu do botão Edit Symbols: todos os símbolos em ordem crescente, a marca no do nível de dentro. */
export function editSymbolsMenuItems(root: Doc, levels: readonly SymbolLevel[]): { id: string; name: string; type: SymbolType; checked: boolean }[] {
  const at = hostSymbol(levels);
  return ascending(libraryOf(root)).map((i) => ({ id: i.id, name: i.name, type: i.symbolType, checked: i.id === at }));
}

// ---- Desfazer ----

export type SymbolHistoryPlan = HistoryStepPlan | { kind: 'restoreDocument' };

/**
 * Quais passos o Ctrl+Z e o Ctrl+Y alcançam dentro de uma edição de símbolo (decisão de 2026-10-24: o Ctrl+Z para no começo da edição). Um
 * passo é alcançável quando os níveis de agora são prefixo dos do passo, comparando a ENTRADA. Mais fundo ou com outro símbolo na mesma
 * profundidade: só o documento volta (restoreDocument). Mesmos níveis: a regra dos grupos (planHistoryStep).
 */
export function planSymbolHistoryStep(
  direction: 'undo' | 'redo',
  target: { levels: readonly SymbolLevel[]; scope: EditScope | null } | undefined,
  current: { levels: readonly SymbolLevel[]; scope: EditScope | null },
  root: FrameContent | undefined,
): SymbolHistoryPlan {
  if (!target) return { kind: 'none' };
  const reaches = current.levels.length <= target.levels.length && current.levels.every((l, i) => l.entry === target.levels[i]!.entry);
  if (!reaches) return planHistoryStep(direction, undefined, current.scope?.levels ?? [], root);
  const deeper = target.levels.length > current.levels.length;
  const swapped = current.levels.some((l, i) => l.symbolId !== target.levels[i]!.symbolId);
  if (deeper || swapped) return { kind: 'restoreDocument' };
  return planHistoryStep(direction, target.scope?.levels ?? [], current.scope?.levels ?? [], root);
}

// ---- Library ----

export type PlaceResult = { doc: Doc; selection: PlacedSelection } | { refused: 'blocked' | 'cycle' };

/**
 * O que um soltar da Library põe no palco, na ordem: cada id de símbolo e de bitmap como está; uma pasta vira os símbolos e bitmaps de dentro dela (qualquer
 * nível), em ordem de nome (compareLibraryNames, A a Z); som, fonte, id que não existe e repetido (fica o primeiro) saem. Não muda nada.
 */
export function libraryDropItems(doc: Doc, ids: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (id: string): void => {
    if (seen.has(id)) return;
    seen.add(id);
    out.push(id);
  };
  for (const id of ids) {
    const e = findLibraryEntry(doc, id);
    if (!e) continue;
    if (e.kind === 'symbol' || (e.kind === 'media' && e.item.kind === 'bitmap')) add(id);
    else if (e.kind === 'folder') {
      const inside = [...libraryOf(doc), ...mediaItemsOf(doc).filter((m) => m.kind === 'bitmap')].filter((i) => isInsideFolder(doc, i.id, id));
      for (const i of inside.sort((a, b) => compareLibraryNames(a.name, b.name))) add(i.id);
    }
  }
  return out;
}

/** Um item que o soltar põe: a caixa dele (nas coordenadas do item; null = vazia) e o elemento que ele vira com a translação comum. */
interface DropPart {
  readonly box: Box | null;
  readonly make: (matrix?: Matrix) => FrameElement;
}

const dropPart = (view: Doc, id: string): DropPart | null => {
  const e = findLibraryEntry(view, id);
  if (e?.kind === 'symbol') return { box: symbolBox(e.item), make: (m) => libraryInstanceElement(e.item, m) };
  // Bitmap: a caixa é a da imagem, do canto (o registro) a largura × altura.
  if (e?.kind === 'media' && e.item.kind === 'bitmap') {
    const item = e.item;
    return { box: { minX: 0, minY: 0, maxX: item.width, maxY: item.height }, make: (m) => bitmapElement(item, m) };
  }
  return null;
};

/**
 * Soltar itens da Library no palco: libraryDropItems(view, ids); nada a pôr → blocked. Algum símbolo que contém o editado (`host`) ou é ele → cycle. Camada
 * travada, escondida, pasta, sem keyframe em `at.frame` ou no meio de um tween → blocked (nada muda, sem aviso). Solta antes a seleção levantada
 * (commitStageSelection). A união das caixas (a do símbolo, symbolBox, vazia não conta; a do bitmap, [0, L] × [0, A]) vai com o centro em `point`: uma translação comum
 * quantize(point − centro) (sem caixa nenhuma: o próprio `point`), de modo que os registros coincidem. Cada item vira um elemento no topo da pilha, na ordem de
 * libraryDropItems, com a matriz só de translação (ausente se zero) e sem ponto de transformação no bitmap (o centro da caixa, como o Import to Stage).
 * Seleção = só os elementos novos. Não muta nada.
 */
export function placeLibraryItems(
  view: Doc,
  selection: PlacedSelection | null,
  at: { layer: number; frame: number },
  ids: readonly string[],
  point: Point,
  host: string | null,
): PlaceResult {
  const picked = libraryDropItems(view, ids);
  if (picked.length === 0) return { refused: 'blocked' };
  if (host !== null && picked.some((id) => findSymbol(view, id) && symbolDependsOn(view, id, host))) return { refused: 'cycle' };
  const layer = view.timelines[0]!.layers[at.layer];
  if (dropTargetBlocked(layer, at.frame)) return { refused: 'blocked' };
  const parts = picked.map((id) => dropPart(view, id)!);
  const released = commitStageSelection(view, selection);
  const content = frameContentAt(released, at.layer, at.frame)!;
  const boxes = parts.flatMap((p) => (p.box ? [p.box] : []));
  const center: Point = boxes.length
    ? [(Math.min(...boxes.map((b) => b.minX)) + Math.max(...boxes.map((b) => b.maxX))) / 2, (Math.min(...boxes.map((b) => b.minY)) + Math.max(...boxes.map((b) => b.maxY))) / 2]
    : [0, 0];
  const [tx, ty] = quantize([point[0] - center[0], point[1] - center[1]]);
  const matrix = tx !== 0 || ty !== 0 ? translation(tx, ty) : undefined;
  const placed = parts.map((p) => p.make(matrix));
  const elements = [...content.elements, ...placed];
  const doc = resolveInstances(setFrameContent(released, at.layer, at.frame, { shape: content.shape, elements }));
  return { doc, selection: placeFrameSelection(at, groupsOnly(content.shape, placed.map((_, i) => content.elements.length + i))) };
}

/** Um item só: placeLibraryItems(view, selection, at, [itemId], point, host). */
export function placeLibraryItem(view: Doc, selection: PlacedSelection | null, at: { layer: number; frame: number }, itemId: string, point: Point, host: string | null): PlaceResult {
  return placeLibraryItems(view, selection, at, [itemId], point, host);
}

export type StageDropResult = { action: 'symbol.place'; state: FramesStageState } | { refused: 'blocked' | 'cycle' };

/**
 * Soltar itens da Library no palco do estado `s` (a cena, um símbolo editado ou um grupo editado), com `point` em coordenadas da vista (as do toStage do
 * StageArea): vista = focusDocument(s.doc, s.scope) com escopo; camada = s.scope.layer com escopo, senão s.layers.current; quadro = clampCursor(vista.timelines[0],
 * s.frame) (o cursor além do fim conta como o último quadro, como o original); placeLibraryItems(vista, s.selection, …, host). O documento volta por unfocusDocument
 * com escopo. Estado novo: doc, seleção = a do place, subselection e pen null, cells = s.cells com escopo, senão stageSpanCells(doc.timelines[0], camada, quadro);
 * frame = esse quadro limitado (o original deixa o quadro atual no último da cena depois de um soltar além do fim, e a instância nova aparece nele, selecionada;
 * sem isso o palco mostraria o quadro vazio de além do fim, e a seleção, que é do quadro limitado, ficaria escondida); layers iguais. Recusa: o motivo, sem passo.
 * Não muta `s`.
 */
export function dropLibraryItemsOnStage(s: FramesStageState, ids: readonly string[], point: Point, host: string | null): StageDropResult {
  const view = s.scope ? focusDocument(s.doc, s.scope) : s.doc;
  const layer = s.scope ? s.scope.layer : s.layers.current;
  const frame = clampCursor(view.timelines[0]!, s.frame);
  // Só som(ns) escolhido(s): o primeiro vai para o keyframe do trecho (as mesmas recusas do bitmap); o palco e a seleção não mudam.
  const soundId = libraryDropItems(view, ids).length === 0 ? ids.find((id) => findLibraryEntry(view, id)?.kind === 'media' && mediaItemsOf(view).some((m) => m.id === id && m.kind === 'sound')) : undefined;
  if (soundId !== undefined) {
    const doc = dropTargetBlocked(view.timelines[0]!.layers[layer], frame) ? null : placeSoundOnKeyframe(view, { layer, frame }, soundId);
    if (!doc) return { refused: 'blocked' };
    return { action: 'symbol.place', state: { ...s, doc: s.scope ? unfocusDocument(s.doc, s.scope, doc) : doc, frame } };
  }
  const placed = placeLibraryItems(view, s.selection, { layer, frame }, ids, point, host);
  if ('refused' in placed) return placed;
  const doc = s.scope ? unfocusDocument(s.doc, s.scope, placed.doc) : placed.doc;
  const cells = s.scope ? s.cells : stageSpanCells(doc.timelines[0]!, layer, frame);
  return { action: 'symbol.place', state: { ...s, doc, selection: placed.selection, subselection: null, pen: null, cells, frame } };
}

/** A instância de `item` como placeLibraryItem a monta (conteúdo resolvido, tipo do símbolo, pivô no centro da caixa), com `matrix` se dada. */
export function libraryInstanceElement(item: SymbolItem, matrix?: Matrix): FrameElement {
  const box = symbolBox(item);
  const symbol = symbolContent(item);
  return {
    kind: 'group',
    shape: symbol.shape,
    elements: symbol.elements,
    instance: { symbolId: item.id, type: item.symbolType },
    ...(matrix ? { matrix } : {}),
    ...(box ? { pivot: centerPivot(box) } : {}),
  };
}

/**
 * Depois de apagar itens da Library (`s` é a sessão com o root já sem eles; `before` o root de antes). Nenhum símbolo da pilha apagado: a
 * seleção de dentro e a de cada nível de fora acompanham. Algum apagado: a pilha vira um nível isolado do símbolo de dentro da pilha que
 * sobrou, senão do primeiro da Library na ordem de criação; sem símbolo nenhum, volta à cena.
 */
export function afterLibraryDelete(s: SymbolSession, before: Doc, deleted: readonly string[], entry: number): SymbolSession {
  if (s.levels.length === 0) return s;
  const gone = new Set(deleted);
  const outerFix = (i: number): StageViewState => {
    const outer = s.levels[i]!.outer;
    return { ...outer, selection: selectionAfterSymbolDelete(symbolView(before, s.levels.slice(0, i)), outer.selection, deleted) };
  };
  if (!s.levels.some((l) => gone.has(l.symbolId))) {
    const levels = s.levels.map((l, i) => ({ ...l, outer: outerFix(i) }));
    const doc = symbolView(s.root, levels);
    const selection = selectionAfterSymbolDelete(symbolView(before, s.levels), s.state.selection, deleted);
    return { ...s, levels, state: { ...s.state, doc, selection } };
  }
  const first = s.levels[0]!;
  const outer = outerFix(0);
  const survivor = [...s.levels].reverse().find((l) => !gone.has(l.symbolId))?.symbolId ?? libraryOf(s.root)[0]?.id;
  if (!survivor) return { ...s, levels: [], state: { ...outer, doc: s.root, parked: stillParked(outer, s.root) } };
  const level: SymbolLevel = { symbolId: survivor, mode: 'isolated', entry: first.entry === undefined ? entry : first.entry, view: isolatedViewMatrix(s.root), outer };
  return enterWith(s, s.root, [level], survivor);
}

/** Salvar no meio da edição: o símbolo é gravado com o que está levantado, como a edição de grupo. */
export function documentForSaveInSymbol(s: SymbolSession): Doc {
  const { selection, scope, doc } = s.state;
  return unSymbolView(s.root, s.levels, selection && stageHoldsEdits(selection) ? documentForSave(doc, selection, scope) : doc);
}

// ---- Swap ----

export interface SwapTarget {
  readonly layer: number;
  readonly index: number;
  readonly symbolId: string;
}

/** Swap só com exatamente uma instância selecionada (parte solta junto não impede); senão null. */
export function swapTarget(view: Doc, sel: PlacedSelection | null, frame: number): SwapTarget | null {
  if (!sel || sel.frame !== frame) return null;
  let found: SwapTarget | null = null;
  for (const part of stageParts(sel)) {
    const content = frameContentAt(view, part.layer, frame);
    if (!content) return null;
    for (const i of part.selection.groups) {
      const e = content.elements[i];
      if (!e?.instance || found) return null;
      found = { layer: part.layer, index: i, symbolId: e.instance.symbolId };
    }
  }
  return found;
}

/** Troca só o símbolo da instância (matriz, ponto, tipo e trava ficam). Mesmo símbolo → null; ciclo → refused. Não muta nada. */
export function swapSymbol(view: Doc, frame: number, target: SwapTarget, symbolId: string, host: string | null): Doc | { refused: 'cycle' } | null {
  if (symbolId === target.symbolId || !findSymbol(view, symbolId)) return null;
  if (host !== null && symbolDependsOn(view, symbolId, host)) return { refused: 'cycle' };
  const content = frameContentAt(view, target.layer, frame);
  const e = content?.elements[target.index];
  if (!content || !e?.instance) return null;
  const swapped: FrameElement = { ...e, instance: { ...e.instance, symbolId } };
  const elements = content.elements.map((x, i) => (i === target.index ? swapped : x));
  return resolveInstances(setFrameContent(view, target.layer, frame, { shape: content.shape, elements }));
}

/** A lista da janela do Swap: todos os símbolos em ordem crescente, o atual marcado. */
export function swapDialogItems(doc: Doc, current: string): { id: string; name: string; kind: SymbolKind; current: boolean }[] {
  return ascending(libraryOf(doc)).map((i) => ({ id: i.id, name: i.name, kind: symbolKindOf(i), current: i.id === current }));
}


// ---- Duplicate Symbol ----

type DuplicateRefused = { refused: 'empty' | 'taken' };

/**
 * Modify > Symbol > Duplicate Symbol. (OK da janela): a cópia do símbolo da instância alvo (o mesmo tipo, a pasta dele, `duplicateSymbol`) e a instância
 * passa a mostrar a cópia, com matriz, ponto, Looping, Color Effect e tipo como estavam (swapSymbol). 'empty' (o original avisa também com o nome vazio) e 'taken' recusam;
 * null se o símbolo do alvo não existe. A seleção do App não muda (o índice do elemento é o mesmo). Não muta nada.
 */
export function duplicateAndSwap(view: Doc, frame: number, target: SwapTarget, name: string, now?: number): { doc: Doc; id: string } | DuplicateRefused | null {
  const original = findSymbol(view, target.symbolId);
  if (!original) return null;
  const made = duplicateSymbol(view, original.id, { name, type: symbolKindOf(original) }, now);
  if (!made || 'refused' in made) return made;
  // A cópia tem o conteúdo do original: não abre ciclo que o original não abria.
  const swapped = swapSymbol(made.doc, frame, target, made.id, null);
  return { doc: swapped && !('refused' in swapped) ? swapped : made.doc, id: made.id };
}

/** O botão Duplicate Symbol... da janela Swap Symbol: a cópia de `source` (o tipo e a pasta dele), sobre o documento pendente da Swap. Nada vai para a instância. */
export function duplicateForSwap(doc: Doc, source: string, name: string, now?: number): { doc: Doc; id: string } | DuplicateRefused | null {
  const item = findSymbol(doc, source);
  return item ? duplicateSymbol(doc, source, { name, type: symbolKindOf(item) }, now) : null;
}

/**
 * O OK da janela Swap Symbol com as cópias feitas nela: `copies[i]` é o documento depois da cópia i (cada um a partir do anterior; `copies[0]` a partir de `base`).
 * Os passos, na ordem: um "Duplicate Library Item" por cópia (`before` = o documento anterior a ela) e, se o realçado `picked` não é o símbolo atual, o
 * "Swap Symbol" (`before` = o último). O Ctrl+Z desfaz só o Swap: as cópias ficam. null sem cópias e sem troca; `refused` se a troca fecha ciclo
 * (nada é gravado). `doc` é o documento final.
 */
export function planSwapWithCopies(
  base: Doc,
  copies: readonly Doc[],
  frame: number,
  target: SwapTarget,
  picked: string,
  host: string | null,
): { steps: readonly { action: StepAction; before: Doc }[]; doc: Doc } | { refused: 'cycle' } | null {
  const steps: { action: StepAction; before: Doc }[] = [];
  let last = base;
  for (const copy of copies) {
    steps.push({ action: 'library.duplicate', before: last });
    last = copy;
  }
  const swapped = swapSymbol(last, frame, target, picked, host);
  if (swapped && 'refused' in swapped) return swapped;
  if (swapped) steps.push({ action: 'symbol.swap', before: last });
  return steps.length === 0 ? null : { steps, doc: swapped ?? last };
}
