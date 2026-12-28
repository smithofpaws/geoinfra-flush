// As ferramentas MCP de arquivos e exportação: new_document, open_document, save_document, export_image e export_movie (e export_html). Cada uma confere o pedido como a
// janela do gesto confere (as funções de exportDialog.ts, o planOpen e o saveAsBlocked do File) e devolve o plano que o renderer executa sem abrir janela nenhuma.
// Nada aqui muda o mundo recebido, grava arquivo nem é passo de Desfazer. Puro: a gravação é do main e os bytes, do renderer.
import { timelineFrameCount, type Doc } from '../document';
import type { NewDocumentRequest } from '../newDocument';
import { currentScreen, screensKind, screenTimeline } from '../screenTree';
import { slideMovieOf, type SlideMovie } from '../slideMovie';
import { hostSymbol } from '../symbolEdit';
import type { DocumentPropertiesChange } from '../documentProperties';
import { dxfExportExtents } from '../dxf/dxfExport';
import {
  EXPORT_ALERTS,
  GIF_COLORS_LIST,
  checkAnimation,
  checkQuality,
  checkResolution,
  checkSlideSeconds,
  checkVideoFields,
  chooseInclude,
  FACTORY_JPEG_OPTIONS,
  FACTORY_PNG_OPTIONS,
  htmlTitleOf,
  openExportFields,
  proposedSlideSeconds,
  openVideoFields,
  setMaintainAspect,
  typeHeight,
  typeResolution,
  typeVideoHeight,
  typeVideoQuality,
  typeVideoWidth,
  typeWidth,
  type ExportFields,
  type ExportPrefs,
  type GifColors,
  type GifExportOptions,
  type JpegExportOptions,
  type PngExportOptions,
} from '../exportDialog';
import { exportAreaSizes, exportPlan, exportSource, exportTooLarge, type ExportRequest, type ExportSource } from '../exportImage';
import type { OmittedNotice } from '../fla/omitted';
import { gifAreas, gifMovieOf } from '../gifExport';
import type { HtmlExportOptions } from '../htmlCanvas/exportHtml';
import { samePath } from '../launchFiles';
import { planOpen, saveAsBlocked } from '../openDocuments';
import { sceneLengths } from '../scenePlay';
import { htmlCanvasExportable, slideShowFrames, slideShowPlan, slideSource } from '../slideshow';
import { documentPathOf, ensureSaveExtension, fileNameOf, saveFormatOf, type DocumentFile, type SaveFormat } from '../session';
import { videoMovieOf, type VideoFormat, type VideoSize } from '../videoExport';
import { proposedVideoSound, VIDEO_SOUND_LIST, type VideoSound } from '../videoSound';
import { MCP_BUSY_TEXT, type McpBusy } from './edit';
import { MCP_FILE_TOOLS, isFileTool } from './fileTools';
import type { McpToolResult } from './protocol';
import { resolveSlide, slidesProblem } from './slideTarget';
import { readDocumentChange } from './timeline';
import { checkToolArguments } from './tools';
import { failOutcome, okOutcome, resolveDocument, resolveTarget, savedDoc, type McpOpenDocument, type McpOutcome, type McpWorld } from './world';
import { APP_NAME } from '../packaging';

type Args = Readonly<Record<string, unknown>>;

/** O estado do programa que a regra precisa; o renderer monta a cada chamada (as preferências e os formatos de vídeo são lidos antes: são assíncronos). */
export interface McpFileEnv {
  /** O mcpBusyNow do App. 'playing' não recusa (escolha do Flush). */
  readonly busy: McpBusy | null;
  /** Uma ação de arquivo da interface em andamento (busy ou prompt do useFileActions). */
  readonly fileBusy: boolean;
  /**
   * A única janela aberta é a de progresso de uma exportação da interface (com a pergunta do Cancel ou sem). Então export_image e export_movie seguem e entram na
   * fila de exportação depois dela, em vez de recusar com MCP_BUSY_TEXT.modal; new_document, open_document e save_document continuam recusando.
   */
  readonly exporting: boolean;
  /** A plataforma do renderer (a do preload): caminho absoluto e maiúsculas (win32 ignora). */
  readonly platform: string;
  /** parseExportPrefs(await getExportPrefs()): o que as janelas de exportação abririam agora. */
  readonly exportPrefs: ExportPrefs;
  /** await videoFormatsAvailable(). */
  readonly videoFormats: readonly VideoFormat[];
  /** "Enable Flush specific options" efetivo (preferencesRef.extras.enabled): numa apresentação o export_html põe o número do slide no canto da página. */
  readonly slideNumber: boolean;
}

export const MCP_FILE_BUSY_TEXT = `${APP_NAME} is busy with a file command (Open, Save or a file dialog). Try again when it ends.`;

/** Pedido de vídeo, GIF ou SWF já conferido como o OK da janela. */
export type McpMovieRequest =
  | { readonly format: 'swf' }
  /** `slideSeconds`: só numa apresentação. */
  | { readonly format: 'gif'; readonly options: GifExportOptions; readonly slideSeconds?: number }
  | { readonly format: VideoFormat; readonly size: VideoSize; readonly quality: number; readonly sound: VideoSound; readonly slideSeconds?: number };

