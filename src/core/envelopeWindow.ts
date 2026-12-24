// A janela do envelope de um som sem DOM: o rascunho que o OK grava, a vista (zoom, rolagem, unidade), o acerto do ponteiro, os gestos, a régua
// e as colunas da onda. Coordenadas em px dentro de uma faixa: x de 0 (posição mais à esquerda) a 438; y de 0 (100%) a 111 (0%). Medidas e
// regras como o original. Puro e imutável.
import { SOUND_LEVEL_FULL, SOUND_LOOP, type FrameSound, type SoundEffect, type SoundEnvelopePoint, type SoundItem } from './document';
import type { SoundEdit } from './frameSound';
import { soundChannels, SOUND_RATE_HZ } from './sound';
import { effectPoints, envelopeGains, ENVELOPE_HZ, ENVELOPE_MAX_POINTS, soundEnvelopeEnd } from './soundEnvelope';

export const ENVELOPE_LANE = { width: 438, height: 111 } as const;
export const ENVELOPE_ZOOM_SECONDS = [0.25, 0.5, 1, 2, 5, 10, 30, 60, 120] as const;
export type EnvelopeUnit = 'seconds' | 'frames';
export type EnvelopeChannel = 'left' | 'right';
export type EnvelopeEdge = 'in' | 'out';

/** O nível de zoom de um keyframe cuja janela nunca foi aberta. */
const DEFAULT_ZOOM = 2;
/** Alcance do ponteiro num ponto e numa alça, em px. */
const HIT_PX = 4;
/** O ponto sai solto a partir daqui: acima da linha de 100%, abaixo da de 0% e à direita da faixa. */
const REMOVE_PX = { up: 21, down: 20, right: 20 } as const;
/** O In para tantos px antes do Out, e o Out tantos depois do In. */
const IN_GAP_PX = 4;
const OUT_GAP_PX = 5;
/** As posições gravadas são de 32 bits. */
const MAX_POSITION = 0xffffffff;
/** A posição de um ponto conta do In e, somada a ele, também cabe nos 32 bits: a rolagem de um Loop vai além. */
const inRange = (at: number, from: number): number => Math.min(MAX_POSITION - from, Math.max(0, at));

/** O que o OK grava. Pontos contados do In. */
export interface EnvelopeDraft {
  readonly effect: SoundEffect;
  readonly points: readonly SoundEnvelopePoint[];
  readonly in: number;
  readonly out: number;
}

/** `scroll` em px do zoom atual. */
export interface EnvelopeView {
  readonly zoom: number;
  readonly scroll: number;
  readonly unit: EnvelopeUnit;
}

export function openEnvelope(sound: FrameSound, item: SoundItem, unit: EnvelopeUnit, effect?: SoundEffect): { readonly draft: EnvelopeDraft; readonly view: EnvelopeView } {
  const points = sound.envelope.length > 0 ? [...sound.envelope].sort((a, b) => a.at - b.at) : effectPoints('none', 0, []);
  return {
    draft: { effect: effect ?? sound.effect, points, in: sound.in, out: Math.min(sound.out, soundEnvelopeEnd(item)) },
    view: { zoom: sound.tail < ENVELOPE_ZOOM_SECONDS.length ? sound.tail : DEFAULT_ZOOM, scroll: 0, unit },
  };
}

export function samplesPerPixel(zoom: number): number {
  return Math.floor((ENVELOPE_HZ * ENVELOPE_ZOOM_SECONDS[zoom]!) / ENVELOPE_LANE.width);
}

export const envelopeLevelY = (level: number): number => (1 - level / SOUND_LEVEL_FULL) * ENVELOPE_LANE.height;

const levelAtY = (y: number): number => Math.round(SOUND_LEVEL_FULL * (1 - Math.min(ENVELOPE_LANE.height, Math.max(0, y)) / ENVELOPE_LANE.height));

/** O x de uma posição contada do começo do som. */
const xOf = (position: number, v: EnvelopeView): number => position / samplesPerPixel(v.zoom) - v.scroll;

