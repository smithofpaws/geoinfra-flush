import { describe, expect, it } from 'vitest';
import { frameContentAt, keyframeAt, type Doc, type Timeline } from './document';
import { buildFrameScene, type FrameSceneStep } from './frameScenario';
import { INITIAL_ONION_STATE, applyOnionAction, dragOnionMarker, onionMenuCommand, type OnionSkin } from './onion';
import { commitStageSelection, marqueeOnLayers, moveStageSelection, selectAllOnLayers } from './multiLayer';
import { MULTI_FRAME_DISABLED_LABELS, currentKeys, enterMultiFrame, keyFrameId, leaveMultiFrame, multiFrameView, placeKeySelection, rebaseToCursor } from './multiFrame';
import { isMultiFrame, isMultiLayer, mainKeyFrame, stageParts } from './selection';
import { lift, partsAt } from './selection';
import { shapeBounds } from './shape';
import { stageClipboardEnabled } from './stageClipboard';
import { convertEnabled } from './symbol';

/**
 * Três keyframes de um quadrado cada na Layer 1 (1, 2 e 3) e, na Layer 2 (em cima), um keyframe longo 1-3 com um retângulo e outro 4-5.
 * Cursor no quadro 2 (índice 1).
 */
const STEPS: FrameSceneStep[] = [
  ['rect', [10, 100, 60, 150], '#ff0000', null],
  ['keyframe', 2],
  ['rect', [100, 100, 150, 150], '#00ff00', null],
  ['keyframe', 3],
  ['rect', [190, 100, 240, 150], '#0000ff', null],
  ['keyframe', 4],
  ['rect', [280, 100, 330, 150], '#ffff00', null],
  ['keyframe', 5],
  ['rect', [370, 100, 420, 150], '#ff00ff', null],
  ['frame', 1],
  ['layer'],
  ['rect', [10, 200, 60, 250], '#00aa00', null],
  ['keyframe', 4],
  ['rect', [200, 200, 250, 250], '#0000aa', null],
  ['frame', 1],
];
const scene = () => buildFrameScene(STEPS).doc;
const L1 = 1;
const L2 = 0;
const on = (before = 2, after = 2): OnionSkin => ({ mode: 'off', before, after, anchor: null, editMultiple: true });
const view = (doc: Doc, frame: number, onion = on()) => multiFrameView(doc.timelines[0]!, frame, onion);
/** Os começos (1-based) dos keyframes de cada linha, para comparar com o `drawn` do original. */
const starts = (t: Timeline, drawn: readonly (readonly number[])[]) => drawn.map((ids, row) => ids.map((id) => keyframeAt(t.layers[row]!, id)!.start + 1));

describe('multiFrameView', () => {
  it('multiFrameView: null desligado, com âncora e o cursor fora, e o intervalo é onionRange (Onion 2, Onion 5, Step e arraste dos marcadores)', () => {
    const doc = scene();
    const t = doc.timelines[0]!;
    expect(multiFrameView(t, 2, { ...on(), editMultiple: undefined } as unknown as OnionSkin)).toBeNull();
    expect(view(doc, 2)!.range).toEqual({ start: 0, end: 4 });
    // Onion 5 corta no primeiro e no último quadro; Onion 2 é o padrão.
    expect(view(doc, 2, onionMenuCommand(on(), 'Onion 5', 2, 5))!.range).toEqual({ start: 0, end: 4 });
    expect(view(doc, 2, onionMenuCommand(on(), 'Onion 2', 2, 5))!.range).toEqual({ start: 0, end: 4 });
    // Step: o intervalo anda com o cursor.
    expect(view(doc, 3)!.range).toEqual({ start: 1, end: 4 });
    // Arrastar o marcador de fim e o de começo muda só aquela ponta.
    expect(view(doc, 1, dragOnionMarker(on(), 'end', 3, 1, 5))!.range).toEqual({ start: 0, end: 3 });
    expect(view(doc, 3, dragOnionMarker(on(), 'start', 3, 3, 5))!.range).toEqual({ start: 3, end: 4 });
    // Âncora: o intervalo preso não anda; com o cursor fora dele o modo não vale.
    const anchored: OnionSkin = { ...on(), anchor: { start: 0, end: 2 } };
    expect(view(doc, 1, anchored)!.range).toEqual({ start: 0, end: 2 });
    expect(view(doc, 4, anchored)).toBeNull();
  });

  it('o botão alterna editMultiple sem mexer no resto e documento novo volta a desligado', () => {
    const s1 = applyOnionAction(INITIAL_ONION_STATE, { kind: 'editMultiple' }, 0, 5);
    expect(s1.onion.editMultiple).toBe(true);
    const s2 = applyOnionAction(s1, { kind: 'editMultiple' }, 0, 5);
    expect('editMultiple' in s2.onion).toBe(false);
  });
});

