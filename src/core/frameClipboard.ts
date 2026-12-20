// Copiar, colar, cortar e limpar quadros, Select All Frames, Reverse Frames e os rótulos de quadro: a regra de cada comando, a habilitação
// Segue o original. Código puro e imutável; o "kit de quadros" (Slot, rebuild, settle)
// é o, em frames.ts, que não conhece este módulo.

import { blankKeyframe, classicOptionsOf, keyframeAt, layerFrameCount, timelineFrameCount, tweenPartOf, withTweenPart, type TweenPart, type Doc, type FrameElement, type FrameLabel, type FrameLabelType, type Keyframe, type Layer, type SymbolItem, type Timeline } from './document';
import {
  clampCursor,
  entriesOf,
  extendTo,
  framePanelShown,
  ordinary,
  pressCell,
  rebuild,
  releaseForFrames,
  selectionOfEntries,
  settle,
  slotsOf,
  spanCount,
  spanHas,
  withLayers,
  type Cell,
  type CellPick,
  type CellSelection,
  type Entries,
  type FrameSpan,
  type FramesResult,
  type FramesStageState,
  type Slot,
} from './frames';
import { mirrorCustomEase } from './ease';
import { synchronizeLayer } from './looping';
import type { StepAction } from './historyPanel';
import { insertLayerBelow, singleLayer, type LayerSelection } from './layers';
import { resolveInstances } from './symbol';
import { symbolDependsOn } from './symbolEdit';
import { tidySeparators } from './menuPrune';
import { classicTweenEnabled, removeTweenEnabled, shapeTweenEnabled } from './tweenFrames';

// ---- Clipboard ----

/**
 * Os quadros copiados (Copy Frames, Cut Frames): uma linha por camada comum com células, de cima para baixo. Cada linha são keyframes
 * contíguos a partir do quadro 0 (o 1º é keyframe), com rótulo pela regra do `rebuild`. Do programa: fora do documento, do arquivo e do
 * Desfazer (o Ctrl+Z do Copy Frames não o esvazia). Imutável.
 */
export interface FramesClipboard {
  readonly rows: readonly (readonly Keyframe[])[];
}

/** As faixas da linha que caem dentro da camada (quadro < `len`), cortadas no fim dela. */
const inside = (spans: readonly FrameSpan[], len: number): FrameSpan[] => spans.flatMap((s) => (s.start < len ? [{ start: s.start, end: Math.min(s.end, len) }] : []));

/** Alguma camada comum tem uma célula dentro dela. */
const anyInside = (t: Timeline, entries: Entries): boolean => [...ordinary(t, entries)].some(([i, spans]) => spans[0]!.start < layerFrameCount(t.layers[i]!));

/** Copy Frames: as linhas das células de `t` (já com a seleção fundida). null sem célula dentro de alguma camada comum (item desabilitado). */
export function copyFrames(t: Timeline, cells: CellSelection | null): FramesClipboard | null {
  const entries = ordinary(t, entriesOf(t, cells));
  if (!anyInside(t, entries)) return null;
  const rows: Keyframe[][] = [];
  for (const [i, spans] of [...entries].sort((a, b) => a[0] - b[0])) {
    const l = t.layers[i]!;
    const [first, end] = [spans[0]!.start, spans.at(-1)!.end];
    const slots = slotsOf(l);
    // Células além do fim continuam o último trecho (camada sem quadros: keyframe vazio).
    extendTo(slots, end);
    // O 1º quadro vira keyframe com o conteúdo que valia ali; se era comum, o começo é um corte (o rótulo só vai se o keyframe saiu).
    const line = slots.slice(first, end).map((s, k): Slot => (k === 0 && !s.head ? { src: s.src, head: true, split: true } : s));
    rows.push(rebuild({ ...l, keyframes: [] }, line).keyframes);
  }
  return { rows };
}

