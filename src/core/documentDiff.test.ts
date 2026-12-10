import { describe, expect, it } from 'vitest';
import { DRAWING_TOLERANCE, documentDifference, drawingSignature, edgeSetDifference } from './documentDiff';
import { createDocument, drawOnLayer, type Doc } from './document';
import { marqueeOnLayers, commitStageSelection } from './multiLayer';
import { stageShownDoc } from './looping';
import { curveSeg, reverse } from './geometry';
import { lineShape, ovalShape, rectangleShape, type Fill, type Shape, type Stroke } from './shape';

const RED: Fill = { color: '#ff0000' };
const BLUE: Fill = { color: '#0000ff' };
const BLACK: Stroke = { color: '#000000', thickness: 1 };

const docWith = (shape: Shape): Doc => drawOnLayer(createDocument('t.nfl'), 0, 0, shape);
const shapeOf = (d: Doc): Shape => d.timelines[0]!.layers[0]!.keyframes[0]!.shape;

describe('documentDifference exato', () => {
  it('exato: -0 igual a 0, undefined igual a ausente, ordem das chaves livre, Uint8Array byte a byte, o caminho da 1ª diferença', () => {
    expect(documentDifference({ a: 1 }, { a: 1 })).toBeNull();
    expect(documentDifference({ a: -0 }, { a: 0 })).toBeNull();
    expect(documentDifference({ a: undefined, b: 2 }, { b: 2 })).toBeNull();
    expect(documentDifference({ a: 1, b: { c: 2, d: 3 } }, { b: { d: 3, c: 2 }, a: 1 })).toBeNull();
    expect(documentDifference({ bytes: new Uint8Array([1, 2, 3]) }, { bytes: new Uint8Array([1, 2, 3]) })).toBeNull();
    expect(documentDifference({ bytes: new Uint8Array([1, 2, 3]) }, { bytes: new Uint8Array([1, 9, 3]) })).toBe('bytes: o byte 1 é 2 contra 9');
    expect(documentDifference({ bytes: new Uint8Array([1, 2]) }, { bytes: new Uint8Array([1, 2, 3]) })).toBe('bytes: 2 bytes contra 3');

    expect(documentDifference(1, 2)).toBe('(raiz): 1 contra 2');
    expect(documentDifference({ timelines: [{ layers: [{ name: 'A' }, { name: 'B' }] }] }, { timelines: [{ layers: [{ name: 'A' }, { name: 'C' }] }] })).toBe(
      'timelines[0].layers[1].name: "B" contra "C"',
    );
    expect(documentDifference({ list: [1, 2] }, { list: [1, 2, 3] })).toBe('list: lista de 2 itens contra 3');
    expect(documentDifference({ a: 1 }, { a: 1, b: 2 })).toBe('b: undefined (undefined) contra 2 (number)');
    expect(documentDifference({ a: [1] }, { a: { 0: 1 } })).toBe('a: lista (array) contra objeto (object)');
    expect(documentDifference({ a: null }, { a: 0 })).toBe('a: null (null) contra 0 (number)');
    // Texto diferente, booleano diferente e NaN (nunca igual: a regra `finite` o recusa antes).
    expect(documentDifference({ a: 'x' }, { a: 'y' })).toBe('a: "x" contra "y"');
    expect(documentDifference({ a: true }, { a: false })).toBe('a: true contra false');
    expect(documentDifference({ a: NaN }, { a: NaN })).toBe('a: NaN contra NaN');
    // A primeira diferença na ordem do documento, não a de uma lista mais adiante.
    expect(documentDifference({ a: { x: 1 }, b: 2 }, { a: { x: 9 }, b: 3 })).toBe('a.x: 1 contra 9');
  });

  it('exato: o mesmo objeto, o mesmo documento e uma cópia funda são iguais; não muda o que recebe', () => {
    const doc = createDocument('t.nfl');
    expect(documentDifference(doc, doc)).toBeNull();
    expect(documentDifference(doc, JSON.parse(JSON.stringify(doc)))).toBeNull();
    const frozen = Object.freeze({ list: Object.freeze([Object.freeze({ a: 1 })]) });
    expect(documentDifference(frozen, { list: [{ a: 1 }] })).toBeNull();
  });

  it('exato: iterativo (1.000.000 de níveis não estouram a pilha) e a mensagem cabe em 300 caracteres', () => {
    let a: unknown = 1;
    let b: unknown = 2;
    for (let i = 0; i < 1_000_000; i++) {
      a = [a];
      b = [b];
    }
    const text = documentDifference(a, b)!;
    expect(text.endsWith('contra 2') || text.endsWith('…')).toBe(true);
    expect(text.length).toBeLessThanOrEqual(300);
    expect(documentDifference({ [`${'k'.repeat(500)}`]: 1 }, { [`${'k'.repeat(500)}`]: 2 })!.length).toBeLessThanOrEqual(300);
  });
});

