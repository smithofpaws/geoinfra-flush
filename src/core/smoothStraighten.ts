// Smooth e Straighten da área Options da Selection: um clique ajusta as arestas que a seleção alcança, como o original
//. O ajuste vive aqui, em TypeScript puro e imutável; a interface só chama
// `adjustStageSelection` (multiLayer.ts) e grava o passo. As distâncias são de TELA (o desenho recebe × `pixel`).

import type { FrameContent, FrameElement } from './document';
import {
  areaTerm,
  curveSeg,
  lineSeg,
  pointAt,
  quantize,
  quantizeHalfTwip,
  reverse,
  samePoint,
  segmentBounds,
  segmentLength,
  sameGeometry,
  type Box,
  type Point,
  type Segment,
} from './geometry';
import { hasShapeParts, type FrameEdit, type FrameSelection } from './group';
import { isDrawingObject } from './drawingObject';
import { PENCIL_CONNECT_PX, PENCIL_LINE_PX, recognizeShape, recognizedSegments } from './pencil';
import { settleReshapeTracked } from './reshape';
import {
  commitSelection,
  floatingAtOffset,
  lift,
  selectAll,
  selectionChanged,
  type LiftedSelection,
  type SelectionParts,
} from './selection';
import { cleanupShape, mergeTracked, ovalShape, sameFill, sameStroke, type Edge, type Fill, type Shape, type Stroke } from './shape';

/** O botão clicado. */
export type AdjustMode = 'smooth' | 'straighten';

/** Giro acima do qual a junção é canto: 20° e 25° viram junção lisa, 30° fica. */
export const SMOOTH_CORNER_DEG = 27.5;
/** Polígono fechado de retas que o Straighten troca por oval (triângulo e losango ficam; pentágono, hexágono e octógono viram). */
export const POLYGON_MIN_SIDES = 5;
/**
 * Junção de pares (curvas seguidas que viram uma): ela é aceita quando a quadrática nova fica a até `tol` das duas, em pixels de tela, com
 * tol = clamp(K × (soma dos comprimentos das duas)³, MIN, CAP) — a tolerância cresce com o comprimento (afastamento de 0,9 / 4,4 / 7,2 px por
 * clique nas curvas Ink do original) e para no teto, que é também o que deixa o oval como está (a junção de dois arcos de 45° do oval de
 * 200 × 150 afasta ~3 px). O comprimento é do desenho e a tolerância é de tela, então o zoom muda o resultado (mais arestas com zoom maior).
 * As constantes saem (contagens 59 / 31 / 22 e 44 / 34 / 19) e; a conta exata do original não foi
 * isolada (diferença aceita do original).
 */
export const SMOOTH_JOIN = { min: 1, k: 4e-5, cap: 4 } as const;
export const STRAIGHTEN_JOIN = { min: 1, k: 1e-4, cap: 5 } as const;
/** Curva que vem de curva e cabe a até isto da própria corda vira reta (pixels de tela). */
export const SMOOTH_FLAT_PX = 0.02;
export const STRAIGHTEN_FLAT_PX = 0.05;
/** Duas curvas que juntas giram mais que isto não se juntam (uma quadrática não faz curva maior). */
export const JOIN_MAX_TURN_DEG = 150;
/** Um oval do original tem 8 quadráticas. */
const OVAL_EDGES = 8;
/** Razão w/h até a qual um polígono reconhecido (ou um oval de 8 quadráticas) vira círculo, e a folga mínima entre w e h (px de tela). */
export const POLYGON_CIRCLE_RATIO = 1.1;
export const OVAL_CIRCLE_RATIO = 1.2;
export const OVAL_CIRCLE_MIN_DIFF_PX = 0.5;

/** A forma depois de um clique, antes da limpeza (como `TrackedMerge`): é o `original` da seleção levantada nova. */
export interface AdjustedShape {
  shape: Shape;
  /** As partes selecionadas levadas para os índices de `shape`: as arestas novas herdam o que a cadeia de origem tinha. */
  parts: SelectionParts;
  /** O `keep` de entrada levado para os índices de `shape` (só o que continua sem separar nada). Ausente = nenhum. */
  keep?: ReadonlySet<number>;
}

// ---------- Cadeias ----------

interface Sel {
  stroke: boolean;
  left: boolean;
  right: boolean;
}

interface ChainEdge {
  index: number;
  /** A aresta no sentido da cadeia. */
  seg: Segment;
}

