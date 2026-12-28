// Looping do Graphic: qual quadro do símbolo cada instância mostra, o conteúdo desse quadro (com aninhados), a vista do palco num quadro
// (`stageShownDoc`), o First que o F6 grava e a caixa do W/H. Regra do original conferida.
// Tudo é DERIVADO: o conteúdo guardado de uma instância continua sendo o quadro 1 do símbolo (resolveInstances) e nada daqui volta para o
// documento. Código puro e imutável; os memos são WeakMap por objetos imutáveis.
// Não pode ser importado por document.ts, symbol.ts, group.ts, shapeTween.ts nem classicTween.ts (ciclo).

import { classicFrameAt, localPivot, type Middle } from './classicTween';
import {
  classicOptionsOf,
  isBlankKeyframe,
  keyframeAt,
  timelineFrameCount,
  type Doc,
  type FrameContent,
  type FrameElement,
  type InstanceRef,
  type Keyframe,
  type Layer,
  type LoopMode,
  type SymbolItem,
  type Timeline,
} from './document';
import type { Box } from './geometry';
import { groupBounds, markLoopBlank } from './group';
import { isFolder } from './layers';
import { guideLayerOf } from './guidePath';
import { shownFrameAt, tweenedShapeAt, type TweenFrame } from './shapeTween';
import { instanceContentOf, symbolContent } from './symbol';
import { emptyShape } from './shape';

/** A mesma lista para um documento sem Library: os memos são pela identidade dela. */
export const NO_SYMBOLS: readonly SymbolItem[] = [];

/** A lista Options, na ordem do original. */
export const LOOP_OPTIONS: readonly { readonly mode: LoopMode; readonly label: 'Loop' | 'Play Once' | 'Single Frame' }[] = [
  { mode: 'loop', label: 'Loop' },
  { mode: 'playOnce', label: 'Play Once' },
  { mode: 'singleFrame', label: 'Single Frame' },
];
export const loopModeOf = (ref: InstanceRef): LoopMode => ref.loop ?? 'loop';
export const firstFrameOf = (ref: InstanceRef): number => ref.firstFrame ?? 0;

/** N: quadros da Timeline do símbolo (a camada mais longa; pastas não contam), no mínimo 1. */
export function symbolFrameCount(item: SymbolItem): number {
  return Math.max(1, timelineFrameCount(item.timeline));
}

/**
 * O quadro do símbolo (a partir de 0) que a instância mostra `time` quadros depois do começo do keyframe dela. Graphic: Loop (f + time) mod N,
 * Play Once min(f + time, N − 1), Single Frame f (null se f ≥ N). Movie Clip e Button: 0. Vale o tipo da INSTÂNCIA, não o do símbolo.
 */
export function shownSymbolFrame(ref: InstanceRef, frames: number, time: number): number | null {
  if (ref.type !== 'graphic') return 0;
  const f = firstFrameOf(ref);
  const mode = loopModeOf(ref);
  if (mode === 'singleFrame') return f < frames ? f : null;
  if (mode === 'playOnce') return Math.min(f + time, frames - 1);
  return (f + time) % frames;
}

// ---- Memos ----

type LibKey = readonly SymbolItem[];
/** Um memo por Library (a identidade do array), depois pelo objeto imutável. */
const perLibrary = <K extends object, V>(): ((library: LibKey, key: K) => Map<string, V>) => {
  const byLib = new WeakMap<LibKey, WeakMap<K, Map<string, V>>>();
  return (library, key) => {
    let inner = byLib.get(library);
    if (!inner) byLib.set(library, (inner = new WeakMap()));
    let m = inner.get(key);
    if (!m) inner.set(key, (m = new Map()));
    return m;
  };
};

const hasContent = (c: FrameContent): boolean => c.shape.edges.length > 0 || c.elements.length > 0;
const findItem = (library: LibKey, id: string): SymbolItem | undefined => library.find((i) => i.id === id);

const frameMemo = perLibrary<Timeline, FrameContent>();

