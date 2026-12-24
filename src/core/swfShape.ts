// A forma do Flush como o SWF a guarda: estilos de preenchimento e de traço, arestas com lado esquerdo e direito, os traços com padrão
// (Dashed, Dotted, Ragged, Stipple, Hatched) como geometria e o par do Shape Tween como caminhos de morph. Puro e imutável; sem bytes (o swfWriter os grava).

import { parseColor } from './color';
import { reverse, type Point, type Segment, lineSeg, curveSeg } from './geometry';
import type { Gradient } from './gradient';
import { roughPaint } from './roughStroke';
import { isRoughPattern, paintKey, sameStroke, strokeCap, strokeJoin, strokeMiter, strokePaintOf, type BitmapFill, type Fill, type Shape, type Stroke } from './shape';
import type { SwfEdge, SwfFill, SwfLine, SwfMorphLine, SwfMorphDef, SwfMorphPath, SwfPaint, SwfStyleGroup } from './swfMovie';
import { strokeBatches, type StrokeBatch } from './strokePaint';
import { strokeMarks } from './strokeStyle';
import type { TweenPairing } from './shapeTween';

export function swfFillOf(fill: Fill): SwfPaint {
  const g = fill.gradient;
  return g ? { kind: 'gradient', gradient: g, matrix: g.matrix } : { kind: 'solid', color: fill.color };
}

/** Traço → estilo de linha: espessura (Hairline 0,05), pontas, cantos, limite, Scale (None = noHScale e noVScale; Horizontal = noVScale; Vertical = noHScale), Hinting. */
export function swfLineOf(stroke: Stroke, bitmap?: (b: BitmapFill) => SwfFill | null): SwfLine {
  const scale = stroke.scale ?? 'normal';
  return {
    width: stroke.thickness,
    paint: linePaint(stroke, bitmap),
    cap: strokeCap(stroke),
    join: strokeJoin(stroke),
    miter: strokeMiter(stroke),
    noHScale: scale === 'none' || scale === 'vertical',
    noVScale: scale === 'none' || scale === 'horizontal',
    hinting: !!stroke.hinting,
  };
}

/** A tinta de um traço: o bitmap (quando o filme o tem), o degradê ou a cor. */
const linePaint = (stroke: Stroke, bitmap?: (b: BitmapFill) => SwfFill | null): SwfFill => (stroke.bitmap && bitmap?.(stroke.bitmap)) || swfFillOf(strokePaintOf(stroke));

const lineKey = (l: SwfLine): string => JSON.stringify([l.width, fillKey(l.paint), l.cap, l.join, l.miter, l.noHScale, l.noVScale, l.hinting]);
function fillKey(f: SwfFill): string {
  return f.kind === 'solid' ? f.color : f.kind === 'bitmap' ? JSON.stringify(fillSig(f)) : `g:${gradientKey(f.gradient)}`;
}
const gradientKey = (g: Gradient): string => JSON.stringify([g.kind, g.stops, g.overflow, g.linearRGB, g.matrix, g.focalPoint ?? 0]);

/** O círculo de um ponto do Dotted ou do Stipple: 8 quadráticas no sentido horário da tela, a partir da ponta direita. */
function circle(center: Point, r: number): Segment[] {
  const at = (i: number): Point => (i % 8 === 0 ? [center[0] + r, center[1]] : [center[0] + r * Math.cos((i * Math.PI) / 4), center[1] + r * Math.sin((i * Math.PI) / 4)]);
  const out: Segment[] = [];
  for (let i = 0; i < 8; i++) {
    const t = ((i + 0.5) * Math.PI) / 4;
    const rc = r / Math.cos(Math.PI / 8);
    out.push(curveSeg(at(i), [center[0] + rc * Math.cos(t), center[1] + rc * Math.sin(t)], at(i + 1)));
  }
  return out;
}

/** Traços com padrão como grupos de estilos depois do principal (decisão 20): Dashed e Ragged em retas com traço sólido de pontas redondas, Dotted em círculos. */
function patternGroups(shape: Shape, batch: StrokeBatch, bitmap?: (b: BitmapFill) => SwfFill | null): SwfStyleGroup[] {
  const { stroke, chains } = batch;
  const paint = linePaint(stroke, bitmap);
  const lineStyle = (width: number, cap: 'round' | 'none', join: 'round' | 'miter'): SwfLine => ({ width, paint, cap, join, miter: strokeMiter(stroke), noHScale: false, noVScale: false, hinting: false });
  const groups: SwfStyleGroup[] = [];
  const discsGroup = (discs: readonly { center: Point; r: number }[]): void => {
    if (!discs.length) return;
    const edges: SwfEdge[] = discs.flatMap((d) => circle(d.center, d.r).map((seg) => ({ seg, fill0: 0, fill1: 1, line: 0 })));
    groups.push({ fills: [paint], lines: [], edges });
  };
  const linesGroup = (lines: readonly (readonly Segment[])[], style: SwfLine): void => {
    const edges: SwfEdge[] = lines.flatMap((l) => l.map((seg) => ({ seg, fill0: 0, fill1: 0, line: 1 })));
    if (edges.length) groups.push({ fills: [], lines: [style], edges });
  };
  if (isRoughPattern(stroke.pattern)) {
    const p = roughPaint(shape, batch, 1);
    discsGroup(p.discs.map((d) => ({ center: d.center, r: d.r })));
    linesGroup(
      p.lines.map((l) => l.points.slice(1).map((q, k) => lineSeg(l.points[k]!, q))),
      lineStyle(p.lineWidth, p.cap === 'round' ? 'round' : 'none', p.join),
    );
    return groups;
  }
  if (stroke.pattern?.kind === 'dotted') {
    const r = stroke.thickness / 2;
    discsGroup(chains.flatMap((c) => strokeMarks(c, stroke).dots).map((d) => ({ center: d.center, r })));
  } else if (stroke.pattern?.kind === 'dashed') {
    linesGroup(chains.flatMap((c) => strokeMarks(c, stroke).dashes).map((d) => d.segs), lineStyle(stroke.thickness, 'round', 'round'));
  }
  return groups;
}

