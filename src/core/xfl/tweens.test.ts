import { describe, expect, it } from 'vitest';
import { parseXml } from '../xml';
import type { XflExtraKind } from './elements';
import { MAX_SHAPE_HINTS, xflTween } from './tweens';

const frame = (attrs: string, inner = '') => {
  const r = parseXml(`<DOMFrame index="0" duration="10" ${attrs}>${inner}</DOMFrame>`);
  if (!r.ok) throw new Error(r.error.message);
  return r.root;
};
const tally = () => {
  const counts: Partial<Record<XflExtraKind, number>> = {};
  return { counts, count: (k: XflExtraKind, n = 1) => void (counts[k] = (counts[k] ?? 0) + n) };
};
const tween = (attrs: string, inner = '') => {
  const t = tally();
  return { ...xflTween(frame(attrs, inner), t.count), counts: t.counts };
};

describe('xflTween: Classic Tween', () => {
  it('sem tweenType: sem tween; tweenType de outra versão: sem tween e conta laterFeature', () => {
    expect(tween('')).toEqual({ tween: 'none', tweenFields: null, hints: [], counts: {} });
    expect(tween('tweenType="motion object"')).toMatchObject({ tween: 'none', tweenFields: null, counts: { laterFeature: 1 } });
  });

  it('acceleration = −Ease; Rotate cw/ccw/auto/none e vezes; Scale false; Orient, Snap, Sync', () => {
    expect(tween('tweenType="motion"').tweenFields).toEqual({ ease: 0, orient: false, scale: true, rotate: 'auto', times: 0, sync: false, snap: false, customEase: null, blend: 'distributive' });
    expect(tween('tweenType="motion" acceleration="-50"').tweenFields!.ease).toBe(50);
    expect(tween('tweenType="motion" acceleration="100"').tweenFields!.ease).toBe(-100);
    expect(tween('tweenType="motion" acceleration="-250"').tweenFields!.ease).toBe(100);
    expect(tween('tweenType="motion" motionTweenRotate="clockwise" motionTweenRotateTimes="2"').tweenFields).toMatchObject({ rotate: 'cw', times: 2 });
    expect(tween('tweenType="motion" motionTweenRotate="counter-clockwise" motionTweenRotateTimes="99999"').tweenFields).toMatchObject({ rotate: 'ccw', times: 65535 });
    expect(tween('tweenType="motion" motionTweenRotate="none"').tweenFields!.rotate).toBe('none');
    expect(tween('tweenType="motion" motionTweenRotate="spin"').tweenFields!.rotate).toBe('auto');
    expect(tween('tweenType="motion" motionTweenScale="false"').tweenFields!.scale).toBe(false);
    expect(tween('tweenType="motion" motionTweenOrientToPath="true" motionTweenSnap="true" motionTweenSync="true"').tweenFields).toMatchObject({ orient: true, snap: true, sync: true });
    // -0 nunca sai: o toEqual do Vitest separa -0 de 0.
    expect(Object.is(tween('tweenType="motion" acceleration="0"').tweenFields!.ease, 0)).toBe(true);
  });

  it('Custom Ease não foi conferido: entra com o Ease do acceleration e conta 1 tween', () => {
    const r = tween('tweenType="motion" acceleration="-30" hasCustomEase="true"');
    expect(r.tweenFields).toMatchObject({ ease: 30, customEase: null });
    expect(r.counts).toEqual({ tween: 1 });
  });

  it('classic não lê hints', () => {
    expect(tween('tweenType="motion"', '<morphHintsList><MorphHint startPoint="1, 1" endPoint="2, 2"/></morphHintsList>').hints).toEqual([]);
  });
});

describe('xflTween: Shape Tween', () => {
  const hint = (a: string, b: string) => `<MorphHint startPoint="${a}" endPoint="${b}" key="0"/>`;

  it('hints de fora do MorphShape em twips (#7.D → 2000, 31.25 → 8000); MorphShape ignorado', () => {
    const inner =
      '<MorphShape><morphSegments/><morphHintsList>' + hint('9, 9', '9, 9') + '</morphHintsList></MorphShape>' +
      `<morphHintsList>${hint('#7.D, #7.D', '31.25, #7.D')}${hint('#17.7, #17.6F', '#27.1, #17.6F')}</morphHintsList>`;
    const r = tween('tweenType="shape" acceleration="40"', inner);
    expect(r.tween).toBe('shape');
    expect(r.tweenFields!.ease).toBe(-40);
    expect(r.hints).toEqual([
      { start: [2000, 2000], end: [8000, 2000] },
      { start: [6000, 5999], end: [10000, 5999] },
    ]);
    expect(r.counts).toEqual({});
  });

  it('sem morphHintsList de fora, sem hints (o do MorphShape não conta)', () => {
    expect(tween('tweenType="shape"', '<MorphShape><morphHintsList>' + hint('1, 1', '2, 2') + '</morphHintsList></MorphShape>').hints).toEqual([]);
  });

  it('hint com número inválido fica de fora; o 27º hint fica de fora e conta 1 tween', () => {
    const bad = tween('tweenType="shape"', `<morphHintsList>${hint('abc, 1', '2, 2')}${hint('1', '2, 2')}${hint('1, 1', '2, 2')}</morphHintsList>`);
    expect(bad.hints).toEqual([{ start: [256, 256], end: [512, 512] }]);
    const many = tween('tweenType="shape"', `<morphHintsList>${Array.from({ length: MAX_SHAPE_HINTS + 1 }, (_, i) => hint(`${i}, 0`, `${i}, 1`)).join('')}</morphHintsList>`);
    expect(many.hints).toHaveLength(26);
    expect(many.counts).toEqual({ tween: 1 });
  });
});
