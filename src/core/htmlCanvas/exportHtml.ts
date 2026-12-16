// Export HTML Canvas: a exportação. Os passos com gate e progresso (o filme pré-calculado, os bitmaps, as fontes e a página), o relatório e as linhas do Output. O que depende do renderer
// (o PNG ou JPEG de cada bitmap, o ambiente de fontes, o código do player) entra por `deps`; aqui só se monta o arquivo. sem comparação possível no original (extensão do Flush)

import type { BitmapItem, Doc, FrameElement } from '../document';
import type { FontPayload } from '../exportJob';
import { convertHatchDocument, isEmptyHatchReport, type HatchConversionReport } from '../hatchConvert';
import { screenTimelines } from '../screenTree';
import { embeddedFaceInfo, EMBEDDED_FONT_FILE, type EmbeddedFont } from '../text/embeddedFonts';
import type { TextField } from '../text/field';
import { faceKey, fieldFaces, type FontEnvironment } from '../text/fonts';
import type { FontFaceInfo } from '../text/sfnt';
import { buildHtmlMovieSteps, htmlBuildSteps, type HtmlApproximation, type HtmlBuild, type HtmlBuildReport } from './build';
import { toDataUri } from './dataUri';
import type { HtmlFonts, HtmlMovie } from './movie';
import { htmlCanvasPage } from './page';

export const HTML_PROGRESS_TITLE = 'Exporting HTML Canvas';

export interface HtmlExportOptions {
  readonly title: string;
  readonly fitToWindow: boolean;
  /** Numa apresentação, o número do slide ("3 / 12") no canto da página (Enable Flush specific options). Sem apresentação não muda nada. */
  readonly slideNumber: boolean;
  /** Numa apresentação, a parada em que a página começa (slideStopFrom; índice em `stops`); vai nos dados só quando > 0, presa às paradas. Sem apresentação, nada. */
  readonly start?: number;
}

/**
 * As opções da página do Test Movie de uma apresentação: o título da janela, Fit to window ligado (a tela cheia faz o slide crescer mantendo a proporção), o número do slide pela opção do Flush
 * e a parada do começo (0 = a primeira, o que o original faz).
 */
export function testMovieHtmlOptions(title: string, slideNumber: boolean, start: number): HtmlExportOptions {
  return { title, fitToWindow: true, slideNumber, start };
}

export interface HtmlExportReport extends HtmlBuildReport {
  /** O tamanho do arquivo e de onde ele vem (UTF-8): o filme (as tabelas e a página em volta), os bitmaps, as fontes e o player. */
  readonly bytes: { readonly total: number; readonly movie: number; readonly bitmaps: number; readonly fonts: number; readonly player: number };
}

export interface HtmlExportDeps {
  /** O ambiente de fontes do documento (fontEnvironment() depois do installFontPayload) e o payload que o montou (os bytes das faces). */
  readonly fonts: FontEnvironment;
  readonly payload: FontPayload;
  /** htmlBitmapData: o MIME e os bytes do bitmap como a página o recebe. */
  bitmap(item: BitmapItem): Promise<{ readonly mime: 'image/png' | 'image/jpeg'; readonly bytes: Uint8Array }>;
  /** O código do player (o build IIFE da página). */
  readonly player: string;
  gate(): 'go' | 'stop' | Promise<'go' | 'stop'>;
  progress(done: number, total: number): void;
  /**
   * O que a conversão da hachura fez (só a hachura de símbolo vira forma na página; as prontas a página desenha), chamado uma vez com o relatório não vazio antes do 1º passo: o Output do programa avisa a hachura que passou do teto de densidade.
   * Sem hachura, nunca é chamado.
   */
  onHatch?(report: HatchConversionReport): void;
}

// ---- Passos ----

/** Os ids das mídias de bitmap que algum elemento do documento (cenas, telas e símbolos) usa. */
function bitmapIdsIn(doc: Doc): Set<string> {
  const ids = new Set<string>();
  const known = new Set((doc.media ?? []).filter((m) => m.kind === 'bitmap').map((m) => m.id));
  const walk = (elements: readonly FrameElement[]): void => {
    for (const e of elements) {
      if (e.bitmap && known.has(e.bitmap.mediaId)) ids.add(e.bitmap.mediaId);
      // O conteúdo de uma instância é o do símbolo, que a lista de timelines já percorre.
      else if (!e.instance) walk(e.elements);
    }
  };
  const timelines = [...doc.timelines, ...screenTimelines(doc), ...(doc.library ?? []).map((s) => s.timeline)];
  for (const t of timelines) for (const layer of t.layers) for (const k of layer.keyframes) walk(k.elements);
  return ids;
}

/** Passos: htmlBuildSteps (os quadros da raiz e dos símbolos) + os bitmaps usados + 1 (fontes e montagem). */
export function htmlStepsTotal(doc: Doc): number {
  return htmlBuildSteps(doc) + bitmapIdsIn(doc).size + 1;
}

