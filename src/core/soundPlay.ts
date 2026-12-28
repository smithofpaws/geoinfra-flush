// A agenda do som: do documento, do quadro e do que já soa sai uma lista de cues (que som, em que instante, de que ponto e até quando). O som é
// tocado por quem só mantém a saída igual a essa lista. Comportamento como o original: Event, Start, Stop e Stream, Repeat e Loop, parar e
// calar, o arraste do cursor, as passagens do mouse num Button e o preview da Library. Puro e imutável. Instantes em segundos no relógio de
// quem chama; quadros a partir de 0.

import type { ButtonPassage } from './button';
import { frameSoundOf, SOUND_LOOP, timelineFrameCount, type FrameSound, type MediaItem, type SoundItem, type SymbolItem, type Timeline } from './document';
import { buttonStateFrame } from './looping';
import { SOUND_RATE_HZ, soundSeconds } from './sound';
import { ENVELOPE_HZ, soundSection, soundShapeOf, type SoundShape } from './soundEnvelope';

export type CueKind = 'event' | 'stream' | 'piece';

/** Um som que soa ou vai soar. */
export interface SoundCue {
  /** Único dentro do Sounding que o criou. */
  readonly id: number;
  /** O documento dono (id de sessão): ids de mídia se repetem entre documentos. */
  readonly owner: number;
  readonly item: SoundItem;
  readonly kind: CueKind;
  /** Quando começa. */
  readonly at: number;
  /** De que ponto das passadas emendadas (0 = começo do arquivo). */
  readonly from: number;
  /** O fim natural: o das passadas (Infinity em Loop) e, no Stream, o do trecho. */
  readonly end: number;
  /** Um Stop alcançou o som neste instante. Ausente = nenhum. */
  readonly cut?: number;
  /** Trecho e volume; ausente = o som inteiro a 100%. */
  readonly shape?: SoundShape;
  /** Só no Stream de um Movie Clip: a linha do tempo dele. Quem o acaba é ela; Start e Stop não o enxergam. */
  readonly line?: number;
  /** Só numa apresentação: a tela dona. O som acaba quando ela sai de vista. */
  readonly screen?: number;
  /** Só numa apresentação: marcado antes de a saída o aceitar, e por isso depois do tique dele; 'tick' = chegada numa saída lenta (o Stop e o Start dos tiques seguintes o enxergam e o tique refeito o dá de novo), 'arrival' = chegada numa saída rápida, 'gesture' = passagem do mouse. */
  readonly waited?: 'tick' | 'arrival' | 'gesture';
}

/** Um keyframe dado por uma tela que chega à vista: o Stream entra `skipFrames` quadros adiante do começo. */
export interface ArrivalKey {
  readonly key: SoundKey;
  readonly skipFrames: number;
}

export const cueUntil = (c: SoundCue): number => c.cut ?? c.end;

/** O que soa e o que está marcado para soar. */
export interface Sounding {
  readonly cues: readonly SoundCue[];
  readonly nextId: number;
}

export const SILENT: Sounding = { cues: [], nextId: 1 };

/** De onde a agenda sai: as linhas do tempo em sequência (uma, ou todas as cenas no Play All Scenes), a mídia, o fps e o dono. */
export interface SoundSource {
  readonly timelines: readonly Timeline[];
  readonly media: readonly MediaItem[];
  readonly fps: number;
  readonly owner: number;
}

/** Uma passada da reprodução: o quadro do filme `from` está na tela no instante `origin`. */
export interface SoundPass {
  readonly from: number;
  readonly origin: number;
}

/** Com tantos sons soando um som novo não começa (protege o Loop Playback, que soma Events a cada volta). */
export const MAX_SOUNDING = 32;
/** O Shift repete o pedaço a cada tantos quadros. */
export const SCRUB_REPEAT_FRAMES = 2;

const EPS = 1e-6;

/** Um keyframe com som de uma camada que toca, no quadro do filme. */
export interface SoundKey {
  readonly frame: number;
  readonly duration: number;
  readonly sound: FrameSound;
  readonly item: SoundItem;
}

/** O que a agenda precisa das linhas do tempo. `keys` por quadro e, no mesmo quadro, de cima para baixo; `frames` = os quadros do filme (≥ 1). */
export interface SoundTrack {
  readonly keys: readonly SoundKey[];
  readonly frames: number;
  readonly fps: number;
  readonly owner: number;
}

