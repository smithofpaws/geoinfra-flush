// Timeline do original: a árvore de camadas e pastas, os contadores de nome e cor, Insert e Delete, a seleção de linhas, renomear,
// arrastar, abrir e fechar pasta, olho, cadeado e contorno, o menu de contexto, os avisos de desenho, a seleção que a camada travada
// ou escondida guarda e o Layer Properties. Comportamento como o original.
// Código puro e imutável: devolve `Timeline` e estado novos, reaproveitando as camadas que não mudam.

import { parseHex, toHex } from './color';
import {
  OUTLINE_COLORS,
  blankKeyframe,
  frameContentAt,
  isBlankKeyframe,
  keyframeAt,
  isInterpolatedFrame,
  setLayerShape,
  timelineFrameCount,
  type Doc,
  type FrameContent,
  type Keyframe,
  type Layer,
  type LayerCounters,
  type LayerHeight,
  type LayerType,
  type Timeline,
} from './document';
import type { EditScope } from './editInPlace';
import { currentScreen, screenTimeline } from './screenTree';
import { hasShapeParts, placeFrameSelection, selectAllContent, type FrameSelection } from './group';
import type { PlacedPen } from './pen';
import { commitSelection, partOn, placeStageSelection, selectionHoldsEdits, stagePartFrame, stageParts, withLayerPart, type PlacedSelection, type StagePart } from './selection';
import { commitStageSelection } from './multiLayer';
import type { PlacedSubselection } from './subselection';
import type { ToolId } from './tools';

/** A camada atual (lápis) e as linhas selecionadas (azuis), índices em timeline.layers. `selected` crescente, contém `current`. */
export interface LayerSelection {
  readonly current: number;
  readonly selected: readonly number[];
}
export const singleLayer = (index: number): LayerSelection => ({ current: index, selected: [index] });

/** Resultado de um comando da Timeline: a lista nova e a seleção de linhas depois dele. */
export interface TimelineEdit {
  timeline: Timeline;
  layers: LayerSelection;
}

const ascending = (a: number, b: number) => a - b;
const unique = (items: Iterable<number>): number[] => [...new Set(items)].sort(ascending);
/** A seleção com `current` e as `selected` dadas (ordenadas, sem repetir, contendo a atual). */
const selectionOf = (current: number, selected: Iterable<number>): LayerSelection => ({ current, selected: unique([current, ...selected]) });

// ---- Árvore ----

export const isFolder = (layer: Layer): boolean => layer.layerType === 'folder';
export const isMask = (layer: Layer): boolean => layer.layerType === 'mask';
export const isMasked = (layer: Layer): boolean => layer.layerType === 'masked';
export const isGuide = (layer: Layer): boolean => layer.layerType === 'guide';
export const isGuided = (layer: Layer): boolean => layer.layerType === 'guided';
/** Presa a uma cabeça de grupo: mascarada ou guiada. */
export const isLinked = (layer: Layer): boolean => isMasked(layer) || isGuided(layer);
/** Linha que guarda outras logo abaixo dela (o `parentId` das de dentro aponta para ela): pasta, máscara ou guia. */
export const isContainer = (layer: Layer): boolean => isFolder(layer) || isMask(layer) || isGuide(layer);
/** Cabeça de um grupo de camadas presas: máscara ou guia. */
const isHead = (layer: Layer): boolean => isMask(layer) || isGuide(layer);

/**
 * Índices das linhas dentro de `index` (o bloco logo abaixo dela): pasta → as descendentes (com os grupos de máscara e de guia de dentro);
 * máscara → as mascaradas dela; guia → as guiadas; [] para camada comum, mascarada e guiada.
 */
export function descendants(t: Timeline, index: number): number[] {
  const top = t.layers[index];
  if (!top || !isContainer(top)) return [];
  const inside = new Set([top.id]);
  const out: number[] = [];
  for (let i = index + 1; i < t.layers.length; i++) {
    const l = t.layers[i]!;
    if (l.parentId === null || !inside.has(l.parentId)) break;
    out.push(i);
    if (isContainer(l)) inside.add(l.id);
  }
  return out;
}

/** O índice da máscara de uma mascarada; null se a linha não é mascarada. */
export function maskOf(t: Timeline, index: number): number | null {
  const l = t.layers[index];
  if (!l || !isMasked(l)) return null;
  const at = t.layers.findIndex((x) => x.id === l.parentId);
  return at < 0 ? null : at;
}

/** O índice da guia de uma guiada; null se a linha não é guiada. */
export function guideOf(t: Timeline, index: number): number | null {
  const l = t.layers[index];
  if (!l || !isGuided(l)) return null;
  const at = t.layers.findIndex((x) => x.id === l.parentId);
  return at < 0 ? null : at;
}

/** A guia tem pelo menos uma guiada (guia de movimento: ícone de curva pontilhada). false fora de guia. */
export function isMotionGuide(t: Timeline, index: number): boolean {
  const l = t.layers[index];
  return !!l && isGuide(l) && descendants(t, index).length > 0;
}

/** O índice da cabeça (máscara ou guia) de uma linha presa; null nas outras. */
const headOf = (t: Timeline, index: number): number | null => maskOf(t, index) ?? guideOf(t, index);

/**
 * A máscara que o Masked do Layer Properties prenderia à linha `index`: a linha de cima é a máscara ou uma mascarada dela e a máscara está
 * no nível de `index`; senão null.
 */
export function maskAbove(t: Timeline, index: number): number | null {
  const l = t.layers[index];
  const above = t.layers[index - 1];
  if (!l || !above || isContainer(l)) return null;
  const mask = isMask(above) ? index - 1 : maskOf(t, index - 1);
  return mask !== null && t.layers[mask]!.parentId === l.parentId ? mask : null;
}

/** A linha de baixo de `index` é uma mascarada: a separação entre as duas é tracejada na Timeline. */
export function maskLinkBelow(t: Timeline, index: number): boolean {
  const below = t.layers[index + 1];
  return !!below && isMasked(below);
}

/** A linha de baixo de `index` é mascarada ou guiada: a separação é tracejada na Timeline. */
export function groupLinkBelow(t: Timeline, index: number): boolean {
  const below = t.layers[index + 1];
  return !!below && isLinked(below);
}

/** Nível da linha: 0 no nível de cima, +1 por pasta. Recuo da Timeline = depth × 16 px. */
export function layerDepth(t: Timeline, index: number): number {
  let depth = 0;
  let parentId = t.layers[index]?.parentId ?? null;
  while (parentId !== null && depth <= t.layers.length) {
    const parent = t.layers.find((l) => l.id === parentId);
    if (!parent) break;
    depth++;
    parentId = parent.parentId;
  }
  return depth;
}

/** Índices das linhas que a Timeline mostra (sem as descendentes de pasta fechada), de cima para baixo. */
export function visibleRows(t: Timeline): number[] {
  const rows: number[] = [];
  for (let i = 0; i < t.layers.length; ) {
    rows.push(i);
    const l = t.layers[i]!;
    i += isFolder(l) && !l.expanded ? descendants(t, i).length + 1 : 1;
  }
  return rows;
}

/**
 * null se a árvore vale (ids únicos; o pai é uma pasta, máscara ou guia acima, com as filhas em bloco logo abaixo dela; dentro da máscara só mascaradas e a mascarada só dentro dela; idem guia e guiadas; pasta sem keyframes); senão a
 * descrição do erro, que começa pelo lugar ("[3].parent …") para quem lê o arquivo completar com o caminho da lista.
 */
