import { describe, expect, it } from 'vitest';
import { NATIVE_SLIDER_THUMB, SLIDER_RUBY, sliderRubyOffset } from './sliderRuby';

describe('sliderRubyOffset', () => {
  it('o rubi é um quadrado de 9 px com pontas de 3 px em cima e embaixo', () => {
    expect(SLIDER_RUBY).toEqual({ w: 9, h: 15 });
    expect(NATIVE_SLIDER_THUMB).toBe(16);
  });

  it('no mínimo a coluna do meio do rubi fica no centro do polegar nativo', () => {
    // A coluna do meio é a 4ª (índice 4); o centro do polegar nativo no mínimo é a metade dele.
    for (const width of [76, 96, 100, 106, 120]) expect(sliderRubyOffset(0, 0, 100, width, 21).left + 4).toBe(NATIVE_SLIDER_THUMB / 2);
    expect(sliderRubyOffset(1, 1, 8, 100, 21).left).toBe(4);
  });

  it('no máximo fica a meio polegar do fim', () => {
    for (const width of [76, 96, 100, 106, 120]) expect(sliderRubyOffset(100, 0, 100, width, 21).left + 4).toBe(width - NATIVE_SLIDER_THUMB / 2);
    expect(sliderRubyOffset(100, -100, 100, 100, 21).left + 4).toBe(100 - 8);
  });

  it('no meio anda a fração da trilha e arredonda para baixo', () => {
    expect(sliderRubyOffset(50, 0, 100, 100, 21).left + 4).toBe(8 + 42);
    // 8 + 0,25 × 84 = 29 e 8 + 0,3 × 84 = 33,2 → 33
    expect(sliderRubyOffset(25, 0, 100, 100, 21).left + 4).toBe(29);
    expect(sliderRubyOffset(30, 0, 100, 100, 21).left + 4).toBe(33);
    // faixa com negativos: 0 em [-100, 100] é o meio
    expect(sliderRubyOffset(0, -100, 100, 100, 21).left + 4).toBe(50);
  });

  it('valor fora da faixa fica na ponta', () => {
    expect(sliderRubyOffset(-5, 0, 100, 100, 21)).toEqual(sliderRubyOffset(0, 0, 100, 100, 21));
    expect(sliderRubyOffset(250, 0, 100, 100, 21)).toEqual(sliderRubyOffset(100, 0, 100, 100, 21));
    expect(sliderRubyOffset(Infinity, 0, 100, 100, 21).left).toBe(sliderRubyOffset(0, 0, 100, 100, 21).left);
  });

  it('min igual a max e valor não finito ficam no começo', () => {
    const start = sliderRubyOffset(0, 0, 100, 100, 21);
    expect(sliderRubyOffset(5, 5, 5, 100, 21)).toEqual(start);
    expect(sliderRubyOffset(7, 9, 3, 100, 21)).toEqual(start);
    expect(sliderRubyOffset(NaN, 0, 100, 100, 21)).toEqual(start);
    expect(sliderRubyOffset(NaN, 0, NaN, 100, 21)).toEqual(start);
  });

  it('o rubi fica centrado na altura do input em pixel inteiro', () => {
    expect(sliderRubyOffset(0, 0, 100, 100, 15).top).toBe(0);
    expect(sliderRubyOffset(0, 0, 100, 100, 21).top).toBe(3);
    expect(sliderRubyOffset(0, 0, 100, 100, 16).top).toBe(1);
    expect(sliderRubyOffset(0, 0, 100, 100, 19).top).toBe(2);
    expect(Number.isInteger(sliderRubyOffset(33, 0, 100, 97, 18).left)).toBe(true);
    expect(sliderRubyOffset(0, 0, 100, 100, 10).top).toBeLessThan(0);
  });
});
