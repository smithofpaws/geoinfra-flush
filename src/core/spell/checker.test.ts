import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createSpellChecker, withPersonalWord } from './checker';
import { parseHunspell } from './hunspell';

const OPTS = { split: true, typographical: true, phonetic: false };
const en = parseHunspell(readFileSync('resources/dictionaries/en_US/en_US.aff', 'utf8'), readFileSync('resources/dictionaries/en_US/en_US.dic', 'utf8'));
const tiny = parseHunspell('SET UTF-8\nTRY abcdefghijklmnopqrstuvwxyz\n', '2\nabacus\nzebra\n');

describe('SpellChecker', () => {
  it('conhecida em algum dicionário marcado', () => {
    const c = createSpellChecker([tiny, en], []);
    expect(c.isCorrect('zebra')).toBe(true);
    expect(c.isCorrect('world')).toBe(true);
    expect(c.isCorrect('wrdx')).toBe(false);
    expect(createSpellChecker([tiny], []).isCorrect('world')).toBe(false);
  });

  it('pessoal sem diferença de maiúsculas', () => {
    const c = createSpellChecker([en], ['abcq', 'Wrdy']);
    expect(c.isCorrect('ABCQ')).toBe(true);
    expect(c.isCorrect('wrdy')).toBe(true);
    expect(c.isCorrect('wrdx')).toBe(false);
  });

  it('as sugestões seguem a ordem dos dicionários e param em 20', () => {
    const c = createSpellChecker([tiny, en], []);
    const s = c.suggest('zebrr', OPTS);
    expect(s[0]).toBe('zebra');
    expect(s.length).toBeLessThanOrEqual(20);
    expect(new Set(s).size).toBe(s.length);
  });

  it('withPersonalWord vale na hora e entra nas sugestões', () => {
    const base = createSpellChecker([en], []);
    expect(base.isCorrect('abcq')).toBe(false);
    const next = withPersonalWord(base, 'abcq');
    expect(next.isCorrect('ABCQ')).toBe(true);
    expect(base.isCorrect('abcq')).toBe(false); // o original não mudou
    expect(next.suggest('abcw', OPTS)).toContain('abcq');
    expect(base.suggest('abcw', OPTS)).not.toContain('abcq');
  });

  it('o pessoal que se parece entra nas sugestões sem estourar 20', () => {
    const c = createSpellChecker([en], ['Wrdy']);
    const s = c.suggest('Wrdx', OPTS);
    expect(s).toContain('Wrdy');
    expect(s.length).toBeLessThanOrEqual(20);
  });
});
