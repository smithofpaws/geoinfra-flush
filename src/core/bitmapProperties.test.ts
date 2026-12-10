// O OK da Bitmap Properties, a troca da origem (Update e Import...), o caminho relativo e a data da janela.
import { describe, expect, it } from 'vitest';
import { translation } from './affine';
import { bitmapBox, bitmapElement } from './bitmap';
import { applyBitmapProperties, bitmapPropertiesForm, mediaDialogDate, resolveSourcePath, type BitmapSource } from './bitmapProperties';
import { createDocument, type BitmapItem, type Doc, type FrameElement, type SoundItem } from './document';
import { createEmptySymbol, resolveInstances } from './symbol';

const item = (over: Partial<BitmapItem> = {}): BitmapItem => ({
  kind: 'bitmap',
  id: 'media-1',
  name: 'alfa.png',
  width: 32,
  height: 24,
  compression: 'photo',
  quality: 40,
  smoothing: true,
  deblocking: true,
  modified: 1000,
  sourcePath: '.\\ui-src\\alfa.png',
  data: { format: 'lossless', hasAlpha: false, zlib: new Uint8Array([1, 2, 3]) },
  ...over,
});
const other = (): BitmapItem => ({ ...item(), id: 'media-2', name: 'foto.jpg', data: { format: 'jpeg', bytes: new Uint8Array([0xff, 0xd8]) } });
const sound = (): SoundItem => ({ kind: 'sound', id: 'media-3', name: 'som.wav', rate: 1, bits: 8, stereo: false, sampleCount: 2, samples: new Uint8Array([1, 2]) });

/** Um documento com o bitmap na cena (em 10, 20) e dentro de um símbolo. */
function docWith(media: BitmapItem[]): Doc {
  const d0 = createDocument('d.nfl');
  const { doc: withSymbol, symbolId } = createEmptySymbol(d0, { name: 'S', type: 'graphic' });
  const layer = withSymbol.timelines[0]!.layers[0]!;
  const el = (m: BitmapItem, x: number, y: number): FrameElement => bitmapElement(m, translation(x, y));
  const sym = withSymbol.library![0]!;
  const symLayer = sym.timeline.layers[0]!;
  const library = [{ ...sym, timeline: { ...sym.timeline, layers: [{ ...symLayer, keyframes: [{ ...symLayer.keyframes[0]!, elements: [el(media[0]!, 5, 6)] }] }] } }];
  void symbolId;
  const keyframes = [{ ...layer.keyframes[0]!, elements: [el(media[0]!, 10, 20)] }];
  return resolveInstances({ ...withSymbol, library, timelines: [{ ...withSymbol.timelines[0]!, layers: [{ ...layer, keyframes }] }], media: [...media, sound()] });
}
const itemOf = (d: Doc, id = 'media-1') => d.media!.find((m) => m.id === id) as BitmapItem;
const must = (r: ReturnType<typeof applyBitmapProperties>): Doc => {
  if (!('doc' in r)) throw new Error(JSON.stringify(r));
  return r.doc;
};
const sceneBox = (d: Doc) => bitmapBox(d.timelines[0]!.layers[0]!.keyframes[0]!.elements[0]!)!;
const symbolBox = (d: Doc) => bitmapBox(d.library![0]!.timeline.layers[0]!.keyframes[0]!.elements[0]!)!;