export function checkLayerTree(layers: readonly Layer[]): string | null {
  const seen = new Map<string, number>();
  // As pastas abertas até aqui, de fora para dentro: o pai de uma linha tem de estar nesta cadeia.
  let chain: string[] = [];
  for (let i = 0; i < layers.length; i++) {
    const l = layers[i]!;
    const before = seen.get(l.id);
    if (before !== undefined) return `[${i}] has the same id as [${before}]`;
    seen.set(l.id, i);
    if (l.parentId === null) chain = [];
    else {
      const at = chain.indexOf(l.parentId);
      if (at < 0) return `[${i}].parent must be a folder, a mask or a guide above it, with its layers in one block`;
      chain = chain.slice(0, at + 1);
    }
    if (l.parentId !== null) {
      const parent = layers[seen.get(l.parentId)!]!;
      if (isMask(parent) && !isMasked(l)) return `[${i}] inside a mask must be masked`;
      if (isGuide(parent) && !isGuided(l)) return `[${i}] inside a guide must be guided`;
    }
    if (isGuided(l) && l.parentId === null) return `[${i}] guided needs its guide as parent`;
    if (isGuided(l) && !isGuide(layers[seen.get(l.parentId!)!]!)) return `[${i}].parent of a guided layer must be a guide`;
    if (isMasked(l) && l.parentId === null) return `[${i}] masked needs its mask as parent`;
    if (isMasked(l) && !isMask(layers[seen.get(l.parentId!)!]!)) return `[${i}].parent of a masked layer must be a mask`;
    if (isFolder(l)) {
      if (l.keyframes.length > 0) return `[${i}].keyframes must be empty in a folder`;
    }
    if (isContainer(l)) chain.push(l.id);
  }
  return null;
}

/** O documento com `t` no lugar de timelines[0]. */
export function withTimeline(doc: Doc, t: Timeline): Doc {
  return { ...doc, timelines: [t, ...doc.timelines.slice(1)] };
}

/**
 * Mesmos ids na mesma ordem, com o mesmo pai e o mesmo tipo, e cada pasta aberta ou fechada como estava (decide se o Desfazer devolve a
 * seleção de linhas gravada). O clique no triângulo também seleciona a pasta, então desfazê-lo devolve a seleção de antes
 * (a atual volta a ser a camada de dentro).
 */
export function sameLayerStructure(a: Timeline, b: Timeline): boolean {
  return (
    a.layers.length === b.layers.length &&
    a.layers.every((l, i) => {
      const other = b.layers[i]!;
      return l.id === other.id && l.parentId === other.parentId && l.layerType === other.layerType && l.expanded === other.expanded;
    })
  );
}

// ---- Contadores ----

const maxNumbered = (layers: readonly Layer[], prefix: string): number =>
  Math.max(0, ...layers.map((l) => (l.name.startsWith(`${prefix} `) && /^\d+$/.test(l.name.slice(prefix.length + 1)) ? Number(l.name.slice(prefix.length + 1)) : 0)));

/**
 * `t.counters` ou, ausente, os derivados (documento novo, arquivo das versões anteriores): camadas = o maior entre quantas camadas comuns há e
 * o maior N de "Layer N"; pastas idem com "Folder N"; criadas = quantas linhas há.
 */
export function layerCounters(t: Timeline): LayerCounters {
  if (t.counters) return t.counters;
  const folders = t.layers.filter(isFolder);
  return {
    layers: Math.max(t.layers.length - folders.length, maxNumbered(t.layers, 'Layer')),
    folders: Math.max(folders.length, maxNumbered(t.layers, 'Folder')),
    created: t.layers.length,
  };
}

/**
 * O documento restaurado pelo Desfazer ou Refazer com os contadores no máximo dos dois: desfazer um Insert ou um Delete não devolve
 * números. Sem nada a mudar devolve `restored`.
 */
export function keepCounters(present: Doc, restored: Doc): Doc {
  let changed = false;
  /** A Timeline restaurada com os contadores no máximo dos dois; a mesma se nada muda. */
  const keep = (now: Timeline | undefined, t: Timeline): Timeline => {
    if (!now) return t;
    const [a, b] = [layerCounters(now), layerCounters(t)];
    const max: LayerCounters = { layers: Math.max(a.layers, b.layers), folders: Math.max(a.folders, b.folders), created: Math.max(a.created, b.created) };
    if (max.layers === b.layers && max.folders === b.folders && max.created === b.created) return t;
    changed = true;
    return { ...t, counters: max };
  };
  // Com telas, a timeline atual é comparada com a da MESMA tela: a atual de antes pode ser outra.
  const screen = currentScreen(restored);
  const timelines = restored.timelines.map((t, i) => keep(screen && i === 0 ? (screenTimeline(present, screen.id) ?? undefined) : present.timelines[i], t));
  // A Timeline de um símbolo (pelo id) também não devolve números (depois do Ctrl+Z, Layer 6 e 7).
  const library = restored.library?.map((item) => {
    const timeline = keep(present.library?.find((p) => p.id === item.id)?.timeline, item.timeline);
    return timeline === item.timeline ? item : { ...item, timeline };
  });
  // A timeline guardada de cada tela (pelo id) também não devolve números.
  const withScreens = mapScreensKeeping(restored, present, keep);
  if (withScreens !== restored) changed = true;
  return changed ? { ...withScreens, timelines, ...(library ? { library } : {}) } : restored;
}

/** As timelines guardadas das telas de `restored` com `keep` contra a timeline da mesma tela em `present` (guardada ou a atual). */
function mapScreensKeeping(restored: Doc, present: Doc, keep: (now: Timeline | undefined, t: Timeline) => Timeline): Doc {
  const tree = restored.screens;
  if (!tree) return restored;
  let any = false;
  const screens = tree.screens.map((s) => {
    if (!s.timeline) return s;
    const now = present.screens?.screens.find((p) => p.id === s.id);
    const timeline = keep(now ? (now.timeline ?? present.timelines[0]) : undefined, s.timeline);
    if (timeline === s.timeline) return s;
    any = true;
    return { ...s, timeline };
  });
  return any ? { ...restored, screens: { ...tree, screens } } : restored;
}

// ---- Insert e Delete ----

/**
 * Insert Layer ('normal') ou Insert Layer Folder ('folder'): logo acima da atual, no nível dela (a atual dentro de pasta → na mesma
 * pasta; a atual é uma pasta, aberta ou fechada → acima dela, fora). Nome e cor pelos contadores, que sobem; id novo único
 * (`layer-<criadas>`, pulando os que já existem). Camada: um keyframe vazio que ocupa todos os quadros; pasta: vazia, aberta, sem quadros.
 * A nova vira a atual e a única selecionada.
 */
export type InsertType = 'normal' | 'folder';
export function insertLayer(t: Timeline, layers: LayerSelection, type: 'normal'): TimelineEdit;
export function insertLayer(t: Timeline, layers: LayerSelection, type: InsertType): TimelineEdit | null;
export function insertLayer(t: Timeline, layers: LayerSelection, type: InsertType): TimelineEdit | null {
  const at = Math.max(0, Math.min(layers.current, t.layers.length));
  const here = t.layers[at];
  // A nova dentro de uma máscara ou guia (atual mascarada ou guiada) nasce presa; pasta ali o original desabilita.
  if (type === 'folder' && here && isLinked(here)) return null;
  return { timeline: addRow(t, at, here?.parentId ?? null, type, null), layers: singleLayer(at) };
}

