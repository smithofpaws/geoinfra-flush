// Modify > Timeline > Distribute to Layers (Ctrl+Shift+D): cada elemento selecionado (grupo, Drawing Object, instância, bitmap) e cada parte ligada da
// forma solta selecionada vai para uma camada nova, logo abaixo da camada atual. Comportamento como o original `dtl-*`
//. Código puro e imutável;

import {
  blankKeyframe,
  frameContentAt,
  setFrameContent,
  timelineFrameCount,
  type Doc,
  type FrameElement,
} from './document';
import type { EditScope } from './editInPlace';
import { applyTimelineEdit, insertLayerBelow, isFolder, singleLayer } from './layers';
import { stageSelectionCells, type FramesStageState } from './frames';
import { hasShapeParts, selectAllContent } from './group';
import type { StepAction } from './historyPanel';
import { floatingAtOffset, placeStageSelection, stagePartFrame, stagePartsBottomUp, type PlacedSelection, type StagePart } from './selection';
import { cleanupShape, emptyShape, shapeBounds, type Shape } from './shape';
import { textOf } from './text/field';
import { convertEnabled, findSymbol } from './symbol';

/**
 * Habilitado com qualquer seleção no palco do quadro atual (como o Convert to Symbol), também com a seleção de vários quadros, e fora da edição no lugar
 * de um grupo: lá o original cria camadas vazias na cena e não tira nada do grupo, defeito que o Flush não copia (desabilita).
 */
export function distributeEnabled(sel: PlacedSelection | null, frame: number, scope: EditScope | null): boolean {
  return !scope && convertEnabled(sel, frame);
}

const twips = (v: number): number => Math.round(v * 20);
const pointKey = (p: readonly [number, number]): string => `${twips(p[0])},${twips(p[1])}`;

/**
 * As partes ligadas de `shape`: arestas que se encostam numa ponta (mesmo ponto em twips) ficam na mesma parte; cada parte é um Shape com as arestas
 * originais, na ordem relativa de antes, sem fundir nada. Ordem das partes (um caso só conferido, dtl-base: reta, retângulo da esquerda, retângulo da
 * direita; regra escolhida, não isolada): maior topo (minY) primeiro, depois menor esquerda (minX), depois a ordem da primeira aresta. `[]` se vazia.
 */
export function looseParts(shape: Shape): Shape[] {
  const n = shape.edges.length;
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!;
      i = parent[i]!;
    }
    return i;
  };
  const owner = new Map<string, number>();
  shape.edges.forEach((e, i) => {
    for (const p of [e.seg.a, e.seg.b]) {
      const key = pointKey(p);
      const other = owner.get(key);
      if (other === undefined) owner.set(key, i);
      else parent[find(i)] = find(other);
    }
  });
  const groups = new Map<number, Shape>();
  shape.edges.forEach((e, i) => {
    const root = find(i);
    const part = groups.get(root);
    if (part) part.edges.push(e);
    else groups.set(root, { edges: [e] });
  });
  const parts = [...groups.values()].map((p, order) => ({ p, order, box: shapeBounds(p)! }));
  parts.sort((a, b) => b.box.minY - a.box.minY || a.box.minX - b.box.minX || a.order - b.order);
  return parts.map((x) => x.p);
}

/** O que vira uma camada nova: o nome (ausente = "Layer N") e o conteúdo do keyframe dela. */
interface Item {
  readonly name?: string;
  readonly shape: Shape;
  readonly elements: readonly FrameElement[];
}

/**
 * O nome da camada de um elemento: instância de símbolo, bitmap e vídeo dão o nome do item da Library; o campo de texto, o nome da instância
 * (Dynamic e Input com nome) ou o texto do campo (dl-text, dl-ba1); o resto, nenhum.
 */
function itemName(doc: Doc, e: FrameElement): string | undefined {
  if (e.text) return e.text.textType !== 'static' && e.text.name !== '' ? e.text.name : textOf(e.text);
  if (e.instance) return findSymbol(doc, e.instance.symbolId)?.name;
  if (e.bitmap) return doc.media?.find((m) => m.id === e.bitmap!.mediaId)?.name;
  if (e.video) return doc.media?.find((m) => m.id === e.video!.mediaId)?.name;
  return undefined;
}

