// As ferramentas MCP da Timeline. O resultado de cada uma é conferido contra o plano do core que o gesto da interface chama sobre as mesmas
// células (pressCell/dragSelectCells + applyCellPick + planFramesCommand/planTweenCommand/planTweenEdit/planFrameLabel + applyFrames).
import { describe, expect, it } from 'vitest';
import { MAX_NESTING_DEPTH, nestsTooDeep } from '../checkDocument';
import { blankKeyframe, createDocument, createLayer, keyframeAt, layerFrameCount, type Doc, type GroupElement, type Keyframe, type Layer, type SoundItem } from '../document';
import { applyDocumentProperties } from '../documentProperties';
import { applyCellPick, applyFrames, dragSelectCells, planFramesCommand, pressCell, type FramesStageState } from '../frames';
import { planFrameLabel } from '../frameClipboard';
import { STEP_ACTIONS } from '../historyPanel';
import { singleLayer } from '../layers';
import { goToFrame } from '../timelineBar';
import { planTweenCommand, planTweenEdit } from '../tweenFrames';
import { emptyShape, rectangleShape, ovalShape } from '../shape';
import { untitledFile } from '../session';
import { buildSymbolScene } from '../symbolScenario';
import { libraryOf } from '../symbol';
import type { DocumentEditorState } from '../openDocuments';
import type { StageViewState } from '../symbolEdit';
import { MCP_BUSY_TEXT, notFrontText, type McpBusy } from './edit';
import { editorOf, worldOf } from './mcpFixtures';
import { runTimelineTool, timelineResult, type McpTimelineEdit, type McpTimelineEnv } from './timeline';
import { MCP_TIMELINE_TOOLS } from './timelineTools';
import { editorFramesState, type McpOutcome, type McpWorld } from './world';

// ---- Montagem ----

const RED = { color: '#ff0000' };
const BLUE = { color: '#0000ff' };
const box = (l: number, t: number, r: number, b: number) => ({ left: l, top: t, right: r, bottom: b });
const rect = (l: number, t: number, r: number, b: number) => rectangleShape(box(l, t, r, b), RED, null);
const oval = (l: number, t: number, r: number, b: number) => ovalShape(box(l, t, r, b), BLUE, null);
const kf = (start: number, duration: number, extra: Partial<Keyframe> = {}): Keyframe => ({ ...blankKeyframe(start, duration), ...extra });
const row = (name: string, keyframes: Keyframe[], extra: Partial<Layer> = {}): Layer => ({ ...createLayer(1), id: name, name, keyframes, ...extra });
const docOf = (layers: Layer[], extra: Partial<Doc> = {}): Doc => ({ ...createDocument('t.fla'), timelines: [{ name: 'Scene 1', layers }], ...extra });
const envOf = (busy: McpBusy | null = null): McpTimelineEnv => ({ busy, now: 1000 });

/** Duas camadas em branco de 10 quadros: Top (0) e Bottom (1). */
const plain = (): Doc => docOf([row('Top', [kf(0, 10)]), row('Bottom', [kf(0, 10)])]);
/** Uma camada com um retângulo nos quadros 1 a 10 e uma oval nos quadros 11 a 20: o que um Shape Tween precisa. */
const shapes = (): Doc => docOf([row('Shape', [kf(0, 10, { shape: rect(0, 0, 50, 50) }), kf(10, 10, { shape: oval(100, 0, 150, 50) })])]);

/** Uma sessão como o App a guarda: cada chamada com sucesso aplica o estado novo no editor (o documento e o estado do palco). */
function session(doc: Doc, stage: Partial<StageViewState> = {}, extra: Partial<DocumentEditorState> = {}) {
  let editor = editorOf(doc, stage, extra);
  const world = (): McpWorld => worldOf([{ id: 1, file: untitledFile(1), editor }]);
  const raw = (name: string, args: Record<string, unknown> = {}, env = envOf()): McpOutcome<McpTimelineEdit> | null => {
    const out = runTimelineTool(world(), env, name, args);
    if (out?.ok) {
      const e = out.value;
      if (e.kind === 'state') {
        const { doc: next, ...rest } = e.after;
        editor = { ...editor, real: next, stage: rest };
      } else if (e.kind === 'document') editor = { ...editor, real: applyDocumentProperties(editor.real, e.change) };
    }
    return out;
  };
  const ok = (name: string, args: Record<string, unknown> = {}, env = envOf()): McpTimelineEdit => {
    const out = raw(name, args, env);
    expect(out).not.toBeNull();
    if (!out!.ok) throw new Error(`${name}: ${out!.message}`);
    return out!.value;
  };
  const stateOk = (name: string, args: Record<string, unknown> = {}, env = envOf()): McpTimelineEdit & { kind: 'state' } => {
    const e = ok(name, args, env);
    expect(e.kind).toBe('state');
    return e as McpTimelineEdit & { kind: 'state' };
  };
  const err = (name: string, args: Record<string, unknown> = {}, env = envOf()): string => {
    const out = raw(name, args, env);
    expect(out).not.toBeNull();
    if (out!.ok) throw new Error(`${name}: esperava erro`);
    return out!.message;
  };
  return { world, raw, ok, stateOk, err, editor: () => editor, now: () => editorFramesState(editor) };
}

const layersOf = (s: FramesStageState): Layer[] => s.doc.timelines[0]!.layers;
const namesOf = (s: FramesStageState): string[] => layersOf(s).map((l) => l.name);
const frames = (l: Layer): string => l.keyframes.map((k) => `${k.start + 1}${k.duration > 1 ? `-${k.start + k.duration}` : ''}${k.shape.edges.length > 0 ? 'S' : ''}${k.tween !== 'none' ? `:${k.tween}` : ''}`).join(' ');

/** O gesto da interface: o clique ou o arraste que escolhe as células, sem passo, e o comando. */
const click = (s: FramesStageState, layer: number, frame: number): FramesStageState => applyCellPick(s, pressCell(s.doc.timelines[0]!, s.cells, s.layers, { layer, frame }, 'none'), 'content');
const drag = (s: FramesStageState, from: [number, number], to: [number, number]): FramesStageState =>
  applyCellPick(s, dragSelectCells(s.doc.timelines[0]!, s.layers, { layer: from[0], frame: from[1] }, { layer: to[0], frame: to[1] }), 'content');

describe('camadas', () => {
  it('insert_layer acima da atual e num índice, camada e pasta, com nome num passo só', () => {
    const s = session(plain());
    const before = s.now();
    const e = s.stateOk('insert_layer');
    expect(e.action).toBe('layer.insert');
    // O mesmo estado que o Insert Layer da interface (planLayerCommand) deixa; a nova fica acima da atual e vira a atual.
    expect(namesOf(e.after)).toEqual(['Layer 3', 'Top', 'Bottom']);
    expect(e.after.layers).toEqual(singleLayer(0));
    expect(e.createdLayer).toBe(layersOf(e.after)[0]!.id);
    expect(e.before).toEqual(before);
    expect(e.after.cells).toBeNull();

    const s2 = session(plain());
    expect(namesOf(s2.stateOk('insert_layer', { index: 1 }).after)).toEqual(['Top', 'Layer 3', 'Bottom']);
    const s3 = session(plain());
    expect(namesOf(s3.stateOk('insert_layer', { index: 2 }).after)).toEqual(['Top', 'Bottom', 'Layer 3']);
    expect(s3.err('insert_layer', { index: 9 })).toBe('Layer index 9 is out of range (0 to 3).');

    const folder = session(plain()).stateOk('insert_layer', { type: 'folder' });
    expect(folder.action).toBe('layer.insertFolder');
    expect(namesOf(folder.after)[0]).toBe('Folder 1');
    expect(layersOf(folder.after)[0]!.layerType).toBe('folder');

    // Com nome: um passo só (a interface grava New Layer e depois Layer Name).
    const named = session(plain()).stateOk('insert_layer', { name: 'Ball' });
    expect(named.action).toBe('layer.insert');
    expect(namesOf(named.after)).toEqual(['Ball', 'Top', 'Bottom']);
    expect(layersOf(named.after)[0]!.id).toBe(named.createdLayer);

    // Pasta acima de uma mascarada: desabilitada.
    const masked = session(docOf([row('M', [kf(0, 10)], { layerType: 'masked', parentId: 'K' }), row('K', [kf(0, 10)], { layerType: 'mask' })]));
    expect(masked.err('insert_layer', { type: 'folder' })).toBe('A folder cannot be inserted inside a mask or guide group.');
  });

  it('delete_layer: camada, pasta com confirm, última camada recusada', () => {
    const s = session(plain());
    const e = s.stateOk('delete_layer', { layer: 'Top' });
    expect(e.action).toBe('layer.delete');
    expect(namesOf(e.after)).toEqual(['Bottom']);
    expect(s.err('delete_layer', { layer: 0 })).toBe('A timeline needs at least one layer.');
    expect(s.err('delete_layer', { layer: 3 })).toBe('Layer 3 does not exist (0 to 0).');

    const folderDoc = docOf([row('F', [], { layerType: 'folder' }), row('In', [kf(0, 5)], { parentId: 'F' }), row('Out', [kf(0, 5)])]);
    const f = session(folderDoc);
    expect(f.err('delete_layer', { layer: 'F' })).toBe('Folder "F" has layers inside; deleting it deletes them too. Pass confirm: true to delete it.');
    expect(f.editor().real).toBe(folderDoc);
    const done = f.stateOk('delete_layer', { layer: 'F', confirm: true });
    expect(namesOf(done.after)).toEqual(['Out']);
    // A pasta que é tudo o que há: a lista ficaria vazia.
    expect(session(docOf([row('F', [], { layerType: 'folder' }), row('In', [kf(0, 5)], { parentId: 'F' })])).err('delete_layer', { layer: 0, confirm: true })).toBe('A timeline needs at least one layer.');
  });
});

