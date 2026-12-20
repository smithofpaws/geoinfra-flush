// Os comandos dos tweens na Timeline: Insert > Shape Tween, Classic Tween, Create Shape Tween, Create Classic Tween e Remove Tween, os campos
// do Properties (Ease, Blend, Rotate, voltas, Scale, Sync, Snap e o Custom Ease), a habilitação dos itens, o que o Insert mostra, o keyframe do arraste
// Comportamento como o original e
// Código puro e imutável. Importa frames.ts e shapeTween.ts; não importa
// valores de frameClipboard.ts (ele é que importa este módulo), para não haver ciclo.

import {
  classicOptionsOf,
  FACTORY_CLASSIC,
  isBlankKeyframe,
  keyframeAt,
  layerFrameCount,
  tweenPartOf,
  withTweenPart,
  type ClassicRotate,
  type ClassicTweenOptions,
  type CustomEase,
  type Doc,
  type Keyframe,
  type ShapeBlend,
  type Timeline,
  type TweenPart,
} from './document';
import { EASE_MAX, EASE_MIN } from './ease';
import { classicFrameAt } from './classicTween';
import type { Filter } from './filters';
import { alignFilterLists } from './filters';
import {
  applyFrames,
  convertToKeyframes,
  entriesOf,
  framePanelShown,
  ordinary,
  releaseForFrames,
  withLayers,
  type CellSelection,
  type FrameSpan,
  type FramesResult,
  type FramesStageState,
} from './frames';
import { placeFrameSelection, selectAllContent } from './group';
import type { StepAction } from './historyPanel';
import type { PlacedSelection } from './selection';
import { tweenSources, tweenState } from './shapeTween';
import { convertToSymbol, suggestedSymbolName } from './symbol';

/** O que a seção TWEENING do Properties mostra: o primeiro trecho tocado com tween, pelo tipo dele. */
export type TweenField =
  | { readonly kind: 'shape'; readonly ease: number; readonly blend: ShapeBlend; readonly broken: boolean }
  | {
      readonly kind: 'classic';
      readonly ease: number;
      /** O Custom Ease está ligado: o campo Ease mostra "-". */
      readonly custom: boolean;
      readonly rotate: ClassicRotate;
      readonly times: number;
      readonly scale: boolean;
      readonly sync: boolean;
      readonly snap: boolean;
      /** Orient to path. */
      readonly orient: boolean;
      readonly broken: boolean;
      /** A duração do trecho (quadros do keyframe de partida até o anterior à chegada): os rótulos da janela do Custom Ease. */
      readonly duration: number;
      /** O Custom Ease ligado (a janela abre com ele); ausente = o de fábrica. */
      readonly customEase?: CustomEase;
    };

/** As faixas da linha que caem dentro da camada (quadro < `len`). */
const inside = (spans: readonly FrameSpan[], len: number): FrameSpan[] => spans.flatMap((s) => (s.start < len ? [{ start: s.start, end: Math.min(s.end, len) }] : []));

/** Um trecho tocado pelas células: a camada (índice em `timeline.layers`) e o keyframe (índice em `keyframes`). */
export interface Run {
  readonly layer: number;
  readonly index: number;
  readonly key: Keyframe;
}

/** Os trechos (camada, keyframe) que as células de dentro das camadas comuns tocam, da linha de cima para a de baixo e do quadro mais à esquerda. */
export function touchedRuns(t: Timeline, cells: CellSelection | null): Run[] {
  const out: Run[] = [];
  for (const [i, spans] of [...ordinary(t, entriesOf(t, cells))].sort((a, b) => a[0] - b[0])) {
    const l = t.layers[i]!;
    const clipped = inside(spans, layerFrameCount(l));
    l.keyframes.forEach((key, index) => {
      if (clipped.some((s) => s.start < key.start + key.duration && s.end > key.start)) out.push({ layer: i, index, key });
    });
  }
  return out;
}

/** Todos os trechos tocados (camadas comuns, dentro da camada) têm fonte (forma solta ou Drawing Object) e não têm tween; pelo menos um. */
export function shapeTweenEnabled(t: Timeline, cells: CellSelection | null): boolean {
  const runs = touchedRuns(t, cells);
  return runs.length > 0 && runs.every((r) => r.key.tween === 'none' && tweenSources(r.key).length > 0);
}

