// Envelope da Free Transform: 8 pontos e 16 tangentes em volta da caixa da seleção deformam a forma por um retalho de
// Coons (as quatro bordas são as cúbicas do Envelope, o interior mistura as bordas opostas). Regras como o original
//. Puro e imutável, sem seleção: quem monta a seleção e o gesto é
// `freeTransform.ts` (precedente: `distort.ts`).

import { compose, type Matrix } from './affine';
import { cubicPoint, type Cubic } from './cubic';
import { curveSeg, distanceToSegment, lineSeg, pointAt, quantize, samePoint, type Box, type Point, type Segment } from './geometry';
import { transformGradient } from './gradient';
import { splitAtCrossings } from './planar';
import { mapGradients, type Edge, type Shape } from './shape';

/**
 * 8 pontos e 16 tangentes, em ordem horária a partir do canto de cima à esquerda: points = [tl, t, tr, r, br, b, bl, l] (cantos nos
 * índices pares, meios nos ímpares). A cúbica k (0..7) vai de points[k] a points[(k+1) % 8] com os controles tangents[2k] (saída de k)
 * e tangents[2k+1] (chegada em k+1). Coordenadas de quem guarda (local da parte solta, do conteúdo ou do palco).
 */
export interface Envelope {
  readonly points: readonly Point[];
  readonly tangents: readonly Point[];
}
export type EnvelopeHandle = { readonly kind: 'point'; readonly index: number } | { readonly kind: 'tangent'; readonly index: number };

/** Raio (px de tela) em que um aperto pega uma alça; tamanho das alças desenhadas. */
export const ENVELOPE_GRAB_PX = 5;
export const ENVELOPE_TANGENT_PX = 5;
/** Distância máxima (unidades do palco) entre cada peça quadrática e a imagem de Coons do trecho dela. */
export const ENVELOPE_TOLERANCE_PX = 0.2;

/** Menor peça (fração da aresta) que ainda é cortada; abaixo disso a peça é aceita como está. */
const MIN_PIECE = 1 / 256;
/** Maior n da grade diádica (u, v = i / 2^n) em que o corte procura cruzamentos. */
const MAX_GRID_LEVEL = 6;
/** Meio twip: o quanto um controle pode ficar do meio das pontas para a peça contar como reta. */
const HALF_TWIP = 1 / 40;

const add = (p: Point, q: Point): Point => [p[0] + q[0], p[1] + q[1]];
const sub = (p: Point, q: Point): Point => [p[0] - q[0], p[1] - q[1]];

/** O Envelope reto de uma caixa: pontos nos cantos e meios, tangentes a 1/3 e 2/3 de cada meio lado. */
export function boxEnvelope(box: Box): Envelope {
  const cx = (box.minX + box.maxX) / 2;
  const cy = (box.minY + box.maxY) / 2;
  const points: Point[] = [
    [box.minX, box.minY], [cx, box.minY], [box.maxX, box.minY], [box.maxX, cy],
    [box.maxX, box.maxY], [cx, box.maxY], [box.minX, box.maxY], [box.minX, cy],
  ];
  const tangents: Point[] = [];
  for (let k = 0; k < 8; k++) {
    const a = points[k]!;
    const b = points[(k + 1) % 8]!;
    tangents.push([a[0] + (b[0] - a[0]) / 3, a[1] + (b[1] - a[1]) / 3], [a[0] + ((b[0] - a[0]) * 2) / 3, a[1] + ((b[1] - a[1]) * 2) / 3]);
  }
  return { points, tangents };
}

/** As 8 cúbicas, em ordem horária (a prévia tracejada e as bordas do Coons). */
export function envelopeCubics(env: Envelope): readonly Cubic[] {
  return Array.from({ length: 8 }, (_, k): Cubic => [env.points[k]!, env.tangents[2 * k]!, env.tangents[2 * k + 1]!, env.points[(k + 1) % 8]!]);
}

