import { describe, expect, it } from 'vitest';
import { icoImages, readIcoDirectory } from './ico';

/** Um .ico montado à mão: lado (256 gravado como 0) e os bytes de cada imagem em sequência. */
function ico(images: { size: number; data: number[] }[]): Uint8Array {
  const head = 6 + 16 * images.length;
  const out = new Uint8Array(head + images.reduce((n, i) => n + i.data.length, 0));
  const view = new DataView(out.buffer);
  view.setUint16(2, 1, true);
  view.setUint16(4, images.length, true);
  let offset = head;
  images.forEach((image, i) => {
    const at = 6 + 16 * i;
    out[at] = image.size >= 256 ? 0 : image.size;
    out[at + 1] = out[at];
    view.setUint16(at + 4, 1, true);
    view.setUint16(at + 6, 32, true);
    view.setUint32(at + 8, image.data.length, true);
    view.setUint32(at + 12, offset, true);
    out.set(image.data, offset);
    offset += image.data.length;
  });
  return out;
}

describe('readIcoDirectory', () => {
  it('readIcoDirectory lê tamanhos e offsets', () => {
    const file = ico([
      { size: 32, data: [1, 1, 1, 1, 1] },
      { size: 256, data: [2, 2, 2, 2, 2, 2, 2, 2, 2] },
    ]);
    expect(readIcoDirectory(file)).toEqual([
      { size: 32, bytes: 5, offset: 38 },
      { size: 256, bytes: 9, offset: 43 },
    ]);
    expect(() => readIcoDirectory(new Uint8Array(4))).toThrow();
  });
});

describe('icoImages', () => {
  it('icoImages devolve lado e bytes de cada imagem, DIB e PNG, e recusa imagem que passa do fim', () => {
    const dib = [40, 0, 0, 0, 7, 7];
    const png = [0x89, 0x50, 0x4e, 0x47];
    const file = ico([
      { size: 16, data: dib },
      { size: 256, data: png },
    ]);
    const images = icoImages(file);
    expect(images.map((i) => i.size)).toEqual([16, 256]);
    expect([...images[0]!.bytes]).toEqual(dib);
    expect([...images[1]!.bytes]).toEqual(png);
    expect(() => icoImages(file.subarray(0, file.length - 1))).toThrow(/passa do fim/);
    expect(() => icoImages(new Uint8Array(3))).toThrow();
  });
});
