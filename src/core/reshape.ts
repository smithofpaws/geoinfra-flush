// Remodelar com a ferramenta Selection: arrastar o meio de uma aresta a entorta, arrastar um vértice
// move o canto, e Ctrl+arrastar numa aresta cria um canto novo ali.
// O arraste só mostra o contorno novo (`reshapePreview`); ao soltar o botão (`finishReshape`) os cruzamentos são recalculados e as
// regiões ganham as cores como no original.

import {
  TWIP,
  curveSeg,
  distanceToSegment,
  intersect,
  lineSeg,
  pointAt,
  quantize,
  quantizeHalfTwip,
  sameGeometry,
  samePoint,
  splitAt,
  splitMany,
  tangentAt,
  type Hit,
  type Point,
  type Segment,
} from './geometry';
import { planarFaces } from './paint';
import { cleanupShape, sameFill, withoutRun, type Edge, type EdgeSide, type Fill, type Shape } from './shape';

/** Vértice da forma a menos de `tolerance` de p; no empate fica a primeira ponta encontrada (a de uma reta curta é o início, rsoff-short). */
export function vertexNear(shape: Shape, p: Point, tolerance: number): Point | null {
  let best: Point | null = null;
  let bestDist = tolerance;
  for (const e of shape.edges) {
    for (const v of [e.seg.a, e.seg.b]) {
      const d = Math.hypot(v[0] - p[0], v[1] - p[1]);
      // O primeiro candidato entra com d <= tolerance (exatamente na tolerância ainda é canto); os outros só ganham com d menor.
      if (best === null ? d <= bestDist : d < bestDist) [best, bestDist] = [v, d];
    }
  }
  return best;
}

/** Parâmetro do ponto da aresta mais próximo de p. */
function closestParam(s: Segment, p: Point): number {
  let best = 0;
  let bestDist = Infinity;
  for (let i = 0; i <= 64; i++) {
    const q = pointAt(s, i / 64);
    const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (d < bestDist) [best, bestDist] = [i / 64, d];
  }
  let lo = Math.max(0, best - 1 / 64);
  let hi = Math.min(1, best + 1 / 64);
  for (let i = 0; i < 30; i++) {
    const m1 = lo + (hi - lo) / 3;
    const m2 = hi - (hi - lo) / 3;
    const d1 = Math.hypot(pointAt(s, m1)[0] - p[0], pointAt(s, m1)[1] - p[1]);
    const d2 = Math.hypot(pointAt(s, m2)[0] - p[0], pointAt(s, m2)[1] - p[1]);
    if (d1 < d2) hi = m2;
    else lo = m1;
  }
  return (lo + hi) / 2;
}

/** Aresta (com ou sem traço) a menos de `tolerance` de p, e o parâmetro do ponto agarrado. */
export function edgeNear(shape: Shape, p: Point, tolerance: number): { edge: number; t: number } | null {
  let best: { edge: number; t: number } | null = null;
  let bestDist = tolerance;
  shape.edges.forEach((e, edge) => {
    const d = distanceToSegment(e.seg, p) - (e.stroke ? e.stroke.thickness / 2 : 0);
    if (d <= bestDist) {
      bestDist = d;
      best = { edge, t: closestParam(e.seg, p) };
    }
  });
  return best;
}

/** Quanto o controle anda por unidade de deslocamento do mouse ao entortar no parâmetro t (o original: rsoff-*). Entre 1 e 2. */
export function bendGain(t: number): number {
  // A busca do closestParam erra ~1e-8 em t; arredondar em 1e-6 devolve o 2 exato no meio (e o controle 460 dos cenários rs-*).
  const tt = Math.round(Math.min(1, Math.max(0, t)) * 1e6) / 1e6;
  return 1 + 2 * Math.min(tt, 1 - tt);
}

/**
 * Entorta a aresta como o original: as pontas ficam e o controle anda bendGain(t)·delta (2 no meio, 1,5 em 0,25, tendendo a 1 junto das
 * pontas), com o deslocamento inteiro e sem ir para a grade de twips. Só o meio da aresta faz o ponto agarrado acompanhar o mouse.
 * Uma reta entortada vira curva.
 */
