// O modo HSB do painel Color: a conta RGB → H, S e B mostrados, a volta H, S e B → cor
// (tudo em bytes, como o original), o campo digitado e o estado dos três campos. Código puro.

import { ALPHA_RANGE_MESSAGE, alphaOf, parseColor, toColor, type Rgb } from './color';
import { INTEGER_ALERT, integerRangeAlert } from './fieldAlerts';

/** H, S e B do painel; `v` é o B do HSB (brilho), para não confundir com o B do RGB. */
export type HsbChannel = 'h' | 's' | 'v';
export interface HsbNumbers {
  readonly h: number;
  readonly s: number;
  readonly v: number;
}
export const HSB_MAX: Readonly<Record<HsbChannel, number>> = { h: 360, s: 100, v: 100 };

/** Os bytes do original: v e s de 0 a 255, h de 0 a 254 (passo 42 por terço, divisões truncadas, empates para R e depois G). */
export function hsbBytes({ r, g, b }: Rgb): HsbNumbers {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const s = max === 0 ? 0 : Math.trunc((255 * d) / max);
  let h = 0;
  if (d !== 0) {
    if (r === max) {
      h = Math.trunc((42 * (g - b)) / d) + 0; // + 0 tira o -0 da divisão truncada
      if (h < 0) h += 255;
    } else if (g === max) h = 85 + Math.trunc((42 * (b - r)) / d);
    else h = 170 + Math.trunc((42 * (r - g)) / d);
  }
  return { h, s, v: max };
}

const shownPercent = (byte: number): number => Math.floor((byte * 100 + 130) / 255);

/** Cor (#rrggbb ou #rrggbbaa; o alfa não entra) → os números mostrados: H = round(h·360/255), S e B = floor((byte·100 + 130)/255). */
export function hsbShown(color: string): HsbNumbers {
  const c = parseColor(color) ?? { r: 0, g: 0, b: 0, a: 255 };
  const { h, s, v } = hsbBytes(c);
  return { h: Math.round((h * 360) / 255), s: shownPercent(s), v: shownPercent(v) };
}

/** Os três números → cor canônica com o alfa dado (byte); bytes com meio para cima, 360° = 0, seis setores inteiros. */
export function hsbColor(n: HsbNumbers, alpha: number): string {
  let h = Math.round((n.h * 255) / 360);
  if (h >= 255) h = 0;
  const s = Math.round((n.s * 255) / 100);
  const v = Math.round((n.v * 255) / 100);
  const p = Math.floor((v * (255 - s)) / 255);
  const up = (k: number) => Math.floor((v * (255 - Math.floor((s * (42 - k)) / 42))) / 255);
  const down = (k: number) => Math.floor((v * (255 - Math.floor((s * k) / 42))) / 255);
  let rgb: [number, number, number];
  if (h <= 42) rgb = [v, up(h), p];
  else if (h <= 84) rgb = [down(h - 42), v, p];
  else if (h <= 127) rgb = [p, v, up(h - 85)];
  else if (h <= 169) rgb = [p, down(h - 127), v];
  else if (h <= 212) rgb = [up(h - 170), p, v];
  else rgb = [v, p, down(h - 212)];
  return toColor({ r: rgb[0], g: rgb[1], b: rgb[2], a: alpha });
}

export const HSB_NOT_INTEGER_MESSAGE = INTEGER_ALERT;
/** h: "... between 0 and 360."; s e v: o mesmo texto do Alpha. */
export const HSB_RANGE_MESSAGE: Readonly<Record<HsbChannel, string>> = {
  h: integerRangeAlert('0', '360'),
  s: ALPHA_RANGE_MESSAGE,
  v: ALPHA_RANGE_MESSAGE,
};

/** O que entra no campo: algarismos, "-", ".", "%" e "°"; letras não (o texto não muda). */
export const acceptsHsbText = (text: string): boolean => /^[0-9%°.-]*$/.test(text);

/** Texto → inteiro dentro da faixa, ou o aviso: um "%" ou "°" no fim é tirado; não inteiro (vazio, "12.5") → aviso do inteiro; fora da faixa → o da faixa. */
export function parseHsbField(channel: HsbChannel, text: string): { ok: true; value: number } | { ok: false; message: string } {
  const t = text.trim().replace(/[%°]$/, '');
  if (!/^-?[0-9]+$/.test(t)) return { ok: false, message: HSB_NOT_INTEGER_MESSAGE };
  const n = Number(t);
  if (n < 0 || n > HSB_MAX[channel]) return { ok: false, message: HSB_RANGE_MESSAGE[channel] };
  return { ok: true, value: n };
}

/** "219°" ou "75%". */
export const hsbFieldText = (channel: HsbChannel, value: number): string => `${value}${channel === 'h' ? '°' : '%'}`;

/** Os três campos e a chave do que o Color mostrava quando foram feitos (spectrumPanelKey: caixa, ponteiro, cor opaca). */
export interface HsbPanel {
  readonly key: string;
  readonly numbers: HsbNumbers;
}

/** Mesma chave: o mesmo painel (o texto digitado fica); chave nova (cor de fora): hsbShown(color). */
export function syncHsbPanel(panel: HsbPanel | null, key: string, color: string): HsbPanel {
  return panel && panel.key === key ? panel : { key, numbers: hsbShown(color) };
}

export type HsbCommit =
  | { readonly kind: 'none' }
  | { readonly kind: 'invalid'; readonly message: string }
  | { readonly kind: 'color'; readonly color: string; readonly numbers: HsbNumbers };

/** Enter (ou blur) num campo H, S ou B: `draft` null = sem edição; senão a cor dos três números com o alfa de `current`. */
export function hsbFieldCommit(numbers: HsbNumbers, channel: HsbChannel, draft: string | null, current: string): HsbCommit {
  if (draft === null) return { kind: 'none' };
  const parsed = parseHsbField(channel, draft);
  if (!parsed.ok) return { kind: 'invalid', message: parsed.message };
  const next = { ...numbers, [channel]: parsed.value };
  return { kind: 'color', color: hsbColor(next, alphaOf(current)), numbers: next };
}
