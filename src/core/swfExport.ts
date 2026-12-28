// O SWF (Export Movie, Publish, Test Movie e a captura do MCP) montado em passos, para o Worker de exportação conduzir com a janela de progresso e o Cancel.
// A regra é a de sempre (buildSwfMovie, swfParts, assembleSwf); aqui só se pára entre os passos e se conta a barra. Puro: o desenho de pixels, as fontes e o deflate
// entram por parâmetro (a janela e o Worker passam os mesmos), e nada daqui muda o documento nem o Desfazer.

import { planNeedsPixels, swfBitmapPlan, type SwfBitmapData } from './bitmapCompression';
import { videoLeftOutLines } from './embeddedVideo';
import { timelineFrameCount, type BitmapItem, type Doc } from './document';
import { convertHatchDocument, hatchOutputLines, isEmptyHatchReport, type HatchConversionReport } from './hatchConvert';
import { encodeSoundSteps, type SwfSoundData } from './swfSound';
import { soundOutputLines, swfSoundSettingsOf, type SoundReplacement } from './swfSoundPlan';
import type { PublishSettings } from './publish';
import type { RgbaImage } from './png';
import { buildSwfMovieSteps, swfMovieBitmaps, type SwfMovie } from './swfMovie';
import { assembleSwf, swfPartsSteps } from './swfWriter';
import { testMovieDeviceFaces } from './testMovieControl';
import { withTrueFamilies, type FontEnvironment } from './text/fonts';
import { resolveTexts } from './text/layout';
import type { FontFaceInfo } from './text/sfnt';
import { videoSoundLines, type VideoSoundLoss } from './videoSound';

/** Os títulos das janelas de progresso do SWF, sem a marca. */
export const SWF_PROGRESS_TITLE = 'Exporting SWF Movie';
export const PUBLISH_PROGRESS_TITLE = 'Publishing';

/**
 * Os passos do exportSwf: 2 × F + B + S + 1, mais F com deviceFaces. S = os sons de doc.media. F = Σ max(1, timelineFrameCount(t)) das Timelines do documento (os quadros do filme); B = as mídias
 * bitmap de doc.media. Ordem: montar (F), bitmaps (B), sons (S), gravar (F), comprimir e montar o arquivo (1), faces de dispositivo (F).
 */
export function swfStepsTotal(doc: Doc, deviceFaces = false): number {
  const frames = frameCountOf(doc);
  return 2 * frames + bitmapCountOf(doc) + soundCountOf(doc) + 1 + (deviceFaces ? frames : 0);
}

/** F: os quadros do filme (cada cena vale ao menos um, como o buildSwfMovie). */
const frameCountOf = (doc: Doc): number => doc.timelines.reduce((n, t) => n + Math.max(1, timelineFrameCount(t)), 0);
/** B: as mídias de bitmap da Library (o que o filme usa é um pedaço delas; o fim da fase leva a barra ao lugar). */
const bitmapCountOf = (doc: Doc): number => (doc.media ?? []).filter((m) => m.kind === 'bitmap').length;

/** S: os sons da Library. */
const soundCountOf = (doc: Doc): number => (doc.media ?? []).filter((m) => m.kind === 'sound').length;

/** As linhas do Output de um filme gravado: a hachura que passou do teto, os sons que saíram em outro formato, o vídeo que saiu sem som e o vídeo embutido que ficou de fora. */
export function swfOutputLines(
  fileName: string,
  made: { readonly hatch?: HatchConversionReport; readonly sounds?: readonly SoundReplacement[]; readonly soundLost?: VideoSoundLoss; readonly videoLeftOut?: number },
): string[] {
  return [
    ...(made.hatch ? hatchOutputLines(fileName, made.hatch) : []),
    ...(made.sounds ? soundOutputLines(fileName, made.sounds) : []),
    ...(made.soundLost ? videoSoundLines(fileName, made.soundLost) : []),
    ...videoLeftOutLines(fileName, made.videoLeftOut ?? 0),
  ];
}

/** Os dados de um bitmap do filme: o plano do core, com os pixels só onde ele precisa e o zlib do que ainda não o tem (o alfa do JPEG, o ARGB de um JPEG marcado Lossless). */
export async function swfBitmapEntry(
  item: BitmapItem,
  s: PublishSettings,
  pixels: (item: BitmapItem) => Promise<RgbaImage>,
  deflate: (raw: Uint8Array) => Promise<Uint8Array>,
): Promise<SwfBitmapData> {
  const decoded = planNeedsPixels(item) ? await pixels(item) : null;
  const plan = swfBitmapPlan(item, s, () => decoded!);
  const { toDeflate, ...rest } = plan;
  return toDeflate ? { ...rest, zlib: await deflate(toDeflate) } : rest;
}

