// Comparação de uma forma do Flush com a geometria que o original exportou (`elements[].shape` dos
// JSON). Puro: devolve a lista de diferenças e deixa o `expect` para quem testa.
//

import type { GroupElement, SymbolItem } from './document';
import { bakeElement } from './group';
import type { ElementProbe } from './groupScenario';
import { gridMatrix } from './fixedMatrix';
import { gradientFill, isRoughPattern, paintLook, strokePaintOf, strokeScale, withStrokePaint, withStrokeStyle, type Fill, type StrokePattern, type StrokeScale } from './shape';
import { roughParamsFromJsfl } from './roughParams';
import { GRADIENT_SIZE_PX, withFocalPoint, type Gradient, type GradientOverflow } from './gradient';
import { buildEdgeIndex, fillAt, shapeFaces, strokeCap, strokeJoin, strokeMiter, summarizeShape, type CapType, type CubicRun, type Edge, type JoinType, type Shape, type Stroke } from './shape';
import { curveSeg, distanceToSegment, lineSeg, pointAt, segmentLength, type Point, type Segment } from './geometry';
import { planarLoops } from './paint';
import type { Cubic } from './cubic';
import { allChains, anchorPoints, chainCubic } from './subselection';

export interface RefEdge {
  line: number | boolean;
  points: [Point, Point, Point];
  /** `cap`, `join` e `miter` só existem nos JSON mais novos; sem eles a comparação de estilo não os confere. */
  stroke: {
    color: string;
    thickness: number;
    cap?: CapType;
    join?: JoinType;
    miter?: number;
    shapeFill?: RefFill;
    /** O estilo e os campos que a exportação do original grava (só quando não são o padrão); o original lê Dash e Dot spacing pela parte inteira. */
    style?: string;
    dash1?: number;
    dash2?: number;
    dotSpace?: number;
    /** Os campos dos três estilos aleatórios (textos do original; o Length vem deslocado). */
    pattern?: string;
    waveHeight?: string;
    waveLength?: string;
    dotSize?: string;
    variation?: string;
    density?: string;
    hatchThickness?: string;
    space?: string;
    jiggle?: string;
    rotate?: string;
    curve?: string;
    length?: string;
    breakAtCorners?: boolean;
    scaleType?: string;
    strokeHinting?: boolean;
  } | null;
}
/** O preenchimento (ou o `shapeFill` do traço) como o original o exporta; `matrixRaw` tem a matriz com toda a precisão ("a b c d tx ty"). */
export interface RefFill {
  style?: string;
  color: string;
  colorArray?: string[];
  posArray?: number[];
  overflow?: string;
  linearRGB?: boolean;
  matrixRaw?: string;
  matrix?: number[];
  /** O foco do radial (original `focalPoint`); ausente = 0. */
  focalPoint?: number;
}

export interface RefContour {
  fill: RefFill | null;
  interior: boolean;
  orientation: number;
  loop: { edge: number; from: Point }[];
}
export interface RefShape {
  edges: RefEdge[];
  contours: RefContour[];
}

/** A forma de um JSON exportado pelo original (`elements[].shape`), vazia quando não há. */
export function refShapeOf(json: unknown): RefShape {
  const elements = (json as { elements?: { shape?: RefShape }[] }).elements ?? [];
  return elements.find((e) => e.shape)?.shape ?? { edges: [], contours: [] };
}

/** Elemento exportado pelo original: forma solta (`shape`) ou grupo (`members`, recursivo). */
export interface RefElement {
  isGroup: boolean;
  /** Só nos JSON; os dizem `false` ou não trazem o campo. */
  isDrawingObject?: boolean;
  left: number;
  top: number;
  width: number;
  height: number;
  shape?: RefShape;
  members?: RefElement[];
  /** Só nos JSON: 'instance' para uma instância de símbolo (`isGroup` vem null). */
  type?: string;
  /** a, b, c, d, tx, ty do elemento (instância ou grupo transformado), como o original os lê. */
  matrix?: number[];
  symbol?: string;
}

/** `elements` de um JSON exportado, na ordem do original (de baixo para cima). */
export function refElementsOf(json: unknown): RefElement[] {
  return (json as { elements?: RefElement[] }).elements ?? [];
}

/**
 * O preenchimento do original como o nosso `Fill`: 'solid' é só a cor; 'linearGradient'/'radialGradient' viram `gradientFill` com os
 * ponteiros, o Overflow (minúsculo), o Linear RGB e a matriz de `matrixRaw` (ou `matrix`) na grade do original.
 */
export function refPaint(f: RefFill): Fill {
  if (f.style !== 'linearGradient' && f.style !== 'radialGradient') return { color: f.color };
  const m = f.matrixRaw ? f.matrixRaw.split(' ').map(Number) : (f.matrix ?? [1, 0, 0, 1, 0, 0]);
  return gradientFill(
    withFocalPoint(
      {
        kind: f.style === 'linearGradient' ? 'linear' : 'radial',
        stops: f.colorArray!.map((color, i) => ({ color, position: f.posArray![i]! })),
        overflow: (f.overflow ?? 'Extend').toLowerCase() as GradientOverflow,
        linearRGB: !!f.linearRGB,
        matrix: gridMatrix({ a: m[0]!, b: m[1]!, c: m[2]!, d: m[3]!, tx: m[4]!, ty: m[5]! }),
      },
      f.focalPoint ?? 0,
    ),
  );
}

