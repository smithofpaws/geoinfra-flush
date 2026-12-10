// PNG puro (os recortes e a exportação do Export Image). Leitor de 8 bits (RGBA, RGB, paleta, cinza, cinza+alfa, com ou sem Adam7)
// e gravador (os três Colors, os seis Filter, Interlaced). O deflate (zlib) vem de quem chama: o zlib do Node nos testes, o CompressionStream no app.

import { crc32 } from './crc32.ts';

/** Imagem RGBA de 8 bits, linha a linha. */
export interface RgbaImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

export type PngColors = 'bit8' | 'bit24' | 'bit24alpha';
export type PngFilter = 'none' | 'sub' | 'up' | 'average' | 'paeth' | 'adaptive';

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

interface Chunk {
  readonly type: string;
  readonly data: Uint8Array;
}

function readChunks(file: Uint8Array): Chunk[] {
  if (SIGNATURE.some((b, i) => file[i] !== b)) throw new Error('Arquivo não é um PNG');
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const out: Chunk[] = [];
  for (let pos = 8; pos + 8 <= file.length; ) {
    const length = view.getUint32(pos);
    const type = String.fromCharCode(file[pos + 4]!, file[pos + 5]!, file[pos + 6]!, file[pos + 7]!);
    out.push({ type, data: file.subarray(pos + 8, pos + 8 + length) });
    pos += 12 + length;
  }
  return out;
}

/** Só a estrutura (IHDR, PLTE, nomes dos chunks): para os testes que conferem a codificação do original. */
export function pngInfo(file: Uint8Array): { width: number; height: number; colorType: number; interlace: number; palette: Uint8Array | null; chunks: string[] } {
  const chunks = readChunks(file);
  const ihdr = chunks.find((c) => c.type === 'IHDR')?.data;
  if (!ihdr) throw new Error('PNG sem IHDR');
  const v = new DataView(ihdr.buffer, ihdr.byteOffset, ihdr.byteLength);
  const palette = chunks.find((c) => c.type === 'PLTE')?.data ?? null;
  return { width: v.getUint32(0), height: v.getUint32(4), colorType: ihdr[9]!, interlace: ihdr[12]!, palette, chunks: chunks.map((c) => c.type) };
}

/** As sete passadas do Adam7: [x0, y0, dx, dy]. */
const ADAM7: readonly (readonly [number, number, number, number])[] = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
];

const passSize = (w: number, h: number, [x0, y0, dx, dy]: readonly [number, number, number, number]) => ({
  pw: Math.max(0, Math.ceil((w - x0) / dx)),
  ph: Math.max(0, Math.ceil((h - y0) / dy)),
});

function paeth(left: number, up: number, corner: number): number {
  const p = left + up - corner;
  const [pa, pb, pc] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - corner)];
  return pa <= pb && pa <= pc ? left : pb <= pc ? up : corner;
}

/** Desfaz o filtro das `rows` linhas de `stride` bytes (cada uma precedida do byte de filtro), `bpp` bytes por pixel. */
function unfilter(raw: Uint8Array, at: number, rows: number, stride: number, bpp: number): Uint8Array {
  const out = new Uint8Array(rows * stride);
  for (let y = 0; y < rows; y++) {
    const filter = raw[at + y * (stride + 1)]!;
    for (let x = 0; x < stride; x++) {
      const v = raw[at + y * (stride + 1) + 1 + x]!;
      const left = x >= bpp ? out[y * stride + x - bpp]! : 0;
      const up = y > 0 ? out[(y - 1) * stride + x]! : 0;
      const corner = x >= bpp && y > 0 ? out[(y - 1) * stride + x - bpp]! : 0;
      out[y * stride + x] = (filter === 1 ? v + left : filter === 2 ? v + up : filter === 3 ? v + ((left + up) >> 1) : filter === 4 ? v + paeth(left, up, corner) : v) & 255;
    }
  }
  return out;
}

const CHANNELS: Readonly<Record<number, number>> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/**
 * Os blocos IDAT juntos: o fluxo zlib das linhas filtradas. Quem só tem inflate assíncrono (DecompressionStream) o descomprime à parte e entrega o
 * resultado a decodePng (PNG que o decodificador do Chromium recusa, como 40000×4).
 */
export function pngImageData(file: Uint8Array): Uint8Array {
  const idat = readChunks(file).filter((c) => c.type === 'IDAT');
  const joined = new Uint8Array(idat.reduce((n, c) => n + c.data.length, 0));
  let at = 0;
  for (const c of idat) {
    joined.set(c.data, at);
    at += c.data.length;
  }
  return joined;
}