/** Algum quadro do símbolo tem desenho (o quadro vazio de um símbolo assim não desenha nada; símbolo sem desenho algum continua com o circulinho). */
function symbolDrawsSomewhere(item: SymbolItem): boolean {
  return item.timeline.layers.some((l) => !isFolder(l) && l.keyframes.some((k) => !isBlankKeyframe(k)));
}

/**
 * O que a camada do símbolo mostra no quadro `index`, como uma camada da cena mostraria: o keyframe nele (com cada instância de dentro no quadro dela,
 * time = index − começo do keyframe), o quadro interpolado de um Classic Tween (com Ease e guia) ou de um Shape Tween; o tween quebrado fica na partida.
 * null = pasta ou sem keyframe. Não usa shownLayerAt: o memo dele guarda uma cópia da camada por quadro, quadros vezes keyframes de memória.
 */
function symbolLayerContent(item: SymbolItem, i: number, index: number, library: readonly SymbolItem[]): FrameContent | null {
  const layer = item.timeline.layers[i]!;
  const k = isFolder(layer) ? undefined : keyframeAt(layer, index);
  if (!k) return null;
  if (index > k.start && k.tween === 'shape') {
    const shape = tweenedShapeAt(layer, index);
    if (shape) return { shape, elements: [] };
  }
  const elements = loopElements(k.elements, index - k.start, library);
  const own = elements === k.elements ? k : { shape: k.shape, elements };
  if (index === k.start || k.tween !== 'classic') return own;
  // Só os dois keyframes que contam, o de chegada com os de dentro no quadro 0 dele.
  const next = layer.keyframes[layer.keyframes.indexOf(k) + 1];
  const view: Layer = { ...layer, keyframes: next ? [loopKeyframe(k, index - k.start, library), loopKeyframe(next, 0, library)] : [loopKeyframe(k, index - k.start, library)] };
  return classicFrameAt(view, index, guideLayerOf(item.timeline, i))!.shown;
}

/**
 * O conteúdo do quadro `index` do símbolo, na regra do symbolContent (uma camada com conteúdo → o do keyframe dela, os mesmos objetos; duas ou mais → um
 * grupo comum por camada, de baixo para cima, a Mask e as mascaradas dela num grupo `masking` só (instanceContentOf); camada sem conteúdo em `index` ou pasta não entra), cada
 * camada como symbolLayerContent. Só para desenhar e medir, nunca para gravar (a forma do Shape Tween não é fundida). Quadro 0 sem nada mudando →
 * symbolContent(item), o mesmo objeto.
 */
export function symbolFrameContent(item: SymbolItem, index: number, library: readonly SymbolItem[]): FrameContent {
  const memo = frameMemo(library, item.timeline);
  const key = String(index);
  const cached = memo.get(key);
  if (cached) return cached;
  let changed = false;
  const contents = item.timeline.layers.map((layer, i): FrameContent | null => {
    const shown = symbolLayerContent(item, i, index, library);
    if (!shown || !hasContent(shown)) return null;
    const k = keyframeAt(layer, index)!;
    if (shown.shape !== k.shape || shown.elements !== k.elements) changed = true;
    return { shape: shown.shape, elements: shown.elements };
  });
  // A Mask e as mascaradas do quadro entram num grupo `masking` só, como no symbolContent.
  const content = index === 0 && !changed ? symbolContent(item) : instanceContentOf(item.timeline, contents);
  memo.set(key, content);
  return content;
}

const sameContent = (e: FrameElement, c: FrameContent): boolean => e.shape === c.shape && e.elements.length === c.elements.length && e.elements.every((x, i) => x === c.elements[i]);

/** A instância `e` mostrando o quadro `index` do símbolo; o ponto de transformação é o guardado (não anda com o quadro). */
function showFrame(e: FrameElement, item: SymbolItem, index: number | null, library: LibKey): FrameElement {
  const blank = (): FrameElement => markLoopBlank({ ...e, shape: emptyShape(), elements: [], pivot: e.pivot ?? localPivot(e) });
  if (index === null) return blank();
  const content = symbolFrameContent(item, index, library);
  if (!hasContent(content)) return symbolDrawsSomewhere(item) ? blank() : e;
  if (sameContent(e, content)) return e;
  return { ...e, shape: content.shape, elements: [...content.elements], pivot: e.pivot ?? localPivot(e) };
}

