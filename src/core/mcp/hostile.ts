// Argumentos hostis do MCP: os valores, o começo, uma chamada que dá certo para cada ferramenta, a matriz por ferramenta e o sorteio das sequências com
// semente. Só os testes (`hostile.test.ts`) e a rodada longa (`npm run mcp-fuzz`) usam este módulo. Puro: o sorteio só usa o `rand` que recebe.
import { createDocument, FACTORY_DOCUMENT_DEFAULTS } from '../document';
import type { DocumentEditorState } from '../openDocuments';
import type { FontEnvironment } from '../text/fonts';
import type { McpBusy } from './edit';
import type { McpToolName } from './editTools';
import { bytesToBase64 } from '../base64';
import { gifOf, jpegOf, pngOf } from './imageFixtures';
import { createMcpHarness } from './harness';
import { editorOf } from './mcpFixtures';
import type { JsonSchemaProperty, McpToolDefinition } from './protocol';
import { runReadTool } from './read';
import { newPresentation } from '../screenEdit';
import { isSlideTool } from './slideTools';
import type { McpWorld } from './world';

export interface HostileValue {
  readonly label: string;
  readonly value: unknown;
}

const HUGE_TEXT = 'W'.repeat(1_000_000);

/**
 * Por tipo, na ordem: número (null, NaN, Infinity, -Infinity, 1e300, -1e300, -0); texto ('', 1.000.000 de 'W'); tipo trocado ([1, 2], {}, true, '12'); referência (999, -1,
 * 'Nope', 'Locked'). Labels curtos para o nome do caso.
 */
export const HOSTILE_VALUES: readonly HostileValue[] = [
  { label: 'null', value: null },
  { label: 'NaN', value: NaN },
  { label: '+Inf', value: Infinity },
  { label: '-Inf', value: -Infinity },
  { label: '1e300', value: 1e300 },
  { label: '-1e300', value: -1e300 },
  { label: '-0', value: -0 },
  { label: 'vazio', value: '' },
  { label: 'enorme', value: HUGE_TEXT },
  { label: 'array', value: [1, 2] },
  { label: 'objeto', value: {} },
  { label: 'true', value: true },
  { label: 'texto-número', value: '12' },
  { label: '999', value: 999 },
  { label: '-1', value: -1 },
  { label: 'Nope', value: 'Nope' },
  { label: 'Locked', value: 'Locked' },
];

/** Chaves com nome de propriedade de objeto (montadas como chave própria, o que o JSON.parse faz): argumento desconhecido. */
export const HOSTILE_KEYS: readonly string[] = ['__proto__', 'constructor', 'toString'];

// ---- O começo ----

/** Os ids das camadas do começo (a de cima é a "Layer 1" do documento novo, as outras entram na ordem em que o começo as cria). */
export const START_IDS = { top: 'layer-1', locked: 'layer-2', bottom: 'layer-3' } as const;

const FILL = (color: string) => ({ color });

/**
 * O começo, montado pelo MCP: camadas Top, Locked (com um retângulo, travada no fim) e Bottom, 20 quadros; em Top um retângulo com traço, um Drawing Object e um texto;
 * em Bottom uma oval e um Shape Tween de 1 a 10; quadro 1; select_all de pé (Top e Bottom). O mesmo editor (congelado) para quem pedir com o mesmo `fonts`.
 */
const starts = new WeakMap<FontEnvironment, DocumentEditorState>();
export function hostileStart(fonts: FontEnvironment): DocumentEditorState {
  const known = starts.get(fonts);
  if (known) return known;
  const h = createMcpHarness(editorOf(createDocument('Untitled-1')), { fonts });
  const steps: readonly (readonly [string, Record<string, unknown>])[] = [
    ['set_layer', { layer: 0, name: 'Top' }],
    ['insert_frames', { layer: 'Top', frame: 2, endFrame: 20 }],
    ['insert_layer', { index: 1, name: 'Locked' }],
    ['insert_layer', { index: 2, name: 'Bottom' }],
    ['draw_rectangle', { x: 20, y: 20, width: 100, height: 60, fill: FILL('#ff0000'), stroke: { color: '#000000', thickness: 2 }, layer: 'Top' }],
    ['draw_rectangle', { x: 150, y: 20, width: 60, height: 60, fill: FILL('#0000ff'), stroke: null, objectDrawing: true, layer: 'Top' }],
    ['add_text', { x: 20, y: 130, text: 'Hello', layer: 'Top' }],
    ['draw_rectangle', { x: 300, y: 20, width: 50, height: 50, fill: FILL('#ffaa00'), stroke: null, layer: 'Locked' }],
    ['set_layer', { layer: 'Locked', locked: true }],
    ['draw_oval', { x: 20, y: 200, width: 80, height: 60, fill: FILL('#00aa00'), stroke: null, layer: 'Bottom' }],
    ['insert_keyframe', { layer: 'Bottom', frame: 10 }],
    ['create_tween', { type: 'shape', layer: 'Bottom', frame: 1 }],
    ['go_to_frame', { frame: 1 }],
    ['select_all', {}],
  ];
  for (const [name, args] of steps) {
    const { result } = h.call(name, args);
    if (result.isError) throw new Error(`hostileStart: ${name} falhou: ${result.content[0]?.type === 'text' ? result.content[0].text : ''}`);
  }
  const start = h.editor();
  starts.set(fonts, start);
  return start;
}

// ---- Uma chamada que dá certo, para cada ferramenta ----

const DIR = 'C:\\flush-hostile';