/** Lê RGBA (6), RGB (2), paleta (3), cinza (0) e cinza+alfa (4) de 8 bits, com ou sem Adam7; devolve sempre RGBA. */
export function decodePng(file: Uint8Array, inflate: (data: Uint8Array) => Uint8Array): RgbaImage {
  const chunks = readChunks(file);
  const { width, height, colorType, interlace } = pngInfo(file);
  const depth = chunks.find((c) => c.type === 'IHDR')!.data[8];
  const bpp = CHANNELS[colorType];
  if (depth !== 8 || bpp === undefined || (interlace !== 0 && interlace !== 1)) throw new Error('PNG fora dos formatos de 8 bits suportados');
  const palette = chunks.find((c) => c.type === 'PLTE')?.data;
  const trns = chunks.find((c) => c.type === 'tRNS')?.data;
  const raw = inflate(pngImageData(file));
  const out = new Uint8Array(width * height * 4);
  const put = (x: number, y: number, px: Uint8Array, i: number) => {
    const o = (y * width + x) * 4;
    if (colorType === 6) out.set(px.subarray(i, i + 4), o);
    else if (colorType === 2) out.set([px[i]!, px[i + 1]!, px[i + 2]!, 255], o);
    else if (colorType === 0) out.set([px[i]!, px[i]!, px[i]!, 255], o);
    else if (colorType === 4) out.set([px[i]!, px[i]!, px[i]!, px[i + 1]!], o);
    else {
      const p = px[i]!;
      if (!palette) throw new Error('PNG de paleta sem PLTE');
      out.set([palette[p * 3]!, palette[p * 3 + 1]!, palette[p * 3 + 2]!, trns && p < trns.length ? trns[p]! : 255], o);
    }
  };
  if (interlace === 0) {
    const stride = width * bpp;
    const rows = unfilter(raw, 0, height, stride, bpp);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) put(x, y, rows, y * stride + x * bpp);
  } else {
    let pos = 0;
    for (const pass of ADAM7) {
      const { pw, ph } = passSize(width, height, pass);
      if (pw === 0 || ph === 0) continue;
      const stride = pw * bpp;
      const rows = unfilter(raw, pos, ph, stride, bpp);
      pos += ph * (stride + 1);
      for (let j = 0; j < ph; j++) for (let i = 0; i < pw; i++) put(pass[0] + i * pass[2], pass[1] + j * pass[3], rows, j * stride + i * bpp);
    }
  }
  return { width, height, data: out };
}

/** [r, g, b, a] do pixel (x, y). */
export function pixelAt(image: RgbaImage, x: number, y: number): readonly [number, number, number, number] {
  const i = (y * image.width + x) * 4;
  return [image.data[i]!, image.data[i + 1]!, image.data[i + 2]!, image.data[i + 3]!];
}

// ---- Gravação ----

export interface PngEncodeOptions {
  readonly colors: PngColors;
  readonly filter: PngFilter;
  readonly interlaced: boolean;
}

/** A paleta do 8 bit: 216 cores com canais múltiplos de 51, índice = r/51 + 6·g/51 + 36·b/51 (o vermelho varia mais rápido, a ordem do PLTE do original). */
export const WEB_PALETTE: Uint8Array = (() => {
  const p = new Uint8Array(216 * 3);
  for (let b = 0; b < 6; b++) for (let g = 0; g < 6; g++) for (let r = 0; r < 6; r++) p.set([r * 51, g * 51, b * 51], (r + 6 * g + 36 * b) * 3);
  return p;
})();

/** O índice web da cor mais perto, canal a canal: round(r/51) + 6·round(g/51) + 36·round(b/51). */
export function webIndexOf(r: number, g: number, b: number): number {
  return Math.round(r / 51) + 6 * Math.round(g / 51) + 36 * Math.round(b / 51);
}

/** Índice da cor mais perto, canal a canal (escolha do Flush: sem pontilhado); o alfa é ignorado (a imagem do 8 bit já vem sobre o fundo). */
export function quantizeWebPalette(image: RgbaImage): Uint8Array {
  const out = new Uint8Array(image.width * image.height);
  for (let i = 0; i < out.length; i++) out[i] = webIndexOf(image.data[i * 4]!, image.data[i * 4 + 1]!, image.data[i * 4 + 2]!);
  return out;
}

/** Um chunk completo: tamanho, tipo, dados e CRC. */
function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

