// Modify > Shape > Convert Lines to Fills: cada traço selecionado vira o preenchimento do próprio contorno, com a tinta do traço, e
// funde como desenho novo. Regra: paralelas a h = t / 2, pontas (Cap) e
// cantos (Join, Miter com o bico cortado) como no desenho, pontos de arcos e paralelas na grade de MEIO twip e controles sem arredondar.
// TypeScript puro e imutável; o zoom não conta.

import type { FrameContent } from './document';
import {
  closestPoint,
  curveSeg,
  lineSeg,
  quantizeHalfTwip,
  reverse,
  segmentBounds,
  segmentLength,
  tangentAt,
  type Point,
  type Segment,
} from './geometry';
import { boxCenter } from './gradientPlace';
import { adjustFrameSelectionWith, type AdjustedShape } from './smoothStraighten';
import type { FrameEdit, FrameSelection } from './group';
import { unionOfLoops } from './planar';
import { roughLineWidth, roughMarks } from './roughStroke';
import { lift, type SelectionParts } from './selection';
import { spendWork } from './workBudget';
import {
  cleanupShape,
  loopArea,
  mergeTracked,
  sameStroke,
  strokeCap,
  strokeJoin,
  strokeMiter,
  strokePaintOf,
  isRoughPattern,
  type Edge,
  type Fill,
  type Shape,
  type Stroke,
} from './shape';
import { edgeChains, type StrokeChain } from './strokePaint';
import { strokeMarks } from './strokeStyle';
import { remainingSelection } from './sweep';
import { isDrawingObject } from './drawingObject';

/** Faixa mínima (px) de um traço convertido: o Hairline de 0,05 px vira 0,25 (clf-j-L-hair, clf-j-V-hair). */
export const CLF_MIN_WIDTH_PX = 0.25;
/**
 * Erro máximo da paralela de uma quadrática feita com uma quadrática só, em fração da distância h; acima disso divide em t = 0,5 (o oval do original
 * fica com 1 por lado, o arco de `clf-j-C` com 2). Medido na implementação contra as contagens de `clf-j-C-*`, `clf-j-O-*` e-O-*`
 * (com o controle de `offsetControl` o erro do oval é 0,03·h, o do arco de clf-j-C 0,18·h e, dividido, 0,045·h).
 */
export const CLF_OFFSET_TOLERANCE = 0.1;
/** Ângulo máximo de cada quadrática de um arco (Cap e Join Round): 45 graus (4 por meia-volta, 2 por quarto). */
export const CLF_ARC_STEP_DEG = 45;
/** Giro (graus) abaixo do qual a junção entre duas arestas é suave: as duas faixas compartilham a normal e nada é acrescentado. */
export const CLF_SMOOTH_TURN_DEG = 1;
/** Profundidade máxima da divisão de uma paralela curva (2^3 partes por lado). */
const MAX_OFFSET_DEPTH = 3;

type Vec = readonly [number, number];
const q = quantizeHalfTwip;
const add = (p: Vec, v: Vec, k = 1): Point => [p[0] + v[0] * k, p[1] + v[1] * k];
const sub = (p: Vec, o: Vec): Point => [p[0] - o[0], p[1] - o[1]];
const cross = (u: Vec, v: Vec): number => u[0] * v[1] - u[1] * v[0];
const dot = (u: Vec, v: Vec): number => u[0] * v[0] + u[1] * v[1];
const len = (v: Vec): number => Math.hypot(v[0], v[1]);
const unit = (v: Vec): Point => {
  const l = len(v);
  return l < 1e-12 ? [0, 0] : [v[0] / l, v[1] / l];
};
/** A normal à esquerda do sentido de percurso, como visto na tela (y para baixo): para (1, 0) é (0, -1). */
const leftOf = (t: Vec): Point => [t[1], -t[0]];
const rotate = (v: Vec, a: number): Point => [v[0] * Math.cos(a) - v[1] * Math.sin(a), v[0] * Math.sin(a) + v[1] * Math.cos(a)];

