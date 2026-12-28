// Export HTML Canvas: os sons dos Movie Clips na página. As linhas do tempo vivas andam um quadro por tique, sobre as mesmas tabelas que desenham o filme, e cada quadro em que um clipe entra dispara os
// sons dele. Aqui só se decide que quadro de que clipe entra em que tique; que som toca, quando e até onde é de soundPlay.ts. Como o original: a mais nova anda primeiro e a raiz por último, na volta a
// instância que continua dá o quadro 1 de novo, o quadro em que o clipe sai ainda toca. Puro e imutável para fora.
// Numa apresentação cada tela à vista é mais uma linha do tempo viva: chegar dá os sons do ponto em que ela está, sair corta os dela, e a que fica não é tocada.

import type { ButtonPassage } from '../button';
import { buttonStateFrame, type ButtonState } from '../looping';
import { clipBatch, enterSoundFrame, joinSounding, passageSounds, settle, type SoundCue, type SoundKey, type Sounding, type SoundTrack } from '../soundPlay';
import { SOUND_LEAD } from '../soundClock';
import { htmlInstanceKey, htmlPathAt, type HtmlBirths, type HtmlMovie } from './movie';
import { buttonStateIn, type PlayerState } from './player';
import { arrivalKeys, viewChange } from './slideSounds';
import { slideScreenFrame } from './slides';
import type { PageClock, SoundHead } from './sounds';

/** O pedaço do estado do player que decide o estado de um Button. */
export type HeldButton = Pick<PlayerState, 'over' | 'down'>;

/** `from` = o primeiro instante em que um som novo pode começar; `passages` = os sons de Button deste gesto, que saem em `from`. */
export interface ClipInput {
  readonly held: HeldButton;
  readonly from: number;
  /** Só numa apresentação: a antecedência (s) da saída. Só acima de SOUND_LEAD os quadros depois de uma chegada esperam por ela; ausente = não esperam. */
  readonly lead?: number;
  readonly passages?: readonly { readonly track: SoundTrack; readonly passage: ButtonPassage; readonly screen?: number }[];
  /** Só numa apresentação: a parada, desde quando, e o primeiro tique de cada tela. */
  readonly state?: PlayerState;
}

/** Uma instância que um quadro põe: onde, de que símbolo, como e quando nasceu. */
interface Place {
  readonly path: string;
  readonly t: number;
  readonly clip: boolean;
  readonly birth: number;
}

const STATES: readonly ButtonState[] = ['up', 'over', 'down'];

/**
 * Teto das linhas do tempo vivas e das visitas de um tique a quadros 1 dados de novo. Com os três estados vivos, Buttons um dentro do outro crescem como
 * 3 elevado à profundidade; o que passa do teto fica mudo.
 */
const MAX_CLIP_LINES = 4096;

/** O que a página lê uma vez: por símbolo, os keyframes com som por quadro e as instâncias que cada quadro põe, só as que levam a algum som. */
export interface ClipSounds {
  readonly movie: HtmlMovie;
  readonly root: SoundTrack;
  /** Up, Over e Down vivem juntos (ActionScript 3.0). */
  readonly allStates: boolean;
  readonly lengths: readonly number[];
  readonly symbols: readonly ClipSymbol[];
  readonly scenePlaces: Map<string, readonly Place[]>;
  /** Só numa apresentação: uma por tela, na ordem de `slides.screens`. */
  readonly screens: readonly ScreenLine[] | null;
}

interface ScreenLine {
  readonly scene: number;
  readonly parent: number;
  readonly track: SoundTrack;
  readonly keys: ReadonlyMap<number, readonly SoundKey[]>;
}

interface ClipSymbol {
  readonly id: string;
  readonly track: SoundTrack;
  readonly keys: ReadonlyMap<number, readonly SoundKey[]>;
  readonly places: (readonly Place[] | undefined)[];
}

/** Uma linha do tempo viva (um Movie Clip ou um Button). `parent` 0 = a raiz; `slot` = o estado de Button que a tem. */
interface Node {
  readonly line: number;
  readonly key: string;
  readonly t: number;
  readonly parent: number;
  readonly slot: number;
  frame: number;
  /** null num Movie Clip e numa tela. */
  state: ButtonState | null;
  /** A tela em que a linha está. */
  readonly screen?: number;
  /** A linha do tempo da própria tela (`t` = o índice dela). */
  readonly own?: true;
}

/** A chegada de uma tela: o instante da imagem e o primeiro em que a saída aceitou um som dela. */
interface Wait {
  readonly image: number;
  readonly from: number;
}

