// File > Import: o que vira item da Library (nome, tamanho, compressão), onde a instância cai no palco, a sequência numerada, o GIF animado (o .svg,
// lido pelo core sem o Chromium, entra como um grupo de Drawing Objects no palco ou como um Graphic na Library; o .dxf, também lido pelo core, entra como um grupo de
// traços e textos no palco ou como um Graphic na Library),
// o nome repetido, o que habilita o Import to Stage e o plano inteiro de uma importação. O renderer só lê o arquivo, decodifica pelo Chromium
// e entrega pixels; a regra é toda daqui. Como o original. Código puro e imutável: nenhuma
// função muda o que recebe; `null` quer dizer "nada muda, sem passo de Desfazer".
import { translation } from './affine';
import { bitmapElement, jpegSize, nextMediaId } from './bitmap';
import { blankKeyframe, createLayer, frameContentAt, keyframeAt, layerFrameCount, setFrameContent, type BitmapData, type BitmapItem, type Doc, type FrameElement, type GroupElement, type MediaItem, type SoundItem, type SymbolItem, type Timeline } from './document';
import { convertToKeyframes, extendTo, rebuild, selectionOfEntries, slotsOf, withLayers } from './frames';
import type { Point } from './geometry';
import { groupBounds, groupsOnly, placeFrameSelection, translateGroup } from './group';
import { isFolder } from './layers';
import { libraryFoldersOf, suggestedCopyName } from './library';
import { commitStageSelection } from './multiLayer';
import type { RgbaImage } from './png';
import type { PlacedSelection } from './selection';
import type { BitmapSource } from './bitmapProperties';
import { mp3Info, type SoundData } from './soundImport';
import type { SoundSource } from './soundProperties';
import { pasteOffset, pasteTargetOk, type LibraryConflictChoice } from './stageClipboard';
import { dxfOutputLines, DXF_MAX_BYTES, mergeDxfNotes, type DxfRead } from './dxf/dxfImport';
import { dxfPlaced, dxfStageOffset, dxfSymbols, dxfTextNotes, type DxfPlaced } from './dxf/dxfPlacement';
import { libraryOf, resolveInstances } from './symbol';
import { svgOutputLines, type SvgDrawing, type SvgRead } from './svg/svgImport';
import { svgPlacement, symbolAllocator, type SvgPlacement } from './svg/svgPlacement';
import { placeSvgTexts } from './svg/svgTextPlacement';
import type { FontEnvironment } from './text/fonts';

export type ImageFormat = 'png' | 'jpeg' | 'gif' | 'bmp';

/** o primeiro é o proposto. */
export const IMPORT_FILTERS: readonly { readonly name: string; readonly extensions: readonly string[] }[] = [
  // O .svg entra nas duas listas de tudo, sem item próprio (a lista do Flush tem de ser subsequência da do original, que não tem SVG).
  { name: 'All Formats', extensions: ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'dib', 'svg', 'dxf', 'wav', 'mp3'] },
  { name: 'All Image Formats', extensions: ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'dib', 'svg', 'dxf'] },
  { name: 'All Sound Formats', extensions: ['wav', 'mp3'] },
  { name: 'PNG File (*.png)', extensions: ['png'] },
  { name: 'AutoCAD DXF (*.dxf)', extensions: ['dxf'] },
  { name: 'Bitmap (*.bmp,*.dib)', extensions: ['bmp', 'dib'] },
  { name: 'GIF Image (*.gif)', extensions: ['gif'] },
  { name: 'JPEG Image (*.jpg)', extensions: ['jpg', 'jpeg'] },
  { name: 'WAV Sound (*.wav)', extensions: ['wav'] },
  { name: 'MP3 Sound (*.mp3)', extensions: ['mp3'] },
  { name: 'All Files (*.*)', extensions: ['*'] },
];
/** O título da janela de arquivo de cada comando. */
export const IMPORT_DIALOG_TITLES: Readonly<Record<'stage' | 'library', 'Import' | 'Import to Library'>> = { stage: 'Import', library: 'Import to Library' };

/** Os avisos do original (só OK). */
export const IMPORT_UNKNOWN_ERROR = 'The import stopped because of an unknown error.';
export const IMPORT_READ_PROBLEMS = 'Some files could not be read and were left out of the import.';
/** O texto do Resolve Library Conflict do Import. */
export const IMPORT_CONFLICT_TEXT = 'Some imported items already exist in the Library:';
export const IMPORT_SEQUENCE_QUESTION = 'This file looks like one image of a numbered sequence. Import the whole sequence?';

/**
 * O original não tem aviso de imagem grande e trava em 10000×10000; o Flush aceita até 10000×10000 pixels de área (400 MB de
 * RGBA) e recusa acima disso com a mensagem de erro desconhecido, antes de decodificar. 3000×3000, 9000×100,
 * 40000×4 e 10000×10000 cabem (diferença aceita do original).
 */
export const MAX_IMPORT_PIXELS = 100_000_000;

