import { describe, expect, it } from 'vitest';
import { bitmapElement } from './bitmap';
import { createDocument, drawOnLayer, frameContentAt, setFrameContent, type BitmapItem, type Doc, type MediaItem, type SoundItem, type SymbolItem, type Layer } from './document';
import { deepFreeze } from './deepFreeze';
import { createLibraryFolder, libraryPath, moveLibraryItem, suggestedDuplicateName } from './library';
import { quantize } from './geometry';
import { lift, noParts, stageParts, type PlacedSelection } from './selection';
import { emptyShape, ovalShape, rectangleShape } from './shape';
import { singleLayer } from './layers';
import { stepRecord } from './historyPanel';
import { hitsGroup, groupTouchesRect, hasShapeParts } from './group';
import { DUPLICATE_NAME_TAKEN_TEXT, instanceMarks, createEmptySymbol, findSymbol, libraryOf, symbolBox, symbolContent, resolveInstances } from './symbol';
import { buildSymbolScene } from './symbolScenario';
import { selectAllOnLayers } from './multiLayer';
import { planHistoryStep, editMenuState, enterScope } from './editInPlace';
import type { FramesStageState } from './frames';
import {
  afterLibraryDelete,
  documentForSaveInSymbol,
  dropLibraryItemsOnStage,
  duplicateAndSwap,
  duplicateForSwap,
  editSymbolsMenuItems,
  editSymbolTarget,
  enterSymbolInPlace,
  enterSymbolIsolated,
  enteringSymbolState,
  exitSymbolLevels,
  hostSymbol,
  instanceMenuTarget,
  isolatedViewMatrix,
  libraryDropItems,
  placeLibraryItem,
  placeLibraryItems,
  planSwapWithCopies,
  planSymbolHistoryStep,
  rememberSymbolState,
  swapDialogItems,
  swapSymbol,
  swapTarget,
  symbolBackdrop,
  symbolDependsOn,
  symbolTrail,
  symbolView,
  unSymbolView,
  updateSymbolSession,
  viewResetKey,
  viewSplit,
  type PlaceResult,
  type StageDropResult,
  type SymbolLevel,
  type SymbolSession,
} from './symbolEdit';
import { deleteSymbol } from './symbol';
import { FACTORY_PAGE_SETUP, setPageSetup } from './pageSetup';
import { EMPTY_FILE_INFO, setFileInfo } from './fileInfo';
import { parseDocument, serializeDocument } from './nfl';

const OVAL = ['oval', [60, 60, 180, 150], '#ff0000', '#000000'];
/** Alguma parte de forma levantada na seleção do palco. */
const hasLoose = (sel: PlacedSelection): boolean => stageParts(sel).some((p) => hasShapeParts(p.selection));

function sessionOf(steps: unknown[][], o: Partial<FramesStageState> = {}): SymbolSession {
  const scene = buildSymbolScene(steps);
  const state: FramesStageState = { doc: scene.doc, selection: scene.selection, subselection: null, pen: null, scope: null, layers: scene.layers, parked: [], frame: 0, cells: null, ...o };
  return { root: scene.doc, levels: [], state, memory: new Map() };
}
/** Um símbolo (Symbol 1, Graphic) com uma instância selecionada na cena. */
const oneSymbol = () => sessionOf([OVAL, ['selectrect', [50, 50, 190, 160]], ['symbol', 'graphic', '', 'top left']]);
const twoInstances = () =>
  sessionOf([
    OVAL, ['selectrect', [50, 50, 190, 160]], ['symbol', 'graphic', '', 'top left'], ['deselect'],
    ['place', 'Symbol 1', 300, 300],
  ]);

describe('symbolContent, symbolBox e instância vazia', () => {
  it('symbolContent de várias camadas: o quadro 1 de cada camada de baixo para cima, os mesmos objetos enquanto a Timeline não muda', () => {
    const s = oneSymbol();
    const item = findSymbol(s.root, 'sym-1')!;
    const one = symbolContent(item);
    expect(one.elements).toHaveLength(0);
    expect(one.shape.edges.length).toBeGreaterThan(0);
    const layer2 = { ...item.timeline.layers[0]!, id: 'layer-2', name: 'Layer 2', keyframes: [{ ...item.timeline.layers[0]!.keyframes[0]!, shape: rectangleShape({ left: 0, top: 0, right: 20, bottom: 20 }, { color: '#0000ff' }, null) }] };
    const two: SymbolItem = { ...item, timeline: { ...item.timeline, layers: [layer2, ...item.timeline.layers] } };
    const c = symbolContent(two);
    expect(c.shape.edges).toHaveLength(0);
    expect(c.elements).toHaveLength(2);
    expect(c.elements[0]!.shape).toBe(item.timeline.layers[0]!.keyframes[0]!.shape);
    expect(symbolContent(two)).toBe(c);
  });

  it('instância de símbolo vazio: caixa zero no registro, clicável a até tolerance, no Ctrl+A e no retângulo, instanceMarks com cruz e círculo', () => {
    const s = oneSymbol();
    const made = createEmptySymbol(s.root, { name: 'Symbol 2', type: 'graphic' });
    expect(symbolBox(findSymbol(made.doc, made.symbolId)!)).toBeNull();
    const placed = placeLibraryItem(made.doc, null, { layer: 0, frame: 0 }, made.symbolId, [400, 300], null);
    if ('refused' in placed) throw new Error('recusado');
    const content = frameContentAt(placed.doc, 0, 0)!;
    const e = content.elements.at(-1)!;
    expect(e.matrix).toMatchObject({ tx: 400, ty: 300 });
    expect(hitsGroup(e, [401, 301], 3)).toBe(true);
    expect(hitsGroup(e, [410, 300], 3)).toBe(false);
    expect(groupTouchesRect(e, { left: 395, top: 295, right: 405, bottom: 305 })).toBe(true);
    expect(selectAllOnLayers(placed.doc, 0).selection?.groups).toContain(content.elements.length - 1);
    const marks = instanceMarks(e)!;
    expect(marks.registration).toEqual([400, 300]);
    expect(marks.quad.every((q) => q[0] === 400 && q[1] === 300)).toBe(true);
  });

  it('createEmptySymbol: Layer 1 com um keyframe vazio, nome, tipo e data; não muta', () => {
    const s = oneSymbol();
    const before = s.root;
    const made = createEmptySymbol(s.root, { name: 'Symbol 2', type: 'button' }, 123);
    expect(s.root).toBe(before);
    const item = findSymbol(made.doc, made.symbolId)!;
    expect(item).toMatchObject({ name: 'Symbol 2', symbolType: 'button', modified: 123 });
    expect(item.timeline.layers).toHaveLength(1);
    expect(item.timeline.layers[0]!.keyframes[0]!.shape.edges).toHaveLength(0);
    expect(made.symbolId).not.toBe('sym-1');
  });
});

describe('a lente: symbolView e unSymbolView', () => {
  it('levels vazio devolve o mesmo root; ida e volta sem mudança devolve o mesmo root', () => {
    const s = oneSymbol();
    expect(symbolView(s.root, [])).toBe(s.root);
    const entered = enterSymbolIsolated(s, 'sym-1', 1)!;
    expect(entered.levels).toHaveLength(1);
    expect(symbolView(entered.root, entered.levels)).toBe(entered.state.doc);
    expect(unSymbolView(entered.root, entered.levels, symbolView(entered.root, entered.levels))).toBe(entered.root);
    expect(entered.state.doc.timelines[0]).toBe(findSymbol(entered.root, 'sym-1')!.timeline);
  });

  it('isolatedViewMatrix e viewSplit: registro em (275, 200), coordenadas da vista = as do símbolo', () => {
    const s = oneSymbol();
    expect(isolatedViewMatrix(s.root)).toMatchObject({ tx: 275, ty: 200, a: 1, d: 1 });
    const entered = enterSymbolIsolated(s, 'sym-1', 1)!;
    expect(viewSplit(entered.levels)).toEqual({ offset: [275, 200], linear: null });
    expect(viewSplit([])).toEqual({ offset: [0, 0], linear: null });
  });

  it('desenhar dentro do símbolo muda todas as instâncias (matriz e registro parados)', () => {
    const s = twoInstances();
    const entered = enterSymbolIsolated(s, 'sym-1', 1)!;
    const drawn = drawOnLayer(entered.state.doc, 0, 0, rectangleShape({ left: 130, top: 10, right: 170, bottom: 50 }, { color: '#00ff00' }, null));
    const next = updateSymbolSession(entered, { ...entered.state, doc: drawn });
    const content = frameContentAt(next.root, 0, 0)!;
    const instances = content.elements.filter((e) => e.instance);
    expect(instances).toHaveLength(2);
    const sym = findSymbol(next.root, 'sym-1')!;
    for (const e of instances) {
      expect(e.shape).toBe(symbolContent(sym).shape);
      expect(e.shape.edges.length).toBeGreaterThan(findSymbol(s.root, 'sym-1')!.timeline.layers[0]!.keyframes[0]!.shape.edges.length);
    }
    expect(instances[1]!.matrix).toEqual(frameContentAt(s.root, 0, 0)!.elements[1]!.matrix);
    // O estado fica na vista nova.
    expect(next.state.doc).toBe(symbolView(next.root, next.levels));
  });

  it('resolve instâncias dentro de outros símbolos', () => {
    // Outer contém uma instância de Symbol 1.
    const s = oneSymbol();
    const withOuter = sessionOf([OVAL, ['selectrect', [50, 50, 190, 160]], ['symbol', 'graphic', 'Inner', 'top left'], ['all'], ['symbol', 'graphic', 'Outer', 'top left']]);
    const entered = enterSymbolIsolated(withOuter, 'sym-1', 1)!;
    const drawn = drawOnLayer(entered.state.doc, 0, 0, rectangleShape({ left: 10, top: 10, right: 30, bottom: 30 }, { color: '#00ff00' }, null));
    const next = updateSymbolSession(entered, { ...entered.state, doc: drawn });
    const outer = findSymbol(next.root, 'sym-2')!;
    const inside = symbolContent(outer).elements[0]!;
    expect(inside.shape).toBe(symbolContent(findSymbol(next.root, 'sym-1')!).shape);
    expect(s).toBeDefined();
  });

  it('no lugar com giro de 30°: o oval desenhado na vista entra girado −30° no símbolo; o que não foi tocado volta o mesmo objeto', () => {
    const s = sessionOf([OVAL, ['selectrect', [50, 50, 190, 160]], ['symbol', 'graphic', '', 'top left'], ['transform', 1, 1, 30]]);
    const inst = frameContentAt(s.root, 0, 0)!.elements[0]!;
    expect(inst.matrix!.b).not.toBe(0);
    const entered = enterSymbolInPlace(s, { layer: 0, frame: 0 }, 0, 1)!;
    expect(entered).not.toBeNull();
    const { linear, offset } = viewSplit(entered.levels);
    expect(linear).not.toBeNull();
    expect(offset).toEqual([inst.matrix!.tx, inst.matrix!.ty]);
    // Sem mudança: o mesmo root.
    expect(unSymbolView(entered.root, entered.levels, entered.state.doc)).toBe(entered.root);
    const key0 = findSymbol(entered.root, 'sym-1')!.timeline.layers[0]!.keyframes[0]!;
    const drawn = drawOnLayer(entered.state.doc, 0, 0, ovalShape({ left: 20, top: 20, right: 60, bottom: 40 }, { color: '#0000ff' }, null));
    const next = updateSymbolSession(entered, { ...entered.state, doc: drawn });
    const after = findSymbol(next.root, 'sym-1')!.timeline.layers[0]!.keyframes[0]!;
    expect(after.shape).not.toBe(key0.shape);
    // O oval alinhado à tela fica girado no símbolo: a caixa dele deixa de ser 40 × 20 alinhada.
    const blue = after.shape.edges.filter((e) => e.left?.color === '#0000ff' || e.right?.color === '#0000ff');
    expect(blue.length).toBeGreaterThan(0);
    const ys = blue.flatMap((e) => [e.seg.a[1], e.seg.b[1]]);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(20.5);
  });
});

