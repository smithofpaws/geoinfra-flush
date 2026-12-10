// Os planos da lista de camadas (planLayerCommand), o que o hook timelineActions chama e o MCP também. Cada teste confere o plano contra a
// composição que o hook fazia (applyTimelineEdit + cellsAfterLayers) sobre as mesmas camadas.
import { describe, expect, it } from 'vitest';
import { createDocument, createLayer, frameContentAt, type Doc, type Layer } from './document';
import { cellsAfterLayers, pressCell, type CellSelection, type FramesStageState } from './frames';
import { COLUMN_STEPS, planLayerCommand } from './layerCommands';
import { applyLayerProperties, applyTimelineEdit, deleteLayers, layerPropertiesOf, moveLayers, setColumn, singleLayer, toggleColumn } from './layers';
import { commitStageSelection } from './multiLayer';
import { rectangleShape } from './shape';
import { placeFrameSelection, selectAllContent } from './group';

const layerOf = (name: string, extra: Partial<Layer> = {}): Layer => ({ ...createLayer(1), id: name, name, ...extra });
const docOf = (layers: Layer[]): Doc => ({ ...createDocument(), timelines: [{ name: 'Scene 1', layers }] });
const stateOf = (doc: Doc, extra: Partial<FramesStageState> = {}): FramesStageState => ({
  doc,
  selection: null,
  subselection: null,
  pen: null,
  scope: null,
  layers: singleLayer(0),
  parked: [],
  frame: 0,
  cells: null,
  ...extra,
});
const names = (s: FramesStageState): string[] => s.doc.timelines[0]!.layers.map((l) => l.name);
const must = <T>(v: T | null | undefined): T => {
  expect(v).toBeTruthy();
  return v as T;
};

/** O quadro 0 da camada `layer` com um retângulo, tudo selecionado no palco (a seleção que Insert, Delete e move soltam antes). */
function withSelectedShape(layers: Layer[], layer: number): FramesStageState {
  const base = docOf(layers);
  const shape = rectangleShape({ left: 10, top: 10, right: 50, bottom: 50 }, { color: '#ff0000' }, null);
  const edited: Doc = {
    ...base,
    timelines: [{ ...base.timelines[0]!, layers: base.timelines[0]!.layers.map((l, i) => (i === layer ? { ...l, keyframes: l.keyframes.map((k) => ({ ...k, shape })) } : l)) }],
  };
  const content = frameContentAt(edited, layer, 0)!;
  const all = must(selectAllContent(content));
  return stateOf(edited, { selection: placeFrameSelection({ layer, frame: 0 }, all), layers: singleLayer(layer) });
}

const cellsOn = (state: FramesStageState, layer: number, frame: number): CellSelection => must(pressCell(state.doc.timelines[0]!, null, state.layers, { layer, frame }, 'none').cells);

