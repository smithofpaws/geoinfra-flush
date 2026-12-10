import { describe, expect, it } from 'vitest';
import { frameContentAt, keyframeAt, type Doc, type FrameElement, type InstanceRef } from './document';
import { groupsOnly, placeFrameSelection } from './group';
import { applyInstanceChange, changeInstanceRef, instanceStepAction, loopingView, parseFirstFrame, type InstanceChange } from './instanceProps';
import { loopingSceneOf } from './loopingScenario';
import { STEP_ACTIONS } from './historyPanel';
import type { PlacedSelection } from './selection';

const COLORS = ['#ff0000', '#ff8000', '#e0e000'];
const base = (instance: Record<string, unknown> = {}): Doc =>
  loopingSceneOf({
    colors: COLORS,
    keyframes: [{ start: 1, duration: 6, elements: [{ type: 'instance', raw: '100 100 52 40 1 0 0 1 100 100', symbol: 'Num', symbolType: 'graphic', itemType: 'graphic', ...instance }] }],
    symbols: [{ name: 'Num', itemType: 'graphic', layers: [{ name: 'Layer 1', keyframes: [0, 1, 2].map((k) => ({ start: k + 1, duration: 1, elements: [{ type: 'shape', raw: `${18 * k} 0 16 40 1 0 0 1 8 20` }] })) }] }],
  });
const select = (doc: Doc): PlacedSelection => placeFrameSelection({ layer: 0, frame: 0 }, groupsOnly(frameContentAt(doc, 0, 0)!.shape, [0]));
const refOf = (doc: Doc): InstanceRef => keyframeAt(doc.timelines[0]!.layers[0]!, 0)!.elements[0]!.instance!;
const ref = (over: Partial<InstanceRef> = {}): InstanceRef => ({ symbolId: 's', type: 'graphic', ...over });

describe('instanceProps: o First', () => {
  it('parseFirstFrame', () => {
    const cases: [string, number][] = [
      ['15', 15], ['100000', 100000], ['2.3', 2], ['2.5', 3], ['2.7', 3], ['3.5', 4], ['4.49', 4], ['4.51', 5], ['1.5', 2],
      ['0', 1], ['-2', 1], ['0.4', 1], ['abc', 1], ['', 1], ['2,5', 3], ['  7 ', 7], ['99999999999', 2147483647],
    ];
    for (const [text, first] of cases) expect(parseFirstFrame(text), text).toBe(first);
  });
});