/** O SVG do import_svg do começo (e do sorteio): um retângulo, um círculo com traço e um caminho com curva. */
const SAMPLE_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80"><rect width="30" height="20" fill="#f00"/><circle cx="50" cy="40" r="15" fill="#00f" stroke="#000" stroke-width="2"/><path d="M10 70 C 30 40 60 90 90 60" fill="none" stroke="#0a0"/></svg>';
/** O DXF do import_dxf do começo (e do sorteio): uma linha, um círculo e um texto. */
const SAMPLE_DXF = ['0','SECTION','2','HEADER','9','$EXTMIN','10','0','20','0','9','$EXTMAX','10','100','20','100','0','ENDSEC','0','SECTION','2','ENTITIES','0','LINE','8','0','62','1','10','0','20','0','11','100','21','50','0','CIRCLE','10','50','20','50','40','20','0','TEXT','10','10','20','10','40','5','1','Oi','0','ENDSEC','0','EOF',''].join('\n');
/** Os DXF do sorteio: bom, sem extensões, malformado, binário e vazio. */
const DXF_TEXTS = [SAMPLE_DXF, SAMPLE_DXF.replace('$EXTMAX', '$X'), '0\nSECTION\n2\nENTITIES\n0\nLINE\n10\nabc', 'AutoCAD Binary DXF\r\n\x1a\x00', ''];
/** Os SVG do sorteio: bom, com o que não é lido (as notas), malformado, sem nada e com o viewBox que desliga o desenho. */
const SVG_TEXTS = [SAMPLE_SVG, '<svg><text>a</text><rect width="5" height="5" stroke="red" stroke-dasharray="2"/></svg>', '<svg><g></svg>', '<svg/>', '<svg viewBox="0 0 0 0"><rect width="1" height="1"/></svg>'];

/** As imagens do sorteio do import_image: PNG, JPEG, GIF de dois quadros, nome trocado, cortada, base64 inválido, vazia e caminhos. */
const IMAGE_ARGS: readonly Readonly<Record<string, unknown>>[] = [
  { data: bytesToBase64(pngOf(4, 3)), name: 'sample.png' },
  { data: bytesToBase64(jpegOf(8, 6)), name: 'sample.jpg' },
  { data: bytesToBase64(gifOf(4, 4, 2)), name: 'sample.gif' },
  { data: bytesToBase64(jpegOf(8, 6)), name: 'sample.png' },
  { data: bytesToBase64(pngOf(4, 3).subarray(0, 40)), name: 'cut.png' },
  { data: 'abc', name: 'bad.png' },
  { data: '', name: 'empty.png' },
  { path: 'C:\\flush-hostile\\b.png' },
  { path: 'relative.png' },
  { path: 'C:\\flush-hostile\\CON.png' },
];

/**
 * O começo dos slides: presentation > first (> child), second (deslocado) e um símbolo e um som na Library, com um retângulo em "first", que é o atual. O mesmo editor para
 * o mesmo `fonts`.
 */
const slideStarts = new WeakMap<FontEnvironment, DocumentEditorState>();
export function hostileSlidesStart(fonts: FontEnvironment): DocumentEditorState {
  const known = slideStarts.get(fonts);
  if (known) return known;
  const base = newPresentation('Untitled-1', FACTORY_DOCUMENT_DEFAULTS);
  const sound = { kind: 'sound', id: 'media-1', name: 'beep.wav', rate: 2, bits: 16, stereo: false, sampleCount: 4, samples: new Uint8Array(8) } as const;
  const h = createMcpHarness(editorOf({ ...base, media: [sound] }), { fonts });
  const steps: readonly (readonly [string, Record<string, unknown>])[] = [
    ['rename_slide', { name: 'first' }],
    ['draw_rectangle', { x: 20, y: 20, width: 100, height: 60, fill: FILL('#ff0000'), stroke: null }],
    ['insert_slide', { name: 'second' }],
    ['draw_oval', { x: 40, y: 40, width: 80, height: 60, fill: FILL('#00aa00'), stroke: null }],
    ['select_all', {}],
    ['convert_to_symbol', { name: 'Ball', type: 'graphic' }],
    ['select_slide', { slide: 'first' }],
    ['insert_slide', { into: 'first', name: 'child' }],
    ['select_slide', { slide: 'first' }],
    ['insert_frames', { frame: 2, endFrame: 5 }],
    ['deselect', {}],
  ];
  for (const [name, args] of steps) {
    const { result } = h.call(name, args);
    if (result.isError) throw new Error(`hostileSlidesStart: ${name} falhou: ${result.content[0]?.type === 'text' ? result.content[0].text : ''}`);
  }
  const editor = h.editor();
  const tree = editor.real.screens!;
  const screens = tree.screens.map((s) => (s.name === 'second' ? { ...s, matrix: { ...s.matrix, tx: 100, ty: 50 } } : s));
  const start = { ...editor, real: { ...editor.real, screens: { ...tree, screens } } };
  slideStarts.set(fonts, start);
  return start;
}

/** O começo de cada ferramenta: as de slides pedem uma apresentação. */
export const startFor = (tool: McpToolName, fonts: FontEnvironment): DocumentEditorState => (isSlideTool(tool) ? hostileSlidesStart(fonts) : hostileStart(fonts));

