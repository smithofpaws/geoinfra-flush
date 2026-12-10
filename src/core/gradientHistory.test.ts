// Gradientes e History e o esmaecido da edição no lugar.

import { describe, expect, it } from 'vitest';
import type { FrameContent } from './document';
import { fadeColor, fadeContent } from './editInPlace';
import { DEFAULT_GRADIENT } from './gradient';
import { bucketStepAction, paintStepAction, paintStepLines, stepLook, stepRecord, STROKE_GRADIENT_LINES } from './historyPanel';
import type { GradientGesture, PaintChange } from './repaint';
import { gradientFill, rectangleShape, withStrokePaint } from './shape';

const fillChange = (gesture: GradientGesture): PaintChange => ({ kind: 'fillGradient', gradient: DEFAULT_GRADIENT, fit: 'refit', gesture });
const strokeChange = (gesture: GradientGesture): PaintChange => ({ kind: 'strokeGradient', gradient: DEFAULT_GRADIENT, fit: 'refit', gesture });

describe('History', () => {
  it('paintStepLines: Fill Gradient uma linha; Stroke Color pela tabela do gesto; bucketStepAction com gradiente é Fill Gradient', () => {
    const gestures = Object.keys(STROKE_GRADIENT_LINES) as GradientGesture[];
    for (const gesture of gestures) {
      expect(paintStepLines(fillChange(gesture))).toBe(1);
      expect(paintStepLines(strokeChange(gesture))).toBe(STROKE_GRADIENT_LINES[gesture]);
    }
    expect(STROKE_GRADIENT_LINES).toMatchObject({ typeFromSolid: 3, typeSwitch: 2, dragStop: 2, addStop: 2, removeStop: 2, linearRGB: 2, overflow: 2, stopColor: 1, sample: 1 });
    expect(paintStepLines({ kind: 'thickness', thickness: 3 })).toBe(1);
    expect(stepRecord(paintStepAction(fillChange('dragStop'))).name).toBe('Fill Gradient');
    expect(stepRecord(paintStepAction(strokeChange('dragStop'))).name).toBe('Stroke Color');
    expect(stepRecord(bucketStepAction(gradientFill(DEFAULT_GRADIENT))).name).toBe('Fill Gradient');
    expect(stepRecord(bucketStepAction({ color: '#ff0000' })).name).toBe('Fill Color');
    // O ícone de comando com ×, como no original.
    expect(stepLook('Fill Gradient')).toEqual({ icon: 'command', noReplay: true });
  });
});

describe('esmaecido da edição no lugar', () => {
  it('fadeContent esmaece cada ponteiro e mantém o alfa', () => {
    const grad = gradientFill({ ...DEFAULT_GRADIENT, stops: [{ color: '#00ff00', position: 0 }, { color: '#ff000080', position: 255 }] });
    const stroke = withStrokePaint({ color: '#000000', thickness: 2 }, grad);
    const shape = rectangleShape({ left: 0, top: 0, right: 50, bottom: 50 }, grad, stroke);
    const content: FrameContent = { shape, elements: [] };
    const faded = fadeContent(content);
    const fill = faded.shape.edges[0]!.right!;
    expect(fill.gradient!.stops.map((s) => s.color)).toEqual([fadeColor('#00ff00'), fadeColor('#ff000080')]);
    expect(fill.gradient!.stops[1]!.color.length).toBe(9);
    expect(fill.color).toBe(fadeColor('#00ff00'));
    expect(fill.gradient!.matrix).toEqual(grad.gradient!.matrix);
    expect(faded.shape.edges[0]!.stroke!.gradient!.stops[0]!.color).toBe(fadeColor('#00ff00'));
    // O original não mudou.
    expect(shape.edges[0]!.right!.gradient!.stops[0]!.color).toBe('#00ff00');
  });
});