/** O que vale depois de um tique: a raiz, as linhas vivas (na ordem em que nasceram) e os sons. */
interface Stored {
  readonly tick: number;
  readonly scene: number;
  readonly nodes: ReadonlyMap<number, Node>;
  readonly nextLine: number;
  readonly sounding: Sounding;
  /** A parada à vista; null antes da primeira e fora de uma apresentação. */
  readonly stop: number | null;
  /** Só numa apresentação: por tela à vista, a espera da chegada dela. */
  readonly ready: ReadonlyMap<number, Wait>;
}

/** As linhas do tempo vivas e, dos tiques já entregues que ainda não foram ouvidos, o estado depois de cada um. */
export interface ClipTrail {
  /** O instante do tique 0 no relógio da última chamada; null = ainda não se sabe. */
  readonly t0: number | null;
  readonly held: HeldButton;
  readonly states: readonly Stored[];
  /** O tique da última troca de parada já tratada. */
  readonly since: number;
}

/** As instâncias (Movie Clip ou Button) de um conteúdo, por grupos e conteúdos de Graphic, na ordem de desenho. */
function placesIn(movie: HtmlMovie, ci: number, base: string, births: HtmlBirths | undefined, out: Place[]): void {
  movie.contents[ci]!.e.forEach((ei, j) => {
    const e = movie.elements[ei]!;
    if (e.k === 'b' || e.k === 't') return;
    const path = htmlPathAt(base, j);
    if (e.k === 'g' || e.t === undefined) return placesIn(movie, e.c!, path, births, out);
    out.push({ path, t: e.t, clip: e.r.type === 'movieClip', birth: births?.[path] ?? 0 });
  });
}

const byFrame = (keys: readonly SoundKey[]): Map<number, SoundKey[]> => {
  const out = new Map<number, SoundKey[]>();
  for (const k of keys) {
    const list = out.get(k.frame);
    if (list) list.push(k);
    else out.set(k.frame, [k]);
  }
  return out;
};

export function openClipSounds(movie: HtmlMovie, root: SoundTrack, tracks: ReadonlyMap<string, SoundTrack>, allStates: boolean, screenTracks?: readonly SoundTrack[]): ClipSounds {
  const raw = (t: number, frame: number): Place[] => {
    const symbol = movie.symbols[t]!;
    const ci = symbol.frames[frame]!;
    const out: Place[] = [];
    if (ci >= 0) placesIn(movie, ci, '', symbol.births[frame], out);
    return out;
  };
  const memo = new Map<string, boolean>();
  /** Este símbolo, visto assim, tem som de Movie Clip nele ou dentro. */
  const carries = (t: number, clip: boolean): boolean => {
    const key = `${t}:${clip}`;
    const hit = memo.get(key);
    if (hit !== undefined) return hit;
    memo.set(key, false);
    const symbol = movie.symbols[t]!;
    const n = symbol.frames.length;
    const frames = clip ? symbol.frames.map((_, i) => i) : STATES.map((s) => buttonStateFrame(s, n));
    const found = (clip && tracks.has(symbol.id)) || frames.some((f) => raw(t, f).some((p) => carries(p.t, p.clip)));
    memo.set(key, found);
    return found;
  };
  const symbols = movie.symbols.map((s): ClipSymbol => {
    const track = tracks.get(s.id) ?? { frames: s.frames.length, fps: movie.frameRate, owner: root.owner, keys: [] };
    return { id: s.id, track, keys: byFrame(track.keys), places: [] };
  });
  const screens = screenTracks ? movie.slides!.screens.map((s, i): ScreenLine => ({ scene: s.scene, parent: s.parent, track: screenTracks[i]!, keys: byFrame(screenTracks[i]!.keys) })) : null;
  const c: ClipSounds = { movie, root, allStates, lengths: movie.scenes.map((s) => s.frames.length), symbols, scenePlaces: new Map(), screens };
  // As instâncias que não levam a som nenhum nem entram: mil clipes mudos não custam.
  carriersOf.set(c, { carries, raw });
  return c;
}

const carriersOf = new WeakMap<ClipSounds, { readonly carries: (t: number, clip: boolean) => boolean; readonly raw: (t: number, frame: number) => Place[] }>();

function symbolPlaces(c: ClipSounds, t: number, frame: number): readonly Place[] {
  const cache = c.symbols[t]!.places;
  let list = cache[frame];
  if (!list) {
    const { carries, raw } = carriersOf.get(c)!;
    cache[frame] = list = raw(t, frame).filter((p) => carries(p.t, p.clip));
  }
  return list;
}

