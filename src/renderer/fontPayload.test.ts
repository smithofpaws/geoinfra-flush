import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDocument, type Doc } from '../core/document';
import type { FontFaceInfo } from '../core/text/sfnt';
import { readFontFaces } from '../core/text/sfnt';
import { embeddedFontFrom, EMBEDDED_FONT_FILE } from '../core/text/embeddedFonts';
import { sampleField, sampleRun, textElement } from '../core/text/fixtures';
import { buildTrueType } from '../core/text/fontBuilder';
import { ensureFonts, exportFontPayload, fontEnvironment, installFontPayload, refreshFontCatalog, setFontMapping, textLayoutOf } from './fontCache';

// O Worker de exportação monta o mesmo ambiente de fontes da janela a partir do FontPayload (catálogo, mapeamento, padrão e os bytes das faces).
const arialR = buildTrueType({ family: 'Arial', style: 'Regular', postScript: 'ArialMT', selection: 0 });
const georgia = buildTrueType({ family: 'Georgia', style: 'Regular', postScript: 'Georgia', selection: 0 });
const infoOf = (bytes: Uint8Array, file: string): FontFaceInfo[] => readFontFaces((o, l) => bytes.subarray(o, o + l), bytes.length, file);
const catalog = [...infoOf(arialR, 'arial.ttf'), ...infoOf(georgia, 'georgia.ttf')];
const disk = new Map<string, Uint8Array>([['arial.ttf', arialR], ['georgia.ttf', georgia]]);

const docWith = (fields: ReturnType<typeof sampleField>[], extra: Partial<Doc> = {}): Doc => {
  const doc = createDocument('t.nfl');
  const t = doc.timelines[0]!;
  return { ...doc, ...extra, timelines: [{ ...t, layers: t.layers.map((l, i) => (i === 0 ? { ...l, keyframes: [{ ...l.keyframes[0]!, elements: fields.map((f) => textElement(f)) }] } : l)) }] };
};
const arialField = sampleField({ runs: [sampleRun({ face: 'Arial', postScript: 'ArialMT', characters: 'AB' })] });