/**
 * Distribute to Layers. Para cada parte da seleção, na pilha ao contrário (camadas de cima para baixo e, na camada, o keyframe mais tarde
 * primeiro), os elementos selecionados, do de cima da pilha para o de baixo, e por
 * último as partes ligadas da forma solta selecionada (`looseParts`), cada um vira uma camada nova de um keyframe só, do quadro 1 ao fim da linha do tempo
 * (qualquer que fosse o keyframe de origem), com o elemento como estava (nenhuma matriz refeita). As camadas entram logo abaixo da camada atual, no nível
 * dela (insertLayerBelow: mesma pasta, mascarada pela mesma máscara, guiada pela mesma guia), na ordem acima; instância e bitmap dão o nome do item, todas
 * gastam os contadores de camada e de cor. O keyframe de origem continua keyframe, sem o que saiu. Depois: a primeira camada nova é a atual (a única
 * selecionada na lista), tudo o que foi distribuído continua selecionado (um por camada) e as células são o keyframe de cada camada nova. null se desabilitado.
 * Não muta nada.
 */
export function distributeToLayers(state: FramesStageState): FramesStageState | null {
  const { doc, selection, frame } = state;
  if (!selection || !distributeEnabled(selection, frame, state.scope)) return null;
  const t0 = doc.timelines[0]!;
  const length = Math.max(1, timelineFrameCount(t0));

  // 1. O que sai de cada camada de origem e a lista de camadas a criar.
  const items: Item[] = [];
  let source = doc;
  const parts: StagePart[] = stagePartsBottomUp(selection).reverse();
  for (const part of parts) {
    const at = stagePartFrame(selection, part);
    const content = frameContentAt(source, part.layer, at);
    if (!content) continue;
    const f = part.selection;
    const has = hasShapeParts(f);
    const picked = [...new Set(f.groups)].filter((i) => !!content.elements[i]).sort((a, b) => b - a);
    for (const i of picked) {
      const element = content.elements[i]!;
      const name = itemName(doc, element);
      items.push({ ...(name !== undefined ? { name } : {}), shape: emptyShape(), elements: [element] });
    }
    if (has) for (const piece of looseParts(cleanupShape(floatingAtOffset(f.lifted)))) items.push({ shape: piece, elements: [] });
    const gone = new Set(picked);
    source = setFrameContent(source, part.layer, at, {
      shape: has ? f.lifted.rest : content.shape,
      elements: content.elements.filter((_, i) => !gone.has(i)),
    });
  }
  if (items.length === 0) return null;

  // 2. As camadas novas, uma abaixo da outra a partir da camada atual (a pasta não serve de âncora: a da primeira parte).
  const current = t0.layers[state.layers.current];
  let at = current && !isFolder(current) ? state.layers.current : parts[0]!.layer;
  let timeline = source.timelines[0]!;
  const created: { index: number; item: Item }[] = [];
  for (const item of items) {
    const made = insertLayerBelow(timeline, at, [{ ...blankKeyframe(0, length), shape: item.shape, elements: [...item.elements] }], item.name);
    timeline = made.timeline;
    at = made.index;
    created.push({ index: made.index, item });
  }

  // 3. A lista nova (remapeia as seleções guardadas pelo id) e depois a seleção das camadas novas.
  const edited = applyTimelineEdit({ ...state, doc: source, selection: null, subselection: null, pen: null }, timeline, singleLayer(created[0]!.index), frame);
  const placed = placeStageSelection(
    frame,
    created.flatMap(({ index, item }): StagePart[] => {
      const all = selectAllContent({ shape: item.shape, elements: item.elements });
      return all ? [{ layer: index, selection: all }] : [];
    }),
    created[0]!.index,
  );
  const cells = placed ? stageSelectionCells(edited.doc.timelines[0]!, placed) : null;
  return { ...state, ...edited, selection: placed, cells };
}

/** O passo de Desfazer e o estado depois: o App grava `checkpoint(action)` (estado de antes, com seleção, células e linhas) e aplica `next`. null = nada. */
export function planDistributeToLayers(state: FramesStageState): { action: StepAction; next: FramesStageState } | null {
  const next = distributeToLayers(state);
  return next ? { action: 'layer.distribute', next } : null;
}
