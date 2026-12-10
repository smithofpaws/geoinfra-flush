// Snap to Objects e Snap Align: as regras puras, em números redondos. A comparação com o original (as referências de
//
import { describe, expect, it } from 'vitest';
import { translation } from './affine';
import type { SnapAlignSettings } from './document';
import { createDocument, createLayer, setFrameContent, setLayerShape, type Doc, type FrameContent, type GroupElement } from './document';
import { constrainBox, constrainLine } from './drawingTools';
import type { Box, Point } from './geometry';
import { groupsOnly, selectionBox } from './group';
import { lift, selectAll } from './selection';
import { lineShape, mergeShapes, ovalShape, rectangleShape, type Shape } from './shape';
import { INITIAL_TOOL_OPTION_VALUES } from './toolOptions';
import { sampleField, textElement } from './text/fixtures';
import {
  FACTORY_SNAP_DISTANCES,
  FACTORY_SNAP_SETTINGS,
  chooseSnap,
  newDocumentSnap,
  NO_SNAP_TARGETS,
  SESSION_SNAP_DISTANCES,
  instanceMoveSource,
  joinSnapTargets,
  moveSnapSource,
  reshapeSnapShape,
  selectionSnapTargets,
  snapAlign,
  snapDrawEnd,
  guideFirst,
  snapDrawStart,
  snapMove,
  snapPivot,
  snapReshape,
  snapRotation,
  snapTargets,
  textSnapPoints,
  snapToAxes,
  snapToGuides,
  snapToTargets,
  snapPointWith,
  snapToGrid,
  snapToPixels,
  pixelSnapOffset,
  stageSnapTargets,
  withoutEdgesAt,
  type DrawSnap,
  type GridSnap,
  type GuideSnap,
  type SnapTargets,
} from './snap';
import { buildFrameScene } from './frameScenario';
import { marqueeOnLayers, moveStageSelection } from './multiLayer';
import { stageSnapTargets as stageTargets, stageSelectionSnapTargets } from './snap';

const BLACK = { color: '#000000', thickness: 1 };
const RED = { color: '#ff0000' };

const rect = (l: number, t: number, r: number, b: number, fill: { color: string } | null = RED): Shape => rectangleShape({ left: l, top: t, right: r, bottom: b }, fill, BLACK);
const oval = (l: number, t: number, r: number, b: number): Shape => ovalShape({ left: l, top: t, right: r, bottom: b }, RED, BLACK);
const group = (shape: Shape, extra: Partial<GroupElement> = {}): GroupElement => ({ kind: 'group', shape, elements: [], ...extra });
const content = (shape: Shape, elements: GroupElement[] = []): FrameContent => ({ shape, elements });
const targetsOf = (...contents: FrameContent[]): SnapTargets => snapTargets(contents);
const box = (minX: number, minY: number, maxX: number, maxY: number): Box => ({ minX, minY, maxX, maxY });
const near = (p: Point, q: Point, tol = 1e-6) => Math.abs(p[0] - q[0]) <= tol && Math.abs(p[1] - q[1]) <= tol;

/** O retângulo [100,100,300,200] solto: o cenário da maioria dos casos do original. */
const A = (): SnapTargets => targetsOf(content(rect(100, 100, 300, 200)));

/** Congela o objeto inteiro: qualquer escrita nele estoura (os módulos ES são estritos). */
function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

describe('estado de fábrica', () => {
  it('FACTORY_SNAP_SETTINGS: Snap to Objects e Snap Align ligados; INITIAL_TOOL_OPTION_VALUES.snapToObjects é o mesmo valor', () => {
    expect(FACTORY_SNAP_SETTINGS).toEqual({ snapToObjects: true, snapAlign: true });
    expect(INITIAL_TOOL_OPTION_VALUES.snapToObjects).toBe(FACTORY_SNAP_SETTINGS.snapToObjects);
  });

  it('as distâncias de fábrica e as do original (tabela)', () => {
    expect(FACTORY_SNAP_DISTANCES).toEqual({ objects: 10, rotation: 10, align: 3, pencil: 6, sourceFactor: 4 });
    expect(SESSION_SNAP_DISTANCES).toEqual({ objects: 4, rotation: 10, align: 1, pencil: 3, sourceFactor: 4 });
  });
});

describe('snapToTargets', () => {
  it('U1 ponta ou meio de reta a menos do raio ganha de aresta mais perto; sem ponto, o ponto da aresta mais perto; d = raio não gruda', () => {
    const t = A();
    // Canto a 3,6 px: vai para o canto.
    expect(snapToTargets(t, [97, 98], 4)).toEqual({ point: [100, 100], snapped: true });
    // O meio do lado a 3,6 px ganha do ponto da aresta a 3 px.
    expect(snapToTargets(t, [97, 152], 4)).toEqual({ point: [100, 150], snapped: true });
    // O meio a 4,2 px já está fora do raio: vale o ponto da aresta.
    expect(snapToTargets(t, [97, 153], 4)).toEqual({ point: [100, 153], snapped: true });
    // Um lado a 3 px e a 3,95 px gruda; a 4 px, não (d < raio).
    expect(snapToTargets(t, [180, 97], 4).point).toEqual([180, 100]);
    expect(snapToTargets(t, [180, 96.05], 4).snapped).toBe(true);
    expect(snapToTargets(t, [180, 96], 4)).toEqual({ point: [180, 96], snapped: false });
    // Dentro do preenchimento, longe de tudo: nada.
    expect(snapToTargets(t, [200, 150], 4)).toEqual({ point: [200, 150], snapped: false });
    // O raio de fábrica: 9 px gruda e 10 não.
    expect(snapToTargets(t, [180, 91], 10).point).toEqual([180, 100]);
    expect(snapToTargets(t, [180, 90], 10).snapped).toBe(false);
  });

  it('U1 sem alvos nada gruda; empate de arestas: a primeira na ordem do modelo', () => {
    expect(snapToTargets(NO_SNAP_TARGETS, [5, 5], 10)).toEqual({ point: [5, 5], snapped: false });
    // A 3 px de dois lados (o canto a 4,2 px): ganha o primeiro lado do retângulo (o de cima).
    const tie = snapToTargets(A(), [297, 103], 4);
    expect(tie).toEqual({ point: [297, 100], snapped: true });
  });

  it("U1 preferred 'vertices': só as pontas das retas são preferidas (o Pencil), o meio do lado não ganha da aresta mais perto", () => {
    const t = A();
    // A 5,8 px do meio do lado de cima (200,100) e a 3 px do lado: com o meio preferido vai para ele; só com vértices, para o ponto da aresta.
    expect(snapToTargets(t, [205, 97], 6)).toEqual({ point: [200, 100], snapped: true });
    expect(snapToTargets(t, [205, 97], 6, 'vertices')).toEqual({ point: [205, 100], snapped: true });
    // O canto continua preferido.
    expect(snapToTargets(t, [97, 98], 6, 'vertices')).toEqual({ point: [100, 100], snapped: true });
    expect(t.vertices).toHaveLength(4);
  });

  it('U2 a junção de duas curvas não é ponto preferido: o oval só tem arestas, e o ponto devolvido está na curva', () => {
    const t = targetsOf(content(oval(350, 100, 450, 200)));
    expect(t.points).toHaveLength(0);
    expect(t.segments).toHaveLength(8);
    const s = snapToTargets(t, [347, 150], 4);
    expect(s.snapped).toBe(true);
    expect(near(s.point, [350, 150], 0.35)).toBe(true);
    // Um oval agrupado com um retângulo: os pontos preferidos são só os do retângulo.
    const both = targetsOf(content(rect(100, 100, 300, 200), [group(oval(350, 100, 450, 200))]));
    expect(both.points).toHaveLength(8);
  });

  it('o meio de uma aresta curva não é alvo preferido; um lado reto de preenchimento só (sem traço) é alvo', () => {
    const fillOnly = targetsOf(content(rectangleShape({ left: 0, top: 0, right: 100, bottom: 50 }, RED, null)));
    expect(snapToTargets(fillOnly, [2, 25], 4)).toEqual({ point: [0, 25], snapped: true });
  });
});

