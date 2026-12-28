import { describe, expect, it } from 'vitest';
import { sampleFusionDrawing, tallyFusions } from './fusionSample';

describe('fusão: desenhos sorteados com vértices na meia grade', () => {
  it('a mesma semente dá o mesmo desenho', () => {
    const drawing = sampleFusionDrawing(269, 40, true);
    expect(drawing).toHaveLength(6);
    expect(sampleFusionDrawing(269, 40, true)).toEqual(drawing);
    expect(sampleFusionDrawing(270, 40, true)).not.toEqual(drawing);
  });

  it.each([10, 40, 150])('desenhos sorteados de %i px: as fusões abertas não passam das de antes', (size) => {
    const open = [false, true].map((shared) => tallyFusions({ seed: 269, size, shared, fusions: 600 }));
    expect(open.map((t) => t.fusions)).toEqual([600, 600]);
    const [free, shared] = BEFORE[size]!;
    expect(open[0]!.openAfter).toBeLessThanOrEqual(free);
    expect(open[1]!.openAfter).toBeLessThanOrEqual(shared);
  });
});

/** Fusões abertas em 600 (coordenadas livres, divididas) antes de os pedaços no mesmo lugar passarem a valer pelo saldo. */
const BEFORE: Record<number, readonly [number, number]> = { 10: [7, 16], 40: [2, 22], 150: [1, 18] };

describe('fusão: desenhos sorteados no twip', () => {
  it('a mesma semente dá o mesmo desenho, outro que o da grade misturada', () => {
    const drawing = sampleFusionDrawing(272, 40, true, 'twip');
    expect(sampleFusionDrawing(272, 40, true, 'twip')).toEqual(drawing);
    expect(sampleFusionDrawing(272, 40, true)).not.toEqual(drawing);
    for (const e of drawing.flatMap((s) => s.edges)) for (const v of [...e.seg.a, ...e.seg.b]) expect(Math.abs(v * 20 - Math.round(v * 20))).toBeLessThan(1e-6);
  });

  it.each([40, 150])('desenhos sorteados no twip de %i px: abrem menos fusões que antes', { timeout: 60_000 }, (size) => {
    const open = [false, true].map((shared) => tallyFusions({ seed: 272, size, shared, fusions: 600, grid: 'twip' }));
    expect(open.map((t) => t.fusions)).toEqual([600, 600]);
    const [free, shared] = BEFORE_TWIP[size]!;
    expect(open[0]!.openAfter + open[1]!.openAfter).toBeLessThan(free + shared);
  });
});

/** Fusões abertas em 600 (coordenadas livres, divididas) antes de o corte da curva que dobra ficar no ramo do cruzamento. */
const BEFORE_TWIP: Record<number, readonly [number, number]> = { 40: [1, 4], 150: [1, 4] };
