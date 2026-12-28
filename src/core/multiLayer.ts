// Seleção do palco em várias camadas: o retângulo de seleção, o Lasso, o Ctrl+A e o Shift+clique pegam o conteúdo de todas as
// camadas visíveis e destravadas do quadro; a seleção é uma só, anda junta, apaga e repinta em cada camada, e cada pedaço funde só na camada
// dele. Como o original. Puro e imutável.

import { applyMatrix, scaleAbout } from './affine';
import { bitmapBreakShape } from './bitmap';
import { frameContentAt, pickableLayers, setFrameContent, setLayerShape, type Doc, type FrameContent } from './document';
import { distortQuad, isStrictlyConvex, projectiveFromQuads, quadOrientation, applyProjective } from './distort';
import { boxEnvelope, coonsPoint, sessionHolds } from './envelope';
import { ctrlDistortZone, envelopeAfterDrag, zoneAt, zoneMatrix, type EnvelopeView, type TransformModifiers, type TransformView, type TransformZone } from './freeTransform';
import { distortFrameSelectionBy, envelopeFrameSelectionBy, envelopeObjects, looseTransformed, removeSelectionTransform, removeTransformEnabled, resizeSelectionTo, scaleElementFixed, transformCommandOnFrame, twipTranslation, type SizeAxis } from './groupTransform';
import { transformCommandMatrix, transformSelection, type TransformCommand } from './freeTransform';
import type { FontEnvironment } from './text/fonts';
import { setTextFieldWidth } from './text/textTool';
import type { StageKey } from './multiFrame';
import { quantize, type Point } from './geometry';
import type { FreeTransformMode } from './toolOptions';
import { applyStageDelta } from './transformPanel';
import {
  bottomLooseLayer,
  stageCommandCenter,
  breakApartSelection,
  deleteFrameSelection,
  groupSelection,
  groupBounds,
  groupsOnly,
  groupsInsideRect,
  groupsTouchedBy,
  hasShapeParts,
  loneInstanceRegistration,
  moveFrameSelection,
  pickableGroupAt,
  placeFrameSelection,
  selectAllContent,
  selectionHit,
  stageSelectionBox,
  toggleGroup,
  ungroupEnabled,
  ungroupFrameSelection,
  multiFrameCurrent,
  frameSelectionOf,
  type FrameEdit,
  type FrameSelection,
} from './group';
import { lassoSelect } from './lasso';
import { instanceSizeBox } from './looping';
import { expandFrameSelection, softenFrameSelection, type ExpandParams, type SoftenParams } from './expandSoften';
import { advancedFrameSelection, type AdvancedParams } from './advancedAdjust';
import { adjustFrameSelection, type AdjustMode } from './smoothStraighten';
import { addTotals, NO_TOTALS, optimizeFrameSelection, type OptimizeTotals } from './optimizeCurves';
import { convertFrameSelection } from './strokeToFill';
import { isDrawingObject } from './drawingObject';
import { repaintFrameSelection, toggleSelectedParts, isClearChange, type PaintChange, type RepaintTarget } from './repaint';
import {
  commitSelection,
  hitsFloating,
  isMultiFrame,
  isMultiLayer,
  marqueeRect,
  marqueeSelect,
  moveSelection,
  outlinePartsAt,
  partOn,
  partsAt,
  lift,
  placeStageSelection,
  selectionChanged,
  selectionHoldsEdits,
  stagePartFrame,
  stageParts,
  withLayerPart,
  type PlacedSelection,
  type Quad,
  type StagePart,
  mainKeyFrame,
} from './selection';
import type { Rect } from './shape';

export { stageSelectionBox };

/** Resultado de um gesto que só seleciona: a seleção nova e a camada atual depois (null = não muda). */
export interface StagePick {
  selection: PlacedSelection | null;
  current: number | null;
}
/** Resultado de um comando que também pode mudar o desenho. */
export interface StageEdit extends StagePick {
  doc: Doc;
}

/** O `selected` do original: 1 por camada com parte solta + 1 por grupo selecionado. null → 0. */
export function stageElementCount(sel: PlacedSelection | null): number {
  return stageParts(sel).reduce((n, p) => n + (hasShapeParts(p.selection) ? 1 : 0) + p.selection.groups.length, 0);
}

/** Alguma parte saiu do lugar ou mudou de forma (selectionChanged). Shift só soma com false. */
export const stageSelectionChanged = (sel: PlacedSelection): boolean => stageParts(sel).some((p) => selectionChanged(p.selection.lifted));

/** Alguma parte guarda edição (selectionHoldsEdits): movida, transformada ou repintada. */
export const stageHoldsEdits = (sel: PlacedSelection): boolean => stageParts(sel).some((p) => selectionHoldsEdits(p.selection.lifted));

/**
 * Solta todas as partes: cada camada com parte solta recebe commitSelection dela (setLayerShape); parte só de grupos não muda
 * nada (grupos não ficam levantados). null → o próprio doc. É o que App.commit, documentForSave e applyTimelineEdit usam.
 */
export function commitStageSelection(doc: Doc, sel: PlacedSelection | null): Doc {
  let out = doc;
  for (const p of stageParts(sel)) {
    if (hasShapeParts(p.selection)) out = setLayerShape(out, p.layer, stagePartFrame(sel!, p), commitSelection(p.selection.lifted));
  }
  return out;
}

/** p sobre algo selecionado de qualquer parte (selectionHit em cada camada): apertar ali arrasta tudo. */
export function stageSelectionHit(doc: Doc, sel: PlacedSelection, p: Point, tolerance: number): boolean {
  return stageParts(sel).some((part) => {
    const content = frameContentAt(doc, part.layer, stagePartFrame(sel, part));
    return !!content && selectionHit(content, part.selection, p, tolerance);
  });
}

/** p sobre a parte solta levantada de alguma parte (hitsFloating): o aperto do Lasso que arrasta. */
export const stageHitsFloating = (sel: PlacedSelection, p: Point, tolerance: number): boolean =>
  stageParts(sel).some((part) => hasShapeParts(part.selection) && hitsFloating(part.selection.lifted, p, tolerance));

/** O de hoje (fora do modo Edit Multiple Frames): as camadas que o palco pega no quadro, cada uma com o próprio quadro. */
const defaultKeys = (doc: Doc, frame: number): StageKey[] => pickableLayers(doc.timelines[0]!, frame).map((layer) => ({ layer, frame }));

const sortedUnion = (a: readonly number[], b: readonly number[]): number[] => [...new Set([...a, ...b])].sort((x, y) => x - y);

/** A camada de menor índice (a de cima) entre as pegas, ou null. */
const topmost = (layers: readonly number[]): number | null => (layers.length ? Math.min(...layers) : null);

const partKey = (layer: number, frame: number): string => `${layer}:${frame}`;

/** A parte do keyframe `key` com o cursor em `frame`: sem `frame` quando é o do cursor. */
const keyPart = (frame: number, key: StageKey, selection: FrameSelection): StagePart => ({ layer: key.layer, ...(key.frame !== frame ? { frame: key.frame } : {}), selection });

