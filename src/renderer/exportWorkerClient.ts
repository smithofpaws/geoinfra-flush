// O lado da janela do Worker de exportação. Cria um Worker por exportação (o GIF, o MP4 e o WebM saem dele), repassa o gate da pergunta do Cancel, junta o
// progresso em uma chamada por quadro de animação e termina o Worker no fim, no erro e no Yes. Vídeo sem VideoEncoder dentro do Worker cai no `encodeVideo` da janela
// (o caminho das versões anteriores, com o mesmo gate). Nenhuma regra mora aqui: o pedido, as mensagens e o estado da janela de progresso são de src/core/exportJob.ts.
// O SWF e o Export Image também são pedidos do Worker, e toda exportação (da interface e do MCP) passa por uma fila só do programa: uma de cada vez, na ordem de
// chegada. O Worker de cada pedido é o de reserva, criado em ocioso depois de cada exportação (o módulo já carregado sai do caminho da exportação), ou nasce na vez do
// pedido. O SWF que o Worker já montou de um documento fica guardado aqui (createSwfMemo): o Publish e o Test Movie logo depois do Export Movie não o montam de novo.

import { createExportQueue, createSwfMemo, frameHash, jobVideosLeftOut, slideMovieOfJob, stoppedBeforeStart, type ExportJob, type FromExportWorker, type GateState, type ToExportWorker } from '../core/exportJob';
import { exportGif, gifMovieOf } from '../core/gifExport';
import { documentHasVideo } from '../core/embeddedVideo';
import { createExportVideoFeed } from './exportVideoFeed';
import { reportVideoFailure, videoStats } from './videoCache';
import type { HatchConversionReport } from '../core/hatchConvert';
import type { SoundReplacement } from '../core/swfSoundPlan';
import { exportHtml, type HtmlExportReport } from '../core/htmlCanvas/exportHtml';
import { mp3ForPage } from '../core/htmlCanvas/sounds';
import { mp3Info } from '../core/soundImport';
import { decodeMp3 } from './mp3Decode';
import type { RgbaImage } from '../core/png';
import { swfStepsTotal } from '../core/swfExport';
import type { FontFaceInfo } from '../core/text/sfnt';
import { videoMovieOf } from '../core/videoExport';
import { exportBytes, movieFrames } from './exportImage';
import { ensureBitmaps } from './bitmapCache';
import { ensureFonts, exportFontPayload } from './fontCache';
import { htmlBitmapData } from './htmlCanvas/bitmapData';
import { exportAudioOn, exportHashFrames, exportWorkerOn, noteExportRun, noteSpareWorker, noteWorkerStarted, noteWorkerTerminated, type ExportRunKind } from './exportProbe';
import { setExportRunning } from './framePrefetch';
import { gifBytes } from './gifBytes';
import { swfExported } from './swfBytes';
import type { VideoSoundLoss } from '../core/videoSound';
import { encodeVideo } from './videoEncode';

export interface ExportRunResult {
  /** null só no vídeo parado antes do 1º quadro (nenhum arquivo); o GIF sempre traz bytes (inclusive o GIF sem imagem do Yes antes da 1ª imagem). */
  readonly bytes: Uint8Array | null;
  readonly frames: number;
  readonly complete: boolean;
  /** As faces de dispositivo do Test Movie (só o swf com deviceFaces e o arquivo pronto). */
  readonly deviceFaces?: readonly FontFaceInfo[];
  /** O relatório da Export HTML Canvas (tamanho, quadros guardados e o que foi aproximado), para o Output. */
  readonly html?: HtmlExportReport;
  /** O que a conversão da hachura fez (só com hachura no documento): o Output avisa a que passou do teto de densidade. */
  readonly hatch?: HatchConversionReport;
  /** Os sons que o SWF gravou em outro formato (MP3 e Speech): o Output diz. */
  readonly sounds?: readonly SoundReplacement[];
  /** O vídeo pedido com som que saiu sem ele: o Output diz. */
  readonly soundLost?: VideoSoundLoss;
  /** SWF, HTML Canvas e SVG: quantos vídeos embutidos o arquivo não leva (o Output diz). */
  readonly videoLeftOut?: number;
  /** Onde o desenho e o encoder rodaram: o Worker ou a janela (a sonda do e2e desliga o Worker; o vídeo sem VideoEncoder no Worker cai na janela). */
  readonly path: 'worker' | 'main';
}
export interface ExportRun {
  readonly result: Promise<ExportRunResult>;
  /** Repassa o gate ao Worker (ou ao gate do caminho da janela, no vídeo sem VideoEncoder no Worker). 'stop' é definitivo; dado antes da vez na fila, fecha o `result` na hora (stoppedBeforeStart). */
  send(state: GateState): void;
}