interface Entry extends SoundKey {
  readonly order: number;
  readonly part: Part;
}

/** O que se toca de um som: o trecho com o volume e os segundos de uma passada dele. */
interface Part {
  readonly item: SoundItem;
  readonly shape: SoundShape | null;
  readonly seconds: number;
}

function partOf(item: SoundItem, sound: Pick<FrameSound, 'in' | 'out' | 'envelope'>): Part {
  const shape = soundShapeOf(item, sound);
  if (!shape) return { item, shape, seconds: soundSeconds(item) };
  const { from, to } = soundSection(item, shape);
  return { item, shape, seconds: Math.max(0, to - from) / SOUND_RATE_HZ[item.rate] };
}

const cueSound = (part: Part): Pick<SoundCue, 'item' | 'shape'> => (part.shape ? { item: part.item, shape: part.shape } : { item: part.item });

const soundItemOf = (media: readonly MediaItem[], id: string | undefined): SoundItem | null => {
  const m = id === undefined ? undefined : media.find((x) => x.id === id);
  return m && m.kind === 'sound' && m.sampleCount > 0 ? m : null;
};

type Keyed = SoundKey & { readonly order: number };

/**
 * Os keyframes com som das camadas que tocam (visíveis; a pasta não toca), por quadro e, no mesmo quadro, de cima para baixo. `hidden`: as camadas
 * escondidas também entram (o filme gravado).
 */
function soundKeys(src: Pick<SoundSource, 'timelines' | 'media'>, hidden = false): Keyed[] {
  const out: Keyed[] = [];
  const items = new Map<string, SoundItem | null>();
  let offset = 0;
  let order = 0;
  for (const t of src.timelines) {
    for (const layer of t.layers) {
      order++;
      if ((!layer.visible && !hidden) || layer.layerType === 'folder') continue;
      for (const k of layer.keyframes) {
        const id = k.sound?.mediaId;
        if (id === undefined) continue;
        let item = items.get(id);
        if (item === undefined) items.set(id, (item = soundItemOf(src.media, id)));
        if (!item) continue;
        out.push({ frame: offset + k.start, duration: k.duration, order, sound: frameSoundOf(k), item });
      }
    }
    offset += Math.max(1, timelineFrameCount(t));
  }
  return out.sort((a, b) => a.frame - b.frame || a.order - b.order);
}

const soundEntries = (src: Pick<SoundSource, 'timelines' | 'media'>, hidden = false): Entry[] =>
  soundKeys(src, hidden).map((k) => ({ ...k, part: partOf(k.item, k.sound) }));

const framesOf = (timelines: readonly Timeline[]): number => timelines.reduce((n, t) => n + Math.max(1, timelineFrameCount(t)), 0);

/** `hidden`: as camadas escondidas também entram (dentro de um símbolo a página as desenha). */
export function soundTrackOf(src: SoundSource, hidden = false): SoundTrack {
  return { keys: soundKeys(src, hidden).map(({ order: _order, ...k }) => k), frames: framesOf(src.timelines), fps: src.fps, owner: src.owner };
}

/** Os segundos das passadas emendadas: Repeat 0 vale uma; Loop não acaba; um trecho vazio não toca. */
const totalSeconds = (part: Part, repeat: number): number => (part.seconds <= 0 ? 0 : repeat === SOUND_LOOP ? Infinity : Math.max(1, repeat) * part.seconds);

const sameSound = (c: SoundCue, owner: number, item: SoundItem): boolean => c.owner === owner && c.item.id === item.id;

/** Que cues um Start ou um Stop enxerga. */
type Sees = (c: SoundCue) => boolean;

/** No filme, o keyframe da raiz e o Button não enxergam o Stream de um Movie Clip. */
const seenByRoot: Sees = (c) => c.line === undefined;
/** O Movie Clip não enxerga Stream nenhum, também o da raiz. */
const seenByClip: Sees = (c) => c.kind === 'event';

const ofScreen = (screen: number | undefined): Pick<SoundCue, 'screen'> => (screen === undefined ? {} : { screen });

