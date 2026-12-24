// Montagem de documentos com vídeo embutido para os testes: uma stream sintética no formato que o arquivo guarda (cabeçalho, índice,
// quadros e bloco de som sem som) e o documento com o item na Library e a instância no primeiro keyframe.
import type { Matrix } from './affine';
import { createDocument, type Doc, type FrameElement, type VideoItem } from './document';
import { videoElement } from './embeddedVideo';

/** Uma stream de vídeo válida: `codec` do FLV, `frames` entradas no índice e `dataBytes` de quadros. */
export function syntheticVideoStream(width: number, height: number, frames = 3, codec = 2, fps = 12, dataBytes = 16): Uint8Array {
  const header = 76;
  const total = header + frames * 17 + 4 + dataBytes + 13 + 1 + 4;
  const out = new Uint8Array(total);
  const v = new DataView(out.buffer);
  out[0] = 3;
  out[1] = codec;
  v.setFloat64(5, fps, true);
  v.setUint32(29, width, true);
  v.setUint32(33, height, true);
  v.setFloat64(37, (frames - 1) / fps, true);
  for (let i = 0; i < frames; i++) {
    const at = header + i * 17;
    v.setUint32(at, i * 4, true);
    v.setUint32(at + 4, 4, true);
    v.setUint32(at + 8, 1, true);
    v.setUint32(at + 12, i === 0 ? 5 : 4, true);
    out[at + 16] = i === frames - 1 ? 0 : 1;
  }
  v.setUint32(header + frames * 17, dataBytes, true);
  for (let i = 0; i < dataBytes; i++) out[header + frames * 17 + 4 + i] = (i * 7 + 1) & 255;
  return out;
}

export function videoItem(id = 'media-1', name = 'clip.flv', stream: Uint8Array = syntheticVideoStream(160, 120), extra: Partial<VideoItem> = {}): VideoItem {
  return { kind: 'video', id, name, stream, ...extra };
}

/** Documento com `items` na Library e `elements` no primeiro keyframe da primeira camada. */
export function videoDoc(items: readonly VideoItem[], elements: readonly FrameElement[] = []): Doc {
  const d = createDocument('v.nfl');
  const timelines = d.timelines.map((t, i) =>
    i === 0 ? { ...t, layers: t.layers.map((l, li) => (li === 0 ? { ...l, keyframes: [{ ...l.keyframes[0]!, elements: [...elements] }] } : l)) } : t,
  );
  return { ...d, timelines, media: [...items] };
}

/** A instância de vídeo do item na posição dada. */
export function videoAt(item: VideoItem, matrix?: Matrix, name?: string): FrameElement {
  const info = new DataView(item.stream.buffer, item.stream.byteOffset, item.stream.byteLength);
  const width = item.stream.length >= 76 ? info.getUint32(29, true) : 1;
  const height = item.stream.length >= 76 ? info.getUint32(33, true) : 1;
  return videoElement({ mediaId: item.id, width, height, ...(name ? { name } : {}) }, matrix);
}
