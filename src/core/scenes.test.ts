// Cenas: a lente, o contador, os gestos, o Go to, o que cada cena lembra e o Desfazer. A comparação com o original está em
//
import { describe, expect, it } from 'vitest';
import { createDocument, drawOnLayer, frameContentAt, timelineFrameCount, type Doc } from './document';
import { applyFrames, planFramesCommand, type FramesStageState } from './frames';
import { keepGuides } from './guides';
import { insertLayer, keepCounters, singleLayer } from './layers';
import { libraryUseCounts } from './library';
import { moveStageSelection, selectAllOnLayers } from './multiLayer';
import { controlTarget } from './playback';
import { DEFAULT_ONION, onionRange } from './onion';
import { rectangleShape, shapeBounds } from './shape';
import { copyStage, pasteStage } from './stageClipboard';
import { buildSymbolScene } from './symbolScenario';
import { enterSymbolIsolated, symbolView } from './symbolEdit';
import {
  commitRememberedScenes,
  deleteScene,
  derivedNextSceneNumber,
  duplicateScene,
  duplicateSceneName,
  enterScene,
  goToMenu,
  goToShortcut,
  goToTarget,
  initialTrack,
  insertScene,
  keepAcrossScenes,
  initialMemories,
  keepSceneCounter,
  leaveScene,
  moveScene,
  nextSceneNumberOf,
  rememberScene,
  renameScene,
  restoreSceneTrail,
  restoreScenes,
  sceneDropGap,
  sceneView,
  settleRememberedScenes,
  unSceneView,
  type SceneMemory,
  type SceneSide,
  type SceneTrack,
} from './scenes';

const rect = (l: number, t: number, r: number, b: number) => rectangleShape({ left: l, top: t, right: r, bottom: b }, { color: '#ff0000' }, { color: '#000000', thickness: 1 });
const stage = (doc: Doc, o: Partial<FramesStageState> = {}): FramesStageState => ({
  doc,
  selection: null,
  subselection: null,
  pen: null,
  scope: null,
  layers: singleLayer(0),
  parked: [],
  frame: 0,
  cells: null,
  ...o,
});
/** Um documento com `n` cenas (a atual a última criada) e a trilha, pelo insertScene. */
function scenes(n: number): { doc: Doc; track: SceneTrack } {
  let doc = createDocument();
  let track = initialTrack(doc, 0);
  for (let i = 1; i < n; i++) {
    const edit = insertScene(doc, track, i)!;
    doc = edit.doc;
    track = edit.track;
  }
  return { doc, track };
}
const names = (doc: Doc) => doc.timelines.map((t) => t.name);

