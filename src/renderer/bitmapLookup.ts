// Quem pinta a miniatura de um bitmap (a lista do Color, as caixas de cor, o Properties) acha o item da Library pelo id da mídia: o documento da frente o dá por aqui, sem
// passar o item por cada painel. Nenhuma regra mora aqui: a lista, a ordem e a caixa da miniatura são de src/core/colorPanel.ts.
import { createContext } from 'react';
import type { BitmapItem, MediaItem } from '../core/document';

export type BitmapLookup = (mediaId: string) => BitmapItem | undefined;

/** Sem documento na frente nenhum bitmap é achado (a caixa mostra o fundo da amostra). */
export const BitmapLookupContext = createContext<BitmapLookup>(() => undefined);

/** O lookup de uma lista de mídia: o item bitmap de cada id. */
export function bitmapLookupOf(media: readonly MediaItem[] | undefined): BitmapLookup {
  const byId = new Map<string, BitmapItem>();
  for (const m of media ?? []) if (m.kind === 'bitmap') byId.set(m.id, m);
  return (id) => byId.get(id);
}