export function bendEdge(shape: Shape, edge: number, t: number, delta: Point): Shape {
  const k = bendGain(t);
  return {
    edges: shape.edges.map((e, i) => {
      if (i !== edge) return e;
      const c: Point = [e.seg.c[0] + delta[0] * k, e.seg.c[1] + delta[1] * k];
      // A aresta entortada deixa de ser parte de um trecho cúbico: as pontas dela viram pontos de ancoragem.
      return { ...withoutRun(e), seg: curveSeg(e.seg.a, c, e.seg.b) };
    }),
  };
}

/** Move o vértice v (e as pontas de todas as arestas que se encontram nele) por delta. */
export function moveVertex(shape: Shape, v: Point, delta: Point): Shape {
  const target = quantize([v[0] + delta[0], v[1] + delta[1]]);
  return {
    edges: shape.edges.map((e) => {
      const a = samePoint(e.seg.a, v, 1e-6) ? target : e.seg.a;
      const b = samePoint(e.seg.b, v, 1e-6) ? target : e.seg.b;
      if (a === e.seg.a && b === e.seg.b) return e;
      return { ...withoutRun(e), seg: e.seg.line ? lineSeg(a, b) : curveSeg(a, e.seg.c, b) };
    }),
  };
}

/** Ctrl+arrastar: divide a aresta no ponto agarrado, criando um vértice que pode ser arrastado. */
export function insertCorner(shape: Shape, edge: number, t: number): { shape: Shape; vertex: Point } {
  const e = shape.edges[edge]!;
  const vertex = quantize(pointAt(e.seg, t));
  const [s1, s2] = splitAt(e.seg, t, vertex);
  const edges = shape.edges.flatMap((x, i) => (i === edge ? [{ ...withoutRun(e), seg: s1 }, { ...withoutRun(e), seg: s2 }] : [x]));
  return { shape: { edges }, vertex };
}

/**
 * Alt ou Ctrl+clique parado no meio de uma borda não selecionada (o canto que insertCorner pôs no aperto, solto sem arrastar): numa reta o desenho volta a ser `before` (as duas metades alinhadas são uma aresta só de novo:
 * nada muda); numa curva fica `inserted`, com o ponto na grade de twips e os controles da divisão (a curva continua lisa).
 * `before` é a forma do aperto, `edge` o índice da aresta agarrada em `before`, `inserted` = insertCorner(before, edge, t).shape. Puro.
 */
export function cornerClick(before: Shape, edge: number, inserted: Shape): Shape {
  return before.edges[edge]!.seg.line ? before : inserted;
}

/**
 * O alvo do aperto da Selection sobre uma borda ou um canto: o meio de uma aresta (parâmetro t) ou um vértice. Depois do
 * Ctrl ou Alt o alvo é o canto que `insertCorner` criou no aperto.
 */
export type ReshapeTarget = { kind: 'vertex'; vertex: Point } | { kind: 'edge'; edge: number; t: number };

/** O que a Selection pega parada em p sobre uma forma solta: um canto (vertexNear) antes de uma borda (edgeNear), ou nada. */
export function reshapeTargetAt(shape: Shape, p: Point, tolerance: number): ReshapeTarget | null {
  const vertex = vertexNear(shape, p, tolerance);
  if (vertex) return { kind: 'vertex', vertex };
  const edge = edgeNear(shape, p, tolerance);
  return edge ? { kind: 'edge', ...edge } : null;
}

/**
 * As arestas no lugar novo do arraste, sem cortar nada, e os índices (na forma devolvida, que tem a mesma ordem da `base`) das que
 * mudaram: a entortada, ou as que tinham ponta no vértice. O desenho de verdade só se refaz ao soltar (`finishReshape`).
 */
export function reshapedEdges(base: Shape, target: ReshapeTarget, delta: Point): { shape: Shape; moved: ReadonlySet<number> } {
  const shape = target.kind === 'vertex' ? moveVertex(base, target.vertex, delta) : bendEdge(base, target.edge, target.t, delta);
  const moved = new Set<number>();
  shape.edges.forEach((e, i) => e !== base.edges[i] && moved.add(i));
  return { shape, moved };
}

/** O que a Selection mostra durante o arraste de remodelar: só o contorno novo das arestas remodeladas (o desenho não muda até soltar). */
export interface ReshapePreview {
  /** O contorno novo das arestas remodeladas (só elas), em coordenadas do documento. */
  segments: Segment[];
  /** O vértice arrastado no lugar novo (canto e Ctrl), onde vai o circulinho; null ao entortar. */
  vertex: Point | null;
}