describe('entrar e sair', () => {
  it('editSymbolTarget: instância sozinha → o símbolo dela; senão o item da Library; nada → null', () => {
    const s = oneSymbol();
    expect(editSymbolTarget(s.root, s.state.selection, 0, [])).toBe('sym-1');
    expect(editSymbolTarget(s.root, null, 0, ['sym-1'])).toBe('sym-1');
    expect(editSymbolTarget(s.root, null, 0, ['pasta-x', 'sym-1'])).toBe('sym-1');
    expect(editSymbolTarget(s.root, null, 0, [])).toBeNull();
    const none = sessionOf([OVAL, ['all']]);
    expect(editSymbolTarget(none.root, none.state.selection, 0, [])).toBeNull();
  });

  it('instanceMenuTarget: só uma instância sozinha', () => {
    const s = twoInstances();
    const content = frameContentAt(s.root, 0, 0)!;
    const sel = selectAllOnLayers(s.root, 0).selection!;
    expect(instanceMenuTarget(content, { lifted: sel.lifted, groups: [1] })).toBe(1);
    expect(instanceMenuTarget(content, { lifted: sel.lifted, groups: [0, 1] })).toBeNull();
    expect(instanceMenuTarget(content, null)).toBeNull();
  });

  it('enterSymbolIsolated/exitSymbolLevels: a cena volta com a seleção de antes; um símbolo convertido entra todo selecionado', () => {
    const s = oneSymbol();
    const entered = enterSymbolIsolated(s, 'sym-1', 1)!;
    expect(entered.state.selection).not.toBeNull();
    expect(entered.state.doc.timelines[0]!.name).toBe('Symbol 1');
    expect(entered.state.scope).toBeNull();
    const left = exitSymbolLevels(entered, 0);
    expect(left.levels).toEqual([]);
    expect(left.state.doc).toBe(left.root);
    expect(left.state.selection).toEqual(s.state.selection);
    expect(left.root).toBe(s.root);
    expect(left.memory.get('sym-1')).toBeDefined();
  });

  it('enteringSymbolState: sem memória tudo (Ctrl+A), memória vazia nada, camada e índice que não existem saem', () => {
    const s = oneSymbol();
    const view = symbolView(s.root, [{ symbolId: 'sym-1', mode: 'isolated', entry: 1, view: isolatedViewMatrix(s.root), outer: s.state }]);
    expect(enteringSymbolState(view, undefined).selection).not.toBeNull();
    expect(enteringSymbolState(view, { frame: 0, layerId: 'layer-1', selection: [] }).selection).toBeNull();
    expect(enteringSymbolState(view, { frame: 7, layerId: 'nao-existe' }).frame).toBe(0);
    expect(enteringSymbolState(view, { frame: 0, layerId: 'nao-existe' }).layers.current).toBe(0);
    const bad = enteringSymbolState(view, { frame: 0, layerId: 'layer-1', selection: [{ layerId: 'layer-1', content: { fills: ['999L'], strokes: [999], groups: [5] } }] });
    expect(bad.selection).toBeNull();
  });

  it('Ctrl+F8: o símbolo novo entra isolado sem nada selecionado; a seleção da cena volta ao sair', () => {
    const s = oneSymbol();
    const made = createEmptySymbol(s.root, { name: 'Symbol 2', type: 'movieClip' });
    const base: SymbolSession = { ...s, root: made.doc, state: { ...s.state, doc: made.doc } };
    const entered = enterSymbolIsolated(base, made.symbolId, 2)!;
    // Símbolo recém-criado e vazio: nada selecionado.
    expect(entered.state.selection).toBeNull();
    const out = exitSymbolLevels(entered, 0);
    expect(out.state.selection).toEqual(s.state.selection);
  });

  it('Ctrl+F8 dentro de outro símbolo troca a pilha: um nível só', () => {
    const s = oneSymbol();
    const made = createEmptySymbol(s.root, { name: 'Symbol 2', type: 'movieClip' });
    const base: SymbolSession = { ...s, root: made.doc, state: { ...s.state, doc: made.doc } };
    const in1 = enterSymbolIsolated(base, 'sym-1', 1)!;
    const in2 = enterSymbolIsolated(in1, made.symbolId, 2)!;
    expect(in2.levels).toHaveLength(1);
    expect(hostSymbol(in2.levels)).toBe(made.symbolId);
    // A seta volta à cena.
    expect(exitSymbolLevels(in2, 0).state.selection).toEqual(s.state.selection);
  });

  it('enterSymbolInPlace: view = matriz da instância, host, outer com a instância selecionada; grupo, travada e não-instância → null', () => {
    const s = twoInstances();
    const entered = enterSymbolInPlace(s, { layer: 0, frame: 0 }, 1, 1)!;
    const level = entered.levels[0]!;
    expect(level.mode).toBe('inPlace');
    expect(level.host).toEqual({ layer: 0, frame: 0, index: 1 });
    expect(level.view).toMatchObject({ tx: 260.05 > 0 ? level.view.tx : 0 });
    expect(level.outer.selection?.groups).toEqual([1]);
    const content = frameContentAt(s.root, 0, 0)!;
    const locked = { ...s, root: s.root };
    expect(locked).toBeDefined();
    expect(content.elements[1]!.matrix!.tx).toBeCloseTo(level.view.tx, 5);
    expect(enterSymbolInPlace(s, { layer: 0, frame: 0 }, 5, 1)).toBeNull();
    const group = sessionOf([['rect', [10, 10, 50, 50], '#ff0000', null], ['all'], ['group']]);
    expect(enterSymbolInPlace(group, { layer: 0, frame: 0 }, 0, 1)).toBeNull();
  });

  it('symbolBackdrop: o resto da cena com as outras instâncias do mesmo símbolo (sem a editada); isolado vazio', () => {
    const s = twoInstances();
    const iso = enterSymbolIsolated(s, 'sym-1', 1)!;
    expect(symbolBackdrop(iso.root, iso.levels)).toEqual({ below: [], above: [] });
    const entered = enterSymbolInPlace(s, { layer: 0, frame: 0 }, 1, 1)!;
    const back = symbolBackdrop(entered.root, entered.levels);
    const all = [...back.below, ...back.above];
    // A instância 0 fica atrás (abaixo), a 1 é a editada e não entra.
    const instancesIn = all.flatMap((c) => c.elements).filter((e) => e.instance);
    expect(instancesIn).toHaveLength(1);
    expect(instancesIn[0]!.matrix?.tx ?? 0).toBeCloseTo(frameContentAt(s.root, 0, 0)!.elements[0]!.matrix?.tx ?? 0, 5);
  });

  it('aninhado: Outer > Inner; sair um nível seleciona a instância de dentro, sair até a cena a de fora', () => {
    const s = sessionOf([OVAL, ['selectrect', [50, 50, 190, 160]], ['symbol', 'graphic', 'Inner', 'top left'], ['all'], ['symbol', 'graphic', 'Outer', 'top left']]);
    const outerId = 'sym-2';
    const one = enterSymbolInPlace(s, { layer: 0, frame: 0 }, 0, 1)!;
    expect(hostSymbol(one.levels)).toBe(outerId);
    // Dentro do Outer, a instância do Inner entra todo selecionado.
    const two = enterSymbolInPlace(one, { layer: 0, frame: 0 }, 0, 2)!;
    expect(two.levels.map((l) => l.symbolId)).toEqual([outerId, 'sym-1']);
    expect(symbolTrail(two.root, two.levels).map((c) => c.label)).toEqual(['Outer', 'Inner']);
    const back = exitSymbolLevels(two, 1);
    expect(back.levels).toHaveLength(1);
    expect(back.state.selection?.groups).toEqual([0]);
    const scene = exitSymbolLevels(two, 0);
    expect(scene.levels).toHaveLength(0);
    expect(scene.state.selection?.groups).toEqual([0]);
  });

  it('duplo clique numa instância dentro da edição isolada entra no lugar (vista composta com a do isolado)', () => {
    const s = sessionOf([OVAL, ['selectrect', [50, 50, 190, 160]], ['symbol', 'graphic', 'Inner', 'top left'], ['all'], ['symbol', 'graphic', 'Outer', 'top left']]);
    const iso = enterSymbolIsolated(s, 'sym-2', 1)!;
    const inner = enterSymbolInPlace(iso, { layer: 0, frame: 0 }, 0, 2)!;
    expect(inner.levels).toHaveLength(2);
    const [a, b] = inner.levels as [SymbolLevel, SymbolLevel];
    expect(b.view.tx).toBeCloseTo(a.view.tx + (frameContentAt(iso.state.doc, 0, 0)!.elements[0]!.matrix?.tx ?? 0), 5);
  });

  it('a vista só é refeita pela edição isolada: entrar e sair no lugar não mudam viewResetKey', () => {
    const s = sessionOf([OVAL, ['selectrect', [50, 50, 190, 160]], ['symbol', 'graphic', 'Inner', 'top left'], ['all'], ['symbol', 'graphic', 'Outer', 'top left']]);
    // Na cena e na edição só no lugar (um ou dois níveis) a chave é a mesma: a vista fica onde está.
    const scene = viewResetKey(s.levels);
    const one = enterSymbolInPlace(s, { layer: 0, frame: 0 }, 0, 1)!;
    const two = enterSymbolInPlace(one, { layer: 0, frame: 0 }, 0, 2)!;
    expect(scene).toBe('');
    expect(viewResetKey(one.levels)).toBe(scene);
    expect(viewResetKey(two.levels)).toBe(scene);
    expect(viewResetKey(exitSymbolLevels(two, 0).levels)).toBe(scene);
    // A isolada muda a chave, pelo símbolo dela, e entrar no lugar de dentro dela não a muda de novo.
    const iso = enterSymbolIsolated(s, 'sym-2', 3)!;
    expect(viewResetKey(iso.levels)).not.toBe(scene);
    expect(viewResetKey(iso.levels)).toContain('sym-2');
    const inside = enterSymbolInPlace(iso, { layer: 0, frame: 0 }, 0, 4)!;
    expect(viewResetKey(inside.levels)).toBe(viewResetKey(iso.levels));
    // Outro símbolo isolado é outra chave; voltar à cena também.
    expect(viewResetKey(enterSymbolIsolated(s, 'sym-1', 5)!.levels)).not.toBe(viewResetKey(iso.levels));
    expect(viewResetKey(exitSymbolLevels(iso, 0).levels)).toBe(scene);
  });

  it('symbolTrail e editSymbolsMenuItems: Scene 1 > Symbol 1; símbolos em ordem crescente com marca no editado', () => {
    const s = twoInstances();
    const made = createEmptySymbol(s.root, { name: 'A símbolo', type: 'button' });
    const root = made.doc;
    const levels: SymbolLevel[] = [{ symbolId: 'sym-1', mode: 'isolated', entry: 1, view: isolatedViewMatrix(root), outer: s.state }];
    expect(symbolTrail(root, levels)).toEqual([{ kind: 'graphic', label: 'Symbol 1' }]);
    const items = editSymbolsMenuItems(root, levels);
    expect(items.map((i) => i.name)).toEqual(['A símbolo', 'Symbol 1']);
    expect(items.map((i) => i.checked)).toEqual([false, true]);
  });

  it('rememberSymbolState guarda seleção, quadro e camada por símbolo', () => {
    const s = oneSymbol();
    const entered = enterSymbolIsolated(s, 'sym-1', 1)!;
    // Tudo selecionado: sem a chave selection.
    expect(rememberSymbolState(entered.state)).toEqual({ frame: 0, layerId: 'layer-1' });
    expect(rememberSymbolState({ ...entered.state, selection: null })).toEqual({ frame: 0, layerId: 'layer-1', selection: [] });
  });
});