describe('exportFontPayload e installFontPayload', () => {
  afterEach(() => vi.unstubAllGlobals());

  const stubBridge = (reads: string[] = []) =>
    vi.stubGlobal('window', {
      host: {
        listFonts: async () => catalog,
        getFontMapping: async () => null,
        readFontFile: async (file: string) => {
          reads.push(file);
          return disk.get(file) ?? null;
        },
      },
    });

  it('o payload leva o catálogo, o mapeamento, o padrão e só os bytes das faces que o documento pede', async () => {
    const reads: string[] = [];
    stubBridge(reads);
    const payload = await exportFontPayload(docWith([arialField]));
    expect(payload.catalog).toEqual(catalog);
    expect(payload.mapping).toEqual([]);
    expect(payload.defaultFont).toBe('_sans');
    expect(payload.defaultStyle).toBe('');
    expect(payload.faces.map((f) => f.info.postScript)).toEqual(['ArialMT']);
    expect(Array.from(payload.faces[0]!.bytes)).toEqual(Array.from(arialR));
    // A Georgia não é pedida: o arquivo dela nem é lido.
    expect(reads).not.toContain('georgia.ttf');
  });

  it('documento sem texto: nenhuma face', async () => {
    stubBridge();
    expect((await exportFontPayload(createDocument('t.nfl'))).faces).toEqual([]);
  });

  it('face que a janela não consegue ler também falta no payload', async () => {
    vi.stubGlobal('window', { host: { listFonts: async () => catalog, getFontMapping: async () => null, readFontFile: async () => null } });
    // Uma face que nenhum teste anterior leu: a Arial já está no cache de bytes (lida no 1º teste).
    const georgiaField = sampleField({ runs: [sampleRun({ face: 'Georgia', postScript: 'Georgia', characters: 'AB' })] });
    expect((await exportFontPayload(docWith([georgiaField]))).faces).toEqual([]);
  });

  it('o mesmo documento dá o mesmo payload enquanto nada das fontes muda; outro documento não lê de novo a face já lida', async () => {
    const reads: string[] = [];
    stubBridge(reads);
    const doc = docWith([arialField]);
    const first = await exportFontPayload(doc);
    expect(await exportFontPayload(doc)).toBe(first);
    reads.length = 0;
    const other = await exportFontPayload(docWith([arialField]));
    expect(other).not.toBe(first);
    expect(reads).toEqual([]);
    expect(Array.from(other.faces[0]!.bytes)).toEqual(Array.from(arialR));
  });

  it('mudar o mapeamento muda o payload e apaga o cache de bytes (a face é lida de novo)', async () => {
    const reads: string[] = [];
    stubBridge(reads);
    const doc = docWith([arialField]);
    const before = await exportFontPayload(doc);
    reads.length = 0;
    setFontMapping([]);
    const after = await exportFontPayload(doc);
    expect(after).not.toBe(before);
    expect(reads).toEqual(['arial.ttf']);
  });

  it('o ambiente do Worker dá o mesmo layout do campo que o da janela', async () => {
    stubBridge();
    const doc = docWith([arialField]);
    const field = doc.timelines[0]!.layers[0]!.keyframes[0]!.elements[0]!.text!;
    await ensureFonts(doc);
    const inWindow = textLayoutOf(field);
    expect(inWindow).not.toBeNull();
    const payload = await exportFontPayload(doc);
    // Como o Worker: o payload atravessa a mensagem (structured clone) e o ambiente nasce só dele.
    installFontPayload(structuredClone(payload), doc.embeddedFonts);
    const inWorker = textLayoutOf(structuredClone(field));
    expect(inWorker).toEqual(inWindow);
  });

  it('as embutidas do documento viajam no doc e valem no Worker sem a fonte do sistema', async () => {
    stubBridge();
    const [info] = infoOf(georgia, 'georgia.ttf');
    const embedded = embeddedFontFrom(info!, georgia)!;
    const field = sampleField({ runs: [sampleRun({ face: 'Georgia', postScript: 'Georgia', characters: 'AB' })] });
    const doc = docWith([field], { embeddedFonts: [embedded] });
    const payload = await exportFontPayload(doc);
    // A embutida não vai como face do payload: ela está no documento.
    expect(payload.faces.some((f) => f.info.file.startsWith(EMBEDDED_FONT_FILE))).toBe(false);
    // Sem a Georgia do sistema no Worker (o catálogo dele não a tem): a embutida resolve.
    installFontPayload({ ...payload, catalog: catalog.filter((c) => c.postScript !== 'Georgia'), faces: [] }, doc.embeddedFonts);
    const env = fontEnvironment();
    expect(env.catalog.some((c) => c.file.startsWith(EMBEDDED_FONT_FILE) && c.postScript === 'Georgia')).toBe(true);
    expect(textLayoutOf(doc.timelines[0]!.layers[0]!.keyframes[0]!.elements[0]!.text!)).not.toBeNull();
  });
});

describe('refreshFontCatalog', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('o payload do Worker leva a face carregada (SWF, GIF, vídeo, HTML Canvas usam o mesmo ambiente)', async () => {
    const fr = buildTrueType({ family: 'Frutiger', style: 'Black', postScript: 'FrutigerLTPro-Black', selection: 0 });
    const loadedInfo = infoOf(fr, 'U:/fonts/FrutigerLTPro-Black.ttf');
    let stored = false;
    const reads: string[] = [];
    vi.stubGlobal('window', {
      host: {
        listFonts: async () => (stored ? [...loadedInfo, ...catalog] : catalog),
        getFontMapping: async () => null,
        readFontFile: async (file: string) => {
          reads.push(file);
          return file === 'U:/fonts/FrutigerLTPro-Black.ttf' ? fr : (disk.get(file) ?? null);
        },
      },
    });
    const field = sampleField({ runs: [sampleRun({ face: 'FrutigerLTPro-Black', postScript: 'FrutigerLTPro-Black', characters: 'AB' })] });
    const doc = docWith([field]);
    await exportFontPayload(doc);
    expect(fontEnvironment().catalog.some((f) => f.postScript === 'FrutigerLTPro-Black')).toBe(false);
    stored = true;
    const fresh = await refreshFontCatalog(['U:/fonts/FrutigerLTPro-Black.ttf']);
    expect(fresh.some((f) => f.postScript === 'FrutigerLTPro-Black')).toBe(true);
    const payload = await exportFontPayload(doc);
    const hit = payload.faces.find((f) => f.info.postScript === 'FrutigerLTPro-Black');
    expect(hit && Array.from(hit.bytes)).toEqual(Array.from(fr));
  });
});