export type McpFilePlan =
  /** New: os campos dados, já conferidos (readDocumentChange); o renderer junta com newDocumentDefaults. */
  | { readonly kind: 'new'; readonly change: DocumentPropertiesChange; readonly request: NewDocumentRequest }
  /** Open: `alreadyOpen` = o id do documento com esse caminho (planOpen por 'argument'), ou null = ler. */
  | { readonly kind: 'open'; readonly path: string; readonly alreadyOpen: number | null }
  /** Save: `overwrite` já inclui o próprio arquivo (decisão 3); `path` já com a extensão (.flu, .nfl ou .fla) e `format` é a dela. */
  | { readonly kind: 'save'; readonly document: number; readonly path: string; readonly overwrite: boolean; readonly format: SaveFormat }
  /** Close: o documento, o nome (depois de fechar ele não está mais no mundo), se tinha alterações e se o cliente as descarta. */
  | { readonly kind: 'close'; readonly document: number; readonly name: string; readonly dirty: boolean; readonly discard: boolean }
  /** Export Image: o documento (como o Save o grava; o renderer carrega as fontes dele), a fonte, o pedido que o OK da janela daria e o tamanho em px. `options` = os efetivos, no vocabulário do MCP. */
  | {
      readonly kind: 'image';
      readonly document: number;
      readonly path: string;
      readonly overwrite: boolean;
      readonly doc: Doc;
      readonly source: ExportSource;
      readonly request: ExportRequest;
      readonly width: number;
      readonly height: number;
      readonly options: Readonly<Record<string, unknown>>;
      /** Só numa apresentação: o slide pintado e o quadro dele (a partir de 0). */
      readonly slide?: { readonly id: string; readonly name: string; readonly frame: number };
    }
  /** Export Movie: o documento como o Save o grava, o pedido, o tamanho e os quadros do filme. */
  | {
      readonly kind: 'movie';
      readonly document: number;
      readonly path: string;
      readonly overwrite: boolean;
      readonly doc: Doc;
      readonly request: McpMovieRequest;
      readonly width: number;
      readonly height: number;
      readonly frames: number;
      readonly options: Readonly<Record<string, unknown>>;
      /** Só numa apresentação: as paradas e a duração em segundos (paradas × tempo por slide). */
      readonly slides?: number;
      readonly duration?: number;
    }
  /** Export HTML Canvas: o documento como o Save o grava, o título, o Fit to window e o número do slide já decididos, o tamanho do palco e os quadros do filme (numa apresentação, os das telas e `slides` = as paradas). */
  | {
      readonly kind: 'html';
      readonly document: number;
      readonly path: string;
      readonly overwrite: boolean;
      readonly doc: Doc;
      readonly options: HtmlExportOptions;
      readonly width: number;
      readonly height: number;
      readonly frames: number;
      readonly slides?: number;
    };

const bad = (text: string) => failOutcome(`Invalid arguments: ${text}.`);

/** O erro de fechar com alterações; a resposta No da interface é o discard: true. */
export function mcpUnsavedText(name: string): string {
  return `"${name}" has unsaved changes. Pass discard: true to close it without saving them, or save it first with save_document.`;
}

/** O documento (padrão: o da frente) e, se tem alterações (o * da aba), só com discard: true. Puro. */
function closeDocumentPlan(world: McpWorld, args: Args): McpOutcome<McpFilePlan> {
  const found = resolveDocument(world, args);
  if (!found.ok) return found;
  const { id, file } = found.value;
  const discard = args.discard === true;
  if (file.dirty && !discard) return failOutcome(mcpUnsavedText(file.name));
  return okOutcome({ kind: 'close', document: id, name: file.name, dirty: file.dirty, discard });
}

// ---- Caminho ----

/** win32: "C:\..." ou "C:/..." e UNC "\\server\share\..."; os outros: começa com "/". Vazio, com NUL ou terminado em separador: false. */
export function isAbsolutePath(path: string, platform: string): boolean {
  if (path === '' || path.includes('\0')) return false;
  if (platform === 'win32') {
    if (/[\\/]$/.test(path)) return false;
    return /^[A-Za-z]:[\\/]/.test(path) || /^\\\\[^\\/]+[\\/][^\\/]+/.test(path);
  }
  return path.startsWith('/') && !path.endsWith('/');
}