const elementMemo = perLibrary<FrameElement, FrameElement>();

/**
 * O elemento como aparece `time` quadros depois do começo do keyframe. Instância: o quadro de symbolFrameContent; igual ao guardado → o próprio `e`;
 * nada a mostrar → elemento sem conteúdo marcado com markLoopBlank. Vídeo: a posição `videoTime` no keyframe (um quadro do vídeo por quadro do
 * documento; 0 devolve `e`). Grupo comum ou Drawing Object: os de dentro com os mesmos tempos; nada mudou → `e`. Símbolo que não existe → `e`. Não muta.
 */
export function loopElement(e: FrameElement, time: number, library: readonly SymbolItem[], videoTime: number = time): FrameElement {
  const memo = elementMemo(library, e);
  const key = timeKey(time, videoTime);
  const cached = memo.get(key);
  if (cached) return cached;
  let out: FrameElement = e;
  if (e.video) {
    if (videoTime > 0) out = { ...e, video: { ...e.video, at: videoTime } };
  } else if (e.instance) {
    const item = findItem(library, e.instance.symbolId);
    if (item) out = showFrame(e, item, shownSymbolFrame(e.instance, symbolFrameCount(item), time), library);
  } else if (e.elements.length > 0) {
    const children = loopElements(e.elements, time, library, videoTime);
    if (children !== e.elements) out = { ...e, elements: [...children] };
  }
  memo.set(key, out);
  return out;
}

const timeKey = (time: number, videoTime: number): string => (time === videoTime ? String(time) : `${time}:${videoTime}`);

/** loopElement em cada um; o mesmo array quando nenhum muda. */
export function loopElements(list: readonly FrameElement[], time: number, library: readonly SymbolItem[], videoTime: number = time): readonly FrameElement[] {
  let changed = false;
  const out = list.map((e) => {
    const r = loopElement(e, time, library, videoTime);
    if (r !== e) changed = true;
    return r;
  });
  return changed ? out : list;
}

const keyframeMemo = perLibrary<Keyframe, Keyframe>();

/** O keyframe com loopElements(k.elements, time, videoTime); `shape` é o mesmo objeto; nada mudou → `k`. */
export function loopKeyframe(k: Keyframe, time: number, library: readonly SymbolItem[], videoTime: number = time): Keyframe {
  const memo = keyframeMemo(library, k);
  const key = timeKey(time, videoTime);
  const cached = memo.get(key);
  if (cached) return cached;
  const elements = loopElements(k.elements, time, library, videoTime);
  const out = elements === k.elements ? k : { ...k, elements: [...elements] };
  memo.set(key, out);
  return out;
}

// ---- Button ----

/** Estado de um Button no palco (Enable Simple Buttons) e o quadro de cada um: Up 0, Over 1, Down 2, Hit 3, cada um preso em N − 1 (o último que existe). */
export type ButtonState = 'up' | 'over' | 'down' | 'hit';
const STATE_INDEX: Readonly<Record<ButtonState, number>> = { up: 0, over: 1, down: 2, hit: 3 };
export function buttonStateFrame(state: ButtonState, frames: number): number {
  return Math.min(STATE_INDEX[state], Math.max(0, frames - 1));
}
/** O elemento com o conteúdo do estado, com o pivot fixo; o mesmo `e` se for o guardado. */
export function buttonStateElement(e: FrameElement, state: ButtonState, library: readonly SymbolItem[]): FrameElement {
  const item = e.instance && findItem(library, e.instance.symbolId);
  if (!item) return e;
  return showFrame(e, item, buttonStateFrame(state, symbolFrameCount(item)), library);
}
/** O botão sob o mouse e o estado que ele mostra (o StageArea guarda; ButtonTarget é de button.ts). */
export interface ButtonPress {
  readonly layer: number;
  readonly index: number;
  readonly state: 'over' | 'down';
}