/** Os quadros de uma linha do clipboard como quadros novos: keyframes novos a cada colagem (a cópia não depende do original). */
const lineSlots = (row: readonly Keyframe[]): Slot[] =>
  row.flatMap((k) => {
    const src: Keyframe = { ...k, elements: [...k.elements] };
    return Array.from({ length: k.duration }, (_, i) => ({ src, head: i === 0 }));
  });

/**
 * As células `spans` (já cortadas na camada) viram, cada faixa contígua, um keyframe vazio que a cobre (só o primeiro quadro é cabeça); o primeiro
 * quadro que sobra depois de cada faixa, se era comum, vira keyframe com o próprio conteúdo (corte). Muda `slots`.
 */
function clearSlots(slots: Slot[], spans: readonly FrameSpan[]): void {
  for (const s of spans) {
    const blank = blankKeyframe(s.start);
    for (let c = s.start; c < s.end; c++) slots[c] = { src: blank, head: c === s.start };
    const after = slots[s.end];
    if (after && !after.head) slots[s.end] = { src: after.src, head: true, split: true };
  }
}

/** Clear Frames: cada faixa contígua de células de dentro vira um keyframe vazio; o 1º comum depois vira keyframe. Stage 'none'; células iguais. null = nada a limpar. */
export function clearFrames(t: Timeline, cells: CellSelection | null, cursor: number): FramesResult | null {
  const changed = new Map<number, Layer>();
  for (const [i, spans] of ordinary(t, entriesOf(t, cells))) {
    const l = t.layers[i]!;
    const clipped = inside(spans, layerFrameCount(l));
    if (clipped.length === 0) continue;
    const slots = slotsOf(l);
    clearSlots(slots, clipped);
    changed.set(i, rebuild(l, slots));
  }
  if (changed.size === 0) return null;
  const next = withLayers(t, changed);
  return { timeline: next, cells, frame: clampCursor(next, cursor), stage: 'none' };
}

/** Cut Frames: copyFrames + clearFrames num resultado só. null nas mesmas condições do Clear (o clipboard não muda). */
export function cutFrames(t: Timeline, cells: CellSelection | null, cursor: number): { result: FramesResult; clipboard: FramesClipboard } | null {
  const result = clearFrames(t, cells, cursor);
  const clipboard = result && copyFrames(t, cells);
  return result && clipboard ? { result, clipboard } : null;
}

/** O que o Paste dá: o resultado (com a seleção de linhas: a camada nova, se nasceu) ou a recusa da pasta (o aviso, nada muda, sem passo). */
export type PasteOutcome = { kind: 'pasted'; result: FramesResult; layers: LayerSelection } | { kind: 'folder' };

/** Uma célula só, dentro da camada: a célula sai, a linha entra e os quadros comuns seguintes continuam o último keyframe colado; além do fim estica. */
function pasteOne(l: Layer, c: number, row: readonly Keyframe[]): Layer {
  const slots = slotsOf(l);
  const line = lineSlots(row);
  if (c < slots.length) return rebuild(l, settle([...slots.slice(0, c), ...line, ...slots.slice(c + 1)]));
  extendTo(slots, c);
  return rebuild(l, [...slots, ...line]);
}

/** Várias células: saem as de dentro da camada e a linha entra na primeira; o 1º comum que sobra de cada faixa vira keyframe com o próprio conteúdo. */
function pasteMany(l: Layer, spans: readonly FrameSpan[], row: readonly Keyframe[]): Layer {
  const slots = slotsOf(l);
  const first = spans[0]!.start;
  const line = lineSlots(row);
  if (first >= slots.length) {
    extendTo(slots, first);
    return rebuild(l, [...slots, ...line]);
  }
  const kept: Slot[] = [];
  let cut = false;
  slots.forEach((s, c) => {
    if (spanHas(spans, c)) {
      cut = true;
      return;
    }
    kept.push(cut && !s.head ? { src: s.src, head: true, split: true } : s);
    cut = false;
  });
  kept.splice(first, 0, ...line);
  return rebuild(l, kept);
}

/**
 * Camada selecionada sem linha do clipboard (mais camadas que linhas: as `w` células viram keyframe vazio e o trecho que vem
 * depois ganha W − w quadros (W = a linha mais larga). Camada sem linha cuja primeira célula está além do fim: não muda.
 */
