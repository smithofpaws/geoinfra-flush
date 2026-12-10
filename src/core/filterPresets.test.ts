import { describe, expect, it } from 'vitest';
import { defaultFilter } from './filters';
import { deletePreset, parseFilterPresets, presetMenuOrder, renamePreset, savePreset, serializeFilterPresets, type FilterPreset } from './filterPresets';

const A: FilterPreset = { name: 'Brilho', filters: [defaultFilter('glow'), { ...defaultFilter('blur'), enabled: false }] };

describe('ida e volta do arquivo, versão, inválido vira []', () => {
  it('serializa e lê de volta, com ligado, desligado, cores com alfa e gradiente', () => {
    const list = [A, { name: 'Grad', filters: [defaultFilter('gradientBevel')] }];
    expect(parseFilterPresets(serializeFilterPresets(list))).toEqual(list);
  });

  it('texto null, lixo, outra versão ou sem lista viram []; preset inválido ou repetido some', () => {
    expect(parseFilterPresets(null)).toEqual([]);
    expect(parseFilterPresets('{lixo')).toEqual([]);
    expect(parseFilterPresets('{"version":2,"presets":[]}')).toEqual([]);
    expect(parseFilterPresets('{"version":1}')).toEqual([]);
    const text = JSON.stringify({ version: 1, presets: [{ name: 'ok', filters: [] }, { name: 'ruim', filters: [{ name: 'sepia' }] }, { name: 'OK', filters: [] }, { name: ' ', filters: [] }] });
    expect(parseFilterPresets(text)).toEqual([{ name: 'ok', filters: [] }]);
  });
});

describe('savePreset, renamePreset e deletePreset: vazio, repetido sem maiúsculas, ordem alfabética do menu', () => {
  it('salvar apara o nome, recusa vazio e repetido (sem diferenciar maiúsculas)', () => {
    expect(savePreset([], '  ', [])).toBe('empty');
    expect(savePreset([A], 'brilho', [])).toBe('exists');
    const next = savePreset([A], '  Sombra ', [defaultFilter('dropShadow')]);
    expect(next).toEqual([A, { name: 'Sombra', filters: [defaultFilter('dropShadow')] }]);
  });

  it('renomear: vazio, repetido de outro, mesmas letras com outra caixa vale, sem mudança devolve a mesma lista', () => {
    const list = [A, { name: 'Sombra', filters: [] }];
    expect(renamePreset(list, 'Sombra', '')).toBe('empty');
    expect(renamePreset(list, 'Sombra', 'BRILHO')).toBe('exists');
    expect(renamePreset(list, 'Sombra', 'sombra')).toEqual([A, { name: 'sombra', filters: [] }]);
    expect(renamePreset(list, 'Sombra', 'Sombra')).toBe(list);
    expect(renamePreset(list, 'Sombra', 'Luz')).toEqual([A, { name: 'Luz', filters: [] }]);
  });

  it('apagar tira o preset; o menu fica em ordem alfabética sem maiúsculas; não muta', () => {
    const list = [{ name: 'zebra', filters: [] }, { name: 'Abelha', filters: [] }, { name: 'casa', filters: [] }];
    expect(presetMenuOrder(list).map((p) => p.name)).toEqual(['Abelha', 'casa', 'zebra']);
    expect(list.map((p) => p.name)).toEqual(['zebra', 'Abelha', 'casa']);
    expect(deletePreset(list, 'casa').map((p) => p.name)).toEqual(['zebra', 'Abelha']);
    expect(deletePreset(list, 'nada')).toBe(list);
  });
});
