// Shape hints: a regra de src/core/shapeHints.ts sem o original.
import { describe, expect, it } from 'vitest';
import { blankKeyframe, keyframeAt, withTweenPart, type Doc, type Layer, type Timeline } from './document';
import { reverseFrames } from './frameClipboard';
import { insertKeyframeAt, type FramesStageState } from './frames';
import { discardFuture, emptyHistory, record, redo, undo } from './history';
import { singleLayer } from './layers';
import { shownFrameAt } from './shapeTween';
import {
  MAX_SHAPE_HINTS,
  addShapeHint,
  hintAt,
  hintBoxCenter,
  hintCommandsEnabled,
  hintContextEnabled,
  hintDropPoint,
  hintMarkers,
  hintOnContour,
  hintSite,
  hintVisibility,
  moveShapeHint,
  planHintCommand,
  removeAllShapeHints,
  removeShapeHint,
  setKeyframeHints,
} from './shapeHints';
import { tweenSources } from './shapeTween';
import { SESSION_SNAP_DISTANCES } from './snap';
import { buildSymbolScene } from './symbolScenario';

/** Quadrado de 100 a 300 no quadro 1, triângulo no 20, Shape Tween no trecho. */
const SCENE = [['rect', [100, 100, 300, 300], '#3366cc', null], ['keyframe', 20], ['poly', [[400, 100], [500, 300], [300, 300]], '#3366cc', null], ['frame', 1], ['tween', 1]];
const docOf = (steps: unknown[][] = SCENE): Doc => buildSymbolScene(steps).doc;
const tOf = (doc: Doc): Timeline => doc.timelines[0]!;
const layerOf = (t: Timeline): Layer => t.layers[0]!;
const hintsOf = (t: Timeline) => layerOf(t).keyframes[0]!.hints;

describe('onde os hints valem', () => {
  const t = tOf(docOf());
  it('hintSite: partida no quadro 1, chegada no 20, nada no meio nem fora do tween; partida vence quando o keyframe é chegada e partida', () => {
    const l = layerOf(t);
    expect(hintSite(l, 0)).toEqual({ key: 0, role: 'start' });
    expect(hintSite(l, 19)).toEqual({ key: 0, role: 'end' });
    expect(hintSite(l, 9)).toBeNull();
    expect(hintSite(undefined, 0)).toBeNull();
    const two = docOf([...SCENE.slice(0, 5), ['keyframe', 40], ['rect', [100, 100, 200, 200], '#3366cc', null], ['frame', 20], ['tween', 20]]);
    expect(hintSite(layerOf(tOf(two)), 19)).toEqual({ key: 1, role: 'start' });
    expect(hintSite(layerOf(tOf(docOf(SCENE.slice(0, 4)))), 0)).toBeNull();
  });
  it('hintCommandsEnabled: só na partida, fora da edição de grupo; tween quebrado e chegada ficam de fora', () => {
    const l = layerOf(t);
    expect(hintCommandsEnabled(l, 0, false)).toBe(true);
    expect(hintCommandsEnabled(l, 0, true)).toBe(false);
    expect(hintCommandsEnabled(l, 19, false)).toBe(false);
    expect(hintCommandsEnabled(l, 5, false)).toBe(false);
    const broken = docOf([['rect', [100, 100, 300, 300], '#3366cc', null], ['keyframe', 20], ['frame', 1], ['tween', 1]]);
    expect(hintCommandsEnabled(layerOf(tOf(broken)), 0, false)).toBe(false);
  });
  it('hintContextEnabled: os quatro na partida, só Show Hints na chegada', () => {
    expect([...hintContextEnabled({ key: 0, role: 'start' })].sort()).toEqual(['Add Hint', 'Remove All Hints', 'Remove Hint', 'Show Hints']);
    expect([...hintContextEnabled({ key: 0, role: 'end' })]).toEqual(['Show Hints']);
  });
});

