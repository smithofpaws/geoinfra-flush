// Formas que se cruzam consigo mesmas (lápis e pincel): antes de fundir com o desenho, a forma nova
// precisa estar no modelo do original, com as arestas divididas nos cruzamentos e um preenchimento
// coerente de cada lado.

import { CURVE_PAIR_WORK, areaTerm, crossingsAtY, hullBox, type Box, intersect, pointAt, quantize, reverse, samePoint, sameGeometry, snappedOnto, splitMany, tangentAt, type Point, type Segment } from './geometry';
import { closeSlivers } from './sliverRepair';
import { spendWork } from './workBudget';
import { joinCollinear, mergeShapes, sameFill, sideSamples, type Edge, type Fill, type Shape, type Stroke } from './shape';

type Cut = { t: number; point: Point };

/**
 * Divide cada segmento onde cruza ou encosta nos outros, com os pontos na grade `grid` (padrão:
 * `quantize`, o twip). Os controles das curvas divididas não vão para a grade.
 */
export function splitAtCrossings(segs: readonly Segment[], grid: (p: Point) => Point = quantize): { seg: Segment; from: number; t: number }[] {
  const cuts: Cut[][] = segs.map(() => []);
  const boxes = segs.map(hullBox);
  for (let i = 0; i < segs.length; i++) {
    spendWork(segs.length - i - 1);
    for (let j = i + 1; j < segs.length; j++) {
      const p = boxes[i]!;
      const q = boxes[j]!;
      if (p.maxX < q.minX || q.maxX < p.minX || p.maxY < q.minY || q.maxY < p.minY) continue;
      spendWork(segs[i]!.line && segs[j]!.line ? 1 : CURVE_PAIR_WORK);
      for (const hit of intersect(segs[i]!, segs[j]!)) {
        const point = grid(hit.point);
        cuts[i]!.push({ t: hit.t1, point });
        cuts[j]!.push({ t: hit.t2, point });
      }
    }
  }
  snapToCuts(segs, boxes, cuts, ON_SEGMENT);
  return segs.flatMap((s, from) =>
    splitMany(s, cuts[from]!)
      .filter((piece) => !(piece.seg.line && piece.seg.a[0] === piece.seg.b[0] && piece.seg.a[1] === piece.seg.b[1]))
      .map((piece) => ({ seg: piece.seg, from, t: (piece.t0 + piece.t1) / 2 })),
  );
}

/** A distância (px) até onde um terceiro segmento conta como "em cima" do ponto de corte: só o que passa exatamente por ele (a folga da fusão, `SNAP`, cortaria a cunha fina de outro jeito: K10 e K12). */
const ON_SEGMENT = 1e-6;

/**
 * O ponto de corte levado para a grade pode cair em cima de um terceiro segmento que o cruzamento exato não tocou (uma curva que chega tangente a uma reta cruza a 1 twip do vértice e o
 * arredondamento a põe sobre a reta): o segmento que passa por ele, dentro do trecho, é cortado ali também (a junção em T, `snappedOnto`), senão o corte fica com um lado só e o
 * preenchimento não fecha (K26).
 */
