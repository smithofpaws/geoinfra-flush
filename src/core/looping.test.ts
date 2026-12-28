import { describe, expect, it } from 'vitest';
import { firstRangeFrame } from './looping';
import { IDENTITY } from './affine';
import { FACTORY_CLASSIC, blankKeyframe, createLayer, keyframeAt, withTweenPart, type ClassicTweenOptions, type Doc, type FrameContent, type FrameElement, type InstanceRef, type Keyframe, type Layer, type SymbolItem } from './document';
import { hitsGroup, groupBounds, groupTouchesRect, instanceBounds, isLoopBlank, placedElement } from './group';
import {
  continueLooping,
  instanceSizeBox,
  loopElement,
  loopKeyframe,
  shownLayerAt,
  shownSymbolFrame,
  stageShownDoc,
  symbolFrameContent,
  synchronizeLayer,
  symbolFrameCount,
  buttonStateElement,
  buttonStateFrame,
} from './looping';
import { loopingSceneOf } from './loopingScenario';
import { emptyShape, rectangleShape, type Shape } from './shape';
import { curveSeg } from './geometry';
import type { Matrix } from './affine';
import { tweenedShapeAt } from './shapeTween';
import { symbolContent } from './symbol';

const COLORS = ['#ff0000', '#ff8000', '#e0e000', '#00c000', '#00c0c0', '#0000ff', '#8000ff', '#ff00ff', '#804000', '#000000'];

/** O símbolo Num de `n` quadros (um bloco 16×40 por quadro, em x = 18k) e uma instância dele no keyframe `1..duration`. */
function numJson(n: number, instance: Record<string, unknown>, duration = 12) {
  const blocks = Array.from({ length: n }, (_, k) => ({ start: k + 1, duration: 1, elements: [{ type: 'shape', raw: `${18 * k} 0 16 40 1 0 0 1 8 20` }] }));
  return {
    colors: COLORS,
    keyframes: [{ start: 1, duration, elements: [{ type: 'instance', raw: '100 100 100 40 1 0 0 1 100 100', symbol: 'Num', symbolType: 'graphic', itemType: 'graphic', ...instance }] }],
    symbols: [{ name: 'Num', itemType: 'graphic', layers: [{ name: 'Layer 1', keyframes: blocks }] }],
  };
}
const sceneOf = (instance: Record<string, unknown> = {}, n = 5, duration = 12): Doc => loopingSceneOf(numJson(n, instance, duration));
const instanceAt = (doc: Doc, frame = 0): FrameElement => keyframeAt(doc.timelines[0]!.layers[0]!, frame)!.elements[0]!;
/** O número do bloco (1..n) que o elemento mostra: o x do primeiro bloco do conteúdo dele, a partir do registro. */
const blockOf = (e: FrameElement): number | null => {
  const b = groupBounds(e);
  return b ? Math.round((b.minX - (e.matrix?.tx ?? 0)) / 18) + 1 : null;
};