/** A tangente com que a aresta sai da ponta a (ou chega em b): a do controle, ou a da corda se o controle coincide com a ponta. */
function startTangent(s: Segment): Point {
  const v: Point = s.line ? sub(s.b, s.a) : sub(s.c, s.a);
  return len(v) < 1e-9 ? sub(s.b, s.a) : v;
}
function endTangent(s: Segment): Point {
  const v: Point = s.line ? sub(s.b, s.a) : sub(s.b, s.c);
  return len(v) < 1e-9 ? sub(s.b, s.a) : v;
}

/** Os laços fechados saem sempre em sentido horário na tela (a convenção de unionOfLoops). */
function orient(loop: Segment[]): Segment[] {
  return loopArea(loop) >= 0 ? loop : loop.map(reverse).reverse();
}

// ---------- Paralelas ----------

/** O maior desvio (px) entre a distância da aproximação à curva original e a distância pedida `dist`. */
function offsetError(seg: Segment, approx: Segment, dist: number): number {
  let worst = 0;
  for (const u of [0.15, 0.3, 0.5, 0.7, 0.85]) {
    const x = approxAt(approx, u);
    worst = Math.max(worst, Math.abs(closestPoint(seg, x).distance - dist));
  }
  return worst;
}
function approxAt(s: Segment, u: number): Point {
  const v = 1 - u;
  return [v * v * s.a[0] + 2 * v * u * s.c[0] + u * u * s.b[0], v * v * s.a[1] + 2 * v * u * s.c[1] + u * u * s.b[1]];
}

/** Divide a aresta em t = 1/2 sem arredondar (de Casteljau). */
function halves(s: Segment): [Segment, Segment] {
  const c1: Point = [(s.a[0] + s.c[0]) / 2, (s.a[1] + s.c[1]) / 2];
  const c2: Point = [(s.c[0] + s.b[0]) / 2, (s.c[1] + s.b[1]) / 2];
  const m: Point = [(c1[0] + c2[0]) / 2, (c1[1] + c2[1]) / 2];
  return [curveSeg(s.a, c1, m), curveSeg(m, c2, s.b)];
}

/**
 * O controle da paralela de uma quadrática (como o original-O-e5 e -i5): o braço mais longo da curva original
 * (ponta → controle) é copiado a partir da ponta deslocada, esticado pela razão entre as cordas (|B' − A'| / |B − A|). O outro braço sai torto
 * (a curva do original tem um quebra de ~1° na ponta de braço curto). Em arco de círculo os dois braços dão o cruzamento das tangentes.
 */
function offsetControl(seg: Segment, rawA: Point, rawB: Point): Point {
  const chord = len(sub(seg.b, seg.a));
  const armA = sub(seg.c, seg.a);
  const armB = sub(seg.c, seg.b);
  if (chord < 1e-9 || (len(armA) < 1e-9 && len(armB) < 1e-9)) return [(rawA[0] + rawB[0]) / 2, (rawA[1] + rawB[1]) / 2];
  const k = len(sub(rawB, rawA)) / chord;
  return len(armA) >= len(armB) ? add(rawA, armA, k) : add(rawB, armB, k);
}

/**
 * A paralela de `seg` à distância `d` (positiva à esquerda do sentido a → b), de a para b: reta = uma reta; quadrática = uma quadrática com
 * as pontas deslocadas pelas normais dadas (`nA`, `nB`, unitárias) e o controle no cruzamento das tangentes deslocadas, dividida em t = 1/2 enquanto
 * o erro passa de CLF_OFFSET_TOLERANCE · h. As pontas vão para o meio twip; o controle não.
 */
