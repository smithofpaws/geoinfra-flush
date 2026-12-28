// O SVG do quadro. O SVG não existe no original: sem referência, o critério é o Chromium dar os mesmos pixels do PNG exportado (tolerância
// nas bordas) e o arquivo guardar formas vetoriais. Mapeia o que o drawShape.ts desenha no canvas com as mesmas funções do core: um caminho por
// preenchimento e por lote de traço, alfa, gradientes em userSpaceOnUse, `<g transform>` para grupos e instâncias, o Color Effect aplicado às cores e as
// máscaras como clipPath. Puro: o mesmo documento dá o mesmo texto.

import { compose, IDENTITY, isIdentity, type Matrix } from './affine';
import { parseColor } from './color';
import { applyColorEffects } from './colorEffect';
import type { FrameContent, FrameElement } from './document';
import { exportMaskRoles, exportShownLayer, exportTimeline, type ExportSource } from './exportImage';
import { childInsideLayer, rasterOf } from './filterRaster';
import { segmentBounds, type Box, type Point, type Segment } from './geometry';
import { gradientCanvasStops, gradientSpan, GRADIENT_HALF_PX, linearAxis, overflowScale, radialCircle, type Gradient } from './gradient';
import { isEmptyInstance, isLoopBlank } from './group';
import { convertHatchSource } from './hatchConvert';
import { isFolder } from './layers';
import { maskClipAt, isTweenPart } from './mask';
import { roughPaint } from './roughStroke';
import { fillLoops, isRoughPattern, strokeCap, strokeJoin, strokeMiter, strokePaintOf, type Fill, type Shape, type Stroke } from './shape';
import { isTweenFrame, type TweenFrame } from './shapeTween';
import { strokeBatches, type StrokeBatch } from './strokePaint';
import { textOutline } from './text/breakApart';
import { fieldBox } from './text/field';
import type { FontEnvironment } from './text/fonts';
import { isHairline, strokeMarks, strokeScaleFactor } from './strokeStyle';

/** Número no SVG: até 4 casas (6 nos a–d das matrizes), sem zeros à direita, sem "-0". */
export function svgNumber(v: number, decimals = 4): string {
  const s = v.toFixed(decimals);
  const trimmed = s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
  return trimmed === '-0' ? '0' : trimmed;
}

const num = (v: number) => svgNumber(v);
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const point = (p: Point) => `${num(p[0])} ${num(p[1])}`;

/** O caminho de um laço: M, L e Q (fechado se pedido). */
function loopPath(loop: readonly Segment[], close: boolean): string {
  const first = loop[0];
  if (!first) return '';
  let d = `M${point(first.a)}`;
  for (const s of loop) d += s.line ? `L${point(s.b)}` : `Q${point(s.c)} ${point(s.b)}`;
  return close ? `${d}Z` : d;
}

const boxOf = (segs: readonly Segment[]): Box | null => {
  let box: Box | null = null;
  for (const s of segs) {
    const b = segmentBounds(s);
    box = box ? { minX: Math.min(box.minX, b.minX), minY: Math.min(box.minY, b.minY), maxX: Math.max(box.maxX, b.maxX), maxY: Math.max(box.maxY, b.maxY) } : b;
  }
  return box;
};

const grown = (b: Box, by: number): Box => ({ minX: b.minX - by, minY: b.minY - by, maxX: b.maxX + by, maxY: b.maxY + by });

/** O que a pintura de um caminho leva: o atributo de cor (hex ou url) e a opacidade. */
interface Paint {
  readonly color: string;
  readonly opacity: number;
}

const rgbaStop = /^rgba\((\d+),(\d+),(\d+),([\d.eE+-]+)\)$/;

class Writer {
  video?: SvgVideoPicture | undefined;
  readonly defs: string[] = [];
  private nextGradient = 1;
  private nextClip = 1;

  /** `idPrefix`: vários quadros num SVG/HTML só (a impressão) não repetem ids de gradiente nem de clipPath. */
  constructor(
    private readonly idPrefix = '',
    /** Com o ambiente de fontes o texto sai em contornos; sem ele (a impressão) o texto não sai. */
    readonly fonts?: FontEnvironment,
  ) {}

  gradientId(): string {
    return `${this.idPrefix}g${this.nextGradient++}`;
  }
  clipId(): string {
    return `${this.idPrefix}mask-${this.nextClip++}`;
  }