/** Create Classic Tween segue a regra do original (com só grupo habilita): trecho tocado e nenhum com tween. */
export function classicTweenEnabled(t: Timeline, cells: CellSelection | null): boolean {
  const runs = touchedRuns(t, cells);
  return runs.length > 0 && runs.every((r) => r.key.tween === 'none');
}

/** Algum trecho tocado tem tween (Shape ou Classic). */
export function removeTweenEnabled(t: Timeline, cells: CellSelection | null): boolean {
  return touchedRuns(t, cells).some((r) => r.key.tween !== 'none');
}

/** A seção TWEENING: o primeiro trecho tocado com tween (linha de cima, quadro mais à esquerda); null = sem a seção. */
export function tweenField(t: Timeline, cells: CellSelection | null): TweenField | null {
  if (!framePanelShown(t, cells)) return null;
  const run = touchedRuns(t, cells).find((r) => r.key.tween !== 'none');
  if (!run) return null;
  const broken = tweenState(t.layers[run.layer]!, run.index) === 'broken';
  if (run.key.tween === 'classic') {
    const o = classicOptionsOf(run.key);
    return { kind: 'classic', ease: run.key.ease ?? 0, custom: !!o.customEase, rotate: o.rotate, times: o.times, scale: o.scale, sync: o.sync, snap: o.snap, orient: !!o.orient, broken, duration: run.key.duration, ...(o.customEase ? { customEase: o.customEase } : {}) };
  }
  return { kind: 'shape', ease: run.key.ease ?? 0, blend: run.key.blend ?? 'distributive', broken };
}

/** Troca os keyframes tocados por `f(k)`; a mesma lista de camadas se nada mudou. */
export function mapRuns(t: Timeline, runs: readonly Run[], f: (k: Keyframe) => Keyframe): Timeline {
  const byLayer = new Map<number, Map<number, Keyframe>>();
  for (const r of runs) {
    const m = byLayer.get(r.layer) ?? new Map<number, Keyframe>();
    m.set(r.index, f(r.key));
    byLayer.set(r.layer, m);
  }
  const changed = new Map<number, (typeof t.layers)[number]>();
  for (const [i, m] of byLayer) {
    const l = t.layers[i]!;
    changed.set(i, { ...l, keyframes: l.keyframes.map((k, idx) => m.get(idx) ?? k) });
  }
  return withLayers(t, changed);
}

/** Insert > Shape Tween e Create Shape Tween: tween 'shape' (Ease 0, Distributive) em cada trecho tocado. Stage 'content'; células e cursor iguais. null se desabilitado. */
export function createShapeTween(t: Timeline, cells: CellSelection | null, cursor: number): FramesResult | null {
  if (!shapeTweenEnabled(t, cells)) return null;
  return { timeline: mapRuns(t, touchedRuns(t, cells), (k) => withTweenPart(k, { tween: 'shape' })), cells, frame: cursor, stage: 'content' };
}

/** Remove Tween: sem tween (e sem Ease, Blend nem opções do Classic) em cada trecho tocado com tween. Stage 'content'. null se nenhum tem. */
export function removeTween(t: Timeline, cells: CellSelection | null, cursor: number): FramesResult | null {
  const runs = touchedRuns(t, cells).filter((r) => r.key.tween !== 'none');
  if (runs.length === 0) return null;
  return { timeline: mapRuns(t, runs, (k) => withTweenPart(k, null)), cells, frame: cursor, stage: 'content' };
}

// ---- Classic Tween: o comando e a conversão em "Tween N" ----

/** O keyframe não precisa de conversão: vazio ou exatamente uma instância (e nada mais). */
const needsSymbol = (k: Keyframe): boolean => !isBlankKeyframe(k) && !(k.shape.edges.length === 0 && k.elements.length === 1 && !!k.elements[0]!.instance);

/**
 * Em cada trecho tocado em que a partida e a chegada têm uma instância Movie Clip/Button como elemento 0, as duas listas de filtros
 * passam a ter o mesmo tamanho, alinhadas pelos nomes (alignFilterLists). Sem chave `filters` quando a lista fica vazia.
 */