/** O intervalo mínimo entre duas atualizações da barra: cada uma refaz o App, e a barra a 10 por segundo já anda suave. */
const PROGRESS_MIN_MS = 100;

type Outcome = { readonly bytes: Uint8Array | null; readonly frames: number; readonly complete: boolean; readonly deviceFaces?: readonly FontFaceInfo[]; readonly html?: HtmlExportReport; readonly hatch?: HatchConversionReport; readonly sounds?: readonly SoundReplacement[]; readonly soundLost?: VideoSoundLoss };

/** A fila das exportações do programa, da interface e do MCP: uma de cada vez, na ordem de chegada. */
const exportQueue = createExportQueue();

/** O tipo que a sonda guarda: o formato do arquivo (gif, mp4, webm, swf, png, jpeg, svg ou dxf). */
const kindOf = (job: ExportJob): ExportRunKind => (job.kind === 'gif' ? 'gif' : job.kind === 'swf' ? 'swf' : job.kind === 'html' ? 'html' : job.kind === 'image' ? job.request.format : job.format);

/** Por arquivo MP3: o navegador deixou de decodificá-lo? */
const undecodable = new WeakMap<Uint8Array, Promise<boolean>>();

/**
 * Os MP3 que não decodificam (a página os leva em WAV). Conferido na janela: o Worker não tem OfflineAudioContext. Cada arquivo é tentado uma vez.
 */
async function wavSoundsOf(job: ExportJob): Promise<string[]> {
  if (job.kind !== 'html' || !job.options.includeSound) return [];
  const out: string[] = [];
  for (const item of job.doc.media ?? []) {
    if (item.kind !== 'sound' || !item.mp3 || !mp3ForPage(item)) continue;
    let failed = undecodable.get(item.mp3);
    if (!failed) {
      const info = mp3Info(item.mp3)!;
      undecodable.set(item.mp3, (failed = decodeMp3(item.mp3, info.rateHz, info.channels, info.sampleCount).then(() => false, () => true)));
    }
    if (await failed) out.push(item.id);
  }
  return out;
}

/** O Worker nasce de um blob (Vite `?worker&inline`), carregado na primeira exportação: a página do programa vem de file:// e o blob não depende da origem. */
async function spawnWorker(): Promise<Worker> {
  const { default: ExportWorker } = await import('./exportWorker.ts?worker&inline');
  return new ExportWorker();
}

/** O SWF que o Worker já montou, por documento, fontes e Publish Settings (o Worker nasce limpo e não tem o memo do buildSwfMovie que a janela tem). */
const swfMemo = createSwfMemo();

/**
 * O Worker de reserva. Continua "um Worker por exportação" (o da reserva vira o do pedido e é terminado no fim dele); só o carregamento do módulo sai do caminho da
 * exportação. Nasce em ocioso (requestIdleCallback: nunca no meio de um gesto do usuário nem de uma exportação) depois de cada exportação, e não conta como vivo na sonda
 * (workersSpare à parte). Não nasce na partida, que disputaria a abertura do primeiro documento (com ela, o roteiro test-movie, que abre e já pede o Save As sem esperar,
 * perdeu o Save As nas três corridas; sem ela, de vez em quando, como no build de antes): a primeira exportação da sessão cria o Worker dela.
 */
let spare: Worker | null = null;
let spareIdle: number | null = null;
let exporting = false;

function prepareSpare(): void {
  if (spare || spareIdle !== null || typeof requestIdleCallback !== 'function') return;
  spareIdle = requestIdleCallback(() => {
    spareIdle = null;
    if (spare || exporting) return;
    spawnWorker().then(
      (w) => {
        // Uma exportação que começou enquanto o módulo carregava criou o Worker dela: este fica para a próxima (só uma reserva de cada vez).
        if (spare) return w.terminate();
        spare = w;
        // A reserva que falha ao carregar não serve: a próxima exportação cria o Worker dela.
        w.onerror = () => {
          if (spare !== w) return;
          spare = null;
          w.terminate();
          noteSpareWorker(0);
        };
        noteSpareWorker(1);
      },
      () => undefined,
    );
  });
}

/** O Worker do pedido: a reserva, se houver; senão um novo. */
async function takeWorker(): Promise<Worker> {
  if (spareIdle !== null) {
    cancelIdleCallback(spareIdle);
    spareIdle = null;
  }
  const w = spare;
  if (!w) return spawnWorker();
  spare = null;
  w.onerror = null;
  noteSpareWorker(0);
  return w;
}

