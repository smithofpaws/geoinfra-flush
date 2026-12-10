import { describe, expect, it } from 'vitest';
import { scaleAbout } from './affine';
import { closestOnCubic, cubicFromSegment, cubicPoint, cubicToSegments, subCubic, type Cubic } from './cubic';
import { DEFAULT_ERASER_OPTIONS, eraseArea, eraserSweep } from './eraser';
import { curveSeg, distanceToSegment, lineSeg, pointAt, quantize, type Point } from './geometry';
import { emptyHistory, record, undo } from './history';
import { penSegmentShape } from './pen';
import { bendEdge, insertCorner, moveVertex } from './reshape';
import { commitSelection, deleteSelection, lift, moveSelection, partsAt } from './selection';
import { cleanupShape, lineShape, mapRuns, mergeShapes, ovalShape, pointKey, rectangleShape, summarizeShape, transformShape, translateShape, withoutRun, type CubicRun, type Edge, type FreeHandles, type Shape } from './shape';
import {
  allChains,
  ANCHOR_HIT_PX,
  anchorKind,
  anchorPoints,
  chainCubic,
  chainsOf,
  collapseHandles,
  deleteAnchors,
  dragAnchors,
  dragHandle,
  EMPTY_SUBSELECTION,
  freeHandleAt,
  handleHit,
  handlesAt,
  insertAnchor,
  isAnchor,
  isEmptySubselection,
  isShown,
  marqueeSubselection,
  moveAnchors,
  nudgeAnchors,
  pathEdges,
  pressSubselection,
  pullHandles,
  setEndArrival,
  showPath,
  storedOnSubselectionPress,
  subselectionDragAt,
  subselectionHit,
  subselectionTargetAt,
  subselectionView,
  tangentHandles,
  type SubDrag,
  type Subselection,
} from './subselection';
import { replayUiScenario } from './uiScenario';

const RED = { color: '#ff0000' };
const BLACK = { color: '#000000', thickness: 1 };
const rect = (fill = true, stroke = true) =>
  mergeShapes({ edges: [] }, rectangleShape({ left: 100, top: 100, right: 300, bottom: 200 }, fill ? RED : null, stroke ? BLACK : null));
const oval = () => mergeShapes({ edges: [] }, ovalShape({ left: 100, top: 100, right: 250, bottom: 200 }, RED, BLACK));
const deepFreeze = <T,>(o: T): T => {
  if (o && typeof o === 'object') {
    Object.freeze(o);
    for (const v of Object.values(o)) if (v && typeof v === 'object' && !Object.isFrozen(v)) deepFreeze(v);
  }
  return o;
};
const has = (points: readonly Point[], p: Point) => points.some((q) => pointKey(q) === pointKey(p));
const sub = (paths: Point[], points: Point[] = []): Subselection => ({ paths, points });
const near = (p: Point, q: Point, tol = 0.0501) => Math.abs(p[0] - q[0]) <= tol && Math.abs(p[1] - q[1]) <= tol;

describe('anchorPoints', () => {
  it('anchorPoints: retângulo 4, oval 8, reta 2, retângulo cortado por reta 8', () => {
    expect(anchorPoints(rect())).toHaveLength(4);
    expect(anchorPoints(oval())).toHaveLength(8);
    expect(anchorPoints(lineShape([100, 300], [300, 250], BLACK))).toHaveLength(2);
    const cut = mergeShapes(rect(), lineShape([200, 80], [200, 220], BLACK));
    expect(anchorPoints(cut)).toHaveLength(8);
    expect(isAnchor(cut, [200, 100])).toBe(true);
    expect(isAnchor(cut, [200, 150])).toBe(false);
  });

  it('borda sem traço: os 4 cantos', () => {
    expect(anchorPoints(rect(true, false))).toHaveLength(4);
  });
});

describe('emenda escondida', () => {
  const runEdge = (a: Point, c: Point, b: Point, run?: CubicRun): Edge => ({ seg: curveSeg(a, c, b), left: null, right: null, stroke: BLACK, ...(run ? { run } : {}) });
  const cubic: Cubic = [[0, 0], [10, 0], [20, 10], [20, 20]];
  const run: CubicRun = { cubic };

  it('emenda escondida só com duas arestas do mesmo trecho; trecho diferente, aresta sem trecho ou três arestas = ponto', () => {
    const same: Shape = { edges: [runEdge([0, 0], [10, 0], [15, 5], run), runEdge([15, 5], [20, 10], [20, 20], run)] };
    expect(anchorPoints(same)).toHaveLength(2);
    expect(isAnchor(same, [15, 5])).toBe(false);
    const other: CubicRun = { cubic };
    const different: Shape = { edges: [runEdge([0, 0], [10, 0], [15, 5], run), runEdge([15, 5], [20, 10], [20, 20], other)] };
    expect(isAnchor(different, [15, 5])).toBe(true);
    const plain: Shape = { edges: [runEdge([0, 0], [10, 0], [15, 5], run), runEdge([15, 5], [20, 10], [20, 20])] };
    expect(isAnchor(plain, [15, 5])).toBe(true);
    const three: Shape = { edges: [...same.edges, { seg: lineSeg([15, 5], [30, 5]), left: null, right: null, stroke: BLACK }] };
    expect(isAnchor(three, [15, 5])).toBe(true);
  });

  it('uma aresta de laço com as duas pontas no mesmo vértice é ponto', () => {
    const loop: Shape = { edges: [runEdge([0, 0], [10, 20], [0, 0], run)] };
    expect(isAnchor(loop, [0, 0])).toBe(true);
  });

  it('o trecho atravessa mergeShapes, lift/commitSelection, translateShape, transformShape e eraser sem perder a identidade', () => {
    // Oval com as duas quadráticas de cima no mesmo trecho: a emenda do meio (175,100) fica escondida.
    const base = ovalShape({ left: 100, top: 100, right: 250, bottom: 200 }, RED, BLACK);
    const shared: CubicRun = { cubic: [[121.95, 114.65], [136.6, 104.9], [213.35, 104.9], [228, 114.65]] };
    const withRun: Shape = { edges: base.edges.map((e, i) => (i === 5 || i === 6 ? { ...e, run: shared } : e)) };
    expect(anchorPoints(withRun)).toHaveLength(7);

    // mergeShapes: um corte longe do trecho não o desfaz; um corte dentro o divide e o cruzamento vira ponto.
    const far = mergeShapes(withRun, lineShape([400, 0], [400, 50], BLACK));
    expect(anchorPoints(far)).toHaveLength(9);
    expect(far.edges.filter((e) => e.run === shared)).toHaveLength(2);
    const cut = mergeShapes(withRun, lineShape([150, 80], [150, 130], BLACK));
    expect(cut.edges.filter((e) => e.run === shared).length).toBeGreaterThanOrEqual(3);
    expect(isAnchor(cut, [175, 100])).toBe(false);

    // lift + commit movido: o trecho vai junto, deslocado, e a identidade é mantida entre as arestas.
    const parts = partsAt(withRun, [175, 100], 3, false)!;
    const lifted = moveSelection(lift(withRun, parts), 10, 0);
    const committed = commitSelection(lifted);
    expect(committed.edges.length).toBeGreaterThan(0);
    expect(lift(withRun, parts).floating.edges.filter((e) => e.run).every((e) => e.run === shared)).toBe(true);

    // translateShape e transformShape: arestas que compartilhavam continuam compartilhando.
    const moved = translateShape(withRun, 5, 7);
    const runs = moved.edges.filter((e) => e.run).map((e) => e.run!);
    expect(runs).toHaveLength(2);
    expect(runs[0]).toBe(runs[1]);
    expect(runs[0]).not.toBe(shared);
    expect(runs[0]!.cubic[0]).toEqual([126.95, 121.65]);
    expect(shared.cubic[0]).toEqual([121.95, 114.65]);
    const scaled = transformShape(withRun, scaleAbout([0, 0], 2, 2));
    const sruns = scaled.edges.filter((e) => e.run).map((e) => e.run!);
    expect(sruns).toHaveLength(2);
    expect(sruns[0]).toBe(sruns[1]);
    expect(sruns[0]!.cubic[3]).toEqual([456, 229.3]);
    expect(anchorPoints(scaled)).toHaveLength(7);

    // eraser: o pedaço que perde só o traço continua no trecho.
    const sweep = eraserSweep([[175, 99], [175, 101]], DEFAULT_ERASER_OPTIONS.tip, 1)!;
    const erased = eraseArea(withRun, sweep, 'lines', [175, 99]);
    expect(erased).not.toBeNull();
    expect(erased!.edges.some((e) => e.run === shared)).toBe(true);
  });

  it('remodelar com a Selection tira o trecho das arestas mudadas', () => {
    const r: CubicRun = { cubic: [[0, 0], [10, 0], [20, 10], [20, 20]] };
    const shape: Shape = {
      edges: [
        { seg: curveSeg([0, 0], [10, 0], [15, 5]), left: null, right: null, stroke: BLACK, run: r },
        { seg: curveSeg([15, 5], [20, 10], [20, 20]), left: null, right: null, stroke: BLACK, run: r },
      ],
    };
    const bent = bendEdge(shape, 0, 0.5, [3, 3]);
    expect(bent.edges[0]!.run).toBeUndefined();
    expect('run' in bent.edges[0]!).toBe(false);
    expect(bent.edges[1]!.run).toBe(r);
    const movedV = moveVertex(shape, [15, 5], [2, 2]);
    expect(movedV.edges.every((e) => !('run' in e))).toBe(true);
    const inserted = insertCorner(shape, 0, 0.5);
    expect(inserted.shape.edges.filter((e) => e.run)).toHaveLength(1);
    expect(withoutRun(shape.edges[0]!).run).toBeUndefined();
  });

  it('mapRuns mantém quem compartilha com quem', () => {
    const r: CubicRun = { cubic: [[0, 0], [1, 1], [2, 2], [3, 3]] };
    const s: Shape = { edges: [{ ...lineShape([0, 0], [1, 1], BLACK).edges[0]!, run: r }, { ...lineShape([1, 1], [2, 2], BLACK).edges[0]!, run: r }, lineShape([5, 5], [6, 6], BLACK).edges[0]!] };
    const out = mapRuns(s, (c) => [c[3], c[2], c[1], c[0]]);
    expect(out.edges[0]!.run).toBe(out.edges[1]!.run);
    expect(out.edges[0]!.run).not.toBe(r);
    expect(out.edges[2]!.run).toBeUndefined();
  });
});