const near = (p: Point, q: Point, tol: number) => Math.abs(p[0] - q[0]) <= tol && Math.abs(p[1] - q[1]) <= tol;
const isLine = (f: RefEdge) => !!f.line;

/** Aresta do original com o mesmo desenho que a nossa (qualquer sentido; curvas com o controle). */
export function sameRefEdge(e: Edge, f: RefEdge, tol: number): boolean {
  const [a, c, b] = f.points;
  return e.seg.line === isLine(f) && ((near(e.seg.a, a, tol) && near(e.seg.b, b, tol)) || (near(e.seg.a, b, tol) && near(e.seg.b, a, tol))) && (e.seg.line || near(e.seg.c, c, tol));
}

/** O padrão do traço do original (Dashed e Dotted; Ragged, Stipple e Hatched pelos textos do original); null = Solid. */
function refPattern(f: NonNullable<RefEdge['stroke']>): StrokePattern | null {
  switch (f.style) {
    case 'dashed':
      return { kind: 'dashed', dash: f.dash1 ?? 0, gap: f.dash2 ?? 0 };
    case 'dotted':
      return { kind: 'dotted', space: f.dotSpace ?? 0 };
    case 'ragged':
    case 'stipple':
    case 'hatched':
      return { kind: f.style, ...roughParamsFromJsfl(f.style, f as unknown as Record<string, unknown>) } as StrokePattern;
    default:
      return null;
  }
}

/**
 * O traço do original como o nosso Stroke: cor, espessura, padrão (Dashed e Dotted; os outros estilos não existem aqui e ficam Solid),
 * Sharp corners, Scale e Hinting. Cap, Join e Miter só entram com `withCaps` (a comparação de forma não os usa).
 */
export function refStroke(f: NonNullable<RefEdge['stroke']>, withCaps = false): Stroke {
  const caps = withCaps ? { ...(f.cap ? { cap: f.cap } : {}), ...(f.join ? { join: f.join } : {}), ...(f.miter !== undefined ? { miterLimit: f.miter } : {}) } : {};
  return withStrokeStyle(
    { color: f.color, thickness: f.thickness, ...caps },
    {
      pattern: refPattern(f),
      sharpCorners: !!f.breakAtCorners,
      scale: (f.scaleType as StrokeScale | undefined) ?? 'normal',
      hinting: !!f.strokeHinting,
    },
  );
}

/** O nome de uma pintura do original como o nosso summarizeShape a conta: a cor, ou a aparência do gradiente (paintLook, sem a matriz). */
const refLook = (f: RefFill): string => paintLook(refPaint(f));
/** O traço do original pela tinta: o gradiente do `shapeFill` quando há, senão a cor. */
const refStrokeLook = (s: NonNullable<RefEdge['stroke']>): string => (s.shapeFill && s.shapeFill.style !== 'solid' ? refLook(s.shapeFill) : s.color);

const regionsByColor = (ref: RefShape) => {
  const regions: Record<string, number> = {};
  for (const c of ref.contours) if (c.fill && c.interior) regions[refLook(c.fill)] = (regions[refLook(c.fill)] ?? 0) + 1;
  return regions;
};
const regionsOf = (s: Shape) => Object.fromEntries(Object.entries(summarizeShape(s).fills).map(([color, f]) => [color, f.regions]));

/** O que o original exportou como nossa forma: cada contorno preenche o lado esquerdo do percurso (como visto na tela). */
export function refAsShape(ref: RefShape): Shape {
  const edges: Edge[] = ref.edges.map((f) => {
    const [a, c, b] = f.points;
    const seg: Segment = isLine(f) ? { a, c, b, line: true } : { a, c, b, line: false };
    const base: Stroke | null = f.stroke ? refStroke(f.stroke) : null;
    // O traço com gradiente leva a tinta do `shapeFill` (matriz do original).
    const ink = base && f.stroke!.shapeFill && f.stroke!.shapeFill.style !== 'solid' ? withStrokePaint(base, refPaint(f.stroke!.shapeFill)) : base;
    return { seg, left: null, right: null, stroke: ink };
  });
  for (const c of ref.contours) {
    if (!c.fill) continue;
    for (const step of c.loop) {
      const e = edges[step.edge]!;
      // `from` do original é o ponto em que o percurso da meia-aresta termina (a1: o lado de x = 300 desce até 142,5), arredondado ao twip
      // (um corte em meio twip, 323,925, vem como 323,9): vale a ponta mais próxima.
      const forward = Math.hypot(step.from[0] - e.seg.b[0], step.from[1] - e.seg.b[1]) <= Math.hypot(step.from[0] - e.seg.a[0], step.from[1] - e.seg.a[1]);
      const paint = refPaint(c.fill);
      if (forward) e.left = paint;
      else e.right = paint;
    }
  }
  return { edges };
}

const sameRegions = (a: Record<string, number>, b: Record<string, number>) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());

