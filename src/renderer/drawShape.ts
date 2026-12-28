// Auxílios de autoria do palco: destaques, previews, alças, marcas da Pen e da Subselection. O desenho do conteúdo (formas, traços, grupos, texto, contornos) vive em contentDraw.ts (// a página do Export HTML Canvas o leva); este arquivo o reexporta para que nenhum import de fora mude.
// O preto e o branco pintados aqui (alças, letreiro, cruz de registro, anel do snap, o branco que a camada `difference` inverte…) são marcas do original sobre o palco, iguais em qualquer tema:
// cor do documento, não da interface, e por isso levam `// doc-color`. O desenho nunca lê token do :root (`uiColor`): ele também roda no Worker da exportação, sem `document`.
import { bitmapQuad } from '../core/bitmap';
import { videoQuad } from '../core/embeddedVideo';
import { HANDLE_MARGIN_PX, HANDLE_SIZE_PX, handlePoints, PIVOT_DIAMETER_PX, type TransformView } from '../core/freeTransform';
import { ENVELOPE_TANGENT_PX, envelopeCubics, type Envelope } from '../core/envelope';
import { sweepHulls } from '../core/brush';
import { ERASER_TRAIL_COLOR, squareHull, type EraserTip } from '../core/eraser';
import type { GroupElement, SymbolItem, Timeline } from '../core/document';
import { NO_SYMBOLS, shownLayerAt } from '../core/looping';
import { guideLayerOf } from '../core/guidePath';
import { frameOutlineColor } from '../core/layers';
import { applyMatrix, IDENTITY, invert, type Matrix } from '../core/affine';
import { TEXT_CORNER_SQUARE_PX, textMarks } from '../core/text/element';
import { caretBox, selectionRects } from '../core/text/caret';
import type { FontEnvironment } from '../core/text/fonts';
import type { TextLayout } from '../core/text/layout';
import { textEditMarks } from '../core/text/textTool';
import { GRADIENT_HALF_PX } from '../core/gradient';
import { FOCAL_TRIANGLE_PX, GRADIENT_AXIS_COLOR, GRADIENT_CIRCLE_COLOR, GRADIENT_HANDLE_PX, GRADIENT_LINE_COLOR, type GradientHandles } from '../core/gradientTransform';
import { BITMAP_HANDLE_PX, type BitmapHandles } from '../core/bitmapTransform';
import { placedFrame } from '../core/group';
import type { OnionDraw } from '../core/onion';
import { INSTANCE_HIGHLIGHT_COLOR, type InstanceMarks } from '../core/symbol';
import { pointAt, segmentLength, type Box, type Point } from '../core/geometry';
import { type BitmapFill, isRoughPattern, type Shape, type Stroke } from '../core/shape';
import type { SelectedPaintStep } from '../core/selectionPaint';
import { roughLineWidth, roughMarks } from '../core/roughStroke';
import { paintLayers } from './maskPaint';
import { context2d, newCanvas, type ScratchCanvas } from './canvasFactory';
import { strokeChains, type StrokeChain } from '../core/strokePaint';
import { PEN_LONE_POINT_COLOR, type PenMark, type PenView } from '../core/pen';
import type { ReshapePreview } from '../core/reshape';
import type { AlignGuide, Snapped } from '../core/snap';
import { HINT_MARKER_SIZE, HINT_OUTLINE_COLOR, SHAPE_HINT_COLORS, type HintMarker } from '../core/shapeHints';
import { ANCHOR_FILL, ANCHOR_SIZE_PX, type SubselectionView } from '../core/subselection';
import { addDiscs, drawFills, drawOutline, drawShape, drawShown, drawStrokes, drawTextElement, marksOf, paintBitmapStroke, strokeQuad, traceOutline, visibleFillPaths, withVideoAlpha } from './contentDraw';

export {
  beginScreenSampling,
  beginStageCull,
  beginStageSampling,
  beginTextAuthoring,
  beginVideoMedia,
  drawBitmapElement,
  drawCacheOn,
  drawCacheStats,
  drawElements,
  drawElementsOutline,
  drawEmptyInstance,
  drawFills,
  drawShape,
  drawShown,
  drawStrokes,
  drawTextAlpha,
  drawTextElement,
  drawTweenFrame,
  drawTweenOutline,
  drawOutline,
  resetDrawCacheStats,
  setDrawCache,
  withExactText,
  withScreenSampling,
  withStageSampling,
  withTextAuthoring,
  withVideoMedia,
} from './contentDraw';
export type { DrawCacheStats } from './contentDraw';

/** Destaque de um texto selecionado: o quadrilátero em 1 pixel e um quadrado de 5 × 5 pixels de tela centrado em cada canto. */
export function drawTextHighlight(ctx: CanvasRenderingContext2D, element: GroupElement, color: string, pixel: number): void {
  const marks = textMarks(element);
  if (!marks) return;
  strokeQuad(ctx, marks.quad, color, pixel);
  const t = ctx.getTransform();
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = color;
  const half = Math.floor(TEXT_CORNER_SQUARE_PX / 2);
  for (const corner of marks.corners) {
    const [x, y] = applyMatrix({ a: t.a, b: t.b, c: t.c, d: t.d, tx: t.e, ty: t.f }, corner);
    ctx.fillRect(Math.floor(x) - half, Math.floor(y) - half, TEXT_CORNER_SQUARE_PX, TEXT_CORNER_SQUARE_PX);
  }
  ctx.restore();
}

/** Destaque de um bitmap selecionado: só o quadrilátero (gira junto) em 1 pixel, sem cruz de registro nem círculo. */
export function drawBitmapHighlight(ctx: CanvasRenderingContext2D, element: GroupElement, color: string, pixel: number): void {
  const quad = bitmapQuad(element);
  if (quad) strokeQuad(ctx, quad, color, pixel);
}

/** Destaque de um vídeo selecionado: o mesmo quadrilátero de 1 pixel do bitmap. */
export function drawVideoHighlight(ctx: CanvasRenderingContext2D, element: GroupElement, color: string, pixel: number): void {
  const quad = videoQuad(element);
  if (quad) strokeQuad(ctx, quad, color, pixel);
}

/** A cruz do ponto de registro do símbolo editado (a origem da vista), 7×7 pixels de tela. */
export function drawRegistrationCross(ctx: CanvasRenderingContext2D, at: Point, pixel: number): void {
  const half = pixel / 2;
  const arm = 3.5 * pixel;
  ctx.save();
  ctx.strokeStyle = '#000000'; // doc-color
  ctx.lineWidth = pixel;
  ctx.beginPath();
  ctx.moveTo(at[0] - arm + half, at[1] + half);
  ctx.lineTo(at[0] + arm + half, at[1] + half);
  ctx.moveTo(at[0] + half, at[1] - arm + half);
  ctx.lineTo(at[0] + half, at[1] + arm + half);
  ctx.stroke();
  ctx.restore();
}

/**
 * Um quadro sem seleção nem onion, como o palco: as camadas visíveis de baixo para cima, cada uma com o desenho solto e os grupos (a camada em
 * contorno, com drawOutline). Serve às cenas de várias camadas. Com a `library` cada camada sai pelo Looping
 * (shownLayerAt); sem ela, como antes.
 */
export function drawFrame(ctx: CanvasRenderingContext2D, timeline: Timeline, frame: number, pixel: number, library?: readonly SymbolItem[]) {
  // As camadas Mask: a máscara travada some e a mascarada travada sai cortada pela silhueta dela (paintLayers).
  paintLayers(
    ctx,
    timeline,
    frame,
    (target, i) => {
      const layer = timeline.layers[i]!;
      if (layer.layerType === 'folder' || !layer.visible) return;
      const guide = guideLayerOf(timeline, i);
      // Sem símbolo nenhum a posição no keyframe ainda vale (o vídeo embutido).
      const shown = shownLayerAt(layer, frame, library ?? NO_SYMBOLS, frame, guide);
      if (shown) drawShown(target, shown, pixel, layer.outline ? frameOutlineColor(layer, frame) : undefined);
    },
    library,
  );
}

