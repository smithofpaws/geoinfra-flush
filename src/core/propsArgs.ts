// Os argumentos do `npm run props`: a semente e quantos casos a rodada longa das propriedades da fusão sorteia. SEM `import` de valor: o scripts/props.mts o
// carrega direto pelo Node (que apaga os tipos), como o scripts/mcp-fuzz.mts faz com o fuzzArgs.ts; por isso nada de enum, namespace ou propriedade de parâmetro, e não
// reaproveita o `parseFuzzArgs` (as opções são outras: não há --length). Puro.

export interface PropsArgs {
  readonly seed: number;
  readonly runs: number;
}

export const PROPS_DEFAULTS: { readonly runs: 1000 } = { runs: 1000 };

/** A maior semente: um inteiro de 31 bits. */
const MAX_SEED = 2 ** 31 - 1;

/** `--seed N` (inteiro de 0 a 2^31−1; ausente = now % 2^31) e `--runs N` (inteiro ≥ 1; ausente = 1000). Outra opção ou valor ruim: o texto do erro. */
export function parsePropsArgs(argv: readonly string[], now: number): PropsArgs | string {
  let seed: number | null = null;
  let runs: number = PROPS_DEFAULTS.runs;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg !== '--seed' && arg !== '--runs') return `opção desconhecida "${arg}" (use --seed e --runs)`;
    const text = argv[++i];
    const n = text === undefined || text.trim() === '' ? NaN : Number(text);
    if (!Number.isInteger(n)) return `${arg} pede um número inteiro (veio ${String(text)})`;
    if (arg === '--seed') {
      if (n < 0 || n > MAX_SEED) return `--seed pede um inteiro de 0 a ${MAX_SEED} (veio ${n})`;
      seed = n;
    } else {
      if (n < 1) return `--runs pede um inteiro de 1 em diante (veio ${n})`;
      runs = n;
    }
  }
  return { seed: seed ?? Math.abs(Math.floor(now)) % (MAX_SEED + 1), runs };
}

/** 'npm run props -- --seed S --runs N'. */
export const propsReplayText = (a: PropsArgs): string => `npm run props -- --seed ${a.seed} --runs ${a.runs}`;

/** 'props: semente S, N casos (repetir: npm run props -- --seed S --runs N)'. */
export const propsStartText = (a: PropsArgs): string => `props: semente ${a.seed}, ${a.runs} casos (repetir: ${propsReplayText(a)})`;
