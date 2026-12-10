import { describe, expect, it } from 'vitest';
import { frameContentAt, setFrameContent, type Doc } from './document';
import { buildFrameScene, type FrameSceneStep } from './frameScenario';
import { deleteFrameSelection, frameSelectionOf, groupBounds, moveFrameSelection, moveSelectionTo, placeFrameSelection, selectAllContent } from './group';
import {
  adjustStageSelection,
  advancedStageSelection,
  convertStageSelection,
  expandStageSelection,
  softenStageSelection,
  optimizeStageSelection,
  beginStageGesture,
  stageGestureAt,
  stageTransformView,
  stepStageGesture,
  stageSelectionHasShape,
  commitStageSelection,
  deleteStageSelection,
  lassoMoveStage,
  lassoOnLayers,
  marqueeOnLayers,
  moveStageSelection,
  moveStageSelectionTo,
  repaintStageSelection,
  selectAllOnLayers,
  shiftClickOnLayers,
  stageElementCount,
  stageHitsFloating,
  stageHoldsEdits,
  stageSelectionBox,
  stageSelectionChanged,
  stageSelectionHit,
} from './multiLayer';
import { expandFrameSelection } from './expandSoften';
import { repaintFrameSelection } from './repaint';
import { commitSelection, lift, moveSelection, noParts, partOn, placeStageSelection, selectAll, stageParts } from './selection';
import { rectangleShape, summarizeShape } from './shape';

/** A cena de duas camadas: Layer 1 (embaixo) com R1 solto e o grupo G1; Layer 2 (em cima, atual) com R2 solto e o grupo G2. */
const TWO: FrameSceneStep[] = [
  ['oval', [330, 40, 430, 120], '#0000ff', '#000000'],
  ['selectall'],
  ['group'],
  ['deselect'],
  ['rect', [100, 100, 300, 250], '#ff0000', '#000000'],
  ['layer'],
  ['oval', [40, 280, 140, 360], '#ffcc00', '#000000'],
  ['selectrect', [30, 270, 150, 370]],
  ['group'],
  ['deselect'],
  ['rect', [200, 150, 400, 300], '#00ff00', '#000000'],
];
/** A cena de três camadas: a de cima (índice 0) é a atual. */
const THREE: FrameSceneStep[] = [
  ['rect', [100, 100, 300, 250], '#ff0000', '#000000'],
  ['layer'],
  ['oval', [200, 150, 400, 300], '#00ff00', '#000000'],
  ['layer'],
  ['rect', [300, 50, 450, 200], '#0000ff', '#000000'],
];

const scene = (steps: FrameSceneStep[]) => buildFrameScene(steps).doc;
const MARQUEE = { left: 250, top: 20, right: 459.9, bottom: 279.9 };

/** Congela o objeto e tudo dentro dele (menos Set e Map): as funções não podem mutar a entrada. */
function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value) && !(value instanceof Set) && !(value instanceof Map)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

const pickTwo = (doc: Doc) => marqueeOnLayers(doc, 0, MARQUEE, null);

describe('marqueeOnLayers', () => {
  it('marqueeOnLayers corta a forma solta de cada camada pegável pelo retângulo ampliado, pega os grupos que toca e current é a de cima pega', () => {
    const doc = deepFreeze(scene(TWO));
    const pick = pickTwo(doc);
    const sel = pick.selection!;
    // A de cima (índice 0, R2 + G2 fora) é a principal; a Layer 1 (R1 + G1) é a outra.
    expect(pick.current).toBe(0);
    expect(sel.layer).toBe(0);
    expect(sel.others!.map((o) => o.layer)).toEqual([1]);
    expect(stageElementCount(sel)).toBe(3);
    // R2 e R1 cortados em 249,95 (1 twip antes do retângulo) e 279,95; G1 inteiro e G2 de fora.
    const box = stageSelectionBox(doc, sel)!;
    expect([box.minX, box.minY, box.maxX, box.maxY]).toEqual([249.95, 40, 430, 279.95]);
    expect(sel.groups).toBeUndefined();
    expect(sel.others![0]!.groups).toEqual([0]);
    // A geometria das camadas não mudou (a seleção está levantada).
    expect(frameContentAt(doc, 0, 0)!.shape.edges).toHaveLength(4);
    expect(frameContentAt(doc, 1, 0)!.shape.edges).toHaveLength(4);
    // As arestas do corte não têm traço.
    expect(sel.lifted.floating.edges.some((e) => e.stroke === null)).toBe(true);
  });

  it('marqueeOnLayers com Shift soma o que o retângulo novo pega e a atual é a de cima entre as pegas só por ele', () => {
    const doc = scene(THREE);
    const first = marqueeOnLayers(doc, 0, { left: 410, top: 20, right: 500, bottom: 140 }, null);
    expect(first.current).toBe(0);
    const added = marqueeOnLayers(doc, 0, { left: 20, top: 20, right: 180, bottom: 140 }, first.selection);
    // Só a Layer 1 (índice 2) foi pega pelo retângulo novo: a atual vai para ela.
    expect(added.current).toBe(2);
    expect(stageElementCount(added.selection)).toBe(2);
    expect(stageParts(added.selection).map((p) => p.layer)).toEqual([0, 2]);
    // A parte que já estava continua a mesma.
    expect(partOn(added.selection, 0, 0)!.lifted).toBe(partOn(first.selection, 0, 0)!.lifted);
    // Um retângulo que não pega nada devolve o próprio `add` e não muda a atual.
    const nothing = marqueeOnLayers(doc, 0, { left: 500, top: 300, right: 540, bottom: 390 }, added.selection);
    expect(nothing).toEqual({ selection: added.selection, current: null });
    expect(marqueeOnLayers(doc, 0, { left: 500, top: 300, right: 540, bottom: 390 }, null)).toEqual({ selection: null, current: null });
  });

  it('current: retângulo, Lasso e Ctrl+A → a de cima pega pelo gesto; nada → null', () => {
    const doc = scene(THREE);
    // Nas três (retângulo grande): a de cima (índice 0).
    expect(marqueeOnLayers(doc, 0, { left: 5, top: 5, right: 545, bottom: 395 }, null).current).toBe(0);
    // Só nas duas de baixo: a Layer 2 (índice 1).
    expect(marqueeOnLayers(doc, 0, { left: 20, top: 210, right: 290, bottom: 390 }, null).current).toBe(1);
    // Só na de baixo.
    expect(marqueeOnLayers(doc, 0, { left: 20, top: 20, right: 180, bottom: 140 }, null).current).toBe(2);
    expect(selectAllOnLayers(doc, 0).current).toBe(0);
    expect(stageElementCount(selectAllOnLayers(doc, 0).selection)).toBe(3);
    const lasso = lassoOnLayers(doc, 0, [[240, 210], [320, 210], [320, 290], [240, 290], [240, 210]], 1, null);
    expect(lasso.current).toBe(1);
    expect(stageParts(lasso.selection).map((p) => p.layer)).toEqual([1, 2]);
    // Nada pego: o laço de uma área vazia.
    expect(lassoOnLayers(doc, 0, [[500, 300], [540, 300], [540, 390], [500, 390], [500, 300]], 1, null)).toEqual({ selection: null, current: null });
  });
});

