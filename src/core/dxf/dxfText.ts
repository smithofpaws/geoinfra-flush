// O conteúdo de um TEXT ou MTEXT do DXF em trechos de formato: a decodificação dos caracteres (`\U+XXXX`, a notação de circunflexo e os códigos `%%`) e o analisador do MTEXT (quebras, fonte,
// altura, cor, sublinhado, sobrelinha, tachado e as chaves que guardam e devolvem o formato). Os códigos que o Flush não desenha (fração empilhada, alinhamento, tracking, largura, inclinação,
// parágrafo) saem como texto plano e voltam em `codes`, para a nota do Output. Puro e linear no texto: nunca lança, não muta nada e não usa expressão regular com retrocesso sobre o texto todo.
import { DXF_FONT_NAME_LIMIT, type DxfTextStyle } from './dxfParse';

/** Níveis de `{` guardados no MTEXT; além disso o `{` e o `}` que o fecha não fazem nada. */
export const DXF_MTEXT_DEPTH_LIMIT = 32;

/** O que diz a fonte: o arquivo (sem diretórios, '' sem ele) e a família (XDATA, `\f`; '' sem ela), com negrito e itálico pedidos. */
export interface DxfFontRef {
  readonly file: string;
  readonly family: string;
  readonly bold: boolean;
  readonly italic: boolean;
}
export interface DxfTextFormat {
  readonly font: DxfFontRef;
  /** Altura de maiúscula em unidades do desenho (> 0). */
  readonly height: number;
  readonly color: string;
  readonly underline: boolean;
  readonly overline: boolean;
  readonly strike: boolean;
}
/** `characters` leva '\r' só entre os parágrafos do MTEXT. */
export interface DxfTextRun extends DxfTextFormat {
  readonly characters: string;
}

/** O nome sem os diretórios (`/` e `\`). */
const baseName = (path: string): string => {
  const i = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return (i < 0 ? path : path.slice(i + 1)).trim();
};

/** A referência de fonte de um estilo (o arquivo sem diretórios, a família e os flags do XDATA). Sem o estilo (arquivo sem tabela): a fonte `txt`, a de todo DXF antigo. */
export function styleFontRef(style: DxfTextStyle | undefined): DxfFontRef {
  if (!style) return { file: 'txt', family: '', bold: false, italic: false };
  return { file: baseName(style.font), family: style.family.trim(), bold: style.bold, italic: style.italic };
}

const sameFont = (a: DxfFontRef, b: DxfFontRef): boolean => a === b || (a.file === b.file && a.family === b.family && a.bold === b.bold && a.italic === b.italic);
const sameFormat = (a: DxfTextFormat, b: DxfTextFormat): boolean =>
  a === b || (sameFont(a.font, b.font) && a.height === b.height && a.color === b.color && a.underline === b.underline && a.overline === b.overline && a.strike === b.strike);

const isDigit = (code: number): boolean => code >= 48 && code <= 57;
const isHex = (code: number): boolean => isDigit(code) || (code >= 65 && code <= 70) || (code >= 97 && code <= 102);

/** O caractere do circunflexo `^c`: `(código − 64) mod 126` (`^I` tabulação, `^J` LF, `^ ` o próprio circunflexo). */
const caretChar = (code: number): number => (((code - 64) % 126) + 126) % 126;

const PERCENT = 37;

/** Acumula os caracteres de um trecho de cada vez e junta os seguintes de formato igual. */
class Runs {
  readonly out: DxfTextRun[] = [];
  private parts: string[] = [];
  private fmt: DxfTextFormat;
  constructor(base: DxfTextFormat) {
    this.fmt = base;
  }
  get format(): DxfTextFormat {
    return this.fmt;
  }
  set format(next: DxfTextFormat) {
    if (sameFormat(this.fmt, next)) return;
    this.flush();
    this.fmt = next;
  }
  push(text: string): void {
    this.parts.push(text);
  }
  private flush(): void {
    if (this.parts.length === 0) return;
    const characters = this.parts.join('');
    this.parts = [];
    const last = this.out[this.out.length - 1];
    if (last && sameFormat(last, this.fmt)) this.out[this.out.length - 1] = { ...last, characters: last.characters + characters };
    else this.out.push({ ...this.fmt, characters });
  }
  /** Os trechos, sem os '\r' do fim e sem trecho vazio. */
  finish(): DxfTextRun[] {
    this.flush();
    for (let i = this.out.length - 1; i >= 0; i--) {
      const run = this.out[i]!;
      let end = run.characters.length;
      while (end > 0 && run.characters.charCodeAt(end - 1) === 13) end--;
      if (end === run.characters.length) break;
      if (end === 0) {
        this.out.pop();
        continue;
      }
      this.out[i] = { ...run, characters: run.characters.slice(0, end) };
      break;
    }
    return this.out;
  }
}

