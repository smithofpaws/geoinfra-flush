import { describe, expect, it } from 'vitest';
import { stageShownOptions, stageSteps } from './multiFrame';
import { onionPlan, type OnionDraw } from './onion';
import { frameContentAt, keyframeAt, type Doc, type Timeline } from './document';
import { buildFrameScene, type FrameSceneStep } from './frameScenario';
import { INITIAL_ONION_STATE, applyOnionAction, dragOnionMarker, onionMenuCommand, type OnionSkin } from './onion';
import { commitStageSelection, marqueeOnLayers, moveStageSelection, selectAllOnLayers } from './multiLayer';
import { pasteKeyFrame, MULTI_FRAME_KEEPS_TOOLS, settleMultiFrame, currentKeys, enterMultiFrame, keyFrameId, leaveMultiFrame, multiFrameView, placeKeySelection, rebaseToCursor } from './multiFrame';
import { isMultiFrame, isMultiLayer, mainKeyFrame, stageParts } from './selection';
import { lift, partsAt } from './selection';
import { shapeBounds } from './shape';
import { toggleColumn, toggleColumnHeader } from './layers';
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
  it('drawn: começa no intervalo + o atual, keyframe longo uma vez, ordem dos quadros, escondida vazia, tween mostra a partida', () => {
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
    // Tween: o quadro atual no meio de um tween mostra o keyframe de partida (o id é o começo, não o cursor).
    const tween = buildFrameScene([['rect', [10, 100, 60, 150], '#ff0000', null], ['keyframe', 5], ['rect', [400, 100, 450, 150], '#0000ff', null], ['tween', 1], ['frame', 3]]).doc.timelines[0]!;
    const tv = multiFrameView(tween, 2, on())!;
    expect(tv.drawn[0]).toEqual([0, 4]);
  });

  const lock = (t: Timeline, ...rows: number[]): Timeline => ({ ...t, layers: t.layers.map((l, i) => (rows.includes(i) ? { ...l, locked: true } : l)) });

  it('drawn: a camada travada tem só o quadro atual, em qualquer quadro do intervalo, também com o keyframe que começa antes dele e no meio de um tween; sem keyframe no quadro, nada; as outras não mudam', () => {
    const t = scene().timelines[0]!;
    for (const frame of [0, 1, 2, 3, 4]) {
      const free = multiFrameView(t, frame, on())!.drawn;
      for (const row of [L1, L2]) {
        const drawn = multiFrameView(lock(t, row), frame, on())!.drawn;
        expect(drawn[row], `quadro ${frame + 1}, linha ${row}`).toEqual([frame]);
        expect(drawn[1 - row]).toEqual(free[1 - row]);
      }
    }
    // Quadro 5 com Onion 2: o keyframe 1-3 não entra; no quadro 3 o 1-3 é o atual, e no 2 também (começa antes do intervalo 2-3).
    expect(multiFrameView(lock(t, L2), 1, { ...on(0, 1) })!.drawn[L2]).toEqual([1]);
    // Meio de um tween: o quadro atual (o palco desenha o interpolado), não o começo do keyframe.
    const tween = buildFrameScene([['rect', [10, 100, 60, 150], '#ff0000', null], ['keyframe', 5], ['rect', [400, 100, 450, 150], '#0000ff', null], ['tween', 1], ['frame', 3]]).doc.timelines[0]!;
    expect(multiFrameView(lock(tween, 0), 2, on())!.drawn[0]).toEqual([2]);
    // Camada mais curta que o quadro atual: nada.
    const short: Timeline = { ...t, layers: t.layers.map((l, i) => (i === L2 ? { ...l, locked: true, keyframes: [{ ...l.keyframes[0]!, duration: 2 }] } : l)) };
    expect(multiFrameView(short, 3, on(3, 1))!.drawn[L2]).toEqual([]);
    // Máscara escondida pelo cadeado continua sem nada.
    const masked: Timeline = { ...t, layers: t.layers.map((l, i) => (i === 0 ? { ...l, layerType: 'mask', locked: true } : { ...l, layerType: 'masked', parentId: t.layers[0]!.id, locked: true })) };
    expect(multiFrameView(masked, 2, on())!.drawn).toEqual([[], [2]]);
  });

  it('travar e destravar pelo cadeado muda o drawn na hora: igual ao da camada já travada, e destravar devolve o de antes', () => {
    const t = scene().timelines[0]!;
    const before = multiFrameView(t, 2, on())!.drawn;
    const one = toggleColumn(t, L1, 'lock', 'none');
    expect(multiFrameView(one, 2, on())!.drawn).toEqual(multiFrameView(lock(t, L1), 2, on())!.drawn);
    expect(multiFrameView(one, 2, on())!.drawn[L1]).toEqual([2]);
    expect(multiFrameView(toggleColumn(one, L1, 'lock', 'none'), 2, on())!.drawn).toEqual(before);
    const all = toggleColumnHeader(t, 'lock');
    expect(multiFrameView(all, 2, on())!.drawn).toEqual([[2], [2]]);
    expect(multiFrameView(toggleColumnHeader(all, 'lock'), 2, on())!.drawn).toEqual(before);
  });

  it('keys: camada de cima primeiro e, na camada, do último começo para o primeiro; escondida e travada de fora; inclui, no fim, o keyframe que começa antes do intervalo', () => {
    const doc = scene();
    const t = doc.timelines[0]!;
    const keys = view(doc, 4)!.keys;
    // Quadro 5 (índice 4), intervalo 3-5: Layer 2 tem o 4-5 e o 1-3 (cobre o 3); Layer 1 tem o 3, 4 e 5.
    expect(keys.map((k) => [k.layer, keyframeAt(t.layers[k.layer]!, k.frame)!.start + 1])).toEqual([[0, 4], [1, 5], [1, 4], [1, 3], [0, 1]]);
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
});

