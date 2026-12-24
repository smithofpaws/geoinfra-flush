// O DXF do quadro (Export Image > AutoCAD DXF). Texto do formato R12 sem número de versão, CRLF e página 1252, só com POLYLINE e TEXT na camada 0: cada
// preenchimento vira o contorno (largura 1), cada traço um caminho com a largura da espessura, a curva vira trechos retos e o gradiente faixas. Uma unidade
// é um twip inteiro; o X é o do palco e o Y é medido do pé da caixa do conteúdo, para cima. Sem identificador nem data: a mesma cena dá os mesmos bytes.
// Puro: nada daqui muda o documento nem o Desfazer.

import { applyMatrix, compose, IDENTITY, type Matrix } from '../affine';
import { parseColor } from '../color';
import { applyColorEffects } from '../colorEffect';
import type { FrameContent, FrameElement } from '../document';
import { exportMaskRoles, exportShownLayer, exportTimeline, timelineContentBox, type ExportSource } from '../exportImage';
import { childInsideLayer, rasterOf } from '../filterRaster';
import { FIXED_ONE, gridApply, roundHalfUp } from '../fixedMatrix';
import type { Point, Segment } from '../geometry';
import { isEmptyInstance, isLoopBlank } from '../group';
import { convertHatchSource } from '../hatchConvert';
import { isFolder, isMask } from '../layers';
import { roughPaint } from '../roughStroke';
import { fillLoops, isRoughPattern, type Fill, type Shape, type Stroke } from '../shape';
import { isTweenFrame, type TweenFrame } from '../shapeTween';
import { strokeBatches } from '../strokePaint';
import { strokeMarks } from '../strokeStyle';
import type { FontEnvironment } from '../text/fonts';
import { nearestDxfColor } from './dxfColors';
import { dxfCurveFlattened, flattenDxfQuadratic, type DxfBand } from './dxfExportCurves';
import { dxfFillPaths, dxfGradientBands } from './dxfExportFill';
import { dxfTextLines } from './dxfExportText';

/** O lado (twips) da caixa de um documento vazio: 1 polegada. */
export const DXF_EMPTY_TWIPS = 1440;

/** A caixa do arquivo, em twips inteiros do palco: minX/maxX para o X, maxY = o pé (origem do Y), height = altura (extensão de cima). */
export interface DxfExtents {
  readonly minX: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly height: number;
}

const twip = (px: number): number => Math.round(px * 20);

/**
 * A caixa do arquivo: a do Minimum Image Area (todos os quadros, meio traço, camada escondida dentro, guia fora) com o bitmap pela caixa dele sem a posição e o
 * filtro esticando a caixa; o texto entra pela caixa do campo. Documento ou quadro sem nada: 1 polegada de cada lado. O tamanho do palco não entra.
 */
export function dxfExportExtents(original: ExportSource): DxfExtents {
  // A hachura entra como o vetor recortado: a caixa é a dos pedaços (o arquivo não tem hachura).
  const source = convertHatchSource(original).source;
  const box = timelineContentBox(source.timeline, source.library, { bitmapAtOrigin: true, filters: 'dxf', texts: true });
  if (!box) return { minX: 0, maxX: DXF_EMPTY_TWIPS, maxY: DXF_EMPTY_TWIPS, height: DXF_EMPTY_TWIPS };
  const [minY, maxY] = [twip(box.minY), twip(box.maxY)];
  return { minX: twip(box.minX), maxX: twip(box.maxX), maxY, height: maxY - minY };
}

/** Uma entidade do arquivo, já nas coordenadas dele (inteiros). */
export type DxfOutEntity =
  | { readonly kind: 'polyline'; readonly color: number; readonly width: number; readonly points: readonly (readonly [number, number])[] }
  | { readonly kind: 'text'; readonly color: number; readonly height: number; readonly x: number; readonly y: number; readonly rotation: number; readonly text: string };

