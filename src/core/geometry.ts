// Geometria das arestas. Como no original, toda aresta é uma Bézier quadrática (a, c, b); numa reta
// o controle fica no ponto médio. Coordenadas em pixels, arredondadas para twips (1/20 px).

import { spendWork } from './workBudget';

export type Point = readonly [number, number];

export interface Segment {
  a: Point;
  c: Point;
  b: Point;
  line: boolean;
}

export const TWIP = 1 / 20;

export function quantize(p: Point): Point {
  return [Math.round(p[0] / TWIP) / 20, Math.round(p[1] / TWIP) / 20];
}

/** Meio twip arredondado para baixo (a conta do oval do original e dos pontos de divisão da reaproximação de cúbicas). */
export const halfDownTwips = (twips: number): number => Math.ceil(twips - 0.5);

/** Grade de twips com meio twip para baixo (oval do original, pontos de divisão da reaproximação). */
export function quantizeHalfDown(p: Point): Point {
  return [halfDownTwips(p[0] * 20) / 20, halfDownTwips(p[1] * 20) / 20];
}

/** Grade de meio twip (1/40 px): cruzamentos do Lasso (108,5714 vira 108,575). */
export function quantizeHalfTwip(p: Point): Point {
  return [Math.round(p[0] * 40) / 40, Math.round(p[1] * 40) / 40];
}

export function samePoint(p: Point, q: Point, tol = 1e-9): boolean {
  return Math.abs(p[0] - q[0]) <= tol && Math.abs(p[1] - q[1]) <= tol;
}

export function lineSeg(a: Point, b: Point): Segment {
  return { a, c: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], b, line: true };
}

export function curveSeg(a: Point, c: Point, b: Point): Segment {
  return { a, c, b, line: false };
}

export function reverse(s: Segment): Segment {
  return { a: s.b, c: s.c, b: s.a, line: s.line };
}

export function pointAt(s: Segment, t: number): Point {
  const u = 1 - t;
  return [
    u * u * s.a[0] + 2 * u * t * s.c[0] + t * t * s.b[0],
    u * u * s.a[1] + 2 * u * t * s.c[1] + t * t * s.b[1],
  ];
}

export function tangentAt(s: Segment, t: number): Point {
  if (s.line) return [s.b[0] - s.a[0], s.b[1] - s.a[1]];
  return [
    2 * (1 - t) * (s.c[0] - s.a[0]) + 2 * t * (s.b[0] - s.c[0]),
    2 * (1 - t) * (s.c[1] - s.a[1]) + 2 * t * (s.b[1] - s.c[1]),
  ];
}

/**
 * Divide em t (de Casteljau). As duas metades compartilham exatamente o ponto `at`, se dado.
 * Como no original, só o ponto de junção vai para a grade de twips; os controles ficam exatos.
 */
export function splitAt(s: Segment, t: number, at?: Point): [Segment, Segment] {
  const m = at ?? pointAt(s, t);
  if (s.line) return [lineSeg(s.a, m), lineSeg(m, s.b)];
  const c1: Point = [s.a[0] + (s.c[0] - s.a[0]) * t, s.a[1] + (s.c[1] - s.a[1]) * t];
  const c2: Point = [s.c[0] + (s.b[0] - s.c[0]) * t, s.c[1] + (s.b[1] - s.c[1]) * t];
  return [curveSeg(s.a, c1, m), curveSeg(m, c2, s.b)];
}

/** Um pedaço de segmento e o intervalo [t0, t1] que ele ocupa no segmento original. */
export interface Piece {
  seg: Segment;
  t0: number;
  t1: number;
}

/** A curva que sai de um ponto e volta a ele: vai e volta pela mesma reta, sem área. Só conta com o controle a mais de dois twips (a ponta da dobra a mais de um). */
export const isSpike = (s: Segment): boolean => !s.line && samePoint(s.a, s.b) && Math.hypot(s.c[0] - s.a[0], s.c[1] - s.a[1]) > 2 * TWIP;

/**
 * Divide nos parâmetros dados (em qualquer ordem), usando os pontos dados para as junções. O corte no ponto em que o pedaço começa ou termina não faz outro pedaço, menos com
 * `spikes`: a curva que dobra passa duas vezes pelo mesmo ponto da grade, e o trecho entre as duas passagens é um pedaço (`isSpike`).
 */
export function splitMany(s: Segment, cuts: { t: number; point: Point }[], spikes = false): Piece[] {
  const sorted = [...cuts].sort((x, y) => x.t - y.t);
  const out: Piece[] = [];
  let rest = s;
  let consumed = 0;
  for (const cut of sorted) {
    const local = (cut.t - consumed) / (1 - consumed);
    if (local <= 1e-9 || local >= 1 - 1e-9) continue;
    const [atStart, atEnd] = [samePoint(cut.point, rest.a), samePoint(cut.point, rest.b)];
    if ((atStart || atEnd) && !spikes) continue;
    const [head, tail] = splitAt(rest, local, cut.point);
    if ((atStart && !isSpike(head)) || (atEnd && !isSpike(tail))) continue;
    out.push({ seg: head, t0: consumed, t1: cut.t });
    rest = tail;
    consumed = cut.t;
  }
  out.push({ seg: rest, t0: consumed, t1: 1 });
  return out;
}

export interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** Caixa que contém a curva (usa o polígono de controle, que sempre a envolve). */
export function hullBox(s: Segment): Box {
  return {
    minX: Math.min(s.a[0], s.c[0], s.b[0]),
    minY: Math.min(s.a[1], s.c[1], s.b[1]),
    maxX: Math.max(s.a[0], s.c[0], s.b[0]),
    maxY: Math.max(s.a[1], s.c[1], s.b[1]),
  };
}

/** Caixa exata da quadrática: as pontas e, se houver, o extremo de cada eixo dentro de (0, 1). */
export function segmentBounds(s: Segment): Box {
  const xs = [s.a[0], s.b[0]];
  const ys = [s.a[1], s.b[1]];
  if (!s.line) {
    for (const [axis, list] of [[0, xs], [1, ys]] as const) {
      const den = s.a[axis] - 2 * s.c[axis] + s.b[axis];
      const t = den === 0 ? -1 : (s.a[axis] - s.c[axis]) / den;
      if (t > 0 && t < 1) list.push(pointAt(s, t)[axis]);
    }
  }
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}

function boxesOverlap(p: Box, q: Box, tol = 1e-9): boolean {
  return p.minX <= q.maxX + tol && q.minX <= p.maxX + tol && p.minY <= q.maxY + tol && q.minY <= p.maxY + tol;
}

/** Raízes reais de a·t² + b·t + c = 0 dentro de [0, 1]. */
function quadraticRoots01(a: number, b: number, c: number): number[] {
  const eps = 1e-12;
  const roots: number[] = [];
  if (Math.abs(a) < eps) {
    if (Math.abs(b) > eps) roots.push(-c / b);
  } else {
    let d = b * b - 4 * a * c;
    // Tangência: o discriminante pode sair como um negativo minúsculo por arredondamento.
    if (d < 0 && d > -1e-9 * (b * b + Math.abs(4 * a * c))) d = 0;
    if (d >= 0) {
      const sq = Math.sqrt(d);
      // Forma numericamente estável.
      const q = -0.5 * (b + Math.sign(b || 1) * sq);
      roots.push(q / a);
      if (Math.abs(q) > eps) roots.push(c / q);
    }
  }
  return roots.filter((t) => t >= -1e-9 && t <= 1 + 1e-9).map((t) => Math.min(1, Math.max(0, t)));
}

export interface Hit {
  t1: number;
  t2: number;
  point: Point;
}

/** Pontos onde a curva cruza a reta infinita que passa por p0 com direção d, com o parâmetro u na reta. */
function curveVsLine(s: Segment, p0: Point, d: Point): { t: number; u: number }[] {
  // Distância com sinal até a reta: cross(d, B(t) - p0), um polinômio de grau 2 em t.
  const f = (p: Point) => d[0] * (p[1] - p0[1]) - d[1] * (p[0] - p0[0]);
  const fa = f(s.a);
  const fc = f(s.c);
  const fb = f(s.b);
  const ts = quadraticRoots01(fa - 2 * fc + fb, 2 * (fc - fa), fa);
  const dd = d[0] * d[0] + d[1] * d[1];
  return ts.map((t) => {
    const p = pointAt(s, t);
    return { t, u: ((p[0] - p0[0]) * d[0] + (p[1] - p0[1]) * d[1]) / dd };
  });
}

function lineVsLine(s1: Segment, s2: Segment): Hit[] {
  const r: Point = [s1.b[0] - s1.a[0], s1.b[1] - s1.a[1]];
  const q: Point = [s2.b[0] - s2.a[0], s2.b[1] - s2.a[1]];
  const den = r[0] * q[1] - r[1] * q[0];
  const w: Point = [s2.a[0] - s1.a[0], s2.a[1] - s1.a[1]];
  if (Math.abs(den) < 1e-12) return collinearOverlap(s1, s2, r, q, w);
  const t1 = (w[0] * q[1] - w[1] * q[0]) / den;
  const t2 = (w[0] * r[1] - w[1] * r[0]) / den;
  if (t1 < -1e-9 || t1 > 1 + 1e-9 || t2 < -1e-9 || t2 > 1 + 1e-9) return [];
  return [{ t1, t2, point: pointAt(s1, t1) }];
}

/**
 * Retas paralelas: se estiverem na mesma reta e se sobrepuserem (formas encostadas), as pontas de
 * cada uma que caem dentro da outra viram pontos de corte, para que o trecho comum fique idêntico.
 */
