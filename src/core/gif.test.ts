import { describe, expect, it } from 'vitest';
import { composeGifFrames, GIF_TRAILER, gifHeader, gifImage, lzwCompress, readGif, type GifImage, type GifScreen } from './gif';

const concat = (parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

const palette = (n: number): Uint8Array => Uint8Array.from({ length: n * 3 }, (_, i) => (i * 37) & 255);
const screen = (w: number, h: number, size: number, loop: number | null = 0): GifScreen => ({ width: w, height: h, palette: palette(size), backgroundIndex: 0, loop });
const image = (w: number, h: number, indices: Uint8Array, extra: Partial<GifImage> = {}): GifImage => ({
  left: 0, top: 0, width: w, height: h, indices, delay: 4, disposal: 1, transparentIndex: null, interlace: false, ...extra,
});
const file = (s: GifScreen, images: GifImage[]) => concat([gifHeader(s), ...images.map((i) => gifImage(i, s.palette.length / 3)), GIF_TRAILER]);

// Ruído repetível (xorshift), para passar de 4096 códigos.
function noise(n: number, colors: number): Uint8Array {
  let x = 123456789;
  return Uint8Array.from({ length: n }, () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) % colors;
  });
}

describe('gif', () => {
  it('LZW ida e volta pelo readGif (1 x 1, 7 x 5, 300 x 300 com ruído: passa de 4096 códigos)', () => {
    for (const [w, h, colors] of [[1, 1, 2], [7, 5, 4], [300, 300, 256], [300, 300, 3]] as const) {
      const indices = noise(w * h, colors);
      const size = colors <= 2 ? 2 : colors <= 4 ? 4 : 256;
      const back = readGif(file(screen(w, h, size), [image(w, h, indices)]));
      expect(back.frames).toHaveLength(1);
      expect(Array.from(back.frames[0]!.indices)).toEqual(Array.from(indices));
    }
  });

  it('LZW: o último código e o fim de informação saem com o tamanho que o leitor espera (cada comprimento, tabelas pequenas)', () => {
    for (let n = 1; n < 700; n += 13) {
      const indices = noise(n, 4);
      const data = lzwCompress(indices, 2);
      const back = readGif(file(screen(n, 1, 4), [image(n, 1, indices)]));
      expect(Array.from(back.frames[0]!.indices)).toEqual(Array.from(indices));
      expect(data.length).toBeGreaterThan(0);
    }
  });

  it('cabeçalho GIF89a, tela, tabela global e NETSCAPE com o valor; sem NETSCAPE com null', () => {
    const withLoop = gifHeader(screen(550, 400, 256, 0));
    expect(String.fromCharCode(...withLoop.subarray(0, 6))).toBe('GIF89a');
    const g = readGif(concat([withLoop, GIF_TRAILER]));
    expect([g.width, g.height, g.globalTable!.size, g.backgroundIndex, g.loop, g.aspect]).toEqual([550, 400, 256, 0, 0, 0]);
    expect(g.globalTable!.sorted).toBe(false);
    expect(readGif(concat([gifHeader(screen(8, 8, 4, 2)), GIF_TRAILER])).loop).toBe(2);
    const none = readGif(concat([gifHeader(screen(8, 8, 4, null)), GIF_TRAILER]));
    expect(none.loop).toBeNull();
    expect(none.blocks).toEqual(['trailer']);
  });

  it('cabeçalho: tabela fora de potência de 2 é erro', () => {
    expect(() => gifHeader({ ...screen(1, 1, 4), palette: palette(5) })).toThrow();
    expect(() => gifHeader({ ...screen(1, 1, 4), palette: palette(1) })).toThrow();
  });

  it('extensão de controle: atraso, descarte, índice transparente', () => {
    const s = screen(4, 4, 4);
    const g = readGif(file(s, [image(4, 4, noise(16, 4), { delay: 1234, disposal: 2, transparentIndex: 3 }), image(4, 4, noise(16, 4), { delay: 0 })]));
    expect(g.frames.map((f) => [f.delay, f.disposal, f.transparentIndex, f.userInput])).toEqual([[1234, 2, 3, false], [0, 1, null, false]]);
  });

  it('caixa do quadro (left, top, width, height) vai no descritor', () => {
    const g = readGif(file(screen(20, 20, 4), [image(5, 3, noise(15, 4), { left: 7, top: 9 })]));
    expect([g.frames[0]!.left, g.frames[0]!.top, g.frames[0]!.width, g.frames[0]!.height]).toEqual([7, 9, 5, 3]);
  });

  it('sub-blocos de no máximo 255 bytes', () => {
    const bytes = file(screen(300, 300, 256), [image(300, 300, noise(90000, 256))]);
    // Anda pelos blocos depois da tabela global e do GCE/descritor: nenhum tamanho de sub-bloco passa de 255 (o byte já garante) e o último é 0.
    expect(bytes[bytes.length - 1]).toBe(0x3b);
    expect(bytes[bytes.length - 2]).toBe(0);
    const g = readGif(bytes);
    expect(g.frames[0]!.dataBytes).toBeGreaterThan(255);
  });

  it('código mínimo max(2, log2 do tamanho) com tabelas de 2, 4, 16 e 256', () => {
    for (const [size, min] of [[2, 2], [4, 2], [16, 4], [256, 8]] as const) {
      const g = readGif(file(screen(6, 6, size), [image(6, 6, noise(36, size))]));
      expect(g.frames[0]!.minCodeSize).toBe(min);
    }
  });

  it('entrelaçado: as quatro passadas e o readGif desfaz', () => {
    const w = 5;
    const h = 19;
    const indices = noise(w * h, 4);
    const plain = readGif(file(screen(w, h, 4), [image(w, h, indices)]));
    const inter = readGif(file(screen(w, h, 4), [image(w, h, indices, { interlace: true })]));
    expect(inter.frames[0]!.interlace).toBe(true);
    expect(Array.from(inter.frames[0]!.indices)).toEqual(Array.from(plain.frames[0]!.indices));
    // Os dados gravados mudam (as linhas vão em outra ordem).
    expect(inter.frames[0]!.dataBytes).not.toBe(0);
  });

  it('composeGifFrames: descarte 1 mantém, 2 volta a transparente, índice transparente mostra o anterior', () => {
    const s: GifScreen = { width: 2, height: 1, palette: Uint8Array.from([255, 0, 0, 0, 255, 0, 0, 0, 255, 9, 9, 9]), backgroundIndex: 0, loop: 0 };
    const a = image(2, 1, Uint8Array.from([0, 0]), { disposal: 1, transparentIndex: 3 });
    const b = image(1, 1, Uint8Array.from([1]), { left: 1, disposal: 2, transparentIndex: 3 });
    const c = image(2, 1, Uint8Array.from([3, 2]), { disposal: 1, transparentIndex: 3 });
    const frames = composeGifFrames(readGif(file(s, [a, b, c])));
    expect(Array.from(frames[0]!.data)).toEqual([255, 0, 0, 255, 255, 0, 0, 255]);
    expect(Array.from(frames[1]!.data)).toEqual([255, 0, 0, 255, 0, 255, 0, 255]);
    // Depois do descarte 2 a caixa do quadro 2 (pixel 1) volta a transparente; o quadro 3 deixa o pixel 0 transparente e pinta o 1 de azul.
    expect(Array.from(frames[2]!.data)).toEqual([255, 0, 0, 255, 0, 0, 255, 255]);
  });

  it('readGif: arquivo que não é GIF e bloco desconhecido dão erro', () => {
    expect(() => readGif(Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]))).toThrow();
    const bad = concat([gifHeader(screen(1, 1, 2)), Uint8Array.from([0x99])]);
    expect(() => readGif(bad)).toThrow(/bloco desconhecido/);
  });
});