export function reshapePreview(base: Shape, target: ReshapeTarget, delta: Point): ReshapePreview {
  const { shape, moved } = reshapedEdges(base, target, delta);
  return {
    segments: [...moved].map((i) => shape.edges[i]!.seg),
    vertex: target.kind === 'vertex' ? quantize([target.vertex[0] + delta[0], target.vertex[1] + delta[1]]) : null,
  };
}

/** O voto de um pedaço da borda de uma região: a cor que ele mostra do lado dela e de que tipo de aresta ele é. */
export interface RegionVote {
  /** A cor que o pedaço mostra do lado da região (null = "nada"). */
  fill: Fill | null;
  /** Pedaço de curva (`!seg.line`). */
  curved: boolean;
  /** Pedaço de uma aresta remodelada. */
  moved: boolean;
}

/**
 * A cor de uma região depois dos cortes (como o original em 54 regiões): vence a cor que a maioria dos pedaços
 * da borda mostra do lado da região, "nada" contando como cor e cada pedaço valendo 1, qualquer que seja o comprimento. Empate (provisório):
 * ganha a cor que tem pedaço curvo contra só retas e, ainda empatado, a que tem pedaço de aresta movida; sobrando mais de uma, a do
 * primeiro voto. Devolve o `Fill` do primeiro voto da cor vencedora; sem votos, null.
 */
export function regionWinner(votes: readonly RegionVote[]): Fill | null {
  const colors: { fill: Fill | null; count: number; curved: boolean; moved: boolean }[] = [];
  for (const v of votes) {
    let c = colors.find((x) => sameFill(x.fill, v.fill));
    if (!c) colors.push((c = { fill: v.fill, count: 0, curved: false, moved: false }));
    c.count++;
    c.curved ||= v.curved;
    c.moved ||= v.moved;
  }
  const most = Math.max(0, ...colors.map((c) => c.count));
  let candidates = colors.filter((c) => c.count === most);
  // Cada critério só vale quando separa alguns dos candidatos de outros: se todos (ou nenhum) o têm, não decide.
  for (const has of [(c: (typeof colors)[number]) => c.curved, (c: (typeof colors)[number]) => c.moved]) {
    const some = candidates.filter(has);
    if (some.length > 0 && some.length < candidates.length) candidates = some;
  }
  return candidates[0]?.fill ?? null;
}

/**
 * Dá a cada região fechada de `shape` a cor de `regionWinner` e a põe em todos os lados dela (borda externa e buracos): só a borda de fora
 * vota (a ilha guarda a cor dela e o lado de fora da ilha passa a mostrar a da região) e o pedaço pendurado (os dois lados no mesmo laço)
 * não vota. O lado de fora de tudo fica null. `moved` são as arestas de `shape` que vieram do remodelar. Devolve forma nova, na mesma ordem.
 */
export function recolorRegions(shape: Shape, moved: ReadonlySet<number>): Shape {
  const { faces, outside } = planarFaces(shape);
  const left: (Fill | null)[] = shape.edges.map((e) => e.left);
  const right: (Fill | null)[] = shape.edges.map((e) => e.right);
  const paint = (sides: readonly EdgeSide[], fill: Fill | null) => {
    for (const es of sides) (es.side === 'left' ? left : right)[es.edge] = fill;
  };
  for (const { outer, holes } of faces) {
    const hanging = new Set<number>();
    const seen = new Set<number>();
    for (const es of outer.sides) (seen.has(es.edge) ? hanging : seen).add(es.edge);
    const votes = outer.sides
      .filter((es) => !hanging.has(es.edge))
      .map((es): RegionVote => ({ fill: shape.edges[es.edge]![es.side], curved: !shape.edges[es.edge]!.seg.line, moved: moved.has(es.edge) }));
    const fill = regionWinner(votes);
    paint(outer.sides, fill);
    for (const hole of holes) paint(hole.sides, fill);
  }
  for (const loop of outside) paint(loop.sides, null);
  return {
    edges: shape.edges.map((e, i) => (sameFill(e.left, left[i]!) && sameFill(e.right, right[i]!) ? e : { ...e, left: left[i]!, right: right[i]! })),
  };
}