/** A agenda sendo montada: os cues (null = saiu) e, à parte, os que ainda podem soar, para cada gesto não varrer a lista toda. */
function builder(s: Sounding, owner: number) {
  const cues: (SoundCue | null)[] = [...s.cues];
  let live = cues.map((_, i) => i);
  let nextId = s.nextId;
  let changed = false;
  /** Os índices dos cues que soam em `at`. Os instantes pedidos não voltam no tempo. */
  const soundingAt = (at: number): number[] => {
    live = live.filter((i) => cues[i] !== null && cueUntil(cues[i]!) > at + EPS);
    return live.filter((i) => cues[i]!.at <= at + EPS);
  };
  const add = (cue: Omit<SoundCue, 'id' | 'owner'>): void => {
    if (!(cue.end > cue.at + EPS) || soundingAt(cue.at).length >= MAX_SOUNDING) return;
    live.push(cues.length);
    cues.push({ id: nextId++, owner, ...cue });
    changed = true;
  };
  /** O Stop da mesma tela também alcança o som que um tique anterior marcou para mais tarde, à espera da saída. */
  const stop = (item: SoundItem, at: number, sees: Sees, screen?: number): void => {
    const waiting = screen === undefined ? [] : live.filter((i) => cues[i]?.waited === 'tick' && cues[i]!.screen === screen && cues[i]!.at > at + EPS);
    for (const i of [...soundingAt(at), ...waiting]) {
      const c = cues[i];
      if (!c || !sameSound(c, owner, item) || !sees(c)) continue;
      cues[i] = c.at >= at - EPS ? null : { ...c, cut: at };
      changed = true;
    }
  };
  /** Um Start não começa sobre o mesmo som que soa em `at`, nem sobre o que um tique anterior (de qualquer tela) marcou para mais tarde, à espera da saída. */
  const taken = (item: SoundItem, at: number, sees: Sees): boolean => {
    const same = (i: number): boolean => cues[i] !== null && sameSound(cues[i]!, owner, item) && sees(cues[i]!);
    return soundingAt(at).some(same) || live.some((i) => same(i) && cues[i]!.waited === 'tick' && cues[i]!.at > at + EPS);
  };
  /** Event, Start ou Stop no instante `at`. */
  const trigger = (part: Part, sound: FrameSound, at: number, sees: Sees = seenByRoot, screen?: number): void => {
    if (sound.sync === 'stop') stop(part.item, at, sees, screen);
    else if (sound.sync !== 'start' || !taken(part.item, at, sees)) {
      add({ ...cueSound(part), kind: 'event', at, from: 0, end: at + totalSeconds(part, sound.repeat), ...ofScreen(screen) });
    }
  };
  /** Os Streams das linhas do tempo dadas param em `at`; o que começa nele sai. */
  const endStreams = (lines: ReadonlySet<number>, at: number): void => {
    for (const i of live) {
      const c = cues[i];
      if (!c || c.line === undefined || !lines.has(c.line) || cueUntil(c) <= at + EPS) continue;
      cues[i] = c.at >= at - EPS ? null : { ...c, cut: at };
      changed = true;
    }
  };
  /** As telas dadas saem de vista em `at`: o que soa é cortado e o que ainda ia começar sai, de qualquer tipo. */
  const endScreens = (screens: ReadonlySet<number>, at: number): void => {
    for (const i of live) {
      const c = cues[i];
      if (!c || c.screen === undefined || !screens.has(c.screen) || cueUntil(c) <= at + EPS) continue;
      cues[i] = c.at >= at - EPS ? null : { ...c, cut: at };
      changed = true;
    }
  };
  const done = (): Sounding => (changed ? { cues: cues.filter((c): c is SoundCue => c !== null), nextId } : s);
  const count = (): number => cues.length;
  /** Marca os cues postos de `first` em diante. */
  const markWaited = (first: number, by: NonNullable<SoundCue['waited']>): void => {
    for (let i = first; i < cues.length; i++) if (cues[i]) cues[i] = { ...cues[i]!, waited: by };
  };
  return { add, trigger, endStreams, endScreens, count, markWaited, done };
}

/**
 * O Stream de um filme (o gravado e o de um Movie Clip), que começa em `at`: o que toca uma vez acaba em `keyEnd`, o fim do keyframe; com Repeat (2 ou
 * mais) ou Loop segue além dele e cada passada dura no máximo o trecho do keyframe.
 */
