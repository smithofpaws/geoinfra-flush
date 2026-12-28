// Hachura fora do .nfl (função do Flush, o original não tem): os gravadores que não conhecem hachura (.fla, SWF, SVG, impressão, DXF e a página do HTML
// Canvas) recebem, no lugar de cada preenchimento de hachura, o vetor recortado: os pedaços do ladrilho cortados pela região dele. Esta é a regra toda:
// a tinta de UMA célula do período (a trama infinita recortada por ela), o mosaico das células que cobrem uma área com as bordas comuns unidas, a troca na
// forma, o passeio do documento e da fonte da exportação, o teto de densidade e o relatório. Puro e imutável: nada muta o que recebe, e o documento aberto,
// o Desfazer e o .nfl nunca veem a conversão (é uma cópia para o gravador).
import { IDENTITY, compose, translation, type Matrix } from './affine';
import { MISSING_BITMAP_FILL_COLOR } from './bitmapFill';
import { applyColorEffects } from './colorEffect';
import type { Doc, FrameContent, FrameElement, Keyframe, Layer, Screen, SymbolItem, Timeline } from './document';
import type { ExportSource, SlideScreenSource } from './exportImage';
import { curveSeg, lineSeg, segmentBounds, quantize, type Box } from './geometry';
import { transformGradient } from './gradient';
import { bakeElement } from './group';
import { hatchCellRange, hatchLookupOf, hatchTileFor, nextHatchStack, presetTileShape, type HatchLookup } from './hatch';
import { isFolder } from './layers';
import { keyframeContentAt, tweenSources, tweenState } from './shapeTween';
import { convertLinesToFillsShape } from './strokeToFill';
import { clipRegionOf, clipShape } from './svg/svgClip';
import { rewriteInSweep } from './sweep';
import { spendWork, withWorkBudget } from './workBudget';
import {
  cleanupShape,
  emptyShape,
  joinCollinear,
  mergeShapes,
  paintKey,
  rectangleShape,
  sameFill,
  shapeBounds,
  transformShape,
  type Edge,
  type Fill,
  type HatchFill,
  type Shape,
} from './shape';

/** Teto por hachura de uma forma: células × arestas do miolo da célula (as que não estão na borda dela). O palco 1920 × 1080 inteiro na identidade cabe (Dots, Grid ≈ 259 000). */
export const HATCH_CONVERT_MAX_EDGES = 300_000;

/**
 * As unidades de trabalho (`spendWork`: pares de arestas comparados, arestas de fusão, marcas de traço contornadas) que a tinta de UM ladrilho pode gastar: o achatamento do símbolo, o
 * Convert Lines to Fills, a hachura de dentro convertida e a trama das cópias vizinhas. Passando disto a conta para onde está e a hachura entra no relatório como densa. É contado em
 * operações e não em tempo: o mesmo ladrilho dá o mesmo resultado em qualquer máquina. Medido: o maior que converte gasta 1,2 milhão (dois grupos de dezesseis barras que se cruzam; o mosaico de
 * cento e cinquenta retângulos com moldura, 1,0 milhão) e cada caso que explode (setecentas retas soltas, trezentas e vinte barras, traço pontilhado de ponta a ponta, uma faixa sobre cinco mil barras,
 * dois grupos de mil e quinhentos retângulos empilhados) esgota os 2 milhões em menos de 0,6 s.
 */
export const HATCH_TILE_WORK_BUDGET = 2_000_000;

/** 'all' (.fla, SWF, SVG, PDF, DXF) ou 'symbol' (Export HTML Canvas: a página desenha as prontas, só a hachura de símbolo não a alcança). */
export type HatchConvertScope = 'all' | 'symbol';

export interface HatchConversionReport {
  /** Hachuras distintas convertidas, uma por forma do documento de partida (keyframe, elemento, quadro de símbolo). */
  readonly converted: number;
  /** Trechos de Shape Tween com hachura que viraram um keyframe por quadro. */
  readonly tweens: number;
  /** Hachuras acima de HATCH_CONVERT_MAX_EDGES: ficam como estavam (a amostra transparente, nada aparece). */
  readonly dense: number;
}
export const NO_HATCH_CONVERSION: HatchConversionReport = { converted: 0, tweens: 0, dense: 0 };
export const isEmptyHatchReport = (r: HatchConversionReport): boolean => r.converted === 0 && r.tweens === 0 && r.dense === 0;
const sumReports = (a: HatchConversionReport, b: HatchConversionReport): HatchConversionReport =>
  isEmptyHatchReport(b) ? a : isEmptyHatchReport(a) ? b : { converted: a.converted + b.converted, tweens: a.tweens + b.tweens, dense: a.dense + b.dense };

const EPS = 1e-6;
/** Quantas cópias vizinhas, no máximo, entram na trama de um símbolo cujo traço passa muito do período (cada cópia é uma fusão). */
const MAX_NEIGHBORS = 3;
const SAMPLE_PAINT: Fill = { color: '#000000' };

// ---------- A tinta de uma célula ----------

/** A tinta de uma célula do período no espaço do ladrilho: só preenchimento, forma limpa, recortada pelo período (na grade de twips). */
export interface HatchCellInk {
  /** O período exato (o que o plano da hachura usa para pôr as células). */
  readonly period: Box;
  readonly shape: Shape;
  /** Arestas que não caem na borda da célula: a conta do teto. */
  readonly inner: number;
}