/** `sel` com a parte do keyframe `key` trocada (null: tirada). Com o keyframe do cursor é withLayerPart; noutro, as outras partes ficam. */
function withKeyPart(sel: PlacedSelection, key: StageKey, part: FrameSelection | null, current: number): PlacedSelection | null {
  if (key.frame === sel.frame) return withLayerPart(sel, sel.frame, key.layer, part, current);
  const base = stageParts(sel).filter((p) => !(p.layer === key.layer && stagePartFrame(sel, p) === key.frame));
  return placeStageSelection(sel.frame, part ? [...base, keyPart(sel.frame, key, part)] : base, current);
}

/**
 * Os grupos que o retângulo pega: os que ele toca (Contact-sensitive Selection and Lasso tools marcada, o original de fábrica) ou só os que ficam inteiros
 * dentro dele (desmarcada, prf-select-inv-marquee-stage). O retângulo é o mesmo marqueeRect; a forma solta é cortada igual nos dois.
 */
const groupsOf = (content: FrameContent, rect: Rect, contactSensitive: boolean): number[] =>
  contactSensitive ? groupsTouchedBy(content.elements, marqueeRect(rect)) : groupsInsideRect(content.elements, marqueeRect(rect));

/** O que o retângulo (o do mouse) pega sozinho no conteúdo de uma camada: a forma cortada e os grupos que ele toca, como numa camada só. */
function marqueePick(content: FrameContent, rect: Rect, contactSensitive: boolean): FrameSelection | null {
  const lifted = marqueeSelect(content.shape, rect);
  // O retângulo pega todo grupo cujo desenho ele toca, mesmo em parte (como o original).
  const groups = groupsOf(content, rect, contactSensitive);
  if (lifted.floating.edges.length) return { lifted, groups };
  return groups.length ? groupsOnly(content.shape, groups) : null;
}

/**
 * Retângulo de seleção (o do mouse, sem ampliar) em cada camada de pickableLayers(frame) de `doc`. Sem `add` (`doc` já com a
 * seleção anterior solta): marqueeSelect na forma solta + groupsTouchedBy(marqueeRect(rect)) nos grupos; sem parte solta, a
 * parte é groupsOnly(content.shape, grupos), como hoje. Com `add` (Shift; pré-condição: !stageSelectionChanged(add), mesmo
 * quadro): na camada com parte, marqueeSelect(parte.lifted.original, rect, parte.lifted) e os grupos somados; nas outras,
 * como sem `add`. Camada "pega pelo gesto" = o retângulo sozinho (sem add) pegaria parte solta ou grupo nela.
 * current = a de menor índice entre as pegas; nenhuma pega → { selection: add, current: null } (o próprio `add`).
 * `contactSensitive` ausente = true (o de hoje); false pega só os grupos inteiros dentro do retângulo (groupsInsideRect), nos dois ramos.
 */
export function marqueeOnLayers(
  doc: Doc,
  frame: number,
  rect: Rect,
  add: PlacedSelection | null,
  keys: readonly StageKey[] = defaultKeys(doc, frame),
  opts: { readonly contactSensitive?: boolean } = {},
): StagePick {
  const contactSensitive = opts.contactSensitive !== false;
  const picked: number[] = [];
  const parts = new Map<string, StagePart>(stageParts(add).map((p) => [partKey(p.layer, add ? stagePartFrame(add, p) : frame), p]));
  for (const key of keys) {
    const content = frameContentAt(doc, key.layer, key.frame)!;
    const fresh = marqueePick(content, rect, contactSensitive);
    if (!fresh) continue;
    picked.push(key.layer);
    const mine = add && add.frame === frame ? partOn(add, key.layer, key.frame) : null;
    if (!mine) {
      parts.set(partKey(key.layer, key.frame), keyPart(frame, key, fresh));
      continue;
    }
    const lifted = marqueeSelect(mine.lifted.original, rect, mine.lifted);
    const groups = sortedUnion(mine.groups, groupsOf(content, rect, contactSensitive));
    parts.set(partKey(key.layer, key.frame), keyPart(frame, key, { lifted: lifted.floating.edges.length ? lifted : mine.lifted, groups }));
  }
  const current = topmost(picked);
  if (current === null) return { selection: add, current: null };
  return { selection: placeStageSelection(frame, [...parts.values()], current), current };
}

/**
 * O laço fechado (`points` do LassoGesture) em cada camada de pickableLayers(frame): lassoSelect na forma solta (com `add`,
 * lassoSelect(parte.lifted.original, points, pixel, parte.lifted) e os grupos da parte ficam). O Lasso não pega grupos.
 * current como em marqueeOnLayers; nada pego: { selection: add, current: null }.
 */
export function lassoOnLayers(doc: Doc, frame: number, points: readonly Point[], pixel: number, add: PlacedSelection | null, keys: readonly StageKey[] = defaultKeys(doc, frame)): StagePick {
  const picked: number[] = [];
  const parts = new Map<string, StagePart>(stageParts(add).map((p) => [partKey(p.layer, add ? stagePartFrame(add, p) : frame), p]));
  for (const key of keys) {
    const content = frameContentAt(doc, key.layer, key.frame)!;
    const fresh = lassoSelect(content.shape, points, pixel);
    if (!fresh) continue;
    picked.push(key.layer);
    const mine = add && add.frame === frame ? partOn(add, key.layer, key.frame) : null;
    if (!mine) {
      parts.set(partKey(key.layer, key.frame), keyPart(frame, key, { lifted: fresh, groups: [] }));
      continue;
    }
    const lifted = lassoSelect(mine.lifted.original, points, pixel, mine.lifted) ?? mine.lifted;
    parts.set(partKey(key.layer, key.frame), keyPart(frame, key, { lifted, groups: mine.groups }));
  }
  const current = topmost(picked);
  if (current === null) return { selection: add, current: null };
  return { selection: placeStageSelection(frame, [...parts.values()], current), current };
}

/** Ctrl+A: selectAllContent em cada camada de pickableLayers(frame); current = a de menor índice com conteúdo; nada → { null, null }. */
export function selectAllOnLayers(doc: Doc, frame: number, keys: readonly StageKey[] = defaultKeys(doc, frame)): StagePick {
  const parts: StagePart[] = [];
  for (const key of keys) {
    const all = selectAllContent(frameContentAt(doc, key.layer, key.frame)!);
    if (all) parts.push(keyPart(frame, key, all));
  }
  const current = topmost(parts.map((p) => p.layer));
  if (current === null) return { selection: null, current: null };
  return { selection: placeStageSelection(frame, parts, current), current };
}

