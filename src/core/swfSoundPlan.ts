// Do documento ao som do SWF: quais sons viram DefineSound (com a união dos trechos), os StartSound de cada quadro, o som de cada estado dos Buttons,
// o Stream e o cabeçalho de cada linha do tempo, e os sons que saem em outro formato (as linhas do Output). Como o original. Puro e imutável.
import { frameSoundOf, SOUND_LEVEL_FULL, SOUND_OUT_END, timelineFrameCount, type Doc, type FrameElement, type FrameSound, type InstanceRef, type Layer, type SoundCompression, type SoundEnvelopePoint, type SoundItem, type Timeline } from './document';
import { isFolder } from './layers';
import type { PublishSettings } from './publish';
import { mp3OutputOf, type Mp3Output, type Mp3Quality } from './mp3/plan';
import { normalPublishSound, type PublishSound, type PublishSoundUse } from './publishSound';
import { mp3Info } from './soundImport';
import { MP3_BIT_RATES, soundCompressionOf } from './soundProperties';
import { SOUND_RATE_HZ, SOUND_RATE_LABEL } from './sound';

export interface SwfSoundSettings {
  readonly stream: PublishSound;
  readonly event: PublishSound;
  readonly override: boolean;
}
export const swfSoundSettingsOf = (s: PublishSettings): SwfSoundSettings => ({ stream: s.audioStream, event: s.audioEvent, override: s.overrideSounds });

type Rate = 0 | 1 | 2 | 3;
export type SwfSoundFormat =
  | { readonly kind: 'raw'; readonly rate: Rate; readonly bits: 8 | 16; readonly channels: 1 | 2 }
  | { readonly kind: 'adpcm'; readonly rate: Rate; readonly adpcmBits: 2 | 3 | 4 | 5; readonly channels: 1 | 2 }
  | ({ readonly kind: 'mp3'; readonly quality: Mp3Quality } & Mp3Output)
  /** O arquivo importado, como está. */
  | { readonly kind: 'mp3Copy'; readonly rate: 1 | 2 | 3; readonly channels: 1 | 2 };
export type SoundReplaceReason = 'mp3Rate' | 'mp3Use8k' | 'mp3Import' | 'speech';

/** As taxas de MP3 que o DefineSound sabe dizer. */
const SWF_MP3_HZ: readonly number[] = [11025, 22050, 44100];

/**
 * O formato em que um som sai numa escolha; a taxa nunca passa a do som. null = Disable. Speech sai em ADPCM, e o MP3 também num som de 5,5 kHz,
 * como no original. A cópia do arquivo importado é decidida pelo plano.
 */
export function soundOutputOf(
  setting: PublishSound | SoundCompression,
  source: Pick<SoundItem, 'rate' | 'bits' | 'stereo' | 'mp3'>,
): { readonly format: SwfSoundFormat; readonly replaced?: SoundReplaceReason } | null {
  const limit = (rate: number): Rate => Math.min(rate, source.rate) as Rate;
  const own = (mono: boolean): 1 | 2 => (source.stereo && !mono ? 2 : 1);
  const adpcm = (rate: Rate, adpcmBits: 2 | 3 | 4 | 5, channels: 1 | 2): SwfSoundFormat => ({ kind: 'adpcm', rate, adpcmBits, channels });
  switch (setting.kind) {
    case 'disable':
      return null;
    case 'raw':
      return { format: { kind: 'raw', rate: limit(setting.rate), bits: source.bits, channels: own(setting.mono) } };
    case 'adpcm':
      return { format: adpcm(limit(setting.rate), setting.adpcmBits, own(setting.mono)) };
    case 'speech':
      return { format: adpcm(limit(setting.rate), 5, 1), replaced: 'speech' };
  }
  // MP3 (e o Default, que o plano já trocou pelo Audio event).
  if (source.rate === 0) {
    const k = Math.max(0, MP3_BIT_RATES.indexOf(setting.kbps));
    return { format: adpcm(0, k === 0 ? 2 : 5, own(setting.mono) === 2 && k >= 2 && k !== 4 ? 2 : 1), replaced: 'mp3Rate' };
  }
  const mp3 = (kbps: number, mono: boolean, quality: Mp3Quality): SwfSoundFormat => ({ kind: 'mp3', quality, ...mp3OutputOf(source, kbps, mono)! });
  // O 8 kHz pediria o formato 14, que o player recusa: MP3 de 11 kHz no menor Bit rate.
  if ('use8k' in setting && setting.use8k) return { format: mp3(8, true, 'fast'), replaced: 'mp3Use8k' };
  if ('useImportedMp3' in setting && setting.useImportedMp3 && source.mp3) {
    // Uma taxa que o SWF não tem: o Bit rate mais perto do arquivo, por cima.
    const info = mp3Info(source.mp3);
    if (info && !SWF_MP3_HZ.includes(info.rateHz)) {
      const kbps = MP3_BIT_RATES.find((k) => k >= info.kbps) ?? MP3_BIT_RATES[MP3_BIT_RATES.length - 1]!;
      return { format: mp3(kbps, false, 'best'), replaced: 'mp3Import' };
    }
  }
  return { format: mp3(setting.kbps, setting.mono, setting.mp3Quality) };
}

