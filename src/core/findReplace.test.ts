// Find and Replace: as regras de unidade do achado, a ordem, a troca e a sessão de busca, com documentos montados à mão. A comparação com o original
// (a cena fnr-scene.fla e os dumps) está no teste de findReplace.
import { describe, expect, it } from 'vitest';
import { bitmapElement } from './bitmap';
import {
  blankKeyframe,
  createDocument,
  createLayer,
  type BitmapItem,
  type Doc,
  type GroupElement,
  type Layer,
  type SymbolItem,
  type Timeline,
} from './document';
import {
  EMPTY_FIND_SESSION,
  FACTORY_FIND_PANEL,
  FIND_FOR_ITEMS,
  compareHits,
  findAllCommand,
  findHits,
  findNextCommand,
  findOptions,
  findStop,
  hitRow,
  hitSelection,
  panelForDocument,
  replaceAllCommand,
  replaceCommand,
  replaceHit,
  replaceStepAction,
  sessionOnReopen,
  settleForSearch,
  usedSymbols,
  type FindHit,
  type FindOptions,
  type FindQuery,
  type ReplaceStep,
} from './findReplace';
import { singleLayer } from './layers';
import { moveStageSelection } from './multiLayer';
import { initialTrack, insertScene, leaveScene, sceneView } from './scenes';
import { emptyShape, mergeShapes, rectangleShape, shapeBounds, type Shape } from './shape';
import { resolveInstances } from './symbol';
import { enterSymbolIsolated, type SymbolSession } from './symbolEdit';
import type { FramesStageState } from './frames';
import { buildSymbolScene } from './symbolScenario';

const sq = (x: number, y: number, size: number, fill: string | null, stroke: string | null = null): Shape =>
  rectangleShape({ left: x, top: y, right: x + size, bottom: y + size }, fill ? { color: fill } : null, stroke ? { color: stroke, thickness: 1 } : null);
const layerWith = (name: string, shape: Shape = emptyShape(), elements: GroupElement[] = [], extra: Partial<Layer> = {}): Layer => ({
  ...createLayer(1),
  id: `id-${name}`,
  name,
  keyframes: [{ ...blankKeyframe(0, 3), shape, elements }],
  ...extra,
});
const scene = (name: string, ...layers: Layer[]): Timeline => ({ name, layers });
const group = (shape: Shape, elements: GroupElement[] = [], extra: Partial<GroupElement> = {}): GroupElement => ({ kind: 'group', shape, elements, ...extra });
const instance = (symbolId: string, extra: Partial<GroupElement> = {}): GroupElement => ({ kind: 'group', shape: emptyShape(), elements: [], instance: { symbolId, type: 'graphic' }, ...extra });
const symbol = (id: string, name: string, shape: Shape, elements: GroupElement[] = []): SymbolItem => ({ id, name, symbolType: 'graphic', timeline: scene(name, layerWith('Layer 1', shape, elements)) });
const make = (timelines: Timeline[], library: SymbolItem[] = [], media: BitmapItem[] = []): Doc =>
  resolveInstances({ ...createDocument(), timelines, ...(library.length ? { library } : {}), ...(media.length ? { media } : {}) });
const bitmapItem = (id: string, name: string): BitmapItem => ({ kind: 'bitmap', id, name, width: 4, height: 4, compression: 'lossless', data: { format: 'lossless', hasAlpha: false, zlib: new Uint8Array() } });

const colorQuery = (color: string, fills = true, strokes = true): FindQuery => ({ kind: 'color', color, fills, strokes });
const optsOf = (query: FindOptions['query'], replacement: FindOptions['replacement'] = null, searchIn: FindOptions['searchIn'] = 'document', scene = 0): FindOptions => ({ query, replacement, searchIn, scene });
const toBlue = optsOf(colorQuery('#ff0000'), { kind: 'color', color: '#0000ff' });
const steps = (r: { effect: unknown }) => (r.effect as { steps: ReplaceStep[] }).steps;

