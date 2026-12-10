// O JPEG de um bitmap Photo como o original o grava: as 101 tabelas de quantização medidas, Huffman ótimo por imagem, JFIF 1.1 sem densidade e,
// com Enable deblocking, o segmento APP14 de 9 bytes. O codificador é o (modelo do libjpeg: mesmos coeficientes que o original em 21 de 21 bitmaps,
//). Código puro; o alfa não entra no JPEG (vai à parte, `alphaPlane`).
import { PHOTO_QUANT_TABLES } from './photoJpegTables';
import { encodeJpegWith, ZIGZAG } from './jpeg';
import type { RgbaImage } from './png';

/** As tabelas do original para a Quality (inteiro 0..100, preso), em zigue-zague. */
export function photoQuantTables(quality: number): { readonly luma: Uint8Array; readonly chroma: Uint8Array } {
  const q = Math.min(100, Math.max(0, Math.trunc(quality)));
  const [luma, chroma] = PHOTO_QUANT_TABLES[q]!;
  return { luma: Uint8Array.from(ZIGZAG, (nat) => luma[nat]!), chroma: Uint8Array.from(ZIGZAG, (nat) => chroma[nat]!) };
}

/** O conteúdo do APP14 do Enable deblocking: "o original" 00 00 01 00. */
export const DEBLOCKING_APP14: Uint8Array = Uint8Array.from([0x46, 0x6c, 0x61, 0x73, 0x68, 0, 0, 1, 0]);

/** O JPEG de um bitmap Photo como o original grava: SOI, APP0 JFIF 1.1 (unidade 0, 1 × 1), APP14 se `deblocking`, DQT 0, DQT 1, SOF0 4:2:0, DHT ótimos (DC0,, DC1,), SOS, EOI. R, G, B de `image` (pré-multiplicados no bitmap com alfa). */
export function encodePhotoJpeg(image: RgbaImage, quality: number, deblocking: boolean): Uint8Array {
  return encodeJpegWith(image, {
    tables: photoQuantTables(quality),
    huffman: 'optimal',
    density: { unit: 0, x: 1, y: 1 },
    ...(deblocking ? { app14: DEBLOCKING_APP14 } : {}),
    progressive: false,
  });
}

/** Um byte de alfa por pixel (o que o DefineBitsJPEG3 comprime). */
export function alphaPlane(image: RgbaImage): Uint8Array {
  const n = image.width * image.height;
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = image.data[i * 4 + 3]!;
  return out;
}