function pasteNothing(l: Layer, spans: readonly FrameSpan[], width: number): Layer {
  const slots = slotsOf(l);
  const clipped = inside(spans, slots.length);
  if (clipped.length === 0) return l;
  const [end, w] = [clipped[0]!.end, spanCount(clipped)];
  clearSlots(slots, clipped);
  const extra = width - w;
  if (extra > 0) {
    if (end < slots.length) slots.splice(end + 1, 0, ...Array.from({ length: extra }, () => ({ src: slots[end]!.src, head: false })));
    else slots.push(...Array.from({ length: extra }, () => ({ src: slots[end - 1]!.src, head: false })));
  }
  return rebuild(l, slots);
}

/**
 * Paste Frames: os dois regimes (uma célula; várias), além do fim, linhas a mais em camadas novas
 * (insertLayerBelow), camadas a mais pela Diferença 2. Cada colagem usa keyframes novos. Stage 'none'; células iguais; cursor
 * clampCursor(t de antes). null sem células ou sem clipboard. Não resolve instâncias (quem resolve é o plano, com a Library).
 */
export function pasteFrames(t: Timeline, cells: CellSelection | null, cursor: number, layers: LayerSelection, clipboard: FramesClipboard | null): PasteOutcome | null {
  const all = entriesOf(t, cells);
  if (!clipboard || all.size === 0) return null;
  const targets = [...all].sort((a, b) => a[0] - b[0]);
  // Uma pasta entre as linhas selecionadas (aberta ou fechada): o aviso, nada muda.
  if (targets.some(([i]) => t.layers[i]!.layerType === 'folder')) return { kind: 'folder' };
  const single = targets.length === 1 && spanCount(targets[0]![1]) === 1;
  const width = Math.max(0, ...clipboard.rows.map((row) => row.reduce((n, k) => n + k.duration, 0)));
  const changed = new Map<number, Layer>();
  targets.forEach(([i, spans], n) => {
    const l = t.layers[i]!;
    const row = clipboard.rows[n];
    if (!row) changed.set(i, pasteNothing(l, spans, width));
    else changed.set(i, single ? pasteOne(l, spans[0]!.start, row) : pasteMany(l, spans, row));
  });
  let timeline = withLayers(t, changed);
  let current = layers;
  // Linhas a mais: camadas novas logo abaixo da última camada de destino, vazias até a coluna de colar (a da última de destino).
  const [last, lastSpans] = targets.at(-1)!;
  const column = lastSpans[0]!.start;
  let at = last;
  for (const row of clipboard.rows.slice(targets.length)) {
    const keys: Keyframe[] = [...(column > 0 ? [blankKeyframe(0, column)] : []), ...row.map((k) => ({ ...k, start: column + k.start, elements: [...k.elements] }))];
    const made = insertLayerBelow(timeline, at, keys);
    timeline = made.timeline;
    at = made.index;
    current = singleLayer(at);
  }
  return { kind: 'pasted', result: { timeline, cells, frame: clampCursor(t, cursor), stage: 'none' }, layers: current };
}

/** As camadas comuns com células: os trechos (índices em `keyframes`) que as células de dentro tocam. */
function touchedRuns(l: Layer, spans: readonly FrameSpan[]): number[] {
  const clipped = inside(spans, layerFrameCount(l));
  return l.keyframes.flatMap((k, idx) => (clipped.some((s) => s.start < k.start + k.duration && s.end > k.start) ? [idx] : []));
}

/** O keyframe `k` de novo em `start` com `duration`, o tween dado (null = sem), o rótulo e o som só se `label`; os objetos de conteúdo são os mesmos. */
function reshaped(k: Keyframe, start: number, duration: number, tween: TweenPart | null, label: boolean): Keyframe {
  // Reverse Frames não leva os hints (o par mudaria de sentido).
  const { label: own, sound: ownSound, ease: _e, blend: _b, classic: _c, hints: _h, tween: _t, ...bare } = k;
  return withTweenPart({ ...bare, tween: 'none', start, duration, ...(label && own ? { label: own } : {}), ...(label && ownSound ? { sound: ownSound } : {}) }, tween);
}