describe('looping: a regra pura do quadro mostrado', () => {
  it('shownSymbolFrame: Loop (f + o) mod N, Play Once min(f + o, N − 1), Single Frame f e null além do fim; Movie Clip e Button 0', () => {
    const ref = (over: Partial<InstanceRef>): InstanceRef => ({ symbolId: 's', type: 'graphic', ...over });
    expect([0, 1, 2, 3, 4, 5].map((o) => shownSymbolFrame(ref({ firstFrame: 2 }), 4, o))).toEqual([2, 3, 0, 1, 2, 3]);
    expect([0, 1, 2, 3, 4].map((o) => shownSymbolFrame(ref({ loop: 'playOnce', firstFrame: 2 }), 4, o))).toEqual([2, 3, 3, 3, 3]);
    expect([0, 1, 9].map((o) => shownSymbolFrame(ref({ loop: 'singleFrame', firstFrame: 2 }), 4, o))).toEqual([2, 2, 2]);
    expect(shownSymbolFrame(ref({ loop: 'singleFrame', firstFrame: 4 }), 4, 0)).toBeNull();
    expect(shownSymbolFrame(ref({ firstFrame: 14 }), 10, 0)).toBe(4);
    expect(shownSymbolFrame(ref({ loop: 'playOnce', firstFrame: 14 }), 10, 3)).toBe(9);
    expect(shownSymbolFrame(ref({ type: 'movieClip', firstFrame: 2 }), 4, 3)).toBe(0);
    expect(shownSymbolFrame(ref({ type: 'button' }), 4, 3)).toBe(0);
    expect(shownSymbolFrame(ref({}), 1, 7)).toBe(0);
  });

  it('symbolFrameContent: camada mais curta não entra, aninhado usa o quadro de fora menos o começo do keyframe, quadro 0 é o mesmo objeto do symbolContent', () => {
    const doc = sceneOf({}, 5);
    const num = doc.library![0]!;
    expect(symbolFrameCount(num)).toBe(5);
    expect(symbolFrameContent(num, 0, doc.library!)).toBe(symbolContent(num));
    expect(symbolFrameContent(num, 3, doc.library!)).toBe(symbolFrameContent(num, 3, doc.library!));
    expect(groupBounds({ kind: 'group', ...symbolFrameContent(num, 3, doc.library!) })).toMatchObject({ minX: 54, maxX: 70 });
    // Duas camadas de tamanhos diferentes: a curta não aparece depois do fim dela.
    const layers = loopingSceneOf({
      colors: COLORS,
      keyframes: [{ start: 1, duration: 8, elements: [{ type: 'instance', raw: '100 100 200 56 1 0 0 1 100 100', symbol: 'Lay', symbolType: 'graphic', itemType: 'graphic' }] }],
      symbols: [
        {
          name: 'Lay',
          itemType: 'graphic',
          layers: [
            { name: 'bar', keyframes: [{ start: 1, duration: 7, elements: [{ type: 'shape', raw: '0 50 200 6 1 0 0 1 100 53' }] }] },
            { name: 'Layer 1', keyframes: [1, 2, 3, 4].map((s) => ({ start: s, duration: 1, elements: [{ type: 'shape', raw: `${18 * (s - 1)} 0 16 40 1 0 0 1 8 20` }] })) },
          ],
        },
      ],
    });
    const lay = layers.library![0]!;
    expect(symbolFrameCount(lay)).toBe(7);
    // Quadro 5 (índice 4): só a barra, a camada curta já acabou.
    expect(symbolFrameContent(lay, 4, layers.library!).elements.length + symbolFrameContent(lay, 4, layers.library!).shape.edges.length).toBeGreaterThan(0);
    expect(groupBounds({ kind: 'group', ...symbolFrameContent(lay, 4, layers.library!) })).toMatchObject({ minY: 50, maxY: 56 });
    // Aninhado: Outer mostra Num com o quadro do Outer menos o começo do keyframe.
    const nested = loopingSceneOf({
      colors: COLORS,
      keyframes: [{ start: 1, duration: 8, elements: [{ type: 'instance', raw: '100 100 52 40 1 0 0 1 100 100', symbol: 'Outer', symbolType: 'graphic', itemType: 'graphic', firstFrame: 1 }] }],
      symbols: [
        { name: 'Outer', itemType: 'graphic', layers: [{ name: 'Layer 1', keyframes: [{ start: 1, duration: 3, elements: [{ type: 'instance', raw: '0 0 52 40 1 0 0 1 0 0', symbol: 'Num', symbolType: 'graphic', itemType: 'graphic', loop: 'play once', firstFrame: 1 }] }] }] },
        numJson(5, {}).symbols[0]!,
      ],
    });
    const outer = nested.library!.find((i) => i.name === 'Outer')!;
    // Outer em Loop First 2: o quadro da cena 0 mostra o índice 1 do Outer, onde Num (Play Once, First 2, começo do keyframe 0) está em 1 + 1.
    expect(blockOf(loopElement(instanceAt(nested, 0), 0, nested.library!))).toBe(3);
    expect(blockOf(loopElement(instanceAt(nested, 0), 1, nested.library!))).toBe(4);
    expect(symbolFrameCount(outer)).toBe(3);
  });

  it('loopElement: pivot fixo, vazio além do fim marcado (não desenha, o clique não pega, retângulo pelo registro)', () => {
    const doc = sceneOf({ firstFrame: 1 }, 5);
    const stored = instanceAt(doc);
    const shown = loopElement(stored, 2, doc.library!);
    expect(blockOf(shown)).toBe(4);
    expect(shown.pivot).toEqual(stored.pivot ?? shown.pivot);
    expect(loopElement(stored, 2, doc.library!).pivot).toEqual(loopElement(stored, 0, doc.library!).pivot);
    expect(loopElement(stored, 2, doc.library!)).toBe(loopElement(stored, 2, doc.library!));
    // O mesmo objeto quando o quadro mostrado é o guardado.
    const first = sceneOf({}, 5);
    expect(loopElement(instanceAt(first), 0, first.library!)).toBe(instanceAt(first));
    // Single Frame além do fim.
    const beyond = sceneOf({ loop: 'single frame', firstFrame: 7 }, 5);
    const blank = loopElement(instanceAt(beyond), 3, beyond.library!);
    expect(isLoopBlank(blank)).toBe(true);
    expect(blank.shape.edges).toHaveLength(0);
    expect(hitsGroup(blank, [108, 120], 4)).toBe(false);
    expect(groupTouchesRect(blank, { left: 90, top: 90, right: 110, bottom: 110 })).toBe(true);
    expect(instanceBounds(blank)).toBeNull();
  });

  it('stageShownDoc: troca só o conteúdo das instâncias, desenho solto e índices iguais, o mesmo doc sem nada a trocar, o mesmo objeto no mesmo quadro; meio de Classic Tween com partida e chegada no quadro delas', () => {
    const doc = sceneOf({ firstFrame: 1 }, 5);
    const view = stageShownDoc(doc, 3);
    const key = keyframeAt(view.timelines[0]!.layers[0]!, 3)!;
    const orig = keyframeAt(doc.timelines[0]!.layers[0]!, 3)!;
    expect(key.shape).toBe(orig.shape);
    expect(key.elements).toHaveLength(orig.elements.length);
    expect(key.elements[0]!.instance).toBe(orig.elements[0]!.instance);
    expect(key.elements[0]!.matrix).toBe(orig.elements[0]!.matrix);
    expect(blockOf(key.elements[0]!)).toBe(5);
    expect(view.library).toBe(doc.library);
    expect(stageShownDoc(doc, 3)).toBe(view);
    // O documento de entrada não muda.
    expect(blockOf(orig.elements[0]!)).toBe(1);
    // Nada a trocar: Movie Clip.
    const mc = sceneOf({ symbolType: 'movieClip' }, 5);
    expect(stageShownDoc(mc, 3)).toBe(mc);
    // Meio de um Classic Tween: a partida usa o Looping dela contado da partida (Single Frame 3 até a chegada) e a chegada o dela.
    const tween = loopingSceneOf({
      ...numJson(10, {}),
      keyframes: [
        { start: 1, duration: 4, tweenType: 'motion', elements: [{ type: 'instance', raw: '100 100 16 40 1 0 0 1 100 100', symbol: 'Num', symbolType: 'graphic', itemType: 'graphic', loop: 'single frame', firstFrame: 2 }] },
        { start: 5, duration: 4, elements: [{ type: 'instance', raw: '200 100 178 40 1 0 0 1 200 100', symbol: 'Num', symbolType: 'graphic', itemType: 'graphic', firstFrame: 6 }] },
      ],
    });
    const layer = tween.timelines[0]!.layers[0]!;
    const blocks = (frame: number) => (shownLayerAt(layer, frame, tween.library!) as unknown as { elements: FrameElement[] }).elements.map(blockOf);
    expect(blocks(1)).toEqual([3]);
    expect(blocks(2)).toEqual([3]);
    expect(blocks(4)).toEqual([7]);
    expect(blocks(6)).toEqual([9]);
    const shownTween = stageShownDoc(tween, 2).timelines[0]!.layers[0]!;
    expect(keyframeAt(shownTween, 2)!.elements[0]!.instance).toBe(instanceAt(tween, 0).instance);
  });

  it('continueLooping: Loop, Play Once e Single Frame; com Sync sem voltar; Movie Clip e Button iguais; grupo comum por dentro', () => {
    const ref = (over: Record<string, unknown>) => instanceAt(sceneOf(over, 10));
    const lib = sceneOf({}, 10).library!;
    const ff = (e: FrameElement) => e.instance!.firstFrame;
    expect(ff(continueLooping(ref({ firstFrame: 2 }), 7, lib))).toBe(9);
    expect(ff(continueLooping(ref({ firstFrame: 2 }), 8, lib))).toBeUndefined();
    expect(ff(continueLooping(ref({ firstFrame: 2 }), 9, lib))).toBe(1);
    expect(ff(continueLooping(ref({ loop: 'play once', firstFrame: 7 }), 5, lib))).toBe(9);
    const single = ref({ loop: 'single frame', firstFrame: 4 });
    expect(continueLooping(single, 6, lib)).toBe(single);
    expect(ff(continueLooping(ref({ loop: 'play once', firstFrame: 4 }), 8, lib, true))).toBe(12);
    expect(ff(continueLooping(ref({ firstFrame: 4 }), 8, lib, true))).toBe(12);
    expect(continueLooping(single, 8, lib, true)).toBe(single);
    const mc = ref({ symbolType: 'movieClip', firstFrame: 3 });
    expect(continueLooping(mc, 4, lib)).toBe(mc);
    const group: FrameElement = { kind: 'group', shape: { edges: [] }, elements: [ref({ firstFrame: 2 })] };
    expect(continueLooping(group, 3, lib).elements[0]!.instance!.firstFrame).toBe(5);
    // Não muta.
    expect(ff(ref({ firstFrame: 2 }))).toBe(2);
  });

  it('instanceSizeBox: união em Loop e Play Once, quadro f em Single Frame, null além do fim, quadro 1 no Button', () => {
    const lib = (over: Record<string, unknown>) => {
      const d = sceneOf(over, 10);
      return { e: instanceAt(d), library: d.library! };
    };
    const loop = lib({ firstFrame: 4 });
    expect(instanceSizeBox(loop.e, loop.library)).toEqual({ minX: 100, minY: 100, maxX: 278, maxY: 140 });
    const once = lib({ loop: 'play once', firstFrame: 4 });
    expect(instanceSizeBox(once.e, once.library)).toEqual({ minX: 100, minY: 100, maxX: 278, maxY: 140 });
    const single = lib({ loop: 'single frame', firstFrame: 2 });
    expect(instanceSizeBox(single.e, single.library)).toEqual({ minX: 136, minY: 100, maxX: 152, maxY: 140 });
    const beyond = lib({ loop: 'single frame', firstFrame: 10 });
    expect(instanceSizeBox(beyond.e, beyond.library)).toBeNull();
    const btn = lib({ symbolType: 'button', firstFrame: 3 });
    expect(instanceSizeBox(btn.e, btn.library)).toEqual({ minX: 100, minY: 100, maxX: 116, maxY: 140 });
    expect(instanceSizeBox({ kind: 'group', shape: { edges: [] }, elements: [] }, [])).toBeNull();
  });

  it('loopKeyframe: o mesmo keyframe sem nada a trocar, shape igual', () => {
    const doc = sceneOf({ firstFrame: 3 }, 5);
    const k = keyframeAt(doc.timelines[0]!.layers[0]!, 0)!;
    const shown = loopKeyframe(k, 1, doc.library!);
    expect(shown).not.toBe(k);
    expect(shown.shape).toBe(k.shape);
    expect(loopKeyframe(k, 0, doc.library!)).toBe(loopKeyframe(k, 0, doc.library!));
    const plain = sceneOf({}, 5);
    const pk = keyframeAt(plain.timelines[0]!.layers[0]!, 0)!;
    expect(loopKeyframe(pk, 0, plain.library!)).toBe(pk);
  });

  it('buttonStateFrame e buttonStateElement: estado que falta = último quadro; o pivot não muda', () => {
    expect(['up', 'over', 'down', 'hit'].map((s) => buttonStateFrame(s as 'up', 4))).toEqual([0, 1, 2, 3]);
    expect(['up', 'over', 'down', 'hit'].map((s) => buttonStateFrame(s as 'up', 2))).toEqual([0, 1, 1, 1]);
    expect(['up', 'over', 'down', 'hit'].map((s) => buttonStateFrame(s as 'up', 1))).toEqual([0, 0, 0, 0]);
    const doc = sceneOf({ symbolType: 'button' }, 4);
    const e = instanceAt(doc);
    expect(buttonStateElement(e, 'up', doc.library!)).toBe(e);
    const over = buttonStateElement(e, 'over', doc.library!);
    expect(blockOf(over)).toBe(2);
    expect(over.pivot).toEqual(buttonStateElement(e, 'down', doc.library!).pivot);
    expect(placedElement(e).matrix).toBeUndefined();
    expect(IDENTITY.a).toBe(1);
  });
});

