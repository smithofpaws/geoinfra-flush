// Edit > Find and Replace e Find Next: achar e trocar cores, instâncias de símbolo e de bitmap no documento ou na cena atual.
// Comportamento como o original. Código puro e imutável: a interface só aplica o
// que as funções daqui devolvem (navegar até o achado, gravar um passo por troca, mostrar o aviso).

import type { Doc, FrameElement, Keyframe, Layer, SymbolItem, Timeline } from './document';
import type { FrameSelection } from './group';
import type { StepAction } from './historyPanel';
import { canonicalColor } from './color';
import { exitSymbolLevels, symbolDependsOn, type SymbolMemories, type SymbolSession } from './symbolEdit';
import { leaveScene, settleRememberedScenes, unSceneView, type SceneMemories, type SceneMemory, type SceneTrack } from './scenes';
import { commitStageSelection, stageHoldsEdits } from './multiLayer';
import { lift, noParts } from './selection';
import { cleanupShape, withStrokePaint, type Shape } from './shape';
import { findSymbol, libraryOf, resolveInstances } from './symbol';
import { mediaOf } from './bitmap';
import { fieldMatchesFont, runMatchesFont, textOccurrences, type FontSearch, type TextSearch } from './findText';
import { renameLayer } from './layers';
import { replaceRange } from './text/edit';
import { textOf, type TextField } from './text/field';
import type { FontEnvironment, FontStyleName } from './text/fonts';
import { applyToRun } from './text/textProps';
import { refreshTextArea } from './text/textTool';

// ---- Painel ----

export type FindFor = 'text' | 'font' | 'color' | 'symbol' | 'sound' | 'video' | 'bitmap';
/** A lista For na ordem do original; `active` false = página só exibida e botões inertes (Sound e Video estão fora do escopo; Text e Font entraram). */
export const FIND_FOR_ITEMS: readonly { readonly id: FindFor; readonly label: string; readonly active: boolean }[] = [
  { id: 'text', label: 'Text', active: true },
  { id: 'font', label: 'Font', active: true },
  { id: 'color', label: 'Color', active: true },
  { id: 'symbol', label: 'Symbol', active: true },
  { id: 'sound', label: 'Sound', active: false },
  { id: 'video', label: 'Video', active: false },
  { id: 'bitmap', label: 'Bitmap', active: true },
];
export type SearchIn = 'document' | 'scene';
export const SEARCH_IN_LABELS: Readonly<Record<SearchIn, string>> = { document: 'Current Document', scene: 'Current Scene' };

/** Estado do painel: programa (fora do documento, do arquivo e do Desfazer), lembrado enquanto o app roda. */
export interface FindPanelState {
  readonly searchIn: SearchIn;
  readonly page: FindFor;
  /** '#rrggbb' ou '#rrggbbaa' canônica. */
  readonly color: string;
  readonly replaceColor: string;
  readonly fills: boolean;
  readonly strokes: boolean;
  readonly liveEdit: boolean;
  /** Ids de SymbolItem / BitmapItem; null = nada escolhido (de partida e quando o item some do documento). */
  readonly symbol: string | null;
  readonly replaceSymbol: string | null;
  readonly bitmap: string | null;
  readonly replaceBitmap: string | null;
  /** Larguras de Location, Matched Items e Type, em px (a lista). */
  readonly columns: readonly [number, number, number];
  // As páginas Text e Font.
  readonly text: string;
  readonly replaceText: string;
  readonly wholeWord: boolean;
  readonly matchCase: boolean;
  readonly regex: boolean;
  /** Text fields contents. */
  readonly textFields: boolean;
  /** Frames/Layers/Parameters. */
  readonly framesLayers: boolean;
  /** Strings in ActionScript e ActionScript: marcáveis e sem efeito (o Flush não tem script). */
  readonly stringsInAS: boolean;
  readonly actionScript: boolean;
  readonly fontOn: boolean;
  readonly fontFamily: string;
  readonly styleOn: boolean;
  readonly fontStyle: FontStyleName;
  readonly sizeOn: boolean;
  readonly sizeMin: number;
  readonly sizeMax: number;
  readonly replaceFontOn: boolean;
  readonly replaceFamily: string;
  readonly replaceSizeOn: boolean;
  readonly replaceSize: number;
}
/** Estado de fábrica: não foi visto (o painel do usuário já vinha mexido); Live edit desmarcada é a vista, o resto é o neutro. */
export const FACTORY_FIND_PANEL: FindPanelState = {
  searchIn: 'document',
  page: 'text',
  color: '#000000',
  replaceColor: '#000000',
  fills: true,
  strokes: true,
  liveEdit: false,
  symbol: null,
  replaceSymbol: null,
  bitmap: null,
  replaceBitmap: null,
  columns: [184, 180, 221],
  text: '',
  replaceText: '',
  wholeWord: false,
  matchCase: false,
  regex: false,
  textFields: true,
  framesLayers: true,
  stringsInAS: true,
  actionScript: true,
  fontOn: true,
  fontFamily: '_sans',
  styleOn: false,
  fontStyle: 'Regular',
  sizeOn: false,
  sizeMin: 8,
  sizeMax: 64,
  replaceFontOn: true,
  replaceFamily: '_sans',
  replaceSizeOn: false,
  replaceSize: 8,
};

