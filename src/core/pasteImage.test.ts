// Ctrl+V de imagem copiada em outro programa: origem, nome, lugar, recusa da imagem grande e o plano inteiro.
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { BitmapItem, Doc, MediaItem } from './document';
import { blankKeyframe, createDocument, frameContentAt } from './document';
import { enterNewGroupScope, focusDocument, unfocusDocument } from './editInPlace';
import { importCompression, planImport, rgbaToLossless, type ImportedFile, type ImportedFrame } from './importMedia';
import { stageParts, type PlacedSelection } from './selection';
import { classifyPastedImage, PASTED_PNG_NAME, pastedBitmapName, pastedImageOffset, pastedImageOrigin, planPasteImage, type PastedImage, type PastedImageOrigin } from './pasteImage';
import { emptyClipboard, type StageClipboardState } from './stageClipboard';
import { findSymbol } from './symbol';
import { enterSymbolIsolated, unSymbolView, type SymbolSession } from './symbolEdit';
import type { FramesStageState } from './frames';
import { buildSymbolScene } from './symbolScenario';
import { shapeBounds } from './shape';
import { groupBounds } from './group';

function deepFreeze<T>(o: T, seen = new Set<unknown>()): T {
  if (o && typeof o === 'object' && !seen.has(o)) {
    seen.add(o);
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v, seen);
  }
  return o;
}

const be32 = (n: number): number[] => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const pngHeader = (w: number, h: number): Uint8Array => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...be32(13), 0x49, 0x48, 0x44, 0x52, ...be32(w), ...be32(h), 8, 6, 0, 0, 0]);

const rgba = (w: number, h: number, alpha = 255): Uint8Array => {
  const d = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) d.set([(i * 7) & 255, (i * 13) & 255, (i * 29) & 255, alpha], i * 4);
  return d;
};
const frameOf = (w: number, h: number, alpha = 255): ImportedFrame => {
  const { raw, hasAlpha } = rgbaToLossless({ width: w, height: h, data: rgba(w, h, alpha) });
  return { width: w, height: h, data: { format: 'lossless', hasAlpha, zlib: new Uint8Array(deflateSync(raw)) } };
};
const imageOf = (origin: PastedImageOrigin, w = 41, h = 31, alpha = 255): PastedImage => ({ origin, frame: frameOf(w, h, alpha) });
const zlibLength = (f: ImportedFrame): number => (f.data.format === 'lossless' ? f.data.zlib.length : 0);

const stateOf = (view: Doc = createDocument(), over: Partial<StageClipboardState> = {}): StageClipboardState => ({ view, selection: null, layer: 0, frame: 0, inScope: false, ...over });
const bitmaps = (doc: Doc): BitmapItem[] => (doc.media ?? []).filter((m): m is BitmapItem => m.kind === 'bitmap');
const els = (doc: Doc, frame = 0, layer = 0) => frameContentAt(doc, layer, frame)!.elements;
const plan = (s: StageClipboardState, image: PastedImage, center: [number, number] | null = [275, 200]) => planPasteImage(s, image, { center });
const must = (p: ReturnType<typeof plan>) => {
  if (!p) throw new Error('sem plano');
  return p;
};
const withMedia = (doc: Doc, media: MediaItem[]): Doc => ({ ...doc, media });
const bmp = (id: string, name: string, extra: Partial<BitmapItem> = {}): BitmapItem => ({
  kind: 'bitmap',
  id,
  name,
  width: 1,
  height: 1,
  compression: 'lossless',
  data: { format: 'lossless', hasAlpha: false, zlib: new Uint8Array([1]) },
  ...extra,
});

describe('pastedImageOrigin', () => {
  it("pastedImageOrigin: só image/png é 'dib', com outro tipo é 'png'", () => {
    expect(pastedImageOrigin(['image/png'])).toBe('dib');
    expect(pastedImageOrigin(['text/html', 'image/png'])).toBe('png');
    expect(pastedImageOrigin(['image/png', 'application/x-chromium-x'])).toBe('png');
    expect(pastedImageOrigin(['image/png', 'image/png'])).toBe('dib');
  });
});

