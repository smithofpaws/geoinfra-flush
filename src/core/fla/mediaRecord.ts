// Os campos próprios do registro de bitmap (9 bytes) e de som (30 bytes) do Contents do .fla, num lugar só: o leitor os decodifica e o gravador os escreve
// com o mesmo código, então o que um grava o outro lê. O que o original faz com cada byte está nos comentários abaixo.
import type { BitmapItem, SoundCompression, SoundItem } from '../document';
import { FACTORY_SOUND_COMPRESSION, MP3_BIT_RATES, defaultSoundCompression } from '../soundProperties';

/** Bit do formato do som que marca a origem MP3. */
export const FLA_MP3_FORMAT = 0x20;
/** A taxa da prévia de onda que o original guarda depois do MP3. */
export const FLA_PREVIEW_RATE_HZ = 5512.5;

// ---- Bitmap ----

/** Os 9 bytes próprios do registro de bitmap (do u8 04 em diante). */
export interface FlaBitmapFields {
  readonly compression: 0 | 1 | 2;
  readonly quality: number;
  readonly smoothing: boolean;
  readonly jpegLength: number;
  readonly deblocking: boolean;
}

/** Do item: 1 lossless; 2 photo com `quality`; 0 photo sem (quality 50); jpegLength = bytes do JPEG (0 no sem perda). */
export function flaBitmapFieldsOf(item: BitmapItem): FlaBitmapFields {
  const own = item.compression === 'photo' && item.quality !== undefined;
  return {
    compression: item.compression === 'lossless' ? 1 : own ? 2 : 0,
    quality: own ? item.quality! : 50,
    smoothing: item.smoothing === true,
    jpegLength: item.data.format === 'jpeg' ? item.data.bytes.length : 0,
    deblocking: item.deblocking === true,
  };
}

export function bitmapFieldBytes(f: FlaBitmapFields): Uint8Array {
  const b = new Uint8Array(9);
  b[0] = 0x04;
  b[1] = f.compression;
  b[2] = f.quality & 0xff;
  b[3] = f.smoothing ? 1 : 0;
  new DataView(b.buffer).setUint32(4, f.jpegLength, true);
  b[8] = f.deblocking ? 1 : 0;
  return b;
}

// ---- Som ----

/** Os 30 bytes próprios do registro de som. `a`/`b` = a Compression; `previewCount` = amostras da prévia por canal (0 no PCM). */
export interface FlaSoundFields {
  /** taxa × 4 + 16 bit × 2 + estéreo, mais `FLA_MP3_FORMAT` quando a origem é MP3. */
  readonly format: number;
  readonly sampleCount: number;
  readonly a: number;
  readonly b: number;
  readonly mp3Length: number;
  /** A caixa Use imported MP3 quality da janela (1 também num MP3 importado passado para ADPCM, Raw ou Default). */
  readonly useImported: boolean;
  readonly previewStereo: boolean;
  readonly previewCount: number;
  /** O u32 do fim do registro: `ffffffff` no MP3 de Bit rate próprio, 0 no resto (livre no original). */
  readonly tail: number;
}

/** O divisor da prévia: taxa ÷ 5512,5 (1, 2, 4 ou 8). */
export const previewStep = (rate: SoundItem['rate']): number => 1 << rate;

const DEFAULT_AB = 0xffff;
/** B de cada tipo (ADPCM usa os bits, 2 a 5): Raw 0, Speech 18, MP3 6 + posição do Bit rate em MP3_BIT_RATES. */
const B_RAW = 0;
const B_SPEECH = 18;
const B_MP3 = 6;
/** MP3 importado com Use imported MP3 quality: A = 1 e B = 7 (Fast, mono, "16 kbps"). */
const IMPORTED_A = 1;
const IMPORTED_B = 7;

/** Qualidade do MP3 → Quality × 2 no A. */
const MP3_QUALITIES: readonly SoundCompression['mp3Quality'][] = ['fast', 'medium', 'best'];

