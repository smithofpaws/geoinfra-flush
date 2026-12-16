// Fecha o preenchimento que ficou aberto numa cunha fina (K31 e K33).
//
// Um pedaço de 1 twip entre dois cortes vizinhos (uma curva tangente a uma reta cruza várias vezes a menos de um twip) tem o lado decidido por uma amostra que cai
// de qualquer lado da cunha; o resultado é um vértice onde entram e saem lados em número diferente. Aqui o lado se decide pela conta que o motor garante: em cada
// vértice, cada preenchimento tem tantos lados saindo quanto chegando (o direito corre de a para b, o esquerdo de b para a). Onde a conta não fecha, o desequilíbrio
// é levado por um caminho de pedaços minúsculos até um vértice que tem o desequilíbrio oposto, e cada pedaço do caminho troca de lado ou some.

import { paintKey, sameFill, type Edge, type Fill } from './shape';
import { splitMany, type Piece, type Point } from './geometry';
import { spendWork, workBudgetActive } from './workBudget';

/** A corda (px) até onde um pedaço conta como minúsculo: dois twips, com folga. */
const TINY = 0.1;

const vertexKey = (p: Point): string => `${Math.round(p[0] * 40)},${Math.round(p[1] * 40)}`;

const tiny = (e: Edge): boolean => Math.hypot(e.seg.b[0] - e.seg.a[0], e.seg.b[1] - e.seg.a[1]) <= TINY && Math.hypot(e.seg.c[0] - e.seg.a[0], e.seg.c[1] - e.seg.a[1]) <= TINY;

/** O fluxo do preenchimento `key` na aresta, no sentido de a para b: +1 se ele está à direita, −1 se à esquerda, 0 nos outros casos. */
function flowOf(e: Edge, key: string): number {
  return (e.right && paintKey(e.right) === key ? 1 : 0) - (e.left && paintKey(e.left) === key ? 1 : 0);
}

/** A aresta depois de somar `d` (±1) ao fluxo de `paint`, ou null se isso mudaria a cor de outro lado (só se pinta lado vazio). */
function withFlow(e: Edge, paint: Fill, key: string, d: number): Edge | null {
  const f = flowOf(e, key);
  const bothSame = e.right !== null && e.left !== null && paintKey(e.right) === key && paintKey(e.left) === key;
  if (bothSame) return null;
  if (f === 1 && d === -1) return { ...e, right: null };
  if (f === -1 && d === 1) return { ...e, left: null };
  if (f === 0 && d === 1 && e.right === null) return { ...e, right: paint };
  if (f === 0 && d === -1 && e.left === null) return { ...e, left: paint };
  return null;
}

/** A corda (px) até onde uma aresta direta entre dois vértices abertos conta como lente fina (K36): meio twip de espessura num trecho de até 1,5 px. */
const LENS_CHORD = 1.5;

/**
 * A aresta direta que leva o desequilíbrio de `start` (sobra de saída) a um vértice com a sobra oposta, com a corda e o controle até `LENS_CHORD` da ponta a e que `withFlow` aceita
 * (só tira o preenchimento do lado que leva o fluxo errado ou pinta lado vazio). Várias: a de corda menor. A curva do K36 e a curva vizinha quase coincidem (uma lente de meio twip),
 * e a amostra lateral de 0,004 px cai fora dela: o pedaço ficou com o lado errado, entre dois vértices a 1 px um do outro, longe do que a busca de pedaços minúsculos alcança.
 */
