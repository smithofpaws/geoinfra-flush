// O catálogo das ferramentas MCP de leitura: nome, título, descrição, esquema de entrada e a conferência dos argumentos.
// Textos em inglês (é o que o cliente MCP e a LLM leem). Puro.
import type { JsonSchemaObject, JsonSchemaProperty, JsonSchemaType, McpToolDefinition } from './protocol';
import { APP_NAME } from '../packaging';
import { SLIDE_COORDINATES_TEXT } from './slideTools';

export type McpReadToolName =
  | 'list_documents'
  | 'get_document'
  | 'list_scenes'
  | 'get_timeline'
  | 'list_library'
  | 'get_frame_objects'
  | 'get_selection'
  | 'capture_stage';

const DOCUMENT: JsonSchemaProperty = { type: 'integer', description: 'Document id from list_documents. Default: the front document.' };
const SCENE: JsonSchemaProperty = { type: 'string', description: 'Scene name. Default: the scene being edited.' };
const SYMBOL: JsonSchemaProperty = {
  type: 'string',
  description: 'Library symbol (id, "Folder/Name" path or name) whose timeline is read instead of a scene. Default: the symbol being edited, if any.',
};
const FRAME: JsonSchemaProperty = { type: 'integer', minimum: 1, description: 'Frame number, starting at 1 as the Timeline shows. Default: the current frame.' };

const tool = (name: McpReadToolName, title: string, description: string, properties: Record<string, JsonSchemaProperty>): McpToolDefinition => ({
  name,
  title,
  description,
  inputSchema: { type: 'object', properties, additionalProperties: false },
  annotations: { readOnlyHint: true },
});

/** As oito, nesta ordem a acrescentam as suas noutra tabela (editTools.ts) e o main concatena (MCP_TOOLS). */
export const MCP_READ_TOOLS: readonly McpToolDefinition[] = [
  tool('list_documents', 'List open documents', `Lists the documents open in ${APP_NAME}, in tab order: id, name, path (null if never saved), whether it has unsaved changes, and which one is in front.`, {}),
  tool('get_document', 'Get document properties', 'Returns the properties of a document: stage size in pixels, background color, frame rate, number of scenes, and what is being edited now (scene or symbol, current frame).', { document: DOCUMENT }),
  tool('list_scenes', 'List scenes', 'Lists the scenes of a document in the order of the Scene panel, with their frame and layer counts.', { document: DOCUMENT }),
  tool('get_timeline', 'Get timeline', 'Returns the layers of a scene or symbol timeline (name, type, visibility, lock, outline, parent folder or mask) and, for each layer, its keyframes with duration, tween type, ease and label.', {
    document: DOCUMENT,
    scene: SCENE,
    symbol: SYMBOL,
  }),
  tool('list_library', 'List library items', 'Lists the Library of a document: symbols (movieClip, button, graphic), bitmaps, sounds, fonts and folders, with their path inside the Library.', { document: DOCUMENT }),
  tool('get_frame_objects', 'Get frame objects', 'Returns the objects on a frame, layer by layer, bottom to top: loose shapes (fills and strokes), groups, drawing objects, symbol instances, text and bitmaps, each with its bounding box in stage pixels (origin at the top left of the stage; inside a symbol, its registration point). ' + SLIDE_COORDINATES_TEXT, {
    document: DOCUMENT,
    scene: SCENE,
    symbol: SYMBOL,
    frame: FRAME,
    layer: { type: ['integer', 'string'], description: 'Only this layer (Timeline index, 0 = top, or name). Default: all layers.' },
    includeEdges: { type: 'boolean', description: 'Also return the edges of loose shapes (curves with the fill and stroke of each side). Default: false.' },
  }),
  tool('get_selection', 'Get selection', 'Returns what is selected on the stage right now: object ids, kinds, bounding boxes in stage pixels and the box of the whole selection. Returns selection null when nothing is selected.', { document: DOCUMENT }),
  tool('capture_stage', 'Capture stage', 'Returns a PNG image of a frame as the Export Image command would draw it (stage size, document background color, no selection or guides). Optionally scaled to a width and/or height in pixels (aspect ratio kept, at most 8000). Give slide to check any slide of a presentation.', {
    document: DOCUMENT,
    scene: SCENE,
    symbol: SYMBOL,
    frame: FRAME,
    slide: { type: 'string', description: 'Slide of a presentation (name, as list_slides shows it) to capture as the page of export_html shows it, with the root and parent slides below, without changing the current slide. The frame then defaults to 1. Not together with scene or symbol.' },
    width: { type: 'integer', minimum: 1, maximum: 8000, description: 'Image width in pixels. Default: the stage width.' },
    height: { type: 'integer', minimum: 1, maximum: 8000, description: 'Image height in pixels. Default: the stage height.' },
  }),
];

