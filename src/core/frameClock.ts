// O relógio dos quadros: quantos períodos de 1000/fps ms passaram desde um instante. Mora à parte do playback.ts (que o reexporta) para a página do Export HTML Canvas contar os tiques
// sem levar junto o módulo da reprodução do editor. Puro.

/**
 * Quantos períodos de 1000/fps ms cabem de `startedAt` a `now`; 0 antes de `startedAt`. É a conta do playbackFrameAt, num lugar só (a página do Export HTML Canvas conta os tiques por ela).
 * 1e-9: o limite exato (3 fps: 1000 ms = 3 quadros) não se perde no arredondamento do ponto flutuante.
 */
export function elapsedFrames(startedAt: number, now: number, fps: number): number {
  return Math.max(0, Math.floor(((now - startedAt) * fps) / 1000 + 1e-9));
}
