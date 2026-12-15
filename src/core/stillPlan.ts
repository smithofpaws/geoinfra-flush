// A regra do "só isso mudou" do desenho do palco. O renderer guarda o desenho do que está parado numa imagem e, a cada quadro, só refaz o que anda;
// este módulo diz o que anda (`stillPlan`), se um pedaço do desenho anda (`pieceMoves`), quantas imagens a pilha de pedaços precisa (`stepRuns`) e quem lê o que
// está embaixo (Blending), que não pode ir para uma imagem transparente. Puro e imutável: só lê o que recebe.

import type { Doc, FrameElement, Keyframe, SymbolItem } from './document';
import { keyframeAt } from './document';
import type { EditBackdrop } from './editInPlace';
import { maskRoles } from './mask';
import { selectionChanged, stageParts, stagePartFrame, type PlacedSelection } from './selection';
import { isTextField } from './text/element';

/** O que o palco desenhou num quadro, do ponto de vista do que pode andar. */
export interface StillFrame {
  /** O documento cru do palco (props.doc), não o mostrado (stageShownDoc refaz camadas com Graphic). */
  readonly doc: Doc;
  readonly frame: number;
  readonly selection: PlacedSelection | null;
  /** drag.mode === 'move' && drag.copy (a prévia do Alt na tela). */
  readonly copy: boolean;
  /** Com `copy`, o deslocamento do arraste: a prévia do Alt anda com ele sem mudar a seleção nem o documento. Ausente = [0, 0]. */
  readonly copyOffset?: readonly [number, number];
  /** O Onion Skin desenha quadros (onionNow não nulo). */
  readonly onion: boolean;
}

/** O que anda numa camada e keyframe. */
export interface StillLayerPlan {
  readonly layer: number;
  /** O quadro do keyframe desenhado (stagePartFrame da parte, ou o atual). */
  readonly at: number;
  /** A parte solta da seleção (e o destaque, a cópia colada, a prévia do Alt) anda. */
  readonly lifted: boolean;
  /** !selectionChanged(lifted): o desenho intercala rest e seleção de outro jeito. */
  readonly parked: boolean;
  /** Índices crescentes em Keyframe.elements que andam (grupos selecionados ∪ elementos que mudaram). */
  readonly elements: readonly number[];
  /** A forma solta da camada (sem seleção nela) mudou. */
  readonly shape: boolean;
  /** `lifted.rest` ou `lifted.parts` mudou sem mexer em quadro nem grupos (alça do gradiente numa seleção, repintar): `rest` e `restStrokes` andam. */
  readonly rest: boolean;
}
export interface StillPlan {
  /** Em ordem crescente de (layer, at). */
  readonly parts: readonly StillLayerPlan[];
  readonly copy: boolean;
}

/** Comparação rasa de todas as chaves de dois objetos, menos as de `skip`. */
function sameKeys(a: object, b: object, skip: readonly string[]): boolean {
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
  for (const k of keys) if (!skip.includes(k) && !Object.is(x[k], y[k])) return false;
  return true;
}

const sameList = (a: readonly number[] | undefined, b: readonly number[] | undefined): boolean => {
  const x = a ?? [];
  const y = b ?? [];
  return x.length === y.length && x.every((v, i) => v === y[i]);
};

/** O que mudou em um keyframe que pode ter outra forma e outros elementos (na mesma quantidade). null = mudou mais que isso. */
function keyframeChange(before: Keyframe, after: Keyframe): { shape: boolean; elements: number[] } | null {
  if (!sameKeys(before, after, ['shape', 'elements']) || before.elements.length !== after.elements.length) return null;
  const elements: number[] = [];
  after.elements.forEach((e, i) => !Object.is(e, before.elements[i]) && elements.push(i));
  return { shape: !Object.is(before.shape, after.shape), elements };
}

/**
 * O plano de `after` em relação a `before`, ou null (desenho inteiro). Não é null só quando:
 *  - o quadro é o mesmo, o `copy` é o mesmo e o Onion Skin está igual (com ele ligado o documento não pode ter mudado);
 *  - no documento, tudo é o mesmo objeto (comparação rasa nível a nível: o documento menos `timelines`, as outras timelines, a timeline 0
 *    menos `layers`, cada camada, cada keyframe), menos os keyframes do quadro atual ou de partes da seleção, que podem ter outra forma e
 *    outros elementos na mesma quantidade;
 *  - a seleção é a mesma parte a parte (camada, quadro, grupos e o `lifted.rest` e `lifted.parts` pela identidade); o `lifted` pode mudar;
 *  - toda camada que anda tem papel 'plain' e o keyframe dela está no quadro que se desenha (não é quadro de tween);
 *  - alguma coisa anda (senão null: nada a mover).
 */
