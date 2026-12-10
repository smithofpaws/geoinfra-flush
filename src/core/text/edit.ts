// O modelo de edição do campo de texto (puro): sessão (campo, âncora, cursor), inserir, apagar, mover, palavra, normalizar o
// texto colado, o texto que vai para a área de transferência e a tabela de teclas da edição. Não conhece layout: recebe um
// CaretNavigator (caret.ts)..
import { textOf, type TextField, type TextRun } from './field';

/** A edição de um campo: onde ele está (no nível do palco que o editor enxerga: cena, grupo ou símbolo) e o trecho [âncora, cursor]. */
export interface TextEditSession {
  readonly layer: number;
  readonly frame: number; // o keyframe do conteúdo (frameContentAt)
  readonly element: number; // índice em content.elements
  readonly anchor: number; // UTF-16
  readonly caret: number; // UTF-16; anchor === caret = sem trecho
  /** Atributos de caractere escolhidos com o cursor sem trecho; o próximo texto digitado os leva. Ausente = nenhum. */
  readonly pending?: PendingAttrs;
}

export type PendingAttrs = Partial<Pick<TextRun, 'face' | 'postScript' | 'fontKind' | 'size' | 'bold' | 'italic' | 'fillColor' | 'letterSpacing' | 'autoKern' | 'characterPosition' | 'url' | 'target'>>;

/** A mesma sessão sem o estilo pendente (mover o cursor, Ctrl+A e escolher o trecho o descartam, como um campo do Windows). */
export function withoutPending(s: TextEditSession): TextEditSession {
  if (!s.pending) return s;
  const { pending: _p, ...rest } = s;
  return rest;
}

export interface CaretNavigator {
  lineStart(index: number): number;
  lineEnd(index: number): number;
  /** Mesmo x na linha de cima/baixo; nas pontas, 0 / length. */
  vertical(index: number, direction: -1 | 1): number;
}

export type CaretMove = 'left' | 'right' | 'wordLeft' | 'wordRight' | 'lineStart' | 'lineEnd' | 'up' | 'down';
export type TextKeyCommand =
  | { readonly kind: 'move'; readonly move: CaretMove; readonly extend: boolean }
  | { readonly kind: 'delete'; readonly direction: 'backward' | 'forward' }
  | { readonly kind: 'newline' }
  | { readonly kind: 'selectAll' }
  | { readonly kind: 'exit' } // Esc
  | { readonly kind: 'copy' }
  | { readonly kind: 'cut' }
  | { readonly kind: 'paste' }
  | { readonly kind: 'undo' }
  | { readonly kind: 'redo' }
  | { readonly kind: 'type' } // tecla de caractere (inclusive 'Dead' e 'Process'): o texto vem pelo input; nenhum atalho
  | { readonly kind: 'ignore' }; // engolida sem efeito (Tab, Ctrl+Shift+V)

export interface KeyInput {
  readonly key: string;
  readonly code: string;
  readonly ctrl: boolean;
  readonly shift: boolean;
  readonly alt: boolean;
  readonly meta: boolean;
}

/**
 * A tabela da edição; null = a tecla não é da edição e segue para os atalhos do programa (F-teclas, Ctrl+S, Ctrl+F10...).
 * Teclas mortas e IME ('Dead', 'Process') são 'type': o texto composto chega pelo input da caixa escondida.
 */
export function textKeyCommand(k: KeyInput): TextKeyCommand | null {
  const mod = k.ctrl || k.meta;
  // AltGr no Windows chega como Ctrl+Alt com a letra pronta.
  const altGr = k.ctrl && k.alt && k.key.length === 1;
  if (k.key === 'Dead' || k.key === 'Process' || k.key === 'Unidentified') return { kind: 'type' };
  if (k.ctrl && k.alt && (k.key === 'ArrowLeft' || k.key === 'ArrowRight' || k.key === 'ArrowUp')) return null;
  if (k.ctrl && k.alt && k.key === 'ArrowDown') return { kind: 'ignore' };
  switch (k.key) {
    case 'Escape':
      return { kind: 'exit' };
    case 'Enter':
      return { kind: 'newline' };
    case 'Backspace':
      return { kind: 'delete', direction: 'backward' };
    case 'Delete':
      return { kind: 'delete', direction: 'forward' };
    case 'Tab':
      return { kind: 'ignore' };
    case 'ArrowLeft':
      return { kind: 'move', move: mod ? 'wordLeft' : 'left', extend: k.shift };
    case 'ArrowRight':
      return { kind: 'move', move: mod ? 'wordRight' : 'right', extend: k.shift };
    case 'ArrowUp':
      return { kind: 'move', move: 'up', extend: k.shift };
    case 'ArrowDown':
      return { kind: 'move', move: 'down', extend: k.shift };
    case 'Home':
      return { kind: 'move', move: 'lineStart', extend: k.shift };
    case 'End':
      return { kind: 'move', move: 'lineEnd', extend: k.shift };
    default:
  }
  if (altGr) return { kind: 'type' };
  if (mod && !k.alt) {
    switch (k.key.toLowerCase()) {
      case 'a':
        return k.shift ? null : { kind: 'selectAll' };
      case 'c':
        return k.shift ? null : { kind: 'copy' };
      case 'x':
        return k.shift ? null : { kind: 'cut' };
      case 'v':
        return k.shift ? { kind: 'ignore' } : { kind: 'paste' };
      case 'z':
        return k.shift ? null : { kind: 'undo' };
      case 'y':
        return k.shift ? null : { kind: 'redo' };
      default:
        return null;
    }
  }
  if (!mod && !k.alt && k.key.length >= 1 && [...k.key].length === 1) return { kind: 'type' };
  return null;
}

