// Quadros e keyframes na Timeline: a seleção de células, os comandos F5, F6, F7, Shift+F5 e Shift+F6 (e os itens do Insert, Modify e
// Edit > Timeline), arrastar e Alt+arrastar a seleção, o que a grade desenha em cada linha, o painel "Frame" do Properties e a seleção do
// palco que as células dão. Comportamento como o original.
// Código puro e imutável: devolve `Timeline`, `CellSelection` e estados novos, reaproveitando as camadas que não mudam.

import {
  blankKeyframe,
  classicOptionsOf,
  tweenPartOf,
  withTweenPart,
  isBlankKeyframe,
  isInterpolatedFrame,
  keyframeAt,
  layerFrameCount,
  timelineFrameCount,
  type Doc,
  type FrameLabelType,
  type Keyframe,
  type Layer,
  type SymbolItem,
  type Timeline,
} from './document';
import { exitScope, forgetContentSelections, scopeContent } from './editInPlace';
import { applyTimelineEdit, descendants, isFolder, selectLayerContent, selectLayers, singleLayer, visibleRows, type LayerClickModifier, type LayerSelection, type LayerStageState } from './layers';
import { documentForSave } from './nfl';
import type { StepAction } from './historyPanel';
import { commitStageSelection, stageHoldsEdits } from './multiLayer';
import { continueLooping } from './looping';
import { guideLayerOf } from './guidePath';
import { keyframeContentAt, tweenState, type TweenState } from './shapeTween';
import { mainKeyFrame, stagePartFrame, stageParts, type PlacedSelection } from './selection';
import { rebaseToCursor } from './multiFrame';

// ---- Células ----

/** Uma faixa de quadros [start, end), índices a partir de 0. */
export interface FrameSpan {
  readonly start: number;
  readonly end: number;
}
/** Uma célula da Timeline: a linha (índice em timeline.layers, camada ou pasta) e o quadro (a partir de 0). */
export interface Cell {
  readonly layer: number;
  readonly frame: number;
}
/**
 * As células selecionadas na Timeline. Imutável. `rows`: por id da linha (camada ou pasta), faixas ordenadas, sem sobreposição e sem faixas
 * encostadas (normalizadas); linha sem célula não aparece; nunca vazio (sem células = null). `anchor`: a célula de onde o Shift+clique estica o
 * retângulo (o último clique sem Shift, o começo do arraste); null depois de Esc, régua, palco. `origin`: 'stage' quando veio do clique num objeto
 * do palco (o trecho dele), e aí o Properties mostra o objeto; 'timeline' nos gestos da Timeline.
 * Pelo id e não pelo índice: mover, apagar e inserir linhas não desalinham a seleção.
 */
export interface CellSelection {
  readonly rows: Readonly<Record<string, readonly FrameSpan[]>>;
  readonly anchor: { readonly layerId: string; readonly frame: number } | null;
  readonly origin: 'timeline' | 'stage';
}
/** O que um gesto de seleção devolve: as células, as linhas selecionadas (a clicada vira a atual, singleLayer/família da pasta fechada) e o cursor. */
export interface CellPick {
  cells: CellSelection | null;
  layers: LayerSelection;
  frame: number;
}

export type Entries = Map<number, FrameSpan[]>;

/** Faixas ordenadas, sem vazias, juntando as que se tocam. */
export function normalizeSpans(spans: readonly FrameSpan[]): FrameSpan[] {
  const sorted = spans.filter((s) => s.end > s.start).sort((a, b) => a.start - b.start || a.end - b.end);
  const out: FrameSpan[] = [];
  for (const s of sorted) {
    const last = out.at(-1);
    if (last && s.start <= last.end) out[out.length - 1] = { start: last.start, end: Math.max(last.end, s.end) };
    else out.push({ start: s.start, end: s.end });
  }
  return out;
}

export const spanHas = (spans: readonly FrameSpan[], frame: number): boolean => spans.some((s) => frame >= s.start && frame < s.end);
export const spanCount = (spans: readonly FrameSpan[]): number => spans.reduce((n, s) => n + (s.end - s.start), 0);

/** As células por índice de linha (só as linhas que ainda existem em `t`). */
export function entriesOf(t: Timeline, cells: CellSelection | null): Entries {
  const out: Entries = new Map();
  if (!cells) return out;
  t.layers.forEach((l, i) => {
    const spans = cells.rows[l.id];
    if (spans && spans.length > 0) out.set(i, [...spans]);
  });
  return out;
}

/** A seleção das `entries`; null se não sobra nenhuma célula. */
export function selectionOfEntries(t: Timeline, entries: Entries, anchor: Cell | null, origin: 'timeline' | 'stage' = 'timeline'): CellSelection | null {
  const rows: Record<string, readonly FrameSpan[]> = {};
  for (const [i, spans] of [...entries].sort((a, b) => a[0] - b[0])) {
    const layer = t.layers[i];
    const normal = normalizeSpans(spans);
    if (layer && normal.length > 0) rows[layer.id] = normal;
  }
  if (Object.keys(rows).length === 0) return null;
  const at = anchor && t.layers[anchor.layer];
  return { rows, anchor: anchor && at ? { layerId: at.id, frame: anchor.frame } : null, origin };
}

/**
 * O cursor como o original o mostra: limitado ao último quadro da linha do tempo (0 se ela não tem quadros). O original deixa o cursor ONDE O CLIQUE FOI,
 * também além do fim (o probe é que o limita: lê 10 para um clique no 20, e o Insert Keyframe de uma faixa que acaba
 * além do fim põe o keyframe no último quadro dela). Por isso os gestos NÃO limitam o cursor; esta função serve para
 * comparar com o probe e para o que precisa de um quadro que existe.
 */
export function clampCursor(t: Timeline, frame: number): number {
  return Math.max(0, Math.min(frame, timelineFrameCount(t) - 1));
}

/** O alcance da pasta: folderSpan, ou a linha do tempo de agora (mínimo 1). Camada comum: layerFrameCount. */
export function folderSpanOf(t: Timeline, index: number): number {
  const l = t.layers[index];
  if (!l) return 0;
  if (!isFolder(l)) return layerFrameCount(l);
  return l.folderSpan ?? Math.max(1, timelineFrameCount(t));
}

/** A célula está selecionada. */
export function cellSelected(t: Timeline, cells: CellSelection | null, at: Cell): boolean {
  const l = t.layers[at.layer];
  const spans = l && cells?.rows[l.id];
  return !!spans && spanHas(spans, at.frame);
}

/** As células como [linha, primeiro, fim exclusivo, ...] em índices de timeline.layers (o formato `selectedFrames` do original, para os testes e o e2e). */
export function cellList(t: Timeline, cells: CellSelection | null): number[] {
  const out: number[] = [];
  for (const [i, spans] of entriesOf(t, cells)) for (const s of spans) out.push(i, s.start, s.end);
  return out;
}