/** O período na grade de twips: a caixa em que a tinta da célula é recortada. */
function twipBox(period: Box): Box {
  const [minX, minY] = quantize([period.minX, period.minY]);
  const [maxX, maxY] = quantize([period.maxX, period.maxY]);
  return { minX, minY, maxX, maxY };
}

const within = (b: Box, q: Box): boolean => b.minX >= q.minX - EPS && b.maxX <= q.maxX + EPS && b.minY >= q.minY - EPS && b.maxY <= q.maxY + EPS;
const touches = (b: Box, q: Box): boolean => b.maxX >= q.minX - EPS && b.minX <= q.maxX + EPS && b.maxY >= q.minY - EPS && b.minY <= q.maxY + EPS;

/**
 * A forma achatada numa só na ordem de desenho (o desenho solto embaixo, cada elemento por cima: a regra do Break Apart). Texto e bitmap não viram pedaço. O custo das fusões
 * é descontado do orçamento da tinta pelas próprias fusões.
 */
function flatten(content: FrameContent, convert: (shape: Shape) => Shape): Shape {
  const level = (e: FrameElement): Shape => {
    if (e.text || e.bitmap) return emptyShape();
    const baked = bakeElement(e);
    let shape = convert(baked.shape);
    // O grupo de máscara de uma instância: a silhueta (o último) não se desenha.
    const children = baked.masking ? baked.elements.slice(0, -1) : baked.elements;
    for (const child of children) shape = mergeShapes(shape, level(child));
    return shape;
  };
  let shape = convert(content.shape);
  for (const e of applyColorEffects(content.elements)) shape = mergeShapes(shape, level(e));
  return shape;
}

/**
 * A tinta da célula: os traços viram preenchimento (Convert Lines to Fills, o recorte exato), a trama em volta é a das cópias da forma transladadas pelos vizinhos,
 * fundidas na ordem do palco (linha a linha, coluna a coluna: a de depois por cima), e o recorte pelo período (o corte do Lasso) deixa uma célula. O traço que passa da borda
 * multiplica o preenchimento pelas cópias, e o orçamento em volta decide se isso cabe.
 */
function inkOf(shape0: Shape, period: Box, neighbors: readonly [number, number] | null): HatchCellInk | null {
  const w = period.maxX - period.minX;
  const h = period.maxY - period.minY;
  const strokes = new Set<number>();
  shape0.edges.forEach((e, i) => e.stroke && strokes.add(i));
  const filled = strokes.size > 0 ? (convertLinesToFillsShape(shape0, { fills: new Set(), strokes })?.shape ?? shape0) : shape0;
  const base = transformShape(filled, IDENTITY);
  const bounds = shapeBounds(base);
  if (!bounds) return null;
  const q = twipBox(period);
  let [kx, ky] = neighbors ?? [0, 0];
  if (!neighbors) {
    kx = Math.min(MAX_NEIGHBORS, Math.ceil(Math.max(q.minX - bounds.minX, bounds.maxX - q.maxX, 0) / w - 1e-9));
    ky = Math.min(MAX_NEIGHBORS, Math.ceil(Math.max(q.minY - bounds.minY, bounds.maxY - q.maxY, 0) / h - 1e-9));
  }
  let weave = emptyShape();
  for (let r = -ky; r <= ky; r++) {
    for (let c = -kx; c <= kx; c++) {
      const moved = c === 0 && r === 0 ? base : transformShape(base, translation(c * w, r * h));
      const b = shapeBounds(moved);
      if (b && touches(b, q)) {
        weave = mergeShapes(weave, moved);
      }
    }
  }
  const woven = shapeBounds(weave);
  if (!woven) return null;
  const cell = within(woven, q) ? weave : clipShape(weave, [clipRegionOf(rectangleShape({ left: q.minX, top: q.minY, right: q.maxX, bottom: q.maxY }, SAMPLE_PAINT, null))]);
  if (cell.edges.length === 0) return null;
  return { period, shape: cell, inner: cell.edges.filter((e) => !onBorder(e, q)).length };
}

/** A aresta é uma reta sobre uma das quatro bordas da célula. */
function onBorder(e: Edge, q: Box): boolean {
  if (!e.seg.line) return false;
  const [a, b] = [e.seg.a, e.seg.b];
  const same = (u: number, v: number): boolean => Math.abs(u - v) < EPS;
  return (same(a[0], b[0]) && (same(a[0], q.minX) || same(a[0], q.maxX))) || (same(a[1], b[1]) && (same(a[1], q.minY) || same(a[1], q.maxY)));
}

/** O que o memo guarda de uma tinta: o resultado e o que ela custou, que quem a pede de dentro de outra conta paga de novo (o custo é o mesmo esteja ela calculada ou não). */
interface InkMemo {
  readonly ink: HatchCellInk | 'dense' | null;
  readonly cost: number;
}
const presetInks = new Map<string, InkMemo>();
const symbolInks = new WeakMap<Timeline, WeakMap<HatchLookup, Map<string, InkMemo>>>();

/** A tinta feita dentro do orçamento do ladrilho: sem terminar nele é densa. A interrupção de um orçamento de fora atravessa e não grava nada. */
function budgeted(make: () => HatchCellInk | null): InkMemo {
  const run = withWorkBudget(HATCH_TILE_WORK_BUDGET, make);
  return run.done ? { ink: run.value, cost: run.spent } : { ink: 'dense', cost: run.spent };
}