/**
 * Shift+clique com a seleção parada (pré-condição: !stageSelectionChanged(sel)): na camada de menor índice de
 * pickableLayers(sel.frame) que tem algo em p — grupo primeiro (pickableGroupAt: o travado não conta), depois o desenho solto (o `lifted.original` da parte
 * dela, se houver, senão content.shape; camada em contorno: outlinePartsAt com `pixel`, senão partsAt) — alterna o grupo
 * (toggleGroup) ou as partes (toggleSelectedParts, que pode fundir a cor repintada no conteúdo) da parte dessa camada, criando a
 * parte se ela não existe (groupsOnly ou lift). current = essa camada, mesmo que a parte dela tenha sumido. null se nada sob p
 * em camada nenhuma (quem chama segue para o Shift+retângulo).
 */
export function shiftClickOnLayers(doc: Doc, sel: PlacedSelection, p: Point, tolerance: number, pixel: number, keys: readonly StageKey[] = defaultKeys(doc, sel.frame)): StageEdit | null {
  const t = doc.timelines[0]!;
  for (const { layer, frame: at } of keys) {
    const content = frameContentAt(doc, layer, at)!;
    const mine = partOn(sel, layer, at);
    let next: FrameSelection | null;
    let nextContent = content;
    const g = pickableGroupAt(content.elements, p, tolerance);
    if (g !== null) {
      next = toggleGroup(mine ?? groupsOnly(content.shape, []), g);
    } else {
      const shape = mine?.lifted.original ?? content.shape;
      const parts = t.layers[layer]!.outline ? outlinePartsAt(shape, p, tolerance, pixel, false) : partsAt(shape, p, tolerance, false);
      if (!parts) continue;
      if (mine) {
        const edit = toggleSelectedParts(content, mine, parts);
        nextContent = edit.content;
        next = edit.selection;
      } else {
        next = { lifted: lift(shape, parts), groups: [] };
      }
    }
    const out = nextContent === content ? doc : setFrameContent(doc, layer, at, nextContent);
    return { doc: out, selection: withKeyPart(sel, { layer, frame: at }, next, layer), current: layer };
  }
  return null;
}

/** doc com o conteúdo da camada trocado, só se mudou. */
const withContent = (doc: Doc, layer: number, frame: number, from: FrameContent, to: FrameContent): Doc =>
  to.shape === from.shape && to.elements === from.elements ? doc : setFrameContent(doc, layer, frame, to);

/**
 * Setas e arraste: moveFrameSelection(conteúdo da camada, parte, dx, dy) em cada parte (deslocamento no twip; grupos
 * transladados no conteúdo, `pivot` da seleção de um elemento só junto). Várias camadas: current = a mais de baixo com forma solta
 * (bottomLooseLayer) e ela vira a principal; sem forma solta current null e a principal continua. Uma camada só: o mesmo conteúdo e
 * a mesma seleção que moveFrameSelection + placeFrameSelection de hoje, current = sel.layer.
 */
export function moveStageSelection(doc: Doc, sel: PlacedSelection, dx: number, dy: number): StageEdit {
  let out = doc;
  const parts: StagePart[] = [];
  for (const part of stageParts(sel)) {
    const at = stagePartFrame(sel, part);
    const content = frameContentAt(out, part.layer, at);
    if (!content) {
      parts.push(part);
      continue;
    }
    const edit = moveFrameSelection(content, part.selection, dx, dy);
    out = withContent(out, part.layer, at, content, edit.content);
    parts.push({ ...part, selection: edit.selection! });
  }
  const current = new Set(parts.map((p) => p.layer)).size > 1 ? bottomLooseLayer(sel) : sel.layer;
  return { doc: out, selection: placeWith(sel.frame, parts, current, sel.layer), current };
}

/** Properties X/Y: desloca tudo para a caixa (stageSelectionBox) começar em (x, y); undefined = eixo parado. null = já está lá. */
export function moveStageSelectionTo(doc: Doc, sel: PlacedSelection, x: number | undefined, y: number | undefined): StageEdit | null {
  const box = stageSelectionBox(doc, sel);
  if (!box) return null;
  // Uma instância sozinha: X/Y são o ponto de registro, não o canto da caixa.
  const parts = stageParts(sel);
  const content = parts.length === 1 ? frameContentAt(doc, parts[0]!.layer, stagePartFrame(sel, parts[0]!)) : undefined;
  const [ax, ay] = (content && loneInstanceRegistration(content, parts[0]!.selection)) ?? [box.minX, box.minY];
  const [dx, dy] = quantize([x === undefined ? 0 : x - ax, y === undefined ? 0 : y - ay]);
  if (dx === 0 && dy === 0) return null;
  return moveStageSelection(doc, sel, dx, dy);
}

/**
 * Arraste com o Lasso: cada parte com desenho solto anda (dx, dy) no `lifted` (já no twip); os grupos saem da seleção e a parte
 * sem desenho solto some. current = a de maior índice que sobrou (null se nada sobrou).
 */
export function lassoMoveStage(start: PlacedSelection, dx: number, dy: number): StagePick {
  const parts = stageParts(start)
    .filter((p) => hasShapeParts(p.selection))
    .map((p): StagePart => ({ ...p, selection: { lifted: moveSelection(p.selection.lifted, dx, dy), groups: [] } }));
  if (!parts.length) return { selection: null, current: null };
  const current = Math.max(...parts.map((p) => p.layer));
  return { selection: placeStageSelection(start.frame, parts, current), current };
}

/** Delete e Edit > Clear: deleteFrameSelection em cada parte, na própria camada. A seleção acaba; a atual não muda. */
export function deleteStageSelection(doc: Doc, sel: PlacedSelection): Doc {
  let out = doc;
  for (const part of stageParts(sel)) {
    const at = stagePartFrame(sel, part);
    const content = frameContentAt(out, part.layer, at);
    if (content) out = setFrameContent(out, part.layer, at, deleteFrameSelection(content, part.selection));
  }
  return out;
}

/**
 * Properties, Color, Swatches e Tools: repaintFrameSelection em cada parte. null se nenhuma mudou (quem chama não grava passo).
 * Mudança comum: as partes que mudaram trocam a seleção (e o conteúdo, se um Drawing Object mudou); as outras ficam como
 * estavam; a principal não muda. isClearChange que mudou algo: toda a seleção é solta (as partes sem mudança por
 * commitSelection) e selection = null. current sempre null. Uma camada só: o mesmo que repaintFrameSelection de hoje.
 */
export function repaintStageSelection(doc: Doc, sel: PlacedSelection, change: PaintChange, only?: RepaintTarget): StageEdit | null {
  const edits = stageParts(sel).map((part) => {
    const content = frameContentAt(doc, part.layer, stagePartFrame(sel, part));
    return { part, content, edit: content ? repaintFrameSelection(content, part.selection, change, only) : null };
  });
  if (edits.every((e) => !e.edit)) return null;
  let out = doc;
  const parts: StagePart[] = [];
  for (const { part, content, edit } of edits) {
    if (edit) {
      out = withContent(out, part.layer, stagePartFrame(sel, part), content!, edit.content);
      if (edit.selection) parts.push({ ...part, selection: edit.selection });
    } else {
      // Sem mudança: na mudança comum continua como estava; "sem cor" solta tudo.
      if (isClearChange(change)) {
        if (hasShapeParts(part.selection)) out = setLayerShape(out, part.layer, stagePartFrame(sel, part), commitSelection(part.selection.lifted));
      } else parts.push(part);
    }
  }
  if (isClearChange(change)) return { doc: out, selection: null, current: null };
  return { doc: out, selection: placeStageSelection(sel.frame, parts, sel.layer), current: null };
}


