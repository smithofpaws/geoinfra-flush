// Onion Skin, Onion Skin Outlines e Modify Onion Markers. Regra completa e fatos do original
// O onion é estado da sessão (fora do documento, do Desfazer e do arquivo): aqui só há a regra, em quadros a partir de 0.

import { parseHex, toHex } from './color';
import { isInterpolatedFrame, keyframeAt, timelineFrameCount, type FrameContent, type FrameElement, type Keyframe, type SymbolItem, type Timeline } from './document';
import { loopKeyframe, shownLayerAt } from './looping';
import { guideLayerOf } from './guidePath';
import { shownFrameAt, type TweenFrame } from './shapeTween';
import { outlineDrawColor } from './layers';
import { currentFrameOnlyRows } from './mask';

// ---- Estado ----

/** Os três estados dos botões Onion Skin e Onion Skin Outlines (nunca os dois ligados). */
export type OnionMode = 'off' | 'fill' | 'outline';

/** O intervalo preso pelo Anchor Onion, em quadros a partir de 0, SEM cortar (pode começar antes de 0 e passar do último; start <= end). */
export interface OnionAnchor {
  readonly start: number;
  readonly end: number;
}

/** O onion skin do documento aberto. Imutável; fora do Doc, do Desfazer e do arquivo. */
export interface OnionSkin {
  readonly mode: OnionMode;
  /** Sem âncora: quantos quadros antes e depois do atual (>= 0, sem cortar nas pontas). Com âncora não valem (desmarcar os recalcula). */
  readonly before: number;
  readonly after: number;
  /** null = o intervalo anda com o cursor. */
  readonly anchor: OnionAnchor | null;
  /**
   * Edit Multiple Frames ligado. Do documento aberto, como o resto do OnionSkin (fora do arquivo, do Desfazer e do History). Ausente =
   * desligado; nunca `false`. O DEFAULT_ONION não o tem.
   */
  readonly editMultiple?: true;
}

/** Documento novo, aberto ou reaberto: desligado, 2 antes e 2 depois, sem âncora. */
export const DEFAULT_ONION: OnionSkin = { mode: 'off', before: 2, after: 2, anchor: null };

/** Um intervalo de quadros (a partir de 0, os dois inclusive). */
export interface OnionRange {
  readonly start: number;
  readonly end: number;
}

/** O intervalo guardado, sem cortar: o preso, ou [frame − before, frame + after]. */
export function onionSpan(onion: OnionSkin, frame: number): OnionRange {
  return onion.anchor ? { start: onion.anchor.start, end: onion.anchor.end } : { start: frame - onion.before, end: frame + onion.after };
}

/** O intervalo que a régua e o palco usam: onionSpan cortado em [0, count − 1]; null se ficar vazio. */
export function onionRange(onion: OnionSkin, frame: number, count: number): OnionRange | null {
  const span = onionSpan(onion, frame);
  const range = { start: Math.max(0, span.start), end: Math.min(count - 1, span.end) };
  return range.start > range.end ? null : range;
}

// ---- Botões ----

/** O clique no botão Onion Skin ('fill') ou Onion Skin Outlines ('outline'): no ligado desliga, senão passa para ele. */
export function toggleOnionMode(onion: OnionSkin, button: 'fill' | 'outline'): OnionSkin {
  return { ...onion, mode: onion.mode === button ? 'off' : button };
}

// ---- Menu Modify Onion Markers ----

export type OnionMenuItem = 'Always Show Markers' | 'Anchor Onion' | 'Onion 2' | 'Onion 5' | 'Onion All';
/** A ordem do original. */
export const ONION_MENU: readonly (OnionMenuItem | 'separator')[] = ['Always Show Markers', 'separator', 'Anchor Onion', 'separator', 'Onion 2', 'Onion 5', 'Onion All'];

/** O onion da sessão: o do documento aberto e a preferência do programa Always Show Markers. */
export interface OnionState {
  readonly onion: OnionSkin;
  readonly alwaysShowMarkers: boolean;
}
/** Ao abrir o app: DEFAULT_ONION e Always Show Markers desmarcado. */
export const INITIAL_ONION_STATE: OnionState = { onion: DEFAULT_ONION, alwaysShowMarkers: false };

/** Os itens marcados: Always Show Markers (preferência) e Anchor Onion (com âncora). Onion 2/5/All nunca (são comandos). */
export function onionMenuChecked(state: OnionState): ReadonlySet<OnionMenuItem> {
  const checked = new Set<OnionMenuItem>();
  if (state.alwaysShowMarkers) checked.add('Always Show Markers');
  if (state.onion.anchor) checked.add('Anchor Onion');
  return checked;
}

