// As janelas Export PNG e Export JPEG do Export Image, sem DOM: os campos ligados (Width, Height, Resolution, Include, Match Screen), a conferência
// do OK e os textos dos avisos, os valores de fábrica, o que a janela lembra (preferência do programa), a lista de tipos da janela de arquivo e o nome e a pasta
// propostos. Como o original; regra completa. O componente só chama estas funções.

import { exportPixels, MAX_EXPORT_PX, type exportAreaSizes, type ExportArea, type ExportFormat } from './exportImage';
import type { PngColors, PngFilter } from './png';
import type { MovieFormat } from './publish';
import { documentBaseName } from './session';
import { encodedVideoSize, mp4SizeAccepted, type VideoFormat, type VideoSize } from './videoExport';
import { INTEGER_ALERT, POSITIVE_INTEGER_ALERT, integerRangeAlert, numberRangeAlert } from './fieldAlerts';

export type { PngColors, PngFilter } from './png';

export interface PngExportOptions {
  readonly resolution: number;
  readonly include: ExportArea;
  readonly colors: PngColors;
  readonly filter: PngFilter;
  readonly interlaced: boolean;
  readonly smooth: boolean;
  readonly dither: boolean;
}
export interface JpegExportOptions {
  readonly resolution: number;
  readonly include: ExportArea;
  readonly quality: number;
  readonly progressive: boolean;
}

/** A lista Colors da Export GIF: o número de cores ou a paleta web. */
export type GifColors = 4 | 8 | 16 | 32 | 64 | 128 | 256 | 'standard';
export interface GifExportOptions {
  readonly resolution: number;
  readonly colors: GifColors;
  readonly interlace: boolean;
  readonly transparent: boolean;
  readonly smooth: boolean;
  readonly dither: boolean;
  /** Repetições do campo Animation (0 = para sempre), inteiro de 0 a 30000. */
  readonly animation: number;
}

/** O que a janela Export MP4/WebM Video lembra do último OK (o mesmo para os dois formatos). */
export interface VideoExportOptions {
  /** Inteiro de 10 a 4000 (o Width do último OK, já cortado). */
  readonly width: number;
  /** Inteiro de 0 a 100. */
  readonly quality: number;
}

/** O que a janela Export HTML Canvas lembra. */
export interface HtmlExportPrefs {
  readonly fitToWindow: boolean;
  readonly includeSound: boolean;
}

/** Preferência do programa (userData/export-image.json): fora do documento, do arquivo e do Desfazer. */
export interface ExportPrefs {
  readonly png: PngExportOptions;
  readonly jpeg: JpegExportOptions;
  /** As opções do último OK da Export GIF. */
  readonly gif: GifExportOptions;
  /** Width e Quality do último OK da janela de vídeo (MP4 e WebM). */
  readonly video: VideoExportOptions;
  /** O Fit to window do último OK da Export HTML Canvas (o Title não é lembrado: vem do nome do arquivo). */
  readonly html: HtmlExportPrefs;
  readonly format: ExportFormat;
  /** O tempo por slide do último OK do Export Movie de uma apresentação (GIF e vídeo). */
  readonly slides: { readonly secondsPerSlide: number };
  /** O tipo do último Save do Export Movie (o proposto na próxima vez), de fábrica 'swf'. */
  readonly movie: MovieFormat;
  readonly dir: string | null;
}

