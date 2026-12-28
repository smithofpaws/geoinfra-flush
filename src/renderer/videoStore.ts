// As imagens dos quadros dos vídeos embutidos, decodificadas sob demanda (sem React, sem Electron e sem iframe: o desenho vai para o Worker das
// exportações e para a página do HTML Canvas). Quem decodifica é a fonte instalada (a página do Ruffle na janela, o pedido à janela no Worker).
// Cada imagem tem 1 pixel de borda repetida em volta, e a soma dos bytes guardados não passa do teto.

import { videoIndex, videoItemOf, VIDEO_WINDOW_BYTES, type VideoWant } from '../core/videoFrames';
import type { MediaItem } from '../core/document';
import { ImageLru } from '../core/frameCache';

/** O pedido leva a stream: os ids de mídia se repetem entre documentos. */
export interface VideoRequest extends VideoWant {
  readonly stream: Uint8Array;
  readonly name: string;
}

export interface VideoSource {
  /** Pede os quadros, na ordem. O pedido novo substitui o que ainda não começou. */
  want(list: readonly VideoRequest[]): void;
}

export interface VideoDrawn {
  readonly wants: readonly VideoWant[];
  readonly missing: boolean;
}

/** A imagem pronta de um quadro, com a borda (width e height são os do vídeo, sem ela). */
export interface VideoPicture {
  readonly image: CanvasImageSource;
  readonly width: number;
  readonly height: number;
  /** false = é outro quadro do vídeo, enquanto o certo não chega. */
  readonly exact: boolean;
}

type Bitmap = CanvasImageSource & { readonly width: number; readonly height: number; close?(): void };

let source: VideoSource | null = null;
let budget = VIDEO_WINDOW_BYTES;

/** Um número por stream (os ids de mídia se repetem entre documentos). */
const streamIds = new WeakMap<Uint8Array, number>();
let nextStream = 0;
const sidOf = (stream: Uint8Array): number => {
  let id = streamIds.get(stream);
  if (id === undefined) streamIds.set(stream, (id = ++nextStream));
  return id;
};
const keyOf = (sid: number, frame: number): string => `${sid}:${frame}`;

/** Os quadros guardados de cada stream (para a imagem provisória). */
const held = new Map<number, Set<number>>();
const failed = new Map<number, Set<number>>();

function release(image: Bitmap, key: string): void {
  const [sid, frame] = key.split(':').map(Number) as [number, number];
  held.get(sid)?.delete(frame);
  image.close?.();
}
/** Os quadros que alguém está desenhando, contados: eles não saem do guardado, nem acima do teto. */
const holds = new Map<string, number>();
const newCache = (): ImageLru<Bitmap> => new ImageLru<Bitmap>(budget, release, (key) => holds.has(key));
let cache = newCache();

function hold(keys: Iterable<string>): void {
  for (const key of keys) holds.set(key, (holds.get(key) ?? 0) + 1);
}
function unhold(keys: Iterable<string>): void {
  for (const key of keys) {
    const n = holds.get(key);
    if (n === undefined) continue;
    if (n > 1) holds.set(key, n - 1);
    else holds.delete(key);
  }
}

/** Um pedido com a chave do guardado. */
interface Asked {
  readonly key: string;
  readonly request: VideoRequest;
}
type Keyed = Map<string, VideoRequest>;

interface Waiter {
  /** O que ele segura; `resolve` quando tudo chegou ou falhou. */
  readonly wants: Keyed;
  readonly ahead: Keyed;
  resolve(): void;
}
const waiters = new Set<Waiter>();

