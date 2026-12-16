import { describe, expect, it } from 'vitest';
import { IDENTITY, translation } from './affine';
import { bitmapBreakShape, bitmapElement } from './bitmap';
import { blankKeyframe, createDocument, createLayer, type Doc, type FrameElement, type Keyframe, type Layer } from './document';
import { emptyShape, rectangleShape } from './shape';
import { FACTORY_GUIDE_SETTINGS, setGuideSettings, setGuides, setRulers } from './guides';
import { buildSymbolScene } from './symbolScenario';
import type { TextField } from './text/field';
import { fakeEnvironment, fakeFont, sampleField, sampleRun, textElement } from './text/fixtures';
import { tweenSceneOf } from './shapeTweenScenario';
import { assignDepths, buildSwfMovie, buildSwfMovieSteps, clipDepths, slotKey, swfMovieBitmaps, swfSnapshot, type SwfBuildOptions, type SwfFrame, type SwfMovie, type SwfShapeDef } from './swfMovie';

const OPTS: SwfBuildOptions = { includeHiddenLayers: true, player: 10 };
const RED = { color: '#ff0000' };
const BLUE = { color: '#0000ff' };
const rect = (l: number, t: number, r: number, b: number, fill = RED) => rectangleShape({ left: l, top: t, right: r, bottom: b }, fill, null);

/** Camadas de baixo para cima no array do documento (índice 0 = a de cima), cada uma com um keyframe de `frames` quadros com `shape`. */
function layerOf(i: number, shape = rect(0, 0, 10, 10), frames = 1, extra: Partial<Layer> = {}): Layer {
  const layer = createLayer(i);
  const key: Keyframe = { ...blankKeyframe(0, frames), shape };
  return { ...layer, keyframes: [key], ...extra };
}
const docOf = (layers: Layer[]): Doc => {
  const d = createDocument('t');
  return { ...d, timelines: [{ ...d.timelines[0]!, layers }] };
};
const shapes = (m: SwfMovie) => [...m.definitions.values()].filter((d): d is SwfShapeDef => d.kind === 'shape');
const sceneDoc = (steps: unknown[]): Doc => buildSymbolScene(steps).doc;
const instanceScene = (type: string): Doc => sceneDoc([['rect', [10, 10, 60, 60], '#ff0000', null], ['selectall'], ['symbol', type, '', 'top left'], ['deselect']]);

describe('buildSwfMovie: formas e camadas', () => {
  it('documento vazio: um quadro sem nada', () => {
    const m = buildSwfMovie(createDocument('x'), OPTS);
    expect(m.frames).toHaveLength(1);
    expect(m.frames[0]!.placements).toEqual([]);
    expect(m.definitions.size).toBe(0);
    expect([m.width, m.height, m.frameRate]).toEqual([550, 400, 24]);
  });

  it('corrida: formas de camadas seguidas num personagem, um grupo de estilos por forma', () => {
    const m = buildSwfMovie(docOf([layerOf(2, rect(20, 20, 40, 40, BLUE)), layerOf(1, rect(0, 0, 30, 30))]), OPTS);
    expect(m.frames[0]!.placements).toHaveLength(1);
    expect(shapes(m)[0]!.groups).toHaveLength(2);
  });

  it('Guide e escondida sem a opção não entram nem separam corridas', () => {
    const doc = docOf([layerOf(3, rect(20, 20, 40, 40, BLUE)), layerOf(2, rect(5, 5, 9, 9), 1, { visible: false }), layerOf(1, rect(0, 0, 30, 30))]);
    const hidden = buildSwfMovie(doc, { ...OPTS, includeHiddenLayers: false });
    expect(hidden.frames[0]!.placements).toHaveLength(1);
    expect(shapes(hidden)[0]!.groups).toHaveLength(2);
    expect(shapes(buildSwfMovie(doc, OPTS))[0]!.groups).toHaveLength(3);
    const guide = docOf([layerOf(2, rect(20, 20, 40, 40, BLUE), 1, { layerType: 'guide' }), layerOf(1, rect(0, 0, 30, 30))]);
    expect(shapes(buildSwfMovie(guide, OPTS))[0]!.groups).toHaveLength(1);
  });

  it('contorno sai preenchido e camada travada sai', () => {
    const m = buildSwfMovie(docOf([layerOf(2, rect(0, 0, 10, 10), 1, { outline: true }), layerOf(1, rect(20, 20, 30, 30), 1, { locked: true })]), OPTS);
    expect(shapes(m)[0]!.groups).toHaveLength(2);
  });

  it('grupo achatado: a matriz vai para a geometria', () => {
    const doc = docOf([layerOf(1, { edges: [] })]);
    const group: FrameElement = { kind: 'group', shape: rect(0, 0, 10, 10), elements: [], matrix: { ...IDENTITY, tx: 100, ty: 50 } };
    const k = doc.timelines[0]!.layers[0]!.keyframes[0]!;
    k.elements = [group];
    const m = buildSwfMovie(doc, OPTS);
    const def = shapes(m)[0]!;
    expect(def.groups[0]!.edges.some((e) => e.seg.a[0] === 100 && e.seg.a[1] === 50)).toBe(true);
    expect(m.frames[0]!.placements[0]!.matrix).toEqual(IDENTITY);
  });
});