/**
 * Uma forma (já nas coordenadas do personagem) → grupos de estilos: o primeiro com os preenchimentos e os traços sólidos; traço com padrão vira geometria em
 * grupos depois dele (decisão 20). `clipOnly`: só os preenchimentos (máscara). `inInstance` fica para o chamador (o Scale já está no SwfLine).
 */
export function swfStyleGroups(shape: Shape, opts: { readonly clipOnly?: boolean; readonly inInstance?: boolean; readonly bitmap?: (b: BitmapFill) => SwfFill | null } = {}): readonly SwfStyleGroup[] {
  const fills: SwfFill[] = [];
  const fillIndex = new Map<string, number>();
  const idOf = (f: Fill | null): number => {
    if (!f) return 0;
    const key = paintKey(f);
    let i = fillIndex.get(key);
    if (i === undefined) {
      fills.push((f.bitmap && opts.bitmap?.(f.bitmap)) || swfFillOf(f));
      fillIndex.set(key, (i = fills.length));
    }
    return i;
  };
  const lines: SwfLine[] = [];
  const lineStrokes: Stroke[] = [];
  const lineOf = (s: Stroke | null): number => {
    if (!s || opts.clipOnly || s.pattern) return 0;
    let i = lineStrokes.findIndex((x) => sameStroke(x, s));
    if (i < 0) {
      lineStrokes.push(s);
      lines.push(swfLineOf(s, opts.bitmap));
      i = lineStrokes.length - 1;
    }
    return i + 1;
  };
  const all: SwfEdge[] = shape.edges.map((e) => ({ seg: e.seg, fill0: idOf(e.left), fill1: idOf(e.right), line: lineOf(e.stroke) }));
  // Máscara: só os preenchimentos cortam; a aresta que só tinha traço não entra. Sem máscara, a aresta sem preenchimento nem traço (o traço com padrão sai em outros
  // grupos) não desenha nada e não é gravada.
  const edges = all.filter((e) => e.fill0 || e.fill1 || (!opts.clipOnly && e.line));
  const out: SwfStyleGroup[] = [{ fills, lines, edges }];
  if (!opts.clipOnly) for (const batch of strokeBatches(shape)) if (batch.stroke.pattern) out.push(...patternGroups(shape, batch, opts.bitmap));
  // Um grupo sem arestas não grava nada.
  return out.filter((g) => g.edges.length > 0);
}

/** O par do Shape Tween → caminhos do morph com o mesmo número de arestas dos dois lados (o buraco vai no sentido contrário, como no quadro interpolado). */
export function swfMorphOf(pairing: TweenPairing): SwfMorphDef {
  const flip = (loop: readonly Segment[]): Segment[] => loop.map(reverse).reverse();
  const paths: SwfMorphPath[] = [];
  for (const p of pairing.fills) {
    paths.push({ start: p.hole ? flip(p.from) : [...p.from], end: p.hole ? flip(p.to) : [...p.to], fill: [swfFillOf(p.fromFill), swfFillOf(p.toFill)] });
  }
  for (const p of pairing.strokes) {
    paths.push({ start: [...p.from], end: [...p.to], line: [swfLineOf(p.fromStroke) as SwfMorphLine, swfLineOf(p.toStroke) as SwfMorphLine] });
  }
  return { kind: 'morph', paths };
}

const fillSig = (f: SwfFill): unknown => (f.kind === 'solid' ? f.color : f.kind === 'bitmap' ? ['bitmap', f.character, f.matrix, f.smoothing, f.repeat === true] : [gradientKey(f.gradient)]);
const segSig = (s: Segment): unknown => [s.a, s.c, s.b, s.line];

/** Chave estrutural (texto) de uma definição de forma ou de morph: a mesma para geometria e estilos iguais. */
export function definitionKey(def: { readonly kind: 'shape'; readonly groups: readonly SwfStyleGroup[] } | SwfMorphDef): string {
  if (def.kind === 'shape') return 's:' + JSON.stringify(def.groups.map((g) => [g.fills.map(fillSig), g.lines.map(lineKey), g.edges.map((e) => [segSig(e.seg), e.fill0, e.fill1, e.line])]));
  return 'm:' + JSON.stringify(def.paths.map((p) => [p.start.map(segSig), p.end.map(segSig), p.fill?.map(fillSig), p.line?.map(lineKey)]));
}

/** A cor do SWF (r, g, b, a) de um texto #rrggbb[aa]. */
export function swfColor(text: string): { r: number; g: number; b: number; a: number } {
  return parseColor(text) ?? { r: 0, g: 0, b: 0, a: 255 };
}