const streamOf = (media: readonly MediaItem[], mediaId: string): Uint8Array | undefined => videoItemOf(media, mediaId)?.stream;
/** A stream é resolvida na hora do pedido, pela mídia de quem pede: nunca pela de quem pediu por último. */
function asked(wants: readonly VideoWant[], media: readonly MediaItem[]): Asked[] {
  const out: Asked[] = [];
  for (const { mediaId, frame } of wants) {
    const item = videoItemOf(media, mediaId);
    if (item) out.push({ key: keyOf(sidOf(item.stream), frame), request: { mediaId, frame, stream: item.stream, name: item.name } });
  }
  return out;
}
const isFailed = (sid: number, frame: number): boolean => failed.get(sid)?.has(frame) ?? false;
const settled = (sid: number, frame: number): boolean => cache.has(keyOf(sid, frame)) || isFailed(sid, frame);
const done = (request: VideoRequest): boolean => settled(sidOf(request.stream), request.frame);
const unsettled = (list: readonly Asked[]): Keyed => new Map(list.filter((a) => !done(a.request)).map((a) => [a.key, a.request]));

/** A fonte dos quadros; null = nada se decodifica (a caixa fica). */
export function installVideoSource(next: VideoSource | null): void {
  source = next;
}

/** Troca o teto de memória (o Worker usa um menor). Solta o que está guardado. */
export function setVideoBudget(bytes: number): void {
  cache.clear();
  budget = bytes;
  cache = newCache();
}

export const videoBytes = (): number => cache.usedBytes;
export const videoBudget = (): number => budget;

/** O quadro (a partir de 0) já está guardado ou não se decodifica. */
export const holdsVideoFrame = (stream: Uint8Array, frame: number): boolean => settled(sidOf(stream), frame);

// ---- O que o desenho anota ----

interface Note {
  readonly wants: Map<string, VideoWant>;
  missing: boolean;
}
const notes: Note[] = [];

/** Abre a anotação do que o desenho pedir; o retorno fecha e diz o que foi pedido e se faltou algum. */
export function beginVideoDraw(): (() => { readonly wants: readonly VideoWant[]; readonly missing: boolean }) & { readonly missing: () => boolean } {
  const note: Note = { wants: new Map(), missing: false };
  notes.push(note);
  const end = () => {
    const at = notes.indexOf(note);
    if (at >= 0) notes.splice(at, 1);
    return { wants: [...note.wants.values()], missing: note.missing };
  };
  /** O que faltou até agora, sem fechar a anotação. */
  return Object.assign(end, { missing: () => note.missing });
}

function record(want: VideoWant, missing: boolean): void {
  for (const note of notes) {
    note.wants.set(`${want.mediaId}:${want.frame}`, want);
    if (missing) note.missing = true;
  }
}

/** O maior quadro guardado até `frame`; sem nenhum, o mais próximo depois dele (`after`). */
function nearest(sid: number, frame: number, after: boolean): number | null {
  let below: number | null = null;
  let above: number | null = null;
  for (const f of held.get(sid) ?? []) {
    if (f <= frame) {
      if (below === null || f > below) below = f;
    } else if (above === null || f < above) above = f;
  }
  return below ?? (after ? above : null);
}

/** A imagem do quadro (já o que o vídeo mostra, shownVideoFrame). null = nenhuma ainda. */
export function videoImage(media: readonly MediaItem[], want: VideoWant): VideoPicture | null {
  const stream = streamOf(media, want.mediaId);
  const index = stream && videoIndex(stream);
  if (!stream || !index) return null;
  const sid = sidOf(stream);
  const picture = (frame: number, exact: boolean): VideoPicture => ({ image: cache.get(keyOf(sid, frame))!, width: index.width, height: index.height, exact });
  if (cache.has(keyOf(sid, want.frame))) {
    record(want, false);
    return picture(want.frame, true);
  }
  // O quadro que falhou é definitivo: fica o último bom antes dele.
  if (isFailed(sid, want.frame)) {
    record(want, false);
    const good = nearest(sid, want.frame, false);
    return good === null ? null : picture(good, true);
  }
  record(want, true);
  const near = nearest(sid, want.frame, true);
  return near === null ? null : picture(near, false);
}

// ---- Pedidos e entregas ----