/** As instâncias da cena no quadro, de baixo para cima (a última linha primeiro). */
function rootPlaces(c: ClipSounds, scene: number, frame: number): readonly Place[] {
  const key = `${scene}:${frame}`;
  let list = c.scenePlaces.get(key);
  if (!list) {
    const { movie } = c;
    const entry = movie.frames[movie.scenes[scene]!.frames[frame]!]!;
    const out: Place[] = [];
    for (let row = entry.l.length - 1; row >= 0; row--) if (entry.l[row]! > 0) placesIn(movie, entry.l[row]! - 1, `L${row}`, entry.b, out);
    const { carries } = carriersOf.get(c)!;
    c.scenePlaces.set(key, (list = out.filter((p) => carries(p.t, p.clip))));
  }
  return list;
}

/** Um tique em andamento, sobre uma cópia das linhas. `mute`: só se montam as linhas, sem som. `seat`: o quadro em que o clipe nasce (ausente = o 1). */
interface Run {
  readonly c: ClipSounds;
  readonly nodes: Map<number, Node>;
  /** As filhas por pai e estado (pai · 4 + estado), pela chave. */
  readonly kids: Map<number, Map<string, Node>>;
  nextLine: number;
  sounding: Sounding;
  /** Os sons dos clipes deste tique ainda por fechar em `sounding`. */
  batch: ReturnType<typeof clipBatch> | null;
  at: number;
  held: HeldButton;
  /** Visitas de `redo` neste tique. */
  redone: number;
  mute: boolean;
  seat?: (key: string, frames: number) => number;
  /** Numa apresentação: as telas à vista e, das que acabaram de chegar, quais (não recebem o quadro 1 de novo neste tique). */
  view: ReadonlySet<number>;
  arrived: ReadonlySet<number>;
  readonly ready: Map<number, Wait>;
}

function runFrom(c: ClipSounds, from: Stored | null, sounding: Sounding, at: number, held: HeldButton): Run {
  const run: Run = { c, nodes: new Map(), kids: new Map(), nextLine: from?.nextLine ?? 1, sounding, batch: null, at, held, redone: 0, mute: false, view: new Set(), arrived: new Set(), ready: new Map(from?.ready) };
  for (const node of from?.nodes.values() ?? []) attach(run, { ...node });
  return run;
}

function attach(run: Run, node: Node): void {
  run.nodes.set(node.line, node);
  const slot = node.parent * 4 + node.slot;
  let map = run.kids.get(slot);
  if (!map) run.kids.set(slot, (map = new Map()));
  map.set(node.key, node);
}

/** A linha e as de dentro saem; os Streams delas vão para `ended`. */
function remove(run: Run, node: Node, ended: Set<number>): void {
  run.nodes.delete(node.line);
  run.kids.get(node.parent * 4 + node.slot)?.delete(node.key);
  ended.add(node.line);
  for (let slot = 0; slot < STATES.length; slot++) for (const kid of [...(run.kids.get(node.line * 4 + slot)?.values() ?? [])]) remove(run, kid, ended);
}

const batchOf = (run: Run): ReturnType<typeof clipBatch> => (run.batch ??= clipBatch(run.sounding, run.c.root.owner));

/** Fecha o lote: `sounding` passa a ter o que os clipes fizeram. */
function flush(run: Run): void {
  if (!run.batch) return;
  run.sounding = run.batch.done();
  run.batch = null;
}

/** Os sons de um quadro de `line`. Numa tela que chegou e a saída lenta ainda não aceita, eles esperam por ela e guardam a distância da chegada. */
function give(run: Run, track: SoundTrack, keys: readonly SoundKey[], line: number | null, screen: number | undefined): void {
  const wait = screen === undefined ? undefined : run.ready.get(screen);
  if (!wait || wait.from <= run.at) return batchOf(run).enter(track, keys, run.at, line, screen);
  batchOf(run).arrive(track, keys.map((key) => ({ key, skipFrames: 0 })), run.at, wait.from, line, screen!, Math.max(0, run.at - wait.image));
  // O que vem depois neste tique está em outro instante: em outro lote.
  flush(run);
}

function endStreams(run: Run, ended: ReadonlySet<number>): void {
  if (ended.size) batchOf(run).endStreams(ended, run.at);
}