/** A chave `start` dos slides: só quando a parada do começo não é a primeira, presa às paradas que existem. */
function startOf(start: number | undefined, stops: number): { readonly start?: number } {
  const at = Number.isInteger(start) ? Math.min(Math.max(0, start!), stops - 1) : 0;
  return at > 0 ? { start: at } : {};
}

// ---- Fontes ----

/**
 * As faces que fieldFaces pede para os campos (sem repetir), com os bytes do payload ou das embutidas do documento; o `file` do sistema vira `page-font:N` no catálogo e no arquivo (nenhum
 * caminho da máquina na página). A face do sistema que não se leu fica no catálogo com `uri` vazia; a embutida vai pelas bytes dela, no lugar do catálogo.
 */
export function htmlFontsOf(fields: readonly TextField[], env: FontEnvironment, payload: FontPayload, embedded: readonly EmbeddedFont[]): HtmlFonts {
  const needed = new Map<string, FontFaceInfo>();
  for (const field of fields) for (const info of fieldFaces(field, env)) needed.set(faceKey(info), info);
  const faces: { info: FontFaceInfo; uri: string }[] = [];
  const embeddedOut: { postScript: string; family: string; style: string; uri: string }[] = [];
  for (const info of needed.values()) {
    if (info.file.startsWith(EMBEDDED_FONT_FILE)) {
      const font = embedded.find((f) => embeddedFaceInfo(f)?.file === info.file);
      if (font) embeddedOut.push({ postScript: font.postScript, family: font.family, style: font.style, uri: toDataUri('application/octet-stream', font.bytes) });
      continue;
    }
    const bytes = payload.faces.find((f) => faceKey(f.info) === faceKey(info))?.bytes;
    faces.push({ info: { ...info, file: `page-font:${faces.length}` }, uri: bytes ? toDataUri('application/octet-stream', bytes) : '' });
  }
  return { mapping: env.mapping, defaultFont: env.defaultFont, defaultStyle: env.defaultStyle ?? '', faces, embedded: embeddedOut };
}

// ---- A exportação ----

const utf8 = new TextEncoder();
const EMPTY_REPORT: HtmlExportReport = { movieFrames: 0, storedFrames: 0, symbolFrames: 0, scenes: 0, paths: 0, paints: 0, approximations: {}, bytes: { total: 0, movie: 0, bitmaps: 0, fonts: 0, player: 0 } };

/**
 * Monta o filme (buildHtmlMovieSteps), os bitmaps (deps.bitmap), as fontes (htmlFontsOf) e a página (htmlCanvasPage) e devolve os bytes UTF-8 e o relatório; bytes null = parado por um Yes (o
 * gate disse 'stop' antes de um passo). `doc` é o documento como o Save o grava. O gate vem antes de cada passo; o progresso depois.
 */
export async function exportHtml(doc: Doc, options: HtmlExportOptions, deps: HtmlExportDeps): Promise<{ readonly bytes: Uint8Array | null; readonly report: HtmlExportReport }> {
  const total = htmlStepsTotal(doc);
  let done = 0;
  if (deps.onHatch) {
    const { report } = convertHatchDocument(doc, 'symbol');
    if (!isEmptyHatchReport(report)) deps.onHatch(report);
  }
  const steps = buildHtmlMovieSteps(doc);
  let build: HtmlBuild;
  for (;;) {
    if ((await deps.gate()) === 'stop') return { bytes: null, report: EMPTY_REPORT };
    const next = steps.next();
    if (next.done) {
      build = next.value;
      break;
    }
    done = next.value;
    deps.progress(done, total);
  }
  const bitmaps: HtmlMovie['bitmaps'][number][] = [];
  for (const id of build.bitmapIds) {
    if ((await deps.gate()) === 'stop') return { bytes: null, report: EMPTY_REPORT };
    const item = (doc.media ?? []).find((m): m is BitmapItem => m.kind === 'bitmap' && m.id === id);
    if (item) {
      const data = await deps.bitmap(item);
      bitmaps.push({ id, w: item.width, h: item.height, smooth: !!item.smoothing, uri: toDataUri(data.mime, data.bytes) });
    } else bitmaps.push({ id, w: 1, h: 1, smooth: false, uri: '' });
    deps.progress(++done, total);
  }
  if ((await deps.gate()) === 'stop') return { bytes: null, report: EMPTY_REPORT };
  const fonts = htmlFontsOf(build.fields, deps.fonts, deps.payload, doc.embeddedFonts ?? []);
  const { slides, ...part } = build.movie;
  const movie: HtmlMovie = { ...part, fit: options.fitToWindow, bitmaps, fonts, ...(slides ? { slides: { ...slides, number: options.slideNumber, ...startOf(options.start, slides.stops.length) } } : {}) };
  const page = utf8.encode(htmlCanvasPage({ title: options.title, background: doc.backgroundColor, fitToWindow: options.fitToWindow, movie, player: deps.player }));
  deps.progress(total, total);
  const sum = (uris: readonly string[]): number => uris.reduce((n, u) => n + u.length, 0);
  const bitmapBytes = sum(bitmaps.map((b) => b.uri));
  const fontBytes = sum([...fonts.faces.map((f) => f.uri), ...fonts.embedded.map((f) => f.uri)]);
  const playerBytes = utf8.encode(deps.player).length;
  return {
    bytes: page,
    report: { ...build.report, bytes: { total: page.length, movie: page.length - bitmapBytes - fontBytes - playerBytes, bitmaps: bitmapBytes, fonts: fontBytes, player: playerBytes } },
  };
}

