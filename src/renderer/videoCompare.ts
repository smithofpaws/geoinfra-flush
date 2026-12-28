// A prova do vídeo gravado (e2e `compareVideo`): o arquivo MP4 ou WebM que o Flush gravou é lido pelo readVideoFile do core, decodificado de verdade pelo
// VideoDecoder do Chromium e, em paralelo, aberto pelo <video> do Chromium (o demuxer dele, independente do nosso leitor); cada quadro decodificado é comparado com o desenho
// do documento no mesmo quadro (o mesmo movieFrameRenderer da exportação). O processo principal liga isto pela ação `compareVideo` (window.runVideoCompare).

import { slideMovieOf } from '../core/slideMovie';
import { parseDocument } from '../core/nfl';
import { readVideoFile, colorSpaceOf, type VideoFileInfo } from '../core/videoFile';
import { videoMovieOf, type VideoFormat } from '../core/videoExport';
import { movieVideoWants } from '../core/exportJob';
import { holdVideoFrames } from './videoCache';
import { movieFrameRenderer } from './exportImage';
import { compareSound, type SoundCompareInput, type SoundCompareResult } from './videoSoundCompare';

export interface VideoCompareInput {
  /** O arquivo em base64. */
  readonly video: string;
  /** O texto do .nfl e o nome (o parseDocument). */
  readonly nfl: string;
  readonly nflName: string;
  readonly format: VideoFormat;
  /** O tamanho pedido na janela (o plano sai do videoMovieOf). */
  readonly size: readonly [number, number];
  /** Quadros (de 1) a comparar; null = todos. */
  readonly sample: readonly number[] | null;
  /** O quadro (de 1) do composto e do PNG. */
  readonly frame: number;
  /** Numa apresentação: o tempo por slide com que o vídeo foi gravado. */
  readonly secondsPerSlide?: number;
  /** A comparação do som; ausente = o som não é conferido. */
  readonly sound?: SoundCompareInput;
}

export interface VideoCompareResult {
  readonly info: Omit<VideoFileInfo, 'samples' | 'description'>;
  /** O <video> do Chromium (o demuxer dele, independente do readVideoFile). */
  readonly media: { readonly duration: number; readonly width: number; readonly height: number } | { readonly error: string };
  readonly movie: { readonly width: number; readonly height: number; readonly frameCount: number; readonly fps: number };
  /** Quadros que o VideoDecoder devolveu. */
  readonly decoded: number;
  /** Média por canal de cada quadro comparado (null = não comparado). */
  readonly means: readonly (number | null)[];
  /** O desenho | o decodificado | as diferenças (canal acima de 16 em vermelho), PNG em data URL. */
  readonly composite: string;
  /** O quadro `frame` decodificado, PNG em data URL. */
  readonly framePng: string;
  /** null sem `sound` no pedido ou sem faixa de som no arquivo. */
  readonly heard: SoundCompareResult | null;
}

const bytesOfBase64 = (b64: string): Uint8Array => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

/** O que o <video> do Chromium enxerga do arquivo: duração e tamanho (ou o erro). */
async function mediaOf(bytes: Uint8Array, format: VideoFormat): Promise<VideoCompareResult['media']> {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: format === 'mp4' ? 'video/mp4' : 'video/webm' }));
  try {
    const video = document.createElement('video');
    video.muted = true;
    video.preload = 'metadata';
    const loaded = new Promise<VideoCompareResult['media']>((resolve) => {
      video.onloadedmetadata = () => resolve({ duration: video.duration, width: video.videoWidth, height: video.videoHeight });
      video.onerror = () => resolve({ error: video.error?.message || 'o <video> não leu o arquivo' });
      setTimeout(() => resolve({ error: 'o <video> não leu o arquivo em 10 s' }), 10000);
    });
    video.src = url;
    return await loaded;
  } finally {
    URL.revokeObjectURL(url);
  }
}

const canvasOf = (w: number, h: number) => {
  const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
  return { canvas, ctx: canvas.getContext('2d', { willReadFrequently: true })! };
};