function bandDifference(ours: Shape, ref: RefShape, step: number): { area: number; length: number } {
  const refData = refAsShape(ref);
  const refIndex = buildEdgeIndex(refData);
  const oursIndex = buildEdgeIndex(ours);
  let mismatch = 0;
  let length = 0;
  for (const f of ref.edges) {
    if (f.stroke) continue;
    const seg: Segment = isLine(f) ? { a: f.points[0], c: f.points[1], b: f.points[2], line: true } : { a: f.points[0], c: f.points[1], b: f.points[2], line: false };
    const len = Math.max(Math.hypot(seg.b[0] - seg.a[0], seg.b[1] - seg.a[1]), 0.01);
    length += len;
    const n = Math.ceil(len / step);
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n;
      const mid: Point = [(1 - t) * (1 - t) * seg.a[0] + 2 * t * (1 - t) * seg.c[0] + t * t * seg.b[0], (1 - t) * (1 - t) * seg.a[1] + 2 * t * (1 - t) * seg.c[1] + t * t * seg.b[1]];
      const d: Point = [2 * (1 - t) * (seg.c[0] - seg.a[0]) + 2 * t * (seg.b[0] - seg.c[0]), 2 * (1 - t) * (seg.c[1] - seg.a[1]) + 2 * t * (seg.b[1] - seg.c[1])];
      const dl = Math.hypot(d[0], d[1]) || 1;
      const nrm: Point = [d[1] / dl, -d[0] / dl];
      for (let o = -1.5; o <= 1.5; o += step) {
        const p: Point = [mid[0] + nrm[0] * o, mid[1] + nrm[1] * o];
        if ((fillAt(refData, p, refIndex)?.color ?? null) !== (fillAt(ours, p, oursIndex)?.color ?? null)) mismatch++;
      }
    }
  }
  return { area: mismatch * step * step, length };
}

/** Cap, Join ou Miter (os valores efetivos, strokeCap/strokeJoin/strokeMiter; o Miter pela parte inteira, como o original o dá) diferentes do que o original exportou; o que o JSON não traz não conta. */
const styleDiffers = (s: Stroke, f: NonNullable<RefEdge['stroke']>): boolean =>
  (f.cap !== undefined && strokeCap(s) !== f.cap) || (f.join !== undefined && strokeJoin(s) !== f.join) || (f.miter !== undefined && Math.trunc(strokeMiter(s)) !== f.miter);

/**
 * O estilo (padrão, Sharp corners, Scale e Hinting) diferente do que o original exportou, quando o JSON traz `style`. O original lê o Dash e o
 * Dot spacing pela parte inteira: compara `Math.trunc` do nosso valor. O texto da diferença, ou null.
 */
function patternDiffers(s: Stroke, f: NonNullable<RefEdge['stroke']>): string | null {
  if (f.style === undefined) return null;
  const p = s.pattern;
  const kind = p?.kind ?? 'solid';
  if (kind !== f.style) return `estilo ${kind} em vez de ${f.style}`;
  if (p?.kind === 'dashed' && (Math.trunc(p.dash) !== f.dash1 || Math.trunc(p.gap) !== f.dash2)) return `Dash ${p.dash}/${p.gap} em vez de ${f.dash1}/${f.dash2}`;
  if (p?.kind === 'dotted' && Math.trunc(p.space) !== f.dotSpace) return `Dot spacing ${p.space} em vez de ${f.dotSpace}`;
  if (p && isRoughPattern(p)) {
    const want = roughParamsFromJsfl(p.kind, f as unknown as Record<string, unknown>) as unknown as Record<string, string>;
    const ours = p as unknown as Record<string, string>;
    const diff = Object.keys(want).find((k) => ours[k] !== want[k]);
    if (diff) return `${diff} ${ours[diff]} em vez de ${want[diff]}`;
  }
  if (!!s.sharpCorners !== !!f.breakAtCorners) return `Sharp corners ${!!s.sharpCorners} em vez de ${!!f.breakAtCorners}`;
  if (strokeScale(s) !== (f.scaleType ?? 'normal')) return `Scale ${strokeScale(s)} em vez de ${f.scaleType ?? 'normal'}`;
  if (!!s.hinting !== !!f.strokeHinting) return `Hinting ${!!s.hinting} em vez de ${!!f.strokeHinting}`;
  return null;
}

/**
 * A diferença de estilo de um traço contra o do original (padrão com Dash e Dot spacing pela parte inteira, Sharp corners, Scale, Hinting,
 * Cap, Join e Miter pela parte inteira), ou null. É o patternDiffers + styleDiffers do exactDifferences.
 */
export function strokeDifference(s: Stroke, f: NonNullable<RefEdge['stroke']>): string | null {
  const pattern = patternDiffers(s, f);
  if (pattern) return pattern;
  return styleDiffers(s, f) ? `Cap, Join ou Miter: ${strokeCap(s)} ${strokeJoin(s)} ${strokeMiter(s)} em vez de ${f.cap} ${f.join} ${f.miter}` : null;
}

/**
 * Diferenças aresta por aresta (+ traço, regiões por cor, contornos). [] = igual. `compareStyle`: o traço também confere Cap,
 * Join e Miter de cada aresta casada (quando o JSON os traz); o padrão false não muda os testes que já existiam.
 */
export function exactDifferences(ours: Shape, ref: RefShape, tol: number, compareStyle = false): string[] {
  const out: string[] = [];
  if (ours.edges.length !== ref.edges.length) out.push(`número de arestas: ${ours.edges.length} em vez de ${ref.edges.length}`);
  const used = new Set<number>();
  for (const f of ref.edges) {
    const i = ours.edges.findIndex((e, k) => !used.has(k) && sameRefEdge(e, f, tol));
    if (i < 0) {
      out.push(`falta a aresta ${JSON.stringify(f.points)} do original`);
      continue;
    }
    used.add(i);
    const stroke = ours.edges[i]!.stroke;
    // A tinta pela aparência (a cor, ou o gradiente sem a matriz: a matriz é do gradientMatrixDifferences).
    const ink = stroke ? paintLook(strokePaintOf(stroke)) : null;
    if (ink !== (f.stroke ? refStrokeLook(f.stroke) : null) || (stroke?.thickness ?? null) !== (f.stroke?.thickness ?? null)) out.push(`traço de ${JSON.stringify(f.points)} diferente`);
    else if (compareStyle && stroke && f.stroke && patternDiffers(stroke, f.stroke)) out.push(`estilo de ${JSON.stringify(f.points)}: ${patternDiffers(stroke, f.stroke)}`);
    else if (compareStyle && stroke && f.stroke && styleDiffers(stroke, f.stroke)) out.push(`Cap, Join ou Miter de ${JSON.stringify(f.points)}: ${strokeCap(stroke)} ${strokeJoin(stroke)} ${strokeMiter(stroke)} em vez de ${f.stroke.cap} ${f.stroke.join} ${f.stroke.miter}`);
  }
  out.push(...regionDifferences(ours, ref));
  return out;
}