function alignRunFilters(t: Timeline, runs: readonly Run[]): Timeline {
  let out = t;
  for (const r of runs) {
    const layer = out.layers[r.layer]!;
    const a = layer.keyframes[r.index];
    const b = layer.keyframes[r.index + 1];
    const ia = a?.elements[0]?.instance;
    const ib = b?.elements[0]?.instance;
    if (!a || !b || !ia || !ib || ia.type === 'graphic' || ib.type === 'graphic') continue;
    const aligned = alignFilterLists(ia.filters ?? [], ib.filters ?? []);
    const withList = (k: Keyframe, list: readonly Filter[]): Keyframe => {
      const el = k.elements[0]!;
      const { filters: _f, ...rest } = el.instance!;
      return { ...k, elements: k.elements.map((e, i) => (i === 0 ? { ...el, instance: list.length ? { ...rest, filters: list } : rest } : e)) };
    };
    if (aligned.start === (ia.filters ?? []) && aligned.end === (ib.filters ?? [])) continue;
    const keyframes = layer.keyframes.map((k, i) => (i === r.index ? withList(a, aligned.start) : i === r.index + 1 ? withList(b, aligned.end) : k));
    out = { ...out, layers: out.layers.map((l, i) => (i === r.layer ? { ...l, keyframes } : l)) };
  }
  return out;
}

/**
 * Insert > Classic Tween e Create Classic Tween: tween 'classic' de fábrica (Ease 0, Auto × 0, Scale, Sync e Snap) em cada trecho tocado. Antes, em cada
 * trecho, o keyframe de partida e o de chegada que não são vazios nem uma instância só viram, cada um, um gráfico novo "Tween N" com uma instância dele no
 * lugar (todo o conteúdo do keyframe, registro e ponto de transformação no centro da caixa sem traço; em camada travada ou escondida também; um keyframe que
 * é chegada de um trecho e partida de outro converte uma vez). `doc` é o documento com a Library nova e `result.timeline` a Timeline dele. null se
 * desabilitado. Stage 'content'. `now` (segundos) é o Date Modified dos símbolos.
 */
export function createClassicTween(doc: Doc, cells: CellSelection | null, cursor: number, now?: number): { doc: Doc; result: FramesResult } | null {
  const t0 = doc.timelines[0]!;
  if (!classicTweenEnabled(t0, cells)) return null;
  const toConvert: { layer: number; start: number }[] = [];
  for (const r of touchedRuns(t0, cells)) {
    const l = t0.layers[r.layer]!;
    for (const k of [l.keyframes[r.index]!, l.keyframes[r.index + 1]]) {
      if (k && needsSymbol(k) && !toConvert.some((c) => c.layer === r.layer && c.start === k.start)) toConvert.push({ layer: r.layer, start: k.start });
    }
  }
  let next = doc;
  for (const c of toConvert) {
    const key = next.timelines[0]!.layers[c.layer]!.keyframes.find((k) => k.start === c.start)!;
    const all = selectAllContent({ shape: key.shape, elements: key.elements });
    if (!all) continue;
    const sel: PlacedSelection = placeFrameSelection({ layer: c.layer, frame: c.start }, all);
    const name = suggestedSymbolName(next.library ?? [], next.libraryFolders ?? [], 'Tween');
    const out = convertToSymbol(next, sel, { name, type: 'graphic', registration: 'c' }, now);
    if (out) next = out.doc;
  }
  const t1 = next.timelines[0]!;
  const runs = touchedRuns(t1, cells);
  const timeline = alignRunFilters(mapRuns(t1, runs, (k) => withTweenPart(k, { tween: 'classic' })), runs);
  return { doc: { ...next, timelines: [timeline, ...next.timelines.slice(1)] }, result: { timeline, cells, frame: cursor, stage: 'content' } };
}

// ---- Campos do Properties ----

export type TweenEdit =
  | { readonly kind: 'ease'; readonly value: number }
  | { readonly kind: 'blend'; readonly blend: ShapeBlend }
  | { readonly kind: 'rotate'; readonly rotate: ClassicRotate }
  | { readonly kind: 'times'; readonly value: number }
  | { readonly kind: 'scale' | 'sync' | 'snap' | 'orient'; readonly on: boolean }
  | { readonly kind: 'customEase'; readonly ease: CustomEase };

export const clampEase = (v: number): number => Math.max(EASE_MIN, Math.min(EASE_MAX, v));

const TIMES_MAX = 999;
const clampTimes = (v: number): number => Math.max(0, Math.min(TIMES_MAX, v));

