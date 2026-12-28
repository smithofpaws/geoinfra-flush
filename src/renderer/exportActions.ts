// O gesto File > Export > Export Image...: janela de arquivo, formato, janela de opções, avisos, gravação e preferência lembrada.
// Exportar não é passo de Desfazer nem muda o documento: nada de `checkpoint`, `setDoc`, `setFile` nem `markChanged` aqui.
// A imagem (PNG, JPEG e SVG) sai do Worker de exportação, pela janela "Exporting"; o arquivo é gravado dentro dela.
// File > Export > Export HTML Canvas... (extensão do Flush) segue o mesmo caminho: janela de arquivo, janela de opções (Title e Fit to window), progresso, gravação e o Output.

import { useRef, useState } from 'react';
import {
  EXPORT_ALERTS,
  exportDialogFilters,
  folderOf,
  HTML_EXPORT_FILTERS,
  htmlTitleOf,
  imageFormatsFor,
  parseExportPrefs,
  proposedImageFormat,
  proposedExportPath,
  proposedHtmlPath,
  rememberHtml,
  rememberJpeg,
  rememberPng,
  rememberTarget,
  resolveExportPath,
  resolveHtmlPath,
  serializeExportPrefs,
  slideDxfAlert,
  type ExportPrefs,
  type GifExportOptions,
  type JpegExportOptions,
  type PngExportOptions, type HtmlExportPrefs } from '../core/exportDialog';
import type { Doc } from '../core/document';
import { exportAreaSizes, exportPlan, exportTooLarge, type ExportRequest, type ExportSource } from '../core/exportImage';
import { IMAGE_PROGRESS_TITLE, imageStepsTotal } from '../core/exportImageFile';
import { hatchOutputLines } from '../core/hatchConvert';
import { videoLeftOutLines } from '../core/embeddedVideo';
import { HTML_PROGRESS_TITLE, htmlOutputLines, htmlStepsTotal } from '../core/htmlCanvas/exportHtml';
import { htmlHasSound } from '../core/htmlCanvas/sounds';
import { fileNameOf, type DocumentFile } from '../core/session';
import { folderStartDirs, type FolderPref } from '../core/extraOptions';
import { withExportProgress, type ExportProgress } from './exportProgress';
import { loadPlayerSource } from './htmlCanvas/playerSource';

/** A janela Export PNG ou Export JPEG aberta: os valores de partida e a resposta (null = Cancel). */
export interface ExportOptionsRequest {
  readonly format: 'png' | 'jpeg' | 'gif';
  readonly areas: ReturnType<typeof exportAreaSizes>;
  readonly png: PngExportOptions;
  readonly jpeg: JpegExportOptions;
  /** As opções da Export GIF (só valem com format 'gif'). */
  readonly gif: GifExportOptions;
  /** Só no Export Movie de uma apresentação: o tempo por slide proposto e o fps (o campo "Seconds per slide:"). */
  readonly slides?: { readonly seconds: number; readonly fps: number };
  /** O aviso de texto da janela (o mesmo dos avisos de arquivo): a janela fica aberta atrás dele. */
  tell(text: string): Promise<void>;
  answer(result: { png: PngExportOptions } | { jpeg: JpegExportOptions } | { gif: GifExportOptions; slideSeconds?: number } | null): void;
}

/** A janela Export HTML Canvas aberta: o Title proposto (o nome do arquivo escolhido), o Fit to window lembrado e a resposta (null = Cancel). */
export interface ExportHtmlRequest {
  readonly title: string;
  readonly fitToWindow: boolean;
  readonly includeSound: boolean;
  /** Há som para levar; sem ele a caixa fica desmarcada e desabilitada e o lembrado não muda. */
  readonly hasSound: boolean;
  answer(result: { readonly title: string; readonly fitToWindow: boolean; readonly includeSound: boolean } | null): void;
}

export interface ExportActionsDeps {
  file: DocumentFile;
  /** A opção efetiva da pasta do Export (null = o caminho de hoje). */
  exportFolder?(): FolderPref | null;
  /**
   * O documento como o Save o grava e a fonte tirada dele: o símbolo em edição e o quadro atual (App: documentForSaveInSymbol(session), hostSymbol, session.state.frame).
   * O pedido do Worker leva os dois; a Timeline da fonte é a do documento (o clone do postMessage guarda a identidade).
   */
  source(): { readonly doc: Doc; readonly source: ExportSource };
  tell(text: string): Promise<void>;
  /** Soma linhas ao Output (e o traz para a frente). */
  output?(lines: readonly string[]): void;
  /** "Enable Flush specific options" efetivo (o App: preferencesRef.extras.enabled): numa apresentação a página leva o número do slide. */
  slideNumber?(): boolean;
}