/** As regiões por cor e o número de contornos contra os do original (a parte do exactDifferences que não olha aresta por aresta). */
export function regionDifferences(ours: Shape, ref: RefShape): string[] {
  const out: string[] = [];
  if (!sameRegions(regionsOf(ours), regionsByColor(ref))) out.push(`regiões por cor: ${JSON.stringify(regionsOf(ours))} em vez de ${JSON.stringify(regionsByColor(ref))}`);
  const loops = planarLoops(ours).length;
  if (loops !== ref.contours.length) out.push(`contornos: ${loops} em vez de ${ref.contours.length}`);
  return out;
}

/**
 * A cor de cada lado de cada aresta contra o original: para cada aresta do original casada com uma nossa (`sameRefEdge`, `tol`), o preenchimento
 * de cada lado (o de `refAsShape`) é o mesmo, com os lados trocados quando a nossa corre no sentido oposto. O `exactDifferences` só conta
 * regiões por cor; "cores como no original" precisa do lado. Aresta sem par é problema do `exactDifferences`, não daqui. [] = igual.
 */
export function sideFillDifferences(ours: Shape, ref: RefShape, tol: number): string[] {
  const out: string[] = [];
  const refData = refAsShape(ref);
  const used = new Set<number>();
  const name = (fill: Fill | null) => (fill ? paintLook(fill) : 'nada');
  ref.edges.forEach((f, k) => {
    const i = ours.edges.findIndex((e, n) => !used.has(n) && sameRefEdge(e, f, tol));
    if (i < 0) return;
    used.add(i);
    const e = ours.edges[i]!;
    const sameWay = near(e.seg.a, f.points[0], tol);
    const [left, right] = sameWay ? [e.left, e.right] : [e.right, e.left];
    const theirs = refData.edges[k]!;
    if (name(left) !== name(theirs.left)) out.push(`lado esquerdo de ${JSON.stringify(f.points)}: ${name(left)} em vez de ${name(theirs.left)}`);
    if (name(right) !== name(theirs.right)) out.push(`lado direito de ${JSON.stringify(f.points)}: ${name(right)} em vez de ${name(theirs.right)}`);
  });
  return out;
}

/**
 * A matriz de cada gradiente do original contra a nossa: para cada aresta do original casada com uma nossa (`sameRefEdge`, `tol.edge`), o
 * gradiente de cada lado (o de `refAsShape`) e o do traço (o `shapeFill`). Os dois têm de ter gradiente ou nenhum; com gradiente, o tamanho
 * (a, b, c, d vezes 1638,4 px: a largura do quadrado, ou 2r no radial) a até `tol.size` px e o centro (tx, ty) a até `tol.center` px. A
 * aparência (ponteiros, Overflow, Linear RGB) é do exactDifferences e do sideFillDifferences. [] = igual.
 */
export function gradientMatrixDifferences(ours: Shape, ref: RefShape, tol: { edge: number; center: number; size: number }): string[] {
  const out: string[] = [];
  const refData = refAsShape(ref);
  const used = new Set<number>();
  const compare = (mine: Gradient | undefined, theirs: Gradient | undefined, where: string) => {
    if (!mine && !theirs) return;
    if (!mine || !theirs) {
      out.push(`${where}: gradiente ${!!mine} em vez de ${!!theirs}`);
      return;
    }
    const [m, n] = [mine.matrix, theirs.matrix];
    const size = (['a', 'b', 'c', 'd'] as const).filter((k) => Math.abs(m[k] - n[k]) * GRADIENT_SIZE_PX > tol.size + 1e-9);
    if (size.length) out.push(`${where}: tamanho ${size.map((k) => `${k} ${(m[k] * GRADIENT_SIZE_PX).toFixed(2)} em vez de ${(n[k] * GRADIENT_SIZE_PX).toFixed(2)}`).join(', ')} (px)`);
    if ((mine.focalPoint ?? 0) !== (theirs.focalPoint ?? 0)) out.push(`${where}: foco ${mine.focalPoint ?? 0} em vez de ${theirs.focalPoint ?? 0}`);
    if (Math.abs(m.tx - n.tx) > tol.center + 1e-9 || Math.abs(m.ty - n.ty) > tol.center + 1e-9) out.push(`${where}: centro (${m.tx}, ${m.ty}) em vez de (${n.tx}, ${n.ty})`);
  };
  ref.edges.forEach((f, k) => {
    const i = ours.edges.findIndex((e, n) => !used.has(n) && sameRefEdge(e, f, tol.edge));
    if (i < 0) return;
    used.add(i);
    const e = ours.edges[i]!;
    const theirs = refData.edges[k]!;
    const sameWay = near(e.seg.a, f.points[0], tol.edge);
    const [left, right] = sameWay ? [e.left, e.right] : [e.right, e.left];
    const at = JSON.stringify(f.points);
    compare(left?.gradient, theirs.left?.gradient, `lado esquerdo de ${at}`);
    compare(right?.gradient, theirs.right?.gradient, `lado direito de ${at}`);
    compare(e.stroke?.gradient, theirs.stroke?.gradient, `traço de ${at}`);
  });
  return out;
}