export function stillPlan(before: StillFrame, after: StillFrame): StillPlan | null {
  if (before.frame !== after.frame || before.copy !== after.copy || before.onion !== after.onion) return null;
  if (after.onion && before.doc !== after.doc) return null;
  const bParts = stageParts(before.selection);
  const aParts = stageParts(after.selection);
  if (bParts.length !== aParts.length) return null;
  if (!!before.selection?.unmarked !== !!after.selection?.unmarked) return null;
  for (let i = 0; i < aParts.length; i++) {
    const b = bParts[i]!;
    const a = aParts[i]!;
    if (b.layer !== a.layer || stagePartFrame(before.selection!, b) !== stagePartFrame(after.selection!, a)) return null;
    if (!sameList(b.selection.groups, a.selection.groups)) return null;
  }
  const bd = before.doc;
  const ad = after.doc;
  const changes = new Map<string, { layer: number; at: number; shape: boolean; elements: number[] }>();
  if (bd !== ad) {
    if (!sameKeys(bd, ad, ['timelines']) || bd.timelines.length !== ad.timelines.length) return null;
    for (let t = 1; t < ad.timelines.length; t++) if (!Object.is(bd.timelines[t], ad.timelines[t])) return null;
    const bt = bd.timelines[0]!;
    const at = ad.timelines[0]!;
    if (bt !== at) {
      if (!sameKeys(bt, at, ['layers']) || bt.layers.length !== at.layers.length) return null;
      for (let i = 0; i < at.layers.length; i++) {
        const bl = bt.layers[i]!;
        const al = at.layers[i]!;
        if (bl === al) continue;
        if (!sameKeys(bl, al, ['keyframes']) || bl.keyframes.length !== al.keyframes.length) return null;
        // Os keyframes que podem mudar: o do quadro atual e os das partes da seleção nesta camada.
        const frames = new Set<number>([after.frame]);
        for (const p of aParts) if (p.layer === i) frames.add(stagePartFrame(after.selection!, p));
        for (let j = 0; j < al.keyframes.length; j++) {
          const bk = bl.keyframes[j]!;
          const ak = al.keyframes[j]!;
          if (bk === ak) continue;
          let place: number | null = null;
          for (const f of frames) if (keyframeAt(al, f) === ak) place = f;
          if (place === null) return null;
          const change = keyframeChange(bk, ak);
          if (!change) return null;
          if (change.shape || change.elements.length) changes.set(`${i}:${place}`, { layer: i, at: place, shape: change.shape, elements: change.elements });
          // Com seleção nesta camada e keyframe, a forma solta que `rest` e `original` guardam não pode ter mudado por fora.
          if (change.shape && aParts.some((p) => p.layer === i && stagePartFrame(after.selection!, p) === place)) return null;
        }
      }
    }
  }
  // A prévia do Alt anda com o deslocamento do arraste; ela é desenhada na parte principal da seleção, no quadro atual.
  const [bx, by] = before.copyOffset ?? [0, 0];
  const [ax, ay] = after.copyOffset ?? [0, 0];
  const copyMoved = after.copy && (bx !== ax || by !== ay);
  const entries = new Map<string, StillLayerPlan>();
  for (const p of aParts) {
    const b = bParts.find((x) => x.layer === p.layer && stagePartFrame(before.selection!, x) === stagePartFrame(after.selection!, p))!;
    const at = stagePartFrame(after.selection!, p);
    const key = `${p.layer}:${at}`;
    const lifted = !Object.is(b.selection.lifted, p.selection.lifted) || (copyMoved && p.layer === after.selection!.layer && at === after.frame);
    const changed = changes.get(key);
    const rest = !Object.is(b.selection.lifted.rest, p.selection.lifted.rest) || !Object.is(b.selection.lifted.parts, p.selection.lifted.parts);
    if (!lifted && !changed && !rest) continue;
    const elements = [...new Set([...p.selection.groups, ...(changed?.elements ?? [])])].sort((x, y) => x - y);
    entries.set(key, { layer: p.layer, at, lifted, parked: !selectionChanged(p.selection.lifted), elements, shape: false, rest });
  }
  for (const [key, c] of changes) {
    if (entries.has(key)) continue;
    entries.set(key, { layer: c.layer, at: c.at, lifted: false, parked: false, elements: c.elements, shape: c.shape, rest: false });
  }
  if (entries.size === 0) return null;
  const roles = maskRoles(ad.timelines[0]!);
  const parts = [...entries.values()].sort((x, y) => x.layer - y.layer || x.at - y.at);
  for (const part of parts) {
    if (roles[part.layer]?.kind !== 'plain') return null;
    // Uma máscara trava o corte das mascaradas pelo conteúdo dela: se ela anda, as de baixo mudam.
    if (roles.some((r) => r.kind === 'clipped' && r.mask === part.layer)) return null;
    const layer = ad.timelines[0]!.layers[part.layer]!;
    const key = keyframeAt(layer, part.at);
    if (!key) return null;
    // A camada em contorno desenha a seleção por outro caminho (sem os pedaços do palco): fica no desenho inteiro.
    if (layer.outline) return null;
    if (part.at === after.frame && key.tween !== 'none' && after.frame > key.start) return null;
  }
  return { parts, copy: after.copy };
}