export interface SwfStartSound {
  readonly mediaId: string;
  readonly stop?: true;
  readonly noMultiple?: true;
  readonly loops?: number;
  /** Amostras de 44,1 kHz contadas do começo da união. */
  readonly inPoint?: number;
  readonly outPoint?: number;
  readonly points?: readonly SoundEnvelopePoint[];
}
export interface SwfSoundDefine {
  readonly item: SoundItem;
  readonly from: number;
  readonly to: number;
  readonly format: SwfSoundFormat;
}
export interface SwfStreamPart {
  readonly item: SoundItem;
  /** Quadros da linha do tempo, a partir de 0: vale de `start` até antes de `end`. */
  readonly start: number;
  readonly end: number;
  /** Quadros do keyframe do som: a passada de um som repetido não dura mais que eles. */
  readonly span: number;
  readonly sound: FrameSound;
}
export interface SwfStreamHead {
  readonly playback: { readonly rate: Rate; readonly bits: 8 | 16; readonly channels: 1 | 2 };
  /** O formato do Stream desta linha; null = ela não tem Stream. */
  readonly format: SwfSoundFormat | null;
  /** Amostras por quadro. */
  readonly samples: number;
}
export interface SwfTimelineSound {
  readonly head: SwfStreamHead | null;
  /** quadro -> camadas de cima para baixo. */
  readonly starts: ReadonlyMap<number, readonly SwfStartSound[]>;
  readonly stream: { readonly format: SwfSoundFormat; readonly parts: readonly SwfStreamPart[] } | null;
}
export interface SoundReplacement {
  readonly name: string;
  readonly use: PublishSoundUse;
  readonly reason: SoundReplaceReason;
  readonly format: SwfSoundFormat;
}
export interface SwfMovieSound {
  readonly defines: ReadonlyMap<string, SwfSoundDefine>;
  /** '' = raiz; `sprite:<id>`. */
  readonly timelines: ReadonlyMap<string, SwfTimelineSound>;
  /** `button:<id>:...`; Up, Over, Down, Hit. */
  readonly buttons: ReadonlyMap<string, readonly (SwfStartSound | null)[]>;
  readonly replaced: readonly SoundReplacement[];
}

/** Um som num keyframe. */
interface Use {
  readonly item: SoundItem;
  readonly sound: FrameSound;
  readonly frame: number;
  /** Onde o keyframe acaba (quadro da linha do tempo). */
  readonly end: number;
  /** Quadros do keyframe. */
  readonly span: number;
}
interface Line {
  readonly frames: number;
  /** Camadas de cima para baixo, na ordem dos quadros dentro de cada uma. */
  readonly uses: readonly Use[];
}

const isStream = (u: Use): boolean => u.sound.sync === 'stream';
const starts = (u: Use): boolean => u.sound.sync === 'event' || u.sound.sync === 'start';
const split = (u: Use): boolean => !isStream(u) && u.sound.sync !== 'stop' && u.sound.envelope.some((p) => p.left !== p.right);

/**
 * Se uma instância do símbolo, com o comportamento dado, tem som a levar ao filme (dela ou de um símbolo de dentro): ela vai ao SWF mesmo sem nada
 * desenhado. O Movie Clip leva o som de qualquer quadro; o Button, o dos quatro estados, sem Stream; o Graphic, só o dos de dentro.
 */
