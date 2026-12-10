// Modify > Shape > Expand Fill. e Soften Fill Edges.: a geometria dos dois comandos. Regra descrita
// cada região preenchida selecionada anda d / 2 por borda (a janela mostra a variação da LARGURA); o Soften empilha n regiões
// da mesma cor com o alfa cada vez menor. Pontas no meio twip, controles sem arredondar (a mesma exceção do Convert Lines to Fills).
// TypeScript puro e imutável; o zoom e a matriz não contam.

import { alphaOf, withAlpha } from './color';
import type { FrameContent, FrameElement } from './document';
import { isDrawingObject, rebuild } from './drawingObject';
import { isEmptyGroup } from './editInPlace';
import { hullBox, lineSeg, quantizeHalfTwip, type Segment } from './geometry';
import { hasShapeParts, type FrameEdit, type FrameSelection } from './group';
import { layeredRegionsOfLoops, regionOfLoops, unionOfLoops, type LoopLayer } from './planar';
import { lift, noParts, pastedSelection, selectAll, type LiftedSelection, type SelectionParts } from './selection';
import { settleLifted } from './smoothStraighten';
import { cleanupShape, directedSeg, emptyShape, fillLoops, mergeShapesAt, mergeTracked, shapeFaces, sideKey, type Edge, type Fill, type Shape, type Stroke } from './shape';
import type { StrokeChain } from './strokePaint';
import { strokeOutlineLoops } from './strokeToFill';

/** Expand Fill: a distância da janela (px do documento, já cortada no twip) e a direção. */
export interface ExpandParams {
  readonly distance: number;
  readonly inset: boolean;
}
/** Soften Fill Edges: a distância (px, no twip), os passos (inteiro 1..50) e a direção. */
export interface SoftenParams {
  readonly distance: number;
  readonly steps: number;
  readonly inset: boolean;
}

/**
 * Área (px²) abaixo da qual um pedaço deixado pelo Inset some (lascas do contorno em curvas fechadas). Medida na implementação; começa em 1 twip²
 * (0,0025): uma lasca menor que o quadradinho de um twip não existiria no original.
 */
export const FILL_EDGE_MIN_AREA = 0.0025;

/** Meia largura (px) abaixo da qual o canto do contorno não vira arco (menos de um twip de raio). */
const TINY_ARC_H = 0.05;

/** O passo por borda do Soften (px): ⌊20·d/n⌋ / 40, no meio twip (d 4 n 3 → 0,65; d 4 n 50 → 0,025). */
export function softenStepPx(distance: number, steps: number): number {
  return Math.floor((20 * distance) / steps + 1e-9) / 40;
}

/** O alfa do anel k (0 = o de dentro) de n: ⌊a · ⌊256·(n−k)/n⌋ / 256⌋ (a 255, n 4: ff, bf, 7f, 3f; a 128: 80, 60, 40, 20). */
export function softenAlpha(alpha: number, k: number, steps: number): number {
  return Math.floor((alpha * Math.floor((256 * (steps - k)) / steps + 1e-9)) / 256 + 1e-9);
}

/** A tinta do anel k: a cor com softenAlpha; com gradiente, cada ponteiro com o alfa dele pela mesma regra (mesma matriz, mesmo resto). */
export function softenFill(fill: Fill, k: number, steps: number): Fill {
  const soften = (color: string): string => withAlpha(color, softenAlpha(alphaOf(color), k, steps));
  if (!fill.gradient) return { ...fill, color: soften(fill.color) };
  const stops = fill.gradient.stops.map((s) => ({ ...s, color: soften(s.color) }));
  return { ...fill, color: stops[0]!.color, gradient: { ...fill.gradient, stops } };
}

/** Uma região preenchida selecionada: a tinta e os laços com o preenchimento à direita (o de fora horário, buracos ao contrário). */
export interface FillRegion {
  readonly fill: Fill;
  readonly loops: readonly (readonly Segment[])[];
}

/**
 * As regiões dos lados de preenchimento selecionados (`parts.fills`; traços ignorados): shapeFaces da parte levantada só com preenchimento, na ordem
 * de pintura (caixa do laço de fora: menor x, depois menor y, depois a ordem de shapeFaces). A de depois fica por cima.
 */
