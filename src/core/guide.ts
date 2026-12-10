// Camadas Guide e Motion Guide: os dois comandos do menu de contexto da Timeline (Guide, Add Classic Motion Guide). Comportamento
// como o original. Código puro e imutável: devolve `Timeline` nova.

import { blankKeyframe, layerFrameCount, type Timeline } from './document';
import { descendants, insertGuideRow, isGuide, singleLayer, type TimelineEdit } from './layers';

/**
 * Botão direito > Guide. Camada comum: vira 'guide' (só o tipo; a de baixo não é presa). Guia (o item marcado): volta a 'normal' e
 * as guiadas dela soltam (normal, no nível da guia). null na pasta, máscara, mascarada, guiada e fora da lista (itens desabilitados).
 */
export function toggleGuide(t: Timeline, index: number): Timeline | null {
  const l = t.layers[index];
  if (!l) return null;
  if (isGuide(l)) {
    const group = new Set(descendants(t, index));
    return {
      ...t,
      layers: t.layers.map((x, i) => (i === index ? { ...x, layerType: 'normal' as const } : group.has(i) ? { ...x, layerType: 'normal' as const, parentId: l.parentId } : x)),
    };
  }
  if (l.layerType !== 'normal') return null;
  return { ...t, layers: t.layers.map((x, i) => (i === index ? { ...x, layerType: 'guide' as const } : x)) };
}

/**
 * Botão direito > Add Classic Motion Guide numa camada comum: uma guia "Guide: <nome>" logo acima, no nível dela, com um keyframe vazio do tamanho
 * da camada; a camada vira guiada e a guia vira a atual e a única selecionada. null fora de camada comum.
 */
export function addMotionGuide(t: Timeline, index: number): TimelineEdit | null {
  const l = t.layers[index];
  if (!l || l.layerType !== 'normal') return null;
  const withGuide = insertGuideRow(t, index, `Guide: ${l.name}`, [blankKeyframe(0, Math.max(1, layerFrameCount(l)))]);
  const guide = withGuide.layers[index]!;
  return {
    timeline: {
      ...withGuide,
      layers: withGuide.layers.map((x, i) => (i === index + 1 ? { ...x, layerType: 'guided' as const, parentId: guide.id } : x)),
    },
    layers: singleLayer(index),
  };
}
