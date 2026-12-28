// Edit Multiple Frames: os keyframes entre os marcadores do onion aparecem no palco e podem ser selecionados, movidos, apagados e
// repintados juntos. Regra como o original. Puro e imutável.
//
// Dois conjuntos de keyframes, como no original: o DESENHO usa os que começam no intervalo mais o do quadro atual; a SELEÇÃO usa os que cobrem algum
// quadro do intervalo (inclusive o que começa antes e não aparece). O estado do botão vive em `OnionSkin.editMultiple` (onion.ts).

import { isInterpolatedFrame, keyframeAt, frameContentAt, setLayerShape, timelineFrameCount, type Doc, type FrameContent, type Keyframe, type Layer, type Timeline } from './document';
import { hasShapeParts, type FrameSelection } from './group';
import { currentFrameOnlyRows, maskRoles } from './mask';
import { firstRangeFrame, type ShownOptions } from './looping';
import type { ToolId } from './tools';
import { onionRange, type OnionDraw, type OnionLayer, type OnionRange, type OnionSkin } from './onion';
import { commitSelection, placeStageSelection, selectionHoldsEdits, stagePartFrame, stageParts, isMultiFrame, type PlacedSelection, type StagePart } from './selection';

/** Um keyframe que o palco pode pegar: a camada e o quadro que o identifica (keyFrameId). */
export interface StageKey {
  readonly layer: number;
  readonly frame: number;
}

/**
 * O quadro que identifica o keyframe `k` da camada: `cursor` se k o cobre e o cursor não é quadro interpolado (assim a parte do quadro atual
 * continua sendo a de sempre, `partOn(sel, layer, cursor)`), senão `k.start`.
 */
export function keyFrameId(layer: Layer, k: Keyframe, cursor: number): number {
  return cursor >= k.start && cursor < k.start + k.duration && !isInterpolatedFrame(layer, cursor) ? cursor : k.start;
}

/** Fora do modo: as camadas que o palco pega no `frame` (pickableLayers), cada uma com o próprio quadro. */
export function currentKeys(timeline: Timeline, frame: number): StageKey[] {
  return timeline.layers.flatMap((l, i) => (l.visible && !l.locked && layerPicksAt(l, frame) ? [{ layer: i, frame }] : []));
}

/** Como pickableLayers: keyframe que cobre o quadro e quadro não interpolado. */
const layerPicksAt = (l: Layer, frame: number): boolean => l.keyframes.some((k) => frame >= k.start && frame < k.start + k.duration) && !isInterpolatedFrame(l, frame);

/** O que o modo mostra e deixa pegar no quadro `frame`. */
export interface MultiFrameView {
  /** O quadro do cursor. */
  readonly frame: number;
  /** Por linha com keyframe em `frame`, menos as que mostram só o quadro atual: o quadro cujo símbolo ela mostra, max(começo, começo do intervalo). */
  readonly at: ReadonlyMap<number, number>;
  /** onionRange do onion no quadro (cortado). */
  readonly range: OnionRange;
  /**
   * Por linha da Timeline (mesmo índice): os keyFrameId dos keyframes desenhados opacos, na ordem de desenho (do primeiro quadro ao último, o atual
   * no lugar). Pasta, escondida e máscara escondida pelo cadeado (maskRoles 'hidden'): []. Entra o keyframe que começa em [range.start, range.end]
   * e o que cobre `frame` sem tween: o de um tween que começa antes do intervalo não aparece, nem com o cursor dentro dele. Travada e camada acima
   * de máscara escondida (currentFrameOnlyRows): [frame], ou [] se nenhum keyframe cobre `frame`; é o quadro atual como com o modo desligado,
   * também no meio de um tween (o palco desenha o interpolado).
   */
  readonly drawn: readonly (readonly number[])[];
  /**
   * Os keyframes que a seleção alcança, na ordem do teste de clique: primeiro os que estão em `drawn` (o que se vê ganha do que não se vê, mesmo
   * de outra camada), depois os demais; em cada grupo, camada de cima primeiro (índice crescente) e, na camada, do último começo para o primeiro.
   * Só camadas visíveis, destravadas, não pasta, com keyframe que cobre algum quadro de `range`.
   */
  readonly keys: readonly StageKey[];
}

