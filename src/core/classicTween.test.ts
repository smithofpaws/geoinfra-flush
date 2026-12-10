import { describe, expect, it } from 'vitest';
import { colorTransformOf, type ColorEffect } from './colorEffect';
import {
  classicFractions,
  classicFrameAt,
  classicMatrix,
  classicTweenState,
  colorEffectOfTransform,
  decomposeMatrix,
  interpolatedElementAt,
  lerpColorTransform,
  localPivot,
  rotationDelta,
} from './classicTween';
import { FACTORY_CLASSIC, blankKeyframe, createLayer, withTweenPart, type ClassicTweenOptions, type FrameElement, type Keyframe, type Layer, type Timeline } from './document';
import { rectangleShape, emptyShape } from './shape';
import { gridApply } from './fixedMatrix';

const D = Math.PI / 180;
const box = rectangleShape({ left: 0, top: 0, right: 100, bottom: 60 }, { color: '#3366cc' }, null);

/** Uma instância do símbolo "s" com o conteúdo `box`, matriz e ponto de transformação dados. */
function inst(m: Partial<{ a: number; b: number; c: number; d: number; tx: number; ty: number }> = {}, pivot: [number, number] = [50, 30], effect?: ColorEffect): FrameElement {
  return {
    kind: 'group',
    shape: box,
    elements: [],
    instance: { symbolId: 's', type: 'graphic', ...(effect ? { colorEffect: effect } : {}) },
    matrix: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0, ...m },
    pivot,
  };
}

function layerOf(a: FrameElement | null, b: FrameElement | null, opts: Partial<ClassicTweenOptions> & { ease?: number } = {}, duration = 10): Layer {
  const { ease, ...o } = opts;
  const start: Keyframe = withTweenPart(
    { start: 0, duration, tween: 'none', shape: emptyShape(), elements: a ? [a] : [] },
    { tween: 'classic', ...(ease ? { ease } : {}), classic: { ...FACTORY_CLASSIC, ...o } },
  );
  const keys = [start, ...(b ? [{ ...blankKeyframe(duration), elements: [b] }] : [])];
  return { ...createLayer(1), keyframes: keys };
}

describe('decomposeMatrix e rotationDelta', () => {
  it('rotação pura: sx = sy = 1 e rx = ry; inclinação muda só um dos ângulos', () => {
    const p = decomposeMatrix({ a: Math.cos(30 * D), b: Math.sin(30 * D), c: -Math.sin(30 * D), d: Math.cos(30 * D), tx: 0, ty: 0 });
    expect(p.sx).toBeCloseTo(1);
    expect(p.sy).toBeCloseTo(1);
    expect(p.ry).toBeCloseTo(30 * D);
    expect(p.rx).toBeCloseTo(30 * D);
    const skew = decomposeMatrix({ a: 1, b: 0, c: -Math.tan(20 * D), d: 1, tx: 0, ty: 0 });
    expect(skew.ry).toBe(0);
    expect(skew.rx).toBeCloseTo(Math.atan2(Math.tan(20 * D), 1));
  });

  it('Auto: (−180°, 180°], com 270° vindo −90° e 180° exatos no sentido horário', () => {
    expect(rotationDelta(0, 270 * D, 'auto', 0) / D).toBeCloseTo(-90);
    expect(rotationDelta(0, Math.PI, 'auto', 0)).toBeCloseTo(Math.PI);
    expect(rotationDelta(0, -Math.PI, 'auto', 0)).toBeCloseTo(Math.PI);
    expect(rotationDelta(0, 0, 'auto', 0)).toBe(0);
  });

  it('CW [0°, 360°) mais voltas, CCW (−360°, 0°] menos voltas, None 0', () => {
    expect(rotationDelta(0, 90 * D, 'cw', 2) / D).toBeCloseTo(810);
    expect(rotationDelta(0, 270 * D, 'cw', 1) / D).toBeCloseTo(630);
    expect(rotationDelta(0, 0, 'cw', 1) / D).toBeCloseTo(360);
    expect(rotationDelta(0, 0, 'cw', 0)).toBe(0);
    expect(rotationDelta(0, 90 * D, 'ccw', 1) / D).toBeCloseTo(-630);
    expect(rotationDelta(0, 90 * D, 'ccw', 0) / D).toBeCloseTo(-270);
    expect(rotationDelta(0, 0, 'ccw', 2) / D).toBeCloseTo(-720);
    expect(rotationDelta(0, 90 * D, 'none', 3)).toBe(0);
  });
});