/** Os itens das listas Name: símbolos na ordem de `doc.library`, bitmaps e sons na de `doc.media`; vídeo sempre vazio (o Flush não tem). */
export function findNameItems(doc: Doc, kind: 'symbol' | 'bitmap' | 'sound' | 'video'): { id: string; name: string }[] {
  if (kind === 'symbol') return libraryOf(doc).map((s) => ({ id: s.id, name: s.name }));
  if (kind === 'video') return [];
  return mediaOf(doc).filter((m) => m.kind === kind).map((m) => ({ id: m.id, name: m.name }));
}

/** O painel com os Names que não existem mais no documento voltando a null (abrir outro documento, apagar da Library). */
export function panelForDocument(panel: FindPanelState, doc: Doc): FindPanelState {
  const symbols = new Set(libraryOf(doc).map((s) => s.id));
  const bitmaps = new Set(findNameItems(doc, 'bitmap').map((m) => m.id));
  const keepS = (id: string | null) => (id !== null && symbols.has(id) ? id : null);
  const keepB = (id: string | null) => (id !== null && bitmaps.has(id) ? id : null);
  const next = { ...panel, symbol: keepS(panel.symbol), replaceSymbol: keepS(panel.replaceSymbol), bitmap: keepB(panel.bitmap), replaceBitmap: keepB(panel.replaceBitmap) };
  return next.symbol === panel.symbol && next.replaceSymbol === panel.replaceSymbol && next.bitmap === panel.bitmap && next.replaceBitmap === panel.replaceBitmap ? panel : next;
}

// ---- O que se procura ----

export type FindQuery =
  | { readonly kind: 'color'; readonly color: string; readonly fills: boolean; readonly strokes: boolean }
  | { readonly kind: 'symbol'; readonly symbolId: string }
  | { readonly kind: 'bitmap'; readonly mediaId: string }
  | { readonly kind: 'text'; readonly search: TextSearch; readonly fields: boolean; readonly framesLayers: boolean }
  | { readonly kind: 'font'; readonly search: FontSearch };
export type FindReplacement =
  | { readonly kind: 'color'; readonly color: string }
  | { readonly kind: 'symbol'; readonly symbolId: string }
  | { readonly kind: 'bitmap'; readonly mediaId: string }
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'font'; readonly family: string | null; readonly size: number | null };
export interface FindOptions {
  /** null = página inerte (Text, Font, Sound, Video): os comandos devolvem `inert`. 'nothing' = Symbol/Bitmap sem Name: acha nada (noItems). */
  readonly query: FindQuery | null | 'nothing';
  readonly replacement: FindReplacement | null; // null = Replace e Replace All inertes
  readonly searchIn: SearchIn;
  /** Índice real da cena atual (SceneTrack.current). */
  readonly scene: number;
  /** As fontes, para refazer a área do campo trocado e casar a família. Ausente = páginas Text e Font inertes. */
  readonly env?: FontEnvironment;
  /** Live edit marcada: o Find Next num campo entra na edição com o trecho achado selecionado. */
  readonly liveEdit?: boolean;
}
export function findOptions(panel: FindPanelState, scene: number, env?: FontEnvironment): FindOptions {
  const base = { searchIn: panel.searchIn, scene, liveEdit: panel.liveEdit };
  switch (panel.page) {
    case 'color':
      return { ...base, query: { kind: 'color', color: canonicalColor(panel.color) ?? panel.color, fills: panel.fills, strokes: panel.strokes }, replacement: { kind: 'color', color: canonicalColor(panel.replaceColor) ?? panel.replaceColor } };
    case 'symbol':
      return { ...base, query: panel.symbol ? { kind: 'symbol', symbolId: panel.symbol } : 'nothing', replacement: panel.replaceSymbol ? { kind: 'symbol', symbolId: panel.replaceSymbol } : null };
    case 'bitmap':
      return { ...base, query: panel.bitmap ? { kind: 'bitmap', mediaId: panel.bitmap } : 'nothing', replacement: panel.replaceBitmap ? { kind: 'bitmap', mediaId: panel.replaceBitmap } : null };
    case 'text': {
      if (!env) return { ...base, query: null, replacement: null };
      const search: TextSearch = { text: panel.text, wholeWord: panel.wholeWord, matchCase: panel.matchCase, regex: panel.regex };
      // Texto procurado vazio = "No items found." (não como o original).
      return { ...base, env, query: panel.text === '' ? 'nothing' : { kind: 'text', search, fields: panel.textFields, framesLayers: panel.framesLayers }, replacement: { kind: 'text', text: panel.replaceText } };
    }
    case 'font': {
      if (!env) return { ...base, query: null, replacement: null };
      const search: FontSearch = { family: panel.fontOn ? panel.fontFamily : null, style: panel.styleOn ? panel.fontStyle : null, size: panel.sizeOn ? [panel.sizeMin, panel.sizeMax] : null };
      const replacement: FindReplacement | null = panel.replaceFontOn || panel.replaceSizeOn ? { kind: 'font', family: panel.replaceFontOn ? panel.replaceFamily : null, size: panel.replaceSizeOn ? panel.replaceSize : null } : null;
      return { ...base, env, query: { kind: 'font', search }, replacement };
    }
    default:
      return { ...base, query: null, replacement: null };
  }
}

// ---- Achados ----

