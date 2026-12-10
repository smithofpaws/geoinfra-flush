// Os recortes do SVG: a região de um `clipPath` (ou do viewport, ou da silhueta de uma máscara) como laços na grade de twips, a união e a interseção delas, a pergunta "esta caixa
// cabe inteira dentro?" e o corte de uma forma pela região, pelo mesmo corte do Lasso (`cutSelect`). O traço que passa pela borda vira preenchimento antes (Convert Lines to Fills,
//), porque o original não corta traço pela metade. Puro: nunca monta aresta à mão (a região sai de `regionOfLoops`, o corte de `cutSelect` + `cleanupShape`) e nada muta o que recebe.
// Regra e diferenças contra o Chromium
import { hullBox, quantize, segmentBounds, type Box, type Segment } from '../geometry';
import { regionOfLoops, windingNumber } from '../planar';
import { cutSelect, floatingAtOffset } from '../selection';
import { cleanupShape, emptyShape, fillContour, HAIRLINE_THICKNESS, strokeMiter, type Fill, type Shape } from '../shape';
import { convertLinesToFillsShape } from '../strokeToFill';
import { drawableShape, type SvgSubpath } from './svgGeometry';

/**
 * Uma região de recorte no espaço da conversão: a borda (os laços da forma limpa, regra "não nulo": o contorno de fora horário na tela e os buracos ao contrário), a caixa e quantos
 * segmentos a borda tem (o teto por elemento conta pelo número). Sem nenhum laço, a região é vazia: nada passa.
 */
export interface ClipRegion {
  readonly contour: readonly Segment[];
  readonly box: Box | null;
  readonly segments: number;
}
export const EMPTY_REGION: ClipRegion = { contour: [], box: null, segments: 0 };

/** A cor da região: só a geometria conta, mas `regionOfLoops` pede um preenchimento. */
const INK: Fill = { color: '#000000' };

function boxOfSegments(segments: readonly Segment[]): Box | null {
  let box: Box | null = null;
  for (const s of segments) {
    const b = segmentBounds(s);
    box = box ? { minX: Math.min(box.minX, b.minX), minY: Math.min(box.minY, b.minY), maxX: Math.max(box.maxX, b.maxX), maxY: Math.max(box.maxY, b.maxY) } : b;
  }
  return box;
}

/** A região de uma forma limpa (só preenchimento): o contorno das regiões preenchidas, de qualquer cor. */
export function clipRegionOf(region: Shape): ClipRegion {
  const contour = fillContour(region);
  return contour.length === 0 ? EMPTY_REGION : { contour, box: boxOfSegments(contour), segments: contour.length };
}

/** A região dos subcaminhos já convertidos (cada aberto fecha com a reta de volta), pela regra `nonzero` ou `evenodd` sobre o número de voltas. */
export function regionOfSubpaths(subpaths: readonly SvgSubpath[], rule: 'nonzero' | 'evenodd'): ClipRegion {
  return clipRegionOf(drawableShape(subpaths, INK, rule, null));
}

/** A união: passa o que passa por alguma das regiões. Duas regiões que só se encostam viram uma (o trecho comum some). */
export function unionRegions(regions: readonly ClipRegion[]): ClipRegion {
  const filled = regions.filter((r) => r.contour.length > 0);
  if (filled.length === 0) return EMPTY_REGION;
  if (filled.length === 1) return filled[0]!;
  return clipRegionOf(regionOfLoops(filled.map((r) => [r.contour as Segment[]]), (w) => w.some((v) => v !== 0), INK));
}

/** A interseção: passa o que passa por todas. Vazia se alguma é vazia. */
export function intersectRegions(a: ClipRegion, b: ClipRegion): ClipRegion {
  if (a.contour.length === 0 || b.contour.length === 0) return EMPTY_REGION;
  return clipRegionOf(regionOfLoops([[a.contour as Segment[]], [b.contour as Segment[]]], (w) => w[0] !== 0 && w[1] !== 0, INK));
}

/** As caixas do casco de cada segmento da borda, uma vez por região (a região é imutável). */
const hullBoxes = new WeakMap<ClipRegion, readonly Box[]>();
function hullsOf(region: ClipRegion): readonly Box[] {
  let boxes = hullBoxes.get(region);
  if (!boxes) hullBoxes.set(region, (boxes = region.contour.map(hullBox)));
  return boxes;
}