describe('snapTargets', () => {
  it('U3 grupo com matriz e Drawing Object entram transformados; caixas de baixo para cima (desenho solto, depois os elementos)', () => {
    const moved = group(rect(100, 100, 200, 200), { matrix: translation(50, 0) });
    const drawingObject = group(rect(300, 300, 340, 340), { drawingObject: true });
    const t = targetsOf(content(rect(0, 0, 10, 10), [group(rect(100, 100, 200, 200)), moved, drawingObject]));
    expect(t.boxes).toEqual([box(0, 0, 10, 10), box(100, 100, 200, 200), box(150, 100, 250, 200), box(300, 300, 340, 340)]);
    expect(t.points.some((p) => near(p, [150, 100]))).toBe(true);
    expect(t.points.some((p) => near(p, [250, 200]))).toBe(true);
    expect(t.points.some((p) => near(p, [340, 340]))).toBe(true);
  });

  it('snapTargets: o grupo masking só dá os pontos das mascaradas dentro da Mask; boxes = a caixa cortada', () => {
    // Mascarada 0..100, Mask 20..80: só o que está dentro da silhueta entra; a Mask em si não dá ponto.
    const masking = group({ edges: [] }, { masking: true, elements: [group(rect(0, 0, 100, 100)), group(rect(20, 20, 80, 80))] });
    const t = targetsOf(content({ edges: [] }, [masking]));
    expect(t.boxes).toEqual([box(20, 20, 80, 80)]);
    // Os cantos da mascarada (0,0 e 100,100) estão fora da silhueta; os da Mask não contam como ponto (não é desenhada).
    expect(t.points.some((p) => near(p, [0, 0]))).toBe(false);
    expect(t.points.some((p) => near(p, [100, 100]))).toBe(false);
    expect(t.points.some((p) => near(p, [20, 20]))).toBe(false);
  });

  it('U3 grupos aninhados entram; a caixa do grupo é a do conteúdo inteiro e as caixas de uma camada vazia não existem', () => {
    const inner = group(rect(400, 400, 420, 420));
    const outer = group(rect(100, 100, 200, 200), { elements: [inner] });
    const t = targetsOf(content({ edges: [] }, [outer]));
    expect(t.boxes).toEqual([box(100, 100, 420, 420)]);
    expect(t.points.some((p) => near(p, [420, 420]))).toBe(true);
    expect(targetsOf(content({ edges: [] }), content({ edges: [] })).boxes).toEqual([]);
  });

  it('o meio de cada aresta reta é ponto, sem repetir os cantos que duas arestas dividem', () => {
    const t = A();
    expect(t.points).toHaveLength(8);
    expect(t.points.filter((p) => near(p, [100, 100]))).toHaveLength(1);
    expect(t.points.some((p) => near(p, [200, 100]))).toBe(true);
    expect(t.segments).toHaveLength(4);
  });
});

/** Um documento de três camadas (a do topo é a 0) com um retângulo em cada. */
function threeLayers(): Doc {
  let doc = createDocument();
  const layers = [createLayer(1), createLayer(2), createLayer(3)];
  layers[1] = { ...layers[1]!, locked: true };
  layers[2] = { ...layers[2]!, visible: false };
  doc = { ...doc, timelines: [{ ...doc.timelines[0]!, layers }] };
  doc = setLayerShape(doc, 0, 0, rect(0, 0, 10, 10));
  doc = setLayerShape(doc, 1, 0, rect(100, 100, 110, 110));
  doc = setLayerShape(doc, 2, 0, rect(200, 200, 210, 210));
  return doc;
}

describe('stageSnapTargets', () => {
  it('U4 camadas visíveis (trancadas também, ocultas não), de baixo para cima', () => {
    const t = stageSnapTargets(threeLayers(), 0, null, { selection: null, includeSelection: true });
    expect(t.boxes).toEqual([box(100, 100, 110, 110), box(0, 0, 10, 10)]);
  });

  it('U4 na edição no lugar só a camada editada é alvo', () => {
    const t = stageSnapTargets(threeLayers(), 0, 0, { selection: null, includeSelection: true });
    expect(t.boxes).toEqual([box(0, 0, 10, 10)]);
  });

  it('U4 sem a seleção (includeSelection false) a parte solta e os grupos selecionados saem; com ela, entram onde estão', () => {
    const shape = mergeShapes({ edges: [] }, rect(0, 0, 10, 10));
    const lifted = { ...selectAll(shape), dx: 5, dy: 0 };
    let doc = createDocument();
    doc = setFrameContent(doc, 0, 0, content(shape, [group(rect(100, 100, 120, 120)), group(rect(200, 200, 220, 220))]));
    const placed = { layer: 0, frame: 0, lifted, groups: [1] };
    const without = stageSnapTargets(doc, 0, null, { selection: placed, includeSelection: false });
    expect(without.boxes).toEqual([box(100, 100, 120, 120)]);
    const withIt = stageSnapTargets(doc, 0, null, { selection: placed, includeSelection: true });
    // A parte solta já deslocada em dx = 5 (e os dois grupos).
    expect(withIt.boxes).toEqual([box(5, 0, 15, 10), box(100, 100, 120, 120), box(200, 200, 220, 220)]);
  });

  it('U4 replaceShape troca o desenho solto da camada pelo do aperto', () => {
    const doc = threeLayers();
    const t = stageSnapTargets(doc, 0, null, { selection: null, includeSelection: true, replaceShape: { layer: 0, shape: rect(50, 50, 60, 60) } });
    expect(t.boxes).toEqual([box(100, 100, 110, 110), box(50, 50, 60, 60)]);
  });

  it('o quadro sem keyframe na camada não conta', () => {
    const t = stageSnapTargets(threeLayers(), 7, null, { selection: null, includeSelection: true });
    expect(t.boxes).toEqual([]);
  });
});

describe('selectionSnapTargets e joinSnapTargets', () => {
  it('só a seleção: a parte solta no deslocamento atual e os grupos selecionados; a caixa é a da seleção', () => {
    const shape = mergeShapes({ edges: [] }, rect(0, 0, 10, 10));
    const c = content(shape, [group(rect(100, 100, 120, 120))]);
    const sel = { lifted: { ...selectAll(shape), dx: 20, dy: 0 }, groups: [0] };
    const t = selectionSnapTargets(c, sel);
    expect(t.boxes).toEqual([selectionBox(c, sel)]);
    expect(t.points.some((p) => near(p, [20, 0]))).toBe(true);
    expect(t.points.some((p) => near(p, [120, 120]))).toBe(true);
  });

  it('joinSnapTargets: a e depois b', () => {
    const a = A();
    const b = targetsOf(content(rect(400, 400, 410, 410)));
    const j = joinSnapTargets(a, b);
    expect(j.points).toEqual([...a.points, ...b.points]);
    expect(j.segments).toEqual([...a.segments, ...b.segments]);
    expect(j.boxes).toEqual([...a.boxes, ...b.boxes]);
  });

  it('withoutEdgesAt: tira as arestas com uma ponta nos pontos e devolve outra forma', () => {
    const shape = rect(100, 100, 300, 200);
    const out = withoutEdgesAt(shape, [[300, 200]]);
    expect(out).not.toBe(shape);
    expect(out.edges).toHaveLength(2);
    expect(withoutEdgesAt(shape, [])).not.toBe(shape);
    expect(withoutEdgesAt(shape, []).edges).toHaveLength(4);
  });
});

describe('snapToAxes', () => {
  it('U5 a horizontal ou a vertical do começo a menos do raio; empate fica a horizontal; sem nenhuma, null', () => {
    expect(snapToAxes([100, 100], [200, 103], 4)).toEqual([200, 100]);
    expect(snapToAxes([100, 100], [103, 200], 4)).toEqual([100, 200]);
    // A 3 px dos dois eixos: a horizontal.
    expect(snapToAxes([100, 100], [103, 103], 4)).toEqual([103, 100]);
    // O eixo mais perto ganha.
    expect(snapToAxes([100, 100], [102, 103], 4)).toEqual([100, 103]);
    expect(snapToAxes([100, 100], [200, 104], 4)).toBeNull();
    expect(snapToAxes([100, 100], [200, 109], 10)).toEqual([200, 100]);
  });
});

