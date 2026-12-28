// As ferramentas MCP de edição: despacho, recusas, seleção e edição da seleção do documento da frente. Cada uma roda o mesmo
// caminho do core que a ferramenta, o Properties, o painel Transform ou o menu Modify usam, e devolve o que o App aplica (McpEdit): o passo de
// Desfazer (StepAction), o view novo, a seleção e a camada atual. Nada aqui muda o documento recebido nem o editor. Puro.
import { frameContentAt, keyframeAt, setFrameContent, type Doc } from '../document';
import { frameSelectionOf, groupSelection, breakApartSelection, groupsOnly, placeFrameSelection, ungroupEnabled, type FrameSelection } from '../group';
import { STEP_ACTIONS, paintStepActions, type StepAction } from '../historyPanel';
import { isFolder } from '../layers';
import { libraryFoldersOf, checkLibraryName } from '../library';
import {
  commitStageSelection,
  deleteStageSelection,
  marqueeOnLayers,
  moveStageSelection,
  moveStageSelectionTo,
  repaintStageSelection,
  selectAllOnLayers,
  stageSelectionChanged,
} from '../multiLayer';
import { stageShownDoc } from '../looping';
import { quantize } from '../geometry';
import type { DocumentEditorState } from '../openDocuments';
import type { ReplayOp } from '../replayOp';
import type { ToolbarPaint } from '../repaint';
import { isMultiLayer, partOn, placeStageSelection, reliftParts, selectAll, stageParts, unionParts, type PlacedSelection, type StagePart } from '../selection';
import { FACTORY_CONVERT_DEFAULTS, convertEnabled, convertToSymbol, nameTakenText, suggestedSymbolName, type RegistrationPoint } from '../symbol';
import { libraryOf } from '../symbol';
import { applyTextProps, textTarget } from '../text/textFlow';
import type { FontEnvironment } from '../text/fonts';
import type { DxfRead } from '../dxf/dxfImport';
import type { ImportedImage } from '../importMedia';
import type { SvgRead } from '../svg/svgImport';
import type { TextToolAttributes } from '../text/textTool';
import { parseTransformField, targetValues, transformEditText, transformPanelEdit, transformPanelView, type TransformField } from '../transformPanel';
import { fillChange, readPoint, strokeChanges } from './args';
import { addText, drawLine, drawOval, drawPath, drawRectangle, type DrawTarget } from './draw';
import { importDxfTool } from './importDxf';
import { importImageTool } from './importImage';
import { importSvgTool } from './importSvg';
import { MCP_EDIT_TOOLS, isEditTool } from './editTools';
import type { McpToolResult } from './protocol';
import { getSelection } from './read';
import { checkToolArguments } from './tools';
import { editorView, failOutcome, nestingTooDeepText, nestsTooDeepIn, objectIdAt, okOutcome, resolveDocument, type McpOutcome, type McpWorld } from './world';
import { APP_NAME } from '../packaging';

type Args = Readonly<Record<string, unknown>>;

/** O que impede o MCP de mexer agora, como a interface impede o gesto. */
export type McpBusy = 'modal' | 'drag' | 'textEdit' | 'playing';
export const MCP_BUSY_TEXT: Readonly<Record<McpBusy, string>> = {
  modal: `A dialog is open in ${APP_NAME}. Close it first.`,
  drag: 'A mouse drag is in progress on the stage. Try again when it ends.',
  textEdit: `A text field is being edited in ${APP_NAME}. Finish editing it first (Esc).`,
  playing: 'The Timeline is playing. Stop it first.',
};
export const MCP_GROUP_SCOPE_TEXT = 'A group or drawing object is being edited in place. Leave it first (Edit > Edit All).';
/** O arquivo de `path` do import_svg como o renderer o lê antes da chamada: os bytes, ou por que não deu (o caminho não presta, ou a leitura falhou). */
export type McpSvgFile =
  | { readonly path: string; readonly bytes: Uint8Array }
  | { readonly path: string; readonly failure: 'relative' | 'path' | 'unreadable'; readonly message?: string };

/**
 * O SVG do import_svg já lido pelo renderer antes da chamada (ele precisa das faces das fontes carregadas antes de colocar o texto, então lê o SVG para saber quais): `source` é o texto de
 * `svg` ou os bytes do arquivo de `path` (a mesma referência de `svgFile.bytes`). A ferramenta usa `read` quando a fonte é a mesma e lê de novo quando não (os testes). Uma leitura só por chamada.
 */