describe('buildSwfMovie: instâncias', () => {
  it('Movie Clip vira sprite posto uma vez; Button vira botão com os quatro estados num registro (um quadro só)', () => {
    const mc = buildSwfMovie(instanceScene('movieClip'), OPTS);
    expect([...mc.definitions.values()].map((d) => d.kind).sort()).toEqual(['shape', 'sprite']);
    expect(mc.frames[0]!.placements).toHaveLength(1);
    const bt = buildSwfMovie(instanceScene('button'), OPTS);
    const button = [...bt.definitions.values()].find((d) => d.kind === 'button');
    expect(button && button.kind === 'button' && button.records.map((r) => r.states)).toEqual([['up', 'over', 'down', 'hit']]);
    expect(button && button.kind === 'button' && button.trackAsMenu).toBe(false);
  });

  it('Graphic não existe no SWF: o conteúdo vai direto com a matriz e o efeito compostos, à parte das corridas de fora', () => {
    const m = buildSwfMovie(instanceScene('graphic'), OPTS);
    expect([...m.definitions.values()].map((d) => d.kind)).toEqual(['shape']);
    expect(m.frames[0]!.placements).toHaveLength(1);
  });

  it('símbolo sem instância e Guide: a Library não entra no SWF', () => {
    const scene = instanceScene('movieClip');
    const empty = { ...scene, timelines: [{ ...scene.timelines[0]!, layers: [layerOf(1, { edges: [] })] }] };
    expect(buildSwfMovie(empty, OPTS).definitions.size).toBe(0);
  });

  it('Tint 40%: o multiplicador é cortado (153), como o do original', () => {
    const scene = instanceScene('graphic');
    const key = scene.timelines[0]!.layers[0]!.keyframes[0]!;
    key.elements = key.elements.map((e) => ({ ...e, instance: { ...e.instance!, colorEffect: { style: 'tint' as const, color: '#ff0000', percent: 40 } } }));
    expect(buildSwfMovie(scene, OPTS).frames[0]!.placements[0]!.cxform).toEqual({ mult: [153, 153, 153, 256], add: [102, 0, 0, 0] });
  });

  it('Classic Tween: o mesmo slot com a matriz de cada quadro', () => {
    const scene = sceneDoc([['rect', [10, 10, 60, 60], '#ff0000', null], ['selectall'], ['symbol', 'movieClip', '', 'top left'], ['deselect'], ['insertKeyframe', 10]]);
    const layer = scene.timelines[0]!.layers[0]!;
    const [k0, k1] = layer.keyframes as [Keyframe, Keyframe];
    k0.tween = 'classic';
    k1.elements = k1.elements.map((e) => ({ ...e, matrix: { ...(e.matrix ?? IDENTITY), tx: (e.matrix?.tx ?? 0) + 90 } }));
    const m = buildSwfMovie(scene, OPTS);
    const slots = m.frames.slice(0, 11).map((f) => slotKey(f.placements[0]!.slot));
    expect(new Set(slots).size).toBe(1);
    const tx = m.frames.slice(0, 10).map((f) => f.placements[0]!.matrix.tx);
    expect(tx[0]).toBeLessThan(tx[5]!);
    expect(tx[5]!).toBeLessThan(tx[9]!);
    expect(tx[9]! - tx[0]!).toBeCloseTo(90, 5);
  });
});

