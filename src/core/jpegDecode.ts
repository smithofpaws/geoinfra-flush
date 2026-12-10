// Leitor de JPEG só para os testes: lê os marcadores e decodifica a entropia (baseline e progressivo com seleção espectral) até os
// coeficientes quantizados, e reconstrói os pixels com uma IDCT em ponto flutuante. Não entra no app (a decodificação de verdade é a do Chromium).
import type { RgbaImage } from './png';

export interface JpegSegment {
  readonly marker: number;
  readonly payload: Uint8Array;
}

/** Os segmentos antes da entropia e as varreduras: [marcador, dados] na ordem do arquivo; a entropia de cada SOS vem em `scans`. */
export interface JpegParts {
  readonly segments: readonly JpegSegment[];
  /** Por SOS: o cabeçalho e a entropia (com os bytes de preenchimento 0xFF 0x00 já desfeitos). */
  readonly scans: readonly { readonly header: Uint8Array; readonly entropy: Uint8Array; readonly rawLength: number }[];
}

export function readJpeg(file: Uint8Array): JpegParts {
  if (file[0] !== 0xff || file[1] !== 0xd8) throw new Error('Não é um JPEG');
  const segments: JpegSegment[] = [];
  const scans: { header: Uint8Array; entropy: Uint8Array; rawLength: number }[] = [];
  let p = 2;
  while (p < file.length) {
    if (file[p] !== 0xff) throw new Error(`Marcador esperado em ${p}`);
    const m = file[p + 1]!;
    if (m === 0xd9) {
      segments.push({ marker: m, payload: new Uint8Array(0) });
      break;
    }
    const len = (file[p + 2]! << 8) | file[p + 3]!;
    const payload = file.subarray(p + 4, p + 2 + len);
    segments.push({ marker: m, payload });
    p += 2 + len;
    if (m === 0xda) {
      const start = p;
      const bytes: number[] = [];
      while (p < file.length) {
        if (file[p] === 0xff) {
          if (file[p + 1] === 0) {
            bytes.push(0xff);
            p += 2;
            continue;
          }
          break;
        }
        bytes.push(file[p]!);
        p++;
      }
      scans.push({ header: payload, entropy: Uint8Array.from(bytes), rawLength: p - start });
    }
  }
  return { segments, scans };
}

const ZIGZAG: readonly number[] = [
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44,
  51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
];

export interface DecodedJpeg {
  readonly width: number;
  readonly height: number;
  readonly progressive: boolean;
  /** Por componente: coeficientes quantizados (zigue-zague), blocos em ordem de linha, `bw` blocos por linha (múltiplo do MCU). */
  readonly components: readonly { readonly id: number; readonly bw: number; readonly bh: number; readonly coef: Int16Array; readonly table: Uint8Array }[];
  /** Quantos blocos cada varredura leu, na ordem do arquivo (para conferir a cobertura das não entrelaçadas). */
  readonly scanBlocks: readonly number[];
}

class Bits {
  private pos = 0;
  private bit = 0;
  constructor(private readonly data: Uint8Array) {}
  read(): number {
    const b = (this.data[this.pos]! >> (7 - this.bit)) & 1;
    if (++this.bit === 8) {
      this.bit = 0;
      this.pos++;
    }
    return b;
  }
  bits(n: number): number {
    let v = 0;
    for (let i = 0; i < n; i++) v = (v << 1) | this.read();
    return v;
  }
}

type Huff = Map<number, number>;

function huffTable(seg: Uint8Array): { id: number; map: Huff } {
  const map: Huff = new Map();
  let code = 0;
  let k = 17;
  for (let len = 1; len <= 16; len++) {
    for (let i = 0; i < seg[len]!; i++) map.set((len << 16) | code++, seg[k++]!);
    code <<= 1;
  }
  return { id: seg[0]!, map };
}

function decodeSymbol(b: Bits, t: Huff): number {
  let code = 0;
  for (let len = 1; len <= 16; len++) {
    code = (code << 1) | b.read();
    const s = t.get((len << 16) | code);
    if (s !== undefined) return s;
  }
  throw new Error('Código de Huffman inválido');
}

const extend = (v: number, s: number) => (s === 0 ? 0 : v < 1 << (s - 1) ? v - (1 << s) + 1 : v);