/**
 * Alguma parte, em qualquer camada, tem um traço selecionado (aresta solta ou Drawing Object com traço) ou um campo de texto. Não usa
 * stagePaintShapes para isto: ele devolve [] quando há um grupo entre os Drawing Objects.
 */
export function stageSelectionHas(doc: Doc, sel: PlacedSelection, what: 'stroke' | 'text'): boolean {
  return stageParts(sel).some((part) => {
    const content = frameContentAt(doc, part.layer, stagePartFrame(sel, part));
    if (!content) return false;
    const picked = part.selection.groups.map((i) => content.elements[i]);
    if (what === 'text') return picked.some((e) => !!e?.text);
    return part.selection.lifted.parts.strokes.size > 0 || picked.some((e) => !!e && isDrawingObject(e) && e.shape.edges.some((edge) => edge.stroke));
  });
}

/**
 * Alguma parte da seleção (qualquer camada) tem forma solta ou Drawing Object (selectionHasShape): habilita Smooth, Straighten e os seis
 * primeiros itens de Modify > Shape. Sem seleção, false.
 */
export function stageSelectionHasShape(doc: Doc, sel: PlacedSelection | null): boolean {
  return stageParts(sel).some((part) => {
    const content = frameContentAt(doc, part.layer, stagePartFrame(sel!, part));
    // Como selectionHasShape (toolOptions), sem importá-lo: ele puxa o Brush e o Pencil e fecha um ciclo com layers.ts.
    return !!content && (hasShapeParts(part.selection) || part.selection.groups.some((i) => !!content.elements[i] && isDrawingObject(content.elements[i]!)));
  });
}

/**
 * Smooth ou Straighten: adjustFrameSelection em cada parte, na própria camada. null se nenhuma parte tem o que ajustar (quem chama não
 * grava passo). Senão as partes sem ajuste ficam como estavam, a principal continua a de `sel.layer` (placeStageSelection) e `current` é
 * sempre null (a camada atual não muda, sst-n-layers). Uma camada só: o mesmo que adjustFrameSelection + placeFrameSelection.
 */
export function adjustStageSelection(doc: Doc, sel: PlacedSelection, mode: AdjustMode, pixel: number): StageEdit | null {
  return adjustStageParts(doc, sel, (content, part) => adjustFrameSelection(content, part, mode, pixel));
}

/**
 * OK ou Preview das janelas Advanced: advancedFrameSelection em cada parte, na própria camada (o laço de adjustStageSelection, num
 * auxiliar interno comum). null se nenhuma parte tem o que ajustar; `current` sempre null (a camada atual não muda).
 */
export function advancedStageSelection(doc: Doc, sel: PlacedSelection, params: AdvancedParams): StageEdit | null {
  return adjustStageParts(doc, sel, (content, part) => advancedFrameSelection(content, part, params));
}

/**
 * OK ou Preview do Optimize: optimizeFrameSelection em cada parte, na própria camada (adjustStageParts). null se nenhuma parte tem o que
 * ajustar; senão a edição (`current` null) e os totais somados de todas as camadas (uma mensagem só).
 */
export function optimizeStageSelection(doc: Doc, sel: PlacedSelection, strength: number): { readonly edit: StageEdit; readonly totals: OptimizeTotals } | null {
  let totals = NO_TOTALS;
  const edit = adjustStageParts(doc, sel, (content, part) => {
    const r = optimizeFrameSelection(content, part, strength);
    if (!r) return null;
    totals = addTotals(totals, r.totals);
    return r.edit;
  });
  return edit ? { edit, totals } : null;
}

/** Convert Lines to Fills: convertFrameSelection em cada parte. null se nenhuma parte tem traço para converter (nenhum passo). */
export function convertStageSelection(doc: Doc, sel: PlacedSelection): StageEdit | null {
  return adjustStageParts(doc, sel, (content, part) => convertFrameSelection(content, part));
}

/**
 * OK do Expand Fill: expandFrameSelection em cada parte, na própria camada (adjustStageParts). null se nenhuma parte tem forma. `current` = a
 * camada de maior índice entre as partes de `sel` (a de baixo) quando isMultiLayer(sel), senão null.
 */
export function expandStageSelection(doc: Doc, sel: PlacedSelection, p: ExpandParams): StageEdit | null {
  return withBottomCurrent(sel, adjustStageParts(doc, sel, (content, part) => expandFrameSelection(content, part, p)));
}

/** OK do Soften Fill Edges: o mesmo com softenFrameSelection. */
export function softenStageSelection(doc: Doc, sel: PlacedSelection, p: SoftenParams): StageEdit | null {
  return withBottomCurrent(sel, adjustStageParts(doc, sel, (content, part) => softenFrameSelection(content, part, p)));
}

/** Com a seleção em várias camadas ou keyframes o original deixa a camada atual na de baixo com forma solta; sem forma solta ela não muda. */
function withBottomCurrent(sel: PlacedSelection, edit: StageEdit | null): StageEdit | null {
  if (!edit || !isMultiLayer(sel)) return edit;
  return { ...edit, current: bottomLooseLayer(sel) };
}

function adjustStageParts(doc: Doc, sel: PlacedSelection, adjust: (content: FrameContent, part: FrameSelection) => FrameEdit | null): StageEdit | null {
  const edits = stageParts(sel).map((part) => {
    const content = frameContentAt(doc, part.layer, stagePartFrame(sel, part));
    return { part, content, edit: content ? adjust(content, part.selection) : null };
  });
  if (edits.every((e) => !e.edit)) return null;
  let out = doc;
  const parts: StagePart[] = [];
  for (const { part, content, edit } of edits) {
    if (!edit) {
      parts.push(part);
      continue;
    }
    out = withContent(out, part.layer, stagePartFrame(sel, part), content!, edit.content);
    if (edit.selection) parts.push({ ...part, selection: edit.selection });
  }
  return { doc: out, selection: placeStageSelection(sel.frame, parts, sel.layer), current: null };
}

// ---------- Free Transform com a seleção em várias camadas ----------

const midPoint = (p: Point, q: Point): Point => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];

/**
 * A caixa da Free Transform de uma seleção em várias camadas: `sel.box` (depois de um gesto) ou a alinhada de stageSelectionBox, sem traço
 * (ftm-f-layers-geo: a caixa única é a de tudo, como na seleção múltipla); ponto = `sel.pivot` ou o centro. null sem várias camadas.
 */
