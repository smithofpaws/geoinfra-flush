// O modelo das janelas Advanced Smooth e Advanced Straighten, sem DOM: campos como texto + último valor válido, a conferência a
// cada tecla, as caixas de ângulo, o slider das setas, a memória do OK e a sessão do Preview. O componente só traduz teclas e cliques em
// chamadas daqui.

import type { AdvancedParams } from './advancedAdjust';
import type { AdjustMode } from './smoothStraighten';
import { numberRangeAlert } from './fieldAlerts';

export type AdvancedKind = AdjustMode; // 'smooth' | 'straighten'

export interface AdvancedRange {
  readonly max: number;
  readonly alert: string;
}
export const ADV_STRENGTH_RANGE: AdvancedRange = { max: 100, alert: numberRangeAlert('0', '100') };
export const ADV_ANGLE_RANGE: AdvancedRange = { max: 180, alert: numberRangeAlert('0', '180') };

/** O campo: o texto que se vê e o último valor válido (o texto pode ser "05" ou "12." com valor 5 ou 12). */
export interface AdvancedField {
  readonly text: string;
  readonly value: number;
}

/** O número como o original o reescreve (5, 12.5, 180). */
export const formatAdvancedValue = (value: number): string => String(value);
export const advancedField = (value: number): AdvancedField => ({ text: formatAdvancedValue(value), value });

export interface AdvancedFieldEdit {
  readonly field: AdvancedField;
  /** Onde o cursor fica (sem seleção). */
  readonly caret: number;
  /** O aviso de faixa que abre na hora, ou null. */
  readonly alert: string | null;
}

/** Só algarismos e no máximo um ponto, com pelo menos um algarismo ("12." e ".5" são números; "." sozinho não). */
const NUMBER_TEXT = /^(?:\d+\.?\d*|\.\d+)$/;

/**
 * Uma tecla: troca o trecho `selection` ([início, fim) do texto) por `inserted` ('' = Delete/Backspace já resolvidos pelo chamador).
 * Texto novo que é número na faixa [0, max] → aceito como digitado, cursor depois do inserido. Número acima de max → `alert` e o campo
 * volta ao último valor. Qualquer outra coisa (vazio, "-", ",", letra) → o campo reescrito do último valor (formatAdvancedValue), sem
 * aviso, cursor no início de `selection` (onde o caractere entraria), limitado ao texto.
 */
export function editAdvancedField(field: AdvancedField, selection: readonly [number, number], inserted: string, range: AdvancedRange): AdvancedFieldEdit {
  const [start, end] = selection;
  const text = field.text.slice(0, start) + inserted + field.text.slice(end);
  if (NUMBER_TEXT.test(text)) {
    const value = Number(text);
    if (value <= range.max) return { field: { text, value }, caret: start + inserted.length, alert: null };
    return { field, caret: Math.min(start, field.text.length), alert: range.alert };
  }
  const back = advancedField(field.value);
  return { field: back, caret: Math.min(start, back.text.length), alert: null };
}

/**
 * O que mudou entre o texto de antes e o de depois de uma tecla (prefixo e sufixo comuns): o trecho trocado do de antes ([início, fim)) e o
 * que entrou. As janelas Advanced e Optimize traduzem o `onChange` do campo nisto para chamar `editAdvancedField`.
 */
export function diffFieldEdit(before: string, after: string): { selection: [number, number]; inserted: string } {
  let a = 0;
  while (a < before.length && a < after.length && before[a] === after[a]) a++;
  let b = 0;
  while (b < before.length - a && b < after.length - a && before[before.length - 1 - b] === after[after.length - 1 - b]) b++;
  return { selection: [a, before.length - b], inserted: after.slice(a, after.length - b) };
}

/** O que cada janela lembra do último OK (preferência do programa: fora do documento, do arquivo e do Desfazer; uma por janela). */
export interface AdvancedSmoothMemory {
  readonly belowOn: boolean;
  readonly below: number;
  readonly aboveOn: boolean;
  readonly above: number;
  readonly preview: boolean;
}
export interface AdvancedMemory {
  readonly smooth: AdvancedSmoothMemory;
  readonly straighten: { readonly preview: boolean };
}
/** De fábrica: below 90 marcada, above 110 desmarcada, Preview ligado nas duas. */
export const FACTORY_ADVANCED_MEMORY: AdvancedMemory = {
  smooth: { belowOn: true, below: 90, aboveOn: false, above: 110, preview: true },
  straighten: { preview: true },
};