  /** A pintura de `fill` sobre a caixa `box` (px do espaço do caminho): cor sólida ou um gradiente em <defs>. */
  paint(fill: Fill, box: Box | null): Paint {
    const g = fill.gradient;
    if (!g || !box) {
      const c = parseColor(fill.color) ?? { r: 0, g: 0, b: 0, a: 255 };
      return { color: hex(c), opacity: c.a / 255 };
    }
    const id = this.gradientId();
    const def = gradientDef(id, g, box);
    if (!def) {
      const c = parseColor(fill.color) ?? { r: 0, g: 0, b: 0, a: 255 };
      return { color: hex(c), opacity: c.a / 255 };
    }
    this.defs.push(def);
    return { color: `url(#${id})`, opacity: 1 };
  }
}

const hex = (c: { r: number; g: number; b: number }): string => '#' + [c.r, c.g, c.b].map((v) => v.toString(16).padStart(2, '0')).join('');

function stopsMarkup(g: Gradient, from: number, to: number): string {
  return gradientCanvasStops(g, from, to)
    .map((s) => {
      const m = rgbaStop.exec(s.color);
      if (!m) return '';
      const op = Number(m[4]);
      return `<stop offset="${svgNumber(s.offset, 5)}" stop-color="${hex({ r: Number(m[1]), g: Number(m[2]), b: Number(m[3]) })}"${op < 1 ? ` stop-opacity="${svgNumber(op, 5)}"` : ''}/>`;
    })
    .join('');
}

/** <linearGradient> ou <radialGradient> em userSpaceOnUse, com as paradas do core (já trazem Linear RGB, Repeat e Reflect). null = sem eixo: cor sólida. */
function gradientDef(id: string, g: Gradient, box: Box): string | null {
  const { from, to } = gradientSpan(g, box);
  if (g.kind === 'linear') {
    const axis = linearAxis(g);
    if (!axis) return null;
    const at = (s: number): Point => [axis.p0[0] + s * (axis.p1[0] - axis.p0[0]), axis.p0[1] + s * (axis.p1[1] - axis.p0[1])];
    const [a, b] = [at(from), at(to)];
    return `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${num(a[0])}" y1="${num(a[1])}" x2="${num(b[0])}" y2="${num(b[1])}">${stopsMarkup(g, from, to)}</linearGradient>`;
  }
  const circle = g.focalPoint ? null : radialCircle(g);
  if (circle) {
    const r = circle.radius;
    return `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${num(circle.center[0])}" cy="${num(circle.center[1])}" r="${num(to * r)}" fr="${num(from * r)}">${stopsMarkup(g, from, to)}</radialGradient>`;
  }
  // Elipse ou foco: o gradiente é pintado no espaço dele (o quadrado de ±819,2) com a matriz em gradientTransform.
  const k = overflowScale(g);
  const m = g.matrix;
  const fx = (GRADIENT_HALF_PX * (g.focalPoint ?? 0)) / 255;
  const matrix = `matrix(${[m.a * k, m.b * k, m.c * k, m.d * k].map((v) => svgNumber(v, 6)).join(' ')} ${num(m.tx * k)} ${num(m.ty * k)})`;
  return `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" gradientTransform="${matrix}" cx="${num(fx * (1 - to))}" cy="0" r="${num(GRADIENT_HALF_PX * to)}" fx="${num(fx)}" fy="0" fr="0">${stopsMarkup(g, 0, to)}</radialGradient>`;
}

const fillAttrs = (p: Paint) => `fill="${p.color}"${p.opacity < 1 ? ` fill-opacity="${svgNumber(p.opacity, 5)}"` : ''}`;
const strokeAttrs = (p: Paint) => `stroke="${p.color}"${p.opacity < 1 ? ` stroke-opacity="${svgNumber(p.opacity, 5)}"` : ''}`;

/** Onde o conteúdo está: a matriz acumulada dos grupos de fora e se há uma instância no caminho (o Scale do traço só vale nelas). */
interface Place {
  readonly matrix: Matrix;
  readonly inInstance: boolean;
}

const detRoot = (m: Matrix): number => Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));

