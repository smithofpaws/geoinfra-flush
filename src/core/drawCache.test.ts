// O memo "por identidade e pelo último tamanho de pixel" do caminho de traço.
import { describe, expect, it } from 'vitest';
import { pixelMemo } from './drawCache';

describe('pixelMemo', () => {
  it('pixelMemo: mesma chave e mesmo pixel montam uma vez', () => {
    const memo = pixelMemo<object, number>();
    const key = {};
    let built = 0;
    const get = () => memo.get(key, 1, () => ++built);
    expect(get()).toBe(1);
    expect(get()).toBe(1);
    expect(built).toBe(1);
  });

  it('pixelMemo: outro pixel refaz e só o último fica', () => {
    const memo = pixelMemo<object, number>();
    const key = {};
    let built = 0;
    memo.get(key, 1, () => ++built);
    expect(memo.get(key, 0.25, () => ++built)).toBe(2);
    // Voltar ao primeiro pixel refaz: o anterior foi descartado.
    expect(memo.get(key, 1, () => ++built)).toBe(3);
    expect(memo.get(key, 1, () => ++built)).toBe(3);
  });

  it('pixelMemo: chaves diferentes não se misturam', () => {
    const memo = pixelMemo<object, string>();
    const a = {};
    const b = {};
    expect(memo.get(a, 1, () => 'a')).toBe('a');
    expect(memo.get(b, 1, () => 'b')).toBe('b');
    expect(memo.get(a, 1, () => 'x')).toBe('a');
  });
});