export function decodeJpegCoefficients(file: Uint8Array): DecodedJpeg {
  const { segments, scans } = readJpeg(file);
  const sof = segments.find((s) => s.marker === 0xc0 || s.marker === 0xc2)!;
  const progressive = sof.marker === 0xc2;
  const height = (sof.payload[1]! << 8) | sof.payload[2]!;
  const width = (sof.payload[3]! << 8) | sof.payload[4]!;
  const n = sof.payload[5]!;
  const comps = Array.from({ length: n }, (_, i) => ({ id: sof.payload[6 + i * 3]!, h: sof.payload[7 + i * 3]! >> 4, v: sof.payload[7 + i * 3]! & 15, tq: sof.payload[8 + i * 3]! }));
  const maxH = Math.max(...comps.map((c) => c.h));
  const maxV = Math.max(...comps.map((c) => c.v));
  const mcuCols = Math.ceil(width / (8 * maxH));
  const mcuRows = Math.ceil(height / (8 * maxV));
  const quant = new Map<number, Uint8Array>();
  for (const s of segments.filter((x) => x.marker === 0xdb)) quant.set(s.payload[0]!, s.payload.subarray(1, 65));
  const dcTables = new Map<number, Huff>();
  const acTables = new Map<number, Huff>();
  const out = comps.map((c) => {
    const bw = mcuCols * c.h;
    const bh = mcuRows * c.v;
    return { id: c.id, bw, bh, coef: new Int16Array(bw * bh * 64), table: quant.get(c.tq)!, realW: Math.ceil((width * c.h) / maxH), realH: Math.ceil((height * c.v) / maxV), h: c.h, v: c.v };
  });
  const scanBlocks: number[] = [];
  // As DHT podem vir antes de cada varredura: lemos na ordem do arquivo, juntando com os SOS.
  let si = 0;
  for (const s of segments) {
    if (s.marker === 0xc4) {
      for (let at = 0; at < s.payload.length; ) {
        const total = s.payload.subarray(at + 1, at + 17).reduce((a, b) => a + b, 0);
        const t = huffTable(s.payload.subarray(at, at + 17 + total));
        (t.id >> 4 ? acTables : dcTables).set(t.id & 15, t.map);
        at += 17 + total;
      }
    }
    if (s.marker !== 0xda) continue;
    const scan = scans[si++]!;
    const h = scan.header;
    const ns = h[0]!;
    const sel = Array.from({ length: ns }, (_, i) => ({ comp: out.findIndex((c) => c.id === h[1 + i * 2]), td: h[2 + i * 2]! >> 4, ta: h[2 + i * 2]! & 15 }));
    const ss = h[1 + ns * 2]!;
    const se = h[2 + ns * 2]!;
    const bits = new Bits(scan.entropy);
    const prev = new Array<number>(n).fill(0);
    let blocks = 0;
    const doBlock = (ci: number, by: number, bx: number, td: number, ta: number) => {
      const c = out[ci]!;
      const at = (by * c.bw + bx) * 64;
      blocks++;
      if (ss === 0) {
        const size = decodeSymbol(bits, dcTables.get(td)!);
        prev[ci] = prev[ci]! + extend(bits.bits(size), size);
        c.coef[at] = prev[ci]!;
      }
      if (se === 0) return;
      for (let k = Math.max(ss, 1); k <= se; ) {
        const rs = decodeSymbol(bits, acTables.get(ta)!);
        const r = rs >> 4;
        const size = rs & 15;
        if (size === 0) {
          if (r === 15) {
            k += 16;
            continue;
          }
          break;
        }
        k += r;
        c.coef[at + k] = extend(bits.bits(size), size);
        k++;
      }
    };
    if (ns === 1) {
      const c = out[sel[0]!.comp]!;
      const cols = Math.ceil(c.realW / 8);
      const rows = Math.ceil(c.realH / 8);
      for (let by = 0; by < rows; by++) for (let bx = 0; bx < cols; bx++) doBlock(sel[0]!.comp, by, bx, sel[0]!.td, sel[0]!.ta);
    } else {
      for (let my = 0; my < mcuRows; my++) {
        for (let mx = 0; mx < mcuCols; mx++) {
          for (const s2 of sel) {
            const c = out[s2.comp]!;
            for (let by = 0; by < c.v; by++) for (let bx = 0; bx < c.h; bx++) doBlock(s2.comp, my * c.v + by, mx * c.h + bx, s2.td, s2.ta);
          }
        }
      }
    }
    scanBlocks.push(blocks);
  }
  return { width, height, progressive, components: out.map(({ id, bw, bh, coef, table }) => ({ id, bw, bh, coef, table })), scanBlocks };
}

/** Pixels aproximados (IDCT em ponto flutuante, croma repetido 2×2), para medir o erro contra a imagem de entrada. */
export function reconstructJpeg(d: DecodedJpeg): RgbaImage {
  const plane = (ci: number) => {
    const c = d.components[ci]!;
    const w = c.bw * 8;
    const out = new Float64Array(w * c.bh * 8);
    const block = new Float64Array(64);
    for (let by = 0; by < c.bh; by++) {
      for (let bx = 0; bx < c.bw; bx++) {
        block.fill(0);
        for (let k = 0; k < 64; k++) block[ZIGZAG[k]!] = c.coef[(by * c.bw + bx) * 64 + k]! * c.table[k]!;
        for (let y = 0; y < 8; y++) {
          for (let x = 0; x < 8; x++) {
            let s = 0;
            for (let v = 0; v < 8; v++) for (let u = 0; u < 8; u++) s += (u === 0 ? Math.SQRT1_2 : 1) * (v === 0 ? Math.SQRT1_2 : 1) * block[v * 8 + u]! * Math.cos(((2 * x + 1) * u * Math.PI) / 16) * Math.cos(((2 * y + 1) * v * Math.PI) / 16);
            out[(by * 8 + y) * w + bx * 8 + x] = s / 4 + 128;
          }
        }
      }
    }
    return { out, w };
  };
  const [Y, Cb, Cr] = [plane(0), plane(1), plane(2)];
  const data = new Uint8Array(d.width * d.height * 4);
  const clamp = (v: number) => Math.min(255, Math.max(0, Math.round(v)));
  for (let y = 0; y < d.height; y++) {
    for (let x = 0; x < d.width; x++) {
      const yy = Y.out[y * Y.w + x]!;
      const cb = Cb.out[(y >> 1) * Cb.w + (x >> 1)]! - 128;
      const cr = Cr.out[(y >> 1) * Cr.w + (x >> 1)]! - 128;
      data.set([clamp(yy + 1.402 * cr), clamp(yy - 0.344136 * cb - 0.714136 * cr), clamp(yy + 1.772 * cb), 255], (y * d.width + x) * 4);
    }
  }
  return { width: d.width, height: d.height, data };
}