/**
 * A tinta da trama infinita dentro de UMA célula do período, no espaço do ladrilho: só preenchimento, forma limpa. 'missing' = o símbolo não está na Library; null = nada a
 * desenhar (ladrilho vazio, menor que um twip, ciclo, fundo demais); 'dense' = a tinta passou do orçamento de trabalho do ladrilho (a hachura fica como está, e entra no relatório
 * como densa). Memo: a pronta por (pronta, cor); o símbolo pela timeline, pela Library e pela pilha. O conteúdo do símbolo é o do ladrilho do palco (`hatchTileFor`, o quadro 1), e a
 * hachura de dentro dele é convertida antes, com a pilha de `nextHatchStack`.
 */
export function hatchCellInk(fill: HatchFill, lookup: HatchLookup, stack: readonly string[] = []): HatchCellInk | 'missing' | 'dense' | null {
  const tile = hatchTileFor(fill, lookup);
  if (tile === 'missing' || tile === null) return tile;
  if (tile.kind === 'preset') {
    const preset = (fill.source as { preset: Parameters<typeof presetTileShape>[0] }).preset;
    const key = `${preset}|${tile.color}`;
    let memo = presetInks.get(key);
    if (memo) spendWork(memo.cost);
    else {
      if (presetInks.size > 512) presetInks.clear();
      presetInks.set(key, (memo = budgeted(() => inkOf(presetTileShape(preset, tile.color), tile.period, [1, 1]))));
    }
    return memo.ink;
  }
  const item = lookup((fill.source as { symbolId: string }).symbolId)!;
  const next = nextHatchStack(stack, fill.source);
  if (!next) return null;
  let byLookup = symbolInks.get(item.timeline);
  if (!byLookup) symbolInks.set(item.timeline, (byLookup = new WeakMap()));
  let byStack = byLookup.get(lookup);
  if (!byStack) byLookup.set(lookup, (byStack = new Map()));
  const key = stack.join('>');
  let memo = byStack.get(key);
  if (memo) spendWork(memo.cost);
  else byStack.set(key, (memo = budgeted(() => symbolInk(tile.content, tile.period, lookup, next))));
  return memo.ink;
}

/** A tinta de um símbolo: o conteúdo achatado numa forma só e a tinta dela, tudo dentro do orçamento que quem chama abriu. */
function symbolInk(content: FrameContent, period: Box, lookup: HatchLookup, stack: readonly string[]): HatchCellInk | null {
  const shape = flatten(content, (s) => convertHatchShape(s, lookup, 'all', stack).shape);
  return shape.edges.length === 0 ? null : inkOf(shape, period, null);
}

// ---------- O mosaico ----------

interface Border {
  readonly t0: number;
  readonly t1: number;
  readonly fill: Fill;
}
/** Um trecho da divisa entre duas células vizinhas em que a tinta de uma é diferente da outra: `before` é a tinta da célula de antes (esquerda ou de cima), `after` a de depois. */
interface Seam {
  readonly t0: number;
  readonly t1: number;
  readonly before: Fill | null;
  readonly after: Fill | null;
}
interface CellParts {
  readonly q: Box;
  readonly interior: readonly Edge[];
  readonly left: readonly Border[];
  readonly right: readonly Border[];
  readonly top: readonly Border[];
  readonly bottom: readonly Border[];
  /** A divisa vertical entre a célula e a da direita (a tinta da direita é a do lado esquerdo da célula). */
  readonly seamV: readonly Seam[];
  /** A divisa horizontal entre a célula e a de baixo. */
  readonly seamH: readonly Seam[];
  /** Alguma tinta anda com a célula (gradiente, bitmap ou hachura de dentro do ladrilho): cada célula leva a dela, deslocada pelo ladrilho como o palco faz. */
  readonly moves: boolean;
}

const tw = (v: number): number => Math.round(v * 20);

/** A pintura é presa ao espaço do ladrilho: a matriz dela anda junto com ele (a cor sólida fica onde está). */
const moving = (f: Fill | null): f is Fill => f !== null && (f.gradient !== undefined || f.bitmap !== undefined || f.hatch !== undefined);

/** A pintura levada por `m` (o que `transformShape` faz com a matriz de gradiente, bitmap e hachura); a sólida volta a mesma. */
function shiftFill(f: Fill | null, m: Matrix): Fill | null {
  if (!moving(f)) return f;
  if (f.bitmap) return { ...f, bitmap: { ...f.bitmap, matrix: compose(m, f.bitmap.matrix) } };
  if (f.hatch) return { ...f, hatch: { ...f.hatch, matrix: compose(m, f.hatch.matrix) } };
  return { ...f, gradient: transformGradient(f.gradient!, m) };
}

/**
 * Os trechos em que as tintas de `before` e `after` (a tinta que cada célula tem junto da divisa) diferem; os iguais somem (a tinta continua pelas duas células). Com tinta que anda com
 * a célula, `next` é o deslocamento até a célula de `after`: a tinta dela só continua a de `before` se for a mesma depois de levada até lá.
 */
