// Codificador JPEG puro: JFIF 1.1 com densidade = dpi, YCbCr 4:2:0, tabelas de quantização da IJG escaladas pela Quality, Huffman padrão
// do anexo K da norma. Escrito do zero pela norma (ITU T.81) e pela documentação pública da IJG; só o comportamento do arquivo do original foi medido.
// Baseline (SOF0) ou Progressive (SOF2, seleção espectral). O alfa é ignorado: quem chama já compôs a imagem sobre o fundo.
import type { RgbaImage } from './png';

export interface JpegEncodeOptions {
  readonly quality: number;
  readonly progressive: boolean;
  readonly dpi: number;
}

/** Posição natural (linha × 8 + coluna) de cada índice do zigue-zague. */
export const ZIGZAG: readonly number[] = [
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44,
  51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
];

// As tabelas de exemplo do anexo K (K.1 e K.2), em ordem natural.
const BASE_LUMA = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81,
  104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
];
const BASE_CHROMA = [
  17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
];

/** As duas tabelas (luma e croma) em ordem zigue-zague, escaladas como no libjpeg (q < 50: 5000/q; senão 200 − 2q; 0 vira 1; mínimo 1, máximo 255). */
export function jpegQuantTables(quality: number): { readonly luma: Uint8Array; readonly chroma: Uint8Array } {
  const q = Math.min(100, Math.max(1, Math.trunc(quality)));
  const scale = q < 50 ? Math.floor(5000 / q) : 200 - q * 2;
  const make = (base: readonly number[]) => Uint8Array.from(ZIGZAG, (nat) => Math.min(255, Math.max(1, Math.floor((base[nat]! * scale + 50) / 100))));
  return { luma: make(BASE_LUMA), chroma: make(BASE_CHROMA) };
}

// ---- DCT inteira "islow" (Loeffler–Ligtenberg–Moschytz em ponto fixo de 13 bits) ----

const CONST_BITS = 13;
const PASS1_BITS = 2;
const F_0_298 = 2446;
const F_0_390 = 3196;
const F_0_541 = 4433;
const F_0_765 = 6270;
const F_0_899 = 7373;
const F_1_175 = 9633;
const F_1_501 = 12299;
const F_1_847 = 15137;
const F_1_961 = 16069;
const F_2_053 = 16819;
const F_2_562 = 20995;
const F_3_072 = 25172;

const descale = (x: number, n: number) => (x + (1 << (n - 1))) >> n;

/** Uma passada (linha ou coluna) de 8 valores: `get(i)` lê, `put(i, v)` grava; `rows` = primeira passada (escala por PASS1_BITS), senão a segunda. */
function dctPass(get: (i: number) => number, put: (i: number, v: number) => void, rows: boolean): void {
  const t0 = get(0) + get(7);
  const t7 = get(0) - get(7);
  const t1 = get(1) + get(6);
  const t6 = get(1) - get(6);
  const t2 = get(2) + get(5);
  const t5 = get(2) - get(5);
  const t3 = get(3) + get(4);
  const t4 = get(3) - get(4);
  const t10 = t0 + t3;
  const t13 = t0 - t3;
  const t11 = t1 + t2;
  const t12 = t1 - t2;
  const shift = rows ? CONST_BITS - PASS1_BITS : CONST_BITS + PASS1_BITS;
  if (rows) {
    put(0, (t10 + t11) << PASS1_BITS);
    put(4, (t10 - t11) << PASS1_BITS);
  } else {
    put(0, descale(t10 + t11, PASS1_BITS));
    put(4, descale(t10 - t11, PASS1_BITS));
  }
  const z1 = (t12 + t13) * F_0_541;
  put(2, descale(z1 + t13 * F_0_765, shift));
  put(6, descale(z1 + t12 * -F_1_847, shift));
  let a = t4 + t7;
  let b = t5 + t6;
  let c = t4 + t6;
  let d = t5 + t7;
  const z5 = (c + d) * F_1_175;
  const m4 = t4 * F_0_298;
  const m5 = t5 * F_2_053;
  const m6 = t6 * F_3_072;
  const m7 = t7 * F_1_501;
  a *= -F_0_899;
  b *= -F_2_562;
  c = c * -F_1_961 + z5;
  d = d * -F_0_390 + z5;
  put(7, descale(m4 + a + c, shift));
  put(5, descale(m5 + b + d, shift));
  put(3, descale(m6 + b + c, shift));
  put(1, descale(m7 + a + d, shift));
}