function compressionAB(item: SoundItem): { readonly a: number; readonly b: number; readonly useImported: boolean; readonly ownBitRate: boolean } {
  const c = item.compression ?? defaultSoundCompression(item);
  const useImported = item.mp3 !== undefined && c.useImportedMp3;
  const stereoBit = (mono: boolean): number => (mono ? 0 : 1);
  const pcmA = c.rate * 4 + 2 + stereoBit(c.mono);
  switch (c.kind) {
    case 'default':
      return { a: DEFAULT_AB, b: DEFAULT_AB, useImported, ownBitRate: false };
    case 'adpcm':
      return { a: pcmA, b: c.adpcmBits, useImported, ownBitRate: false };
    case 'raw':
      return { a: pcmA, b: B_RAW, useImported, ownBitRate: false };
    case 'speech':
      return { a: c.rate * 4 + 2, b: B_SPEECH, useImported, ownBitRate: false };
    case 'mp3': {
      if (useImported) return { a: IMPORTED_A, b: IMPORTED_B, useImported, ownBitRate: false };
      const at = MP3_BIT_RATES.indexOf(c.kbps);
      // Até 16 kbps o Convert é sempre marcado (o original grava mono): a janela o mostra marcado e desabilitado.
      const mono = c.mono || c.kbps <= 16;
      return { a: MP3_QUALITIES.indexOf(c.mp3Quality) * 2 + (mono ? 1 : 0), b: B_MP3 + Math.max(0, at), useImported, ownBitRate: true };
    }
  }
}

export function flaSoundFieldsOf(item: SoundItem): FlaSoundFields {
  const { a, b, useImported, ownBitRate } = compressionAB(item);
  const mp3 = item.mp3 !== undefined;
  return {
    format: item.rate * 4 + (item.bits === 16 ? 2 : 0) + (item.stereo ? 1 : 0) + (mp3 ? FLA_MP3_FORMAT : 0),
    sampleCount: item.sampleCount,
    a,
    b,
    mp3Length: item.mp3?.length ?? 0,
    useImported,
    previewStereo: mp3 && item.stereo,
    previewCount: mp3 ? Math.floor(item.sampleCount / previewStep(item.rate)) : 0,
    tail: ownBitRate ? 0xffffffff : 0,
  };
}

export function soundFieldBytes(f: FlaSoundFields): Uint8Array {
  const b = new Uint8Array(30);
  const v = new DataView(b.buffer);
  b[0] = 0x0a;
  b[1] = f.format;
  v.setUint32(3, f.sampleCount, true);
  v.setUint16(7, f.a, true);
  v.setUint16(9, f.b, true);
  v.setUint32(11, f.mp3Length, true);
  b[15] = f.useImported ? 1 : 0;
  b[16] = f.previewStereo ? 1 : 0;
  v.setUint32(18, f.previewCount, true);
  // CString vazia (`ff fe ff 00`) e o u32 do fim.
  b.set([0xff, 0xfe, 0xff, 0x00], 22);
  v.setUint32(26, f.tail, true);
  return b;
}

/**
 * A Compression do registro → a do modelo; os campos que o tipo não mostra voltam aos de fábrica; igual à de fábrica do item (soundCompressionOf sem escolha própria)
 * → undefined (o modelo não guarda o padrão). A ou B que nenhum tipo explica → undefined.
 */
