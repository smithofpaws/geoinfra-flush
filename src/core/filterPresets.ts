// Presets de filtros: preferência do programa, fora do documento e do Desfazer. O arquivo (`filter-presets.json` em userData) é
// próprio do Flush: nada do formato do original (clean-room). Código puro: ler e gravar o disco é do processo principal.

import { filterFromJson, filterToJson, type Filter } from './filters';

export interface FilterPreset {
  readonly name: string;
  readonly filters: readonly Filter[];
}

const VERSION = 1;

/** `{ "version": 1, "presets": [{ "name", "filters": [filterToJson…] }] }`; texto null, inválido ou de outra versão → []; preset inválido some. */
export function parseFilterPresets(text: string | null): readonly FilterPreset[] {
  if (!text) return [];
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return [];
  }
  if (!json || typeof json !== 'object' || (json as { version?: unknown }).version !== VERSION) return [];
  const list = (json as { presets?: unknown }).presets;
  if (!Array.isArray(list)) return [];
  const out: FilterPreset[] = [];
  for (const p of list) {
    if (!p || typeof p !== 'object') continue;
    const { name, filters } = p as { name?: unknown; filters?: unknown };
    if (typeof name !== 'string' || !name.trim() || !Array.isArray(filters)) continue;
    const parsed = filters.map(filterFromJson);
    if (parsed.some((f) => f === null)) continue;
    if (out.some((o) => o.name.toLowerCase() === name.trim().toLowerCase())) continue;
    out.push({ name: name.trim(), filters: parsed as Filter[] });
  }
  return out;
}

export function serializeFilterPresets(list: readonly FilterPreset[]): string {
  return JSON.stringify({ version: VERSION, presets: list.map((p) => ({ name: p.name, filters: p.filters.map(filterToJson) })) }, null, 2);
}

const sameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** Nome aparado; vazio → 'empty'; repetido sem maiúsculas → 'exists'; senão a lista com o novo. */
export function savePreset(list: readonly FilterPreset[], name: string, filters: readonly Filter[]): readonly FilterPreset[] | 'empty' | 'exists' {
  const n = name.trim();
  if (!n) return 'empty';
  if (list.some((p) => sameName(p.name, n))) return 'exists';
  return [...list, { name: n, filters }];
}

/** O mesmo nome com outras maiúsculas vale; outro preset com o nome → 'exists'; nada muda devolve a mesma lista. */
export function renamePreset(list: readonly FilterPreset[], from: string, to: string): readonly FilterPreset[] | 'empty' | 'exists' {
  const n = to.trim();
  if (!n) return 'empty';
  if (list.some((p) => p.name !== from && sameName(p.name, n))) return 'exists';
  if (!list.some((p) => p.name === from) || from === n) return list;
  return list.map((p) => (p.name === from ? { ...p, name: n } : p));
}

export function deletePreset(list: readonly FilterPreset[], name: string): readonly FilterPreset[] {
  return list.some((p) => p.name === name) ? list.filter((p) => p.name !== name) : list;
}

/** A ordem do menu Presets: alfabética, sem maiúsculas. */
export function presetMenuOrder(list: readonly FilterPreset[]): readonly FilterPreset[] {
  return [...list].sort((a, b) => (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : a.name.toLowerCase() > b.name.toLowerCase() ? 1 : 0));
}
