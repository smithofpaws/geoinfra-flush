// A cena com os hints, para os testes que
// comparam os hints com o original. Só os testes usam este módulo.

import type { Doc, ShapeHint } from './document';
import { setKeyframeHints } from './shapeHints';
import { tweenSceneOf, type TweenScene } from './shapeTweenScenario';
import { buildSymbolScene } from './symbolScenario';

/** Os hints (twips) como ShapeHint (px). */
export function hintsFromJson(list: readonly { start: readonly [number, number]; end: readonly [number, number] }[]): ShapeHint[] {
  return list.map((h) => ({ start: [h.start[0] / 20, h.start[1] / 20], end: [h.end[0] / 20, h.end[1] / 20] }));
}

/**
 * O documento de uma cena: `steps` (os de os roteiro de ações<cena>.json, buildSymbolScene) ou `scene` (a/b, tweenSceneOf), com `hints`
 * no keyframe do quadro 1 da camada 0 (setKeyframeHints).
 */
export function hintSceneOf(source: { steps: readonly unknown[] } | { scene: TweenScene }, hints: readonly ShapeHint[]): Doc {
  const doc = 'steps' in source ? buildSymbolScene(source.steps as unknown[][]).doc : tweenSceneOf(source.scene);
  const timeline = doc.timelines[0]!;
  return hints.length === 0 ? doc : { ...doc, timelines: [setKeyframeHints(timeline, 0, 0, hints), ...doc.timelines.slice(1)] };
}