describe('camadas fora', () => {
  it('marqueeOnLayers, lassoOnLayers e selectAllOnLayers pulam camada travada, escondida, vazia, sem quadro e pasta', () => {
    const base = scene(THREE);
    const locked = scene([...THREE, ['lock', 0]]);
    const hidden = scene([...THREE, ['hide', 0]]);
    const big = { left: 5, top: 5, right: 545, bottom: 395 };
    const ring = [[5, 5], [545, 5], [545, 395], [5, 395], [5, 5]] as [number, number][];
    for (const doc of [locked, hidden]) {
      expect(stageParts(marqueeOnLayers(doc, 0, big, null).selection).map((p) => p.layer)).toEqual([1, 2]);
      expect(stageParts(lassoOnLayers(doc, 0, ring, 1, null).selection).map((p) => p.layer)).toEqual([1, 2]);
      const all = selectAllOnLayers(doc, 0);
      expect(stageParts(all.selection).map((p) => p.layer)).toEqual([1, 2]);
      // A atual (0) está fora: a de cima pega é a Layer 2 (índice 1).
      expect(all.current).toBe(1);
    }
    expect(stageParts(selectAllOnLayers(base, 0).selection)).toHaveLength(3);
    // Camada vazia (keyframe sem nada): fica de fora sem efeito.
    const empty = scene([...TWO, ['layer']]);
    const all = selectAllOnLayers(empty, 0);
    expect(stageParts(all.selection).map((p) => p.layer)).toEqual([1, 2]);
    expect(all.current).toBe(1);
    // Sem quadro no cursor: a Layer 2 só tem o quadro 1.
    const noframe = buildFrameScene([['rect', [100, 100, 300, 250], '#ff0000', '#000000'], ['insertFrames', 4, 1], ['layer'], ['rect', [200, 150, 400, 300], '#00ff00', '#000000'], ['removeFrames', 2, 5], ['frame', 3]]);
    expect(stageParts(selectAllOnLayers(noframe.doc, noframe.frame).selection).map((p) => p.layer)).toEqual([1]);
    expect(stageParts(marqueeOnLayers(noframe.doc, noframe.frame, big, null).selection).map((p) => p.layer)).toEqual([1]);
    // Pasta: não tem keyframe, nunca entra.
    const folder = scene([...TWO, ['folder', 1]]);
    expect(stageParts(selectAllOnLayers(folder, 0).selection).map((p) => p.layer)).not.toContain(0);
  });
});

describe('shiftClickOnLayers', () => {
  it('Shift+clique soma o objeto de outra camada, alterna o que já está e a atual vai para a camada dele', () => {
    const doc = scene(THREE);
    const first = marqueeOnLayers(doc, 0, { left: 410, top: 20, right: 500, bottom: 140 }, null).selection!;
    // O oval da Layer 2 (índice 1) em (300, 280), fora da seleção: soma.
    const added = shiftClickOnLayers(doc, first, [300, 280], 3, 1)!;
    expect(added.current).toBe(1);
    expect(stageParts(added.selection).map((p) => p.layer)).toEqual([0, 1]);
    expect(added.doc).toBe(doc);
    // Clicar de novo no mesmo oval o tira; a Layer 1 sai da seleção e a atual continua sendo a camada do clique.
    const removed = shiftClickOnLayers(doc, added.selection!, [300, 280], 3, 1)!;
    expect(removed.current).toBe(1);
    expect(stageParts(removed.selection).map((p) => p.layer)).toEqual([0]);
    // Nada sob o ponto: null.
    expect(shiftClickOnLayers(doc, first, [540, 390], 3, 1)).toBeNull();
  });
});