function filmStream(k: SoundKey, part: Part, at: number, keyEnd: number, fps: number): { readonly part: Part; readonly end: number } {
  if (k.sound.repeat <= 1) return { part, end: Math.min(at + totalSeconds(part, k.sound.repeat), keyEnd) };
  const trimmed = partOf(k.item, { ...k.sound, out: Math.min(k.sound.out, k.sound.in + (k.duration * ENVELOPE_HZ) / fps) });
  return { part: trimmed, end: at + totalSeconds(trimmed, k.sound.repeat) };
}

/**
 * Vários Movie Clips no mesmo instante (ou em instantes que não voltam): a lista é copiada uma vez só, e não a cada clipe. `enter` e `endStreams` são
 * os de enterClipFrame e endClipStreams; `arrive` dá os sons de quem chega à vista.
 */
export function clipBatch(s: Sounding, owner: number) {
  const b = builder(s, owner);
  const enter = (track: Pick<SoundTrack, 'frames' | 'fps'>, keys: readonly SoundKey[], at: number, line: number | null, screen?: number): void => {
    for (const k of keys) {
      const part = partOf(k.item, k.sound);
      if (k.sound.sync !== 'stream') b.trigger(part, k.sound, at, seenByClip, screen);
      else if (line !== null && track.frames > 1) {
        const stream = filmStream(k, part, at, at + k.duration / track.fps, track.fps);
        b.add({ ...cueSound(stream.part), kind: 'stream', at, from: 0, end: stream.end, line, ...ofScreen(screen) });
      }
    }
  };
  /**
   * A imagem apareceu em `at` e a saída só aceita som a partir de `from`: o Event e o Start esperam e tocam do começo; o Stream entra no ponto em
   * que a imagem está. `since` = os segundos de imagem entre a chegada e o quadro destes keyframes: o Event e o Start guardam essa distância depois de
   * `from`, para a sequência não sair empilhada; o Stop e o Stream não. `holds` = a saída é lenta e os quadros seguintes da tela também esperam.
   */
  const arrive = (track: Pick<SoundTrack, 'frames' | 'fps'>, keys: readonly ArrivalKey[], at: number, from: number, line: number | null, screen: number, since = 0, holds = true): void => {
    const start = Math.max(at, from);
    const before = b.count();
    for (const { key: k, skipFrames } of keys) {
      const part = partOf(k.item, k.sound);
      if (k.sound.sync !== 'stream') b.trigger(part, k.sound, k.sound.sync === 'stop' ? start : start + since, seenByClip, screen);
      else if (line !== null && track.frames > 1) {
        const begin = at - skipFrames / track.fps;
        const stream = filmStream(k, part, begin, begin + k.duration / track.fps, track.fps);
        b.add({ ...cueSound(stream.part), kind: 'stream', at: start, from: start - begin, end: stream.end, line, screen });
      }
    }
    if (start > at + EPS) b.markWaited(before, holds ? 'tick' : 'arrival');
  };
  return { enter, arrive, endStreams: b.endStreams, endScreens: b.endScreens, done: b.done };
}

/**
 * Um Movie Clip entrou num quadro no instante `at`: `keys` são os keyframes com som que começam nele, de cima para baixo. `line` = a linha do tempo do
 * clipe; null = o quadro 1 dado de novo na volta de quem o contém (só Event, Start e Stop). Num clipe de um quadro o Stream é mudo. O mesmo objeto se
 * nada muda.
 */
export function enterClipFrame(s: Sounding, track: Pick<SoundTrack, 'frames' | 'fps' | 'owner'>, keys: readonly SoundKey[], at: number, line: number | null, screen?: number): Sounding {
  if (keys.length === 0) return s;
  const batch = clipBatch(s, track.owner);
  batch.enter(track, keys, at, line, screen);
  return batch.done();
}

/** As linhas do tempo acabaram ou deram a volta em `at`: os Streams delas param. O mesmo objeto se nenhum soava. */
export function endClipStreams(s: Sounding, lines: ReadonlySet<number>, at: number): Sounding {
  // O dono só conta para os cues novos.
  const batch = clipBatch(s, 0);
  batch.endStreams(lines, at);
  return batch.done();
}

