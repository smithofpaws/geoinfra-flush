import { describe, expect, it } from 'vitest';
import { nestsTooDeep } from '../checkDocument';
import { createDocument, createLayer, frameContentAt, type Doc, type GroupElement, type Keyframe } from '../document';
import { singleLayer } from '../layers';
import { stageShownDoc } from '../looping';
import { commitStageSelection, deleteStageSelection, marqueeOnLayers, moveStageSelection, moveStageSelectionTo, repaintStageSelection, selectAllOnLayers } from '../multiLayer';
import { DEFAULT_TOOLBAR } from '../repaint';
import { STEP_ACTIONS } from '../historyPanel';
import { untitledFile } from '../session';
import { emptyShape, rectangleShape } from '../shape';
import { isolatedViewMatrix } from '../symbolEdit';
import { libraryOf, nameTakenText } from '../symbol';
import { fakeEnvironment } from '../text/fixtures';
import { TEXT_TOOL_FACTORY } from '../text/textTool';
import { targetValues, transformPanelEdit, transformPanelView } from '../transformPanel';
import { editorOf, openDoc, stageOf, worldOf } from './mcpFixtures';
import { MCP_BUSY_TEXT, MCP_GROUP_SCOPE_TEXT, editResult, notFrontText, runEditTool, type McpBusy, type McpEdit, type McpEditEnv } from './edit';
import { getSelection, runReadTool } from './read';
import type { StageViewState } from '../symbolEdit';
import type { DocumentEditorState } from '../openDocuments';
import { editorView } from './world';
import { INTERPOLATED_DRAW_TEXT } from '../layers';

const fonts = fakeEnvironment();
const envOf = (over: Partial<McpEditEnv> = {}): McpEditEnv => ({
  toolbar: DEFAULT_TOOLBAR,
  objectDrawing: false,
  textAttrs: { ...TEXT_TOOL_FACTORY, face: 'Fake', size: 10 },
  fonts,
  contactSensitive: true,
  now: 1000,
  busy: null,
  ...over,
});
const FILL = { color: '#ff0000' };
const PAINT = { fill: FILL, stroke: null };

/** Uma sessão como o App a guarda: cada chamada com sucesso aplica o resultado no editor (o view novo, a seleção e a camada atual). */
function session(doc: Doc = createDocument('t.fla'), stage: Partial<StageViewState> = {}, extra: Partial<DocumentEditorState> = {}) {
  let editor = editorOf(doc, stage, extra);
  const world = () => worldOf([{ id: 1, file: untitledFile(1), editor }]);
  const raw = (name: string, args: Record<string, unknown> = {}, env = envOf()) => {
    const out = runEditTool(world(), env, name, args);
    if (out?.ok) {
      const e = out.value;
      editor = { ...editor, real: e.view, stage: { ...editor.stage, selection: e.selection, ...(e.current !== null ? { layers: singleLayer(e.current) } : {}) } };
    }
    return out;
  };
  const ok = (name: string, args: Record<string, unknown> = {}, env = envOf()): McpEdit => {
    const out = raw(name, args, env);
    expect(out).not.toBeNull();
    if (!out!.ok) throw new Error(`${name}: ${out!.message}`);
    return out!.value;
  };
  const err = (name: string, args: Record<string, unknown> = {}, env = envOf()): string => {
    const out = raw(name, args, env);
    expect(out).not.toBeNull();
    if (out!.ok) throw new Error(`${name}: esperava erro`);
    return out!.message;
  };
  return { world, raw, ok, err, editor: () => editor, view: () => editorView(editor), selection: () => editor.stage.selection };
}

const elementsOf = (d: Doc, layer = 0) => d.timelines[0]!.layers[layer]!.keyframes[0]!.elements;
const shapeOf = (d: Doc, layer = 0) => d.timelines[0]!.layers[layer]!.keyframes[0]!.shape;
const twoLayers = (): Doc => {
  const d = createDocument('t.fla');
  return { ...d, timelines: [{ ...d.timelines[0]!, layers: [createLayer(1), createLayer(2)] }] };
};
const withLayer = (layer: Partial<ReturnType<typeof createLayer>>): Doc => {
  const d = createDocument('t.fla');
  return { ...d, timelines: [{ ...d.timelines[0]!, layers: [{ ...createLayer(1), ...layer }] }] };
};

/** Um retângulo solto (vermelho, sem traço) e um Drawing Object, na camada 1; nada selecionado. */
function scene() {
  const s = session();
  s.ok('draw_rectangle', { x: 0, y: 0, width: 50, height: 50, ...PAINT });
  s.ok('draw_rectangle', { x: 100, y: 100, width: 50, height: 50, fill: { color: '#0000ff' }, stroke: null, objectDrawing: true });
  s.ok('deselect');
  return s;
}