/**
 * Diferenças por tolerância (traços a strokeTol, regiões, contornos, área na faixa ≤ areaTol × comprimento). `step` é o passo, em px, da
 * amostragem da faixa ao longo de cada aresta do original e do lado dela: o padrão 0,25 é o de sempre; um maior (0,5) dá a mesma média com
 * metade do passo a menos em cada eixo, para os desenhos grandes (o Brush com Smoothing 0).
 */
export function toleranceDifferences(ours: Shape, ref: RefShape, strokeTol: number, areaTol: number, step = 0.25): string[] {
  const out: string[] = [];
  const stroked = ref.edges.filter((f) => f.stroke);
  const oursStroked = ours.edges.filter((e) => e.stroke).length;
  if (oursStroked !== stroked.length) out.push(`arestas com traço: ${oursStroked} em vez de ${stroked.length}`);
  for (const f of stroked) if (!ours.edges.some((e) => e.stroke && sameRefEdge(e, f, strokeTol))) out.push(`falta o traço ${JSON.stringify(f.points)} do original`);
  if (!sameRegions(regionsOf(ours), regionsByColor(ref))) out.push(`regiões por cor: ${JSON.stringify(regionsOf(ours))} em vez de ${JSON.stringify(regionsByColor(ref))}`);
  if (planarLoops(ours).length !== ref.contours.length) out.push(`contornos: ${planarLoops(ours).length} em vez de ${ref.contours.length}`);
  const diff = bandDifference(ours, ref, step);
  if (diff.area > areaTol * diff.length) out.push(`área diferente numa faixa de comprimento ${diff.length.toFixed(1)}: ${diff.area.toFixed(2)}`);
  return out;
}

/**
 * A forma do original sem as regiões soltas pequenas: cada região preenchida cujas arestas não são de nenhuma outra região e cuja área é menor
 * que `maxArea` sai com o contorno de fora dela e as arestas só dela (índices refeitos). `dropped` = quantas saíram. Para comparar pinceladas
 * sem as lascas do ajuste do original (o contorno do começo de uma pincelada fina se solta do corpo e vira uma região de 2 a 16 px²).
 */
export function withoutSlivers(ref: RefShape, maxArea: number): { shape: RefShape; dropped: number } {
  const faces = shapeFaces(refAsShape(ref));
  // Quantas regiões usam cada aresta: a lasca é a que só usa arestas que ninguém mais usa.
  const owners = new Map<number, number>();
  const edgesOf = faces.map((face) => [...new Set(face.loops.flat().map((es) => es.edge))]);
  for (const edges of edgesOf) for (const edge of edges) owners.set(edge, (owners.get(edge) ?? 0) + 1);
  const gone = new Set<number>();
  let dropped = 0;
  faces.forEach((face, k) => {
    const edges = edgesOf[k]!;
    if (face.area >= maxArea || !edges.every((edge) => owners.get(edge) === 1)) return;
    edges.forEach((edge) => gone.add(edge));
    dropped++;
  });
  if (!gone.size) return { shape: ref, dropped };
  const renumber = new Map<number, number>();
  const edges = ref.edges.filter((_, i) => !gone.has(i));
  ref.edges.forEach((_, i) => {
    if (!gone.has(i)) renumber.set(i, renumber.size);
  });
  // Os contornos que só passam por arestas que saíram (o de dentro da lasca e o de fora dela) saem também.
  const contours = ref.contours
    .filter((c) => !c.loop.every((step) => gone.has(step.edge)))
    .map((c) => ({ ...c, loop: c.loop.map((step) => ({ ...step, edge: renumber.get(step.edge)! })) }));
  return { shape: { edges, contours }, dropped };
}

/** Buracos (laços internos) das regiões preenchidas da nossa forma. */
export const holesOf = (s: Shape): number => shapeFaces(s).reduce((sum, f) => sum + f.loops.length - 1, 0);

/** Pontos a cada `step` ao longo da aresta (as pontas entram). */
function sampleSegment(s: Segment, step: number): Point[] {
  const n = Math.max(1, Math.ceil(segmentLength(s) / step));
  return Array.from({ length: n + 1 }, (_, k) => pointAt(s, k / n));
}

const refSeg = (f: RefEdge): Segment => (isLine(f) ? { a: f.points[0], c: f.points[1], b: f.points[2], line: true } : { a: f.points[0], c: f.points[1], b: f.points[2], line: false });

/**
 * Diferenças por distância de curva: cada traço do original amostrado a cada 0,25 px fica a até `tol` de um
 * traço nosso da mesma cor e vice-versa; mesmas regiões por cor; área de cada cor a até tol × comprimento
 * total dos traços. NÃO compara número de arestas (a reaproximação de uma cúbica por quadráticas não tem
 * o mesmo número de partes que a do original). [] = igual.
 */
