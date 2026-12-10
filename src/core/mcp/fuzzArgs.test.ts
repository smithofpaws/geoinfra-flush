import { describe, expect, it } from 'vitest';
import { MCP_FUZZ_DEFAULTS, fuzzReplayText, parseFuzzArgs } from './fuzzArgs';

describe('mcp-fuzz: os argumentos', () => {
  it('parseFuzzArgs: --seed, --runs e --length; sem --seed a semente vem do relógio; valor ruim é erro', () => {
    expect(parseFuzzArgs(['--seed', '7', '--runs', '300', '--length', '40'], 123)).toEqual({ seed: 7, runs: 300, length: 40 });
    // Os padrões: 1000 sequências de 60 chamadas.
    expect(parseFuzzArgs(['--seed', '0'], 123)).toEqual({ seed: 0, runs: MCP_FUZZ_DEFAULTS.runs, length: MCP_FUZZ_DEFAULTS.length });
    // Sem --seed: o relógio, dentro dos 31 bits.
    expect(parseFuzzArgs([], 1_700_000_000_123)).toEqual({ seed: 1_700_000_000_123 % 2 ** 31, runs: 1000, length: 60 });
    expect((parseFuzzArgs([], 2 ** 31) as { seed: number }).seed).toBe(0);
    expect(parseFuzzArgs(['--seed', String(2 ** 31 - 1)], 0)).toMatchObject({ seed: 2 ** 31 - 1 });
    // Valor ruim: o texto do erro.
    expect(parseFuzzArgs(['--seed', '-1'], 0)).toBe('--seed pede um inteiro de 0 a 2147483647 (veio -1)');
    expect(parseFuzzArgs(['--seed', String(2 ** 31)], 0)).toBe('--seed pede um inteiro de 0 a 2147483647 (veio 2147483648)');
    expect(parseFuzzArgs(['--seed', '1.5'], 0)).toBe('--seed pede um número inteiro (veio 1.5)');
    expect(parseFuzzArgs(['--runs', '0'], 0)).toBe('--runs pede um inteiro de 1 em diante (veio 0)');
    expect(parseFuzzArgs(['--length', 'x'], 0)).toBe('--length pede um número inteiro (veio x)');
    expect(parseFuzzArgs(['--runs'], 0)).toBe('--runs pede um número inteiro (veio undefined)');
    expect(parseFuzzArgs(['--runs', ' '], 0)).toBe('--runs pede um número inteiro (veio  )');
    expect(parseFuzzArgs(['--depth', '3'], 0)).toBe('opção desconhecida "--depth" (use --seed, --runs e --length)');
  });

  it('fuzzReplayText repete a rodada', () => {
    expect(fuzzReplayText({ seed: 7, runs: 1, length: 60 })).toBe('npm run mcp-fuzz -- --seed 7 --runs 1 --length 60');
    const parsed = parseFuzzArgs(['--seed', '12', '--runs', '5', '--length', '9'], 0) as { seed: number; runs: number; length: number };
    expect(fuzzReplayText(parsed).split(' -- ')[1]!.split(' ')).toEqual(['--seed', '12', '--runs', '5', '--length', '9']);
  });
});