describe('selecionar', () => {
  it('select_objects pelo id do get_frame_objects: forma solta e elemento', () => {
    const s = scene();
    const read = runReadTool(s.world(), 'get_frame_objects', {}) as any;
    const objects = read.value.layers[0].objects;
    expect(objects.map((o: any) => o.kind)).toEqual(['shape', 'drawingObject']);
    const edit = s.ok('select_objects', { ids: [objects[0].id] });
    expect(edit.action).toBeNull();
    expect(edit.selection!.groups ?? []).toEqual([]);
    expect(edit.selection!.lifted.floating.edges.length).toBeGreaterThan(0);
    const dobj = s.ok('select_objects', { ids: [objects[1].id] });
    expect(dobj.selection!.groups).toEqual([0]);
    expect(dobj.selection!.lifted.floating.edges).toHaveLength(0);
    // O get_selection vê o mesmo.
    const got = getSelection(s.world(), {}) as any;
    expect(got.value.objects.map((o: any) => o.id)).toEqual([objects[1].id]);
  });

  it('select_objects com add soma a uma seleção parada', () => {
    const s = scene();
    const objects = (runReadTool(s.world(), 'get_frame_objects', {}) as any).value.layers[0].objects;
    s.ok('select_objects', { ids: [objects[0].id] });
    const both = s.ok('select_objects', { ids: [objects[1].id], add: true });
    expect(both.selection!.groups).toEqual([0]);
    expect(both.selection!.lifted.floating.edges.length).toBeGreaterThan(0);
    // Sem add, substitui.
    const only = s.ok('select_objects', { ids: [objects[1].id] });
    expect(only.selection!.lifted.floating.edges).toHaveLength(0);
    // Movida, a seleção é solta antes e o add vale como sem add.
    s.ok('select_objects', { ids: [objects[0].id] });
    s.ok('move_selection', { dx: 10, dy: 0 });
    const movedSel = s.selection()!;
    const movedView = s.view();
    const moved = s.ok('select_objects', { ids: [objects[1].id], add: true });
    expect(moved.selection!.lifted.floating.edges).toHaveLength(0);
    expect(moved.view).toEqual(commitStageSelection(movedView, movedSel));
  });

  it('select_objects: id malformado, de dentro de grupo, de outro quadro, travado ou que não existe é erro', () => {
    const s = scene();
    expect(s.err('select_objects', { ids: ['nada'] })).toBe('Object id "nada" is not valid.');
    expect(s.err('select_objects', { ids: ['layer-1/1/0.0'] })).toBe('Object "layer-1/1/0.0" is inside a group or drawing object; select "layer-1/1/0" instead.');
    expect(s.err('select_objects', { ids: ['layer-1/9/shape'] })).toBe('Object "layer-1/9/shape" is not on frame 1.');
    expect(s.err('select_objects', { ids: ['layer-9/1/shape'] })).toBe('Object "layer-9/1/shape" is not on frame 1.');
    expect(s.err('select_objects', { ids: ['layer-1/1/7'] })).toBe('Object "layer-1/1/7" does not exist.');
    const empty = session();
    expect(empty.err('select_objects', { ids: ['layer-1/1/shape'] })).toBe('Object "layer-1/1/shape" does not exist.');
    // Elemento travado (Arrange > Lock).
    const t = s.editor().real.timelines[0]!;
    const k = t.layers[0]!.keyframes[0]!;
    const lockedDoc: Doc = { ...s.editor().real, timelines: [{ ...t, layers: [{ ...t.layers[0]!, keyframes: [{ ...k, elements: k.elements.map((e) => ({ ...e, locked: true as const })) }] }] }] };
    expect(session(lockedDoc).err('select_objects', { ids: ['layer-1/1/0'] })).toBe('Object "layer-1/1/0" is locked (Modify > Arrange > Lock).');
    expect(session(withLayer({ locked: true })).err('select_objects', { ids: ['layer-1/1/shape'] })).toBe('Layer "Layer 1" is locked.');
    expect(session(withLayer({ visible: false })).err('select_objects', { ids: ['layer-1/1/shape'] })).toBe('Layer "Layer 1" is hidden.');
    expect(s.err('select_objects', { ids: [] })).toBe('Invalid arguments: ids must have at least 1 item.');
  });

  it('select_rect é o marqueeOnLayers do mesmo retângulo', () => {
    const s = scene();
    const base = s.view();
    const expected = marqueeOnLayers(stageShownDoc(base, 0), 0, { left: -10, top: -10, right: 60, bottom: 60 }, null, undefined, { contactSensitive: true });
    const edit = s.ok('select_rect', { x: -10, y: -10, width: 70, height: 70 });
    expect(edit.selection).toEqual(expected.selection);
    expect(edit.current).toBe(expected.current);
    expect(edit.action).toBeNull();
    // Nada pego: sem seleção, sem erro.
    const none = s.ok('select_rect', { x: 500, y: 500, width: 10, height: 10 });
    expect(none.selection).toBeNull();
    // Com add e nada pego, fica a de antes.
    s.ok('select_rect', { x: -10, y: -10, width: 70, height: 70 });
    const kept = s.ok('select_rect', { x: 500, y: 500, width: 10, height: 10, add: true });
    expect(kept.selection).toEqual(expected.selection);
    // Pega o Drawing Object tocando só a ponta dele (contact sensitive), não com a caixa desligada.
    const touching = { x: 90, y: 90, width: 20, height: 20 };
    expect(s.ok('select_rect', touching).selection!.groups).toEqual([0]);
    expect(s.ok('select_rect', touching, envOf({ contactSensitive: false })).selection).toBeNull();
  });

  it('select_all é o selectAllOnLayers e muda a camada atual', () => {
    const s = session(twoLayers());
    s.ok('draw_rectangle', { x: 0, y: 0, width: 50, height: 50, ...PAINT, layer: 1 });
    expect(s.editor().stage.layers.current).toBe(1);
    s.ok('deselect');
    // A atual volta à de cima com conteúdo: só a camada 1 tem.
    const base = s.view();
    const expected = selectAllOnLayers(stageShownDoc(base, 0), 0);
    const edit = s.ok('select_all');
    expect(edit.selection).toEqual(expected.selection);
    expect(edit.current).toBe(1);
    expect(edit.action).toBeNull();
    const nothing = session();
    expect(nothing.ok('select_all').selection).toBeNull();
  });

  it('deselect solta a seleção sem passo', () => {
    const s = scene();
    s.ok('select_all');
    s.ok('move_selection', { dx: 7, dy: 0 });
    const sel = s.selection()!;
    const view = s.view();
    const edit = s.ok('deselect');
    expect(edit.action).toBeNull();
    expect(edit.selection).toBeNull();
    // Funde a seleção movida no documento: o mesmo que o commit da interface.
    expect(edit.view).toEqual(commitStageSelection(view, sel));
    expect(session().ok('deselect').selection).toBeNull();
  });
});