/** Coeficientes quantizados de um bloco 8×8 de amostras (−128..127, ordem natural), em zigue-zague. Quantização com arredondamento ao mais perto (meio para longe de zero). */
export function quantizeBlock(samples: Int16Array, table: Uint8Array): Int16Array {
  const w = new Int32Array(64);
  for (let r = 0; r < 8; r++) dctPass((i) => samples[r * 8 + i]!, (i, v) => (w[r * 8 + i] = v), true);
  for (let c = 0; c < 8; c++) dctPass((i) => w[i * 8 + c]!, (i, v) => (w[i * 8 + c] = v), false);
  const out = new Int16Array(64);
  for (let k = 0; k < 64; k++) {
    const q = table[k]! * 8;
    const v = w[ZIGZAG[k]!]!;
    out[k] = v < 0 ? -Math.trunc((-v + (q >> 1)) / q) : Math.trunc((v + (q >> 1)) / q);
  }
  return out;
}

// ---- Huffman: padrão (anexo K.3) e ótimo (anexo K.2) ----

const DHT_HEX = [
  '0000010501010101010100000000000000000102030405060708090a0b',
  '100002010303020403050504040000017d01020300041105122131410613516107227114328191a1082342b1c11552d1f02433627282090a161718191a25262728292a3435363738393a434445464748494a535455565758595a636465666768696a737475767778797a838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae1e2e3e4e5e6e7e8e9eaf1f2f3f4f5f6f7f8f9fa',
  '0100030101010101010101010000000000000102030405060708090a0b',
  '1100020102040403040705040400010277000102031104052131061241510761711322328108144291a1b1c109233352f0156272d10a162434e125f11718191a262728292a35363738393a434445464748494a535455565758595a636465666768696a737475767778797a82838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae2e3e4e5e6e7e8e9eaf2f3f4f5f6f7f8f9fa',
];

const hexBytes = (h: string) => Uint8Array.from(h.match(/../g)!, (x) => parseInt(x, 16));

interface HuffTable {
  /** Índice 0 DC luma, 1 AC luma, 2 DC croma, 3 AC croma. */
  readonly id: number;
  /** Tc/Th, 16 contagens e os símbolos (o conteúdo do DHT). */
  readonly segment: Uint8Array;
  readonly code: Uint16Array;
  readonly size: Uint8Array;
}

/** Os códigos canônicos de uma tabela dada como o conteúdo do DHT (Tc/Th, 16 contagens, símbolos). */
function buildTable(id: number, segment: Uint8Array): HuffTable {
  const bits = segment.subarray(1, 17);
  const values = segment.subarray(17);
  const code = new Uint16Array(256);
  const size = new Uint8Array(256);
  let c = 0;
  let k = 0;
  for (let len = 1; len <= 16; len++) {
    for (let i = 0; i < bits[len - 1]!; i++) {
      code[values[k]!] = c++;
      size[values[k]!] = len;
      k++;
    }
    c <<= 1;
  }
  return { id, segment, code, size };
}

const STANDARD_TABLES = DHT_HEX.map((h, i) => buildTable(i, hexBytes(h)));
/** Tc/Th de cada tabela: DC luma 0x00, AC luma 0x10, DC croma 0x01, AC croma 0x11. */
const TC_TH = [0x00, 0x10, 0x01, 0x11] as const;

/**
 * As 16 contagens + os símbolos de uma tabela de Huffman ótima para `freq` (256 entradas), códigos até 16 bits, sem código só de uns
 * (anexo K.2 da norma: junta os dois menos frequentes até sobrar um, depois limita o comprimento a 16 e reserva o código de uns com um
 * símbolo a mais de frequência 1). Nos empates o símbolo de maior valor é o escolhido, como o anexo descreve.
 */
