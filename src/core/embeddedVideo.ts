// Vídeo embutido do .fla: só a estrutura. O item guarda a stream como veio e a instância é uma caixa (0, 0)–(w, h) levada pela matriz,
// sem forma e sem imagem (decodificar e mostrar o quadro é outro trabalho). A conta da caixa é a do bitmap (rectQuad e companhia).
// Código puro e imutável.
import { IDENTITY, type Matrix } from './affine';
import { hitsRect, quadBox, quadTouchesRect, rectQuad } from './bitmap';
import type { Doc, FrameElement, GroupElement, SymbolItem, Timeline, VideoItem, VideoRef } from './document';
import type { Box, Point } from './geometry';
import { mapScreenTimelines } from './screenTree';
import type { Quad } from './selection';
import { emptyShape } from './shape';
import { resolveInstances } from './symbol';

/** O que o cabeçalho da stream diz do vídeo. */
export interface VideoStreamInfo {
  /** Número do codec do FLV: 2 Spark, 3 Screen Video, 4 VP6 (outro número: lido, sem nome). */
  readonly codec: number;
  readonly fps: number;
  /** px */
  readonly width: number;
  /** px */
  readonly height: number;
  /** Duração guardada na posição 37. */
  readonly seconds: number;
  /** Entradas do índice até a que acaba em 0. */
  readonly frames: number;
}

/** Cabeçalho (76 bytes) e entrada do índice (17 bytes por quadro). */
const HEADER = 76;
const ENTRY = 17;
const MAX_SIDE = 16384;

const infoMemo = new WeakMap<Uint8Array, VideoStreamInfo | null>();

function readInfo(s: Uint8Array): VideoStreamInfo | null {
  if (s.length < HEADER || s[0] !== 3) return null;
  if (s[2] !== 0 || s[3] !== 0 || s[4] !== 0) return null;
  const v = new DataView(s.buffer, s.byteOffset, s.byteLength);
  const fps = v.getFloat64(5, true);
  const width = v.getUint32(29, true);
  const height = v.getUint32(33, true);
  const seconds = v.getFloat64(37, true);
  if (!Number.isFinite(fps) || fps <= 0) return null;
  if (width < 1 || width > MAX_SIDE || height < 1 || height > MAX_SIDE) return null;
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  // O limite do laço é o tamanho da stream: entrada hostil não trava.
  let frames = 0;
  for (let at = HEADER; at + ENTRY <= s.length; at += ENTRY) {
    frames++;
    if (s[at + ENTRY - 1] === 0) return { codec: s[1]!, fps, width, height, seconds, frames };
  }
  // Sem a entrada final: stream cortada.
  return null;
}

/** O cabeçalho da stream; null se não se lê. Memo por stream (o documento é imutável e a stream do item nunca é reescrita). */
export function videoStreamInfo(stream: Uint8Array): VideoStreamInfo | null {
  if (infoMemo.has(stream)) return infoMemo.get(stream)!;
  const info = readInfo(stream);
  infoMemo.set(stream, info);
  return info;
}

export const isVideo = (e: FrameElement): e is GroupElement & { readonly video: VideoRef } => e.video !== undefined;

export function videoOf(doc: Doc, mediaId: string): VideoItem | undefined {
  const m = doc.media?.find((x) => x.id === mediaId);
  return m?.kind === 'video' ? m : undefined;
}

/** O documento tem item de vídeo na Library (o .nfl com vídeo grava uma versão que um Flush antigo recusa). */
export const documentHasVideo = (doc: Doc): boolean => doc.media?.some((m) => m.kind === 'video') ?? false;

/** O elemento de uma instância de vídeo (shape vazia, elements []), com a matriz dada. */
export function videoElement(ref: VideoRef, matrix?: Matrix, extra?: { locked?: true; pivot?: Point }): GroupElement {
  return {
    kind: 'group',
    shape: emptyShape(),
    elements: [],
    video: ref,
    ...(matrix ? { matrix } : {}),
    ...(extra?.pivot ? { pivot: extra.pivot } : {}),
    ...(extra?.locked ? { locked: true as const } : {}),
  };
}

/** A caixa local [0,w]×[0,h] (sem a matriz). null se não é vídeo. */
export function videoLocalBox(e: GroupElement): Box | null {
  return e.video ? { minX: 0, minY: 0, maxX: e.video.width, maxY: e.video.height } : null;
}

/** Os 4 cantos da caixa levados pela matriz, na ordem TL, TR, BR, BL. null se não é vídeo. */
export function videoQuad(e: GroupElement): Quad | null {
  return e.video ? rectQuad(e.video.width, e.video.height, e.matrix ?? IDENTITY) : null;
}