describe('editar a seleção', () => {
  it('set_fill e set_stroke repintam como o Properties', () => {
    const s = scene();
    s.ok('select_all');
    const sel = s.selection()!;
    const view = s.view();
    const fill = s.ok('set_fill', { color: '#00ff00' });
    const direct = repaintStageSelection(view, sel, { kind: 'fillColor', color: '#00ff00' })!;
    expect(fill.view).toEqual(direct.doc);
    expect(fill.selection).toEqual(direct.selection);
    expect(fill.action).toBe('paint.fillColor');
    expect(fill.replay).toEqual([{ kind: 'fillColor', color: '#00ff00' }]);
    expect(fill.committed).toBeNull();
    // Alfa: o byte digitado.
    const half = s.ok('set_fill', { color: '#00ff00', alpha: 50 });
    expect(shapeOf(commitStageSelection(half.view, half.selection)).edges.some((e) => e.right?.color === '#00ff0080')).toBe(true);

    const none = s.ok('set_fill', { none: true });
    expect(none.action).toBe('paint.noFill');
    expect(none.selection).toBeNull();
    expect(s.err('set_fill')).toBe('Nothing is selected.');

  });

  it('set_fill num texto escolhido pinta as letras', () => {
    const s = session();
    s.ok('add_text', { x: 10, y: 50, text: 'AB', font: 'Fake', size: 10 });
    const id = (runReadTool(s.world(), 'get_frame_objects', {}) as any).value.layers[0].objects[0].id;
    s.ok('select_objects', { ids: [id] });
    const edit = s.ok('set_fill', { color: '#ff00ff' });
    expect(edit.action).toBe('text.fillColor');
    expect(elementsOf(edit.view)[0]!.text!.runs[0]!.fillColor).toBe('#ff00ff');
    expect(s.err('set_fill', { none: true })).toBe('The selection has no fill to change.');
  });

  it('set_stroke repinta o traço na ordem cor, espessura e estilo', () => {
    const s = session();
    s.ok('draw_rectangle', { x: 0, y: 0, width: 50, height: 50, fill: FILL, stroke: { color: '#000000', thickness: 1 } });
    s.ok('select_all');
    const edit = s.ok('set_stroke', { color: '#ff0000', thickness: 5, style: 'dashed' });
    expect(edit.action).toBe('paint.strokeColor');
    // A repintura vive na seleção levantada; soltá-la mostra o que o documento ganha.
    const strokes = shapeOf(commitStageSelection(edit.view, edit.selection)).edges.flatMap((e) => (e.stroke ? [e.stroke] : []));
    expect(strokes.length).toBeGreaterThan(0);
    expect(strokes.every((x) => x.color === '#ff0000' && x.thickness === 5 && x.pattern?.kind === 'dashed')).toBe(true);
    expect(s.ok('set_stroke', { thickness: 3 }).action).toBe('paint.thickness');
    expect(s.ok('set_stroke', { style: 'solid' }).action).toBe('paint.strokeStyle');
    expect(s.ok('set_stroke', { style: 'hairline' }).action).toBe('paint.hairline');
    expect(s.err('set_stroke', { alpha: 40 })).toBe('Invalid arguments: alpha needs color.');
    expect(s.err('set_stroke')).toBe('Invalid arguments: give color, thickness, style or none: true.');
    const gone = s.ok('set_stroke', { none: true });
    expect(gone.action).toBe('paint.noStroke');
    expect(gone.selection).toBeNull();
    // Sem traço na seleção, nada muda.
    const loose = scene();
    loose.ok('select_all');
    expect(loose.err('set_stroke', { color: '#00ff00' })).toBe('The selection has no stroke to change.');
  });

  it('move_selection por dx e dy e por x e y', () => {
    const s = scene();
    s.ok('select_all');
    const sel = s.selection()!;
    const view = s.view();
    const edit = s.ok('move_selection', { dx: 10, dy: 5 });
    const direct = moveStageSelection(view, sel, 10, 5);
    expect(edit.view).toEqual(direct.doc);
    expect(edit.selection).toEqual(direct.selection);
    expect(edit.action).toBe('selection.move');
    expect(edit.replay).toEqual([{ kind: 'move', dx: 10, dy: 5 }]);
    const sel2 = s.selection()!;
    const view2 = s.view();
    const to = s.ok('move_selection', { x: 200, y: 200 });
    expect(to.view).toEqual(moveStageSelectionTo(view2, sel2, 200, 200)!.doc);
    expect(to.action).toBe('properties.position');
    expect(s.ok('move_selection', { y: 300 }).action).toBe('properties.positionY');
    expect(s.err('move_selection', { dx: 1, x: 2 })).toBe('Invalid arguments: use dx and dy, or x and y.');
    expect(s.err('move_selection')).toBe('Invalid arguments: use dx and dy, or x and y.');
    expect(s.err('move_selection', { dx: 0, dy: 0 })).toBe('Nothing changed.');
    expect(s.err('move_selection', { x: 200 })).toBe('Nothing changed.');
  });

  it('transform_selection como o painel Transform (escala, rotação, inclinação)', () => {
    const s = scene();
    s.ok('select_all');
    const sel = s.selection()!;
    const view = s.view();
    const panel = transformPanelView(view, sel);
    if (panel.kind === 'none') throw new Error('painel vazio');
    const scaled = s.ok('transform_selection', { scaleX: 200, scaleY: 50 });
    const target = targetValues(targetValues(panel.values, 'width', 200, false), 'height', 50, false);
    const direct = transformPanelEdit(view, sel, target)!;
    expect(scaled.view).toEqual(direct.doc);
    expect(scaled.selection).toEqual(direct.selection);
    expect(scaled.action).toBe('transformPanel.edit');
    expect(s.ok('transform_selection', { rotate: 45 }).action).toBe('transformPanel.edit');
    expect(s.ok('transform_selection', { skewH: 10, skewV: 0 }).action).toBe('transformPanel.edit');
    expect(s.err('transform_selection', { rotate: 10, skewH: 5 })).toBe('Invalid arguments: use rotate, or skewH and skewV.');
    expect(s.err('transform_selection')).toBe('Invalid arguments: give scaleX, scaleY, rotate, skewH or skewV.');
    // O mesmo valor outra vez não muda nada.
    const lone = session();
    lone.ok('draw_rectangle', { x: 0, y: 0, width: 50, height: 50, ...PAINT, objectDrawing: true });
    expect(lone.err('transform_selection', { scaleX: 100 })).toBe('Nothing changed.');
    expect(lone.ok('transform_selection', { scaleX: 200 }).action).toBe('transformPanel.edit');
    expect(session().err('transform_selection', { scaleX: 100 })).toBe('Nothing is selected.');
  });

  it('delete_selection', () => {
    const s = scene();
    s.ok('select_all');
    const sel = s.selection()!;
    const view = s.view();
    const edit = s.ok('delete_selection');
    expect(edit.view).toEqual(deleteStageSelection(view, sel));
    expect(edit.action).toBe('selection.delete');
    expect(edit.selection).toBeNull();
    expect(edit.clearCells).toBe(true);
    expect(shapeOf(edit.view).edges).toHaveLength(0);
    expect(elementsOf(edit.view)).toHaveLength(0);
  });

  it('group_selection, ungroup_selection e break_apart', () => {
    const s = scene();
    s.ok('select_all');
    const grouped = s.ok('group_selection');
    expect(grouped.action).toBe('modify.group');
    expect(elementsOf(grouped.view)).toHaveLength(1);
    expect(shapeOf(grouped.view).edges).toHaveLength(0);
    expect(grouped.created).toEqual(['layer-1/1/0']);
    expect(grouped.selection!.groups).toEqual([0]);
    const ungrouped = s.ok('ungroup_selection');
    expect(ungrouped.action).toBe('modify.ungroup');
    expect(shapeOf(ungrouped.view).edges.length).toBeGreaterThan(0);
    // Break Apart num grupo e num Drawing Object.
    const t = scene();
    t.ok('select_all');
    t.ok('group_selection');
    expect(t.ok('break_apart').action).toBe('modify.breakApart');
    // Só a forma solta: nada a desagrupar nem a quebrar.
    const loose = session();
    loose.ok('draw_rectangle', { x: 0, y: 0, width: 50, height: 50, ...PAINT });
    loose.ok('select_all');
    expect(loose.err('ungroup_selection')).toBe('Ungroup needs a group or drawing object selected.');
    expect(loose.err('break_apart')).toBe('Nothing to break apart.');
    expect(loose.ok('group_selection').action).toBe('modify.group');
    expect(session().err('group_selection')).toBe('Nothing is selected.');
    // Várias camadas: inerte, como a interface.
    const many = session(twoLayers());
    many.ok('draw_rectangle', { x: 0, y: 0, width: 50, height: 50, ...PAINT });
    many.ok('draw_rectangle', { x: 100, y: 0, width: 50, height: 50, ...PAINT, layer: 1 });
    many.ok('select_all');
    expect(many.err('group_selection')).toBe('Group, Ungroup and Break Apart work on a selection in one layer.');
  });

  it('convert_to_symbol com nome, tipo e registro; nome repetido é erro', () => {
    const s = scene();
    s.ok('select_all');
    const edit = s.ok('convert_to_symbol', { name: 'Ball', type: 'graphic', registration: 'center' });
    expect(edit.action).toBe('symbol.convert');
    expect(edit.symbolId).toBe('sym-1');
    const item = libraryOf(edit.view)[0]!;
    expect(item).toMatchObject({ name: 'Ball', symbolType: 'graphic', modified: 1000 });
    expect(elementsOf(edit.view)).toHaveLength(1);
    expect(elementsOf(edit.view)[0]!.instance).toMatchObject({ symbolId: 'sym-1', type: 'graphic' });
    expect(edit.created).toEqual(['layer-1/1/0']);
    expect(edit.current).toBe(0);
    // Registro no centro: a instância está no centro da caixa (0,0)-(150,150).
    expect(elementsOf(edit.view)[0]!.matrix).toMatchObject({ tx: 75, ty: 75 });
    // O nome repetido, sem diferenciar maiúsculas.
    s.ok('select_all');
    expect(s.err('convert_to_symbol', { name: 'ball' })).toBe(nameTakenText('ball'));
    expect(s.err('convert_to_symbol', { name: '' })).toBe('Invalid arguments: name must not be empty.');
    expect(s.err('convert_to_symbol', { type: 'sprite' })).toBe('Invalid arguments: type must be one of movieClip, button, graphic.');
    // Padrões: o próximo "Symbol N", Movie Clip e canto de cima à esquerda.
    const d = s.ok('convert_to_symbol');
    expect(libraryOf(d.view).find((i) => i.id === 'sym-2')).toMatchObject({ name: 'Symbol 1', symbolType: 'movieClip' });
    expect(session().err('convert_to_symbol')).toBe('Nothing is selected.');
  });

  it('sem seleção as de edição respondem Nothing is selected', () => {
    const s = scene();
    for (const name of ['set_fill', 'set_stroke', 'move_selection', 'transform_selection', 'delete_selection', 'group_selection', 'ungroup_selection', 'break_apart', 'convert_to_symbol']) {
      const args: Record<string, unknown> = name === 'set_fill' ? { none: true } : name === 'set_stroke' ? { none: true } : name === 'move_selection' ? { dx: 1 } : name === 'transform_selection' ? { scaleX: 50 } : {};
      expect(s.err(name, args)).toBe('Nothing is selected.');
    }
  });
});