export type HitTimeline = { readonly kind: 'scene'; readonly scene: number } | { readonly kind: 'symbol'; readonly symbolId: string };
export type HitPart = 'fill' | 'stroke' | 'instance' | 'bitmap' | 'textField' | 'layerName' | 'frameLabel' | 'fontField';
export interface FindHit {
  readonly timeline: HitTimeline;
  /** Índice em Timeline.layers (0 = a de cima). */
  readonly layer: number;
  /** Índice em Layer.keyframes. */
  readonly keyframe: number;
  /** Keyframe.start (o "Frame 'n'" é frame + 1). */
  readonly frame: number;
  /** [] = desenho solto do keyframe; [i] = elements[i]; [i, j] = elements[i].elements[j] (grupos aninhados). */
  readonly path: readonly number[];
  readonly part: HitPart;
  /** A ocorrência [início, fim) no texto do campo, no nome da camada ou no rótulo (página Text). Ausente nas outras. */
  readonly range?: readonly [number, number];
}

/** Os símbolos usados: alcançáveis a partir das cenas por instâncias em qualquer camada, quadro, grupo e símbolo usado. */
export function usedSymbols(doc: Doc): ReadonlySet<string> {
  const used = new Set<string>();
  const visitList = (list: readonly FrameElement[]) => {
    for (const e of list) {
      if (e.instance) visitSymbol(e.instance.symbolId);
      else visitList(e.elements);
    }
  };
  const visitTimeline = (t: Timeline) => t.layers.forEach((l) => l.keyframes.forEach((k) => visitList(k.elements)));
  const visitSymbol = (id: string) => {
    if (used.has(id)) return;
    const item = findSymbol(doc, id);
    if (!item) return;
    used.add(id);
    visitTimeline(item.timeline);
  };
  doc.timelines.forEach(visitTimeline);
  return used;
}

const solidColor = (paint: { readonly color: string; readonly gradient?: unknown; readonly bitmap?: unknown } | null, color: string): boolean => !!paint && !paint.gradient && !paint.bitmap && paint.color === color;

/** O desenho solto tem lado de aresta com preenchimento sólido da cor / traço sólido da cor (gradiente e bitmap nunca casam). */
const shapeHasFill = (shape: Shape, color: string): boolean => shape.edges.some((e) => solidColor(e.left, color) || solidColor(e.right, color));
const shapeHasStroke = (shape: Shape, color: string): boolean => shape.edges.some((e) => solidColor(e.stroke, color));

/** Todos os achados, na ordem do original. Não desce em instâncias (shape/elements delas são do símbolo). */
export function findHits(doc: Doc, query: FindQuery, searchIn: SearchIn, scene: number, env?: FontEnvironment): FindHit[] {
  const hits: FindHit[] = [];
  const scan = (timeline: HitTimeline, t: Timeline) => {
    t.layers.forEach((layer, li) => {
      if (query.kind === 'text' && query.framesLayers) {
        for (const range of textOccurrences(layer.name, query.search) ?? []) hits.push({ timeline, layer: li, keyframe: -1, frame: -1, path: [], part: 'layerName', range });
      }
      layer.keyframes.forEach((k, ki) => {
        const at = { timeline, layer: li, keyframe: ki, frame: k.start };
        if (query.kind === 'text' || query.kind === 'font') {
          if (query.kind === 'text' && query.framesLayers && k.label) {
            for (const range of textOccurrences(k.label.name, query.search) ?? []) hits.push({ ...at, path: [], part: 'frameLabel', range });
          }
          const visitText = (e: FrameElement, path: readonly number[]) => {
            if (e.instance || e.bitmap) return;
            if (e.text) {
              if (query.kind === 'text') {
                if (query.fields) for (const range of textOccurrences(textOf(e.text), query.search) ?? []) hits.push({ ...at, path, part: 'textField', range });
              } else if (env && fieldMatchesFont(e.text, query.search, env)) hits.push({ ...at, path, part: 'fontField' });
              return;
            }
            e.elements.forEach((c, j) => visitText(c, [...path, j]));
          };
          k.elements.forEach((e, i) => visitText(e, [i]));
          return;
        }
        if (query.kind === 'color') {
          const color = query.color;
          const shapeHits = (shape: Shape, path: readonly number[]) => {
            if (query.fills && shapeHasFill(shape, color)) hits.push({ ...at, path, part: 'fill' });
            if (query.strokes && shapeHasStroke(shape, color)) hits.push({ ...at, path, part: 'stroke' });
          };
          const visit = (e: FrameElement, path: readonly number[]) => {
            // Instância e bitmap: o conteúdo é do símbolo (procurado na própria timeline) ou pixels.
            if (e.instance || e.bitmap || e.text) return;
            shapeHits(e.shape, path);
            e.elements.forEach((c, j) => visit(c, [...path, j]));
          };
          shapeHits(k.shape, []);
          k.elements.forEach((e, i) => visit(e, [i]));
          return;
        }
        const visit = (e: FrameElement, path: readonly number[]) => {
          if (query.kind === 'symbol' && e.instance) {
            if (e.instance.symbolId === query.symbolId) hits.push({ ...at, path, part: 'instance' });
            return;
          }
          if (query.kind === 'bitmap' && e.bitmap) {
            if (e.bitmap.mediaId === query.mediaId) hits.push({ ...at, path, part: 'bitmap' });
            return;
          }
          if (e.instance || e.bitmap) return;
          e.elements.forEach((c, j) => visit(c, [...path, j]));
        };
        k.elements.forEach((e, i) => visit(e, [i]));
      });
    });
  };
  if (searchIn === 'scene') {
    const t = doc.timelines[scene];
    if (t) scan({ kind: 'scene', scene }, t);
    return hits;
  }
  doc.timelines.forEach((t, i) => scan({ kind: 'scene', scene: i }, t));
  const used = usedSymbols(doc);
  for (const item of libraryOf(doc)) if (used.has(item.id)) scan({ kind: 'symbol', symbolId: item.id }, item.timeline);
  return hits;
}