/** A caixa alinhada aos eixos do quadrilátero. */
export function videoBox(e: GroupElement): Box | null {
  const q = videoQuad(e);
  return q ? quadBox(q) : null;
}

export function hitsVideo(e: GroupElement, p: Point, tolerance: number): boolean {
  return e.video ? hitsRect(e.video.width, e.video.height, e.matrix, p, tolerance) : false;
}

export function videoTouchesRect(e: GroupElement, rect: Box): boolean {
  const q = videoQuad(e);
  return q ? quadTouchesRect(q, rect) : false;
}

/** Os vídeos que as timelines dadas mostram em algum quadro, também por dentro dos símbolos das instâncias. */
export function usedVideoIds(timelines: readonly Timeline[], library: readonly SymbolItem[]): ReadonlySet<string> {
  const out = new Set<string>();
  const seen = new Set<string>();
  const list = (elements: readonly FrameElement[]): void => {
    for (const e of elements) {
      if (e.video) out.add(e.video.mediaId);
      else if (e.instance) symbol(e.instance.symbolId);
      else list(e.elements);
    }
  };
  const timeline = (t: Timeline): void => {
    for (const l of t.layers) for (const k of l.keyframes) list(k.elements);
  };
  const symbol = (id: string): void => {
    if (seen.has(id)) return;
    seen.add(id);
    const item = library.find((i) => i.id === id);
    if (item) timeline(item.timeline);
  };
  timelines.forEach(timeline);
  return out;
}

/** Quantos vídeos o SWF e o HTML Canvas deixam de fora: os do documento em uso. */
export function videosLeftOut(doc: Doc, _format: 'swf' | 'html'): number {
  return documentHasVideo(doc) ? usedVideoIds(doc.timelines, doc.library ?? []).size : 0;
}

/** A linha do Output de um formato que não leva vídeo: uma por exportação, com quantos ficaram de fora; [] sem nenhum. */
export function videoLeftOutLines(fileName: string, count: number): string[] {
  return count ? [`${fileName}: ${count} embedded ${count === 1 ? 'video' : 'videos'} left out: this format does not carry video yet.`] : [];
}

/** O documento sem nenhuma instância de vídeo (timelines, símbolos, grupos, telas). Devolve o mesmo objeto se não há vídeo. */
export function withoutVideos(doc: Doc): Doc {
  const stripList = (list: readonly FrameElement[]): readonly FrameElement[] => {
    let changed = false;
    const out: FrameElement[] = [];
    for (const e of list) {
      if (e.video) {
        changed = true;
        continue;
      }
      // O conteúdo da instância é o do símbolo: resolveInstances o refaz depois que a Library perde o vídeo.
      if (e.instance || e.bitmap || e.text) {
        out.push(e);
        continue;
      }
      const children = stripList(e.elements);
      if (children === e.elements) {
        out.push(e);
        continue;
      }
      changed = true;
      out.push({ ...e, elements: children });
    }
    return changed ? out : list;
  };
  const stripTimeline = (t: Timeline): Timeline => {
    let changed = false;
    const layers = t.layers.map((l) => {
      let kChanged = false;
      const keyframes = l.keyframes.map((k) => {
        const elements = stripList(k.elements);
        if (elements === k.elements) return k;
        kChanged = true;
        return { ...k, elements: [...elements] };
      });
      if (!kChanged) return l;
      changed = true;
      return { ...l, keyframes };
    });
    return changed ? { ...t, layers } : t;
  };

  const timelines = doc.timelines.map(stripTimeline);
  const library = doc.library?.map((i) => {
    const timeline = stripTimeline(i.timeline);
    return timeline === i.timeline ? i : { ...i, timeline };
  });
  const withScreens = mapScreenTimelines(doc, stripTimeline);
  const timelinesChanged = timelines.some((t, k) => t !== doc.timelines[k]);
  const libraryChanged = !!library && library.some((i, k) => i !== doc.library![k]);
  if (!timelinesChanged && !libraryChanged && withScreens === doc) return doc;
  return resolveInstances({ ...withScreens, ...(library ? { library } : {}), timelines });
}

/** "160 x 120 pixels, 1.92 seconds": o tamanho e a duração guardados no cabeçalho, segundos com duas casas. */
export const videoInfoText = (info: VideoStreamInfo): string => `${info.width} x ${info.height} pixels, ${info.seconds.toFixed(2)} seconds`;
