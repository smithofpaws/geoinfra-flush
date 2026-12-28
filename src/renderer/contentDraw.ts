// O desenho do conteúdo do palco (tirado do drawShape.ts): formas, traços, grupos, instâncias, bitmap, texto e contornos num canvas 2D, em coordenadas do palco (a escala de zoom
// vem do contexto). É o que a página do Export HTML Canvas leva junto do player: nada daqui importa React, componentes nem a ponte do Electron (fontStore e bitmapStore são os estados
// sem interface). O drawShape.ts ficou com os auxílios de autoria (destaques, previews, alças) e reexporta tudo isto, então nenhum import de fora mudou.
// O preto e o branco daqui (a moldura do texto, o círculo da instância vazia, a cruz de registro) são marcas do original, iguais em qualquer tema: cor do documento, não da interface
// (`// doc-color`). Nada daqui lê token do :root (`uiColor`): a página do HTML Canvas e o Worker não têm `document`.
import { bitmapQuad, recolorPixels } from '../core/bitmap';
import { videoQuad } from '../core/embeddedVideo';
import { shownVideoFrame, videoItemOf } from '../core/videoFrames';
import { videoImage, type VideoPicture } from './videoStore';
import { bitmapFillPlan, MISSING_BITMAP_FILL_COLOR, type BitmapPatch } from '../core/bitmapFill';
import { bitmapSamplePlan, fillSamplePlan, sampleBitmap, screenSampleView, stageSampleScale, type BitmapSamplePlan, type SampleOutcome, type SampleView, type SampleView2, type ScreenChain } from '../core/bitmapSampling';
import { activeBitmap, bitmapImage, bitmapShownRgba } from './bitmapStore';
import { applyColorEffects, colorTransformOf, recolorShape, composeColorTransforms, isIdentityTransform, transformColor, type ColorTransform } from '../core/colorEffect';
import { childInsideLayer, rasterOf } from '../core/filterRaster';
import { drawRasterElement } from './filterPaint';
import type { BitmapItem, BitmapRef, FrameContent, GroupElement, MediaItem, BitmapRecolor } from '../core/document';
import { isTweenFrame, type TweenFrame } from '../core/shapeTween';
import { compose, IDENTITY, invert, type Matrix } from '../core/affine';
import { textQuad } from '../core/text/element';
import { compositeText, framePixels, textFrame, type DotPhase, type TextRaster } from '../core/text/raster';
import { rasterBaseOf, textLayoutOf, textRasterOf } from './fontStore';
import { contentBounds, instanceRegistration, isEmptyInstance, isLoopBlank, placedElement, placedFrame, placedLevels, type PlacedFrame } from '../core/group';
import { pixelMemo } from '../core/drawCache';
import { HATCH_DOT_RADIUS_PX, HATCH_LINE_PX, hatchFillPlan, hatchThumbMatrix, hatchTileFor, hatchTileMatrix, hatchCornerMatrix, type HatchTile, type PresetHatch } from '../core/hatch';
import { shownHatchTile } from '../core/hatchShown';
import { activeHatchLookup, hatchLibraryOpen, withHatchEntered } from './hatchStore';
import { canSkipElement, fillGroupBox, outsideView, strokeBatchBox, viewBoxOf, viewBoxOfRect, type PaintBox } from '../core/viewCull';
import { batchesOf, loopsOf, type DeviceRect } from '../core/stillEdit';
import { type Box, type Point, type Segment } from '../core/geometry';
import type { RgbaImage } from '../core/png';
import { fillRuleOf, isRoughPattern, shapeBounds, strokeCap, strokeJoin, strokeMiter, strokePaintOf, type BitmapFill, type Fill, type Shape, type Stroke } from '../core/shape';
import { roughLineWidth, roughPaint, type RoughMarks } from '../core/roughStroke';
import { boxOfSegments, canvasPaint, fillEllipse, strokeEllipse, strokeMasked } from './gradientPaint';
import { paintMaskedGroup } from './maskPaint';
import { context2d, newCanvas, readsFrequently, type ScratchCanvas } from './canvasFactory';
import { type StrokeBatch, type StrokeChain } from '../core/strokePaint';
import { drawnThickness, isHairline, snapCoord, straightRaster, strokeMarks, type StrokeMarks } from '../core/strokeStyle';

/**
 * Um vértice a até 1 twip de um pixel inteiro vai para ele no preenchimento. O original não deixa fresta entre dois preenchimentos que se
 * encostam numa borda dessas (o corte da Selection e a caixa dos grupos passam 1 twip do pixel: 44,95 e 205,05): a coluna fica cheia, sem
 * o fio de fundo que o antisserrilhado do canvas deixa.
 */
const SLIVER = 1 / 20 + 1e-6;
const snapSliver = (v: number): number => {
  const r = Math.round(v);
  return Math.abs(v - r) <= SLIVER ? r : v;
};

export function tracePath(path: Path2D, loop: readonly Segment[]) {
  const first = loop[0];
  if (!first) return;
  path.moveTo(snapSliver(first.a[0]), snapSliver(first.a[1]));
  for (const s of loop) {
    if (s.line) path.lineTo(snapSliver(s.b[0]), snapSliver(s.b[1]));
    else path.quadraticCurveTo(s.c[0], s.c[1], snapSliver(s.b[0]), snapSliver(s.b[1]));
  }
  path.closePath();
}

/**
 * `pixel` é o tamanho de um pixel do dispositivo em unidades do palco (1 / (zoom × devicePixelRatio)).
 * O original desenha os traços *retos* de largura ímpar deslocados meio pixel de tela para a direita e
 * para baixo: um traço de 1 px em x = 50 ocupa exatamente a coluna 50. Traços curvos e preenchimentos não têm esse
 * deslocamento (como nas imagens do original).
 */
export function drawShape(ctx: CanvasRenderingContext2D, shape: Shape, pixel = 1) {
  drawShapeIn(ctx, shape, pixel, cullOf(ctx));
}

function drawShapeIn(ctx: CanvasRenderingContext2D, shape: Shape, pixel: number, cull: Cull) {
  drawFillsIn(ctx, shape, cull);
  drawStrokesIn(ctx, shape, pixel, cull);
}

// ---------- caminho guardado e pulo fora da vista ----------

/**
 * A vista de quem desenha: a caixa do canvas do contexto em unidades do palco e o tamanho de um pixel; 'all' = dentro de algo já pulado (o estado do
 * contexto é posto e nada é pintado); null = sem pulo (fora do palco, ou com a chave de teste desligada).
 */
type Cull = { readonly view: Box; readonly pixel: number } | 'all' | null;

let cacheOn = true;
/** Só o efeito de desenho do palco liga (beginStageCull): exportações, miniaturas e compare desenham tudo, como sempre. */
let stageCull = false;
/** O quadro de edição só pinta a região que a edição mudou: o pulo usa o retângulo (em pixels de uma tela do tamanho do palco) no lugar da tela inteira. */
let stageClip: { readonly clip: DeviceRect; readonly width: number; readonly height: number } | null = null;
const stats = { fillPathsBuilt: 0, strokePathsBuilt: 0, skipped: 0 };

/** O palco embrulha o desenho aqui (como beginTextAuthoring): só dentro dele o que está inteiro fora da tela do contexto não é pintado. Devolve o que desfaz. */
export function beginStageCull(clip?: DeviceRect, size?: readonly [number, number]): () => void {
  const before = stageCull;
  const beforeClip = stageClip;
  stageCull = true;
  stageClip = clip && size ? { clip, width: size[0], height: size[1] } : null;
  return () => {
    stageCull = before;
    stageClip = beforeClip;
  };
}

/** A chave de teste. false = o desenho de antes (caminho refeito a cada chamada, sem pulo); true = caminho guardado e pulo. Trocar esvazia os caches de caminho. */
export function setDrawCache(on: boolean): void {
  if (on === cacheOn) return;
  cacheOn = on;
  fillCache = new WeakMap();
  strokeMemo = pixelMemo();
}
export const drawCacheOn = (): boolean => cacheOn;

/** Contadores desde o último reset: caminhos de preenchimento e de traço montados, e pinturas puladas (grupo de cor, lote ou elemento). */
export interface DrawCacheStats {
  readonly fillPathsBuilt: number;
  readonly strokePathsBuilt: number;
  readonly skipped: number;
}
export const drawCacheStats = (): DrawCacheStats => ({ ...stats });
export function resetDrawCacheStats(): void {
  stats.fillPathsBuilt = 0;
  stats.strokePathsBuilt = 0;
  stats.skipped = 0;
}

function cullOf(ctx: CanvasRenderingContext2D): Cull {
  if (!cacheOn || !stageCull) return null;
  const t = ctx.getTransform();
  const m = { a: t.a, b: t.b, c: t.c, d: t.d, tx: t.e, ty: t.f };
  // A região só vale para as telas do tamanho do palco (o palco, a da mascarada e a da silhueta); uma tela de filtro de outro tamanho usa a vista dela.
  const r = stageClip && stageClip.width === ctx.canvas.width && stageClip.height === ctx.canvas.height ? stageClip.clip : null;
  const view = r ? viewBoxOfRect(m, r) : viewBoxOf(m, ctx.canvas.width, ctx.canvas.height);
  const scale = Math.hypot(t.a, t.b);
  return view && scale > 0 ? { view, pixel: 1 / scale } : null;
}

const culled = (cull: Cull, box: PaintBox | null): boolean => cull === 'all' || (cull !== null && outsideView(box, cull.view, cull.pixel));

const grownBox = (b: Box, by: number): Box => ({ minX: b.minX - by, minY: b.minY - by, maxX: b.maxX + by, maxY: b.maxY + by });

// Formas são imutáveis: os laços e os caminhos de uma forma que não mudou (os grupos, num desenho grande) não são refeitos a cada quadro.

/** Um grupo de cor do preenchimento: os laços, a caixa (do gradiente e do pulo) e o caminho (montado na primeira pintura). */
interface FillItem {
  readonly fill: Fill;
  readonly loops: readonly (readonly Segment[])[];
  readonly box: Box | null;
  path?: Path2D;
  /** O gradiente criado uma vez (só depende do preenchimento e da caixa; o CanvasGradient vale em qualquer tela): undefined = ainda não criado. */
  paint?: string | CanvasGradient | null;
}
let fillCache = new WeakMap<Shape, FillItem[]>();

function fillItemsOf(shape: Shape): FillItem[] {
  const hit = cacheOn ? fillCache.get(shape) : undefined;
  if (hit) return hit;
  const items = loopsOf(shape).map(({ fill, loops }): FillItem => ({ fill, loops, box: fillGroupBox(loops) }));
  if (cacheOn) fillCache.set(shape, items);
  return items;
}

