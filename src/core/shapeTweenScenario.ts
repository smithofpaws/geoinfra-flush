// A cena de Shape Tween montada por API, refeita com as funções do core, para os
// testes que comparam o tween com o original. Só os testes usam este módulo.
// Itens de um keyframe: ['rect'|'oval', [l,t,r,b], fill|null, stroke|null, espessura?], ['poly', [[x,y],...], fill, stroke, espessura?],
// ['line', [[x,y],[x,y]], stroke, espessura?], ['hole', [x,y]] (apaga a região de preenchimento sob o ponto), ['group'] (agrupa tudo o que já está no
// keyframe), ['dobj', item] (o item em Object Drawing) e ['symbol'] (converte tudo num símbolo gráfico, registro em cima à esquerda).

import type { Doc } from './document';
import type { ShapeBlend } from './document';
import { buildSymbolScene } from './symbolScenario';

/** A cena como o JSON de referência a guarda. `b` null = sem keyframe de chegada (o trecho do 1 vai até `end`). */
export interface TweenScene {
  a: unknown[];
  b: unknown[] | null;
  ease?: number;
  blend?: ShapeBlend;
}

/** Os itens como passos de buildSymbolScene. */
function stepsOf(items: readonly unknown[]): unknown[][] {
  return (items as unknown[][]).flatMap((it): unknown[][] => {
    switch (it[0]) {
      case 'line':
        return [['line', it[1], null, it[2], it[3]]];
      case 'hole':
        return [['click', it[1]], ['delete']];
      case 'group':
        return [['selectall'], ['group'], ['deselect']];
      case 'dobj':
        return [['on'], ...stepsOf([it[1]]), ['off']];
      case 'symbol':
        return [['selectall'], ['symbol', 'graphic', '', 'top left'], ['deselect']];
      default:
        return [it];
    }
  });
}

/**
 * O documento da cena: uma camada, keyframe 1 com os itens `a` e keyframe `end` com `b` (null = sem keyframe de chegada), com o Shape Tween no
 * trecho do quadro 1 (Ease e Blend opcionais), como o original.
 */
export function tweenSceneOf(scene: TweenScene, end = 20): Doc {
  const steps: unknown[][] = [
    ...stepsOf(scene.a),
    scene.b === null ? ['insertFrames', end - 1, 1] : ['keyframe', end],
    ...(scene.b === null ? [] : stepsOf(scene.b)),
    ['deselect'],
    ['frame', 1],
    ['tween', 1, scene.ease ?? 0, scene.blend ?? 'distributive'],
  ];
  return buildSymbolScene(steps).doc;
}
