import { existsSync, readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BUNDLED_DICTIONARIES, dictionaryFiles, dictionaryLabel } from './catalog';

describe('catálogo dos dicionários embutidos', () => {
  it('os nomes da Setup são os do original', () => {
    expect(dictionaryLabel('en_US')).toBe('American English');
    expect(dictionaryLabel('en_GB')).toBe('British English');
    expect(dictionaryLabel('pt_BR')).toBe('Brazilian Portuguese');
    expect(dictionaryLabel('pt_PT')).toBe('Iberian Portuguese');
    expect(dictionaryLabel('xx_YY')).toBe('xx_YY');
  });

  it('os arquivos de um dicionário', () => {
    expect(dictionaryFiles('pt_BR')).toEqual(['pt_BR/pt_BR.aff', 'pt_BR/pt_BR.dic', 'pt_BR/README_pt_BR.txt']);
  });

  it('cada embutido tem .aff, .dic e README com a licença', () => {
    expect(BUNDLED_DICTIONARIES).toEqual(['en_US', 'en_GB', 'pt_BR', 'pt_PT']);
    for (const id of BUNDLED_DICTIONARIES) {
      for (const f of dictionaryFiles(id)) {
        const path = `resources/dictionaries/${f}`;
        expect(existsSync(path), path).toBe(true);
        expect(statSync(path).size, path).toBeGreaterThan(500);
      }
      const readme = readFileSync(`resources/dictionaries/${id}/README_${id}.txt`, 'latin1');
      expect(readme, id).toMatch(/licen[cs]e|licença|GPL|MPL|SCOWL|copyright/i);
    }
    expect(existsSync('resources/dictionaries/README.md')).toBe(true);
  });
});