/** A posição da timeline na ordem da busca (cenas pelo índice, depois os símbolos pelo índice em doc.library); -1 = não existe mais. */
function timelineRank(doc: Doc, t: HitTimeline): number {
  if (t.kind === 'scene') return t.scene < doc.timelines.length ? t.scene : -1;
  const at = libraryOf(doc).findIndex((s) => s.id === t.symbolId);
  return at < 0 ? -1 : doc.timelines.length + at;
}
const PART_RANK: Readonly<Record<HitPart, number>> = { fill: 0, stroke: 1, instance: 0, bitmap: 0, textField: 0, layerName: 0, frameLabel: 0, fontField: 0 };

/** Ordem total: timeline, camada, keyframe, path (prefixo antes), part (preenchimento antes do traço). */
export function compareHits(doc: Doc, a: FindHit, b: FindHit): number {
  const ta = timelineRank(doc, a.timeline) - timelineRank(doc, b.timeline);
  if (ta) return ta;
  if (a.layer !== b.layer) return a.layer - b.layer;
  if (a.keyframe !== b.keyframe) return a.keyframe - b.keyframe;
  for (let i = 0; i < Math.min(a.path.length, b.path.length); i++) if (a.path[i] !== b.path[i]) return a.path[i]! - b.path[i]!;
  if (a.path.length !== b.path.length) return a.path.length - b.path.length;
  const byPart = PART_RANK[a.part] - PART_RANK[b.part];
  return byPart || (a.range?.[0] ?? 0) - (b.range?.[0] ?? 0);
}
export const sameHit = (a: FindHit, b: FindHit): boolean =>
  a.layer === b.layer &&
  a.keyframe === b.keyframe &&
  a.part === b.part &&
  a.range?.[0] === b.range?.[0] &&
  a.path.length === b.path.length &&
  a.path.every((n, i) => n === b.path[i]) &&
  (a.timeline.kind === 'scene' ? b.timeline.kind === 'scene' && a.timeline.scene === b.timeline.scene : b.timeline.kind === 'symbol' && a.timeline.symbolId === b.timeline.symbolId);

/** O próximo achado depois de `cursor`: null/inválido = o primeiro; 'end' = nenhum. O documento pode ter mudado desde o cursor: segue pela chave. */
function nextHit(doc: Doc, hits: readonly FindHit[], cursor: FindHit | 'end' | null): FindHit | undefined {
  if (cursor === 'end') return undefined;
  if (cursor === null || timelineRank(doc, cursor.timeline) < 0) return hits[0];
  return hits.find((h) => compareHits(doc, h, cursor) > 0);
}

export interface FindRow {
  readonly location: string;
  readonly matched: string;
  readonly type: string;
}

const timelineOf = (doc: Doc, t: HitTimeline): Timeline | undefined => (t.kind === 'scene' ? doc.timelines[t.scene] : findSymbol(doc, t.symbolId)?.timeline);

/**
 * A linha da lista: Location como a do original (Scene 'x' -> Layer 'y', mais Frame 'n' no que não é desenho solto), Type e Matched Items.
 * O original deixa o apóstrofo final de fora na forma solta; o Flush o fecha (escolha do Flush).
 */
export function hitRow(doc: Doc, hit: FindHit, query: FindQuery, via: 'next' | 'all' = 'next'): FindRow {
  const t = timelineOf(doc, hit.timeline);
  if (query.kind === 'text' || query.kind === 'font') return textRow(doc, hit, query, via);
  const head = hit.timeline.kind === 'scene' ? `Scene '${t?.name ?? ''}'` : `Symbol '${t?.name ?? ''}'`;
  const layer = t?.layers[hit.layer]?.name ?? '';
  const location = `${head} -> Layer '${layer}'` + (hit.path.length > 0 ? ` -> Frame '${hit.frame + 1}'` : '');
  const type = hit.part === 'fill' ? 'Shape Fill Color' : hit.part === 'stroke' ? 'Shape Stroke Color' : '';
  const matched = query.kind === 'symbol' ? (findSymbol(doc, query.symbolId)?.name ?? '') : query.kind === 'bitmap' ? (mediaOf(doc).find((m) => m.id === query.mediaId)?.name ?? '') : '';
  return { location, matched, type };
}

/**
 * A linha da página Text ou Font: o Find All do Text mostra Screen '<cena ou símbolo>'; o Find Next, o campo em
 * Scene 'x' -> Layer 'y' -> Frame 'n' (a camada só em Scene 'x', o rótulo sem o Frame); a página Font, os dois no formato do campo.
 * Matched Items = o texto inteiro do campo, o nome da camada ou do rótulo. Type fica vazio (a coluna some nestas páginas).
 */
function textRow(doc: Doc, hit: FindHit, query: FindQuery, via: 'next' | 'all'): FindRow {
  const t = timelineOf(doc, hit.timeline);
  const name = t?.name ?? '';
  const head = hit.timeline.kind === 'scene' ? `Scene '${name}'` : `Symbol '${name}'`;
  const layer = t?.layers[hit.layer]?.name ?? '';
  const key = t?.layers[hit.layer]?.keyframes[hit.keyframe];
  let matched = '';
  if (hit.part === 'layerName') matched = layer;
  else if (hit.part === 'frameLabel') matched = key?.label?.name ?? '';
  else {
    const e = key ? elementAt(key, hit.path) : null;
    matched = e?.text ? textOf(e.text) : '';
  }
  if (query.kind === 'text' && via === 'all') return { location: `Screen '${name}'`, matched, type: '' };
  const location = hit.part === 'layerName' ? head : hit.part === 'frameLabel' ? `${head} -> Layer '${layer}'` : `${head} -> Layer '${layer}' -> Frame '${hit.frame + 1}'`;
  return { location, matched, type: '' };
}

