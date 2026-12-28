// Export HTML Canvas: o som da página. O navegador só deixa tocar depois de um gesto: até lá a agenda anda muda, no relógio da imagem, e nenhum AudioContext existe. No gesto a saída abre e o
// som entra no ponto em que estaria, como um vídeo mudo que se liga. Que som toca é de soundPlay.ts, o que toca é o motor do programa: aqui só se ligam os dois relógios.
// Numa apresentação o som começado do gesto em diante não perde o começo: o avanço de slide que libera a saída é ouvido inteiro.

import { buttonPassages, type ButtonPassage } from '../../core/button';
import { levelOf, OPEN_LIMIT_MS, OPEN_READINGS, openingDifference, SAME_READING, trackOutputOpening, type OutputOpening } from '../../core/soundClock';
import { advanceClipSounds, joinClipHead, seatClipHead, type HeldButton } from '../../core/htmlCanvas/clipSounds';
import type { HtmlMovie } from '../../core/htmlCanvas/movie';
import { buttonSymbolOf, type PlayerState } from '../../core/htmlCanvas/player';
import { advanceSounds, fillHtmlSounds, openHtmlSounds, SOUND_HEAD_SECONDS, type PageClock, type PageMp3Decoder, type SoundHead } from '../../core/htmlCanvas/sounds';
import { haltPlaybackSounds, joinSounding, passageSounds, SILENT, type Sounding, type SoundTrack } from '../../core/soundPlay';
import type { SoundEngine } from '../soundEngine';

// Enquanto a saída se enche nada se ouve e a leitura dos relógios vem um ou dois passos a mais, descendo em degraus (43 ms cada no Linux medido):
// quando ela vale é de soundClock.ts.

/** Depois de aberta, a diferença fica fixa e só é trocada se passar disto, para o som não oscilar com a leitura. */
const DRIFT_SECONDS = 0.05;
/** Numa abertura ainda não confirmada a troca é mais estreita: nela o que se corrige é o erro da leitura parada. */
const UNCONFIRMED_DRIFT_SECONDS = 0.005;

export interface PageSoundState {
  readonly on: boolean;
  /** Só com `on`: o instante do contexto de áudio em que o quadro 1 da primeira volta foi (ou teria sido) ouvido, e quando a saída abriu. */
  readonly origin?: number;
  readonly since?: number;
  /** Só com `on`: a antecedência (s) de um som novo nesta saída. */
  readonly lead?: number;
  /** Só com `on`: a diferença em vigor, instante do contexto menos performance.now (s). */
  readonly offset?: number;
  /** Só numa apresentação com `on`: cada chegada a uma parada, com o instante da imagem e o primeiro em que um som dela pôde começar (contexto de áudio). */
  readonly visits?: readonly { readonly stop: number; readonly at: number; readonly from: number }[];
}

export interface PageSound {
  /** A cada volta do laço, depois dos tiques. `clock.at` e `now` em ms de performance.now; `state` é o do player no tique de `clock`. */
  follow(clock: PageClock, now: number, state: PlayerState): void;
  pointer(before: PlayerState, after: PlayerState): void;
  gesture(): void;
  /** pause() e seek() da API de teste: o Stream para, o Event vai ao fim. */
  halt(): void;
  state(): PageSoundState;
}

/** Numa apresentação a chave de um Button começa pela tela dele. */
const screenOf = (key: string): { readonly screen?: number } => {
  const found = /^S(\d+)\//.exec(key);
  return found ? { screen: Number(found[1]) } : {};
};