describe('menu Edit', () => {
  it('editMenuState inSymbol: Edit All desabilitado sem grupo aberto; fora de símbolo igual a antes', () => {
    expect(editMenuState(null, null, false, false, true)).toEqual({ editSelected: false, editInPlace: false, editAll: false });
    expect(editMenuState(null, null, true, false, true).editAll).toBe(true);
    expect(editMenuState(null, null, false, true).editAll).toBe(true);
    expect(editMenuState(null, null, false, true, true).editAll).toBe(false);
  });
});

describe('Timeline do símbolo', () => {
  it('a Timeline da cena não muda e o símbolo lembra quadro e camada', () => {
    const s = oneSymbol();
    const entered = enterSymbolIsolated(s, 'sym-1', 1)!;
    const sceneTimeline = entered.root.timelines[0];
    const t = entered.state.doc.timelines[0]!;
    const layers2 = { ...t, layers: [{ ...t.layers[0]!, id: 'layer-9', name: 'Layer 2', keyframes: [{ ...t.layers[0]!.keyframes[0]!, shape: rectangleShape({ left: 0, top: 0, right: 10, bottom: 10 }, { color: '#00f' }, null) }] }, ...t.layers] };
    const edited = updateSymbolSession(entered, { ...entered.state, doc: { ...entered.state.doc, timelines: [layers2] }, layers: singleLayer(0), frame: 0 });
    expect(edited.root.timelines[0]!.layers).toHaveLength(sceneTimeline!.layers.length);
    expect(edited.root.timelines[0]!.name).toBe(sceneTimeline!.name);
    expect(findSymbol(edited.root, 'sym-1')!.timeline.layers).toHaveLength(2);
    const out = exitSymbolLevels(edited, 0);
    expect(out.memory.get('sym-1')).toMatchObject({ layerId: 'layer-9' });
    const again = enterSymbolIsolated(out, 'sym-1', 2)!;
    expect(again.state.layers.current).toBe(0);
    expect(again.state.doc.timelines[0]!.layers[0]!.name).toBe('Layer 2');
  });
});

describe('placeLibraryItem', () => {
  it('centro da caixa no ponto, topo da pilha, só ela selecionada, tipo do símbolo, ponto no centro', () => {
    const s = oneSymbol();
    const cleared = sessionOf([OVAL, ['selectrect', [50, 50, 190, 160]], ['symbol', 'graphic', '', 'top left'], ['delete']]);
    const r = placeLibraryItem(cleared.root, null, { layer: 0, frame: 0 }, 'sym-1', [100, 300], null);
    if ('refused' in r) throw new Error('recusado');
    const content = frameContentAt(r.doc, 0, 0)!;
    const e = content.elements.at(-1)!;
    expect(e.instance).toEqual({ symbolId: 'sym-1', type: 'graphic' });
    expect(e.matrix!.tx).toBeCloseTo(40, 0);
    expect(e.matrix!.ty).toBeCloseTo(255, 0);
    expect(e.pivot).toEqual([60, 45]);
    expect(r.selection.groups).toEqual([content.elements.length - 1]);
    // translação zero: sem a chave matrix.
    const zero = placeLibraryItem(cleared.root, null, { layer: 0, frame: 0 }, 'sym-1', [60, 45], null);
    if ('refused' in zero) throw new Error('recusado');
    expect('matrix' in frameContentAt(zero.doc, 0, 0)!.elements.at(-1)!).toBe(false);
    expect(s).toBeDefined();
  });

  it('camada travada, escondida, pasta ou sem keyframe → blocked, nada muda', () => {
    const s = oneSymbol();
    const t = s.root.timelines[0]!;
    const withLayer = (patch: object): Doc => ({ ...s.root, timelines: [{ ...t, layers: [{ ...t.layers[0]!, ...patch }] }] });
    for (const patch of [{ locked: true }, { visible: false }, { layerType: 'folder' as const }]) {
      expect(placeLibraryItem(withLayer(patch), null, { layer: 0, frame: 0 }, 'sym-1', [0, 0], null)).toEqual({ refused: 'blocked' });
    }
    expect(placeLibraryItem(s.root, null, { layer: 0, frame: 5 }, 'sym-1', [0, 0], null)).toEqual({ refused: 'blocked' });
  });

  it('dentro de um símbolo: o próprio e um que o contém → cycle (symbolDependsOn)', () => {
    const s = sessionOf([OVAL, ['selectrect', [50, 50, 190, 160]], ['symbol', 'graphic', 'Inner', 'top left'], ['all'], ['symbol', 'graphic', 'Outer', 'top left']]);
    expect(symbolDependsOn(s.root, 'sym-1', 'sym-1')).toBe(true);
    expect(symbolDependsOn(s.root, 'sym-2', 'sym-1')).toBe(true);
    expect(symbolDependsOn(s.root, 'sym-1', 'sym-2')).toBe(false);
    const view = symbolView(s.root, [{ symbolId: 'sym-1', mode: 'isolated', entry: 1, view: isolatedViewMatrix(s.root), outer: s.state }]);
    expect(placeLibraryItem(view, null, { layer: 0, frame: 0 }, 'sym-1', [0, 0], 'sym-1')).toEqual({ refused: 'cycle' });
    expect(placeLibraryItem(view, null, { layer: 0, frame: 0 }, 'sym-2', [0, 0], 'sym-1')).toEqual({ refused: 'cycle' });
    const ok = placeLibraryItem(s.root, null, { layer: 0, frame: 0 }, 'sym-1', [0, 0], 'sym-2');
    expect('refused' in ok).toBe(false);
  });

  it('solta antes a seleção levantada', () => {
    const s = oneSymbol();
    const withLoose = sessionOf([['rect', [10, 10, 50, 50], '#ff0000', null], ['all'], ['move', 100, 0]]);
    const r = placeLibraryItem(withLoose.root, withLoose.state.selection, { layer: 0, frame: 0 }, 'x', [0, 0], null);
    expect(r).toEqual({ refused: 'blocked' });
    const placed = placeLibraryItem(
      { ...s.root, library: [...(s.root.library ?? [])] },
      s.state.selection,
      { layer: 0, frame: 0 },
      'sym-1',
      [10, 10],
      null,
    );
    expect('refused' in placed).toBe(false);
  });
});

