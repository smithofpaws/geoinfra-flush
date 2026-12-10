import { describe, expect, it } from 'vitest';
import { IDENTITY_TRANSFORM } from './colorEffect';
import {
  QUALITY_PASSES,
  adjustColorMatrix,
  applyFilter,
  applyFilters,
  blurPlane,
  childInsideLayer,
  fadeImage,
  filterPadding,
  isRasterInstance,
  renderRaster,
  transformImage,
} from './filterRaster';
import { defaultFilter, type AdjustColorFilter, type Filter } from './filters';
import type { GroupElement } from './document';
import type { RgbaImage } from './png';

const edge = (width: number, on: number): Float32Array => Float32Array.from({ length: width }, (_, i) => (i >= on ? 1 : 0));
const solidImage = (w: number, h: number, rgba: readonly [number, number, number, number]): RgbaImage => {
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set(rgba, i * 4);
  return { width: w, height: h, data };
};
/** Um quadrado opaco no meio de uma imagem transparente. */
function square(size: number, inner: number, rgb: readonly [number, number, number] = [200, 100, 50]): RgbaImage {
  const data = new Uint8Array(size * size * 4);
  const lo = (size - inner) / 2;
  for (let y = lo; y < lo + inner; y++) for (let x = lo; x < lo + inner; x++) data.set([...rgb, 255], (y * size + x) * 4);
  return { width: size, height: size, data };
}
const alphaAt = (img: RgbaImage, x: number, y: number): number => img.data[(y * img.width + x) * 4 + 3]!;
const f = (name: Parameters<typeof defaultFilter>[0], patch: Record<string, unknown> = {}): Filter => ({ ...defaultFilter(name), ...patch }) as Filter;

describe('blurPlane: integral contínua com deslocamento, passadas, `outside`', () => {
  it('uma borda com largura 5 dá 0,2, 0,4, 0,6, 0,8 e 1 (a caixa contínua, sem arredondar)', () => {
    const out = blurPlane(edge(20, 10), 20, 1, 5, 1, 1);
    [0.2, 0.4, 0.6, 0.8, 1].forEach((v, k) => expect(out[8 + k]).toBeCloseTo(v, 5));
    expect(out[3]).toBe(0);
    expect(out[15]).toBeCloseTo(1, 5);
  });

  it('largura menor que 1 vale 1: nada muda; o deslocamento fracionário entra na caixa', () => {
    const src = edge(10, 5);
    expect(Array.from(blurPlane(src, 10, 1, 0, 0, 1))).toEqual(Array.from(src));
    const shifted = blurPlane(src, 10, 1, 1, 1, 1, 0.5);
    expect(shifted[5]).toBeCloseTo(0.5, 5);
    expect(shifted[6]).toBeCloseTo(1, 5);
  });

  it('as passadas repetem a mesma caixa (duas passadas espalham a borda mais longe)', () => {
    const one = blurPlane(edge(40, 20), 40, 1, 10, 1, 1);
    const two = blurPlane(edge(40, 20), 40, 1, 10, 1, 2);
    expect(two[20]).toBeGreaterThan(0.5);
    expect(two[15]).toBeGreaterThan(one[15]!);
    expect(QUALITY_PASSES).toEqual({ low: 1, medium: 2, high: 3 });
  });

  it('`outside` vale fora da imagem: o alfa invertido enche a borda', () => {
    const zero = blurPlane(new Float32Array(10).fill(1), 10, 1, 4, 1, 1, 0, 0, 0);
    const ones = blurPlane(new Float32Array(10).fill(1), 10, 1, 4, 1, 1, 0, 0, 1);
    expect(zero[0]).toBeLessThan(1);
    expect(ones[0]).toBeCloseTo(1, 5);
  });

  it('vertical e horizontal são separadas e a entrada não muda', () => {
    const src = new Float32Array(25);
    src[12] = 1;
    const before = Array.from(src);
    const out = blurPlane(src, 5, 5, 3, 1, 1);
    expect(out[11]).toBeGreaterThan(0);
    expect(out[7]).toBe(0);
    expect(Array.from(src)).toEqual(before);
  });
});