describe('camadas: set_layer e move_layer', () => {
  it('set_layer: nome, visível, travada e contorno com a linha do gesto; vários campos são um Layer Properties', () => {
    const s = session(plain());
    expect(s.stateOk('set_layer', { layer: 'Top', name: 'Sky' }).action).toBe('layer.rename');
    expect(namesOf(s.now())).toEqual(['Sky', 'Bottom']);
    expect(s.err('set_layer', { layer: 0, name: 'Sky' })).toBe('Nothing changed.');
    // Nome vazio vale, como a interface.
    expect(namesOf(s.stateOk('set_layer', { layer: 0, name: '' }).after)[0]).toBe('');

    const hide = s.stateOk('set_layer', { layer: 1, visible: false });
    expect(hide.action).toBe('layer.visibility');
    expect(layersOf(hide.after)[1]!.visible).toBe(false);
    expect(s.err('set_layer', { layer: 1, visible: false })).toBe('Nothing changed.');
    expect(layersOf(s.stateOk('set_layer', { layer: 1, visible: true }).after)[1]!.visible).toBe(true);
    const lock = s.stateOk('set_layer', { layer: 0, locked: true });
    expect(lock.action).toBe('layer.lock');
    expect(layersOf(lock.after)[0]!.locked).toBe(true);
    const outline = s.stateOk('set_layer', { layer: 0, outline: true });
    expect(outline.action).toBe('layer.outline');
    expect(layersOf(outline.after)[0]!.outline).toBe(true);
    expect(s.err('set_layer', { layer: 0, locked: true })).toBe('Nothing changed.');

    // Vários campos: um Layer Properties, tudo de uma vez.
    const many = s.stateOk('set_layer', { layer: 1, name: 'Ground', locked: true, visible: false });
    expect(many.action).toBe('layer.properties');
    expect(layersOf(many.after)[1]).toMatchObject({ name: 'Ground', locked: true, visible: false });
    expect(s.err('set_layer', { layer: 1, name: 'Ground', locked: true, visible: false })).toBe('Nothing changed.');
    expect(s.err('set_layer', { layer: 1 })).toBe('Invalid arguments: give name, visible, locked, outline or type.');
    // Pasta: o olho leva as de dentro.
    const folderDoc = docOf([row('F', [], { layerType: 'folder' }), row('In', [kf(0, 5)], { parentId: 'F' }), row('Out', [kf(0, 5)])]);
    const hidden = session(folderDoc).stateOk('set_layer', { layer: 'F', visible: false });
    expect(layersOf(hidden.after).map((l) => l.visible)).toEqual([false, false, true]);
  });

  it('set_layer type: mask, masked com máscara acima, guide, guided abaixo de uma guia, folder com confirm, normal; tipo indisponível é erro', () => {
    const a = session(plain());
    const mask = a.stateOk('set_layer', { layer: 0, type: 'mask' });
    expect(mask.action).toBe('layer.properties');
    expect(layersOf(mask.after)[0]!.layerType).toBe('mask');
    // Masked com a máscara logo acima: a de baixo fica presa a ela.
    const masked = a.stateOk('set_layer', { layer: 1, type: 'masked' });
    expect(layersOf(masked.after)[1]).toMatchObject({ layerType: 'masked', parentId: layersOf(masked.after)[0]!.id });
    // O efeito completo: as duas travadas (a descrição da ferramenta).
    expect(a.stateOk('set_layer', { layer: 0, locked: true }).action).toBe('layer.lock');
    // Masked sem máscara acima, e guided sem guia acima.
    expect(session(plain()).err('set_layer', { layer: 1, type: 'masked' })).toBe('Layer "Bottom" cannot become masked here (masked needs a mask layer right above).');
    expect(session(plain()).err('set_layer', { layer: 1, type: 'guided' })).toBe('Layer "Bottom" cannot become guided here (it needs a guide layer right above).');
    // De máscara de volta a normal (solta as mascaradas).
    expect(layersOf(a.stateOk('set_layer', { layer: 0, type: 'normal' }).after).map((l) => l.layerType)).toEqual(['normal', 'normal']);
    expect(a.err('set_layer', { layer: 0, type: 'normal' })).toBe('Nothing changed.');

    const guide = session(plain());
    expect(layersOf(guide.stateOk('set_layer', { layer: 0, type: 'guide' }).after)[0]!.layerType).toBe('guide');
    // Guided: o que a interface faz para chegar lá, arrastar a camada para o grupo da guia logo acima (Move Layers).
    const guided = guide.stateOk('set_layer', { layer: 1, type: 'guided' });
    expect(guided.action).toBe('layer.move');
    expect(layersOf(guided.after)[1]).toMatchObject({ layerType: 'guided', parentId: layersOf(guided.after)[0]!.id });
    expect(guide.err('set_layer', { layer: 1, type: 'guided' })).toBe('Nothing changed.');
    expect(guide.err('set_layer', { layer: 1, type: 'guided', name: 'x' })).toBe('Invalid arguments: type guided cannot be combined with other fields.');

    // Folder: camada com conteúdo pergunta; camada em branco não.
    const content = session(shapes());
    expect(content.err('set_layer', { layer: 0, type: 'folder' })).toBe('Layer "Shape" has content; turning it into a folder erases it. Pass confirm: true to do it.');
    const folder = content.stateOk('set_layer', { layer: 0, type: 'folder', confirm: true });
    expect(layersOf(folder.after)[0]).toMatchObject({ layerType: 'folder', keyframes: [] });
    expect(session(plain()).stateOk('set_layer', { layer: 0, type: 'folder' }).action).toBe('layer.properties');
    // Pasta só vira pasta ou normal (as de dentro sobem).
    const folderDoc = docOf([row('F', [], { layerType: 'folder' }), row('In', [kf(0, 5)], { parentId: 'F' })]);
    expect(session(folderDoc).err('set_layer', { layer: 0, type: 'mask' })).toBe('Layer "F" cannot become mask here.');
    expect(layersOf(session(folderDoc).stateOk('set_layer', { layer: 0, type: 'normal' }).after).map((l) => `${l.name}:${l.layerType}:${l.parentId}`)).toEqual(['F:normal:null', 'In:normal:null']);
  });

  it('move_layer: after, into pasta, máscara e guia, position top e bottom; pasta dentro de si é erro', () => {
    const three = () => docOf([row('A', [kf(0, 5)]), row('B', [kf(0, 5)]), row('C', [kf(0, 5)])]);
    const after = session(three()).stateOk('move_layer', { layer: 'A', after: 'B' });
    expect(after.action).toBe('layer.move');
    expect(namesOf(after.after)).toEqual(['B', 'A', 'C']);
    expect(namesOf(session(three()).stateOk('move_layer', { layer: 'A', position: 'bottom' }).after)).toEqual(['B', 'C', 'A']);
    expect(namesOf(session(three()).stateOk('move_layer', { layer: 2, position: 'top' }).after)).toEqual(['C', 'A', 'B']);
    // Para onde já está: nada a gravar.
    expect(session(three()).err('move_layer', { layer: 0, position: 'top' })).toBe('Layer "A" cannot be moved there.');
    expect(session(three()).err('move_layer', { layer: 0 })).toBe('Invalid arguments: use one of after, into or position.');
    expect(session(three()).err('move_layer', { layer: 0, after: 1, position: 'top' })).toBe('Invalid arguments: use one of after, into or position.');
    expect(session(three()).err('move_layer', { layer: 0, into: 'B' })).toBe('Layer "B" is not a folder, mask or guide.');

    const withFolder = docOf([row('F', [], { layerType: 'folder' }), row('A', [kf(0, 5)]), row('B', [kf(0, 5)])]);
    const into = session(withFolder).stateOk('move_layer', { layer: 'B', into: 'F' });
    expect(layersOf(into.after).map((l) => `${l.name}<${l.parentId}`)).toEqual(['F<null', 'B<F', 'A<null']);
    // A pasta não entra em si mesma.
    expect(session(withFolder).err('move_layer', { layer: 'F', into: 'F' })).toBe('Layer "F" cannot be moved there.');
    // Dentro de uma máscara ou guia a camada vira mascarada ou guiada.
    const maskDoc = docOf([row('M', [kf(0, 5)], { layerType: 'mask' }), row('A', [kf(0, 5)]), row('B', [kf(0, 5)])]);
    expect(layersOf(session(maskDoc).stateOk('move_layer', { layer: 'B', into: 'M' }).after).map((l) => `${l.name}:${l.layerType}`)).toEqual(['M:mask', 'B:masked', 'A:normal']);
    const guideDoc = docOf([row('G', [kf(0, 5)], { layerType: 'guide' }), row('A', [kf(0, 5)])]);
    expect(layersOf(session(guideDoc).stateOk('move_layer', { layer: 'A', into: 'G' }).after)[1]!.layerType).toBe('guided');
  });
});