describe('nome', () => {
  it('flush0.png repetido sem conflito', () => {
    const doc = createDocument();
    expect(pastedBitmapName(doc, 'png')).toBe(PASTED_PNG_NAME);
    expect(pastedBitmapName(withMedia(doc, [bmp('media-1', 'flush0.png')]), 'png')).toBe('flush0.png');
    const one = must(plan(stateOf(), imageOf('png')));
    const two = must(plan(stateOf(one.doc), imageOf('png')));
    expect(bitmaps(two.doc).map((b) => b.name)).toEqual(['flush0.png', 'flush0.png']);
    expect(new Set(bitmaps(two.doc).map((b) => b.id)).size).toBe(2);
  });

  it('Bitmap N conta só bitmaps e pula nome usado', () => {
    const doc = createDocument();
    expect(pastedBitmapName(doc, 'dib')).toBe('Bitmap 1');
    // a pasta e o Graphic não contam.
    const sym = (name: string) => ({ id: 'sym-1', name, symbolType: 'graphic', timeline: { name, layers: [] } }) as never;
    expect(pastedBitmapName({ ...doc, libraryFolders: [{ id: 'fld-1', name: 'Pasta' }], library: [sym('Sim')] }, 'dib')).toBe('Bitmap 1');
    expect(pastedBitmapName(withMedia(doc, [bmp('media-1', 'Bitmap 1')]), 'dib')).toBe('Bitmap 2');
    // sobrou só "Bitmap 2" (um bitmap): N = 2 está usado, o próximo livre é 3.
    expect(pastedBitmapName(withMedia(doc, [bmp('media-2', 'Bitmap 2')]), 'dib')).toBe('Bitmap 3');
    expect(pastedBitmapName(withMedia(doc, [bmp('media-2', 'Bitmap 2'), bmp('media-3', 'Bitmap 3')]), 'dib')).toBe('Bitmap 4');
    // Sem maiúsculas; bitmap em pasta conta no N, mas só a raiz ocupa o nome.
    expect(pastedBitmapName(withMedia(doc, [bmp('media-2', 'bitmap 2')]), 'dib')).toBe('Bitmap 3');
    expect(pastedBitmapName(withMedia(doc, [bmp('media-1', 'x', { folder: 'fld-1' })]), 'dib')).toBe('Bitmap 2');
    expect(pastedBitmapName(withMedia(doc, [bmp('media-1', 'Bitmap 2', { folder: 'fld-1' })]), 'dib')).toBe('Bitmap 2');
    // Um nome da raiz que não é mídia (símbolo) também ocupa.
    expect(pastedBitmapName({ ...doc, library: [sym('Bitmap 1')] }, 'dib')).toBe('Bitmap 2');
  });
});

describe('lugar', () => {
  const stage = { width: 550, height: 400 };
  it('centro da caixa no centro visível; eixo maior que o palco vai a 0', () => {
    expect(pastedImageOffset(41, 31, [275, 200], stage)).toEqual([254.5, 184.5]);
    expect(pastedImageOffset(41, 31, [275, 200.45], stage)).toEqual([254.5, 184.95]);
    expect(pastedImageOffset(561, 101, [275, 200], stage)).toEqual([0, 149.5]);
    expect(pastedImageOffset(301, 901, [275, 200], stage)).toEqual([124.5, 0]);
    expect(pastedImageOffset(801, 501, [275, 200], stage)).toEqual([0, 0]);
    // Estrito: do tamanho do palco ainda centra.
    expect(pastedImageOffset(550, 100, [300, 200], stage)).toEqual([25, 150]);
  });
});

describe('classifyPastedImage', () => {
  it('classifyPastedImage: IHDR 10001×10000 é unreadable sem decodificar; vazio e cabeçalho ruim também', () => {
    expect(classifyPastedImage(pngHeader(41, 31))).toEqual({ kind: 'image', width: 41, height: 31 });
    expect(classifyPastedImage(pngHeader(10000, 10000))).toEqual({ kind: 'image', width: 10000, height: 10000 });
    expect(classifyPastedImage(pngHeader(10001, 10000)).kind).toBe('unreadable');
    expect(classifyPastedImage(new Uint8Array(0)).kind).toBe('unreadable');
    expect(classifyPastedImage(new Uint8Array([1, 2, 3, 4])).kind).toBe('unreadable');
    expect(classifyPastedImage(pngHeader(0, 5)).kind).toBe('unreadable');
    // BMP nunca vem da área de transferência: só o PNG vale.
    expect(classifyPastedImage(new Uint8Array([0x42, 0x4d, ...new Array(30).fill(0)])).kind).toBe('unreadable');
  });
});