export interface VideoViewer {
  /** Sobe só quando chega (ou falha) um quadro que o último desenho deste consumidor não teve. */
  tick(): number;
  subscribe(listener: () => void): () => void;
  /**
   * O que o desenho pediu. Faltou algum: todos ficam seguros até um desenho sair inteiro. Nenhum faltou: solta e volta ao teto. `partial` = o desenho
   * reaproveitou parte de uma imagem anterior: sair sem faltar nada não quer dizer inteiro, e o que se esperava continua esperado.
   */
  drew(drawn: VideoDrawn, media: readonly MediaItem[], opts?: { readonly ahead?: readonly VideoWant[]; readonly partial?: boolean }): void;
  /** Solta tudo e não espera mais nada. */
  clear(): void;
}

interface Viewer {
  readonly kind: 'stage' | 'preview' | 'ahead';
  readonly held: Set<string>;
  readonly expected: Keyed;
  readonly ahead: Keyed;
  tick: number;
  readonly listeners: Set<() => void>;
}
/** Só os que seguram ou esperam alguma coisa, na ordem em que começaram. */
const viewers = new Set<Viewer>();

// Só os roteiros mexem nisto (videoProbe.ts).
let held_ = false;
let stale = 0;
let decodes = 0;
const forced = new Map<string, number>();

/** Segura os pedidos (nada chega à fonte) e os solta. */
export function setVideoHold(on: boolean): void {
  held_ = on;
  if (!on) send();
}
/** O quadro (a partir de 0) do vídeo passa a falhar; o guardado sai. */
export function forceVideoFailure(mediaId: string, frame: number): void {
  resetVideoStore();
  forced.set(mediaId, frame);
}
/** Um desenho do palco saiu sem algum quadro certo. */
export function countStaleVideoDraw(): void {
  stale++;
}
export function resetVideoStats(): void {
  stale = 0;
  decodes = 0;
}
export const videoStats = (): { readonly stale: number; readonly bytes: number; readonly pending: number; readonly decodes: number } => {
  const pending = new Set<string>();
  const count = (keyed: Keyed): void => {
    for (const [key, request] of keyed) if (!done(request)) pending.add(key);
  };
  for (const w of waiters) count(w.wants);
  for (const v of viewers) {
    if (v.kind === 'ahead') continue;
    count(v.expected);
    count(v.ahead);
  }
  return { stale, bytes: cache.usedBytes, pending: pending.size, decodes };
};

/** O pedido à fonte, na ordem: as esperas, o palco (o que faltou, depois o adiantamento), as prévias e o adiantamento em ocioso. */
function send(extra?: Keyed): void {
  if (!source || held_) return;
  const out: Keyed = new Map();
  const add = (keyed: Keyed): void => {
    for (const [key, request] of keyed) if (!out.has(key) && !done(request)) out.set(key, request);
  };
  for (const w of waiters) {
    add(w.wants);
    add(w.ahead);
  }
  if (extra) add(extra);
  for (const kind of ['stage', 'preview', 'ahead'] as const)
    for (const v of viewers) {
      if (v.kind !== kind) continue;
      add(v.expected);
      add(v.ahead);
    }
  if (out.size) source.want([...out.values()]);
}

/**
 * Resolve quando cada quadro de `wants` chegou ou falhou (na hora, sem fonte de quadros). Do pedido até a função devolvida ser chamada eles não saem do
 * guardado, nem se juntos passarem do teto. `ahead` vai no mesmo pedido, sem ser esperado nem seguro. Soltar duas vezes não faz nada.
 */
export function holdVideoFrames(wants: readonly VideoWant[], media: readonly MediaItem[], ahead: readonly VideoWant[] = []): Promise<() => void> {
  if (!source) return Promise.resolve(() => undefined);
  const list = asked(wants, media);
  const mine: Keyed = new Map(list.map((a) => [a.key, a.request]));
  hold(mine.keys());
  // Os já guardados passam a ser os de uso mais recente.
  for (const key of mine.keys()) cache.get(key);
  let released = false;
  const release = (): void => {
    if (released) return;
    released = true;
    unhold(mine.keys());
    cache.trim();
  };
  const next = unsettled(asked(ahead, media));
  if ([...mine.values()].every(done)) {
    if (next.size) send(next);
    return Promise.resolve(release);
  }
  return new Promise((resolve) => {
    waiters.add({ wants: mine, ahead: next, resolve: () => resolve(release) });
    send();
  });
}