export function selectedRegions(shape: Shape, parts: SelectionParts): FillRegion[] {
  const floating = lift(shape, { fills: parts.fills, strokes: new Set() }).floating;
  const regions = shapeFaces(floating).map((face, order) => {
    const loops = face.loops.map((loop) => loop.map((es) => directedSeg(floating, es)));
    const boxes = loops[0]!.map(hullBox);
    return { region: { fill: face.fill, loops } as FillRegion, x: Math.min(...boxes.map((b) => b.minX)), y: Math.min(...boxes.map((b) => b.minY)), order };
  });
  regions.sort((a, b) => a.x - b.x || a.y - b.y || a.order - b.order);
  return regions.map((r) => r.region);
}

/**
 * Os laços (horários) do contorno de largura 2h em volta de cada laço: strokeOutlineLoops de uma cadeia fechada com traço sólido de espessura 2h,
 * Cap e Join Round, minWidth 0 (cantos em quadráticas de até 45°, pontas no meio twip, controles livres).
 */
export function ringLoops(loops: readonly (readonly Segment[])[], h: number): Segment[][] {
  // Com meia largura de meio twip (distância 0,05) o arco do canto não cabe em nenhum ponto da grade: o original deixa o canto em ponta.
  const stroke: Stroke = { color: '#000000', thickness: 2 * h, cap: 'round', join: h < TINY_ARC_H ? 'miter' : 'round', miterLimit: 3 };
  return loops.flatMap((loop) => {
    const segs = loop.filter((s) => !(s.line && s.a[0] === s.b[0] && s.a[1] === s.b[1]));
    const chain: StrokeChain = {
      edges: segs.map((seg): Edge => ({ seg: seg.line ? lineSeg(seg.a, seg.b) : seg, left: null, right: null, stroke })),
      indices: segs.map((_, i) => i),
      closed: true,
    };
    return strokeOutlineLoops(chain, stroke, 0);
  });
}

/** Tira do resultado do Inset os pedaços de área menor que FILL_EDGE_MIN_AREA. */
function dropSlivers(shape: Shape): Shape {
  const gone = new Set<string>();
  for (const face of shapeFaces(shape)) if (face.area < FILL_EDGE_MIN_AREA) for (const loop of face.loops) for (const es of loop) gone.add(sideKey(es));
  if (gone.size === 0) return shape;
  return cleanupShape({ edges: shape.edges.map((e, i) => ({ ...e, left: gone.has(`${i}L`) ? null : e.left, right: gone.has(`${i}R`) ? null : e.right })) });
}

/**
 * A região `loops` deslocada `offset` px (≥ 0) por borda, pintada com `fill`. Expand (inset false): regionOfLoops([loops, ringLoops(loops, offset)], r ≠ 0 ou
 * o ≠ 0). Inset: regionOfLoops([loops, ringLoops(loops, offset)], r ≠ 0 e o = 0), sem os pedaços de área < FILL_EDGE_MIN_AREA. Grade de meio twip
 * (quantizeHalfTwip). offset 0 = a própria região (unionOfLoops(loops, fill)).
 */
export function offsetRegion(loops: readonly (readonly Segment[])[], fill: Fill, offset: number, inset: boolean): Shape {
  const own = loops.map((l) => [...l]);
  if (offset <= 0) return unionOfLoops(own, fill);
  const ring = ringLoops(own, offset);
  if (!inset) return regionOfLoops([own, ring], (w) => w[0] !== 0 || w[1] !== 0, fill, quantizeHalfTwip);
  return dropSlivers(regionOfLoops([own, ring], (w) => w[0] !== 0 && w[1] === 0, fill, quantizeHalfTwip));
}

/**
 * O Inset de todas as regiões de uma vez, cada uma na tinta `fills[i]` e a de depois por cima: o mesmo que `offsetRegion(under[i], fills[i], offset,
 * true)` fundido em ordem, mas numa conta só (`layeredRegionsOfLoops`). As bordas dos Insets de regiões encaixadas (U_i contém U_{i+1}) coincidem
 * onde as uniões dividem o contorno; fundidas uma a uma elas saíam com cortes diferentes e o desenho ficava com preenchimento que não fecha.
 */