/** Uma chamada que dá certo no começo, para cada uma das 61 (o Record obriga ferramenta nova a entrar). */
export const MCP_VALID_ARGS: Readonly<Record<McpToolName, Readonly<Record<string, unknown>>>> = {
  list_documents: {},
  get_document: {},
  list_scenes: {},
  get_timeline: {},
  list_library: {},
  get_frame_objects: {},
  get_selection: {},
  capture_stage: { width: 100 },
  draw_rectangle: { x: 10, y: 10, width: 20, height: 20, fill: FILL('#00ff00'), stroke: null },
  draw_oval: { x: 10, y: 10, width: 40, height: 30 },
  draw_line: { from: [0, 0], to: [50, 50] },
  draw_path: { start: [0, 0], segments: [{ to: [50, 0] }, { to: [50, 50] }], closed: true, fill: FILL('#ff0000') },
  add_text: { x: 10, y: 10, text: 'Hi' },
  select_objects: { ids: [`${START_IDS.top}/1/shape`] },
  select_rect: { x: 0, y: 0, width: 100, height: 100 },
  select_all: {},
  deselect: {},
  set_fill: { color: '#00ff00' },
  set_stroke: { thickness: 3 },
  move_selection: { dx: 5, dy: 5 },
  transform_selection: { scaleX: 110 },
  delete_selection: {},
  group_selection: {},
  ungroup_selection: {},
  break_apart: {},
  convert_to_symbol: { name: 'Sym', type: 'graphic' },
  import_svg: { svg: SAMPLE_SVG },
  import_dxf: { dxf: SAMPLE_DXF },
  import_image: { data: bytesToBase64(pngOf(4, 3)), name: 'sample.png' },
  insert_layer: { name: 'New' },
  delete_layer: { layer: 'Bottom' },
  set_layer: { layer: 0, name: 'Renamed' },
  move_layer: { layer: 'Bottom', position: 'top' },
  insert_frames: { layer: 0, frame: 5, endFrame: 6 },
  insert_keyframe: { layer: 0, frame: 5 },
  remove_frames: { layer: 0, frame: 15, endFrame: 16 },
  clear_keyframe: { layer: 'Bottom', frame: 10 },
  set_frame_label: { layer: 0, frame: 1, name: 'start' },
  // O começo não tem som: Sync e Repeat valem sem item.
  set_frame_sound: { layer: 0, frame: 1, sync: 'stream', repeat: 3 },
  create_tween: { type: 'classic', layer: 'Top', frame: 1 },
  set_tween: { layer: 'Bottom', frame: 1, ease: 50 },
  remove_tween: { layer: 'Bottom', frame: 1 },
  go_to_frame: { frame: 5 },
  play: {},
  stop: {},
  set_document_properties: { width: 400 },
  new_document: { width: 300 },
  open_document: { path: `${DIR}\\a.nfl` },
  save_document: { path: `${DIR}\\a.nfl` },
  close_document: { document: 1, discard: true },
  export_image: { path: `${DIR}\\a.png` },
  export_movie: { path: `${DIR}\\a.gif` },
  export_html: { path: `${DIR}\\a.html` },
  list_fonts: {},
  load_font: { path: `${DIR}\\a.ttf` },
  list_slides: {},
  insert_slide: { name: 'added' },
  select_slide: { slide: 'second' },
  rename_slide: { name: 'renamed' },
  move_slide: { slide: 'child', before: 'second' },
  delete_slide: { slide: 'second' },
};

/**
 * Chamadas que preparam a seleção antes da ferramenta que só age sobre uma camada (Group, Ungroup e Break Apart recusam a seleção em várias camadas, que é a do
 * começo). Sem entrada = a ferramenta age sobre o começo como ele é.
 */
export const MCP_VALID_SETUP: Readonly<Partial<Record<McpToolName, readonly { readonly name: McpToolName; readonly args: Readonly<Record<string, unknown>> }[]>>> = {
  group_selection: [{ name: 'select_objects', args: { ids: [`${START_IDS.top}/1/shape`, `${START_IDS.top}/1/0`] } }],
  ungroup_selection: [{ name: 'select_objects', args: { ids: [`${START_IDS.top}/1/0`] } }],
  break_apart: [{ name: 'select_objects', args: { ids: [`${START_IDS.top}/1/1`] } }],
};

// ---- A matriz ----

export interface HostileCase {
  readonly tool: McpToolName;
  readonly label: string;
  readonly args: Readonly<Record<string, unknown>>;
}

const BASE_NESTED: Readonly<Record<string, Readonly<Record<string, unknown>>>> = { fill: { color: '#ff0000' }, stroke: { color: '#000000' } };

/** `args` com a chave própria `key` (defineProperty: `__proto__` vira chave de verdade, como a do JSON.parse, e não o protótipo). */
function withOwnKey(args: Readonly<Record<string, unknown>>, key: string, value: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = { ...args };
  Object.defineProperty(out, key, { value, enumerable: true, configurable: true, writable: true });
  return out;
}

/** Os valores do 1º item de uma lista: a base com o item 0 trocado (uma lista nova se a base não tem). */
function firstItemOf(base: unknown, schema: JsonSchemaProperty, hostile: unknown): unknown[] {
  const list = Array.isArray(base) ? [...base] : Array.from({ length: Math.max(1, schema.minItems ?? 1) }, () => 5);
  list[0] = hostile;
  return list;
}

/**
 * Sobre MCP_VALID_ARGS[def.name]: cada propriedade do inputSchema com cada HOSTILE_VALUES ('x=NaN'); cada propriedade de um objeto aninhado (fill, stroke: 'fill.alpha=-0',
 * sobre { color: '#ff0000' }); o 1º item de cada array ('ids[0]=enorme', 'cornerRadii[0]=1e300', 'from[0]=-Inf'); em draw_path, segments[0].to[0], segments[0].control[0] e
 * segments[0].controls[0][0]; e cada HOSTILE_KEYS ('chave __proto__'). `given` troca argumentos da chamada válida (o export_image em outro formato).
 */
