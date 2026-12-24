// Paint Bucket e Ink Bottle no modo de fusão: pintar uma região fechada (mesmo vazia) e aplicar traço
// às bordas de um preenchimento ou a um traço inteiro.

import type { Matrix } from './affine';
import { canonicalColor } from './color';
import { gapClosures, gapWidth, insertClosures } from './gaps';
import type { Point, Segment } from './geometry';
import { withMatrix } from './gradient';
import { lockedBitmapMatrix } from './bitmapFill';
import { centeredStrokeBitmap, fitBucketBitmap, fitBucketFill, fitInkStroke } from './gradientPlace';
import { hitTest } from './selection';
import {
  cleanupShape,
  directedSeg,
  insideLoop,
  loopArea,
  pointKey,
  sameFill,
  sameStroke,
  sharpestRightTurn,
  sideKey,
  sideSamples,
  type EdgeSide,
  type Fill,
  type Shape,
  type Stroke,
} from './shape';
// Só o tipo: toolOptions → eraser → paint não pode virar um ciclo em tempo de execução.
import type { GapSize } from './toolOptions';

export interface Loop {
  sides: EdgeSide[];
  segs: Segment[];
  area: number;
}

/**
 * Todos os laços do desenho, considerando todas as arestas (com ou sem preenchimento): cada lado de
 * aresta é percorrido uma vez, virando o máximo à direita em cada vértice. Laços de área positiva são
 * bordas externas de regiões; os de área negativa ou nula (componentes soltos, linhas isoladas) são
 * buracos da região que os contém.
 */
export function planarLoops(shape: Shape): Loop[] {
  const sides = shape.edges.flatMap((_, edge): EdgeSide[] => [{ edge, side: 'right' }, { edge, side: 'left' }]);
  const segs = sides.map((es) => directedSeg(shape, es));
  const byStart = new Map<string, number[]>();
  segs.forEach((s, i) => byStart.set(pointKey(s.a), [...(byStart.get(pointKey(s.a)) ?? []), i]));
  const next = (i: number) => sharpestRightTurn(segs[i]!, (byStart.get(pointKey(segs[i]!.b)) ?? []).map((k) => [k, segs[k]!] as const));

  const used = new Set<number>();
  const loops: Loop[] = [];
  for (let i = 0; i < segs.length; i++) {
    if (used.has(i)) continue;
    const members: number[] = [];
    let cur = i;
    do {
      used.add(cur);
      members.push(cur);
      cur = next(cur);
    } while (cur !== -1 && !used.has(cur));
    const loopSegs = members.map((k) => segs[k]!);
    loops.push({ sides: members.map((k) => sides[k]!), segs: loopSegs, area: loopArea(loopSegs) });
  }
  return loops;
}

const AREA_EPS = 1e-9;

/** Menor borda externa que contém o ponto, ou undefined se o ponto estiver fora de tudo. */
function smallestContaining(loops: Loop[], p: Point): Loop | undefined {
  return loops.filter((l) => l.area > AREA_EPS && insideLoop(l.segs, p)).sort((x, y) => x.area - y.area)[0];
}

/** Uma região fechada do desenho (mesmo sem cor): a borda externa e os laços que a furam. */
export interface PlanarFace {
  outer: Loop;
  holes: Loop[];
}

/**
 * As regiões fechadas de `planarLoops` (laços de área positiva) com os buracos de cada uma. Laço de área nula ou negativa
 * (ilha, linha solta) é buraco da menor região que contém um ponto logo do lado direito do primeiro lado dele; os que não
 * estão dentro de nenhuma região são o lado de fora de tudo (`outside`).
 */
export function planarFaces(shape: Shape): { faces: PlanarFace[]; outside: Loop[] } {
  const loops = planarLoops(shape);
  const faces = loops.filter((l) => l.area > AREA_EPS).map((outer): PlanarFace => ({ outer, holes: [] }));
  const byOuter = new Map(faces.map((f) => [f.outer, f] as const));
  const outside: Loop[] = [];
  for (const l of loops) {
    if (l.area > AREA_EPS) continue;
    const container = smallestContaining(loops, sideSamples(l.segs[0]!).right);
    if (container) byOuter.get(container)!.holes.push(l);
    else outside.push(l);
  }
  return { faces, outside };
}

/** Lados de aresta que delimitam a região fechada onde está p (borda externa e buracos), ou null. */
export function regionAt(shape: Shape, p: Point): EdgeSide[][] | null {
  const { faces } = planarFaces(shape);
  const outer = smallestContaining(faces.map((f) => f.outer), p);
  if (!outer) return null;
  const face = faces.find((f) => f.outer === outer)!;
  return [outer.sides, ...face.holes.map((h) => h.sides)];
}

