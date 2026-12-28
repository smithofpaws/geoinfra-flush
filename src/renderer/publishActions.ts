// Os gestos File > Export > Export Movie (SWF, GIF animado, MP4 e WebM), File > Publish, Control > Test Movie e a janela File > Publish Settings. Nenhum é passo de Desfazer:
// nada de `checkpoint`, `setDoc`, `setFile` nem `markChanged` aqui; só o OK das Publish Settings (e o Publish de dentro da janela) muda o documento, e isso
// vai pelo `apply` do App (sem passo, com o asterisco).
// O GIF, o MP4 e o WebM do Export Movie são desenhados e codificados num Worker (exportWorkerClient.ts) com a janela de progresso e a pergunta do Cancel
// (o estado delas é de src/core/exportJob.ts); o arquivo só é gravado no fim, de uma vez.
// O SWF (Export Movie, Publish, Test Movie, Test Scene e a Publish Preview) também sai do Worker, todos pela mesma janela (exportProgress.ts: "Exporting SWF Movie",
// "Publishing"); o arquivo é gravado dentro da janela e, no Test Movie, a janela do filme só abre depois que ela fecha.
// O Test Movie de uma apresentação de telas não faz SWF: a página do Export HTML Canvas (o mesmo job `html`, "Exporting HTML Canvas") sai da memória direto para a janela do filme.

import { useRef, useState } from 'react';
import type { Doc } from '../core/document';
import {
  EXPORT_ALERTS,
  folderOf,
  parseExportPrefs,
  proposedSlideSeconds,
  rememberGif,
  rememberMovieTarget,
  rememberSlideSeconds,
  rememberVideo,
  serializeExportPrefs,
  type ExportPrefs,
  type GifExportOptions,
  type VideoExportOptions,
} from '../core/exportDialog';
import { exportTooLarge } from '../core/exportImage';
import { exportProgressTitle, exportStepsTotal, type ExportJob } from '../core/exportJob';
import { HTML_PROGRESS_TITLE, htmlStepsTotal, htmlTestMovieLines, testMovieHtmlOptions } from '../core/htmlCanvas/exportHtml';
import { gifAreas, gifMovieOf } from '../core/gifExport';
import { swfOutputLines } from '../core/swfExport';
import { videoLeftOutLines } from '../core/embeddedVideo';
import { proposedVideoSound, type VideoSound } from '../core/videoSound';
import { hatchOutputLines } from '../core/hatchConvert';
import {
  exportMovieFilters,
  movieFormatsFor,
  slidesSwfAlert,
  swfFileNameOf,
  htmlFileNameOf,
  proposedMoviePath,
  proposedMovieFormat,
  publishSettingsOf,
  publishTargets,
  resolveMoviePath,
  testMoviePath,
  testScenePath,
  type PublishSettings,
  type PublishTab,
} from '../core/publish';
import { publishHtml } from '../core/publishHtml';
import { previewCopyPaths, previewHtml, publishPreviewOpens, type PublishPreviewItem } from '../core/publishPreview';
import { publishPlan, runPublish } from '../core/publishRun';
import { currentScreen } from '../core/screenTree';
import { slideShowPlan, slideStopFrom, testMovieKind } from '../core/slideshow';
import { fileNameOf, type DocumentFile } from '../core/session';
import type { ExportOptionsRequest } from './exportActions';
import { folderStartDirs, type FolderPref } from '../core/extraOptions';
import { type VideoFormat, type VideoSize } from '../core/videoExport';
import { PUBLISH_PROGRESS_TITLE, SWF_PROGRESS_TITLE, swfStepsTotal } from '../core/swfExport';
import { ruffleDefaultFonts } from '../core/testMovieControl';
import { singleFaceFont, type FontFaceInfo } from '../core/text/sfnt';
import { loadedFontCatalog } from './fontCache';
import { loadPlayerSource } from './htmlCanvas/playerSource';
import { setTestMovieOpen } from './framePrefetch';
import { withExportProgress, type ExportProgress } from './exportProgress';
import { videoFormatsAvailable } from './videoEncode';

export type { ExportProgress };

export type SettingsTab = PublishTab;