describe('mover, apagar, repintar e soltar', () => {
  it('moveStageSelection, deleteStageSelection, repaintStageSelection e commitStageSelection agem em cada parte na própria camada; uma camada só dá o mesmo que as funções de hoje', () => {
    const doc = deepFreeze(scene(TWO));
    const sel = deepFreeze(pickTwo(doc).selection!);

    // Mover: cada parte anda e funde na própria camada; os grupos só mudam de lugar; a atual vira a de maior índice.
    const moved = moveStageSelection(doc, sel, 10, 0);
    expect(moved.current).toBe(1);
    expect(moved.selection!.layer).toBe(1);
    expect(stageSelectionChanged(moved.selection!)).toBe(true);
    expect(stageHoldsEdits(moved.selection!)).toBe(true);
    const box = stageSelectionBox(moved.doc, moved.selection!)!;
    expect([box.minX, box.maxX]).toEqual([259.95, 440]);
    const g1 = groupBounds(frameContentAt(moved.doc, 1, 0)!.elements[0]!)!;
    expect([g1.minX, g1.maxX]).toEqual([340, 440]);
    // A seleção parada ainda não mudou o desenho; solta, cada camada ganha a sua fusão.
    const settled = commitStageSelection(moved.doc, moved.selection);
    for (const layer of [0, 1]) {
      const part = partOn(moved.selection, layer, 0)!;
      expect(summarizeShape(frameContentAt(settled, layer, 0)!.shape)).toEqual(summarizeShape(commitSelection(part.lifted)));
    }
    expect(frameContentAt(settled, 0, 0)!.shape).not.toEqual(frameContentAt(doc, 0, 0)!.shape);
    // As camadas que não estavam na seleção não mudam (o objeto é o mesmo).
    expect(frameContentAt(moved.doc, 0, 0)!.elements).toBe(frameContentAt(doc, 0, 0)!.elements);

    // X/Y: a caixa vai para a posição dada, com a mesma regra do mover.
    const to = moveStageSelectionTo(doc, sel, 259.95, undefined)!;
    expect(stageSelectionBox(to.doc, to.selection!)!.minX).toBe(259.95);
    expect(moveStageSelectionTo(doc, sel, 249.95, 40)).toBeNull();

    // Delete: apaga o pego de cada camada e o grupo; a atual não muda.
    const deleted = deleteStageSelection(doc, sel);
    expect(frameContentAt(deleted, 1, 0)!.elements).toHaveLength(0);
    expect(frameContentAt(deleted, 0, 0)!.elements).toHaveLength(1);
    expect(frameContentAt(deleted, 0, 0)!.shape).toBe(sel.lifted.rest);
    expect(frameContentAt(deleted, 1, 0)!.shape).toBe(sel.others![0]!.lifted.rest);

    // Repintar: só o pego de cada camada muda; a seleção continua com as mesmas partes e a principal não muda.
    const painted = repaintStageSelection(doc, sel, { kind: 'fillColor', color: '#0000ff' })!;
    expect(painted.current).toBeNull();
    expect(painted.selection!.layer).toBe(sel.layer);
    expect(painted.doc).toBe(doc);
    expect(stageParts(painted.selection).every((p) => p.selection.lifted.repainted)).toBe(true);
    // O mesmo valor de novo (a cor das duas já é a do pedido): nada mudou.
    expect(repaintStageSelection(doc, painted.selection!, { kind: 'fillColor', color: '#0000ff' })).toBeNull();
    // "Sem cor" solta tudo e deixa nada selecionado.
    const cleared = repaintStageSelection(doc, sel, { kind: 'noFill' })!;
    expect(cleared.selection).toBeNull();
    expect(frameContentAt(cleared.doc, 0, 0)!.shape).not.toEqual(frameContentAt(doc, 0, 0)!.shape);

    // Uma camada só: o mesmo que as funções de hoje.
    const one = marqueeOnLayers(scene(THREE), 0, { left: 410, top: 20, right: 500, bottom: 140 }, null).selection!;
    const oneDoc = scene(THREE);
    expect('others' in one).toBe(false);
    const content = frameContentAt(oneDoc, 0, 0)!;
    const today = moveFrameSelection(content, frameSelectionOf(one), 5, 5);
    const ours = moveStageSelection(oneDoc, one, 5, 5);
    expect(ours.current).toBe(0);
    expect(ours.selection).toEqual(placeFrameSelection(one, today.selection!));
    expect(frameContentAt(ours.doc, 0, 0)!.shape).toBe(today.content.shape);
    expect(commitStageSelection(oneDoc, one)).toEqual(commitStageSelection(oneDoc, one));
    const deleteToday = deleteFrameSelection(content, frameSelectionOf(one));
    expect(frameContentAt(deleteStageSelection(oneDoc, one), 0, 0)).toEqual(deleteToday);
    const repaintToday = repaintFrameSelection(content, frameSelectionOf(one), { kind: 'strokeColor', color: '#ff00ff' })!;
    expect(repaintStageSelection(oneDoc, one, { kind: 'strokeColor', color: '#ff00ff' })!.selection).toEqual(placeFrameSelection(one, repaintToday.selection!));
    const posToday = moveSelectionTo(content, frameSelectionOf(one), 100, 80)!;
    expect(frameContentAt(moveStageSelectionTo(oneDoc, one, 100, 80)!.doc, 0, 0)!.shape).toBe(posToday.content.shape);
  });

  it('Delete e apagar com a seleção de grupos desfaz a seleção inteira e seleciona de novo com Ctrl+A', () => {
    const doc = scene(TWO);
    const sel = selectAllOnLayers(doc, 0).selection!;
    expect(stageElementCount(sel)).toBe(4);
    const deleted = deleteStageSelection(doc, sel);
    for (const layer of [0, 1]) {
      expect(frameContentAt(deleted, layer, 0)!.shape.edges).toHaveLength(0);
      expect(frameContentAt(deleted, layer, 0)!.elements).toHaveLength(0);
    }
    expect(selectAllOnLayers(deleted, 0)).toEqual({ selection: null, current: null });
  });

  it('o toque e a caixa: stageSelectionHit e stageHitsFloating acham a parte de qualquer camada', () => {
    const doc = scene(TWO);
    const sel = pickTwo(doc).selection!;
    // (275,130) só tem o pedaço de R1 (Layer 1); (350,200) só o de R2 (Layer 2); (380,80) é o grupo G1.
    expect(stageSelectionHit(doc, sel, [275, 130], 3)).toBe(true);
    expect(stageSelectionHit(doc, sel, [350, 200], 3)).toBe(true);
    expect(stageSelectionHit(doc, sel, [380, 80], 3)).toBe(true);
    expect(stageSelectionHit(doc, sel, [60, 320], 3)).toBe(false);
    expect(stageHitsFloating(sel, [275, 130], 3)).toBe(true);
    expect(stageHitsFloating(sel, [380, 80], 3)).toBe(false);
  });

  it('lassoMoveStage anda as partes soltas das duas camadas, tira os grupos e a atual é a de maior índice', () => {
    const doc = deepFreeze(scene(TWO));
    const lasso = lassoOnLayers(doc, 0, [[240, 90], [320, 90], [320, 270], [240, 270], [240, 90]], 1, null);
    const moved = lassoMoveStage(deepFreeze(lasso.selection!), 10, 0);
    expect(moved.current).toBe(1);
    expect(stageParts(moved.selection).every((p) => p.selection.lifted.dx === 10 && p.selection.groups.length === 0)).toBe(true);
    // Seleção só de grupos: nada sobra.
    const groupsOnly = marqueeOnLayers(doc, 0, { left: 320, top: 30, right: 440, bottom: 130 }, null).selection!;
    expect(lassoMoveStage(groupsOnly, 10, 0)).toEqual({ selection: null, current: null });
  });
});

