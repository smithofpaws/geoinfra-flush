// npm run mcp-fuzz [-- --seed N] [--runs N] [--length N]: a rodada longa do MCP contra argumentos hostis. Roda as mesmas conferências das sequências do `npm test`
// (src/core/mcp/hostile.test.ts, harness do MCP no core) sobre `runs` sementes seguidas (S, S+1, …, S+R−1), cada uma com `length` chamadas sorteadas, válidas e hostis. Imprime a
// semente antes de começar; a falha diz a semente da sequência que quebrou e o comando para repetir só ela (`--seed X --runs 1 --length L`). Precedente.
// Sem o original, sem janela, sem mouse nem teclado: roda o Vitest no Node.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fuzzReplayText, parseFuzzArgs } from '../src/core/mcp/fuzzArgs.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const parsed = parseFuzzArgs(process.argv.slice(2), Date.now());
if (typeof parsed === 'string') {
  console.error(`mcp-fuzz: ${parsed}`);
  process.exit(1);
}
console.log(`mcp-fuzz: semente ${parsed.seed}, ${parsed.runs} sequências de ${parsed.length} chamadas (repetir: ${fuzzReplayText(parsed)})`);
const result = spawnSync(process.execPath, [join(root, 'node_modules', 'vitest', 'vitest.mjs'), 'run', 'src/core/mcp/hostile.test.ts', '-t', 'rodada longa'], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, FLUSH_MCP_FUZZ: JSON.stringify(parsed) },
});
process.exit(result.status ?? 1);