/** Entrar num quadro que põe `places`: a que não existe nasce; numa volta (`again`) a que continua dá o quadro 1 de novo; as que sobram saem. */
function sync(run: Run, parent: number, slot: number, prefix: string, places: readonly Place[], again: boolean): void {
  const map = run.kids.get(parent * 4 + slot);
  if (!places.length && !map?.size) return;
  const keep = new Set<string>();
  for (const p of places) {
    const key = htmlInstanceKey(prefix, p.path, run.c.symbols[p.t]!.id, p.clip ? p.birth : undefined);
    keep.add(key);
    const node = run.kids.get(parent * 4 + slot)?.get(key);
    if (!node) born(run, parent, slot, p, key);
    else if (again) redo(run, p.t, p.clip, node.state, node.screen);
  }
  const ended = new Set<number>();
  for (const [key, node] of [...(run.kids.get(parent * 4 + slot) ?? [])]) if (!keep.has(key)) remove(run, node, ended);
  endStreams(run, ended);
}

function born(run: Run, parent: number, slot: number, p: Place, key: string): void {
  if (run.nodes.size >= MAX_CLIP_LINES) return;
  const n = run.c.symbols[p.t]!.track.frames;
  const screen = run.nodes.get(parent)?.screen;
  const node: Node = { line: run.nextLine++, key, t: p.t, parent, slot, frame: p.clip ? Math.min(run.seat?.(key, n) ?? 0, n - 1) : 0, state: p.clip ? null : buttonStateIn(run.held, key), ...(screen === undefined ? {} : { screen }) };
  attach(run, node);
  if (p.clip) enterClip(run, node, false);
  else for (let s = 0; s < (run.c.allStates ? STATES.length : 1); s++) fillState(run, node, s);
}

/** O conteúdo de um estado vivo de um Button. */
function fillState(run: Run, node: Node, slot: number): void {
  const frame = buttonStateFrame(run.c.allStates ? STATES[slot]! : node.state!, run.c.symbols[node.t]!.track.frames);
  sync(run, node.line, slot, `${node.key}/`, symbolPlaces(run.c, node.t, frame), false);
}

function enterClip(run: Run, node: Node, again: boolean): void {
  const symbol = run.c.symbols[node.t]!;
  sync(run, node.line, 0, `${node.key}/`, symbolPlaces(run.c, node.t, node.frame), again);
  const keys = symbol.keys.get(node.frame);
  if (keys && !run.mute) give(run, symbol.track, keys, node.line, node.screen);
}

/** O quadro 1 dado de novo: os de dentro primeiro, depois os sons, sem linha do tempo nova (o Stream não recomeça). */
function redo(run: Run, t: number, clip: boolean, state: ButtonState | null, screen: number | undefined): void {
  if (run.redone++ >= MAX_CLIP_LINES) return;
  const symbol = run.c.symbols[t]!;
  const n = symbol.track.frames;
  const states = clip ? [] : run.c.allStates ? STATES : [state ?? 'up'];
  const places = clip ? symbolPlaces(run.c, t, 0) : states.flatMap((s) => symbolPlaces(run.c, t, buttonStateFrame(s, n)));
  for (const p of places) redo(run, p.t, p.clip, p.clip ? null : 'up', screen);
  const keys = clip ? symbol.keys.get(0) : undefined;
  if (keys && !run.mute) give(run, symbol.track, keys, null, screen);
}

/** A volta da mãe (ou da raiz): as filhas à vista dão o quadro 1 de novo, em profundidade: os clipes, as telas filhas e os próprios. */
function redoDaughters(run: Run, mother: number): void {
  const screens = run.c.screens!;
  for (let i = screens.length - 1; i > mother; i--) {
    const screen = screens[i]!;
    if (screen.parent !== mother || !run.view.has(i) || run.arrived.has(i)) continue;
    for (const p of rootPlaces(run.c, screen.scene, 0)) redo(run, p.t, p.clip, p.clip ? null : 'up', i);
    redoDaughters(run, i);
    const keys = screen.keys.get(0);
    if (keys) give(run, screen.track, keys, null, i);
  }
}

/** Uma tela que continua à vista no tique `tick`: anda um quadro, como no player; na volta, o quadro 1 do que está dentro é dado de novo. */
function enterScreen(run: Run, node: Node, tick: number, first: number): void {
  const screen = run.c.screens![node.t]!;
  const n = run.c.lengths[screen.scene]!;
  if (n < 2) return;
  node.frame = slideScreenFrame(n, tick, first);
  const again = node.frame === 0;
  if (again) endStreams(run, new Set([node.line]));
  sync(run, node.line, 0, `${node.key}/`, rootPlaces(run.c, screen.scene, node.frame), again);
  if (again) redoDaughters(run, node.t);
  const keys = screen.keys.get(node.frame);
  if (keys) give(run, screen.track, keys, node.line, node.t);
}