const concat = (parts: readonly Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

const FILTER_BYTE: Readonly<Record<Exclude<PngFilter, 'adaptive'>, number>> = { none: 0, sub: 1, up: 2, average: 3, paeth: 4 };

/** Aplica o filtro `f` (0 a 4) à linha `row` (anterior `prev`, ou zeros). */
function filterRow(f: number, row: Uint8Array, prev: Uint8Array, bpp: number): Uint8Array {
  const out = new Uint8Array(row.length + 1);
  out[0] = f;
  for (let x = 0; x < row.length; x++) {
    const left = x >= bpp ? row[x - bpp]! : 0;
    const up = prev[x]!;
    const corner = x >= bpp ? prev[x - bpp]! : 0;
    const pred = f === 1 ? left : f === 2 ? up : f === 3 ? (left + up) >> 1 : f === 4 ? paeth(left, up, corner) : 0;
    out[x + 1] = (row[x]! - pred) & 255;
  }
  return out;
}

/** Adaptive: o filtro de menor soma dos bytes como inteiros com sinal (a heurística da especificação do PNG). */
function adaptiveRow(row: Uint8Array, prev: Uint8Array, bpp: number): Uint8Array {
  let best: Uint8Array | null = null;
  let bestSum = Infinity;
  for (let f = 0; f < 5; f++) {
    const candidate = filterRow(f, row, prev, bpp);
    let sum = 0;
    for (let i = 1; i < candidate.length; i++) sum += Math.abs((candidate[i]! << 24) >> 24);
    if (sum < bestSum) {
      bestSum = sum;
      best = candidate;
    }
  }
  return best!;
}

/** IHDR (+ PLTE no 8 bit) já em chunks e as linhas filtradas (e entrelaçadas), prontas para o deflate. bit24 descarta o alfa; bit8 quantiza. */
export function pngParts(image: RgbaImage, opts: PngEncodeOptions): { header: Uint8Array; scanlines: Uint8Array } {
  const { width, height } = image;
  const bpp = opts.colors === 'bit24alpha' ? 4 : opts.colors === 'bit24' ? 3 : 1;
  const indices = opts.colors === 'bit8' ? quantizeWebPalette(image) : null;
  const pixel = (x: number, y: number, out: Uint8Array, at: number) => {
    const i = y * width + x;
    if (indices) out[at] = indices[i]!;
    else {
      out[at] = image.data[i * 4]!;
      out[at + 1] = image.data[i * 4 + 1]!;
      out[at + 2] = image.data[i * 4 + 2]!;
      if (bpp === 4) out[at + 3] = image.data[i * 4 + 3]!;
    }
  };
  const lines: Uint8Array[] = [];
  const pass = (x0: number, y0: number, dx: number, dy: number, pw: number, ph: number) => {
    let prev = new Uint8Array(pw * bpp);
    for (let j = 0; j < ph; j++) {
      const row = new Uint8Array(pw * bpp);
      for (let i = 0; i < pw; i++) pixel(x0 + i * dx, y0 + j * dy, row, i * bpp);
      lines.push(opts.filter === 'adaptive' ? adaptiveRow(row, prev, bpp) : filterRow(FILTER_BYTE[opts.filter], row, prev, bpp));
      prev = row;
    }
  };
  if (opts.interlaced) {
    for (const p of ADAM7) {
      const { pw, ph } = passSize(width, height, p);
      if (pw > 0 && ph > 0) pass(p[0], p[1], p[2], p[3], pw, ph);
    }
  } else pass(0, 0, 1, 1, width, height);
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, width);
  v.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = opts.colors === 'bit8' ? 3 : opts.colors === 'bit24' ? 2 : 6;
  ihdr[12] = opts.interlaced ? 1 : 0;
  const header = opts.colors === 'bit8' ? concat([chunk('IHDR', ihdr), chunk('PLTE', WEB_PALETTE)]) : chunk('IHDR', ihdr);
  return { header, scanlines: concat(lines) };
}

/** Assinatura + header + IDAT(compressed) + IEND, com CRC. Sem pHYs, gAMA ou sRGB (como o original). */
export function assemblePng(header: Uint8Array, compressed: Uint8Array): Uint8Array {
  return concat([new Uint8Array(SIGNATURE), header, chunk('IDAT', compressed), chunk('IEND', new Uint8Array(0))]);
}

/** pngParts + deflate (formato zlib) + assemblePng. */
export function encodePng(image: RgbaImage, opts: PngEncodeOptions, deflate: (raw: Uint8Array) => Uint8Array): Uint8Array {
  const { header, scanlines } = pngParts(image, opts);
  return assemblePng(header, deflate(scanlines));
}
