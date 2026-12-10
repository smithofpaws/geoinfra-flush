// A cena que um roteiro de os roteiro de ações*.json monta com o (`steps`), refeita com as funções do core. Os testes que comparam
// com o original montam a cena daqui. Puro: só core.

import { createDocument, drawOnLayer, frameContentAt, setFrameContent, type Doc, type FrameLabelType, type Timeline } from './document';
import { drawObjectOnLayer } from './drawingObject';
import { setKeyframeLabel } from './frameClipboard';
import { insertFrames, insertKeyframeAt, removeFrames } from './frames';
import { classicStepOptions, setClassicTween, setKeyframeTween } from './tweenFrames';
import type { Point } from './geometry';
import { frameSelectionOf, groupSelection, placeFrameSelection, selectAllContent } from './group';
import { insertLayer, singleLayer, type LayerSelection } from './layers';
import { lift, marqueeSelect, partsAt } from './selection';
import { gridMatrix } from './fixedMatrix';
import type { Gradient, GradientOverflow } from './gradient';
import { gradientFill, lineShape, ovalShape, rectangleShape, withStrokePaint, type Fill, type Stroke } from './shape';

/** O gradiente de um roteiro (`toolbar.fill` e os passos): tipo, cores, posições, Linear RGB, Overflow e a matriz em px (ausente = identidade). */
export interface GradientSpec {
  type: 'linear' | 'radial';
  colors: string[];
  pos: number[];
  linearRGB: boolean;
  overflow?: 'Extend' | 'Reflect' | 'Repeat';
  /** O focalPoint do radial (-255 a 255); ausente ou 0 = sem foco. */
  focal?: number;
  matrix?: [number, number, number, number, number, number];
}

export const isGradientSpec = (v: unknown): v is GradientSpec => typeof v === 'object' && v !== null && !Array.isArray(v) && 'colors' in v;

export function gradientFromSpec(spec: GradientSpec): Gradient {
  const m = spec.matrix ?? [1, 0, 0, 1, 0, 0];
  return {
    kind: spec.type,
    stops: spec.colors.map((color, i) => ({ color, position: spec.pos[i]! })),
    overflow: (spec.overflow ?? 'Extend').toLowerCase() as GradientOverflow,
    linearRGB: spec.linearRGB,
    ...(spec.focal ? { focalPoint: spec.focal } : {}),
    matrix: gridMatrix({ a: m[0], b: m[1], c: m[2], d: m[3], tx: m[4], ty: m[5] }),
  };
}

const paintOf = (v: unknown): Fill | null => (isGradientSpec(v) ? gradientFill(gradientFromSpec(v)) : v ? { color: v as string } : null);
export const strokeOf = (v: unknown, thickness: number): Stroke | null => {
  const paint = paintOf(v);
  return paint ? withStrokePaint({ color: paint.color, thickness }, paint) : null;
};

/** Um passo da montagem de cena: ['rect', [l,t,r,b], fill, stroke, espessura?] (traço 1 se não vier), ['oval', ...], ['line', [[x1,y1],[x2,y2]], null, cor, espessura?], ['background', cor], ['click', p], ['selectall'], ['selectrect', [l,t,r,b]], ['group'],
 *  ['deselect'], ['on'], ['off'], ['layer'], ['frame', n], ['insertFrames', n, at], ['keyframe', at], ['insertKeyframe', at], ['removeFrames', a, b],
 *  ['currentLayer', i], ['lock', i], ['hide', i], ['folder', n, name?], ['fps', n], ['label', n, texto, tipo?] (o rótulo do keyframe do quadro n da camada atual). */
export type FrameSceneStep = unknown[];
export interface FrameScene {
  doc: Doc;
  layers: LayerSelection;
  frame: number;
}

