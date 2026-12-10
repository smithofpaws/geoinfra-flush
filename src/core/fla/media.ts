// Streams `M n` do .fla: o JPEG como veio, o bitmap sem perda (cabeçalho + zlib em pedaços) e o PCM dos sons.
// ("Streams de mídia M n"). Ler VALIDA: o que não fecha é FlaReadError.
import { jpegSize } from '../bitmap';
import { InflateError, inflateRaw } from '../inflate';
import type { BitmapData } from '../document';
import { soundFormatOf } from '../sound';
import { mp3Info } from '../soundImport';
import { zlibStored } from '../zlibStore';
import { ArchiveReader, FlaReadError } from './archive';
import type { FlaMediaInfo } from './contents';
import { FLA_MP3_FORMAT, previewStep, samplesFromPreview } from './mediaRecord';

export interface FlaBitmapStream {
  readonly width: number;
  readonly height: number;
  readonly data: BitmapData;
  /**
   * Onde a imagem fica no espaço da matriz da instância, quando não é o canto (0, 0) com 20 twips por pixel: a matriz leva a caixa em twips do
   * cabeçalho ao palco. O bitmap de sempre tem caixa (0, 0, 20 l, 20 a) (um 40 x 30 tem 800 x 600); o colado de outro programa no CS3 traz a caixa
   * igual aos pixels e acima da origem (575 x 448 twips = 28,75 x 22,4 px, de y = -448 a 0). `scale` = px do palco por pixel da imagem antes da
   * matriz; `left` e `top` = o canto da caixa, em twips. Ausente = o caso de todo bitmap gravado pelo programa e dos demais do CS3.
   */
  readonly natural?: { readonly scale: readonly [x: number, y: number]; readonly left: number; readonly top: number };
}

const MAX_SIDE = 8192;

/** Teto de pixels decodificados (largura × altura × 4) por documento, no .fla do original e no XFL: os bitmaps depois dele ficam fora (unreadableMedia).
 *  Com o cru cortado, 26 bytes de stream valem 256 MB. */
export const MEDIA_PIXEL_BUDGET = 512 * 1024 * 1024;

/** Byte 1 da stream sem perda → bits por pixel e se traz paleta. `01` e outros: ausentes (FlaReadError). */
export const FLA_LOSSLESS_FORMATS: ReadonlyMap<number, { readonly bits: 1 | 4 | 8 | 16 | 32; readonly palette: boolean }> = new Map([
  [0x00, { bits: 1, palette: true }],
  [0x02, { bits: 4, palette: true }],
  [0x03, { bits: 8, palette: true }],
  [0x04, { bits: 16, palette: false }],
  [0x05, { bits: 32, palette: false }],
]);

/** Nível de 5 bits (0..31) → 8 bits, a tabela como o original: 0 → 0, n → 8n + 7, menos 12 → 95 e 28 → 223. */
export const EXPAND_5_TO_8: readonly number[] = Array.from({ length: 32 }, (_, n) => (n === 0 ? 0 : n === 12 ? 95 : n === 28 ? 223 : 8 * n + 7));

/** Bytes por linha que o original grava: os bits da linha arredondados para cima a múltiplo de 4 bytes. */
export function flaRowBytes(bits: number, width: number): number {
  return Math.ceil((bits * width) / 32) * 4;
}

/**
 * Linhas da stream (com a sobra de cada linha) → A,R,G,B pré-multiplicado, largura × altura × 4, sem sobra. Com paleta (1, 4, 8 bits) cada índice
 * vira os 4 bytes da paleta como estão; índice fora da paleta lança FlaReadError. 16 bits: big-endian, EXPAND_5_TO_8, A = 255. Não muta `raw`.
 */
export function flaPixelsToArgb(raw: Uint8Array, rowBytes: number, width: number, height: number, bits: 1 | 4 | 8 | 16, palette: Uint8Array | null): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  const colors = palette ? palette.length / 4 : 0;
  for (let y = 0; y < height; y++) {
    const row = y * rowBytes;
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      if (bits === 16) {
        const w = (raw[row + x * 2]! << 8) | raw[row + x * 2 + 1]!;
        out[o] = 255;
        out[o + 1] = EXPAND_5_TO_8[(w >> 10) & 31]!;
        out[o + 2] = EXPAND_5_TO_8[(w >> 5) & 31]!;
        out[o + 3] = EXPAND_5_TO_8[w & 31]!;
        continue;
      }
      const perByte = 8 / bits;
      const byte = raw[row + Math.floor(x / perByte)]!;
      const shift = 8 - bits * ((x % perByte) + 1);
      const index = (byte >> shift) & ((1 << bits) - 1);
      if (!palette || index >= colors) throw new FlaReadError(`Índice ${index} fora da paleta de ${colors} cores`, 0);
      out.set(palette.subarray(index * 4, index * 4 + 4), o);
    }
  }
  return out;
}