describe('applyBitmapProperties', () => {
  it('o OK aplica nome, Allow smoothing, Compression, Quality e deblocking; Lossless tira a qualidade própria', () => {
    const doc = docWith([item({ smoothing: undefined, deblocking: undefined, quality: undefined }), other()]);
    const form = { ...bitmapPropertiesForm(itemOf(doc)), name: 'novo.png', smoothing: true, qualityMode: 'custom' as const, customText: '70', deblocking: true };
    const a = itemOf(must(applyBitmapProperties(doc, 'media-1', form)));
    expect(a).toMatchObject({ name: 'novo.png', smoothing: true, compression: 'photo', quality: 70, deblocking: true });
    // Lossless: a qualidade própria some (Photo volta sem Custom), o deblocking fica guardado.
    const l = itemOf(must(applyBitmapProperties(docWith([a, other()]), 'media-1', { ...bitmapPropertiesForm(a), compression: 'lossless' })));
    expect(l.compression).toBe('lossless');
    expect('quality' in l).toBe(false);
    expect(l.deblocking).toBe(true);
    // Desmarcar tira as chaves (nunca false nem undefined explícitos).
    const off = itemOf(must(applyBitmapProperties(docWith([a, other()]), 'media-1', { ...bitmapPropertiesForm(a), smoothing: false, deblocking: false, qualityMode: 'default' })));
    expect('smoothing' in off).toBe(false);
    expect('deblocking' in off).toBe(false);
    expect('quality' in off).toBe(false);
  });

  it("nome repetido recusa 'taken', vazio recusa 'empty', só outra caixa mantém o nome (regra da Library, diferença aceita 1)", () => {
    const doc = docWith([item(), other()]);
    const form = bitmapPropertiesForm(itemOf(doc));
    expect(applyBitmapProperties(doc, 'media-1', { ...form, name: 'FOTO.jpg' })).toEqual({ refused: 'taken' });
    expect(applyBitmapProperties(doc, 'media-1', { ...form, name: '' })).toEqual({ refused: 'empty' });
    expect(itemOf(must(applyBitmapProperties(doc, 'media-1', { ...form, name: 'ALFA.PNG', smoothing: false }))).name).toBe('alfa.png');
    // O nome de um som também conta (a Library tem um nome só por pasta).
    expect(applyBitmapProperties(doc, 'media-1', { ...form, name: 'som.wav' })).toEqual({ refused: 'taken' });
  });

  it('applyBitmapProperties não muta o documento e devolve o mesmo objeto sem mudança (o OK grava assim mesmo)', () => {
    const doc = docWith([item(), other()]);
    const before = structuredClone(doc);
    const same = applyBitmapProperties(doc, 'media-1', bitmapPropertiesForm(itemOf(doc)));
    expect(same).toEqual({ doc });
    expect((same as { doc: Doc }).doc).toBe(doc);
    const changed = applyBitmapProperties(doc, 'media-1', { ...bitmapPropertiesForm(itemOf(doc)), smoothing: false });
    expect(must(changed)).not.toBe(doc);
    expect(doc).toEqual(before);
    // Quality inválida: o documento fica como estava.
    applyBitmapProperties(doc, 'media-1', { ...bitmapPropertiesForm(itemOf(doc)), customText: 'x' });
    expect(doc).toEqual(before);
  });

  it('Update e Import... trocam a origem e mantêm nome, compressão e a matriz (32×24 → 60×20: a caixa cresce do registro, em cenas e símbolos)', () => {
    const doc = docWith([item(), other()]);
    const source: BitmapSource = { width: 60, height: 20, data: { format: 'lossless', hasAlpha: true, zlib: new Uint8Array([9, 9]) }, sourcePath: 'C:\\x\\troca.png', modified: 2000 };
    const out = must(applyBitmapProperties(doc, 'media-1', { ...bitmapPropertiesForm(itemOf(doc)), source }));
    expect(itemOf(out)).toMatchObject({ name: 'alfa.png', compression: 'photo', quality: 40, width: 60, height: 20, sourcePath: 'C:\\x\\troca.png', modified: 2000, data: source.data });
    expect(sceneBox(out)).toEqual({ minX: 10, minY: 20, maxX: 70, maxY: 40 });
    expect(symbolBox(out)).toEqual({ minX: 5, minY: 6, maxX: 65, maxY: 26 });
    // A matriz ficou.
    expect(out.timelines[0]!.layers[0]!.keyframes[0]!.elements[0]!.matrix).toEqual(translation(10, 20));
    // O item antigo continua intacto (o documento de entrada não mudou).
    expect(itemOf(doc).width).toBe(32);
    // Origem sem data: a data de antes não fica.
    const { modified: _m, ...noDate } = source;
    expect('modified' in itemOf(must(applyBitmapProperties(doc, 'media-1', { ...bitmapPropertiesForm(itemOf(doc)), source: noDate })))).toBe(false);
  });

  it('Cancel depois de Update não muda nada (o form não é aplicado)', () => {
    const doc = docWith([item(), other()]);
    const source: BitmapSource = { width: 60, height: 20, data: item().data, sourcePath: 'C:\\x\\troca.png' };
    // O Update só monta o formulário; sem o OK o documento é o mesmo.
    const form = { ...bitmapPropertiesForm(itemOf(doc)), source };
    expect(form.source).toBe(source);
    expect(itemOf(doc).width).toBe(32);
    expect(doc.media![0]).toBe(itemOf(doc));
  });
});

describe('resolveSourcePath e mediaDialogDate', () => {
  it('resolveSourcePath relativo à pasta do documento, absoluto igual, sem documento null', () => {
    expect(resolveSourcePath('.\\ui-src\\a.png', 'D:\\x\\doc.fla')).toBe('D:\\x\\ui-src\\a.png');
    expect(resolveSourcePath('sub/a.png', '/data/x/doc.fla')).toBe('/data/x/sub/a.png');
    expect(resolveSourcePath('..\\a.png', 'D:\\x\\doc.fla')).toBe('D:\\a.png');
    expect(resolveSourcePath('C:\\y\\a.png', 'D:\\x\\doc.fla')).toBe('C:\\y\\a.png');
    expect(resolveSourcePath('\\\\srv\\s\\a.png', null)).toBe('\\\\srv\\s\\a.png');
    expect(resolveSourcePath('/abs/a.png', null)).toBe('/abs/a.png');
    expect(resolveSourcePath('.\\a.png', null)).toBeNull();
  });

  it('mediaDialogDate: dia e mês por extenso, dois espaços antes da hora, hora sem zero à esquerda', () => {
    const at = (h: number, mi: number, s: number) => new Date(2026, 10, 4, h, mi, s).getTime() / 1000;
    expect(mediaDialogDate(at(9, 13, 16))).toBe('Wednesday, November 4, 2026  9:13:16 AM');
    expect(mediaDialogDate(at(0, 5, 0))).toBe('Wednesday, November 4, 2026  12:05:00 AM');
    expect(mediaDialogDate(at(15, 59, 6))).toBe('Wednesday, November 4, 2026  3:59:06 PM');
  });
});