describe('a lente de cena', () => {
  it('sceneView põe a cena atual em timelines[0] e unSceneView devolve o mesmo documento', () => {
    const { doc } = scenes(3);
    expect(sceneView(doc, 0)).toBe(doc);
    const view = sceneView(doc, 2);
    expect(names(view)).toEqual(['Scene 3', 'Scene 1', 'Scene 2']);
    // Só permuta `timelines`: o resto é o mesmo.
    expect(view.width).toBe(doc.width);
    expect(view.timelines[0]).toBe(doc.timelines[2]);
    // Estável: o mesmo documento e o mesmo índice dão o mesmo objeto; a volta devolve o próprio documento.
    expect(sceneView(doc, 2)).toBe(view);
    expect(unSceneView(view, 2)).toBe(doc);
    expect(unSceneView(sceneView(doc, 1), 1)).toBe(doc);
    // Uma vista editada (objeto novo) volta com a cena no lugar de origem.
    const edited = { ...view, timelines: [{ ...view.timelines[0]!, name: 'X' }, ...view.timelines.slice(1)] };
    expect(names(unSceneView(edited, 2))).toEqual(['Scene 1', 'Scene 2', 'X']);
  });

  it('desenhar, F5, Insert Layer, Ctrl+A em várias camadas, onion, Go To End e o Properties de quadro na Scene 2 não mudam nem leem a Scene 1', () => {
    // Scene 1 com um retângulo e 1 quadro; Scene 2 com 3 quadros e duas camadas.
    let real = drawOnLayer(createDocument(), 0, 0, rect(10, 10, 60, 60));
    const edit = insertScene(real, initialTrack(real, 0), 1)!;
    real = edit.doc;
    const scene1 = real.timelines[0]!;
    let view = sceneView(real, 1);
    // Desenhar na Scene 2 (timelines[0] da vista).
    view = drawOnLayer(view, 0, 0, rect(100, 100, 150, 150));
    expect(frameContentAt(view, 0, 0)!.shape.edges.length).toBeGreaterThan(0);
    // F5 (Insert Frame) duas vezes no quadro 1: a linha do tempo da Scene 2 passa a 3 quadros.
    let state = stage(view);
    for (let i = 0; i < 2; i++) {
      const plan = planFramesCommand(state, 'insertFrame')!;
      state = applyFrames(plan.released, plan.result);
    }
    expect(timelineFrameCount(state.doc.timelines[0]!)).toBe(3);
    // Insert Layer na Scene 2: "Layer 2", só nela.
    const layered = insertLayer(state.doc.timelines[0]!, singleLayer(0), 'normal');
    state = { ...state, doc: { ...state.doc, timelines: [layered.timeline, ...state.doc.timelines.slice(1)] } };
    expect(state.doc.timelines[0]!.layers.map((l) => l.name)).toEqual(['Layer 2', 'Layer 1']);
    // Ctrl+A pega o que a Scene 2 tem, não o retângulo da Scene 1.
    const all = selectAllOnLayers(state.doc, 0);
    expect(all.selection?.layer).toBe(1);
    // Onion com o comprimento da Scene 2 (3 quadros): 2 antes e 2 depois do quadro 2 (índice 1), cortado nas pontas.
    expect(onionRange({ ...DEFAULT_ONION, mode: 'fill' }, 1, timelineFrameCount(state.doc.timelines[0]!))).toEqual({ start: 0, end: 2 });
    // Go To End e o Properties de quadro leem a linha do tempo da Scene 2.
    expect(controlTarget(state.doc.timelines[0]!, 0, 'goToEnd')).toBe(2);
    // De volta ao documento de verdade, a Scene 1 é o mesmo objeto, e a Scene 2 tem tudo o que foi feito.
    const back = unSceneView(state.doc, 1);
    expect(back.timelines[0]).toBe(scene1);
    expect(timelineFrameCount(back.timelines[1]!)).toBe(3);
    expect(timelineFrameCount(scene1)).toBe(1);
  });

  it('edição no lugar e edição de símbolo na Scene 2 escrevem na Scene 2 (symbolView sobre sceneView)', () => {
    const built = buildSymbolScene([
      ['rect', [50, 50, 150, 150], '#ff0000', '#000000'],
      ['selectrect', [40, 40, 160, 160]],
      ['symbol', 'graphic', 'Bola', 'top left'],
      ['deselect'],
    ]);
    const real = insertScene(built.doc, initialTrack(built.doc, 0), 1)!.doc;
    const symbolId = real.library![0]!.id;
    const root = sceneView(real, 1);
    const entered = enterSymbolIsolated({ root, levels: [], state: stage(root), memory: new Map() }, symbolId, 1)!;
    expect(entered.levels).toHaveLength(1);
    // A vista do símbolo sobre a vista da cena: uma timeline só, a do símbolo; o que o símbolo muda volta para o item da Library.
    const view = symbolView(entered.root, entered.levels);
    expect(view.timelines).toHaveLength(1);
    expect(view.timelines[0]).toBe(real.library![0]!.timeline);
    // A volta (saída da edição) devolve a cena de onde entrou: a Scene 2 em timelines[0] da vista, a Scene 1 intacta no documento de verdade.
    expect(unSceneView(entered.root, 1).timelines[0]).toBe(real.timelines[0]);
  });
});

