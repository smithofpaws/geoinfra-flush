import { describe, expect, it } from 'vitest';
import { GIF_TRAILER, gifHeader, gifImage, readGif, type GifImage } from './gif';
import { gifFrameMeans, gifStructureDifferences, gifTimelineFrames, meanOverBackground, overBackground } from './gifCompare';
import type { RgbaImage } from './png';

const concat = (parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
// Tabela de 4 cores: vermelho, verde, azul, preto.
const PAL = Uint8Array.from([255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0]);
const frame = (w: number, h: number, fill: number, extra: Partial<GifImage> = {}): GifImage => ({
  left: 0, top: 0, width: w, height: h, indices: new Uint8Array(w * h).fill(fill), delay: 4, disposal: 1, transparentIndex: null, interlace: false, ...extra,
});
const gif = (frames: GifImage[], opts: { loop?: number | null; bg?: number; w?: number; h?: number } = {}) =>
  readGif(concat([gifHeader({ width: opts.w ?? 4, height: opts.h ?? 4, palette: PAL, backgroundIndex: opts.bg ?? 0, loop: opts.loop === undefined ? 0 : opts.loop }), ...frames.map((f) => gifImage(f, 4)), GIF_TRAILER]));
const px = (r: number, g: number, b: number, a: number): RgbaImage => ({ width: 1, height: 1, data: Uint8Array.from([r, g, b, a]) });

describe('gifCompare', () => {
  it('gifTimelineFrames pelos atrasos e com atraso 0', () => {
    // 24 fps: 4 cs por quadro; 8 cs = 2 quadros.
    const g = gif([frame(4, 4, 0, { delay: 8 }), frame(4, 4, 1, { delay: 4 }), frame(4, 4, 2, { delay: 12 })]);
    expect(gifTimelineFrames(g, 6, 24)).toEqual([0, 0, 1, 2, 2, 2]);
    // Faltando quadros: o último.
    expect(gifTimelineFrames(g, 8, 24)).toEqual([0, 0, 1, 2, 2, 2, 2, 2]);
    // 120 fps: atraso por quadro 0 vale um quadro do GIF por quadro da linha do tempo.
    const z = gif([frame(4, 4, 0, { delay: 0 }), frame(4, 4, 1, { delay: 0 })]);
    expect(gifTimelineFrames(z, 2, 120)).toEqual([0, 1]);
  });

  it('gifStructureDifferences aponta cada campo e ignora a versão', () => {
    const a = gif([frame(4, 4, 0), frame(2, 2, 1, { left: 1, top: 1 })]);
    expect(gifStructureDifferences(a, a)).toEqual([]);
    const b = gif([frame(4, 4, 0, { delay: 5 }), frame(2, 2, 1, { left: 2, top: 1, transparentIndex: 3 })], { loop: 2, bg: 1 });
    const d = gifStructureDifferences(a, b).join('\n');
    expect(d).toContain('repetições');
    expect(d).toContain('índice de fundo');
    expect(d).toContain('quadro 1 atraso');
    expect(d).toContain('quadro 2 caixa');
    expect(d).toContain('quadro 2 índice transparente');
    // Tolerância na caixa e chaves desligadas.
    const near = gif([frame(4, 4, 0), frame(2, 2, 1, { left: 2, top: 1 })]);
    expect(gifStructureDifferences(a, near, { boxTolerance: 1 })).toEqual([]);
    expect(gifStructureDifferences(a, near)).not.toEqual([]);
    expect(gifStructureDifferences(a, near, { boxTolerance: null })).toEqual([]);
    expect(gifStructureDifferences(a, b, { background: false, table: false, boxTolerance: null }).join()).not.toContain('fundo');
    // Número de quadros e tela.
    expect(gifStructureDifferences(a, gif([frame(4, 4, 0)])).join()).toContain('quadros: 2 contra 1');
    expect(gifStructureDifferences(a, gif([frame(4, 4, 0), frame(2, 2, 1, { left: 1, top: 1 })], { w: 8 })).join()).toContain('largura');
  });

  it('overBackground e meanOverBackground', () => {
    expect([...overBackground(px(255, 0, 0, 255), '#00ff00').data]).toEqual([255, 0, 0, 255]);
    expect([...overBackground(px(255, 0, 0, 0), '#00ff00').data]).toEqual([0, 255, 0, 255]);
    expect([...overBackground(px(200, 100, 0, 128), '#000000').data]).toEqual([Math.round(200 * (128 / 255)), Math.round(100 * (128 / 255)), 0, 255]);
    // Vermelho puro contra transparente sobre branco: |255-255| + |0-255| + |0-255| = 510 / 3 = 170.
    expect(meanOverBackground(px(255, 0, 0, 255), px(0, 0, 0, 0), '#ffffff')).toBe(170);
    expect(meanOverBackground(px(1, 2, 3, 255), px(1, 2, 3, 255), '#ffffff')).toBe(0);
    expect(() => meanOverBackground(px(0, 0, 0, 0), { width: 2, height: 1, data: new Uint8Array(8) }, '#fff')).toThrow();
  });

  it('gifFrameMeans: a média de cada quadro da linha do tempo', () => {
    const a = gif([frame(4, 4, 0, { delay: 8 }), frame(4, 4, 1)]);
    expect(gifFrameMeans(a, a, 3, 24, '#ffffff')).toEqual([0, 0, 0]);
    const b = gif([frame(4, 4, 0, { delay: 4 }), frame(4, 4, 1, { delay: 8 })]);
    const m = gifFrameMeans(a, b, 3, 24, '#ffffff');
    expect(m[0]).toBe(0);
    expect(m[1]).toBeGreaterThan(0);
    expect(m[2]).toBe(0);
  });
});