export const MCP_INSTRUCTIONS =
  `${APP_NAME} is a vector drawing and animation program that works with FLA documents and SWF movies. These tools read and edit the open documents. ` +
  'Frame numbers start at 1, as the Timeline shows them. Coordinates are stage pixels with the origin at the top left of the stage ' +
  '(inside a symbol, at its registration point), rounded to a twip (1/20 px). Layer index 0 is the top layer of the Timeline. ' +
  'Object ids returned by get_frame_objects and get_selection stay valid only until the document changes. ' +
  'The editing tools (draw_*, add_text, select_*, set_*, move_selection, transform_selection, delete_selection, group_selection, ' +
  'ungroup_selection, break_apart, convert_to_symbol) act on the front document, on the current frame and on the current layer (or the one ' +
  `given), like the ${APP_NAME} tools do; each call that changes the document is one Undo step with the History line of the matching tool. ` +
  'Coordinates are the same as the reading tools use. ' +
  'The Timeline tools (insert_layer, delete_layer, set_layer, move_layer, insert_frames, insert_keyframe, remove_frames, clear_keyframe, ' +
  'set_frame_label, set_frame_sound, create_tween, set_tween, remove_tween, go_to_frame, play, stop, set_document_properties) act on the front document, in the ' +
  'scene or symbol being edited. A cell range is layer/toLayer by frame/endFrame (frames start at 1), like selecting the cells and using the ' +
  'command. Each call that changes the document is one Undo step; go_to_frame, play and stop are not. ' +
  'import_svg imports an SVG file or text like File > Import (Import to Stage or Import to Library): each drawn element becomes a drawing object inside one group, ' +
  'and what it could not import comes back in notes. ' +
  'import_image puts a PNG, JPEG, GIF or BMP picture on the stage or in the Library, from an absolute path or from base64 bytes, at the place and size you give. ' +
  'The file tools (new_document, open_document, save_document, close_document, export_image, export_movie, export_html) take absolute paths and work with no dialog: new_document and ' +
  'open_document leave the new document in front, where the editing tools act; the format of an export comes from the file extension; an existing file is ' +
  'replaced only with overwrite: true; close_document closes a document without saving it (unsaved changes need discard: true); saving, exporting and closing are not Undo steps. A long export answers when the file is written. ' +
  'list_fonts lists the font families add_text can use; load_font loads a .ttf, .otf, .ttc or .otc file at once, without installing it, and it stays loaded in the next sessions. ' +
  'Slide presentations: new_document with type "presentation" creates one (root "presentation" with "slide1" current); insert_slide adds slides, select_slide ' +
  'chooses the one the drawing and Timeline tools act on, then draw on it, capture_stage with slide shows any of them as the page does, and export_html writes ' +
  'the page that passes the slides; export_movie writes a GIF, MP4 or WebM that passes them by itself and export_image with slide writes one of them as an image. list_slides, rename_slide, move_slide and delete_slide organize them. ' +
  SLIDE_COORDINATES_TEXT;

/**
 * O maior texto aceito num argumento (nível de cima e itens string de um array do nível de cima), em caracteres (`.length`, unidades UTF-16). Cobre nome, rótulo,
 * texto de campo e caminho; sem isto um texto de 1 MB voltava inteiro nas mensagens que citam o argumento e estourava a pilha do layout do texto. Limite do MCP, não
 * como o original (como MCP_COORD_LIMIT e MCP_FRAME_LIMIT).
 */
export const MCP_TEXT_LIMIT = 10000;

const ARTICLE: Record<JsonSchemaType, string> = { integer: 'an integer', number: 'a number', string: 'a string', boolean: 'a boolean', array: 'an array', object: 'an object', null: 'null' };

const rangeText = (p: JsonSchemaProperty): string =>
  p.minimum !== undefined && p.maximum !== undefined ? ` from ${p.minimum} to ${p.maximum}` : p.minimum !== undefined ? ` from ${p.minimum}` : p.maximum !== undefined ? ` up to ${p.maximum}` : '';

