// A janela Sound Properties editável: a compressão do som, o estado dos controles por tipo, a linha calculada a cada mudança e o OK.
// Regra do original. Código puro e imutável; `null`/mesmo doc = nada mudou.
import type { Doc, SoundCompression, SoundItem } from './document';
import { checkLibraryName } from './library';
import { FACTORY_PUBLISH_SOUND, publishSoundText, type PublishSound } from './publishSound';
import { SOUND_RATE_HZ, soundChannels } from './sound';
import type { SoundData } from './soundImport';

export const MP3_BIT_RATES: readonly number[] = [8, 16, 20, 24, 32, 48, 56, 64, 80, 112, 128, 160];

/** Default, mono, 22kHz, 4 bit, 16 kbps, Fast, sem Use imported. */
export const FACTORY_SOUND_COMPRESSION: SoundCompression = { kind: 'default', mono: true, rate: 2, adpcmBits: 4, kbps: 16, mp3Quality: 'fast', useImportedMp3: false };

/** O que a janela abre mostrando num item sem escolha própria: Default, ou MP3 com Use imported MP3 quality num MP3 importado. */
export const defaultSoundCompression = (item: Pick<SoundItem, 'mp3'>): SoundCompression => (item.mp3 ? { ...FACTORY_SOUND_COMPRESSION, kind: 'mp3', useImportedMp3: true } : FACTORY_SOUND_COMPRESSION);

const defaultFor = defaultSoundCompression;

/** item.compression; ausente: a de fábrica, ou no MP3 importado { kind: 'mp3', useImportedMp3: true, … }. */
export const soundCompressionOf = (item: SoundItem): SoundCompression => item.compression ?? defaultFor(item);

export interface SoundDialogControls {
  /** Convert stereo to mono: escondido (Default, MP3 com Use imported), habilitado, ou marcado e desabilitado (Speech; MP3 com kbps ≤ 16). */
  readonly convert: 'hidden' | 'enabled' | 'forced';
  readonly sampleRate: boolean;
  readonly adpcmBits: boolean;
  readonly bitRate: boolean;
  readonly mp3Quality: boolean;
  readonly useImportedMp3: boolean;
}

export function soundDialogControls(item: SoundItem, c: SoundCompression): SoundDialogControls {
  return soundControlsFor(!!item.mp3, c);
}

/** O estado dos controles da compressão; `fromMp3`: há Use imported MP3 quality. */
export function soundControlsFor(fromMp3: boolean, c: SoundCompression): SoundDialogControls {
  const none: SoundDialogControls = { convert: 'hidden', sampleRate: false, adpcmBits: false, bitRate: false, mp3Quality: false, useImportedMp3: false };
  switch (c.kind) {
    case 'default':
      return none;
    case 'adpcm':
      return { ...none, convert: 'enabled', sampleRate: true, adpcmBits: true };
    case 'raw':
      return { ...none, convert: 'enabled', sampleRate: true };
    case 'speech':
      return { ...none, convert: 'forced', sampleRate: true };
    case 'mp3':
      if (c.useImportedMp3 && fromMp3) return { ...none, useImportedMp3: true };
      return { ...none, convert: c.kbps <= 16 ? 'forced' : 'enabled', bitRate: true, mp3Quality: true, useImportedMp3: fromMp3 };
  }
}

const NOMINAL_KHZ = [5, 11, 22, 44] as const;

/** Canais de saída: 2 só com som estéreo, Convert desmarcado e um tipo que o aceita (Speech e MP3 até 16 kbps são sempre mono). */
function outChannels(item: SoundItem, c: SoundCompression): 1 | 2 {
  if (soundChannels(item) === 1 || c.kind === 'speech') return 1;
  if (c.kind === 'mp3' && c.kbps <= 16) return 1;
  return c.mono ? 1 : 2;
}

const kb = (bytes: number): string => (bytes / 1000).toFixed(1);