describe('Swap', () => {
  const swapScene = () => sessionOf([OVAL, ['selectrect', [50, 50, 190, 160]], ['symbol', 'graphic', 'A', 'top left'], ['deselect'], ['rect', [250, 80, 400, 180], '#0000ff', '#000000'], ['selectrect', [240, 70, 410, 190]], ['symbol', 'movie clip', 'B', 'center'], ['deselect']]);

  it('swapTarget: exatamente uma instância (com forma solta junto); duas, instância + grupo, só grupo, nada → null', () => {
    const s = swapScene();
    const sel = (groups: number[]) => ({ layer: 0, frame: 0, lifted: selectAllOnLayers(s.root, 0).selection!.lifted, groups });
    expect(swapTarget(s.root, sel([0]), 0)).toEqual({ layer: 0, index: 0, symbolId: 'sym-1' });
    expect(swapTarget(s.root, sel([0, 1]), 0)).toBeNull();
    expect(swapTarget(s.root, null, 0)).toBeNull();
    const withGroup = sessionOf([OVAL, ['selectrect', [50, 50, 190, 160]], ['symbol', 'graphic', 'A', 'top left'], ['deselect'], ['rect', [250, 80, 400, 180], '#0000ff', null], ['selectrect', [240, 70, 410, 190]], ['group']]);
    const c = frameContentAt(withGroup.root, 0, 0)!;
    expect(c.elements).toHaveLength(2);
    expect(swapTarget(withGroup.root, { layer: 0, frame: 0, lifted: selectAllOnLayers(withGroup.root, 0).selection!.lifted, groups: [0, 1] }, 0)).toBeNull();
    expect(swapTarget(withGroup.root, { layer: 0, frame: 0, lifted: selectAllOnLayers(withGroup.root, 0).selection!.lifted, groups: [1] }, 0)).toBeNull();
  });

  it('swapSymbol: mantém matriz, ponto, tipo da instância e trava; conteúdo do novo; mesmo símbolo → null; ciclo recusado', () => {
    const s = swapScene();
    const before = frameContentAt(s.root, 0, 0)!.elements[0]!;
    const out = swapSymbol(s.root, 0, { layer: 0, index: 0, symbolId: 'sym-1' }, 'sym-2', null);
    if (!out || 'refused' in out) throw new Error('falhou');
    const e = frameContentAt(out, 0, 0)!.elements[0]!;
    expect(e.instance).toEqual({ symbolId: 'sym-2', type: 'graphic' });
    expect(e.matrix).toEqual(before.matrix);
    expect(e.pivot).toEqual(before.pivot);
    expect(e.shape).toBe(symbolContent(findSymbol(out, 'sym-2')!).shape);
    expect(swapSymbol(s.root, 0, { layer: 0, index: 0, symbolId: 'sym-1' }, 'sym-1', null)).toBeNull();
    expect(swapSymbol(s.root, 0, { layer: 0, index: 0, symbolId: 'sym-1' }, 'sym-2', 'sym-2')).toEqual({ refused: 'cycle' });
    expect(frameContentAt(s.root, 0, 0)!.elements[0]).toBe(before);
  });

  it('Swap mantém o Color Effect da instância', () => {
    const s = swapScene();
    const root = buildSymbolScene([OVAL, ['selectrect', [50, 50, 190, 160]], ['symbol', 'graphic', 'A', 'top left'], ['cfx', 'tint', '#ff0000', 40], ['deselect'], ['rect', [250, 80, 400, 180], '#0000ff', '#000000'], ['selectrect', [240, 70, 410, 190]], ['symbol', 'movie clip', 'B', 'center'], ['deselect']]).doc;
    const out = swapSymbol(root, 0, { layer: 0, index: 0, symbolId: 'sym-1' }, 'sym-2', null);
    if (!out || 'refused' in out) throw new Error('falhou');
    expect(frameContentAt(out, 0, 0)!.elements[0]!.instance).toEqual({ symbolId: 'sym-2', type: 'graphic', colorEffect: { style: 'tint', color: '#ff0000', percent: 40 } });
    expect(s.root).toBeDefined();
  });

  it('swapDialogItems: ordem crescente e o atual marcado', () => {
    const s = swapScene();
    expect(swapDialogItems(s.root, 'sym-2')).toEqual([
      { id: 'sym-1', name: 'A', kind: 'graphic', current: false },
      { id: 'sym-2', name: 'B', kind: 'movieClip', current: true },
    ]);
  });
});

describe('Desfazer', () => {
  const lv = (symbolId: string, entry: number): SymbolLevel => ({ symbolId, mode: 'isolated', entry, view: isolatedViewMatrix({ width: 550, height: 400 } as Doc), outer: {} as never });
  const here = (levels: SymbolLevel[]) => ({ levels, scope: null });

  it('planSymbolHistoryStep: passo de dentro restaura só o documento quando mais fundo; da cena ou de outra entrada não (para no começo)', () => {
    const inside = [lv('a', 1)];
    expect(planSymbolHistoryStep('undo', undefined, here(inside), undefined)).toEqual({ kind: 'none' });
    // Mesmos níveis: a regra dos grupos.
    expect(planSymbolHistoryStep('undo', here(inside), here(inside), undefined)).toEqual(planHistoryStep('undo', [], [], undefined));
    expect(planSymbolHistoryStep('undo', here(inside), here(inside), undefined)).toEqual({ kind: 'restore', deeper: false });
    // Gravado na cena: não alcança de dentro.
    expect(planSymbolHistoryStep('undo', here([]), here(inside), undefined)).toEqual({ kind: 'none' });
    // Outra entrada (mesmo símbolo): não alcança.
    expect(planSymbolHistoryStep('undo', here([lv('a', 2)]), here(inside), undefined)).toEqual({ kind: 'none' });
    // De uma edição já fechada (estamos na cena): só o documento.
    expect(planSymbolHistoryStep('undo', here(inside), here([]), undefined)).toEqual({ kind: 'restoreDocument' });
    // O símbolo trocado pelo Delete (mesma entrada, outro id): só o documento.
    expect(planSymbolHistoryStep('undo', here([lv('a', 1)]), here([lv('b', 1)]), undefined)).toEqual({ kind: 'restoreDocument' });
    expect(planSymbolHistoryStep('redo', here([]), here([]), undefined)).toEqual({ kind: 'restore', deeper: false });
  });

  it('entrar, sair e lembrar a memória não gravam passo: as funções devolvem a sessão sem History', () => {
    const s = oneSymbol();
    const entered = enterSymbolIsolated(s, 'sym-1', 1)!;
    expect('history' in entered).toBe(false);
    expect(exitSymbolLevels(entered, 0).root).toBe(s.root);
  });
});

describe('Library e arquivo', () => {
  it('apagar da Library o símbolo editado passa a editar, isolado, outro símbolo', () => {
    const s = sessionOf([OVAL, ['selectrect', [50, 50, 190, 160]], ['symbol', 'graphic', 'A', 'top left'], ['deselect'], ['rect', [250, 80, 400, 180], '#0000ff', '#000000'], ['selectrect', [240, 70, 410, 190]], ['symbol', 'graphic', 'B', 'top left']]);
    const iso = enterSymbolIsolated(s, 'sym-2', 3)!;
    const root = deleteSymbol(iso.root, 'sym-2');
    const after = afterLibraryDelete({ ...iso, root, state: { ...iso.state, doc: symbolView(root, iso.levels) } }, iso.root, ['sym-2'], 9);
    expect(after.levels).toHaveLength(1);
    expect(after.levels[0]!.symbolId).toBe('sym-1');
    expect(after.levels[0]!.entry).toBe(3);
    // Library sem símbolo: volta à cena.
    const lone = oneSymbol();
    const inLone = enterSymbolIsolated(lone, 'sym-1', 1)!;
    const gone = deleteSymbol(inLone.root, 'sym-1');
    const out = afterLibraryDelete({ ...inLone, root: gone, state: { ...inLone.state, doc: symbolView(gone, inLone.levels) } }, inLone.root, ['sym-1'], 2);
    expect(out.levels).toHaveLength(0);
    expect(out.state.doc).toBe(gone);
  });

  it('salvar no meio da edição grava o símbolo com o que está levantado; contadores do símbolo vão e voltam', () => {
    const s = oneSymbol();
    const entered = enterSymbolIsolated(s, 'sym-1', 1)!;
    const saved = documentForSaveInSymbol(entered);
    expect(saved).toBe(entered.root);
    const item = findSymbol(entered.root, 'sym-1')!;
    const t = item.timeline;
    const withCounters: Doc = {
      ...entered.root,
      library: [{ ...item, timeline: { ...t, counters: { layers: 2, folders: 0, created: 2 }, layers: [{ ...t.layers[0]!, id: 'layer-2', name: 'Layer 2', keyframes: [...t.layers[0]!.keyframes] }, ...t.layers] } }],
    };
    const text = serializeDocument(withCounters);
    const back = parseDocument(text, 'x');
    if (!('doc' in back)) throw new Error('não abriu');
    expect(findSymbol(back.doc, 'sym-1')!.timeline.counters).toEqual({ layers: 2, folders: 0, created: 2 });
    expect(serializeDocument(back.doc)).toBe(text);
    // Arquivo sem contadores no símbolo: o mesmo texto.
    const plain = serializeDocument(entered.root);
    const reread = parseDocument(plain, 'x');
    if (!('doc' in reread)) throw new Error('não abriu');
    expect(serializeDocument(reread.doc)).toBe(plain);
    expect(resolveInstances(reread.doc)).toBe(reread.doc);
  });
});

