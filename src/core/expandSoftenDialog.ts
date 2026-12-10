// As janelas Modify > Shape > Expand Fill... e Soften Fill Edges..., sem DOM: os textos dos campos, a conferência do OK e a
// memória do último OK. Como o original: nada é conferido ao digitar nem no Tab;
// só o OK confere, e a janela fica aberta com o aviso. A memória é do programa (sobrevive a fechar o original), uma por janela.

import { DOCPROPS_ALERTS, formatMeasure, parseMeasure, truncToTwip } from './documentProperties';
import type { ExpandParams, SoftenParams } from './expandSoften';
import { INTEGER_ALERT, integerRangeAlert, numberRangeAlert } from './fieldAlerts';

/** O que cada janela lembra do último OK (preferência do programa: arquivo expand-soften.json, fora do documento e do Desfazer). */
export interface ExpandSoftenMemory {
  readonly expand: ExpandParams;
  readonly soften: SoftenParams;
}

/** De fábrica (o estado do original): 4 px / Expand e 4 px / 4 / Expand. */
export const FACTORY_EXPAND_SOFTEN_MEMORY: ExpandSoftenMemory = {
  expand: { distance: 4, inset: false },
  soften: { distance: 4, steps: 4, inset: false },
};

export const EXPAND_DISTANCE_RANGE = { min: 0.05, max: 144 } as const;
export const SOFTEN_DISTANCE_RANGE = { min: 1, max: 144 } as const;
export const SOFTEN_STEPS_RANGE = { min: 1, max: 50 } as const;

/** Os avisos do OK, com as palavras do original. */
export const EXPAND_SOFTEN_ALERTS = {
  invalidMeasure: DOCPROPS_ALERTS.invalidMeasure,
  expandRange: numberRangeAlert('0.05', '144.00 px'),
  softenRange: numberRangeAlert('1.00', '144.00 px'),
  integer: INTEGER_ALERT,
  stepsRange: integerRangeAlert('1', '50'),
} as const;

const inRange = (v: unknown, r: { readonly min: number; readonly max: number }): v is number => typeof v === 'number' && Number.isFinite(v) && v >= r.min && v <= r.max;

/** O texto do arquivo: null, JSON inválido, versão ≠ 1 ou valor fora da faixa → a fábrica daquela janela. */
export function parseExpandSoftenPrefs(text: string | null): ExpandSoftenMemory {
  if (text === null) return FACTORY_EXPAND_SOFTEN_MEMORY;
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return FACTORY_EXPAND_SOFTEN_MEMORY;
  }
  if (!data || typeof data !== 'object' || (data as { version?: unknown }).version !== 1) return FACTORY_EXPAND_SOFTEN_MEMORY;
  const { expand, soften } = data as { expand?: Record<string, unknown>; soften?: Record<string, unknown> };
  const expandOk = !!expand && inRange(expand.distance, EXPAND_DISTANCE_RANGE) && typeof expand.inset === 'boolean';
  const softenOk =
    !!soften && inRange(soften.distance, SOFTEN_DISTANCE_RANGE) && inRange(soften.steps, SOFTEN_STEPS_RANGE) && Number.isInteger(soften.steps) && typeof soften.inset === 'boolean';
  return {
    expand: expandOk ? { distance: expand.distance as number, inset: expand.inset as boolean } : FACTORY_EXPAND_SOFTEN_MEMORY.expand,
    soften: softenOk ? { distance: soften.distance as number, steps: soften.steps as number, inset: soften.inset as boolean } : FACTORY_EXPAND_SOFTEN_MEMORY.soften,
  };
}

export const serializeExpandSoftenPrefs = (m: ExpandSoftenMemory): string =>
  JSON.stringify({ version: 1, expand: { distance: m.expand.distance, inset: m.expand.inset }, soften: { distance: m.soften.distance, steps: m.soften.steps, inset: m.soften.inset } });

