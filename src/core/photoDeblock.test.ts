// O filtro do Enable deblocking: os dois modos, a ordem, as bordas e os tamanhos fora do bloco.
import { describe, expect, it } from 'vitest';
import { jpegCoefficients } from './jpeg';
import { deblockedRgba, deblockPlane, filteredPhotoPixels } from './photoDeblock';
import { encodePhotoJpeg, photoQuantTables } from './photoJpeg';
import type { RgbaImage } from './png';

/** Oito linhas iguais: a passada das colunas não muda nada e sobra o que a das linhas faz. */
const rows = (line: readonly number[]): Uint8Array => Uint8Array.from(Array.from({ length: 8 }, () => line).flat());
const filtered = (line: readonly number[], limit: number): number[] => [...deblockPlane(rows(line), line.length, 8, limit).subarray(0, line.length)];
const fill = (n: number, v: number): number[] => new Array<number>(n).fill(v);
const transpose = (d: Uint8Array, w: number, h: number): Uint8Array => Uint8Array.from({ length: w * h }, (_, i) => d[(i % h) * w + Math.floor(i / h)]!);

const image = (width: number, height: number): RgbaImage => {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([(i * 37) & 255, (i * 11) & 255, ((i % width) * 29) & 255, 255], i * 4);
  return { width, height, data };
};

describe('o filtro do deblocking num plano', () => {
  it('degrau entre dois trechos lisos vira a rampa de 8 px, sem limite de tamanho', () => {
    expect(filtered([...fill(8, 103), ...fill(8, 119)], 0).slice(3, 13)).toEqual([103, 103, 105, 107, 109, 113, 115, 117, 119, 119]);
    // De 20 a 220 (degrau de 200) a rampa continua: a média de 7 pontos, com o do meio em dobro.
    expect(filtered([...fill(8, 20), ...fill(8, 220)], 0).slice(4, 12)).toEqual([20, 45, 70, 95, 145, 170, 195, 220]);
  });

  it('com desenho perto da fronteira só os dois pixels andam: inteiro até o limite, zero no dobro dele', () => {
    const line = [50, 50, 50, 50, 52, 50, 52, 50, 90, 92, 90, 92, 90, 90, 90, 90];
    // a = 52 e b = 50 antes da fronteira, c = 90 e d = 92 depois: e = (a - 3b + 3c - d + 4) >> 3.
    const around = (limit: number): number[] => filtered(line, limit).slice(6, 10);
    expect((line[6]! - 3 * line[7]! + 3 * line[8]! - line[9]! + 4) >> 3).toBe(10);
    expect(around(20)).toEqual([52, 60, 80, 92]);
    expect(around(10)).toEqual([52, 60, 80, 92]);
    expect(around(7)).toEqual([52, 54, 86, 92]);
    expect(around(5)).toEqual([52, 50, 90, 92]);
  });

  it('seis das sete diferenças iguais a zero já é liso; cinco não', () => {
    expect(filtered([...fill(8, 100), ...fill(8, 108)], 20).slice(4, 12)).toEqual([100, 101, 102, 103, 105, 106, 107, 108]);
    const five = [...fill(8, 100), ...fill(8, 108)];
    five[4] = 101;
    expect(filtered(five, 20).slice(4, 12)).toEqual([101, 100, 100, 102, 106, 108, 108, 108]);
  });

  it('primeiro as linhas, depois as colunas, e cada passada lê só o que havia antes dela', () => {
    const w = 24;
    const h = 16;
    const plane = Uint8Array.from({ length: w * h }, (_, i) => (((i % w) >> 3) * 70 + (Math.floor(i / w) >> 3) * 90 + ((i * 7) % 5 === 0 ? 6 : 0)) & 255);
    const byRows = (d: Uint8Array, dw: number, dh: number): Uint8Array => {
      const out = new Uint8Array(dw * dh);
      for (let y = 0; y < dh; y++) out.set(deblockPlane(rows([...d.subarray(y * dw, y * dw + dw)]), dw, 8, 9).subarray(0, dw), y * dw);
      return out;
    };
    const byColumns = (d: Uint8Array, dw: number, dh: number): Uint8Array => transpose(byRows(transpose(d, dw, dh), dh, dw), dh, dw);
    const got = deblockPlane(plane, w, h, 9);
    expect([...got]).toEqual([...byColumns(byRows(plane, w, h), w, h)]);
    expect([...got]).not.toEqual([...byRows(byColumns(plane, w, h), w, h)]);
  });

  it('as quatro bordas também são fronteiras', () => {
    const line = [10, 10, 10, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 10, 10, 10];
    const out = filtered(line, 0);
    expect(out[0]).toBe(15);
    expect(out[15]).toBe(15);
    const columns = transpose(rows(line), 16, 8);
    const down = deblockPlane(columns, 8, 16, 0);
    expect(down[0]).toBe(15);
    expect(down[15 * 8]).toBe(15);
  });
});

describe('o bitmap filtrado', () => {
  it('tamanhos fora do múltiplo de 8 e de 16, 1 x N e menor que um bloco saem do tamanho da imagem', () => {
    for (const [w, h] of [[1, 1], [1, 37], [37, 1], [4, 4], [7, 20], [35, 21], [17, 9]] as const) {
      const out = filteredPhotoPixels(image(w, h), 30);
      expect([out.width, out.height, out.data.length]).toEqual([w, h, w * h * 4]);
    }
  });

  it('não muda o que recebe', () => {
    const source = image(24, 24);
    const before = source.data.slice();
    const coef = jpegCoefficients(source, photoQuantTables(20));
    const copy = coef.components.map((c) => c.coef.slice());
    deblockedRgba(coef);
    filteredPhotoPixels(source, 20);
    const plane = rows([...fill(8, 1), ...fill(8, 200)]);
    const planeBefore = plane.slice();
    deblockPlane(plane, 16, 8, 3);
    expect(source.data).toEqual(before);
    expect(coef.components.map((c) => c.coef)).toEqual(copy);
    expect(plane).toEqual(planeBefore);
  });

  it('4000 x 3000: o filtro leva no máximo o tempo do codificador na mesma corrida', () => {
    const source = image(4000, 3000);
    const coef = jpegCoefficients(source, photoQuantTables(50));
    const time = (work: () => void): number => {
      const start = performance.now();
      work();
      return performance.now() - start;
    };
    let filter = Infinity;
    let encoder = Infinity;
    for (let i = 0; i < 2; i++) {
      filter = Math.min(filter, time(() => void deblockedRgba(coef)));
      encoder = Math.min(encoder, time(() => void encodePhotoJpeg(source, 50, true)));
    }
    const whole = time(() => void filteredPhotoPixels(source, 50));
    console.log(`4000 x 3000: filtro ${filter.toFixed(0)} ms, codificador ${encoder.toFixed(0)} ms, caminho inteiro do bitmap filtrado ${whole.toFixed(0)} ms`);
    expect(filter).toBeLessThanOrEqual(encoder);
  }, 120_000);
});