function collinearOverlap(s1: Segment, s2: Segment, r: Point, q: Point, w: Point): Hit[] {
  const rr = r[0] * r[0] + r[1] * r[1];
  const qq = q[0] * q[0] + q[1] * q[1];
  if (rr < 1e-18 || qq < 1e-18) return [];
  // Distância de s2.a à reta de s1.
  if (Math.abs(w[0] * r[1] - w[1] * r[0]) / Math.sqrt(rr) > 1e-6) return [];
  const on1 = (p: Point) => ((p[0] - s1.a[0]) * r[0] + (p[1] - s1.a[1]) * r[1]) / rr;
  const on2 = (p: Point) => ((p[0] - s2.a[0]) * q[0] + (p[1] - s2.a[1]) * q[1]) / qq;
  const inside = (t: number) => t > 1e-9 && t < 1 - 1e-9;
  const hits: Hit[] = [];
  for (const [p, t2] of [[s2.a, 0], [s2.b, 1]] as const) if (inside(on1(p))) hits.push({ t1: on1(p), t2, point: p });
  for (const [p, t1] of [[s1.a, 0], [s1.b, 1]] as const) if (inside(on2(p))) hits.push({ t1, t2: on2(p), point: p });
  return hits;
}

/**
 * A curva que dobra passa duas vezes perto de `p`: o parâmetro do ponto mais perto em cada ramo e o da volta entre eles (o máximo da distância). `null` numa reta ou quando a
 * distância tem um mínimo só, que é quase sempre. Os extremos são as raízes de (B(t) - p)·B'(t), uma cúbica: dois mínimos só com três raízes reais, o que o valor dela nos
 * dois pontos críticos decide antes de qualquer bisseção. O mínimo que cai fora de [0, 1] vale na ponta.
 */
export function foldedMinima(s: Segment, p: Point): { first: number; turn: number; second: number } | null {
  if (s.line) return null;
  const [ax, ay] = [s.a[0] - 2 * s.c[0] + s.b[0], s.a[1] - 2 * s.c[1] + s.b[1]];
  const [bx, by] = [s.c[0] - s.a[0], s.c[1] - s.a[1]];
  const [cx, cy] = [s.a[0] - p[0], s.a[1] - p[1]];
  const k3 = ax * ax + ay * ay;
  const k2 = 3 * (ax * bx + ay * by);
  const k1 = 2 * (bx * bx + by * by) + ax * cx + ay * cy;
  const k0 = bx * cx + by * cy;
  const d = k2 * k2 - 3 * k3 * k1;
  if (k3 === 0 || d <= 0) return null;
  const g = (t: number): number => ((k3 * t + k2) * t + k1) * t + k0;
  const root = Math.sqrt(d);
  const [peak, dip] = [(-k2 - root) / (3 * k3), (-k2 + root) / (3 * k3)];
  // A cúbica sobe até `peak`, desce até `dip` e sobe: três raízes só se ela é positiva em `peak` e negativa em `dip`, e a do meio é a volta.
  if (dip <= 0 || peak >= 1 || g(peak) <= 0 || g(dip) >= 0) return null;
  const zero = (from: number, to: number, rising: boolean): number => {
    let [lo, hi] = [from, to];
    for (let i = 0; i < 60 && hi - lo > 1e-14; i++) {
      const m = (lo + hi) / 2;
      if (g(m) < 0 === rising) lo = m;
      else hi = m;
    }
    return (lo + hi) / 2;
  };
  const turn = zero(peak, dip, false);
  if (turn <= 0 || turn >= 1) return null;
  return { first: g(0) >= 0 ? 0 : zero(0, peak, true), turn, second: g(1) <= 0 ? 1 : zero(dip, 1, true) };
}

/**
 * Ponto de `s` mais próximo de `p`, o parâmetro dele e a distância. Reta: projeção limitada ao trecho. Curva: amostragem
 * seguida de refinamento; quando o mais próximo é uma ponta, `t` volta exatamente 0 ou 1 (e o ponto é a própria ponta). Na curva que dobra, vale o ramo que passa mais perto
 * (`foldedMinima`).
 */