// ---- Trocar ----

/** O keyframe do achado (a camada e o keyframe ainda existem e batem com o `start` gravado). */
function keyframeOf(t: Timeline | undefined, hit: FindHit): { layer: Layer; key: Keyframe } | null {
  const layer = t?.layers[hit.layer];
  const key = layer?.keyframes[hit.keyframe];
  return layer && key && key.start === hit.frame ? { layer, key } : null;
}
/** O elemento no caminho `path` (o desenho solto não é elemento: path []). */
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

/** O elemento no caminho refeito por `f`; o mesmo `list` quando `f` devolve o mesmo elemento. */
function mapPath(list: readonly FrameElement[], path: readonly number[], f: (e: FrameElement) => FrameElement): readonly FrameElement[] {
  const [i, ...rest] = path;
  const e = list[i!];
  if (!e) return list;
  const next = rest.length === 0 ? f(e) : e.instance || e.bitmap ? e : { ...e, elements: mapPath(e.elements, rest, f) };
  return next === e ? list : list.map((x, k) => (k === i ? next : x));
}

/** O shape (desenho solto do keyframe ou de um grupo) com os lados e traços sólidos da cor `from` trocados por `to`, só do atributo do `part`. */
function recolorShape(shape: Shape, part: 'fill' | 'stroke', from: string, to: string): Shape {
  let changed = false;
  const edges = shape.edges.map((e) => {
    if (part === 'fill') {
      const left = solidColor(e.left, from) ? { color: to } : e.left;
      const right = solidColor(e.right, from) ? { color: to } : e.right;
      if (left === e.left && right === e.right) return e;
      changed = true;
      return { ...e, left, right };
    }
    if (!e.stroke || !solidColor(e.stroke, from)) return e;
    changed = true;
    return { ...e, stroke: withStrokePaint(e.stroke, { color: to }) };
  });
  // cleanupShape é o que funde as vizinhas que ficam com a mesma cor e junta as retas (o Replace do original funde; o repintar do Properties não).
  return changed ? cleanupShape({ edges }) : shape;
}

/** O documento com o `Timeline` do achado trocado por `next`. */
function withTimeline(doc: Doc, t: HitTimeline, next: Timeline): Doc {
  if (t.kind === 'scene') return { ...doc, timelines: doc.timelines.map((x, i) => (i === t.scene ? next : x)) };
  const library = libraryOf(doc).map((s): SymbolItem => (s.id === t.symbolId ? { ...s, timeline: next } : s));
  return { ...doc, library };
}

/**
 * O documento com o achado trocado (cleanupShape na forma tocada; resolveInstances). Ciclo, item igual ou achado que não vale mais: o mesmo `doc`.
 * Escreve também em camada travada e escondida (não passa por drawOnLayer).
 */