function offsetSegments(seg: Segment, d: number, nA: Vec, nB: Vec, depth = 0, ovA?: Point, ovB?: Point): Segment[] {
  const rawA = add(seg.a, nA, d);
  const rawB = add(seg.b, nB, d);
  const pa = q(rawA);
  const pb = q(rawB);
  // Numa reta o ponto novo da ponta (Cap Square, bico do Miter) troca o fim da paralela: ela fica uma reta só, como no original.
  if (seg.line) return [lineSeg(ovA ?? pa, ovB ?? pb)];
  const control = offsetControl(seg, rawA, rawB);
  const approx = curveSeg(pa, control, pb);
  if (depth >= MAX_OFFSET_DEPTH || offsetError(seg, approx, Math.abs(d)) <= CLF_OFFSET_TOLERANCE * Math.abs(d)) return [approx];
  const [s1, s2] = halves(seg);
  const nM = unit(leftOf(tangentAt(seg, 0.5)));
  return [...offsetSegments(s1, d, nA, nM, depth + 1), ...offsetSegments(s2, d, nM, nB, depth + 1)];
}

const reversed = (segs: readonly Segment[]): Segment[] => segs.map(reverse).reverse();

// ---------- Arcos e círculos ----------

/** Quantas quadráticas tem um arco de `sweep` radianos (no máximo CLF_ARC_STEP_DEG cada). */
const arcPieces = (sweep: number): number => Math.max(1, Math.ceil((Math.abs(sweep) * 180) / Math.PI / CLF_ARC_STEP_DEG - 1e-9));

/**
 * O arco de centro `c`, raio `r`, partindo da direção `u1` (unitária) e girando `sweep` radianos (positivo = horário na tela): quadráticas
 * iguais, controle na tangente exata (sem arredondar). `from` e `to` são as pontas já arredondadas pelo chamador quando o arco deve coincidir
 * com outras peças. Os pontos de dentro são os do círculo no meio twip mais perto (o original difere em 1 meio twip em alguns, como no
 * V de traço 40: 132,111 vira 132,125 e 238,944 vira 238,925; não isolado).
 */
function arcSegments(c: Vec, r: number, u1: Vec, sweep: number, from?: Point, to?: Point): Segment[] {
  const n = arcPieces(sweep);
  const step = sweep / n;
  const first: Point = from ?? q(add(c, u1, r));
  const at = (k: number): Point => (k === 0 ? first : q(add(c, rotate(u1, step * k), r)));
  const out: Segment[] = [];
  let prev = first;
  for (let k = 0; k < n; k++) {
    const next = k === n - 1 ? (to ?? at(n)) : at(k + 1);
    out.push(curveSeg(prev, add(c, rotate(u1, step * (k + 0.5)), r / Math.cos(step / 2)), next));
    prev = next;
  }
  return out;
}

/** O círculo de centro `c` e raio `r` em 8 quadráticas a partir da ponta direita, no sentido horário da tela (como o oval do original). */
function circleLoop(c: Vec, r: number): Segment[] {
  return arcSegments(c, r, [1, 0], 2 * Math.PI);
}

// ---------- Contorno de uma cadeia ----------

interface Join {
  /** A aresta que chega e a que sai (índices na cadeia). */
  into: number;
  out: number;
  /** O vértice. */
  v: Point;
  /** O sentido de chegada e o de saída. */
  tIn: Point;
  tOut: Point;
}

/**
 * Como a faixa de uma aresta termina numa das pontas: `left` e `right` trocam o fim da paralela daquele lado (o Cap Square e o bico do Miter
 * estendem a paralela até o ponto, como o original: a lateral fica uma reta só) e `via` são os pontos por onde a ponta passa entre as duas paralelas
 * (o vértice, quando o bico do Miter sai de um lado só).
 */
interface Finish {
  left?: Point;
  right?: Point;
  via: Point[];
}

/** O que uma junção devolve: laços à parte e como terminam as faixas das duas arestas. */
interface JoinResult {
  loops: Segment[][];
  into?: Finish;
  out?: Finish;
}