/**
 * O tween de `k` como vai para o keyframe novo ao inverter: o Classic sai espelhado (o Ease troca de sinal, o Custom Ease é espelhado e CW
 * vira CCW: ct-frames-probe › reverseAll, o movimento exato de trás para a frente); o Shape continua como estava (Ease mantido, não conferido).
 */
function reversedTween(k: Keyframe): TweenPart {
  const part = tweenPartOf(k);
  if (k.tween !== 'classic') return part;
  const c = classicOptionsOf(k);
  const rotate = c.rotate === 'cw' ? 'ccw' : c.rotate === 'ccw' ? 'cw' : c.rotate;
  return { tween: 'classic', ...(k.ease ? { ease: -k.ease } : {}), classic: { ...c, rotate, ...(c.customEase ? { customEase: mirrorCustomEase(c.customEase) } : {}) } };
}

/**
 * Os trechos `run` (um intervalo de keyframes da camada) em ordem inversa. Sem tween é o: cada trecho anda inteiro, com a duração. Um
 * Shape Tween de K para o keyframe seguinte K', com os dois no intervalo, vira um tween de K' para K com a duração do trecho de K: o quadro f do
 * intervalo passa a mostrar o que o quadro F0 + F1 − f mostrava (st-probe-frames › reverse). O tween (tipo, Ease, Blend) vai para o keyframe que
 * agora guarda K'; se o trecho de K' tinha d' > 1 quadros, os d' − 1 primeiros ficam num keyframe parado com o mesmo conteúdo (e o rótulo).
 * Tween cuja chegada está fora do intervalo, ou sem chegada: inverte como trecho comum, sem o tween. Só o caso de dois keyframes foi conferido.
 */
function reversedRuns(run: readonly Keyframe[], firstStart: number): Keyframe[] {
  const inRange = (j: number): boolean => j >= 0 && j < run.length - 1 && run[j]!.tween !== 'none';
  const out: Keyframe[] = [];
  let start = firstStart;
  const put = (k: Keyframe, duration: number, tween: TweenPart | null, label: boolean) => {
    out.push(reshaped(k, start, duration, tween, label));
    start += duration;
  };
  for (let j = run.length - 1; j >= 0; j--) {
    const k = run[j]!;
    const arrivalOf = j > 0 && inRange(j - 1) ? run[j - 1]! : null;
    const ownTween = inRange(j);
    if (arrivalOf) {
      // K' é o começo do tween novo (duração de K); os quadros dele antes disso ficam parados (nenhum se ele mesmo tinha tween).
      const hold = ownTween ? 0 : k.duration - 1;
      if (hold > 0) put(k, hold, null, true);
      put(k, arrivalOf.duration, reversedTween(arrivalOf), hold === 0);
    } else put(k, ownTween ? 1 : k.duration, null, true);
  }
  return out;
}

/** Reverse Frames: em cada camada, do 1º ao último trecho tocado pelas células de dentro, em ordem inversa. null se nenhuma camada tem dois trechos tocados. Stage 'none'. */
export function reverseFrames(t: Timeline, cells: CellSelection | null, cursor: number): FramesResult | null {
  const changed = new Map<number, Layer>();
  for (const [i, spans] of ordinary(t, entriesOf(t, cells))) {
    const l = t.layers[i]!;
    const touched = touchedRuns(l, spans);
    if (touched.length < 2) continue;
    const [from, to] = [touched[0]!, touched.at(-1)!];
    const run = l.keyframes.slice(from, to + 1);
    const hasTween = run.some((k, j) => j < run.length - 1 && k.tween !== 'none');
    let start = l.keyframes[from]!.start;
    const reversed = hasTween
      ? reversedRuns(run, start)
      : [...run].reverse().map((k) => {
          // Um Shape Tween cuja chegada está fora do intervalo (só o último trecho pode) anda como trecho comum, sem o tween.
          const moved = k.tween !== 'none' ? reshaped(k, start, k.duration, null, true) : k.start === start ? k : { ...k, start };
          start += k.duration;
          return moved;
        });
    changed.set(i, { ...l, keyframes: [...l.keyframes.slice(0, from), ...reversed, ...l.keyframes.slice(to + 1)] });
  }
  if (changed.size === 0) return null;
  const next = withLayers(t, changed);
  return { timeline: next, cells, frame: clampCursor(next, cursor), stage: 'none' };
}