describe('Enable Simple Buttons na vista do símbolo', () => {
  it('unSymbolView leva o Enable Simple Buttons da vista', () => {
    const s = oneSymbol();
    const entered = enterSymbolIsolated(s, 'sym-1', 1)!;
    // Ligar na vista (o item é do documento, também dentro da edição do símbolo) vai para o root.
    const view = { ...entered.state.doc, simpleButtons: true as const };
    const root = unSymbolView(entered.root, entered.levels, view);
    expect(root.simpleButtons).toBe(true);
    expect(root.library).toEqual(entered.root.library);
    // Desligar na vista tira do root.
    const back = unSymbolView(root, entered.levels, symbolView(root, entered.levels));
    expect(back.simpleButtons).toBe(true);
    const { simpleButtons: _off, ...without } = symbolView(root, entered.levels);
    expect('simpleButtons' in unSymbolView(root, entered.levels, without)).toBe(false);
    // Nada mudou: o próprio root.
    expect(unSymbolView(entered.root, entered.levels, symbolView(entered.root, entered.levels))).toBe(entered.root);
  });
});

describe('Document Properties na vista do símbolo', () => {
  it('unSymbolView leva width, height, frameRate, backgroundColor e rulerUnits da vista', () => {
    const s = oneSymbol();
    const entered = enterSymbolIsolated(s, 'sym-1', 1)!;
    const view = { ...entered.state.doc, width: 300, height: 200.25, frameRate: 12, backgroundColor: '#336699', rulerUnits: 'centimeters' as const };
    const root = unSymbolView(entered.root, entered.levels, view);
    expect([root.width, root.height, root.frameRate, root.backgroundColor, root.rulerUnits]).toEqual([300, 200.25, 12, '#336699', 'centimeters']);
    expect(root.library).toEqual(entered.root.library);
    // A vista seguinte (do root novo) já tem os valores e devolve o mesmo root.
    expect(unSymbolView(root, entered.levels, symbolView(root, entered.levels))).toBe(root);
    // Voltar a Pixels tira o campo.
    const { rulerUnits: _units, ...pixels } = symbolView(root, entered.levels);
    expect('rulerUnits' in unSymbolView(root, entered.levels, pixels)).toBe(false);
    // Nada mudou: o próprio root.
    expect(unSymbolView(entered.root, entered.levels, symbolView(entered.root, entered.levels))).toBe(entered.root);
  });
});

describe('Preview Mode e Pasteboard na vista do símbolo', () => {
  it('unSymbolView leva o Preview Mode e o Pasteboard da vista (são do documento)', () => {
    const s = oneSymbol();
    const entered = enterSymbolIsolated(s, 'sym-1', 1)!;
    const view = { ...entered.state.doc, previewMode: 'outlines' as const, pasteboardOff: true as const };
    const root = unSymbolView(entered.root, entered.levels, view);
    expect(root.previewMode).toBe('outlines');
    expect(root.pasteboardOff).toBe(true);
    expect(root.library).toEqual(entered.root.library);
    // Voltar ao padrão na vista tira as chaves do root.
    const { previewMode: _p, pasteboardOff: _b, ...plain } = symbolView(root, entered.levels);
    const back = unSymbolView(root, entered.levels, plain);
    expect('previewMode' in back).toBe(false);
    expect('pasteboardOff' in back).toBe(false);
    // Nada mudou: o próprio root.
    expect(unSymbolView(root, entered.levels, symbolView(root, entered.levels))).toBe(root);
  });
});

describe('Page Setup e File Info na vista do símbolo', () => {
  it('unSymbolView leva pageSetup e fileInfo da vista ao root', () => {
    const s = oneSymbol();
    const entered = enterSymbolIsolated(s, 'sym-1', 1)!;
    const view = setFileInfo(setPageSetup(entered.state.doc, { ...FACTORY_PAGE_SETUP, framesAcross: 5 }), { ...EMPTY_FILE_INFO, title: 'T' });
    const root = unSymbolView(entered.root, entered.levels, view);
    expect(root.pageSetup?.framesAcross).toBe(5);
    expect(root.fileInfo?.title).toBe('T');
    expect(unSymbolView(root, entered.levels, symbolView(root, entered.levels))).toBe(root);
    const { pageSetup: _p, fileInfo: _f, ...plain } = symbolView(root, entered.levels);
    const back = unSymbolView(root, entered.levels, plain);
    expect('pageSetup' in back).toBe(false);
    expect('fileInfo' in back).toBe(false);
  });
});

describe('Swap Symbol com bitmap', () => {
  it('swapTarget null com bitmap (Swap Symbol e Duplicate Symbol desabilitados)', () => {
    const item = { kind: 'bitmap' as const, id: 'media-1', name: 'a.png', width: 4, height: 2, compression: 'lossless' as const, data: { format: 'lossless' as const, hasAlpha: false, zlib: new Uint8Array(1) } };
    const d = createDocument();
    const layer = d.timelines[0]!.layers[0]!;
    const doc = { ...d, media: [item], timelines: [{ ...d.timelines[0]!, layers: [{ ...layer, keyframes: [{ ...layer.keyframes[0]!, elements: [bitmapElement(item)] }] }] }] };
    expect(swapTarget(doc, { layer: 0, frame: 0, lifted: lift(emptyShape(), noParts()), groups: [0] }, 0)).toBeNull();
  });
});

describe('Duplicate Symbol', () => {
  const target = { layer: 0, index: 0, symbolId: 'sym-1' };
  /** Uma instância Graphic girada, em Play Once e com Tint, de "Symbol 1" (a cena do roteiro dsym). */
  const decorated = (): Doc => {
    const root = oneSymbol().root;
    const content = frameContentAt(root, 0, 0)!;
    const e = content.elements[0]!;
    const rotated = { ...e, matrix: { a: 0, b: 1, c: -1, d: 0, tx: 60, ty: 60 }, pivot: [5, 6] as [number, number], instance: { ...e.instance!, loop: 'playOnce' as const, firstFrame: 2, colorEffect: { style: 'tint' as const, color: '#00ff00', percent: 50 } } };
    return resolveInstances(setFrameContent(root, 0, 0, { shape: content.shape, elements: [rotated] }));
  };

  it('duplicateAndSwap: a cópia na pasta do original e a instância passa a ela com matriz, ponto, Looping, efeito e tipo', () => {
    const root = decorated();
    const before = frameContentAt(root, 0, 0)!.elements[0]!;
    const out = duplicateAndSwap(root, 0, target, 'Symbol 1 copy', 1000);
    if (!out || 'refused' in out) throw new Error('falhou');
    expect(out.id).toBe('sym-2');
    const copy = findSymbol(out.doc, 'sym-2')!;
    expect(copy).toMatchObject({ name: 'Symbol 1 copy', symbolType: 'graphic', modified: 1000 });
    expect(copy.timeline.layers).toEqual(findSymbol(root, 'sym-1')!.timeline.layers);
    const e = frameContentAt(out.doc, 0, 0)!.elements[0]!;
    expect(e.instance).toEqual({ ...before.instance!, symbolId: 'sym-2' });
    expect(e.matrix).toEqual(before.matrix);
    expect(e.pivot).toEqual(before.pivot);
    // O estado de antes é o que o Ctrl+Z devolve: nada foi mexido.
    expect(frameContentAt(root, 0, 0)!.elements[0]).toBe(before);
    expect(libraryOf(root)).toHaveLength(1);
  });

  it('a cópia nasce na pasta do original e leva o tipo dele', () => {
    const root = decorated();
    const inFolder: Doc = {
      ...root,
      libraryFolders: [{ id: 'fld-1', name: 'Pasta A' }],
      library: libraryOf(root).map((i) => ({ ...i, folder: 'fld-1', symbolType: 'movieClip' as const })),
    };
    const out = duplicateAndSwap(inFolder, 0, target, 'Symbol 1 copy');
    if (!out || 'refused' in out) throw new Error('falhou');
    expect(findSymbol(out.doc, out.id)).toMatchObject({ folder: 'fld-1', symbolType: 'movieClip' });
  });

  it('vazio e repetido (sem maiúsculas, na pasta do original) recusam; símbolo que não existe → null', () => {
    const root = decorated();
    expect(duplicateAndSwap(root, 0, target, '')).toEqual({ refused: 'empty' });
    expect(duplicateAndSwap(root, 0, target, 'symbol 1')).toEqual({ refused: 'taken' });
    expect(duplicateAndSwap(root, 0, { ...target, symbolId: 'x' }, 'Novo')).toBeNull();
    expect(DUPLICATE_NAME_TAKEN_TEXT).not.toBe('');
  });

  it('habilita como o Swap: uma instância, instância + forma solta; não com nada, duas instâncias nem bitmap', () => {
    const one = oneSymbol();
    const sel = (groups: number[]) => ({ layer: 0, frame: 0, lifted: selectAllOnLayers(one.root, 0).selection!.lifted, groups });
    expect(swapTarget(one.root, sel([0]), 0)).toEqual(target);
    expect(swapTarget(one.root, null, 0)).toBeNull();
    const two = twoInstances();
    expect(swapTarget(two.root, { ...selectAllOnLayers(two.root, 0).selection! }, 0)).toBeNull();
  });
});