/**
 * Os laços fechados (sentido horário na tela) do contorno de uma cadeia de traço sólido: faixa de cada aresta (paralela de um lado, ponta,
 * paralela do outro de volta, ponta), peça de Join em cada vértice interno (Round: setor do lado de fora em quadráticas de até 45°; Bevel:
 * triângulo vértice-pontas; Miter: a paralela de fora vai até o bico, ou até o corte a miter·h do vértice na perpendicular da bissetriz) e de Cap nas
 * pontas de cadeia aberta (Round: meia-volta em quadráticas a partir da ponta da paralela; Square: a paralela se estende h além; None: nada). Pontas das
 * paralelas, dos arcos, do bico e do corte no meio twip (quantizeHalfTwip); controles sem arredondar. h = max(t, CLF_MIN_WIDTH_PX) / 2.
 * Junções com giro até CLF_SMOOTH_TURN_DEG são suaves: as duas faixas usam a mesma normal e nada é acrescentado.
 * `minWidth` (px) é a faixa mínima: o Convert usa 0,25; o Expand Fill passa 0, porque o original desloca 0,025 px por borda com distância 0,05.
 */
export function strokeOutlineLoops(chain: StrokeChain, stroke: Stroke, minWidth: number = CLF_MIN_WIDTH_PX): Segment[][] {
  const h = Math.max(stroke.thickness, minWidth) / 2;
  const cap = strokeCap(stroke);
  const join = strokeJoin(stroke);
  const miter = strokeMiter(stroke);
  const segs = chain.edges.map((e) => e.seg).filter((s) => segmentLength(s) > 1e-9);
  if (segs.length === 0) return [];
  const n = segs.length;
  const closed = chain.closed && n > 1;

  // As normais de cada ponta de aresta: as da própria tangente, ou a média nas junções suaves.
  const startN: Point[] = segs.map((s) => unit(leftOf(startTangent(s))));
  const endN: Point[] = segs.map((s) => unit(leftOf(endTangent(s))));
  const joins: Join[] = [];
  const count = closed ? n : n - 1;
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % n;
    const tIn = endTangent(segs[i]!);
    const tOut = startTangent(segs[j]!);
    const turn = Math.atan2(cross(tIn, tOut), dot(tIn, tOut));
    if (Math.abs(turn) * (180 / Math.PI) <= CLF_SMOOTH_TURN_DEG) {
      const avg = unit([endN[i]![0] + startN[j]![0], endN[i]![1] + startN[j]![1]]);
      endN[i] = avg;
      startN[j] = avg;
    } else {
      joins.push({ into: i, out: j, v: segs[i]!.b, tIn: unit(tIn), tOut: unit(tOut) });
    }
  }

  const loops: Segment[][] = [];
  const starts: Finish[] = segs.map(() => ({ via: [] }));
  const ends: Finish[] = segs.map(() => ({ via: [] }));
  for (const j of joins) {
    const r = joinPieces(j, h, join, miter, startN, endN);
    loops.push(...r.loops);
    if (r.into) ends[j.into] = r.into;
    if (r.out) starts[j.out] = r.out;
  }
  if (!closed && cap === 'square') {
    // A ponta quadrada estende as duas paralelas h além da ponta da cadeia.
    const first = segs[0]!;
    const last = segs.at(-1)!;
    const tA = unit(startTangent(first));
    const tB = unit(endTangent(last));
    starts[0] = { left: q(add(add(first.a, startN[0]!, h), tA, -h)), right: q(add(add(first.a, startN[0]!, -h), tA, -h)), via: [] };
    ends[n - 1] = { left: q(add(add(last.b, endN[n - 1]!, h), tB, h)), right: q(add(add(last.b, endN[n - 1]!, -h), tB, h)), via: [] };
  }

  // A faixa de cada aresta.
  segs.forEach((s, i) => {
    const st = starts[i]!;
    const en = ends[i]!;
    const left = offsetSegments(s, h, startN[i]!, endN[i]!, 0, st.left, en.left);
    const right = offsetSegments(s, -h, startN[i]!, endN[i]!, 0, st.right, en.right);
    // Numa curva a paralela termina onde sempre terminou e uma reta leva até o ponto novo.
    if (!s.line) {
      if (en.left) left.push(lineSeg(left.at(-1)!.b, en.left));
      if (en.right) right.push(lineSeg(right.at(-1)!.b, en.right));
      if (st.left) left.unshift(lineSeg(st.left, left[0]!.a));
      if (st.right) right.unshift(lineSeg(st.right, right[0]!.a));
    }
    const la = left[0]!.a;
    const lb = left.at(-1)!.b;
    const ra = right[0]!.a;
    const rb = right.at(-1)!.b;
    const across = (from: Point, via: readonly Point[], to: Point): Segment[] => {
      const pts = [from, ...via, to];
      return pts.slice(1).map((p, k) => lineSeg(pts[k]!, p));
    };
    loops.push([...left, ...across(lb, en.via, rb), ...reversed(right), ...across(ra, st.via, la)]);
  });

  if (!closed && cap === 'round') {
    loops.push(capLoop(segs[0]!.a, startN[0]!, h, true));
    loops.push(capLoop(segs.at(-1)!.b, endN[n - 1]!, h, false));
  }
  return loops.filter((l) => l.length >= 2).map(orient);
}

