import { describe, expect, it } from 'vitest';
import {
  FACTORY_CLASSIC,
  isInterpolatedFrame,
  tweenPartOf,
  withTweenPart,
  OUTLINE_COLORS,
  blankKeyframe,
  createDocument,
  createLayer,
  drawOnLayer,
  frameContentAt,
  pickableLayers,
  setFrameContent,
  type GroupElement,
  isBlankKeyframe,
  keyframeAt,
  layerFrameCount,
  timelineFrameCount,
  type Layer,
} from './document';
import { emptyShape, rectangleShape } from './shape';

describe('createDocument', () => {
  it('cria um documento com os padrões do original', () => {
    const doc = createDocument();
    expect(doc).toMatchObject({ name: 'Untitled-1', width: 550, height: 400, frameRate: 24, backgroundColor: '#ffffff' });
    expect(doc.timelines).toHaveLength(1);
    expect(doc.timelines[0]!.name).toBe('Scene 1');
    expect(doc.timelines[0]!.layers.map((l) => l.name)).toEqual(['Layer 1']);
  });

  it('atribui as cores de contorno do original em ciclo de 8', () => {
    const colors = Array.from({ length: 10 }, (_, i) => createLayer(i + 1).outlineColor);
    expect(colors.slice(0, 3)).toEqual(['#4fff4f', '#9933cc', '#ff800a']);
    expect(colors[8]).toBe(colors[0]);
  });

  it('camada nova: tipo normal, no nível de cima, aberta, altura 100% e sem contadores no documento', () => {
    const doc = createDocument();
    expect(doc.timelines[0]!.layers[0]).toMatchObject({ layerType: 'normal', parentId: null, expanded: true, height: 100, visible: true, locked: false, outline: false });
    expect(doc.timelines[0]).not.toHaveProperty('counters');
    expect(OUTLINE_COLORS).toHaveLength(8);
    expect(blankKeyframe(3, 2)).toMatchObject({ start: 3, duration: 2, tween: 'none' });
  });

  it('começa com um keyframe em branco no quadro 1', () => {
    const layer = createDocument().timelines[0]!.layers[0]!;
    expect(layer.keyframes).toHaveLength(1);
    expect(layer.keyframes[0]).toMatchObject({ start: 0, duration: 1, tween: 'none' });
    expect(isBlankKeyframe(layer.keyframes[0]!)).toBe(true);
  });
});

describe('contagem de quadros e keyframes', () => {
  const layer: Layer = {
    ...createDocument().timelines[0]!.layers[0]!,
    keyframes: [
      { start: 0, duration: 10, tween: 'classic', shape: emptyShape(), elements: [] },
      { start: 10, duration: 5, tween: 'none', shape: emptyShape(), elements: [] },
    ],
  };

  it('soma a duração dos keyframes', () => {
    expect(layerFrameCount(layer)).toBe(15);
    expect(timelineFrameCount({ name: 'Scene 1', layers: [layer] })).toBe(15);
  });

  it('encontra o keyframe que vale em cada quadro', () => {
    expect(keyframeAt(layer, 0)?.start).toBe(0);
    expect(keyframeAt(layer, 9)?.start).toBe(0);
    expect(keyframeAt(layer, 10)?.start).toBe(10);
    expect(keyframeAt(layer, 15)).toBeUndefined();
  });
});

describe('pickableLayers', () => {
  const base = createDocument().timelines[0]!.layers[0]!;
  const layers: Layer[] = [
    { ...base, id: 'a', name: 'visível' },
    { ...base, id: 'b', name: 'travada', locked: true },
    { ...base, id: 'c', name: 'escondida', visible: false },
    { ...base, id: 'd', name: 'pasta', layerType: 'folder', keyframes: [] },
    { ...base, id: 'e', name: 'curta', keyframes: [blankKeyframe(0, 1)] },
    { ...base, id: 'f', name: 'outra' },
  ];

  it('pickableLayers: só visíveis, destravadas e com quadro, de cima para baixo', () => {
    expect(pickableLayers({ name: 'Scene 1', layers }, 0)).toEqual([0, 4, 5]);
    // No quadro 3 só quem tem keyframe ali: nenhuma (todas têm um quadro só).
    expect(pickableLayers({ name: 'Scene 1', layers }, 3)).toEqual([]);
  });
});

describe('drawOnLayer', () => {
  const rect = rectangleShape({ left: 0, top: 0, right: 10, bottom: 10 }, { color: '#ff0000' }, null);

  it('funde o desenho no keyframe do quadro, sem alterar o documento original', () => {
    const doc = createDocument();
    const next = drawOnLayer(doc, 0, 0, rect);
    expect(next.timelines[0]!.layers[0]!.keyframes[0]!.shape.edges).toHaveLength(4);
    expect(isBlankKeyframe(doc.timelines[0]!.layers[0]!.keyframes[0]!)).toBe(true);
  });

  it('não desenha em camada travada nem fora dos quadros da camada', () => {
    const doc = createDocument();
    const locked = { ...doc, timelines: [{ ...doc.timelines[0]!, layers: [{ ...doc.timelines[0]!.layers[0]!, locked: true }] }] };
    expect(drawOnLayer(locked, 0, 0, rect)).toBe(locked);
    expect(drawOnLayer(doc, 0, 5, rect)).toBe(doc);
  });
});