export interface McpSvgRead {
  readonly source: string | Uint8Array;
  readonly read: SvgRead;
}

/** O arquivo de `path` do import_dxf: o mesmo formato do import_svg (os bytes, ou por que não deu). */
export type McpImportFile = McpSvgFile;

/** O DXF do import_dxf já lido pelo renderer antes da chamada (precisa das faces dos textos carregadas antes de colocá-los): `source` é o texto de `dxf` ou os bytes de `path`. Uma leitura só por chamada. */
export interface McpDxfRead {
  readonly source: string | Uint8Array;
  readonly read: DxfRead;
}

export const notFrontText = (id: number): string => `Document ${id} is not the front document; ${APP_NAME} edits only the front document.`;

/** Tudo o que não está no editor e a regra precisa: o estado do programa de agora (o App monta a cada chamada). */
export interface McpEditEnv {
  readonly toolbar: ToolbarPaint;
  readonly objectDrawing: boolean;
  /** Os atributos da Text (o Properties dela); o campo nasce Static de qualquer jeito. */
  readonly textAttrs: TextToolAttributes;
  readonly fonts: FontEnvironment;
  /** Preferences > Drawing > Contact-sensitive (o retângulo de seleção). */
  readonly contactSensitive: boolean;
  /** Segundos (Math.floor(Date.now() / 1000)) para a data do símbolo novo. */
  readonly now: number;
  readonly busy: McpBusy | null;
  /** O arquivo do `path` do import_svg, lido pelo renderer antes da chamada (ausente nas outras ferramentas). */
  readonly svgFile?: McpSvgFile;
  /** A leitura do SVG que o renderer já fez para carregar as fontes (ausente nas outras ferramentas e nos testes sem renderer). */
  readonly svgRead?: McpSvgRead;
  /** O arquivo do `path` do import_dxf, lido pelo renderer antes da chamada (ausente nas outras ferramentas). */
  readonly dxfFile?: McpImportFile;
  /** A leitura do DXF que o renderer já fez para carregar as fontes (ausente nas outras ferramentas e nos testes sem renderer). */
  readonly dxfRead?: McpDxfRead;
  /** A imagem do import_image, lida e decodificada antes da chamada (ou por que não deu). Ausente nas outras ferramentas. */
  readonly imageRead?: McpOutcome<ImportedImage>;
}

/** O item da Library que o import_image criou, com os pixels da imagem. */
export interface McpImportedItem {
  readonly id: string;
  readonly name: string;
  readonly kind: 'bitmap';
  readonly width: number;
  readonly height: number;
  /** Os bitmaps do GIF animado; ausente nas imagens de um quadro. */
  readonly frames?: number;
}

/** O resultado de uma ferramenta de edição sobre o documento da frente, para o App aplicar. Imutável. */
export interface McpEdit {
  /** O passo a gravar; null = nenhum (as de seleção). */
  readonly action: StepAction | null;
  /**
   * O view depois de soltar a seleção de antes (commitStageSelection), quando a ferramenta a soltou; o checkpoint grava este documento e a
   * seleção null, como o commit() que a interface faz antes do gesto. null = a seleção não foi solta.
   */
  readonly committed: Doc | null;
  /** O view novo (o mesmo objeto se nada mudou). */
  readonly view: Doc;
  readonly selection: PlacedSelection | null;
  /** A camada que fica atual (null = não muda). */
  readonly current: number | null;
  /** Tirar as células selecionadas da Timeline (Delete, como clearSelection). */
  readonly clearCells: boolean;
  /** O que o Replay do History repete (move e fillColor, como a interface anota). */
  readonly replay?: readonly ReplayOp[];
  /** Os ids (formato, no view novo) do que a ação criou: a forma solta da camada, o Drawing Object, o texto, o grupo, a instância. */
  readonly created: readonly string[];
  /** O símbolo novo do Convert (a Library o seleciona, como o OK da janela). */
  readonly symbolId?: string;
  /** As linhas para o painel Output (o que o import_svg não leu); o resultado as traz em `notes`. */
  readonly output?: readonly string[];
  readonly item?: McpImportedItem;
}

const bad = (text: string) => failOutcome(`Invalid arguments: ${text}.`);
const NOTHING_SELECTED = 'Nothing is selected.';

/** O que a ferramenta deixa: nada mudou no documento (só a seleção, ou nada). */
const selectionEdit = (view: Doc, selection: PlacedSelection | null, current: number | null): McpOutcome<McpEdit> =>
  okOutcome({ action: null, committed: null, view, selection, current, clearCells: false, created: [] });