/**
 * Uma camada comum nova logo abaixo da linha `index`, no nível dela (o mesmo `parentId`), com os `keyframes` dados: nome, cor e id pelos
 * contadores, que sobem, como o insertLayer (Layer 3, 4, 5... em casos seguidos, cada um desfeito). Não mexe na seleção de
 * linhas (quem chama decide). `index` fora da lista: no fim. Devolve também o índice da nova.
 */
export function insertLayerBelow(t: Timeline, index: number, keyframes: Keyframe[], name?: string): { timeline: Timeline; index: number } {
  const at = Math.max(0, Math.min(index + 1, t.layers.length));
  const here = t.layers[index];
  // Abaixo de uma máscara com mascaradas a nova entra no grupo (parentId = a máscara); abaixo de uma mascarada o pai já é a máscara.
  const parentId = here && isHead(here) && t.layers[at]?.parentId === here.id ? here.id : (here?.parentId ?? null);
  return { timeline: addRow(t, at, parentId, 'normal', keyframes, name), index: at };
}

/**
 * A linha que Add Classic Motion Guide cria logo acima de `index`, no nível dela (parentId da linha `index`): layerType 'guide', `name`,
 * `keyframes`, aberta, visível, destravada; id e cor pelos contadores; gasta um número de "Layer N" e uma criação, como uma camada
 * (a camada inserida depois foi "Layer 4"). Não mexe em mais nada.
 */
export function insertGuideRow(t: Timeline, index: number, name: string, keyframes: Keyframe[]): Timeline {
  const here = t.layers[index];
  return addRow(t, index, here?.parentId ?? null, 'guide', keyframes, name);
}

/** A linha nova na posição `at` (nome, cor e id pelos contadores, que sobem). `keyframes` null = o padrão (vazio que ocupa a linha do tempo). */
function addRow(t: Timeline, at: number, parentId: string | null, insertType: InsertType | 'guide', keyframes: Keyframe[] | null, name?: string): Timeline {
  const parent = parentId === null ? undefined : t.layers.find((l) => l.id === parentId);
  const type: LayerType = insertType === 'folder' ? 'folder' : insertType === 'guide' ? 'guide' : parent && isMask(parent) ? 'masked' : parent && isGuide(parent) ? 'guided' : 'normal';
  const counters = layerCounters(t);
  const created = counters.created + 1;
  const used = new Set(t.layers.map((l) => l.id));
  let n = created;
  while (used.has(`layer-${n}`)) n++;
  const folderType = type === 'folder';
  const added: Layer = {
    id: `layer-${n}`,
    name: name ?? (folderType ? `Folder ${counters.folders + 1}` : `Layer ${counters.layers + 1}`),
    layerType: type,
    parentId,
    expanded: true,
    height: 100,
    visible: true,
    locked: false,
    outline: false,
    outlineColor: OUTLINE_COLORS[counters.created % OUTLINE_COLORS.length]!,
    keyframes: folderType ? [] : (keyframes ?? [blankKeyframe(0, Math.max(1, timelineFrameCount(t)))]),
    // O alcance da pasta é a linha do tempo de agora e não acompanha nada depois.
    ...(folderType ? { folderSpan: Math.max(1, timelineFrameCount(t)) } : {}),
  };
  return {
    ...t,
    layers: [...t.layers.slice(0, at), added, ...t.layers.slice(at)],
    counters: { layers: counters.layers + (folderType ? 0 : 1), folders: counters.folders + (folderType ? 1 : 0), created },
  };
}

/** As linhas que o gesto leva junto com `index`: as da pasta (colunas, Delete); a máscara não leva as mascaradas. */
const withFolderRows = (t: Timeline, index: number): number[] => {
  const l = t.layers[index];
  return l && isFolder(l) ? [index, ...descendants(t, index)] : [index];
};

/** Os índices que Delete Layer apaga: as selecionadas e as descendentes das pastas selecionadas (a máscara ou guia apagada solta as presas). */
function doomed(t: Timeline, layers: LayerSelection): Set<number> {
  const gone = new Set<number>();
  for (const i of layers.selected) {
    if (!t.layers[i]) continue;
    for (const d of withFolderRows(t, i)) gone.add(d);
  }
  return gone;
}

/**
 * Delete Layer: apaga as selecionadas e as descendentes das pastas selecionadas. A atual passa a ser a linha que ficou no índice da
 * atual, ou a última se ele não existe mais. null se a lista ficaria vazia: com uma camada só o botão não faz
 * nada.
 */
export function deleteLayers(t: Timeline, layers: LayerSelection): TimelineEdit | null {
  const gone = doomed(t, layers);
  if (gone.size === 0 || gone.size >= t.layers.length) return null;
  const goneHeads = new Map(t.layers.flatMap((l, i) => (gone.has(i) && isHead(l) ? [[l.id, l] as const] : [])));
  // As presas de uma máscara ou guia apagada voltam a comuns, no nível dela, com o cadeado como estava.
  const rest = t.layers
    .filter((_, i) => !gone.has(i))
    .map((l) => (isLinked(l) && l.parentId !== null && goneHeads.has(l.parentId) ? { ...l, layerType: 'normal' as const, parentId: goneHeads.get(l.parentId)!.parentId } : l));
  return { timeline: { ...t, layers: rest }, layers: singleLayer(Math.min(layers.current, rest.length - 1)) };
}

/** Alguma pasta selecionada tem filhas: o App pede a confirmação (Yes padrão) antes de deleteLayers. A máscara apagada não pergunta. */
export function deleteNeedsConfirm(t: Timeline, layers: LayerSelection): boolean {
  return layers.selected.some((i) => withFolderRows(t, i).length > 1);
}

// ---- Selecionar, renomear e arrastar ----

export type LayerClickModifier = 'none' | 'shift' | 'ctrl';

/** A linha e, se é pasta fechada, as descendentes: o que um clique nela seleciona. */
const family = (t: Timeline, index: number): number[] => {
  const l = t.layers[index];
  return l && isFolder(l) && !l.expanded ? [index, ...descendants(t, index)] : [index];
};

/**
 * Clique no nome (ou no triângulo, sempre 'none'): 'none' = só ela; 'shift' = a faixa das linhas visíveis entre a atual e ela; 'ctrl' =
 * soma, ou tira se já estava e não é a única. A clicada vira a atual (na retirada, a de cima das que ficam). A pasta fechada entra
 * com as descendentes.
 */
export function selectLayers(t: Timeline, layers: LayerSelection, index: number, modifier: LayerClickModifier): LayerSelection {
  if (!t.layers[index]) return layers;
  if (modifier === 'none') return selectionOf(index, family(t, index));
  if (modifier === 'shift') {
    const rows = visibleRows(t);
    // A linha visível mais perto (para cima) de um índice que está escondido numa pasta fechada.
    const rowOf = (i: number) => Math.max(0, rows.findLastIndex((r) => r <= i));
    const [a, b] = [rowOf(layers.current), rowOf(index)].sort(ascending);
    return selectionOf(index, rows.slice(a, b! + 1).flatMap((i) => family(t, i)));
  }
  // Ctrl.
  if (layers.selected.includes(index)) {
    if (layers.selected.length === 1) return layers;
    const removed = new Set(family(t, index));
    const left = layers.selected.filter((i) => !removed.has(i));
    if (left.length === 0) return layers;
    return selectionOf(left[0]!, left);
  }
  return selectionOf(index, [...layers.selected, ...family(t, index)]);
}