/** O que o gesto da interface deixa: o estado já com as células escolhidas (sem passo) e o plano do comando aplicado. */
function gesture(picked: FramesStageState, command: Parameters<typeof planFramesCommand>[1]) {
  const plan = planFramesCommand(picked, command)!;
  expect(plan).not.toBeNull();
  return { action: plan.action, before: picked, after: applyFrames(plan.released, plan.result) };
}

describe('quadros e keyframes', () => {
  it('insert_frames numa camada, num intervalo, além do fim e em várias camadas é o F5 sobre as mesmas células', () => {
    const one = session(plain());
    const one0 = one.now();
    const e = one.stateOk('insert_frames', { layer: 0, frame: 3 });
    const want = gesture(click(one0, 0, 2), 'insertFrame');
    expect(e.action).toBe('frames.insert');
    expect(e.before).toEqual(want.before);
    expect(e.after).toEqual(want.after);
    expect(layerFrameCount(layersOf(e.after)[0]!)).toBe(11);
    expect(layerFrameCount(layersOf(e.after)[1]!)).toBe(10);

    const range = session(plain());

    const range0 = range.now();
    const r = range.stateOk('insert_frames', { layer: 'Top', frame: 2, endFrame: 4 });
    expect(r.after).toEqual(gesture(drag(range0, [0, 1], [0, 3]), 'insertFrame').after);
    expect(layerFrameCount(layersOf(r.after)[0]!)).toBe(13);

    // Além do fim: a camada se estende até a última célula.
    const past = session(plain());
    const past0 = past.now();
    const p = past.stateOk('insert_frames', { layer: 0, frame: 15 });
    expect(p.after).toEqual(gesture(click(past0, 0, 14), 'insertFrame').after);
    expect(layerFrameCount(layersOf(p.after)[0]!)).toBe(15);

    // Em várias camadas ao mesmo tempo.
    const both = session(plain());
    const both0 = both.now();
    const b = both.stateOk('insert_frames', { layer: 0, toLayer: 1, frame: 3, endFrame: 3 });
    expect(b.after).toEqual(gesture(drag(both0, [0, 2], [1, 2]), 'insertFrame').after);
    expect(layersOf(b.after).map(layerFrameCount)).toEqual([11, 11]);
    // Pasta é recusada; endFrame menor que frame também.
    const folderDoc = docOf([row('F', [], { layerType: 'folder' }), row('In', [kf(0, 5)], { parentId: 'F' })]);
    expect(session(folderDoc).err('insert_frames', { layer: 'F' })).toBe('Layer "F" is a folder.');
    expect(both.err('insert_frames', { frame: 5, endFrame: 3 })).toBe('Invalid arguments: endFrame must not be less than frame.');
    // Sem argumentos: a célula atual (a camada atual e o quadro do cursor).
    const current = session(plain(), { layers: singleLayer(1), frame: 4 });
    const current0 = current.now();
    expect(current.stateOk('insert_frames').after).toEqual(gesture(click(current0, 1, 4), 'insertFrame').after);
  });

  it('insert_keyframe num quadro (Insert Keyframe), blank, além do fim e num intervalo (Convert to Keyframes)', () => {
    const base = () => docOf([row('Top', [kf(0, 10, { shape: rect(0, 0, 40, 40) })]), row('Bottom', [kf(0, 10)])]);
    const s = session(base());
    const s0 = s.now();
    const e = s.stateOk('insert_keyframe', { layer: 0, frame: 5 });
    const want = gesture(click(s0, 0, 4), 'insertKeyframe');
    expect(e.action).toBe('frames.insertKeyframe');
    expect(e.before).toEqual(want.before);
    expect(e.after).toEqual(want.after);
    // O keyframe novo copia o conteúdo do anterior.
    expect(frames(layersOf(e.after)[0]!)).toBe('1-4S 5-10S');

    const blank = session(base());

    const blank0 = blank.now();
    const bk = blank.stateOk('insert_keyframe', { layer: 0, frame: 5, blank: true });
    expect(bk.action).toBe('frames.insertBlankKeyframe');
    expect(bk.after).toEqual(gesture(click(blank0, 0, 4), 'insertBlankKeyframe').after);
    expect(frames(layersOf(bk.after)[0]!)).toBe('1-4S 5-10');

    const past = session(base());

    const past0 = past.now();
    const pk = past.stateOk('insert_keyframe', { layer: 0, frame: 14 });
    expect(pk.after).toEqual(gesture(click(past0, 0, 13), 'insertKeyframe').after);
    expect(layerFrameCount(layersOf(pk.after)[0]!)).toBe(14);

    // Um intervalo de vários quadros: Convert to Keyframes (F6), ou Blank (F7).
    const range = session(base());
    const range0 = range.now();
    const rk = range.stateOk('insert_keyframe', { layer: 0, frame: 3, endFrame: 5 });
    expect(rk.action).toBe('frames.convertKeyframes');
    expect(rk.after).toEqual(gesture(drag(range0, [0, 2], [0, 4]), 'convertKeyframes').after);
    expect(frames(layersOf(rk.after)[0]!)).toBe('1-2S 3S 4S 5-10S');
    const rb = session(base());
    const rb0 = rb.now();
    const rbk = rb.stateOk('insert_keyframe', { layer: 0, frame: 3, endFrame: 5, blank: true });
    expect(rbk.action).toBe('frames.convertBlankKeyframes');
    expect(rbk.after).toEqual(gesture(drag(rb0, [0, 2], [0, 4]), 'convertBlankKeyframes').after);
    // Várias camadas com um quadro só: o Insert Keyframe age no cursor de todas.
    const both = session(base());
    const both0 = both.now();
    const bo = both.stateOk('insert_keyframe', { layer: 0, toLayer: 1, frame: 5 });
    expect(bo.action).toBe('frames.insertKeyframe');
    expect(bo.after).toEqual(gesture(drag(both0, [0, 4], [1, 4]), 'insertKeyframe').after);
  });

  it('remove_frames e clear_keyframe num intervalo; sem quadros ou sem keyframe é erro', () => {
    const s = session(plain());
    const s0 = s.now();
    const e = s.stateOk('remove_frames', { layer: 0, frame: 3, endFrame: 4 });
    expect(e.action).toBe('frames.remove');
    expect(e.after).toEqual(gesture(drag(s0, [0, 2], [0, 3]), 'removeFrames').after);
    expect(layerFrameCount(layersOf(e.after)[0]!)).toBe(8);
    expect(s.err('remove_frames', { layer: 'Top', frame: 30 })).toBe('Layer "Top" has no frames in that range.');
    expect(s.err('remove_frames', { layer: 'Nada' })).toBe('Layer "Nada" does not exist.');

    const k = session(shapes());

    const k0 = k.now();
    const c = k.stateOk('clear_keyframe', { layer: 0, frame: 11 });
    expect(c.action).toBe('frames.clearKeyframe');
    expect(c.after).toEqual(gesture(click(k0, 0, 10), 'clearKeyframe').after);
    expect(frames(layersOf(c.after)[0]!)).toBe('1-20S');
    // Um quadro que não é keyframe, e um intervalo sem nenhum: nada a limpar.
    expect(k.err('clear_keyframe', { layer: 0, frame: 3 })).toBe('There is no keyframe to clear in that range.');
    expect(k.err('clear_keyframe', { layer: 0, frame: 3, endFrame: 5 })).toBe('There is no keyframe to clear in that range.');
  });

  it('set_frame_sound: põe, troca e tira o som; Sync, Repeat e Loop num passo Frame Property', () => {
    const wav = (id: string, name: string, folder?: string): SoundItem => ({ kind: 'sound', id, name, ...(folder ? { folder } : {}), rate: 2, bits: 16, stereo: false, sampleCount: 4, samples: new Uint8Array(8) });
    const doc = { ...plain(), media: [wav('media-1', 'alfa.wav'), wav('media-2', 'zeta.wav')] };
    const s = session(doc);
    const soundOf = (st: FramesStageState, i = 0) => layersOf(st)[0]!.keyframes[i]!.sound;
    // Sync e Repeat valem sem som; um passo só.
    const first = s.stateOk('set_frame_sound', { layer: 0, frame: 1, sync: 'stream', repeat: 3 });
    expect(first.action).toBe('frames.sound');
    expect(soundOf(first.after)).toMatchObject({ sync: 'stream', repeat: 3 });
    expect(soundOf(first.after)!.mediaId).toBeUndefined();
    // O nome pelo nome do item: o som novo entra com Event e guarda o Repeat.
    const named = s.stateOk('set_frame_sound', { layer: 0, frame: 4, name: 'ALFA.wav' });
    expect(soundOf(named.after)).toMatchObject({ mediaId: 'media-1', sync: 'event', repeat: 3 });
    // Pelo id, Loop e troca de Sync juntos.
    const loop = s.stateOk('set_frame_sound', { layer: 0, frame: 1, name: 'media-2', loop: true, sync: 'start' });
    expect(soundOf(loop.after)).toMatchObject({ mediaId: 'media-2', sync: 'start', repeat: 32767 });
    // None tira o item e guarda Sync e Loop.
    const none = s.stateOk('set_frame_sound', { layer: 0, frame: 1, name: '' });
    expect(soundOf(none.after)).toMatchObject({ sync: 'start', repeat: 32767 });
    expect(soundOf(none.after)!.mediaId).toBeUndefined();
    const back = s.stateOk('set_frame_sound', { layer: 0, frame: 1, loop: false, sync: 'event' });
    expect(soundOf(back.after)).toBeUndefined();
    expect(s.err('set_frame_sound', { layer: 0, frame: 1, sync: 'event' })).toBe('Nothing changed.');
  });

  it('set_frame_sound: nome que não é som, loop com repeat e nenhum campo são erro e nada muda', () => {
    const doc = { ...plain(), media: [{ kind: 'sound' as const, id: 'media-1', name: 'alfa.wav', folder: 'fld-2', rate: 2 as const, bits: 16 as const, stereo: false, sampleCount: 4, samples: new Uint8Array(8) }, { kind: 'sound' as const, id: 'media-2', name: 'alfa.wav', folder: 'fld-1', rate: 2 as const, bits: 16 as const, stereo: false, sampleCount: 4, samples: new Uint8Array(8) }], libraryFolders: [{ id: 'fld-1', name: 'Pasta' }, { id: 'fld-2', name: 'Outra' }] };
    const s = session(doc);
    const before = s.now();
    expect(s.err('set_frame_sound', { layer: 0, frame: 1, name: 'nada.wav' })).toBe('Sound "nada.wav" is not in the library of Untitled-1.');
    expect(s.err('set_frame_sound', { layer: 0, frame: 1, loop: true, repeat: 2 })).toMatch(/loop: true cannot be used with repeat/);
    expect(s.err('set_frame_sound', { layer: 0, frame: 1 })).toMatch(/at least one of name, effect, in, out, envelope, sync, loop and repeat/);
    expect(s.err('set_frame_sound', { layer: 0, frame: 1, name: 'alfa.wav' })).toBe('2 library items are named "alfa.wav"; use the id.');
    expect(s.err('set_frame_sound', { layer: 0, frame: 30, sync: 'start' })).toBe('Layer "Top" has no frames in that range.');
    expect(s.now()).toEqual(before);
    // O caminho com a pasta resolve o nome repetido.
    expect(layersOf(s.stateOk('set_frame_sound', { layer: 0, frame: 1, name: 'Pasta/alfa.wav' }).after)[0]!.keyframes[0]!.sound!.mediaId).toBe('media-2');
  });

  const twoSeconds = (): Doc => ({ ...plain(), media: [{ kind: 'sound', id: 'media-1', name: 'dois.wav', rate: 2, bits: 16, stereo: false, sampleCount: 44100, samples: new Uint8Array(88200) }] });

  it('set_frame_sound define Effect, envelope, In e Out num passo', () => {
    const s = session(twoSeconds());
    const soundOf = (st: FramesStageState) => layersOf(st)[0]!.keyframes[0]!.sound!;
    const fade = s.stateOk('set_frame_sound', { layer: 0, frame: 1, name: 'dois.wav', effect: 'fadeIn' });
    expect(fade.action).toBe('frames.sound');
    expect(soundOf(fade.after)).toMatchObject({ effect: 'fadeIn', envelope: [{ at: 0, left: 0, right: 0 }, { at: 22050, left: 32768, right: 32768 }] });
    const shaped = s.stateOk('set_frame_sound', { layer: 0, frame: 1, in: 0.5, out: 99, envelope: [{ time: 0, left: 100, right: 0 }, { time: 1, left: 50, right: 200 }], sync: 'stream' });
    expect(soundOf(shaped.after)).toMatchObject({ effect: 'custom', in: 22050, out: 88200, sync: 'stream', envelope: [{ at: 0, left: 32768, right: 0 }, { at: 44100, left: 16384, right: 65536 }] });
    // Os pontos de um Effect pronto dão o nome dele.
    expect(soundOf(s.stateOk('set_frame_sound', { layer: 0, frame: 1, envelope: [{ time: 0, left: 100, right: 0 }] }).after).effect).toBe('left');
    expect(s.err('set_frame_sound', { layer: 0, frame: 1, envelope: [{ time: 0, left: 100, right: 0 }] })).toBe('Nothing changed.');
  });

  it('recusa envelope inválido com o caminho do campo', () => {
    const s = session(twoSeconds());
    s.stateOk('set_frame_sound', { layer: 0, frame: 1, name: 'dois.wav' });
    const before = s.now();
    const err = (args: Record<string, unknown>): string => s.err('set_frame_sound', { layer: 0, frame: 1, ...args });
    const p = { time: 0, left: 1, right: 1 };
    expect(err({ envelope: [p, p, { ...p, left: 201 }] })).toMatch(/envelope\[2\]\.left must be a number from 0 to 200/);
    expect(err({ envelope: [{ ...p, time: Infinity }] })).toMatch(/envelope\[0\]\.time/);
    expect(err({ envelope: [{ ...p, pan: 1 }] })).toMatch(/unknown field envelope\[0\]\.pan/);
    expect(err({ envelope: [7] })).toMatch(/envelope\[0\] must be an object/);
    expect(err({ envelope: [{ ...p, time: 1 }, p] })).toMatch(/envelope\[1\]\.time must not be smaller/);
    expect(err({ envelope: [] })).toMatch(/at least 1 item/);
    expect(err({ envelope: Array(9).fill(p) })).toMatch(/at most 8 items/);
    expect(err({ envelope: [p], effect: 'fadeIn' })).toMatch(/other than custom/);
    expect(err({ in: 1.5, out: 1 })).toMatch(/in must be before out/);
    expect(err({ in: 5 })).toMatch(/in must be before out/);
    expect(err({ name: '', effect: 'left' })).toMatch(/need a sound/);
    expect(s.now()).toEqual(before);
  });

  it('set_frame_label: nome, comentário, âncora e tirar; quadro além do fim é erro', () => {
    const s = session(plain());
    const s0 = s.now();
    const named = s.stateOk('set_frame_label', { layer: 0, frame: 4, name: 'start' });
    const want = planFrameLabel(click(s0, 0, 3), { kind: 'text', text: 'start' })!;
    expect(named.action).toBe('frames.label');
    expect(named.before).toEqual(click(s0, 0, 3));
    expect(named.after).toEqual(applyFrames(want.released, want.result));
    // O rótulo vai no keyframe que vale no quadro (o quadro 1, não o 4).
    expect(layersOf(named.after)[0]!.keyframes[0]!.label).toEqual({ name: 'start', type: 'name' });

    expect(layersOf(s.stateOk('set_frame_label', { layer: 0, frame: 1, name: 'note', type: 'comment' }).after)[0]!.keyframes[0]!.label).toEqual({ name: 'note', type: 'comment' });
    expect(layersOf(s.stateOk('set_frame_label', { layer: 0, frame: 1, name: '//other' }).after)[0]!.keyframes[0]!.label).toEqual({ name: 'other', type: 'comment' });
    // Âncora: o nome e depois o Type, num passo só.
    const anchor = s.stateOk('set_frame_label', { layer: 0, frame: 1, name: 'chapter', type: 'anchor' });
    expect(anchor.action).toBe('frames.label');
    expect(layersOf(anchor.after)[0]!.keyframes[0]!.label).toEqual({ name: 'chapter', type: 'anchor' });
    // Só o tipo de um rótulo que já existe (o mesmo nome).
    const retyped = s.stateOk('set_frame_label', { layer: 0, frame: 1, name: 'chapter', type: 'name' });
    expect(layersOf(retyped.after)[0]!.keyframes[0]!.label).toEqual({ name: 'chapter', type: 'name' });
    expect(s.err('set_frame_label', { layer: 0, frame: 1, name: 'chapter', type: 'name' })).toBe('Nothing changed.');
    // Tirar o rótulo; sem rótulo não há o que tirar.
    const removed = s.stateOk('set_frame_label', { layer: 0, frame: 1, name: '' });
    expect(layersOf(removed.after)[0]!.keyframes[0]!.label).toBeUndefined();
    expect(s.err('set_frame_label', { layer: 0, frame: 1, name: '' })).toBe('Nothing changed.');
    expect(s.err('set_frame_label', { layer: 0, frame: 30, name: 'x' })).toBe('Layer "Top" has no frames in that range.');
    expect(keyframeAt(layersOf(s.now())[1]!, 0)!.label).toBeUndefined();
  });
});

