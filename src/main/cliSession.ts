// A pasta de sessão do Chromium de cada execução da linha de comando. Só Node (sem Electron), para o Vitest testar com disco de verdade.
// O perfil do Chromium (cache, armazenamento, trava de arquivos) não pode ser o do Flush aberto nem o de outra execução ao mesmo tempo: cada processo
// tem a sua pasta, e a de um processo que já morreu é apagada pela execução seguinte (o próprio processo não consegue apagar a que ainda usa ao sair).
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

export const CLI_SESSION_FOLDER = 'flush-cli';

/** A pasta que guarda as sessões: <temp>/flush-cli. */
export const cliSessionRoot = (temp: string): string => join(temp, CLI_SESSION_FOLDER);

/** A sessão de um processo: <temp>/flush-cli/<pid>. */
export const cliSessionDir = (temp: string, pid: number): string => join(cliSessionRoot(temp), String(pid));

/** Apaga as pastas de `root` cujo nome é o pid de um processo que não vive mais (`alive`); devolve as apagadas, em ordem. O que não é pasta de pid fica. Nunca lança. */
export async function staleCliSessions(root: string, alive: (pid: number) => boolean): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const removed: string[] = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || !/^[0-9]+$/.test(entry.name) || alive(Number(entry.name))) continue;
    const path = join(root, entry.name);
    try {
      await rm(path, { recursive: true, force: true });
      removed.push(path);
    } catch {
      // Uma pasta que não sai (arquivo aberto) fica para a próxima execução.
    }
  }
  return removed;
}