// ---- Seleção ----

/** O id "<layer.id>/<keyframe>/shape" ou ".../<i>" separado em camada, keyframe e o quê. */
function parseObjectId(id: string): { layerId: string; keyframe: number; what: 'shape' | number } | 'nested' | null {
  const m = /^(.+)\/(\d+)\/(shape|\d+)(\.[\w.]+)?$/.exec(id);
  if (!m) return null;
  if (m[4] !== undefined) return 'nested';
  return { layerId: m[1]!, keyframe: Number(m[2]), what: m[3] === 'shape' ? 'shape' : Number(m[3]) };
}

interface Picked {
  shape: boolean;
  groups: Set<number>;
}

/** a ordem dos ids dá o primeiro erro. */
function pickObjects(view: Doc, frame: number, ids: readonly string[]): McpOutcome<Map<number, Picked>> {
  const timeline = view.timelines[0]!;
  const picks = new Map<number, Picked>();
  for (const id of ids) {
    const parsed = parseObjectId(id);
    if (parsed === null) return failOutcome(`Object id "${id}" is not valid.`);
    if (parsed === 'nested') return failOutcome(`Object "${id}" is inside a group or drawing object; select "${id.replace(/(\/\d+\/(?:shape|\d+))\..*$/, '$1')}" instead.`);
    const index = timeline.layers.findIndex((l) => l.id === parsed.layerId);
    const layer = timeline.layers[index];
    const k = layer && !isFolder(layer) ? keyframeAt(layer, frame) : undefined;
    if (!layer || !k || k.start + 1 !== parsed.keyframe) return failOutcome(`Object "${id}" is not on frame ${frame + 1}.`);
    if (layer.locked) return failOutcome(`Layer "${layer.name}" is locked.`);
    if (!layer.visible) return failOutcome(`Layer "${layer.name}" is hidden.`);
    if (parsed.what === 'shape' ? k.shape.edges.length === 0 : !k.elements[parsed.what]) return failOutcome(`Object "${id}" does not exist.`);
    if (parsed.what !== 'shape' && k.elements[parsed.what]!.locked) return failOutcome(`Object "${id}" is locked (Modify > Arrange > Lock).`);
    const pick: Picked = picks.get(index) ?? { shape: false, groups: new Set<number>() };
    if (parsed.what === 'shape') pick.shape = true;
    else pick.groups.add(parsed.what);
    picks.set(index, pick);
  }
  return okOutcome(picks);
}

/** A seleção parada (sem edição pendente) que o `add` pode somar; qualquer outra é solta antes. */
const parkedFor = (sel: PlacedSelection | null, frame: number, add: boolean): PlacedSelection | null => (add && sel && sel.frame === frame && !stageSelectionChanged(sel) ? sel : null);

function selectObjects(view: Doc, sel: PlacedSelection | null, frame: number, args: Args): McpOutcome<McpEdit> {
  const picks = pickObjects(view, frame, args.ids as string[]);
  if (!picks.ok) return picks;
  const parked = parkedFor(sel, frame, args.add === true);
  const base = parked ? view : commitStageSelection(view, sel);
  const parts = new Map<number, StagePart>(stageParts(parked).map((p) => [p.layer, p]));
  for (const [layer, pick] of picks.value) {
    const content = frameContentAt(base, layer, frame)!;
    const groups = [...pick.groups].sort((a, b) => a - b);
    const mine = parked ? partOn(parked, layer, frame) : null;
    let part: FrameSelection;
    if (mine) {
      const lifted = pick.shape ? reliftParts(mine.lifted, unionParts(mine.lifted.parts, selectAll(mine.lifted.original).parts)) : mine.lifted;
      part = { lifted, groups: [...new Set([...mine.groups, ...groups])].sort((a, b) => a - b) };
    } else {
      part = pick.shape ? { lifted: selectAll(content.shape), groups } : groupsOnly(content.shape, groups);
    }
    parts.set(layer, { layer, selection: part });
  }
  const current = Math.min(...parts.keys());
  return selectionEdit(base, placeStageSelection(frame, [...parts.values()], current), current);
}