describe('planLayerCommand', () => {
  it('planLayerCommand insert solta a seleção, a nova vira a atual e as células saem', () => {
    const state = withSelectedShape([layerOf('B'), layerOf('A')], 1);
    const withCells = { ...state, cells: cellsOn(state, 1, 0) };
    const plan = must(planLayerCommand(withCells, { kind: 'insert', type: 'normal', at: 1 }));
    expect(plan.action).toBe('layer.insert');
    // A seleção do palco funde na camada (commitStageSelection) e sai; a nova camada fica no lugar 1 e é a atual.
    expect(plan.next.selection).toBeNull();
    expect(plan.next.cells).toBeNull();
    expect(plan.next.layers).toEqual(singleLayer(1));
    expect(names(plan.next)).toEqual(['B', 'Layer 3', 'A']);
    const committed = commitStageSelection(withCells.doc, withCells.selection);
    expect(plan.next.doc.timelines[0]!.layers[2]).toEqual(committed.timelines[0]!.layers[1]);
    // A pasta é outra linha do History; o índice fora da lista vira o fim (insertLayer limita).
    const folder = must(planLayerCommand(state, { kind: 'insert', type: 'folder', at: 0 }));
    expect(folder.action).toBe('layer.insertFolder');
    expect(names(folder.next)[0]).toBe('Folder 1');
    // Não muta o estado recebido.
    expect(withCells.doc.timelines[0]!.layers).toHaveLength(2);
    // Pasta acima de uma mascarada: desabilitada no original, nada muda.
    const masked = stateOf(docOf([layerOf('M', { layerType: 'masked', parentId: 'K' }), layerOf('K', { layerType: 'mask' })]), { layers: singleLayer(0) });
    expect(planLayerCommand(masked, { kind: 'insert', type: 'folder', at: 0 })).toBeNull();
  });

  it('planLayerCommand delete, rename, coluna e setColumn como a Timeline', () => {
    const state = stateOf(docOf([layerOf('C'), layerOf('B'), layerOf('A')]), { layers: singleLayer(1) });
    const t = state.doc.timelines[0]!;
    const del = must(planLayerCommand(state, { kind: 'delete', layers: singleLayer(1) }));
    const edit = must(deleteLayers(t, singleLayer(1)));
    expect(del.action).toBe('layer.delete');
    expect(del.next).toEqual({ ...state, ...applyTimelineEdit(state, edit.timeline, edit.layers, 0), cells: cellsAfterLayers(edit.timeline, null) });
    // A última camada não se apaga.
    const lone = stateOf(docOf([layerOf('A')]));
    expect(planLayerCommand(lone, { kind: 'delete', layers: singleLayer(0) })).toBeNull();

    const rename = must(planLayerCommand(state, { kind: 'rename', index: 0, name: 'Top' }));
    expect(rename.action).toBe('layer.rename');
    expect(rename.next.doc.timelines[0]).toEqual({ ...t, layers: t.layers.map((l, i) => (i === 0 ? { ...l, name: 'Top' } : l)) });
    expect(planLayerCommand(state, { kind: 'rename', index: 0, name: 'C' })).toBeNull();
    // Nome vazio vale, como a interface.
    expect(names(must(planLayerCommand(state, { kind: 'rename', index: 0, name: '' })).next)[0]).toBe('');

    // O clique alterna; o valor fixo dá a mesma linha e "igual" não grava.
    const click = must(planLayerCommand(state, { kind: 'column', index: 0, column: 'eye', modifier: 'none' }));
    expect(click.action).toBe(COLUMN_STEPS.eye);
    expect(click.next.doc.timelines[0]).toEqual(toggleColumn(t, 0, 'eye', 'none'));
    const fixed = must(planLayerCommand(state, { kind: 'setColumn', index: 0, column: 'lock', on: true }));
    expect(fixed.action).toBe('layer.lock');
    expect(fixed.next.doc.timelines[0]).toEqual(setColumn(t, [0], 'lock', true));
    expect(planLayerCommand(state, { kind: 'setColumn', index: 0, column: 'lock', on: false })).toBeNull();
    expect(planLayerCommand(state, { kind: 'setColumn', index: 0, column: 'outline', on: true })!.action).toBe('layer.outline');
    // Rename e coluna não soltam a seleção do palco.
    const sel = withSelectedShape([layerOf('B'), layerOf('A')], 0);
    expect(must(planLayerCommand(sel, { kind: 'rename', index: 1, name: 'X' })).next.selection).not.toBeNull();
  });

  it('planLayerCommand properties grava também sem mudança e move refaz a seleção pelas células', () => {
    const state = stateOf(docOf([layerOf('C'), layerOf('B'), layerOf('A')]), { layers: singleLayer(0) });
    const t = state.doc.timelines[0]!;
    const same = must(planLayerCommand(state, { kind: 'properties', index: 0, props: layerPropertiesOf(t.layers[0]!) }));
    expect(same.action).toBe('layer.properties');
    expect(same.next.doc.timelines[0]).toBe(t);
    const hidden = must(planLayerCommand(state, { kind: 'properties', index: 0, props: { ...layerPropertiesOf(t.layers[0]!), name: 'Z', visible: false } }));
    expect(hidden.next.doc.timelines[0]).toEqual(applyLayerProperties(t, 0, { ...layerPropertiesOf(t.layers[0]!), name: 'Z', visible: false }));

    const sel = withSelectedShape([layerOf('C'), layerOf('B'), layerOf('A')], 2);
    const withCells = { ...sel, cells: cellsOn(sel, 2, 0) };
    const plan = must(planLayerCommand(withCells, { kind: 'move', layers: singleLayer(2), dragged: 2, drop: { kind: 'start' } }));
    expect(plan.action).toBe('layer.move');
    const edit = must(moveLayers(withCells.doc.timelines[0]!, singleLayer(2), 2, { kind: 'start' }));
    expect(names(plan.next)).toEqual(edit.timeline.layers.map((l) => l.name));
    expect(plan.next.layers).toEqual(singleLayer(0));
    // A seleção do palco foi solta e refeita pelas células (a camada movida segue com as células e o conteúdo selecionado).
    expect(plan.next.selection).toMatchObject({ layer: 0, frame: 0 });
    // Mover para onde já está não grava.
    expect(planLayerCommand(state, { kind: 'move', layers: singleLayer(0), dragged: 0, drop: { kind: 'start' } })).toBeNull();
  });
});