/** O espaço do arquivo: o pé da caixa (origem do Y) e a caixa do conteúdo no palco (a faixa em que as curvas são achatadas). */
interface Space extends DxfBand {}

/** Onde o conteúdo está: a matriz acumulada dos grupos e instâncias de fora. */
interface Place {
  readonly matrix: Matrix;
}

const dxfPoint = (space: Space, stage: Point): Point => [twip(stage[0]), space.maxY - twip(stage[1])];

/**
 * O ponto do segmento levado pela matriz (a conta do original para um ponto de elemento) e passado ao arquivo. O y do arquivo o original conta com o sinal de y
 * trocado, cada produto arredondado à parte com a metade para cima nesse sentido: onde um produto cai num meio twip o y do palco sai um twip menor (o do
 * arquivo, um maior) do que a conta direta daria.
 */
function placed(space: Space, m: Matrix, p: Point): Point {
  if (m === IDENTITY) return dxfPoint(space, p);
  const [x, y] = [p[0] * 20, p[1] * 20];
  const flipped = roundHalfUp((-roundHalfUp(m.b * FIXED_ONE) * x) / FIXED_ONE) + roundHalfUp((-roundHalfUp(m.d * FIXED_ONE) * y) / FIXED_ONE) - roundHalfUp(m.ty * 20);
  return [twip(gridApply(m, p)[0]), space.maxY + flipped];
}

/** Os pontos do segmento depois de `a` até `b`: a reta é o ponto `b`; a curva vira trechos retos se cai na faixa achatada, senão só a corda. */
function segmentPoints(seg: Segment, m: Matrix, space: Space): Point[] {
  const b = placed(space, m, seg.b);
  if (seg.line) return [b];
  const a = placed(space, m, seg.a);
  const c = placed(space, m, seg.c);
  return dxfCurveFlattened([a, c, b], m, space) ? flattenDxfQuadratic(a, c, b) : [b];
}

/** Os vértices de um laço (sem repetir o primeiro no fim) na ordem em que o motor o guarda, e de cada um se é âncora (ponta de segmento) ou ponto do achatamento. */
function loopTrace(loop: readonly Segment[], m: Matrix, space: Space): { readonly points: Point[]; readonly anchors: boolean[] } {
  const points: Point[] = [placed(space, m, loop[0]!.a)];
  const anchors = [true];
  for (const seg of loop) {
    const next = segmentPoints(seg, m, space);
    points.push(...next);
    anchors.push(...next.map((_, i) => i === next.length - 1));
  }
  const [first, last] = [points[0]!, points[points.length - 1]!];
  if (points.length > 1 && first[0] === last[0] && first[1] === last[1]) {
    points.pop();
    anchors.pop();
  }
  return { points, anchors };
}

const loopVertices = (loop: readonly Segment[], m: Matrix, space: Space): Point[] => loopTrace(loop, m, space).points;

const isTransparent = (color: string): boolean => parseColor(color)?.a === 0;

/** A espessura em twips: a do traço, sem a escala da instância (o original grava a espessura do traço mesmo com a forma ampliada). */
function strokeWidth(stroke: Stroke): number {
  return Math.max(0, twip(stroke.thickness));
}

/** O círculo de `n` lados centrado em `center` (px do palco), no sentido do motor, fechado: o ponteiro do pontilhado e do stipple. */
function disc(center: Point, radius: number, sides: number, m: Matrix, space: Space): Point[] {
  const points: Point[] = [];
  for (let k = 0; k <= sides; k++) {
    const angle = ((k % sides) * 2 * Math.PI) / sides;
    points.push(placed(space, m, [center[0] + radius * Math.cos(angle), center[1] + radius * Math.sin(angle)]));
  }
  return points;
}

class Collector {
  readonly entities: DxfOutEntity[] = [];

  constructor(
    readonly space: Space,
    readonly fonts: FontEnvironment,
  ) {}

