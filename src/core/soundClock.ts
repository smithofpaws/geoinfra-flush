// O relógio da imagem que segue o som: a leitura do relógio de saída diz que instante do som se ouve agora, e a reprodução conta os quadros por
// ele. Puro: a leitura e o performance.now entram como números.

/** O instante do contexto de áudio (s) que se ouve no instante `performanceTime` (ms). */
export interface OutputStamp {
  readonly contextTime: number;
  readonly performanceTime: number;
}

/**
 * O instante do contexto (s) que se ouve em `now` (ms de performance.now). null enquanto a leitura vem zerada: na primeira depois de a saída abrir o
 * contextTime já andou e o performanceTime ainda é 0, e somar o tempo da página dava um instante quase 1 s à frente. Sem referência a nada de fora: a
 * gravação dos testes a leva como texto para dentro da página.
 */
export function heardNow(stamp: OutputStamp, now: number): number | null {
  return stamp.contextTime > 0 && stamp.performanceTime > 0 ? stamp.contextTime + (now - stamp.performanceTime) / 1000 : null;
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

/** Duas leituras a menos disto (s) uma da outra são a mesma: firme, a leitura oscila até 4 ms para cada lado. */
export const SAME_READING = 0.01;
/** O som abre com estas leituras e este tempo (ms) desde a primeira. */
export const OPEN_READINGS = 5;
export const OPEN_AFTER_MS = 100;
/** Uma saída que não firmou a esta altura (ms) toca com a leitura que houver. */
export const OPEN_LIMIT_MS = 1000;
/** O instante do contexto que andou mais que isto (s) está sendo ouvido: parado, ele treme até 0,5 ms. */
const CONTEXT_MOVED = 0.002;

/** O relógio da saída enquanto ela se enche: até o som começar a ser ouvido, o instante do contexto fica parado e a diferença entre os relógios desce um passo por vez. */
export interface OutputOpening {
  /** ms: quando veio a primeira leitura, e ela. */
  readonly since: number;
  readonly first: OutputStamp;
  /** ms que o relógio da saída andou desde a primeira leitura (`performanceTime`). */
  readonly span: number;
  readonly count: number;
  /** As últimas leituras iguais à mais nova (contexto − performance.now, s), no máximo OPEN_READINGS. */
  readonly level: readonly number[];
  /** O instante do contexto já andou: há som sendo ouvido, e a leitura é a de verdade. */
  readonly firm: boolean;
}

/** A mediana de `level`. */
export const levelOf = (o: OutputOpening): number => [...o.level].sort((a, b) => a - b)[o.level.length >> 1]!;

/** Uma leitura válida (contextTime > 0). */
export function trackOutputOpening(o: OutputOpening | null, stamp: OutputStamp, now: number): OutputOpening {
  const reading = stamp.contextTime - stamp.performanceTime / 1000;
  if (!o) return { since: now, first: stamp, span: 0, count: 1, level: [reading], firm: false };
  const firm = o.firm || stamp.contextTime - o.first.contextTime > CONTEXT_MOVED;
  // Na leitura que firma, o que veio antes sai: uma última queda pequena não fica misturada.
  const restart = (firm && !o.firm) || Math.abs(reading - levelOf(o)) > SAME_READING;
  const level = restart ? [reading] : [...o.level, reading].slice(-OPEN_READINGS);
  return { since: o.since, first: o.first, span: stamp.performanceTime - o.first.performanceTime, count: o.count + 1, level, firm };
}

/** A diferença com que o som abre agora, ou null para esperar. */
export function openingDifference(o: OutputOpening, now: number): number | null {
  const waited = now - o.since;
  if (o.count < OPEN_READINGS || waited < OPEN_AFTER_MS) return null;
  // A saída que ainda está parada depois de OPEN_AFTER_MS do relógio dela não firmou nesse tempo. Pelo relógio da saída, não por `now`: o carimbo
  // de uma volta pesada é mais velho que a leitura feita nela.
  if (!o.firm && waited < OPEN_LIMIT_MS && o.span > OPEN_AFTER_MS) return null;
  return levelOf(o);
}

/** A espera pelo fim de um som. O relógio do contexto anda em passos: o temporizador que dispara na hora certa ainda pode lê-lo antes do fim. */
export interface SoundEnd {
  /** O fim do som (s do contexto). */
  readonly at: number;
  /** A última leitura do relógio do contexto (s). */
  readonly contextTime: number;
  /** performance.now (ms) da última vez em que contextTime andou. */
  readonly movedAt: number;
  /** Daqui a quantos ms reler. */
  readonly waitMs: number;
}

/** Sem o relógio andar por este tanto a saída sumiu, e o som é dado por encerrado. */
export const SOUND_END_STALL_MS = 2000;
/** A releitura mais curta: não girar em falso dentro de um passo do relógio. */
const SOUND_END_RECHECK_MS = 10;

// Para cima: o setTimeout corta a fração.
const msUntil = (at: number, contextTime: number): number => Math.ceil((at - contextTime) * 1000);

/** Começa a espera; `waitMs` vai até o fim do som. */
export function awaitSoundEnd(at: number, contextTime: number, perf: number): SoundEnd {
  return { at, contextTime, movedAt: perf, waitMs: Math.max(0, msUntil(at, contextTime)) };
}

/** Uma releitura: null = acabou (o relógio chegou ao fim, ou está parado há SOUND_END_STALL_MS); senão a espera seguinte. */
export function checkSoundEnd(e: SoundEnd, contextTime: number, perf: number): SoundEnd | null {
  if (contextTime >= e.at) return null;
  const movedAt = contextTime > e.contextTime ? perf : e.movedAt;
  if (perf - movedAt >= SOUND_END_STALL_MS) return null;
  const waitMs = Math.min(SOUND_END_STALL_MS, Math.max(SOUND_END_RECHECK_MS, msUntil(e.at, contextTime)));
  return { at: e.at, contextTime, movedAt, waitMs };
}

/** O instante de performance.now (ms) em que `at` (s do contexto) é ouvido. */
export const heardAt = (c: SoundClock, at: number): number => at * 1000 + c.offset;

/** A antecedência (s) de um som novo; numa saída lenta ela cresce com o passo do relógio. */
export const SOUND_LEAD = 0.05;
/** As amostras são calculadas em blocos deste tamanho (s). */
const BLOCK_SECONDS = 128 / 44100;
/** O passo (s) suposto quando a saída não o declara e ainda não há medida: o maior já medido (15 blocos). */
export const UNKNOWN_STEP = 15 * BLOCK_SECONDS;
/** Uma altura maior que isto (s) não é um passo: a saída abriu, parou ou foi trocada. */
export const MAX_STEP = 0.1;
/** ms sem contar depois de cada (re)começo: ao abrir, a saída se enche aos saltos. */
const PACE_SETTLE_MS = 200;
const PACE_WINDOW_MS = 2000;

/** O relógio do contexto menos o performance.now sobe num salto e desce devagar: a altura desse dente é o passo da saída. */
export interface OutputPace {
  /** ms: quando a janela de 2 s começa a contar. */
  readonly since: number;
  readonly low: number;
  readonly high: number;
  /** A altura da janela anterior (s); null = nenhuma completa. */
  readonly before: number | null;
}

const newPace = (perf: number): OutputPace => ({ since: perf + PACE_SETTLE_MS, low: Infinity, high: -Infinity, before: null });

/** Uma leitura (`contextTime` em s, `perf` em ms, lidos juntos). O mesmo objeto se nada muda. */
export function trackOutputPace(p: OutputPace | null, contextTime: number, perf: number): OutputPace {
  if (!p) return newPace(perf);
  if (perf < p.since) return p;
  const difference = contextTime - perf / 1000;
  if (perf - p.since >= PACE_WINDOW_MS && p.high >= p.low) return { since: perf, low: difference, high: difference, before: p.high - p.low };
  const low = Math.min(p.low, difference);
  const high = Math.max(p.high, difference);
  if (high - low > MAX_STEP) return newPace(perf);
  return low === p.low && high === p.high ? p : { ...p, low, high };
}

/** O passo (s): o declarado (`baseLatency`) em blocos inteiros, para cima, ou o medido, se passa dele em mais de 1/4. */
export function outputStep(declared: number | undefined, p: OutputPace | null): number {
  const height = !p || p.before === null ? 0 : Math.max(p.before, p.high - p.low);
  // Altura de até um bloco não é medida: uma janela com uma leitura só dá 0.
  const measured = height > BLOCK_SECONDS * 1.001 ? height : null;
  // Um bloco só não diz nada: há navegador que responde sempre isso.
  const said = declared !== undefined && declared > BLOCK_SECONDS * 1.001 ? Math.ceil(declared / BLOCK_SECONDS - 0.001) * BLOCK_SECONDS : null;
  if (said === null) return measured ?? UNKNOWN_STEP;
  return measured !== null && measured > said * 1.25 ? measured : said;
}

/** Dois passos (um para a saída andar enquanto o som é preparado, outro de sobra) e um bloco de arredondamento, nunca menos que SOUND_LEAD. */
export function soundLead(step: number): number {
  return Math.max(SOUND_LEAD, 2 * step + BLOCK_SECONDS);
}
