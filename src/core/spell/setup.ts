// A Spelling Setup (Text > Spelling Setup...). Do programa, não do documento: vale para qualquer
// documento aberto e o programa a lembra em userData/spelling-setup.json. Puro: o main lê e grava o arquivo.

import { dictionaryLabel } from './catalog';
import type { CheckingOptions } from './tokens';

export interface DocumentOptions {
  readonly textFields: boolean;
  readonly sceneLayerNames: boolean;
  readonly frameLabels: boolean;
  /** Guardada e sem efeito: o Flush não tem ActionScript. */
  readonly actionScript: boolean;
  readonly symbolNames: boolean;
  readonly currentSceneOnly: boolean;
  readonly singleLetterFields: boolean;
  /** Guardada e sem efeito: o Flush não tem o painel Movie Explorer. */
  readonly movieExplorer: boolean;
  readonly selectOnStage: boolean;
}

export interface SpellingSetup {
  readonly document: DocumentOptions;
  /** Ids marcados, na ordem da lista. */
  readonly dictionaries: readonly string[];
  /** null = o padrão (userData/personal-dictionary.txt, que o main resolve). */
  readonly personalPath: string | null;
  readonly checking: CheckingOptions;
}

/** Valores de fábrica, sem a linha da marca; só o inglês americano marcado. */
export const FACTORY_SPELLING_SETUP: SpellingSetup = {
  document: {
    textFields: true,
    sceneLayerNames: false,
    frameLabels: true,
    actionScript: true,
    symbolNames: false,
    currentSceneOnly: false,
    singleLetterFields: false,
    movieExplorer: false,
    selectOnStage: true,
  },
  dictionaries: ['en_US'],
  personalPath: null,
  checking: {
    ignoreNonAlphabetic: true,
    ignoreWithNumbers: false,
    ignoreAddresses: false,
    ignoreUppercase: true,
    ignoreMixedCase: false,
    ignoreFirstCapped: false,
    ignorePossessives: true,
    findDuplicates: true,
    splitContracted: true,
    splitHyphenated: true,
    splitCompound: false,
    suggestSplit: true,
    suggestPhonetic: false,
    suggestTypographical: true,
  },
};

/** As caixas na ordem da janela: [campo, rótulo do original]. */
export const SETUP_DOCUMENT_BOXES: readonly (readonly [keyof DocumentOptions, string])[] = [
  ['textFields', 'Check text fields content'],
  ['sceneLayerNames', 'Check scene and layer names'],
  ['frameLabels', 'Check frame labels/comments'],
  ['actionScript', 'Check strings in ActionScript'],
  ['symbolNames', 'Check symbol/bitmap names'],
  ['currentSceneOnly', 'Check current scene only'],
  ['singleLetterFields', 'Check single letter text fields'],
  ['movieExplorer', 'Show in Movie Explorer panel'],
  ['selectOnStage', 'Select text on stage'],
];

/** As Checking options: 7 da coluna da esquerda e 7 da da direita. */
export const SETUP_CHECKING_BOXES: readonly (readonly [keyof CheckingOptions, string])[] = [
  ['ignoreNonAlphabetic', 'Ignore non-alphabetic words'],
  ['ignoreWithNumbers', 'Ignore words with numbers'],
  ['ignoreAddresses', 'Ignore internet/file addresses'],
  ['ignoreUppercase', 'Ignore words in UPPERCASE'],
  ['ignoreMixedCase', 'Ignore words with MIxedCasE'],
  ['ignoreFirstCapped', 'Ignore first letter capped words'],
  ['ignorePossessives', 'Ignore possessives in words'],
  ['findDuplicates', 'Find duplicate words'],
  ['splitContracted', 'Split contracted words'],
  ['splitHyphenated', 'Split hyphenated words'],
  ['splitCompound', 'Split words (German, Finnish)'],
  ['suggestSplit', 'Suggest split words'],
  ['suggestPhonetic', 'Suggest phonetic matches'],
  ['suggestTypographical', 'Suggest typographical matches'],
];

const VERSION = 1;

const booleans = <T extends object>(src: unknown, base: T): T => {
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  if (typeof src === 'object' && src !== null) {
    for (const k of Object.keys(base)) {
      const v = (src as Record<string, unknown>)[k];
      if (typeof v === 'boolean') out[k] = v;
    }
  }
  return out as T;
};

/** JSON de spelling-setup.json → Setup; null, inválido ou de outra versão → fábrica; ids que não existem em `available` saem; nenhum sobrando → os de fábrica. */
export function parseSpellingSetup(text: string | null, available: readonly string[]): SpellingSetup {
  if (text === null) return FACTORY_SPELLING_SETUP;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return FACTORY_SPELLING_SETUP;
  }
  if (typeof raw !== 'object' || raw === null || (raw as { version?: unknown }).version !== VERSION) return FACTORY_SPELLING_SETUP;
  const r = raw as Record<string, unknown>;
  const dicts = Array.isArray(r.dictionaries) ? r.dictionaries.filter((d): d is string => typeof d === 'string' && available.includes(d)) : [];
  return {
    document: booleans(r.document, FACTORY_SPELLING_SETUP.document),
    dictionaries: dicts.length > 0 ? dicts : FACTORY_SPELLING_SETUP.dictionaries,
    personalPath: typeof r.personalPath === 'string' && r.personalPath !== '' ? r.personalPath : null,
    checking: booleans(r.checking, FACTORY_SPELLING_SETUP.checking),
  };
}

export function serializeSpellingSetup(s: SpellingSetup): string {
  return JSON.stringify({ version: VERSION, document: s.document, dictionaries: s.dictionaries, personalPath: s.personalPath, checking: s.checking }, null, 2) + '\n';
}

/** O OK: nenhum dicionário marcado → os de fábrica. */
export function confirmSpellingSetup(next: SpellingSetup): SpellingSetup {
  return next.dictionaries.length === 0 ? { ...next, dictionaries: FACTORY_SPELLING_SETUP.dictionaries } : next;
}

/** As linhas da lista: os que existirem, ordenados pelo nome, com a marca. */
export function dictionaryRows(available: readonly string[], checked: readonly string[]): readonly { readonly id: string; readonly label: string; readonly checked: boolean }[] {
  return available
    .map((id) => ({ id, label: dictionaryLabel(id), checked: checked.includes(id) }))
    .sort((a, b) => a.label.localeCompare(b.label, 'en'));
}