export function closestPoint(s: Segment, p: Point): { t: number; point: Point; distance: number } {
  if (s.line) {
    const d: Point = [s.b[0] - s.a[0], s.b[1] - s.a[1]];
    const dd = d[0] * d[0] + d[1] * d[1];
    const t = dd === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - s.a[0]) * d[0] + (p[1] - s.a[1]) * d[1]) / dd));
    const point: Point = [s.a[0] + d[0] * t, s.a[1] + d[1] * t];
    return { t, point, distance: Math.hypot(point[0] - p[0], point[1] - p[1]) };
  }
  // Amostragem seguida de refinamento por busca ternária em volta da melhor amostra.
  const dist = (t: number) => {
    const q = pointAt(s, t);
    return Math.hypot(q[0] - p[0], q[1] - p[1]);
  };
  let bestT = 0;
  for (let i = 1; i <= 32; i++) if (dist(i / 32) < dist(bestT)) bestT = i / 32;
  let lo = Math.max(0, bestT - 1 / 32);
  let hi = Math.min(1, bestT + 1 / 32);
  // Até o intervalo ficar desprezível: com 30 passos sobravam ~1e-5 px num ponto da própria curva, e quem
  // pergunta "está sobre a curva?" com 1e-6 (cutSelect, eraser) errava; o oval do Break Apart perdia o preenchimento.
  for (let i = 0; i < 100 && hi - lo > 1e-12; i++) {
    const m1 = lo + (hi - lo) / 3;
    const m2 = hi - (hi - lo) / 3;
    if (dist(m1) < dist(m2)) hi = m2;
    else lo = m1;
  }
  const found = (lo + hi) / 2;
  // A busca ternária para a ~1e-12 da ponta, não nela: quem pergunta "é um vértice?" precisa do t exato.
  const t = found < 1e-9 ? 0 : found > 1 - 1e-9 ? 1 : found;
  // Com os ramos a centésimos de px, a melhor amostra pode ser do outro: vale o que passa mais perto.
  const fold = foldedMinima(s, p);
  if (fold) {
    const other = found <= fold.turn ? fold.second : fold.first;
    if (dist(other) < dist(found) - 1e-9) return { t: other, point: pointAt(s, other), distance: dist(other) };
  }
  return { t, point: t === found ? pointAt(s, t) : t === 0 ? s.a : s.b, distance: dist(found) };
}

/** Menor distância de p até o segmento. */
export function distanceToSegment(s: Segment, p: Point): number {
  return closestPoint(s, p).distance;
}

/** O segmento deslocado por (dx, dy). */
export function translateSeg(s: Segment, dx: number, dy: number): Segment {
  const t = (p: Point): Point => [p[0] + dx, p[1] + dy];
  return { a: t(s.a), c: t(s.c), b: t(s.b), line: s.line };
}

/**
 * A curva de controle sobre a reta das pontas e dentro do trecho (a curva degenerada: anda sobre a reta, sem curvar nem dobrar) é a própria reta com as mesmas pontas.
 * O controle que passa de uma ponta dobra a curva sobre si mesma: essa não é a reta.
 */
function isFlat(curve: Segment, tol: number): boolean {
  const d: Point = [curve.b[0] - curve.a[0], curve.b[1] - curve.a[1]];
  const len = Math.hypot(d[0], d[1]);
  if (len < 1e-9) return false;
  const off = Math.abs(d[0] * (curve.c[1] - curve.a[1]) - d[1] * (curve.c[0] - curve.a[0])) / len;
  const along = ((curve.c[0] - curve.a[0]) * d[0] + (curve.c[1] - curve.a[1]) * d[1]) / (len * len);
  return off <= tol && along >= -1e-9 && along <= 1 + 1e-9;
}

const sameEnds = (s: Segment, t: Segment, tol: number): boolean => (samePoint(s.a, t.a, tol) && samePoint(s.b, t.b, tol)) || (samePoint(s.a, t.b, tol) && samePoint(s.b, t.a, tol));

/** Mesma geometria nos dois sentidos (pontas e controle iguais). A curva sobre a própria reta conta como a reta, e duas delas com as mesmas pontas como a mesma (`isFlat`). */
export function sameGeometry(s: Segment, t: Segment, tol = 1e-6): boolean {
  if (s.line !== t.line) return sameEnds(s, t, tol) && isFlat(s.line ? t : s, tol);
  if (!samePoint(s.c, t.c, s.line ? 1e-3 : tol)) return !s.line && sameEnds(s, t, tol) && isFlat(s, tol) && isFlat(t, tol);
  return sameEnds(s, t, tol);
}

/**
 * O mesmo trecho a menos de `snap`: as pontas iguais (nos dois sentidos) e, nos pontos de dentro, cada um a menos de `snap` do outro. É o trecho de uma fusão anterior
 * (cortado e levado para a grade, deslocado por milésimos de px) sobre a aresta de que saiu; `sameGeometry` não o reconhece.
 */
export function nearSameGeometry(s: Segment, t: Segment, snap: number): boolean {
  if (sameGeometry(s, t)) return true;
  const straight = samePoint(s.a, t.a, 1e-6) && samePoint(s.b, t.b, 1e-6);
  if (!straight && !(samePoint(s.a, t.b, 1e-6) && samePoint(s.b, t.a, 1e-6))) return false;
  const along = (x: Segment, y: Segment): boolean => [0.25, 0.5, 0.75].every((k) => closestPoint(y, pointAt(x, k)).distance <= snap);
  return along(s, t) && along(t, s);
}

/**
 * Quantos pares de pedaços (caixas que se tocam) a subdivisão de `curveVsCurve` visita antes de desistir. Um cruzamento isolado visita centenas (uns 4 pares por nível, 40 níveis)
 * e uma tangência, alguns milhares; passar disto é a sobreposição de um trecho: a subdivisão mantém as caixas se tocando ao longo dele e dobra os pares a cada nível (um arco
 * contra um pedaço dele nunca termina; uma forma de 11 arestas levou 8 s no Ungroup). Sobreposição não tem cruzamento isolado: devolve nenhum, como as curvas
 * coincidentes de `crossings`, e as pontas saem pela busca de encontros em `intersect`.
 */
