import { describe, expect, it } from 'vitest';
import { exactPixelDiff } from './pixelDiff';
import type { RgbaImage } from './png';

/** Imagem w×h de um pixel só repetido (RGBA). */
function flat(width: number, height: number, rgba: readonly [number, number, number, number]): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set(rgba, i * 4);
  return { width, height, data };
}

/** Cópia da imagem com um canal de um pixel mudado. */
function withChannel(image: RgbaImage, x: number, y: number, channel: number, value: number): RgbaImage {
  const data = image.data.slice();
  data[(y * image.width + x) * 4 + channel] = value;
  return { width: image.width, height: image.height, data };
}

describe('comparação exata de duas capturas', () => {
  it('imagens iguais dão 0 pixel e caixa null', () => {
    const a = flat(5, 4, [10, 20, 30, 255]);
    const b = flat(5, 4, [10, 20, 30, 255]);
    expect(exactPixelDiff(a, b)).toEqual({ sameSize: true, count: 0, box: null });
    // uma imagem contra ela mesma também
    expect(exactPixelDiff(a, a)).toEqual({ sameSize: true, count: 0, box: null });
  });

  it('um canal diferente conta o pixel e fecha a caixa', () => {
    const a = flat(6, 5, [0, 0, 0, 255]);
    // um canal de um pixel só: R, G, B e A contam, sem tolerância
    for (const channel of [0, 1, 2, 3]) {
      const diff = exactPixelDiff(a, withChannel(a, 2, 3, channel, channel === 3 ? 254 : 1));
      expect(diff, `canal ${channel}`).toEqual({ sameSize: true, count: 1, box: { x: 2, y: 3, w: 1, h: 1 } });
    }
    // dois pixels distantes: a caixa é a menor que cobre os dois
    const two = withChannel(withChannel(a, 1, 0, 1, 9), 4, 3, 2, 9);
    expect(exactPixelDiff(a, two)).toEqual({ sameSize: true, count: 2, box: { x: 1, y: 0, w: 4, h: 4 } });
  });

  it('tamanhos diferentes contam a maior', () => {
    const small = flat(3, 3, [1, 2, 3, 255]);
    const big = flat(4, 5, [1, 2, 3, 255]);
    expect(exactPixelDiff(small, big)).toEqual({ sameSize: false, count: 20, box: null });
    expect(exactPixelDiff(big, small)).toEqual({ sameSize: false, count: 20, box: null });
  });
});