describe('contagem', () => {
  it('stageElementCount conta 1 por camada com parte solta e 1 por grupo; null é 0', () => {
    expect(stageElementCount(null)).toBe(0);
    const doc = scene(TWO);
    const one = selectAllContent(frameContentAt(doc, 0, 0)!)!;
    expect(stageElementCount(placeFrameSelection({ layer: 0, frame: 0 }, one))).toBe(2);
    expect(stageElementCount(selectAllOnLayers(doc, 0).selection)).toBe(4);
  });

  it('o conteúdo guardado no documento não muda enquanto a seleção está de pé', () => {
    const doc = scene(TWO);
    const before = frameContentAt(doc, 1, 0)!;
    const sel = pickTwo(doc).selection!;
    expect(setFrameContent(doc, 1, 0, before)).toBeDefined();
    expect(frameContentAt(doc, 1, 0)).toEqual(before);
    expect(commitStageSelection(doc, sel)).not.toBe(doc);
  });
});

describe('elemento travado', () => {
  it('marqueeOnLayers, selectAllOnLayers e shiftClickOnLayers deixam o travado de fora; o Shift+clique num travado alterna o que está embaixo', () => {
    const base = scene(TWO);
    const lockAll = (doc: Doc): Doc =>
      doc.timelines[0]!.layers.reduce((d, _l, i) => {
        const c = frameContentAt(d, i, 0)!;
        return setFrameContent(d, i, 0, { shape: c.shape, elements: c.elements.map((e) => ({ ...e, locked: true as const })) });
      }, doc);
    const doc = deepFreeze(lockAll(base));
    const big = { left: 5, top: 5, right: 545, bottom: 395 };
    const marquee = marqueeOnLayers(doc, 0, big, null).selection!;
    expect(stageParts(marquee).every((p) => p.selection.groups.length === 0)).toBe(true);
    const all = selectAllOnLayers(doc, 0).selection!;
    expect(stageParts(all).every((p) => p.selection.groups.length === 0)).toBe(true);
    expect(stageElementCount(all)).toBe(2);
    // O grupo do oval azul da Layer 1 só existe travado: o Shift+clique nele não pega nada (null).
    expect(shiftClickOnLayers(doc, all, [380, 80], 3, 1)).toBeNull();
    // Um travado por cima do desenho solto da Layer 2: o Shift+clique age no desenho embaixo, não no travado.
    const content = frameContentAt(doc, 0, 0)!;
    const cover = { kind: 'group' as const, shape: rectangleShape({ left: 210, top: 160, right: 390, bottom: 290 }, { color: '#000000' }, null), elements: [], locked: true as const };
    const covered = setFrameContent(doc, 0, 0, { shape: content.shape, elements: [...content.elements, cover] });
    const picked = shiftClickOnLayers(covered, all, [300, 220], 3, 1)!;
    expect(picked.current).toBe(0);
    expect(stageParts(picked.selection).every((p) => !p.selection.groups.includes(content.elements.length))).toBe(true);
  });
});