describe('caminhos', () => {
  const withHole = () => {
    const outer = mergeShapes({ edges: [] }, rectangleShape({ left: 100, top: 100, right: 300, bottom: 200 }, RED, BLACK));
    const both = mergeShapes(outer, rectangleShape({ left: 150, top: 130, right: 250, bottom: 170 }, { color: '#0000ff' }, BLACK));
    return deleteSelection(lift(both, partsAt(both, [200, 150], 3, false)!));
  };

  it('pathEdges: o buraco é outro caminho', () => {
    const s = withHole();
    expect(s.edges).toHaveLength(8);
    const outer = pathEdges(s, [100, 100]);
    const hole = pathEdges(s, [150, 130]);
    expect(outer).toHaveLength(4);
    expect(hole).toHaveLength(4);
    expect(outer.some((i) => hole.includes(i))).toBe(false);
  });

  it('o retângulo cortado por uma reta é um caminho só', () => {
    const cut = mergeShapes(rect(), lineShape([200, 80], [200, 220], BLACK));
    expect(pathEdges(cut, [200, 80])).toHaveLength(cut.edges.length);
  });

  it('subselectionHit: ponto antes de aresta, borda sem traço é caminho, miolo do preenchimento e vazio são null, tolerância em pixels de tela (zoom 100% e 200%)', () => {
    const s = rect();
    expect(subselectionHit(s, [101, 101], 1)).toEqual({ kind: 'point', point: [100, 100] });
    expect(subselectionHit(s, [200, 101], 1)?.kind).toBe('path');
    expect(subselectionHit(s, [200, 150], 1)).toBeNull();
    expect(subselectionHit(s, [400, 400], 1)).toBeNull();
    // Borda sem traço: ainda é caminho.
    expect(subselectionHit(rect(true, false), [200, 101.5], 1)?.kind).toBe('path');
    // Tolerância em pixels de tela: a 200% (pixel = 0,5) 3 px de tela são 1,5 px do documento.
    expect(subselectionHit(s, [100 + ANCHOR_HIT_PX * 0.5, 100], 0.5)).toEqual({ kind: 'point', point: [100, 100] });
    expect(subselectionHit(s, [100 + ANCHOR_HIT_PX * 0.5 + 0.2, 100 + ANCHOR_HIT_PX * 0.5 + 0.2], 0.5)?.kind).not.toBe('point');
    expect(subselectionHit(s, [100 + ANCHOR_HIT_PX, 100], 1)).toEqual({ kind: 'point', point: [100, 100] });
    // Ponto escondido não é pego como ponto.
    const o = oval();
    expect(subselectionHit(o, [175, 100], 1)).toEqual({ kind: 'point', point: [175, 100] });
  });

  it('o seed do caminho clicado é a ponta do pedaço dela', () => {
    const hit = subselectionHit(rect(), [200, 101], 1);
    expect(hit).toEqual({ kind: 'path', seed: [100, 100] });
  });

  it('subselectionView: arestas dos caminhos mostrados e marca hollow', () => {
    const s = rect();
    const view = subselectionView(s, sub([[100, 100]]));
    expect(view.segments).toHaveLength(4);
    expect(view.anchors).toHaveLength(4);
    expect(view.anchors.every((a) => a.mark === 'hollow')).toBe(true);
    expect(subselectionView(s, EMPTY_SUBSELECTION)).toEqual({ segments: [], anchors: [], handles: [] });
    // Seed que não é mais ponto é ignorado.
    expect(subselectionView(s, sub([[150, 150]])).anchors).toEqual([]);
    // O buraco só aparece com o seed dele.
    const hole = withHole();
    expect(subselectionView(hole, sub([[100, 100]])).segments).toHaveLength(4);
    expect(subselectionView(hole, sub([[100, 100], [150, 130]])).segments).toHaveLength(8);
  });
});

// ---------- ----------

describe('selecionar', () => {
  const rectAndOval = () => mergeShapes(rect(), ovalShape({ left: 350, top: 100, right: 500, bottom: 200 }, RED, BLACK));

  it('pressSubselection: ponto sem Shift, com Shift (soma; selecionado não muda), ponto de outro caminho acrescenta o caminho, traço de outro caminho troca, traço do mostrado não muda, vazio começa retângulo', () => {
    const shape = rectAndOval();
    // Ponto sem Shift: seleciona só ele (mesmo sem o caminho mostrado) e mostra o caminho.
    const first = pressSubselection(shape, EMPTY_SUBSELECTION, [300, 100], 1, false);
    expect(first.sub).toEqual({ paths: [[300, 100]], points: [[300, 100]] });
    expect(first.drag).toEqual({ kind: 'points', anchor: [300, 100], points: [[300, 100]] });
    // Outro ponto sem Shift substitui; o caminho já mostrado não se repete.
    const other = pressSubselection(shape, first.sub, [100, 200], 1, false);
    expect(other.sub.points).toEqual([[100, 200]]);
    expect(other.sub.paths).toEqual([[300, 100]]);
    // Ponto já selecionado: nada muda e o arraste leva todos os selecionados.
    const two = pressSubselection(shape, first.sub, [100, 200], 1, true);
    expect(two.sub.points).toEqual([[300, 100], [100, 200]]);
    const again = pressSubselection(shape, two.sub, [300, 100], 1, false);
    expect(again.sub).toBe(two.sub);
    expect(again.drag).toEqual({ kind: 'points', anchor: [300, 100], points: [[300, 100], [100, 200]] });
    // Shift num selecionado não faz nada (como no original).
    const shiftOn = pressSubselection(shape, two.sub, [100, 200], 1, true);
    expect(shiftOn.sub).toBe(two.sub);
    expect(shiftOn.drag).toEqual({ kind: 'points', anchor: [100, 200], points: [[300, 100], [100, 200]] });
    // Ponto de outro caminho: acrescenta o caminho e seleciona só o ponto.
    const ovalPoint = pressSubselection(shape, two.sub, [500, 150], 1, false);
    expect(ovalPoint.sub.paths).toEqual([[300, 100], [500, 150]]);
    expect(ovalPoint.sub.points).toEqual([[500, 150]]);
    // Traço de outro caminho: troca.
    const stroke = pressSubselection(shape, two.sub, [200, 100.5], 1, false);
    expect(stroke.sub).toBe(two.sub);
    expect(stroke.drag).toBeNull();
    const ovalEdge = shape.edges.find((e) => e.seg.a[0] > 350 && !e.seg.line)!;
    const onOval = pointAt(ovalEdge.seg, 0.5);
    const swap = pressSubselection(shape, two.sub, onOval, 1, false);
    expect(swap.drag).toBeNull();
    expect(swap.sub.points).toEqual([]);
    expect(swap.sub.paths).toHaveLength(1);
    // Com Shift o caminho é acrescentado sem limpar.
    const add = pressSubselection(shape, two.sub, onOval, 1, true);
    expect(add.sub.paths).toHaveLength(2);
    expect(add.sub.points).toEqual(two.sub.points);
    // Vazio e miolo do preenchimento começam um retângulo de seleção.
    expect(pressSubselection(shape, two.sub, [320, 400], 1, false)).toEqual({ sub: two.sub, drag: { kind: 'marquee' } });
    expect(pressSubselection(shape, two.sub, [200, 150], 1, false).drag).toEqual({ kind: 'marquee' });
  });

  it('marqueeSubselection: substitui, soma com Shift, vazio desfaz, ampliado em 1 twip', () => {
    const shape = rectAndOval();
    const rectOf = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
    const top = marqueeSubselection(shape, EMPTY_SUBSELECTION, rectOf(80, 80, 320, 120), false);
    expect(top.points).toEqual(expect.arrayContaining([[100, 100], [300, 100]]));
    expect(top.points).toHaveLength(2);
    expect(top.paths).toHaveLength(1);
    // Sem Shift substitui (e o caminho de antes some se não tem ponto dentro).
    const oval = marqueeSubselection(shape, top, rectOf(330, 80, 520, 130), false);
    expect(oval.points.every((p) => p[0] > 350)).toBe(true);
    expect(oval.paths).toHaveLength(1);
    expect(oval.paths[0]![0]).toBeGreaterThan(350);
    // Com Shift soma pontos e caminhos.
    const both = marqueeSubselection(shape, top, rectOf(330, 80, 520, 130), true);
    expect(both.points).toHaveLength(2 + oval.points.length);
    expect(both.paths).toHaveLength(2);
    // Sem ponto dentro: sem Shift desfaz tudo, com Shift mantém.
    expect(marqueeSubselection(shape, top, rectOf(150, 140, 160, 150), false)).toEqual(EMPTY_SUBSELECTION);
    expect(marqueeSubselection(shape, top, rectOf(150, 140, 160, 150), true)).toBe(top);
    // Ampliado em 1 twip de cada lado: 1 twip fora ainda pega, 2 twips fora não.
    expect(marqueeSubselection(shape, EMPTY_SUBSELECTION, rectOf(100.05, 99, 299.95, 101), false).points).toHaveLength(2);
    expect(marqueeSubselection(shape, EMPTY_SUBSELECTION, rectOf(100.1, 99, 299.9, 101), false)).toEqual(EMPTY_SUBSELECTION);
    // Retângulo no sentido inverso vale igual.
    expect(marqueeSubselection(shape, EMPTY_SUBSELECTION, rectOf(320, 120, 80, 80), false).points).toHaveLength(2);
    expect(isEmptySubselection(EMPTY_SUBSELECTION)).toBe(true);
  });

  it('subselectionView: selected, between e hollow', () => {
    const shape = rect();
    const view = subselectionView(shape, { paths: [[300, 100]], points: [[300, 100], [100, 200]] });
    const mark = (p: Point) => view.anchors.find((a) => pointKey(a.point) === pointKey(p))!.mark;
    expect(mark([300, 100])).toBe('selected');
    expect(mark([100, 200])).toBe('selected');
    // Os dois cantos de fora têm os dois vizinhos selecionados: círculo.
    expect(mark([100, 100])).toBe('between');
    expect(mark([300, 200])).toBe('between');
    // Com um vizinho só, continua quadrado.
    const one = subselectionView(shape, { paths: [[300, 100]], points: [[300, 100], [100, 100]] });
    expect(one.anchors.filter((a) => a.mark === 'between')).toHaveLength(0);
    expect(one.anchors.filter((a) => a.mark === 'hollow')).toHaveLength(2);
  });
});

// ---------- ----------