export function soundCarriers(doc: Doc, settings: SwfSoundSettings, includeHiddenLayers: boolean): (symbolId: string, behavior: InstanceRef['type']) => boolean {
  const items = new Set((doc.media ?? []).flatMap((m) => (m.kind === 'sound' && m.sampleCount > 0 ? [m.id] : [])));
  const stream = normalPublishSound('stream', settings.stream).kind !== 'disable';
  const event = normalPublishSound('event', settings.event).kind !== 'disable';
  const library = new Map((doc.library ?? []).map((s) => [s.id, s]));
  const memo = new Map<string, boolean>();
  const carries = (symbolId: string, behavior: InstanceRef['type']): boolean => {
    const item = library.get(symbolId);
    if (!item || !items.size) return false;
    const key = `${behavior}:${symbolId}`;
    const hit = memo.get(key);
    if (hit !== undefined) return hit;
    memo.set(key, false);
    const nested = (e: FrameElement): boolean => (e.instance ? carries(e.instance.symbolId, e.instance.type) : e.elements.some(nested));
    const found = item.timeline.layers.some((layer) => {
      if (isFolder(layer) || !(layer.visible || includeHiddenLayers)) return false;
      // Guide e Mask não põem instância no filme, mas o som delas sai.
      const places = layer.layerType !== 'guide' && layer.layerType !== 'mask';
      return layer.keyframes.some((k) => {
        const sync = k.sound?.mediaId !== undefined && items.has(k.sound.mediaId) ? frameSoundOf(k).sync : null;
        const own =
          sync !== null &&
          (sync === 'stream' ? stream && behavior === 'movieClip' : event && (behavior === 'movieClip' || (behavior === 'button' && k.start < 4)));
        return own || (places && (behavior !== 'button' || k.start < 4) && k.elements.some(nested));
      });
    });
    memo.set(key, found);
    return found;
  };
  return carries;
}

/**
 * O som do filme. `used`: as chaves das definições que o filme tem (os sprites e os Buttons). null = o filme não leva som nenhum (os bytes saem
 * como sem ele).
 */