/** O byte `value` pela página de código do arquivo (um byte só); '' se a página não o lê. */
function byteChar(value: number, codepage: string, decoders: Map<string, TextDecoder | null>): string {
  let decoder = decoders.get(codepage);
  if (decoder === undefined) {
    try {
      decoder = new TextDecoder(codepage);
    } catch {
      decoder = null;
    }
    decoders.set(codepage, decoder);
  }
  if (!decoder) return String.fromCharCode(value);
  return decoder.decode(new Uint8Array([value]));
}

/** O caractere de controle vira espaço (o CR é o separador de parágrafo do campo: nunca entra pelo texto do arquivo). */
const plain = (code: number): number => (code < 32 || code === 127 ? 32 : code);

/**
 * Os códigos `%%` no começo de `text[i]`: devolve o que escrever e quanto consumir, ou null se não é código (o `%` fica como texto). `toggle` liga e desliga sublinhado (`u`), sobrelinha (`o`) e
 * tachado (`k`).
 */
function percentCode(text: string, i: number, codepage: string, decoders: Map<string, TextDecoder | null>): { readonly write: string; readonly used: number; readonly toggle?: 'u' | 'o' | 'k' } | null {
  if (text.charCodeAt(i) !== PERCENT || text.charCodeAt(i + 1) !== PERCENT || i + 2 >= text.length) return null;
  const c = text.charCodeAt(i + 2);
  const lower = c | 32;
  if (lower === 99) return { write: 'Ø', used: 3 };
  if (lower === 100) return { write: '°', used: 3 };
  if (lower === 112) return { write: '±', used: 3 };
  if (c === PERCENT) return { write: '%', used: 3 };
  if (lower === 117) return { write: '', used: 3, toggle: 'u' };
  if (lower === 111) return { write: '', used: 3, toggle: 'o' };
  if (lower === 107) return { write: '', used: 3, toggle: 'k' };
  if (isDigit(c) && isDigit(text.charCodeAt(i + 3)) && isDigit(text.charCodeAt(i + 4))) {
    const value = Number(text.slice(i + 2, i + 5));
    if (value <= 255) return { write: byteChar(value, codepage, decoders), used: 5 };
  }
  return null;
}

const toggled = (f: DxfTextFormat, which: 'u' | 'o' | 'k'): DxfTextFormat =>
  which === 'u' ? { ...f, underline: !f.underline } : which === 'o' ? { ...f, overline: !f.overline } : { ...f, strike: !f.strike };

/** `\U+XXXX` (exatamente 4 dígitos hexadecimais) em `text[i]`: o caractere e o que consumir, ou null. */
function unicodeEscape(text: string, i: number): { readonly char: string; readonly used: number } | null {
  if (text.charCodeAt(i) !== 92 || text.charCodeAt(i + 1) !== 85 || text.charCodeAt(i + 2) !== 43) return null;
  for (let k = 3; k < 7; k++) if (!isHex(text.charCodeAt(i + k))) return null;
  return { char: String.fromCharCode(parseInt(text.slice(i + 3, i + 7), 16)), used: 7 };
}

/**
 * Os trechos de uma linha de TEXT (D9): `\U+XXXX`, depois a notação de circunflexo, depois os códigos `%%` (`%%u`, `%%o` e `%%k` ligam e desligam as linhas e dividem o trecho). Uma linha só:
 * tabulação, LF e qualquer outro caractere de controle viram espaço. Sem trecho para o texto vazio.
 */
export function textRuns(raw: string, base: DxfTextFormat, codepage: string): DxfTextRun[] {
  // 1. \U+XXXX; 2. circunflexo.
  const middle: number[] = [];
  for (let i = 0; i < raw.length; ) {
    const u = unicodeEscape(raw, i);
    if (u) {
      middle.push(u.char.charCodeAt(0));
      i += u.used;
    } else middle.push(raw.charCodeAt(i++));
  }
  const decoded: string[] = [];
  for (let i = 0; i < middle.length; i++) {
    const c = middle[i]!;
    if (c === 94 && i + 1 < middle.length) decoded.push(String.fromCharCode(caretChar(middle[++i]!)));
    else decoded.push(String.fromCharCode(c));
  }
  // 3. %%
  const text = decoded.join('');
  const runs = new Runs(base);
  const decoders = new Map<string, TextDecoder | null>();
  let from = 0;
  const literal = (end: number): void => {
    if (end <= from) return;
    let chunk = '';
    for (let k = from; k < end; k++) chunk += String.fromCharCode(plain(text.charCodeAt(k)));
    runs.push(chunk);
  };
  for (let i = 0; i < text.length; ) {
    if (text.charCodeAt(i) === PERCENT) {
      const code = percentCode(text, i, codepage, decoders);
      if (code) {
        literal(i);
        if (code.toggle) runs.format = toggled(runs.format, code.toggle);
        else {
          let chunk = '';
          for (const ch of code.write) chunk += String.fromCharCode(plain(ch.charCodeAt(0)));
          runs.push(chunk);
        }
        i += code.used;
        from = i;
        continue;
      }
    }
    i++;
  }
  literal(text.length);
  return runs.finish();
}