/** O Envelope deslocado (local ↔ palco). */
export function translateEnvelope(env: Envelope, dx: number, dy: number): Envelope {
  const t = (p: Point): Point => [p[0] + dx, p[1] + dy];
  return { points: env.points.map(t), tangents: env.tangents.map(t) };
}

/** O ponto a que a alça pertence: tangente 2k sai do ponto k, a 2k+1 chega ao ponto k+1. */
const pointOfTangent = (j: number): number => (j % 2 === 0 ? j / 2 : ((j + 1) / 2) % 8);

/**
 * O Envelope depois de arrastar `handle` por `delta` (mouse − aperto). `from` = o vigente (o que fica onde não se mexeu); `shown` =
 * o que a tela mostra (difere de `from` só antes do 1º arraste da forma solta cheia: caixa das linhas × caixa com meio traço).
 * Ponto k: points[k] = shown.points[k] + delta e as duas tangentes dele (2k e 2k−1 mod 16) andam o que o ponto andou (novo −
 * from.points[k]). Tangente de canto: só ela, em shown + delta. Tangente de um meio sem Alt: ela em shown + delta e a oposta do
 * mesmo ponto na reta pelo ponto, sentido contrário, com o comprimento que tinha em `from` (tangente arrastada sobre o ponto: a
 * oposta fica); com Alt só a arrastada. Shift não muda nada. Não muta.
 */
export function dragEnvelope(from: Envelope, shown: Envelope, handle: EnvelopeHandle, delta: Point, alt: boolean): Envelope {
  const points = [...from.points];
  const tangents = [...from.tangents];
  if (handle.kind === 'point') {
    const k = handle.index;
    const to = add(shown.points[k]!, delta);
    const moved = sub(to, from.points[k]!);
    points[k] = to;
    for (const j of [2 * k, (2 * k + 15) % 16]) tangents[j] = add(from.tangents[j]!, moved);
    return { points, tangents };
  }
  const j = handle.index;
  const dragged = add(shown.tangents[j]!, delta);
  tangents[j] = dragged;
  const k = pointOfTangent(j);
  if (k % 2 === 1 && !alt) {
    const other = j === 2 * k ? (2 * k + 15) % 16 : 2 * k;
    const p = from.points[k]!;
    const d = sub(dragged, p);
    const length = Math.hypot(d[0], d[1]);
    if (length > 1e-9) {
      const old = sub(from.tangents[other]!, p);
      const keep = Math.hypot(old[0], old[1]);
      tangents[other] = [p[0] - (d[0] / length) * keep, p[1] - (d[1] / length) * keep];
    }
  }
  return { points, tangents };
}

/** A alça a até ENVELOPE_GRAB_PX px de tela de p (`pixel` = 1 / zoom), a mais perto; empate: ponto. null = nenhuma. */
export function envelopeHandleAt(env: Envelope, p: Point, pixel: number): EnvelopeHandle | null {
  const reach = ENVELOPE_GRAB_PX * pixel;
  const dist = (q: Point): number => Math.hypot(q[0] - p[0], q[1] - p[1]);
  let best: { handle: EnvelopeHandle; d: number } | null = null;
  env.points.forEach((q, index) => {
    const d = dist(q);
    if (d <= reach && (!best || d < best.d)) best = { handle: { kind: 'point', index }, d };
  });
  env.tangents.forEach((q, index) => {
    const d = dist(q);
    // Empate vai para o ponto: a tangente só vence se estiver estritamente mais perto.
    if (d <= reach && (!best || d < best.d - 1e-9)) best = { handle: { kind: 'tangent', index }, d };
  });
  return (best as { handle: EnvelopeHandle } | null)?.handle ?? null;
}

/** O contorno do Envelope amostrado (as 8 cúbicas). */
function outline(env: Envelope, steps = 24): Point[] {
  const out: Point[] = [];
  for (const c of envelopeCubics(env)) for (let i = 0; i < steps; i++) out.push(cubicPoint(c, i / steps));
  return out;
}