describe('mover', () => {
  const cornerSub = (...points: Point[]): Subselection => ({ paths: [points[0]!], points });

  it('moveAnchors: retas continuam retas e o preenchimento acompanha', () => {
    const shape = rect();
    const moved = moveAnchors(shape, [[300, 100]], [0, -30]);
    expect(moved.edges).toHaveLength(4);
    expect(moved.edges.every((e) => e.seg.line && e.run === undefined)).toBe(true);
    expect(anchorPoints(moved)).toHaveLength(4);
    expect(has(anchorPoints(moved), [300, 70])).toBe(true);
    // Área do trapézio (100,100) (300,70) (300,200) (100,200): ((100 + 130) / 2) × 200 = 23000.
    expect(summarizeShape(moved).fills['#ff0000']!.area).toBeCloseTo(23000, 3);
    // Pedaços que não tocam o ponto continuam os mesmos objetos.
    expect(moved.edges.filter((e) => shape.edges.includes(e))).toHaveLength(2);
    // Nada movido: devolve a própria forma.
    expect(moveAnchors(shape, [[150, 150]], [10, 10])).toBe(shape);
    expect(moveAnchors(shape, [[300, 100]], [0, 0])).toBe(shape);
  });

  it('o agarrado vai para o mouse e os outros andam o mesmo delta', () => {
    const shape = rect();
    const sub = cornerSub([300, 100], [300, 200]);
    const edit = dragAnchors(shape, sub, { anchor: [300, 100], points: sub.points }, [329.95, 80]);
    expect(has(anchorPoints(edit.shape), [329.95, 80])).toBe(true);
    expect(has(anchorPoints(edit.shape), [329.95, 180])).toBe(true);
    expect(edit.sub.points).toEqual([[329.95, 80], [329.95, 180]]);
    expect(edit.sub.paths).toEqual([[329.95, 80]]);
    // O mouse entre dois twips vai para o twip mais perto.
    const odd = dragAnchors(shape, sub, { anchor: [300, 100], points: sub.points }, [310.02, 90.04]);
    expect(has(anchorPoints(odd.shape), [310, 90.05])).toBe(true);
  });

  it('dragAnchors sempre a partir da base', () => {
    const shape = rect();
    const sub = cornerSub([300, 100]);
    const drag = { anchor: [300, 100] as Point, points: sub.points };
    const first = dragAnchors(shape, sub, drag, [320, 60]);
    const second = dragAnchors(shape, sub, drag, [310, 80]);
    const direct = dragAnchors(shape, sub, drag, [310, 80]);
    expect(second.shape).toEqual(direct.shape);
    expect(first.shape).not.toEqual(second.shape);
    expect(has(anchorPoints(second.shape), [320, 60])).toBe(false);
  });

  it('curva: alça do ponto movido anda, a outra fica; trecho novo com a cúbica da edição', () => {
    const shape = oval();
    const moved = moveAnchors(shape, [[250, 150]], [30, 0]);
    expect(anchorPoints(moved)).toHaveLength(8);
    expect(moved.edges.length).toBeGreaterThan(8);
    const touching = moved.edges.filter((e) => e.run && (has([e.seg.a], [280, 150]) || has([e.seg.b], [280, 150])));
    expect(touching.length).toBeGreaterThanOrEqual(2);
    const runs = new Set(touching.map((e) => e.run));
    expect(runs.size).toBe(2);
    for (const run of runs) {
      const c = run!.cubic;
      const fromMoved = pointKey(c[0]) === pointKey([280, 150]);
      expect(fromMoved || pointKey(c[3]) === pointKey([280, 150])).toBe(true);
      // Alça do lado do ponto movido: (250,163,8) + (30,0) para baixo, ou a de cima, espelhada.
      const handle = fromMoved ? c[1] : c[2];
      const other = fromMoved ? c[2] : c[1];
      expect(Math.abs(handle[0] - 280)).toBeLessThan(0.06);
      expect(Math.abs(Math.abs(handle[1] - 150) - 13.8)).toBeLessThan(0.06);
      // A outra alça é a de antes (a 2/3 do controle da quadrática original).
      expect(other[0]).toBeLessThan(250);
    }
    // As arestas novas de cada lado dividem o mesmo trecho, então os fins entre elas ficam escondidos.
    for (const run of runs) expect(shape.edges.some((e) => e.run === run)).toBe(false);
    // Os outros 6 pedaços não mudam.
    expect(moved.edges.filter((e) => shape.edges.includes(e))).toHaveLength(6);
  });

  it('pedaço com as duas pontas movidas é deslocado sem reaproximar', () => {
    const shape = oval();
    const moved = moveAnchors(shape, [[250, 150], [228, 185.35]], [10, 0]);
    // A aresta entre os dois pontos só andou.
    const between = shape.edges.find((e) => has([e.seg.a], [250, 150]) && has([e.seg.b], [228, 185.35]))!;
    const shifted = moved.edges.find((e) => has([e.seg.a], [260, 150]) && has([e.seg.b], [238, 185.35]))!;
    expect(shifted).toBeDefined();
    expect(shifted.seg.c).toEqual([between.seg.c[0] + 10, between.seg.c[1]]);
    expect(shifted.seg.line).toBe(false);
    expect(shifted.run).toBeUndefined();
  });

  it('o ponto levado a 1 twip de outro junta os dois e a aresta de comprimento zero some', () => {
    const shape = rect();
    const moved = moveAnchors(shape, [[300, 200]], [-0.05, -100]);
    expect(moved.edges).toHaveLength(3);
    expect(anchorPoints(moved)).toHaveLength(3);
    expect(has(anchorPoints(moved), [299.95, 100])).toBe(true);
    expect(has(anchorPoints(moved), [300, 100])).toBe(false);
  });

  it('nunca muda as entradas (objetos congelados) e a Subselection é nova', () => {
    const shape = deepFreeze(oval());
    const sub = deepFreeze({ paths: [[250, 150] as Point], points: [[250, 150] as Point] });
    const drag = deepFreeze({ anchor: [250, 150] as Point, points: sub.points });
    expect(() => dragAnchors(shape, sub, drag, [280, 150])).not.toThrow();
    expect(() => nudgeAnchors(shape, sub, 1, 0)).not.toThrow();
    expect(() => deleteAnchors(shape, sub)).not.toThrow();
    expect(() => subselectionView(shape, sub)).not.toThrow();
    expect(() => chainsOf(shape, [0])).not.toThrow();
  });
});

describe('setas', () => {
  it('nudgeAnchors: seta 1 px, Shift 10 px; sem ponto selecionado é null', () => {
    const shape = rect();
    const sub: Subselection = { paths: [[300, 100]], points: [[300, 100]] };
    const right = nudgeAnchors(shape, sub, 1, 0)!;
    expect(has(anchorPoints(right.shape), [301, 100])).toBe(true);
    expect(right.sub.points).toEqual([[301, 100]]);
    const down = nudgeAnchors(right.shape, right.sub, 0, 10)!;
    expect(has(anchorPoints(down.shape), [301, 110])).toBe(true);
    expect(down.sub).toEqual({ paths: [[301, 110]], points: [[301, 110]] });
    expect(nudgeAnchors(shape, { paths: [[300, 100]], points: [] }, 1, 0)).toBeNull();
    expect(nudgeAnchors(shape, EMPTY_SUBSELECTION, 1, 0)).toBeNull();
  });

  it('cada toque é um passo: quatro records, dois undos voltam (302,100) com o ponto selecionado', () => {
    type State = { shape: Shape; sub: Subselection };
    let present: State = { shape: rect(), sub: { paths: [[300, 100]], points: [[300, 100]] } };
    let history = emptyHistory<State>();
    const touch = (dx: number, dy: number) => {
      const edit = nudgeAnchors(present.shape, present.sub, dx, dy)!;
      history = record(history, present);
      present = edit;
    };
    touch(1, 0);
    touch(1, 0);
    touch(1, 0);
    touch(0, 10);
    expect(history.past).toHaveLength(4);
    expect(has(anchorPoints(present.shape), [303, 110])).toBe(true);
    for (let i = 0; i < 2; i++) {
      const back = undo(history, present)!;
      [history, present] = [back.history, back.present];
    }
    expect(has(anchorPoints(present.shape), [302, 100])).toBe(true);
    expect(present.sub.points).toEqual([[302, 100]]);
  });
});

describe('ponto compartilhado', () => {
  it('ponto compartilhado por traço e preenchimento: as arestas com traço e as sem traço que tocam o ponto andam juntas', () => {
    const full = rect();
    // O topo perde o traço (fica só a borda do preenchimento).
    const mixed = { edges: full.edges.map((e) => (e.seg.a[1] === 100 && e.seg.b[1] === 100 ? { ...e, stroke: null } : e)) };
    expect(mixed.edges.filter((e) => !e.stroke)).toHaveLength(1);
    const moved = moveAnchors(mixed, [[300, 100]], [20, -30]);
    expect(moved.edges).toHaveLength(4);
    const touching = moved.edges.filter((e) => has([e.seg.a, e.seg.b], [320, 70]));
    expect(touching).toHaveLength(2);
    expect(touching.filter((e) => !e.stroke)).toHaveLength(1);
    expect(touching.filter((e) => e.stroke)).toHaveLength(1);
    expect(summarizeShape(moved).fills['#ff0000']!.area).toBeGreaterThan(20000);
  });
});

// ---------- ----------

describe('apagar', () => {
  const del = (shape: Shape, ...points: Point[]) => deleteAnchors(shape, { paths: [points[0]!], points })!;

  it('deleteAnchors: entre retas, reta direta e preenchimento junto', () => {
    const edit = del(rect(), [300, 100]);
    expect(edit.shape.edges).toHaveLength(3);
    expect(edit.shape.edges.every((e) => e.seg.line && e.run === undefined)).toBe(true);
    expect(anchorPoints(edit.shape)).toHaveLength(3);
    expect(has(anchorPoints(edit.shape), [300, 100])).toBe(false);
    expect(summarizeShape(edit.shape).fills['#ff0000']!.area).toBeCloseTo(10000, 3);
    expect(edit.shape.edges.every((e) => e.stroke)).toBe(true);
    expect(edit.sub.points).toEqual([]);
    expect(edit.sub.paths).toHaveLength(1);
  });

  it('entre curvas, uma cúbica com as alças de fora num trecho só', () => {
    const shape = oval();
    const edit = del(shape, [250, 150]);
    expect(anchorPoints(edit.shape)).toHaveLength(7);
    const fresh = edit.shape.edges.filter((e) => !shape.edges.includes(e));
    expect(fresh.length).toBeGreaterThanOrEqual(2);
    const run = fresh[0]!.run!;
    expect(fresh.every((e) => e.run === run)).toBe(true);
    // Alças de fora: as dos vizinhos do lado que não foi apagado, a 2/3 do controle.
    const c = run.cubic;
    const upToDown = pointKey(c[0]) === pointKey([228, 114.65]);
    const [p, h1, h2, q] = upToDown ? c : [c[3], c[2], c[1], c[0]];
    expect(pointKey(p)).toBe(pointKey([228, 114.65]));
    expect(pointKey(q)).toBe(pointKey([228, 185.35]));
    expect(near(h1, [242.65, 124.4])).toBe(true);
    expect(near(h2, [242.65, 175.6])).toBe(true);
    // A curva nova não passa pelo ponto apagado: passa por perto de (239, 150).
    const dist = Math.min(...fresh.map((e) => distanceToSegment(e.seg, [239, 150])));
    expect(dist).toBeLessThan(0.6);
    expect(Math.min(...fresh.map((e) => distanceToSegment(e.seg, [250, 150])))).toBeGreaterThan(5);
    // Lados e traço do pedaço que sai do primeiro ponto.
    expect(fresh.every((e) => e.stroke === shape.edges[0]!.stroke)).toBe(true);
    expect(summarizeShape(edit.shape).fills['#ff0000']!.regions).toBe(1);
  });

  it('ponta de reta solta apaga a reta', () => {
    const line = lineShape([100, 300], [300, 250], BLACK);
    const edit = del(line, [300, 250]);
    expect(edit.shape.edges).toHaveLength(0);
    expect(edit.sub.paths).toEqual([]);
    // Num traço aberto de três pontos, apagar a ponta tira só o pedaço até o próximo ponto.
    const open = mergeShapes(lineShape([0, 0], [100, 0], BLACK), lineShape([100, 0], [100, 100], BLACK));
    expect(anchorPoints(open)).toHaveLength(3);
    const tip = del(open, [0, 0]);
    expect(tip.shape.edges).toHaveLength(1);
    expect(anchorPoints(tip.shape)).toHaveLength(2);
    // Apagar o do meio liga as pontas com uma reta direta.
    const middle = del(open, [100, 0]);
    expect(middle.shape.edges).toHaveLength(1);
    expect(middle.shape.edges[0]!.seg.line).toBe(true);
  });

  it('dois pontos seguidos viram um pedaço; pedaço sobre aresta existente fica um só', () => {
    const edit = del(rect(), [300, 100], [300, 200]);
    // Sobra o lado esquerdo, sem preenchimento.
    expect(edit.shape.edges).toHaveLength(1);
    const left = edit.shape.edges[0]!;
    expect(left.stroke).toEqual(BLACK);
    expect(left.left).toBeNull();
    expect(left.right).toBeNull();
    expect(has([left.seg.a, left.seg.b], [100, 100])).toBe(true);
    expect(has([left.seg.a, left.seg.b], [100, 200])).toBe(true);
    // Três pontos seguidos num retângulo de quatro: um ponto só sobra e a forma some.
    expect(del(rect(), [300, 100], [300, 200], [100, 200]).shape.edges).toHaveLength(0);
  });

  it('todos os pontos apagam a forma', () => {
    const edit = del(rect(), [100, 100], [300, 100], [300, 200], [100, 200]);
    expect(edit.shape.edges).toHaveLength(0);
    expect(del(oval(), ...anchorPoints(oval())).shape.edges).toHaveLength(0);
  });

  it('sem ponto selecionado é null', () => {
    expect(deleteAnchors(rect(), EMPTY_SUBSELECTION)).toBeNull();
    expect(deleteAnchors(rect(), { paths: [[300, 100]], points: [] })).toBeNull();
    // Um ponto que não existe mais não apaga nada.
    expect(deleteAnchors(rect(), { paths: [[300, 100]], points: [[10, 10]] })).toBeNull();
  });

  it('ponto de cruzamento (3 ou mais pedaços): apaga os pedaços que saem dele', () => {
    const cut = mergeShapes(rect(), lineShape([50, 150], [350, 150], BLACK));
    expect(anchorPoints(cut)).toHaveLength(8);
    const edit = del(cut, [100, 150]);
    expect(edit.shape.edges.some((e) => has([e.seg.a, e.seg.b], [100, 150]))).toBe(false);
    expect(edit.shape.edges.length).toBeLessThan(cut.edges.length);
    expect(edit.shape.edges.length).toBeGreaterThan(0);
  });

  it('apagar o ponto do seed troca o seed por outro ponto do mesmo caminho', () => {
    const shape = oval();
    const edit = deleteAnchors(shape, { paths: [[250, 150]], points: [[250, 150]] })!;
    // O seed apagado passa a ser outro ponto do mesmo caminho.
    expect(edit.sub.paths).toHaveLength(1);
    expect(isAnchor(edit.shape, edit.sub.paths[0]!)).toBe(true);
    expect(has(edit.sub.paths, [250, 150])).toBe(false);
  });
});

