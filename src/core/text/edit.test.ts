import { describe, expect, it } from 'vitest';
import {
  clipboardText, deleteAtCaret, insertAtCaret, moveCaret, normalizeTypedText, replaceRange, selectAllText, selectedRuns, selectedText, selectionRange,
  textKeyCommand, wordAt, wordLeft, wordRight, type CaretNavigator, type KeyInput, type TextEditSession,
} from './edit';
import { textOf } from './field';
import { sampleField, sampleRun } from './fixtures';

const session = (anchor: number, caret = anchor): TextEditSession => ({ layer: 0, frame: 0, element: 0, anchor, caret });
const field = (text: string) => sampleField({ runs: [sampleRun({ characters: text })] });
const nav: CaretNavigator = { lineStart: () => 0, lineEnd: (i) => i + 100, vertical: (i, d) => i + 10 * d };
const key = (k: string, over: Partial<KeyInput> = {}): KeyInput => ({ key: k, code: k, ctrl: false, shift: false, alt: false, meta: false, ...over });

describe('edit: replaceRange, insertAtCaret e deleteAtCaret', () => {
  it('troca o trecho e o texto novo herda o trecho do caractere antes (ou o 1º)', () => {
    const f = sampleField({ runs: [sampleRun({ characters: 'ab', bold: true }), sampleRun({ characters: 'cd' })] });
    const out = replaceRange(f, 1, 3, 'XY');
    expect(textOf(out)).toBe('aXYd');
    expect(out.runs.map((r) => [r.characters, r.bold])).toEqual([['aXY', true], ['d', false]]);
    expect(f.runs).toHaveLength(2); // imutável
    expect(replaceRange(f, 0, 0, 'Z').runs[0]!.characters).toBe('Zab');
  });

  it('o campo que esvazia fica com 1 trecho vazio', () => {
    const out = replaceRange(field('abc'), 0, 3, '');
    expect(out.runs).toHaveLength(1);
    expect(out.runs[0]!.characters).toBe('');
  });

  it('Enter grava \\r; digitar troca o trecho e o cursor fica depois', () => {
    const r = insertAtCaret(field('abc'), session(1, 2), '\r')!;
    expect(textOf(r.field)).toBe('a\rc');
    expect(r.session).toMatchObject({ anchor: 2, caret: 2 });
    expect(insertAtCaret(field('abc'), session(1), '')).toBeNull();
  });

  it('Backspace e Delete: um caractere, o trecho, ou um par UTF-16 inteiro; nada a apagar = null', () => {
    expect(textOf(deleteAtCaret(field('abc'), session(2), 'backward')!.field)).toBe('ac');
    expect(textOf(deleteAtCaret(field('abc'), session(1), 'forward')!.field)).toBe('ac');
    expect(textOf(deleteAtCaret(field('abc'), session(0, 2), 'backward')!.field)).toBe('c');
    expect(deleteAtCaret(field('abc'), session(0), 'backward')).toBeNull();
    expect(deleteAtCaret(field('abc'), session(3), 'forward')).toBeNull();
    const emoji = field('a\u{1F600}b');
    expect(textOf(deleteAtCaret(emoji, session(3), 'backward')!.field)).toBe('ab');
    expect(textOf(deleteAtCaret(emoji, session(1), 'forward')!.field)).toBe('ab');
  });

  it('selectedText, selectedRuns e insertAtCaret com trechos', () => {
    const f = sampleField({ runs: [sampleRun({ characters: 'ab', bold: true }), sampleRun({ characters: 'cd' })] });
    expect(selectedText(f, session(1, 3))).toBe('bc');
    expect(selectedRuns(f, session(3, 1)).map((r) => [r.characters, r.bold])).toEqual([['b', true], ['c', false]]);
    const pasted = insertAtCaret(field('xy'), session(1), '', selectedRuns(f, session(1, 3)))!;
    expect(textOf(pasted.field)).toBe('xbcy');
    expect(pasted.field.runs.map((r) => [r.characters, r.bold])).toEqual([['x', false], ['b', true], ['cy', false]]);
    expect(pasted.session.caret).toBe(3);
  });
});

