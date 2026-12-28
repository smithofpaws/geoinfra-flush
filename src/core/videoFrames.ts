// Vídeo embutido: o índice da stream, que quadro o original mostra, o que um desenho precisa decodificar e a política do decodificador.
// No quadro de número d do keyframe (d = 1 no primeiro) aparece o quadro min(d, N) do vídeo, um por quadro do documento em qualquer taxa;
// uma entrada de tamanho 0 repete o último quadro com dados (sem nenhum antes, o primeiro). Código puro.
import { videoStreamInfo } from './embeddedVideo';
import { timelineFrameCount, type Doc, type FrameElement, type MediaItem, type VideoItem } from './document';
import type { ExportFrame } from './exportImage';
import { guideLayerOf } from './guidePath';
import { isFolder } from './layers';
import { NO_SYMBOLS, shownLayerAt } from './looping';
import { isTweenFrame } from './shapeTween';

/** Cabeçalho (76 bytes) e entrada do índice (17 bytes por quadro). */
const HEADER = 76;
const ENTRY = 17;

export interface VideoIndex {
  readonly codec: number;
  readonly width: number;
  readonly height: number;
  /** Quadros do índice, com os vazios. */
  readonly frames: number;
  /** Para cada quadro do índice, o quadro com dados que ele mostra, a partir de 0 entre os que têm dados; -1 em todos = nenhum tem dados. */
  readonly shown: Int32Array;
  /** Início e tamanho de cada quadro com dados dentro da stream. */
  readonly data: readonly { readonly at: number; readonly size: number }[];
}

const memo = new WeakMap<Uint8Array, VideoIndex | null>();

function readIndex(stream: Uint8Array): VideoIndex | null {
  const info = videoStreamInfo(stream);
  if (!info) return null;
  const v = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
  // Depois do índice vem o tamanho dos dados (4 bytes); os deslocamentos contam a partir dali.
  const base = HEADER + info.frames * ENTRY + 4;
  // O VP6 guarda um byte de ajuste antes do quadro: só ele não é imagem.
  const least = info.codec === 4 ? 2 : 1;
  const data: { at: number; size: number }[] = [];
  const shown = new Int32Array(info.frames).fill(-1);
  for (let i = 0; i < info.frames; i++) {
    const at = base + v.getUint32(HEADER + i * ENTRY, true);
    const size = v.getUint32(HEADER + i * ENTRY + 4, true);
    if (size >= least && at + size <= stream.length) data.push({ at, size });
    shown[i] = data.length - 1;
  }
  // Os vazios do começo mostram o primeiro com dados.
  if (data.length) for (let i = 0; i < info.frames && shown[i] === -1; i++) shown[i] = 0;
  return { codec: info.codec, width: info.width, height: info.height, frames: info.frames, shown, data };
}

/** O índice da stream (memo por stream); null se ela não se lê. Entrada fora da stream vira quadro sem dados. */
export function videoIndex(stream: Uint8Array): VideoIndex | null {
  let out = memo.get(stream);
  if (out === undefined) memo.set(stream, (out = readIndex(stream)));
  return out;
}

export type VideoProblem = 'unreadable' | 'codec' | 'noPicture' | 'tooLarge';

export const VIDEO_WINDOW_BYTES = 192 * 1024 * 1024;
export const VIDEO_WORKER_BYTES = 64 * 1024 * 1024;
export const MAX_VIDEO_FRAME_BYTES = 64 * 1024 * 1024;
export const VIDEO_AHEAD = { playing: 12, still: 8, export: 3 } as const;
export const VIDEO_BACK_BLOCK = 16;

/** Por que o vídeo não tem imagem; null = se decodifica. A imagem guardada leva 1 px de borda de cada lado, e um quadro sozinho cabe no teto. */
export function videoProblem(stream: Uint8Array): VideoProblem | null {
  const index = videoIndex(stream);
  if (!index) return 'unreadable';
  if (index.codec < 2 || index.codec > 4) return 'codec';
  if (!index.data.length) return 'noPicture';
  if ((index.width + 2) * (index.height + 2) * 4 > MAX_VIDEO_FRAME_BYTES) return 'tooLarge';
  return null;
}