// ---------- ----------

describe('Desfazer', () => {
  type State = { shape: Shape; sub: Subselection };
  /** Como o App: o passo grava o estado de antes do aperto, a edição é um passo só. */
  const dragWithUndo = (before: State, press: { sub: Subselection; anchor: Point }, mouse: Point) => {
    const h = record(emptyHistory<State>(), before);
    const edit = dragAnchors(before.shape, press.sub, { anchor: press.anchor, points: press.sub.points }, mouse);
    return { history: h, present: edit as State };
  };

  it('arraste é um passo: o undo volta a geometria e a Subselection de antes do aperto (ponto não selecionado: nenhum selecionado, caminho mostrado)', () => {
    const shape = rect();
    const before: State = { shape, sub: { paths: [[200, 100]], points: [] } };
    const press = pressSubselection(shape, before.sub, [300, 100], 1, false);
    const { history, present } = dragWithUndo(before, { sub: press.sub, anchor: [300, 100] }, [300, 70]);
    expect(present.sub.points).toEqual([[300, 70]]);
    expect(history.past).toHaveLength(1);
    const back = undo(history, present)!;
    expect(back.present.shape).toBe(shape);
    expect(back.present.sub.points).toEqual([]);
    expect(back.present.sub.paths).toHaveLength(1);
    expect(subselectionView(back.present.shape, back.present.sub).anchors.every((a) => a.mark === 'hollow')).toBe(true);
  });

  it('com dois selecionados antes, os dois voltam selecionados', () => {
    const shape = rect();
    const sub: Subselection = { paths: [[300, 100]], points: [[300, 100], [300, 200]] };
    const press = pressSubselection(shape, sub, [300, 100], 1, false);
    const { history, present } = dragWithUndo({ shape, sub }, { sub: press.sub, anchor: [300, 100] }, [330, 80]);
    expect(present.sub.points).toEqual([[330, 80], [330, 180]]);
    const back = undo(history, present)!;
    expect(back.present.sub.points).toEqual([[300, 100], [300, 200]]);
    expect(back.present.shape).toBe(shape);
  });

  it('undo: record/undo devolve o oval editado com 8 pontos', () => {
    const shape = oval();
    const edit = dragAnchors(shape, { paths: [[250, 150]], points: [[250, 150]] }, { anchor: [250, 150], points: [[250, 150]] }, [280, 150]);
    expect(anchorPoints(edit.shape)).toHaveLength(8);
    expect(edit.shape.edges.length).toBeGreaterThan(8);
    const h = record(emptyHistory<Shape>(), edit.shape);
    const further = dragAnchors(edit.shape, edit.sub, { anchor: [280, 150], points: edit.sub.points }, [290, 150]).shape;
    const back = undo(h, further)!;
    // O mesmo objeto: os trechos voltam como estavam, com os mesmos 8 pontos escondendo as emendas.
    expect(back.present).toBe(edit.shape);
    expect(anchorPoints(back.present)).toHaveLength(8);
    expect(anchorPoints(further)).toHaveLength(8);
  });
});

describe('cadeias e cúbicas', () => {
  it('chainsOf devolve cada aresta em exatamente um pedaço; chainCubic cobre os quatro casos', () => {
    const shape = oval();
    const edit = dragAnchors(shape, { paths: [[250, 150]], points: [[250, 150]] }, { anchor: [250, 150], points: [[250, 150]] }, [280, 150]);
    const chains = chainsOf(edit.shape, edit.shape.edges.map((_, i) => i));
    const seen = chains.flatMap((c) => [...c.edges]);
    expect(seen.sort((a, b) => a - b)).toEqual(edit.shape.edges.map((_, i) => i));
    expect(chains).toHaveLength(8);
    // Caso 1: as pontas da cúbica do trecho batem com as do pedaço.
    const multi = chains.find((c) => c.edges.length > 1)!;
    const cubic = chainCubic(edit.shape, multi);
    expect(near(cubic[0], multi.from)).toBe(true);
    expect(near(cubic[3], multi.to)).toBe(true);
    expect(cubic).toBe(edit.shape.edges[multi.edges[0]!]!.run!.cubic);
    // Caso 3: uma aresta só, sem trecho, é a cúbica equivalente dela.
    const single = chains.find((c) => c.edges.length === 1 && !edit.shape.edges[c.edges[0]!]!.run)!;
    const e = edit.shape.edges[single.edges[0]!]!;
    expect(chainCubic(edit.shape, single)).toEqual(single.reversed[0] ? [...cubicFromSegment({ ...e.seg, a: e.seg.b, b: e.seg.a })] : cubicFromSegment(e.seg));
    // Caso 4: várias arestas sem trecho comum dão um ajuste que passa pelas pontas.
    const stripped = { edges: edit.shape.edges.map(withoutRun) };
    const joined = { edges: multi.edges.map((i) => stripped.edges[i]!) };
    expect(anchorPoints(joined)).toHaveLength(multi.edges.length + 1);
    const fitted = chainCubic(joined, { edges: multi.edges.map((_, k) => k), reversed: multi.reversed, from: multi.from, to: multi.to });
    expect(near(fitted[0], multi.from)).toBe(true);
    expect(near(fitted[3], multi.to)).toBe(true);
    expect(cubicPoint(fitted, 0.5)).toBeDefined();
  });
});

// ---------- alças de tangente ----------

const at = (p: Point): Subselection => sub([p], [p]);
const ownAt = (shape: Shape, s: Subselection, p: Point) => tangentHandles(shape, s).filter((h) => pointKey(h.anchor) === pointKey(p));
const handleAtAnchor = (shape: Shape, s: Subselection, p: Point, pick: (h: Point) => boolean) => ownAt(shape, s, p).find((h) => pick(h.handle))!;
const len = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
/** O oval com a alça de baixo de (250,150) arrastada para `mouse` (sem Alt, a menos que se diga). */
const dragLower = (shape: Shape, mouse: Point, alt = false) => {
  const s = at([250, 150]);
  const grab = handleAtAnchor(shape, s, [250, 150], (h) => h[1] > 150);
  return dragHandle(shape, s, grab, mouse, alt);
};
const junction = () =>
  mergeShapes(mergeShapes({ edges: [] }, lineShape([50, 300], [200, 300], BLACK)), ovalShape({ left: 200, top: 250, right: 300, bottom: 350 }, RED, BLACK));

describe('alças', () => {
  it('tangentHandles: ponto do oval 2 alças a 2/3 do controle, vizinhos a do pedaço comum, canto e ponta solta nenhuma, alça em cima do ponto nenhuma, sem ponto selecionado nenhuma', () => {
    const shape = oval();
    const s = at([250, 150]);
    const handles = tangentHandles(shape, s);
    // 2 do ponto + 1 de cada vizinho, no pedaço comum.
    expect(handles).toHaveLength(4);
    const own = ownAt(shape, s, [250, 150]);
    expect(own).toHaveLength(2);
    const ys = own.map((h) => h.handle).sort((a, b) => a[1] - b[1]);
    expect(near(ys[0]!, [250, 136.2])).toBe(true);
    expect(near(ys[1]!, [250, 163.8])).toBe(true);
    const chains = allChains(shape);
    for (const h of handles) {
      const chain = chains[h.chain]!;
      expect(pointKey(chain[h.end])).toBe(pointKey(h.anchor));
      expect(chainCubic(shape, chain)[h.end === 'from' ? 1 : 2]).toEqual(h.handle);
    }
    // Os vizinhos: as pontas dos mesmos pedaços, que não são o ponto.
    const neighbours = handles.filter((h) => pointKey(h.anchor) !== pointKey([250, 150]));
    expect(neighbours).toHaveLength(2);
    expect(neighbours.every((h) => chains[h.chain]!.from[0] === 250 || chains[h.chain]!.to[0] === 250)).toBe(true);
    // Canto de retângulo e ponta solta de reta: nenhuma.
    expect(tangentHandles(rect(), at([300, 100]))).toEqual([]);
    expect(tangentHandles(lineShape([100, 300], [300, 250], BLACK), at([100, 300]))).toEqual([]);
    // Alça em cima do ponto: não aparece (a outra do mesmo ponto continua).
    const flat = dragLower(shape, [250, 150]);
    expect(ownAt(flat.shape, s, [250, 150])).toHaveLength(1);
    // Sem ponto selecionado: nenhuma, e os caminhos mostrados não mudam isso.
    expect(tangentHandles(shape, sub([[250, 150]]))).toEqual([]);
    expect(tangentHandles(shape, EMPTY_SUBSELECTION)).toEqual([]);
  });

  it('handleHit: 3 px de tela nos dois eixos (zoom 100% e 200%), a mais perto, alça a até 3 px do próprio ponto não conta', () => {
    const shape = oval();
    const s = at([250, 150]);
    const low: Point = [250, 163.8];
    expect(handleHit(shape, s, [253, 166.8], 1)?.handle).toEqual(low);
    expect(handleHit(shape, s, [253.1, 163.8], 1)).toBeNull();
    // Zoom 200%: 1 px de tela = 0,5 px do documento; 3 px de tela = 1,5.
    expect(handleHit(shape, s, [251.5, 163.8], 0.5)?.handle).toEqual(low);
    expect(handleHit(shape, s, [251.6, 163.8], 0.5)).toBeNull();
    // A mais perto, entre as alças do ponto (a de cima e a de baixo ficam a 27,6 px uma da outra).
    expect(handleHit(shape, s, [250, 137], 1)?.handle).toEqual([250, 136.2]);
    // A alça encolhida a 2 px do ponto não é agarrada (o clique pega o ponto).
    const shrunk = dragLower(shape, [250, 152]).shape;
    expect(handleHit(shrunk, s, [250, 152], 1)).toBeNull();
    expect(handleHit(shrunk, EMPTY_SUBSELECTION, [250, 136.2], 1)).toBeNull();
  });

  it('subselectionView traz as alças', () => {
    const shape = oval();
    const s = at([250, 150]);
    expect(subselectionView(shape, s).handles).toEqual(tangentHandles(shape, s));
    expect(subselectionView(shape, sub([[250, 150]])).handles).toEqual([]);
  });
});

