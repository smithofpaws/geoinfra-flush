// O conteúdo de um keyframe do .fla no modelo do Flush: formas, preenchimentos, traços, gradientes, trechos cúbicos, grupos e
// Drawing Objects. Recebe só registros já validados por elements.ts e é total (nunca lança). Sem fusão: o arquivo já é o resultado da fusão
// do original, e passar pela nossa levaria os cruzamentos de meio twip e os controles de 1/256 twip para a grade de twips.
import { IDENTITY, type Matrix } from '../affine';
import { MISSING_BITMAP_FILL_COLOR } from '../bitmapFill';
import type { Cubic } from '../cubic';
import type { FrameContent, GroupElement } from '../document';
import { gridMatrix } from '../fixedMatrix';
import type { Gradient } from '../gradient';
import { curveSeg, lineSeg, type Point } from '../geometry';
import { bitmapFill, emptyShape, gradientFill, mergeShapes, transformShape, translateShape, withStrokePaint, withStrokeStyle, type CubicRun, type Edge, type Fill, type FreeHandles, type Shape, type Stroke } from '../shape';
import type { FlaCubicRun, FlaElement, FlaFill, FlaGradient, FlaMatrix, FlaPrimitive, FlaGeometry, FlaStroke, FlaTwips } from './elements';
import { bitmapFromFla, instanceFromFla, textFromFla, videoFromFla, type FlaRefs } from './libraryItems';
import { flaMatrix, pivotFromFla, relativeMatrix } from './matrices';
import { primitiveMeasuresShape } from './primitives';

export { flaMatrix, relativeMatrix };

/** 1/256 twip → px: unidades / 5120. */
export const FLA_UNITS_PER_PX = 5120;

/** O gradiente do arquivo no modelo: matriz em px pela grade (gridMatrix, idempotente aqui), focalPoint só quando diferente de 0. */
export function gradientFromFla(g: FlaGradient): Gradient {
  return {
    kind: g.kind,
    stops: g.stops.map((s) => ({ color: s.color, position: s.position })),
    overflow: g.overflow,
    linearRGB: g.linearRGB,
    matrix: gridMatrix(flaMatrix(g.matrix)),
    ...(g.focalPoint !== 0 ? { focalPoint: g.focalPoint } : {}),
  };
}

/** Sólido = { color }; gradiente = gradientFill(gradientFromFla(g), f.color): a cor antes do tipo fica como `solid` (o Info a mostra). */
export function fillFromFla(f: FlaFill, refs?: FlaRefs): Fill {
  if (f.bitmap) {
    // A matriz do arquivo está em 1/20 de px por pixel do bitmap e tx/ty em twips; no modelo, tudo em px (÷ 20, sem arredondar). Item ausente: vermelho, como o original pinta.
    const mediaId = refs?.media.get(f.bitmap.media);
    if (mediaId === undefined) return { color: MISSING_BITMAP_FILL_COLOR };
    const [a, b, c, d, tx, ty] = f.bitmap.matrix.map((v) => v / 20) as [number, number, number, number, number, number];
    return bitmapFill({ mediaId, matrix: { a, b, c, d, tx, ty }, ...(f.bitmap.clipped ? { clipped: true as const } : {}) });
  }
  return f.gradient ? gradientFill(gradientFromFla(f.gradient), f.color) : { color: f.color };
}

/**
 * { color, thickness: twips / 20, cap, join, miterLimit: max(1, miter) } com withStrokeStyle (padrão em px, Sharp corners, Scale,
 * Hinting) e, com gradiente no preenchimento do traço, withStrokePaint(…, gradientFill(…)). O Flush não aceita Miter abaixo de 1.
 */
export function strokeFromFla(s: FlaStroke, refs?: FlaRefs): Stroke {
  const { pattern } = s.style;
  const base: Stroke = { color: s.color, thickness: s.thickness / 20, cap: s.style.cap, join: s.style.join, miterLimit: Math.max(1, s.style.miter) };
  const styled = withStrokeStyle(base, {
    pattern:
      pattern.kind === 'solid'
        ? null
        : pattern.kind === 'dashed'
          ? { kind: 'dashed', dash: pattern.dash / 20, gap: pattern.gap / 20 }
          : pattern.kind === 'dotted'
            ? { kind: 'dotted', space: pattern.space / 20 }
            : pattern,
    sharpCorners: s.style.sharpCorners,
    scale: s.style.scale,
    hinting: s.style.hinting,
  });
  if (s.fill.bitmap) return withStrokePaint(styled, fillFromFla(s.fill, refs));
  return s.fill.gradient ? withStrokePaint(styled, gradientFill(gradientFromFla(s.fill.gradient))) : styled;
}

