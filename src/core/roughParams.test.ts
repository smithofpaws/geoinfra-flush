import { describe, expect, it } from 'vitest';
import { refStroke } from './refCompare';
import { isRoughItem, ROUGH_DEFAULTS, ROUGH_LISTS, roughParamsFromJsfl } from './roughParams';

describe('listas de cada estilo e valores de fábrica', () => {
  it('listas de cada estilo na ordem do original (rótulos e itens)', () => {
    const labels = (k: 'ragged' | 'stipple' | 'hatched') => ROUGH_LISTS[k].map((l) => [l.label, l.items.map((i) => i.label)]);
    expect(labels('ragged')).toEqual([
      ['Pattern', ['Solid', 'Simple', 'Random', 'Dotted', 'Random Dotted', 'Triple Dotted', 'Random Triple Dotted']],
      ['Wave height', ['Flat', 'Wavy', 'Very Wavy', 'Wild']],
      ['Wave length', ['Very Short', 'Short', 'Medium', 'Long']],
    ]);
    expect(labels('stipple')).toEqual([
      ['Dot size', ['Tiny', 'Small', 'Medium', 'Large']],
      ['Dot variation', ['One Size', 'Small Variation', 'Varied Sizes', 'Random Sizes']],
      ['Density', ['Very Dense', 'Dense', 'Sparse', 'Very Sparse']],
    ]);
    expect(labels('hatched')).toEqual([
      ['Thickness', ['Hairline', 'Thin', 'Medium', 'Thick']],
      ['Space', ['Very Close', 'Close', 'Distant', 'Very Distant']],
      ['Jiggle', ['None', 'Bounce', 'Loose', 'Wild']],
      ['Rotate', ['None', 'Slight', 'Medium', 'Free']],
      ['Curve', ['Straight', 'Slight Curve', 'Medium Curve', 'Very Curved']],
      ['Length', ['Equal', 'Slight Variation', 'Medium Variation', 'Random']],
    ]);
  });

  it('valores de fábrica Simple/Wavy/Short, Small/Varied Sizes/Sparse, Hairline/Very Distant/None/None/Straight/Equal', () => {
    expect(ROUGH_DEFAULTS.ragged).toEqual({ pattern: 'simple', waveHeight: 'wavy', waveLength: 'short' });
    expect(ROUGH_DEFAULTS.stipple).toEqual({ dotSize: 'small', variation: 'varied-sizes', density: 'sparse' });
    expect(ROUGH_DEFAULTS.hatched).toEqual({ hatchThickness: 'hairline', space: 'very-distant', jiggle: 'none', rotate: 'none', curve: 'straight', length: 'equal' });
    for (const kind of ['ragged', 'stipple', 'hatched'] as const) for (const [field, id] of Object.entries(ROUGH_DEFAULTS[kind])) expect(isRoughItem(kind, field, id)).toBe(true);
  });

  it("roughParamsFromJsfl: textos da interface, Length deslocado, 'random' vira Equal, texto desconhecido vira o primeiro item", () => {
    expect(roughParamsFromJsfl('ragged', { pattern: 'random triple dotted', waveHeight: 'very wavy', waveLength: 'very short' })).toEqual({ pattern: 'random-triple-dotted', waveHeight: 'very-wavy', waveLength: 'very-short' });
    expect(roughParamsFromJsfl('stipple', { dotSize: 'tiny', variation: 'random sizes', density: 'very sparse' })).toEqual({ dotSize: 'tiny', variation: 'random-sizes', density: 'very-sparse' });
    const h = (length: string) => roughParamsFromJsfl('hatched', { hatchThickness: 'thick', space: 'very close', jiggle: 'wild', rotate: 'free', curve: 'very curved', length }).length;
    expect(h('equal')).toBe('equal');
    expect(h('slight')).toBe('slight-variation');
    expect(h('variation')).toBe('medium-variation');
    expect(h('medium variation')).toBe('random');
    expect(h('random')).toBe('equal');
    expect(h('slight variation')).toBe('equal');
    expect(roughParamsFromJsfl('ragged', { pattern: 'xyz' })).toEqual({ pattern: 'solid', waveHeight: 'flat', waveLength: 'very-short' });
  });

  it('refStroke lê os três estilos do script do original', () => {
    expect(refStroke({ color: '#000000', thickness: 4, style: 'ragged', pattern: 'dotted', waveHeight: 'wild', waveLength: 'long' }).pattern).toEqual({ kind: 'ragged', pattern: 'dotted', waveHeight: 'wild', waveLength: 'long' });
    expect(refStroke({ color: '#000000', thickness: 4, style: 'stipple', dotSize: 'large', variation: 'one size', density: 'dense' }).pattern).toEqual({ kind: 'stipple', dotSize: 'large', variation: 'one-size', density: 'dense' });
    expect(refStroke({ color: '#000000', thickness: 4, style: 'hatched', length: 'variation' }).pattern).toMatchObject({ kind: 'hatched', length: 'medium-variation' });
  });
});