function fillPathOf(item: FillItem): Path2D {
  if (!item.path) {
    const path = new Path2D();
    item.loops.forEach((loop) => tracePath(path, loop));
    stats.fillPathsBuilt++;
    item.path = path;
  }
  return item.path;
}

function fillPaintOf(ctx: CanvasRenderingContext2D, item: FillItem): string | CanvasGradient | null {
  if (item.paint === undefined) item.paint = canvasPaint(ctx, item.fill, item.box!);
  return item.paint;
}

export function drawFills(ctx: CanvasRenderingContext2D, shape: Shape) {
  drawFillsIn(ctx, shape, cullOf(ctx));
}

/**
 * Os caminhos (do memo) de cada grupo de preenchimento da forma que a vista de ctx não pula, como `drawFills` os pintaria: o destaque da seleção pinta os pontos
 * sobre eles sem montar de novo o que o desenho acabou de montar.
 */
export function visibleFillPaths(ctx: CanvasRenderingContext2D, shape: Shape): Path2D[] {
  const cull = cullOf(ctx);
  return fillItemsOf(shape)
    .filter((item) => !culled(cull, item.box))
    .map(fillPathOf);
}

/**
 * A faixa ou o canto de 1 pixel como tela própria. Esticar o pedaço de uma imagem maior deixa a suavização ler os vizinhos de fora dele (o degradê que a borda estendida
 * não tem); uma tela só com a faixa é amostrada pela borda, que se repete. Uma tela por imagem e pedaço.
 */
const patchCanvases = new WeakMap<object, Map<string, ScratchCanvas>>();
function patchCanvas(image: CanvasImageSource, p: BitmapPatch, kx: number, ky: number): ScratchCanvas {
  let per = patchCanvases.get(image);
  if (!per) patchCanvases.set(image, (per = new Map()));
  const key = `${p.sx},${p.sy},${p.sw},${p.sh}`;
  let canvas = per.get(key);
  if (!canvas) {
    const [w, h] = [Math.max(1, Math.round(p.sw * kx)), Math.max(1, Math.round(p.sh * ky))];
    canvas = newCanvas(w, h);
    const c = context2d(canvas);
    c.imageSmoothingEnabled = false;
    c.drawImage(image, p.sx * kx, p.sy * ky, w, h, 0, 0, w, h);
    per.set(key, canvas);
  }
  return canvas;
}

/**
 * Um preenchimento de bitmap. O padrão não fica no FillItem (a imagem chega depois da forma: a repintura do onBitmapsDecoded cobre, como no bitmap do palco); o caminho vem do
 * memo de sempre. Ladrilhado = padrão do canvas com a matriz; não repetido = recorte pela região e os pedaços do plano (miolo, faixas e cantos). A suavização é a do item.
 */
function drawBitmapFill(ctx: CanvasRenderingContext2D, fill: BitmapFill, item: FillItem, shape: Shape, rule: CanvasFillRule): void {
  const bitmap = activeBitmap(fill.mediaId);
  const plan = bitmapFillPlan(fill, bitmap, item.box ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 });
  if (plan.kind === 'none') return;
  const path = fillPathOf(item);
  if (plan.kind === 'missing' || !bitmap) {
    ctx.fillStyle = MISSING_BITMAP_FILL_COLOR;
    ctx.fill(path, rule);
    return;
  }
  // Sem suavização o bloco de pixels sai da regra do original (bitmapSampling.ts); com giro, inclinação ou espelho, fica o desenho de baixo.
  if (!plan.smooth && drawSampledFill(ctx, fill, bitmap, item, shape, path, rule)) return;
  const image = bitmapImage(bitmap, fill.recolor, readsFrequently(ctx));
  if (!image) return;
  // A tela de um bitmap enorme é reduzida num eixo (bitmapCache): a imagem é esticada de volta ao tamanho do item.
  const [kx, ky] = [(image as { width: number }).width / bitmap.width, (image as { height: number }).height / bitmap.height];
  const m = plan.matrix;
  ctx.save();
  ctx.imageSmoothingEnabled = plan.smooth;
  if (plan.kind === 'tiled') {
    const pattern = ctx.createPattern(image, 'repeat');
    if (pattern) {
      pattern.setTransform(new DOMMatrix([m.a / kx, m.b / kx, m.c / ky, m.d / ky, m.tx, m.ty]));
      ctx.fillStyle = pattern;
      ctx.fill(path, rule);
    }
  } else {
    ctx.clip(path, rule);
    drawClampedPatches(ctx, image, m, plan.patches, bitmap, [kx, ky]);
  }
  ctx.restore();
}

/** Os pedaços de um bitmap não repetido (miolo, faixas e cantos), na matriz `m` sobre o que o ctx já tem. */
function drawClampedPatches(
  ctx: CanvasRenderingContext2D,
  image: CanvasImageSource,
  m: Matrix,
  patches: readonly BitmapPatch[],
  bitmap: BitmapItem,
  [kx, ky]: readonly [number, number],
): void {
  ctx.transform(m.a, m.b, m.c, m.d, m.tx, m.ty);
  // Cada pedaço de fora entra 1 pixel do bitmap por baixo do vizinho de dentro e o miolo vem por último: a borda suavizada de cada um cai sobre a mesma cor, sem a fresta que deixaria.
  const [core, ...outside] = patches;
  const drawn = (p: BitmapPatch): void => {
    const piece = patchCanvas(image, p, kx, ky);
    let { dx, dy, dw, dh } = p;
    if (dx + dw <= 0) dw += 1;
    else if (dx >= bitmap.width) [dx, dw] = [dx - 1, dw + 1];
    if (dy + dh <= 0) dh += 1;
    else if (dy >= bitmap.height) [dy, dh] = [dy - 1, dh + 1];
    ctx.drawImage(piece, dx, dy, dw, dh);
  };
  for (const p of outside.filter((q) => q.sw === 1 && q.sh === 1)) drawn(p);
  for (const p of outside.filter((q) => q.sw !== 1 || q.sh !== 1)) drawn(p);
  if (core) ctx.drawImage(image, core.sx * kx, core.sy * ky, core.sw * kx, core.sh * ky, core.dx, core.dy, core.dw, core.dh);
}

/**
 * Pinta um traço (`mode` 'fill': os pontos do Dotted e do Stipple) com o bitmap, com a largura, as pontas e os cantos já no ctx; item ausente, vermelho.
 * `box` = o que o caminho pode pintar, no espaço da forma; null = sem limite (os estilos de marcas aleatórias). Sem suavização e sem giro, o mesmo bloco de
 * pixels do preenchimento (bitmapSampling.ts) como padrão na grade do dispositivo.
 */
export function paintBitmapStroke(ctx: CanvasRenderingContext2D, path: Path2D, fill: BitmapFill, box: Box | null, shape: Shape, mode: 'stroke' | 'fill'): void {
  const bitmap = activeBitmap(fill.mediaId);
  const plan = bitmapFillPlan(fill, bitmap, box ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 });
  if (plan.kind === 'none') return;
  const paint = (style: string | CanvasPattern): void => {
    if (mode === 'fill') {
      ctx.fillStyle = style;
      ctx.fill(path);
    } else {
      ctx.strokeStyle = style;
      ctx.stroke(path);
    }
  };
  ctx.save();
  if (plan.kind === 'missing' || !bitmap) paint(MISSING_BITMAP_FILL_COLOR);
  else if (plan.smooth || !paintSampledStroke(ctx, fill, bitmap, box, shape, paint)) {
    const image = bitmapImage(bitmap, fill.recolor, readsFrequently(ctx));
    if (image) {
      const size = [(image as { width: number }).width / bitmap.width, (image as { height: number }).height / bitmap.height] as const;
      const [kx, ky] = size;
      const m = plan.matrix;
      ctx.imageSmoothingEnabled = plan.smooth;
      if (plan.kind === 'tiled') {
        const pattern = ctx.createPattern(image, 'repeat');
        if (pattern) {
          pattern.setTransform(new DOMMatrix([m.a / kx, m.b / kx, m.c / ky, m.d / ky, m.tx, m.ty]));
          paint(pattern);
        }
      } else if (mode === 'stroke') {
        strokeMasked(ctx, path, (layer) => {
          layer.imageSmoothingEnabled = plan.smooth;
          drawClampedPatches(layer, image, m, plan.patches, bitmap, size);
        });
      } else {
        ctx.clip(path);
        drawClampedPatches(ctx, image, m, plan.patches, bitmap, size);
      }
    }
  }
  ctx.restore();
}

/** O traço com o bloco amostrado do preenchimento de mesma matriz; false = a regra não vale aqui (giro, inclinação, espelho). */
function paintSampledStroke(
  ctx: CanvasRenderingContext2D,
  fill: BitmapFill,
  bitmap: BitmapItem,
  box: Box | null,
  shape: Shape,
  paint: (style: CanvasPattern) => void,
): boolean {
  const space = sampleSpace(ctx);
  if (!space) return false;
  const region = box ? deviceRegion(ctx, space, box) : space.visible;
  const outcome = fillSamplePlan(space.view, placedLevels(shape) ?? [], fill.matrix, [bitmap.width, bitmap.height], fill.clipped ? 'clamped' : 'tiled', region);
  if (outcome.kind === 'unaligned') return false;
  if (outcome.kind === 'empty') return true;
  const rgba = bitmapShownRgba(bitmap, fill.recolor);
  if (!rgba) return true;
  const block = sampledBlock(rgba, outcome.plan, readsFrequently(ctx));
  const pattern = ctx.createPattern(block, 'no-repeat');
  if (!pattern) return true;
  // O bloco vale nos pixels do dispositivo: a matriz do padrão desfaz a do contexto, e o caminho continua no espaço da forma.
  const t = ctx.getTransform();
  pattern.setTransform(new DOMMatrix([1 / t.a, 0, 0, 1 / t.d, (outcome.plan.x.first - space.offset[0] - t.e) / t.a, (outcome.plan.y.first - space.offset[1] - t.f) / t.d]));
  ctx.imageSmoothingEnabled = false;
  paint(pattern);
  return true;
}

/** A região que a caixa pode pintar, em pixels inteiros do dispositivo (nas coordenadas da regra) e dentro da tela. */
function deviceRegion(ctx: CanvasRenderingContext2D, space: SampleSpace, box: Box): DeviceRect {
  const t = ctx.getTransform();
  const [off0, off1] = space.offset;
  const left = Math.max(Math.floor(t.a * box.minX + t.e) + off0, space.visible.x);
  const top = Math.max(Math.floor(t.d * box.minY + t.f) + off1, space.visible.y);
  const right = Math.min(Math.ceil(t.a * box.maxX + t.e) + off0, space.visible.x + space.visible.w);
  const bottom = Math.min(Math.ceil(t.d * box.maxY + t.f) + off1, space.visible.y + space.visible.h);
  return { x: left, y: top, w: right - left, h: bottom - top };
}

