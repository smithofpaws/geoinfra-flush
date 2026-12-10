// A compressão do bitmap: o que o palco mostra de cada item (`bitmapLook`), os pixels de que o codificador parte, a cor dividida pelo alfa, a tag e
// os dados do SWF e a linha de compressão da janela Bitmap Properties. Regra do original.
// Código puro e imutável: o zlib e o JPEG decodificado vêm de quem chama (o core não conhece o Chromium).
import { losslessToRgba } from './bitmap';
import type { BitmapItem } from './document';
import { alphaPlane, encodePhotoJpeg } from './photoJpeg';
import type { RgbaImage } from './png';

/** O que o palco (e o Export Image, o GIF e o vídeo) mostra de um item. */
export type BitmapLook =
  /** Lossless: os pixels guardados; Photo de um JPEG sem Custom: o arquivo decodificado. */
  | { readonly kind: 'stored' }
  /** Photo com Custom (a qualidade dela), ou Photo sem Custom de um item sem perda (a JPEG Quality do documento). */
  | { readonly kind: 'jpeg'; readonly quality: number; readonly deblocking: boolean };

/** Enable deblocking só vale com Custom (`quality` definida); com a qualidade do documento ou os dados importados a marca não muda nada. */
export function bitmapLook(item: BitmapItem, documentQuality: number): BitmapLook {
  if (item.compression === 'lossless') return { kind: 'stored' };
  if (item.quality !== undefined) return { kind: 'jpeg', quality: item.quality, deblocking: item.deblocking === true };
  if (item.data.format === 'jpeg') return { kind: 'stored' };
  return { kind: 'jpeg', quality: documentQuality, deblocking: false };
}

/** Item sem perda: R,G,B como guardados (pré-multiplicados) e A; sem alfa, A = 255; item de JPEG: null (quem chama decodifica pelo Chromium). */
export function bitmapEncoderPixels(item: BitmapItem, inflate: (zlib: Uint8Array) => Uint8Array): RgbaImage | null {
  if (item.data.format !== 'lossless') return null;
  const raw = inflate(item.data.zlib);
  const n = item.width * item.height;
  if (raw.length < n * 4) return null;
  const data = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    data[i * 4] = raw[i * 4 + 1]!;
    data[i * 4 + 1] = raw[i * 4 + 2]!;
    data[i * 4 + 2] = raw[i * 4 + 3]!;
    data[i * 4 + 3] = item.data.hasAlpha ? raw[i * 4]! : 255;
  }
  return { width: item.width, height: item.height, data };
}

/** O JPEG decodificado com o alfa de `source`: cor × 255 / alfa no arredondamento de losslessToRgba; opaco = o decodificado com alfa 255. */
export function photoShownPixels(decoded: RgbaImage, source: RgbaImage): RgbaImage {
  const n = decoded.width * decoded.height;
  const argb = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    argb[i * 4] = source.data[i * 4 + 3]!;
    argb[i * 4 + 1] = decoded.data[i * 4]!;
    argb[i * 4 + 2] = decoded.data[i * 4 + 1]!;
    argb[i * 4 + 3] = decoded.data[i * 4 + 2]!;
  }
  return losslessToRgba(argb, decoded.width, decoded.height);
}

export type SwfBitmapTag = 'DefineBits' | 'DefineBitsJPEG2' | 'DefineBitsJPEG3' | 'DefineBitsLossless' | 'DefineBitsLossless2';

const hasAlphaOf = (item: BitmapItem): boolean => item.data.format === 'lossless' && item.data.hasAlpha;

/** Regras: Lossless → Lossless2 com alfa, senão Lossless (também o JPEG marcado Lossless); Photo de JPEG sem Custom → JPEG2; Photo com alfa → JPEG3; Photo com Custom → JPEG2; senão DefineBits. */
export function bitmapSwfTag(item: BitmapItem): SwfBitmapTag {
  if (item.compression === 'lossless') return hasAlphaOf(item) ? 'DefineBitsLossless2' : 'DefineBitsLossless';
  if (item.quality === undefined && item.data.format === 'jpeg') return 'DefineBitsJPEG2';
  if (hasAlphaOf(item)) return 'DefineBitsJPEG3';
  return item.quality !== undefined ? 'DefineBitsJPEG2' : 'DefineBits';
}

/** O que vai na tag: `toDeflate` é o que ainda precisa de zlib (o alfa do JPEG3, o ARGB de um JPEG marcado Lossless). */
export interface SwfBitmapPlan {
  readonly tag: SwfBitmapTag;
  readonly width: number;
  readonly height: number;
  readonly jpeg?: Uint8Array;
  readonly zlib?: Uint8Array;
  readonly toDeflate?: Uint8Array;
}

