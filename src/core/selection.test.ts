import { describe, expect, it } from 'vitest';
import {
  commitSelection,
  cutSelect,
  deleteSelection,
  hitTest,
  isMultiLayer,
  partOn,
  placeStageSelection,
  stageParts,
  withLayerPart,
  lift,
  marqueeRect,
  marqueeSelect,
  moveSelection,
  noParts,
  outlinePartsAt,
  partsAt,
  pastedSelection,
  reliftParts,
  selectionHoldsEdits,
  selectionChanged,
  strokeRun,
  toggleParts,
  unionParts,
} from './selection';
import { scaleAbout } from './affine';
import { transformSelection } from './freeTransform';
import { lineSeg, quantize, samePoint, quantizeHalfTwip, type Segment } from './geometry';
import { mergeShapes, ovalShape, rectangleShape, summarizeShape } from './shape';

const RED = { color: '#ff0000' };
const BLACK = { color: '#000000', thickness: 1 };
const rect = () => mergeShapes({ edges: [] }, rectangleShape({ left: 50, top: 50, right: 250, bottom: 150 }, RED, BLACK));

describe('hitTest', () => {
  it('prefere o traço dentro da tolerância e cai no preenchimento longe da borda', () => {
    const s = rect();
    expect(hitTest(s, [150, 51.5], 2)?.kind).toBe('stroke');
    expect(hitTest(s, [150, 100], 2)?.kind).toBe('fill');
    expect(hitTest(s, [300, 100], 2)).toBeNull();
  });
});

describe('strokeRun', () => {
  it('para nos cantos do retângulo e percorre o oval inteiro', () => {
    const r = rect();
    const top = r.edges.findIndex((e) => e.seg.a[1] === 50 && e.seg.b[1] === 50);
    expect(strokeRun(r, top).size).toBe(1);
    const o = mergeShapes({ edges: [] }, ovalShape({ left: 0, top: 0, right: 100, bottom: 60 }, null, BLACK));
    expect(strokeRun(o, 0).size).toBe(8);
  });
});

describe('seleção levantada', () => {
  it('sem mover, soltar devolve a forma original', () => {
    const s = rect();
    const lifted = lift(s, partsAt(s, [150, 100], 2, false)!);
    expect(summarizeShape(commitSelection(lifted))).toEqual(summarizeShape(s));
  });

  it('apagar o preenchimento deixa só o contorno', () => {
    const s = rect();
    const after = deleteSelection(lift(s, partsAt(s, [150, 100], 2, false)!));
    expect(summarizeShape(after).fills).toEqual({});
    expect(summarizeShape(after).strokes['#000000']!.edges).toBe(4);
  });

  it('Shift+clique alterna partes', () => {
    const s = rect();
    const fill = partsAt(s, [150, 100], 2, false)!;
    const top = partsAt(s, [150, 50], 2, false)!;
    const both = toggleParts(fill, top);
    expect(both.strokes.size).toBe(1);
    expect(toggleParts(both, top).strokes.size).toBe(0);
  });

  it('o retângulo de seleção corta 1 twip para fora de cada lado', () => {
    const lifted = marqueeSelect(rect(), { left: 100, top: 70, right: 200, bottom: 120 });
    const xs = lifted.floating.edges.flatMap((e) => [e.seg.a[0], e.seg.b[0]]);
    expect(Math.min(...xs)).toBeCloseTo(99.95, 6);
    expect(Math.max(...xs)).toBeCloseTo(200.05, 6);
    const moved = commitSelection(moveSelection(lifted, 200, 150));
    // O pedaço movido e o resto (com um buraco) são duas regiões vermelhas.
    expect(summarizeShape(moved).fills['#ff0000']!.regions).toBe(2);
  });

  it('commitSelection funde a seleção transformada mesmo sem deslocamento', () => {
    // Um vermelho ao lado de um azul; escalado no lugar, o vermelho passa a cobrir parte do azul.
    const blue = rectangleShape({ left: 200, top: 60, right: 400, bottom: 200 }, { color: '#0000ff' }, BLACK);
    const red = rectangleShape({ left: 50, top: 50, right: 180, bottom: 150 }, RED, BLACK);
    const s = mergeShapes(mergeShapes({ edges: [] }, blue), red);
    const lifted = lift(s, partsAt(s, [100, 100], 2, false)!);
    expect(selectionChanged(lifted)).toBe(false);
    const scaled = transformSelection(lifted, scaleAbout([50, 50], 2, 1));
    expect([scaled.dx, scaled.dy]).toEqual([0, 0]);
    expect(selectionChanged(scaled)).toBe(true);
    const after = summarizeShape(commitSelection(scaled));
    // O vermelho (260 px de largura) recorta o azul, que fica com menos área.
    expect(after.fills['#ff0000']!.area).toBeCloseTo(260 * 100, 0);
    expect(after.fills['#0000ff']!.area).toBeLessThan(200 * 140 - 1);
  });
});

