// Eyedropper: o clique num conteúdo de quadro. Vive fora de paint.ts porque precisa de group.ts, que já alcança paint.ts em tempo de execução
// (o mesmo motivo de bucketClick estar em lockFill.ts). Código puro e imutável; os pixels dos bitmaps entram por PixelColorSource.

import { bitmapPixelUnder, type PixelSource } from './bitmap';
import type { FrameContent, MediaItem } from './document';
import type { Point } from './geometry';
import { groupAt } from './group';
import { eyedropper, pixelPickColor, type PickedStyle } from './paint';

/** A cor que o Eyedropper pega do pixel (x, y) do bitmap `mediaId` (pixelPickColor); null = sem pixels (não decodificado, item ausente). */
export type PixelColorSource = (mediaId: string, x: number, y: number) => string | null;

/** Sem pixels: o bitmap não separado não deixa pegar nada. */
export const NO_PIXEL_COLORS: PixelColorSource = () => null;

/** Junta o item da Library (se tem alfa: lossless com `hasAlpha`) e os pixels guardados. */
export function pixelColorSource(media: readonly MediaItem[], pixelOf: PixelSource): PixelColorSource {
  const hasAlpha = new Map<string, boolean>();
  for (const m of media) if (m.kind === 'bitmap') hasAlpha.set(m.id, m.data.format === 'lossless' && m.data.hasAlpha);
  return (mediaId, x, y) => {
    const alpha = hasAlpha.get(mediaId);
    if (alpha === undefined) return null;
    const px = pixelOf(mediaId, x, y);
    return px ? pixelPickColor(px, alpha) : null;
  };
}

export type EyedropperHit = { readonly kind: 'none' } | { readonly kind: 'blocked' } | { readonly kind: 'picked'; readonly picked: PickedStyle };

const NONE: EyedropperHit = { kind: 'none' };
const BLOCKED: EyedropperHit = { kind: 'blocked' };

/**
 * O clique do Eyedropper num conteúdo de quadro, como o original: o elemento de cima sob p (groupAt, com a tolerância) decide. Bitmap não separado
 * → o pixel sob o ponto (bitmapPixelUnder; sem pixels, 'blocked'); grupo, instância, Drawing Object e texto → 'blocked' (nada muda, nem o desenho
 * solto embaixo). Sem elemento, o desenho solto (`eyedropper`): 'none' quando não há nada, e quem chama passa à camada de baixo. Não muta.
 */
export function eyedropperOnContent(content: FrameContent, p: Point, tolerance: number, colorOf: PixelColorSource): EyedropperHit {
  const index = groupAt(content.elements, p, tolerance);
  if (index !== null) {
    const element = content.elements[index]!;
    const at = element.bitmap ? bitmapPixelUnder(element, p) : null;
    const color = element.bitmap && at ? colorOf(element.bitmap.mediaId, at[0], at[1]) : null;
    return color === null ? BLOCKED : { kind: 'picked', picked: { kind: 'pixel', color } };
  }
  const picked = eyedropper(content.shape, p, tolerance);
  return picked ? { kind: 'picked', picked } : NONE;
}