/**
 * O aperto numa linha que já está selecionada, entre várias (o começo de um arraste): ela vira a atual e a seleção fica como está
 * (o Ctrl+Z devolve a seleção com a arrastada atual). Linha fora da seleção: seleciona só ela.
 */
export function pressSelected(t: Timeline, layers: LayerSelection, index: number): LayerSelection {
  return layers.selected.includes(index) ? selectionOf(index, layers.selected) : selectLayers(t, layers, index, 'none');
}

/** Nome novo (vazio vale); null se igual ao atual. */
export function renameLayer(t: Timeline, index: number, name: string): Timeline | null {
  const l = t.layers[index];
  if (!l || l.name === name) return null;
  return { ...t, layers: t.layers.map((x, i) => (i === index ? { ...x, name } : x)) };
}

/** Onde o mouse está ao soltar: a linha visível (índice em visibleRows) e a fração da altura dela (0 = topo), ou o vazio abaixo de tudo. */
export type DropHover = { row: number; fraction: number } | 'below';
/** Onde a linha arrastada cai. */
export type LayerDrop =
  | { kind: 'into'; folder: number } // primeira filha da pasta (ou a primeira mascarada da máscara)
  | { kind: 'after'; layer: number } // logo depois da linha e das descendentes dela, no nível dela
  | { kind: 'start' } // topo da lista, nível de cima
  | { kind: 'end' }; // fim da lista, nível de cima

/**
 * Onde a linha arrastada cai pelo ponto em que o mouse foi solto (casos).
 * 'below' → o fim. Linha de pasta: fração < 0,25 → a lacuna de cima dela; senão dentro (aberta ou fechada). Linha comum: < 0,5 → a
 * lacuna de cima; senão a de baixo. A lacuna de cima da linha visível r é o início (r = 0) ou a lacuna de baixo da linha r - 1; a de
 * baixo da linha L é dentro dela, se é pasta aberta, senão depois dela e das descendentes. A posição horizontal é ignorada, menos no fim
 * de um grupo de máscara: `level` é o nível mais fundo que o x do mouse alcança (0 = nível de cima; ausente
 * = sem limite) e escolhe entre mascarada (level > nível da máscara) e comum logo depois do grupo. A linha da máscara, metade de baixo: dentro
 * dela se tem mascaradas ou se o nível alcança; senão depois dela.
 */
export function layerDrop(t: Timeline, hover: DropHover, level = Infinity): LayerDrop {
  const rows = visibleRows(t);
  /** O fim do grupo de máscara cuja última mascarada é a linha `i`: o nível escolhe a mascarada ou a máscara. */
  const endOfGroup = (i: number): LayerDrop | null => {
    const l = t.layers[i]!;
    const next = t.layers[i + 1];
    const mask = headOf(t, i);
    if (mask === null || (next && next.parentId === l.parentId)) return null;
    return level > layerDepth(t, mask) ? { kind: 'after', layer: i } : { kind: 'after', layer: mask };
  };
  if (hover === 'below') {
    const last = t.layers.length - 1;
    return (last >= 0 && endOfGroup(last)) || { kind: 'end' };
  }
  const r = Math.max(0, Math.min(hover.row, rows.length - 1));
  const lower = (row: number): LayerDrop => {
    const i = rows[row]!;
    const l = t.layers[i]!;
    if (isHead(l)) return descendants(t, i).length > 0 || level > layerDepth(t, i) ? { kind: 'into', folder: i } : { kind: 'after', layer: i };
    return (isFolder(l) && l.expanded ? { kind: 'into', folder: i } : endOfGroup(i)) ?? { kind: 'after', layer: i };
  };
  const upper = (row: number): LayerDrop => (row === 0 ? { kind: 'start' } : lower(row - 1));
  const i = rows[r];
  const layer = i === undefined ? undefined : t.layers[i];
  if (i === undefined || !layer) return { kind: 'end' };
  if (isFolder(layer)) return hover.fraction < 0.25 ? upper(r) : { kind: 'into', folder: i };
  return hover.fraction < 0.5 ? upper(r) : lower(r);
}

/** A linha preta do arraste: em cima da linha visível `row` (visibleRows(t).length = embaixo de tudo), com o recuo `depth`. */
export function dropIndicator(t: Timeline, drop: LayerDrop): { row: number; depth: number } {
  const rows = visibleRows(t);
  /** Quantas linhas visíveis vêm antes do índice bruto `end`. */
  const rowsBefore = (end: number) => rows.filter((i) => i < end).length;
  switch (drop.kind) {
    case 'start':
      return { row: 0, depth: 0 };
    case 'end':
      return { row: rows.length, depth: 0 };
    case 'into':
      return { row: rowsBefore(drop.folder + 1), depth: layerDepth(t, drop.folder) + 1 };
    case 'after':
      return { row: rowsBefore(drop.layer + descendants(t, drop.layer).length + 1), depth: layerDepth(t, drop.layer) };
  }
}

/**
 * Move a arrastada (com as outras selecionadas, se ela está entre elas): na ordem em que estavam, cada pasta com as descendentes; as que
 * já vão dentro de uma pasta movida não contam duas vezes. A linha que muda de nível ganha o pai novo. Pasta para dentro de si ou de uma
 * descendente: null; nada muda: null. Depois, a arrastada é a atual e as movidas ficam selecionadas (a pasta fechada, com as filhas);
 * soltar dentro de uma pasta fechada deixa atual a pasta, selecionada com todas as filhas, e ela continua fechada.
 */
