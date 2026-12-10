// Camadas Guide e Motion Guide: os comandos Guide e Add Classic Motion Guide. as regras
//.
import { describe, expect, it } from 'vitest';
import { blankKeyframe, createLayer, type Layer, type Timeline } from './document';
import { addMotionGuide, toggleGuide } from './guide';
import { checkLayerTree, layerCounters, singleLayer } from './layers';

const row = (name: string, o: Partial<Layer> = {}): Layer => ({ ...createLayer(1), id: name, name, ...o });
const tl = (...layers: Layer[]): Timeline => ({ name: 'Scene 1', layers });
const show = (t: Timeline) => t.layers.map((l) => `${l.name}${l.layerType === 'guide' ? '+' : l.layerType === 'guided' ? '^' : ''}${l.parentId ? `<${l.parentId}` : ''}`);

describe('toggleGuide: o botão direito > Guide', () => {
  it('comum vira guia sem prender a de baixo; só a linha muda', () => {
    const t = tl(row('A'), row('B'));
    const r = toggleGuide(t, 0)!;
    expect(show(r)).toEqual(['A+', 'B']);
    expect(r.layers[1]).toBe(t.layers[1]);
    expect(checkLayerTree(r.layers)).toBeNull();
  });

  it('guia volta a comum; a guia de movimento solta as guiadas no nível dela', () => {
    expect(show(toggleGuide(tl(row('A', { layerType: 'guide' }), row('B')), 0)!)).toEqual(['A', 'B']);
    const group = tl(row('G', { layerType: 'guide' }), row('A', { layerType: 'guided', parentId: 'G' }), row('B', { layerType: 'guided', parentId: 'G' }));
    const freed = toggleGuide(group, 0)!;
    expect(show(freed)).toEqual(['G', 'A', 'B']);
    expect(checkLayerTree(freed.layers)).toBeNull();
    const inFolder = tl(row('F', { layerType: 'folder', keyframes: [] }), row('G', { layerType: 'guide', parentId: 'F' }), row('A', { layerType: 'guided', parentId: 'G' }));
    expect(show(toggleGuide(inFolder, 1)!)).toEqual(['F', 'G<F', 'A<F']);
  });

  it('null na pasta, máscara, mascarada, guiada e fora da lista', () => {
    const t = tl(
      row('F', { layerType: 'folder', keyframes: [] }),
      row('M', { layerType: 'mask' }),
      row('K', { layerType: 'masked', parentId: 'M' }),
      row('G', { layerType: 'guide' }),
      row('A', { layerType: 'guided', parentId: 'G' }),
    );
    for (const i of [0, 1, 2, 4, 9]) expect(toggleGuide(t, i), String(i)).toBeNull();
  });
});

describe('addMotionGuide: o botão direito > Add Classic Motion Guide', () => {
  it('nome Guide: <nome>, acima, mesmo nível, keyframe vazio do tamanho da camada, contadores e a guia atual', () => {
    const base = row('Layer 1', { keyframes: [blankKeyframe(0, 12)] });
    const t = tl(row('Top'), base);
    const edit = addMotionGuide(t, 1)!;
    const guide = edit.timeline.layers[1]!;
    expect(show(edit.timeline)).toEqual(['Top', `Guide: Layer 1+`, `Layer 1^<${guide.id}`]);
    expect(guide.keyframes).toEqual([blankKeyframe(0, 12)]);
    expect(edit.timeline.layers[2]!.parentId).toBe(guide.id);
    expect(edit.layers).toEqual(singleLayer(1));
    expect(layerCounters(edit.timeline).layers).toBe(layerCounters(t).layers + 1);
    expect(layerCounters(edit.timeline).created).toBe(layerCounters(t).created + 1);
    expect(checkLayerTree(edit.timeline.layers)).toBeNull();
  });

  it('numa camada filha de pasta a guia nasce na pasta; null fora de camada comum', () => {
    const t = tl(row('F', { layerType: 'folder', keyframes: [] }), row('X', { parentId: 'F' }));
    const edit = addMotionGuide(t, 1)!;
    expect(edit.timeline.layers[1]).toMatchObject({ layerType: 'guide', parentId: 'F' });
    expect(edit.timeline.layers[2]).toMatchObject({ layerType: 'guided', parentId: edit.timeline.layers[1]!.id });
    expect(checkLayerTree(edit.timeline.layers)).toBeNull();
    expect(addMotionGuide(t, 0)).toBeNull();
    expect(addMotionGuide(tl(row('G', { layerType: 'guide' })), 0)).toBeNull();
    expect(addMotionGuide(t, 9)).toBeNull();
  });
});