interface Chain {
  edges: ChainEdge[];
  closed: boolean;
  /** Estilo no sentido da cadeia (igual em todas as arestas dela). */
  stroke: Stroke | null;
  left: Fill | null;
  right: Fill | null;
  sel: Sel;
}

const vertexKey = (p: Point): string => `${Math.round(p[0] * 40)},${Math.round(p[1] * 40)}`;

interface End {
  edge: number;
  end: 'a' | 'b';
}

/** O estilo da aresta no sentido pedido (`rev` troca esquerda e direita). */
function oriented(e: Edge, parts: SelectionParts, i: number, rev: boolean): { stroke: Stroke | null; left: Fill | null; right: Fill | null; sel: Sel } {
  const l = parts.fills.has(`${i}L`);
  const r = parts.fills.has(`${i}R`);
  return {
    stroke: e.stroke,
    left: rev ? e.right : e.left,
    right: rev ? e.left : e.right,
    sel: { stroke: parts.strokes.has(i), left: rev ? r : l, right: rev ? l : r },
  };
}

const sameStyle = (p: ReturnType<typeof oriented>, q: ReturnType<typeof oriented>): boolean =>
  sameStroke(p.stroke, q.stroke) && sameFill(p.left, q.left) && sameFill(p.right, q.right) && p.sel.stroke === q.sel.stroke && p.sel.left === q.sel.left && p.sel.right === q.sel.right;

/**
 * As cadeias de arestas alcançadas pela seleção (traço selecionado ou lado de preenchimento selecionado). Um vértice fica preso
 * (não anda neste clique) quando o grau dele na forma inteira não é 2, quando uma das duas arestas não é alcançada ou quando elas
 * diferem em estilo ou no que está selecionado. Cadeia = sequência máxima ligada por vértices soltos; fechada quando dá a volta.
 */
function buildChains(shape: Shape, parts: SelectionParts): Chain[] {
  const reached = shape.edges.map((_, i) => parts.strokes.has(i) || parts.fills.has(`${i}L`) || parts.fills.has(`${i}R`));
  const at = new Map<string, End[]>();
  const add = (p: Point, end: End) => {
    const k = vertexKey(p);
    const list = at.get(k);
    if (list) list.push(end);
    else at.set(k, [end]);
  };
  shape.edges.forEach((e, i) => {
    add(e.seg.a, { edge: i, end: 'a' });
    add(e.seg.b, { edge: i, end: 'b' });
  });
  const style = (x: End, forwardWhenEnd: 'a' | 'b') => oriented(shape.edges[x.edge]!, parts, x.edge, x.end !== forwardWhenEnd);

  /** A outra ponta presente no vértice quando ele é solto, ou null. `leaving` é a ponta da aresta que sai do vértice. */
  const through = (p: Point, from: End): End | null => {
    const list = at.get(vertexKey(p))!;
    if (list.length !== 2) return null;
    const other = list.find((x) => !(x.edge === from.edge && x.end === from.end));
    if (!other || !reached[other.edge]) return null;
    return other;
  };

  const used = new Set<number>();
  const chains: Chain[] = [];
  shape.edges.forEach((start, i) => {
    if (!reached[i] || used.has(i)) return;
    // Orientação de partida: no sentido a → b guardado.
    const forward: ChainEdge[] = [{ index: i, seg: start.seg }];
    const base = oriented(start, parts, i, false);
    used.add(i);
    let closed = false;
    // Para a frente: sai pela ponta b da aresta corrente (no sentido da cadeia).
    let cur = { index: i, seg: start.seg };
    for (;;) {
      const from: End = { edge: cur.index, end: cur.seg === shape.edges[cur.index]!.seg ? 'b' : 'a' };
      const other = through(cur.seg.b, from);
      if (!other) break;
      // Entrando pela ponta `a` da outra, ela segue no sentido guardado; pela `b`, ao contrário.
      const rev = other.end === 'b';
      if (other.edge === i && !rev && forward.length >= 1 && samePoint(shape.edges[i]!.seg.a, cur.seg.b)) {
        closed = true;
        break;
      }
      if (used.has(other.edge)) break;
      if (!sameStyle(base, style(other, 'a'))) break;
      const seg = rev ? reverse(shape.edges[other.edge]!.seg) : shape.edges[other.edge]!.seg;
      used.add(other.edge);
      cur = { index: other.edge, seg };
      forward.push(cur);
    }
    const backward: ChainEdge[] = [];
    if (!closed) {
      let head = forward[0]!;
      for (;;) {
        const from: End = { edge: head.index, end: head.seg === shape.edges[head.index]!.seg ? 'a' : 'b' };
        const other = through(head.seg.a, from);
        if (!other || used.has(other.edge)) break;
        // Entrando pela ponta `b`, ela já vem no sentido da cadeia; pela `a`, ao contrário.
        const rev = other.end === 'a';
        if (!sameStyle(base, style(other, 'b'))) break;
        const seg = rev ? reverse(shape.edges[other.edge]!.seg) : shape.edges[other.edge]!.seg;
        used.add(other.edge);
        head = { index: other.edge, seg };
        backward.unshift(head);
      }
    }
    chains.push({ edges: [...backward, ...forward], closed, stroke: base.stroke, left: base.left, right: base.right, sel: base.sel });
  });
  return chains;
}

