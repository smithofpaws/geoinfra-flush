// O pedido de exportação da linha de comando (puro): o que o OK de cada janela de exportação pediria sem mexer em nada, o quadro escolhido, a
// apresentação, o vídeo que o computador não codifica e a página do PDF. Compõe as funções das janelas; nada aqui lê disco, abre janela nem desenha.
import { timelineFrameCount, type Doc } from '../document';
import type { OmittedNotice } from '../fla/omitted';
import { checkResolution, checkVideoFields, EXPORT_ALERTS, htmlTitleOf, openExportFields, openVideoFields, type ExportPrefs, type GifExportOptions, type JpegExportOptions, type PngExportOptions } from '../exportDialog';
import type { ExportJob } from '../exportJob';
import { exportAreaSizes, exportPlan, exportSource, exportTooLarge, type ExportRequest } from '../exportImage';
import { gifAreas, gifMovieOf } from '../gifExport';
import { videoUnavailableText } from '../mcp/files';
import { publishSettingsOf } from '../publish';
import { htmlCanvasExportable } from '../slideshow';
import type { VideoFormat } from '../videoExport';
import { CLI_FORMATS, type CliFormat } from './args';
import { proposedVideoSound } from '../videoSound';

/** O que o main entrega à janela escondida (caminhos absolutos, parâmetros já juntos). */
export interface CliJob {
  readonly input: string;
  readonly output: string;
  readonly format: CliFormat;
  readonly params: readonly (readonly [string, string])[];
  readonly frame: number;
}

/** O que a regra precisa do programa: as opções que as janelas lembram, os vídeos que o computador codifica, o número do slide e o código do player da página. */
export interface CliExportEnv {
  readonly exportPrefs: ExportPrefs;
  readonly videoFormats: readonly VideoFormat[];
  readonly slideNumber: boolean;
  readonly player: string;
}

export interface CliExportPlan {
  readonly job: ExportJob;
  /** O PDF: a folha do tamanho do palco em que o main imprime o SVG do pedido (`figurePdfHtml`). */
  readonly pdfPage?: { readonly width: number; readonly height: number };
}

type Planned = { readonly ok: true; readonly plan: CliExportPlan } | { readonly ok: false; readonly message: string };
const fail = (message: string): Planned => ({ ok: false, message });
const done = (job: ExportJob, pdfPage?: CliExportPlan['pdfPage']): Planned => ({ ok: true, plan: { job, ...(pdfPage ? { pdfPage } : {}) } });

export const SCREENS_ONLY_HTML_TEXT = 'This document has screens: only .html can be exported for it.';
export const SCREENS_APPLICATION_TEXT = 'This document is a screen application: it cannot be exported to HTML.';

/**
 * As opções são as que a janela de cada formato abriria agora e o OK daria sem mexer (as lembradas, o Filter do PNG sempre None): é o que faz o arquivo igual ao do
 * Export Image da interface. `frame` é o quadro da primeira cena (a partir de 1) e só vale nas imagens de um quadro.
 */