export function hitEnvelopePoint(d: EnvelopeDraft, v: EnvelopeView, channel: EnvelopeChannel, x: number, y: number): number | null {
  let hit: number | null = null;
  let best = Infinity;
  d.points.forEach((p, i) => {
    const dx = Math.abs(xOf(d.in + p.at, v) - x);
    const dy = Math.abs(envelopeLevelY(p[channel]) - y);
    const distance = dx * dx + dy * dy;
    // Empate: o de índice maior, que é o desenhado por cima.
    if (dx <= HIT_PX && dy <= HIT_PX && distance <= best) {
      best = distance;
      hit = i;
    }
  });
  return hit;
}

/** Apertar na faixa: pega o ponto ou cria um. index null = nada (já há o máximo). */
export function pressEnvelopeLane(d: EnvelopeDraft, v: EnvelopeView, channel: EnvelopeChannel, x: number, y: number): { readonly draft: EnvelopeDraft; readonly index: number | null } {
  const hit = hitEnvelopePoint(d, v, channel, x, y);
  if (hit !== null) return { draft: d, index: hit };
  if (d.points.length >= ENVELOPE_MAX_POINTS) return { draft: d, index: null };
  const at = inRange((v.scroll + Math.round(x)) * samplesPerPixel(v.zoom) - d.in, d.in);
  const found = d.points.findIndex((p) => p.at >= at);
  const index = found < 0 ? d.points.length : found;
  // O outro canal fica no nível em que a linha já estava, no px mais próximo.
  const gains = envelopeGains(d.points, at, 1, 1);
  const kept = (gain: number): number => Math.round((Math.round(gain * ENVELOPE_LANE.height) / ENVELOPE_LANE.height) * SOUND_LEVEL_FULL);
  const level = levelAtY(y);
  const point = { at, left: channel === 'left' ? level : kept(gains[0][0]!), right: channel === 'right' ? level : kept(gains[1][0]!) };
  return { draft: { ...d, effect: 'custom', points: [...d.points.slice(0, index), point, ...d.points.slice(index)] }, index };
}

/** Arrastar, sempre a partir do rascunho do aperto: voltar para dentro antes de soltar traz o ponto de volta. */
export function dragEnvelopePoint(pressed: EnvelopeDraft, v: EnvelopeView, channel: EnvelopeChannel, index: number, x: number, y: number): EnvelopeDraft {
  const points = pressed.points;
  const out = y <= -REMOVE_PX.up || y >= ENVELOPE_LANE.height + REMOVE_PX.down || x >= ENVELOPE_LANE.width + REMOVE_PX.right;
  if (out && points.length > 1) return { ...pressed, effect: 'custom', points: points.filter((_, i) => i !== index) };
  const inside = Math.min(ENVELOPE_LANE.width, Math.max(0, Math.round(x)));
  const free = inRange((v.scroll + inside) * samplesPerPixel(v.zoom) - pressed.in, pressed.in);
  const at = Math.min(points[index + 1]?.at ?? Infinity, Math.max(points[index - 1]?.at ?? 0, free));
  const old = points[index]!;
  const point = { ...old, at, [channel]: levelAtY(y) };
  if (point.at === old.at && point.left === old.left && point.right === old.right) return pressed;
  return { ...pressed, effect: 'custom', points: points.map((p, i) => (i === index ? point : p)) };
}

export function hitEnvelopeRuler(d: EnvelopeDraft, v: EnvelopeView, x: number): EnvelopeEdge | null {
  const from = xOf(d.in, v);
  const to = xOf(d.out, v);
  const a = Math.abs(x - from);
  const b = Math.abs(x - to);
  if (a > HIT_PX && b > HIT_PX) return null;
  if (a !== b) return a < b ? 'in' : 'out';
  return x > from ? 'out' : 'in';
}

