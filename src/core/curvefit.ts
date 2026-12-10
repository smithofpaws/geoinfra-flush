// Ajuste de quadráticas a um caminho denso, com erro limitado: o caminho do mouse (e o contorno de uma pincelada) vira uma sequência de
// quadráticas com tangente contínua nas emendas, cada uma a até `tol` dos pontos que ela cobre. É o que o Smoothing do Brush regula: com
// tolerância grande cada quadrática cobre um quarto de volta e a S do original tem ~29 arestas; com tolerância pequena sobra uma por amostra
// (419 / 133 / 29 / 14 / 12 arestas com Smoothing 0 / 25 / 50 / 75 / 100). Puro e sem estado.

import { curveSeg, lineSeg, quantize, type Point, type Segment } from './geometry';

const sub = (p: Point, q: Point): Point => [p[0] - q[0], p[1] - q[1]];
const len = (v: Point) => Math.hypot(v[0], v[1]);
const unit = (v: Point): Point => {
  const l = len(v) || 1;
  return [v[0] / l, v[1] / l];
};
const cross = (u: Point, v: Point) => u[0] * v[1] - u[1] * v[0];

/** Distância de p até o segmento a–b (sem alocar: é o laço de dentro do ajuste). */
function distanceToLine(a: Point, b: Point, p: Point): number {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const dd = dx * dx + dy * dy;
  const t = dd === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / dd));
  return Math.hypot(p[0] - (a[0] + dx * t), p[1] - (a[1] + dy * t));
}

/** Os pontos de uma quadrática em passos de t (as pontas entram). */
function sampleQuad(a: Point, c: Point, b: Point, steps: number): Point[] {
  return Array.from({ length: steps + 1 }, (_, k): Point => {
    const t = k / steps;
    const u = 1 - t;
    return [u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]];
  });
}

/** O controle que faz a quadrática sair de `a` em `ta` e chegar em `b` em `tb`; null quando as tangentes não se encontram à frente de a e atrás de b. */
function controlFor(a: Point, ta: Point, b: Point, tb: Point): Point | null {
  const d = sub(b, a);
  const det = cross(ta, tb);
  if (Math.abs(det) < 1e-3) return null;
  const s = cross(d, tb) / det;
  const u = cross(ta, d) / det;
  // Uma ponta de controle muito longe daria uma quadrática pontuda: o ajuste não é bom nesse caso.
  if (s <= 1e-6 || u <= 1e-6 || s + u > 4 * len(d)) return null;
  return [a[0] + ta[0] * s, a[1] + ta[1] * s];
}

/** O trecho a–b com tangentes ta e tb cobre os pontos `inner` (entre eles) a até `tol`? Devolve a quadrática, ou a reta, ou null. */
function fitSpan(a: Point, ta: Point, b: Point, tb: Point, inner: readonly Point[], maxTol: number): Segment | null {
  const chord = len(sub(b, a));
  if (chord < 1e-9) return null;
  // O erro de um trecho é uma fração do raio da curva dele: a meia-volta de uma ponta pequena sai em várias quadráticas certinhas, e só as
  // curvas suaves (a S do caminho) gastam a tolerância toda. O raio vem da corda e do giro entre as tangentes das pontas.
  const turn = Math.acos(Math.max(-1, Math.min(1, ta[0] * tb[0] + ta[1] * tb[1])));
  const tol = turn > 1e-3 ? Math.min(maxTol, (RADIUS_FRACTION * chord) / (2 * Math.sin(turn / 2))) : maxTol;
  if (inner.every((p) => distanceToLine(a, b, p) <= tol)) return lineSeg(quantize(a), quantize(b));
  const c = controlFor(a, ta, b, tb);
  if (!c) return null;
  // Amostras a cada ~1,5 px da curva e um ponto sim, outro não do caminho (eles ficam a ~0,5 px): o erro de uma curva suave não muda entre elas.
  const curve = sampleQuad(a, c, b, Math.max(6, Math.ceil(chord / 1.5)));
  for (let m = 0; m < inner.length; m += 2) {
    let best = Infinity;
    for (let k = 1; k < curve.length; k++) best = Math.min(best, distanceToLine(curve[k - 1]!, curve[k]!, inner[m]!));
    if (best > tol) return null;
  }
  // E a curva não passa do caminho: uma quadrática de tangentes quase paralelas se estufa para fora sem nenhum ponto no meio para acusar.
  const path = [a, ...inner, b];
  for (const q of curve) {
    let best = Infinity;
    for (let k = 1; k < path.length; k++) best = Math.min(best, distanceToLine(path[k - 1]!, path[k]!, q));
    if (best > tol) return null;
  }
  return curveSeg(quantize(a), quantize(c), quantize(b));
}