describe('insertScene', () => {
  it('insertScene: depois da atual, Layer 1 #4fff4f com um keyframe vazio, contador que só sobe e ignora os nomes', () => {
    const { doc: d0, track: t0 } = scenes(1);
    expect(derivedNextSceneNumber(d0)).toBe(2);
    const a = insertScene(d0, t0, 1)!;
    expect(names(a.doc)).toEqual(['Scene 1', 'Scene 2']);
    expect(a.track).toEqual({ ids: [0, 1], current: 1 });
    expect(a.doc.timelines[1]!.layers[0]).toMatchObject({ name: 'Layer 1', outlineColor: '#4fff4f' });
    expect(a.doc.nextSceneNumber).toBe(3);
    // Com a Scene 1 atual e uma Scene 2 existente: entra logo depois da atual.
    const b = insertScene(a.doc, { ids: a.track.ids, current: 0 }, 2)!;
    expect(names(b.doc)).toEqual(['Scene 1', 'Scene 3', 'Scene 2']);
    expect(b.track).toEqual({ ids: [0, 2, 1], current: 1 });
    // O contador ignora os nomes que existem: renomear para "Scene 4" não impede uma "Scene 4".
    const c = renameScene(b.doc, b.track, 0, 'Scene 4');
    expect(c).not.toBe('taken');
    const d = insertScene((c as { doc: Doc }).doc, b.track, 3)!;
    expect(names(d.doc)).toContain('Scene 4');
    expect(d.doc.timelines.filter((t) => t.name === 'Scene 4')).toHaveLength(2);
    // Nome explícito repetido (sem diferenciar maiúsculas): nada muda, o número não é gasto.
    expect(insertScene(d.doc, d.track, 9, 'scene 2')).toBeNull();
    const named = insertScene(d.doc, d.track, 9, 'Minha')!;
    expect(named.doc.nextSceneNumber).toBe(d.doc.nextSceneNumber! + 1);
  });

  it('duplicateSceneName: "copy", "copy 1", "copy 2"…, sem diferenciar maiúsculas', () => {
    expect(duplicateSceneName(['Scene 1'], 'Scene 1')).toBe('Scene 1 copy');
    expect(duplicateSceneName(['Scene 1', 'Scene 1 copy'], 'Scene 1')).toBe('Scene 1 copy 1');
    expect(duplicateSceneName(['Scene 1', 'Scene 1 copy', 'scene 1 COPY 1'], 'Scene 1')).toBe('Scene 1 copy 2');
    expect(duplicateSceneName(['Scene 1 copy'], 'Scene 1 copy')).toBe('Scene 1 copy copy');
  });

  it('deleteScene e duplicateScene: a atual depois de apagar e o que a cópia leva', () => {
    const { doc, track } = scenes(4);
    // Apagar a atual (a última): a anterior. Apagar a do meio com outra atual: a atual continua pelo id.
    const last = deleteScene(doc, track, 3)!;
    expect(last.track.current).toBe(2);
    const middle = deleteScene(doc, { ids: track.ids, current: 3 }, 1)!;
    expect(middle.track.ids[middle.track.current]).toBe(3);
    expect(middle.doc.nextSceneNumber).toBe(5);
    // Uma cena só: nada.
    expect(deleteScene(...(Object.values(scenes(1)) as [Doc, SceneTrack]), 0)).toBeNull();
    // A cópia leva as camadas, os contadores e as guias, e gasta um número.
    const base = { ...doc.timelines[0]!, counters: { layers: 3, folders: 0, created: 3 }, guides: [{ direction: 'horizontal' as const, at: 40 }] };
    const withCopy = duplicateScene({ ...doc, timelines: [base, ...doc.timelines.slice(1)] }, track, 0, 10);
    expect(withCopy.doc.timelines[1]).toMatchObject({ name: 'Scene 1 copy', counters: base.counters, guides: base.guides });
    expect(withCopy.doc.timelines[1]!.layers).toBe(base.layers);
    expect(nextSceneNumberOf(withCopy.doc)).toBe(nextSceneNumberOf(doc) + 1);
    expect(withCopy.track).toEqual({ ids: [0, 10, 1, 2, 3], current: 1 });
  });
});

