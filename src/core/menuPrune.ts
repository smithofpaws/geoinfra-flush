// Poda dos menus (da barra e da Library) pelo conjunto escondido (Unavailable.menuItems). Genérico sobre a forma dos menus, como noDocument.ts:
// o core não importa menus.ts. Sem nada a tirar devolve o MESMO array (identidade: a caixa desmarcada não custa re-render).

/** Sem separador no começo, no fim nem dois seguidos. Devolve array novo. */
export function tidySeparators<E>(items: readonly (E | 'separator')[]): (E | 'separator')[] {
  const out: (E | 'separator')[] = [];
  for (const it of items) {
    if (it === 'separator' && (out.length === 0 || out.at(-1) === 'separator')) continue;
    out.push(it);
  }
  while (out.at(-1) === 'separator') out.pop();
  return out;
}

export interface PrunableEntry {
  readonly label: string;
  readonly command?: string;
  readonly submenu?: true | readonly (PrunableEntry | 'separator')[];
}

const idOf = (e: PrunableEntry): string => e.command ?? e.label;

/**
 * Tira os itens com `command ?? label` em `hidden` (em qualquer nível), o submenu-lista que ficou sem item e os separadores sobrando.
 * `hidden` vazio ou nada a tirar: o MESMO array. Submenu `true` (montado pelo AppBar) nunca é podado.
 */
export function pruneMenuEntries<E extends PrunableEntry>(items: readonly (E | 'separator')[], hidden: ReadonlySet<string>): readonly (E | 'separator')[] {
  if (hidden.size === 0) return items;
  let changed = false;
  const kept: (E | 'separator')[] = [];
  for (const it of items) {
    if (it === 'separator') {
      kept.push(it);
      continue;
    }
    if (hidden.has(idOf(it))) {
      changed = true;
      continue;
    }
    if (Array.isArray(it.submenu)) {
      const sub = it.submenu as readonly (PrunableEntry | 'separator')[];
      const pruned = pruneMenuEntries(sub, hidden);
      if (pruned !== sub) {
        changed = true;
        if (pruned.every((s) => s === 'separator')) continue;
        kept.push({ ...it, submenu: pruned } as E);
        continue;
      }
    }
    kept.push(it);
  }
  return changed ? tidySeparators(kept) : items;
}

/** Cada menu podado; o mesmo array sem mudança. Menu de cima nunca some. */
export function pruneMenus<E extends PrunableEntry, M extends { readonly label: string; readonly items: readonly (E | 'separator')[] }>(
  menus: readonly M[],
  hidden: ReadonlySet<string>,
): readonly M[] {
  if (hidden.size === 0) return menus;
  let changed = false;
  const out = menus.map((m) => {
    const items = pruneMenuEntries(m.items, hidden);
    if (items === m.items) return m;
    changed = true;
    return { ...m, items };
  });
  return changed ? out : menus;
}
