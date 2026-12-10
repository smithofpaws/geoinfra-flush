// A janela Character Embedding (puro): as faixas com a contagem de glifos, o total, o Auto Fill e o Don't Embed. Os rótulos e as contagens
// são o texto da interface da janela, como os rótulos de menu: dado, não recurso copiado.
// O id de cada faixa é a posição na lista (All = 0, Uppercase = 1...), o que o lê do `.fla` em `embedRanges`.
import { textOf, type TextField } from './field';

export interface EmbedRange {
  readonly id: number;
  readonly label: string;
  readonly glyphs: number;
}

const RANGES: readonly (readonly [string, number])[] = [
  ['All', 95911],
  ['Uppercase [A..Z]', 27],
  ['Lowercase [a..z]', 27],
  ['Numerals [0..9]', 11],
  ['Punctuation [!@#%...]', 52],
  ['Basic Latin', 95],
  ['Japanese Kana', 318],
  ['Japanese Kanji - Level 1', 3174],
  ['Japanese (All)', 7517],
  ['Korean Basic Hangul', 3454],
  ['Korean Hangul (All)', 11772],
  ['Traditional Chinese - Level 1', 5609],
  ['Traditional Chinese (All)', 18439],
  ['Simplified Chinese - Level 1', 13746],
  ['Chinese (All)', 21664],
  ['Thai', 91],
  ['Devanagari', 128],
  ['Latin I', 388],
  ['Latin Extended A', 548],
  ['Latin Extended B', 500],
  ["Latin Extended Add'l", 548],
  ['Greek', 674],
  ['Cyrillic', 499],
  ['Armenian', 101],
  ['Arabic', 1088],
  ['Hebrew', 423],
  ['GB18030', 89991],
];

/** As 27 linhas, na ordem; id = linha. */
export const EMBED_RANGES: readonly EmbedRange[] = RANGES.map(([label, glyphs], id) => ({ id, label, glyphs }));

/** A linha da lista como a janela a mostra: o rótulo e "(N glyphs)". */
export const embedRangeText = (r: EmbedRange): string => `${r.label}  (${r.glyphs} glyphs)`;

/** O total de glifos: as contagens das faixas escolhidas e os caracteres únicos digitados (sem descontar a repetição entre faixa e caractere). */
export function embedGlyphTotal(ranges: readonly number[], characters: string): number {
  const fromRanges = [...new Set(ranges)].reduce((n, id) => n + (EMBED_RANGES[id]?.glyphs ?? 0), 0);
  return fromRanges + new Set([...characters]).size;
}

/** Auto Fill: os caracteres únicos do texto do campo, na ordem em que aparecem, sem o fim de parágrafo. */
export function autoFillCharacters(field: TextField): string {
  return [...new Set([...textOf(field)].filter((c) => c !== '\r'))].join('');
}

/** Don't Embed: nenhuma faixa e nenhum caractere. */
export const dontEmbed = (): { readonly ranges: readonly number[]; readonly characters: string } => ({ ranges: [], characters: '' });

/** Ctrl+clique alterna a faixa; o clique simples escolhe só ela. Devolve as faixas em ordem crescente. */
export function pickRange(current: readonly number[], id: number, ctrl: boolean): readonly number[] {
  if (!ctrl) return [id];
  return current.includes(id) ? current.filter((r) => r !== id) : [...current, id].sort((a, b) => a - b);
}
