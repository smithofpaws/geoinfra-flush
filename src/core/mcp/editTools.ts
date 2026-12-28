// O catálogo das ferramentas MCP de edição: desenhar, selecionar e mexer na seleção do documento da frente. Textos em inglês (é o
// que o cliente MCP e a LLM leem). A regra de cada ferramenta está em draw.ts e edit.ts. Puro.
import type { JsonSchemaProperty, McpToolAnnotations, McpToolDefinition } from './protocol';
import { MCP_COORD_LIMIT } from './args';
import { MCP_READ_TOOLS, type McpReadToolName } from './tools';
import { MCP_TIMELINE_TOOLS, type McpTimelineToolName } from './timelineTools';
import { MCP_FILE_TOOLS, type McpFileToolName } from './fileTools';
import { MCP_FONT_TOOLS, type McpFontToolName } from './fontTools';
import { MCP_SLIDE_TOOLS, type McpSlideToolName } from './slideTools';

export type McpEditToolName =
  | 'draw_rectangle' | 'draw_oval' | 'draw_line' | 'draw_path' | 'add_text'
  | 'select_objects' | 'select_rect' | 'select_all' | 'deselect'
  | 'set_fill' | 'set_stroke' | 'move_selection' | 'transform_selection' | 'delete_selection'
  | 'group_selection' | 'ungroup_selection' | 'break_apart' | 'convert_to_symbol' | 'import_svg' | 'import_dxf' | 'import_image';

/** As 61 ferramentas, a união das seis famílias (as tabelas que querem uma entrada por ferramenta usam `Record<McpToolName, …>`). */
export type McpToolName = McpReadToolName | McpEditToolName | McpTimelineToolName | McpFileToolName | McpFontToolName | McpSlideToolName;

const DOCUMENT: JsonSchemaProperty = { type: 'integer', description: 'Document id from list_documents. Only the front document can be edited. Default: the front document.' };
const LAYER: JsonSchemaProperty = { type: ['integer', 'string'], description: 'Layer to act on (Timeline index, 0 = top, or name). Default: the current layer.' };
const coord = (description: string): JsonSchemaProperty => ({ type: 'number', minimum: -MCP_COORD_LIMIT, maximum: MCP_COORD_LIMIT, description });
const size = (description: string): JsonSchemaProperty => ({ type: 'number', minimum: 0.05, maximum: 2 * MCP_COORD_LIMIT, description });
const POINT: JsonSchemaProperty = {
  type: 'array',
  items: { type: 'number', minimum: -MCP_COORD_LIMIT, maximum: MCP_COORD_LIMIT },
  minItems: 2,
  maxItems: 2,
  description: '[x, y] in stage pixels.',
};
const COLOR: JsonSchemaProperty = { type: 'string', description: 'Color as #rgb or #rrggbb.' };
const ALPHA: JsonSchemaProperty = { type: 'integer', minimum: 0, maximum: 100, description: 'Alpha in percent. Default: 100.' };
const FILL: JsonSchemaProperty = {
  type: ['object', 'null'],
  properties: { color: COLOR, alpha: ALPHA },
  required: ['color'],
  additionalProperties: false,
  description: 'Fill: { color, alpha? }, or null for No color. Default: the Fill Color of the toolbar.',
};
const STROKE_STYLES = ['hairline', 'solid', 'dashed', 'dotted', 'ragged', 'stippled', 'hatched'] as const;
const STROKE: JsonSchemaProperty = {
  type: ['object', 'null'],
  properties: {
    color: COLOR,
    alpha: ALPHA,
    thickness: { type: 'number', description: 'Stroke height in pixels, 0.1 to 200.' },
    style: { type: 'string', enum: STROKE_STYLES },
  },
  additionalProperties: false,
  description: 'Stroke: { color?, alpha?, thickness?, style? }, or null for No color. A missing field is the one of the toolbar.',
};
const OBJECT_DRAWING: JsonSchemaProperty = { type: 'boolean', description: 'Draw as a Drawing Object (the Object Drawing button). Default: the state of the button.' };
const ADD: JsonSchemaProperty = { type: 'boolean', description: 'Add to the current selection instead of replacing it. Default: false.' };