describe('Smooth e Straighten em várias camadas', () => {
  const ovals: FrameSceneStep[] = [
    ['oval', [190, 165, 270, 225], '#ff0000', '#000000'],
    ['layer'],
    ['oval', [100, 100, 300, 250], '#ff0000', '#000000'],
  ];

  it('stageSelectionHasShape: nada e só grupos false; parte solta em qualquer camada ou Drawing Object true; null false', () => {
    const doc = scene(TWO);
    expect(stageSelectionHasShape(doc, null)).toBe(false);
    const all = selectAllOnLayers(doc, 0).selection!;
    expect(stageSelectionHasShape(doc, all)).toBe(true);
    // Só os grupos: cada camada com a parte `groupsOnly`.
    const groupsOnlySel = placeStageSelection(
      0,
      stageParts(all).map((p) => ({ layer: p.layer, selection: { lifted: lift(frameContentAt(doc, p.layer, 0)!.shape, noParts()), groups: p.selection.groups } })),
      all.layer,
    );
    expect(stageSelectionHasShape(doc, groupsOnlySel)).toBe(false);
    // Uma camada com parte solta basta.
    const one = placeStageSelection(0, [{ layer: 1, selection: { lifted: selectAll(frameContentAt(doc, 1, 0)!.shape), groups: [] } }], 0);
    expect(stageSelectionHasShape(doc, one)).toBe(true);
  });

  it('adjustStageSelection: duas camadas num passo só, cada parte na própria camada, a principal continua a de sel.layer e current null; null quando nenhuma parte tem forma', () => {
    const doc = scene(ovals);
    const sel = selectAllOnLayers(doc, 0).selection!;
    const edit = adjustStageSelection(doc, sel, 'smooth', 1)!;
    expect(edit).not.toBeNull();
    expect(edit.current).toBeNull();
    expect(stageParts(edit.selection).map((p) => p.layer).sort()).toEqual([0, 1]);
    expect(edit.selection!.layer).toBe(sel.layer);
    // Os dois ovais mudaram só nos pontos diagonais (8 arestas continuam).
    for (const layer of [0, 1]) {
      const [before, after] = [frameContentAt(doc, layer, 0)!.shape, frameContentAt(edit.doc, layer, 0)!.shape];
      expect(after.edges).toHaveLength(8);
      expect(after).not.toEqual(before);
    }
    // Uma camada só: o mesmo que adjustFrameSelection + placeFrameSelection.
    const single = placeStageSelection(0, [{ layer: 0, selection: { lifted: selectAll(frameContentAt(doc, 0, 0)!.shape), groups: [] } }], 0);
    const solo = adjustStageSelection(doc, single!, 'smooth', 1)!;
    expect(frameContentAt(solo.doc, 1, 0)!.shape).toBe(frameContentAt(doc, 1, 0)!.shape);
    expect(frameContentAt(solo.doc, 0, 0)!.shape).toEqual(frameContentAt(edit.doc, 0, 0)!.shape);
    // Sem forma solta nem Drawing Object: null (sem passo).
    const groupsOnlySel = placeStageSelection(0, [{ layer: 0, selection: { lifted: lift(frameContentAt(doc, 0, 0)!.shape, noParts()), groups: [] } }], 0);
    expect(adjustStageSelection(doc, groupsOnlySel!, 'smooth', 1)).toBeNull();
  });

  it('Invariantes: adjustStageSelection não muda o recebido (congelado)', () => {
    const doc = deepFreeze(scene(ovals));
    const sel = deepFreeze(selectAllOnLayers(doc, 0).selection!);
    expect(() => adjustStageSelection(doc, sel, 'straighten', 1)).not.toThrow();
  });
});

describe('Advanced Smooth e Advanced Straighten em várias camadas', () => {
  const ovals: FrameSceneStep[] = [
    ['oval', [190, 165, 270, 225], '#ff0000', '#000000'],
    ['layer'],
    ['oval', [100, 100, 300, 250], '#ff0000', '#000000'],
  ];
  const straighten = { kind: 'straighten', strength: 100 } as const;

  it('advancedStageSelection: duas camadas numa passada, cada parte na própria camada, a principal continua a de sel.layer, current null; null quando nenhuma parte tem forma', () => {
    const doc = scene(ovals);
    const sel = selectAllOnLayers(doc, 0).selection!;
    const edit = advancedStageSelection(doc, sel, straighten)!;
    expect(edit.current).toBeNull();
    expect(stageParts(edit.selection).map((p) => p.layer).sort()).toEqual([0, 1]);
    expect(edit.selection!.layer).toBe(sel.layer);
    // os dois ovais viram octógono (8 retas)
    for (const layer of [0, 1]) expect(frameContentAt(edit.doc, layer, 0)!.shape.edges.every((e) => e.seg.line)).toBe(true);
    // uma camada só: a outra fica o mesmo objeto
    const single = placeStageSelection(0, [{ layer: 0, selection: { lifted: selectAll(frameContentAt(doc, 0, 0)!.shape), groups: [] } }], 0);
    const solo = advancedStageSelection(doc, single!, straighten)!;
    expect(frameContentAt(solo.doc, 1, 0)!.shape).toBe(frameContentAt(doc, 1, 0)!.shape);
    expect(frameContentAt(solo.doc, 0, 0)!.shape).toEqual(frameContentAt(edit.doc, 0, 0)!.shape);
    const groupsOnlySel = placeStageSelection(0, [{ layer: 0, selection: { lifted: lift(frameContentAt(doc, 0, 0)!.shape, noParts()), groups: [] } }], 0);
    expect(advancedStageSelection(doc, groupsOnlySel!, straighten)).toBeNull();
  });

  it('Invariantes: advancedStageSelection não muda o recebido (congelado)', () => {
    const doc = deepFreeze(scene(ovals));
    const sel = deepFreeze(selectAllOnLayers(doc, 0).selection!);
    expect(() => advancedStageSelection(doc, sel, straighten)).not.toThrow();
    expect(() => advancedStageSelection(doc, sel, { kind: 'smooth', below: 90, above: null, strength: 100 })).not.toThrow();
  });
});