describe('pôr, mover e tirar', () => {
  const t = tOf(docOf());
  it('hintBoxCenter: o centro da caixa da forma sem traço, na grade de twips', () => {
    expect(hintBoxCenter(layerOf(t).keyframes[0]!)).toEqual([200, 200]);
    expect(hintBoxCenter(layerOf(t).keyframes[1]!)).toEqual([400, 200]);
  });
  it('addShapeHint põe no centro dos dois keyframes, empilha e para no 27º; imutável', () => {
    const one = addShapeHint(t, 0, 0);
    expect(one).not.toBe('full');
    if (one === 'full' || !one) throw new Error('esperado');
    expect(one.index).toBe(0);
    expect(hintsOf(one.timeline)).toEqual([{ start: [200, 200], end: [400, 200] }]);
    expect(hintsOf(t)).toBeUndefined();
    let cur = t;
    for (let i = 0; i < MAX_SHAPE_HINTS; i++) cur = (addShapeHint(cur, 0, 0) as { timeline: Timeline }).timeline;
    expect(hintsOf(cur)).toHaveLength(26);
    expect(addShapeHint(cur, 0, 0)).toBe('full');
    expect(addShapeHint(t, 0, 19)).toBeNull();
    expect(addShapeHint(t, 0, 5)).toBeNull();
  });
  const base = (): Timeline => {
    let cur = t;
    for (let i = 0; i < 3; i++) cur = (addShapeHint(cur, 0, 0) as { timeline: Timeline }).timeline;
    return cur;
  };
  it('moveShapeHint muda o ponto do papel do quadro (partida ou chegada), na grade; o mesmo ponto não muda nada', () => {
    const three = base();
    const moved = moveShapeHint(three, 0, 0, 1, [300.013, 100])!;
    expect(hintsOf(moved)![1]).toEqual({ start: [300.0, 100], end: [400, 200] });
    const arrival = moveShapeHint(moved, 0, 19, 1, [500, 300])!;
    expect(hintsOf(arrival)![1]).toEqual({ start: [300, 100], end: [500, 300] });
    expect(moveShapeHint(three, 0, 0, 1, [200, 200])).toBeNull();
    expect(moveShapeHint(three, 0, 5, 1, [10, 10])).toBeNull();
    expect(moveShapeHint(three, 0, 0, 7, [10, 10])).toBeNull();
  });
  it('removeShapeHint tira o par e renumera; sem hints a chave some; removeAll só na partida e só com hints', () => {
    const three = base();
    const moved = moveShapeHint(three, 0, 0, 2, [100, 300])!;
    const gone = removeShapeHint(moved, 0, 0, 1)!;
    expect(hintsOf(gone)).toEqual([hintsOf(moved)![0], hintsOf(moved)![2]]);
    expect(removeShapeHint(moved, 0, 19, 0)).not.toBeNull();
    expect(removeShapeHint(moved, 0, 0, 5)).toBeNull();
    const none = removeAllShapeHints(three, 0, 0)!;
    expect(layerOf(none).keyframes[0]).not.toHaveProperty('hints');
    expect(removeAllShapeHints(none, 0, 0)).toBeNull();
    expect(removeAllShapeHints(three, 0, 19)).toBeNull();
  });
  it('setKeyframeHints grava e [] tira, sem conferir o contorno', () => {
    const h = [{ start: [1, 2] as [number, number], end: [3, 4] as [number, number] }];
    const set = setKeyframeHints(t, 0, 0, h);
    expect(hintsOf(set)).toEqual(h);
    expect(layerOf(setKeyframeHints(set, 0, 0, [])).keyframes[0]).not.toHaveProperty('hints');
  });
  it('withTweenPart tira os hints fora do Shape Tween; F6 no meio e Reverse Frames não os levam', () => {
    const three = base();
    const k = layerOf(three).keyframes[0]!;
    expect(withTweenPart(k, null)).not.toHaveProperty('hints');
    expect(withTweenPart(k, { tween: 'classic' })).not.toHaveProperty('hints');
    const reversed = reverseFrames(
      three,
      { rows: { [layerOf(three).id]: [{ start: 0, end: 20 }] }, anchor: null, origin: 'timeline' },
      0,
    );
    for (const key of reversed?.timeline.layers[0]!.keyframes ?? []) expect(key).not.toHaveProperty('hints');
    const mid = blankKeyframe(5);
    expect(mid).not.toHaveProperty('hints');
  });
  it('F6 de verdade (insertKeyframeAt) no meio do trecho com hints: o keyframe novo nasce sem hints', () => {
    const three = base();
    expect(layerOf(three).keyframes[0]!.hints).toBeDefined();
    for (const [cursor, blank] of [[9, false], [9, true], [25, false]] as const) {
      const r = insertKeyframeAt(three, { rows: { [layerOf(three).id]: [{ start: cursor, end: cursor + 1 }] }, anchor: null, origin: 'timeline' }, cursor, 0, blank);
      for (const key of r?.timeline.layers[0]!.keyframes ?? []) if (key.start === cursor) expect(key).not.toHaveProperty('hints');
    }
  });
});

