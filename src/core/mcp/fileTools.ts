// O catálogo das ferramentas MCP de arquivos e exportação: novo documento, abrir, salvar, Export Image e Export Movie, sem janela. Textos em inglês
// (é o que o cliente MCP e a LLM leem). A regra de cada ferramenta está em files.ts. Puro.
import type { JsonSchemaProperty, McpToolAnnotations, McpToolDefinition } from './protocol';
import { APP_NAME } from '../packaging';

export type McpFileToolName = 'new_document' | 'open_document' | 'save_document' | 'close_document' | 'export_image' | 'export_movie' | 'export_html';

/** O prazo de uma chamada comum, no main e no renderer. */
export const MCP_CALL_DEADLINE_MS = 30000;
/** O das seis de arquivo (escolha do Flush): um filme longo leva minutos e a resposta só vem no fim. */
export const MCP_FILE_DEADLINE_MS = 600000;

const DOCUMENT = (text: string): JsonSchemaProperty => ({ type: 'integer', description: text });
const PATH = (text: string): JsonSchemaProperty => ({ type: 'string', description: text });
const OVERWRITE: JsonSchemaProperty = {
  type: 'boolean',
  description: 'true = replace the file if it already exists (the answer Yes to the question the interface asks). Default: false, an existing file is an error.',
};

const CREATES: McpToolAnnotations = { readOnlyHint: false, destructiveHint: false };
const OPENS: McpToolAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: true };
const WRITES: McpToolAnnotations = { readOnlyHint: false, destructiveHint: true };

const tool = (
  name: McpFileToolName,
  title: string,
  description: string,
  annotations: McpToolAnnotations,
  properties: Record<string, JsonSchemaProperty>,
  required: readonly string[] = [],
): McpToolDefinition => ({
  name,
  title,
  description,
  inputSchema: { type: 'object', properties, ...(required.length > 0 ? { required } : {}), additionalProperties: false },
  annotations,
});

const CLOSE_DESCRIPTION =
  `Closes an open document, like File > Close, with no dialog. Default: the front document. A document with unsaved changes (the * of its tab, also a changed Untitled) closes only with discard: true, and the changes are lost; to keep them call save_document first. Closing the front document brings the one used before it to the front; closing one behind leaves the front document in front. Closing the last document leaves ${APP_NAME} with no document open, as the interface does (front: null): new_document or open_document start again. Closing is not an Undo step. The id of a closed document is not valid any more.`;

const SAME_AS_WINDOW = 'Options left out are the ones the export window would open with now (the last ones used in the window, or the factory ones).';

