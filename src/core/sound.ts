// Som da Library: o formato guardado num byte, o texto do Sound Properties e a onda do preview. Só exibe, nada toca.
// Regra do original. Código puro.
import type { SoundItem } from './document';

export const SOUND_RATE_HZ = [5512.5, 11025, 22050, 44100] as const;
export const SOUND_RATE_LABEL = ['5 kHz', '11 kHz', '22 kHz', '44 kHz'] as const;

/** byte = taxa × 4 + (16 bit) × 2 + estéreo; outro valor → null. */
export function soundFormatOf(byte: number): Pick<SoundItem, 'rate' | 'bits' | 'stereo'> | null {
  if (!Number.isInteger(byte) || byte < 0 || byte > 15) return null;
  const rate = (byte >> 2) as 0 | 1 | 2 | 3;
  return { rate, bits: byte & 2 ? 16 : 8, stereo: (byte & 1) !== 0 };
}

export const soundChannels = (item: SoundItem): 1 | 2 => (item.stereo ? 2 : 1);

/** Duração em segundos pela taxa que o original mostra (8000 Hz conta como 5512,5): sampleCount / SOUND_RATE_HZ[rate]. */
export const soundSeconds = (item: SoundItem): number => item.sampleCount / SOUND_RATE_HZ[item.rate];

/** "44 kHz Stereo 16 Bit 0.6 s 105.8 kB": duração e tamanho (bytes / 1000) com uma casa. */
export function soundInfoText(item: SoundItem): string {
  const seconds = soundSeconds(item);
  // MP3 importado: o tamanho é o do arquivo (16.7 kB).
  const kb = (item.mp3 ? item.mp3.length : item.sampleCount * soundChannels(item) * (item.bits / 8)) / 1000;
  return `${SOUND_RATE_LABEL[item.rate]} ${item.stereo ? 'Stereo' : 'Mono'} ${item.bits} Bit ${seconds.toFixed(1)} s ${kb.toFixed(1)} kB`;
}

/** Compression e "Use imported MP3 quality" da Sound Properties: o MP3 importado abre em MP3 com a qualidade do arquivo, o resto em Default. */
export function soundCompressionView(item: SoundItem): { readonly compression: 'Default' | 'MP3'; readonly useImportedMp3: boolean } {
  return item.mp3 ? { compression: 'MP3', useImportedMp3: true } : { compression: 'Default', useImportedMp3: false };
}

export interface WaveColumn {
  readonly min: number;
  readonly max: number;
}

/** Uma lista por canal (esquerdo primeiro), `columns` colunas, mínimo e máximo (-1..1) das amostras de cada fatia. */
export function waveform(item: SoundItem, columns: number): readonly (readonly WaveColumn[])[] {
  const channels = soundChannels(item);
  const bytes = item.bits / 8;
  const view = new DataView(item.samples.buffer, item.samples.byteOffset, item.samples.byteLength);
  const sample = (frame: number, ch: number): number => {
    const at = (frame * channels + ch) * bytes;
    return item.bits === 16 ? view.getInt16(at, true) / 32768 : (item.samples[at]! - 128) / 128;
  };
  const n = Math.max(1, Math.trunc(columns));
  return Array.from({ length: channels }, (_, ch) =>
    Array.from({ length: n }, (_, col) => {
      const from = Math.floor((col * item.sampleCount) / n);
      const to = Math.max(from + 1, Math.floor(((col + 1) * item.sampleCount) / n));
      let min = 0;
      let max = 0;
      for (let f = from; f < Math.min(to, item.sampleCount); f++) {
        const v = sample(f, ch);
        if (v < min) min = v;
        if (v > max) max = v;
      }
      return { min, max };
    }),
  );
}