export interface SwfExportDeps {
  /** O ambiente de fontes do documento: na janela, `await ensureFonts(doc)`; no Worker, `fontEnvironment()` depois do installFontPayload. */
  readonly fonts: FontEnvironment;
  /** bitmapSourcePixels. */
  pixels(item: BitmapItem): Promise<RgbaImage>;
  /** deflateZlib (CompressionStream('deflate')). */
  deflate(raw: Uint8Array): Promise<Uint8Array>;
  /** Antes de cada passo: 'go' segue, 'stop' para sem arquivo; pendente = a pergunta aberta, nada anda. */
  gate(): 'go' | 'stop' | Promise<'go' | 'stop'>;
  /** Depois de cada passo: done de 1 a swfStepsTotal(doc, deviceFaces). */
  progress(done: number, total: number): void;
  /** Test Movie, Test Scene e a prévia o original: devolve também as faces de dispositivo do Ruffle. */
  readonly deviceFaces?: boolean;
  /**
   * O arquivo deste documento, com estas Publish Settings e fontes, já montado antes (o memo da janela, createSwfMemo): as fases de montar, bitmaps, gravar e
   * comprimir não rodam e a barra vai direto ao fim delas; com deviceFaces só as faces são montadas. Os bytes devolvidos são estes.
   */
  readonly built?: Uint8Array;
  /**
   * O que a conversão da hachura fez (as hachuras do documento viram formas no arquivo), chamado uma vez com o relatório não vazio antes do 1º passo: o Output do programa avisa a hachura que passou do teto de densidade.
   * Sem hachura, nunca é chamado.
   */
  onHatch?(report: HatchConversionReport): void;
  /** Os sons que saem em outro formato (MP3 e Speech), uma vez, só se houver e nunca com `built`: o Output diz qual e por quê. */
  onSounds?(replaced: readonly SoundReplacement[]): void;
}
export interface SwfExportResult {
  /** null = parado por um Yes (nada a gravar). */
  readonly bytes: Uint8Array | null;
  /** F com o arquivo pronto, 0 parado. */
  readonly frames: number;
  /**
   * Só com deps.deviceFaces e o arquivo pronto. É o cálculo que o openMovie fazia na janela:
   * testMovieDeviceFaces(buildSwfMovie(ready, { includeHiddenLayers: false, player: 10, fonts }), fonts.catalog).
   */
  readonly deviceFaces?: readonly FontFaceInfo[];
}

/**
 * A composição do swfBytes de antes, em passos:
 * - ready = resolveTexts(withTrueFamilies(doc, fonts.catalog), fonts);
 * - buildSwfMovieSteps(ready, { includeHiddenLayers, player, script, fonts });
 * - swfBitmapEntry para cada id de swfMovieBitmaps(movie) (progress(F + B) no fim da fase);
 * - swfPartsSteps;
 * - deflate do corpo com Compress movie e assembleSwf;
 * - com deviceFaces, buildSwfMovieSteps(ready, { includeHiddenLayers: false, player: 10, fonts }): um acerto no memo passa direto para o total.
 * Gate antes de cada passo; 'stop' devolve { bytes: null, frames: 0 } sem chamar o deflate dali em diante. O progresso só cresce: o fim de cada fase leva a barra ao
 * lugar dela (um acerto no memo da montagem, um bitmap fora do filme). Sem stop, os bytes são exatamente os de encodeSwf(doc já resolvido, s, deflate equivalente, pixels,
 * fonts). Com deps.built as fases 1 a 4 não rodam (os bytes são os dele). Não muta. Rejeita com o erro do build (ex.: texto sem fontes).
 */