export function curveDifferences(ours: Shape, ref: RefShape, tol: number): string[] {
  const out: string[] = [];
  const theirs = ref.edges.filter((f) => f.stroke).map((f) => ({ color: f.stroke!.color, seg: refSeg(f) }));
  const mine = ours.edges.filter((e) => e.stroke).map((e) => ({ color: e.stroke!.color, seg: e.seg }));
  const far = (from: typeof theirs, to: typeof theirs) =>
    from.filter((a) => sampleSegment(a.seg, 0.25).some((p) => !to.some((b) => b.color === a.color && distanceToSegment(b.seg, p) <= tol + 1e-9)));
  for (const a of far(theirs, mine)) out.push(`o traço ${JSON.stringify([a.seg.a, a.seg.c, a.seg.b])} do original fica a mais de ${tol} de qualquer traço nosso`);
  for (const a of far(mine, theirs)) out.push(`o nosso traço ${JSON.stringify([a.seg.a, a.seg.c, a.seg.b])} fica a mais de ${tol} de qualquer traço do original`);
  if (!sameRegions(regionsOf(ours), regionsByColor(ref))) out.push(`regiões por cor: ${JSON.stringify(regionsOf(ours))} em vez de ${JSON.stringify(regionsByColor(ref))}`);
  const lengthOf = (list: { seg: Segment }[]) => list.reduce((sum, e) => sum + segmentLength(e.seg), 0);
  const bound = tol * (lengthOf(theirs) || ref.edges.reduce((sum, f) => sum + segmentLength(refSeg(f)), 0));
  const ourAreas = summarizeShape(ours).fills;
  const theirAreas = summarizeShape(refAsShape(ref)).fills;
  for (const color of new Set([...Object.keys(ourAreas), ...Object.keys(theirAreas)])) {
    const diff = Math.abs((ourAreas[color]?.area ?? 0) - (theirAreas[color]?.area ?? 0));
    if (diff > bound) out.push(`área de ${color}: ${(ourAreas[color]?.area ?? 0).toFixed(2)} em vez de ${(theirAreas[color]?.area ?? 0).toFixed(2)} (limite ${bound.toFixed(2)})`);
  }
  return out;
}

/** JSON: { edges: { line, points, cubic }[], segments: { index, points }[] }. */
export interface RefRunsJson {
  edges: { line: number; points: [Point, Point, Point]; cubic: number }[];
  segments: { index: number; points: [Point, Point, Point, Point] }[];
}

/**
 * Forma nossa com os trechos que o original gravou: cada aresta com traço preto 1, sem preenchimento, e
 * `run` = um objeto por índice de trecho com a cúbica de `segments`. É o que o  vai produzir
 * a partir do `.fla`.
 */
export function refRunsShape(json: RefRunsJson): Shape {
  const runs = new Map<number, CubicRun>(json.segments.map((s) => [s.index, { cubic: s.points }]));
  return {
    edges: json.edges.map((f) => {
      const [a, c, b] = f.points;
      const run = runs.get(f.cubic);
      const edge: Edge = { seg: f.line ? lineSeg(a, b) : curveSeg(a, c, b), left: null, right: null, stroke: { color: '#000000', thickness: 1 } };
      return run ? { ...edge, run } : edge;
    }),
  };
}

/**
 * Topologia contra os trechos cúbicos do original (`<cenário>-anchors.json` → segments): os pontos de
 * ancoragem nossos (`anchorPoints`) e as pontas dos trechos são os mesmos (por eixo, `tol`), o número de
 * pedaços (`allChains`) é o de trechos e cada trecho tem um pedaço cuja `chainCubic` é igual por eixo, em
 * qualquer sentido. [] = igual.
 */
export function topologyDifferences(ours: Shape, segments: readonly { points: Cubic }[], tol: number): string[] {
  const out: string[] = [];
  const nearAxis = (p: Point, q: Point) => Math.abs(p[0] - q[0]) <= tol && Math.abs(p[1] - q[1]) <= tol;
  const sameCubic = (c: Cubic, d: Cubic) => c.every((p, i) => nearAxis(p, d[i]!)) || c.every((p, i) => nearAxis(p, d[3 - i]!));
  const list = (points: readonly Point[]) => JSON.stringify(points);
  const ends: Point[] = segments.flatMap((s) => [s.points[0], s.points[3]]);
  const anchors = anchorPoints(ours);
  if (!anchors.every((p) => ends.some((q) => nearAxis(p, q)))) out.push(`pontos ${list(anchors)} contra ${list(ends)}`);
  if (!ends.every((q) => anchors.some((p) => nearAxis(p, q)))) out.push(`pontas do original ${list(ends)} contra ${list(anchors)}`);
  const cubics = allChains(ours).map((c) => chainCubic(ours, c));
  if (cubics.length !== segments.length) out.push(`número de pedaços: ${cubics.length} em vez de ${segments.length}`);
  for (const seg of segments) if (!cubics.some((c) => sameCubic(c, seg.points))) out.push(`falta o pedaço ${JSON.stringify(seg.points)} entre ${JSON.stringify(cubics)}`);
  return out;
}

const EMPTY_REF_SHAPE: RefShape = { edges: [], contours: [] };

/**
 * Diferenças entre o conteúdo (desenho solto + grupos) e o que o original exportou (`elements`, com `members`),
 * recursivo: a forma solta aresta por aresta (`exactDifferences`) e o número de grupos em cada nível. Quando o JSON do original
 * traz `isDrawingObject`, a marca de Drawing Object de cada grupo também tem de bater. `compareStyle`: também Cap, Join e Miter
 * de cada aresta. [] = igual.
 */