describe('buildSwfMovie: Shape Tween, máscara e rótulos', () => {
  it('Shape Tween: morph do keyframe de partida (ratio 0) até o quadro antes da chegada, chegada como forma (Ease -50, quadro 2 de 30: 1169)', () => {
    const doc = tweenSceneOf({ a: [['rect', [10, 10, 60, 60], '#ff0000', null]], b: [['oval', [100, 10, 160, 60], '#0000ff', null]], ease: -50 }, 30);
    const m = buildSwfMovie(doc, OPTS);
    expect(m.frames).toHaveLength(30);
    const kinds = (f: SwfFrame) => m.definitions.get(f.placements[0]!.character)!.kind;
    expect(m.frames[0]!.placements[0]!.ratio).toBe(0);
    expect(m.frames[1]!.placements[0]!.ratio).toBe(1169);
    expect(kinds(m.frames[28]!)).toBe('morph');
    expect(kinds(m.frames[29]!)).toBe('shape');
    expect(m.frames[29]!.placements[0]!.ratio).toBeUndefined();
  });

  it('máscara: clip antes das mascaradas, só preenchimentos; clipDepths cobre as mascaradas', () => {
    const mask = layerOf(1, rect(0, 0, 50, 50), 1, { layerType: 'mask' });
    const masked = layerOf(2, rect(20, 20, 100, 100, BLUE), 1, { layerType: 'masked', parentId: mask.id });
    const m = buildSwfMovie(docOf([mask, masked]), OPTS);
    const [clip, body] = m.frames[0]!.placements;
    expect(clip!.clips).toEqual({ prefix: [], from: 1, to: 1 });
    expect(body!.clips).toBeUndefined();
    const depths = assignDepths(m.frames);
    expect(depths.get(slotKey(clip!.slot))!).toBeLessThan(depths.get(slotKey(body!.slot))!);
    expect(clipDepths(m.frames, depths).get(slotKey(clip!.slot))).toBe(depths.get(slotKey(body!.slot)));
  });

  it('máscara só de traço esconde tudo (clip vazio) e keyframe vazio na máscara não corta', () => {
    const onlyStroke = layerOf(1, rectangleShape({ left: 0, top: 0, right: 50, bottom: 50 }, null, { color: '#000000', thickness: 1 }), 1, { layerType: 'mask' });
    const masked = (parent: Layer) => layerOf(2, rect(20, 20, 100, 100, BLUE), 1, { layerType: 'masked', parentId: parent.id });
    const m = buildSwfMovie(docOf([onlyStroke, masked(onlyStroke)]), OPTS);
    expect(m.frames[0]!.placements[0]!.clips).toBeDefined();
    const def = m.definitions.get(m.frames[0]!.placements[0]!.character)!;
    expect(def.kind === 'shape' && def.groups.every((g) => g.edges.length === 0)).toBe(true);
    const blank = layerOf(1, { edges: [] }, 1, { layerType: 'mask' });
    const m2 = buildSwfMovie(docOf([blank, masked(blank)]), OPTS);
    expect(m2.frames[0]!.placements.every((p) => !p.clips)).toBe(true);
  });

  it('rótulos Name e Anchor no quadro do keyframe, Comment não', () => {
    const doc = docOf([layerOf(1, rect(0, 0, 10, 10), 3)]);
    const l = doc.timelines[0]!.layers[0]!;
    l.keyframes = [{ ...l.keyframes[0]!, duration: 1, label: { name: 'intro', type: 'name' } }, { ...blankKeyframe(1, 1), shape: rect(0, 0, 5, 5), label: { name: 'x', type: 'comment' } }, { ...blankKeyframe(2, 1), shape: rect(0, 0, 6, 6), label: { name: 'ancora', type: 'anchor' } }];
    const m = buildSwfMovie(doc, OPTS);
    expect(m.frames.map((f) => f.label)).toEqual([{ name: 'intro', anchor: false }, undefined, { name: 'ancora', anchor: true }]);
  });
});