// ---------- Medidas ----------

const sub = (p: Point, q: Point): Point => [p[0] - q[0], p[1] - q[1]];
const cross = (p: Point, q: Point): number => p[0] * q[1] - p[1] * q[0];
const mid = (p: Point, q: Point): Point => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];

/** A direção com que a aresta sai da ponta a (a do controle; sem controle, a da corda). */
function startTangent(s: Segment): Point {
  const t = s.line ? sub(s.b, s.a) : sub(s.c, s.a);
  return t[0] === 0 && t[1] === 0 ? sub(s.b, s.a) : t;
}
/** A direção com que a aresta chega na ponta b. */
function endTangent(s: Segment): Point {
  const t = s.line ? sub(s.b, s.a) : sub(s.b, s.c);
  return t[0] === 0 && t[1] === 0 ? sub(s.b, s.a) : t;
}

/** O giro, em graus, de quem chega por `prev` para quem sai por `next`. */
function turnDeg(prev: Segment, next: Segment): number {
  const u = endTangent(prev);
  const v = startTangent(next);
  const lu = Math.hypot(u[0], u[1]);
  const lv = Math.hypot(v[0], v[1]);
  if (lu === 0 || lv === 0) return 0;
  const cos = Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / (lu * lv)));
  return (Math.acos(cos) * 180) / Math.PI;
}

/** Amostras da aresta a cada ~`step` do desenho (as pontas entram). */
function samples(s: Segment, step: number): Point[] {
  const n = Math.max(2, Math.ceil(segmentLength(s) / step));
  return Array.from({ length: n + 1 }, (_, k) => pointAt(s, k / n));
}

/** Distância de p ao segmento de reta (u, v). */
function distanceToChord(p: Point, u: Point, v: Point): number {
  const dx = v[0] - u[0];
  const dy = v[1] - u[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - u[0]) * dx + (p[1] - u[1]) * dy) / len2));
  return Math.hypot(u[0] + dx * t - p[0], u[1] + dy * t - p[1]);
}

/**
 * Quanto uma amostra (a cada ~`step`) de `from` se afasta de `to`, no pior caso. `to` entra como uma poligonal fina (a cada ~0,5): o erro dela é
 * desprezível frente às tolerâncias e a conta é bem mais barata que a busca do ponto mais próximo da curva.
 */
function deviation(from: readonly Segment[], to: Segment, step: number): number {
  const n = to.line ? 1 : Math.min(200, Math.max(8, Math.ceil(segmentLength(to) / 0.5)));
  const poly = Array.from({ length: n + 1 }, (_, k) => pointAt(to, k / n));
  let worst = 0;
  for (const s of from) {
    for (const p of samples(s, step)) {
      let best = Infinity;
      for (let k = 0; k < n; k++) best = Math.min(best, distanceToChord(p, poly[k]!, poly[k + 1]!));
      worst = Math.max(worst, best);
    }
  }
  return worst;
}

/** O passo das amostras de uma medida de desvio contra a tolerância `tol`: fino o bastante para não perder o pico, sem passar de 1. */
const sampleStep = (tol: number): number => Math.min(1, Math.max(0.25, tol / 4));

const sameSeg = (a: Segment, b: Segment): boolean => a.line === b.line && sameGeometry(a, b, 1e-7);

/** As duas listas têm as mesmas arestas, em qualquer ordem e sentido (geometria igual: nada mudou). */
function sameSegs(a: readonly Segment[], b: readonly Segment[]): boolean {
  if (a.length !== b.length) return false;
  const left = [...b];
  for (const s of a) {
    const k = left.findIndex((t) => sameSeg(s, t));
    if (k < 0) return false;
    left.splice(k, 1);
  }
  return true;
}