const tOf = (doc: Doc): Timeline => doc.timelines[0]!;
const withT = (doc: Doc, t: Timeline): Doc => ({ ...doc, timelines: [t] });
/** [camada, primeiro, fim exclusivo] como células. */
const cellsOf = (t: Timeline, layer: number, start: number, end: number) => ({ rows: { [t.layers[layer]!.id]: [{ start, end }] }, anchor: null, origin: 'timeline' as const });

/**
 * A cena dos passos, como o original a monta. 'fps' põe doc.frameRate; 'selectrect' seleciona com marqueeSelect na camada atual (o 'group' seguinte
 * agrupa essa seleção).
 */
export function buildFrameScene(steps: readonly FrameSceneStep[]): FrameScene {
  let doc = createDocument();
  let layers = singleLayer(0);
  let frame = 0;
  let objectDrawing = false;
  let selection: ReturnType<typeof placeFrameSelection> | null = null;
  const cur = () => layers.current;
  for (const s of steps) {
    const kind = s[0];
    if (kind === 'line') {
      const [a, b] = s[1] as Point[];
      const shape = lineShape(a!, b!, { color: s[3] as string, thickness: (s[4] as number | undefined) ?? 1 });
      if (objectDrawing) doc = drawObjectOnLayer(doc, cur(), frame, shape)!.doc;
      else doc = drawOnLayer(doc, cur(), frame, shape);
      selection = null;
    } else if (kind === 'rect' || kind === 'oval') {
      const [left, top, right, bottom] = s[1] as number[];
      const rect = { left: left!, top: top!, right: right!, bottom: bottom! };
      const shape = (kind === 'rect' ? rectangleShape : ovalShape)(rect, paintOf(s[2]), strokeOf(s[3], (s[4] as number | undefined) ?? 1));
      if (objectDrawing) doc = drawObjectOnLayer(doc, cur(), frame, shape)!.doc;
      else doc = drawOnLayer(doc, cur(), frame, shape);
      selection = null;
    } else if (kind === 'click') {
      const p = s[1] as Point;
      const content = frameContentAt(doc, cur(), frame)!;
      const part = partsAt(content.shape, p, 3, false);
      selection = part ? placeFrameSelection({ layer: cur(), frame }, { lifted: lift(content.shape, part), groups: [] }) : null;
    } else if (kind === 'selectall') {
      const all = selectAllContent(frameContentAt(doc, cur(), frame)!);
      selection = all && placeFrameSelection({ layer: cur(), frame }, all);
    } else if (kind === 'selectrect') {
      const [left, top, right, bottom] = s[1] as number[];
      const content = frameContentAt(doc, cur(), frame)!;
      selection = placeFrameSelection({ layer: cur(), frame }, { lifted: marqueeSelect(content.shape, { left: left!, top: top!, right: right!, bottom: bottom! }), groups: [] });
    } else if (kind === 'group') {
      const content = frameContentAt(doc, cur(), frame)!;
      const edit = groupSelection(content, selection && frameSelectionOf(selection));
      if (edit) doc = setFrameContent(doc, cur(), frame, edit.content);
      selection = null;
    } else if (kind === 'deselect') selection = null;
    else if (kind === 'on') objectDrawing = true;
    else if (kind === 'off') objectDrawing = false;
    else if (kind === 'background') doc = { ...doc, backgroundColor: s[1] as string };
    else if (kind === 'fps') doc = { ...doc, frameRate: s[1] as number };
    else if (kind === 'layer') {
      const edit = insertLayer(tOf(doc), layers, 'normal');
      doc = withT(doc, edit.timeline);
      layers = edit.layers;
    } else if (kind === 'frame') frame = (s[1] as number) - 1;
    else if (kind === 'insertFrames') {
      const [n, at] = [s[1] as number, (s[2] as number) - 1];
      const r = insertFrames(tOf(doc), cellsOf(tOf(doc), cur(), at, at + n), at);
      if (r) doc = withT(doc, r.timeline);
    } else if (kind === 'keyframe' || kind === 'insertKeyframe') {
      const at = (s[1] as number) - 1;
      // A API cria o keyframe exatamente em `at` (vazio ou com a cópia); duas células fazem o comando agir só no quadro do cursor.
      const r = insertKeyframeAt(tOf(doc), cellsOf(tOf(doc), cur(), at, at + 2), at, cur(), kind === 'keyframe');
      if (r) doc = withT(doc, r.timeline);
      frame = at;
    } else if (kind === 'removeFrames') {
      const r = removeFrames(tOf(doc), cellsOf(tOf(doc), cur(), (s[1] as number) - 1, s[2] as number), 0);
      if (r) doc = withT(doc, r.timeline);
    } else if (kind === 'label') {
      doc = withT(doc, setKeyframeLabel(tOf(doc), cur(), (s[1] as number) - 1, { name: s[2] as string, type: (s[3] as FrameLabelType | undefined) ?? 'name' }));
    } else if (kind === 'tween') {
      // ['tween', n, ease?, blend?]: Shape Tween no trecho que contém o quadro n da camada atual; o cursor não muda.
      doc = withT(doc, setKeyframeTween(tOf(doc), cur(), (s[1] as number) - 1, { ease: (s[2] as number | undefined) ?? 0, blend: (s[3] as 'distributive' | 'angular' | undefined) ?? 'distributive' }));
    } else if (kind === 'ctween') {
      // ['ctween', n, opções?]: Classic Tween (com a conversão em "Tween N") no trecho que contém o quadro n da camada atual; o cursor não muda.
      doc = setClassicTween(doc, cur(), (s[1] as number) - 1, classicStepOptions(s[2] as Parameters<typeof classicStepOptions>[0]));
    } else if (kind === 'currentLayer') layers = singleLayer(s[1] as number);
    else if (kind === 'lock' || kind === 'hide') {
      const t = tOf(doc);
      doc = withT(doc, { ...t, layers: t.layers.map((l, i) => (i === s[1] ? (kind === 'lock' ? { ...l, locked: true } : { ...l, visible: false }) : l)) });
    } else if (kind === 'folder') {
      const made = insertFolderAbove(tOf(doc), layers.current, s[1] as number, s[2] as string | undefined);
      doc = withT(doc, made.timeline);
      layers = made.layers;
    }
  }
  return { doc, layers, frame };
}

