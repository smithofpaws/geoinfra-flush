// Shape hints: os marcadores a..z de um Shape Tween no keyframe de partida e no de chegada, os comandos Add Shape Hint, Remove Hint e Remove All
// Hints, o arraste, a cor de cada marcador e a visibilidade. Puro e imutável; a correspondência que usa os hints está em
// shapeTween.ts (hintedCut). Os pontos de cada hint são ponto absoluto do palco, na grade de twips.

import { keyframeAt, type FrameContent, type Keyframe, type Layer, type ShapeHint, type Timeline } from './document';
import { releaseForFrames, type FramesResult, type FramesStageState } from './frames';
import { distanceToSegment, quantize, segmentBounds, type Point } from './geometry';
import type { StepAction } from './historyPanel';
import type { Shape } from './shape';
import { HINT_CONTOUR_TOLERANCE, tweenSources, tweenState } from './shapeTween';
import { snapTargets, snapToTargets } from './snap';

export const MAX_SHAPE_HINTS = 26;
/** A letra do hint `index` (0 = 'a'). */
export const hintLetter = (index: number): string => String.fromCharCode(97 + index);

export type HintRole = 'start' | 'end';
export type HintColor = 'invalid' | 'start' | 'end';
/** Cores do palco (não da interface; precedente GROUP_HIGHLIGHT_COLOR em group.ts). */
export const SHAPE_HINT_COLORS: Readonly<Record<HintColor, string>> = { invalid: '#ff0000', start: '#ffff00', end: '#00ff00' };
export const HINT_OUTLINE_COLOR = '#000000';
/** Diâmetro do marcador em px de tela (contorno incluso) e o raio do toque. */
export const HINT_MARKER_SIZE = 13;
export const HINT_HIT_RADIUS = 6.5;

/** Onde os hints da camada valem no quadro: `key` = índice do keyframe de partida de um Shape Tween que funciona (tweenState 'shape'). */
export interface HintSite {
  readonly key: number;
  readonly role: HintRole;
}

/** Partida se `frame` é o 1º quadro do keyframe de partida; chegada se é o 1º quadro do keyframe seguinte; partida vence; senão null. */
export function hintSite(layer: Layer | undefined, frame: number): HintSite | null {
  const k = layer && keyframeAt(layer, frame);
  if (!layer || !k || frame !== k.start) return null;
  const at = layer.keyframes.indexOf(k);
  if (k.tween === 'shape' && tweenState(layer, at) === 'shape') return { key: at, role: 'start' };
  if (at > 0 && layer.keyframes[at - 1]!.tween === 'shape' && tweenState(layer, at - 1) === 'shape') return { key: at - 1, role: 'end' };
  return null;
}

/** Modify > Shape > Add Shape Hint e Remove All Hints (e Ctrl+Shift+H): só no keyframe de partida, fora da edição no lugar de grupo. */
export const hintCommandsEnabled = (layer: Layer | undefined, frame: number, inGroupEdit: boolean): boolean => !inGroupEdit && hintSite(layer, frame)?.role === 'start';

export type HintMenuItem = 'Add Hint' | 'Remove Hint' | 'Remove All Hints' | 'Show Hints';
export const HINT_CONTEXT_MENU: readonly (HintMenuItem | 'separator')[] = ['Add Hint', 'Remove Hint', 'Remove All Hints', 'separator', 'Show Hints'];
/** Os habilitados: os quatro na partida, só Show Hints na chegada. */
export const hintContextEnabled = (site: HintSite): ReadonlySet<HintMenuItem> =>
  new Set<HintMenuItem>(site.role === 'start' ? ['Add Hint', 'Remove Hint', 'Remove All Hints', 'Show Hints'] : ['Show Hints']);

const edgesOf = (sources: readonly Shape[]): Shape['edges'] => sources.flatMap((s) => s.edges);

/** O ponto em que o Add põe o marcador: o centro da caixa das arestas da fonte do tween (sem traço), na grade de twips. */
export function hintBoxCenter(content: FrameContent): Point {
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const e of edgesOf(tweenSources(content))) {
    const b = segmentBounds(e.seg);
    [minX, minY, maxX, maxY] = [Math.min(minX, b.minX), Math.min(minY, b.minY), Math.max(maxX, b.maxX), Math.max(maxY, b.maxY)];
  }
  return Number.isFinite(minX) ? quantize([(minX + maxX) / 2, (minY + maxY) / 2]) : [0, 0];
}