function selectRect(view: Doc, sel: PlacedSelection | null, frame: number, env: McpEditEnv, args: Args): McpOutcome<McpEdit> {
  const start = readPoint([args.x, args.y], 'x and y');
  if (!start.ok) return start;
  const end = readPoint([(args.x as number) + (args.width as number), (args.y as number) + (args.height as number)], 'x + width and y + height');
  if (!end.ok) return end;
  const parked = parkedFor(sel, frame, args.add === true);
  const base = parked ? view : commitStageSelection(view, sel);
  const rect = { left: start.value[0], top: start.value[1], right: end.value[0], bottom: end.value[1] };
  const pick = marqueeOnLayers(stageShownDoc(base, frame), frame, rect, parked, undefined, { contactSensitive: env.contactSensitive });
  return selectionEdit(base, pick.selection, pick.current);
}

function selectEverything(view: Doc, sel: PlacedSelection | null, frame: number): McpOutcome<McpEdit> {
  const base = commitStageSelection(view, sel);
  const all = selectAllOnLayers(stageShownDoc(base, frame), frame);
  return selectionEdit(base, all.selection, all.current);
}

// ---- Edição da seleção ----

const finish = (
  action: StepAction,
  view: Doc,
  selection: PlacedSelection | null,
  extra: Partial<Pick<McpEdit, 'current' | 'clearCells' | 'replay' | 'created' | 'symbolId'>> = {},
): McpOutcome<McpEdit> => okOutcome({ action, committed: null, view, selection, current: null, clearCells: false, created: [], ...extra });

function setFill(view: Doc, sel: PlacedSelection, env: McpEditEnv, args: Args): McpOutcome<McpEdit> {
  const change = fillChange(args);
  if (!change.ok) return change;
  // Texto escolhido: a cor pinta as letras (a linha Fill Color do Properties da Text).
  const state = { doc: view, session: null, selection: sel };
  if (textTarget(state, env.textAttrs, false)?.kind === 'fields') {
    if (change.value.kind !== 'fillColor') return failOutcome('The selection has no fill to change.');
    const done = applyTextProps(state, env.textAttrs, { kind: 'fillColor', color: change.value.color }, env.fonts);
    if (!done.step?.action) return failOutcome('The selection has no fill to change.');
    return finish(done.step.action, done.step.state.doc, done.step.state.selection);
  }
  const edit = repaintStageSelection(view, sel, change.value);
  if (!edit) return failOutcome('The selection has no fill to change.');
  return finish(paintStepActions(change.value)[0]!, edit.doc, edit.selection, change.value.kind === 'fillColor' ? { replay: [{ kind: 'fillColor', color: change.value.color }] } : {});
}

function setStroke(view: Doc, sel: PlacedSelection, env: McpEditEnv, args: Args): McpOutcome<McpEdit> {
  const changes = strokeChanges(env.toolbar, args);
  if (!changes.ok) return changes;
  let doc = view;
  let selection: PlacedSelection | null = sel;
  let changed = false;
  for (const change of changes.value) {
    if (!selection) break;
    const edit = repaintStageSelection(doc, selection, change);
    if (!edit) continue;
    doc = edit.doc;
    selection = edit.selection;
    changed = true;
  }
  if (!changed) return failOutcome('The selection has no stroke to change.');
  return finish(paintStepActions(changes.value[0]!)[0]!, doc, selection);
}

function moveSelection(view: Doc, sel: PlacedSelection, args: Args): McpOutcome<McpEdit> {
  const delta = args.dx !== undefined || args.dy !== undefined;
  const absolute = args.x !== undefined || args.y !== undefined;
  if (delta === absolute) return bad('use dx and dy, or x and y');
  if (delta) {
    const [dx, dy] = quantize([(args.dx as number | undefined) ?? 0, (args.dy as number | undefined) ?? 0]);
    if (dx === 0 && dy === 0) return failOutcome('Nothing changed.');
    const edit = moveStageSelection(view, sel, dx, dy);
    return finish('selection.move', edit.doc, edit.selection, { replay: [{ kind: 'move', dx, dy }], current: isMultiLayer(sel) ? edit.current : null });
  }
  const edit = moveStageSelectionTo(view, sel, args.x as number | undefined, args.y as number | undefined);
  if (!edit) return failOutcome('Nothing changed.');
  return finish(args.x !== undefined ? 'properties.position' : 'properties.positionY', edit.doc, edit.selection, { current: isMultiLayer(sel) ? edit.current : null });
}

const TRANSFORM_FIELDS: readonly (readonly [string, TransformField])[] = [
  ['scaleX', 'width'],
  ['scaleY', 'height'],
  ['rotate', 'rotate'],
  ['skewH', 'skewH'],
  ['skewV', 'skewV'],
];

