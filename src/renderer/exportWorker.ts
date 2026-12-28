// O Worker de exportação dos filmes. Desenha cada quadro (renderExportImage: o mesmo desenho do palco sobre uma OffscreenCanvas, pelo canvasFactory) e
// codifica o GIF (exportGif) ou o vídeo (encodeVideo) fora da thread da interface, que continua pintando a barra de progresso e respondendo ao Cancel. Um Worker por
// exportação (exportWorkerClient.ts): recebe o pedido, as fontes e o gate nas mensagens de src/core/exportJob.ts e devolve o progresso e os bytes. Nenhuma regra mora
// aqui; a do GIF é do core (gifExport.ts) e a do vídeo, do videoExport.ts.
// O SWF (exportSwf: montar o filme, os bitmaps, gravar e comprimir) e o Export Image (exportImageFile: PNG, JPEG e SVG) são pedidos do mesmo Worker, com o mesmo
// gate da pergunta do Cancel. O SWF não desenha em tela (só decodifica os bitmaps que o plano pede); a imagem desenha com o renderExportImage de sempre.

import { exportImageFile } from '../core/exportImageFile';
import { frameHash, slideMovieOfJob, type FromExportWorker, type GateState, type ToExportWorker } from '../core/exportJob';
import { exportGif, gifMovieOf } from '../core/gifExport';
import type { MediaItem } from '../core/document';
import { documentHasVideo } from '../core/embeddedVideo';
import { VIDEO_WORKER_BYTES, videoItemOf } from '../core/videoFrames';
import type { HatchConversionReport } from '../core/hatchConvert';
import type { SoundReplacement } from '../core/swfSoundPlan';
import { exportHtml, type HtmlExportReport } from '../core/htmlCanvas/exportHtml';
import type { RgbaImage } from '../core/png';
import { exportSwf } from '../core/swfExport';
import { videoEncoderSettings, videoMovieOf } from '../core/videoExport';
import { bitmapSourcePixels, ensureBitmaps } from './bitmapCache';
import { deflateZlib } from './deflate';
import { movieFrames, renderExportImage, withSourceVideo } from './exportImage';
import { deliverVideoFrame, installVideoSource, setVideoBudget } from './videoStore';
import { fontEnvironment, installFontPayload } from './fontCache';
import { htmlBitmapData } from './htmlCanvas/bitmapData';
import { encodeVideo } from './videoEncode';

interface WorkerScope {
  postMessage(message: FromExportWorker, transfer?: Transferable[]): void;
  onmessage: ((e: MessageEvent<ToExportWorker>) => void) | null;
}
type FromDone = Extract<FromExportWorker, { type: 'done' }>;
const scope = self as unknown as WorkerScope;
const post = (message: FromExportWorker, transfer: Transferable[] = []): void => scope.postMessage(message, transfer);

/** O último estado do gate que a janela mandou; 'stop' é definitivo (um Yes já dado não volta). */
let gateState: GateState = 'go';
let wake: (() => void) | null = null;
let started = false;
/** A mídia do pedido, para os quadros de vídeo que chegam. */
let jobMedia: readonly MediaItem[] = [];
/** O número da última entrega de vídeo processada: vai no pedido. */
let seenVideo = 0;

/** Cede ao laço de eventos sem o piso de 4 ms do setTimeout encadeado: as mensagens da janela (gate) chegam antes do passo seguinte. */
const nextTurn = (): Promise<void> =>
  new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(0);
  });

/** Antes de cada passo: cede, e com a pergunta do Cancel aberta (pause) espera o Yes ou o No. */
async function gate(): Promise<'go' | 'stop'> {
  await nextTurn();
  while (gateState === 'pause') await new Promise<void>((resolve) => (wake = resolve));
  return gateState === 'stop' ? 'stop' : 'go';
}

/** O instante (performance.now) da última cessão ao laço do gateEvery. */
let lastTurn = -Infinity;
/** Quanto o SWF e a imagem trabalham entre duas cessões ao laço: os passos deles duram frações de ms (241 no grande, 1200 num filme de 600 quadros). */
const TURN_EVERY_MS = 8;

/** O gate do SWF e da imagem: como o gate, mas só cede ao laço se passaram TURN_EVERY_MS desde a última cessão. A pergunta aberta (pause) espera do mesmo jeito. */
async function gateEvery(): Promise<'go' | 'stop'> {
  if (performance.now() - lastTurn >= TURN_EVERY_MS) {
    await nextTurn();
    lastTurn = performance.now();
  }
  while (gateState === 'pause') {
    await new Promise<void>((resolve) => (wake = resolve));
    lastTurn = performance.now();
  }
  return gateState === 'stop' ? 'stop' : 'go';
}

const progress = (done: number, total: number): void => post({ type: 'progress', done, total });

/** Os bytes que atravessam a mensagem sem cópia: o buffer inteiro (uma visão menor é copiada antes, senão o clone levaria o buffer todo). */
function transferable(bytes: Uint8Array | null): { bytes: Uint8Array | null; transfer: Transferable[] } {
  if (!bytes) return { bytes, transfer: [] };
  const exact = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes : bytes.slice();
  return { bytes: exact, transfer: [exact.buffer as ArrayBuffer] };
}

const epochNow = (): number => performance.timeOrigin + performance.now();