/** Que fração do raio da curva de um trecho o erro dele pode chegar (a quadrática de um quarto de volta erra 6% do raio; de oitavo, 0,4%). */
const RADIUS_FRACTION = 0.08;

/** Até quanto, em px, um trecho de pontos pode se afastar da própria corda e ainda ser uma reta (as bordas retas de uma pincelada). */
const STRAIGHT_TOLERANCE = 0.08;
/** O comprimento mínimo de um trecho reto que fica reta em vez de entrar numa quadrática, em px (as bordas de uma pincelada reta; um arco de raio 30 já se afasta mais que a tolerância em 6 px). */
const MIN_STRAIGHT_RUN = 20;

/** Os pontos de `i` a `j` ficam todos a até STRAIGHT_TOLERANCE da corda de `i` a `j`? */
function straightBetween(pts: readonly Point[], i: number, j: number): boolean {
  for (let k = i + 1; k < j; k++) if (distanceToLine(pts[i]!, pts[j]!, pts[k]!) > STRAIGHT_TOLERANCE) return false;
  return true;
}

/**
 * Os trechos retos do caminho: [primeiro, último] de cada corrida de pontos a até STRAIGHT_TOLERANCE da corda e de comprimento ≥
 * MIN_STRAIGHT_RUN. O fim de cada corrida se acha dobrando o passo e afinando entre o último que coube e o primeiro que não (uma pincelada
 * reta de 2.000 px tem 4.000 pontos de cada lado: percorrer um a um seria quadrático).
 */
function straightRuns(pts: readonly Point[]): [number, number][] {
  const out: [number, number][] = [];
  const n = pts.length;
  let i = 0;
  while (i < n - 1) {
    let good = i + 1;
    let bad = -1;
    for (let step = 2; good < n - 1; step *= 2) {
      const j = Math.min(n - 1, good + step);
      if (!straightBetween(pts, i, j)) {
        bad = j;
        break;
      }
      good = j;
    }
    if (bad > 0) {
      let [lo, hi] = [good, bad];
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (straightBetween(pts, i, mid)) lo = mid;
        else hi = mid;
      }
      good = lo;
    }
    if (len(sub(pts[good]!, pts[i]!)) >= MIN_STRAIGHT_RUN) {
      out.push([i, good]);
      i = good;
    } else i++;
  }
  return out;
}

/**
 * Quadráticas por um caminho aberto de pontos próximos (cerca de 1 px entre eles): os trechos retos compridos ficam retas e, em cada um dos
 * outros, a partir de cada ponta de trecho, a quadrática mais longa que ainda cobre os pontos a até `tol`, com a tangente de cada emenda
 * estimada nos próprios pontos (a mesma dos dois lados; ao lado de uma reta, a dela). Cada ponta do caminho usa a tangente de um lado só, ou a
 * de `ends` quando dada (uma volta fechada precisa de emenda lisa). Pontos repetidos saem; com um ponto só não há trecho.
 */
export function fitQuadratics(points: readonly Point[], tol: number, window = 2, ends?: readonly [Point | undefined, Point | undefined]): Segment[] {
  const pts = points.filter((p, i, all) => i === 0 || len(sub(p, all[i - 1]!)) > 1e-9);
  const n = pts.length;
  if (n < 2) return [];
  const runs = straightRuns(pts);
  if (runs.length) {
    const out: Segment[] = [];
    let from = 0;
    let before = ends?.[0];
    runs.forEach(([a, b], k) => {
      const direction = unit(sub(pts[b]!, pts[a]!));
      if (a > from) out.push(...fitCurved(pts.slice(from, a + 1), tol, window, [before, direction]));
      out.push(lineSeg(quantize(pts[a]!), quantize(pts[b]!)));
      [from, before] = [b, direction];
      if (k === runs.length - 1 && b < n - 1) out.push(...fitCurved(pts.slice(b), tol, window, [direction, ends?.[1]]));
    });
    return out;
  }
  return fitCurved(pts, tol, window, ends);
}