let outlineDotTile: ScratchCanvas | undefined;

/**
 * Objeto selecionado numa camada em contorno: cada aresta, com ou sem traço, vira uma linha de 3 pixels na cor verdadeira da camada, e só
 * a linha do meio leva os pontos da seleção (1 pixel do dispositivo na cor invertida, nas colunas e linhas em que x e y valem 0 e 2 ou 2 e 0 módulo 4).
 * Sem pontilhado no miolo do preenchimento e sem a cor do traço: conferido pixel a pixel. `dots` desliga os
 * pontos (a Subselection não destaca a seleção da Selection).
 */
export function drawOutlineSelection(ctx: CanvasRenderingContext2D, shape: Shape, color: string, pixel: number, dots = true) {
  drawOutline(ctx, shape, color, pixel, 3);
  if (!dots) return;
  outlineDotTile ??= tile(4, [[0, 2], [2, 0]]);
  ctx.save();
  traceOutline(ctx, shape, pixel / 2);
  ctx.lineWidth = pixel;
  ctx.lineCap = 'square';
  ctx.globalCompositeOperation = 'difference';
  ctx.strokeStyle = devicePattern(ctx, outlineDotTile);
  ctx.stroke();
  ctx.restore();
}

/**
 * Um quadro vizinho do onion skin. 'fill': o desenho solto e os elementos com ctx.globalAlpha = alpha, então cada preenchimento e cada
 * traço mistura sozinho com o que está embaixo (onde o traço cobre a borda do preenchimento, os dois somam). 'outline': só as
 * arestas, linhas de 1 pixel de tela opacas na cor dada (a mesma linha da camada em contorno).
 */
export function drawOnionFrame(ctx: CanvasRenderingContext2D, draw: OnionDraw, pixel: number): void {
  ctx.save();
  const paint = () => {
    if (draw.style.kind === 'outline') drawShown(ctx, draw.content, pixel, draw.style.color);
    else {
      ctx.globalAlpha = draw.style.alpha;
      drawShown(ctx, draw.content, pixel);
    }
  };
  // O vídeo do vizinho tem a opacidade do quadro dele mais perto do cursor.
  if (draw.videoAlpha === undefined) paint();
  else withVideoAlpha(draw.videoAlpha, paint);
  ctx.restore();
}

/**
 * Destaque de um grupo selecionado: retângulo de 1 pixel de tela, opaco, nas colunas e linhas que um traço
 * reto de 1 px na borda da caixa ocuparia (left, top, right e bottom arredondados para baixo). Quem chama o
 * desenha logo depois do grupo, na posição dele na pilha: um grupo acima o esconde. Como o original
 *.
 */
export function drawGroupHighlight(ctx: CanvasRenderingContext2D, box: Box, color: string, pixel: number) {
  const col = (v: number) => Math.floor(v / pixel + 1e-6);
  const [l, t, r, b] = [col(box.minX), col(box.minY), col(box.maxX), col(box.maxY)];
  ctx.save();
  ctx.fillStyle = color;
  ctx.fillRect(l * pixel, t * pixel, (r - l + 1) * pixel, pixel);
  ctx.fillRect(l * pixel, b * pixel, (r - l + 1) * pixel, pixel);
  ctx.fillRect(l * pixel, t * pixel, pixel, (b - t + 1) * pixel);
  ctx.fillRect(r * pixel, t * pixel, pixel, (b - t + 1) * pixel);
  ctx.restore();
}

/**
 * Destaque de uma instância selecionada: o quadrilátero da caixa do símbolo (gira junto) em 1 pixel de tela na cor da instância, a cruz
 * preta de 7×7 pixels no ponto de registro e o círculo do ponto de transformação (o desenho do ponto da Free Transform). Tamanhos em pixels de
 * tela: `pixel` é o de um pixel do dispositivo em unidades do palco.
 */