/** O ponto está sobre alguma aresta das fontes (a ≤ HINT_CONTOUR_TOLERANCE). */
export const hintOnContour = (sources: readonly Shape[], p: Point): boolean => edgesOf(sources).some((e) => distanceToSegment(e.seg, p) <= HINT_CONTOUR_TOLERANCE + 1e-9);

export interface HintMarker {
  readonly index: number;
  readonly letter: string;
  readonly at: Point;
  readonly color: HintColor;
}

/**
 * Os marcadores da camada no quadro, na ordem das letras (o último por cima), ou [] fora de um HintSite. `moving` desenha o hint `index` no ponto `to`
 * (o arraste ao vivo), com a cor que teria ali.
 */
export function hintMarkers(layer: Layer, frame: number, moving?: { readonly index: number; readonly to: Point }): HintMarker[] {
  const site = hintSite(layer, frame);
  if (!site) return [];
  const [from, to] = [layer.keyframes[site.key]!, layer.keyframes[site.key + 1]!];
  const [fromSources, toSources] = [tweenSources(from), tweenSources(to)];
  return (from.hints ?? []).map((h, index) => {
    const [start, end] = [moving?.index === index && site.role === 'start' ? moving.to : h.start, moving?.index === index && site.role === 'end' ? moving.to : h.end];
    const valid = hintOnContour(fromSources, start) && hintOnContour(toSources, end);
    return { index, letter: hintLetter(index), at: site.role === 'start' ? start : end, color: valid ? site.role : 'invalid' };
  });
}

/** O marcador de cima (maior índice) a até `radius` (unidades do palco: HINT_HIT_RADIUS / zoom) de `p`; null se nenhum. */
export function hintAt(markers: readonly HintMarker[], p: Point, radius: number): number | null {
  for (let i = markers.length - 1; i >= 0; i--) {
    const m = markers[i]!;
    if (Math.hypot(m.at[0] - p[0], m.at[1] - p[1]) <= radius) return m.index;
  }
  return null;
}

/** Onde o marcador solto em `p` fica: o snap sobre o conteúdo do keyframe com `radius` (null = Snap desligado), na grade de twips. */
export function hintDropPoint(content: FrameContent, p: Point, radius: number | null): Point {
  if (radius === null) return quantize(p);
  return quantize(snapToTargets(snapTargets([content]), p, radius).point);
}

export type HintVisibilityEvent = 'add' | 'toggle' | 'toolChange' | 'selectShape';
/** Show Shape Hints depois do evento: add liga, toggle inverte, troca de ferramenta e clique na forma com a Selection desligam. */
export function hintVisibility(shown: boolean, event: HintVisibilityEvent): boolean {
  return event === 'add' ? true : event === 'toggle' ? !shown : false;
}

// ---- Comandos sobre a Timeline ----

/** A timeline com o keyframe `key` da camada trocado; `hints` vazio tira a chave (nunca `[]`). */
function withKeyframeHints(t: Timeline, layer: number, key: number, hints: readonly ShapeHint[]): Timeline {
  return {
    ...t,
    layers: t.layers.map((l, i) =>
      i !== layer
        ? l
        : {
            ...l,
            keyframes: l.keyframes.map((k, j): Keyframe => {
              if (j !== key) return k;
              const { hints: _old, ...bare } = k;
              return hints.length > 0 ? { ...bare, hints } : bare;
            }),
          },
    ),
  };
}

const sitedLayer = (t: Timeline, layer: number, frame: number): { l: Layer; site: HintSite } | null => {
  const l = t.layers[layer];
  const site = hintSite(l, frame);
  return l && site ? { l, site } : null;
};