/** O keyframe com a edição, ou o próprio `k` se o campo não é dele ou nada muda (`always`: o Custom Ease sempre grava). */
function edited(k: Keyframe, edit: TweenEdit): Keyframe | null {
  const part = tweenPartOf(k);
  let next: TweenPart | null = null;
  if (edit.kind === 'ease') {
    const classic = k.tween === 'classic' ? classicOptionsOf(k) : null;
    const { customEase: _c, ...rest } = classic ?? FACTORY_CLASSIC;
    // Mudar o Ease com Custom Ease ligado o desliga (nc); o mesmo valor sem Custom Ease não muda nada (a comparação no fim).
    next = { ...part, ease: clampEase(edit.value), ...(classic ? { classic: rest } : {}) };
  } else if (edit.kind === 'blend') {
    if (k.tween !== 'shape') return null;
    const { blend: _b, ...noBlend } = part;
    next = { ...noBlend, ...(edit.blend === 'angular' ? { blend: 'angular' as const } : {}) };
  } else if (k.tween !== 'classic') return null;
  else {
    const o = classicOptionsOf(k);
    let classic: ClassicTweenOptions = o;
    if (edit.kind === 'rotate') {
      const times = edit.rotate === 'cw' || edit.rotate === 'ccw' ? (o.times === 0 && (o.rotate === 'auto' || o.rotate === 'none') ? 1 : o.times) : 0;
      classic = { ...o, rotate: edit.rotate, times };
    } else if (edit.kind === 'times') {
      if (o.rotate !== 'cw' && o.rotate !== 'ccw') return null;
      classic = { ...o, times: clampTimes(Math.trunc(edit.value)) };
    } else if (edit.kind === 'customEase') classic = { ...o, customEase: edit.ease };
    else if (edit.kind === 'orient') {
      // A chave só existe ligada (nunca orient: false).
      const { orient: _o, ...rest } = o;
      classic = edit.on ? { ...rest, orient: true } : rest;
    } else classic = { ...o, [edit.kind]: edit.on };
    next = { ...part, classic };
  }
  const out = withTweenPart(k, next);
  return edit.kind !== 'customEase' && JSON.stringify(tweenPartOf(out)) === JSON.stringify(part) ? null : out;
}

/**
 * Aplica a edição a cada trecho tocado que tem o campo (Ease: todo tween, e desliga o Custom Ease; Blend: Shape; o resto: Classic). Rotate: CW/CCW com 0
 * voltas → 1 (vindo de None ou Auto), None/Auto → 0. null se nenhum trecho tem o campo ou nada mudou (mesmo valor não grava),
 * menos o 'customEase', cujo OK sempre grava. Stage 'keep'.
 */
export function editTween(t: Timeline, cells: CellSelection | null, cursor: number, edit: TweenEdit): FramesResult | null {
  const runs = touchedRuns(t, cells).filter((r) => edited(r.key, edit) !== null);
  if (runs.length === 0) return null;
  const timeline = mapRuns(t, runs, (k) => edited(k, edit)!);
  return { timeline, cells, frame: cursor, stage: 'keep' };
}

/** O texto do campo: parte inteira para o zero, texto sem número vale 0, preso a −100..100 (como o campo do Color Effect). */
export function parseEase(text: string): number {
  const n = Number(text.trim().replace(',', '.'));
  return clampEase(Number.isFinite(n) ? Math.trunc(n) : 0);
}

/** Arrastar o número: 1 por pixel de tela a partir do valor do aperto, preso. */
export function scrubEase(start: number, dx: number): number {
  return clampEase(start + Math.round(dx));
}

/** O campo de voltas: parte inteira para o zero, texto sem número vale 0, preso a 0..999. */
export function parseTimes(text: string): number {
  const n = Number(text.trim().replace(',', '.'));
  return clampTimes(Number.isFinite(n) ? Math.trunc(n) : 0);
}

/** Arrastar o número das voltas: 1 por pixel a partir do valor do aperto, preso. */
export function scrubTimes(start: number, dx: number): number {
  return clampTimes(start + Math.round(dx));
}

/** "out" com Ease > 0, "in" com Ease < 0, null com 0. */
export function easeLabel(ease: number): 'in' | 'out' | null {
  return ease > 0 ? 'out' : ease < 0 ? 'in' : null;
}

