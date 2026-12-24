// As escolhas de som da Publish Settings (Audio stream e Audio event): a forma normal, o resumo, os controles da Sound Settings, os códigos gravados
// no .fla e a leitura do .nfl. Como o original. Puro e imutável.
import { MP3_BIT_RATES, soundControlsFor } from './soundProperties';

export type PublishSoundUse = 'stream' | 'event';
export interface PublishSound {
  readonly kind: 'disable' | 'adpcm' | 'mp3' | 'raw' | 'speech';
  readonly mono: boolean;
  /** 0..3 = 5, 11, 22 e 44 kHz. */
  readonly rate: 0 | 1 | 2 | 3;
  readonly adpcmBits: 2 | 3 | 4 | 5;
  /** Um de MP3_BIT_RATES. */
  readonly kbps: number;
  readonly mp3Quality: 'fast' | 'medium' | 'best';
  /** Só no Stream em MP3. */
  readonly use8k: boolean;
}

/** Um documento novo do original: MP3, 16 kbps, Mono, Fast. */
export const FACTORY_PUBLISH_SOUND: PublishSound = { kind: 'mp3', mono: true, rate: 2, adpcmBits: 4, kbps: 16, mp3Quality: 'fast', use8k: false };

const KINDS: readonly PublishSound['kind'][] = ['disable', 'adpcm', 'mp3', 'raw', 'speech'];
const QUALITIES: readonly PublishSound['mp3Quality'][] = ['fast', 'medium', 'best'];
export const PUBLISH_SOUND_RATE_TEXT = ['5kHz', '11kHz', '22kHz', '44kHz'] as const;

/** O que a compressão escolhida não usa volta à fábrica; o que ela força (mono) entra. */
export function normalPublishSound(use: PublishSoundUse, s: PublishSound): PublishSound {
  const f = FACTORY_PUBLISH_SOUND;
  switch (s.kind) {
    case 'disable':
      return { ...f, kind: 'disable' };
    case 'raw':
      return { ...f, kind: 'raw', mono: s.mono, rate: s.rate };
    case 'adpcm':
      return { ...f, kind: 'adpcm', mono: s.mono, rate: s.rate, adpcmBits: s.adpcmBits };
    case 'speech':
      return { ...f, kind: 'speech', rate: s.rate };
    case 'mp3':
      return { ...f, mono: s.kbps <= 16 ? true : s.mono, kbps: s.kbps, mp3Quality: s.mp3Quality, use8k: use === 'stream' && s.use8k };
  }
}

export const samePublishSound = (a: PublishSound, b: PublishSound): boolean =>
  a.kind === b.kind && a.mono === b.mono && a.rate === b.rate && a.adpcmBits === b.adpcmBits && a.kbps === b.kbps && a.mp3Quality === b.mp3Quality && a.use8k === b.use8k;

/** A linha da aba: "MP3, 16 kbps, Mono", "ADPCM, 22kHz, 4 bit, Mono", "Disable". */
export function publishSoundText(use: PublishSoundUse, sound: PublishSound): string {
  const s = normalPublishSound(use, sound);
  const channels = s.mono ? 'Mono' : 'Stereo';
  const rate = PUBLISH_SOUND_RATE_TEXT[s.rate];
  switch (s.kind) {
    case 'disable':
      return 'Disable';
    case 'adpcm':
      return `ADPCM, ${rate}, ${s.adpcmBits} bit, ${channels}`;
    case 'raw':
      return `Raw, ${rate}, ${channels}`;
    case 'speech':
      return `Speech, ${rate}, ${channels}`;
    case 'mp3':
      return `MP3, ${s.kbps} kbps${s.use8k ? ', 8kHz' : ''}, ${channels}`;
  }
}

export interface PublishSoundControls {
  readonly use8k: boolean;
  readonly convert: 'hidden' | 'free' | 'forced';
  readonly sampleRate: boolean;
  readonly bitRate: boolean;
  readonly adpcmBits: boolean;
  readonly mp3Quality: boolean;
}

