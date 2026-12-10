import { describe, expect, it } from 'vitest';
import { createDocument, createLayer, type Doc, type GroupElement, type Keyframe, type SymbolItem } from './document';
import { emptyShape, rectangleShape } from './shape';
import { resolveInstances, hitOnlyContent } from './symbol';

const box = () => rectangleShape({ left: 0, top: 0, right: 40, bottom: 30 }, { color: '#ffffff' }, null);
const key = (start: number, duration: number, drawn: boolean): Keyframe => ({ start, duration, tween: 'none', shape: drawn ? box() : emptyShape(), elements: [] });

function button(frames: [boolean, boolean, boolean, boolean]): SymbolItem {
  const layer = { ...createLayer(0), keyframes: frames.map((d, i) => key(i, 1, d)) };
  return { id: 'sym-1', name: 'B', symbolType: 'button', timeline: { name: 'B', layers: [layer], counters: { layers: 1, folders: 0, created: 1 } } } as unknown as SymbolItem;
}

function docWith(item: SymbolItem): Doc {
  const d = createDocument('t');
  const instance: GroupElement = { kind: 'group', shape: emptyShape(), elements: [], instance: { symbolId: item.id, type: 'button' } };
  const layer = { ...d.timelines[0]!.layers[0]!, keyframes: [{ ...d.timelines[0]!.layers[0]!.keyframes[0]!, elements: [instance] }] };
  return { ...d, library: [item], timelines: [{ ...d.timelines[0]!, layers: [layer] }] };
}

const placed = (d: Doc): GroupElement => resolveInstances(d).timelines[0]!.layers[0]!.keyframes[0]!.elements[0]!;

describe('botão invisível (só o Hit desenha)', () => {
  it('a instância guarda o Hit para o palco mostrar em ciano', () => {
    const e = placed(docWith(button([false, false, false, true])));
    expect(e.hitOnly?.shape.edges.length).toBeGreaterThan(0);
  });
  it('com desenho em Up, Over ou Down não é invisível', () => {
    for (const f of [[true, false, false, true], [false, true, false, true], [false, false, true, true]] as const) expect(placed(docWith(button([...f]))).hitOnly).toBeUndefined();
  });
  it('sem Hit nem desenho nenhum, nada; Graphic não conta', () => {
    expect(hitOnlyContent(button([false, false, false, false]))).toBeNull();
    expect(hitOnlyContent({ ...button([false, false, false, true]), symbolType: 'graphic' })).toBeNull();
  });
  it('resolver de novo devolve o mesmo objeto', () => {
    const once = resolveInstances(docWith(button([false, false, false, true])));
    expect(resolveInstances(once)).toBe(once);
  });
});