export function stageTransformView(doc: Doc, sel: PlacedSelection): TransformView | null {
  if (!isMultiLayer(sel)) return null;
  let box = sel.box;
  if (!box) {
    const b = stageSelectionBox(doc, sel);
    if (!b) return null;
    box = [[b.minX, b.minY], [b.maxX, b.minY], [b.maxX, b.maxY], [b.minX, b.maxY]];
  }
  const view: TransformView = { box, pivot: sel.pivot ?? midPoint(box[0], box[2]) };
  if (!distortEnvelopeEnabled(doc, sel)) return view;
  // A caixa do Envelope é a única sem traço (env-d-layers); com sessão que vale, a do último arraste.
  const session = sel.envelope;
  if (session && sessionHolds(session, stageObjects(doc, sel))) return { ...view, envelope: { box: session.box, from: session.envelope, shown: session.envelope } };
  const b = stageSelectionBox(doc, sel);
  if (!b) return view;
  const env = boxEnvelope(b);
  const envelope: EnvelopeView = { box: b, from: env, shown: env };
  return { ...view, envelope };
}

/** Os objetos que a sessão do Envelope em várias camadas compara: por parte (na ordem de stageParts), a parte levantada e os elementos selecionados. */
function stageObjects(doc: Doc, sel: PlacedSelection): readonly object[] {
  return stageParts(sel).flatMap((part) => {
    const content = frameContentAt(doc, part.layer, stagePartFrame(sel, part));
    return content ? envelopeObjects(content, part.selection) : [part.selection.lifted];
  });
}

/** Um arraste da Free Transform com a seleção em várias camadas: tudo calculado a partir do documento, da seleção e da vista do começo. */
export interface StageGesture {
  zone: TransformZone;
  start: Point;
  doc: Doc;
  sel: PlacedSelection;
  view: TransformView;
  pixel: number;
  /** Só no Distort: o último deslocamento aceito (quadrilátero estritamente convexo). Ausente = nenhum ainda. */
  accepted?: Point;
}

/** null = a seleção não é de várias camadas ou p está fora das zonas. `mode` e `mods.ctrl` como em beginGesture (Ctrl no modo livre = Distort). */
export function beginStageGesture(doc: Doc, sel: PlacedSelection, p: Point, pixel: number, mode?: FreeTransformMode | null, mods?: TransformModifiers): StageGesture | null {
  const view = stageTransformView(doc, sel);
  const zone = view && zoneAt(view, p, pixel, mode);
  if (!view || !zone) return null;
  const free = !mode;
  return { zone: mods?.ctrl && free ? ctrlDistortZone(zone, distortEnvelopeEnabled(doc, sel)) : zone, start: p, doc, sel, view, pixel };
}

/** O gesto depois do mouse em p: no Distort guarda o deslocamento se o quadrilátero fica estritamente convexo; nos outros devolve g. */
export function stepStageGesture(g: StageGesture, p: Point, mods: TransformModifiers): StageGesture {
  if (g.zone.kind !== 'distort') return g;
  const delta: Point = [p[0] - g.start[0], p[1] - g.start[1]];
  const quad = distortQuad(g.view.box, g.view.box, g.zone.handle, delta, mods.shift);
  return isStrictlyConvex(quad, quadOrientation(g.view.box)) ? { ...g, accepted: delta } : g;
}

/**
 * O Envelope em várias camadas (soltar): a mesma caixa única e o mesmo Envelope em cada parte (envelopeFrameSelectionBy), sempre refeito da base
 * da sessão (ou do começo); sel.pivot pelo Coons; a sessão nova fica na seleção. Sem deslocamento: a mesma seleção.
 */
function stageEnvelopeGesture(g: StageGesture, p: Point, mods: TransformModifiers): StageEdit {
  const { doc, sel } = g;
  const same: StageEdit = { doc, selection: sel, current: null };
  const view = g.view.envelope;
  if (!view || (p[0] === g.start[0] && p[1] === g.start[1])) return same;
  const env = envelopeAfterDrag(view, g.zone, g.start, p, mods);
  if (!env) return same;
  const session = sel.envelope;
  const base = session && session.base.kind === 'stage' && sessionHolds(session, stageObjects(doc, sel)) ? session.base : { kind: 'stage' as const, doc, sel: withoutSession(sel) };
  let out = base.doc;
  const placed: StagePart[] = [];
  // Com vários keyframes e alguma forma solta o Envelope do original só muda as formas soltas: o Drawing Object fica.
  const looseOnly = isMultiFrame(sel) && stageParts(sel).some((p) => hasShapeParts(p.selection));
  for (const part of stageParts(base.sel)) {
    const at = stagePartFrame(base.sel, part);
    const content = frameContentAt(out, part.layer, at);
    if (!content) {
      placed.push(part);
      continue;
    }
    const edit = envelopeFrameSelectionBy(content, { lifted: part.selection.lifted, groups: looseOnly ? [] : part.selection.groups }, view.box, env);
    out = withContent(out, part.layer, at, content, edit.content);
    placed.push({ ...part, selection: looseOnly ? { ...edit.selection!, groups: part.selection.groups } : edit.selection! });
  }
  const next = placeStageSelection(sel.frame, placed, sel.layer);
  if (!next) return same;
  const pivot = sel.pivot && quantize(coonsPoint(view.box, env, sel.pivot));
  const selection: PlacedSelection = { ...next, ...(pivot ? { pivot } : {}), ...(sel.applied ? { applied: sel.applied } : {}) };
  const current = multiFrameCurrent(sel);
  return { doc: out, selection: withMain({ ...selection, envelope: { box: view.box, envelope: env, base, after: stageObjects(out, selection) } }, current), current };
}

/** A principal na camada `current` (a atual nova), sem perder o que a seleção de várias partes guarda. */
function withMain(sel: PlacedSelection, current: number | null): PlacedSelection {
  if (current === null || current === sel.layer) return sel;
  const placed = placeStageSelection(sel.frame, stageParts(sel), current)!;
  const { pivot, box, applied, envelope } = sel;
  return { ...placed, ...(pivot ? { pivot } : {}), ...(box ? { box } : {}), ...(applied ? { applied } : {}), ...(envelope ? { envelope } : {}) };
}

function withoutSession(sel: PlacedSelection): PlacedSelection {
  const { envelope: _envelope, ...rest } = sel;
  return rest;
}

/**
 * O resultado com o mouse em p. Ponto: `sel.pivot` = quantize(p). Mover: moveStageSelection (a caixa e o ponto vão junto). Escala, giro e
 * inclinação: a mesma afim em cada parte (applyStageDelta com a translação no twip) e sel.box = a caixa levada por ela. Distort: cada parte
 * pela mesma projetiva (caixa única sem traço como origem e mostrada), sel.box = o quadrilátero. A camada atual não muda (a regra de
 * applyStageDelta); sem deslocamento aceito no Distort, a mesma seleção.
 */