/** `pixels` só é chamado quando precisa (recodificar, ou o Lossless de um JPEG): pixels de bitmapEncoderPixels ou o JPEG decodificado. */
export function swfBitmapPlan(item: BitmapItem, documentQuality: number, pixels: () => RgbaImage): SwfBitmapPlan {
  const tag = bitmapSwfTag(item);
  const { width, height } = item;
  if (tag === 'DefineBitsLossless' || tag === 'DefineBitsLossless2') {
    if (item.data.format === 'lossless') return { tag, width, height, zlib: item.data.zlib };
    // JPEG marcado Lossless: o ARGB (alfa 255) do JPEG decodificado.
    const img = pixels();
    const argb = new Uint8Array(img.width * img.height * 4);
    for (let i = 0; i < img.width * img.height; i++) {
      argb[i * 4] = 255;
      argb[i * 4 + 1] = img.data[i * 4]!;
      argb[i * 4 + 2] = img.data[i * 4 + 1]!;
      argb[i * 4 + 3] = img.data[i * 4 + 2]!;
    }
    return { tag, width, height, toDeflate: argb };
  }
  if (tag === 'DefineBitsJPEG2' && item.quality === undefined && item.data.format === 'jpeg') return { tag, width, height, jpeg: item.data.bytes };
  const custom = item.quality !== undefined;
  const img = pixels();
  const jpeg = encodePhotoJpeg(img, item.quality ?? documentQuality, custom && item.deblocking === true);
  return tag === 'DefineBitsJPEG3' ? { tag, width, height, jpeg, toDeflate: alphaPlane(img) } : { tag, width, height, jpeg };
}

/** O plano com o zlib pronto (o que o swfWriter grava). */
export interface SwfBitmapData {
  readonly tag: SwfBitmapTag;
  readonly width: number;
  readonly height: number;
  readonly jpeg?: Uint8Array;
  readonly zlib?: Uint8Array;
}
export const compressedBytes = (d: SwfBitmapData): number => (d.jpeg?.length ?? 0) + (d.zlib?.length ?? 0);

/** O plano com o zlib dos `toDeflate` pronto (o resto como está). */
export function planData(plan: SwfBitmapPlan, deflate: (raw: Uint8Array) => Uint8Array): SwfBitmapData {
  const { toDeflate, ...rest } = plan;
  return toDeflate ? { ...rest, zlib: deflate(toDeflate) } : rest;
}

export type BitmapCompressionResult =
  | { readonly kind: 'document' }
  | { readonly kind: 'custom'; readonly quality: number; readonly bytes: number }
  | { readonly kind: 'imported'; readonly bytes: number }
  | { readonly kind: 'lossless'; readonly bytes: number };

/** O resultado que a linha mostra para o item e os dados já comprimidos (sem os dados, só o do documento é possível). */
export function bitmapCompressionResult(item: BitmapItem, data: SwfBitmapData | null): BitmapCompressionResult {
  const bytes = data ? compressedBytes(data) : 0;
  if (item.compression === 'lossless') return { kind: 'lossless', bytes };
  if (item.quality !== undefined) return { kind: 'custom', quality: item.quality, bytes };
  return item.data.format === 'jpeg' ? { kind: 'imported', bytes } : { kind: 'document' };
}

const kb = (bytes: number): string => (bytes / 1000).toFixed(1);

/** A linha de baixo da Bitmap Properties: "JPEG quality Q: O kb uncompressed, C kb compressed (P%)". original = W × H × 4 bytes. */
export function bitmapCompressionText(r: BitmapCompressionResult, width: number, height: number): string {
  if (r.kind === 'document') return 'JPEG quality comes from Export Movie';
  const original = width * height * 4;
  const tail = `${kb(original)} kb uncompressed, ${kb(r.bytes)} kb compressed (${Math.round((r.bytes / original) * 100)}%)`;
  if (r.kind === 'custom') return `JPEG quality ${r.quality}: ${tail}`;
  return `${r.kind === 'imported' ? 'Imported JPEG' : 'Lossless'}: ${tail}`;
}

/** O plano precisa dos pixels (recodificar, ou o Lossless de um JPEG)? Não: o Lossless de um item sem perda e o JPEG importado sem Custom. */
export function planNeedsPixels(item: BitmapItem): boolean {
  const tag = bitmapSwfTag(item);
  if (tag === 'DefineBitsLossless' || tag === 'DefineBitsLossless2') return item.data.format !== 'lossless';
  return !(tag === 'DefineBitsJPEG2' && item.quality === undefined && item.data.format === 'jpeg');
}