/** Os controles da Sound Settings: os da Sound Properties (sem Default nem Use imported) e o Use 8kHz do Stream em MP3. */
export function publishSoundControls(use: PublishSoundUse, s: PublishSound): PublishSoundControls {
  if (s.kind === 'disable') return { use8k: false, convert: 'hidden', sampleRate: false, bitRate: false, adpcmBits: false, mp3Quality: false };
  const c = soundControlsFor(false, { ...s, kind: s.kind, useImportedMp3: false });
  return { use8k: use === 'stream' && s.kind === 'mp3', convert: c.convert === 'enabled' ? 'free' : c.convert, sampleRate: c.sampleRate, bitRate: c.bitRate, adpcmBits: c.adpcmBits, mp3Quality: c.mp3Quality };
}

/** Os códigos do mapa de publicação do .fla (`Vector::Stream Format`, `Stream Compress`...). */
export interface FlaSoundCodes {
  readonly format: number;
  readonly compress: number;
  readonly use8k: boolean;
}

const SPEECH_CODE = 18;
/** Compress do MP3: 6 + a posição do Bit rate na lista. */
const MP3_CODE = 6;

export function flaSoundCodes(use: PublishSoundUse, sound: PublishSound): FlaSoundCodes {
  const s = normalPublishSound(use, sound);
  const stereo = s.mono ? 0 : 1;
  const plain = (format: number, compress: number): FlaSoundCodes => ({ format, compress, use8k: false });
  switch (s.kind) {
    case 'disable':
      return plain(-1, 0);
    case 'raw':
      return plain(s.rate * 2 + stereo, 0);
    case 'adpcm':
      return plain(s.rate * 2 + stereo, s.adpcmBits);
    case 'speech':
      return plain(s.rate * 2, SPEECH_CODE);
    case 'mp3':
      return { format: QUALITIES.indexOf(s.mp3Quality) * 2 - stereo, compress: MP3_CODE + MP3_BIT_RATES.indexOf(s.kbps), use8k: s.use8k };
  }
}

/** O inverso; um código fora da tabela dá a escolha de fábrica. */
export function publishSoundFromFla(use: PublishSoundUse, { format, compress, use8k }: FlaSoundCodes): PublishSound {
  const f = FACTORY_PUBLISH_SOUND;
  const byRate = Number.isInteger(format) && format >= 0 && format <= 7;
  const rate = (format >> 1) as PublishSound['rate'];
  const mono = (format & 1) === 0;
  const made = (p: Partial<PublishSound>): PublishSound => normalPublishSound(use, { ...f, ...p });
  if (compress === 0) return format === -1 ? made({ kind: 'disable' }) : byRate ? made({ kind: 'raw', rate, mono }) : f;
  if (compress >= 2 && compress <= 5) return byRate ? made({ kind: 'adpcm', rate, mono, adpcmBits: compress as PublishSound['adpcmBits'] }) : f;
  if (compress === SPEECH_CODE) return byRate ? made({ kind: 'speech', rate }) : f;
  const kbps = MP3_BIT_RATES[compress - MP3_CODE];
  if (kbps === undefined || !Number.isInteger(format) || format < -1 || format > 4) return f;
  const stereo = Math.abs(format % 2);
  return made({ kbps, mono: !stereo, mp3Quality: QUALITIES[(format + stereo) / 2]!, use8k });
}

/** O objeto do .nfl: `kind` obrigatório, campo ausente = fábrica; devolve a forma normal ou o campo inválido. */
export function readPublishSound(use: PublishSoundUse, raw: unknown): PublishSound | { readonly error: string } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { error: 'must be an object' };
  const o = raw as Record<string, unknown>;
  const checks: Readonly<Record<keyof PublishSound, (v: unknown) => boolean>> = {
    kind: (v) => KINDS.includes(v as PublishSound['kind']),
    mono: (v) => typeof v === 'boolean',
    rate: (v) => [0, 1, 2, 3].includes(v as number),
    adpcmBits: (v) => [2, 3, 4, 5].includes(v as number),
    kbps: (v) => MP3_BIT_RATES.includes(v as number),
    mp3Quality: (v) => QUALITIES.includes(v as PublishSound['mp3Quality']),
    use8k: (v) => typeof v === 'boolean',
  };
  const out: Record<string, unknown> = { ...FACTORY_PUBLISH_SOUND };
  if (o['kind'] === undefined) return { error: 'kind is missing' };
  for (const [key, ok] of Object.entries(checks)) {
    if (o[key] === undefined) continue;
    if (!ok(o[key])) return { error: `${key} is not one of the known values` };
    out[key] = o[key];
  }
  return normalPublishSound(use, out as unknown as PublishSound);
}