describe('grupos no quadro', () => {
  const box = rectangleShape({ left: 0, top: 0, right: 10, bottom: 10 }, { color: '#ff0000' }, null);
  const group: GroupElement = { kind: 'group', shape: box, elements: [] };

  it('frameContentAt/setFrameContent: lê e troca o desenho solto e os elementos do keyframe', () => {
    const doc = createDocument();
    expect(frameContentAt(doc, 0, 0)).toEqual({ shape: emptyShape(), elements: [] });
    const next = setFrameContent(doc, 0, 0, { shape: box, elements: [group] });
    expect(frameContentAt(next, 0, 0)).toEqual({ shape: box, elements: [group] });
    expect(frameContentAt(doc, 0, 0)!.elements).toEqual([]);
    expect(frameContentAt(next, 0, 5)).toBeUndefined();
    expect(setFrameContent(doc, 0, 5, { shape: box, elements: [] })).toBe(doc);
  });

  it('isBlankKeyframe é falso com só um grupo', () => {
    const key = setFrameContent(createDocument(), 0, 0, { shape: emptyShape(), elements: [group] }).timelines[0]!.layers[0]!.keyframes[0]!;
    expect(isBlankKeyframe(key)).toBe(false);
  });
});

describe('isInterpolatedFrame, pickableLayers e TweenPart com Classic Tween', () => {
  const tweened = (tween: 'none' | 'classic' | 'shape'): Layer => {
    const l = createLayer(1);
    return { ...l, keyframes: [{ ...l.keyframes[0]!, duration: 5, tween }, { ...l.keyframes[0]!, start: 5 }] };
  };
  it('o meio de um trecho com Classic ou Shape Tween é interpolado; a partida, a chegada e o trecho comum não', () => {
    for (const kind of ['classic', 'shape'] as const) {
      const l = tweened(kind);
      expect([0, 1, 4, 5].map((f) => isInterpolatedFrame(l, f))).toEqual([false, true, true, false]);
    }
    expect([0, 3].map((f) => isInterpolatedFrame(tweened('none'), f))).toEqual([false, false]);
  });
  it('pickableLayers não pega a camada num quadro do meio de Classic Tween', () => {
    const t = { name: 'Scene 1', layers: [tweened('classic')] };
    expect([0, 2, 5].map((f) => pickableLayers(t, f))).toEqual([[0], [], [0]]);
  });
  it('withTweenPart normaliza: sem Ease 0, Blend Distributive nem classic de fábrica; nada fora do tipo; null tira tudo', () => {
    const base = { ...createLayer(1).keyframes[0]! };
    const shape = withTweenPart(base, { tween: 'shape', ease: 0, blend: 'angular', classic: { ...FACTORY_CLASSIC, times: 2 } });
    expect(shape).toMatchObject({ tween: 'shape', blend: 'angular' });
    expect(shape).not.toHaveProperty('ease');
    expect(shape).not.toHaveProperty('classic');
    expect(withTweenPart(base, { tween: 'classic', classic: FACTORY_CLASSIC })).not.toHaveProperty('classic');
    expect(withTweenPart(base, { tween: 'classic', ease: 20, blend: 'angular', classic: { ...FACTORY_CLASSIC, rotate: 'cw', times: 1 } })).toMatchObject({ tween: 'classic', ease: 20, classic: { rotate: 'cw', times: 1 } });
    const tw = withTweenPart(base, { tween: 'classic', ease: 20, classic: { ...FACTORY_CLASSIC, snap: false } });
    expect(withTweenPart(tw, null)).toEqual({ ...base, tween: 'none' });
    expect(tweenPartOf(tw)).toEqual({ tween: 'classic', ease: 20, classic: { ...FACTORY_CLASSIC, snap: false } });
  });
  it('withTweenPart tira os hints fora do Shape Tween e os mantém no Shape', () => {
    const hints = [{ start: [1, 1] as [number, number], end: [2, 2] as [number, number] }];
    const base = { ...createLayer(1).keyframes[0]!, tween: 'shape' as const, hints };
    expect(withTweenPart(base, { tween: 'shape', ease: 10 }).hints).toEqual(hints);
    for (const part of [null, { tween: 'none' as const }, { tween: 'classic' as const }]) expect(withTweenPart(base, part)).not.toHaveProperty('hints');
  });
});