/** O novo In ou Out para um arraste de `dx` px. Os pontos gravados não mudam (contam do In) e o Effect também não. */
export function dragEnvelopeEdge(pressed: EnvelopeDraft, v: EnvelopeView, edge: EnvelopeEdge, dx: number, end: number): EnvelopeDraft {
  const moved = Math.round(dx);
  if (moved === 0) return pressed;
  const spp = samplesPerPixel(v.zoom);
  // A alça anda pela diferença do arraste, em px inteiros da posição dela.
  const value = (Math.floor(pressed[edge] / spp) + moved) * spp;
  if (edge === 'in') return { ...pressed, in: Math.max(0, Math.min(value, pressed.out - IN_GAP_PX * spp)) };
  const out = Math.max(value, pressed.in + OUT_GAP_PX * spp);
  // No último px o Out é o fim exato do som.
  return { ...pressed, out: Math.floor(out / spp) >= Math.floor(end / spp) ? end : out };
}

/** O duplo clique na régua: o som inteiro. Os pontos de um Custom ficam onde estavam no som; um Effect pronto se refaz. */
export function wholeEnvelope(d: EnvelopeDraft, end: number): EnvelopeDraft {
  const points = d.effect === 'custom' ? d.points.map((p) => ({ ...p, at: inRange(p.at + d.in, 0) })) : effectPoints(d.effect, end, d.points);
  return { ...d, points, in: 0, out: end };
}

/** A lista Effect da janela conta o fim na posição do Out. */
export function pickEnvelopeEffect(d: EnvelopeDraft, effect: SoundEffect): EnvelopeDraft {
  return { ...d, effect, points: effectPoints(effect, d.out, d.points) };
}

const maxScroll = (zoom: number, limit: number): number => Math.max(0, Math.ceil(limit / samplesPerPixel(zoom)) - ENVELOPE_LANE.width);

/** by 1 = Zoom In (menos segundos na largura), -1 = Zoom Out. A borda esquerda fica onde está. */
export function zoomEnvelope(v: EnvelopeView, by: 1 | -1, limit: number): EnvelopeView {
  if (!canZoomEnvelope(v, by)) return v;
  const zoom = v.zoom - by;
  const left = v.scroll * samplesPerPixel(v.zoom);
  return { ...v, zoom, scroll: Math.min(maxScroll(zoom, limit), Math.floor(left / samplesPerPixel(zoom))) };
}

export function canZoomEnvelope(v: EnvelopeView, by: 1 | -1): boolean {
  const zoom = v.zoom - by;
  return zoom >= 0 && zoom < ENVELOPE_ZOOM_SECONDS.length;
}

/** Até onde se rola, em amostras: o som, as repetições do trecho e o último ponto. */
export function envelopeContentEnd(d: EnvelopeDraft, repeat: number, end: number): number {
  const passes = repeat === SOUND_LOOP ? SOUND_LOOP : Math.max(1, repeat);
  const repeated = d.in + Math.max(0, d.out - d.in) * passes;
  return Math.min(MAX_POSITION, Math.max(end, repeated, d.in + (d.points.at(-1)?.at ?? 0)));
}

export function scrollEnvelope(v: EnvelopeView, scroll: number, limit: number): EnvelopeView {
  const next = Math.min(maxScroll(v.zoom, limit), Math.max(0, Math.round(scroll)));
  return next === v.scroll ? v : { ...v, scroll: next };
}

/** A largura máxima do conteúdo da barra nativa: o navegador não passa de uns 33 milhões de px. */
const BAR_MAX = 10_000_000;

/** A largura do conteúdo da barra nativa e a posição dela. */
export function envelopeScrollbar(v: EnvelopeView, limit: number): { readonly width: number; readonly left: number } {
  const range = maxScroll(v.zoom, limit);
  const width = Math.min(BAR_MAX, range + ENVELOPE_LANE.width);
  const left = range > 0 ? (v.scroll * (width - ENVELOPE_LANE.width)) / range : 0;
  return { width, left: Math.round(left) };
}