describe('edit: mover o cursor', () => {
  const text = 'um dois tres';
  it('←/→ recolhem o trecho na ponta sem andar; Ctrl+← começo da anterior; Ctrl+→ começo da próxima', () => {
    expect(moveCaret(session(2, 5), text, nav, 'left', false)).toMatchObject({ anchor: 2, caret: 2 });
    expect(moveCaret(session(5, 2), text, nav, 'right', false)).toMatchObject({ anchor: 5, caret: 5 });
    expect(moveCaret(session(5), text, nav, 'left', false).caret).toBe(4);
    expect(moveCaret(session(12), text, nav, 'wordLeft', false).caret).toBe(8);
    expect(moveCaret(session(8), text, nav, 'wordLeft', false).caret).toBe(3);
    expect(moveCaret(session(0), text, nav, 'wordRight', false).caret).toBe(3);
    expect(moveCaret(session(3), text, nav, 'wordRight', false).caret).toBe(8);
    expect(moveCaret(session(0), text, nav, 'left', false).caret).toBe(0);
    expect(moveCaret(session(12), text, nav, 'right', false).caret).toBe(12);
  });

  it('Shift estende pela âncora; selectAllText escolhe tudo', () => {
    const a = moveCaret(session(10), text, nav, 'lineStart', true);
    expect(a).toMatchObject({ anchor: 10, caret: 0 });
    expect(selectionRange(a)).toEqual([0, 10]);
    expect(moveCaret(a, text, nav, 'right', true)).toMatchObject({ anchor: 10, caret: 1 });
    expect(selectAllText(session(3), text)).toMatchObject({ anchor: 0, caret: 12 });
  });

  it('↑/↓ com trecho recolhem na ponta da seta e andam; Home/End usam o navegador', () => {
    expect(moveCaret(session(2, 5), text, nav, 'down', false).caret).toBe(12); // 5 + 10 passa do fim
    expect(moveCaret(session(2, 5), text, nav, 'up', false).caret).toBe(0); // 2 - 10 < 0
    expect(moveCaret(session(5), text, { ...nav, lineEnd: () => 9 }, 'lineEnd', false).caret).toBe(9);
  });

  it('wordAt escolhe a palavra sem o espaço depois; num espaço, o espaço', () => {
    expect(wordAt(text, 4)).toEqual([3, 7]);
    expect(wordAt(text, 7)).toEqual([7, 8]);
    expect(wordAt(text, 12)).toEqual([8, 12]);
    expect(wordAt('', 0)).toEqual([0, 0]);
    expect(wordLeft('a b', 3)).toBe(2);
    expect(wordRight('a b', 0)).toBe(2);
  });
});

describe('edit: texto de fora e área de transferência', () => {
  it('normalizeTypedText: CRLF, LF e CR viram \\r; Tab sai', () => {
    expect(normalizeTypedText('linha A\r\nlinha\tB')).toBe('linha A\rlinhaB');
    expect(normalizeTypedText('a\nb\rc')).toBe('a\rb\rc');
  });
  it('clipboardText: \\r vira \\r\\n no win32 e \\n no linux', () => {
    expect(clipboardText('a\rb', 'win32')).toBe('a\r\nb');
    expect(clipboardText('a\rb', 'linux')).toBe('a\nb');
  });
});