describe('Optimize e Convert Lines to Fills em várias camadas', () => {
  const ovals: FrameSceneStep[] = [
    ['oval', [190, 165, 270, 225], '#ff0000', '#000000'],
    ['layer'],
    ['oval', [100, 100, 300, 250], '#ff0000', '#000000'],
  ];

  it('convertStageSelection: null sem traço selecionado (também com a seleção movida); optimizeStageSelection sempre dá a edição com forma; os dois não mudam o recebido', () => {
    const doc = deepFreeze(scene(ovals));
    const shapeOf = (layer: number) => frameContentAt(doc, layer, 0)!.shape;
    // só o preenchimento selecionado nas duas camadas: nada a converter
    const fillOnly = (layer: number) => ({ layer, selection: { lifted: lift(shapeOf(layer), { fills: selectAll(shapeOf(layer)).parts.fills, strokes: new Set<number>() }), groups: [] } });
    const onlyFills = placeStageSelection(0, [fillOnly(0), fillOnly(1)], 0)!;
    expect(convertStageSelection(doc, onlyFills)).toBeNull();
    // a seleção movida sem traço selecionado também não converte (continua levantada)
    const moved = placeStageSelection(0, [{ layer: 0, selection: { lifted: moveSelection(fillOnly(0).selection.lifted, 10, 0), groups: [] } }], 0)!;
    expect(convertStageSelection(doc, moved)).toBeNull();
    // tudo selecionado: converte; o Optimize devolve a edição (também com força 0) e os totais
    const all = selectAllOnLayers(doc, 0).selection!;
    expect(convertStageSelection(doc, all)).not.toBeNull();
    const zero = optimizeStageSelection(doc, all, 0)!;
    expect(zero.totals).toEqual({ original: 16, optimized: 0 });
    expect(optimizeStageSelection(doc, onlyFills, 50)).not.toBeNull();
    // só grupos selecionados: null nos dois
    const groupsOnlySel = placeStageSelection(0, [{ layer: 0, selection: { lifted: lift(shapeOf(0), noParts()), groups: [] } }], 0)!;
    expect(optimizeStageSelection(doc, groupsOnlySel, 50)).toBeNull();
    expect(convertStageSelection(doc, groupsOnlySel)).toBeNull();
  });

  it('optimizeStageSelection e convertStageSelection: duas camadas numa passada, a principal continua a de sel.layer, current null, uma mensagem com a soma', () => {
    const doc = scene(ovals);
    const sel = selectAllOnLayers(doc, 0).selection!;
    const o = optimizeStageSelection(doc, sel, 50)!;
    expect(o.edit.current).toBeNull();
    expect(stageParts(o.edit.selection).map((p) => p.layer).sort()).toEqual([0, 1]);
    expect(o.edit.selection!.layer).toBe(sel.layer);
    expect(o.totals.original).toBe(frameContentAt(doc, 0, 0)!.shape.edges.length + frameContentAt(doc, 1, 0)!.shape.edges.length);
    const c = convertStageSelection(doc, sel)!;
    expect(c.current).toBeNull();
    expect(stageParts(c.selection).map((p) => p.layer).sort()).toEqual([0, 1]);
    expect(c.selection!.layer).toBe(sel.layer);
    for (const layer of [0, 1]) expect(frameContentAt(c.doc, layer, 0)!.shape.edges.some((e) => e.stroke)).toBe(false);
    // uma camada só: a outra fica o mesmo objeto
    const single = placeStageSelection(0, [{ layer: 0, selection: { lifted: selectAll(frameContentAt(doc, 0, 0)!.shape), groups: [] } }], 0)!;
    const solo = convertStageSelection(doc, single)!;
    expect(frameContentAt(solo.doc, 1, 0)!.shape).toBe(frameContentAt(doc, 1, 0)!.shape);
    expect(frameContentAt(solo.doc, 0, 0)!.shape).toEqual(frameContentAt(c.doc, 0, 0)!.shape);
  });
});

// ---- Edit Multiple Frames ----
import { frameContentAt as contentAt0062 } from './document';
import { buildFrameScene as scene0062 } from './frameScenario';
import { stageParts as parts0062, isMultiFrame as isMulti0062 } from './selection';
import { shapeBounds as bounds0062 } from './shape';

describe('keys', () => {
  // Layer 1 (única): cinco keyframes de um quadrado verde, vermelho... em x = 10, 100, 190, 280, 370; Layer 2 vazia em cima.
  const DOC = scene0062([
    ['rect', [10, 100, 60, 150], '#ff0000', null],
    ['keyframe', 2], ['rect', [100, 100, 150, 150], '#00ff00', null],
    ['keyframe', 3], ['rect', [190, 100, 240, 150], '#0000ff', null],
    ['frame', 2],
  ]).doc;
  const keys = [{ layer: 0, frame: 1 }, { layer: 0, frame: 0 }, { layer: 0, frame: 2 }];
  const RECT = { left: 0, top: 90, right: 260, bottom: 160 };

  it('com keys: retângulo, Lasso, Ctrl+A e Shift+clique pegam em vários keyframes da mesma camada, current = a de cima, o keyframe que começa antes do intervalo também', () => {
    const marquee = marqueeOnLayers(DOC, 1, RECT, null, keys);
    expect(parts0062(marquee.selection).map((p) => p.frame ?? 'atual')).toEqual([0, 'atual', 2]);
    expect(marquee.current).toBe(0);
    expect(isMulti0062(marquee.selection)).toBe(true);
    const all = selectAllOnLayers(DOC, 1, keys);
    expect(parts0062(all.selection)).toHaveLength(3);
    // Sem `keys` é o de hoje: só o keyframe do quadro atual.
    expect(parts0062(marqueeOnLayers(DOC, 1, RECT, null).selection)).toHaveLength(1);
    expect(parts0062(selectAllOnLayers(DOC, 1).selection).every((p) => p.frame === undefined)).toBe(true);
    // Lasso: um laço em volta do primeiro e do último quadrado.
    const lasso = lassoOnLayers(DOC, 1, [[0, 90], [260, 90], [260, 160], [0, 160]], 1, null, keys);
    expect(parts0062(lasso.selection)).toHaveLength(3);
    // Shift+clique sobre o quadrado de outro keyframe soma a parte dele; o segundo clique a tira.
    const first = marqueeOnLayers(DOC, 1, { left: 95, top: 95, right: 155, bottom: 155 }, null, keys);
    expect(parts0062(first.selection)).toHaveLength(1);
    const added = shiftClickOnLayers(DOC, first.selection!, [215, 125], 3, 1, keys)!;
    expect(parts0062(added.selection)).toHaveLength(2);
    expect(parts0062(added.selection).map((p) => p.frame ?? 'atual')).toEqual(['atual', 2]);
    expect(added.current).toBe(0);
    const removed = shiftClickOnLayers(DOC, added.selection!, [215, 125], 3, 1, keys)!;
    expect(parts0062(removed.selection)).toHaveLength(1);
  });

  it('move, delete e repaint com partes em outros keyframes: cada parte funde só no seu keyframe, o keyframe vazio continua keyframe, current depois de mover = a de baixo', () => {
    const sel = selectAllOnLayers(DOC, 1, keys).selection!;
    const moved = moveStageSelection(DOC, sel, 20, 0);
    const out = commitStageSelection(moved.doc, moved.selection);
    for (const f of [0, 1, 2]) expect(bounds0062(contentAt0062(out, 0, f)!.shape)!.minX).toBe(bounds0062(contentAt0062(DOC, 0, f)!.shape)!.minX + 20);
    expect(moved.current).toBe(0);
    // Delete: cada keyframe perde o seu pedaço e continua keyframe.
    const deleted = deleteStageSelection(DOC, sel);
    for (const f of [0, 1, 2]) expect(contentAt0062(deleted, 0, f)!.shape.edges).toHaveLength(0);
    expect(deleted.timelines[0]!.layers[0]!.keyframes).toHaveLength(DOC.timelines[0]!.layers[0]!.keyframes.length);
    // Fill Color: cada keyframe repinta o seu pedaço.
    const painted = repaintStageSelection(DOC, sel, { kind: 'fillColor', color: '#123456' })!;
    const repainted = commitStageSelection(painted.doc, painted.selection);
    // Sem traço, cada aresta tem um lado só preenchido (o outro é null): a cor está no lado que existe.
    const before = ['#ff0000', '#00ff00', '#0000ff'];
    for (const f of [0, 1, 2]) {
      // a cena tem mesmo a cor de antes (senão o "não existe mais" abaixo seria vazio)
      expect(contentAt0062(DOC, 0, f)!.shape.edges.some((e) => (e.left ?? e.right)!.color === before[f])).toBe(true);
      const edges = contentAt0062(repainted, 0, f)!.shape.edges;
      expect(edges.length).toBeGreaterThan(0);
      expect(edges.every((e) => (e.left ?? e.right)!.color === '#123456')).toBe(true);
      expect(edges.some((e) => (e.left ?? e.right)!.color === before[f])).toBe(false);
    }
  });
});