describe('classicMatrix', () => {
  const a = inst({ tx: 100, ty: 100 });
  it('andar: o ponto de transformação anda em linha reta, a–d ficam 1', () => {
    const b = inst({ tx: 300, ty: 200 });
    const m = classicMatrix(a, b, FACTORY_CLASSIC, { position: 0.5, rotation: 0.5, scale: 0.5, color: 0.5, filters: 0.5 });
    expect(m).toEqual({ a: 1, b: 0, c: 0, d: 1, tx: 200, ty: 150 });
  });

  it('escala em linha reta e Scale desligado segura a da partida', () => {
    const b = inst({ a: 2, d: 2, tx: 100, ty: 100 });
    const f = { position: 0.5, rotation: 0.5, scale: 0.5, color: 0.5, filters: 0.5 };
    expect(classicMatrix(a, b, FACTORY_CLASSIC, f).a).toBeCloseTo(1.5, 5);
    expect(classicMatrix(a, b, { ...FACTORY_CLASSIC, scale: false }, f).a).toBe(1);
  });

  it('o canto do ponto de transformação fica parado enquanto gira (ct-tp-br-rot90)', () => {
    const q: [number, number] = [100, 60];
    const rot = inst({ a: 0, b: 1, c: -1, d: 0, tx: 200, ty: 100 }, q);
    const start = inst({ tx: 100, ty: 100 }, q);
    const m = classicMatrix(start, rot, FACTORY_CLASSIC, { position: 0.4, rotation: 0.4, scale: 0.4, color: 0.4, filters: 0.4 });
    const corner = gridApply(m, q);
    const p0 = gridApply(start.matrix!, q);
    const p1 = gridApply(rot.matrix!, q);
    expect(corner[0]).toBeCloseTo(p0[0] + (p1[0] - p0[0]) * 0.4, 1);
    expect(corner[1]).toBeCloseTo(p0[1] + (p1[1] - p0[1]) * 0.4, 1);
  });

  it('Rotate None segura os ângulos; Flip H passa por inclinação achatada (ry = 180°)', () => {
    const rot = inst({ a: 0, b: 1, c: -1, d: 0, tx: 100, ty: 100 });
    const m = classicMatrix(a, rot, { ...FACTORY_CLASSIC, rotate: 'none' }, { position: 0.5, rotation: 0.5, scale: 0.5, color: 0.5, filters: 0.5 });
    expect(m.b).toBe(0);
    const flip = inst({ a: -1, tx: 100, ty: 100 });
    const mid = classicMatrix(a, flip, FACTORY_CLASSIC, { position: 0.5, rotation: 0.5, scale: 0.5, color: 0.5, filters: 0.5 });
    expect(Math.abs(mid.a)).toBeLessThan(1e-4);
    expect(Math.abs(mid.b)).toBeCloseTo(1, 3);
  });

  it('a–d na grade 16.16 e tx/ty no twip', () => {
    const rot = inst({ a: 0, b: 1, c: -1, d: 0, tx: 200, ty: 100 });
    const m = classicMatrix(a, rot, FACTORY_CLASSIC, { position: 1 / 3, rotation: 1 / 3, scale: 1 / 3, color: 1 / 3, filters: 1 / 3 });
    for (const v of [m.a, m.b, m.c, m.d]) expect(Math.abs(v * 65536 - Math.round(v * 65536))).toBeLessThan(1e-6);
    for (const v of [m.tx, m.ty]) expect(Math.abs(v * 20 - Math.round(v * 20))).toBeLessThan(1e-6);
  });
});

describe('classicFractions', () => {
  it('Ease em todas; Custom Ease por propriedade, ignorando o Ease', () => {
    const k = layerOf(inst(), inst(), { ease: 100 }).keyframes[0]!;
    expect(classicFractions(k, 5).position).toBeCloseTo(0.75);
    const custom = layerOf(inst(), inst(), { ease: 100, customEase: { single: false, curves: { scale: [[0, 0], [1, 0], [1, 0], [1, 1]] } } }).keyframes[0]!;
    const f = classicFractions(custom, 5);
    expect(f.position).toBeCloseTo(0.5, 4);
    expect(f.scale).toBeLessThan(0.1);
  });
});

