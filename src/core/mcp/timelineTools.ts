// O catálogo das ferramentas MCP da Timeline: camadas, quadros e keyframes, rótulo, Classic e Shape Tween, ir para um quadro, tocar e parar e o
// Document Properties. Textos em inglês (é o que o cliente MCP e a LLM leem). A regra de cada ferramenta está em timeline.ts. Puro.
import { ENVELOPE_MAX_POINTS } from '../soundEnvelope';
import type { JsonSchemaProperty, McpToolAnnotations, McpToolDefinition } from './protocol';

export type McpTimelineToolName =
  | 'insert_layer' | 'delete_layer' | 'set_layer' | 'move_layer'
  | 'insert_frames' | 'insert_keyframe' | 'remove_frames' | 'clear_keyframe' | 'set_frame_label' | 'set_frame_sound'
  | 'create_tween' | 'set_tween' | 'remove_tween'
  | 'go_to_frame' | 'play' | 'stop'
  | 'set_document_properties';

/** Teto de `frame`/`endFrame` (limite do MCP, não como o original). */
export const MCP_FRAME_LIMIT = 16000;

const DOCUMENT: JsonSchemaProperty = { type: 'integer', description: 'Document id from list_documents. Only the front document can be edited. Default: the front document.' };
const LAYER_REF = (description: string): JsonSchemaProperty => ({ type: ['integer', 'string'], description });
const frameNumber = (description: string): JsonSchemaProperty => ({ type: 'integer', minimum: 1, maximum: MCP_FRAME_LIMIT, description });

/** O intervalo de células: como arrastar pelas células da Timeline e usar o comando. */
const RANGE: Record<string, JsonSchemaProperty> = {
  layer: LAYER_REF('First layer of the cell range (Timeline index, 0 = top, or name; a folder is not accepted). Default: the current layer.'),
  toLayer: LAYER_REF('Last layer of the range: every layer between layer and toLayer is included, like dragging down the Timeline. Default: layer.'),
  frame: frameNumber('First frame of the range, starting at 1. Default: the current frame.'),
  endFrame: frameNumber('Last frame of the range (not less than frame). Default: frame.'),
};

const CHANGES: McpToolAnnotations = { readOnlyHint: false, destructiveHint: false };
const DESTROYS: McpToolAnnotations = { readOnlyHint: false, destructiveHint: true };
const NAVIGATES: McpToolAnnotations = { readOnlyHint: false, idempotentHint: true };