describe('documentDifference no modo do desenho', () => {
  /** O oval cortado por um retângulo de seleção e solto sem mover: os pontos do corte ficam nas curvas. */
  const cutOval = () => {
    const doc = docWith(ovalShape({ left: 0, top: 0, right: 100, bottom: 60 }, RED, BLACK));
    const pick = marqueeOnLayers(stageShownDoc(doc, 0), 0, { left: 40, top: -10, right: 140, bottom: 40 }, null, undefined, { contactSensitive: true });
    expect(pick.selection).not.toBeNull();
    return { doc, released: commitStageSelection(doc, pick.selection) };
  };

  it('drawing: oval cortado pelo select_rect e solto é o mesmo desenho; movido 1 px, outra cor, sem um pedaço ou traço mais grosso não é', () => {
    const { doc, released } = cutOval();
    // As arestas diferem (os pontos do corte), o desenho não.
    expect(shapeOf(released).edges.length).toBeGreaterThan(shapeOf(doc).edges.length);
    expect(documentDifference(doc, released, 'exact')).not.toBeNull();
    expect(documentDifference(doc, released, 'drawing')).toBeNull();
    expect(documentDifference(released, doc, 'drawing')).toBeNull();

    const base = docWith(rectangleShape({ left: 10, top: 10, right: 90, bottom: 50 }, RED, BLACK));
    expect(documentDifference(base, docWith(rectangleShape({ left: 10, top: 10, right: 90, bottom: 50 }, RED, BLACK)), 'drawing')).toBeNull();
    // Movido 1 px: a caixa sai da tolerância.
    expect(documentDifference(base, docWith(rectangleShape({ left: 11, top: 10, right: 91, bottom: 50 }, RED, BLACK)), 'drawing')).toMatch(/^timelines\[0\]\.layers\[0\]\.keyframes\[0\]\.shape: a caixa da pintura #ff0000 difere/);
    // Outra cor: a pintura só existe de um lado.
    expect(documentDifference(base, docWith(rectangleShape({ left: 10, top: 10, right: 90, bottom: 50 }, BLUE, BLACK)), 'drawing')).toMatch(/a pintura #ff0000 só existe no primeiro desenho/);
    // Sem um pedaço: a área cai.
    expect(documentDifference(base, docWith(rectangleShape({ left: 10, top: 10, right: 60, bottom: 50 }, RED, BLACK)), 'drawing')).toMatch(/a área da pintura #ff0000 é 3200 contra 2000/);
    // Traço mais grosso: é outra classe de traço.
    expect(documentDifference(base, docWith(rectangleShape({ left: 10, top: 10, right: 90, bottom: 50 }, RED, { ...BLACK, thickness: 3 })), 'drawing')).toMatch(/o traço #000000 de espessura 1 só existe no primeiro desenho/);
    // Sem o traço: o traço só existe de um lado.
    expect(documentDifference(base, docWith(rectangleShape({ left: 10, top: 10, right: 90, bottom: 50 }, RED, null)), 'drawing')).toMatch(/o traço #000000 de espessura 1 só existe no primeiro desenho/);
    expect(documentDifference(docWith(rectangleShape({ left: 10, top: 10, right: 90, bottom: 50 }, RED, null)), base, 'drawing')).toMatch(/só existe no segundo desenho/);
    // O resto do documento segue exato no modo do desenho.
    expect(documentDifference(base, { ...base, width: 551 }, 'drawing')).toBe('width: 550 contra 551');
  });

  it('drawing: a tolerância cobre os pontos do corte e não mais que isso', () => {
    const base = docWith(rectangleShape({ left: 0, top: 0, right: 100, bottom: 100 }, RED, null));
    // Um desvio de um twip na borda direita passa (a caixa tolera 0,1 px; a área, 0,01 mais 0,05 por px de perímetro).
    expect(documentDifference(base, docWith(rectangleShape({ left: 0, top: 0, right: 100.05, bottom: 100 }, RED, null)), 'drawing')).toBeNull();
    expect(documentDifference(base, docWith(rectangleShape({ left: 0, top: 0, right: 100.2, bottom: 100 }, RED, null)), 'drawing')).not.toBeNull();
    expect(DRAWING_TOLERANCE.box).toBe(0.1);
  });

  it('drawingSignature: área, perímetro, comprimento e caixa de um retângulo com traço', () => {
    const sig = drawingSignature(rectangleShape({ left: 10, top: 20, right: 110, bottom: 70 }, RED, BLACK));
    expect([...sig.fills.keys()]).toEqual(['#ff0000']);
    const fill = sig.fills.get('#ff0000')!;
    expect(fill.area).toBeCloseTo(5000, 6);
    expect(fill.perimeter).toBeCloseTo(300, 6);
    expect(fill.box).toEqual({ minX: 10, minY: 20, maxX: 110, maxY: 70 });
    expect(sig.strokes).toHaveLength(1);
    expect(sig.strokes[0]!.stroke).toEqual(BLACK);
    expect(sig.strokes[0]!.length).toBeCloseTo(300, 6);
    expect(sig.strokes[0]!.box).toEqual({ minX: 10, minY: 20, maxX: 110, maxY: 70 });
    // Sem traço e sem preenchimento: assinatura vazia.
    const none = drawingSignature({ edges: [] });
    expect(none.fills.size).toBe(0);
    expect(none.strokes).toEqual([]);
    // Um oval: a área é a da elipse (a curva tem o comprimento verdadeiro, não o de 5 pontos).
    const oval = drawingSignature(ovalShape({ left: 0, top: 0, right: 100, bottom: 60 }, RED, null)).fills.get('#ff0000')!;
    expect(oval.area).toBeGreaterThan(Math.PI * 50 * 30 * 0.99);
    expect(oval.area).toBeLessThan(Math.PI * 50 * 30 * 1.01);
  });
});

describe('edgeSetDifference', () => {
  const GREEN: Stroke = { color: '#00ff00', thickness: 1 };
  const reversedEdge = (e: Shape['edges'][number]): Shape['edges'][number] => ({ ...e, seg: reverse(e.seg), left: e.right, right: e.left });

  it('edgeSetDifference: ordem e sentido livres; aresta a mais, controle, lado e traço diferentes acusados', () => {
    const oval = ovalShape({ left: 0, top: 0, right: 40, bottom: 20 }, RED, BLACK);
    expect(edgeSetDifference(oval, oval)).toBeNull();
    expect(edgeSetDifference({ edges: [] }, { edges: [] })).toBeNull();
    // Ordem das arestas e sentido de cada uma (invertida troca left e right) não contam.
    const shuffled = { edges: [...oval.edges].reverse().map((e, i) => (i % 2 ? reversedEdge(e) : e)) };
    expect(edgeSetDifference(oval, shuffled)).toBeNull();
    expect(edgeSetDifference(shuffled, oval)).toBeNull();
    // Não muda nada do que recebe.
    expect(oval.edges[0]!.right).toBe(RED);
    // Uma aresta a mais, de um lado e do outro, com o número de arestas e o que só existe de cada lado.
    const rect = rectangleShape({ left: 0, top: 0, right: 10, bottom: 10 }, RED, null);
    const fewer = { edges: rect.edges.slice(1) };
    expect(edgeSetDifference(rect, fewer)).toBe('4 edges against 3; only in the first: (0, 0) to (10, 0) [-|#ff0000]; only in the second: none');
    expect(edgeSetDifference(fewer, rect)).toBe('3 edges against 4; only in the first: none; only in the second: (0, 0) to (10, 0) [-|#ff0000]');
    // O controle diferente (curva igual nas pontas), o lado trocado de verdade (sem inverter a aresta), a cor e o traço.
    const moved = { edges: oval.edges.map((e, i) => (i === 2 ? { ...e, seg: curveSeg(e.seg.a, [e.seg.c[0] + 0.05, e.seg.c[1]], e.seg.b) } : e)) };
    expect(edgeSetDifference(oval, moved)).toMatch(/^8 edges against 8; only in the first: .* via .*only in the second: .* via /);
    const swapped = { edges: rect.edges.map((e, i) => (i === 0 ? { ...e, left: e.right, right: null } : e)) };
    expect(edgeSetDifference(rect, swapped)).not.toBeNull();
    const blue = { edges: rect.edges.map((e, i) => (i === 0 ? { ...e, right: BLUE } : e)) };
    expect(edgeSetDifference(rect, blue)).toContain('#0000ff');
    const stroked = { edges: rect.edges.map((e, i) => (i === 0 ? { ...e, stroke: GREEN } : e)) };
    expect(edgeSetDifference(rect, stroked)).toContain('stroke #00ff00 1');
    // Uma aresta duplicada conta: o casamento é um a um.
    const twin = { edges: [...rect.edges, rect.edges[0]!] };
    expect(edgeSetDifference(rect, twin)).toContain('4 edges against 5');
    // Mais de três sem par: só três em cada lado e quantas faltam.
    const many = edgeSetDifference(oval, { edges: [] });
    expect(many).toContain('and 5 more');
    expect(many).toContain('only in the second: none');
  });

  it('é rápida: 4.000 arestas em ordem trocada comparam em bem menos de um segundo', () => {
    const edges = Array.from({ length: 4000 }, (_, i) => lineShape([i, 0], [i, 5], BLACK).edges[0]!);
    const started = performance.now();
    expect(edgeSetDifference({ edges }, { edges: [...edges].reverse().map((e, i) => (i % 2 ? reversedEdge(e) : e)) })).toBeNull();
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
