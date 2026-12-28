// A ferramenta MCP import_image: File > Import > Import to Stage e Import to Library de um PNG, JPEG, GIF ou BMP, pelo caminho do arquivo ou pelos bytes em base64, com lugar e tamanho.
// Roda o mesmo planImport do menu (src/core/importMedia.ts), então o item, a compressão e a linha do History são os do Import. O arquivo é lido e decodificado antes da chamada
// (readMcpImage, com a E/S de quem chama); nunca abre URL e nunca olha outro arquivo além do pedido. Mensagens de erro não citam o conteúdo de `data`. Puro.
import { applyMatrix, invert, type Matrix } from '../affine';
import { base64ToBytes } from '../base64';
import { quadBox, rectQuad } from '../bitmap';
import { BITMAP_SIDE_MAX, type Doc } from '../document';
import { FIXED_ONE } from '../fixedMatrix';
import type { Point } from '../geometry';
import { imageFileCut, imageFormatOfName, imageHeader, type ImageFormat, type ImageHeader } from '../imageFile';
import { fileNameOf, gifFrameDelays, gifRunLengths, MAX_IMPORT_PIXELS, planImport, type ImportedImage } from '../importMedia';
import { commitStageSelection } from '../multiLayer';
import type { DocumentEditorState } from '../openDocuments';
import { screenMatrix } from '../screenTree';
import { pasteOffset } from '../stageClipboard';
import { libraryOf } from '../symbol';
import { MCP_COORD_LIMIT } from './args';
import { resolveDrawLayer, type DrawTarget } from './draw';
import type { McpEdit, McpEditEnv } from './edit';
import { isAbsolutePath, windowsPathProblem } from './files';
import { MCP_FRAME_LIMIT } from './timelineTools';
import { failOutcome, nestingTooDeepText, nestsTooDeepIn, okOutcome, type McpOutcome } from './world';

type Args = Readonly<Record<string, unknown>>;

/** O maior arquivo lido pelo `path`; acima disso é recusado sem ler. */
export const MCP_IMAGE_FILE_LIMIT = 400 * 1024 * 1024;

const bad = (text: string) => failOutcome(`Invalid arguments: ${text}.`);
const ENDINGS = '.png, .jpg, .jpeg, .gif, .bmp or .dib';
const FORMAT_TEXT: Readonly<Record<ImageFormat, { readonly a: string; readonly endings: string }>> = {
  png: { a: 'a PNG image', endings: '.png' },
  jpeg: { a: 'a JPEG image', endings: '.jpg or .jpeg' },
  gif: { a: 'a GIF image', endings: '.gif' },
  bmp: { a: 'a BMP image', endings: '.bmp or .dib' },
};

/** De onde a imagem vem, conferida sem tocar em arquivo. `bytes` null = leia `path` (e só ele). */
export interface McpImageSource {
  readonly name: string;
  readonly path: string;
  readonly bytes: Uint8Array | null;
}

export function imageSourceOf(args: Args, platform: string): McpOutcome<McpImageSource> {
  const hasPath = args.path !== undefined;
  const hasData = args.data !== undefined;
  if (hasPath && hasData) return bad('give path or data, not both');
  if (!hasPath && !hasData) return failOutcome('Invalid arguments: missing argument "path" or "data".');
  if (hasData && args.name === undefined) return bad('data needs name, a file name such as photo.png');
  if (hasPath && args.name !== undefined) return bad('name only applies to data');
  if (hasPath) {
    const path = args.path as string;
    if (!isAbsolutePath(path, platform)) return bad('path must be absolute');
    const problem = platform === 'win32' ? windowsPathProblem(path) : null;
    if (problem !== null) return bad(problem);
    const name = fileNameOf(path);
    return imageFormatOfName(name) === null ? bad(`path must end with ${ENDINGS}`) : okOutcome({ name, path, bytes: null });
  }
  const name = args.name as string;
  if (/[/\\\u0000-\u001f\u007f]/.test(name)) return bad('name must be a file name without a folder');
  if (imageFormatOfName(name) === null) return bad(`name must end with ${ENDINGS}`);
  const bytes = base64ToBytes((args.data as string).replace(/\s+/g, ''));
  return bytes === null ? bad('data must be the bytes of the file in base64, without a "data:" prefix') : okOutcome({ name, path: '', bytes });
}