describe('arrastar alça', () => {
  it('dragHandle: alça no mouse (twip), oposta colinear no sentido oposto com o próprio comprimento, ponto parado, 8 pontos, trechos novos com a cúbica da edição', () => {
    const shape = oval();
    const s = at([250, 150]);
    const edit = dragLower(shape, [279.97, 164.02]);
    const own = ownAt(edit.shape, s, [250, 150]).map((h) => h.handle);
    // A alça arrastada vai para o mouse no twip.
    expect(own).toContainEqual([279.95, 164]);
    const other = own.find((h) => h[1] < 150)!;
    // Colinear, sentido oposto, comprimento de antes (13,8).
    const [hv, ov]: [Point, Point] = [[279.95 - 250, 164 - 150], [other[0] - 250, other[1] - 150]];
    expect(Math.abs(hv[0] * ov[1] - hv[1] * ov[0]) / (Math.hypot(...hv) * Math.hypot(...ov))).toBeLessThan(0.01);
    expect(hv[0] * ov[0] + hv[1] * ov[1]).toBeLessThan(0);
    expect(Math.abs(len(other, [250, 150]) - 13.8)).toBeLessThan(0.06);
    // Ponto parado, 8 pontos, a Subselection igual.
    expect(anchorPoints(edit.shape)).toHaveLength(8);
    expect(has(anchorPoints(edit.shape), [250, 150])).toBe(true);
    expect(edit.sub).toEqual(s);
    // Os dois pedaços refeitos têm trecho novo com a cúbica da edição, compartilhado pelas arestas.
    const chains = allChains(edit.shape).filter((c) => [c.from, c.to].some((p) => pointKey(p) === pointKey([250, 150])));
    expect(chains).toHaveLength(2);
    for (const c of chains) {
      const run = edit.shape.edges[c.edges[0]!]!.run!;
      expect(c.edges.every((i) => edit.shape.edges[i]!.run === run)).toBe(true);
      expect(chainCubic(edit.shape, c)).toBe(run.cubic);
      expect(c.edges.length).toBeGreaterThan(1);
    }
  });

  it('só o comprimento: o outro pedaço fica com os mesmos objetos', () => {
    const shape = oval();
    const s = at([250, 150]);
    const upper = shape.edges.filter((e) => e.seg.a[1] <= 150 && e.seg.b[1] <= 150 && e.seg.a[0] >= 228 && e.seg.b[0] >= 228);
    expect(upper).toHaveLength(1);
    const edit = dragLower(shape, [250, 194]);
    expect(edit.shape.edges).toContain(upper[0]);
    const own = ownAt(edit.shape, s, [250, 150]).map((h) => h.handle);
    expect(own).toContainEqual([250, 194]);
    expect(own.some((h) => near(h, [250, 136.2]))).toBe(true);
    // Arrastar para onde a alça já está não muda nada.
    expect(dragLower(shape, [250, 163.8]).shape).toBe(shape);
  });

  it('sem ponto quebrado: depois de um arraste com Alt, um sem Alt realinha a outra guardando o comprimento dela', () => {
    const s = at([250, 150]);
    const broken = dragLower(oval(), [280, 164], true);
    expect(ownAt(broken.shape, s, [250, 150]).map((h) => h.handle).some((h) => near(h, [250, 136.2]))).toBe(true);
    const up = handleAtAnchor(broken.shape, s, [250, 150], (h) => h[1] < 150);
    const again = dragHandle(broken.shape, s, up, [235, 136], false);
    const [top, bottom] = [handleAtAnchor(again.shape, s, [250, 150], (h) => h[1] < 150).handle, handleAtAnchor(again.shape, s, [250, 150], (h) => h[1] > 150).handle];
    expect(top).toEqual([235, 136]);
    // A de baixo (33,1 px) fica na reta da de cima, do outro lado.
    expect(Math.abs(len(bottom, [250, 150]) - len([280, 164], [250, 150]))).toBeLessThan(0.06);
    expect(near(bottom, [274.15, 172.55], 0.1)).toBe(true);
  });

  it('alça de vizinho arrastável com a mesma regra', () => {
    const shape = oval();
    // (250,150) selecionado: o vizinho (228; 185,35) mostra a alça do pedaço comum e a outra do ponto dele gira.
    const s = at([250, 150]);
    const neighbour = tangentHandles(shape, s).find((h) => h.anchor[0] === 228 && h.anchor[1] > 180)!;
    expect(neighbour).toBeDefined();
    const edit = dragHandle(shape, s, neighbour, [230, 200], false);
    const point = edit.shape && anchorPoints(edit.shape).find((p) => p[0] === 228 && p[1] > 180)!;
    expect(point).toBeDefined();
    const [h1, h2] = chainsAtPoint(edit.shape, point).map(({ chain, end }) => chainCubic(edit.shape, chain)[end === 'from' ? 1 : 2]);
    const [v1, v2]: [Point, Point] = [[h1![0] - point[0], h1![1] - point[1]], [h2![0] - point[0], h2![1] - point[1]]];
    expect(Math.abs(v1[0] * v2[1] - v1[1] * v2[0]) / (Math.hypot(...v1) * Math.hypot(...v2))).toBeLessThan(0.02);
    expect(v1[0] * v2[0] + v1[1] * v2[1]).toBeLessThan(0);
    expect([h1, h2]).toContainEqual([230, 200]);
    expect(has(anchorPoints(edit.shape), [250, 150])).toBe(true);
  });

  it('o preenchimento acompanha (lados e traço da primeira aresta do pedaço)', () => {
    const shape = oval();
    const edit = dragLower(shape, [280, 164]);
    for (const c of allChains(edit.shape)) {
      const first = edit.shape.edges[c.edges[0]!]!;
      for (const i of c.edges) {
        const e = edit.shape.edges[i]!;
        expect(e.left).toEqual(first.left);
        expect(e.right).toEqual(first.right);
        expect(e.stroke).toEqual(first.stroke);
      }
    }
    // Cada aresta tem o vermelho em um lado só (o oval continua um corpo fechado com traço).
    expect(edit.shape.edges.every((e) => (e.left ? 1 : 0) + (e.right ? 1 : 0) === 1 && e.stroke)).toBe(true);
    expect(edit.shape.edges.some((e) => e.left?.color === '#ff0000' || e.right?.color === '#ff0000')).toBe(true);
  });

  it('nunca muda as entradas (objetos congelados)', () => {
    const shape = deepFreeze(oval());
    const rectangle = deepFreeze(rect());
    const s = deepFreeze(at([250, 150]));
    const grab = deepFreeze(handleAtAnchor(shape, s, [250, 150], (h) => h[1] > 150));
    expect(() => {
      tangentHandles(shape, s);
      handleHit(shape, s, [250, 164], 1);
      dragHandle(shape, s, grab, [280, 164], false);
      dragHandle(shape, s, grab, [280, 164], true);
      pullHandles(rectangle, deepFreeze(at([300, 100])), [300, 100], [330, 70]);
      subselectionDragAt(shape, s, { kind: 'handle', handle: grab }, [280, 164], false);
      subselectionDragAt(rectangle, deepFreeze(at([300, 100])), { kind: 'pull', anchor: [300, 100] }, [330, 70], false);
    }).not.toThrow();
  });
});

/** Os (pedaço, ponta) que saem do ponto `p`. */
function chainsAtPoint(shape: Shape, p: Point) {
  const out: { chain: ReturnType<typeof allChains>[number]; end: 'from' | 'to' }[] = [];
  for (const chain of allChains(shape)) for (const end of ['from', 'to'] as const) if (pointKey(chain[end]) === pointKey(p)) out.push({ chain, end });
  return out;
}

describe('Alt e alça', () => {
  it('dragHandle com alt: só a arrastada muda e o outro pedaço fica com os mesmos objetos', () => {
    const shape = oval();
    const s = at([250, 150]);
    const upper = shape.edges.filter((e) => e.seg.a[1] <= 150 && e.seg.b[1] <= 150 && e.seg.a[0] >= 228 && e.seg.b[0] >= 228);
    const edit = dragLower(shape, [280, 164], true);
    expect(edit.shape.edges).toContain(upper[0]);
    const own = ownAt(edit.shape, s, [250, 150]).map((h) => h.handle);
    expect(own).toContainEqual([280, 164]);
    expect(own.some((h) => near(h, [250, 136.2]))).toBe(true);
    // Sem Alt a de cima gira.
    const free = dragLower(shape, [280, 164], false);
    expect(free.shape.edges).not.toContain(upper[0]);
  });

  it('pressSubselection numa alça dá o mesmo arraste com e sem Alt e Shift; subselectionDragAt lê o Alt de cada movimento', () => {
    const shape = oval();
    const s = at([250, 150]);
    const plain = pressSubselection(shape, s, [250, 164], 1, false);
    expect(plain.sub).toBe(s);
    expect(plain.drag?.kind).toBe('handle');
    for (const [shift, alt] of [[true, false], [false, true], [true, true]] as const) {
      expect(pressSubselection(shape, s, [250, 164], 1, shift, alt)).toEqual(plain);
    }
    const drag = plain.drag as Extract<SubDrag, { kind: 'handle' }>;
    const withAlt = subselectionDragAt(shape, s, drag, [280, 164], true);
    const without = subselectionDragAt(shape, s, drag, [280, 164], false);
    expect(withAlt.shape).toEqual(dragLower(shape, [280, 164], true).shape);
    expect(without.shape).toEqual(dragLower(shape, [280, 164], false).shape);
    expect(withAlt.shape).not.toEqual(without.shape);
  });
});

describe('Alt e ponto', () => {
  /** As alças do ponto `p` por pedaço: com a outra ponta do pedaço, para saber qual lado recebeu. */
  const sides = (shape: Shape, p: Point) =>
    ownAt(shape, at(p), p).map((h) => {
      const chain = allChains(shape)[h.chain]!;
      return { handle: h.handle, other: pointKey(chain[h.end === 'from' ? 'to' : 'from']) };
    });

  it('pullHandles: ponto parado, alça no mouse e espelho, menor índice de aresta recebe a do mouse nos 4 cantos, retas viram curvas com a outra ponta sem alça', () => {
    const shape = rect();
    // Canto, mouse na diagonal para fora e o vizinho que recebe a alça do mouse (o lado de índice menor).
    const cases: [Point, Point, Point][] = [
      [[300, 100], [330, 70], [100, 100]], // cima
      [[300, 200], [330, 230], [300, 100]], // direita
      [[100, 200], [70, 230], [300, 200]], // baixo
      [[100, 100], [130, 70], [300, 100]], // cima
    ];
    for (const [corner, mouse, mouseSideFrom] of cases) {
      const edit = pullHandles(shape, at(corner), corner, mouse);
      expect(has(anchorPoints(edit.shape), corner)).toBe(true);
      expect(anchorPoints(edit.shape)).toHaveLength(4);
      const s = sides(edit.shape, corner);
      expect(s).toHaveLength(2);
      const mirror: Point = [2 * corner[0] - mouse[0], 2 * corner[1] - mouse[1]];
      const gotMouse = s.find((x) => near(x.handle, mouse))!;
      expect(gotMouse, JSON.stringify(corner)).toBeDefined();
      expect(gotMouse.other).toBe(pointKey(mouseSideFrom));
      expect(s.some((x) => near(x.handle, mirror))).toBe(true);
      // A outra ponta de cada pedaço continua sem alça (reta): os vizinhos não mostram nada.
      expect(tangentHandles(edit.shape, at(corner)).filter((h) => pointKey(h.anchor) !== pointKey(corner))).toEqual([]);
      // Os lados viram curvas e o preenchimento continua do lado de dentro.
      expect(edit.shape.edges.filter((e) => !e.seg.line).length).toBeGreaterThan(0);
      expect(edit.sub).toEqual(at(corner));
    }
  });

  it('ponto de curva: as alças antigas são trocadas', () => {
    const shape = oval();
    const edit = pullHandles(shape, at([250, 150]), [250, 150], [280, 150]);
    const own = ownAt(edit.shape, at([250, 150]), [250, 150]).map((h) => h.handle);
    expect(own).toHaveLength(2);
    expect(own).toContainEqual([280, 150]);
    expect(own).toContainEqual([220, 150]);
    // A de baixo (trecho que desce) recebe a do mouse.
    const down = sides(edit.shape, [250, 150]).find((x) => near(x.handle, [280, 150]))!;
    expect(down.other).toBe(pointKey([228, 185.35]));
    expect(anchorPoints(edit.shape)).toHaveLength(8);
  });

  it('ponta de caminho aberto: só a alça do mouse; 3+ pedaços e mouse no próprio ponto: desenho da base', () => {
    const line = lineShape([100, 300], [300, 250], BLACK);
    const edit = pullHandles(line, at([100, 300]), [100, 300], [120, 330]);
    expect(ownAt(edit.shape, at([100, 300]), [100, 300]).map((h) => h.handle)).toEqual([[120, 330]]);
    expect(anchorPoints(edit.shape)).toHaveLength(2);
    // Cruzamento (4 pedaços) e emenda reta/oval (3): nada muda.
    const cut = mergeShapes(rect(), lineShape([200, 80], [200, 220], BLACK));
    expect(pullHandles(cut, at([200, 100]), [200, 100], [230, 70]).shape).toBe(cut);
    const j = junction();
    expect(pullHandles(j, at([200, 300]), [200, 300], [230, 330]).shape).toBe(j);
    // Mouse de volta no ponto: a base.
    const r = rect();
    expect(pullHandles(r, at([300, 100]), [300, 100], [300, 100]).shape).toBe(r);
    expect(pullHandles(r, at([300, 100]), [300, 100], [300.01, 100.01]).shape).toBe(r);
  });

  it('pressSubselection com alt num ponto: seleciona como sem Alt e começa pull; Alt no traço ou no vazio é como sem Alt', () => {
    const shape = rect();
    const start = sub([[100, 100]]);
    const plain = pressSubselection(shape, start, [300, 100], 1, false);
    const alt = pressSubselection(shape, start, [300, 100], 1, false, true);
    expect(alt.sub).toEqual(plain.sub);
    expect(alt.drag).toEqual({ kind: 'pull', anchor: [300, 100] });
    expect(plain.drag?.kind).toBe('points');
    // Com Shift, soma como o clique com Shift.
    const selected = at([300, 100]);
    const shifted = pressSubselection(shape, selected, [100, 200], 1, true, true);
    expect(shifted.sub.points).toEqual([[300, 100], [100, 200]]);
    expect(shifted.drag).toEqual({ kind: 'pull', anchor: [100, 200] });
    // Traço e vazio.
    expect(pressSubselection(shape, EMPTY_SUBSELECTION, [200, 100], 1, false, true)).toEqual(pressSubselection(shape, EMPTY_SUBSELECTION, [200, 100], 1, false));
    expect(pressSubselection(shape, start, [500, 500], 1, false, true)).toEqual(pressSubselection(shape, start, [500, 500], 1, false));
  });
});