export const FACTORY_PNG_OPTIONS: PngExportOptions = { resolution: 72, include: 'minimum', colors: 'bit24alpha', filter: 'none', interlaced: false, smooth: true, dither: false };
export const FACTORY_JPEG_OPTIONS: JpegExportOptions = { resolution: 72, include: 'minimum', quality: 50, progressive: false };
/** 72, 'standard', false, false, true, false, 0. */
export const FACTORY_GIF_OPTIONS: GifExportOptions = { resolution: 72, colors: 'standard', interlace: false, transparent: false, smooth: true, dither: false, animation: 0 };
/** 320 e 100. */
export const FACTORY_VIDEO_OPTIONS: VideoExportOptions = { width: 320, quality: 100 };
/** Fit to window e Include sound ligados de fábrica (decisão D9; a Export HTML Canvas é extensão do Flush, sem comparação possível no original). */
export const FACTORY_HTML_OPTIONS: HtmlExportPrefs = { fitToWindow: true, includeSound: true };
export const FACTORY_SLIDE_SECONDS = 5;
export const MAX_SLIDE_SECONDS = 600;
export const SLIDE_SECONDS_LABEL = 'Seconds per slide:';
export const FACTORY_EXPORT_PREFS: ExportPrefs = { png: FACTORY_PNG_OPTIONS, jpeg: FACTORY_JPEG_OPTIONS, gif: FACTORY_GIF_OPTIONS, video: FACTORY_VIDEO_OPTIONS, html: FACTORY_HTML_OPTIONS, slides: { secondsPerSlide: FACTORY_SLIDE_SECONDS }, format: 'png', movie: 'swf', dir: null };

const INCLUDES: readonly ExportArea[] = ['minimum', 'full'];
const COLORS: readonly PngColors[] = ['bit8', 'bit24', 'bit24alpha'];
const FILTERS: readonly PngFilter[] = ['none', 'sub', 'up', 'average', 'paeth', 'adaptive'];
const FORMATS: readonly ExportFormat[] = ['png', 'jpeg', 'svg', 'dxf'];
const GIF_COLOR_VALUES: readonly GifColors[] = [4, 8, 16, 32, 64, 128, 256, 'standard'];
const MOVIES: readonly MovieFormat[] = ['swf', 'mp4', 'webm', 'gif'];

/** Os itens da lista Colors da Export GIF, na ordem do original. */
export const GIF_COLORS_LIST: readonly { readonly value: GifColors; readonly label: string }[] = GIF_COLOR_VALUES.map((value) => ({ value, label: value === 'standard' ? 'Standard colors' : `${value} colors` }));

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const pick = <T extends string>(v: unknown, list: readonly T[], fallback: T): T => (list.includes(v as T) ? (v as T) : fallback);
const flag = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);
const resolutionOf = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) && v >= 1 && v <= 1200 ? v : fallback);