export function moveLayers(t: Timeline, layers: LayerSelection, dragged: number, drop: LayerDrop): TimelineEdit | null {
  if (!t.layers[dragged]) return null;
  const picked = layers.selected.includes(dragged) ? layers.selected : [dragged];
  const tops: number[] = [];
  const moved = new Set<number>();
  for (const i of [...picked].sort(ascending)) {
    if (moved.has(i) || !t.layers[i]) continue;
    tops.push(i);
    moved.add(i);
    for (const d of descendants(t, i)) moved.add(d);
  }
  const target = drop.kind === 'into' ? t.layers[drop.folder] : drop.kind === 'after' ? t.layers[drop.layer] : undefined;
  // Mascarada solta logo depois dela mesma (o vazio abaixo do grupo com o x no recuo): fica onde está, mas o original grava um Move Layers.
  if (drop.kind === 'after' && target && moved.has(drop.layer) && isLinked(target) && tops.every((i) => isLinked(t.layers[i]!) && t.layers[i]!.parentId === target.parentId)) {
    return { timeline: { ...t, layers: [...t.layers] }, layers: selectionOf(dragged, tops.flatMap((i) => family(t, i))) };
  }
  if ((drop.kind === 'into' && (!target || !isContainer(target) || moved.has(drop.folder))) || (drop.kind === 'after' && (!target || moved.has(drop.layer)))) return null;

  const rest = t.layers.filter((_, i) => !moved.has(i));
  const parentId = drop.kind === 'into' ? target!.id : drop.kind === 'after' ? target!.parentId : null;
  const parent = parentId === null ? undefined : t.layers.find((l) => l.id === parentId);
  const intoMask = !!parent && isMask(parent);
  const intoGuide = !!parent && isGuide(parent);
  // Pasta, máscara ou guia não entra num grupo de máscara ou guia (e dentro dele tudo é presa).
  if ((intoMask || intoGuide) && tops.some((i) => isContainer(t.layers[i]!))) return null;
  const topSet = new Set(tops);
  // O tipo vem do destino: dentro de uma máscara a linha vira mascarada; uma mascarada levada para fora vira comum.
  const placed = (l: Layer): Layer => {
    const layerType: LayerType = intoMask ? 'masked' : intoGuide ? 'guided' : isLinked(l) ? 'normal' : l.layerType;
    return l.parentId === parentId && l.layerType === layerType ? l : { ...l, parentId, layerType };
  };
  const block = [...moved].sort(ascending).map((i) => (topSet.has(i) ? placed(t.layers[i]!) : t.layers[i]!));
  const restAt = (id: string) => rest.findIndex((l) => l.id === id);
  let at = 0;
  if (drop.kind === 'end') at = rest.length;
  else if (drop.kind === 'into') at = restAt(target!.id) + 1;
  else if (drop.kind === 'after') {
    const k = restAt(target!.id);
    at = k + 1 + descendants({ ...t, layers: rest }, k).length;
  }
  const ordered = [...rest.slice(0, at), ...block, ...rest.slice(at)];
  // Soltar mascaradas no próprio grupo sem mudar nada grava um Move Layers vazio no original; fora do grupo não grava.
  const inOwnGroup = (intoMask || intoGuide) && tops.every((i) => isLinked(t.layers[i]!) && t.layers[i]!.parentId === parentId);
  if (ordered.every((l, i) => l === t.layers[i]) && !inOwnGroup) return null;

  const next: Timeline = { ...t, layers: ordered };
  const indexOf = new Map(ordered.map((l, i) => [l.id, i]));
  if (drop.kind === 'into' && !target!.expanded) {
    const f = indexOf.get(target!.id)!;
    return { timeline: next, layers: selectionOf(f, [f, ...descendants(next, f)]) };
  }
  const selected = tops.flatMap((i) => family(next, indexOf.get(t.layers[i]!.id)!));
  return { timeline: next, layers: selectionOf(indexOf.get(t.layers[dragged]!.id)!, selected) };
}

/** Triângulo (nested = Alt: também as pastas de dentro). null se nada muda. */
export function setFolderExpanded(t: Timeline, folder: number, expanded: boolean, nested: boolean): Timeline | null {
  const f = t.layers[folder];
  if (!f || !isFolder(f)) return null;
  const targets = new Set([folder, ...(nested ? descendants(t, folder) : [])]);
  return setExpanded(t, (i, l) => targets.has(i) && isFolder(l), expanded);
}

/** Expand All / Collapse All Folders: todas, inclusive as aninhadas. null se nada muda. */
export function setAllFoldersExpanded(t: Timeline, expanded: boolean): Timeline | null {
  return setExpanded(t, (_, l) => isFolder(l), expanded);
}

function setExpanded(t: Timeline, pick: (i: number, l: Layer) => boolean, expanded: boolean): Timeline | null {
  let changed = false;
  const layers = t.layers.map((l, i) => {
    if (!pick(i, l) || l.expanded === expanded) return l;
    changed = true;
    return { ...l, expanded };
  });
  return changed ? { ...t, layers } : null;
}

// ---- Olho, cadeado e contorno ----

export type LayerColumn = 'eye' | 'lock' | 'outline';
export type ColumnModifier = 'none' | 'alt' | 'ctrl';

/** O estado "ligado" da coluna: eye = escondida, lock = travada, outline = em contorno. */
export function columnOn(layer: Layer, column: LayerColumn): boolean {
  return column === 'eye' ? !layer.visible : column === 'lock' ? layer.locked : layer.outline;
}

const withColumn = (l: Layer, column: LayerColumn, on: boolean): Layer => {
  if (columnOn(l, column) === on) return l;
  return column === 'eye' ? { ...l, visible: !on } : column === 'lock' ? { ...l, locked: on } : { ...l, outline: on };
};

/** Põe `on` na coluna das linhas de `rows`; devolve `t` se nenhuma mudou. */
function setRows(t: Timeline, rows: ReadonlySet<number>, column: LayerColumn, on: boolean): Timeline {
  let changed = false;
  const layers = t.layers.map((l, i) => {
    if (!rows.has(i)) return l;
    const next = withColumn(l, column, on);
    if (next !== l) changed = true;
    return next;
  });
  return changed ? { ...t, layers } : t;
}

const allRows = (t: Timeline): Set<number> => new Set(t.layers.map((_, i) => i));
const othersOf = (t: Timeline, index: number): Set<number> => new Set(t.layers.flatMap((_, i) => (i === index ? [] : [i])));

/**
 * Clique no ponto da coluna numa linha. 'none': a linha e, se é pasta, as descendentes vão para o contrário do que a linha estava.
 * 'alt': se alguma outra está desligada todas as outras ligam, senão todas desligam; a clicada não muda. 'ctrl': todas as linhas vão
 * para o contrário do que a clicada estava. Devolve `t` se nada mudou (uma camada só com Alt).
 */
export function toggleColumn(t: Timeline, index: number, column: LayerColumn, modifier: ColumnModifier): Timeline {
  const clicked = t.layers[index];
  if (!clicked) return t;
  if (modifier === 'alt') {
    const others = othersOf(t, index);
    const anyOff = [...others].some((i) => !columnOn(t.layers[i]!, column));
    return setRows(t, others, column, anyOff);
  }
  const on = !columnOn(clicked, column);
  return setRows(t, modifier === 'ctrl' ? allRows(t) : new Set(withFolderRows(t, index)), column, on);
}

/** Ícone do topo da coluna: se alguma linha está desligada todas ligam, senão todas desligam (as pastas entram). */
export function toggleColumnHeader(t: Timeline, column: LayerColumn): Timeline {
  const anyOff = t.layers.some((l) => !columnOn(l, column));
  return setRows(t, allRows(t), column, anyOff);
}

/** Arraste pela coluna: `on` (o estado que o aperto deu à primeira linha) em cada linha de `rows` e nas descendentes das pastas. */
export function setColumn(t: Timeline, rows: readonly number[], column: LayerColumn, on: boolean): Timeline {
  return setRows(t, new Set(rows.flatMap((i) => withFolderRows(t, i))), column, on);
}

/** Hide Others ('eye') e Lock Others ('lock'): todas as outras ligam; null se já estão (o item fica desabilitado). */
export function setOthersOn(t: Timeline, index: number, column: 'eye' | 'lock'): Timeline | null {
  const next = setRows(t, othersOf(t, index), column, true);
  return next === t ? null : next;
}

/** Show All: todas visíveis e destravadas; null se já estão. */
export function showAllLayers(t: Timeline): Timeline | null {
  let changed = false;
  const layers = t.layers.map((l) => {
    if (l.visible && !l.locked) return l;
    changed = true;
    return { ...l, visible: true, locked: false };
  });
  return changed ? { ...t, layers } : null;
}

// ---- Menu de contexto ----