/**
 * Synchronize Symbols: em cada camada comum com dois trechos tocados ou mais, `synchronizeLayer` do primeiro ao último trecho tocado (o mesmo intervalo do
 * Reverse Frames). null se nenhuma camada mudou (sem passo, como o original com a partida trocada ou na segunda vez seguida). Stage 'content': a seleção do palco é a do
 * conteúdo das células, como antes do comando; células, cursor e camada atual ficam.
 */
export function synchronizeSymbols(t: Timeline, cells: CellSelection | null, cursor: number, library: readonly SymbolItem[]): FramesResult | null {
  const changed = new Map<number, Layer>();
  for (const [i, spans] of ordinary(t, entriesOf(t, cells))) {
    const l = t.layers[i]!;
    const touched = touchedRuns(l, spans);
    if (touched.length < 2) continue;
    const next = synchronizeLayer(l, touched[0]!, touched.at(-1)!, library);
    if (next !== l) changed.set(i, next);
  }
  if (changed.size === 0) return null;
  return { timeline: withLayers(t, changed), cells, frame: cursor, stage: 'content' };
}

/** Select All Frames: 0 até o fim da linha do tempo em todas as linhas (null se ela não tem quadros), âncora null; linhas e cursor iguais. */
export function selectAllFrames(t: Timeline, layers: LayerSelection, cursor: number): CellPick {
  const end = timelineFrameCount(t);
  const entries: Entries = new Map(end > 0 ? t.layers.map((_, i) => [i, [{ start: 0, end }]]) : []);
  return { cells: selectionOfEntries(t, entries, null), layers, frame: cursor };
}

// ---- Rótulos ----

/** O que a seção LABEL do Properties mostra. */
export interface LabelField {
  /** O Name: o nome do rótulo, com "//" na frente num Comment; '' sem rótulo ou com rótulos diferentes. */
  text: string;
  /** O Type mostrado ('name' sem rótulo). */
  type: FrameLabelType;
  /** Keyframes que as células de dentro das camadas comuns tocam: só 1 edita; 0 (célula de pasta) desabilita o campo. */
  keyframes: number;
  /** O Type habilita: um keyframe, com rótulo. */
  typeEnabled: boolean;
}

/** Os keyframes (por camada e posição) que as células de dentro das camadas comuns tocam. */
function touchedKeyframes(t: Timeline, cells: CellSelection | null): { layer: number; index: number; key: Keyframe }[] {
  return [...ordinary(t, entriesOf(t, cells))].flatMap(([i, spans]) => touchedRuns(t.layers[i]!, spans).map((index) => ({ layer: i, index, key: t.layers[i]!.keyframes[index]! })));
}

const sameLabel = (a: FrameLabel | undefined, b: FrameLabel | undefined): boolean => (!a || !b ? !a && !b : a.name === b.name && a.type === b.type);

/** null quando o Properties não mostra "Frame" (framePanelShown falso). */
export function labelField(t: Timeline, cells: CellSelection | null): LabelField | null {
  if (!framePanelShown(t, cells)) return null;
  const touched = touchedKeyframes(t, cells);
  const first = touched[0]?.key.label;
  const common = touched.length > 0 && touched.every((x) => sameLabel(x.key.label, first));
  const label = common ? first : undefined;
  return {
    text: label ? (label.type === 'comment' ? `//${label.name}` : label.name) : '',
    type: label?.type ?? 'name',
    keyframes: touched.length,
    typeEnabled: touched.length === 1 && !!label,
  };
}