function seams(before: readonly Border[], after: readonly Border[], lo: number, hi: number, next: Matrix | null): Seam[] {
  const cuts = new Set<number>([tw(lo), tw(hi)]);
  for (const b of [...before, ...after]) {
    cuts.add(tw(b.t0));
    cuts.add(tw(b.t1));
  }
  const sorted = [...cuts].filter((k) => k >= tw(lo) && k <= tw(hi)).sort((a, b) => a - b);
  const at = (list: readonly Border[], mid: number): Fill | null => list.find((b) => tw(b.t0) < mid && mid < tw(b.t1))?.fill ?? null;
  const out: Seam[] = [];
  for (let i = 0; i + 1 < sorted.length; i++) {
    const mid = (sorted[i]! + sorted[i + 1]!) / 2;
    const [fb, fa] = [at(before, mid), at(after, mid)];
    if (!sameFill(fb, next ? shiftFill(fa, next) : fa)) out.push({ t0: sorted[i]! / 20, t1: sorted[i + 1]! / 20, before: fb, after: fa });
  }
  return out;
}

const partsOf = new WeakMap<Shape, CellParts>();

/** A tinta de uma célula repartida: o miolo, a tinta junto de cada borda e o que sobra de cada divisa entre células vizinhas. */
function cellParts(ink: HatchCellInk): CellParts {
  const hit = partsOf.get(ink.shape);
  if (hit) return hit;
  const q = twipBox(ink.period);
  const interior: Edge[] = [];
  const left: Border[] = [];
  const right: Border[] = [];
  const top: Border[] = [];
  const bottom: Border[] = [];
  const same = (u: number, v: number): boolean => Math.abs(u - v) < EPS;
  for (const e of ink.shape.edges) {
    const [a, b] = [e.seg.a, e.seg.b];
    const fill = e.left ?? e.right;
    if (e.seg.line && fill) {
      const vertical = same(a[0], b[0]);
      const horizontal = same(a[1], b[1]);
      if (vertical && (same(a[0], q.minX) || same(a[0], q.maxX))) {
        if (!horizontal) (same(a[0], q.minX) ? left : right).push({ t0: Math.min(a[1], b[1]), t1: Math.max(a[1], b[1]), fill });
        continue;
      }
      if (horizontal && (same(a[1], q.minY) || same(a[1], q.maxY))) {
        (same(a[1], q.minY) ? top : bottom).push({ t0: Math.min(a[0], b[0]), t1: Math.max(a[0], b[0]), fill });
        continue;
      }
    }
    interior.push(e);
  }
  const moves = ink.shape.edges.some((e) => moving(e.left) || moving(e.right));
  const [w, h] = [ink.period.maxX - ink.period.minX, ink.period.maxY - ink.period.minY];
  const parts: CellParts = {
    q,
    interior,
    left,
    right,
    top,
    bottom,
    seamV: seams(right, left, q.minY, q.maxY, moves ? translation(w, 0) : null),
    seamH: seams(bottom, top, q.minX, q.maxX, moves ? translation(0, h) : null),
    moves,
  };
  partsOf.set(ink.shape, parts);
  return parts;
}

/**
 * Os pedaços da hachura que cobrem `area` (espaço da forma): as células de `hatchCellRange`, cada uma a tinta da célula posta em (c·w, r·h), e a matriz da hachura no fim
 * (cada ponta e controle na grade de twips). As divisas entre células vizinhas viram uma aresta só (a tinta de um lado, a do outro) e somem onde as duas tintas são a mesma:
 * o desenho emenda sem aresta de mais e sem fresta. Linear no número de células (nenhuma fusão par a par). 'dense' acima do teto, 'missing' sem o símbolo, null sem nada a desenhar.
 */