function snapToCuts(segs: readonly Segment[], boxes: readonly Box[], cuts: Cut[][], snap: number): void {
  const points = new Map<string, Point>();
  for (const list of cuts) for (const c of list) points.set(`${c.point[0]},${c.point[1]}`, c.point);
  if (points.size === 0) return;
  // Os pontos de corte numa grade de células: cada segmento só olha os pontos das células por onde passa (uma amostra a cada `CELL / 4` ao longo dele, com as vizinhas),
  // e não todos os pontos de corte (com N segmentos que se cruzam são ~N² pontos, e o laço de todos contra todos era cúbico).
  const cells = new Map<string, [string, Point][]>();
  const cellOf = (v: number): number => Math.floor(v / CELL);
  for (const [key, p] of points) {
    const id = `${cellOf(p[0])},${cellOf(p[1])}`;
    const list = cells.get(id);
    if (list) list.push([key, p]);
    else cells.set(id, [[key, p]]);
  }
  for (let k = 0; k < segs.length; k++) {
    const s = segs[k]!;
    const b = boxes[k]!;
    const legs = Math.hypot(s.c[0] - s.a[0], s.c[1] - s.a[1]) + Math.hypot(s.b[0] - s.c[0], s.b[1] - s.c[1]);
    // Curva: a velocidade passa de 2 vezes a maior perna, então a amostra por parâmetro nunca deixa um vão maior que `CELL / 4` de arco.
    const steps = s.line ? Math.ceil(legs / (CELL / 4)) + 1 : Math.ceil((8 * legs) / CELL) + 1;
    const own = new Set(cuts[k]!.map((c) => `${c.point[0]},${c.point[1]}`));
    const test = (key: string, p: Point): void => {
      if (own.has(key) || p[0] < b.minX - snap || p[0] > b.maxX + snap || p[1] < b.minY - snap || p[1] > b.maxY + snap) return;
      const on = snappedOnto(s, p, snap);
      if (on) cuts[k]!.push({ t: on.t, point: p });
    };
    // O que o segmento vai olhar: todos os pontos, ou as nove células de cada passo da amostra.
    spendWork(1 + Math.min(steps * 9, points.size));
    // Segmento mais longo que o número de pontos (curva de 100.000 px): olhar todos os pontos custa menos que andar nele de ponta a ponta.
    if (steps * 9 >= points.size) {
      for (const [key, p] of points) test(key, p);
      continue;
    }
    const tried = new Set<string>();
    const visited = new Set<string>();
    for (let n = 0; n <= steps; n++) {
      const at = pointAt(s, n / steps);
      const [cx, cy] = [cellOf(at[0]), cellOf(at[1])];
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const id = `${cx + dx},${cy + dy}`;
          if (visited.has(id)) continue;
          visited.add(id);
          for (const [key, p] of cells.get(id) ?? []) {
            if (tried.has(key)) continue;
            tried.add(key);
            test(key, p);
          }
        }
      }
    }
  }
}

/** O lado (px) das células do índice de pontos de corte de `snapToCuts`. */
const CELL = 4;

/** Arestas de uma forma divididas onde se cruzam entre si (um traço de lápis que passa por cima dele mesmo). */
export function splitSelfCrossings(shape: Shape): Shape {
  const pieces = splitAtCrossings(shape.edges.map((e) => e.seg));
  return { edges: pieces.map(({ seg, from }) => ({ ...shape.edges[from]!, seg })) };
}

/**
 * Número de voltas dos laços em torno de p, com a convenção do Flush (preenchimento à direita, sentido
 * horário na tela = +1): soma do sentido de cada cruzamento de um raio para a direita.
 */
export function windingNumber(segs: readonly Segment[], p: Point, boxes: readonly Box[] = segs.map(hullBox)): number {
  const y = p[1] + 1.37e-6;
  let w = 0;
  segs.forEach((s, i) => {
    const b = boxes[i]!;
    if (b.maxX <= p[0] || y < b.minY || y > b.maxY) return;
    for (const t of crossingsAtY(s, y)) {
      if (pointAt(s, t)[0] <= p[0]) continue;
      const dy = tangentAt(s, t)[1];
      if (dy !== 0) w += dy > 0 ? 1 : -1;
    }
  });
  return w;
}

/**
 * As amostras dos lados do pedaço `piece` (cortado de `original` no parâmetro `t`). Num pedaço de 1 ou 2 twips (uma cunha fina: a curva cruza a reta junto do vértice) a distância
 * lateral de `sideSamples` passa da espessura da cunha e a amostra cai do outro lado dela, deixando o laço aberto (K26, K27, K30, K31); ela encolhe com o comprimento do pedaço.
 */
function pieceSamples(original: Segment, t: number, piece: Segment): { mid: Point; left: Point; right: Point } {
  const length = Math.hypot(piece.b[0] - piece.a[0], piece.b[1] - piece.a[1]);
  return sideSamples(original, t, Math.min(SLIVER_EPS, Math.max(length * SLIVER_EPS_PER_LENGTH, SLIVER_EPS_MIN)));
}