/** O número no começo de `text[i]` (sinal, dígitos e ponto), até o `;` ou o fim do número; devolve o valor (NaN sem número) e a posição depois do `;` opcional. */
function numberAt(text: string, i: number): { readonly value: number; readonly end: number; readonly relative: boolean } {
  let k = i;
  if (text[k] === '+' || text[k] === '-') k++;
  while (k < text.length && (isDigit(text.charCodeAt(k)) || text[k] === '.')) k++;
  const value = k > i ? Number(text.slice(i, k)) : NaN;
  const relative = text[k] === 'x' || text[k] === 'X';
  if (relative) k++;
  if (text[k] === ';') k++;
  return { value, end: k, relative };
}

/**
 * Os trechos de um MTEXT (D8 e D9). `codes` = os códigos não lidos vistos (`\S`, `\A`, `\Q`, `\T`, `\W`, `\p`), na ordem da primeira aparição; `columns` = viu `\N`. `colorOf` resolve `\C` com um índice de
 * 1 a 255 (a cor já com a transparência da entidade; null = a cor da entidade); `blockColor`, a cor do `\C0` (BYBLOCK) quando o texto está dentro de um bloco. Os `\P` do fim somem; o MTEXT sem nada fica sem trecho.
 */
export function mtextRuns(raw: string, base: DxfTextFormat, codepage: string, colorOf: (aci: number) => string | null, blockColor?: string): { readonly runs: DxfTextRun[]; readonly codes: readonly string[]; readonly columns: boolean } {
  const runs = new Runs(base);
  const decoders = new Map<string, TextDecoder | null>();
  const stack: DxfTextFormat[] = [];
  /** Quantos `{` além do limite ainda esperam o `}` (que não faz nada). */
  let ignored = 0;
  const codes: string[] = [];
  let columns = false;
  const seen = new Set<string>();
  const alpha = base.color.length === 9 ? base.color.slice(7) : '';
  const set = (patch: Partial<DxfTextFormat>): void => {
    runs.format = { ...runs.format, ...patch };
  };
  const unread = (letter: string): void => {
    if (!seen.has(letter)) {
      seen.add(letter);
      codes.push(`\\${letter}`);
    }
  };
  /** A posição do próximo `;` a partir de `from`; -1 sem ele (lembrado: um `;` ausente consome o resto, então a busca roda uma vez só). */
  let noSemicolonFrom = Infinity;
  const semicolon = (from: number): number => {
    if (from >= noSemicolonFrom) return -1;
    const at = raw.indexOf(';', from);
    if (at < 0) noSemicolonFrom = from;
    return at;
  };

  const n = raw.length;
  let i = 0;
  while (i < n) {
    const c = raw.charCodeAt(i);
    if (c === 123) {
      // {
      if (stack.length >= DXF_MTEXT_DEPTH_LIMIT) ignored++;
      else stack.push(runs.format);
      i++;
      continue;
    }
    if (c === 125) {
      // }
      if (ignored > 0) ignored--;
      else {
        const was = stack.pop();
        if (was) runs.format = was;
      }
      i++;
      continue;
    }
    if (c === 92) {
      // \
      const e = raw[i + 1];
      if (e === undefined) {
        runs.push('\\');
        i++;
        continue;
      }
      switch (e) {
        case 'P':
          runs.push('\r');
          i += 2;
          continue;
        case 'N':
          columns = true;
          runs.push('\r');
          i += 2;
          continue;
        case '~':
          runs.push('\u00a0');
          i += 2;
          continue;
        case '\\':
        case '{':
        case '}':
          runs.push(e);
          i += 2;
          continue;
        case 'L':
          set({ underline: true });
          i += 2;
          continue;
        case 'l':
          set({ underline: false });
          i += 2;
          continue;
        case 'O':
          set({ overline: true });
          i += 2;
          continue;
        case 'o':
          set({ overline: false });
          i += 2;
          continue;
        case 'K':
          set({ strike: true });
          i += 2;
          continue;
        case 'k':
          set({ strike: false });
          i += 2;
          continue;
        case 'X':
          i += 2;
          continue;
        case 'U': {
          const u = unicodeEscape(raw, i);
          if (u) {
            runs.push(u.char);
            i += u.used;
          } else {
            runs.push('\\U');
            i += 2;
          }
          continue;
        }
        case 'f':
        case 'F': {
          const end = semicolon(i + 2);
          const body = raw.slice(i + 2, end < 0 ? n : end);
          i = end < 0 ? n : end + 1;
          const parts = body.split('|');
          const name = (parts[0] ?? '').trim();
          if (name === '') continue;
          if (e === 'f') {
            let bold = false;
            let italic = false;
            for (const part of parts.slice(1)) {
              if (part === 'b1') bold = true;
              else if (part === 'i1') italic = true;
            }
            // O nome do \f e do \F cabe no limite do STYLE (a família perde o fim, o arquivo o começo do caminho): a fonte que falta leva o nome a cada trecho.
            set({ font: { file: '', family: name.slice(0, DXF_FONT_NAME_LIMIT), bold, italic } });
          } else set({ font: { file: baseName(name).slice(-DXF_FONT_NAME_LIMIT), family: '', bold: runs.format.font.bold, italic: runs.format.font.italic } });
          continue;
        }
        case 'H': {
          const num = numberAt(raw, i + 2);
          i = num.end;
          const value = Math.abs(num.value);
          if (!(value > 0) || !Number.isFinite(value)) continue;
          const height = num.relative ? runs.format.height * value : value;
          if (height > 0 && Number.isFinite(height)) set({ height });
          continue;
        }
        case 'C': {
          const num = numberAt(raw, i + 2);
          i = num.end;
          const v = num.value;
          if (!Number.isInteger(v)) continue;
          // 0 é BYBLOCK: `blockColor` (a cor que o INSERT passa, dentro de bloco) ou, sem ela, a cor da entidade; 256 é BYLAYER, a da entidade.
          if (v === 0) set({ color: blockColor ?? base.color });
          else if (v === 256) set({ color: base.color });
          else if (v >= 1 && v <= 255) set({ color: colorOf(v) ?? base.color });
          continue;
        }
        case 'c': {
          const num = numberAt(raw, i + 2);
          i = num.end;
          const v = num.value;
          if (!Number.isInteger(v) || v < 0 || v > 0xffffff) continue;
          // A ordem do valor é a invertida do formato (0xBBGGRR): o byte baixo é o vermelho.
          const hex = (v & 0xff).toString(16).padStart(2, '0') + ((v >> 8) & 0xff).toString(16).padStart(2, '0') + ((v >> 16) & 0xff).toString(16).padStart(2, '0');
          set({ color: `#${hex}${alpha}` });
          continue;
        }
        case 'S': {
          unread('S');
          const end = semicolon(i + 2);
          const body = raw.slice(i + 2, end < 0 ? n : end);
          i = end < 0 ? n : end + 1;
          let cut = -1;
          for (let k = 0; k < body.length; k++) {
            const ch = body[k]!;
            if (ch === '\\') {
              k++;
              continue;
            }
            if (ch === '/' || ch === '#' || ch === '^') {
              cut = k;
              break;
            }
          }
          const text = cut < 0 ? body : body.slice(0, cut) + (body[cut] === '^' ? ' ' : '/') + body.slice(cut + 1);
          runs.push(text.replace(/\\(.)/g, '$1').replace(/[\u0000-\u001f\u007f]/g, ' '));
          continue;
        }
        case 'A':
        case 'Q':
        case 'T':
        case 'W': {
          unread(e);
          const num = numberAt(raw, i + 2);
          i = num.end;
          continue;
        }
        case 'p': {
          unread('p');
          const end = semicolon(i + 2);
          i = end < 0 ? n : end + 1;
          continue;
        }
        default:
          // Outra letra: a barra e a letra ficam como texto.
          runs.push(`\\${e}`);
          i += 2;
          continue;
      }
    }
    if (c === PERCENT) {
      const code = percentCode(raw, i, codepage, decoders);
      if (code) {
        if (code.toggle) runs.format = toggled(runs.format, code.toggle);
        else runs.push(code.write.replace(/[\u0000-\u001f\u007f]/g, ' '));
        i += code.used;
        continue;
      }
    }
    if (c === 94 && i + 1 < n) {
      // Circunflexo: `^c` vira o caractere de controle `c`; o LF quebra o parágrafo, o resto vira espaço (a tabulação também).
      const code = caretChar(raw.charCodeAt(i + 1));
      runs.push(code === 10 ? '\r' : String.fromCharCode(plain(code)));
      i += 2;
      continue;
    }
    if (c === 10) runs.push('\r');
    else runs.push(String.fromCharCode(plain(c)));
    i++;
  }
  return { runs: runs.finish(), codes, columns };
}