/** As telas saíram de vista em `at`: os sons delas param. O mesmo objeto se nenhum soava. */
export function endScreenSounds(s: Sounding, screens: ReadonlySet<number>, at: number): Sounding {
  const batch = clipBatch(s, 0);
  batch.endScreens(screens, at);
  return batch.done();
}

/** Alguma camada que toca tem som no quadro `from` ou depois, contando o Stream que já corre em `from`. */
export function passHasSound(src: SoundSource, from: number): boolean {
  return soundEntries(src).some(
    (e) => e.sound.sync !== 'stop' &&
      e.part.seconds > 0 &&
      (e.frame >= from || (e.sound.sync === 'stream' && e.frame + e.duration > from && (from - e.frame) / src.fps < totalSeconds(e.part, e.sound.repeat))),
  );
}

/**
 * O que o Enter faz com o som: 'heard' = a passada toca algo e a imagem segue o som; 'stops' = ela não toca nada, mas é marcada porque há som
 * soando que um Stop dela pode calar; 'none' = não há o que marcar. `s` já sem os cues que acabaram.
 */
export function passKind(s: Sounding, src: SoundSource, from: number, loop: boolean): 'heard' | 'stops' | 'none' {
  if (passHasSound(src, from) || (loop && passHasSound(src, 0))) return 'heard';
  return s.cues.length ? 'stops' : 'none';
}

/** Os Streams que correm no quadro `pos` (fracionário) e começaram antes dele, sem os que um Stop já calou: vão para o quadro `frame`. */
function runningStreams(entries: readonly Entry[], pos: number, frame: number): Entry[] {
  return entries.filter(
    (e) =>
      e.sound.sync === 'stream' &&
      e.frame < pos &&
      e.frame + e.duration > pos &&
      !entries.some((x) => x.sound.sync === 'stop' && x.item.id === e.item.id && x.frame < frame && (x.frame > e.frame || (x.frame === e.frame && x.order > e.order))),
  );
}

/** Anda a passada: os Streams já correndo entram no instante `at` (do ponto do quadro `pos`), depois os keyframes dos quadros aceitos. */
function walk(s: Sounding, src: SoundSource, pass: SoundPass, pos: number, at: number, coming: (frame: number) => boolean): Sounding {
  const entries = soundEntries(src);
  const b = builder(s, src.owner);
  const timeOf = (frame: number): number => pass.origin + (frame - pass.from) / src.fps;
  const stream = (e: Entry, start: number, from: number): void => {
    const total = totalSeconds(e.part, e.sound.repeat);
    if (from >= total - EPS) return;
    b.add({ ...cueSound(e.part), kind: 'stream', at: start, from, end: Math.min(start + total - from, timeOf(e.frame + e.duration)) });
  };
  const frame = Math.floor(pos);
  const running = runningStreams(entries, pos, frame);
  let started = false;
  const startRunning = (): void => {
    if (started) return;
    started = true;
    for (const e of running) stream(e, at, (pos - e.frame) / src.fps);
  };
  for (const e of entries) {
    if (!coming(e.frame)) continue;
    startRunning();
    if (e.sound.sync === 'stream') stream(e, timeOf(e.frame), 0);
    else b.trigger(e.part, e.sound, timeOf(e.frame));
  }
  startRunning();
  return b.done();
}

/**
 * O filme entrou em `frame` no instante `at`: os cues de `s` mais o que os keyframes que começam nele disparam. A dobra por todos os quadros dá a
 * agenda da passada inteira. O mesmo objeto se nenhum keyframe começa no quadro.
 */
export function enterSoundFrame(s: Sounding, track: SoundTrack, frame: number, at: number): Sounding {
  const starting = track.keys.filter((k) => k.frame === frame);
  if (starting.length === 0) return s;
  const b = builder(s, track.owner);
  for (const k of starting) {
    const part = partOf(k.item, k.sound);
    if (k.sound.sync !== 'stream') b.trigger(part, k.sound, at);
    else b.add({ ...cueSound(part), kind: 'stream', at, from: 0, end: Math.min(at + totalSeconds(part, k.sound.repeat), at + k.duration / track.fps) });
  }
  return b.done();
}

