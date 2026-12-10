import { describe, expect, it } from 'vitest';
import { COLOR_FIELD_MAX, colorFieldChange, colorFieldValue, colorSliderPress, colorSliderThumbTop, colorSliderValue, liveHsbNumbers } from './colorSlider';
import { hsbShown } from './hsb';

describe('controle da seta', () => {
  it('colorSliderPress preso a minTop e maxTop; colorSliderValue só pelo y e preso a 0..máx; colorSliderThumbTop 1 no máximo e 211 no zero', () => {
    const bounds = { minTop: 0, maxTop: 800 };
    expect(colorSliderPress('r', 128, 160, bounds).top).toBe(49);
    expect(colorSliderPress('r', 0, 160, bounds).top).toBe(0); // 160 − 216 < 0: preso no topo
    expect(colorSliderPress('r', 255, 700, { minTop: 0, maxTop: 500 }).top).toBe(500); // preso na base
    const g = colorSliderPress('r', 128, 160, bounds);
    expect(g).toMatchObject({ field: 'r', max: 255 });
    expect(colorSliderValue(g, 160)).toBe(127);
    expect(colorSliderValue(g, 159)).toBe(128);
    expect(colorSliderValue(g, -500)).toBe(255);
    expect(colorSliderValue(g, 5000)).toBe(0);
    expect(colorSliderThumbTop(255, 255)).toBe(1);
    expect(colorSliderThumbTop(255, 0)).toBe(211);
    expect(colorSliderThumbTop(100, 50)).toBe(106);
    expect(COLOR_FIELD_MAX).toEqual({ r: 255, g: 255, b: 255, alpha: 100, h: 360, s: 100, v: 100 });
  });

  it('colorFieldChange: R, G e B trocam o canal e guardam o alfa; Alpha 69 → byte 176; H, S e B refazem pelos três números (#3366cc, B 80 → #3363cc) e devolvem os números; colorFieldValue; liveHsbNumbers', () => {
    const hsb = hsbShown('#3366cc');
    expect(colorFieldChange('r', 255, '#3366cc80', hsb)).toEqual({ color: '#ff66cc80', hsb: null });
    expect(colorFieldChange('g', 0, '#3366cc', hsb)).toEqual({ color: '#3300cc', hsb: null });
    expect(colorFieldChange('b', 1, '#3366cc', hsb)).toEqual({ color: '#336601', hsb: null });
    expect(colorFieldChange('alpha', 69, '#3366cc', hsb)).toEqual({ color: '#3366ccb0', hsb: null });
    expect(colorFieldChange('alpha', 100, '#3366cc80', hsb)).toEqual({ color: '#3366cc', hsb: null });
    expect(colorFieldChange('v', 80, '#3366cc', hsb)).toEqual({ color: '#3363cc', hsb });
    expect(colorFieldChange('h', 0, '#3366cc80', hsb)).toEqual({ color: '#cc333380', hsb: { h: 0, s: 75, v: 80 } });

    expect(colorFieldValue('r', '#3366cc', hsb)).toBe(0x33);
    expect(colorFieldValue('b', '#3366cc', hsb)).toBe(0xcc);
    expect(colorFieldValue('alpha', '#3366cc80', hsb)).toBe(50);
    expect(colorFieldValue('h', '#3366cc', hsb)).toBe(220);
    expect(colorFieldValue('v', '#3366cc', hsb)).toBe(80);

    expect(liveHsbNumbers(hsb, null, null)).toBe(hsb);
    expect(liveHsbNumbers(hsb, { field: 's', value: 10 }, null)).toEqual({ h: 220, s: 10, v: 80 });
    expect(liveHsbNumbers(hsb, { field: 'r', value: 10 }, null)).toBe(hsb);
    expect(liveHsbNumbers(hsb, null, '#ff0000')).toEqual({ h: 0, s: 100, v: 100 });
  });
});
