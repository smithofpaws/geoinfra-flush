// O Type "Hatch" nas janelas de símbolo: o F8, a lista de tipos, o lembrado, o Symbol Properties e o Duplicate. O Hatch é um Graphic marcado.
import { describe, expect, it } from 'vitest';
import { createDocument, frameContentAt, type Doc, type SymbolItem } from './document';
import { duplicateSymbol, libraryRows, setSymbolProperties } from './library';
import {
  convertTypeShown,
  convertToSymbol,
  createEmptySymbol,
  FACTORY_CONVERT_DEFAULTS,
  findSymbol,
  symbolBox,
  symbolKindList,
  symbolKindOf,
  symbolTypeOfKind,
  SYMBOL_KIND_LABELS,
  withSymbolKind,
} from './symbol';
import { buildSymbolScene } from './symbolScenario';

const scene = () => buildSymbolScene([['rect', [100, 80, 120, 90], '#ff0000', null], ['all']]);
const convert = (type: Parameters<typeof convertToSymbol>[2]['type'], registration: 'tl' | 'c' = 'c') => {
  const s = scene();
  const result = convertToSymbol(s.doc, s.selection!, { name: 'Symbol 1', type, registration });
  if (!result) throw new Error('esperado a conversão');
  return { before: s.doc, ...result };
};

describe('F8 com o Type Hatch', () => {
  it('o F8 com Hatch cria um Graphic marcado e a instância Graphic no lugar', () => {
    const { doc, symbolId, selection } = convert('hatch');
    const item = findSymbol(doc, symbolId)!;
    expect(item.symbolType).toBe('graphic');
    expect(item.hatch).toBe(true);
    const content = frameContentAt(doc, 0, 0)!;
    expect(content.elements).toHaveLength(1);
    expect(content.elements[0]!.instance).toMatchObject({ symbolId, type: 'graphic' });
    expect(selection.groups).toEqual([0]);
    // Os outros tipos não levam a chave.
    const plain = convert('graphic');
    expect('hatch' in findSymbol(plain.doc, plain.symbolId)!).toBe(false);
    const clip = convert('movieClip');
    expect(findSymbol(clip.doc, clip.symbolId)!.symbolType).toBe('movieClip');
  });

  it('o ladrilho do símbolo Hatch é a caixa sem traço com o registro na origem', () => {
    const { doc, symbolId } = convert('hatch', 'c');
    expect(symbolBox(findSymbol(doc, symbolId)!)).toEqual({ minX: -10, minY: -5, maxX: 10, maxY: 5 });
  });

  it('createEmptySymbol com Hatch marca o símbolo novo', () => {
    const made = createEmptySymbol(createDocument(), { name: 'Hachura', type: 'hatch' });
    expect(findSymbol(made.doc, made.symbolId)).toMatchObject({ symbolType: 'graphic', hatch: true });
    const plain = createEmptySymbol(createDocument(), { name: 'Bola', type: 'button' });
    expect(findSymbol(plain.doc, plain.symbolId)).toMatchObject({ symbolType: 'button' });
    expect('hatch' in findSymbol(plain.doc, plain.symbolId)!).toBe(false);
  });
});

