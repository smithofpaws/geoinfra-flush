// O encoder de vídeo do Export Movie no renderer: o `VideoEncoder` do Chromium (WebCodecs). A regra (tamanho, taxa de bits, quadros-chave, tempos, contêiner) é do
// core (videoExport.ts); aqui só se pergunta o que a máquina aceita e se entrega cada quadro, desenhado como no Export Image, ao encoder. Exportar não é passo de Desfazer:
// nada daqui muda o documento.

import { createDocument, type Doc } from '../core/document';
import { movieFrameSource } from '../core/scenePlay';
import type { RgbaImage } from '../core/png';
import {
  exportVideo,
  isVideoKeyFrame,
  videoEncoderSettings,
  videoFrameDuration,
  videoFrameTimestamp,
  videoMovieOf,
  type EncodedSample,
  type VideoEncoderOutput,
  type VideoExportDeps,
  type VideoExportResult,
  type VideoFormat,
  type VideoMovie,
} from '../core/videoExport';
import { videoColorOf } from '../core/videoFile';
import { renderExportImage } from './exportImage';

/** Quantos quadros podem esperar dentro do encoder antes de a entrega esperar o `dequeue`. */
const MAX_QUEUE = 2;

let available: Promise<readonly VideoFormat[]> | null = null;

/** Os formatos que o encoder desta máquina aceita (decisão 2): um filme de 320 x 240 a 24 fps em cada um; sem VideoEncoder, nenhum. Memo da sessão. */
export function videoFormatsAvailable(): Promise<readonly VideoFormat[]> {
  available ??= (async () => {
    if (typeof VideoEncoder === 'undefined') return [];
    const out: VideoFormat[] = [];
    for (const format of ['mp4', 'webm'] as const) {
      const settings = videoEncoderSettings(videoMovieOf(createDocument(), format, { width: 320, height: 240 }, 100));
      try {
        if ((await VideoEncoder.isConfigSupported(settings as VideoEncoderConfig)).supported) out.push(format);
      } catch {
        // configuração recusada: o formato fica fora da lista
      }
    }
    return out;
  })();
  return available;
}

const yieldToUi = () => new Promise<void>((r) => setTimeout(r, 0));

/**
 * exportVideo(movie, deps) com render = renderExportImage(movieFrameSource(doc, k), movie.plan, doc.backgroundColor); encode = VideoFrame RGBA → encoder.encode, esperando o
 * `dequeue` enquanto encodeQueueSize > 2 e cedendo a vez à interface a cada quadro; finish = flush + close. Guarda cada EncodedVideoChunk (copyTo), o description e a cor do
 * primeiro decoderConfig.
 * Roda na janela e dentro do Worker de exportação (o mesmo código); `onFrame` vê cada imagem entregue ao encoder (a sonda do e2e guarda o hash dela).
 */
export async function encodeVideo(doc: Doc, movie: VideoMovie, control: Pick<VideoExportDeps, 'gate' | 'progress'> & { onFrame?(image: RgbaImage, frame: number): void }): Promise<VideoExportResult> {
  const settings = videoEncoderSettings(movie) as VideoEncoderConfig;
  if (typeof VideoEncoder === 'undefined' || !(await VideoEncoder.isConfigSupported(settings)).supported) throw new Error('The video encoder does not accept these settings.');

  const samples: EncodedSample[] = [];
  let description: Uint8Array | null = null;
  let color: VideoEncoderOutput['color'] = null;
  let failure: Error | null = null;
  let lastTimestamp = -1;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      if (chunk.timestamp <= lastTimestamp) failure ??= new Error('O encoder devolveu quadros fora de ordem.');
      lastTimestamp = chunk.timestamp;
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      samples.push({ data, key: chunk.type === 'key' });
      const config = meta?.decoderConfig;
      if (config && samples.length === 1) {
        if (config.description) description = new Uint8Array(config.description instanceof ArrayBuffer ? config.description.slice(0) : (config.description as ArrayBufferView).buffer.slice(0));
        color = videoColorOf(config.colorSpace);
      }
    },
    error: (e) => {
      failure ??= e instanceof Error ? e : new Error(String(e));
    },
  });
  encoder.configure(settings);

  const waitForRoom = async () => {
    while (encoder.encodeQueueSize > MAX_QUEUE && !failure) await new Promise<void>((r) => encoder.addEventListener('dequeue', () => r(), { once: true }));
  };
  const { onFrame, ...flow } = control;
  const deps: VideoExportDeps = {
    ...flow,
    render: (k): RgbaImage => renderExportImage(movieFrameSource(doc, k), movie.plan, doc.backgroundColor),
    encode: async (image, k, key) => {
      if (failure) throw failure;
      onFrame?.(image, k);
      const frame = new VideoFrame(image.data as BufferSource, {
        format: 'RGBA',
        codedWidth: image.width,
        codedHeight: image.height,
        timestamp: videoFrameTimestamp(k, movie.fps),
        duration: videoFrameDuration(movie.fps),
      });
      try {
        encoder.encode(frame, { keyFrame: key || isVideoKeyFrame(k) });
      } finally {
        frame.close();
      }
      await waitForRoom();
      await yieldToUi();
      if (failure) throw failure;
    },
    finish: async () => {
      await encoder.flush();
      encoder.close();
      if (failure) throw failure;
      return { samples, description, color };
    },
  };
  try {
    return await exportVideo(movie, deps);
  } catch (err) {
    try {
      if (encoder.state !== 'closed') encoder.close();
    } catch {
      // já fechado
    }
    throw err;
  }
}