function transformSelection(view: Doc, sel: PlacedSelection, args: Args): McpOutcome<McpEdit> {
  const panel = transformPanelView(view, sel);
  if (panel.kind === 'none') return failOutcome(NOTHING_SELECTED);
  if (args.rotate !== undefined && (args.skewH !== undefined || args.skewV !== undefined)) return bad('use rotate, or skewH and skewV');
  if (TRANSFORM_FIELDS.every(([key]) => args[key] === undefined)) return bad('give scaleX, scaleY, rotate, skewH or skewV');
  let target = panel.values;
  for (const [key, field] of TRANSFORM_FIELDS) {
    if (args[key] === undefined) continue;
    target = targetValues(target, field, parseTransformField(field, transformEditText(args[key] as number)), false);
  }
  const edit = transformPanelEdit(view, sel, target);
  if (!edit) return failOutcome('Nothing changed.');
  return finish('transformPanel.edit', edit.doc, edit.selection, { current: edit.current });
}

type GroupKind = 'group' | 'ungroup' | 'breakApart';
function groupCommand(editor: DocumentEditorState, view: Doc, sel: PlacedSelection, env: McpEditEnv, kind: GroupKind): McpOutcome<McpEdit> {
  if (isMultiLayer(sel)) return failOutcome('Group, Ungroup and Break Apart work on a selection in one layer.');
  const content = frameContentAt(view, sel.layer, sel.frame);
  if (!content) return failOutcome(NOTHING_SELECTED);
  const fs = frameSelectionOf(sel);
  if (kind === 'ungroup' && !ungroupEnabled(content, fs)) return failOutcome('Ungroup needs a group or drawing object selected.');
  const edit = kind === 'group' ? groupSelection(content, fs) : breakApartSelection(content, fs, env.fonts);
  if (!edit) return failOutcome(kind === 'group' ? 'Nothing to group.' : 'Nothing to break apart.');
  const next = setFrameContent(view, sel.layer, sel.frame, edit.content);
  if (kind === 'group' && nestsTooDeepIn(editor, next)) return failOutcome(nestingTooDeepText('Group'));
  const selection = edit.selection && placeFrameSelection(sel, edit.selection);
  const created = kind === 'group' ? [objectIdAt(next.timelines[0]!, sel.layer, sel.frame, edit.content.elements.length - 1)].flatMap((id) => (id ? [id] : [])) : [];
  return finish(kind === 'group' ? 'modify.group' : kind === 'ungroup' ? 'modify.ungroup' : 'modify.breakApart', next, selection, { created });
}

const REGISTRATIONS: Readonly<Record<string, RegistrationPoint>> = {
  'top-left': 'tl',
  top: 't',
  'top-right': 'tr',
  left: 'l',
  center: 'c',
  right: 'r',
  'bottom-left': 'bl',
  bottom: 'b',
  'bottom-right': 'br',
};

function convertSelection(editor: DocumentEditorState, view: Doc, sel: PlacedSelection, frame: number, env: McpEditEnv, args: Args): McpOutcome<McpEdit> {
  if (!convertEnabled(sel, frame)) return failOutcome('Nothing to convert to a symbol.');
  const name = typeof args.name === 'string' ? args.name : suggestedSymbolName(libraryOf(view), libraryFoldersOf(view));
  const verdict = checkLibraryName(view, undefined, name);
  if (verdict === 'empty') return bad('name must not be empty');
  if (verdict === 'taken') return failOutcome(nameTakenText(name));
  const type = (args.type as 'movieClip' | 'button' | 'graphic' | undefined) ?? FACTORY_CONVERT_DEFAULTS.type;
  const registration = typeof args.registration === 'string' ? REGISTRATIONS[args.registration]! : FACTORY_CONVERT_DEFAULTS.registration;
  const result = convertToSymbol(view, sel, { name, type, registration }, env.now);
  if (!result) return failOutcome('Nothing to convert to a symbol.');
  if (nestsTooDeepIn(editor, result.doc)) return failOutcome(nestingTooDeepText('Convert to Symbol'));
  const id = objectIdAt(result.doc.timelines[0]!, result.selection.layer, result.selection.frame, result.selection.groups![0]!);
  return finish('symbol.convert', result.doc, result.selection, { current: result.currentLayer, symbolId: result.symbolId, created: id ? [id] : [] });
}

// ---- Despacho ----