async function runVideoCompare(input: VideoCompareInput): Promise<VideoCompareResult> {
  const bytes = bytesOfBase64(input.video);
  const file = readVideoFile(bytes);
  const parsed = parseDocument(input.nfl, input.nflName);
  if (!parsed.ok) throw new Error(`O documento ${input.nflName} não abre: ${parsed.error.message}`);
  const doc = parsed.doc;
  const slides = input.secondsPerSlide === undefined ? null : slideMovieOf(doc, input.secondsPerSlide);
  const movie = videoMovieOf(doc, input.format, { width: input.size[0], height: input.size[1] }, 100, slides);
  const draw = movieFrameRenderer(doc, slides, movie.plan, doc.backgroundColor);
  const { samples, description, ...info } = file;
  const media = await mediaOf(bytes, input.format);

  const wanted = input.sample ? new Set(input.sample) : null;
  // O desenho de cada quadro é síncrono: com vídeo embutido, os quadros dos comparados são decodificados antes (num documento assim o roteiro dá `sample`).
  // Ficam seguros até o fim da comparação, mesmo que juntos passem do teto.
  let release: (() => void) | null = null;
  if (doc.media && wanted) {
    const wants = [...wanted, input.frame].flatMap((k) => movieVideoWants(doc, slides, k - 1, movie.frameCount, 0).wants);
    release = await holdVideoFrames(wants, doc.media);
  }
  const means: (number | null)[] = Array.from({ length: file.frames }, () => null);
  const shown = { ours: null as ImageData | null, theirs: null as ImageData | null };
  let decodedCount = 0;
  let failure: Error | null = null;
  const { ctx: frameCtx } = canvasOf(file.width, file.height);

  const decoder = new VideoDecoder({
    output: (frame) => {
      try {
        const k = Math.round((frame.timestamp * file.fps) / 1e6); // índice de 0 do quadro
        decodedCount++;
        if (k < 0 || k >= file.frames || (wanted && !wanted.has(k + 1) && k + 1 !== input.frame)) return;
        frameCtx.drawImage(frame, 0, 0);
        const decoded = frameCtx.getImageData(0, 0, file.width, file.height);
        const drawn = draw(k);
        let sum = 0;
        for (let i = 0; i < decoded.data.length; i += 4) for (let c = 0; c < 3; c++) sum += Math.abs(decoded.data[i + c]! - drawn.data[i + c]!);
        if (!wanted || wanted.has(k + 1)) means[k] = sum / (file.width * file.height * 3);
        if (k + 1 === input.frame) {
          shown.theirs = decoded;
          shown.ours = new ImageData(new Uint8ClampedArray(drawn.data), drawn.width, drawn.height);
        }
      } catch (err) {
        failure ??= err as Error;
      } finally {
        frame.close();
      }
    },
    error: (e) => {
      failure ??= e instanceof Error ? e : new Error(String(e));
    },
  });
  decoder.configure({
    codec: file.codec,
    codedWidth: file.width,
    codedHeight: file.height,
    ...(description ? { description } : {}),
    ...(file.color ? { colorSpace: colorSpaceOf(file.color)! as VideoColorSpaceInit } : {}),
  });
  for (const s of samples) decoder.decode(new EncodedVideoChunk({ type: s.key ? 'key' : 'delta', timestamp: s.timestampUs, duration: s.durationUs, data: s.data }));
  await decoder.flush().finally(() => release?.());
  decoder.close();
  if (failure) throw failure;

  // O composto do quadro pedido: o desenho | o decodificado | as diferenças (canal acima de 16 em vermelho).
  const { canvas, ctx } = canvasOf(file.width * 3, file.height);
  const diff = new ImageData(file.width, file.height);
  if (shown.ours && shown.theirs) {
    ctx.putImageData(shown.ours, 0, 0);
    ctx.putImageData(shown.theirs, file.width, 0);
    for (let i = 0; i < diff.data.length; i += 4) {
      const bad = [0, 1, 2].some((c) => Math.abs(shown.ours!.data[i + c]! - shown.theirs!.data[i + c]!) > 16);
      diff.data.set(bad ? [255, 0, 0, 255] : [0, 0, 0, 255], i);
    }
    ctx.putImageData(diff, file.width * 2, 0);
  }
  const { canvas: single, ctx: singleCtx } = canvasOf(file.width, file.height);
  if (shown.theirs) singleCtx.putImageData(shown.theirs, 0, 0);
  return {
    info,
    media,
    movie: { width: movie.width, height: movie.height, frameCount: movie.frameCount, fps: movie.fps },
    decoded: decodedCount,
    means,
    composite: canvas.toDataURL('image/png'),
    framePng: single.toDataURL('image/png'),
    heard: input.sound && info.sound ? await compareSound(bytes, input.format, doc, file.frames, input.sound, slides) : null,
  };
}

declare global {
  interface Window {
    runVideoCompare: (input: VideoCompareInput) => Promise<VideoCompareResult>;
  }
}

window.runVideoCompare = runVideoCompare;