describe('filterPadding: soma na ordem, escala e Distance', () => {
  it('Blur 5 Low pede cerca de 3 px de cada lado; High pede mais; a escala multiplica', () => {
    const low = filterPadding([f('blur')], 1);
    expect(low.left).toBeGreaterThanOrEqual(3);
    expect(low.left).toBeLessThan(6);
    expect(filterPadding([f('blur', { quality: 'high' })], 1).left).toBeGreaterThan(low.left);
    expect(filterPadding([f('blur')], 2).left).toBeGreaterThan(low.left);
  });

  it('dois filtros somam; desligado e Adjust Color não pedem nada; Distance empurra os lados', () => {
    const both = filterPadding([f('blur'), f('glow')], 1);
    expect(both.left).toBe(filterPadding([f('blur')], 1).left * 2);
    expect(filterPadding([f('blur', { enabled: false }), f('adjustColor')], 1)).toEqual({ left: 0, top: 0, right: 0, bottom: 0 });
    expect(filterPadding([f('dropShadow', { distance: 40, angle: 0 })], 1).right).toBeGreaterThan(filterPadding([f('dropShadow', { distance: 0 })], 1).right);
  });
});

describe('applyFilters não muta e respeita a ordem', () => {
  it('a entrada fica igual, sem filtro ligado devolve a mesma imagem, desligado não desenha', () => {
    const img = square(40, 10);
    const before = Array.from(img.data);
    expect(applyFilters(img, [f('blur', { enabled: false })], 1)).toBe(img);
    const out = applyFilters(img, [f('blur')], 1);
    expect(out).not.toBe(img);
    expect(Array.from(img.data)).toEqual(before);
  });

  it('Blur espalha o alfa para fora do quadrado e mantém o centro', () => {
    const img = square(40, 10);
    const out = applyFilter(img, f('blur', { blurX: 6, blurY: 6 }), 1);
    expect(alphaAt(out, 20, 20)).toBe(255);
    expect(alphaAt(out, 13, 20)).toBeGreaterThan(0);
    expect(alphaAt(out, 13, 20)).toBeLessThan(255);
    expect(alphaAt(out, 2, 2)).toBe(0);
  });

  it('Drop Shadow põe a sombra embaixo, deslocada; Knockout e Hide object tiram o objeto', () => {
    const img = square(60, 10);
    const ds = applyFilter(img, f('dropShadow', { blurX: 0, blurY: 0, distance: 10, angle: 0 }), 1);
    expect(alphaAt(ds, 38, 30)).toBe(255); // o objeto cobre a sombra
    expect(alphaAt(ds, 40, 30)).toBe(255);
    expect(alphaAt(ds, 40, 30)).toBeGreaterThan(0); // a sombra, 10 px à direita
    const ko = applyFilter(img, f('dropShadow', { blurX: 0, blurY: 0, distance: 10, angle: 0, knockout: true }), 1);
    expect(alphaAt(ko, 30, 30)).toBe(0);
    expect(alphaAt(ko, 40, 30)).toBeGreaterThan(0);
    const hide = applyFilter(img, f('dropShadow', { blurX: 0, blurY: 0, distance: 10, angle: 0, hideObject: true }), 1);
    expect(alphaAt(hide, 26, 30)).toBe(0);
  });

  it('Glow Inner só pinta dentro do objeto; Strength 0 não pinta nada fora', () => {
    const img = square(60, 20);
    const inner = applyFilter(img, f('glow', { inner: true, blurX: 8, blurY: 8, color: '#ff0000' }), 1);
    expect(alphaAt(inner, 5, 5)).toBe(0);
    expect(inner.data[(30 * 60 + 21) * 4]).toBeGreaterThan(200); // a beira interna fica avermelhada
    const none = applyFilter(img, f('glow', { strength: 0 }), 1);
    expect(alphaAt(none, 15, 30)).toBe(0);
  });

  it('Bevel: o realce no lado oposto ao Angle e a sombra no lado dele (Full, por cima)', () => {
    const img = square(60, 20, [128, 128, 128]);
    const out = applyFilter(img, f('bevel', { blurX: 0, blurY: 0, distance: 3, angle: 45, type: 'full', highlightColor: '#ffffff', shadowColor: '#000000' }), 1);
    const top = (x: number, y: number) => out.data[(y * 60 + x) * 4]!;
    expect(top(30, 20)).toBeGreaterThan(200); // em cima: realce
    expect(top(30, 39)).toBeLessThan(60); // embaixo: sombra
    expect(top(30, 30)).toBe(128); // o miolo não muda
  });

  it('Gradient Glow lê o valor no gradiente e o Outer só pinta fora; Gradient Bevel não muda o miolo', () => {
    const img = square(60, 20);
    const gg = applyFilter(img, f('gradientGlow', { blurX: 6, blurY: 6, distance: 0 }), 1);
    expect(alphaAt(gg, 5, 5)).toBe(0);
    expect(alphaAt(gg, 30, 30)).toBe(255);
    expect(alphaAt(gg, 18, 30)).toBeGreaterThan(0);
    const gb = applyFilter(img, f('gradientBevel', { blurX: 4, blurY: 4 }), 1);
    expect(alphaAt(gb, 30, 30)).toBe(255);
  });

  it('a ordem da lista conta: Blur e depois Adjust Color difere de Adjust Color e depois Blur só nas bordas', () => {
    const img = square(40, 10);
    const a = applyFilters(img, [f('blur', { blurX: 6, blurY: 6 }), f('adjustColor', { brightness: 50 })], 1);
    expect(a.data[(20 * 40 + 20) * 4]).toBe(250);
    const b = applyFilters(img, [f('adjustColor', { brightness: 50 }), f('blur', { blurX: 6, blurY: 6 })], 1);
    expect(b.data[(20 * 40 + 20) * 4]).toBe(250);
  });
});