/** A espessura do traço nas coordenadas locais: a de desenho (Scale só em instância) compensada pela escala da matriz acumulada (o traço não escala). */
function localWidth(stroke: Stroke, at: Place): number {
  const drawn = at.inInstance ? stroke.thickness * Math.abs(strokeScaleFactor(stroke.scale ?? 'normal', at.matrix)) : stroke.thickness;
  const root = detRoot(at.matrix);
  return root > 1e-9 ? drawn / root : drawn;
}

function strokeStyle(stroke: Stroke): string {
  const cap = strokeCap(stroke);
  return `stroke-linecap="${cap === 'none' ? 'butt' : cap}" stroke-linejoin="${strokeJoin(stroke)}" stroke-miterlimit="${num(strokeMiter(stroke))}"`;
}

function fillsMarkup(w: Writer, shape: Shape, rule: 'nonzero' | 'evenodd'): string {
  let out = '';
  for (const { fill, loops } of fillLoops(shape)) {
    const d = loops.map((l) => loopPath(l, true)).join('');
    if (d) out += `<path d="${d}" ${fillAttrs(w.paint(fill, fill.gradient ? boxOf(loops.flat()) : null))} fill-rule="${fill.evenOdd ? 'evenodd' : rule}"/>`;
  }
  return out;
}

function roughMarkup(w: Writer, shape: Shape, batch: StrokeBatch, at: Place): string {
  const { stroke, chains } = batch;
  const paint = roughPaint(shape, batch, 1);
  const box = stroke.gradient ? boxOf(chains.flatMap((c) => c.edges.map((e) => e.seg))) : null;
  const p = w.paint(strokePaintOf(stroke), box && grown(box, stroke.thickness / 2));
  let out = '';
  if (paint.discs.length) {
    const d = paint.discs.map((c) => `M${num(c.center[0] - c.r)} ${num(c.center[1])}A${num(c.r)} ${num(c.r)} 0 1 0 ${num(c.center[0] + c.r)} ${num(c.center[1])}A${num(c.r)} ${num(c.r)} 0 1 0 ${num(c.center[0] - c.r)} ${num(c.center[1])}Z`).join('');
    out += `<path d="${d}" ${fillAttrs(p)}/>`;
  }
  if (paint.lines.length) {
    const d = paint.lines.map((l) => l.points.map((q, k) => `${k === 0 ? 'M' : 'L'}${point(q)}`).join('')).join('');
    const root = detRoot(at.matrix);
    const width = root > 1e-9 ? paint.lineWidth / root : paint.lineWidth;
    out += `<path d="${d}" fill="none" ${strokeAttrs(p)} stroke-width="${num(width)}" stroke-linecap="${paint.cap}" stroke-linejoin="${paint.join}" stroke-miterlimit="${num(strokeMiter(stroke))}"/>`;
  }
  return out;
}

function strokesMarkup(w: Writer, shape: Shape, at: Place): string {
  let out = '';
  for (const batch of strokeBatches(shape)) {
    const { stroke, chains } = batch;
    if (isRoughPattern(stroke.pattern)) {
      out += roughMarkup(w, shape, batch, at);
      continue;
    }
    const box = stroke.gradient ? boxOf(chains.flatMap((c) => c.edges.map((e) => e.seg))) : null;
    const paint = w.paint(strokePaintOf(stroke), box && grown(box, stroke.thickness / 2));
    const width = localWidth(stroke, at);
    if (stroke.pattern?.kind === 'dotted') {
      // Um ponto é um círculo de diâmetro = espessura (nas coordenadas locais; a matriz do grupo o leva).
      const r = stroke.thickness / 2;
      const d = chains
        .flatMap((chain) => strokeMarks(chain, stroke).dots)
        .map((dot) => `M${num(dot.center[0] - r)} ${num(dot.center[1])}A${num(r)} ${num(r)} 0 1 0 ${num(dot.center[0] + r)} ${num(dot.center[1])}A${num(r)} ${num(r)} 0 1 0 ${num(dot.center[0] - r)} ${num(dot.center[1])}Z`)
        .join('');
      if (d) out += `<path d="${d}" ${fillAttrs(paint)}/>`;
      continue;
    }
    if (stroke.pattern?.kind === 'dashed') {
      const d = chains
        .flatMap((chain) => strokeMarks(chain, stroke).dashes)
        .map((dash) => loopPath(dash.segs, false))
        .join('');
      if (d) out += `<path d="${d}" fill="none" ${strokeAttrs(paint)} stroke-width="${num(width)}" stroke-linecap="round" stroke-linejoin="round" stroke-miterlimit="${num(strokeMiter(stroke))}"/>`;
      continue;
    }
    const d = chains.map((c) => loopPath(c.edges.map((e) => e.seg), c.closed)).join('');
    const sized = isHairline(stroke) ? 'stroke-width="1" vector-effect="non-scaling-stroke"' : `stroke-width="${num(width)}"`;
    out += `<path d="${d}" fill="none" ${strokeAttrs(paint)} ${sized} ${strokeStyle(stroke)}/>`;
  }
  return out;
}

