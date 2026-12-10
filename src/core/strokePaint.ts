// Caminhos de traço de uma forma, agrupados por estilo para pintar.
import type { Point } from './geometry';
import { pointKey, sameStroke, type Edge, type Shape, type Stroke } from './shape';

export interface StrokeChain {
  /** As arestas no sentido da cadeia (cópias viradas quando preciso). */
  edges: Edge[];
  /** O índice em `shape.edges` de cada aresta de `edges`, na mesma ordem. */
  indices: number[];
  closed: boolean;
}

/**
 * Arestas com traço encadeadas em caminhos: o original aplica o Join entre arestas que se encontram num
 * vértice onde só as duas têm traço, e com o mesmo traço (mesmo vindas de linhas desenhadas separadas);
 * nos cruzamentos, pontas soltas e mudanças de traço o caminho acaba e vale o Cap.
 */
export function strokeChains(shape: Shape): StrokeChain[] {
  return edgeChains(shape, (e) => !!e.stroke, (a, b) => sameStroke(a.stroke, b.stroke));
}

/**
 * O encadeamento de strokeChains para qualquer escolha de arestas (a guia usa todas): `pick` diz quais entram e `joins` se duas continuam a
 * mesma cadeia num vértice de 2 pontas. Vértice de 1 ou 3+ pontas termina a cadeia. Abertas primeiro, depois os laços.
 */
export function edgeChains(shape: Shape, pick: (e: Edge) => boolean, joins: (a: Edge, b: Edge) => boolean): StrokeChain[] {
  const strokedIndex: number[] = [];
  const stroked = shape.edges.filter((e, i) => {
    const on = pick(e);
    if (on) strokedIndex.push(i);
    return on;
  });
  const at = new Map<string, number[]>();
  stroked.forEach((e, i) => {
    for (const p of [e.seg.a, e.seg.b]) at.set(pointKey(p), [...(at.get(pointKey(p)) ?? []), i]);
  });
  /** A outra aresta que continua o caminho no vértice p, se houver. */
  const next = (i: number, p: Point): number | undefined => {
    const list = at.get(pointKey(p))!;
    if (list.length !== 2 || list[0] === list[1]) return undefined;
    const k = list[0] === i ? list[1]! : list[0]!;
    return joins(stroked[k]!, stroked[i]!) ? k : undefined;
  };
  const orient = (e: Edge, from: Point): Edge => (pointKey(e.seg.a) === pointKey(from) ? e : { ...e, seg: { ...e.seg, a: e.seg.b, b: e.seg.a } });
  const used = new Set<number>();
  const chains: StrokeChain[] = [];
  const walk = (start: number, from: Point) => {
    let edges: Edge[] = [];
    let indices: number[] = [];
    const flipped: boolean[] = [];
    let i: number | undefined = start;
    let p = from;
    while (i !== undefined && !used.has(i)) {
      used.add(i);
      const e = orient(stroked[i]!, p);
      flipped.push(e !== stroked[i]);
      edges.push(e);
      indices.push(strokedIndex[i]!);
      p = e.seg.b;
      i = next(i, p);
    }
    const closed = i !== undefined && pointKey(p) === pointKey(edges[0]!.seg.a);
    // O padrão do traço é ancorado no fim da cadeia, então o sentido importa. Cadeia aberta com todas as arestas
    // guardadas no mesmo sentido segue esse sentido (o original guarda assim); com sentidos misturados fica o de sempre.
    if (!closed && flipped.length > 0 && flipped.every(Boolean)) {
      edges = edges.map((e) => ({ ...e, seg: { ...e.seg, a: e.seg.b, b: e.seg.a } })).reverse();
      indices = indices.reverse();
    }
    chains.push({ edges, indices, closed });
  };
  // Primeiro os caminhos abertos, a partir de uma ponta; o que sobrar são laços fechados.
  stroked.forEach((e, i) => {
    if (used.has(i)) return;
    if (next(i, e.seg.a) === undefined) walk(i, e.seg.a);
    else if (next(i, e.seg.b) === undefined) walk(i, e.seg.b);
  });
  stroked.forEach((e, i) => !used.has(i) && walk(i, e.seg.a));
  return chains;
}

export interface StrokeBatch {
  stroke: Stroke;
  chains: StrokeChain[];
}

/**
 * Os caminhos de traço agrupados por estilo (sameStroke): cada lote é pintado de uma vez só, então cantos, junções e
 * cruzamentos do mesmo estilo não escurecem com alfa. Ordem dos lotes: a da primeira
 * aresta de cada estilo em `shape.edges` (o estilo da forma fundida por último fica por cima: vermelho × azul).
 */
export function strokeBatches(shape: Shape): StrokeBatch[] {
  const batches: StrokeBatch[] = [];
  for (const chain of strokeChains(shape)) {
    const stroke = chain.edges[0]!.stroke!;
    let batch = batches.find((b) => sameStroke(b.stroke, stroke));
    if (!batch) batches.push((batch = { stroke, chains: [] }));
    batch.chains.push(chain);
  }
  const first = (b: StrokeBatch) => shape.edges.findIndex((e) => e.stroke && sameStroke(e.stroke, b.stroke));
  return batches.map((b) => [first(b), b] as const).sort((x, y) => x[0] - y[0]).map(([, b]) => b);
}