export function replaceHit(doc: Doc, hit: FindHit, query: FindQuery, replacement: FindReplacement, env?: FontEnvironment): Doc {
  const t = timelineOf(doc, hit.timeline);
  // O nome da camada não tem keyframe (keyframe -1): troca a ocorrência no nome; nome vazio não troca.
  if (hit.part === 'layerName') {
    const name = t?.layers[hit.layer]?.name;
    if (!t || name === undefined || !hit.range || query.kind !== 'text' || replacement.kind !== 'text') return doc;
    const renamed = renameLayer(t, hit.layer, name.slice(0, hit.range[0]) + replacement.text + name.slice(hit.range[1]));
    return renamed && renamed.layers[hit.layer]!.name !== '' ? withTimeline(doc, hit.timeline, renamed) : doc;
  }
  const at = keyframeOf(t, hit);
  if (!t || !at) return doc;
  const { layer, key } = at;
  let nextKey: Keyframe;
  if (query.kind === 'color' && replacement.kind === 'color' && (hit.part === 'fill' || hit.part === 'stroke')) {
    if (replacement.color === query.color) return doc;
    if (hit.path.length === 0) {
      const shape = recolorShape(key.shape, hit.part, query.color, replacement.color);
      if (shape === key.shape) return doc;
      nextKey = { ...key, shape };
    } else {
      const e = elementAt(key, hit.path);
      if (!e || e.instance || e.bitmap) return doc;
      const shape = recolorShape(e.shape, hit.part, query.color, replacement.color);
      if (shape === e.shape) return doc;
      nextKey = { ...key, elements: [...mapPath(key.elements, hit.path, (g) => ({ ...g, shape }))] };
    }
  } else if (query.kind === 'symbol' && replacement.kind === 'symbol' && hit.part === 'instance') {
    const e = elementAt(key, hit.path);
    if (!e?.instance || e.instance.symbolId !== query.symbolId || replacement.symbolId === query.symbolId || !findSymbol(doc, replacement.symbolId)) return doc;
    // Ciclo: trocar por um símbolo que contém a instância deixa a instância como estava, sem aviso (o original a conta mesmo assim).
    if (hit.timeline.kind === 'symbol' && symbolDependsOn(doc, replacement.symbolId, hit.timeline.symbolId)) return doc;
    nextKey = { ...key, elements: [...mapPath(key.elements, hit.path, (x) => ({ ...x, instance: { ...x.instance!, symbolId: replacement.symbolId } }))] };
  } else if (query.kind === 'bitmap' && replacement.kind === 'bitmap' && hit.part === 'bitmap') {
    const e = elementAt(key, hit.path);
    const item = mediaOf(doc).find((m) => m.id === replacement.mediaId);
    if (!e?.bitmap || e.bitmap.mediaId !== query.mediaId || replacement.mediaId === query.mediaId || item?.kind !== 'bitmap') return doc;
    // Como o Swap do bitmap: a matriz fica, o recolor sai e resolveInstances põe a caixa do item novo.
    nextKey = { ...key, elements: [...mapPath(key.elements, hit.path, (x) => {
      const { recolor: _recolor, ...bare } = x.bitmap!;
      return { ...x, bitmap: { ...bare, mediaId: replacement.mediaId } };
    })] };
  } else if (query.kind === 'text' && replacement.kind === 'text' && hit.part === 'frameLabel') {
    // O rótulo: a ocorrência trocada; nome vazio tira o rótulo.
    if (!key.label || !hit.range) return doc;
    const name = key.label.name.slice(0, hit.range[0]) + replacement.text + key.label.name.slice(hit.range[1]);
    const { label: _label, ...bare } = key;
    nextKey = name === '' ? bare : { ...key, label: { ...key.label, name } };
  } else if (query.kind === 'text' && replacement.kind === 'text' && hit.part === 'textField') {
    const e = elementAt(key, hit.path);
    if (!e?.text || !hit.range || !env || hit.range[1] > textOf(e.text).length) return doc;
    // O texto novo leva o estilo do trecho (replaceRange); a caixa do campo é refeita.
    const text: TextField = replaceRange(e.text, hit.range[0], hit.range[1], replacement.text);
    nextKey = { ...key, elements: [...mapPath(key.elements, hit.path, (x) => refreshTextArea({ ...x, text }, env, false))] };
  } else if (query.kind === 'font' && replacement.kind === 'font' && hit.part === 'fontField') {
    const e = elementAt(key, hit.path);
    if (!e?.text || !env) return doc;
    // Cada trecho que casa com a busca recebe a família e/ou o tamanho; os outros ficam (a caixa cresce com o campo).
    let changed = false;
    const runs = e.text.runs.map((run) => {
      if (!runMatchesFont(run, query.search, env)) return run;
      let next = run;
      if (replacement.family !== null) next = applyToRun(next, { kind: 'family', face: replacement.family, via: 'panel' }, env.catalog);
      if (replacement.size !== null) next = applyToRun(next, { kind: 'size', size: replacement.size }, env.catalog);
      if (next !== run) changed = true;
      return next;
    });
    if (!changed) return doc;
    const text: TextField = { ...e.text, runs };
    nextKey = { ...key, elements: [...mapPath(key.elements, hit.path, (x) => refreshTextArea({ ...x, text }, env, false))] };
  } else return doc;
  const next: Timeline = { ...t, layers: t.layers.map((l) => (l === layer ? { ...l, keyframes: l.keyframes.map((k) => (k === key ? nextKey : k)) } : l)) };
  return resolveInstances(withTimeline(doc, hit.timeline, next));
}
export const replaceStepAction = (hit: FindHit): StepAction =>
  hit.part === 'fill' ? 'findReplace.fillColor' : hit.part === 'stroke' ? 'findReplace.strokeColor' : hit.part === 'textField' || hit.part === 'layerName' || hit.part === 'frameLabel' || hit.part === 'fontField' ? 'findReplace.text' : 'findReplace.swap';
export interface ReplaceStep {
  readonly action: StepAction;
  /** O documento depois desta troca. */
  readonly doc: Doc;
}

// ---- Parar num achado ----

/**
 * O que o Find Next seleciona no keyframe do achado, nas coordenadas da timeline `t`; null = nada. Só em camada visível e destravada.
 * Forma solta: a região achada (os lados com a cor); instância de um nível: ela; traço, grupo, Drawing Object, bitmap: nada (como o original).
 * `t` à parte porque a edição isolada de um símbolo mostra a timeline dele deslocada (symbolView): a seleção precisa ser dos objetos dessa vista.
 */
export function selectionInTimeline(t: Timeline | undefined, hit: FindHit, query: FindQuery): FrameSelection | null {
  const at = keyframeOf(t, hit);
  if (!at || !at.layer.visible || at.layer.locked) return null;
  const { key } = at;
  if (hit.part === 'fill' && hit.path.length === 0 && query.kind === 'color') {
    const fills = new Set<string>();
    key.shape.edges.forEach((e, i) => {
      if (solidColor(e.left, query.color)) fills.add(`${i}L`);
      if (solidColor(e.right, query.color)) fills.add(`${i}R`);
    });
    return { lifted: lift(key.shape, { fills, strokes: new Set() }), groups: [] };
  }
  if ((hit.part === 'instance' || hit.part === 'textField' || hit.part === 'fontField') && hit.path.length === 1) return { lifted: lift(key.shape, noParts()), groups: [hit.path[0]!] };
  return null;
}
export const hitSelection = (doc: Doc, hit: FindHit, query: FindQuery): FrameSelection | null => selectionInTimeline(timelineOf(doc, hit.timeline), hit, query);

