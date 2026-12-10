// Cores no formato do original: "#rrggbb" ou "#rrggbbaa" (alfa < ff), minúsculas e sem "ff" no fim.

import { integerRangeAlert } from './fieldAlerts';

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

/** Converte "#rgb", "#rrggbb" ou "rrggbb"; devolve undefined se o texto não for uma cor. */
export function parseHex(text: string): Rgb | undefined {
  let h = text.trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(h)) h = h.replace(/./g, (c) => c + c);
  if (!/^[0-9a-f]{6}$/i.test(h)) return undefined;
  const n = parseInt(h, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

const clampByte = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

export function toHex({ r, g, b }: Rgb): string {
  return '#' + [r, g, b].map((v) => clampByte(v).toString(16).padStart(2, '0')).join('');
}

/** Troca um canal de uma cor (mantém o alfa) e devolve a nova cor. */
export function withChannel(color: string, channel: keyof Rgb, value: number): string {
  const c = parseColor(color) ?? { r: 0, g: 0, b: 0, a: OPAQUE_ALPHA };
  return toColor({ ...c, [channel]: clampByte(value) });
}

export interface Rgba extends Rgb {
  a: number; // byte 0–255
}

export const OPAQUE_ALPHA = 255;

/** Converte "#rrggbb" ou "#rrggbbaa" (com ou sem "#", maiúsculas aceitas). */
export function parseColor(text: string): Rgba | undefined {
  const m = /^#?([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(text.trim());
  if (!m) return undefined;
  const n = parseInt(m[1]!, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: m[2] ? parseInt(m[2], 16) : OPAQUE_ALPHA };
}

/** Forma canônica do original: minúscula e sem o "ff" do alfa opaco. */
export function toColor(c: Rgba): string {
  const a = clampByte(c.a);
  return toHex(c) + (a === OPAQUE_ALPHA ? '' : a.toString(16).padStart(2, '0'));
}

export function canonicalColor(text: string): string | undefined {
  const c = parseColor(text);
  return c ? toColor(c) : undefined;
}

export function alphaOf(color: string): number {
  return parseColor(color)?.a ?? OPAQUE_ALPHA;
}

export function withAlpha(color: string, alpha: number): string {
  const c = parseColor(color);
  return c ? toColor({ ...c, a: alpha }) : color;
}

export function opaqueColor(color: string): string {
  const c = parseColor(color);
  return c ? toHex(c) : color;
}

// Conversões de porcentagem do original: digitado arredonda para cima, arrastado para baixo, mostrado ao mais perto.
export const typedAlpha = (percent: number): number => Math.ceil((percent * 255) / 100);
export const draggedAlpha = (percent: number): number => Math.floor((percent * 255) / 100);
export const alphaPercent = (alpha: number): number => Math.round((alpha * 100) / 255);

export const ALPHA_RANGE_MESSAGE = integerRangeAlert('0', '100');
export const alphaFieldText = (alpha: number): string => `${alphaPercent(alpha)}%`;

/** O campo Alpha só deixa entrar algarismos, "-" e "%"; qualquer outra tecla não muda o texto. */
export const acceptsAlphaText = (text: string): boolean => /^[0-9%-]*$/.test(text);

/** O byte do texto do campo, ou null (aviso) quando não é inteiro de 0 a 100. */
export function alphaFromField(text: string): number | null {
  const t = text.trim().replace(/%$/, '');
  if (!/^-?[0-9]+$/.test(t)) return null;
  const n = Number(t);
  return n >= 0 && n <= 100 ? typedAlpha(n) : null;
}

export const ALPHA_DRAG_PX = 2;

/** Número arrastável do seletor: 1 ponto a cada 2 px de tela, preso entre 0 e 100. */
export function draggedAlphaPercent(start: number, dx: number): number {
  return Math.max(0, Math.min(100, start + Math.trunc(dx / ALPHA_DRAG_PX)));
}