describe('painel', () => {
  it('FIND_FOR_ITEMS na ordem do original, Text, Font, Color, Symbol e Bitmap ativos (Sound e Video ficam fora)', () => {
    expect(FIND_FOR_ITEMS.map((i) => i.label)).toEqual(['Text', 'Font', 'Color', 'Symbol', 'Sound', 'Video', 'Bitmap']);
    expect(FIND_FOR_ITEMS.filter((i) => i.active).map((i) => i.id)).toEqual(['text', 'font', 'color', 'symbol', 'bitmap']);
  });

  it('FACTORY_FIND_PANEL: Live edit desmarcada, Fills e Strokes marcadas', () => {
    expect(FACTORY_FIND_PANEL).toMatchObject({ liveEdit: false, fills: true, strokes: true, searchIn: 'document', page: 'text', symbol: null, bitmap: null });
  });

  it('panelForDocument tira o Name que sumiu', () => {
    const doc = make([scene('Scene 1', layerWith('L'))], [symbol('sym-1', 'A', sq(0, 0, 4, '#ff0000'))], [bitmapItem('media-1', 'a.png')]);
    const panel = { ...FACTORY_FIND_PANEL, symbol: 'sym-1', replaceSymbol: 'sym-9', bitmap: 'media-1', replaceBitmap: 'media-4' };
    expect(panelForDocument(panel, doc)).toEqual({ ...panel, replaceSymbol: null, replaceBitmap: null });
    const ok = { ...FACTORY_FIND_PANEL, symbol: 'sym-1' };
    expect(panelForDocument(ok, doc)).toBe(ok);
  });

  it('sessionOnReopen mantém a lista e volta a Ready.', () => {
    const s = { ...EMPTY_FIND_SESSION, rows: [{ location: 'x', matched: '', type: '' }], status: { kind: 'found', n: 1 } as const };
    expect(sessionOnReopen(s)).toEqual({ ...s, status: { kind: 'ready' } });
    expect(sessionOnReopen(EMPTY_FIND_SESSION)).toBe(EMPTY_FIND_SESSION);
  });

  it('findOptions: Symbol e Bitmap sem Name acham nada; Sound e Video são inertes, e Text e Font sem as fontes também', () => {
    expect(findOptions({ ...FACTORY_FIND_PANEL, page: 'symbol' }, 0)).toMatchObject({ query: 'nothing', replacement: null });
    expect(findOptions({ ...FACTORY_FIND_PANEL, page: 'bitmap', bitmap: 'media-1', replaceBitmap: 'media-2' }, 0)).toMatchObject({ query: { kind: 'bitmap', mediaId: 'media-1' }, replacement: { kind: 'bitmap', mediaId: 'media-2' } });
    expect(findOptions({ ...FACTORY_FIND_PANEL, page: 'color', color: '#FF0000', replaceColor: '#0000ff80' }, 2)).toEqual({
      query: { kind: 'color', color: '#ff0000', fills: true, strokes: true },
      replacement: { kind: 'color', color: '#0000ff80' },
      searchIn: 'document',
      scene: 2,
      liveEdit: false,
    });
  });

  it('página inerte: os quatro comandos devolvem inert e a sessão igual', () => {
    const doc = make([scene('Scene 1', layerWith('L', sq(0, 0, 4, '#ff0000')))]);
    for (const page of ['text', 'font', 'sound', 'video'] as const) {
      // Text e Font só funcionam com as fontes (env): sem elas a página é inerte.
      const opts = findOptions({ ...FACTORY_FIND_PANEL, page }, 0);
      expect(opts.query).toBeNull();
      for (const run of [findNextCommand, findAllCommand, replaceCommand, replaceAllCommand]) {
        const r = run(doc, opts, EMPTY_FIND_SESSION);
        expect(r.effect).toEqual({ kind: 'inert' });
        expect(r.session).toBe(EMPTY_FIND_SESSION);
      }
    }
  });

  it('Name sem item: Find Next e Find All dão No items found.; Replace sem item de troca é inerte', () => {
    const doc = make([scene('Scene 1', layerWith('L'))]);
    const opts = findOptions({ ...FACTORY_FIND_PANEL, page: 'symbol' }, 0);
    expect(findNextCommand(doc, opts, EMPTY_FIND_SESSION).effect).toEqual({ kind: 'noItems' });
    expect(findAllCommand(doc, opts, EMPTY_FIND_SESSION).session.status).toEqual({ kind: 'none' });
    expect(replaceCommand(doc, opts, EMPTY_FIND_SESSION).effect).toEqual({ kind: 'inert' });
    expect(replaceAllCommand(doc, opts, EMPTY_FIND_SESSION).effect).toEqual({ kind: 'inert' });
  });
});

