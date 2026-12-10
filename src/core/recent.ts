// Lista do File > Open Recent. Regras como o original:
// até 10 arquivos, o mais recente primeiro, sem repetição (o repetido sobe), arquivo sumido sai.

import { fileNameOf } from './session';

/** Arquivos que o Open Recent do original guarda. */
export const RECENT_LIMIT = 10;

/** Chave de comparação: no Windows "/" e "\\" valem o mesmo e maiúsculas não contam. */
export const pathKey = (path: string, ignoreCase: boolean) => (ignoreCase ? path.replaceAll('/', '\\').toLowerCase() : path);

/** Põe `path` no topo, tira a repetição, corta em RECENT_LIMIT. */
export function addRecent(list: readonly string[], path: string, ignoreCase: boolean): string[] {
  return [path, ...removeRecent(list, path, ignoreCase)].slice(0, RECENT_LIMIT);
}

/** Tira `path` da lista (arquivo que sumiu). */
export function removeRecent(list: readonly string[], path: string, ignoreCase: boolean): string[] {
  const key = pathKey(path, ignoreCase);
  return list.filter((p) => pathKey(p, ignoreCase) !== key);
}

/** Rótulos do submenu: "1 nome.nfl", "2 outro.nfl"… */
export const recentMenuLabels = (list: readonly string[]): string[] => list.map((p, i) => `${i + 1} ${fileNameOf(p)}`);

/** Conteúdo de recent-files.json. */
export const serializeRecent = (list: readonly string[]): string => JSON.stringify({ recent: list }, null, 2) + '\n';

/** Lê recent-files.json; qualquer coisa inválida vira []; itens não-texto são ignorados; corta em RECENT_LIMIT. */
export function parseRecent(text: string): string[] {
  try {
    const root: unknown = JSON.parse(text);
    const recent = (root as { recent?: unknown } | null)?.recent;
    if (!Array.isArray(recent)) return [];
    return recent.filter((p): p is string => typeof p === 'string').slice(0, RECENT_LIMIT);
  } catch {
    return [];
  }
}
