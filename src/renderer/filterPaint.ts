// O desenho de uma instância em raster: os filtros e o Blending trabalham em pixels, então a instância é desenhada numa tela à
// parte no grid de pixels do dispositivo (com a margem que os filtros pedem), os pixels vão para o core (renderRaster) e o resultado
// volta ao palco, direto ou pela composição do modo. A regra está em src/core/filterRaster.ts e blend.ts; aqui só se desenha.

import { compositeImage, opaqueSilhouette } from '../core/blend';
import type { GroupElement } from '../core/document';
import { childInsideLayer, filterPadding, renderRaster, type RasterPlan } from '../core/filterRaster';
import { groupBounds, placedElement, strokePad } from '../core/group';
import type { RgbaImage } from '../core/png';
import { context2d, newCanvas, readsFrequently, type ScratchCanvas } from './canvasFactory';
import { drawElements, drawShape, drawTextAlpha, samplingKey, withRasterShift } from './contentDraw';
import { beginVideoDraw } from './videoStore';

interface Cached {
  readonly key: string;
  readonly x: number;
  readonly y: number;
  readonly image: RgbaImage;
  readonly canvas: ScratchCanvas;
  /** A silhueta opaca, só no modo Alpha. */
  coverage?: RgbaImage;
}
const cache = new WeakMap<GroupElement, Cached>();

function readImage(c: ScratchCanvas): RgbaImage {
  const d = context2d(c, { willReadFrequently: true }).getImageData(0, 0, c.width, c.height);
  return { width: d.width, height: d.height, data: new Uint8Array(d.data.buffer.slice(0)) };
}

/**
 * A tela do raster nasce com o willReadFrequently do destino que vai recebê-la no drawImage: a exportação é frequente nos dois lados e o palco não, e o
 * Chromium mistura as cores na GPU numa tela e na CPU na outra, o que só difere em empates de arredondamento do alfa.
 */
function writeImage(c: ScratchCanvas, img: RgbaImage, frequent: boolean): void {
  context2d(c, frequent ? { willReadFrequently: true } : undefined).putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
}

/** O elemento (sem os filtros dele) desenhado na tela à parte, com a transformação de `ctx` e o canto em (x, y) do dispositivo. */
function paintContent(element: GroupElement, t: DOMMatrix, x: number, y: number, w: number, h: number, pixel: number, insideLayer: boolean): ScratchCanvas {
  const canvas = newCanvas(w, h);
  const octx = context2d(canvas, { willReadFrequently: true });
  octx.setTransform(t.a, t.b, t.c, t.d, t.e - x, t.f - y);
  // O campo de texto entra no raster com as letras (alfa pela cobertura; sem a caixa de autoria, que não passa pelos filtros).
  if (element.text) {
    drawTextAlpha(octx, element);
    return canvas;
  }
  const g = placedElement(element);
  // A regra de amostragem dos bitmaps conta por pixel da tela de verdade, não da tela à parte (o canto dela muda com a caixa e a margem dos filtros).
  withRasterShift(x, y, () => {
    drawShape(octx, g.shape, pixel);
    drawElements(octx, g.elements, pixel, childInsideLayer(element, insideLayer));
  });
  return canvas;
}

/**
 * A instância em raster: caixa = groupBounds + strokePad + 1 px, levada por ctx.getTransform() ao grid do dispositivo, mais
 * filterPadding(plan.filters, escala), cortada à tela mais a margem. Normal e Layer: drawImage em ctx (respeita globalAlpha). Outros:
 * o fundo lido de ctx, compositeImage (opacity = ctx.globalAlpha; Alpha com a cobertura da silhueta opaca) e putImageData. Cache do
 * raster por elemento e chave da transformação e do willReadFrequently do destino (WeakMap).
 */
export function drawRasterElement(ctx: CanvasRenderingContext2D, element: GroupElement, plan: RasterPlan, pixel: number, insideLayer: boolean): void {
  const box = groupBounds(element);
  if (!box) return;
  const t = ctx.getTransform();
  const scale = Math.hypot(t.a, t.b) || 1;
  const grow = strokePad(element) + 1 / scale;
  const corners = [
    [box.minX - grow, box.minY - grow], [box.maxX + grow, box.minY - grow],
    [box.maxX + grow, box.maxY + grow], [box.minX - grow, box.maxY + grow],
  ].map(([px, py]) => [t.a * px! + t.c * py! + t.e, t.b * px! + t.d * py! + t.f] as const);
  const pad = filterPadding(plan.filters, scale);
  const margin = Math.max(pad.left, pad.top, pad.right, pad.bottom);
  const cw = ctx.canvas.width;
  const ch = ctx.canvas.height;
  const x0 = Math.max(Math.floor(Math.min(...corners.map((c) => c[0])) - pad.left), -margin);
  const y0 = Math.max(Math.floor(Math.min(...corners.map((c) => c[1])) - pad.top), -margin);
  const x1 = Math.min(Math.ceil(Math.max(...corners.map((c) => c[0])) + pad.right), cw + margin);
  const y1 = Math.min(Math.ceil(Math.max(...corners.map((c) => c[1])) + pad.bottom), ch + margin);
  const w = x1 - x0;
  const h = y1 - y0;
  if (w <= 0 || h <= 0 || w * h > 64_000_000) return;

  // O valor do destino entra na chave: a tela guardada é de um valor só, e o palco e a exportação não a dividem.
  const frequent = readsFrequently(ctx);
  const key = `${t.a},${t.b},${t.c},${t.d},${t.e},${t.f}|${x0},${y0},${w},${h}|${insideLayer ? 1 : 0}|${frequent ? 1 : 0}${samplingKey()}`;
  let hit = cache.get(element);
  if (!hit || hit.key !== key) {
    const drawn = beginVideoDraw();
    const raw = paintContent(element, t, x0, y0, w, h, pixel, insideLayer);
    const { missing } = drawn();
    const image = renderRaster(readImage(raw), plan, scale);
    const canvas = newCanvas(w, h);
    writeImage(canvas, image, frequent);
    hit = { key, x: x0, y: y0, image, canvas };
    // Com um quadro de vídeo ainda por chegar o raster é provisório: não é guardado.
    if (!missing) cache.set(element, hit);
  }

  if (plan.blend === 'normal' || plan.blend === 'layer') {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(hit.canvas, hit.x, hit.y);
    ctx.restore();
    return;
  }

  // Os outros modos leem o fundo já desenhado e o recompõem: só a parte que cai dentro da tela.
  const ix0 = Math.max(0, hit.x);
  const iy0 = Math.max(0, hit.y);
  const ix1 = Math.min(cw, hit.x + hit.image.width);
  const iy1 = Math.min(ch, hit.y + hit.image.height);
  if (ix1 <= ix0 || iy1 <= iy0) return;
  const bg = ctx.getImageData(ix0, iy0, ix1 - ix0, iy1 - iy0);
  const dst: RgbaImage = { width: bg.width, height: bg.height, data: new Uint8Array(bg.data.buffer.slice(0)) };
  let coverage: RgbaImage | undefined;
  if (plan.blend === 'alpha') {
    if (!hit.coverage) hit.coverage = readImage(paintContent(opaqueSilhouette(element), t, hit.x, hit.y, hit.image.width, hit.image.height, pixel, insideLayer));
    coverage = hit.coverage;
  }
  const out = compositeImage(dst, hit.image, hit.x - ix0, hit.y - iy0, plan.blend, ctx.globalAlpha, coverage);
  ctx.putImageData(new ImageData(new Uint8ClampedArray(out.data), out.width, out.height), ix0, iy0);
}
