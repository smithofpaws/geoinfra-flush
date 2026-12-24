// A regra pura do pulo do que está inteiro fora da vista. A vista vem da transformação e do tamanho do canvas; a caixa de um
// elemento, de uma forma, de um grupo de preenchimento ou de um lote de traço inclui tudo o que ele pinta além do contorno (traço, Miter,
// filtros, Hairline). Nada aqui muda o que se desenha: só diz o que pode deixar de ser pintado sem mudar um pixel da vista.
import { applyMatrix, invert, type Matrix } from './affine';
import type { FrameElement } from './document';
import type { DeviceRect } from './stillEdit';
import { filterPadding, rasterOf } from './filterRaster';
import { gridApply } from './fixedMatrix';
import { segmentBounds, type Box, type Segment } from './geometry';
import { groupBounds, instanceRegistration, isEmptyInstance, isLoopBlank, placedElement, placedFrame, type PlacedFrame } from './group';
import { bitmapBox } from './bitmap';
import { videoBox } from './embeddedVideo';
import { strokeJoin, strokeMiter, shapeBounds, type Shape, type Stroke } from './shape';
import type { StrokeBatch } from './strokePaint';
import { drawnThickness, isHairline } from './strokeStyle';
import { fieldBox, type TextField } from './text/field';
import type { TextLayout } from './text/layout';

/** Pixels do dispositivo somados a toda caixa antes do teste (antisserrilhado e o snapSliver de 1 twip do preenchimento). */
export const CULL_MARGIN_PX = 2;

/** O que pode ser pintado: a caixa (unidades do palco, nas coordenadas em que se desenha) ou 'unbounded' (nunca pular). */
export type PaintBox = Box | 'unbounded';

/** A vista do retângulo `r` da tela (pixels do dispositivo) levado pela inversa de `m`; caixa alinhada aos eixos dos 4 cantos. viewBoxOf(m, w, h) = viewBoxOfRect(m, { x: 0, y: 0, w, h }). */
export function viewBoxOfRect(m: Matrix, r: DeviceRect): Box | null {
  if (!(r.w > 0) || !(r.h > 0)) return null;
  const inv = invert(m);
  if (!inv) return null;
  const corners = [applyMatrix(inv, [r.x, r.y]), applyMatrix(inv, [r.x + r.w, r.y]), applyMatrix(inv, [r.x + r.w, r.y + r.h]), applyMatrix(inv, [r.x, r.y + r.h])];
  const xs = corners.map((c) => c[0]);
  const ys = corners.map((c) => c[1]);
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}

/** A vista: o retângulo (0, 0, width, height) do canvas, em pixels do dispositivo, levado pela inversa de `m`; caixa alinhada aos eixos dos 4 cantos. */
export function viewBoxOf(m: Matrix, width: number, height: number): Box | null {
  return viewBoxOfRect(m, { x: 0, y: 0, w: width, h: height });
}

/** true quando a caixa, crescida CULL_MARGIN_PX × pixel, não toca a vista; encostar conta como tocar. null pinta nada (pula); 'unbounded' nunca pula. */
export function outsideView(box: PaintBox | null, view: Box, pixel: number): boolean {
  if (box === null) return true;
  if (box === 'unbounded') return false;
  const grow = CULL_MARGIN_PX * pixel;
  return box.maxX + grow < view.minX || box.minX - grow > view.maxX || box.maxY + grow < view.minY || box.minY - grow > view.maxY;
}

/**
 * Quanto o traço pinta além da linha das arestas, em unidades do palco. Infinity com padrão (Dashed, Dotted, Ragged, Stipple, Hatched: as marcas
 * aleatórias e os pontos levados pela matriz passam do contorno sem limite conferido). `+ pixel` cobre o arredondamento do Hinting; o √2 cobre a ponta
 * `square` num canto; o Miter vai até o limite do canvas; mais um pixel do meio pixel e do snapCoord das retas.
 */