describe('tweens', () => {
  it('create_tween shape num intervalo com ease e blend é o Create Shape Tween seguido dos campos do Properties', () => {
    const s = session(shapes());
    const s0 = s.now();
    const e = s.stateOk('create_tween', { type: 'shape', layer: 0, frame: 1, ease: 50 });
    // O gesto: escolher a célula, Create Shape Tween e depois o campo Ease do Properties.
    const picked = click(s0, 0, 0);
    const made = planTweenCommand(picked, 'createShapeTween')!;
    const created = applyFrames(made.released, made.result);
    const eased = planTweenEdit(created, { kind: 'ease', value: 50 })!;
    expect(e.action).toBe('tween.create');
    expect(e.before).toEqual(picked);
    expect(e.after).toEqual(applyFrames(eased.released, eased.result));
    expect(frames(layersOf(e.after)[0]!)).toBe('1-10S:shape 11-20S');
    expect(layersOf(e.after)[0]!.keyframes[0]!.ease).toBe(50);

    // Num intervalo (arraste pelas células), com Blend angular.
    const r = session(shapes());
    const r0 = r.now();
    const range = r.stateOk('create_tween', { type: 'shape', layer: 0, frame: 2, endFrame: 4, blend: 'angular' });
    const pk = drag(r0, [0, 1], [0, 3]);
    const mk = planTweenCommand(pk, 'createShapeTween')!;
    const created2 = applyFrames(mk.released, mk.result);
    const blended = planTweenEdit(created2, { kind: 'blend', blend: 'angular' })!;
    expect(range.after).toEqual(applyFrames(blended.released, blended.result));
    expect(layersOf(range.after)[0]!.keyframes[0]).toMatchObject({ tween: 'shape', blend: 'angular' });
    expect(layersOf(range.after)[0]!.keyframes[0]!.ease).toBeUndefined();
    // Sem opção nenhuma: só o Create, com os valores de fábrica.
    const plain1 = session(shapes()).stateOk('create_tween', { type: 'shape' });
    expect(layersOf(plain1.after)[0]!.keyframes[0]).toMatchObject({ tween: 'shape' });
  });

  it('create_tween classic converte em Tween N e aplica rotate, times, scale, sync, snap, orient e ease', () => {
    const s = session(shapes());
    const s0 = s.now();
    const e = s.stateOk('create_tween', { type: 'classic', layer: 0, frame: 1, rotate: 'cw', times: 2, scale: false, sync: false, snap: false, orient: true, ease: -50 });
    expect(e.action).toBe('ctween.create');
    const key = layersOf(e.after)[0]!.keyframes[0]!;
    expect(key).toMatchObject({ tween: 'classic', ease: -50, classic: { rotate: 'cw', times: 2, scale: false, sync: false, snap: false, orient: true } });
    // Os dois keyframes (partida e chegada) viram instâncias de gráficos "Tween 1" e "Tween 2"; o Desfazer não os tira (a Library vem em e.after.doc).
    expect(libraryOf(e.after.doc).map((i) => i.name)).toEqual(['Tween 1', 'Tween 2']);
    expect(libraryOf(e.after.doc).every((i) => i.symbolType === 'graphic')).toBe(true);
    // O mesmo que o gesto: Create Classic Tween e os campos na ordem ease, rotate, times, scale, sync, snap, orient.
    const picked = click(s0, 0, 0);
    const made = planTweenCommand(picked, 'createClassicTween', 1000)!;
    let want = applyFrames(made.released, made.result);
    for (const edit of [
      { kind: 'ease', value: -50 },
      { kind: 'rotate', rotate: 'cw' },
      { kind: 'times', value: 2 },
      { kind: 'scale', on: false },
      { kind: 'sync', on: false },
      { kind: 'snap', on: false },
      { kind: 'orient', on: true },
    ] as const) {
      const plan = planTweenEdit(want, edit);
      if (plan) want = applyFrames(plan.released, plan.result);
    }
    expect(e.after).toEqual(want);
    expect(e.before).toEqual(picked);

    // Um keyframe que já é só uma instância não converte (o trecho de uma instância só).
    const again = session(e.after.doc);
    expect(again.err('create_tween', { type: 'classic', layer: 0, frame: 1 })).toBe('That range already has a tween. Use remove_tween or set_tween.');
  });

  it('create_tween recusado: sem forma, já com tween, sem quadros, campo do outro tipo, times sem cw ou ccw', () => {
    const s = session(plain());
    const real0 = s.editor().real;
    expect(s.err('create_tween', { type: 'shape', layer: 0, frame: 1 })).toBe('Create Shape Tween needs a shape or drawing object (not a group, symbol or text) in every keyframe of the range.');
    expect(s.err('create_tween', { type: 'shape', layer: 0, frame: 30 })).toBe('Layer "Top" has no frames in that range.');
    expect(s.err('create_tween', { type: 'shape', layer: 'Nada' })).toBe('Layer "Nada" does not exist.');
    expect(s.err('create_tween', { type: 'shape', rotate: 'cw' })).toBe('Invalid arguments: rotate is only for classic tweens.');
    expect(s.err('create_tween', { type: 'shape', scale: true })).toBe('Invalid arguments: scale is only for classic tweens.');
    expect(s.err('create_tween', { type: 'classic', blend: 'angular' })).toBe('Invalid arguments: blend is only for shape tweens.');
    expect(s.err('create_tween', { type: 'classic', times: 2 })).toBe('Invalid arguments: times needs rotate cw or ccw.');
    expect(s.err('create_tween', { type: 'classic', times: 2, rotate: 'auto' })).toBe('Invalid arguments: times needs rotate cw or ccw.');
    // Nenhuma recusa mudou o documento.
    expect(s.editor().real).toBe(real0);
    expect(layersOf(s.now()).every((l) => l.keyframes.every((k) => k.tween === 'none'))).toBe(true);

    const t = session(shapes());
    t.stateOk('create_tween', { type: 'shape', layer: 0, frame: 1 });
    expect(t.err('create_tween', { type: 'shape', layer: 0, frame: 1 })).toBe('That range already has a tween. Use remove_tween or set_tween.');
    expect(t.err('create_tween', { type: 'classic', layer: 0, frame: 5, endFrame: 12 })).toBe('That range already has a tween. Use remove_tween or set_tween.');
  });

  it('create_tween classic recusa o que passaria de 100 níveis e o shape tween, que não converte nada, segue', () => {
    // O Create Classic Tween troca o conteúdo do keyframe por uma instância de um gráfico novo que o contém: um nível a mais, como o Group.
    const deep = (levels: number): GroupElement => {
      let g: GroupElement = { kind: 'group', shape: rect(0, 0, 10, 10), elements: [] };
      for (let i = 1; i < levels; i++) g = { kind: 'group', shape: emptyShape(), elements: [g] };
      return g;
    };
    const withDeep = (levels: number) => session(docOf([row('Deep', [kf(0, 10, { shape: rect(0, 0, 50, 50), elements: [deep(levels)] })]), row('Plain', [kf(0, 10, { shape: oval(0, 0, 40, 40) }), kf(10, 10, { shape: rect(0, 0, 40, 40) })])]));
    // 99 níveis de grupo + a instância nova = 100: cabe.
    const fits = withDeep(MAX_NESTING_DEPTH - 1);
    expect(nestsTooDeep(fits.editor().real)).toBe(false);
    expect(fits.stateOk('create_tween', { type: 'classic', layer: 0, frame: 1 }).action).toBe('ctween.create');
    expect(nestsTooDeep(fits.editor().real)).toBe(false);
    // 100 níveis + a instância = 101: recusa, sem mudar o editor.
    const over = withDeep(MAX_NESTING_DEPTH);
    expect(nestsTooDeep(over.editor().real)).toBe(false);
    const before = over.editor();
    expect(over.err('create_tween', { type: 'classic', layer: 0, frame: 1 })).toBe('Create Classic Tween would nest more than 100 levels deep.');
    expect(over.editor()).toBe(before);
    // Os campos do Properties não mudam a conta: a recusa vale com eles.
    expect(over.err('create_tween', { type: 'classic', layer: 0, frame: 1, ease: 30, rotate: 'cw' })).toBe('Create Classic Tween would nest more than 100 levels deep.');
    // O tween de forma não aninha: segue em outra camada, e a camada funda segue editável pelo resto.
    expect(over.stateOk('create_tween', { type: 'shape', layer: 1, frame: 1 }).action).toBe('tween.create');
    expect(over.stateOk('insert_frames', { layer: 0, frame: 3 }).action).toBe('frames.insert');
  });

  it('set_tween muda os campos com a linha do 1º que mudou; remove_tween', () => {
    const s = session(shapes());
    s.stateOk('create_tween', { type: 'shape', layer: 0, frame: 1 });
    const s0 = s.now();
    const ease = s.stateOk('set_tween', { layer: 0, frame: 3, ease: 30 });
    expect(ease.action).toBe('tween.ease');
    const picked = click(s0, 0, 2);
    const plan = planTweenEdit(picked, { kind: 'ease', value: 30 })!;
    expect(ease.before).toEqual(picked);
    expect(ease.after).toEqual(applyFrames(plan.released, plan.result));
    expect(layersOf(ease.after)[0]!.keyframes[0]!.ease).toBe(30);
    expect(s.err('set_tween', { layer: 0, frame: 3, ease: 30 })).toBe('Nothing changed.');
    // Vários campos: a linha do primeiro que mudou (Ease já valia, Blend muda).
    const blend = s.stateOk('set_tween', { layer: 0, frame: 3, ease: 30, blend: 'angular' });
    expect(blend.action).toBe('tween.blend');
    expect(layersOf(blend.after)[0]!.keyframes[0]!.blend).toBe('angular');
    expect(s.err('set_tween', { layer: 0 })).toBe('Invalid arguments: give ease, blend, rotate, times, scale, sync, snap or orient.');
    // Sem tween no intervalo (o trecho 11 a 20 não tem).
    expect(s.err('set_tween', { layer: 0, frame: 15, ease: 10 })).toBe('The range has no tween.');
    // Um campo do Classic num Shape Tween não muda nada.
    expect(s.err('set_tween', { layer: 0, frame: 3, rotate: 'cw' })).toBe('Nothing changed.');

    const removed = s.stateOk('remove_tween', { layer: 0, frame: 3 });
    expect(removed.action).toBe('tween.remove');
    expect(frames(layersOf(removed.after)[0]!)).toBe('1-10S 11-20S');
    expect(layersOf(removed.after)[0]!.keyframes[0]!.ease).toBeUndefined();
    expect(s.err('remove_tween', { layer: 0, frame: 3 })).toBe('The range has no tween.');

    // Classic: os campos do Properties são "Frame Property".
    const c = session(shapes());
    c.stateOk('create_tween', { type: 'classic', layer: 0, frame: 1 });
    expect(c.stateOk('set_tween', { layer: 0, frame: 1, rotate: 'ccw' }).action).toBe('ctween.property');
    expect(layersOf(c.now())[0]!.keyframes[0]!.classic).toMatchObject({ rotate: 'ccw', times: 1 });
    expect(c.stateOk('set_tween', { layer: 0, frame: 1, ease: 20, orient: true }).action).toBe('tween.ease');
  });
});

