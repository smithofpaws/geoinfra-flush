import { describe, expect, it } from 'vitest';
import { lineSeg } from './geometry';
import { lineShape, mergeShapes, rectangleShape } from './shape';
import { strokeBatches, strokeChains } from './strokePaint';

describe('strokePaint', () => {
  it('strokeChains: o retângulo é um caminho fechado de 4 arestas', () => {
    const r = rectangleShape({ left: 0, top: 0, right: 10, bottom: 10 }, null, { color: '#000000', thickness: 1 });
    const chains = strokeChains(r);
    expect(chains).toHaveLength(1);
    expect(chains[0]!.closed).toBe(true);
    expect(chains[0]!.edges).toHaveLength(4);
  });

  it('strokeBatches: um lote por estilo com todos os caminhos dele', () => {
    const s = { color: '#0000ff80', thickness: 4 };
    // Duas retas que se cruzam: vários caminhos (o cruzamento quebra), um só lote.
    const cross = mergeShapes(lineShape([0, 50], [100, 50], s), lineShape([50, 0], [50, 100], s));
    const batches = strokeBatches(cross);
    expect(batches).toHaveLength(1);
    expect(batches[0]!.chains.length).toBeGreaterThan(1);
    expect(batches[0]!.stroke).toEqual(s);
  });

  it('strokeBatches: o estilo fundido por último vem depois (vermelho × azul)', () => {
    const red = { color: '#ff000080', thickness: 4 };
    const blue = { color: '#0000ff80', thickness: 4 };
    const shape = mergeShapes(lineShape([0, 50], [100, 50], red), lineShape([50, 0], [50, 100], blue));
    const batches = strokeBatches(shape);
    expect(batches.map((b) => b.stroke.color)).toEqual(['#ff000080', '#0000ff80']);
  });

  const black = { color: '#000000', thickness: 1 };
  const edgeOf = (a: [number, number], b: [number, number]) => ({ seg: lineSeg(a, b), left: null, right: null, stroke: black });

  it('sentido: cadeia no mesmo sentido segue o guardado', () => {
    // Guardadas de ponta com cauda: (0,0)->(10,0)->(10,10). A cadeia sai do primeiro ponto e acaba no último.
    const forward = { edges: [edgeOf([0, 0], [10, 0]), edgeOf([10, 0], [10, 10])] };
    expect(strokeChains(forward)[0]!.edges.map((e) => [e.seg.a, e.seg.b])).toEqual([[[0, 0], [10, 0]], [[10, 0], [10, 10]]]);
    // O mesmo caminho guardado ao contrário, inteiro: a cadeia o devolve no sentido guardado (começa em (10,10)).
    const backward = { edges: [edgeOf([10, 10], [10, 0]), edgeOf([10, 0], [0, 0])] };
    const c = strokeChains(backward)[0]!;
    expect(c.edges.map((e) => [e.seg.a, e.seg.b])).toEqual([[[10, 10], [10, 0]], [[10, 0], [0, 0]]]);
    expect(c.indices).toEqual([0, 1]);
  });

  it('sentidos misturados começam pela aresta mais antiga', () => {
    // Duas retas chegando ao mesmo vértice: a mais antiga (índice 0) começa na ponta livre dela.
    const mixed = { edges: [edgeOf([0, 0], [10, 0]), edgeOf([10, 10], [10, 0])] };
    const c = strokeChains(mixed)[0]!;
    expect(c.edges[0]!.seg.a).toEqual([0, 0]);
    expect(c.edges[1]!.seg.b).toEqual([10, 10]);
    expect(c.indices).toEqual([0, 1]);
  });

  it('indices apontam para shape.edges (arestas sem traço ficam de fora)', () => {
    const bare = { seg: lineSeg([50, 50], [60, 60]), left: null, right: null, stroke: null };
    const shape = { edges: [bare, edgeOf([0, 0], [10, 0]), bare, edgeOf([10, 0], [10, 10])] };
    const c = strokeChains(shape)[0]!;
    expect(c.indices).toEqual([1, 3]);
    c.indices.forEach((k, i) => expect(shape.edges[k]!.seg.a).toEqual(c.edges[i]!.seg.a));
  });

  it('laço fechado começa na aresta de menor índice, no sentido dela', () => {
    const r = rectangleShape({ left: 0, top: 0, right: 10, bottom: 10 }, null, black);
    const c = strokeChains(r)[0]!;
    expect(c.indices[0]).toBe(0);
    expect(c.edges[0]!.seg.a).toEqual(r.edges[0]!.seg.a);
  });
});
