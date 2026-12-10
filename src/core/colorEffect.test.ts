import { describe, expect, it } from 'vitest';
import {
  FACTORY_COLOR_EFFECT_MEMORY,
  IDENTITY_FIELDS,
  IDENTITY_TRANSFORM,
  advancedFieldsOf,
  applyColorEffects,
  applyStageColorEffect,
  changeColorEffect,
  colorEffectStepAction,
  colorEffectView,
  colorFieldText,
  colorFieldValue,
  colorTransformOf,
  composeColorTransforms,
  isIdentityTransform,
  parseColorEffectField,
  rememberColorEffects,
  scrubColorField,
  selectedInstanceEffects,
  transformColor,
  updateSelectedColorEffects,
  type ColorEffect,
  type ColorEffectMemory,
} from './colorEffect';
import { frameContentAt, type GroupElement } from './document';
import { fadeContent } from './editInPlace';
import { breakApartSelection, pickableGroupAt } from './group';
import { buildSymbolScene } from './symbolScenario';
import type { Shape } from './shape';

const PALETTE: unknown[][] = [
  ['rect', [0, 0, 80, 60], '#3366cc', null],
  ['rect', [90, 0, 170, 60], '#ff9900', null],
  ['selectrect', [-10, -10, 180, 70]],
  ['symbol', 'graphic', 'Paleta', 'top left'],
];
const withEffect = (...steps: unknown[][]) => buildSymbolScene([...PALETTE, ...steps]);
const first = (doc: ReturnType<typeof buildSymbolScene>['doc']): GroupElement => frameContentAt(doc, 0, 0)!.elements[0]!;
const fillColors = (s: Shape): string[] => [...new Set(s.edges.flatMap((e) => [e.left?.color, e.right?.color]).filter((c): c is string => !!c))].sort();

describe('advancedFieldsOf', () => {
  it('Brightness 70 → 30% + 179, 33 → 67% + 84, -50 → 50% + 0; Tint vermelho 40% → 60% + 102; Alpha 30', () => {
    expect(advancedFieldsOf({ style: 'brightness', brightness: 70 })).toMatchObject({ redPercent: 30, redAmount: 179, greenPercent: 30, greenAmount: 179, bluePercent: 30, blueAmount: 179, alphaPercent: 100, alphaAmount: 0 });
    expect(advancedFieldsOf({ style: 'brightness', brightness: 33 })).toMatchObject({ redPercent: 67, redAmount: 84 });
    expect(advancedFieldsOf({ style: 'brightness', brightness: -50 })).toMatchObject({ redPercent: 50, redAmount: 0 });
    expect(advancedFieldsOf({ style: 'brightness', brightness: 100 })).toMatchObject({ redPercent: 0, redAmount: 255 });
    expect(advancedFieldsOf({ style: 'tint', color: '#ff0000', percent: 40 })).toMatchObject({ redPercent: 60, redAmount: 102, greenPercent: 60, greenAmount: 0, bluePercent: 60, blueAmount: 0 });
    expect(advancedFieldsOf({ style: 'tint', color: '#ffffff', percent: 50 })).toMatchObject({ redAmount: 128, greenAmount: 128, blueAmount: 128 });
    expect(advancedFieldsOf({ style: 'alpha', alpha: 30 })).toEqual({ ...IDENTITY_FIELDS, alphaPercent: 30 });
    expect(advancedFieldsOf(undefined)).toEqual(IDENTITY_FIELDS);
  });

  it('nunca devolve -0', () => {
    const effects: ColorEffect[] = [{ style: 'brightness', brightness: 0 }, { style: 'brightness', brightness: -100 }, { style: 'tint', color: '#000000', percent: 0 }];
    for (const e of effects) for (const v of Object.values(advancedFieldsOf(e))) expect(Object.is(v, -0)).toBe(false);
  });
});

