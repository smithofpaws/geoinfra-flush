// O controle das setas dos campos do Color: medidas, onde abre, o valor pelo y e a cor que
// cada campo (R, G, B, Alpha, H, S, B) dá com um valor. Código puro; a interface só desenha e entrega o y.

import { alphaOf, alphaPercent, parseColor, typedAlpha, withAlpha, withChannel } from './color';
import { hsbColor, hsbShown, type HsbChannel, type HsbNumbers } from './hsb';

export type ColorField = 'r' | 'g' | 'b' | 'alpha' | HsbChannel;

export const COLOR_FIELD_MAX: Readonly<Record<ColorField, number>> = { r: 255, g: 255, b: 255, alpha: 100, h: 360, s: 100, v: 100 };

/** As medidas do original. `anchor` = 216: o y do mouse no aperto é topo + 216 − floor(v·210/máx). */
export const COLOR_SLIDER = {
  width: 8,
  height: 222,
  travel: 210,
  anchor: 216,
  leftFromButton: 4,
  thumb: { width: 8, height: 10, topMin: 1, topMax: 211 },
  track: { left: 2, width: 4, top: 6, bottom: 215 },
} as const;

export interface ColorSliderGesture {
  readonly field: ColorField;
  readonly max: number;
  /** O y (da janela) do topo do controle. */
  readonly top: number;
}

const travelOf = (max: number, value: number): number => Math.floor((value * COLOR_SLIDER.travel) / max);

/** O aperto: topo = pressY − 216 + floor(value·210/max), preso a [minTop, maxTop] (o controle não passa do topo nem da base da janela). */
export function colorSliderPress(
  field: ColorField,
  value: number,
  pressY: number,
  bounds: { readonly minTop: number; readonly maxTop: number },
): ColorSliderGesture {
  const max = COLOR_FIELD_MAX[field];
  const top = pressY - COLOR_SLIDER.anchor + travelOf(max, value);
  return { field, max, top: Math.max(bounds.minTop, Math.min(bounds.maxTop, top)) };
}

/** floor((top + 216 − y)·max/210) preso a 0..max; o x não entra. */
export function colorSliderValue(g: ColorSliderGesture, y: number): number {
  const v = Math.floor(((g.top + COLOR_SLIDER.anchor - y) * g.max) / COLOR_SLIDER.travel);
  return Math.max(0, Math.min(g.max, v));
}

/** O topo do cursor dentro do controle: 211 − floor(value·210/max). */
export const colorSliderThumbTop = (max: number, value: number): number => COLOR_SLIDER.thumb.topMax - travelOf(max, value);

/** O valor que o campo mostra: R, G, B da cor; Alpha = alphaPercent; H, S, B dos números do painel. */
export function colorFieldValue(field: ColorField, current: string, hsb: HsbNumbers): number {
  if (field === 'h' || field === 's' || field === 'v') return hsb[field];
  if (field === 'alpha') return alphaPercent(alphaOf(current));
  return parseColor(current)?.[field] ?? 0;
}

/**
 * A cor de um campo com `value`: R, G, B trocam o canal (o alfa fica); Alpha vira o byte para cima (typedAlpha); H, S, B refazem pelos
 * três números (o do campo trocado) com o alfa de `current` e devolvem os números novos do painel (null nos outros).
 */
export function colorFieldChange(
  field: ColorField,
  value: number,
  current: string,
  hsb: HsbNumbers,
): { readonly color: string; readonly hsb: HsbNumbers | null } {
  if (field === 'h' || field === 's' || field === 'v') {
    const next = { ...hsb, [field]: value };
    return { color: hsbColor(next, alphaOf(current)), hsb: next };
  }
  if (field === 'alpha') return { color: withAlpha(current, typedAlpha(value)), hsb: null };
  return { color: withChannel(current, field, value), hsb: null };
}

/** O que os campos H, S e B mostram durante um gesto: a seta de H/S/B troca o seu número; o espectro mostra hsbShown(cor ao vivo); fora: os do painel. */
export function liveHsbNumbers(
  panel: HsbNumbers,
  slider: { readonly field: ColorField; readonly value: number } | null,
  spectrumColor: string | null,
): HsbNumbers {
  if (slider && (slider.field === 'h' || slider.field === 's' || slider.field === 'v')) return { ...panel, [slider.field]: slider.value };
  if (spectrumColor !== null) return hsbShown(spectrumColor);
  return panel;
}