describe('passos e resultado', () => {
  it('cada ferramenta devolve a StepAction da ação da interface e as de seleção nenhuma', () => {
    const s = session();
    expect(s.ok('draw_rectangle', { x: 0, y: 0, width: 50, height: 50, ...PAINT }).action).toBe('draw.rectangle');
    expect(s.ok('draw_oval', { x: 60, y: 0, width: 50, height: 50, ...PAINT }).action).toBe('draw.oval');
    expect(s.ok('draw_line', { from: [0, 100], to: [100, 100] }).action).toBe('draw.line');
    expect(s.ok('draw_path', { start: [0, 120], segments: [{ to: [50, 150] }] }).action).toBe('pen.segment');
    expect(s.ok('add_text', { x: 0, y: 200, text: 'A' }).action).toBe('text.create');
    for (const [name, args] of [['select_rect', { x: 0, y: 0, width: 400, height: 400 }], ['select_all', {}], ['deselect', {}]] as const) {
      expect(s.ok(name, args).action).toBeNull();
    }
    s.ok('select_all');
    expect(s.ok('move_selection', { dx: 1, dy: 1 }).action).toBe('selection.move');
    expect(s.ok('delete_selection').action).toBe('selection.delete');
    // O nome da linha do History.
    expect(STEP_ACTIONS['draw.rectangle']).toBe('Rectangle');
  });

  it('a seleção solta antes do desenho vai em committed', () => {
    const s = scene();
    s.ok('select_all');
    s.ok('move_selection', { dx: 20, dy: 0 });
    const sel = s.selection()!;
    const view = s.view();
    const edit = s.ok('draw_oval', { x: 300, y: 300, width: 20, height: 20, ...PAINT });
    expect(edit.committed).toEqual(commitStageSelection(view, sel));
    expect(edit.selection).toBeNull();
    // Sem seleção, não há o que soltar.
    expect(session().ok('draw_oval', { x: 0, y: 0, width: 20, height: 20 }).committed).toBeNull();
  });

  it('editResult: nome da linha, ids criados e a seleção como get_selection', () => {
    const s = session();
    const edit = runEditTool(s.world(), envOf(), 'draw_rectangle', { x: 0, y: 0, width: 50, height: 50, ...PAINT })!;
    const result = editResult(edit, s.world());
    expect(result.isError).toBeUndefined();
    expect(result.structuredContent).toEqual({ document: 1, action: 'Rectangle', objects: ['layer-1/1/shape'], selection: null });
    expect(JSON.parse((result.content[0] as { text: string }).text)).toEqual(result.structuredContent);
    s.ok('draw_rectangle', { x: 0, y: 0, width: 50, height: 50, ...PAINT });
    const selecting = runEditTool(s.world(), envOf(), 'select_all', {})!;
    s.ok('select_all');
    const picked = editResult(selecting, s.world());
    const read = (getSelection(s.world(), {}) as any).value;
    const { document: _document, ...rest } = read;
    expect(picked.structuredContent).toMatchObject({ action: null, objects: [], selection: rest });
    const failed = editResult(runEditTool(s.world(), envOf(), 'select_objects', { ids: ['x'] })!, s.world());
    expect(failed.isError).toBe(true);
  });
});