describe('transformColor', () => {
  it('transformColor: floor(c·m/256) + soma preso em 0–255, também no alfa e com m negativo', () => {
    const m = (p: number) => colorTransformOf({ style: 'advanced', fields: { ...IDENTITY_FIELDS, redPercent: p } }).mult[0];
    expect([m(100), m(60), m(30), m(-50), m(67), m(99), m(50)]).toEqual([256, 154, 77, -128, 172, 253, 128]);
    // Brightness -50 em #3366cc dá (25, 51, 102); Brightness 70 dá (194, 209, 240).
    expect(transformColor('#3366cc', colorTransformOf({ style: 'brightness', brightness: -50 }))).toBe('#193366');
    expect(transformColor('#3366cc', colorTransformOf({ style: 'brightness', brightness: 70 }))).toBe('#c2d1f0');
    // Advanced 80% / -50% +200 / +(-60) / 50% +100: alfa 204 e vermelho 174 (51 com -50% dá -26, mais 200).
    const adv = colorTransformOf({ style: 'advanced', fields: { alphaPercent: 80, alphaAmount: 0, redPercent: -50, redAmount: 200, greenPercent: 100, greenAmount: -60, bluePercent: 50, blueAmount: 100 } });
    expect(transformColor('#3366cc', adv)).toBe('#ae2acacc');
    // Preso em 0 e em 255.
    expect(transformColor('#ff0000', colorTransformOf({ style: 'brightness', brightness: 70 }))).toBe('#ffb3b3');
    expect(transformColor('#000000', adv)).toBe('#c800' + '64cc');
    expect(transformColor('#ff000080', colorTransformOf({ style: 'alpha', alpha: 30 }))).toBe('#ff000026');
  });

  it('Brightness 0 e Tint 0% desenham igual a None', () => {
    expect(isIdentityTransform(colorTransformOf({ style: 'brightness', brightness: 0 }))).toBe(true);
    expect(isIdentityTransform(colorTransformOf({ style: 'tint', color: '#ff0000', percent: 0 }))).toBe(true);
    expect(colorTransformOf(undefined)).toEqual(IDENTITY_TRANSFORM);
    expect(transformColor('#3366cc', IDENTITY_TRANSFORM)).toBe('#3366cc');
    expect(transformColor('semcor', colorTransformOf({ style: 'alpha', alpha: 0 }))).toBe('semcor');
  });
});

describe('composeColorTransforms', () => {
  it('composeColorTransforms: m = floor(m1·m2/256), soma = s1 + floor(m1·s2/256)', () => {
    const outer = colorTransformOf({ style: 'tint', color: '#ff0000', percent: 40 });
    const inner = colorTransformOf({ style: 'brightness', brightness: 50 });
    const c = composeColorTransforms(outer, inner);
    expect(c.mult).toEqual([77, 77, 77, 256]);
    expect(c.add).toEqual([102 + 77, 77, 77, 0]);
    expect(composeColorTransforms(IDENTITY_TRANSFORM, inner)).toEqual(inner);
    expect(composeColorTransforms(outer, IDENTITY_TRANSFORM)).toEqual(outer);
  });
});

