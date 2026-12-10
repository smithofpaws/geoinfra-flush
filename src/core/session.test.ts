import { describe, expect, it } from 'vitest';
import { documentBaseName, ensureSaveExtension, LIBRARY_OPEN_FILTERS, OPEN_FILTERS, SAVE_AS_FILTERS, saveFormatOf, fileNameOf, documentPathOf, importedFile, isFlaPath, isXflPath, markChanged, markSaved, openedFile, suggestedFileName, tabTitle, untitledFile, untitledName } from './session';

describe('untitledName e untitledFile', () => {
  it('numera os documentos sem arquivo', () => {
    expect(untitledName(3)).toBe('Untitled-3');
    expect(untitledFile(2)).toEqual({ path: null, name: 'Untitled-2', dirty: false });
  });
});

describe('fileNameOf com / e \\, acento e espaço', () => {
  it('tira a pasta mantendo acento e espaço', () => {
    expect(fileNameOf('D:\\ana\\Meus desenhos\\café.nfl')).toBe('café.nfl');
    expect(fileNameOf('/data/ana/Meus desenhos/café.nfl')).toBe('café.nfl');
    expect(fileNameOf('solto.nfl')).toBe('solto.nfl');
    expect(openedFile('/a/b.nfl')).toEqual({ path: '/a/b.nfl', name: 'b.nfl', dirty: false });
  });
});

describe('sugestão do Save As', () => {
  it('o Save As propõe Untitled-N.flu e o filtro Flush Document (*.flu) primeiro', () => {
    expect(suggestedFileName(untitledFile(1))).toBe('Untitled-1.flu');
    expect(SAVE_AS_FILTERS[0]!.name).toBe('Flush Document (*.flu)');
  });
  it('Save As de um .nfl, .fla ou .xfl propõe .flu', () => {
    expect(suggestedFileName(openedFile('/a/b.nfl'))).toBe('b.flu');
    expect(suggestedFileName(openedFile('/a/b.flu'))).toBe('b.flu');
    expect(suggestedFileName(importedFile('/a/B.FLA'))).toBe('B.flu');
    expect(suggestedFileName(importedFile('/a/B.XFL'))).toBe('B.flu');
  });
});

describe('asterisco', () => {
  it('markChanged liga e markSaved desliga o asterisco', () => {
    const f = untitledFile(1);
    expect(tabTitle(f)).toBe('Untitled-1');
    const changed = markChanged(f);
    expect(tabTitle(changed)).toBe('Untitled-1*');
    expect(markChanged(changed)).toBe(changed);
    const saved = markSaved(changed, '/a/x.nfl');
    expect(saved).toEqual({ path: '/a/x.nfl', name: 'x.nfl', dirty: false });
    expect(tabTitle(saved)).toBe('x.nfl');
  });
});

describe('.fla aberto', () => {
  it('importedFile: sem caminho, nome com .fla; Save As sugere .flu', () => {
    expect(isFlaPath('C:/a/Aula.FLA')).toBe(true);
    expect(isFlaPath('/a/b.nfl')).toBe(false);
    expect(isFlaPath('/a/b.fla.nfl')).toBe(false);
    const file = importedFile('D:/ana/Aula 01.fla');
    expect(file).toEqual({ path: null, name: 'Aula 01.fla', dirty: false, source: 'D:/ana/Aula 01.fla' });
    expect(suggestedFileName(file)).toBe('Aula 01.flu');
    expect(suggestedFileName(importedFile('/a/B.FLA'))).toBe('B.flu');
    // salvar grava num caminho novo: o nome vira o do .nfl e o .fla nunca é tocado
    expect(markSaved(file, '/x/Aula 01.nfl')).toEqual({ path: '/x/Aula 01.nfl', name: 'Aula 01.nfl', dirty: false });
  });
});

describe('.xfl aberto', () => {
  it('isXflPath e suggestedFileName tira .xfl', () => {
    expect(isXflPath('C:/a/Aula 03/Aula 03.XFL')).toBe(true);
    expect(isXflPath('/a/b.fla')).toBe(false);
    expect(isXflPath('/a/b.xfl.nfl')).toBe(false);
    expect(suggestedFileName(importedFile('C:/a/Aula 03/Aula 03.xfl'))).toBe('Aula 03.flu');
    expect(suggestedFileName(importedFile('/a/B.XFL'))).toBe('B.flu');
  });
});

