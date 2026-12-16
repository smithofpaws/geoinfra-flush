// A hachura no .nfl: a pronta com cor e matriz, a de símbolo, o símbolo Hatch, a versão do arquivo e o arquivo danificado.
import { describe, expect, it } from 'vitest';
import { IDENTITY } from './affine';
import { createDocument, setFrameContent, type Doc, type GroupElement, type SymbolItem } from './document';
import { NFL_VERSION, parseDocument, serializeDocument } from './nfl';
import { hatchFill, rectangleShape, withBitmapRecolor, type Fill, type Shape } from './shape';

const RECOLOR = { faded: true } as const;
const MATRIX = { a: 1.5, b: 0.25, c: -0.25, d: 1.5, tx: 12.5, ty: -3.05 };
const grid = hatchFill({ source: { preset: 'grid' }, matrix: MATRIX, color: '#336699' });
const bySymbol = hatchFill({ source: { symbolId: 'symbol-1' }, matrix: IDENTITY });
const rect = (fill: Fill, x = 0): Shape => rectangleShape({ left: x, top: 0, right: x + 40, bottom: 30 }, fill, { color: '#000000', thickness: 1 });

/** O Hatch "Xadrez" na Library e um quadro com duas formas pintadas com hachura (uma pronta e a do símbolo) e um grupo com a do símbolo. */
function hatchDoc(): Doc {
  const base = createDocument('t.nfl');
  const layer = base.timelines[0]!.layers[0]!;
  const tile: SymbolItem = {
    id: 'symbol-1',
    name: 'Xadrez',
    symbolType: 'graphic',
    hatch: true,
    timeline: { name: 'Xadrez', layers: [{ ...layer, keyframes: [{ ...layer.keyframes[0]!, shape: rectangleShape({ left: 0, top: 0, right: 8, bottom: 8 }, { color: '#00aa00' }, null) }] }] },
  };
  const group: GroupElement = { kind: 'group', shape: rect(bySymbol, 200), elements: [] };
  const loose = { edges: [...rect(grid).edges, ...rect(bySymbol, 100).edges] };
  return { ...setFrameContent(base, 0, 0, { shape: loose, elements: [group] }), library: [tile] };
}

const read = (text: string): Doc => {
  const r = parseDocument(text, 't.nfl');
  if (!r.ok) throw new Error(r.error.message);
  return r.doc;
};

const hatchesOf = (doc: Doc) => doc.timelines[0]!.layers[0]!.keyframes[0]!.shape.edges.flatMap((e) => [e.left, e.right]).flatMap((f) => (f?.hatch ? [f.hatch] : []));