describe('desenho: começo e fim', () => {
  const draw = (t: SnapTargets, distances = SESSION_SNAP_DISTANCES, pixel = 1): DrawSnap => ({ targets: t, distances, pixel });

  it('snapDrawStart: o ímã desligado (null) devolve o ponto; ligado, o Snap to Objects com o raio de tela × pixel', () => {
    expect(snapDrawStart(null, [97, 98])).toEqual({ point: [97, 98], snapped: false });
    expect(snapDrawStart(draw(A()), [97, 98])).toEqual({ point: [100, 100], snapped: true });
    // A 200% (pixel 0,5) o raio é de 2 unidades do desenho: 1,5 gruda, 2 não.
    expect(snapDrawStart(draw(A(), SESSION_SNAP_DISTANCES, 0.5), [180, 98.5]).snapped).toBe(true);
    expect(snapDrawStart(draw(A(), SESSION_SNAP_DISTANCES, 0.5), [180, 98]).snapped).toBe(false);
  });

  it('U6 Line: objeto ganha do eixo; sem objeto, a horizontal ou a vertical do começo; longe de tudo, livre', () => {
    const t = A();
    // Objeto: o fim a 3 px do lado de um retângulo.
    expect(snapDrawEnd(draw(t), 'line', [340, 150], [303, 150], false)).toEqual({ point: [300, 150], snapped: true });
    // Objeto ganha do eixo (a horizontal do começo estaria a 2 px).
    expect(snapDrawEnd(draw(t), 'line', [40, 170], [97, 172], false)).toEqual({ point: [100, 172], snapped: true });
    // Só o eixo: 3 px da horizontal, longe de tudo.
    expect(snapDrawEnd(draw(t), 'line', [360, 40], [160, 43], false)).toEqual({ point: [160, 40], snapped: true });
    expect(snapDrawEnd(draw(t), 'line', [360, 40], [160, 45], false)).toEqual({ point: [160, 45], snapped: false });
  });

  it('U6 Line exatamente sobre a horizontal do começo: o fim é o do mouse e o anel fica livre; a 1 px dela o anel é o grande', () => {
    const t = A();
    expect(snapDrawEnd(draw(t), 'line', [360, 60], [336, 60], false)).toEqual({ point: [336, 60], snapped: false });
    expect(snapDrawEnd(draw(t), 'line', [360, 60], [336, 61], false)).toEqual({ point: [336, 60], snapped: true });
  });

  it('U6 Rectangle e Oval: só o objeto, sem eixo e sem Snap Align; com Shift o Shift decide e não gruda', () => {
    const t = A();
    expect(snapDrawEnd(draw(t), 'rectangle', [420, 30], [302, 98], false)).toEqual({ point: [300, 100], snapped: true });
    expect(snapDrawEnd(draw(t), 'oval', [360, 40], [160, 43], false)).toEqual({ point: [160, 43], snapped: false });
    const shifted = snapDrawEnd(draw(t), 'rectangle', [420, 30], [302, 98], true);
    expect(shifted.snapped).toBe(false);
    expect(shifted.point).toEqual(constrainBox([420, 30], [302, 98]));
  });

  it('U6 Line com Shift: preso em 45°, o fim escorrega pelo raio até o lado que está a menos do raio (não vai ao canto fora do raio de 45°)', () => {
    // Começo (339,95; 62); o mouse em (302, 98) preso em 45° cai em (302,97; 98,98), a 3 px do lado x = 300.
    const start: Point = [339.95, 62];
    const s = snapDrawEnd(draw(A()), 'line', start, [302, 98], true);
    expect(s.snapped).toBe(true);
    expect(s.point[0]).toBeCloseTo(300, 6);
    expect(s.point[1]).toBeCloseTo(101.95, 6);
    // Nada a menos do raio do fim preso: o fim preso.
    const free = snapDrawEnd(draw(A()), 'line', [60, 240], [97, 203], true);
    expect(free.snapped).toBe(false);
    expect(free.point).toEqual(constrainLine([60, 240], [97, 203]));
  });

  it('U6 Line com Shift: sem mover o mouse não há raio, e um lado paralelo ao raio não é cruzamento (um clique não desenha uma reta pelo lado)', () => {
    // O começo no meio do lado de cima (150,100): clicar com Shift não escorrega para as pontas do lado.
    expect(snapDrawEnd(draw(A()), 'line', [150, 100], [150, 100], true)).toEqual({ point: [150, 100], snapped: false });
    // Arrastando pelo próprio lado a 45° do eixo (reta a 0°): só cruzamentos de verdade; sobre o lado o fim fica preso.
    const along = snapDrawEnd(draw(A()), 'line', [150, 100], [200, 101], true);
    expect(along.snapped).toBe(false);
  });

  it('U6 o ímã desligado (null) devolve o ponto preso pelo Shift', () => {
    expect(snapDrawEnd(null, 'line', [0, 0], [100, 30], false)).toEqual({ point: [100, 30], snapped: false });
    expect(snapDrawEnd(null, 'line', [0, 0], [100, 30], true)).toEqual({ point: constrainLine([0, 0], [100, 30]), snapped: false });
    expect(snapDrawEnd(null, 'oval', [0, 0], [100, 30], true)).toEqual({ point: constrainBox([0, 0], [100, 30]), snapped: false });
  });
});

describe('mover: o ponto que gruda', () => {
  // O retângulo agrupado [100,100,300,180] e o oval agrupado [100,220,200,300].
  const own = (g: GroupElement) => selectionSnapTargets(content({ edges: [] }, [g]), groupsOnly({ edges: [] }, [0]));

  it('U7 ponto preferido a menos de R ganha; senão o mais perto entre a aresta e o centro; senão o mouse', () => {
    const r = own(group(rect(100, 100, 300, 180)));
    // R = 40 (fábrica): o meio do lado de cima a 20,1 px ganha da aresta a 2 px.
    expect(moveSnapSource(r, [200, 140], [180, 102], 40)).toEqual([200, 100]);
    // O meio a 40,2 px e o canto a 60: o ponto da aresta.
    expect(moveSnapSource(r, [200, 140], [160, 104], 40)).toEqual([160, 100]);
    // R = 16 (sessão): o centro a 10 ganha do lado a 30.
    expect(moveSnapSource(r, [200, 140], [200, 130], 16)).toEqual([200, 140]);
    // Longe de tudo: o próprio mouse.
    expect(moveSnapSource(r, [200, 140], [250, 150], 8)).toEqual([250, 150]);
    // Sem caixa (seleção vazia) e sem alvos: o mouse.
    expect(moveSnapSource(NO_SNAP_TARGETS, null, [1, 2], 16)).toEqual([1, 2]);
  });

  it('U7 o oval não tem ponto preferido: a curva a 24 px ganha do centro a 26 e, a 20 px da curva e 30 do centro, só com R = 40', () => {
    const o = own(group(oval(100, 220, 200, 300)));
    expect(moveSnapSource(o, [150, 260], [176, 260], 40)[0]).toBeCloseTo(200, 1);
    // Sessão (R = 16): curva a 20 e centro a 30, nada: o mouse.
    expect(moveSnapSource(o, [150, 260], [180, 260], 16)).toEqual([180, 260]);
    // Sessão: o centro a 15,1 px.
    expect(moveSnapSource(o, [150, 260], [165, 262], 16)).toEqual([150, 260]);
  });
});

describe('snapAlign', () => {
  const stage = { width: 550, height: 400 };
  // G2 é o grupo [300,130,400,190] e a seleção é G1 (100 de largura, 80 de altura).
  const G2 = box(300, 130, 400, 190);

  it('U9 mesmo lado e lado oposto: o topo com o topo e o lado direito com o esquerdo; centros não', () => {
    const top = snapAlign(box(100, 129, 200, 209), [G2], stage, 1, 1);
    expect(top.shift).toEqual([0, 1]);
    expect(top.guides).toHaveLength(1);
    const edge = snapAlign(box(199, 140, 299, 220), [G2], stage, 1, 1);
    expect(edge.shift).toEqual([1, 0]);
    // A base da seleção com o topo de G2 (lado oposto).
    expect(snapAlign(box(100, 49, 200, 129), [G2], stage, 1, 1).shift).toEqual([0, 1]);
    // Centros alinhados (a 20 px do topo) e a 2 px dos centros: nada.
    expect(snapAlign(box(100, 120, 200, 200), [G2], stage, 3, 1)).toEqual({ shift: [0, 0], guides: [] });
    // Fora da tolerância (d ≤ t, 2 px para t = 1): nada.
    expect(snapAlign(box(100, 128, 200, 208), [G2], stage, 1, 1)).toEqual({ shift: [0, 0], guides: [] });
    expect(snapAlign(box(100, 128, 200, 208), [G2], stage, 2, 1).shift).toEqual([0, 2]);
  });

  it('U9 a borda do palco (0, largura, altura) e dois eixos ao mesmo tempo', () => {
    const left = snapAlign(box(1, 100, 101, 180), [], stage, 1, 1);
    expect(left.shift).toEqual([-1, 0]);
    expect(left.guides).toEqual([{ from: [0, 80], to: [0, 200] }]);
    const right = snapAlign(box(449, 100, 549, 180), [], stage, 1, 1);
    expect(right.shift).toEqual([1, 0]);
    const both = snapAlign(box(1, 129, 101, 209), [G2], stage, 1, 1);
    expect(both.shift).toEqual([-1, 1]);
    expect(both.guides).toHaveLength(2);
  });

  it('U9 uma linha por eixo: a borda mais perto; empate, a de cima ou a da esquerda; vários objetos na mesma borda, o primeiro da pilha', () => {
    // Largura igual à de G2: esquerda com esquerda e direita com direita (x = 300 e x = 400): só a da esquerda.
    const wide = snapAlign(box(299, 200, 399, 280), [G2], stage, 1, 1);
    expect(wide.shift).toEqual([1, 0]);
    expect(wide.guides).toHaveLength(1);
    expect(wide.guides[0]!.from[0]).toBe(300);
    // Altura igual (topo e base com G2): só a do topo.
    const tall = snapAlign(box(100, 131, 200, 191), [G2], stage, 1, 1);
    expect(tall.guides).toHaveLength(1);
    expect(tall.guides[0]!.from[1]).toBe(130);
    // Dois objetos com o topo em 130: a linha liga ao primeiro (de baixo na pilha).
    const G4 = box(450, 130, 520, 170);
    const first = snapAlign(box(100, 131, 200, 211), [G2, G4], stage, 1, 1);
    expect(first.guides).toEqual([{ from: [40, 130], to: [460, 130] }]);
    // E ao contrário: G4 primeiro, a linha vai de G1 até G4 (100..520 = 420 px, 20% = 84).
    const second = snapAlign(box(100, 131, 200, 211), [G4, G2], stage, 1, 1);
    expect(second.guides).toEqual([{ from: [16, 130], to: [604, 130] }]);
  });

  it('U9 a linha passa 20% do comprimento dos dois objetos em cada ponta, no mínimo 20 px de tela e sem máximo', () => {
    // G1 [100,200] e G2 [300,400]: 300 px de comprimento, 60 de cada lado.
    expect(snapAlign(box(100, 129, 200, 209), [G2], stage, 1, 1).guides).toEqual([{ from: [40, 130], to: [460, 130] }]);
    // Comprimento de 40 (o outro objeto e a seleção juntos): 20% = 8, vale o mínimo de 20.
    const small = snapAlign(box(310, 129, 330, 209), [box(300, 130, 340, 190)], stage, 1, 1);
    expect(small.guides).toEqual([{ from: [280, 130], to: [360, 130] }]);
    // O mínimo é de tela: a 200% (pixel 0,5) são 10 unidades do desenho.
    const zoomed = snapAlign(box(310, 129, 330, 209), [box(300, 130, 340, 190)], stage, 1, 0.5);
    expect(zoomed.guides).toEqual([{ from: [290, 130], to: [350, 130] }]);
    // Com a borda do palco o comprimento é o da seleção (G1: 80 de altura, 20 de cada lado).
    expect(snapAlign(box(1, 100, 101, 180), [], stage, 1, 1).guides).toEqual([{ from: [0, 80], to: [0, 200] }]);
  });

  it('U9 um objeto no mesmo eixo ganha da borda do palco, mesmo com o palco mais perto, não como o original)', () => {
    const r = snapAlign(box(1, 100, 101, 180), [box(3, 300, 50, 340)], stage, 3, 1);
    expect(r.shift).toEqual([2, 0]);
    expect(r.guides[0]!.from[0]).toBe(3);
  });
});

