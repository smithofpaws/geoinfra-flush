// O filtro do Enable deblocking como o original o aplica: nos planos Y, Cb e Cr (croma já dobrado) em toda fronteira de 8 px e nas bordas
// da imagem, primeiro ao longo das linhas e depois das colunas, e a volta a RGB sem o meio do arredondamento. Parte dos coeficientes do
// JPEG (o decodificador do Chromium só devolve RGB já arredondado). Os laços são diretos, sem objeto por bloco ou pixel: um bitmap de
// 4000 x 3000 passa por aqui inteiro. Código puro.
import { photoShownPixels } from './bitmapCompression';
import { jpegCoefficients, ZIGZAG, type JpegCoefficients, type JpegComponentCoefficients } from './jpeg';
import { photoQuantTables } from './photoJpeg';
import type { RgbaImage } from './png';

/** O limite do modo de dois pixels: luma = (soma >> 6) >> 2; croma = ((soma do croma + média da luma) >> 6) >> 2. A ordem das 64 posições não importa. */
export function deblockLimits(luma: ArrayLike<number>, chroma: ArrayLike<number>): { readonly luma: number; readonly chroma: number } {
  let sumLuma = 0;
  let sumChroma = 0;
  for (let i = 0; i < 64; i++) {
    sumLuma += luma[i]!;
    sumChroma += chroma[i]!;
  }
  const mean = sumLuma >> 6;
  return { luma: mean >> 2, chroma: ((sumChroma + mean) >> 6) >> 2 };
}

/** Amostras repetidas de cada lado da linha copiada: as fronteiras das pontas leem até 7 além delas. */
const PAD = 8;
/** Colunas copiadas de cada vez na passada vertical (andar coluna a coluna no plano perde o cache). */
const GROUP = 16;

/**
 * Uma linha de `n` amostras (`n` múltiplo de 8): `src[at]` é a amostra 0, com PAD repetidas de cada lado; o resultado vai a `out[to + i * step]`, que
 * já tem os valores de antes. Seis ou mais diferenças zero em sete: média de 7 pontos nas 8; senão só as duas da fronteira andam uma para a outra.
 */
function filterLine(src: Uint8Array, at: number, n: number, limit: number, out: Uint8Array, to: number, step: number): void {
  for (let b = 0; b <= n; b += 8) {
    const p = at + b;
    let equal = 0;
    for (let i = p - 4; i < p + 3; i++) if (src[i] === src[i + 1]) equal++;
    if (equal >= 6) {
      const from = b === 0 ? 0 : -4;
      const until = b === n ? 0 : 4;
      for (let k = from; k < until; k++) {
        const j = p + k;
        const sum = src[j - 3]! + src[j - 2]! + src[j - 1]! + 2 * src[j]! + src[j + 1]! + src[j + 2]! + src[j + 3]!;
        out[to + (b + k) * step] = (sum + 4) >> 3;
      }
    } else {
      const left = src[p - 1]!;
      const right = src[p]!;
      const e = (src[p - 2]! - 3 * left + 3 * right - src[p + 1]! + 4) >> 3;
      const size = e < 0 ? -e : e;
      const kept = size <= limit ? size : size < 2 * limit ? 2 * limit - size : 0;
      if (kept === 0) continue;
      const d = e < 0 ? -kept : kept;
      if (b > 0) {
        const v = left + d;
        out[to + (b - 1) * step] = v < 0 ? 0 : v > 255 ? 255 : v;
      }
      if (b < n) {
        const v = right - d;
        out[to + b * step] = v < 0 ? 0 : v > 255 ? 255 : v;
      }
    }
  }
}

/** As duas passadas no próprio plano; cada uma lê de uma cópia do que havia antes dela. */
function filterPlane(data: Uint8Array, w: number, h: number, limit: number): void {
  const row = new Uint8Array(w + 2 * PAD);
  for (let y = 0; y < h; y++) {
    const at = y * w;
    for (let x = 0; x < w; x++) row[PAD + x] = data[at + x]!;
    row.fill(row[PAD]!, 0, PAD);
    row.fill(row[PAD + w - 1]!, PAD + w);
    filterLine(row, PAD, w, limit, data, at, 1);
  }
  const stride = h + 2 * PAD;
  const lines = new Uint8Array(GROUP * stride);
  for (let x0 = 0; x0 < w; x0 += GROUP) {
    const count = Math.min(GROUP, w - x0);
    for (let y = 0; y < h; y++) {
      const at = y * w + x0;
      for (let k = 0; k < count; k++) lines[k * stride + PAD + y] = data[at + k]!;
    }
    for (let k = 0; k < count; k++) {
      const first = k * stride + PAD;
      lines.fill(lines[first]!, first - PAD, first);
      lines.fill(lines[first + h - 1]!, first + h, first + h + PAD);
      filterLine(lines, first, h, limit, data, x0 + k, w);
    }
  }
}