export interface FindStop {
  /** A cena que fica atual (a do achado; achado de símbolo: a cena atual). */
  readonly scene: number;
  /** Símbolo a abrir isolado; null = na cena. */
  readonly symbolId: string | null;
  readonly layer: number;
  readonly frame: number;
  readonly selection: FrameSelection | null;
  /** O achado e o que se procurava: a interface refaz a seleção na timeline que vai mostrar (selectionInTimeline) quando a do símbolo é deslocada pela vista. */
  readonly hit: FindHit;
  readonly query: FindQuery;
  /** Live edit num campo de um nível: entrar na edição do elemento `selection.groups[0]` com o trecho [início, fim) selecionado. */
  readonly textRange?: readonly [number, number];
  /** O rótulo achado: a célula do keyframe fica selecionada (Properties do quadro). */
  readonly frameCell?: true;
}
export function findStop(doc: Doc, hit: FindHit, query: FindQuery, currentScene: number, liveEdit = false): FindStop {
  const selection = hitSelection(doc, hit, query);
  return {
    scene: hit.timeline.kind === 'scene' ? hit.timeline.scene : currentScene,
    symbolId: hit.timeline.kind === 'symbol' ? hit.timeline.symbolId : null,
    layer: hit.layer,
    // O nome da camada não tem quadro (frame -1): fica no primeiro.
    frame: Math.max(hit.frame, 0),
    selection,
    hit,
    query,
    ...(liveEdit && hit.part === 'textField' && selection && hit.range ? { textRange: hit.range } : {}),
    ...(hit.part === 'frameLabel' ? { frameCell: true as const } : {}),
  };
}

// ---- A sessão de busca (por documento) ----

export type FindStatus =
  | { readonly kind: 'ready' }
  | { readonly kind: 'found'; readonly n: number }
  | { readonly kind: 'replaced'; readonly n: number }
  | { readonly kind: 'none' };
export const NO_ITEMS_TEXT = 'Nothing was found.';
export const SEARCHING_TEXT = 'Searching...';
// O original escreve "of of" (erro de digitação dele); o Flush diz certo (escolha do Flush).
export const END_REACHED_TEXT = 'No more items after this point; the search starts over from the top of the document.';
export function statusText(s: FindStatus): string {
  switch (s.kind) {
    case 'ready':
      return 'Ready.';
    case 'found':
      return `Matches: ${s.n}.`;
    case 'replaced':
      return `Replaced: ${s.n}.`;
    case 'none':
      return NO_ITEMS_TEXT;
  }
}

export interface FindSession {
  readonly rows: readonly FindRow[];
  /** A linha azul; null = nenhuma. */
  readonly selectedRow: number | null;
  readonly status: FindStatus;
  /** O último achado parado, 'end' depois de Find All e Replace All, null = o começo. */
  readonly cursor: FindHit | 'end' | null;
  /** O achado que o próximo Replace troca (só Find Next de Symbol e Bitmap e o achado em que o Replace parou). */
  readonly pending: FindHit | null;
}
export const EMPTY_FIND_SESSION: FindSession = { rows: [], selectedRow: null, status: { kind: 'ready' }, cursor: null, pending: null };
/** Reabrir o painel: a lista fica, a barra volta a Ready. */
export const sessionOnReopen = (s: FindSession): FindSession => (s.status.kind === 'ready' ? s : { ...s, status: { kind: 'ready' } });

export type FindEffect =
  | { readonly kind: 'inert' }
  | { readonly kind: 'noItems' }
  | { readonly kind: 'endReached' }
  | { readonly kind: 'list' }
  | { readonly kind: 'stop'; readonly stop: FindStop }
  /** Replace: 1 passo e `stop` (o próximo achado, ou o do trocado sem seleção); Replace All: N passos e `stop` null (fica onde está, sem seleção). */
  | { readonly kind: 'replaced'; readonly steps: readonly ReplaceStep[]; readonly stop: FindStop | null };
export interface FindResult {
  readonly session: FindSession;
  readonly effect: FindEffect;
}

const INERT = (s: FindSession): FindResult => ({ session: s, effect: { kind: 'inert' } });
const NO_ITEMS = (s: FindSession): FindResult => ({ session: { ...s, rows: [], selectedRow: null, status: { kind: 'none' }, cursor: null, pending: null }, effect: { kind: 'noItems' } });
const END = (s: FindSession): FindResult => ({ session: { ...s, rows: [], selectedRow: null, cursor: null, pending: null }, effect: { kind: 'endReached' } });
/** Symbol e Bitmap deixam o achado do Find Next como pendente do Replace; Color não. */
const leavesPending = (q: FindQuery): boolean => q.kind !== 'color';

export function findNextCommand(doc: Doc, opts: FindOptions, s: FindSession): FindResult {
  if (opts.query === null) return INERT(s);
  if (opts.query === 'nothing') return NO_ITEMS(s);
  const query = opts.query;
  const hits = findHits(doc, query, opts.searchIn, opts.scene, opts.env);
  if (hits.length === 0) return NO_ITEMS(s);
  const next = nextHit(doc, hits, s.cursor);
  if (!next) return END(s);
  const rows = [...s.rows, hitRow(doc, next, query)];
  return {
    session: { ...s, rows, selectedRow: rows.length - 1, cursor: next, pending: leavesPending(query) ? next : null },
    effect: { kind: 'stop', stop: findStop(doc, next, query, opts.scene, opts.liveEdit) },
  };
}

export function findAllCommand(doc: Doc, opts: FindOptions, s: FindSession): FindResult {
  if (opts.query === null) return INERT(s);
  if (opts.query === 'nothing') return NO_ITEMS(s);
  const query = opts.query;
  const hits = findHits(doc, query, opts.searchIn, opts.scene, opts.env);
  if (hits.length === 0) return NO_ITEMS(s);
  return {
    session: { rows: hits.map((h) => hitRow(doc, h, query, 'all')), selectedRow: null, status: { kind: 'found', n: hits.length }, cursor: 'end', pending: null },
    effect: { kind: 'list' },
  };
}