export function optimalHuffmanTable(freq: ArrayLike<number>): Uint8Array {
  const f = new Float64Array(257);
  for (let i = 0; i < 256; i++) f[i] = freq[i] ?? 0;
  f[256] = 1;
  const codesize = new Int32Array(257);
  const others = new Int32Array(257).fill(-1);
  const least = (skip: number): number => {
    let best = -1;
    let v = Infinity;
    for (let i = 0; i <= 256; i++) {
      if (f[i]! > 0 && i !== skip && f[i]! <= v) {
        v = f[i]!;
        best = i;
      }
    }
    return best;
  };
  for (;;) {
    let c1 = least(-1);
    const c2first = least(c1);
    if (c2first < 0) break;
    let c2 = c2first;
    f[c1] = f[c1]! + f[c2]!;
    f[c2] = 0;
    codesize[c1]!++;
    while (others[c1]! >= 0) {
      c1 = others[c1]!;
      codesize[c1]!++;
    }
    others[c1] = c2;
    codesize[c2]!++;
    while (others[c2]! >= 0) {
      c2 = others[c2]!;
      codesize[c2]!++;
    }
  }
  const bits = new Int32Array(34);
  for (let i = 0; i <= 256; i++) if (codesize[i]! > 0) bits[Math.min(codesize[i]!, 33)]!++;
  // Limita a 16 bits: tira dois dos mais longos e põe um um nível acima e um irmão no lugar de um mais curto.
  for (let i = 33; i > 16; i--) {
    while (bits[i]! > 0) {
      let j = i - 2;
      while (bits[j] === 0) j--;
      bits[i] = bits[i]! - 2;
      bits[i - 1]!++;
      bits[j + 1] = bits[j + 1]! + 2;
      bits[j]!--;
    }
  }
  // O símbolo reservado ocupa o código de uns (o mais longo): sai da contagem.
  let longest = 16;
  while (longest > 0 && bits[longest] === 0) longest--;
  if (longest > 0) bits[longest]!--;
  const out: number[] = [];
  for (let l = 1; l <= 16; l++) out.push(bits[l]!);
  for (let len = 1; len <= 33; len++) for (let s = 0; s < 256; s++) if (codesize[s] === len) out.push(s);
  return Uint8Array.from(out);
}

/** Aonde vão os símbolos Huffman e as amplitudes: um escritor de bits ou um contador de frequências (a 1ª passada do Huffman ótimo). */
interface Sink {
  symbol(table: number, symbol: number): void;
  amplitude(value: number, size: number): void;
}

class BitWriter implements Sink {
  private bytes: number[] = [];
  private acc = 0;
  private n = 0;
  constructor(private readonly tables: readonly HuffTable[]) {}
  put(value: number, length: number): void {
    for (let i = length - 1; i >= 0; i--) {
      this.acc = (this.acc << 1) | ((value >> i) & 1);
      if (++this.n === 8) {
        this.bytes.push(this.acc);
        if (this.acc === 0xff) this.bytes.push(0);
        this.acc = 0;
        this.n = 0;
      }
    }
  }
  symbol(table: number, symbol: number): void {
    const t = this.tables[table]!;
    this.put(t.code[symbol]!, t.size[symbol]!);
  }
  amplitude(value: number, size: number): void {
    if (size > 0) this.put(value < 0 ? value - 1 + (1 << size) : value, size);
  }
  /** Completa o byte com bits 1 e devolve a varredura. */
  finish(): number[] {
    if (this.n > 0) this.put(0x7f, 8 - this.n);
    return this.bytes;
  }
}

class Counter implements Sink {
  readonly freq: Float64Array[] = [0, 1, 2, 3].map(() => new Float64Array(256));
  symbol(table: number, symbol: number): void {
    this.freq[table]![symbol]!++;
  }
  amplitude(): void {}
}

const bitLength = (v: number) => (v === 0 ? 0 : 32 - Math.clz32(Math.abs(v)));

/** O DC de um bloco como diferença do anterior do componente. */
function putDc(w: Sink, table: number, diff: number): void {
  const size = bitLength(diff);
  w.symbol(table, size);
  w.amplitude(diff, size);
}

/** Os AC de Ss a Se (≥ 1) de um bloco em zigue-zague; EOB = 0x00, ZRL = 0xF0. */
function putAc(w: Sink, table: number, block: Int16Array, at: number, ss: number, se: number): void {
  let run = 0;
  for (let k = ss; k <= se; k++) {
    const v = block[at + k]!;
    if (v === 0) {
      run++;
      continue;
    }
    while (run > 15) {
      w.symbol(table, 0xf0);
      run -= 16;
    }
    const size = bitLength(v);
    w.symbol(table, (run << 4) | size);
    w.amplitude(v, size);
    run = 0;
  }
  if (run > 0) w.symbol(table, 0x00);
}

// ---- Imagem → planos ----