describe('Color: o que é um achado e o que a troca faz', () => {
  it('grupo aninhado e Drawing Object são um achado cada e trocam mantendo a marca e a matriz', () => {
    const matrix = { a: 2, b: 0, c: 0, d: 2, tx: 5, ty: 6 };
    const inner = group(sq(0, 0, 4, '#ff0000'));
    const outer = group(sq(10, 10, 4, '#ff0000'), [inner], { matrix, pivot: [1, 2] });
    const drawing = group(sq(30, 30, 4, '#ff0000', '#000000'), [], { drawingObject: true, matrix, locked: true });
    const doc = make([scene('Scene 1', layerWith('L', emptyShape(), [outer, drawing]))]);
    const hits = findHits(doc, colorQuery('#ff0000'), 'document', 0);
    expect(hits.map((h) => [h.path, h.part])).toEqual([[[0], 'fill'], [[0, 0], 'fill'], [[1], 'fill']]);
    let at = doc;
    for (const h of hits) at = replaceHit(at, h, colorQuery('#ff0000'), { kind: 'color', color: '#0000ff' });
    const els = at.timelines[0]!.layers[0]!.keyframes[0]!.elements;
    expect(els[0]!.shape.edges.every((e) => e.left?.color !== '#ff0000' && e.right?.color !== '#ff0000')).toBe(true);
    expect(els[0]!.elements[0]!.shape.edges.some((e) => e.right?.color === '#0000ff' || e.left?.color === '#0000ff')).toBe(true);
    expect(els[0]).toMatchObject({ matrix, pivot: [1, 2] });
    expect(els[1]).toMatchObject({ drawingObject: true, matrix, locked: true });
    // O traço preto do Drawing Object não muda.
    expect(els[1]!.shape.edges.every((e) => e.stroke?.color === '#000000')).toBe(true);
  });

  it('traço Dashed conta e a troca mantém padrão e espessura', () => {
    const shape: Shape = { edges: sq(0, 0, 10, null, '#ff0000').edges.map((e) => ({ ...e, stroke: { ...e.stroke!, thickness: 3, pattern: { kind: 'dashed' as const, dash: 6, gap: 4 } } })) };
    const doc = make([scene('Scene 1', layerWith('L', shape))]);
    const q = colorQuery('#ff0000');
    const hits = findHits(doc, q, 'document', 0);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.part).toBe('stroke');
    const after = replaceHit(doc, hits[0]!, q, { kind: 'color', color: '#0000ff' });
    for (const e of after.timelines[0]!.layers[0]!.keyframes[0]!.shape.edges) expect(e.stroke).toMatchObject({ color: '#0000ff', thickness: 3, pattern: { kind: 'dashed', dash: 6, gap: 4 } });
  });

  it('gradiente nunca é achado, nem com a cor de um ponteiro', () => {
    const grad = { color: '#ff0000', gradient: { type: 'linear' as const, stops: [{ offset: 0, color: '#ff0000' }, { offset: 1, color: '#ffff00' }] } } as never;
    const shape: Shape = { edges: sq(0, 0, 10, null).edges.map((e) => ({ ...e, right: grad })) };
    expect(findHits(make([scene('Scene 1', layerWith('L', shape))]), colorQuery('#ff0000'), 'document', 0)).toHaveLength(0);
  });

  it('não desce em instância: o símbolo é procurado uma vez e só se usado', () => {
    const a = symbol('sym-1', 'A', sq(0, 0, 4, '#ff0000'));
    const unused = symbol('sym-2', 'Unused', sq(0, 0, 4, '#ff0000'));
    const doc = make([scene('Scene 1', layerWith('L', emptyShape(), [instance('sym-1'), instance('sym-1', { matrix: { a: 1, b: 0, c: 0, d: 1, tx: 50, ty: 0 } })]))], [a, unused]);
    const hits = findHits(doc, colorQuery('#ff0000'), 'document', 0);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.timeline).toEqual({ kind: 'symbol', symbolId: 'sym-1' });
    expect([...usedSymbols(doc)]).toEqual(['sym-1']);
    // Current Scene não procura símbolos.
    expect(findHits(doc, colorQuery('#ff0000'), 'scene', 0)).toHaveLength(0);
  });

  it('símbolo usado só dentro de símbolo sem uso não entra', () => {
    const inner = symbol('sym-1', 'Inner', sq(0, 0, 4, '#ff0000'));
    const outer = symbol('sym-2', 'Outer', emptyShape(), [instance('sym-1')]);
    const doc = make([scene('Scene 1', layerWith('L'))], [inner, outer]);
    expect(usedSymbols(doc).size).toBe(0);
    expect(findHits(doc, colorQuery('#ff0000'), 'document', 0)).toHaveLength(0);
    // Usado de verdade (Outer na cena): os dois entram, na ordem da Library.
    const used = make([scene('Scene 1', layerWith('L', emptyShape(), [instance('sym-2')]))], [inner, outer]);
    expect([...usedSymbols(used)].sort()).toEqual(['sym-1', 'sym-2']);
    expect(findHits(used, colorQuery('#ff0000'), 'document', 0).map((h) => h.timeline)).toEqual([{ kind: 'symbol', symbolId: 'sym-1' }]);
  });

  it('camadas travada e escondida entram e são trocadas', () => {
    const doc = make([scene('Scene 1', layerWith('Hidden', sq(0, 0, 4, '#ff0000'), [], { visible: false }), layerWith('Locked', sq(10, 0, 4, '#ff0000'), [], { locked: true }))]);
    const result = replaceAllCommand(doc, toBlue, EMPTY_FIND_SESSION);
    const after = steps(result).at(-1)!.doc;
    expect(after.timelines[0]!.layers.map((l) => l.keyframes[0]!.shape.edges.every((e) => e.right?.color === '#0000ff' || e.left?.color === '#0000ff'))).toEqual([true, true]);
    expect(after.timelines[0]!.layers[0]!.visible).toBe(false);
    expect(after.timelines[0]!.layers[1]!.locked).toBe(true);
  });

  it('vizinhas de alfa diferente não se fundem; da mesma cor, sim', () => {
    const merged = mergeShapes(sq(0, 0, 10, '#ff0000'), sq(10, 0, 10, '#0000ff'));
    const doc = make([scene('Scene 1', layerWith('L', merged))]);
    const q = colorQuery('#ff0000');
    const [hit] = findHits(doc, q, 'document', 0);
    const same = replaceHit(doc, hit!, q, { kind: 'color', color: '#0000ff' });
    const alpha = replaceHit(doc, hit!, q, { kind: 'color', color: '#0000ff7f' });
    const edges = (d: Doc) => d.timelines[0]!.layers[0]!.keyframes[0]!.shape.edges.length;
    expect(edges(same)).toBeLessThan(edges(doc));
    expect(edges(alpha)).toBe(edges(doc));
  });

  it('replaceHit não muta o documento e devolve o mesmo quando nada muda', () => {
    const doc = make([scene('Scene 1', layerWith('L', sq(0, 0, 4, '#ff0000', '#000000')))], [symbol('sym-1', 'A', sq(0, 0, 4, '#00ff00'))]);
    const before = JSON.stringify(doc);
    const q = colorQuery('#ff0000');
    const [hit] = findHits(doc, q, 'document', 0);
    const after = replaceHit(doc, hit!, q, { kind: 'color', color: '#0000ff' });
    expect(after).not.toBe(doc);
    expect(JSON.stringify(doc)).toBe(before);
    // Item igual e achado que não vale mais: o mesmo documento.
    expect(replaceHit(doc, hit!, q, { kind: 'color', color: '#ff0000' })).toBe(doc);
    expect(replaceHit(after, hit!, q, { kind: 'color', color: '#00ff00' })).toBe(after);
  });
});