/**
 * Troca o relógio dos cues (instante novo = antigo + `by`) e abre a saída em `at`: o que já teria começado entra em `at`, no ponto em que estaria; o
 * que já teria acabado sai. O Event que começaria em `fresh` (no relógio antigo) ou depois não perde o começo: toca inteiro a partir de `at`.
 */
export function joinSounding(s: Sounding, by: number, at: number, fresh = Infinity): Sounding {
  const cues: SoundCue[] = [];
  for (const c of s.cues) {
    const start = c.at + by;
    const late = Math.max(0, at - start);
    const whole = c.kind === 'event' && c.at >= fresh;
    const moved: SoundCue = { ...c, at: Math.max(start, at), from: whole ? c.from : c.from + late, end: c.end + by + (whole ? late : 0), ...(c.cut === undefined ? {} : { cut: c.cut + by }) };
    if (cueUntil(moved) > moved.at + EPS) cues.push(moved);
  }
  return { cues, nextId: s.nextId };
}

/** Os cues de `s` mais os de uma passada inteira, de pass.from ao último quadro. */
export function schedulePass(s: Sounding, src: SoundSource, pass: SoundPass): Sounding {
  return walk(s, src, pass, pass.from, pass.origin, (frame) => frame >= pass.from);
}

/** Volta a ter som no meio da passada (Mute desligado tocando): em `now` só os Streams, no ponto do relógio; Event, Start e Stop só dos quadros que ainda vêm. */
export function resumePass(s: Sounding, src: SoundSource, pass: SoundPass, now: number): Sounding {
  const pos = Math.max(pass.from, pass.from + (now - pass.origin) * src.fps);
  return walk(s, src, pass, pos, Math.max(now, pass.origin), (frame) => frame >= pos - EPS);
}

/**
 * Os sons do filme gravado, do primeiro ao último quadro das linhas do tempo em sequência, com origem em 0. Como o original grava o vídeo, e ao contrário
 * do palco: a camada escondida soa; o Stream com Repeat (2 ou mais) ou Loop não para no keyframe, na camada nem na cena, e cada passada dura no máximo o
 * trecho do keyframe (um Stop o cala). Nada é cortado no fim do filme: quem corta é quem mistura.
 */
export function movieCues(src: SoundSource): readonly SoundCue[] {
  const b = builder(SILENT, src.owner);
  for (const e of soundEntries(src, true)) {
    const at = e.frame / src.fps;
    if (e.sound.sync !== 'stream') {
      b.trigger(e.part, e.sound, at);
      continue;
    }
    const stream = filmStream(e, e.part, at, (e.frame + e.duration) / src.fps, src.fps);
    b.add({ ...cueSound(stream.part), kind: 'stream', at, from: 0, end: stream.end });
  }
  return b.done().cues;
}

/** Os segundos de uma passada a partir de `from` (o começo da volta seguinte no Loop Playback). */
export function passSeconds(src: SoundSource, from: number): number {
  const count = framesOf(src.timelines);
  return Math.max(0, count - from) / src.fps;
}

/** A reprodução parou em `now`: o que não começou sai, o Stream é cortado, o Stop que ainda não chegou é desfeito; o Event que soa vai ao fim. */
export function haltPlaybackSounds(s: Sounding, now: number): Sounding {
  const cues: SoundCue[] = [];
  for (const c of s.cues) {
    if (c.at > now + EPS) continue;
    const future = c.cut !== undefined && c.cut > now + EPS;
    const { cut: _cut, ...rest } = c;
    const kept: SoundCue = future ? rest : c;
    cues.push(kept.kind === 'stream' && cueUntil(kept) > now ? { ...kept, cut: now } : kept);
  }
  return { cues, nextId: s.nextId };
}

/** Cala tudo, ou só o que é de `owner`. */
export function silence(s: Sounding, owner?: number): Sounding {
  const cues = owner === undefined ? [] : s.cues.filter((c) => c.owner !== owner);
  return cues.length === s.cues.length ? s : { cues, nextId: s.nextId };
}

/** Sem os cues que já acabaram em `now`; o mesmo objeto se nenhum acabou. */
export function settle(s: Sounding, now: number): Sounding {
  const cues = s.cues.filter((c) => cueUntil(c) > now + EPS);
  return cues.length === s.cues.length ? s : { cues, nextId: s.nextId };
}