describe('instanceProps: changeInstanceRef', () => {
  it('changeInstanceRef: tipo tira o loop e mantém First e Tracking; mesmo valor devolve o mesmo objeto', () => {
    const g = ref({ loop: 'playOnce', firstFrame: 4, tracking: 'menuItem' });
    const mc = changeInstanceRef(g, { kind: 'type', type: 'movieClip' });
    expect(mc).toEqual({ symbolId: 's', type: 'movieClip', firstFrame: 4, tracking: 'menuItem' });
    expect('loop' in mc).toBe(false);
    // Volta a Graphic: o Options volta a Loop, o First fica.
    expect(changeInstanceRef(mc, { kind: 'type', type: 'graphic' })).toEqual({ symbolId: 's', type: 'graphic', firstFrame: 4, tracking: 'menuItem' });
    expect(changeInstanceRef(g, { kind: 'type', type: 'graphic' })).toBe(g);
    // Options e First só no Graphic; Tracking só no Button.
    expect(changeInstanceRef(mc, { kind: 'loop', mode: 'singleFrame' })).toBe(mc);
    expect(changeInstanceRef(mc, { kind: 'firstFrame', first: 9 })).toBe(mc);
    expect(changeInstanceRef(g, { kind: 'tracking', tracking: 'button' })).toBe(g);
    const btn = ref({ type: 'button' });
    expect(changeInstanceRef(btn, { kind: 'tracking', tracking: 'menuItem' })).toEqual({ symbolId: 's', type: 'button', tracking: 'menuItem' });
    expect(changeInstanceRef(btn, { kind: 'tracking', tracking: 'button' })).toBe(btn);
    // Options: o padrão tira a chave e o mesmo valor devolve o mesmo objeto.
    const once = changeInstanceRef(ref(), { kind: 'loop', mode: 'playOnce' });
    expect(once).toEqual({ symbolId: 's', type: 'graphic', loop: 'playOnce' });
    expect(changeInstanceRef(once, { kind: 'loop', mode: 'playOnce' })).toBe(once);
    expect(changeInstanceRef(once, { kind: 'loop', mode: 'loop' })).toEqual(ref());
    expect('loop' in changeInstanceRef(once, { kind: 'loop', mode: 'loop' })).toBe(false);
    // First: First 1 é o padrão (sem a chave); o mesmo número devolve o mesmo objeto; sem limite pelo símbolo.
    const f3 = changeInstanceRef(ref(), { kind: 'firstFrame', first: 3 });
    expect(f3.firstFrame).toBe(2);
    expect(changeInstanceRef(f3, { kind: 'firstFrame', first: 3 })).toBe(f3);
    expect('firstFrame' in changeInstanceRef(f3, { kind: 'firstFrame', first: 1 })).toBe(false);
    expect(changeInstanceRef(ref(), { kind: 'firstFrame', first: 1 })).toEqual(ref());
    expect(changeInstanceRef(ref(), { kind: 'firstFrame', first: 100000 }).firstFrame).toBe(99999);
    expect(changeInstanceRef(ref(), { kind: 'firstFrame', first: 2147483647 }).firstFrame).toBe(2147483646);
    // O Color Effect fica.
    const fx = ref({ colorEffect: { style: 'brightness', brightness: 20 } });
    expect(changeInstanceRef(fx, { kind: 'type', type: 'button' }).colorEffect).toEqual({ style: 'brightness', brightness: 20 });
    // Não muta.
    expect(g).toEqual({ symbolId: 's', type: 'graphic', loop: 'playOnce', firstFrame: 4, tracking: 'menuItem' });
  });

  it('applyInstanceChange: só instância sozinha, null sem mudança, não muta', () => {
    const doc = base();
    const sel = select(doc);
    const before = JSON.stringify(doc);
    const next = applyInstanceChange(doc, sel, { kind: 'firstFrame', first: 3 })!;
    expect(refOf(next).firstFrame).toBe(2);
    expect(JSON.stringify(doc)).toBe(before);
    // O conteúdo, a matriz e o índice não mudam: a seleção continua valendo.
    const e = (d: Doc): FrameElement => frameContentAt(d, 0, 0)!.elements[0]!;
    expect(e(next).shape).toBe(e(doc).shape);
    expect(e(next).matrix).toBe(e(doc).matrix);
    expect(frameContentAt(next, 0, 0)!.elements).toHaveLength(1);
    // O mesmo valor: sem mudança e sem passo.
    expect(applyInstanceChange(doc, sel, { kind: 'firstFrame', first: 1 })).toBeNull();
    expect(applyInstanceChange(doc, sel, { kind: 'loop', mode: 'loop' })).toBeNull();
    expect(applyInstanceChange(doc, sel, { kind: 'tracking', tracking: 'menuItem' })).toBeNull();
    expect(applyInstanceChange(doc, sel, { kind: 'type', type: 'graphic' })).toBeNull();
    // Sem seleção de instância sozinha.
    const nothing: PlacedSelection = { ...sel, groups: [] };
    expect(applyInstanceChange(doc, nothing, { kind: 'type', type: 'button' })).toBeNull();
    const twice = { ...sel, groups: [0, 1] };
    expect(applyInstanceChange(doc, twice, { kind: 'type', type: 'button' })).toBeNull();
    // Troca de tipo: um passo e o tipo muda.
    expect(refOf(applyInstanceChange(doc, sel, { kind: 'type', type: 'button' })!).type).toBe('button');
  });

  it('instanceStepAction e loopingView', () => {
    const changes: [InstanceChange, string][] = [
      [{ kind: 'type', type: 'button' }, 'instance.type'],
      [{ kind: 'loop', mode: 'playOnce' }, 'instance.loop'],
      [{ kind: 'firstFrame', first: 2 }, 'instance.firstFrame'],
      [{ kind: 'tracking', tracking: 'menuItem' }, 'instance.tracking'],
    ];
    for (const [change, action] of changes) {
      expect(instanceStepAction(change)).toBe(action);
      expect(STEP_ACTIONS[instanceStepAction(change)]).toBe('Instance Property');
    }
    expect(loopingView(ref({ loop: 'singleFrame', firstFrame: 4 }))).toEqual({ mode: 'singleFrame', first: 5 });
    expect(loopingView(ref())).toEqual({ mode: 'loop', first: 1 });
    expect(loopingView(ref({ type: 'button' }))).toBeNull();
    expect(loopingView(ref({ type: 'movieClip' }))).toBeNull();
  });
});
