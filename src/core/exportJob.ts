// A exportação dos filmes (GIF, MP4 e WebM) num Worker. O pedido que o Worker recebe, as mensagens nos dois sentidos, o estado da janela de progresso e
// da pergunta do Cancel (o mesmo do vídeo, agora comum ao GIF), o título por pedido e o hash do quadro que prova "igual byte a byte". Puro e imutável: o
// desenho, o Worker e o encoder moram no renderer; nada daqui entra no documento nem no Desfazer.
// O SWF (Export Movie, Publish, Test Movie e o MCP) e o Export Image (PNG, JPEG, SVG e DXF) entram como pedidos do mesmo Worker; a fila única das exportações
// (da interface e do MCP) e o que fazer com o resultado depois de um Yes (exportFinish) também são daqui.

import type { Doc } from './document';
import { documentHasVideo, videosLeftOut } from './embeddedVideo';
import { movieFrameSource } from './scenePlay';
import { exportFrameVideoWants, frameVideoIds, videoFrameBytes, videoItemOf, type VideoWant } from './videoFrames';
import { FACTORY_SLIDE_SECONDS, minSlideSeconds, type GifExportOptions } from './exportDialog';
import { exportFrameOf, type ExportRequest, type ExportSource } from './exportImage';
import { IMAGE_PROGRESS_TITLE, imageStepsTotal } from './exportImageFile';
import type { HatchConversionReport } from './hatchConvert';
import { emptyAnimatedGif, GIF_PROGRESS_TITLE, gifMovieOf, gifStepsTotal } from './gifExport';
import { HTML_PROGRESS_TITLE, htmlStepsTotal, type HtmlExportOptions, type HtmlExportReport } from './htmlCanvas/exportHtml';
import type { RgbaImage } from './png';
import type { PublishSettings } from './publish';
import { slideMovieFrame, slideMovieOf, type SlideMovie } from './slideMovie';
import type { SoundReplacement } from './swfSoundPlan';
import { SWF_PROGRESS_TITLE, swfStepsTotal } from './swfExport';
import type { FontMappingPrefs, FontStyleName } from './text/fonts';
import type { FontFaceInfo } from './text/sfnt';
import { VIDEO_TITLES, videoMovieOf, type VideoFormat, type VideoSize } from './videoExport';
import type { VideoSound, VideoSoundLoss } from './videoSound';

/** O que o Worker exporta: o documento como o Save o grava (cópia do postMessage, só leitura) e as opções que a janela de opções confirmou. */
export type ExportJob =
  /** `slideSeconds`: o tempo por slide de uma apresentação (slideMovieOfJob). */
  | { readonly kind: 'gif'; readonly doc: Doc; readonly options: GifExportOptions; readonly slideSeconds?: number }
  | { readonly kind: 'video'; readonly doc: Doc; readonly format: VideoFormat; readonly size: VideoSize; readonly quality: number; readonly sound: VideoSound; readonly slideSeconds?: number }
  /**
   * Export Movie, Publish, Test Movie, Test Scene, Publish Preview e o MCP. `built`: o arquivo que o Worker já montou deste documento (createSwfMemo); o Worker só
   * monta as faces de dispositivo (exportSwf, deps.built).
   */
  | { readonly kind: 'swf'; readonly doc: Doc; readonly settings: PublishSettings; readonly deviceFaces: boolean; readonly built?: Uint8Array }
  /**
   * Export Image e o MCP. `source` é tirado de `doc` (o clone do postMessage guarda a identidade dentro da mensagem: a Timeline não vai duas vezes); num slide, as timelines
   * e a Library das telas (`source.slide`) também são as do documento.
   */
  | { readonly kind: 'image'; readonly doc: Doc; readonly source: ExportSource; readonly request: ExportRequest }
  /** Export HTML Canvas e o MCP. `player` = o código do player da página (o build do módulo virtual; o Worker não importa o Vite). */
  | { readonly kind: 'html'; readonly doc: Doc; readonly options: HtmlExportOptions; readonly player: string };