  polyline(color: string, width: number, points: readonly Point[]): void {
    if (points.length < 2) return;
    this.entities.push({ kind: 'polyline', color: nearestDxfColor(color), width, points });
  }

  fills(loops: readonly (readonly Segment[])[], fill: Fill, at: Place): void {
    const traces = loops.map((l) => loopTrace(l, at.matrix, this.space));
    const paths = dxfFillPaths(traces.map((x) => x.points), traces.map((x) => x.anchors));
    if (!fill.gradient) {
      for (const path of paths) this.polyline(fill.color, 1, path);
      return;
    }
    // O gradiente vira faixas; o eixo dele é conta de ponto flutuante (sem a grade de twips), só os cortes caem na grade.
    const exact = (p: Point): Point => {
      const q = at.matrix === IDENTITY ? p : applyMatrix(at.matrix, p);
      return [q[0] * 20, this.space.maxY - q[1] * 20];
    };
    for (const band of dxfGradientBands(fill, paths, exact)) for (const path of band.paths) this.polyline(band.color, 1, path);
  }

  shape(shape: Shape, at: Place): void {
    // O bitmap e a hachura (a amostra transparente) não saem no DXF.
    for (const { fill, loops } of fillLoops(shape)) if (!fill.bitmap && !fill.hatch) this.fills(loops, fill, at);
    this.strokes(shape, at);
  }

  strokes(shape: Shape, at: Place): void {
    const m = at.matrix;
    for (const batch of strokeBatches(shape)) {
      const { stroke, chains } = batch;
      if (isTransparent(stroke.color)) continue;
      const pattern = stroke.pattern;
      if (pattern?.kind === 'dashed') continue;
      const width = strokeWidth(stroke);
      if (pattern?.kind === 'dotted') {
        for (const chain of chains) for (const dot of strokeMarks(chain, stroke).dots) this.polyline(stroke.color, 1, disc(dot.center, stroke.thickness / 2, 8, m, this.space));
        continue;
      }
      if (isRoughPattern(pattern)) {
        const paint = roughPaint(shape, batch, 0.05);
        const lineWidth = pattern.kind === 'ragged' ? width : Math.max(1, twip(paint.lineWidth));
        for (const line of paint.lines) this.polyline(stroke.color, lineWidth, line.points.map((p) => placed(this.space, m, p)));
        for (const d of paint.discs) this.polyline(stroke.color, 1, disc(d.center, d.r, Math.max(4, Math.min(8, Math.round(d.r * 8))), m, this.space));
        continue;
      }
      for (const chain of chains) {
        // O caminho do traço vai de trás para a frente: o laço fechado começa no último vértice e volta a ele no fim.
        const vertices = loopVertices(chain.edges.map((e) => e.seg), m, this.space);
        if (chain.closed) {
          const reversed = [...vertices].reverse();
          this.polyline(stroke.color, width, [...reversed, reversed[0]!]);
        } else {
          const points: Point[] = [placed(this.space, m, chain.edges[0]!.seg.a)];
          for (const e of chain.edges) points.push(...segmentPoints(e.seg, m, this.space));
          this.polyline(stroke.color, width, points.reverse());
        }
      }
    }
  }

  tween(frame: TweenFrame, at: Place): void {
    for (const { fill, loops } of frame.fills) this.fills(loops as readonly (readonly Segment[])[], fill, at);
    this.strokes(frame.strokes, at);
  }

  text(e: FrameElement, at: Place): void {
    for (const line of dxfTextLines(e, at.matrix, this.fonts, (p) => dxfPoint(this.space, p))) {
      this.entities.push({ kind: 'text', color: nearestDxfColor(line.color), height: line.height, x: line.x, y: line.y, rotation: line.rotation, text: line.text });
    }
  }

