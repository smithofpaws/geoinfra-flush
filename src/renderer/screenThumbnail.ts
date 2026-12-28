// A miniatura de uma linha do Screen Outline: a tela e as descendentes que o palco dela mostra, num retângulo de 47 x 33 com borda, no fundo do
// documento. A regra de o que entra é de core/screens.ts (screenThumbnail); aqui só se desenha.
import type { Doc } from '../core/document';
import { documentHasVideo } from '../core/embeddedVideo';
import { drawPreviewWithVideo, type VideoViewer } from './videoCache';
import { fadeContent, type BackdropContent } from '../core/editInPlace';
import { screenThumbnail } from '../core/screens';
import { thumbnailPlacement } from '../core/timelineView';
import { drawElements, drawShape } from './drawShape';

/** O miolo do canvas em px CSS: 47 x 33 menos a borda de 1 px de cada lado. */
const INNER = { width: 45, height: 31 } as const;

export function drawScreenThumbnail(doc: Doc, id: string, canvas: HTMLCanvasElement, video: VideoViewer): void {
  const ctx = canvas.getContext('2d');
  const content = screenThumbnail(doc, id);
  if (!ctx || !content) return video.clear();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(INNER.width * dpr);
  canvas.height = Math.round(INNER.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = doc.backgroundColor;
  ctx.fillRect(0, 0, INNER.width, INNER.height);
  const box = { minX: 0, minY: 0, maxX: doc.width, maxY: doc.height };
  const place = thumbnailPlacement('previewInContext', box, doc, INNER);
  if (!place) return video.clear();
  ctx.save();
  ctx.translate(place.tx, place.ty);
  ctx.scale(place.scale, place.scale);
  // Cortada no palco: o que passa da borda não entra na miniatura.
  ctx.beginPath();
  ctx.rect(0, 0, doc.width, doc.height);
  ctx.clip();
  const pixel = 1 / place.scale;
  const faded = (c: BackdropContent) => {
    const f = fadeContent(c);
    drawShape(ctx, f.shape, pixel);
    drawElements(ctx, f.elements, pixel);
  };
  drawPreviewWithVideo(video, documentHasVideo(doc) ? doc.media : undefined, () => {
    for (const c of content.own) {
      if (content.faded) faded(c);
      else {
        drawShape(ctx, c.shape, pixel);
        drawElements(ctx, c.elements, pixel);
      }
    }
    content.children.forEach(faded);
  });
  ctx.restore();
}