export function planSwfSound(
  doc: Doc,
  used: { readonly sprites: ReadonlySet<string>; readonly buttons: ReadonlySet<string> },
  settings: SwfSoundSettings,
  includeHiddenLayers: boolean,
): SwfMovieSound | null {
  const items = new Map((doc.media ?? []).flatMap((m) => (m.kind === 'sound' && m.sampleCount > 0 ? [[m.id, m] as const] : [])));
  if (!items.size) return null;
  const streamSetting = normalPublishSound('stream', settings.stream);
  const eventSetting = normalPublishSound('event', settings.event);
  // Disable cala todos os sons do tipo, também o que tem compressão própria.
  const heard = (sync: FrameSound['sync']): boolean => (sync === 'stream' ? streamSetting : eventSetting).kind !== 'disable';

  const usesOf = (layer: Layer, offset: number, frames: number): Use[] => {
    if (isFolder(layer) || !(layer.visible || includeHiddenLayers)) return [];
    return layer.keyframes.flatMap((k) => {
      if (k.sound?.mediaId === undefined) return [];
      const item = items.get(k.sound.mediaId);
      const sound = frameSoundOf(k);
      if (!item || !heard(sound.sync)) return [];
      // Um Stream com Repeat ou Loop não é cortado pelo keyframe seguinte nem pelo fim da camada ou da cena.
      const end = sound.repeat > 1 ? frames : offset + k.start + k.duration;
      return [{ item, sound, frame: offset + k.start, end, span: k.duration }];
    });
  };
  const lineOf = (timelines: readonly Timeline[]): Line => {
    const lengths = timelines.map((t) => Math.max(1, timelineFrameCount(t)));
    const frames = lengths.reduce((a, b) => a + b, 0);
    let offset = 0;
    const uses = timelines.flatMap((t, i) => {
      const at = offset;
      offset += lengths[i]!;
      return t.layers.flatMap((layer) => usesOf(layer, at, frames));
    });
    return { frames, uses };
  };

  const library = doc.library ?? [];
  const lines = new Map<string, Line>([['', lineOf(doc.timelines)]]);
  for (const item of library) {
    const key = `sprite:${item.id}`;
    if (used.sprites.has(key)) lines.set(key, lineOf([item.timeline]));
  }
  // Button: um som por estado, o da camada de cima que começa no quadro dele; Stream não sai.
  const states = new Map<string, readonly (Use | undefined)[]>();
  for (const key of used.buttons) {
    const item = library.find((s) => key.startsWith(`button:${s.id}:`));
    if (!item) continue;
    const uses = lineOf([item.timeline]).uses.filter((u) => !isStream(u));
    const four = [0, 1, 2, 3].map((frame) => uses.find((u) => u.frame === frame));
    if (four.some(Boolean)) states.set(key, four);
  }

  // Um DefineSound por som, com a união dos trechos de todos os Events (e Buttons).
  const wanted = new Map<SoundItem, { from: number; to: number }>();
  const spread = (u: Use | undefined): void => {
    if (!u || !starts(u)) return;
    const w = wanted.get(u.item);
    wanted.set(u.item, { from: Math.min(w?.from ?? Infinity, u.sound.in), to: Math.max(w?.to ?? 0, u.sound.out) });
  };
  for (const line of lines.values()) line.uses.forEach(spread);
  for (const four of states.values()) four.forEach(spread);

  /** O arquivo de um MP3 importado que vai como está: a qualidade dele, em MP3 ou em Default com o Audio event em MP3, sem Override. */
  const copyOf = (item: SoundItem): SwfSoundFormat | null => {
    const own = soundCompressionOf(item);
    if (!item.mp3 || settings.override || !own.useImportedMp3 || !(own.kind === 'mp3' || (own.kind === 'default' && eventSetting.kind === 'mp3'))) return null;
    const info = mp3Info(item.mp3);
    if (!info || !SWF_MP3_HZ.includes(info.rateHz)) return null;
    return { kind: 'mp3Copy', rate: (SWF_MP3_HZ.indexOf(info.rateHz) + 1) as 1 | 2 | 3, channels: info.channels };
  };

  const replaced = new Map<string, SoundReplacement>();
  const note = (item: SoundItem, use: PublishSoundUse, reason: SoundReplaceReason | undefined, format: SwfSoundFormat): void => {
    if (reason) replaced.set(`${item.id}|${use}|${reason}|${JSON.stringify(format)}`, { name: item.name, use, reason, format });
  };
  const defines = new Map<string, SwfSoundDefine>();
  /** O que cada DefineSound conta no playback do cabeçalho: os bits são os do som de origem (16 no MP3 e no que sai em outro formato). */
  const declared: { rate: Rate; bits: 8 | 16; channels: 1 | 2 }[] = [];
  for (const item of items.values()) {
    const w = wanted.get(item);
    if (!w) continue;
    // A compressão própria do som ganha do Audio event; Override faz a da janela ganhar.
    const own = soundCompressionOf(item);
    const choice = own.kind === 'default' || settings.override ? eventSetting : own;
    const copy = copyOf(item);
    // Copiado, o cabeçalho conta o que o som daria codificado, não o arquivo.
    const output = soundOutputOf(copy && choice === own ? { ...own, useImportedMp3: false } : choice, item);
    if (!output) continue;
    // O arquivo vai inteiro: o In e o Out passam a contar do começo dele.
    if (copy) wanted.set(item, { from: 0, to: SOUND_OUT_END });
    const format = copy ?? output.format;
    defines.set(item.id, { item, from: copy ? 0 : w.from, to: copy ? SOUND_OUT_END : w.to, format });
    const { rate, channels, kind } = output.format;
    declared.push({ rate, bits: kind === 'mp3' || output.replaced ? 16 : item.bits, channels });
    note(item, 'event', output.replaced, format);
  }

  const startOf = (u: Use): SwfStartSound | null => {
    const mediaId = u.item.id;
    if (!defines.has(mediaId)) return null;
    if (u.sound.sync === 'stop') return { mediaId, stop: true };
    const shift = 3 - u.item.rate;
    const cut = (v: number): number => (v >> shift) << shift;
    const from = cut(wanted.get(u.item)!.from);
    const { repeat, envelope } = u.sound;
    const flat = envelope.length === 1 && envelope[0]!.left === SOUND_LEVEL_FULL && envelope[0]!.right === SOUND_LEVEL_FULL;
    return {
      mediaId,
      ...(u.sound.sync === 'start' ? { noMultiple: true as const } : {}),
      ...(repeat > 1 ? { loops: Math.min(repeat, 0xffff) } : {}),
      // In só quando passa do começo da união; Out só quando foi movido e fica antes do fim do som. Os dois contados do começo da união.
      ...(cut(u.sound.in) > from ? { inPoint: cut(u.sound.in) - from } : {}),
      ...(u.sound.out !== SOUND_OUT_END && u.sound.out < u.item.sampleCount * 2 ** shift ? { outPoint: Math.max(0, cut(u.sound.out) - from) } : {}),
      ...(envelope.length && !flat ? { points: envelope } : {}),
    };
  };

  const eventSplit = [...lines.values()].some((l) => l.uses.some(split)) || [...states.values()].some((four) => four.some((u) => u && split(u)));
  const timelines = new Map<string, SwfTimelineSound>();
  for (const [key, line] of lines) {
    const byFrame = new Map<number, SwfStartSound[]>();
    // sort é estável: no mesmo quadro as camadas ficam de cima para baixo.
    for (const u of [...line.uses].filter((x) => !isStream(x)).sort((a, b) => a.frame - b.frame)) {
      const start = startOf(u);
      if (!start) continue;
      const list = byFrame.get(u.frame);
      if (list) list.push(start);
      else byFrame.set(u.frame, [start]);
    }
    const parts: SwfStreamPart[] = line.uses.filter(isStream).map((u) => ({ item: u.item, start: u.frame, end: u.end, span: u.span, sound: u.sound }));
    let stream: SwfTimelineSound['stream'] = null;
    let spare = false;
    let streamBits: 8 | 16 = 16;
    if (parts.length) {
      // Um formato por linha do tempo: a maior taxa e o maior número de canais dos sons, limitados pelo Audio stream; 8 bits só em Raw com todos em 8.
      const sources = parts.map((p) => p.item);
      const output = soundOutputOf(streamSetting, {
        rate: Math.max(...sources.map((s) => s.rate)) as Rate,
        stereo: sources.some((s) => s.stereo),
        bits: sources.every((s) => s.bits === 8) ? 8 : 16,
      })!;
      stream = { format: output.format, parts };
      spare = output.replaced === 'mp3Rate';
      streamBits = output.replaced || output.format.kind === 'mp3' ? 16 : (Math.max(...sources.map((s) => s.bits)) as 8 | 16);
      for (const s of sources) note(s, 'stream', output.replaced, output.format);
    }
    // Com algum DefineSound no filme, toda linha do tempo leva cabeçalho; senão, só a que tem Stream.
    let head: SwfStreamHead | null = null;
    if (stream || defines.size) {
      const played = [...declared];
      if (stream && !spare) played.push({ rate: stream.format.rate, bits: streamBits, channels: stream.format.channels });
      head = {
        playback: {
          rate: Math.max(0, ...played.map((p) => p.rate)) as Rate,
          bits: Math.max(8, ...played.map((p) => p.bits)) as 8 | 16,
          channels: eventSplit ? 2 : (Math.max(1, ...played.map((p) => p.channels)) as 1 | 2),
        },
        format: stream?.format ?? null,
        samples: stream ? Math.min(0xffff, Math.floor(SOUND_RATE_HZ[stream.format.rate] / doc.frameRate)) : 0,
      };
    }
    timelines.set(key, { head, starts: byFrame, stream });
  }

  const buttons = new Map<string, readonly (SwfStartSound | null)[]>();
  for (const [key, four] of states) {
    const sounds = four.map((u) => (u ? startOf(u) : null));
    if (sounds.some(Boolean)) buttons.set(key, sounds);
  }

  const any = defines.size > 0 || [...timelines.values()].some((t) => t.stream);
  if (!any) return null;
  // Os nomes nas linhas do Output seguem a ordem da Library.
  const order = (doc.media ?? []).map((m) => m.name);
  return { defines, timelines, buttons, replaced: [...replaced.values()].sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name)) };
}