const tool = (
  name: McpTimelineToolName,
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

const RANGE_TEXT = 'The cells are given like dragging across the Timeline cells and then using the command: layer/toLayer by frame/endFrame.';

const TWEEN_FIELDS: Record<string, JsonSchemaProperty> = {
  ease: { type: 'integer', minimum: -100, maximum: 100, description: 'Ease from -100 (in) to 100 (out). Default: 0.' },
  blend: { type: 'string', enum: ['distributive', 'angular'], description: 'Shape tween only: the Blend of the Properties panel. Default: distributive.' },
  rotate: { type: 'string', enum: ['none', 'auto', 'cw', 'ccw'], description: 'Classic tween only: Rotate. Default: auto.' },
  times: { type: 'integer', minimum: 0, maximum: 999, description: 'Classic tween only: number of turns, with rotate cw or ccw. Default: 0.' },
  scale: { type: 'boolean', description: 'Classic tween only: Scale. Default: true.' },
  sync: { type: 'boolean', description: 'Classic tween only: Sync. Default: true.' },
  snap: { type: 'boolean', description: 'Classic tween only: Snap. Default: true.' },
  orient: { type: 'boolean', description: 'Classic tween only: Orient to path. Default: false.' },
};

/** O maior instante de um som, em segundos: as posições gravadas são de 32 bits a 44,1 kHz. */
export const MCP_SOUND_SECONDS_MAX = 97391;

/** As 16, nesta ordem. */
export const MCP_TIMELINE_TOOLS: readonly McpToolDefinition[] = [
  tool(
    'insert_layer',
    'Insert a layer',
    'Inserts a layer (or a layer folder) above the given row, at its level, like Insert > Timeline > Layer. The new layer becomes the current one. Optionally names it. One Undo step (New Layer).',
    CHANGES,
    {
      document: DOCUMENT,
      index: { type: 'integer', minimum: 0, description: 'Timeline row to insert above (0 = top, the number of rows = bottom). Default: above the current layer.' },
      type: { type: 'string', enum: ['layer', 'folder'], description: 'Default: layer.' },
      name: { type: 'string', description: 'Name of the new layer. Default: the next "Layer N" or "Folder N".' },
    },
  ),
  tool(
    'delete_layer',
    'Delete a layer',
    'Deletes a layer, or a folder with every layer inside it, like Delete Layer. The last layer of a timeline cannot be deleted. A folder that has layers inside needs confirm: true (the interface asks first). One Undo step (Delete Layer).',
    DESTROYS,
    { document: DOCUMENT, layer: LAYER_REF('Row to delete (Timeline index, 0 = top, or name; a folder is accepted).'), confirm: { type: 'boolean', description: 'true = answer Yes to the question about deleting a folder with layers inside.' } },
    ['layer'],
  ),
  tool(
    'set_layer',
    'Change a layer',
    'Changes a layer: name, visibility (eye), lock, outline and type, like the Timeline and the Layer Properties dialog. One field is the matching Timeline gesture; several fields are one Layer Properties step. ' +
      'type guided drags the layer into the guide group right above it (Move Layers). A mask effect needs type mask on the upper layer, type masked on the layer below it and locked: true on both. ' +
      'Turning a layer with content into a folder erases it and needs confirm: true.',
    DESTROYS,
    {
      document: DOCUMENT,
      layer: LAYER_REF('Row to change (Timeline index, 0 = top, or name; a folder is accepted).'),
      name: { type: 'string', description: 'New name.' },
      visible: { type: 'boolean', description: 'false hides the layer (the eye column).' },
      locked: { type: 'boolean', description: 'true locks the layer.' },
      outline: { type: 'boolean', description: 'true shows the layer as outlines.' },
      type: { type: 'string', enum: ['normal', 'mask', 'masked', 'guide', 'guided', 'folder'], description: 'Layer type, as far as the Layer Properties dialog allows it for this layer.' },
      confirm: { type: 'boolean', description: 'true = answer Yes to the question about turning a layer with content into a folder.' },
    },
    ['layer'],
  ),
  tool(
    'move_layer',
    'Move a layer',
    'Moves a layer like dragging its row: after another row, into a folder, mask or guide layer (as its first layer), or to the top or bottom. Give exactly one of after, into or position. One Undo step (Move Layers).',
    CHANGES,
    {
      document: DOCUMENT,
      layer: LAYER_REF('Row to move (Timeline index, 0 = top, or name; a folder is accepted).'),
      after: LAYER_REF('Drop right after this row (and its layers, if it is a folder), at its level.'),
      into: LAYER_REF('Drop as the first layer inside this folder, mask or guide layer.'),
      position: { type: 'string', enum: ['top', 'bottom'], description: 'Drop at the top or bottom of the list.' },
    },
    ['layer'],
  ),
  tool(
    'insert_frames',
    'Insert frames',
    `Inserts as many frames as the range has cells (Insert Frame, F5). Past the end of a layer it extends the layer up to endFrame. ${RANGE_TEXT} One Undo step (Insert Frame).`,
    CHANGES,
    { document: DOCUMENT, ...RANGE },
  ),
  tool(
    'insert_keyframe',
    'Insert a keyframe',
    `Inserts a keyframe (F6) that copies the content of the previous keyframe, or a blank keyframe (F7) with blank: true. A range of several frames converts each cell to a keyframe. ${RANGE_TEXT} One Undo step (Insert Keyframe or Convert to Keyframes).`,
    CHANGES,
    { document: DOCUMENT, ...RANGE, blank: { type: 'boolean', description: 'true = blank keyframe. Default: false.' } },
  ),
  tool(
    'remove_frames',
    'Remove frames',
    `Removes the frames of the range (Shift+F5). ${RANGE_TEXT} One Undo step (Remove Frames).`,
    DESTROYS,
    { document: DOCUMENT, ...RANGE },
  ),
  tool(
    'clear_keyframe',
    'Clear keyframes',
    `Turns the keyframes of the range back into ordinary frames (Shift+F6). ${RANGE_TEXT} One Undo step (Clear Keyframe).`,
    DESTROYS,
    { document: DOCUMENT, ...RANGE },
  ),
  tool(
    'set_frame_label',
    'Set a frame label',
    'Sets the label of the keyframe that holds the frame, like the Name and Type fields of the Properties panel. An empty name removes the label; a name that starts with "//" is a comment. One Undo step (Frame Property).',
    CHANGES,
    {
      document: DOCUMENT,
      layer: LAYER_REF('Layer (Timeline index, 0 = top, or name). Default: the current layer.'),
      frame: frameNumber('Frame number, starting at 1. Default: the current frame.'),
      name: { type: 'string', description: 'The label. An empty string removes it.' },
      type: { type: 'string', enum: ['name', 'comment', 'anchor'], description: 'Default: the type of the label now (name when there is none).' },
    },
    ['name'],
  ),
  tool(
    'set_frame_sound',
    'Set a frame sound',
    'Sets the sound of the keyframe that holds the frame, like the Sound section of the Properties panel. name puts a sound of the Library (id, path or name; an empty string is None); sync, loop and repeat change the keyframe also without a sound. A new sound starts with sync event and keeps repeat, loop and effect. effect, in, out and envelope (the Edit Envelope window) need a sound; the effect that results is the one the envelope points make, else custom. Give at least one field. One Undo step (Frame Property).',
    CHANGES,
    {
      document: DOCUMENT,
      layer: LAYER_REF('Layer (Timeline index, 0 = top, or name). Default: the current layer.'),
      frame: frameNumber('Frame number, starting at 1. Default: the current frame.'),
      name: { type: 'string', description: 'A sound of the Library: id, path ("Folder/name") or name. An empty string is None.' },
      effect: { type: 'string', enum: ['none', 'left', 'right', 'fadeRight', 'fadeLeft', 'fadeIn', 'fadeOut', 'custom'], description: 'The Effect list: sets the envelope points of the effect over the whole sound and keeps in and out; custom keeps the points.' },
      in: { type: 'number', minimum: 0, maximum: MCP_SOUND_SECONDS_MAX, description: 'Where the sound starts, in seconds from its beginning.' },
      out: { type: 'number', minimum: 0, maximum: MCP_SOUND_SECONDS_MAX, description: 'Where the sound ends, in seconds from its beginning; past the end means the end.' },
      envelope: {
        type: 'array',
        minItems: 1,
        maxItems: ENVELOPE_MAX_POINTS,
        items: {
          type: 'object',
          properties: {
            time: { type: 'number', minimum: 0, maximum: MCP_SOUND_SECONDS_MAX, description: 'Seconds from in.' },
            left: { type: 'number', minimum: 0, maximum: 200, description: 'Left volume in percent; 100 is the sound as it is.' },
            right: { type: 'number', minimum: 0, maximum: 200, description: 'Right volume in percent.' },
          },
          required: ['time', 'left', 'right'],
          additionalProperties: false,
        },
        description: 'The volume envelope, points in order of time. Only with effect custom or none given.',
      },
      sync: { type: 'string', enum: ['event', 'start', 'stop', 'stream'], description: 'The Sync list.' },
      loop: { type: 'boolean', description: 'true = Loop, false = Repeat (1 time when it was Loop). Not with repeat when true.' },
      repeat: { type: 'integer', minimum: 0, maximum: 65535, description: 'How many times the sound repeats (32767 is Loop).' },
    },
  ),
  tool(
    'create_tween',
    'Create a tween',
    `Creates a Shape Tween (a loose shape or drawing object in every keyframe) or a Classic Tween over the keyframes touched by the range, with the Properties fields given. A classic tween converts a keyframe whose content is not a single instance into a graphic symbol "Tween N". ${RANGE_TEXT} One Undo step (Create Shape Tween or Create Classic Tween).`,
    CHANGES,
    { document: DOCUMENT, ...RANGE, type: { type: 'string', enum: ['shape', 'classic'], description: 'The kind of tween.' }, ...TWEEN_FIELDS },
    ['type'],
  ),
  tool(
    'set_tween',
    'Change a tween',
    `Changes the Properties fields of the tweens touched by the range. Give at least one field. ${RANGE_TEXT} One Undo step (Frame Property).`,
    CHANGES,
    { document: DOCUMENT, ...RANGE, ...TWEEN_FIELDS },
  ),
  tool(
    'remove_tween',
    'Remove a tween',
    `Removes the tweens touched by the range (Remove Tween). ${RANGE_TEXT} One Undo step (Remove Tween).`,
    DESTROYS,
    { document: DOCUMENT, ...RANGE },
  ),
  tool(
    'go_to_frame',
    'Go to a frame',
    'Moves the playhead to a frame, like clicking the Timeline ruler. With scene it switches to that scene first (leaving a symbol being edited). No Undo step.',
    NAVIGATES,
    { document: DOCUMENT, frame: frameNumber('Frame number, starting at 1.'), scene: { type: 'string', description: 'Scene name. Default: the scene or symbol being edited.' } },
    ['frame'],
  ),
  tool('play', 'Play the timeline', 'Starts playing the timeline of the front document (Control > Play). It does not change the document. A timeline of one frame does not play.', NAVIGATES, {}),
  tool('stop', 'Stop the timeline', 'Stops the playback (Control > Stop). It does not change the document.', NAVIGATES, {}),
  tool(
    'set_document_properties',
    'Set document properties',
    'Sets the stage size (pixels, 1 to 2880), the frame rate (0.01 to 120) and the background color of the front document, like the OK of Modify > Document. Give at least one. One Undo step (Modify FLA Document); it does not stop a running playback.',
    CHANGES,
    {
      document: DOCUMENT,
      width: { type: 'number', description: 'Stage width in pixels, 1 to 2880.' },
      height: { type: 'number', description: 'Stage height in pixels, 1 to 2880.' },
      frameRate: { type: 'number', description: 'Frames per second, 0.01 to 120.' },
      backgroundColor: { type: 'string', description: 'Background color as #rgb or #rrggbb (always opaque).' },
    },
  ),
];

const TIMELINE_NAMES: ReadonlySet<string> = new Set(MCP_TIMELINE_TOOLS.map((t) => t.name));
export const isTimelineTool = (name: string): name is McpTimelineToolName => TIMELINE_NAMES.has(name);
