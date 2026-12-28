// As imagens dos vídeos embutidos nas folhas impressas: decodifica os quadros das células e dá ao SVG a data URL de cada elemento (com a cor dele).
import { applyColorEffects } from '../core/colorEffect';
import type { Doc, FrameElement } from '../core/document';
import { documentHasVideo } from '../core/embeddedVideo';
import { exportFrameOf } from '../core/exportImage';
import { printSources, type PrintPage } from '../core/printLayout';
import type { SvgVideoPicture } from '../core/svgExport';
import { exportFrameVideoWants } from '../core/videoFrames';
import { context2d, newCanvas } from './canvasFactory';
import { drawElements, withVideoMedia } from './drawShape';
import { withVideoFrames } from './videoCache';

export async function printVideoPictures(doc: Doc, pages: readonly PrintPage[]): Promise<SvgVideoPicture | undefined> {
  if (!documentHasVideo(doc)) return undefined;
  const media = doc.media!;
  // Uma célula de cada vez: o pedido de uma folha inteira não precisa caber junto na memória.
  const made = new Map<string, string>();
  const keyOf = (e: FrameElement): string => JSON.stringify([e.video!.mediaId, e.video!.at ?? 0, e.video!.recolor ?? null]);
  for (const source of printSources(doc, pages)) {
    const frame = exportFrameOf(source);
    const visit = (elements: readonly FrameElement[]): void => {
      for (const e of elements) {
        visit(e.elements);
        if (!e.video || made.has(keyOf(e))) continue;
        const canvas = newCanvas(e.video.width, e.video.height) as HTMLCanvasElement;
        const { matrix: _matrix, ...plain } = e;
        withVideoMedia(media, () => drawElements(context2d(canvas) as CanvasRenderingContext2D, [plain as FrameElement], 1));
        made.set(keyOf(e), canvas.toDataURL('image/png'));
      }
    };
    await withVideoFrames(exportFrameVideoWants(frame, media), media, () => {
      for (const content of frame.layers) if (content && 'elements' in content) visit(applyColorEffects(content.elements));
    });
  }
  return (e) => made.get(keyOf(e)) ?? null;
}
