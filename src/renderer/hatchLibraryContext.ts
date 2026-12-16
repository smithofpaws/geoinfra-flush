// A Library do documento da frente para quem desenha a miniatura de uma hachura de símbolo (a lista do Color, as caixas de cor) sem receber prop por cada painel.
// Nenhuma regra mora aqui: a lista e a ordem são de src/core/colorPanel.ts e o desenho é de contentDraw.ts.
import { createContext } from 'react';
import type { SymbolItem } from '../core/document';

/** A Library sem símbolo (documento sem Library, ou nenhum na frente): só as prontas desenham. */
export const NO_LIBRARY: readonly SymbolItem[] = [];

export const HatchLibraryContext = createContext<readonly SymbolItem[]>(NO_LIBRARY);
