// A ordem de pintura de uma forma selecionada: os pontos do destaque do preenchimento entram antes dos traços, como no original, para que o contorno fique inteiro
// na cor dele (o ponto troca só a cor do preenchimento) e o contorno com alfa deixe ver o ponto.
import { describe, expect, it } from 'vitest';
import { deepFreeze } from './deepFreeze';
import { selectedPaintSteps, type SelectedPaint } from './selectionPaint';
import { mergeShapes, rectangleShape } from './shape';

const rect = (left: number) => mergeShapes({ edges: [] }, rectangleShape({ left, top: 50, right: left + 200, bottom: 150 }, { color: '#7b7b7b' }, { color: '#000000', thickness: 1 }));

describe('selectedPaintSteps', () => {
  it('com destaque: preenchimentos, pontos sobre eles, traços e o destaque dos traços, nessa ordem', () => {
    const shape = rect(50);
    const steps = selectedPaintSteps({ fills: shape, strokes: shape, highlight: true });
    expect(steps.map((s) => s.kind)).toEqual(['fills', 'fillDots', 'strokes', 'strokeHighlight']);
    expect(steps.every((s) => s.shape === shape)).toBe(true);
  });

  it('os pontos cobrem a área inteira dos preenchimentos, sem descontar os traços', () => {
    const fills = rect(50);
    const strokes = rect(300);
    const steps = selectedPaintSteps({ fills, strokes, highlight: true });
    const dots = steps.find((s) => s.kind === 'fillDots')!;
    // A forma dos pontos é a dos preenchimentos, nenhum pixel é tirado por causa do traço: quem o protege é o traço pintado depois.
    expect(dots.shape).toBe(fills);
    expect(steps.findIndex((s) => s.kind === 'fillDots')).toBeLessThan(steps.findIndex((s) => s.kind === 'strokes'));
    expect(steps.find((s) => s.kind === 'strokes')!.shape).toBe(strokes);
  });

  it('seleção parada no lugar: os traços saem da forma inteira e só os escolhidos são destacados', () => {
    const floating = rect(50);
    const original = rect(60);
    const picked = new Set([1, 3]);
    const steps = selectedPaintSteps({ fills: floating, strokes: original, picked, highlight: true });
    expect(steps[0]).toEqual({ kind: 'fills', shape: floating });
    expect(steps[1]).toEqual({ kind: 'fillDots', shape: floating });
    expect(steps[2]).toEqual({ kind: 'strokes', shape: original });
    expect(steps[3]).toEqual({ kind: 'strokeHighlight', shape: original, edges: picked });
    expect((steps[3] as { edges: ReadonlySet<number> }).edges).toBe(picked);
  });

  it('sem os escolhidos, o destaque dos traços não leva `edges` (todos os traços)', () => {
    const shape = rect(50);
    const last = selectedPaintSteps({ fills: shape, strokes: shape, highlight: true }).at(-1)!;
    expect(last.kind).toBe('strokeHighlight');
    expect('edges' in last).toBe(false);
  });

  it('sem destaque (Hide Edges, Subselection): só preenchimentos e traços', () => {
    const shape = rect(50);
    const steps = selectedPaintSteps({ fills: shape, strokes: shape, picked: new Set([0]), highlight: false });
    expect(steps.map((s) => s.kind)).toEqual(['fills', 'strokes']);
  });

  it('não muda as formas recebidas', () => {
    const input: SelectedPaint = { fills: rect(50), strokes: rect(60), picked: new Set([0, 2]), highlight: true };
    deepFreeze(input.fills);
    deepFreeze(input.strokes);
    const before = JSON.stringify([input.fills, input.strokes]);
    selectedPaintSteps(input);
    expect(JSON.stringify([input.fills, input.strokes])).toBe(before);
  });
});