/** Os clipes andam um quadro, do mais novo para o mais velho; o que nasce neste tique já entrou no quadro 1. */
function walkClips(run: Run, nodes: readonly Node[]): void {
  for (let k = nodes.length - 1; k >= 0; k--) {
    const node = nodes[k]!;
    if (node.state !== null || node.own || !run.nodes.has(node.line)) continue;
    const n = run.c.symbols[node.t]!.track.frames;
    if (n < 2) continue;
    const again = node.frame === n - 1;
    if (again) {
      endStreams(run, new Set([node.line]));
      node.frame = 0;
    } else node.frame++;
    enterClip(run, node, again);
  }
}

/** Os Buttons que mudaram de estado desde o tique anterior. */
function walkButtons(run: Run): void {
  for (const node of [...run.nodes.values()]) {
    if (node.state === null || !run.nodes.has(node.line)) continue;
    const state = buttonStateIn(run.held, node.key);
    if (state === node.state) continue;
    node.state = state;
    if (!run.c.allStates) {
      fillState(run, node, 0);
      continue;
    }
    // ActionScript 3.0: entrar em Up ou Over refaz aquele estado, apertar refaz os três.
    for (const slot of state === 'down' ? [0, 1, 2] : [STATES.indexOf(state)]) {
      const ended = new Set<number>();
      for (const kid of [...(run.kids.get(node.line * 4 + slot)?.values() ?? [])]) remove(run, kid, ended);
      endStreams(run, ended);
      fillState(run, node, slot);
    }
  }
}

const screenNodes = (run: Run): Node[] => [...run.nodes.values()].filter((n) => n.own);

const stopShown = (c: ClipSounds, stop: number): readonly number[] => viewChange(c.movie, null, stop).arriving;

/**
 * A parada `stop` entra na tela no tique `tick`: primeiro as telas que saem são cortadas, depois as que chegam nascem no quadro que o player diz e dão os sons, da linha mais nova para a mais
 * velha (o clipe antes do dono, a filha antes da mãe). `from` = o primeiro instante em que um som novo pode começar. Sem som quando `mute` (os clipes assentados pela API de teste).
 */
function switchView(run: Run, previous: number | null, stop: number, tick: number, from: number, state: PlayerState, mute: boolean, holds = false): void {
  const c = run.c;
  const { leaving, arriving } = viewChange(c.movie, previous, stop);
  const gone = new Set(leaving);
  for (const i of gone) run.ready.delete(i);
  if (gone.size > 0) {
    const ended = new Set<number>();
    for (const node of screenNodes(run)) if (gone.has(node.t)) remove(run, node, ended);
    endStreams(run, ended);
    batchOf(run).endScreens(gone, run.at);
    flush(run);
  }
  run.view = new Set(stopShown(c, stop));
  run.arrived = new Set(arriving);
  const born0 = run.nextLine;
  run.mute = true;
  // O player já pode estar à frente do tique da troca: os clipes das telas voltam o que andaram a mais.
  run.seat = (key, n) => (((((state.clips.get(key) ?? 0) - (state.tick - tick)) % n) + n) % n);
  for (const i of arriving) {
    if (run.nodes.size >= MAX_CLIP_LINES) break;
    const screen = c.screens![i]!;
    const frame = slideScreenFrame(c.lengths[screen.scene]!, tick, state.show!.first[i]!);
    const node: Node = { line: run.nextLine++, key: `S${i}`, t: i, parent: 0, slot: 0, frame, state: null, screen: i, own: true };
    attach(run, node);
    sync(run, node.line, 0, `${node.key}/`, rootPlaces(c, screen.scene, frame), false);
  }
  run.mute = false;
  delete run.seat;
  if (mute) return;
  if (holds) for (const i of arriving) run.ready.set(i, { image: run.at, from });
  const fresh = [...run.nodes.values()].filter((n) => n.line >= born0).sort((a, b) => b.line - a.line);
  for (const node of fresh) {
    if (node.state !== null) continue;
    const track = node.own ? c.screens![node.t]!.track : c.symbols[node.t]!.track;
    // O clipe segue a regra de quem chega de novo, também na primeira vez: um clipe de um quadro nunca soaria sem isso.
    const keys = arrivalKeys(track, node.frame, !!node.own && state.show!.first[node.t] === tick);
    if (keys.length > 0) batchOf(run).arrive(track, keys, run.at, from, node.line, node.screen!, 0, holds);
  }
  // O que vem depois neste tique está em `run.at`, antes de `from`: em outro lote.
  flush(run);
}