describe('a lista Type e o lembrado', () => {
  it('a lista Type oferece Hatch só com as opções do Flush ou para o símbolo que já é Hatch', () => {
    expect(symbolKindList(true)).toEqual(['movieClip', 'button', 'graphic', 'hatch']);
    expect(symbolKindList(false)).toEqual(['movieClip', 'button', 'graphic']);
    expect(symbolKindList(false, 'graphic')).toEqual(['movieClip', 'button', 'graphic']);
    expect(symbolKindList(false, 'hatch')).toEqual(['movieClip', 'button', 'graphic', 'hatch']);
    expect(SYMBOL_KIND_LABELS.hatch).toBe('Hatch');
    expect(SYMBOL_KIND_LABELS.graphic).toBe('Graphic');
  });

  it('o F8 lembrado em Hatch abre em Movie Clip com as opções do Flush desligadas', () => {
    expect(convertTypeShown('hatch', true)).toBe('hatch');
    expect(convertTypeShown('hatch', false)).toBe(FACTORY_CONVERT_DEFAULTS.type);
    expect(convertTypeShown('hatch', false)).toBe('movieClip');
    expect(convertTypeShown('button', false)).toBe('button');
    expect(convertTypeShown('graphic', true)).toBe('graphic');
  });

  it('o tipo da janela e o do símbolo se convertem sem perder nada', () => {
    const item: SymbolItem = { id: 'a', name: 'A', symbolType: 'movieClip', timeline: { name: 'A', layers: [] } };
    expect(symbolKindOf(item)).toBe('movieClip');
    const hatch = withSymbolKind(item, 'hatch');
    expect(hatch).toMatchObject({ symbolType: 'graphic', hatch: true });
    expect(symbolKindOf(hatch)).toBe('hatch');
    expect('hatch' in withSymbolKind(hatch, 'graphic')).toBe(false);
    expect(withSymbolKind(hatch, 'graphic').symbolType).toBe('graphic');
    expect(symbolTypeOfKind('hatch')).toBe('graphic');
    expect(symbolTypeOfKind('button')).toBe('button');
  });
});

describe('Symbol Properties e Duplicate', () => {
  const hatchDoc = (): { doc: Doc; id: string } => {
    const { doc, symbolId } = convert('hatch');
    return { doc, id: symbolId };
  };

  it('Symbol Properties troca Hatch por Graphic tirando só a marca', () => {
    const { doc, id } = hatchDoc();
    const result = setSymbolProperties(doc, id, { name: 'Symbol 1', type: 'graphic' });
    expect(result && 'doc' in result).toBe(true);
    if (!result || !('doc' in result)) return;
    const item = findSymbol(result.doc, id)!;
    expect(item.symbolType).toBe('graphic');
    expect('hatch' in item).toBe(false);
    expect(item.timeline).toBe(findSymbol(doc, id)!.timeline);
    // Graphic → Hatch põe a marca; o mesmo tipo não muda nada.
    const back = setSymbolProperties(result.doc, id, { name: 'Symbol 1', type: 'hatch' });
    expect(back && 'doc' in back && findSymbol(back.doc, id)!.hatch).toBe(true);
    expect(setSymbolProperties(doc, id, { name: 'Symbol 1', type: 'hatch' })).toBeNull();
    // Movie Clip tira a marca e muda o tipo.
    const clip = setSymbolProperties(doc, id, { name: 'Symbol 1', type: 'movieClip' });
    expect(clip && 'doc' in clip && findSymbol(clip.doc, id)).toMatchObject({ symbolType: 'movieClip' });
  });

  it('Duplicate de um Hatch continua Hatch', () => {
    const { doc, id } = hatchDoc();
    const dup = duplicateSymbol(doc, id, { name: 'Cópia', type: 'hatch' });
    expect(dup && 'id' in dup).toBe(true);
    if (!dup || !('id' in dup)) return;
    expect(findSymbol(dup.doc, dup.id)).toMatchObject({ symbolType: 'graphic', hatch: true, name: 'Cópia' });
    const asGraphic = duplicateSymbol(doc, id, { name: 'Outra', type: 'graphic' });
    expect(asGraphic && 'id' in asGraphic && 'hatch' in findSymbol(asGraphic.doc, asGraphic.id)!).toBe(false);
  });

  it('a linha da Library de um símbolo Hatch tem o Kind Hatch', () => {
    const { doc, id } = hatchDoc();
    const row = libraryRows(doc, { column: 'name', descending: false }, '').find((r) => r.id === id)!;
    expect(row.typeLabel).toBe('Hatch');
    expect(row.hatch).toBe(true);
    expect(row.symbolType).toBe('graphic');
    const plain = convert('graphic');
    const plainRow = libraryRows(plain.doc, { column: 'name', descending: false }, '').find((r) => r.id === plain.symbolId)!;
    expect(plainRow.typeLabel).toBe('Graphic');
    expect('hatch' in plainRow).toBe(false);
  });
});