/** Itens do menu de contexto da linha, na ordem do original, com os separadores. */
export type LayerMenuItem =
  | 'Show All' | 'Lock Others' | 'Hide Others' | 'Insert Layer' | 'Delete Layer'
  | 'Guide' | 'Add Classic Motion Guide' | 'Mask' | 'Show Masking'
  | 'Insert Folder' | 'Delete Folder' | 'Expand Folder' | 'Collapse Folder'
  | 'Expand All Folders' | 'Collapse All Folders' | 'Properties...';

export const LAYER_MENU: readonly (LayerMenuItem | 'separator')[] = [
  'Show All', 'Lock Others', 'Hide Others', 'separator',
  'Insert Layer', 'Delete Layer', 'separator',
  'Guide', 'Add Classic Motion Guide', 'separator',
  'Mask', 'Show Masking', 'separator',
  'Insert Folder', 'Delete Folder', 'Expand Folder', 'Collapse Folder', 'Expand All Folders', 'Collapse All Folders', 'separator',
  'Properties...',
];

/**
 * Os itens habilitados com o menu aberto na linha `index` (já selecionada pelo botão direito): Show All se alguma está escondida ou
 * travada; Hide Others e Lock Others se alguma outra está visível ou destravada; Delete Layer só em camada comum (desabilitado numa
 * pasta) e se deleteLayers não daria null; Delete Folder, Expand Folder (fechada) e Collapse Folder (aberta) só em
 * pasta; Expand All se alguma pasta está fechada e Collapse All se alguma está aberta; Insert Layer e Properties... sempre. Com máscara
 * Mask na camada comum e na máscara; Show Masking na máscara e na mascarada; Insert Folder menos na mascarada;
 * Guide e Add Classic Motion Guide: Guide na comum e na guia, Add Classic Motion Guide só na comum
 * (os dois desabilitados na pasta, máscara, mascarada e guiada); Mask não na guia nem na guiada; Insert Folder não na mascarada nem na guiada;
 * Collapse Folder também na máscara, mascarada, guia e guiada (sem efeito).
 */
export function layerMenuEnabled(t: Timeline, index: number): ReadonlySet<LayerMenuItem> {
  const l = t.layers[index];
  const on = new Set<LayerMenuItem>(['Insert Layer', 'Properties...']);
  if (!l || !isLinked(l)) on.add('Insert Folder');
  if (l && !isFolder(l) && !isMasked(l) && !isGuide(l) && !isGuided(l)) on.add('Mask');
  if (l && (isMask(l) || isMasked(l))) on.add('Show Masking');
  if (l && (isGuide(l) || l.layerType === 'normal')) on.add('Guide');
  if (l && l.layerType === 'normal') on.add('Add Classic Motion Guide');
  if (showAllLayers(t)) on.add('Show All');
  if (setOthersOn(t, index, 'lock')) on.add('Lock Others');
  if (setOthersOn(t, index, 'eye')) on.add('Hide Others');
  if (l && deleteLayers(t, singleLayer(index))) on.add(isFolder(l) ? 'Delete Folder' : 'Delete Layer');
  if (l && isFolder(l)) on.add(l.expanded ? 'Collapse Folder' : 'Expand Folder');
  else if (l && (isMask(l) || isMasked(l) || isGuide(l) || isGuided(l))) on.add('Collapse Folder');
  const folders = t.layers.filter(isFolder);
  if (folders.some((f) => !f.expanded)) on.add('Expand All Folders');
  if (folders.some((f) => f.expanded)) on.add('Collapse All Folders');
  return on;
}

/** Os itens com o visto: Mask na máscara; Guide na guia. */
export function layerMenuChecked(t: Timeline, index: number): ReadonlySet<LayerMenuItem> {
  const l = t.layers[index];
  return new Set<LayerMenuItem>(l && isMask(l) ? ['Mask'] : l && isGuide(l) ? ['Guide'] : []);
}

// ---- Contorno e avisos de desenho ----

/** A cor com que o original desenha o contorno de um objeto não selecionado: vermelho e azul trocados (#ff800a → #0a80ff). */
export function outlineDrawColor(hex: string): string {
  const rgb = parseHex(hex);
  return rgb ? toHex({ r: rgb.b, g: rgb.g, b: rgb.r }) : hex;
}

/** A cor da linha do contorno da camada no quadro `frame`: a do keyframe troca vermelho e azul; a de um quadro do meio de um tween, não. */
export function frameOutlineColor(layer: Layer, frame: number): string {
  return isInterpolatedFrame(layer, frame) ? layer.outlineColor : outlineDrawColor(layer.outlineColor);
}

/** O aviso do quadro interpolado; o do MCP é o mesmo texto. */
export const INTERPOLATED_DRAW_TEXT = 'Nothing can be drawn here: the current frame is an interpolated frame of a tween.';

/** Ferramentas que, com a atual travada ou escondida, abrem o aviso em vez de desenhar (lyr-rules-2, alertTools.withAlert). */
export const DRAW_ALERT_TOOLS: ReadonlySet<ToolId> = new Set<ToolId>(['rectangle', 'oval', 'line', 'pencil', 'brush', 'pen']);

/** Cursor do palco com a atual travada ou escondida (cursorPencilBlocked, cursorBrushBlocked); ausente = o de sempre. */
export const BLOCKED_CURSORS: Readonly<Partial<Record<ToolId, 'pencil' | 'brush'>>> = { line: 'pencil', rectangle: 'pencil', oval: 'pencil', pencil: 'pencil', brush: 'brush' };

/** A camada bloqueia o desenho (lápis riscado, aviso, cursor): travada ou escondida. Pasta e undefined: false. */
export function layerBlocksDrawing(layer: Layer | undefined): boolean {
  return !!layer && !isFolder(layer) && (layer.locked || !layer.visible);
}

/** Soltar um item da Library (bitmap, símbolo ou som) em `frame` é recusado: sem camada, pasta, travada, escondida, sem keyframe ali ou no meio de um tween. */
export function dropTargetBlocked(layer: Layer | undefined, frame: number): boolean {
  return !layer || isFolder(layer) || layerBlocksDrawing(layer) || !keyframeAt(layer, frame) || isInterpolatedFrame(layer, frame);
}

/**
 * O aviso que desenhar na camada atual no quadro abre (só para DRAW_ALERT_TOOLS): 'blocked' (travada ou escondida, Yes/No; vem primeiro, é o que
 * já existe), 'interpolated' (quadro de um Shape Tween, só OK) ou null.
 */
export function drawingNotice(layer: Layer | undefined, frame: number): 'blocked' | 'interpolated' | null {
  if (layerBlocksDrawing(layer)) return 'blocked';
  return layer && !isFolder(layer) && isInterpolatedFrame(layer, frame) ? 'interpolated' : null;
}

// ---- Palco: seleção guardada e índices ----

/** A seleção que a camada travada ou escondida guarda para devolver. */
export interface ParkedSelection {
  readonly layerId: string;
  readonly frame: number;
  /** O conteúdo do quadro quando foi guardada (identidade): mudou, a seleção não volta. */
  readonly content: FrameContent;
  readonly selection: FrameSelection;
}

/** O que um comando da Timeline mexe além da lista (os campos do Snapshot do App com o mesmo nome). */
export interface LayerStageState {
  doc: Doc;
  selection: PlacedSelection | null;
  subselection: PlacedSubselection | null;
  pen: PlacedPen | null;
  scope: EditScope | null;
  layers: LayerSelection;
  parked: readonly ParkedSelection[];
}