/** Ausente, JSON inválido ou campo fora da faixa → fábrica (campo a campo). */
export function parseExportPrefs(text: string | null): ExportPrefs {
  let raw: unknown;
  try {
    raw = text === null ? null : JSON.parse(text);
  } catch {
    raw = null;
  }
  if (!isRecord(raw)) return FACTORY_EXPORT_PREFS;
  const png: Record<string, unknown> = isRecord(raw.png) ? raw.png : {};
  const jpeg: Record<string, unknown> = isRecord(raw.jpeg) ? raw.jpeg : {};
  const gif: Record<string, unknown> = isRecord(raw.gif) ? raw.gif : {};
  const video: Record<string, unknown> = isRecord(raw.video) ? raw.video : {};
  const html: Record<string, unknown> = isRecord(raw.html) ? raw.html : {};
  const vw = video.width;
  const vq = video.quality;
  const q = jpeg.quality;
  const loops = gif.animation;
  const slides: Record<string, unknown> = isRecord(raw.slides) ? raw.slides : {};
  const perSlide = slides.secondsPerSlide;
  return {
    png: {
      resolution: resolutionOf(png.resolution, FACTORY_PNG_OPTIONS.resolution),
      include: pick(png.include, INCLUDES, FACTORY_PNG_OPTIONS.include),
      colors: pick(png.colors, COLORS, FACTORY_PNG_OPTIONS.colors),
      filter: pick(png.filter, FILTERS, FACTORY_PNG_OPTIONS.filter),
      interlaced: flag(png.interlaced, FACTORY_PNG_OPTIONS.interlaced),
      smooth: flag(png.smooth, FACTORY_PNG_OPTIONS.smooth),
      dither: flag(png.dither, FACTORY_PNG_OPTIONS.dither),
    },
    jpeg: {
      resolution: resolutionOf(jpeg.resolution, FACTORY_JPEG_OPTIONS.resolution),
      include: pick(jpeg.include, INCLUDES, FACTORY_JPEG_OPTIONS.include),
      quality: typeof q === 'number' && Number.isInteger(q) && q >= 0 && q <= 100 ? q : FACTORY_JPEG_OPTIONS.quality,
      progressive: flag(jpeg.progressive, FACTORY_JPEG_OPTIONS.progressive),
    },
    gif: {
      resolution: resolutionOf(gif.resolution, FACTORY_GIF_OPTIONS.resolution),
      colors: GIF_COLOR_VALUES.find((c) => c === gif.colors) ?? FACTORY_GIF_OPTIONS.colors,
      interlace: flag(gif.interlace, FACTORY_GIF_OPTIONS.interlace),
      transparent: flag(gif.transparent, FACTORY_GIF_OPTIONS.transparent),
      smooth: flag(gif.smooth, FACTORY_GIF_OPTIONS.smooth),
      dither: flag(gif.dither, FACTORY_GIF_OPTIONS.dither),
      animation: typeof loops === 'number' && Number.isInteger(loops) && loops >= 0 && loops <= 30000 ? loops : FACTORY_GIF_OPTIONS.animation,
    },
    video: {
      width: typeof vw === 'number' && Number.isInteger(vw) && vw >= 10 && vw <= 4000 ? vw : FACTORY_VIDEO_OPTIONS.width,
      quality: typeof vq === 'number' && Number.isInteger(vq) && vq >= 0 && vq <= 100 ? vq : FACTORY_VIDEO_OPTIONS.quality,
    },
    html: { fitToWindow: flag(html.fitToWindow, FACTORY_HTML_OPTIONS.fitToWindow), includeSound: flag(html.includeSound, FACTORY_HTML_OPTIONS.includeSound) },
    slides: { secondsPerSlide: typeof perSlide === 'number' && perSlide >= 0.1 && perSlide <= MAX_SLIDE_SECONDS ? perSlide : FACTORY_SLIDE_SECONDS },
    format: pick(raw.format, FORMATS, FACTORY_EXPORT_PREFS.format),
    movie: pick(raw.movie, MOVIES, FACTORY_EXPORT_PREFS.movie),
    dir: typeof raw.dir === 'string' && raw.dir !== '' ? raw.dir : null,
  };
}

export function serializeExportPrefs(p: ExportPrefs): string {
  return JSON.stringify({ version: 1, ...p }, null, 2);
}

/** OK da Export PNG: guarda tudo menos o Filter, que volta a 'none'. */
export const rememberPng = (p: ExportPrefs, o: PngExportOptions): ExportPrefs => ({ ...p, png: { ...o, filter: 'none' } });
/** OK da Export GIF: guarda todos os campos (W e H não são guardados: saem da Resolution e do documento). */
export const rememberGif = (p: ExportPrefs, o: GifExportOptions): ExportPrefs => ({ ...p, gif: o });
/** OK da janela de vídeo: Width (já cortado) e Quality. */
export const rememberVideo = (p: ExportPrefs, o: VideoExportOptions): ExportPrefs => ({ ...p, video: o });
/** OK da Export HTML Canvas (só o Fit to window é lembrado). */
export const rememberHtml = (p: ExportPrefs, o: HtmlExportPrefs): ExportPrefs => ({ ...p, html: o });
export const rememberSlideSeconds = (p: ExportPrefs, seconds: number): ExportPrefs => ({ ...p, slides: { secondsPerSlide: seconds } });
export const rememberJpeg = (p: ExportPrefs, o: JpegExportOptions): ExportPrefs => ({ ...p, jpeg: o });
/** Save na janela de arquivo: o formato e a pasta (mesmo que a janela de opções seja cancelada depois). */
export const rememberTarget = (p: ExportPrefs, format: ExportFormat, dir: string): ExportPrefs => ({ ...p, format, dir });

/** Rótulos das listas, na ordem do original. */
export const INCLUDE_LABELS: Readonly<Record<ExportArea, string>> = { minimum: 'Minimum Image Area', full: 'Full Document Size' };
export const COLORS_LABELS: Readonly<Record<PngColors, string>> = { bit8: '8 bit', bit24: '24 bit', bit24alpha: '24 bit with alpha channel' };
export const FILTER_LABELS: Readonly<Record<PngFilter, string>> = { none: 'None', sub: 'Sub', up: 'Up', average: 'Average', paeth: 'Paeth', adaptive: 'Adaptive' };

