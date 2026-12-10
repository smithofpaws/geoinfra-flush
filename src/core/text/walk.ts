// Percorre os campos de texto de um documento (cenas e símbolos, dentro de grupos). Não entra nas instâncias: o conteúdo delas é
// uma cópia do símbolo (resolveInstances a refaz), e o símbolo já é percorrido pela Library.
import type { Doc, GroupElement, Timeline } from '../document';
import { mapScreenTimelines, screenTimelines } from '../screenTree';

/** Os campos na ordem do primeiro uso: as cenas (camadas de cima para baixo, quadros em ordem), depois os símbolos da Library. */
export function forEachText(doc: Doc, fn: (e: GroupElement) => void): void {
  const visit = (list: readonly GroupElement[]): void => {
    for (const e of list) {
      if (e.text) fn(e);
      else if (!e.instance) visit(e.elements);
    }
  };
  const timeline = (t: Timeline): void => {
    for (const layer of t.layers) for (const k of layer.keyframes) visit(k.elements);
  };
  for (const t of doc.timelines) timeline(t);
  // As telas guardadas (as outras que não a atual) também têm campos.
  for (const t of screenTimelines(doc)) timeline(t);
  for (const item of doc.library ?? []) timeline(item.timeline);
}

/** Troca cada campo por `fn(campo)`; devolve o mesmo documento quando nada muda (identidade por campo). Não refaz as instâncias. */
export function mapTexts(doc: Doc, fn: (e: GroupElement) => GroupElement): Doc {
  const list = (elements: readonly GroupElement[]): readonly GroupElement[] => {
    let changed = false;
    const out = elements.map((e) => {
      const next = e.text ? fn(e) : e.instance ? e : mapGroup(e);
      if (next !== e) changed = true;
      return next;
    });
    return changed ? out : elements;
  };
  const mapGroup = (g: GroupElement): GroupElement => {
    const elements = list(g.elements);
    return elements === g.elements ? g : { ...g, elements: [...elements] };
  };
  const timeline = (t: Timeline): Timeline => {
    let changed = false;
    const layers = t.layers.map((layer) => {
      let layerChanged = false;
      const keyframes = layer.keyframes.map((k) => {
        const elements = list(k.elements);
        if (elements === k.elements) return k;
        layerChanged = true;
        return { ...k, elements: [...elements] };
      });
      if (!layerChanged) return layer;
      changed = true;
      return { ...layer, keyframes };
    });
    return changed ? { ...t, layers } : t;
  };
  const timelines = doc.timelines.map(timeline);
  const library = doc.library?.map((item) => {
    const t = timeline(item.timeline);
    return t === item.timeline ? item : { ...item, timeline: t };
  });
  const withScreens = mapScreenTimelines(doc, timeline);
  const timelinesChanged = timelines.some((t, i) => t !== doc.timelines[i]);
  const libraryChanged = !!library && library.some((item, i) => item !== doc.library![i]);
  if (!timelinesChanged && !libraryChanged && withScreens === doc) return doc;
  return { ...withScreens, timelines, ...(library ? { library } : {}) };
}
