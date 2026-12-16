// A Library que o desenho das hachuras de símbolo usa (o estado sem React, que a página do Export HTML Canvas e o Worker da exportação também levam): o palco abre
// a do documento da tela, o quadro de exportação a da fonte. Sem nenhuma aberta só as prontas desenham. A pilha das hachuras em desenho guarda contra o ciclo (um símbolo
// Hatch pintado com a hachura dele mesmo) e a profundidade.
import type { SymbolItem } from '../core/document';
import { hatchLookupOf, NO_HATCH_LIBRARY, nextHatchStack, type HatchLookup } from '../core/hatch';
import type { HatchSource } from '../core/shape';

let library: readonly SymbolItem[] | undefined;
let stack: readonly string[] = [];

/** Abre a Library para o desenho; devolve o que desfaz. Aninha, como beginStageSampling. `undefined` = nenhuma (as de símbolo não desenham). */
export function beginHatchLibrary(next: readonly SymbolItem[] | undefined): () => void {
  const before = library;
  library = next;
  return () => {
    library = before;
  };
}

/** O desenho de `draw` com `library` aberta. */
export function withHatchLibrary<T>(next: readonly SymbolItem[] | undefined, draw: () => T): T {
  const end = beginHatchLibrary(next);
  try {
    return draw();
  } finally {
    end();
  }
}

/** Há uma Library aberta (uma hachura de símbolo que ela não tem é um item apagado: vermelho; sem Library nenhuma, nada). */
export const hatchLibraryOpen = (): boolean => library !== undefined;

/** A busca ativa; NO_HATCH_LIBRARY fora de qualquer begin/with. */
export function activeHatchLookup(): HatchLookup {
  return library ? hatchLookupOf(library) : NO_HATCH_LIBRARY;
}

/** Entra na hachura `source` durante `draw`: false = ciclo ou fundo demais (nada é desenhado). A pronta não entra na pilha. */
export function withHatchEntered(source: HatchSource, draw: () => void): boolean {
  const next = nextHatchStack(stack, source);
  if (!next) return false;
  const before = stack;
  stack = next;
  try {
    draw();
  } finally {
    stack = before;
  }
  return true;
}
