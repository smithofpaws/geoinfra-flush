// Os lugares do documento que o Check Spelling percorre, na ordem do original. Puro.
// Cena por cena; em cada cena o nome dela e as camadas de cima para baixo (nome da camada; quadros-chave em ordem; em cada um o rótulo ou
// comentário e os elementos do mais antigo para o mais novo). Uma instância é visitada no lugar dela (o nome do símbolo e depois o conteúdo, uma
// vez por instância); um grupo, no lugar dele. Símbolo só na Library não entra.

import type { Doc, FrameElement, Keyframe, Timeline } from '../document';
import { mediaOf } from '../bitmap';
import type { HitTimeline } from '../findReplace';
import { findSymbol } from '../symbol';
import { textOf } from '../text/field';
import type { DocumentOptions } from './setup';

export type SpellPart = 'sceneName' | 'layerName' | 'frameLabel' | 'frameComment' | 'textField' | 'symbolName' | 'bitmapName';

/** Uma instância atravessada a partir da cena: o elemento dela e o símbolo. */
export interface SpellHop {
  readonly layer: number;
  readonly keyframe: number;
  readonly frame: number;
  /** Caminho do elemento no quadro (grupos antes; o último índice é a instância). */
  readonly path: readonly number[];
  readonly symbolId: string;
}

export interface SpellPlace {
  /** Índice real em doc.timelines. */
  readonly scene: number;
  /** De fora para dentro; [] = na cena. */
  readonly hops: readonly SpellHop[];
  readonly part: SpellPart;
  /** -1 em sceneName. */
  readonly layer: number;
  /** -1 em sceneName e layerName. */
  readonly keyframe: number;
  readonly frame: number;
  /** Caminho do elemento no quadro (campo, instância do symbolName, bitmap); [] nos nomes e rótulos. */
  readonly path: readonly number[];
}

const hopKey = (h: SpellHop): string => `${h.layer}.${h.keyframe}.${h.path.join('-')}`;

/** Chave estável do lugar (a ordem dos elementos não muda com as trocas): cursor da verificação e comparação. */
export function placeKey(p: SpellPlace): string {
  return `${p.scene}|${p.hops.map(hopKey).join('>')}|${p.part}|${p.layer}.${p.keyframe}|${p.path.join('-')}`;
}

/** A timeline onde o lugar mora: a cena, ou o símbolo do último hop (escrever nele muda todas as instâncias). */
export function placeTimeline(p: SpellPlace): HitTimeline {
  const last = p.hops[p.hops.length - 1];
  return last ? { kind: 'symbol', symbolId: last.symbolId } : { kind: 'scene', scene: p.scene };
}

const timelineOf = (doc: Doc, t: HitTimeline): Timeline | undefined => (t.kind === 'scene' ? doc.timelines[t.scene] : findSymbol(doc, t.symbolId)?.timeline);

function elementAt(key: Keyframe, path: readonly number[]): FrameElement | null {
  let list: readonly FrameElement[] = key.elements;
  let found: FrameElement | undefined;
  for (const i of path) {
    found = list[i];
    if (!found) return null;
    list = found.elements;
  }
  return found ?? null;
}

const keyframeAtFrame = (layerKeys: readonly Keyframe[], frame: number): number => layerKeys.findIndex((k) => frame >= k.start && frame < k.start + k.duration);