export async function exportSwf(doc: Doc, s: PublishSettings, deps: SwfExportDeps): Promise<SwfExportResult> {
  const { fonts } = deps;
  const total = swfStepsTotal(doc, deps.deviceFaces);
  const frames = frameCountOf(doc);
  const bitmapCount = bitmapCountOf(doc);
  const stopped: SwfExportResult = { bytes: null, frames: 0 };
  let last = 0;
  const report = (done: number): void => {
    if (done <= last) return;
    last = done;
    deps.progress(done, total);
  };
  const go = async (): Promise<boolean> => (await deps.gate()) === 'go';

  // O texto pede as fontes (contornos, layout, embutidas) e a área recalculada do Static, como o Save a grava.
  const ready = resolveTexts(withTrueFamilies(doc, fonts.catalog), fonts);
  const soundCount = soundCountOf(doc);
  const base = 2 * frames + bitmapCount + soundCount + 1;
  // A conversão da hachura é a que o montador usa (memo pelo documento pronto): o relatório sai dela, antes do 1º passo. Com o arquivo já montado ela não roda aqui.
  if (deps.onHatch && !deps.built) {
    const { report: hatch } = convertHatchDocument(ready);
    if (!isEmptyHatchReport(hatch)) deps.onHatch(hatch);
  }

  /** As fases 1 a 4: o arquivo, ou null parado por um Yes. */
  const file = async (): Promise<{ readonly bytes: Uint8Array; readonly frames: number } | null> => {
    // 1. Montar o filme, um quadro por passo; o passo final fecha as fontes e o memo.
    const building = buildSwfMovieSteps(ready, { includeHiddenLayers: s.includeHiddenLayers, player: s.player, script: s.script, sound: swfSoundSettingsOf(s), fonts });
    let movie: SwfMovie;
    for (;;) {
      if (!(await go())) return null;
      const step = building.next();
      if (step.done) {
        movie = step.value;
        break;
      }
      report(step.value);
    }
    report(frames);

    // 2. Os bitmaps do filme.
    const bitmaps = new Map<string, SwfBitmapData>();
    for (const id of swfMovieBitmaps(movie)) {
      const item = ready.media?.find((m): m is BitmapItem => m.kind === 'bitmap' && m.id === id);
      if (!item) continue;
      if (!(await go())) return null;
      bitmaps.set(id, await swfBitmapEntry(item, s, deps.pixels, deps.deflate));
      report(frames + bitmaps.size);
    }
    report(frames + bitmapCount);
    if (movie.sound?.replaced.length) deps.onSounds?.(movie.sound.replaced);

    // Os sons: o gate a cada pedaço (o Cancel responde num som longo), o progresso a cada som.
    const sounds = new Map<string, SwfSoundData>();
    for (const [id, def] of movie.sound?.defines ?? []) {
      const encoding = encodeSoundSteps(def);
      for (;;) {
        if (!(await go())) return null;
        const step = encoding.next();
        if (!step.done) continue;
        sounds.set(id, step.value);
        break;
      }
      report(frames + bitmapCount + sounds.size);
    }
    report(frames + bitmapCount + soundCount);

    // 3. Gravar as partes, um quadro da raiz por passo.
    const writing = swfPartsSteps(movie, s, bitmaps.size ? bitmaps : undefined, sounds);
    let parts;
    for (;;) {
      if (!(await go())) return null;
      const step = writing.next();
      if (step.done) {
        parts = step.value;
        break;
      }
      report(frames + bitmapCount + soundCount + step.value);
    }
    report(2 * frames + bitmapCount + soundCount);

    // 4. Comprimir o corpo (com Compress movie) e montar o arquivo.
    if (!(await go())) return null;
    const bytes = assembleSwf(parts, parts.compress ? await deps.deflate(parts.body) : null);
    report(base);
    return { bytes, frames: movie.frames.length };
  };

  // O arquivo já montado (o memo da janela): a barra vai ao fim das quatro fases sem rodá-las.
  if (deps.built) report(base);
  const made = deps.built ? { bytes: deps.built, frames } : await file();
  if (!made) return stopped;
  const { bytes } = made;
  if (!deps.deviceFaces) return { bytes, frames: made.frames };

  // 5. As faces de dispositivo do Test Movie: o filme sem as camadas escondidas, no Player 10 (um acerto no memo passa direto).
  const testing = buildSwfMovieSteps(ready, { includeHiddenLayers: false, player: 10, fonts });
  let testMovie: SwfMovie;
  for (;;) {
    if (!(await go())) return stopped;
    const step = testing.next();
    if (step.done) {
      testMovie = step.value;
      break;
    }
    report(base + step.value);
  }
  report(total);
  return { bytes, frames: made.frames, deviceFaces: testMovieDeviceFaces(testMovie, fonts.catalog) };
}