// ---- A vista do palco ----

const layerMemo = perLibrary<Layer, Layer>();

/** A camada com o keyframe de `frame` trocado pelo do Looping (e, no meio de um Classic Tween, também o de chegada); `button` troca um elemento do keyframe. */
function viewLayer(layer: Layer, frame: number, library: LibKey, at: number, button?: { index: number; state: 'over' | 'down' }): Layer {
  const k = keyframeAt(layer, frame);
  if (!k) return layer;
  // O vídeo do keyframe do cursor mostra o quadro do cursor, também quando o onion pede outro `at`.
  let nk = loopKeyframe(k, at - k.start, library, frame - k.start);
  if (button) {
    const target = nk.elements[button.index];
    if (target) {
      const shown = buttonStateElement(target, button.state, library);
      if (shown !== target) nk = { ...nk, elements: nk.elements.map((e, i) => (i === button.index ? shown : e)) };
    }
  }
  let next: Keyframe | undefined;
  let nn: Keyframe | undefined;
  if (k.tween === 'classic' && frame > k.start) {
    next = layer.keyframes[layer.keyframes.indexOf(k) + 1];
    nn = next && loopKeyframe(next, 0, library);
  }
  if (nk === k && nn === next) return layer;
  return { ...layer, keyframes: layer.keyframes.map((x) => (x === k ? nk : x === next ? nn! : x)) };
}

/**
 * O que a camada mostra no quadro, com o Looping: a camada com o keyframe de `frame` trocado por loopKeyframe(k, at − k.start) — e, no meio de um
 * Classic Tween, também o de chegada — passada a shownFrameAt. `at` (padrão `frame`) é o quadro cujo tempo o keyframe usa (o onion pede o primeiro
 * quadro dele no intervalo). Shape Tween e além do fim: como shownFrameAt.
 */
export function shownLayerAt(layer: Layer, frame: number, library: readonly SymbolItem[], at: number = frame, guide?: Layer): FrameContent | TweenFrame | null {
  const memo = layerMemo(library, layer);
  const key = `${frame}:${at}`;
  let view = memo.get(key);
  if (!view) memo.set(key, (view = viewLayer(layer, frame, library, at)));
  return shownFrameAt(view, frame, guide);
}

/** O quadro do meio de um Classic Tween como shownLayerAt o vê (Looping aplicado), com os elementos e a transformação de cor exata; undefined fora dele. */
export function classicMiddleAt(layer: Layer, frame: number, library: readonly SymbolItem[], guide?: Layer): Middle | undefined {
  const memo = layerMemo(library, layer);
  const key = `${frame}:${frame}`;
  let view = memo.get(key);
  if (!view) memo.set(key, (view = viewLayer(layer, frame, library, frame)));
  return classicFrameAt(view, frame, guide);
}

export interface ShownOptions {
  /** Por índice de camada da Timeline 0: o `at` do keyframe atual dela (OnionLayer.currentAt). Ausente = `frame`. */
  readonly at?: ReadonlyMap<number, number>;
  /** Enable Simple Buttons: o elemento [layer][index] do keyframe de `frame` mostra o estado (buttonStateElement). */
  readonly button?: ButtonPress | null;
  /**
   * Edit Multiple Frames: cada keyframe que toca o intervalo, menos o de `frame` (que segue `at`), mostra o Graphic no quadro do símbolo do
   * primeiro quadro dele no intervalo e o vídeo no quadro mais perto de `frame`.
   */
  readonly range?: { readonly start: number; readonly end: number };
}

/** O primeiro quadro de `k` dentro do intervalo (o começo dele, se começa nele). */
export function firstRangeFrame(k: Keyframe, range: { readonly start: number; readonly end: number }): number {
  return Math.max(k.start, Math.min(range.start, k.start + k.duration - 1));
}