describe('applyColorEffects', () => {
  it('recolore o conteúdo, tira o efeito da instância e não aplica duas vezes', () => {
    const { doc } = withEffect(['cfx', 'tint', '#ff0000', 40]);
    const inst = first(doc);
    expect(inst.instance!.colorEffect).toEqual({ style: 'tint', color: '#ff0000', percent: 40 });
    const t = colorTransformOf(inst.instance!.colorEffect);
    const [out] = applyColorEffects([inst]);
    expect(out!.instance).toEqual({ symbolId: inst.instance!.symbolId, type: 'graphic' });
    expect(fillColors(out!.shape)).toEqual(['#3366cc', '#ff9900'].map((c) => transformColor(c, t)).sort());
    expect(applyColorEffects([out!])[0]).toBe(out);
    // O mesmo objeto a cada chamada (cache), e a geometria não muda.
    expect(applyColorEffects([inst])[0]).toBe(out);
    expect(out!.shape.edges.map((e) => e.seg)).toEqual(inst.shape.edges.map((e) => e.seg));
  });

  it('sem efeito devolve os mesmos objetos; não muta a entrada', () => {
    const { doc } = withEffect();
    const elements = frameContentAt(doc, 0, 0)!.elements;
    expect(applyColorEffects(elements)).toBe(elements);
    const { doc: doc2 } = withEffect(['cfx', 'alpha', 50]);
    const e2 = frameContentAt(doc2, 0, 0)!.elements;
    const copy = JSON.stringify(e2);
    applyColorEffects(e2);
    expect(JSON.stringify(e2)).toBe(copy);
  });

  it('um grupo comum passa o efeito de fora adiante; o de dentro compõe com o de fora', () => {
    const t = colorTransformOf({ style: 'alpha', alpha: 50 });
    const { doc } = withEffect(['cfx', 'brightness', -50]);
    const inst = first(doc);
    const group: GroupElement = { kind: 'group', shape: { edges: [] }, elements: [inst] };
    const [g] = applyColorEffects([group], t);
    const [i] = applyColorEffects([inst], t);
    expect(g!.elements[0]).toBe(i);
    const composed = composeColorTransforms(t, colorTransformOf(inst.instance!.colorEffect));
    expect(fillColors(i!.shape)).toEqual(['#3366cc', '#ff9900'].map((c) => transformColor(c, composed)).sort());
  });

  it('instância dentro de instância: os dois efeitos viram um só', () => {
    const { doc } = buildSymbolScene([
      ...PALETTE, ['cfx', 'tint', '#0000ff', 50], ['deselect'], ['selectrect', [-10, -10, 180, 70]], ['symbol', 'graphic', 'Duo', 'top left'], ['cfx', 'alpha', 50],
    ]);
    const outer = first(doc);
    const [out] = applyColorEffects([outer]);
    const inner = outer.elements[0]!;
    const composed = composeColorTransforms(colorTransformOf(outer.instance!.colorEffect), colorTransformOf(inner.instance!.colorEffect));
    expect(fillColors(out!.elements[0]!.shape)).toEqual(['#3366cc', '#ff9900'].map((c) => transformColor(c, composed)).sort());
    expect(out!.elements[0]!.instance!.colorEffect).toBeUndefined();
  });

  it('fadeContent esmaece a cor já com o efeito', () => {
    const { doc } = withEffect(['cfx', 'brightness', -50]);
    const faded = fadeContent(frameContentAt(doc, 0, 0)!);
    const withFx = transformColor('#3366cc', colorTransformOf({ style: 'brightness', brightness: -50 }));
    const half = (c: string) => '#' + [1, 3, 5].map((i) => Math.ceil((parseInt(c.slice(i, i + 2), 16) + 255) / 2).toString(16).padStart(2, '0')).join('');
    expect(fillColors(faded.elements[0]!.shape)).toContain(half(withFx));
  });
});

describe('campos', () => {
  it('parseColorEffectField: vírgula, decimais para o zero, faixa de cada campo, texto vira 0, nunca -0', () => {
    expect(parseColorEffectField('brightness', '33,7')).toBe(33);
    expect(parseColorEffectField('brightness', '-33.2')).toBe(-33);
    expect(parseColorEffectField('brightness', '150')).toBe(100);
    expect(parseColorEffectField('brightness', '-150')).toBe(-100);
    expect(parseColorEffectField('brightness', 'abc')).toBe(0);
    expect(parseColorEffectField('brightness', '')).toBe(0);
    expect(parseColorEffectField('tintPercent', '-10')).toBe(0);
    expect(parseColorEffectField('tintPercent', '150')).toBe(100);
    expect(parseColorEffectField('tintRed', '300')).toBe(255);
    expect(parseColorEffectField('tintGreen', '-5')).toBe(0);
    expect(parseColorEffectField('alpha', '150')).toBe(100);
    expect(parseColorEffectField('redPercent', '-150')).toBe(-100);
    expect(parseColorEffectField('redAmount', '300')).toBe(255);
    expect(parseColorEffectField('blueAmount', '-300')).toBe(-255);
    expect(parseColorEffectField('greenAmount', '12.6')).toBe(12);
    expect(Object.is(parseColorEffectField('brightness', '-0.4'), -0)).toBe(false);
  });

  it('scrubColorField: 1 por pixel, preso na faixa', () => {
    expect(scrubColorField('redPercent', 100, -18)).toBe(82);
    expect(scrubColorField('redPercent', 100, 30)).toBe(100);
    expect(scrubColorField('blueAmount', 0, -400)).toBe(-255);
    expect(scrubColorField('alphaAmount', 10, 2.4)).toBe(12);
  });

  it('colorFieldValue lê os campos de cada Style', () => {
    const tint: ColorEffect = { style: 'tint', color: '#102030', percent: 40 };
    expect([colorFieldValue(tint, 'tintPercent'), colorFieldValue(tint, 'tintRed'), colorFieldValue(tint, 'tintGreen'), colorFieldValue(tint, 'tintBlue')]).toEqual([40, 16, 32, 48]);
    expect(colorFieldValue(tint, 'redAmount')).toBe(advancedFieldsOf(tint).redAmount);
    expect(colorFieldValue(undefined, 'alpha')).toBe(100);
    expect(colorFieldText(null)).toBe('-');
    expect(colorFieldText(-4)).toBe('-4');
  });
});