export function soundCompressionFromFla(a: number, b: number, useImported: boolean, item: Pick<SoundItem, 'mp3' | 'stereo'>): SoundCompression | undefined {
  const imported = item.mp3 !== undefined && useImported;
  const rate = ((a >> 2) & 3) as 0 | 1 | 2 | 3;
  let c: SoundCompression;
  if (a === DEFAULT_AB && b === DEFAULT_AB) c = { ...FACTORY_SOUND_COMPRESSION, kind: 'default', useImportedMp3: imported };
  else if (b === B_RAW) c = { ...FACTORY_SOUND_COMPRESSION, kind: 'raw', rate, mono: (a & 1) === 0, useImportedMp3: imported };
  else if (b === B_SPEECH) c = { ...FACTORY_SOUND_COMPRESSION, kind: 'speech', rate, mono: true, useImportedMp3: imported };
  else if (b >= 2 && b <= 5) c = { ...FACTORY_SOUND_COMPRESSION, kind: 'adpcm', rate, mono: (a & 1) === 0, adpcmBits: b as 2 | 3 | 4 | 5, useImportedMp3: imported };
  else if (b >= B_MP3 && b < B_MP3 + MP3_BIT_RATES.length && a >> 1 < MP3_QUALITIES.length) {
    c = { ...FACTORY_SOUND_COMPRESSION, kind: 'mp3', mono: (a & 1) === 1, kbps: MP3_BIT_RATES[b - B_MP3]!, mp3Quality: MP3_QUALITIES[a >> 1]!, useImportedMp3: imported };
  } else return undefined;
  const fallback = defaultSoundCompression(item);
  const same = (Object.keys(fallback) as (keyof SoundCompression)[]).every((k) => fallback[k] === c[k]);
  return same ? undefined : c;
}

// ---- Prévia do MP3 ----

/**
 * A prévia que vai depois do MP3: por canal, a média de cada `previewStep` amostras do PCM em 8 bits sem sinal, intercalada, e o byte 128 no fim (exigida: sem ela o
 * `exportToFile` do original trava). Só o tamanho importa ao original; o conteúdo é o desenho da onda.
 */
export const mp3Preview = (item: SoundItem): Uint8Array => previewOf(item);

/** O mesmo, do que o registro e a stream já dizem (a árvore do .fla não tem o SoundItem): formato e amostras. */
export function previewOf(item: Pick<SoundItem, 'rate' | 'bits' | 'stereo' | 'sampleCount' | 'samples'>): Uint8Array {
  const channels = item.stereo ? 2 : 1;
  const step = previewStep(item.rate);
  const count = Math.floor(item.sampleCount / step);
  const out = new Uint8Array(count * channels + 1);
  const bytes = item.bits / 8;
  const view = new DataView(item.samples.buffer, item.samples.byteOffset, item.samples.byteLength);
  const sample = (frame: number, ch: number): number => {
    const at = (frame * channels + ch) * bytes;
    if (at + bytes > item.samples.length) return 0;
    return item.bits === 16 ? view.getInt16(at, true) : (item.samples[at]! - 128) * 256;
  };
  for (let i = 0; i < count; i++) {
    for (let ch = 0; ch < channels; ch++) {
      let sum = 0;
      for (let k = 0; k < step; k++) sum += sample(i * step + k, ch);
      out[i * channels + ch] = Math.max(0, Math.min(255, Math.round(sum / step / 256) + 128));
    }
  }
  out[out.length - 1] = 128;
  return out;
}

/**
 * O PCM provisório de um MP3 lido: cada amostra da prévia (sem o byte final) repetida `step` vezes, em 16 bits, até `sampleCount`; o que a prévia não cobre fica em
 * silêncio. A interface o troca pelo PCM decodificado (withMp3Samples).
 */
export function samplesFromPreview(preview: Uint8Array, stereo: boolean, step: number, sampleCount: number): Uint8Array {
  const channels = stereo ? 2 : 1;
  const out = new Uint8Array(sampleCount * channels * 2);
  const view = new DataView(out.buffer);
  const available = Math.floor(Math.max(0, preview.length - 1) / channels);
  for (let frame = 0; frame < sampleCount; frame++) {
    const source = Math.floor(frame / step);
    if (source >= available) break;
    for (let ch = 0; ch < channels; ch++) view.setInt16((frame * channels + ch) * 2, (preview[source * channels + ch]! - 128) * 256, true);
  }
  return out;
}