/** O que o Worker precisa para montar o mesmo FontEnvironment da janela (FontFile tem métodos e não atravessa o postMessage: vão os bytes). */
export interface FontPayload {
  readonly catalog: readonly FontFaceInfo[];
  readonly mapping: FontMappingPrefs;
  readonly defaultFont: string;
  readonly defaultStyle: FontStyleName | '';
  readonly faces: readonly { readonly info: FontFaceInfo; readonly bytes: Uint8Array }[];
}

/** O que a janela diz ao Worker antes de cada passo: segue, espera (a pergunta aberta) ou fecha com o que foi feito. */
export type GateState = 'go' | 'pause' | 'stop';

export type ToExportWorker =
  | {
      readonly type: 'start';
      readonly job: ExportJob;
      readonly fonts: FontPayload;
      readonly hashFrames: boolean;
      /** Export HTML Canvas: os ids dos MP3 que o navegador não decodifica (vão em WAV). */
      readonly wavSounds?: readonly string[];
      /** false = como numa máquina sem encoder de áudio (só a sonda do e2e). */
      readonly audio?: false;
    }
  | { readonly type: 'gate'; readonly state: GateState }
  /** O quadro de vídeo que o Worker pediu (null = não se decodifica). `n` = o número desta entrega. */
  | { readonly type: 'videoFrame'; readonly mediaId: string; readonly frame: number; readonly image: VideoImage | null; readonly n: number };

/** O ImageBitmap de um quadro, com a borda de 1 px repetida; opaco para o core. */
export interface VideoImage {
  readonly width: number;
  readonly height: number;
}

export type FromExportWorker =
  /** Os quadros de vídeo que o próximo desenho e os seguintes pedem: a janela decodifica e transfere cada um. */
  /** `seen` = o número da última entrega que o Worker processou (0 no começo). */
  | { readonly type: 'video'; readonly wants: readonly VideoWant[]; readonly seen: number }
  | { readonly type: 'progress'; readonly done: number; readonly total: number }
  /** bytes null só no vídeo parado antes do 1º quadro; o GIF sempre traz bytes (inclusive o GIF sem imagem do Yes antes da 1ª imagem). */
  | {
      readonly type: 'done';
      readonly bytes: Uint8Array | null;
      readonly frames: number;
      readonly complete: boolean;
      readonly frameHashes?: readonly string[];
      /** As faces de dispositivo que o Ruffle recebe (só o swf com deviceFaces e o arquivo pronto). */
      readonly deviceFaces?: readonly FontFaceInfo[];
      /** O relatório da Export HTML Canvas (o tamanho do arquivo, os quadros guardados e o que foi aproximado), para o Output. */
      readonly html?: HtmlExportReport;
      /** O que a conversão da hachura fez (só com hachura no documento): o Output avisa a que passou do teto de densidade. */
      readonly hatch?: HatchConversionReport;
      /** Os sons que o SWF gravou em outro formato, para o Output. */
      readonly sounds?: readonly SoundReplacement[];
      /** O vídeo pedido com som que saiu sem ele, para o Output. */
      readonly soundLost?: VideoSoundLoss;
      /** Instantes do Worker (ms desde a época: `performance.timeOrigin + performance.now()`), só para a sonda do e2e medir o custo fixo. */
      readonly marks?: Readonly<Record<string, number>>;
    }
  /** Vídeo sem VideoEncoder (ou sem a configuração) dentro do Worker: a janela exporta pelo caminho de antes. */
  | { readonly type: 'unsupported' }
  | { readonly type: 'error'; readonly message: string };

/** A janela de progresso e a pergunta do Cancel. */
export interface ExportProgressState {
  readonly done: number;
  readonly total: number;
  /** A pergunta "Are you sure you want to Cancel?" aberta: a exportação parada. */
  readonly asking: boolean;
  /** Yes dado: a exportação fecha com o que tem. */
  readonly stopped: boolean;
}
export type ExportProgressEvent =
  | { readonly kind: 'progress'; readonly done: number; readonly total: number }
  | { readonly kind: 'cancel' }
  | { readonly kind: 'answer'; readonly yes: boolean };

export const initialExportProgress = (total: number): ExportProgressState => ({ done: 0, total, asking: false, stopped: false });

/**
 * Como no original: Cancel (o botão e o Esc) abre a pergunta e pede 'pause' (já aberta ou já parado: nada,
 * gate null); a resposta só vale com a pergunta aberta: Yes → stopped e 'stop', No → 'go'. progress só atualiza done e total (gate null), inclusive com a pergunta
 * aberta (um passo que estava no ar termina). Não muta.
 */