describe('trocar de cena', () => {
  it('goToMenu e goToTarget: First/Previous cinza na primeira, Next/Last na última, só o símbolo na edição de símbolo; goToShortcut', () => {
    const { doc, track } = scenes(3);
    const enabled = (t: SceneTrack) => goToMenu(names(doc), t, null).commands.map((c) => c.enabled);
    expect(enabled({ ids: track.ids, current: 0 })).toEqual([false, false, true, true]);
    expect(enabled({ ids: track.ids, current: 1 })).toEqual([true, true, true, true]);
    expect(enabled({ ids: track.ids, current: 2 })).toEqual([true, true, false, false]);
    expect(goToMenu(names(doc), { ids: track.ids, current: 1 }, null).scenes.map((s) => [s.name, s.checked])).toEqual([['Scene 1', false], ['Scene 2', true], ['Scene 3', false]]);
    expect(goToMenu(names(doc), track, null).commands.map((c) => [c.label, c.shortcut])).toEqual([['First', 'Home'], ['Previous', 'Page Up'], ['Next', 'Page Down'], ['Last', 'End']]);
    const inSymbol = goToMenu(names(doc), track, 'Bola');
    expect(inSymbol.commands.every((c) => !c.enabled)).toBe(true);
    expect(inSymbol.scenes).toEqual([{ index: null, name: 'Bola', checked: true }]);
    expect(goToTarget({ ids: track.ids, current: 1 }, 'first', false)).toBe(0);
    expect(goToTarget({ ids: track.ids, current: 1 }, 'last', false)).toBe(2);
    expect(goToTarget({ ids: track.ids, current: 2 }, 'next', false)).toBeNull();
    expect(goToTarget({ ids: track.ids, current: 1 }, 'next', true)).toBeNull();
    const key = (k: string, m: { ctrl?: boolean; alt?: boolean; shift?: boolean } = {}) => goToShortcut({ key: k, ctrl: !!m.ctrl, alt: !!m.alt, shift: !!m.shift });
    expect([key('Home'), key('PageUp'), key('PageDown'), key('End')]).toEqual(['first', 'previous', 'next', 'last']);
    expect(key('Home', { shift: true })).toBeNull();
    expect(key('a')).toBeNull();
  });

  it('enterScene descarta a seleção que não vale mais e prende o quadro', () => {
    // Scene com 5 quadros, a camada de cima atual, o retângulo selecionado no quadro 3.
    const built = buildSymbolScene([['rect', [10, 10, 60, 60], '#ff0000', '#000000'], ['insertFrames', 4, 1], ['frame', 3], ['selectrect', [0, 0, 70, 70]]]);
    const state = stage(built.doc, { selection: built.selection, layers: built.layers, frame: built.frame });
    const left = leaveScene(state);
    expect(left.exitedEdit).toBe(false);
    expect(left.memory.state).toMatchObject({ frame: 2, scope: null, subselection: null, pen: null });
    expect(left.memory.contents).toHaveLength(1);
    // Volta com o mesmo conteúdo: a seleção levantada continua.
    const same = enterScene(left.doc, left.memory);
    expect(same.selection).toBe(state.selection);
    expect(same.frame).toBe(2);
    // O desenho mudou (outra Shape): a seleção cai.
    const changed = drawOnLayer(left.doc, 0, 2, rect(100, 100, 120, 120));
    expect(enterScene(changed, left.memory).selection).toBeNull();
    // Os quadros diminuíram: o quadro lembrado é preso ao fim da linha do tempo e a seleção (de outro quadro) cai.
    const short = { ...left.doc, timelines: [{ ...left.doc.timelines[0]!, layers: left.doc.timelines[0]!.layers.map((l) => ({ ...l, keyframes: [{ ...l.keyframes[0]!, duration: 2 }] })) }] };
    const clamped = enterScene(short, left.memory);
    expect(clamped.frame).toBe(1);
    expect(clamped.selection).toBeNull();
    // Sem memória: quadro 0, camada 0, nada selecionado.
    expect(enterScene(left.doc, undefined)).toMatchObject({ frame: 0, selection: null, layers: singleLayer(0) });
    // A camada é lembrada pelo id: a lista mudou de ordem (Insert Layer em cima) e a lembrada continua a mesma.
    const lifted = { ...left.doc, timelines: [insertLayer(left.doc.timelines[0]!, singleLayer(0), 'normal').timeline] };
    const byId = enterScene(lifted, { ...left.memory, state: { ...left.memory.state, selection: null } });
    expect(lifted.timelines[0]!.layers[byId.layers.current]!.id).toBe(left.doc.timelines[0]!.layers[0]!.id);
  });

  it('commitRememberedScenes e settleRememberedScenes: a seleção levantada das outras cenas é fundida ao salvar e ao mexer na Library', () => {
    const built = buildSymbolScene([['rect', [10, 10, 60, 60], '#ff0000', '#000000'], ['selectrect', [0, 0, 70, 70]]]);
    // A seleção levantada e movida: tem edição (o desenho solto ainda não foi fundido no documento).
    const moved = moveStageSelection(built.doc, built.selection!, 20, 0);
    const state = stage(moved.doc, { selection: moved.selection, layers: built.layers });
    const left = leaveScene(state);
    // Scene 1 com a seleção lembrada (parte do desenho levantado, não fundida no documento) e a Scene 2 atual.
    const real = insertScene(left.doc, initialTrack(left.doc, 0), 1)!;
    const memory = new Map([[0, left.memory]]);
    const saved = commitRememberedScenes(real.doc, real.track, memory);
    expect(saved).not.toBe(real.doc);
    // Antes de salvar o documento não tem o retângulo no lugar novo; depois tem (deslocado de 20).
    expect(shapeBounds(frameContentAt(saved, 0, 0)!.shape)!.minX).toBe(30);
    expect(shapeBounds(frameContentAt(real.doc, 0, 0)!.shape)?.minX).not.toBe(30);
    // A sessão continua com a seleção levantada (as memórias não mudam).
    expect(memory.get(0)).toBe(left.memory);
    const settled = settleRememberedScenes(real.doc, real.track, memory);
    expect(settled.doc.timelines[0]).toEqual(saved.timelines[0]);
    expect(settled.memory.get(0)!.state.selection).toBeNull();
    // Sem seleção com edição, nada muda.
    expect(commitRememberedScenes(real.doc, real.track, new Map())).toBe(real.doc);
  });
});

