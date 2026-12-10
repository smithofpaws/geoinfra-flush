// Ferramentas de traço à mão: o caminho do mouse vira arestas. O Pencil (reconhecimento de formas, Straighten, Smooth e
// Smoothing) mora em pencil.ts; aqui ficam o que o Ink, o Brush e a Eraser usam: simplificação (Douglas-Peucker), reamostragem,
// média e quadráticas pelos pontos, e o Brush.

import { curveSeg, distanceToSegment, lineSeg, quantize, splitAt, type Point, type Segment } from './geometry';
import { paintBucket } from './paint';
import { unionOfLoops } from './planar';
import { directedSeg, insideLoop, loopArea, ovalShape, shapeFaces, sideSamples, type Fill, type Shape } from './shape';

export type PencilMode = 'straighten' | 'smooth' | 'ink';

/** Douglas-Peucker: remove pontos que se afastam menos que `tol` da reta entre os que ficam. */
export function simplifyPath(points: Point[], tol: number): Point[] {
  if (points.length <= 2) return points;
  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = keep[points.length - 1] = true;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop()!;
    const [a, b] = [points[i]!, points[j]!];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let worst = -1;
    let worstDist = tol;
    for (let k = i + 1; k < j; k++) {
      const p = points[k]!;
      const d = len === 0 ? Math.hypot(p[0] - a[0], p[1] - a[1]) : Math.abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])) / len;
      if (d > worstDist) [worst, worstDist] = [k, d];
    }
    if (worst < 0) continue;
    keep[worst] = true;
    stack.push([i, worst], [worst, j]);
  }
  return points.filter((_, k) => keep[k]);
}

/** Pontos a cada `step` ao longo do caminho (as pontas ficam), para a média não depender da velocidade do mouse. */
export function resample(points: Point[], step: number): Point[] {
  const out: Point[] = [points[0]!];
  let carry = 0;
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1]!, points[i]!];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let at = step - carry;
    for (; at <= len; at += step) out.push([a[0] + ((b[0] - a[0]) * at) / len, a[1] + ((b[1] - a[1]) * at) / len]);
    carry = len - (at - step);
  }
  const last = points.at(-1)!;
  if (out.at(-1)![0] !== last[0] || out.at(-1)![1] !== last[1]) out.push(last);
  return out;
}

/** Média móvel do caminho (as pontas ficam), para o modo Smooth. */
export function averagePath(points: Point[], radius: number): Point[] {
  return points.map((p, i) => {
    if (i === 0 || i === points.length - 1) return p;
    const from = Math.max(0, i - radius);
    const to = Math.min(points.length - 1, i + radius);
    let x = 0;
    let y = 0;
    for (let k = from; k <= to; k++) [x, y] = [x + points[k]![0], y + points[k]![1]];
    return [x / (to - from + 1), y / (to - from + 1)];
  });
}

const mid = (p: Point, q: Point): Point => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];

/** Quadráticas pelos pontos: cada ponto interno vira controle, com as pontas nos pontos médios (o Ink e o Brush). */
export function curvesThrough(points: Point[]): Segment[] {
  const q = points.map(quantize);
  if (q.length === 2) return [lineSeg(q[0]!, q[1]!)];
  const segs: Segment[] = [];
  let from = q[0]!;
  for (let i = 1; i < q.length - 1; i++) {
    const to = i === q.length - 2 ? q[i + 1]! : quantize(mid(q[i]!, q[i + 1]!));
    // Controle alinhado com as pontas: o trecho é reto e fica como reta.
    const c = q[i]!;
    const cross = (c[0] - from[0]) * (to[1] - from[1]) - (c[1] - from[1]) * (to[0] - from[0]);
    segs.push(Math.abs(cross) < 1e-6 ? lineSeg(from, to) : curveSeg(from, c, to));
    from = to;
  }
  return segs;
}

/**
 * Nos cantos (onde o caminho vira mais de 20°), põe pontos a `d` antes e depois, para as curvas de
 * `curvesThrough` arredondarem só perto do canto, e não ao longo de metade dos trechos vizinhos.
 */