// ---------- Junção de pares e reta ----------

/**
 * Duas curvas seguidas viram uma quadrática (pontas fixas, controle no cruzamento das tangentes das pontas) quando ela fica a até `tol` das
 * duas. null = a junção não serve (tangentes paralelas ou para trás, ou longe demais).
 */
function joinPair(a: Segment, b: Segment, tol: number): Segment | null {
  const ta = startTangent(a);
  const tb = endTangent(b);
  const d = cross(ta, tb);
  if (Math.acos(Math.max(-1, Math.min(1, (ta[0] * tb[0] + ta[1] * tb[1]) / ((Math.hypot(ta[0], ta[1]) * Math.hypot(tb[0], tb[1])) || 1)))) > (JOIN_MAX_TURN_DEG * Math.PI) / 180) return null;
  const chord = sub(b.b, a.a);
  let q: Segment;
  if (Math.abs(d) < 1e-9 * Math.hypot(ta[0], ta[1]) * Math.hypot(tb[0], tb[1])) {
    q = lineSeg(a.a, b.b);
  } else {
    const s = cross(chord, tb) / d;
    const u = cross(ta, chord) / d;
    if (s <= 0 || u <= 0) return null;
    q = curveSeg(a.a, quantize([a.a[0] + ta[0] * s, a.a[1] + ta[1] * s]), b.b);
  }
  return deviation([a, b], q, sampleStep(tol)) <= tol ? q : null;
}

/** A curva cabe a até `tol` da corda: vira reta. */
function flatten(s: Segment, tol: number): Segment {
  if (s.line) return s;
  const chord = lineSeg(s.a, s.b);
  return deviation([s], chord, sampleStep(tol)) <= tol ? chord : s;
}

// ---------- Reconhecimento (Straighten) ----------

function polygonBox(segs: readonly Segment[]): Box {
  const pts = segs.flatMap((s) => [s.a, s.b]);
  return { minX: Math.min(...pts.map((p) => p[0])), minY: Math.min(...pts.map((p) => p[1])), maxX: Math.max(...pts.map((p) => p[0])), maxY: Math.max(...pts.map((p) => p[1])) };
}

function curveBox(segs: readonly Segment[]): Box {
  const boxes = segs.map(segmentBounds);
  return { minX: Math.min(...boxes.map((b) => b.minX)), minY: Math.min(...boxes.map((b) => b.minY)), maxX: Math.max(...boxes.map((b) => b.maxX)), maxY: Math.max(...boxes.map((b) => b.maxY)) };
}

/** O oval do original na caixa: `ovalShape` com os quatro pontos diagonais no meio dos controles vizinhos, em meio twip. */
function recognizedOval(box: Box): Segment[] {
  const segs = ovalShape({ left: box.minX, top: box.minY, right: box.maxX, bottom: box.maxY }, null, null).edges.map((e) => e.seg);
  return smoothOvalVertices(segs);
}

/** O vértice entre duas curvas de junção lisa vai para o meio dos dois controles vizinhos (ciclo). */
function smoothOvalVertices(segs: readonly Segment[]): Segment[] {
  const n = segs.length;
  const moved = segs.map((_, i) => quantizeHalfTwip(mid(segs[(i + n - 1) % n]!.c, segs[i]!.c)));
  return segs.map((s, i) => curveSeg(moved[i]!, s.c, moved[(i + 1) % n]!));
}

const signedArea = (segs: readonly Segment[], closeGap: boolean): number => {
  const last = segs[segs.length - 1]!;
  const first = segs[0]!;
  return segs.reduce((sum, s) => sum + areaTerm(s), 0) + (closeGap && !samePoint(last.b, first.a) ? areaTerm(lineSeg(last.b, first.a)) : 0);
};

/** `segs` (em qualquer sentido) levada ao mesmo sentido de giro de `like`: o lado esquerdo e o direito da cadeia continuam os mesmos. */
function sameTurn(segs: readonly Segment[], like: readonly Segment[], open: boolean): Segment[] {
  const flip = signedArea(segs, false) * signedArea(like, open) < 0;
  return flip ? [...segs].reverse().map(reverse) : [...segs];
}