/** O tique `tick` de uma apresentação sobre o de antes: as telas à vista andam; a troca de parada é de switchView. */
function slideStep(c: ClipSounds, previous: Stored | null, sounding: Sounding, tick: number, at: number, held: HeldButton, from: number, holds: boolean, state: PlayerState): Stored {
  const run = runFrom(c, previous, sounding, at, held);
  let stop = previous?.stop ?? null;
  if (stop === null) {
    stop = state.show!.since === 0 ? state.show!.stop : (c.movie.slides!.start ?? 0);
    switchView(run, null, stop, tick, from, state, false, holds);
  } else {
    run.view = new Set(stopShown(c, stop));
    walkClips(run, [...run.nodes.values()]);
    // A filha antes da mãe (a pré-ordem ao contrário).
    for (const node of screenNodes(run).sort((a, b) => b.t - a.t)) enterScreen(run, node, tick, state.show!.first[node.t]!);
  }
  walkButtons(run);
  flush(run);
  return { tick, scene: 0, nodes: run.nodes, nextLine: run.nextLine, sounding: run.sounding, stop, ready: run.ready };
}

/** A cena e o quadro dela do quadro `frame` do filme. */
function positionAt(c: ClipSounds, frame: number): { readonly scene: number; readonly frame: number } {
  let rest = frame;
  for (let scene = 0; scene < c.lengths.length; scene++) {
    if (rest < c.lengths[scene]!) return { scene, frame: rest };
    rest -= c.lengths[scene]!;
  }
  return { scene: 0, frame: 0 };
}

/** O tique `tick`, em que o filme mostra o quadro `movieFrame`, sobre o estado de depois do anterior (null = o primeiro). */
function step(c: ClipSounds, previous: Stored | null, sounding: Sounding, tick: number, movieFrame: number, at: number, held: HeldButton): Stored {
  const run = runFrom(c, previous, sounding, at, held);
  const here = positionAt(c, movieFrame);
  let scene = previous?.scene ?? here.scene;
  if (previous) walkClips(run, [...run.nodes.values()]);
  // Um filme de um quadro entra nele só uma vez.
  if (!previous || c.root.frames > 1) {
    const changed = here.scene !== scene;
    if (changed) {
      const ended = new Set<number>();
      for (const node of [...(run.kids.get(0)?.values() ?? [])]) remove(run, node, ended);
      endStreams(run, ended);
    }
    scene = here.scene;
    sync(run, 0, 0, '', rootPlaces(c, here.scene, here.frame), !changed && !!previous && here.frame === 0);
    flush(run);
    run.sounding = enterSoundFrame(run.sounding, c.root, movieFrame, at);
  }
  walkButtons(run);
  flush(run);
  return { tick, scene, nodes: run.nodes, nextLine: run.nextLine, sounding: run.sounding, stop: null, ready: run.ready };
}

/** O mesmo som marcado de novo (mesma mídia, tipo, instante, ponto, fim e tela). */
const sameCue = (a: SoundCue, b: SoundCue): boolean =>
  a.owner === b.owner && a.item.id === b.item.id && a.kind === b.kind && a.screen === b.screen && Math.abs(a.at - b.at) < 1e-6 && Math.abs(a.from - b.from) < 1e-6 && (a.end === b.end || Math.abs(a.end - b.end) < 1e-6);

/**
 * Os ids das agendas refeitas: o cue igual a um que já estava marcado volta a ter o id dele (quem toca compara por id, e o som não recomeça). `since` = o primeiro id dado no refazer.
 */
function keepIds(states: readonly Stored[], before: Sounding, since: number): Stored[] {
  const used = new Set(states.flatMap((s) => s.sounding.cues.map((c) => c.id)));
  const ids = new Map<number, number>();
  return states.map((s) => {
    const cues = s.sounding.cues.map((c) => {
      if (c.id < since) return c;
      let id = ids.get(c.id);
      if (id === undefined) {
        id = before.cues.find((o) => !used.has(o.id) && sameCue(o, c))?.id ?? c.id;
        ids.set(c.id, id);
        used.add(id);
      }
      return id === c.id ? c : { ...c, id };
    });
    return { ...s, sounding: { cues, nextId: s.sounding.nextId } };
  });
}

