import { describe, expect, it } from 'vitest';
import type { AdvancedParams } from './advancedAdjust';
import {
  ADV_ANGLE_RANGE,
  ADV_STRENGTH_RANGE,
  FACTORY_ADVANCED_MEMORY,
  NO_PREVIEW,
  advancedField,
  advancedParams,
  confirmPreview,
  diffFieldEdit,
  editAdvancedField,
  openAdvancedDialog,
  rememberAdvanced,
  sliderValue,
  toggleAngle,
  type AdvancedDialogFields,
} from './advancedDialog';
import { adjustStepAction } from './historyPanel';

const typed = (text: string, key: string, sel?: [number, number]) => {
  const f = { text, value: Number(text) };
  return editAdvancedField(f, sel ?? [0, text.length], key, ADV_STRENGTH_RANGE);
};

describe('advancedDialog: campos', () => {
  it('editAdvancedField: aceito como digitado com cursor depois; acima da faixa avisa e volta ao último válido; recusado volta formatado com o cursor no começo da seleção; ".5" é 0,5 e "." recusado', () => {
    const a = typed('0', '5');
    expect(a).toEqual({ field: { text: '5', value: 5 }, caret: 1, alert: null });
    // "05" fica como digitado
    const lead = editAdvancedField({ text: '0', value: 0 }, [1, 1], '5', ADV_STRENGTH_RANGE);
    expect(lead.field).toEqual({ text: '05', value: 5 });
    // "12." e "12.5"
    const dot = editAdvancedField({ text: '12', value: 12 }, [2, 2], '.', ADV_STRENGTH_RANGE);
    expect(dot.field).toEqual({ text: '12.', value: 12 });
    expect(editAdvancedField(dot.field, [3, 3], '5', ADV_STRENGTH_RANGE).field).toEqual({ text: '12.5', value: 12.5 });
    // '-' sobre o 0 selecionado: o campo volta e o cursor fica onde o caractere entraria; o '5' seguinte dá 50
    const neg = typed('0', '-');
    expect(neg).toEqual({ field: { text: '0', value: 0 }, caret: 0, alert: null });
    expect(editAdvancedField(neg.field, [neg.caret, neg.caret], '5', ADV_STRENGTH_RANGE).field.text).toBe('50');
    // sobre "100": '-' e depois '5' dão "5100" e o aviso
    const hundred = editAdvancedField(advancedField(100), [0, 3], '-', ADV_STRENGTH_RANGE);
    expect(hundred.field.text).toBe('100');
    const big = editAdvancedField(hundred.field, [0, 0], '5', ADV_STRENGTH_RANGE);
    expect(big.alert).toBe('Type a number from 0 to 100.');
    expect(big.field).toEqual(advancedField(100));
    expect(editAdvancedField(advancedField(90), [0, 0], '5', ADV_ANGLE_RANGE).alert).toBe('Type a number from 0 to 180.');
    // vírgula, letra, vazio: recusados sem aviso, o campo volta ao último válido ("05" apagado vira "5")
    expect(typed('7', ',', [1, 1]).alert).toBeNull();
    expect(editAdvancedField({ text: '05', value: 5 }, [0, 2], '', ADV_STRENGTH_RANGE).field).toEqual({ text: '5', value: 5 });
    expect(typed('75', 'a').field.text).toBe('75');
    // ".5" é número (0,5); "." sozinho não
    expect(editAdvancedField({ text: '0', value: 0 }, [0, 1], '.5', ADV_STRENGTH_RANGE).field).toEqual({ text: '.5', value: 0.5 });
    expect(editAdvancedField({ text: '3', value: 3 }, [0, 1], '.', ADV_STRENGTH_RANGE).field.text).toBe('3');
  });

  it('advancedParams trunca força e ângulos (12.7 → 12, 99.9 → 99) e caixa desmarcada dá null; rememberAdvanced não guarda a força e não muda a outra janela', () => {
    const open = openAdvancedDialog('smooth', FACTORY_ADVANCED_MEMORY);
    const fields: AdvancedDialogFields = { ...open, strength: { text: '12.7', value: 12.7 }, below: { text: '45.9', value: 45.9 }, aboveOn: true };
    expect(advancedParams(fields)).toEqual({ kind: 'smooth', below: 45, above: 110, strength: 12 });
    expect(advancedParams({ ...open, strength: { text: '99.9', value: 99.9 } })).toEqual({ kind: 'smooth', below: 90, above: null, strength: 99 });
    expect(advancedParams({ ...open, kind: 'straighten', strength: { text: '99.9', value: 99.9 } })).toEqual({ kind: 'straighten', strength: 99 });

    const mem = rememberAdvanced(FACTORY_ADVANCED_MEMORY, { ...fields, preview: false });
    expect(mem.smooth).toEqual({ belowOn: true, below: 45.9, aboveOn: true, above: 110, preview: false });
    expect(mem.straighten).toEqual(FACTORY_ADVANCED_MEMORY.straighten);
    const reopened = openAdvancedDialog('smooth', mem);
    expect(reopened.strength).toEqual(advancedField(0));
    const mem2 = rememberAdvanced(mem, { ...openAdvancedDialog('straighten', mem), preview: false });
    expect(mem2.smooth).toEqual(mem.smooth);
    expect(openAdvancedDialog('straighten', mem2).preview).toBe(false);
  });

  it('toggleAngle e sliderValue: a única caixa marcada não desmarca; slider relativo preso na faixa', () => {
    const open = openAdvancedDialog('smooth', FACTORY_ADVANCED_MEMORY);
    const c1 = toggleAngle(open, 'below');
    expect([c1.belowOn, c1.aboveOn]).toEqual([false, true]);
    const c2 = toggleAngle(c1, 'above');
    expect([c2.belowOn, c2.aboveOn]).toEqual([true, false]);
    const both = toggleAngle(open, 'above');
    expect([both.belowOn, both.aboveOn]).toEqual([true, true]);
    expect(Math.abs(sliderValue(0, 50, ADV_STRENGTH_RANGE) - 24)).toBeLessThanOrEqual(1);
    expect(sliderValue(0, -30, ADV_STRENGTH_RANGE)).toBe(0);
    expect(sliderValue(90, 500, ADV_ANGLE_RANGE)).toBe(180);
  });

  it('linha do OK: adjustStepAction(kind) dá Smooth e Straighten', () => {
    expect(adjustStepAction('smooth')).toBe('selection.smooth');
    expect(adjustStepAction('straighten')).toBe('selection.straighten');
  });

  it('imutabilidade: as funções não mudam o recebido', () => {
    const open = Object.freeze({ ...openAdvancedDialog('smooth', FACTORY_ADVANCED_MEMORY) });
    expect(() => toggleAngle(open, 'below')).not.toThrow();
    expect(() => rememberAdvanced(Object.freeze(FACTORY_ADVANCED_MEMORY), open)).not.toThrow();
    expect(() => confirmPreview(Object.freeze({ ...NO_PREVIEW }), open)).not.toThrow();
  });
});