function lensEdge(work: readonly Edge[], start: string, net: ReadonlyMap<string, number>, key: string, paint: Fill): { edge: number; goal: string; fixed: Edge } | null {
  let best: { edge: number; goal: string; fixed: Edge } | null = null;
  let bestChord = Infinity;
  spendWork(Math.ceil(work.length / 4));
  work.forEach((e, i) => {
    const chord = Math.hypot(e.seg.b[0] - e.seg.a[0], e.seg.b[1] - e.seg.a[1]);
    if (chord > LENS_CHORD || chord >= bestChord || Math.hypot(e.seg.c[0] - e.seg.a[0], e.seg.c[1] - e.seg.a[1]) > LENS_CHORD) return;
    const [ka, kb] = [vertexKey(e.seg.a), vertexKey(e.seg.b)];
    if (ka !== start && kb !== start) return;
    const forward = ka === start;
    const goal = forward ? kb : ka;
    if (goal === start || (net.get(goal) ?? 0) >= 0) return;
    const g = forward ? flowOf(e, key) : -flowOf(e, key);
    if (g < 0) return;
    const fixed = withFlow(e, paint, key, forward ? -1 : 1);
    if (!fixed) return;
    // A lente é a fronteira entre duas regiões: depois da troca a aresta continua com um preenchimento do outro lado. A aresta que ficaria nua (as pontas de um Ragged, por exemplo) é
    // geometria de verdade, não lente, e seu desequilíbrio é o que a conversão deixa.
    if (fixed.left === null && fixed.right === null) return;
    best = { edge: i, goal, fixed };
    bestChord = chord;
  });
  return best;
}

/** As arestas com os preenchimentos fechando em cada vértice, quando um caminho de pedaços minúsculos dá conta; as que ficam iguais dos dois lados e sem traço somem. */
export function closeSlivers(edges: readonly Edge[]): Edge[] {
  const work = edges.slice();
  const fills = new Map<string, Fill>();
  for (const e of work) {
    if (e.left) fills.set(paintKey(e.left), e.left);
    if (e.right) fills.set(paintKey(e.right), e.right);
  }
  let changed = false;
  for (const [key, paint] of fills) {
    // Cada preenchimento passa pelas arestas duas vezes (o fluxo de cada vértice e o grafo das minúsculas), uma conta simples: a oitava parte de uma unidade por aresta.
    spendWork(Math.ceil(work.length / 8));
    const net = new Map<string, number>();
    const bump = (k: string, n: number): void => void net.set(k, (net.get(k) ?? 0) + n);
    for (const e of work) {
      const f = flowOf(e, key);
      if (f === 0) continue;
      bump(vertexKey(f > 0 ? e.seg.a : e.seg.b), 1);
      bump(vertexKey(f > 0 ? e.seg.b : e.seg.a), -1);
    }
    const open = [...net].filter(([, n]) => n !== 0);
    if (open.length === 0) continue;
    // Só as arestas minúsculas entram no grafo (e só se o desequilíbrio existe).
    const at = new Map<string, number[]>();
    work.forEach((e, i) => {
      if (!tiny(e)) return;
      for (const k of [vertexKey(e.seg.a), vertexKey(e.seg.b)]) at.set(k, [...(at.get(k) ?? []), i]);
    });
    for (const [start] of open) {
      while ((net.get(start) ?? 0) > 0) {
        // Busca em largura de `start` (sobra de saída) até um vértice com sobra de chegada; passar de x para y por uma aresta tira 1 do fluxo x → y.
        const from = new Map<string, { prev: string; edge: number }>();
        const queue = [start];
        let goal: string | null = null;
        for (let q = 0; q < queue.length && goal === null; q++) {
          const x = queue[q]!;
          spendWork(1 + (at.get(x)?.length ?? 0));
          for (const i of at.get(x) ?? []) {
            const e = work[i]!;
            const forward = vertexKey(e.seg.a) === x;
            const y = vertexKey(forward ? e.seg.b : e.seg.a);
            if (y === x || y === start || from.has(y)) continue;
            const g = forward ? flowOf(e, key) : -flowOf(e, key);
            if (g < 0 || !withFlow(e, paint, key, forward ? -1 : 1)) continue;
            from.set(y, { prev: x, edge: i });
            if ((net.get(y) ?? 0) < 0) {
              goal = y;
              break;
            }
            queue.push(y);
          }
        }
        if (goal === null) {
          // Sem caminho de pedaços minúsculos: uma aresta direta e curta até um vértice com a sobra oposta (a lente fina do K36).
          const lens = lensEdge(work, start, net, key, paint);
          if (!lens) break;
          work[lens.edge] = lens.fixed;
          bump(start, -1);
          bump(lens.goal, 1);
          changed = true;
          continue;
        }
        for (let y = goal; y !== start; ) {
          const { prev, edge } = from.get(y)!;
          const e = work[edge]!;
          work[edge] = withFlow(e, paint, key, vertexKey(e.seg.a) === prev ? -1 : 1)!;
          y = prev;
        }
        bump(start, -1);
        bump(goal, 1);
        changed = true;
      }
    }
  }
  return changed ? work.filter((e) => e.stroke || !sameFill(e.left, e.right)) : work;
}