describe('synchronizeLayer: o First que continua a sequência', () => {
  const sym = (n: number): SymbolItem => ({ id: 'g', name: 'G', symbolType: 'graphic', timeline: { name: 'G', layers: [{ ...createLayer(1), keyframes: [blankKeyframe(0, n)] }] } });
  const inst = (over: Partial<InstanceRef> = {}): FrameElement => ({ kind: 'group', shape: { edges: [] }, elements: [], instance: { symbolId: 'g', type: 'graphic', ...over } });
  const kf = (start: number, duration: number, e: FrameElement, tween: 'classic' | 'shape' | 'none' = 'classic', classic?: Partial<ClassicTweenOptions>): Keyframe => {
    const base: Keyframe = { ...blankKeyframe(start, duration), elements: [e] };
    // Sync desligado (como as cenas syn-*): de fábrica ele vem ligado, e com ele o Synchronize não muda nada.
    return tween === 'none' ? base : withTweenPart(base, { tween, classic: { ...FACTORY_CLASSIC, sync: false, ...classic } });
  };
  const layerOf = (...keyframes: Keyframe[]): Layer => ({ ...createLayer(1), keyframes });
  const firsts = (l: Layer): (number | undefined)[] => l.keyframes.map((k) => k.elements[0]?.instance?.firstFrame);
  const modes = (l: Layer): (string | undefined)[] => l.keyframes.map((k) => k.elements[0]?.instance?.loop);

  it('(First + duração) mod N em cadeia: a chegada já atualizada é a partida do par seguinte (0, 2, 4 com trechos de 7 e N = 5)', () => {
    const l = layerOf(kf(0, 7, inst()), kf(7, 7, inst()), kf(14, 7, inst({ loop: 'playOnce' })), kf(21, 1, inst(), 'none'));
    const out = synchronizeLayer(l, 0, 3, [sym(5)]);
    expect(firsts(out)).toEqual([undefined, 2, 4, 1]);
    // Só o First muda: Looping, símbolo e o resto da instância ficam; o que não muda é o mesmo objeto.
    expect(modes(out)).toEqual([undefined, undefined, 'playOnce', undefined]);
    expect(out.keyframes[0]).toBe(l.keyframes[0]);
    expect(l.keyframes[1]!.elements[0]!.instance!.firstFrame).toBeUndefined();
  });

  it('Play Once na partida também é mod (1 + 7 = 3 com N = 5, não 5) e First 0 tira a chave', () => {
    const l = layerOf(kf(0, 7, inst({ loop: 'playOnce', firstFrame: 1 })), kf(7, 7, inst({ firstFrame: 4 })));
    expect(firsts(synchronizeLayer(l, 0, 1, [sym(5)]))).toEqual([1, 3]);
    const zero = layerOf(kf(0, 5, inst()), kf(5, 5, inst({ firstFrame: 3 })));
    const out = synchronizeLayer(zero, 0, 1, [sym(5)]);
    expect(out.keyframes[1]!.elements[0]!.instance).toEqual({ symbolId: 'g', type: 'graphic' });
  });

  it('Single Frame, Movie Clip, símbolos diferentes, sem tween, Shape Tween, Sync ligado e símbolo ausente: nada muda (o mesmo layer)', () => {
    const lib = [sym(5), { ...sym(5), id: 'h', name: 'H' }];
    const cases: Layer[] = [
      layerOf(kf(0, 7, inst({ loop: 'singleFrame', firstFrame: 1 })), kf(7, 7, inst())),
      layerOf(kf(0, 7, inst()), kf(7, 7, inst({ loop: 'singleFrame' }))),
      layerOf(kf(0, 7, inst({ type: 'movieClip' })), kf(7, 7, inst({ type: 'movieClip' }))),
      layerOf(kf(0, 7, inst()), kf(7, 7, inst({ symbolId: 'h' }))),
      layerOf(kf(0, 7, inst(), 'none'), kf(7, 7, inst())),
      layerOf(kf(0, 7, inst(), 'shape'), kf(7, 7, inst())),
      layerOf(kf(0, 7, inst(), 'classic', { sync: true }), kf(7, 7, inst())),
      layerOf(kf(0, 7, inst({ symbolId: 'x' })), kf(7, 7, inst({ symbolId: 'x' }))),
    ];
    for (const l of cases) expect(synchronizeLayer(l, 0, 1, lib)).toBe(l);
    // Já no valor certo: também o mesmo layer.
    const ok = layerOf(kf(0, 7, inst()), kf(7, 7, inst({ firstFrame: 2 })));
    expect(synchronizeLayer(ok, 0, 1, lib)).toBe(ok);
  });

  it('só os pares dentro do intervalo tocado; um par de fora não muda', () => {
    const l = layerOf(kf(0, 3, inst()), kf(3, 3, inst()), kf(6, 3, inst()));
    expect(firsts(synchronizeLayer(l, 1, 2, [sym(5)]))).toEqual([undefined, undefined, 3]);
    expect(synchronizeLayer(l, 1, 1, [sym(5)])).toBe(l);
  });

  it('quadro do meio depois do Synchronize mostra o que o F6 gravaria (a sequência contínua)', () => {
    const l = layerOf(kf(0, 7, inst()), kf(7, 7, inst()));
    const out = synchronizeLayer(l, 0, 1, [sym(5)]);
    // O F6 no quadro 7 (offset 7) da partida grava o mesmo First que o Synchronize pôs na chegada.
    expect(continueLooping(l.keyframes[0]!.elements[0]!, 7, [sym(5)]).instance!.firstFrame).toBe(out.keyframes[1]!.elements[0]!.instance!.firstFrame);
  });
});

