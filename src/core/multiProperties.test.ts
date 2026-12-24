import { describe, expect, it } from 'vitest';
import { createDocument, type BitmapItem, type Doc, type SoundItem, type SymbolItem } from './document';
import {
  FACTORY_MULTI_BITMAP_FORM,
  FACTORY_MULTI_SYMBOL_FORM,
  applyMultiSound,
  bitmapFormsWriter,
  editMultiBitmap,
  editMultiSymbol,
  multiBitmapInvalid,
  multiInertLook,
  multiPropertiesTarget,
  multiSoundControls,
  multiSoundForm,
  editMultiSound,
  stagePreviewForm,
} from './multiProperties';

const bmp = (id: string, extra: Partial<BitmapItem> = {}): BitmapItem => ({ kind: 'bitmap', id, name: `${id}.png`, width: 4, height: 4, compression: 'lossless', data: { format: 'lossless', hasAlpha: true, zlib: new Uint8Array(1) }, ...extra });
const mp3 = (id: string): SoundItem => ({ kind: 'sound', id, name: `${id}.mp3`, rate: 2, bits: 16, stereo: true, sampleCount: 100, samples: new Uint8Array(4), mp3: new Uint8Array(4) });
const wav = (id: string): SoundItem => ({ kind: 'sound', id, name: `${id}.wav`, rate: 2, bits: 16, stereo: true, sampleCount: 100, samples: new Uint8Array(4) });
const graphic = (id: string): SymbolItem => ({ id, name: id, symbolType: 'graphic', timeline: { layers: [] } as never });
const base = createDocument('x');
const withMedia = (...media: NonNullable<Doc['media']>[number][]): Doc => ({ ...base, media });

describe('Properties de vários itens da Library', () => {
  it('mexer num campo marca a caixa dele e desmarcar deixa o valor à vista sem valer', () => {
    const a = editMultiBitmap(FACTORY_MULTI_BITMAP_FORM, { smoothing: true });
    expect(a).toMatchObject({ smoothingOn: true, smoothing: true, compressionOn: false });
    for (const patch of [{ compression: 'lossless' as const }, { qualityMode: 'custom' as const }, { customText: '5' }, { deblocking: true }]) {
      expect(editMultiBitmap(FACTORY_MULTI_BITMAP_FORM, patch)).toMatchObject({ ...patch, compressionOn: true, smoothingOn: false });
    }
    const doc = withMedia(bmp('a'), bmp('b'));
    const off = { ...a, smoothingOn: false };
    expect(off.smoothing).toBe(true);
    expect(bitmapFormsWriter(['a', 'b'], [off])(doc)).toBe(doc);
  });

  it('a Quality inválida é recusada mesmo com a caixa da Compression desmarcada e ignorada no Lossless', () => {
    const custom = { ...FACTORY_MULTI_BITMAP_FORM, qualityMode: 'custom' as const };
    expect(multiBitmapInvalid({ ...custom, customText: '150' })).toBe('range');
    expect(multiBitmapInvalid({ ...custom, customText: '' })).toBe('integer');
    expect(multiBitmapInvalid({ ...custom, customText: '150', compression: 'lossless' })).toBeNull();
    expect(multiBitmapInvalid({ ...FACTORY_MULTI_BITMAP_FORM, customText: 'x' })).toBeNull();
    const on = { ...custom, compressionOn: true };
    expect(stagePreviewForm({ ...on, customText: '150' }).customText).toBe('100');
    expect(stagePreviewForm({ ...on, customText: '-3' }).customText).toBe('0');
    expect(stagePreviewForm({ ...on, customText: 'x' }).compressionOn).toBe(false);
  });

  it('só os bitmaps escolhidos mudam, também dentro de pasta, e sem caixa marcada o documento é o mesmo objeto', () => {
    const doc = { ...withMedia(bmp('a'), bmp('b', { folder: 'f' }), bmp('c')), libraryFolders: [{ id: 'f', name: 'p' }] };
    expect(bitmapFormsWriter(['a', 'b'], [FACTORY_MULTI_BITMAP_FORM])(doc)).toBe(doc);
    const write = bitmapFormsWriter(['a', 'b'], [editMultiBitmap(FACTORY_MULTI_BITMAP_FORM, { smoothing: true })]);
    const next = write(doc);
    expect(next.media!.map((m) => (m as BitmapItem).smoothing)).toEqual([true, true, undefined]);
    expect(next.media![2]).toBe(doc.media![2]);
    // A mesma lista dá a mesma lista nova.
    expect(write({ ...doc }).media).toBe(next.media);
  });

  it('Use imported MP3 quality só aparece quando todos os sons vieram de MP3 e vale para todos', () => {
    const doc = withMedia(mp3('a'), mp3('b'), wav('c'));
    const all = multiPropertiesTarget(doc, ['a', 'b'])!;
    const some = multiPropertiesTarget(doc, ['a', 'c'])!;
    expect([all.allMp3, some.allMp3]).toEqual([true, false]);
    const form = editMultiSound(multiSoundForm(all), { kind: 'mp3' });
    expect(multiSoundControls(all, form.compression).useImportedMp3).toBe(true);
    expect(multiSoundControls(some, editMultiSound(multiSoundForm(some), { kind: 'mp3' }).compression).useImportedMp3).toBe(false);
    const changed = applyMultiSound(doc, ['a', 'b'], editMultiSound(form, { useImportedMp3: false, kbps: 64 }));
    const back = applyMultiSound(changed, ['a', 'b'], form);
    for (const m of back.media!.slice(0, 2)) expect((m as SoundItem).compression).toBeUndefined();
  });

  it('Linkage e 9-slice marcados em No conforme o Graphic da seleção e o Type escolhido', () => {
    const doc: Doc = { ...base, library: [graphic('g'), { ...graphic('m'), symbolType: 'movieClip' }, { ...graphic('n'), symbolType: 'movieClip' }] };
    const withG = multiPropertiesTarget(doc, ['g', 'm'])!;
    const noG = multiPropertiesTarget(doc, ['m', 'n'])!;
    expect(multiInertLook(withG, FACTORY_MULTI_SYMBOL_FORM)).toEqual({ linkageNo: true, sliceNo: false });
    expect(multiInertLook(noG, FACTORY_MULTI_SYMBOL_FORM)).toEqual({ linkageNo: false, sliceNo: false });
    expect(multiInertLook(noG, editMultiSymbol(FACTORY_MULTI_SYMBOL_FORM, 'movieClip'))).toEqual({ linkageNo: false, sliceNo: false });
    expect(multiInertLook(noG, editMultiSymbol(FACTORY_MULTI_SYMBOL_FORM, 'button'))).toEqual({ linkageNo: false, sliceNo: true });
    expect(multiInertLook(noG, editMultiSymbol(FACTORY_MULTI_SYMBOL_FORM, 'hatch'))).toEqual({ linkageNo: true, sliceNo: true });
  });
});