/** A reta (ou a curva achatada pela grade num segmento reto) do pedaço: o pedaço sem curvatura e de comprimento positivo. */
function straight(p: Piece): boolean {
  const { a, b, c, line } = p.seg;
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (len < 1e-9) return false;
  if (line) return true;
  const off = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / len;
  const along = ((c[0] - a[0]) * (b[0] - a[0]) + (c[1] - a[1]) * (b[1] - a[1])) / (len * len);
  return off <= 1e-6 && along >= 0 && along <= 1;
}

/**
 * Parte os pedaços retos que se sobrepõem em parte na mesma reta, nas pontas um do outro (K34). Um pedaço de curva que a grade de twips achata sobre uma aresta
 * reta (a cauda de 0,35 px de uma curva rasa que chega ao canto) fica deitado sobre ela, e sem corte nas pontas os dois não se reconhecem como o mesmo trecho: o trecho comum
 * fica contado duas vezes, com os lados em sentidos opostos, e a fusão seguinte o trata como cobertura e apaga a aresta inteira. Com o corte, o trecho comum vira dois pedaços
 * iguais, que a fusão já soma (o que vai e volta pela mesma reta). Só olha pedaços retos; devolve a mesma lista, na mesma ordem, com cada pedaço trocado por seus pedaços.
 *
 * Com `involved` só se cortam os pares em que pelo menos um dos dois é `involved`: o índice por reta recebe só os `involved` e cada pedaço reto consulta o balde próprio,
 * então N retas inteiras escalonadas sobre a mesma reta não pagam o custo dos pares entre si. Nenhum `involved` reto: devolve a lista sem montar índice.
 */