/** Cabeçalho zlib válido (`78 xx`) e inflate com teto `max` (barra a bomba). Lança FlaReadError. */
function inflateBitmapZlib(z: Uint8Array, max: number): Uint8Array {
  if (z.length < 3 || (z[0]! & 0x0f) !== 8 || ((z[0]! << 8) | z[1]!) % 31 !== 0 || (z[1]! & 0x20) !== 0) throw new FlaReadError('Cabeçalho zlib do bitmap inválido', 0);
  try {
    return inflateRaw(z.subarray(2), max);
  } catch (e) {
    if (e instanceof InflateError) throw new FlaReadError(`Dados do bitmap: ${e.message}`, 0);
    throw e;
  }
}

/** Os `need` bytes crus a partir de `at`: a sobra fica fora e o que falta é zero. Sem cópia quando a stream tem tudo; nunca escreve em `bytes`. */
function rawPixels(bytes: Uint8Array, at: number, need: number): Uint8Array {
  if (bytes.length - at >= need) return bytes.subarray(at, at + need);
  const out = new Uint8Array(need);
  out.set(bytes.subarray(at));
  return out;
}

/**
 * JPEG importado: a stream é o arquivo (começa com ff d8) e o tamanho vem do SOF. Sem perda: u8 `03`, u8 `05`, u16 bytes por linha, u16
 * largura, u16 altura, 4 × int32 caixa em twips, u8 tem alfa, [u16 cores + paleta] e u8 de compressão: 0 = pixels crus (bytes por linha × altura;
 * a sobra é ignorada e o que falta é zero, como o original; ), outro valor = os pedaços zlib (u16 tamanho + bytes, até um de
 * tamanho 0), que viram um stream zlib só. `info` não decide o formato (um PNG marcado Photo também é sem perda): a stream é que diz.
 * `charge` recebe largura × altura × 4 uma vez, antes de ler ou alocar pixels; lança para recusar o item.
 */
export function readBitmapStream(bytes: Uint8Array, info: Extract<FlaMediaInfo, { kind: 'bitmap' }>, charge: (pixelBytes: number) => void = () => {}): FlaBitmapStream {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    const size = jpegSize(bytes);
    if (!size || size.width < 1 || size.height < 1) throw new FlaReadError('JPEG sem tamanho', 0);
    // O Contents guarda o tamanho do JPEG; a stream pode trazer mais alguns bytes depois dele (16 nos arquivos reais).
    if (info.jpegLength > bytes.length) throw new FlaReadError('JPEG mais curto que o Contents diz', 0);
    const file = info.jpegLength > 0 ? bytes.subarray(0, info.jpegLength) : bytes;
    charge(size.width * size.height * 4);
    return { width: size.width, height: size.height, data: { format: 'jpeg', bytes: file } };
  }
  const r = new ArchiveReader(bytes);
  r.expect(0x03);
  const formatAt = r.pos;
  const format = FLA_LOSSLESS_FORMATS.get(r.u8());
  if (!format) throw new FlaReadError('Formato de bitmap sem perda desconhecido', formatAt);
  const rowBytes = r.u16();
  const width = r.u16();
  const height = r.u16();
  if (width < 1 || height < 1 || width > MAX_SIDE || height > MAX_SIDE) throw new FlaReadError(`Tamanho ${width}x${height} inválido`, 6);
  if (rowBytes !== flaRowBytes(format.bits, width)) throw new FlaReadError('Bytes por linha não batem com a largura', 4);
  const [left, right, top, bottom] = [r.i32(), r.i32(), r.i32(), r.i32()];
  const natural = naturalOf(left, top, right - left, bottom - top, width, height);
  const hasAlpha = r.u8();
  if (hasAlpha > 1) throw new FlaReadError('Marca de alfa desconhecida', r.pos - 1);
  let palette: Uint8Array | null = null;
  if (format.palette) {
    const colors = r.u16();
    if (colors < 1 || colors > 256) throw new FlaReadError(`Paleta com ${colors} cores`, r.pos - 2);
    palette = r.bytes(colors * 4);
  }
  const compression = r.u8();
  charge(width * height * 4);
  const need = rowBytes * height;
  if (compression === 0) {
    const raw = rawPixels(bytes, r.pos, need);
    const zlib = format.bits === 32 ? zlibStored(raw) : zlibStored(flaPixelsToArgb(raw, rowBytes, width, height, format.bits as 1 | 4 | 8 | 16, palette));
    return { width, height, ...natural, data: { format: 'lossless', hasAlpha: hasAlpha === 1, zlib } };
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const n = r.u16();
    if (n === 0) break;
    const chunk = r.bytes(n);
    chunks.push(chunk);
    total += n;
  }
  if (total === 0) throw new FlaReadError('Bitmap sem dados', r.pos);
  const zlib = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    zlib.set(c, at);
    at += c.length;
  }
  if (format.bits === 32) return { width, height, ...natural, data: { format: 'lossless', hasAlpha: hasAlpha === 1, zlib } };
  // Formatos de 1, 4, 8 e 16 bits: decodifica para o A,R,G,B de sempre, guardado sem compressão (como o readLibraryImage do XFL).
  const raw = inflateBitmapZlib(zlib, need);
  if (raw.length !== need) throw new FlaReadError('Bitmap com pixels a mais ou a menos que o cabeçalho diz', 0);
  const argb = flaPixelsToArgb(raw, rowBytes, width, height, format.bits as 1 | 4 | 8 | 16, palette);
  return { width, height, ...natural, data: { format: 'lossless', hasAlpha: hasAlpha === 1, zlib: zlibStored(argb) } };
}