describe('Free Transform com a seleção em várias camadas', () => {
  const STEPS: FrameSceneStep[] = [
    ['rect', [50, 50, 250, 150], '#ff0000', '#000000'],
    ['layer'],
    ['rect', [150, 120, 300, 220], '#0000ff', '#000000'],
    ['deselect'],
  ];
  const scene = () => {
    const s = buildFrameScene(STEPS);
    const sel = marqueeOnLayers(s.doc, s.frame, { left: 30, top: 30, right: 320, bottom: 240 }, null).selection!;
    return { doc: s.doc, sel };
  };
  const mods = { shift: false, alt: false };

  it('stageTransformView: caixa única sem traço de todas as partes e ponto no centro; null com uma camada só', () => {
    const { doc, sel } = scene();
    const view = stageTransformView(doc, sel)!;
    expect(view.box).toEqual([[50, 50], [300, 50], [300, 220], [50, 220]]);
    expect(view.pivot).toEqual([175, 135]);
    // Uma camada só: a Free Transform usa a vista ou.
    const one = marqueeOnLayers(buildFrameScene([STEPS[0]!, ['deselect']]).doc, 0, { left: 30, top: 30, right: 280, bottom: 180 }, null).selection!;
    expect(stageTransformView(doc, one)).toBeNull();
  });

  it('beginStageGesture: zonas por modo; Ctrl no modo livre faz o Distort; fora do canto não há zona nos modos', () => {
    const { doc, sel } = scene();
    expect(beginStageGesture(doc, sel, [300, 50], 1, 'scale', mods)!.zone).toEqual({ kind: 'scale', handle: 'tr', proportional: true });
    expect(beginStageGesture(doc, sel, [300, 50], 1, null, mods)!.zone).toEqual({ kind: 'scale', handle: 'tr' });
    expect(beginStageGesture(doc, sel, [300, 50], 1, null, { ...mods, ctrl: true })!.zone).toEqual({ kind: 'distort', handle: 'tr' });
    expect(beginStageGesture(doc, sel, [308, 42], 1, 'rotateSkew', mods)).toBeNull();
    expect(beginStageGesture(doc, sel, [308, 42], 1, null, mods)!.zone.kind).toBe('rotate');
  });

  it('stageGestureAt: Distort e Scale levam as duas camadas pela mesma conta, a caixa vira o quadrilátero, a camada atual não muda, não muta', () => {
    const { doc, sel } = scene();
    Object.freeze(doc);
    let g = beginStageGesture(doc, sel, [300, 50], 1, 'distort', mods)!;
    // Sem movimento aceito a seleção é a mesma.
    expect(stageGestureAt(g, [340, 20], mods).selection).toBe(sel);
    g = stepStageGesture(g, [340, 20], mods);
    const edit = stageGestureAt(g, [340, 20], mods);
    expect(edit.selection!.box![1]).toEqual([340, 20]);
    expect(edit.current).toBeNull();
    for (const part of stageParts(edit.selection)) expect(part.selection.lifted.transform?.distorted).toBe(true);
    const done = commitStageSelection(edit.doc, edit.selection);
    expect(done).not.toBe(doc);

    // Scale: o canto vai pelo menor fator (250 x 170: 1,12 e 1,1176).
    const scale = stageGestureAt(stepStageGesture(beginStageGesture(doc, sel, [300, 50], 1, 'scale', mods)!, [330, 30], mods), [330, 30], mods);
    const factor = Math.min(280 / 250, 190 / 170);
    expect(Math.abs(scale.selection!.box![1][0] - (50 + 250 * factor))).toBeLessThan(1e-9);
    // Mover mantém a caixa transformada (translada no twip); o ponto arrastado grava sel.pivot.
    const moved = stageGestureAt(beginStageGesture(doc, scale.selection!, [150, 150], 1, 'scale', mods)!, [160, 155], mods);
    expect(moved.selection!.box![0]).toEqual([scale.selection!.box![0][0] + 10, scale.selection!.box![0][1] + 5]);
    const pivot = stageGestureAt(beginStageGesture(doc, sel, [175, 135], 1, 'scale', mods)!, [200, 150], mods);
    expect(pivot.selection!.pivot).toEqual([200, 150]);
  });
});

