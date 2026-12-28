// O catálogo das ferramentas MCP dos slides de uma apresentação: listar, inserir, escolher, renomear, mover e apagar. Textos em inglês (é o que o cliente
// MCP e a LLM leem). A regra de cada ferramenta está em slides.ts. Puro.
import type { JsonSchemaProperty, McpToolAnnotations, McpToolDefinition } from './protocol';

export type McpSlideToolName = 'list_slides' | 'insert_slide' | 'select_slide' | 'rename_slide' | 'move_slide' | 'delete_slide';

const tool = (
  name: McpSlideToolName,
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

const EDITS: McpToolAnnotations = { readOnlyHint: false, destructiveHint: false };

const DOCUMENT: JsonSchemaProperty = { type: 'integer', description: 'Document id from list_documents. Default: the front document.' };
const text = (description: string): JsonSchemaProperty => ({ type: 'string', description });

/** A diferença entre a coordenada do slide e a do palco, dita nas descrições e nas instruções. */
export const SLIDE_COORDINATES_TEXT =
  'In a slide presentation the coordinates of the drawing and reading tools are the ones of the current slide; a point on the stage is the slide point plus the origin of the slide (0, 0 except in some opened files).';

/** As 6, nesta ordem, depois das de fonte em tools/list. */
export const MCP_SLIDE_TOOLS: readonly McpToolDefinition[] = [
  tool(
    'list_slides',
    'List slides',
    `Lists the slides of a presentation in the order of the Screen Outline: name, parent, level (0 = the root), whether it is the current one, frames, layers, stop (its number among the total stops of the slide show, null when the show does not stop on it) and origin. ${SLIDE_COORDINATES_TEXT} Reading only: no Undo step.`,
    { readOnlyHint: true },
    { document: DOCUMENT },
  ),
  tool(
    'insert_slide',
    'Insert a slide',
    'Inserts a new slide in a presentation, like the Screen Outline: after the current slide (default) or after the slide given in after, or inside the slide given in into. A slide inserted after the root goes inside it. The new slide becomes the current one, so draw on it right away. One Undo step, also with name.',
    EDITS,
    {
      after: text('Insert after this slide (and after the slides inside it). Not together with into.'),
      into: text('Insert inside this slide, as its last one. Not together with after.'),
      name: text('Name of the new slide: letters, digits, _ and $, without spaces and not already used. Default: slide1, slide2, …'),
      document: DOCUMENT,
    },
  ),
  tool(
    'select_slide',
    'Select a slide',
    `Makes a slide the current one, like a click on the Screen Outline: the drawing, text, import, layer, Timeline and tween tools then act on that slide only. It is not an Undo step and does not change the document. Object ids are valid only until the slide changes. ${SLIDE_COORDINATES_TEXT}`,
    { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    { slide: text('Name of the slide, as list_slides shows it.'), document: DOCUMENT },
    ['slide'],
  ),
  tool(
    'rename_slide',
    'Rename a slide',
    'Renames a slide, like a double click on the Screen Outline. One Undo step.',
    EDITS,
    { slide: text('Slide to rename. Default: the current slide.'), name: text('New name: letters, digits, _ and $, without spaces and not already used.'), document: DOCUMENT },
    ['name'],
  ),
  tool(
    'move_slide',
    'Move a slide',
    'Moves a slide, with the slides inside it, before or after another slide or into one, like dragging on the Screen Outline; it keeps its place on the stage and becomes the current slide. Give exactly one of before, after and into. The root does not move. One Undo step.',
    EDITS,
    {
      slide: text('Slide to move.'),
      before: text('Put it right before this slide.'),
      after: text('Put it right after this slide.'),
      into: text('Put it inside this slide, as its last one.'),
      document: DOCUMENT,
    },
    ['slide'],
  ),
  tool(
    'delete_slide',
    'Delete a slide',
    'Deletes a slide and the slides inside it, with no dialog, like Delete on the Screen Outline; the answer lists the names deleted. The root is not deleted. One Undo step.',
    { readOnlyHint: false, destructiveHint: true },
    { slide: text('Slide to delete.'), document: DOCUMENT },
    ['slide'],
  ),
];

const NAMES: ReadonlySet<string> = new Set(MCP_SLIDE_TOOLS.map((t) => t.name));
export const isSlideTool = (name: string): name is McpSlideToolName => NAMES.has(name);