describe('navegação, reprodução e documento', () => {
  const twoScenes = (): Doc => {
    const d = plain();
    return { ...d, timelines: [d.timelines[0]!, { name: 'Scene 2', layers: [row('Layer 1', [kf(0, 5)])] }] };
  };

  it('go_to_frame é o clique da régua; fora da timeline é erro; com scene pede a troca de cena', () => {
    const s = session(plain(), { selection: null });
    const s0 = s.now();
    const e = s.stateOk('go_to_frame', { frame: 5 });
    expect(e.action).toBeNull();
    expect(e.before).toEqual(s0);
    expect(e.after).toEqual(goToFrame(s0, 4));
    expect(e.after.frame).toBe(4);
    // Já está lá: nenhum passo e o mesmo estado.
    const same = s.stateOk('go_to_frame', { frame: 5 });
    expect(same.action).toBeNull();
    expect(same.after).toEqual(same.before);
    expect(s.err('go_to_frame', { frame: 11 })).toBe('Frame 11 is outside the timeline (1 to 10).');
    expect(s.err('go_to_frame', { frame: 0 })).toBe('Invalid arguments: frame must be an integer from 1 to 16000.');

    const sc = session(twoScenes());
    expect(sc.ok('go_to_frame', { frame: 3, scene: 'Scene 2' })).toEqual({ kind: 'scene', scene: 1, frame: 3 });
    expect(sc.err('go_to_frame', { frame: 8, scene: 'scene 2' })).toBe('Frame 8 is outside the timeline (1 to 5).');
    expect(sc.err('go_to_frame', { frame: 1, scene: 'Nada' })).toBe(`Scene "Nada" does not exist in ${sc.world().documents[0]!.file.name}.`);
    // A cena de agora é o clique da régua.
    expect(sc.stateOk('go_to_frame', { frame: 7, scene: 'Scene 1' }).after.frame).toBe(6);

    // Dentro de um símbolo, qualquer `scene` troca de cena (sai da edição); sem scene o quadro vale para a timeline do símbolo.
    const sym = buildSymbolScene([['rect', [0, 0, 100, 50], '#ff0000', null], ['all'], ['symbol', 'graphic', 'Bola', 'top left']]);
    const base = editorOf(sym.doc, { frame: 0 });
    const inSymbol: DocumentEditorState = { ...base, symbolLevels: [{ symbolId: 'sym-1', mode: 'isolated', entry: 1, view: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 }, outer: base.stage }] as never };
    const w = worldOf([{ id: 1, file: untitledFile(1), editor: inSymbol }]);
    expect(runTimelineTool(w, envOf(), 'go_to_frame', { frame: 1, scene: 'Scene 1' })).toEqual({ ok: true, value: { kind: 'scene', scene: 0, frame: 1 } });
    expect(runTimelineTool(w, envOf(), 'go_to_frame', { frame: 4 })).toEqual({ ok: false, message: 'Frame 4 is outside the timeline (1 to 1).' });
  });

  it('play e stop devolvem o pedido de reprodução sem passo', () => {
    const s = session(plain());
    expect(s.ok('play')).toEqual({ kind: 'playback', play: true });
    expect(s.ok('stop')).toEqual({ kind: 'playback', play: false });
    // Tocando, os dois continuam valendo (play e stop não pedem para parar antes).
    expect(s.ok('play', {}, envOf('playing'))).toEqual({ kind: 'playback', play: true });
    expect(s.ok('stop', {}, envOf('playing'))).toEqual({ kind: 'playback', play: false });
    expect(s.err('play', { document: 1 })).toBe('Invalid arguments: unknown argument "document".');
    expect(runTimelineTool(worldOf([]), envOf(), 'play', {})).toEqual({ ok: false, message: 'No document is open.' });
  });

  it('set_document_properties: tamanho truncado no twip, fps com duas casas, cor de fundo; fora da faixa devolve o aviso da janela', () => {
    const s = session(plain());
    expect(s.ok('set_document_properties', { width: 300.99, height: 200, frameRate: 12.345, backgroundColor: '#ffc' })).toEqual({
      kind: 'document',
      change: { width: 300.95, height: 200, frameRate: 12.34, backgroundColor: '#ffffcc' },
    });
    expect(s.ok('set_document_properties', { frameRate: 30 })).toEqual({ kind: 'document', change: { frameRate: 30 } });
    expect(s.editor().real.frameRate).toBe(30);
    expect(s.err('set_document_properties', {})).toBe('Invalid arguments: give width, height, frameRate or backgroundColor.');
    expect(s.err('set_document_properties', { width: 0.5 })).toBe('Type a number from 1.00 to 2880.00 px.');
    expect(s.err('set_document_properties', { height: 3000 })).toBe('Type a number from 1.00 to 2880.00 px.');
    expect(s.err('set_document_properties', { frameRate: 0 })).toBe('Type a number from 0.01 to 120.');
    expect(s.err('set_document_properties', { frameRate: 121 })).toBe('Type a number from 0.01 to 120.');
    expect(s.err('set_document_properties', { backgroundColor: 'red' })).toBe('Invalid arguments: backgroundColor must be a color like #ff0000.');
    // Tocando, o Document Properties não pede para parar (a janela grava sem parar a reprodução).
    expect(s.ok('set_document_properties', { frameRate: 12 }, envOf('playing'))).toEqual({ kind: 'document', change: { frameRate: 12 } });
  });
});