describe('drawn', () => {
  it('drawn: começa no intervalo + o atual, keyframe longo uma vez, ordem dos quadros, escondida vazia, travada sem o do primeiro quadro (salvo o atual), tween mostra a partida', () => {
    const doc = scene();
    const t = doc.timelines[0]!;
    // Quadro 3, intervalo 1-5: a Layer 1 tem os 5 keyframes; a Layer 2 o 1-3 (é o atual) e o 4-5.
    const v = view(doc, 2)!;
    expect(starts(t, v.drawn)).toEqual([[1, 4], [1, 2, 3, 4, 5]]);
    // O atual de um keyframe longo entra pelo quadro atual (o mesmo que o seleciona no cursor).
    expect(v.drawn[L2]![0]).toBe(2);
    // Quadro 5: o keyframe 1-3 da Layer 2 cobre o 3 do intervalo (3-5) e não aparece.
    expect(starts(t, view(doc, 4)!.drawn)).toEqual([[4], [3, 4, 5]]);
    // Escondida: nada.
    const hidden = { ...t, layers: t.layers.map((l, i) => (i === L1 ? { ...l, visible: false } : l)) };
    expect(multiFrameView(hidden, 2, on())!.drawn[L1]).toEqual([]);
    // Travada perde o keyframe do primeiro quadro, salvo o do atual.
    const locked1 = { ...t, layers: t.layers.map((l, i) => (i === L1 ? { ...l, locked: true } : l)) };
    expect(starts(locked1, multiFrameView(locked1, 2, on())!.drawn)[L1]).toEqual([2, 3, 4, 5]);
    const locked2 = { ...t, layers: t.layers.map((l, i) => (i === L2 ? { ...l, locked: true } : l)) };
    expect(starts(locked2, multiFrameView(locked2, 2, on())!.drawn)[L2]).toEqual([1, 4]);
    // Tween: o quadro atual no meio de um tween mostra o keyframe de partida (o id é o começo, não o cursor).
    const tween = buildFrameScene([['rect', [10, 100, 60, 150], '#ff0000', null], ['keyframe', 5], ['rect', [400, 100, 450, 150], '#0000ff', null], ['tween', 1], ['frame', 3]]).doc.timelines[0]!;
    const tv = multiFrameView(tween, 2, on())!;
    expect(tv.drawn[0]).toEqual([0, 4]);
  });

  it('keys: camada de cima primeiro e, na camada, do último começo para o primeiro; escondida e travada de fora; inclui o keyframe que começa antes do intervalo', () => {
    const doc = scene();
    const t = doc.timelines[0]!;
    const keys = view(doc, 4)!.keys;
    // Quadro 5 (índice 4), intervalo 3-5: Layer 2 tem o 4-5 e o 1-3 (cobre o 3); Layer 1 tem o 3, 4 e 5.
    expect(keys.map((k) => [k.layer, keyframeAt(t.layers[k.layer]!, k.frame)!.start + 1])).toEqual([[0, 4], [0, 1], [1, 5], [1, 4], [1, 3]]);
    const locked = { ...t, layers: t.layers.map((l, i) => (i === L2 ? { ...l, locked: true } : l)) };
    expect(multiFrameView(locked, 4, on())!.keys.every((k) => k.layer === L1)).toBe(true);
    // Fora do modo: as camadas pegáveis, cada uma com o próprio quadro.
    expect(currentKeys(t, 1)).toEqual([{ layer: 0, frame: 1 }, { layer: 1, frame: 1 }]);
  });

  it('keyFrameId: o cursor quando o keyframe o cobre e ele não é interpolado; senão o começo', () => {
    const doc = scene();
    const l2 = doc.timelines[0]!.layers[L2]!;
    expect(keyFrameId(l2, l2.keyframes[0]!, 1)).toBe(1);
    expect(keyFrameId(l2, l2.keyframes[1]!, 1)).toBe(3);
  });
});