describe('assignDepths e swfSnapshot', () => {
  it('assignDepths: ordem lexicográfica coerente com todos os quadros; o mesmo slot na mesma profundidade', () => {
    const frames: SwfFrame[] = [
      { placements: [{ slot: [0, 0], character: 'a', matrix: IDENTITY }, { slot: [2, 1], character: 'b', matrix: IDENTITY }] },
      { placements: [{ slot: [1, 0], character: 'c', matrix: IDENTITY }, { slot: [2, 1], character: 'b', matrix: IDENTITY }] },
    ];
    const d = assignDepths(frames);
    expect([d.get('0.0'), d.get('1.0'), d.get('2.1')]).toEqual([1, 2, 3]);
  });

  it('swfSnapshot: um filme de um quadro só com a lista do quadro pedido', () => {
    const doc = tweenSceneOf({ a: [['rect', [10, 10, 60, 60], '#ff0000', null]], b: [['oval', [100, 10, 160, 60], '#0000ff', null]] }, 5);
    const m = buildSwfMovie(doc, OPTS);
    const snap = swfSnapshot(m, 2);
    expect(snap.frames).toHaveLength(1);
    expect(snap.frames[0]).toBe(m.frames[2]);
  });

  it('imutável: o documento de entrada não muda e o mesmo documento dá o mesmo filme', () => {
    const doc = instanceScene('movieClip');
    const before = JSON.stringify(doc);
    const a = buildSwfMovie(doc, OPTS);
    expect(JSON.stringify(doc)).toBe(before);
    expect(buildSwfMovie(doc, OPTS)).toBe(a);
  });
});

describe('Document Properties no filme', () => {
  it('swfMovie: width, height, frameRate e background do documento mudado', () => {
    const doc = { ...createDocument(), width: 300.7, height: 200, frameRate: 12.34, backgroundColor: '#336699' };
    const movie = buildSwfMovie(doc, { includeHiddenLayers: true, player: 10 } as SwfBuildOptions);
    expect([movie.width, movie.height, movie.frameRate, movie.background]).toEqual([300.7, 200, 12.34, '#336699']);
  });
});

describe('réguas e guias não entram no SWF', () => {
  it('SWF (o do Test Movie) igual com e sem guias e réguas', () => {
    const plain = instanceScene('movieClip');
    let guided = setGuides(plain, { kind: 'scene' }, [{ direction: 'horizontal', at: 150 }, { direction: 'vertical', at: 20 }]);
    guided = setGuideSettings(setRulers(guided, true), { ...FACTORY_GUIDE_SETTINGS, show: false, snap: false });
    const a = buildSwfMovie(plain, OPTS);
    const b = buildSwfMovie(guided, OPTS);
    expect(b.frames).toEqual(a.frames);
    expect(b.definitions).toEqual(a.definitions);
    expect([b.width, b.height, b.frameRate]).toEqual([a.width, a.height, a.frameRate]);
  });
});

