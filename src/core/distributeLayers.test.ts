// Distribute to Layers: partes ligadas da forma solta, camadas novas (nome, ordem, nível, quadros), o que fica na origem, a seleção e as células
// depois e a habilitação. aqui, documentos montados à mão.

import { groupsOnly } from './group';
import { placeStageSelection } from './selection';
import { describe, expect, it } from 'vitest';
import { OUTLINE_COLORS, blankKeyframe, createDocument, createLayer, frameContentAt, timelineFrameCount, type Doc, type FrameElement, type Keyframe, type Layer } from './document';
import { distributeEnabled, distributeToLayers, looseParts, planDistributeToLayers } from './distributeLayers';
import type { FramesStageState } from './frames';
import { placeFrameSelection, selectAllContent, hasShapeParts } from './group';
import { layerCounters, singleLayer } from './layers';
import { stageParts, type PlacedSelection } from './selection';
import { sampleField, sampleRun } from './text/fixtures';
import { lineShape, mergeShapes, rectangleShape, emptyShape, type Shape } from './shape';

const FILL = { kind: 'solid' as const, color: '#ff0000' };
const STROKE = { color: '#000000', thickness: 1 };
const rect = (l: number, t: number, r: number, b: number, stroke: boolean = true): Shape => rectangleShape({ left: l, top: t, right: r, bottom: b }, FILL, stroke ? (STROKE as never) : null);
const group = (shape: Shape, extra: Partial<FrameElement> = {}): FrameElement => ({ kind: 'group', shape, elements: [], ...extra });
const instance = (symbolId: string, shape: Shape): FrameElement => group(shape, { instance: { symbolId, type: 'graphic' } });
const key = (start: number, duration: number, shape: Shape = emptyShape(), elements: FrameElement[] = []): Keyframe => ({ ...blankKeyframe(start, duration), shape, elements });
const layerOf = (name: string, keyframes: Keyframe[], extra: Partial<Layer> = {}): Layer => ({ ...createLayer(1), id: name, name, keyframes, ...extra });

const docOf = (layers: Layer[], extra: Partial<Doc> = {}): Doc => ({ ...createDocument(), timelines: [{ name: 'Scene 1', layers }], ...extra });

/** O estado com Ctrl+A em `layer` no quadro `frame` (a seleção de todo o conteúdo do keyframe), a camada `layer` atual. */
function stateAll(doc: Doc, layer = 0, frame = 0, extra: Partial<FramesStageState> = {}): FramesStageState {
  const content = frameContentAt(doc, layer, frame)!;
  const all = selectAllContent(content)!;
  const selection: PlacedSelection = placeFrameSelection({ layer, frame }, all);
  return { doc, selection, subselection: null, pen: null, scope: null, layers: singleLayer(layer), parked: [], frame, cells: null, ...extra };
}

const names = (s: FramesStageState): string[] => s.doc.timelines[0]!.layers.map((l) => l.name);

describe('looseParts', () => {
  it('arestas que se encostam numa ponta ficam juntas; cada pedaço solto é uma parte, na ordem: maior topo, menor esquerda', () => {
    const left = rect(20, 20, 80, 70);
    const right = rect(100, 20, 160, 70);
    const line = lineShape([20, 100], [160, 100], STROKE as never);
    const merged = mergeShapes(mergeShapes(left, right), line);
    const parts = looseParts(merged);
    expect(parts).toHaveLength(3);
    // dtl-base: reta (topo 100), retângulo da esquerda, retângulo da direita.
    expect(parts.map((p) => p.edges.length)).toEqual([1, 4, 4]);
    const tops = parts.map((p) => Math.min(...p.edges.map((e) => Math.min(e.seg.a[1], e.seg.b[1]))));
    expect(tops).toEqual([100, 20, 20]);
    expect(parts[1]!.edges[0]!.seg.a[0]).toBe(20);
    // As arestas são as mesmas (imutáveis), na ordem relativa de antes.
    for (const part of parts) for (const e of part.edges) expect(merged.edges).toContain(e);
    expect(looseParts(emptyShape())).toEqual([]);
  });

  it('formas que só se tocam por uma ponta (mesmo twip) são uma parte só', () => {
    const a = lineShape([0, 0], [10, 0], STROKE as never);
    const b = lineShape([10, 0], [10, 10], STROKE as never);
    expect(looseParts({ edges: [...a.edges, ...b.edges] })).toHaveLength(1);
  });
});