export function planCliExport(doc: Doc, job: Pick<CliJob, 'output' | 'format' | 'frame'>, env: CliExportEnv): Planned {
  const { format, output, frame } = job;
  if (doc.screens) {
    if (format !== 'html') return fail(SCREENS_ONLY_HTML_TEXT);
    if (!htmlCanvasExportable(doc)) return fail(SCREENS_APPLICATION_TEXT);
  }
  const still = CLI_FORMATS.find((f) => f.format === format)!.still;
  if (still) {
    const count = Math.max(1, timelineFrameCount(doc.timelines[0]!));
    if (frame < 1 || frame > count) return fail(`Frame ${frame} is outside the timeline (1 to ${count}).`);
  }
  switch (format) {
    case 'png':
    case 'jpeg': {
      const source = exportSource(doc, null, frame - 1, 0);
      const remembered = format === 'png' ? { ...env.exportPrefs.png, filter: 'none' as const } : env.exportPrefs.jpeg;
      const fields = openExportFields(exportAreaSizes(source), remembered.resolution, remembered.include);
      const resolution = checkResolution(fields);
      if (!resolution.ok) return fail(resolution.alert);
      const options = { ...remembered, resolution: resolution.resolution, include: fields.include };
      if (exportTooLarge(exportPlan(source, fields.include, resolution.resolution))) return fail(EXPORT_ALERTS.tooLarge);
      const request: ExportRequest = format === 'png' ? { format: 'png', options: options as PngExportOptions } : { format: 'jpeg', options: options as JpegExportOptions };
      return done({ kind: 'image', doc, source, request });
    }
    case 'svg':
    case 'dxf':
      return done({ kind: 'image', doc, source: exportSource(doc, null, frame - 1, 0), request: { format } });
    case 'pdf':
      // O PDF é a figura: o SVG do mesmo quadro, que o main põe numa folha do tamanho do palco.
      return done({ kind: 'image', doc, source: exportSource(doc, null, frame - 1, 0), request: { format: 'svg' } }, { width: doc.width, height: doc.height });
    case 'gif': {
      const remembered = env.exportPrefs.gif;
      const resolution = checkResolution(openExportFields(gifAreas(doc), remembered.resolution, 'full'));
      if (!resolution.ok) return fail(resolution.alert);
      const options: GifExportOptions = { ...remembered, resolution: resolution.resolution };
      if (exportTooLarge(gifMovieOf(doc, options).plan)) return fail(EXPORT_ALERTS.tooLarge);
      return done({ kind: 'gif', doc, options });
    }
    case 'mp4':
    case 'webm': {
      if (!env.videoFormats.includes(format)) return fail(videoUnavailableText(format, env.videoFormats));
      const checked = checkVideoFields(openVideoFields(env.exportPrefs.video, doc), format);
      if (!checked.ok) return fail(checked.alert);
      return done({ kind: 'video', doc, format, size: checked.size, quality: checked.quality, sound: proposedVideoSound(doc, null) });
    }
    case 'swf':
      return done({ kind: 'swf', doc, settings: publishSettingsOf(doc), deviceFaces: false });
    case 'html':
      return done({ kind: 'html', doc, options: { title: htmlTitleOf(output), fitToWindow: env.exportPrefs.html.fitToWindow, slideNumber: env.slideNumber, includeSound: env.exportPrefs.html.includeSound }, player: env.player });
  }
}

/** A página que o main imprime em PDF: @page do tamanho do palco em pt (1 px = 1 pt), sem margem, o <svg> esticado em pt. Sem fundo, como o SVG. */
export function figurePdfHtml(svg: string, width: number, height: number): string {
  const body = svg.replace(/^\s*<\?xml[^>]*\?>\s*/, '');
  return [
    '<!doctype html>',
    '<html><head><meta charset="utf-8"><style>',
    `@page { size: ${width}pt ${height}pt; margin: 0; }`,
    'html, body { margin: 0; padding: 0; }',
    `svg { display: block; width: ${width}pt; height: ${height}pt; }`,
    '</style></head><body>',
    body.trimEnd(),
    '</body></html>',
    '',
  ].join('\n');
}

/** Uma linha de aviso por texto do Output (a hachura densa, o HTML aproximado, as primitivas), sem repetir o prefixo de quem já o tem. */
export const cliWarningLines = (lines: readonly string[]): string[] => lines.map((l) => (l.startsWith('Warning: ') ? l : `Warning: ${l}`));

/**
 * O que a abertura do arquivo tem a dizer, uma linha cada (o stderr da linha de comando no lugar da janela de aviso e da Font Mapping): o conteúdo que ficou de fora do
 * .fla, cada fonte que o computador não tem e as linhas do Output da abertura.
 */
export function cliFileWarnings(file: { readonly notice: OmittedNotice | null; readonly missingFonts: readonly string[]; readonly output: readonly string[] }): string[] {
  const lines: string[] = [];
  if (file.notice) lines.push(`Warning: ${[file.notice.text, ...file.notice.groups.map((g) => `${g.heading} ${g.items.join(', ')}.`)].join(' ')}`);
  for (const font of file.missingFonts) lines.push(`Warning: the font ${font} is not installed; another font is used in its place.`);
  return [...lines, ...cliWarningLines(file.output)];
}

/**
 * O que a janela devolve ao main pelo `cli:done`. `message` é a linha inteira do stderr (já começa com "Error: "); `warnings`, uma linha cada (já começam com "Warning: ").
 */
export type CliOutcome =
  | {
      readonly ok: true;
      readonly bytes: Uint8Array;
      readonly warnings: readonly string[];
      readonly pdfPage?: { readonly width: number; readonly height: number };
      /** Por onde o arquivo foi montado (o Worker, como na interface) e o tipo do pedido: a sonda do e2e as lê. */
      readonly exportPath: 'worker' | 'main';
      readonly kind: ExportJob['kind'];
      /** A tela de boas-vindas apareceu nesta janela (nunca deve). */
      readonly welcome: boolean;
    }
  | { readonly ok: false; readonly message: string; readonly warnings: readonly string[]; readonly welcome: boolean };