describe('buildSwfMovie com várias cenas', () => {
  /** Três cenas (3, 1 sem camada nenhuma e 2 quadros) com rótulo no quadro 2 da primeira e no 1 da terceira. */
  function threeScenes(): Doc {
    const base = createDocument('t');
    const make = (name: string, n: number, i: number, label?: { name: string; at: number }): Doc['timelines'][number] => {
      const key: Keyframe = { ...blankKeyframe(0, n), shape: rect(10 + 100 * i, 10, 60 + 100 * i, 60) };
      const layer: Layer = { ...createLayer(1), keyframes: label ? [{ ...key, duration: label.at }, { ...blankKeyframe(label.at, n - label.at), shape: rect(10 + 100 * i, 10, 60 + 100 * i, 60), label: { name: label.name, type: 'name' as const } }] : [key] };
      return { name, layers: [layer] };
    };
    const empty = { name: 'Vazia', layers: [] as Layer[] };
    return { ...base, timelines: [make('Scene 1', 3, 0, { name: 'um', at: 1 }), empty, make('Scene 3', 2, 2)] };
  }

  it('quadros em sequência, scenes com o começo de cada uma, rótulo no quadro do filme, cena vazia = um quadro sem colocações', () => {
    const m = buildSwfMovie(threeScenes(), OPTS);
    expect(m.frames).toHaveLength(6);
    expect(m.scenes).toEqual([{ name: 'Scene 1', start: 0 }, { name: 'Vazia', start: 3 }, { name: 'Scene 3', start: 4 }]);
    expect(m.frames[3]!.placements).toHaveLength(0);
    expect(m.frames[1]!.label).toEqual({ name: 'um', anchor: false });
    // A mesma camada fica no mesmo slot em todas as cenas (a profundidade é a mesma; só troca o personagem).
    expect(slotKey(m.frames[0]!.placements[0]!.slot)).toBe(slotKey(m.frames[4]!.placements[0]!.slot));
    expect(m.frames[0]!.placements[0]!.character).not.toBe(m.frames[4]!.placements[0]!.character);
  });

  it('swfSnapshot: um quadro do filme de várias cenas leva só a cena dele, em 0', () => {
    const m = buildSwfMovie(threeScenes(), OPTS);
    expect(swfSnapshot(m, 4).scenes).toEqual([{ name: 'Scene 3', start: 0 }]);
    expect(swfSnapshot(m, 4).frames).toEqual([m.frames[4]]);
    expect(swfSnapshot(m, 1).scenes).toEqual([{ name: 'Scene 1', start: 0 }]);
    expect(swfSnapshot(m, 99).frames).toEqual([m.frames[5]]);
  });

  it('uma cena só: scenes com uma entrada em 0 e os mesmos quadros de sempre', () => {
    const m = buildSwfMovie(docOf([layerOf(1, rect(0, 0, 10, 10), 3)]), OPTS);
    expect(m.scenes).toEqual([{ name: 'Scene 1', start: 0 }]);
    expect(m.frames).toHaveLength(3);
  });
});

describe('buildSwfMovie: bitmaps', () => {
  const bmp = (id: string, smoothing = false): import('./document').BitmapItem => ({
    kind: 'bitmap', id, name: `${id}.png`, width: 32, height: 24, compression: 'lossless', ...(smoothing ? { smoothing: true as const } : {}), data: { format: 'lossless', hasAlpha: false, zlib: new Uint8Array([1]) },
  });

  it('as instâncias de bitmap de uma camada: um grupo de estilos por bitmap, quadrilátero, vazio 65535 e o de verdade, smoothing', () => {
    const a = bmp('media-1', true);
    const b = bmp('media-2');
    const els = [bitmapElement(a, translation(10, 10)), bitmapElement(b, { a: 4, b: 0, c: 0, d: 4, tx: 50.5, ty: 300.25 })];
    const d = docOf([layerOf(1)]);
    const layer = d.timelines[0]!.layers[0]!;
    const doc = { ...d, media: [a, b], timelines: [{ ...d.timelines[0]!, layers: [{ ...layer, keyframes: [{ ...layer.keyframes[0]!, shape: emptyShape(), elements: els }] }] }] };
    const m = buildSwfMovie(doc, OPTS);
    // Uma colocação com a corrida inteira; um grupo por bitmap, na ordem das instâncias.
    expect(m.frames[0]!.placements).toHaveLength(1);
    const [shape] = shapes(m);
    expect(shape!.groups).toHaveLength(2);
    const [g1, g2] = shape!.groups;
    expect(g1!.fills).toEqual([
      { kind: 'bitmap', character: null, matrix: IDENTITY, smoothing: true },
      { kind: 'bitmap', character: 'bitmap:media-1', matrix: translation(10, 10), smoothing: true },
    ]);
    expect(g2!.fills.map((f) => f.kind === 'bitmap' && f.smoothing)).toEqual([false, false]);
    expect(g2!.fills[1]).toMatchObject({ character: 'bitmap:media-2', matrix: { a: 4, d: 4, tx: 50.5, ty: 300.25 } });
    // O quadrilátero da caixa, TL, TR, BR, BL, com o preenchimento 2 à direita.
    expect(g1!.edges.map((e) => [e.seg.a, e.fill0, e.fill1])).toEqual([[[10, 10], 0, 2], [[42, 10], 0, 2], [[42, 34], 0, 2], [[10, 34], 0, 2]]);
    expect(g1!.edges.every((e) => e.seg.line && e.line === 0)).toBe(true);
    // As definições de bitmap entram pelo id da mídia, na ordem do primeiro uso.
    expect(swfMovieBitmaps(m)).toEqual(['media-1', 'media-2']);
    expect(m.definitions.get('bitmap:media-2')).toEqual({ kind: 'bitmap', mediaId: 'media-2' });
  });

  it('uma matriz que inverte a caixa põe o preenchimento do outro lado; a mesma cena dá o mesmo filme', () => {
    const a = bmp('media-1');
    const flip = { a: -1, b: 0, c: 0, d: 1, tx: 100, ty: 0 };
    const d = docOf([layerOf(1)]);
    const layer = d.timelines[0]!.layers[0]!;
    const doc = { ...d, media: [a], timelines: [{ ...d.timelines[0]!, layers: [{ ...layer, keyframes: [{ ...layer.keyframes[0]!, shape: emptyShape(), elements: [bitmapElement(a, flip)] }] }] }] };
    const g = shapes(buildSwfMovie(doc, OPTS))[0]!.groups[0]!;
    expect(g.edges.map((e) => [e.fill0, e.fill1])).toEqual([[2, 0], [2, 0], [2, 0], [2, 0]]);
    expect(buildSwfMovie(doc, OPTS)).toBe(buildSwfMovie(doc, OPTS));
  });
});