/**
 * A junção de um vértice com giro de verdade: Round e Bevel acrescentam um laço (setor, triângulo); o Miter estende a paralela de fora das duas
 * arestas até o bico (ou até os dois pontos do corte, com o laço do triângulo entre eles) e as faixas terminam passando pelo vértice.
 */
function joinPieces(j: Join, h: number, join: 'round' | 'bevel' | 'miter', miter: number, startN: readonly Vec[], endN: readonly Vec[]): JoinResult {
  const turn = Math.atan2(cross(j.tIn, j.tOut), dot(j.tIn, j.tOut));
  // Retorno exato (giro de 180°): o lado de fora é o da esquerda, passando pela frente.
  const fold = Math.abs(cross(j.tIn, j.tOut)) < 1e-12 && dot(j.tIn, j.tOut) < 0;
  const phi = fold ? Math.PI : turn;
  // Virar à direita (giro positivo na tela) deixa o lado de fora à esquerda.
  const s = phi > 0 ? 1 : -1;
  const d = s * h;
  const nIn = endN[j.into]!;
  const nOut = startN[j.out]!;
  const p1 = q(add(j.v, nIn, d));
  const p2 = q(add(j.v, nOut, d));
  const v = j.v;
  if (join === 'round') {
    const u1 = [nIn[0] * s, nIn[1] * s] as const;
    return { loops: [[...arcSegments(v, h, u1, phi, p1, p2), lineSeg(p2, v), lineSeg(v, p1)]] };
  }
  const bevel: JoinResult = { loops: [[lineSeg(v, p1), lineSeg(p1, p2), lineSeg(p2, v)]] };
  if (join === 'bevel') return bevel;
  // Miter: razão 1 / sen(θ / 2) = 1 / cos(|φ| / 2).
  const ratio = 1 / Math.max(Math.cos(Math.abs(phi) / 2), 1e-12);
  const o1 = add(v, nIn, d);
  const o2 = add(v, nOut, d);
  const side = (p: Point): Finish => (s > 0 ? { left: p, via: [v] } : { right: p, via: [v] });
  if (ratio <= miter) {
    // O bico: o cruzamento das paralelas de fora (a de chegada passa de o1 pela frente, a de saída vem de trás até o2).
    const det = cross(j.tIn, j.tOut);
    const tip = q(add(o1, j.tIn, cross(sub(o2, o1), j.tOut) / det));
    return { loops: [], into: side(tip), out: side(tip) };
  }
  // Acima do limite: o bico é cortado por uma reta perpendicular à bissetriz, a miter·h do vértice.
  const bisOut = unit([(nIn[0] + nOut[0]) * s, (nIn[1] + nOut[1]) * s]);
  const reach = miter * h;
  const l1 = (reach - dot(sub(o1, v), bisOut)) / dot(j.tIn, bisOut);
  const l2 = (reach - dot(sub(o2, v), bisOut)) / -dot(j.tOut, bisOut);
  if (!(l1 > 0) || !(l2 > 0) || !Number.isFinite(l1 + l2)) return bevel;
  const c1 = q(add(o1, j.tIn, l1));
  const c2 = q(sub(o2, [j.tOut[0] * l2, j.tOut[1] * l2]));
  return { loops: [[lineSeg(v, c1), lineSeg(c1, c2), lineSeg(c2, v)]], into: side(c1), out: side(c2) };
}