interface Plane {
  readonly data: Uint8Array;
  /** Largura e altura em amostras, múltiplos de 8 (blocos inteiros). */
  readonly w: number;
  readonly h: number;
}

const FIX = (x: number) => Math.round(x * 65536);
const HALF = 1 << 15;
const CBCR = 128 << 16;

function planes(image: RgbaImage): { y: Plane; cb: Plane; cr: Plane } {
  const { width, height } = image;
  // Completa até o múltiplo do MCU (16) repetindo a última coluna e a última linha (libjpeg).
  const pw = Math.ceil(width / 16) * 16;
  const ph = Math.ceil(height / 16) * 16;
  const Y = new Uint8Array(pw * ph);
  const Cb = new Uint8Array(pw * ph);
  const Cr = new Uint8Array(pw * ph);
  for (let y = 0; y < ph; y++) {
    const sy = Math.min(y, height - 1);
    for (let x = 0; x < pw; x++) {
      const i = (sy * width + Math.min(x, width - 1)) * 4;
      const r = image.data[i]!;
      const g = image.data[i + 1]!;
      const b = image.data[i + 2]!;
      Y[y * pw + x] = (FIX(0.299) * r + FIX(0.587) * g + FIX(0.114) * b + HALF) >> 16;
      Cb[y * pw + x] = (-FIX(0.16874) * r - FIX(0.33126) * g + FIX(0.5) * b + CBCR + HALF - 1) >> 16;
      Cr[y * pw + x] = (FIX(0.5) * r - FIX(0.41869) * g - FIX(0.08131) * b + CBCR + HALF - 1) >> 16;
    }
  }
  const cw = pw / 2;
  const ch = ph / 2;
  // Como no libjpeg, as linhas de croma além das reais (`realCh`) repetem a última linha reduzida; não a média de linhas repetidas.
  const realCh = Math.ceil(height / 2);
  const down = (src: Uint8Array) => {
    const out = new Uint8Array(cw * ch);
    for (let y = 0; y < ch; y++) {
      if (y >= realCh) {
        out.copyWithin(y * cw, (realCh - 1) * cw, realCh * cw);
        continue;
      }
      let bias = 1;
      for (let x = 0; x < cw; x++) {
        const o = 2 * y * pw + 2 * x;
        out[y * cw + x] = (src[o]! + src[o + 1]! + src[o + pw]! + src[o + pw + 1]! + bias) >> 2;
        bias ^= 3;
      }
    }
    return out;
  };
  return { y: { data: Y, w: pw, h: ph }, cb: { data: down(Cb), w: cw, h: ch }, cr: { data: down(Cr), w: cw, h: ch } };
}

/**
 * Coeficientes quantizados (zigue-zague) de todos os blocos do plano, em ordem de linha. Os blocos que o MCU acrescenta além dos reais (`realBw` por
 * `realBh`) são blocos "dummy" como no libjpeg: sem AC e com o DC do bloco anterior no MCU (o da esquerda na borda direita; o último da linha de cima
 * do MCU na linha de baixo). `mcuBlocksWide` = blocos por MCU na horizontal (2 no Y, 1 no croma).
 */
function coefficients(p: Plane, table: Uint8Array, realBw: number, realBh: number, mcuBlocksWide: number): Int16Array {
  const bw = p.w / 8;
  const bh = p.h / 8;
  const out = new Int16Array(bw * bh * 64);
  const samples = new Int16Array(64);
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      const at = (by * bw + bx) * 64;
      if (by >= realBh) {
        const lastInMcu = Math.floor(bx / mcuBlocksWide) * mcuBlocksWide + mcuBlocksWide - 1;
        out[at] = out[((by - 1) * bw + lastInMcu) * 64]!;
      } else if (bx >= realBw) {
        out[at] = out[at - 64]!;
      } else {
        for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) samples[r * 8 + c] = p.data[(by * 8 + r) * p.w + bx * 8 + c]! - 128;
        out.set(quantizeBlock(samples, table), at);
      }
    }
  }
  return out;
}

// ---- Arquivo ----

const marker = (m: number, payload: ArrayLike<number>): number[] => [0xff, m, (payload.length + 2) >> 8, (payload.length + 2) & 255, ...Array.from(payload)];