/** O filtro num plano de `w` x `h`, múltiplos de 8: todas as linhas e, sobre o resultado, todas as colunas. Devolve outro array. */
export function deblockPlane(data: Uint8Array, w: number, h: number, limit: number): Uint8Array {
  const out = data.slice(0, w * h);
  filterPlane(out, w, h, limit);
  return out;
}

/**
 * A IDCT inteira "islow" (13 bits de constante, 2 de passagem) dos blocos `bw` x `bh` do componente, já multiplicados pela tabela, num
 * plano de `stride` amostras por linha.
 */
function idctPlane(c: JpegComponentCoefficients, bw: number, bh: number, out: Uint8Array, stride: number): void {
  const { coef, table } = c;
  const q = new Int32Array(64);
  const w = new Int32Array(64);
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      const block = (by * c.bw + bx) * 64;
      for (let k = 0; k < 64; k++) q[ZIGZAG[k]!] = coef[block + k]! * table[k]!;
      // Colunas (i = linha do bloco).
      for (let x = 0; x < 8; x++) {
        const c1 = q[8 + x]!, c2 = q[16 + x]!, c3 = q[24 + x]!, c4 = q[32 + x]!, c5 = q[40 + x]!, c6 = q[48 + x]!, c7 = q[56 + x]!;
        if ((c1 | c2 | c3 | c4 | c5 | c6 | c7) === 0) {
          const dc = q[x]! << 2;
          for (let i = x; i < 64; i += 8) w[i] = dc;
          continue;
        }
        const z1 = (c2 + c6) * 4433;
        const t2 = z1 - c6 * 15137, t3 = z1 + c2 * 6270;
        const t0 = (q[x]! + c4) * 8192, t1 = (q[x]! - c4) * 8192;
        const a = t0 + t3 + 1024, d = t0 - t3 + 1024, b = t1 + t2 + 1024, e = t1 - t2 + 1024;
        const y5 = (c7 + c3 + c5 + c1) * 9633;
        const y1 = (c7 + c1) * -7373, y2 = (c5 + c3) * -20995;
        const y3 = (c7 + c3) * -16069 + y5, y4 = (c5 + c1) * -3196 + y5;
        const o0 = c7 * 2446 + y1 + y3, o1 = c5 * 16819 + y2 + y4, o2 = c3 * 25172 + y2 + y3, o3 = c1 * 12299 + y1 + y4;
        w[x] = (a + o3) >> 11; w[56 + x] = (a - o3) >> 11;
        w[8 + x] = (b + o2) >> 11; w[48 + x] = (b - o2) >> 11;
        w[16 + x] = (e + o1) >> 11; w[40 + x] = (e - o1) >> 11;
        w[24 + x] = (d + o0) >> 11; w[32 + x] = (d - o0) >> 11;
      }
      // Linhas.
      const at = by * 8 * stride + bx * 8;
      for (let y = 0; y < 8; y++) {
        const r = y * 8;
        const c0 = w[r]!, c1 = w[r + 1]!, c2 = w[r + 2]!, c3 = w[r + 3]!, c4 = w[r + 4]!, c5 = w[r + 5]!, c6 = w[r + 6]!, c7 = w[r + 7]!;
        const z1 = (c2 + c6) * 4433;
        const t2 = z1 - c6 * 15137, t3 = z1 + c2 * 6270;
        const t0 = (c0 + c4) * 8192, t1 = (c0 - c4) * 8192;
        // O meio do arredondamento e o nível de 128 de uma vez.
        const half = (1 << 17) + (128 << 18);
        const a = t0 + t3 + half, d = t0 - t3 + half, b = t1 + t2 + half, e = t1 - t2 + half;
        const y5 = (c7 + c3 + c5 + c1) * 9633;
        const y1 = (c7 + c1) * -7373, y2 = (c5 + c3) * -20995;
        const y3 = (c7 + c3) * -16069 + y5, y4 = (c5 + c1) * -3196 + y5;
        const o0 = c7 * 2446 + y1 + y3, o1 = c5 * 16819 + y2 + y4, o2 = c3 * 25172 + y2 + y3, o3 = c1 * 12299 + y1 + y4;
        const line = at + y * stride;
        let v = (a + o3) >> 18; out[line] = v < 0 ? 0 : v > 255 ? 255 : v;
        v = (b + o2) >> 18; out[line + 1] = v < 0 ? 0 : v > 255 ? 255 : v;
        v = (e + o1) >> 18; out[line + 2] = v < 0 ? 0 : v > 255 ? 255 : v;
        v = (d + o0) >> 18; out[line + 3] = v < 0 ? 0 : v > 255 ? 255 : v;
        v = (d - o0) >> 18; out[line + 4] = v < 0 ? 0 : v > 255 ? 255 : v;
        v = (e - o1) >> 18; out[line + 5] = v < 0 ? 0 : v > 255 ? 255 : v;
        v = (b - o2) >> 18; out[line + 6] = v < 0 ? 0 : v > 255 ? 255 : v;
        v = (a - o3) >> 18; out[line + 7] = v < 0 ? 0 : v > 255 ? 255 : v;
      }
    }
  }
}