/** Os bytes da imagem guardada de um quadro (4 por pixel, com 1 px de borda de cada lado); 0 = a stream não se lê. */
export function videoFrameBytes(stream: Uint8Array): number {
  const index = videoIndex(stream);
  return index ? (index.width + 2) * (index.height + 2) * 4 : 0;
}

/** O quadro com dados que a posição `at` (a partir de 0) no keyframe mostra; null se o vídeo não se decodifica. */
export function shownVideoFrame(stream: Uint8Array, at: number): number | null {
  if (videoProblem(stream)) return null;
  const index = videoIndex(stream)!;
  return index.shown[Math.min(Math.max(0, at), index.frames - 1)]!;
}

export interface VideoWant {
  readonly mediaId: string;
  readonly frame: number;
}

export const videoItemOf = (media: readonly MediaItem[], mediaId: string): VideoItem | undefined => {
  const m = media.find((x) => x.id === mediaId);
  return m?.kind === 'video' ? m : undefined;
};

function collect(list: readonly FrameElement[], media: readonly MediaItem[], out: Map<string, VideoWant>): void {
  for (const e of list) {
    if (e.video) {
      const item = videoItemOf(media, e.video.mediaId);
      const frame = item ? shownVideoFrame(item.stream, e.video.at ?? 0) : null;
      if (frame !== null) out.set(`${e.video.mediaId}:${frame}`, { mediaId: e.video.mediaId, frame });
    } else if (e.elements.length) collect(e.elements, media, out);
  }
}

/** Os quadros de vídeo dos elementos já mostrados (depois do looping), sem repetir. */
export function elementsVideoWants(elements: readonly FrameElement[], media: readonly MediaItem[]): readonly VideoWant[] {
  const out = new Map<string, VideoWant>();
  collect(elements, media, out);
  return [...out.values()];
}

export function exportFrameVideoWants(frame: ExportFrame, media: readonly MediaItem[]): readonly VideoWant[] {
  const out = new Map<string, VideoWant>();
  for (const content of frame.layers) if (content && !isTweenFrame(content)) collect(content.elements, media, out);
  return [...out.values()];
}

const keyOfWant = (want: VideoWant): string => `${want.mediaId}:${want.frame}`;

/**
 * Os pedidos do quadro `frame` e dos `ahead` seguintes da Timeline 0, na ordem, sem repetir; com `loop`, dá a volta. Com `room`, só o que não está em
 * `drawn`, parando no primeiro quadro do documento que não cabe inteiro em `bytes` somado ao desenhado: o adiantamento não tira o que acabou de ser usado.
 */
export function videoWantsAhead(doc: Doc, frame: number, ahead: number, loop: boolean, room?: { readonly bytes: number; readonly drawn: readonly VideoWant[] }): readonly VideoWant[] {
  const media = doc.media;
  const t = doc.timelines[0];
  if (!t || !media?.some((m) => m.kind === 'video')) return [];
  const library = doc.library ?? NO_SYMBOLS;
  const count = timelineFrameCount(t);
  const bytesOf = (want: VideoWant): number => videoFrameBytes(videoItemOf(media, want.mediaId)!.stream);
  const skip = new Set(room?.drawn.map(keyOfWant));
  let used = room ? room.drawn.reduce((sum, want) => sum + bytesOf(want), 0) : 0;
  const out = new Map<string, VideoWant>();
  for (let step = 0; step <= ahead; step++) {
    let f = frame + step;
    if (f >= count) {
      if (!loop || count === 0) {
        if (step) break;
      } else f %= count;
    }
    const own = new Map<string, VideoWant>();
    t.layers.forEach((layer, i) => {
      if (isFolder(layer) || !layer.visible) return;
      const shown = shownLayerAt(layer, f, library, f, guideLayerOf(t, i));
      if (shown && !isTweenFrame(shown)) collect(shown.elements, media, own);
    });
    const added = [...own].filter(([key]) => !out.has(key) && !skip.has(key));
    if (room) {
      const cost = added.reduce((sum, [, want]) => sum + bytesOf(want), 0);
      if (used + cost > room.bytes) break;
      used += cost;
    }
    for (const [key, want] of added) out.set(key, want);
  }
  return [...out.values()];
}