/** null sem `movie.sound`. Começa a decodificar na hora. */
export function createPageSound(movie: HtmlMovie, deps: { readonly engine: SoundEngine; readonly decodeMp3: PageMp3Decoder }): PageSound | null {
  const opened = openHtmlSounds(movie);
  if (!opened) return null;
  const { engine } = deps;
  let filled = false;
  void fillHtmlSounds(movie, opened, deps.decodeMp3).then(() => (filled = true));

  let head: SoundHead = { sounding: SILENT, next: 0 };
  /** A lista que o motor já recebeu. */
  let applied: Sounding = SILENT;
  let gestured = false;
  /** Instante do contexto − instante de performance.now, em s; null = a saída ainda não abriu (os cues estão no relógio de performance.now). */
  let offset: number | null = null;
  let since = 0;
  let origin = 0;
  let opening: OutputOpening | null = null;
  /** performance.now desde que o contexto anda sem dar leitura alguma. */
  let running: number | null = null;
  /** As passagens de Button feitas depois do gesto e antes de a saída abrir: tocam do começo quando ela abre. */
  const waiting: { readonly track: SoundTrack; readonly passage: ButtonPassage; readonly screen?: number }[] = [];
  const slides = !!movie.sound?.screens;
  /** Numa apresentação: o que começa daqui em diante (relógio de performance.now, s) toca inteiro mesmo com a saída abrindo depois. */
  let fresh = Infinity;
  /** A troca de parada que a agenda já viu, e as chegadas (`at` em s de performance.now; `from` no contexto, null = antes de a saída abrir). */
  let seen: number | null = null;
  const visits: { stop: number; at: number; from: number | null }[] = [];
  let resync = false;
  let lastNow = 0;
  /** A abertura feita com uma leitura ainda não confirmada: a agenda muda de antes dela, para voltar a ela. */
  let undo: {
    readonly head: SoundHead;
    readonly seen: number | null;
    readonly held: HeldButton;
    readonly visits: number;
    readonly waiting: typeof waiting;
    readonly pointed: { readonly clock: PageClock | null; readonly now: number; readonly state: PlayerState; readonly passages: typeof waiting }[];
  } | null = null;
  /** Só com clipes: o relógio da última volta e o ponteiro que a agenda já viu. */
  let lastClock: PageClock | null = null;
  let held: HeldButton = { over: null, down: null };
  const { clips } = opened;

  /** Com clipes a agenda anda as linhas do tempo deles; o Button muda também sem o ponteiro andar (um tween). */
  const advanceClips = (clock: PageClock, now: number, state: PlayerState, passages: typeof waiting): void => {
    const shift = offset ?? 0;
    const at = now / 1000 + shift;
    const switched = slides && state.show!.since !== seen;
    const changed = switched || passages.length > 0 || state.over !== held.over || state.down !== held.down;
    held = { over: state.over, down: state.down };
    // A saída só é perguntada quando há algo a refazer.
    const from = changed && offset !== null ? engine.start() : at;
    if (switched) {
      seen = state.show!.since;
      visits.push({ stop: state.show!.stop, at: clock.at / 1000 + (seen - clock.tick) / opened.movie.fps, from: offset === null ? null : from });
    }
    head = advanceClipSounds(clips!, head, { tick: clock.tick, frame: clock.frame, at: clock.at / 1000 + shift }, at, at + SOUND_HEAD_SECONDS, { held, from, passages, ...(slides ? { state, lead: offset === null ? Infinity : engine.lead() } : {}) });
  };

  const apply = (): void => {
    if (offset === null || head.sounding === applied) return;
    applied = head.sounding;
    engine.apply('stage', applied.cues);
  };

  const open = (difference: number, clock: PageClock): void => {
    undo = opening?.firm ? null : { head, seen, held, visits: visits.length, waiting: [...waiting], pointed: [] };
    offset = difference;
    since = engine.start();
    origin = clock.at / 1000 + difference - clock.tick / opened.movie.fps;
    // Com clipes as passagens que esperavam entram na volta em curso.
    if (clips) head = joinClipHead(head, difference, since, fresh, engine.lead());
    else {
      let sounding = joinSounding(head.sounding, difference, since);
      for (const w of waiting.splice(0)) sounding = passageSounds(sounding, w.track, w.passage, since);
      head = { sounding, next: head.next };
    }
  };

  /** Volta à agenda de antes de abrir. Tudo o que `open` pediu começa em `since` ou depois, então nada disso chegou a soar. */
  const cancel = (u: NonNullable<typeof undo>): void => {
    engine.apply('stage', []);
    applied = SILENT;
    ({ head, seen, held } = u);
    visits.length = u.visits;
    waiting.splice(0, waiting.length, ...u.waiting);
    offset = null;
    undo = null;
    // Os gestos do ponteiro feitos com a abertura em pé, como os veria quem não abriu.
    for (const p of u.pointed) {
      waiting.push(...p.passages);
      if (clips && p.clock) advanceClips(p.clock, p.now, p.state, []);
    }
  };

  /** Com o som aberto: desfaz a abertura cuja leitura ainda mudou antes de o primeiro som, ou troca a diferença que fugiu. */
  const settle = (o: OutputOpening, now: number): void => {
    const level = levelOf(o);
    const off = Math.abs(level - offset!);
    // A folga de meia antecedência deixa mais de um passo até `since`: a saída não o alcança entre esta leitura e a parada dos nós.
    if (undo && off > SAME_READING && now - o.since < OPEN_LIMIT_MS && engine.now() < since - engine.lead() / 2) return cancel(undo);
    if (!o.firm || o.level.length < OPEN_READINGS) return;
    if (off > (undo ? UNCONFIRMED_DRIFT_SECONDS : DRIFT_SECONDS)) offset = level;
    undo = null;
  };

  const gesture = (): void => {
    // Sem saída de áudio a página segue muda, sem erro.
    if (!engine.tap()) return;
    engine.start();
    if (!gestured && slides) fresh = movie.sound!.auto ? -Infinity : lastNow / 1000;
    gestured = true;
  };
  // Só o Test Movie: a saída abre sem esperar um gesto.
  if (movie.sound!.auto) gesture();

  return {
    follow(clock, now, state) {
      lastNow = now;
      lastClock = clock;
      if (resync) {
        resync = false;
        head = clips ? seatClipHead(clips, head, state) : { sounding: head.sounding, next: clock.tick + 1 };
        held = { over: state.over, down: state.down };
      }
      if (gestured) {
        const stamp = engine.stamp();
        if (stamp && stamp.contextTime > 0) opening = trackOutputOpening(opening, stamp, now);
        if (offset !== null && opening) settle(opening, now);
        if (offset === null) {
          if (!opening && engine.now() > 0) running ??= now;
          // Uma saída que anda sem nunca dar leitura toca pelo relógio do contexto.
          const blind = running !== null && now - running >= OPEN_LIMIT_MS;
          const difference = opening ? openingDifference(opening, now) : blind ? engine.now() - now / 1000 : null;
          if (difference !== null && filled) open(difference, clock);
        }
      }
      if (clips) advanceClips(clock, now, state, offset === null ? [] : waiting.splice(0));
      else {
        const shift = offset ?? 0;
        const at = now / 1000 + shift;
        head = advanceSounds(opened.movie, head, { tick: clock.tick, frame: clock.frame, at: clock.at / 1000 + shift }, at, at + SOUND_HEAD_SECONDS);
      }
      apply();
    },
    pointer(before, after) {
      if (!gestured) return;
      const same = (a: string | null, b: string | null): boolean => a === b;
      const passages: typeof waiting = [];
      for (const { target, passage } of buttonPassages<string>({ over: before.over, held: before.down }, { over: after.over, held: after.down }, same)) {
        const track = opened.buttons.get(buttonSymbolOf(target));
        if (!track) continue;
        if (offset === null) waiting.push({ track, passage, ...screenOf(target) });
        else passages.push({ track, passage, ...screenOf(target) });
      }
      undo?.pointed.push({ clock: resync ? null : lastClock, now: lastNow, state: after, passages });
      // Parada (ou antes da primeira volta) não há linha do tempo a refazer: a passagem só toca.
      if (clips && lastClock && !resync) advanceClips(lastClock, lastNow, after, passages);
      else for (const p of passages) head = { ...head, sounding: passageSounds(head.sounding, p.track, p.passage, engine.start()) };
      apply();
    },
    gesture,
    halt() {
      head = { ...head, sounding: haltPlaybackSounds(head.sounding, offset === null ? lastNow / 1000 : engine.now()) };
      resync = true;
      undo = null;
      apply();
    },
    state() {
      if (offset === null) return { on: false };
      const lead = engine.lead();
      if (!slides) return { on: true, origin, since, lead, offset };
      const at = offset;
      return { on: true, origin, since, lead, offset, visits: visits.map((v) => ({ stop: v.stop, at: v.at + at, from: Math.max(v.at + at, v.from ?? since) })) };
    },
  };
}