/** As 7, nesta ordem. */
export const MCP_FILE_TOOLS: readonly McpToolDefinition[] = [
  tool(
    'new_document',
    'New document',
    'Creates a new empty document in a new tab, like File > New, and brings it to the front: the editing tools act on it from then on. Optional stage size in pixels, frame rate and background color (the same values Document Properties accepts); the rest comes from the default document. type "presentation" creates a Flush Slide Presentation (root "presentation" with "slide1" current): then insert_slide, select_slide, draw, capture_stage and export_html. A presentation is born with unsaved changes, so close_document asks for discard.',
    CREATES,
    {
      type: { type: 'string', enum: ['document', 'presentation'], description: 'What to create. Default: document.' },
      width: { type: 'number', description: 'Stage width in pixels, 1 to 2880.' },
      height: { type: 'number', description: 'Stage height in pixels, 1 to 2880.' },
      frameRate: { type: 'number', description: 'Frame rate in frames per second, 0.01 to 120.' },
      backgroundColor: { type: 'string', description: 'Background color as #rgb or #rrggbb.' },
    },
  ),
  tool(
    'open_document',
    'Open a document',
    'Opens a .fla or .nfl file in a new tab, like File > Open, and brings it to the front: the editing tools act on it from then on. The path must be absolute. A file that is already open is not read again, its tab just comes to the front (alreadyOpen: true). A .fla opens without a path (Save needs a new .nfl name) and the result lists what was left out.',
    OPENS,
    { path: PATH('Absolute path of a .fla or .nfl file.') },
    ['path'],
  ),
  tool(
    'save_document',
    'Save a document',
    "Saves a document as .nfl or as a .fla, like File > Save or Save As. Without path it saves in the document's own file; with an absolute path (the extension is .nfl or .fla; .nfl is added when it is neither) it is Save As. A document opened from a .fla or never saved needs a path. A .fla leaves out what it cannot hold yet (bitmaps, text, filters, blend modes and some document settings): the result lists it in omitted, which is null when nothing is left out. An existing file other than the document's own is replaced only with overwrite: true. The file of another open document is refused. Saving is not an Undo step and clears the * of the tab.",
    WRITES,
    {
      document: DOCUMENT('Document id from list_documents. Default: the front document.'),
      path: PATH("Absolute path ending in .nfl (or with no extension). Default: the document's own file."),
      overwrite: OVERWRITE,
    },
  ),
  tool('close_document', 'Close a document', CLOSE_DESCRIPTION, WRITES, {
    document: DOCUMENT('Document id from list_documents. Default: the front document.'),
    discard: {
      type: 'boolean',
      description: 'true = close even with unsaved changes, which are lost (the answer No to the question the interface asks). Default: false, a document with unsaved changes is an error.',
    },
  }),
  tool(
    'export_image',
    'Export an image',
    `Exports the current frame (or the given one) as PNG, JPEG, SVG or DXF, like File > Export > Export Image but without any dialog. The path must be absolute and its extension (.png, .jpg, .jpeg, .svg, .dxf) picks the format; the folder must exist. An existing file is replaced only with overwrite: true. ${SAME_AS_WINDOW} Give only one of resolution, width or height (the other two follow, as in the window). SVG and DXF take no options; the DXF is a CAD drawing of outlines in twips (fills become closed outlines, bitmaps and dashed strokes are left out). Exporting is not an Undo step and does not mark the document as changed. In a slide presentation it exports one slide as the page of export_html shows it (the root and parent slides under it): slide picks it by name without changing the current slide (default: the current one), frame defaults to 1 with slide and to the current frame without it, the image is always the whole stage as PNG or JPEG (72 dpi and 24 bit opaque unless options say otherwise), and scene and symbol do not apply.`,
    WRITES,
    {
      document: DOCUMENT('Document id from list_documents. Default: the front document.'),
      slide: { type: 'string', description: 'Slide presentations only: name of the slide to export (list_slides shows the names). Default: the current slide.' },
      scene: { type: 'string', description: 'Scene name. Default: the scene being edited.' },
      symbol: { type: 'string', description: 'Library symbol (id, "Folder/Name" path or name) exported instead of a scene. Default: the symbol being edited, if any.' },
      frame: { type: 'integer', minimum: 1, description: 'Frame number, starting at 1. Default: the current frame.' },
      path: PATH('Absolute path of the image file (.png, .jpg, .jpeg, .svg or .dxf).'),
      overwrite: OVERWRITE,
      include: { type: 'string', enum: ['minimum', 'full'], description: 'Minimum Image Area (the content) or Full Document Size.' },
      resolution: { type: 'number', description: 'Resolution in dpi, 1 to 1200 (72 = the stage size in pixels).' },
      width: { type: 'number', description: 'Image width in pixels (the Width field of the window).' },
      height: { type: 'number', description: 'Image height in pixels (the Height field of the window).' },
      colors: { type: 'string', enum: ['8bit', '24bit', '24bitAlpha'], description: 'PNG only: the Colors list.' },
      filter: { type: 'string', enum: ['none', 'sub', 'up', 'average', 'paeth', 'adaptive'], description: 'PNG only: the Filter list. Default: none.' },
      interlaced: { type: 'boolean', description: 'PNG only: Interlace.' },
      smooth: { type: 'boolean', description: 'PNG only: Smooth.' },
      dither: { type: 'boolean', description: 'PNG only: Dither solids.' },
      quality: { type: 'integer', description: 'JPEG only: Quality, 0 to 100.' },
      progressive: { type: 'boolean', description: 'JPEG only: Progressive display.' },
    },
    ['path'],
  ),
  tool(
    'export_movie',
    'Export a movie',
    `Exports the whole movie (all scenes) as SWF, GIF, MP4 or WebM, like File > Export > Export Movie but without any dialog. The path must be absolute and its extension (.swf, .gif, .mp4, .webm) picks the format; the folder must exist. An existing file is replaced only with overwrite: true. ${SAME_AS_WINDOW} SWF uses the Publish Settings of the document and takes no options. GIF: resolution, width or height (only one), colors, interlace, transparent, smooth, dither, animation. MP4 and WebM: width and height (one of them gives the other by the stage proportion; both give that exact size), quality and sound. A long movie can take minutes: the answer comes when the file is written. Exporting is not an Undo step and does not mark the document as changed. A slide presentation becomes a movie that passes all the slides in the order of the page of export_html, each one for secondsPerSlide seconds, with its animation looping and its sounds starting when it appears and stopping when it leaves; GIF, MP4 and WebM only (not SWF), and the answer also tells how many slides and the duration in seconds.`,
    WRITES,
    {
      document: DOCUMENT('Document id from list_documents. Default: the front document.'),
      path: PATH('Absolute path of the movie file (.swf, .gif, .mp4 or .webm).'),
      overwrite: OVERWRITE,
      secondsPerSlide: { type: 'number', description: 'Slide presentations only: how long each slide stays, in seconds, from one frame (at least 0.1) to 600. Default: the last value used in the export window (5 at first).' },
      resolution: { type: 'number', description: 'GIF only: resolution in dpi, 1 to 1200.' },
      width: { type: 'number', description: 'GIF: width in pixels. MP4 and WebM: width, an integer from 10 to 4000.' },
      height: { type: 'number', description: 'GIF: height in pixels. MP4 and WebM: height, an integer from 10 to 4000.' },
      colors: { type: ['integer', 'string'], description: 'GIF only: 4, 8, 16, 32, 64, 128, 256 or "standard".' },
      interlace: { type: 'boolean', description: 'GIF only: Interlace.' },
      transparent: { type: 'boolean', description: 'GIF only: Transparent.' },
      smooth: { type: 'boolean', description: 'GIF only: Smooth.' },
      dither: { type: 'boolean', description: 'GIF only: Dither solids.' },
      animation: { type: 'integer', description: 'GIF only: how many times it plays, 0 to 30000 (0 = forever).' },
      quality: { type: 'integer', description: 'MP4 and WebM only: Quality, 0 to 100.' },
      sound: {
        type: 'string',
        description: 'MP4 and WebM only: "disable", "mono" or "stereo" (44 kHz). Default: from the sounds placed on frames of all scenes: stereo if any of them is stereo, else mono, disable without sounds. The export window proposes from the open scene only.',
      },
    },
    ['path'],
  ),
  tool(
    'export_html',
    'Export an HTML Canvas page',
    'Exports the whole movie (all scenes) as one .html file that plays on a canvas, like File > Export > Export HTML Canvas but without any dialog. The page holds the movie data, the player, the bitmaps and the fonts: it opens with a double click, from a file or a web server. The path must be absolute and end in .html or .htm; the folder must exist. An existing file is replaced only with overwrite: true. title is the title of the page (default: the file name without the extension); fitToWindow makes the canvas fill the window keeping the proportion of the stage (default: the choice last made in the window, or on). includeSound puts the sounds of the keyframes, movie clips and buttons inside the page, in base64; they start at the first click or key (default: the choice last made in the window, or on). A slide presentation (a document of slides) becomes a page that shows one slide at a time: Right Arrow, Space, Page Down or a click go to the next slide, Left Arrow or Page Up to the previous one, Home and End to the first and the last, F toggles full screen; with Enable Flush specific options on, the slide number ("3 / 12") shows in a corner, and the answer also tells how many slides it has. The sounds of the screens go in the page: a screen\'s sounds start when its slide appears and stop when it leaves. A form application is refused. The answer also lists the lines the Output panel gets: the size of the file, the frames stored and what was approximated. Exporting is not an Undo step and does not mark the document as changed.',
    WRITES,
    {
      document: DOCUMENT('Document id from list_documents. Default: the front document.'),
      path: PATH('Absolute path of the page (.html or .htm).'),
      overwrite: OVERWRITE,
      title: { type: 'string', description: 'Title of the page. Default: the file name without the extension.' },
      fitToWindow: { type: 'boolean', description: 'Fit to window: the canvas fills the window keeping the proportion of the stage. Default: the choice last made in the window (on at first).' },
      includeSound: { type: 'boolean', description: 'Include sound: the sounds of keyframes, movie clips and buttons go inside the page. Default: the choice last made in the window (on at first).' },
    },
    ['path'],
  ),
];

const NAMES: ReadonlySet<string> = new Set(MCP_FILE_TOOLS.map((t) => t.name));
export const isFileTool = (name: string): name is McpFileToolName => NAMES.has(name);

/** 600 000 ms para as seis de arquivo, 30 000 para as outras. */
// O import_image também: uma imagem de 100 Mpx passa dos 30 s, e com o prazo curto o cliente receberia erro e a imagem entraria depois.
export const mcpCallDeadline = (name: string): number => (isFileTool(name) || name === 'import_image' ? MCP_FILE_DEADLINE_MS : MCP_CALL_DEADLINE_MS);

/** "Flush did not answer in 30 seconds." / "... in 600 seconds." */
export const mcpDeadlineText = (name: string): string => `${APP_NAME} did not answer in ${mcpCallDeadline(name) / 1000} seconds.`;