describe('máscara dentro de símbolo no quadro mostrado', () => {
  it('symbolFrameContent junta a máscara do quadro como o symbolContent', () => {
    const box = (x: number) => rectangleShape({ left: x, top: 0, right: x + 10, bottom: 10 }, { color: '#ff0000' }, null);
    // Uma Mask de 6 quadros e uma mascarada com dois keyframes (quadros 0 a 2 e 3 a 5): cada quadro mostra o keyframe dele.
    const mask: Layer = { ...createLayer(2), id: 'M', name: 'M', layerType: 'mask', keyframes: [{ ...blankKeyframe(0, 6), shape: box(0) }] };
    const masked: Layer = { ...createLayer(1), id: 'A', name: 'A', layerType: 'masked', parentId: 'M', keyframes: [{ ...blankKeyframe(0, 3), shape: box(20) }, { ...blankKeyframe(3, 3), shape: box(40) }] };
    const item: SymbolItem = { id: 'sym-1', name: 'S', symbolType: 'graphic', timeline: { name: 'S', layers: [mask, masked] } };
    const library = [item];
    // O quadro 0 sem nada mudando é o mesmo objeto do symbolContent (com o grupo masking).
    const first = symbolFrameContent(item, 0, library);
    expect(first).toBe(symbolContent(item));
    expect(first.elements).toHaveLength(1);
    expect(first.elements[0]!.masking).toBe(true);
    expect(first.elements[0]!.elements.map((g) => g.shape)).toEqual([masked.keyframes[0]!.shape, mask.keyframes[0]!.shape]);
    // O quadro 4 mostra o segundo keyframe da mascarada, e a máscara continua por último.
    const later = symbolFrameContent(item, 4, library);
    expect(later.elements).toHaveLength(1);
    expect(later.elements[0]!.masking).toBe(true);
    expect(later.elements[0]!.elements.map((g) => g.shape)).toEqual([masked.keyframes[1]!.shape, mask.keyframes[0]!.shape]);
    // A camada sem keyframe no quadro não entra: sem a mascarada nada é recortado (o conteúdo é o da máscara, sozinha).
    const short: SymbolItem = { ...item, timeline: { name: 'S', layers: [mask, { ...masked, keyframes: [{ ...blankKeyframe(0, 2), shape: box(20) }] }] } };
    const after = symbolFrameContent(short, 4, [short]);
    expect(after.elements).toEqual([]);
    expect(after.shape).toBe(mask.keyframes[0]!.shape);
    // A instância que mostra o quadro 4 leva o conteúdo montado.
    const shown = loopElement({ kind: 'group', shape: first.shape, elements: [...first.elements], instance: { symbolId: 'sym-1', type: 'graphic' } }, 4, library);
    expect(shown.elements[0]!.masking).toBe(true);
    expect(shown.elements[0]!.elements[0]!.shape).toBe(masked.keyframes[1]!.shape);
  });
});