describe('soltar', () => {
  it('commitStageSelection e documentForSave soltam cada parte no próprio keyframe', () => {
    const doc = scene();
    const v = view(doc, 1)!;
    const pick = selectAllOnLayers(doc, 1, v.keys);
    expect(isMultiFrame(pick.selection)).toBe(true);
    const moved = moveStageSelection(doc, pick.selection!, 20, 0);
    const out = commitStageSelection(moved.doc, moved.selection);
    // O quadrado do keyframe 3 da Layer 1 andou 20 px dentro do próprio keyframe; o do keyframe 2 também.
    const left = (d: Doc, frame: number) => shapeBounds(frameContentAt(d, L1, frame)!.shape)!.minX;
    expect(left(out, 2)).toBe(left(doc, 2) + 20);
    expect(left(out, 1)).toBe(left(doc, 1) + 20);
    expect(frameContentAt(out, L1, 1)!.shape.edges.length).toBe(frameContentAt(doc, L1, 1)!.shape.edges.length);
    // Cada keyframe segue com a quantidade de arestas de antes (nada passou de um keyframe para outro).
    for (const f of [0, 1, 2, 3, 4]) expect(frameContentAt(out, L1, f)!.shape.edges.length).toBe(frameContentAt(doc, L1, f)!.shape.edges.length);
  });
});