// ---- Janela de arquivo ----

/**
 * A lista de tipos da janela de arquivo (escolha do Flush): só os que o Flush grava, com o rótulo e a ordem relativa do original (o DXF, que o original só tem
 * nas versões antigas, vem no topo como ele o lista), e o SVG no fim. Os outros tipos do original (SWF, metafiles, BMP, GIF) não aparecem: numa janela nativa
 * um tipo não pode ficar inerte.
 */
export const EXPORT_IMAGE_TYPES: readonly { readonly format: ExportFormat; readonly label: string; readonly extensions: readonly string[] }[] = [
  { format: 'dxf', label: 'AutoCAD DXF (*.dxf)', extensions: ['dxf'] },
  { format: 'jpeg', label: 'JPEG Image (*.jpg)', extensions: ['jpg', 'jpeg'] },
  { format: 'png', label: 'PNG (*.png)', extensions: ['png'] },
  { format: 'svg', label: 'SVG Image (*.svg)', extensions: ['svg'] },
];

/** Os filtros na ordem da janela: o proposto primeiro (o Electron só seleciona o primeiro; decisão 2), os outros na ordem de EXPORT_IMAGE_TYPES. */
export function exportDialogFilters(proposed: ExportFormat, available: readonly ExportFormat[] = imageFormatsFor(false)): { name: string; extensions: string[] }[] {
  const types = EXPORT_IMAGE_TYPES.filter((t) => available.includes(t.format));
  const first = types.find((t) => t.format === proposed) ?? types.find((t) => t.format === 'png')!;
  return [first, ...types.filter((t) => t !== first)].map((t) => ({ name: t.label, extensions: [...t.extensions] }));
}

/** Os tipos que a janela de arquivo lista: todos; um slide não sai em DXF. */
export function imageFormatsFor(slide: boolean): readonly ExportFormat[] {
  const all: readonly ExportFormat[] = ['png', 'jpeg', 'svg', 'dxf'];
  return slide ? all.filter((f) => f !== 'dxf') : all;
}

/** O lembrado se está na lista; senão 'png'. */
export function proposedImageFormat(remembered: ExportFormat, available: readonly ExportFormat[]): ExportFormat {
  return available.includes(remembered) ? remembered : 'png';
}

/** O aviso quando o caminho digitado para um slide acaba em .dxf, em qualquer caixa (nada é gravado); null nos outros. */
export function slideDxfAlert(path: string): string | null {
  return /\.dxf$/i.test(path) ? "A slide can't be exported as an AutoCAD DXF drawing. Choose PNG, JPEG or SVG." : null;
}

const extensionOf = (format: ExportFormat): string => (format === 'jpeg' ? 'jpg' : format);

/** A pasta de um caminho (\ ou /), sem Node; '' se só há o nome. */
export function folderOf(path: string): string {
  const cut = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'));
  return cut < 0 ? '' : path.slice(0, cut);
}

/** Nome proposto (o do documento sem a extensão, ou o "Untitled-N") com a extensão do formato, na pasta `dir` (null = só o nome). */
export function proposedExportPath(docName: string, dir: string | null, format: ExportFormat): string {
  const name = `${documentBaseName(docName)}.${extensionOf(format)}`;
  if (!dir) return name;
  const sep = dir.includes('\\') ? '\\' : '/';
  return `${dir.replace(/[\\/]+$/, '')}${sep}${name}`;
}