/** Passo da procura de cruzamentos de curva com curva do original (hipótese que reproduz os dois casos de tangência conferidos). */
const TANGENT_STEP = 1 / 128;
/** Dois contatos da mesma curva a menos disto em t são o mesmo contato visto de duas arestas (o oval tem um vértice entre dois arcos). */
const SAME_CONTACT = 1e-4;

interface Cut {
  t: number;
  point: Point;
}

/** Uma aresta remodelada curva que encosta em outra sem passar para o outro lado: o trecho reto comum que o original deixa ali. */
interface Contact {
  t: number;
  t0: number;
  t1: number;
  p0: Point;
  p1: Point;
}

const isDegenerate = (s: Segment): boolean => samePoint(s.a, s.b) && (s.line || samePoint(s.a, s.c));

/** Parâmetro do ponto da aresta mais próximo de p; as pontas valem exatamente 0 e 1 (a busca por distância erra ~1e-7). */
function paramNear(s: Segment, p: Point): number {
  if (samePoint(s.a, p, 1e-6)) return 0;
  if (samePoint(s.b, p, 1e-6)) return 1;
  return closestParam(s, p);
}

/** Quanto o ponto p está de um lado (+) ou de outro (−) da aresta o, pelo ponto mais próximo dela. */
function sideOfEdge(o: Segment, p: Point): number {
  const u = closestParam(o, p);
  const q = pointAt(o, u);
  const d = tangentAt(o, u);
  return (d[0] * (p[1] - q[1]) - d[1] * (p[0] - q[0])) / (Math.hypot(d[0], d[1]) || 1);
}

/**
 * O parâmetro (em m) de um contato por tangência entre a remodelada curva `m` e a aresta `o`, entre os encontros `hits` (t1 em m, t2 em o):
 * as tangentes são paralelas e m não passa para o outro lado de o (m(t − 1/128) e m(t + 1/128) do mesmo lado). null = nenhum.
 */
function tangentContact(m: Segment, o: Segment, hits: readonly Hit[]): number | null {
  for (const h of hits) {
    if (h.t1 < TANGENT_STEP - 1e-9 || h.t1 > 1 - TANGENT_STEP + 1e-9) continue;
    const dm = tangentAt(m, h.t1);
    const dOther = tangentAt(o, h.t2);
    const norm = Math.hypot(dm[0], dm[1]) * Math.hypot(dOther[0], dOther[1]);
    if (norm < 1e-12 || Math.abs(dm[0] * dOther[1] - dm[1] * dOther[0]) / norm > 1e-3) continue;
    const before = sideOfEdge(o, pointAt(m, h.t1 - TANGENT_STEP));
    const after = sideOfEdge(o, pointAt(m, h.t1 + TANGENT_STEP));
    if (before * after > 0 || Math.min(Math.abs(before), Math.abs(after)) < 1e-9) return h.t1;
  }
  return null;
}

/**
 * A conta do original ao soltar o botão do remodelar: `shape` traz as arestas já no lugar novo e
 * `moved` os índices das remodeladas.
 * 1. Aresta remodelada que virou um ponto sai.
 * 2. Cada aresta remodelada é cortada onde cruza (ou é tocada por) outra aresta, e a outra também; o ponto de corte vai para a grade de
 *    meio twip e os controles das curvas cortadas saem da divisão no parâmetro exato. Pares só de arestas paradas não são procurados.
 * 3. Curva remodelada que encosta em outra sem cruzar não corta num ponto: o trecho em volta do contato vira uma reta comum.
 * 4. Cada região fica com a cor da maioria dos pedaços da borda (`recolorRegions`).
 * 5. Limpeza da fusão: aresta sem traço com a mesma cor dos dois lados some, menos as que já eram assim e o remodelar não tocou.
 * Assume que a parte parada de `shape` já é planar. Devolve forma nova; `moved` vazio devolve `shape`.
 */
export function settleReshape(shape: Shape, moved: ReadonlySet<number>): Shape {
  if (moved.size === 0) return shape;
  const t = settleReshapeTracked(shape, moved);
  return cleanupShape(t.shape, t.keep);
}

/** A conta de settleReshape com o rastreio (como TrackedMerge): `cleanupShape(r.shape, r.keep)` tem as mesmas arestas que settleReshape(shape, moved). */
export interface TrackedSettle {
  /** O resultado antes da limpeza (cortado e recolorido). */
  shape: Shape;
  /** Para cada aresta de `shape`, o índice da aresta de entrada de que ela saiu (pedaço, trecho reto de tangência ou ela mesma). */
  origin: readonly number[];
  /** As arestas que a limpeza de settleReshape mantém sem separar nada (o keep de hoje). */
  keep: ReadonlySet<number>;
}

