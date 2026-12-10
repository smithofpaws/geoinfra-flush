import { describe, expect, it } from 'vitest';
import { PROPS_DEFAULTS, parsePropsArgs, propsReplayText, propsStartText } from './propsArgs';

describe('props: os argumentos', () => {
  it('--runs e --seed; sem --seed a semente vem do relógio; opção ou valor ruim dá o texto do erro; o texto de começar tem a semente e o de repetir', () => {
    expect(parsePropsArgs(['--seed', '7', '--runs', '300'], 123)).toEqual({ seed: 7, runs: 300 });
    // O padrão: 1000 casos.
    expect(parsePropsArgs(['--seed', '0'], 123)).toEqual({ seed: 0, runs: PROPS_DEFAULTS.runs });
    expect(PROPS_DEFAULTS.runs).toBe(1000);
    // Sem --seed: o relógio, dentro dos 31 bits.
    expect(parsePropsArgs([], 1_700_000_000_123)).toEqual({ seed: 1_700_000_000_123 % 2 ** 31, runs: 1000 });
    expect((parsePropsArgs([], 2 ** 31) as { seed: number }).seed).toBe(0);
    expect(parsePropsArgs(['--seed', String(2 ** 31 - 1)], 0)).toMatchObject({ seed: 2 ** 31 - 1 });
    // Opção ou valor ruim: o texto do erro (e --length, do mcp-fuzz, não existe aqui).
    expect(parsePropsArgs(['--seed', '-1'], 0)).toBe('--seed pede um inteiro de 0 a 2147483647 (veio -1)');
    expect(parsePropsArgs(['--seed', String(2 ** 31)], 0)).toBe('--seed pede um inteiro de 0 a 2147483647 (veio 2147483648)');
    expect(parsePropsArgs(['--seed', '1.5'], 0)).toBe('--seed pede um número inteiro (veio 1.5)');
    expect(parsePropsArgs(['--runs', '0'], 0)).toBe('--runs pede um inteiro de 1 em diante (veio 0)');
    expect(parsePropsArgs(['--runs', 'x'], 0)).toBe('--runs pede um número inteiro (veio x)');
    expect(parsePropsArgs(['--runs'], 0)).toBe('--runs pede um número inteiro (veio undefined)');
    expect(parsePropsArgs(['--runs', ' '], 0)).toBe('--runs pede um número inteiro (veio  )');
    expect(parsePropsArgs(['--length', '3'], 0)).toBe('opção desconhecida "--length" (use --seed e --runs)');
    // Os textos: o de começar diz a semente antes de rodar; o de repetir traz a semente e o número de casos.
    expect(propsReplayText({ seed: 7, runs: 200 })).toBe('npm run props -- --seed 7 --runs 200');
    expect(propsStartText({ seed: 7, runs: 200 })).toBe('props: semente 7, 200 casos (repetir: npm run props -- --seed 7 --runs 200)');
    const parsed = parsePropsArgs(['--seed', '12', '--runs', '5'], 0) as { seed: number; runs: number };
    expect(propsReplayText(parsed).split(' -- ')[1]!.split(' ')).toEqual(['--seed', '12', '--runs', '5']);
  });
});