export interface PublishActionsDeps {
  file: DocumentFile;
  /** A opção efetiva da pasta do Export (null = o caminho de hoje). */
  exportFolder?(): FolderPref | null;
  /** O documento como o Save o grava (documentForSaveInSymbol(session)): a cena inteira, também na edição de símbolo. */
  doc(): Doc;
  /** O documento do Test Scene (testSceneDocument(savedDocument(), cena atual, símbolo em edição)): só a cena atual, ou a Timeline do símbolo aberto. */
  testSceneDoc(): { readonly doc: Doc; readonly name: string };
  /** O índice da cena aberta (também com um símbolo em edição). */
  openScene(): number;
  /** OK e Publish de dentro: setDoc(setPublishSettings) + setFile(markChanged) se mudou; nunca checkpoint. */
  apply(s: PublishSettings): void;
  /** Abre a janela File Info (a do File > File Info...). */
  openFileInfo(): void;
  tell(text: string): Promise<void>;
  /** Traz o Output para a frente (ws.showInFront('output')). */
  showOutput(): void;
  /** Soma linhas ao Output (a hachura que passou do teto de densidade ficou vazia no arquivo). */
  output?(lines: readonly string[]): void;
  /** Com Open test movie in tabs marcada, a caixa da área do palco (px de conteúdo da janela principal) onde o filme abre como aba; null = janela própria. */
  testMovieTab?(): { x: number; y: number; width: number; height: number } | null;
  /** O id de sessão do documento da frente (a pasta da cópia da prévia). */
  docKey(): string;
  /** O filme abriu em aba: o App mostra a aba `<nome>.swf` na frente. */
  onTestMovieTab?(title: string): void;
  /** O número "n / total" da página de uma apresentação (a opção do Flush, só com as opções ligadas). */
  slideNumber?(): boolean;
}

export interface PublishSettingsRequest {
  readonly initial: PublishSettings;
  readonly docName: string;
  readonly docSize: { readonly width: number; readonly height: number };
  readonly tab: SettingsTab;
  /** O botão File Info... (ao lado de Include XMP metadata): abre a janela da File Info por cima; o OK dela vale na hora. */
  fileInfo(): void;
  answer(result: { kind: 'ok' | 'publish'; settings: PublishSettings; tab: SettingsTab } | { kind: 'cancel'; tab: SettingsTab }): void;
}

/** A janela Export MP4 Video / Export WebM Video. */
export interface VideoAnswer {
  readonly size: VideoSize;
  readonly quality: number;
  readonly sound: VideoSound;
  /** Só numa apresentação. */
  readonly slideSeconds?: number;
}

export interface ExportVideoRequest {
  /** Só numa apresentação: o tempo por slide proposto e o fps (o campo "Seconds per slide:"). */
  readonly slides?: { readonly seconds: number; readonly fps: number };
  readonly format: VideoFormat;
  readonly doc: { readonly width: number; readonly height: number };
  readonly options: VideoExportOptions;
  tell(text: string): Promise<void>;
  /** O Sound format proposto pelos sons da cena aberta (não é lembrado). */
  readonly sound: VideoSound;
  /** OK conferido (checkVideoFields) ou null (Cancel, Esc). */
  answer(result: VideoAnswer | null): void;
}

export interface PublishActions {
  settings: PublishSettingsRequest | null;
  /** A janela Export GIF aberta pelo Export Movie (null = fechada). */
  gifOptions: ExportOptionsRequest | null;
  /** A janela Export MP4/WebM Video aberta pelo Export Movie (null = fechada). */
  videoOptions: ExportVideoRequest | null;
  /** A janela de progresso da exportação de vídeo, do GIF, do SWF e do Publish (null = fechada). */
  progress: ExportProgress | null;
  openSettings(): void;
  exportMovie(): Promise<void>;
  publish(): Promise<void>;
  /**
   * Control > Test Movie (Ctrl+Enter). Numa apresentação de telas abre a página da apresentação na janela do Test Movie, começando na primeira parada ('first') ou na da tela atual ('current', o
   * item Test Movie from Current Slide do Flush); sem apresentação, o SWF de sempre (o `from` não conta); formulário e documento sem tela de Test Movie: nada.
   */
  testMovie(from?: 'first' | 'current'): Promise<void>;
  /** Control > Test Scene: como testMovie, com testSceneDoc() e testScenePath; o título da janela e da aba = o nome do arquivo. */
  testScene(): Promise<void>;
  /** File > Publish Preview e F12 (item 'default'): publica todos os formatos marcados (o mesmo do Publish) e abre o pedido; desabilitado não faz nada. */
  publishPreview(item: PublishPreviewItem): Promise<void>;
}