/**
 * Acrescenta as listas a `out`, uma a uma. `out.push(...lista)` passa cada elemento como argumento da chamada e estoura a pilha (RangeError) quando a lista
 * é a entropia de uma varredura de centenas de milhares de bytes; o laço não tem esse limite e grava os mesmos bytes.
 */
function append(out: number[], ...lists: readonly ArrayLike<number>[]): void {
  for (const list of lists) for (let i = 0; i < list.length; i++) out.push(list[i]!);
}

interface Component {
  readonly id: number;
  /** Blocos por linha e por coluna do plano (múltiplo do MCU). */
  readonly bw: number;
  readonly bh: number;
  /** Amostras do componente na imagem, para os blocos das varreduras não entrelaçadas. */
  readonly realW: number;
  readonly realH: number;
  /** Índices das tabelas (0 DC luma, 1 AC luma, 2 DC croma, 3 AC croma). */
  readonly dc: number;
  readonly ac: number;
  readonly td: number;
  readonly coef: Int16Array;
}

export interface JpegCodingOptions {
  /** Em zigue-zague (a ordem do DQT). */
  readonly tables: { readonly luma: Uint8Array; readonly chroma: Uint8Array };
  /** 'standard' = anexo K.3; 'optimal' = tabelas calculadas das frequências da imagem (anexo K.2, com o ponto reservado). */
  readonly huffman: 'standard' | 'optimal';
  /** APP0 JFIF 1.1: unidade (0 = sem unidade, 1 = dpi) e densidade. */
  readonly density: { readonly unit: 0 | 1; readonly x: number; readonly y: number };
  /** Segmento APP14 (só o conteúdo) logo depois do APP0; ausente = nenhum. */
  readonly app14?: Uint8Array;
  readonly progressive: boolean;
}

/** Os coeficientes quantizados de um componente: zigue-zague, blocos em ordem de linha, `bw` blocos por linha (múltiplo do MCU), e a tabela com que foram divididos. */
export interface JpegComponentCoefficients {
  readonly bw: number;
  readonly bh: number;
  readonly coef: Int16Array;
  readonly table: Uint8Array;
}

/** Y (2 x 2), Cb e Cr (1 x 1), nesta ordem. */
export interface JpegCoefficients {
  readonly width: number;
  readonly height: number;
  readonly components: readonly JpegComponentCoefficients[];
}

/** A primeira metade do codificador: YCbCr 4:2:0, DCT e quantização (sem a entropia). */
export function jpegCoefficients(image: RgbaImage, tables: JpegCodingOptions['tables']): JpegCoefficients {
  const { width, height } = image;
  const p = planes(image);
  const cw = Math.ceil(width / 2);
  const ch = Math.ceil(height / 2);
  const of = (plane: Plane, table: Uint8Array, realBw: number, realBh: number, mcuBlocksWide: number): JpegComponentCoefficients => ({
    bw: plane.w / 8,
    bh: plane.h / 8,
    coef: coefficients(plane, table, realBw, realBh, mcuBlocksWide),
    table,
  });
  return {
    width,
    height,
    components: [
      of(p.y, tables.luma, Math.ceil(width / 8), Math.ceil(height / 8), 2),
      of(p.cb, tables.chroma, Math.ceil(cw / 8), Math.ceil(ch / 8), 1),
      of(p.cr, tables.chroma, Math.ceil(cw / 8), Math.ceil(ch / 8), 1),
    ],
  };
}

/**
 * O arquivo: SOI, APP0 JFIF 1.1, APP14 se houver, DQT (0 luma, 1 croma), SOF0 (ou SOF2) com Y 2×2 e Cb, Cr 1×1, DHT (DC luma, AC luma, DC croma, AC croma),
 * varredura(s), EOI. O alfa é ignorado. O Huffman ótimo só vale no baseline (o progressivo continua com as tabelas padrão).
 */