describe('renomear e arrastar', () => {
  it('renameScene: repetido sem diferenciar maiúsculas → taken, vazio → null', () => {
    const { doc, track } = scenes(3);
    expect(renameScene(doc, track, 0, 'scene 2')).toBe('taken');
    expect(renameScene(doc, track, 0, 'SCENE 3')).toBe('taken');
    expect(renameScene(doc, track, 0, '')).toBeNull();
    expect(renameScene(doc, track, 0, 'Scene 1')).toBeNull();
    // Só maiúsculas da própria cena: vale (a comparação exclui a própria).
    const own = renameScene(doc, track, 0, 'scene 1');
    expect(own).not.toBe('taken');
    expect(names((own as { doc: Doc }).doc)[0]).toBe('scene 1');
    // O nome é gravado como digitado; o contador explícito não muda com o nome.
    const ok = renameScene(doc, track, 1, ' Abertura ') as { doc: Doc; track: SceneTrack };
    expect(names(ok.doc)[1]).toBe(' Abertura ');
    expect(ok.doc.nextSceneNumber).toBe(4);
    expect(ok.track).toBe(track);
  });

  it('sceneDropGap: metade de cima antes, de baixo depois, depois da última = count', () => {
    expect([0, 5, 9, 10, 18, 19].map((y) => sceneDropGap(y, 19, 3))).toEqual([0, 0, 0, 1, 1, 1]);
    expect(sceneDropGap(28, 19, 3)).toBe(1);
    expect(sceneDropGap(29, 19, 3)).toBe(2);
    expect(sceneDropGap(56, 19, 3)).toBe(3);
    expect(sceneDropGap(80, 19, 3)).toBe(3);
    expect(sceneDropGap(-1, 19, 3)).toBeNull();
    // moveScene: o vão do fim, o da própria linha e o seguinte não mudam nada; a atual segue pelo id.
    const { doc, track } = scenes(4);
    expect([4, 2, 3].map((gap) => moveScene(doc, track, 2, gap))).toEqual([null, null, null]);
    const moved = moveScene(doc, track, 3, 0)!;
    expect(names(moved.doc)).toEqual(['Scene 4', 'Scene 1', 'Scene 2', 'Scene 3']);
    expect(moved.track).toEqual({ ids: [3, 0, 1, 2], current: 0 });
  });
});