/** O texto do Name como rótulo: "//x" → Comment "x"; sem "//", o tipo de agora (Comment vira Name); '' ou "//" → null (sem rótulo). */
export function labelFromText(text: string, current: FrameLabelType): FrameLabel | null {
  if (text.startsWith('//')) return text.length > 2 ? { name: text.slice(2), type: 'comment' } : null;
  return text === '' ? null : { name: text, type: current === 'comment' ? 'name' : current };
}

export type LabelEdit = { kind: 'text'; text: string } | { kind: 'type'; type: FrameLabelType };

/** O keyframe com o rótulo dado (null tira); nunca `label: undefined`. */
function withLabel(k: Keyframe, label: FrameLabel | null): Keyframe {
  const { label: _old, ...bare } = k;
  return label ? { ...bare, label } : bare;
}

/**
 * Name (Enter, perder o foco) ou Type: só com um keyframe tocado; o mesmo rótulo de antes, Type sem rótulo, ou vários keyframes → null
 * (nada, sem passo). Stage 'keep', células e cursor iguais.
 */
export function editFrameLabel(t: Timeline, cells: CellSelection | null, cursor: number, edit: LabelEdit): FramesResult | null {
  const touched = touchedKeyframes(t, cells);
  if (touched.length !== 1 || !framePanelShown(t, cells)) return null;
  const { layer, index, key } = touched[0]!;
  let next: FrameLabel | null;
  if (edit.kind === 'text') next = labelFromText(edit.text, key.label?.type ?? 'name');
  else next = key.label ? { name: key.label.name, type: edit.type } : null;
  if (edit.kind === 'type' && !key.label) return null;
  if (sameLabel(key.label, next ?? undefined)) return null;
  const l = t.layers[layer]!;
  const timeline = withLayers(t, new Map([[layer, { ...l, keyframes: l.keyframes.map((k, i) => (i === index ? withLabel(k, next) : k)) }]]));
  return { timeline, cells, frame: cursor, stage: 'keep' };
}

/** O rótulo do keyframe que vale no quadro `frame` da camada `layer` (null tira). Para a montagem das cenas e os testes. */
export function setKeyframeLabel(t: Timeline, layer: number, frame: number, label: FrameLabel | null): Timeline {
  const l = t.layers[layer];
  const key = l && keyframeAt(l, frame);
  if (!l || !key) return t;
  return withLayers(t, new Map([[layer, { ...l, keyframes: l.keyframes.map((k) => (k === key ? withLabel(k, label) : k)) }]]));
}

// ---- Menus ----

/** Os itens de quadros: o menu da célula na ordem do original e os de Edit/Modify > Timeline com o mesmo rótulo. */
export type FrameMenuItem =
  | 'Create Motion Tween' | 'Create Shape Tween' | 'Create Classic Tween' | 'Remove Tween'
  | 'Insert Frame' | 'Remove Frames'
  | 'Insert Keyframe' | 'Insert Blank Keyframe' | 'Clear Keyframe' | 'Convert to Keyframes' | 'Convert to Blank Keyframes'
  | 'Cut Frames' | 'Copy Frames' | 'Paste Frames' | 'Clear Frames' | 'Select All Frames'
  | 'Copy Motion' | 'Copy Motion as ActionScript 3.0...' | 'Paste Motion' | 'Paste Motion Special...'
  | 'Reverse Frames' | 'Synchronize Symbols' | 'Actions';

export const FRAME_CONTEXT_MENU: readonly (FrameMenuItem | 'separator')[] = [
  'Create Motion Tween', 'Create Shape Tween', 'Create Classic Tween', 'separator',
  'Insert Frame', 'Remove Frames', 'separator',
  'Insert Keyframe', 'Insert Blank Keyframe', 'Clear Keyframe', 'Convert to Keyframes', 'Convert to Blank Keyframes', 'separator',
  'Cut Frames', 'Copy Frames', 'Paste Frames', 'Clear Frames', 'Select All Frames', 'separator',
  'Copy Motion', 'Copy Motion as ActionScript 3.0...', 'Paste Motion', 'Paste Motion Special...', 'separator',
  'Reverse Frames', 'Synchronize Symbols', 'separator',
  'Actions',
];

