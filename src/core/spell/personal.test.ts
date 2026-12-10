import { describe, expect, it } from 'vitest';
import { addPersonalWord, personalFileText, personalWords } from './personal';

describe('dicionário pessoal', () => {
  it('arquivo vazio = sem palavras', () => {
    expect(personalWords('')).toEqual([]);
    expect(personalWords('\n\n  \n')).toEqual([]);
  });

  it('uma palavra por linha, \\n ou \\r\\n, sem espaço nas pontas e sem BOM', () => {
    expect(personalWords('﻿abcq\r\n  Wrdy \n\nqqzz')).toEqual(['abcq', 'Wrdy', 'qqzz']);
  });

  it('addPersonalWord no fim, sem repetir sem diferença de maiúsculas', () => {
    expect(addPersonalWord('', 'abcq')).toBe('abcq\n');
    expect(addPersonalWord('abcq\n', 'Wrdy')).toBe('abcq\nWrdy\n');
    expect(addPersonalWord('abcq\n', 'ABCQ')).toBe('abcq\n');
    expect(addPersonalWord('abcq', '  ')).toBe('abcq');
  });

  it('personalFileText normaliza o que foi digitado', () => {
    expect(personalFileText('abcq\r\n\r\n Wrdy  \n')).toBe('abcq\nWrdy\n');
    expect(personalFileText('  \n')).toBe('');
  });
});