export type ImportClass =
  | { readonly kind: 'image'; readonly format: ImageFormat; readonly width: number; readonly height: number }
  | { readonly kind: 'sound'; readonly format: 'wav' | 'mp3' }
  /** Pela extensão .svg, antes de olhar o conteúdo (o arquivo malformado é pulado com a linha do Output, não cancela a importação). */
  | { readonly kind: 'svg' }
  /** Pela extensão .dxf, antes de olhar o conteúdo (o arquivo ilegível é pulado com o aviso, não cancela a importação). */
  | { readonly kind: 'dxf' }
  /** Extensão fora da lista: IMPORT_READ_PROBLEMS, o arquivo é pulado. */
  | { readonly kind: 'unsupported' }
  /** Cabeçalho inválido, 0 bytes ou pixels demais: IMPORT_UNKNOWN_ERROR, cancela tudo. */
  | { readonly kind: 'unreadable' };

const ACCEPTED = new Set(IMPORT_FILTERS[0]!.extensions);
const extensionOf = (name: string): string => {
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot + 1).toLowerCase();
};
const startsWith = (b: Uint8Array, text: string, at = 0): boolean => b.length >= at + text.length && [...text].every((c, i) => b[at + i] === c.charCodeAt(0));

/** Largura e altura de um BMP (BITMAPCOREHEADER ou BITMAPINFOHEADER e seguintes; a altura de baixo para cima vem negativa). */
function bmpSize(b: Uint8Array): { width: number; height: number } | null {
  if (b.length < 26 || !startsWith(b, 'BM')) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const header = v.getUint32(14, true);
  if (header === 12) return { width: v.getUint16(18, true), height: v.getUint16(20, true) };
  if (header < 40 || b.length < 26) return null;
  return { width: Math.abs(v.getInt32(18, true)), height: Math.abs(v.getInt32(22, true)) };
}

/** Pela extensão (aceita ou não; o .svg e o .dxf ficam por aqui) e depois pelo conteúdo: assinatura PNG (IHDR), JPEG (jpegSize), GIF (tela lógica), BMP, RIFF/WAVE e MP3. */
export function classifyImportFile(name: string, bytes: Uint8Array): ImportClass {
  if (!ACCEPTED.has(extensionOf(name))) return { kind: 'unsupported' };
  if (extensionOf(name) === 'svg') return { kind: 'svg' };
  if (extensionOf(name) === 'dxf') return { kind: 'dxf' };
  if (bytes.length === 0) return { kind: 'unreadable' };
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let image: { format: ImageFormat; width: number; height: number } | null = null;
  if (bytes.length >= 24 && bytes[0] === 0x89 && startsWith(bytes, 'PNG', 1) && startsWith(bytes, 'IHDR', 12)) image = { format: 'png', width: v.getUint32(16), height: v.getUint32(20) };
  else if (jpegSize(bytes)) image = { format: 'jpeg', ...jpegSize(bytes)! };
  else if (bytes.length >= 10 && (startsWith(bytes, 'GIF87a') || startsWith(bytes, 'GIF89a'))) image = { format: 'gif', width: v.getUint16(6, true), height: v.getUint16(8, true) };
  else if (bmpSize(bytes)) image = { format: 'bmp', ...bmpSize(bytes)! };
  if (image) {
    if (image.width < 1 || image.height < 1 || image.width * image.height > MAX_IMPORT_PIXELS) return { kind: 'unreadable' };
    return { kind: 'image', ...image };
  }
  if (startsWith(bytes, 'RIFF') && startsWith(bytes, 'WAVE', 8)) return { kind: 'sound', format: 'wav' };
  if (mp3Info(bytes)) return { kind: 'sound', format: 'mp3' };
  return { kind: 'unreadable' };
}

// ---- Pixels e compressão ----

/** RGBA sem pré-multiplicar → A,R,G,B pré-multiplicado (round(c·a/255)), como BitmapData.lossless guarda antes do zlib; hasAlpha = algum a < 255. */
export function rgbaToLossless(image: RgbaImage): { readonly raw: Uint8Array; readonly hasAlpha: boolean } {
  const n = image.width * image.height;
  const raw = new Uint8Array(n * 4);
  let hasAlpha = false;
  for (let i = 0; i < n; i++) {
    const a = image.data[i * 4 + 3]!;
    if (a < 255) hasAlpha = true;
    raw[i * 4] = a;
    for (let c = 0; c < 3; c++) raw[i * 4 + 1 + c] = a === 255 ? image.data[i * 4 + c]! : Math.round((image.data[i * 4 + c]! * a) / 255);
  }
  return { raw, hasAlpha };
}

/**
 * JPEG e BMP → Photo; GIF → Lossless; PNG → Photo quando o bitmap sem perda comprimido passa de 1 byte por pixel e a imagem tem 1024 pixels ou
 * mais, senão Lossless (regra não isolada que bate com os 24 PNG de 8 bits conferidos: diferença aceita do original).
 */
export function importCompression(format: ImageFormat, width: number, height: number, zlibLength: number): 'photo' | 'lossless' {
  if (format === 'jpeg' || format === 'bmp') return 'photo';
  if (format === 'gif') return 'lossless';
  const pixels = width * height;
  return zlibLength > pixels && pixels >= 1024 ? 'photo' : 'lossless';
}

// ---- GIF animado ----

/** Pula os sub-blocos que começam em `at` até o terminador; devolve o índice depois dele. */
function skipSubBlocks(b: Uint8Array, at: number): number {
  while (at < b.length && b[at] !== 0) at += b[at]! + 1;
  return at + 1;
}