  /** Os elementos de um nível: o Color Effect já aplicado (uma vez, na lista da camada), cada um com a matriz acumulada. */
  elements(elements: readonly FrameElement[], at: Place, insideLayer: boolean, effects: boolean): void {
    const visible = elements.some(isLoopBlank) ? elements.filter((e) => !isLoopBlank(e)) : elements;
    for (const e of effects ? applyColorEffects(visible) : visible) {
      // O vídeo embutido não sai (o bitmap também não vai ao DXF).
      if (e.video || isEmptyInstance(e) || rasterOf(e, insideLayer) === 'skip') continue;
      const inner: Place = { matrix: e.matrix ? compose(at.matrix, e.matrix) : at.matrix };
      if (e.text) this.text(e, inner);
      this.shape(e.shape, inner);
      const childInside = childInsideLayer(e, insideLayer);
      if (e.masking && e.elements.length > 1) {
        // No grupo `masking` (a Mask e as mascaradas de um símbolo, a Mask por último) o contorno da Mask sai antes de cada mascarada, como as camadas da cena.
        const mask = e.elements[e.elements.length - 1]!;
        for (const masked of e.elements.slice(0, -1)) {
          this.elements([mask], inner, childInside, false);
          this.elements([masked], inner, childInside, false);
        }
      } else this.elements(e.elements, inner, childInside, false);
    }
  }

  content(shown: FrameContent | TweenFrame): void {
    const at: Place = { matrix: IDENTITY };
    if (isTweenFrame(shown)) {
      this.tween(shown, at);
      return;
    }
    this.shape(shown.shape, at);
    this.elements(shown.elements, at, false, true);
  }
}

/**
 * As entidades do quadro na ordem do arquivo, já nas coordenadas dele: camadas de baixo para cima (a guia não sai, a escondida sai; a Mask sai antes de cada mascarada e não na posição dela); em cada
 * forma os preenchimentos e depois os traços; grupo, Drawing Object e instância desenhados no lugar. Não muta.
 */
export function dxfExportEntities(original: ExportSource, fonts: FontEnvironment): { readonly extents: DxfExtents; readonly entities: readonly DxfOutEntity[] } {
  // A hachura vira o contorno de cada pedaço (o mesmo vetor recortado das outras exportações).
  const source = convertHatchSource(original).source;
  const extents = dxfExportExtents(source);
  const collector = new Collector({ minX: extents.minX, maxX: extents.maxX, minY: extents.maxY - extents.height, maxY: extents.maxY }, fonts);
  const t = exportTimeline(source.timeline);
  const roles = exportMaskRoles(t);
  for (let i = t.layers.length - 1; i >= 0; i--) {
    const layer = t.layers[i]!;
    // A camada Mask não sai na posição dela (sem mascarada nenhuma também não): o contorno dela vem antes de cada mascarada, uma cópia por mascarada, e a mascarada sai inteira, sem corte.
    if (isFolder(layer) || layer.layerType === 'guide' || isMask(layer)) continue;
    const role = roles[i]!;
    if (role.kind === 'clipped') {
      const mask = exportShownLayer(t, role.mask, source.frame, source.library);
      if (mask) collector.content(mask);
    }
    const shown = exportShownLayer(t, i, source.frame, source.library);
    if (shown) collector.content(shown);
  }
  return { extents, entities: collector.entities };
}