describe('advancedDialog: Preview', () => {
  const open = openAdvancedDialog('smooth', FACTORY_ADVANCED_MEMORY);
  const withStrength = (f: AdvancedDialogFields, text: string): AdvancedDialogFields => ({ ...f, strength: { text, value: Number(text) } });

  it('confirmPreview: força >= 1 roda; 0 e 0.5 mostram o original e mantêm lastRun; Preview desligado mostra o original', () => {
    expect(NO_PREVIEW).toEqual({ shown: null, lastRun: null });
    const p100 = confirmPreview(NO_PREVIEW, withStrength(open, '100'));
    const params: AdvancedParams = { kind: 'smooth', below: 90, above: null, strength: 100 };
    expect(p100).toEqual({ shown: params, lastRun: params });
    expect(confirmPreview(p100, withStrength(open, '0'))).toEqual({ shown: null, lastRun: params });
    expect(confirmPreview(p100, withStrength(open, '0.5'))).toEqual({ shown: null, lastRun: params });
    expect(confirmPreview(p100, { ...withStrength(open, '100'), preview: false })).toEqual({ shown: null, lastRun: params });
    // força decimal roda com a parte inteira
    expect(confirmPreview(NO_PREVIEW, withStrength(open, '12.7')).shown).toMatchObject({ strength: 12 });
    // nada rodou: lastRun segue null
    expect(confirmPreview(NO_PREVIEW, withStrength(open, '0'))).toEqual(NO_PREVIEW);
  });
});

describe('advancedDialog: diffFieldEdit', () => {
  it('diffFieldEdit: o trecho trocado e o inserido (tecla no meio, seleção trocada, Delete) — o mesmo do diffEdit antigo', () => {
    // tecla no fim
    expect(diffFieldEdit('1', '12')).toEqual({ selection: [1, 1], inserted: '2' });
    // tecla no meio
    expect(diffFieldEdit('15', '105')).toEqual({ selection: [1, 1], inserted: '0' });
    // seleção trocada: o texto todo vira outra coisa
    expect(diffFieldEdit('75', '9')).toEqual({ selection: [0, 2], inserted: '9' });
    // Delete / Backspace: nada entra
    expect(diffFieldEdit('123', '13')).toEqual({ selection: [1, 2], inserted: '' });
    expect(diffFieldEdit('5', '')).toEqual({ selection: [0, 1], inserted: '' });
    // nada mudou
    expect(diffFieldEdit('7', '7')).toEqual({ selection: [1, 1], inserted: '' });
  });
});