const px = (twips: number): number => twips / 20;
const twipsPoint = (p: FlaTwips): Point => [px(p[0]), px(p[1])];

function runOf(r: FlaCubicRun): CubicRun {
  const cubic: Cubic = [twipsPoint(r.cubic[0]), twipsPoint(r.cubic[1]), twipsPoint(r.cubic[2]), twipsPoint(r.cubic[3])];
  const free: FreeHandles = { ...(r.freeStart ? { start: twipsPoint(r.freeStart) } : {}), ...(r.freeEnd ? { end: twipsPoint(r.freeEnd) } : {}) };
  return r.freeStart || r.freeEnd ? { cubic, free } : { cubic };
}

const key = (x: number, y: number): string => `${x},${y}`;

/** Onde cada ponto da curva de uma cadeia aparece: [trecho, posição na cadeia], na ordem do arquivo. */
function chainIndex(runs: readonly FlaCubicRun[]): Map<string, [number, number][]> {
  const index = new Map<string, [number, number][]>();
  runs.forEach((run, ri) =>
    run.chain.forEach((c, ci) => {
      if (c.control) return;
      const k = key(c.point[0] * 256, c.point[1] * 256);
      const at = index.get(k);
      if (at) at.push([ri, ci]);
      else index.set(k, [[ri, ci]]);
    }),
  );
  return index;
}

/** O primeiro trecho cuja cadeia tem os pontos da aresta em seguida, em qualquer sentido (ou -1). */
function runOfEdge(edge: FlaGeometry['edges'][number], runs: readonly FlaCubicRun[], index: Map<string, [number, number][]>): number {
  for (const [ri, ci] of index.get(key(edge.from[0], edge.from[1])) ?? []) {
    const chain = runs[ri]!.chain;
    for (const step of [1, -1]) {
      const first = chain[ci + step];
      if (!first) continue;
      if (edge.control) {
        const last = chain[ci + 2 * step];
        if (first.control && first.point[0] * 256 === edge.control[0] && first.point[1] * 256 === edge.control[1] && last && !last.control && last.point[0] * 256 === edge.to[0] && last.point[1] * 256 === edge.to[1]) return ri;
      } else if (!first.control && first.point[0] * 256 === edge.to[0] && first.point[1] * 256 === edge.to[1]) return ri;
    }
  }
  return -1;
}

/**
 * As arestas na ordem do arquivo: lineSeg/curveSeg em px, left/right/stroke pelos índices (um objeto por estilo), e `run` no trecho cuja
 * cadeia contém a aresta (em qualquer sentido; o primeiro trecho do arquivo que a contém; um CubicRun por trecho, com `free` só quando há
 * alça). Trecho sem aresta não aparece. Não funde nem limpa.
 */
export function shapeFromFla(data: FlaGeometry, refs?: FlaRefs): Shape {
  const fills = data.fills.map((f) => fillFromFla(f, refs));
  const strokes = data.strokes.map((s) => strokeFromFla(s, refs));
  const index = data.cubicRuns.length > 0 ? chainIndex(data.cubicRuns) : null;
  const made = new Map<number, CubicRun>();
  const at = (u: readonly [number, number]): Point => [u[0] / FLA_UNITS_PER_PX, u[1] / FLA_UNITS_PER_PX];
  const edges: Edge[] = data.edges.map((e) => {
    const a = at(e.from);
    const b = at(e.to);
    const edge: Edge = {
      seg: e.control ? curveSeg(a, at(e.control), b) : lineSeg(a, b),
      left: e.left > 0 ? fills[e.left - 1]! : null,
      right: e.right > 0 ? fills[e.right - 1]! : null,
      stroke: e.stroke > 0 ? strokes[e.stroke - 1]! : null,
    };
    const ri = index ? runOfEdge(e, data.cubicRuns, index) : -1;
    if (ri < 0) return edge;
    let run = made.get(ri);
    if (!run) made.set(ri, (run = runOf(data.cubicRuns[ri]!)));
    return { ...edge, run };
  });
  return { edges };
}

/**
 * Os dados da forma deslocados de (tx, ty) twips: arestas, trechos cúbicos e as matrizes dos gradientes (preenchimento e traço). Sem arredondar: o
 * arquivo guarda 1/256 de twip e a translação é um número inteiro de twips (a soma é exata nas unidades do arquivo).
 */