/**
 * A caixa está inteira dentro da região: nenhum segmento da borda (pelo casco dele) encosta na caixa e o centro dela está dentro (número de voltas diferente de zero). Conservador:
 * "não" nunca é erro, só deixa o corte rodar à toa.
 */
export function boxInside(box: Box, region: ClipRegion): boolean {
  const outer = region.box;
  if (!outer || region.contour.length === 0) return false;
  if (box.minX < outer.minX || box.minY < outer.minY || box.maxX > outer.maxX || box.maxY > outer.maxY) return false;
  const hulls = hullsOf(region);
  for (const h of hulls) if (h.maxX >= box.minX && h.minX <= box.maxX && h.maxY >= box.minY && h.minY <= box.maxY) return false;
  return windingNumber(region.contour, [(box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2], hulls) !== 0;
}

/** A caixa da geometria da forma crescida até onde o traço mais largo alcança (meia espessura vezes o maior entre o miter e a diagonal da ponta quadrada). */
function reachBox(shape: Shape): Box | null {
  let box: Box | null = null;
  let reach = 0;
  for (const e of shape.edges) {
    const b = segmentBounds(e.seg);
    box = box ? { minX: Math.min(box.minX, b.minX), minY: Math.min(box.minY, b.minY), maxX: Math.max(box.maxX, b.maxX), maxY: Math.max(box.maxY, b.maxY) } : b;
    if (e.stroke) reach = Math.max(reach, (e.stroke.thickness / 2) * Math.max(strokeMiter(e.stroke), Math.SQRT2));
  }
  return box && { minX: box.minX - reach, minY: box.minY - reach, maxX: box.maxX + reach, maxY: box.maxY + reach };
}

/**
 * As regiões que ainda cortam a forma: aquelas em que a caixa dela (com o alcance do traço) não está inteira dentro. Vazio = o `clipShape` devolve a mesma forma sem tocar em nada; quem
 * cobra o custo do corte (a leitura do SVG tem um teto de trabalho) conta os segmentos destas antes de cortar. Uma região vazia sempre entra (ela tira a forma toda).
 */
export function regionsToCut(shape: Shape, regions: readonly ClipRegion[]): readonly ClipRegion[] {
  if (shape.edges.length === 0) return [];
  const reach = reachBox(shape)!;
  return regions.filter((r) => !boxInside(reach, r));
}

/**
 * A forma cortada por todas as regiões (o que fica dentro de todas). A caixa da forma (com o alcance do traço) inteira dentro de cada região: a mesma forma, sem tocar em nada. Senão o
 * traço que não é Hairline vira preenchimento (Convert Lines to Fills, meio twip) e a forma é cortada pela borda de cada região como o Lasso corta (os cruzamentos na grade de twips);
 * o Hairline é cortado na linha e fica o pedaço de dentro. Região vazia, ou nada de dentro: forma vazia. Não muta o que recebe.
 */
export function clipShape(shape: Shape, regions: readonly ClipRegion[]): Shape {
  if (shape.edges.length === 0) return shape;
  if (regions.some((r) => r.contour.length === 0)) return emptyShape();
  return cutShape(shape, regionsToCut(shape, regions));
}

/** O corte do `clipShape` já sabendo quais regiões cortam (`regionsToCut`): nenhuma, a mesma forma; região vazia, forma vazia. */
export function cutShape(shape: Shape, pending: readonly ClipRegion[]): Shape {
  if (shape.edges.length === 0 || pending.length === 0) return shape;
  if (pending.some((r) => r.contour.length === 0)) return emptyShape();
  let current = shape;
  const strokes = new Set<number>();
  current.edges.forEach((e, i) => e.stroke && e.stroke.thickness !== HAIRLINE_THICKNESS && strokes.add(i));
  if (strokes.size > 0) {
    const converted = convertLinesToFillsShape(current, { fills: new Set(), strokes });
    if (converted) current = converted.shape;
  }
  for (const region of pending) {
    current = cleanupShape(floatingAtOffset(cutSelect(current, region.contour, quantize)));
    if (current.edges.length === 0) return current;
  }
  return current;
}