export function stageGestureAt(g: StageGesture, p: Point, mods: TransformModifiers, rotationSnapPx = 0): StageEdit {
  const { zone, doc, sel, view } = g;
  const same: StageEdit = { doc, selection: sel, current: null };
  const current = multiFrameCurrent(sel);
  if (zone.kind === 'pivot') return { doc, selection: withMain({ ...sel, pivot: quantize(p) }, current), current };
  if (zone.kind === 'move') {
    const dx = p[0] - g.start[0];
    const dy = p[1] - g.start[1];
    const moved = moveStageSelection(doc, sel, dx, dy);
    const [gx, gy] = quantize([dx, dy]);
    const shift = (q: Point): Point => [q[0] + gx, q[1] + gy];
    const box = sel.box && (sel.box.map(shift) as unknown as Quad);
    const pivot = sel.pivot && shift(sel.pivot);
    return { ...moved, selection: moved.selection && { ...moved.selection, ...(box ? { box } : {}), ...(pivot ? { pivot } : {}), ...(sel.applied ? { applied: sel.applied } : {}) } };
  }
  if (zone.kind === 'envelope') return stageEnvelopeGesture(g, p, mods);
  if (zone.kind === 'distort') {
    if (!g.accepted || (g.accepted[0] === 0 && g.accepted[1] === 0)) return same;
    const quad = distortQuad(view.box, view.box, zone.handle, g.accepted, mods.shift);
    const h = projectiveFromQuads(view.box, quad);
    if (!h) return same;
    const at = midPoint(view.box[0], view.box[2]);
    let out = doc;
    const placed: StagePart[] = [];
    for (const part of stageParts(sel)) {
      const keyFrame = stagePartFrame(sel, part);
      const content = frameContentAt(out, part.layer, keyFrame);
      if (!content) {
        placed.push(part);
        continue;
      }
      const edit = distortFrameSelectionBy(content, { lifted: part.selection.lifted, groups: part.selection.groups }, h, at);
      out = withContent(out, part.layer, keyFrame, content, edit.content);
      placed.push({ ...part, selection: edit.selection! });
    }
    const next = placeStageSelection(sel.frame, placed, current ?? sel.layer);
    const pivot = sel.pivot && quantize(applyProjective(h, sel.pivot));
    return { doc: out, selection: next && { ...next, box: quad, ...(pivot ? { pivot } : {}), ...(sel.applied ? { applied: sel.applied } : {}) }, current };
  }
  const m = zoneMatrix(view, zone, [p[0] - g.start[0], p[1] - g.start[1]], mods, g.pixel, rotationSnapPx);
  const done = applyStageDelta(doc, sel, twipTranslation(m), null, current ?? sel.layer);
  const box = view.box.map((c) => applyMatrix(m, c)) as unknown as Quad;
  return { ...done, selection: done.selection && { ...done.selection, box } };
}

// ---------- Group, Ungroup, Break Apart e W/H com a seleção em várias camadas ----------

/** Resultado de Break Apart no palco: o StageEdit e, com forma solta em alguma parte, o que o Refazer do original deixa. */
export interface StageCommandEdit extends StageEdit {
  /**
   * O Refazer do original: cada parte com tudo o que saiu e a forma solta de antes selecionados (breakApartSelection com keepLoose; parte só com forma
   * solta: ela levantada de novo no desenho solto), no MESMO documento `doc`; current = a camada de menor índice cuja parte tinha forma solta. Ausente
   * = nenhuma parte tinha forma solta (o Refazer devolve o estado do comando).
   */
  redo?: StagePick;
}

/** A camada de maior índice entre as pegas (a de baixo), ou null. */
const bottommost = (layers: readonly number[]): number | null => (layers.length ? Math.max(...layers) : null);

/** A seleção das partes com a principal na camada `current` (ou a de `fallback`). */
const placeWith = (frame: number, parts: readonly StagePart[], current: number | null, fallback: number): PlacedSelection | null => placeStageSelection(frame, parts, current ?? fallback);

/**
 * Modify > Group com a seleção do palco: groupSelection em cada parte, na camada e no quadro dela (um grupo novo por camada, no topo da pilha). null
 * = vários quadros ou nenhuma parte agrupou. A seleção são os grupos novos; current = a menor camada entre as partes (a de cima).
 */
export function groupStageSelection(doc: Doc, sel: PlacedSelection): StageEdit | null {
  let out = doc;
  const parts: StagePart[] = [];
  let changed = false;
  for (const part of stageParts(sel)) {
    const at = stagePartFrame(sel, part);
    const content = frameContentAt(out, part.layer, at);
    const edit = content && groupSelection(content, part.selection);
    if (!edit) {
      parts.push(part);
      continue;
    }
    changed = true;
    out = withContent(out, part.layer, at, content, edit.content);
    parts.push({ ...part, selection: edit.selection! });
  }
  if (!changed) return null;
  const current = topmost(parts.map((p) => p.layer));
  return { doc: out, selection: placeWith(sel.frame, parts, current, sel.layer), current };
}

/**
 * Modify > Ungroup. Várias camadas: ungroupFrameSelection em cada parte (as sem grupo nem Drawing Object ficam como estão, selecionadas); null se nenhuma
 * desagrupou. Uma parte só: breakApartSelection (a regra de hoje). A atual não muda (current null); null com vários quadros.
 */
export function ungroupStageSelection(doc: Doc, sel: PlacedSelection, env?: FontEnvironment): StageEdit | null {
  const list = stageParts(sel);
  let out = doc;
  const parts: StagePart[] = [];
  let changed = false;
  for (const part of list) {
    const at = stagePartFrame(sel, part);
    const content = frameContentAt(out, part.layer, at);
    const edit = content && (list.length === 1 ? breakApartSelection(content, part.selection, env) : ungroupFrameSelection(content, part.selection, env));
    if (!edit) {
      parts.push(part);
      continue;
    }
    changed = true;
    out = withContent(out, part.layer, at, content, edit.content);
    if (edit.selection) parts.push({ ...part, selection: edit.selection });
  }
  if (!changed) return null;
  return { doc: out, selection: placeWith(sel.frame, parts, null, sel.layer), current: null };
}

/**
 * Distort e Envelope habilitados. Num quadro só, como Smooth e Straighten. Com vários quadros, como o original: alguma forma (solta ou Drawing
 * Object) e no máximo um Drawing Object somando todas as partes.
 */
export function distortEnvelopeEnabled(doc: Doc, sel: PlacedSelection | null): boolean {
  if (!sel || !isMultiFrame(sel)) return stageSelectionHasShape(doc, sel);
  let objects = 0;
  let loose = false;
  for (const part of stageParts(sel)) {
    const content = frameContentAt(doc, part.layer, stagePartFrame(sel, part));
    if (content) objects += part.selection.groups.filter((i) => content.elements[i] && isDrawingObject(content.elements[i]!)).length;
    loose ||= hasShapeParts(part.selection);
  }
  return (loose || objects > 0) && objects <= 1;
}

/** Modify > Ungroup com vários quadros: alguma parte com o que desagrupar. */
export function ungroupStageEnabled(doc: Doc, sel: PlacedSelection): boolean {
  return stageParts(sel).some((part) => {
    const content = frameContentAt(doc, part.layer, stagePartFrame(sel, part));
    return !!content && ungroupEnabled(content, part.selection);
  });
}

