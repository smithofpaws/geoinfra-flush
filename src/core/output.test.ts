import { describe, expect, it } from 'vitest';
import { appendOutput, OUTPUT_LINE_LIMIT } from './output';

describe('output', () => {
  it('appendOutput junta e guarda as últimas OUTPUT_LINE_LIMIT', () => {
    expect(OUTPUT_LINE_LIMIT).toBe(1000);
    const empty: readonly string[] = [];
    expect(appendOutput(empty, ['a', 'b'])).toEqual(['a', 'b']);
    expect(appendOutput(['a'], ['b', 'c'])).toEqual(['a', 'b', 'c']);
    // Sem nada a somar, o mesmo objeto (o React não redesenha).
    const lines = ['a', 'b'];
    expect(appendOutput(lines, [])).toBe(lines);
    // Não muda o que recebe.
    const added = ['c'];
    appendOutput(lines, added);
    expect(lines).toEqual(['a', 'b']);
    expect(added).toEqual(['c']);
    // O teto: as mais antigas saem primeiro, a mais nova fica embaixo.
    const many = Array.from({ length: OUTPUT_LINE_LIMIT }, (_, i) => `linha ${i}`);
    const full = appendOutput(many, ['nova 1', 'nova 2']);
    expect(full).toHaveLength(OUTPUT_LINE_LIMIT);
    expect(full[0]).toBe('linha 2');
    expect(full.slice(-2)).toEqual(['nova 1', 'nova 2']);
    expect(appendOutput(many, Array.from({ length: 5000 }, (_, i) => `x${i}`))).toHaveLength(OUTPUT_LINE_LIMIT);
    expect(appendOutput(many, Array.from({ length: 5000 }, (_, i) => `x${i}`)).at(-1)).toBe('x4999');
    // O limite é um parâmetro (os testes e os outros painéis usam um menor).
    expect(appendOutput(['a', 'b', 'c'], ['d'], 2)).toEqual(['c', 'd']);
    expect(appendOutput(['a', 'b', 'c'], ['d'], 10)).toEqual(['a', 'b', 'c', 'd']);
  });
});