/** Vazio, não é imagem, extensão trocada, tamanho, cortado: o erro em inglês; senão o cabeçalho. Roda antes de decodificar. */
export function checkImageFile(name: string, bytes: Uint8Array): McpOutcome<ImageHeader> {
  if (bytes.length === 0) return failOutcome(`"${name}" is empty.`);
  const header = imageHeader(bytes);
  if (!header) return failOutcome(`"${name}" is not a PNG, JPEG, GIF or BMP image.`);
  const { format, width, height } = header;
  if (imageFormatOfName(name) !== format) return failOutcome(`"${name}" is ${FORMAT_TEXT[format].a}: its name must end with ${FORMAT_TEXT[format].endings}.`);
  if (width < 1 || height < 1) return failOutcome(damagedImageText(name));
  const size = `"${name}" has ${width} x ${height} pixels`;
  if (width * height > MAX_IMPORT_PIXELS) return failOutcome(`${size}; the limit is ${MAX_IMPORT_PIXELS} pixels.`);
  if (width > BITMAP_SIDE_MAX || height > BITMAP_SIDE_MAX) return failOutcome(`${size}; the limit is ${BITMAP_SIDE_MAX} pixels per side.`);
  if (imageFileCut(format, bytes)) return failOutcome(`"${name}" is cut short: the file ends before the image does.`);
  // Os quadros do GIF animado são compostos todos em memória, cada um do tamanho da tela.
  const frames = format === 'gif' ? gifFrameDelays(bytes).length : 1;
  if (width * height * frames > MAX_IMPORT_PIXELS) return failOutcome(`${size} in ${frames} frames; the limit is ${MAX_IMPORT_PIXELS} pixels.`);
  // Cada quadro do GIF dura pelo menos um quadro do documento: recusado aqui, antes de decodificar e comprimir todos.
  if (frames > MCP_FRAME_LIMIT) return failOutcome(`"${name}" has ${frames} frames; the limit is ${MCP_FRAME_LIMIT}.`);
  return okOutcome(header);
}

export const damagedImageText = (name: string): string => `"${name}" could not be decoded: the image data is damaged.`;

export function imageReadFailureText(name: string, message: string, tooLarge?: boolean): string {
  if (tooLarge) return `Could not read "${name}": the file is larger than ${MCP_IMAGE_FILE_LIMIT / 1024 / 1024} MB.`;
  return `Could not read "${name}".${message ? ` ${message}` : ''}`;
}

export interface McpImageIo {
  read(path: string, maxBytes: number): Promise<{ readonly ok: true; readonly bytes: Uint8Array; readonly modified: number } | { readonly ok: false; readonly message: string; readonly tooLarge?: true }>;
  /** Decodifica todos os quadros; lança se não der. */
  decode(file: { readonly name: string; readonly path: string; readonly bytes: Uint8Array; readonly modified?: number }): Promise<ImportedImage>;
}

/** imageSourceOf → read → checkImageFile → decode. Nunca rejeita: a falha vira McpOutcome. */
export async function readMcpImage(args: Args, platform: string, io: McpImageIo): Promise<McpOutcome<ImportedImage>> {
  const source = imageSourceOf(args, platform);
  if (!source.ok) return source;
  const { name, path } = source.value;
  let { bytes } = source.value;
  let modified: number | undefined;
  if (bytes === null) {
    try {
      const read = await io.read(path, MCP_IMAGE_FILE_LIMIT);
      if (!read.ok) return failOutcome(imageReadFailureText(name, read.message, read.tooLarge));
      ({ bytes, modified } = read);
    } catch (err) {
      return failOutcome(imageReadFailureText(name, err instanceof Error ? err.message : String(err)));
    }
  }
  const checked = checkImageFile(name, bytes);
  if (!checked.ok) return checked;
  try {
    return okOutcome(await io.decode({ name, path, bytes, ...(modified !== undefined ? { modified } : {}) }));
  } catch {
    return failOutcome(damagedImageText(name));
  }
}

/**
 * A matriz da imagem no palco. `width` e `height` seguem a conta do W/H do Properties: a medida em twips inteiros vira um fator 16.16; um só dos lados usa o mesmo fator nos dois eixos.
 * `x` e `y` são o canto de cima à esquerda; o eixo sem eles fica centrado em `center`.
 */
export function imagePlacement(natural: { readonly width: number; readonly height: number }, center: Point, args: Args): McpOutcome<Matrix> {
  const factor = (want: unknown, side: number): number | null => (typeof want === 'number' ? Math.floor((FIXED_ONE * Math.round(want * 20)) / (side * 20) + 0.5) : null);
  const fx = factor(args.width, natural.width);
  const fy = factor(args.height, natural.height);
  const a = (fx ?? fy ?? FIXED_ONE) / FIXED_ONE;
  const d = (fy ?? fx ?? FIXED_ONE) / FIXED_ONE;
  const pixels = `${natural.width} x ${natural.height} pixels`;
  // O 16.16 não passa de 32767.
  if (a > 32767 || d > 32767) return failOutcome(`The image would be too large at this size. Give a smaller width or height, or both (${pixels}).`);
  const box = quadBox(rectQuad(natural.width, natural.height, { a, b: 0, c: 0, d, tx: 0, ty: 0 }));
  if (box.maxX <= box.minX || box.maxY <= box.minY) return failOutcome(`The image would be too small to draw at this size (${pixels}). Give a larger width or height, or both.`);
  const [cx, cy] = pasteOffset(box, center);
  // + 0: -0 vira 0.
  const tx = (typeof args.x === 'number' ? Math.round(args.x * 20) / 20 : cx) + 0;
  const ty = (typeof args.y === 'number' ? Math.round(args.y * 20) / 20 : cy) + 0;
  if (tx < -MCP_COORD_LIMIT || ty < -MCP_COORD_LIMIT || tx + box.maxX > MCP_COORD_LIMIT || ty + box.maxY > MCP_COORD_LIMIT)
    return bad(`the image must stay from -${MCP_COORD_LIMIT} to ${MCP_COORD_LIMIT} on the stage`);
  return okOutcome({ a, b: 0, c: 0, d, tx, ty });
}