describe('Symbol e Bitmap', () => {
  const lib = (): SymbolItem[] => [symbol('sym-1', 'A', sq(0, 0, 4, '#ff0000')), symbol('sym-2', 'B', sq(0, 0, 8, '#00ff00')), symbol('sym-3', 'Holder', emptyShape(), [instance('sym-1')])];

  it('Replace de símbolo mantém Looping, First, Color Effect e Filters', () => {
    const e = instance('sym-1', {
      matrix: { a: 1.5, b: 0.5, c: -0.5, d: 1.5, tx: 7, ty: 9 },
      pivot: [3, 4],
      instance: { symbolId: 'sym-1', type: 'graphic', loop: 'playOnce', firstFrame: 3, colorEffect: { style: 'alpha', alpha: 128 }, blendMode: 'multiply', tracking: 'menuItem' },
    });
    const doc = make([scene('Scene 1', layerWith('L', emptyShape(), [e]))], lib());
    const q: FindQuery = { kind: 'symbol', symbolId: 'sym-1' };
    const [hit] = findHits(doc, q, 'document', 0);
    const after = replaceHit(doc, hit!, q, { kind: 'symbol', symbolId: 'sym-2' });
    const out = after.timelines[0]!.layers[0]!.keyframes[0]!.elements[0]!;
    expect(out.instance).toEqual({ ...e.instance, symbolId: 'sym-2' });
    expect(out.matrix).toEqual(e.matrix);
    expect(out.pivot).toEqual(e.pivot);
    // resolveInstances pôs o conteúdo do símbolo novo.
    expect(out.shape).toBe(after.library!.find((s) => s.id === 'sym-2')!.timeline.layers[0]!.keyframes[0]!.shape);
  });

  it('instância dentro de grupo é achada (path de dois níveis) e não fica selecionada', () => {
    const doc = make([scene('Scene 1', layerWith('L', emptyShape(), [group(emptyShape(), [instance('sym-1')])]))], lib());
    const q: FindQuery = { kind: 'symbol', symbolId: 'sym-1' };
    const hits = findHits(doc, q, 'document', 0).filter((h) => h.timeline.kind === 'scene');
    expect(hits).toHaveLength(1);
    expect(hits[0]!.path).toEqual([0, 0]);
    expect(hitSelection(doc, hits[0]!, q)).toBeNull();
    expect(hitRow(doc, hits[0]!, q).location).toBe("Scene 'Scene 1' -> Layer 'L' -> Frame '1'");
    const after = replaceHit(doc, hits[0]!, q, { kind: 'symbol', symbolId: 'sym-2' });
    expect(after.timelines[0]!.layers[0]!.keyframes[0]!.elements[0]!.elements[0]!.instance!.symbolId).toBe('sym-2');
  });

  it('instância de um nível fica selecionada; dentro de símbolo o achado pede a edição isolada', () => {
    const doc = make([scene('Scene 1', layerWith('L', emptyShape(), [instance('sym-3')]))], lib());
    const q: FindQuery = { kind: 'symbol', symbolId: 'sym-1' };
    const [hit] = findHits(doc, q, 'document', 0);
    expect(hit!.timeline).toEqual({ kind: 'symbol', symbolId: 'sym-3' });
    expect(findStop(doc, hit!, q, 0)).toMatchObject({ scene: 0, symbolId: 'sym-3', layer: 0, frame: 0, selection: { groups: [0] } });
    const own: FindQuery = { kind: 'symbol', symbolId: 'sym-3' };
    const [scenic] = findHits(doc, own, 'document', 0);
    expect(findStop(doc, scenic!, own, 0)).toMatchObject({ symbolId: null, selection: { groups: [0] } });
  });

  it('Matched Items fica com o nome de antes da troca', () => {
    const doc = make([scene('Scene 1', layerWith('L', emptyShape(), [instance('sym-1')]))], lib());
    const opts = optsOf({ kind: 'symbol', symbolId: 'sym-1' }, { kind: 'symbol', symbolId: 'sym-2' });
    const r = replaceAllCommand(doc, opts, EMPTY_FIND_SESSION);
    expect(r.session.rows.map((row) => row.matched)).toEqual(['A']);
    expect(r.session.rows.every((row) => row.type === '')).toBe(true);
  });

  it('ciclo: a instância fica, o passo existe e a contagem inclui ela', () => {
    const doc = make([scene('Scene 1', layerWith('L', emptyShape(), [instance('sym-1'), instance('sym-3')]))], lib());
    const opts = optsOf({ kind: 'symbol', symbolId: 'sym-1' }, { kind: 'symbol', symbolId: 'sym-3' });
    const r = replaceAllCommand(doc, opts, EMPTY_FIND_SESSION);
    expect(steps(r)).toHaveLength(2);
    expect(r.session.status).toEqual({ kind: 'replaced', n: 2 });
    const holder = steps(r).at(-1)!.doc.library!.find((s) => s.id === 'sym-3')!;
    expect(holder.timeline.layers[0]!.keyframes[0]!.elements[0]!.instance!.symbolId).toBe('sym-1');
  });

  it('Find Next de bitmap não seleciona nada; Replace troca o item e a caixa', () => {
    const a = bitmapItem('media-1', 'a.png');
    const b: BitmapItem = { ...bitmapItem('media-2', 'b.png'), width: 8, height: 2 };
    const doc = make([scene('Scene 1', layerWith('L', emptyShape(), [bitmapElement(a, { a: 2, b: 0, c: 0, d: 2, tx: 1, ty: 1 })]))], [], [a, b]);
    const opts = optsOf({ kind: 'bitmap', mediaId: 'media-1' }, { kind: 'bitmap', mediaId: 'media-2' });
    const next = findNextCommand(doc, opts, EMPTY_FIND_SESSION);
    expect(next.effect).toMatchObject({ kind: 'stop', stop: { selection: null, layer: 0 } });
    const rep = replaceAllCommand(doc, opts, EMPTY_FIND_SESSION);
    const e = steps(rep).at(-1)!.doc.timelines[0]!.layers[0]!.keyframes[0]!.elements[0]!;
    expect(e.bitmap).toMatchObject({ mediaId: 'media-2', width: 8, height: 2 });
    expect(e.matrix).toEqual({ a: 2, b: 0, c: 0, d: 2, tx: 1, ty: 1 });
  });
});