describe('buildSwfMovie: forma preenchida com bitmap', () => {
  const item = (id: string, smoothing = false): import('./document').BitmapItem => ({
    kind: 'bitmap', id, name: `${id}.png`, width: 32, height: 24, compression: 'lossless', ...(smoothing ? { smoothing: true as const } : {}), data: { format: 'lossless', hasAlpha: false, zlib: new Uint8Array([1]) },
  });
  const docWith = (shape: ReturnType<typeof bitmapBreakShape>, media: readonly import('./document').BitmapItem[]): Doc => {
    const d = docOf([layerOf(1)]);
    const layer = d.timelines[0]!.layers[0]!;
    return { ...d, media: [...media], timelines: [{ ...d.timelines[0]!, layers: [{ ...layer, keyframes: [{ ...layer.keyframes[0]!, shape: shape!, elements: [] }] }] }] };
  };

  it('o preenchimento repetido guarda o bitmap da Library e a matriz da forma, com a suavização do item', () => {
    const a = item('media-1', true);
    const shape = bitmapBreakShape(bitmapElement(a, { a: 2, b: 0, c: 0, d: 2, tx: 100, ty: 80 }))!;
    const m = buildSwfMovie(docWith(shape, [a]), OPTS);
    const [def] = shapes(m);
    expect(def!.groups[0]!.fills).toEqual([{ kind: 'bitmap', character: 'bitmap:media-1', matrix: { a: 2, b: 0, c: 0, d: 2, tx: 100, ty: 80 }, smoothing: true, repeat: true }]);
    expect(def!.groups[0]!.edges.map((e) => [e.fill0, e.fill1])).toEqual([[0, 1], [0, 1], [0, 1], [0, 1]]);
    expect(swfMovieBitmaps(m)).toEqual(['media-1']);
  });

  it('sem Allow smoothing o estilo é o sem suavização; um item que não está na Library deixa a forma sem o preenchimento de bitmap', () => {
    const a = item('media-1');
    const shape = bitmapBreakShape(bitmapElement(a, translation(10, 10)))!;
    const [def] = shapes(buildSwfMovie(docWith(shape, [a]), OPTS));
    expect(def!.groups[0]!.fills[0]).toMatchObject({ kind: 'bitmap', smoothing: false, repeat: true });
    const gone = buildSwfMovie(docWith(shape, []), OPTS);
    expect(swfMovieBitmaps(gone)).toEqual([]);
    expect(shapes(gone)[0]!.groups[0]!.fills.every((f) => f.kind !== 'bitmap')).toBe(true);
  });
});

