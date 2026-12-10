// Edit Multiple Frames: os keyframes entre os marcadores do onion aparecem no palco e podem ser selecionados, movidos, apagados e
// repintados juntos. Regra como o original. Puro e imutável.
//
// Dois conjuntos de keyframes, como no original: o DESENHO usa os que começam no intervalo mais o do quadro atual; a SELEÇÃO usa os que cobrem algum
// quadro do intervalo (inclusive o que começa antes e não aparece). O estado do botão vive em `OnionSkin.editMultiple` (onion.ts).

import { isInterpolatedFrame, frameContentAt, setLayerShape, timelineFrameCount, type Doc, type FrameContent, type Keyframe, type Layer, type Timeline } from './document';
import { hasShapeParts, type FrameSelection } from './group';
import { maskRoles } from './mask';
import { onionRange, type OnionRange, type OnionSkin } from './onion';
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
  /** onionRange do onion no quadro (cortado). */
  readonly range: OnionRange;
  /**
   * Por linha da Timeline (mesmo índice): os keyFrameId dos keyframes desenhados, na ordem de desenho (do primeiro quadro ao último, o atual no
   * lugar). Pasta, escondida e máscara escondida pelo cadeado (maskRoles 'hidden'): []. Entra o keyframe que começa em [range.start, range.end] e
   * o que cobre `frame`; na travada sai o que cobre range.start, salvo se cobre `frame`. O keyframe do atual num quadro interpolado entra pelo
   * k.start (o palco desenha a partida).
   */
  readonly drawn: readonly (readonly number[])[];
  /**
   * Os keyframes que a seleção alcança, na ordem do teste de clique: camada de cima primeiro (índice crescente); na camada, do último começo
   * para o primeiro. Só camadas visíveis, destravadas, não pasta, com keyframe que cobre algum quadro de `range`.
   */
  readonly keys: readonly StageKey[];
}

/** null = o modo não vale: desligado, onionRange vazio ou `frame` fora do intervalo (âncora com o cursor fora). */
export function multiFrameView(timeline: Timeline, frame: number, onion: OnionSkin): MultiFrameView | null {
  if (!onion.editMultiple) return null;
  const range = onionRange(onion, frame, timelineFrameCount(timeline));
  if (!range || frame < range.start || frame > range.end) return null;
  const roles = maskRoles(timeline);
  const drawn = timeline.layers.map((layer, row): number[] => {
    if (layer.layerType === 'folder' || !layer.visible || roles[row]!.kind === 'hidden') return [];
    const ids: number[] = [];
    for (const k of layer.keyframes) {
      const last = k.start + k.duration - 1;
      const covers = frame >= k.start && frame <= last;
      const starts = k.start >= range.start && k.start <= range.end;
      if (!starts && !covers) continue;
      if (layer.locked && !covers && range.start >= k.start && range.start <= last) continue;
      ids.push(keyFrameId(layer, k, frame));
    }
    return ids;
  });
  const keys: StageKey[] = [];
  timeline.layers.forEach((layer, i) => {
    if (layer.layerType === 'folder' || !layer.visible || layer.locked) return;
    const covering = layer.keyframes.filter((k) => k.start <= range.end && k.start + k.duration - 1 >= range.start);
    for (const k of covering.reverse()) keys.push({ layer: i, frame: keyFrameId(layer, k, frame) });
  });
  return { range, drawn, keys };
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

/**
 * Os itens de menu desabilitados com a seleção de vários quadros (isMultiFrame), até o. No original ficam habilitados; o manda
 * desabilitar. Só as folhas: Window > Align e Window > Transform têm o mesmo rótulo dos submenus de Modify. Clear (= Delete), Select All e
 * Deselect All continuam.
 */
export const MULTI_FRAME_DISABLED_LABELS: readonly string[] = [
  'Cut', 'Copy', 'Paste in Center', 'Paste in Place', 'Paste Special...', 'Duplicate',
  'Convert to Symbol...', 'Distribute to Layers', 'Group', 'Ungroup', 'Break Apart',
  'Advanced Smooth...', 'Advanced Straighten...',
  'Union', 'Intersect', 'Punch', 'Crop',
  'Bring to Front', 'Bring Forward', 'Send Backward', 'Send to Back', 'Lock',
  'Free Transform', 'Distort', 'Envelope', 'Scale', 'Rotate and Skew', 'Scale and Rotate...', 'Rotate 90° CW', 'Rotate 90° CCW', 'Flip Vertical', 'Flip Horizontal', 'Remove Transform',
  'Left', 'Horizontal Center', 'Right', 'Top', 'Vertical Center', 'Bottom', 'Distribute Widths', 'Distribute Heights', 'Make Same Width', 'Make Same Height', 'To Stage',
];