/**
 * O Straighten reconhece a cadeia inteira como forma (cadeia fechada ou aberta com as pontas a menos de PENCIL_CONNECT_PX de tela):
 * polígono de retas com POLYGON_MIN_SIDES lados ou mais → oval na caixa dos vértices (círculo se quase redondo); curvas → retângulo ou oval
 * do Pencil (`recognizeShape`). null = não é forma.
 */
function recognizeChain(segs: readonly Segment[], closed: boolean, pixel: number): Segment[] | null {
  const first = segs[0]!;
  const last = segs[segs.length - 1]!;
  const gap = Math.hypot(last.b[0] - first.a[0], last.b[1] - first.a[1]);
  if (!closed && !(gap < PENCIL_CONNECT_PX * pixel)) return null;
  const allLines = segs.every((s) => s.line);
  if (allLines) {
    if (segs.length < POLYGON_MIN_SIDES) return null;
    const box = polygonBox(segs);
    return sameTurn(recognizedOval(circleIfRound(box, POLYGON_CIRCLE_RATIO)), segs, !closed);
  }
  const step = 2 * pixel;
  const pts: Point[] = [first.a, ...segs.flatMap((s) => samples(s, step).slice(1))];
  const found = recognizeShape(pts, pixel);
  if (!found || found.kind === 'arc') return null;
  if (found.kind === 'rectangle') return sameTurn(recognizedSegments(found), segs, !closed);
  // Um oval de 8 quadráticas já feito tem a caixa exata nos extremos das curvas; o traço à mão, a caixa que o Pencil reconhece (o círculo à mão de
  //  sai 130,2 × 130,3 no original, a caixa das curvas dá 128,7 × 132).
  const already = closed && segs.length === OVAL_EDGES;
  const box: Box = already ? curveBox(segs) : { minX: found.rect.left, minY: found.rect.top, maxX: found.rect.right, maxY: found.rect.bottom };
  const w = box.maxX - box.minX;
  const h = box.maxY - box.minY;
  const ratio = Math.max(w, h) / Math.max(Math.min(w, h), 1e-9);
  // Quase redondo vira círculo de diâmetro (w + h) / 2 com o mesmo centro: o oval à mão (razão até POLYGON_CIRCLE_RATIO) e um oval de 8
  // quadráticas já feito (razão até OVAL_CIRCLE_RATIO e folga de pelo menos OVAL_CIRCLE_MIN_DIFF_PX: o hexágono do original é oval no 1º clique e
  // círculo no 2º; o oval de 130,2 × 130,3 não muda mais).
  const circle = already ? ratio <= OVAL_CIRCLE_RATIO && Math.abs(w - h) >= OVAL_CIRCLE_MIN_DIFF_PX * pixel : ratio <= POLYGON_CIRCLE_RATIO;
  return sameTurn(recognizedOval(circle ? circleIfRound(box, Infinity) : box), segs, !closed);
}

/** A caixa com razão até `ratio` vira o quadrado de lado (w + h) / 2 com o mesmo centro (pentágono 85,6 × 81,4 → 83,5). */
function circleIfRound(box: Box, ratio: number): Box {
  const w = box.maxX - box.minX;
  const h = box.maxY - box.minY;
  if (Math.max(w, h) / Math.max(Math.min(w, h), 1e-9) > ratio) return box;
  const d = (w + h) / 2;
  const cx = (box.minX + box.maxX) / 2;
  const cy = (box.minY + box.maxY) / 2;
  return { minX: cx - d / 2, minY: cy - d / 2, maxX: cx + d / 2, maxY: cy + d / 2 };
}

// ---------- Ajuste de uma cadeia ----------

/** As arestas ligadas por vértices lisos, em ordem; `cyclic` = dá a volta inteira (o oval). */
interface Run {
  start: number;
  length: number;
  cyclic: boolean;
}

function runsOf(segs: readonly Segment[], closed: boolean, eligible: (s: Segment) => boolean): Run[] {
  const n = segs.length;
  const prevOf = (i: number) => (i === 0 ? (closed ? n - 1 : -1) : i - 1);
  /** Há ligação entre a aresta i − 1 e a i (o vértice é liso e as duas entram no ajuste). */
  const linked = (i: number): boolean => {
    const p = prevOf(i);
    return p >= 0 && eligible(segs[p]!) && eligible(segs[i]!) && turnDeg(segs[p]!, segs[i]!) <= SMOOTH_CORNER_DEG;
  };
  const links = segs.map((_, i) => linked(i));
  if (closed && links.every(Boolean)) return [{ start: 0, length: n, cyclic: true }];
  const runs: Run[] = [];
  // Começa na primeira aresta sem ligação para trás (numa cadeia fechada, a rotação deixa o começo de uma corrida no começo da lista).
  let first = links.findIndex((l) => !l);
  if (first < 0) first = 0;
  let i = 0;
  while (i < n) {
    const idx = (first + i) % n;
    if (!eligible(segs[idx]!)) {
      i++;
      continue;
    }
    let len = 1;
    while (i + len < n && links[(first + i + len) % n]) len++;
    runs.push({ start: idx, length: len, cyclic: false });
    i += len;
  }
  return runs;
}

