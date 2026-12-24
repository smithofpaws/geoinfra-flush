// O som no keyframe: as listas do Properties (Name, Sync, Repeat/Loop, Effect), as edições, o som novo, o soltar da Library e o plano da onda
// da Timeline. Comportamento como o original. Código puro e imutável.
import {
  FACTORY_FRAME_SOUND,
  frameSoundOf,
  keyframeAt,
  SOUND_LOOP,
  SOUND_REPEAT_MAX,
  soundWithoutMedia,
  withFrameSound,
  type Doc,
  type FrameSound,
  type Keyframe,
  type Layer,
  type MediaItem,
  type SoundEffect,
  type SoundEnvelopePoint,
  type SoundItem,
  type SoundSync,
  type Timeline,
} from './document';
import { framePanelShown, type CellSelection, type FramesResult, type FramesStageState } from './frames';
import type { StepAction } from './historyPanel';
import { dropTargetBlocked, isFolder } from './layers';
import { SOUND_RATE_HZ, soundChannels, soundInfoText } from './sound';
import { effectOfPoints, effectPoints, soundEnvelopeEnd, soundSection, soundShapeOf } from './soundEnvelope';
import { compareLibraryNames } from './symbol';
import { mapRuns, touchedRuns } from './tweenFrames';

/** O Sync que um som novo recebe (o original lembra o último entre sessões; aqui vale o de uma instalação nova). */
export const NEW_SOUND_SYNC: SoundSync = 'event';

/** As listas do Properties, na ordem do original. */
export const SOUND_SYNCS: readonly { readonly sync: SoundSync; readonly label: string }[] = [
  { sync: 'event', label: 'Event' },
  { sync: 'start', label: 'Start' },
  { sync: 'stop', label: 'Stop' },
  { sync: 'stream', label: 'Stream' },
];
export const SOUND_EFFECTS: readonly { readonly effect: SoundEffect; readonly label: string }[] = [
  { effect: 'none', label: 'None' },
  { effect: 'left', label: 'Left channel' },
  { effect: 'right', label: 'Right channel' },
  { effect: 'fadeRight', label: 'Fade to right' },
  { effect: 'fadeLeft', label: 'Fade to left' },
  { effect: 'fadeIn', label: 'Fade in' },
  { effect: 'fadeOut', label: 'Fade out' },
  { effect: 'custom', label: 'Custom' },
];

export const soundSyncCode = (s: SoundSync): number => SOUND_SYNCS.findIndex((x) => x.sync === s);
export const soundSyncFromCode = (n: number): SoundSync => SOUND_SYNCS[n]?.sync ?? 'event';
export const soundEffectCode = (e: SoundEffect): number => SOUND_EFFECTS.findIndex((x) => x.effect === e);
export const soundEffectFromCode = (n: number): SoundEffect => SOUND_EFFECTS[n]?.effect ?? 'none';

export { soundEnvelopeEnd };

/** effectPoints para o som inteiro. */
export function soundEnvelopeFor(effect: SoundEffect, item: SoundItem, current: readonly SoundEnvelopePoint[]): readonly SoundEnvelopePoint[] {
  return effectPoints(effect, soundEnvelopeEnd(item), current);
}

/** Som novo no keyframe: mediaId = item.id, Sync NEW_SOUND_SYNC, envelope pelo Effect; Repeat, Effect, In, Out e o u16 ficam. */
export function withNewSound(s: FrameSound, item: SoundItem): FrameSound {
  return { ...s, mediaId: item.id, sync: NEW_SOUND_SYNC, envelope: soundEnvelopeFor(s.effect, item, s.envelope) };
}

const isSound = (m: MediaItem | undefined): m is SoundItem => m?.kind === 'sound';
const soundItemOf = (media: readonly MediaItem[], id: string | undefined): SoundItem | undefined => {
  const m = id === undefined ? undefined : media.find((x) => x.id === id);
  return isSound(m) ? m : undefined;
};

/** A lista Name: None (id null) e os SoundItem por compareLibraryNames(name), empate pelo id. Só o nome do item, sem a pasta. */
export function soundNameList(media: readonly MediaItem[]): readonly { readonly id: string | null; readonly name: string }[] {
  const sounds = media.filter(isSound).sort((a, b) => compareLibraryNames(a.name, b.name) || a.id.localeCompare(b.id));
  return [{ id: null, name: 'None' }, ...sounds.map((s) => ({ id: s.id as string | null, name: s.name }))];
}