describe('Desfazer', () => {
  const oneOval = (actions: Record<string, unknown>[]) =>
    replayUiScenario({ steps: [['oval', [100, 100, 250, 200], '#ff0000', '#000000']], actions: [{ key: 'A' }, { click: [250, 150] }, { capture: 'start.png' }, ...actions] });
  const oneRect = (actions: Record<string, unknown>[]) =>
    replayUiScenario({ steps: [['rect', [100, 100, 300, 200], '#ff0000', '#000000']], actions: [{ key: 'A' }, ...actions] });

  it('arrastar uma alça é um passo: um Ctrl+Z volta a geometria e o ponto continua selecionado com as alças de antes', () => {
    const replay = oneOval([{ path: [[250, 164], [280, 164]] }, { capture: 'dragged.png' }, { key: 'Z', ctrl: true }, { capture: 'undone.png' }]);
    const base = oneOval([]);
    expect(replay.shape.edges).toEqual(base.shape.edges);
    const [start, dragged, undone] = [replay.subProbes.start!, replay.subProbes.dragged!, replay.subProbes.undone!];
    expect(undone.points).toEqual([[250, 150]]);
    expect(tangentHandles(replay.shape, undone).map((h) => h.handle)).toEqual(tangentHandles(replay.shape, start).map((h) => h.handle));
    expect(tangentHandles(replay.shape, dragged)).toHaveLength(4);
  });

  it('Alt+arrastar um ponto é um passo: o Ctrl+Z volta o canto e a Subselection de antes do aperto (ponto selecionado antes continua selecionado; sem ponto antes, nenhum)', () => {
    const pull = [{ keyDown: 'alt' }, { path: [[300, 100], [330, 70]] }, { keyUp: 'alt' }];
    const without = oneRect([{ click: [200, 100] }, ...pull, { capture: 'after.png' }, { key: 'Z', ctrl: true }, { capture: 'undone.png' }]);
    expect(without.subProbes.after!.points).toEqual([[300, 100]]);
    expect(without.shape.edges.every((e) => e.seg.line)).toBe(true);
    expect(without.subProbes.undone!.points).toEqual([]);
    expect(without.subProbes.undone!.paths).toHaveLength(1);
    const withPoint = oneRect([{ click: [300, 100] }, ...pull, { key: 'Z', ctrl: true }, { capture: 'undone.png' }]);
    expect(withPoint.shape.edges.every((e) => e.seg.line)).toBe(true);
    expect(withPoint.subProbes.undone!.points).toEqual([[300, 100]]);
    // Sem o Desfazer, o canto virou curva.
    expect(oneRect([{ click: [200, 100] }, ...pull]).shape.edges.some((e) => !e.seg.line)).toBe(true);
  });

  it('clique numa alça sem arrastar não grava passo', () => {
    // Um arraste (um passo) e um clique na alça nova: o Ctrl+Z desfaz o arraste, não o clique.
    const replay = oneOval([{ path: [[250, 164], [280, 164]] }, { click: [280, 164] }, { key: 'Z', ctrl: true }]);
    expect(replay.shape.edges).toEqual(oneOval([]).shape.edges);
    // Só o clique: nada a desfazer, a forma segue igual.
    const only = oneOval([{ click: [250, 164] }, { key: 'Z', ctrl: true }]);
    expect(only.shape.edges).toEqual(oneOval([]).shape.edges);
  });
});

describe('casos limite', () => {
  it('edge alça no próprio ponto: comprimento 0, a outra fica onde estava', () => {
    const s = at([250, 150]);
    const edit = dragLower(oval(), [250, 150]);
    expect(anchorPoints(edit.shape)).toHaveLength(8);
    const own = ownAt(edit.shape, s, [250, 150]).map((h) => h.handle);
    // A alça de comprimento 0 não aparece; a de cima continua onde estava.
    expect(own).toHaveLength(1);
    expect(near(own[0]!, [250, 136.2])).toBe(true);
    const chains = chainsAtPoint(edit.shape, [250, 150]);
    expect(chains.map(({ chain, end }) => chainCubic(edit.shape, chain)[end === 'from' ? 1 : 2]).some((h) => near(h, [250, 150], 1e-9))).toBe(true);
  });

  it('edge emenda reta/curva: arrastar a alça da curva não gira nada e a reta fica com os mesmos objetos', () => {
    const shape = junction();
    const s = at([200, 300]);
    const handles = ownAt(shape, s, [200, 300]);
    expect(handles).toHaveLength(2);
    const grab = handles.find((h) => h.handle[1] > 300)!;
    const edit = dragHandle(shape, s, grab, [230, 340], false);
    const line = shape.edges.filter((e) => e.seg.line && e.seg.a[1] === 300 && e.seg.b[1] === 300);
    expect(line.length).toBeGreaterThan(0);
    for (const e of line) expect(edit.shape.edges).toContain(e);
    const own = ownAt(edit.shape, s, [200, 300]).map((h) => h.handle);
    expect(own).toContainEqual([230, 340]);
    expect(own.some((h) => near(h, [200, 286.2]))).toBe(true);
  });
});

// ---------- Add, Delete e Convert Anchor Point ----------

/** Caminho da Pen: (100,200), ponto de curva (200,100) com alças (140,100) e (260,100), (300,200). */
const penCurve = (): Shape => {
  const first: Cubic = [[100, 200], [100, 200], [140, 100], [200, 100]];
  const second: Cubic = [[200, 100], [260, 100], [300, 200], [300, 200]];
  return mergeShapes(mergeShapes({ edges: [] }, penSegmentShape(first, BLACK)!), penSegmentShape(second, BLACK)!);
};

/** O pedaço de `shape` entre os pontos a e b (qualquer sentido), como cúbica de a para b. */
const cubicBetween = (shape: Shape, a: Point, b: Point): Cubic | undefined => {
  for (const chain of allChains(shape)) {
    const c = chainCubic(shape, chain);
    if (pointKey(chain.from) === pointKey(a) && pointKey(chain.to) === pointKey(b)) return c;
    if (pointKey(chain.from) === pointKey(b) && pointKey(chain.to) === pointKey(a)) return [c[3], c[2], c[1], c[0]];
  }
  return undefined;
};

describe('showPath e isShown', () => {
  it('showPath: caminho já mostrado devolve a mesma Subselection; senão acrescenta o seed sem mexer nos pontos', () => {
    const both = mergeShapes(rect(), ovalShape({ left: 350, top: 100, right: 500, bottom: 200 }, RED, BLACK));
    const first = showPath(both, EMPTY_SUBSELECTION, [100, 100]);
    expect(first).toEqual({ paths: [[100, 100]], points: [] });
    expect(isShown(both, first, [300, 200])).toBe(true);
    expect(isShown(both, first, [500, 150])).toBe(false);
    expect(showPath(both, first, [300, 200])).toBe(first);
    const selected = sub([[100, 100]], [[300, 100]]);
    const second = showPath(both, selected, [500, 150]);
    expect(second.paths).toEqual([[100, 100], [500, 150]]);
    expect(second.points).toBe(selected.points);
    // Ponto que não é vértice da forma: não está mostrado.
    expect(isShown(both, first, [210, 130])).toBe(false);
  });
});

describe('anchorKind', () => {
  it('anchorKind: canto do retângulo corner, ponto do oval curve, ponto do oval depois de collapseHandles corner, ponta de reta end, cruzamento de duas retas junction, vazio null', () => {
    expect(anchorKind(rect(), [100, 100])).toBe('corner');
    expect(anchorKind(oval(), [250, 150])).toBe('curve');
    expect(anchorKind(collapseHandles(oval(), [250, 150])!, [250, 150])).toBe('corner');
    const line = lineShape([100, 300], [300, 300], BLACK);
    expect(anchorKind(line, [100, 300])).toBe('end');
    expect(anchorKind(line, [300, 300])).toBe('end');
    const cross = mergeShapes(lineShape([100, 100], [200, 200], BLACK), lineShape([100, 200], [200, 100], BLACK));
    expect(anchorKind(cross, [150, 150])).toBe('junction');
    expect(anchorKind(cross, [100, 100])).toBe('end');
    expect(anchorKind(rect(), [200, 150])).toBeNull();
    expect(anchorKind(penCurve(), [200, 100])).toBe('curve');
    expect(anchorKind(penCurve(), [100, 200])).toBe('end');
  });

  it('anchorKind: um pedaço fechado conta as duas pontas (laço de uma aresta com alça fora do ponto é curve)', () => {
    const run: CubicRun = { cubic: cubicFromSegment(curveSeg([0, 0], [10, 20], [0, 0])) };
    const loop: Shape = { edges: [{ seg: curveSeg([0, 0], [10, 20], [0, 0]), left: null, right: null, stroke: BLACK, run }] };
    expect(anchorKind(loop, [0, 0])).toBe('curve');
  });
});