/**
 * Replace (escolha do Flush): troca o pendente (se ainda é achado) ou, sem ele, o próximo depois do cursor; depois faz um Find Next a partir do
 * trocado. Achou: para nele e ele vira cursor e pendente. Não achou: o cursor é o trocado, sem pendente e sem aviso (o Replace seguinte dá o do fim).
 */
export function replaceCommand(doc: Doc, opts: FindOptions, s: FindSession): FindResult {
  if (opts.query === null || (opts.replacement === null && opts.query !== 'nothing')) return INERT(s);
  if (opts.query === 'nothing') return opts.replacement === null ? INERT(s) : NO_ITEMS(s);
  const { query, replacement } = { query: opts.query, replacement: opts.replacement! };
  const hits = findHits(doc, query, opts.searchIn, opts.scene, opts.env);
  // Sem achado nenhum: com cursor (um Replace anterior acabou de trocar o último) é o aviso do fim; sem cursor, "No items found.".
  if (hits.length === 0) return s.cursor === null ? NO_ITEMS(s) : END(s);
  const target = (s.pending && hits.find((h) => sameHit(h, s.pending!))) || nextHit(doc, hits, s.cursor);
  if (!target) return END(s);
  const after = replaceHit(doc, target, query, replacement, opts.env);
  const steps: ReplaceStep[] = [{ action: replaceStepAction(target), doc: after }];
  const following = findHits(after, query, opts.searchIn, opts.scene, opts.env);
  const next = nextHit(after, following, target);
  if (!next) {
    return {
      session: { ...s, cursor: target, pending: null },
      effect: { kind: 'replaced', steps, stop: { ...findStop(after, target, query, opts.scene), selection: null } },
    };
  }
  const rows = [...s.rows, hitRow(after, next, query)];
  return {
    session: { ...s, rows, selectedRow: rows.length - 1, cursor: next, pending: next },
    effect: { kind: 'replaced', steps, stop: findStop(after, next, query, opts.scene, opts.liveEdit) },
  };
}

/** Replace All: um passo por achado, na ordem da busca (também o que não mudou nada: ciclo, item igual); a lista são os trocados, com o texto de antes. */
export function replaceAllCommand(doc: Doc, opts: FindOptions, s: FindSession): FindResult {
  if (opts.query === null || (opts.replacement === null && opts.query !== 'nothing')) return INERT(s);
  if (opts.query === 'nothing') return opts.replacement === null ? INERT(s) : NO_ITEMS(s);
  const { query, replacement } = { query: opts.query, replacement: opts.replacement! };
  const hits = findHits(doc, query, opts.searchIn, opts.scene, opts.env);
  if (hits.length === 0) return NO_ITEMS(s);
  const rows = hits.map((h) => hitRow(doc, h, query, 'all'));
  const steps: ReplaceStep[] = [];
  let at = doc;
  // As ocorrências seguintes do mesmo campo, camada ou rótulo andam pela diferença de tamanho de cada troca anterior.
  const shift = new Map<string, number>();
  const placeKey = (h: FindHit): string => `${JSON.stringify(h.timeline)}|${h.layer}|${h.keyframe}|${h.path.join('.')}|${h.part}`;
  for (const h of hits) {
    const moved = h.range ? (shift.get(placeKey(h)) ?? 0) : 0;
    const hit: FindHit = moved && h.range ? { ...h, range: [h.range[0] + moved, h.range[1] + moved] } : h;
    at = replaceHit(at, hit, query, replacement, opts.env);
    if (h.range && replacement.kind === 'text') shift.set(placeKey(h), moved + replacement.text.length - (h.range[1] - h.range[0]));
    steps.push({ action: replaceStepAction(h), doc: at });
  }
  return {
    session: { rows, selectedRow: rows.length - 1, status: { kind: 'replaced', n: hits.length }, cursor: 'end', pending: null },
    effect: { kind: 'replaced', steps, stop: null },
  };
}

// ---- Antes de procurar ----

/**
 * O documento real em que Find Next que para, Replace e Replace All agem: a edição de símbolo e a no lugar fechadas (exitSymbolLevels, leaveScene), a
 * seleção com edição da cena atual fundida (commitStageSelection) e as das outras cenas também (settleRememberedScenes); as memórias sem essas
 * seleções. Não muta nada. `edited` = havia edição (a vista volta a Show Frame).
 */
export function settleForSearch(
  s: SymbolSession,
  track: SceneTrack,
  memory: SceneMemories,
): { real: Doc; memory: SceneMemories; symbolMemory: SymbolMemories; edited: boolean } {
  const exited = exitSymbolLevels(s, 0);
  const left = leaveScene(exited.state);
  let doc = left.doc;
  let current: SceneMemory = left.memory;
  const sel = current.state.selection;
  if (sel && stageHoldsEdits(sel)) {
    doc = commitStageSelection(doc, sel);
    current = { ...current, state: { ...current.state, selection: null, cells: null }, contents: [] };
  }
  const withCurrent = new Map(memory);
  withCurrent.set(track.ids[track.current]!, current);
  const settled = settleRememberedScenes(unSceneView(doc, track.current), track, withCurrent);
  return { real: settled.doc, memory: settled.memory, symbolMemory: exited.memory, edited: left.exitedEdit || s.levels.length > 0 };
}

