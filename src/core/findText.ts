// A busca de texto do Find and Replace (páginas Text e Font). Regras puras sobre texto e campos, sem documento: as ocorrências de um
// trecho num texto e o casamento de um campo com a família, o estilo e o tamanho. Conferido.
import type { TextField, TextRun } from './text/field';
import { fontFamilyLabel, type FontEnvironment, type FontStyleName } from './text/fonts';

export interface TextSearch {
  readonly text: string;
  readonly wholeWord: boolean;
  readonly matchCase: boolean;
  readonly regex: boolean;
}

const isSpace = (ch: string): boolean => /\s/.test(ch);

/**
 * As ocorrências [início, fim) de `search` em `subject`, da esquerda para a direita, sem sobrepor. Sem regex: comparação literal (sem Match case,
 * insensível a maiúsculas). Com regex: RegExp do texto com 'g' (mais 'i' sem Match case), '^' = começo do subject; casamento vazio não conta.
 * Whole word: só o que tem espaço (\s) ou a ponta do subject dos dois lados ("hello!" não casa com "hello"). null = expressão inválida ou texto vazio.
 */
export function textOccurrences(subject: string, search: TextSearch): readonly (readonly [number, number])[] | null {
  if (search.text === '') return null;
  const found: [number, number][] = [];
  if (search.regex) {
    let re: RegExp;
    try {
      re = new RegExp(search.text, search.matchCase ? 'g' : 'gi');
    } catch {
      return null;
    }
    for (let m = re.exec(subject); m; m = re.exec(subject)) {
      if (m[0] === '') re.lastIndex++;
      else found.push([m.index, m.index + m[0].length]);
    }
  } else {
    const hay = search.matchCase ? subject : subject.toLowerCase();
    const needle = search.matchCase ? search.text : search.text.toLowerCase();
    // A caixa mudar o tamanho do texto (ß, İ) desalinharia os índices: nesse caso compara o texto original.
    const safe = hay.length === subject.length;
    const h = safe ? hay : subject;
    const n = safe ? needle : search.text;
    for (let at = h.indexOf(n); at >= 0; at = h.indexOf(n, at + n.length)) found.push([at, at + n.length]);
  }
  if (!search.wholeWord) return found;
  return found.filter(([a, b]) => (a === 0 || isSpace(subject[a - 1]!)) && (b === subject.length || isSpace(subject[b]!)));
}

export interface FontSearch {
  readonly family: string | null; // null = Any font
  readonly style: FontStyleName | null; // null = Any style
  readonly size: readonly [min: number, max: number] | null; // null = Any size; inclusivo
}

const styleOf = (run: Pick<TextRun, 'bold' | 'italic'>): FontStyleName => (run.bold ? (run.italic ? 'Bold Italic' : 'Bold') : run.italic ? 'Italic' : 'Regular');

/** O trecho casa com a família (sem caixa), o estilo (bold e italic do trecho) e o tamanho na faixa (inclusiva). */
export function runMatchesFont(run: TextRun, search: FontSearch, env: Pick<FontEnvironment, 'catalog' | 'mapping' | 'defaultFont'>): boolean {
  if (search.family !== null && fontFamilyLabel(run, env).toLowerCase() !== search.family.toLowerCase()) return false;
  if (search.style !== null && styleOf(run) !== search.style) return false;
  if (search.size !== null && (run.size < search.size[0] || run.size > search.size[1])) return false;
  return true;
}

/** O campo casa: algum trecho com a família, o estilo e o tamanho ao mesmo tempo. */
export function fieldMatchesFont(field: TextField, search: FontSearch, env: Pick<FontEnvironment, 'catalog' | 'mapping' | 'defaultFont'>): boolean {
  return field.runs.some((run) => runMatchesFont(run, search, env));
}