/** Add Shape Hint: o próximo marcador, no centro da caixa da forma de cada keyframe; 'full' no 27º; null fora do keyframe de partida. */
export function addShapeHint(t: Timeline, layer: number, frame: number): { timeline: Timeline; index: number } | 'full' | null {
  const at = sitedLayer(t, layer, frame);
  if (!at || at.site.role !== 'start') return null;
  const key = at.l.keyframes[at.site.key]!;
  const hints = key.hints ?? [];
  if (hints.length >= MAX_SHAPE_HINTS) return 'full';
  const next: ShapeHint = { start: hintBoxCenter(key), end: hintBoxCenter(at.l.keyframes[at.site.key + 1]!) };
  return { timeline: withKeyframeHints(t, layer, at.site.key, [...hints, next]), index: hints.length };
}

/** Move o ponto do hint `index` que o quadro mostra (partida ou chegada) para `to` (na grade de twips); null se o ponto não muda. */
export function moveShapeHint(t: Timeline, layer: number, frame: number, index: number, to: Point): Timeline | null {
  const at = sitedLayer(t, layer, frame);
  const hints = at && at.l.keyframes[at.site.key]!.hints;
  const hint = hints?.[index];
  if (!at || !hints || !hint) return null;
  const p = quantize(to);
  const old = hint[at.site.role];
  if (old[0] === p[0] && old[1] === p[1]) return null;
  return withKeyframeHints(t, layer, at.site.key, hints.map((h, i): ShapeHint => (i === index ? { ...h, [at.site.role]: p } : h)));
}

/** Tira o par `index` dos dois keyframes; as letras seguintes descem. */
export function removeShapeHint(t: Timeline, layer: number, frame: number, index: number): Timeline | null {
  const at = sitedLayer(t, layer, frame);
  const hints = at && at.l.keyframes[at.site.key]!.hints;
  if (!at || !hints?.[index]) return null;
  return withKeyframeHints(t, layer, at.site.key, hints.filter((_, i) => i !== index));
}

/** Remove All Hints: null sem hints ou fora do keyframe de partida. */
export function removeAllShapeHints(t: Timeline, layer: number, frame: number): Timeline | null {
  const at = sitedLayer(t, layer, frame);
  if (!at || at.site.role !== 'start' || !at.l.keyframes[at.site.key]!.hints?.length) return null;
  return withKeyframeHints(t, layer, at.site.key, []);
}

export type HintCommand =
  | { readonly kind: 'add' }
  | { readonly kind: 'move'; readonly index: number; readonly to: Point }
  | { readonly kind: 'remove'; readonly index: number }
  | { readonly kind: 'removeAll' };

/**
 * No molde de planTweenCommand: solta o palco (releaseForFrames), roda o comando na camada atual e no quadro do estado e devolve o resultado com
 * `stage: 'keep'`, células e cursor iguais. `action` null = sem passo (o Add: o original não grava); 'full' = o 27º (o App abre o aviso); null = nada muda.
 */
export function planHintCommand(
  state: FramesStageState,
  command: HintCommand,
): { readonly action: StepAction | null; readonly released: FramesStageState; readonly result: FramesResult } | 'full' | null {
  const released = releaseForFrames(state);
  const [t, layer, frame] = [released.doc.timelines[0]!, released.layers.current, released.frame];
  const done = (timeline: Timeline | null, action: StepAction | null) =>
    timeline ? { action, released, result: { timeline, cells: released.cells, frame, stage: 'keep' as const } } : null;
  switch (command.kind) {
    case 'add': {
      const made = addShapeHint(t, layer, frame);
      return made === 'full' ? 'full' : done(made?.timeline ?? null, null);
    }
    case 'move':
      return done(moveShapeHint(t, layer, frame, command.index, command.to), 'hint.move');
    case 'remove':
      return done(removeShapeHint(t, layer, frame, command.index), 'hint.remove');
    case 'removeAll':
      return done(removeAllShapeHints(t, layer, frame), 'hint.removeAll');
  }
}

/** O hint gravado direto num keyframe (testes, compare): os pontos já em px; [] tira. Sem conferir o contorno. */
export function setKeyframeHints(t: Timeline, layer: number, frame: number, hints: readonly ShapeHint[]): Timeline {
  const l = t.layers[layer];
  const k = l && keyframeAt(l, frame);
  return l && k ? withKeyframeHints(t, layer, l.keyframes.indexOf(k), hints) : t;
}