/** A linha e, se é pasta fechada, as descendentes (em qualquer nível): o que um clique nela alcança. */
const family = (t: Timeline, index: number): number[] => {
  const l = t.layers[index];
  return l && isFolder(l) && !l.expanded ? [index, ...descendants(t, index)] : [index];
};

/** O índice (em visibleRows) da linha visível que mostra a linha `index`: a própria ou a pasta fechada que a esconde. */
const rowOf = (rows: readonly number[], index: number): number => Math.max(0, rows.findLastIndex((r) => r <= index));

/** O retângulo da âncora até `at` nas linhas visíveis entre as duas (pasta fechada com as de dentro). */
function rectangle(t: Timeline, anchor: Cell, at: Cell): Entries {
  const rows = visibleRows(t);
  const [lo, hi] = [rowOf(rows, anchor.layer), rowOf(rows, at.layer)].sort((a, b) => a - b);
  const span = { start: Math.min(anchor.frame, at.frame), end: Math.max(anchor.frame, at.frame) + 1 };
  const out: Entries = new Map();
  for (let r = lo!; r <= hi!; r++) for (const i of family(t, rows[r]!)) out.set(i, [span]);
  return out;
}

const pickOf = (t: Timeline, cells: CellSelection | null, layers: LayerSelection, layer: number, frame: number): CellPick => ({
  cells,
  layers: selectLayers(t, layers, layer, 'none'),
  frame,
});

/** A célula é uma ponta de trecho da camada: o keyframe ou o último quadro de um trecho (onde o Ctrl+arrastar muda a duração). */
function isSpanEnd(t: Timeline, at: Cell): boolean {
  const l = t.layers[at.layer];
  const key = l && !isFolder(l) ? keyframeAt(l, at.frame) : undefined;
  return !!key && (at.frame === key.start || at.frame === key.start + key.duration - 1);
}

/**
 * Aperto numa célula. 'none': só ela (pasta fechada: ela e a mesma coluna em todas as linhas de dentro, qualquer nível), âncora nela.
 * 'shift': retângulo da âncora até ela, nas linhas visíveis entre as duas (pasta fechada com as de dentro), âncora mantida; sem âncora = 'none'.
 * 'ctrl': numa ponta de trecho (keyframe ou último quadro de um trecho da camada) a seleção vira só ela; senão soma ou tira a célula (null se
 * ficar vazia); âncora na clicada. Nos três: a clicada vira a atual (selectLayers 'none') e o cursor vai para ela (sem limite, ver clampCursor).
 * Com `spanBased` (Preferences > General > Span based selection) o 'none' numa camada comum, dentro de um trecho, seleciona o
 * trecho inteiro do keyframe (a âncora na clicada, como o duplo clique); além do último quadro e em pasta, como sem a opção.
 */
export function pressCell(t: Timeline, cells: CellSelection | null, layers: LayerSelection, at: Cell, modifier: 'none' | 'shift' | 'ctrl', opts: { readonly spanBased?: boolean } = {}): CellPick {
  const row = t.layers[at.layer];
  if (!row) return { cells, layers, frame: at.frame };
  const here = { start: at.frame, end: at.frame + 1 };
  const only = (): Entries => new Map(family(t, at.layer).map((i) => [i, [here]]));
  if (modifier === 'shift') {
    const anchorLayer = cells?.anchor ? t.layers.findIndex((l) => l.id === cells.anchor!.layerId) : -1;
    if (cells?.anchor && anchorLayer >= 0) {
      const next = selectionOfEntries(t, rectangle(t, { layer: anchorLayer, frame: cells.anchor.frame }, at), { layer: anchorLayer, frame: cells.anchor.frame });
      return pickOf(t, next, layers, at.layer, at.frame);
    }
    return pickOf(t, selectionOfEntries(t, only(), at), layers, at.layer, at.frame);
  }
  if (modifier === 'ctrl' && !isSpanEnd(t, at)) {
    const entries = entriesOf(t, cells);
    const selected = cellSelected(t, cells, at);
    for (const i of family(t, at.layer)) {
      const spans = entries.get(i) ?? [];
      const next = selected
        ? spans.flatMap((s) => (at.frame >= s.start && at.frame < s.end ? [{ start: s.start, end: at.frame }, { start: at.frame + 1, end: s.end }] : [s]))
        : [...spans, here];
      entries.set(i, normalizeSpans(next));
    }
    return pickOf(t, selectionOfEntries(t, entries, at, cells?.origin ?? 'timeline'), layers, at.layer, at.frame);
  }
  const key = opts.spanBased && modifier === 'none' && !isFolder(row) ? keyframeAt(row, at.frame) : undefined;
  if (key) return pickOf(t, selectionOfEntries(t, new Map([[at.layer, [{ start: key.start, end: key.start + key.duration }]]]), at), layers, at.layer, at.frame);
  return pickOf(t, selectionOfEntries(t, only(), at), layers, at.layer, at.frame);
}

/** Arraste de seleção (o botão apertado numa célula fora da seleção): retângulo de `from` até `to` como o Shift, âncora em `from`; atual e cursor em `to`. */
export function dragSelectCells(t: Timeline, layers: LayerSelection, from: Cell, to: Cell): CellPick {
  if (!t.layers[from.layer] || !t.layers[to.layer]) return { cells: null, layers, frame: to.frame };
  return pickOf(t, selectionOfEntries(t, rectangle(t, from, to), from), layers, to.layer, to.frame);
}

/**
 * Duplo clique: camada comum, dentro dela = o trecho inteiro do quadro (só a linha); além do fim = só a célula. Pasta aberta = 0 até o alcance
 * só na linha dela; fechada = o mesmo na pasta e em todas as de dentro. Cursor no quadro clicado, atual a clicada.
 */
export function doubleClickCell(t: Timeline, layers: LayerSelection, at: Cell): CellPick {
  const l = t.layers[at.layer];
  if (!l) return { cells: null, layers, frame: at.frame };
  let cells: CellSelection | null;
  if (isFolder(l)) cells = folderCells(t, at.layer);
  else {
    const key = keyframeAt(l, at.frame);
    cells = selectionOfEntries(t, new Map([[at.layer, [key ? { start: key.start, end: key.start + key.duration } : { start: at.frame, end: at.frame + 1 }]]]), at);
  }
  return pickOf(t, cells, layers, at.layer, at.frame);
}

/** Clique no nome: os quadros de cada linha selecionada (comum: 0 até o fim dela; pasta: folderCells). null se nenhuma tem célula. */
export function layerCells(t: Timeline, layers: LayerSelection): CellSelection | null {
  const entries: Entries = new Map();
  for (const i of layers.selected) {
    const l = t.layers[i];
    if (!l) continue;
    const end = isFolder(l) ? folderSpanOf(t, i) : layerFrameCount(l);
    if (end > 0) entries.set(i, [{ start: 0, end }]);
  }
  return selectionOfEntries(t, entries, null);
}

