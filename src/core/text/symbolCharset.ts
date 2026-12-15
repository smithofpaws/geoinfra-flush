// A tabela de caracteres de símbolo do Windows (Symbol, Wingdings, Webdings, Marlett): a fonte só tem a subtabela (3,0) do cmap, com os códigos de
// F020 a F0FF, e o original procura nela só os códigos que o texto guarda de 0x20 a 0x7E (somados a F000) e os da própria faixa; o resto da
// escrita sai de outra fonte (a substituta). Regras puras sobre números e sobre o que o catálogo sabe da fonte; o arquivo e o layout chamam daqui.
import type { FontFaceInfo } from './sfnt';

/** A página da tabela de símbolo: o código comum 0x20–0x7E é procurado em SYMBOL_PAGE + código. */
export const SYMBOL_PAGE = 0xf000;

/** As faixas que a fonte de símbolo procura: [primeiro, último, deslocamento somado ao código]. */
export const SYMBOL_RANGES: readonly (readonly [first: number, last: number, add: number])[] = [
  [0x20, 0x7e, SYMBOL_PAGE],
  [0xf020, 0xf0ff, 0],
];

/** O código que a fonte de símbolo procura na tabela (3,0), ou null: a letra não é procurada nela (vai para a substituta). */
export function symbolCode(code: number): number | null {
  for (const [first, last, add] of SYMBOL_RANGES) if (code >= first && code <= last) return code + add;
  return null;
}

/** OS/2 ulCodePageRange1, bit 31: Symbol Character Set. */
const SYMBOL_CODE_PAGE_BIT = 31;

/** Pista do catálogo, sem ler o cmap: a fonte declara a tabela de símbolo no OS/2. */
export const isSymbolFace = (info: Pick<FontFaceInfo, 'codePages'>): boolean => info.codePages !== undefined && ((info.codePages >>> SYMBOL_CODE_PAGE_BIT) & 1) === 1;

export type SymbolSubstitute = '_serif' | '_sans';

/** OS/2 sFamilyClass (byte alto): 12 = Symbolic. */
const SYMBOLIC_CLASS = 12;
/** PANOSE bSerifStyle de 2 a 10 são as famílias com serifa (Cove a Flared); 0 e 1 não dizem nada, 11 em diante são sem serifa. */
const SERIF_STYLES: readonly [first: number, last: number] = [2, 10];

/**
 * A família da substituta de uma fonte de símbolo, como o Windows a escolhe pela família gravada no arquivo: só as de classe 12 (Symbolic) têm
 * substituta (as outras, como o Marlett, desenham o retângulo da própria fonte); com serifa no PANOSE vale a serifada, senão a sem serifa.
 */
export function symbolSubstitute(info: Pick<FontFaceInfo, 'familyClass' | 'serifStyle'>): SymbolSubstitute | null {
  if (info.familyClass === undefined || info.familyClass >> 8 !== SYMBOLIC_CLASS) return null;
  const style = info.serifStyle ?? 0;
  return style >= SERIF_STYLES[0] && style <= SERIF_STYLES[1] ? '_serif' : '_sans';
}
