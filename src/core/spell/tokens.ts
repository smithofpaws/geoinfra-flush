// As palavras de um texto e as Checking options da Spelling Setup (cenário o5). Puro.

export interface CheckingOptions {
  readonly ignoreNonAlphabetic: boolean;
  readonly ignoreWithNumbers: boolean;
  readonly ignoreAddresses: boolean;
  readonly ignoreUppercase: boolean;
  readonly ignoreMixedCase: boolean;
  readonly ignoreFirstCapped: boolean;
  readonly ignorePossessives: boolean;
  readonly findDuplicates: boolean;
  readonly splitContracted: boolean;
  readonly splitHyphenated: boolean;
  /** Split words (German, Finnish): a palavra também vale se for a junção de duas conhecidas (session.ts, que tem o checker). */
  readonly splitCompound: boolean;
  readonly suggestSplit: boolean;
  readonly suggestPhonetic: boolean;
  readonly suggestTypographical: boolean;
}

export interface SpellToken {
  /** [início, fim) no texto do lugar (UTF-16). */
  readonly start: number;
  readonly end: number;
  readonly word: string;
  /** Igual (sem diferença de maiúsculas) à palavra anterior do mesmo lugar, só com espaço entre elas, e Find duplicate words marcada. */
  readonly duplicate: boolean;
}

const WORD_RUN = /[\p{L}\p{M}\p{N}]+(?:['’\-.][\p{L}\p{M}\p{N}]+)*/gu;
const HAS_LETTER = /\p{L}/u;
const HAS_DIGIT = /\p{N}/u;

/** Endereço de internet ou de arquivo: o pedaço inteiro sai com Ignore internet/file addresses. */
function isAddress(chunk: string): boolean {
  if (chunk.includes('://') || /^www\./i.test(chunk) || chunk.includes('\\') || /^[A-Za-z]:[\\/]/.test(chunk)) return true;
  const at = chunk.indexOf('@');
  return at >= 0 && chunk.indexOf('.', at) > at;
}

/** A palavra (já sem as partes que o Split separou) é ignorada pelas opções de Ignore? */
function ignored(word: string, o: CheckingOptions): boolean {
  const letters = word.replace(/[^\p{L}]/gu, '');
  if (o.ignoreNonAlphabetic && !HAS_LETTER.test(word)) return true;
  if (o.ignoreWithNumbers && HAS_DIGIT.test(word) && HAS_LETTER.test(word)) return true;
  if (letters === '') return false;
  if (o.ignoreUppercase && letters === letters.toUpperCase() && letters !== letters.toLowerCase()) return true;
  const rest = Array.from(letters).slice(1).join('');
  const first = Array.from(letters)[0]!;
  const firstUpper = first !== first.toLowerCase();
  if (o.ignoreMixedCase && rest !== rest.toLowerCase() && letters !== letters.toUpperCase()) return true;
  if (o.ignoreFirstCapped && firstUpper && rest === rest.toLowerCase()) return true;
  return false;
}

/** Parte `word` (começando em `start`) em cada separador da lista; devolve os pedaços com a posição. */
function splitAt(parts: { start: number; word: string }[], separators: RegExp): { start: number; word: string }[] {
  const out: { start: number; word: string }[] = [];
  for (const p of parts) {
    let from = 0;
    for (const m of p.word.matchAll(separators)) {
      if (m.index! > from) out.push({ start: p.start + from, word: p.word.slice(from, m.index!) });
      from = m.index! + m[0].length;
    }
    if (from < p.word.length) out.push({ start: p.start + from, word: p.word.slice(from) });
  }
  return out;
}

/** As palavras a verificar do texto, da esquerda para a direita (as que as Checking options ignoram já saem fora). */
export function spellTokens(text: string, opts: CheckingOptions): SpellToken[] {
  const out: { start: number; end: number; word: string }[] = [];
  for (const chunk of text.matchAll(/\S+/g)) {
    const base = chunk.index!;
    if (opts.ignoreAddresses && isAddress(chunk[0])) continue;
    for (const run of chunk[0].matchAll(WORD_RUN)) {
      let parts = [{ start: base + run.index!, word: run[0] }];
      if (opts.splitContracted) parts = splitAt(parts, /['’]/g);
      if (opts.splitHyphenated) parts = splitAt(parts, /-/g);
      for (const p of parts) {
        let { word } = p;
        // Sem partir no apóstrofo, os possessivos verificam só o dono ("Qwzx's" -> "Qwzx").
        if (!opts.splitContracted && opts.ignorePossessives) {
          const poss = /^(.+)['’][sS]$/u.exec(word);
          if (poss) word = poss[1]!;
        }
        if (ignored(word, opts)) continue;
        out.push({ start: p.start, end: p.start + word.length, word });
      }
    }
  }
  return out.map((t, i) => {
    const prev = out[i - 1];
    const duplicate = opts.findDuplicates && !!prev && prev.word.toLowerCase() === t.word.toLowerCase() && /^\s+$/.test(text.slice(prev.end, t.start));
    return { ...t, duplicate };
  });
}

/**
 * O trecho que o Delete apaga da palavra [start, end): a palavra e o espaço de antes. A primeira palavra do texto não tem espaço antes e
 * deixa o de depois onde está.
 */
export function deleteWordRange(text: string, start: number, end: number): { readonly start: number; readonly end: number } {
  return start > 0 && /\s/.test(text[start - 1]!) ? { start: start - 1, end } : { start, end };
}