describe('edit: a tabela de teclas', () => {
  it('letras e teclas mortas são type; Enter, Esc, Backspace, Delete, Tab', () => {
    expect(textKeyCommand(key('v'))).toEqual({ kind: 'type' });
    expect(textKeyCommand(key('q', { shift: true }))).toEqual({ kind: 'type' });
    expect(textKeyCommand(key('Dead'))).toEqual({ kind: 'type' });
    expect(textKeyCommand(key('Process'))).toEqual({ kind: 'type' });
    expect(textKeyCommand(key(' '))).toEqual({ kind: 'type' });
    expect(textKeyCommand(key('Enter'))).toEqual({ kind: 'newline' });
    expect(textKeyCommand(key('Escape'))).toEqual({ kind: 'exit' });
    expect(textKeyCommand(key('Backspace'))).toEqual({ kind: 'delete', direction: 'backward' });
    expect(textKeyCommand(key('Delete'))).toEqual({ kind: 'delete', direction: 'forward' });
    expect(textKeyCommand(key('Tab'))).toEqual({ kind: 'ignore' });
  });
  it('setas, Home/End, Ctrl+setas e Shift', () => {
    expect(textKeyCommand(key('ArrowLeft', { ctrl: true, shift: true }))).toEqual({ kind: 'move', move: 'wordLeft', extend: true });
    expect(textKeyCommand(key('ArrowDown'))).toEqual({ kind: 'move', move: 'down', extend: false });
    expect(textKeyCommand(key('Home', { shift: true }))).toEqual({ kind: 'move', move: 'lineStart', extend: true });
    expect(textKeyCommand(key('End'))).toEqual({ kind: 'move', move: 'lineEnd', extend: false });
  });
  it('Ctrl+Z/Y, Ctrl+C/X/V, Ctrl+A; F5 e Ctrl+S seguem para o programa; Ctrl+Shift+V nada', () => {
    expect(textKeyCommand(key('z', { ctrl: true }))).toEqual({ kind: 'undo' });
    expect(textKeyCommand(key('y', { ctrl: true }))).toEqual({ kind: 'redo' });
    expect(textKeyCommand(key('c', { ctrl: true }))).toEqual({ kind: 'copy' });
    expect(textKeyCommand(key('x', { ctrl: true }))).toEqual({ kind: 'cut' });
    expect(textKeyCommand(key('v', { ctrl: true }))).toEqual({ kind: 'paste' });
    expect(textKeyCommand(key('V', { ctrl: true, shift: true }))).toEqual({ kind: 'ignore' });
    expect(textKeyCommand(key('a', { ctrl: true }))).toEqual({ kind: 'selectAll' });
    expect(textKeyCommand(key('F5'))).toBeNull();
    expect(textKeyCommand(key('s', { ctrl: true }))).toBeNull();
    expect(textKeyCommand(key('F10', { ctrl: true }))).toBeNull();
  });
  it('AltGr (Ctrl+Alt com a letra pronta) digita', () => {
    expect(textKeyCommand(key('€', { ctrl: true, alt: true }))).toEqual({ kind: 'type' });
  });
});

describe('edit: estilo pendente e Ctrl+Alt+setas', () => {
  it('cursor sem trecho: o pendente vai no que for digitado; mover o cursor e Ctrl+A o descartam', () => {
    const s: TextEditSession = { ...session(1), pending: { bold: true, size: 20 } };
    const out = insertAtCaret(field('abc'), s, 'X')!;
    expect(out.field.runs.map((r) => [r.characters, r.bold, r.size])).toEqual([['a', false, 12], ['X', true, 20], ['bc', false, 12]]);
    expect(out.session.pending).toBeUndefined();
    expect(moveCaret(s, 'abc', nav, 'right', false).pending).toBeUndefined();
    expect(selectAllText(s, 'abc').pending).toBeUndefined();
    expect(deleteAtCaret(field('abc'), s, 'backward')!.session.pending).toBeUndefined();
  });

  it('Ctrl+Alt+←/→/↑ não são da edição (Letter Spacing); Ctrl+Alt+↓ é engolida', () => {
    for (const k of ['ArrowLeft', 'ArrowRight', 'ArrowUp']) expect(textKeyCommand(key(k, { ctrl: true, alt: true })), k).toBeNull();
    expect(textKeyCommand(key('ArrowDown', { ctrl: true, alt: true }))).toEqual({ kind: 'ignore' });
  });
});