describe('insertAnchor', () => {
  it('insertAnchor numa reta: ponto na projeção do clique, metades [a, a, q, q] e [q, q, b, b] em trechos diferentes, lados e traço da aresta', () => {
    const base = rect();
    const out = insertAnchor(base, [200, 101], 1)!;
    expect(out.point).toEqual([200, 100]);
    expect(out.shape.edges).toHaveLength(5);
    expect(allChains(out.shape)).toHaveLength(5);
    expect(anchorPoints(out.shape)).toHaveLength(5);
    expect(cubicBetween(out.shape, [100, 100], [200, 100])).toEqual([[100, 100], [100, 100], [200, 100], [200, 100]]);
    expect(cubicBetween(out.shape, [200, 100], [300, 100])).toEqual([[200, 100], [200, 100], [300, 100], [300, 100]]);
    const halves = out.shape.edges.filter((e) => e.seg.a[1] === 100 && e.seg.b[1] === 100);
    expect(halves).toHaveLength(2);
    expect(halves[0]!.run).toBeDefined();
    expect(halves[1]!.run).toBeDefined();
    expect(halves[0]!.run).not.toBe(halves[1]!.run);
    const top = base.edges.find((e) => e.seg.a[1] === 100 && e.seg.b[1] === 100)!;
    for (const h of halves) {
      expect(h.left).toEqual(top.left);
      expect(h.right).toEqual(top.right);
      expect(h.stroke).toEqual(top.stroke);
    }
    // Os outros três lados continuam os mesmos objetos.
    for (const e of base.edges) if (e !== top) expect(out.shape.edges).toContain(e);
  });

  it('insertAnchor numa curva: q = quantize(B(t)) do ponto mais perto, metades de Casteljau no twip; a forma não muda (cada aresta nova a até REFIT_TOLERANCE_PX + 1 twip da cúbica do pedaço, mesmas áreas por cor)', () => {
    const base = oval();
    const p: Point = [244, 169];
    const out = insertAnchor(base, p, 1)!;
    const c = cubicBetween(base, [250, 150], [228, 185.35])!;
    const { t } = closestOnCubic(c, p);
    const q = quantize(cubicPoint(c, t));
    expect(out.point).toEqual(q);
    expect(anchorPoints(out.shape)).toHaveLength(9);
    expect(allChains(out.shape)).toHaveLength(9);
    const [first, second] = [subCubic(c, 0, t), subCubic(c, t, 1)];
    const a = cubicBetween(out.shape, [250, 150], q)!;
    const b = cubicBetween(out.shape, q, [228, 185.35])!;
    expect(a.every((pt, i) => near(pt, [c[0], first[1], first[2], q][i]!)), JSON.stringify(a)).toBe(true);
    expect(b.every((pt, i) => near(pt, [q, second[1], second[2], c[3]][i]!)), JSON.stringify(b)).toBe(true);
    // As arestas novas ficam sobre a curva de antes.
    const replaced = base.edges.find((o) => near(o.seg.a, [250, 150]) && near(o.seg.b, [228, 185.35]))!;
    const created = out.shape.edges.filter((e) => !base.edges.includes(e));
    expect(created.length).toBeGreaterThanOrEqual(2);
    for (const e of created) for (let k = 0; k <= 10; k++) expect(distanceToSegment(replaced.seg, pointAt(e.seg, k / 10))).toBeLessThanOrEqual(0.2);
    const [fillBefore, fillAfter] = [summarizeShape(base).fills['#ff0000']!, summarizeShape(out.shape).fills['#ff0000']!];
    expect(fillAfter.regions).toBe(fillBefore.regions);
    expect(Math.abs(fillAfter.area - fillBefore.area)).toBeLessThan(5);
    // Os outros sete pedaços ficam com os mesmos objetos.
    expect(base.edges.filter((e) => out.shape.edges.includes(e))).toHaveLength(7);
  });

  it('o ponto novo numa reta continua ponto depois de fundir outra forma (joinCollinear não junta as metades)', () => {
    const out = insertAnchor(rect(), [200, 100], 1)!;
    const merged = mergeShapes(out.shape, rectangleShape({ left: 400, top: 100, right: 450, bottom: 150 }, null, BLACK));
    expect(isAnchor(merged, [200, 100])).toBe(true);
    expect(anchorPoints(cleanupShape(out.shape))).toHaveLength(5);
    // Contraprova: sem trecho próprio duas retas alinhadas se juntam e o ponto some.
    const plain: Shape = { edges: out.shape.edges.map(withoutRun) };
    expect(anchorPoints(cleanupShape(plain))).toHaveLength(4);
  });

  it('insertAnchor: vazio, miolo do preenchimento e q no twip de uma ponta → null; pedaço de várias arestas (trecho da Pen) sai inteiro', () => {
    const s = rect();
    expect(insertAnchor(s, [400, 300], 1)).toBeNull();
    expect(insertAnchor(s, [200, 150], 1)).toBeNull();
    expect(insertAnchor(s, [100.02, 100], 1)).toBeNull();
    expect(insertAnchor({ edges: [] }, [10, 10], 1)).toBeNull();
    const pen = penCurve();
    expect(anchorPoints(pen)).toHaveLength(3);
    const secondRun = pen.edges.find((e) => e.seg.a[0] >= 200 && e.seg.b[0] >= 200)!.run!;
    expect(pen.edges.filter((e) => e.run === secondRun).length).toBeGreaterThan(1);
    const out = insertAnchor(pen, [272, 150], 1)!;
    expect(anchorPoints(out.shape)).toHaveLength(4);
    expect(anchorKind(out.shape, out.point)).toBe('curve');
    // O trecho inteiro saiu; o outro lado da Pen ficou como estava.
    expect(out.shape.edges.filter((e) => e.run === secondRun)).toHaveLength(0);
    for (const e of pen.edges) if (e.run !== secondRun) expect(out.shape.edges).toContain(e);
  });

  it('edge insertAnchor numa borda sem traço: o ponto entra e as arestas novas continuam sem traço', () => {
    const base = rect(true, false);
    const out = insertAnchor(base, [200, 101.5], 1)!;
    expect(out.point).toEqual([200, 100]);
    expect(anchorPoints(out.shape)).toHaveLength(5);
    const halves = out.shape.edges.filter((e) => e.seg.a[1] === 100 && e.seg.b[1] === 100);
    expect(halves).toHaveLength(2);
    expect(halves.every((h) => h.stroke === null)).toBe(true);
  });

  it('edge insertAnchor e collapseHandles levam os dois lados e o traço da aresta (preenchimento à direita do retângulo)', () => {
    const out = insertAnchor(rect(), [300, 150], 1)!;
    const fill = summarizeShape(out.shape).fills['#ff0000']!;
    expect(fill.regions).toBe(1);
    expect(fill.area).toBeCloseTo(20000, 6);
    expect(summarizeShape(out.shape).strokes['#000000']!.edges).toBe(5);
    const pulled = collapseHandles(oval(), [250, 150])!;
    expect(summarizeShape(pulled).fills['#ff0000']!.regions).toBe(1);
    expect(summarizeShape(pulled).strokes['#000000']!.edges).toBe(pulled.edges.length);
  });
});

describe('collapseHandles', () => {
  it('collapseHandles: no ponto (250,150) do oval as alças do ponto vão para ele e as de fora ficam (2 pedaços refeitos, os outros 6 com os mesmos objetos); no caminho da Pen as duas metades viram retas; canto e ponta de reta → null', () => {
    const base = oval();
    const out = collapseHandles(base, [250, 150])!;
    expect(anchorPoints(out)).toHaveLength(8);
    expect(anchorKind(out, [250, 150])).toBe('corner');
    expect(base.edges.filter((e) => out.edges.includes(e))).toHaveLength(6);
    // Do lado do ponto a alça está em cima dele; do outro lado, onde estava.
    for (const far of [[228, 114.65], [228, 185.35]] as Point[]) {
      const [was, now] = [cubicBetween(base, [250, 150], far)!, cubicBetween(out, [250, 150], far)!];
      expect(now[0]).toEqual([250, 150]);
      expect(now[1]).toEqual([250, 150]);
      expect(now[2]).toEqual(was[2]);
      expect(now[3]).toEqual(was[3]);
    }
    // Com o ponto selecionado não há alça própria; só as de fora dos vizinhos.
    const handles = tangentHandles(out, sub([[250, 150]], [[250, 150]]));
    expect(handles.filter((h) => pointKey(h.anchor) === pointKey([250, 150]))).toEqual([]);
    expect(handles).toHaveLength(2);

    const pen = collapseHandles(penCurve(), [200, 100])!;
    expect(pen.edges).toHaveLength(2);
    expect(pen.edges.every((e) => e.seg.line)).toBe(true);
    expect(cubicBetween(pen, [100, 200], [200, 100])).toEqual([[100, 200], [100, 200], [200, 100], [200, 100]]);
    expect(cubicBetween(pen, [200, 100], [300, 200])).toEqual([[200, 100], [200, 100], [300, 200], [300, 200]]);

    expect(collapseHandles(rect(), [100, 100])).toBeNull();
    expect(collapseHandles(lineShape([100, 300], [300, 300], BLACK), [100, 300])).toBeNull();
    expect(collapseHandles(rect(), [150, 150])).toBeNull();
    // Convertido, o mesmo ponto não tem mais o que recolher.
    expect(collapseHandles(out, [250, 150])).toBeNull();
  });

  it('collapseHandles num laço de uma aresta recolhe as duas alças do ponto (o laço de um ponto só vira nada e some, como no Delete)', () => {
    const c = cubicFromSegment(curveSeg([0, 0], [10, 20], [0, 0]));
    const loop: Shape = { edges: [{ seg: curveSeg([0, 0], [10, 20], [0, 0]), left: null, right: null, stroke: BLACK, run: { cubic: c } }] };
    const out = collapseHandles(loop, [0, 0]);
    expect(out).not.toBeNull();
    expect(out!.edges).toHaveLength(0);
  });
});

describe('nunca muda as entradas', () => {
  it('nunca muda as entradas (objetos congelados): insertAnchor, collapseHandles, anchorKind, showPath e isShown', () => {
    const frozen = deepFreeze(oval());
    const frozenRect = deepFreeze(rect());
    const frozenSub = deepFreeze(sub([[100, 100]], [[300, 100]]));
    expect(() => insertAnchor(frozenRect, [200, 100], 1)).not.toThrow();
    expect(() => collapseHandles(frozen, [250, 150])).not.toThrow();
    expect(() => anchorKind(frozen, [250, 150])).not.toThrow();
    expect(() => showPath(frozenRect, frozenSub, [200, 100])).not.toThrow();
    expect(() => isShown(frozenRect, frozenSub, [300, 200])).not.toThrow();
    const out = insertAnchor(frozen, [244, 169], 1)!;
    expect(out.shape).not.toBe(frozen);
    expect(frozen.edges).toHaveLength(8);
  });
});