describe('hachura no .nfl', () => {
  it('hachura pronta com cor e matriz grava e reabre igual', () => {
    const doc = hatchDoc();
    const text = serializeDocument(doc);
    const back = read(text);
    expect(back).toEqual(doc);
    expect(hatchesOf(back).find((h) => 'preset' in h.source)).toEqual({ source: { preset: 'grid' }, matrix: MATRIX, color: '#336699' });
    expect(serializeDocument(back)).toBe(text);
    // No arquivo: o nome da pronta, a matriz em seis números e a cor; o preenchimento leva a amostra transparente.
    const edge = JSON.parse(text).timelines[0].layers[0].keyframes[0].edges.find((e: any) => e.left?.hatch?.preset || e.right?.hatch?.preset);
    const fill = edge.left?.hatch ? edge.left : edge.right;
    expect(fill.hatch).toEqual({ preset: 'grid', matrix: [1.5, 0.25, -0.25, 1.5, 12.5, -3.05], color: '#336699' });
    expect(fill.color).toBe('#00000000');
  });

  it('hachura de símbolo e o símbolo Hatch gravam e reabrem igual', () => {
    const doc = hatchDoc();
    const back = read(serializeDocument(doc));
    expect(back.library![0]!.hatch).toBe(true);
    expect(back.library![0]!.symbolType).toBe('graphic');
    const symbolHatches = hatchesOf(back).filter((h) => 'symbolId' in h.source);
    expect(symbolHatches.length).toBeGreaterThan(0);
    expect(symbolHatches.every((h) => 'symbolId' in h.source && h.source.symbolId === 'symbol-1' && !('color' in h))).toBe(true);
    // O grupo guarda a dele; o JSON do símbolo leva `hatch: true`; um símbolo comum não leva a chave.
    expect(back.timelines[0]!.layers[0]!.keyframes[0]!.elements[0]!.shape.edges.some((e) => e.left?.hatch || e.right?.hatch)).toBe(true);
    const json = JSON.parse(serializeDocument(doc));
    expect(json.library[0].hatch).toBe(true);
    const plain = JSON.parse(serializeDocument({ ...doc, library: [{ ...doc.library![0]!, hatch: undefined }] }));
    expect('hatch' in plain.library[0]).toBe(false);
  });

  it('o recolor não vai para o arquivo', () => {
    const doc = hatchDoc();
    const painted = setFrameContent(doc, 0, 0, { shape: rect(grid), elements: [] });
    const content = painted.timelines[0]!.layers[0]!.keyframes[0]!;
    const tinted: Doc = setFrameContent(doc, 0, 0, { shape: withBitmapRecolor(content.shape, RECOLOR), elements: [] });
    expect(hatchesOf(tinted).every((h) => h.recolor !== undefined)).toBe(true);
    const text = serializeDocument(tinted);
    expect(text).not.toContain('recolor');
    expect(hatchesOf(read(text)).every((h) => !('recolor' in h))).toBe(true);
  });

  it('documento com hachura grava a versão 4 e sem hachura a de antes', () => {
    expect(NFL_VERSION).toBe(4);
    const withFill = JSON.parse(serializeDocument(hatchDoc()));
    expect(withFill.version).toBe(4);
    // Só o símbolo Hatch (sem nenhum preenchimento) também pede a 4; só o preenchimento, sem o símbolo, também.
    const onlySymbol = JSON.parse(serializeDocument({ ...createDocument('t.nfl'), library: hatchDoc().library }));
    expect(onlySymbol.version).toBe(4);
    const onlyFill = JSON.parse(serializeDocument(setFrameContent(createDocument('t.nfl'), 0, 0, { shape: rect(grid), elements: [] })));
    expect(onlyFill.version).toBe(4);
    // Sem hachura: a versão de antes, e o arquivo abre.
    expect(JSON.parse(serializeDocument(createDocument('t.nfl'))).version).toBe(1);
    const plainSymbol: SymbolItem = { ...hatchDoc().library![0]!, hatch: undefined };
    expect(JSON.parse(serializeDocument({ ...createDocument('t.nfl'), library: [plainSymbol] })).version).toBe(1);
    // A hachura dentro de um símbolo comum também conta.
    const inside: Doc = { ...createDocument('t.nfl'), library: [{ ...plainSymbol, timeline: { ...plainSymbol.timeline, layers: [{ ...plainSymbol.timeline.layers[0]!, keyframes: [{ ...plainSymbol.timeline.layers[0]!.keyframes[0]!, shape: rect(grid) }] }] } }] };
    expect(JSON.parse(serializeDocument(inside)).version).toBe(4);
    // Um leitor de versão 3 recusaria: o arquivo diz 4 e o leitor deste programa abre o 4 e recusa o 5.
    const text = serializeDocument(hatchDoc()).replace('"version": 4', '"version": 5');
    const r = parseDocument(text, 't.nfl');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('newer-version');
  });

  const damaged = (edit: (root: any) => void): string => {
    const root = JSON.parse(serializeDocument(hatchDoc()));
    edit(root);
    const r = parseDocument(JSON.stringify(root), 'x.nfl');
    if (r.ok) throw new Error('abriu');
    expect(r.error.code).toBe('invalid-content');
    return r.error.message;
  };
  const firstFill = (root: any, preset: boolean) => {
    const e = root.timelines[0].layers[0].keyframes[0].edges.find((x: any) => (preset ? x.left?.hatch?.preset || x.right?.hatch?.preset : x.left?.hatch?.symbol || x.right?.hatch?.symbol));
    return e.left?.hatch ? e.left : e.right;
  };

  it('pronta desconhecida, símbolo vazio e hachura com gradiente são arquivo danificado', () => {
    expect(damaged((r) => (firstFill(r, true).hatch.preset = 'xadrez'))).toContain('hatch.preset');
    expect(damaged((r) => (firstFill(r, false).hatch.symbol = ''))).toContain('hatch.symbol');
    expect(damaged((r) => (firstFill(r, true).gradient = { type: 'linear' }))).toContain('cannot be combined with a gradient');
    expect(damaged((r) => (firstFill(r, true).bitmap = { mediaId: 'media-1', matrix: [1, 0, 0, 1, 0, 0] }))).toContain('cannot be combined with a bitmap');
    // As duas fontes, nenhuma, a matriz fora do formato e a cor no símbolo.
    expect(damaged((r) => (firstFill(r, true).hatch.symbol = 'symbol-1'))).toContain('must name a preset or a symbol');
    expect(damaged((r) => delete firstFill(r, true).hatch.preset)).toContain('must name a preset or a symbol');
    expect(damaged((r) => (firstFill(r, true).hatch.matrix = [1, 2, 3]))).toContain('hatch.matrix');
    expect(damaged((r) => (firstFill(r, false).hatch.color = '#ff0000'))).toContain('only a preset has a color');
    // O traço não leva hachura; a marca do símbolo só vale true e num Graphic.
    expect(damaged((r) => (r.timelines[0].layers[0].keyframes[0].edges.find((x: any) => x.stroke).stroke.hatch = { preset: 'dots', matrix: [1, 0, 0, 1, 0, 0] }))).toContain('a stroke cannot be painted with a hatch');
    expect(damaged((r) => (r.library[0].hatch = false))).toContain('library[0].hatch');
    expect(damaged((r) => (r.library[0].type = 'movieClip'))).toContain('library[0].hatch');
  });

  it('um símbolo que a hachura cita e não existe abre e desenha vermelho depois', () => {
    const doc = hatchDoc();
    const ghost: Doc = { ...doc, library: undefined };
    const back = read(serializeDocument(ghost));
    expect(back.library).toBeUndefined();
    expect(hatchesOf(back).some((h) => 'symbolId' in h.source && h.source.symbolId === 'symbol-1')).toBe(true);
  });
});
