// Os dicionários Hunspell livres embutidos (LibreOffice) e os nomes que a lista da Spelling Setup mostra (os do original).
// Puro: só ids, nomes e a lista de arquivos; quem lê o disco é o main.

import { BUNDLED_DICTIONARY_IDS, dictionaryPackageFiles } from '../packaging';

export interface DictionaryInfo {
  readonly id: string;
  readonly label: string;
}

/** Os embutidos, em resources/dictionaries/<id>/. */
export const BUNDLED_DICTIONARIES: readonly string[] = BUNDLED_DICTIONARY_IDS;

const LABELS: Readonly<Record<string, string>> = {
  en_US: 'American English',
  en_GB: 'British English',
  pt_BR: 'Brazilian Portuguese',
  pt_PT: 'Iberian Portuguese',
};

/** Id desconhecido → o próprio id. */
export function dictionaryLabel(id: string): string {
  return LABELS[id] ?? id;
}

/** Os arquivos de `id` relativos a resources/dictionaries: o .aff, o .dic e o README com a licença. */
export function dictionaryFiles(id: string): readonly string[] {
  return dictionaryPackageFiles(id);
}