describe('cor', () => {
  it('lerpColorTransform arredonda cada um dos oito (243 no quadro 2 de Alpha 100 → 0)', () => {
    const t = lerpColorTransform(colorTransformOf(undefined), colorTransformOf({ style: 'alpha', alpha: 0 }), 1 / 19);
    expect(t.mult).toEqual([256, 256, 256, 243]);
    expect(t.add).toEqual([0, 0, 0, 0]);
  });

  it('colorEffectOfTransform: identidade → None, senão Advanced com round(m/2,56)', () => {
    expect(colorEffectOfTransform(colorTransformOf(undefined))).toBeUndefined();
    expect(colorEffectOfTransform({ mult: [256, 256, 256, 243], add: [0, 0, 0, 0] })).toEqual({
      style: 'advanced',
      fields: { redPercent: 100, greenPercent: 100, bluePercent: 100, alphaPercent: 95, redAmount: 0, greenAmount: 0, blueAmount: 0, alphaAmount: 0 },
    });
  });

  it('shown leva a cor exata e sem colorEffect; content grava o Advanced do F6', () => {
    const layer = layerOf(inst(), inst({}, [50, 30], { style: 'alpha', alpha: 0 }));
    const mid = classicFrameAt(layer, 1)!;
    expect(mid.shown.elements[0]!.instance!.colorEffect).toBeUndefined();
    expect(mid.content.elements[0]!.instance!.colorEffect?.style).toBe('advanced');
    expect(mid.shown.elements[0]!.shape.edges[0]!.right!.color).toMatch(/^#3366cc[0-9a-f]{2}$/);
  });
});

describe('classicTweenState', () => {
  it('quebrado sem chegada, partida vazia, chegada vazia e duração 1; elemento de baixo; chegada só com forma deixa a partida parada', () => {
    expect(classicTweenState(layerOf(inst(), inst()), 0)).toBe('classic');
    expect(classicTweenState(layerOf(inst(), null), 0)).toBe('broken');
    expect(classicTweenState(layerOf(null, inst()), 0)).toBe('broken');
    expect(classicTweenState(layerOf(inst(), null, {}, 10), 0)).toBe('broken');
    expect(classicTweenState(layerOf(inst(), inst(), {}, 1), 0)).toBe('broken');
    const layer = layerOf(inst({ tx: 10 }), inst({ tx: 50 }));
    const two = { ...layer, keyframes: [{ ...layer.keyframes[0]!, elements: [inst({ tx: 10 }), inst({ tx: 10, ty: 90 })] }, layer.keyframes[1]!] };
    expect(classicFrameAt(two, 5)!.content.elements).toHaveLength(1);
    expect(classicFrameAt(two, 5)!.content.elements[0]!.matrix!.ty).toBe(0);
    // O palco desenha a outra instância da partida na origem, sem matriz (ct-two-start).
    const shown = classicFrameAt(two, 5)!.shown.elements;
    expect(shown).toHaveLength(2);
    expect(shown[1]!.matrix).toBeUndefined();
    const shapeEnd = { ...layer, keyframes: [layer.keyframes[0]!, { ...layer.keyframes[1]!, elements: [], shape: box }] };
    expect(classicFrameAt(shapeEnd, 5)!.content.elements[0]).toBe(layer.keyframes[0]!.elements[0]);
  });

  it('quebrado: o quadro do meio é o conteúdo da partida, parado; partida vazia: vazio', () => {
    const layer = layerOf(inst({ tx: 5 }), null);
    expect(classicFrameAt(layer, 4)!.shown.elements[0]).toBe(layer.keyframes[0]!.elements[0]);
    expect(classicFrameAt(layerOf(null, inst()), 4)!.shown.elements).toHaveLength(0);
  });

  it('localPivot: o pivot ou o centro da caixa', () => {
    expect(localPivot(inst({}, [7, 8]))).toEqual([7, 8]);
    const { pivot: _p, ...bare } = inst();
    expect(localPivot(bare)).toEqual([50, 30]);
  });
});

describe('interpolatedElementAt', () => {
  const t = (layers: Layer[]): Timeline => ({ name: 'Scene 1', layers });
  const layer = layerOf(inst({ tx: 0, ty: 0 }), inst({ tx: 100, ty: 0 }));
  it('acha o elemento do quadro do meio sob o ponto, só em camada visível e destravada', () => {
    expect(interpolatedElementAt(t([layer]), 5, [50, 30], 2)).toBe(0);
    expect(interpolatedElementAt(t([layer]), 5, [250, 30], 2)).toBeNull();
    expect(interpolatedElementAt(t([{ ...layer, locked: true }]), 5, [50, 30], 2)).toBeNull();
    expect(interpolatedElementAt(t([{ ...layer, visible: false }]), 5, [50, 30], 2)).toBeNull();
    expect(interpolatedElementAt(t([layer]), 0, [50, 30], 2)).toBeNull();
  });
});

describe('classicMatrix e classicFrameAt com guia', () => {
  const STROKE = { color: '#000000', thickness: 1 };
  const path = (...pts: [number, number][]): Layer => ({
    ...createLayer(2),
    layerType: 'guide',
    keyframes: [{ ...blankKeyframe(0, 10), shape: { edges: pts.slice(1).map((p, i) => ({ seg: { a: pts[i]!, c: [(pts[i]![0] + p[0]) / 2, (pts[i]![1] + p[1]) / 2] as [number, number], b: p, line: true }, left: null, right: null, stroke: STROKE })) } }],
  });
  // O ponto de transformação (50, 30) da instância cai em (10, 100) no começo e em (190, 100) no fim: os dois sobre o traço do U (por cima).
  const [a, b] = [inst({ tx: -40, ty: 70 }), inst({ tx: 140, ty: 70 })];
  const u = path([10, 100], [10, 0], [190, 0], [190, 100]);
  const at = (layer: Layer, frame: number, guide?: Layer) => {
    const m = classicFrameAt(layer, frame, guide)!.content.elements[0]!.matrix!;
    return gridApply(m, [50, 30]);
  };

  it('o ponto de transformação anda pelo caminho (comprimento de arco, velocidade constante); sem guia, na reta', () => {
    const layer = layerOf(a, b, { rotate: 'none' });
    const mid = at(layer, 5, u); // metade do comprimento 380: em (100, 0)
    expect(mid[0]).toBeCloseTo(100, 1);
    expect(mid[1]).toBeCloseTo(0, 1);
    const straight = at(layer, 5);
    expect(straight[0]).toBeCloseTo(100, 1);
    expect(straight[1]).toBeCloseTo(100, 1);
  });

  it('Orient soma a tangente e o desvio; sem Orient o giro é o de sempre', () => {
    const turned = layerOf(a, b, { rotate: 'none', orient: true });
    const m = classicFrameAt(turned, 5, u)!.content.elements[0]!.matrix!;
    // No meio do U o movimento é para a direita (tangente 0) e o desvio da partida (0 − (−90°) = 90°) fica com Rotate None.
    expect(Math.atan2(m.b, m.a)).toBeCloseTo(Math.PI / 2, 3);
    const early = classicFrameAt(turned, 1, u)!.content.elements[0]!.matrix!;
    // No começo o caminho sobe (tangente −90° na tela): tangente + desvio = 0.
    expect(Math.atan2(early.b, early.a)).toBeCloseTo(0, 3);
    // Sem Orient o giro é o da partida (nenhum) em todos os quadros.
    const plain = classicFrameAt(layerOf(a, b, { rotate: 'none' }), 5, u)!.content.elements[0]!.matrix!;
    expect(Math.atan2(plain.b, plain.a)).toBeCloseTo(0, 6);
    // Rotate Auto com os dois keyframes sem giro: o desvio vai de 90° a −90°; no meio da primeira perna o giro acompanha a tangente.
    const auto = layerOf(a, b, { rotate: 'auto', orient: true });
    const first = classicFrameAt(auto, 1, u)!.content.elements[0]!.matrix!;
    expect(Math.atan2(first.b, first.a)).toBeGreaterThan(-0.5);
  });

  it('sem rota o classicMatrix é o de antes; longe do traço (4 px) a reta', () => {
    const layer = layerOf(a, b);
    const f = { position: 0.5, rotation: 0.5, scale: 0.5, color: 0.5, filters: 0.5 };
    expect(classicMatrix(a, b, FACTORY_CLASSIC, f, null)).toEqual(classicMatrix(a, b, FACTORY_CLASSIC, f));
    const far = path([30, 100], [30, 0], [210, 0], [210, 100]); // a 20 px dos dois pontos
    expect(at(layer, 5, far)[1]).toBeCloseTo(at(layer, 5)[1], 6);
  });

  it('memo por forma da guia: a guia mudada refaz o trecho, a mesma devolve o mesmo objeto', () => {
    const layer = layerOf(a, b, { rotate: 'none' });
    const first = classicFrameAt(layer, 5, u);
    expect(classicFrameAt(layer, 5, u)).toBe(first);
    expect(classicFrameAt(layer, 5, path([10, 100], [190, 100]))).not.toBe(first);
    expect(classicFrameAt(layer, 5, u)).not.toBe(classicFrameAt(layer, 5));
  });
});
