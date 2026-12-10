// npm run props [-- --runs N] [--seed S]: a rodada longa das propriedades da fusão. Roda as mesmas cinco propriedades do `npm test` (src/core/fusionProps.test.ts) com
// `runs` casos sorteados do fast-check, a partir da semente S (sem --seed, uma do relógio). Imprime a semente antes de começar; a falha diz o menor exemplo encolhido e o fast-check
// repete a rodada com a mesma semente. Precedente: scripts/mcp-fuzz.mts. Sem o original, sem janela, sem mouse nem teclado: roda o Vitest no Node.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePropsArgs, propsStartText } from '../src/core/propsArgs.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const parsed = parsePropsArgs(process.argv.slice(2), Date.now());
if (typeof parsed === 'string') {
  console.error(`props: ${parsed}`);
  process.exit(1);
}
console.log(propsStartText(parsed));
const result = spawnSync(process.execPath, [join(root, 'node_modules', 'vitest', 'vitest.mjs'), 'run', 'src/core/fusionProps.test.ts', '-t', 'rodada longa'], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, FLUSH_FUSION_PROPS: JSON.stringify(parsed) },
});
process.exit(result.status ?? 1);