/** O triângulo e o duplo clique da pasta: 0 até o alcance, na linha dela e, fechada, em todas as de dentro. */
export function folderCells(t: Timeline, folder: number): CellSelection {
  const span = { start: 0, end: folderSpanOf(t, folder) };
  const entries: Entries = new Map(family(t, folder).map((i) => [i, [span]]));
  return selectionOfEntries(t, entries, null)!;
}

/** Clique num objeto do palco: o trecho do keyframe que vale em `frame` na camada, com origin 'stage'; null se não há quadro ali. */
export function stageSpanCells(t: Timeline, layer: number, frame: number): CellSelection | null {
  const l = t.layers[layer];
  const key = l && !isFolder(l) ? keyframeAt(l, frame) : undefined;
  return key ? selectionOfEntries(t, new Map([[layer, [{ start: key.start, end: key.start + key.duration }]]]), null, 'stage') : null;
}

/**
 * As células da Timeline de uma seleção do palco: o trecho inteiro (keyframe e quadros comuns, tween inclusive) do keyframe de cada parte,
 * origin 'stage'. Uma parte só: o mesmo que stageSpanCells(t, layer, frame). null se nenhuma parte tem quadro.
 */
export function stageSelectionCells(t: Timeline, sel: PlacedSelection): CellSelection | null {
  const entries: Entries = new Map();
  for (const part of stageParts(sel)) {
    const l = t.layers[part.layer];
    const key = l && !isFolder(l) ? keyframeAt(l, stagePartFrame(sel, part)) : undefined;
    if (key) entries.set(part.layer, [...(entries.get(part.layer) ?? []), { start: key.start, end: key.start + key.duration }]);
  }
  return selectionOfEntries(t, entries, null, 'stage');
}

/** Depois de um comando de camadas: tira as linhas que não existem mais; null se nada sobra. */
export function cellsAfterLayers(t: Timeline, cells: CellSelection | null): CellSelection | null {
  if (!cells) return null;
  const entries = entriesOf(t, cells);
  const anchor = cells.anchor && t.layers.findIndex((l) => l.id === cells.anchor!.layerId);
  return selectionOfEntries(t, entries, anchor !== null && anchor >= 0 ? { layer: anchor, frame: cells.anchor!.frame } : null, cells.origin);
}

// ---- Quadros de cada camada ----

/**
 * Um quadro: o keyframe de onde vem o conteúdo, se é o primeiro do trecho e (`split`) se esse começo foi criado por um corte (o primeiro
 * quadro que sobra de um trecho, o 1º quadro de uma linha copiada, o quadro comum que chega como keyframe num arraste). O rótulo
 * só fica num começo que não é corte. Exportado para frameClipboard.ts (uso interno dos quadros).
 */
export interface Slot {
  src: Keyframe;
  head: boolean;
  split?: true;
}

export const slotsOf = (l: Layer): Slot[] => l.keyframes.flatMap((k) => Array.from({ length: k.duration }, (_, i) => ({ src: k, head: i === 0 })));

/** Os quadros comuns continuam o keyframe que vem antes deles (o conteúdo de um trecho é sempre o do keyframe da frente). */
export function settle(slots: Slot[]): Slot[] {
  for (let i = 1; i < slots.length; i++) {
    const prev = slots[i - 1]!;
    const s = slots[i]!;
    if (!s.head && s.src !== prev.src) slots[i] = { src: prev.src, head: false };
  }
  return slots;
}

/**
 * A camada refeita a partir dos quadros: um keyframe por trecho (cabeça ou troca de conteúdo). Mesma camada se nada mudou. O rótulo e o som do
 * keyframe K ficam nos trechos que começam num `head` de K sem `split`; se nenhum começa assim (o keyframe original saiu), no primeiro
 * trecho de K; nos outros trechos de K o rótulo e o som caem. Um keyframe antigo só é reaproveitado (===) num trecho sem corte e sem rótulo ou som que se perderiam.
 */
export function rebuild(l: Layer, slots: readonly Slot[]): Layer {
  const runs: { src: Keyframe; from: number; to: number; own: boolean }[] = [];
  for (let i = 0; i < slots.length; ) {
    const s = slots[i]!;
    let j = i + 1;
    while (j < slots.length && !slots[j]!.head && slots[j]!.src === s.src) j++;
    runs.push({ src: s.src, from: i, to: j, own: s.head && !s.split });
    i = j;
  }
  const original = new Set(runs.filter((r) => r.own).map((r) => r.src));
  const seen = new Set<Keyframe>();
  const keys = runs.map((r) => {
    const first = !seen.has(r.src);
    seen.add(r.src);
    const { label, sound, ...bare } = r.src;
    const keep = r.own || (first && !original.has(r.src));
    const old = l.keyframes.find((k) => k === r.src && k.start === r.from && k.duration === r.to - r.from);
    if (old && ((!label && !sound) || (keep && r.own))) return old;
    return { ...bare, ...(keep && label ? { label } : {}), ...(keep && sound ? { sound } : {}), start: r.from, duration: r.to - r.from } as Keyframe;
  });
  const same = keys.length === l.keyframes.length && keys.every((k, i) => k === l.keyframes[i]);
  return same ? l : { ...l, keyframes: keys };
}

export const withLayers = (t: Timeline, changed: Map<number, Layer>): Timeline => {
  let any = false;
  const layers = t.layers.map((l, i) => {
    const next = changed.get(i);
    if (next && next !== l) any = true;
    return next ?? l;
  });
  return any ? { ...t, layers } : t;
};

/** O keyframe novo no quadro `at`: cópia do conteúdo de `from` (mesmos objetos, `elements` num array novo) ou vazio. */
// O rótulo e o som não vão junto (como o original: o keyframe novo nasce sem).
// O Graphic de dentro continua o Looping (continueLooping): o keyframe novo grava o First que segue a sequência.
const freshKeyframe = (from: Keyframe | undefined, at: number, blank: boolean, library: readonly SymbolItem[]): Keyframe => {
  if (blank || !from) return blankKeyframe(at);
  const { label: _label, sound: _sound, ease: _ease, blend: _blend, classic: _classic, hints: _hints, ...rest } = from;
  return { ...rest, start: at, duration: 1, tween: 'none', elements: from.elements.map((e) => continueLooping(e, at - from.start, library)) };
};

/** Estica o último trecho até o quadro `end` (exclusivo); camada sem quadros ganha um keyframe vazio. */
export function extendTo(slots: Slot[], end: number): void {
  if (slots.length === 0 && end > 0) slots.push({ src: blankKeyframe(0), head: true });
  const tail = slots.at(-1)?.src;
  while (slots.length < end) slots.push({ src: tail!, head: false });
}

/**
 * O keyframe novo no quadro `c` de um trecho com Shape Tween (`layer` é a camada de ANTES do comando, para uma faixa inteira usar o tween
 * original): o conteúdo é o do quadro interpolado (keyframeContentAt; vazio no F7) e leva o tipo, o Ease e o Blend do trecho.
 */
