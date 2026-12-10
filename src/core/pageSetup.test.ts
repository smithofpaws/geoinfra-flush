import { describe, expect, it } from 'vitest';
import { createDocument } from './document';
import { parseDocument, serializeDocument } from './nfl';
import {
  confirmPageSetup,
  FACTORY_PAGE_SETUP,
  keepPageSetup,
  openPageSetupDialog,
  pageSetupToJson,
  paperOf,
  printableArea,
  readPageSetup,
  setPageSetup,
  type PageSetup,
} from './pageSetup';

const custom: PageSetup = { ...FACTORY_PAGE_SETUP, paper: 'Letter', orientation: 'landscape', layout: 'grid', framesAcross: 4 };

describe('Page Setup', () => {
  it('setPageSetup: igual devolve o mesmo documento; fábrica tira a chave', () => {
    const doc = createDocument('t');
    expect(setPageSetup(doc, FACTORY_PAGE_SETUP)).toBe(doc);
    const set = setPageSetup(doc, custom);
    expect(set).not.toBe(doc);
    expect(set.pageSetup).toEqual(custom);
    expect(setPageSetup(set, custom)).toBe(set);
    const back = setPageSetup(set, FACTORY_PAGE_SETUP);
    expect('pageSetup' in back).toBe(false);
    expect(doc.pageSetup).toBeUndefined();
  });

  it('keepPageSetup: o Desfazer não devolve o Page Setup', () => {
    const before = createDocument('t');
    const present = setPageSetup(before, custom);
    expect(keepPageSetup(present, before).pageSetup).toEqual(custom);
    expect(keepPageSetup(before, present).pageSetup).toBeUndefined();
  });

  it('readPageSetup: papel desconhecido e valores fora de faixa dão erro com o campo', () => {
    expect(readPageSetup(undefined)).toBe(FACTORY_PAGE_SETUP);
    expect(readPageSetup({})).toBe(FACTORY_PAGE_SETUP);
    expect(readPageSetup({ paper: 'Folio X' })).toEqual({ error: expect.stringContaining('pageSetup.paper') });
    expect(readPageSetup({ scale: 5 })).toEqual({ error: expect.stringContaining('pageSetup.scale') });
    expect(readPageSetup({ framesAcross: 2.5 })).toEqual({ error: expect.stringContaining('pageSetup.framesAcross') });
    expect(readPageSetup({ frameMargin: 289 })).toEqual({ error: expect.stringContaining('pageSetup.frameMargin') });
    expect(readPageSetup({ margins: { left: -1 } })).toEqual({ error: expect.stringContaining('pageSetup.margins.left') });
    expect(readPageSetup({ layout: 'wide' })).toEqual({ error: expect.stringContaining('pageSetup.layout') });
    expect(readPageSetup({ labelFrames: 1 })).toEqual({ error: expect.stringContaining('pageSetup.labelFrames') });
    expect(readPageSetup(7)).toEqual({ error: expect.any(String) });
  });

  it('pageSetupToJson e readPageSetup: só o que difere da fábrica, e volta igual', () => {
    expect(pageSetupToJson(FACTORY_PAGE_SETUP)).toBeNull();
    const s: PageSetup = { ...custom, margins: { left: 0.5, right: 0.25, top: 0.25, bottom: 0.25 } };
    const json = pageSetupToJson(s)!;
    expect(Object.keys(json).sort()).toEqual(['framesAcross', 'layout', 'margins', 'orientation', 'paper']);
    expect(readPageSetup(json)).toEqual(s);
  });

  it('o .nfl guarda o Page Setup (a fábrica não grava a chave)', () => {
    const doc = setPageSetup(createDocument('t'), custom);
    const r = parseDocument(serializeDocument(doc), 't');
    expect(r.ok && r.doc.pageSetup).toEqual(custom);
    expect(serializeDocument(createDocument('t'))).not.toContain('pageSetup');
  });

  it('papel e área útil: paisagem troca, as margens recortam', () => {
    expect(paperOf(FACTORY_PAGE_SETUP)).toEqual({ width: 595.32, height: 841.92 });
    expect(paperOf({ ...FACTORY_PAGE_SETUP, orientation: 'landscape' })).toEqual({ width: 841.92, height: 595.32 });
    expect(printableArea(FACTORY_PAGE_SETUP)).toEqual({ minX: 18, minY: 18, maxX: 577.32, maxY: 823.92 });
  });

  it('janela: margens sem número ou negativas viram 0 e o resto é cortado em centésimos; campos escondidos guardam o valor do documento', () => {
    const d = openPageSetupDialog(FACTORY_PAGE_SETUP);
    const r = confirmPageSetup({ ...d, text: { ...d.text, left: 'abc', right: '-1', top: '1 cm', bottom: '0.129', scale: 'xyz' }, layout: 'fit' }, FACTORY_PAGE_SETUP);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.setup.margins).toEqual({ left: 0, right: 0, top: 1, bottom: 0.12 });
      expect(r.setup.scale).toBe(100);
    }
  });

  it('janela: com vários erros vale a ordem margens, Scale, Frames across, Frame margin', () => {
    const d = openPageSetupDialog({ ...FACTORY_PAGE_SETUP, layout: 'boxes' });
    const bad = { ...d, text: { ...d.text, framesAcross: '0', frameMargin: 'abc' } };
    const r = confirmPageSetup(bad, FACTORY_PAGE_SETUP);
    expect(!r.ok && r.alert).toBe('Type a whole number from 1 to 128.');
    const r2 = confirmPageSetup({ ...bad, text: { ...bad.text, left: '20' } }, FACTORY_PAGE_SETUP);
    expect(!r2.ok && r2.alert).toContain('margins cross each other');
  });
});