function insetRegions(under: readonly (readonly (readonly Segment[])[])[], fills: readonly Fill[], offset: number): Shape {
  const layers: LoopLayer[] = under.map((loops, i) =>
    offset <= 0
      ? { groups: [loops], inside: (w) => w[0] !== 0, fill: fills[i]! }
      : { groups: [loops, ringLoops(loops.map((l) => [...l]), offset)], inside: (w) => w[0] !== 0 && w[1] === 0, fill: fills[i]! },
  );
  // Com deslocamento 0 é a própria região (como `offsetRegion`): nada de lascas a tirar e os cruzamentos vão para o twip.
  if (offset <= 0) return layeredRegionsOfLoops(layers);
  return dropSlivers(layeredRegionsOfLoops(layers, quantizeHalfTwip));
}

/** O que um comando faz numa forma: o que fica embaixo e a parte nova, por cima. */
export interface FillEdgeResult {
  /** A forma sem as partes selecionadas (lift(shape, parts).rest): os traços selecionados somem. */
  readonly rest: Shape;
  /** As regiões novas fundidas entre si na ordem (mergeShapesAt com quantizeHalfTwip, a de depois por cima); vazia quando tudo sumiu ou não havia preenchimento selecionado. */
  readonly added: Shape;
}

/** Funde `top` por cima de `acc` (a de depois substitui a de baixo; a mesma cor dos dois lados some). */
const paintOver = (acc: Shape, top: Shape): Shape => (top.edges.length === 0 ? acc : mergeShapesAt(acc, top, quantizeHalfTwip));

/** Os laços de U_i = R_i ∪ … ∪ R_n sem as divisas internas (com os buracos), um conjunto por região. */
function underLoops(regions: readonly FillRegion[]): Segment[][][] {
  return regions.map((_, i) => {
    const all = regions.slice(i).flatMap((r) => r.loops.map((l) => [...l]));
    return fillLoops(unionOfLoops(all, regions[i]!.fill)).flatMap((f) => f.loops);
  });
}

function fillEdgeShape(shape: Shape, parts: SelectionParts, rings: (regions: FillRegion[]) => Shape[]): FillEdgeResult | null {
  if (parts.fills.size === 0 && parts.strokes.size === 0) return null;
  const rest = lift(shape, parts).rest;
  const regions = selectedRegions(shape, parts);
  let added = emptyShape();
  for (const piece of rings(regions)) added = paintOver(added, piece);
  return { rest, added };
}

/**
 * Expand Fill numa forma. null com `parts` vazia. h = distance / 2. Com R_1..R_n = selectedRegions(shape, parts):
 * - Expand: R_i' = offsetRegion(R_i.loops, R_i.fill, h, false);
 * - Inset:  R_i' = offsetRegion(laços de U_i, R_i.fill, h, true), U_i = R_i ∪ R_{i+1} ∪ … ∪ R_n (fillLoops de unionOfLoops: sem as divisas internas,
 *   com os buracos; a região "continua por baixo" das de depois: dá N-i5 e, no Expand, o mesmo que R_i sozinha);
 * added = R_1' com R_2' … R_n' fundidas por cima, em ordem. Não muda o recebido; não recebe zoom nem matriz.
 */
export function expandFillShape(shape: Shape, parts: SelectionParts, p: ExpandParams): FillEdgeResult | null {
  const h = p.distance / 2;
  return fillEdgeShape(shape, parts, (regions) => {
    if (p.inset) return [insetRegions(underLoops(regions), regions.map((r) => r.fill), h)];
    return regions.map((r) => offsetRegion(r.loops, r.fill, h, false));
  });
}

/**
 * Soften Fill Edges numa forma. null com `parts` vazia. s = softenStepPx(distance, steps), n = steps. Para k de n−1 (o de fora, embaixo) até 0
 * (o de dentro, em cima) e, em cada k, para cada região na ordem de selectedRegions: Expand → offsetRegion(R_i.loops, softenFill(R_i.fill, k, n),
 * (k+1)·s, false); Inset → offsetRegion(laços de U_i, softenFill(R_i.fill, k, n), (n−1−k)·s, true) (U_i calculado uma vez). Cada uma fundida por
 * cima das anteriores. Mesmo `rest` do Expand Fill.
 */