/** O estado da janela aberta. No Straighten os campos de ângulo existem e não contam. */
export interface AdvancedDialogFields {
  readonly kind: AdvancedKind;
  readonly belowOn: boolean;
  readonly below: AdvancedField;
  readonly aboveOn: boolean;
  readonly above: AdvancedField;
  readonly strength: AdvancedField;
  readonly preview: boolean;
}

/** A janela abre com a memória da própria janela e a força em 0. */
export function openAdvancedDialog(kind: AdvancedKind, memory: AdvancedMemory): AdvancedDialogFields {
  const m = memory.smooth;
  return {
    kind,
    belowOn: m.belowOn,
    below: advancedField(m.below),
    aboveOn: m.aboveOn,
    above: advancedField(m.above),
    strength: advancedField(0),
    preview: kind === 'smooth' ? m.preview : memory.straighten.preview,
  };
}

/** Clique numa caixa de ângulo: alterna; desmarcar a única marcada marca a outra. */
export function toggleAngle(fields: AdvancedDialogFields, which: 'below' | 'above'): AdvancedDialogFields {
  const next = { belowOn: fields.belowOn, aboveOn: fields.aboveOn };
  if (which === 'below') next.belowOn = !next.belowOn;
  else next.aboveOn = !next.aboveOn;
  if (!next.belowOn && !next.aboveOn) {
    if (which === 'below') next.aboveOn = true;
    else next.belowOn = true;
  }
  return { ...fields, ...next };
}

/** Os parâmetros dos campos: força e ângulos truncados (12.7 → 12); ângulo de caixa desmarcada → null. */
export function advancedParams(fields: AdvancedDialogFields): AdvancedParams {
  const strength = Math.trunc(fields.strength.value);
  if (fields.kind === 'straighten') return { kind: 'straighten', strength };
  return {
    kind: 'smooth',
    below: fields.belowOn ? Math.trunc(fields.below.value) : null,
    above: fields.aboveOn ? Math.trunc(fields.above.value) : null,
    strength,
  };
}

/** O OK: grava caixas, ângulos e Preview da janela (a força não). Cancel e Esc não chamam. A outra janela não muda. */
export function rememberAdvanced(memory: AdvancedMemory, fields: AdvancedDialogFields): AdvancedMemory {
  if (fields.kind === 'straighten') return { ...memory, straighten: { preview: fields.preview } };
  return {
    ...memory,
    smooth: { belowOn: fields.belowOn, below: fields.below.value, aboveOn: fields.aboveOn, above: fields.above.value, preview: fields.preview },
  };
}

/** Pista do slider da seta (px de tela para a faixa inteira). */
export const ADV_SLIDER_TRACK_PX = 213;
/** O valor durante o arraste: start + upPx × max / pista, arredondado, preso em [0, max]. */
export function sliderValue(start: number, upPx: number, range: AdvancedRange): number {
  return Math.max(0, Math.min(range.max, Math.round(start + (upPx * range.max) / ADV_SLIDER_TRACK_PX)));
}

/** A sessão do Preview: o que o palco mostra e o último Preview que rodou com força ≥ 1 (o que o Cancel deixa como linha desfeita). */
export interface AdvancedPreview {
  readonly shown: AdvancedParams | null;
  readonly lastRun: AdvancedParams | null;
}
/** Ao abrir: nada rodou. */
export const NO_PREVIEW: AdvancedPreview = { shown: null, lastRun: null };

/**
 * Uma confirmação (campo deixado, slider fechado, caixa de ângulo clicada, Preview clicado), com os campos já mudados: Preview desligado
 * ou força inteira 0 → `shown` null (o original) e `lastRun` igual; senão `shown` = `lastRun` = advancedParams(fields).
 */
export function confirmPreview(preview: AdvancedPreview, fields: AdvancedDialogFields): AdvancedPreview {
  const params = advancedParams(fields);
  if (!fields.preview || params.strength < 1) return { shown: null, lastRun: preview.lastRun };
  return { shown: params, lastRun: params };
}