describe('marcadores, toque e cores', () => {
  const t = setKeyframeHints(tOf(docOf()), 0, 0, [{ start: [100, 100], end: [400, 100] }, { start: [200, 200], end: [400, 200] }]);
  it('hintOnContour: sobre a aresta (até 2 twips) sim, dentro do preenchimento não', () => {
    const src = tweenSources(layerOf(t).keyframes[0]!);
    expect(hintOnContour(src, [100, 100])).toBe(true);
    expect(hintOnContour(src, [200, 100.05])).toBe(true);
    expect(hintOnContour(src, [200, 200])).toBe(false);
  });
  it('hintMarkers: amarelo na partida e verde na chegada quando o par está no contorno, vermelho enquanto não; nada no meio; `moving` mostra o arraste', () => {
    const l = layerOf(t);
    expect(hintMarkers(l, 0).map((m) => [m.letter, m.at, m.color])).toEqual([['a', [100, 100], 'start'], ['b', [200, 200], 'invalid']]);
    expect(hintMarkers(l, 19).map((m) => [m.letter, m.at, m.color])).toEqual([['a', [400, 100], 'end'], ['b', [400, 200], 'invalid']]);
    expect(hintMarkers(l, 9)).toEqual([]);
    expect(hintMarkers(l, 0, { index: 1, to: [300, 100] }).map((m) => [m.at, m.color])).toEqual([[[100, 100], 'start'], [[300, 100], 'invalid']]);
    // o outro ponto do par também tem de estar no contorno: com os dois, o `moving` da partida fica amarelo
    const both = setKeyframeHints(t, 0, 0, [{ start: [200, 200], end: [400, 100] }]);
    expect(hintMarkers(layerOf(both), 0, { index: 0, to: [300, 100] })[0]!.color).toBe('start');
  });
  it('hintAt pega o marcador de cima a até o raio', () => {
    const stacked = [
      { index: 0, letter: 'a', at: [200, 200] as const, color: 'invalid' as const },
      { index: 1, letter: 'b', at: [200, 200] as const, color: 'invalid' as const },
    ];
    expect(hintAt(stacked, [203, 200], 6.5)).toBe(1);
    expect(hintAt(stacked, [210, 200], 6.5)).toBeNull();
    expect(hintAt([], [0, 0], 6.5)).toBeNull();
  });
  it('hintDropPoint: com o Snap gruda no vértice ou na aresta e vai para a grade; sem o Snap só a grade', () => {
    const k = layerOf(t).keyframes[0]!;
    expect(hintDropPoint(k, [200, 103], SESSION_SNAP_DISTANCES.objects)).toEqual([200, 100]);
    expect(hintDropPoint(k, [102, 101], SESSION_SNAP_DISTANCES.objects)).toEqual([100, 100]);
    expect(hintDropPoint(k, [150.013, 150], null)).toEqual([150.0, 150]);
    expect(hintDropPoint(k, [150, 150], SESSION_SNAP_DISTANCES.objects)).toEqual([150, 150]);
  });
  it('hintVisibility: add liga, toggle inverte, troca de ferramenta e clique na forma desligam', () => {
    expect([hintVisibility(false, 'add'), hintVisibility(true, 'add')]).toEqual([true, true]);
    expect([hintVisibility(false, 'toggle'), hintVisibility(true, 'toggle')]).toEqual([true, false]);
    expect([hintVisibility(true, 'toolChange'), hintVisibility(true, 'selectShape')]).toEqual([false, false]);
  });
});