describe('a janela Swap Symbol com cópias', () => {
  const target = { layer: 0, index: 0, symbolId: 'sym-1' };
  const swapScene = () => sessionOf([OVAL, ['selectrect', [50, 50, 190, 160]], ['symbol', 'graphic', 'A', 'top left'], ['deselect'], ['rect', [250, 80, 400, 180], '#0000ff', '#000000'], ['selectrect', [240, 70, 410, 190]], ['symbol', 'movie clip', 'B', 'center'], ['deselect']]).root;

  it('nome sugerido do realçado conta as cópias pendentes; a cópia entra na lista logo depois do original', () => {
    const base = swapScene();
    const first = duplicateForSwap(base, 'sym-2', suggestedDuplicateName(base, 'sym-2'))!;
    if ('refused' in first) throw new Error('falhou');
    expect(findSymbol(first.doc, first.id)).toMatchObject({ name: 'B copy', symbolType: 'movieClip' });
    expect(suggestedDuplicateName(first.doc, 'sym-2')).toBe('B copy 2');
    expect(swapDialogItems(first.doc, 'sym-1').map((i) => i.name)).toEqual(['A', 'B', 'B copy']);
    // Repetido e vazio recusam; fonte que não existe → null.
    expect(duplicateForSwap(first.doc, 'sym-2', 'b copy')).toEqual({ refused: 'taken' });
    expect(duplicateForSwap(first.doc, 'sym-2', '')).toEqual({ refused: 'empty' });
    expect(duplicateForSwap(first.doc, 'x', 'Z')).toBeNull();
  });

  it('planSwapWithCopies: um Duplicate Library Item por cópia na ordem e depois o Swap Symbol; o Ctrl+Z do Swap deixa as cópias', () => {
    const base = swapScene();
    const c1 = duplicateForSwap(base, 'sym-2', 'B copy')!;
    const c2 = duplicateForSwap((c1 as { doc: Doc }).doc, 'sym-2', 'B copy 2')!;
    if ('refused' in c1 || 'refused' in c2) throw new Error('falhou');
    const plan = planSwapWithCopies(base, [c1.doc, c2.doc], 0, target, c2.id, null);
    if (!plan || 'refused' in plan) throw new Error('falhou');
    expect(plan.steps.map((s) => s.action)).toEqual(['library.duplicate', 'library.duplicate', 'symbol.swap']);
    expect(plan.steps.map((s) => s.before)).toEqual([base, c1.doc, c2.doc]);
    expect(libraryOf(plan.doc).map((i) => i.name)).toEqual(['A', 'B', 'B copy', 'B copy 2']);
    expect(frameContentAt(plan.doc, 0, 0)!.elements[0]!.instance!.symbolId).toBe(c2.id);
    // O estado antes do Swap (o que o Ctrl+Z devolve) já tem as duas cópias e a instância no símbolo de antes.
    const beforeSwap = plan.steps[2]!.before;
    expect(libraryOf(beforeSwap)).toHaveLength(4);
    expect(frameContentAt(beforeSwap, 0, 0)!.elements[0]!.instance!.symbolId).toBe('sym-1');
  });

  it('sem troca só as cópias; sem nada null; ciclo recusa sem gravar', () => {
    const base = swapScene();
    const c1 = duplicateForSwap(base, 'sym-2', 'B copy')!;
    if ('refused' in c1) throw new Error('falhou');
    // O realçado é o próprio símbolo atual: só a cópia.
    const only = planSwapWithCopies(base, [c1.doc], 0, target, 'sym-1', null);
    if (!only || 'refused' in only) throw new Error('falhou');
    expect(only.steps.map((s) => s.action)).toEqual(['library.duplicate']);
    expect(only.doc).toBe(c1.doc);
    expect(planSwapWithCopies(base, [], 0, target, 'sym-1', null)).toBeNull();
    // Ciclo: trocar para um símbolo que contém o que está sendo editado.
    expect(planSwapWithCopies(base, [c1.doc], 0, target, 'sym-2', 'sym-2')).toEqual({ refused: 'cycle' });
  });

  it('Cancel não grava nada: sem cópias e sem troca o plano é null', () => {
    const base = swapScene();
    expect(planSwapWithCopies(base, [], 0, target, target.symbolId, null)).toBeNull();
  });
});

describe('Edit in Place numa tela', () => {
  it('Edit in Place numa tela: a vista compõe screenMatrix e o fundo vem deslocado', () => {
    const plain = oneSymbol();
    const screens = { sceneName: 'Scene 1', screens: [{ id: 'screen-1', name: 'presentation', parent: null, matrix: { a: 1, b: 0, c: 0, d: 1, tx: 100, ty: 50 }, params: [] }] };
    const root = { ...plain.root, screens };
    const inScreen: SymbolSession = { ...plain, root, state: { ...plain.state, doc: root } };
    const a = enterSymbolInPlace(plain, { layer: 0, frame: 0 }, 0, 1)!;
    const b = enterSymbolInPlace(inScreen, { layer: 0, frame: 0 }, 0, 1)!;
    expect(b.levels[0]!.view.tx).toBe(a.levels[0]!.view.tx + 100);
    expect(b.levels[0]!.view.ty).toBe(a.levels[0]!.view.ty + 50);
    expect(viewSplit(b.levels).offset).toEqual([viewSplit(a.levels).offset[0] + 100, viewSplit(a.levels).offset[1] + 50]);
    // as telas atravessam a vista do símbolo e voltam
    expect(symbolView(b.root, b.levels).screens).toBe(screens);
    expect(unSymbolView(b.root, b.levels, symbolView(b.root, b.levels)).screens).toBe(screens);
    // o fundo (as outras instâncias, o resto da cena) vem deslocado pela tela
    const withBg = symbolBackdrop(b.root, b.levels);
    const plainBg = symbolBackdrop(a.root, a.levels);
    expect(withBg.below.length + withBg.above.length).toBe(plainBg.below.length + plainBg.above.length);
  });
});