/**
 * O croma dobrado para `width` x `height` num plano de `stride` por linha: triângulo 3:1 (a linha mais perta com peso 3, depois a coluna;
 * arredondamento 8 e 7 alternado), ou repetição 2 x 2 quando o plano de croma tem até 2 de largura.
 */
function upsample(src: Uint8Array, srcStride: number, width: number, height: number, out: Uint8Array, stride: number): void {
  const cw = Math.ceil(width / 2);
  const ch = Math.ceil(height / 2);
  if (cw <= 2) {
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) out[y * stride + x] = src[(y >> 1) * srcStride + (x >> 1)]!;
    return;
  }
  const sum = new Int32Array(cw);
  for (let y = 0; y < height; y++) {
    const r0 = y >> 1;
    const near = y & 1 ? r0 + 1 : r0 - 1;
    const r1 = near < 0 ? 0 : near >= ch ? ch - 1 : near;
    for (let c = 0; c < cw; c++) sum[c] = src[r0 * srcStride + c]! * 3 + src[r1 * srcStride + c]!;
    const at = y * stride;
    for (let x = 0; x < width; x++) {
      const c = x >> 1;
      const other = x & 1 ? (c + 1 < cw ? c + 1 : c) : c > 0 ? c - 1 : c;
      out[at + x] = (sum[c]! * 3 + sum[other]! + (x & 1 ? 7 : 8)) >> 4;
    }
  }
}

/** Fora da imagem vale a amostra da borda repetida, até o múltiplo de 8 do plano. */
function repeatEdges(plane: Uint8Array, width: number, height: number, pw: number, ph: number): void {
  if (width < pw) for (let y = 0; y < height; y++) plane.fill(plane[y * pw + width - 1]!, y * pw + width, (y + 1) * pw);
  for (let y = height; y < ph; y++) plane.copyWithin(y * pw, (height - 1) * pw, height * pw);
}

/** Coeficientes → IDCT → croma dobrado → borda repetida até o múltiplo de 8 → filtro → RGB, alfa 255. */
export function deblockedRgba(jpeg: JpegCoefficients): RgbaImage {
  const { width, height } = jpeg;
  const [y, cb, cr] = jpeg.components as readonly [JpegComponentCoefficients, JpegComponentCoefficients, JpegComponentCoefficients];
  const pw = Math.ceil(width / 8) * 8;
  const ph = Math.ceil(height / 8) * 8;
  const limit = deblockLimits(y.table, cb.table);
  // A luma sai direto no plano do filtro: os blocos reais dela são o próprio múltiplo de 8.
  const luma = new Uint8Array(pw * ph);
  idctPlane(y, pw / 8, ph / 8, luma, pw);
  repeatEdges(luma, width, height, pw, ph);
  filterPlane(luma, pw, ph, limit.luma);
  const cbw = Math.ceil(Math.ceil(width / 2) / 8);
  const cbh = Math.ceil(Math.ceil(height / 2) / 8);
  const half = new Uint8Array(cbw * cbh * 64);
  const chroma = (c: JpegComponentCoefficients): Uint8Array => {
    idctPlane(c, cbw, cbh, half, cbw * 8);
    const out = new Uint8Array(pw * ph);
    upsample(half, cbw * 8, width, height, out, pw);
    repeatEdges(out, width, height, pw, ph);
    filterPlane(out, pw, ph, limit.chroma);
    return out;
  };
  const blue = chroma(cb);
  const red = chroma(cr);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let row = 0; row < height; row++) {
    let at = row * width * 4;
    for (let i = row * pw, end = i + width; i < end; i++, at += 4) {
      const l = luma[i]!;
      const b = blue[i]! - 128;
      const r = red[i]! - 128;
      data[at] = l + ((91881 * r) >> 16);
      data[at + 1] = l - ((22554 * b + 46802 * r) >> 16);
      data[at + 2] = l + ((116130 * b) >> 16);
      data[at + 3] = 255;
    }
  }
  return { width, height, data: new Uint8Array(data.buffer) };
}

/** O bitmap como o palco o mostra com o filtro: `source` são os pixels de que o codificador parte (cor pré-multiplicada e alfa); devolve a cor já dividida pelo alfa. */
export function filteredPhotoPixels(source: RgbaImage, quality: number): RgbaImage {
  return photoShownPixels(deblockedRgba(jpegCoefficients(source, photoQuantTables(quality))), source);
}
