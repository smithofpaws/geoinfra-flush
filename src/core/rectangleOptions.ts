// Rectangle Options do Properties da ferramenta Rectangle: o raio de cada canto, o cadeado, o slider, o
// Reset e as setas durante o arraste. Estado do programa na sessão (como as opções do Brush): fora do documento e do Desfazer.
import type { ToolId } from './tools';

export type RectangleCorner = 'topLeft' | 'topRight' | 'bottomLeft' | 'bottomRight';
/** Ordem do Properties (linha 1: cima à esquerda, cima à direita; linha 2: baixo à esquerda, baixo à direita). */
export const RECTANGLE_CORNERS: readonly RectangleCorner[] = ['topLeft', 'topRight', 'bottomLeft', 'bottomRight'];
export type CornerRadii = Readonly<Record<RectangleCorner, number>>;
export interface RectangleOptions {
  readonly radii: CornerRadii;
  readonly locked: boolean;
}

/** Faixa do campo e das setas (o original corta em ±9999). */
export const RECTANGLE_RADIUS_LIMIT = 9999;
/** Faixa do slider. */
export const RECTANGLE_SLIDER_LIMIT = 100;
export const ZERO_RADII: CornerRadii = { topLeft: 0, topRight: 0, bottomLeft: 0, bottomRight: 0 };
export const DEFAULT_RECTANGLE_OPTIONS: RectangleOptions = { radii: ZERO_RADII, locked: true };
/** As ferramentas cujo Properties mostra a seção (só a Rectangle; o terá a da Oval). */
export const RECTANGLE_OPTIONS_TOOLS: ReadonlySet<ToolId> = new Set<ToolId>(['rectangle']);

const same = (v: number): CornerRadii => ({ topLeft: v, topRight: v, bottomLeft: v, bottomRight: v });

/** Número → valor do campo: parte inteira (truncada para o zero), cortada a ±9999. */
export function cornerRadiusValue(n: number): number {
  const t = Math.trunc(n);
  const v = Math.max(-RECTANGLE_RADIUS_LIMIT, Math.min(RECTANGLE_RADIUS_LIMIT, t));
  return v === 0 ? 0 : v;
}

/** Texto do campo → valor; texto que não é número e campo vazio valem 0. Aceita vírgula decimal. */
export function parseCornerRadiusField(text: string): number {
  const s = text.trim().replace(',', '.');
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s)) return 0;
  return cornerRadiusValue(Number(s));
}

/** O texto do campo: duas casas. */
export function formatCornerRadius(v: number): string {
  return (v === 0 ? 0 : v).toFixed(2);
}

/** Com o cadeado fechado só o campo de cima à esquerda aceita digitação. */
export function cornerFieldEnabled(o: RectangleOptions, corner: RectangleCorner): boolean {
  return !o.locked || corner === 'topLeft';
}

/** Valor confirmado num campo: com o cadeado fechado muda os quatro; campo desabilitado devolve `o`. */
export function setCornerRadius(o: RectangleOptions, corner: RectangleCorner, value: number): RectangleOptions {
  if (!cornerFieldEnabled(o, corner)) return o;
  const v = cornerRadiusValue(value);
  if (o.locked) return { ...o, radii: same(v) };
  return { ...o, radii: { ...o.radii, [corner]: v } };
}

/** O slider vale só com o cadeado fechado: inteiro cortado a ±100 nos quatro. */
export function setRadiusFromSlider(o: RectangleOptions, value: number): RectangleOptions {
  if (!o.locked) return o;
  const v = Math.max(-RECTANGLE_SLIDER_LIMIT, Math.min(RECTANGLE_SLIDER_LIMIT, Math.round(value)));
  return { ...o, radii: same(v === 0 ? 0 : v) };
}

/** Onde fica o polegar: o valor de cima à esquerda, ou null quando passa de ±100 (o original o tira da vista). */
export function sliderPosition(o: RectangleOptions): number | null {
  const v = o.radii.topLeft;
  return Math.abs(v) > RECTANGLE_SLIDER_LIMIT ? null : v;
}

export const sliderEnabled = (o: RectangleOptions): boolean => o.locked;

/** Abrir ou fechar o cadeado; fechar copia o de cima à esquerda para os outros três. */
export function toggleCornerLock(o: RectangleOptions): RectangleOptions {
  if (o.locked) return { ...o, locked: false };
  return { radii: same(o.radii.topLeft), locked: true };
}

/** Reset: 0 nos quatro e cadeado fechado. */
export function resetRectangleOptions(): RectangleOptions {
  return { radii: { ...ZERO_RADII }, locked: true };
}

/** Setas no arraste: soma `delta` aos quatro (com o cadeado aberto também), cada um cortado a ±9999. */
export function nudgeCornerRadii(o: RectangleOptions, delta: number): RectangleOptions {
  if (delta === 0) return o;
  const add = (v: number): number => cornerRadiusValue(v + delta);
  const r = o.radii;
  return { ...o, radii: { topLeft: add(r.topLeft), topRight: add(r.topRight), bottomLeft: add(r.bottomLeft), bottomRight: add(r.bottomRight) } };
}

/** A seta como passo: ArrowDown +1, ArrowUp −1, outra tecla null. */
export function arrowRadiusDirection(key: string): 1 | -1 | null {
  return key === 'ArrowDown' ? 1 : key === 'ArrowUp' ? -1 : null;
}

export const RADIUS_ARROW_FIRST_MS = 16;
export const RADIUS_ARROW_PERIOD_MS = 31.25;

/** Passos de uma seta apertada por `heldMs`: 0 antes de FIRST, depois 1 + ⌊(heldMs − FIRST) / PERIOD⌋ (o original conta tempo, não keydown). */
export function radiusArrowSteps(heldMs: number): number {
  if (!(heldMs >= RADIUS_ARROW_FIRST_MS)) return 0;
  return 1 + Math.floor((heldMs - RADIUS_ARROW_FIRST_MS) / RADIUS_ARROW_PERIOD_MS);
}