describe('a ordem e o Find Next', () => {
  it('compareHits: desenho solto antes dos elementos, grupo antes do conteúdo dele, Fill antes de Stroke', () => {
    const at = { timeline: { kind: 'scene', scene: 0 } as const, layer: 0, keyframe: 0, frame: 0 };
    const h = (path: number[], part: FindHit['part']): FindHit => ({ ...at, path, part });
    const doc = make([scene('Scene 1', layerWith('L'))]);
    const sorted = [h([], 'fill'), h([], 'stroke'), h([0], 'fill'), h([0, 0], 'fill'), h([0, 1], 'stroke'), h([1], 'fill')];
    for (let i = 0; i < sorted.length; i++) for (let j = 0; j < sorted.length; j++) expect(Math.sign(compareHits(doc, sorted[i]!, sorted[j]!)), `${i} ${j}`).toBe(Math.sign(i - j));
    // Camada, keyframe e timeline pesam antes do caminho: cenas, depois os símbolos.
    const symbolHit: FindHit = { ...at, timeline: { kind: 'symbol', symbolId: 'sym-1' }, path: [] , part: 'fill' };
    const withLib = make([scene('Scene 1', layerWith('L'))], [symbol('sym-1', 'A', emptyShape())]);
    expect(compareHits(withLib, h([5], 'fill'), symbolHit)).toBeLessThan(0);
    expect(compareHits(withLib, { ...h([], 'fill'), layer: 1 }, h([9], 'fill'))).toBeGreaterThan(0);
  });

  it('Replace depois de Find Next de cor troca o seguinte', () => {
    const doc = make([scene('Scene 1', layerWith('A', sq(0, 0, 4, '#ff0000')), layerWith('B', sq(10, 0, 4, '#ff0000')), layerWith('C', sq(20, 0, 4, '#ff0000')))]);
    const next = findNextCommand(doc, toBlue, EMPTY_FIND_SESSION);
    expect(next.session.pending).toBeNull();
    const rep = replaceCommand(doc, toBlue, next.session);
    const after = steps(rep)[0]!.doc.timelines[0]!.layers.map((l) => l.keyframes[0]!.shape.edges[0]!.right?.color ?? l.keyframes[0]!.shape.edges[0]!.left?.color);
    expect(after).toEqual(['#ff0000', '#0000ff', '#ff0000']);
    // O Replace parou no seguinte (C) e ele é o pendente do Replace que vem.
    expect(rep.effect).toMatchObject({ stop: { layer: 2 } });
    expect(rep.session.pending).toMatchObject({ layer: 2 });
  });

  it('Replace de símbolo depois de Find Next troca o achado (o pendente) e seleciona o próximo', () => {
    const doc = make([scene('Scene 1', layerWith('L', emptyShape(), [instance('sym-1'), instance('sym-1')]))], [symbol('sym-1', 'A', sq(0, 0, 4, '#ff0000')), symbol('sym-2', 'B', sq(0, 0, 4, '#00ff00'))]);
    const opts = optsOf({ kind: 'symbol', symbolId: 'sym-1' }, { kind: 'symbol', symbolId: 'sym-2' });
    const next = findNextCommand(doc, opts, EMPTY_FIND_SESSION);
    expect(next.session.pending).toMatchObject({ path: [0] });
    const rep = replaceCommand(doc, opts, next.session);
    const els = steps(rep)[0]!.doc.timelines[0]!.layers[0]!.keyframes[0]!.elements;
    expect(els.map((e) => e.instance!.symbolId)).toEqual(['sym-2', 'sym-1']);
    expect(rep.effect).toMatchObject({ stop: { selection: { groups: [1] } } });
  });

  it('o cursor de um símbolo apagado volta ao começo', () => {
    const doc = make([scene('Scene 1', layerWith('A', sq(0, 0, 4, '#ff0000')))]);
    const gone: FindHit = { timeline: { kind: 'symbol', symbolId: 'sym-9' }, layer: 0, keyframe: 0, frame: 0, path: [], part: 'fill' };
    const r = findNextCommand(doc, optsOf(colorQuery('#ff0000')), { ...EMPTY_FIND_SESSION, cursor: gone });
    expect(r.effect.kind).toBe('stop');
    expect(r.session.cursor).toMatchObject({ timeline: { kind: 'scene', scene: 0 } });
    const goneScene: FindHit = { ...gone, timeline: { kind: 'scene', scene: 4 } };
    expect(findNextCommand(doc, optsOf(colorQuery('#ff0000')), { ...EMPTY_FIND_SESSION, cursor: goneScene }).effect.kind).toBe('stop');
  });

  it('o documento mudou entre dois Find Next: segue pela chave', () => {
    const before = make([scene('Scene 1', layerWith('A', sq(0, 0, 4, '#ff0000')), layerWith('B', sq(10, 0, 4, '#ff0000')))]);
    const first = findNextCommand(before, optsOf(colorQuery('#ff0000')), findNextCommand(before, optsOf(colorQuery('#ff0000')), EMPTY_FIND_SESSION).session);
    expect(first.session.cursor).toMatchObject({ layer: 1 });
    // Entra uma camada nova com achado antes e outra depois do cursor (layer 1 → 3): o próximo é o que vem depois da chave.
    const changed = make([scene('Scene 1', layerWith('N', sq(0, 0, 4, '#ff0000')), layerWith('A', sq(0, 0, 4, '#ff0000')), layerWith('B', sq(10, 0, 4, '#ff0000')), layerWith('Z', sq(40, 0, 4, '#ff0000')))]);
    const next = findNextCommand(changed, optsOf(colorQuery('#ff0000')), first.session);
    expect(next.session.cursor).toMatchObject({ layer: 2 });
    expect(next.effect).toMatchObject({ kind: 'stop', stop: { layer: 2 } });
  });

  it('Find Next sem achado: No items found. e a lista esvazia', () => {
    const doc = make([scene('Scene 1', layerWith('A', sq(0, 0, 4, '#00ff00')))]);
    const r = findNextCommand(doc, optsOf(colorQuery('#ff0000')), { ...EMPTY_FIND_SESSION, rows: [{ location: 'x', matched: '', type: '' }] });
    expect(r.effect).toEqual({ kind: 'noItems' });
    expect(r.session).toMatchObject({ rows: [], status: { kind: 'none' }, cursor: null });
  });

  it('Replace sem nada que trocar: sem cursor é No items found., com cursor é o aviso do fim', () => {
    const doc = make([scene('Scene 1', layerWith('A', sq(0, 0, 4, '#00ff00')))]);
    expect(replaceCommand(doc, toBlue, EMPTY_FIND_SESSION).effect).toEqual({ kind: 'noItems' });
    expect(replaceCommand(doc, toBlue, { ...EMPTY_FIND_SESSION, cursor: 'end' }).effect).toEqual({ kind: 'endReached' });
  });

  it('settleForSearch funde a seleção movida da cena atual e de outra cena e fecha a edição do símbolo', () => {
    const built = buildSymbolScene([['rect', [10, 10, 60, 60], '#ff0000', '#000000'], ['selectrect', [0, 0, 70, 70]]]);
    const moved = moveStageSelection(built.doc, built.selection!, 20, 0);
    const stage = (doc: Doc, o: Partial<FramesStageState> = {}): FramesStageState => ({ doc, selection: null, subselection: null, pen: null, scope: null, layers: singleLayer(0), parked: [], frame: 0, cells: null, ...o });
    const left = leaveScene(stage(moved.doc, { selection: moved.selection, layers: built.layers }));
    // Duas cenas: a Scene 1 com a seleção movida na memória e a Scene 2 atual, com a edição de um símbolo aberta.
    const two = insertScene(left.doc, initialTrack(left.doc, 0), 1)!;
    const memory = new Map([[two.track.ids[0]!, left.memory]]);
    const view = sceneView(two.doc, two.track.current);
    const session: SymbolSession = { root: view, levels: [], state: stage(view), memory: new Map() };
    const settled = settleForSearch(session, two.track, memory);
    expect(shapeBounds(settled.real.timelines[0]!.layers[0]!.keyframes[0]!.shape)!.minX).toBe(30);
    expect(settled.memory.get(two.track.ids[0]!)!.state.selection).toBeNull();
    expect(settled.edited).toBe(false);

    // A cena atual com a seleção movida e um símbolo aberto: fecha a edição e funde a seleção.
    const sym = buildSymbolScene([['rect', [10, 10, 60, 60], '#ff0000', '#000000'], ['selectrect', [0, 0, 70, 70]], ['symbol', 'graphic', 'Bola', 'top left']]);
    const root = sym.doc;
    const open = enterSymbolIsolated({ root, levels: [], state: stage(root), memory: new Map() }, root.library![0]!.id, 1)!;
    const track = initialTrack(root, 0);
    const closed = settleForSearch(open, track, new Map());
    expect(closed.edited).toBe(true);
    expect(closed.real.library).toHaveLength(1);
    expect(closed.symbolMemory.has(root.library![0]!.id)).toBe(true);
  });
});