/** A camada com cada keyframe do intervalo (menos o do cursor, que o viewLayer já trata) como ShownOptions.range pede. */
function rangeLayer(layer: Layer, frame: number, range: { readonly start: number; readonly end: number }, library: readonly SymbolItem[]): Layer {
  let changed = false;
  const keyframes = layer.keyframes.map((k) => {
    const last = k.start + k.duration - 1;
    if (last < range.start || k.start > range.end || (frame >= k.start && frame <= last)) return k;
    const near = Math.max(Math.max(k.start, range.start), Math.min(frame, Math.min(last, range.end)));
    const next = loopKeyframe(k, firstRangeFrame(k, range) - k.start, library, near - k.start);
    if (next !== k) changed = true;
    return next;
  });
  return changed ? { ...layer, keyframes } : layer;
}

const docMemo = new WeakMap<Doc, Map<string, Doc>>();

/**
 * O documento como o palco o mostra no quadro `frame`: na Timeline 0, cada camada com a troca de shownLayerAt e o botão de `opts.button`. SÓ PARA LER:
 * o desenho solto (`shape`) de cada keyframe é o mesmo objeto do `doc`, os elementos ficam nos mesmos índices e com os mesmos campos da instância.
 * Nada a trocar → o próprio `doc`. Nada que devolve documento ou conteúdo para gravar recebe esta vista.
 */
export function stageShownDoc(doc: Doc, frame: number, opts: ShownOptions = {}): Doc {
  const library = doc.library ?? NO_SYMBOLS;
  const t = doc.timelines[0];
  if (!t) return doc;
  const press = opts.button ?? null;
  const key = `${frame}|${opts.at ? [...opts.at].map(([l, a]) => `${l}=${a}`).join(',') : ''}|${press ? `${press.layer}.${press.index}.${press.state}` : ''}|${opts.range ? `${opts.range.start}-${opts.range.end}` : ''}`;
  let memo = docMemo.get(doc);
  if (!memo) docMemo.set(doc, (memo = new Map()));
  const hit = memo.get(key);
  if (hit) return hit;
  let changed = false;
  const layers = t.layers.map((layer, i) => {
    if (isFolder(layer)) return layer;
    const button = press && press.layer === i ? { index: press.index, state: press.state } : undefined;
    const viewed = viewLayer(layer, frame, library, opts.at?.get(i) ?? frame, button);
    const next = opts.range ? rangeLayer(viewed, frame, opts.range, library) : viewed;
    if (next !== layer) changed = true;
    return next;
  });
  const out = changed ? { ...doc, timelines: [{ ...t, layers }, ...doc.timelines.slice(1)] } : doc;
  if (memo.size >= 24) memo.clear();
  memo.set(key, out);
  return out;
}

// ---- F6 ----

const MAX_FIRST = 2147483646;

/**
 * O elemento que o F6 grava `offset` quadros depois do começo do keyframe de `e` (offset ≥ 1). Graphic: firstFrame' = Loop (f + o) mod N, Play Once
 * min(f + o, N − 1), Single Frame f; com `sync` (meio de Classic Tween com Sync): f + o, Single Frame f. firstFrame' 0 tira a chave; preso em
 * 2147483646. Movie Clip e Button: `e`. Grupo comum: os de dentro (decisão 7). O conteúdo guardado não muda. Mesmo `e` sem mudança.
 */
export function continueLooping(e: FrameElement, offset: number, library: readonly SymbolItem[], sync = false): FrameElement {
  if (e.instance) {
    const ref = e.instance;
    if (ref.type !== 'graphic') return e;
    const item = findItem(library, ref.symbolId);
    if (!item) return e;
    const n = symbolFrameCount(item);
    const f = firstFrameOf(ref);
    const mode = loopModeOf(ref);
    let first: number;
    if (mode === 'singleFrame') first = f;
    else if (sync) first = f + offset;
    else first = mode === 'playOnce' ? Math.min(f + offset, n - 1) : (f + offset) % n;
    first = Math.min(first, MAX_FIRST);
    if (first === f) return e;
    const { firstFrame: _old, ...rest } = ref;
    return { ...e, instance: first > 0 ? { ...rest, firstFrame: first } : rest };
  }
  if (e.elements.length === 0) return e;
  let changed = false;
  const children = e.elements.map((c) => {
    const r = continueLooping(c, offset, library, sync);
    if (r !== c) changed = true;
    return r;
  });
  return changed ? { ...e, elements: children } : e;
}