/**
 * A ponta redonda de uma cadeia aberta (a Square é parte da faixa): `t` é o sentido de percurso (unitário), `nl` a normal à esquerda usada pela
 * faixa, `start` diz se é o começo.
 */
function capLoop(v: Vec, nl: Vec, h: number, start: boolean): Segment[] {
  // As pontas da paralela que a faixa deixa nessa ponta: a da esquerda e a da direita; o lado de fora é o sentido do percurso (fim) ou o oposto (começo).
  const left = q(add(v, nl, h));
  const right = q(add(v, nl, -h));
  // Meia-volta de raio h: do começo do arco (esquerda no fim, direita no começo) passando pela frente até a outra ponta, e a corda de volta.
  const from = start ? right : left;
  const to = start ? left : right;
  const u1: Point = start ? [-nl[0], -nl[1]] : [nl[0], nl[1]];
  return [...arcSegments(v, h, u1, Math.PI, from, to), lineSeg(to, from)];
}

// ---------- Estilos ----------

/** Uma cadeia aberta sólida de segmentos soltos (um tracinho do Dashed, um pedaço do Ragged). */
function openChain(segs: readonly Segment[], stroke: Stroke): StrokeChain {
  return { edges: segs.map((seg): Edge => ({ seg, left: null, right: null, stroke })), indices: segs.map((_, i) => i), closed: false };
}

/**
 * Os laços do desenho de um traço com estilo: Dashed (cada DashMark de strokeMarks = cadeia aberta sólida de espessura t, Cap e Join Round),
 * Dotted (cada DotMark = círculo de diâmetro t em 8 quadráticas), Ragged e Hatched (cada RoughLine de roughMarks = cadeia aberta sólida da largura de
 * roughLineWidth(stroke, undefined, 0) com no mínimo CLF_MIN_WIDTH_PX, pontas redondas), Stipple (cada RoughDisc = círculo de raio r). Solid: strokeOutlineLoops.
 */