describe('passos do Replace', () => {
  it('replaceAllCommand: um passo por achado na ordem, com o documento de cada troca', () => {
    const doc = make([scene('Scene 1', layerWith('A', sq(0, 0, 4, '#ff0000')), layerWith('B', sq(10, 0, 4, null, '#ff0000')), layerWith('C', sq(20, 0, 4, '#ff0000')))]);
    const r = replaceAllCommand(doc, toBlue, EMPTY_FIND_SESSION);
    const list = steps(r);
    expect(list.map((s) => s.action)).toEqual(['findReplace.fillColor', 'findReplace.strokeColor', 'findReplace.fillColor']);
    const colorOf = (d: Doc, layer: number) => {
      const e = d.timelines[0]!.layers[layer]!.keyframes[0]!.shape.edges[0]!;
      return e.stroke?.color ?? e.right?.color ?? e.left?.color;
    };
    expect(list.map((s) => [0, 1, 2].map((l) => colorOf(s.doc, l)))).toEqual([
      ['#0000ff', '#ff0000', '#ff0000'],
      ['#0000ff', '#0000ff', '#ff0000'],
      ['#0000ff', '#0000ff', '#0000ff'],
    ]);
    expect(r.effect).toMatchObject({ stop: null });
    expect(r.session).toMatchObject({ cursor: 'end', pending: null, selectedRow: 2, status: { kind: 'replaced', n: 3 } });
    expect(r.session.rows.map((row) => row.type)).toEqual(['Shape Fill Color', 'Shape Stroke Color', 'Shape Fill Color']);
  });

  it('replaceStepAction: Fill Color, Stroke Color e Swap Symbol', () => {
    const at = { timeline: { kind: 'scene', scene: 0 } as const, layer: 0, keyframe: 0, frame: 0, path: [] };
    expect(replaceStepAction({ ...at, part: 'fill' })).toBe('findReplace.fillColor');
    expect(replaceStepAction({ ...at, part: 'stroke' })).toBe('findReplace.strokeColor');
    expect(replaceStepAction({ ...at, part: 'instance' })).toBe('findReplace.swap');
    expect(replaceStepAction({ ...at, part: 'bitmap' })).toBe('findReplace.swap');
  });

  it('Find Next e Find All não produzem passo', () => {
    const doc = make([scene('Scene 1', layerWith('A', sq(0, 0, 4, '#ff0000')))]);
    const opts = optsOf(colorQuery('#ff0000'), { kind: 'color', color: '#0000ff' });
    for (const run of [findNextCommand, findAllCommand]) expect(JSON.stringify(run(doc, opts, EMPTY_FIND_SESSION).effect)).not.toContain('steps');
    expect(findAllCommand(doc, opts, EMPTY_FIND_SESSION).effect).toEqual({ kind: 'list' });
  });
});