export function hatchPieces(fill: HatchFill, lookup: HatchLookup, area: Box, stack: readonly string[] = []): Shape | 'dense' | 'missing' | null {
  const ink = hatchCellInk(fill, lookup, stack);
  if (ink === 'missing' || ink === 'dense' || ink === null) return ink;
  const range = hatchCellRange(fill.matrix, ink.period, area);
  if (!range) return null;
  if (range.count * Math.max(ink.inner, 1) > HATCH_CONVERT_MAX_EDGES) return 'dense';
  const { q, interior, left, right, top, bottom, seamV, seamH, moves } = cellParts(ink);
  const w = ink.period.maxX - ink.period.minX;
  const h = ink.period.maxY - ink.period.minY;
  const [c0, c1] = range.cols;
  const [r0, r1] = range.rows;
  const edges: Edge[] = [];
  // A tinta que anda com a célula (gradiente, bitmap, hachura de dentro) vai deslocada pelo ladrilho (c·w, r·h), como o palco desenha cada ladrilho; uma pintura por célula e por
  // original, para que as arestas da mesma região continuem com o mesmo objeto.
  const shifted = new Map<string, Map<Fill, Fill>>();
  const cellFill = (c: number, r: number): ((f: Fill | null) => Fill | null) => {
    if (!moves || (c === 0 && r === 0)) return (f) => f;
    const key = `${c},${r}`;
    let made = shifted.get(key);
    if (!made) shifted.set(key, (made = new Map()));
    const by = translation(c * w, r * h);
    return (f) => {
      if (!moving(f)) return f;
      let out = made.get(f);
      if (!out) made.set(f, (out = shiftFill(f, by)!));
      return out;
    };
  };
  // Uma coordenada da célula (c, r): a divisa direita ou de baixo vai para onde a célula seguinte começa, para que as duas cheguem ao mesmo ponto.
  const px = (x: number, c: number): number => (Math.abs(x - q.maxX) < EPS ? q.minX + (c + 1) * w : x + c * w);
  const py = (y: number, r: number): number => (Math.abs(y - q.maxY) < EPS ? q.minY + (r + 1) * h : y + r * h);
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const paint = cellFill(c, r);
      for (const e of interior) {
        const a: [number, number] = [px(e.seg.a[0], c), py(e.seg.a[1], r)];
        const b: [number, number] = [px(e.seg.b[0], c), py(e.seg.b[1], r)];
        const seg = e.seg.line ? lineSeg(a, b) : curveSeg(a, [e.seg.c[0] + c * w, e.seg.c[1] + r * h], b);
        edges.push({ seg, left: paint(e.left), right: paint(e.right), stroke: null });
      }
    }
  }
  // Vertical: a divisa entre a coluna c e a c + 1 (descendo, a direita da aresta é o oeste); as bordas de fora levam null do lado de fora.
  const vertical = (x: number, r: number, t0: number, t1: number, west: Fill | null, east: Fill | null): void => {
    edges.push({ seg: lineSeg([x, py(t0, r)], [x, py(t1, r)]), left: east, right: west, stroke: null });
  };
  // Horizontal: indo para leste, a direita da aresta é o sul.
  const horizontal = (y: number, c: number, t0: number, t1: number, north: Fill | null, south: Fill | null): void => {
    edges.push({ seg: lineSeg([px(t0, c), y], [px(t1, c), y]), left: north, right: south, stroke: null });
  };
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c < c1; c++) {
      const [here, next] = [cellFill(c, r), cellFill(c + 1, r)];
      for (const s of seamV) vertical(q.minX + (c + 1) * w, r, s.t0, s.t1, here(s.before), next(s.after));
    }
    const [first, last] = [cellFill(c0, r), cellFill(c1, r)];
    for (const b of left) vertical(q.minX + c0 * w, r, b.t0, b.t1, null, first(b.fill));
    for (const b of right) vertical(q.minX + (c1 + 1) * w, r, b.t0, b.t1, last(b.fill), null);
  }
  for (let c = c0; c <= c1; c++) {
    for (let r = r0; r < r1; r++) {
      const [here, next] = [cellFill(c, r), cellFill(c, r + 1)];
      for (const s of seamH) horizontal(q.minY + (r + 1) * h, c, s.t0, s.t1, here(s.before), next(s.after));
    }
    const [first, last] = [cellFill(c, r0), cellFill(c, r1)];
    for (const b of top) horizontal(q.minY + r0 * h, c, b.t0, b.t1, null, first(b.fill));
    for (const b of bottom) horizontal(q.minY + (r1 + 1) * h, c, b.t0, b.t1, last(b.fill), null);
  }
  const placed = joinCollinear(transformShape({ edges }, fill.matrix));
  return placed.edges.length === 0 ? null : placed;
}

// ---------- A troca na forma ----------

/** As hachuras do escopo que a forma tem, sem repetir (a ordem da primeira aresta). */
function hatchesOf(shape: Shape, scope: HatchConvertScope): Fill[] {
  const out: Fill[] = [];
  const see = (f: Fill | null): void => {
    if (!f?.hatch || (scope === 'symbol' && !('symbolId' in f.hatch.source)) || out.some((o) => sameFill(o, f))) return;
    out.push(f);
  };
  for (const e of shape.edges) {
    see(e.left);
    see(e.right);
  }
  return out;
}

const isHatch = (f: Fill | null, h: Fill): boolean => f !== null && sameFill(f, h);

/** A forma com a pintura `h` trocada por `to` nos dois lados de cada aresta. */
function replaceFill(shape: Shape, h: Fill, to: Fill | null): Shape {
  return cleanupShape({ edges: shape.edges.map((e) => (isHatch(e.left, h) || isHatch(e.right, h) ? { ...e, left: isHatch(e.left, h) ? to : e.left, right: isHatch(e.right, h) ? to : e.right } : e)) });
}

/** A caixa das arestas que têm `h` de algum lado. */
function areaOf(shape: Shape, h: Fill): Box {
  let box: Box | null = null;
  for (const e of shape.edges) {
    if (!isHatch(e.left, h) && !isHatch(e.right, h)) continue;
    const b = segmentBounds(e.seg);
    box = box ? { minX: Math.min(box.minX, b.minX), minY: Math.min(box.minY, b.minY), maxX: Math.max(box.maxX, b.maxX), maxY: Math.max(box.maxY, b.maxY) } : b;
  }
  return box!;
}

/** A região de `h`: a forma só com essa pintura (o outro lado vazio), que é o que o recorte pede. */
function regionOf(shape: Shape, h: Fill): Shape {
  return { edges: shape.edges.flatMap((e) => (isHatch(e.left, h) || isHatch(e.right, h) ? [{ seg: e.seg, left: isHatch(e.left, h) ? h : null, right: isHatch(e.right, h) ? h : null, stroke: null }] : [])) };
}

/** Quantas pinturas distintas os pedaços levam e ainda se pintam uma a uma pelo corte do Brush (cada uma é uma passada pela forma); acima disso o recorte único. */
const MAX_PAINT_PASSES = 24;

