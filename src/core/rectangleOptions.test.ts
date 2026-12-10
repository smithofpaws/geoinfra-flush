import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RECTANGLE_OPTIONS,
  RECTANGLE_CORNERS,
  RECTANGLE_OPTIONS_TOOLS,
  arrowRadiusDirection,
  cornerFieldEnabled,
  formatCornerRadius,
  nudgeCornerRadii,
  parseCornerRadiusField,
  radiusArrowSteps,
  resetRectangleOptions,
  setCornerRadius,
  setRadiusFromSlider,
  sliderEnabled,
  sliderPosition,
  toggleCornerLock,
  type RectangleOptions,
} from './rectangleOptions';
import { cornerCurveCount, roundedRectangleShape, rectangleShape, type Shape } from './shape';
import { rectangleDragBox, rectangleDragTooSmall, shapeFromDrag } from './drawingTools';

const open = (tl: number, tr: number, bl: number, br: number): RectangleOptions => ({
  locked: false,
  radii: { topLeft: tl, topRight: tr, bottomLeft: bl, bottomRight: br },
});

describe('Rectangle Options: estado', () => {
  it('fábrica: 0.00 nos quatro, cadeado fechado, slider no meio, ordem TL TR BL BR', () => {
    expect(RECTANGLE_CORNERS).toEqual(['topLeft', 'topRight', 'bottomLeft', 'bottomRight']);
    expect(DEFAULT_RECTANGLE_OPTIONS.locked).toBe(true);
    for (const c of RECTANGLE_CORNERS) expect(formatCornerRadius(DEFAULT_RECTANGLE_OPTIONS.radii[c])).toBe('0.00');
    expect(sliderPosition(DEFAULT_RECTANGLE_OPTIONS)).toBe(0);
    expect(formatCornerRadius(-20)).toBe('-20.00');
  });

  it('a seção é só da Rectangle (RECTANGLE_OPTIONS_TOOLS)', () => {
    expect([...RECTANGLE_OPTIONS_TOOLS]).toEqual(['rectangle']);
  });

  it('campo: 2.7/2.555 → 2, −2.7 → −2, 99999/12345.678 → 9999, −99999 → −9999, abc e vazio → 0, ±100..±5000 como estão', () => {
    expect(parseCornerRadiusField('2.7')).toBe(2);
    expect(parseCornerRadiusField('2.555')).toBe(2);
    expect(parseCornerRadiusField('2,7')).toBe(2);
    expect(parseCornerRadiusField('-2.7')).toBe(-2);
    expect(parseCornerRadiusField('99999')).toBe(9999);
    expect(parseCornerRadiusField('12345.678')).toBe(9999);
    expect(parseCornerRadiusField('-99999')).toBe(-9999);
    expect(parseCornerRadiusField('abc')).toBe(0);
    expect(parseCornerRadiusField('')).toBe(0);
    for (const v of [100, 101, -100, -101, 1000, 5000, -1000, -5000, 999, -999]) expect(parseCornerRadiusField(String(v))).toBe(v);
  });

  it('cadeado fechado muda os quatro e só o de cima à esquerda é editável', () => {
    const o = DEFAULT_RECTANGLE_OPTIONS;
    expect(cornerFieldEnabled(o, 'topLeft')).toBe(true);
    for (const c of ['topRight', 'bottomLeft', 'bottomRight'] as const) {
      expect(cornerFieldEnabled(o, c)).toBe(false);
      expect(setCornerRadius(o, c, 7)).toBe(o);
    }
    expect(setCornerRadius(o, 'topLeft', 20).radii).toEqual({ topLeft: 20, topRight: 20, bottomLeft: 20, bottomRight: 20 });
  });

  it('cadeado aberto: campos independentes, slider desabilitado', () => {
    const o = setCornerRadius(toggleCornerLock(setCornerRadius(DEFAULT_RECTANGLE_OPTIONS, 'topLeft', 20)), 'bottomRight', 5);
    expect(o.radii).toEqual({ topLeft: 20, topRight: 20, bottomLeft: 20, bottomRight: 5 });
    expect(sliderEnabled(o)).toBe(false);
    expect(setRadiusFromSlider(o, 50)).toBe(o);
    expect(cornerFieldEnabled(o, 'bottomRight')).toBe(true);
  });

  it('fechar o cadeado copia o de cima à esquerda (10/20/30/40 → 10)', () => {
    const closed = toggleCornerLock(open(10, 20, 30, 40));
    expect(closed.locked).toBe(true);
    expect(closed.radii).toEqual({ topLeft: 10, topRight: 10, bottomLeft: 10, bottomRight: 10 });
  });

  it('slider −100..100 nos quatro, polegar some fora de ±100', () => {
    const o = DEFAULT_RECTANGLE_OPTIONS;
    expect(setRadiusFromSlider(o, 61).radii.bottomRight).toBe(61);
    expect(setRadiusFromSlider(o, 500).radii.topLeft).toBe(100);
    expect(setRadiusFromSlider(o, -500).radii.topLeft).toBe(-100);
    expect(sliderPosition(setCornerRadius(o, 'topLeft', 150))).toBeNull();
    expect(sliderPosition(setCornerRadius(o, 'topLeft', -100))).toBe(-100);
  });

  it('Reset: 0 e cadeado fechado', () => {
    expect(resetRectangleOptions()).toEqual(DEFAULT_RECTANGLE_OPTIONS);
  });

  it('radiusArrowSteps contra a tabela medida (±1; exato em 1, 20, 250, 300, 400, 500 ms)', () => {
    const measured: [number, number][] = [[1, 0], [20, 1], [50, 2], [80, 4], [120, 4], [160, 6], [200, 7], [250, 8], [300, 10], [400, 13], [500, 16], [800, 26]];
    for (const [ms, steps] of measured) expect(Math.abs(radiusArrowSteps(ms) - steps)).toBeLessThanOrEqual(1);
    for (const ms of [1, 20, 250, 300, 400, 500]) expect(radiusArrowSteps(ms)).toBe(measured.find((m) => m[0] === ms)![1]);
  });

  it('nudgeCornerRadii soma aos quatro com o cadeado aberto (10/20/30/40 − 5 → 5/15/25/35) e corta em ±9999', () => {
    expect(nudgeCornerRadii(open(10, 20, 30, 40), -5).radii).toEqual({ topLeft: 5, topRight: 15, bottomLeft: 25, bottomRight: 35 });
    expect(nudgeCornerRadii(open(9990, 0, 0, -9990), 50).radii).toEqual({ topLeft: 9999, topRight: 50, bottomLeft: 50, bottomRight: -9940 });
    expect(nudgeCornerRadii(DEFAULT_RECTANGLE_OPTIONS, 3).radii.topRight).toBe(3);
  });

  it('arrowRadiusDirection: baixo +1, cima −1', () => {
    expect(arrowRadiusDirection('ArrowDown')).toBe(1);
    expect(arrowRadiusDirection('ArrowUp')).toBe(-1);
    expect(arrowRadiusDirection('ArrowLeft')).toBeNull();
  });

  it('as funções não tocam o documento nem o History (puras; RectangleOptions fora de Doc)', () => {
    const o = open(1, 2, 3, 4);
    const frozen = JSON.stringify(o);
    nudgeCornerRadii(o, 3);
    setCornerRadius(o, 'topLeft', 9);
    toggleCornerLock(o);
    expect(JSON.stringify(o)).toBe(frozen);
  });
});

