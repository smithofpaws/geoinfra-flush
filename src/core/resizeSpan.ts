// Resize Span: Ctrl+arrastar a ponta de um trecho da Timeline muda a duração dele. Comportamento como o original
// a alça é o keyframe ou o último quadro de um trecho de 2+ quadros; o fim
// empurra o keyframe seguinte (até 1 quadro) ou cresce/encurta a camada; o keyframe leva o conteúdo e deixa um vazio (ou estica o tween de
// antes). Código puro e imutável, no molde de moveFrames (frames.ts).

import { blankKeyframe, keyframeAt, type Keyframe, type Layer, type Timeline } from './document';
import {
  dragSelectCells,
  pressCell,
  releaseForFrames,
  selectionOfEntries,
  withLayers,
  type Cell,
  type CellPick,
  type FramesResult,
  type FramesStageState,
} from './frames';
import { isFolder, selectLayers, type LayerSelection } from './layers';

/** A alça do Resize Span: o keyframe ('start') ou o último quadro ('end') de um trecho de 2+ quadros de uma camada comum. */
export type ResizeHandle = 'start' | 'end';

export function resizeHandleAt(t: Timeline, at: Cell): ResizeHandle | null {
  const l = t.layers[at.layer];
  const key = l && !isFolder(l) ? keyframeAt(l, at.frame) : undefined;
  // Trecho de um quadro só não tem alça (a bolinha sozinha, frm*); quadro do meio e além do fim também não.
  if (!key || key.duration < 2) return null;
  if (at.frame === key.start) return 'start';
  return at.frame === key.start + key.duration - 1 ? 'end' : null;
}

/** Os keyframes novos da camada, ou null se nada muda. `q` = o quadro do soltar (índice a partir de 0). */
function resizeKeyframes(l: Layer, handle: ResizeHandle, at: number, q: number): { keyframes: Keyframe[]; position: number } | null {
  const keys = l.keyframes;
  const i = keys.findIndex((k) => at >= k.start && at < k.start + k.duration);
  const k = keys[i]!;
  const s = k.start;
  const e = k.start + k.duration - 1;
  const next = keys[i + 1];
  const prev = keys[i - 1];
  const put = (list: Keyframe[], position: number) => ({ keyframes: list, position });
  const head = keys.slice(0, i);

  if (handle === 'end') {
    if (q === e) return null;
    if (q > e) {
      // Do último trecho: a camada cresce. Com o seguinte: ele encolhe, nunca abaixo de 1 quadro, e a camada não cresce.
      if (!next) return put([...head, { ...k, duration: q - s + 1 }], q);
      const e2 = next.start + next.duration - 1;
      const end = Math.min(q, e2 - 1);
      if (end === e) return null;
      return put([...head, { ...k, duration: end - s + 1 }, { ...next, start: end + 1, duration: e2 - end }, ...keys.slice(i + 2)], end);
    }
    // q < e: o fim não passa do próprio keyframe.
    const end = Math.max(q, s);
    const shorter = { ...k, duration: end - s + 1 };
    // Último trecho: a camada encurta. Com tween, a chegada vem junto (sem keyframe vazio); sem tween, o que sobra vira um keyframe vazio.
    if (!next) return put([...head, shorter], end);
    if (k.tween !== 'none') return put([...head, shorter, { ...next, start: end + 1, duration: next.duration + (e - end) }, ...keys.slice(i + 2)], end);
    return put([...head, shorter, blankKeyframe(end + 1, e - end), next, ...keys.slice(i + 2)], end);
  }

  // Alça 'start': o keyframe leva o conteúdo (com o rótulo, o tween e as opções, `...k`).
  if (q > s) {
    const start = Math.min(q, e);
    const moved = { ...k, start, duration: e - start + 1 };
    // O trecho de antes com tween (K é a chegada) estica; senão os quadros que ficam viram um keyframe vazio.
    if (prev && prev.tween !== 'none') return put([...keys.slice(0, i - 1), { ...prev, duration: start - prev.start }, moved, ...keys.slice(i + 1)], start);
    return put([...head, blankKeyframe(s, start - s), moved, ...keys.slice(i + 1)], start);
  }
  // q <= s: com o trecho de antes, ele encolhe até 1 quadro; sem ele (ou com ele de 1 quadro) nada muda.
  if (!prev || q === s) return null;
  const start = Math.max(q, prev.start + 1);
  if (start === s) return null;
  return put([...keys.slice(0, i - 1), { ...prev, duration: start - prev.start }, { ...k, start, duration: e - start + 1 }, ...keys.slice(i + 1)], start);
}

export type ResizeSpanResult =
  // Mudou: a lista nova, células = só a alça na posição nova (âncora nela), cursor nela, stage 'content'; layers = a apertada como atual.
  | { kind: 'resized'; result: FramesResult; layers: LayerSelection }
  // Não é alça (arraste de seleção comum) ou é alça e nada muda (só a célula apertada fica selecionada).
  | { kind: 'pick'; pick: CellPick };

/**
 * Ctrl+arrastar de `from` (célula do aperto) até `to` (onde soltou; só o quadro conta, a camada é a do aperto). Fora de uma alça é o arraste
 * de seleção; numa alça que não muda nada, só selecionar a célula apertada. Não grava nada: o chamador grava o passo (planResizeSpan).
 */
export function resizeSpan(t: Timeline, layers: LayerSelection, from: Cell, to: Cell): ResizeSpanResult {
  const handle = resizeHandleAt(t, from);
  if (!handle) return { kind: 'pick', pick: dragSelectCells(t, layers, from, to) };
  const l = t.layers[from.layer]!;
  const changed = resizeKeyframes(l, handle, from.frame, Math.max(0, to.frame));
  if (!changed) return { kind: 'pick', pick: pressCell(t, null, layers, from, 'none') };
  const timeline = withLayers(t, new Map([[from.layer, { ...l, keyframes: changed.keyframes }]]));
  const target = { layer: from.layer, frame: changed.position };
  const cells = selectionOfEntries(timeline, new Map([[from.layer, [{ start: target.frame, end: target.frame + 1 }]]]), target);
  return { kind: 'resized', result: { timeline, cells, frame: target.frame, stage: 'content' }, layers: selectLayers(timeline, layers, from.layer, 'none') };
}

export type ResizePlan =
  | { kind: 'resized'; action: 'frames.resizeSpan'; released: FramesStageState; result: FramesResult; layers: LayerSelection }
  | { kind: 'pick'; pick: CellPick };

/** resizeSpan com o estado já solto (como planMoveFrames): 'resized' pede `checkpoint(action)` e `applyFrames(released, result, layers)`. */
export function planResizeSpan(state: FramesStageState, from: Cell, to: Cell): ResizePlan {
  const released = releaseForFrames(state);
  const r = resizeSpan(released.doc.timelines[0]!, state.layers, from, to);
  return r.kind === 'resized' ? { kind: 'resized', action: 'frames.resizeSpan', released, result: r.result, layers: r.layers } : r;
}