describe('duplo clique no traço e Shift+duplo clique', () => {
  // O retângulo A (traço preto 1) e o B por cima (traço vermelho 4) se cruzam: os traços se ligam nos vértices dos cruzamentos.
  const crossing = () =>
    mergeShapes(
      mergeShapes({ edges: [] }, rectangleShape({ left: 100, top: 100, right: 300, bottom: 250 }, RED, BLACK)),
      rectangleShape({ left: 250, top: 150, right: 450, bottom: 300 }, { color: '#0000ff' }, { color: '#cc0000', thickness: 4 }),
    );

  it('o duplo clique pega os traços ligados do mesmo estilo e deixa de fora o que tem outra cor ou espessura', () => {
    const s = crossing();
    const black = partsAt(s, [100, 175], 2, true)!;
    expect(black.strokes.size).toBeGreaterThan(0);
    expect([...black.strokes].every((i) => s.edges[i]!.stroke!.color === '#000000')).toBe(true);
    const red = partsAt(s, [450, 225], 2, true)!;
    expect([...red.strokes].every((i) => s.edges[i]!.stroke!.color === '#cc0000')).toBe(true);
    // Os dois juntos são todos os traços do desenho.
    expect(black.strokes.size + red.strokes.size).toBe(s.edges.filter((e) => e.stroke).length);
    // Traços ligados de mesma cor mas outra espessura também ficam de fora.
    const thick = { edges: s.edges.map((e) => (e.stroke && e.seg.a[0] === 100 && e.seg.b[0] === 100 ? { ...e, stroke: { ...e.stroke, thickness: 3 } } : e)) };
    const left = partsAt(thick, [100, 175], 2, true)!;
    expect(left.strokes.size).toBe(1);
  });

  it('unionParts soma regiões e traços sem tirar nada da seleção', () => {
    const s = crossing();
    const black = partsAt(s, [100, 175], 2, true)!;
    const red = partsAt(s, [450, 225], 2, true)!;
    const both = unionParts(black, red);
    expect(both.strokes.size).toBe(black.strokes.size + red.strokes.size);
    expect([...black.strokes].every((i) => both.strokes.has(i))).toBe(true);
    const fill = partsAt(s, [150, 120], 2, false)!;
    expect(unionParts(fill, black).fills).toEqual(fill.fills);
    expect(unionParts(black, black).strokes).toEqual(black.strokes);
    // Entradas intactas.
    expect(black.strokes.size).toBeLessThan(both.strokes.size);
  });
});

describe('keep', () => {
  // Duas regiões vizinhas sem traço: a vermelha e a azul, com a aresta x = 200 entre elas.
  const twoRegions = () => {
    const red = rectangleShape({ left: 100, top: 100, right: 200, bottom: 200 }, RED, null);
    const blue = rectangleShape({ left: 200, top: 100, right: 300, bottom: 200 }, { color: '#0000ff' }, null);
    return mergeShapes(mergeShapes({ edges: [] }, red), blue);
  };
  const shared = (s: ReturnType<typeof twoRegions>) => s.edges.findIndex((e) => e.seg.a[0] === 200 && e.seg.b[0] === 200);

  it('commitSelection parada não apaga as arestas de keep; lift guarda keep só não vazio', () => {
    const s = twoRegions();
    const i = shared(s);
    expect(i).toBeGreaterThanOrEqual(0);
    // Todo o desenho sem a aresta do meio: as duas regiões já têm a mesma cor, mas a aresta ainda existe.
    const same = { edges: s.edges.map((e) => (e.left?.color === '#0000ff' || e.right?.color === '#0000ff' ? { ...e, left: e.left && RED, right: e.right && RED } : e)) };
    const parts = partsAt(same, [250, 150], 2, false)!;
    // Sem keep: soltar parada normaliza a forma inteira e a aresta do meio some (como hoje).
    expect(commitSelection(lift(same, parts)).edges).toHaveLength(4);
    // Com keep: a aresta fica.
    const kept = lift(same, parts, new Set([shared(same)]));
    expect(kept.keep).toEqual(new Set([shared(same)]));
    expect(same.edges).toHaveLength(7);
    expect(commitSelection(kept).edges).toHaveLength(7);
    // keep vazio ou ausente: a chave nem aparece (os toEqual de hoje).
    expect('keep' in lift(same, parts)).toBe(false);
    expect('keep' in lift(same, parts, new Set())).toBe(false);
  });

  it('keep não vale depois de mover: a seleção movida funde como desenho novo', () => {
    const s = twoRegions();
    const parts = partsAt(s, [250, 150], 2, false)!;
    const moved = moveSelection(lift(s, parts, new Set([shared(s)])), 0, 300);
    expect(selectionChanged(moved)).toBe(true);
    expect(commitSelection(moved).edges.length).toBe(8);
  });
});