function limitCorners(points: Point[], d: number): Point[] {
  const out: Point[] = [points[0]!];
  for (let i = 1; i < points.length - 1; i++) {
    const [p, c, q] = [points[i - 1]!, points[i]!, points[i + 1]!];
    const u: Point = [c[0] - p[0], c[1] - p[1]];
    const w: Point = [q[0] - c[0], q[1] - c[1]];
    const turn = Math.abs(Math.atan2(u[0] * w[1] - u[1] * w[0], u[0] * w[0] + u[1] * w[1]));
    const lu = Math.hypot(u[0], u[1]);
    const lw = Math.hypot(w[0], w[1]);
    if (turn > Math.PI / 9 && lu > 2 * d) out.push([c[0] - (u[0] / lu) * d, c[1] - (u[1] / lu) * d]);
    out.push(c);
    if (turn > Math.PI / 9 && lw > 2 * d) out.push([c[0] + (w[0] / lw) * d, c[1] + (w[1] / lw) * d]);
  }
  out.push(points.at(-1)!);
  return out;
}

/**
 * Os 8 tamanhos do menu Brush Size: o item i (1 a 8) dá uma ponta de maior dimensão 2i pixels de tela (o diâmetro da redonda; as
 * outras formas cabem nessa medida), como o original deu em 2026-10-25 com todas as formas. A medida
 * de 2026-10-23 não se repetiu e a Eraser não mudou. O padrão do usuário é o segundo.
 */
export const BRUSH_SIZES = [2, 4, 6, 8, 10, 12, 14, 16] as const;

const circle = (p: Point, r: number) =>
  ovalShape({ left: p[0] - r, top: p[1] - r, right: p[0] + r, bottom: p[1] + r }, null, null).edges.map((e) => e.seg);

/**
 * Pincel redondo: a área varrida por um círculo de diâmetro `size` ao longo do caminho, com o
 * preenchimento atual. `pixel` como em `pencilShape` (o tamanho do pincel é medido na tela).
 *
 * Como no original, o contorno acompanha o caminho suavizado com uma curva de cada lado e fecha as pontas
 * com meia-volta de 4 quadráticas: uma pincelada reta tem 10 arestas.
 * Pinceladas que se cruzam ou se dobram viram uma região só pela união por enrolamento.
 */
export function brushShape(path: Point[], size: number, fill: Fill, pixel = 1): Shape | null {
  if (path.length === 0) return null;
  const r = (size * pixel) / 2;
  const smooth = simplifyPath(averagePath(resample(path, 2 * pixel), 2), pixel).filter((p, i, all) => i === 0 || Math.hypot(p[0] - all[i - 1]![0], p[1] - all[i - 1]![1]) > 0.05);
  if (smooth.length === 1) return unionOfLoops([circle(smooth[0]!, r)], fill);
  const centre = curvesThrough(limitCorners(smooth, Math.max(3 * r, 3 * pixel))).flatMap((s) => splitByTurn(s, 0));
  const shape = unionOfLoops([strokeOutline(centre, r)], fill);
  return shape.edges.length ? fillFoldHoles(shape, centre, r, fill) : null;
}

/**
 * Nas curvas mais fechadas que o raio, o lado de dentro do contorno se dobra e a união deixa um buraco
 * onde o pincel passou. Buraco com o centro a menos de um raio do caminho central é desses: é pintado.
 */
function fillFoldHoles(shape: Shape, centre: Segment[], r: number, fill: Fill): Shape {
  let out = shape;
  for (let pass = 0; pass < 50; pass++) {
    const fold = shapeFaces(out)
      .flatMap((f) => f.loops.slice(1))
      .map((loop) => {
        const segs = loop.map((es) => directedSeg(out, es));
        const c: Point = [segs.reduce((x, s) => x + s.a[0], 0) / segs.length, segs.reduce((y, s) => y + s.a[1], 0) / segs.length];
        return insideLoop(segs, c) ? c : sideSamples(segs[0]!).left;
      })
      .find((p) => centre.some((s) => distanceToSegment(s, p) < r * 0.98));
    const painted = fold && paintBucket(out, fold, fill);
    if (!painted || painted === out) return out;
    out = painted;
  }
  return out;
}

const sub = (p: Point, q: Point): Point => [p[0] - q[0], p[1] - q[1]];
const unit = (v: Point): Point => {
  const len = Math.hypot(v[0], v[1]) || 1;
  return [v[0] / len, v[1] / len];
};
/** Normal à esquerda na tela (y para baixo) da direção v. */
const leftNormal = (v: Point): Point => {
  const u = unit(v);
  return [u[1], -u[0]];
};

