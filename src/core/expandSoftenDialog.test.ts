import { describe, expect, it } from 'vitest';
import {
  checkDistance,
  checkExpandFields,
  checkSoftenFields,
  EXPAND_DISTANCE_RANGE,
  EXPAND_SOFTEN_ALERTS,
  FACTORY_EXPAND_SOFTEN_MEMORY,
  openExpandDialog,
  openSoftenDialog,
  parseExpandSoftenPrefs,
  parseStepsText,
  rememberExpand,
  rememberSoften,
  serializeExpandSoftenPrefs,
} from './expandSoftenDialog';

describe('expandSoftenDialog', () => {
  it('fábrica 4 px/Expand e 4 px/4/Expand', () => {
    expect(openExpandDialog(FACTORY_EXPAND_SOFTEN_MEMORY)).toEqual({ distance: '4 px', inset: false });
    expect(openSoftenDialog(FACTORY_EXPAND_SOFTEN_MEMORY)).toEqual({ distance: '4 px', steps: '4', inset: false });
  });

  it('parseExpandSoftenPrefs com null, JSON inválido, versão 2, distância fora da faixa ou passos 0 → a fábrica daquela janela', () => {
    expect(parseExpandSoftenPrefs(null)).toEqual(FACTORY_EXPAND_SOFTEN_MEMORY);
    expect(parseExpandSoftenPrefs('{')).toEqual(FACTORY_EXPAND_SOFTEN_MEMORY);
    expect(parseExpandSoftenPrefs(JSON.stringify({ version: 2, expand: { distance: 7, inset: true }, soften: { distance: 7, steps: 3, inset: true } }))).toEqual(FACTORY_EXPAND_SOFTEN_MEMORY);
    const half = JSON.parse(serializeExpandSoftenPrefs({ expand: { distance: 500, inset: true }, soften: { distance: 3.5, steps: 6, inset: true } }));
    expect(parseExpandSoftenPrefs(JSON.stringify(half))).toEqual({ expand: FACTORY_EXPAND_SOFTEN_MEMORY.expand, soften: { distance: 3.5, steps: 6, inset: true } });
    half.soften.steps = 0;
    half.expand.distance = 7.5;
    expect(parseExpandSoftenPrefs(JSON.stringify(half))).toEqual({ expand: { distance: 7.5, inset: true }, soften: FACTORY_EXPAND_SOFTEN_MEMORY.soften });
  });

  it('serialize → parse devolve a memória (fechar e abrir o programa)', () => {
    const m = { expand: { distance: 7.5, inset: true }, soften: { distance: 3.5, steps: 6, inset: true } };
    expect(parseExpandSoftenPrefs(serializeExpandSoftenPrefs(m))).toEqual(m);
  });

  it('parseStepsText: o inteiro do começo do texto', () => {
    expect(parseStepsText('2.5')).toBe(2);
    expect(parseStepsText('3 px')).toBe(3);
    expect(parseStepsText('05')).toBe(5);
    expect(parseStepsText('+3')).toBe(3);
    expect(parseStepsText('a')).toBeNull();
    expect(parseStepsText('')).toBeNull();
  });

  it('checkDistance confere depois do corte no twip (0.04 recusado, 144.01 aceito como 144) e o texto só é conferido no OK', () => {
    const rangeAlert = EXPAND_SOFTEN_ALERTS.expandRange;
    expect(checkDistance('0.04', EXPAND_DISTANCE_RANGE, rangeAlert)).toEqual({ ok: false, alert: rangeAlert });
    expect(checkDistance('144.01', { min: 0.05, max: 144 }, rangeAlert)).toEqual({ ok: true, px: 144 });
    expect(checkDistance('2.123', EXPAND_DISTANCE_RANGE, rangeAlert)).toEqual({ ok: true, px: 2.1 });
    expect(checkDistance('7,5', EXPAND_DISTANCE_RANGE, rangeAlert)).toEqual({ ok: false, alert: EXPAND_SOFTEN_ALERTS.invalidMeasure });
    expect(checkDistance('1 in', EXPAND_DISTANCE_RANGE, rangeAlert)).toEqual({ ok: true, px: 72 });
    expect(checkExpandFields({ distance: 'a', inset: false })).toEqual({ ok: false, alert: EXPAND_SOFTEN_ALERTS.invalidMeasure, field: 'distance' });
    expect(checkExpandFields({ distance: '5px', inset: true })).toEqual({ ok: true, params: { distance: 5, inset: true } });
  });

  it('Soften: os passos são conferidos antes da distância', () => {
    expect(checkSoftenFields({ distance: 'a', steps: 'a', inset: false })).toMatchObject({ ok: false, alert: EXPAND_SOFTEN_ALERTS.integer, field: 'steps' });
    expect(checkSoftenFields({ distance: '999', steps: '999', inset: false })).toMatchObject({ ok: false, alert: EXPAND_SOFTEN_ALERTS.stepsRange, field: 'steps' });
    expect(checkSoftenFields({ distance: '0.99', steps: '4', inset: false })).toMatchObject({ ok: false, alert: EXPAND_SOFTEN_ALERTS.softenRange, field: 'distance' });
    expect(checkSoftenFields({ distance: '3 pt', steps: '2.5', inset: true })).toEqual({ ok: true, params: { distance: 3, steps: 2, inset: true } });
  });

  it('Cancel e Esc: sem remember a memória fica; o OK recusado devolve o aviso e o campo e não muda nada', () => {
    const m = FACTORY_EXPAND_SOFTEN_MEMORY;
    const r = checkExpandFields({ distance: '999', inset: true });
    expect(r).toEqual({ ok: false, alert: EXPAND_SOFTEN_ALERTS.expandRange, field: 'distance' });
    expect(m).toEqual(FACTORY_EXPAND_SOFTEN_MEMORY);
    const kept = rememberExpand(m, { distance: 6, inset: true });
    expect(kept.soften).toBe(m.soften);
    expect(rememberSoften(kept, { distance: 2, steps: 3, inset: false }).expand).toBe(kept.expand);
  });
});