function tweenKeyframe(layer: Layer, c: number, blank: boolean, library: readonly SymbolItem[], guide?: Layer): Keyframe | undefined {
  // O F6 no meio de um trecho guiado grava a matriz do caminho (a guia da camada entra na conta).
  const content = keyframeContentAt(layer, c, guide);
  const base = keyframeAt(layer, c);
  if (!content || !base) return undefined;
  // No meio de um Classic Tween o First continua pelo Sync (f + o sem voltar nem parar; sem Sync, a regra comum).
  const sync = base.tween === 'classic' && classicOptionsOf(base).sync;
  const elements = base.tween === 'classic' ? content.elements.map((e) => continueLooping(e, c - base.start, library, sync)) : [...content.elements];
  const fresh: Keyframe = blank ? blankKeyframe(c) : { start: c, duration: 1, tween: 'none', shape: content.shape, elements };
  return withTweenPart(fresh, tweenPartOf(base));
}

/**
 * Faz do quadro `c` um keyframe (cópia do conteúdo que valia ali, ou vazio). Dentro da camada: o quadro comum vira keyframe e o que vem depois
 * dele no trecho o continua; além do fim: o último trecho estica até o quadro anterior e o keyframe novo fica em `c`. false se já era keyframe.
 * `layer`: a camada de antes do comando (o quadro interpolado de um Shape Tween vira keyframe com a forma interpolada).
 */
function makeKeyframe(slots: Slot[], c: number, blank: boolean, layer: Layer, library: readonly SymbolItem[], guide?: Layer): boolean {
  if (c < slots.length) {
    if (slots[c]!.head) return false;
    slots[c] = { src: tweenKeyframe(layer, c, blank, library, guide) ?? freshKeyframe(slots[c]!.src, c, blank, library), head: true };
    return true;
  }
  extendTo(slots, c);
  slots.push({ src: freshKeyframe(slots.at(-1)?.src, c, blank, library), head: true });
  return true;
}

// ---- Comandos ----

/** Como fica a seleção do palco depois do comando (applyFrames): o conteúdo das células no cursor, isso sem destaque, nada, ou a de antes ('keep': Copy Frames e o rótulo, que não mexem no conteúdo). */
export type StageAfter = 'content' | 'unmarked' | 'none' | 'keep';
/**
 * Resultado de um comando de quadros: a lista nova, as células e o cursor depois e a seleção do palco. Um resultado (mesmo com `timeline` igual)
 * é um passo de Desfazer: F6/F7 num keyframe seguido de keyframe e Shift+F6 na célula 1 da pasta gravam sem mudar os quadros; null = nada e
 * sem passo.
 */
export interface FramesResult {
  timeline: Timeline;
  cells: CellSelection | null;
  frame: number;
  stage: StageAfter;
}

export const ordinary = (t: Timeline, entries: Entries): Entries => new Map([...entries].filter(([i]) => !!t.layers[i] && !isFolder(t.layers[i]!)));
const lastFrameOf = (entries: Entries): number => Math.max(...[...entries.values()].map((spans) => spans.at(-1)!.end - 1));

/** F5 e Insert > Timeline > Frame. Stage 'content' com células, 'none' sem. */
export function insertFrames(t: Timeline, cells: CellSelection | null, cursor: number): FramesResult | null {
  const changed = new Map<number, Layer>();
  if (cells) {
    const all = entriesOf(t, cells);
    for (const [i, spans] of ordinary(t, all)) {
      const l = t.layers[i]!;
      const slots = slotsOf(l);
      const first = spans[0]!.start;
      if (first < slots.length) {
        // Tantos quadros quantas células, no trecho do primeiro selecionado (também as de além do fim contam).
        const clone = slots[first]!.src;
        slots.splice(first + 1, 0, ...Array.from({ length: spanCount(spans) }, () => ({ src: clone, head: false })));
      } else extendTo(slots, spans.at(-1)!.end);
      changed.set(i, rebuild(l, slots));
    }
    if (changed.size === 0) return null;
    return { timeline: withLayers(t, changed), cells, frame: lastFrameOf(all), stage: 'content' };
  }
  t.layers.forEach((l, i) => {
    if (isFolder(l) || layerFrameCount(l) <= cursor) return;
    const slots = slotsOf(l);
    slots.splice(cursor + 1, 0, { src: slots[cursor]!.src, head: false });
    changed.set(i, rebuild(l, slots));
  });
  return changed.size === 0 ? null : { timeline: withLayers(t, changed), cells: null, frame: cursor + 1, stage: 'none' };
}

const selectionCount = (entries: Entries): number => [...entries.values()].reduce((n, spans) => n + spanCount(spans), 0);

/** A célula seguinte (mesma linha) como a única selecionada, âncora nela. */
const nextCell = (t: Timeline, layer: number, frame: number): CellSelection | null => selectionOfEntries(t, new Map([[layer, [{ start: frame, end: frame + 1 }]]]), { layer, frame });

/**
 * F6 (`blank` false) e F7 (true), Modify > Timeline > Convert to (Blank) Keyframes. `current`: a camada sem células. Conteúdo copiado = os mesmos
 * objetos `Shape`/`GroupElement` (imutáveis) com `elements` num array novo. Stage: 'content' se o cursor não mudou, 'unmarked' se mudou, 'none' sem células.
 */
export function convertToKeyframes(t: Timeline, cells: CellSelection | null, cursor: number, current: number, blank: boolean, library: readonly SymbolItem[] = []): FramesResult | null {
  const all = cells ? entriesOf(t, cells) : new Map<number, FrameSpan[]>([[current, [{ start: cursor, end: cursor + 1 }]]]);
  const rows = ordinary(t, all);
  if (rows.size === 0) return null;
  const stageOf = (frame: number): StageAfter => (!cells ? 'none' : frame !== cursor ? 'unmarked' : 'content');
  // Uma célula só, num keyframe: o comando age no quadro seguinte (e a seleção e o cursor vão para ele).
  if (selectionCount(all) === 1) {
    const [i, spans] = [...rows][0]!;
    const l = t.layers[i]!;
    const slots = slotsOf(l);
    const c = spans[0]!.start;
    if (c < slots.length && slots[c]!.head) {
      makeKeyframe(slots, c + 1, blank, l, library, guideLayerOf(t, i));
      const next = withLayers(t, new Map([[i, rebuild(l, settle(slots))]]));
      return { timeline: next, cells: cells ? nextCell(next, i, c + 1) : null, frame: c + 1, stage: stageOf(c + 1) };
    }
  }
  const changed = new Map<number, Layer>();
  for (const [i, spans] of rows) {
    const l = t.layers[i]!;
    const slots = slotsOf(l);
    let did = false;
    if (slots.length === 0 && spans[0]!.start > 0) extendTo(slots, spans[0]!.start);
    for (const s of spans) for (let c = s.start; c < s.end; c++) did = makeKeyframe(slots, c, blank, l, library, guideLayerOf(t, i)) || did;
    if (did) changed.set(i, rebuild(l, settle(slots)));
  }
  if (changed.size === 0) return null;
  const frame = cells ? lastFrameOf(all) : cursor;
  return { timeline: withLayers(t, changed), cells, frame, stage: stageOf(frame) };
}