const matrixAttr = (m: Matrix): string => `matrix(${[m.a, m.b, m.c, m.d].map((v) => svgNumber(v, 6)).join(' ')} ${num(m.tx)} ${num(m.ty)})`;

/** A imagem (data URL) do quadro que um elemento de vídeo mostra, sem a matriz dele; null = não sai. */
export type SvgVideoPicture = (element: FrameElement) => string | null;

function shapeMarkup(w: Writer, shape: Shape, at: Place): string {
  return fillsMarkup(w, shape, 'nonzero') + strokesMarkup(w, shape, at);
}

/** O campo de texto como forma: a borda do Dynamic/Input (retângulo branco com linha preta de 1 px) por baixo das letras em contornos (um caminho por cor). */
function textMarkup(w: Writer, e: FrameElement, at: Place): string {
  const field = e.text!;
  let out = '';
  if (field.border && field.textType !== 'static') {
    const b = fieldBox(field);
    out += `<rect x="${num(b.minX)}" y="${num(b.minY)}" width="${num(b.maxX - b.minX)}" height="${num(b.maxY - b.minY)}" fill="#ffffff" stroke="#000000" stroke-width="1"/>`;
  }
  return out + shapeMarkup(w, textOutline({ ...e, matrix: undefined }, w.fonts!), at);
}

function tweenMarkup(w: Writer, frame: TweenFrame, at: Place): string {
  let out = '';
  for (const { fill, loops } of frame.fills) {
    const d = loops.map((l) => loopPath(l as readonly Segment[], true)).join('');
    if (d) out += `<path d="${d}" ${fillAttrs(w.paint(fill, fill.gradient ? boxOf(loops.flat() as Segment[]) : null))} fill-rule="evenodd"/>`;
  }
  return out + strokesMarkup(w, frame.strokes, at);
}

/** Os elementos de um nível: o Color Effect já aplicado (uma vez, na lista da camada), cada um com o próprio `<g transform>`. */
function elementsMarkup(w: Writer, elements: readonly FrameElement[], at: Place, insideLayer: boolean, effects: boolean): string {
  const visible = elements.some(isLoopBlank) ? elements.filter((e) => !isLoopBlank(e)) : elements;
  let out = '';
  for (const e of effects ? applyColorEffects(visible) : visible) {
    // Símbolo vazio (o circulinho do palco) e instância que só existe como raster de Alpha/Erase fora de um Layer não saem.
    // O vídeo embutido só sai onde quem pede dá a imagem dele (a impressão); o SVG exportado não o leva.
    if (e.video) {
      const picture = w.video?.(e);
      if (!picture) continue;
      const image = `<image width="${num(e.video.width)}" height="${num(e.video.height)}" preserveAspectRatio="none" href="${picture}"/>`;
      out += e.matrix && !isIdentity(e.matrix) ? `<g transform="${matrixAttr(e.matrix)}">${image}</g>` : `<g>${image}</g>`;
      continue;
    }
    if (isEmptyInstance(e) || rasterOf(e, insideLayer) === 'skip') continue;
    const inner: Place = { matrix: e.matrix ? compose(at.matrix, e.matrix) : at.matrix, inInstance: at.inInstance || e.instance !== undefined };
    const body = (e.text && w.fonts ? textMarkup(w, e, inner) : '') + shapeMarkup(w, e.shape, inner) + elementsMarkup(w, e.elements, inner, childInsideLayer(e, insideLayer), false);
    if (!body) continue;
    out += e.matrix && !isIdentity(e.matrix) ? `<g transform="${matrixAttr(e.matrix)}">${body}</g>` : `<g>${body}</g>`;
  }
  return out;
}