/** Os pedaços de cada pintura (por `paintKey`): a região dela, só com essa pintura de um lado e o outro vazio, que é o que o corte do Brush pede como passada. */
function paintRegions(pieces: Shape): { paint: Fill; region: Shape }[] {
  const byPaint = new Map<string, { paint: Fill; edges: Edge[] }>();
  for (const e of pieces.edges) {
    for (const side of ['left', 'right'] as const) {
      const paint = e[side];
      if (!paint) continue;
      const key = paintKey(paint);
      let group = byPaint.get(key);
      if (!group) byPaint.set(key, (group = { paint, edges: [] }));
      group.edges.push({ seg: e.seg, left: side === 'left' ? paint : null, right: side === 'right' ? paint : null, stroke: null });
    }
  }
  return [...byPaint.values()].map(({ paint, edges }) => ({ paint, region: { edges } }));
}

/**
 * A forma com `h` trocada pelos `pieces`: cada pintura dos pedaços é uma passada do Paint Inside do Brush (`rewriteInSweep`) sobre a própria forma, que pinta de volta os lados que eram
 * `h` dentro dela. É a região de `h` que é cortada pelo contorno dos pedaços (que cruza a borda dela de través), e nunca o contorno dela que é recortado pelos pedaços: a borda curva de uma
 * região (oval, círculo de outra forma) e o arco dos pedaços de baixo ficam como estão, sem os arcos quase coincidentes que o recorte pela borda deixa em laço aberto. Sem `restoreUntouched`: a
 * aresta cortada que a passada não muda voltaria inteira, e quando a passada só roça uma curva (um ponto da Dots quase tangente ao círculo) sobra um pedaço dela repetido por cima. O que sobra
 * de `h` (o vão entre os pedaços) vira vazio. Os traços ficam onde estão, inteiros por cima, como o palco desenha a hachura (preenchimento antes dos traços), e os pedaços entram na própria forma,
 * então o cruzamento de duas cores iguais não escurece com alfa (é uma forma só). Muitas pinturas (gradiente ou bitmap por célula de um símbolo): o recorte `stampClipped`.
 */
function stampPieces(shape: Shape, h: Fill, pieces: Shape): Shape {
  const paints = paintRegions(pieces);
  if (paints.length > MAX_PAINT_PASSES) return stampClipped(shape, h, pieces);
  let current = shape;
  for (const { paint, region } of paints) {
    current = rewriteInSweep(current, region, { side: (_, cur) => (isHatch(cur, h) ? paint : cur), stroke: () => false }) ?? current;
  }
  return replaceFill(current, h, null);
}

/**
 * O recorte dos pedaços pela região de `h` (`clipShape`: os cruzamentos na grade de twips, o mesmo corte do Lasso) e a fusão de sempre, com os traços da forma por cima. Linear nos pedaços, e
 * por isso o caminho de quem tem uma pintura por célula; numa região de borda curva o arco do recorte e o da forma quase coincidem e podem sobrar em laço aberto.
 */
function stampClipped(shape: Shape, h: Fill, pieces: Shape): Shape {
  const clipped = clipShape(pieces, [clipRegionOf(regionOf(shape, h))]);
  const strokes: Edge[] = shape.edges.filter((e) => e.stroke).map((e) => ({ ...e, left: null, right: null }));
  const fills = strokes.length > 0 ? cleanupShape({ edges: shape.edges.map((e) => (e.stroke ? { ...e, stroke: null } : e)) }) : shape;
  const placed = clipped.edges.length > 0 ? mergeShapes(replaceFill(fills, h, null), clipped) : replaceFill(fills, h, null);
  return strokes.length > 0 ? mergeShapes(placed, { edges: strokes }) : placed;
}

const shapeMemo = new WeakMap<Shape, WeakMap<HatchLookup, Partial<Record<HatchConvertScope, { shape: Shape; report: HatchConversionReport }>>>>();

/**
 * A forma com cada hachura do escopo trocada pelos pedaços dentro da região dela. Por hachura distinta H (sameHatchFill): a área é a caixa das arestas com H de algum lado;
 * os pedaços; os lados que eram H dentro dos pedaços são pintados com a cor deles pelo corte do Brush (`stampPieces`), com os traços da forma inteiros por cima, como no palco; o vão
 * entre os pedaços fica vazio. 'missing' → H vira o sólido do bitmap que falta; sem nada a desenhar → H vira vazio; 'dense' → H fica. Sem hachura do escopo: a mesma forma. Não muta. Memo pela forma
 * (e a Library) quando a conta começa do topo.
 */
export function convertHatchShape(shape: Shape, lookup: HatchLookup, scope: HatchConvertScope = 'all', stack: readonly string[] = []): { readonly shape: Shape; readonly report: HatchConversionReport } {
  const top = stack.length === 0;
  const found = top ? shapeMemo.get(shape)?.get(lookup)?.[scope] : undefined;
  if (found) return found;
  const done = convertUncached(shape, lookup, scope, stack);
  if (top) {
    let byLookup = shapeMemo.get(shape);
    if (!byLookup) shapeMemo.set(shape, (byLookup = new WeakMap()));
    byLookup.set(lookup, { ...byLookup.get(lookup), [scope]: done });
  }
  return done;
}