/** p dentro do contorno (as 8 cúbicas amostradas), regra par-ímpar: a zona de mover com o Envelope ligado. */
export function insideEnvelope(env: Envelope, p: Point): boolean {
  const poly = outline(env);
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [a, b] = [poly[i]!, poly[j]!];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/** A função do retalho de Coons: pré-calcula as cúbicas do Envelope para avaliar muitos pontos. */
function coonsMap(box: Box, env: Envelope): (p: Point) => Point {
  const c = envelopeCubics(env);
  const [tl, , tr, , br, , bl] = env.points as [Point, Point, Point, Point, Point, Point, Point, Point];
  const w = box.maxX - box.minX;
  const h = box.maxY - box.minY;
  return (p) => {
    const u = w < 1e-9 ? 0.5 : (p[0] - box.minX) / w;
    const v = h < 1e-9 ? 0.5 : (p[1] - box.minY) / h;
    const top = u <= 0.5 ? cubicPoint(c[0]!, 2 * u) : cubicPoint(c[1]!, 2 * u - 1);
    const right = v <= 0.5 ? cubicPoint(c[2]!, 2 * v) : cubicPoint(c[3]!, 2 * v - 1);
    const bottom = u <= 0.5 ? cubicPoint(c[5]!, 1 - 2 * u) : cubicPoint(c[4]!, 2 - 2 * u);
    const left = v <= 0.5 ? cubicPoint(c[7]!, 1 - 2 * v) : cubicPoint(c[6]!, 2 - 2 * v);
    const at = (i: 0 | 1): number =>
      (1 - v) * top[i] + v * bottom[i] + (1 - u) * left[i] + u * right[i] -
      ((1 - u) * (1 - v) * tl[i] + u * (1 - v) * tr[i] + (1 - u) * v * bl[i] + u * v * br[i]);
    return [at(0), at(1)];
  };
}

/**
 * O retalho de Coons: u = (x − minX) / largura, v = (y − minY) / altura da caixa (eixo de extensão < 1e-9: 0,5); Cima(u) = cúbica 0 em
 * 2u (u ≤ ½) e cúbica 1 em 2u − 1; Dir(v) = cúbica 2 em 2v e 3 em 2v − 1; Baixo(u) = cúbica 5 em 1 − 2u (u ≤ ½) e 4 em 2 − 2u; Esq(v) =
 * cúbica 7 em 1 − 2v (v ≤ ½) e 6 em 2 − 2v; P = (1−v)·Cima(u) + v·Baixo(u) + (1−u)·Esq(v) + u·Dir(v) − bilinear dos cantos. Com
 * boxEnvelope(box) é a identidade (a menos do ponto flutuante).
 */
export function coonsPoint(box: Box, env: Envelope, p: Point): Point {
  return coonsMap(box, env)(p);
}

/** Raízes de a·t² + b·t + c = 0 em (lo, hi). */
function rootsIn(a: number, b: number, c: number, lo: number, hi: number): number[] {
  const out: number[] = [];
  const keep = (t: number): void => {
    if (t > lo && t < hi) out.push(t);
  };
  if (Math.abs(a) < 1e-12) {
    if (Math.abs(b) > 1e-12) keep(-c / b);
    return out;
  }
  const disc = b * b - 4 * a * c;
  if (disc < 0) return out;
  const s = Math.sqrt(disc);
  keep((-b - s) / (2 * a));
  keep((-b + s) / (2 * a));
  return out;
}

/** O parâmetro de corte de [t0, t1]: onde cruza a linha mais grossa da grade diádica da caixa (a mais perto do meio); senão o meio. */
function cutParameter(seg: Segment, box: Box, t0: number, t1: number): number {
  const mid = (t0 + t1) / 2;
  const margin = (t1 - t0) * 1e-3;
  const w = box.maxX - box.minX;
  const h = box.maxY - box.minY;
  for (let n = 1; n <= MAX_GRID_LEVEL; n++) {
    const found: number[] = [];
    const lines = 2 ** n;
    for (let i = 1; i < lines; i++) {
      for (const axis of [0, 1] as const) {
        const extent = axis === 0 ? w : h;
        if (extent < 1e-9) continue;
        const value = (axis === 0 ? box.minX : box.minY) + (extent * i) / lines;
        const [a, c, b] = [seg.a[axis], seg.c[axis], seg.b[axis]];
        found.push(...rootsIn(a - 2 * c + b, 2 * (c - a), a - value, t0 + margin, t1 - margin));
      }
    }
    if (found.length) return found.reduce((best, t) => (Math.abs(t - mid) < Math.abs(best - mid) ? t : best));
  }
  return mid;
}

interface Piece {
  readonly a: Point;
  readonly c: Point;
  readonly b: Point;
}

/** Uma peça quadrática de [t0, t1] se as imagens de 7 amostras internas ficam a ≤ ENVELOPE_TOLERANCE_PX dela; senão null. */
function acceptPiece(seg: Segment, map: (p: Point) => Point, t0: number, t1: number): Piece | null {
  const a = map(pointAt(seg, t0));
  const b = map(pointAt(seg, t1));
  const m = map(pointAt(seg, (t0 + t1) / 2));
  const c: Point = [2 * m[0] - (a[0] + b[0]) / 2, 2 * m[1] - (a[1] + b[1]) / 2];
  const quad = curveSeg(a, c, b);
  for (let k = 1; k <= 7; k++) {
    if (distanceToSegment(quad, map(pointAt(seg, t0 + ((t1 - t0) * k) / 8))) > ENVELOPE_TOLERANCE_PX) return null;
  }
  return { a, c, b };
}

function piecesOf(seg: Segment, box: Box, map: (p: Point) => Point, t0 = 0, t1 = 1): Piece[] {
  const ok = acceptPiece(seg, map, t0, t1);
  if (ok || t1 - t0 < MIN_PIECE) return [ok ?? forcedPiece(seg, map, t0, t1)];
  const t = cutParameter(seg, box, t0, t1);
  return [...piecesOf(seg, box, map, t0, t), ...piecesOf(seg, box, map, t, t1)];
}

/** A peça aceita sem teste (pequena demais para cortar de novo). */
function forcedPiece(seg: Segment, map: (p: Point) => Point, t0: number, t1: number): Piece {
  const a = map(pointAt(seg, t0));
  const b = map(pointAt(seg, t1));
  const m = map(pointAt(seg, (t0 + t1) / 2));
  return { a, c: [2 * m[0] - (a[0] + b[0]) / 2, 2 * m[1] - (a[1] + b[1]) / 2], b };
}

/** A afim tangente ao Coons no centro da caixa (diferenças finitas): a que o gradiente recebe. */
function tangentAffine(map: (p: Point) => Point, at: Point): Matrix {
  const e = 0.5;
  const px = (d: Point): Point => [(map([at[0] + d[0], at[1] + d[1]])[0] - map([at[0] - d[0], at[1] - d[1]])[0]) / (2 * e), (map([at[0] + d[0], at[1] + d[1]])[1] - map([at[0] - d[0], at[1] - d[1]])[1]) / (2 * e)];
  const [a, b] = px([e, 0]);
  const [c, d] = px([0, e]);
  const center = map(at);
  return { a, b, c, d, tx: center[0] - (a * at[0] + c * at[1]), ty: center[1] - (b * at[0] + d * at[1]) };
}

/**
 * A forma levada pelo Coons, sem fundir com nada. Cada aresta vira peças: começa inteira; uma peça [t0, t1] é aceita como UMA
 * quadrática com pontas quantize(M(a)), quantize(M(b)) e controle quantize(2·M(meio) − (a' + b') / 2) se as imagens de 7 amostras
 * internas ficam a ≤ ENVELOPE_TOLERANCE_PX dela; senão é cortada no parâmetro em que cruza a linha mais grossa da grade diádica da
 * caixa (u ou v = i / 2^n, n = 1, 2, … até 6; no mesmo n, a mais perto do meio da peça) ou, sem cruzamento, no meio, e cada metade
 * volta ao teste (peça abaixo de 1/256 da aresta: aceita). Peça de reta cujo controle fica a ≤ meio twip do meio das pontas:
 * lineSeg. Aresta cujas pontas e controle não mudam depois do quantize: o mesmo objeto Edge (com `run`). As que mudam perdem `run`;
 * lados, traço e preenchimento ficam. Aresta que encolhe a um ponto some. Se alguma aresta mudou, a forma passa por
 * splitAtCrossings (o laço que dobra fica com os lados de cada aresta: sem preenchimento onde os dois lados são de fora).
 * Gradientes pela afim tangente do Coons no centro da caixa. Não muta.
 */
export function envelopeShape(shape: Shape, box: Box, env: Envelope): Shape {
  const map = coonsMap(box, env);
  let changed = false;
  const edges: Edge[] = [];
  for (const e of shape.edges) {
    const whole = acceptPiece(e.seg, map, 0, 1);
    if (whole) {
      const [a, b] = [quantize(whole.a), quantize(whole.b)];
      const same = samePoint(a, e.seg.a) && samePoint(b, e.seg.b) && (e.seg.line ? isStraight(a, quantize(whole.c), b) : samePointTol(whole.c, e.seg.c, HALF_TWIP));
      if (same) {
        edges.push(e);
        continue;
      }
    }
    changed = true;
    for (const p of piecesOf(e.seg, box, map)) {
      const a = quantize(p.a);
      const b = quantize(p.b);
      const c = quantize(p.c);
      if (samePoint(a, b) && samePoint(a, c)) continue;
      const { run: _run, ...rest } = e;
      edges.push({ ...rest, seg: isStraight(a, c, b) ? lineSeg(a, b) : curveSeg(a, c, b) });
    }
  }
  if (!changed) return shape;
  const centre: Point = [(box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2];
  const tangent = tangentAffine(map, centre);
  const pieces = splitAtCrossings(edges.map((e) => e.seg));
  const counts = new Map<number, number>();
  for (const p of pieces) counts.set(p.from, (counts.get(p.from) ?? 0) + 1);
  const split: Edge[] = pieces.map((p) => (counts.get(p.from) === 1 && sameSeg(p.seg, edges[p.from]!.seg) ? edges[p.from]! : { ...edges[p.from]!, seg: p.seg }));
  return mapGradients({ edges: split }, (g) => transformGradient(g, tangent), (b) => compose(tangent, b));
}

const samePointTol = (p: Point, q: Point, tol: number): boolean => Math.abs(p[0] - q[0]) <= tol && Math.abs(p[1] - q[1]) <= tol;
/** O controle a ≤ meio twip do meio das pontas. */
const isStraight = (a: Point, c: Point, b: Point): boolean => samePointTol(c, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], HALF_TWIP);
const sameSeg = (s: Segment, t: Segment): boolean => s.line === t.line && samePoint(s.a, t.a, 1e-12) && samePoint(s.b, t.b, 1e-12) && samePoint(s.c, t.c, 1e-12);

/**
 * A sequência de arrastes de uma seleção (o 2º parte das alças do 1º). `box` = a caixa do Coons; `envelope`
 * = o do último arraste; `base` = o que cada arraste refaz (o estado de antes do 1º); `after` = os objetos que o último arraste
 * deixou (parte solta e elementos deformados), comparados por identidade.
 */
export interface EnvelopeSession<B> {
  readonly box: Box;
  readonly envelope: Envelope;
  readonly base: B;
  readonly after: readonly object[];
}

/** A sessão ainda vale: `now` são os mesmos objetos de `after`, na mesma ordem. Qualquer outra mudança (mover um elemento, painel, outro gesto) a invalida. */
export function sessionHolds(s: EnvelopeSession<unknown> | undefined, now: readonly object[]): boolean {
  return !!s && s.after.length === now.length && s.after.every((o, i) => o === now[i]);
}