/** O controle também perto: um pedaço de corda curta de uma curva longa (a ponta de um laço que volta) não é um trecho de 1 twip. */
function isTinyChord(g: Segment): boolean {
  return Math.hypot(g.b[0] - g.a[0], g.b[1] - g.a[1]) <= TINY_CHORD && Math.hypot(g.c[0] - g.a[0], g.c[1] - g.a[1]) <= TINY_CHORD * 2;
}

/**
 * Dois pedaços de 1 twip (ou menos) com as mesmas pontas, em qualquer sentido, são o mesmo trecho de borda: duas curvas quase coincidentes (tangentes a menos de 0,01 px) se cortam várias vezes
 * numa fila de pedaços de 1 twip, e cada pedaço sai das duas com um controle um pouco diferente (`sameGeometry` não os iguala), deixando o trecho duas vezes e o laço aberto (K30).
 */
function sameTinyEnds(s: Segment, t: Segment): boolean {
  return (samePoint(s.a, t.a) && samePoint(s.b, t.b)) || (samePoint(s.a, t.b) && samePoint(s.b, t.a));
}

/** Um twip, com folga (px). */
const TINY_CHORD = 0.0501;

const SLIVER_EPS = 0.004;
const SLIVER_EPS_PER_LENGTH = 0.04;
const SLIVER_EPS_MIN = 1e-4;

/**
 * A região de grupos de laços fechados (horários na tela, buracos ao contrário): cada pedaço dividido nos cruzamentos (pontos em `grid`, padrão
 * quantize) fica se `inside` dá resultados diferentes nos dois lados; `inside` recebe o número de voltas de cada grupo na amostra do lado. Trechos
 * iguais de laços diferentes contam uma vez. Forma limpa com `fill` do lado de dentro.
 */
export function regionOfLoops(
  groups: readonly (readonly (readonly Segment[])[])[],
  inside: (windings: readonly number[]) => boolean,
  fill: Fill,
  grid?: (p: Point) => Point,
): Shape {
  const segs = groups.flatMap((g) => g.flat());
  const own = groups.map((g) => g.flat());
  const ownBoxes = own.map((g) => g.map(hullBox));
  const windings = (p: Point): number[] => own.map((g, k) => windingNumber(g, p, ownBoxes[k]));
  const edges: Edge[] = [];
  for (const { seg, from, t } of splitAtCrossings(segs, grid)) {
    // Trechos iguais de laços diferentes (lados que se encostam) contam uma vez só.
    const tinySeg = isTinyChord(seg);
    if (edges.some((e) => sameGeometry(e.seg, seg) || (tinySeg && isTinyChord(e.seg) && sameTinyEnds(e.seg, seg)))) continue;
    const samples = pieceSamples(segs[from]!, t, seg);
    const left = inside(windings(samples.left)) ? fill : null;
    const right = inside(windings(samples.right)) ? fill : null;
    if ((left === null) === (right === null)) continue;
    edges.push({ seg, left, right, stroke: null });
  }
  return joinCollinear({ edges: closeSlivers(edges) });
}

/** Uma camada de `layeredRegionsOfLoops`: o mesmo que um `regionOfLoops` (grupos de laços e o `inside` sobre as voltas de cada grupo), pintada com `fill`. */
export interface LoopLayer {
  readonly groups: readonly (readonly (readonly Segment[])[])[];
  readonly inside: (windings: readonly number[]) => boolean;
  readonly fill: Fill;
}

/** A chave de um segmento sem sentido: o mesmo trecho (mesmas pontas e controle) de laços diferentes cai na mesma. */
function undirectedKey(s: Segment): string {
  const [p, q] = s.a[0] < s.b[0] || (s.a[0] === s.b[0] && s.a[1] <= s.b[1]) ? [s.a, s.b] : [s.b, s.a];
  return s.line ? `L${p}|${q}` : `Q${p}|${q}|${s.c}`;
}

