// A vista da Timeline: tamanho dos quadros e altura das linhas do menu do painel, Tinted Frames, Center Frame, a largura da coluna das
// camadas (a alça da barra de baixo) e a posição das miniaturas do Preview. Comportamento como o original.
//). Código puro; os quadros são índices a partir de 0 (o original mostra +1).

import { isBlankKeyframe, type SymbolType, type Timeline } from './document';
import type { Box } from './geometry';
import { isFolder } from './layers';

export type FrameSize = 'tiny' | 'small' | 'normal' | 'medium' | 'large' | 'preview' | 'previewInContext';

/** Na ordem do menu, com o rótulo do original e a largura da célula em px (tlx-cases ac5.sizesPxPerFrame). */
export const FRAME_SIZES: readonly { readonly size: FrameSize; readonly label: string; readonly px: number }[] = [
  { size: 'tiny', label: 'Tiny', px: 4 },
  { size: 'small', label: 'Small', px: 6 },
  { size: 'normal', label: 'Normal', px: 8 },
  { size: 'medium', label: 'Medium', px: 16 },
  { size: 'large', label: 'Large', px: 24 },
  { size: 'preview', label: 'Preview', px: 40 },
  { size: 'previewInContext', label: 'Preview in Context', px: 40 },
];

export const isPreviewSize = (size: FrameSize): boolean => size === 'preview' || size === 'previewInContext';

/** O estado do programa, só na memória (volta ao padrão ao abrir o Flush): vale para todos os documentos. Short é do documento aberto. */
export interface TimelineView {
  readonly size: FrameSize;
  readonly tinted: boolean;
}
export const DEFAULT_TIMELINE_VIEW: TimelineView = { size: 'normal', tinted: true };

/** Largura da célula: a da Timeline de um Button é de 36 px em todos os tamanhos (não como o original); senão a do tamanho. */
export function frameCellWidth(size: FrameSize, symbolType: SymbolType | null): number {
  return symbolType === 'button' ? 36 : FRAME_SIZES.find((s) => s.size === size)!.px;
}

/** Altura de uma linha de 100%, com o separador de 1 px: 40 nos Preview, 15 com Short (cinza e sem efeito nos Preview), 18 no resto. */
export function timelineRowPx(size: FrameSize, short: boolean): number {
  if (isPreviewSize(size)) return 40;
  return short ? 15 : 18;
}

/**
 * Center Frame: o primeiro quadro visível (índice) que põe o quadro atual na coluna do pixel do meio da área dos quadros, sem passar do quadro 1
 * (tlx ac1: 1106 px de área = 69 quadros antes do atual, 806 px = 50; sem limite pela direita). Só 8 px por quadro foi medido.
 */
export function centerFrameFirst(current: number, areaPx: number, cellPx: number): number {
  return Math.max(0, current - Math.floor(areaPx / (2 * cellPx)));
}

/** Quantos quadros a grade desenha: 240 de sempre, a linha do tempo inteira, e o que a vista rolada precisa (o Center Frame mostra além do fim). */
export function timelineGridFrames(frameCount: number, first: number, areaPx: number, cellPx: number): number {
  return Math.max(240, frameCount, first + Math.ceil(areaPx / cellPx));
}

/** A coluna das camadas, com a divisória de 1 px: 176 de fábrica; no original, divisória de 102 (coluna de 95) até sobrarem 10 px de quadros. */
export const LAYER_COLUMN_PX = { default: 176, min: 96, minFramesPx: 10 } as const;
const VSCROLL_PX = 13;

/** O arraste da alça: preso entre o mínimo e o que deixa 10 px de quadros antes da rolagem vertical (`bodyWidth` = o corpo do painel). */
export function clampLayerColumn(px: number, bodyWidth: number): number {
  const max = Math.max(LAYER_COLUMN_PX.min, bodyWidth - VSCROLL_PX - LAYER_COLUMN_PX.minFramesPx);
  return Math.max(LAYER_COLUMN_PX.min, Math.min(Math.round(px), max));
}

/** userData/timeline.json: a largura da coluna das camadas é do programa e volta igual ao reabrir. */
export interface TimelinePrefs {
  readonly layerColumnPx: number;
}
export const DEFAULT_TIMELINE_PREFS: TimelinePrefs = { layerColumnPx: LAYER_COLUMN_PX.default };