/** O desenho com os quadros dele seguros, soltos também se ele falhar. */
export async function withVideoFrames<T>(wants: readonly VideoWant[], media: readonly MediaItem[], draw: () => T | Promise<T>): Promise<T> {
  const release = await holdVideoFrames(wants, media);
  try {
    return await draw();
  } finally {
    release();
  }
}

export function createVideoViewer(kind: 'stage' | 'preview' | 'ahead'): VideoViewer {
  const v: Viewer = { kind, held: new Set(), expected: new Map(), ahead: new Map(), tick: 0, listeners: new Set() };
  /** Os novos são segurados antes de os velhos saírem. */
  const swap = (keys: ReadonlySet<string>): void => {
    hold([...keys].filter((key) => !v.held.has(key)));
    unhold([...v.held].filter((key) => !keys.has(key)));
    v.held.clear();
    for (const key of keys) v.held.add(key);
  };
  const settle = (): void => {
    if (v.held.size || v.expected.size || v.ahead.size) viewers.add(v);
    else viewers.delete(v);
    cache.trim();
  };
  return {
    tick: () => v.tick,
    subscribe(listener) {
      v.listeners.add(listener);
      return () => v.listeners.delete(listener);
    },
    drew(drawn, media, opts) {
      const list = asked(drawn.wants, media);
      const partial = opts?.partial ?? false;
      if (drawn.missing) {
        swap(new Set([...(partial ? v.held : []), ...list.map((a) => a.key)]));
        if (!partial) v.expected.clear();
        for (const [key, request] of unsettled(list)) v.expected.set(key, request);
      } else if (!partial) {
        swap(new Set());
        v.expected.clear();
      }
      v.ahead.clear();
      for (const [key, request] of unsettled(asked(opts?.ahead ?? [], media))) v.ahead.set(key, request);
      settle();
      send();
    },
    clear() {
      swap(new Set());
      v.expected.clear();
      v.ahead.clear();
      settle();
    },
  };
}

function wake(): void {
  for (const w of [...waiters]) {
    if (![...w.wants.values()].every(done)) continue;
    waiters.delete(w);
    w.resolve();
  }
}

/** A entrega da fonte. `image` null = o quadro não se decodifica. A imagem passa a ser do guardado, que a fecha ao tirar. */
export function deliverVideoFrame(want: VideoWant, image: Bitmap | null, stream: Uint8Array): void {
  const sid = sidOf(stream);
  const key = keyOf(sid, want.frame);
  if (image) decodes++;
  if (image && (forced.get(want.mediaId) ?? forced.get('*')) === want.frame) {
    image.close?.();
    image = null;
  }
  if (image) {
    // O mesmo quadro de novo: a imagem guardada fica.
    if (cache.has(key)) image.close?.();
    else if (cache.put(key, sid, image.width * image.height * 4, image)) {
      let frames = held.get(sid);
      if (!frames) held.set(sid, (frames = new Set()));
      frames.add(want.frame);
    } else image.close?.();
  } else {
    let frames = failed.get(sid);
    if (!frames) failed.set(sid, (frames = new Set()));
    frames.add(want.frame);
  }
  // O adiantamento é pedido de uma vez só: o que não coube não volta sozinho.
  for (const w of waiters) w.ahead.delete(key);
  const woken: Viewer[] = [];
  for (const v of viewers) {
    v.ahead.delete(key);
    if (v.expected.delete(key) && v.kind !== 'ahead') woken.push(v);
  }
  for (const v of woken) {
    v.tick++;
    for (const l of v.listeners) l();
  }
  wake();
}

/** Volta ao começo (os roteiros e os testes): nada guardado, nada falho, ninguém esperando. */
export function resetVideoStore(): void {
  holds.clear();
  for (const v of viewers) {
    v.held.clear();
    v.expected.clear();
    v.ahead.clear();
  }
  viewers.clear();
  cache.clear();
  held.clear();
  failed.clear();
  forced.clear();
  stale = 0;
  decodes = 0;
  for (const w of [...waiters]) {
    waiters.delete(w);
    w.resolve();
  }
}