export function hostileCases(def: McpToolDefinition, given?: Readonly<Record<string, unknown>>): HostileCase[] {
  const tool = def.name as McpToolName;
  const base = given ? { ...MCP_VALID_ARGS[tool], ...given } : MCP_VALID_ARGS[tool];
  const cases: HostileCase[] = [];
  const add = (label: string, args: Readonly<Record<string, unknown>>) => cases.push({ tool, label, args });
  for (const [key, schema] of Object.entries(def.inputSchema.properties)) {
    for (const h of HOSTILE_VALUES) add(`${key}=${h.label}`, { ...base, [key]: h.value });
    const kinds = Array.isArray(schema.type) ? (schema.type as readonly string[]) : [schema.type as string];
    if (kinds.includes('object') && schema.properties) {
      for (const inner of Object.keys(schema.properties)) {
        for (const h of HOSTILE_VALUES) add(`${key}.${inner}=${h.label}`, { ...base, [key]: { ...BASE_NESTED[key], [inner]: h.value } });
      }
    }
    if (kinds.includes('array')) {
      for (const h of HOSTILE_VALUES) add(`${key}[0]=${h.label}`, { ...base, [key]: firstItemOf(base[key], schema, h.value) });
    }
  }
  if (tool === 'draw_path') {
    const rest = Array.isArray(base.segments) ? base.segments.slice(1) : [];
    for (const h of HOSTILE_VALUES) {
      add(`segments[0].to[0]=${h.label}`, { ...base, segments: [{ to: [h.value, 5] }, ...rest] });
      add(`segments[0].control[0]=${h.label}`, { ...base, segments: [{ to: [50, 0], control: [h.value, 5] }, ...rest] });
      add(`segments[0].controls[0][0]=${h.label}`, { ...base, segments: [{ to: [50, 0], controls: [[h.value, 5], [5, 5]] }, ...rest] });
    }
  }
  for (const key of HOSTILE_KEYS) add(`chave ${key}`, withOwnKey(base, key, 1));
  return cases;
}

// ---- Id inexistente, índice fora do intervalo e camada travada ----

export interface ReferenceCase {
  readonly tool: McpToolName;
  readonly label: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly message: string;
}

const BOX = { x: 0, y: 0, width: 10, height: 10 };

/** Id inexistente, índice fora do intervalo e camada travada, cada um com a mensagem exata da recusa (sobre o começo). */
export const REFERENCE_CASES: readonly ReferenceCase[] = [
  { tool: 'get_document', label: 'documento inexistente', args: { document: 999 }, message: 'Document 999 is not open.' },
  { tool: 'draw_rectangle', label: 'documento inexistente na edição', args: { ...BOX, document: 999 }, message: 'Document 999 is not open.' },
  { tool: 'select_objects', label: 'objeto inexistente', args: { ids: ['layer-99/1/shape'] }, message: 'Object "layer-99/1/shape" is not on frame 1.' },
  { tool: 'select_objects', label: 'id malformado', args: { ids: ['nope'] }, message: 'Object id "nope" is not valid.' },
  { tool: 'capture_stage', label: 'símbolo inexistente', args: { symbol: 'Nope' }, message: 'Symbol "Nope" is not in the library of Untitled-1.' },
  { tool: 'get_timeline', label: 'cena inexistente', args: { scene: 'Nope' }, message: 'Scene "Nope" does not exist in Untitled-1.' },
  { tool: 'get_frame_objects', label: 'camada fora (leitura)', args: { layer: 99 }, message: 'Layer 99 does not exist (0 to 2).' },
  { tool: 'delete_layer', label: 'camada fora (Timeline)', args: { layer: 99 }, message: 'Layer 99 does not exist (0 to 2).' },
  { tool: 'insert_layer', label: 'índice fora', args: { index: 99 }, message: 'Layer index 99 is out of range (0 to 3).' },
  { tool: 'get_frame_objects', label: 'quadro fora (leitura)', args: { frame: 9999 }, message: 'Frame 9999 is outside the timeline (1 to 20).' },
  { tool: 'go_to_frame', label: 'quadro fora (go_to_frame)', args: { frame: 9999 }, message: 'Frame 9999 is outside the timeline (1 to 20).' },
  { tool: 'draw_rectangle', label: 'camada travada pelo nome', args: { ...BOX, layer: 'Locked' }, message: 'Layer "Locked" is locked.' },
  { tool: 'draw_rectangle', label: 'camada travada pelo índice', args: { ...BOX, layer: 1 }, message: 'Layer "Locked" is locked.' },
  { tool: 'add_text', label: 'texto em camada travada', args: { x: 0, y: 0, text: 'Hi', layer: 'Locked' }, message: 'Layer "Locked" is locked.' },
  { tool: 'select_objects', label: 'objeto em camada travada', args: { ids: [`${START_IDS.locked}/1/shape`] }, message: 'Layer "Locked" is locked.' },
];

// ---- O sorteio ----

export interface RandomCall {
  readonly name: McpToolName;
  readonly args: Readonly<Record<string, unknown>>;
  readonly busy: Exclude<McpBusy, 'playing'> | null;
}

