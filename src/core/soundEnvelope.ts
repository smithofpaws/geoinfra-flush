// O volume e o trecho de um som no keyframe: os pontos de cada Effect, o Effect que um conjunto de pontos é, o trecho entre In e Out e o ganho
// por posição. Posições em amostras de 44,1 kHz contadas do In, níveis de 0 a SOUND_LEVEL_FULL, como o original. Puro e imutável.
import { SOUND_LEVEL_FULL, type FrameSound, type SoundEffect, type SoundEnvelopePoint, type SoundItem } from './document';
import { SOUND_RATE_HZ, soundSeconds } from './sound';

/** As posições do envelope, do In e do Out contam nesta taxa, qualquer que seja a do arquivo. */
export const ENVELOPE_HZ = 44100;
export const ENVELOPE_MAX_POINTS = 8;

/** A duração do som em ENVELOPE_HZ. */
export const soundEnvelopeEnd = (item: SoundItem): number => Math.round(soundSeconds(item) * ENVELOPE_HZ);

/** Os pontos que o original grava para o Effect num som que acaba em `end`; custom = `current`, ou um ponto a 100% se vazio. */
export function effectPoints(effect: SoundEffect, end: number, current: readonly SoundEnvelopePoint[]): readonly SoundEnvelopePoint[] {
  const F = SOUND_LEVEL_FULL;
  const p = (at: number, left: number, right: number): SoundEnvelopePoint => ({ at, left, right });
  switch (effect) {
    case 'none':
      return [p(0, F, F)];
    case 'left':
      return [p(0, F, 0)];
    case 'right':
      return [p(0, 0, F)];
    case 'fadeRight':
      return [p(0, F, 0), p(end, 0, F)];
    case 'fadeLeft':
      return [p(0, 0, F), p(end, F, 0)];
    case 'fadeIn':
      return [p(0, 0, 0), p(Math.floor(end / 4), F, F)];
    case 'fadeOut':
      return [p(Math.floor((3 * end) / 4), F, F), p(end, 0, 0)];
    case 'custom':
      return current.length > 0 ? current : [p(0, F, F)];
  }
}

const READY: readonly SoundEffect[] = ['none', 'left', 'right', 'fadeRight', 'fadeLeft', 'fadeIn', 'fadeOut'];

const samePoints = (a: readonly SoundEnvelopePoint[], b: readonly SoundEnvelopePoint[]): boolean =>
  a.length === b.length && a.every((p, i) => p.at === b[i]!.at && p.left === b[i]!.left && p.right === b[i]!.right);

/** O Effect cujos pontos, com o som inteiro (`end`), são exatamente estes; senão 'custom'. */
export function effectOfPoints(points: readonly SoundEnvelopePoint[], end: number): SoundEffect {
  return READY.find((e) => samePoints(points, effectPoints(e, end, []))) ?? 'custom';
}

/** O trecho e o volume de um som; ausente = o som inteiro a 100%. */
export interface SoundShape {
  readonly in: number;
  readonly out: number;
  readonly points: readonly SoundEnvelopePoint[];
}

/** null = nada a mudar no PCM (trecho inteiro e todo nível a 100%). */
export function soundShapeOf(item: SoundItem, sound: Pick<FrameSound, 'in' | 'out' | 'envelope'>): SoundShape | null {
  const end = soundEnvelopeEnd(item);
  const out = Math.min(sound.out, end);
  const flat = sound.envelope.every((p) => p.left === SOUND_LEVEL_FULL && p.right === SOUND_LEVEL_FULL);
  if (flat && sound.in <= 0 && out >= end) return null;
  // sort é estável: pontos na mesma posição (degrau) ficam na ordem do arquivo.
  return { in: sound.in, out, points: [...sound.envelope].sort((a, b) => a.at - b.at) };
}

/** O trecho em amostras do arquivo, [from, to); vazio (to <= from) = não toca. Sem `shape` = o arquivo inteiro. */
export function soundSection(item: SoundItem, shape: SoundShape | null | undefined): { readonly from: number; readonly to: number } {
  if (!shape) return { from: 0, to: item.sampleCount };
  const ratio = ENVELOPE_HZ / SOUND_RATE_HZ[item.rate];
  return { from: Math.max(0, Math.round(shape.in / ratio)), to: Math.min(item.sampleCount, Math.round(shape.out / ratio)) };
}

/** O ganho (1 = 100%) de cada canal em `count` posições a partir de `start`, de `step` em `step`. Os pontos vêm em ordem. */
export function envelopeGains(points: readonly SoundEnvelopePoint[], start: number, step: number, count: number): readonly [Float32Array, Float32Array] {
  const left = new Float32Array(count);
  const right = new Float32Array(count);
  if (points.length === 0) return [left.fill(1), right.fill(1)];
  let j = 0;
  for (let i = 0; i < count; i++) {
    const at = start + i * step;
    // O cursor só avança; em posições repetidas vale o último ponto.
    while (j + 1 < points.length && points[j + 1]!.at <= at) j++;
    const a = points[j]!;
    const b = points[j + 1];
    const t = b && at > a.at ? (at - a.at) / (b.at - a.at) : 0;
    left[i] = (a.left + ((b?.left ?? a.left) - a.left) * t) / SOUND_LEVEL_FULL;
    right[i] = (a.right + ((b?.right ?? a.right) - a.right) * t) / SOUND_LEVEL_FULL;
  }
  return [left, right];
}