describe('restoreScenes', () => {
  const memory = (frame: number): SceneMemory => rememberScene(stage(createDocument(), { frame }));
  const side = (ids: number[], current: number, mem: Record<number, SceneMemory> = {}, live = memory(0)): SceneSide => ({
    track: { ids, current },
    memory: new Map(Object.entries(mem).map(([k, v]) => [Number(k), v])),
    live,
  });

  it('restoreScenes: regra de cada tipo de passo, memória da cena devolvida e trilho passo a passo', () => {
    // Passo comum: a cena do passo, pelo Snapshot.
    const common = restoreScenes(undefined, 'undo', side([0, 1, 2], 2), side([0, 1, 2], 0));
    expect(common.track).toEqual({ ids: [0, 1, 2], current: 0 });
    expect(common.source).toBe('snapshot');
    // New Scene: undo → a que estava depois da criada (a anterior se era a última); redo → a de agora.
    const newUndo = restoreScenes('new', 'undo', side([0, 3, 1, 2], 1), side([0, 1, 2], 0));
    expect(newUndo.track).toEqual({ ids: [0, 1, 2], current: 1 });
    expect(newUndo.source).toBe('memory');
    expect(restoreScenes('new', 'undo', side([0, 1, 3], 2), side([0, 1], 0)).track.current).toBe(1);
    const newRedo = restoreScenes('new', 'redo', side([0, 1, 2], 1), side([0, 3, 1, 2], 0));
    expect(newRedo.track).toEqual({ ids: [0, 3, 1, 2], current: 2 });
    // Duplicate: undo → a original (Snapshot); redo → a cópia.
    const dupUndo = restoreScenes('duplicate', 'undo', side([0, 5, 1], 1), side([0, 1], 0));
    expect(dupUndo).toMatchObject({ track: { ids: [0, 1], current: 0 }, source: 'snapshot' });
    const dupRedo = restoreScenes('duplicate', 'redo', side([0, 1], 0), side([0, 5, 1], 0));
    expect(dupRedo).toMatchObject({ track: { ids: [0, 5, 1], current: 1 }, source: 'memory' });
    // Delete: undo devolve a cena e mantém a atual (pelo id); redo, se a atual é a apagada, a regra do deleteScene.
    const delUndo = restoreScenes('delete', 'undo', side([1, 2], 0), side([0, 1, 2], 0));
    expect(delUndo.track).toEqual({ ids: [0, 1, 2], current: 1 });
    expect(delUndo.source).toBe('live');
    expect(restoreScenes('delete', 'redo', side([0, 1, 2], 1), side([0, 2], 0)).track).toEqual({ ids: [0, 2], current: 1 });
    expect(restoreScenes('delete', 'redo', side([0, 1, 2], 2), side([0, 1], 0)).track).toEqual({ ids: [0, 1], current: 1 });
    expect(restoreScenes('delete', 'redo', side([0, 1, 2], 0), side([1, 2], 0)).track).toEqual({ ids: [1, 2], current: 0 });
    // Rename e Move nunca trocam a atual: pelo id.
    expect(restoreScenes('rename', 'undo', side([0, 1, 2], 2), side([0, 1, 2], 1)).track.current).toBe(2);
    expect(restoreScenes('move', 'undo', side([2, 0, 1], 0), side([0, 1, 2], 2)).track).toEqual({ ids: [0, 1, 2], current: 2 });
    // Memórias: a cena devolvida pelo Ctrl+Z de Delete volta com a dela (a do passo), as outras com a de agora.
    const mine = memory(7);
    const theirs = memory(9);
    const back = restoreScenes('delete', 'undo', side([1], 0, {}, mine), side([0, 1], 1, { 0: theirs }));
    expect(back.memory.get(0)).toBe(theirs);
    expect(back.memory.has(1)).toBe(false);
    expect(back.entering).toBe(mine);
    const current = restoreScenes('rename', 'undo', side([0, 1], 1, { 0: mine }, theirs), side([0, 1], 0, { 0: theirs }));
    expect(current.memory.get(0)).toBe(mine);
    expect(current.entering).toBe(theirs);
    // O trilho do History aplica a regra passo a passo: Delete e depois New Scene desfeitos em sequência.
    const afterBoth = side([0, 3, 2], 1);
    const undoNew = restoreScenes('new', 'undo', afterBoth, side([0, 2], 0));
    const undoDelete = restoreScenes('delete', 'undo', { track: undoNew.track, memory: undoNew.memory, live: memory(0) }, side([0, 1, 2], 1));
    expect(undoDelete.track).toEqual({ ids: [0, 1, 2], current: 2 });
  });

  it('keepAcrossScenes e keepSceneCounter: guias, contadores de camada e de cena não voltam', () => {
    const { doc } = scenes(3);
    // Contador de camadas da Scene 2 (id 1) subiu depois do passo: o Desfazer que troca a ordem das cenas não o devolve.
    const present: Doc = {
      ...doc,
      timelines: doc.timelines.map((t, i) => (i === 1 ? { ...t, counters: { layers: 5, folders: 0, created: 5 }, guides: [{ direction: 'vertical' as const, at: 12 }] } : t)),
    };
    // O documento restaurado tem as cenas em outra ordem (Move Scene desfeito): [Scene 2, Scene 1, Scene 3] no restaurado, [1, 0, 2] pelos ids.
    const restored: Doc = { ...doc, timelines: [doc.timelines[1]!, doc.timelines[0]!, doc.timelines[2]!] };
    const kept = keepAcrossScenes(present, [0, 1, 2], restored, [1, 0, 2], (p, r) => keepGuides(p, keepCounters(p, r)));
    expect(kept.timelines[0]).toMatchObject({ name: 'Scene 2', counters: { layers: 5 }, guides: [{ at: 12 }] });
    expect(kept.timelines[1]!.name).toBe('Scene 1');
    // A cena que o presente não tem fica com a do restaurado.
    let aligned: Doc | null = null;
    const withNew = { ...restored, timelines: [...restored.timelines, doc.timelines[2]!] };
    keepAcrossScenes(present, [0, 1, 2], withNew, [1, 0, 2, 9], (p, r) => ((aligned = p), r));
    expect(aligned!.timelines[3]).toBe(withNew.timelines[3]);
    expect(aligned!.timelines[0]).toBe(present.timelines[1]);
    // O contador de cenas: o maior dos dois.
    expect(keepSceneCounter({ ...doc, nextSceneNumber: 9 }, { ...doc, nextSceneNumber: 4 }).nextSceneNumber).toBe(9);
    const lower = { ...doc, nextSceneNumber: 12 };
    expect(keepSceneCounter({ ...doc, nextSceneNumber: 9 }, lower)).toBe(lower);
    expect(keepSceneCounter(doc, doc)).toBe(doc);
  });
});