describe('snapMove', () => {
  const stage = { width: 550, height: 400 };
  const G1box = box(100, 100, 200, 180);
  const G2 = targetsOf(content({ edges: [] }, [group(rect(300, 130, 400, 190))]));
  const base = { others: G2, source: [150, 140] as Point, box: G1box, stage, settings: { snapToObjects: true, snapAlign: true }, distances: SESSION_SNAP_DISTANCES, pixel: 1 };

  it('U8 o ponto da seleção gruda nos alvos e o offset sai no twip', () => {
    // O centro (150,140) + (147,30) = (297,170): a 3 px do lado de G2 (x = 300).
    const m = snapMove({ ...base, delta: [147, 30] });
    expect(m.offset).toEqual([150, 30]);
    expect(m.ring).toEqual({ point: [300, 170], snapped: true });
    expect(m.guides).toEqual([]);
    // O offset é arredondado ao twip.
    expect(snapMove({ ...base, delta: [10.013, 20.016] }).offset).toEqual([10.0, 20.0]);
  });

  it('U8 ímã desligado não gruda nem vai para o eixo', () => {
    const off = { ...base, settings: { snapToObjects: false, snapAlign: false } };
    expect(snapMove({ ...off, delta: [147, 30] })).toEqual({ offset: [147, 30], ring: { point: [297, 170], snapped: false }, guides: [] });
    expect(snapMove({ ...off, delta: [3, 60] }).offset).toEqual([3, 60]);
  });

  it('U8 arrastar quase na vertical ou na horizontal de onde começou anda só no eixo (o anel grande)', () => {
    expect(snapMove({ ...base, delta: [3, 60] })).toMatchObject({ offset: [0, 60], ring: { snapped: true } });
    expect(snapMove({ ...base, delta: [60, -2] })).toMatchObject({ offset: [60, 0], ring: { snapped: true } });
    expect(snapMove({ ...base, delta: [5, 60] })).toMatchObject({ offset: [5, 60], ring: { snapped: false } });
    // De fábrica o eixo vale até 9 px.
    expect(snapMove({ ...base, distances: FACTORY_SNAP_DISTANCES, delta: [9, 60] }).offset).toEqual([0, 60]);
    expect(snapMove({ ...base, distances: FACTORY_SNAP_DISTANCES, delta: [11, 60] }).offset).toEqual([11, 60]);
  });

  it('U8 o arraste exatamente na vertical (dx = 0) conta como o eixo ter grudado: o Snap Align não age, mas o anel fica livre', () => {
    const m = snapMove({ ...base, delta: [0, 29] });
    expect(m.offset).toEqual([0, 29]);
    expect(m.guides).toEqual([]);
    expect(m.ring.snapped).toBe(false);
  });

  it('U8 Snap Align só quando o Snap to Objects não grudou: o eixo conta como ter grudado', () => {
    // Topo a 1 px do topo de G2 (130) em diagonal: alinha.
    const diag = snapMove({ ...base, delta: [90, 31] });
    expect(diag.offset).toEqual([90, 30]);
    expect(diag.guides).toHaveLength(1);
    expect(diag.ring.snapped).toBe(false);
    // Reto na vertical (dx = 0): o eixo gruda e o Snap Align não age (topo em 129).
    const straight = snapMove({ ...base, delta: [0, 29] });
    expect(straight.offset).toEqual([0, 29]);
    expect(straight.guides).toEqual([]);
    // Com o Snap Align desligado a diagonal fica onde está.
    const noAlign = snapMove({ ...base, settings: { snapToObjects: true, snapAlign: false }, delta: [90, 31] });
    expect(noAlign.offset).toEqual([90, 31]);
    expect(noAlign.guides).toEqual([]);
  });

  it('U8 o Snap Align age com o ímã desligado e sem caixa não alinha', () => {
    const alignOnly = snapMove({ ...base, settings: { snapToObjects: false, snapAlign: true }, delta: [0, 29] });
    expect(alignOnly.offset).toEqual([0, 30]);
    expect(snapMove({ ...base, settings: { snapToObjects: false, snapAlign: true }, box: null, delta: [0, 29] }).offset).toEqual([0, 29]);
  });

  it('U8 zoom: as distâncias são de tela (pixel = 1 / zoom)', () => {
    // A 200% o raio de 4 px de tela são 2 unidades: a 3 unidades do lado de G2 já não gruda.
    expect(snapMove({ ...base, pixel: 0.5, delta: [147, 30] }).offset).toEqual([147, 30]);
    expect(snapMove({ ...base, pixel: 0.5, delta: [148.5, 30] }).offset).toEqual([150, 30]);
  });
});

describe('Free Transform: giro e ponto de transformação', () => {
  it('U10 múltiplo de 15° quando o canto fica a menos do raio da posição nesse ângulo; fora, o ângulo livre', () => {
    // Retângulo [50,50,250,150], canto (250,50), centro (150,100): 14° com o mouse a 2,97 px da posição de 15°.
    const corner: Point = [250, 50];
    const center: Point = [150, 100];
    expect(snapRotation(corner, center, [66, 13], 14, 10)).toBe(15);
    // 11° com o mouse a 10,14 px: livre.
    expect(snapRotation(corner, center, [40, 11], 11, 10)).toBe(11);
    // 9,91° a 9,9 px: grudou.
    expect(snapRotation(corner, center, [7, 18], 9.91, 10)).toBe(15);
    // É em pixels, não em graus: num retângulo grande 12° a 17 px não gruda.
    expect(snapRotation([525, 25], [275, 200], [54, 46], 12, 10)).toBe(12);
    // E num pequeno 9,87° a 2,8 px gruda.
    expect(snapRotation([140, 100], [120, 110], [10, 1], 9.87, 10)).toBe(15);
    // Já em múltiplo de 15°: o mesmo; o raio é de tela × pixel (a 200% são 5 unidades).
    expect(snapRotation(corner, center, [0, 0], 30, 10)).toBe(30);
    expect(snapRotation(corner, center, [66, 13], 14, 5 * 0.5)).toBe(14);
  });

  it('U10 também para os giros negativos e para os de 180°', () => {
    expect(snapRotation([100, 0], [0, 0], [0, 0], -14.5, 10)).toBe(-15);
    expect(Math.abs(snapRotation([100, 0], [0, 0], [0, 0], 178, 10))).toBe(180);
  });

  it('U11 alvos, centro e meios dos lados da caixa, horizontal/vertical de onde saiu (empate: a horizontal)', () => {
    const t = targetsOf(content(rect(50, 50, 250, 150)));
    const quad = [[50, 50], [250, 50], [250, 150], [50, 150]] as const;
    const from: Point = [150, 100];
    const pivot = (p: Point, r = 4) => snapPivot(t, quad, from, p, r);
    // Centro da caixa a 3,6 px.
    expect(pivot([153, 102])).toEqual({ point: [150, 100], snapped: true });
    // Lado da forma a 3 px (o canto a 4,2 px não): um ponto da aresta de cima ou da direita (empate).
    expect(pivot([247, 53]).snapped).toBe(true);
    // Meio do lado direito a 3 px.
    expect(pivot([250, 103])).toEqual({ point: [250, 100], snapped: true });
    // Longe: livre; a 7 px de um lado, livre com o raio de 4.
    expect(pivot([200, 57])).toEqual({ point: [200, 57], snapped: false });
    // De fábrica (raio 10): lado a 7 px, horizontal a 9 px e o empate dos dois eixos (a horizontal).
    expect(snapPivot(t, quad, from, [200, 57], 10)).toEqual({ point: [200, 50], snapped: true });
    expect(snapPivot(t, quad, from, [200, 109], 10)).toEqual({ point: [200, 100], snapped: true });
    expect(snapPivot(t, quad, from, [158, 108], 10)).toEqual({ point: [158, 100], snapped: true });
  });

  it('U11 a diagonal da forma: o pé da perpendicular', () => {
    const shape = mergeShapes(rect(300, 200, 420, 260), lineShape([300, 200], [420, 260], BLACK));
    const t = targetsOf(content(shape));
    const quad = [[300, 200], [420, 200], [420, 260], [300, 260]] as const;
    const s = snapPivot(t, quad, [360, 230], [320, 213], 4);
    expect(s.snapped).toBe(true);
    expect(near(s.point, [321.2, 210.6], 1e-6)).toBe(true);
  });
});