/** Mesmas partes (layer, at, lifted, parked, elements, shape) e mesmo copy. */
export function samePlan(a: StillPlan, b: StillPlan): boolean {
  return (
    a.copy === b.copy &&
    a.parts.length === b.parts.length &&
    a.parts.every((p, i) => {
      const q = b.parts[i]!;
      return p.layer === q.layer && p.at === q.at && p.lifted === q.lifted && p.parked === q.parked && p.shape === q.shape && p.rest === q.rest && sameList(p.elements, q.elements);
    })
  );
}

export type StillPieceKind = 'rest' | 'restStrokes' | 'shape' | 'ghost' | 'lifted' | 'copyShape' | 'element' | 'elementCopy' | 'pasted';
export interface StillPiece {
  readonly kind: StillPieceKind;
  readonly layer: number;
  readonly at: number;
  readonly index?: number;
}

/**
 * Um pedaço do desenho anda? `ghost` nunca anda; `rest` e `restStrokes` andam se o plano diz que o `rest` mudou; `lifted`, `copyShape`, `elementCopy` e
 * `pasted` andam na camada do plano; um elemento anda se o plano o lista; a forma solta anda se o plano diz que mudou.
 */
export function pieceMoves(plan: StillPlan, piece: StillPiece): boolean {
  if (piece.kind === 'ghost') return false;
  const part = plan.parts.find((p) => p.layer === piece.layer && p.at === piece.at);
  if (!part) return false;
  if (piece.kind === 'rest' || piece.kind === 'restStrokes') return part.rest;
  if (piece.kind === 'element') return piece.index !== undefined && part.elements.includes(piece.index);
  if (piece.kind === 'shape') return part.shape;
  return true;
}

export const MAX_STILL_IMAGES = 3;

/** As corridas, pedaço a pedaço, na ordem do desenho (o construtor do palco usa sem conhecer o fim). */
export interface RunState {
  /** Imagens paradas abertas até aqui (a 0 conta desde o começo). */
  readonly images: number;
  /** O último pedaço andou. */
  readonly moving: boolean;
  /** Corrida em movimento atual (-1 antes do primeiro pedaço que anda). */
  readonly mRun: number;
  /** Passou de max: o quadro volta ao desenho inteiro. */
  readonly overflow: boolean;
}
export const RUNS_START: RunState = { images: 1, moving: false, mRun: -1, overflow: false };

/** Parado depois de andando abre uma imagem nova; andando depois de parado abre uma corrida em movimento. */
export function stepRuns(s: RunState, moving: boolean, max: number = MAX_STILL_IMAGES): RunState {
  if (moving) return s.moving ? s : { ...s, moving: true, mRun: s.mRun + 1 };
  if (!s.moving) return s;
  const images = s.images + 1;
  return { ...s, moving: false, images, overflow: s.overflow || images > max };
}

/**
 * A varredura dos elementos (em grupos, Drawing Objects e símbolos da Library, todas as camadas e keyframes do símbolo; símbolo já visto não repete): `visit` diz
 * 'hit' (achou), 'skip' (não olha dentro dele) ou nada (segue para dentro).
 */