/** Os bytes fixos do cabeçalho depois das extensões, das tabelas e do começo de ENTITIES: dado de formato, o mesmo em todo arquivo. Cada par é (código, valor). */
const FIXED_ROWS: readonly (readonly [string, string])[] = [
  ['9', '$SNAPMODE'],
  ['70', '0'],
  ['9', '$SNAPUNIT'],
  ['10', '1.0'],
  ['20', '1.0'],
  ['9', '$GRIDMODE'],
  ['70', '0'],
  ['9', '$GRIDUNIT'],
  ['10', '1.0'],
  ['20', '1.0'],
  ['9', '$ORTHOMODE'],
  ['70', '0'],
  ['9', '$TEXTSTYLE'],
  ['7', 'txt'],
  ['9', '$CLAYER'],
  ['8', '1'],
  ['9', '$CECOLOR'],
  ['62', '7'],
  ['9', '$CELTYPE'],
  ['6', 'CONTINUOUS'],
  ['9', '$PLINEWID'],
  ['40', '0.0'],
  ['9', '$OSMODE'],
  ['70', '0'],
  ['9', '$FILLMODE'],
  ['70', '1'],
  ['9', '$CHAMFERA'],
  ['40', '0.5'],
  ['9', '$CHAMFERB'],
  ['40', '0.5'],
  ['9', '$SCOORDS'],
  ['70', '1'],
  ['9', '$FILLETRAD'],
  ['40', '0.5'],
  ['9', '$INSBASE'],
  ['10', '0.0'],
  ['20', '0.0'],
  ['9', '$SPLFRAME'],
  ['70', '0'],
  ['9', '$SPLINESEGS'],
  ['70', '8'],
  ['0', 'ENDSEC'],
  ['0', 'SECTION'],
  ['2', 'TABLES'],
  ['0', 'TABLE'],
  ['2', 'LTYPE'],
  ['70', '9'],
  ['0', 'LTYPE'],
  ['2', 'CONTINUOUS'],
  ['70', '64'],
  ['3', 'Solid line'],
  ['72', '65'],
  ['73', '0'],
  ['40', '0.0'],
  ['0', 'ENDTAB'],
  ['0', 'TABLE'],
  ['2', 'STYLE'],
  ['70', '1'],
  ['0', 'STYLE'],
  ['2', 'ROMANS'],
  ['70', '0'],
  ['40', '0.000'],
  ['41', '1.000'],
  ['50', '0.000'],
  ['71', '0'],
  ['42', '0.000'],
  ['3', 'ROMANS'],
  ['4', ''],
  ['0', 'ENDTAB'],
  ['0', 'TABLE'],
  ['2', 'LAYER'],
  ['70', '10'],
  ['0', 'LAYER'],
  ['2', '1'],
  ['70', '0'],
  ['62', '7'],
  ['6', 'CONTINUOUS'],
  ['0', 'LAYER'],
  ['2', '2'],
  ['70', '0'],
  ['62', '7'],
  ['6', 'CONTINUOUS'],
  ['0', 'LAYER'],
  ['2', '3'],
  ['70', '0'],
  ['62', '7'],
  ['6', 'CONTINUOUS'],
  ['0', 'LAYER'],
  ['2', '4'],
  ['70', '0'],
  ['62', '7'],
  ['6', 'CONTINUOUS'],
  ['0', 'LAYER'],
  ['2', '5'],
  ['70', '0'],
  ['62', '7'],
  ['6', 'CONTINUOUS'],
  ['0', 'LAYER'],
  ['2', '6'],
  ['70', '0'],
  ['62', '7'],
  ['6', 'CONTINUOUS'],
  ['0', 'LAYER'],
  ['2', '7'],
  ['70', '0'],
  ['62', '7'],
  ['6', 'CONTINUOUS'],
  ['0', 'LAYER'],
  ['2', '8'],
  ['70', '0'],
  ['62', '7'],
  ['6', 'CONTINUOUS'],
  ['0', 'LAYER'],
  ['2', '9'],
  ['70', '0'],
  ['62', '7'],
  ['6', 'CONTINUOUS'],
  ['0', 'LAYER'],
  ['2', '10'],
  ['70', '0'],
  ['62', '7'],
  ['6', 'CONTINUOUS'],
  ['0', 'ENDTAB'],
  ['0', 'ENDSEC'],
  ['0', 'SECTION'],
  ['2', 'ENTITIES'],
];

const row = (code: string | number, value: string | number): string => `${code}\r\n${value}\r\n`;

/** O ponto do cabeçalho: variável com o par (10, 20) do X e do Y. */
const headerPoint = (name: string, x: number, y: number): string => row(9, name) + row(10, x) + row(20, y);