describe('remodelar', () => {
  it('U12 o canto e o ponto agarrado da borda grudam sem as arestas que andam', () => {
    // O retângulo solto [100,250,180,300] e a reta (220,320)-(300,360): arrastar o canto (180,300) até a ponta da reta.
    const shape = mergeShapes(rect(100, 250, 180, 300), lineShape([220, 320], [300, 360], BLACK));
    const vertex = { kind: 'vertex', vertex: [180, 300] } as const;
    const targets = targetsOf(content(reshapeSnapShape(shape, vertex)));
    const r = snapReshape(shape, vertex, [37, 18], targets, 4);
    // Do canto (180,300) + (37,18) = (217,318), a 3,6 px da ponta (220,320).
    expect(r.delta).toEqual([40, 20]);
    expect(r.ring).toEqual({ point: [220, 320], snapped: true });
    // Sem o que grudar fica o delta.
    const far = snapReshape(shape, vertex, [10, 10], targets, 4);
    expect(far.delta).toEqual([10, 10]);
    expect(far.ring).toEqual({ point: [190, 310], snapped: false });
    // Arestas que andam não são alvo: o próprio retângulo não puxa o canto.
    expect(targets.segments.length).toBe(1 + 2);
  });

  it('U12 ao entortar uma borda o ponto agarrado também gruda e não há anel', () => {
    const shape = rect(100, 100, 300, 200);
    const target = { kind: 'edge', edge: 0, t: 0.5 } as const;
    const others = targetsOf(content(rect(150, 40, 250, 60)));
    // O ponto agarrado do lado de cima é (200,100): com o mouse em +(0,-38) cai a 2 px do lado de baixo do outro (y = 60).
    const r = snapReshape(shape, target, [0, -38], others, 4);
    expect(r.delta[0]).toBe(0);
    expect(r.delta[1]).toBe(-40);
    expect(r.ring).toBeNull();
    // Entortar não gruda nas arestas do próprio desenho que ficam (as vizinhas continuam alvo).
    const own = targetsOf(content(reshapeSnapShape(shape, target)));
    expect(own.segments).toHaveLength(3);
  });
});

describe('funções puras', () => {
  it('U13 nada do que recebem muda e as formas novas são outros objetos', () => {
    const shape = deepFreeze(mergeShapes(rect(100, 100, 300, 200), lineShape([350, 100], [450, 100], BLACK)));
    const frozen = deepFreeze(content(shape, [group(rect(400, 300, 440, 340))]));
    const t = deepFreeze(snapTargets([frozen]));
    expect(() => {
      snapToTargets(t, [97, 98], 4);
      snapToAxes([0, 0], [1, 2], 4);
      snapDrawStart({ targets: t, distances: SESSION_SNAP_DISTANCES, pixel: 1 }, [97, 98]);
      snapDrawEnd({ targets: t, distances: SESSION_SNAP_DISTANCES, pixel: 1 }, 'line', [340, 62], [302, 98], true);
      moveSnapSource(t, [1, 1], [2, 2], 16);
      snapAlign(box(0, 0, 10, 10), t.boxes, { width: 550, height: 400 }, 3, 1);
      snapMove({ others: t, source: [1, 1], box: box(0, 0, 10, 10), stage: { width: 550, height: 400 }, delta: [3, 3], settings: FACTORY_SNAP_SETTINGS, distances: FACTORY_SNAP_DISTANCES, pixel: 1 });
      snapRotation([1, 0], [0, 0], [0, 1], 3, 10);
      snapPivot(t, [[0, 0], [1, 0], [1, 1], [0, 1]], [0, 0], [1, 1], 4);
      withoutEdgesAt(shape, [[100, 100]]);
      reshapeSnapShape(shape, { kind: 'edge', edge: 0, t: 0.5 });
      snapReshape(shape, { kind: 'vertex', vertex: [100, 100] }, [1, 1], t, 4);
      joinSnapTargets(t, t);
      selectionSnapTargets(frozen, { lifted: lift(shape, { fills: new Set(), strokes: new Set() }), groups: [0] });
    }).not.toThrow();
    expect(withoutEdgesAt(shape, [])).not.toBe(shape);
    expect(reshapeSnapShape(shape, { kind: 'edge', edge: 0, t: 0.5 })).not.toBe(shape);
  });
});

const TWO_RECTS = [['rect', [100, 100, 300, 250], '#ff0000', '#000000'], ['layer'], ['rect', [200, 150, 400, 300], '#00ff00', '#000000']];
const twoLayerSelection = () => {
  const { doc } = buildFrameScene(TWO_RECTS);
  const sel = marqueeOnLayers(doc, 0, { left: 150, top: 50, right: 350, bottom: 280 }, null).selection!;
  return { doc, sel };
};

describe('seleção de várias camadas', () => {
  it('stageSnapTargets tira a parte de cada camada e stageSelectionSnapTargets traz as de todas com a caixa de tudo', () => {
    const { doc, sel } = twoLayerSelection();
    // A seleção movida 10 px: as pontas dela estão em x 159,95 (o corte de 149,95 mais 10); o documento ainda tem as originais.
    const moved = moveStageSelection(doc, sel, 10, 0);
    const without = stageTargets(moved.doc, 0, null, { selection: moved.selection, includeSelection: false });
    const withAll = stageTargets(moved.doc, 0, null, { selection: moved.selection, includeSelection: true });
    const at = (t: typeof without) => t.vertices.some((v) => Math.abs(v[0] - 159.95) < 1e-6);
    // Tirando as partes das duas camadas elas não são alvo; pondo, entram onde estão.
    expect(at(without)).toBe(false);
    expect(at(withAll)).toBe(true);
    const own = stageSelectionSnapTargets(doc, sel);
    expect(own.boxes).toHaveLength(1);
    expect(own.vertices.length).toBeGreaterThan(0);
    expect(own.boxes[0]!.minX).toBeLessThan(160);
    expect(own.boxes[0]!.maxX).toBeGreaterThan(340);
  });
});
describe('instanceMoveSource: só uma instância sozinha', () => {
  const instance = (extra: Partial<GroupElement> = {}): GroupElement => group(rect(100, 100, 140, 120), { instance: { symbolId: 's', type: 'graphic' }, pivot: [120, 110], ...extra });
  const sel = (groups: number[]) => groupsOnly({ edges: [] }, groups);

  it('uma instância: o ponto de transformação dela, de onde quer que o mouse a pegue', () => {
    const c = content({ edges: [] }, [instance()]);
    expect(instanceMoveSource(c, sel([0]))).toEqual([120, 110]);
    // Com a matriz o ponto vai junto.
    const moved = content({ edges: [] }, [instance({ matrix: translation(10, 5) })]);
    expect(instanceMoveSource(moved, sel([0]))).toEqual([130, 115]);
  });

  it('grupo comum, várias partes ou nada selecionado: null (segue o moveSnapSource)', () => {
    const plain = content({ edges: [] }, [group(rect(0, 0, 10, 10))]);
    expect(instanceMoveSource(plain, sel([0]))).toBeNull();
    const two = content({ edges: [] }, [instance(), instance()]);
    expect(instanceMoveSource(two, sel([0, 1]))).toBeNull();
    expect(instanceMoveSource(two, sel([]))).toBeNull();
  });
});