describe('memória e gestos', () => {
  const mem: ColorEffectMemory = FACTORY_COLOR_EFFECT_MEMORY;

  it('rememberColorEffects: cada Style recebe o valor da instância que o tem', () => {
    expect(rememberColorEffects(mem, [undefined])).toBe(mem);
    expect(rememberColorEffects(mem, [{ style: 'advanced', fields: IDENTITY_FIELDS }])).toBe(mem);
    const m = rememberColorEffects(mem, [{ style: 'brightness', brightness: -19 }, { style: 'tint', color: '#0000ff', percent: 70 }, { style: 'alpha', alpha: 40 }]);
    expect(m).toEqual({ brightness: -19, tint: { color: '#0000ff', percent: 70 }, alpha: 40 });
    // A última na ordem vence.
    expect(rememberColorEffects(mem, [{ style: 'alpha', alpha: 10 }, { style: 'alpha', alpha: 20 }]).alpha).toBe(20);
    expect(mem).toEqual({ brightness: 0, tint: { color: '#ffffff', percent: 50 }, alpha: 100 });
  });

  it('changeColorEffect: Style aplica a memória, Advanced converte, None tira; campo muda só o próprio valor', () => {
    const memory: ColorEffectMemory = { brightness: -50, tint: { color: '#0000ff', percent: 70 }, alpha: 40 };
    const style = (s: 'none' | 'brightness' | 'tint' | 'advanced' | 'alpha', e?: ColorEffect) => changeColorEffect(e, { kind: 'style', style: s }, memory);
    expect(style('brightness')).toEqual({ style: 'brightness', brightness: -50 });
    expect(style('tint')).toEqual({ style: 'tint', color: '#0000ff', percent: 70 });
    expect(style('alpha')).toEqual({ style: 'alpha', alpha: 40 });
    expect(style('none', { style: 'alpha', alpha: 10 })).toBeUndefined();
    expect(style('advanced', { style: 'tint', color: '#ff0000', percent: 40 })).toEqual({ style: 'advanced', fields: advancedFieldsOf({ style: 'tint', color: '#ff0000', percent: 40 }) });
    expect(style('advanced')).toEqual({ style: 'advanced', fields: IDENTITY_FIELDS });
    const field = (f: Parameters<typeof colorFieldValue>[1], value: number, e?: ColorEffect) => changeColorEffect(e, { kind: 'field', field: f, value }, memory);
    expect(field('brightness', 20)).toEqual({ style: 'brightness', brightness: 20 });
    expect(field('alpha', 70)).toEqual({ style: 'alpha', alpha: 70 });
    expect(field('tintPercent', 60, { style: 'tint', color: '#ff0000', percent: 40 })).toEqual({ style: 'tint', color: '#ff0000', percent: 60 });
    expect(field('tintGreen', 128, { style: 'tint', color: '#ff0000', percent: 40 })).toEqual({ style: 'tint', color: '#ff8000', percent: 40 });
    expect(field('tintRed', 0)).toEqual({ style: 'tint', color: '#0000ff', percent: 70 });
    expect(field('redPercent', -40, { style: 'tint', color: '#ff0000', percent: 40 })).toEqual({ style: 'advanced', fields: { ...advancedFieldsOf({ style: 'tint', color: '#ff0000', percent: 40 }), redPercent: -40 } });
    expect(changeColorEffect({ style: 'tint', color: '#ff0000', percent: 40 }, { kind: 'tintColor', color: '#00FF0080' }, memory)).toEqual({ style: 'tint', color: '#00ff00', percent: 40 });
    expect(changeColorEffect(undefined, { kind: 'tintColor', color: '#112233' }, memory)).toEqual({ style: 'tint', color: '#112233', percent: 70 });
  });

  it('colorEffectStepAction: o passo de cada Style e de cada campo', () => {
    expect(colorEffectStepAction({ kind: 'style', style: 'brightness' })).toBe('colorEffect.styleBrightness');
    expect(colorEffectStepAction({ kind: 'style', style: 'tint' })).toBe('colorEffect.styleTint');
    expect(colorEffectStepAction({ kind: 'style', style: 'alpha' })).toBe('colorEffect.styleAlpha');
    expect(colorEffectStepAction({ kind: 'style', style: 'advanced' })).toBe('colorEffect.styleAdvanced');
    expect(colorEffectStepAction({ kind: 'style', style: 'none' })).toBe('colorEffect.styleNone');
    expect(colorEffectStepAction({ kind: 'field', field: 'brightness', value: 1 })).toBe('colorEffect.brightness');
    for (const f of ['tintPercent', 'tintRed', 'tintGreen', 'tintBlue'] as const) expect(colorEffectStepAction({ kind: 'field', field: f, value: 1 })).toBe('colorEffect.tint');
    expect(colorEffectStepAction({ kind: 'tintColor', color: '#ff0000' })).toBe('colorEffect.tint');
    expect(colorEffectStepAction({ kind: 'field', field: 'alpha', value: 1 })).toBe('colorEffect.alpha');
    expect(colorEffectStepAction({ kind: 'field', field: 'blueAmount', value: 1 })).toBe('colorEffect.advanced');
  });
});