/** Formato pela extensão digitada (png, jpg, jpeg, svg, dxf, sem maiúsculas); outra ou nenhuma → `path` + a extensão do `fallback` (decisão 4). */
export function resolveExportPath(path: string, fallback: ExportFormat): { path: string; format: ExportFormat } {
  const base = path.slice(Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/')) + 1);
  const ext = /\.([^.]+)$/.exec(base)?.[1]?.toLowerCase();
  if (ext === 'png') return { path, format: 'png' };
  if (ext === 'jpg' || ext === 'jpeg') return { path, format: 'jpeg' };
  if (ext === 'svg') return { path, format: 'svg' };
  if (ext === 'dxf') return { path, format: 'dxf' };
  return { path: `${path}.${extensionOf(fallback)}`, format: fallback };
}

// ---- Campos ligados ----

/** Os campos de texto da janela e o valor que vale. `resolution` null = texto que não é número positivo. */
export interface ExportFields {
  readonly widthText: string;
  readonly heightText: string;
  readonly resolutionText: string;
  readonly resolution: number | null;
  readonly include: ExportArea;
}
type Areas = ReturnType<typeof exportAreaSizes>;

/** O que o campo mostra: clamp(n, 4, 8000); null/NaN → "4". */
export function dimensionText(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return '4';
  return String(Math.min(MAX_EXPORT_PX, Math.max(4, Math.round(n))));
}

/** A Resolution calculada como texto: até 2 casas, sem zeros à direita (decisão 9). */
export function formatResolution(dpi: number): string {
  return String(Math.round(dpi * 100) / 100);
}

/** Número positivo e finito do texto digitado, ou null. */
function positive(text: string): number | null {
  const t = text.trim();
  if (t === '' || !/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function sized(include: ExportArea, resolution: number | null, areas: Areas): Pick<ExportFields, 'widthText' | 'heightText'> {
  const a = areas[include];
  return resolution === null ? { widthText: dimensionText(null), heightText: dimensionText(null) } : { widthText: dimensionText(exportPixels(a.w, resolution)), heightText: dimensionText(exportPixels(a.h, resolution)) };
}

export function openExportFields(areas: Areas, resolution: number, include: ExportArea): ExportFields {
  return { ...sized(include, resolution, areas), resolutionText: formatResolution(resolution), resolution, include };
}

/** Digitar a Resolution: o texto fica e W e H são recalculados (texto que não é número positivo: 4 e 4). */
export function typeResolution(f: ExportFields, text: string, areas: Areas): ExportFields {
  const resolution = positive(text);
  return { ...f, ...sized(f.include, resolution, areas), resolutionText: text, resolution };
}

/** Digitar a largura: a Resolution passa a W × 72 / largura da área e H é recalculado; texto que não é número positivo: o campo fica e nada mais muda. */
export function typeWidth(f: ExportFields, text: string, areas: Areas): ExportFields {
  const n = positive(text);
  if (n === null) return { ...f, widthText: text };
  const dpi = (n * 72) / areas[f.include].w;
  return { ...f, widthText: text, heightText: dimensionText(exportPixels(areas[f.include].h, dpi)), resolutionText: formatResolution(dpi), resolution: dpi };
}

export function typeHeight(f: ExportFields, text: string, areas: Areas): ExportFields {
  const n = positive(text);
  if (n === null) return { ...f, heightText: text };
  const dpi = (n * 72) / areas[f.include].h;
  return { ...f, heightText: text, widthText: dimensionText(exportPixels(areas[f.include].w, dpi)), resolutionText: formatResolution(dpi), resolution: dpi };
}

/** Trocar o Include recalcula W e H com a Resolution de agora. */
export function chooseInclude(f: ExportFields, include: ExportArea, areas: Areas): ExportFields {
  return { ...f, include, ...sized(include, f.resolution, areas) };
}

/** Match Screen: 72 dpi. */
export function matchScreen(f: ExportFields, areas: Areas): ExportFields {
  return { ...f, ...sized(f.include, 72, areas), resolutionText: '72', resolution: 72 };
}

// ---- Conferência do OK ----

export const EXPORT_ALERTS = {
  resolution: numberRangeAlert('1', '1200'),
  qualityRange: integerRangeAlert('0', '100'),
  qualityInteger: INTEGER_ALERT,
  animationRange: integerRangeAlert('0', '30000'),
  animationInteger: POSITIVE_INTEGER_ALERT,
  videoRange: integerRangeAlert('10', '4000'),
  videoInteger: INTEGER_ALERT,
  mp4Size: 'MP4 video must be at least 16 x 16 pixels and fit in 36864 blocks of 16 x 16 pixels (4096 x 2304, for example). Please enter a smaller size, or choose WebM.',
  tooLarge: 'The image is too big: bitmaps can be at most 8000x8000 pixels.',
} as const;

/** Resolution entre 1 e 1200 (decisão 10: o que não é número vale o mesmo aviso). */
export function checkResolution(f: ExportFields): { ok: true; resolution: number } | { ok: false; alert: string } {
  const r = f.resolution;
  return r !== null && r >= 1 && r <= 1200 ? { ok: true, resolution: r } : { ok: false, alert: EXPORT_ALERTS.resolution };
}

/** Quality: inteiro de 0 a 100 (decimal e texto: "Type a whole number."). */
export function checkQuality(text: string): { ok: true; quality: number } | { ok: false; alert: string } {
  const t = text.trim();
  if (!/^[+-]?\d+$/.test(t)) return { ok: false, alert: EXPORT_ALERTS.qualityInteger };
  const q = Number(t);
  return q >= 0 && q <= 100 ? { ok: true, quality: q } : { ok: false, alert: EXPORT_ALERTS.qualityRange };
}

/** Save do Export Movie: a pasta e o tipo; o formato lembrado do Export Image fica; o mesmo objeto sem mudança. */
export function rememberMovieTarget(p: ExportPrefs, movie: MovieFormat, dir: string): ExportPrefs {
  return p.dir === dir && p.movie === movie ? p : { ...p, movie, dir };
}

/** Animation no OK (decisão 11): número → o inteiro truncado; negativo ou acima de 30000 → animationRange; vazio ou texto → animationInteger. */
export function checkAnimation(text: string): { ok: true; animation: number } | { ok: false; alert: string } {
  const t = text.trim();
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(t)) return { ok: false, alert: EXPORT_ALERTS.animationInteger };
  const n = Number(t);
  const whole = Math.trunc(n);
  return n < 0 || whole > 30000 ? { ok: false, alert: EXPORT_ALERTS.animationRange } : { ok: true, animation: whole };
}

// ---- Janela de vídeo ----

/** Os campos da janela Export MP4/WebM Video: os textos e a caixa. */
export interface VideoFields {
  readonly widthText: string;
  readonly heightText: string;
  readonly maintain: boolean;
  readonly qualityText: string;
}
type DocSize = { readonly width: number; readonly height: number };

/** Número do campo (o formato do Export Image sem expoente, espaços em volta); outra coisa: null. */
function videoNumber(text: string): number | null {
  const t = text.trim();
  return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : null;
}

/** Maintain aspect ratio: a proporção do documento, ao inteiro mais perto (texto ou vazio valem 0). O + 0 tira o -0. */
const scaled = (text: string, num: number, den: number): string => String(Math.round(((videoNumber(text) ?? 0) * num) / den) + 0);

/** Width lembrada, Height = round(width·doc.height/doc.width), Maintain marcada, Quality lembrada. */
export function openVideoFields(o: VideoExportOptions, doc: DocSize): VideoFields {
  return { widthText: String(o.width), heightText: scaled(String(o.width), doc.height, doc.width), maintain: true, qualityText: String(o.quality) };
}

/** O texto fica; com Maintain, Height = round(n·doc.height/doc.width). */
export function typeVideoWidth(f: VideoFields, text: string, doc: DocSize): VideoFields {
  return { ...f, widthText: text, ...(f.maintain ? { heightText: scaled(text, doc.height, doc.width) } : {}) };
}

/** Simétrico: Width = round(n·doc.width/doc.height). */
export function typeVideoHeight(f: VideoFields, text: string, doc: DocSize): VideoFields {
  return { ...f, heightText: text, ...(f.maintain ? { widthText: scaled(text, doc.width, doc.height) } : {}) };
}

/** Marcar recalcula Height a partir de Width; desmarcar não muda os textos. */
export function setMaintainAspect(f: VideoFields, on: boolean, doc: DocSize): VideoFields {
  return on ? { ...f, maintain: true, heightText: scaled(f.widthText, doc.height, doc.width) } : { ...f, maintain: false };
}

export const typeVideoQuality = (f: VideoFields, text: string): VideoFields => ({ ...f, qualityText: text });

/** Um lado no OK: número → o inteiro cortado, de 10 a 4000; não número → videoInteger. */
function videoSide(text: string): { ok: true; n: number } | { ok: false; alert: string } {
  const n = videoNumber(text);
  if (n === null) return { ok: false, alert: EXPORT_ALERTS.videoInteger };
  const whole = Math.trunc(n);
  return whole >= 10 && whole <= 4000 ? { ok: true, n: whole } : { ok: false, alert: EXPORT_ALERTS.videoRange };
}

/** OK (decisão 5): Width, Height, Quality e, no MP4, o limite do H.264. `size` é o pedido (sem o par). */
export function checkVideoFields(f: VideoFields, format: VideoFormat): { ok: true; size: VideoSize; quality: number } | { ok: false; alert: string } {
  const width = videoSide(f.widthText);
  if (!width.ok) return width;
  const height = videoSide(f.heightText);
  if (!height.ok) return height;
  const quality = checkQuality(f.qualityText);
  if (!quality.ok) return quality;
  const size = { width: width.n, height: height.n };
  if (format === 'mp4' && !mp4SizeAccepted(encodedVideoSize('mp4', size))) return { ok: false, alert: EXPORT_ALERTS.mp4Size };
  return { ok: true, size, quality: quality.quality };
}

// ---- Export HTML Canvas ----

/** A lista de tipos da janela de arquivo da Export HTML Canvas: só o .html (e o .htm, que a extensão digitada também aceita). */
export const HTML_EXPORT_FILTERS: readonly { name: string; extensions: string[] }[] = [{ name: 'HTML (*.html, *.htm)', extensions: ['html', 'htm'] }];

/** O nome do arquivo de um caminho (separador \ ou /). */
const baseNameOf = (path: string): string => path.slice(Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/')) + 1);

/** O nome proposto: o do documento sem a extensão, com .html, na pasta `dir` das outras exportações (null = só o nome). */
export function proposedHtmlPath(docName: string, dir: string | null): string {
  const name = `${documentBaseName(docName)}.html`;
  if (!dir) return name;
  const sep = dir.includes('\\') ? '\\' : '/';
  return `${dir.replace(/[\\/]+$/, '')}${sep}${name}`;
}

/** Sem .html nem .htm (sem diferenciar maiúsculas): acrescenta .html; com um dos dois, como está. */
export function resolveHtmlPath(path: string): string {
  return /\.html?$/i.test(baseNameOf(path)) ? path : `${path}.html`;
}

/** O título proposto da página: o nome do arquivo escolhido sem a extensão (.html ou .htm). */
export function htmlTitleOf(path: string): string {
  return baseNameOf(path).replace(/\.html?$/i, '');
}

// ---- Tempo por slide (Export Movie de uma apresentação) ----

/** O menor tempo por slide neste fps: um quadro inteiro (para cima, em duas casas), e nunca menos de 0,1 s. */
export function minSlideSeconds(fps: number): number {
  return Math.max(0.1, Math.ceil(100 / fps - 1e-9) / 100);
}

/** O tempo que a janela propõe: o lembrado, subido ao mínimo do fps deste documento. */
export function proposedSlideSeconds(prefs: ExportPrefs, fps: number): number {
  return Math.max(prefs.slides.secondsPerSlide, minSlideSeconds(fps));
}

/** O campo no OK: de minSlideSeconds a 600, com ponto decimal; fora disso (vazio e texto também), o aviso de faixa. */
export function checkSlideSeconds(text: string, fps: number): { ok: true; seconds: number } | { ok: false; alert: string } {
  const min = minSlideSeconds(fps);
  const n = videoNumber(text);
  return n !== null && n >= min && n <= MAX_SLIDE_SECONDS ? { ok: true, seconds: n } : { ok: false, alert: numberRangeAlert(String(min), String(MAX_SLIDE_SECONDS)) };
}