async function run(message: Extract<ToExportWorker, { type: 'start' }>, received: number): Promise<void> {
  const { job, fonts, hashFrames, wavSounds } = message;
  const doc = job.doc;
  const marks: Record<string, number> = { received };
  installFontPayload(fonts, doc.embeddedFonts);
  // Os vídeos: o Worker não tem a página do Ruffle; pede os quadros à janela, com um teto menor de memória.
  const media = doc.media ?? [];
  if (documentHasVideo(doc)) {
    jobMedia = media;
    setVideoBudget(VIDEO_WORKER_BYTES);
    // Só o id e o quadro: a stream seria clonada na mensagem.
    installVideoSource({ want: (wants) => post({ type: 'video', wants: wants.map(({ mediaId, frame }) => ({ mediaId, frame })), seen: seenVideo }) });
  }
  // O SWF decodifica só os bitmaps que o plano pede (swfBitmapEntry) e o SVG e o DXF não desenham em tela; quem desenha precisa de todos prontos.
  if (job.kind !== 'swf' && !(job.kind === 'image' && (job.request.format === 'svg' || job.request.format === 'dxf'))) await ensureBitmaps(doc);
  marks.ready = epochNow();
  const hashes: string[] = [];
  const onFrame = hashFrames ? (image: RgbaImage) => void hashes.push(frameHash(image)) : undefined;
  let result: { bytes: Uint8Array | null; frames: number; complete: boolean; deviceFaces?: FromDone['deviceFaces']; soundLost?: FromDone['soundLost'] };
  let htmlReport: HtmlExportReport | undefined;
  // O que a conversão da hachura fez (o Output avisa a que passou do teto de densidade): o SWF, o SVG, o DXF e a página a convertem aqui, dentro do Worker.
  let hatchReport: HatchConversionReport | undefined;
  const onHatch = (report: HatchConversionReport): void => {
    hatchReport = report;
  };
  let soundReport: readonly SoundReplacement[] | undefined;
  if (job.kind === 'swf') {
    // Com `built` (o memo da janela) o arquivo já vem montado e só as faces de dispositivo são montadas aqui.
    const made = await exportSwf(doc, job.settings, {
      fonts: fontEnvironment(),
      pixels: bitmapSourcePixels,
      deflate: deflateZlib,
      gate: gateEvery,
      progress,
      deviceFaces: job.deviceFaces,
      onHatch,
      onSounds: (replaced) => {
        soundReport = replaced;
      },
      ...(job.built ? { built: job.built } : {}),
    });
    result = { bytes: made.bytes, frames: made.frames, complete: made.bytes !== null, ...(made.deviceFaces ? { deviceFaces: made.deviceFaces } : {}) };
  } else if (job.kind === 'image') {
    const write = () =>
      exportImageFile(job.source, job.request, {
        render: (plan, background) => renderExportImage(job.source, plan, background),
        deflate: deflateZlib,
        fonts: fontEnvironment(),
        gate: gateEvery,
        progress,
        onHatch,
      });
    const bytes = await (job.request.format === 'png' || job.request.format === 'jpeg' ? withSourceVideo(job.source, write) : write());
    result = { bytes, frames: bytes ? 1 : 0, complete: bytes !== null };
  } else if (job.kind === 'html') {
    // O filme pré-calculado, os bitmaps (já decodificados acima) e as fontes que o texto usa, numa página só; o mesmo gate do SWF e da imagem.
    const made = await exportHtml(doc, job.options, { fonts: fontEnvironment(), payload: fonts, bitmap: htmlBitmapData, player: job.player, gate: gateEvery, progress, onHatch, ...(wavSounds ? { wavSounds } : {}) });
    htmlReport = made.report;
    result = { bytes: made.bytes, frames: made.report.movieFrames, complete: made.bytes !== null };
  } else if (job.kind === 'gif') {
    const slides = slideMovieOfJob(job);
    const movie = gifMovieOf(doc, job.options, slides);
    const frames = movieFrames(doc, slides, movie.plan, movie.frameCount);
    try {
      result = await exportGif(movie, {
        render: (k) => {
          if (marks.first === undefined) marks.first = epochNow();
          const image = frames.render(k);
          onFrame?.(image);
          return image;
        },
        gate,
        progress,
        ...(frames.prepare ? { prepare: frames.prepare } : {}),
      });
    } finally {
      frames.close();
    }
  } else {
    const slides = slideMovieOfJob(job);
    const movie = videoMovieOf(doc, job.format, job.size, job.quality, slides);
    // Sem VideoEncoder (ou sem a configuração) aqui dentro: a janela exporta o vídeo pelo caminho de antes.
    if (typeof VideoEncoder === 'undefined' || !(await VideoEncoder.isConfigSupported(videoEncoderSettings(movie) as VideoEncoderConfig)).supported) {
      post({ type: 'unsupported' });
      return;
    }
    result = await encodeVideo(doc, movie, { gate, progress, sound: job.sound, slides, ...(message.audio === false ? { audio: false } : {}), ...(onFrame ? { onFrame } : {}) });
  }
  const { bytes, transfer } = transferable(result.bytes);
  marks.end = epochNow();
  post({ type: 'done', bytes, frames: result.frames, complete: result.complete, marks, ...(hashFrames ? { frameHashes: hashes } : {}), ...(result.deviceFaces ? { deviceFaces: result.deviceFaces } : {}), ...(htmlReport ? { html: htmlReport } : {}), ...(hatchReport ? { hatch: hatchReport } : {}), ...(soundReport ? { sounds: soundReport } : {}), ...(result.soundLost ? { soundLost: result.soundLost } : {}) }, transfer);
}

scope.onmessage = (event) => {
  const message = event.data;
  if (message.type === 'gate') {
    if (gateState !== 'stop') gateState = message.state;
    wake?.();
    wake = null;
    return;
  }
  if (message.type === 'videoFrame') {
    const item = videoItemOf(jobMedia, message.mediaId);
    seenVideo = message.n;
    if (item) deliverVideoFrame(message, message.image as ImageBitmap | null, item.stream);
    return;
  }
  if (started) return;
  started = true;
  run(message, epochNow()).catch((err: unknown) => post({ type: 'error', message: err instanceof Error ? err.message : String(err) }));
};