/** O tamanho natural (caixa em twips ÷ 20) por pixel da imagem e o canto da caixa; vazio quando a caixa é a de sempre (20 twips por pixel a partir de 0, 0) ou não é uma caixa. */
function naturalOf(left: number, top: number, boxWidth: number, boxHeight: number, width: number, height: number): { readonly natural?: NonNullable<FlaBitmapStream['natural']> } {
  if (boxWidth < 1 || boxHeight < 1) return {};
  const [x, y] = [boxWidth / (20 * width), boxHeight / (20 * height)];
  return x === 1 && y === 1 && left === 0 && top === 0 ? {} : { natural: { scale: [x, y], left, top } };
}

/**
 * PCM: como veio; o tamanho tem de ser amostras × canais × bytes por amostra. MP3 (formato com `FLA_MP3_FORMAT`): os `mp3Length` primeiros bytes são o MP3 (mp3Info tem
 * de abri-lo) e o resto é a prévia (amostras da prévia × canais + o byte final); `samples` é o PCM provisório tirado da prévia (samplesFromPreview) e o MP3 vem em `mp3`.
 */
export function readSoundStream(bytes: Uint8Array, info: Extract<FlaMediaInfo, { kind: 'sound' }>): { readonly samples: Uint8Array; readonly mp3?: Uint8Array } {
  const mp3 = (info.format & FLA_MP3_FORMAT) !== 0;
  const format = soundFormatOf(mp3 ? info.format & ~FLA_MP3_FORMAT : info.format);
  if (!format) throw new FlaReadError(`Formato de som ${info.format} desconhecido`, 0);
  if (!mp3) {
    const expected = info.sampleCount * (format.stereo ? 2 : 1) * (format.bits / 8);
    if (bytes.length !== expected) throw new FlaReadError(`PCM com ${bytes.length} bytes, esperados ${expected}`, 0);
    return { samples: bytes };
  }
  if (info.mp3Length < 1 || info.mp3Length > bytes.length) throw new FlaReadError(`MP3 de ${info.mp3Length} bytes numa stream de ${bytes.length}`, 0);
  const file = bytes.subarray(0, info.mp3Length);
  if (!mp3Info(file)) throw new FlaReadError('MP3 que não abre', 0);
  return { samples: samplesFromPreview(bytes.subarray(info.mp3Length), info.previewStereo, previewStep(format.rate), info.sampleCount), mp3: file };
}

/** JPEG do `.dat` do XFL: o arquivo mais 16 bytes (a caixa em twips). O tamanho sem eles quando o par antes deles é `ff d9`; senão 0 (a stream inteira). */
export function xflJpegLength(bytes: Uint8Array): number {
  const end = bytes.length - 16;
  return end >= 2 && bytes[end - 2] === 0xff && bytes[end - 1] === 0xd9 ? end : 0;
}

/**
 * Sem perda: o zlib inteiro tem de abrir (cabeçalho `78 xx` válido, inflate com teto largura × altura × 4) e dar ao menos largura × altura × 4 bytes. O teto
 * barra a bomba (cabeçalho pequeno, zlib que incha) e o cabeçalho que promete mais do que há. JPEG: nada a conferir aqui. Lança FlaReadError.
 */
export function checkBitmapStream(stream: FlaBitmapStream): void {
  const { data, width, height } = stream;
  if (data.format !== 'lossless') return;
  const need = width * height * 4;
  const out = inflateBitmapZlib(data.zlib, need);
  if (out.length < need) throw new FlaReadError('Bitmap com menos pixels que o cabeçalho diz', 0);
}
