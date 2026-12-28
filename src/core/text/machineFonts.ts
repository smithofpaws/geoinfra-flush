// As fontes que o Windows traz e outro sistema não: os documentos de teste as usam, e a falta delas é da máquina, não do documento. Puro.

/** Chaves (sem espaços, minúsculas) das famílias; a mais longa vem antes da que é o começo dela. */
const WINDOWS_FAMILIES = ['arialblack', 'arial', 'timesnewroman', 'couriernew', 'verdana', 'tahoma', 'georgia', 'symbol', 'wingdings', 'webdings'] as const;

const keyOf = (name: string): string => name.replace(/\s+/g, '').toLowerCase();

/** Chave da família do Windows a que o nome (PostScript ou família) pertence; null = não é uma delas. */
export function windowsFontOf(name: string): string | null {
  const key = keyOf(name);
  // Depois do nome só o fim ou o sufixo de um PostScript: ArialNarrow é outra família.
  return WINDOWS_FAMILIES.find((family) => key.startsWith(family) && /^($|mt|ps|-)/.test(key.slice(family.length))) ?? null;
}

/** true quando há fontes faltando, todas são do Windows e nenhuma foi escondida de propósito. */
export function missingOnlyHere(missing: readonly string[], hidden: readonly string[]): boolean {
  const out = new Set(hidden.map(keyOf));
  return (
    missing.length > 0 &&
    missing.every((name) => {
      const family = windowsFontOf(name);
      return family !== null && !out.has(family);
    })
  );
}
