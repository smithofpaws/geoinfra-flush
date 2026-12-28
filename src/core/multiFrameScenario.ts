// Cenas com a seleção em vários keyframes (Edit Multiple Frames) para os testes dos comandos do palco.
import { frameContentAt, type Doc } from './document';
import { multiFrameView } from './multiFrame';
import { commitStageSelection, selectAllOnLayers } from './multiLayer';
import { INITIAL_ONION_STATE, type OnionSkin } from './onion';
import { placeStageSelection, stagePartFrame, stageParts, type PlacedSelection } from './selection';
import { buildSymbolScene } from './symbolScenario';

export const MULTI_ON: OnionSkin = { ...INITIAL_ONION_STATE.onion, editMultiple: true };

/** Os passos da cena; o cursor fica no quadro `frame` e a seleção é tudo dos keyframes do intervalo. */
export function multiFrameScene(steps: unknown[][], frame = 0): { doc: Doc; sel: PlacedSelection; frame: number } {
  const doc = buildSymbolScene(steps).doc;
  const all = selectAllOnLayers(doc, frame, multiFrameView(doc.timelines[0]!, frame, MULTI_ON)!.keys);
  return { doc, sel: all.selection!, frame };
}

/** A seleção só com as partes dos keyframes pedidos, [camada, quadro a partir de 0]. */
export function onlyKeys(sel: PlacedSelection, keys: readonly (readonly [number, number])[]): PlacedSelection {
  const parts = stageParts(sel).filter((p) => keys.some(([layer, at]) => p.layer === layer && stagePartFrame(sel, p) === at));
  return placeStageSelection(sel.frame, parts, parts[0]!.layer)!;
}

/** O conteúdo do keyframe (camada, quadro a partir de 0) com a seleção fundida. */
export function keyContent(doc: Doc, layer: number, at: number, sel: PlacedSelection | null = null) {
  return frameContentAt(commitStageSelection(doc, sel), layer, at)!;
}