const PAIR_BUDGET = 20000;

/** Quantas vezes a subdivisão desistiu por PAIR_BUDGET desde o começo do programa. Só um contador, para quem mede o tempo de uma chamada (os testes do MCP): nenhuma regra o lê. */
export const geometryStats = { overlapsGivenUp: 0 };

function curveVsCurve(s1: Segment, s2: Segment): Hit[] {
  const out: Hit[] = [];
  const budget = { left: PAIR_BUDGET };
  subdivide(s1, s2, 0, 1, 0, 1, 0, out, budget);
  if (budget.left < 0) {
    geometryStats.overlapsGivenUp++;
    return [];
  }
  return out;
}

function subdivide(s1: Segment, s2: Segment, t1a: number, t1b: number, t2a: number, t2b: number, depth: number, out: Hit[], budget: { left: number }): void {
  if (budget.left < 0) return;
  const [b1, b2] = [hullBox(s1), hullBox(s2)];
  if (!boxesOverlap(b1, b2)) return;
  if (--budget.left < 0) return;
  const size = Math.max(b1.maxX - b1.minX, b1.maxY - b1.minY, b2.maxX - b2.minX, b2.maxY - b2.minY);
  if (size < 1e-4 || depth > 40) {
    const t1 = (t1a + t1b) / 2;
    const t2 = (t2a + t2b) / 2;
    if (!out.some((h) => Math.abs(h.t1 - t1) < 1e-5 && Math.abs(h.t2 - t2) < 1e-5)) out.push({ t1, t2, point: pointAt(s1, 0.5) });
    return;
  }
  const [s1l, s1r] = splitRaw(s1);
  const [s2l, s2r] = splitRaw(s2);
  const t1m = (t1a + t1b) / 2;
  const t2m = (t2a + t2b) / 2;
  subdivide(s1l, s2l, t1a, t1m, t2a, t2m, depth + 1, out, budget);
  subdivide(s1l, s2r, t1a, t1m, t2m, t2b, depth + 1, out, budget);
  subdivide(s1r, s2l, t1m, t1b, t2a, t2m, depth + 1, out, budget);
  subdivide(s1r, s2r, t1m, t1b, t2m, t2b, depth + 1, out, budget);
}

/** Divisão ao meio sem arredondar, usada só na busca de interseções. */
function splitRaw(s: Segment): [Segment, Segment] {
  const m = pointAt(s, 0.5);
  const c1: Point = [(s.a[0] + s.c[0]) / 2, (s.a[1] + s.c[1]) / 2];
  const c2: Point = [(s.c[0] + s.b[0]) / 2, (s.c[1] + s.b[1]) / 2];
  return [curveSeg(s.a, c1, m), curveSeg(m, c2, s.b)];
}

/** Parâmetro do ponto mais próximo de p no segmento, se p estiver sobre ele (dentro de tol). */
function paramOnSegment(s: Segment, p: Point, tol = 1e-6): number | undefined {
  if (s.line) {
    const d: Point = [s.b[0] - s.a[0], s.b[1] - s.a[1]];
    const dd = d[0] * d[0] + d[1] * d[1];
    if (dd === 0) return undefined;
    const t = ((p[0] - s.a[0]) * d[0] + (p[1] - s.a[1]) * d[1]) / dd;
    const q = pointAt(s, t);
    return t >= 0 && t <= 1 && Math.hypot(q[0] - p[0], q[1] - p[1]) <= tol ? t : undefined;
  }
  let best = 0;
  let bestDist = Infinity;
  for (let i = 0; i <= 64; i++) {
    const q = pointAt(s, i / 64);
    const dist = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (dist < bestDist) [best, bestDist] = [i / 64, dist];
  }
  let lo = Math.max(0, best - 1 / 64);
  let hi = Math.min(1, best + 1 / 64);
  for (let i = 0; i < 40; i++) {
    const m1 = lo + (hi - lo) / 3;
    const m2 = hi - (hi - lo) / 3;
    const d1 = Math.hypot(pointAt(s, m1)[0] - p[0], pointAt(s, m1)[1] - p[1]);
    const d2 = Math.hypot(pointAt(s, m2)[0] - p[0], pointAt(s, m2)[1] - p[1]);
    if (d1 < d2) hi = m2;
    else lo = m1;
  }
  const t = (lo + hi) / 2;
  const q = pointAt(s, t);
  return Math.hypot(q[0] - p[0], q[1] - p[1]) <= tol ? t : undefined;
}

/**
 * Todas as interseções entre dois segmentos, com o parâmetro em cada um. Inclui pontas de um que
 * encostam no meio do outro (junções em T e tangências), que o original também trata como cortes.
 */
