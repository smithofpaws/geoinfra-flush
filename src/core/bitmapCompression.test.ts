// O que o palco mostra de cada item, os pixels do codificador, a tag e o plano do SWF.
import { deflateSync, inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { bitmapCompressionResult, bitmapCompressionText, bitmapEncoderPixels, bitmapLook, bitmapPreviewLook, bitmapSwfTag, compressedBytes, photoShownPixels, planData, swfBitmapPlan } from './bitmapCompression';
import type { BitmapItem } from './document';
import { encodePhotoJpeg } from './photoJpeg';
import type { RgbaImage } from './png';

const inflate = (b: Uint8Array): Uint8Array => new Uint8Array(inflateSync(b));
const argb = (px: readonly (readonly [number, number, number, number])[]): Uint8Array => Uint8Array.from(px.flatMap(([a, r, g, b]) => [a, r, g, b]));
const lossless = (hasAlpha: boolean, w = 2, h = 2): BitmapItem['data'] => ({ format: 'lossless', hasAlpha, zlib: new Uint8Array(deflateSync(argb(Array.from({ length: w * h }, (_, i) => [hasAlpha ? 128 : 255, i * 10, 20, 30] as const)))) });
const base = { kind: 'bitmap' as const, id: 'media-1', name: 'a.png', width: 2, height: 2 };
const png = (over: Partial<BitmapItem> = {}, alpha = false): BitmapItem => ({ ...base, compression: 'photo', data: lossless(alpha), ...over });
const jpgItem = (over: Partial<BitmapItem> = {}): BitmapItem => ({ ...base, name: 'f.jpg', compression: 'photo', data: { format: 'jpeg', bytes: new Uint8Array([0xff, 0xd8, 1, 2, 0xff, 0xd9]) }, ...over });

describe('bitmapEncoderPixels sem alfa', () => {
  it('bitmapEncoderPixels sem alfa devolve A = 255 (o JPEG do Photo parte do pixel preto opaco)', () => {
    const zlib = new Uint8Array(deflateSync(argb([[0, 0, 0, 0], [10, 20, 30, 40]])));
    const item = (hasAlpha: boolean): BitmapItem => ({ ...base, width: 2, height: 1, compression: 'photo', data: { format: 'lossless', hasAlpha, zlib } });
    expect(Array.from(bitmapEncoderPixels(item(false), inflate)!.data)).toEqual([0, 0, 0, 255, 20, 30, 40, 255]);
    expect(Array.from(bitmapEncoderPixels(item(true), inflate)!.data)).toEqual([0, 0, 0, 0, 20, 30, 40, 10]);
  });
});

const q80 = { jpegQuality: 80, jpegDeblocking: false };

describe('bitmapLook', () => {
  const boxed = { jpegQuality: 80, jpegDeblocking: true };

  it('a caixa do documento: filtra e marca só quem usa a qualidade dele, com e sem alfa', () => {
    const marked = (item: BitmapItem): boolean => {
      const plan = swfBitmapPlan(item, boxed, () => ({ width: 2, height: 2, data: new Uint8Array(16).fill(255) }));
      return plan.jpeg !== undefined && Buffer.from(plan.jpeg).toString('hex').includes('ffee000b466c617368');
    };
    const document = [png(), png({}, true)];
    for (const item of document) {
      expect(bitmapLook(item, boxed)).toEqual({ kind: 'jpeg', quality: 80, deblocking: true });
      expect(marked(item)).toBe(true);
    }
    // Os outros seis tipos: o look e o plano são os da caixa desligada.
    const others = [png({ quality: 50 }), png({ quality: 50 }, true), png({ compression: 'lossless' }), png({ compression: 'lossless' }, true), jpgItem(), jpgItem({ quality: 50 })];
    for (const item of others) expect(bitmapLook(item, boxed)).toEqual(bitmapLook(item, q80));
    for (const item of [others[0]!, others[1]!, others[5]!]) expect(marked(item)).toBe(false);
    expect(marked(png({ quality: 50, deblocking: true }))).toBe(true);
  });

  it('a prévia da janela: Custom comprimida, com o filtro se marcada; a qualidade do documento mostra a origem', () => {
    expect(bitmapPreviewLook(png({ quality: 10, deblocking: true }))).toEqual({ kind: 'jpeg', quality: 10, deblocking: true });
    expect(bitmapPreviewLook(png({ quality: 10 }))).toEqual({ kind: 'jpeg', quality: 10, deblocking: false });
    expect(bitmapPreviewLook(png({ deblocking: true }))).toEqual({ kind: 'stored' });
    expect(bitmapPreviewLook(jpgItem())).toEqual({ kind: 'stored' });
    expect(bitmapPreviewLook(png({ compression: 'lossless', quality: 10 }))).toEqual({ kind: 'stored' });
  });

  it('bitmapLook: Lossless e JPEG importado guardados; Custom e a qualidade do documento recodificam; a marca do item só vale com Custom', () => {
    expect(bitmapLook(png({ compression: 'lossless' }), q80)).toEqual({ kind: 'stored' });
    expect(bitmapLook(jpgItem(), q80)).toEqual({ kind: 'stored' });
    expect(bitmapLook(png(), q80)).toEqual({ kind: 'jpeg', quality: 80, deblocking: false });
    expect(bitmapLook(png({ quality: 10 }), q80)).toEqual({ kind: 'jpeg', quality: 10, deblocking: false });
    expect(bitmapLook(jpgItem({ quality: 0 }), q80)).toEqual({ kind: 'jpeg', quality: 0, deblocking: false });
    expect(bitmapLook(png({ quality: 10, deblocking: true }), q80)).toEqual({ kind: 'jpeg', quality: 10, deblocking: true });
    // A marca guardada sem Custom não muda nada (qualidade do documento, dados importados, Lossless).
    expect(bitmapLook(png({ deblocking: true }), q80)).toEqual({ kind: 'jpeg', quality: 80, deblocking: false });
    expect(bitmapLook(jpgItem({ deblocking: true }), q80)).toEqual({ kind: 'stored' });
    expect(bitmapLook(png({ compression: 'lossless', quality: 30, deblocking: true }), q80)).toEqual({ kind: 'stored' });
  });

  it('bitmapEncoderPixels devolve R,G,B guardados e o A; o JPEG é null', () => {
    const item = png({}, true);
    const px = bitmapEncoderPixels(item, inflate)!;
    expect([...px.data.subarray(0, 8)]).toEqual([0, 20, 30, 128, 10, 20, 30, 128]);
    expect(bitmapEncoderPixels(jpgItem(), inflate)).toBeNull();
  });

  it('photoShownPixels divide a cor pelo alfa guardado', () => {
    const decoded: RgbaImage = { width: 2, height: 1, data: Uint8Array.from([100, 50, 25, 255, 40, 40, 40, 255]) };
    const source: RgbaImage = { width: 2, height: 1, data: Uint8Array.from([0, 0, 0, 128, 0, 0, 0, 255]) };
    const shown = photoShownPixels(decoded, source);
    // 100 × 255 / 128 ≈ 199,2 ; 50 → 99,6 ; 25 → 49,8; opaco: o decodificado.
    expect([...shown.data]).toEqual([199, 100, 50, 128, 40, 40, 40, 255]);
    const clear = photoShownPixels({ width: 1, height: 1, data: Uint8Array.from([9, 9, 9, 255]) }, { width: 1, height: 1, data: Uint8Array.from([0, 0, 0, 0]) });
    expect([...clear.data]).toEqual([0, 0, 0, 0]);
  });
});

describe('SWF do bitmap', () => {
  it('bitmapSwfTag de cada caso e swfBitmapPlan (Lossless reaproveita o zlib, JPEG importado os bytes)', () => {
    expect(bitmapSwfTag(png({ compression: 'lossless' }))).toBe('DefineBitsLossless');
    expect(bitmapSwfTag(png({ compression: 'lossless' }, true))).toBe('DefineBitsLossless2');
    expect(bitmapSwfTag(jpgItem({ compression: 'lossless' }))).toBe('DefineBitsLossless');
    expect(bitmapSwfTag(jpgItem())).toBe('DefineBitsJPEG2');
    expect(bitmapSwfTag(png({ quality: 10 }))).toBe('DefineBitsJPEG2');
    expect(bitmapSwfTag(png({ quality: 10 }, true))).toBe('DefineBitsJPEG3');
    expect(bitmapSwfTag(png({}, true))).toBe('DefineBitsJPEG3');
    expect(bitmapSwfTag(png())).toBe('DefineBits');
    expect(bitmapSwfTag(jpgItem({ quality: 50 }))).toBe('DefineBitsJPEG2');

    const never = (): RgbaImage => {
      throw new Error('não devia precisar dos pixels');
    };
    const ll = png({ compression: 'lossless' });
    expect(swfBitmapPlan(ll, q80, never)).toEqual({ tag: 'DefineBitsLossless', width: 2, height: 2, zlib: (ll.data as { zlib: Uint8Array }).zlib });
    const jp = jpgItem();
    expect(swfBitmapPlan(jp, q80, never)).toMatchObject({ tag: 'DefineBitsJPEG2', jpeg: (jp.data as { bytes: Uint8Array }).bytes });
  });

  it('o plano recodifica com a Quality do item (ou a do documento) e o APP14 só com Custom', () => {
    const item = png({ quality: 30, deblocking: true });
    const pixels = bitmapEncoderPixels(item, inflate)!;
    const plan = swfBitmapPlan(item, q80, () => pixels);
    expect([...plan.jpeg!]).toEqual([...encodePhotoJpeg(pixels, 30, true)]);
    const doc = swfBitmapPlan(png({ deblocking: true }), q80, () => pixels);
    expect(doc.tag).toBe('DefineBits');
    expect([...doc.jpeg!]).toEqual([...encodePhotoJpeg(pixels, 80, false)]);
    // Com alfa: o alfa vai à parte (toDeflate) e o JPEG é o da cor guardada.
    const a = png({ quality: 10 }, true);
    const apx = bitmapEncoderPixels(a, inflate)!;
    const ap = swfBitmapPlan(a, q80, () => apx);
    expect(ap.tag).toBe('DefineBitsJPEG3');
    expect([...ap.toDeflate!]).toEqual([128, 128, 128, 128]);
    const data = planData(ap, (raw) => new Uint8Array(deflateSync(raw)));
    expect(data.zlib).toBeDefined();
    expect(compressedBytes(data)).toBe(data.jpeg!.length + data.zlib!.length);
  });

  it('um JPEG marcado Lossless vira o ARGB do JPEG decodificado (alfa 255)', () => {
    const plan = swfBitmapPlan(jpgItem({ compression: 'lossless' }), q80, () => ({ width: 2, height: 2, data: Uint8Array.from(Array.from({ length: 4 }, () => [1, 2, 3, 255]).flat()) }));
    expect(plan.tag).toBe('DefineBitsLossless');
    expect([...plan.toDeflate!.subarray(0, 4)]).toEqual([255, 1, 2, 3]);
  });
});

describe('linha de compressão', () => {
  it('os textos do original com original = W × H × 4 bytes e % arredondado', () => {
    expect(bitmapCompressionText({ kind: 'document' }, 40, 30)).toBe('JPEG quality comes from Export Movie');
    expect(bitmapCompressionText({ kind: 'custom', quality: 10, bytes: 406 }, 40, 30)).toBe('JPEG quality 10: 4.8 kb uncompressed, 0.4 kb compressed (8%)');
    expect(bitmapCompressionText({ kind: 'lossless', bytes: 60 }, 32, 24)).toBe('Lossless: 3.1 kb uncompressed, 0.1 kb compressed (2%)');
    expect(bitmapCompressionText({ kind: 'imported', bytes: 989 }, 64, 48)).toBe('Imported JPEG: 12.3 kb uncompressed, 1.0 kb compressed (8%)');
    expect(bitmapCompressionResult(png(), null)).toEqual({ kind: 'document' });
    expect(bitmapCompressionResult(jpgItem(), { tag: 'DefineBitsJPEG2', width: 2, height: 2, jpeg: new Uint8Array(10) })).toEqual({ kind: 'imported', bytes: 10 });
  });
});