function convertUncached(shape: Shape, lookup: HatchLookup, scope: HatchConvertScope, stack: readonly string[]): { readonly shape: Shape; readonly report: HatchConversionReport } {
  const hatches = hatchesOf(shape, scope);
  if (hatches.length === 0) return { shape, report: NO_HATCH_CONVERSION };
  let current = shape;
  let converted = 0;
  let dense = 0;
  for (const h of hatches) {
    const made = hatchPieces(h.hatch!, lookup, areaOf(shape, h), stack);
    if (made === 'dense') {
      dense++;
      continue;
    }
    converted++;
    if (made === 'missing') {
      current = replaceFill(current, h, { color: MISSING_BITMAP_FILL_COLOR });
      continue;
    }
    current = made === null ? replaceFill(current, h, null) : stampPieces(current, h, made);
  }
  return { shape: current, report: { converted, tweens: 0, dense } };
}

// ---------- O documento e a fonte ----------

/** Um passeio: o relatório, o escopo e a busca de símbolo, com o memo das formas que já passaram (a mesma Shape dá a mesma forma e conta uma vez). */
interface Walk {
  readonly lookup: HatchLookup;
  readonly scope: HatchConvertScope;
  report: HatchConversionReport;
  readonly shapes: Map<Shape, Shape>;
}

function convertShape(walk: Walk, shape: Shape): Shape {
  const seen = walk.shapes.get(shape);
  if (seen) return seen;
  const { shape: out, report } = convertHatchShape(shape, walk.lookup, walk.scope);
  walk.report = sumReports(walk.report, report);
  walk.shapes.set(shape, out);
  return out;
}

function convertElement(walk: Walk, e: FrameElement): FrameElement {
  if (e.text || e.bitmap) return e;
  const shape = convertShape(walk, e.shape);
  // O último filho de um grupo de máscara é a silhueta: não converte (o palco usa a região).
  const last = e.masking ? e.elements.length - 1 : -1;
  let changed = shape !== e.shape;
  const elements = e.elements.map((c, i) => {
    const out = i === last ? c : convertElement(walk, c);
    if (out !== c) changed = true;
    return out;
  });
  return changed ? { ...e, shape, elements } : e;
}

function convertKeyframe(walk: Walk, k: Keyframe): Keyframe {
  const shape = convertShape(walk, k.shape);
  let changed = shape !== k.shape;
  const elements = k.elements.map((e) => {
    const out = convertElement(walk, e);
    if (out !== e) changed = true;
    return out;
  });
  return changed ? { ...k, shape, elements } : k;
}

const contentHasHatch = (walk: Walk, c: FrameContent): boolean => tweenSources(c).some((s) => hatchesOf(s, walk.scope).length > 0);

/**
 * O Shape Tween com hachura (em qualquer ponta) vira um keyframe por quadro: o trecho é trocado pelo conteúdo que o F6 poria em cada quadro (`keyframeContentAt`), sem tween. Converter só
 * as duas pontas deixaria o player interpolar pedaços que não se correspondem. O número de quadros da camada não muda.
 */
function expandTweens(walk: Walk, layer: Layer): Layer {
  let changed = false;
  const out: Keyframe[] = [];
  layer.keyframes.forEach((k, i) => {
    const next = layer.keyframes[i + 1];
    if (k.tween !== 'shape' || tweenState(layer, i) !== 'shape' || !next || !(contentHasHatch(walk, k) || contentHasHatch(walk, next))) {
      out.push(k);
      return;
    }
    changed = true;
    walk.report = { ...walk.report, tweens: walk.report.tweens + 1 };
    const { ease: _e, hints: _h, blend: _b, classic: _c, ...bare } = k;
    out.push({ ...bare, tween: 'none', duration: 1 });
    for (let f = k.start + 1; f < k.start + k.duration; f++) {
      const content = keyframeContentAt(layer, f);
      out.push({ start: f, duration: 1, tween: 'none', shape: content?.shape ?? k.shape, elements: [] });
    }
  });
  return changed ? { ...layer, keyframes: out } : layer;
}

function convertLayer(walk: Walk, layer: Layer): Layer {
  // A camada de máscara fica: a silhueta dela é a região (o SWF, o clipPath do SVG e a máscara do .fla só usam a geometria).
  if (isFolder(layer) || layer.layerType === 'mask') return layer;
  const expanded = expandTweens(walk, layer);
  let changed = expanded !== layer;
  const keyframes = expanded.keyframes.map((k) => {
    const out = convertKeyframe(walk, k);
    if (out !== k) changed = true;
    return out;
  });
  return changed ? { ...expanded, keyframes } : layer;
}

function convertTimeline(walk: Walk, t: Timeline): Timeline {
  let changed = false;
  const layers = t.layers.map((l) => {
    const out = convertLayer(walk, l);
    if (out !== l) changed = true;
    return out;
  });
  return changed ? { ...t, layers } : t;
}

function convertLibrary(walk: Walk, library: readonly SymbolItem[]): readonly SymbolItem[] {
  let changed = false;
  const items = library.map((item) => {
    const timeline = convertTimeline(walk, item.timeline);
    if (timeline === item.timeline) return item;
    changed = true;
    return { ...item, timeline };
  });
  return changed ? items : library;
}

const NO_LIBRARY: readonly SymbolItem[] = [];
const docMemo = new WeakMap<Doc, Partial<Record<HatchConvertScope, { doc: Doc; report: HatchConversionReport }>>>();