/** O centro do palco nas coordenadas da vista: num slide deslocado, o do palco levado às do slide; com um símbolo aberto, o meio do tamanho do documento. */
export function stageCenterOf(editor: DocumentEditorState, view: Doc): Point {
  const center: Point = [view.width / 2, view.height / 2];
  if (editor.symbolLevels.length > 0) return center;
  const inverse = invert(screenMatrix(view));
  return inverse ? applyMatrix(inverse, center) : center;
}

/**
 * import_image, nesta ordem: lugar com `target: 'library'`, o que a leitura deu, a camada do palco (as recusas do desenho), o lugar e o tamanho, o fim do GIF animado, o plano do Import
 * e o aninhamento. Um passo: `import.stage` ou `import.library`. O nome repetido vira "<nome> copy" (não há janela para perguntar).
 */
export function importImageTool(editor: DocumentEditorState, view: Doc, at: DrawTarget, env: McpEditEnv, args: Args): McpOutcome<McpEdit> {
  const stage = args.target !== 'library';
  if (!stage) {
    const key = ['layer', 'x', 'y', 'width', 'height'].find((k) => args[k] !== undefined);
    if (key !== undefined) return bad(`${key} only applies to target "stage"`);
  }
  const read = env.imageRead;
  if (!read) return failOutcome('Could not read the image.');
  if (!read.ok) return read;
  const file = read.value;

  let layer = at.layer;
  let place: Matrix | undefined;
  if (stage) {
    const found = resolveDrawLayer(view, at, args);
    if (!found.ok) return found;
    layer = found.value;
    // O tamanho do quadro decodificado, não o do cabeçalho: a orientação do EXIF pode trocar os lados.
    const placed = imagePlacement(file.frames[0]!, stageCenterOf(editor, view), args);
    if (!placed.ok) return placed;
    place = placed.value;
  }
  const animated = file.format === 'gif' && file.frames.length > 1;
  if (animated) {
    const end = gifRunLengths(file.delays ?? [], view.frameRate).reduce((sum, run) => sum + run, stage ? at.frame : 0);
    if (end > MCP_FRAME_LIMIT) return failOutcome(`The GIF would end at frame ${end}; the limit is ${MCP_FRAME_LIMIT}.`);
  }
  const plan = planImport({ view, selection: at.selection, layer, frame: at.frame, inScope: false }, [file], {
    target: stage ? 'stage' : 'library',
    center: [view.width / 2, view.height / 2],
    sequence: false,
    now: env.now,
    fps: view.frameRate,
    choice: 'keep',
    // Na Library só o bitmap: o soltar não faz o Graphic do PNG.
    ...(place ? { place } : { drop: true }),
  });
  if (!plan || plan.kind !== 'step') return failOutcome('The image could not be imported here.');
  if (nestsTooDeepIn(editor, plan.doc)) return failOutcome(nestingTooDeepText('Import'));

  const before = new Set((view.media ?? []).map((m) => m.id));
  const made = (plan.doc.media ?? []).filter((m) => !before.has(m.id));
  const first = made[0]!;
  const target = stage ? plan.doc.timelines[0]!.layers[layer]! : undefined;
  const created = (target?.keyframes ?? []).flatMap((k) => k.elements.flatMap((e, i) => (e.bitmap && !before.has(e.bitmap.mediaId) ? [`${target!.id}/${k.start + 1}/${i}`] : [])));
  const known = new Set(libraryOf(view).map((s) => s.id));
  const symbol = stage ? undefined : libraryOf(plan.doc).find((s) => !known.has(s.id))?.id;
  return okOutcome({
    action: plan.action,
    // O Import to Stage solta a seleção de antes, que o checkpoint grava.
    committed: stage && at.selection ? commitStageSelection(view, at.selection) : null,
    view: plan.doc,
    selection: plan.selection,
    current: stage && args.layer !== undefined ? layer : null,
    clearCells: false,
    created,
    ...(symbol !== undefined ? { symbolId: symbol } : {}),
    item: { id: first.id, name: first.name, kind: 'bitmap', width: file.frames[0]!.width, height: file.frames[0]!.height, ...(animated ? { frames: made.length } : {}) },
  });
}