describe('cutSelect', () => {
  const loop =(pts: [number, number][]): Segment[] => pts.map((p, i) => lineSeg(p, pts[(i + 1) % pts.length]!));

  it('aresta da forma sobre o contorno: lado de dentro selecionado, traço não', () => {
    // O contorno passa exatamente por cima do lado esquerdo do retângulo (x = 50): o lado de dentro (x > 50)
    // fica selecionado, o traço não.
    const cut = cutSelect(rect(), loop([[50, 0], [150, 0], [150, 200], [50, 200]]), quantize);
    expect(cut.parts.fills.size).toBeGreaterThan(0);
    const left = cut.original.edges.findIndex((e) => e.seg.a[0] === 50 && e.seg.b[0] === 50 && e.stroke);
    expect(left).toBeGreaterThanOrEqual(0);
    expect(cut.parts.strokes.has(left)).toBe(false);
    expect(cut.parts.fills.has(`${left}L`) || cut.parts.fills.has(`${left}R`)).toBe(true);
  });

  it('cruzamentos vão para a grade passada', () => {
    // A reta de (60, 20) a (205, 181) cruza o lado de cima do retângulo (y = 50) em x = 60 + 143 * 30 / 161.
    const tri = loop([[60, 20], [205, 181], [60, 181]]);
    const exact: [number, number] = [60 + (145 * 30) / 161, 50];
    const has = (s: ReturnType<typeof cutSelect>, p: readonly [number, number]) => s.original.edges.some((e) => samePoint(e.seg.a, p) || samePoint(e.seg.b, p));
    expect(has(cutSelect(rect(), tri, quantize), quantize(exact))).toBe(true);
    expect(has(cutSelect(rect(), tri, quantizeHalfTwip), quantizeHalfTwip(exact))).toBe(true);
    expect(quantizeHalfTwip(exact)).not.toEqual(quantize(exact));
  });

  it('não muta a entrada', () => {
    const s = rect();
    const frozen = JSON.stringify(s);
    const contour = loop([[60, 20], [200, 100], [60, 100]]);
    cutSelect(s, contour, quantize);
    expect(JSON.stringify(s)).toBe(frozen);
  });
});

describe('marqueeRect', () => {
  it('marqueeRect: normaliza e amplia 1 twip; marqueeSelect igual a antes', () => {
    expect(marqueeRect({ left: 200, top: 120, right: 100, bottom: 70 })).toEqual({ left: 99.95, top: 69.95, right: 200.05, bottom: 120.05 });
    const a = marqueeSelect(rect(), { left: 100, top: 70, right: 200, bottom: 120 });
    const b = marqueeSelect(rect(), { left: 200, top: 120, right: 100, bottom: 70 });
    expect(a.floating.edges.length).toBe(b.floating.edges.length);
    expect(a.floating.edges.map((e) => [e.seg.a, e.seg.b])).toEqual(b.floating.edges.map((e) => [e.seg.a, e.seg.b]));
  });
});