/**
 * Os itens que mudam o OnionSkin. Onion 2 / Onion 5: 2 / 5 de cada lado. Onion All: atual − 1 antes e total − atual + 1 depois (um além do
 * último; não é modo). Com âncora os três também prendem o intervalo novo. Anchor Onion prende o intervalo (sem cortar) ou o solta em
 * antes e depois do atual.
 */
export function onionMenuCommand(onion: OnionSkin, item: Exclude<OnionMenuItem, 'Always Show Markers'>, frame: number, count: number): OnionSkin {
  if (item === 'Anchor Onion') {
    if (onion.anchor) return { ...onion, before: Math.max(0, frame - onion.anchor.start), after: Math.max(0, onion.anchor.end - frame), anchor: null };
    return { ...onion, anchor: onionSpan(onion, frame) };
  }
  const before = item === 'Onion 2' ? 2 : item === 'Onion 5' ? 5 : frame;
  const after = item === 'Onion 2' ? 2 : item === 'Onion 5' ? 5 : Math.max(0, count - frame);
  return { ...onion, before, after, anchor: onion.anchor ? { start: frame - before, end: frame + after } : null };
}

// ---- Régua ----

/** O que a régua mostra: os marcadores nas bordas de `range` e, com o onion ou o Edit Multiple Frames ligado, a faixa escura entre eles. */
export interface OnionRuler {
  readonly range: OnionRange;
  readonly band: boolean;
}
/**
 * null = nada: tocando, ou tudo desligado sem Always Show Markers, ou intervalo cortado vazio. Com âncora e o cursor fora, os marcadores
 * aparecem. o Edit Multiple Frames mostra marcadores e faixa como o onion ligado, também com o onion desligado.
 */
export function onionRuler(state: OnionState, playing: boolean, frame: number, count: number): OnionRuler | null {
  const on = state.onion.mode !== 'off' || !!state.onion.editMultiple;
  if (playing || (!on && !state.alwaysShowMarkers)) return null;
  const range = onionRange(state.onion, frame, count);
  return range && { range, band: on };
}

export type OnionMarker = 'start' | 'end';
/** Até onde o marcador pega o aperto, em px da régua: (−4, +4] em volta da borda dele (os casos do original clicaram a 4 px das bordas). */
export const ONION_MARKER_REACH_PX = 4;
/**
 * O marcador sob o aperto: x em px desde o começo da régua. A borda do de começo fica em range.start·frameWidth e a do de fim em
 * (range.end + 1)·frameWidth; pega se −REACH < x − borda <= REACH. null = nenhum.
 */
export function onionMarkerAt(range: OnionRange, x: number, frameWidth: number): OnionMarker | null {
  const hits = (edge: number) => x - edge > -ONION_MARKER_REACH_PX && x - edge <= ONION_MARKER_REACH_PX;
  if (hits(range.start * frameWidth)) return 'start';
  if (hits((range.end + 1) * frameWidth)) return 'end';
  return null;
}

/**
 * O arraste do marcador chegou ao quadro `to` (o quadro sob o mouse), a partir de `base` (o onion do aperto). Só a ponta arrastada muda.
 * Sem âncora o começo não passa do atual e o fim não fica antes dele; além do último o fim fica no último (e é isso que se guarda).
 * Com âncora vale só o intervalo da linha do tempo (o fim pode ficar antes do atual).
 */
export function dragOnionMarker(base: OnionSkin, marker: OnionMarker, to: number, frame: number, count: number): OnionSkin {
  const last = count - 1;
  if (base.anchor) {
    const { start, end } = base.anchor;
    return { ...base, anchor: marker === 'start' ? { start: Math.max(0, Math.min(to, end, last)), end } : { start, end: Math.min(last, Math.max(to, start)) } };
  }
  if (marker === 'start') return { ...base, before: frame - Math.min(frame, Math.max(0, to)) };
  return { ...base, after: Math.max(frame, Math.min(to, last)) - frame };
}

// ---- Palco ----

/** Como um quadro vizinho é pintado: transparência de verdade (alpha 0..1) ou contorno de 1 px opaco (cor #rrggbb). */
export type OnionStyle = { readonly kind: 'fill'; readonly alpha: number } | { readonly kind: 'outline'; readonly color: string };
/** Um keyframe vizinho: o conteúdo dele, o primeiro quadro dele dentro do intervalo cortado (dá o p) e o estilo. */
export interface OnionDraw {
  readonly content: FrameContent | TweenFrame;
  readonly frame: number;
  readonly style: OnionStyle;
  /** Só com vídeo no conteúdo: a opacidade dele, a do quadro mais perto do cursor (onionAlpha, ou 0,26 + 0,50·p/n nos contornos). */
  readonly videoAlpha?: number;
}