/** Os itens de vídeo que o quadro mostra, sem repetir. O que está na Mask (de camada ou de dentro de um símbolo) só corta e não conta. */
export function frameVideoIds(frame: ExportFrame): ReadonlySet<string> {
  const out = new Set<string>();
  const visit = (elements: readonly FrameElement[]): void => {
    for (const e of elements) {
      if (e.video) out.add(e.video.mediaId);
      else visit('masking' in e && e.masking ? e.elements.slice(0, -1) : e.elements);
    }
  };
  for (const content of frame.layers) if (content && !isTweenFrame(content)) visit(content.elements);
  return out;
}

/** O que a janela já mandou a uma exportação, para não decodificar o que ainda está a caminho. */
export interface DeliveryLog {
  /** Anota a entrega e devolve o número dela (1, 2, 3…). Vale também para o quadro que falhou. */
  sent(want: VideoWant): number;
  /**
   * O pedido, sem os quadros entregues depois da entrega `seen` (quem pede ainda não os viu). Os entregues até `seen` e pedidos de novo saíram do guardado
   * de quem pede: voltam a faltar.
   */
  open<W extends VideoWant>(wants: readonly W[], seen: number): readonly W[];
  has(want: VideoWant): boolean;
}

export function deliveryLog(): DeliveryLog {
  const last = new Map<string, number>();
  let n = 0;
  return {
    sent(want) {
      last.set(keyOfWant(want), ++n);
      return n;
    },
    open: (wants, seen) =>
      wants.filter((want) => {
        const at = last.get(keyOfWant(want));
        if (at !== undefined && at > seen) return false;
        last.delete(keyOfWant(want));
        return true;
      }),
    has: (want) => last.has(keyOfWant(want)),
  };
}

/**
 * Os quadros a decodificar, na ordem, para ter `want` num player que está em `position` (o número do quadro em que parou, a partir de 1; 0 = novo).
 * Voltar recomeça do primeiro e custa quase o mesmo para um quadro ou para um bloco: devolve o bloco que termina no pedido. Um salto longo
 * para a frente guarda só o bloco (pular quadro sai barato).
 */
export function decodeRun(position: number, want: number, have: (frame: number) => boolean): { readonly from: number; readonly to: number } {
  const block = Math.max(0, want - VIDEO_BACK_BLOCK + 1);
  let from = position <= want ? Math.max(position, block) : block;
  while (from < want && have(from)) from++;
  return { from, to: want };
}

/** O player que atende o pedido: o de mesmo vídeo mais perto antes dele; senão um livre; senão o usado há mais tempo. `video` é a identidade do vídeo (a stream), nunca o id. */
export function pickPlayer<V>(players: readonly { readonly video: V | null; readonly position: number; readonly use: number }[], video: V, frame: number): number {
  let near = -1;
  players.forEach((p, i) => {
    if (p.video === video && p.position <= frame && (near < 0 || p.position > players[near]!.position)) near = i;
  });
  if (near >= 0) return near;
  const free = players.findIndex((p) => p.video === null);
  if (free >= 0) return free;
  let oldest = 0;
  players.forEach((p, i) => {
    if (p.use < players[oldest]!.use) oldest = i;
  });
  return oldest;
}

/** A linha do Output quando o decodificador falha num quadro (`frame` a partir de 0). */
export function videoFailureLine(name: string, frame: number, anyGood: boolean): string {
  return anyGood
    ? `${name}: the picture could not be decoded from frame ${frame + 1} on; the last good frame is kept.`
    : `${name}: the video could not be decoded; it stays as an empty box.`;
}