/**
 * Uma pasta acima da camada `at` com as `n` linhas logo abaixo dela (cada uma com as filhas) dentro; vira a atual (['folder', n, nome] dos
 * casos, como o original).
 */
export function insertFolderAbove(t: Timeline, at: number, n: number, name?: string): { timeline: Timeline; layers: LayerSelection } {
  const edit = insertLayer(t, singleLayer(at), 'folder')!;
  let { layers: list } = edit.timeline;
  const folder = { ...list[at]!, ...(name ? { name } : {}) };
  const inside = new Set<number>();
  let index = at + 1;
  for (let k = 0; k < n && index < list.length; k++) {
    inside.add(index);
    const here = list[index]!;
    index++;
    // As filhas de uma pasta que entra vêm junto.
    if (here.layerType === 'folder') while (index < list.length && list[index]!.parentId !== null && isInsideFolder(list, index, here.id)) index++;
  }
  list = list.map((l, i) => (i === at ? folder : inside.has(i) ? { ...l, parentId: folder.id } : l));
  return { timeline: { ...edit.timeline, layers: list }, layers: singleLayer(at) };
}

/** A linha `index` é descendente da pasta `folderId` (sobe pelos pais). */
export function isInsideFolder(list: readonly { id: string; parentId: string | null }[], index: number, folderId: string): boolean {
  let parent = list[index]!.parentId;
  while (parent !== null) {
    if (parent === folderId) return true;
    parent = list.find((l) => l.id === parent)?.parentId ?? null;
  }
  return false;
}