const fillRed = { color: '#ff0000' };
const segs = (s: Shape) => s.edges.map((e) => e.seg);

describe('Rectangle Options: geometria', () => {
  it('cornerCurveCount (20 e 3ρ; 10 × 30 com 4/2/0/3; 20 × 60 com 7/6)', () => {
    expect(cornerCurveCount(20, 100)).toBe(1);
    expect(cornerCurveCount(21, 100)).toBe(2);
    expect(cornerCurveCount(10, 30)).toBe(1);
    expect(cornerCurveCount(11, 30)).toBe(2);
    expect(cornerCurveCount(4, 10)).toBe(2);
    expect(cornerCurveCount(3, 10)).toBe(1);
    expect(cornerCurveCount(2, 10)).toBe(1);
    expect(cornerCurveCount(7, 20)).toBe(2);
    expect(cornerCurveCount(6, 20)).toBe(1);
  });

  it('raio cortado canto a canto (80/80/80/0 num 200 × 100 → 50/50/50/0)', () => {
    const rect = { left: 50, top: 50, right: 250, bottom: 150 };
    const a = roundedRectangleShape(rect, { topLeft: 80, topRight: 80, bottomLeft: 80, bottomRight: 0 }, fillRed, null);
    const b = roundedRectangleShape(rect, { topLeft: 50, topRight: 50, bottomLeft: 50, bottomRight: 0 }, fillRed, null);
    expect(a).toEqual(b);
    expect(roundedRectangleShape(rect, 999, fillRed, null)).toEqual(roundedRectangleShape(rect, 50, fillRed, null));
  });

  it('negativo côncavo com centro no canto', () => {
    const rect = { left: 49.95, top: 200, right: 249.95, bottom: 300 };
    const s = roundedRectangleShape(rect, { topLeft: -20, topRight: 0, bottomLeft: 0, bottomRight: 0 }, fillRed, null);
    const curve = s.edges.find((e) => !e.seg.line)!.seg;
    // entre (69.95,200) e (49.95,220), com o controle para dentro, em (69.95,220); o sentido é o horário (sai de baixo)
    expect(curve.a).toEqual([49.95, 220]);
    expect(curve.c).toEqual([69.95, 220]);
    expect(curve.b).toEqual([69.95, 200]);
  });

  it('traço, sem traço, sem preenchimento: os mesmos pontos', () => {
    const rect = { left: 50, top: 50, right: 250, bottom: 150 };
    const a = roundedRectangleShape(rect, 30, fillRed, { color: '#000000', thickness: 1 });
    const b = roundedRectangleShape(rect, 30, null, null);
    expect(segs(a)).toEqual(segs(b));
    expect(a.edges.length).toBe(12);
  });

  it('todos 0 = rectangleShape', () => {
    const rect = { left: 50, top: 50, right: 250, bottom: 150 };
    expect(roundedRectangleShape(rect, 0, fillRed, null)).toEqual(rectangleShape(rect, fillRed, null));
  });

  it('Shift quadrado do lado maior e Alt do centro ((350,250)-(420,290) → (280,210)-(420,290))', () => {
    expect(rectangleDragBox([50, 200], [150, 260], true, false)).toEqual({ left: 50, top: 200, right: 150, bottom: 300 });
    expect(rectangleDragBox([350, 250], [420, 290], false, true)).toEqual({ left: 280, top: 210, right: 420, bottom: 290 });
    expect(rectangleDragBox([350, 250], [420, 290], true, true)).toEqual({ left: 280, top: 180, right: 420, bottom: 320 });
  });

  it('arraste pequeno: 1×1, 3×2, 4×4, 0×40 nada; 5×5, 2×10, 1×30 desenham (mouse: true)', () => {
    const style = { fill: fillRed, stroke: null };
    const draw = (w: number, h: number) => shapeFromDrag('rectangle', [100, 100], [100 + w, 100 + h], false, style, { mouse: true });
    for (const [w, h] of [[1, 1], [3, 2], [4, 4], [0, 40], [40, 0]] as const) expect(draw(w, h)).toBeNull();
    for (const [w, h] of [[5, 5], [2, 10], [10, 2], [1, 30]] as const) expect(draw(w, h)).not.toBeNull();
    expect(rectangleDragTooSmall({ left: 0, top: 0, right: 4, bottom: 4 })).toBe(true);
    expect(rectangleDragTooSmall({ left: 0, top: 0, right: 5, bottom: 5 })).toBe(false);
    // sem `mouse` (MCP) o limite não vale
    expect(shapeFromDrag('rectangle', [100, 100], [102, 102], false, style)).not.toBeNull();
  });
});