describe('classifyPastedImage: o lado', () => {
  it('classifyPastedImage: lado acima de 65 535 px é unreadable sem decodificar; com 65 535 entra', () => {
    expect(classifyPastedImage(pngHeader(65535, 1))).toEqual({ kind: 'image', width: 65535, height: 1 });
    expect(classifyPastedImage(pngHeader(1, 65535))).toEqual({ kind: 'image', width: 1, height: 65535 });
    expect(classifyPastedImage(pngHeader(65536, 1)).kind).toBe('unreadable');
    expect(classifyPastedImage(pngHeader(1, 65536)).kind).toBe('unreadable');
  });
});

const ovalScene = () => buildSymbolScene([['oval', [50, 50, 150, 120], '#ff0000', '#000000'], ['click', [100, 85]]]);

describe('planPasteImage', () => {
  it('item na raiz, sem smoothing, sourcePath nem modified; compressão do Import no png e Photo no dib', () => {
    const small = imageOf('png', 41, 31);
    const p = must(plan(stateOf(), small));
    expect(p.action).toBe('edit.pasteInCenter');
    expect(p.current).toBeNull();
    expect(p.clipboard).toBeUndefined();
    const item = bitmaps(p.doc)[0]!;
    expect(item).toMatchObject({ kind: 'bitmap', name: 'flush0.png', width: 41, height: 31 });
    for (const k of ['folder', 'sourcePath', 'modified', 'smoothing', 'quality', 'deblocking']) expect(item, k).not.toHaveProperty(k);
    expect(item.compression).toBe(importCompression('png', 41, 31, zlibLength(small.frame)));
    expect(item.data).toBe(small.frame.data);
    // A conta do Import decide Photo ou Lossless também aqui.
    for (const [w, h] of [[64, 64], [256, 20]] as const) {
      const big = imageOf('png', w, h);
      expect(bitmaps(must(plan(stateOf(), big)).doc)[0]!.compression, `${w}x${h}`).toBe(importCompression('png', w, h, zlibLength(big.frame)));
    }
    // DIB: Photo sempre, mesmo 41×31 que o PNG daria Lossless.
    const dib = must(plan(stateOf(), { origin: 'dib', frame: small.frame }));
    expect(bitmaps(dib.doc)[0]).toMatchObject({ name: 'Bitmap 1', compression: 'photo' });
    expect(item.compression).toBe('lossless');
  });

  it('instância no topo, só ela selecionada; a forma selecionada antes é solta e fica', () => {
    const scene = ovalScene();
    const before = els(scene.doc).length;
    const p = must(plan(stateOf(scene.doc, { selection: scene.selection }), imageOf('png', 41, 31)));
    const list = els(p.doc);
    expect(list).toHaveLength(before + 1);
    const inst = list.at(-1)!;
    expect(inst.bitmap!.mediaId).toBe(bitmaps(p.doc)[0]!.id);
    expect(groupBounds(inst)).toMatchObject({ minX: 254.5, minY: 184.5, maxX: 295.5, maxY: 215.5 });
    const parts = stageParts(p.selection);
    expect(parts).toHaveLength(1);
    expect(parts[0]!.selection.groups).toEqual([list.length - 1]);
    expect(parts[0]!.selection.lifted.floating.edges).toHaveLength(0);
    // A forma que estava selecionada voltou ao quadro.
    expect(shapeBounds(frameContentAt(p.doc, 0, 0)!.shape)).toEqual({ minX: 50, minY: 50, maxX: 150, maxY: 120 });
    expect(p.selection).toMatchObject({ layer: 0, frame: 0 });
  });

  it('eixo maior que o palco vai a 0 e a matriz some quando o deslocamento é nulo', () => {
    const wide = must(plan(stateOf(), imageOf('png', 561, 101)));
    expect(els(wide.doc)[0]!.matrix).toMatchObject({ tx: 0, ty: 149.5 });
    const both = must(plan(stateOf(), imageOf('png', 801, 501)));
    expect(els(both.doc)[0]!.matrix).toBeUndefined();
  });

  it('center null: null', () => {
    expect(plan(stateOf(), imageOf('png'), null)).toBeNull();
  });
});

