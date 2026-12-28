// A mistura do som do filme gravado: dos cues da agenda (movieCues) a um PCM de 44,1 kHz, lido em sequência e em pedaços de qualquer tamanho. A soma
// só é cortada nos extremos no fim, como o original. Puro: o único estado é o cursor de quem lê.

import type { Doc } from './document';
import type { SlideMovie } from './slideMovie';
import { slideMovieCues } from './slideMovieSound';
import { SOUND_RATE_HZ, soundCuePcm } from './sound';
import { cueUntil, movieCues, type SoundCue } from './soundPlay';

export const MIX_HZ = 44100;
export type MixChannels = 1 | 2;

/** A primeira amostra do quadro (de 0). */
export const movieSampleAt = (frame: number, fps: number): number => Math.round((frame * MIX_HZ) / fps);

export interface MovieSound {
  readonly channels: MixChannels;
  readonly cues: readonly SoundCue[];
  readonly fps: number;
}

/** Todas as cenas, a mídia e o fps do documento; com `slides`, a agenda da apresentação gravada. Sem som: cues []. Mute Sounds e as Publish Settings não contam, como no original. */
export function movieSoundOf(doc: Doc, channels: MixChannels, slides?: SlideMovie | null): MovieSound {
  const cues = slides ? slideMovieCues(doc, slides) : movieCues({ timelines: doc.timelines, media: doc.media ?? [], fps: doc.frameRate, owner: 0 });
  return { channels, cues, fps: doc.frameRate };
}

/** Um cue na mistura: a primeira amostra do filme e a que vem depois da última (Infinity em Loop). */
interface Voice {
  readonly cue: SoundCue;
  readonly from: number;
  readonly to: number;
}

/** Soma em `out` (a partir de `offset`) as `count` amostras do cue a partir da amostra `first` dele; taxa menor sobe por interpolação linear. */
function mixVoice(out: readonly Float32Array[], offset: number, count: number, voice: Voice, first: number): void {
  const { cue } = voice;
  const rate = SOUND_RATE_HZ[cue.item.rate];
  const step = rate / MIX_HZ;
  const skip = Math.round(cue.from * rate);
  // A última amostra que o cue alcança: depois dela, segura-se o valor (ler adiante voltaria ao começo do som).
  const last = skip + Math.max(1, Math.round((cueUntil(cue) - cue.at) * rate)) - 1;
  const start = Math.min(last, Math.floor(skip + first * step));
  const end = Math.min(last, Math.floor(skip + (first + count - 1) * step) + 1);
  const pcm = soundCuePcm(cue.item, cue.shape, start, end - start + 1);
  const left = pcm[0]!;
  const right = pcm[1] ?? left;
  const top = left.length - 1;
  const mono = out.length === 1;
  for (let c = 0; c < out.length; c++) {
    const target = out[c]!;
    const data = c === 0 ? left : right;
    for (let i = 0; i < count; i++) {
      const at = skip + (first + i) * step - start;
      const whole = Math.floor(at);
      const k = whole < top ? whole : top;
      const next = k < top ? k + 1 : top;
      const t = at - whole;
      let v = data[k]! + (data[next]! - data[k]!) * t;
      if (mono) v = (v + right[k]! + (right[next]! - right[k]!) * t) / 2;
      target[offset + i]! += v;
    }
  }
}

/** Lê a mistura em sequência, da amostra 0 em diante; cada `next` devolve `count` amostras por canal, em −1..1. Depois do último cue, silêncio. */
export function movieMixer(sound: MovieSound): { next(count: number): readonly Float32Array[] } {
  const { cues } = sound;
  let at = 0;
  let coming = 0;
  let live: Voice[] = [];
  return {
    next(count) {
      const out = Array.from({ length: sound.channels }, () => new Float32Array(count));
      const end = at + count;
      // Os cues vêm em ordem de começo: só os que já começaram e ainda soam são percorridos.
      for (; coming < cues.length; coming++) {
        const cue = cues[coming]!;
        const from = Math.round(cue.at * MIX_HZ);
        if (from >= end) break;
        live.push({ cue, from, to: Math.round(cueUntil(cue) * MIX_HZ) });
      }
      for (const v of live) {
        const lo = Math.max(at, v.from);
        const hi = Math.min(end, v.to);
        if (hi > lo) mixVoice(out, lo - at, hi - lo, v, lo - v.from);
      }
      live = live.filter((v) => v.to > end);
      for (const data of out) {
        for (let i = 0; i < count; i++) {
          if (data[i]! > 1) data[i] = 1;
          else if (data[i]! < -1) data[i] = -1;
        }
      }
      at = end;
      return out;
    },
  };
}