export function refContentDifferences(shape: Shape, groups: readonly GroupElement[], refData: RefElement[], tol: number, where = 'quadro', compareStyle = false): string[] {
  const out: string[] = [];
  const isElement = (e: RefElement) => e.isGroup || e.type === 'instance';
  const loose = refData.find((e) => !isElement(e))?.shape ?? EMPTY_REF_SHAPE;
  out.push(...exactDifferences(shape, loose, tol, compareStyle).map((d) => `${where}, forma: ${d}`));
  const theirs = refData.filter(isElement);
  if (groups.length !== theirs.length) return [...out, `${where}: ${groups.length} grupos em vez de ${theirs.length}`];
  groups.forEach((group, i) => {
    // Uma instância compara a marca e a matriz; o conteúdo é o do símbolo (conferido pela `library` do export).
    if (theirs[i]!.type === 'instance' || group.instance) {
      if (!group.instance || theirs[i]!.type !== 'instance') out.push(`${where} > elemento ${i}: instância ${!!group.instance} em vez de ${theirs[i]!.type === 'instance'}`);
      const m = theirs[i]!.matrix;
      if (m && group.instance) {
        const ours = group.matrix ? [group.matrix.a, group.matrix.b, group.matrix.c, group.matrix.d, group.matrix.tx, group.matrix.ty] : [1, 0, 0, 1, 0, 0];
        ours.forEach((v, k) => {
          if (Math.abs(v - m[k]!) > (k < 4 ? 0.001 : Math.max(tol, 0.0501))) out.push(`${where} > instância ${i}: matriz[${k}] ${v} em vez de ${m[k]}`);
        });
      }
      return;
    }
    // O original exporta `members` já transformados: compara o conteúdo posto (sem matriz é o próprio grupo). Um nível por vez, como o
    // placedElement: o grupo de dentro é posto no nível seguinte e a instância de dentro fica com a matriz composta, a do export.
    const g = bakeElement(group);
    const members = theirs[i]!.members ?? [];
    const refMark = theirs[i]!.isDrawingObject;
    if (refMark !== undefined && (g.drawingObject === true) !== refMark) out.push(`${where} > grupo ${i}: Drawing Object ${g.drawingObject === true} em vez de ${refMark}`);
    out.push(...refContentDifferences(g.shape, g.elements, members, tol, `${where} > grupo ${i}`, compareStyle));
  });
  return out;
}

// ---- Probes ----

/** Um elemento de `elements` ou `selection` de um probe do original. */
export interface RefProbeElement {
  isGroup: boolean;
  isDrawingObject?: boolean;
  left: number;
  top: number;
  width: number;
  height: number;
  /** [a, b, c, d, tx, ty]; num grupo, tx e ty são o centro da caixa do conteúdo (não se compara). */
  matrix?: number[];
  /** Só nos probes de API: o elemento está selecionado. Nos de interface, quem diz é `selection`. */
  sel?: boolean;
  /** A trava, como o a lê (só os probes; os de antes não têm a chave). */
  locked?: boolean;
}

export interface RefElementProbe {
  /** Quantos elementos estão selecionados; 0 = nada (o `selectionRect` do original guarda então a caixa de antes, que não vale). */
  selected?: number;
  selectionRect?: number[] | null;
  selection?: RefProbeElement[];
  elements: RefProbeElement[];
}

/** Tolerâncias de uma comparação de probe: caixa em px (twips) e a, b, c, d (o original imprime 4 casas). */
export interface ProbeTolerance {
  box: number;
  abcd: number;
}

/**
 * Diferenças entre o que os grupos e Drawing Objects do Flush dizem (`ElementProbe`) e o probe do original: os elementos
 * `isGroup`, de baixo para cima, com marca, caixa, a, b, c, d e se estão selecionados, e a caixa da seleção
 * (`selectionRect`; ausente = nada selecionado). [] = igual.
 */
export function elementProbeDifferences(
  ours: ElementProbe,
  refData: RefElementProbe,
  tol: ProbeTolerance,
  where = 'probe',
  /** Dentro da edição no lugar o Flush não marca nenhum elemento da cena como selecionado (a seleção é a do conteúdo editado). */
  ignoreSelected = false,
): string[] {
  const out: string[] = [];
  const theirs = refData.elements.filter((e) => e.isGroup);
  const picked = (refData.selection ?? []).filter((e) => e.isGroup);
  const used = new Set<number>();
  const sameElement = (a: RefProbeElement, b: RefProbeElement) =>
    a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height && JSON.stringify(a.matrix) === JSON.stringify(b.matrix);
  const selectedIn = (e: RefProbeElement): boolean => {
    if (e.sel !== undefined) return e.sel;
    const k = picked.findIndex((p, i) => !used.has(i) && sameElement(p, e));
    if (k < 0) return false;
    used.add(k);
    return true;
  };
  if (ours.elements.length !== theirs.length) return [`${where}: ${ours.elements.length} elementos em vez de ${theirs.length}`];
  const within = (a: number, b: number, t: number) => Math.abs(a - b) <= t;
  theirs.forEach((f, i) => {
    const o = ours.elements[i]!;
    const at = `${where} > elemento ${i}`;
    if (o.drawingObject !== (f.isDrawingObject === true)) out.push(`${at}: Drawing Object ${o.drawingObject} em vez de ${f.isDrawingObject === true}`);
    if (f.locked !== undefined && o.locked !== f.locked) out.push(`${at}: travado ${o.locked} em vez de ${f.locked}`);
    const box = [f.left, f.top, f.left + f.width, f.top + f.height];
    const mine = o.box && [o.box.minX, o.box.minY, o.box.maxX, o.box.maxY];
    if (!mine || mine.some((v, k) => !within(v, box[k]!, tol.box))) out.push(`${at}: caixa ${JSON.stringify(mine)} em vez de ${JSON.stringify(box)}`);
    const abcd = f.matrix?.slice(0, 4) ?? [1, 0, 0, 1];
    if (o.abcd.some((v, k) => !within(v, abcd[k]!, tol.abcd))) out.push(`${at}: a, b, c, d ${JSON.stringify(o.abcd)} em vez de ${JSON.stringify(abcd)}`);
    const theirSelected = selectedIn(f);
    if (!ignoreSelected && o.selected !== theirSelected) out.push(`${at}: selecionado ${o.selected} em vez de ${theirSelected}`);
  });
  const rect = refData.selected !== 0 && refData.selectionRect && refData.selectionRect.length === 4 ? refData.selectionRect : null;
  const mineRect = ours.rect && [ours.rect.minX, ours.rect.minY, ours.rect.maxX, ours.rect.maxY];
  if (!!rect !== !!mineRect || (rect && mineRect && rect.some((v, k) => !within(v, mineRect[k]!, tol.box)))) {
    out.push(`${where}: caixa da seleção ${JSON.stringify(mineRect)} em vez de ${JSON.stringify(rect)}`);
  }
  return out;
}

