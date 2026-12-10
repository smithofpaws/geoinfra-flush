// A pasta de um `.xfl` (o XFL descompactado). O main tem o sistema de arquivos; o renderer só lê bytes por caminho. A lista é recursiva, sem seguir
// link simbólico nem junção, com os tetos do contêiner (entradas, tamanho, profundidade); os bytes vêm só das entradas que o core pede (`xflWantsFile`).
import { lstat, opendir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { XFL_LIMITS, xflWantsFile, type XflContainerProblem, type XflFolderFile, type XflLimits } from '../core/xfl/container';

export type ReadXflFolderResult =
  | { readonly ok: true; readonly files: readonly XflFolderFile[] }
  | { readonly ok: false; readonly missing: boolean; readonly message: string; readonly problem?: XflContainerProblem };

const stopped = (problem: XflContainerProblem, message: string): ReadXflFolderResult => ({ ok: false, missing: false, message, problem });

/**
 * A pasta do `.xfl` (o diretório onde ele está): lista recursiva (lstat; link simbólico e junção não são seguidos nem listados), nomes relativos com '/', ordenados;
 * para ao passar de limits.maxEntries, limits.maxTotalSize ou limits.maxFolderDepth (ok false com o problema, sem ler mais); bytes só das entradas com xflWantsFile,
 * cada uma até limits.maxEntrySize.
 */
export async function readXflFolder(xflPath: string, limits: XflLimits = XFL_LIMITS): Promise<ReadXflFolderResult> {
  const root = dirname(xflPath);
  const files: XflFolderFile[] = [];
  let total = 0;
  try {
    // Pilha própria: pasta funda não estoura a pilha de chamadas.
    const pending: { dir: string; rel: string; depth: number }[] = [{ dir: root, rel: '', depth: 0 }];
    while (pending.length > 0) {
      const { dir, rel, depth } = pending.pop()!;
      for await (const entry of await opendir(dir)) {
        const path = join(dir, entry.name);
        const name = rel === '' ? entry.name : `${rel}/${entry.name}`;
        const info = await lstat(path);
        if (info.isSymbolicLink()) continue;
        if (info.isDirectory()) {
          if (depth + 1 > limits.maxFolderDepth) return stopped('too-deep', `${name}: subpastas demais`);
          pending.push({ dir: path, rel: name, depth: depth + 1 });
        } else if (info.isFile()) {
          if (files.length + 1 > limits.maxEntries) return stopped('too-many-entries', 'A pasta tem arquivos demais');
          total += info.size;
          if (total > limits.maxTotalSize) return stopped('too-big', 'A pasta passa do teto de tamanho');
          if (xflWantsFile(name) && info.size > limits.maxEntrySize) return stopped('too-big', `${name}: acima do teto`);
          files.push({ name, size: info.size, bytes: xflWantsFile(name) ? new Uint8Array(await readFile(path)) : null });
        }
      }
    }
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    return { ok: false, missing: e.code === 'ENOENT' || e.code === 'ENOTDIR', message: e.message };
  }
  files.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { ok: true, files };
}