describe('passo de Desfazer e recusas', () => {
  /** Cada ferramenta com argumentos que funcionam e a StepAction do comando da Timeline que a interface grava. */
  const TABLE: readonly (readonly [string, Record<string, unknown>, string | null, () => Doc])[] = [
    ['insert_layer', {}, 'layer.insert', plain],
    ['insert_layer', { type: 'folder' }, 'layer.insertFolder', plain],
    ['delete_layer', { layer: 0 }, 'layer.delete', plain],
    ['set_layer', { layer: 0, name: 'X' }, 'layer.rename', plain],
    ['set_layer', { layer: 0, visible: false }, 'layer.visibility', plain],
    ['set_layer', { layer: 0, locked: true }, 'layer.lock', plain],
    ['set_layer', { layer: 0, outline: true }, 'layer.outline', plain],
    ['set_layer', { layer: 0, type: 'mask' }, 'layer.properties', plain],
    ['set_layer', { layer: 0, name: 'X', locked: true }, 'layer.properties', plain],
    ['move_layer', { layer: 0, position: 'bottom' }, 'layer.move', plain],
    ['insert_frames', { layer: 0, frame: 3 }, 'frames.insert', plain],
    ['insert_keyframe', { layer: 0, frame: 3 }, 'frames.insertKeyframe', plain],
    ['insert_keyframe', { layer: 0, frame: 3, blank: true }, 'frames.insertBlankKeyframe', plain],
    ['insert_keyframe', { layer: 0, frame: 3, endFrame: 4 }, 'frames.convertKeyframes', plain],
    ['insert_keyframe', { layer: 0, frame: 3, endFrame: 4, blank: true }, 'frames.convertBlankKeyframes', plain],
    ['remove_frames', { layer: 0, frame: 3 }, 'frames.remove', plain],
    ['clear_keyframe', { layer: 0, frame: 11 }, 'frames.clearKeyframe', shapes],
    ['set_frame_label', { layer: 0, frame: 1, name: 'a' }, 'frames.label', plain],
    ['set_frame_sound', { layer: 0, frame: 1, sync: 'start' }, 'frames.sound', plain],
    ['create_tween', { type: 'shape', layer: 0, frame: 1 }, 'tween.create', shapes],
    ['create_tween', { type: 'classic', layer: 0, frame: 1 }, 'ctween.create', shapes],
    ['remove_tween', { layer: 0, frame: 1 }, 'tween.remove', () => session(shapes()).stateOk('create_tween', { type: 'shape', layer: 0, frame: 1 }).after.doc],
    ['set_tween', { layer: 0, frame: 1, ease: 10 }, 'tween.ease', () => session(shapes()).stateOk('create_tween', { type: 'shape', layer: 0, frame: 1 }).after.doc],
    ['set_tween', { layer: 0, frame: 1, blend: 'angular' }, 'tween.blend', () => session(shapes()).stateOk('create_tween', { type: 'shape', layer: 0, frame: 1 }).after.doc],
    ['set_tween', { layer: 0, frame: 1, scale: false }, 'ctween.property', () => session(shapes()).stateOk('create_tween', { type: 'classic', layer: 0, frame: 1 }).after.doc],
    ['go_to_frame', { frame: 4 }, null, plain],
    ['play', {}, null, plain],
    ['stop', {}, null, plain],
    ['set_document_properties', { frameRate: 12 }, 'document.modify', plain],
  ];

  it('cada ferramenta devolve a StepAction do comando da Timeline e go_to_frame, play e stop nenhuma', () => {
    // As 17 ferramentas estão na tabela.
    expect(new Set(TABLE.map((r) => r[0]))).toEqual(new Set(MCP_TIMELINE_TOOLS.map((t) => t.name)));
    for (const [name, args, action, build] of TABLE) {
      const s = session(build());
      const e = s.ok(name, args);
      const got = e.kind === 'state' ? e.action : e.kind === 'document' ? 'document.modify' : null;
      expect(got, `${name} ${JSON.stringify(args)}`).toBe(action);
      const text = timelineResult({ ok: true, value: e }, s.world(), false).structuredContent!.action;
      expect(text).toBe(action ? STEP_ACTIONS[action as keyof typeof STEP_ACTIONS] : null);
    }
  });

  it('tocando: os comandos pedem stopFirst e set_document_properties não', () => {
    const stopFirst = TABLE.filter(([name]) => name !== 'play' && name !== 'stop' && name !== 'set_document_properties');
    expect(stopFirst).toHaveLength(TABLE.length - 3);
    for (const [name, args, , build] of stopFirst) {
      const s = session(build());
      expect(s.ok(name, args, envOf('playing')), `${name} tocando`).toEqual({ kind: 'stopFirst' });
    }
    const s = session(plain());
    expect(s.ok('set_document_properties', { backgroundColor: '#fff' }, envOf('playing')).kind).toBe('document');
    // Argumento errado ainda é erro (as conferências vêm antes de parar).
    expect(s.err('go_to_frame', { frame: 0 }, envOf('playing'))).toBe('Invalid arguments: frame must be an integer from 1 to 16000.');
  });

  it('recusas: documento de trás, janela modal, arraste, texto em edição, camada que não existe, pasta onde não cabe', () => {
    const w = worldOf([
      { id: 1, file: untitledFile(1), editor: editorOf(plain()) },
      { id: 2, file: untitledFile(2), editor: editorOf(plain()) },
    ]);
    const run = (name: string, args: Record<string, unknown>, busy: McpBusy | null = null) => runTimelineTool(w, envOf(busy), name, args);
    expect(run('insert_layer', { document: 2 })).toEqual({ ok: false, message: notFrontText(2) });
    expect(run('insert_layer', { document: 9 })).toEqual({ ok: false, message: 'Document 9 is not open.' });
    expect(run('set_document_properties', { document: 2, frameRate: 5 })).toEqual({ ok: false, message: notFrontText(2) });
    expect(runTimelineTool(worldOf([]), envOf(), 'insert_layer', {})).toEqual({ ok: false, message: 'No document is open.' });
    // Os argumentos são conferidos antes do documento.
    expect(runTimelineTool(worldOf([]), envOf(), 'insert_frames', { frame: 0 })).toEqual({ ok: false, message: 'Invalid arguments: frame must be an integer from 1 to 16000.' });
    expect(run('nao_existe', {})).toBeNull();
    expect(run('draw_oval', { x: 0, y: 0, width: 1, height: 1 })).toBeNull();
    for (const busy of ['modal', 'drag', 'textEdit'] as const) {
      expect(run('insert_layer', {}, busy)).toEqual({ ok: false, message: MCP_BUSY_TEXT[busy] });
      expect(run('play', {}, busy)).toEqual({ ok: false, message: MCP_BUSY_TEXT[busy] });
      expect(run('set_document_properties', { frameRate: 5 }, busy)).toEqual({ ok: false, message: MCP_BUSY_TEXT[busy] });
    }
    expect(run('delete_layer', { layer: 9 })).toEqual({ ok: false, message: 'Layer 9 does not exist (0 to 1).' });
    expect(run('set_layer', { layer: 'Nada', name: 'x' })).toEqual({ ok: false, message: 'Layer "Nada" does not exist.' });
    expect(run('insert_keyframe', { toLayer: 9 })).toEqual({ ok: false, message: 'Layer 9 does not exist (0 to 1).' });
    const folderDoc = docOf([row('F', [], { layerType: 'folder' }), row('In', [kf(0, 5)], { parentId: 'F' })]);
    const f = worldOf([{ id: 1, file: untitledFile(1), editor: editorOf(folderDoc) }]);
    for (const name of ['insert_frames', 'insert_keyframe', 'remove_frames', 'clear_keyframe', 'remove_tween']) {
      expect(runTimelineTool(f, envOf(), name, { layer: 'F' }), name).toEqual({ ok: false, message: 'Layer "F" is a folder.' });
    }
    expect(runTimelineTool(f, envOf(), 'set_frame_label', { layer: 'F', name: 'x' })).toEqual({ ok: false, message: 'Layer "F" is a folder.' });
    expect(runTimelineTool(f, envOf(), 'create_tween', { layer: 'F', type: 'shape' })).toEqual({ ok: false, message: 'Layer "F" is a folder.' });
  });

  it('recusa não muda nada (o mesmo mundo)', () => {
    const doc = shapes();
    const editor = editorOf(doc, { layers: singleLayer(0) });
    const w = worldOf([{ id: 1, file: untitledFile(1), editor }]);
    const snapshot = JSON.stringify({ real: editor.real, stage: editor.stage });
    const attempts: readonly (readonly [string, Record<string, unknown>])[] = [
      ['insert_layer', { index: 9 }],
      ['delete_layer', { layer: 0 }],
      ['set_layer', { layer: 0, type: 'masked' }],
      ['move_layer', { layer: 0, position: 'top' }],
      ['insert_frames', { layer: 'Nada' }],
      ['remove_frames', { frame: 99 }],
      ['clear_keyframe', { frame: 3 }],
      ['set_frame_label', { frame: 99, name: 'a' }],
      ['create_tween', { type: 'shape', frame: 99 }],
      ['set_tween', { frame: 3, ease: 10 }],
      ['remove_tween', { frame: 3 }],
      ['go_to_frame', { frame: 99 }],
      ['set_document_properties', { width: 0 }],
    ];
    for (const [name, args] of attempts) expect(runTimelineTool(w, envOf(), name, args)?.ok, name).toBe(false);
    // As que dão certo também não mexem no editor recebido: devolvem estado novo.
    for (const [name, args] of [['insert_layer', {}], ['insert_frames', { frame: 3 }], ['create_tween', { type: 'shape' }], ['go_to_frame', { frame: 5 }]] as const) {
      expect(runTimelineTool(w, envOf(), name, args)?.ok, name).toBe(true);
    }
    expect(w.documents[0]!.editor).toBe(editor);
    expect(editor.real).toBe(doc);
    expect(JSON.stringify({ real: editor.real, stage: editor.stage })).toBe(snapshot);
    // editorFramesState monta um objeto novo a cada vez, sem mudar o editor.
    expect(editorFramesState(editor)).toEqual(editorFramesState(editor));
    expect(editorFramesState(editor)).not.toBe(editorFramesState(editor));
  });

  it('timelineResult: linha do History, cena, quadro, camada atual, frameCount e a camada criada', () => {
    const s = session(plain());
    const e = s.ok('insert_layer', { name: 'Ball' });
    const r = timelineResult({ ok: true, value: e }, s.world(), false);
    expect(r.isError).toBeUndefined();
    const created = (e as McpTimelineEdit & { kind: 'state' }).createdLayer!;
    expect(r.structuredContent).toEqual({
      document: 1,
      action: 'New Layer',
      scene: 'Scene 1',
      symbol: null,
      frame: 1,
      layer: { index: 0, name: 'Ball' },
      frameCount: 10,
      playing: false,
      layerCreated: { index: 0, id: created, name: 'Ball' },
    });
    expect(JSON.parse((r.content[0] as { text: string }).text)).toEqual(r.structuredContent);

    const nav = s.ok('go_to_frame', { frame: 7 });
    expect(timelineResult({ ok: true, value: nav }, s.world(), true).structuredContent).toMatchObject({ action: null, frame: 7, playing: true, layer: { index: 0, name: 'Ball' } });
    expect('layerCreated' in timelineResult({ ok: true, value: nav }, s.world(), false).structuredContent!).toBe(false);
    const doc = s.ok('set_document_properties', { frameRate: 12 });
    expect(timelineResult({ ok: true, value: doc }, s.world(), false).structuredContent).toMatchObject({ action: 'Modify FLA Document' });
    expect(timelineResult({ ok: true, value: { kind: 'playback', play: true } }, s.world(), true).structuredContent).toMatchObject({ action: null, playing: true });

    const failed = timelineResult({ ok: false, message: 'Nothing changed.' }, s.world(), false);
    expect(failed).toEqual({ content: [{ type: 'text', text: 'Nothing changed.' }], isError: true });

    // Dentro de um símbolo: a cena é null e o símbolo vem pelo nome.
    const sym = buildSymbolScene([['rect', [0, 0, 100, 50], '#ff0000', null], ['all'], ['symbol', 'graphic', 'Bola', 'top left']]);
    const base = editorOf(sym.doc, { frame: 0 });
    const inSymbol: DocumentEditorState = { ...base, symbolLevels: [{ symbolId: 'sym-1', mode: 'isolated', entry: 1, view: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 }, outer: base.stage }] as never };
    const sr = timelineResult({ ok: true, value: { kind: 'stopFirst' } }, worldOf([{ id: 1, file: untitledFile(1), editor: inSymbol }]), false);
    expect(sr.structuredContent).toMatchObject({ scene: null, symbol: 'Bola', frame: 1, frameCount: 1, action: null });
  });
});