export function strokeOverflow(stroke: Stroke, frame: PlacedFrame | undefined, pixel: number): number {
  if (stroke.pattern) return Infinity;
  const width = isHairline(stroke) ? pixel : Math.max(drawnThickness(stroke, frame), pixel) + pixel;
  const reach = Math.max(Math.SQRT2, strokeJoin(stroke) === 'miter' ? strokeMiter(stroke) : 1);
  return (width / 2) * reach + pixel;
}

const unionBox = (a: Box | null, b: Box | null): Box | null =>
  a && b ? { minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) } : (a ?? b);

const grown = (b: Box, by: number): Box => ({ minX: b.minX - by, minY: b.minY - by, maxX: b.maxX + by, maxY: b.maxY + by });

const unionPaint = (a: PaintBox | null, b: PaintBox | null): PaintBox | null => (a === 'unbounded' || b === 'unbounded' ? 'unbounded' : unionBox(a, b));

/** A caixa dos laços de uma cor (fillLoops); null sem laço. Sem sobra (o CULL_MARGIN_PX cobre o snapSliver). */
export function fillGroupBox(loops: readonly (readonly Segment[])[]): Box | null {
  let box: Box | null = null;
  for (const loop of loops) for (const seg of loop) box = unionBox(box, segmentBounds(seg));
  return box;
}

/** A caixa de um lote de traço: as arestas das cadeias crescidas por strokeOverflow; 'unbounded' com padrão. */
export function strokeBatchBox(batch: StrokeBatch, frame: PlacedFrame | undefined, pixel: number): PaintBox | null {
  const over = strokeOverflow(batch.stroke, frame, pixel);
  if (over === Infinity) return 'unbounded';
  let box: Box | null = null;
  for (const chain of batch.chains) for (const e of chain.edges) box = unionBox(box, segmentBounds(e.seg));
  return box && grown(box, over);
}

/** A caixa de tudo o que a forma pinta: shapeBounds ∪ as arestas de traço crescidas (com placedFrame(shape) para a espessura desenhada). */
export function shapePaintBox(shape: Shape, pixel: number): PaintBox | null {
  const frame = placedFrame(shape);
  let box: Box | null = shapeBounds(shape);
  const overflows = new Map<Stroke, number>();
  for (const e of shape.edges) {
    if (!e.stroke) continue;
    let over = overflows.get(e.stroke);
    if (over === undefined) overflows.set(e.stroke, (over = strokeOverflow(e.stroke, frame, pixel)));
    if (over === Infinity) return 'unbounded';
    box = unionBox(box, grown(segmentBounds(e.seg), over));
  }
  return box;
}

/** Quem dá o layout de um campo (o renderer passa textLayoutOf); sem ele, a caixa do texto é só a do campo. */
export type LayoutOf = (field: TextField) => TextLayout | null;

/** A caixa alinhada aos eixos dos 4 cantos de `local` levados pela matriz do elemento (gridApply, como o desenho). */
function throughMatrix(local: Box, m: Matrix | undefined): Box {
  if (!m) return local;
  const pts = [gridApply(m, [local.minX, local.minY]), gridApply(m, [local.maxX, local.minY]), gridApply(m, [local.maxX, local.maxY]), gridApply(m, [local.minX, local.maxY])];
  return { minX: Math.min(...pts.map((p) => p[0])), minY: Math.min(...pts.map((p) => p[1])), maxX: Math.max(...pts.map((p) => p[0])), maxY: Math.max(...pts.map((p) => p[1])) };
}

/** Caixa local do campo: a do campo, a da área do layout, e para cada letra o quadrado de lado 2 × size mais o avanço, e os sublinhados (twips → px). */
function textLocalPaintBox(field: TextField, layout: TextLayout | null): Box {
  let box = fieldBox(field);
  if (!layout) return box;
  box = unionBox(box, layout.area)!;
  for (const g of layout.glyphs) {
    const s = g.size / 20;
    box = unionBox(box, { minX: g.x / 20 - s, minY: g.y / 20 - s, maxX: g.x / 20 + s + g.advance / 20, maxY: g.y / 20 + s })!;
  }
  for (const u of layout.underlines) {
    const t = u.thickness / 20 + 1;
    box = unionBox(box, { minX: u.x0 / 20, minY: u.y / 20 - t, maxX: u.x1 / 20, maxY: u.y / 20 + t })!;
  }
  return box;
}