export function exportProgressStep(state: ExportProgressState, event: ExportProgressEvent): { readonly state: ExportProgressState; readonly gate: GateState | null } {
  if (event.kind === 'progress') return { state: { ...state, done: event.done, total: event.total }, gate: null };
  if (event.kind === 'cancel') {
    if (state.asking || state.stopped) return { state, gate: null };
    return { state: { ...state, asking: true }, gate: 'pause' };
  }
  if (!state.asking) return { state, gate: null };
  return event.yes ? { state: { ...state, asking: false, stopped: true }, gate: 'stop' } : { state: { ...state, asking: false }, gate: 'go' };
}

/**
 * A tecla na janela de progresso, como no original: sem a pergunta, Esc = Cancel; com ela aberta, um 2º Esc não
 * a fecha (null) e Enter responde Yes (o foco começa nele). Outra tecla, ou Enter sem a pergunta: null. O preventDefault e o filtro do Enter segurado ficam no componente.
 */
export function exportProgressKey(asking: boolean, key: string): ExportProgressEvent | null {
  if (key === 'Escape') return asking ? null : { kind: 'cancel' };
  if (key === 'Enter' && asking) return { kind: 'answer', yes: true };
  return null;
}

/** O título da janela de progresso: 'Exporting Animated GIF', o do formato do vídeo, 'Exporting SWF Movie' ou 'Exporting' (a imagem). O Publish usa PUBLISH_PROGRESS_TITLE direto. */
export function exportProgressTitle(job: ExportJob): string {
  if (job.kind === 'gif') return GIF_PROGRESS_TITLE;
  if (job.kind === 'swf') return SWF_PROGRESS_TITLE;
  if (job.kind === 'image') return IMAGE_PROGRESS_TITLE;
  if (job.kind === 'html') return HTML_PROGRESS_TITLE;
  return VIDEO_TITLES[job.format].progress;
}

/** O filme de slides de um trabalho de GIF ou vídeo; null num documento comum. Sem `slideSeconds` numa apresentação: o tempo de fábrica. */
export function slideMovieOfJob(job: Extract<ExportJob, { kind: 'gif' | 'video' }>): SlideMovie | null {
  return slideMovieOf(job.doc, job.slideSeconds ?? Math.max(FACTORY_SLIDE_SECONDS, minSlideSeconds(job.doc.frameRate)));
}

/**
 * Os quadros de vídeo que o quadro `frame` (a partir de 0) do filme pede e, depois deles, os dos `ahead` seguintes que cabem inteiros em `bytes`, sem
 * repetir. `now` = quantos são os do próprio quadro (os primeiros da lista), os que o desenho espera: vão sempre todos. Sem vídeo no documento, vazio.
 */
export function movieVideoWants(doc: Doc, slides: SlideMovie | null, frame: number, frameCount: number, ahead: number, bytes = Infinity): { readonly wants: readonly VideoWant[]; readonly now: number } {
  const media = doc.media;
  if (!media || !documentHasVideo(doc)) return { wants: [], now: 0 };
  const out = new Map<string, VideoWant>();
  let now = 0;
  let used = 0;
  for (let k = frame; k <= frame + ahead && k < frameCount; k++) {
    const frames = slides ? slideMovieFrame(doc, slides, k).screens.map((s) => s.frame) : [exportFrameOf(movieFrameSource(doc, k))];
    const added = new Map<string, VideoWant>();
    for (const f of frames) for (const want of exportFrameVideoWants(f, media)) if (!out.has(`${want.mediaId}:${want.frame}`)) added.set(`${want.mediaId}:${want.frame}`, want);
    const cost = [...added.values()].reduce((sum, want) => sum + videoFrameBytes(videoItemOf(media, want.mediaId)!.stream), 0);
    if (k !== frame && used + cost > bytes) break;
    used += cost;
    for (const [key, want] of added) out.set(key, want);
    if (k === frame) now = out.size;
  }
  return { wants: [...out.values()], now };
}

/**
 * Quantos vídeos o arquivo deste pedido não leva: SWF e HTML Canvas, os do documento em uso; SVG, os que o quadro (ou cada tela do slide) mostra;
 * os outros, 0.
 */