/** Só a parte da Layer 1 no keyframe 3 (índice 2), pelo retângulo em volta do quadrado dele, com o cursor no quadro 2. */
function frameOnly(doc: Doc) {
  return marqueeOnLayers(doc, 1, { left: 180, top: 90, right: 250, bottom: 160 }, null, [{ layer: L1, frame: 2 }]).selection!;
}

describe('pasteKeyFrame', () => {
  it('devolve o próprio quadro sem o modo', () => {
    const doc = scene();
    expect(pasteKeyFrame(doc.timelines[0]!, 0, 1, null)).toBe(1);
  });
});

describe('comandos do Edit com a seleção de vários quadros', () => {
  it('Cut, Copy, Paste, Duplicate e Convert to Symbol habilitados com a seleção de vários quadros', () => {
    const doc = scene();
    const sel = selectAllOnLayers(doc, 1, view(doc, 1)!.keys).selection!;
    const one = selectAllOnLayers(doc, 1).selection!;
    const input = { selection: sel, frame: 1, subselection: false, clipboard: {} as never, pasteTarget: true };
    const enabled = stageClipboardEnabled(input);
    for (const label of ['Cut', 'Copy', 'Duplicate', 'Paste in Center', 'Paste in Place', 'Paste Special...'] as const) expect(enabled.has(label), label).toBe(true);
    for (const label of ['Clear', 'Deselect All'] as const) expect(enabled.has(label), label).toBe(true);
    expect(stageClipboardEnabled({ ...input, selection: one }).has('Cut')).toBe(true);
    expect(convertEnabled(sel, 1)).toBe(true);
    expect(convertEnabled(one, 1)).toBe(true);
  });
});

describe('comandos e Desfazer com o modo de vários quadros', () => {
  const all = (doc: Doc) => selectAllOnLayers(doc, 1, view(doc, 1)!.keys).selection!;
  it('Selection, Lasso e Free Transform mantêm a seleção de vários quadros', () => {
    expect([...MULTI_FRAME_KEEPS_TOOLS].sort()).toEqual(['freeTransform', 'lasso', 'selection']);
  });
  it('desfazer com o modo desligado guarda as partes dos outros keyframes e ligar as devolve', () => {
    const doc = scene();
    const sel = all(doc);
    const off = settleMultiFrame(doc, sel, null);
    expect(stageParts(off.selection!).length).toBeLessThan(stageParts(sel).length);
    expect(off.stash).not.toBeNull();
    const back = enterMultiFrame(off.doc, off.selection, off.stash, 1)!;
    expect(stageParts(back)).toHaveLength(stageParts(sel).length);
  });
  it('modo ligado ou seleção de um quadro só: os mesmos objetos', () => {
    const doc = scene();
    const sel = all(doc);
    const on1 = settleMultiFrame(doc, sel, view(doc, 1));
    expect(on1.doc).toBe(doc);
    expect(on1.selection).toBe(sel);
    const one = selectAllOnLayers(doc, 1).selection!;
    const off = settleMultiFrame(doc, one, null);
    expect(off.doc).toBe(doc);
    expect(off.selection).toBe(one);
  });
});