/** Insert > Timeline > Keyframe (`blank` false) e Blank Keyframe (true): só no quadro do cursor; stage como em convertToKeyframes. */
export function insertKeyframeAt(t: Timeline, cells: CellSelection | null, cursor: number, current: number, blank: boolean, library: readonly SymbolItem[] = []): FramesResult | null {
  const all = entriesOf(t, cells);
  if (!cells || selectionCount(all) <= 1) return convertToKeyframes(t, cells, cursor, current, blank, library);
  const changed = new Map<number, Layer>();
  for (const [i] of ordinary(t, all)) {
    const l = t.layers[i]!;
    const slots = slotsOf(l);
    if (slots.length === 0 && cursor > 0) extendTo(slots, cursor);
    if (makeKeyframe(slots, cursor, blank, l, library, guideLayerOf(t, i))) changed.set(i, rebuild(l, settle(slots)));
  }
  if (changed.size === 0) return null;
  // Com uma faixa e o cursor no último quadro dela o original não deixa nada selecionado no palco (
  // -m-key-range-cross); com o cursor no primeiro o conteúdo fica selecionado.
  const all2 = entriesOf(t, cells);
  const [first, last] = [Math.min(...[...all2.values()].map((spans) => spans[0]!.start)), lastFrameOf(all2)];
  return { timeline: withLayers(t, changed), cells, frame: cursor, stage: last > first && cursor === last ? 'none' : 'content' };
}

/** Shift+F5 e Edit > Timeline > Remove Frames. Stage 'content' com células, 'none' sem. */
export function removeFrames(t: Timeline, cells: CellSelection | null, cursor: number): FramesResult | null {
  const all = cells ? entriesOf(t, cells) : new Map<number, FrameSpan[]>(t.layers.map((_, i) => [i, [{ start: cursor, end: cursor + 1 }]]));
  const changed = new Map<number, Layer>();
  for (const [i, spans] of ordinary(t, all)) {
    const l = t.layers[i]!;
    const slots = slotsOf(l);
    const kept: Slot[] = [];
    let lost: Keyframe | null = null;
    let removed = false;
    slots.forEach((s, c) => {
      if (spanHas(spans, c)) {
        removed = true;
        if (s.head) lost = s.src;
        return;
      }
      // O primeiro quadro que sobra do trecho do keyframe tirado vira o keyframe dele.
      kept.push(lost && !s.head && s.src === lost ? { src: s.src, head: true, split: true } : s);
      lost = null;
    });
    if (removed) changed.set(i, rebuild(l, kept));
  }
  if (changed.size === 0) return null;
  const next = withLayers(t, changed);
  return { timeline: next, cells, frame: clampCursor(next, cursor), stage: cells ? 'content' : 'none' };
}

/** Shift+F6 e Modify > Timeline > Clear Keyframe. Células e cursor não mudam; stage 'none'. null sem células. */
export function clearKeyframes(t: Timeline, cells: CellSelection | null, cursor: number): FramesResult | null {
  if (!cells) return null;
  const all = entriesOf(t, cells);
  const changed = new Map<number, Layer>();
  for (const [i, spans] of ordinary(t, all)) {
    const l = t.layers[i]!;
    const slots = slotsOf(l);
    const wasHead = slots.map((s) => s.head);
    const removed = new Set<number>();
    for (const s of spans) for (let c = s.start; c < Math.min(s.end, slots.length); c++) if (wasHead[c]) removed.add(c);
    if (removed.size === 0) continue;
    const firstKept = wasHead.findIndex((h, c) => h && !removed.has(c));
    if (firstKept < 0) {
      // Sem outro keyframe, o quadro 1 vira um keyframe vazio que ocupa a camada inteira.
      const blank = blankKeyframe(0);
      for (let k = 0; k < slots.length; k++) slots[k] = { src: blank, head: k === 0 };
    } else {
      // Os quadros de cada keyframe tirado continuam o trecho de antes (settle); o que vem antes do primeiro que sobra leva o conteúdo dele
      // e fica no quadro 1 (o keyframe do quadro 1 que sai passa os quadros ao trecho seguinte).
      for (const c of removed) slots[c] = { src: slots[c]!.src, head: false };
      if (firstKept > 0) {
        const next = slots[firstKept]!.src;
        for (let k = 0; k < firstKept; k++) slots[k] = { src: next, head: k === 0 };
        slots[firstKept] = { src: next, head: false };
      }
    }
    changed.set(i, rebuild(l, settle(slots)));
  }
  // A célula 1 de uma pasta grava o passo mesmo sem mudar nada.
  const folderFirst = [...all].some(([i, spans]) => isFolder(t.layers[i]!) && spanHas(spans, 0));
  if (changed.size === 0 && !folderFirst) return null;
  return { timeline: withLayers(t, changed), cells, frame: cursor, stage: 'none' };
}

// ---- Arrastar ----

/** Onde o arraste da seleção foi solto: uma célula (acima da 1ª linha = a 1ª linha, à esquerda do quadro 1 = o quadro 1) ou abaixo de tudo. */
export type FramesDrop = Cell | 'below';
export type MoveFramesResult =
  // Passo Move Frames: células = as de destino, cursor = o quadro do soltar, atual = a linha do soltar.
  | { kind: 'moved'; result: FramesResult; layers: LayerSelection }
  // Destino numa linha de pasta (aberta ou fechada): o aviso; nada muda e sem passo; células as de antes, cursor no quadro do soltar, a pasta atual.
  | { kind: 'refused'; pick: CellPick }
  // Abaixo da última linha (ou bloco que não cabe): nada se move, sem passo; a seleção vira só a célula do aperto.
  | { kind: 'none'; pick: CellPick };

/**
 * Arrastar a seleção de `from` (célula selecionada do aperto) até `to`; `copy` = Alt no soltar. Deslocamento em quadros limitado para o 1º quadro
 * do bloco não passar do 0, em linhas pelas linhas visíveis (visibleRows) limitado à 1ª linha. Origem antes do destino: keyframes movidos somem
 * da origem (o do quadro 0 vira vazio) salvo em `copy`; o conteúdo de cada célula é lido antes. Deslocamento (0, 0) = 'moved' com a mesma lista
 * (o original grava Move Frames).
 */
