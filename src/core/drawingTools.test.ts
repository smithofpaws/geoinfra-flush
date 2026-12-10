import { describe, expect, it } from 'vitest';
import { shapeFromDrag } from './drawingTools';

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