interface Tolerances {
  join: { readonly min: number; readonly k: number; readonly cap: number };
  /** Curva que cabe a até isto da corda vira reta (px de tela). */
  flat: number;
}

const joinTolerance = (t: Tolerances, a: Segment, b: Segment, pixel: number): number => pixel * Math.min(t.join.cap, Math.max(t.join.min, t.join.k * (segmentLength(a) + segmentLength(b)) ** 3));

/**
 * O Smooth numa corrida: reta que encosta numa junção lisa vira quadrática com o controle no meio dela; duas curvas seguidas se juntam
 * (progressivo, cada aresta em no máximo uma junção); o vértice liso que sobrou vai para o meio dos dois controles vizinhos.
 */
function smoothRun(segs: readonly Segment[], tol: Tolerances, pixel: number, cyclic: boolean, joins: boolean): Segment[] {
  const n = segs.length;
  const originalCurve = segs.map((s) => !s.line);
  const solo = n === 1;
  const work = segs.map((s) => (s.line && !solo ? curveSeg(s.a, quantize(mid(s.a, s.b)), s.b) : s));
  const joined: (Segment | null)[] = work.map(() => null);
  const inJoin = work.map(() => false);
  for (let k = 0; k + 1 < n; ) {
    if (joins && originalCurve[k] && originalCurve[k + 1]) {
      const q = joinPair(work[k]!, work[k + 1]!, joinTolerance(tol, work[k]!, work[k + 1]!, pixel));
      if (q) {
        joined[k] = q;
        inJoin[k] = inJoin[k + 1] = true;
        k += 2;
        continue;
      }
    }
    k++;
  }
  const out = work.map((s) => ({ ...s }));
  // Vértices lisos entre duas arestas fora de junções.
  for (let k = 1; k < n; k++) {
    if (inJoin[k - 1] || inJoin[k]) continue;
    const v = quantizeHalfTwip(mid(work[k - 1]!.c, work[k]!.c));
    out[k - 1] = { ...out[k - 1]!, b: v };
    out[k] = { ...out[k]!, a: v };
  }
  // A emenda de uma corrida que dá a volta (o oval) também é um vértice liso.
  if (cyclic && n > 1 && !inJoin[n - 1] && !inJoin[0]) {
    const v = quantizeHalfTwip(mid(work[n - 1]!.c, work[0]!.c));
    out[n - 1] = { ...out[n - 1]!, b: v };
    out[0] = { ...out[0]!, a: v };
  }
  const result: Segment[] = [];
  for (let k = 0; k < n; k++) {
    if (joined[k]) {
      result.push(flatten(joined[k]!, tol.flat * pixel));
      k++;
      continue;
    }
    const s = out[k]!;
    result.push(originalCurve[k] ? flatten(s, tol.flat * pixel) : s);
  }
  return result;
}

/** O Straighten (sem forma) numa corrida de curvas: uma reta se tudo cabe na corda; senão junção de pares e curva quase reta vira reta. */
function straightenRun(segs: readonly Segment[], tol: Tolerances, pixel: number): Segment[] {
  const whole = lineSeg(segs[0]!.a, segs[segs.length - 1]!.b);
  if (deviation(segs, whole, PENCIL_LINE_PX * pixel * 0.1) <= PENCIL_LINE_PX * pixel) return [whole];
  const out: Segment[] = [];
  for (let k = 0; k < segs.length; ) {
    if (k + 1 < segs.length) {
      const q = joinPair(segs[k]!, segs[k + 1]!, joinTolerance(tol, segs[k]!, segs[k + 1]!, pixel));
      if (q) {
        out.push(flatten(q, tol.flat * pixel));
        k += 2;
        continue;
      }
    }
    out.push(flatten(segs[k]!, tol.flat * pixel));
    k++;
  }
  return out;
}

