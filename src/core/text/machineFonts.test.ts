import { describe, expect, it } from 'vitest';
import { missingOnlyHere, windowsFontOf } from './machineFonts';

describe('as fontes que o Windows traz', () => {
  it('só fontes do Windows faltando', () => {
    expect(missingOnlyHere(['ArialMT', 'TimesNewRomanPSMT', 'Arial-BoldMT', 'Times New Roman', 'Verdana', 'Wingdings-Regular', 'CourierNewPS-BoldMT', 'Arial-Black'], [])).toBe(true);
    expect(windowsFontOf('Arial-BoldMT')).toBe('arial');
    expect(windowsFontOf('ArialBlack')).toBe('arialblack');
    expect(windowsFontOf('CourierNewPSMT')).toBe('couriernew');
  });

  it('uma fonte que falta em todo lugar abre a janela, mesmo com Arial junto', () => {
    expect(missingOnlyHere(['ArialMT', 'ZyxwvMT'], [])).toBe(false);
    expect(missingOnlyHere(['NaoExiste-Bold'], [])).toBe(false);
  });

  it('família escondida de propósito abre a janela', () => {
    expect(missingOnlyHere(['TimesNewRomanPSMT'], ['Times New Roman'])).toBe(false);
    expect(missingOnlyHere(['ArialMT'], ['times new roman'])).toBe(true);
    expect(missingOnlyHere(['ArialMT', 'TimesNewRomanPSMT'], ['Times New Roman'])).toBe(false);
  });

  it('Arial Narrow e nomes parecidos não contam', () => {
    for (const name of ['ArialNarrow', 'ArialUnicodeMS', 'Arial Narrow', 'TahomaSomething', 'Symbola', 'GeorgiaRef']) expect(windowsFontOf(name), name).toBeNull();
  });

  it('sem fonte faltando devolve false', () => {
    expect(missingOnlyHere([], [])).toBe(false);
  });
});