describe('adjustColorMatrix: identidade com zeros, cada termo sozinho, ordem', () => {
  const adj = (patch: Partial<AdjustColorFilter>): AdjustColorFilter => ({ ...(defaultFilter('adjustColor') as AdjustColorFilter), ...patch });
  const apply = (rgb: readonly [number, number, number], patch: Partial<AdjustColorFilter>): number[] => {
    const img: RgbaImage = { width: 1, height: 1, data: Uint8Array.of(...rgb, 255) };
    return Array.from(applyFilter(img, adj(patch), 1).data.slice(0, 3));
  };

  it('com tudo em 0 é a identidade', () => {
    expect(adjustColorMatrix(adj({}))).toEqual([1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0]);
    expect(apply([10, 20, 30], {})).toEqual([10, 20, 30]);
  });

  it('Brightness soma (50: (51,102,204) → (101,152,254); −100: 128 → 28)', () => {
    expect(apply([51, 102, 204], { brightness: 50 })).toEqual([101, 152, 254]);
    expect(apply([128, 128, 128], { brightness: -100 })).toEqual([28, 28, 28]);
  });

  it('Contrast −50: 128 → 96; −100: tudo 64; 50: 128 → 193', () => {
    expect(apply([128, 128, 128], { contrast: -50 })).toEqual([96, 96, 96]);
    expect(apply([10, 200, 77], { contrast: -100 })).toEqual([64, 64, 64]);
    expect(apply([128, 128, 128], { contrast: 50 })).toEqual([193, 193, 193]);
  });

  it('Saturation −100 tira a cor (azul → cinza); 100 satura; Hue 180 e 90 giram o matiz', () => {
    const [r, g, b] = apply([0, 0, 255], { saturation: -100 });
    expect(r).toBe(g);
    expect(g).toBe(b);
    expect(apply([0, 0, 255], { saturation: 100 })[2]).toBe(255);
    expect(apply([0, 0, 255], { hue: 180 })).not.toEqual([0, 0, 255]);
    expect(apply([128, 128, 128], { hue: 90 })).toEqual([128, 128, 128]);
  });

  it('a ordem é Brightness, Contrast, Saturation, Hue (a matriz composta difere da troca)', () => {
    const both = adjustColorMatrix(adj({ brightness: 30, contrast: -50 }));
    const brightFirst = apply([100, 100, 100], { brightness: 30, contrast: -50 })[0]!;
    // (100 + 30) · 0,5 + 31,75 = 96,75
    expect(brightFirst).toBe(97);
    expect(both[0]).toBeCloseTo(0.5, 6);
  });

  it('pixel transparente fica e o alfa nunca muda', () => {
    const img: RgbaImage = { width: 2, height: 1, data: Uint8Array.of(9, 9, 9, 0, 10, 20, 30, 128) };
    const out = applyFilter(img, adj({ brightness: 50 }), 1);
    expect(Array.from(out.data)).toEqual([9, 9, 9, 0, 60, 70, 80, 128]);
  });
});