/** settleReshape dizendo de que aresta de entrada saiu cada aresta do resultado (e sem a limpeza final). `moved` vazio devolve `shape` como está. */
export function settleReshapeTracked(shape: Shape, moved: ReadonlySet<number>): TrackedSettle {
  if (moved.size === 0) return { shape, origin: shape.edges.map((_, i) => i), keep: new Set() };

  const edges: Edge[] = [];
  const isMoved: boolean[] = [];
  /** O índice de entrada de cada aresta de `edges` (as degeneradas remodeladas saem). */
  const source: number[] = [];
  shape.edges.forEach((e, i) => {
    if (moved.has(i) && isDegenerate(e.seg)) return;
    edges.push(e);
    isMoved.push(moved.has(i));
    source.push(i);
  });

  const pairs: { i: number; j: number; hits: Hit[] }[] = [];
  edges.forEach((a, i) => {
    if (!isMoved[i]) return;
    edges.forEach((b, j) => {
      if (j === i || (isMoved[j] && j < i)) return;
      const hits = intersect(a.seg, b.seg);
      if (hits.length) pairs.push({ i, j, hits });
    });
  });

  const cuts: Cut[][] = edges.map(() => []);
  const contacts: Contact[][] = edges.map(() => []);
  const removed: { lo: number; hi: number }[][] = edges.map(() => []);
  // Tangência primeiro: o contato vira o trecho reto comum e os outros encontros dentro dele são descartados.
  for (const { i, j, hits } of pairs) {
    for (const [m, o] of [[i, j], [j, i]] as const) {
      if (!isMoved[m] || edges[m]!.seg.line) continue;
      const seen = m === i ? hits : hits.map((h): Hit => ({ t1: h.t2, t2: h.t1, point: h.point }));
      for (let rest = seen; ; ) {
        const t = tangentContact(edges[m]!.seg, edges[o]!.seg, rest);
        if (t === null) break;
        let contact = contacts[m]!.find((c) => Math.abs(c.t - t) < SAME_CONTACT);
        if (!contact) {
          const [t0, t1] = [t - TANGENT_STEP, t + TANGENT_STEP];
          const [p0, p1] = [quantizeHalfTwip(pointAt(edges[m]!.seg, t0)), quantizeHalfTwip(pointAt(edges[m]!.seg, t1))];
          contacts[m]!.push((contact = { t, t0, t1, p0, p1 }));
          cuts[m]!.push({ t: t0, point: p0 }, { t: t1, point: p1 });
        }
        // A outra aresta é cortada no ponto dela mais próximo de cada ponta do trecho (a até 1 twip) e perde o pedaço entre o corte e o contato.
        const other = edges[o]!.seg;
        const touched = [paramNear(other, pointAt(edges[m]!.seg, contact.t))];
        for (const p of [contact.p0, contact.p1]) {
          const u = paramNear(other, p);
          const q = pointAt(other, u);
          if (Math.hypot(q[0] - p[0], q[1] - p[1]) > TWIP + 1e-9) continue;
          cuts[o]!.push({ t: u, point: p });
          touched.push(u);
        }
        removed[o]!.push({ lo: Math.min(...touched), hi: Math.max(...touched) });
        const at = contact.t;
        rest = rest.filter((h) => Math.abs(h.t1 - at) > TANGENT_STEP + 1e-9);
      }
    }
  }
  const inContact = (edge: number, t: number) => contacts[edge]!.some((c) => t >= c.t0 - 1e-9 && t <= c.t1 + 1e-9);
  const cutAt = (i: number, j: number, h: Hit) => {
    const point = quantizeHalfTwip(h.point);
    cuts[i]!.push({ t: h.t1, point });
    cuts[j]!.push({ t: h.t2, point });
  };
  // Cruzamentos de uma remodelada com uma parada, em ordem ao longo dela (as demais ficam como estão).
  const along: { o: number; hit: Hit }[][] = edges.map(() => []);
  for (const { i, j, hits } of pairs) {
    for (const h of hits) {
      if (inContact(i, h.t1) || inContact(j, h.t2)) continue;
      if (isMoved[j] || contacts[i]!.length > 0) cutAt(i, j, h);
      else along[i]!.push({ o: j, hit: h });
    }
  }
  along.forEach((list, m) => {
    // Como no original, cada corte arredonda o ponto e o resto da aresta já parte dele: o cruzamento seguinte é procurado nesse resto
    // (o 2º cruzamento da reta cai em 113,35 e não em 113,375; o controle do pedaço do meio).
    let rest = edges[m]!.seg;
    let consumed = 0;
    for (const { o, hit } of list.sort((p, q) => p.hit.t1 - q.hit.t1)) {
      let h = hit;
      if (consumed > 0) {
        const again = intersect(rest, edges[o]!.seg)
          .map((a): Hit => ({ t1: consumed + a.t1 * (1 - consumed), t2: a.t2, point: a.point }))
          .sort((p, q) => Math.hypot(p.point[0] - hit.point[0], p.point[1] - hit.point[1]) - Math.hypot(q.point[0] - hit.point[0], q.point[1] - hit.point[1]))[0];
        if (again && Math.hypot(again.point[0] - hit.point[0], again.point[1] - hit.point[1]) < 0.5) h = again;
      }
      cutAt(m, o, h);
      const local = (h.t1 - consumed) / (1 - consumed);
      const point = quantizeHalfTwip(h.point);
      if (local > 1e-9 && local < 1 - 1e-9 && !samePoint(point, rest.a) && !samePoint(point, rest.b)) {
        rest = splitAt(rest, local, point)[1];
        consumed = h.t1;
      }
    }
  });

  interface Part {
    edge: Edge;
    moved: boolean;
    /** O pedaço é de uma aresta que o remodelar dividiu. */
    cut: boolean;
    /** O índice de entrada da aresta de que o pedaço saiu. */
    from: number;
  }
  const all: Part[] = [];
  edges.forEach((e, i) => {
    const pieces = splitMany(e.seg, cuts[i]!);
    for (const piece of pieces) {
      if (removed[i]!.some((r) => piece.t0 >= r.lo - 1e-6 && piece.t1 <= r.hi + 1e-6)) continue;
      const common = contacts[i]!.find((c) => Math.abs(c.t0 - piece.t0) < 1e-9 && Math.abs(c.t1 - piece.t1) < 1e-9);
      const seg = common ? lineSeg(common.p0, common.p1) : piece.seg;
      if (seg.line && samePoint(seg.a, seg.b)) continue;
      all.push({ edge: seg === e.seg ? e : { ...e, seg }, moved: isMoved[i]!, cut: pieces.length > 1, from: source[i]! });
    }
  });
  // Pedaços com a mesma geometria, um deles de aresta remodelada: fica o da remodelada (como as formas encostadas da fusão) e, entre duas
  // remodeladas, o primeiro. Duas paradas iguais o remodelar não toca.
  const beats = (q: Part, p: Part, qFirst: boolean) => (q.moved || p.moved) && (q.moved !== p.moved ? q.moved : qFirst) && sameGeometry(q.edge.seg, p.edge.seg);
  const parts = all.filter((p, k) => !all.some((q, n) => n !== k && beats(q, p, n < k)));

  const cutShape: Shape = { edges: parts.map((p) => p.edge) };
  const recolored = recolorRegions(cutShape, new Set(parts.flatMap((p, k) => (p.moved ? [k] : []))));
  // O que o repintar deixou sem separar nada e o remodelar não tocou (nem a aresta, nem as cores dos lados) continua, como a fusão faz com o de fora da caixa.
  const keep = new Set<number>();
  parts.forEach((p, k) => {
    const [before, after] = [cutShape.edges[k]!, recolored.edges[k]!];
    if (!p.moved && !p.cut && !before.stroke && sameFill(before.left, before.right) && sameFill(after.left, before.left) && sameFill(after.right, before.right)) keep.add(k);
  });
  return { shape: recolored, origin: parts.map((p) => p.from), keep };
}

/** O soltar do remodelar: as arestas no lugar novo e a conta do original (`settleReshape`). Puro. */
export function finishReshape(base: Shape, target: ReshapeTarget, delta: Point): Shape {
  const { shape, moved } = reshapedEdges(base, target, delta);
  return settleReshape(shape, moved);
}