/**
 * Toda execução passa pela fila do módulo e o Worker só é tomado na vez dela (`marks.begun`): o de reserva ou um novo. `opts.origin` (padrão 'ui') vai para a sonda.
 * O SWF que já está no memo não usa Worker (`marks.spawned` não existe). Um Worker por exportação; o progresso chega juntado (uma chamada por requestAnimationFrame, no máximo uma a cada PROGRESS_MIN_MS); terminate() no fim, no erro e no stop. Rejeita com o erro do Worker
 * (nada é gravado). Na sonda do e2e com o Worker desligado, o GIF sai por gifBytes (síncrono, sem janela), o vídeo por encodeVideo na janela, o SWF por exportSwf (swfBytes) e
 * a imagem por exportBytes: o caminho das versões anteriores.
 */
export function runExportJob(job: ExportJob, onProgress: (done: number, total: number) => void, opts: { readonly origin?: 'ui' | 'mcp' } = {}): ExportRun {
  const kind = kindOf(job);
  const origin = opts.origin ?? 'ui';
  const hashFrames = exportHashFrames();
  const hashes: string[] = [];
  const onFrame = hashFrames ? (image: RgbaImage) => void hashes.push(frameHash(image)) : undefined;
  let state: GateState = 'go';
  let wake: (() => void) | null = null;
  let worker: Worker | null = null;
  /** Fecha o `result` na hora com o resultado parado (o Yes dado enquanto o pedido espera a vez na fila). */
  let settleStopped: ((result: ExportRunResult) => void) | null = null;
  // Instantes da janela (ms desde a época, comparáveis aos do Worker): só a sonda do e2e os lê (custo fixo do Worker).
  const epochNow = (): number => performance.timeOrigin + performance.now();
  const marks: Record<string, number> = { start: epochNow() };
  /** O caminho que a exportação teria usado: o do Worker, ou o da janela com a sonda do e2e desligando o Worker. */
  const pathOf = (): 'worker' | 'main' => (exportWorkerOn() ? 'worker' : 'main');

  const send = (next: GateState): void => {
    if (state === 'stop') return;
    state = next;
    wake?.();
    wake = null;
    worker?.postMessage({ type: 'gate', state: next } satisfies ToExportWorker);
    // Um Yes antes da vez na fila (`marks.begun` ainda não existe) não espera os pedidos da frente, que podem durar minutos (o MCP exportando um GIF): o resultado parado sai agora e
    // a janela fecha. A tarefa da fila continua lá e, na vez dela, só vê o 'stop' e passa sem fontes e sem Worker.
    if (next === 'stop' && marks.begun === undefined) settleStopped?.({ ...stoppedBeforeStart(job), path: pathOf() });
  };

  /** O gate do caminho da janela: espera enquanto a pergunta do Cancel está aberta. */
  const gate = async (): Promise<'go' | 'stop'> => {
    while (state === 'pause') await new Promise<void>((resolve) => (wake = resolve));
    return state === 'stop' ? 'stop' : 'go';
  };

  /** As imagens de vídeo decodificadas para esta exportação (a sonda do e2e): as do feed do Worker ou as do caminho da janela. */
  let videoDecodes = 0;

  const onMain = async (): Promise<Outcome> => {
    if (job.kind === 'gif' && documentHasVideo(job.doc)) {
      // Com vídeo o desenho espera os quadros: o passo a passo, e não o gifBytes síncrono.
      const slides = slideMovieOfJob(job);
      const movie = gifMovieOf(job.doc, job.options, slides);
      const frames = movieFrames(job.doc, slides, movie.plan, movie.frameCount);
      try {
        return await exportGif(movie, {
          render: (k) => {
            const image = frames.render(k);
            onFrame?.(image);
            return image;
          },
          gate,
          progress: onProgress,
          ...(frames.prepare ? { prepare: frames.prepare } : {}),
        });
      } finally {
        frames.close();
      }
    }
    if (job.kind === 'gif') {
      const slides = slideMovieOfJob(job);
      const made = gifBytes(job.doc, job.options, onFrame, slides);
      return { bytes: made.bytes, frames: gifMovieOf(job.doc, job.options, slides).frameCount, complete: true };
    }
    let hatch: HatchConversionReport | undefined;
    const onHatch = (report: HatchConversionReport): void => {
      hatch = report;
    };
    if (job.kind === 'swf') {
      let sounds: readonly SoundReplacement[] | undefined;
      const made = await swfExported(job.doc, job.settings, job.deviceFaces, onHatch, (replaced) => {
        sounds = replaced;
      });
      return { bytes: made.bytes, frames: made.frames, complete: true, ...(made.deviceFaces ? { deviceFaces: made.deviceFaces } : {}), ...(hatch ? { hatch } : {}), ...(sounds ? { sounds } : {}) };
    }
    if (job.kind === 'image') {
      const bytes = await exportBytes(job.source, job.request, await ensureFonts(job.doc), onHatch);
      return { bytes, frames: 1, complete: true, ...(hatch ? { hatch } : {}) };
    }
    if (job.kind === 'html') {
      // O mesmo exportHtml do Worker, na janela (a sonda do e2e com o Worker desligado): fontes, bitmaps decodificados e o gate da pergunta do Cancel.
      const [env, payload] = [await ensureFonts(job.doc), await exportFontPayload(job.doc)];
      await ensureBitmaps(job.doc);
      const made = await exportHtml(job.doc, job.options, { fonts: env, payload, bitmap: htmlBitmapData, player: job.player, gate, progress: onProgress, onHatch, wavSounds: await wavSoundsOf(job) });
      return { bytes: made.bytes, frames: made.report.movieFrames, complete: made.bytes !== null, html: made.report, ...(hatch ? { hatch } : {}) };
    }
    const slides = slideMovieOfJob(job);
    const movie = videoMovieOf(job.doc, job.format, job.size, job.quality, slides);
    return encodeVideo(job.doc, movie, { slides, gate, progress: onProgress, sound: job.sound, audio: exportAudioOn(), ...(onFrame ? { onFrame } : {}) });
  };

  /** null = o Worker não tem VideoEncoder: o chamador exporta pela janela. */
  const inWorker = async (): Promise<(Outcome & { frameHashes: readonly string[] }) | null> => {
    const fonts = await exportFontPayload(job.doc);
    marks.fonts = epochNow();
    // O SWF que o Worker já montou deste documento (com as mesmas fontes e Publish Settings) sai do memo; ao Test Movie, se faltam só as faces, o Worker monta só elas.
    let sent: ExportJob = job;
    // O relatório da hachura do arquivo que o memo já tem (o Worker, com o arquivo pronto, não converte nada e não o devolve).
    let known: HatchConversionReport | undefined;
    // E os sons trocados, que o segundo Test Movie do mesmo documento avisa de novo.
    let knownSounds: readonly SoundReplacement[] | undefined;
    if (job.kind === 'swf') {
      const plan = swfMemo.plan(job, fonts);
      known = plan.kind === 'full' ? undefined : plan.hatch;
      knownSounds = plan.kind === 'full' ? undefined : plan.sounds;
      if (plan.kind === 'done') {
        const total = swfStepsTotal(job.doc, job.deviceFaces);
        onProgress(total, total);
        marks.done = epochNow();
        return { bytes: plan.bytes, frames: plan.frames, complete: true, frameHashes: [], ...(plan.deviceFaces ? { deviceFaces: plan.deviceFaces } : {}), ...(known ? { hatch: known } : {}), ...(knownSounds ? { sounds: knownSounds } : {}) };
      }
      if (plan.kind === 'faces') sent = { ...job, built: plan.bytes };
    }
    const wavSounds = await wavSoundsOf(job);
    const w = await takeWorker();
    marks.spawned = epochNow();
    worker = w;
    noteWorkerStarted();
    return new Promise((resolve, reject) => {
      let frame = 0;
      let timer: ReturnType<typeof setTimeout> | null = null;
      let lastFlush = -Infinity;
      let latest: readonly [number, number] | null = null;
      let closed = false;
      /** Os vídeos desta exportação, com um decodificador à parte do do palco (nasce no primeiro pedido do Worker). */
      const video = createExportVideoFeed(job.doc.media ?? [], (message, transfer) => w.postMessage(message, transfer), reportVideoFailure);
      const close = (): void => {
        if (closed) return;
        closed = true;
        videoDecodes = video.decodes();
        video.close();
        if (frame) cancelAnimationFrame(frame);
        if (timer !== null) clearTimeout(timer);
        w.terminate();
        worker = null;
        noteWorkerTerminated();
      };
      const flush = (): void => {
        frame = 0;
        lastFlush = performance.now();
        if (latest) onProgress(latest[0], latest[1]);
        latest = null;
      };
      /** Uma chamada por quadro de animação e no máximo uma a cada PROGRESS_MIN_MS. */
      const schedule = (): void => {
        if (frame || timer !== null || closed) return;
        timer = setTimeout(() => {
          timer = null;
          if (!closed) frame = requestAnimationFrame(flush);
        }, Math.max(0, lastFlush + PROGRESS_MIN_MS - performance.now()));
      };
      const fail = (message: string): void => {
        close();
        reject(new Error(message));
      };
      w.onmessage = (event: MessageEvent<FromExportWorker>) => {
        const m = event.data;
        if (m.type === 'progress') {
          if (marks.firstProgress === undefined) marks.firstProgress = epochNow();
          latest = [m.done, m.total];
          schedule();
        } else if (m.type === 'done') {
          marks.done = epochNow();
          for (const [name, at] of Object.entries(m.marks ?? {})) marks[`w.${name}`] = at;
          close();
          const hatch = m.hatch ?? known;
          const sounds = m.sounds ?? knownSounds;
          if (job.kind === 'swf' && m.complete && m.bytes) swfMemo.store(job, fonts, { bytes: m.bytes, frames: m.frames, ...(m.deviceFaces ? { deviceFaces: m.deviceFaces } : {}), ...(hatch ? { hatch } : {}), ...(sounds ? { sounds } : {}) });
          resolve({ bytes: m.bytes, frames: m.frames, complete: m.complete, frameHashes: m.frameHashes ?? [], ...(m.deviceFaces ? { deviceFaces: m.deviceFaces } : {}), ...(m.html ? { html: m.html } : {}), ...(hatch ? { hatch } : {}), ...(sounds ? { sounds } : {}), ...(m.soundLost ? { soundLost: m.soundLost } : {}) });
        } else if (m.type === 'video') {
          video.wanted(m.wants, m.seen);
        } else if (m.type === 'unsupported') {
          close();
          resolve(null);
        } else fail(m.message);
      };
      w.onerror = (event) => fail(event.message || 'O Worker de exportação falhou.');
      w.onmessageerror = () => fail('O Worker de exportação devolveu uma mensagem ilegível.');
      // O clone do documento pode falhar (DataCloneError): o erro sobe como o do Worker, com o Worker terminado (nenhum fica vivo).
      try {
        w.postMessage({ type: 'start', job: sent, fonts, hashFrames, ...(wavSounds.length ? { wavSounds } : {}), ...(exportAudioOn() ? {} : { audio: false as const }) } satisfies ToExportWorker);
        marks.posted = epochNow();
        // Um Cancel dado antes de o Worker existir vale desde o começo.
        if (state !== 'go') w.postMessage({ type: 'gate', state } satisfies ToExportWorker);
      } catch (err) {
        fail(err instanceof Error ? err.message : String(err));
      }
    });
  };

  const queued = exportQueue(async (): Promise<ExportRunResult> => {
    marks.begun = epochNow();
    const decodesBefore = videoStats().decodes;
    const note = (path: 'worker' | 'main', done: Outcome, frameHashes: readonly string[]): ExportRunResult => {
      noteExportRun({ ...(documentHasVideo(job.doc) ? { videoDecodes: path === 'worker' ? videoDecodes : videoStats().decodes - decodesBefore } : {}), path, kind, origin, frames: done.frames, complete: done.complete, bytes: done.bytes?.length ?? 0, frameHashes, marks: { ...marks, done: marks.done ?? epochNow() } });
      const left = jobVideosLeftOut(job);
      return { bytes: done.bytes, frames: done.frames, complete: done.complete, path, ...(left ? { videoLeftOut: left } : {}), ...(done.deviceFaces ? { deviceFaces: done.deviceFaces } : {}), ...(done.html ? { html: done.html } : {}), ...(done.hatch ? { hatch: done.hatch } : {}), ...(done.sounds ? { sounds: done.sounds } : {}), ...(done.soundLost ? { soundLost: done.soundLost } : {}) };
    };
    // Um Yes dado antes da vez (a janela já fechou, ver `send`): nem as fontes (IPC) nem o Worker, que nasceria só para parar no 1º gate.
    if (state === 'stop') return note(pathOf(), stoppedBeforeStart(job), []);
    exporting = true;
    // O adiantamento dos quadros do palco espera a exportação: o quadro adiantado do documento grande passava dos 50 ms com o Worker trabalhando.
    setExportRunning(true);
    try {
      if (exportWorkerOn()) {
        const viaWorker = await inWorker();
        if (viaWorker) return note('worker', viaWorker, viaWorker.frameHashes);
      }
      return note('main', await onMain(), hashes);
    } finally {
      // A reserva da próxima exportação, no próximo ocioso.
      exporting = false;
      setExportRunning(false);
      prepareSpare();
    }
  });
  // O resultado sai da fila, ou antes dela se um Yes chegar na espera (`send`). A tarefa que perde a corrida não deixa rejeição solta: o race já a escuta.
  const result = Promise.race([queued, new Promise<ExportRunResult>((resolve) => (settleStopped = resolve))]);

  return { result, send };
}
