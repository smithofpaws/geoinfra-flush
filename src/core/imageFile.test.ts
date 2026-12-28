import { describe, expect, it } from 'vitest';
import { imageFileCut, imageFormatOfName, imageHeader, type ImageFormat } from './imageFile';
import { bmpOf, gifFramedOf, gifOf, jpegOf, pngOf } from './mcp/imageFixtures';

const FILES: readonly (readonly [ImageFormat, Uint8Array, number])[] = [
  // formato, arquivo e o tamanho mínimo do cabeçalho
  ['png', pngOf(3, 2), 24],
  ['jpeg', jpegOf(3, 2), 33],
  ['gif', gifOf(3, 2, 2), 10],
  ['bmp', bmpOf(3, 2), 26],
];

describe('arquivo de imagem pelos bytes', () => {
  it('imageHeader e imageFormatOfName: os quatro formatos', () => {
    for (const [format, bytes] of FILES) expect(imageHeader(bytes)).toEqual({ format, width: 3, height: 2 });
    expect(imageHeader(new TextEncoder().encode('texto qualquer, nada de imagem'))).toBeNull();
    expect(imageHeader(new Uint8Array(0))).toBeNull();
    expect(['a.png', 'a.JPG', 'a.jpeg', 'a.Gif', 'a.bmp', 'a.dib', '.png'].map(imageFormatOfName)).toEqual(['png', 'jpeg', 'jpeg', 'gif', 'bmp', 'bmp', 'png']);
    expect(['a.svg', 'png', 'a.', 'a.tif'].map(imageFormatOfName)).toEqual([null, null, null, null]);
  });

  it('o GIF tem o tamanho da tela unida à caixa do primeiro quadro', () => {
    const size = (bytes: Uint8Array) => {
      const h = imageHeader(bytes)!;
      return [h.width, h.height];
    };
    const screen = { width: 10, height: 10 };
    expect(size(gifFramedOf(screen, { left: 5, top: 0, width: 20, height: 10 }))).toEqual([25, 10]);
    expect(size(gifFramedOf(screen, { left: 0, top: 5, width: 10, height: 20 }))).toEqual([10, 25]);
    expect(size(gifFramedOf(screen, { left: 2, top: 2, width: 3, height: 3 }))).toEqual([10, 10]);
    expect(size(gifFramedOf({ width: 0, height: 0 }, { left: 0, top: 0, width: 4, height: 4 }))).toEqual([0, 0]);
    // O segundo quadro fora da tela não aumenta a imagem.
    const inside = gifFramedOf(screen, { left: 0, top: 0, width: 10, height: 10 });
    const outside = gifFramedOf(screen, { left: 50, top: 50, width: 10, height: 10 });
    const at = outside.indexOf(0x21, 13);
    expect(size(new Uint8Array([...inside.subarray(0, inside.length - 1), ...outside.subarray(at)]))).toEqual([10, 10]);
    // Cortado antes do descritor do primeiro quadro: a tela.
    const whole = gifFramedOf(screen, { left: 5, top: 0, width: 20, height: 10 });
    for (let n = 10; n <= whole.indexOf(0x2c, at) + 8; n++) expect(size(whole.subarray(0, n)), `${n} bytes`).toEqual([10, 10]);
  });

  it('imageFileCut: cada formato inteiro passa e cortado em qualquer ponto depois do cabeçalho não', () => {
    for (const [format, bytes, header] of FILES) {
      expect(imageFileCut(format, bytes), format).toBe(false);
      for (let n = header; n < bytes.length; n++) expect(imageFileCut(format, bytes.subarray(0, n)), `${format} com ${n} bytes`).toBe(true);
    }
  });

  it('a miniatura dentro do JPEG e a sobra depois do fim não enganam', () => {
    const thumb = jpegOf(3, 2, true);
    expect(imageFileCut('jpeg', thumb)).toBe(false);
    expect(imageFileCut('jpeg', thumb.subarray(0, thumb.length - 2))).toBe(true);
    for (const [format, bytes] of FILES) expect(imageFileCut(format, new Uint8Array([...bytes, 1, 2, 3, 0xff])), format).toBe(false);
  });
});