interface Entry {
  readonly pixel: number;
  readonly box: PaintBox | null;
  /** Os layouts de texto de que a caixa dependeu (o campo e o que layoutOf deu): a caixa vale enquanto continuarem os mesmos. */
  readonly deps: readonly (readonly [TextField, TextLayout | null])[];
}
const boxCache = new WeakMap<FrameElement, Entry>();

function build(e: FrameElement, pixel: number, layoutOf: LayoutOf | undefined, deps: (readonly [TextField, TextLayout | null])[]): PaintBox | null {
  if (isLoopBlank(e)) return null;
  // O circulinho de raio 4 px com a linha de 1 px e o meio pixel.
  if (isEmptyInstance(e)) {
    const [x, y] = instanceRegistration(e);
    const r = 6 * pixel;
    return { minX: x - r, minY: y - r, maxX: x + r, maxY: y + r };
  }
  if (e.bitmap) {
    const box = bitmapBox(e);
    return box && grown(box, pixel);
  }
  if (e.video) {
    const box = videoBox(e);
    return box && grown(box, pixel);
  }
  const plan = rasterOf(e, false);
  const filters = plan && plan !== 'skip' ? plan.filters : [];
  let paint: PaintBox | null;
  if (e.text) {
    const layout = layoutOf ? layoutOf(e.text) : null;
    deps.push([e.text, layout]);
    paint = grown(throughMatrix(textLocalPaintBox(e.text, layout), e.matrix), pixel);
  } else {
    const placed = placedElement(e);
    paint = shapePaintBox(placed.shape, pixel);
    for (const child of placed.elements) paint = unionPaint(paint, elementPaintBox(child, pixel, layoutOf, deps));
    paint = unionPaint(paint, groupBounds(e));
    // A instância em raster: groupBounds + strokePad + 1 px (a caixa já leva o traço e o resto), mais o que os filtros acrescentam.
    if (plan && plan !== 'skip' && paint !== 'unbounded' && paint) paint = grown(paint, pixel);
  }
  if (filters.length > 0 && paint && paint !== 'unbounded') {
    const pad = filterPadding(filters, 1 / pixel);
    paint = { minX: paint.minX - pad.left * pixel, minY: paint.minY - pad.top * pixel, maxX: paint.maxX + pad.right * pixel, maxY: paint.maxY + pad.bottom * pixel };
  }
  return paint;
}

/**
 * A caixa de tudo o que o elemento pinta, nas coordenadas do nível em que é desenhado:
 *  - isLoopBlank → null; instância vazia → o registro ± 6 pixels; bitmap → bitmapBox; texto → o campo e o layout;
 *  - grupo, Drawing Object e instância → shapePaintBox(placed.shape) ∪ elementPaintBox de cada filho posto ∪ groupBounds(e);
 *  - instância Movie Clip/Button e texto com filtros ligados → crescida por filterPadding × pixel, lado a lado.
 * Qualquer parte 'unbounded' torna tudo 'unbounded'. Guardada num WeakMap por elemento com o último `pixel` (e os layouts de texto de que dependeu).
 * Não muda o elemento.
 */
export function elementPaintBox(e: FrameElement, pixel: number, layoutOf?: LayoutOf, outerDeps?: (readonly [TextField, TextLayout | null])[]): PaintBox | null {
  const hit = boxCache.get(e);
  if (hit && hit.pixel === pixel && hit.deps.every(([field, layout]) => (layoutOf ? layoutOf(field) : null) === layout)) {
    if (outerDeps) outerDeps.push(...hit.deps);
    return hit.box;
  }
  const deps: (readonly [TextField, TextLayout | null])[] = [];
  const box = build(e, pixel, layoutOf, deps);
  boxCache.set(e, { pixel, box, deps });
  if (outerDeps) outerDeps.push(...deps);
  return box;
}

/** outsideView(elementPaintBox(e, pixel, layoutOf), view, pixel). */
export function canSkipElement(e: FrameElement, view: Box, pixel: number, layoutOf?: LayoutOf): boolean {
  return outsideView(elementPaintBox(e, pixel, layoutOf), view, pixel);
}
