// O arquivo GIF animado no renderer: a regra (tamanho, quadros, cores, caixas, codificador) é do core; aqui só se desenha cada quadro
// do filme (todas as cenas em sequência) com o mesmo desenho do Export Image (renderExportImage, sobre o fundo do documento). Exportar não é passo de Desfazer: nada daqui muda o documento.

import type { Doc } from '../core/document';
import type { GifExportOptions } from '../core/exportDialog';
import { encodeAnimatedGif, gifMovieOf, type GifEncodeResult } from '../core/gifExport';
import type { RgbaImage } from '../core/png';
import type { SlideMovie } from '../core/slideMovie';
import { movieFrameRenderer } from './exportImage';

/**
 * Os bytes do GIF de `doc` (o documento como o Save o grava): gifMovieOf + encodeAnimatedGif, com cada quadro k do filme desenhado por
 * renderExportImage(movieFrameSource(doc, k), movie.plan, doc.backgroundColor). Síncrono; o memo da Timeline do exportTimeline vale entre quadros.
 * `onFrame` vê cada quadro desenhado (a sonda do e2e guarda o hash dele); o Worker de exportação desenha o mesmo quadro com o mesmo renderExportImage.
 */
export function gifBytes(doc: Doc, options: GifExportOptions, onFrame?: (image: RgbaImage, frame: number) => void, slides: SlideMovie | null = null): GifEncodeResult {
  const movie = gifMovieOf(doc, options, slides);
  const render = movieFrameRenderer(doc, slides, movie.plan, doc.backgroundColor);
  return encodeAnimatedGif(movie, (k) => {
    const image = render(k);
    onFrame?.(image, k);
    return image;
  });
}