/** "Publish Settings apply: <o Audio event do documento>" ou "<kbps> kbps <Mono|Stereo>: <n> kB, <p>% of source". */
export function soundCompressionText(item: SoundItem, c: SoundCompression, audioEvent: PublishSound = FACTORY_PUBLISH_SOUND): string {
  if (c.kind === 'default') return `Publish Settings apply: ${publishSoundText('event', audioEvent)}`;
  const channels = outChannels(item, c);
  const seconds = item.sampleCount / SOUND_RATE_HZ[item.rate];
  const original = item.mp3 ? item.mp3.length : item.sampleCount * soundChannels(item) * (item.bits / 8);
  let kbps: number;
  let bytes: number;
  if (c.kind === 'mp3') {
    kbps = c.kbps;
    bytes = (kbps * 1000 * seconds) / 8;
  } else {
    // A taxa de saída nunca passa a do som.
    const out = Math.min(c.rate, item.rate);
    const samples = (item.sampleCount * SOUND_RATE_HZ[out]!) / SOUND_RATE_HZ[item.rate]!;
    const bits = c.kind === 'adpcm' ? c.adpcmBits : c.kind === 'raw' ? item.bits : 2;
    kbps = NOMINAL_KHZ[out]! * bits * channels;
    bytes = c.kind === 'speech' ? Math.ceil(samples / 256) * 64 : (samples * bits * channels) / 8;
  }
  const percent = original > 0 ? ((bytes / original) * 100).toFixed(1) : '0.0';
  return `${kbps} kbps ${channels === 2 ? 'Stereo' : 'Mono'}: ${kb(bytes)} kB, ${percent}% of source`;
}

export interface SoundSource extends SoundData {
  readonly sourcePath: string;
  readonly modified?: number;
}
export interface SoundPropertiesForm {
  readonly name: string;
  readonly compression: SoundCompression;
  readonly source?: SoundSource;
}
export const soundPropertiesForm = (item: SoundItem): SoundPropertiesForm => ({ name: item.name, compression: soundCompressionOf(item) });

const sameCompression = (a: SoundCompression, b: SoundCompression): boolean =>
  a.kind === b.kind && a.mono === b.mono && a.rate === b.rate && a.adpcmBits === b.adpcmBits && a.kbps === b.kbps && a.mp3Quality === b.mp3Quality && a.useImportedMp3 === b.useImportedMp3;

/** O item com a compressão dada: igual à de fábrica dele, a chave some; igual à de hoje, o mesmo item. */
export function withSoundCompression(item: SoundItem, c: SoundCompression): SoundItem {
  const { compression: _old, ...rest } = item;
  const result: SoundItem = sameCompression(c, defaultFor(item)) ? rest : { ...rest, compression: c };
  const unchanged = sameCompression(soundCompressionOf(result), soundCompressionOf(item)) && (result.compression === undefined) === (item.compression === undefined);
  return unchanged ? item : result;
}

/** Nome como na Bitmap Properties; a compressão normalizada (igual à de fábrica do item → ausente); a origem nova. Nada mudou → o mesmo doc. */
export function applySoundProperties(
  doc: Doc,
  id: string,
  form: SoundPropertiesForm,
): { readonly doc: Doc } | { readonly refused: 'empty' | 'taken' } {
  const item = doc.media?.find((m): m is SoundItem => m.kind === 'sound' && m.id === id);
  if (!item) return { doc };
  const verdict = checkLibraryName(doc, item.folder, form.name, id);
  if (verdict !== 'ok') return { refused: verdict };
  // Só outra caixa mantém o nome (a regra da Library).
  const name = form.name.toLowerCase() === item.name.toLowerCase() ? item.name : form.name;
  const { compression: _old, mp3: _mp3, modified: _mod, ...rest } = item;
  const s = form.source;
  // Com origem nova o item passa a ser o arquivo (data, formato e onda); sem ela, só o nome e a compressão.
  const from = s ?? item;
  const clean: SoundItem = {
    ...rest,
    name,
    rate: from.rate,
    bits: from.bits,
    stereo: from.stereo,
    sampleCount: from.sampleCount,
    samples: from.samples,
    ...(s ? { sourcePath: s.sourcePath } : {}),
    ...(from.modified !== undefined ? { modified: from.modified } : {}),
    ...(from.mp3 ? { mp3: from.mp3 } : {}),
  };
  const result = withSoundCompression(clean, form.compression);
  const unchanged = !s && name === item.name && sameCompression(soundCompressionOf(result), soundCompressionOf(item)) && (result.compression === undefined) === (item.compression === undefined);
  if (unchanged) return { doc };
  return { doc: { ...doc, media: doc.media!.map((m) => (m.id === id ? result : m)) } };
}