describe('a vista de vários quadros: o que se pinta', () => {
  const five: FrameSceneStep[] = [['rect', [10, 10, 60, 60], '#ff0000', null], ['keyframe', 2], ['keyframe', 3], ['frame', 1]];
  const stack = (extra: FrameSceneStep[] = []) => buildFrameScene([...five, ...extra]).doc.timelines[0]!;

  it('drawn: a camada acima de uma máscara escondida pelo cadeado tem só o quadro atual, também em pasta e em outro grupo; travar e destravar muda na hora', () => {
    const t = stack();
    const base = t.layers[0]!;
    const of = (over: Partial<typeof base>, i: number) => ({ ...base, id: `l${i}`, ...over });
    const masked: Timeline = {
      ...t,
      layers: [
        of({ layerType: 'folder', id: 'F', keyframes: [] }, 0),
        of({ parentId: 'F' }, 1),
        of({ layerType: 'mask', id: 'N' }, 2),
        of({ layerType: 'masked', parentId: 'N' }, 3),
        of({ layerType: 'mask', id: 'M', locked: true }, 4),
        of({ layerType: 'masked', parentId: 'M', locked: true }, 5),
        of({}, 6),
      ],
    };
    const drawn = (x: Timeline) => multiFrameView(x, 0, on(5, 5))!.drawn;
    expect([1, 2, 3, 6].map((i) => drawn(masked)[i])).toEqual([[0], [0], [0], [0, 1, 2]]);
    const open = toggleColumn(masked, 4, 'lock', 'none');
    expect([1, 3].map((i) => drawn(open)[i])).toEqual([[0, 1, 2], [0, 1, 2]]);
    expect(drawn(toggleColumn(open, 4, 'lock', 'none'))).toEqual(drawn(masked));
  });

  it('drawn: o keyframe de um tween que começa antes do intervalo não aparece, nem com o cursor dentro dele; o sem tween aparece', () => {
    const t = stack([['keyframe', 8], ['frame', 1]]);
    const layer = t.layers[0]!;
    const tweened: Timeline = { ...t, layers: [{ ...layer, keyframes: layer.keyframes.map((k) => (k.start === 2 ? { ...k, tween: 'shape' as const } : k)) }] };
    // Cursor no quadro de índice 4, intervalo 3-5: o keyframe de 2 (com tween) começa antes; o de 1, sem tween, só cobriria.
    expect(multiFrameView(tweened, 4, on(1, 1))!.drawn[0]).toEqual([]);
    expect(multiFrameView(t, 4, on(1, 1))!.drawn[0]).toEqual([4]);
    expect(multiFrameView(tweened, 4, on(1, 1))!.at.get(0)).toBe(3);
    // Keyframe vazio com tween: nada quebra e nada é pintado.
    const empty: Timeline = { ...tweened, layers: [{ ...tweened.layers[0]!, keyframes: tweened.layers[0]!.keyframes.map((k) => ({ ...k, shape: { edges: [] }, elements: [] })) }] };
    const skin: OnionSkin = { mode: 'fill', before: 1, after: 1, anchor: null, editMultiple: true };
    const view0 = multiFrameView(empty, 4, skin);
    expect(onionPlan(empty, 4, skin, undefined, view0!.drawn)[0]!.below.every((d) => !('shape' in d.content) || d.content.shape.edges.length === 0)).toBe(true);
  });

  it('keys: o que está desenhado vem antes do que não está, em todas as camadas; o não desenhado continua ao alcance', () => {
    const t = stack();
    const base = t.layers[0]!;
    // A de cima de uma máscara escondida pelo cadeado desenha só o keyframe do cursor.
    const masked: Timeline = {
      ...t,
      layers: [base, { ...base, id: 'M', layerType: 'mask', locked: true }],
    };
    const view = multiFrameView(masked, 1, on())!;
    expect(view.drawn[0]).toEqual([1]);
    expect(view.keys).toEqual([{ layer: 0, frame: 1 }, { layer: 0, frame: 2 }, { layer: 0, frame: 0 }]);
    // O tween que começa antes do intervalo não se desenha: a camada de baixo passa à frente dele.
    const long = stack([['keyframe', 8], ['frame', 1]]).layers[0]!;
    const tweened = { ...long, keyframes: long.keyframes.map((k) => (k.start === 2 ? { ...k, tween: 'shape' as const } : k)) };
    const two: Timeline = { ...t, layers: [tweened, { ...long, id: 'under' }] };
    expect(multiFrameView(two, 4, on(1, 1))!.keys).toEqual([{ layer: 1, frame: 4 }, { layer: 0, frame: 2 }]);
  });

  it('stageSteps: sem a vista, antes, atual e depois; com ela, keyframes e quadros do onion na ordem dos quadros', () => {
    const ghost = (frame: number) => ({ frame }) as OnionDraw;
    const plan = [{ below: [ghost(1)], above: [ghost(3)] }];
    const label = (frame: number, view: Parameters<typeof stageSteps>[3], p = plan) =>
      stageSteps(0, frame, p, view).map((s) => (s.kind === 'layer' ? `k${s.at}` : `g${s.draw.frame}`));
    expect(label(2, null)).toEqual(['g1', 'k2', 'g3']);
    expect(label(2, null, [{ ...plan[0]!, replacesCurrent: true } as (typeof plan)[0]])).toEqual(['g1', 'g3']);
    const view = { frame: 2, at: new Map(), range: { start: 0, end: 4 }, drawn: [[0, 3, 4]], keys: [] };
    expect(label(2, view)).toEqual(['k0', 'g1', 'k3', 'g3', 'k4']);
  });

  it('stageShownOptions: com a vista, o quadro e o intervalo dela; sem, o do plano do onion', () => {
    const view = multiFrameView(stack(), 1, on(1, 1))!;
    expect(stageShownOptions(null, view)).toEqual({ at: view.at, range: view.range });
    expect(stageShownOptions([{ below: [], above: [], currentAt: 3 }], null)).toEqual({ at: new Map([[0, 3]]) });
    expect(stageShownOptions(null, null)).toEqual({});
  });
});