/** O quadro do documento do keyframe [start, end] mais perto do cursor, dentro do intervalo. */
export function nearestKeyframeFrame(start: number, end: number, range: OnionRange, frame: number): number {
  return Math.max(Math.max(start, range.start), Math.min(frame, Math.min(end, range.end)));
}
/** O onion de uma camada: o que vai embaixo do quadro atual dela e o que vai por cima, cada lista do primeiro ao último keyframe. */
export interface OnionLayer {
  readonly below: readonly OnionDraw[];
  readonly above: readonly OnionDraw[];
  /** O quadro atual da camada é interpolado e já está em `below` com a opacidade da posição dele; o palco não o desenha de novo. */
  readonly replacesCurrent?: boolean;
  /**
   * O keyframe atual (sem tween) é desenhado com o tempo do primeiro quadro dele no intervalo, max(k.start, range.start). Ausente quando o onion não vale, o quadro é de tween ou o plano veio sem Library. O palco passa isto em ShownOptions.at.
   */
  readonly currentAt?: number;
}
export const NO_ONION_LAYER: OnionLayer = { below: [], above: [] };

/** α do Onion Skin na posição p (1..n) do intervalo cortado de n quadros: (30 + 65·p/n) / 255 (esmaece pelo intervalo, não pela distância). */
export function onionAlpha(p: number, n: number): number {
  return (30 + (65 * p) / n) / 255;
}

const outlineWeight = (p: number, n: number): number => 0.26 + (0.5 * p) / n;

const hasVideo = (list: readonly FrameElement[]): boolean => list.some((e) => !!e.video || hasVideo(e.elements));

/** Cor do Outlines: a da camada com R e B trocados (no quadro do meio de um tween, `middle`, sem trocar), clareada para o branco: canal = round(255 − w·(255 − c)), w = 0,26 + 0,50·p/n (ajuste). */
export function onionOutlineColor(layerColor: string, p: number, n: number, middle = false): string {
  const rgb = parseHex(middle ? layerColor : outlineDrawColor(layerColor)) ?? { r: 0, g: 0, b: 0 };
  const w = outlineWeight(p, n);
  const lighten = (c: number) => Math.round(255 - w * (255 - c));
  return toHex({ r: lighten(rgb.r), g: lighten(rgb.g), b: lighten(rgb.b) });
}

/**
 * O que o palco desenha do onion no quadro `frame`, um OnionLayer por linha da Timeline (mesmo índice). Tudo vazio com mode 'off', com
 * onionRange null ou sem `frame` dentro dele (âncora com o cursor fora; cursor além do fim). Por camada: pasta e escondida nada; a travada e a que
 * está acima de uma máscara escondida pelo cadeado (currentFrameOnlyRows) nada, mostrando só o quadro atual como com o onion desligado (sem
 * `replacesCurrent` nem `currentAt`, o palco a desenha opaca, interpolada no meio de um tween e com o Graphic no quadro atual); cada keyframe que
 * cruza o intervalo, menos o que contém `frame`, entra uma vez com o primeiro quadro dele dentro do intervalo.
 * Com `multiDrawn` (o `drawn` de multiFrameView) o que o Edit Multiple Frames já desenha opaco não entra: o keyframe sem tween desenhado e, num
 * trecho com tween, só o keyframe; os quadros do meio dele, o atual também, entram esmaecidos. Nessas linhas `currentAt` não é posto.
 */