// ---- Hachura ----

/** O ladrilho de uma pronta como caminho (as linhas e os pontos), no espaço do ladrilho: uma vez por pronta, o que os ladrilhos à vista somam com a posição de cada um. */
interface PresetPaths {
  readonly lines: Path2D;
  readonly dots: Path2D;
}
const presetPaths = new WeakMap<PresetHatch, PresetPaths>();
function presetPathsOf(preset: PresetHatch): PresetPaths {
  let paths = presetPaths.get(preset);
  if (!paths) {
    const lines = new Path2D();
    for (const [a, b] of preset.lines) {
      lines.moveTo(a[0], a[1]);
      lines.lineTo(b[0], b[1]);
    }
    const dots = new Path2D();
    for (const d of preset.dots) {
      dots.moveTo(d[0] + HATCH_DOT_RADIUS_PX, d[1]);
      dots.arc(d[0], d[1], HATCH_DOT_RADIUS_PX, 0, Math.PI * 2);
    }
    presetPaths.set(preset, (paths = { lines, dots }));
  }
  return paths;
}

/**
 * A área que se pinta de uma região: a caixa dela e o que a tela do contexto mostra (com um pixel de folga); null = nada à vista. Fora do efeito do palco (cull null) a tela é a de exportação
 * ou de miniatura: o que passa dela não conta ladrilho.
 */
function visibleArea(ctx: CanvasRenderingContext2D, box: Box, cull: Cull): Box | null {
  if (cull === 'all') return null;
  let sight = cull;
  if (!sight) {
    const t = ctx.getTransform();
    const view = viewBoxOf({ a: t.a, b: t.b, c: t.c, d: t.d, tx: t.e, ty: t.f }, ctx.canvas.width, ctx.canvas.height);
    const scale = Math.hypot(t.a, t.b);
    sight = view && scale > 0 ? { view, pixel: 1 / scale } : null;
  }
  if (!sight) return box;
  const { view, pixel } = sight;
  const area = { minX: Math.max(box.minX, view.minX - pixel), minY: Math.max(box.minY, view.minY - pixel), maxX: Math.min(box.maxX, view.maxX + pixel), maxY: Math.min(box.maxY, view.maxY + pixel) };
  return area.minX < area.maxX && area.minY < area.maxY ? area : null;
}

/** As linhas e os pontos da pronta nos ladrilhos das colunas `cols` e linhas `rows`, no espaço da matriz da hachura: um traço de HATCH_LINE_PX, ponta reta, e os discos. */
function paintPresetTiles(ctx: CanvasRenderingContext2D, tile: HatchTile & { kind: 'preset' }, cols: readonly [number, number], rows: readonly [number, number]): void {
  const w = tile.period.maxX - tile.period.minX;
  const h = tile.period.maxY - tile.period.minY;
  const { lines, dots } = presetPathsOf(tile.preset);
  const allLines = new Path2D();
  const allDots = new Path2D();
  for (let r = rows[0]; r <= rows[1]; r++) {
    for (let c = cols[0]; c <= cols[1]; c++) {
      const at = new DOMMatrix([1, 0, 0, 1, c * w, r * h]);
      if (tile.preset.lines.length) allLines.addPath(lines, at);
      if (tile.preset.dots.length) allDots.addPath(dots, at);
    }
  }
  ctx.setLineDash([]);
  ctx.lineWidth = HATCH_LINE_PX;
  ctx.lineCap = 'butt';
  ctx.strokeStyle = tile.color;
  ctx.fillStyle = tile.color;
  if (tile.preset.lines.length) ctx.stroke(allLines);
  if (tile.preset.dots.length) ctx.fill(allDots);
}

/** O maior lado, em pixels, da tela de um ladrilho que vira padrão. */
const PATTERN_MAX_SIDE = 2048;
const patternCanvases = new WeakMap<HatchTile, Map<string, ScratchCanvas>>();

/**
 * Acima de HATCH_MAX_TILES o ladrilho é uma tela só, repetida pelo padrão do canvas: nessa conta cada ladrilho tem poucos pixels. A tela é a do período, na escala em que ele cai na tela (o
 * que passa do período não entra); a pronta guarda a dela por tamanho.
 */