/** Divide a quadrática enquanto a tangente gira mais de 45° nela, para o deslocamento ficar fiel. */
function splitByTurn(s: Segment, depth: number): Segment[] {
  if (s.line || depth >= 4) return [s];
  const u = sub(s.c, s.a);
  const w = sub(s.b, s.c);
  const turn = Math.abs(Math.atan2(u[0] * w[1] - u[1] * w[0], u[0] * w[0] + u[1] * w[1]));
  if (turn <= Math.PI / 4) return [s];
  const [h, t] = splitAt(s, 0.5);
  return [...splitByTurn(h, depth + 1), ...splitByTurn(t, depth + 1)];
}

/** Quadrática deslocada de `r` para a esquerda (Tiller-Hanson: controle no cruzamento das tangentes deslocadas). */
function offsetSeg(s: Segment, r: number): Segment {
  const ta = s.line ? sub(s.b, s.a) : sub(s.c, s.a);
  const tb = s.line ? sub(s.b, s.a) : sub(s.b, s.c);
  const na = leftNormal(ta);
  const nb = leftNormal(tb);
  const a: Point = [s.a[0] + na[0] * r, s.a[1] + na[1] * r];
  const b: Point = [s.b[0] + nb[0] * r, s.b[1] + nb[1] * r];
  if (s.line) return lineSeg(quantize(a), quantize(b));
  const ua = unit(ta);
  const ub = unit(tb);
  const den = ua[0] * ub[1] - ua[1] * ub[0];
  if (Math.abs(den) < 1e-9) return lineSeg(quantize(a), quantize(b));
  const k = ((b[0] - a[0]) * ub[1] - (b[1] - a[1]) * ub[0]) / den;
  return curveSeg(quantize(a), [a[0] + ua[0] * k, a[1] + ua[1] * k], quantize(b));
}

/** Meia-volta em volta de `centre`, de `from` até o ponto oposto, com 4 quadráticas, girando para a direita na tela. */
function roundCap(centre: Point, from: Point, r: number): Segment[] {
  const start = Math.atan2(from[1] - centre[1], from[0] - centre[0]);
  const step = Math.PI / 4;
  const at = (angle: number, radius = r): Point => [centre[0] + Math.cos(angle) * radius, centre[1] + Math.sin(angle) * radius];
  const segs: Segment[] = [];
  let prev = from;
  for (let k = 1; k <= 4; k++) {
    const end = k === 4 ? quantize(at(start + Math.PI)) : quantize(at(start + k * step));
    segs.push(curveSeg(prev, at(start + (k - 0.5) * step, r / Math.cos(step / 2)), end));
    prev = end;
  }
  return segs;
}

/** Contorno fechado de um traço de raio r ao longo do caminho: lado esquerdo, ponta, lado direito, ponta. */
function strokeOutline(centre: Segment[], r: number): Segment[] {
  const left = centre.map((s) => offsetSeg(s, r));
  const right = centre.map((s) => offsetSeg({ ...s, a: s.b, b: s.a }, r)).reverse();
  // Junta as pontas vizinhas (vindas de arredondamentos diferentes) para o laço fechar exato.
  const chain = (segs: Segment[]) => segs.map((s, i) => (i === 0 ? s : { ...s, a: segs[i - 1]!.b }));
  const l = chain(left);
  const rt = chain(right);
  const endCap = roundCap(centre.at(-1)!.b, l.at(-1)!.b, r);
  endCap[3] = { ...endCap[3]!, b: rt[0]!.a };
  const startCap = roundCap(centre[0]!.a, rt.at(-1)!.b, r);
  startCap[3] = { ...startCap[3]!, b: l[0]!.a };
  const loop = [...l, ...endCap, ...rt, ...startCap];
  return loopArea(loop) > 0 ? loop : loop.reverse().map((s) => ({ ...s, a: s.b, b: s.a }));
}

/**
 * Shift na Eraser (e no Brush): o primeiro ponto que se afasta pelo menos `pixel` do início
 * decide o eixo (|dx| >= |dy| = horizontal) e ele não muda mais, mesmo que o mouse volte ou vire; antes
 * dele os pontos ficam no início, e depois cada ponto é projetado no eixo, na linha do ponto de partida
 * (como o original).
 */
export function lockToAxis(path: readonly Point[], pixel = 1): Point[] {
  const start = path[0];
  if (!start) return [];
  let horizontal: boolean | null = null;
  return path.map((p): Point => {
    if (horizontal === null) {
      const [dx, dy] = [p[0] - start[0], p[1] - start[1]];
      if (Math.hypot(dx, dy) < pixel) return start;
      horizontal = Math.abs(dx) >= Math.abs(dy);
    }
    return horizontal ? [p[0], start[1]] : [start[0], p[1]];
  });
}