describe('Contact-sensitive Selection and Lasso tools (Preferences > General)', () => {
  const off = { contactSensitive: false } as const;
  const SEEK = { left: 250, top: 90, right: 380, bottom: 200 };

  it('marqueeOnLayers sem contactSensitive: só grupos inteiros dentro, com e sem add; a forma solta é cortada igual', () => {
    const doc = deepFreeze(scene(TWO));
    // Sem opção, ou ligada: como hoje (o retângulo pega o grupo G1 que ele só toca).
    const touching = marqueeOnLayers(doc, 0, SEEK, null);
    expect(marqueeOnLayers(doc, 0, SEEK, null, undefined, { contactSensitive: true })).toEqual(touching);
    expect(stageParts(touching.selection).flatMap((p) => p.selection.groups)).toEqual([0]);

    // Desligada: G1 só é tocado, então não entra; a forma solta (R1 e R2) é cortada como antes.
    const inside = marqueeOnLayers(doc, 0, SEEK, null, undefined, off);
    expect(stageParts(inside.selection).flatMap((p) => p.selection.groups)).toEqual([]);
    expect(stageParts(inside.selection).map((p) => p.layer)).toEqual(stageParts(touching.selection).map((p) => p.layer));
    for (const [a, b] of [[inside, touching]] as const) {
      expect(partOn(a.selection, 0, 0)!.lifted.floating).toEqual(partOn(b.selection, 0, 0)!.lifted.floating);
      expect(partOn(a.selection, 1, 0)!.lifted.floating).toEqual(partOn(b.selection, 1, 0)!.lifted.floating);
    }

    // Um retângulo com o grupo todo dentro o pega nos dois modos (G1: oval 330..430 × 40..120).
    const whole = { left: 320, top: 30, right: 440, bottom: 130 };
    expect(stageParts(marqueeOnLayers(doc, 0, whole, null, undefined, off).selection).flatMap((p) => p.selection.groups)).toEqual([0]);
    // Sem forma solta nem grupo inteiro dentro: nada é pego.
    expect(marqueeOnLayers(doc, 0, { left: 380, top: 20, right: 460, bottom: 100 }, null, undefined, off)).toEqual({ selection: null, current: null });
    expect(stageParts(marqueeOnLayers(doc, 0, { left: 380, top: 20, right: 460, bottom: 100 }, null).selection).flatMap((p) => p.selection.groups)).toEqual([0]);

    // Com add (Shift): o grupo inteiro dentro soma, o só tocado não.
    const first = marqueeOnLayers(doc, 0, { left: 20, top: 260, right: 160, bottom: 380 }, null, undefined, off);
    expect(stageParts(first.selection).flatMap((p) => p.selection.groups)).toEqual([0]);
    const added = marqueeOnLayers(doc, 0, SEEK, first.selection, undefined, off);
    expect(stageParts(added.selection).flatMap((p) => p.selection.groups)).toEqual([0]);
    expect(stageParts(added.selection).map((p) => p.layer).sort()).toEqual([0, 1]);
  });
});

describe('Expand Fill e Soften Fill Edges em várias camadas', () => {
  const ovals: FrameSceneStep[] = [
    ['rect', [190, 165, 270, 225], '#ff0000', '#000000'],
    ['layer'],
    ['rect', [100, 100, 300, 250], '#00ff00', '#000000'],
  ];
  const E5 = { distance: 5, inset: false } as const;
  const S4 = { distance: 4, steps: 4, inset: false } as const;

  it('expandStageSelection e softenStageSelection: null sem forma na seleção; edição com a seleção de antes intacta; uma camada: current null', () => {
    const doc = deepFreeze(scene(ovals));
    const sel = deepFreeze(selectAllOnLayers(doc, 0).selection!);
    const e = expandStageSelection(doc, sel, E5);
    expect(e).not.toBeNull();
    expect(softenStageSelection(doc, sel, S4)).not.toBeNull();
    const shapeOf = (layer: number) => frameContentAt(doc, layer, 0)!.shape;
    const groupsOnlySel = placeStageSelection(0, [{ layer: 0, selection: { lifted: lift(shapeOf(0), noParts()), groups: [] } }], 0)!;
    expect(expandStageSelection(doc, groupsOnlySel, E5)).toBeNull();
    expect(softenStageSelection(doc, groupsOnlySel, S4)).toBeNull();
    const one = placeStageSelection(0, [{ layer: 0, selection: { lifted: selectAll(shapeOf(0)), groups: [] } }], 0)!;
    expect(expandStageSelection(doc, one, E5)!.current).toBeNull();
  });

  it('duas camadas numa passada: cada uma = a função de quadro sozinha; current = o maior índice das partes; a principal continua a de sel.layer', () => {
    const doc = scene(ovals);
    const sel = selectAllOnLayers(doc, 0).selection!;
    const e = expandStageSelection(doc, sel, E5)!;
    expect(e.current).toBe(1);
    expect(e.selection!.layer).toBe(sel.layer);
    expect(stageParts(e.selection).map((p) => p.layer).sort()).toEqual([0, 1]);
    for (const layer of [0, 1]) {
      const alone = expandFrameSelection(frameContentAt(doc, layer, 0)!, { lifted: selectAll(frameContentAt(doc, layer, 0)!.shape), groups: [] }, E5)!;
      expect(frameContentAt(e.doc, layer, 0)!.shape, `camada ${layer}`).toEqual(alone.content.shape);
      expect(partOn(e.selection, layer, 0)!.lifted.floating).toEqual(alone.selection!.lifted.floating);
    }
    expect(softenStageSelection(doc, sel, S4)!.current).toBe(1);
  });
});