export function splitOverlaps<T extends { piece: Piece }>(items: readonly T[], involved?: (item: T, index: number) => boolean): T[] {
  spendWork(items.length);
  const idx: number[] = [];
  items.forEach((it, i) => straight(it.piece) && idx.push(i));
  if (idx.length < 2) return items.slice();
  const hot = new Set<number>();
  for (const i of idx) if (!involved || involved(items[i]!, i)) hot.add(i);
  if (hot.size === 0) return items.slice();
  const box = (p: Piece): [number, number, number, number] => [Math.min(p.seg.a[0], p.seg.b[0]), Math.min(p.seg.a[1], p.seg.b[1]), Math.max(p.seg.a[0], p.seg.b[0]), Math.max(p.seg.a[1], p.seg.b[1])];
  const boxes = new Map<number, [number, number, number, number]>(idx.map((i) => [i, box(items[i]!.piece)]));
  const TOL = 1e-6;
  const cutsOf = new Map<number, { t: number; point: Point }[]>();
  // Cada pedaço cortado pelas pontas do outro, se este cai sobre a mesma reta (as duas pontas dele a até TOL dela).
  const cutBy = (i: number, j: number): void => {
    const { a, b } = items[i]!.piece.seg;
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const len2 = dx * dx + dy * dy;
    const len = Math.sqrt(len2);
    const bi = boxes.get(i)!;
    const bj = boxes.get(j)!;
    if (bj[0] > bi[2] + TOL || bj[2] < bi[0] - TOL || bj[1] > bi[3] + TOL || bj[3] < bi[1] - TOL) return;
    const other = items[j]!.piece.seg;
    const dist = (q: Point): number => Math.abs(dx * (q[1] - a[1]) - dy * (q[0] - a[0])) / len;
    if (dist(other.a) > TOL || dist(other.b) > TOL) return;
    for (const q of [other.a, other.b]) {
      const t = ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / len2;
      if (t * len <= TOL || (1 - t) * len <= TOL) continue;
      const list = cutsOf.get(i) ?? [];
      list.push({ t, point: q });
      cutsOf.set(i, list);
    }
  };
  // Índice por reta: só pedaços na mesma reta se cortam, então cada um entra no balde (ângulo, distância à origem) quantizado e nos 8 vizinhos (a folga cobre a quantização;
  // o teste exato fica em `cutBy`). Perto da vertical o ângulo dá a volta (a direção canônica troca de sinal e a distância também): entra também pelo espelho.
  const W_ANGLE = 1e-3;
  const W_DIST = 1e-2;
  const buckets = new Map<string, number[]>();
  const ownKey = new Map<number, string>();
  const put = (key: string, i: number): void => {
    const list = buckets.get(key);
    if (list) list.push(i);
    else buckets.set(key, [i]);
  };
  const spread = (i: number, theta: number, d: number): void => {
    const [ka, kd] = [Math.floor(theta / W_ANGLE), Math.floor(d / W_DIST)];
    for (let u = -1; u <= 1; u++) for (let v = -1; v <= 1; v++) put(`${ka + u},${kd + v}`, i);
  };
  for (const i of idx) {
    const { a, b } = items[i]!.piece.seg;
    let [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    if (dx < 0 || (dx === 0 && dy < 0)) [dx, dy] = [-dx, -dy];
    const len = Math.hypot(dx, dy);
    const theta = Math.atan2(dy, dx); // (-pi/2, pi/2]
    const d = (dx * a[1] - dy * a[0]) / len;
    ownKey.set(i, `${Math.floor(theta / W_ANGLE)},${Math.floor(d / W_DIST)}`);
    // Quem não é `involved` entra só no balde próprio; os `involved` se espalham pelos vizinhos e o encontram lá.
    if (!hot.has(i)) {
      put(ownKey.get(i)!, i);
      continue;
    }
    spread(i, theta, d);
    if (theta > Math.PI / 2 - 2 * W_ANGLE) spread(i, theta - Math.PI, -d);
    else if (theta < -Math.PI / 2 + 2 * W_ANGLE) spread(i, theta + Math.PI, -d);
  }
  for (const [key, list] of buckets) {
    if (list.length < 2 || !list.some((i) => hot.has(i))) continue;
    // Varredura ao longo do eixo dominante: no balde os pedaços estão (quase) na mesma reta, então o intervalo no eixo decide quem se sobrepõe.
    const first = boxes.get(list[0]!)!;
    const ax = first[2] - first[0] >= first[3] - first[1] ? 0 : 1;
    const sorted = [...list].sort((p, q) => boxes.get(p)![ax]! - boxes.get(q)![ax]!);
    for (let x = 0; x < sorted.length; x++) {
      const p = sorted[x]!;
      const hi = boxes.get(p)![ax + 2]! + TOL;
      // Os pares que o laço de dentro vai olhar (os até onde o intervalo de p chega), contados antes de olhá-los; sem medidor ativo a contagem não roda.
      if (workBudgetActive()) {
        let reach = x + 1;
        while (reach < sorted.length && boxes.get(sorted[reach]!)![ax]! <= hi) reach++;
        spendWork(reach - x);
      }
      for (let y = x + 1; y < sorted.length; y++) {
        const q = sorted[y]!;
        if (boxes.get(q)![ax]! > hi) break;
        // O par é tratado uma vez só: no balde próprio do que não é `involved` (o outro se espalha até lá) ou, com os dois `involved`, do de menor índice. Dois que não são
        // `involved` não se cortam.
        if (!hot.has(p) && !hot.has(q)) continue;
        const owner = hot.has(p) && hot.has(q) ? Math.min(p, q) : hot.has(p) ? q : p;
        if (ownKey.get(owner) !== key) continue;
        cutBy(p, q);
        cutBy(q, p);
      }
    }
  }
  if (cutsOf.size === 0) return items.slice();
  const out: T[] = [];
  items.forEach((it, i) => {
    const cuts = cutsOf.get(i);
    if (!cuts) return void out.push(it);
    const span = it.piece.t1 - it.piece.t0;
    for (const sub of splitMany(it.piece.seg, cuts)) out.push({ ...it, piece: { seg: sub.seg, t0: it.piece.t0 + span * sub.t0, t1: it.piece.t0 + span * sub.t1 } });
  });
  return out;
}