export function moveFrames(t: Timeline, cells: CellSelection, layers: LayerSelection, from: Cell, to: FramesDrop, copy: boolean): MoveFramesResult {
  const justFrom = (): CellPick => pressCell(t, null, layers, from, 'none');
  if (to === 'below' || !t.layers[from.layer] || !t.layers[to.layer]) return { kind: 'none', pick: justFrom() };
  const entries = entriesOf(t, cells);
  if (entries.size === 0) return { kind: 'none', pick: justFrom() };
  const rows = visibleRows(t);
  const rowIdx = (i: number) => rowOf(rows, i);
  const minRow = Math.min(...[...entries.keys()].map(rowIdx));
  const minFrame = Math.min(...[...entries.values()].map((spans) => spans[0]!.start));
  const dRow = Math.max(rowIdx(to.layer) - rowIdx(from.layer), -minRow);
  const dFrame = Math.max(to.frame - from.frame, -minFrame);
  const destLayer = (i: number): number | undefined => (dRow === 0 ? i : rows[rowIdx(i) + dRow]);
  const dest = new Map<number, number>();
  for (const i of entries.keys()) {
    const d = destLayer(i);
    if (d === undefined) return { kind: 'none', pick: justFrom() };
    dest.set(i, d);
  }
  // Uma camada comum que cai numa pasta: o aviso de operação não suportada, nada muda.
  const folderDrop = [...dest].find(([i, d]) => dRow !== 0 && !isFolder(t.layers[i]!) && isFolder(t.layers[d]!));
  if (folderDrop) {
    const folder = folderDrop[1];
    const pick = pressCell(t, cells, layers, { layer: folder, frame: to.frame }, 'none');
    return { kind: 'refused', pick: { ...pick, cells } };
  }

  // 1. O conteúdo de cada célula, lido antes de mexer em qualquer camada.
  const slotsByLayer = new Map<number, Slot[]>();
  const slotsFor = (i: number): Slot[] => {
    let s = slotsByLayer.get(i);
    if (!s) slotsByLayer.set(i, (s = slotsOf(t.layers[i]!)));
    return s;
  };
  const originals = new Map<number, Slot[]>();
  for (const [i] of ordinary(t, entries)) originals.set(i, slotsOf(t.layers[i]!));

  // 2. A origem: o keyframe movido some (os quadros dele continuam o trecho de antes; o do quadro 1 vira vazio), salvo na cópia.
  if (!copy) {
    for (const [i, spans] of ordinary(t, entries)) {
      const slots = slotsFor(i);
      for (const s of spans) {
        for (let c = s.start; c < Math.min(s.end, slots.length); c++) {
          if (!slots[c]!.head) continue;
          slots[c] = c === 0 ? { src: blankKeyframe(0), head: true } : { src: slots[c - 1]!.src, head: false };
        }
      }
    }
  }

  // 3. O destino: as células movidas substituem o que havia; o 1º quadro de cada pedaço contíguo vira keyframe.
  for (const [i, spans] of ordinary(t, entries)) {
    const original = originals.get(i)!;
    const slots = slotsFor(dest.get(i)!);
    for (const s of spans) {
      for (let c = s.start; c < Math.min(s.end, original.length); c++) {
        const at = c + dFrame;
        extendTo(slots, at);
        // Um quadro comum que chega como keyframe no destino não leva o rótulo do trecho de onde veio (não conferido).
        const split = c === s.start && !original[c]!.head;
        const { label: _label, ...bare } = original[c]!.src;
        slots[at] = split ? { src: original[c]!.src.label ? (bare as Keyframe) : original[c]!.src, head: true, split: true } : { src: original[c]!.src, head: original[c]!.head };
      }
    }
  }

  const changed = new Map<number, Layer>();
  for (const [i, slots] of slotsByLayer) changed.set(i, rebuild(t.layers[i]!, settle(slots)));
  const next = withLayers(t, changed);

  // 4. As células de destino: cada linha vai para a linha do destino, os quadros pelo deslocamento.
  const moved: Entries = new Map();
  for (const [i, spans] of entries) {
    const d = dest.get(i)!;
    const shifted = spans.map((s) => ({ start: s.start + dFrame, end: s.end + dFrame }));
    moved.set(d, [...(moved.get(d) ?? []), ...shifted]);
  }
  const fromDest = dest.get(from.layer) ?? destLayer(from.layer) ?? from.layer;
  const target = { layer: fromDest, frame: from.frame + dFrame };
  const movedCells = selectionOfEntries(next, moved, target);
  const current = selectLayers(next, layers, t.layers[fromDest] ? fromDest : to.layer, 'none');
  return { kind: 'moved', result: { timeline: next, cells: movedCells, frame: to.frame, stage: 'content' }, layers: current };
}

// ---- Desenho da Timeline ----

/** O que a grade desenha numa linha, em quadros. A cor de cada parte é do CSS (tokens --frame-*). */
export interface RowMarks {
  /** Quadros da camada (0 numa pasta): depois disso as células são "vazias" (divisões, cada 5ª coluna marcada). */
  length: number;
  /** Um por trecho: fundo cinza (`blank` false) ou claro (true), com a linha que o fecha à direita. */
  spans: readonly { start: number; end: number; blank: boolean; tween?: TweenState }[];
  /** Bolinha no pé do keyframe: cheia com conteúdo, vazada no vazio; `selected` = dentro da seleção (cor escura). */
  keys: readonly { frame: number; filled: boolean; selected: boolean }[];
  /** Último quadro de cada trecho de 2+ quadros: o retângulo pequeno (trecho de 1 quadro só tem a bolinha); o trecho com Shape ou Classic Tween não tem (st-broken-base-timeline). */
  ends: readonly number[];
  /** Faixas selecionadas: dentro da camada (azul) ou além do fim / célula de pasta (azul mais forte, com as divisões). */
  selected: readonly { start: number; end: number; beyond: boolean }[];
  /** Um por keyframe rotulado: o quadro do keyframe, o fim do trecho (exclusivo, onde o texto é cortado), o tipo e o nome. */
  labels: readonly { frame: number; end: number; type: FrameLabelType; name: string }[];
}

export function rowMarks(t: Timeline, index: number, cells: CellSelection | null): RowMarks {
  const l = t.layers[index];
  if (!l) return { length: 0, spans: [], keys: [], ends: [], selected: [], labels: [] };
  const spans = cells?.rows[l.id] ?? [];
  const length = isFolder(l) ? 0 : layerFrameCount(l);
  const selected: { start: number; end: number; beyond: boolean }[] = [];
  for (const s of spans) {
    if (s.start < length) selected.push({ start: s.start, end: Math.min(s.end, length), beyond: false });
    if (s.end > length) selected.push({ start: Math.max(s.start, length), end: s.end, beyond: true });
  }
  return {
    length,
    spans: l.keyframes.map((k, idx) => {
      const tween = tweenState(l, idx);
      return { start: k.start, end: k.start + k.duration, blank: isBlankKeyframe(k), ...(tween ? { tween } : {}) };
    }),
    keys: l.keyframes.map((k) => ({ frame: k.start, filled: !isBlankKeyframe(k), selected: spanHas(spans, k.start) })),
    ends: l.keyframes.filter((k) => k.duration >= 2 && k.tween === 'none').map((k) => k.start + k.duration - 1),
    selected,
    labels: l.keyframes.flatMap((k) => (k.label ? [{ frame: k.start, end: k.start + k.duration, type: k.label.type, name: k.label.name }] : [])),
  };
}

// ---- Properties e palco ----

