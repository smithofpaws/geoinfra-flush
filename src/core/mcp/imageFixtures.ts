// Imagens PNG, JPEG, GIF e BMP montadas por código, para os testes e o sorteio do MCP. Só eles usam este módulo. Puro.
import { gifHeader, gifImage, GIF_TRAILER } from '../gif';
import { encodePng, type RgbaImage } from '../png';
import { zlibStored } from '../zlibStore';

const join = (...parts: readonly (Uint8Array | readonly number[])[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const be16 = (n: number): number[] => [(n >> 8) & 255, n & 255];

/** Um gradiente com alfa (o canto de cima à esquerda transparente). */
export function rgbaOf(width: number, height: number): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([(i * 40) & 255, 128, 200, i === 0 ? 0 : 255], i * 4);
  return { width, height, data };
}

export const pngOf = (width: number, height: number): Uint8Array => encodePng(rgbaOf(width, height), { colors: 'bit24alpha', filter: 'none', interlaced: false }, zlibStored);

/** A estrutura de um JPEG (SOI, APP0, SOF0, SOS, dados e EOI), sem pixels de verdade. `thumbnail` põe num APP1 uma miniatura com o EOI dela. */
export function jpegOf(width: number, height: number, thumbnail = false): Uint8Array {
  const mini = [0xff, 0xd8, 0xff, 0xd9];
  return join(
    [0xff, 0xd8, 0xff, 0xe0, ...be16(16), 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0],
    thumbnail ? [0xff, 0xe1, ...be16(2 + mini.length), ...mini] : [],
    [0xff, 0xc0, ...be16(11), 8, ...be16(height), ...be16(width), 1, 1, 0x11, 0],
    [0xff, 0xda, ...be16(8), 1, 1, 0, 0, 63, 0],
    [0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56],
    [0xff, 0xd9],
  );
}

/** Um GIF de `frames` quadros de uma cor, alternando entre duas, com `delay` centésimos cada. */
export function gifOf(width: number, height: number, frames = 1, delay = 20): Uint8Array {
  const palette = new Uint8Array([255, 0, 0, 0, 0, 255]);
  const images = Array.from({ length: frames }, (_, k) =>
    gifImage({ left: 0, top: 0, width, height, indices: new Uint8Array(width * height).fill(k % 2), delay, disposal: 1, transparentIndex: null, interlace: false }, 2),
  );
  return join(gifHeader({ width, height, palette, backgroundIndex: 0, loop: frames > 1 ? 0 : null }), ...images, GIF_TRAILER);
}

/** Um GIF de um quadro com a caixa dele fora do lugar de sempre: `screen` é a tela lógica, `frame` a caixa do quadro. */
export function gifFramedOf(screen: { readonly width: number; readonly height: number }, frame: { readonly left: number; readonly top: number; readonly width: number; readonly height: number }): Uint8Array {
  const palette = new Uint8Array([255, 0, 0, 0, 0, 255]);
  const image = gifImage({ ...frame, indices: new Uint8Array(frame.width * frame.height), delay: 20, disposal: 1, transparentIndex: null, interlace: false }, 2);
  return join(gifHeader({ ...screen, palette, backgroundIndex: 0, loop: null }), image, GIF_TRAILER);
}

/** BMP de 24 bits sem compressão, de baixo para cima. */
export function bmpOf(width: number, height: number): Uint8Array {
  const rows = Math.ceil((width * 24) / 32) * 4 * height;
  const out = new Uint8Array(54 + rows);
  const v = new DataView(out.buffer);
  out.set([0x42, 0x4d]);
  v.setUint32(2, out.length, true);
  v.setUint32(10, 54, true);
  v.setUint32(14, 40, true);
  v.setInt32(18, width, true);
  v.setInt32(22, height, true);
  v.setUint16(26, 1, true);
  v.setUint16(28, 24, true);
  return out;
}
