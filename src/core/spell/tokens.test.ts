import { describe, expect, it } from 'vitest';
import { FACTORY_SPELLING_SETUP } from './setup';
import { deleteWordRange, spellTokens, type CheckingOptions } from './tokens';

const F = FACTORY_SPELLING_SETUP.checking;
const OFF: CheckingOptions = Object.fromEntries(Object.keys(F).map((k) => [k, false])) as unknown as CheckingOptions;
const words = (text: string, o: CheckingOptions = F) => spellTokens(text, o).map((t) => t.word);
const SAMPLE = "ABCQ abcq1 dont't Qwzx's MIxqCase Wrdd-Wrdz http://wwwq.zzq the the";

describe('spellTokens: as Checking options do original (cenário o5)', () => {
  it('http://wwwq.zzq → http e wwwq.zzq', () => {
    expect(words('http://wwwq.zzq')).toEqual(['http', 'wwwq.zzq']);
  });

  it('de fábrica, o texto de o5 dá as palavras que o original apontou', () => {
    // O dicionário decide o que está errado; aqui só o que chega a ele (ABCQ fica de fora, a repetida vem marcada).
    expect(words(SAMPLE)).toEqual(['abcq1', 'dont', 't', 'Qwzx', 's', 'MIxqCase', 'Wrdd', 'Wrdz', 'http', 'wwwq.zzq', 'the', 'the']);
    const last = spellTokens(SAMPLE, F).at(-1)!;
    expect(last.duplicate).toBe(true);
    expect(SAMPLE.slice(last.start, last.end)).toBe('the');
  });

  it('todas desmarcadas: as palavras vêm inteiras e a repetida não é marcada', () => {
    const t = spellTokens(SAMPLE, OFF);
    expect(t.map((x) => x.word)).toEqual(['ABCQ', 'abcq1', "dont't", "Qwzx's", 'MIxqCase', 'Wrdd-Wrdz', 'http', 'wwwq.zzq', 'the', 'the']);
    expect(t.some((x) => x.duplicate)).toBe(false);
  });

  it('Split contracted e possessivos', () => {
    expect(words("dont't Qwzx's", { ...OFF, splitContracted: true })).toEqual(['dont', 't', 'Qwzx', 's']);
    // Sem o Split, Ignore possessives verifica só o dono.
    const t = spellTokens("Qwzx's", { ...OFF, ignorePossessives: true });
    expect(t.map((x) => x.word)).toEqual(['Qwzx']);
    expect([t[0]!.start, t[0]!.end]).toEqual([0, 4]);
    expect(words("it’s", { ...OFF, splitContracted: true })).toEqual(['it', 's']);
  });

  it('Split hyphenated', () => {
    expect(words('Wrdd-Wrdz', { ...OFF, splitHyphenated: true })).toEqual(['Wrdd', 'Wrdz']);
    expect(words('Wrdd-Wrdz', OFF)).toEqual(['Wrdd-Wrdz']);
  });

  it('Ignore UPPERCASE / MIxedCasE / first capped / numbers / non-alphabetic', () => {
    expect(words('ABC abc Abc', { ...OFF, ignoreUppercase: true })).toEqual(['abc', 'Abc']);
    expect(words('MIxqCase Mixed mixed', { ...OFF, ignoreMixedCase: true })).toEqual(['Mixed', 'mixed']);
    expect(words('Abc ABc abc', { ...OFF, ignoreFirstCapped: true })).toEqual(['ABc', 'abc']);
    expect(words('abc1 abc 12', { ...OFF, ignoreWithNumbers: true })).toEqual(['abc', '12']);
    expect(words('abc 12 1.5', { ...OFF, ignoreNonAlphabetic: true })).toEqual(['abc']);
    expect(words('abc 12', OFF)).toEqual(['abc', '12']);
  });

  it('endereço inteiro com Ignore internet/file addresses', () => {
    const o = { ...OFF, ignoreAddresses: true };
    expect(words('go http://wwwq.zzq now', o)).toEqual(['go', 'now']);
    expect(words('www.exemplo.com a@b.c C:\\x\\y z', o)).toEqual(['z']);
    expect(words('c:/dir/file x', o)).toEqual(['x']);
  });

  it('duplicada só com espaço entre elas', () => {
    expect(spellTokens('the the', { ...OFF, findDuplicates: true }).map((t) => t.duplicate)).toEqual([false, true]);
    expect(spellTokens('the, the', { ...OFF, findDuplicates: true }).map((t) => t.duplicate)).toEqual([false, false]);
    expect(spellTokens('The  the', { ...OFF, findDuplicates: true }).map((t) => t.duplicate)).toEqual([false, true]);
    expect(spellTokens('the a the', { ...OFF, findDuplicates: true }).map((t) => t.duplicate)).toEqual([false, false, false]);
  });

  it('ação, não e coração são uma palavra só', () => {
    expect(words('ação não coração São', F)).toEqual(['ação', 'não', 'coração', 'São']);
    expect(words('über Åre', F)).toEqual(['über', 'Åre']);
  });

  it('as posições são as do texto', () => {
    const t = spellTokens('  Wrdx abcq', OFF);
    expect(t.map((x) => [x.start, x.end])).toEqual([[2, 6], [7, 11]]);
  });
});

describe('deleteWordRange', () => {
  it('leva o espaço de antes', () => {
    expect(deleteWordRange('Wrdy Ward qqzz', 10, 14)).toEqual({ start: 9, end: 14 });
  });
  it('a primeira palavra não tem espaço antes e o de depois fica', () => {
    const r = deleteWordRange('Wrdx abcq Wrdx', 0, 4);
    expect(r).toEqual({ start: 0, end: 4 });
    expect('Wrdx abcq Wrdx'.slice(0, r.start) + 'Wrdx abcq Wrdx'.slice(r.end)).toBe(' abcq Wrdx');
  });
});