describe('o símbolo com tween dentro mostra o quadro interpolado', () => {
  const box = (x: number, y = 0): Shape => rectangleShape({ left: x, top: y, right: x + 10, bottom: y + 10 }, { color: '#ff0000' }, null);
  const place = (tx: number): Matrix => ({ ...IDENTITY, tx });
  const at = (start: number, duration: number, shape: Shape, elements: readonly FrameElement[] = [], extra: Partial<Keyframe> = {}): Keyframe => ({ ...blankKeyframe(start, duration), shape, elements: [...elements], ...extra });
  const layerWith = (id: number, keyframes: readonly Keyframe[], extra: Partial<Layer> = {}): Layer => ({ ...createLayer(id), keyframes: [...keyframes], ...extra });
  const item = (id: string, symbolType: 'graphic' | 'movieClip' | 'button', ...layers: Layer[]): SymbolItem => ({ id, name: id, symbolType, timeline: { name: id, layers } });
  const grouped = (tx: number): FrameElement => ({ kind: 'group', shape: box(0), elements: [], drawingObject: true, matrix: place(tx), pivot: [5, 5] });
  const inst = (symbolId: string, tx = 0, ref: Partial<InstanceRef> = {}): FrameElement => ({ kind: 'group', shape: emptyShape(), elements: [], instance: { symbolId, type: 'graphic', ...ref }, matrix: place(tx), pivot: [0, 0] });
  /** Um quadrado que vai de x = 0 a x = `to` em `n` quadros (chegada no último). */
  const walk = (n: number, to: number, extra: Partial<Keyframe> = {}): Layer => layerWith(1, [at(0, n - 1, emptyShape(), [grouped(0)], { tween: 'classic', ...extra }), at(n - 1, 1, emptyShape(), [grouped(to)])]);
  const xOf = (content: FrameContent): number => Math.round(groupBounds({ kind: 'group', ...content })!.minX * 100) / 100;
  const shownAt = (s: SymbolItem, i: number, library: readonly SymbolItem[] = [s]) => symbolFrameContent(s, i, library);

  it('Classic Tween com Ease', () => {
    const s = item('s', 'graphic', walk(5, 80));
    expect([0, 1, 2, 3, 4].map((i) => xOf(shownAt(s, i)))).toEqual([0, 20, 40, 60, 80]);
    const eased = item('e', 'graphic', walk(5, 80, { ease: 100 }));
    expect(xOf(shownAt(eased, 2))).toBe(60);
  });

  it('Classic Tween com guia: o quadro do meio sai da reta', () => {
    const guideShape: Shape = { edges: [{ seg: curveSeg([5, 5], [45, 85], [85, 5]), left: null, right: null, stroke: { color: '#000000', thickness: 1 } }] };
    const guide = layerWith(2, [at(0, 5, guideShape)], { layerType: 'guide' });
    const guided = { ...walk(5, 80), layerType: 'guided' as const, parentId: guide.id };
    const s = item('g', 'graphic', guide, guided);
    const free = item('f', 'graphic', walk(5, 80));
    // A camada guiada é a de baixo: o primeiro grupo do conteúdo (a guia continua desenhada na instância).
    const middle = groupBounds(shownAt(s, 2).elements[0]!)!.minY;
    expect(middle).toBeCloseTo(groupBounds({ kind: 'group', ...shownAt(free, 2) })!.minY + 40, 0);
  });

  it('Graphic aninhado com tween nos dois: o de dentro mostra o quadro dele e depois é interpolado', () => {
    const inner = item('in', 'graphic', walk(5, 80));
    const outer = item('out', 'graphic', layerWith(1, [at(0, 4, emptyShape(), [inst('in', 0)], { tween: 'classic' }), at(4, 1, emptyShape(), [inst('in', 100)])]));
    expect(xOf(shownAt(outer, 2, [inner, outer]))).toBe(50 + 40);
  });

  it('cadeia de Classic Tweens', () => {
    const s = item('c', 'graphic', layerWith(1, [at(0, 2, emptyShape(), [grouped(0)], { tween: 'classic' }), at(2, 2, emptyShape(), [grouped(40)], { tween: 'classic' }), at(4, 1, emptyShape(), [grouped(20)])]));
    expect([0, 1, 2, 3, 4].map((i) => xOf(shownAt(s, i)))).toEqual([0, 20, 40, 30, 20]);
  });

  it('mascarada com tween dentro do grupo da máscara', () => {
    const mask = layerWith(2, [at(0, 5, box(0))], { layerType: 'mask' });
    const s = item('m', 'graphic', mask, { ...walk(5, 80), layerType: 'masked', parentId: mask.id });
    const content = shownAt(s, 2);
    expect(content.elements[0]!.masking).toBe(true);
    expect(xOf(content.elements[0]!.elements[0]!)).toBe(40);
  });

  it('tween quebrado fica parado na partida', () => {
    const s = item('q', 'graphic', layerWith(1, [at(0, 5, emptyShape(), [grouped(7)], { tween: 'classic' })]));
    expect(xOf(shownAt(s, 3))).toBe(7);
    const shape = item('qs', 'graphic', layerWith(1, [at(0, 5, box(3), [], { tween: 'shape' })]));
    expect(shownAt(shape, 3).shape).toBe(shape.timeline.layers[0]!.keyframes[0]!.shape);
  });

  it('Shape Tween: a forma do quadro do meio, sem elementos', () => {
    const s = item('sh', 'graphic', layerWith(1, [at(0, 4, box(0), [], { tween: 'shape' }), at(4, 1, box(80))]));
    const content = shownAt(s, 2);
    expect(content.elements).toEqual([]);
    expect(xOf(content)).toBe(40);
    expect(content.shape).toBe(tweenedShapeAt(s.timeline.layers[0]!, 2));
  });

  it('Single Frame num quadro do meio; Movie Clip e Button no quadro 1', () => {
    const s = item('s', 'graphic', walk(5, 80));
    expect(xOf({ shape: emptyShape(), elements: [loopElement(inst('s', 0, { loop: 'singleFrame', firstFrame: 3 }), 9, [s])] })).toBe(60);
    for (const type of ['movieClip', 'button'] as const) {
      const clip = item(type, type, walk(5, 80));
      const e = { ...inst(type, 0, { type }), ...shownAt(clip, 0) };
      expect(loopElement(e, 3, [clip])).toBe(e);
    }
  });

  it('quadro 0 é o mesmo objeto de symbolContent, chamadas repetidas devolvem o mesmo objeto e o documento não muda', () => {
    const s = item('s', 'graphic', walk(5, 80));
    const library = [s];
    const before = JSON.stringify(s);
    expect(shownAt(s, 0, library)).toBe(symbolContent(s));
    expect(shownAt(s, 2, library)).toBe(shownAt(s, 2, library));
    expect(instanceSizeBox(inst('s'), library)).toMatchObject({ minX: 0, maxX: 90 });
    expect(instanceSizeBox(inst('s', 0, { loop: 'singleFrame', firstFrame: 2 }), library)).toMatchObject({ minX: 40, maxX: 50 });
    expect(JSON.stringify(s)).toBe(before);
  });

  it('desempenho: Shape Tween de 2000 arestas em 100 quadros e Classic Tween com alfa de 500 arestas em 500 quadros', () => {
    const many = (n: number, x: number): Shape => {
      const edges = Array.from({ length: n / 4 }, (_, i) => rectangleShape({ left: x + (i % 25) * 12, top: Math.floor(i / 25) * 12, right: x + (i % 25) * 12 + 10, bottom: Math.floor(i / 25) * 12 + 10 }, { color: '#ff0000' }, null).edges).flat();
      return { edges };
    };
    const shape = item('big', 'graphic', layerWith(1, [at(0, 99, many(2000, 0), [], { tween: 'shape' }), at(99, 1, many(2000, 40))]));
    let start = performance.now();
    for (let i = 0; i < 100; i++) symbolFrameContent(shape, i, [shape]);
    instanceSizeBox(inst('big'), [shape]);
    expect(performance.now() - start).toBeLessThan(3000);
    const faded: FrameElement = { kind: 'group', shape: many(500, 0), elements: [], instance: { symbolId: 'x', type: 'graphic' }, matrix: IDENTITY, pivot: [0, 0] };
    const tween = item('fade', 'graphic', layerWith(1, [at(0, 499, emptyShape(), [faded], { tween: 'classic' }), at(499, 1, emptyShape(), [{ ...faded, colorEffect: { kind: 'alpha', alpha: 0 } } as FrameElement])]));
    start = performance.now();
    for (let i = 0; i < 500; i++) symbolFrameContent(tween, i, [tween]);
    instanceSizeBox(inst('fade'), [tween]);
    expect(performance.now() - start).toBeLessThan(3000);
  });
});