describe('outlinePartsAt (camada em contorno)', () => {
  // retângulo [100,100,300,250] sem traço; e outro com traço.
  const bare = () => mergeShapes({ edges: [] }, rectangleShape({ left: 100, top: 100, right: 300, bottom: 250 }, RED, null));
  const stroked = () => mergeShapes({ edges: [] }, rectangleShape({ left: 100, top: 100, right: 300, bottom: 250 }, RED, BLACK));

  it('outlinePartsAt: traço seleciona, borda sem traço perto seleciona, miolo não (também duplo)', () => {
    const s = bare();
    const whole = partsAt(s, [200, 175], 3, false)!;
    // De 1 px fora a 2 px dentro da borda: a região inteira (99 a 102 para a borda em 100).
    for (const x of [99, 100, 101, 102]) expect(outlinePartsAt(s, [x, 175], 3, 1, false), `x = ${x}`).toEqual(whole);
    // 2 px fora e 3 px dentro (ou mais, que o original não mediu) não.
    expect(outlinePartsAt(s, [98, 175], 3, 1, false)).toBeNull();
    expect(outlinePartsAt(s, [103, 175], 3, 1, false)).toBeNull();
    // As outras bordas: 299 a 301 (direita), 99 e 100 (em cima) e 249 e 250 (embaixo).
    for (const p of [[299, 175], [300, 175], [301, 175], [200, 99], [200, 100], [200, 249], [200, 250]] as const) expect(outlinePartsAt(s, [p[0], p[1]], 3, 1, false), `${p}`).toEqual(whole);
    expect(outlinePartsAt(s, [302, 175], 3, 1, false)).toBeNull();
    // O miolo do preenchimento não seleciona, nem com duplo clique; longe também não.
    expect(outlinePartsAt(s, [200, 175], 3, 1, false)).toBeNull();
    expect(outlinePartsAt(s, [200, 175], 3, 1, true)).toBeNull();
    expect(outlinePartsAt(s, [500, 400], 3, 1, false)).toBeNull();
    // O duplo clique na borda sem traço seleciona a região (e não há traço para somar).
    expect(outlinePartsAt(s, [101, 175], 3, 1, true)).toEqual(partsAt(s, [200, 175], 3, true));
    // A medida é de tela: com zoom 200% (pixel = 0,5) o limite de 2 px cai à metade, no desenho.
    expect(outlinePartsAt(s, [101, 175], 1.5, 0.5, false)).toEqual(whole);
    expect(outlinePartsAt(s, [102, 175], 1.5, 0.5, false)).toBeNull();
    expect(outlinePartsAt(s, [99.5, 175], 1.5, 0.5, false)).toEqual(whole);
    expect(outlinePartsAt(s, [99, 175], 1.5, 0.5, false)).toBeNull();

    // Com traço: o clique no traço seleciona o trecho (clique) ou os ligados (duplo), como partsAt; o miolo não.
    const t = stroked();
    expect(outlinePartsAt(t, [200, 100], 3, 1, false)).toEqual(partsAt(t, [200, 100], 3, false));
    expect(outlinePartsAt(t, [200, 100], 3, 1, false)!.strokes.size).toBe(1);
    expect(outlinePartsAt(t, [200, 100], 3, 1, true)!.strokes.size).toBe(4);
    expect(outlinePartsAt(t, [200, 175], 3, 1, false)).toBeNull();
    expect(outlinePartsAt(t, [200, 175], 3, 1, true)).toBeNull();
    // Preenchimento junto do traço, mas fora da tolerância dele: ainda perto da borda, seleciona a região.
    expect(outlinePartsAt(t, [200, 102], 0.5, 1, false)!.fills.size).toBeGreaterThan(0);
    // Forma vazia: nada.
    expect(outlinePartsAt({ edges: [] }, [0, 0], 3, 1, false)).toBeNull();
  });
});

