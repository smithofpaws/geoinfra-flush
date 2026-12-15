import { describe, expect, it } from 'vitest';
import type { Matrix } from './affine';
import { barBitmapFill } from './bitmapFill';
import { shapeFromDrag } from './drawingTools';
import type { Fill, Shape } from './shape';

const style = { fill: { color: '#ff0000' }, stroke: { color: '#000000', thickness: 1 } };

describe('shapeFromDrag', () => {
  it('cria um retângulo normalizado em qualquer direção de arraste', () => {
    const s = shapeFromDrag('rectangle', [100, 80], [20, 10], false, style)!;
    const xs = s.edges.map((e) => e.seg.a[0]);
    const ys = s.edges.map((e) => e.seg.a[1]);
    expect([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]).toEqual([20, 100, 10, 80]);
  });

  it('com Shift, faz quadrado e linha a 45°', () => {
    const sq = shapeFromDrag('rectangle', [0, 0], [30, -10], true, style)!;
    const pts = sq.edges.map((e) => e.seg.a);
    expect(pts).toContainEqual([30, -30]);
    const line = shapeFromDrag('line', [0, 0], [10, 9], true, style)!;
    const b = line.edges[0]!.seg.b;
    expect(b[0]).toBeCloseTo(b[1], 1);
  });

  it('ignora arraste sem tamanho e linha sem traço', () => {
    expect(shapeFromDrag('oval', [5, 5], [5, 40], false, style)).toBeNull();
    expect(shapeFromDrag('line', [0, 0], [10, 10], false, { fill: style.fill, stroke: null })).toBeNull();
    expect(shapeFromDrag('pencil', [0, 0], [10, 10], false, style)).toBeNull();
  });
});

describe('shapeFromDrag com bitmap', () => {
  const fill = barBitmapFill({ mediaId: 'media-1', width: 120, height: 80 });
  const stroke = { color: '#000000', thickness: 1 };
  const matrices = (s: Shape): Matrix[] => {
    const seen = new Set<Fill>();
    return s.edges.flatMap((e) => [e.left, e.right]).flatMap((f) => (f?.bitmap && !seen.has(f) ? (seen.add(f), [f.bitmap.matrix]) : []));
  };

  it('o retângulo com bitmap centra na caixa do preenchimento', () => {
    // O retângulo (299,95; 40)-(499,95; 140): o meio é (399,95; 90) e o bitmap de 120×80 fica em 339,95; 50.
    const s = shapeFromDrag('rectangle', [299.95, 40], [499.95, 140], false, { fill, stroke })!;
    expect(matrices(s)).toEqual([{ a: 1, b: 0, c: 0, d: 1, tx: 339.95, ty: 50 }]);
    // Uma matriz só no desenho (todos os lados compartilham o Fill) e o traço fica sem bitmap.
    expect(s.edges.every((e) => e.right === s.edges[0]!.right && !e.stroke!.gradient)).toBe(true);
    // Arrastar ao contrário dá o mesmo.
    expect(matrices(shapeFromDrag('rectangle', [499.95, 140], [299.95, 40], false, { fill, stroke })!)).toEqual(matrices(s));
    // A barra não é mexida.
    expect(fill.bitmap!.matrix).toEqual({ a: 1, b: 0, c: 0, d: 1, tx: -60, ty: -40 });
  });

  it('o oval com bitmap centra na caixa do oval e a linha não tem preenchimento para pintar', () => {
    const oval = shapeFromDrag('oval', [60, 220], [240, 380], false, { fill, stroke: null })!;
    expect(matrices(oval)).toEqual([{ a: 1, b: 0, c: 0, d: 1, tx: 90, ty: 260 }]);
    const line = shapeFromDrag('line', [0, 0], [50, 50], false, { fill, stroke })!;
    expect(matrices(line)).toEqual([]);
  });
});
