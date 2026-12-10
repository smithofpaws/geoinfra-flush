import { describe, expect, it } from 'vitest';
import { applyMatrix, compose, IDENTITY, invert, isIdentity, rotateAbout, scaleAbout, translation } from './affine';
import type { Point } from './geometry';
import { mergeShapes, ovalShape, rectangleShape, shapeBounds, transformShape, type Shape } from './shape';

const RED = { color: '#ff0000' };
const BLACK = { color: '#000000', thickness: 1 };
const oval = (): Shape => mergeShapes({ edges: [] }, ovalShape({ left: 50, top: 50, right: 250, bottom: 150 }, RED, BLACK));
const rect = (): Shape => mergeShapes({ edges: [] }, rectangleShape({ left: 50, top: 50, right: 250, bottom: 150 }, RED, BLACK));
const key = (s: Shape) =>
  s.edges.map((e) => [e.seg.a, e.seg.c, e.seg.b].map((p) => p.join(',')).join(' ')).sort();
const onGrid = (p: Point) => p.every((v) => Math.abs(v * 20 - Math.round(v * 20)) < 1e-9);

describe('matriz afim', () => {
  it('aplica, compõe e inverte', () => {
    const m = compose(translation(10, 5), scaleAbout([50, 50], 2, 3));
    expect(applyMatrix(m, [60, 60])).toEqual([80, 85]);
    const inv = invert(m)!;
    const back = applyMatrix(inv, applyMatrix(m, [123, -4]));
    expect(back[0]).toBeCloseTo(123, 9);
    expect(back[1]).toBeCloseTo(-4, 9);
    expect(invert({ ...IDENTITY, a: 0 })).toBeNull();
    expect(isIdentity(IDENTITY)).toBe(true);
    expect(isIdentity(translation(0, 1))).toBe(false);
  });

  it('o giro é positivo no sentido horário da tela e exato em múltiplos de 90°', () => {
    // Em torno de (0,0), 90° leva o eixo x para baixo (y da tela).
    expect(applyMatrix(rotateAbout([0, 0], 90), [10, 0])).toEqual([0, 10]);
    expect(applyMatrix(rotateAbout([150, 100], 180), [250, 150])).toEqual([50, 50]);
    expect(applyMatrix(rotateAbout([150, 100], -90), [250, 100])).toEqual([150, 0]);
  });
});

describe('transformShape', () => {
  it('identidade não muda nada', () => {
    const s = oval();
    expect(key(transformShape(s, IDENTITY))).toEqual(key(s));
  });

  it('escala 2 e depois 0,5 volta ao original', () => {
    const s = oval();
    const there = transformShape(s, scaleAbout([50, 50], 2, 2));
    expect(shapeBounds(there)).toEqual({ minX: 50, minY: 50, maxX: 450, maxY: 250 });
    expect(key(transformShape(there, scaleAbout([50, 50], 0.5, 0.5)))).toEqual(key(s));
  });

  it('controles das quadráticas transformados e na grade de twips (meio para cima)', () => {
    const t = transformShape(oval(), scaleAbout([50, 50], 1.25, 1.3));
    for (const e of t.edges) for (const p of [e.seg.a, e.seg.c, e.seg.b]) expect(onGrid(p)).toBe(true);
    // O controle (250, 150 − 100·tan 22,5°) com a escala dada: 1,3 · (...) arredondado ao twip.
    const c = t.edges[0]!.seg.c;
    expect(c[0]).toBeCloseTo(50 + (250 - 50) * 1.25, 9);
    expect(t.edges.every((e) => !e.seg.line)).toBe(true);
    // Meio twip vai para cima: x = 0,5 twip · 1 → 1 twip.
    const half = transformShape(rect(), { ...IDENTITY, a: 1, tx: 0.025 });
    expect(half.edges[0]!.seg.a[0]).toBeCloseTo(50.05, 9);
  });

  it('retas continuam retas', () => {
    const t = transformShape(rect(), rotateAbout([150, 100], 30));
    expect(t.edges.every((e) => e.seg.line)).toBe(true);
    expect(t.edges).toHaveLength(4);
  });

  it('espelho troca os preenchimentos de lado; o traço não muda', () => {
    const s = rect();
    const t = transformShape(s, scaleAbout([150, 100], -1, 1));
    expect(t.edges.every((e) => e.left?.color === '#ff0000' && e.right === null)).toBe(true);
    expect(t.edges.every((e) => e.stroke?.thickness === 1)).toBe(true);
    expect(shapeBounds(t)).toEqual(shapeBounds(s));
  });

  it('arestas que colapsam num ponto saem', () => {
    const t = transformShape(rect(), scaleAbout([50, 50], 0, 1));
    // Os lados de cima e de baixo viram pontos; sobram os dois verticais.
    expect(t.edges).toHaveLength(2);
  });
});

describe('shapeBounds', () => {
  it('usa os extremos da curva e não o polígono de controle; forma vazia dá null', () => {
    expect(shapeBounds(oval())).toEqual({ minX: 50, minY: 50, maxX: 250, maxY: 150 });
    expect(shapeBounds({ edges: [] })).toBeNull();
  });
});