describe('Snap to Guides', () => {
  const guides = (radius = 10): GuideSnap => ({ horizontal: [100], vertical: [200], radius });

  it('snapToGuides por eixo, estrito (d < raio), cruzamento gruda os dois', () => {
    expect(snapToGuides(guides(), [500, 109.5])).toEqual({ point: [500, 100], x: false, y: true });
    expect(snapToGuides(guides(), [500, 110])).toEqual({ point: [500, 110], x: false, y: false });
    expect(snapToGuides(guides(), [191, 500])).toEqual({ point: [200, 500], x: true, y: false });
    expect(snapToGuides(guides(), [209, 91])).toEqual({ point: [200, 100], x: true, y: true });
    expect(snapToGuides(guides(), [209, 80])).toEqual({ point: [200, 80], x: true, y: false });
    expect(snapToGuides(null, [1, 2])).toEqual({ point: [1, 2], x: false, y: false });
    expect(snapToGuides(undefined, [1, 2]).x).toBe(false);
  });

  it('snapToGuides: cada eixo na guia mais perto', () => {
    const g: GuideSnap = { horizontal: [100, 104], vertical: [], radius: 10 };
    expect(snapToGuides(g, [0, 103]).point).toEqual([0, 104]);
    expect(snapToGuides(g, [0, 101]).point).toEqual([0, 100]);
  });

  it('guideFirst: guia vence o objeto mesmo mais perto, nenhum eixo no objeto', () => {
    const g: GuideSnap = { horizontal: [106], vertical: [], radius: 10 };
    const objects = () => snapToTargets(A(), [150, 101], 10);
    expect(guideFirst(g, [150, 101], objects)).toEqual({ point: [150, 106], snapped: true });
    // Sem guia no raio: o objeto.
    expect(guideFirst({ ...g, horizontal: [300] }, [150, 101], objects)).toEqual({ point: [150, 100], snapped: true });
    // Só o eixo y pegou a guia: o x fica como o mouse, não vai ao objeto.
    expect(guideFirst(g, [97, 101], () => snapToTargets(A(), [97, 101], 10))).toEqual({ point: [97, 106], snapped: true });
    expect(guideFirst(null, [97, 101], () => snapToTargets(A(), [97, 101], 10))).toEqual({ point: [100, 100], snapped: true });
  });

  it('snapDrawStart/End com objects: false só as guias; com Shift as guias não agem', () => {
    const snap: DrawSnap = { targets: A(), distances: FACTORY_SNAP_DISTANCES, pixel: 1, guides: guides(), objects: false };
    // O canto de A está a 3 px, mas o Snap to Objects está desligado; a guia horizontal em 100 vale.
    expect(snapDrawStart(snap, [97, 98])).toEqual({ point: [97, 100], snapped: true });
    expect(snapDrawStart({ ...snap, guides: undefined }, [97, 98])).toEqual({ point: [97, 98], snapped: false });
    expect(snapDrawStart({ ...snap, guides: { horizontal: [], vertical: [], radius: 10 } }, [97, 98]).snapped).toBe(false);
    // Rectangle e Oval: guia no fim; Line sem objeto nem eixo (o eixo é do Snap to Objects).
    expect(snapDrawEnd(snap, 'rectangle', [0, 0], [195, 300], false)).toEqual({ point: [200, 300], snapped: true });
    expect(snapDrawEnd(snap, 'oval', [0, 0], [195, 300], false).point).toEqual([200, 300]);
    expect(snapDrawEnd(snap, 'line', [300, 300], [110, 302], false)).toEqual({ point: [110, 302], snapped: false });
    // Com Shift o Shift decide: o fim fica preso, sem guia.
    expect(snapDrawEnd(snap, 'rectangle', [0, 0], [195, 300], true).snapped).toBe(false);
    expect(snapDrawEnd(snap, 'line', [300, 300], [195, 300], true).snapped).toBe(false);
    // A guia vence também o eixo da Line com o Snap to Objects ligado.
    const both: DrawSnap = { targets: NO_SNAP_TARGETS, distances: FACTORY_SNAP_DISTANCES, pixel: 1, guides: guides() };
    expect(snapDrawEnd(both, 'line', [50, 103], [150, 105], false)).toEqual({ point: [150, 100], snapped: true });
    expect(snapDrawEnd({ ...both, guides: undefined }, 'line', [50, 103], [150, 105], false).point).toEqual([150, 103]);
  });

  it('snapMove com guia: Snap Align não age; vale com o Snap to Objects desligado', () => {
    const stage = { width: 550, height: 400 };
    const G2 = targetsOf(content({ edges: [] }, [group(rect(300, 130, 400, 190))]));
    const base = { others: G2, source: [150, 140] as Point, box: box(100, 100, 200, 180), stage, settings: { snapToObjects: true, snapAlign: true }, distances: SESSION_SNAP_DISTANCES, pixel: 1 };
    // Sem guia: o Snap to Objects do lado de G2.
    expect(snapMove({ ...base, delta: [147, 30] }).ring.point).toEqual([300, 170]);
    // A guia vertical em 290 a 7 px do ponto (297): vence o objeto (x = 300).
    const g: GuideSnap = { horizontal: [], vertical: [290], radius: 10 };
    const m = snapMove({ ...base, delta: [147, 30], guides: g });
    expect(m.ring).toEqual({ point: [290, 170], snapped: true });
    expect(m.offset).toEqual([140, 30]);
    expect(m.guides).toEqual([]);
    // Ímã e Snap Align desligados: a guia continua.
    const off = snapMove({ ...base, settings: { snapToObjects: false, snapAlign: false }, delta: [147, 30], guides: g });
    expect(off.ring.point).toEqual([290, 170]);
    // Must be close (raio 4): a 7 px não gruda (rg-rules snap.cases, mover grupo).
    expect(snapMove({ ...base, settings: { snapToObjects: false, snapAlign: false }, delta: [147, 30], guides: { ...g, radius: 4 } }).offset).toEqual([147, 30]);
  });

  it('snapPivot e snapReshape com guias', () => {
    const t = A();
    const quad = [[100, 100], [300, 100], [300, 200], [100, 200]] as unknown as Parameters<typeof snapPivot>[1];
    const g: GuideSnap = { horizontal: [], vertical: [160], radius: 10 };
    expect(snapPivot(t, quad, [100, 100], [165, 130], 10, { guides: g })).toEqual({ point: [160, 130], snapped: true });
    expect(snapPivot(t, quad, [100, 100], [165, 130], 10).point).not.toEqual([160, 130]);
    const shape = rect(100, 100, 300, 200);
    const target = { kind: 'vertex', vertex: [300, 200] } as never;
    const out = snapReshape(shape, target, [-150, 30], snapTargets([{ shape: reshapeSnapShape(shape, target), elements: [] }]), 10, { guides: { horizontal: [], vertical: [155], radius: 10 } });
    // O canto (300,200) + (-150,30) = (150, 230): a guia vertical em 155 está a 5 px.
    expect(out.delta).toEqual([-145, 30]);
    expect(out.ring).toEqual({ point: [155, 230], snapped: true });
  });
});

// ---------- Snap to Grid, Snap to Pixels e o Snap Align avançado ----------