/** Centésimos de cada quadro do GIF (Graphic Control Extension; ausente = 0); [] se não é GIF. Um item só = GIF comum. */
export function gifFrameDelays(bytes: Uint8Array): number[] {
  if (!startsWith(bytes, 'GIF87a') && !startsWith(bytes, 'GIF89a')) return [];
  if (bytes.length < 13) return [];
  let at = 13;
  if (bytes[10]! & 0x80) at += 3 * (2 << (bytes[10]! & 7));
  const delays: number[] = [];
  let pending = 0;
  while (at < bytes.length) {
    const block = bytes[at]!;
    if (block === 0x21) {
      if (bytes[at + 1] === 0xf9 && bytes[at + 2]! >= 4) pending = bytes[at + 4]! | (bytes[at + 5]! << 8);
      at = skipSubBlocks(bytes, at + 2);
    } else if (block === 0x2c) {
      const flags = bytes[at + 9]!;
      at += 10;
      if (flags & 0x80) at += 3 * (2 << (flags & 7));
      at = skipSubBlocks(bytes, at + 1);
      delays.push(pending);
      pending = 0;
    } else break;
  }
  return delays;
}

/** Quadros do original de cada quadro do GIF: max(1, round(cs·fps/100)); 20 cs a 24 fps = 5 (não isolado: diferença aceita 7). */
export const gifRunLengths = (delays: readonly number[], fps: number): number[] => delays.map((cs) => Math.max(1, Math.round((cs * fps) / 100)));

// ---- Arquivos e sequência ----

/** O nome do arquivo de um caminho (separador / ou \). */
export const fileNameOf = (path: string): string => path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);

/** Compara nomes sem maiúsculas, os números como números (img2 antes de img10). */
function compareNatural(a: string, b: string): number {
  const pa = a.toLowerCase().match(/\d+|\D+/g) ?? [];
  const pb = b.toLowerCase().match(/\d+|\D+/g) ?? [];
  for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
    const x = pa[i]!;
    const y = pb[i]!;
    if (x === y) continue;
    if (/^\d/.test(x) && /^\d/.test(y)) {
      const d = Number(x) - Number(y);
      if (d !== 0) return d;
      return x.length - y.length;
    }
    return x < y ? -1 : 1;
  }
  return pa.length - pb.length;
}

