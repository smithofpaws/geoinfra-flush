import { describe, expect, it } from 'vitest';
import { emptyHistory, record, undo } from './history';
import {
  endLassoMove,
  exceedsDragThreshold,
  LASSO_PATH_COLOR,
  lassoContour,
  lassoInput,
  lassoPreview,
  lassoSelect,
  startLasso,
  type LassoGesture,
  type LassoInput,
  type LassoStep,
} from './lasso';
import { quantize, quantizeHalfTwip, samePoint, type Point } from './geometry';
import { commitSelection, floatingAtOffset, lift, partsAt, selectionChanged, type LiftedSelection } from './selection';
import { cleanupShape, mergeShapes, rectangleShape, summarizeShape, type Shape } from './shape';

const RED = { color: '#ff0000' };
const BLACK = { color: '#000000', thickness: 1 };
/** O retângulo 200x100 em (100, 100) dos casos do original. */
const rect = () => mergeShapes({ edges: [] }, rectangleShape({ left: 100, top: 100, right: 300, bottom: 200 }, RED, BLACK));
const TRIANGLE: Point[] = [[60, 80], [200, 180], [60, 180]];

const deepFreeze = <T>(o: T): T => {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
};
const must = <T>(v: T | null): T => {
  expect(v).not.toBeNull();
  return v!;
};
const hasPoint = (s: Shape, p: Point) => s.edges.some((e) => samePoint(e.seg.a, p, 1e-9) || samePoint(e.seg.b, p, 1e-9));
const regions = (s: Shape) => summarizeShape(s).fills['#ff0000']?.regions ?? 0;

/** Aplica as entradas em ordem; devolve o último passo. */
function run(g: LassoGesture, inputs: LassoInput[]): LassoStep {
  let step: LassoStep = { gesture: g };
  for (const input of inputs) {
    if (!('gesture' in step)) throw new Error('o laço já fechou');
    step = lassoInput(step.gesture, input);
  }
  return step;
}
const gestureOf = (step: LassoStep): LassoGesture => {
  if (!('gesture' in step)) throw new Error('o laço já fechou');
  return step.gesture;
};
const closedOf = (step: LassoStep): readonly Point[] => {
  if (!('closed' in step)) throw new Error('o laço não fechou');
  return step.closed;
};
const move = (p: Point, alt = false): LassoInput => ({ kind: 'move', p, alt });
const up = (p: Point, alt = false): LassoInput => ({ kind: 'up', p, alt });
const down = (p: Point): LassoInput => ({ kind: 'down', p });

describe('corte pelo contorno', () => {
  it('cruzamentos em meio twip, vértices do laço no twip', () => {
    const contour = must(lassoContour([[60.013, 80.02], [200.0261, 180], [60, 180]], 1));
    expect(contour[0]!.a).toEqual(quantize([60.013, 80.02]));
    expect(contour[1]!.a).toEqual(quantize([200.0261, 180]));
    // A reta de (60, 80) a (205, 185) cruza o lado esquerdo (x = 100) em y = 80 + 105 * 40 / 145.
    const sel = must(lassoSelect(rect(), [[60, 80], [205, 185], [60, 185]], 1));
    const exact: Point = [100, 80 + (105 * 40) / 145];
    expect(hasPoint(sel.original, quantizeHalfTwip(exact))).toBe(true);
    expect(hasPoint(sel.original, quantize(exact))).toBe(false);
  });

  it('arestas de corte sem traço e contorno sem ampliação', () => {
    const sel = must(lassoSelect(rect(), TRIANGLE, 1));
    const cuts = sel.original.edges.filter((e) => !e.stroke && e.left && e.right);
    expect(cuts).toHaveLength(2);
    expect(hasPoint(sel.original, [100, 108.575])).toBe(true);
    expect(hasPoint(sel.original, [100, 180])).toBe(true);
    // O corte horizontal fica exatamente em y = 180 e a seleção começa em x = 100, sem 1 twip a mais.
    const xs = sel.floating.edges.flatMap((e) => [e.seg.a[0], e.seg.b[0]]);
    const ys = sel.floating.edges.flatMap((e) => [e.seg.a[1], e.seg.b[1]]);
    expect(Math.min(...xs)).toBe(100);
    expect(Math.max(...ys)).toBe(180);
    // Do traço de cima só entra o pedaço do lado esquerdo.
    expect(sel.parts.strokes.size).toBe(1);
  });

  it('laço livre: soltar fecha com os pontos do caminho', () => {
    const g = startLasso([60, 80], false);
    expect(g.phase).toBe('free');
    const step = run(g, [move([200, 180]), move([60, 180]), up([60, 180])]);
    expect(closedOf(step)).toEqual(TRIANGLE);
  });

  it('aresta da forma sobre o contorno: lado de dentro selecionado, traço não', () => {
    // O laço passa exatamente pelo lado esquerdo do retângulo (x = 100).
    const sel = must(lassoSelect(rect(), [[100, 50], [200, 50], [200, 250], [100, 250]], 1));
    const left = sel.original.edges.findIndex((e) => e.seg.a[0] === 100 && e.seg.b[0] === 100 && e.stroke);
    expect(left).toBeGreaterThanOrEqual(0);
    expect(sel.parts.strokes.has(left)).toBe(false);
    expect(sel.parts.fills.has(`${left}L`) || sel.parts.fills.has(`${left}R`)).toBe(true);
    expect(regions(sel.floating)).toBe(1);
  });

  it('lassoSelect e cutSelect não mutam a entrada', () => {
    const shape = deepFreeze(rect());
    const points = deepFreeze(TRIANGLE.map((p) => [...p] as Point));
    const first = must(lassoSelect(shape, points, 1));
    const again = lassoSelect(first.original, points, 1, deepFreeze(first));
    expect(again).not.toBeNull();
  });
});

