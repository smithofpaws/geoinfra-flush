// O quadro atual e o tempo da barra de baixo da Timeline: texto clicável e arrastável. Comportamento como o original
//. Código puro; os índices de quadro são a partir de 0 (o original mostra +1).

import { parseFrameRateText } from './documentProperties';
import type { FramesStageState } from './frames';
import { rulerPress } from './playback';

/** Até esta distância (px) o arraste do quadro e do tempo não muda nada (o soltar vira clique). */
export const BAR_DRAG_DEAD_PX = 3;

const clampFrame = (frame: number, frameCount: number): number => Math.max(0, Math.min(frame, Math.max(1, frameCount) - 1));

/** Texto do campo do quadro → índice: o número do começo (como o atof), truncado, preso a 1..fim da linha do tempo; o que não é número vale 1. */
export function parseFrameField(text: string, frameCount: number): number {
  const n = parseFrameRateText(text);
  return clampFrame(n === null ? 0 : Math.trunc(n) - 1, frameCount);
}

/** Texto do campo do tempo (s) → índice: round(t·fps) preso ao primeiro e último quadro; o que não é número vale o quadro 1. */
export function parseTimeField(text: string, fps: number, frameCount: number): number {
  const n = parseFrameRateText(text);
  return clampFrame(n === null ? 0 : Math.round(n * fps), frameCount);
}

/** O campo do tempo ao abrir: frame/fps com 4 casas ("2.0417" no quadro 50 a 24 fps). */
export const formatTimeField = (frame: number, fps: number): string => (frame / fps).toFixed(4);

const insideDeadZone = (dx: number, dy: number): boolean => Math.hypot(dx, dy) <= BAR_DRAG_DEAD_PX;

/** Arraste do quadro: null dentro da zona morta; senão início + round(dx − dy) (direita e cima sobem), preso ao primeiro e último quadro. */
export function scrubFrameField(start: number, dx: number, dy: number, frameCount: number): number | null {
  if (insideDeadZone(dx, dy)) return null;
  return clampFrame(start + Math.round(dx - dy), frameCount);
}

/** Arraste do tempo: null na zona morta; senão o tempo do início anda um segundo por pixel além da zona morta, d = dx − dy, e vai ao quadro mais perto. */
export function scrubTimeField(start: number, dx: number, dy: number, fps: number, frameCount: number): number | null {
  if (insideDeadZone(dx, dy)) return null;
  const d = dx - dy;
  const seconds = start / fps + Math.sign(d) * Math.max(0, Math.abs(d) - BAR_DRAG_DEAD_PX);
  return clampFrame(Math.round(seconds * fps), frameCount);
}

/** Ir ao quadro pela barra: o clique da régua (cursor ao quadro, células e seleção do palco soltas); null se já é o quadro atual (nada muda). */
export function goToFrame(state: FramesStageState, frame: number): FramesStageState | null {
  return frame === state.frame ? null : rulerPress(state, frame).state;
}