// ---- O Output ----

/** "512 bytes", "12.3 KB", "3.4 MB" (1 byte no singular). */
export function formatByteSize(bytes: number): string {
  if (bytes < 1024) return bytes === 1 ? '1 byte' : `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** O que o filme não faz como o palco do original, em inglês como o resto do Output (singular e plural). */
export const HTML_APPROXIMATION_TEXT: Readonly<Record<HtmlApproximation, (count: number) => string>> = {
  inputText: (n) => `${plural(n, 'Input text field is', 'Input text fields are')} drawn as static text.`,
  textLink: (n) => (n === 1 ? '1 text field has a link that does not open.' : `${n} text fields have links that do not open.`),
  menuItem: (n) => (n === 1 ? '1 button tracked as menu item behaves as a button.' : `${n} buttons tracked as menu item behave as buttons.`),
  innerTween: (n) => (n === 1 ? '1 symbol with tweens inside shows its keyframes, as on the stage.' : `${n} symbols with tweens inside show their keyframes, as on the stage.`),
  screenScript: (n) => (n === 1 ? '1 screen has a script that does not run.' : `${n} screens have scripts that do not run.`),
  screenParams: (n) => (n === 1 ? '1 screen has settings other than the defaults; it plays with the defaults.' : `${n} screens have settings other than the defaults; they play with the defaults.`),
};

const APPROXIMATION_ORDER: readonly HtmlApproximation[] = ['inputText', 'textLink', 'menuItem', 'innerTween', 'screenScript', 'screenParams'];

/**
 * As linhas que o Output mostra no fim: o tamanho do arquivo e de onde ele vem, os quadros guardados e uma linha por aproximação.
 * "<nome>: written, <total> (movie …, bitmaps …, fonts …, player …)." e "<nome>: <guardados> frames stored for <filme> frames in <cenas> scene(s); <s> symbol frames, <p> paths, <q> paints."
 * Numa apresentação a segunda diz `screen(s)` no lugar de `scene(s)` e vem a linha das teclas: "<nome>: <N> slide(s). Right Arrow, Space or a click: next; ...".
 */
export function htmlOutputLines(fileName: string, report: HtmlExportReport): string[] {
  const b = report.bytes;
  const timelines = report.slides ? plural(report.scenes, 'screen', 'screens') : plural(report.scenes, 'scene', 'scenes');
  const lines = [
    `${fileName}: written, ${formatByteSize(b.total)} (movie ${formatByteSize(b.movie)}, bitmaps ${formatByteSize(b.bitmaps)}, fonts ${formatByteSize(b.fonts)}, player ${formatByteSize(b.player)}).`,
    `${fileName}: ${plural(report.storedFrames, 'frame', 'frames')} stored for ${plural(report.movieFrames, 'frame', 'frames')} in ${timelines}; ${plural(report.symbolFrames, 'symbol frame', 'symbol frames')}, ${plural(report.paths, 'path', 'paths')}, ${plural(report.paints, 'paint', 'paints')}.`,
  ];
  if (report.slides) lines.push(`${fileName}: ${plural(report.slides.stops, 'slide', 'slides')}. Right Arrow, Space or a click: next; Left Arrow: previous; Home and End: first and last; F: full screen.`);
  return [...lines, ...approximationLines(fileName, report)];
}

/** Uma linha por aproximação, na ordem de APPROXIMATION_ORDER. */
function approximationLines(name: string, report: Pick<HtmlBuildReport, 'approximations'>): string[] {
  const lines: string[] = [];
  for (const kind of APPROXIMATION_ORDER) {
    const count = report.approximations[kind];
    if (count) lines.push(`${name}: ${HTML_APPROXIMATION_TEXT[kind](count)}`);
  }
  return lines;
}

/**
 * O Output do Test Movie de uma apresentação: só as linhas das aproximações, na ordem de htmlOutputLines, com `name` (o título da janela). Nada é gravado e as teclas são as da janela, então não
 * há a linha do arquivo, a dos quadros guardados nem a das teclas.
 */
export function htmlTestMovieLines(name: string, report: HtmlBuildReport): string[] {
  return approximationLines(name, report);
}