export interface ExportActions {
  /** A janela Export PNG/JPEG aberta (null = fechada). */
  options: ExportOptionsRequest | null;
  /** A janela de progresso "Exporting" e a pergunta do Cancel (null = fechada). */
  progress: ExportProgress | null;
  /** A janela Export HTML Canvas aberta (null = fechada). */
  htmlOptions: ExportHtmlRequest | null;
  exportImage(): Promise<void>;
  exportHtml(): Promise<void>;
}

export function useExportActions(deps: ExportActionsDeps): ExportActions {
  const [options, setOptions] = useState<ExportOptionsRequest | null>(null);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [htmlOptions, setHtmlOptions] = useState<ExportHtmlRequest | null>(null);
  const busy = useRef(false);
  // A cada gesto o App passa deps novas: o fluxo assíncrono lê sempre as mais recentes.
  const latest = useRef(deps);
  latest.current = deps;

  const askOptions = (format: 'png' | 'jpeg', prefs: ExportPrefs, source: ExportSource) =>
    new Promise<{ png: PngExportOptions } | { jpeg: JpegExportOptions } | null>((resolve) => {
      setOptions({
        format,
        areas: exportAreaSizes(source),
        png: prefs.png,
        jpeg: prefs.jpeg,
        gif: prefs.gif,
        tell: (text) => latest.current.tell(text),
        answer: (result) => {
          setOptions(null);
          // A janela Export PNG/JPEG nunca responde com opções do GIF (essa é a do Export Movie, publishActions.ts).
          resolve(result && 'gif' in result ? null : result);
        },
      });
    });

  async function exportImage(): Promise<void> {
    if (busy.current) return;
    busy.current = true;
    const api = window.host;
    const { file, tell } = latest.current;
    let target = '';
    try {
      const { doc, source } = latest.current.source();
      let prefs = parseExportPrefs(await api.getExportPrefs());
      const store = (next: ExportPrefs) => {
        prefs = next;
        api.setExportPrefs(serializeExportPrefs(next));
      };
      // Antes da primeira exportação a pasta é a do documento salvo (escolha do Flush); sem arquivo, o main usa Documentos.
      const dir = prefs.dir ?? (file.path ? folderOf(file.path) : null);
      const folder = latest.current.exportFolder?.() ?? null;
      const dirs = folderStartDirs(folder, dir);
      // Um slide não sai em DXF: fora da lista, o lembrado cai para PNG e o .dxf digitado só dá o aviso, sem gravar nem lembrar nada.
      const slide = source.slide !== undefined;
      const available = imageFormatsFor(slide);
      const proposed = proposedImageFormat(prefs.format, available);
      const chosen = dirs === null
        ? await api.showExportDialog(proposedExportPath(file.name, dir, proposed), exportDialogFilters(proposed, available))
        : await api.showExportDialog(proposedExportPath(file.name, null, proposed), exportDialogFilters(proposed, available), undefined, dirs);
      if (chosen === null) return;
      const resolved = resolveExportPath(chosen, proposed);
      target = resolved.path;
      const refused = slide ? slideDxfAlert(chosen) : null;
      if (refused !== null) {
        await tell(refused);
        return;
      }
      // Pasta e formato ficam lembrados no Save, mesmo que a janela de opções seja cancelada.
      store(rememberTarget(prefs, resolved.format, folderOf(resolved.path)));
      let request: ExportRequest;
      // SVG e DXF não têm janela de opções: o tamanho do arquivo vem do desenho (o DXF em twips), não de pixels.
      if (resolved.format === 'svg' || resolved.format === 'dxf') request = { format: resolved.format };
      else {
        const answer = await askOptions(resolved.format, prefs, source);
        if (!answer) return;
        const o = 'png' in answer ? answer.png : answer.jpeg;
        // O OK fica lembrado também quando o tamanho passa de 8000 px (o aviso fecha a exportação sem arquivo).
        store('png' in answer ? rememberPng(prefs, answer.png) : rememberJpeg(prefs, answer.jpeg));
        if (exportTooLarge(exportPlan(source, o.include, o.resolution))) {
          await tell(EXPORT_ALERTS.tooLarge);
          return;
        }
        request = 'png' in answer ? { format: 'png', options: answer.png } : { format: 'jpeg', options: answer.jpeg };
      }
      // A janela abre depois do aviso de tamanho (que fecha a exportação sem janela) e fecha depois da gravação. O Cancel pergunta; o Yes não grava nada.
      await withExportProgress(setProgress, IMAGE_PROGRESS_TITLE, imageStepsTotal(request), async (r) => {
        const out = await r.run({ kind: 'image', doc, source, request });
        if (!out?.bytes) return;
        const written = await api.writeBinaryFile(target, out.bytes);
        if (!written.ok) throw new Error(written.message);
        // A hachura que passou do teto de densidade ficou vazia no arquivo: o Output diz (SVG e DXF).
        if (out.hatch) latest.current.output?.(hatchOutputLines(fileNameOf(target), out.hatch));
        if (out.videoLeftOut) latest.current.output?.(videoLeftOutLines(fileNameOf(target), out.videoLeftOut));
      });
    } catch (err) {
      await tell(`Could not export "${fileNameOf(target || file.name)}". ${(err as Error).message}`);
    } finally {
      busy.current = false;
    }
  }

  const askHtml = (title: string, remembered: HtmlExportPrefs, hasSound: boolean) =>
    new Promise<{ readonly title: string; readonly fitToWindow: boolean; readonly includeSound: boolean } | null>((resolve) => {
      setHtmlOptions({
        title,
        fitToWindow: remembered.fitToWindow,
        includeSound: remembered.includeSound,
        hasSound,
        answer: (result) => {
          setHtmlOptions(null);
          resolve(result);
        },
      });
    });

  /**
   * Janela de arquivo "Export HTML Canvas" (o Windows confirma o arquivo existente) → janela com Title e Fit to window → progresso → gravação → linhas no Output. O Fit to window
   * fica lembrado no OK; o título não. Erro: `Could not export "<nome>". <mensagem>`.
   */
  async function exportHtml(): Promise<void> {
    if (busy.current) return;
    busy.current = true;
    const api = window.host;
    const { file, tell } = latest.current;
    let target = '';
    try {
      const { doc } = latest.current.source();
      let prefs = parseExportPrefs(await api.getExportPrefs());
      const store = (next: ExportPrefs) => {
        prefs = next;
        api.setExportPrefs(serializeExportPrefs(next));
      };
      const dir = prefs.dir ?? (file.path ? folderOf(file.path) : null);
      const folder = latest.current.exportFolder?.() ?? null;
      const dirs = folderStartDirs(folder, dir);
      const chosen = dirs === null
        ? await api.showExportDialog(proposedHtmlPath(file.name, dir), [...HTML_EXPORT_FILTERS], 'Export HTML Canvas')
        : await api.showExportDialog(proposedHtmlPath(file.name, null), [...HTML_EXPORT_FILTERS], 'Export HTML Canvas', dirs);
      if (chosen === null) return;
      target = resolveHtmlPath(chosen);
      // A pasta fica lembrada no Save, mesmo que a janela de opções seja cancelada (como as outras exportações).
      store({ ...prefs, dir: folderOf(target) });
      const answer = await askHtml(htmlTitleOf(target), prefs.html, htmlHasSound(doc));
      if (!answer) return;
      store(rememberHtml(prefs, { fitToWindow: answer.fitToWindow, includeSound: answer.includeSound }));
      const player = await loadPlayerSource();
      const options = { title: answer.title, fitToWindow: answer.fitToWindow, includeSound: answer.includeSound, slideNumber: latest.current.slideNumber?.() ?? false };
      // O Yes do Cancel não grava nada (a página pela metade não serve): o Worker devolve sem bytes e o arquivo não é escrito.
      await withExportProgress(setProgress, HTML_PROGRESS_TITLE, htmlStepsTotal(doc, options.includeSound), async (r) => {
        const out = await r.run({ kind: 'html', doc, options, player });
        if (!out?.bytes || !out.html) return;
        const written = await api.writeBinaryFile(target, out.bytes);
        if (!written.ok) throw new Error(written.message);
        latest.current.output?.([...htmlOutputLines(fileNameOf(target), out.html), ...(out.hatch ? hatchOutputLines(fileNameOf(target), out.hatch) : []), ...videoLeftOutLines(fileNameOf(target), out.videoLeftOut ?? 0)]);
      });
    } catch (err) {
      await tell(`Could not export "${fileNameOf(target || file.name)}". ${(err as Error).message}`);
    } finally {
      busy.current = false;
    }
  }

  return { options, progress, htmlOptions, exportImage, exportHtml };
}