describe('leave e enter', () => {
  const pickAll = (doc: Doc, frame: number) => selectAllOnLayers(doc, frame, view(doc, frame)!.keys).selection!;

  it('leaveMultiFrame e enterMultiFrame: desligar deixa a parte do quadro atual, ligar devolve as outras; editadas são soltas; conteúdo mudado ou outro quadro não devolve', () => {
    const doc = scene();
    const sel = pickAll(doc, 1);
    const parts = stageParts(sel);
    expect(parts.length).toBeGreaterThan(2);
    const left = leaveMultiFrame(doc, sel);
    expect(left.doc).toBe(doc);
    // Só sobram as partes do quadro atual (Layer 1 e Layer 2 no keyframe do cursor).
    expect(left.selection && stageParts(left.selection).every((p) => p.frame === undefined)).toBe(true);
    expect(left.stash).not.toBeNull();
    const back = enterMultiFrame(doc, left.selection, left.stash, 1);
    expect(stageParts(back).length).toBe(parts.length);
    // Conteúdo mudado ou outro quadro: nada volta.
    const nudged = moveStageSelection(doc, frameOnly(doc), 5, 0);
    const changed = commitStageSelection(nudged.doc, nudged.selection);
    // O keyframe 3 da Layer 1 mudou: a parte dele não volta, as outras sim.
    expect(stageParts(enterMultiFrame(changed, left.selection, left.stash, 1)).length).toBe(parts.length - 1);
    expect(enterMultiFrame(doc, left.selection, left.stash, 2)).toBe(left.selection);
    expect(leaveMultiFrame(doc, null)).toEqual({ doc, selection: null, stash: null });
  });

  it('desligar solta no próprio keyframe a parte de outro keyframe que guarda edição', () => {
    const doc = scene();
    const sel = pickAll(doc, 1);
    const moved = moveStageSelection(doc, sel, 12, 0);
    const left = leaveMultiFrame(moved.doc, moved.selection);
    expect(left.stash).toBeNull();
    expect(left.doc).not.toBe(moved.doc);
    // O quadrado do keyframe 3 da Layer 1 foi fundido já no lugar novo.
    expect(frameContentAt(left.doc, L1, 2)!.shape.edges.length).toBe(frameContentAt(doc, L1, 2)!.shape.edges.length);
  });

  it('placeKeySelection e rebaseToCursor: o keyFrame fica só quando o keyframe não é o do cursor; a saída da edição no lugar volta ao cursor', () => {
    const doc = scene();
    const content = frameContentAt(doc, L1, 2)!;
    const part = partsAt(content.shape, [215, 125], 3, false)!;
    const f = { lifted: lift(content.shape, part), groups: [] };
    const here = placeKeySelection(1, { layer: L1, frame: 1 }, f);
    expect(here.keyFrame).toBeUndefined();
    const other = placeKeySelection(1, { layer: L1, frame: 2 }, f);
    expect(other).toMatchObject({ layer: L1, frame: 1, keyFrame: 2 });
    expect(isMultiLayer(other)).toBe(true);
    expect(mainKeyFrame(other)).toBe(2);
    // A edição no lugar de um grupo de outro keyframe devolve a seleção posta no keyframe (frame = keyFrameId): volta ao cursor.
    const inside = { ...other, frame: 2, keyFrame: undefined };
    delete (inside as { keyFrame?: number }).keyFrame;
    expect(rebaseToCursor(inside, 1)).toMatchObject({ frame: 1, keyFrame: 2 });
    expect(rebaseToCursor(here, 1)).toBe(here);
  });

  it('a tabela de itens desabilitados tem as folhas de Edit, Modify, Arrange, Transform e Align e deixa Clear, Select All e Deselect All', () => {
    for (const label of ['Cut', 'Copy', 'Paste in Center', 'Duplicate', 'Convert to Symbol...', 'Group', 'Break Apart', 'Union', 'Lock', 'Left', 'To Stage']) expect(MULTI_FRAME_DISABLED_LABELS).toContain(label);
    for (const label of ['Clear', 'Select All', 'Deselect All']) expect(MULTI_FRAME_DISABLED_LABELS).not.toContain(label);
  });
});

/** Só a parte da Layer 1 no keyframe 3 (índice 2), pelo retângulo em volta do quadrado dele, com o cursor no quadro 2. */
function frameOnly(doc: Doc) {
  return marqueeOnLayers(doc, 1, { left: 180, top: 90, right: 250, bottom: 160 }, null, [{ layer: L1, frame: 2 }]).selection!;
}

describe('comandos desabilitados com a seleção de vários quadros', () => {
  it('Cut, Copy, Duplicate, Paste e Convert to Symbol ficam desabilitados; Clear e Deselect All continuam', () => {
    const doc = scene();
    const sel = selectAllOnLayers(doc, 1, view(doc, 1)!.keys).selection!;
    const one = selectAllOnLayers(doc, 1).selection!;
    const input = { selection: sel, frame: 1, subselection: false, clipboard: {} as never, pasteTarget: true };
    const enabled = stageClipboardEnabled(input);
    for (const label of ['Cut', 'Copy', 'Duplicate', 'Paste in Center', 'Paste in Place', 'Paste Special...'] as const) expect(enabled.has(label), label).toBe(false);
    for (const label of ['Clear', 'Deselect All'] as const) expect(enabled.has(label), label).toBe(true);
    expect(stageClipboardEnabled({ ...input, selection: one }).has('Cut')).toBe(true);
    expect(convertEnabled(sel, 1)).toBe(false);
    expect(convertEnabled(one, 1)).toBe(true);
  });
});