/** Os campos de cada janela aberta: texto livre (nada é conferido ao digitar) e a direção. */
export interface ExpandFields {
  readonly distance: string;
  readonly inset: boolean;
}
export interface SoftenFields {
  readonly distance: string;
  readonly steps: string;
  readonly inset: boolean;
}

/** Distance = formatMeasure(px, 'pixels') ("4 px", "28.5 px", "0.05 px"); passos = String(n). */
export const openExpandDialog = (m: ExpandSoftenMemory): ExpandFields => ({ distance: formatMeasure(m.expand.distance, 'pixels'), inset: m.expand.inset });
export const openSoftenDialog = (m: ExpandSoftenMemory): SoftenFields => ({
  distance: formatMeasure(m.soften.distance, 'pixels'),
  steps: String(m.soften.steps),
  inset: m.soften.inset,
});

/** O inteiro do começo do texto (/^\s*[+-]?\d+/): "2.5" → 2, "3 px" → 3, "05" → 5; null sem inteiro. */
export function parseStepsText(text: string): number | null {
  const m = /^\s*([+-]?\d+)/.exec(text);
  return m ? Number(m[1]) : null;
}

/** parseMeasure(text, 'pixels') → null: invalidMeasure; truncToTwip; fora da faixa (depois do corte): o aviso da faixa; senão o px. */
export function checkDistance(
  text: string,
  range: { readonly min: number; readonly max: number },
  rangeAlert: string,
): { readonly ok: true; readonly px: number } | { readonly ok: false; readonly alert: string } {
  const raw = parseMeasure(text, 'pixels');
  if (raw === null) return { ok: false, alert: EXPAND_SOFTEN_ALERTS.invalidMeasure };
  // O original corta no twip e só então confere: 144,01 vale 144 e 0,04 é recusado.
  const px = truncToTwip(raw);
  if (px < range.min || px > range.max) return { ok: false, alert: rangeAlert };
  return { ok: true, px };
}

/** O OK do Expand Fill: os parâmetros, ou o aviso (a janela fica aberta, nada muda). */
export function checkExpandFields(f: ExpandFields): { readonly ok: true; readonly params: ExpandParams } | { readonly ok: false; readonly alert: string; readonly field: 'distance' } {
  const d = checkDistance(f.distance, EXPAND_DISTANCE_RANGE, EXPAND_SOFTEN_ALERTS.expandRange);
  return d.ok ? { ok: true, params: { distance: d.px, inset: f.inset } } : { ok: false, alert: d.alert, field: 'distance' };
}

/** O OK do Soften: passos primeiro (integer, stepsRange), depois a distância. */
export function checkSoftenFields(
  f: SoftenFields,
): { readonly ok: true; readonly params: SoftenParams } | { readonly ok: false; readonly alert: string; readonly field: 'steps' | 'distance' } {
  const steps = parseStepsText(f.steps);
  if (steps === null) return { ok: false, alert: EXPAND_SOFTEN_ALERTS.integer, field: 'steps' };
  if (steps < SOFTEN_STEPS_RANGE.min || steps > SOFTEN_STEPS_RANGE.max) return { ok: false, alert: EXPAND_SOFTEN_ALERTS.stepsRange, field: 'steps' };
  const d = checkDistance(f.distance, SOFTEN_DISTANCE_RANGE, EXPAND_SOFTEN_ALERTS.softenRange);
  return d.ok ? { ok: true, params: { distance: d.px, steps, inset: f.inset } } : { ok: false, alert: d.alert, field: 'distance' };
}

/** O OK aceito grava a janela dele; a outra continua. Cancel, Esc e OK recusado não chamam. */
export const rememberExpand = (m: ExpandSoftenMemory, p: ExpandParams): ExpandSoftenMemory => ({ ...m, expand: p });
export const rememberSoften = (m: ExpandSoftenMemory, p: SoftenParams): ExpandSoftenMemory => ({ ...m, soften: p });