/** O ajuste de uma cadeia: as arestas novas no sentido dela, ou null quando a geometria seria a mesma. */
function adjustChain(chain: Chain, mode: AdjustMode, pixel: number): Segment[] | null {
  const segs = chain.edges.map((e) => e.seg);
  if (mode === 'straighten') {
    const shape = recognizeChain(segs, chain.closed, pixel);
    if (shape) return sameSegs(shape, segs) ? null : shape;
  }
  const smooth = mode === 'smooth';
  const tol: Tolerances = smooth ? { join: SMOOTH_JOIN, flat: SMOOTH_FLAT_PX } : { join: STRAIGHTEN_JOIN, flat: STRAIGHTEN_FLAT_PX };
  const runs = runsOf(segs, chain.closed, smooth ? () => true : (s) => !s.line);
  // O oval de 8 quadráticas (o do original e o da API) só tem os vértices diagonais acertados: uma junção de pares o achataria.
  const ovalLike = chain.closed && segs.length === OVAL_EDGES && segs.every((s) => !s.line);
  const out: Segment[] = [...segs];
  const replaced = new Map<number, Segment[]>();
  for (const run of runs) {
    const indexes = Array.from({ length: run.length }, (_, k) => (run.start + k) % segs.length);
    const part = indexes.map((i) => segs[i]!);
    const next = smooth ? smoothRun(part, tol, pixel, run.cyclic, !ovalLike) : straightenRun(part, tol, pixel);
    replaced.set(indexes[0]!, next);
    indexes.slice(1).forEach((i) => replaced.set(i, []));
  }
  const rebuilt: Segment[] = [];
  for (let i = 0; i < out.length; i++) rebuilt.push(...(replaced.get(i) ?? [out[i]!]));
  return sameSegs(rebuilt, segs) ? null : rebuilt;
}

// ---------- Escrita ----------

/**
 * Um clique de Smooth ou Straighten nas arestas alcançadas por `parts` (traço selecionado ou lado de preenchimento selecionado).
 * `pixel` = tamanho de 1 pixel de tela no desenho (1 / zoom); `keep` = o da seleção levantada (repintar). null = nada mudou
 * (a geometria seria a mesma). Não muda o recebido.
 */
export function adjustShape(shape: Shape, parts: SelectionParts, mode: AdjustMode, pixel: number, keep?: ReadonlySet<number>): AdjustedShape | null {
  const chains = buildChains(shape, parts);
  const changes = new Map<Chain, Segment[]>();
  for (const chain of chains) {
    const next = adjustChain(chain, mode, pixel);
    if (next) changes.set(chain, next);
  }
  if (changes.size === 0) return null;

  // A forma de antes da limpeza: as arestas que não mudaram são as mesmas (com o trecho cúbico); as novas ficam onde a primeira da cadeia estava.
  const dropped = new Set<number>();
  const firstOf = new Map<number, Chain>();
  for (const chain of changes.keys()) {
    chain.edges.forEach((e) => dropped.add(e.index));
    firstOf.set(Math.min(...chain.edges.map((e) => e.index)), chain);
  }
  const edges: Edge[] = [];
  const movedIdx = new Set<number>();
  /** Para cada aresta de `edges`: as partes selecionadas dela e se estava no `keep` de entrada. */
  const flags: { stroke: boolean; left: boolean; right: boolean; keep: boolean }[] = [];
  shape.edges.forEach((e, i) => {
    const chain = firstOf.get(i);
    if (chain) {
      for (const seg of changes.get(chain)!) {
        const old = chain.edges.find((x) => sameSeg(x.seg, seg) && samePoint(x.seg.a, seg.a));
        if (old) {
          edges.push(shape.edges[old.index]!);
          flags.push({ ...oriented(shape.edges[old.index]!, parts, old.index, false).sel, keep: !!keep?.has(old.index) });
          continue;
        }
        movedIdx.add(edges.length);
        edges.push({ seg, left: chain.left, right: chain.right, stroke: chain.stroke });
        flags.push({ ...chain.sel, keep: false });
      }
    }
    if (dropped.has(i)) return;
    edges.push(e);
    flags.push({ stroke: parts.strokes.has(i), left: parts.fills.has(`${i}L`), right: parts.fills.has(`${i}R`), keep: !!keep?.has(i) });
  });

  const t = settleReshapeTracked({ edges }, movedIdx);
  const fills = new Set<string>();
  const strokes = new Set<number>();
  const kept = new Set<number>();
  t.shape.edges.forEach((e, k) => {
    const f = flags[t.origin[k]!]!;
    if (f.stroke && e.stroke) strokes.add(k);
    if (f.left && e.left) fills.add(`${k}L`);
    if (f.right && e.right) fills.add(`${k}R`);
    if (f.keep && t.keep.has(k)) kept.add(k);
  });
  return { shape: t.shape, parts: { fills, strokes }, ...(kept.size ? { keep: kept } : {}) };
}