/** O Properties mostra "Frame": células da Timeline (origin 'timeline') com pelo menos um quadro de camada comum ou uma célula de pasta. */
export function framePanelShown(t: Timeline, cells: CellSelection | null): boolean {
  if (!cells || cells.origin !== 'timeline') return false;
  return [...entriesOf(t, cells)].some(([i, spans]) => {
    const l = t.layers[i]!;
    return isFolder(l) || spans.some((s) => s.start < layerFrameCount(l));
  });
}

/** As camadas (de cima para baixo) cujo conteúdo as células selecionadas selecionam no quadro `frame`: comuns, visíveis, destravadas, com a célula do cursor selecionada e um quadro ali. */
export function cellStageLayers(t: Timeline, cells: CellSelection | null, frame: number): number[] {
  return t.layers.flatMap((l, i) => (!isFolder(l) && l.visible && !l.locked && !!keyframeAt(l, frame) && !isInterpolatedFrame(l, frame) && cellSelected(t, cells, { layer: i, frame }) ? [i] : []));
}

/** A seleção do palco que as células dão: todo o conteúdo (selectLayerContent) da camada atual, se está em cellStageLayers, senão da primeira; `unmarked` se pedido. */
export function cellStageSelection(doc: Doc, cells: CellSelection | null, frame: number, current: number, unmarked: boolean): PlacedSelection | null {
  const picked = cellStageLayers(doc.timelines[0]!, cells, frame);
  const layer = picked.includes(current) ? current : picked[0];
  const sel = layer === undefined ? null : selectLayerContent(doc, layer, frame);
  return sel && unmarked ? { ...sel, unmarked: true } : sel;
}

// ---- Orquestração ----

/** O estado que os gestos de quadros mexem: o do palco e da lista (LayerStageState), o cursor e as células. */
export interface FramesStageState extends LayerStageState {
  frame: number;
  cells: CellSelection | null;
}

/**
 * Antes de um comando de quadros: na cena, a seleção do palco é fundida (documentForSave) e sai; na edição no lugar, só se tem edição
 * (selectionHoldsEdits), fundida no grupo; parada, fica. A Subselection e a Pen terminam. Puro: quem descarta o resultado (comando null) não muda nada.
 */
export function releaseForFrames(state: FramesStageState): FramesStageState {
  const { scope, selection } = state;
  let { doc } = state;
  let kept: PlacedSelection | null = null;
  if (scope) {
    if (selection && stageHoldsEdits(selection)) doc = documentForSave(doc, selection, scope);
    else kept = selection;
  } else doc = documentForSave(doc, selection);
  return { ...state, doc, selection: kept, subselection: null, pen: null };
}

/**
 * Põe o resultado no estado já solto: a lista por applyTimelineEdit (com `layers`, padrão as de agora, e o cursor novo), células e cursor. Cena:
 * a seleção do palco por `result.stage` (cellStageSelection). Edição no lugar: cursor mudou → sai (exitScope até a cena, nada selecionado);
 * o grupo editado não existe mais no quadro (scopeContent undefined) → sai sem nada selecionado; senão a edição e a seleção de dentro ficam.
 */
export function applyFrames(state: FramesStageState, result: FramesResult, layers?: LayerSelection): FramesStageState {
  const edited = applyTimelineEdit(state, result.timeline, layers ?? state.layers, result.frame);
  const next: FramesStageState = { ...state, ...edited, frame: result.frame, cells: result.cells };
  if (next.scope) {
    // O quadro da edição que virou interpolado também tira dela (não se edita nele).
    const scopeLayer = next.doc.timelines[0]!.layers[next.scope.layer];
    const gone = result.frame !== state.frame || !scopeContent(next.doc, next.scope) || (!!scopeLayer && isInterpolatedFrame(scopeLayer, next.scope.frame));
    if (!gone) return next;
    const out = exitScope(next.doc, next.scope, 0, null);
    return { ...next, doc: out.doc, scope: out.scope, selection: null };
  }
  if (result.stage === 'keep') return next;
  const selection = result.stage === 'none' ? null : cellStageSelection(next.doc, result.cells, result.frame, next.layers.current, result.stage === 'unmarked');
  return { ...next, selection };
}

/**
 * Põe uma seleção de células feita sem comando (clique, Shift, Ctrl, arraste, duplo clique, régua, aviso de pasta, soltar fora): cursor ou atual
 * mudou → a Subselection e a Pen terminam. Cena: a seleção do palco é solta e, com `stage` 'content', vira cellStageSelection. Edição no lugar:
 * cursor igual → a edição fica e a seleção de dentro sai; cursor outro → sai (nada selecionado).
 */
export function applyCellPick(state: FramesStageState, pick: CellPick, stage: 'content' | 'none' | 'keep'): FramesStageState {
  const moved = pick.frame !== state.frame || pick.layers.current !== state.layers.current;
  // 'keep': o aviso da pasta; a seleção do palco fica como estava, só o cursor, a atual e as células mudam.
  if (stage === 'keep') return { ...state, layers: pick.layers, frame: pick.frame, cells: pick.cells, subselection: moved ? null : state.subselection, pen: moved ? null : state.pen };
  const base: FramesStageState = {
    ...state,
    layers: pick.layers,
    frame: pick.frame,
    cells: pick.cells,
    subselection: moved ? null : state.subselection,
    pen: moved ? null : state.pen,
  };
  if (base.scope) {
    // A seleção de dentro com edição é fundida no grupo antes de sair da seleção.
    const doc = base.selection && stageHoldsEdits(base.selection) ? documentForSave(base.doc, base.selection, base.scope) : base.doc;
    if (pick.frame === state.frame) return { ...base, doc, selection: null };
    const out = exitScope(doc, base.scope, 0, null);
    return { ...base, doc: out.doc, scope: out.scope, selection: null };
  }
  const doc = documentForSave(base.doc, base.selection);
  const selection = stage === 'content' ? cellStageSelection(doc, pick.cells, pick.frame, pick.layers.current, false) : null;
  // Selecionar as células marca também o conteúdo dos grupos: eles esquecem a seleção de dentro.
  return { ...base, doc: stage === 'content' ? forgetContentSelections(doc, selection) : doc, selection };
}

/**
 * O clique no nome de uma linha da Timeline, inteiro. A atual e as selecionadas vêm de selectLayers; Subselection e Pen terminam se a atual
 * mudou. Na edição no lugar o original não sai: o lápis e a linha vão para a clicada, **o quadro dela fica selecionado** (Properties "Frame"),
 * e a seleção de dentro continua, sem destaque fora da camada do grupo (`unmarked`, volta ao voltar a
 * ela). Na cena a seleção é solta e o conteúdo da clicada no quadro atual fica selecionado. Não grava
 * passo (Select Layers é linha de seleção, diferença aceita do History).
 */