export function softenFillShape(shape: Shape, parts: SelectionParts, p: SoftenParams): FillEdgeResult | null {
  const n = p.steps;
  const s = softenStepPx(p.distance, n);
  return fillEdgeShape(shape, parts, (regions) => {
    const under = p.inset ? underLoops(regions) : [];
    const out: Shape[] = [];
    for (let k = n - 1; k >= 0; k--) {
      if (p.inset) out.push(insetRegions(under, regions.map((r) => softenFill(r.fill, k, n)), (n - 1 - k) * s));
      else regions.forEach((r) => out.push(offsetRegion(r.loops, softenFill(r.fill, k, n), (k + 1) * s, false)));
    }
    return out;
  });
}

type FillEdgeOp = (shape: Shape, parts: SelectionParts) => FillEdgeResult | null;

/**
 * O comando numa seleção de quadro:
 * 1. parte solta: base = settleLifted(sel.lifted); r = op(base.original, base.parts); content.shape = r.rest; a seleção levantada é
 *    pastedSelection(r.rest, r.added) (a parte nova por cima, levantada; ao soltar, commitSelection a funde e ela corta o de baixo). Com r.added vazio
 *    não fica parte solta;
 * 2. Drawing Object em sel.groups: r = op(e.shape, selectAll(e.shape).parts); shape = cleanupShape do mergeTracked(r.rest, r.added, quantizeHalfTwip),
 *    a mesma matriz (o mesmo objeto); vazio → o objeto sai (rebuild) e `groups` é refeito; grupo comum intacto;
 * 3. a seleção nova sem `box`, `pivot` e `applied`; null quando não sobra parte solta nem grupo.
 * null sem parte solta e sem Drawing Object (nada a fazer: quem chama não grava passo).
 */
function applyFillEdgeOp(content: FrameContent, sel: FrameSelection, op: FillEdgeOp): FrameEdit | null {
  const picked = sel.groups.filter((i) => {
    const e = content.elements[i];
    return !!e && isDrawingObject(e);
  });
  const loose = hasShapeParts(sel);
  if (!loose && picked.length === 0) return null;

  let shape = content.shape;
  let lifted: LiftedSelection = sel.lifted;
  if (loose) {
    const base = settleLifted(sel.lifted);
    const r = op(base.original, base.parts);
    if (r) {
      shape = r.rest;
      lifted = r.added.edges.length ? pastedSelection(r.rest, r.added) : lift(r.rest, noParts());
    }
  }

  const gone = new Set<number>();
  const replaced = new Map<number, FrameElement>();
  for (const i of picked) {
    const e = content.elements[i]!;
    const r = op(e.shape, selectAll(e.shape).parts);
    if (!r) continue;
    const t = mergeTracked(r.rest, r.added, quantizeHalfTwip);
    const next: FrameElement = { ...e, shape: cleanupShape(t.shape, t.keep) };
    if (isEmptyGroup(next)) gone.add(i);
    else replaced.set(i, next);
  }
  const out = rebuild(content.elements, gone, replaced);
  const groups = sel.groups.filter((i) => !gone.has(i)).map((i) => out.index.get(i)!).sort((a, b) => a - b);
  const looseLeft = lifted.floating.edges.length > 0;
  const selection: FrameSelection | null = looseLeft || groups.length ? { lifted, groups } : null;
  return { content: { shape, elements: gone.size || replaced.size ? out.elements : content.elements }, selection };
}

/** Um dos dois comandos numa seleção de quadro (ver applyFillEdgeOp). null sem parte solta e sem Drawing Object. */
export const expandFrameSelection = (content: FrameContent, sel: FrameSelection, p: ExpandParams): FrameEdit | null =>
  applyFillEdgeOp(content, sel, (s, parts) => expandFillShape(s, parts, p));
export const softenFrameSelection = (content: FrameContent, sel: FrameSelection, p: SoftenParams): FrameEdit | null =>
  applyFillEdgeOp(content, sel, (s, parts) => softenFillShape(s, parts, p));