const REASONS: Readonly<Record<SoundReplaceReason, string>> = {
  speech: 'Speech is not supported.',
  mp3Rate: 'MP3 has no 5 kHz rate.',
  mp3Use8k: 'The 8 kHz rate is not supported.',
  mp3Import: 'SWF files cannot hold MP3 at this rate.',
};

/** Como o Output chama o formato gravado; no par de quadros de 24 e 16 kbps, o Bit rate é 20. */
function formatText(f: SwfSoundFormat): string {
  const channels = f.channels === 2 ? 'Stereo' : 'Mono';
  if (f.kind === 'adpcm') return `ADPCM (${SOUND_RATE_LABEL[f.rate]}, ${f.adpcmBits} bit, ${channels})`;
  if (f.kind === 'mp3') return `MP3 (${SOUND_RATE_LABEL[f.rate]}, ${f.kbps.length === 2 ? 20 : f.kbps[0]} kbps, ${channels})`;
  return 'Raw';
}
const NAMES_MAX = 20;

/** Uma linha por (uso, motivo, formato), com os nomes dos sons. */
export function soundOutputLines(fileName: string, replaced: readonly SoundReplacement[]): string[] {
  const groups = new Map<string, { first: SoundReplacement; names: string[] }>();
  for (const r of replaced) {
    const key = `${r.use}|${r.reason}|${JSON.stringify(r.format)}`;
    const group = groups.get(key) ?? { first: r, names: [] };
    group.names.push(r.name);
    groups.set(key, group);
  }
  return [...groups.values()].map(({ first, names }) => {
    const shown = names.slice(0, NAMES_MAX).map((n) => `"${n}"`).join(', ');
    const more = names.length > NAMES_MAX ? ` and ${names.length - NAMES_MAX} more` : '';
    const format = formatText(first.format);
    return `${first.use === 'stream' ? 'Stream sound ' : ''}${shown}${more} saved in "${fileName}" as ${format}: ${REASONS[first.reason]}`;
  });
}

