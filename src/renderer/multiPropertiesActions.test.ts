import { describe, expect, it } from 'vitest';
import { createDocument, type BitmapItem, type Doc } from '../core/document';
import { editMultiBitmap, FACTORY_MULTI_BITMAP_FORM, multiPropertiesTarget } from '../core/multiProperties';
import { multiPropertiesDialog, type MultiPropertiesDeps } from './multiPropertiesActions';

const bmp = (id: string): BitmapItem => ({ kind: 'bitmap', id, name: `${id}.png`, width: 4, height: 4, compression: 'lossless', data: { format: 'lossless', hasAlpha: true, zlib: new Uint8Array(1) } });

function open() {
  const start: Doc = { ...createDocument('x'), media: [bmp('a'), bmp('b')] };
  let doc = start;
  const commits: { doc: Doc; keepsFile: boolean }[] = [];
  let rewrites = 0;
  const deps: MultiPropertiesDeps = {
    doc: () => doc,
    show: (next) => (doc = next),
    commit: (_action, next, before) => {
      commits.push({ doc: before.doc!, keepsFile: before.keepsFile === true });
      doc = next;
    },
    rewriteHistory: () => rewrites++,
    close: () => {},
  };
  const dialog = multiPropertiesDialog(multiPropertiesTarget(start, ['a', 'b'])!, { documentQuality: 80, kinds: [] }, deps);
  return { start, dialog, doc: () => doc, commits, rewrites: () => rewrites };
}

describe('janela de propriedades de vários itens', () => {
  it('Cancel com dois Stage Previews deixa o primeiro, sem gravar passo', () => {
    const t = open();
    t.dialog.preview(editMultiBitmap(FACTORY_MULTI_BITMAP_FORM, { smoothing: true }));
    t.dialog.preview(editMultiBitmap(FACTORY_MULTI_BITMAP_FORM, { compression: 'photo' }));
    t.dialog.cancel();
    expect(t.doc().media!.map((m) => [(m as BitmapItem).smoothing, (m as BitmapItem).compression])).toEqual([[true, 'lossless'], [true, 'lossless']]);
    expect([t.commits.length, t.rewrites()]).toEqual([0, 1]);
  });

  it('todo OK grava um passo só, também sem caixa marcada, e aí sem o asterisco', () => {
    const none = open();
    expect(none.dialog.ok({ kind: 'bitmaps', form: FACTORY_MULTI_BITMAP_FORM })).toBeNull();
    expect(none.commits).toEqual([{ doc: none.start, keepsFile: true }]);
    expect(none.doc()).toEqual(none.start);
    const some = open();
    some.dialog.preview(editMultiBitmap(FACTORY_MULTI_BITMAP_FORM, { compression: 'photo' }));
    some.dialog.ok({ kind: 'bitmaps', form: editMultiBitmap(FACTORY_MULTI_BITMAP_FORM, { smoothing: true }) });
    expect(some.commits).toEqual([{ doc: some.start, keepsFile: false }]);
    expect(some.doc().media!.map((m) => [(m as BitmapItem).smoothing, (m as BitmapItem).compression])).toEqual([[true, 'lossless'], [true, 'lossless']]);
  });
});