/**
 * Localizador de regiões fechadas (as de `regionAt`, contando todas as arestas, com ou sem
 * preenchimento): devolve uma chave estável por região e 'outside' fora de tudo. Monta os laços uma
 * vez, para ser chamado em muitas amostras (Erase Inside decide por região, não por cor).
 */
export function regionLocator(shape: Shape): (p: Point) => string {
  const loops = planarLoops(shape);
  const keys = new Map(loops.map((l, i) => [l, `r${i}`] as const));
  return (p) => {
    const outer = smallestContaining(loops, p);
    return outer ? keys.get(outer)! : 'outside';
  };
}

/** Opções do Paint Bucket que dependem do que o usuário escolheu na área Options e do zoom. */
export interface BucketOptions {
  /** Gap Size da área Options. */
  gap: GapSize;
  /** Tamanho de um pixel de tela em pixels do desenho (1 / zoom), o mesmo `pixel` da Eraser e do Lasso. */
  pixel: number;
  /** Lock Fill ligado: o gradiente (ou o bitmap, com a..d ÷ 20) vai com esta matriz como está, sem ajustar à região. */
  lock?: Matrix;
}

/** Pinta os lados de `region` com `fill`: a própria forma se já têm essa cor, senão a forma nova (limpa). */
function fillRegion(shape: Shape, region: EdgeSide[][], tint: Fill, click: Point, original: Shape = shape, lock?: Matrix): Shape {
  const sides = region.flat();
  // O gradiente da barra ganha a matriz da região (linear no meio da caixa, radial no clique); o bitmap, 1:1 no meio da caixa dela.
  // Com o Lock Fill a matriz travada vale como está.
  const segs = (): Segment[] => sides.map((es) => directedSeg(shape, es));
  const fill = tint.bitmap
    ? lock
      ? { ...tint, bitmap: { ...tint.bitmap, matrix: lockedBitmapMatrix(lock) } }
      : fitBucketBitmap(tint, segs())
    : tint.gradient
      ? lock
        ? { ...tint, gradient: withMatrix(tint.gradient, lock) }
        : fitBucketFill(tint, segs(), click)
      : tint;
  if (sides.every((es) => sameFill(shape.edges[es.edge]![es.side], fill))) return original;
  const keys = new Set(sides.map(sideKey));
  return cleanupShape({
    edges: shape.edges.map((e, i) => ({
      ...e,
      left: keys.has(`${i}L`) ? fill : e.left,
      right: keys.has(`${i}R`) ? fill : e.right,
    })),
  });
}

/**
 * Paint Bucket: pinta a região fechada em p com `fill`, inclusive áreas vazias cercadas por arestas.
 * Devolve null fora de qualquer região e a própria forma quando a região já tem essa cor.
 *
 * Com Gap Size (`options.gap` diferente de 'none'), as passagens mais estreitas que o limite (em pixels de tela, então
 * dependem do zoom) são fechadas por arestas retas sem traço (`gaps.ts`): a região é a do clique com as passagens
 * fechadas, e só ficam os fechamentos da borda dela, com a cor dentro e o que havia fora do outro lado. Região que
 * continua aberta: null, nada muda (como o original).
 */
export function paintBucket(shape: Shape, p: Point, fill: Fill, options?: BucketOptions): Shape | null {
  const closures = options ? gapClosures(shape, gapWidth(options.gap, options.pixel)) : [];
  if (closures.length === 0) {
    const region = regionAt(shape, p);
    return region && fillRegion(shape, region, fill, p, shape, options?.lock);
  }
  // Análise: a região do clique com todos os fechamentos. Os que têm a região dos dois lados (uma ponte, como uma ilha
  // ligada à borda) e os que não a tocam não mudam a região e saem; ficam os que aparecem na borda por um lado só.
  const aug = insertClosures(shape, closures);
  const region = regionAt(aug.shape, p);
  if (!region) return null;
  const onBorder = new Map<number, number>();
  for (const es of region.flat()) onBorder.set(es.edge, (onBorder.get(es.edge) ?? 0) + 1);
  const kept = closures.filter((_, i) => onBorder.get(aug.closureEdges[i]!) === 1);
  // Pintura: sem nenhum fechamento na borda a região é a mesma da forma de entrada; senão entram só os que ficaram
  // (dividir um traço por um fechamento descartado não se desfaz na limpeza, numa curva).
  if (kept.length === 0) {
    const plain = regionAt(shape, p);
    return plain && fillRegion(shape, plain, fill, p, shape, options?.lock);
  }
  const closed = insertClosures(shape, kept).shape;
  const painted = regionAt(closed, p);
  return painted && fillRegion(closed, painted, fill, p, shape, options?.lock);
}