export function usePublishActions(deps: PublishActionsDeps): PublishActions {
  const [settings, setSettings] = useState<PublishSettingsRequest | null>(null);
  const [gifOptions, setGifOptions] = useState<ExportOptionsRequest | null>(null);
  const [videoOptions, setVideoOptions] = useState<ExportVideoRequest | null>(null);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const busy = useRef(false);
  // A aba lembrada é da sessão (fora do documento, do arquivo e do Desfazer).
  const lastTab = useRef<SettingsTab>('formats');
  // A cada gesto o App passa deps novas: o fluxo assíncrono lê sempre as mais recentes.
  const latest = useRef(deps);
  latest.current = deps;

  const failed = async (name: string, err: unknown) => latest.current.tell(`Could not export "${name}". ${(err as Error).message}`);

  /** A janela Export GIF com as opções lembradas; Cancel = null. */
  const askGif = (prefs: ExportPrefs, doc: Doc, slides: ExportOptionsRequest['slides']) =>
    new Promise<{ readonly gif: GifExportOptions; readonly slideSeconds?: number } | null>((resolve) => {
      setGifOptions({
        ...(slides ? { slides } : {}),
        format: 'gif',
        areas: gifAreas(doc),
        png: prefs.png,
        jpeg: prefs.jpeg,
        gif: prefs.gif,
        tell: (text) => latest.current.tell(text),
        answer: (result) => {
          setGifOptions(null);
          resolve(result && 'gif' in result ? result : null);
        },
      });
    });

  /** A janela Export MP4/WebM Video com a largura e a qualidade lembradas; Cancel = null. */
  const askVideo = (format: VideoFormat, prefs: ExportPrefs, doc: Doc, slides: ExportVideoRequest['slides']) =>
    new Promise<VideoAnswer | null>((resolve) => {
      setVideoOptions({
        ...(slides ? { slides } : {}),
        format,
        sound: proposedVideoSound(doc, latest.current.openScene()),
        doc: { width: doc.width, height: doc.height },
        options: prefs.video,
        tell: (text) => latest.current.tell(text),
        answer: (result) => {
          setVideoOptions(null);
          resolve(result);
        },
      });
    });

  /** Grava `bytes` em `path` pela gravação atômica; a falha sobe como erro (o chamador mostra o aviso depois de a janela fechar). */
  async function writeOut(path: string, bytes: Uint8Array | string): Promise<void> {
    const api = window.host;
    const written = typeof bytes === 'string' ? await api.writeFile(path, bytes) : await api.writeBinaryFile(path, bytes);
    if (!written.ok) throw new Error(written.message);
  }

  /** As linhas do Output do que foi gravado (a hachura, os sons que saíram em outro formato). */
  function noteOutput(target: string, made: Parameters<typeof swfOutputLines>[1]): void {
    const lines = swfOutputLines(fileNameOf(target), made);
    if (lines.length) latest.current.output?.(lines);
  }

  /**
   * A exportação de um filme (SWF, GIF, MP4 ou WebM) com a janela de progresso: o Worker desenha e codifica; enquanto a pergunta do
   * Cancel está aberta o gate dele fica pendente e nenhum passo novo anda; Yes fecha o arquivo com o que foi feito (o SWF: sem arquivo), No continua. O estado da janela e da
   * pergunta é do core (exportProgressStep, exportFinish). O arquivo é gravado dentro da janela, que fecha depois da gravação. Nada é gravado com o vídeo parado antes do
   * 1º quadro nem depois de um Yes no SWF; o GIF sempre grava, também o GIF sem imagem do Yes antes da 1ª imagem (como o original, que deixa o começo do arquivo).
   */
  async function exportFile(job: ExportJob, target: string): Promise<void> {
    await withExportProgress(setProgress, exportProgressTitle(job), exportStepsTotal(job), async (r) => {
      const out = await r.run(job);
      // O GIF sempre grava: bytes null aqui seria erro do Worker, não um Yes antes da 1ª imagem.
      if (job.kind === 'gif' && !out?.bytes) throw new Error('A exportação do GIF não devolveu bytes');
      if (out?.bytes) {
        await writeOut(target, out.bytes);
        noteOutput(target, out);
      }
    });
  }

  async function exportMovie(): Promise<void> {
    if (busy.current) return;
    busy.current = true;
    const api = window.host;
    const { file } = latest.current;
    let target = '';
    try {
      const doc = latest.current.doc();
      let prefs = parseExportPrefs(await api.getExportPrefs());
      // Só os formatos de vídeo que o encoder desta máquina aceita ficam na lista (decisão 2).
      const videoAvailable = await videoFormatsAvailable();
      // Uma apresentação passa os slides sozinha no vídeo e no GIF, cada um pelo tempo do campo; SWF ela não tem.
      const presentation = slideShowPlan(doc) !== null;
      const available = movieFormatsFor(presentation, videoAvailable);
      const proposed = proposedMovieFormat(prefs.movie, available);
      // Antes da primeira exportação a pasta é a do documento salvo (escolha do Flush); sem arquivo, o main usa Documentos.
      const dir = prefs.dir ?? (file.path ? folderOf(file.path) : null);
      const dirs = folderStartDirs(latest.current.exportFolder?.() ?? null, dir);
      const chosen = dirs === null
        ? await api.showExportDialog(proposedMoviePath(file.name, dir, proposed), exportMovieFilters(proposed, available), 'Export Movie')
        : await api.showExportDialog(proposedMoviePath(file.name, null, proposed), exportMovieFilters(proposed, available), 'Export Movie', dirs);
      if (chosen === null) return;
      const swfAlert = presentation ? slidesSwfAlert(chosen) : null;
      if (swfAlert) {
        await latest.current.tell(swfAlert);
        return;
      }
      // A extensão digitada decide o tipo (decisão 3); pasta e tipo ficam lembrados no Save, mesmo que a janela de opções seja cancelada depois.
      const resolved = resolveMoviePath(chosen, proposed, available);
      target = resolved.path;
      prefs = rememberMovieTarget(prefs, resolved.format, folderOf(target));
      api.setExportPrefs(serializeExportPrefs(prefs));
      const slides = presentation ? { seconds: proposedSlideSeconds(prefs, doc.frameRate), fps: doc.frameRate } : undefined;
      if (resolved.format === 'swf') await exportFile({ kind: 'swf', doc, settings: publishSettingsOf(doc), deviceFaces: false }, target);
      else if (resolved.format === 'mp4' || resolved.format === 'webm') {
        const answer = await askVideo(resolved.format, prefs, doc, slides);
        if (!answer) return;
        // O OK fica lembrado (Width já cortado e Quality) assim que a exportação começa (decisão 6).
        prefs = rememberVideo(prefs, { width: answer.size.width, quality: answer.quality });
        if (answer.slideSeconds !== undefined) prefs = rememberSlideSeconds(prefs, answer.slideSeconds);
        api.setExportPrefs(serializeExportPrefs(prefs));
        // Um ciclo de espera para a janela de opções sumir antes do progresso.
        await new Promise((r) => setTimeout(r, 0));
        await exportFile({ kind: 'video', doc, format: resolved.format, size: answer.size, quality: answer.quality, sound: answer.sound, slideSeconds: answer.slideSeconds }, target);
      } else {
        const answer = await askGif(prefs, doc, slides);
        if (!answer) return;
        const { gif: options, slideSeconds } = answer;
        // O OK fica lembrado também quando o tamanho passa de 8000 px (o aviso fecha a exportação sem arquivo).
        prefs = rememberGif(prefs, options);
        if (slideSeconds !== undefined) prefs = rememberSlideSeconds(prefs, slideSeconds);
        api.setExportPrefs(serializeExportPrefs(prefs));
        if (exportTooLarge(gifMovieOf(doc, options).plan)) {
          await latest.current.tell(EXPORT_ALERTS.tooLarge);
          return;
        }
        // Um ciclo de espera para a janela de opções sumir antes do progresso.
        await new Promise((r) => setTimeout(r, 0));
        await exportFile({ kind: 'gif', doc, options, slideSeconds }, target);
      }
    } catch (err) {
      await failed(fileNameOf(target || file.name), err);
    } finally {
      busy.current = false;
    }
  }

  /**
   * O Publish sem a trava: a janela "Publishing" com o .swf na 1ª metade da barra e o .html na 2ª (publishPlan), o .html só depois do .swf e o Yes de cada fase como no
   * O original (runPublish). Devolve o que gravou; null = falhou (a mensagem já foi dada) ou um Yes deixou formato sem gravar (nada mais a fazer, nem a Publish Preview).
   * `deviceFaces`: a Publish Preview que abre o original pede também as faces de dispositivo do Ruffle.
   */
  async function publishFiles(deviceFaces = false): Promise<{ swfPath: string | null; swfBytes: Uint8Array | null; htmlText: string | null; doc: Doc; deviceFaces?: readonly FontFaceInfo[] } | null> {
    const api = window.host;
    const { file } = latest.current;
    let current = file.name;
    try {
      const doc = latest.current.doc();
      const s = publishSettingsOf(doc);
      const targets = publishTargets(file, s, await api.getTempDir());
      const plan = publishPlan(targets, swfStepsTotal(doc, deviceFaces));
      let bytes: Uint8Array | null = null;
      let htmlText: string | null = null;
      let faces: readonly FontFaceInfo[] | undefined;
      let notes: Parameters<typeof swfOutputLines>[1] = {};
      // Nada marcado: nada a gravar, sem janela (como hoje).
      if (plan.total === 0) return { swfPath: null, swfBytes: null, htmlText, doc };
      const written = await withExportProgress(setProgress, PUBLISH_PROGRESS_TITLE, plan.total, (r) =>
        runPublish(plan, {
          swf: async () => {
            current = targets.swf!;
            const out = await r.run({ kind: 'swf', doc, settings: s, deviceFaces });
            bytes = out?.bytes ?? null;
            faces = out?.deviceFaces;
            notes = out ?? {};
            return bytes;
          },
          write: async (path, data) => {
            current = path;
            await writeOut(path, data);
          },
          html: () => {
            current = targets.html!;
            htmlText = publishHtml({
              settings: s,
              swfName: swfFileNameOf(s, file.name),
              title: htmlFileNameOf(s, file.name).replace(/\.html?$/i, ''),
              width: doc.width,
              height: doc.height,
              background: doc.backgroundColor,
            });
            return htmlText;
          },
          settle: r.settle,
          progress: (done) => r.advance(done),
        }),
      );
      // Um Yes: o que ficou gravado fica (o .swf novo e o .html antigo, ou nada), e a prévia não abre.
      if (written.length < plan.steps.length) return null;
      if (targets.swf) noteOutput(targets.swf, notes);
      return { swfPath: targets.swf, swfBytes: bytes, htmlText, doc, ...(faces ? { deviceFaces: faces } : {}) };
    } catch (err) {
      await failed(fileNameOf(current), err);
      return null;
    }
  }

  async function publish(): Promise<void> {
    if (busy.current) return;
    busy.current = true;
    try {
      await publishFiles();
    } finally {
      busy.current = false;
    }
  }

  /**
   * Abre o filme na janela do Test Movie (ou na aba): o mesmo do Test Movie e da prévia o original.
   * O Ruffle não tem as fontes do sistema: as faces das fontes de dispositivo do filme (sem glifos) vão junto, com o mapa de _sans, _serif e _typewriter.
   * As faces vêm prontas do Worker (`faces`, o testMovieDeviceFaces do exportSwf); aqui só se leem os arquivos delas.
   */
  async function openMovie(bytes: Uint8Array, title: string, doc: Doc, faces: readonly FontFaceInfo[] | undefined): Promise<void> {
    const api = window.host;
    const tab = latest.current.testMovieTab?.() ?? null;
    let fonts: { deviceFonts: { family: string; style: string; bytes: Uint8Array }[]; defaultFonts: ReturnType<typeof ruffleDefaultFonts> } | null = null;
    try {
      const deviceFonts: { family: string; style: string; bytes: Uint8Array }[] = [];
      for (const face of faces ?? []) {
        const raw = await api.readFontFile(face.file);
        const one = raw ? singleFaceFont(raw, face.index) : null;
        if (one) deviceFonts.push({ family: face.family, style: face.style, bytes: one });
      }
      fonts = { deviceFonts, defaultFonts: ruffleDefaultFonts(await loadedFontCatalog()) };
    } catch (err) {
      console.error('Test Movie: as fontes de dispositivo não foram lidas', err);
    }
    await api.openTestMovie({ bytes, title, width: doc.width, height: doc.height, background: doc.backgroundColor, ...(tab ? { tab } : {}), ...(fonts ?? {}) });
    // Com o filme tocando, o adiantamento dos quadros do palco espera (disputaria a GPU com o player). Depois do invoke: o fechamento do filme anterior chega antes.
    setTestMovieOpen(true);
    if (tab) latest.current.onTestMovieTab?.(title);
    latest.current.showOutput();
  }

  /**
   * File > Publish Preview e F12: publica todos os formatos marcados (como o Publish) e só então abre o pedido: o original na janela do Test Movie, o HTML numa
   * CÓPIA da página com o Ruffle em <temp>/flush-preview/<documento>/ (o HTML do Publish fica igual ao do original), pelo navegador do sistema. Nada muda no documento.
   */
  async function publishPreview(item: PublishPreviewItem): Promise<void> {
    if (busy.current) return;
    const { file } = latest.current;
    const doc0 = latest.current.doc();
    const s0 = publishSettingsOf(doc0);
    const opens = publishPreviewOpens(item, s0);
    if (opens === null) return;
    busy.current = true;
    const api = window.host;
    let current = file.name;
    try {
      const published = await publishFiles(opens === 'swf');
      if (!published) return;
      const s = publishSettingsOf(published.doc);
      if (opens === 'swf') {
        current = published.swfPath!;
        await openMovie(published.swfBytes!, fileNameOf(published.swfPath!), published.doc, published.deviceFaces);
        return;
      }
      const tempDir = await api.getTempDir();
      const paths = previewCopyPaths(file, s, tempDir, latest.current.docKey());
      current = paths.html;
      // Com o original desmarcado o SWF é o que já está na pasta de saída (o Test Movie), se existir.
      let movie = published.swfBytes;
      if (!movie) {
        const read = await api.readBinaryFile(testMoviePath(file, s, tempDir));
        movie = read.ok ? read.bytes : null;
      }
      if (movie) {
        const w = await api.writeBinaryFile(paths.swf, movie);
        if (!w.ok) throw new Error(w.message);
      }
      const w = await api.writeFile(paths.html, previewHtml(published.htmlText!));
      if (!w.ok) throw new Error(w.message);
      const opened = await api.openPreview(paths.html);
      if (!opened.ok) throw new Error(opened.message);
    } catch (err) {
      await latest.current.tell(`Could not open "${fileNameOf(current)}". ${(err as Error).message}`);
    } finally {
      busy.current = false;
    }
  }

  /** Test Movie e Test Scene: grava o SWF do documento `pick` e o abre na janela do Test Movie (ou na aba). Nenhum muda o documento nem o Desfazer. */
  async function runTest(pick: (full: Doc, tempDir: string) => { doc: Doc; target: string }): Promise<void> {
    if (busy.current) return;
    busy.current = true;
    const api = window.host;
    const { file } = latest.current;
    let target = '';
    try {
      const tempDir = await api.getTempDir();
      const picked = pick(latest.current.doc(), tempDir);
      const doc = picked.doc;
      const s = publishSettingsOf(doc);
      target = picked.target;
      // A janela "Exporting SWF Movie" monta o filme e as faces de dispositivo, e o SWF é gravado dentro dela; o filme só abre depois de ela fechar (e não abre depois de um Yes).
      const made = await withExportProgress(setProgress, SWF_PROGRESS_TITLE, swfStepsTotal(doc, true), async (r) => {
        const out = await r.run({ kind: 'swf', doc, settings: s, deviceFaces: true });
        if (!out?.bytes) return null;
        await writeOut(target, out.bytes);
        noteOutput(target, out);
        return { bytes: out.bytes, faces: out.deviceFaces };
      });
      if (made) await openMovie(made.bytes, fileNameOf(target), doc, made.faces);
    } catch (err) {
      await failed(fileNameOf(target || file.name), err);
    } finally {
      busy.current = false;
    }
  }

  /**
   * O Test Movie de uma apresentação: a página (o job `html` do Export HTML Canvas, com Fit to window e o número pela opção do Flush) vai da memória para a janela do filme, sem gravar arquivo. O Yes do
   * Cancel não abre nada. O Output leva só o que a página não faz (as aproximações) e a hachura que ficou vazia.
   */
  async function runSlides(from: 'first' | 'current'): Promise<void> {
    if (busy.current) return;
    busy.current = true;
    const api = window.host;
    const { file } = latest.current;
    let title = file.name;
    try {
      const tempDir = await api.getTempDir();
      const doc = latest.current.doc();
      const s = publishSettingsOf(doc);
      title = fileNameOf(testMoviePath(file, s, tempDir));
      const plan = slideShowPlan(doc);
      const start = from === 'current' && plan ? slideStopFrom(plan, currentScreen(doc)?.id ?? null) : 0;
      const tab = latest.current.testMovieTab?.() ?? null;
      const player = await loadPlayerSource();
      const options = testMovieHtmlOptions(title, latest.current.slideNumber?.() ?? false, start);
      const made = await withExportProgress(setProgress, HTML_PROGRESS_TITLE, htmlStepsTotal(doc, options.includeSound), async (r) => {
        const out = await r.run({ kind: 'html', doc, options, player });
        if (!out?.bytes || !out.html) return null;
        return { page: out.bytes, html: out.html, hatch: out.hatch, videoLeftOut: out.videoLeftOut };
      });
      if (!made) return;
      await api.openTestMovie({ page: made.page, title, width: doc.width, height: doc.height, background: doc.backgroundColor, ...(tab ? { tab } : {}) });
      // Como o filme do Ruffle: com a apresentação tocando, o adiantamento dos quadros do palco espera.
      setTestMovieOpen(true);
      if (tab) latest.current.onTestMovieTab?.(title);
      latest.current.output?.([...htmlTestMovieLines(title, made.html), ...(made.hatch ? hatchOutputLines(title, made.hatch) : []), ...videoLeftOutLines(title, made.videoLeftOut ?? 0)]);
      latest.current.showOutput();
    } catch (err) {
      await failed(title, err);
    } finally {
      busy.current = false;
    }
  }

  const testMovie = (from: 'first' | 'current' = 'first'): Promise<void> => {
    const kind = testMovieKind(latest.current.doc());
    if (kind === null) return Promise.resolve();
    if (kind === 'slides') return runSlides(from);
    return runTest((full, tempDir) => ({ doc: full, target: testMoviePath(latest.current.file, publishSettingsOf(full), tempDir) }));
  };
  const testScene = (): Promise<void> =>
    runTest((_full, tempDir) => {
      const test = latest.current.testSceneDoc();
      return { doc: test.doc, target: testScenePath(latest.current.file, test.name, tempDir) };
    });

  function openSettings(): void {
    const doc = latest.current.doc();
    const { file } = latest.current;
    setSettings({
      initial: publishSettingsOf(doc),
      docName: file.name,
      docSize: { width: doc.width, height: doc.height },
      tab: lastTab.current,
      fileInfo: () => latest.current.openFileInfo(),
      answer: (result) => {
        lastTab.current = result.tab;
        if (result.kind === 'cancel') return setSettings(null);
        latest.current.apply(result.settings);
        if (result.kind === 'ok') return setSettings(null);
        // Publish de dentro: aplica como o OK e publica; a janela fica aberta. As Publish Settings novas chegam ao documento pelo `apply`.
        void publishWith(result.settings);
      },
    });
  }

  /** O Publish de dentro da janela usa os valores recém-aplicados (o documento do App ainda é o de antes dentro deste gesto). */
  async function publishWith(s: PublishSettings): Promise<void> {
    const original = latest.current.doc;
    latest.current = { ...latest.current, doc: () => ({ ...original(), publish: s }) };
    try {
      await publish();
    } finally {
      latest.current = deps;
    }
  }

  return { settings, gifOptions, videoOptions, progress, openSettings, exportMovie, publish, testMovie, testScene, publishPreview };
}