/** O que a seção SOUND mostra. */
export interface SoundField {
  readonly names: readonly { readonly id: string | null; readonly name: string }[];
  /** Do primeiro keyframe tocado; null = None. */
  readonly mediaId: string | null;
  readonly sync: SoundSync;
  readonly loop: boolean;
  /** O número mostrado (com Loop fica escondido). */
  readonly repeat: number;
  readonly effect: SoundEffect;
  /** soundInfoText do item ou "No sound selected". */
  readonly info: string;
  /** Keyframes tocados nas camadas comuns; 0 (célula de pasta) desabilita a seção. */
  readonly keyframes: number;
  /** Effect e Edit... habilitados (há som). */
  readonly effectEnabled: boolean;
}

/** null quando o Properties não mostra "Frame" (framePanelShown falso). */
export function soundField(media: readonly MediaItem[], t: Timeline, cells: CellSelection | null): SoundField | null {
  if (!framePanelShown(t, cells)) return null;
  const runs = touchedRuns(t, cells);
  const first = runs[0] ? frameSoundOf(runs[0].key) : FACTORY_FRAME_SOUND;
  const item = soundItemOf(media, first.mediaId);
  const loop = first.repeat === SOUND_LOOP;
  return {
    names: soundNameList(media),
    mediaId: item ? item.id : null,
    sync: first.sync,
    loop,
    repeat: loop ? 1 : first.repeat,
    effect: first.effect,
    info: item ? soundInfoText(item) : 'No sound selected',
    keyframes: runs.length,
    effectEnabled: !!item,
  };
}

/** O som e o item com que a janela do envelope abre: os do primeiro keyframe tocado. null sem som. */
export function envelopeTarget(media: readonly MediaItem[], t: Timeline, cells: CellSelection | null): { readonly item: SoundItem; readonly sound: FrameSound } | null {
  if (!framePanelShown(t, cells)) return null;
  const first = touchedRuns(t, cells)[0];
  if (!first) return null;
  const sound = frameSoundOf(first.key);
  const item = soundItemOf(media, sound.mediaId);
  return item ? { item, sound } : null;
}

export type SoundEdit =
  | { readonly kind: 'name'; readonly mediaId: string | null }
  | { readonly kind: 'sync'; readonly sync: SoundSync }
  | { readonly kind: 'loop'; readonly loop: boolean }
  | { readonly kind: 'repeat'; readonly value: number }
  /** A lista Effect do Properties: os pontos do Effect para o som inteiro; 'custom' só troca o nome. */
  | { readonly kind: 'effect'; readonly effect: SoundEffect }
  /** O OK da janela do envelope: o campo ausente fica como está; `zoom` é o nível gravado no keyframe. */
  | { readonly kind: 'envelope'; readonly points?: readonly SoundEnvelopePoint[]; readonly in?: number; readonly out?: number; readonly zoom?: number };

const clampRepeat = (n: number): number => Math.min(SOUND_REPEAT_MAX, Math.max(0, n));

/** O som de `k` depois da edição; null = nada muda (ou o id não é um som). */
function editedSound(k: Keyframe, media: readonly MediaItem[], edit: SoundEdit): FrameSound | null {
  const s = frameSoundOf(k);
  switch (edit.kind) {
    case 'name': {
      if (edit.mediaId === null) return s.mediaId === undefined ? null : soundWithoutMedia(s);
      const item = soundItemOf(media, edit.mediaId);
      return item && s.mediaId !== item.id ? withNewSound(s, item) : null;
    }
    case 'sync':
      return s.sync === edit.sync ? null : { ...s, sync: edit.sync };
    case 'loop': {
      const isLoop = s.repeat === SOUND_LOOP;
      if (edit.loop) return isLoop ? null : { ...s, repeat: SOUND_LOOP };
      return isLoop ? { ...s, repeat: 1 } : null;
    }
    case 'repeat': {
      const value = clampRepeat(Math.trunc(edit.value));
      return value === s.repeat ? null : { ...s, repeat: value };
    }
    case 'effect': {
      const item = soundItemOf(media, s.mediaId);
      if (!item || s.effect === edit.effect) return null;
      // Como no original, escolher o mesmo Effect não refaz os pontos, e Custom fica com os que há.
      return { ...s, effect: edit.effect, envelope: edit.effect === 'custom' ? s.envelope : soundEnvelopeFor(edit.effect, item, s.envelope) };
    }
    case 'envelope': {
      const item = soundItemOf(media, s.mediaId);
      if (!item) return null;
      const end = soundEnvelopeEnd(item);
      const envelope = edit.points ?? s.envelope;
      // Sempre um som novo: o OK grava o passo mesmo sem mudança.
      return { ...s, envelope, effect: effectOfPoints(envelope, end), in: edit.in ?? s.in, out: Math.min(edit.out ?? s.out, end), tail: edit.zoom ?? s.tail };
    }
  }
}