/**
 * O Shape Tween no trecho que contém `frame` da camada, sem conferir a fonte (como o setFrameProperty do original); null tira. É o passo 'tween' dos
 * roteiros (`['tween', n, ease?, blend?]`).
 */
export function setKeyframeTween(t: Timeline, layer: number, frame: number, tween: { ease?: number; blend?: ShapeBlend } | null): Timeline {
  const l = t.layers[layer];
  const key = l && keyframeAt(l, frame);
  if (!l || !key) return t;
  const next = withTweenPart(key, tween ? { tween: 'shape', ease: clampEase(tween.ease ?? 0), ...(tween.blend === 'angular' ? { blend: 'angular' as const } : {}) } : null);
  return withLayers(t, new Map([[layer, { ...l, keyframes: l.keyframes.map((k) => (k === key ? next : k)) }]]));
}

/**
 * O passo 'ctween' dos roteiros (`['ctween', n, opções?]`): Classic Tween no trecho que contém o quadro `frame` (a partir de 0) da camada,
 * pelo createClassicTween (com a conversão, como o createMotionTween do original) e depois as opções dadas.
 */
export function setClassicTween(doc: Doc, layer: number, frame: number, opts: Partial<ClassicTweenOptions> & { ease?: number } = {}): Doc {
  const l = doc.timelines[0]!.layers[layer];
  if (!l) return doc;
  const cells: CellSelection = { rows: { [l.id]: [{ start: frame, end: frame + 1 }] }, anchor: null, origin: 'timeline' };
  const made = createClassicTween(doc, cells, frame);
  if (!made) return doc;
  const { ease, ...classic } = opts;
  const t = made.doc.timelines[0]!;
  const layers = t.layers.map((ly, i) =>
    i === layer ? { ...ly, keyframes: ly.keyframes.map((k) => (k.start <= frame && frame < k.start + k.duration ? withTweenPart(k, { tween: 'classic', ...(ease ? { ease: clampEase(ease) } : {}), classic: { ...FACTORY_CLASSIC, ...classic } }) : k)) } : ly,
  );
  return { ...made.doc, timelines: [{ ...t, layers }, ...made.doc.timelines.slice(1)] };
}

/** As opções do passo 'ctween' (rotate como o original: 'clockwise' e 'counter-clockwise') como o setClassicTween as quer. */
export function classicStepOptions(o: { ease?: number; rotate?: string; times?: number; scale?: boolean; sync?: boolean; snap?: boolean; orient?: boolean } | undefined): Partial<ClassicTweenOptions> & { ease?: number } {
  const rotate: Record<string, ClassicRotate> = { none: 'none', auto: 'auto', clockwise: 'cw', 'counter-clockwise': 'ccw' };
  return {
    ...(o?.ease !== undefined ? { ease: o.ease } : {}),
    ...(o?.rotate !== undefined && rotate[o.rotate] ? { rotate: rotate[o.rotate]! } : {}),
    ...(o?.times !== undefined ? { times: o.times } : {}),
    ...(o?.scale !== undefined ? { scale: o.scale } : {}),
    ...(o?.sync !== undefined ? { sync: o.sync } : {}),
    ...(o?.snap !== undefined ? { snap: o.snap } : {}),
    ...(o?.orient ? { orient: true as const } : {}),
  };
}

/** O que o Insert mostra: Shape Tween e Classic Tween habilitados, Remove Tween visível (ele entra no lugar de Motion Tween só com tween no trecho). */
export function insertTweenMenu(t: Timeline, cells: CellSelection | null): { shapeTween: boolean; classicTween: boolean; removeTween: boolean } {
  return { shapeTween: shapeTweenEnabled(t, cells), classicTween: classicTweenEnabled(t, cells), removeTween: removeTweenEnabled(t, cells) };
}

export type TweenCommand = 'createShapeTween' | 'createClassicTween' | 'removeTween';

/**
 * Como planFrameLabel: o passo ('tween.create' | 'ctween.create' | 'tween.remove'), o estado solto (releaseForFrames) e o resultado; null = nada e sem
 * passo. 'createClassicTween': `released.doc` já traz a Library nova e o passo 'ctween.create' guarda os símbolos que o Desfazer não tira (keepsLibrary).
 */
