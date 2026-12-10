import { describe, expect, it } from 'vitest';
import type { Matrix } from './affine';
import { FIXED_ONE, gridApply, gridMatrix } from './fixedMatrix';
import { transformShape, rectangleShape, shapeBounds, type Shape } from './shape';

// A matriz do grupo girado e escalado depois de W = 100: [24338, 40960, −16861, 85134]/65536, tx 1372, ty −3397 twips.
const M: Matrix = { a: 24338 / FIXED_ONE, b: 40960 / FIXED_ONE, c: -16861 / FIXED_ONE, d: 85134 / FIXED_ONE, tx: 1372 / 20, ty: -3397 / 20 };
const rect = (l: number, t: number, r: number, b: number): Shape => rectangleShape({ left: l, top: t, right: r, bottom: b }, { color: '#ff0000' }, null);

describe('fixedMatrix', () => {
  it('gridMatrix leva a, b, c, d a 1/65536 e tx, ty ao twip (idempotente); gridApply arredonda cada produto: os cantos do retângulo [100,100,300,200] dão a caixa 1086..3085 × 451..5549 (a soma arredondada daria 3086)', () => {
    const raw: Matrix = { a: 0.37138, b: 0.625001, c: -0.2573, d: 1.299, tx: 68.6249, ty: -169.8499 };
    const g = gridMatrix(raw);
    for (const v of [g.a, g.b, g.c, g.d]) expect(Number.isInteger(v * FIXED_ONE)).toBe(true);
    expect([g.tx * 20, g.ty * 20]).toEqual([1372, -3397]);
    expect(gridMatrix(g)).toEqual(g);
    expect(Object.isFrozen(raw)).toBe(false);
    const corners = [[100, 100], [300, 100], [300, 200], [100, 200]].map(([x, y]) => gridApply(M, [x!, y!]));
    const xs = corners.map((p) => Math.round(p[0] * 20));
    const ys = corners.map((p) => Math.round(p[1] * 20));
    expect([Math.min(...xs), Math.max(...xs)]).toEqual([1086, 3085]);
    expect([Math.min(...ys), Math.max(...ys)]).toEqual([451, 5549]);
    // Identidade: o ponto no twip.
    expect(gridApply({ a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 }, [10.03, 20])).toEqual([10.05, 20]);
  });

  it('transformShape com products põe cada ponto por gridApply (retas continuam retas, espelho troca os lados) e com sum fica igual ao de antes', () => {
    const s = rect(100, 100, 300, 200);
    const out = transformShape(s, M, 'products');
    const box = shapeBounds(out)!;
    expect([Math.round(box.minX * 20), Math.round(box.maxX * 20), Math.round(box.minY * 20), Math.round(box.maxY * 20)]).toEqual([1086, 3085, 451, 5549]);
    expect(out.edges.every((e) => e.seg.line)).toBe(true);
    expect(transformShape(s, M)).toEqual(transformShape(s, M, 'sum'));
    // Espelho: preenchimento troca de lado.
    const mirror: Matrix = { a: -1, b: 0, c: 0, d: 1, tx: 400, ty: 0 };
    const flipped = transformShape(s, mirror, 'products');
    expect(flipped.edges.map((e) => e.left)).toEqual(s.edges.map((e) => e.right));
    expect(flipped.edges.map((e) => e.right)).toEqual(s.edges.map((e) => e.left));
  });
});
