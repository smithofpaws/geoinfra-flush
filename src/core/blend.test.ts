import { describe, expect, it } from 'vitest';
import { BLEND_MODE_LIST, blendChannel, blendLabel, compositeImage, opaqueSilhouette, type BlendMode } from './blend';
import type { GroupElement } from './document';
import type { RgbaImage } from './png';
import { ovalShape, rectangleShape } from './shape';

const px = (r: number, g: number, b: number, a = 255): RgbaImage => ({ width: 1, height: 1, data: Uint8Array.of(r, g, b, a) });

describe('blendChannel de cada modo nas pontas e no meio', () => {
  const cases: [BlendMode, number, number, number][] = [
    ['normal', 200, 50, 200], ['layer', 200, 50, 200], ['darken', 200, 50, 50], ['multiply', 255, 100, 100], ['multiply', 128, 128, 64.25],
    ['lighten', 200, 50, 200], ['screen', 0, 100, 100], ['screen', 255, 100, 255], ['overlay', 128, 64, 64.25], ['overlay', 100, 200, 255 - (2 * 155 * 55) / 255],
    ['hardlight', 64, 128, 64.25], ['add', 200, 100, 255], ['subtract', 30, 100, 70], ['subtract', 200, 100, 0], ['difference', 30, 100, 70], ['invert', 30, 100, 155],
  ];
  it.each(cases)('%s s=%d d=%d', (mode, s, d, out) => expect(blendChannel(mode, s, d)).toBeCloseTo(out, 1));

  it('a lista do original tem os separadores e os 14 modos', () => {
    expect(BLEND_MODE_LIST.filter((i) => i === 'separator')).toHaveLength(5);
    expect(BLEND_MODE_LIST.flatMap((i) => (i === 'separator' ? [] : [i.mode]))).toHaveLength(14);
    expect(blendLabel('hardlight')).toBe('Hard Light');
  });
});

describe('compositeImage: opacidade, fundo transparente, Alpha com cobertura, Erase, sem mutar', () => {
  it('Multiply sobre um fundo opaco; Normal opaco substitui; a entrada não muda', () => {
    const dst = px(200, 100, 50);
    const before = Array.from(dst.data);
    expect(Array.from(compositeImage(dst, px(128, 128, 128), 0, 0, 'multiply').data)).toEqual([100, 50, 25, 255]);
    expect(Array.from(compositeImage(dst, px(10, 20, 30), 0, 0, 'normal').data)).toEqual([10, 20, 30, 255]);
    expect(Array.from(dst.data)).toEqual(before);
  });

  it('sobre fundo transparente o modo não mistura: sai a cor de cima', () => {
    expect(Array.from(compositeImage(px(0, 0, 0, 0), px(200, 100, 50), 0, 0, 'multiply').data)).toEqual([200, 100, 50, 255]);
  });

  it('o alfa de cima mistura (Invert a 50% sobre 255: ~127) e a opacidade do onion multiplica', () => {
    const out = compositeImage(px(255, 255, 255), px(0, 0, 0, 128), 0, 0, 'invert').data;
    expect(Math.abs(out[0]! - 127)).toBeLessThanOrEqual(1);
    const half = compositeImage(px(0, 0, 0), px(255, 255, 255), 0, 0, 'normal', 0.5).data;
    expect(Math.abs(half[0]! - 128)).toBeLessThanOrEqual(1);
  });

  it('Erase tira o alfa; Alpha multiplica só onde a cobertura cobre', () => {
    expect(compositeImage(px(10, 20, 30), px(0, 0, 0, 255), 0, 0, 'erase').data[3]).toBe(0);
    expect(compositeImage(px(10, 20, 30), px(0, 0, 0, 128), 0, 0, 'erase').data[3]).toBe(127);
    expect(compositeImage(px(10, 20, 30), px(0, 0, 0, 128), 0, 0, 'alpha', 1, px(0, 0, 0, 255)).data[3]).toBe(128);
    // fora da cobertura o conteúdo fica
    expect(compositeImage(px(10, 20, 30), px(0, 0, 0, 128), 0, 0, 'alpha', 1, px(0, 0, 0, 0)).data[3]).toBe(255);
    expect(Array.from(compositeImage(px(10, 20, 30), px(0, 0, 0, 128), 0, 0, 'alpha', 1, px(0, 0, 0, 255)).data.slice(0, 3))).toEqual([10, 20, 30]);
  });

  it('o canto (x, y) desloca e o que sai de dst é cortado', () => {
    const dst: RgbaImage = { width: 2, height: 1, data: Uint8Array.of(0, 0, 0, 255, 0, 0, 0, 255) };
    const out = compositeImage(dst, px(255, 255, 255), 1, 0, 'normal');
    expect(Array.from(out.data)).toEqual([0, 0, 0, 255, 255, 255, 255, 255]);
    expect(Array.from(compositeImage(dst, px(255, 255, 255), 5, 0, 'normal').data)).toEqual(Array.from(dst.data));
  });
});

describe('opaqueSilhouette', () => {
  it('põe toda cor opaca, sem filtros, Blending nem efeito, recursivo e com cache', () => {
    const inner: GroupElement = { kind: 'group', shape: rectangleShape({ left: 0, top: 0, right: 5, bottom: 5 }, { color: '#ff000040' }, { color: '#00ff0080', thickness: 1 }), elements: [] };
    const e: GroupElement = {
      kind: 'group',
      shape: ovalShape({ left: 0, top: 0, right: 10, bottom: 10 }, { color: '#0000ff20' }, null),
      elements: [inner],
      instance: { symbolId: 's', type: 'movieClip', blendMode: 'multiply', post: { fade: true } },
    };
    const sil = opaqueSilhouette(e);
    expect(sil.shape.edges.every((x) => [x.left, x.right].every((p) => !p || p.color.length === 7))).toBe(true);
    expect(sil.elements[0]!.shape.edges.some((x) => x.stroke?.color === '#00ff00')).toBe(true);
    expect(sil.instance).toEqual({ symbolId: 's', type: 'movieClip' });
    expect(opaqueSilhouette(e)).toBe(sil);
    expect(e.shape.edges.some((x) => x.left?.color === '#0000ff20' || x.right?.color === '#0000ff20')).toBe(true);
  });
});