// ---- Caixa do W/H ----

const sizeMemo = perLibrary<FrameElement, Box | null>();

const union = (a: Box | null, b: Box | null): Box | null =>
  a && b ? { minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) } : (a ?? b);

/**
 * A caixa do W/H do Properties de uma instância, no nível de fora: Graphic em Loop ou Play Once → a união das caixas de todos os quadros do símbolo;
 * Single Frame → a do quadro f (null além do fim ou vazio); Movie Clip e Button → groupBounds(e) (o quadro 1). null se não é instância.
 */
export function instanceSizeBox(e: FrameElement, library: readonly SymbolItem[]): Box | null {
  if (!e.instance) return null;
  const memo = sizeMemo(library, e);
  if (memo.has('box')) return memo.get('box')!;
  let box: Box | null;
  const item = findItem(library, e.instance.symbolId);
  if (e.instance.type !== 'graphic' || !item) box = groupBounds(e);
  else if (loopModeOf(e.instance) === 'singleFrame') {
    const f = firstFrameOf(e.instance);
    box = f < symbolFrameCount(item) ? groupBounds(showFrame(e, item, f, library)) : null;
  } else {
    box = null;
    for (let i = 0; i < symbolFrameCount(item); i++) box = union(box, groupBounds(showFrame(e, item, i, library)));
  }
  memo.set('box', box);
  return box;
}

// ---- Synchronize Symbols ----

/**
 * Synchronize Symbols numa camada, nos keyframes `from` até `to` (índices em `layer.keyframes`, o 1º e o último trecho tocados): para cada par de keyframes
 * seguidos (j, j + 1) dentro do intervalo, em ordem, quando o de partida tem Classic Tween (sem Sync, que já continua a sequência: diferença aceita 3) e o
 * elemento de baixo (`elements[0]`, o que o tween usa) dos dois é uma instância Graphic do MESMO símbolo, nenhuma em Single Frame, a chegada recebe
 * `firstFrame = (First da partida + duração da partida) mod N` (também com Play Once na partida). A chegada já atualizada serve de partida ao
 * par seguinte (cadeia 0, 2, 4). Nada mais muda: Looping, símbolo, matriz, tipo e opções do tween. First 0 tira a chave. O mesmo `layer` se nada muda.
 */
export function synchronizeLayer(layer: Layer, from: number, to: number, library: readonly SymbolItem[]): Layer {
  let keyframes = layer.keyframes;
  for (let j = Math.max(0, from); j < to; j++) {
    const start = keyframes[j];
    const arrival = keyframes[j + 1];
    if (!start || !arrival || start.tween !== 'classic' || classicOptionsOf(start).sync) continue;
    const [a, b] = [start.elements[0], arrival.elements[0]];
    const [ra, rb] = [a?.instance, b?.instance];
    if (!a || !b || !ra || !rb || ra.type !== 'graphic' || rb.type !== 'graphic' || ra.symbolId !== rb.symbolId) continue;
    if (loopModeOf(ra) === 'singleFrame' || loopModeOf(rb) === 'singleFrame') continue;
    const item = findItem(library, ra.symbolId);
    if (!item) continue;
    const first = Math.min((firstFrameOf(ra) + start.duration) % symbolFrameCount(item), MAX_FIRST);
    if (first === firstFrameOf(rb)) continue;
    const { firstFrame: _old, ...rest } = rb;
    const synced: FrameElement = { ...b, instance: first > 0 ? { ...rest, firstFrame: first } : rest };
    keyframes = keyframes.map((k, i) => (i === j + 1 ? { ...k, elements: k.elements.map((e, x) => (x === 0 ? synced : e)) } : k));
  }
  return keyframes === layer.keyframes ? layer : { ...layer, keyframes };
}
