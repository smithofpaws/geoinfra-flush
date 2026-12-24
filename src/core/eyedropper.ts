// Eyedropper: o clique num conteúdo de quadro. Vive fora de paint.ts porque precisa de group.ts, que já alcança paint.ts em tempo de execução
// (o mesmo motivo de bucketClick estar em lockFill.ts). Código puro e imutável; os pixels dos bitmaps entram por PixelColorSource.

import { bitmapPixelUnder, type PixelSource } from './bitmap';
import { frameContentAt, pickableLayers, type Doc, type FrameContent, type FrameElement, type MediaItem } from './document';
import { isDrawingObject } from './drawingObject';
import type { Point } from './geometry';
import { bakeElement, groupAt, hitsGroup } from './group';
import { commitStageSelection } from './multiLayer';
import { eyedropper, pixelPickColor, type PickedStyle } from './paint';
import type { PlacedSelection } from './selection';
import { letterColorAt } from './text/breakApart';
import type { FontEnvironment } from './text/fonts';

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

/** O bitmap não separado sob p: a cor do pixel (bitmapPixelUnder); sem pixels, 'blocked'. */
function pixelHit(element: FrameElement, p: Point, colorOf: PixelColorSource): EyedropperHit {
  const at = element.bitmap ? bitmapPixelUnder(element, p) : null;
  const color = element.bitmap && at ? colorOf(element.bitmap.mediaId, at[0], at[1]) : null;
  return color === null ? BLOCKED : { kind: 'picked', picked: { kind: 'pixel', color } };
}

/**
 * O clique do Eyedropper num conteúdo de quadro, como o original: o elemento de cima sob p (groupAt, com a tolerância) decide. Bitmap não separado
 * → o pixel sob o ponto (bitmapPixelUnder; sem pixels, 'blocked'); grupo, instância, Drawing Object e texto → 'blocked' (nada muda, nem o desenho
 * solto embaixo). Sem elemento, o desenho solto (`eyedropper`): 'none' quando não há nada, e quem chama passa à camada de baixo. Não muta.
 */
export function eyedropperOnContent(content: FrameContent, p: Point, tolerance: number, colorOf: PixelColorSource): EyedropperHit {
  const index = groupAt(content.elements, p, tolerance);
  if (index !== null) return pixelHit(content.elements[index]!, p, colorOf);
  const picked = eyedropper(content.shape, p, tolerance);
  return picked ? { kind: 'picked', picked } : NONE;
}

/**
 * O clique com uma seleção no palco. Do elemento de cima para o de baixo, os que p toca (hitsGroup): bitmap não separado → pixel; Drawing
 * Object → o traço ou o preenchimento da forma dele já no palco; texto → a letra (letterColorAt) ou segue para baixo; grupo, instância e
 * vídeo → 'blocked'. Sem nenhum, o desenho solto; senão 'none'. Não muta.
 */
export function eyedropperOnElements(content: FrameContent, p: Point, tolerance: number, colorOf: PixelColorSource, fonts: FontEnvironment): EyedropperHit {
  for (let i = content.elements.length - 1; i >= 0; i--) {
    const element = content.elements[i]!;
    if (!hitsGroup(element, p, tolerance)) continue;
    if (element.bitmap) return pixelHit(element, p, colorOf);
    if (element.text) {
      const color = letterColorAt(element, p, fonts);
      if (color === null) continue;
      return { kind: 'picked', picked: { kind: 'text', color } };
    }
    if (!isDrawingObject(element)) return BLOCKED;
    const own = eyedropper(bakeElement(element).shape, p, tolerance);
    if (own) return { kind: 'picked', picked: own };
  }
  const picked = eyedropper(content.shape, p, tolerance);
  return picked ? { kind: 'picked', picked } : NONE;
}

export interface EyedropperClick {
  readonly frame: number;
  /** Coordenadas do documento. */
  readonly p: Point;
  readonly tolerance: number;
  readonly colorOf: PixelColorSource;
  readonly fonts: FontEnvironment;
  /** p está sobre o palco (quem chama converte: onStage, ou a edição isolada). Fora dele o fundo não é pego. */
  readonly onStage: boolean;
}

/**
 * O que o clique pega, ou null. Camadas de pickableLayers, de cima para baixo: 'none' passa à de baixo, 'blocked' para. Sem seleção,
 * eyedropperOnContent. Com seleção, o documento como aparece (a parte levantada já repintada ou movida, fundida só para ler),
 * eyedropperOnElements e, sem nada em camada nenhuma e sobre o palco, a cor do fundo do documento. Não muta e não solta a seleção.
 */
export function eyedropperOnStage(doc: Doc, sel: PlacedSelection | null, click: EyedropperClick): PickedStyle | null {
  const { frame, p, tolerance, colorOf, fonts } = click;
  const shown = commitStageSelection(doc, sel);
  for (const layer of pickableLayers(shown.timelines[0]!, frame)) {
    const content = frameContentAt(shown, layer, frame)!;
    const hit = sel ? eyedropperOnElements(content, p, tolerance, colorOf, fonts) : eyedropperOnContent(content, p, tolerance, colorOf);
    if (hit.kind === 'none') continue;
    return hit.kind === 'picked' ? hit.picked : null;
  }
  return sel && click.onStage ? { kind: 'fill', fill: { color: shown.backgroundColor } } : null;
}