const sameContent = (a: FrameContent, b: FrameContent): boolean =>
  a.shape === b.shape && a.elements.length === b.elements.length && a.elements.every((g, i) => g === b.elements[i]);

/**
 * Põe `timeline` no documento e acerta o resto, nesta ordem:
 * 1. os índices de selection, subselection, pen e scope são remapeados pelo id; a camada apagada, ou que virou pasta, derruba o que era
 *    dela (a edição no lugar sai sem soltar: o grupo foi junto);
 * 2. na cena, cada parte da seleção numa camada que ficou travada ou escondida sai do palco: a parte levantada é fundida na camada e, se a
 *    parte não tinha edição (!selectionHoldsEdits), vira ParkedSelection com o conteúdo já fundido; as partes das outras camadas ficam;
 * 3. a Subselection e a Pen numa camada travada ou escondida terminam;
 * 4. as guardadas de camada apagada, que virou pasta, ou com o conteúdo trocado somem; na cena, uma guardada cuja camada ficou visível e
 *    destravada, no quadro `frame`, volta como parte da seleção (todas as que voltam; a principal é a da camada atual, senão a de cima) e
 *    soma ao que já estava selecionado no quadro; a seleção de outro quadro é fundida antes;
 * 5. layers = `layers`.
 * Na edição no lugar nada é guardado nem devolvido. Não muda counters (quem muda é o comando). Não muta o estado recebido.
 */
export function applyTimelineEdit(state: LayerStageState, timeline: Timeline, layers: LayerSelection, frame: number): LayerStageState {
  const before = state.doc.timelines[0]!;
  /** O índice novo da camada que estava em `index` (null: apagada ou virou pasta). */
  const remap = (index: number): number | null => {
    const id = before.layers[index]?.id;
    const at = id === undefined ? -1 : timeline.layers.findIndex((l) => l.id === id);
    return at < 0 || isFolder(timeline.layers[at]!) ? null : at;
  };
  const move = <T extends { layer: number }>(p: T | null): T | null => {
    if (!p) return null;
    const at = remap(p.layer);
    return at === null ? null : at === p.layer ? p : { ...p, layer: at };
  };
  /** A seleção do palco com cada parte remapeada; a camada apagada ou que virou pasta derruba a parte dela, sem soltar. */
  const moveStage = (sel: PlacedSelection | null): PlacedSelection | null => {
    // As partes mantêm o keyframe (`frame`) e a principal em outro keyframe também vai por placeStageSelection.
    if (!sel?.others && sel?.keyFrame === undefined) return move(sel);
    const parts = stageParts(sel!).flatMap((p) => {
      const at = remap(p.layer);
      return at === null ? [] : [{ ...p, layer: at }];
    });
    return placeStageSelection(sel!.frame, parts, remap(sel!.layer) ?? layers.current);
  };
  let doc = withTimeline(state.doc, timeline);
  let selection = moveStage(state.selection);
  let subselection = move(state.subselection);
  let pen = move(state.pen);
  const scope = move(state.scope);
  let parked = [...state.parked];

  if (!scope) {
    const blocked = (i: number) => layerBlocksDrawing(timeline.layers[i]);
    // Cada parte numa camada que ficou travada ou escondida sai do palco; as das outras camadas ficam.
    if (selection && stageParts(selection).some((p) => blocked(p.layer))) {
      const placed: PlacedSelection = selection;
      const staying: StagePart[] = [];
      for (const part of stageParts(placed)) {
        if (!blocked(part.layer)) {
          staying.push(part);
          continue;
        }
        const sel = part.selection;
        const at = stagePartFrame(placed, part);
        if (hasShapeParts(sel)) doc = setLayerShape(doc, part.layer, at, commitSelection(sel.lifted));
        const content = frameContentAt(doc, part.layer, at);
        if (content && !selectionHoldsEdits(sel.lifted)) {
          const { id } = timeline.layers[part.layer]!;
          parked = [...parked.filter((p) => !(p.layerId === id && p.frame === at)), { layerId: id, frame: at, content, selection: sel }];
        }
      }
      selection = placeStageSelection(placed.frame, staying, layers.current);
    }
    if (subselection && blocked(subselection.layer)) subselection = null;
    if (pen && blocked(pen.layer)) pen = null;
  }

  // As guardadas que já não valem somem.
  const indexOfParked = (p: ParkedSelection) => timeline.layers.findIndex((l) => l.id === p.layerId);
  parked = parked.filter((p) => {
    const i = indexOfParked(p);
    const content = i < 0 || isFolder(timeline.layers[i]!) ? undefined : frameContentAt(doc, i, p.frame);
    return !!content && sameContent(content, p.content);
  });

  if (!scope) {
    // As cujas camadas ficaram visíveis e destravadas voltam, todas, somando à seleção do quadro, ou se perdem.
    const free = parked.filter((p) => !layerBlocksDrawing(timeline.layers[indexOfParked(p)]));
    parked = parked.filter((p) => !free.includes(p));
    const back = free.filter((p) => p.frame === frame).sort((a, b) => indexOfParked(a) - indexOfParked(b));
    if (back.length) {
      // A seleção de outro quadro é fundida antes: o palco mostra um quadro só.
      if (selection && selection.frame !== frame) {
        doc = commitStageSelection(doc, selection);
        selection = null;
      }
      for (const p of back) {
        const at = indexOfParked(p);
        const live = partOn(selection, at, frame);
        // A parte viva na mesma camada é solta e a guardada ocupa o lugar dela.
        if (live && hasShapeParts(live)) doc = setLayerShape(doc, at, frame, commitSelection(live.lifted));
        selection = withLayerPart(selection, frame, at, p.selection, layers.current);
      }
    }
  }

  return { doc, selection, subselection, pen, scope, layers, parked };
}

/**
 * A seleção de linhas depois de um Desfazer ou Refazer: a gravada, se a estrutura mudou (sameLayerStructure false); senão
 * a gravada também com `recorded` (o passo atravessado troca a atual, crossedStep(.).restoresLayers); senão
 * singleLayer(placed), se uma seleção do palco foi restaurada; senão a de agora. Os índices sempre dentro da lista restaurada.
 */
export function layersAfterRestore(
  present: Doc,
  restored: Doc,
  presentLayers: LayerSelection,
  restoredLayers: LayerSelection,
  placed: number | null,
  recorded = false,
): LayerSelection {
  const [a, b] = [present.timelines[0]!, restored.timelines[0]!];
  const last = b.layers.length - 1;
  const fit = (s: LayerSelection): LayerSelection => {
    const current = Math.max(0, Math.min(s.current, last));
    return selectionOf(current, s.selected.filter((i) => i >= 0 && i <= last));
  };
  if (!sameLayerStructure(a, b) || recorded) return fit(restoredLayers);
  return placed !== null ? fit(singleLayer(placed)) : fit(presentLayers);
}

/**
 * A edição no lugar depois de um Desfazer ou Refazer que mexeu na lista de camadas (um Insert Layer dentro da edição, por exemplo): o índice da
 * camada editada acompanha o id dela. Se ela não existe mais na lista restaurada (ou virou pasta), a edição acaba. Os níveis são os mesmos
 * objetos (o Ctrl+Z da edição no lugar compara os níveis por identidade, canRestore).
 */
