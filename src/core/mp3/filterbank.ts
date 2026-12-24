// A análise do MPEG Layer III (ISO/IEC 11172-3): o banco polifásico de 32 subbandas e a MDCT com os quatro tipos de bloco (longo, começo, curtos e
// fim), com a rotação de alias dos longos. A inversa do que o decodificador faz.
import { WINDOW } from './tables';

/** A janela de análise é a de síntese ÷ 32. */
const ANALYSIS = WINDOW.map((v) => v / 32);
// cos((2k+1)(i-16)pi/64) é par em volta de i = 16 e ímpar em volta de i = 48: as 64 entradas da matriz viram 32.
const MATRIX = Float64Array.from({ length: 32 * 32 }, (_, n) => Math.cos(((2 * Math.floor(n / 32) + 1) * (n % 32) * Math.PI) / 64));

/** O banco de um canal: 576 amostras novas viram 18 instantes de cada uma das 32 subbandas, em out[subbanda * 18 + instante]. */
export function polyphase(): (pcm: Float64Array, out: Float64Array) => void {
  const x = new Float64Array(512 + 576);
  const y = new Float64Array(64);
  const u = new Float64Array(32);
  return (pcm, out) => {
    x.copyWithin(0, 576);
    x.set(pcm, 512);
    for (let t = 0; t < 18; t++) {
      const top = 512 + 32 * t + 31;
      for (let i = 0; i < 64; i++) {
        let v = 0;
        for (let q = i; q < 512; q += 64) v += ANALYSIS[q]! * x[top - q]!;
        y[i] = v;
      }
      u[0] = y[16]!;
      for (let j = 1; j <= 16; j++) u[j] = y[16 + j]! + y[16 - j]!;
      for (let j = 17; j < 32; j++) u[j] = y[16 + j]! - y[80 - j]!;
      for (let k = 0; k < 32; k++) {
        const r = k * 32;
        let v = 0;
        for (let j = 0; j < 32; j++) v += MATRIX[r + j]! * u[j]!;
        // Inversão de frequência nas subbandas ímpares.
        out[k * 18 + t] = k & 1 && t & 1 ? -v : v;
      }
    }
  };
}

/** 0 longo, 1 começo, 2 três curtos, 3 fim. */
export type BlockType = 0 | 1 | 2 | 3;

const sineLong = (i: number): number => Math.sin((Math.PI / 36) * (i + 0.5));
const sineShort = (i: number): number => Math.sin((Math.PI / 12) * (i + 0.5));
const windowOf = (type: 0 | 1 | 3, i: number): number => {
  if (type === 0) return sineLong(i);
  if (type === 1) return i < 18 ? sineLong(i) : i < 24 ? 1 : i < 30 ? sineShort(i - 18) : 0;
  return i < 6 ? 0 : i < 12 ? sineShort(i - 6) : i < 18 ? 1 : sineLong(i);
};
const cosine = (n: number, i: number, k: number): number => (Math.cos((Math.PI / (2 * n)) * (2 * i + 1 + n / 2) * (2 * k + 1)) * 4) / n;
const windowed = (type: 0 | 1 | 3): Float64Array => Float64Array.from({ length: 18 * 36 }, (_, n) => cosine(36, n % 36, Math.floor(n / 36)) * windowOf(type, n % 36));
const LONG: Readonly<Record<0 | 1 | 3, Float64Array>> = { 0: windowed(0), 1: windowed(1), 3: windowed(3) };
const SHORT = Float64Array.from({ length: 6 * 12 }, (_, n) => cosine(12, n % 12, Math.floor(n / 12)) * sineShort(n % 12));
const ALIAS = [-0.6, -0.535, -0.33, -0.185, -0.095, -0.041, -0.0142, -0.0037].map((c) => [1 / Math.sqrt(1 + c * c), c / Math.sqrt(1 + c * c)] as const);

/** As 576 linhas de um grânulo a partir das subbandas do anterior e dele, das primeiras `subbands`. Nos curtos, na ordem 18 * subbanda + 3 * k + janela. */
export function mdct(prev: Float64Array, cur: Float64Array, type: BlockType, subbands: number, out: Float64Array): void {
  out.fill(0);
  const z = new Float64Array(36);
  for (let sb = 0; sb < subbands; sb++) {
    for (let i = 0; i < 18; i++) {
      z[i] = prev[sb * 18 + i]!;
      z[i + 18] = cur[sb * 18 + i]!;
    }
    if (type === 2) {
      for (let w = 0; w < 3; w++) {
        for (let k = 0; k < 6; k++) {
          let v = 0;
          for (let i = 0; i < 12; i++) v += SHORT[k * 12 + i]! * z[6 + 6 * w + i]!;
          out[18 * sb + 3 * k + w] = v;
        }
      }
    } else {
      const m = LONG[type];
      for (let k = 0; k < 18; k++) {
        const r = k * 36;
        let v = 0;
        for (let i = 0; i < 36; i++) v += m[r + i]! * z[i]!;
        out[18 * sb + k] = v;
      }
    }
  }
  if (type === 2) return;
  for (let sb = 1; sb < 32; sb++) {
    for (let i = 0; i < 8; i++) {
      const [cs, ca] = ALIAS[i]!;
      const a = out[18 * sb - 1 - i]!;
      const b = out[18 * sb + i]!;
      out[18 * sb - 1 - i] = a * cs + b * ca;
      out[18 * sb + i] = b * cs - a * ca;
    }
  }
}