/**
 * Várias regiões de uma vez, a de depois por cima: cada camada é o que `regionOfLoops(groups, inside, fill, grid)` faria, e o resultado é o
 * desenho que sairia de pintar uma por cima da outra (a cor de cima vence, e a mesma cor dos dois lados some), mas numa conta só. Todos os laços
 * de todas as camadas são cortados juntos nos cruzamentos, então o trecho que duas camadas dividem (a borda de dois Insets encaixados) sai com os
 * mesmos pontos de corte nas duas. Fundir as camadas uma a uma deixava esse trecho com cortes diferentes em cada uma (um arredondado para a
 * grade, o outro não), e o desenho saía com preenchimento que não fecha. Forma limpa, sem traço.
 */
export function layeredRegionsOfLoops(layers: readonly LoopLayer[], grid?: (p: Point) => Point): Shape {
  const own = layers.map((l) => l.groups.map((g) => g.flat()));
  const ownBoxes = own.map((groups) => groups.map((g) => g.map(hullBox)));
  const seen = new Set<string>();
  const segs: Segment[] = [];
  for (const group of own) {
    for (const g of group) {
      for (const s of g) {
        const key = undirectedKey(s);
        if (seen.has(key)) continue;
        seen.add(key);
        segs.push(s);
      }
    }
  }
  /** A tinta de cima no ponto: a da última camada que o tem dentro. */
  const fillAt = (p: Point): Fill | null => {
    for (let i = layers.length - 1; i >= 0; i--) {
      const windings = own[i]!.map((g, k) => windingNumber(g, p, ownBoxes[i]![k]));
      if (layers[i]!.inside(windings)) return layers[i]!.fill;
    }
    return null;
  };
  const edges: Edge[] = [];
  for (const { seg, from, t } of splitAtCrossings(segs, grid)) {
    // Trechos iguais de laços diferentes (lados que se encostam) contam uma vez só.
    const tinySeg = isTinyChord(seg);
    if (edges.some((e) => sameGeometry(e.seg, seg) || (tinySeg && isTinyChord(e.seg) && sameTinyEnds(e.seg, seg)))) continue;
    const samples = pieceSamples(segs[from]!, t, seg);
    const left = fillAt(samples.left);
    const right = fillAt(samples.right);
    if (sameFill(left, right)) continue;
    edges.push({ seg, left, right, stroke: null });
  }
  return joinCollinear({ edges: closeSlivers(edges) });
}

/** = regionOfLoops([loops], (w) => w[0] !== 0, fill, grid): a união de laços que podem se sobrepor (regra "nonzero"), cada um horário na tela. */
export function unionOfLoops(loops: Segment[][], fill: Fill, grid?: (p: Point) => Point): Shape {
  return regionOfLoops([loops], (w) => w[0] !== 0, fill, grid);
}

/**
 * O caminho fechado com preenchimento, como o draw_path o entrega: horário na tela (o anti-horário é invertido), preenchimento à direita, como o
 * rectangleShape. O que cruza a si mesmo vira a união dos laços (regra "não nulo") com o traço nas arestas já cortadas. Forma limpa; os segmentos de
 * comprimento zero já ficam fora de `loop` (quem chama os tira). Os cruzamentos vão para o twip.
 */
export function closedPathShape(loop: readonly Segment[], fill: Fill, stroke: Stroke | null): Shape {
  let ring = [...loop];
  const area = ring.reduce((sum, s) => sum + areaTerm(s), 0);
  if (area < 0) ring = ring.reverse().map(reverse);
  const edges = ring.map((seg) => ({ seg, left: null, right: fill, stroke }));
  const crossed = splitSelfCrossings({ edges });
  if (crossed.edges.length === edges.length) return { edges };
  const region = unionOfLoops([ring], fill);
  const outline: Shape = { edges: stroke ? crossed.edges.map((e) => ({ ...e, left: null, right: null })) : [] };
  return outline.edges.length > 0 ? mergeShapes(region, outline) : region;
}