/** Os lugares na ordem do original, filtrados pelas Document options. Não entra em símbolo sem instância; corta ciclo de símbolos. */
export function spellPlaces(doc: Doc, opts: DocumentOptions, currentScene: number): SpellPlace[] {
  const out: SpellPlace[] = [];
  const walk = (t: Timeline, scene: number, hops: readonly SpellHop[]) => {
    const inChain = new Set(hops.map((h) => h.symbolId));
    t.layers.forEach((layer, li) => {
      if (opts.sceneLayerNames) out.push({ scene, hops, part: 'layerName', layer: li, keyframe: -1, frame: -1, path: [] });
      layer.keyframes.forEach((k, ki) => {
        const at = { scene, hops, layer: li, keyframe: ki, frame: k.start };
        if (opts.frameLabels && k.label) out.push({ ...at, part: k.label.type === 'comment' ? 'frameComment' : 'frameLabel', path: [] });
        const visit = (e: FrameElement, path: readonly number[]) => {
          if (e.instance) {
            if (opts.symbolNames) out.push({ ...at, part: 'symbolName', path });
            const symbol = findSymbol(doc, e.instance.symbolId);
            if (symbol && !inChain.has(symbol.id)) walk(symbol.timeline, scene, [...hops, { layer: li, keyframe: ki, frame: k.start, path, symbolId: symbol.id }]);
            return;
          }
          if (e.bitmap) {
            if (opts.symbolNames) out.push({ ...at, part: 'bitmapName', path });
            return;
          }
          if (e.text) {
            const text = textOf(e.text);
            const single = Array.from(text.trim()).length === 1;
            if (opts.textFields && text !== '' && (opts.singleLetterFields || !single)) out.push({ ...at, part: 'textField', path });
            return;
          }
          e.elements.forEach((c, j) => visit(c, [...path, j]));
        };
        k.elements.forEach((e, i) => visit(e, [i]));
      });
    });
  };
  doc.timelines.forEach((t, i) => {
    if (opts.currentSceneOnly && i !== currentScene) return;
    if (opts.sceneLayerNames) out.push({ scene: i, hops: [], part: 'sceneName', layer: -1, keyframe: -1, frame: -1, path: [] });
    walk(t, i, []);
  });
  return out;
}

/** O texto inteiro do lugar (o campo, o nome, o rótulo sem as barras); null se o lugar não existe mais. */
export function placeText(doc: Doc, p: SpellPlace): string | null {
  const t = timelineOf(doc, placeTimeline(p));
  if (!t) return null;
  if (p.part === 'sceneName') return doc.timelines[p.scene]?.name ?? null;
  const layer = t.layers[p.layer];
  if (!layer) return null;
  if (p.part === 'layerName') return layer.name;
  const key = layer.keyframes[p.keyframe];
  if (!key || key.start !== p.frame) return null;
  if (p.part === 'frameLabel' || p.part === 'frameComment') return key.label?.name ?? null;
  const e = elementAt(key, p.path);
  if (!e) return null;
  if (p.part === 'textField') return e.text ? textOf(e.text) : null;
  if (p.part === 'symbolName') return e.instance ? (findSymbol(doc, e.instance.symbolId)?.name ?? null) : null;
  return e.bitmap ? (mediaOf(doc).find((m) => m.id === e.bitmap!.mediaId)?.name ?? null) : null;
}

const PART_LABELS: Readonly<Record<SpellPart, string>> = {
  sceneName: 'scene name',
  layerName: 'layer name',
  frameLabel: 'frame label',
  frameComment: 'frame comment',
  textField: 'text field',
  symbolName: 'symbol name',
  bitmapName: 'bitmap name',
};

/** O rótulo da janela: "Word not found (text field):", "Word duplicated (text field):"... */
export function placeLabel(p: SpellPlace, duplicate: boolean): string {
  return `Word ${duplicate ? 'duplicated' : 'not found'} (${PART_LABELS[p.part]}):`;
}

/** Os lugares que contam como seleção (ver selectionPlaces). */
export interface SpellSelection {
  readonly scene: number;
  /** As instâncias e grupos abertos no lugar, de fora para dentro, cada um pelo elemento no quadro do nível de fora. */
  readonly levels: readonly { readonly layer: number; readonly frame: number; readonly index: number }[];
  readonly layer: number;
  readonly frame: number;
  readonly elements: readonly number[];
}

/**
 * Os lugares de dentro de cada elemento indicado: campo = ele; grupo/instância = o conteúdo, sem o symbolName da instância. Em edição no lugar
 * (`levels`) o conjunto de lugares é o mesmo, só que a partir do nível aberto. Seleção que não acha elemento = vazio.
 */
