import { describe, expect, it } from 'vitest';
import { confirmSpellingSetup, dictionaryRows, FACTORY_SPELLING_SETUP, parseSpellingSetup, serializeSpellingSetup, type SpellingSetup } from './setup';

const ALL = ['en_US', 'en_GB', 'pt_BR', 'pt_PT'];

describe('Spelling Setup', () => {
  it('ida e volta do spelling-setup.json', () => {
    const s: SpellingSetup = {
      document: { ...FACTORY_SPELLING_SETUP.document, sceneLayerNames: true, selectOnStage: false },
      dictionaries: ['pt_BR', 'en_US'],
      personalPath: 'C:\\x\\mine.txt',
      checking: { ...FACTORY_SPELLING_SETUP.checking, suggestPhonetic: true, ignoreUppercase: false },
    };
    const text = serializeSpellingSetup(s);
    expect(JSON.parse(text).version).toBe(1);
    expect(parseSpellingSetup(text, ALL)).toEqual(s);
  });

  it('ausente, inválido ou de outra versão = fábrica', () => {
    expect(parseSpellingSetup(null, ALL)).toEqual(FACTORY_SPELLING_SETUP);
    expect(parseSpellingSetup('{não é json', ALL)).toEqual(FACTORY_SPELLING_SETUP);
    expect(parseSpellingSetup('[]', ALL)).toEqual(FACTORY_SPELLING_SETUP);
    expect(parseSpellingSetup(JSON.stringify({ version: 2, dictionaries: ['pt_BR'] }), ALL)).toEqual(FACTORY_SPELLING_SETUP);
  });

  it('campo que falta ou de tipo errado fica com o de fábrica', () => {
    const s = parseSpellingSetup(JSON.stringify({ version: 1, document: { textFields: false, frameLabels: 'sim' }, dictionaries: ['en_GB'] }), ALL);
    expect(s.document.textFields).toBe(false);
    expect(s.document.frameLabels).toBe(true);
    expect(s.dictionaries).toEqual(['en_GB']);
    expect(s.checking).toEqual(FACTORY_SPELLING_SETUP.checking);
  });

  it('id que não existe mais sai; nenhum sobrando = os de fábrica', () => {
    const text = serializeSpellingSetup({ ...FACTORY_SPELLING_SETUP, dictionaries: ['pt_BR', 'fr_FR'] });
    expect(parseSpellingSetup(text, ALL).dictionaries).toEqual(['pt_BR']);
    expect(parseSpellingSetup(text, ['en_US']).dictionaries).toEqual(['en_US']);
  });

  it('o OK sem dicionário marcado volta para os de fábrica', () => {
    expect(confirmSpellingSetup({ ...FACTORY_SPELLING_SETUP, dictionaries: [] }).dictionaries).toEqual(['en_US']);
    expect(confirmSpellingSetup({ ...FACTORY_SPELLING_SETUP, dictionaries: ['pt_PT'] }).dictionaries).toEqual(['pt_PT']);
  });

  it('dictionaryRows: os que existirem, ordenados pelo nome do original', () => {
    expect(dictionaryRows(ALL, ['en_US'])).toEqual([
      { id: 'en_US', label: 'American English', checked: true },
      { id: 'pt_BR', label: 'Brazilian Portuguese', checked: false },
      { id: 'en_GB', label: 'British English', checked: false },
      { id: 'pt_PT', label: 'Iberian Portuguese', checked: false },
    ]);
    expect(dictionaryRows(['pt_PT'], [])).toEqual([{ id: 'pt_PT', label: 'Iberian Portuguese', checked: false }]);
  });
});
