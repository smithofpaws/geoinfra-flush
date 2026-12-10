// Os argumentos do `npm run mcp-fuzz`: a semente, quantas sequências e quantas chamadas em cada. SEM `import` de valor (só tipo, e aqui nem isso): o
// o script de fuzz o carrega direto pelo Node (que apaga os tipos), como o de bench faz com o bench.ts; por isso nada de enum, namespace ou propriedade de
// parâmetro. Puro.

export interface McpFuzzArgs {
  readonly seed: number;
  readonly runs: number;
  readonly length: number;
}

export const MCP_FUZZ_DEFAULTS: { readonly runs: 1000; readonly length: 60 } = { runs: 1000, length: 60 };

/** A maior semente: um inteiro de 31 bits (o `seededRandom` embaralha o resto). */
const MAX_SEED = 2 ** 31 - 1;

/**
 * `--seed N` (inteiro de 0 a 2^31−1; ausente = now % 2^31), `--runs N`, `--length N` (inteiros ≥ 1). Outro argumento ou valor ruim: o texto do erro. As sequências da rodada
 * são as sementes S, S+1, …, S+R−1.
 */
export function parseFuzzArgs(argv: readonly string[], now: number): McpFuzzArgs | string {
  let seed: number | null = null;
  let runs: number = MCP_FUZZ_DEFAULTS.runs;
  let length: number = MCP_FUZZ_DEFAULTS.length;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg !== '--seed' && arg !== '--runs' && arg !== '--length') return `opção desconhecida "${arg}" (use --seed, --runs e --length)`;
    const text = argv[++i];
    const n = text === undefined || text.trim() === '' ? NaN : Number(text);
    if (!Number.isInteger(n)) return `${arg} pede um número inteiro (veio ${String(text)})`;
    if (arg === '--seed') {
      if (n < 0 || n > MAX_SEED) return `--seed pede um inteiro de 0 a ${MAX_SEED} (veio ${n})`;
      seed = n;
    } else if (n < 1) return `${arg} pede um inteiro de 1 em diante (veio ${n})`;
    else if (arg === '--runs') runs = n;
    else length = n;
  }
  const start = seed ?? Math.abs(Math.floor(now)) % (MAX_SEED + 1);
  return { seed: start, runs, length };
}

/** 'npm run mcp-fuzz -- --seed S --runs R --length L'. */
export const fuzzReplayText = (a: McpFuzzArgs): string => `npm run mcp-fuzz -- --seed ${a.seed} --runs ${a.runs} --length ${a.length}`;
