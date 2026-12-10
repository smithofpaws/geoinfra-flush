import { describe, expect, it } from 'vitest';
import { deepFreeze } from './deepFreeze';

describe('deepFreeze (movido do harness do MCP)', () => {
  it('congela o objeto e tudo o que ele alcança: lista, objeto aninhado e Map', () => {
    const inner = { n: [1, 2, { k: 3 }] };
    const map = new Map<string, { v: number }>([['a', { v: 1 }]]);
    const root = { inner, map, list: [inner] };
    deepFreeze(root);
    expect(Object.isFrozen(root)).toBe(true);
    expect(Object.isFrozen(inner)).toBe(true);
    expect(Object.isFrozen(inner.n)).toBe(true);
    expect(Object.isFrozen(inner.n[2])).toBe(true);
    expect(Object.isFrozen(map.get('a'))).toBe(true);
    expect(() => {
      (inner.n as number[]).push(4);
    }).toThrow(TypeError);
  });

  it('o typed array fica (um não vazio não congela) e o que já estava congelado não é percorrido de novo', () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const frozenInside = Object.freeze({ deep: { x: 1 } });
    const root = { bytes, frozenInside };
    deepFreeze(root);
    expect(Object.isFrozen(root)).toBe(true);
    expect(Object.isFrozen(bytes)).toBe(false);
    // O filho de um objeto já congelado não é visitado: continua solto (a regra que torna a chamada barata no estado do editor).
    expect(Object.isFrozen(frozenInside.deep)).toBe(false);
  });

  it('é iterativo: uma lista encadeada de 100.000 níveis não estoura a pilha, e valor que não é objeto passa', () => {
    type Node = { next: Node | null };
    let head: Node = { next: null };
    for (let i = 0; i < 100_000; i++) head = { next: head };
    expect(() => deepFreeze(head)).not.toThrow();
    expect(Object.isFrozen(head)).toBe(true);
    expect(() => {
      deepFreeze(null);
      deepFreeze(7);
      deepFreeze('texto');
      deepFreeze(undefined);
    }).not.toThrow();
  });
});
