import { describe, expect, it } from 'vitest';
import type { SymbolItem } from '../document';
import { checkLayerTree } from '../layers';
import { suggestedCopyName } from '../library';
import { emptyShape, rectangleShape } from '../shape';
import { symbolContent } from '../symbol';
import { readSvg, SVG_SYMBOL_NAME_LIMIT, type SvgDrawing } from './svgImport';
import { svgPlacement, symbolAllocator } from './svgPlacement';
import { placeSvgTexts } from './svgTextPlacement';
import { faceKey, type FontEnvironment } from '../text/fonts';
import { fakeFont } from '../text/fixtures';

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const drawingOf = (body: string): SvgDrawing => {
  const read = readSvg(`<svg ${NS} width="550" height="400">${body}</svg>`);
  if (!read.ok) throw new Error('não leu');
  return read.drawing;
};
const placementOf = (body: string, library: readonly SymbolItem[] = []) => {
  const drawing = drawingOf(body);
  return { drawing, ...svgPlacement(drawing, symbolAllocator(library, new Set()), 1_700_000_000) };
};
const MASK = '<mask id="m"><rect width="100" height="100" fill="#fff"/><circle cx="50" cy="50" r="20" fill="#000"/></mask>';

describe('svgPlacement', () => {
  it('svgPlacement: Graphic do use com uma camada, Graphic de máscara com Mask e mascarada travadas, instâncias por libraryInstanceElement', () => {
    const p = placementOf(`<defs><rect id="r" width="10" height="10" fill="#f00"/></defs>${MASK}<use href="#r" x="5"/><use href="#r" x="30" transform="scale(2)"/><rect x="60" y="10" width="80" height="80" fill="#00f" mask="url(#m)"/>`);
    expect(p.symbols.map((s) => [s.id, s.name, s.symbolType, s.modified])).toEqual([
      ['sym-1', 'r', 'graphic', 1_700_000_000],
      ['sym-2', 'm', 'graphic', 1_700_000_000],
    ]);
    // O Graphic de um use: uma camada com um keyframe, com um Drawing Object por forma.
    const use = p.symbols[0]!;
    expect(use.timeline).toMatchObject({ name: 'r' });
    expect(use.timeline.layers).toHaveLength(1);
    expect(use.timeline.layers[0]).toMatchObject({ name: 'Layer 1', layerType: 'normal', parentId: null, locked: false });
    expect(use.timeline.layers[0]!.keyframes).toHaveLength(1);
    const useKey = use.timeline.layers[0]!.keyframes[0]!;
    expect(useKey.start).toBe(0);
    expect(useKey.shape).toEqual(emptyShape());
    expect(useKey.elements).toHaveLength(1);
    expect(useKey.elements[0]).toMatchObject({ kind: 'group', drawingObject: true, elements: [] });
    expect(useKey.elements[0]!.matrix).toBeUndefined();
    // O Graphic da máscara: duas camadas travadas, de cima para baixo a Mask (a silhueta como forma solta) e a mascarada (o elemento).
    const mask = p.symbols[1]!;
    expect(mask.timeline.layers.map((l) => [l.name, l.layerType, l.locked, l.parentId])).toEqual([
      ['Layer 2', 'mask', true, null],
      ['Layer 1', 'masked', true, 'layer-2'],
    ]);
    expect(checkLayerTree(mask.timeline.layers)).toBeNull();
    expect(mask.timeline.layers[0]!.keyframes[0]!.shape).toBe(p.drawing.symbols[1]!.silhouette);
    expect(mask.timeline.layers[0]!.keyframes[0]!.elements).toEqual([]);
    expect(mask.timeline.layers[1]!.keyframes[0]!.shape).toEqual(emptyShape());
    expect(mask.timeline.layers[1]!.keyframes[0]!.elements).toHaveLength(1);
    expect(mask.timeline.layers[1]!.keyframes[0]!.elements[0]!.drawingObject).toBe(true);
    // O grupo do arquivo: forma vazia, sem matriz, com as instâncias (montadas como as do Import de imagem) na ordem do arquivo.
    const group = p.group!;
    expect(group).toMatchObject({ kind: 'group', shape: emptyShape() });
    expect(group.matrix).toBeUndefined();
    expect(group.elements.map((e) => e.instance?.symbolId)).toEqual(['sym-1', 'sym-1', 'sym-2']);
    expect(group.elements.every((e) => e.instance?.type === 'graphic')).toBe(true);
    // A instância tem o conteúdo do símbolo (os mesmos objetos), o pivô no centro da caixa e a matriz do item (a primeira só a translação).
    const [first, second, masked] = group.elements as [typeof group.elements[number], typeof group.elements[number], typeof group.elements[number]];
    expect(first.shape).toBe(symbolContent(use).shape);
    expect(first.elements).toBe(symbolContent(use).elements);
    expect(first.matrix).toMatchObject({ a: 1, d: 1, tx: 5, ty: 0 });
    expect(second.matrix).toMatchObject({ a: 2, d: 2, tx: 60, ty: 0 });
    expect(first.pivot).toBeDefined();
    // A instância da máscara não tem matriz; o conteúdo vem cortado pelo que a Mask guardou (a mascarada e a Mask num grupo masking).
    expect(masked.matrix).toBeUndefined();
    expect(masked.elements.map((e) => e.masking === true)).toEqual([true]);
    // Um Graphic dentro de outro: a instância de dentro é montada do Graphic já pronto.
    const nested = placementOf(`<defs><g id="g"><rect width="5" height="5"/></g></defs><symbol id="o" overflow="visible"><use href="#g"/><use href="#g" x="9"/></symbol><use href="#o"/>`);
    expect(nested.symbols.map((s) => s.name)).toEqual(['g', 'o']);
    const outer = nested.symbols[1]!.timeline.layers[0]!.keyframes[0]!.elements;
    expect(outer.map((e) => e.instance?.symbolId)).toEqual(['sym-1', 'sym-1']);
    expect(outer[0]!.elements).toBe(symbolContent(nested.symbols[0]!).elements);
    // Sem item (só symbol): nenhum grupo. Sem item nem símbolo: nada. Sem `now`, os Graphics ficam sem data.
    const only = placementOf('<symbol id="s"><rect width="5" height="5"/></symbol>');
    expect(only.group).toBeNull();
    expect(only.symbols.map((s) => s.name)).toEqual(['s']);
    expect(placementOf('<g/>').group).toBeNull();
    expect(placementOf('<g/>').symbols).toEqual([]);
    const undated = svgPlacement(drawingOf('<symbol id="s"><rect width="5" height="5"/></symbol>'), symbolAllocator([], new Set()));
    expect('modified' in undated.symbols[0]!).toBe(false);
    // Os ids continuam o maior da Library de antes.
    const after = placementOf('<symbol id="s"><rect width="5" height="5"/></symbol>', [{ id: 'sym-7', name: 'Antigo', symbolType: 'movieClip', timeline: { name: 'Antigo', layers: [] } }]);
    expect(after.symbols[0]!.id).toBe('sym-8');
    // Não muta o desenho recebido.
    expect(p.drawing.items.length).toBe(3);
  });

  it('nomes: o id limpo e cortado, Symbol N sem id, copy no repetido pela sequência do suggestedCopyName; ids de um contador', () => {
    const taken = new Set<string>(['raiz', 'pasta']);
    const alloc = symbolAllocator([], taken);
    // Espaços das pontas saem e os seguidos viram um.
    expect(alloc.name('  icone   azul  ')).toBe('icone azul');
    expect(taken.has('icone azul')).toBe(true);
    // Cortado em SVG_SYMBOL_NAME_LIMIT caracteres (sem espaço sobrando no fim).
    const long = alloc.name('x'.repeat(300));
    expect(long).toHaveLength(SVG_SYMBOL_NAME_LIMIT);
    expect(alloc.name(`${'y'.repeat(SVG_SYMBOL_NAME_LIMIT - 1)} zzz`)).toBe('y'.repeat(SVG_SYMBOL_NAME_LIMIT - 1));
    // Vazio (symbol sem id) é o próximo "Symbol N" livre.
    expect(alloc.name('')).toBe('Symbol 1');
    expect(alloc.name('   ')).toBe('Symbol 2');
    // O nome que a raiz já usa (sem maiúsculas) vira "<nome> copy", e os seguintes "copy 2", "copy 3".
    expect(alloc.name('Raiz')).toBe('Raiz copy');
    expect(alloc.name('raiz')).toBe('raiz copy 2');
    expect(alloc.name('RAIZ')).toBe('RAIZ copy 3');
    // "Pasta copy" ainda não existe: fica como veio; e o "pasta" que a raiz tem pula o "copy" que acabou de ser dado.
    expect(alloc.name('Pasta copy')).toBe('Pasta copy');
    expect(alloc.name('pasta')).toBe('pasta copy 2');
    // O nome que já é "x copy" e existe parte da base: o primeiro livre da sequência.
    expect(alloc.name('Pasta copy')).toBe('Pasta copy 3');
    // O mesmo resultado que o suggestedCopyName dá nome a nome, para uma sequência de pedidos repetidos.
    const reference = new Set<string>(['raiz', 'pasta']);
    const mine = symbolAllocator([], new Set(['raiz', 'pasta']));
    for (const wanted of ['a', 'a', 'A', 'a copy', 'b', 'a', 'B', 'b copy 2', 'b', 'c copy', 'c', 'c', 'raiz', 'pasta', 'Raiz']) {
      const expected = reference.has(wanted.toLowerCase()) ? suggestedCopyName(wanted, reference) : wanted;
      reference.add(expected.toLowerCase());
      expect(mine.name(wanted), wanted).toBe(expected);
    }
    // Os ids vêm de um contador que começa depois do maior da Library de antes.
    const ids = symbolAllocator([{ id: 'sym-3', name: 'A', symbolType: 'graphic', timeline: { name: 'A', layers: [] } }, { id: 'outro', name: 'B', symbolType: 'graphic', timeline: { name: 'B', layers: [] } }], new Set());
    expect([ids.nextId(), ids.nextId(), ids.nextId()]).toEqual(['sym-4', 'sym-5', 'sym-6']);
    expect(symbolAllocator([], new Set()).nextId()).toBe('sym-1');
    // No Import: o id do alvo vira o nome do Graphic; repetido (a máscara por elemento) ganha copy.
    const p = placementOf(`<symbol id="a b  c"><rect width="5" height="5"/></symbol><symbol><rect width="5" height="5"/></symbol>${MASK}<rect width="30" height="30" mask="url(#m)"/><rect x="50" width="30" height="30" mask="url(#m)"/>`);
    expect(p.symbols.map((s) => s.name)).toEqual(['m', 'm copy', 'a b c', 'Symbol 1']);
  });

  it('5000 elementos mascarados pela mesma mask: nomes m, m copy, m copy 2… em tempo linear', () => {
    const shape = rectangleShape({ left: 0, top: 0, right: 5, bottom: 5 }, { color: '#ff0000' }, null);
    const N = 5000;
    const drawing: SvgDrawing = {
      items: Array.from({ length: N }, (_, k) => ({ kind: 'instance', symbol: k, matrix: null })),
      symbols: Array.from({ length: N }, () => ({ name: 'm', kind: 'mask' as const, items: [{ kind: 'shape' as const, shape }], silhouette: shape })),
      objects: [],
      notes: [],
    };
    const started = Date.now();
    const placement = svgPlacement(drawing, symbolAllocator([], new Set()), 1);
    const ms = Date.now() - started;
    const names = placement.symbols.map((s) => s.name);
    expect(names.slice(0, 4)).toEqual(['m', 'm copy', 'm copy 2', 'm copy 3']);
    expect(names.at(-1)).toBe(`m copy ${N - 1}`);
    expect(new Set(names).size).toBe(N);
    expect(new Set(placement.symbols.map((s) => s.id)).size).toBe(N);
    expect(placement.group!.elements).toHaveLength(N);
    expect(ms).toBeLessThan(2000);
    // Mil Graphics de mesmo nome já na Library: o contador não recomeça por pedido.
    const crowded = new Set<string>(['m']);
    const alloc = symbolAllocator([], crowded);
    const t0 = Date.now();
    for (let k = 0; k < 20_000; k++) alloc.name('m');
    expect(crowded.size).toBe(20_001);
    expect(Date.now() - t0).toBeLessThan(2000);
  });
});