/**
 * O documento para os gravadores: cenas, telas e símbolos da Library, grupos, Drawing Objects e o conteúdo embutido das instâncias; camadas de máscara ficam; Shape Tween com
 * hachura (de qualquer lado) vira keyframes. Sem hachura do escopo: o MESMO objeto e NO_HATCH_CONVERSION. Memo pelo documento (e escopo). Não muta.
 */
export function convertHatchDocument(doc: Doc, scope: HatchConvertScope = 'all'): { readonly doc: Doc; readonly report: HatchConversionReport } {
  const hit = docMemo.get(doc)?.[scope];
  if (hit) return hit;
  const walk: Walk = { lookup: hatchLookupOf(doc.library ?? NO_LIBRARY), scope, report: NO_HATCH_CONVERSION, shapes: new Map() };
  const timelines = doc.timelines.map((t) => convertTimeline(walk, t));
  const library = doc.library ? convertLibrary(walk, doc.library) : doc.library;
  let screens = doc.screens;
  if (screens) {
    const list = screens.screens.map((s): Screen => {
      const timeline = s.timeline ? convertTimeline(walk, s.timeline) : s.timeline;
      return timeline === s.timeline ? s : { ...s, timeline };
    });
    if (list.some((s, i) => s !== screens!.screens[i])) screens = { ...screens, screens: list };
  }
  const changed = timelines.some((t, i) => t !== doc.timelines[i]) || library !== doc.library || screens !== doc.screens;
  const done = changed
    ? { doc: { ...doc, timelines, ...(library ? { library } : {}), ...(screens ? { screens } : {}) }, report: walk.report }
    : { doc, report: walk.report };
  docMemo.set(doc, { ...docMemo.get(doc), [scope]: done });
  return done;
}

interface SourceDone {
  readonly timeline: Timeline;
  readonly library: readonly SymbolItem[];
  readonly report: HatchConversionReport;
}
const sourceMemo = new WeakMap<Timeline, WeakMap<readonly SymbolItem[], SourceDone>>();
const slideMemo = new WeakMap<readonly SlideScreenSource[], { readonly source: ExportSource; readonly report: HatchConversionReport }>();

/** O slide num passeio só: a hachura da Library e a de cada tela contam uma vez no aviso. Memo pela lista de telas (o arquivo e o SVG pedem a conversão um depois do outro). */
function convertHatchSlide(source: ExportSource, slide: readonly SlideScreenSource[]): { readonly source: ExportSource; readonly report: HatchConversionReport } {
  const hit = slideMemo.get(slide);
  if (hit) return hit;
  const library = source.library.length === 0 ? NO_LIBRARY : source.library;
  const walk: Walk = { lookup: hatchLookupOf(library), scope: 'all', report: NO_HATCH_CONVERSION, shapes: new Map() };
  const timelines = slide.map((part) => convertTimeline(walk, part.source.timeline));
  const converted = convertLibrary(walk, library);
  const symbols = converted === library ? source.library : converted;
  const changed = converted !== library || timelines.some((t, i) => t !== slide[i]!.source.timeline);
  const parts = slide.map((part, i) => ({ ...part, source: { ...part.source, timeline: timelines[i]!, library: symbols } }));
  const own = slide.findIndex((part) => part.source.timeline === source.timeline);
  const done = {
    source: changed ? { ...source, timeline: own < 0 ? source.timeline : timelines[own]!, library: symbols, slide: parts } : source,
    report: walk.report,
  };
  slideMemo.set(slide, done);
  return done;
}

/**
 * A fonte do Export Image e da impressão: a timeline e a Library convertidas pelo mesmo passeio. Sem hachura: a MESMA fonte. Memo pela timeline e Library; a Library vazia é uma só
 * (quem monta a fonte de um documento sem Library põe um `[]` novo a cada chamada, e o memo da conversão errava sempre, uma vez por folha impressa).
 */
export function convertHatchSource(source: ExportSource): { readonly source: ExportSource; readonly report: HatchConversionReport } {
  if (source.slide) return convertHatchSlide(source, source.slide);
  const library = source.library.length === 0 ? NO_LIBRARY : source.library;
  let done = sourceMemo.get(source.timeline)?.get(library);
  if (!done) {
    const walk: Walk = { lookup: hatchLookupOf(library), scope: 'all', report: NO_HATCH_CONVERSION, shapes: new Map() };
    const timeline = convertTimeline(walk, source.timeline);
    done = { timeline, library: convertLibrary(walk, library), report: walk.report };
    let byLibrary = sourceMemo.get(source.timeline);
    if (!byLibrary) sourceMemo.set(source.timeline, (byLibrary = new WeakMap()));
    byLibrary.set(library, done);
  }
  if (done.timeline === source.timeline && done.library === library) return { source, report: done.report };
  return { source: { ...source, timeline: done.timeline, library: done.library === library ? source.library : done.library }, report: done.report };
}

/** As linhas do Output: uma só, quando alguma hachura passou do teto de densidade. Vazio senão. */
export function hatchOutputLines(fileName: string, report: HatchConversionReport): string[] {
  if (report.dense === 0) return [];
  const n = report.dense;
  return [`${n} hatch fill${n === 1 ? '' : 's'} in "${fileName}" had too many tiles to become shapes and stayed empty.`];
}