export function planTweenCommand(state: FramesStageState, command: TweenCommand, now?: number): { action: StepAction; released: FramesStageState; result: FramesResult } | null {
  const released = releaseForFrames(state);
  if (command === 'createClassicTween') {
    const made = createClassicTween(released.doc, released.cells, released.frame, now);
    return made ? { action: 'ctween.create', released: { ...released, doc: made.doc }, result: made.result } : null;
  }
  const t = released.doc.timelines[0]!;
  const result = command === 'createShapeTween' ? createShapeTween(t, released.cells, released.frame) : removeTween(t, released.cells, released.frame);
  return result ? { action: command === 'createShapeTween' ? 'tween.create' : 'tween.remove', released, result } : null;
}

const EDIT_ACTION: Readonly<Record<TweenEdit['kind'], StepAction>> = {
  ease: 'tween.ease',
  blend: 'tween.blend',
  rotate: 'ctween.property',
  times: 'ctween.property',
  scale: 'ctween.property',
  sync: 'ctween.property',
  snap: 'ctween.property',
  orient: 'ctween.property',
  customEase: 'ctween.customEase',
};

/** Os campos do Properties ('tween.ease', 'tween.blend', 'ctween.property' = Frame Property; 'ctween.customEase' = Custom Ease). O estado não é solto: o campo não mexe no palco. */
export function planTweenEdit(state: FramesStageState, edit: TweenEdit): { action: StepAction; released: FramesStageState; result: FramesResult } | null {
  const result = editTween(state.doc.timelines[0]!, state.cells, state.frame, edit);
  return result ? { action: EDIT_ACTION[edit.kind], released: state, result } : null;
}

// ---- Arraste da instância num quadro do meio ----

/**
 * O arraste da instância num quadro do meio de um Classic Tween (StageArea, ao passar do limite de arraste): o keyframe que o F6 criaria ali na camada, com o
 * elemento selecionado (o do tween; o conteúdo parado de um tween quebrado fica inteiro). Passo 'ctween.dragKeyframe' ("Change Selection" no original); o Move
 * vem depois, pelo arraste de sempre. null se o quadro não é meio de um Classic Tween.
 */
export function keyframeForDrag(state: FramesStageState, layer: number): { action: StepAction; state: FramesStageState } | null {
  const t = state.doc.timelines[0]!;
  const l = t.layers[layer];
  if (!l || !classicFrameAt(l, state.frame)) return null;
  const cells: CellSelection = { rows: { [l.id]: [{ start: state.frame, end: state.frame + 1 }] }, anchor: null, origin: 'timeline' };
  const planned = planFrameKeyframe(state, layer, cells);
  return planned ? { action: 'ctween.dragKeyframe', state: planned } : null;
}

/** O F6 no quadro do meio (convertToKeyframes) e a seleção de tudo o que o keyframe novo tem na camada. */
function planFrameKeyframe(state: FramesStageState, layer: number, cells: CellSelection): FramesStageState | null {
  const released = releaseForFrames({ ...state, cells });
  const t = released.doc.timelines[0]!;
  const result = convertToKeyframes(t, cells, state.frame, layer, false, released.doc.library ?? []);
  if (!result) return null;
  const applied = applyFrames({ ...released, layers: { ...released.layers, current: layer } }, { ...result, stage: 'none' });
  const content = applied.doc.timelines[0]!.layers[layer]!.keyframes.find((k) => k.start === state.frame);
  const all = content && selectAllContent({ shape: content.shape, elements: content.elements });
  return { ...applied, selection: all ? placeFrameSelection({ layer, frame: state.frame }, all) : null };
}

// ---- O Desfazer e a Library ----

/**
 * O Desfazer não tira da Library o que o Create Classic Tween acrescentou: para cada passo desfeito com `keepsLibrary`, os itens do `after`
 * dele que não estavam no `before` voltam ao `restored` (no fim da lista, sem repetir id). Sem nenhum: `restored`.
 */
export function keepTweenSymbols(
  restored: Doc,
  undone: readonly { readonly before: Doc; readonly after: Doc; readonly keepsLibrary?: true }[],
): Doc {
  let library = restored.library ?? [];
  let changed = false;
  for (const step of undone) {
    if (!step.keepsLibrary) continue;
    const had = new Set((step.before.library ?? []).map((i) => i.id));
    for (const item of step.after.library ?? []) if (!had.has(item.id) && !library.some((i) => i.id === item.id)) {
        library = [...library, item];
        changed = true;
      }
  }
  return changed ? { ...restored, library } : restored;
}