describe('distributeToLayers', () => {
  it('cada elemento numa camada nova abaixo da atual, na ordem da pilha (de cima para baixo)', () => {
    const lib = [{ id: 'sym-1', name: 'Sym A', symbolType: 'graphic' as const, timeline: { name: 'Sym A', layers: [] } }];
    const doc = docOf([layerOf('Layer 1', [key(0, 10, emptyShape(), [group(rect(0, 0, 10, 10)), group(rect(20, 0, 30, 10), { drawingObject: true }), instance('sym-1', rect(40, 0, 50, 10))])])], { library: lib });
    const out = distributeToLayers(stateAll(doc))!;
    expect(names(out)).toEqual(['Layer 1', 'Sym A', 'Layer 3', 'Layer 4']);
    const t = out.doc.timelines[0]!;
    // A pilha de cima para baixo: a instância, o Drawing Object, o grupo.
    expect(t.layers[1]!.keyframes[0]!.elements[0]!.instance?.symbolId).toBe('sym-1');
    expect(t.layers[2]!.keyframes[0]!.elements[0]!.drawingObject).toBe(true);
    expect(t.layers[3]!.keyframes[0]!.elements[0]!.drawingObject).toBeUndefined();
    // O keyframe de origem continua keyframe, sem os elementos.
    expect(t.layers[0]!.keyframes).toEqual([key(0, 10)]);
  });

  it('forma solta por partes ligadas, depois dos elementos; a origem fica com o desenho que não estava selecionado', () => {
    const shape = mergeShapes(rect(20, 20, 80, 70), rect(100, 20, 160, 70));
    const doc = docOf([layerOf('Layer 1', [key(0, 5, shape, [group(rect(200, 0, 220, 20))])])]);
    const out = distributeToLayers(stateAll(doc))!;
    expect(names(out)).toEqual(['Layer 1', 'Layer 2', 'Layer 3', 'Layer 4']);
    const t = out.doc.timelines[0]!;
    expect(t.layers[1]!.keyframes[0]!.elements).toHaveLength(1);
    expect(t.layers[2]!.keyframes[0]!.shape.edges).toHaveLength(4);
    expect(t.layers[3]!.keyframes[0]!.shape.edges).toHaveLength(4);
    expect(t.layers[0]!.keyframes[0]!.shape.edges).toHaveLength(0);
  });

  it('só o que estava selecionado sai; o resto fica na origem', () => {
    const doc = docOf([layerOf('Layer 1', [key(0, 5, emptyShape(), [group(rect(0, 0, 10, 10)), group(rect(20, 0, 30, 10))])])]);
    const base = stateAll(doc);
    const one: PlacedSelection = { ...base.selection!, groups: [1] };
    const out = distributeToLayers({ ...base, selection: one })!;
    expect(names(out)).toEqual(['Layer 1', 'Layer 2']);
    const t = out.doc.timelines[0]!;
    expect(t.layers[0]!.keyframes[0]!.elements).toHaveLength(1);
    expect(t.layers[1]!.keyframes[0]!.elements[0]).toBe(doc.timelines[0]!.layers[0]!.keyframes[0]!.elements[1]);
  });

  it('nome do símbolo e do bitmap, Layer N para o resto; o contador e a cor sobem uma vez por camada', () => {
    const lib = [{ id: 'sym-1', name: 'Sym A', symbolType: 'graphic' as const, timeline: { name: 'Sym A', layers: [] } }];
    const bitmap: FrameElement = group(rect(0, 0, 4, 4), { bitmap: { mediaId: 'media-1', width: 4, height: 4 } } as Partial<FrameElement>);
    const media = [{ kind: 'bitmap' as const, id: 'media-1', name: 'opaco.png', width: 4, height: 4, compression: 'lossless' as const }];
    const doc = docOf([layerOf('Layer 1', [key(0, 5, emptyShape(), [group(rect(0, 0, 10, 10)), instance('sym-1', rect(20, 0, 30, 10)), bitmap])])], { library: lib, media: media as never });
    const out = distributeToLayers(stateAll(doc))!;
    // Layer 1 já existia: opaco.png, Sym A e a do grupo gastam 2, 3 e 4.
    expect(names(out)).toEqual(['Layer 1', 'opaco.png', 'Sym A', 'Layer 4']);
    const t = out.doc.timelines[0]!;
    expect(layerCounters(t)).toEqual({ layers: 4, folders: 0, created: 4 });
    expect(t.layers.slice(1).map((l) => l.outlineColor)).toEqual([OUTLINE_COLORS[1], OUTLINE_COLORS[2], OUTLINE_COLORS[3]]);
  });

  it('keyframe de 1 até o fim da linha do tempo, qualquer que fosse o de origem; a origem continua keyframe vazio', () => {
    // dtl-key5 e dtl-short: keyframe 5-12 numa linha de 20.
    const doc = docOf([layerOf('Layer 1', [key(0, 4), key(4, 8, emptyShape(), [group(rect(0, 0, 10, 10))]), key(12, 8)])]);
    const out = distributeToLayers(stateAll(doc, 0, 7))!;
    const t = out.doc.timelines[0]!;
    expect(timelineFrameCount(t)).toBe(20);
    expect(t.layers[1]!.keyframes).toHaveLength(1);
    expect(t.layers[1]!.keyframes[0]).toMatchObject({ start: 0, duration: 20, tween: 'none' });
    expect(t.layers[0]!.keyframes.map((k) => [k.start, k.duration])).toEqual([[0, 4], [4, 8], [12, 8]]);
    expect(t.layers[0]!.keyframes[1]!.elements).toHaveLength(0);
  });

  it('elementos não mudam de matriz, ponto, Looping nem efeito: o mesmo objeto vai para a camada nova', () => {
    const el = instance('sym-1', rect(0, 0, 10, 10));
    const moved: FrameElement = { ...el, matrix: { a: 2, b: 0, c: 0, d: 2, tx: 5, ty: 6 }, pivot: [3, 4], instance: { symbolId: 'sym-1', type: 'graphic', loop: 'playOnce', firstFrame: 2 } };
    const lib = [{ id: 'sym-1', name: 'S', symbolType: 'graphic' as const, timeline: { name: 'S', layers: [] } }];
    const out = distributeToLayers(stateAll(docOf([layerOf('Layer 1', [key(0, 5, emptyShape(), [moved])])], { library: lib })))!;
    expect(out.doc.timelines[0]!.layers[1]!.keyframes[0]!.elements[0]).toBe(moved);
  });

  it('depois: a atual é a primeira nova (a de cima, a única selecionada), tudo selecionado, células 1-fim das novas, cursor igual', () => {
    const doc = docOf([layerOf('Layer 1', [key(0, 10, emptyShape(), [group(rect(0, 0, 10, 10)), group(rect(20, 0, 30, 10))])])]);
    const out = distributeToLayers(stateAll(doc, 0, 3))!;
    expect(out.layers).toEqual(singleLayer(1));
    expect(out.frame).toBe(3);
    const parts = stageParts(out.selection);
    expect(parts.map((p) => p.layer)).toEqual([1, 2]);
    expect(parts.every((p) => p.selection.groups.length === 1)).toBe(true);
    expect(out.selection!.layer).toBe(1);
    expect(out.cells!.origin).toBe('stage');
    expect(Object.keys(out.cells!.rows)).toEqual(['layer-2', 'layer-3']);
    for (const spans of Object.values(out.cells!.rows)) expect(spans).toEqual([{ start: 0, end: 10 }]);
  });

  it('elementos em duas camadas: as de origem de cima para baixo, a origem sem sair do lugar', () => {
    const doc = docOf([
      layerOf('Top', [key(0, 5, emptyShape(), [group(rect(0, 0, 10, 10))])]),
      layerOf('Bottom', [key(0, 5, emptyShape(), [group(rect(20, 0, 30, 10))])]),
    ]);
    const base = stateAll(doc, 0);
    const other = selectAllContent(frameContentAt(doc, 1, 0)!)!;
    const both: PlacedSelection = { ...base.selection!, others: [{ layer: 1, lifted: other.lifted, groups: other.groups }] };
    const out = distributeToLayers({ ...base, selection: both })!;
    // Abaixo da atual (Top): os dois elementos, o de Top primeiro; Bottom continua por último.
    expect(names(out)).toEqual(['Top', 'Layer 3', 'Layer 4', 'Bottom']);
    expect(out.doc.timelines[0]!.layers[1]!.keyframes[0]!.elements[0]).toBe(doc.timelines[0]!.layers[0]!.keyframes[0]!.elements[0]);
    expect(out.doc.timelines[0]!.layers[2]!.keyframes[0]!.elements[0]).toBe(doc.timelines[0]!.layers[1]!.keyframes[0]!.elements[0]);
  });

  it('camada atual numa pasta, máscara ou guia: as novas ficam no nível dela', () => {
    const inFolder = docOf([
      layerOf('F', [], { layerType: 'folder' }),
      layerOf('A', [key(0, 5, emptyShape(), [group(rect(0, 0, 10, 10))])], { parentId: 'F' }),
      layerOf('B', [key(0, 5)], { parentId: 'F' }),
    ]);
    const a = distributeToLayers(stateAll(inFolder, 1))!;
    expect(a.doc.timelines[0]!.layers.map((l) => [l.name, l.parentId])).toEqual([['F', null], ['A', 'F'], ['Layer 3', 'F'], ['B', 'F']]);

    const mask = docOf([
      layerOf('M', [key(0, 5, emptyShape(), [group(rect(0, 0, 10, 10))])], { layerType: 'mask' }),
      layerOf('X', [key(0, 5)], { layerType: 'masked', parentId: 'M' }),
    ]);
    const m = distributeToLayers(stateAll(mask, 0))!;
    expect(m.doc.timelines[0]!.layers.map((l) => [l.layerType, l.parentId])).toEqual([['mask', null], ['masked', 'M'], ['masked', 'M']]);

    const guide = docOf([
      layerOf('G', [key(0, 5, emptyShape(), [group(rect(0, 0, 10, 10))])], { layerType: 'guide' }),
      layerOf('Y', [key(0, 5)], { layerType: 'guided', parentId: 'G' }),
    ]);
    const g = distributeToLayers(stateAll(guide, 0))!;
    expect(g.doc.timelines[0]!.layers.map((l) => [l.layerType, l.parentId])).toEqual([['guide', null], ['guided', 'G'], ['guided', 'G']]);
  });

  it('desabilitado sem seleção, noutro quadro e na edição de grupo', () => {
    const doc = docOf([layerOf('Layer 1', [key(0, 5, emptyShape(), [group(rect(0, 0, 10, 10))])])]);
    const s = stateAll(doc);
    expect(distributeEnabled(null, 0, null)).toBe(false);
    expect(distributeEnabled(s.selection, 0, null)).toBe(true);
    expect(distributeEnabled(s.selection, 1, null)).toBe(false);
    expect(distributeEnabled({ ...s.selection!, keyFrame: 2 }, 0, null)).toBe(true);
    expect(distributeEnabled(s.selection, 0, { layer: 0, frame: 0, levels: [] })).toBe(false);
    expect(distributeToLayers({ ...s, selection: null })).toBeNull();
    expect(distributeToLayers({ ...s, scope: { layer: 0, frame: 0, levels: [] } })).toBeNull();
  });

  it('vários keyframes: a camada de cima primeiro, o último keyframe primeiro, uma camada por elemento do quadro 1 ao fim', () => {
    const a = group(rect(0, 0, 10, 10));
    const b = group(rect(20, 0, 30, 10));
    const c = group(rect(40, 0, 50, 10));
    const doc = docOf([layerOf('Top', [key(0, 2, emptyShape(), [a]), key(2, 3, emptyShape(), [b])]), layerOf('Bottom', [key(0, 5, emptyShape(), [c])])]);
    const selection = placeStageSelection(2, [
      { layer: 0, frame: 0, selection: groupsOnly(emptyShape(), [0]) },
      { layer: 0, selection: groupsOnly(emptyShape(), [0]) },
      { layer: 1, selection: groupsOnly(emptyShape(), [0]) },
    ], 0)!;
    const next = distributeToLayers({ ...stateAll(doc), selection, frame: 2 })!;
    const layers = next.doc.timelines[0]!.layers;
    expect(layers.slice(1, 4).map((l) => l.keyframes.map((k) => [k.start, k.duration, k.elements[0]]))).toEqual([[[0, 5, b]], [[0, 5, a]], [[0, 5, c]]]);
    expect(layers[0]!.keyframes.map((k) => k.elements)).toEqual([[], []]);
    expect(layers[4]!.keyframes[0]!.elements).toEqual([]);
  });

  it('planDistributeToLayers grava layer.distribute; null sem seleção; não muta o estado de antes', () => {
    const doc = docOf([layerOf('Layer 1', [key(0, 5, emptyShape(), [group(rect(0, 0, 10, 10))])])]);
    const s = stateAll(doc);
    const plan = planDistributeToLayers(s)!;
    expect(plan.action).toBe('layer.distribute');
    expect(plan.next.doc.timelines[0]!.layers).toHaveLength(2);
    expect(s.doc.timelines[0]!.layers).toHaveLength(1);
    expect(planDistributeToLayers({ ...s, selection: null })).toBeNull();
  });

  it('uma forma solta ligada fica numa camada só e o desenho sai inteiro da origem', () => {
    const doc = docOf([layerOf('Layer 1', [key(0, 5, rect(0, 0, 40, 40))])]);
    const out = distributeToLayers(stateAll(doc))!;
    expect(names(out)).toEqual(['Layer 1', 'Layer 2']);
    expect(out.doc.timelines[0]!.layers[0]!.keyframes[0]!.shape.edges).toHaveLength(0);
    expect(hasShapeParts(stageParts(out.selection)[0]!.selection)).toBe(true);
  });
});

describe('campo de texto no Distribute to Layers', () => {
  const field = (text: string, over = {}): FrameElement => group(emptyShape(), { text: sampleField({ runs: [sampleRun({ characters: text })], ...over }) });
  it('campo: camada com o texto; Dynamic com nome: o nome; forma: Layer N', () => {
    const doc = docOf([layerOf('Layer 1', [key(0, 1, emptyShape(), [field('Um'), field('Dois', { textType: 'dynamic', name: 'campo' }), field('Tres', { textType: 'dynamic' })])])]);
    const out = distributeToLayers(stateAll(doc))!;
    // As camadas entram abaixo da atual, o de cima da pilha primeiro; o Dynamic sem nome usa o texto.
    expect(names(out)).toEqual(['Layer 1', 'Tres', 'campo', 'Um']);
  });
});
