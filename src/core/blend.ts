// Blending das instâncias (Properties > DISPLAY): a lista do original, a conta por canal de cada modo e a composição de imagens
// RGBA. Fórmulas medidas nos recortes, descritas com palavras próprias.
// Código puro e imutável: nenhuma função muda o que recebe.

import { opaqueColor } from './color';
import { recolorShape } from './colorEffect';
import type { FrameElement } from './document';
import type { RgbaImage } from './png';

export type BlendMode =
  | 'normal' | 'layer' | 'darken' | 'multiply' | 'lighten' | 'screen' | 'overlay' | 'hardlight'
  | 'add' | 'subtract' | 'difference' | 'invert' | 'alpha' | 'erase';

/** A lista do Display, com os separadores do original. */
export const BLEND_MODE_LIST: readonly ({ readonly mode: BlendMode; readonly label: string } | 'separator')[] = [
  { mode: 'normal', label: 'Normal' },
  { mode: 'layer', label: 'Layer' },
  'separator',
  { mode: 'darken', label: 'Darken' },
  { mode: 'multiply', label: 'Multiply' },
  'separator',
  { mode: 'lighten', label: 'Lighten' },
  { mode: 'screen', label: 'Screen' },
  'separator',
  { mode: 'overlay', label: 'Overlay' },
  { mode: 'hardlight', label: 'Hard Light' },
  'separator',
  { mode: 'add', label: 'Add' },
  { mode: 'subtract', label: 'Subtract' },
  { mode: 'difference', label: 'Difference' },
  'separator',
  { mode: 'invert', label: 'Invert' },
  { mode: 'alpha', label: 'Alpha' },
  { mode: 'erase', label: 'Erase' },
];

export const BLEND_MODES: readonly BlendMode[] = BLEND_MODE_LIST.flatMap((i) => (i === 'separator' ? [] : [i.mode]));
export const isBlendMode = (x: unknown): x is BlendMode => typeof x === 'string' && (BLEND_MODES as readonly string[]).includes(x);
export const blendLabel = (mode: BlendMode): string => {
  for (const i of BLEND_MODE_LIST) if (i !== 'separator' && i.mode === mode) return i.label;
  return 'Normal';
};

/** Um canal opaco: s = cima, d = baixo, 0–255 em ponto flutuante. Alpha, Erase, Normal e Layer → s (o alfa é que muda). */
export function blendChannel(mode: BlendMode, s: number, d: number): number {
  switch (mode) {
    case 'darken': return Math.min(s, d);
    case 'multiply': return (s * d) / 255;
    case 'lighten': return Math.max(s, d);
    case 'screen': return 255 - ((255 - s) * (255 - d)) / 255;
    // Overlay decide pela cor de baixo; Hard Light, a mesma conta, pela de cima.
    case 'overlay': return d < 128 ? (2 * s * d) / 255 : 255 - (2 * (255 - s) * (255 - d)) / 255;
    case 'hardlight': return s < 128 ? (2 * s * d) / 255 : 255 - (2 * (255 - s) * (255 - d)) / 255;
    case 'add': return Math.min(255, s + d);
    case 'subtract': return Math.max(0, d - s);
    case 'difference': return Math.abs(s - d);
    case 'invert': return 255 - d;
    default: return s;
  }
}

const byte = (v: number): number => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));

/**
 * `src` (não pré-multiplicado) composto sobre `dst` com o canto em (x, y) de dst; devolve imagem nova do tamanho de dst.
 * Modos separáveis e Invert: cs' = (1 − αd)·s + αd·B(s, d); co = αs·cs' + (1 − αs)·αd·d; αo = αs + αd·(1 − αs), com αs × `opacity`.
 * Alpha: αo = αd·(1 − cobertura + αs), cor de dst; a cobertura é o alfa da silhueta (ausente = αs). Erase: αo = αd·(1 − αs).
 */
export function compositeImage(dst: RgbaImage, src: RgbaImage, x: number, y: number, mode: BlendMode, opacity = 1, coverage?: RgbaImage): RgbaImage {
  const out = new Uint8Array(dst.data);
  for (let sy = 0; sy < src.height; sy++) {
    const dy = sy + y;
    if (dy < 0 || dy >= dst.height) continue;
    for (let sx = 0; sx < src.width; sx++) {
      const dx = sx + x;
      if (dx < 0 || dx >= dst.width) continue;
      const si = (sy * src.width + sx) * 4;
      const di = (dy * dst.width + dx) * 4;
      const as = (src.data[si + 3]! / 255) * opacity;
      const ad = dst.data[di + 3]! / 255;
      if (mode === 'alpha') {
        const cov = coverage ? coverage.data[(sy * coverage.width + sx) * 4 + 3]! / 255 : as;
        out[di + 3] = byte(255 * ad * Math.min(1, Math.max(0, 1 - cov + as)));
        continue;
      }
      if (mode === 'erase') {
        out[di + 3] = byte(255 * ad * (1 - as));
        continue;
      }
      if (as === 0) continue;
      const ao = as + ad * (1 - as);
      for (let c = 0; c < 3; c++) {
        const s = src.data[si + c]!;
        const d = dst.data[di + c]!;
        const cs = mode === 'normal' || mode === 'layer' ? s : (1 - ad) * s + ad * blendChannel(mode, s, d);
        const co = as * cs + (1 - as) * ad * d;
        out[di + c] = byte(ao > 0 ? co / ao : 0);
      }
      out[di + 3] = byte(255 * ao);
    }
  }
  return { width: dst.width, height: dst.height, data: out };
}

const silhouettes = new WeakMap<FrameElement, FrameElement>();

/**
 * A silhueta da cobertura do Alpha: o elemento com toda cor (lados, traço, ponteiros) opaca, sem filtros, Blending nem efeito de
 * cor, recursivo. Cache por elemento.
 */
export function opaqueSilhouette(e: FrameElement): FrameElement {
  let out = silhouettes.get(e);
  if (!out) {
    out = {
      ...e,
      shape: recolorShape(e.shape, opaqueColor),
      elements: e.elements.map(opaqueSilhouette),
      ...(e.instance ? { instance: plainInstance(e.instance) } : {}),
    };
    silhouettes.set(e, out);
  }
  return out;
}

function plainInstance(ref: NonNullable<FrameElement['instance']>): NonNullable<FrameElement['instance']> {
  const { filters: _f, blendMode: _b, post: _p, colorEffect: _c, ...rest } = ref;
  return rest;
}