function contentMarkup(w: Writer, shown: FrameContent | TweenFrame): string {
  const at: Place = { matrix: IDENTITY, inInstance: false };
  if (isTweenFrame(shown)) return tweenMarkup(w, shown, at);
  return shapeMarkup(w, shown.shape, at) + elementsMarkup(w, shown.elements, at, false, true);
}

/** A silhueta da máscara como <clipPath>: nonzero nas formas e evenodd nos quadros de tween (as regras do drawMaskSilhouette). */
function clipPathMarkup(id: string, parts: readonly (Shape | TweenFrame)[]): string {
  const paths = parts.flatMap((part) => {
    if (isTweenPart(part)) return part.fills.map((f) => `<path clip-rule="evenodd" d="${f.loops.map((l) => loopPath(l as readonly Segment[], true)).join('')}"/>`);
    const loops = fillLoops(part as Shape);
    const d = loops.filter((f) => !f.fill.evenOdd).flatMap((f) => f.loops).map((l) => loopPath(l, true)).join('');
    // Cada cor marcada vai no próprio caminho par-ímpar.
    const own = loops.filter((f) => f.fill.evenOdd).map((f) => `<path clip-rule="evenodd" d="${f.loops.map((l) => loopPath(l, true)).join('')}"/>`);
    return [...(d || own.length === 0 ? [`<path clip-rule="nonzero" d="${d}"/>`] : []), ...own];
  });
  return `<clipPath id="${id}" clipPathUnits="userSpaceOnUse">${paths.join('')}</clipPath>`;
}

/**
 * O miolo do SVG de um quadro: os <defs> (gradientes e clipPaths, ids com o prefixo) e o corpo (uma <g> por camada), sem o <svg> em volta.
 * `exportSvg` embrulha isto; a impressão põe vários quadros num documento só, cada um com o seu prefixo.
 */
export function frameSvgParts(original: ExportSource, idPrefix: string, fonts?: FontEnvironment, video?: SvgVideoPicture): { readonly defs: string; readonly body: string } {
  // A hachura entra como o vetor recortado (o SVG e a impressão não têm hachura); sem hachura a fonte é a mesma.
  const source = convertHatchSource(original).source;
  const w = new Writer(idPrefix, fonts);
  w.video = video;
  const t = exportTimeline(source.timeline);
  const roles = exportMaskRoles(t);
  const clips = new Map<number, string | null>();
  let body = '';
  for (let i = t.layers.length - 1; i >= 0; i--) {
    const layer = t.layers[i]!;
    const role = roles[i]!;
    if (isFolder(layer) || !layer.visible || role.kind === 'hidden') continue;
    const shown = exportShownLayer(t, i, source.frame, source.library);
    if (!shown) continue;
    let inner = contentMarkup(w, shown);
    if (!inner) continue;
    if (role.kind === 'clipped') {
      if (!clips.has(role.mask)) {
        const clip = maskClipAt(t, role.mask, source.frame, source.library);
        if (clip) {
          const id = w.clipId();
          w.defs.push(clipPathMarkup(id, clip.parts));
          clips.set(role.mask, id);
        } else clips.set(role.mask, null);
      }
      const id = clips.get(role.mask);
      if (id) inner = `<g clip-path="url(#${id})">${inner}</g>`;
    }
    body += `<g data-layer="${esc(layer.name)}">${inner}</g>`;
  }
  return { defs: w.defs.length ? `<defs>${w.defs.join('')}</defs>` : '', body };
}

/** O SVG do quadro de `source` na área Full Document Size, sem fundo (escolha do Flush). Puro: o mesmo documento dá o mesmo texto. */
export function exportSvg(source: ExportSource, fonts?: FontEnvironment): string {
  let content: string;
  if (source.slide) {
    // O slide: cada tela no lugar dela, de baixo para cima, com um prefixo nos ids (duas telas podem repetir gradiente e máscara). A hachura é convertida uma vez para o slide todo.
    content = convertHatchSource(source)
      .source.slide!.map((part, n) => {
        const { defs, body } = frameSvgParts(part.source, `s${n + 1}-`, fonts);
        if (!body) return '';
        return defs + (isIdentity(part.matrix) ? `<g>${body}</g>` : `<g transform="${matrixAttr(part.matrix)}">${body}</g>`);
      })
      .join('');
  } else {
    const { defs, body } = frameSvgParts(source, '', fonts);
    content = defs + body;
  }
  const [W, H] = [num(source.width), num(source.height)];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${content}</svg>\n`;
}