function translateData(data: FlaGeometry, tx: number, ty: number): FlaGeometry {
  const [dx, dy] = [tx * 256, ty * 256];
  const move = (p: FlaTwips): FlaTwips => [p[0] + dx, p[1] + dy];
  const moveGradient = (f: FlaFill): FlaFill => f.bitmap ? { ...f, bitmap: { ...f.bitmap, matrix: [f.bitmap.matrix[0], f.bitmap.matrix[1], f.bitmap.matrix[2], f.bitmap.matrix[3], f.bitmap.matrix[4] + tx, f.bitmap.matrix[5] + ty] } } : (f.gradient ? { ...f, gradient: { ...f.gradient, matrix: [f.gradient.matrix[0], f.gradient.matrix[1], f.gradient.matrix[2], f.gradient.matrix[3], f.gradient.matrix[4] + tx, f.gradient.matrix[5] + ty] } } : f);
  return {
    ...data,
    fills: data.fills.map(moveGradient),
    strokes: data.strokes.map((s) => ({ ...s, fill: moveGradient(s.fill) })),
    edges: data.edges.map((e) => ({ ...e, from: move(e.from), to: move(e.to), control: e.control ? move(e.control) : null })),
    cubicRuns: data.cubicRuns.map((r) => ({
      cubic: [move(r.cubic[0]), move(r.cubic[1]), move(r.cubic[2]), move(r.cubic[3])],
      chain: r.chain.map((c) => ({ ...c, point: move(c.point) })),
      freeStart: r.freeStart ? move(r.freeStart) : null,
      freeEnd: r.freeEnd ? move(r.freeEnd) : null,
    })),
  };
}

/**
 * A forma solta do keyframe com a matriz do quadro (que leva as arestas ao palco; ausente = identidade). A translação, que é o que os arquivos
 * reais trazem (as camadas estáticas de um arquivo real do acervo vêm com -132,65 e -143 px), desloca os dados sem arredondar; matriz com giro ou
 * escala passa por `transformShape` (twips, como o original faz ao aplicar uma transformação).
 */
export function looseShapeFromFla(data: FlaGeometry, matrix?: FlaMatrix, refs?: FlaRefs): Shape {
  if (!matrix) return shapeFromFla(data, refs);
  if (matrix[0] === 1 && matrix[1] === 0 && matrix[2] === 0 && matrix[3] === 1) return shapeFromFla(translateData(data, matrix[4], matrix[5]), refs);
  return transformShape(shapeFromFla(data, refs), flaMatrix(matrix));
}

/** Um filho de grupo ou um elemento do keyframe, convertido (grupo, Drawing Object, instância, bitmap ou texto); null = não entra. */
function elementFromFla(el: FlaElement, parent: Matrix, refs: FlaRefs | undefined): GroupElement | null {
  switch (el.kind) {
    case 'group':
    case 'drawingObject':
      return groupFromFla(el, parent, refs);
    case 'graphic':
    case 'movieClip':
    case 'button':
      return refs ? instanceFromFla(el, parent, refs) : null;
    case 'bitmap':
      return refs ? bitmapFromFla(el, parent, refs) : null;
    case 'video':
      return refs ? videoFromFla(el, parent, refs) : null;
    case 'text':
      return textFromFla(el, parent);
    case 'rectanglePrimitive':
    case 'ovalPrimitive':
      return primitiveFromFla(el, parent, refs);
    default:
      return null;
  }
}

/** Cada ponto das arestas na grade de meio twip (1/40 px): tira o ruído de ponto flutuante da soma do translateShape (a translação é de twips inteiros, a conta é exata em meios twips). */
function onHalfTwips(shape: Shape): Shape {
  const snap = (q: Point): Point => [Math.round(q[0] * 40) / 40 + 0, Math.round(q[1] * 40) / 40 + 0];
  return { edges: shape.edges.map((e) => (e.run ? e : { ...e, seg: e.seg.line ? lineSeg(snap(e.seg.a), snap(e.seg.b)) : curveSeg(snap(e.seg.a), snap(e.seg.c), snap(e.seg.b)) })) };
}