const DRAWS: McpToolAnnotations = { readOnlyHint: false, destructiveHint: false };
const SELECTS: McpToolAnnotations = { readOnlyHint: false, idempotentHint: true };
const CHANGES: McpToolAnnotations = { readOnlyHint: false, destructiveHint: false };
const DESTROYS: McpToolAnnotations = { readOnlyHint: false, destructiveHint: true };

const tool = (
  name: McpEditToolName,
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

const BOX = {
  x: coord('Left edge, in stage pixels.'),
  y: coord('Top edge, in stage pixels.'),
  width: size('Width in pixels.'),
  height: size('Height in pixels.'),
};

const ANGLE_START: JsonSchemaProperty = {
  type: 'number',
  minimum: 0,
  maximum: 360,
  description: 'Start angle of the arc in degrees, like the Oval Options field: 0 is the right end of the oval and angles grow clockwise on screen; two decimal places are kept. Default: 0.',
};
const ANGLE_END: JsonSchemaProperty = {
  type: 'number',
  minimum: 0,
  maximum: 360,
  description: 'End angle of the arc in degrees, like startAngle. When endAngle equals startAngle (or 0 and 360) the whole oval is drawn, starting at startAngle. Default: 0.',
};

/** O maior texto SVG do import_svg, em caracteres (o corpo HTTP já para em 4 MiB). Limite do MCP, não como o original. */
export const MCP_SVG_TEXT_LIMIT = 4_000_000;

/** O maior texto DXF do import_dxf, em caracteres (o corpo HTTP já para em 4 MiB). Limite do MCP. */
export const MCP_DXF_TEXT_LIMIT = 4_000_000;

/** O maior `data` (base64) do import_image, em caracteres: ~3 MB de arquivo (o corpo HTTP já para em 4 MiB). Limite do MCP. */
export const MCP_IMAGE_DATA_LIMIT = 4_000_000;

/** As 21, nesta ordem. */
export const MCP_EDIT_TOOLS: readonly McpToolDefinition[] = [
  tool(
    'draw_rectangle',
    'Draw a rectangle',
    'Draws a rectangle on the current frame like the Rectangle tool: it merges with and cuts the drawing underneath. Optional corner radius, fill, stroke and Object Drawing. One Undo step (Rectangle).',
    DRAWS,
    { document: DOCUMENT, ...BOX, cornerRadius: { type: 'number', minimum: -9999, maximum: 9999, description: 'Corner radius of all four corners in pixels, like the Rectangle Options field: the integer part is used; negative draws concave corners; each corner is cut to half of the shorter side. Default: 0.' }, cornerRadii: { type: 'array', items: { type: 'number' }, minItems: 4, maxItems: 4, description: 'One corner radius per corner, [top left, top right, bottom right, bottom left] (clockwise), each like cornerRadius. Not together with cornerRadius.' }, fill: FILL, stroke: STROKE, objectDrawing: OBJECT_DRAWING, layer: LAYER },
    ['x', 'y', 'width', 'height'],
  ),
  tool(
    'draw_oval',
    'Draw an oval',
    'Draws an oval, a pie slice, an arc or a ring inside the given box like the Oval tool with its Oval Options. Optional fill, stroke and Object Drawing. One Undo step (Oval).',
    DRAWS,
    { document: DOCUMENT, ...BOX, startAngle: ANGLE_START, endAngle: ANGLE_END, innerRadius: { type: 'number', minimum: 0, maximum: 99, description: 'Inner radius in percent of the oval, like the Oval Options field: above 0 the oval gets a hole of that size. Default: 0.' }, closePath: { type: 'boolean', description: 'Close path of the Oval Options: true closes an arc through the center (or with straight ends around the hole) and fills it; false draws only the arc lines, with the stroke and no fill. Default: true.' }, fill: FILL, stroke: STROKE, objectDrawing: OBJECT_DRAWING, layer: LAYER },
    ['x', 'y', 'width', 'height'],
  ),
  tool(
    'draw_line',
    'Draw a line',
    'Draws a straight line like the Line tool. The stroke cannot be null. One Undo step (Line).',
    DRAWS,
    { document: DOCUMENT, from: POINT, to: POINT, stroke: STROKE, objectDrawing: OBJECT_DRAWING, layer: LAYER },
    ['from', 'to'],
  ),
  tool(
    'draw_path',
    'Draw a path',
    'Draws a path of straight lines and curves like the Pen tool: each segment goes to "to" with no control (straight), one "control" (quadratic) or two "controls" (cubic: the out handle of the start and the in handle of the end). A closed path with a fill is filled like a rectangle (the Pen does not fill). One Undo step (Pen).',
    DRAWS,
    {
      document: DOCUMENT,
      start: POINT,
      segments: {
        type: 'array',
        minItems: 1,
        maxItems: 1000,
        items: {
          type: 'object',
          properties: { to: POINT, control: POINT, controls: { type: 'array', items: POINT, minItems: 2, maxItems: 2 } },
          required: ['to'],
          additionalProperties: false,
        },
        description: 'The segments, in order, from start.',
      },
      closed: { type: 'boolean', description: 'Close the path with a straight line back to start. Default: false.' },
      fill: FILL,
      stroke: STROKE,
      objectDrawing: OBJECT_DRAWING,
      layer: LAYER,
    },
    ['start', 'segments'],
  ),
  tool(
    'add_text',
    'Add a text field',
    'Creates a Static text field with the given text at a point (the start of the baseline) like the Text tool. Font, size and color default to those of the Text tool. One Undo step (Text).',
    DRAWS,
    {
      document: DOCUMENT,
      x: coord('Start of the baseline, in stage pixels.'),
      y: coord('Baseline, in stage pixels.'),
      text: { type: 'string', description: 'The text. A line break is "\\n".' },
      font: { type: 'string', description: 'Font family name as list_fonts gives it (load_font adds a font file to the list), or a device font (_sans, _serif, _typewriter).' },
      style: {
        type: 'string',
        description: 'Style name from list_fonts (Regular, Bold, Italic, Bold Italic, or another style of the family such as Black). Picks that face of the family. Not together with bold or italic.',
      },
      size: { type: 'number', description: 'Font size in points, 0 to 2500.' },
      bold: { type: 'boolean' },
      italic: { type: 'boolean' },
      color: COLOR,
      layer: LAYER,
    },
    ['x', 'y', 'text'],
  ),
  tool(
    'select_objects',
    'Select objects',
    'Selects objects by the ids returned by get_frame_objects (loose shapes, groups, drawing objects, instances, text; not objects inside a group). No Undo step.',
    SELECTS,
    { document: DOCUMENT, ids: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 1000, description: 'Object ids.' }, add: ADD },
    ['ids'],
  ),
  tool(
    'select_rect',
    'Select by rectangle',
    'Selects what a selection rectangle drawn with the Selection tool would pick on the visible, unlocked layers of the current frame. No Undo step.',
    SELECTS,
    { document: DOCUMENT, ...BOX, add: ADD },
    ['x', 'y', 'width', 'height'],
  ),
  tool('select_all', 'Select all', 'Selects everything on the visible, unlocked layers of the current frame, like Edit > Select All. No Undo step.', SELECTS, { document: DOCUMENT }),
  tool('deselect', 'Deselect all', 'Drops the selection, like Edit > Deselect All. No Undo step.', SELECTS, { document: DOCUMENT }),
  tool(
    'set_fill',
    'Set the fill of the selection',
    'Changes the fill of the selection like the Fill Color of the Properties panel (a selected text field gets the color on its letters). One Undo step.',
    DESTROYS,
    { document: DOCUMENT, color: COLOR, alpha: ALPHA, none: { type: 'boolean', description: 'true = No color.' } },
  ),
  tool(
    'set_stroke',
    'Set the stroke of the selection',
    'Changes the stroke of the selection like the Stroke Color, Stroke height and Style of the Properties panel, or removes it with none. One Undo step.',
    DESTROYS,
    {
      document: DOCUMENT,
      color: COLOR,
      alpha: ALPHA,
      thickness: { type: 'number', description: 'Stroke height in pixels, 0.1 to 200.' },
      style: { type: 'string', enum: STROKE_STYLES },
      none: { type: 'boolean', description: 'true = No color.' },
    },
  ),
  tool(
    'move_selection',
    'Move the selection',
    'Moves the selection by dx and dy pixels, or to x and y (the top left corner of its box, or the registration point of a lone instance). One Undo step (Move).',
    CHANGES,
    { document: DOCUMENT, dx: coord('Pixels to the right.'), dy: coord('Pixels down.'), x: coord('New left edge.'), y: coord('New top edge.') },
  ),
  tool(
    'transform_selection',
    'Transform the selection',
    'Scales (percent), rotates or skews (degrees) the selection like the Transform panel, on the values the panel shows. Use rotate, or skewH and skewV. One Undo step (Transform).',
    CHANGES,
    {
      document: DOCUMENT,
      scaleX: { type: 'number', description: 'Width in percent.' },
      scaleY: { type: 'number', description: 'Height in percent.' },
      rotate: { type: 'number', description: 'Rotation in degrees, -360 to 360.' },
      skewH: { type: 'number', description: 'Horizontal skew in degrees.' },
      skewV: { type: 'number', description: 'Vertical skew in degrees.' },
    },
  ),
  tool('delete_selection', 'Delete the selection', 'Deletes the selection, like the Delete key. One Undo step (Delete).', DESTROYS, { document: DOCUMENT }),
  tool('group_selection', 'Group the selection', 'Groups the selection (Modify > Group). Works on a selection in one layer. One Undo step (Group).', CHANGES, { document: DOCUMENT }),
  tool('ungroup_selection', 'Ungroup the selection', 'Ungroups the selected groups and drawing objects (Modify > Ungroup). One Undo step (Ungroup).', CHANGES, { document: DOCUMENT }),
  tool('break_apart', 'Break apart the selection', 'Breaks the selection apart (Modify > Break Apart): groups into their parts, text into letters and then shapes, bitmaps into shapes filled with them. One Undo step (Break Apart).', DESTROYS, { document: DOCUMENT }),
  tool(
    'convert_to_symbol',
    'Convert the selection to a symbol',
    'Converts the selection to a library symbol and replaces it with an instance (Modify > Convert to Symbol). One Undo step (Convert to Symbol).',
    CHANGES,
    {
      document: DOCUMENT,
      name: { type: 'string', description: 'Symbol name. Default: the next "Symbol N".' },
      type: { type: 'string', enum: ['movieClip', 'button', 'graphic'], description: 'Default: movieClip.' },
      registration: { type: 'string', enum: ['top-left', 'top', 'top-right', 'left', 'center', 'right', 'bottom-left', 'bottom', 'bottom-right'], description: 'Registration point. Default: top-left.' },
    },
  ),
  tool(
    'import_svg',
    'Import an SVG',
    'Imports an SVG like File > Import > Import to Stage (target "stage", the default) or Import to Library (target "library"). Each drawn element (path, rect, circle, ellipse, line, polyline, polygon) becomes a drawing object, all inside one group in file order, with the SVG origin at the stage origin; on the Library the group goes into a Graphic named after the file. Linear and radial gradients (fill and stroke) become Flush gradients. An element used by more than one use, and every symbol, becomes a Graphic in the Library, and each use an instance of it (x, y and transform on the matrix; an element used once stays in place); a clipPath cuts the geometry; a mask becomes a Graphic with a Mask layer and the masked layer (a Flush mask is binary: luminance and partial alpha are approximated and listed in notes). Text and tspan become static text fields (installed font or the Font Mapping, size, bold, italic, color, position, text-anchor as alignment, letter-spacing and transform); textPath and vertical text are not imported. Patterns, filters and dashes are not imported (the result lists them in notes, as the Output panel does). Give the SVG text in svg, or the absolute path of an .svg file in path. One Undo step (Import or Import to Library).',
    DRAWS,
    {
      document: DOCUMENT,
      svg: { type: 'string', maxLength: MCP_SVG_TEXT_LIMIT, description: `The SVG text, up to ${MCP_SVG_TEXT_LIMIT} characters. Not together with path.` },
      path: { type: 'string', description: 'Absolute path of an .svg file. Not together with svg.' },
      target: { type: 'string', enum: ['stage', 'library'], description: 'Import to Stage (the group goes on top of the current frame, selected) or Import to Library (a Graphic). Default: stage.' },
      layer: LAYER,
    },
  ),
  tool(
    'import_dxf',
    'Import a DXF',
    'Imports a DXF text file like File > Import > Import to Stage (target "stage", the default) or Import to Library (target "library"). LINE, CIRCLE, ARC, POLYLINE (with bulges and widths), LWPOLYLINE, ELLIPSE, SPLINE, solid HATCH, SOLID, TEXT, MTEXT and INSERT of undefined blocks are read; the drawing is scaled so its larger side is 288 px and becomes one group of strokes and fills (colors from the AutoCAD color index or the true color) and static text fields. TEXT and MTEXT become Static text fields in the font of their text style, with the height, alignment, rotation, width factor, oblique angle and mirroring of the entity and, for MTEXT, its line breaks, box width, attachment point and format codes; a font that is not installed (a .shx file, for example) is drawn with the Font Mapping and listed in notes. On the Library the group goes into a Graphic named after the file (a repeated name becomes "<name> copy"). Anything else is skipped and listed in notes, as the Output panel does. Give the DXF text in dxf, or the absolute path of a .dxf file in path. One Undo step (Import or Import to Library).',
    DRAWS,
    {
      document: DOCUMENT,
      dxf: { type: 'string', maxLength: MCP_DXF_TEXT_LIMIT, description: `The DXF text, up to ${MCP_DXF_TEXT_LIMIT} characters. Not together with path.` },
      path: { type: 'string', description: 'Absolute path of a .dxf file. Not together with dxf.' },
      target: { type: 'string', enum: ['stage', 'library'], description: 'Import to Stage (the group goes at the center of the stage, selected) or Import to Library (a Graphic). Default: stage.' },
      layer: LAYER,
    },
  ),
  tool(
    'import_image',
    'Import an image',
    'Imports a PNG, JPEG, GIF or BMP image like File > Import > Import to Stage (target "stage", the default) or Import to Library (target "library"). Give the absolute path of the file in path, or its bytes in base64 in data together with name; no URL is ever opened. On the stage the image goes at the center of the stage at its natural size, selected; x and y give its top left corner, width and height its size (only one of them keeps the proportion). Inside a symbol, give x and y. An animated GIF adds one keyframe per frame from the current frame, with nothing selected (on the Library, a movie clip). A name already in the Library becomes "<name> copy". The result brings item with the Library item and the width and height of the image in pixels, to choose the size. One Undo step (Import or Import to Library).',
    DRAWS,
    {
      document: DOCUMENT,
      path: { type: 'string', description: 'Absolute path of a .png, .jpg, .jpeg, .gif, .bmp or .dib file. Not together with data.' },
      data: { type: 'string', maxLength: MCP_IMAGE_DATA_LIMIT, description: `The bytes of the image file in base64, up to ${MCP_IMAGE_DATA_LIMIT} characters (about 3 MB); use path for a larger file. Not together with path.` },
      name: { type: 'string', maxLength: 255, description: 'File name of the image in data, such as photo.png. Only with data.' },
      x: coord('Left edge, in stage pixels. Default: centered.'),
      y: coord('Top edge, in stage pixels. Default: centered.'),
      width: size('Width on the stage in pixels. Default: the natural size.'),
      height: size('Height on the stage in pixels. Default: the natural size.'),
      target: { type: 'string', enum: ['stage', 'library'], description: 'Import to Stage or Import to Library (only the bitmap item). Default: stage.' },
      layer: LAYER,
    },
  ),
];

/** O que o main anuncia: as de leitura, as de edição, as da Timeline, as de arquivos, as de fontes e as de slides. */
export const MCP_TOOLS: readonly McpToolDefinition[] = [...MCP_READ_TOOLS, ...MCP_EDIT_TOOLS, ...MCP_TIMELINE_TOOLS, ...MCP_FILE_TOOLS, ...MCP_FONT_TOOLS, ...MCP_SLIDE_TOOLS];

const EDIT_NAMES: ReadonlySet<string> = new Set(MCP_EDIT_TOOLS.map((t) => t.name));
export const isEditTool = (name: string): name is McpEditToolName => EDIT_NAMES.has(name);