/** null = o modo não vale: desligado, onionRange vazio ou `frame` fora do intervalo (âncora com o cursor fora). */
export function multiFrameView(timeline: Timeline, frame: number, onion: OnionSkin): MultiFrameView | null {
  if (!onion.editMultiple) return null;
  const range = onionRange(onion, frame, timelineFrameCount(timeline));
  if (!range || frame < range.start || frame > range.end) return null;
  const roles = maskRoles(timeline);
  const only = currentFrameOnlyRows(timeline);
  const at = new Map<number, number>();
  const drawn = timeline.layers.map((layer, row): number[] => {
    if (layer.layerType === 'folder' || !layer.visible || roles[row]!.kind === 'hidden') return [];
    const current = keyframeAt(layer, frame);
    if (only[row]) return current ? [frame] : [];
    // Antes do filtro: o keyframe do cursor que não aparece ainda precisa de um quadro coerente para a seleção.
    if (current) at.set(row, firstRangeFrame(current, range));
    const ids: number[] = [];
    for (const k of layer.keyframes) {
      const last = k.start + k.duration - 1;
      const covers = frame >= k.start && frame <= last;
      const starts = k.start >= range.start && k.start <= range.end;
      if (!starts && !(covers && k.tween === 'none')) continue;
      ids.push(keyFrameId(layer, k, frame));
    }
    return ids;
  });
  const shown: StageKey[] = [];
  const unshown: StageKey[] = [];
  timeline.layers.forEach((layer, i) => {
    if (layer.layerType === 'folder' || !layer.visible || layer.locked) return;
    const covering = layer.keyframes.filter((k) => k.start <= range.end && k.start + k.duration - 1 >= range.start);
    for (const k of covering.reverse()) {
      const id = keyFrameId(layer, k, frame);
      (drawn[i]!.includes(id) ? shown : unshown).push({ layer: i, frame: id });
    }
  });
  return { frame, at, range, drawn, keys: [...shown, ...unshown] };
}

/** Um passo do desenho de uma linha do palco. */
export type StageStep = { readonly kind: 'layer'; readonly at: number } | { readonly kind: 'onion'; readonly draw: OnionDraw };

/**
 * O que o palco pinta da linha, de baixo para cima. Sem vista: o onion de antes, o quadro atual (salvo `replacesCurrent`) e o onion de depois.
 * Com vista: keyframes opacos e quadros do onion juntos, na ordem dos quadros.
 */
export function stageSteps(row: number, frame: number, plan: readonly OnionLayer[] | null, view: MultiFrameView | null): readonly StageStep[] {
  const onion = plan?.[row];
  const ghosts = (list: readonly OnionDraw[] = []): StageStep[] => list.map((draw) => ({ kind: 'onion', draw }));
  if (!view) {
    const current: StageStep[] = onion?.replacesCurrent ? [] : [{ kind: 'layer', at: frame }];
    return [...ghosts(onion?.below), ...current, ...ghosts(onion?.above)];
  }
  const keys: StageStep[] = view.drawn[row]!.map((at) => ({ kind: 'layer', at }));
  const order = (s: StageStep) => (s.kind === 'layer' ? s.at : s.draw.frame);
  return [...keys, ...ghosts(onion?.below), ...ghosts(onion?.above)].sort((a, b) => order(a) - order(b));
}

/** As opções do stageShownDoc: com vista, o `at` e o intervalo dela; sem, o `currentAt` do plano. */
export function stageShownOptions(plan: readonly OnionLayer[] | null, view: MultiFrameView | null): Pick<ShownOptions, 'at' | 'range'> {
  if (view) return { at: view.at, range: view.range };
  const at = new Map<number, number>();
  plan?.forEach((l, i) => l.currentAt !== undefined && at.set(i, l.currentAt));
  return at.size ? { at } : {};
}

/** A seleção de uma parte só, no keyframe `key`, feita com o cursor em `cursor` (keyFrame quando key.frame !== cursor). */
export function placeKeySelection(cursor: number, key: StageKey, f: FrameSelection): PlacedSelection {
  return placeStageSelection(cursor, [{ layer: key.layer, ...(key.frame !== cursor ? { frame: key.frame } : {}), selection: f }], key.layer)!;
}

/**
 * Uma seleção placed no quadro de um keyframe (a saída da edição no lugar de um grupo de outro keyframe) re-expressa com o cursor: frame =
 * cursor, keyFrame = sel.frame. No mesmo quadro: a própria.
 */
