// Export HTML Canvas de uma apresentação: que sons uma tela dá quando chega à vista e que telas saem e chegam numa troca de parada. O original toca o som das telas escondido desde o começo do
// filme e não o para; aqui o som começa quando a tela aparece e para quando ela sai. Quem anda as telas à vista é clipSounds.ts. Puro.

import type { ArrivalKey, SoundTrack } from '../soundPlay';
import type { HtmlMovie } from './movie';

/**
 * Os keyframes que uma tela (ou um Movie Clip dentro dela) dá ao chegar no quadro `frame` (de 0): na primeira vez os que começam até ele, senão os do trecho em que a timeline está. O Stream
 * só o do trecho, com o ponto. Na ordem em que começam, para um Stop posterior calar o Event que o precede.
 */
export function arrivalKeys(track: Pick<SoundTrack, 'frames' | 'keys'>, frame: number, firstTime: boolean): readonly ArrivalKey[] {
  return track.keys
    .filter((k) => k.frame <= frame && ((firstTime && k.sound.sync !== 'stream') || frame < k.frame + k.duration))
    .map((key) => ({ key, skipFrames: key.sound.sync === 'stream' ? frame - key.frame : 0 }));
}

/** O que muda à vista entre duas paradas (índices em `slides.stops`; `from` null = nada à vista antes). */
export function viewChange(movie: HtmlMovie, from: number | null, to: number): { readonly leaving: readonly number[]; readonly arriving: readonly number[] } {
  const shown = (stop: number): readonly number[] => movie.slides!.stops[Math.min(Math.max(0, stop), movie.slides!.stops.length - 1)]!.shown;
  const before = from === null ? [] : shown(from);
  const after = shown(to);
  return { leaving: before.filter((i) => !after.includes(i)), arriving: after.filter((i) => !before.includes(i)) };
}