/** Modify > Break Apart com vários quadros: só com formas soltas fica em cinza. */
export const breakApartStageEnabled = (sel: PlacedSelection): boolean => stageParts(sel).some((p) => p.selection.groups.length > 0);

/** O bitmap selecionado que vira forma (o que a parte solta acompanha como seleção, como o original). */
const separatesBitmap = (content: FrameContent, part: FrameSelection): boolean => part.groups.some((i) => !!content.elements[i]?.bitmap && !!bitmapBreakShape(content.elements[i]!));

/**
 * Modify > Break Apart (Ctrl+B, menu e menu de contexto), qualquer seleção do palco. Em cada parte:
 * - breakApartSelection mudou algo: o conteúdo novo; a seleção da parte é a do edit, MAS se a parte tinha forma solta e nenhum bitmap separado, nada: o
 *   que o edit deixou levantado é solto (commitSelection) e a parte sai (vale também com uma parte só: o original não deixa a letra virada forma selecionada);
 * - não mudou e a parte tem forma solta: a forma é solta e a parte sai da seleção;
 * - não mudou e sem forma solta: a parte fica como está.
 * null = vários quadros ou nenhuma parte mudou pelo breakApartSelection. current = a MAIOR camada entre as partes que tinham forma solta (a de baixo),
 * ou null. `redo` como em StageCommandEdit. Não muta.
 */
export function breakApartStageSelection(doc: Doc, sel: PlacedSelection, env?: FontEnvironment): StageCommandEdit | null {
  const list = stageParts(sel);
  let out = doc;
  const parts: StagePart[] = [];
  const redoParts: StagePart[] = [];
  const looseLayers: number[] = [];
  const instanceLayers: number[] = [];
  let changed = false;
  for (const part of list) {
    const at = stagePartFrame(sel, part);
    const content = frameContentAt(out, part.layer, at);
    if (!content) {
      parts.push(part);
      redoParts.push(part);
      continue;
    }
    const loose = hasShapeParts(part.selection);
    if (loose) looseLayers.push(part.layer);
    if (part.selection.groups.some((i) => content.elements[i]?.instance)) instanceLayers.push(part.layer);
    const edit = breakApartSelection(content, part.selection, env);
    if (!edit) {
      if (!loose) {
        parts.push(part);
        redoParts.push(part);
        continue;
      }
      // Só forma solta: solta-se, a parte sai da seleção; o Refazer levanta a forma de novo.
      const again = breakApartSelection(content, part.selection, env, { keepLoose: true });
      if (!again) {
        // Forma solta mais só vídeo/bitmap achatado: nada muda, a parte fica como estava.
        looseLayers.pop();
        parts.push(part);
        redoParts.push(part);
        continue;
      }
      out = setLayerShape(out, part.layer, at, again.content.shape);
      redoParts.push({ ...part, selection: again.selection! });
      continue;
    }
    changed = true;
    let next = edit.content;
    let selection = edit.selection;
    if (loose && !separatesBitmap(content, part.selection)) {
      if (selection && hasShapeParts(selection)) next = { shape: commitSelection(selection.lifted), elements: next.elements };
      selection = null;
    }
    out = withContent(out, part.layer, at, content, next);
    if (selection) parts.push({ ...part, selection });
    // O Refazer: tudo o que saiu e a forma solta de antes selecionados.
    const kept = loose ? breakApartSelection(content, part.selection, env, { keepLoose: true }) : edit;
    redoParts.push({ ...part, selection: kept?.selection ?? edit.selection ?? part.selection });
  }
  if (!changed) return null;
  const current = bottommost([...looseLayers, ...instanceLayers]);
  const result: StageCommandEdit = { doc: out, selection: placeWith(sel.frame, parts, current, sel.layer), current };
  if (looseLayers.length === 0) return result;
  const redoCurrent = topmost(looseLayers);
  return { ...result, redo: { selection: placeWith(sel.frame, redoParts.filter((p) => !emptyOf(p.selection)), redoCurrent, sel.layer), current: redoCurrent } };
}

const emptyOf = (f: FrameSelection): boolean => !hasShapeParts(f) && f.groups.length === 0;

/**
 * Properties W/H com a seleção numa parte só (forma solta ou elementos, também noutro keyframe): resizeSelectionTo no conteúdo dela. Uma instância
 * sozinha escala pela caixa que o campo mostra (a união dos quadros de um Graphic); Single Frame além do fim não faz nada. A seleção devolvida é a
 * nova, e é ela que o Refazer com vários quadros repõe (stageStepExtras). current sempre null. null = nada a fazer. Não muta.
 */
export function resizePartSelection(doc: Doc, sel: PlacedSelection, axis: SizeAxis, value: number, keepRatio: boolean): StageEdit | null {
  const at = mainKeyFrame(sel);
  const content = frameContentAt(doc, sel.layer, at);
  if (!content) return null;
  const part = frameSelectionOf(sel);
  const lone = part.groups.length === 1 && !part.lifted.floating.edges.length ? content.elements[part.groups[0]!] : undefined;
  const measure = lone?.instance ? instanceSizeBox(lone, doc.library ?? []) : undefined;
  if (lone?.instance && !measure) return null;
  const edit = resizeSelectionTo(content, part, axis, value, keepRatio, measure ?? undefined);
  if (!edit) return null;
  return { doc: setFrameContent(doc, sel.layer, at, edit.content), selection: edit.selection && placeFrameSelection(sel, edit.selection), current: null };
}

/**
 * Properties W/H com a seleção em várias camadas, ou numa camada só com forma solta E elemento. A caixa é stageSelectionBox (sem traço); L, T, W, H em
 * twips (meio para cima); V = Math.round(value·20); o cadeado leva a outra medida a Math.floor(outra·V/atual + 1e-9). null = vários quadros, sem caixa,
 * !(value > 0), medida atual 0 ou V igual à atual. Em cada parte, em volta de (L/20, T/20): forma solta pela geometria (transformSelection, razão
 * exata); grupo, Drawing Object, instância, bitmap e vídeo pela matriz 16.16 (scaleElementFixed, o ponto de registro não fica); campo de texto só muda de
 * largura (setTextFieldWidth) e não anda. current = a MAIOR camada entre as partes com forma solta, ou null. Não muta.
 */