export function strokePaintLoops(chain: StrokeChain, stroke: Stroke): Segment[][] {
  const pattern = stroke.pattern;
  if (!pattern) return strokeOutlineLoops(chain, stroke);
  if (isRoughPattern(pattern)) {
    const marks = roughMarks(chain, stroke);
    // Sem o piso de 1 pixel de tela (pixel = 0): o Hatched Hairline do original vira tracinho de 0,25 px (a faixa mínima), não de 1 px (clf-j-L-hatched).
    const width = Math.max(roughLineWidth(stroke, undefined, 0), CLF_MIN_WIDTH_PX);
    const cap = 'round';
    const join = pattern.kind === 'ragged' && stroke.sharpCorners ? 'miter' : 'round';
    const solid: Stroke = { color: stroke.color, thickness: width, cap, join, miterLimit: strokeMiter(stroke) };
    const loops: Segment[][] = [];
    for (const line of marks.lines) {
      const segs = line.points.slice(1).map((p, k) => lineSeg(line.points[k]!, p));
      spendWork(1);
      if (segs.length) loops.push(...strokeOutlineLoops(openChain(segs, solid), solid));
    }
    for (const disc of marks.discs) {
      spendWork(1);
      loops.push(orient(circleLoop(disc.center, Math.max(disc.r, CLF_MIN_WIDTH_PX / 2))));
    }
    return loops;
  }
  const marks = strokeMarks(chain, stroke);
  const t = Math.max(stroke.thickness, CLF_MIN_WIDTH_PX);
  const loops: Segment[][] = [];
  const solid: Stroke = { color: stroke.color, thickness: t, cap: 'round', join: 'round' };
  for (const dash of marks.dashes) {
    spendWork(1);
    loops.push(...strokeOutlineLoops(openChain(dash.segs, solid), solid));
  }
  for (const dot of marks.dots) {
    spendWork(1);
    loops.push(orient(circleLoop(dot.center, t / 2)));
  }
  return loops;
}

/** A tinta do preenchimento que um traço vira: a cor (com alfa) e o gradiente com a mesma matriz. */
export const fillOfStroke = (stroke: Stroke): Fill => strokePaintOf(stroke);

// ---------- O comando ----------

/**
 * As cadeias das arestas convertidas: o encadeamento do desenho (vértice com só duas arestas de traço e o mesmo traço continua), mas um trecho
 * só leva as arestas convertidas e um vértice com aresta de traço não convertida termina a cadeia (vale o Cap).
 */
function convertedChains(shape: Shape, picked: ReadonlySet<number>): StrokeChain[] {
  const out: StrokeChain[] = [];
  for (const chain of edgeChains(shape, (e) => !!e.stroke, (a, b) => sameStroke(a.stroke, b.stroke))) {
    const on = chain.indices.map((i) => picked.has(i));
    if (on.every(Boolean)) {
      out.push(chain);
      continue;
    }
    if (!on.some(Boolean)) continue;
    // Começa depois de uma aresta que não entra (num laço, gira até lá) e junta as que entram em sequência.
    const n = chain.edges.length;
    const first = chain.closed ? on.findIndex((v) => !v) + 1 : 0;
    let run: number[] = [];
    const flush = () => {
      if (run.length) out.push({ edges: run.map((k) => chain.edges[k]!), indices: run.map((k) => chain.indices[k]!), closed: false });
      run = [];
    };
    for (let step = 0; step < n; step++) {
      const k = (first + step) % n;
      if (on[k]) run.push(k);
      else flush();
    }
    flush();
  }
  return out;
}

/**
 * Os laços de um lote com o preenchimento de cada um: a tinta do traço, num só. No Dotted com bitmap o original dá um preenchimento por ponto, com a matriz
 * do traço deslocada pelo centro dele (tx = tx0 + cx, ty = ty0 + cy).
 */
function paintedLoops(loops: ReturnType<typeof strokePaintLoops>, stroke: Stroke): { loops: ReturnType<typeof strokePaintLoops>; fill: Fill }[] {
  const fill = fillOfStroke(stroke);
  if (!fill.bitmap || stroke.pattern?.kind !== 'dotted') return [{ loops, fill }];
  const { matrix } = fill.bitmap;
  return loops.map((loop) => {
    const box = loop.map(segmentBounds).reduce((a, b) => ({ minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) }));
    const [cx, cy] = boxCenter(box);
    return { loops: [loop], fill: { ...fill, bitmap: { ...fill.bitmap!, matrix: { ...matrix, tx: matrix.tx + cx, ty: matrix.ty + cy } } } };
  });
}

