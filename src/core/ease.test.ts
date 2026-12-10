import { describe, expect, it } from 'vitest';
import type { CustomEase, EaseCurve } from './document';
import {
  addEasePoint,
  customEaseY,
  DEFAULT_EASE_CURVE,
  easeAxisFrames,
  easeCurveFor,
  easeCurveHit,
  easeReadout,
  easedFraction,
  mirrorCustomEase,
  mirrorEaseCurve,
  moveEaseHandle,
  moveEasePoint,
  removeEasePoint,
} from './ease';

describe('Ease', () => {
  it('easedFraction: f(t) = t + (e/100)·t·(1 − t)', () => {
    expect(easedFraction(0.5, 0)).toBe(0.5);
    expect(easedFraction(0.5, 100)).toBeCloseTo(0.75);
    expect(easedFraction(0.5, -100)).toBeCloseTo(0.25);
    expect(easedFraction(1 / 19, 100)).toBeCloseTo(0.1025, 3);
  });
});

describe('Custom Ease', () => {
  const sCurve: EaseCurve = [[0, 0], [0.25, 0], [0.4, 0.5], [0.5, 0.5], [0.6, 0.5], [0.75, 1], [1, 1]];

  it('customEaseY: a reta de fábrica devolve t; dois segmentos pelo segmento que cerca t; y preso a 0..1', () => {
    expect(customEaseY(DEFAULT_EASE_CURVE, 0.3)).toBeCloseTo(0.3, 5);
    expect(customEaseY(sCurve, 0.5)).toBeCloseTo(0.5, 5);
    expect(customEaseY(sCurve, 0)).toBeCloseTo(0, 9);
    expect(customEaseY(sCurve, 1)).toBeCloseTo(1, 9);
    const over: EaseCurve = [[0, 0], [0.3, 1.5], [0.6, -0.5], [1, 1]];
    for (let i = 0; i <= 20; i++) {
      const y = customEaseY(over, i / 20);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(1);
    }
  });

  it('easeCurveFor: single usa a de all; sem curva, a de fábrica', () => {
    const e: CustomEase = { single: true, curves: { all: sCurve, position: DEFAULT_EASE_CURVE } };
    expect(easeCurveFor(e, 'rotation')).toBe(sCurve);
    expect(easeCurveFor({ single: false, curves: { all: sCurve, position: sCurve } }, 'position')).toBe(sCurve);
    expect(easeCurveFor({ single: false, curves: { all: sCurve } }, 'scale')).toBe(DEFAULT_EASE_CURVE);
  });

  it('mirrorEaseCurve: (1 − x, 1 − y) com a ordem invertida; duas vezes volta', () => {
    const m = mirrorEaseCurve(sCurve);
    expect(m[0]).toEqual([0, 0]);
    expect(m[1]![0]).toBeCloseTo(0.25);
    expect(m[1]![1]).toBeCloseTo(0);
    expect(mirrorEaseCurve(m).map((p) => p.map((v) => Math.round(v * 1e9) / 1e9))).toEqual(sCurve);
    expect(mirrorCustomEase({ single: true, curves: { all: sCurve } }).curves.all).toEqual(m);
  });

  it('easeCurveHit acha o segmento perto do ponto; longe devolve null', () => {
    expect(easeCurveHit(DEFAULT_EASE_CURVE, [0.5, 0.52], 0.03)).toBe(0);
    expect(easeCurveHit(sCurve, [0.8, customEaseY(sCurve, 0.8)], 0.03)).toBe(1);
    expect(easeCurveHit(DEFAULT_EASE_CURVE, [0.5, 0.9], 0.03)).toBeNull();
  });

  it('addEasePoint: ponto no x do mouse, no y da curva, com os dois segmentos retos e as alças a 1/3', () => {
    const { curve, point } = addEasePoint(DEFAULT_EASE_CURVE, 0, 0.5);
    expect(point).toBe(3);
    expect(curve).toHaveLength(7);
    const want = [[0, 0], [1 / 6, 1 / 6], [1 / 3, 1 / 3], [0.5, 0.5], [2 / 3, 2 / 3], [5 / 6, 5 / 6], [1, 1]];
    curve.forEach((p, i) => {
      expect(p[0]).toBeCloseTo(want[i]![0]!, 6);
      expect(p[1]).toBeCloseTo(want[i]![1]!, 6);
    });
  });

  it('moveEasePoint leva as duas alças junto, prende o x aos vizinhos e o y a 0..1; ponta não anda', () => {
    const { curve } = addEasePoint(DEFAULT_EASE_CURVE, 0, 0.5);
    const moved = moveEasePoint(curve, 3, [0.5, 0.2708]);
    expect(moved[3]![1]).toBeCloseTo(0.2708);
    expect(moved[2]![1]).toBeCloseTo(1 / 3 - (0.5 - 0.2708));
    expect(moved[4]![1]).toBeCloseTo(2 / 3 - (0.5 - 0.2708));
    expect(moveEasePoint(curve, 3, [2, 5])[3]).toEqual([1, 1]);
    expect(moveEasePoint(curve, 0, [0.3, 0.3])).toBe(curve);
    expect(moveEasePoint(curve, 6, [0.3, 0.3])).toBe(curve);
  });

  it('moveEaseHandle muda só a alça, presa a 0..1', () => {
    const c = moveEaseHandle(DEFAULT_EASE_CURVE, 1, [0.2, 1.7]);
    expect(c[1]).toEqual([0.2, 1]);
    expect(c[2]).toEqual(DEFAULT_EASE_CURVE[2]);
    expect(moveEaseHandle(DEFAULT_EASE_CURVE, 0, [0.2, 0.2])).toBe(DEFAULT_EASE_CURVE);
  });

  it('removeEasePoint tira o ponto do meio com as alças; ponta fica', () => {
    const { curve } = addEasePoint(DEFAULT_EASE_CURVE, 0, 0.5);
    const out = removeEasePoint(curve, 3);
    expect(out).toHaveLength(4);
    expect(out[0]).toEqual([0, 0]);
    expect(out[3]).toEqual([1, 1]);
    expect(removeEasePoint(curve, 0)).toBe(curve);
    expect(removeEasePoint(curve, 6)).toBe(curve);
  });

  it('easeReadout e easeAxisFrames', () => {
    expect(easeReadout([0.5, 0.5], 19)).toBe('Frame 10.5, 50 %');
    expect(easeReadout([0, 0], 19)).toBe('Frame 1, 0 %');
    expect(easeAxisFrames(19)).toEqual([2, 4, 6, 8, 10, 12, 14, 16, 18, 20]);
  });
});