/**
 * Aplica a edição a cada keyframe tocado: name com id de SoundItem → withNewSound (o mesmo item não muda nada); name null →
 * soundWithoutMedia; sync troca; loop true → repeat SOUND_LOOP, false → 1 se era Loop; repeat → clamp 0..SOUND_REPEAT_MAX (32767 =
 * Loop). effect e envelope só onde há som. id que não é som → null. null também se nada muda (sem passo; o envelope conta como mudança) ou nenhum
 * keyframe tocado. Stage 'keep'; células e cursor iguais.
 */
export function editFrameSound(t: Timeline, cells: CellSelection | null, cursor: number, media: readonly MediaItem[], edit: SoundEdit): FramesResult | null {
  if (!framePanelShown(t, cells)) return null;
  const runs = touchedRuns(t, cells);
  if (runs.length === 0) return null;
  if (edit.kind === 'name' && edit.mediaId !== null && !soundItemOf(media, edit.mediaId)) return null;
  const next = new Map(runs.map((r) => [r.key, editedSound(r.key, media, edit)] as const));
  if ([...next.values()].every((v) => v === null)) return null;
  const timeline = mapRuns(t, runs, (k) => {
    const s = next.get(k);
    return s ? withFrameSound(k, s) : k;
  });
  return { timeline, cells, frame: cursor, stage: 'keep' };
}

/** `released` = o próprio estado; action 'frames.sound'. null = nada. */
export function planSoundEdit(state: FramesStageState, edit: SoundEdit): { action: StepAction; released: FramesStageState; result: FramesResult } | null {
  const result = editFrameSound(state.doc.timelines[0]!, state.cells, state.frame, state.doc.media ?? [], edit);
  return result ? { action: 'frames.sound', released: state, result } : null;
}

/** O texto do número: parte inteira para o zero, sem número → 0, preso a 0..65535 (como parseTimes). */
export function parseSoundRepeat(text: string): number {
  const n = Number(text.trim().replace(',', '.'));
  return clampRepeat(Number.isFinite(n) ? Math.trunc(n) : 0);
}

/** Arrastar o número: 1 por pixel desde `start`, preso a 0..65535. */
export function scrubSoundRepeat(start: number, dx: number): number {
  return clampRepeat(start + Math.round(dx));
}

/**
 * O som `mediaId` no keyframe que vale em `at` (withNewSound). null = recusa (camada pasta, travada, escondida, sem keyframe no
 * quadro, quadro interpolado de tween; id que não é SoundItem). Não muta.
 */
export function placeSoundOnKeyframe(view: Doc, at: { readonly layer: number; readonly frame: number }, mediaId: string): Doc | null {
  const item = soundItemOf(view.media ?? [], mediaId);
  const t = view.timelines[0]!;
  const layer = t.layers[at.layer];
  if (!item || !layer || dropTargetBlocked(layer, at.frame)) return null;
  const key = keyframeAt(layer, at.frame)!;
  const placed = withFrameSound(key, withNewSound(frameSoundOf(key), item));
  const layers = t.layers.map((l, i) => (i === at.layer ? { ...l, keyframes: l.keyframes.map((k) => (k === key ? placed : k)) } : l));
  return { ...view, timelines: [{ ...t, layers }, ...view.timelines.slice(1)] };
}

// ---- A onda ----

