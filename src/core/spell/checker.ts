// O que o percurso consulta: os dicionários marcados e o dicionário pessoal juntos. Puro, sem estado visível:
// `withPersonalWord` devolve outro checker.

import { hunspellCheck, hunspellSuggest, type HunspellDictionary, type SuggestOptions } from './hunspell';

export interface SpellChecker {
  /** Conhecida em algum dicionário marcado ou no pessoal (o pessoal sem diferença de maiúsculas). */
  isCorrect(word: string): boolean;
  /** As sugestões dos dicionários na ordem da Setup, mais as palavras do pessoal que se parecem, sem repetidas, até 20. */
  suggest(word: string, opts: Omit<SuggestOptions, 'max'>): string[];
}

export const MAX_SUGGESTIONS = 20;

/** Distância de edição, cortada em `limit` (devolve limit + 1 se passar). */
function editDistance(a: string, b: string, limit: number): number {
  const x = Array.from(a);
  const y = Array.from(b);
  if (Math.abs(x.length - y.length) > limit) return limit + 1;
  let prev = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    const row = [i];
    for (let j = 1; j <= y.length; j++) row.push(Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + (x[i - 1] === y[j - 1] ? 0 : 1)));
    prev = row;
  }
  return prev[y.length]!;
}

/** As palavras do pessoal que se parecem com `word` (até duas letras de diferença; uma só nas palavras curtas). */
function similarPersonal(personal: readonly string[], word: string): string[] {
  const limit = Array.from(word).length <= 4 ? 1 : 2;
  return personal.filter((p) => p.toLowerCase() !== word.toLowerCase() && editDistance(p.toLowerCase(), word.toLowerCase(), limit) <= limit);
}

function mergeSuggestions(own: readonly string[], personal: readonly string[], word: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>([word]);
  const room = MAX_SUGGESTIONS - personal.length;
  for (const s of own) {
    if (out.length >= room) break;
    if (!seen.has(s)) {
      seen.add(s);
      out.push(s);
    }
  }
  for (const p of personal) {
    if (!seen.has(p)) {
      seen.add(p);
      out.push(p);
    }
  }
  return out;
}

export function createSpellChecker(dicts: readonly HunspellDictionary[], personal: readonly string[]): SpellChecker {
  const known = new Set(personal.map((p) => p.toLowerCase()));
  return {
    isCorrect: (word) => known.has(word.toLowerCase()) || dicts.some((d) => hunspellCheck(d, word)),
    suggest: (word, opts) => {
      const own: string[] = [];
      for (const d of dicts) for (const s of hunspellSuggest(d, word, { ...opts, max: MAX_SUGGESTIONS })) if (!own.includes(s)) own.push(s);
      return mergeSuggestions(own, similarPersonal(personal, word), word);
    },
  };
}

/** O mesmo checker com mais uma palavra no pessoal (Add to Personal vale na hora, inclusive nas sugestões). */
export function withPersonalWord(c: SpellChecker, word: string): SpellChecker {
  const lower = word.toLowerCase();
  return {
    isCorrect: (w) => w.toLowerCase() === lower || c.isCorrect(w),
    suggest: (w, opts) => {
      const own = c.suggest(w, opts);
      return mergeSuggestions(own, similarPersonal([word], w), w);
    },
  };
}