/**
 * O menu da célula como o original o mostra: com tween num trecho tocado, o primeiro item (Create Motion Tween) é trocado por Remove Tween
 *. Fica aqui, junto da constante: este módulo importa tweenFrames.ts e não o contrário (sem ciclo).
 */
export function frameContextMenu(t: Timeline, cells: CellSelection | null, hidden?: ReadonlySet<FrameMenuItem>): readonly (FrameMenuItem | 'separator')[] {
  const list = removeTweenEnabled(t, cells) ? FRAME_CONTEXT_MENU.map((item) => (item === 'Create Motion Tween' ? 'Remove Tween' : item)) : FRAME_CONTEXT_MENU;
  // Depois da troca (Remove Tween fica); sem `hidden` a lista de hoje.
  if (hidden === undefined || hidden.size === 0) return list;
  return tidySeparators(list.filter((item) => item === 'separator' || !hidden.has(item)));
}

/** Habilitam como no original e não fazem nada. Vazio (o Synchronize Symbols passou a agir); a constante fica para o próximo item que habilite sem ação. */
export const INERT_FRAME_MENU_ITEMS: ReadonlySet<FrameMenuItem> = new Set<FrameMenuItem>();

/**
 * Os itens habilitados pela seleção de células e por haver clipboard. Motion, Create Motion Tween e Actions nunca (fora do
 * escopo; o original habilita Create Motion Tween e Actions).
 */
export function frameMenuEnabled(t: Timeline, cells: CellSelection | null, hasClipboard: boolean): ReadonlySet<FrameMenuItem> {
  const all = entriesOf(t, cells);
  const rows = ordinary(t, all);
  const hasCells = all.size > 0;
  const within = anyInside(t, all);
  const folderCell = [...all].some(([i]) => t.layers[i]!.layerType === 'folder');
  const keyframeCell = [...rows].some(([i, spans]) => inside(spans, layerFrameCount(t.layers[i]!)).some((s) => t.layers[i]!.keyframes.some((k) => k.start >= s.start && k.start < s.end)));
  const twoRuns = [...rows].some(([i, spans]) => touchedRuns(t.layers[i]!, spans).length >= 2);
  const on = new Set<FrameMenuItem>(['Insert Frame', 'Insert Keyframe', 'Insert Blank Keyframe', 'Convert to Keyframes', 'Convert to Blank Keyframes', 'Select All Frames']);
  if (!hasCells || within || folderCell) on.add('Remove Frames');
  if (within) for (const item of ['Cut Frames', 'Copy Frames', 'Clear Frames'] as const) on.add(item);
  // Os tweens seguem os trechos tocados.
  if (shapeTweenEnabled(t, cells)) on.add('Create Shape Tween');
  if (classicTweenEnabled(t, cells)) on.add('Create Classic Tween');
  if (removeTweenEnabled(t, cells)) on.add('Remove Tween');
  if (hasCells && hasClipboard) on.add('Paste Frames');
  if (keyframeCell) on.add('Clear Keyframe');
  if (twoRuns) {
    on.add('Reverse Frames');
    on.add('Synchronize Symbols');
  }
  return on;
}

/** Botão direito numa célula: dentro da seleção → null (mantém tudo); fora → pressCell 'none'. */
export function contextPressCell(t: Timeline, cells: CellSelection | null, layers: LayerSelection, at: Cell): CellPick | null {
  const spans = cells?.rows[t.layers[at.layer]?.id ?? ''];
  if (spans && spanHas(spans, at.frame)) return null;
  return pressCell(t, cells, layers, at, 'none');
}

// ---- Orquestração ----

/** Alguma instância da linha do tempo é de um símbolo que depende de `host`. */
function pastesCycle(t: Timeline, doc: Doc, host: string): boolean {
  const walk = (list: readonly FrameElement[]): boolean => list.some((e) => (e.instance ? symbolDependsOn(doc, e.instance.symbolId, host) : walk(e.elements)));
  return t.layers.some((l) => l.keyframes.some((k) => walk(k.elements)));
}

