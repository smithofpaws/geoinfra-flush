// Do som da Library ao PCM que o codificador de MP3 lê, na taxa e nos canais de saída: passa-baixas de fase zero, decimação e a média dos canais.
import type { SoundItem } from '../document';
import type { Mp3Source } from './encoder';

/** Zeros do seno cardinal de cada lado e o beta da janela de Kaiser: com mais zeros a SNR final não muda. */
const LOBES = 8;
const BETA = 7;

function kaiserSinc(factor: number): Float64Array {
  const half = LOBES * factor;
  const bessel = (v: number): number => {
    let s = 1;
    let t = 1;
    for (let k = 1; k < 40; k++) s += t *= (v / (2 * k)) ** 2;
    return s;
  };
  const sinc = (i: number): number => (i ? Math.sin((Math.PI * i) / factor) / (Math.PI * i) : 1 / factor);
  return Float64Array.from({ length: half + 1 }, (_, i) => sinc(i) * (bessel(BETA * Math.sqrt(1 - (i / half) ** 2)) / bessel(BETA)));
}

/** O trecho [first, last) do som, na taxa e nos canais de saída (`rate` não passa da do som). Fora do trecho é silêncio. */
export function mp3PcmOf(item: SoundItem, first: number, last: number, rate: 1 | 2 | 3, channels: 1 | 2): Mp3Source {
  const sources = item.stereo ? 2 : 1;
  const bytes = item.samples;
  const factor = 2 ** Math.max(0, item.rate - rate);
  const taps = factor === 1 ? null : kaiserSinc(factor);
  const length = Math.max(0, last - first);
  /** A amostra `i` do trecho no canal `ch` do arquivo, de −1 a 1. */
  const raw = (i: number, ch: number): number => {
    if (i < 0 || i >= length) return 0;
    if (item.bits === 8) return ((bytes[(first + i) * sources + ch] ?? 128) - 128) / 128;
    const at = ((first + i) * sources + ch) * 2;
    return at + 1 < bytes.length ? (((bytes[at]! | (bytes[at + 1]! << 8)) << 16) >> 16) / 32768 : 0;
  };
  /** A média dos canais vem antes do filtro. */
  const read = channels === 1 && sources === 2 ? (i: number): number => (raw(i, 0) + raw(i, 1)) / 2 : (i: number, ch: number): number => raw(i, Math.min(ch, sources - 1));
  let next = 0;
  const half = taps ? taps.length - 1 : 0;
  let held = new Float64Array(0);
  return (out, count) => {
    out.forEach((c, ch) => {
      // Os canais do pedaço lidos uma vez, com as bordas que o filtro olha.
      const size = count * factor + 2 * half;
      if (held.length < size) held = new Float64Array(size);
      const from = next * factor - half;
      for (let i = 0; i < size; i++) held[i] = read(from + i, ch);
      if (!taps) {
        for (let n = 0; n < count; n++) c[n] = held[n]!;
        return;
      }
      for (let n = 0; n < count; n++) {
        const at = n * factor + half;
        let s = taps[0]! * held[at]!;
        for (let k = 1; k <= half; k++) s += taps[k]! * (held[at - k]! + held[at + k]!);
        c[n] = s;
      }
    });
    next += count;
  };
}
