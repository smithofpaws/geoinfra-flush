import { describe, expect, it } from 'vitest';
import { isSymbolFace, SYMBOL_PAGE, symbolCode, symbolSubstitute } from './symbolCharset';

describe('tabela de símbolo', () => {
  it('código procurado na tabela de símbolo: 0x20–0x7E em F000 + código, F020–F0FF direto; controles, 0x7F, Latin-1, F000–F01F, F100 e CJK nenhum', () => {
    expect(symbolCode(0x20)).toBe(0xf020);
    expect(symbolCode(0x61)).toBe(0xf061);
    expect(symbolCode(0x7e)).toBe(0xf07e);
    expect(symbolCode(0xf020)).toBe(0xf020);
    expect(symbolCode(0xf061)).toBe(0xf061);
    expect(symbolCode(0xf0ff)).toBe(0xf0ff);
    expect(SYMBOL_PAGE).toBe(0xf000);
    for (const none of [0x00, 0x0d, 0x1f, 0x7f, 0x80, 0xa5, 0xe9, 0xff, 0x100, 0x3b1, 0x20ac, 0x4e00, 0xf000, 0xf01f, 0xf100, 0xffff]) expect(symbolCode(none)).toBeNull();
  });

  it('pista do catálogo: o bit 31 do conjunto de páginas de código do OS/2 (Symbol Character Set)', () => {
    expect(isSymbolFace({ codePages: 0x80000000 })).toBe(true);
    expect(isSymbolFace({ codePages: 0x8000001f })).toBe(true);
    expect(isSymbolFace({ codePages: 0x7fffffff })).toBe(false);
    expect(isSymbolFace({ codePages: 0 })).toBe(false);
    expect(isSymbolFace({})).toBe(false);
  });

  it('substituta pela classe Symbolic e pela serifa do PANOSE: 2 a 10 serifada, o resto sem serifa, sem a classe nenhuma', () => {
    const symbolic = (serifStyle: number | undefined): 'serif' | 'sans' | null => {
      const s = symbolSubstitute({ familyClass: 0x0c03, ...(serifStyle === undefined ? {} : { serifStyle }) });
      return s === '_serif' ? 'serif' : s === '_sans' ? 'sans' : null;
    };
    expect(symbolic(5)).toBe('serif');
    expect(symbolic(3)).toBe('serif');
    expect(symbolic(2)).toBe('serif');
    expect(symbolic(10)).toBe('serif');
    expect(symbolic(0)).toBe('sans');
    expect(symbolic(1)).toBe('sans');
    expect(symbolic(11)).toBe('sans');
    expect(symbolic(15)).toBe('sans');
    expect(symbolic(undefined)).toBe('sans');
    // outra classe: o retângulo da própria fonte
    expect(symbolSubstitute({ familyClass: 0, serifStyle: 5 })).toBeNull();
    expect(symbolSubstitute({ familyClass: 0x0100, serifStyle: 5 })).toBeNull();
    expect(symbolSubstitute({ serifStyle: 5 })).toBeNull();
    expect(symbolSubstitute({})).toBeNull();
    // a subclasse não conta (Symbol 12/3, Wingdings e Webdings 12/0)
    expect(symbolSubstitute({ familyClass: 0x0c00, serifStyle: 0 })).toBe('_sans');
  });
});