describe('Color Effect e esmaecido depois dos filtros', () => {
  it('transformImage: floor(c·m/256) + soma preso; alfa 0 fica', () => {
    const img: RgbaImage = { width: 2, height: 1, data: Uint8Array.of(100, 200, 255, 255, 1, 2, 3, 0) };
    const out = transformImage(img, { mult: [128, 256, 256, 256], add: [10, 0, 5, 0] });
    expect(Array.from(out.data)).toEqual([60, 200, 255, 255, 1, 2, 3, 0]);
    expect(Array.from(transformImage(img, IDENTITY_TRANSFORM).data)).toEqual(Array.from(img.data));
  });

  it('fadeImage: ceil((c + 255)/2) e alfa igual', () => {
    const out = fadeImage({ width: 1, height: 1, data: Uint8Array.of(0, 255, 100, 77) });
    expect(Array.from(out.data)).toEqual([128, 255, 178, 77]);
  });

  it('renderRaster: filtros, depois a cor, depois o esmaecido', () => {
    const img = solidImage(2, 2, [0, 0, 0, 255]);
    const plan = { filters: [f('adjustColor', { brightness: 100 })], blend: 'normal' as const, post: { color: { mult: [256, 256, 256, 256] as const, add: [0, 0, 0, 0] as const }, fade: true as const } };
    expect(Array.from(renderRaster(img, plan, 1).data.slice(0, 4))).toEqual([178, 178, 178, 255]);
    expect(Array.from(renderRaster(img, { filters: [], blend: 'normal', post: { fade: true } }, 1).data.slice(0, 3))).toEqual([128, 128, 128]);
    expect(renderRaster(img, { filters: [], blend: 'normal' }, 1)).toBe(img);
  });
});

describe('isRasterInstance e childInsideLayer', () => {
  const inst = (instance: GroupElement['instance']): GroupElement => ({ kind: 'group', shape: { edges: [] }, elements: [], ...(instance ? { instance } : {}) });
  it('Movie Clip e Button com filtro ligado ou modo são fronteira; Graphic e grupo não', () => {
    expect(isRasterInstance(inst({ symbolId: 's', type: 'movieClip', filters: [f('blur')] }))).toBe(true);
    expect(isRasterInstance(inst({ symbolId: 's', type: 'button', blendMode: 'layer' }))).toBe(true);
    expect(isRasterInstance(inst({ symbolId: 's', type: 'movieClip', filters: [f('blur', { enabled: false })] }))).toBe(false);
    expect(isRasterInstance(inst({ symbolId: 's', type: 'graphic' }))).toBe(false);
    expect(isRasterInstance(inst(undefined))).toBe(false);
  });

  it('o filho de uma instância está num Layer só quando o modo dela é Layer; grupo e Graphic herdam', () => {
    expect(childInsideLayer(inst({ symbolId: 's', type: 'movieClip', blendMode: 'layer' }), false)).toBe(true);
    expect(childInsideLayer(inst({ symbolId: 's', type: 'movieClip' }), true)).toBe(false);
    expect(childInsideLayer(inst({ symbolId: 's', type: 'graphic' }), true)).toBe(true);
    expect(childInsideLayer(inst(undefined), true)).toBe(true);
  });
});