const keyframe0 = (start: number, duration: number): Keyframe => ({ ...blankKeyframe(start), duration });

describe('o quadro mostrado num intervalo de vários quadros', () => {
  it('firstRangeFrame e o intervalo do quadro mostrado: cada keyframe com o símbolo no primeiro quadro dele no intervalo, em Loop, Play Once e Single Frame', () => {
    const range = { start: 3, end: 30 };
    expect(firstRangeFrame(keyframe0(0, 6), range)).toBe(3);
    expect(firstRangeFrame(keyframe0(6, 6), range)).toBe(6);
    // First = 2: [modo, bloco no keyframe de 0 (primeiro quadro no intervalo: 3), bloco no de 6]
    for (const [loop, first, second] of [['loop', 4, 1], ['play once', 4, 1], ['single frame', 1, 1]] as const) {
      const base = sceneOf({ loop }, 5, 6);
      const t = base.timelines[0]!;
      const k = t.layers[0]!.keyframes[0]!;
      const doc: Doc = { ...base, timelines: [{ ...t, layers: [{ ...t.layers[0]!, keyframes: [k, { ...k, start: 6 }, { ...k, start: 12 }] }] }] };
      // Cursor no keyframe de 12: os outros dois seguem o intervalo.
      const shown = stageShownDoc(doc, 12, { range }).timelines[0]!.layers[0]!.keyframes;
      expect([blockOf(shown[0]!.elements[0]!), blockOf(shown[1]!.elements[0]!)], loop).toEqual([first, second]);
    }
  });
});