export function selectionPlaces(doc: Doc, places: readonly SpellPlace[], sel: SpellSelection): ReadonlySet<string> {
  let timeline: Timeline | undefined = doc.timelines[sel.scene];
  let hops: SpellHop[] = [];
  let path: number[] = [];
  let layer = sel.layer;
  let frame = sel.frame;
  let keyframe = -1;
  const locate = (): Keyframe | undefined => {
    const l = timeline?.layers[layer];
    keyframe = l ? keyframeAtFrame(l.keyframes, frame) : -1;
    return l?.keyframes[keyframe];
  };
  for (const level of sel.levels) {
    // Num grupo dentro de grupo, camada e quadro são os do nível de fora.
    if (path.length === 0) {
      layer = level.layer;
      frame = level.frame;
    }
    const key = locate();
    if (!key) return new Set();
    const e = elementAt(key, [...path, level.index]);
    if (!e) return new Set();
    if (e.instance) {
      const symbol = findSymbol(doc, e.instance.symbolId);
      if (!symbol) return new Set();
      hops = [...hops, { layer, keyframe, frame: key.start, path: [...path, level.index], symbolId: symbol.id }];
      timeline = symbol.timeline;
      path = [];
    } else path = [...path, level.index];
  }
  // A camada e o quadro do estado atual são os do nível mais de dentro (o do símbolo aberto ou o mesmo do grupo).
  layer = sel.layer;
  frame = sel.frame;
  const key = locate();
  if (!key) return new Set();
  const keys = new Set<string>();
  for (const index of sel.elements) {
    const e = elementAt(key, [...path, index]);
    if (!e) continue;
    const full = [...path, index];
    for (const p of places) {
      if (p.scene !== sel.scene) continue;
      if (e.instance) {
        const hop = p.hops[hops.length];
        const inside =
          p.hops.length > hops.length &&
          hops.every((h, i) => hopKey(h) === hopKey(p.hops[i]!)) &&
          !!hop &&
          hop.layer === layer &&
          hop.keyframe === keyframe &&
          hop.path.length === full.length &&
          hop.path.every((n, i) => n === full[i]);
        if (inside) keys.add(placeKey(p));
      } else {
        const same =
          p.hops.length === hops.length &&
          hops.every((h, i) => hopKey(h) === hopKey(p.hops[i]!)) &&
          p.layer === layer &&
          p.keyframe === keyframe &&
          p.part === 'textField' &&
          (e.text ? p.path.length === full.length : p.path.length > full.length) &&
          full.every((n, i) => n === p.path[i]);
        // Um grupo traz também as instâncias de dentro: o conteúdo delas.
        const viaInstance =
          !e.text &&
          p.hops.length > hops.length &&
          hops.every((h, i) => hopKey(h) === hopKey(p.hops[i]!)) &&
          p.hops[hops.length]!.layer === layer &&
          p.hops[hops.length]!.keyframe === keyframe &&
          p.hops[hops.length]!.path.length > full.length &&
          full.every((n, i) => n === p.hops[hops.length]!.path[i]);
        if (same || viaInstance) keys.add(placeKey(p));
      }
    }
  }
  return keys;
}

/** O grupo ou a instância mais de fora a que o lugar pertence (a chave dele), ou null (o lugar está solto no quadro). */
function containerOf(p: SpellPlace): string | null {
  const first = p.hops[0];
  if (first) return `${p.scene}|${first.layer}.${first.keyframe}|${first.path.length > 1 ? `g${first.path[0]}` : `i${first.path[0]}`}`;
  if (p.part === 'textField' && p.path.length > 1) return `${p.scene}|${p.layer}.${p.keyframe}|g${p.path[0]}`;
  return null;
}

/** Sem seleção: os lugares do conteúdo do primeiro grupo ou instância do percurso (vazio = não há). */
export function firstContainerPlaces(places: readonly SpellPlace[]): ReadonlySet<string> {
  const first = places.map(containerOf).find((c) => c !== null);
  if (!first) return new Set();
  return new Set(places.filter((p) => containerOf(p) === first).map(placeKey));
}