describe('item de fonte', () => {
  it('item de fonte sem uso não muda o filme (nem entra: fs-unused.swf)', () => {
    const doc = docOf([layerOf(1, rect(0, 0, 30, 30))]);
    const item = { kind: 'font' as const, id: 'media-1', name: 'Fonte A', family: 'Arial', font: 'Arial-BoldMT', style: 'Bold', fauxBold: false, fauxItalic: false, bitmapText: false, size: 12 };
    const withItem = { ...doc, media: [item] };
    expect(swfSnapshot(buildSwfMovie(withItem, OPTS), 0)).toEqual(swfSnapshot(buildSwfMovie(doc, OPTS), 0));
    expect(swfMovieBitmaps(buildSwfMovie(withItem, OPTS))).toEqual([]);
  });
});

describe('buildSwfMovie: texto', () => {
  const env = fakeEnvironment(fakeFont());
  const field = (over: Partial<TextField> = {}) => sampleField({ runs: [sampleRun({ face: 'Fake', postScript: 'Fake', characters: 'AB' })], area: { minX: 0, minY: 0, maxX: 50, maxY: 20 }, ...over });
  const withElements = (elements: FrameElement[], shape = emptyShape()): Doc => docOf([layerOf(0, shape)].map((l) => ({ ...l, keyframes: [{ ...l.keyframes[0]!, elements }] })));
  const text = (over: Partial<TextField> = {}, matrix = translation(10, 20)): FrameElement => textElement(field(over), { matrix });
  const textDefs = (m: SwfMovie) => [...m.definitions.entries()].filter(([, d]) => d.kind === 'text' || d.kind === 'editText');

  it('documento com texto sem as fontes: lança, em vez de um SWF sem texto', () => {
    expect(() => buildSwfMovie(withElements([text()]), OPTS)).toThrow(/fontes/);
  });

  it('documento sem texto: o mesmo filme com e sem o ambiente de fontes (o acervo não muda)', () => {
    const doc = docOf([layerOf(0)]);
    const a = buildSwfMovie(doc, OPTS);
    const b = buildSwfMovie(doc, { ...OPTS, fonts: env });
    expect(JSON.stringify([...b.definitions.entries()])).toBe(JSON.stringify([...a.definitions.entries()]));
    expect(b.frames).toEqual(a.frames);
  });

  it('texto quebra a corrida de formas e ganha slot próprio', () => {
    const movie = buildSwfMovie(withElements([text()], rect(0, 0, 10, 10)), { ...OPTS, fonts: env });
    const placements = movie.frames[0]!.placements;
    expect(placements).toHaveLength(2);
    expect(movie.definitions.get(placements[0]!.character)!.kind).toBe('shape');
    expect(movie.definitions.get(placements[1]!.character)!.kind).toBe('text');
    expect(placements[1]!.matrix).toMatchObject({ tx: 10, ty: 20 });
    expect(slotKey(placements[1]!.slot)).not.toBe(slotKey(placements[0]!.slot));
  });

  it('o nome da instância vai no name da colocação', () => {
    const movie = buildSwfMovie(withElements([text({ textType: 'dynamic', name: 'campo1' }), text()]), { ...OPTS, fonts: env });
    expect(movie.frames[0]!.placements.map((p) => p.name)).toEqual(['campo1', undefined]);
  });

  it('o mesmo texto duas vezes é uma definição só; as fontes saem uma vez, com a união das letras', () => {
    const movie = buildSwfMovie(withElements([text(), text({}, translation(30, 40)), text({ runs: [sampleRun({ face: 'Fake', postScript: 'Fake', characters: 'A' })] })]), { ...OPTS, fonts: env });
    expect(textDefs(movie)).toHaveLength(2);
    const fonts = [...movie.definitions.values()].filter((d) => d.kind === 'font');
    expect(fonts).toHaveLength(1);
    expect(fonts[0]).toMatchObject({ kind: 'font', name: 'Fake', glyphs: [{ code: 65 }, { code: 66 }] });
  });

  it('o filtro do campo vai em filters com Player ≥ 8 e não vai abaixo', () => {
    const blur = { name: 'blur', enabled: true, blurX: 4, blurY: 4, quality: 'low' } as const;
    const doc = withElements([text({ filters: [blur] })]);
    expect(buildSwfMovie(doc, { ...OPTS, fonts: env }).frames[0]!.placements[0]!.filters).toEqual([blur]);
    expect(buildSwfMovie(doc, { ...OPTS, player: 7, fonts: env }).frames[0]!.placements[0]!.filters).toBeUndefined();
  });

  it('o memo considera o ambiente de fontes e a versão do ActionScript', () => {
    const doc = withElements([text({ textType: 'dynamic', variableName: 'v' })]);
    const as3 = buildSwfMovie(doc, { ...OPTS, fonts: env });
    const as2 = buildSwfMovie(doc, { ...OPTS, fonts: env, script: 2 });
    const edit = (m: SwfMovie) => textDefs(m)[0]![1] as { variableName: string };
    expect(edit(as3).variableName).toBe('');
    expect(edit(as2).variableName).toBe('v');
    expect(buildSwfMovie(doc, { ...OPTS, fonts: env })).toBe(as3);
    expect(buildSwfMovie(doc, { ...OPTS, fonts: fakeEnvironment(fakeFont()) })).not.toBe(as3);
  });
});

