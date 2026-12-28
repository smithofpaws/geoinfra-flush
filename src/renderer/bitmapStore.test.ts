// O palco desenha os bitmaps pelo mapa do documento na tela: trocar os itens por outros já decodificados (Cancel depois de um Stage
// Preview, Desfazer) precisa avisar quem desenha, porque nenhuma decodificação vai terminar para fazer isso.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { deflateSync, inflateSync } from 'node:zlib';
import { bitmapEncoderPixels } from '../core/bitmapCompression';
import { createDocument, type BitmapItem, type Doc } from '../core/document';
import { filteredPhotoPixels } from '../core/photoDeblock';
import { decodePng, type RgbaImage } from '../core/png';
import { bitmapShownPixels, bitmapShownRgba, bitmapStoredImage, bitmapTick, ensureBitmaps, installPhotoFilter } from './bitmapStore';
import { htmlBitmapData } from './htmlCanvas/bitmapData';

// A tela de mentira guarda o que recebeu.
vi.mock('./canvasFactory', () => ({
  newCanvas: (width: number, height: number) => ({ width, height }),
  context2d: (canvas: { pixels?: number[] }) => ({ putImageData: (image: { data: Uint8ClampedArray }) => (canvas.pixels = [...image.data]) }),
}));

const item = (): BitmapItem => ({
  kind: 'bitmap', id: 'm1', name: 'a.png', width: 1, height: 1, compression: 'lossless',
  data: { format: 'lossless', hasAlpha: false, zlib: new Uint8Array(deflateSync(new Uint8Array([255, 1, 2, 3]))) },
});
const docWith = (m: BitmapItem): Doc => ({ ...createDocument(), media: [m] });

describe('os bitmaps do documento na tela', () => {
  beforeAll(() => {
    vi.stubGlobal(
      'ImageData',
      class {
        constructor(readonly data: Uint8ClampedArray) {}
      },
    );
  });
  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it('voltar a um item já decodificado avisa quem desenha; o mesmo documento de novo, não', async () => {
    const first = docWith(item());
    const second = docWith(item());
    await ensureBitmaps(first, true);
    await ensureBitmaps(second, true);
    const before = bitmapTick();
    await ensureBitmaps(first, true);
    expect(bitmapTick()).toBe(before + 1);
    await ensureBitmaps(first, true);
    expect(bitmapTick()).toBe(before + 1);
  });

  it('decodificar um documento que não está na tela não redesenha nada ao trocar de itens', async () => {
    const first = docWith(item());
    const second = docWith(item());
    await ensureBitmaps(first);
    await ensureBitmaps(second);
    const before = bitmapTick();
    await ensureBitmaps(first);
    expect(bitmapTick()).toBe(before);
  });
});

const inflate = (b: Uint8Array): Uint8Array => new Uint8Array(inflateSync(b));
/** 16 x 8, dois trechos lisos: o filtro faz a rampa. */
const marked = (over: Partial<BitmapItem> = {}): BitmapItem => {
  const argb = Uint8Array.from({ length: 16 * 8 * 4 }, (_, i) => (i % 4 === 0 ? 255 : (i >> 2) % 16 < 8 ? 40 : 200));
  return { kind: 'bitmap', id: 'm2', name: 'b.png', width: 16, height: 8, compression: 'photo', quality: 100, deblocking: true, data: { format: 'lossless', hasAlpha: false, zlib: new Uint8Array(deflateSync(argb)) }, ...over };
};
const pixelsOfCanvas = (canvas: unknown): number[] => (canvas as { pixels: number[] }).pixels;

describe('o bitmap com o filtro do deblocking', () => {
  beforeAll(() => {
    vi.stubGlobal(
      'ImageData',
      class {
        constructor(readonly data: Uint8ClampedArray) {}
      },
    );
  });
  afterAll(() => {
    installPhotoFilter(async (source, quality) => filteredPhotoPixels(source, quality));
    vi.unstubAllGlobals();
  });

  it('um bitmap com o filtro: o palco, as exportações e a página recebem os mesmos pixels', async () => {
    const m = marked();
    await ensureBitmaps(docWith(m));
    const expected = filteredPhotoPixels(bitmapEncoderPixels(m, inflate)!, 100);
    expect(bitmapShownRgba(m)).toEqual(expected);
    expect(bitmapShownPixels(m)).toEqual(expected);
    const page = await htmlBitmapData(m);
    expect(page.mime).toBe('image/png');
    expect([...decodePng(page.bytes, inflate).data]).toEqual([...expected.data]);
  });

  it('a miniatura da Library fica com os pixels guardados', async () => {
    const m = marked();
    await ensureBitmaps(docWith(m));
    expect(pixelsOfCanvas(bitmapStoredImage(m))).toEqual([...bitmapEncoderPixels(m, inflate)!.data]);
    expect(pixelsOfCanvas(bitmapStoredImage(m))).not.toEqual([...bitmapShownRgba(m)!.data]);
  });

  it('o filtro instalado é o que roda; a imagem anterior fica até ele acabar', async () => {
    const before = marked({ id: 'm3', compression: 'lossless' });
    await ensureBitmaps(docWith(before), true);
    const previous = bitmapShownPixels(before);
    let finish: (image: RgbaImage) => void = () => {};
    let asked = 0;
    installPhotoFilter((_source, quality) => {
      asked = quality;
      return new Promise((done) => (finish = done));
    });
    const after = marked({ id: 'm3', quality: 30 });
    const ready = ensureBitmaps(docWith(after), true);
    await vi.waitFor(() => expect(asked).toBe(30));
    expect(bitmapShownPixels(after)).toEqual(previous);
    const made: RgbaImage = { width: 16, height: 8, data: new Uint8Array(16 * 8 * 4).fill(9) };
    finish(made);
    await ready;
    expect(bitmapShownPixels(after)).toBe(made);
  });

  it('Lossless com a marca não chama o filtro', async () => {
    const filter = vi.fn(async (source: RgbaImage) => source);
    installPhotoFilter(filter);
    const m = marked({ id: 'm4', compression: 'lossless' });
    await ensureBitmaps(docWith(m));
    bitmapShownPixels(m);
    expect(filter).not.toHaveBeenCalled();
  });
});