export function intersect(s1: Segment, s2: Segment): Hit[] {
  if (!boxesOverlap(hullBox(s1), hullBox(s2))) return [];
  const hits = crossings(s1, s2);
  const known = (p: Point) => hits.some((h) => samePoint(h.point, p, 1e-6));
  for (const [p, t2] of [[s2.a, 0], [s2.b, 1]] as const) {
    const t1 = paramOnSegment(s1, p);
    if (t1 !== undefined && !known(p)) hits.push({ t1, t2, point: p });
  }
  for (const [p, t1] of [[s1.a, 0], [s1.b, 1]] as const) {
    const t2 = paramOnSegment(s2, p);
    if (t2 !== undefined && !known(p)) hits.push({ t1, t2, point: p });
  }
  return hits;
}

function crossings(s1: Segment, s2: Segment): Hit[] {
  if (s1.line && s2.line) return lineVsLine(s1, s2);
  if (s1.line || s2.line) {
    const [line, curve, swap] = s1.line ? [s1, s2, true] : [s2, s1, false];
    const d: Point = [line.b[0] - line.a[0], line.b[1] - line.a[1]];
    return curveVsLine(curve, line.a, d)
      .filter((h) => h.u >= -1e-9 && h.u <= 1 + 1e-9)
      .map((h) => {
        const u = Math.min(1, Math.max(0, h.u));
        return swap ? { t1: u, t2: h.t, point: pointAt(curve, h.t) } : { t1: h.t, t2: u, point: pointAt(curve, h.t) };
      });
  }
  // Curvas coincidentes (mesma geometria, até em sentido oposto) se sobrepõem em tudo: a subdivisão nunca separaria
  // as caixas e explodiria. Não há cruzamento isolado; as pontas saem pela busca de encontros em `intersect`.
  if (sameGeometry(s1, s2)) return [];
  return curveVsCurve(s1, s2);
}

/** Parâmetros t em que o segmento cruza a horizontal y. */
export function crossingsAtY(s: Segment, y: number): number[] {
  return quadraticRoots01(s.a[1] - 2 * s.c[1] + s.b[1], 2 * (s.c[1] - s.a[1]), s.a[1] - y);
}

/**
 * Contribuição do segmento para a área com sinal de um laço fechado: ½∫(x·y' − y·x')dt.
 * O integrando é um polinômio de grau 2, então a regra de Simpson é exata.
 */
export function areaTerm(s: Segment): number {
  const f = (t: number) => {
    const p = pointAt(s, t);
    const d = tangentAt(s, t);
    return p[0] * d[1] - p[1] * d[0];
  };
  return ((f(0) + 4 * f(0.5) + f(1)) / 6) / 2;
}

/** Comprimento (quadratura de Gauss-Legendre com 5 pontos). */
export function segmentLength(s: Segment): number {
  if (s.line) return Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]);
  const nodes = [0, -0.5384693101056831, 0.5384693101056831, -0.906179845938664, 0.906179845938664];
  const weights = [0.5688888888888889, 0.4786286704993665, 0.4786286704993665, 0.2369268850561891, 0.2369268850561891];
  let sum = 0;
  nodes.forEach((x, i) => {
    const d = tangentAt(s, (x + 1) / 2);
    sum += weights[i]! * Math.hypot(d[0], d[1]);
  });
  return sum / 2;
}

/** Envoltória convexa (sentido horário na tela, y para baixo) por cadeia monótona; pontos alinhados saem. Usada pela Eraser e pelo Brush. */
export function convexHull(points: Point[]): Point[] {
  const pts = [...points].sort((p, q) => p[0] - q[0] || p[1] - q[1]).filter((p, i, all) => i === 0 || p[0] !== all[i - 1]![0] || p[1] !== all[i - 1]![1]);
  if (pts.length < 3) return pts;
  const cross = (o: Point, a: Point, b: Point) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const build = (list: Point[]) => {
    const out: Point[] = [];
    for (const p of list) {
      while (out.length >= 2 && cross(out.at(-2)!, out.at(-1)!, p) <= 0) out.pop();
      out.push(p);
    }
    out.pop();
    return out;
  };
  return [...build(pts), ...build([...pts].reverse())];
}

/** Comprimento de arco de s de 0 a t (padrão 1), por Gauss-Legendre de 5 pontos em 8 fatias (erro bem abaixo de 1e-4 px nos traços do palco). */
export function arcLength(s: Segment, t = 1): number {
  if (s.line) return t * Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]);
  const nodes = [0, -0.5384693101056831, 0.5384693101056831, -0.906179845938664, 0.906179845938664];
  const weights = [0.5688888888888889, 0.4786286704993665, 0.4786286704993665, 0.2369268850561891, 0.2369268850561891];
  const slices = 8;
  let sum = 0;
  for (let k = 0; k < slices; k++) {
    const t0 = (t * k) / slices;
    const t1 = (t * (k + 1)) / slices;
    nodes.forEach((x, i) => {
      const d = tangentAt(s, (t0 + t1) / 2 + (x * (t1 - t0)) / 2);
      sum += weights[i]! * Math.hypot(d[0], d[1]) * ((t1 - t0) / 2);
    });
  }
  return sum;
}