describe('Snap to Grid e Snap to Pixels', () => {
  const grid = (over: Partial<GridSnap> = {}): GridSnap => ({ origin: [0, 0], horizontal: 50, vertical: 50, radius: 10, ...over });

  it('snapToGrid: por eixo a menos do raio, Always Snap ao cruzamento, meio para a maior, 0 e negativos, origem deslocada', () => {
    // Por eixo: o que está perto de uma linha gruda, o outro eixo fica.
    expect(snapToGrid(grid(), [103, 125])).toEqual({ point: [100, 125], x: true, y: false });
    expect(snapToGrid(grid(), [103, 148])).toEqual({ point: [100, 150], x: true, y: true });
    // Estrito: a 10 px não gruda, a 9,5 sim.
    expect(snapToGrid(grid(), [110, 125]).x).toBe(false);
    expect(snapToGrid(grid(), [109.5, 125]).x).toBe(true);
    expect(snapToGrid(grid({ radius: 4 }), [103.5, 125]).x).toBe(true);
    expect(snapToGrid(grid({ radius: 4 }), [104, 125]).x).toBe(false);
    // Always Snap: sempre; o meio exato vai para a de coordenada maior (125 → 150, 75 → 100).
    expect(snapToGrid(grid({ radius: null }), [120, 125])).toEqual({ point: [100, 150], x: true, y: true });
    expect(snapToGrid(grid({ radius: null }), [75, 74.9]).point).toEqual([100, 50]);
    // 0, negativos e além do palco: a grade é infinita.
    expect(snapToGrid(grid(), [-3, 125]).point).toEqual([0, 125]);
    expect(snapToGrid(grid(), [-48, 1003]).point).toEqual([-50, 1000]);
    expect(snapToGrid(grid(), [553, 603]).point).toEqual([550, 600]);
    // Origem deslocada (edição no lugar): as linhas andam com o palco.
    expect(snapToGrid(grid({ origin: [7, 3] }), [58, 52]).point).toEqual([57, 53]);
    // Espaçamento no twip: o ponto grudado é exato.
    expect(snapToGrid(grid({ horizontal: 12.35, vertical: 12.35 }), [37, 25]).point).toEqual([37.05, 24.7]);
    // Sem grade nada gruda.
    expect(snapToGrid(null, [103, 125])).toEqual({ point: [103, 125], x: false, y: false });
  });

  it('snapPointWith: a guia decide os eixos e a grade disputa só esses; objeto ganha da grade; cruzamento aresta × linha abaixo do vértice e acima da aresta', () => {
    const none = (p: Point) => () => ({ point: p, snapped: false });
    // Guia vertical em 360, grade a cada 50 (Normal para as duas): x = 353 → a grade (3 < 7) e o y que a grade pegaria não age.
    const g: GuideSnap = { horizontal: [], vertical: [360], radius: 10 };
    const snaps = { guides: g, grid: grid() };
    expect(snapPointWith(snaps, [353, 344], none([353, 344]))).toEqual({ point: [350, 344], snapped: true });
    expect(snapPointWith(snaps, [356, 344], none([356, 344])).point).toEqual([360, 344]);
    // Empate: a grade.
    expect(snapPointWith(snaps, [355, 344], none([355, 344])).point).toEqual([350, 344]);
    // A guia fica fora do raio (12): a grade age nos dois eixos.
    expect(snapPointWith(snaps, [348, 344], none([348, 344])).point).toEqual([350, 350]);
    expect(snapPointWith(snaps, [348, 349], none([348, 349])).point).toEqual([350, 350]);
    // Objeto no raio ganha da grade (e o outro lado não é consultado quando o objeto gruda).
    const obj = () => ({ point: [112, 175] as Point, snapped: true });
    expect(snapPointWith({ grid: grid() }, [110, 175], obj).point).toEqual([112, 175]);
    // Sem objeto, a grade; sem nada, os pixels sem mudar o anel.
    expect(snapPointWith({ grid: grid() }, [108, 175], none([108, 175]))).toEqual({ point: [100, 175], snapped: true });
    expect(snapPointWith({ grid: grid(), pixels: { offset: 0.5 } }, [300.2, 325.3], none([300.2, 325.3]))).toEqual({ point: [300, 325.3], snapped: true });
    expect(snapPointWith({ pixels: { offset: 0.5 } }, [120.2, 150.7], none([120.2, 150.7]))).toEqual({ point: [120.5, 150.5], snapped: false });
    expect(snapPointWith(null, [1, 2], none([1, 2]))).toEqual({ point: [1, 2], snapped: false });

    // Os cruzamentos: o retângulo [104,140,190,210] (a grade passa em x = 100 e y = 150, 200).
    const t = targetsOf(content(rect(104, 140, 190, 210)));
    const ring = (p: Point, gs: GridSnap, radius = 10) => snapToTargets(t, p, radius, 'points', gs).point;
    // O canto a 10,3 está fora do raio: o cruzamento do lado esquerdo com y = 150 ganha do ponto mais perto da aresta.
    expect(ring([99, 149], grid())).toEqual([104, 150]);
    // O vértice (104,140), a 9,2, ganha do cruzamento a 8,1.
    expect(ring([97, 146], grid())).toEqual([104, 140]);
    // O cruzamento a 10,3 do ponto: fora do raio do Snap to Objects; sobra o ponto da aresta.
    expect(ring([95, 155], grid())).toEqual([104, 155]);
    // A linha da grade a 4 px com Must be close (raio 4: estrito) não conta.
    expect(ring([95, 154], grid({ radius: 4 }), 10)).toEqual([104, 154]);
    // Sem a grade: o de sempre.
    expect(snapToTargets(t, [99, 149], 10).point).toEqual([104, 149]);
  });

  it('snapDrawEnd e snapMove com a grade: Line (objeto → grade → eixo), Shift sem grade, o mover gruda o ponto escolhido e não alinha', () => {
    const t = A();
    const dist = FACTORY_SNAP_DISTANCES;
    const snap = (extra: Partial<DrawSnap> = {}): DrawSnap => ({ targets: NO_SNAP_TARGETS, distances: dist, pixel: 1, objects: false, grid: grid(), ...extra });
    // Começo: a grade nos dois eixos.
    expect(snapDrawStart(snap(), [102, 148])).toEqual({ point: [100, 150], snapped: true });
    // Line: depois do objeto vem a grade e só então a horizontal/vertical do começo.
    const line = snapDrawEnd(snap({ objects: undefined, targets: t }), 'line', [30, 80], [47, 148], false);
    expect(line.point).toEqual([50, 150]);
    // Sem grade perto: o eixo do começo (reta quase horizontal), com o Snap to Objects.
    expect(snapDrawEnd(snap({ objects: undefined, targets: t }), 'line', [30, 80], [135, 84], false).point).toEqual([135, 80]);
    // Com a grade perto, ela ganha do eixo.
    expect(snapDrawEnd(snap({ objects: undefined, targets: NO_SNAP_TARGETS }), 'line', [30, 100], [102, 103], false).point).toEqual([100, 100]);
    // Shift: o Shift decide, a grade não age (Line e Rectangle).
    expect(snapDrawEnd(snap(), 'line', [30, 80], [102, 148], true).snapped).toBe(false);
    expect(snapDrawEnd(snap(), 'rectangle', [30, 80], [102, 148], true)).toEqual({ point: constrainBox([30, 80], [102, 148]), snapped: false });
    // Rectangle e Oval sem Shift: o fim vai à grade.
    expect(snapDrawEnd(snap(), 'rectangle', [30, 80], [102, 148], false).point).toEqual([100, 150]);
    expect(snapDrawEnd(snap(), 'oval', [30, 80], [102, 148], false).point).toEqual([100, 150]);

    // Mover: o ponto escolhido (source) gruda; a caixa não alinha.
    const stage = { width: 550, height: 400 };
    const base = { others: NO_SNAP_TARGETS, source: [463, 13] as Point, box: box(463, 13, 537, 63), stage, settings: { snapToObjects: false, snapAlign: true }, distances: dist, pixel: 1, grid: grid() };
    const m = snapMove({ ...base, delta: [-62, 98] });
    // source + delta = (401, 111): o x vai a 400 e o y (a 11 px da linha) não.
    expect(m.offset).toEqual([-63, 98]);
    expect(m.ring).toEqual({ point: [400, 111], snapped: true });
    expect(m.guides).toEqual([]);
    // O Snap Align não age com a grade grudada: outro objeto com a borda em 405, a 5 do alinhamento.
    const other = { ...base, others: { ...NO_SNAP_TARGETS, boxes: [box(405, 300, 500, 340)] } };
    expect(snapMove({ ...other, delta: [-62, 98] }).guides).toEqual([]);
    // Grade longe: o Snap Align age como antes.
    expect(snapMove({ ...other, grid: grid({ horizontal: 500 }), delta: [-58, 98], distances: { ...dist, align: 6 } }).guides.length).toBeGreaterThan(0);
  });

  it('snapToPixels e pixelSnapOffset: 1 px → n + 0,5, 2 px → inteiro, ímpar/par/hairline/sem traço', () => {
    const half = { offset: 0.5 } as const;
    const whole = { offset: 0 } as const;
    expect(snapToPixels(half, [10, 20.3])).toEqual([9.5, 20.5]);
    for (const v of [10.1, 10.25, 10.45, 10.5, 10.9, 11]) expect(snapToPixels(half, [v, v])[0], String(v)).toBe(10.5);
    expect(snapToPixels(half, [-0.4, -0.6])).toEqual([-0.5, -0.5]);
    expect(snapToPixels(half, [100.49, 50.51])).toEqual([100.5, 50.5]);
    for (const v of [10, 10.05, 10.25, 10.45]) expect(snapToPixels(whole, [v, 0])[0], String(v)).toBe(10);
    for (const v of [10.5, 10.55, 10.95, 11]) expect(snapToPixels(whole, [v, 0])[0], String(v)).toBe(11);
    expect(Object.is(snapToPixels(whole, [-0.2, 0])[0], 0)).toBe(true);
    expect(pixelSnapOffset({ thickness: 1 })).toBe(0.5);
    expect(pixelSnapOffset({ thickness: 2 })).toBe(0);
    expect(pixelSnapOffset({ thickness: 3 })).toBe(0.5);
    expect(pixelSnapOffset({ thickness: 0.05 })).toBe(0.5);
    expect(pixelSnapOffset({ thickness: 0.4 })).toBe(0.5);
    expect(pixelSnapOffset({ thickness: 2.4 })).toBe(0);
    expect(pixelSnapOffset(null)).toBe(0);
    expect(pixelSnapOffset(undefined)).toBe(0);
  });

  it('pixels só quando nada grudou (Line, Rectangle, Oval, Pen e mover) e sem anel grande', () => {
    const half = { offset: 0.5 } as const;
    const s: DrawSnap = { targets: A(), distances: FACTORY_SNAP_DISTANCES, pixel: 1, pixels: half };
    // Longe de tudo: vai ao centro do pixel, sem anel.
    expect(snapDrawStart(s, [10.25, 10.5])).toEqual({ point: [10.5, 10.5], snapped: false });
    expect(snapDrawEnd(s, 'rectangle', [10, 10], [40.75, 30.25], false)).toEqual({ point: [40.5, 30.5], snapped: false });
    expect(snapDrawEnd(s, 'oval', [10, 10], [40.75, 30.25], false).point).toEqual([40.5, 30.5]);
    // Line sem o eixo perto: pixels; com o eixo do começo (a menos do raio), o eixo e nada de pixels.
    expect(snapDrawEnd(s, 'line', [10.5, 50], [60.25, 90.75], false).point).toEqual([60.5, 90.5]);
    expect(snapDrawEnd(s, 'line', [10.5, 50], [80.25, 52.75], false).point).toEqual([80.25, 50]);
    // Objeto no raio ganha dos pixels.
    expect(snapDrawStart(s, [103, 150.3])).toEqual({ point: [100, 150], snapped: true });
    // Com Shift nada disso.
    expect(snapDrawEnd(s, 'rectangle', [10, 10], [40.75, 30.25], true).snapped).toBe(false);
    // Mover: sem nada grudado o ponto escolhido vai ao centro do pixel (a regra: 10,25 × 20,25 contra 10 × 21 no original, diferença aceita 3).
    const base = { others: NO_SNAP_TARGETS, source: [25.25, 20.25] as Point, box: box(20, 20, 50, 40), stage: null, settings: { snapToObjects: true, snapAlign: true }, distances: FACTORY_SNAP_DISTANCES, pixel: 1, pixels: half };
    const m = snapMove({ ...base, delta: [10.25, 20.5] });
    expect(m.ring.snapped).toBe(false);
    expect(m.offset).toEqual([10.25, 20.25]);
    // Snap Align agiu: os pixels não entram.
    const aligned = snapMove({ ...base, others: { ...NO_SNAP_TARGETS, boxes: [box(60, 100, 90, 120)] }, delta: [10.25, 20.5], distances: { ...FACTORY_SNAP_DISTANCES, align: 6 } });
    expect(aligned.guides.length).toBeGreaterThan(0);
  });
});