/** Um trecho de onda de uma camada, em quadros (a interface multiplica pela largura da célula). */
export interface SoundWaveRun {
  readonly frame: number;
  readonly mediaId: string;
  /** Stop: só o quadrado SOUND_STOP_MARK na célula do keyframe (passFrames e frames 0). */
  readonly stop: boolean;
  /** Quadros de uma passada do trecho: os segundos entre In e Out × fps (com fração). */
  readonly passFrames: number;
  /** Quadros desenhados: passFrames × max(1, repeat) (Loop = 1 passada), cortados no próximo keyframe e no fim da camada. */
  readonly frames: number;
  /** O trecho em amostras do arquivo, [from, to). */
  readonly from: number;
  readonly to: number;
}

/** O quadrado do Stop, em px: 2 depois da borda da célula, 5 × 5, centrado na altura. */
export const SOUND_STOP_MARK = { left: 2, width: 5, height: 5 } as const;

/** Um por keyframe com som que é SoundItem de `media`; pasta → []. */
export function layerSoundWaves(layer: Layer, media: readonly MediaItem[], fps: number): readonly SoundWaveRun[] {
  if (isFolder(layer)) return [];
  const out: SoundWaveRun[] = [];
  for (const k of layer.keyframes) {
    const s = k.sound;
    const item = soundItemOf(media, s?.mediaId);
    if (!s || !item) continue;
    if (s.sync === 'stop') {
      out.push({ frame: k.start, mediaId: item.id, stop: true, passFrames: 0, frames: 0, from: 0, to: 0 });
      continue;
    }
    // A onda mostra o trecho e não o volume.
    const { from, to } = soundSection(item, soundShapeOf(item, s));
    const passFrames = (Math.max(0, to - from) / SOUND_RATE_HZ[item.rate]) * fps;
    const passes = s.repeat === SOUND_LOOP ? 1 : Math.max(1, s.repeat);
    out.push({ frame: k.start, mediaId: item.id, stop: false, passFrames, frames: Math.min(passFrames * passes, k.duration), from, to });
  }
  return out;
}

/**
 * A altura relativa (0..1) de cada coluna de 1 px: o maior |amostra| dos canais na fatia do som que a coluna cobre; a coluna c cobre
 * [c, c + 1) de uma passada de `passPx` px (com fração), e as passadas seguintes repetem do começo. `columns` = ceil(largura desenhada).
 * [first, last) = o trecho do arquivo que uma passada mostra.
 */
export function soundWavePeaks(item: SoundItem, passPx: number, columns: number, first = 0, last = item.sampleCount): Float32Array {
  const out = new Float32Array(Math.max(0, columns));
  const n = last - first;
  if (n <= 0 || !(passPx > 0)) return out;
  const channels = soundChannels(item);
  const bytes = item.bits / 8;
  const view = new DataView(item.samples.buffer, item.samples.byteOffset, item.samples.byteLength);
  const at = (frame: number, ch: number): number => {
    const i = (frame * channels + ch) * bytes;
    // O fundo de escala é a maior amostra possível (32767 e 127): um som no máximo enche a altura da linha, como o original.
    return item.bits === 16 ? Math.abs(view.getInt16(i, true)) / 32767 : Math.abs(item.samples[i]! - 128) / 127;
  };
  // O maior |amostra| entre as posições [a, b) de uma passada (em px), com pelo menos uma amostra.
  const peakOf = (a: number, b: number): number => {
    const from = Math.min(n - 1, Math.floor((a / passPx) * n));
    const to = Math.min(n, Math.max(from + 1, Math.ceil((b / passPx) * n)));
    let peak = 0;
    for (let f = from; f < to; f++) for (let ch = 0; ch < channels; ch++) peak = Math.max(peak, at(first + f, ch));
    return peak;
  };
  for (let c = 0; c < out.length; c++) {
    const local = c % passPx;
    let peak: number;
    if (local + 1 <= passPx) peak = peakOf(local, local + 1);
    else peak = Math.max(peakOf(local, passPx), peakOf(0, local + 1 - passPx));
    out[c] = Math.min(1, peak);
  }
  return out;
}

/** Altura em px da coluna, simétrica no meio: 2·⌊peak × ⌊(rowContentPx − 3) / 2⌋⌋ + 1 (17 px → 15 cheio, 7 na metade). */
export function waveColumnHeight(peak: number, rowContentPx: number): number {
  return 2 * Math.floor(peak * Math.floor(Math.max(0, rowContentPx - 3) / 2)) + 1;
}
