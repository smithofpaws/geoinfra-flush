// Export Movie como vídeo MP4 (H.264) e WebM (VP9): o filme (tamanho, plano esticado, quadros da linha do tempo, fps, qualidade), o tamanho gravado, o limite do
// H.264, a taxa de bits pela qualidade, as configurações do encoder, tempos e quadros-chave e o `exportVideo`, que conduz desenho → encoder → contêiner com o encoder e a
// pergunta do Cancel injetados. O original não tem estes formatos (o modelo é o Export Movie com Windows AVI); regra completa.
// Puro e imutável: nada daqui entra no documento nem no Desfazer.

import type { Doc } from './document';
import type { ExportPlan } from './exportImage';
import { muxMp4 } from './mp4';
import { sceneLengths } from './scenePlay';
import type { RgbaImage } from './png';
import type { VideoColor } from './videoFile';
import { muxWebm } from './webm';

export type VideoFormat = 'mp4' | 'webm';
export interface VideoSize {
  readonly width: number;
  readonly height: number;
}

/** Os codecs (decisão 1): H.264 High nível 5.1 e VP9 perfil 0, 8 bits. */
export const VIDEO_CODECS: Readonly<Record<VideoFormat, string>> = { mp4: 'avc1.640033', webm: 'vp09.00.10.08' };
/** Títulos (decisões 4 e 13), sem a marca do original. */
export const VIDEO_TITLES: Readonly<Record<VideoFormat, { readonly dialog: string; readonly progress: string }>> = {
  mp4: { dialog: 'Export MP4 Video', progress: 'Exporting MP4 Movie' },
  webm: { dialog: 'Export WebM Video', progress: 'Exporting WebM Movie' },
};
export const VIDEO_CANCEL_QUESTION = 'Cancel the export?';
/** O "Key Frame Every 15" da Video Compression do original. */
export const VIDEO_KEY_INTERVAL = 15;

/** O tamanho gravado: o MP4 sobe 1 o lado ímpar (decisão 7); o WebM fica. */
export function encodedVideoSize(format: VideoFormat, size: VideoSize): VideoSize {
  if (format === 'webm') return size;
  return { width: size.width + (size.width % 2), height: size.height + (size.height % 2) };
}

/** O H.264 aceita (decisão 8, medido): os dois lados ≥ 16 e ceil(w/16)·ceil(h/16) ≤ 36864, no tamanho já par. */
export function mp4SizeAccepted(size: VideoSize): boolean {
  return size.width >= 16 && size.height >= 16 && Math.ceil(size.width / 16) * Math.ceil(size.height / 16) <= 36864;
}

/** O documento inteiro esticado para `size`: a = width/doc.width, d = height/doc.height, sem translação; pixel = 1/sqrt(a·d). */
export function videoPlan(doc: { readonly width: number; readonly height: number }, size: VideoSize): ExportPlan {
  const a = size.width / doc.width;
  const d = size.height / doc.height;
  return { width: size.width, height: size.height, matrix: { a, b: 0, c: 0, d, tx: 0, ty: 0 }, pixel: 1 / Math.sqrt(a * d) };
}

export interface VideoMovie {
  readonly format: VideoFormat;
  /** O tamanho gravado: encodedVideoSize(format, size pedido). */
  readonly width: number;
  readonly height: number;
  /** videoPlan(doc, {width, height}). */
  readonly plan: ExportPlan;
  /** Os quadros do filme inteiro (todas as cenas em sequência): a soma de sceneLengths(doc). */
  readonly frameCount: number;
  /** doc.frameRate. */
  readonly fps: number;
  /** 0 a 100. */
  readonly quality: number;
}

/** Assume `size` já conferido (checkVideoFields). Não muta. */
export function videoMovieOf(doc: Doc, format: VideoFormat, size: VideoSize, quality: number): VideoMovie {
  const coded = encodedVideoSize(format, size);
  return {
    format,
    width: coded.width,
    height: coded.height,
    plan: videoPlan(doc, coded),
    frameCount: sceneLengths(doc).reduce((a, b) => a + b, 0),
    fps: doc.frameRate,
    quality,
  };
}

/** round(w·h·fps·0,01·32^(q/100)), preso a 10 000 .. 240 000 000 (decisão 9: sem par no original). */
export function videoBitrate(width: number, height: number, fps: number, quality: number): number {
  const bits = Math.round(width * height * fps * 0.01 * 32 ** (quality / 100));
  return Math.min(240_000_000, Math.max(10_000, bits));
}