/** A ordem da importação: o nome do arquivo sem maiúsculas, números como números (a lista da janela do original, ordenada por nome). */
export function sortImportPaths(paths: readonly string[]): string[] {
  return [...paths].sort((a, b) => compareNatural(fileNameOf(a), fileNameOf(b)) || (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * A sequência que começa em `chosen` (só nomes, sem pasta) entre `siblings`: o número do escolhido e os seguintes sem buraco, o mesmo prefixo, a
 * mesma extensão sem maiúsculas e o mesmo número de algarismos; pelo menos um seguinte. null = não é sequência (diferença aceita do original).
 */
export function sequenceOf(chosen: string, siblings: readonly string[]): string[] | null {
  const m = /^(.*?)(\d+)(\.[^.]*)$/.exec(chosen);
  if (!m) return null;
  const [, prefix, digits, ext] = m as unknown as [string, string, string, string];
  const out = [chosen];
  for (let n = Number(digits) + 1; ; n++) {
    const text = String(n).padStart(digits.length, '0');
    if (text.length !== digits.length) break;
    const next = siblings.find((s) => s.startsWith(prefix) && s.slice(prefix.length, prefix.length + digits.length) === text && s.slice(prefix.length + digits.length).toLowerCase() === ext.toLowerCase() && s.length === prefix.length + digits.length + ext.length);
    if (!next) break;
    out.push(next);
  }
  return out.length > 1 ? out : null;
}

/** A camada `layer` da timeline da vista está travada ou escondida (o soltar importa sem seleção e o cursor é o de copiar). Pasta e camada que não existe: não. */
export function dropLayerBlocked(view: Doc, layer: number): boolean {
  const l = view.timelines[0]!.layers[layer];
  return !!l && !isFolder(l) && (l.locked || !l.visible);
}

/** Import to Stage habilita: parado, camada atual comum (não pasta), visível, destravada, com keyframe no quadro e fora do meio de um tween (pasteTargetOk). */
export const importToStageEnabled = (view: Doc, layer: number, frame: number, playing: boolean): boolean => !playing && pasteTargetOk(view, layer, frame);

// ---- A pasta lembrada ----

/** `userData/import.json`: a última pasta de onde se importou, a mesma para as duas janelas e lembrada entre sessões. */
export const serializeImportDir = (dir: string): string => JSON.stringify({ version: 1, dir });
/** A pasta gravada; null se o texto é inválido, de outra versão ou sem pasta. */
export function parseImportDir(text: string): string | null {
  try {
    const o = JSON.parse(text) as { version?: unknown; dir?: unknown } | null;
    return o && o.version === 1 && typeof o.dir === 'string' && o.dir !== '' ? o.dir : null;
  } catch {
    return null;
  }
}

// ---- O plano ----

/** O que o renderer entrega depois de ler e decodificar. */
export interface ImportedFrame {
  readonly width: number;
  readonly height: number;
  /** JPEG: os bytes do arquivo; os outros: rgbaToLossless + zlib. */
  readonly data: BitmapData;
}
export type ImportedFile =
  | {
      readonly kind: 'image';
      readonly name: string;
      readonly path: string;
      readonly modified?: number;
      readonly format: ImageFormat;
      /** Um por quadro (só o GIF animado tem mais de um, compostos pelo decodificador). */
      readonly frames: readonly ImportedFrame[];
      /** gifFrameDelays, do mesmo comprimento de frames; ausente fora do GIF. */
      readonly delays?: readonly number[];
    }
  | { readonly kind: 'sound'; readonly name: string; readonly path: string; readonly modified?: number; readonly sound: SoundData }
  /** O que a leitura do SVG deu (itens do arquivo e Graphics novos); sem item nem Graphic (SVG sem nada para desenhar), o arquivo não entra. `path` vazio = o texto do MCP. */
  | { readonly kind: 'svg'; readonly name: string; readonly path: string; readonly modified?: number; readonly drawing: SvgDrawing }
  /** O que o .dxf deu, com os textos já postos: o grupo do arquivo e os Graphics dos blocos (ainda por montar); null = nada desenhado (o planImport o descarta, sem passo). `path` vazio = o texto do MCP. */
  | { readonly kind: 'dxf'; readonly name: string; readonly path: string; readonly modified?: number; readonly placed: DxfPlaced | null };

/**
 * O .svg já lido (`readSvgBytes`): o arquivo e as linhas do Output (`"<nome>: …"`: erro de leitura, o que não foi lido e "Nothing to draw."). `file` null = o arquivo foi pulado
 * (XML malformado, raiz que não é svg, grande demais): o aviso do original para o arquivo que não deu para ler. Sem nada desenhado, `file` vem com o desenho vazio e o `planImport` o
 * descarta (sem aviso modal e, se era o único, sem passo). os `text` são colocados aqui (`placeSvgTexts`), com o ambiente de fontes que o renderer carregou antes (as faces que
 * `svgTextFaces` pede), e as notas da colocação entram nas linhas do Output depois das da leitura.
 */
export function svgImportedFile(name: string, path: string, modified: number | undefined, read: SvgRead, fonts: FontEnvironment): { readonly file: Extract<ImportedFile, { kind: 'svg' }> | null; readonly output: readonly string[] } {
  if (!read.ok) return { file: null, output: svgOutputLines(name, read) };
  const drawing = placeSvgTexts(read.drawing, fonts);
  return { file: { kind: 'svg', name, path, ...(modified !== undefined ? { modified } : {}), drawing }, output: svgOutputLines(name, { ok: true, drawing }) };
}

/**
 * O .dxf já lido (`readDxfBytes`): o arquivo e as linhas do Output (a das extensões inválidas ou "Nothing to draw."). `file` null = o arquivo foi pulado (ilegível, grande demais): o aviso
 * do original para o arquivo que não deu para ler. Os textos são postos aqui, com o ambiente de fontes que o renderer carregou antes (as faces que `dxfTextFaces` pede); as notas da colocação (fonte
 * que falta, texto fora do alcance, os dos Graphics dos blocos também) somam às da leitura antes das linhas do Output, e o arquivo cujos textos nenhum entrou conta como nada desenhado.
 */
export function dxfImportedFile(name: string, path: string, modified: number | undefined, read: DxfRead, fonts: FontEnvironment): { readonly file: Extract<ImportedFile, { kind: 'dxf' }> | null; readonly output: readonly string[] } {
  if (!read.ok) return { file: null, output: [] };
  const placed = dxfPlaced(read.drawing, fonts);
  const drawing = { ...read.drawing, texts: placed ? read.drawing.texts : [], items: placed ? read.drawing.items : [], notes: mergeDxfNotes([read.drawing.notes, dxfTextNotes(read.drawing, fonts)]) };
  return { file: { kind: 'dxf', name, path, ...(modified !== undefined ? { modified } : {}), placed }, output: dxfOutputLines(name, drawing) };
}

/** O teto de bytes que o main confere antes de ler o arquivo: DXF_MAX_BYTES para `.dxf`, undefined para os outros. */
export const importReadLimit = (name: string): number | undefined => (extensionOf(name) === 'dxf' ? DXF_MAX_BYTES : undefined);

export interface ImportState {
  /** O documento das ferramentas (o focado na edição no lugar, a vista na edição de símbolo), como StageClipboardState. */
  readonly view: Doc;
  readonly selection: PlacedSelection | null;
  /** stageLayer(scope, layers.current) e o quadro atual. */
  readonly layer: number;
  readonly frame: number;
  /** Na edição no lugar de um grupo: o GIF só entra com o primeiro quadro e a sequência não é perguntada. */
  readonly inScope: boolean;
}
export interface ImportOptions {
  readonly target: 'stage' | 'library';
  /** StageApi.viewCenter (coordenadas da vista); null → só PNG e som entram no palco (os outros não têm onde cair: plano null). */
  readonly center: Point | null;
  /** O renderer já trocou `files` pela sequência (Yes): um keyframe por arquivo. */
  readonly sequence: boolean;
  /** Resposta do Resolve Library Conflict; ausente com conflito → plano 'conflict'. */
  readonly choice?: LibraryConflictChoice;
  /** Segundos desde 1970 para o `modified` dos símbolos novos. */
  readonly now: number;
  /** Quadros por segundo do documento (a duração dos quadros do GIF animado); ausente = 24. */
  readonly fps?: number;
  /**
   * Arquivo solto na janela. Palco: recebe também com a camada travada ou escondida (seleção null) e fora de início de keyframe
   * (keyframe vazio novo no quadro atual, pela mesma convertToKeyframes do placeKeyframes, esticando a camada quando o quadro está além do fim; dentro do
   * mesmo plano, então do mesmo passo); camada pasta ou que não existe → null. Library: sem o Graphic "Symbol N" do PNG (o Movie Clip do GIF animado fica).
   */
  readonly drop?: boolean;
  /** Soltar sem documento: todo bitmap com o canto em (0, 0), também JPEG, GIF e BMP; `center` pode ser null. */
  readonly origin?: boolean;
}
export type ImportPlan =
  /** Grave `action` (estado de ANTES), ponha doc e selection; `frame` = quadro atual novo (null = fica). */
  | { readonly kind: 'step'; readonly action: 'import.stage' | 'import.library'; readonly doc: Doc; readonly selection: PlacedSelection | null; readonly frame: number | null }
  /** Algum nome já existe na raiz: o App abre a janela e chama de novo com `choice`. Nada muda. */
  | { readonly kind: 'conflict'; readonly names: readonly string[] };

/** Os nomes que a raiz da Library já usa (símbolos, pastas e mídias), sem maiúsculas. */
function rootNames(doc: Doc): Set<string> {
  return new Set(
    [...libraryOf(doc).filter((i) => i.folder === undefined).map((i) => i.name), ...libraryFoldersOf(doc).filter((f) => f.folder === undefined).map((f) => f.name), ...(doc.media ?? []).filter((m) => m.folder === undefined).map((m) => m.name)].map((n) =>
      n.toLowerCase(),
    ),
  );
}

/** O keyframe de cada início em `starts` (convertToKeyframes vazio, como o) e a camada esticada até `endFrame` (exclusivo). */
function placeKeyframes(t: Timeline, layer: number, starts: readonly number[], endFrame: number, library: readonly SymbolItem[]): Timeline {
  const cells = selectionOfEntries(t, new Map([[layer, starts.map((s) => ({ start: s, end: s + 1 }))]]), { layer, frame: starts[0]! });
  const result = convertToKeyframes(t, cells, starts[0]!, layer, true, library);
  let out = result ? result.timeline : t;
  const l = out.layers[layer]!;
  if (layerFrameCount(l) < endFrame) {
    const slots = slotsOf(l);
    extendTo(slots, endFrame);
    out = withLayers(out, new Map([[layer, rebuild(l, slots)]]));
  }
  return out;
}

/**
 * `files` já passaram por classifyImportFile (só imagem e som) e estão na ordem de
 * sortImportPaths. null = nada a fazer (sem arquivos, palco que não recebe, centro que falta). Não muta nada.
 * - Library: os itens na raiz (ids por nextMediaId e nextSymbolId); o PNG leva também o Graphic "Symbol N" com a instância em (0, 0) e o GIF animado
 *   o Movie Clip "Symbol N" com um keyframe por quadro (bitmaps "<arquivo>", "Bitmap 2"…); selection = state.selection.
 * - Stage: commitStageSelection; os itens; as instâncias no topo de (layer, frame) (PNG em (0, 0), o resto com o centro da caixa da união no centro
 *   visível); sequência e GIF animado por convertToKeyframes vazios nos inícios e a camada esticada; som só no item. Seleção: as instâncias novas
 *   (sequência: só a última, e o quadro atual vai para ela; GIF animado: nenhuma; só som: a de antes).
 * - SVG: os Graphics do desenho (`use`, `symbol` e `mask`) entram na Library nos dois comandos, com ids e nomes de um alocador só para o Import todo; no Stage o grupo do arquivo vai para o palco; na
 *   Library o Graphic do arquivo vem por último (o nome dele é reservado antes dos de dentro). Arquivo só com `symbol`: só a Library ganha, e o palco e a seleção ficam.
 * - DXF: igual ao SVG para os blocos: o Graphic de cada bloco inserido entra na Library nos dois comandos (na raiz, cada um depois dos que usa); no Stage o grupo do arquivo vai para o palco; na Library
 *   o Graphic do arquivo vem por último, com o nome reservado antes dos de dentro, ou troca a linha do tempo do dono do nome no Replace (os Graphics de blocos de um Import anterior ficam).
 */
export function planImport(state: ImportState, given: readonly ImportedFile[], opts: ImportOptions): ImportPlan | null {
  // O SVG sem item nem Graphic e o DXF sem nada desenhado saem antes de tudo (só eles: nenhum passo).
  const files = given.filter((f) => (f.kind !== 'svg' || f.drawing.items.length > 0 || f.drawing.symbols.length > 0) && (f.kind !== 'dxf' || f.placed !== null));
  if (files.length === 0) return null;
  const { view } = state;
  const stage = opts.target === 'stage';
  // O soltar recebe onde o menu não recebe (camada travada ou escondida, quadro que não é início de keyframe): só pasta e camada que não existe recusam.
  const dropLayer = view.timelines[0]!.layers[state.layer];
  if (stage && (opts.drop ? !dropLayer || isFolder(dropLayer) : !pasteTargetOk(view, state.layer, state.frame))) return null;
  const images = files.filter((f): f is Extract<ImportedFile, { kind: 'image' }> => f.kind === 'image');
  const dxfs = files.filter((f): f is Extract<ImportedFile, { kind: 'dxf' }> => f.kind === 'dxf');
  if (stage && opts.center === null && !opts.origin && (images.some((f) => f.format !== 'png') || dxfs.length > 0)) return null;

  const root = rootNames(view);
  // O .svg não pergunta: o nome repetido vira "<nome> copy" (trocar um símbolo trocaria o conteúdo das instâncias dele). O .dxf pergunta só no Import to Library e só com nome de arquivo
  // (o texto do MCP não tem nome); no palco ele não cria item.
  const asksName = (f: ImportedFile): boolean => (f.kind === 'dxf' ? !stage && f.path !== '' : f.kind !== 'svg');
  const clashes = [...new Set(files.filter(asksName).map((f) => f.name).filter((n) => root.has(n.toLowerCase())))];
  if (clashes.length > 0 && !opts.choice) return { kind: 'conflict', names: clashes };
  const choice = opts.choice ?? 'keep';

  // ---- A Library ----
  let media: MediaItem[] = [...(view.media ?? [])];
  let library: SymbolItem[] = [...libraryOf(view)];
  const taken = new Set(root);
  const alloc = symbolAllocator(libraryOf(view), taken);
  const fps = opts.fps ?? 24;
  /** Os ids de cada arquivo de imagem (um por quadro do GIF animado) e dos sons, na ordem de `files`. */
  const ids = new Map<ImportedFile, string[]>();
  const animatedHere = (f: Extract<ImportedFile, { kind: 'image' }>): boolean => f.format === 'gif' && f.frames.length > 1 && !(stage && state.inScope);
  const freeName = (wanted: string, sameKind: 'bitmap' | 'sound', first: boolean): { name: string; replace?: string } => {
    const lower = wanted.toLowerCase();
    if (!taken.has(lower)) return { name: wanted };
    const owner = first ? media.find((m) => m.folder === undefined && m.name.toLowerCase() === lower) : undefined;
    if (choice === 'replace' && owner && owner.kind === sameKind) return { name: wanted, replace: owner.id };
    return { name: suggestedCopyName(wanted, taken) };
  };
  const nextSymbolName = (): string => alloc.name('');
  const addSymbol = (name: string, symbolType: SymbolItem['symbolType'], keyframes: ReturnType<typeof blankKeyframe>[]): void => {
    const layer = { ...createLayer(1), keyframes };
    library.push({ id: alloc.nextId(), name, symbolType, timeline: { name, layers: [layer] }, modified: opts.now });
  };
  /** O que cada .svg deu: os Graphics (já na Library) e o grupo do arquivo. */
  const placements = new Map<ImportedFile, SvgPlacement>();
  /** O grupo de cada .dxf (os Graphics dos blocos já estão na Library). */
  const dxfGroups = new Map<ImportedFile, GroupElement>();

  for (const file of files) {
    if (file.kind === 'dxf') {
      // Com o nome repetido e Replace, o símbolo da raiz com esse nome troca a linha do tempo (as instâncias seguem por `resolveInstances`); o dono do nome que não é símbolo, ou o Don't replace, dão
      // "<nome> copy". O nome do Graphic do arquivo (só no Import to Library) é reservado antes dos de dentro: o nome do arquivo, ou o próximo "Symbol N" quando não há arquivo (o texto do MCP).
      const owner = !stage && choice === 'replace' && file.path !== '' ? library.find((i) => i.folder === undefined && i.name.toLowerCase() === file.name.toLowerCase()) : undefined;
      const fileName = stage || owner ? null : file.path === '' ? nextSymbolName() : alloc.name(file.name);
      const { symbols, group } = dxfSymbols(file.placed!, alloc, opts.now);
      // Um laço, não `push(...lista)`: com dezenas de milhares de Graphics o espalhamento estoura a pilha.
      for (const symbol of symbols) library.push(symbol);
      dxfGroups.set(file, group);
      if (stage) continue;
      const keyframes = [{ ...blankKeyframe(0), elements: [group] }];
      if (owner) {
        const timeline = { name: owner.name, layers: [{ ...createLayer(1), keyframes }] };
        library = library.map((i) => (i === owner ? { ...i, symbolType: 'graphic' as const, timeline, modified: opts.now } : i));
      } else addSymbol(fileName!, 'graphic', keyframes);
      continue;
    }
    if (file.kind === 'svg') {
      // O nome do Graphic do arquivo (só no Import to Library) é reservado antes dos de dentro: o nome do arquivo, ou o próximo "Symbol N" quando não há arquivo (o texto do MCP).
      const fileName = stage ? null : file.path === '' ? nextSymbolName() : alloc.name(file.name);
      const placement = svgPlacement(file.drawing, alloc, opts.now);
      // Um laço, não `push(...lista)`: com dezenas de milhares de Graphics o espalhamento estoura a pilha.
      for (const symbol of placement.symbols) library.push(symbol);
      placements.set(file, placement);
      // Só no Import to Library: o Graphic do arquivo, com o grupo em (0, 0), depois dos Graphics novos.
      if (fileName !== null && placement.group) addSymbol(fileName, 'graphic', [{ ...blankKeyframe(0), elements: [placement.group] }]);
      continue;
    }
    if (file.kind === 'sound') {
      const { name, replace } = freeName(file.name, 'sound', true);
      const id = replace ?? nextMediaId({ ...view, media });
      const item: SoundItem = { kind: 'sound', id, name, ...(file.modified !== undefined ? { modified: file.modified } : {}), sourcePath: file.path, ...file.sound };
      media = replace ? media.map((m) => (m.id === replace ? item : m)) : [...media, item];
      taken.add(name.toLowerCase());
      ids.set(file, [id]);
      continue;
    }
    const frames = animatedHere(file) ? file.frames : [file.frames[0]!];
    const made: BitmapItem[] = [];
    frames.forEach((fr, k) => {
      const { name, replace } = freeName(k === 0 ? file.name : `Bitmap ${k + 1}`, 'bitmap', k === 0);
      const id = replace ?? nextMediaId({ ...view, media });
      const zlibLength = fr.data.format === 'lossless' ? fr.data.zlib.length : 0;
      const item: BitmapItem = {
        kind: 'bitmap',
        id,
        name,
        ...(file.modified !== undefined ? { modified: file.modified } : {}),
        sourcePath: file.path,
        width: fr.width,
        height: fr.height,
        compression: importCompression(file.format, fr.width, fr.height, zlibLength),
        data: fr.data,
      };
      media = replace ? media.map((m) => (m.id === replace ? item : m)) : [...media, item];
      taken.add(name.toLowerCase());
      made.push(item);
    });
    ids.set(file, made.map((m) => m.id));
    if (!stage) {
      // Só no Import to Library: o PNG ganha o Graphic com a instância em (0, 0) (o soltar não) e o GIF animado o Movie Clip com um keyframe por quadro.
      if (file.format === 'png') {
        if (!opts.drop) addSymbol(nextSymbolName(), 'graphic', [{ ...blankKeyframe(0), elements: [bitmapElement(made[0]!)] }]);
      }
      else if (made.length > 1) {
        const runs = gifRunLengths(file.delays ?? [], fps);
        let start = 0;
        const keyframes = made.map((item, k) => {
          const duration = runs[k] ?? 1;
          const kf = { ...blankKeyframe(start, duration), elements: [bitmapElement(item)] };
          start += duration;
          return kf;
        });
        addSymbol(nextSymbolName(), 'movieClip', keyframes);
      }
    }
  }
  // Só SVG: a Library ganha o Graphic e a lista de mídias continua como estava (um `media: []` gravado não volta do arquivo).
  const libraryChanged = library.length !== libraryOf(view).length || library.some((item, i) => item !== libraryOf(view)[i]);
  let doc: Doc = { ...view, ...(files.some((f) => f.kind !== 'svg' && f.kind !== 'dxf') ? { media } : {}), ...(libraryChanged ? { library } : {}) };
  if (!stage) return { kind: 'step', action: 'import.library', doc: resolveInstances(doc), selection: state.selection, frame: null };

  // ---- O palco ----
  const itemOf = (id: string): BitmapItem => media.find((m) => m.id === id) as BitmapItem;
  // Os grupos dos arquivos .svg (o de um arquivo só com `symbol` não existe): sem imagem e sem grupo, só a Library muda e o palco e a seleção ficam (como o som).
  const groups = files.flatMap((f): GroupElement[] => {
    if (f.kind === 'dxf') {
      // O centro da caixa do conteúdo vai ao centro da vista, sem a esquerda e o topo abaixo de 0; sem documento (origin) o canto de cima à esquerda fica em (0, 0).
      const group = dxfGroups.get(f)!;
      const box = groupBounds(group)!;
      const [dx, dy] = opts.origin ? [-Math.round(box.minX * 20) / 20, -Math.round(box.minY * 20) / 20] : dxfStageOffset(box, opts.center!);
      return [translateGroup(group, dx, dy)];
    }
    const group = f.kind === 'svg' ? placements.get(f)!.group : null;
    return group ? [group] : [];
  });
  if (images.length === 0 && groups.length === 0) return { kind: 'step', action: 'import.stage', doc: resolveInstances(doc), selection: state.selection, frame: null };
  doc = commitStageSelection(doc, state.selection);
  const at = { layer: state.layer, frame: state.frame };
  // Camada travada ou escondida: a instância entra e nada fica selecionado.
  const blocked = !!opts.drop && dropLayerBlocked(view, state.layer);
  const finish = (d: Doc, selection: PlacedSelection | null, frame: number | null): ImportPlan => ({ kind: 'step', action: 'import.stage', doc: resolveInstances(d), selection: blocked ? null : selection, frame });
  const putAt = (d: Doc, frame: number, element: FrameElement): Doc => {
    const content = frameContentAt(d, at.layer, frame)!;
    return setFrameContent(d, at.layer, frame, { shape: content.shape, elements: [...content.elements, element] });
  };
  const withTimeline = (t: Timeline): Doc => ({ ...doc, timelines: [t, ...doc.timelines.slice(1)] });
  let timeline = doc.timelines[0]!;
  // Soltar fora de início de keyframe (além do fim, no meio de um trecho ou de um tween): o original cria um keyframe vazio no quadro atual, no passo do
  // primeiro arquivo; os seguintes entram nele. O menu entra no keyframe que cobre o quadro.
  if (opts.drop && keyframeAt(timeline.layers[at.layer]!, at.frame)?.start !== at.frame) {
    timeline = placeKeyframes(timeline, at.layer, [at.frame], at.frame + 1, libraryOf(doc));
    doc = withTimeline(timeline);
  }

  // GIF animado (um arquivo só): um keyframe por quadro na camada atual, sem seleção, o quadro atual parado.
  const only = images.length === 1 ? images[0]! : null;
  if (only && animatedHere(only)) {
    const runs = gifRunLengths(only.delays ?? [], fps);
    const starts: number[] = [];
    let at0 = state.frame;
    for (let k = 0; k < only.frames.length; k++) {
      starts.push(at0);
      at0 += runs[k] ?? 1;
    }
    let d = withTimeline(placeKeyframes(timeline, state.layer, starts, at0, libraryOf(doc)));
    ids.get(only)!.forEach((id, k) => (d = putAt(d, starts[k]!, bitmapElement(itemOf(id)))));
    // Os SVG vão para o quadro atual, depois do bitmap dele.
    groups.forEach((g) => (d = putAt(d, state.frame, g)));
    return finish(d, null, null);
  }

  // Sequência numerada: um keyframe vazio por arquivo a partir do quadro atual, o quadro atual no último, a última instância selecionada.
  if (opts.sequence && images.length > 1 && !state.inScope) {
    const starts = images.map((_, i) => state.frame + i);
    let d = withTimeline(placeKeyframes(timeline, state.layer, starts, state.frame + images.length, libraryOf(doc)));
    images.forEach((f, i) => (d = putAt(d, starts[i]!, bitmapElement(itemOf(ids.get(f)![0]!)))));
    groups.forEach((g) => (d = putAt(d, state.frame, g)));
    const last = starts.at(-1)!;
    const content = frameContentAt(d, state.layer, last)!;
    return finish(d, placeFrameSelection({ layer: state.layer, frame: last }, groupsOnly(content.shape, [content.elements.length - 1])), last);
  }

  // Normal: só PNG em (0, 0); com algum outro formato o centro da caixa da união (as caixas alinhadas pelo canto) vai ao centro visível.
  let offset: Point = [0, 0];
  // `origin` (soltar sem documento): todo bitmap com o canto em (0, 0), também JPEG, GIF e BMP.
  if (!opts.origin && images.some((f) => f.format !== 'png')) {
    const box = { minX: 0, minY: 0, maxX: Math.max(...images.map((f) => f.frames[0]!.width)), maxY: Math.max(...images.map((f) => f.frames[0]!.height)) };
    offset = pasteOffset(box, opts.center!);
  }
  const matrix = offset[0] === 0 && offset[1] === 0 ? undefined : translation(offset[0], offset[1]);
  const content = frameContentAt(doc, at.layer, at.frame)!;
  const instances = images.map((f) => bitmapElement(itemOf(ids.get(f)![0]!), matrix));
  const elements = [...content.elements, ...instances, ...groups];
  const d = setFrameContent(doc, at.layer, at.frame, { shape: content.shape, elements });
  const added = [...instances, ...groups].map((_, i) => content.elements.length + i);
  return finish(d, placeFrameSelection(at, groupsOnly(content.shape, added)), null);
}

// ---- Update e Import... das janelas de propriedades ----

/** O título da janela de arquivo do Update e do Import... de cada mídia. */
export const MEDIA_SOURCE_TITLES: Readonly<Record<'bitmap' | 'sound', 'Import Bitmap' | 'Import Sound'>> = { bitmap: 'Import Bitmap', sound: 'Import Sound' };

/** Os tipos de cada janela, na ordem do original; o primeiro é o proposto. */
export const MEDIA_SOURCE_FILTERS: Readonly<Record<'bitmap' | 'sound', readonly { readonly name: string; readonly extensions: readonly string[] }[]>> = {
  bitmap: [
    { name: 'All Formats', extensions: ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'dib'] },
    { name: 'Bitmap (*.bmp,*.dib)', extensions: ['bmp', 'dib'] },
    { name: 'JPEG Image (*.jpg)', extensions: ['jpg', 'jpeg'] },
    { name: 'GIF Image (*.gif)', extensions: ['gif'] },
    { name: 'PNG (*.png)', extensions: ['png'] },
    { name: 'All Files (*.*)', extensions: ['*'] },
  ],
  sound: [
    { name: 'WAV Sound (*.wav)', extensions: ['wav'] },
    { name: 'MP3 Sound (*.mp3)', extensions: ['mp3'] },
    { name: 'All Files (*.*)', extensions: ['*'] },
  ],
};

/** O primeiro quadro de uma imagem lida (o GIF animado só entra com o primeiro). */
export function bitmapSourceOf(file: Extract<ImportedFile, { kind: 'image' }>): BitmapSource {
  const frame = file.frames[0]!;
  return { width: frame.width, height: frame.height, data: frame.data, sourcePath: file.path, ...(file.modified !== undefined ? { modified: file.modified } : {}) };
}

export function soundSourceOf(file: Extract<ImportedFile, { kind: 'sound' }>): SoundSource {
  return { ...file.sound, sourcePath: file.path, ...(file.modified !== undefined ? { modified: file.modified } : {}) };
}