/** O peso de cada ferramenta no sorteio: desenho, seleção, edição da seleção e Timeline mais que leitura e arquivo. */
const WEIGHTS: Readonly<Record<McpToolName, number>> = {
  list_documents: 1,
  get_document: 1,
  list_scenes: 1,
  get_timeline: 1,
  list_library: 1,
  get_frame_objects: 2,
  get_selection: 1,
  capture_stage: 1,
  draw_rectangle: 8,
  draw_oval: 6,
  draw_line: 5,
  draw_path: 5,
  add_text: 4,
  select_objects: 5,
  select_rect: 5,
  select_all: 3,
  deselect: 2,
  set_fill: 4,
  set_stroke: 4,
  move_selection: 5,
  transform_selection: 4,
  delete_selection: 3,
  group_selection: 3,
  ungroup_selection: 2,
  break_apart: 3,
  convert_to_symbol: 3,
  import_svg: 2,
  import_dxf: 2,
  import_image: 2,
  insert_layer: 3,
  delete_layer: 2,
  set_layer: 4,
  move_layer: 3,
  insert_frames: 3,
  insert_keyframe: 4,
  remove_frames: 3,
  clear_keyframe: 3,
  set_frame_label: 2,
  set_frame_sound: 2,
  create_tween: 4,
  set_tween: 2,
  remove_tween: 2,
  go_to_frame: 3,
  play: 1,
  stop: 1,
  set_document_properties: 2,
  new_document: 1,
  open_document: 1,
  save_document: 1,
  close_document: 1,
  export_image: 1,
  export_movie: 1,
  export_html: 1,
  list_fonts: 1,
  load_font: 1,
  list_slides: 1,
  insert_slide: 3,
  select_slide: 4,
  rename_slide: 2,
  move_slide: 2,
  delete_slide: 2,
};
const TOOL_NAMES = Object.keys(WEIGHTS) as McpToolName[];
const TOTAL_WEIGHT = TOOL_NAMES.reduce((sum, name) => sum + WEIGHTS[name], 0);

const COLORS = ['#ff0000', '#00ff00', '#0000ff', '#000000', '#ffffff', '#ffcc00', '#f0f', '#336699'];
const WORDS = ['Hello', 'W', 'Ab\nCd', 'a b c', 'Wide  words', '1234567890', ' ', 'WWWWWWWWWWWWWWWWWWWW'];
const NAMES = ['Sky', 'Layer 9', 'Ball', 'Sym', 'x', 'A very long name for a layer or a label'];
/** Os caminhos do load_font do sorteio: de fonte, de coleção, de WOFF (o main recusa pelo conteúdo), nome reservado, relativo e com `:`. */
const FONT_PATHS = ['C:\\flush-hostile\\a.ttf', 'C:\\flush-hostile\\b.otc', 'C:\\flush-hostile\\c.woff', 'C:\\flush-hostile\\CON.ttf', 'relative.ttf', 'C:\\flush-hostile\\a:b.ttf'];
const PATHS = ['C:\\flush-hostile\\a.nfl', 'C:\\flush-hostile\\a.flu', 'C:\\flush-hostile\\b.png', 'C:\\flush-hostile\\c.gif', 'C:\\flush-hostile\\d.svg', 'C:\\flush-hostile\\f.dxf', 'C:\\flush-hostile\\e.swf', 'C:\\flush-hostile\\CON.nfl', 'C:\\flush-hostile\\a.fla', 'C:\\flush-hostile\\CON.fla', 'relative.nfl', 'C:\\flush-hostile\\a:b.png'];

/** As ferramentas do sorteio e os pontos por chamada: o argumento hostil entra em 25 % das chamadas e o `busy`, em 5 %. */
const HOSTILE_SHARE = 0.25;
const BUSY_SHARE = 0.05;

interface Dice {
  readonly rand: () => number;
  readonly int: (min: number, max: number) => number;
  readonly pick: <T>(list: readonly T[]) => T;
  readonly chance: (p: number) => boolean;
}

const diceOf = (rand: () => number): Dice => ({
  rand,
  int: (min, max) => min + Math.floor(rand() * (max - min + 1)),
  pick: (list) => list[Math.floor(rand() * list.length)]!,
  chance: (p) => rand() < p,
});

interface WorldFacts {
  /** O número de linhas da Timeline do documento da frente. */
  readonly rows: number;
  readonly names: readonly string[];
  /** Os ids de objeto do quadro atual (get_frame_objects). */
  readonly ids: readonly string[];
  /** Os nomes dos slides; vazio num documento sem slides. */
  readonly slides: readonly string[];
}

function factsOf(world: McpWorld): WorldFacts {
  const timeline = runReadTool(world, 'get_timeline', {});
  const layers = timeline?.ok ? ((timeline.value as { layers?: { name: string }[] }).layers ?? []) : [];
  const objects = runReadTool(world, 'get_frame_objects', {});
  const ids: string[] = [];
  if (objects?.ok) for (const layer of (objects.value as { layers?: { objects?: { id: string | null }[] }[] }).layers ?? []) for (const o of layer.objects ?? []) if (o.id) ids.push(o.id);
  const front = world.documents.find((d) => d.id === world.front);
  return { rows: Math.max(1, layers.length), names: layers.map((l) => l.name), ids, slides: front?.editor.real.screens?.screens.map((s) => s.name) ?? [] };
}

const coord = (d: Dice): number => d.int(-50, 600) + (d.chance(0.3) ? d.int(0, 19) / 20 : 0);
const size = (d: Dice): number => d.int(1, 300);
const point = (d: Dice): [number, number] => [coord(d), coord(d)];
const color = (d: Dice): string => d.pick(COLORS);
const layerRef = (d: Dice, f: WorldFacts): number | string => (d.chance(0.6) ? d.int(0, f.rows - 1) : d.pick(f.names.length > 0 ? f.names : NAMES));
const frame = (d: Dice): number => d.int(1, 25);

const fillArg = (d: Dice): Record<string, unknown> | null => (d.chance(0.15) ? null : { color: color(d), ...(d.chance(0.3) ? { alpha: d.int(0, 100) } : {}) });
const strokeArg = (d: Dice): Record<string, unknown> | null =>
  d.chance(0.2)
    ? null
    : { color: color(d), ...(d.chance(0.5) ? { thickness: d.pick([0.1, 1, 3, 12, 200]) } : {}), ...(d.chance(0.3) ? { style: d.pick(['hairline', 'solid', 'dashed', 'dotted', 'ragged', 'stippled', 'hatched']) } : {}) };