/**
 * O primitivo como Drawing Object no lugar dele (o que o original dá ao converter): conteúdo = shapeFromFla(data) (o original) ou
 * mergeShapes(emptyShape(), primitiveMeasuresShape(medidas, fillFromFla(data.fills[0]), strokeFromFla(data.strokes[0]))) (XFL);
 * depois a matriz do primitivo assada nos pontos: identidade = como está; só translação = exata (no original nas unidades do arquivo; no XFL por
 * translateShape); o resto = transformShape(…, flaMatrix(m), 'products') (cada ponto no twip, como o bakeElement; o traço não muda de
 * espessura; os gradientes vão junto). GroupElement { kind: 'group', drawingObject: true, shape, elements: [], matrix: relativeMatrix(parent,
 * identidade) quando não é identidade, locked: true quando travado }, sem pivot. null = nada a desenhar (conteúdo sem aresta antes ou depois de assar).
 * Com o .fla já é a fusão do original (sem fusão aqui); o desenho das medidas passa pelo mesmo caminho do Drawing Object novo (addDrawingObject).
 */
export function primitiveFromFla(el: FlaPrimitive, parent: Matrix, refs?: FlaRefs): GroupElement | null {
  const m = el.matrix;
  const translation = m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1;
  const identity = translation && m[4] === 0 && m[5] === 0;
  let baked: Shape;
  if (el.drawing === 'edges') {
    // Só translação: desloca os dados nas unidades do arquivo (exato), como a forma solta.
    baked = translation ? shapeFromFla(identity ? el.data : translateData(el.data, m[4], m[5]), refs) : transformShape(shapeFromFla(el.data, refs), flaMatrix(m), 'products');
  } else {
    const fill = el.data.fills[0];
    const stroke = el.data.strokes[0];
    const drawn = primitiveMeasuresShape(el.measures, fill ? fillFromFla(fill, refs) : null, stroke ? strokeFromFla(stroke, refs) : null);
    const content = drawn ? mergeShapes(emptyShape(), drawn) : emptyShape();
    baked = identity ? content : translation ? onHalfTwips(translateShape(content, m[4] / 20, m[5] / 20)) : transformShape(content, flaMatrix(m), 'products');
  }
  if (baked.edges.length === 0) return null;
  const matrix = relativeMatrix(parent, IDENTITY);
  return { kind: 'group', shape: baked, elements: [], drawingObject: true, ...(matrix ? { matrix } : {}), ...(el.locked ? { locked: true as const } : {}) };
}

/**
 * Um CPicShape como GroupElement: shape = shapeFromFla(data), elements = os filhos (grupo, Drawing Object e, com `refs`, instância,
 * bitmap e texto) convertidos com `parent` = a absoluta deste, matrix = relativeMatrix(parent, flaMatrix(el.matrix)), drawingObject, locked e
 * pivot = M⁻¹·p no twip (ausente quando o ponto nunca foi definido). null quando não sobra aresta nem elemento.
 */
export function groupFromFla(el: Extract<FlaElement, { kind: 'group' | 'drawingObject' }>, parent: Matrix, refs?: FlaRefs): GroupElement | null {
  const absolute = flaMatrix(el.matrix);
  const elements: GroupElement[] = [];
  for (const child of el.children) {
    const g = elementFromFla(child, absolute, refs);
    if (g) elements.push(g);
  }
  const shape = shapeFromFla(el.data, refs);
  if (shape.edges.length === 0 && elements.length === 0) return null;
  const matrix = relativeMatrix(parent, absolute);
  const pivot = pivotFromFla(el.point, absolute);
  return {
    kind: 'group',
    shape,
    elements,
    ...(el.kind === 'drawingObject' ? { drawingObject: true as const } : {}),
    ...(matrix ? { matrix } : {}),
    ...(el.locked ? { locked: true as const } : {}),
    ...(pivot ? { pivot } : {}),
  };
}

/**
 * O conteúdo de um keyframe: a forma solta (o elemento 'shape', se houver) e os grupos, Drawing Objects e (com `refs`) instâncias e
 * bitmaps de baixo para cima (parent = identidade); o primitivo entra como Drawing Object no lugar dele. null (keyframe ressincronizado) = vazio.
 */
export function frameContentFromFla(elements: readonly FlaElement[] | null, refs?: FlaRefs): FrameContent {
  if (!elements) return { shape: emptyShape(), elements: [] };
  const loose = elements.find((e): e is Extract<FlaElement, { kind: 'shape' }> => e.kind === 'shape');
  const stacked: GroupElement[] = [];
  for (const el of elements) {
    const g = elementFromFla(el, IDENTITY, refs);
    if (g) stacked.push(g);
  }
  return { shape: loose ? looseShapeFromFla(loose.data, loose.matrix, refs) : emptyShape(), elements: stacked };
}