describe('não nulo', () => {
  it('não nulo: laço em 8 seleciona os dois lóbulos; estrela sem arestas no pentágono', () => {
    const eight = must(lassoSelect(rect(), [[120, 120], [280, 180], [280, 120], [120, 180]], 1));
    expect(regions(cleanupShape(floatingAtOffset(eight)))).toBe(2);
    const star = must(lassoSelect(rect(), [[200, 105], [226, 186], [157, 136], [243, 136], [174, 186]], 1));
    expect(star.original.edges.filter((e) => !e.stroke)).toHaveLength(10);
    expect(regions(cleanupShape(floatingAtOffset(star)))).toBe(1);
  });
});

describe('Polygon Mode', () => {
  it('Polygon Mode: cada aperto é um vértice, o elástico segue o mouse, o duplo clique acrescenta o ponto e fecha', () => {
    let g = startLasso([60, 80], true);
    expect(g).toMatchObject({ phase: 'straight', polygon: true, button: true, points: [[60, 80]] });
    g = gestureOf(run(g, [up([60, 80]), move([200, 120]), down([200, 120]), up([200, 120]), move([60, 180]), down([60, 180]), up([60, 180]), move([40, 130])]));
    expect(g.points).toEqual([[60, 80], [200, 120], [60, 180]]);
    expect(g.cursor).toEqual([40, 130]);
    expect(g.button).toBe(false);
    const done = lassoInput(g, { kind: 'double', p: [40, 130] });
    expect(closedOf(done)).toEqual([[60, 80], [200, 120], [60, 180], [40, 130]]);
  });

  it('lassoPreview: elástico do último vértice até o mouse, sem a reta de volta', () => {
    const g = gestureOf(run(startLasso([60, 80], true), [down([200, 120]), move([60, 180])]));
    const view = lassoPreview(g);
    expect(view.path).toEqual([[60, 80], [200, 120]]);
    expect(view.elastic).toEqual([[200, 120], [60, 180]]);
  });

  it('Esc não existe aqui; dois pontos só não selecionam nada', () => {
    const closed = closedOf(run(startLasso([60, 80], true), [down([200, 180]), { kind: 'double', p: [200, 180] }]));
    expect(lassoContour(closed, 1)).toBeNull();
    const shape = rect();
    expect(lassoSelect(shape, closed, 1)).toBeNull();
  });
});

