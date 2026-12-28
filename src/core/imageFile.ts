// O arquivo de imagem pelos bytes: o formato e o tamanho do cabeçalho, o formato que o nome promete e o arquivo cortado. Sem decodificar pixels. Puro.
import { jpegSize } from './bitmap';

export type ImageFormat = 'png' | 'jpeg' | 'gif' | 'bmp';
export interface ImageHeader {
  readonly format: ImageFormat;
  readonly width: number;
  readonly height: number;
}

const startsWith = (b: Uint8Array, text: string, at = 0): boolean => b.length >= at + text.length && [...text].every((c, i) => b[at + i] === c.charCodeAt(0));
const viewOf = (b: Uint8Array): DataView => new DataView(b.buffer, b.byteOffset, b.byteLength);

/** Largura e altura de um BMP (BITMAPCOREHEADER ou BITMAPINFOHEADER e seguintes; a altura de baixo para cima vem negativa). */
function bmpSize(b: Uint8Array): { width: number; height: number } | null {
  if (b.length < 26 || !startsWith(b, 'BM')) return null;
  const v = viewOf(b);
  const header = v.getUint32(14, true);
  if (header === 12) return { width: v.getUint16(18, true), height: v.getUint16(20, true) };
  if (header < 40) return null;
  return { width: Math.abs(v.getInt32(18, true)), height: Math.abs(v.getInt32(22, true)) };
}

/**
 * O tamanho que o GIF terá decodificado: quando o primeiro quadro sai da tela lógica, o Chromium aumenta a imagem até caber (tela 10 × 1 com o quadro de
 * 60 000 em x = 60 000 dá 120 000 px de largura); os quadros seguintes não a aumentam. Sem o descritor do quadro, ou com um lado 0 na tela, vale a tela.
 */
function gifSize(b: Uint8Array): { width: number; height: number } {
  const v = viewOf(b);
  const screen = { width: v.getUint16(6, true), height: v.getUint16(8, true) };
  if (!screen.width || !screen.height) return screen;
  let at = 13 + tableBytes(b[10] ?? 0);
  while (b[at] === 0x21) at = afterSubBlocks(b, at + 2);
  // at = -1 (extensão cortada) também cai aqui: b[-1] não é o descritor.
  if (b[at] !== 0x2c || at + 9 > b.length) return screen;
  return { width: Math.max(screen.width, v.getUint16(at + 1, true) + v.getUint16(at + 5, true)), height: Math.max(screen.height, v.getUint16(at + 3, true) + v.getUint16(at + 7, true)) };
}

/** Pela assinatura (PNG com IHDR, JPEG pelo SOF, GIF pela tela lógica unida à caixa do primeiro quadro, BMP). null = não é imagem dos quatro formatos. Não confere tamanho máximo. */
export function imageHeader(bytes: Uint8Array): ImageHeader | null {
  if (bytes.length >= 24 && bytes[0] === 0x89 && startsWith(bytes, 'PNG', 1) && startsWith(bytes, 'IHDR', 12)) {
    const v = viewOf(bytes);
    return { format: 'png', width: v.getUint32(16), height: v.getUint32(20) };
  }
  const jpeg = jpegSize(bytes);
  if (jpeg) return { format: 'jpeg', ...jpeg };
  if (bytes.length >= 10 && (startsWith(bytes, 'GIF87a') || startsWith(bytes, 'GIF89a'))) {
    return { format: 'gif', ...gifSize(bytes) };
  }
  const bmp = bmpSize(bytes);
  return bmp ? { format: 'bmp', ...bmp } : null;
}

const EXTENSIONS: ReadonlyMap<string, ImageFormat> = new Map([['png', 'png'], ['jpg', 'jpeg'], ['jpeg', 'jpeg'], ['gif', 'gif'], ['bmp', 'bmp'], ['dib', 'bmp']]);

/** png; jpg, jpeg; gif; bmp, dib, sem diferenciar maiúsculas. null = outra extensão ou nenhuma. */
export function imageFormatOfName(name: string): ImageFormat | null {
  const dot = name.lastIndexOf('.');
  return dot < 0 ? null : (EXTENSIONS.get(name.slice(dot + 1).toLowerCase()) ?? null);
}

/** Os blocos inteiros até o IEND. */
function pngCut(b: Uint8Array): boolean {
  const v = viewOf(b);
  for (let at = 8; at + 12 <= b.length; ) {
    const end = at + 12 + v.getUint32(at);
    if (end > b.length) return true;
    if (startsWith(b, 'IEND', at + 4)) return false;
    at = end;
  }
  return true;
}

/** Os marcadores até o EOI: o segmento é pulado pelo tamanho (o EOI de uma miniatura não conta); na entropia, FF 00 e FF D0 a D7 seguem. */
function jpegCut(b: Uint8Array): boolean {
  let i = 2;
  while (i + 1 < b.length) {
    const marker = b[i + 1]!;
    if (b[i] !== 0xff || marker === 0xff) i++;
    else if (marker === 0xd9) return false;
    else if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) i += 2;
    else {
      if (i + 4 > b.length) return true;
      i += 2 + ((b[i + 2]! << 8) | b[i + 3]!);
    }
  }
  return true;
}

/** O índice depois do terminador dos sub-blocos que começam em `at`; -1 = o arquivo acaba antes. */
function afterSubBlocks(b: Uint8Array, at: number): number {
  while (at < b.length) {
    const size = b[at]!;
    if (size === 0) return at + 1;
    at += size + 1;
  }
  return -1;
}

const tableBytes = (flags: number): number => (flags & 0x80 ? 3 * (2 << (flags & 7)) : 0);

/** Os blocos inteiros até o trailer. */
function gifCut(b: Uint8Array): boolean {
  if (b.length < 13) return true;
  let at = 13 + tableBytes(b[10]!);
  while (at >= 0 && at < b.length) {
    const block = b[at]!;
    if (block === 0x3b) return false;
    if (block === 0x21) at = afterSubBlocks(b, at + 2);
    else if (block === 0x2c && at + 10 <= b.length) at = afterSubBlocks(b, at + 10 + tableBytes(b[at + 9]!) + 1);
    else return true;
  }
  return true;
}

/** bfOffBits mais as linhas (sem compressão ou BITFIELDS) ou mais biSizeImage (comprimido). */
function bmpCut(b: Uint8Array): boolean {
  const v = viewOf(b);
  const core = v.getUint32(14, true) === 12;
  if (b.length < (core ? 26 : 38)) return true;
  const { width, height } = bmpSize(b)!;
  const bits = v.getUint16(core ? 24 : 28, true);
  const compression = core ? 0 : v.getUint32(30, true);
  const data = compression === 0 || compression === 3 ? Math.ceil((width * bits) / 32) * 4 * height : v.getUint32(34, true);
  return v.getUint32(10, true) + data > b.length;
}

const CUT: Readonly<Record<ImageFormat, (b: Uint8Array) => boolean>> = { png: pngCut, jpeg: jpegCut, gif: gifCut, bmp: bmpCut };

/** O arquivo acaba antes da imagem. Assume `imageHeader(bytes)?.format === format`. Nunca lança; sobra depois do fim não é erro. */
export const imageFileCut = (format: ImageFormat, bytes: Uint8Array): boolean => CUT[format](bytes);