export function resizeStageSelection(doc: Doc, sel: PlacedSelection, axis: SizeAxis, value: number, keepRatio: boolean, env?: FontEnvironment): StageEdit | null {
  if (!(value > 0)) return null;
  const box = stageSelectionBox(doc, sel);
  if (!box) return null;
  const roundHalfUp = (v: number): number => Math.floor(v + 0.5 + 1e-7);
  const left = roundHalfUp(box.minX * 20);
  const top = roundHalfUp(box.minY * 20);
  const w = roundHalfUp(box.maxX * 20) - left;
  const h = roundHalfUp(box.maxY * 20) - top;
  const cur = axis === 'w' ? w : h;
  const v = Math.round(value * 20);
  if (cur <= 0 || v === cur) return null;
  const other = keepRatio ? Math.floor(((axis === 'w' ? h : w) * v) / cur + 1e-9) : axis === 'w' ? h : w;
  const [tw, th] = axis === 'w' ? [v, other] : [other, v];
  const fx = w > 0 && tw !== w ? roundHalfUp((65536 * tw) / w) : null;
  const fy = h > 0 && th !== h ? roundHalfUp((65536 * th) / h) : null;
  if (fx === null && fy === null) return null;
  const about = scaleAbout([left / 20, top / 20], (fx ?? 65536) / 65536, (fy ?? 65536) / 65536);
  const loose = scaleAbout([left / 20, top / 20], w > 0 ? tw / w : 1, h > 0 ? th / h : 1);
  let out = doc;
  const parts: StagePart[] = [];
  const looseLayers: number[] = [];
  for (const part of stageParts(sel)) {
    const at = stagePartFrame(sel, part);
    const content = frameContentAt(out, part.layer, at);
    if (!content) {
      parts.push(part);
      continue;
    }
    const lifted = hasShapeParts(part.selection) ? transformSelection(part.selection.lifted, twipTranslation(loose)) : part.selection.lifted;
    if (lifted !== part.selection.lifted) looseLayers.push(part.layer);
    const picked = new Set(part.selection.groups);
    const elements = content.elements.map((e, i) => {
      if (!picked.has(i)) return e;
      if (e.text) {
        const width = groupBounds(e);
        if (fx === null || !env || !width) return e;
        return setTextFieldWidth(e, quantize([((width.maxX - width.minX) * fx) / 65536, 0])[0], env);
      }
      return scaleElementFixed(e, fx, fy, left, top);
    });
    out = withContent(out, part.layer, at, content, { shape: content.shape, elements });
    parts.push({ ...part, selection: { lifted, groups: part.selection.groups } });
  }
  const current = bottommost(looseLayers);
  const placed = placeWith(sel.frame, parts, current, sel.layer);
  const pivot = sel.pivot && quantize(applyMatrix(about, sel.pivot));
  const selBox = sel.box && (sel.box.map((c) => applyMatrix(about, c)) as unknown as Quad);
  return { doc: out, selection: placed && { ...placed, ...(pivot ? { pivot } : {}), ...(selBox ? { box: selBox } : {}) }, current };
}

/**
 * O que o passo de Desfazer de um comando do palco grava além do nome. `now` = a camada atual antes do comando. Com isMultiLayer(sel) ou com
 * edit.current !== null && edit.current !== now: restoresLayers (o Desfazer devolve a atual de antes e o Refazer a de depois, não a da seleção) e, se
 * edit.redo existe, `redo` (o Refazer do original). Senão {} (o Desfazer de sempre).
 */
export function stageStepExtras(sel: PlacedSelection, edit: StageCommandEdit, now: number): { restoresLayers?: true; redo?: StagePick } {
  if (!isMultiLayer(sel) && !(edit.current !== null && edit.current !== now)) return {};
  // Com vários quadros o Refazer seleciona o resultado em todos eles, também depois de o botão Edit Multiple Frames ter reduzido a seleção.
  const redo = edit.redo ?? (isMultiFrame(sel) && edit.selection ? { selection: edit.selection, current: edit.current } : undefined);
  return { restoresLayers: true, ...(redo ? { redo } : {}) };
}

// ---------- Flip, Rotate 90° e Remove Transform com a seleção em várias camadas ----------

/**
 * Modify > Transform > Flip e Rotate 90° com a seleção do palco. Uma parte: transformCommandOnFrame (com o ponto movido), current null.
 * Várias: uma matriz só em volta do centro da caixa de toda a seleção (stageCommandCenter), cada parte na própria camada; o ponto movido
 * não vale e sai da seleção; a caixa da Free Transform, se há, vai pela mesma matriz; current = a mais de baixo com forma solta.
 */
export function transformStageCommand(doc: Doc, sel: PlacedSelection, cmd: TransformCommand): StageEdit | null {
  const list = stageParts(sel);
  if (list.length === 1) {
    const { layer } = list[0]!;
    const keyFrame = stagePartFrame(sel, list[0]!);
    const content = frameContentAt(doc, layer, keyFrame);
    const edit = content && transformCommandOnFrame(content, list[0]!.selection, cmd);
    if (!edit) return null;
    return { doc: withContent(doc, layer, keyFrame, content!, edit.content), selection: edit.selection && placeFrameSelection({ layer, frame: sel.frame, keyFrame }, edit.selection), current: null };
  }
  const center = stageCommandCenter(doc, sel);
  if (!center) return null;
  const m = transformCommandMatrix(cmd, center);
  const { pivot: _pivot, ...base } = sel;
  const current = bottomLooseLayer(sel);
  // A principal acompanha a atual nova: desfazer um comando seguinte volta a ela.
  const edit = applyStageDelta(doc, base, m, null, current ?? sel.layer);
  const box = sel.box && (sel.box.map((c) => applyMatrix(m, c)) as unknown as Quad);
  return { doc: edit.doc, selection: edit.selection && { ...edit.selection, ...(box ? { box } : {}) }, current };
}

/** Remove Transform: com algum elemento na seleção ou forma solta transformada em alguma camada. */
export function removeTransformStageEnabled(sel: PlacedSelection | null): boolean {
  return !!sel && stageParts(sel).some((p) => removeTransformEnabled(p.selection) || looseTransformed(p.selection));
}

/**
 * removeSelectionTransform em cada parte; as sem nada a desfazer ficam como estão. current sempre null. Nada mudou: o mesmo documento e
 * a mesma seleção, e o passo entra mesmo assim (como no original). null = desabilitado.
 */
export function removeTransformStage(doc: Doc, sel: PlacedSelection): StageEdit | null {
  if (!removeTransformStageEnabled(sel)) return null;
  const list = stageParts(sel);
  let out = doc;
  let changed = false;
  const parts: StagePart[] = [];
  for (const part of list) {
    const at = stagePartFrame(sel, part);
    const content = frameContentAt(out, part.layer, at);
    const edit = content && removeSelectionTransform(content, part.selection);
    if (!edit) {
      parts.push(part);
      continue;
    }
    if (edit.content !== content || edit.selection !== part.selection) changed = true;
    out = withContent(out, part.layer, at, content, edit.content);
    parts.push({ ...part, selection: edit.selection! });
  }
  if (!changed) return { doc, selection: sel, current: null };
  if (list.length === 1) return { doc: out, selection: placeFrameSelection({ layer: parts[0]!.layer, frame: sel.frame, keyFrame: stagePartFrame(sel, parts[0]!) }, parts[0]!.selection), current: null };
  return { doc: out, selection: placeStageSelection(sel.frame, parts, sel.layer), current: null };
}