describe('recusas', () => {
  it('camada travada, escondida e pasta recusam com a mensagem', () => {
    expect(session(withLayer({ locked: true })).err('draw_rectangle', { x: 0, y: 0, width: 5, height: 5 })).toBe('Layer "Layer 1" is locked.');
    expect(session(withLayer({ visible: false })).err('draw_oval', { x: 0, y: 0, width: 5, height: 5 })).toBe('Layer "Layer 1" is hidden.');
    expect(session(withLayer({ layerType: 'folder', keyframes: [] })).err('draw_line', { from: [0, 0], to: [5, 5] })).toBe('Layer "Layer 1" is a folder.');
    expect(session(withLayer({ locked: true })).err('add_text', { x: 0, y: 0, text: 'A' })).toBe('Layer "Layer 1" is locked.');
    // A camada dada: pelo nome, sem diferenciar maiúsculas, ou pelo índice.
    const two = session(twoLayers());
    const edit = two.ok('draw_rectangle', { x: 0, y: 0, width: 5, height: 5, layer: 'layer 2' });
    expect(edit.current).toBe(1);
    expect(shapeOf(edit.view, 1).edges.length).toBeGreaterThan(0);
    expect(shapeOf(edit.view, 0).edges).toHaveLength(0);
    expect(two.err('draw_rectangle', { x: 0, y: 0, width: 5, height: 5, layer: 5 })).toBe('Layer 5 does not exist (0 to 1).');
    expect(two.err('draw_rectangle', { x: 0, y: 0, width: 5, height: 5, layer: 'nope' })).toBe('Layer "nope" does not exist.');
  });

  it('quadro comum desenha no keyframe dele; além do fim e quadro interpolado recusam', () => {
    const d = createDocument('t.fla');
    const k: Keyframe = { ...d.timelines[0]!.layers[0]!.keyframes[0]!, duration: 10 };
    const doc: Doc = { ...d, timelines: [{ ...d.timelines[0]!, layers: [{ ...d.timelines[0]!.layers[0]!, keyframes: [k] }] }] };
    const s = session(doc, { frame: 5 });
    const edit = s.ok('draw_rectangle', { x: 0, y: 0, width: 5, height: 5 });
    expect(edit.view.timelines[0]!.layers[0]!.keyframes[0]!.shape.edges.length).toBeGreaterThan(0);
    expect(edit.view.timelines[0]!.layers[0]!.keyframes).toHaveLength(1);
    expect(session(doc, { frame: 20 }).err('draw_rectangle', { x: 0, y: 0, width: 5, height: 5 })).toBe('Layer "Layer 1" has no frame at 21. Insert a frame or keyframe first.');
    const tween: Doc = { ...doc, timelines: [{ ...doc.timelines[0]!, layers: [{ ...doc.timelines[0]!.layers[0]!, keyframes: [{ ...k, duration: 5, tween: 'shape' }, { ...k, start: 5, duration: 5 }] }] }] };
    expect(session(tween, { frame: 2 }).err('draw_oval', { x: 0, y: 0, width: 5, height: 5 })).toBe(INTERPOLATED_DRAW_TEXT);
    // No keyframe do tween e no de chegada, vale.
    expect(session(tween, { frame: 0 }).ok('draw_oval', { x: 0, y: 0, width: 5, height: 5 }).action).toBe('draw.oval');
    expect(session(tween, { frame: 5 }).ok('draw_oval', { x: 0, y: 0, width: 5, height: 5 }).action).toBe('draw.oval');
  });

  it('janela modal, arraste, texto em edição e reprodução recusam e a leitura segue', () => {
    const s = scene();
    s.ok('select_all');
    for (const busy of ['modal', 'drag', 'textEdit', 'playing'] as McpBusy[]) {
      const env = envOf({ busy });
      expect(s.err('draw_rectangle', { x: 0, y: 0, width: 5, height: 5 }, env)).toBe(MCP_BUSY_TEXT[busy]);
      expect(s.err('select_all', {}, env)).toBe(MCP_BUSY_TEXT[busy]);
      expect(s.err('delete_selection', {}, env)).toBe(MCP_BUSY_TEXT[busy]);
      expect(runReadTool(s.world(), 'get_selection', {})!.ok).toBe(true);
    }
    expect(MCP_BUSY_TEXT.modal).toBe('A dialog is open in Flush. Close it first.');
  });

  it('edição de grupo no lugar recusa; edição de símbolo desenha no símbolo', () => {
    const base = scene();
    const inPlace = session(base.editor().real, { scope: {} as never });
    expect(inPlace.err('draw_rectangle', { x: 0, y: 0, width: 5, height: 5 })).toBe(MCP_GROUP_SCOPE_TEXT);
    expect(inPlace.err('select_all')).toBe(MCP_GROUP_SCOPE_TEXT);
    // O símbolo isolado: o desenho vai para a timeline dele.
    base.ok('select_all');
    base.ok('convert_to_symbol', { name: 'Ball' });
    const doc = base.editor().real;
    const level = { symbolId: 'sym-1', mode: 'isolated' as const, entry: 1, view: isolatedViewMatrix(doc), outer: stageOf() };
    const s = session(doc, stageOf({}), { symbolLevels: [level] });
    const edit = s.ok('draw_rectangle', { x: 300, y: 300, width: 10, height: 10, ...PAINT });
    const symbol = edit.view.timelines[0]!;
    expect(symbol.name).toBe('Ball');
    expect(symbol.layers[0]!.keyframes[0]!.shape.edges.length + symbol.layers[0]!.keyframes[0]!.elements.length).toBeGreaterThan(0);
    const box = (runReadTool(s.world(), 'get_document', {}) as any).value;
    expect(box.editingSymbol).toBe('Ball');
  });

  it('Group e Convert to Symbol com um símbolo aberto contam a profundidade no documento de verdade: a instância soma a altura do símbolo', () => {
    const base = scene();
    base.ok('select_all');
    base.ok('convert_to_symbol', { name: 'Ball' });
    const real = base.editor().real;
    // O conteúdo do símbolo vira `levels` níveis de grupo; a instância no palco é o nível 1, então o símbolo tem altura `levels` e o mais fundo do documento é 1 + levels.
    const symbolOf = (levels: number): Doc => {
      let inner: GroupElement = { kind: 'group', shape: rectangleShape({ left: 0, top: 0, right: 10, bottom: 10 }, FILL, null), elements: [] };
      for (let i = 1; i < levels; i++) inner = { kind: 'group', shape: emptyShape(), elements: [inner] };
      return {
        ...real,
        library: real.library!.map((s) => (s.id === 'sym-1' ? { ...s, timeline: { ...s.timeline, layers: [{ ...s.timeline.layers[0]!, keyframes: [{ ...s.timeline.layers[0]!.keyframes[0]!, shape: emptyShape(), elements: [inner] }] }] } } : s)),
      };
    };
    // Sem o `session`: ele guarda o view no lugar do `real`, e com um símbolo aberto o App o devolve ao símbolo pelo unSymbolView (o `real` é sempre o documento de verdade).
    const open = (levels: number) => {
      const doc = symbolOf(levels);
      const level = { symbolId: 'sym-1', mode: 'isolated' as const, entry: 1, view: isolatedViewMatrix(doc), outer: stageOf() };
      const first = editorOf(doc, stageOf({}), { symbolLevels: [level] });
      const all = runEditTool(worldOf([{ id: 1, file: untitledFile(1), editor: first }]), envOf(), 'select_all', {});
      if (!all?.ok) throw new Error('select_all falhou no símbolo aberto');
      const editor = { ...first, stage: { ...first.stage, selection: all.value.selection } };
      const world = worldOf([{ id: 1, file: untitledFile(1), editor }]);
      return { doc, run: (name: string, args: Record<string, unknown> = {}) => runEditTool(world, envOf(), name, args)! };
    };
    // 98 níveis: o Group faz 99 dentro do símbolo e 1 + 99 = 100 no documento: cabe.
    const fits = open(98);
    expect(nestsTooDeep(fits.doc)).toBe(false);
    expect(fits.run('group_selection')).toMatchObject({ ok: true, value: { action: 'modify.group' } });
    // 99 níveis: o Group faz 100 dentro do símbolo (a vista sozinha cabe), mas a instância no palco soma 1 e o documento passa de 100.
    const over = open(99);
    expect(nestsTooDeep(over.doc)).toBe(false);
    expect(over.run('group_selection')).toEqual({ ok: false, message: 'Group would nest more than 100 levels deep.' });
    // O Convert to Symbol dentro do símbolo: a instância nova é mais um nível, igual a um Group.
    expect(over.run('convert_to_symbol', { name: 'Inner' })).toEqual({ ok: false, message: 'Convert to Symbol would nest more than 100 levels deep.' });
    // A leitura segue.
    expect(over.run('select_all')).toMatchObject({ ok: true });
  });

  it('só o documento da frente', () => {
    const a = openDoc(1, createDocument('a.fla'));
    const b = openDoc(2, createDocument('b.fla'));
    const world = worldOf([a, b], 1);
    expect(runEditTool(world, envOf(), 'draw_rectangle', { document: 2, x: 0, y: 0, width: 5, height: 5 })).toEqual({ ok: false, message: notFrontText(2) });
    expect(runEditTool(world, envOf(), 'draw_rectangle', { document: 1, x: 0, y: 0, width: 5, height: 5 })).toMatchObject({ ok: true });
    expect(runEditTool(world, envOf(), 'draw_rectangle', { document: 9, x: 0, y: 0, width: 5, height: 5 })).toEqual({ ok: false, message: 'Document 9 is not open.' });
    expect(runEditTool(worldOf([], null), envOf(), 'select_all', {})).toEqual({ ok: false, message: 'No document is open.' });
    expect(runEditTool(world, envOf(), 'list_documents', {})).toBeNull();
    expect(runEditTool(world, envOf(), 'draw_rectangle', { x: 0, y: 0, width: 5 })).toEqual({ ok: false, message: 'Invalid arguments: missing argument "height".' });
  });

  it('recusa não muda nada (mesmo view)', () => {
    const s = scene();
    const before = s.editor();
    const world = s.world();
    expect(runEditTool(world, envOf({ busy: 'modal' }), 'draw_rectangle', { x: 0, y: 0, width: 5, height: 5 })!.ok).toBe(false);
    expect(runEditTool(world, envOf(), 'delete_selection', {})!.ok).toBe(false);
    expect(world.documents[0]!.editor).toBe(before);
    expect(frameContentAt(editorView(before), 0, 0)).toEqual(frameContentAt(editorView(s.editor()), 0, 0));
  });
});