function scanElements(elements: readonly FrameElement[], library: readonly SymbolItem[], visit: (el: FrameElement) => 'hit' | 'skip' | undefined): boolean {
  const seen = new Set<string>();
  const scan = (list: readonly FrameElement[]): boolean => {
    for (const el of list) {
      const verdict = visit(el);
      if (verdict === 'skip') continue;
      if (verdict === 'hit') return true;
      if (scan(el.elements)) return true;
      const id = el.instance?.symbolId;
      if (id === undefined || seen.has(id)) continue;
      seen.add(id);
      const symbol = library.find((s) => s.id === id);
      for (const layer of symbol?.timeline.layers ?? []) for (const k of layer.keyframes) if (scan(k.elements)) return true;
    }
    return false;
  };
  return scan(elements);
}

/**
 * Algum elemento (em grupos, Drawing Objects e símbolos da Library, qualquer quadro) tem Blending ≠ normal e ≠ layer: ele lê o que está embaixo e numa
 * imagem transparente daria outra cor. Dentro de uma instância Layer não conta: ali o fundo é o do próprio Layer.
 */
export function readsBackdrop(elements: readonly FrameElement[], library: readonly SymbolItem[]): boolean {
  return scanElements(elements, library, (el) => {
    const mode = el.instance?.blendMode;
    return mode === 'layer' ? 'skip' : mode !== undefined ? 'hit' : undefined;
  });
}

/**
 * Algum campo de texto entre os elementos (em grupos, Drawing Objects e símbolos da Library, qualquer quadro): o desenho dele mistura canal a canal com o que
 * está embaixo, o que uma imagem transparente não guarda. Instância com filtro ou Blending também conta (conservador).
 */
export function drawsText(elements: readonly FrameElement[], library: readonly SymbolItem[]): boolean {
  return scanElements(elements, library, (el) => (isTextField(el) ? 'hit' : undefined));
}

const backdropMemo = new WeakMap<Doc, Map<number, boolean>>();

/** readsBackdrop sobre os keyframes do quadro em toda camada visível da timeline 0. Guardado por documento e quadro. */
export function frameReadsBackdrop(doc: Doc, frame: number): boolean {
  let byFrame = backdropMemo.get(doc);
  if (!byFrame) backdropMemo.set(doc, (byFrame = new Map()));
  const known = byFrame.get(frame);
  if (known !== undefined) return known;
  const library = doc.library ?? [];
  const reads = doc.timelines[0]!.layers.some((layer) => {
    if (!layer.visible) return false;
    const key = keyframeAt(layer, frame);
    return !!key && readsBackdrop(key.elements, library);
  });
  byFrame.set(frame, reads);
  return reads;
}

/** O fundo da edição no lugar igual item a item: mesmo tamanho, mesma identidade de `shape` e `elements`, mesmo `outline`. */
export function sameBackdrop(a: EditBackdrop, b: EditBackdrop): boolean {
  const same = (x: EditBackdrop['below'], y: EditBackdrop['below']): boolean =>
    x.length === y.length &&
    x.every((c, i) => {
      const d = y[i]!;
      // editBackdrop faz uma forma vazia nova a cada chamada (o resto do grupo acima do caminho): vazia contra vazia não desenha nada diferente.
      const sameShape = Object.is(c.shape, d.shape) || (c.shape.edges.length === 0 && d.shape.edges.length === 0);
      return sameShape && c.outline === d.outline && (Object.is(c.elements, d.elements) || (c.elements.length === d.elements.length && c.elements.every((e, j) => Object.is(e, d.elements[j]))));
    });
  return same(a.below, b.below) && same(a.above, b.above);
}

const textMemo = new WeakMap<Doc, Map<number, boolean>>();

/**
 * Há texto no que o palco desenha depois do primeiro pedaço que anda: alguma camada visível da timeline 0 com índice ≤ o da camada mais de baixo do plano (ela e as de
 * cima) tem texto em algum keyframe (o Onion Skin, o Edit Multiple Frames e o quadro de Classic Tween saem deles). Conservador: texto abaixo do pedaço na mesma camada
 * também conta. Guardado por documento e camada mais de baixo.
 */
export function textAbove(doc: Doc, plan: StillPlan): boolean {
  const lowest = Math.max(...plan.parts.map((p) => p.layer));
  let byLayer = textMemo.get(doc);
  if (!byLayer) textMemo.set(doc, (byLayer = new Map()));
  const known = byLayer.get(lowest);
  if (known !== undefined) return known;
  const library = doc.library ?? [];
  const found = doc.timelines[0]!.layers.some((layer, i) => i <= lowest && layer.visible && layer.keyframes.some((k) => drawsText(k.elements, library)));
  byLayer.set(lowest, found);
  return found;
}