const paint = (d: Dice): Record<string, unknown> => ({ ...(d.chance(0.7) ? { fill: fillArg(d) } : {}), ...(d.chance(0.7) ? { stroke: strokeArg(d) } : {}), ...(d.chance(0.2) ? { objectDrawing: d.chance(0.5) } : {}) });
const onLayer = (d: Dice, f: WorldFacts): Record<string, unknown> => (d.chance(0.3) ? { layer: layerRef(d, f) } : {});

function rangeArgs(d: Dice, f: WorldFacts): Record<string, unknown> {
  const from = frame(d);
  return {
    ...(d.chance(0.7) ? { layer: layerRef(d, f) } : {}),
    ...(d.chance(0.2) ? { toLayer: layerRef(d, f) } : {}),
    frame: from,
    ...(d.chance(0.6) ? { endFrame: from + d.int(0, 6) } : {}),
  };
}

function pathArgs(d: Dice): Record<string, unknown> {
  const segments = Array.from({ length: d.int(1, 4) }, () => {
    const to = point(d);
    const kind = d.int(0, 2);
    return kind === 0 ? { to } : kind === 1 ? { to, control: point(d) } : { to, controls: [point(d), point(d)] };
  });
  const closed = d.chance(0.5);
  return { start: point(d), segments, closed, ...(closed && d.chance(0.6) ? { fill: fillArg(d) ?? { color: color(d) } } : {}), ...(d.chance(0.5) ? { stroke: strokeArg(d) } : {}), ...(d.chance(0.2) ? { objectDrawing: d.chance(0.5) } : {}) };
}

/** Os nomes de slide do sorteio: bons, repetidos sem maiúsculas, com acento e inválidos. */
const SLIDE_NAMES = ['intro', 'First', 'first', 'second', 'ação', 'slide1', 'has space', '1st'];
const slideRef = (d: Dice, f: WorldFacts): string => (f.slides.length > 0 && d.chance(0.9) ? d.pick(f.slides) : d.pick(SLIDE_NAMES));

type Generator = (d: Dice, f: WorldFacts) => Record<string, unknown>;