/** `now` sem os sons à espera da saída que `stored` não tem: os que um tique posterior deu. */
function withoutLaterWaits(now: Sounding, stored: Sounding): Sounding {
  const had = new Set(stored.cues.map((x) => x.id));
  const cues = now.cues.filter((x) => x.waited !== 'tick' || had.has(x.id));
  return cues.length === now.cues.length ? now : { cues, nextId: now.nextId };
}

const sameHeld = (a: HeldButton, b: HeldButton): boolean => a.over === b.over && a.down === b.down;

/** Como advanceSounds, com os Movie Clips (e, numa apresentação, as telas). Um tique já ouvido nunca é entregue de novo. O mesmo objeto se nada muda. */
export function advanceClipSounds(c: ClipSounds, head: SoundHead, clock: PageClock, now: number, until: number, input: ClipInput): SoundHead {
  const { fps, frames } = c.root;
  const timeOf = (tick: number): number => clock.at + (tick - clock.tick) / fps;
  const movieFrameOf = (tick: number): number => (((clock.frame + tick - clock.tick) % frames) + frames) % frames;
  const { held, from, passages = [], state } = input;
  const slides = !!c.screens && !!state?.show;
  const holds = (input.lead ?? 0) > SOUND_LEAD;
  const make = (previous: Stored | null, sounding: Sounding, tick: number): Stored =>
    slides ? slideStep(c, previous, sounding, tick, timeOf(tick), held, from, holds, state!) : step(c, previous, sounding, tick, movieFrameOf(tick), timeOf(tick), held);
  const trail = head.trail;
  const t0 = timeOf(0);
  let states = trail?.states ?? [];
  // O relógio recomeçou (a imagem atrasou) ou trocou de diferença: os tiques guardados já não valem. Numa apresentação as linhas de cada tique ficam, com a agenda de agora, para uma troca poder partir dele. O som que esperava a saída e o tique não tinha fica fora: refeito a partir dele, sairia duas vezes.
  if (trail && trail.t0 !== null && Math.abs(t0 - trail.t0) > 0.5 / fps && states.length > 1) states = slides ? states.map((s) => ({ ...s, sounding: withoutLaterWaits(head.sounding, s.sounding) })) : states.slice(-1);
  let sounding = head.sounding;
  let next = head.next;
  let since = trail?.since ?? 0;
  const changed = !trail || !sameHeld(trail.held, held);
  const withPassages = (s: Sounding): Sounding => passages.reduce((acc, p) => passageSounds(acc, p.track, p.passage, from, p.screen), s);
  const deliver = (): void => {
    const made = make(states.at(-1) ?? null, sounding, next);
    states = [...states, made];
    sounding = made.sounding;
    next++;
  };
  /** Refaz os tiques guardados de depois de `states[at]` sobre `base`. */
  const redo = (at: number, base: Stored): void => {
    const redone = [...states.slice(0, at), base];
    let previous = base;
    for (let tick = base.tick + 1; tick <= states.at(-1)!.tick; tick++) {
      previous = make(previous, previous.sounding, tick);
      redone.push(previous);
    }
    states = redone;
    sounding = previous.sounding;
  };
  /** O tique da troca de parada já tratada: um refazer não parte de antes dele, que era a parada velha. */
  let floor = slides ? states.findIndex((s) => s.tick === since) : -1;

  if (slides && state!.show!.since !== since) {
    since = state!.show!.since;
    while (next <= since) deliver();
    const found = states.findIndex((s) => s.tick === since);
    const at = Math.max(0, found);
    let base = states[at]!;
    const tn = timeOf(base.tick);
    // O que já tinha começado segue como está (sem o corte marcado à frente); o que começa na troca ou depois é o do tique guardado.
    const past = sounding.cues.filter((x) => x.at < tn - 1e-6).map(({ cut, ...x }): SoundCue => (cut === undefined || cut > tn + 1e-6 ? x : { ...x, cut }));
    const atTick = base.sounding.cues.filter((x) => x.at >= tn - 1e-6 && x.at <= tn + 1e-6);
    // A chegada de uma troca anterior ou a passagem do mouse que ainda esperava a saída: a tela pode continuar à vista. Só a marcada, porque com o relógio recomeçado o tique guardado tem a agenda inteira.
    const waiting = base.sounding.cues.filter((x) => x.waited && x.at > tn + 1e-6);
    // A passagem entra a partir do primeiro tique ainda audível, que pode ser depois deste: essa só a agenda de agora a tem.
    const stored = new Set(base.sounding.cues.map((x) => x.id));
    const passed = sounding.cues.filter((x) => x.waited === 'gesture' && x.at >= tn - 1e-6 && !stored.has(x.id)).map(({ cut, ...x }): SoundCue => x);
    const before = sounding;
    const run = runFrom(c, base, { cues: [...past, ...atTick, ...waiting, ...passed], nextId: sounding.nextId }, tn, held);
    switchView(run, base.stop, state!.show!.stop, base.tick, from, state!, false, holds);
    flush(run);
    base = { ...base, nodes: run.nodes, nextLine: run.nextLine, sounding: withPassages(run.sounding), stop: state!.show!.stop, ready: run.ready };
    redo(at, base);
    states = keepIds(states, before, before.nextId);
    sounding = states.at(-1)!.sounding;
    floor = at;
  } else {
    const last = states.at(-1);
    if (last && (passages.length || (changed && [...last.nodes.values()].some((n) => n.state !== null)))) {
      // Refaz do primeiro tique que ainda pode ser ouvido, a partir do estado guardado antes dele.
      const first = Math.ceil((from - t0) * fps - 1e-6);
      const at = Math.max(0, floor, Math.min(states.length - 1, first - 1 - states[0]!.tick));
      // Os ids seguem do maior já usado: quem toca compara por id.
      const start: Sounding = { cues: states[at]!.sounding.cues, nextId: sounding.nextId };
      const before = sounding;
      redo(at, { ...states[at]!, sounding: withPassages(start) });
      if (slides) {
        states = keepIds(states, before, before.nextId);
        sounding = states.at(-1)!.sounding;
      }
    } else if (passages.length) sounding = withPassages(sounding);
  }

  while (timeOf(next) < until) deliver();
  // Ficam o tique anterior ao da tela e os seguintes.
  const keep = states.findIndex((s) => s.tick >= clock.tick - 1);
  if (keep !== 0 && states.length > 1) states = states.slice(keep < 0 ? -1 : keep);
  sounding = settle(sounding, now);
  if (sounding === head.sounding && next === head.next && !changed && states === trail!.states && t0 === trail!.t0 && since === trail!.since) return head;
  return { sounding, next, trail: { t0, held, states, since } };
}