describe('trilho do History', () => {
  const mem = (frame: number) => rememberScene(stage(createDocument(), { frame }));
  const side = (ids: number[], current: number): SceneSide => ({ track: { ids, current }, memory: new Map(), live: mem(0) });

  it('restoreSceneTrail aplica a regra de cada passo na ordem em que são desfeitos e o resultado de um é o "agora" do seguinte', () => {
    // Estado de agora: [0, 3, 1, 2] com a Scene 4 (id 3) atual, depois de New Scene (id 3) e Delete Scene (id 9, que era depois do 1).
    // Desfazer na ordem: o Delete devolve o id 9 e mantém a atual; o New tira o 3 e deixa atual a seguinte (o 1).
    const now = side([0, 3, 1, 2], 1);
    const undoDelete = { kind: 'delete' as const, restored: side([0, 3, 1, 9, 2], 0) };
    const undoNew = { kind: 'new' as const, restored: side([0, 1, 9, 2], 0) };
    const trail = restoreSceneTrail('undo', [undoDelete, undoNew], now);
    expect(trail.track).toEqual({ ids: [0, 1, 9, 2], current: 1 });
    expect(trail.source).toBe('memory');
    // Um passo só dá o mesmo que restoreScenes.
    expect(restoreSceneTrail('undo', [undoNew], now)).toEqual(restoreScenes('new', 'undo', now, undoNew.restored));
    expect(() => restoreSceneTrail('undo', [], now)).toThrow();
  });

  it('initialMemories: quadro e camada de cada cena aberta do arquivo, sem seleção, e a atual fica de fora', () => {
    const { doc, track } = scenes(3);
    const memory = initialMemories(doc, { ids: track.ids, current: 2 }, [{ layer: 0, frame: 3 }, { layer: 0, frame: 8 }, { layer: 0, frame: 1 }]);
    expect([...memory.keys()]).toEqual([0, 1]);
    expect(memory.get(1)).toMatchObject({ layerId: 'layer-1', contents: [], state: { frame: 8, selection: null } });
    expect(enterScene(sceneView(doc, 1), memory.get(1)).frame).toBe(0);
  });
});

