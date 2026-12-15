// A margem que os filtros de uma instância ou de um campo de texto dão à caixa do conteúdo: o original mede cada lado de um jeito, não o mesmo dos quatro. O
// arquivo DXF soma essa margem de cada lado; o Match Contents e o Minimum Image Area a põem sobre a caixa em pixels inteiros (`imageFilterBox`, exportImage.ts).
// O que o desenho da tela pede, `filterPadding`, não muda. Puro; pixels do palco.

import type { Filter, FilterQuality } from '../filters';

/** O quanto a caixa cresce em cada lado, em pixels. */
export interface DxfFilterMargin {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** Todo filtro ligado deixa 2 px em cada lado, mesmo o que não pinta fora do objeto; o resto soma por cima. */
export const DXF_FILTER_BASE_MARGIN = 2;

/** O menor alcance do desfoque por Quality (px para cada lado, sem os 2 de base): vale também com Blur 0. */
const MIN_REACH: Readonly<Record<FilterQuality, number>> = { low: 1, medium: 1, high: 2 };

/** Arredondar para cima ou para baixo sem deixar o erro de ponto flutuante (menos de 1e-9) virar um pixel. */
const ceil = (v: number): number => Math.ceil(v - 1e-9);
const floor = (v: number): number => Math.floor(v + 1e-9);

/**
 * O alcance do filtro Blur (px para cada lado, sem os 2 de base): meio valor com Quality low, 1,05 do valor menos um quarto com medium e 1,35 do valor menos
 * um quarto com high. Cada eixo vale pelo próprio valor.
 */
export function blurReach(blur: number, quality: FilterQuality): number {
  const reach = quality === 'low' ? ceil(blur / 2) : quality === 'medium' ? ceil(1.05 * blur - 0.25) : ceil(1.35 * blur - 0.25);
  return Math.max(MIN_REACH[quality], reach);
}

/**
 * O alcance do desfoque dos filtros com sombra, brilho e bisel (px para cada lado, sem os 2 de base): quase o do Blur. Com Quality medium é 1,05 do valor e
 * com high é 11/8 dele; com low um valor inteiro que é um número ímpar de metades (2, 6, 10, 14, 18...) alcança 1 px a mais.
 */
export function shadowReach(blur: number, quality: FilterQuality): number {
  const reach = quality === 'low' ? ceil(blur / 2) + (blur % 4 === 2 ? 1 : 0) : quality === 'medium' ? ceil(1.05 * blur) : ceil(1.375 * blur);
  return Math.max(MIN_REACH[quality], reach);
}

interface Reach {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}
const NONE: Reach = { left: 0, top: 0, right: 0, bottom: 0 };

/** O deslocamento de Distance no Angle (0 graus à direita, 90 para baixo), em px. */
function offsetOf(angle: number, distance: number): { dx: number; dy: number } {
  const rad = (angle * Math.PI) / 180;
  return { dx: Math.cos(rad) * distance, dy: Math.sin(rad) * distance };
}

/**
 * O alcance de um filtro (px por lado, sem os 2 de base). Sombra e brilho com ângulo: o lado para onde ela cai alcança o desfoque mais a parte inteira do
 * deslocamento naquele eixo, o lado oposto o desfoque menos ela (nunca abaixo de 0). Bevel por fora: a sombra e a luz vão para lados opostos, então os dois
 * lados alcançam o desfoque mais a parte inteira do deslocamento sem sinal. Por dentro (Inner, Bevel e Gradient por dentro) e Adjust Color não passam do objeto.
 */
function reachOf(f: Filter): Reach {
  if (!f.enabled || f.name === 'adjustColor') return NONE;
  if (f.name === 'blur') {
    const [x, y] = [blurReach(f.blurX, f.quality), blurReach(f.blurY, f.quality)];
    return { left: x, right: x, top: y, bottom: y };
  }
  const [x, y] = [shadowReach(f.blurX, f.quality), shadowReach(f.blurY, f.quality)];
  if (f.name === 'glow') return f.inner ? NONE : { left: x, right: x, top: y, bottom: y };
  if (f.name === 'dropShadow' || f.name === 'gradientGlow') {
    if (f.name === 'dropShadow' ? f.inner : f.type === 'inner') return NONE;
    const { dx, dy } = offsetOf(f.angle, f.distance);
    const [ox, oy] = [floor(dx), floor(dy)];
    return { right: Math.max(0, x + ox), left: Math.max(0, x - ox), bottom: Math.max(0, y + oy), top: Math.max(0, y - oy) };
  }
  if (f.type === 'inner') return NONE;
  const { dx, dy } = offsetOf(f.angle, f.distance);
  const [ox, oy] = [floor(Math.abs(dx)), floor(Math.abs(dy))];
  return { left: x + ox, right: x + ox, top: y + oy, bottom: y + oy };
}

/**
 * A margem de cada lado da caixa de uma instância ou campo de texto com `filters`: 2 px mais o alcance de cada filtro ligado, somados (a lista aplica um sobre o
 * resultado do outro). Sem filtro ligado a caixa não cresce (`null`). Knockout, Hide object e Strength não mudam a caixa.
 */
export function dxfFilterMargin(filters: readonly Filter[] | undefined): DxfFilterMargin | null {
  if (!filters?.some((f) => f.enabled)) return null;
  const sum = { left: DXF_FILTER_BASE_MARGIN, top: DXF_FILTER_BASE_MARGIN, right: DXF_FILTER_BASE_MARGIN, bottom: DXF_FILTER_BASE_MARGIN };
  for (const f of filters) {
    const r = reachOf(f);
    sum.left += r.left;
    sum.top += r.top;
    sum.right += r.right;
    sum.bottom += r.bottom;
  }
  return sum;
}