describe('alça livre das pontas', () => {
  const cubic: Cubic = [[100, 200], [100, 200], [140, 100], [200, 100]];
  const shapeWith = (free?: FreeHandles): Shape => {
    const run: CubicRun = free ? { cubic, free } : { cubic };
    return { edges: cubicToSegments(cubic).map((seg) => ({ seg, left: null, right: null, stroke: BLACK, run })) };
  };

  it('freeHandleAt lê free.start/free.end pela ponta do trecho; mapRuns com g, translateShape e transformShape levam a alça livre', () => {
    const both = shapeWith({ start: [100, 250], end: [260, 100] });
    expect(freeHandleAt(both, [200, 100])).toEqual([260, 100]);
    expect(freeHandleAt(both, [100, 200])).toEqual([100, 250]);
    // O trecho pode ter a ponta a 1 twip do vértice, como o resto da leitura de trechos.
    const off: CubicRun = { cubic: [cubic[0], cubic[1], cubic[2], [200.05, 100]], free: { end: [260, 100] } };
    expect(freeHandleAt({ edges: both.edges.map((e) => ({ ...e, run: off })) }, [200, 100])).toEqual([260, 100]);
    // Só uma das alças guardada: a outra ponta não tem.
    expect(freeHandleAt(shapeWith({ end: [260, 100] }), [100, 200])).toBeNull();
    // Sem alça livre, fora de ponta de caminho e fora da forma: null.
    expect(freeHandleAt(shapeWith(), [200, 100])).toBeNull();
    expect(freeHandleAt(penCurve(), [200, 100])).toBeNull();
    expect(freeHandleAt(both, [400, 400])).toBeNull();
    // Uma reta sem trecho nunca tem alça livre.
    expect(freeHandleAt(lineShape([0, 0], [100, 0], BLACK), [100, 0])).toBeNull();

    // mapRuns: sem `g` a alça livre some; com `g` ela vai pela mesma função; as arestas do trecho continuam compartilhando o trecho novo.
    const plain = mapRuns(both, (c) => c);
    expect(plain.edges.every((e) => e.run && !('free' in e.run))).toBe(true);
    const moved = mapRuns(both, (c) => c, (p) => [p[0] + 5, p[1]]);
    const runs = new Set(moved.edges.map((e) => e.run));
    expect(runs.size).toBe(1);
    expect([...runs][0]!.free).toEqual({ start: [105, 250], end: [265, 100] });
    // Trecho sem alça livre: a chave `free` não aparece (nem como undefined).
    expect('free' in mapRuns(shapeWith(), (c) => c, (p) => p).edges[0]!.run!).toBe(false);

    const shifted = translateShape(both, 10, -20);
    expect(shifted.edges[0]!.run!.free).toEqual({ start: [110, 230], end: [270, 80] });
    expect(shifted.edges[0]!.run!.cubic[3]).toEqual([210, 80]);
    expect(translateShape(shapeWith(), 10, 0).edges[0]!.run).not.toHaveProperty('free');

    const scaled = transformShape(both, scaleAbout([0, 0], 2, 1));
    expect(scaled.edges[0]!.run!.free).toEqual({ start: [200, 250], end: [520, 100] });
    expect(freeHandleAt(scaled, [400, 100])).toEqual([520, 100]);
    // Só uma das pontas: a outra chave não vira undefined.
    expect(transformShape(shapeWith({ end: [260, 100] }), scaleAbout([0, 0], 2, 1)).edges[0]!.run!.free).toEqual({ end: [520, 100] });
    // A forma original não muda.
    expect(both.edges[0]!.run!.free).toEqual({ start: [100, 250], end: [260, 100] });
  });

  it('setEndArrival refaz só o pedaço da ponta com a alça nova; null fora de ponta ou sem mudança', () => {
    const base = penCurve();
    const before = cubicBetween(base, [200, 100], [300, 200])!;
    // A ponta (300,200) do segundo pedaço: a alça de chegada passa para (280,240).
    const next = setEndArrival(base, [300, 200], [280, 240])!;
    expect(next).not.toBeNull();
    const after = cubicBetween(next, [200, 100], [300, 200])!;
    expect(after[0]).toEqual(before[0]);
    expect(after[1]).toEqual(before[1]);
    expect(after[2]).toEqual([280, 240]);
    expect(after[3]).toEqual(before[3]);
    // O outro pedaço fica com os mesmos objetos de aresta.
    const kept = base.edges.filter((e) => e.run && e.run.cubic[0][0] === 100);
    expect(kept.length).toBeGreaterThan(0);
    for (const e of kept) expect(next.edges).toContain(e);
    // O trecho refeito é novo e sem alça livre.
    const redone = next.edges.filter((e) => e.run && e.run.cubic[2][0] === 280);
    expect(redone.length).toBeGreaterThan(0);
    expect(redone.every((e) => !('free' in e.run!))).toBe(true);
    expect(new Set(redone.map((e) => e.run)).size).toBe(1);
    expect(anchorPoints(next)).toHaveLength(3);

    // Uma reta ganha a alça na ponta dela (vira curva); a ponta de canto com a mesma alça (em cima do ponto) não muda nada.
    const line = lineShape([100, 300], [300, 300], BLACK);
    const bent = setEndArrival(line, [300, 300], [250, 260])!;
    expect(cubicBetween(bent, [100, 300], [300, 300])).toEqual([[100, 300], [100, 300], [250, 260], [300, 300]]);
    expect(setEndArrival(line, [300, 300], [300, 300])).toBeNull();
    // Mesma alça de antes (twip): null. Ponto que não é ponta (curva com dois pedaços) ou que não é da forma: null.
    expect(setEndArrival(base, [300, 200], before[2])).toBeNull();
    expect(setEndArrival(base, [200, 100], [210, 90])).toBeNull();
    expect(setEndArrival(base, [400, 400], [410, 400])).toBeNull();
    // Não muta (objetos congelados).
    expect(() => setEndArrival(deepFreeze(penCurve()), [300, 200], [280, 240])).not.toThrow();
  });
});

describe('deleteAnchors e o preenchimento', () => {
  const del = (shape: Shape, ...points: Point[]) => deleteAnchors(shape, { paths: [points[0]!], points })!;

  it('deleteAnchors na junção do lado de um retângulo preenchido: o lado some inteiro, o preenchimento some e as arestas que sobram ficam sem cor; não muta a entrada', () => {
    // Retângulo vermelho cruzado no lado de cima por uma reta vertical: junção de quatro braços em (200,100).
    const crossed = deepFreeze(mergeShapes(rect(), lineShape([200, 50], [200, 150], BLACK)));
    expect(summarizeShape(crossed).fills['#ff0000']!.regions).toBe(1);
    const edit = del(crossed, [200, 100]);
    // Sobram o lado esquerdo, o de baixo e o direito, cada um de canto a canto, sem preenchimento.
    expect(edit.shape.edges).toHaveLength(3);
    expect(edit.shape.edges.every((e) => e.stroke && !e.left && !e.right)).toBe(true);
    expect(summarizeShape(edit.shape).fills).toEqual({});
    expect(allChains(edit.shape)).toHaveLength(3);
    // O que sobra continua mostrado, sem ponto selecionado.
    expect(edit.sub.points).toEqual([]);
    expect(edit.sub.paths).toHaveLength(1);
    // A entrada (congelada) continua como estava.
    expect(summarizeShape(crossed).fills['#ff0000']!.regions).toBe(1);
  });

  it('deleteAnchors: região que continua fechada guarda o preenchimento (canto do retângulo vira triângulo) e traço solto dentro de uma região não a apaga', () => {
    const triangle = del(rect(), [300, 100]);
    expect(summarizeShape(triangle.shape).fills['#ff0000']!.regions).toBe(1);
    expect(triangle.shape.edges.every((e) => e.left || e.right)).toBe(true);
    // Uma reta solta dentro do retângulo tem a mesma cor dos dois lados; apagar outro canto não lhe tira o preenchimento.
    const inner = mergeShapes(rect(), lineShape([120, 150], [200, 190], BLACK));
    expect(inner.edges.some((e) => e.stroke && e.left && e.right)).toBe(true);
    const edit = del(deepFreeze(inner), [300, 100]);
    expect(summarizeShape(edit.shape).fills['#ff0000']!.regions).toBe(1);
    expect(edit.shape.edges.some((e) => e.stroke && e.left && e.right)).toBe(true);
    expect(edit.shape.edges.filter((e) => e.left || e.right).length).toBeGreaterThan(edit.shape.edges.filter((e) => e.left && e.right).length);
  });
});

describe('handlesAt', () => {
  it('handlesAt: as pontas de pedaço que tocam o ponto, o pedaço fechado contando as duas; vazio fora', () => {
    const open = mergeShapes({ edges: [] }, lineShape([100, 100], [200, 100], BLACK));
    const chains = allChains(open);
    expect(handlesAt(chains, [100, 100])).toEqual([{ chain: 0, end: chains[0]!.from[0] === 100 ? 'from' : 'to' }]);
    expect(handlesAt(chains, [150, 100])).toEqual([]);
    // O oval é um pedaço fechado: as duas pontas ficam no mesmo ponto.
    const closed = oval();
    const ends = handlesAt(allChains(closed), allChains(closed)[0]!.from);
    expect(ends.map((e) => e.end).sort()).toEqual(['from', 'to']);
  });
});

describe('alça livre na Subselection', () => {
  const CURVE: Cubic = [[100, 200], [140, 100], [260, 100], [300, 200]];
  const withFree = (free: FreeHandles): Shape => penSegmentShape(CURVE, BLACK, free)!;

  it('freeHandleAt: o pedaço de um trecho cortado não tem alça livre', () => {
    const whole = withFree({ start: [100, 250], end: [300, 250] });
    expect(freeHandleAt(deepFreeze(whole), [300, 200])).toEqual([300, 250]);
    expect(freeHandleAt(whole, [100, 200])).toEqual([100, 250]);
    // Outra forma corta o segmento: o pedaço que chega na ponta já não é o trecho inteiro e a alça some.
    const cut = mergeShapes(whole, lineShape([80, 150], [320, 150], BLACK));
    expect(anchorPoints(cut).length).toBeGreaterThan(anchorPoints(whole).length);
    expect(freeHandleAt(cut, [300, 200])).toBeNull();
    expect(freeHandleAt(cut, [100, 200])).toBeNull();
  });

  it('moveAnchors leva a alça livre do trecho (ponta movida: anda junto; outra ponta: fica; as duas: desloca)', () => {
    const base = deepFreeze(withFree({ start: [100, 250], end: [300, 250] }));
    // Só a ponta (300,200) desce 30: a alça livre dela desce junto e a da outra ponta fica.
    const end = moveAnchors(base, [[300, 200]], [0, 30]);
    expect(freeHandleAt(end, [300, 230])).toEqual([300, 280]);
    expect(freeHandleAt(end, [100, 200])).toEqual([100, 250]);
    // Só a ponta (100,200): o inverso.
    const start = moveAnchors(base, [[100, 200]], [20, -10]);
    expect(freeHandleAt(start, [120, 190])).toEqual([120, 240]);
    expect(freeHandleAt(start, [300, 200])).toEqual([300, 250]);
    // As duas pontas: o trecho e as duas alças se deslocam o mesmo.
    const both = moveAnchors(base, [[100, 200], [300, 200]], [10, 10]);
    expect(freeHandleAt(both, [110, 210])).toEqual([110, 260]);
    expect(freeHandleAt(both, [310, 210])).toEqual([310, 260]);
    // Sem alça livre no trecho, nada aparece; um trecho cortado perde a dele ao mover.
    expect(freeHandleAt(moveAnchors(penSegmentShape(CURVE, BLACK)!, [[300, 200]], [0, 30]), [300, 230])).toBeNull();
    const cut = mergeShapes(withFree({ end: [300, 250] }), lineShape([80, 150], [320, 150], BLACK));
    expect(freeHandleAt(moveAnchors(cut, [[300, 200]], [0, 30]), [300, 230])).toBeNull();
  });
});

describe('aperto da Subselection e a seleção guardada', () => {
  const ELEMENT = { kind: 'group' as const, shape: mergeShapes({ edges: [] }, rectangleShape({ left: 400, top: 100, right: 500, bottom: 200 }, RED, BLACK)), elements: [], drawingObject: true as const };
  const LOCKED = { ...ELEMENT, locked: true as const };
  const loose = rect();
  const frame = { shape: loose, elements: [ELEMENT] };

  it('subselectionTargetAt: elemento por cima do desenho solto, caminho, ponto e nada (miolo do preenchimento é nada; travado não conta)', () => {
    expect(subselectionTargetAt(frame, [450, 150], 2, 1)).toEqual({ kind: 'element', index: 0 });
    // Caminho: sobre uma aresta; ponto: no canto.
    expect(subselectionTargetAt(frame, [100, 175], 2, 1)).toEqual({ kind: 'path' });
    expect(subselectionTargetAt(frame, [100, 100], 2, 1)).toEqual({ kind: 'path' });
    // Miolo do preenchimento e vazio: nada.
    expect(subselectionTargetAt(frame, [150, 150], 2, 1)).toBeNull();
    expect(subselectionTargetAt(frame, [600, 380], 2, 1)).toBeNull();
    // Travado não conta.
    expect(subselectionTargetAt({ shape: loose, elements: [LOCKED] }, [450, 150], 2, 1)).toBeNull();
    // O elemento vence o desenho solto que está embaixo dele.
    const over = { shape: loose, elements: [{ ...ELEMENT, shape: mergeShapes({ edges: [] }, rectangleShape({ left: 90, top: 90, right: 310, bottom: 260 }, RED, BLACK)) }] };
    expect(subselectionTargetAt(over, [100, 175], 2, 1)).toEqual({ kind: 'element', index: 0 });
  });

  it('storedOnSubselectionPress: elemento seleciona, vazio solta, caminho mantém e solta se a guardada tem edição', () => {
    expect(storedOnSubselectionPress({ kind: 'element', index: 0 }, false)).toBe('selectElement');
    expect(storedOnSubselectionPress({ kind: 'element', index: 0 }, true)).toBe('selectElement');
    expect(storedOnSubselectionPress(null, false)).toBe('release');
    expect(storedOnSubselectionPress(null, true)).toBe('release');
    expect(storedOnSubselectionPress({ kind: 'path' }, false)).toBe('keep');
    expect(storedOnSubselectionPress({ kind: 'path' }, true)).toBe('release');
  });
});