export function selectLayerByName(state: FramesStageState, index: number, modifier: LayerClickModifier): FramesStageState {
  const t = state.doc.timelines[0]!;
  const layers = selectLayers(t, state.layers, index, modifier);
  const other = layers.current !== state.layers.current;
  const ends = { subselection: other ? null : state.subselection, pen: other ? null : state.pen };
  const { scope } = state;
  if (scope) {
    const away = layers.current !== scope.layer;
    const selection = state.selection && (away ? { ...state.selection, unmarked: true as const } : (({ unmarked: _gone, ...rest }) => rest)(state.selection));
    return { ...state, ...ends, layers, selection, cells: layerCells(t, layers) };
  }
  const doc = state.selection ? commitStageSelection(state.doc, state.selection) : state.doc;
  // O conteúdo da camada atual no quadro fica selecionado no palco (o das outras camadas selecionadas é).
  const cells = layerCells(t, layers);
  return { ...state, ...ends, doc, layers, cells, selection: cellStageSelection(doc, cells, state.frame, layers.current, false) };
}

/**
 * Sai da edição no lugar até sobrarem `depth` níveis e acerta lápis e células. Com quadro selecionado na Timeline (`cells`)
 * lápis, linhas e células ficam; sem ele e com o grupo editado selecionado o lápis vai para a camada do grupo e, ao chegar à cena, o trecho
 * dele fica selecionado na Timeline (origin 'stage'); grupo que ficou vazio some e nada muda. Não grava passo. Sem edição devolve o estado.
 */
export function exitEditing(state: FramesStageState, depth: number): FramesStageState {
  if (!state.scope) return state;
  const out = exitScope(state.doc, state.scope, depth, state.selection);
  // A edição no lugar de um grupo de outro keyframe (scope.frame = o keyFrameId dele) volta à cena com o cursor onde estava; a seleção
  // continua no keyframe do grupo (keyFrame) e a célula é a do trecho dele (grp).
  const other = out.scope === null && !!out.selection && state.scope.frame !== state.frame;
  const selection = other ? rebaseToCursor(out.selection!, state.frame) : out.selection;
  const base: FramesStageState = { ...state, doc: out.doc, scope: out.scope, selection, subselection: null, pen: null };
  if (state.cells !== null || !selection) return base;
  const t = out.doc.timelines[0]!;
  return {
    ...base,
    layers: singleLayer(selection.layer),
    cells: out.scope === null ? stageSpanCells(t, selection.layer, mainKeyFrame(selection)) : null,
  };
}

// ---- Comandos e arraste prontos para o App ----

/** Os comandos de quadros: teclas F5, F6, F7, Shift+F5, Shift+F6 e os itens de Insert, Modify e Edit > Timeline. */
export type FrameCommand = 'insertFrame' | 'convertKeyframes' | 'convertBlankKeyframes' | 'insertKeyframe' | 'insertBlankKeyframe' | 'removeFrames' | 'clearKeyframe';

const COMMAND_ACTIONS: Readonly<Record<FrameCommand, StepAction>> = {
  insertFrame: 'frames.insert',
  convertKeyframes: 'frames.convertKeyframes',
  convertBlankKeyframes: 'frames.convertBlankKeyframes',
  insertKeyframe: 'frames.insertKeyframe',
  insertBlankKeyframe: 'frames.insertBlankKeyframe',
  removeFrames: 'frames.remove',
  clearKeyframe: 'frames.clearKeyframe',
};

/**
 * O que fazer com um comando de quadros: o passo de Desfazer a gravar (com o estado de ANTES, o que o chamador tem), o estado já solto
 * (releaseForFrames) e o resultado, que `applyFrames(released, result)` põe. null = o comando não faz nada: nada é gravado nem solto.
 */
export function planFramesCommand(state: FramesStageState, command: FrameCommand): { action: StepAction; released: FramesStageState; result: FramesResult } | null {
  const released = releaseForFrames(state);
  const t = released.doc.timelines[0]!;
  const { cells, frame, layers } = released;
  let result: FramesResult | null;
  switch (command) {
    case 'insertFrame':
      result = insertFrames(t, cells, frame);
      break;
    case 'convertKeyframes':
    case 'convertBlankKeyframes':
      result = convertToKeyframes(t, cells, frame, layers.current, command === 'convertBlankKeyframes', released.doc.library ?? []);
      break;
    case 'insertKeyframe':
    case 'insertBlankKeyframe':
      result = insertKeyframeAt(t, cells, frame, layers.current, command === 'insertBlankKeyframe', released.doc.library ?? []);
      break;
    case 'removeFrames':
      result = removeFrames(t, cells, frame);
      break;
    case 'clearKeyframe':
      result = clearKeyframes(t, cells, frame);
      break;
  }
  return result ? { action: COMMAND_ACTIONS[command], released, result } : null;
}

/** O que o soltar de um arraste de quadros pede ao App: o passo Move Frames, ou só uma seleção nova (com o aviso, se a pasta recusou). */
export type MovePlan =
  | { kind: 'moved'; action: StepAction; released: FramesStageState; result: FramesResult; layers: LayerSelection }
  | { kind: 'pick'; pick: CellPick; stage: 'content' | 'keep'; notice: boolean };

/** moveFrames com o estado já solto; null sem células. 'moved': grave `action` e aplique `applyFrames(released, result, layers)`. */
export function planMoveFrames(state: FramesStageState, from: Cell, to: FramesDrop, copy: boolean): MovePlan | null {
  if (!state.cells) return null;
  const released = releaseForFrames(state);
  const moved = moveFrames(released.doc.timelines[0]!, state.cells, state.layers, from, to, copy);
  if (moved.kind === 'moved') return { kind: 'moved', action: 'frames.move', released, result: moved.result, layers: moved.layers };
  // O aviso (pasta como destino) deixa a seleção do palco como estava.
  return { kind: 'pick', pick: moved.pick, stage: moved.kind === 'refused' ? 'keep' : 'content', notice: moved.kind === 'refused' };
}

/**
 * Depois de um Desfazer ou Refazer: o cursor limitado ao fim da linha do tempo restaurada (ela pode ter encolhido) e, na cena com células da
 * Timeline, a seleção do palco refeita pelas células no quadro do cursor, como o original (o cursor gravado era 13, a
 * linha do tempo voltou a 10 e o conteúdo do 10 aparece selecionado). Células do clique no palco, edição no lugar e sem células: a seleção restaurada (`fromCells` false).
 */
export function frameAfterRestore(
  restored: Doc,
  saved: { frame: number; cells: CellSelection | null; layers: LayerSelection },
  selection: PlacedSelection | null,
  scope: boolean,
): { frame: number; selection: PlacedSelection | null; fromCells: boolean } {
  const t = restored.timelines[0]!;
  const frame = clampCursor(t, saved.frame);
  if (scope || !saved.cells || saved.cells.origin !== 'timeline') return { frame, selection, fromCells: false };
  const current = Math.max(0, Math.min(saved.layers.current, t.layers.length - 1));
  // `fromCells`: as linhas selecionadas também são as gravadas (o clique nas células é que as escolheu, não a seleção do palco).
  return { frame, selection: cellStageSelection(restored, saved.cells, frame, current, false), fromCells: true };
}