export function drawInstanceHighlight(ctx: CanvasRenderingContext2D, marks: InstanceMarks, pixel: number, color: string = INSTANCE_HIGHLIGHT_COLOR): void {
  const half = pixel / 2;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = pixel;
  ctx.beginPath();
  marks.quad.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x + half, y + half) : ctx.lineTo(x + half, y + half)));
  ctx.closePath();
  ctx.stroke();
  ctx.strokeStyle = '#000000'; // doc-color
  const [rx, ry] = marks.registration;
  const arm = 3.5 * pixel;
  ctx.beginPath();
  ctx.moveTo(rx - arm + half, ry + half);
  ctx.lineTo(rx + arm + half, ry + half);
  ctx.moveTo(rx + half, ry - arm + half);
  ctx.lineTo(rx + half, ry + arm + half);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(marks.pivot[0] + half, marks.pivot[1] + half, ((PIVOT_DIAMETER_PX - 1) / 2) * pixel, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff'; // doc-color
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

let fillPatternTile: ScratchCanvas | undefined;
let strokePatternTile: ScratchCanvas | undefined;

/** Ladrilho de pontos brancos de 1 pixel do dispositivo; em modo "difference" invertem a cor de baixo. */
function tile(size: number, dots: [number, number][]): ScratchCanvas {
  const c = newCanvas(size, size);
  const g = context2d(c);
  g.fillStyle = '#ffffff'; // doc-color
  for (const [x, y] of dots) g.fillRect(x, y, 1, 1);
  return c;
}

function devicePattern(ctx: CanvasRenderingContext2D, source: ScratchCanvas): CanvasPattern {
  const pattern = ctx.createPattern(source, 'repeat')!;
  // Um pixel do ladrilho = um pixel do dispositivo, independente do zoom.
  pattern.setTransform(ctx.getTransform().inverse());
  return pattern;
}

/**
 * Os pontos do destaque sobre a área dos preenchimentos: `difference` com o ladrilho 4 × 4 de dois pontos brancos de 1 pixel do dispositivo, que inverte a cor de baixo.
 * Pintados antes dos traços (selectedPaintSteps): o traço fica por cima, inteiro, como no original.
 */
export function drawFillHighlight(ctx: CanvasRenderingContext2D, shape: Shape): void {
  fillPatternTile ??= tile(4, [[0, 0], [2, 2]]);
  ctx.save();
  ctx.globalCompositeOperation = 'difference';
  ctx.fillStyle = devicePattern(ctx, fillPatternTile);
  for (const path of visibleFillPaths(ctx, shape)) ctx.fill(path, 'nonzero');
  ctx.restore();
}

/**
 * O destaque dos traços (os de `edges`, ou todos): engrossados para ~3 pixels, com pontos invertidos por cima, mais densos que os do preenchimento. Com a seleção
 * parada os traços vêm da forma inteira de antes (o padrão não muda ao selecionar um pedaço), só os de `edges`.
 */
export function drawStrokeHighlight(ctx: CanvasRenderingContext2D, shape: Shape, pixel: number, edges?: ReadonlySet<number>): void {
  strokePatternTile ??= tile(2, [[0, 0]]);
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const picked = (i: number) => !edges || edges.has(i);
  for (const [i, e] of shape.edges.entries()) {
    if (!e.stroke || e.stroke.pattern || !picked(i)) continue;
    const path = new Path2D();
    path.moveTo(e.seg.a[0], e.seg.a[1]);
    if (e.seg.line) path.lineTo(e.seg.b[0], e.seg.b[1]);
    else path.quadraticCurveTo(e.seg.c[0], e.seg.c[1], e.seg.b[0], e.seg.b[1]);
    highlightStroke(ctx, path, e.stroke, pixel);
  }
  // Tracejado e pontilhado: o destaque só nos traços e nos pontos (os vãos ficam vazios).
  for (const chain of strokeChains(shape)) {
    const stroke = chain.edges[0]!.stroke!;
    if (!stroke.pattern) continue;
    if (isRoughPattern(stroke.pattern)) {
      highlightRough(ctx, shape, chain, stroke, picked, pixel);
      continue;
    }
    const marks = marksOf(shape, chain, stroke);
    const path = new Path2D();
    for (const dash of marks.dashes) {
      if (!dash.edges.some(picked)) continue;
      dash.segs.forEach((seg, k) => {
        if (k === 0) path.moveTo(seg.a[0], seg.a[1]);
        else path.lineTo(seg.a[0], seg.a[1]);
        if (seg.line) path.lineTo(seg.b[0], seg.b[1]);
        else path.quadraticCurveTo(seg.c[0], seg.c[1], seg.b[0], seg.b[1]);
      });
    }
    const r = Math.max(stroke.thickness, 3 * pixel) / 2;
    for (const dot of marks.dots) {
      if (!picked(dot.edge)) continue;
      path.moveTo(dot.center[0] + r, dot.center[1]);
      path.arc(dot.center[0], dot.center[1], r, 0, Math.PI * 2);
    }
    highlightStroke(ctx, path, stroke, pixel);
  }
  ctx.restore();
}

/** Pinta os passos de `selectedPaintSteps`, na ordem, por uma tabela kind → pintor. */
const SELECTED_PAINTERS: { readonly [K in SelectedPaintStep['kind']]: (ctx: CanvasRenderingContext2D, step: Extract<SelectedPaintStep, { kind: K }>, pixel: number) => void } = {
  fills: (ctx, step) => drawFills(ctx, step.shape),
  fillDots: (ctx, step) => drawFillHighlight(ctx, step.shape),
  strokes: (ctx, step, pixel) => drawStrokes(ctx, step.shape, pixel),
  strokeHighlight: (ctx, step, pixel) => drawStrokeHighlight(ctx, step.shape, pixel, step.edges),
};

export function drawSelectedShape(ctx: CanvasRenderingContext2D, steps: readonly SelectedPaintStep[], pixel: number): void {
  for (const step of steps) (SELECTED_PAINTERS[step.kind] as (ctx: CanvasRenderingContext2D, step: SelectedPaintStep, pixel: number) => void)(ctx, step, pixel);
}

/**
 * O destaque dentro das marcas dos estilos aleatórios: o Ragged engrossa para pelo menos 3 pixels com os pontos invertidos
 * por cima, como o Solid; o Hatched fica na própria largura e o Stipple só leva os pontos invertidos nos seus pontos.
 */
function highlightRough(ctx: CanvasRenderingContext2D, shape: Shape, chain: StrokeChain, stroke: Stroke, picked: (i: number) => boolean, pixel: number) {
  const frame = placedFrame(shape);
  const marks = roughMarks(chain, stroke, frame ? (invert(frame.matrix) ?? undefined) : undefined);
  const lines = new Path2D();
  for (const line of marks.lines) {
    if (!line.edges.some(picked)) continue;
    line.points.forEach((p, k) => (k === 0 ? lines.moveTo(p[0], p[1]) : lines.lineTo(p[0], p[1])));
  }
  const discs = new Path2D();
  addDiscs(discs, marks.discs.filter((d) => picked(d.edge)), [frame?.matrix.a ?? 1, frame?.matrix.b ?? 0, frame?.matrix.c ?? 0, frame?.matrix.d ?? 1]);
  const width = roughLineWidth(stroke, frame, pixel);
  const hatched = stroke.pattern?.kind === 'hatched';
  ctx.globalCompositeOperation = 'source-over';
  ctx.strokeStyle = stroke.color;
  ctx.fillStyle = stroke.color;
  ctx.lineCap = hatched ? 'butt' : 'round';
  ctx.lineJoin = stroke.sharpCorners && stroke.pattern?.kind === 'ragged' ? 'miter' : 'round';
  ctx.lineWidth = stroke.pattern?.kind === 'ragged' ? Math.max(width, 3 * pixel) : width;
  ctx.stroke(lines);
  ctx.fill(discs);
  ctx.globalCompositeOperation = 'difference';
  ctx.strokeStyle = devicePattern(ctx, strokePatternTile!);
  ctx.fillStyle = devicePattern(ctx, strokePatternTile!);
  ctx.stroke(lines);
  ctx.fill(discs);
}

/** Um caminho de traço destacado: a cor do traço com pelo menos 3 pixels e, por cima, os pontos invertidos. */
function highlightStroke(ctx: CanvasRenderingContext2D, path: Path2D, stroke: Stroke, pixel: number) {
  ctx.globalCompositeOperation = 'source-over';
  ctx.strokeStyle = stroke.color;
  ctx.lineWidth = Math.max(stroke.thickness, 3 * pixel);
  ctx.stroke(path);
  ctx.globalCompositeOperation = 'difference';
  ctx.strokeStyle = devicePattern(ctx, strokePatternTile!);
  ctx.stroke(path);
}

/** Retângulo de seleção enquanto é arrastado. */
export function drawMarquee(ctx: CanvasRenderingContext2D, a: Point, b: Point, pixel: number) {
  ctx.save();
  ctx.strokeStyle = '#000000'; // doc-color
  ctx.lineWidth = pixel;
  ctx.strokeRect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
  ctx.restore();
}

/** Contorno fino usado como prévia enquanto o usuário arrasta uma ferramenta. */
export function drawPreview(ctx: CanvasRenderingContext2D, shape: Shape, pixel: number) {
  ctx.beginPath();
  for (const e of shape.edges) {
    ctx.moveTo(e.seg.a[0], e.seg.a[1]);
    if (e.seg.line) ctx.lineTo(e.seg.b[0], e.seg.b[1]);
    else ctx.quadraticCurveTo(e.seg.c[0], e.seg.c[1], e.seg.b[0], e.seg.b[1]);
  }
  ctx.strokeStyle = '#000000'; // doc-color
  ctx.lineWidth = pixel;
  ctx.stroke();
}

/** Caminho do Pencil ou do Brush enquanto o mouse anda: a linha crua, com pontas redondas. */
export function drawFreehandPreview(ctx: CanvasRenderingContext2D, points: readonly Point[], color: string, width: number, bitmap?: BitmapFill) {
  if (!points.length) return;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(points[0]![0], points[0]![1]);
  // Um ponto só (clique) também aparece: um segmento de comprimento zero com ponta redonda.
  for (const p of points.length > 1 ? points.slice(1) : points) ctx.lineTo(p[0], p[1]);
  if (!bitmap) ctx.stroke();
  else {
    const path = new Path2D();
    path.moveTo(points[0]![0], points[0]![1]);
    for (const p of points.length > 1 ? points.slice(1) : points) path.lineTo(p[0], p[1]);
    paintBitmapStroke(ctx, path, bitmap, null, { edges: [] }, 'stroke');
  }
  ctx.restore();
}

/**
 * Caminho do Brush com a ponta que não é redonda enquanto o mouse anda: o fecho da ponta (`polygon`, em unidades do palco) em cada trecho do
 * caminho, cheio da cor do pincel (o rastro do original não foi conferido: desenho próprio).
 */
export function drawBrushPreview(ctx: CanvasRenderingContext2D, points: readonly Point[], polygon: readonly Point[], color: string) {
  if (!points.length) return;
  ctx.save();
  ctx.fillStyle = color;
  for (const hull of sweepHulls(points, polygon)) {
    ctx.beginPath();
    hull.forEach((p, i) => (i === 0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1])));
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

/** A máscara do rastro da Eraser (fora da tela, na resolução do dispositivo) e o que já foi carimbado nela. */
interface TrailMask {
  canvas: ScratchCanvas;
  ctx: CanvasRenderingContext2D;
  /** Quantos pontos do caminho já viraram tinta, o primeiro e o último deles, e de que ponta e zoom. */
  drawn: number;
  first: Point | null;
  last: Point | null;
  key: string;
}
const trailMasks = new WeakMap<CanvasRenderingContext2D, TrailMask>();

/**
 * Rastro da passada da Eraser: a área varrida pintada de ERASER_TRAIL_COLOR (sempre branco, nunca a cor
 * do fundo), por cima de tudo, com a borda dura: o canvas 2D não desliga o antisserrilhado de caminhos,
 * então a tinta vai para uma máscara na resolução do dispositivo, o alfa é limiarizado (>= 128 opaco,
 * senão transparente) e a máscara é copiada sem suavização. A máscara é incremental: cada chamada
 * carimba só o trecho novo do caminho e limiariza só o retângulo sujo; se o começo do caminho mudou (Shift
 * apertado ou solto no meio), ela é refeita. `pixel` = 1 / zoom: o tamanho da ponta é de tela.
 * (Como o original:.)
 */
export function drawEraserTrail(ctx: CanvasRenderingContext2D, path: readonly Point[], tip: EraserTip, pixel: number) {
  if (!path.length) return;
  const { canvas } = ctx;
  let mask = trailMasks.get(ctx);
  if (!mask) {
    const off = newCanvas();
    mask = { canvas: off, ctx: context2d(off, { willReadFrequently: true }), drawn: 0, first: null, last: null, key: '' };
    trailMasks.set(ctx, mask);
  }
  const m = ctx.getTransform();
  const key = `${tip.kind}${tip.size}|${pixel}|${canvas.width}x${canvas.height}|${m.a},${m.d},${m.e},${m.f}`;
  const same = (p: Point | null, q: Point | undefined) => !!p && !!q && p[0] === q[0] && p[1] === q[1];
  if (mask.key !== key || mask.drawn > path.length || !same(mask.first, path[0]) || !same(mask.last, path[mask.drawn - 1])) {
    mask.canvas.width = canvas.width;
    mask.canvas.height = canvas.height;
    mask.drawn = 0;
    mask.key = key;
  }
  const mc = mask.ctx;
  const from = Math.max(mask.drawn - 1, 0);
  if (path.length > mask.drawn || mask.drawn === 0) {
    mc.setTransform(m);
    mc.fillStyle = ERASER_TRAIL_COLOR;
    mc.strokeStyle = ERASER_TRAIL_COLOR;
    mc.lineCap = 'round';
    mc.lineJoin = 'round';
    mc.lineWidth = tip.size * pixel;
    const half = (tip.size * pixel) / 2;
    const dirty = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    const touch = (p: Point) => {
      dirty.minX = Math.min(dirty.minX, p[0] - half);
      dirty.minY = Math.min(dirty.minY, p[1] - half);
      dirty.maxX = Math.max(dirty.maxX, p[0] + half);
      dirty.maxY = Math.max(dirty.maxY, p[1] + half);
    };
    for (let i = from; i < path.length; i++) {
      const [a, b] = [path[Math.max(i - 1, 0)]!, path[i]!];
      touch(a);
      touch(b);
      if (tip.kind === 'round') {
        mc.beginPath();
        if (a[0] === b[0] && a[1] === b[1]) mc.arc(b[0], b[1], half, 0, Math.PI * 2);
        else {
          mc.moveTo(a[0], a[1]);
          mc.lineTo(b[0], b[1]);
        }
        if (a[0] === b[0] && a[1] === b[1]) mc.fill();
        else mc.stroke();
      } else {
        const hull = squareHull(a, b, half);
        mc.beginPath();
        hull.forEach((p, k) => (k ? mc.lineTo(p[0], p[1]) : mc.moveTo(p[0], p[1])));
        mc.closePath();
        mc.fill();
      }
    }
    // Retângulo sujo em pixels do dispositivo (com 2 de folga pelo antisserrilhado), limiarizado.
    const [x0, y0] = [m.a * dirty.minX + m.e, m.d * dirty.minY + m.f];
    const [x1, y1] = [m.a * dirty.maxX + m.e, m.d * dirty.maxY + m.f];
    const left = Math.max(Math.floor(Math.min(x0, x1)) - 2, 0);
    const top = Math.max(Math.floor(Math.min(y0, y1)) - 2, 0);
    const right = Math.min(Math.ceil(Math.max(x0, x1)) + 2, mask.canvas.width);
    const bottom = Math.min(Math.ceil(Math.max(y0, y1)) + 2, mask.canvas.height);
    if (right > left && bottom > top) {
      mc.setTransform(1, 0, 0, 1, 0, 0);
      const image = mc.getImageData(left, top, right - left, bottom - top);
      for (let k = 3; k < image.data.length; k += 4) image.data[k] = image.data[k]! >= 128 ? 255 : 0;
      mc.putImageData(image, left, top);
    }
    mask.drawn = path.length;
    mask.first = path[0]!;
    mask.last = path.at(-1)!;
  }
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(mask.canvas, 0, 0);
  ctx.restore();
}

/** A forma com transparência: a original esmaecida que fica no lugar antigo ao mover ou girar. */
export function drawGhost(ctx: CanvasRenderingContext2D, shape: Shape, pixel: number, alpha: number) {
  ctx.save();
  ctx.globalAlpha = alpha;
  drawShape(ctx, shape, pixel);
  ctx.restore();
}

/**
 * Caixa da Free Transform: linha preta de 1 pixel de tela, 8 alças (quadrado preto de 5 px com margem
 * branca de 2 px) nos cantos e meios dos lados e o ponto de transformação (círculo de 9 px, contorno
 * preto e miolo branco). Os tamanhos são em pixels de tela: pixel é o de um pixel do dispositivo em
 * unidades do palco. Preto e branco são do desenho do palco, como no drawMarquee, não da interface.
 */
export function drawTransformBox(ctx: CanvasRenderingContext2D, view: TransformView, pixel: number, showPivot = true) {
  // Meio pixel para a direita e para baixo, como nos traços retos: a linha de 1 px cai numa coluna só.
  const half = pixel / 2;
  const at = (p: Point): Point => [p[0] + half, p[1] + half];
  ctx.save();
  ctx.strokeStyle = '#000000'; // doc-color
  ctx.lineWidth = pixel;
  ctx.beginPath();
  view.box.forEach((corner, i) => {
    const [x, y] = at(corner);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.closePath();
  ctx.stroke();
  for (const handle of Object.values(handlePoints(view))) {
    const [x, y] = at(handle);
    const outer = (HANDLE_SIZE_PX + 2 * HANDLE_MARGIN_PX) * pixel;
    const inner = HANDLE_SIZE_PX * pixel;
    ctx.fillStyle = '#ffffff'; // doc-color
    ctx.fillRect(x - outer / 2, y - outer / 2, outer, outer);
    ctx.fillStyle = '#000000'; // doc-color
    ctx.fillRect(x - inner / 2, y - inner / 2, inner, inner);
  }
  // Com o Distort ligado o ponto de transformação não aparece (ftm-modes: "não aparece").
  if (showPivot) {
    const [px, py] = at(view.pivot);
    ctx.beginPath();
    ctx.arc(px, py, ((PIVOT_DIAMETER_PX - 1) / 2) * pixel, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff'; // doc-color
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Alças do modo Envelope: os 8 pontos são o quadrado das alças da caixa (preto de 5 px, margem branca de 2 px) e as 16 tangentes, um
 * círculo de 5 px (contorno preto, miolo branco); uma tangente fora da corda da sua cúbica leva uma linha de 1 px até o seu ponto. Não há
 * linha de caixa nem ponto de transformação. `dashed` = o contorno das 8 cúbicas tracejado (a prévia do arraste). Preto e branco do
 * desenho do palco, como drawTransformBox.
 */
export function drawEnvelope(ctx: CanvasRenderingContext2D, env: Envelope, pixel: number, dashed: boolean) {
  const half = pixel / 2;
  const at = (p: Point): Point => [p[0] + half, p[1] + half];
  const cubics = envelopeCubics(env);
  ctx.save();
  ctx.strokeStyle = '#000000'; // doc-color
  ctx.lineWidth = pixel;
  if (dashed) {
    ctx.setLineDash([4 * pixel, 3 * pixel]);
    ctx.beginPath();
    cubics.forEach((c, k) => {
      const [a, c1, c2, b] = c.map(at) as [Point, Point, Point, Point];
      if (k === 0) ctx.moveTo(a[0], a[1]);
      ctx.bezierCurveTo(c1[0], c1[1], c2[0], c2[1], b[0], b[1]);
    });
    ctx.closePath();
    ctx.stroke();
    ctx.setLineDash([]);
  }
  // Tangentes: a linha até o ponto só quando ela sai da reta da cúbica (mais de meio pixel de tela).
  env.tangents.forEach((t, j) => {
    const k = j % 2 === 0 ? j / 2 : ((j + 1) / 2) % 8;
    const cubic = cubics[j % 2 === 0 ? j / 2 : (j - 1) / 2]!;
    const [a, b] = [cubic[0], cubic[3]];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const off = len < 1e-9 ? Math.hypot(t[0] - a[0], t[1] - a[1]) : Math.abs((b[0] - a[0]) * (t[1] - a[1]) - (b[1] - a[1]) * (t[0] - a[0])) / len;
    if (off > pixel / 2) {
      const [px, py] = at(env.points[k]!);
      const [tx, ty] = at(t);
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(tx, ty);
      ctx.stroke();
    }
  });
  for (const t of env.tangents) {
    const [x, y] = at(t);
    ctx.beginPath();
    ctx.arc(x, y, (ENVELOPE_TANGENT_PX / 2) * pixel, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff'; // doc-color
    ctx.fill();
    ctx.stroke();
  }
  for (const p of env.points) {
    const [x, y] = at(p);
    const outer = (HANDLE_SIZE_PX + 2 * HANDLE_MARGIN_PX) * pixel;
    const inner = HANDLE_SIZE_PX * pixel;
    ctx.fillStyle = '#ffffff'; // doc-color
    ctx.fillRect(x - outer / 2, y - outer / 2, outer, outer);
    ctx.fillStyle = '#000000'; // doc-color
    ctx.fillRect(x - inner / 2, y - inner / 2, inner, inner);
  }
  ctx.restore();
}

/**
 * Linha poligonal de 1 px de tela, sem suavização, como o original desenha o contorno do Lasso: cada trecho é
 * rasterizado (Bresenham) na grade de pixels e pinta o pixel à direita e abaixo da coordenada. `toScreen`
 * leva do documento para pixels de tela da camada (a camada não tem transformação).
 */
export function drawLassoPath(ctx: CanvasRenderingContext2D, points: readonly Point[], color: string, toScreen: (p: Point) => Point): void {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = color;
  plotPolyline(
    ctx,
    points.map((p) => {
      const [x, y] = toScreen(p);
      return [Math.floor(x), Math.floor(y)] as const;
    }),
    1,
  );
  ctx.restore();
}

/**
 * Liga os pontos (já na grade de pixels) com o Bresenham, pintando um quadrado de `size` pixels do dispositivo por pixel da grade, na
 * cor do `fillStyle`. O contexto já está sem transformação. Um ponto só pinta o pixel dele.
 */
function plotPolyline(ctx: CanvasRenderingContext2D, pixels: readonly (readonly [number, number])[], size: number): void {
  const plot = (x: number, y: number) => ctx.fillRect(x * size, y * size, size, size);
  if (pixels.length === 1) plot(pixels[0]![0], pixels[0]![1]);
  for (let i = 1; i < pixels.length; i++) {
    let [x, y] = pixels[i - 1]!;
    const [x1, y1] = pixels[i]!;
    const dx = Math.abs(x1 - x);
    const dy = -Math.abs(y1 - y);
    const sx = x < x1 ? 1 : -1;
    const sy = y < y1 ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      plot(x, y);
      if (x === x1 && y === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) {
        err += dy;
        x += sx;
      }
      if (e2 <= dx) {
        err += dx;
        y += sy;
      }
    }
  }
}

/** O circulinho vazado de 6×6 pixels de tela que marca o vértice arrastado ao mover um canto ou usar o Ctrl. */
const RESHAPE_MARK = ['..##..', '.#..#.', '#....#', '#....#', '.#..#.', '..##..'];

/**
 * A prévia do arraste de remodelar: só o contorno novo das arestas
 * remodeladas, em linha de 1 px de tela plotada pixel a pixel, e o circulinho no vértice arrastado. Pinta em `#ffffff` na camada que
 * inverte a cor de baixo (`mix-blend-mode: difference`, a do elástico do Lasso). `toScreen` leva do documento para os pixels de
 * dispositivo da camada e `dpr` é a razão de pixels de dispositivo por pixel de tela: o pixel de tela vira um quadrado de
 * `Math.max(1, Math.round(dpr))` pixels, como a linha da Pen.
 */
export function drawReshapePreview(ctx: CanvasRenderingContext2D, preview: ReshapePreview, toScreen: (p: Point) => Point, dpr: number): void {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#ffffff'; // doc-color
  const size = Math.max(1, Math.round(dpr));
  const cell = (p: Point): readonly [number, number] => {
    const [x, y] = toScreen(p);
    return [Math.floor(x / size), Math.floor(y / size)];
  };
  // Pixels de tela por unidade do documento, para amostrar a curva a cada 2 px de tela no máximo.
  const [o, u] = [toScreen([0, 0]), toScreen([1, 0])];
  const perUnit = Math.hypot(u[0] - o[0], u[1] - o[1]) / size;
  for (const s of preview.segments) {
    const steps = s.line ? 1 : Math.max(1, Math.ceil((segmentLength(s) * perUnit) / 2));
    plotPolyline(ctx, Array.from({ length: steps + 1 }, (_, k) => cell(pointAt(s, k / steps))), size);
  }
  if (preview.vertex) {
    // Centrado no ponto do mouse: o canto de cima à esquerda do 6×6 fica a 3 pixels de tela dele.
    const [x, y] = toScreen(preview.vertex);
    const [left, top] = [Math.round(x / size) - 3, Math.round(y / size) - 3];
    RESHAPE_MARK.forEach((row, r) => {
      for (let c = 0; c < row.length; c++) if (row[c] === '#') ctx.fillRect((left + c) * size, (top + r) * size, size, size);
    });
  }
  ctx.restore();
}

/**
 * O círculo de grudado do Snap to Objects: 10×10 pixels de tela com 2 px de espessura.
 * Desenho próprio, descrito pela medida: um anel de 10 px de diâmetro com 2 px de traço; o de livre é o RESHAPE_MARK de 6×6.
 */
const SNAP_RING_GRABBED = [
  '...####...',
  '.###..###.',
  '.##....##.',
  '##......##',
  '##......##',
  '##......##',
  '##......##',
  '.##....##.',
  '.###..###.',
  '...####...',
];

/**
 * O círculo de snap durante o arraste da Line, do Rectangle, do Oval, do mover com a Selection e do ponto de transformação: 6×6 px de
 * tela, 1 px, no ponto livre (mesmo com o ímã desligado) e 10×10, 2 px, quando grudou, centrado no ponto (o 6×6 ocupa do ponto − 3 a ponto + 2, o 10×10 do ponto − 5 a
 * ponto + 4). Pinta em `#ffffff` na camada que inverte a cor de baixo (`mix-blend-mode: difference`), pixel a pixel como o contorno do remodelar; `toScreen` leva do
 * documento para os pixels de dispositivo da camada e `dpr` é a razão de pixels de dispositivo por pixel de tela.
 */
export function drawSnapRing(ctx: CanvasRenderingContext2D, ring: Snapped, toScreen: (p: Point) => Point, dpr: number): void {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#ffffff'; // doc-color
  const size = Math.max(1, Math.round(dpr));
  const mask = ring.snapped ? SNAP_RING_GRABBED : RESHAPE_MARK;
  const [x, y] = toScreen(ring.point);
  const reach = mask.length / 2;
  const [left, top] = [Math.round(x / size) - reach, Math.round(y / size) - reach];
  mask.forEach((row, r) => {
    for (let c = 0; c < row.length; c++) if (row[c] === '#') ctx.fillRect((left + c) * size, (top + r) * size, size, size);
  });
  ctx.restore();
}

/**
 * Os marcadores dos shape hints: círculo de HINT_MARKER_SIZE px de tela (contorno de 1 px incluso) com o miolo na cor do estado, a letra minúscula
 * no meio, na ordem da lista (o último por cima). Em pixels de tela como o anel de snap: `toScreen` leva do documento para os pixels de dispositivo da camada
 * e `dpr` é a razão de pixels de dispositivo por pixel de tela.
 */
export function drawHintMarkers(ctx: CanvasRenderingContext2D, markers: readonly HintMarker[], toScreen: (p: Point) => Point, dpr: number): void {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `${9 * dpr}px sans-serif`;
  for (const m of markers) {
    const [x, y] = toScreen(m.at);
    ctx.beginPath();
    ctx.arc(x, y, (HINT_MARKER_SIZE / 2) * dpr - dpr / 2, 0, Math.PI * 2);
    ctx.fillStyle = SHAPE_HINT_COLORS[m.color];
    ctx.fill();
    ctx.lineWidth = dpr;
    ctx.strokeStyle = HINT_OUTLINE_COLOR;
    ctx.stroke();
    ctx.fillStyle = HINT_OUTLINE_COLOR;
    ctx.fillText(m.letter, x, y + dpr * 0.5);
  }
  ctx.restore();
}

/**
 * As linhas pontilhadas do Snap Align: 1 px de tela, 3 pixels acesos e 3 apagados contados a partir de `from`, em `#ffffff` na camada que
 * inverte a cor de baixo (preta no branco, branca sobre o traço preto). Cada guia é horizontal ou vertical.
 */
export function drawAlignGuides(ctx: CanvasRenderingContext2D, guides: readonly AlignGuide[], toScreen: (p: Point) => Point, dpr: number): void {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#ffffff'; // doc-color
  const size = Math.max(1, Math.round(dpr));
  for (const g of guides) {
    const [x0, y0] = toScreen(g.from);
    const [x1, y1] = toScreen(g.to);
    const [col0, row0] = [Math.floor(x0 / size), Math.floor(y0 / size)];
    const horizontal = g.from[1] === g.to[1];
    const steps = horizontal ? Math.abs(Math.floor(x1 / size) - col0) : Math.abs(Math.floor(y1 / size) - row0);
    const direction = (horizontal ? x1 >= x0 : y1 >= y0) ? 1 : -1;
    for (let i = 0; i <= steps; i++) {
      if (Math.floor(i / 3) % 2 !== 0) continue;
      const [col, row] = horizontal ? [col0 + i * direction, row0] : [col0, row0 + i * direction];
      ctx.fillRect(col * size, row * size, size, size);
    }
  }
  ctx.restore();
}

/**
 * Caminho e pontos da Subselection por cima de tudo (como o original):
 * os segmentos com linha de 1 pixel de tela na cor `color` (a de contorno da camada) e uma marca de
 * ANCHOR_SIZE_PX pixels de tela por ponto, alinhada à grade de pixels de tela: 'hollow' = quadrado com
 * borda de 1 px em `color` e miolo ANCHOR_FILL; 'selected' = 5×5 cheio em `color` sem os 4 pixels dos
 * cantos; 'between' = círculo vazado em `color` com miolo ANCHOR_FILL. `pixel` = tamanho de um pixel do
 * dispositivo em unidades do palco. O branco do miolo é do desenho do palco (opaco, cobre o preenchimento).
 * Alças de tangente: depois do caminho e antes das marcas dos pontos, uma linha de 1 px de tela do
 * ponto até a alça e, por cima, a marca 'selected' centrada na alça, na
 * mesma cor.
 */
export function drawSubselection(ctx: CanvasRenderingContext2D, view: SubselectionView, color: string, pixel: number): void {
  ctx.save();
  // Meio pixel para a direita e para baixo, como nos traços retos: a linha de 1 px cai numa coluna só.
  const half = pixel / 2;
  ctx.strokeStyle = color;
  ctx.lineWidth = pixel;
  ctx.beginPath();
  for (const s of view.segments) {
    ctx.moveTo(s.a[0] + half, s.a[1] + half);
    if (s.line) ctx.lineTo(s.b[0] + half, s.b[1] + half);
    else ctx.quadraticCurveTo(s.c[0] + half, s.c[1] + half, s.b[0] + half, s.b[1] + half);
  }
  for (const h of view.handles) {
    ctx.moveTo(h.anchor[0] + half, h.anchor[1] + half);
    ctx.lineTo(h.handle[0] + half, h.handle[1] + half);
  }
  ctx.stroke();
  const size = ANCHOR_SIZE_PX;
  const reach = Math.floor(size / 2);
  const marks = [...view.handles.map((h) => ({ point: h.handle, mark: 'selected' as const })), ...view.anchors];
  for (const { point, mark } of marks) {
    // Pixel de tela que contém o ponto; a marca fica centrada nele.
    const left = (Math.floor(point[0] / pixel + 1e-6) - reach) * pixel;
    const top = (Math.floor(point[1] / pixel + 1e-6) - reach) * pixel;
    const box = (dx: number, dy: number, w: number, h: number) => ctx.fillRect(left + dx * pixel, top + dy * pixel, w * pixel, h * pixel);
    if (mark === 'selected') {
      ctx.fillStyle = color;
      box(1, 0, size - 2, size);
      box(0, 1, size, size - 2);
    } else if (mark === 'between') {
      const [cx, cy] = [left + (size / 2) * pixel, top + (size / 2) * pixel];
      ctx.beginPath();
      ctx.arc(cx, cy, (size / 2) * pixel, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(cx, cy, (size / 2 - 1) * pixel, 0, Math.PI * 2);
      ctx.fillStyle = ANCHOR_FILL;
      ctx.fill();
    } else {
      ctx.fillStyle = color;
      box(0, 0, size, size);
      ctx.fillStyle = ANCHOR_FILL;
      box(1, 1, size - 2, size - 2);
    }
  }
  ctx.restore();
}

/**
 * Caminho da Pen sobre o pasteboard, em pixels de dispositivo (como `drawLassoPath`; `dpr` = pixels de dispositivo
 * por pixel de tela): trechos e elástico em 1 px de tela na cor `color`, alças com a linha de 1 px e a marca
 * 'selected' 5×5 na ponta, e as marcas dos pontos 5×5 (ANCHOR_SIZE_PX): 'circle' vazado, 'square' vazado (miolo
 * ANCHOR_FILL), 'filled' cheio e 'lone' (círculo vazado em PEN_LONE_POINT_COLOR). `toScreen` leva do documento
 * para os pixels da camada.
 */
export function drawPenPath(ctx: CanvasRenderingContext2D, view: PenView, color: string, toScreen: (p: Point) => Point, dpr: number): void {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const line = Math.max(1, Math.round(dpr));
  // A linha de 1 px cai no meio do pixel: o ponto da tela vai para o centro da grade de pixels.
  const at = (p: Point): Point => {
    const [x, y] = toScreen(p);
    return [Math.floor(x) + line / 2, Math.floor(y) + line / 2];
  };
  ctx.strokeStyle = color;
  ctx.lineWidth = line;
  ctx.lineCap = 'butt';
  ctx.beginPath();
  for (const c of [...view.curves, ...(view.elastic ? [view.elastic] : [])]) {
    const [a, b, d, e] = c.map(at) as [Point, Point, Point, Point];
    ctx.moveTo(a[0], a[1]);
    ctx.bezierCurveTo(b[0], b[1], d[0], d[1], e[0], e[1]);
  }
  for (const h of view.handles) {
    const [a, b] = [at(h.anchor), at(h.handle)];
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
  }
  ctx.stroke();

  const size = ANCHOR_SIZE_PX * line;
  const reach = Math.floor(ANCHOR_SIZE_PX / 2) * line;
  const mark = (p: Point, kind: PenMark | 'handle') => {
    const [x, y] = toScreen(p);
    const [left, top] = [Math.floor(x) - reach, Math.floor(y) - reach];
    if (kind === 'handle' || kind === 'dot') {
      // Ponta da alça e o último ponto sem Show pen preview ('dot'): o ponto cheio de 5×5 com os cantos cortados.
      ctx.fillStyle = color;
      ctx.fillRect(left + line, top, size - 2 * line, size);
      ctx.fillRect(left, top + line, size, size - 2 * line);
    } else if (kind === 'filled') {
      ctx.fillStyle = color;
      ctx.fillRect(left, top, size, size);
    } else if (kind === 'square') {
      ctx.fillStyle = color;
      ctx.fillRect(left, top, size, size);
      ctx.fillStyle = ANCHOR_FILL;
      ctx.fillRect(left + line, top + line, size - 2 * line, size - 2 * line);
    } else {
      // 'circle' e 'lone': círculo vazado (o ponto sozinho em PEN_LONE_POINT_COLOR, de 4 px).
      const lone = kind === 'lone';
      const [cx, cy] = [left + size / 2, top + size / 2];
      const radius = (lone ? 2 : size / (2 * line)) * line;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fillStyle = lone ? PEN_LONE_POINT_COLOR : color;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(cx, cy, radius - line, 0, Math.PI * 2);
      ctx.fillStyle = ANCHOR_FILL;
      ctx.fill();
    }
  };
  for (const h of view.handles) mark(h.handle, 'handle');
  for (const m of view.marks) mark(m.point, m.mark);
  ctx.restore();
}

/**
 * As alças da Gradient Transform (gradientHandles) por cima de tudo, nos tamanhos de GRADIENT_HANDLE_PX × pixel (fixos na tela):
 * linear: as duas retas de 1 px em GRADIENT_LINE_COLOR; radial: a elipse de 1 px em GRADIENT_CIRCLE_COLOR e o eixo em GRADIENT_AXIS_COLOR;
 * centro (círculo branco com contorno preto), largura (quadrado com seta para fora do eixo), tamanho (círculo com seta diagonal), giro
 * (círculo com ponta de seta) e foco (triângulo de ponta para baixo, girado com o eixo). Desenhos próprios.
 */
export function drawGradientHandles(ctx: CanvasRenderingContext2D, h: GradientHandles, pixel: number): void {
  const half = pixel / 2;
  const at = (p: Point): Point => [p[0] + half, p[1] + half];
  ctx.save();
  ctx.lineWidth = pixel;
  const line = (a: Point, b: Point, color: string) => {
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.moveTo(...at(a));
    ctx.lineTo(...at(b));
    ctx.stroke();
  };
  if (h.kind === 'linear') {
    for (const [a, b] of h.lines) line(a, b, GRADIENT_LINE_COLOR);
  } else {
    if (h.ellipse) {
      ctx.strokeStyle = GRADIENT_CIRCLE_COLOR;
      ctx.beginPath();
      for (let i = 0; i <= 96; i++) {
        const t = (i / 96) * Math.PI * 2;
        const p = at(applyMatrix(h.ellipse, [GRADIENT_HALF_PX * Math.cos(t), GRADIENT_HALF_PX * Math.sin(t)]));
        if (i === 0) ctx.moveTo(p[0], p[1]);
        else ctx.lineTo(p[0], p[1]);
      }
      ctx.stroke();
    }
    line(h.lines[0]![0], h.lines[0]![1], GRADIENT_AXIS_COLOR);
  }
  const perp: Point = [-h.axis[1], h.axis[0]];
  const circle = (c: Point, diameter: number) => {
    ctx.beginPath();
    ctx.arc(...at(c), (diameter / 2 - 0.5) * pixel, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff'; // doc-color
    ctx.fill();
    ctx.strokeStyle = '#000000'; // doc-color
    ctx.stroke();
  };
  /** Seta de `from` a `to` (px de tela × pixel), com a ponta aberta. */
  const arrow = (c: Point, dir: Point, len: number) => {
    const tip: Point = [c[0] + dir[0] * len * pixel, c[1] + dir[1] * len * pixel];
    const side: Point = [-dir[1], dir[0]];
    ctx.strokeStyle = '#000000'; // doc-color
    ctx.beginPath();
    ctx.moveTo(...at(c));
    ctx.lineTo(...at(tip));
    ctx.moveTo(...at([tip[0] - dir[0] * 2 * pixel + side[0] * 2 * pixel, tip[1] - dir[1] * 2 * pixel + side[1] * 2 * pixel]));
    ctx.lineTo(...at(tip));
    ctx.lineTo(...at([tip[0] - dir[0] * 2 * pixel - side[0] * 2 * pixel, tip[1] - dir[1] * 2 * pixel - side[1] * 2 * pixel]));
    ctx.stroke();
  };
  // Largura: quadrado de 11 px alinhado ao eixo, com a seta para fora.
  {
    const s = (GRADIENT_HANDLE_PX.width / 2) * pixel;
    const corner = (a: number, b: number): Point => at([h.width[0] + h.axis[0] * a * s + perp[0] * b * s, h.width[1] + h.axis[1] * a * s + perp[1] * b * s]);
    ctx.beginPath();
    ctx.moveTo(...corner(-1, -1));
    ctx.lineTo(...corner(1, -1));
    ctx.lineTo(...corner(1, 1));
    ctx.lineTo(...corner(-1, 1));
    ctx.closePath();
    ctx.fillStyle = '#ffffff'; // doc-color
    ctx.fill();
    ctx.strokeStyle = '#000000'; // doc-color
    ctx.stroke();
    arrow(h.width, h.axis, 3.5);
  }
  if (h.size) {
    circle(h.size, GRADIENT_HANDLE_PX.size);
    const d = unitOf([h.size[0] - h.center[0], h.size[1] - h.center[1]]);
    arrow(h.size, d, 3);
  }
  circle(h.rotate, GRADIENT_HANDLE_PX.rotate);
  {
    const d = unitOf([-(h.rotate[1] - h.center[1]), h.rotate[0] - h.center[0]]);
    arrow([h.rotate[0] - d[0] * 3 * pixel, h.rotate[1] - d[1] * 3 * pixel], d, 6);
  }
  circle(h.center, GRADIENT_HANDLE_PX.center);
  if (h.focal) {
    const T = FOCAL_TRIANGLE_PX;
    const corner = (a: number, b: number): Point => at([h.focal![0] + h.axis[0] * a * pixel + perp[0] * b * pixel, h.focal![1] + h.axis[1] * a * pixel + perp[1] * b * pixel]);
    ctx.beginPath();
    ctx.moveTo(...corner(0, -T.gap));
    ctx.lineTo(...corner(-T.halfWidth, -(T.gap + T.height)));
    ctx.lineTo(...corner(T.halfWidth, -(T.gap + T.height)));
    ctx.closePath();
    ctx.fillStyle = '#ffffff'; // doc-color
    ctx.fill();
    ctx.strokeStyle = '#000000'; // doc-color
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * As alças do ladrilho de um preenchimento de bitmap (Gradient Transform): a moldura de 1 px em GRADIENT_AXIS_COLOR e as sete alças brancas com contorno preto, de
 * BITMAP_HANDLE_PX de lado: centro e giro (círculos), tamanho (círculo com a seta na diagonal), largura e altura (quadrados com a seta no eixo) e as duas
 * inclinações (barras ao longo da borda, com a seta no sentido dela). Giram com os eixos do ladrilho. Desenhos próprios.
 */
export function drawBitmapHandles(ctx: CanvasRenderingContext2D, h: BitmapHandles, pixel: number): void {
  const half = pixel / 2;
  const at = (p: Point): Point => [p[0] + half, p[1] + half];
  const [u, v] = [h.axisU, h.axisV];
  ctx.save();
  ctx.lineWidth = pixel;
  ctx.strokeStyle = GRADIENT_AXIS_COLOR;
  ctx.beginPath();
  h.frame.forEach((p, i) => (i === 0 ? ctx.moveTo(...at(p)) : ctx.lineTo(...at(p))));
  ctx.closePath();
  ctx.stroke();
  const on = (c: Point, a: number, b: number): Point => at([c[0] + (u[0] * a + v[0] * b) * pixel, c[1] + (u[1] * a + v[1] * b) * pixel]);
  const paint = () => {
    ctx.fillStyle = '#ffffff'; // doc-color
    ctx.fill();
    ctx.strokeStyle = '#000000'; // doc-color
    ctx.stroke();
  };
  const circle = (c: Point, diameter: number) => {
    ctx.beginPath();
    ctx.arc(...at(c), (diameter / 2 - 0.5) * pixel, 0, Math.PI * 2);
    paint();
  };
  const box = (c: Point, w: number, hh: number) => {
    ctx.beginPath();
    ctx.moveTo(...on(c, -w / 2, -hh / 2));
    ctx.lineTo(...on(c, w / 2, -hh / 2));
    ctx.lineTo(...on(c, w / 2, hh / 2));
    ctx.lineTo(...on(c, -w / 2, hh / 2));
    ctx.closePath();
    paint();
  };
  /** Seta de `c` na direção (a, b) dos eixos do ladrilho, de `len` px de tela, com a ponta aberta. */
  const arrow = (c: Point, a: number, b: number, len: number) => {
    const [ta, tb] = [a * len, b * len];
    ctx.strokeStyle = '#000000'; // doc-color
    ctx.beginPath();
    ctx.moveTo(...on(c, -ta / 2, -tb / 2));
    ctx.lineTo(...on(c, ta / 2, tb / 2));
    // A ponta: dois traços de 2 px para trás, abertos para os lados.
    const [sa, sb] = [-b, a];
    ctx.moveTo(...on(c, ta / 2 - a * 2 + sa * 2, tb / 2 - b * 2 + sb * 2));
    ctx.lineTo(...on(c, ta / 2, tb / 2));
    ctx.lineTo(...on(c, ta / 2 - a * 2 - sa * 2, tb / 2 - b * 2 - sb * 2));
    ctx.stroke();
  };
  const P = BITMAP_HANDLE_PX;
  box(h.skewH, P.skewH, 5);
  arrow(h.skewH, 1, 0, P.skewH - 4);
  box(h.skewV, 5, P.skewV);
  arrow(h.skewV, 0, 1, P.skewV - 4);
  box(h.width, P.width, P.width);
  arrow(h.width, 1, 0, P.width - 4);
  box(h.height, P.height, P.height);
  arrow(h.height, 0, 1, P.height - 4);
  circle(h.size, P.size);
  arrow(h.size, Math.SQRT1_2, -Math.SQRT1_2, P.size - 3);
  circle(h.rotate, P.rotate);
  circle(h.center, P.center);
  ctx.restore();
}

const unitOf = (v: Point): Point => {
  const len = Math.hypot(v[0], v[1]);
  return len < 1e-9 ? [1, 0] : [v[0] / len, v[1] / len];
};

/**
 * O campo em edição. A caixa preta de 1 px com os quadradinhos pretos cheios nos três cantos e a alça no de cima à direita (redonda = cresce,
 * quadrada vazada = largura fixa), o trecho escolhido (fundo preto, letras brancas: o campo redesenhado em branco e recortado nos retângulos), o
 * cursor (linha preta de 1 px de tela da altura da linha, sem piscar) e o texto em composição (sublinhado, fora do documento). O preto é desenho
 * do palco, como o do `drawTextElement`, não cor da interface. Em coordenadas do palco; `pixel` = 1 / zoom.
 */
export function drawTextEditing(
  ctx: CanvasRenderingContext2D,
  element: GroupElement,
  layout: TextLayout,
  env: FontEnvironment,
  range: readonly [number, number],
  composing: string,
  pixel: number,
): void {
  const field = element.text;
  const marks = textEditMarks(element);
  if (!field || !marks) return;
  const m = element.matrix ?? IDENTITY;
  const screen = ctx.getTransform();
  const stage: Matrix = { a: screen.a, b: screen.b, c: screen.c, d: screen.d, tx: screen.e, ty: screen.f };
  // O trecho: fundo preto e, por cima, as letras do campo em branco, só dentro dos retângulos.
  const rects = selectionRects(field, layout, env, range[0], range[1]);
  if (rects.length > 0) {
    ctx.save();
    ctx.transform(m.a, m.b, m.c, m.d, m.tx, m.ty);
    ctx.fillStyle = '#000000'; // doc-color
    ctx.beginPath();
    for (const r of rects) ctx.rect(r.minX, r.minY, r.maxX - r.minX, r.maxY - r.minY);
    ctx.fill();
    ctx.restore();
    ctx.save();
    ctx.transform(m.a, m.b, m.c, m.d, m.tx, m.ty);
    ctx.beginPath();
    for (const r of rects) ctx.rect(r.minX, r.minY, r.maxX - r.minX, r.maxY - r.minY);
    ctx.restore();
    ctx.save();
    ctx.clip();
    drawTextElement(ctx, { ...element, text: { ...field, runs: field.runs.map((run) => ({ ...run, fillColor: '#ffffff' })) } }); // doc-color
    ctx.restore();
  }
  // O cursor: 1 px de tela, na linha do cursor.
  if (range[0] === range[1]) {
    const c = caretBox(field, layout, env, range[1]);
    const [x0, y0] = applyMatrix(m, [c.x, c.top]);
    const [, y1] = applyMatrix(m, [c.x, c.bottom]);
    ctx.fillStyle = '#000000'; // doc-color
    ctx.fillRect(Math.floor(x0 / pixel) * pixel, y0, pixel, y1 - y0);
    if (composing !== '') {
      const run = field.runs[0]!;
      ctx.save();
      ctx.font = `${run.size}px "${run.face}"`;
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(composing, x0 + pixel, y1 - (c.bottom - c.top) * 0.2);
      ctx.fillRect(x0 + pixel, y1 - pixel, ctx.measureText(composing).width, pixel);
      ctx.restore();
    }
  }
  // A caixa, os quadradinhos e a alça.
  strokeQuad(ctx, marks.box, '#000000', pixel); // doc-color
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#000000'; // doc-color
  const half = Math.floor(TEXT_CORNER_SQUARE_PX / 2);
  for (const corner of marks.corners) {
    const [x, y] = applyMatrix(stage, corner);
    ctx.fillRect(Math.floor(x) - half, Math.floor(y) - half, TEXT_CORNER_SQUARE_PX, TEXT_CORNER_SQUARE_PX);
  }
  const [hx, hy] = applyMatrix(stage, marks.handle);
  ctx.fillStyle = '#ffffff'; // doc-color
  ctx.strokeStyle = '#000000'; // doc-color
  ctx.lineWidth = 1;
  if (marks.kind === 'round') {
    ctx.beginPath();
    ctx.arc(Math.floor(hx) + 0.5, Math.floor(hy) + 0.5, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (marks.kind === 'scroll') {
    // O campo rolável (Scrollable) tem a alça de baixo à direita como um quadrado preto cheio.
    ctx.fillStyle = '#000000'; // doc-color
    ctx.fillRect(Math.floor(hx) - 4, Math.floor(hy) - 4, 9, 9);
  } else {
    ctx.fillRect(Math.floor(hx) - 4, Math.floor(hy) - 4, 9, 9);
    ctx.strokeRect(Math.floor(hx) - 3.5, Math.floor(hy) - 3.5, 8, 8);
  }
  ctx.restore();
}