export function scrollFromBar(v: EnvelopeView, left: number, limit: number): number {
  const range = maxScroll(v.zoom, limit);
  const bar = envelopeScrollbar(v, limit).width - ENVELOPE_LANE.width;
  return bar > 0 ? Math.min(range, Math.max(0, Math.round((left * range) / bar))) : 0;
}

export interface EnvelopeTick {
  readonly x: number;
  readonly label?: string;
}

/** [marca, número] em segundos, por nível de zoom. */
const SECOND_STEPS = [[0.05, 0.25], [0.05, 0.25], [0.1, 0.5], [0.1, 0.5], [0.2, 1], [1, 5], [5, 10], [5, 10], [10, 50]] as const;
/** [até quantos quadros na largura, marca, número]. */
const FRAME_STEPS = [[24, 1, 5], [48, 5, 10], [60, 5, 25], [150, 10, 50], [360, 50, 100], [Infinity, 100, 500]] as const;

/** Números a menos de 1 s um do outro levam sempre uma casa, cortada: '0.2' (0,25), '0.5', '1.0'. Os demais são inteiros. */
const tickLabel = (value: number, tenths: boolean): string => (tenths ? (Math.floor(value * 10 + 1e-6) / 10).toFixed(1) : String(Math.round(value)));

export function envelopeTicks(v: EnvelopeView, fps: number): readonly EnvelopeTick[] {
  const seconds = ENVELOPE_ZOOM_SECONDS[v.zoom]!;
  const frames = v.unit === 'frames';
  const [minor, major] = frames ? FRAME_STEPS.find((s) => seconds * fps <= s[0])!.slice(1) : SECOND_STEPS[v.zoom]!;
  // Unidades da régua (s ou quadros) por px, sem o arredondamento das amostras por px: as marcas caem como no original.
  const perPx = ((frames ? fps : 1) * seconds) / ENVELOPE_LANE.width;
  const left = (v.scroll * samplesPerPixel(v.zoom) * (frames ? fps : 1)) / ENVELOPE_HZ;
  const out: EnvelopeTick[] = [];
  for (let k = Math.max(1, Math.ceil(left / minor!)); ; k++) {
    const value = k * minor!;
    const x = (value - left) / perPx;
    if (x > ENVELOPE_LANE.width + 0.5) return out;
    const numbered = Math.abs(value / major! - Math.round(value / major!)) < 1e-9;
    out.push(numbered ? { x, label: tickLabel(value, !frames && major! < 1) } : { x });
  }
}

export interface EnvelopeWaveColumn {
  readonly min: number;
  readonly max: number;
  readonly repeated: boolean;
}

/** Amostras por bloco do resumo de mínimos e máximos, e o trecho até o qual se lê direto. */
const BLOCK = 256;
const DIRECT = 512;
const blocksOf = new WeakMap<SoundItem, readonly (readonly [Float32Array, Float32Array])[]>();

function reader(item: SoundItem): (frame: number, ch: number) => number {
  const channels = soundChannels(item);
  const bytes = item.bits / 8;
  const view = new DataView(item.samples.buffer, item.samples.byteOffset, item.samples.byteLength);
  return (frame, ch) => {
    const at = (frame * channels + ch) * bytes;
    if (at + bytes > item.samples.length) return 0;
    return item.bits === 16 ? view.getInt16(at, true) / 32768 : (item.samples[at]! - 128) / 128;
  };
}

function summary(item: SoundItem): readonly (readonly [Float32Array, Float32Array])[] {
  let all = blocksOf.get(item);
  if (!all) {
    const sample = reader(item);
    const count = Math.ceil(item.sampleCount / BLOCK);
    all = Array.from({ length: soundChannels(item) }, (_, ch) => {
      const min = new Float32Array(count);
      const max = new Float32Array(count);
      for (let f = 0; f < item.sampleCount; f++) {
        const v = sample(f, ch);
        const b = Math.floor(f / BLOCK);
        if (v < min[b]!) min[b] = v;
        if (v > max[b]!) max[b] = v;
      }
      return [min, max] as const;
    });
    blocksOf.set(item, all);
  }
  return all;
}