export function jobVideosLeftOut(job: ExportJob): number {
  if (job.kind === 'swf' || job.kind === 'html') return videosLeftOut(job.doc, job.kind);
  if (job.kind !== 'image' || job.request.format !== 'svg') return 0;
  const sources = job.source.slide ? job.source.slide.map((part) => part.source) : [job.source];
  return new Set(sources.flatMap((source) => [...frameVideoIds(exportFrameOf(source))])).size;
}

/** Os quadros de vídeo de uma imagem (o quadro da fonte ou as telas do slide). */
export function sourceVideoWants(source: ExportSource): readonly VideoWant[] {
  const frames = source.slide ? source.slide.map((part) => exportFrameOf(part.source)) : [exportFrameOf(source)];
  const media = source.media ?? source.slide?.[0]?.source.media;
  if (!media) return [];
  const out = new Map<string, VideoWant>();
  for (const f of frames) for (const want of exportFrameVideoWants(f, media)) out.set(`${want.mediaId}:${want.frame}`, want);
  return [...out.values()];
}

/** Os passos do pedido, o total da barra: gifStepsTotal, os quadros do vídeo, swfStepsTotal (com as faces do Test Movie) e imageStepsTotal. */
export function exportStepsTotal(job: ExportJob): number {
  if (job.kind === 'gif') return gifStepsTotal(gifMovieOf(job.doc, job.options, slideMovieOfJob(job)));
  if (job.kind === 'swf') return swfStepsTotal(job.doc, job.deviceFaces);
  if (job.kind === 'image') return imageStepsTotal(job.request);
  if (job.kind === 'html') return htmlStepsTotal(job.doc, job.options.includeSound);
  return videoMovieOf(job.doc, job.format, job.size, job.quality, slideMovieOfJob(job)).frameCount;
}

/**
 * O que fazer com o resultado pronto do Worker:
 * - 'wait' com a pergunta aberta (a exportação fica parada até a resposta, como no original);
 * - depois de um Yes, 'discard' no swf e no image e no html (página pela metade não serve) e 'keep' no gif e no video (gravam o que foi feito);
 * - sem Yes, 'keep'.
 */
export function exportFinish(state: ExportProgressState, kind: ExportJob['kind']): 'wait' | 'keep' | 'discard' {
  if (state.asking) return 'wait';
  return state.stopped && (kind === 'swf' || kind === 'image' || kind === 'html') ? 'discard' : 'keep';
}

/**
 * O resultado de um pedido que recebeu o Yes antes de começar (esperando a vez na fila): o mesmo que o Worker devolveria parado no 1º gate, sem ler fontes nem criar Worker.
 * O SWF, a imagem e o vídeo não têm bytes (nenhum arquivo); o GIF sempre grava, então vai o GIF sem imagem (como o original deixa o começo do arquivo).
 */
export function stoppedBeforeStart(job: ExportJob): { readonly bytes: Uint8Array | null; readonly frames: number; readonly complete: false } {
  const bytes = job.kind === 'gif' ? emptyAnimatedGif(gifMovieOf(job.doc, job.options, slideMovieOfJob(job))) : null;
  return { bytes, frames: 0, complete: false };
}

/**
 * A fila das exportações, da interface e do MCP: uma de cada vez, na ordem de chegada. A tarefa só começa quando a anterior terminou, bem ou com erro; o erro de uma não
 * trava as seguintes e volta só para quem a pediu.
 */
export function createExportQueue(): <T>(task: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    const run = tail.then(() => task());
    tail = run.catch(() => undefined);
    return run;
  };
}

type SwfJob = Extract<ExportJob, { kind: 'swf' }>;

/** O que fazer com um pedido de SWF diante do memo: 'done' = o resultado pronto, sem Worker; 'faces' = o Worker só monta as faces (`built`); 'full' = o Worker monta tudo. */
export type SwfMemoPlan =
  | { readonly kind: 'done'; readonly bytes: Uint8Array; readonly frames: number; readonly deviceFaces?: readonly FontFaceInfo[]; readonly hatch?: HatchConversionReport; readonly sounds?: readonly SoundReplacement[] }
  | { readonly kind: 'faces'; readonly bytes: Uint8Array; readonly hatch?: HatchConversionReport; readonly sounds?: readonly SoundReplacement[] }
  | { readonly kind: 'full' };