/**
 * Traços em sequência com o traço `start`: passa pelos vértices onde só dois traços iguais se encontram
 * (cantos), mas para nos cruzamentos, pontas soltas e onde o traço muda. Como o original: o Ink Bottle
 * muda os quatro lados do retângulo; numa linha que cruza o retângulo, só o trecho até o cruzamento; num
 * retângulo com um lado de outra cor, só os lados da cor clicada.
 */
export function strokeChain(shape: Shape, start: number): Set<number> {
  const at = new Map<string, number[]>();
  shape.edges.forEach((e, i) => {
    if (e.stroke) for (const p of [e.seg.a, e.seg.b]) at.set(pointKey(p), [...(at.get(pointKey(p)) ?? []), i]);
  });
  const chain = new Set([start]);
  const queue = [start];
  while (queue.length) {
    const e = shape.edges[queue.pop()!]!;
    for (const p of [e.seg.a, e.seg.b]) {
      const list = at.get(pointKey(p)) ?? [];
      if (list.length !== 2) continue;
      for (const k of list) {
        if (chain.has(k) || !sameStroke(shape.edges[k]!.stroke, e.stroke!)) continue;
        chain.add(k);
        queue.push(k);
      }
    }
  }
  return chain;
}

/**
 * Ink Bottle: num traço, troca a sequência de traços de `strokeChain`; num preenchimento, põe o traço em todas as bordas da região (inclusive as dos buracos). Devolve null quando não há nada em p e
 * a própria forma quando nada muda.
 */
export function inkBottle(shape: Shape, p: Point, stroke: Stroke, tolerance: number): Shape | null {
  const hit = hitTest(shape, p, tolerance);
  if (!hit) return null;
  const edges = hit.kind === 'stroke' ? strokeChain(shape, hit.edge) : new Set(hit.face.loops.flat().map((es) => es.edge));
  // O gradiente do traço ganha a matriz das arestas trocadas (caixa + meia espessura); o bitmap é centrado na forma inteira.
  const inked = stroke.gradient ? fitInkStroke(stroke, [...edges].map((i) => shape.edges[i]!.seg)) : centeredStrokeBitmap(stroke, shape);
  if ([...edges].every((i) => sameStroke(shape.edges[i]!.stroke, inked))) return shape;
  return { edges: shape.edges.map((e, i) => (edges.has(i) ? { ...e, stroke: inked } : e)) };
}

export type PickedStyle =
  | { kind: 'stroke'; stroke: Stroke }
  | { kind: 'fill'; fill: Fill }
  /** Pixel de um bitmap não separado: a cor guardada, "#rrggbb" ou "#rrggbbaa" canônica (pixelPickColor). */
  | { kind: 'pixel'; color: string }
  /** A letra de um campo de texto: a cor dela, canônica; a ferramenta seguinte é a Text. */
  | { kind: 'text'; color: string };

/** A cor de um pixel de alfa 0: o original não guarda o RGB dele, e o Eyedropper entrega este. */
const TRANSPARENT_PIXEL_COLOR = '#01010100'; // doc-color: a cor que o original entrega de um pixel transparente

/**
 * A cor que o Eyedropper pega de um pixel guardado `[r, g, b, a]` (o de PixelSource: no lossless com alfa, R, G, B já pré-multiplicados): R, G, B como
 * estão e o alfa guardado; item sem alfa (`hasAlpha` falso: lossless sem alfa, JPEG) é opaco; alfa 0 dá "#01010100". Canônica como Fill.color
 * (minúscula, sem "ff" no fim).
 */
export function pixelPickColor(px: readonly [number, number, number, number], hasAlpha: boolean): string {
  const [r, g, b, a] = px;
  if (hasAlpha && a === 0) return TRANSPARENT_PIXEL_COLOR;
  const hex = (v: number) => v.toString(16).padStart(2, '0');
  const alpha = hasAlpha ? a : 255;
  return canonicalColor(`#${hex(r)}${hex(g)}${hex(b)}${hex(alpha)}`)!;
}

/**
 * Eyedropper: o traço (dentro da tolerância) ou o preenchimento sob o ponto. Como no original, quem usa
 * troca para o Ink Bottle ou o Paint Bucket com o estilo pego.
 */
export function eyedropper(shape: Shape, p: Point, tolerance: number): PickedStyle | null {
  const hit = hitTest(shape, p, tolerance);
  if (!hit) return null;
  return hit.kind === 'stroke' ? { kind: 'stroke', stroke: shape.edges[hit.edge]!.stroke! } : { kind: 'fill', fill: hit.face.fill };
}