const describeType = (name: string, p: JsonSchemaProperty): string => {
  if (Array.isArray(p.type)) return `${name} must be ${(p.type as readonly JsonSchemaType[]).map((k) => ARTICLE[k]).join(' or ')}`;
  const kind = p.type as JsonSchemaType;
  if (kind === 'integer' || kind === 'number') return `${name} must be ${ARTICLE[kind]}${rangeText(p)}`;
  if (kind === 'string' && p.enum) return `${name} must be one of ${p.enum.join(', ')}`;
  return `${name} must be ${ARTICLE[kind]}`;
};

function matchesType(kind: JsonSchemaType, v: unknown): boolean {
  switch (kind) {
    case 'integer':
      return typeof v === 'number' && Number.isInteger(v);
    case 'number':
      return typeof v === 'number' && Number.isFinite(v);
    case 'array':
      return Array.isArray(v);
    case 'object':
      return typeof v === 'object' && v !== null && !Array.isArray(v);
    case 'null':
      return v === null;
    default:
      return typeof v === kind;
  }
}

/**
 * Confere `args` contra o inputSchema, no nível de cima: additionalProperties: false, required, type (um ou uma lista: integer, number, string,
 * boolean, array, object e null), minimum e maximum do número (nas listas, o número fora da faixa é erro da ferramenta, com o intervalo),
 * enum da string, MCP_TEXT_LIMIT (o `maxLength` da propriedade, se tem, vale no lugar) no texto e nos itens de texto de um array e minItems e maxItems do array. O conteúdo de objetos e arrays aninhados é do parser da
 * ferramenta. null = ok; senão "Invalid arguments: <campo> must be." em inglês.
 */
export function checkToolArguments(def: McpToolDefinition, args: Readonly<Record<string, unknown>>): string | null {
  const schema: JsonSchemaObject = def.inputSchema;
  for (const key of Object.keys(args)) {
    if (!Object.prototype.hasOwnProperty.call(schema.properties, key)) return `Invalid arguments: unknown argument "${key}".`;
  }
  for (const key of schema.required ?? []) {
    if (!(key in args)) return `Invalid arguments: missing argument "${key}".`;
  }
  for (const [key, p] of Object.entries(schema.properties)) {
    if (!(key in args)) continue;
    const v = args[key];
    const kinds: readonly JsonSchemaType[] = Array.isArray(p.type) ? (p.type as readonly JsonSchemaType[]) : [p.type as JsonSchemaType];
    if (!kinds.some((k) => matchesType(k, v))) return `Invalid arguments: ${describeType(key, p)}.`;
    // O texto acima do limite também nos tipos em lista (`layer`), antes de qualquer mensagem que o cite. `maxLength` da propriedade vale no lugar do padrão (o texto de um SVG).
    const textLimit = p.maxLength ?? MCP_TEXT_LIMIT;
    if (typeof v === 'string' && v.length > textLimit) return `Invalid arguments: ${key} must have at most ${textLimit} characters.`;
    if (kinds.length > 1) continue;
    const kind = kinds[0]!;
    if (kind === 'integer' || kind === 'number') {
      const n = v as number;
      if ((p.minimum !== undefined && n < p.minimum) || (p.maximum !== undefined && n > p.maximum)) return `Invalid arguments: ${describeType(key, p)}.`;
    } else if (kind === 'string' && p.enum && !p.enum.includes(v as string)) {
      return `Invalid arguments: ${describeType(key, p)}.`;
    } else if (kind === 'array') {
      const n = (v as unknown[]).length;
      if (p.minItems !== undefined && n < p.minItems) return `Invalid arguments: ${key} must have at least ${p.minItems} item${p.minItems === 1 ? '' : 's'}.`;
      if (p.maxItems !== undefined && n > p.maxItems) return `Invalid arguments: ${key} must have at most ${p.maxItems} item${p.maxItems === 1 ? '' : 's'}.`;
      const list = v as unknown[];
      for (let i = 0; i < list.length; i++) {
        const item = list[i];
        if (typeof item === 'string' && item.length > MCP_TEXT_LIMIT) return `Invalid arguments: ${key}[${i}] must have at most ${MCP_TEXT_LIMIT} characters.`;
      }
    }
  }
  return null;
}