export interface SwfMemo {
  plan(job: SwfJob, fonts: FontPayload): SwfMemoPlan;
  /** Guarda o resultado completo de um pedido (os bytes pelas Publish Settings; as faces, quando o pedido as trouxe). */
  store(job: SwfJob, fonts: FontPayload, made: { readonly bytes: Uint8Array; readonly frames: number; readonly deviceFaces?: readonly FontFaceInfo[]; readonly hatch?: HatchConversionReport; readonly sounds?: readonly SoundReplacement[] }): void;
}

interface SwfMemoEntry {
  readonly files: Map<string, { readonly bytes: Uint8Array; readonly frames: number; readonly hatch?: HatchConversionReport; readonly sounds?: readonly SoundReplacement[] }>;
  faces?: readonly FontFaceInfo[];
}

/**
 * O SWF que o Worker já montou, do lado da janela. O Worker nasce limpo a cada exportação e não tem o memo do buildSwfMovie que a janela tinha (Export Movie seguido
 * de Publish do mesmo documento ia de ~0,1 s a ~1,5 s). A chave é o documento (o objeto: o documento é imutável, então o objeto é o conteúdo), o ambiente de fontes que o
 * Worker recebeu (o FontPayload, o mesmo objeto enquanto nada das fontes muda) e as Publish Settings por valor; as faces do Test Movie não dependem das Publish Settings
 * (o filme dele é sempre o Player 10 sem as camadas escondidas). Os bytes guardados são os que o Worker devolveu: o arquivo é o mesmo. Não muta o que recebe.
 */
export function createSwfMemo(): SwfMemo {
  const byDoc = new WeakMap<Doc, WeakMap<FontPayload, SwfMemoEntry>>();
  const entryOf = (job: SwfJob, fonts: FontPayload): SwfMemoEntry | undefined => byDoc.get(job.doc)?.get(fonts);
  const settingsKey = (s: PublishSettings): string => JSON.stringify(s);
  return {
    plan(job, fonts) {
      const entry = entryOf(job, fonts);
      const file = entry?.files.get(settingsKey(job.settings));
      if (!file) return { kind: 'full' };
      const notes = { ...(file.hatch ? { hatch: file.hatch } : {}), ...(file.sounds ? { sounds: file.sounds } : {}) };
      if (!job.deviceFaces) return { kind: 'done', bytes: file.bytes, frames: file.frames, ...notes };
      return entry!.faces ? { kind: 'done', bytes: file.bytes, frames: file.frames, deviceFaces: entry!.faces, ...notes } : { kind: 'faces', bytes: file.bytes, ...notes };
    },
    store(job, fonts, made) {
      let byFonts = byDoc.get(job.doc);
      if (!byFonts) byDoc.set(job.doc, (byFonts = new WeakMap()));
      let entry = byFonts.get(fonts);
      if (!entry) byFonts.set(fonts, (entry = { files: new Map() }));
      entry.files.set(settingsKey(job.settings), { bytes: made.bytes, frames: made.frames, ...(made.hatch ? { hatch: made.hatch } : {}), ...(made.sounds ? { sounds: made.sounds } : {}) });
      if (made.deviceFaces) entry.faces = made.deviceFaces;
    },
  };
}

/**
 * 16 dígitos hexadecimais: duas FNV-1a de 32 bits (sementes e multiplicadores diferentes) sobre a largura, a altura e os bytes RGBA. É a prova de que o quadro entregue ao
 * encoder é o mesmo byte a byte nos dois caminhos; não serve de segurança.
 */
export function frameHash(image: RgbaImage): string {
  let a = 0x811c9dc5;
  let b = 0xcbf29ce4;
  const mix = (byte: number) => {
    a = Math.imul(a ^ byte, 0x01000193) >>> 0;
    b = Math.imul(b ^ byte, 0x01000761) >>> 0;
  };
  for (const n of [image.width, image.height]) for (let shift = 0; shift < 32; shift += 8) mix((n >>> shift) & 0xff);
  const { data } = image;
  for (let i = 0; i < data.length; i++) mix(data[i]!);
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}
