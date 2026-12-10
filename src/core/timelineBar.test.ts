// Quadro e tempo da barra de baixo da Timeline: o que cada texto digitado ou arrastado dá, e o clique da régua.
import { describe, expect, it } from 'vitest';
import { createDocument, createLayer, blankKeyframe, type Doc } from './document';
import { BAR_DRAG_DEAD_PX, formatTimeField, goToFrame, parseFrameField, parseTimeField, scrubFrameField, scrubTimeField } from './timelineBar';
import type { FramesStageState } from './frames';
import { singleLayer } from './layers';

describe('timelineBar: o quadro', () => {
  it('parseFrameField trunca, prende e lê texto como 1', () => {
    expect(parseFrameField('50', 100)).toBe(49);
    expect(parseFrameField('250', 100)).toBe(99);
    expect(parseFrameField('0', 100)).toBe(0);
    expect(parseFrameField('-5', 100)).toBe(0);
    expect(parseFrameField('12.7', 100)).toBe(11);
    expect(parseFrameField('abc', 100)).toBe(0);
    // O número do começo do texto, como o atof.
    expect(parseFrameField('30abc', 100)).toBe(29);
    // Linha do tempo sem quadros: o 1.
    expect(parseFrameField('9', 0)).toBe(0);
  });

  it('zona morta de 3 px no quadro e no tempo', () => {
    expect(BAR_DRAG_DEAD_PX).toBe(3);
    expect(scrubFrameField(19, 3, 0, 100)).toBeNull();
    expect(scrubFrameField(19, 2, 2, 100)).toBeNull();
    expect(scrubFrameField(19, 4, 0, 100)).toBe(23);
    expect(scrubTimeField(0, 3, 0, 24, 100)).toBeNull();
    expect(scrubTimeField(19, -3, 0, 24, 100)).toBeNull();
  });

  it('arrasto do quadro: direita e cima sobem, esquerda e baixo descem, preso nas pontas', () => {
    expect(scrubFrameField(39, 10, 0, 100)).toBe(49);
    expect(scrubFrameField(39, 20, 0, 100)).toBe(59);
    expect(scrubFrameField(39, 0, -10, 100)).toBe(49);
    expect(scrubFrameField(39, 0, 10, 100)).toBe(29);
    expect(scrubFrameField(5, -50, 0, 100)).toBe(0);
    expect(scrubFrameField(95, 50, 0, 100)).toBe(99);
  });
});

describe('timelineBar: o tempo', () => {
  it('parseTimeField arredonda t·fps', () => {
    expect(parseTimeField('2', 24, 100)).toBe(48);
    expect(parseTimeField('1.03', 24, 100)).toBe(25);
    expect(parseTimeField('1.01', 24, 100)).toBe(24);
    expect(parseTimeField('0.021', 24, 100)).toBe(1);
    expect(parseTimeField('0.02', 24, 100)).toBe(0);
    expect(parseTimeField('2.049', 24, 100)).toBe(49);
    expect(parseTimeField('100', 24, 100)).toBe(99);
    expect(parseTimeField('-1', 24, 100)).toBe(0);
    expect(parseTimeField('abc', 24, 100)).toBe(0);
  });

  it('formatTimeField com 4 casas', () => {
    expect(formatTimeField(49, 24)).toBe('2.0417');
    expect(formatTimeField(0, 24)).toBe('0.0000');
    expect(formatTimeField(25, 12)).toBe('2.0833');
  });

  it('arrasto do tempo: um segundo por pixel além da zona morta', () => {
    expect(scrubTimeField(0, 4, 0, 24, 100)).toBe(24);
    expect(scrubTimeField(0, 10, 0, 24, 100)).toBe(99);
    expect(scrubTimeField(99, -10, 0, 24, 100)).toBe(0);
    expect(scrubTimeField(0, 1, 0, 24, 100)).toBeNull();
    // Sem andar para trás quando a soma passa da zona morta mas dx − dy não.
    expect(scrubTimeField(10, 3, 3, 24, 100)).toBe(10);
  });
});

describe('timelineBar: goToFrame', () => {
  const state = (frame: number): FramesStageState => {
    const layer = { ...createLayer(1), keyframes: [blankKeyframe(0, 20)] };
    const doc: Doc = { ...createDocument(), timelines: [{ name: 'Scene 1', layers: [layer] }] };
    return { doc, selection: null, subselection: null, pen: null, scope: null, layers: singleLayer(0), parked: [], frame, cells: { rows: { [layer.id]: [{ start: 2, end: 4 }] }, anchor: null, origin: 'timeline' } };
  };

  it('é o clique da régua e não muda nada no quadro atual', () => {
    const s = state(5);
    expect(goToFrame(s, 5)).toBeNull();
    const next = goToFrame(s, 11);
    expect(next?.frame).toBe(11);
    // O clique da régua tira as células.
    expect(next?.cells).toBeNull();
  });
});