describe('origem do .fla importado', () => {
  it('importedFile guarda a origem e o Save As a troca', () => {
    const file = importedFile('D:/ana/Aula 01.fla');
    expect(documentPathOf(file)).toBe('D:/ana/Aula 01.fla');
    expect(markChanged(file).source).toBe('D:/ana/Aula 01.fla');
    const saved = markSaved(file, 'D:/ana/Aula 01.nfl');
    expect(saved.source).toBeUndefined();
    expect(documentPathOf(saved)).toBe('D:/ana/Aula 01.nfl');
    expect(documentPathOf(untitledFile(3))).toBeNull();
  });
});

describe('formato do Save', () => {
  it('saveFormatOf: .fla (qualquer caixa) é o original; o resto é .nfl', () => {
    expect(saveFormatOf('C:/a/Aula.fla')).toBe('fla');
    expect(saveFormatOf('C:/a/Aula.FLA')).toBe('fla');
    expect(saveFormatOf('C:/a/Aula.nfl')).toBe('nfl');
    expect(saveFormatOf('C:/a/Aula')).toBe('nfl');
    expect(saveFormatOf('C:/a/Aula.xfl')).toBe('nfl');
  });
  it('ensureSaveExtension mantém .flu, .nfl e .fla (sem caso) e põe .flu no resto', () => {
    expect(ensureSaveExtension('C:/a/Aula.fla')).toBe('C:/a/Aula.fla');
    expect(ensureSaveExtension('C:/a/Aula.FLA')).toBe('C:/a/Aula.FLA');
    expect(ensureSaveExtension('C:/a/Aula.flu')).toBe('C:/a/Aula.flu');
    expect(ensureSaveExtension('C:/a/Aula.FLU')).toBe('C:/a/Aula.FLU');
    expect(ensureSaveExtension('C:/a/Aula.nfl')).toBe('C:/a/Aula.nfl');
    expect(ensureSaveExtension('C:/a/Aula')).toBe('C:/a/Aula.flu');
    expect(ensureSaveExtension('C:/a/Aula.xfl')).toBe('C:/a/Aula.xfl.flu');
  });
  it('.flu e .nfl gravam o texto do documento (saveFormatOf)', () => {
    expect(saveFormatOf('C:/a/Aula.flu')).toBe('nfl');
    expect(saveFormatOf('C:/a/Aula.nfl')).toBe('nfl');
  });
  it('SAVE_AS_FILTERS: .flu primeiro (o padrão), depois .fla', () => {
    expect(SAVE_AS_FILTERS.map((f) => [f.name, f.extensions, f.format])).toEqual([
      ['Flush Document (*.flu)', ['flu'], 'nfl'],
      ['FLA Document (*.fla)', ['fla'], 'fla'],
    ]);
  });
  it('os filtros do Open e do Open as Library abrem .flu e .nfl', () => {
    for (const filters of [OPEN_FILTERS, LIBRARY_OPEN_FILTERS]) {
      expect(filters[0]!.extensions).toEqual(expect.arrayContaining(['flu', 'nfl', 'fla']));
      expect(filters[1]).toEqual({ name: 'Flush Document (*.flu, *.nfl)', extensions: ['flu', 'nfl'] });
      expect(filters.at(-1)).toEqual({ name: 'All Files', extensions: ['*'] });
    }
    expect(OPEN_FILTERS[0]).toEqual({ name: 'All Formats (*.flu, *.nfl, *.fla, *.xfl)', extensions: ['flu', 'nfl', 'fla', 'xfl'] });
    expect(OPEN_FILTERS.map((f) => f.name)).toContain('XFL Document (*.xfl)');
  });
  it('o .fla aberto continua sem caminho e sugere .flu', () => {
    expect(importedFile('C:/a/Aula.fla').path).toBeNull();
    expect(suggestedFileName(importedFile('C:/a/Aula.fla'))).toBe('Aula.flu');
  });
});

describe('nome do documento sem a extensão', () => {
  it('documentBaseName tira .flu, .nfl, .fla e .xfl em qualquer caixa, e só a última', () => {
    expect(documentBaseName('anim.flu')).toBe('anim');
    expect(documentBaseName('anim.FLU')).toBe('anim');
    expect(documentBaseName('anim.nfl')).toBe('anim');
    expect(documentBaseName('Aula.fla')).toBe('Aula');
    expect(documentBaseName('pasta.xfl')).toBe('pasta');
    expect(documentBaseName('a.flu.nfl')).toBe('a.flu');
    expect(documentBaseName('Untitled-3')).toBe('Untitled-3');
    expect(documentBaseName('foto.png')).toBe('foto.png');
  });
});