function paintHatchPattern(ctx: CanvasRenderingContext2D, matrix: Matrix, tile: HatchTile, path: Path2D, rule: CanvasFillRule): void {
  const w = tile.period.maxX - tile.period.minX;
  const h = tile.period.maxY - tile.period.minY;
  const t = ctx.getTransform();
  const device = Math.sqrt(Math.abs((t.a * t.d - t.b * t.c) * (matrix.a * matrix.d - matrix.b * matrix.c)));
  const k = Math.min(Math.max(device, 1), PATTERN_MAX_SIDE / Math.max(w, h));
  const [tw, th] = [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
  const key = `${tw},${th}`;
  let canvas = tile.kind === 'preset' ? patternCanvases.get(tile)?.get(key) : undefined;
  if (!canvas) {
    canvas = newCanvas(tw, th);
    const c = context2d(canvas);
    const [kx, ky] = [tw / w, th / h];
    c.setTransform(kx, 0, 0, ky, -tile.period.minX * kx, -tile.period.minY * ky);
    if (tile.kind === 'preset') {
      paintPresetTiles(c, tile, [0, 0], [0, 0]);
      let per = patternCanvases.get(tile);
      if (!per) patternCanvases.set(tile, (per = new Map()));
      per.set(key, canvas);
    } else drawShown(c, tile.content, 1 / Math.min(kx, ky));
  }
  const pattern = ctx.createPattern(canvas, 'repeat');
  if (!pattern) return;
  const corner = hatchCornerMatrix(matrix, tile.period);
  pattern.setTransform(new DOMMatrix([corner.a / (tw / w), corner.b / (tw / w), corner.c / (th / h), corner.d / (th / h), corner.tx, corner.ty]));
  ctx.fillStyle = pattern;
  ctx.fill(path, rule);
}

/**
 * A hachura de um grupo de preenchimento, recortada pela região: o ladrilho (pronta ou o quadro 1 do símbolo) repetido pela matriz nos ladrilhos que a vista alcança (hatchFillPlan). As prontas saem num
 * caminho só (traço e discos de uma vez); as de símbolo ladrilho a ladrilho, pelo mesmo desenho do palco. O símbolo que não está na Library é o vermelho do bitmap que falta; o ciclo e o fundo
 * demais não desenham; um ladrilho vazio ou sem área também não. Sem Library aberta (a página do HTML Canvas) a de símbolo não desenha.
 */
function drawHatchFill(ctx: CanvasRenderingContext2D, fill: Fill, path: Path2D, box: Box | null, rule: CanvasFillRule, cull: Cull): void {
  const hatch = fill.hatch!;
  const found = hatchTileFor(hatch, activeHatchLookup());
  if (found === 'missing') {
    if (hatchLibraryOpen()) {
      ctx.fillStyle = MISSING_BITMAP_FILL_COLOR;
      ctx.fill(path, rule);
    }
    return;
  }
  const area = found && box ? visibleArea(ctx, box, cull) : null;
  if (!found || !area) return;
  const tile = shownHatchTile(hatch, found);
  const plan = hatchFillPlan(hatch.matrix, tile, area);
  if (plan.kind === 'none') return;
  const m = hatch.matrix;
  ctx.save();
  ctx.clip(path, rule);
  if (plan.kind === 'pattern') {
    if (tile.kind === 'preset') paintHatchPattern(ctx, m, tile, path, rule);
    else withHatchEntered(hatch.source, () => paintHatchPattern(ctx, m, tile, path, rule));
  } else if (tile.kind === 'preset') {
    ctx.transform(m.a, m.b, m.c, m.d, m.tx, m.ty);
    paintPresetTiles(ctx, tile, plan.cols, plan.rows);
  } else {
    // Um pixel do dispositivo nas unidades do ladrilho: a matriz escala, o zoom já está no contexto.
    const t = ctx.getTransform();
    const pixel = 1 / Math.max(Math.sqrt(Math.abs((t.a * t.d - t.b * t.c) * (m.a * m.d - m.b * m.c))), 1e-9);
    withHatchEntered(hatch.source, () => {
      for (let r = plan.rows[0]; r <= plan.rows[1]; r++) {
        for (let c = plan.cols[0]; c <= plan.cols[1]; c++) {
          const tm = hatchTileMatrix(m, tile.period, c, r);
          ctx.save();
          ctx.transform(tm.a, tm.b, tm.c, tm.d, tm.tx, tm.ty);
          drawShown(ctx, tile.content, pixel);
          ctx.restore();
        }
      }
    });
  }
  ctx.restore();
}

/**
 * A miniatura de uma hachura (a lista do Color e as caixas de cor): o retângulo de `w` por `h` ladrilhado na escala da miniatura (hatchThumbMatrix), que ignora a matriz da hachura.
 * Sem o ladrilho (símbolo que a Library aberta não tem, ou vazio) nada é desenhado.
 */
export function drawHatchThumb(ctx: CanvasRenderingContext2D, fill: Fill, w: number, h: number): void {
  const hatch = fill.hatch;
  const found = hatch && hatchTileFor(hatch, activeHatchLookup());
  if (!hatch || !found || found === 'missing') return;
  const path = new Path2D();
  path.rect(0, 0, w, h);
  drawHatchFill(ctx, { ...fill, hatch: { ...hatch, matrix: hatchThumbMatrix(found.period) } }, path, { minX: 0, minY: 0, maxX: w, maxY: h }, 'nonzero', null);
}

function drawFillsIn(ctx: CanvasRenderingContext2D, shape: Shape, cull: Cull) {
  const items = fillItemsOf(shape);
  items.forEach((item, i) => {
    const { fill } = item;
    if (culled(cull, item.box)) {
      stats.skipped++;
      // O estado que a pintura deixaria: a cor sólida é de graça; o gradiente só se é o último (o próximo grupo põe o dele).
      if (!fill.gradient) ctx.fillStyle = fill.color;
      else if (i === items.length - 1 && item.box) {
        const paint = fillPaintOf(ctx, item);
        if (paint !== null) ctx.fillStyle = paint;
      }
      return;
    }
    if (fill.bitmap) {
      drawBitmapFill(ctx, fill.bitmap, item, shape, fillRuleOf(fill));
      return;
    }
    if (fill.hatch) {
      drawHatchFill(ctx, fill, fillPathOf(item), item.box, fillRuleOf(fill), cull);
      return;
    }
    // Com gradiente, a caixa dos laços decide o intervalo do Overflow; a elipse (radial deformado) é pintada à parte.
    const box = fill.gradient ? item.box : null;
    const paint = box ? fillPaintOf(ctx, item) : fill.color;
    const path = fillPathOf(item);
    if (paint === null) {
      fillEllipse(ctx, path, fill.gradient!, box!, fillRuleOf(fill));
      return;
    }
    ctx.fillStyle = paint;
    // Com o preenchimento sempre à direita, buracos têm orientação oposta e o nonzero os respeita; a forma marcada usa par-ímpar.
    ctx.fill(path, fillRuleOf(fill));
  });
}

/**
 * Um quadro de Shape Tween: cada cor de preenchimento é pintada de uma vez com a regra par-ímpar sobre todos os laços dela (dois contornos
 * que se sobrepõem deixam o meio vazio) e os traços vão por cima.
 */
export function drawTweenFrame(ctx: CanvasRenderingContext2D, frame: TweenFrame, pixel = 1) {
  for (const { fill, loops } of frame.fills) {
    const path = new Path2D();
    loops.forEach((loop) => tracePath(path, loop));
    if (fill.hatch) {
      drawHatchFill(ctx, fill, path, boxOfSegments(loops.flat() as Segment[]), 'evenodd', cullOf(ctx));
      continue;
    }
    const box = fill.gradient ? boxOfSegments(loops.flat() as Segment[]) : null;
    const paint = box ? canvasPaint(ctx, fill, box) : fill.color;
    if (paint === null) {
      fillEllipse(ctx, path, fill.gradient!, box!);
      continue;
    }
    ctx.fillStyle = paint;
    ctx.fill(path, 'evenodd');
  }
  drawStrokes(ctx, frame.strokes, pixel);
}

const outlineShapes = new WeakMap<TweenFrame, Shape>();

/** O quadro de Shape Tween na camada em contorno (e no onion Outlines): cada segmento de laço e de traço, em linhas de 1 pixel de tela. */
export function drawTweenOutline(ctx: CanvasRenderingContext2D, frame: TweenFrame, color: string, pixel: number) {
  let shape = outlineShapes.get(frame);
  if (!shape) {
    const loops = frame.fills.flatMap((f) => f.loops.flatMap((loop) => loop.map((seg) => ({ seg, left: null, right: null, stroke: null }))));
    outlineShapes.set(frame, (shape = { edges: [...loops, ...frame.strokes.edges] }));
  }
  drawOutline(ctx, shape, color, pixel);
}

/** O que `shownFrameAt` devolve, desenhado: o conteúdo do keyframe (desenho solto e elementos) ou o quadro interpolado; `outline` = a cor da linha. */
export function drawShown(ctx: CanvasRenderingContext2D, shown: FrameContent | TweenFrame, pixel: number, outline?: string) {
  if (isTweenFrame(shown)) {
    if (outline) drawTweenOutline(ctx, shown, outline, pixel);
    else drawTweenFrame(ctx, shown, pixel);
  } else if (outline) {
    drawOutline(ctx, shown.shape, outline, pixel);
    drawElementsOutline(ctx, shown.elements, outline, pixel);
  } else {
    drawShape(ctx, shown.shape, pixel);
    drawElements(ctx, shown.elements, pixel);
  }
}

/** As marcas (traços e pontos) de cada cadeia de uma forma que não mudou: o padrão não é refeito a cada quadro. */
const marksCache = new WeakMap<Shape, WeakMap<StrokeChain, StrokeMarks>>();

export function marksOf(shape: Shape, chain: StrokeChain, stroke: Stroke): StrokeMarks {
  let byChain = marksCache.get(shape);
  if (!byChain) marksCache.set(shape, (byChain = new WeakMap()));
  let marks = byChain.get(chain);
  if (!marks) {
    // O padrão é medido nas coordenadas do conteúdo do elemento (grupo ou instância com matriz): a inversa da matriz com que ele foi posto.
    const frame = placedFrame(shape);
    const toLocal = frame ? (invert(frame.matrix) ?? undefined) : undefined;
    byChain.set(chain, (marks = strokeMarks(chain, stroke, toLocal)));
  }
  return marks;
}

const isAxisAligned = (s: Segment) => s.line && (Math.abs(s.a[0] - s.b[0]) < 1e-9 || Math.abs(s.a[1] - s.b[1]) < 1e-9);

/** O ponto com só a coordenada de fora da reta (a perpendicular a ela) encaixada na grade de pixels: o padrão continua onde estava ao longo dela. */
function snapAcross(p: Point, seg: Segment, widthPx: number, pixel: number): Point {
  if (!isAxisAligned(seg)) return p;
  return Math.abs(seg.a[1] - seg.b[1]) < 1e-9 ? [p[0], snapCoord(p[1], widthPx, pixel)] : [snapCoord(p[0], widthPx, pixel), p[1]];
}

/** O Path2D das linhas e o dos pontos de um lote aleatório: só as marcas (a largura muda com o zoom, o caminho não). */
const roughPathCache = new WeakMap<StrokeBatch, { lines: Path2D; discs: Path2D; hasDiscs: boolean; cap: 'round' | 'butt'; join: 'round' | 'miter' }>();

/** Pontos como um círculo de raio r levado pela parte linear da matriz do elemento (elipse num grupo esticado), um por marca. */
export function addDiscs(path: Path2D, discs: RoughMarks['discs'], linear: readonly [number, number, number, number]) {
  const circle = new Path2D();
  circle.arc(0, 0, 1, 0, Math.PI * 2);
  for (const d of discs) path.addPath(circle, new DOMMatrix([linear[0] * d.r, linear[1] * d.r, linear[2] * d.r, linear[3] * d.r, d.center[0], d.center[1]]));
}

/** `paintIt` falso (lote pulado): só põe o estado do contexto que a pintura deixaria (decisão 1). */
function drawRoughBatch(ctx: CanvasRenderingContext2D, shape: Shape, batch: StrokeBatch, pixel: number, paintIt = true) {
  const { stroke, chains } = batch;
  let entry = roughPathCache.get(batch);
  if (!entry) {
    const paint = roughPaint(shape, batch, pixel);
    const lines = new Path2D();
    for (const line of paint.lines) {
      line.points.forEach((p, k) => (k === 0 ? lines.moveTo(p[0], p[1]) : lines.lineTo(p[0], p[1])));
    }
    const discs = new Path2D();
    addDiscs(discs, paint.discs, paint.linear);
    roughPathCache.set(batch, (entry = { lines, discs, hasDiscs: paint.discs.length > 0, cap: paint.cap, join: paint.join }));
  }
  if (!paintIt) {
    if (entry.hasDiscs) {
      if (!stroke.gradient) ctx.fillStyle = stroke.color;
      return;
    }
    ctx.lineCap = entry.cap;
    ctx.lineJoin = entry.join;
    ctx.miterLimit = strokeMiter(stroke);
    ctx.lineWidth = roughLineWidth(stroke, placedFrame(shape), pixel);
    if (!stroke.gradient) ctx.strokeStyle = stroke.color;
    return;
  }
  if (stroke.bitmap) {
    // As marcas aleatórias saem da linha: sem caixa, o ladrilho cobre a tela. O estado que fica é o do lote pulado.
    if (entry.hasDiscs) {
      ctx.fillStyle = stroke.color;
      paintBitmapStroke(ctx, entry.discs, stroke.bitmap, null, shape, 'fill');
      return;
    }
    ctx.lineCap = entry.cap;
    ctx.lineJoin = entry.join;
    ctx.miterLimit = strokeMiter(stroke);
    ctx.lineWidth = roughLineWidth(stroke, placedFrame(shape), pixel);
    ctx.strokeStyle = stroke.color;
    paintBitmapStroke(ctx, entry.lines, stroke.bitmap, null, shape, 'stroke');
    return;
  }
  // O gradiente do traço cobre a caixa do lote com a meia espessura de cada lado (as marcas vão pintadas com ele, nas coordenadas do palco).
  const box = stroke.gradient ? boxOfSegments(chains.flatMap((c) => c.edges.map((e) => e.seg))) : null;
  const grown = box && { minX: box.minX - stroke.thickness / 2, minY: box.minY - stroke.thickness / 2, maxX: box.maxX + stroke.thickness / 2, maxY: box.maxY + stroke.thickness / 2 };
  const paint = grown ? canvasPaint(ctx, strokePaintOf(stroke), grown) : stroke.color;
  if (entry.hasDiscs) {
    if (paint === null) fillEllipse(ctx, entry.discs, stroke.gradient!, grown!);
    else {
      ctx.fillStyle = paint;
      ctx.fill(entry.discs);
    }
    return;
  }
  ctx.lineCap = entry.cap;
  ctx.lineJoin = entry.join;
  ctx.miterLimit = strokeMiter(stroke);
  ctx.lineWidth = roughLineWidth(stroke, placedFrame(shape), pixel);
  if (paint === null) {
    strokeEllipse(ctx, entry.lines, stroke.gradient!, grown!);
    return;
  }
  ctx.strokeStyle = paint;
  ctx.stroke(entry.lines);
}

/** Um lote de traço pronto para pintar: o estado do contexto, a caixa do gradiente e a do pulo, e o caminho (montado na primeira pintura). */
interface StrokeItem {
  readonly batch: StrokeBatch;
  /** Ragged, Stipple e Hatched passam por drawRoughBatch (marcas aleatórias, caixa 'unbounded'). */
  readonly rough: boolean;
  readonly width: number;
  readonly raster: ReturnType<typeof straightRaster>;
  readonly cap: CanvasLineCap;
  readonly join: CanvasLineJoin;
  readonly miter: number;
  readonly lineWidth: number;
  readonly dotted: boolean;
  readonly grown: Box | null;
  readonly box: PaintBox | null;
  /** O caminho do traço; no Dotted, o dos pontos (preenchido). */
  path?: Path2D;
  /** O gradiente do traço criado uma vez (a caixa `grown` não muda); undefined = ainda não criado. */
  paint?: string | CanvasGradient | null;
}
let strokeMemo = pixelMemo<Shape, StrokeItem[]>();

function strokeItem(batch: StrokeBatch, frame: PlacedFrame | undefined, pixel: number): StrokeItem {
  const { stroke, chains } = batch;
  // O Hairline tem sempre 1 pixel de tela; um Solid fino, espessura × zoom, no mínimo 1 pixel.
  const width = isHairline(stroke) ? pixel : Math.max(drawnThickness(stroke, frame), pixel);
  const raster = straightRaster(width / pixel, !!stroke.hinting, !!stroke.pattern);
  const rough = isRoughPattern(stroke.pattern);
  const cap = strokeCap(stroke);
  // O gradiente do traço cobre a caixa do lote com a meia espessura de cada lado.
  const box = stroke.gradient ? boxOfSegments(chains.flatMap((c) => c.edges.map((e) => e.seg))) : null;
  return {
    batch,
    rough,
    width,
    raster,
    cap: stroke.pattern ? (raster.butt ? 'butt' : 'round') : raster.butt && stroke.hinting ? 'butt' : cap === 'none' ? 'butt' : cap === 'square' ? 'square' : 'round',
    join: stroke.pattern ? 'round' : strokeJoin(stroke),
    miter: strokeMiter(stroke),
    lineWidth: stroke.hinting || raster.snap ? raster.widthPx * pixel : width,
    dotted: stroke.pattern?.kind === 'dotted',
    grown: box && { minX: box.minX - stroke.thickness / 2, minY: box.minY - stroke.thickness / 2, maxX: box.maxX + stroke.thickness / 2, maxY: box.maxY + stroke.thickness / 2 },
    box: rough ? 'unbounded' : strokeBatchBox(batch, frame, pixel),
  };
}

function strokeItemsOf(shape: Shape, pixel: number): StrokeItem[] {
  const make = (): StrokeItem[] => {
    const batches = batchesOf(shape);
    const frame = placedFrame(shape);
    return batches.map((batch) => strokeItem(batch, frame, pixel));
  };
  return cacheOn ? strokeMemo.get(shape, pixel, make) : make();
}

/** O Path2D do lote (ou o dos pontos, no Dotted), pelos mesmos passos de sempre com o `pixel`. */
function strokePathOf(shape: Shape, item: StrokeItem, pixel: number): Path2D {
  if (item.path) return item.path;
  const { stroke, chains } = item.batch;
  const frame = placedFrame(shape);
  const { raster, width } = item;
  const path = new Path2D();
  const dots: Point[] = [];
  for (const chain of chains) {
    const { edges, closed } = chain;
    const allStraight = edges.every((e) => e.seg.line);
    if (stroke.pattern) {
      const marks = marksOf(shape, chain, stroke);
      for (const dash of marks.dashes) {
        dash.segs.forEach((seg, k) => {
          const a = raster.snap ? snapAcross(seg.a, seg, raster.widthPx, pixel) : seg.a;
          const b = raster.snap ? snapAcross(seg.b, seg, raster.widthPx, pixel) : seg.b;
          if (k === 0) path.moveTo(a[0], a[1]);
          else path.lineTo(a[0], a[1]);
          if (seg.line) path.lineTo(b[0], b[1]);
          else path.quadraticCurveTo(seg.c[0], seg.c[1], b[0], b[1]);
        });
      }
      for (const dot of marks.dots) dots.push(dot.center);
      continue;
    }
    // O original alinha traços retos com a grade de pixels. Retas horizontais e verticais de 1 a 3 pixels de tela (ou com Hinting) ficam
    // exatamente na grade (snapCoord); as outras de largura ímpar levam meio pixel para a direita e para baixo, e as de largura par
    // nenhum. Só caminhos todos retos são encaixados, para não quebrar a continuidade entre retas e curvas.
    const snap = raster.snap && edges.every((e) => isAxisAligned(e.seg));
    const odd = Math.max(1, Math.round(width / pixel)) % 2 === 1;
    const half = !snap && odd && allStraight ? pixel / 2 : 0;
    const at = (q: Point): Point => (snap ? [snapCoord(q[0], raster.widthPx, pixel), snapCoord(q[1], raster.widthPx, pixel)] : [q[0] + half, q[1] + half]);
    const first = at(edges[0]!.seg.a);
    path.moveTo(first[0], first[1]);
    for (const { seg } of edges) {
      if (seg.line) {
        const b = at(seg.b);
        path.lineTo(b[0], b[1]);
      } else path.quadraticCurveTo(seg.c[0], seg.c[1], seg.b[0], seg.b[1]);
    }
    if (closed) path.closePath();
  }
  let made = path;
  if (item.dotted) {
    // Um ponto é um círculo de diâmetro = espessura, levado pela parte linear da matriz do elemento (elipse num grupo esticado), sem mínimo de pixel.
    const circle = new Path2D();
    circle.arc(0, 0, drawnThickness(stroke, frame) / 2, 0, Math.PI * 2);
    const m = frame?.matrix;
    made = new Path2D();
    for (const c of dots) made.addPath(circle, new DOMMatrix([m?.a ?? 1, m?.b ?? 0, m?.c ?? 0, m?.d ?? 1, c[0], c[1]]));
  }
  stats.strokePathsBuilt++;
  item.path = made;
  return made;
}

function strokePaintCached(ctx: CanvasRenderingContext2D, item: StrokeItem): string | CanvasGradient | null {
  if (item.paint === undefined) item.paint = canvasPaint(ctx, strokePaintOf(item.batch.stroke), item.grown!);
  return item.paint;
}

/** Traços por cima dos preenchimentos, como no original. */
export function drawStrokes(ctx: CanvasRenderingContext2D, shape: Shape, pixel = 1) {
  drawStrokesIn(ctx, shape, pixel, cullOf(ctx));
}

function drawStrokesIn(ctx: CanvasRenderingContext2D, shape: Shape, pixel: number, cull: Cull) {
  const items = strokeItemsOf(shape, pixel);
  // Um estilo de traço é pintado de uma vez só (um ctx.stroke por lote): com alfa, cantos e cruzamentos do mesmo traço não escurecem.
  items.forEach((item, i) => {
    const { stroke } = item.batch;
    const skip = culled(cull, item.box);
    if (skip) stats.skipped++;
    // Ragged, Stipple e Hatched são desenhados pelas marcas de roughStroke (um ctx.stroke ou um ctx.fill por lote).
    if (item.rough) {
      drawRoughBatch(ctx, shape, item.batch, pixel, !skip);
      return;
    }
    // O estado do contexto fica posto também no lote pulado: quem desenha depois (um destaque, a cruz do registro) herda lineCap e lineJoin.
    ctx.lineCap = item.cap;
    ctx.lineJoin = item.join;
    ctx.miterLimit = item.miter;
    ctx.lineWidth = item.lineWidth;
    if (skip) {
      if (!stroke.gradient) {
        if (item.dotted) ctx.fillStyle = stroke.color;
        else ctx.strokeStyle = stroke.color;
      } else if (i === items.length - 1 && item.grown) {
        const paint = strokePaintCached(ctx, item);
        if (paint !== null) {
          if (item.dotted) ctx.fillStyle = paint;
          else ctx.strokeStyle = paint;
        }
      }
      return;
    }
    const path = strokePathOf(shape, item, pixel);
    if (stroke.bitmap) {
      if (item.dotted) ctx.fillStyle = stroke.color;
      else ctx.strokeStyle = stroke.color;
      paintBitmapStroke(ctx, path, stroke.bitmap, item.box === 'unbounded' ? null : item.box, shape, item.dotted ? 'fill' : 'stroke');
      return;
    }
    const paint = item.grown ? strokePaintCached(ctx, item) : stroke.color;
    if (item.dotted) {
      if (paint === null) fillEllipse(ctx, path, stroke.gradient!, item.grown!);
      else {
        ctx.fillStyle = paint;
        ctx.fill(path);
      }
      return;
    }
    if (paint === null) {
      strokeEllipse(ctx, path, stroke.gradient!, item.grown!);
      return;
    }
    ctx.strokeStyle = paint;
    ctx.stroke(path);
  });
}

/**
 * Grupos por cima do desenho solto: a forma de cada um e, em cima dela, os grupos de dentro, de baixo para cima (recursivo).
 * Desenha o conteúdo posto (a matriz do elemento já aplicada): o traço sai com a espessura gravada, sem escalar.
 */
export function drawElements(ctx: CanvasRenderingContext2D, elements: readonly GroupElement[], pixel = 1, insideLayer = false) {
  drawElementsIn(ctx, elements, pixel, insideLayer, cullOf(ctx));
}

function drawElementsIn(ctx: CanvasRenderingContext2D, elements: readonly GroupElement[], pixel: number, insideLayer: boolean, cull: Cull) {
  // O Color Effect das instâncias entra aqui, num ponto só (palco, onion, Library, esmaecido e compare); os recoloridos já não têm efeito.
  // O quadro mostrado de uma instância sem nada a mostrar (Looping) não desenha nem o circulinho; a marca se perde no efeito de cor, por isso sai antes.
  // O botão invisível aparece mesmo com o quadro mostrado vazio (a marca de Looping não o tira).
  const visible = elements.some(isLoopBlank) ? elements.filter((e) => !isLoopBlank(e) || (hitAreasDraw && e.hitOnly !== undefined)) : elements;
  // Num documento de telas o buffer do filtro (ou do Cache as bitmap) anda até o pixel inteiro, e os bitmaps de dentro são amostrados a partir daí: o buffer vem nos níveis do
  // core (placedLevels), então o desenho não desloca nada. O vetor, o recorte e a sombra ficam onde estavam: o conteúdo vetorial de um Movie Clip com filtro numa tela cai na
  // posição exata, como sem filtro.
  for (const element of applyColorEffects(visible)) drawElementIn(ctx, element, pixel, insideLayer, cull);
}

function drawElementIn(ctx: CanvasRenderingContext2D, element: GroupElement, pixel: number, insideLayer: boolean, cull: Cull) {
  // O elemento inteiro fora da vista. Texto, bitmap, instância em raster e instância vazia fecham o desenho com save/restore, então nem são
  // percorridos; grupo, Drawing Object e instância em vetor são percorridos com tudo pulado (o estado do contexto continua sendo posto).
  const out = cull === 'all' || (cull !== null && canSkipElement(element, cull.view, cull.pixel, textLayoutOf));
  if (out && cull !== 'all') stats.skipped++;
  const inner: Cull = out ? 'all' : cull;
  // O botão invisível (só o Hit desenha) aparece no palco como o Hit em ciano translúcido, no lugar do circulinho.
  if (hitAreasDraw && element.hitOnly && isEmptyInstance(element)) {
    if (!out) drawHitArea(ctx, element, pixel, inner);
    return;
  }
  // A instância de um símbolo vazio é só um circulinho no registro.
  if (isEmptyInstance(element)) {
    if (!out) drawEmptyInstance(ctx, instanceRegistration(element), pixel);
    return;
  }
  // O vídeo embutido mostra o quadro decodificado; enquanto não há nenhum, o palco (autoria) mostra a caixa e a exportação não desenha nada.
  if (element.video) {
    if (!out && !drawVideoElement(ctx, element) && authoringDraw) drawVideoBox(ctx, element, pixel);
    return;
  }
  // O bitmap é desenhado pela matriz do elemento (a mídia nunca é refeita).
  if (element.bitmap) {
    if (!out) drawBitmapElement(ctx, element);
    return;
  }
  // O campo de texto é desenhado pelo rasterizador do core (as letras e a caixa), na matriz do elemento.
  if (element.text) {
    if (out) return;
    // O campo com filtro ligado passa pelo raster dos filtros, como a instância (sem Blending: o texto não tem).
    const textPlan = rasterOf(element, insideLayer);
    if (textPlan && textPlan !== 'skip') drawRasterElement(ctx, element, textPlan, pixel, insideLayer);
    else drawTextElement(ctx, element);
    return;
  }
  // Filtros e Blending trabalham em pixels: a instância vai para o raster (o ponto único: palco, onion, Library, esmaecido, compare).
  const plan = rasterOf(element, insideLayer);
  if (plan === 'skip') return;
  if (plan) {
    if (!out) drawRasterElement(ctx, element, plan, pixel, insideLayer);
    return;
  }
  const g = placedElement(element);
  // A Mask de dentro de uma instância corta as mascaradas (o grupo `masking` que o conteúdo da instância traz); fora da vista não desenha nada.
  if (g.masking) {
    if (!out) {
      const insideMask = childInsideLayer(element, insideLayer);
      paintMaskedGroup(ctx, g, (target) => {
        drawShapeIn(target, g.shape, pixel, inner);
        drawElementsIn(target, g.elements.slice(0, -1), pixel, insideMask, inner);
      });
    }
    return;
  }
  drawShapeIn(ctx, g.shape, pixel, inner);
  drawElementsIn(ctx, g.elements, pixel, childInsideLayer(element, insideLayer), inner);
}

/**
 * Um bitmap no palco: a imagem inteira levada pela matriz do elemento; Allow smoothing desligado (o que a importação deixa) = os pixels escolhidos pela regra do original
 * (bitmapSampling.ts: grade de 1/4 de pixel por nível, passo em 16.16), ligado = interpolado. Giro, inclinação ou espelho na cadeia ficam no vizinho mais próximo do canvas.
 * Enquanto a mídia decodifica não desenha nada (bitmapCache pede o redesenho).
 */
export function drawBitmapElement(ctx: CanvasRenderingContext2D, element: GroupElement): void {
  const ref = element.bitmap;
  const item = ref && activeBitmap(ref.mediaId);
  if (item && ref && !item.smoothing && drawSampledBitmap(ctx, element, item, ref)) return;
  const image = item && ref ? bitmapImage(item, ref.recolor, readsFrequently(ctx)) : null;
  if (!item || !image) return;
  const m = element.matrix ?? { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
  ctx.save();
  ctx.transform(m.a, m.b, m.c, m.d, m.tx, m.ty);
  ctx.imageSmoothingEnabled = !!item.smoothing;
  // O tamanho do item (a tela de um bitmap enorme é reduzida num eixo, bitmapCache).
  ctx.drawImage(image, 0, 0, item.width, item.height);
  ctx.restore();
}

// ---- Amostragem do bitmap sem suavização ----

/**
 * A vista do palco (a escala do original no palco: twip para pixel em 16.16) em vez da exata das exportações; `offset` é o deslocamento inteiro entre a tela e a grade da regra
 * (o compare põe o canto do palco do original na área de desenho). Sem ela vale a vista da exportação, com a escala exata do contexto.
 */
let stageSampling: { readonly offset: readonly [number, number] } | null = null;
const NO_OFFSET: readonly [number, number] = [0, 0];

/** O desenho do palco: bitmaps sem suavização amostrados pela vista do palco. Devolve o que desfaz; aninha como beginTextAuthoring. */
export function beginStageSampling(offset: readonly [number, number] = NO_OFFSET): () => void {
  const before = stageSampling;
  stageSampling = { offset };
  return () => {
    stageSampling = before;
  };
}
export function withStageSampling<T>(draw: () => T, offset?: readonly [number, number]): T {
  const end = beginStageSampling(offset);
  try {
    return draw();
  } finally {
    end();
  }
}

/**
 * O documento de telas: a tela atual no palco (e a exportação dela) segue outra conta de posição (bitmapSampling.ts, `SampleView.screens`): as translações das telas da raiz até a
 * atual e a escala exata da vista. O buffer do filtro (e o do Cache as bitmap) vai ao pixel inteiro mais próximo no palco; na imagem exportada (`ScreenChain.exported`) fica na posição
 * exata e o bitmap sai misturado com o pixel vizinho, 1 nível mais escuro (a mistura vem no plano e sai em sampleBitmap: o desenho não mistura nada). null = documento comum, a regra de sempre.
 */
let screenSampling: ScreenChain | null = null;

/** O desenho da tela atual de um documento de telas (`null` desliga, para o fundo esmaecido das outras telas). Devolve o que desfaz; aninha como beginStageSampling. */
export function beginScreenSampling(chain: ScreenChain | null): () => void {
  const before = screenSampling;
  screenSampling = chain;
  return () => {
    screenSampling = before;
  };
}
export function withScreenSampling<T>(chain: ScreenChain | null, draw: () => T): T {
  const end = beginScreenSampling(chain);
  try {
    return draw();
  } finally {
    end();
  }
}

/**
 * O desenho numa tela à parte cujo canto (0, 0) é o pixel (dx, dy) da tela de verdade (o raster dos filtros). A regra do original conta por pixel do dispositivo e o resíduo do
 * passo em 16.16 depende de onde o pixel cai, então a conta corre nas coordenadas da tela de verdade (com a soma dos deslocamentos de fora, se a instância está dentro de outra
 * em raster) e não nas da tela à parte, cujo canto muda com a caixa e a margem do filtro. Devolve o que desfaz; aninha como beginStageSampling.
 */
let rasterShift: readonly [number, number] = NO_OFFSET;
export function beginRasterShift(dx: number, dy: number): () => void {
  const before = rasterShift;
  rasterShift = [before[0] + dx, before[1] + dy];
  return () => {
    rasterShift = before;
  };
}
export function withRasterShift<T>(dx: number, dy: number, draw: () => T): T {
  const end = beginRasterShift(dx, dy);
  try {
    return draw();
  } finally {
    end();
  }
}

/**
 * O que muda o desenho dos bitmaps além da transformação: a chave do raster de uma instância com filtro leva isto, para a tela guardada não valer em outra conta. Os buffers
 * (e os níveis deles) são fixos por elemento, então só as telas, se a conta é a da imagem exportada (o raster do palco não vale nela) e o deslocamento da tela à parte entram.
 */
export function samplingKey(): string {
  const screens = screenSampling ? `|t${screenSampling.x.join(',')};${screenSampling.y.join(',')}${screenSampling.exported ? '|e' : ''}` : '';
  return rasterShift[0] !== 0 || rasterShift[1] !== 0 ? `${screens}|s${rasterShift[0]},${rasterShift[1]}` : screens;
}

interface SampleSpace {
  readonly view: SampleView2;
  /** A tela inteira, nas coordenadas da regra. */
  readonly visible: DeviceRect;
  readonly offset: readonly [number, number];
}
/** A vista do contexto agora; null com giro, inclinação, espelho ou escala nula (o desenho de antes). */
function sampleSpace(ctx: CanvasRenderingContext2D): SampleSpace | null {
  const t = ctx.getTransform();
  if (t.b !== 0 || t.c !== 0 || !(t.a > 0) || !(t.d > 0)) return null;
  const base = stageSampling?.offset ?? NO_OFFSET;
  const offset: readonly [number, number] = rasterShift === NO_OFFSET ? base : [base[0] + rasterShift[0], base[1] + rasterShift[1]];
  // Num documento de telas a escala é a exata do contexto, sem os 61 ppm da vista do palco comum, e o contexto traz as telas somadas na origem; a vista leva também se é a da imagem exportada.
  const axis = (device: number, origin: number, name: 'x' | 'y'): SampleView =>
    screenSampling ? screenSampleView(screenSampling, name, device, origin) : { scale: stageSampling ? stageSampleScale(device) : device, origin };
  return {
    view: { x: axis(t.a, t.e + offset[0], 'x'), y: axis(t.d, t.f + offset[1], 'y') },
    visible: { x: offset[0], y: offset[1], w: ctx.canvas.width, h: ctx.canvas.height },
    offset,
  };
}

/** Os blocos amostrados por imagem; poucos por imagem (rolar e dar zoom acumulariam telas do tamanho da vista), o mais antigo sai. */
const sampledBlocks = new WeakMap<RgbaImage, Map<string, ScratchCanvas>>();
const MAX_BLOCKS_PER_IMAGE = 4;
function sampledBlock(rgba: RgbaImage, plan: BitmapSamplePlan, frequent: boolean): ScratchCanvas {
  const key = frequent ? `${plan.key}|m` : plan.key;
  let per = sampledBlocks.get(rgba);
  if (!per) sampledBlocks.set(rgba, (per = new Map()));
  let canvas = per.get(key);
  if (!canvas) {
    const block = sampleBitmap(rgba, plan);
    canvas = newCanvas(block.width, block.height);
    context2d(canvas, frequent ? { willReadFrequently: true } : undefined).putImageData(new ImageData(new Uint8ClampedArray(block.data), block.width, block.height), 0, 0);
    per.set(key, canvas);
    if (per.size > MAX_BLOCKS_PER_IMAGE) per.delete(per.keys().next().value!);
  }
  return canvas;
}

/** O bloco nos pixels do dispositivo, sem a matriz do contexto (o recorte já posto continua valendo). */
function putSampled(ctx: CanvasRenderingContext2D, rgba: RgbaImage, plan: BitmapSamplePlan, offset: readonly [number, number]): void {
  const block = sampledBlock(rgba, plan, readsFrequently(ctx));
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(block, plan.x.first - offset[0], plan.y.first - offset[1]);
}

/** Desenha o bitmap pela regra do original. false = a regra não vale aqui (giro, inclinação, espelho): quem chama usa o desenho de antes. */
function drawSampledBitmap(ctx: CanvasRenderingContext2D, element: GroupElement, item: BitmapItem, ref: BitmapRef): boolean {
  const space = sampleSpace(ctx);
  if (!space) return false;
  const levels = placedLevels(element) ?? [{ matrix: element.matrix ?? IDENTITY, snap: true }];
  const outcome: SampleOutcome = bitmapSamplePlan(space.view, levels, [item.width, item.height], space.visible);
  if (outcome.kind === 'unaligned') return false;
  if (outcome.kind === 'empty') return true;
  const rgba = bitmapShownRgba(item, ref.recolor);
  if (!rgba) return true;
  ctx.save();
  putSampled(ctx, rgba, outcome.plan, space.offset);
  ctx.restore();
  return true;
}

/** O preenchimento de bitmap pela regra do original, recortado pelo caminho. false = o desenho de antes (a regra não vale aqui). */
function drawSampledFill(ctx: CanvasRenderingContext2D, fill: BitmapFill, bitmap: BitmapItem, item: FillItem, shape: Shape, path: Path2D, rule: CanvasFillRule): boolean {
  const space = sampleSpace(ctx);
  const box = item.box;
  if (!space || !box) return false;
  const region = deviceRegion(ctx, space, box);
  const outcome = fillSamplePlan(space.view, placedLevels(shape) ?? [], fill.matrix, [bitmap.width, bitmap.height], fill.clipped ? 'clamped' : 'tiled', region);
  if (outcome.kind === 'unaligned') return false;
  if (outcome.kind === 'empty') return true;
  const rgba = bitmapShownRgba(bitmap, fill.recolor);
  if (!rgba) return true;
  ctx.save();
  ctx.clip(path, rule);
  putSampled(ctx, rgba, outcome.plan, space.offset);
  ctx.restore();
  return true;
}

/**
 * O desenho do palco (e do compare) mostra o que é só de autoria, como o pontilhado da caixa do Dynamic e do Input; Export Image, GIF, vídeo,
 * Library e o raster dos filtros não. O ponto único, em vez de um parâmetro por função: quem desenha para o palco embrulha o desenho aqui.
 */
let authoringDraw = false;
/** A fase do pontilhado (r-dots): o padrão fica preso ao pixel (0, 0) do canvas do palco, que não se move com a janela; o compare passa a de cada captura. */
let authoringPhase: DotPhase = [0, 0];
/** Um canvas de fora do palco (máscara, filtros) não coincide com a grade da tela: a fase [0, 0] só vale no canvas do palco. */
export function withTextAuthoring<T>(draw: () => T, phase: DotPhase = [0, 0], hitAreas = false): T {
  const end = beginTextAuthoring(phase, hitAreas);
  try {
    return draw();
  } finally {
    end();
  }
}
/** O mesmo em duas chamadas, para um desenho longo que não cabe numa função (o efeito do palco): devolve o que desfaz. */
export function beginTextAuthoring(phase: DotPhase = [0, 0], hitAreas = true): () => void {
  const before = authoringDraw;
  const beforePhase = authoringPhase;
  const beforeHits = hitAreasDraw;
  authoringDraw = true;
  authoringPhase = phase;
  hitAreasDraw = hitAreas;
  return () => {
    authoringDraw = before;
    authoringPhase = beforePhase;
    hitAreasDraw = beforeHits;
  };
}

/** O Hit dos botões invisíveis em ciano translúcido é do palco; o compare dos PNG exportados (sem ele) o desliga. */
let hitAreasDraw = false;
const HIT_COLOR = '#00ffff80'; // doc-color
const hitTinted = new WeakMap<object, { shape: Shape; elements: readonly GroupElement[] }>();
const tintedGroup = (g: GroupElement): GroupElement => ({ ...g, shape: recolorShape(g.shape, () => HIT_COLOR), elements: g.elements.map(tintedGroup) });
function drawHitArea(ctx: CanvasRenderingContext2D, element: GroupElement, pixel: number, cull: Cull): void {
  const hit = element.hitOnly!;
  let tinted = hitTinted.get(hit);
  if (!tinted) hitTinted.set(hit, (tinted = { shape: recolorShape(hit.shape, () => HIT_COLOR), elements: hit.elements.map(tintedGroup) }));
  const m = element.matrix ?? { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
  ctx.save();
  ctx.transform(m.a, m.b, m.c, m.d, m.tx, m.ty);
  drawShapeIn(ctx, tinted.shape, pixel, cull);
  drawElementsIn(ctx, tinted.elements, pixel, false, cull);
  ctx.restore();
}

/**
 * As exportações (Export Image, GIF e vídeo) desenham o texto como o palco, mas o campo é composto pelo core (compositeText) sobre os pixels do canvas
 * (getImageData/putImageData da caixa do raster) em vez do multiply + lighter, que pintam a caixa branca sobre fundo transparente; o core trata o alfa. Sem pontilhado.
 */
let exactText = false;
export function withExactText<T>(draw: () => T): T {
  const before = exactText;
  exactText = true;
  try {
    return draw();
  } finally {
    exactText = before;
  }
}

/** O raster do campo composto sobre os pixels do canvas (a transformação do contexto já é a identidade). */
function compositeRaster(ctx: CanvasRenderingContext2D, raster: TextRaster): void {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  const x0 = Math.max(0, raster.x);
  const y0 = Math.max(0, raster.y);
  const x1 = Math.min(w, raster.x + raster.width);
  const y1 = Math.min(h, raster.y + raster.height);
  if (x1 <= x0 || y1 <= y0) return;
  const got = ctx.getImageData(x0, y0, x1 - x0, y1 - y0);
  const under = { width: got.width, height: got.height, data: new Uint8Array(got.data.buffer, got.data.byteOffset, got.data.byteLength) };
  const done = compositeText(under, { ...raster, x: raster.x - x0, y: raster.y - y0 });
  ctx.putImageData(new ImageData(new Uint8ClampedArray(done.data), done.width, done.height), x0, y0);
}

const textCanvases = new WeakMap<TextRaster, { cover: ScratchCanvas; ink: ScratchCanvas }>();

/** As duas telas de um raster: 255 − cobertura (para o multiply) e a tinta (para o lighter), as dos três canais. */
function textImages(raster: TextRaster): { cover: ScratchCanvas; ink: ScratchCanvas } {
  const base = rasterBaseOf(raster);
  let hit = textCanvases.get(base);
  if (hit) return hit;
  const make = (pick: (i: number) => number) => {
    const canvas = newCanvas(raster.width, raster.height);
    const image = new ImageData(raster.width, raster.height);
    for (let i = 0; i < raster.width * raster.height; i++) {
      for (let c = 0; c < 3; c++) image.data[i * 4 + c] = pick(i * 3 + c);
      image.data[i * 4 + 3] = 255;
    }
    context2d(canvas).putImageData(image, 0, 0);
    return canvas;
  };
  hit = { cover: make((i) => 255 - raster.coverage[i]!), ink: make((i) => raster.ink[i]!) };
  textCanvases.set(base, hit);
  return hit;
}

/**
 * Um campo de texto no palco: o raster do core (cinza e Bitmap por cobertura igual nos três canais; subpixel por canal) em duas passadas, `multiply` com
 * 1 − cobertura e `lighter` com a tinta (dst × (1 − cobertura) + tinta), e a caixa do Dynamic e do Input em pixels de tela (borda sempre; pontilhado só na autoria).
 * Desenha em pixels de tela (a transformação do contexto vira a matriz do raster). Sobre fundo transparente (raster de filtros) o multiply deixa um fundo claro:
 * o texto dentro de uma instância com filtro não foi conferido.
 */
export function drawTextElement(ctx: CanvasRenderingContext2D, element: GroupElement, authoring = authoringDraw): void {
  const t = ctx.getTransform();
  const stage: Matrix = { a: t.a, b: t.b, c: t.c, d: t.d, tx: t.e, ty: t.f };
  const device = compose(stage, element.matrix ?? IDENTITY);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const frame = textFrame(element, stage);
  if (frame && (frame.kind === 'border' || (authoring && !exactText))) {
    const { fill, black } = framePixels(frame, authoringPhase);
    if (fill) {
      ctx.fillStyle = '#ffffff'; // doc-color: marca do original, igual em qualquer tema
      ctx.fillRect(fill[0], fill[1], fill[2] - fill[0] + 1, fill[3] - fill[1] + 1);
    }
    ctx.fillStyle = '#000000'; // doc-color: marca do original, igual em qualquer tema
    for (const [x, y] of black) ctx.fillRect(x, y, 1, 1);
  }
  const raster = textRasterOf(element, device, Math.hypot(t.a, t.b));
  if (raster && raster.width > 0 && exactText) compositeRaster(ctx, raster);
  else if (raster && raster.width > 0) {
    const { cover, ink } = textImages(raster);
    ctx.imageSmoothingEnabled = false;
    ctx.globalCompositeOperation = 'multiply';
    ctx.drawImage(cover, raster.x, raster.y);
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(ink, raster.x, raster.y);
  }
  ctx.restore();
}

const alphaCanvases = new WeakMap<TextRaster, ScratchCanvas>();

/**
 * O campo sobre fundo transparente (o raster dos filtros): alfa = a média da cobertura dos três canais e a cor = a tinta dividida por ela (o raster do
 * core guarda tinta já multiplicada pela cobertura). Sem a caixa do Dynamic e do Input (a autoria não passa pelos filtros).
 */
export function drawTextAlpha(ctx: CanvasRenderingContext2D, element: GroupElement): void {
  const t = ctx.getTransform();
  const stage: Matrix = { a: t.a, b: t.b, c: t.c, d: t.d, tx: t.e, ty: t.f };
  const device = compose(stage, element.matrix ?? IDENTITY);
  const raster = textRasterOf(element, device, Math.hypot(t.a, t.b));
  if (!raster || raster.width <= 0) return;
  const base = rasterBaseOf(raster);
  let canvas = alphaCanvases.get(base);
  if (!canvas) {
    canvas = newCanvas(raster.width, raster.height);
    const image = new ImageData(raster.width, raster.height);
    for (let i = 0; i < raster.width * raster.height; i++) {
      const alpha = (raster.coverage[i * 3]! + raster.coverage[i * 3 + 1]! + raster.coverage[i * 3 + 2]!) / 765;
      for (let c = 0; c < 3; c++) image.data[i * 4 + c] = alpha > 0 ? Math.min(255, Math.round(raster.ink[i * 3 + c]! / alpha)) : 0;
      image.data[i * 4 + 3] = Math.round(alpha * 255);
    }
    context2d(canvas).putImageData(image, 0, 0);
    alphaCanvases.set(base, canvas);
  }
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(canvas, raster.x, raster.y);
  ctx.restore();
}

// ---- Vídeo embutido ----

/** A mídia do documento desenhado (de onde vêm as streams); o desenho só tem o id. */
let videoMedia: readonly MediaItem[] | undefined;

/** O desenho de um documento com vídeo embrulha aqui (como beginHatchLibrary). Devolve o que desfaz; aninha. */
export function beginVideoMedia(media: readonly MediaItem[] | undefined): () => void {
  const before = videoMedia;
  videoMedia = media;
  return () => {
    videoMedia = before;
  };
}
export function withVideoMedia<T>(media: readonly MediaItem[] | undefined, draw: () => T): T {
  const end = beginVideoMedia(media);
  try {
    return draw();
  } finally {
    end();
  }
}

/** A opacidade própria do vídeo (onion: a do quadro mais perto do cursor), no lugar da do resto do desenho. */
let videoAlpha: number | null = null;
export function withVideoAlpha<T>(alpha: number, draw: () => T): T {
  const before = videoAlpha;
  videoAlpha = alpha;
  try {
    return draw();
  } finally {
    videoAlpha = before;
  }
}

/** A última imagem recolorida de cada item (o efeito de cor e o esmaecido passam pelos pixels do quadro). */
const recoloredVideos = new WeakMap<MediaItem, { readonly from: CanvasImageSource; readonly key: string; readonly canvas: ScratchCanvas }>();

function recoloredVideo(item: MediaItem, picture: VideoPicture, recolor: BitmapRecolor): ScratchCanvas {
  const key = `${recolor.transform ? `${recolor.transform.mult.join(',')};${recolor.transform.add.join(',')}` : ''}|${recolor.faded ? 'f' : ''}`;
  const hit = recoloredVideos.get(item);
  if (hit && hit.from === picture.image && hit.key === key) return hit.canvas;
  const [w, h] = [picture.width + 2, picture.height + 2];
  const read = context2d(newCanvas(w, h), { willReadFrequently: true });
  read.drawImage(picture.image, 0, 0);
  const pixels = read.getImageData(0, 0, w, h);
  const out = recolorPixels({ width: w, height: h, data: new Uint8Array(pixels.data.buffer) }, recolor);
  // Sem willReadFrequently: uma origem assim estraga as reduções do desenho.
  const canvas = newCanvas(w, h);
  context2d(canvas).putImageData(new ImageData(new Uint8ClampedArray(out.data), w, h), 0, 0);
  recoloredVideos.set(item, { from: picture.image, key, canvas });
  return canvas;
}

/** Só o alfa muda (Alpha): basta a transparência do desenho. */
const onlyAlpha = (recolor: BitmapRecolor): boolean => {
  const t = recolor.transform;
  return !recolor.faded && !!t && t.add.every((v) => v === 0) && t.mult[0] === 256 && t.mult[1] === 256 && t.mult[2] === 256;
};

/**
 * O quadro do vídeo levado pela matriz do elemento, como o original: bilinear, com a posição em floor(4·t) / 4 de pixel e a borda pela cobertura.
 * A imagem guardada leva 1 pixel de borda repetida, e um padrão sem repetição a amostra (o drawImage erra a borda). false = sem imagem.
 */
export function drawVideoElement(ctx: CanvasRenderingContext2D, element: GroupElement): boolean {
  const ref = element.video;
  if (!ref || !videoMedia) return false;
  const item = videoItemOf(videoMedia, ref.mediaId);
  const frame = item ? shownVideoFrame(item.stream, ref.at ?? 0) : null;
  if (!item || frame === null) return false;
  const picture = videoImage(videoMedia, { mediaId: ref.mediaId, frame });
  if (!picture) return false;
  const recolor = ref.recolor && (ref.recolor.transform || ref.recolor.faded) ? ref.recolor : undefined;
  const alphaOnly = recolor && onlyAlpha(recolor);
  const image = recolor && !alphaOnly ? recoloredVideo(item, picture, recolor) : picture.image;
  const m = element.matrix ?? { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
  ctx.save();
  ctx.transform(m.a, m.b, m.c, m.d, m.tx, m.ty);
  const t = ctx.getTransform();
  ctx.setTransform(t.a, t.b, t.c, t.d, Math.floor(t.e * 4 + 1e-6) / 4, Math.floor(t.f * 4 + 1e-6) / 4);
  if (videoAlpha !== null) ctx.globalAlpha = videoAlpha;
  if (alphaOnly) ctx.globalAlpha *= Math.max(0, Math.min(1, recolor.transform!.mult[3] / 256));
  ctx.imageSmoothingEnabled = true;
  const pattern = ctx.createPattern(image, 'no-repeat');
  if (pattern) {
    pattern.setTransform({ a: 1, b: 0, c: 0, d: 1, e: -1, f: -1 });
    ctx.scale(ref.width / picture.width, ref.height / picture.height);
    ctx.fillStyle = pattern;
    ctx.fillRect(0, 0, picture.width, picture.height);
  }
  ctx.restore();
  return true;
}

/** O miolo e a borda da caixa de um vídeo embutido (enquanto não há imagem). */
const VIDEO_BOX_FILL = '#3c3c3c'; // doc-color
const VIDEO_BOX_LINE = '#000000'; // doc-color

/** A caixa do vídeo: o quadrilátero levado pela matriz, preenchido, com a borda de 1 pixel de tela em qualquer zoom. */
export function drawVideoBox(ctx: CanvasRenderingContext2D, element: GroupElement, pixel: number): void {
  const quad = videoQuad(element);
  if (!quad) return;
  ctx.save();
  ctx.beginPath();
  quad.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.closePath();
  ctx.fillStyle = VIDEO_BOX_FILL;
  ctx.fill();
  ctx.restore();
  strokeQuad(ctx, quad, VIDEO_BOX_LINE, pixel);
}

/** O quadrilátero de um bitmap em 1 pixel de tela na cor dada (camada em contorno e destaque da seleção). */
export function strokeQuad(ctx: CanvasRenderingContext2D, quad: readonly Point[], color: string, pixel: number): void {
  const half = pixel / 2;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = pixel;
  ctx.beginPath();
  quad.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x + half, y + half) : ctx.lineTo(x + half, y + half)));
  ctx.closePath();
  ctx.stroke();
  ctx.restore();
}

/** O circulinho de uma instância de símbolo vazio: tamanho fixo de tela, no registro. */
export function drawEmptyInstance(ctx: CanvasRenderingContext2D, at: Point, pixel: number): void {
  ctx.save();
  ctx.strokeStyle = '#000000'; // doc-color: marca do original, igual em qualquer tema
  ctx.lineWidth = pixel;
  ctx.beginPath();
  ctx.arc(at[0] + pixel / 2, at[1] + pixel / 2, 4 * pixel, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

/**
 * Camada em contorno: cada aresta da forma, de traço ou só borda de preenchimento, vira uma linha de `widthPx` pixels de tela (1; 3 para o
 * que está selecionado), sem preenchimento. As retas de largura ímpar levam o meio pixel de drawStrokes.
 */
export function drawOutline(ctx: CanvasRenderingContext2D, shape: Shape, color: string, pixel: number, widthPx = 1) {
  drawOutlineIn(ctx, shape, color, pixel, widthPx, cullOf(ctx));
}

/** A caixa das arestas de uma forma que não mudou (o pulo do contorno não percorre as arestas a cada desenho). */
const boundsCache = new WeakMap<Shape, Box | null>();
function boundsOf(shape: Shape): Box | null {
  let box = boundsCache.get(shape);
  if (box === undefined) boundsCache.set(shape, (box = shapeBounds(shape)));
  return box;
}

function drawOutlineIn(ctx: CanvasRenderingContext2D, shape: Shape, color: string, pixel: number, widthPx: number, cull: Cull) {
  // A forma inteira fora da vista (a linha mais grossa do contorno tem 3 pixels); o desenho é fechado por save/restore, nada vaza.
  if (cull) {
    const box = boundsOf(shape);
    if (culled(cull, box && grownBox(box, Math.max(3, widthPx + 1) * pixel))) {
      stats.skipped++;
      return;
    }
  }
  ctx.save();
  traceOutline(ctx, shape, widthPx % 2 === 1 ? pixel / 2 : 0);
  ctx.lineWidth = widthPx * pixel;
  ctx.lineCap = 'square';
  ctx.strokeStyle = color;
  ctx.stroke();
  ctx.restore();
}

/** O caminho de drawOutline: cada aresta solta, as retas deslocadas `half` (o meio pixel das larguras ímpares), as curvas não. */
export function traceOutline(ctx: CanvasRenderingContext2D, shape: Shape, half: number) {
  ctx.beginPath();
  for (const { seg } of shape.edges) {
    if (seg.line) {
      ctx.moveTo(seg.a[0] + half, seg.a[1] + half);
      ctx.lineTo(seg.b[0] + half, seg.b[1] + half);
    } else {
      ctx.moveTo(seg.a[0], seg.a[1]);
      ctx.quadraticCurveTo(seg.c[0], seg.c[1], seg.b[0], seg.b[1]);
    }
  }
}

/**
 * drawElements de uma camada em contorno: a forma de cada grupo (com a matriz aplicada) e os de dentro, em linhas de 1 pixel. o Color Effect de uma
 * instância age na cor da linha dela e na dos de dentro (Tint vermelho 50% sobre #4fff4f dá #a77f27, como o original); a linha sai opaca, sem o alfa.
 */
export function drawElementsOutline(ctx: CanvasRenderingContext2D, elements: readonly GroupElement[], color: string, pixel: number, effect?: ColorTransform) {
  drawElementsOutlineIn(ctx, elements, color, pixel, effect, cullOf(ctx));
}

function drawElementsOutlineIn(ctx: CanvasRenderingContext2D, elements: readonly GroupElement[], color: string, pixel: number, effect: ColorTransform | undefined, cull: Cull) {
  for (const element of elements) {
    // O elemento (com os de dentro) inteiro fora da vista: a caixa dos grupos + 3 pixels.
    if (cull) {
      const box = contentBounds(element);
      if (culled(cull, box && grownBox(box, 3 * pixel))) {
        stats.skipped++;
        continue;
      }
    }
    const own = element.instance?.colorEffect ? colorTransformOf(element.instance.colorEffect) : null;
    const t = own ? (effect ? composeColorTransforms(effect, own) : own) : effect;
    const line = t && !isIdentityTransform(t) ? transformColor(color, t).slice(0, 7) : color;
    // O vídeo numa camada em contorno continua com a imagem, como o original.
    if (element.video && drawVideoElement(ctx, element)) continue;
    // O bitmap numa camada em contorno é o quadrilátero (não como o original); o texto também.
    const quad = bitmapQuad(element) ?? videoQuad(element) ?? textQuad(element);
    if (quad) {
      strokeQuad(ctx, quad, line, pixel);
      continue;
    }
    const g = placedElement(element);
    drawOutlineIn(ctx, g.shape, line, pixel, 1, cull);
    // O que está dentro da instância leva o efeito dela por cima do que veio de fora (aplicado uma vez, já composto).
    drawElementsOutlineIn(ctx, g.elements, color, pixel, t, cull);
  }
}