describe('Alt no laço livre', () => {
  const freeUntilAlt = () => run(startLasso([80, 90], false), [move([200, 90]), up([200, 90], true)]);

  it('Alt com o botão apertado não muda nada', () => {
    const g = startLasso([80, 90], false);
    const after = gestureOf(run(g, [move([140, 90], true), { kind: 'altUp' }, move([200, 90])]));
    expect(after.phase).toBe('free');
    expect(after.points).toEqual([[80, 90], [140, 90], [200, 90]]);
  });

  it('soltar o botão com Alt passa a retas: vértice ao apertar, arrastar só move o elástico, soltar não acrescenta', () => {
    const g = gestureOf(freeUntilAlt());
    expect(g).toMatchObject({ phase: 'straight', polygon: false, button: false });
    const two = gestureOf(run(g, [move([320, 150], true), down([320, 150]), up([320, 150], true)]));
    expect(two.points).toEqual([[80, 90], [200, 90], [320, 150]]);
    const dragged = gestureOf(run(two, [move([250, 220], true), down([250, 220]), move([200, 220], true), move([150, 220], true), up([150, 220], true)]));
    expect(dragged.points).toEqual([[80, 90], [200, 90], [320, 150], [250, 220]]);
    expect(dragged.cursor).toEqual([150, 220]);
    expect(dragged.phase).toBe('straight');
  });

  it('soltar o Alt com o botão solto fecha com o vértice no mouse', () => {
    const g = gestureOf(run(gestureOf(freeUntilAlt()), [move([320, 150], true), down([320, 150]), up([320, 150], true), move([150, 220], true)]));
    expect(closedOf(lassoInput(g, { kind: 'altUp' }))).toEqual([[80, 90], [200, 90], [320, 150], [150, 220]]);
  });

  it('soltar o Alt com o botão apertado: movimento ignorado, fecha ao soltar', () => {
    const g = gestureOf(run(gestureOf(freeUntilAlt()), [down([250, 220])]));
    const closing = gestureOf(lassoInput(g, { kind: 'altUp' }));
    expect(closing.phase).toBe('closing');
    expect(closing.points).toEqual([[80, 90], [200, 90], [250, 220]]);
    const still = gestureOf(lassoInput(closing, move([120, 180])));
    expect(still.points).toEqual(closing.points);
    expect(closedOf(lassoInput(still, up([120, 180])))).toEqual([[80, 90], [200, 90], [250, 220]]);
  });

  it('duplo clique com Alt fecha', () => {
    const g = gestureOf(run(gestureOf(freeUntilAlt()), [down([250, 220]), up([250, 220], true)]));
    expect(closedOf(lassoInput(g, { kind: 'double', p: [250, 220] }))).toEqual([[80, 90], [200, 90], [250, 220]]);
  });

  it('evento sem Alt na fase reta conta como soltar o Alt', () => {
    const g = gestureOf(freeUntilAlt());
    expect(closedOf(lassoInput(g, move([150, 220], false)))).toEqual([[80, 90], [200, 90], [150, 220]]);
    const pressed = gestureOf(lassoInput(g, down([250, 220])));
    expect(gestureOf(lassoInput(pressed, move([150, 220], false))).phase).toBe('closing');
    expect(closedOf(lassoInput(pressed, up([250, 220], false)))).toEqual([[80, 90], [200, 90], [250, 220]]);
  });

  it('com Polygon Mode o Alt não faz nada', () => {
    const g = gestureOf(run(startLasso([60, 80], true), [down([200, 120])]));
    const after = gestureOf(run(g, [{ kind: 'altUp' }, move([100, 100], false), up([100, 100], false)]));
    expect(after.phase).toBe('straight');
    expect(after.points).toEqual([[60, 80], [200, 120]]);
  });
});

describe('Shift soma', () => {
  const shape = rect();
  const first: Point[] = [[60, 80], [160, 80], [60, 180]];

  it('soma: partes anteriores mantidas e arestas internas somem no commit; Shift sobre seleção movida substitui; Shift com laço vazio mantém', () => {
    const a = must(lassoSelect(shape, first, 1));
    const sum = must(lassoSelect(a.original, [[340, 80], [340, 180], [240, 80]], 1, a));
    expect(regions(cleanupShape(floatingAtOffset(sum)))).toBe(2);
    expect(regions(cleanupShape(floatingAtOffset(a)))).toBe(1);
    // Sem mover, soltar devolve o retângulo inteiro: as arestas dos dois cortes somem.
    expect(summarizeShape(commitSelection(sum))).toEqual(summarizeShape(shape));
    // Sobreposição: a união vira uma região só, sem arestas internas.
    const overlapA = must(lassoSelect(shape, [[60, 80], [200, 80], [60, 220]], 1));
    const overlap = must(lassoSelect(overlapA.original, [[140, 80], [260, 80], [140, 220]], 1, overlapA));
    expect(regions(cleanupShape(floatingAtOffset(overlap)))).toBe(1);
    // Laço que não pega nada, com Shift, mantém a seleção.
    const kept = must(lassoSelect(sum.original, [[400, 250], [500, 250], [450, 350]], 1, sum));
    expect(kept.parts).toEqual(sum.parts);
    // Sem Shift o laço novo substitui.
    const replaced = must(lassoSelect(shape, [[340, 80], [340, 180], [240, 80]], 1));
    expect(regions(cleanupShape(floatingAtOffset(replaced)))).toBe(1);
  });

  it('seleção movida não é somada: quem chama solta antes', () => {
    const a = must(lassoSelect(shape, first, 1));
    expect(selectionChanged({ ...a, dx: 10 })).toBe(true);
  });
});