/** Um número do arquivo: inteiro como está; o `-0` vira 0. */
const int = (v: number): string => String(Math.round(v) || 0);

function polylineText(e: Extract<DxfOutEntity, { kind: 'polyline' }>): string {
  let out = row(0, 'POLYLINE') + row(8, 0) + row(62, e.color) + row(66, 1) + row(40, int(e.width)) + row(41, int(e.width));
  for (const [x, y] of e.points) out += row(0, 'VERTEX') + row(8, 0) + row(10, int(x)) + row(20, int(y));
  return out + row(0, 'SEQEND');
}

/** O giro com até 3 casas (a matriz de 16.16 dá 29,99993 para 30°), sem zeros à direita: o inteiro sai inteiro. */
const angle = (v: number): string => String(Number(v.toFixed(3)) || 0);

function textText(e: Extract<DxfOutEntity, { kind: 'text' }>): string {
  return row(0, 'TEXT') + row(8, 0) + row(40, int(e.height)) + row(62, e.color) + (e.rotation !== 0 ? row(50, angle(e.rotation)) : '') + row(7, 'ROMANS') + row(1, e.text) + row(10, int(e.x)) + row(20, int(e.y));
}

/** O texto do arquivo (linhas com '\r\n'), cabeçalho e tabelas fixos. */
export function writeDxf(extents: DxfExtents, entities: readonly DxfOutEntity[]): string {
  const [low, high] = [{ x: extents.minX, y: 0 }, { x: extents.maxX, y: extents.height }];
  let out = row(0, 'SECTION') + row(2, 'HEADER') + row(9, '$LTSCALE') + row(40, '1.0');
  out += headerPoint('$LIMMIN', low.x, low.y) + headerPoint('$LIMMAX', high.x, high.y) + headerPoint('$EXTMIN', low.x, low.y) + headerPoint('$EXTMAX', high.x, high.y);
  for (const [code, value] of FIXED_ROWS) out += row(code, value);
  for (const e of entities) out += e.kind === 'polyline' ? polylineText(e) : textText(e);
  return out + row(0, 'ENDSEC') + row(0, 'EOF');
}

/** O texto na página 1252 do Windows, um byte por caractere; o que não está nela vira `?`. */
export function encodeWindows1252(text: string): Uint8Array {
  const bytes: number[] = [];
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    if (code < 0x80 || (code >= 0xa0 && code <= 0xff)) bytes.push(code);
    else bytes.push(CP1252_HIGH.get(code) ?? 0x3f);
  }
  return Uint8Array.from(bytes);
}

/** Os caracteres de 0x80 a 0x9f da página 1252 (o resto de 0x80 a 0xff é o próprio Latin-1). */
const CP1252_HIGH: ReadonlyMap<number, number> = new Map(
  [
    [0x20ac, 0x80], [0x201a, 0x82], [0x0192, 0x83], [0x201e, 0x84], [0x2026, 0x85], [0x2020, 0x86], [0x2021, 0x87], [0x02c6, 0x88], [0x2030, 0x89], [0x0160, 0x8a], [0x2039, 0x8b], [0x0152, 0x8c],
    [0x017d, 0x8e], [0x2018, 0x91], [0x2019, 0x92], [0x201c, 0x93], [0x201d, 0x94], [0x2022, 0x95], [0x2013, 0x96], [0x2014, 0x97], [0x02dc, 0x98], [0x2122, 0x99], [0x0161, 0x9a], [0x203a, 0x9b],
    [0x0153, 0x9c], [0x017e, 0x9e], [0x0178, 0x9f],
  ] as const,
);

/** writeDxf(dxfExportEntities(...)) em 1252. Puro: o mesmo documento dá os mesmos bytes. */
export function exportDxf(source: ExportSource, fonts: FontEnvironment): Uint8Array {
  const { extents, entities } = dxfExportEntities(source, fonts);
  return encodeWindows1252(writeDxf(extents, entities));
}