describe('snapAlign avançado', () => {
  const stage = { width: 550, height: 400 };
  const G1 = box(100, 100, 200, 160);
  const ZERO: SnapAlignSettings = { stageBorder: 0, spacingH: 0, spacingV: 0, hCenter: false, vCenter: false };
  const G2 = box(300, 220, 380, 260);
  // G2 movido por (dx, dy) e o que o Snap Align faz com ele contra G1 e o palco.
  const mover = (dx: number, dy: number, align?: SnapAlignSettings, tol = 3) => {
    const moved = box(G2.minX + dx, G2.minY + dy, G2.maxX + dx, G2.maxY + dy);
    const r = snapAlign(moved, [G1], stage, tol, 1, align);
    return { box: box(moved.minX + r.shift[0], moved.minY + r.shift[1], moved.maxX + r.shift[0], moved.maxY + r.shift[1]), guides: r.guides };
  };

  it('snapAlign com Object spacing, Stage border e os dois centros; sem align é o de antes', () => {
    // Sem align e com ZERO é a mesma coisa (nenhum teste muda).
    const old = snapAlign(box(212, 125, 292, 165), [G1], stage, 3, 1);
    expect(snapAlign(box(212, 125, 292, 165), [G1], stage, 3, 1, ZERO)).toEqual(old);
    // Object spacing H = 10: a esquerda a 2 px de 210 vai a 210; a 2 px do encosto (200) vai a 200 (o encosto continua).
    const spacing: SnapAlignSettings = { ...ZERO, spacingH: 10, spacingV: 10, stageBorder: 10 };
    expect(mover(212 - 300, 125 - 220, spacing).box.minX).toBe(210);
    expect(mover(202 - 300, 125 - 220, spacing).box.minX).toBe(200);
    // Sem Object spacing o encosto em 200 existe mas o 210 não.
    expect(mover(212 - 300, 125 - 220, ZERO).box.minX).toBe(212);
    // A direita a 10 px da esquerda do outro (a borda direita de G2 em 90, o G1 em 100).
    const right = snapAlign(box(10, 300, 88, 340), [G1], null, 3, 1, spacing);
    expect(right.shift[0]).toBe(2);
    expect(right.guides[0]!.from[0]).toBe(90);
    // Object spacing V: o topo a 10 abaixo da base do outro (170) e a base a 10 acima do topo (90).
    const v = snapAlign(box(120, 172, 200, 212), [G1], null, 3, 1, spacing);
    expect(v.shift[1]).toBe(-2);
    const above = snapAlign(box(120, 49, 200, 89), [G1], null, 3, 1, spacing);
    expect(above.shift[1]).toBe(1);
    // A linha do Object spacing passa 20% (48 px) além dos dois objetos, como a de hoje.
    expect(right.guides[0]).toEqual({ from: [90, 100 - 48], to: [90, 340 + 48] });
    // Stage border 10: as quatro bordas do palco encolhidas; a borda em 0 deixa de alinhar.
    const border: SnapAlignSettings = { ...ZERO, stageBorder: 10 };
    expect(mover(12 - 300, 0, border).box.minX).toBe(10);
    expect(mover(538 - 380, 0, border).box.maxX).toBe(540);
    expect(mover(2 - 300, 0, border).box.minX).toBe(2);
    expect(mover(2 - 300, 0, ZERO).box.minX).toBe(0);
    expect(mover(0, 12 - 220, border).box.minY).toBe(10);
    expect(mover(0, 388 - 260, border).box.maxY).toBe(390);
    // Centros: Horizontal = mesmo y, Vertical = mesmo x, a 3 px gruda e a 4 não (o G1 tem o centro em (150, 130)).
    const hc: SnapAlignSettings = { ...ZERO, hCenter: true };
    const vc: SnapAlignSettings = { ...ZERO, vCenter: true };
    // G2 tem o centro em (340, 240) e 40 de altura: o centro y em 130 + d.
    const atY = (d: number) => mover(450 - 340, 130 + d - 240, hc);
    expect(atY(1).box.minY).toBe(110);
    expect(atY(3).box.minY).toBe(110);
    expect(atY(4).box.minY).toBe(114);
    const atX = (d: number) => mover(150 + d - 340, 330 - 240, vc);
    expect(atX(3).box.minX).toBe(110);
    expect(atX(4).box.minX).toBe(114);
    // A linha dos centros: 10 px de tela além dos dois objetos (G2 em x 410..490, G1 em 100..200).
    const c = mover(450 - 340, 131 - 240, hc);
    expect(c.guides).toEqual([{ from: [100 - 10, 130], to: [490 + 10, 130] }]);
    // Sem o centro ligado, centros a 1 px não alinham.
    expect(mover(450 - 340, 131 - 240, ZERO).guides).toEqual([]);
  });
});

describe('Snap por documento', () => {
  it('chooseSnap muda a cópia e o último escolhido; documento novo começa com o último', () => {
    const state = { document: { snapToObjects: true, snapAlign: true }, lastChosen: { snapToObjects: true, snapAlign: true } };
    const off = chooseSnap(state, 'snapAlign', false);
    expect(off.document).toEqual({ snapToObjects: true, snapAlign: false });
    expect(off.lastChosen).toEqual({ snapToObjects: true, snapAlign: false });
    // a troca de documento devolve a cópia do outro; o último escolhido continua o do programa
    const other = { document: state.document, lastChosen: off.lastChosen };
    expect(other.document.snapAlign).toBe(true);
    expect(newDocumentSnap(other.lastChosen)).toEqual({ snapToObjects: true, snapAlign: false });
    expect(newDocumentSnap(other.lastChosen)).not.toBe(other.lastChosen);
    // não muda o objeto de antes
    expect(state.document.snapAlign).toBe(true);
  });
});

describe('snapTargets de um campo de texto', () => {
  it('os 4 cantos e o centro da caixa, também girado', () => {
    const field = textElement(sampleField({ area: { minX: 0, minY: 0, maxX: 46, maxY: 16 } }), { matrix: { a: 1, b: 0, c: 0, d: 1, tx: 10, ty: 20 } });
    // A caixa tem 2 px a mais de cada lado: (8,18) a (58,38) com a matriz (10,20).
    expect(textSnapPoints(field)).toEqual([[8, 18], [58, 18], [58, 38], [8, 38], [33, 28]]);
    const t = snapTargets([{ shape: { edges: [] }, elements: [field] }]);
    expect(t.points).toContainEqual([33, 28]);
    expect(t.vertices).toContainEqual([8, 18]);
    const turned = textElement(field.text!, { matrix: { a: 0, b: 1, c: -1, d: 0, tx: 100, ty: 100 } });
    const quad = textSnapPoints(turned);
    expect(quad).toHaveLength(5);
    expect(quad[4]).toEqual([92, 123]);
    expect(textSnapPoints(groupElementNoText())).toEqual([]);
  });
});
function groupElementNoText(): GroupElement {
  return { kind: 'group', shape: { edges: [] }, elements: [] };
}