export function rebaseToCursor(sel: PlacedSelection, cursor: number): PlacedSelection {
  return sel.frame === cursor ? sel : { ...sel, frame: cursor, keyFrame: sel.frame };
}

// ---- Desligar e ligar o botão com seleção ----

/** As partes dos outros keyframes guardadas ao desligar o botão, com o conteúdo do keyframe de cada uma no momento. */
export interface MultiFrameStash {
  readonly frame: number;
  readonly parts: readonly StagePart[];
  readonly contents: readonly FrameContent[];
}

/**
 * Desligar com seleção: a seleção fica com as partes do quadro atual (principal pela camada de sel.layer); das outras, as paradas
 * (!selectionHoldsEdits) vão para o stash e as com edição são soltas (commitSelection no próprio keyframe → `doc`). Sem partes de outros
 * keyframes: { doc, selection: sel, stash: null }. Não muda `doc` nem `sel`.
 */
export function leaveMultiFrame(doc: Doc, sel: PlacedSelection | null): { doc: Doc; selection: PlacedSelection | null; stash: MultiFrameStash | null } {
  if (!sel || !isMultiFrame(sel)) return { doc, selection: sel, stash: null };
  const here: StagePart[] = [];
  const parked: StagePart[] = [];
  let out = doc;
  for (const part of stageParts(sel)) {
    if (part.frame === undefined) {
      here.push(part);
      continue;
    }
    if (selectionHoldsEdits(part.selection.lifted)) {
      if (hasShapeParts(part.selection)) out = setLayerShape(out, part.layer, part.frame, commitSelection(part.selection.lifted));
    } else parked.push(part);
  }
  const selection = placeStageSelection(sel.frame, here, sel.layer);
  if (!parked.length) return { doc: out, selection, stash: null };
  const contents = parked.map((p) => frameContentAt(out, p.layer, p.frame!)!);
  return { doc: out, selection, stash: { frame: sel.frame, parts: parked, contents } };
}

/**
 * A seleção que o Desfazer e o Refazer devolvem, assentada no modo de agora. `view` = multiFrameView do quadro da seleção (null = modo desligado
 * ou cursor fora da âncora). Sem vários quadros, ou com o modo: os mesmos objetos. Senão como ao desligar o botão. Não muta.
 */
export function settleMultiFrame(doc: Doc, sel: PlacedSelection | null, view: MultiFrameView | null): { doc: Doc; selection: PlacedSelection | null; stash: MultiFrameStash | null } {
  return view ? { doc, selection: sel, stash: null } : leaveMultiFrame(doc, sel);
}

/**
 * Ligar de novo: soma à seleção (ou cria) as partes do stash, só se stash.frame === frame e cada keyframe tem o mesmo `shape` e `elements` (===)
 * de quando foi guardado; as que mudaram ficam de fora. Camada atual não muda. Sem stash válido: `sel`.
 */
export function enterMultiFrame(doc: Doc, sel: PlacedSelection | null, stash: MultiFrameStash | null, frame: number): PlacedSelection | null {
  if (!stash || stash.frame !== frame || (sel && sel.frame !== frame)) return sel;
  const have = stageParts(sel);
  const valid = stash.parts.filter((p, i) => {
    const content = frameContentAt(doc, p.layer, p.frame!);
    const was = stash.contents[i]!;
    const taken = have.some((h) => h.layer === p.layer && (sel ? stagePartFrame(sel, h) : frame) === p.frame);
    return !!content && content.shape === was.shape && content.elements === was.elements && !taken;
  });
  if (!valid.length) return sel;
  return placeStageSelection(frame, [...have, ...valid], sel?.layer ?? valid[0]!.layer);
}

/** O quadro em que o Paste grava: com o modo ligado, o do keyframe que cobre o cursor (o meio de um tween vira o de partida); desligado, `frame`. */
export function pasteKeyFrame(timeline: Timeline, layer: number, frame: number, view: MultiFrameView | null): number {
  const l = view ? timeline.layers[layer] : undefined;
  const k = l?.keyframes.find((x) => frame >= x.start && frame < x.start + x.duration);
  return l && k ? keyFrameId(l, k, frame) : frame;
}

/** As ferramentas que mantêm a seleção de vários quadros ao serem escolhidas; as outras a soltam. */
export const MULTI_FRAME_KEEPS_TOOLS: ReadonlySet<ToolId> = new Set<ToolId>(['selection', 'lasso', 'freeTransform']);