describe('seleção de várias camadas: placeStageSelection e withLayerPart', () => {
  const shapeA = () => mergeShapes({ edges: [] }, rectangleShape({ left: 0, top: 0, right: 100, bottom: 100 }, RED, BLACK));
  const shapeB = () => mergeShapes({ edges: [] }, rectangleShape({ left: 200, top: 0, right: 300, bottom: 100 }, RED, BLACK));
  const partOf = (shape = shapeA(), groups: readonly number[] = []) => ({ lifted: marqueeSelect(shape, { left: -10, top: -10, right: 400, bottom: 400 }), groups });
  const empty = (shape = shapeA()) => ({ lifted: lift(shape, { fills: new Set(), strokes: new Set() }), groups: [] as readonly number[] });

  it('placeStageSelection e withLayerPart: principal = parte da atual senão a de cima, others crescente, vazias saem, uma camada sem a chave others', () => {
    const a = partOf(shapeA());
    const b = partOf(shapeB());
    const one = placeStageSelection(3, [{ layer: 2, selection: a }], 0)!;
    expect(one).toEqual({ layer: 2, frame: 3, lifted: a.lifted });
    expect('others' in one).toBe(false);
    // O pivot de uma parte só é mantido (o mesmo que placeFrameSelection daria).
    expect(placeStageSelection(3, [{ layer: 2, selection: { ...a, pivot: [1, 2] } }], 2)!.pivot).toEqual([1, 2]);

    const two = placeStageSelection(3, [{ layer: 2, selection: a }, { layer: 0, selection: b }], 2)!;
    expect(two.layer).toBe(2);
    expect(two.lifted).toBe(a.lifted);
    expect(two.others).toEqual([{ layer: 0, lifted: b.lifted }]);
    // Sem parte na atual: a de menor índice é a principal; as outras ficam em ordem crescente.
    const three = placeStageSelection(3, [{ layer: 4, selection: a }, { layer: 1, selection: b }, { layer: 2, selection: partOf(shapeA(), [0]) }], 0)!;
    expect(three.layer).toBe(1);
    expect(three.others!.map((o) => o.layer)).toEqual([2, 4]);
    expect(three.others![0]!.groups).toEqual([0]);
    // Partes vazias saem; nada sobrando é null.
    expect(placeStageSelection(3, [{ layer: 0, selection: empty() }, { layer: 1, selection: a }], 0)!.layer).toBe(1);
    expect(placeStageSelection(3, [{ layer: 0, selection: empty() }], 0)).toBeNull();

    expect(stageParts(two).map((p) => p.layer)).toEqual([0, 2]);
    expect(partOn(two, 0, 3)!.lifted).toBe(b.lifted);
    expect(partOn(two, 0, 4)).toBeNull();
    expect(partOn(two, 1, 3)).toBeNull();
    expect(isMultiLayer(two)).toBe(true);
    expect(isMultiLayer(one)).toBe(false);
    expect(stageParts(null)).toEqual([]);

    // withLayerPart troca, tira e cria; as outras partes continuam o mesmo objeto.
    const swapped = withLayerPart(two, 3, 0, null, 2)!;
    expect(swapped).toEqual(one);
    expect('others' in swapped).toBe(false);
    const grown = withLayerPart(one, 3, 0, b, 2)!;
    expect(grown.others).toEqual(two.others);
    expect(withLayerPart(null, 3, 5, a, 5)).toEqual({ layer: 5, frame: 3, lifted: a.lifted });
    expect(withLayerPart(one, 3, 2, null, 2)).toBeNull();
    expect(withLayerPart(two, 3, 2, null, 0)!.layer).toBe(0);
  });

  it('marqueeSelect com add soma ao que já estava selecionado na camada (Shift+retângulo)', () => {
    const shape = shapeA();
    const first = marqueeSelect(shape, { left: -10, top: -10, right: 50, bottom: 200 });
    const added = marqueeSelect(first.original, { left: 50, top: -10, right: 200, bottom: 200 }, first);
    const all = marqueeSelect(shape, { left: -10, top: -10, right: 200, bottom: 200 });
    expect(added.floating.edges.length).toBeGreaterThanOrEqual(first.floating.edges.length);
    expect(summarizeShape(commitSelection(added))).toEqual(summarizeShape(commitSelection(all)));
  });
});

describe('pastedSelection', () => {
  const BLUE = { color: '#0000ff' };
  const base = () => rect();
  const piece = () => ovalShape({ left: 100, top: 80, right: 200, bottom: 140 }, BLUE, null);

  it('parada, soltar funde a cópia como desenhada por último', () => {
    const b = base();
    const p = piece();
    const s = pastedSelection(b, p);
    expect(s.pasted).toBe(true);
    expect(selectionChanged(s)).toBe(true);
    expect(summarizeShape(commitSelection(s))).toEqual(summarizeShape(mergeShapes(b, p)));
  });

  it('apagar a seleção devolve o desenho de base e a base não é cortada enquanto levantada', () => {
    const b = base();
    const s = pastedSelection(b, piece());
    expect(summarizeShape(deleteSelection(s))).toEqual(summarizeShape(b));
    expect(s.rest.edges.length).toBe(b.edges.length);
    expect(s.original).toBe(b);
  });

  it('mover e a forma de partida mantêm a marca; reliftParts e a seleção comum não a têm', () => {
    const s = pastedSelection(base(), piece());
    expect(moveSelection(s, 5, 5).pasted).toBe(true);
    expect('pasted' in lift(base(), noParts())).toBe(false);
    expect('pasted' in reliftParts(s, noParts())).toBe(false);
  });

  it('selectionHoldsEdits é verdadeiro: soltar muda o documento', () => {
    expect(selectionHoldsEdits(pastedSelection(base(), piece()))).toBe(true);
  });
});