const GENERATORS: Readonly<Record<McpToolName, Generator>> = {
  list_documents: () => ({}),
  get_document: () => ({}),
  list_scenes: () => ({}),
  get_timeline: (d) => (d.chance(0.2) ? { scene: 'Scene 1' } : {}),
  list_library: () => ({}),
  get_frame_objects: (d, f) => ({ ...(d.chance(0.4) ? { frame: frame(d) } : {}), ...(d.chance(0.4) ? { layer: layerRef(d, f) } : {}), ...(d.chance(0.5) ? { includeEdges: d.chance(0.5) } : {}) }),
  get_selection: () => ({}),
  capture_stage: (d) => ({ ...(d.chance(0.6) ? { width: d.int(1, 600) } : {}), ...(d.chance(0.3) ? { height: d.int(1, 600) } : {}), ...(d.chance(0.3) ? { frame: frame(d) } : {}) }),
  draw_rectangle: (d, f) => ({
    x: coord(d),
    y: coord(d),
    width: size(d),
    height: size(d),
    ...(d.chance(0.3) ? (d.chance(0.5) ? { cornerRadius: d.int(-20, 40) } : { cornerRadii: [d.int(0, 30), d.int(0, 30), d.int(-30, 30), d.int(0, 30)] }) : {}),
    ...paint(d),
    ...onLayer(d, f),
  }),
  draw_oval: (d, f) => ({
    x: coord(d),
    y: coord(d),
    width: size(d),
    height: size(d),
    ...(d.chance(0.3) ? { startAngle: d.int(0, 360), endAngle: d.int(0, 360) } : {}),
    ...(d.chance(0.2) ? { innerRadius: d.int(0, 99) } : {}),
    ...(d.chance(0.2) ? { closePath: d.chance(0.5) } : {}),
    ...paint(d),
    ...onLayer(d, f),
  }),
  draw_line: (d, f) => ({ from: point(d), to: point(d), ...(d.chance(0.5) ? { stroke: strokeArg(d) } : {}), ...(d.chance(0.2) ? { objectDrawing: d.chance(0.5) } : {}), ...onLayer(d, f) }),
  draw_path: (d, f) => ({ ...pathArgs(d), ...onLayer(d, f) }),
  add_text: (d, f) => ({
    x: coord(d),
    y: coord(d),
    text: d.pick(WORDS),
    ...(d.chance(0.4) ? { size: d.pick([0, 1, 8, 12, 24, 60, 200]) } : {}),
    ...(d.chance(0.2) ? { bold: d.chance(0.5), italic: d.chance(0.5) } : d.chance(0.2) ? { style: d.pick(['Regular', 'Bold', 'Black']) } : {}),
    ...(d.chance(0.4) ? { color: color(d) } : {}),
    ...onLayer(d, f),
  }),
  select_objects: (d, f) => ({
    ids: Array.from({ length: d.int(1, 3) }, () => (f.ids.length > 0 && d.chance(0.9) ? d.pick(f.ids) : `${START_IDS.top}/1/shape`)),
    ...(d.chance(0.3) ? { add: d.chance(0.5) } : {}),
  }),
  select_rect: (d) => ({ x: coord(d), y: coord(d), width: size(d), height: size(d), ...(d.chance(0.3) ? { add: d.chance(0.5) } : {}) }),
  select_all: () => ({}),
  deselect: () => ({}),
  set_fill: (d) => (d.chance(0.2) ? { none: true } : { color: color(d), ...(d.chance(0.3) ? { alpha: d.int(0, 100) } : {}) }),
  set_stroke: (d) => (d.chance(0.15) ? { none: true } : { ...(d.chance(0.7) ? { color: color(d) } : {}), ...(d.chance(0.6) ? { thickness: d.pick([0.1, 1, 3, 12, 200]) } : { style: d.pick(['hairline', 'solid', 'dashed', 'dotted']) }) }),
  move_selection: (d) => (d.chance(0.6) ? { dx: d.int(-80, 80), dy: d.int(-80, 80) } : { x: coord(d), y: coord(d) }),
  transform_selection: (d) =>
    d.chance(0.5)
      ? { scaleX: d.pick([25, 50, 100, 150, 400]), ...(d.chance(0.5) ? { scaleY: d.pick([25, 50, 100, 150, 400]) } : {}) }
      : d.chance(0.5)
        ? { rotate: d.int(-360, 360) }
        : { skewH: d.int(-80, 80), skewV: d.int(-80, 80) },
  delete_selection: () => ({}),
  group_selection: () => ({}),
  ungroup_selection: () => ({}),
  break_apart: () => ({}),
  convert_to_symbol: (d) => ({ name: `Sym ${d.int(1, 6)}`, ...(d.chance(0.5) ? { type: d.pick(['movieClip', 'button', 'graphic']) } : {}), ...(d.chance(0.3) ? { registration: d.pick(['top-left', 'center', 'bottom-right']) } : {}) }),
  import_dxf: (d, f) => ({ ...(d.chance(0.8) ? { dxf: d.pick(DXF_TEXTS) } : { path: d.pick(PATHS) }), ...(d.chance(0.3) ? { target: d.pick(['stage', 'library']) } : {}), ...onLayer(d, f) }),
  import_svg: (d, f) => ({ ...(d.chance(0.8) ? { svg: d.pick(SVG_TEXTS) } : { path: d.pick(PATHS) }), ...(d.chance(0.3) ? { target: d.pick(['stage', 'library']) } : {}), ...onLayer(d, f) }),
  import_image: (d, f) => ({ ...d.pick(IMAGE_ARGS), ...(d.chance(0.3) ? { x: coord(d), y: coord(d) } : {}), ...(d.chance(0.3) ? { width: size(d) } : {}), ...(d.chance(0.2) ? { height: size(d) } : {}), ...(d.chance(0.3) ? { target: d.pick(['stage', 'library']) } : {}), ...onLayer(d, f) }),
  insert_layer: (d, f) => ({ ...(d.chance(0.5) ? { index: d.int(0, f.rows) } : {}), ...(d.chance(0.2) ? { type: d.pick(['layer', 'folder']) } : {}), ...(d.chance(0.5) ? { name: d.pick(NAMES) } : {}) }),
  delete_layer: (d, f) => ({ layer: layerRef(d, f), ...(d.chance(0.3) ? { confirm: true } : {}) }),
  set_layer: (d, f) => {
    const kind = d.int(0, 4);
    return {
      layer: layerRef(d, f),
      ...(kind === 0 ? { name: d.pick(NAMES) } : kind === 1 ? { visible: d.chance(0.5) } : kind === 2 ? { locked: d.chance(0.5) } : kind === 3 ? { outline: d.chance(0.5) } : { type: d.pick(['normal', 'mask', 'masked', 'guide', 'guided', 'folder']) }),
      ...(d.chance(0.3) ? { confirm: true } : {}),
    };
  },
  move_layer: (d, f) => {
    const kind = d.int(0, 2);
    return { layer: layerRef(d, f), ...(kind === 0 ? { after: layerRef(d, f) } : kind === 1 ? { into: layerRef(d, f) } : { position: d.pick(['top', 'bottom']) }) };
  },
  insert_frames: rangeArgs,
  insert_keyframe: (d, f) => ({ ...rangeArgs(d, f), ...(d.chance(0.3) ? { blank: d.chance(0.5) } : {}) }),
  remove_frames: rangeArgs,
  clear_keyframe: rangeArgs,
  set_frame_sound: (d, f) => ({
    ...(d.chance(0.7) ? { layer: layerRef(d, f) } : {}),
    frame: frame(d),
    ...(d.chance(0.5) ? { name: d.pick(['', 'nada.wav', 'media-1', 'media-2']) } : {}),
    ...(d.chance(0.5) ? { sync: d.pick(['event', 'start', 'stop', 'stream']) } : {}),
    ...(d.chance(0.3) ? { loop: d.chance(0.5) } : {}),
    ...(d.chance(0.4) ? { repeat: d.pick([0, 1, 3, 32767, 65535]) } : {}),
    ...(d.chance(0.3) ? { effect: d.pick(['none', 'left', 'right', 'fadeRight', 'fadeLeft', 'fadeIn', 'fadeOut', 'custom']) } : {}),
    ...(d.chance(0.2) ? { in: d.pick([0, 0.25, 1, 97391]) } : {}),
    ...(d.chance(0.2) ? { out: d.pick([0, 0.5, 2, 97391]) } : {}),
    ...(d.chance(0.3) ? { envelope: d.pick([[{ time: 0, left: 100, right: 100 }], [{ time: 0, left: 0, right: 200 }, { time: 1, left: 50, right: 50 }], [{ time: 2, left: 1, right: 1 }, { time: 1, left: 1, right: 1 }]]) } : {}),
  }),
  set_frame_label: (d, f) => ({ ...(d.chance(0.7) ? { layer: layerRef(d, f) } : {}), frame: frame(d), name: d.pick(['start', '', '//note', 'end']), ...(d.chance(0.3) ? { type: d.pick(['name', 'comment', 'anchor']) } : {}) }),
  create_tween: (d, f) => ({
    type: d.pick(['shape', 'classic']),
    ...rangeArgs(d, f),
    ...(d.chance(0.3) ? { ease: d.int(-100, 100) } : {}),
    ...(d.chance(0.2) ? { rotate: d.pick(['none', 'auto', 'cw', 'ccw']) } : {}),
  }),
  set_tween: (d, f) => ({ ...rangeArgs(d, f), ease: d.int(-100, 100), ...(d.chance(0.2) ? { scale: d.chance(0.5) } : {}) }),
  remove_tween: rangeArgs,
  go_to_frame: (d) => ({ frame: frame(d), ...(d.chance(0.1) ? { scene: 'Scene 1' } : {}) }),
  play: () => ({}),
  stop: () => ({}),
  set_document_properties: (d) => ({ ...(d.chance(0.6) ? { width: d.int(1, 1200) } : {}), ...(d.chance(0.4) ? { height: d.int(1, 900) } : {}), ...(d.chance(0.4) ? { frameRate: d.pick([1, 12, 24, 30, 120]) } : {}), ...(d.chance(0.4) ? { backgroundColor: color(d) } : { width: 550 }) }),
  new_document: (d) => (d.chance(0.5) ? { width: d.int(1, 800) } : {}),
  open_document: (d) => ({ path: d.pick(PATHS) }),
  save_document: (d) => ({ path: d.pick(PATHS), ...(d.chance(0.3) ? { overwrite: true } : {}) }),
  close_document: (d) => ({ ...(d.chance(0.5) ? { document: 1 } : {}), ...(d.chance(0.6) ? { discard: d.chance(0.7) } : {}) }),
  export_image: (d) => ({ path: d.pick(PATHS), ...(d.chance(0.3) ? { width: d.int(1, 600) } : {}), ...(d.chance(0.2) ? { frame: frame(d) } : {}) }),
  export_movie: (d) => ({ path: d.pick(PATHS), ...(d.chance(0.2) ? { overwrite: true } : {}) }),
  export_html: (d) => ({ path: d.pick(PATHS), ...(d.chance(0.2) ? { overwrite: true } : {}), ...(d.chance(0.3) ? { fitToWindow: d.chance(0.5) } : {}), ...(d.chance(0.3) ? { includeSound: d.chance(0.5) } : {}) }),
  list_fonts: (d) => (d.chance(0.5) ? { source: d.pick(['installed', 'loaded', 'device']) } : {}),
  load_font: (d) => ({ path: d.pick(FONT_PATHS) }),
  list_slides: () => ({}),
  insert_slide: (d, f) => ({ ...(d.chance(0.5) ? (d.chance(0.5) ? { after: slideRef(d, f) } : { into: slideRef(d, f) }) : {}), ...(d.chance(0.4) ? { name: d.pick(SLIDE_NAMES) } : {}) }),
  select_slide: (d, f) => ({ slide: slideRef(d, f) }),
  rename_slide: (d, f) => ({ ...(d.chance(0.5) ? { slide: slideRef(d, f) } : {}), name: d.pick(SLIDE_NAMES) }),
  move_slide: (d, f) => ({ slide: slideRef(d, f), [d.pick(['before', 'after', 'into'])]: slideRef(d, f) }),
  delete_slide: (d, f) => ({ slide: slideRef(d, f) }),
};