describe('buildSwfMovieSteps', () => {
  /** Três cenas (3, 1 sem camada nenhuma e 2 quadros): 6 quadros no filme. */
  function threeScenes(): Doc {
    const base = createDocument('t');
    const make = (name: string, n: number, i: number): Doc['timelines'][number] => ({ name, layers: [{ ...createLayer(1), keyframes: [{ ...blankKeyframe(0, n), shape: rect(10 + 100 * i, 10, 60 + 100 * i, 60) }] }] });
    return { ...base, timelines: [make('Scene 1', 3, 0), { name: 'Vazia', layers: [] as Layer[] }, make('Scene 3', 2, 2)] };
  }
  /** Os valores yielded e o filme do return. */
  function drain(doc: Doc, opts: SwfBuildOptions = OPTS): { yielded: number[]; movie: SwfMovie } {
    const it = buildSwfMovieSteps(doc, opts);
    const yielded: number[] = [];
    for (;;) {
      const step = it.next();
      if (step.done) return { yielded, movie: step.value };
      yielded.push(step.value);
    }
  }

  it('buildSwfMovieSteps: um passo por quadro do filme (todas as cenas) e o mesmo filme do buildSwfMovie; acerto no memo sem passo', () => {
    const doc = threeScenes();
    const first = drain(doc);
    expect(first.yielded).toEqual([1, 2, 3, 4, 5, 6]);
    // O filme do dreno é o que o buildSwfMovie devolve (um acerto no memo: o mesmo objeto) e, montado do zero, é igual quadro a quadro.
    expect(buildSwfMovie(doc, OPTS)).toBe(first.movie);
    const fresh = buildSwfMovie(threeScenes(), OPTS);
    expect(fresh.frames).toEqual(first.movie.frames);
    expect(fresh.scenes).toEqual(first.movie.scenes);
    expect([...fresh.definitions.entries()]).toEqual([...first.movie.definitions.entries()]);
    // Acerto no memo: nenhum passo, o mesmo objeto.
    const again = drain(doc);
    expect(again.yielded).toEqual([]);
    expect(again.movie).toBe(first.movie);
  });

  it('o passo conta o quadro do filme, não o de dentro do sprite; documento vazio dá um passo', () => {
    expect(drain(instanceScene('movieClip')).yielded).toEqual([1]);
    expect(drain(createDocument('x')).yielded).toEqual([1]);
    expect(drain(docOf([layerOf(1, rect(0, 0, 10, 10), 4)])).yielded).toEqual([1, 2, 3, 4]);
  });

  it('o filme só entra no memo no fim: um gerador parado no meio não deixa filme pela metade', () => {
    const doc = threeScenes();
    const it = buildSwfMovieSteps(doc, OPTS);
    it.next();
    it.next();
    // Quem pede o filme completo com o outro parado monta o seu, inteiro.
    expect(buildSwfMovie(doc, OPTS).frames).toHaveLength(6);
  });

  it('não muta o documento', () => {
    const doc = threeScenes();
    const before = JSON.stringify(doc);
    drain(doc);
    expect(JSON.stringify(doc)).toBe(before);
  });
});