describe('Library e cenas', () => {
  it('Convert to Symbol, arrastar da Library e colar na Scene 2 entram na Scene 2', () => {
    const built = buildSymbolScene([['rect', [50, 50, 150, 150], '#ff0000', '#000000'], ['selectrect', [40, 40, 160, 160]], ['symbol', 'graphic', 'Bola', 'top left'], ['deselect']]);
    const real = insertScene(built.doc, initialTrack(built.doc, 0), 1)!.doc;
    // Na Scene 2 (timelines[0] da vista) a instância é posta no quadro dela.
    const scene2 = buildSymbolScene([['place', 'Bola', 300, 200]], sceneView(real, 1));
    expect(frameContentAt(scene2.doc, 0, 0)!.elements).toHaveLength(1);
    const back = unSceneView(scene2.doc, 1);
    expect(back.timelines[0]).toBe(real.timelines[0]);
    expect(frameContentAt(back, 0, 0)).toBeDefined();
    expect(back.timelines[1]!.layers[0]!.keyframes[0]!.elements).toHaveLength(1);
    expect(libraryUseCounts(back).get(back.library![0]!.id)).toBe(2);
    // Colar (o mesmo pasteStage do Ctrl+V) na Scene 2 põe a cópia no quadro dela, no topo da pilha; a Scene 1 não muda.
    const clip = copyStage(scene2.doc, scene2.selection!, 0);
    const pasted = pasteStage(scene2.doc, null, clip, { layer: 0, frame: 0 }, { kind: 'place' }, { sameDocument: true, choice: 'keep', host: null });
    expect(pasted?.kind).toBe('pasted');
    const afterPaste = unSceneView((pasted as { doc: Doc }).doc, 1);
    expect(afterPaste.timelines[1]!.layers[0]!.keyframes[0]!.elements).toHaveLength(2);
    expect(afterPaste.timelines[0]).toBe(real.timelines[0]);
    // Convert to Symbol na Scene 2: o símbolo novo vai para a Library do documento e a instância para a Scene 2 (a Scene 1 não ganha nada).
    const converted = buildSymbolScene([['rect', [10, 10, 60, 60], '#0000ff', '#000000'], ['selectrect', [0, 0, 70, 70]], ['symbol', 'graphic', 'Outra', 'top left']], sceneView(real, 1));
    const whole = unSceneView(converted.doc, 1);
    expect(whole.library!.map((i) => i.name)).toContain('Outra');
    expect(whole.timelines[0]).toBe(real.timelines[0]);
    expect(whole.timelines[1]!.layers[0]!.keyframes[0]!.elements.some((e) => e.instance?.symbolId === whole.library!.find((i) => i.name === 'Outra')!.id)).toBe(true);
  });

  it('editar o símbolo muda as instâncias das duas cenas', () => {
    const built = buildSymbolScene([['rect', [50, 50, 150, 150], '#ff0000', '#000000'], ['selectrect', [40, 40, 160, 160]], ['symbol', 'graphic', 'Bola', 'top left'], ['deselect']]);
    const real = insertScene(built.doc, initialTrack(built.doc, 0), 1)!.doc;
    const two = unSceneView(buildSymbolScene([['place', 'Bola', 300, 200]], sceneView(real, 1)).doc, 1);
    const id = two.library![0]!.id;
    const entered = enterSymbolIsolated({ root: sceneView(two, 1), levels: [], state: stage(sceneView(two, 1)), memory: new Map() }, id, 1)!;
    // Desenhar dentro do símbolo muda o item; as instâncias das duas cenas passam a mostrar o conteúdo novo (resolveInstances).
    const inside = drawOnLayer(entered.state.doc, 0, 0, rect(200, 200, 240, 240));
    const root = unSceneView(unSymbolViewOf(entered, inside), 1);
    const contentOf = (t: number) => root.timelines[t]!.layers[0]!.keyframes[0]!.elements[0]!;
    expect(contentOf(0).elements.length + contentOf(0).shape.edges.length).toBeGreaterThan(0);
    expect(contentOf(0).instance!.symbolId).toBe(id);
    expect(contentOf(1).instance!.symbolId).toBe(id);
    expect(contentOf(0).shape).toBe(contentOf(1).shape);
  });
});

describe('initialTrack', () => {
  it('initialTrack: documento novo e .nfl começam na primeira cena', () => {
    const { doc } = scenes(3);
    expect(initialTrack(doc, 10)).toEqual({ ids: [10, 11, 12], current: 0 });
    expect(initialTrack(doc, 0, 2).current).toBe(2);
    expect(initialTrack(doc, 0, 9).current).toBe(2);
    expect(initialTrack(createDocument(), 5)).toEqual({ ids: [5], current: 0 });
  });
});

import { unSymbolView } from './symbolEdit';
import type { SymbolSession } from './symbolEdit';
function unSymbolViewOf(session: SymbolSession, view: Doc): Doc {
  return unSymbolView(session.root, session.levels, view);
}