/** O parâmetro t em que o comprimento de arco de s desde a vale `len` (0 ≤ len ≤ comprimento); numérico, erro < 1e-4 px. */
export function tAtLength(s: Segment, len: number): number {
  const total = arcLength(s, 1);
  if (total <= 0) return 0;
  if (len <= 0) return 0;
  if (len >= total) return 1;
  if (s.line) return len / total;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (arcLength(s, mid) < len) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** O trecho de s entre t0 e t1 (t0 < t1): quadrática exata, sem passar pela grade de twips (é só desenho). */
export function subSegment(s: Segment, t0: number, t1: number): Segment {
  const p0 = pointAt(s, t0);
  const p1 = pointAt(s, t1);
  if (s.line) return lineSeg(p0, p1);
  // O controle é onde as tangentes de t0 e t1 se cruzam: p0 + (t1 - t0) * B'(t0) / 2.
  const d = tangentAt(s, t0);
  const k = (t1 - t0) / 2;
  return curveSeg(p0, [p0[0] + d[0] * k, p0[1] + d[1] * k], p1);
}

/**
 * Até onde uma ponta que o arredondamento levou para a grade ainda conta como "em cima" da aresta de onde saiu: meio twip em cada eixo, 0,036 px na diagonal.
 * Uma ponta arredondada nunca fica sobre a aresta de origem; sem esta folga, a fusão de uma forma sobre o próprio resultado cortava de novo, num cruzamento novo a um
 * twip do vértice, o que já estava cortado no vértice.
 */
/** Quantas unidades de trabalho (uma é o par de retas) custa o par em que há curva: a resolução de duas quadráticas faz centenas de operações. */
export const CURVE_PAIR_WORK = 16;

export const SNAP = 0.036;

const nearBox = (p: Point, b: Box, margin: number): boolean => p[0] >= b.minX - margin && p[0] <= b.maxX + margin && p[1] >= b.minY - margin && p[1] <= b.maxY + margin;

/** O ponto de `s` mais perto de `p`, se ele cai dentro do trecho (nem em `a` nem em `b`), a menos de `snap` e, numa reta, ela passa pela célula da grade de `p`. */
export function snappedOnto(s: Segment, p: Point, snap: number): { t: number } | null {
  if (!nearBox(p, hullBox(s), snap)) return null;
  const c = closestPoint(s, p);
  if (!(c.distance <= snap && c.t > 1e-9 && c.t < 1 - 1e-9)) return null;
  // Numa reta, o ponto só é o arredondamento de um ponto dela se a reta passa pela célula da grade em volta dele (meio twip para cada lado): a 45° a reta a 0,0354 px do ponto só
  // toca o canto da célula, e o canto não é do ponto (o arredondamento o leva para o vizinho).
  return s.line && !lineTouchesCell(s, p, snap * (CELL / SNAP)) ? null : { t: c.t };
}

/** Metade da célula da grade de twip, um pouco menos: a reta que só toca o canto não passa pela célula. */
const CELL = 0.0249;

/** O segmento reto `s` passa pelo quadrado de lado 2·h em volta de `p`. */
function lineTouchesCell(s: Segment, p: Point, h: number): boolean {
  let [t0, t1] = [0, 1];
  for (const axis of [0, 1] as const) {
    const d = s.b[axis] - s.a[axis];
    const [lo, hi] = [p[axis] - h, p[axis] + h];
    if (d === 0) {
      if (s.a[axis] < lo || s.a[axis] > hi) return false;
      continue;
    }
    const [u, v] = [(lo - s.a[axis]) / d, (hi - s.a[axis]) / d];
    t0 = Math.max(t0, Math.min(u, v));
    t1 = Math.min(t1, Math.max(u, v));
    if (t0 > t1) return false;
  }
  return true;
}

/** As duas pontas de `s` ficam a menos de SNAP de `other`, e três pontos de dentro dela também (a aresta corre por cima da outra). */
function runsAlong(s: Segment, other: Segment, snap: number): boolean {
  const box = hullBox(other);
  if (!nearBox(s.a, box, snap) || !nearBox(s.b, box, snap)) return false;
  if (closestPoint(other, s.a).distance > snap || closestPoint(other, s.b).distance > snap) return false;
  return [0.25, 0.5, 0.75].every((t) => closestPoint(other, pointAt(s, t)).distance <= snap);
}

/** O trecho de `s` entre os parâmetros `ta` e `tb` fica todo a menos de `snap` de `other` (três pontos de dentro dele). */
function hugs(s: Segment, ta: number, tb: number, other: Segment, snap: number): boolean {
  const box = hullBox(other);
  return [0.25, 0.5, 0.75].every((k) => {
    const p = pointAt(s, ta + (tb - ta) * k);
    return nearBox(p, box, snap) && closestPoint(other, p).distance <= snap;
  });
}

/**
 * Os encontros de `s1` (a aresta de baixo) e `s2` (a da forma nova) para a fusão: os de `intersect` mais os que o arredondamento esconde.
 * - Uma ponta de `s1` a menos de `snap` do meio de `s2` é um encontro, no próprio vértice (junção em T com folga): é o vértice que o corte de uma fusão anterior deixou
 *   no desenho de baixo, e a forma nova que passa por ele é cortada ali. Só nesse sentido: uma ponta da forma nova perto de uma aresta de baixo não é cortada (o original não
 *   corta o oval no canto do retângulo que cai a 0,01 px dele).
 *   Numa reta nova, a ponta só conta se a reta passa pela célula da grade em volta dela (`CELL`): a 45° o canto da célula está a 0,0354 px, e o arredondamento nunca leva um ponto da reta
 *   para o vizinho desse canto.
 * - O cruzamento exato junto da ponta é o mesmo corte que o encontro em T nela: fica só o encontro da ponta, e a aresta que corre rente à outra da ponta até o cruzamento (ângulo raso,
 *   o cruzamento 0,05 px adiante) também. Só as pontas de `s1` mandam: as da forma nova são vértices dela e sempre cortam.
 * - A curva nova que dobra cruza `s1` uma vez em cada ramo: o cruzamento só é o mesmo corte da ponta se o trecho dela entre os dois também corre junto de `s1` (até 2 × `snap`).
 * - Se as duas pontas de `s1` correm por cima de `s2` (`runsAlong`: um pedaço de antes, já arredondado, sobre a aresta de que saiu), os cruzamentos de dentro somem: a
 *   aresta e o pedaço quase coincidem, o cruzamento entre eles é ruído de arredondamento, e cortar nele faria um vértice a mais a cada fusão.
 */
export function snappedIntersect(s1: Segment, s2: Segment, snap: number = SNAP): Hit[] {
  if (!boxesOverlap(hullBox(s1), hullBox(s2), snap)) return [];
  // Só o par de caixas que se tocam paga: a resolução de uma curva custa muito mais que a de uma reta.
  spendWork(s1.line && s2.line ? 1 : CURVE_PAIR_WORK);
  const hits = intersect(s1, s2);
  const added: Hit[] = [];
  // Os encontros nas pontas de `s1` (o parâmetro de cada um em `s1`: 0 ou 1).
  const contacts: { hit: Hit; t: number }[] = [];
  for (const [p, t1] of [[s1.a, 0], [s1.b, 1]] as const) {
    const at = hits.find((h) => samePoint(h.point, p, 1e-6));
    if (at) {
      contacts.push({ hit: at, t: t1 });
      continue;
    }
    // Um cruzamento exato a menos de `snap` da ponta e o encontro em T nela são o mesmo corte: a grade os levaria a pontos diferentes (um vértice a mais e uma aresta de 1
    // twip entre eles, e fundir duas vezes deixava de dar o mesmo). Fica um encontro só, na ponta, que é o vértice que o corte de antes deixou.
    const near = hits.findIndex((h) => Math.hypot(h.point[0] - p[0], h.point[1] - p[1]) <= snap);
    if (near >= 0) {
      hits[near] = { t1, t2: hits[near]!.t2, point: p };
      contacts.push({ hit: hits[near]!, t: t1 });
      continue;
    }
    const on = snappedOnto(s2, p, snap);
    if (on) {
      const hit: Hit = { t1, t2: on.t, point: p };
      added.push(hit);
      contacts.push({ hit, t: t1 });
    }
  }
  if (added.length === 0 && hits.length === 0) return hits;
  // O cruzamento exato mais longe da ponta que o `snap` também é o mesmo corte quando a aresta corre rente à outra da ponta até ele (as retas cruzam num ângulo raso: a ponta a
  // 0,02 px da reta cruza com ela 0,05 px adiante): o pedaço já arredondado gira em torno do vértice e o cruzamento anda ao longo da outra reta. Fica o encontro da ponta. As pontas
  // da forma nova nunca somem: são vértices dela, e a aresta de baixo que corre por cima da aresta nova tem de ser cortada ali (trecho comum).
  const atEnd = (p: Point): boolean => samePoint(p, s2.a, 1e-6) || samePoint(p, s2.b, 1e-6);
  const hugged = (h: Hit): boolean => !atEnd(h.point) && !contacts.some((c) => c.hit === h) && contacts.some((c) => !samePoint(c.hit.point, h.point, 1e-6) && hugs(s1, c.t, h.t1, s2, snap) && (s2.line || hugs(s2, c.hit.t2, h.t2, s1, 2 * snap)));
  const all = [...hits, ...added].filter((h) => !hugged(h));
  const ends = (p: Point): boolean => samePoint(p, s1.a, 1e-6) || samePoint(p, s1.b, 1e-6) || samePoint(p, s2.a, 1e-6) || samePoint(p, s2.b, 1e-6);
  // Só há o que descartar se algum encontro cai no meio das arestas: com todos nas pontas, `runsAlong` (até cinco buscas do ponto mais perto) não muda nada.
  return all.some((h) => !ends(h.point)) && runsAlong(s1, s2, snap) ? all.filter((h) => ends(h.point)) : all;
}