/** O texto do arquivo; ausente, inválido ou de outra versão = o padrão; o número é arredondado e tem o mínimo. */
export function parseTimelinePrefs(text: string | null): TimelinePrefs {
  if (!text) return DEFAULT_TIMELINE_PREFS;
  try {
    const data = JSON.parse(text) as { version?: unknown; layerColumnPx?: unknown };
    if (data.version !== 1 || typeof data.layerColumnPx !== 'number' || !Number.isFinite(data.layerColumnPx)) return DEFAULT_TIMELINE_PREFS;
    return { layerColumnPx: Math.max(LAYER_COLUMN_PX.min, Math.round(data.layerColumnPx)) };
  } catch {
    return DEFAULT_TIMELINE_PREFS;
  }
}
export const serializeTimelinePrefs = (p: TimelinePrefs): string => JSON.stringify({ version: 1, layerColumnPx: p.layerColumnPx });

// ---- O menu do painel ----

/** As marcas do menu (o tamanho escolhido, Short e Tinted Frames ligados) e o que fica cinza (Short nos dois Preview). */
export function timelineMenuMarks(view: TimelineView, short: boolean): { checked: ReadonlySet<string>; disabled: ReadonlySet<string> } {
  const checked = new Set<string>([FRAME_SIZES.find((s) => s.size === view.size)!.label]);
  if (short) checked.add('Short');
  if (view.tinted) checked.add('Tinted Frames');
  return { checked, disabled: new Set(isPreviewSize(view.size) ? ['Short'] : []) };
}

/** O item escolhido: o estado novo; null para Help (inerte), Short nos Preview (cinza) e o que não é do estado (Close e Close Group ficam no DockArea). */
export function pickTimelineMenu(view: TimelineView, short: boolean, label: string): { view: TimelineView; short: boolean } | null {
  const size = FRAME_SIZES.find((s) => s.label === label);
  if (size) return { view: { ...view, size: size.size }, short };
  if (label === 'Tinted Frames') return { view: { ...view, tinted: !view.tinted }, short };
  if (label === 'Short') return isPreviewSize(view.size) ? null : { view, short: !short };
  return null;
}

// ---- Preview e Preview in Context ----

/** Os keyframes de uma linha que ganham miniatura: os começos dos keyframes com conteúdo de uma camada que não é pasta (vazio e quadros comuns não). */
export function previewKeyframes(t: Timeline, index: number): number[] {
  const l = t.layers[index];
  if (!l || isFolder(l)) return [];
  return l.keyframes.filter((k) => !isBlankKeyframe(k)).map((k) => k.start);
}

/** Onde a miniatura cai na célula (px da célula = scale·x + tx, scale·y + ty): `clip` = o palco no Preview in Context (cortado nele), null no Preview. */
export interface ThumbnailPlacement {
  readonly scale: number;
  readonly tx: number;
  readonly ty: number;
  readonly clip: Box | null;
}

/**
 * Preview: o conteúdo inteiro cabe na célula, proporção mantida e centrado; Preview in Context: o palco inteiro cabe e o conteúdo fica no lugar,
 * cortado no palco. Uma caixa de largura ou altura 0 (uma reta) usa só a outra dimensão. null sem conteúdo (keyframe vazio: sem miniatura).
 */
export function thumbnailPlacement(
  mode: 'preview' | 'previewInContext',
  content: Box | null,
  stage: { readonly width: number; readonly height: number },
  cell: { readonly width: number; readonly height: number },
): ThumbnailPlacement | null {
  if (!content) return null;
  const box: Box = mode === 'preview' ? content : { minX: 0, minY: 0, maxX: stage.width, maxY: stage.height };
  const w = box.maxX - box.minX;
  const h = box.maxY - box.minY;
  const scale = Math.min(w > 0 ? cell.width / w : Infinity, h > 0 ? cell.height / h : Infinity);
  const k = Number.isFinite(scale) ? scale : 1;
  return {
    scale: k,
    tx: (cell.width - w * k) / 2 - box.minX * k,
    ty: (cell.height - h * k) / 2 - box.minY * k,
    clip: mode === 'preview' ? null : box,
  };
}