/** Mínimo e máximo das amostras [a, b) de um canal. */
function extremes(item: SoundItem, sample: (frame: number, ch: number) => number, ch: number, a: number, b: number): readonly [number, number] {
  let min = 0;
  let max = 0;
  const read = (from: number, to: number): void => {
    for (let f = from; f < to; f++) {
      const v = sample(f, ch);
      if (v < min) min = v;
      if (v > max) max = v;
    }
  };
  const first = Math.ceil(a / BLOCK);
  const last = Math.floor(b / BLOCK);
  if (b - a <= DIRECT || last <= first) read(a, b);
  else {
    const [mins, maxs] = summary(item)[ch]!;
    read(a, first * BLOCK);
    for (let i = first; i < last; i++) {
      if (mins[i]! < min) min = mins[i]!;
      if (maxs[i]! > max) max = maxs[i]!;
    }
    read(last * BLOCK, b);
  }
  return [min, max];
}

export interface EnvelopeWave {
  /** 438 colunas por canal (null = sem som ali). */
  readonly lanes: readonly [readonly (EnvelopeWaveColumn | null)[], readonly (EnvelopeWaveColumn | null)[]];
  /** O x de cada emenda visível entre repetições. */
  readonly seams: readonly number[];
}

/** A onda do começo do som ao Out e, depois dele, as passadas seguintes do trecho. Mono = duas listas iguais. */
export function envelopeWave(item: SoundItem, d: EnvelopeDraft, repeat: number, v: EnvelopeView): EnvelopeWave {
  const spp = samplesPerPixel(v.zoom);
  const ratio = ENVELOPE_HZ / SOUND_RATE_HZ[item.rate];
  const sample = reader(item);
  const passes = repeat === SOUND_LOOP ? SOUND_LOOP : Math.max(1, repeat);
  const length = Math.max(0, d.out - d.in);
  const end = d.out + length * (passes - 1);
  const frameAt = (position: number): number => Math.min(item.sampleCount, Math.max(0, Math.round(position / ratio)));
  const lane = (ch: number): (EnvelopeWaveColumn | null)[] => {
    let whole: readonly [number, number] | null = null;
    return Array.from({ length: ENVELOPE_LANE.width }, (_, c) => {
      const position = (v.scroll + c) * spp;
      const repeated = position >= d.out;
      let from = position;
      let span = spp;
      if (repeated) {
        if (position >= end || length === 0) return null;
        // Uma coluna que cobre uma passada inteira usa o trecho todo, calculado uma vez.
        if (span >= length) {
          whole ??= extremes(item, sample, ch, frameAt(d.in), frameAt(d.out));
          return { min: whole[0], max: whole[1], repeated };
        }
        from = d.in + ((position - d.out) % length);
        span = Math.min(span, d.out - from);
      } else span = Math.min(span, d.out - position);
      const a = frameAt(from);
      if (a >= item.sampleCount) return null;
      const [min, max] = extremes(item, sample, ch, a, Math.max(a + 1, frameAt(from + span)));
      return { min, max, repeated };
    });
  };
  const left = lane(0);
  const seams: number[] = [];
  if (passes > 1 && length > 0) {
    const first = Math.max(0, Math.ceil((v.scroll * spp - d.out) / length));
    for (let k = first; k < passes - 1; k++) {
      const x = xOf(d.out + k * length, v);
      if (x >= ENVELOPE_LANE.width) break;
      // Emendas mais juntas que um px não se desenham uma a uma.
      if (seams.length === 0 || x - seams.at(-1)! >= 1) seams.push(x);
    }
  }
  return { lanes: [left, soundChannels(item) === 2 ? lane(1) : left], seams };
}

/** O SoundEdit do OK. */
export function envelopeEdit(d: EnvelopeDraft, v: EnvelopeView): SoundEdit {
  return { kind: 'envelope', points: d.points, in: d.in, out: d.out, zoom: v.zoom };
}