export function encodeJpegWith(image: RgbaImage, o: JpegCodingOptions): Uint8Array {
  const { width, height } = image;
  const q = o.tables;
  const [y, cb, cr] = jpegCoefficients(image, q).components as readonly [JpegComponentCoefficients, JpegComponentCoefficients, JpegComponentCoefficients];
  const cw = Math.ceil(width / 2);
  const ch = Math.ceil(height / 2);
  const comps: Component[] = [
    { id: 1, bw: y.bw, bh: y.bh, realW: width, realH: height, dc: 0, ac: 1, td: 0, coef: y.coef },
    { id: 2, bw: cb.bw, bh: cb.bh, realW: cw, realH: ch, dc: 2, ac: 3, td: 1, coef: cb.coef },
    { id: 3, bw: cr.bw, bh: cr.bh, realW: cw, realH: ch, dc: 2, ac: 3, td: 1, coef: cr.coef },
  ];
  const mcuCols = y.bw / 2;
  const mcuRows = y.bh / 2;

  // Varredura entrelaçada de DC (e, no baseline, de tudo) na ordem do MCU.
  const interleaved = (w: Sink, withAc: boolean): void => {
    const prev = [0, 0, 0];
    for (let my = 0; my < mcuRows; my++) {
      for (let mx = 0; mx < mcuCols; mx++) {
        comps.forEach((c, ci) => {
          const h = ci === 0 ? 2 : 1;
          for (let by = 0; by < h; by++) {
            for (let bx = 0; bx < h; bx++) {
              const at = ((my * h + by) * c.bw + mx * h + bx) * 64;
              const dc = c.coef[at]!;
              putDc(w, c.dc, dc - prev[ci]!);
              prev[ci] = dc;
              if (withAc) putAc(w, c.ac, c.coef, at, 1, 63);
            }
          }
        });
      }
    }
  };

  // Varredura de AC de um componente, por blocos que cobrem só a largura e a altura dele (não o múltiplo do MCU).
  const acScan = (w: Sink, c: Component, ss: number, se: number): void => {
    const cols = Math.ceil(c.realW / 8);
    const rows = Math.ceil(c.realH / 8);
    for (let by = 0; by < rows; by++) for (let bx = 0; bx < cols; bx++) putAc(w, c.ac, c.coef, (by * c.bw + bx) * 64, ss, se);
  };

  let tables = STANDARD_TABLES;
  if (o.huffman === 'optimal' && !o.progressive) {
    const counter = new Counter();
    interleaved(counter, true);
    tables = counter.freq.map((f, i) => buildTable(i, Uint8Array.from([TC_TH[i]!, ...optimalHuffmanTable(f)])));
  }

  const dx = Math.min(65535, Math.max(1, Math.round(o.density.x)));
  const dy = Math.min(65535, Math.max(1, Math.round(o.density.y)));
  const out: number[] = [0xff, 0xd8];
  append(out, marker(0xe0, [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, o.density.unit, dx >> 8, dx & 255, dy >> 8, dy & 255, 0, 0]));
  if (o.app14) append(out, marker(0xee, o.app14));
  append(out, marker(0xdb, [0, ...q.luma]), marker(0xdb, [1, ...q.chroma]));
  append(out, marker(o.progressive ? 0xc2 : 0xc0, [8, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]));
  // As quatro tabelas, na ordem do original (DC luma, AC luma, DC croma, AC croma).
  for (const t of tables) append(out, marker(0xc4, t.segment));

  const sos = (cs: readonly Component[], ss: number, se: number) => marker(0xda, [cs.length, ...cs.flatMap((c) => [c.id, (c.td << 4) | c.td]), ss, se, 0]);
  if (!o.progressive) {
    const w = new BitWriter(tables);
    interleaved(w, true);
    append(out, sos(comps, 0, 63), w.finish());
  } else {
    const dcw = new BitWriter(tables);
    interleaved(dcw, false);
    append(out, sos(comps, 0, 0), dcw.finish());
    const scans: readonly [Component, number, number][] = [
      [comps[0]!, 1, 5],
      [comps[1]!, 1, 63],
      [comps[2]!, 1, 63],
      [comps[0]!, 6, 63],
    ];
    for (const [c, ss, se] of scans) {
      const w = new BitWriter(tables);
      acScan(w, c, ss, se);
      append(out, sos([c], ss, se), w.finish());
    }
  }
  out.push(0xff, 0xd9);
  return Uint8Array.from(out);
}

/** O arquivo: JFIF 1.1 com densidade = dpi, tabelas da IJG escaladas pela Quality e Huffman padrão. */
export function encodeJpeg(image: RgbaImage, opts: JpegEncodeOptions): Uint8Array {
  const dpi = Math.min(65535, Math.max(1, Math.round(opts.dpi)));
  return encodeJpegWith(image, { tables: jpegQuantTables(opts.quality), huffman: 'standard', density: { unit: 1, x: dpi, y: dpi }, progressive: opts.progressive });
}