export type ClipboardCommand = 'copyFrames' | 'cutFrames' | 'pasteFrames' | 'clearFrames' | 'reverseFrames' | 'synchronizeSymbols';
export type ClipboardPlan =
  /** Grave `action` (estado de ANTES), aplique `applyFrames(released, result, layers)` e guarde `clipboard` (o de antes quando o comando não copia). */
  | { kind: 'step'; action: StepAction; released: FramesStageState; result: FramesResult; layers?: LayerSelection; clipboard: FramesClipboard | null }
  /** Paste numa linha de pasta: o aviso; nada muda e nada é gravado. */
  | { kind: 'folder' }
  /** O Paste poria um símbolo dentro de si: o aviso; nada muda e nada é gravado. */
  | { kind: 'cycle' };

/**
 * Copy: `released` = o próprio estado (nada solto), lê `releaseForFrames(state).doc`, result com a mesma lista e stage 'keep'. Cut, Paste,
 * Clear e Reverse: `releaseForFrames(state)` e a função do comando; o Paste passa a lista nova por `resolveInstances` com a Library do
 * documento. null = nada, sem passo e sem soltar.
 */
export function planClipboardCommand(state: FramesStageState, command: ClipboardCommand, clipboard: FramesClipboard | null, host: string | null = null): ClipboardPlan | null {
  if (command === 'copyFrames') {
    const copied = copyFrames(releaseForFrames(state).doc.timelines[0]!, state.cells);
    if (!copied) return null;
    const result: FramesResult = { timeline: state.doc.timelines[0]!, cells: state.cells, frame: state.frame, stage: 'keep' };
    return { kind: 'step', action: 'frames.copy', released: state, result, clipboard: copied };
  }
  const released = releaseForFrames(state);
  const t = released.doc.timelines[0]!;
  const { cells, frame, layers } = released;
  switch (command) {
    case 'cutFrames': {
      const cut = cutFrames(t, cells, frame);
      return cut ? { kind: 'step', action: 'frames.cut', released, result: cut.result, clipboard: cut.clipboard } : null;
    }
    case 'clearFrames': {
      const result = clearFrames(t, cells, frame);
      return result ? { kind: 'step', action: 'frames.clear', released, result, clipboard } : null;
    }
    case 'reverseFrames': {
      const result = reverseFrames(t, cells, frame);
      return result ? { kind: 'step', action: 'frames.reverse', released, result, clipboard } : null;
    }
    case 'synchronizeSymbols': {
      const result = synchronizeSymbols(t, cells, frame, released.doc.library ?? []);
      return result ? { kind: 'step', action: 'frames.synchronize', released, result, clipboard } : null;
    }
    case 'pasteFrames': {
      const outcome = pasteFrames(t, cells, frame, layers, clipboard);
      if (!outcome) return null;
      if (outcome.kind === 'folder') return { kind: 'folder' };
      // Colar instância do símbolo editado (ou de um que o contém) dentro dele: aviso, sem passo.
      if (host !== null && pastesCycle(outcome.result.timeline, released.doc, host)) return { kind: 'cycle' };
      // Instância cujo símbolo foi apagado depois da cópia sai ao colar.
      const resolved = resolveInstances({ ...released.doc, timelines: [outcome.result.timeline] }).timelines[0]!;
      return { kind: 'step', action: 'frames.paste', released, result: { ...outcome.result, timeline: resolved }, layers: outcome.layers, clipboard };
    }
  }
}

/** O rótulo: `released` = o próprio estado; action 'frames.label'. null = nada. */
export function planFrameLabel(state: FramesStageState, edit: LabelEdit): { action: StepAction; released: FramesStageState; result: FramesResult } | null {
  const result = editFrameLabel(state.doc.timelines[0]!, state.cells, state.frame, edit);
  return result ? { action: 'frames.label', released: state, result } : null;
}