/** O trecho curvo de `fitQuadratics`: quadráticas de erro limitado do primeiro ao último ponto. */
function fitCurved(pts: readonly Point[], tol: number, window: number, ends?: readonly [Point | undefined, Point | undefined]): Segment[] {
  const n = pts.length;
  if (n < 2) return [];
  const tangent = (i: number): Point =>
    i === 0 && ends?.[0] ? ends[0] : i === n - 1 && ends?.[1] ? ends[1] : unit(sub(pts[Math.min(n - 1, i + window)]!, pts[Math.max(0, i - window)]!));
  const out: Segment[] = [];
  let i = 0;
  while (i < n - 1) {
    const try_ = (j: number) => fitSpan(pts[i]!, tangent(i), pts[j]!, tangent(j), pts.slice(i + 1, j), tol);
    // Cresce o trecho enquanto couber (de 1 em 1 no começo, depois em saltos), e depois afina entre o último que coube e o primeiro que não.
    let good = i + 1;
    let found: Segment | null = try_(good) ?? lineSeg(quantize(pts[i]!), quantize(pts[good]!));
    let step = 1;
    let bad = -1;
    for (let j = i + 2; j < n; j += step) {
      const fit = try_(j);
      if (!fit) {
        bad = j;
        break;
      }
      [good, found] = [j, fit];
      step = Math.max(1, Math.floor((j - i) / 3));
    }
    if (bad < 0 && good < n - 1) {
      const fit = try_(n - 1);
      if (fit) [good, found] = [n - 1, fit];
      else bad = n - 1;
    }
    // Entre o último trecho que coube e o primeiro que não, a busca é por metades.
    if (bad > 0) {
      let [lo, hi] = [good, bad];
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        const fit = try_(mid);
        if (fit) [lo, found] = [mid, fit];
        else hi = mid;
      }
      good = lo;
    }
    out.push(found!);
    i = good;
  }
  return out;
}

/** Giro do laço em `i`, comparando a direção de `window` pontos antes com a de `window` pontos depois. */
function turnAt(pts: readonly Point[], i: number, window: number): number {
  const n = pts.length;
  const at = (k: number) => pts[((k % n) + n) % n]!;
  const [u, w] = [sub(at(i), at(i - window)), sub(at(i + window), at(i))];
  return Math.abs(Math.atan2(cross(u, w), u[0] * w[0] + u[1] * w[1]));
}

/**
 * Quadráticas por um laço fechado de pontos próximos: os cantos (giro acima de `cornerTurn`, medido com `window` pontos de cada lado) ficam
 * vértices e cada trecho entre eles é ajustado por `fitQuadratics`; sem cantos o laço é ajustado de uma volta só, com a tangente contínua
 * também na emenda do começo. O laço volta fechado, com a mesma orientação.
 */
export function fitClosedQuadratics(points: readonly Point[], tol: number, window = 4, cornerTurn = Math.PI / 6): Segment[] {
  const pts = points.filter((p, i, all) => i === 0 || len(sub(p, all[i - 1]!)) > 1e-9);
  if (len(sub(pts[0]!, pts.at(-1)!)) < 1e-9) pts.pop();
  const n = pts.length;
  if (n < 3) return [];
  const turns = pts.map((_, i) => turnAt(pts, i, window));
  // Um canto é o ponto de maior giro da vizinhança que passa do limite (a quina de uma polilinha densa espalha o giro em alguns pontos).
  const corners = pts.flatMap((_, i) => {
    if (turns[i]! <= cornerTurn) return [];
    for (let d = -window; d <= window; d++) if (d !== 0 && turns[((i + d) % n + n) % n]! > turns[i]!) return [];
    return [i];
  });
  if (!corners.length) {
    // Sem cantos: a volta toda é um trecho de um ponto até ele mesmo, a partir do ponto de maior giro, com a mesma tangente nas duas pontas.
    const start = turns.indexOf(turns.reduce((m, v) => Math.max(m, v), 0));
    const chain = [...pts.slice(start), ...pts.slice(0, start), pts[start]!];
    const wrap = (k: number) => ((k % n) + n) % n;
    const t = unit(sub(pts[wrap(start + window)]!, pts[wrap(start - window)]!));
    return fitQuadratics(chain, tol, window, [t, t]);
  }
  const out: Segment[] = [];
  for (let k = 0; k < corners.length; k++) {
    const [from, to] = [corners[k]!, corners[(k + 1) % corners.length]!];
    const chain: Point[] = [];
    for (let i = from; ; i = (i + 1) % n) {
      chain.push(pts[i]!);
      if (i === to && chain.length > 1) break;
    }
    out.push(...fitQuadratics(chain, tol, window));
  }
  return out;
}