/** Estrutura igual à do VideoEncoderConfig do WebCodecs, sem o tipo do DOM (o core não conhece o DOM). */
export interface VideoEncoderSettings {
  readonly codec: string;
  readonly width: number;
  readonly height: number;
  readonly bitrate: number;
  readonly framerate: number;
  readonly bitrateMode: 'variable';
  readonly latencyMode: 'quality';
  readonly hardwareAcceleration: 'prefer-software';
  /** Só no MP4. */
  readonly avc?: { readonly format: 'avc' };
}

export function videoEncoderSettings(movie: VideoMovie): VideoEncoderSettings {
  return {
    codec: VIDEO_CODECS[movie.format],
    width: movie.width,
    height: movie.height,
    bitrate: videoBitrate(movie.width, movie.height, movie.fps, movie.quality),
    framerate: movie.fps,
    bitrateMode: 'variable',
    latencyMode: 'quality',
    hardwareAcceleration: 'prefer-software',
    ...(movie.format === 'mp4' ? { avc: { format: 'avc' as const } } : {}),
  };
}

/** µs: round(k·10^6/fps) e round(10^6/fps) (decisão 11). */
export const videoFrameTimestamp = (frame: number, fps: number): number => Math.round((frame * 1e6) / fps);
export const videoFrameDuration = (fps: number): number => Math.round(1e6 / fps);
/** O quadro 1 e a cada 15. */
export const isVideoKeyFrame = (frame: number): boolean => frame % VIDEO_KEY_INTERVAL === 0;

/** Uma amostra do encoder, na ordem dos quadros (sem reordenação: decisão 1). */
export interface EncodedSample {
  readonly data: Uint8Array;
  readonly key: boolean;
}
export interface VideoEncoderOutput {
  readonly samples: readonly EncodedSample[];
  /** O avcC do decoderConfig.description (MP4); null no VP9. */
  readonly description: Uint8Array | null;
  readonly color: VideoColor | null;
}

/** O que o exportVideo usa de fora: o desenho, o encoder e a pergunta do Cancel (o renderer liga ao Chromium; os testes, a falsos). */
export interface VideoExportDeps {
  /** O quadro k desenhado, opaco, movie.width × movie.height (outro tamanho: erro). */
  render(frame: number): RgbaImage;
  /** Entrega o quadro ao encoder; resolve quando o encoder pode receber o próximo. */
  encode(image: RgbaImage, frame: number, key: boolean): Promise<void>;
  /** Esvazia e fecha o encoder: uma amostra por quadro entregue. */
  finish(): Promise<VideoEncoderOutput>;
  /** Antes de cada quadro: 'go' segue, 'stop' fecha com os quadros feitos. Pendente = a pergunta do Cancel aberta: nada anda. */
  gate(): 'go' | 'stop' | Promise<'go' | 'stop'>;
  /** Depois de cada quadro entregue (1..total). */
  progress(done: number, total: number): void;
}

export interface VideoExportResult {
  /** null = nenhum quadro entregue (nenhum arquivo). */
  readonly bytes: Uint8Array | null;
  readonly frames: number;
  /** frames === movie.frameCount. */
  readonly complete: boolean;
}

/**
 * Para k = 0..frameCount−1: gate (stop encerra) → render(k) → encode(image, k, isVideoKeyFrame(k)) → progress(k+1, N). Depois finish(); o número de amostras tem de ser
 * o de quadros entregues e a primeira tem de ser chave (senão erro). Com 1 quadro ou mais: muxMp4 ou muxWebm com movie.width × movie.height, movie.fps, o description e a
 * cor do encoder. Rejeita com o erro de render, encode ou finish (sem bytes).
 */
export async function exportVideo(movie: VideoMovie, deps: VideoExportDeps): Promise<VideoExportResult> {
  let frames = 0;
  for (let k = 0; k < movie.frameCount; k++) {
    if ((await deps.gate()) === 'stop') break;
    const image = deps.render(k);
    if (image.width !== movie.width || image.height !== movie.height) throw new Error(`Quadro ${k + 1} do vídeo com ${image.width}x${image.height} (esperado ${movie.width}x${movie.height})`);
    await deps.encode(image, k, isVideoKeyFrame(k));
    frames++;
    deps.progress(frames, movie.frameCount);
  }
  const output = await deps.finish();
  if (frames === 0) return { bytes: null, frames: 0, complete: false };
  if (output.samples.length !== frames) throw new Error(`O encoder devolveu ${output.samples.length} amostras para ${frames} quadros`);
  if (!output.samples[0]!.key) throw new Error('A primeira amostra do encoder não é um quadro-chave');
  const video = { width: movie.width, height: movie.height, fps: movie.fps, description: output.description, color: output.color, samples: output.samples };
  return { bytes: movie.format === 'mp4' ? muxMp4(video) : muxWebm(video, 'V_VP9'), frames, complete: frames === movie.frameCount };
}