/** Troca um argumento por um valor hostil: um do nível de cima, um campo aninhado de objeto, o 1º item de uma lista, ou uma chave de nome de propriedade. */
function spoil(d: Dice, args: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...args };
  if (d.chance(0.12)) return withOwnKey(out, d.pick(HOSTILE_KEYS), 1);
  const hostile = d.pick(HOSTILE_VALUES).value;
  const keys = Object.keys(out);
  if (keys.length === 0) return withOwnKey(out, d.pick(['x', 'layer', 'frame', 'document']), hostile);
  const key = d.pick(keys);
  const value = out[key];
  if (typeof value === 'object' && value !== null && !Array.isArray(value) && Object.keys(value).length > 0 && d.chance(0.6)) {
    const inner = d.pick(Object.keys(value));
    out[key] = { ...(value as Record<string, unknown>), [inner]: hostile };
  } else if (Array.isArray(value) && value.length > 0 && d.chance(0.6)) {
    const list = [...value];
    const at = d.int(0, list.length - 1);
    const item: unknown = list[at];
    // O item de uma lista de objetos (os segmentos do caminho): o campo `to` do item, ou o item inteiro.
    if (typeof item === 'object' && item !== null && !Array.isArray(item) && d.chance(0.6)) list[at] = { ...(item as Record<string, unknown>), to: hostile };
    else list[at] = hostile;
    out[key] = list;
  } else out[key] = hostile;
  return out;
}

/**
 * Uma chamada sorteada (só por `rand`): a ferramenta com peso (desenho, seleção, edição da seleção e Timeline mais que leitura e arquivo), argumentos válidos tirados do mundo (ids
 * do get_frame_objects, camadas 0 a n, quadros 1 a 25, coordenadas de -50 a 600, cores de uma lista); draw_path com 1 a 4 segmentos; com 25 % um argumento (ou um campo aninhado)
 * trocado por um HOSTILE_VALUES ou uma HOSTILE_KEYS; com 5 % um busy ('drag', 'modal' ou 'textEdit').
 */
export function randomCall(rand: () => number, world: McpWorld): RandomCall {
  const d = diceOf(rand);
  let at = rand() * TOTAL_WEIGHT;
  let name = TOOL_NAMES[0]!;
  for (const n of TOOL_NAMES) {
    at -= WEIGHTS[n];
    if (at < 0) {
      name = n;
      break;
    }
  }
  const valid = GENERATORS[name](d, factsOf(world));
  const args = d.chance(HOSTILE_SHARE) ? spoil(d, valid) : valid;
  const busy = d.chance(BUSY_SHARE) ? d.pick(['drag', 'modal', 'textEdit'] as const) : null;
  return { name, args, busy };
}