describe('pixels', () => {
  it('o item colado tem os mesmos dados e a mesma compressão que o planImport do mesmo PNG', () => {
    const frame = frameOf(41, 31, 200);
    const file: ImportedFile = { kind: 'image', name: 'flush0.png', path: '', format: 'png', frames: [frame] };
    const imp = planImport({ view: createDocument(), selection: null, layer: 0, frame: 0, inScope: false }, [file], { target: 'library', center: null, sequence: false, now: 0 });
    if (!imp || imp.kind !== 'step') throw new Error('sem plano do Import');
    const imported = bitmaps(imp.doc)[0]!;
    const pasted = bitmaps(must(plan(stateOf(), { origin: 'png', frame })).doc)[0]!;
    expect(pasted.data).toEqual(imported.data);
    expect(pasted.compression).toBe(imported.compression);
  });

  it('hasAlpha do PNG com alfa entra no item', () => {
    expect(bitmaps(must(plan(stateOf(), imageOf('png', 41, 31, 100))).doc)[0]!.data).toMatchObject({ format: 'lossless', hasAlpha: true });
    expect(bitmaps(must(plan(stateOf(), imageOf('png', 41, 31, 255))).doc)[0]!.data).toMatchObject({ format: 'lossless', hasAlpha: false });
  });
});

describe('a área interna', () => {
  it('planPasteImage não lê nem muda a área interna (StageClipboard)', () => {
    const clip = deepFreeze(emptyClipboard(3));
    const p = must(plan(stateOf(), imageOf('png')));
    expect(p.clipboard).toBeUndefined();
    expect(clip).toEqual(emptyClipboard(3));
  });
});

describe('regras do Paste', () => {
  const withLayer = (over: object): Doc => {
    const base = createDocument();
    return { ...base, timelines: [{ ...base.timelines[0]!, layers: [{ ...base.timelines[0]!.layers[0]!, ...over }] }] };
  };

  it('camada travada, escondida, pasta, quadro além do fim e quadro interpolado: null', () => {
    expect(plan(stateOf(withLayer({ locked: true })), imageOf('png'))).toBeNull();
    expect(plan(stateOf(withLayer({ visible: false })), imageOf('png'))).toBeNull();
    expect(plan(stateOf(withLayer({ layerType: 'folder' })), imageOf('png'))).toBeNull();
    expect(plan(stateOf(createDocument(), { frame: 3 }), imageOf('png'))).toBeNull();
    const tween = withLayer({ keyframes: [{ ...blankKeyframe(0, 10), tween: 'classic' }, blankKeyframe(10)] });
    expect(plan(stateOf(tween, { frame: 4 }), imageOf('png'))).toBeNull();
  });

  it('seleção de vários quadros: null', () => {
    const scene = ovalScene();
    const multi: PlacedSelection = { ...scene.selection!, keyFrame: 2 };
    expect(plan(stateOf(scene.doc, { selection: multi }), imageOf('png'))).toBeNull();
  });

  it('na edição no lugar de um grupo o bitmap entra no grupo', () => {
    const entered = enterNewGroupScope(createDocument(), null, { layer: 0, frame: 0 })!;
    const view = focusDocument(entered.doc, entered.scope);
    const p = must(plan(stateOf(view, { inScope: true }), imageOf('png', 41, 31)));
    const back = unfocusDocument(entered.doc, entered.scope, p.doc);
    expect(bitmaps(back).map((b) => b.name)).toEqual(['flush0.png']);
    expect(focusDocument(back, entered.scope).timelines[0]!.layers[0]!.keyframes[0]!.elements.some((e) => e.bitmap)).toBe(true);
  });

  it('na edição de símbolo entra no símbolo, item na Library do documento', () => {
    const scene = buildSymbolScene([['oval', [60, 60, 180, 150], '#ff0000', '#000000'], ['selectrect', [50, 50, 190, 160]], ['symbol', 'graphic', '', 'top left']]);
    const state: FramesStageState = { doc: scene.doc, selection: scene.selection, subselection: null, pen: null, scope: null, layers: scene.layers, parked: [], frame: 0, cells: null };
    const session: SymbolSession = { root: scene.doc, levels: [], state, memory: new Map() };
    const entered = enterSymbolIsolated(session, 'sym-1', 1)!;
    const p = must(plan(stateOf(entered.state.doc), imageOf('png', 41, 31)));
    const root = unSymbolView(entered.root, entered.levels, p.doc);
    expect(bitmaps(root).map((b) => b.name)).toEqual(['flush0.png']);
    expect(findSymbol(root, 'sym-1')!.timeline.layers[0]!.keyframes[0]!.elements.some((e) => e.bitmap)).toBe(true);
  });

  it('plano com action edit.pasteInCenter; o documento de antes continua com a Library antiga (deepFreeze)', () => {
    const scene = ovalScene();
    const s = deepFreeze(stateOf(scene.doc, { selection: scene.selection }));
    const p = must(plan(s, imageOf('png')));
    expect(p.action).toBe('edit.pasteInCenter');
    expect(bitmaps(s.view)).toHaveLength(0);
    expect(p.doc).not.toBe(s.view);
  });
});
