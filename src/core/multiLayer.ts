// Seleção do palco em várias camadas: o retângulo de seleção, o Lasso, o Ctrl+A e o Shift+clique pegam o conteúdo de todas as
// camadas visíveis e destravadas do quadro; a seleção é uma só, anda junta, apaga e repinta em cada camada, e cada pedaço funde só na camada
// dele. Como o original. Puro e imutável.

import { applyMatrix } from './affine';
import { frameContentAt, pickableLayers, setFrameContent, setLayerShape, type Doc, type FrameContent } from './document';
import { distortQuad, isStrictlyConvex, projectiveFromQuads, quadOrientation, applyProjective } from './distort';
import { boxEnvelope, coonsPoint, sessionHolds } from './envelope';
import { ctrlDistortZone, envelopeAfterDrag, zoneAt, zoneMatrix, type EnvelopeView, type TransformModifiers, type TransformView, type TransformZone } from './freeTransform';
import { distortFrameSelectionBy, envelopeFrameSelectionBy, envelopeObjects, twipTranslation } from './groupTransform';
import type { StageKey } from './multiFrame';
import { quantize, type Point } from './geometry';
import type { FreeTransformMode } from './toolOptions';
import { applyStageDelta } from './transformPanel';
import {
  deleteFrameSelection,
  groupsOnly,
  groupsInsideRect,
  groupsTouchedBy,
  hasShapeParts,
  loneInstanceRegistration,
  moveFrameSelection,
  pickableGroupAt,
  selectAllContent,
  selectionHit,
  stageSelectionBox,
  toggleGroup,
  type FrameEdit,
  type FrameSelection,
} from './group';
import { lassoSelect } from './lasso';
import { expandFrameSelection, softenFrameSelection, type ExpandParams, type SoftenParams } from './expandSoften';
import { advancedFrameSelection, type AdvancedParams } from './advancedAdjust';
import { adjustFrameSelection, type AdjustMode } from './smoothStraighten';
import { addTotals, NO_TOTALS, optimizeFrameSelection, type OptimizeTotals } from './optimizeCurves';
import { convertFrameSelection } from './strokeToFill';
import { isDrawingObject } from './drawingObject';
import { repaintFrameSelection, toggleSelectedParts, isClearChange, type PaintChange } from './repaint';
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
 * transladados no conteúdo, `pivot` da seleção de um elemento só junto). current = a camada de maior índice entre as partes (a
 * mais de baixo) e ela vira a principal. Uma camada só: o mesmo conteúdo e a mesma seleção que moveFrameSelection +
 * placeFrameSelection de hoje, current = sel.layer.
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
  const current = Math.max(...parts.map((p) => p.layer));
  return { doc: out, selection: placeStageSelection(sel.frame, parts, current), current };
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
export function repaintStageSelection(doc: Doc, sel: PlacedSelection, change: PaintChange): StageEdit | null {
  const edits = stageParts(sel).map((part) => {
    const content = frameContentAt(doc, part.layer, stagePartFrame(sel, part));
    return { part, content, edit: content ? repaintFrameSelection(content, part.selection, change) : null };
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
 * Alguma parte da seleção (qualquer camada) tem forma solta ou Drawing Object (selectionHasShape): habilita Smooth, Straighten e os seis
 * primeiros itens de Modify > Shape. Sem seleção, false.
 */
export function stageSelectionHasShape(doc: Doc, sel: PlacedSelection | null): boolean {
  // Com a seleção de vários quadros Modify > Shape fica desabilitado.
  if (isMultiFrame(sel)) return false;
  return stageParts(sel).some((part) => {
    const content = frameContentAt(doc, part.layer, sel!.frame);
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

/** Com a seleção em várias camadas o original deixa a camada atual na de baixo; numa camada só ela não muda. */
function withBottomCurrent(sel: PlacedSelection, edit: StageEdit | null): StageEdit | null {
  if (!edit || !isMultiLayer(sel)) return edit;
  return { ...edit, current: Math.max(...stageParts(sel).map((p) => p.layer)) };
}

function adjustStageParts(doc: Doc, sel: PlacedSelection, adjust: (content: FrameContent, part: FrameSelection) => FrameEdit | null): StageEdit | null {
  if (isMultiFrame(sel)) return null;
  const edits = stageParts(sel).map((part) => {
    const content = frameContentAt(doc, part.layer, sel.frame);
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
    out = withContent(out, part.layer, sel.frame, content!, edit.content);
    if (edit.selection) parts.push({ layer: part.layer, selection: edit.selection });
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
  if (!stageSelectionHasShape(doc, sel)) return view;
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
    const content = frameContentAt(doc, part.layer, sel.frame);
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
  return { zone: mods?.ctrl && free ? ctrlDistortZone(zone, stageSelectionHasShape(doc, sel)) : zone, start: p, doc, sel, view, pixel };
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
  for (const part of stageParts(base.sel)) {
    const content = frameContentAt(out, part.layer, sel.frame);
    if (!content) {
      placed.push(part);
      continue;
    }
    const edit = envelopeFrameSelectionBy(content, { lifted: part.selection.lifted, groups: part.selection.groups }, view.box, env);
    out = withContent(out, part.layer, sel.frame, content, edit.content);
    placed.push({ ...part, selection: edit.selection! });
  }
  const next = placeStageSelection(sel.frame, placed, sel.layer);
  if (!next) return same;
  const pivot = sel.pivot && quantize(coonsPoint(view.box, env, sel.pivot));
  const selection: PlacedSelection = { ...next, ...(pivot ? { pivot } : {}), ...(sel.applied ? { applied: sel.applied } : {}) };
  return { doc: out, selection: { ...selection, envelope: { box: view.box, envelope: env, base, after: stageObjects(out, selection) } }, current: null };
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
  if (zone.kind === 'pivot') return { doc, selection: { ...sel, pivot: quantize(p) }, current: null };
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
      const content = frameContentAt(out, part.layer, sel.frame);
      if (!content) {
        placed.push(part);
        continue;
      }
      const edit = distortFrameSelectionBy(content, { lifted: part.selection.lifted, groups: part.selection.groups }, h, at);
      out = withContent(out, part.layer, sel.frame, content, edit.content);
      placed.push({ layer: part.layer, selection: edit.selection! });
    }
    const next = placeStageSelection(sel.frame, placed, sel.layer);
    const pivot = sel.pivot && quantize(applyProjective(h, sel.pivot));
    return { doc: out, selection: next && { ...next, box: quad, ...(pivot ? { pivot } : {}), ...(sel.applied ? { applied: sel.applied } : {}) }, current: null };
  }
  const m = zoneMatrix(view, zone, [p[0] - g.start[0], p[1] - g.start[1]], mods, g.pixel, rotationSnapPx);
  const done = applyStageDelta(doc, sel, twipTranslation(m), null);
  const box = view.box.map((c) => applyMatrix(m, c)) as unknown as Quad;
  return { ...done, selection: done.selection && { ...done.selection, box } };
}