export const selectionRange = (s: TextEditSession): readonly [number, number] => (s.anchor <= s.caret ? [s.anchor, s.caret] : [s.caret, s.anchor]);

const sameAttrs = (a: TextRun, b: TextRun): boolean => {
  const { characters: _a, ...ra } = a;
  const { characters: _b, ...rb } = b;
  return JSON.stringify(ra) === JSON.stringify(rb);
};

/** Junta os vizinhos de mesmo atributo, tira os vazios e garante ≥ 1 trecho ('' no campo vazio, com o trecho `fallback`). */
export function tidyRuns(runs: readonly TextRun[], fallback: TextRun): readonly TextRun[] {
  const out: TextRun[] = [];
  for (const r of runs) {
    if (r.characters === '') continue;
    const last = out[out.length - 1];
    if (last && sameAttrs(last, r)) out[out.length - 1] = { ...last, characters: last.characters + r.characters };
    else out.push(r);
  }
  return out.length ? out : [{ ...fallback, characters: '' }];
}

/**
 * Troca [start, end) por `insert` nos trechos: o texto novo herda o trecho do caractere antes de start (ou o 1º); trechos vazios saem;
 * sempre ≥ 1 trecho ('' no campo vazio). Com `runs`, o inserido leva esses trechos (colar do Flush). Não muda a área.
 */
export function replaceRange(field: TextField, start: number, end: number, insert: string, runs?: readonly TextRun[], pending?: PendingAttrs): TextField {
  const before: TextRun[] = [];
  const after: TextRun[] = [];
  let pos = 0;
  let inherit: TextRun = field.runs[0]!;
  for (const run of field.runs) {
    const len = run.characters.length;
    const cutBefore = Math.max(0, Math.min(len, start - pos));
    const cutAfter = Math.max(0, Math.min(len, end - pos));
    if (cutBefore > 0) {
      before.push({ ...run, characters: run.characters.slice(0, cutBefore) });
      inherit = run;
    }
    if (cutAfter < len) after.push({ ...run, characters: run.characters.slice(cutAfter) });
    pos += len;
  }
  const middle: TextRun[] = runs && runs.length ? [...runs] : insert === '' ? [] : [{ ...inherit, ...(pending ?? {}), characters: insert }];
  return { ...field, runs: tidyRuns([...before, ...middle, ...after], inherit) };
}

type Edited = { readonly field: TextField; readonly session: TextEditSession };

/** Digitar ou colar: troca o trecho (ou insere no cursor); o cursor fica depois do inserido. '' sem trecho = null. */
export function insertAtCaret(field: TextField, s: TextEditSession, text: string, runs?: readonly TextRun[]): Edited | null {
  const [a, b] = selectionRange(s);
  const inserted = runs && runs.length ? runs.reduce((n, r) => n + r.characters.length, 0) : text.length;
  if (inserted === 0 && a === b) return null;
  const next = replaceRange(field, a, b, text, runs, s.pending);
  const caret = a + inserted;
  return { field: next, session: { ...withoutPending(s), anchor: caret, caret } };
}

/** Backspace/Delete: o trecho, ou um caractere (um par UTF-16 inteiro). null = nada a apagar (sem passo). */
export function deleteAtCaret(field: TextField, s: TextEditSession, direction: 'backward' | 'forward'): Edited | null {
  const text = textOf(field);
  const [a, b] = selectionRange(s);
  let from = a;
  let to = b;
  if (a === b) {
    if (direction === 'backward') {
      if (a === 0) return null;
      from = a - (isLow(text, a - 1) && isHigh(text, a - 2) ? 2 : 1);
    } else {
      if (a >= text.length) return null;
      to = a + (isHigh(text, a) && isLow(text, a + 1) ? 2 : 1);
    }
  }
  return { field: replaceRange(field, from, to, ''), session: { ...withoutPending(s), anchor: from, caret: from } };
}