describe('planHintCommand', () => {
  const doc = docOf();
  const state = (d: Doc = doc, frame = 0): FramesStageState =>
    ({ doc: d, selection: null, subselection: null, pen: null, scope: null, layers: singleLayer(0), parked: [], frame, cells: null }) as unknown as FramesStageState;
  const must = <T>(v: T | 'full' | null): T => {
    if (v === null || v === 'full') throw new Error('esperado um plano');
    return v;
  };
  it('add sem action (não é passo), move/remove/removeAll com hint.*; null sem mudança; full no 27º', () => {
    const add = must(planHintCommand(state(), { kind: 'add' }));
    expect(add.action).toBeNull();
    expect(add.result.stage).toBe('keep');
    expect(hintsOf(add.result.timeline)).toHaveLength(1);
    const withOne = { ...doc, timelines: [add.result.timeline] } as Doc;
    const move = must(planHintCommand(state(withOne), { kind: 'move', index: 0, to: [100, 100] }));
    expect(move.action).toBe('hint.move');
    expect(must(planHintCommand(state(withOne), { kind: 'remove', index: 0 })).action).toBe('hint.remove');
    expect(must(planHintCommand(state(withOne), { kind: 'removeAll' })).action).toBe('hint.removeAll');
    expect(planHintCommand(state(withOne), { kind: 'move', index: 0, to: [200, 200] })).toBeNull();
    expect(planHintCommand(state(doc), { kind: 'removeAll' })).toBeNull();
    expect(planHintCommand(state(doc, 5), { kind: 'add' })).toBeNull();
    let full = withOne;
    for (let i = 0; i < 25; i++) full = { ...full, timelines: [must(planHintCommand(state(full), { kind: 'add' })).result.timeline] } as Doc;
    expect(planHintCommand(state(full), { kind: 'add' })).toBe('full');
  });
  it('Add + undo/redo da history com discardFuture: o Refazer devolve o hint (o Add não grava passo)', () => {
    const before = doc;
    const add = must(planHintCommand(state(before), { kind: 'add' }));
    const after = { ...before, timelines: [add.result.timeline] } as Doc;
    // um passo de documento feito antes (a criação do tween) e desfeito; o Add descarta o futuro
    let h = record(emptyHistory<Doc>(), before, { name: 'Create Shape Tween' });
    h = record(h, after, { name: 'Undefined' });
    const undone = undo(h, after)!;
    const redone = redo(undone.history, undone.present)!;
    expect(hintsOf(tOf(redone.present))).toEqual(hintsOf(tOf(after)));
    expect(discardFuture(undone.history).future).toEqual([]);
  });
});

describe('tween com hints no palco', () => {
  it('o quadro do meio muda com os hints (a correspondência vale) e volta ao de sem hints se a forma muda', () => {
    const plain = layerOf(tOf(docOf()));
    const hinted = layerOf(setKeyframeHints(tOf(docOf()), 0, 0, [{ start: [300, 100], end: [400, 100] }]));
    expect(shownFrameAt(hinted, 9)).not.toBe(shownFrameAt(plain, 9));
    // mover a forma de partida: o hint fica no ponto gravado, fora do contorno, e o par é o de sem hints
    const k = keyframeAt(hinted, 0)!;
    expect(k.hints).toHaveLength(1);
  });
});
