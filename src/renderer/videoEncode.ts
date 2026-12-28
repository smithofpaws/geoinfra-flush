// O encoder de vídeo do Export Movie no renderer: o `VideoEncoder` do Chromium (WebCodecs). A regra (tamanho, taxa de bits, quadros-chave, tempos, contêiner) é do
// core (videoExport.ts); aqui só se pergunta o que a máquina aceita e se entrega cada quadro, desenhado como no Export Image, ao encoder. Exportar não é passo de Desfazer:
// nada daqui muda o documento.

import { createDocument, type Doc } from '../core/document';
import type { SlideMovie } from '../core/slideMovie';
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
  type VideoSoundDeps,
  type VideoFormat,
  type VideoMovie,
} from '../core/videoExport';
import { videoColorOf } from '../core/videoFile';
import { MIX_HZ, movieSoundOf, type MixChannels } from '../core/movieSound';
import { audioEncoderSettings, videoSoundPlan, type VideoSound, type VideoSoundLoss } from '../core/videoSound';
import { movieFrames } from './exportImage';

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

/** Quantos pedaços de PCM podem esperar dentro do encoder de áudio. */
const MAX_AUDIO_QUEUE = 4;

/** Se esta máquina codifica o áudio deste formato (no Linux o Chromium não tem AAC). */
async function canEncodeSound(format: VideoFormat): Promise<boolean> {
  if (typeof AudioEncoder === 'undefined') return false;
  try {
    return (await AudioEncoder.isConfigSupported(audioEncoderSettings(format, 2) as AudioEncoderConfig)).supported === true;
  } catch {
    return false;
  }
}

/** O `AudioEncoder` do Chromium ao lado do de vídeo: PCM planar em sequência entra, pacotes e a configuração saem. */
function soundEncoder(doc: Doc, format: VideoFormat, channels: MixChannels, slides: SlideMovie | null): { readonly deps: VideoSoundDeps; close(): void } {
  const packets: Uint8Array[] = [];
  let description: Uint8Array | null = null;
  let failure: Error | null = null;
  let at = 0;
  const encoder = new AudioEncoder({
    output: (chunk, meta) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      packets.push(data);
      const given = meta?.decoderConfig?.description;
      if (given && !description) description = new Uint8Array(ArrayBuffer.isView(given) ? given.buffer.slice(given.byteOffset, given.byteOffset + given.byteLength) : given.slice(0));
    },
    error: (e) => {
      failure ??= e instanceof Error ? e : new Error(String(e));
    },
  });
  encoder.configure(audioEncoderSettings(format, channels) as AudioEncoderConfig);
  const close = (): void => {
    if (encoder.state !== 'closed') encoder.close();
  };
  return {
    close,
    deps: {
      sound: movieSoundOf(doc, channels, slides),
      encode: async (pcm) => {
        if (failure) throw failure;
        const frames = pcm[0]!.length;
        const data = new Float32Array(frames * channels);
        pcm.forEach((plane, c) => data.set(plane, c * frames));
        const audio = new AudioData({ format: 'f32-planar', sampleRate: MIX_HZ, numberOfFrames: frames, numberOfChannels: channels, timestamp: Math.round((at * 1e6) / MIX_HZ), data });
        at += frames;
        try {
          encoder.encode(audio);
        } finally {
          audio.close();
        }
        while (encoder.encodeQueueSize > MAX_AUDIO_QUEUE && !failure) await new Promise<void>((r) => encoder.addEventListener('dequeue', () => r(), { once: true }));
        if (failure) throw failure;
      },
      finish: async () => {
        await encoder.flush();
        close();
        if (failure) throw failure;
        return { packets, description: description ?? new Uint8Array(0) };
      },
    },
  };
}

const yieldToUi = () => new Promise<void>((r) => setTimeout(r, 0));

/**
 * exportVideo(movie, deps) com prepare e render de movieFrames(doc, slides, movie.plan, movie.frameCount); encode = VideoFrame RGBA → encoder.encode, esperando o
 * `dequeue` enquanto encodeQueueSize > 2 e cedendo a vez à interface a cada quadro; finish = flush + close. Guarda cada EncodedVideoChunk (copyTo), o description e a cor do
 * primeiro decoderConfig.
 * Roda na janela e dentro do Worker de exportação (o mesmo código); `onFrame` vê cada imagem entregue ao encoder (a sonda do e2e guarda o hash dela).
 * Com `sound` diferente de Disable, o som do documento vai pelo AudioEncoder; sem encoder para o formato (ou com o filme longo demais) o vídeo sai sem som e
 * `soundLost` diz por quê. `audio` false = como numa máquina sem encoder de áudio (a sonda do e2e).
 */
export async function encodeVideo(
  doc: Doc,
  movie: VideoMovie,
  control: Pick<VideoExportDeps, 'gate' | 'progress'> & { onFrame?(image: RgbaImage, frame: number): void; readonly sound: VideoSound; readonly audio?: boolean; readonly slides?: SlideMovie | null },
): Promise<VideoExportResult & { readonly soundLost?: VideoSoundLoss }> {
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
  const { onFrame, sound, audio, slides = null, ...flow } = control;
  const planned = videoSoundPlan(movie, sound, sound !== 'disable' && audio !== false && (await canEncodeSound(movie.format)));
  const track = planned && 'channels' in planned ? soundEncoder(doc, movie.format, planned.channels, slides) : null;
  const frames = movieFrames(doc, slides, movie.plan, movie.frameCount);
  const deps: VideoExportDeps = {
    ...flow,
    ...(track ? { sound: track.deps } : {}),
    render: frames.render,
    ...(frames.prepare ? { prepare: frames.prepare } : {}),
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
    const result = await exportVideo(movie, deps);
    return planned && 'lost' in planned && result.bytes ? { ...result, soundLost: planned.lost } : result;
  } catch (err) {
    track?.close();
    try {
      if (encoder.state !== 'closed') encoder.close();
    } catch {
      // já fechado
    }
    throw err;
  } finally {
    frames.close();
  }
}