const isHigh = (t: string, i: number): boolean => i >= 0 && i < t.length && t.charCodeAt(i) >= 0xd800 && t.charCodeAt(i) <= 0xdbff;
const isLow = (t: string, i: number): boolean => i >= 0 && i < t.length && t.charCodeAt(i) >= 0xdc00 && t.charCodeAt(i) <= 0xdfff;
const isSpace = (c: string): boolean => c === ' ' || c === '\t' || c === '\r' || c === '\n' || c === ' ';

/** Começo da palavra anterior (como o Ctrl+← do Windows). */
export function wordLeft(text: string, index: number): number {
  let j = Math.min(Math.max(index, 0), text.length);
  while (j > 0 && isSpace(text[j - 1]!)) j--;
  while (j > 0 && !isSpace(text[j - 1]!)) j--;
  return j;
}

/** Começo da próxima palavra, depois dos espaços (como o Ctrl+→ do Windows). */
export function wordRight(text: string, index: number): number {
  let j = Math.min(Math.max(index, 0), text.length);
  while (j < text.length && !isSpace(text[j]!)) j++;
  while (j < text.length && isSpace(text[j]!)) j++;
  return j;
}

/** A palavra sob index: [início, fim) sem o espaço depois; num espaço, o espaço. */
export function wordAt(text: string, index: number): readonly [number, number] {
  if (text.length === 0) return [0, 0];
  const i = Math.min(Math.max(index, 0), text.length - 1);
  if (isSpace(text[i]!)) return [i, i + 1];
  let a = i;
  let b = i + 1;
  while (a > 0 && !isSpace(text[a - 1]!)) a--;
  while (b < text.length && !isSpace(text[b]!)) b++;
  return [a, b];
}

/**
 * Setas, Home/End, Ctrl+setas, com ou sem Shift; com trecho e sem Shift, ←/→ (e Ctrl) recolhem na ponta da seta sem andar, e ↑/↓
 * recolhem na ponta da seta e andam a partir dela. Shift estende pela âncora.
 */
export function moveCaret(s: TextEditSession, text: string, nav: CaretNavigator, move: CaretMove, extend: boolean): TextEditSession {
  const [a, b] = selectionRange(s);
  const hasRange = a !== b;
  const stepLeft = (i: number): number => (i > 0 ? i - (isLow(text, i - 1) && isHigh(text, i - 2) ? 2 : 1) : 0);
  const stepRight = (i: number): number => (i < text.length ? i + (isHigh(text, i) && isLow(text, i + 1) ? 2 : 1) : text.length);
  let caret: number;
  if (!extend && hasRange && (move === 'left' || move === 'wordLeft')) caret = a;
  else if (!extend && hasRange && (move === 'right' || move === 'wordRight')) caret = b;
  else {
    const from = !extend && hasRange && (move === 'up' || move === 'down') ? (move === 'up' ? a : b) : s.caret;
    switch (move) {
      case 'left':
        caret = stepLeft(from);
        break;
      case 'right':
        caret = stepRight(from);
        break;
      case 'wordLeft':
        caret = wordLeft(text, from);
        break;
      case 'wordRight':
        caret = wordRight(text, from);
        break;
      case 'lineStart':
        caret = nav.lineStart(from);
        break;
      case 'lineEnd':
        caret = nav.lineEnd(from);
        break;
      case 'up':
        caret = nav.vertical(from, -1);
        break;
      default:
        caret = nav.vertical(from, 1);
    }
  }
  caret = Math.min(Math.max(caret, 0), text.length);
  return { ...withoutPending(s), anchor: extend ? s.anchor : caret, caret };
}

export function selectAllText(s: TextEditSession, text: string): TextEditSession {
  return { ...withoutPending(s), anchor: 0, caret: text.length };
}

/** O texto colado ou composto: CRLF, LF e CR → '\r'; Tab e os outros controles saem. */
export function normalizeTypedText(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\r\n|\n|\r/g, '\r').replace(/[\u0000-\u000c\u000e-\u001f\u007f]/g, '');
}

export function selectedText(field: TextField, s: TextEditSession): string {
  const [a, b] = selectionRange(s);
  return textOf(field).slice(a, b);
}

/** Os trechos do trecho escolhido (cada um com os atributos de origem). */
export function selectedRuns(field: TextField, s: TextEditSession): readonly TextRun[] {
  const [a, b] = selectionRange(s);
  const out: TextRun[] = [];
  let pos = 0;
  for (const run of field.runs) {
    const len = run.characters.length;
    const from = Math.max(a - pos, 0);
    const to = Math.min(b - pos, len);
    if (to > from) out.push({ ...run, characters: run.characters.slice(from, to) });
    pos += len;
  }
  return out;
}

/** O texto para a área de transferência do sistema: '\r' → '\r\n' em 'win32', '\n' nos outros. */
export function clipboardText(text: string, platform: string): string {
  return text.replace(/\r/g, platform === 'win32' ? '\r\n' : '\n');
}
