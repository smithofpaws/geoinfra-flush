import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// O único lugar de src/main que grava arquivo é atomicWrite.ts. Precedente: src/renderer/appBarRegion.test.ts.
// `open`/`openSync` ficam de fora da lista: o fonts.ts abre fonte só para ler; gravar por descritor exige `write`/`writeSync`, que estão na lista.
const FORBIDDEN = [
  'writeFile', 'writeFileSync', 'appendFile', 'appendFileSync', 'copyFile', 'copyFileSync', 'cp', 'cpSync', 'createWriteStream',
  'rename', 'renameSync', 'write', 'writeSync', 'truncate', 'truncateSync', 'promises',
];
const FS_MODULES = String.raw`(?:node:)?fs(?:/promises)?`;

const stripComments = (source: string): string => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');

/** As gravações diretas que aparecem no código (depois de tirar os comentários). */
function forbiddenWrites(source: string): string[] {
  const code = stripComments(source);
  const found: string[] = [];
  for (const m of code.matchAll(new RegExp(String.raw`import\s*(?:type\s+)?\{([^}]*)\}\s*from\s*['"]${FS_MODULES}['"]`, 'g'))) {
    for (const part of m[1]!.split(',')) {
      const name = part.trim().split(/\s+as\s+/)[0]!.trim();
      if (FORBIDDEN.includes(name) && !/^type\s/.test(part.trim())) found.push(`import { ${name} }`);
    }
  }
  for (const m of code.matchAll(new RegExp(String.raw`import\s+(?:\*\s+as\s+\w+|\w+)(?:\s*,\s*\{[^}]*\})?\s+from\s*['"]${FS_MODULES}['"]`, 'g'))) found.push(m[0]);
  for (const m of code.matchAll(new RegExp(String.raw`require\(\s*['"]${FS_MODULES}['"]\s*\)`, 'g'))) found.push(m[0]);
  for (const m of code.matchAll(/\.(writeFile|writeFileSync|appendFile|copyFile|createWriteStream)\s*\(/g)) found.push(`.${m[1]}(`);
  return found;
}

describe('varredura das gravações do main', () => {
  it('nenhum arquivo de src/main grava fora do atomicWrite.ts', () => {
    const achados: string[] = [];
    for (const f of readdirSync(import.meta.dirname).filter((n) => n.endsWith('.ts') && !n.endsWith('.test.ts') && n !== 'atomicWrite.ts')) {
      for (const hit of forbiddenWrites(readFileSync(join(import.meta.dirname, f), 'utf8'))) achados.push(`${f}: ${hit}`);
    }
    expect(achados).toEqual([]);
  });

  it('o varredor acha import nomeado, namespace, require e FileHandle.writeFile e ignora comentários e a interface do api.ts', () => {
    expect(forbiddenWrites(`import { readFile, writeFile } from 'node:fs/promises';`)).toEqual(['import { writeFile }']);
    expect(forbiddenWrites(`import { renameSync as mv } from "fs";`)).toEqual(['import { renameSync }']);
    expect(forbiddenWrites(`import * as fs from 'node:fs/promises';`)).toHaveLength(1);
    expect(forbiddenWrites(`import fs from 'fs';`)).toHaveLength(1);
    expect(forbiddenWrites(`const fs = require('node:fs');`)).toHaveLength(1);
    expect(forbiddenWrites(`const h = await open(p); await h.writeFile(x);`)).toEqual(['.writeFile(']);
    // Leitura e comentários não contam; a declaração da interface e o preload não são import nem chamada de membro.
    expect(forbiddenWrites(`import { readFile, mkdir, stat } from 'node:fs/promises';\nimport { existsSync } from 'node:fs';`)).toEqual([]);
    expect(forbiddenWrites(`// await writeFile(a, b)\n/* import { writeFile } from 'fs'; x.copyFile(a) */\nconst a = 1;`)).toEqual([]);
    expect(forbiddenWrites(`interface Api {\n  writeFile(path: string, text: string): Promise<WriteResult>;\n}\nconst api = { writeFile: (path, text) => invoke('file:write', path, text) };`)).toEqual([]);
  });
});