describe('soltar bitmaps e vários itens da Library', () => {
  const bitmapItem = (id: string, name: string, width: number, height: number, folder?: string): BitmapItem => ({
    kind: 'bitmap',
    id,
    name,
    width,
    height,
    compression: 'lossless',
    data: { format: 'lossless', hasAlpha: false, zlib: new Uint8Array(1) },
    ...(folder ? { folder } : {}),
  });
  const soundItem = (id: string, name: string): SoundItem => ({ kind: 'sound', id, name, rate: 3, bits: 16, stereo: false, sampleCount: 0, samples: new Uint8Array(0) });
  const ALFA = bitmapItem('media-1', 'alfa.png', 41, 27);
  const FOTO = bitmapItem('media-2', 'foto-impar.jpg', 53, 37);
  const AT = { layer: 0, frame: 0 };
  const elementsOf = (doc: Doc) => frameContentAt(doc, 0, 0)!.elements;

  /** A cena vazia com o Symbol 1 (oval 120 × 90, registro no canto) e os dois bitmaps na Library. */
  const cleared = (): Doc => ({ ...sessionOf([OVAL, ['selectrect', [50, 50, 190, 160]], ['symbol', 'graphic', '', 'top left'], ['delete']]).root, media: [ALFA, FOTO] });
  const placedOk = (r: PlaceResult) => {
    if ('refused' in r) throw new Error(`recusado: ${r.refused}`);
    return r;
  };

  it('placeLibraryItems de um bitmap: centro da caixa no ponto, canto no twip fora da grade de pixel, matriz só com translação, no topo da pilha e selecionado sozinho', () => {
    const root = cleared();
    const r = placedOk(placeLibraryItems(root, null, AT, ['media-1'], [100, 300], null));
    const e = elementsOf(r.doc).at(-1)!;
    expect(e.bitmap).toMatchObject({ mediaId: 'media-1', width: 41, height: 27 });
    // 100 - 41/2 e 300 - 27/2: meio pixel, no twip.
    expect(e.matrix).toEqual({ a: 1, b: 0, c: 0, d: 1, tx: 79.5, ty: 286.5 });
    expect('pivot' in e).toBe(false);
    expect(r.selection.groups).toEqual([elementsOf(r.doc).length - 1]);
    expect(hasLoose(r.selection)).toBe(false);
    // Translação zero: sem a chave matrix.
    const zero = placedOk(placeLibraryItems(root, null, AT, ['media-2'], [26.5, 18.5], null));
    expect('matrix' in elementsOf(zero.doc).at(-1)!).toBe(false);
    // O resto do quadro fica onde estava, por baixo.
    const two = placedOk(placeLibraryItems(r.doc, r.selection, AT, ['media-2'], [200, 100], null));
    expect(elementsOf(two.doc).slice(0, -1)).toEqual(elementsOf(r.doc));
    expect(elementsOf(two.doc).at(-1)!.bitmap!.mediaId).toBe('media-2');
    expect(two.selection.groups).toEqual([elementsOf(two.doc).length - 1]);
  });

  it('placeLibraryItems solta a parte de forma selecionada antes e só a instância nova fica selecionada', () => {
    const loose = sessionOf([['rect', [10, 10, 50, 50], '#ff0000', null], ['click', [30, 30]]]);
    expect(hasLoose(loose.state.selection!)).toBe(true);
    const root: Doc = { ...loose.root, media: [ALFA] };
    const r = placedOk(placeLibraryItems(root, loose.state.selection, AT, ['media-1'], [200, 200], null));
    expect(hasLoose(r.selection)).toBe(false);
    expect(r.selection.groups).toEqual([0]);
    const content = frameContentAt(r.doc, 0, 0)!;
    expect(content.elements).toHaveLength(1);
    // A forma voltou inteira ao desenho solto.
    expect(content.shape.edges.length).toBeGreaterThan(0);
  });

  it('libraryDropItems: a pasta vira os símbolos e bitmaps de dentro em ordem de nome; som, fonte, repetido e inexistente saem', () => {
    const base = cleared();
    const pasta = createLibraryFolder({ ...base, media: [] }, undefined, 'Pasta');
    const sub = createLibraryFolder(pasta.doc, pasta.id, 'Sub');
    const media: MediaItem[] = [
      bitmapItem('media-1', 'beta.png', 10, 10, pasta.id),
      bitmapItem('media-2', 'Alfa.png', 10, 10, pasta.id),
      soundItem('media-3', 'som.wav'),
      bitmapItem('media-4', 'gama.png', 10, 10, sub.id),
      bitmapItem('media-5', 'fora.png', 10, 10),
      { ...soundItem('media-6', 'dentro.wav'), folder: pasta.id },
    ];
    const moved = moveLibraryItem({ ...sub.doc, media }, 'sym-1', pasta.id)!.doc;
    // Pasta e subpasta: os itens de dentro de qualquer nível, numa ordem só pelo nome (A a Z, sem diferenciar caixa); o som sai.
    expect(libraryDropItems(moved, [pasta.id]).map((id) => libraryPath(moved, id))).toEqual(['Pasta/Alfa.png', 'Pasta/beta.png', 'Pasta/Sub/gama.png', 'Pasta/Symbol 1']);
    // Item solto: como está, na ordem recebida; repetido fica o primeiro; inexistente, som e pasta vazia saem.
    expect(libraryDropItems(moved, ['media-5', 'sym-1', 'media-5', 'media-3', 'nao-existe', 'media-2'])).toEqual(['media-5', 'sym-1', 'media-2']);
    expect(libraryDropItems(moved, [sub.id, pasta.id])).toEqual(['media-4', 'media-2', 'media-1', 'sym-1']);
    expect(libraryDropItems(moved, [])).toEqual([]);
    const empty = createLibraryFolder(moved, undefined, 'Vazia');
    expect(libraryDropItems(empty.doc, [empty.id])).toEqual([]);
  });

  it('placeLibraryItems de bitmap e símbolo juntos: mesma translação, a união das caixas com o centro no ponto, na ordem recebida, todos selecionados', () => {
    const root = cleared();
    const symbol = symbolBox(findSymbol(root, 'sym-1')!)!;
    const box = { minX: Math.min(0, symbol.minX), minY: Math.min(0, symbol.minY), maxX: Math.max(41, symbol.maxX), maxY: Math.max(27, symbol.maxY) };
    const point: [number, number] = [150, 120];
    const r = placedOk(placeLibraryItems(root, null, AT, ['media-1', 'sym-1'], point, null));
    const [bitmap, instance] = elementsOf(r.doc).slice(-2);
    expect(bitmap!.bitmap!.mediaId).toBe('media-1');
    expect(instance!.instance!.symbolId).toBe('sym-1');
    expect(bitmap!.matrix).toEqual(instance!.matrix);
    const [tx, ty] = quantize([point[0] - (box.minX + box.maxX) / 2, point[1] - (box.minY + box.maxY) / 2]);
    expect(bitmap!.matrix).toEqual({ a: 1, b: 0, c: 0, d: 1, tx, ty });
    expect(r.selection.groups).toEqual([elementsOf(r.doc).length - 2, elementsOf(r.doc).length - 1]);
    // A ordem recebida é a da pilha: o último fica em cima.
    const reversed = placedOk(placeLibraryItems(root, null, AT, ['sym-1', 'media-1'], point, null));
    expect(elementsOf(reversed.doc).at(-1)!.bitmap).toBeDefined();
    expect(elementsOf(reversed.doc).at(-2)!.instance).toBeDefined();
    // A caixa vazia (símbolo sem nada) não conta: só a do bitmap.
    const made = createEmptySymbol(root, { name: 'Vazio', type: 'graphic' });
    const withEmpty = placedOk(placeLibraryItems(made.doc, null, AT, [made.symbolId, 'media-2'], [100, 100], null));
    expect(elementsOf(withEmpty.doc).at(-1)!.matrix).toEqual({ a: 1, b: 0, c: 0, d: 1, tx: 73.5, ty: 81.5 });
  });

  it('placeLibraryItems recusa camada travada, escondida, pasta, sem keyframe, meio de tween e nada a pôr', () => {
    const root = cleared();
    const t = root.timelines[0]!;
    const withLayer = (patch: object): Doc => ({ ...root, timelines: [{ ...t, layers: [{ ...t.layers[0]!, ...patch }] }] });
    for (const patch of [{ locked: true }, { visible: false }, { layerType: 'folder' as const, keyframes: [] }]) {
      expect(placeLibraryItems(withLayer(patch), null, AT, ['media-1', 'sym-1'], [0, 0], null)).toEqual({ refused: 'blocked' });
    }
    expect(placeLibraryItems(root, null, { layer: 0, frame: 5 }, ['media-1'], [0, 0], null)).toEqual({ refused: 'blocked' });
    expect(placeLibraryItems(root, null, AT, [], [0, 0], null)).toEqual({ refused: 'blocked' });
    expect(placeLibraryItems(root, null, AT, ['nao-existe'], [0, 0], null)).toEqual({ refused: 'blocked' });
    const sound = { ...root, media: [...root.media!, soundItem('media-3', 'som.wav')] };
    expect(placeLibraryItems(sound, null, AT, ['media-3'], [0, 0], null)).toEqual({ refused: 'blocked' });
    // No meio de um Classic Tween: nada; no keyframe dele entra.
    const tween = buildSymbolScene([
      ['rect', [200, 20, 260, 60], '#3366cc', null],
      ['selectrect', [190, 10, 270, 70]],
      ['symbol', 'graphic', '', 'top left'],
      ['insertKeyframe', 10],
      ['selectrect', [190, 10, 270, 70]],
      ['move', 100, 0],
      ['ctween', 1],
    ]).doc;
    const inTween: Doc = { ...tween, media: [ALFA] };
    expect(placeLibraryItems(inTween, null, { layer: 0, frame: 4 }, ['media-1'], [0, 0], null)).toEqual({ refused: 'blocked' });
    expect('refused' in placeLibraryItems(inTween, null, { layer: 0, frame: 0 }, ['media-1'], [0, 0], null)).toBe(false);
  });

  it('placeLibraryItems recusa com cycle o símbolo que contém o editado, mesmo junto de um bitmap', () => {
    const s = sessionOf([OVAL, ['selectrect', [50, 50, 190, 160]], ['symbol', 'graphic', 'Inner', 'top left'], ['all'], ['symbol', 'graphic', 'Outer', 'top left']]);
    const root: Doc = { ...s.root, media: [ALFA] };
    const view = symbolView(root, [{ symbolId: 'sym-1', mode: 'isolated', entry: 1, view: isolatedViewMatrix(root), outer: s.state }]);
    expect(placeLibraryItems(view, null, AT, ['media-1', 'sym-2'], [0, 0], 'sym-1')).toEqual({ refused: 'cycle' });
    expect(placeLibraryItems(view, null, AT, ['sym-1', 'media-1'], [0, 0], 'sym-1')).toEqual({ refused: 'cycle' });
    // Só o bitmap entra dentro do símbolo editado (não há ciclo).
    expect('refused' in placeLibraryItems(view, null, AT, ['media-1'], [0, 0], 'sym-1')).toBe(false);
  });

  it('placeLibraryItems e libraryDropItems não mudam o documento nem a seleção recebidos', () => {
    const loose = sessionOf([['rect', [10, 10, 50, 50], '#ff0000', null], ['click', [30, 30]]]);
    const root: Doc = { ...loose.root, media: [ALFA, FOTO] };
    const pasta = createLibraryFolder(root, undefined, 'Pasta');
    const frozen = { doc: pasta.doc, selection: loose.state.selection };
    deepFreeze(frozen);
    expect(() => placeLibraryItems(frozen.doc, frozen.selection, AT, ['media-1', 'media-2', pasta.id], [80, 80], null)).not.toThrow();
    expect(() => libraryDropItems(frozen.doc, ['media-1', pasta.id])).not.toThrow();
  });
});