export function onionPlan(timeline: Timeline, frame: number, onion: OnionSkin, library?: readonly SymbolItem[], multiDrawn?: readonly (readonly number[])[]): readonly OnionLayer[] {
  const none = timeline.layers.map(() => NO_ONION_LAYER);
  if (onion.mode === 'off') return none;
  const range = onionRange(onion, frame, timelineFrameCount(timeline));
  if (!range || frame < range.start || frame > range.end) return none;
  const n = range.end - range.start + 1;
  const only = currentFrameOnlyRows(timeline);
  return timeline.layers.map((layer, row) => {
    if (layer.layerType === 'folder' || !layer.visible || only[row]) return NO_ONION_LAYER;
    // O fantasma de uma guiada segue o caminho da guia.
    const guide = guideLayerOf(timeline, row);
    const below: OnionDraw[] = [];
    const above: OnionDraw[] = [];
    // No original o quadro interpolado atual entra na sequência do onion como os vizinhos (mistura com eles, em contorno também), não opaco
    // por cima.
    const mine = multiDrawn?.[row];
    // O trecho que cobre o quadro atual e o próprio quadro atual (ou o começo do keyframe) estão no que o modo desenha.
    const drawnHere = (k: Keyframe): boolean => !!mine && (mine.includes(k.start) || (frame >= k.start && frame < k.start + k.duration && mine.includes(frame)));
    const inline = isInterpolatedFrame(layer, frame);
    const styleAt = (p: number, middle = false): OnionStyle =>
      onion.mode === 'outline' || layer.outline ? { kind: 'outline', color: onionOutlineColor(layer.outlineColor, p, n, middle) } : { kind: 'fill', alpha: onionAlpha(p, n) };
    for (const k of layer.keyframes) {
      const last = k.start + k.duration - 1;
      if (last < range.start || k.start > range.end) continue;
      const first = Math.max(k.start, range.start);
      // Num trecho com Shape ou Classic Tween cada quadro do intervalo é um desenho, com a opacidade da posição dele (o keyframe com o conteúdo
      // dele, os do meio com o interpolado e os do tween quebrado com nada).
      if (k.tween !== 'none') {
        for (let at = first; at <= Math.min(last, range.end); at++) {
          if ((at === frame && !inline) || (at === k.start && drawnHere(k))) continue;
          const shown = library ? shownLayerAt(layer, at, library, at, guide) : shownFrameAt(layer, at, guide);
          if (shown) (at <= frame ? below : above).push({ content: shown, frame: at, style: styleAt(at - range.start + 1, at > k.start) });
        }
        continue;
      }
      if ((frame >= k.start && frame <= last) || drawnHere(k)) continue;
      // O Graphic de cada keyframe aparece com o quadro do símbolo do primeiro quadro dele no intervalo; o vídeo, com o do quadro mais perto do cursor.
      const near = nearestKeyframeFrame(k.start, last, range, frame);
      const shown = library ? loopKeyframe(k, first - k.start, library, near - k.start) : k;
      const p = near - range.start + 1;
      const video = hasVideo(shown.elements) ? { videoAlpha: onion.mode === 'outline' || layer.outline ? outlineWeight(p, n) : onionAlpha(p, n) } : {};
      (k.start < frame ? below : above).push({ content: { shape: shown.shape, elements: shown.elements }, frame: first, style: styleAt(first - range.start + 1), ...video });
    }
    const cur = library && !inline && !mine ? keyframeAt(layer, frame) : undefined;
    const currentAt = cur && cur.tween === 'none' ? { currentAt: Math.max(cur.start, range.start) } : {};
    return inline ? { below, above, replacesCurrent: true } : { below, above, ...currentAt };
  });
}

/** O palco mostra o onion: ligado, parado e fora da edição no lugar. */
export function onionOnStage(onion: OnionSkin, playing: boolean, editing: boolean): boolean {
  return onion.mode !== 'off' && !playing && !editing;
}

// ---- O redutor ----

/** Os gestos da Timeline sobre o onion (a TimelinePanel só traduz ponteiro nisto). */
export type OnionAction =
  | { kind: 'button'; button: 'fill' | 'outline' }
  | { kind: 'menu'; item: OnionMenuItem }
  | { kind: 'marker'; marker: OnionMarker; base: OnionSkin; to: number }
  /** O botão Edit Multiple Frames. */
  | { kind: 'editMultiple' };

const sameAnchor = (a: OnionAnchor | null, b: OnionAnchor | null) => (a && b ? a.start === b.start && a.end === b.end : a === b);
const sameOnion = (a: OnionSkin, b: OnionSkin) => a.mode === b.mode && a.before === b.before && a.after === b.after && sameAnchor(a.anchor, b.anchor) && !!a.editMultiple === !!b.editMultiple;

/** O clique no botão Edit Multiple Frames liga e desliga (a chave some quando desliga: nunca `false`). */
function toggleEditMultiple(onion: OnionSkin): OnionSkin {
  if (!onion.editMultiple) return { ...onion, editMultiple: true };
  const { editMultiple: _off, ...rest } = onion;
  return rest;
}

/**
 * Aplica o gesto no quadro `frame` (o cursor) com `count` = timelineFrameCount. Devolve o MESMO objeto quando nada muda. Nunca recebe nem
 * devolve documento, StepAction ou seleção: nada do onion é passo de Desfazer nem vai no arquivo.
 */
export function applyOnionAction(state: OnionState, action: OnionAction, frame: number, count: number): OnionState {
  if (action.kind === 'menu' && action.item === 'Always Show Markers') return { ...state, alwaysShowMarkers: !state.alwaysShowMarkers };
  const next =
    action.kind === 'button'
      ? toggleOnionMode(state.onion, action.button)
      : action.kind === 'menu'
        ? onionMenuCommand(state.onion, action.item as Exclude<OnionMenuItem, 'Always Show Markers'>, frame, count)
        : action.kind === 'editMultiple'
          ? toggleEditMultiple(state.onion)
          : dragOnionMarker(action.base, action.marker, action.to, frame, count);
  return sameOnion(next, state.onion) ? state : { ...state, onion: next };
}

/** New, Open, Open Recent e Close: o onion volta a DEFAULT_ONION e Always Show Markers fica. */
export function onionForNewDocument(state: OnionState): OnionState {
  return sameOnion(state.onion, DEFAULT_ONION) ? state : { ...state, onion: DEFAULT_ONION };
}