/**
 * O Convert Lines to Fills de uma forma: os traços de `parts.strokes` (arestas com traço) viram preenchimento. null = nenhum traço
 * selecionado (nada muda; quem chama não grava passo). Senão:
 * 1. `rest` = a forma com o traço dessas arestas tirado (as que não separam mais nada saem na limpeza);
 * 2. cadeias = as do desenho, só com as arestas convertidas (vértice com outra aresta não convertida termina a cadeia);
 * 3. por lote de tinta (ordem da primeira aresta), `unionOfLoops(laços de todas as cadeias do lote, fillOfStroke, quantizeHalfTwip)`;
 * 4. cada lote funde por cima, em ordem, como desenho novo (mergeTracked com a grade de meio twip);
 * 5. seleção depois: os lados que vieram de um lote e os lados que ainda estão no preenchimento que estava selecionado; nenhum traço.
 * Não muda o recebido. O `keep` de entrada é descartado (a forma é refeita).
 */
export function convertLinesToFillsShape(shape: Shape, parts: SelectionParts, _keep?: ReadonlySet<number>): AdjustedShape | null {
  const picked = new Set<number>();
  shape.edges.forEach((e, i) => parts.strokes.has(i) && e.stroke && picked.add(i));
  if (picked.size === 0) return null;

  let acc = cleanupShape({ edges: shape.edges.map((e, i) => (picked.has(i) ? { ...e, stroke: null } : e)) });
  const chains = convertedChains(shape, picked);
  const batches: { stroke: Stroke; chains: StrokeChain[]; first: number }[] = [];
  for (const chain of chains) {
    const stroke = chain.edges[0]!.stroke!;
    const first = Math.min(...chain.indices);
    const batch = batches.find((b) => sameStroke(b.stroke, stroke));
    if (batch) {
      batch.chains.push(chain);
      batch.first = Math.min(batch.first, first);
    } else batches.push({ stroke, chains: [chain], first });
  }
  batches.sort((a, b) => a.first - b.first);

  const added: Shape[] = [];
  for (const batch of batches) {
    spendWork(batch.chains.reduce((n, c) => n + c.edges.length, 0));
    const loops = batch.chains.flatMap((c) => strokePaintLoops(c, batch.stroke));
    for (const painted of paintedLoops(loops, batch.stroke)) {
      const lote = unionOfLoops(painted.loops, painted.fill, quantizeHalfTwip);
      if (lote.edges.length === 0) continue;
      added.push(lote);
      const t = mergeTracked(acc, lote, quantizeHalfTwip);
      acc = cleanupShape(t.shape, t.keep);
    }
  }

  // A seleção depois: o preenchimento que estava selecionado (onde ainda está) e o novo.
  const chosen = lift(shape, { fills: parts.fills, strokes: new Set() }).floating;
  const fills = new Set<string>(remainingSelection(acc, chosen).parts.fills);
  for (const lote of added) for (const side of remainingSelection(acc, lote).parts.fills) fills.add(side);
  return { shape: acc, parts: { fills, strokes: new Set() } };
}

/** Alguma parte da seleção de quadro tem traço para converter (parte solta com traço selecionado, ou Drawing Object com traço). */
export function frameSelectionHasStroke(content: FrameContent, sel: FrameSelection): boolean {
  const loose = sel.lifted;
  if (loose && [...loose.parts.strokes].some((i) => !!loose.original.edges[i]?.stroke)) return true;
  return sel.groups.some((i) => {
    const e = content.elements[i];
    return !!e && isDrawingObject(e) && e.shape.edges.some((edge) => !!edge.stroke);
  });
}

/**
 * adjustFrameSelectionWith com convertLinesToFillsShape (Drawing Object inteiro, matriz igual; grupo intacto). null quando
 * frameSelectionHasStroke é false (também com a seleção movida: ela continua levantada).
 */
export function convertFrameSelection(content: FrameContent, sel: FrameSelection): FrameEdit | null {
  if (!frameSelectionHasStroke(content, sel)) return null;
  return adjustFrameSelectionWith(content, sel, (s, p, k) => convertLinesToFillsShape(s, p, k));
}