/**
 * Uma ferramenta de edição. null = `name` não é de edição. Ordem das conferências: argumentos (checkToolArguments + args.ts) → documento (`document`
 * que não é o da frente → notFrontText; nenhum aberto → "No document is open.") → env.busy → stage.scope (edição de grupo no lugar) → a ferramenta.
 * Lê o editor do documento da frente; nunca muta nada.
 */
export function runEditTool(world: McpWorld, env: McpEditEnv, name: string, args: Args): McpOutcome<McpEdit> | null {
  if (!isEditTool(name)) return null;
  const def = MCP_EDIT_TOOLS.find((t) => t.name === name)!;
  const invalid = checkToolArguments(def, args);
  if (invalid !== null) return failOutcome(invalid);
  const found = resolveDocument(world, args);
  if (!found.ok) return found;
  if (found.value.id !== world.front) return failOutcome(notFrontText(found.value.id));
  if (env.busy) return failOutcome(MCP_BUSY_TEXT[env.busy]);
  const editor = found.value.editor;
  if (editor.stage.scope) return failOutcome(MCP_GROUP_SCOPE_TEXT);
  const view = editorView(editor);
  const sel = editor.stage.selection;
  const frame = editor.stage.frame;
  const at: DrawTarget = { selection: sel, layer: editor.stage.layers.current, frame };

  switch (name) {
    case 'draw_rectangle':
      return drawRectangle(view, at, env, args);
    case 'draw_oval':
      return drawOval(view, at, env, args);
    case 'draw_line':
      return drawLine(view, at, env, args);
    case 'draw_path':
      return drawPath(view, at, env, args);
    case 'add_text':
      return addText(view, at, env, args);
    case 'import_svg':
      return importSvgTool(editor, view, at, env, args);
    case 'import_dxf':
      return importDxfTool(editor, view, at, env, args);
    case 'import_image':
      return importImageTool(editor, view, at, env, args);
    case 'select_objects':
      return selectObjects(view, sel, frame, args);
    case 'select_rect':
      return selectRect(view, sel, frame, env, args);
    case 'select_all':
      return selectEverything(view, sel, frame);
    case 'deselect':
      return selectionEdit(commitStageSelection(view, sel), null, null);
  }
  // As de edição agem na seleção levantada, sem soltá-la antes (como o Properties).
  if (!sel) return failOutcome(NOTHING_SELECTED);
  switch (name) {
    case 'set_fill':
      return setFill(view, sel, env, args);
    case 'set_stroke':
      return setStroke(view, sel, env, args);
    case 'move_selection':
      return moveSelection(view, sel, args);
    case 'transform_selection':
      return transformSelection(view, sel, args);
    case 'delete_selection':
      return finish('selection.delete', deleteStageSelection(view, sel), null, { clearCells: true });
    case 'group_selection':
      return groupCommand(editor, view, sel, env, 'group');
    case 'ungroup_selection':
      return groupCommand(editor, view, sel, env, 'ungroup');
    case 'break_apart':
      return groupCommand(editor, view, sel, env, 'breakApart');
    case 'convert_to_symbol':
      return convertSelection(editor, view, sel, frame, env, args);
    default:
      return null;
  }
}

/**
 * O resultado MCP depois de o App aplicar: ok → structuredContent { document, action: nome da linha do History (ou null), objects: ids criados,
 * selection: o get_selection no mundo novo sem a chave document (null se nada selecionado) }; erro → isError.
 */
export function editResult(edit: McpOutcome<McpEdit>, after: McpWorld): McpToolResult {
  if (!edit.ok) return { content: [{ type: 'text', text: edit.message }], isError: true };
  const read = getSelection(after, {});
  const selection = read.ok && (read.value as { selection?: unknown }).selection !== null ? (({ document: _document, ...rest }) => rest)(read.value as Record<string, unknown>) : null;
  const structured = {
    document: after.front,
    action: edit.value.action ? STEP_ACTIONS[edit.value.action] : null,
    objects: edit.value.created,
    selection,
    // O import_svg e o import_dxf trazem o símbolo novo (Import to Library) e as linhas do Output.
    ...(edit.value.action === 'import.library' && edit.value.symbolId ? { symbolId: edit.value.symbolId } : {}),
    ...(edit.value.output && edit.value.output.length > 0 ? { notes: edit.value.output } : {}),
    ...(edit.value.item ? { item: edit.value.item } : {}),
  };
  return { content: [{ type: 'text', text: JSON.stringify(structured) }], structuredContent: structured };
}