/** joinSounding em `sounding` e em cada estado guardado. `lead` = a antecedência da saída que abriu: numa rápida as esperas das chegadas acabam. */
export function joinClipHead(head: SoundHead, by: number, at: number, fresh = Infinity, lead = Infinity): SoundHead {
  const sounding = joinSounding(head.sounding, by, at, fresh);
  const { trail } = head;
  if (!trail) return { sounding, next: head.next };
  const states = trail.states.map((s) => ({ ...s, sounding: joinSounding(s.sounding, by, at, fresh), ready: new Map((lead > SOUND_LEAD ? [...s.ready] : []).map(([screen, w]) => [screen, { image: w.image + by, from: Math.max(at, w.from + by) }])) }));
  return { sounding, next: head.next, trail: { ...trail, t0: trail.t0 === null ? null : trail.t0 + by, states } };
}

/** Depois de pause() ou seek() da API de teste: os clipes (e as telas à vista) nos quadros em que o player os tem no tique dado; o próximo a entregar é o seguinte. */
export function seatClipHead(c: ClipSounds, head: SoundHead, state: PlayerState): SoundHead {
  const held: HeldButton = { over: state.over, down: state.down };
  const run = runFrom(c, null, head.sounding, 0, held);
  let stop: number | null = null;
  if (c.screens && state.show) {
    stop = state.show.stop;
    switchView(run, null, stop, state.tick, 0, state, true);
  } else {
    run.mute = true;
    run.seat = (key) => state.clips.get(key) ?? 0;
    sync(run, 0, 0, '', rootPlaces(c, state.scene, state.frame), false);
  }
  const stored: Stored = { tick: state.tick, scene: state.scene, nodes: run.nodes, nextLine: run.nextLine, sounding: head.sounding, stop, ready: run.ready };
  return { sounding: head.sounding, next: state.tick + 1, trail: { t0: null, held, states: [stored], since: state.show?.since ?? 0 } };
}

/** Para os testes: chave do player → quadro de cada clipe vivo depois do último tique entregue. */
export function clipFramesOf(head: SoundHead): ReadonlyMap<string, number> {
  const out = new Map<string, number>();
  for (const node of head.trail?.states.at(-1)?.nodes.values() ?? []) if (node.state === null && !node.own) out.set(node.key, node.frame);
  return out;
}
