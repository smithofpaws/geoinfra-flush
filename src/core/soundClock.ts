// O relógio da imagem que segue o som: a leitura do relógio de saída diz que instante do som se ouve agora, e a reprodução conta os quadros por
// ele. Puro: a leitura e o performance.now entram como números.

/** O instante do contexto de áudio (s) que se ouve no instante `performanceTime` (ms). */
export interface OutputStamp {
  readonly contextTime: number;
  readonly performanceTime: number;
}

export interface SoundClock {
  /** ms de performance.now − ms do contexto, do som ouvido. */
  readonly offset: number;
  readonly contextTime: number;
  /** performance.now da última vez em que contextTime andou. */
  readonly movedAt: number;
  readonly perf: number;
}

/** Com o som parado há mais que isto a imagem deixa de esperar por ele (saída de áudio que sumiu não trava a reprodução). */
export const SOUND_STALL_MS = 500;

const offsetOf = (s: OutputStamp): number => s.performanceTime - s.contextTime * 1000;

export function startSoundClock(stamp: OutputStamp, perf: number): SoundClock {
  return { offset: offsetOf(stamp), contextTime: stamp.contextTime, movedAt: perf, perf };
}

export function trackSoundClock(c: SoundClock, stamp: OutputStamp, perf: number): SoundClock {
  // O deslocamento de quem espera: o instante do contexto que a imagem vê fica parado.
  const waiting = c.offset + (perf - c.perf);
  // A imagem não anda para trás: o deslocamento novo não passa do de quem espera.
  if (stamp.contextTime > c.contextTime) return { offset: Math.min(offsetOf(stamp), waiting), contextTime: stamp.contextTime, movedAt: perf, perf };
  return { ...c, offset: perf - c.movedAt < SOUND_STALL_MS ? waiting : c.offset, perf };
}

/** O instante de performance.now (ms) em que `at` (s do contexto) é ouvido. */
export const heardAt = (c: SoundClock, at: number): number => at * 1000 + c.offset;