/** A escala linear de uma matriz (raiz do módulo do determinante); 1 sem matriz. */
function matrixScale(m: { a: number; b: number; c: number; d: number } | undefined): number {
  return m ? Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || 1 : 1;
}

/**
 * O clique numa seleção de quadro. null = nada a ajustar (sem parte solta e sem Drawing Object: botão desabilitado,
 * `selectionHasShape` false). Senão sempre um FrameEdit, também quando nada muda (o mesmo `content` e a mesma `selection`, objetos
 * iguais): quem chama grava o passo assim mesmo.
 */
export function adjustFrameSelection(content: FrameContent, sel: FrameSelection, mode: AdjustMode, pixel: number): FrameEdit | null {
  return adjustFrameSelectionWith(content, sel, (s, p, k) => adjustShape(s, p, mode, pixel, k));
}

/**
 * O ajuste de uma forma pelas partes selecionadas (adjustShape com modo e pixel, ou o das janelas Advanced). null = nada mudou.
 * `scale` = a escala da matriz do Drawing Object que contém a forma (1 numa forma solta): só as janelas Advanced a usam (o limite do Advanced
 * Straighten vale em unidades do conteúdo vezes a escala); o ajuste dos botões ignora.
 */
export type ShapeAdjuster = (shape: Shape, parts: SelectionParts, keep?: ReadonlySet<number>, scale?: number) => AdjustedShape | null;

/**
 * A seleção pronta para um comando de forma: movida, transformada ou colada (selectionChanged), fundida no lugar (mergeTracked(rest, floatingAtOffset))
 * e levantada de novo com as partes que ela tinha; parada, a própria. É o primeiro passo de adjustFrameSelectionWith, que o chama.
 */
export function settleLifted(s: LiftedSelection): LiftedSelection {
  if (!selectionChanged(s)) return s;
  const t = mergeTracked(s.rest, floatingAtOffset(s));
  return lift(t.shape, { fills: t.fills, strokes: t.strokes }, t.keep);
}

/**
 * O ajuste numa seleção de quadro, qualquer que seja o ajuste (adjustFrameSelection e as janelas Advanced): seleção movida
 * fundida no lugar antes; parte solta pelo `original` levantado; Drawing Object inteiro com selectAll; grupo intacto; `box` descartada
 * quando algo muda; FrameEdit com os mesmos objetos quando nada muda; null sem parte solta e sem Drawing Object.
 */
export function adjustFrameSelectionWith(content: FrameContent, sel: FrameSelection, adjust: ShapeAdjuster): FrameEdit | null {
  const picked = sel.groups.filter((i) => {
    const e = content.elements[i];
    return !!e && isDrawingObject(e);
  });
  const parts = hasShapeParts(sel);
  if (!parts && picked.length === 0) return null;

  let shape = content.shape;
  let lifted = sel.lifted;
  let changed = false;
  if (parts) {
    // A seleção movida ou transformada funde onde está e continua selecionada (no original a movida já está fundida); parada, o `original`.
    const base = settleLifted(sel.lifted);
    const r = adjust(base.original, base.parts, base.keep);
    if (r) {
      lifted = lift(r.shape, r.parts, r.keep);
      shape = commitSelection(lifted);
      changed = true;
    } else if (base !== sel.lifted) {
      lifted = base;
      shape = commitSelection(base);
      changed = true;
    }
  }

  let objectChanged = false;
  const elements = content.elements.map((e, i): FrameElement => {
    if (!picked.includes(i)) return e;
    const r = adjust(e.shape, selectAll(e.shape).parts, undefined, matrixScale(e.matrix));
    if (!r) return e;
    objectChanged = true;
    return { ...e, shape: cleanupShape(r.shape, r.keep) };
  });
  if (!changed && !objectChanged) return { content, selection: sel };
  const { box: _box, ...rest } = sel;
  return {
    content: { shape, elements: objectChanged ? elements : content.elements },
    selection: { ...rest, lifted, groups: sel.groups },
  };
}