/** Os nomes que o Windows reserva para dispositivos, com ou sem extensão (CON.txt também). */
const WINDOWS_RESERVED = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;
/** Os caracteres que o Windows não aceita num nome de arquivo (o `:` grava num fluxo alternativo do NTFS: `a:b.nfl` vira o fluxo `b.nfl` do arquivo `a`) e os de controle. */
const WINDOWS_FORBIDDEN = /[<>:"|?*\u0000-\u001f]/;
/** O começo do caminho absoluto do Windows, que não conta como nome: `X:\` e `\\servidor\compartilhamento\`. */
const WINDOWS_PREFIX = /^[A-Za-z]:[\\/]|^\\\\[^\\/]+[\\/][^\\/]+[\\/]?/;

/**
 * Null = o caminho serve no Windows; senão o texto do erro (sem o prefixo "Invalid arguments: "): caractere proibido ou nome reservado (a parte antes do 1º ponto de
 * qualquer pedaço do caminho, sem diferenciar maiúsculas). A janela Save As do sistema já recusa esses nomes; o MCP, que não abre janela, recusa igual (senão a gravação "dá certo"
 * e o arquivo não existe: o nome reservado vai para o dispositivo e o `:` para o fluxo alternativo). Nada disto é regra do original.
 */
export function windowsPathProblem(path: string): string | null {
  const rest = path.slice(WINDOWS_PREFIX.exec(path)?.[0].length ?? 0);
  if (WINDOWS_FORBIDDEN.test(rest)) return 'path has a character Windows does not allow in file names (< > : " | ? * or a control character)';
  for (const part of rest.split(/[\\/]/)) {
    const name = part.split('.')[0]!.replace(/ +$/, '');
    if (WINDOWS_RESERVED.test(name)) return `path uses the name "${name.toUpperCase()}", which Windows reserves for a device`;
  }
  return null;
}

/** A extensão do nome do arquivo (sem o ponto, minúscula); '' = sem extensão. */
const extensionOf = (path: string): string => /\.([^.\\/]+)$/.exec(fileNameOf(path))?.[1]?.toLowerCase() ?? '';

/** O caminho conferido: absoluto, no Windows sem nome reservado nem caractere proibido e com uma das extensões (`allowed`); `none` aceita o nome sem extensão. */
function checkPath(path: string, env: McpFileEnv, allowed: readonly string[], text: string, none = false): McpOutcome<string> {
  if (!isAbsolutePath(path, env.platform)) return bad('path must be absolute');
  if (env.platform === 'win32') {
    const problem = windowsPathProblem(path);
    if (problem !== null) return bad(problem);
  }
  const ext = extensionOf(path);
  if (ext === '' ? !none : !allowed.includes(ext)) return bad(`path must end with ${text}`);
  return okOutcome(path);
}

// ---- Despacho ----

/** O erro de uma opção que só vale em outro formato: a primeira da lista que veio. */
function foreignOption(args: Args, names: readonly string[], only: string): McpOutcome<null> {
  const given = names.find((n) => args[n] !== undefined);
  return given === undefined ? okOutcome(null) : bad(`${given} is only for ${only}`);
}

const MULTIPLE_SIZES = 'give only one of resolution, width or height';
const sizeGiven = (args: Args): number => ['resolution', 'width', 'height'].filter((k) => args[k] !== undefined).length;

/** O mesmo encadeamento dos campos da janela: Include, depois Resolution, Width ou Height; Width e Height que não são positivos o campo da janela ignora, aqui é erro. */
function chainFields(f: ExportFields, args: Args, areas: ReturnType<typeof exportAreaSizes>, include: boolean): McpOutcome<ExportFields> {
  let fields = f;
  if (include && args.include !== undefined) fields = chooseInclude(fields, args.include as 'minimum' | 'full', areas);
  if (args.resolution !== undefined) fields = typeResolution(fields, String(args.resolution), areas);
  for (const axis of ['width', 'height'] as const) {
    if (args[axis] === undefined) continue;
    if ((args[axis] as number) <= 0) return bad(`${axis} must be greater than 0`);
    fields = (axis === 'width' ? typeWidth : typeHeight)(fields, String(args[axis]), areas);
  }
  return okOutcome(fields);
}

function newDocument(args: Args): McpOutcome<McpFilePlan> {
  const { type, ...fields } = args;
  const change = readDocumentChange(fields, { required: false });
  const request: NewDocumentRequest = type === 'presentation' ? { kind: 'presentation' } : { kind: 'general', script: 3 };
  return change.ok ? okOutcome({ kind: 'new', change: change.value, request }) : change;
}

function openDocument(world: McpWorld, env: McpFileEnv, args: Args): McpOutcome<McpFilePlan> {
  const path = checkPath(args.path as string, env, ['flu', 'nfl', 'fla'], '.flu, .nfl or .fla');
  if (!path.ok) return path;
  const plan = planOpen(world.documents, path.value, 'argument', env.platform === 'win32');
  return okOutcome({ kind: 'open', path: path.value, alreadyOpen: plan.kind === 'alreadyOpen' ? plan.id : null });
}

function saveDocument(world: McpWorld, env: McpFileEnv, args: Args): McpOutcome<McpFilePlan> {
  const given = args.path as string | undefined;
  if (given !== undefined) {
    const checked = checkPath(given, env, ['flu', 'nfl', 'fla'], '.flu, .nfl or .fla', true);
    if (!checked.ok) return checked;
  }
  const found = resolveDocument(world, args);
  if (!found.ok) return found;
  const { id, file } = found.value;
  if (given === undefined) {
    if (file.path !== null) return okOutcome({ kind: 'save', document: id, path: file.path, overwrite: true, format: saveFormatOf(file.path) });
    if (file.source !== undefined) return failOutcome(`${file.name} was opened from a .fla file. Pass path to save it.`);
    return failOutcome(`${file.name} has never been saved. Pass path to save it.`);
  }
  const path = ensureSaveExtension(given);
  const ignoreCase = env.platform === 'win32';
  const refused = saveAsBlocked(world.documents, path, id, ignoreCase);
  if (refused !== null) return failOutcome(refused);
  return okOutcome({ kind: 'save', document: id, path, overwrite: args.overwrite === true || samePath(path, file.path, ignoreCase), format: saveFormatOf(path) });
}

const PNG_COLORS: Readonly<Record<string, PngExportOptions['colors']>> = { '8bit': 'bit8', '24bit': 'bit24', '24bitAlpha': 'bit24alpha' };
const PNG_ONLY = ['colors', 'filter', 'interlaced', 'smooth', 'dither'];
const IMAGE_OPTIONS = ['include', 'resolution', 'width', 'height', ...PNG_ONLY, 'quality', 'progressive'];

/** A exportação do filme de um documento de telas é; exportar só a tela atual passaria por o documento inteiro. */
export const screensExportText = (id: number): string => `Document ${id} has screens: exporting it is not available yet.`;

function exportImage(world: McpWorld, env: McpFileEnv, args: Args): McpOutcome<McpFilePlan> {
  const path = checkPath(args.path as string, env, ['png', 'jpg', 'jpeg', 'svg', 'dxf'], '.png, .jpg, .jpeg, .svg or .dxf');
  if (!path.ok) return path;
  const ext = extensionOf(path.value);
  const format = ext === 'png' ? 'png' : ext === 'svg' ? 'svg' : ext === 'dxf' ? 'dxf' : 'jpeg';
  const found = resolveDocument(world, args);
  if (!found.ok) return found;
  const kind = screensKind(savedDoc(found.value.editor));
  if (kind === 'application') return failOutcome(screensExportText(found.value.id));
  if (kind === 'presentation') return exportSlideImage(args, found.value, path.value, format);
  if (args.slide !== undefined) return failOutcome(slidesProblem(savedDoc(found.value.editor), found.value.file.name)!);
  const target = resolveTarget(world, args, { frame: true });
  if (!target.ok) return target;
  const { entry, doc } = target.value;
  const source = exportSource(doc, target.value.symbolId, target.value.frame, target.value.scene);
  const overwrite = args.overwrite === true;
  if (format === 'dxf') {
    if (IMAGE_OPTIONS.some((n) => args[n] !== undefined)) return bad('dxf has no options');
    // O tamanho do arquivo é o da caixa do desenho em twips, em pixels do palco (1 px = 20 twips).
    const extents = dxfExportExtents(source);
    const request: ExportRequest = { format: 'dxf' };
    return okOutcome({ kind: 'image', document: entry.id, path: path.value, overwrite, doc, source, request, width: (extents.maxX - extents.minX) / 20, height: extents.height / 20, options: {} });
  }
  if (format === 'svg') {
    if (IMAGE_OPTIONS.some((n) => args[n] !== undefined)) return bad('svg has no options');
    const request: ExportRequest = { format: 'svg' };
    return okOutcome({ kind: 'image', document: entry.id, path: path.value, overwrite, doc, source, request, width: source.width, height: source.height, options: {} });
  }
  // Como a janela abre: as opções do último OK (de fábrica sem nenhum), o Filter do PNG sempre None.
  const remembered = format === 'png' ? { ...env.exportPrefs.png, filter: 'none' as const } : env.exportPrefs.jpeg;
  return rasterPlan(args, entry.id, path.value, overwrite, doc, source, format, remembered);
}

/**
 * O PNG ou JPEG de um slide, como a página o mostra: o palco inteiro, 72 dpi e 24 bit opaco, e não o que a janela lembra, porque a imagem é a da página. Sem `slide`, o atual,
 * no quadro atual (1 com um símbolo em edição); com ele, o quadro 1. Não troca o slide atual.
 */
function exportSlideImage(args: Args, entry: McpOpenDocument, path: string, format: 'png' | 'jpeg' | 'svg' | 'dxf'): McpOutcome<McpFilePlan> {
  const doc = savedDoc(entry.editor);
  const name = args.slide as string | undefined;
  if (args.scene !== undefined || args.symbol !== undefined) {
    return name === undefined ? bad('scene and symbol do not apply to a presentation. Use slide') : bad('slide cannot be combined with scene or symbol');
  }
  const found = name === undefined ? okOutcome(currentScreen(doc)!) : resolveSlide(doc, entry.file.name, name);
  if (!found.ok) return found;
  const screen = found.value;
  if (format === 'svg' || format === 'dxf') return failOutcome('A slide of a presentation can be exported as PNG or JPEG only.');
  if (args.include === 'minimum') return bad('a slide is always exported at full document size');
  const current = name === undefined && hostSymbol(entry.editor.symbolLevels) === null ? Math.max(0, entry.editor.stage.frame) + 1 : 1;
  const frame = typeof args.frame === 'number' ? args.frame : current;
  const count = Math.max(1, timelineFrameCount(screenTimeline(doc, screen.id)!));
  // O quadro pedido fora da timeline é erro; o playhead além do fim do slide atual vale como está (o desenho dá a volta).
  if (typeof args.frame === 'number' && (frame < 1 || frame > count)) return failOutcome(`Frame ${frame} is outside the timeline (1 to ${count}).`);
  const base = format === 'png' ? { ...FACTORY_PNG_OPTIONS, include: 'full' as const, colors: 'bit24' as const } : { ...FACTORY_JPEG_OPTIONS, include: 'full' as const };
  const made = rasterPlan(args, entry.id, path, args.overwrite === true, doc, slideSource(doc, screen.id, frame - 1)!, format, base);
  return made.ok && made.value.kind === 'image' ? okOutcome({ ...made.value, slide: { id: screen.id, name: screen.name, frame: frame - 1 } }) : made;
}

/** As opções de PNG e JPEG sobre `remembered`, o tamanho e o plano. */
function rasterPlan(args: Args, document: number, path: string, overwrite: boolean, doc: Doc, source: ExportSource, format: 'png' | 'jpeg', remembered: PngExportOptions | JpegExportOptions): McpOutcome<McpFilePlan> {
  const foreign = format === 'png' ? foreignOption(args, ['quality', 'progressive'], 'jpeg') : foreignOption(args, PNG_ONLY, 'png');
  if (!foreign.ok) return foreign;
  if (sizeGiven(args) > 1) return bad(MULTIPLE_SIZES);
  const areas = exportAreaSizes(source);
  const fields = chainFields(openExportFields(areas, remembered.resolution, remembered.include), args, areas, true);
  if (!fields.ok) return fields;
  const resolution = checkResolution(fields.value);
  if (!resolution.ok) return failOutcome(resolution.alert);
  const include = fields.value.include;
  let request: ExportRequest;
  let options: Record<string, unknown>;
  if (format === 'png') {
    const png: PngExportOptions = {
      ...(remembered as PngExportOptions),
      resolution: resolution.resolution,
      include,
      ...(args.colors !== undefined ? { colors: PNG_COLORS[args.colors as string]! } : {}),
      ...(args.filter !== undefined ? { filter: args.filter as PngExportOptions['filter'] } : {}),
      ...(args.interlaced !== undefined ? { interlaced: args.interlaced as boolean } : {}),
      ...(args.smooth !== undefined ? { smooth: args.smooth as boolean } : {}),
      ...(args.dither !== undefined ? { dither: args.dither as boolean } : {}),
    };
    request = { format: 'png', options: png };
    const colors = Object.entries(PNG_COLORS).find(([, v]) => v === png.colors)![0];
    options = { include: png.include, resolution: png.resolution, colors, filter: png.filter, interlaced: png.interlaced, smooth: png.smooth, dither: png.dither };
  } else {
    let quality = (remembered as JpegExportOptions).quality;
    if (args.quality !== undefined) {
      const q = checkQuality(String(args.quality));
      if (!q.ok) return failOutcome(q.alert);
      quality = q.quality;
    }
    const jpeg: JpegExportOptions = {
      ...(remembered as JpegExportOptions),
      resolution: resolution.resolution,
      include,
      quality,
      ...(args.progressive !== undefined ? { progressive: args.progressive as boolean } : {}),
    };
    request = { format: 'jpeg', options: jpeg };
    options = { include: jpeg.include, resolution: jpeg.resolution, quality: jpeg.quality, progressive: jpeg.progressive };
  }
  const plan = exportPlan(source, include, resolution.resolution);
  if (exportTooLarge(plan)) return failOutcome(EXPORT_ALERTS.tooLarge);
  return okOutcome({ kind: 'image', document, path, overwrite, doc, source, request, width: plan.width, height: plan.height, options });
}

const GIF_ONLY = ['resolution', 'colors', 'interlace', 'transparent', 'smooth', 'dither', 'animation'];
const VIDEO_ONLY = ['quality', 'sound'];
const MOVIE_OPTIONS = ['width', 'height', ...VIDEO_ONLY, ...GIF_ONLY];
const VIDEO_NAMES: Readonly<Record<VideoFormat, string>> = { mp4: 'MP4', webm: 'WebM' };

/** "WebM, GIF or SWF". */
const orList = (names: readonly string[]): string => (names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`);

/** O erro do vídeo que este computador não codifica, com o que ele codifica ("Use WebM, GIF or SWF."); também da exportação pela linha de comando. */
export function videoUnavailableText(format: VideoFormat, available: readonly VideoFormat[], slides = false): string {
  // Uma apresentação não tem SWF a oferecer.
  const others = [...(['mp4', 'webm'] as const).filter((f) => f !== format && available.includes(f)).map((f) => VIDEO_NAMES[f]), 'GIF', ...(slides ? [] : ['SWF'])];
  return `This computer cannot encode ${VIDEO_NAMES[format]} video. Use ${orList(others)}.`;
}

function gifColorsOf(v: unknown): GifColors | null {
  const found = GIF_COLORS_LIST.find((c) => c.value === v);
  return found ? found.value : null;
}

function exportMovie(world: McpWorld, env: McpFileEnv, args: Args): McpOutcome<McpFilePlan> {
  const path = checkPath(args.path as string, env, ['swf', 'gif', 'mp4', 'webm'], '.swf, .gif, .mp4 or .webm');
  if (!path.ok) return path;
  const format = extensionOf(path.value) as 'swf' | 'gif' | VideoFormat;
  const found = resolveDocument(world, args);
  if (!found.ok) return found;
  const entry = found.value;
  const doc = savedDoc(entry.editor);
  const kind = screensKind(doc);
  if (kind === 'application') return failOutcome(screensExportText(entry.id));
  const presentation = kind === 'presentation';
  if (!presentation && args.secondsPerSlide !== undefined) return bad('secondsPerSlide is only for a presentation');
  if (presentation && format === 'swf') return failOutcome("A presentation can't be exported as SWF. Use export_html for a page with all the slides, or a .mp4, .webm or .gif path.");
  const overwrite = args.overwrite === true;
  if (format === 'mp4' || format === 'webm') {
    if (!env.videoFormats.includes(format)) return failOutcome(videoUnavailableText(format, env.videoFormats, presentation));
  }
  let slides: SlideMovie | null = null;
  if (presentation) {
    let seconds = proposedSlideSeconds(env.exportPrefs, doc.frameRate);
    if (args.secondsPerSlide !== undefined) {
      const checked = checkSlideSeconds(String(args.secondsPerSlide), doc.frameRate);
      if (!checked.ok) return failOutcome(checked.alert);
      seconds = checked.seconds;
    }
    slides = slideMovieOf(doc, seconds);
  }
  const slideSeconds = slides ? { slideSeconds: slides.seconds } : {};
  const done = (request: McpMovieRequest, width: number, height: number, frames: number, options: Record<string, unknown>): McpOutcome<McpFilePlan> =>
    okOutcome({
      kind: 'movie',
      document: entry.id,
      path: path.value,
      overwrite,
      doc,
      request,
      width,
      height,
      frames,
      options: slides ? { ...options, secondsPerSlide: slides.seconds } : options,
      ...(slides ? { slides: slides.plan.stops.length, duration: slides.plan.stops.length * slides.seconds } : {}),
    });
  if (format === 'swf') {
    if (MOVIE_OPTIONS.some((n) => args[n] !== undefined)) return bad("swf has no options (it uses the document's Publish Settings)");
    return done({ format: 'swf' }, doc.width, doc.height, sceneLengths(doc).reduce((a, b) => a + b, 0), {});
  }
  if (format === 'gif') {
    const foreign = foreignOption(args, VIDEO_ONLY, 'mp4 and webm');
    if (!foreign.ok) return foreign;
    if (sizeGiven(args) > 1) return bad(MULTIPLE_SIZES);
    const remembered = env.exportPrefs.gif;
    const areas = gifAreas(doc);
    const fields = chainFields(openExportFields(areas, remembered.resolution, 'full'), args, areas, false);
    if (!fields.ok) return fields;
    const resolution = checkResolution(fields.value);
    if (!resolution.ok) return failOutcome(resolution.alert);
    let colors = remembered.colors;
    if (args.colors !== undefined) {
      const chosen = gifColorsOf(args.colors);
      if (chosen === null) return bad('colors must be 4, 8, 16, 32, 64, 128, 256 or "standard"');
      colors = chosen;
    }
    let animation = remembered.animation;
    if (args.animation !== undefined) {
      const a = checkAnimation(String(args.animation));
      if (!a.ok) return failOutcome(a.alert);
      animation = a.animation;
    }
    const options: GifExportOptions = {
      ...remembered,
      resolution: resolution.resolution,
      colors,
      animation,
      ...(args.interlace !== undefined ? { interlace: args.interlace as boolean } : {}),
      ...(args.transparent !== undefined ? { transparent: args.transparent as boolean } : {}),
      ...(args.smooth !== undefined ? { smooth: args.smooth as boolean } : {}),
      ...(args.dither !== undefined ? { dither: args.dither as boolean } : {}),
    };
    const movie = gifMovieOf(doc, options, slides);
    if (exportTooLarge(movie.plan)) return failOutcome(EXPORT_ALERTS.tooLarge);
    return done({ format: 'gif', options, ...slideSeconds }, movie.width, movie.height, movie.frameCount, { ...options });
  }
  const foreign = foreignOption(args, GIF_ONLY, 'gif');
  if (!foreign.ok) return foreign;
  let f = openVideoFields(env.exportPrefs.video, doc);
  if (args.width !== undefined && args.height !== undefined) {
    f = setMaintainAspect(f, false, doc);
    f = typeVideoHeight(typeVideoWidth(f, String(args.width), doc), String(args.height), doc);
  } else if (args.width !== undefined) f = typeVideoWidth(f, String(args.width), doc);
  else if (args.height !== undefined) f = typeVideoHeight(f, String(args.height), doc);
  if (args.quality !== undefined) f = typeVideoQuality(f, String(args.quality));
  const checked = checkVideoFields(f, format);
  if (!checked.ok) return failOutcome(checked.alert);
  // Sem janela nem cena à vista, a proposta conta os sons de todas as cenas: ninguém recebe um vídeo mudo sem saber.
  const sound = args.sound === undefined ? proposedVideoSound(doc, null) : VIDEO_SOUND_LIST.find((i) => i.value === args.sound)?.value;
  if (sound === undefined) return bad('sound must be "disable", "mono" or "stereo"');
  const movie = videoMovieOf(doc, format, checked.size, checked.quality, slides);
  return done({ format, size: checked.size, quality: checked.quality, sound, ...slideSeconds }, movie.width, movie.height, movie.frameCount, { width: checked.size.width, height: checked.size.height, quality: checked.quality, sound });
}

/** O caminho .html ou .htm, o título (padrão: o nome do arquivo sem a extensão), o Fit to window e o Include sound (padrão: os da janela). Sem opções de imagem: a página é do filme todo. */
function exportHtml(world: McpWorld, env: McpFileEnv, args: Args): McpOutcome<McpFilePlan> {
  const path = checkPath(args.path as string, env, ['html', 'htm'], '.html or .htm');
  if (!path.ok) return path;
  const found = resolveDocument(world, args);
  if (!found.ok) return found;
  const entry = found.value;
  const doc = savedDoc(entry.editor);
  if (!htmlCanvasExportable(doc)) return failOutcome(screensExportText(entry.id));
  const options: HtmlExportOptions = {
    title: typeof args.title === 'string' ? args.title : htmlTitleOf(path.value),
    fitToWindow: typeof args.fitToWindow === 'boolean' ? args.fitToWindow : env.exportPrefs.html.fitToWindow,
    slideNumber: env.slideNumber,
    includeSound: typeof args.includeSound === 'boolean' ? args.includeSound : env.exportPrefs.html.includeSound,
  };
  const show = slideShowPlan(doc);
  const frames = show ? slideShowFrames(doc, show) : sceneLengths(doc).reduce((a, b) => a + b, 0);
  return okOutcome({ kind: 'html', document: entry.id, path: path.value, overwrite: args.overwrite === true, doc, options, width: doc.width, height: doc.height, frames, ...(show ? { slides: show.stops.length } : {}) });
}

/**
 * Uma ferramenta de arquivo. null = `name` não é de arquivo. Ordem: argumentos (checkToolArguments) → env.busy 'modal'/'drag'/'textEdit' (MCP_BUSY_TEXT; o 'modal'
 * da janela de progresso, env.exporting, deixa passar as duas exportações: elas esperam a vez na fila) →
 * env.fileBusy (MCP_FILE_BUSY_TEXT; só new, open e save: exportar não mexe nas abas nem nos arquivos dos documentos) → path (isAbsolutePath, extensão) →
 * documento (resolveDocument/resolveTarget: qualquer aberto) → opções. Nunca muta nada; nenhum plano carrega StepAction (nada aqui é passo de Desfazer).
 */
export function runFileTool(world: McpWorld, env: McpFileEnv, name: string, args: Args): McpOutcome<McpFilePlan> | null {
  if (!isFileTool(name)) return null;
  const def = MCP_FILE_TOOLS.find((t) => t.name === name)!;
  const invalid = checkToolArguments(def, args);
  if (invalid !== null) return failOutcome(invalid);
  const isExport = name === 'export_image' || name === 'export_movie' || name === 'export_html';
  if (env.busy && env.busy !== 'playing' && !(env.busy === 'modal' && env.exporting && isExport)) return failOutcome(MCP_BUSY_TEXT[env.busy]);
  if (env.fileBusy && (name === 'new_document' || name === 'open_document' || name === 'save_document' || name === 'close_document')) return failOutcome(MCP_FILE_BUSY_TEXT);
  switch (name) {
    case 'new_document':
      return newDocument(args);
    case 'open_document':
      return openDocument(world, env, args);
    case 'save_document':
      return saveDocument(world, env, args);
    case 'close_document':
      return closeDocumentPlan(world, args);
    case 'export_image':
      return exportImage(world, env, args);
    case 'export_movie':
      return exportMovie(world, env, args);
    case 'export_html':
      return exportHtml(world, env, args);
  }
}

// ---- Gravação que falhou ----

/** O que a gravação conferida devolve quando falha (o main classifica o errno por writeFailureCode). */
export type McpWriteFailureCode = 'relative' | 'noFolder' | 'isFolder' | 'exists' | 'denied' | 'other';

/** ENOENT/ENOTDIR → noFolder; EISDIR → isFolder; EEXIST → exists; EACCES/EPERM/EROFS → denied; outro → other. */
export function writeFailureCode(errno: string | undefined): McpWriteFailureCode {
  switch (errno) {
    case 'ENOENT':
    case 'ENOTDIR':
      return 'noFolder';
    case 'EISDIR':
      return 'isFolder';
    case 'EEXIST':
      return 'exists';
    case 'EACCES':
    case 'EPERM':
    case 'EROFS':
      return 'denied';
    default:
      return 'other';
  }
}

/** A pasta do caminho para a mensagem: a raiz fica com a barra ("/", "C:\"). */
function folderText(path: string): string {
  const cut = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'));
  if (cut < 0) return path;
  if (cut === 0 || path[cut - 1] === ':') return path.slice(0, cut + 1);
  return path.slice(0, cut);
}

/**
 * O erro em inglês: exists → `File "<path>" already exists. Pass overwrite: true to replace it.`; noFolder → `Folder "<pasta>" does not exist.`; isFolder →
 * `"<path>" is a folder.`; denied → `Flush has no permission to write "<path>".`; relative → `Invalid arguments: path must be absolute.`; other → a frase da
 * interface: `Could not save "<nome>". <message>` (verb 'save') / `Could not export "<nome>". <message>` (verb 'export').
 */
export function writeFailureText(path: string, verb: 'save' | 'export', failure: { readonly code: McpWriteFailureCode; readonly message: string }): string {
  switch (failure.code) {
    case 'exists':
      return `File "${path}" already exists. Pass overwrite: true to replace it.`;
    case 'noFolder':
      return `Folder "${folderText(path)}" does not exist.`;
    case 'isFolder':
      return `"${path}" is a folder.`;
    case 'denied':
      return `${APP_NAME} has no permission to write "${path}".`;
    case 'relative':
      return 'Invalid arguments: path must be absolute.';
    case 'other':
      return `Could not ${verb} "${fileNameOf(path)}". ${failure.message}`;
  }
}

// ---- Resultado ----

/** O que o renderer conta depois de agir (o documento aberto ou gravado, o aviso do .fla, as fontes que faltam, os bytes gravados). */
export interface McpFileDone {
  readonly document?: number;
  readonly file?: DocumentFile;
  readonly omitted?: OmittedNotice | null;
  readonly missingFonts?: readonly string[];
  readonly bytes?: number;
  /** As linhas que a Export HTML Canvas soma ao Output e os quadros que a página guardou. */
  readonly output?: readonly string[];
  readonly storedFrames?: number;
}

/**
 * O resultado MCP: erro → isError com a mensagem. ok, por plano:
 *  new   → { document, name, width, height, frameRate, backgroundColor, front: true }
 *  open  → { document, name, path: documentPathOf(file), alreadyOpen, modified, omitted: { text, groups } | null, missingFonts }
 *  save  → { document, name, path, modified: false }
 *  close → { document, name, discarded, front, noDocument } (front: null sem documento)
 *  image → { document, path, format, width, height, options, bytes } e, numa apresentação, slide (o nome)
 *  movie → { document, path, format, width, height, frames, options, bytes } e, numa apresentação, slides (as paradas) e duration (segundos)
 *  html  → { document, path, format: 'html', width, height, frames, storedFrames, title, fitToWindow, includeSound, bytes, output } e, numa apresentação, slides (as paradas)
 * O texto é o JSON do structuredContent.
 */
export function fileDoneResult(plan: McpFilePlan, done: McpOutcome<McpFileDone>, after: McpWorld): McpToolResult {
  if (!done.ok) return { content: [{ type: 'text', text: done.message }], isError: true };
  const d = done.value;
  const entryOf = (id: number | undefined) => (id === undefined ? undefined : after.documents.find((x) => x.id === id));
  let structured: Record<string, unknown>;
  switch (plan.kind) {
    case 'new': {
      const entry = entryOf(d.document);
      const doc = entry ? savedDoc(entry.editor) : null;
      structured = {
        document: d.document ?? null,
        name: entry?.file.name ?? null,
        width: doc?.width ?? null,
        height: doc?.height ?? null,
        frameRate: doc?.frameRate ?? null,
        backgroundColor: doc?.backgroundColor ?? null,
        front: true,
        ...(plan.request.kind === 'presentation' && doc?.screens
          ? { type: 'presentation', slides: doc.screens.screens.map((s) => s.name), currentSlide: currentScreen(doc)!.name }
          : {}),
      };
      break;
    }
    case 'open': {
      const file = entryOf(d.document)?.file ?? d.file;
      structured = {
        document: d.document ?? null,
        name: file?.name ?? null,
        path: file ? documentPathOf(file) : plan.path,
        alreadyOpen: plan.alreadyOpen !== null,
        modified: file?.dirty ?? false,
        omitted: d.omitted ? { text: d.omitted.text, groups: d.omitted.groups } : null,
        missingFonts: d.missingFonts ?? [],
      };
      break;
    }
    case 'save':
      // O nome é o do arquivo gravado (markSaved): o mundo de depois pode ainda não ter renderizado o novo.
      structured = { document: plan.document, name: fileNameOf(plan.path), path: plan.path, modified: false, ...(plan.format === 'fla' ? { omitted: d.omitted ? { text: d.omitted.text, groups: d.omitted.groups } : null } : {}) };
      break;
    case 'close':
      structured = { document: plan.document, name: plan.name, discarded: plan.dirty && plan.discard, front: after.front, noDocument: after.documents.length === 0 };
      break;
    case 'image':
      structured = { document: plan.document, path: plan.path, format: plan.request.format, width: plan.width, height: plan.height, options: plan.options, ...(plan.slide ? { slide: plan.slide.name } : {}), bytes: d.bytes ?? 0 };
      break;
    case 'movie':
      structured = {
        document: plan.document,
        path: plan.path,
        format: plan.request.format,
        width: plan.width,
        height: plan.height,
        frames: plan.frames,
        ...(plan.slides !== undefined ? { slides: plan.slides, duration: plan.duration } : {}),
        options: plan.options,
        bytes: d.bytes ?? 0,
        // As linhas do Output (o vídeo que saiu sem som, a hachura, os sons trocados).
        ...(d.output ? { output: d.output } : {}),
      };
      break;
    case 'html':
      structured = {
        document: plan.document,
        path: plan.path,
        format: 'html',
        width: plan.width,
        height: plan.height,
        frames: plan.frames,
        storedFrames: d.storedFrames ?? 0,
        title: plan.options.title,
        fitToWindow: plan.options.fitToWindow,
        includeSound: plan.options.includeSound,
        ...(plan.slides !== undefined ? { slides: plan.slides } : {}),
        bytes: d.bytes ?? 0,
        output: d.output ?? [],
      };
      break;
  }
  return { content: [{ type: 'text', text: JSON.stringify(structured) }], structuredContent: structured };
}