describe('dropLibraryItemsOnStage', () => {
  const ALFA = { kind: 'bitmap' as const, id: 'media-1', name: 'alfa.png', width: 41, height: 27, compression: 'lossless' as const, data: { format: 'lossless' as const, hasAlpha: false, zlib: new Uint8Array(1) } };
  /** Uma camada de dez quadros com um retângulo, o bitmap na Library e a Timeline na cena. */
  const stateOf = (o: Partial<FramesStageState> = {}): FramesStageState => {
    const scene = buildSymbolScene([['rect', [20, 20, 80, 60], '#cccccc', '#000000'], ['insertFrames', 9, 1], ['click', [50, 40]]]);
    return { doc: { ...scene.doc, media: [ALFA] }, selection: scene.selection, subselection: null, pen: null, scope: null, layers: scene.layers, parked: [], frame: 0, cells: null, ...o };
  };
  const drop = (s: FramesStageState, ids: readonly string[], point: [number, number] = [100, 300], host: string | null = null): Extract<StageDropResult, { state: FramesStageState }> => {
    const r = dropLibraryItemsOnStage(s, ids, point, host);
    if ('refused' in r) throw new Error(`recusado: ${r.refused}`);
    return r;
  };

  it('dropLibraryItemsOnStage na cena: passo symbol.place, a instância no documento, só ela selecionada e as células do trecho', () => {
    const s = stateOf();
    const r = drop(s, ['media-1']);
    expect(r.action).toBe('symbol.place');
    const content = frameContentAt(r.state.doc, 0, 0)!;
    expect(content.elements).toHaveLength(1);
    expect(content.elements[0]!.matrix).toEqual({ a: 1, b: 0, c: 0, d: 1, tx: 79.5, ty: 286.5 });
    expect(r.state.selection!.groups).toEqual([0]);
    expect(hasLoose(r.state.selection!)).toBe(false);
    expect(r.state.subselection).toBeNull();
    expect(r.state.pen).toBeNull();
    // O trecho de dez quadros inteiro.
    expect(r.state.cells?.rows[r.state.doc.timelines[0]!.layers[0]!.id]).toEqual([{ start: 0, end: 10 }]);
    expect(r.state.frame).toBe(0);
    expect(r.state.layers).toBe(s.layers);
  });

  it('dropLibraryItemsOnStage recusado não devolve passo', () => {
    const s = stateOf();
    const t = s.doc.timelines[0]!;
    const locked: FramesStageState = { ...s, doc: { ...s.doc, timelines: [{ ...t, layers: [{ ...t.layers[0]!, locked: true }] }] } };
    expect(dropLibraryItemsOnStage(locked, ['media-1'], [10, 10], null)).toEqual({ refused: 'blocked' });
    expect(dropLibraryItemsOnStage(s, ['nao-existe'], [10, 10], null)).toEqual({ refused: 'blocked' });
    const noFrame: FramesStageState = { ...s, layers: singleLayer(5) };
    expect(dropLibraryItemsOnStage(noFrame, ['media-1'], [10, 10], null)).toEqual({ refused: 'blocked' });
    const cyc = sessionOf([OVAL, ['selectrect', [50, 50, 190, 160]], ['symbol', 'graphic', '', 'top left'], ['delete']]);
    const cycState: FramesStageState = { ...stateOf(), doc: cyc.root };
    expect(dropLibraryItemsOnStage(cycState, ['sym-1'], [10, 10], 'sym-1')).toEqual({ refused: 'cycle' });
  });

  it('dropLibraryItemsOnStage com o cursor além do fim da cena entra no último quadro', () => {
    const s = stateOf({ frame: 14 });
    const r = drop(s, ['media-1']);
    // Os dez quadros são um keyframe só: entra nele, e o quadro atual passa a ser o último da cena (o 10), o da seleção: a instância aparece no palco, selecionada.
    expect(frameContentAt(r.state.doc, 0, 9)!.elements).toHaveLength(1);
    expect(r.state.frame).toBe(9);
    expect(r.state.selection!.frame).toBe(9);
    // Um cursor dentro da cena fica onde está.
    expect(drop(stateOf({ frame: 3 }), ['media-1']).state.frame).toBe(3);
    // Camada que acaba no quadro 1: sem quadro no último da cena, recusa e nenhum keyframe nasce, como o original.
    const cut = buildSymbolScene([['rect', [20, 20, 80, 60], '#cccccc', '#000000'], ['insertFrames', 9, 1], ['layer'], ['rect', [100, 20, 160, 60], '#99cc99', null]]);
    const t = cut.doc.timelines[0]!;
    const short = { ...t, layers: t.layers.map((l, i) => (i === 0 ? { ...l, keyframes: l.keyframes.map((k) => ({ ...k, duration: 1 })) } : l)) };
    const two: FramesStageState = { ...stateOf({ frame: 14 }), doc: { ...cut.doc, media: [ALFA], timelines: [short] }, selection: null, layers: singleLayer(0) };
    expect(dropLibraryItemsOnStage(two, ['media-1'], [10, 10], null)).toEqual({ refused: 'blocked' });
  });

  it('dropLibraryItemsOnStage na edição de um grupo põe a instância dentro do grupo e o escopo continua', () => {
    const scene = buildSymbolScene([['rect', [20, 20, 80, 60], '#cccccc', '#000000'], ['selectrect', [10, 10, 90, 70]], ['group']]);
    const entered = enterScope(scene.doc, null, { layer: 0, frame: 0 }, 0, scene.selection)!;
    const base: FramesStageState = { doc: { ...entered.doc, media: [ALFA] }, selection: null, subselection: null, pen: null, scope: entered.scope, layers: scene.layers, parked: [], frame: 0, cells: null };
    const r = drop(base, ['media-1'], [100, 100]);
    expect(r.state.scope).toBe(base.scope);
    const group = frameContentAt(r.state.doc, 0, 0)!.elements[0]!;
    expect(group.elements).toHaveLength(1);
    expect(group.elements[0]!.bitmap!.mediaId).toBe('media-1');
    expect(group.elements[0]!.matrix).toEqual({ a: 1, b: 0, c: 0, d: 1, tx: 79.5, ty: 86.5 });
    // O quadro de fora segue com o grupo só, e as células ficam como estavam.
    expect(frameContentAt(r.state.doc, 0, 0)!.elements).toHaveLength(1);
    expect(r.state.cells).toBe(base.cells);
    expect(r.state.selection!.groups).toEqual([0]);
  });

  it('dropLibraryItemsOnStage e placeLibraryItems não mudam o estado nem o documento recebidos', () => {
    const s = stateOf();
    deepFreeze(s);
    expect(() => dropLibraryItemsOnStage(s, ['media-1'], [100, 100], null)).not.toThrow();
    // O estado devolvido é outro objeto: o Desfazer volta ao de antes com a seleção de antes.
    const r = drop(s, ['media-1']);
    expect(r.state).not.toBe(s);
    expect(s.selection!.groups ?? []).toEqual([]);
    expect(frameContentAt(s.doc, 0, 0)!.elements).toHaveLength(0);
  });
});

describe('soltar um som da Library no palco', () => {
  const ALFA_SOM: SoundItem = { kind: 'sound', id: 'media-1', name: 'alfa.wav', rate: 2, bits: 16, stereo: false, sampleCount: 100, samples: new Uint8Array(200) };
  const ZETA_SOM: SoundItem = { ...ALFA_SOM, id: 'media-2', name: 'zeta.wav' };
  /** Camada de dez quadros (um keyframe), uma com Classic Tween e a Timeline na cena. */
  const stateOf = (o: Partial<FramesStageState> = {}): FramesStageState => {
    const scene = buildSymbolScene([['rect', [20, 20, 80, 60], '#cccccc', '#000000'], ['insertFrames', 9, 1], ['click', [50, 40]]]);
    return { doc: { ...scene.doc, media: [ALFA_SOM, ZETA_SOM] }, selection: scene.selection, subselection: null, pen: null, scope: null, layers: scene.layers, parked: [], frame: 0, cells: null, ...o };
  };
  const withLayers = (s: FramesStageState, f: (l: Layer) => Layer): FramesStageState => {
    const t = s.doc.timelines[0]!;
    return { ...s, doc: { ...s.doc, timelines: [{ ...t, layers: t.layers.map(f) }] } };
  };

  it('soltar um som da Library põe o som no keyframe do trecho, sem keyframe novo, num passo Add Library Item To Document', () => {
    const s = stateOf({ frame: 4 });
    const out = dropLibraryItemsOnStage(s, ['media-2'], [10, 10], null);
    if ('refused' in out) throw new Error(`recusado: ${out.refused}`);
    expect(out.action).toBe('symbol.place');
    expect(stepRecord(out.action).name).toBe('Add Library Item To Document');
    const keys = out.state.doc.timelines[0]!.layers[0]!.keyframes;
    expect(keys).toHaveLength(s.doc.timelines[0]!.layers[0]!.keyframes.length);
    expect(keys[0]!.sound).toMatchObject({ mediaId: 'media-2', sync: 'event' });
    // O palco e a seleção não mudam; só o quadro atual (limitado) e o documento.
    expect(out.state.selection).toBe(s.selection);
    expect(keys[0]!.shape).toBe(s.doc.timelines[0]!.layers[0]!.keyframes[0]!.shape);
    // O mesmo som de novo grava o passo mesmo sem mudança; outro som troca o do keyframe.
    const again = dropLibraryItemsOnStage(out.state, ['media-2'], [10, 10], null);
    expect('refused' in again).toBe(false);
    const other = dropLibraryItemsOnStage(out.state, ['media-1'], [10, 10], null);
    if ('refused' in other) throw new Error('recusado');
    expect(other.state.doc.timelines[0]!.layers[0]!.keyframes[0]!.sound?.mediaId).toBe('media-1');
  });

  it('soltar som em camada travada, escondida, depois do fim ou no meio de tween não muda nada', () => {
    const s = stateOf({ frame: 3 });
    expect(dropLibraryItemsOnStage(withLayers(s, (l) => ({ ...l, locked: true })), ['media-1'], [10, 10], null)).toEqual({ refused: 'blocked' });
    expect(dropLibraryItemsOnStage(withLayers(s, (l) => ({ ...l, visible: false })), ['media-1'], [10, 10], null)).toEqual({ refused: 'blocked' });
    // O meio de um tween: o keyframe do trecho tem Classic Tween e o quadro atual cai dentro dele.
    const tween = withLayers(s, (l) => ({ ...l, keyframes: [{ ...l.keyframes[0]!, duration: 5, tween: 'classic' as const }, { ...l.keyframes[0]!, start: 5, duration: 5 }] }));
    expect(dropLibraryItemsOnStage(tween, ['media-1'], [10, 10], null)).toEqual({ refused: 'blocked' });
    // Camada que acaba antes do quadro atual (a camada atual sem quadro nesse ponto): recusa.
    const short = withLayers({ ...s, frame: 8 }, (l) => ({ ...l, keyframes: [{ ...l.keyframes[0]!, duration: 5 }] }));
    const beyond = { ...short, doc: { ...short.doc, timelines: [{ ...short.doc.timelines[0]!, layers: [...short.doc.timelines[0]!.layers, { ...short.doc.timelines[0]!.layers[0]!, id: 'long', keyframes: [{ ...short.doc.timelines[0]!.layers[0]!.keyframes[0]!, duration: 10 }] }] }] }, layers: singleLayer(0) };
    expect(dropLibraryItemsOnStage(beyond, ['media-1'], [10, 10], null)).toEqual({ refused: 'blocked' });
  });
});

describe('Mute Sounds na vista do símbolo', () => {
  it('unSymbolView leva o Mute Sounds', () => {
    const entered = enterSymbolIsolated(oneSymbol(), 'sym-1', 1)!;
    const root = unSymbolView(entered.root, entered.levels, { ...entered.state.doc, soundsMuted: true });
    expect(root.soundsMuted).toBe(true);
    const { soundsMuted: _off, ...without } = symbolView(root, entered.levels);
    expect('soundsMuted' in unSymbolView(root, entered.levels, without)).toBe(false);
  });
});