/** O pedaço de 1/fps de um Stream a partir de `from`, em `now`. */
function addPiece(b: ReturnType<typeof builder>, part: Part, repeat: number, from: number, now: number, fps: number, screen?: number): void {
  const total = totalSeconds(part, repeat);
  if (from < total - EPS) b.add({ ...cueSound(part), kind: 'piece', at: now, from, end: now + Math.min(1 / fps, total - from), ...ofScreen(screen) });
}

/** O cursor entrou em `frame` arrastado (ou o Shift repetiu): o pedaço de 1/fps de cada Stream do quadro. O mesmo objeto se não há Stream. */
export function scrubPieces(s: Sounding, src: SoundSource, frame: number, now: number): Sounding {
  const b = builder(s, src.owner);
  for (const e of soundEntries(src)) {
    if (e.sound.sync === 'stream' && frame >= e.frame && frame < e.frame + e.duration) addPiece(b, e.part, e.sound.repeat, (frame - e.frame) / src.fps, now, src.fps);
  }
  return b.done();
}

/** O som de uma passagem do mouse, da trilha de um símbolo Button: os keyframes que começam no quadro da passagem, camadas de cima para baixo; Stream toca 1/fps. */
export function passageSounds(s: Sounding, track: SoundTrack, passage: ButtonPassage, now: number, screen?: number): Sounding {
  const frame = buttonStateFrame(passage, track.frames);
  // Símbolo mais curto que a passagem: nenhum keyframe começa nela.
  if (buttonStateFrame(passage, 4) !== frame) return s;
  const b = builder(s, track.owner);
  const before = b.count();
  for (const k of track.keys) {
    if (k.frame !== frame) continue;
    const part = partOf(k.item, k.sound);
    if (k.sound.sync === 'stream') addPiece(b, part, k.sound.repeat, 0, now, track.fps, screen);
    else b.trigger(part, k.sound, now, seenByRoot, screen);
  }
  // Numa apresentação, uma troca de parada antes de ele começar não o descarta.
  if (screen !== undefined) b.markWaited(before, 'gesture');
  return b.done();
}

export function buttonSounds(s: Sounding, src: Omit<SoundSource, 'timelines'>, symbol: SymbolItem, passage: ButtonPassage, now: number): Sounding {
  return passageSounds(s, soundTrackOf({ ...src, timelines: [symbol.timeline] }), passage, now);
}

/** O preview da Library: uma passada, do começo. */
export function previewSound(s: Sounding, owner: number, item: SoundItem, now: number): Sounding {
  const b = builder(s, owner);
  b.add({ item, kind: 'event', at: now, from: 0, end: now + soundSeconds(item) });
  return b.done();
}

/** O Play da janela do envelope: o trecho com os pontos ainda sem OK, com as repetições do keyframe. Trecho vazio = o mesmo Sounding. */
export function envelopeSound(s: Sounding, owner: number, item: SoundItem, sound: Pick<FrameSound, 'in' | 'out' | 'envelope' | 'repeat'>, now: number): Sounding {
  const b = builder(s, owner);
  const part = partOf(item, sound);
  b.add({ ...cueSound(part), kind: 'event', at: now, from: 0, end: now + totalSeconds(part, sound.repeat) });
  return b.done();
}

/** Trecho de PCM a tocar: `count` amostras da taxa do som a partir da amostra `start` das passadas emendadas, no instante `at`. */
export interface SoundSegment {
  readonly at: number;
  readonly start: number;
  readonly count: number;
}

export const SEGMENT_SECONDS = 1;

/** Os trechos de `c` que começam em [after, before), em sequência e sem buraco; o último é cortado em cueUntil. */
export function cueSegments(c: SoundCue, after: number, before: number): readonly SoundSegment[] {
  const rate = SOUND_RATE_HZ[c.item.rate];
  const size = Math.floor(rate * SEGMENT_SECONDS);
  const total = Math.round((cueUntil(c) - c.at) * rate);
  const first = Math.round(c.from * rate);
  const out: SoundSegment[] = [];
  for (let k = Math.max(0, Math.ceil(((after - c.at) * rate) / size - EPS)); k * size < total; k++) {
    const at = c.at + (k * size) / rate;
    if (at >= before) break;
    out.push({ at, start: first + k * size, count: Math.min(size, total - k * size) });
  }
  return out;
}