/**
 * `library[k]` do export do original contra um item do Flush: nome, tipo, uma camada e o conteúdo do quadro 1 (`layers[0].elements`,
 * por refContentDifferences). [] = igual.
 */
export function librarySymbolDifferences(item: SymbolItem, refData: unknown, tol: number): string[] {
  // `deep` traz o conteúdo dos grupos (`members`); `layers[0].elements` só as caixas.
  const f = refData as { name: string; itemType: string; layers: { elements: RefElement[] }[]; deep?: RefElement[] };
  const out: string[] = [];
  if (f.name !== item.name) out.push(`nome ${item.name} em vez de ${f.name}`);
  const type = item.symbolType === 'movieClip' ? 'movie clip' : item.symbolType;
  if (f.itemType !== type) out.push(`tipo ${type} em vez de ${f.itemType}`);
  const key = item.timeline.layers[0]?.keyframes[0];
  if (item.timeline.layers.length !== f.layers.length || item.timeline.layers[0]?.keyframes.length !== 1) out.push(`camadas e quadros do símbolo ${item.name}`);
  if (key && f.layers[0]) out.push(...refContentDifferences(key.shape, key.elements, f.deep ?? f.layers[0].elements, tol, `símbolo ${item.name}`));
  return out;
}

const nearPoint = (p: Point, q: Point, tol: number) => Math.abs(p[0] - q[0]) <= tol && Math.abs(p[1] - q[1]) <= tol;
const quadPointAt = (a: Point, c: Point, b: Point, t: number): Point => [
  (1 - t) * (1 - t) * a[0] + 2 * (1 - t) * t * c[0] + t * t * b[0],
  (1 - t) * (1 - t) * a[1] + 2 * (1 - t) * t * c[1] + t * t * b[1],
];

/**
 * Aresta por aresta: o mesmo número de arestas (se `count`), cada reta do original com uma nossa nas mesmas pontas (a `endTol`, padrão 0,0011 = meio twip
 * com a leitura de 3 casas) e cada curva com as pontas iguais e o resto a `curveTol` px (amostras em t = 1/4, 1/2, 3/4); mesmas regiões por cor. [] = igual.
 * o mesmo resultado.
 */
export function outlineDifferences(ours: Shape, ref: RefShape, curveTol: number, count = true, endTol = 0.0011): string[] {
  const out: string[] = [];
  if (count && ours.edges.length !== ref.edges.length) out.push(`número de arestas: ${ours.edges.length} em vez de ${ref.edges.length}`);
  const used = new Set<number>();
  for (const f of ref.edges as RefEdge[]) {
    const [a, c, b] = f.points;
    const i = ours.edges.findIndex((e, k) => {
      if (used.has(k) || e.seg.line !== !!f.line) return false;
      const same = nearPoint(e.seg.a, a, endTol) && nearPoint(e.seg.b, b, endTol);
      const flipped = nearPoint(e.seg.a, b, endTol) && nearPoint(e.seg.b, a, endTol);
      if (!same && !flipped) return false;
      if (e.seg.line) return true;
      return [0.25, 0.5, 0.75].every((t) => {
        const p = quadPointAt(a, c, b, t);
        const o = flipped ? quadPointAt(e.seg.a, e.seg.c, e.seg.b, 1 - t) : quadPointAt(e.seg.a, e.seg.c, e.seg.b, t);
        return nearPoint(p, o, curveTol);
      });
    });
    if (i < 0) out.push(`falta a aresta ${JSON.stringify(f.points)} do original`);
    else used.add(i);
  }
  out.push(...regionDifferences(ours, ref));
  return out;
}

/**
 * A maior distância (px) de um vértice (ponta de aresta) do original até a aresta mais perto de `ours` (a comparação por partes do
 * Envelope; o número de arestas não conta). Sem arestas nossas: Infinity.
 */
export function refVertexDistance(ours: Shape, ref: RefShape): number {
  let worst = 0;
  for (const f of ref.edges) {
    for (const p of [f.points[0], f.points[2]]) {
      let best = Infinity;
      for (const e of ours.edges) best = Math.min(best, distanceToSegment(e.seg, p));
      worst = Math.max(worst, best);
    }
  }
  return worst;
}