// ---- Edit Multiple Frames: partes em outros keyframes ----
import { isMultiFrame, mainKeyFrame, selectAll, stagePartFrame } from './selection';
import { rectangleShape as rect0062 } from './shape';

describe('partes de outros keyframes', () => {
  const shape = rect0062({ left: 0, top: 0, right: 50, bottom: 50 }, { color: '#ff0000' }, null);
  const part = (layer: number, frame?: number) => ({ layer, ...(frame !== undefined ? { frame } : {}), selection: { lifted: lift(shape, selectAll(shape).parts), groups: [] as number[] } });

  it('partes de outros keyframes: stageParts, partOn, placeStageSelection (principal e keyFrame), withLayerPart mantém o outro keyframe, isMultiFrame e isMultiLayer; sem elas o de hoje', () => {
    // Sem partes de outros keyframes: o de hoje (uma parte: sem `others` nem `keyFrame`; nenhuma chave `frame` nas partes).
    const one = placeStageSelection(3, [part(1)], 1)!;
    expect(one).not.toHaveProperty('keyFrame');
    expect(one).not.toHaveProperty('others');
    expect(stageParts(one)).toEqual([{ layer: 1, selection: expect.anything() }]);
    expect(stageParts(one)[0]).not.toHaveProperty('frame');
    expect(isMultiFrame(one)).toBe(false);
    expect(isMultiLayer(one)).toBe(false);

    // Duas partes da mesma camada em keyframes diferentes: a do quadro atual é a principal, a outra vai em `others` com o `frame` dela.
    const two = placeStageSelection(3, [part(1, 1), part(1)], 1)!;
    expect(two).toMatchObject({ layer: 1, frame: 3 });
    expect(two).not.toHaveProperty('keyFrame');
    expect(two.others).toHaveLength(1);
    expect(two.others![0]).toMatchObject({ layer: 1, frame: 1 });
    expect(isMultiFrame(two)).toBe(true);
    expect(isMultiLayer(two)).toBe(true);
    expect(stageParts(two).map((p) => [p.layer, stagePartFrame(two, p)])).toEqual([[1, 1], [1, 3]]);
    // partOn acha pelo quadro do keyframe (o do cursor ou o keyFrameId).
    expect(partOn(two, 1, 3)).not.toBeNull();
    expect(partOn(two, 1, 1)).not.toBeNull();
    expect(partOn(two, 1, 2)).toBeNull();

    // Sem parte no quadro atual a principal é a de `current` de menor quadro e `keyFrame` guarda o quadro dela.
    const away = placeStageSelection(3, [part(1, 2), part(0, 1)], 1)!;
    expect(away).toMatchObject({ layer: 1, frame: 3, keyFrame: 2 });
    expect(mainKeyFrame(away)).toBe(2);
    // Uma parte só noutro keyframe: o objeto de hoje mais `keyFrame`.
    const lone = placeStageSelection(3, [part(1, 2)], 1)!;
    expect(lone).toMatchObject({ layer: 1, frame: 3, keyFrame: 2 });
    expect(lone).not.toHaveProperty('others');
    expect(isMultiLayer(lone)).toBe(true);
    // `frame` igual ao do cursor vale como ausente.
    expect(placeStageSelection(3, [part(1, 3)], 1)).not.toHaveProperty('keyFrame');

    // withLayerPart troca só a parte da camada no quadro atual: a do outro keyframe fica; tirar a do atual deixa a outra.
    const replaced = withLayerPart(two, 3, 1, part(1).selection, 1)!;
    expect(stageParts(replaced)).toHaveLength(2);
    const dropped = withLayerPart(two, 3, 1, null, 1)!;
    expect(stageParts(dropped)).toHaveLength(1);
    expect(mainKeyFrame(dropped)).toBe(1);
    expect(isMultiFrame(null)).toBe(false);
  });
});