describe('colorEffectView', () => {
  it('colorEffectView: Style null com Styles diferentes, null nos campos diferentes', () => {
    expect(colorEffectView([undefined])).toEqual({ style: 'none', values: {} });
    expect(colorEffectView([{ style: 'tint', color: '#ff0000', percent: 40 }, { style: 'brightness', brightness: 5 }])).toEqual({ style: null, values: {} });
    const two = colorEffectView([{ style: 'advanced', fields: IDENTITY_FIELDS }, { style: 'advanced', fields: { ...IDENTITY_FIELDS, redPercent: 50 } }]);
    expect(two.style).toBe('advanced');
    expect(two.values.redPercent).toBeNull();
    expect(two.values.alphaPercent).toBe(100);
    const tints = colorEffectView([{ style: 'tint', color: '#ff0000', percent: 40 }, { style: 'tint', color: '#00ff00', percent: 40 }]);
    expect(tints).toMatchObject({ style: 'tint', tintColor: null, values: { tintPercent: 40, tintRed: null, tintGreen: null, tintBlue: 0 } });
    expect(colorEffectView([{ style: 'alpha', alpha: 30 }])).toEqual({ style: 'alpha', values: { alpha: 30 } });
  });
});

describe('seleção do palco', () => {
  const twoInstances = () => buildSymbolScene([...PALETTE, ['deselect'], ['place', 'Paleta', 300, 200], ['selectrect', [-20, -20, 500, 400]]]);

  it('applyStageColorEffect: todas as instâncias selecionadas; o mesmo doc sem mudança; null com outra coisa na seleção', () => {
    const s = twoInstances();
    expect(selectedInstanceEffects(s.doc, s.selection)).toEqual([undefined, undefined]);
    const next = applyStageColorEffect(s.doc, s.selection, { kind: 'style', style: 'alpha' }, FACTORY_COLOR_EFFECT_MEMORY)!;
    const els = frameContentAt(next, 0, 0)!.elements;
    expect(els.map((e) => e.instance!.colorEffect)).toEqual([{ style: 'alpha', alpha: 100 }, { style: 'alpha', alpha: 100 }]);
    // Nada muda: o próprio documento.
    expect(applyStageColorEffect(s.doc, s.selection, { kind: 'style', style: 'none' }, FACTORY_COLOR_EFFECT_MEMORY)).toBe(s.doc);
    // Não muta o de antes e não deixa a chave `undefined`.
    expect('colorEffect' in frameContentAt(s.doc, 0, 0)!.elements[0]!.instance!).toBe(false);
    const cleared = applyStageColorEffect(next, s.selection, { kind: 'style', style: 'none' }, FACTORY_COLOR_EFFECT_MEMORY)!;
    expect('colorEffect' in frameContentAt(cleared, 0, 0)!.elements[0]!.instance!).toBe(false);
    // Forma solta junto: nada a fazer.
    const mixed = buildSymbolScene([...PALETTE, ['deselect'], ['rect', [300, 200, 340, 240], '#ff0000', null], ['selectrect', [-20, -20, 500, 400]]]);
    expect(selectedInstanceEffects(mixed.doc, mixed.selection)).toEqual([]);
    expect(applyStageColorEffect(mixed.doc, mixed.selection, { kind: 'style', style: 'alpha' }, FACTORY_COLOR_EFFECT_MEMORY)).toBeNull();
    expect(updateSelectedColorEffects(s.doc, null, () => undefined)).toBeNull();
  });

  it('várias camadas: todas as instâncias selecionadas em todas as camadas', () => {
    const s = buildSymbolScene([...PALETTE, ['deselect'], ['layer'], ['place', 'Paleta', 300, 200], ['deselect'], ['all']]);
    expect(s.selection!.others?.length).toBe(1);
    const next = applyStageColorEffect(s.doc, s.selection, { kind: 'field', field: 'brightness', value: 30 }, FACTORY_COLOR_EFFECT_MEMORY)!;
    expect(frameContentAt(next, 0, 0)!.elements[0]!.instance!.colorEffect).toEqual({ style: 'brightness', brightness: 30 });
    expect(frameContentAt(next, 1, 0)!.elements[0]!.instance!.colorEffect).toEqual({ style: 'brightness', brightness: 30 });
  });

  it('instância com Alpha 0 continua clicável', () => {
    const { doc } = withEffect(['cfx', 'alpha', 0]);
    expect(pickableGroupAt(frameContentAt(doc, 0, 0)!.elements, [40, 30], 3)).toBe(0);
  });

  it('Break Apart: as formas ficam com as cores do símbolo; a instância de dentro com o próprio efeito', () => {
    const { doc, selection } = withEffect(['cfx', 'tint', '#ff0000', 40]);
    const content = frameContentAt(doc, 0, 0)!;
    const edit = breakApartSelection(content, { lifted: selection!.lifted, groups: selection!.groups ?? [] })!;
    expect(fillColors(edit.content.shape)).toEqual(['#3366cc', '#ff9900']);
    const nested = buildSymbolScene([
      ...PALETTE, ['cfx', 'tint', '#0000ff', 50], ['deselect'], ['selectrect', [-10, -10, 180, 70]], ['symbol', 'graphic', 'Duo', 'top left'], ['cfx', 'alpha', 50],
    ]);
    const c2 = frameContentAt(nested.doc, 0, 0)!;
    const out = breakApartSelection(c2, { lifted: nested.selection!.lifted, groups: nested.selection!.groups ?? [] })!;
    expect(out.content.elements).toHaveLength(1);
    expect(out.content.elements[0]!.instance!.colorEffect).toEqual({ style: 'tint', color: '#0000ff', percent: 50 });
  });
});