export function scopeAfterRestore(present: Doc, restored: Doc, scope: EditScope | null): EditScope | null {
  if (!scope) return null;
  const id = present.timelines[0]!.layers[scope.layer]?.id;
  const layers = restored.timelines[0]!.layers;
  const at = id === undefined ? -1 : layers.findIndex((l) => l.id === id);
  if (at < 0 || isFolder(layers[at]!)) return null;
  return at === scope.layer ? scope : { ...scope, layer: at };
}

/** Clique no nome na cena: todo o conteúdo da camada no quadro (selectAllContent), se ela é comum, visível e destravada; senão null. */
export function selectLayerContent(doc: Doc, index: number, frame: number): PlacedSelection | null {
  const layer = doc.timelines[0]!.layers[index];
  if (!layer || isFolder(layer) || !layer.visible || layer.locked) return null;
  const content = frameContentAt(doc, index, frame);
  const all = content ? selectAllContent(content) : null;
  return all ? placeFrameSelection({ layer: index, frame }, all) : null;
}

// ---- Layer Properties ----

export interface LayerProperties {
  name: string;
  visible: boolean;
  locked: boolean;
  layerType: LayerType;
  outlineColor: string;
  outline: boolean;
  height: LayerHeight;
}

export const layerPropertiesOf = (layer: Layer): LayerProperties => ({
  name: layer.name,
  visible: layer.visible,
  locked: layer.locked,
  layerType: layer.layerType,
  outlineColor: layer.outlineColor,
  outline: layer.outline,
  height: layer.height,
});

export type LayerTypeOption = 'Normal' | 'Mask' | 'Masked' | 'Folder' | 'Guide' | 'Guided';
/** 'hidden' = o rádio não aparece (Guided fora de uma guiada). */
export type TypeOptionState = 'enabled' | 'disabled' | 'hidden';

/**
 * Camada comum: Normal, Mask, Folder e Guide habilitados, Masked só com a máscara ou uma mascarada dela na linha de cima (maskAbove), Guided
 * escondido. Guia: Normal e Guide. Guiada: Normal e Guided (só ela mostra o rádio). Pasta: Normal e Folder.
 * Máscara: Normal e Mask. Mascarada: Normal e Masked. O resto, desabilitado.
 */
export function layerTypeOptions(t: Timeline, index: number): Readonly<Record<LayerTypeOption, TypeOptionState>> {
  const l = t.layers[index];
  const only = (on: LayerTypeOption[]): Record<LayerTypeOption, TypeOptionState> => ({
    Normal: 'enabled', Mask: 'disabled', Masked: 'disabled', Folder: 'disabled', Guide: 'disabled', Guided: 'hidden',
    ...Object.fromEntries(on.map((o) => [o, 'enabled' as const])),
  }) as Record<LayerTypeOption, TypeOptionState>;
  if (l && isMask(l)) return only(['Mask']);
  if (l && isMasked(l)) return only(['Masked']);
  if (l && isFolder(l)) return only(['Folder']);
  if (l && isGuide(l)) return only(['Guide']);
  if (l && isGuided(l)) return { ...only(['Guided']), Guided: 'enabled' };
  return { ...only(['Mask', 'Folder', 'Guide']), Masked: maskAbove(t, index) !== null ? 'enabled' : 'disabled' };
}

/** Type Folder pedido numa camada comum com conteúdo (algum keyframe não vazio): o App pergunta (Yes padrão) antes de apagar o conteúdo. */
export function propertiesNeedConfirm(t: Timeline, index: number, props: LayerProperties): boolean {
  const l = t.layers[index];
  return !!l && !isFolder(l) && props.layerType === 'folder' && l.keyframes.some((k) => !isBlankKeyframe(k));
}

const TYPE_OPTION: Readonly<Record<LayerType, LayerTypeOption>> = { normal: 'Normal', mask: 'Mask', masked: 'Masked', folder: 'Folder', guide: 'Guide', guided: 'Guided' };

/**
 * O OK do Layer Properties: tudo de uma vez. Comum → pasta: keyframes [], aberta. Pasta → comum: as filhas sobem um nível (o pai delas
 * passa a ser o pai da pasta, no mesmo lugar da lista) e a linha ganha um keyframe vazio. Show, Lock e contorno mudam só a linha. O No da
 * confirmação do Type Folder = o App chama com o `layerType` de antes. Máscara: comum → Mask só muda o tipo (não prende nem trava);
 * comum → Masked prende à máscara de cima (maskAbove) sem travar nem mudar de lugar; máscara → Normal solta todas as mascaradas; mascarada →
 * Normal solta só ela (a do meio vai para logo depois do grupo, no nível da máscara). O tipo que a janela desabilita (layerTypeOptions) é
 * ignorado e o resto aplica. Guia: comum → Guide só muda o tipo; guia → Normal solta todas as guiadas; guiada → Normal solta só ela, como a mascarada. null se nada muda.
 */
export function applyLayerProperties(t: Timeline, index: number, props: LayerProperties): Timeline | null {
  const l = t.layers[index];
  if (!l) return null;
  const layerType = props.layerType !== l.layerType && layerTypeOptions(t, index)[TYPE_OPTION[props.layerType]] !== 'enabled' ? l.layerType : props.layerType;
  const wanted: LayerProperties = { ...props, layerType };
  const same = (Object.keys(wanted) as (keyof LayerProperties)[]).every((k) => wanted[k] === layerPropertiesOf(l)[k]);
  if (same) return null;
  let line: Layer = { ...l, name: props.name, visible: props.visible, locked: props.locked, outlineColor: props.outlineColor, outline: props.outline, height: props.height };
  let list = t.layers;
  let at = index;
  if (layerType !== l.layerType) {
    if (layerType === 'folder') line = { ...line, layerType: 'folder', keyframes: [], expanded: true, folderSpan: Math.max(1, timelineFrameCount(t)) };
    else if (layerType === 'mask' || layerType === 'guide') line = { ...line, layerType };
    else if (layerType === 'masked') line = { ...line, layerType: 'masked', parentId: t.layers[maskAbove(t, index)!]!.id };
    else {
      // Normal: de pasta (as filhas sobem), de máscara (as mascaradas soltam) ou de mascarada.
      if (isFolder(l)) {
        const { folderSpan: _gone, ...plain } = line;
        line = { ...plain, layerType: 'normal', keyframes: [blankKeyframe(0, Math.max(1, timelineFrameCount(t)))], expanded: true };
      } else if (isLinked(l)) line = { ...line, layerType: 'normal', parentId: t.layers[headOf(t, index)!]!.parentId };
      else line = { ...line, layerType: 'normal' };
      list = t.layers.map((x) => (x.parentId === l.id ? { ...x, parentId: l.parentId, ...(isHead(l) ? { layerType: 'normal' as const } : {}) } : x));
      const mask = headOf(t, index);
      if (mask !== null && t.layers[index + 1]?.parentId === l.parentId) {
        // A mascarada do meio do grupo vai para logo depois dele (as de baixo continuam mascaradas).
        const group = descendants(t, mask);
        at = group[group.length - 1]!;
      }
    }
  }
  const replaced = list.map((x, i) => (i === index ? line : x));
  if (at === index) return { ...t, layers: replaced };
  return { ...t, layers: [...replaced.slice(0, index), ...replaced.slice(index + 1, at + 1), line, ...replaced.slice(at + 1)] };
}