describe('não pega nada', () => {
  it('lassoContour: menos de 3 pontos distintos é null (clique, arraste mínimo)', () => {
    expect(lassoContour([[150, 150]], 1)).toBeNull();
    expect(lassoContour([[150, 150], [152, 150]], 1)).toBeNull();
    expect(lassoContour([[150, 150], [150.01, 150.01], [150, 150]], 1)).toBeNull();
    expect(lassoContour(TRIANGLE, 1)).toHaveLength(3);
  });

  it('laço sem nada dentro devolve null', () => {
    expect(lassoSelect(rect(), [[400, 250], [500, 250], [450, 350]], 1)).toBeNull();
    expect(lassoSelect(rect(), [[150, 150]], 1)).toBeNull();
  });
});

describe('mover a seleção', () => {
  it('exceedsDragThreshold: 2 px de tela é clique, 3 px é arraste (zoom 100% e 200%)', () => {
    expect(exceedsDragThreshold([130, 165], [132, 165], 1)).toBe(false);
    expect(exceedsDragThreshold([130, 165], [133, 165], 1)).toBe(true);
    expect(exceedsDragThreshold([130, 165], [130, 162], 1)).toBe(true);
    expect(exceedsDragThreshold([130, 165], [131, 165], 0.5)).toBe(false);
    expect(exceedsDragThreshold([130, 165], [131.5, 165], 0.5)).toBe(true);
  });

  it('endLassoMove sem deslocamento é clique: forma original', () => {
    const shape = rect();
    const sel = must(lassoSelect(shape, TRIANGLE, 1));
    const end = endLassoMove(sel, 0, 0, true);
    expect(end.kind).toBe('click');
    if (end.kind === 'click') expect(summarizeShape(end.shape)).toEqual(summarizeShape(shape));
    expect(endLassoMove(sel, 50, 0, false).kind).toBe('click');
    const moved = endLassoMove(sel, 50, 0, true);
    expect(moved.kind).toBe('moved');
    if (moved.kind === 'moved') expect(moved.selection.dx).toBe(50);
  });
});

describe('aparência', () => {
  it('LASSO_PATH_COLOR é preto; lassoPreview só tem elástico na fase reta', () => {
    expect(LASSO_PATH_COLOR).toBe('#000000');
    const free = startLasso([60, 80], false);
    expect(lassoPreview(free).elastic).toBeNull();
    const closing: LassoGesture = { ...free, phase: 'closing' };
    expect(lassoPreview(closing).elastic).toBeNull();
    expect(lassoPreview({ ...free, phase: 'straight', cursor: [90, 90] }).elastic).toEqual([[60, 80], [90, 90]]);
  });
});

describe('undo', () => {
  type Snapshot = { shape: Shape; selection: LiftedSelection | null };

  it('selecionar não é passo: a seleção parada solta devolve a forma de antes', () => {
    const shape = rect();
    const sel = must(lassoSelect(shape, TRIANGLE, 1));
    expect(selectionChanged(sel)).toBe(false);
    expect(summarizeShape(commitSelection(sel))).toEqual(summarizeShape(shape));
  });

  it('mover é um passo: endLassoMove devolve before; record + undo voltam à forma com a seleção parada', () => {
    const shape = rect();
    const sel = must(lassoSelect(shape, TRIANGLE, 1));
    const end = endLassoMove(sel, 50, 0, true);
    if (end.kind !== 'moved') throw new Error('devia mover');
    const present: Snapshot = { shape, selection: end.selection };
    const history = record(emptyHistory<Snapshot>(), { shape, selection: end.before });
    const back = must(undo(history, present));
    expect(back.present.selection).toBe(sel);
    expect(selectionChanged(back.present.selection!)).toBe(false);
    expect(back.present.shape).toBe(shape);
  });

  it('apertar e voltar não é passo (click)', () => {
    const sel = must(lassoSelect(rect(), TRIANGLE, 1));
    expect(endLassoMove(sel, 0, 0, true).kind).toBe('click');
    expect(lift(sel.original, sel.parts).parts).toEqual(sel.parts);
    expect(partsAt(sel.original, [150, 150], 3, false)).not.toBeNull();
  });
});
