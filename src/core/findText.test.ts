// A busca de texto e de fonte do Find and Replace (puro).
import { describe, expect, it } from 'vitest';
import { fieldMatchesFont, textOccurrences, type TextSearch } from './findText';
import { sampleField, sampleRun } from './text/fixtures';

const base: TextSearch = { text: 'hello', wholeWord: false, matchCase: false, regex: false };
const SUBJECT = 'Hello world, hello!';
const at = (s: Partial<TextSearch>, subject = SUBJECT) => textOccurrences(subject, { ...base, ...s });

describe('textOccurrences', () => {
  it('literal sem caixa: as duas ocorrências, da esquerda para a direita', () => {
    expect(at({})).toEqual([[0, 5], [13, 18]]);
    expect(at({ text: 'xyz' })).toEqual([]);
  });
  it('Match case', () => {
    expect(at({ matchCase: true })).toEqual([[13, 18]]);
  });
  it('Whole word só com espaço ou a ponta (hello! não casa; hell nunca)', () => {
    expect(at({ wholeWord: true })).toEqual([[0, 5]]);
    expect(at({ wholeWord: true, text: 'hell' })).toEqual([]);
    expect(at({ wholeWord: true }, 'hello hello')).toEqual([[0, 5], [6, 11]]);
  });
  it('regex com ^ = começo do texto; inválida e texto vazio = null', () => {
    expect(at({ regex: true, text: 'h.llo' })).toEqual([[0, 5], [13, 18]]);
    expect(at({ regex: true, text: '^hello' })).toEqual([[0, 5]]);
    expect(at({ regex: true, text: '(' })).toBeNull();
    expect(at({ text: '' })).toBeNull();
  });
  it('casamento vazio não conta e não trava', () => {
    expect(at({ regex: true, text: 'x*' })).toEqual([]);
  });
});

describe('fieldMatchesFont', () => {
  const env = { catalog: [], mapping: [], defaultFont: '_sans' };
  const field = sampleField({ runs: [sampleRun({ characters: 'A', face: 'Arial', postScript: '', size: 24 }), sampleRun({ characters: 'B', face: 'Times New Roman', postScript: '', size: 18, bold: true })] });
  it('família sem caixa, estilo pelos flags, faixa inclusiva', () => {
    expect(fieldMatchesFont(field, { family: 'arial', style: null, size: null }, env)).toBe(true);
    expect(fieldMatchesFont(field, { family: 'Times New Roman', style: 'Regular', size: null }, env)).toBe(false);
    expect(fieldMatchesFont(field, { family: 'Times New Roman', style: 'Bold', size: null }, env)).toBe(true);
    expect(fieldMatchesFont(field, { family: null, style: null, size: [15, 20] }, env)).toBe(true);
    expect(fieldMatchesFont(field, { family: null, style: null, size: [24, 24] }, env)).toBe(true);
    expect(fieldMatchesFont(field, { family: null, style: null, size: [25, 30] }, env)).toBe(false);
    // Os três conferem no mesmo trecho: Arial com 18 não existe.
    expect(fieldMatchesFont(field, { family: 'Arial', style: null, size: [15, 20] }, env)).toBe(false);
  });
});