describe('svgPlacement com texto', () => {
  const arial = fakeFont({ advances: { 32: 300, 111: 600, 105: 600 } });
  const info = { ...arial.info, file: 'Arial.ttf', family: 'Arial', postScript: 'ArialMT' };
  const fonts: FontEnvironment = { catalog: [info], files: new Map([[faceKey(info), { ...arial, info }]]), mapping: [], defaultFont: '_sans' };
  const placed = (body: string) => {
    const drawing = placeSvgTexts(drawingOf(body), fonts);
    return { drawing, ...svgPlacement(drawing, symbolAllocator([], new Set()), 1_700_000_000) };
  };

  it('svgPlacement: os campos de cada item text vão para o grupo do arquivo e para o keyframe do Graphic, na ordem', () => {
    const p = placed('<defs><text id="t" font-family="Arial" x="3" y="4">oi</text></defs><rect width="9" height="9"/><text font-family="Arial" x="10" y="50" font-size="20">oi<tspan x="80" y="90">oi</tspan></text><use href="#t"/><use href="#t" x="50"/>');
    // O grupo do arquivo: o Drawing Object, os dois campos do text (um por pedaço) e as duas instâncias do Graphic, na ordem do arquivo.
    const group = p.group!;
    expect(group.elements.map((e) => (e.drawingObject ? 'drawing' : e.text ? 'text' : e.instance ? 'instance' : '?'))).toEqual(['drawing', 'text', 'text', 'instance', 'instance']);
    expect(group.elements[1]!.text!.runs[0]!.characters).toBe('oi');
    expect(group.elements[2]!.matrix).toBeDefined();
    // O Graphic do use: uma camada, um keyframe, com o campo dentro.
    expect(p.symbols).toHaveLength(1);
    const key = p.symbols[0]!.timeline.layers[0]!.keyframes[0]!;
    expect(key.elements.map((e) => !!e.text)).toEqual([true]);
    // A instância leva o conteúdo do símbolo (com o campo).
    expect(symbolContent(p.symbols[0]!).elements).toHaveLength(1);
  });

  it('svgPlacement: o item text sem os campos (sem colocação) não vira nada, e um arquivo só com ele não dá grupo', () => {
    const raw = drawingOf('<rect width="9" height="9"/><text font-family="Arial">oi</text>');
    const unplaced = svgPlacement(raw, symbolAllocator([], new Set()), 1);
    expect(unplaced.group!.elements).toHaveLength(1);
    const only = svgPlacement(drawingOf('<text font-family="Arial">oi</text>'), symbolAllocator([], new Set()), 1);
    expect(only.group).toBeNull();
    // Colocado, o mesmo arquivo dá o grupo com o campo.
    expect(placed('<text font-family="Arial">oi</text>').group!.elements.map((e) => !!e.text)).toEqual([true]);
  });
});
