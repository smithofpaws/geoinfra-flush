import { removeSelectionTransform } from './groupTransform';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyMatrix, compose, invert, rotateAbout, scaleAbout, translation, type Matrix } from './affine';
import { arrangeSelection } from './arrange';
import type { FrameContent, GroupElement } from './document';
import { gridApply } from './fixedMatrix';
import { applyTransformCommand, transformCommandMatrix, transformSelection, transformView, type TransformCommand } from './freeTransform';
import type { Point } from './geometry';
import { frameSelectionOf, groupBounds, groupsOnly, hasShapeParts, moveFrameSelection, placeFrameSelection, selectionBox, toggleGroup, type FrameSelection } from './group';
import { optionEnabled, selectionHasShape } from './toolOptions';
import {
  alignDistortedFrameSelection,
  beginElementGesture,
  beginMultiGesture,
  canDistortFrame,
  frameTransformView,
  stepElementGesture,
  isMultiTransform,
  multiTransformView,
  redoneSelection,
  twipTranslation,
  elementBox,
  elementGestureAt,
  elementPivot,
  elementTransformView,
  envelopeFrameSelectionBy,
  removeElementTransform,
  removeTransformEnabled,
  removeTransformOnFrame,
  REMOVE_TRANSFORM_LABEL,
  resetElementPivot,
  resizeLooseSelection,
  resizeSelectionTo,
  resizeSelectionToTwips,
  setElementPivot,
  transformCommandOnFrame,
  transformFrameSelectionBy,
  transformMenuState,
} from './groupTransform';
import { replayGroupScenario, type GroupUiScenario, type ReplayOptions } from './groupScenario';
import { marqueeSelect, placeStageSelection, selectAll, stageParts, type Quad } from './selection';
import { emptyShape, fillAt, ovalShape, rectangleShape, shapeBounds, type Shape } from './shape';
import { boxEnvelope, dragEnvelope } from './envelope';

const RED = { color: '#ff0000' };
const BLUE = { color: '#0000ff' };
const BLACK = { color: '#000000', thickness: 1 };

const rect = (left: number, top: number, right: number, bottom: number, fill = RED, stroke: typeof BLACK | null = BLACK): Shape => rectangleShape({ left, top, right, bottom }, fill, stroke);
const group = (shape: Shape, elements: GroupElement[] = []): GroupElement => ({ kind: 'group', shape, elements });
const content = (shape: Shape, elements: GroupElement[] = []): FrameContent => ({ shape, elements });
const withMatrix = (g: GroupElement, matrix: Matrix): GroupElement => ({ ...g, matrix });
const deepFreeze = <T>(v: T): T => {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v)) deepFreeze((v as Record<string, unknown>)[k]);
  }
  return v;
};
const close = (a: number, b: number, tol = 1e-9) => Math.abs(a - b) <= tol;
const closeBox = (box: { minX: number; minY: number; maxX: number; maxY: number } | null, l: number, t: number, r: number, b: number, tol = 0.05) =>
  expect(box && [box.minX, box.minY, box.maxX, box.maxY].every((v, i) => close(v, [l, t, r, b][i]!, tol)), JSON.stringify(box)).toBe(true);
const NO_MODS = { shift: false, alt: false };

// O grupo: retângulo 200×100 com traço 1 em 100,100–300,200, selecionado sozinho.
const g200 = group(rect(100, 100, 300, 200));
const alone = content(emptyShape(), [g200]);
const selAlone = groupsOnly(emptyShape(), [0]);
const rot30 = rotateAbout([200, 150], 30);

describe('elementBox e elementTransformView', () => {
  it('elementBox: caixa local + meio traço levada pela matriz (traço 1: 99.5..300.5 × 99.5..200.5; girado 30°: os quatro cantos girados)', () => {
    expect(elementBox(g200)).toEqual([[99.5, 99.5], [300.5, 99.5], [300.5, 200.5], [99.5, 200.5]]);
    const turned = elementBox(withMatrix(g200, rot30))!;
    const corners = [[99.5, 99.5], [300.5, 99.5], [300.5, 200.5], [99.5, 200.5]] as Point[];
    turned.forEach((c, i) => {
      const want = applyMatrix(rot30, corners[i]!);
      expect(close(c[0], want[0]) && close(c[1], want[1])).toBe(true);
    });
    // O traço mais grosso da caixa é o de dentro de grupo também; elemento vazio não tem caixa.
    const thick = group(emptyShape(), [group(rect(0, 0, 10, 10, RED, { color: '#000000', thickness: 4 }))]);
    expect(elementBox(thick)![0]).toEqual([-2, -2]);
    expect(elementBox(group(emptyShape()))).toBeNull();
  });

  it('elementTransformView só com um elemento e sem parte solta, ponto no centro ou em GroupElement.pivot (sel.pivot não conta)', () => {
    const view = elementTransformView(alone, selAlone)!;
    expect(view.box).toEqual(elementBox(g200));
    expect(view.pivot).toEqual([200, 150]);
    expect(elementTransformView(alone, { ...selAlone, pivot: [120, 130] })!.pivot).toEqual([200, 150]);
    expect(elementTransformView(content(emptyShape(), [{ ...g200, pivot: [120, 130] }]), selAlone)!.pivot).toEqual([120, 130]);
    // Dois elementos, nenhum, parte solta junto, índice inexistente, elemento vazio: null (o chamador segue como a Selection).
    const two = content(emptyShape(), [g200, group(rect(0, 0, 10, 10))]);
    expect(elementTransformView(two, groupsOnly(emptyShape(), [0, 1]))).toBeNull();
    expect(elementTransformView(alone, groupsOnly(emptyShape(), []))).toBeNull();
    expect(elementTransformView(alone, groupsOnly(emptyShape(), [4]))).toBeNull();
    const loose = rect(300, 300, 350, 350);
    const withLoose = content(loose, [g200]);
    expect(elementTransformView(withLoose, { lifted: marqueeSelect(loose, { left: 290, top: 290, right: 360, bottom: 360 }), groups: [0] })).toBeNull();
    expect(elementTransformView(content(emptyShape(), [group(emptyShape())]), selAlone)).toBeNull();
  });

  it('elementTransformView de um grupo girado: a caixa gira junto e o ponto é o centro dela', () => {
    const turned = withMatrix(g200, rot30);
    const view = elementTransformView(content(emptyShape(), [turned]), selAlone)!;
    expect(close(view.pivot[0], 200) && close(view.pivot[1], 150)).toBe(true);
    expect(close(view.box[0][0], applyMatrix(rot30, [99.5, 99.5])[0])).toBe(true);
  });
});

describe('elementGestureAt', () => {
  const brHandle: Point = [300.5, 200.5];

  it('elementGestureAt: alça do canto +50,+50 dá a = 251/201, d = 151/101 com o canto (99.5, 99.5) parado; o conteúdo não é refeito', () => {
    const frozen = deepFreeze(content(emptyShape(), [g200]));
    const g = beginElementGesture(frozen, selAlone, brHandle, 1)!;
    expect(g.zone).toEqual({ kind: 'scale', handle: 'br' });
    const out = elementGestureAt(g, [350.5, 250.5], NO_MODS);
    const m = out.content.elements[0]!.matrix!;
    expect(close(m.a, 251 / 201) && close(m.d, 151 / 101) && close(m.b, 0) && close(m.c, 0)).toBe(true);
    const fixed = applyMatrix(m, [99.5, 99.5]);
    expect(close(fixed[0], 99.5) && close(fixed[1], 99.5)).toBe(true);
    expect(out.content.elements[0]!.shape).toBe(g200.shape);
    expect(out.selection!.groups).toEqual([0]);
    // Cada movimento parte da base: o primeiro e o segundo dão o mesmo para o mesmo ponto.
    const again = elementGestureAt(g, [350.5, 250.5], NO_MODS);
    expect(again.content.elements[0]!.matrix).toEqual(m);
    expect(frozen.elements[0]).toBe(g200);
  });

  it('depois de selecionar de novo, o segundo arraste usa a caixa local + meio traço levada pela matriz (a = 301/201, d = 201/101 na conta exata; o original dá 1,4973 e 1,9895 no ponto fixo)', () => {
    const first = elementGestureAt(beginElementGesture(alone, selAlone, brHandle, 1)!, [350.5, 250.5], NO_MODS);
    const next = content(emptyShape(), [...first.content.elements]);
    const sel2 = groupsOnly(emptyShape(), [0]);
    const view = elementTransformView(next, sel2)!;
    // A caixa agora vai de (99.5, 99.5) a (350.5, 250.5), alinhada aos eixos (sem giro).
    expect(close(view.box[2][0], 350.5) && close(view.box[2][1], 250.5)).toBe(true);
    const second = elementGestureAt(beginElementGesture(next, sel2, [350.5, 250.5], 1)!, [400.5, 300.5], NO_MODS);
    const m = second.content.elements[0]!.matrix!;
    // 301/251 sobre os 251/201 de antes: a = 301/201; 201/151 sobre os 151/101: d = 201/101.
    expect(close(m.a, 301 / 201) && close(m.d, 201 / 101)).toBe(true);
  });

  it('elementGestureAt com rotationSnapPx: o giro livre de 12,5° vai para 15° exatos quando o canto fica a menos do raio; com 0 fica livre', () => {
    const corner: Point = [300.5, 99.5];
    const start: Point = [corner[0] + 8, corner[1] - 8];
    const g = beginElementGesture(alone, selAlone, start, 1)!;
    expect(g.zone).toEqual({ kind: 'rotate', corner: 'tr' });
    const to: Point = [start[0] + 60, start[1] + 10];
    const snapped = elementGestureAt(g, to, NO_MODS, 10).content.elements[0]!.matrix!;
    const exact = rotateAbout([200, 150], 15);
    for (const k of ['a', 'b', 'c', 'd', 'tx', 'ty'] as const) expect(close(snapped[k], exact[k]), k).toBe(true);
    const free = elementGestureAt(g, to, NO_MODS).content.elements[0]!.matrix!;
    expect(close(free.a, exact.a)).toBe(false);
    expect(elementGestureAt(g, to, NO_MODS, 0).content.elements[0]!.matrix).toEqual(free);
  });

  it('mover só translada (a, b, c, d iguais) e leva o ponto; o ponto arrastado fica no twip', () => {
    const turned = withMatrix(g200, rot30);
    const c = content(emptyShape(), [turned]);
    const sel: FrameSelection = selAlone;
    const g = beginElementGesture(c, sel, [200, 100], 1)!;
    expect(g.zone).toEqual({ kind: 'move' });
    const out = elementGestureAt(g, [230.012, 140], NO_MODS);
    const m = out.content.elements[0]!.matrix!;
    expect([m.a, m.b, m.c, m.d]).toEqual([rot30.a, rot30.b, rot30.c, rot30.d]);
    expect(close(m.tx, rot30.tx + 30) && close(m.ty, rot30.ty + 40)).toBe(true);
    // Pegar o ponto de transformação: o ponto é do elemento, no twip, e a seleção é a mesma.
    const pivotGesture = beginElementGesture(alone, selAlone, [200, 150], 1)!;
    expect(pivotGesture.zone).toEqual({ kind: 'pivot' });
    const pivoted = elementGestureAt(pivotGesture, [120.03, 99.99], NO_MODS);
    expect(pivoted.content.elements[0]!.pivot).toEqual([120.05, 100]);
    expect(pivoted.content.elements[0]!.shape).toBe(g200.shape);
    expect(pivoted.selection).toBe(selAlone);
  });

  it('largura mínima de 4 px (a = 4/201) e espelho exato com a caixa de meio traço (a = −49/201)', () => {
    const grab = beginElementGesture(alone, selAlone, [300.5, 150], 1)!;
    expect(grab.zone).toEqual({ kind: 'scale', handle: 'r' });
    const zero = elementGestureAt(grab, [300.5 - 201, 150], NO_MODS).content.elements[0]!.matrix!;
    expect(close(zero.a, 4 / 201)).toBe(true);
    const mirror = elementGestureAt(grab, [300.5 - 250, 150], NO_MODS).content.elements[0]!.matrix!;
    expect(close(mirror.a, -49 / 201)).toBe(true);
    expect(close(mirror.d, 1)).toBe(true);
  });

  it('giro pelo canto e inclinação pela borda vão para a matriz (giro de 30° em volta do ponto; inclinar a borda de cima +40 dá c = −40/101)', () => {
    const grab = beginElementGesture(alone, selAlone, [350, 5], 1);
    expect(grab).toBeNull();
    // Giro: fora do canto da caixa, a ~10 px.
    const rot = beginElementGesture(alone, selAlone, [310, 90], 1)!;
    expect(rot.zone).toEqual({ kind: 'rotate', corner: 'tr' });
    const turned = elementGestureAt(rot, [310 - 100, 90 - 100], NO_MODS).content.elements[0]!.matrix!;
    expect(Math.abs(turned.b)).toBeGreaterThan(0.5);
    expect(close(turned.a, turned.d, 1e-9)).toBe(true);
    // Inclinar a borda de cima.
    const skew = beginElementGesture(alone, selAlone, [150, 99.5], 1)!;
    expect(skew.zone).toEqual({ kind: 'skew', side: 't' });
    const skewed = elementGestureAt(skew, [190, 99.5], NO_MODS).content.elements[0]!.matrix!;
    expect(close(skewed.c, -40 / 101)).toBe(true);
    expect(close(skewed.a, 1) && close(skewed.d, 1) && close(skewed.b, 0)).toBe(true);
  });

  it('beginElementGesture: fora das zonas, com vários elementos ou com parte solta devolve null (o chamador segue como a Selection)', () => {
    expect(beginElementGesture(alone, selAlone, [600, 600], 1)).toBeNull();
    const two = content(emptyShape(), [g200, group(rect(0, 0, 10, 10))]);
    expect(beginElementGesture(two, groupsOnly(emptyShape(), [0, 1]), [300.5, 200.5], 1)).toBeNull();
  });

  it('resetElementPivot(content, sel): elemento sozinho → elemento sem a chave pivot e a mesma seleção; seleção múltipla → sel sem pivot e o mesmo content; null sem ponto', () => {
    const withPivot = deepFreeze(content(emptyShape(), [{ ...g200, pivot: [120, 130] as Point }]));
    const back = resetElementPivot(withPivot, selAlone)!;
    expect('pivot' in back.content.elements[0]!).toBe(false);
    expect(back.content.elements[0]!.shape).toBe(g200.shape);
    expect(back.selection).toBe(selAlone);
    expect(resetElementPivot(alone, selAlone)).toBeNull();
    const two = content(emptyShape(), [g200, group(rect(0, 0, 10, 10))]);
    const multi: FrameSelection = { ...groupsOnly(emptyShape(), [0, 1]), pivot: [120, 130] };
    const multiBack = resetElementPivot(two, multi)!;
    expect(multiBack.content).toBe(two);
    expect('pivot' in multiBack.selection!).toBe(false);
    expect(multiBack.selection!.groups).toEqual([0, 1]);
    expect(resetElementPivot(two, groupsOnly(emptyShape(), [0, 1]))).toBeNull();
  });
});

describe('Modify > Transform', () => {
  const asymmetric = group(rect(100, 100, 300, 200), [group(rect(100, 100, 130, 130, BLUE))]);
  const c = content(emptyShape(), [asymmetric]);

  it('transformCommandOnFrame: um grupo espelha e gira em volta do centro da caixa (ou de sel.pivot) pela matriz, conteúdo intacto', () => {
    const frozen = deepFreeze(content(emptyShape(), [asymmetric]));
    const flip = transformCommandOnFrame(frozen, selAlone, 'Flip Horizontal')!;
    const m = flip.content.elements[0]!.matrix!;
    expect([m.a, m.b, m.c, m.d]).toEqual([-1, 0, 0, 1]);
    expect(m.tx).toBe(400);
    expect(flip.content.elements[0]!.shape).toBe(asymmetric.shape);
    expect(flip.selection!.groups).toEqual([0]);
    const cw = transformCommandOnFrame({ shape: emptyShape(), elements: flip.content.elements }, flip.selection, 'Rotate 90° CW')!;
    const r = cw.content.elements[0]!.matrix!;
    expect([r.a, r.b, r.c, r.d].map((v) => v + 0)).toEqual([0, -1, -1, 0]);
    // Em volta do ponto de transformação quando ele foi movido.
    const aboutPivot = transformCommandOnFrame(content(emptyShape(), [{ ...asymmetric, pivot: [100, 100] as Point }]), selAlone, 'Flip Vertical')!;
    expect(groupBounds(aboutPivot.content.elements[0]!)).toEqual({ minX: 100, minY: 0, maxX: 300, maxY: 100 });
    expect(aboutPivot.content.elements[0]!.pivot).toEqual([100, 100]);
    // Flip Vertical e Rotate 90° CCW.
    expect(transformCommandOnFrame(c, selAlone, 'Flip Vertical')!.content.elements[0]!.matrix).toMatchObject({ a: 1, d: -1 });
    const ccw = transformCommandOnFrame(c, selAlone, 'Rotate 90° CCW')!.content.elements[0]!.matrix!;
    expect([ccw.a, ccw.b, ccw.c, ccw.d].map((v) => v + 0)).toEqual([0, -1, 1, 0]);
    expect(frozen.elements[0]).toBe(asymmetric);
  });

  it('só parte solta = applyTransformCommand com o mesmo conteúdo; nada selecionado → null', () => {
    const loose = rect(100, 100, 200, 160);
    const lifted = selAll(loose);
    const base = content(loose);
    const sel: FrameSelection = { lifted, groups: [] };
    for (const cmd of ['Flip Horizontal', 'Flip Vertical', 'Rotate 90° CW', 'Rotate 90° CCW'] as TransformCommand[]) {
      const out = transformCommandOnFrame(base, sel, cmd)!;
      expect(out.content).toBe(base);
      expect(out.selection!.lifted).toEqual(applyTransformCommand(lifted, cmd));
      expect(out.selection!.groups).toEqual([]);
    }
    expect(transformCommandOnFrame(base, null, 'Flip Horizontal')).toBeNull();
    expect(transformCommandOnFrame(base, groupsOnly(loose, []), 'Flip Horizontal')).toBeNull();
    expect(transformView(lifted).pivot).toEqual([150, 130]);
  });

  it('vários elementos e parte solta + grupo: em volta do centro de selectionBox, grupos pela matriz e parte solta por transformSelection (a que fica levantada)', () => {
    // Forma solta 160..240 × 40..140 na seleção com o grupo 100..300 × 100..200 (box total 100..300 × 40..200: centro 200,120).
    const loose = rect(160, 40, 240, 140);
    const lifted = selectAll(loose);
    const mixed = content(loose, [g200]);
    const sel: FrameSelection = { lifted, groups: [0] };
    const box = selectionBox(mixed, sel)!;
    expect([box.minX, box.minY, box.maxX, box.maxY]).toEqual([100, 40, 300, 200]);
    const out = transformCommandOnFrame(mixed, sel, 'Flip Horizontal')!;
    // O grupo pela matriz em volta de x = 200.
    expect(out.content.elements[0]!.matrix).toEqual(scaleAbout([200, 120], -1, 1));
    // A parte solta continua levantada e transformada (funde ao soltar).
    expect(hasShapeParts(out.selection!)).toBe(true);
    expect(out.selection!.lifted.transform!.reshaped).toBe(true);
    expect(shapeBounds(out.selection!.lifted.floating)).toMatchObject({ minX: 160, maxX: 240, minY: 40, maxY: 140 });
    // Dois grupos: o centro da caixa dos dois.
    const two = content(emptyShape(), [g200, group(rect(400, 100, 500, 200, BLUE))]);
    const both = transformCommandOnFrame(two, groupsOnly(emptyShape(), [0, 1]), 'Rotate 90° CW')!;
    const center: Point = [300, 150];
    const expected = rotateAbout(center, 90);
    expect(both.content.elements.map((e) => e.matrix)).toEqual([expected, expected]);
  });
});

describe('transformMenuState', () => {
  it('transformMenuState: sem seleção tudo desabilitado; só elementos: Distort e Envelope desabilitados; com parte solta (sozinha ou com grupo): tudo habilitado', () => {
    expect(transformMenuState(null, null)).toEqual({ enabled: false, distortEnvelope: false });
    expect(transformMenuState(null, groupsOnly(emptyShape(), []))).toEqual({ enabled: false, distortEnvelope: false });
    expect(transformMenuState(null, selAlone)).toEqual({ enabled: true, distortEnvelope: false });
    expect(transformMenuState(null, groupsOnly(emptyShape(), [0, 1]))).toEqual({ enabled: true, distortEnvelope: false });
    const loose = rect(0, 0, 10, 10);
    const lifted = marqueeSelect(loose, { left: -5, top: -5, right: 15, bottom: 15 });
    expect(transformMenuState(null, { lifted, groups: [] })).toEqual({ enabled: true, distortEnvelope: true });
    expect(transformMenuState(null, { lifted, groups: [0] })).toEqual({ enabled: true, distortEnvelope: true });
  });
});

describe('transformFrameSelectionBy', () => {
  it('transformFrameSelectionBy: cada elemento selecionado compõe a matriz nova à esquerda; os outros e a ordem não mudam; o pivot passa pela matriz no twip; não muta', () => {
    const other = group(rect(500, 100, 520, 120, BLUE));
    const frozen = deepFreeze(content(emptyShape(), [g200, other]));
    const m = translation(10.03, 5);
    const out = transformFrameSelectionBy(frozen, { ...selAlone, pivot: [150, 120] }, m);
    expect(out.content.elements[0]!.matrix).toEqual(m);
    expect(out.content.elements[1]).toBe(other);
    expect(out.selection!.groups).toEqual([0]);
    expect(out.selection!.pivot).toEqual([160.05, 125]);
    // Sem pivot, continua sem (o centro sai da caixa).
    expect('pivot' in transformFrameSelectionBy(frozen, selAlone, m).selection!).toBe(false);
    // Composição: a nova entra antes (à esquerda).
    const twice = transformFrameSelectionBy(out.content, out.selection!, scaleAbout([0, 0], 2, 1));
    expect(twice.content.elements[0]!.matrix).toEqual(compose(scaleAbout([0, 0], 2, 1), m));
  });
});

describe('resizeSelectionTo', () => {
  const object: GroupElement = { ...group(rect(100, 100, 300, 200, RED, null)), drawingObject: true };
  const objects = content(emptyShape(), [object]);

  it('resizeSelectionTo: W sem cadeado multiplica a matriz à esquerda (a e c) com a borda esquerda parada; H com o topo parado; Drawing Object 200×100 com W = 100 → [0.5, 0, 0, 1]', () => {
    const w = resizeSelectionTo(objects, selAlone, 'w', 100, false)!;
    const m = w.content.elements[0]!.matrix!;
    expect([m.a, m.b, m.c, m.d]).toEqual([0.5, 0, 0, 1]);
    expect(groupBounds(w.content.elements[0]!)).toEqual({ minX: 100, minY: 100, maxX: 200, maxY: 200 });
    expect(w.content.elements[0]!.drawingObject).toBe(true);
    expect(w.content.elements[0]!.shape).toBe(object.shape);
    const h = resizeSelectionTo(objects, selAlone, 'h', 40, false)!;
    expect([h.content.elements[0]!.matrix!.a, h.content.elements[0]!.matrix!.d]).toEqual([1, 26214 / 65536]); // d na grade 16.16 do original (0,4 não cabe)
    expect(groupBounds(h.content.elements[0]!)).toEqual({ minX: 100, minY: 100, maxX: 300, maxY: 140 });
    // Num grupo girado a escala horizontal do palco inclina (multiplica à esquerda): c muda também.
    const turned = content(emptyShape(), [withMatrix(group(rect(100, 100, 300, 200)), rot30)]);
    const wt = resizeSelectionTo(turned, selAlone, 'w', 100, false)!;
    const tm = wt.content.elements[0]!.matrix!;
    expect(close(tm.a, rot30.a * (100 / 223.2), 0.01)).toBe(true);
    expect(close(tm.c, rot30.c * (100 / 223.2), 0.01)).toBe(true);
    // b e d não mudam, só vão para a grade 16.16.
    expect(close(tm.b, rot30.b, 1 / 65536)).toBe(true);
    expect(close(tm.d, rot30.d, 1 / 65536)).toBe(true);
    // Com a borda esquerda parada.
    const box = selectionBox(wt.content, wt.selection!)!;
    closeBox(box, 88.4, 56.7, 188.4, 243.3, 0.1);
  });

  it('resizeSelectionTo com cadeado: os dois eixos pelo mesmo fator, canto de cima à esquerda parado', () => {
    const w = resizeSelectionTo(objects, selAlone, 'w', 100, true)!;
    expect(groupBounds(w.content.elements[0]!)).toEqual({ minX: 100, minY: 100, maxX: 200, maxY: 150 });
    const h = resizeSelectionTo(objects, selAlone, 'h', 50, true)!;
    expect(groupBounds(h.content.elements[0]!)).toEqual({ minX: 100, minY: 100, maxX: 200, maxY: 150 });
    const m = h.content.elements[0]!.matrix!;
    expect(m.a).toBe(m.d);
  });

  it('resizeSelectionTo: null com valor <= 0, igual ao atual no twip, medida atual 0, parte solta ou nada; vários elementos escalam juntos', () => {
    expect(resizeSelectionTo(objects, selAlone, 'w', 0, false)).toBeNull();
    expect(resizeSelectionTo(objects, selAlone, 'w', -5, false)).toBeNull();
    expect(resizeSelectionTo(objects, selAlone, 'w', Number.NaN, false)).toBeNull();
    expect(resizeSelectionTo(objects, selAlone, 'w', 200, false)).toBeNull();
    expect(resizeSelectionTo(objects, selAlone, 'w', 200.02, false)).toBeNull();
    expect(resizeSelectionTo(objects, groupsOnly(emptyShape(), []), 'w', 100, false)).toBeNull();
    const line = content(emptyShape(), [group(rectangleShape({ left: 0, top: 50, right: 100, bottom: 50 }, null, BLACK))]);
    expect(resizeSelectionTo(line, selAlone, 'h', 40, false)).toBeNull();
    const loose = rect(0, 0, 100, 100);
    const withParts: FrameSelection = { lifted: selectAll(loose), groups: [0] };
    expect(resizeSelectionTo(content(loose, [g200]), withParts, 'w', 50, false)).toBeNull();
    const two = content(emptyShape(), [group(rect(0, 0, 100, 100, RED, null)), group(rect(100, 0, 200, 100, BLUE, null))]);
    const both = resizeSelectionTo(two, groupsOnly(emptyShape(), [0, 1]), 'w', 100, false)!;
    expect(both.content.elements.map(groupBounds)).toEqual([{ minX: 0, minY: 0, maxX: 50, maxY: 100 }, { minX: 50, minY: 0, maxX: 100, maxY: 100 }]);
    expect(fillAt(both.content.elements[0]!.shape, [60, 50])).toEqual(RED);
  });
});

function selAll(shape: Shape) {
  return selectAll(shape);
}

describe('cada ação é um passo de Desfazer (replayGroupScenario)', () => {
  const OPTIONS: ReplayOptions = {
    menuItems: { 'Flip Horizontal': [545, 469], 'Send to Back': [543, 341] },
    properties: { w: [1399, 606], h: [1497, 606], lock: [1320, 606] },
  };
  /** Um grupo vermelho 200×100 em 100,100–300,200 por cima de um oval solto (os). */
  const one: GroupUiScenario = {
    steps: [
      ['rect', [100, 100, 300, 200], '#ff0000', '#000000'],
      ['selectrect', [90, 90, 310, 210]],
      ['group'],
      ['deselect'],
      ['oval', [300, 180, 480, 330], '#0000ff', '#000000'],
    ],
    actions: [],
  };
  /** Três grupos sobrepostos e um oval solto. */
  const three: GroupUiScenario = {
    steps: [
      ['oval', [20, 300, 140, 390], '#999999', '#000000'],
      ['rect', [50, 50, 250, 200], '#ff0000', '#000000'],
      ['selectrect', [40, 40, 260, 210]],
      ['group'],
      ['deselect'],
      ['rect', [150, 100, 350, 250], '#00ff00', '#000000'],
      ['selectrect', [140, 90, 360, 260]],
      ['group'],
      ['deselect'],
      ['rect', [250, 150, 450, 300], '#0000ff', '#000000'],
      ['selectrect', [240, 140, 460, 310]],
      ['group'],
      ['deselect'],
    ],
    actions: [],
  };
  const select = (...at: number[][]): Record<string, unknown>[] => [{ click: [540, 390] }, { key: '\u001b' }, { key: 'V' }, ...at.map((p) => ({ click: p }))];
  const UNDO = { key: 'Z', ctrl: true };
  const REDO = { key: 'Y', ctrl: true };
  const run = (base: GroupUiScenario, actions: Record<string, unknown>[]) => replayGroupScenario({ ...base, actions }, OPTIONS);

  /** Fazer a ação e desfazer volta ao conteúdo e à seleção de antes; refazer volta ao de depois. */
  function expectOneStep(name: string, base: GroupUiScenario, prefix: Record<string, unknown>[], action: Record<string, unknown>[]) {
    const before = run(base, prefix);
    const after = run(base, [...prefix, ...action]);
    const undone = run(base, [...prefix, ...action, UNDO]);
    const redone = run(base, [...prefix, ...action, UNDO, REDO]);
    expect(after.content, `${name}: a ação fez alguma coisa`).not.toEqual(before.content);
    expect(undone.content, `${name}: Ctrl+Z volta o conteúdo`).toEqual(before.content);
    expect(undone.selection?.groups, `${name}: Ctrl+Z volta a seleção`).toEqual(before.selection?.groups);
    expect(redone.content, `${name}: Ctrl+Y refaz`).toEqual(after.content);
    expect(redone.selection?.groups, `${name}: Ctrl+Y refaz a seleção`).toEqual(after.selection?.groups);
  }

  it('cada ação é um passo de Desfazer: Ctrl+Shift+Up, arraste da Free Transform num grupo, Flip Horizontal pelo menu, W = 100 e Ctrl+Shift+G, cada um seguido de Ctrl+Z, voltam ao conteúdo e à seleção de antes daquela ação; Ctrl+Y refaz', () => {
    expectOneStep('Arrange', three, select([200, 230]), [{ vk: 38, ctrl: true, shift: true }]);
    expectOneStep('Free Transform', one, [...select([150, 150]), { key: 'Q' }], [{ path: [[300, 200], [350, 250]] }]);
    expectOneStep('Flip Horizontal', one, select([150, 150]), [{ clickWindow: [545, 469] }]);
    expectOneStep('Rotate 90°', one, select([150, 150]), [{ key: '9', ctrl: true, shift: true }]);
    expectOneStep('W = 100', one, select([150, 150]), [{ clickWindow: [1399, 606] }, { key: '1' }, { key: '0' }, { key: '0' }, { key: '\r' }]);
    expectOneStep('Ungroup', one, select([150, 150]), [{ key: 'G', ctrl: true, shift: true }]);
    // Arrange pelo menu também.
    expectOneStep('Send to Back', three, select([200, 230]), [{ clickWindow: [543, 341] }]);
  });

  it('o Ctrl+Z de uma sequência volta uma ação por vez: transformar duas vezes e desfazer duas vezes volta ao começo', () => {
    const start = run(one, select([150, 150]));
    const twice = run(one, [...select([150, 150]), { clickWindow: [545, 469] }, { key: '9', ctrl: true, shift: true }, UNDO, UNDO]);
    expect(twice.content).toEqual(start.content);
    const once = run(one, [...select([150, 150]), { clickWindow: [545, 469] }, { key: '9', ctrl: true, shift: true }, UNDO]);
    expect(once.content).toEqual(run(one, [...select([150, 150]), { clickWindow: [545, 469] }]).content);
  });

  it('comandos sem efeito não fazem passo: arrangeSelection, transformCommandOnFrame, resizeSelectionTo e resetElementPivot devolvem null quando nada muda; o Ctrl+Z seguinte desfaz a ação de antes', () => {
    // Antes: uma seta (um passo). Depois: ações sem efeito. O Ctrl+Z tem de voltar o que a seta fez, não "desfazer" a ação vazia.
    const prefix = select([150, 150]);
    const start = run(one, prefix);
    const noops: Record<string, unknown>[][] = [
      // Já é o de cima (e o único): Bring to Front não muda nada.
      [{ vk: 38, ctrl: true, shift: true }],
      // W igual ao atual no twip: nada.
      [{ clickWindow: [1399, 606] }, { key: '2' }, { key: '0' }, { key: '0' }, { key: '\r' }],
      // Valor inválido: nada.
      [{ clickWindow: [1497, 606] }, { key: '0' }, { key: '\r' }],
      // Sem seleção (Esc) o Flip e o Arrange não fazem nada.
      [{ key: '\u001b' }, { clickWindow: [545, 469] }, { key: '9', ctrl: true, shift: true }, { vk: 40, ctrl: true }],
    ];
    for (const noop of noops) {
      const undone = run(one, [...prefix, { vk: 39 }, ...noop, UNDO]);
      expect(undone.content).toEqual(start.content);
    }
    expect(arrangeSelection(content(emptyShape(), [g200]), selAlone, 'front')).toBeNull();
    expect(transformCommandOnFrame(alone, null, 'Flip Horizontal')).toBeNull();
    expect(resizeSelectionTo(alone, selAlone, 'w', 200, false)).toBeNull();
    expect(resetElementPivot(alone, selAlone)).toBeNull();
  });
});

// ---------- Remove Transform ----------

describe('Remove Transform (regra)', () => {
  const invertOf = (m: Matrix): Matrix => invert(m)!;
  const loose = rect(300, 300, 350, 350);
  const LINEAR = { a: 1, b: 0, c: 0, d: 1 };
  const centerOf = (e: GroupElement): Point => {
    const b = groupBounds(e)!;
    return [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2];
  };
  const linearPart = (e: GroupElement) => ({ a: e.matrix?.a, b: e.matrix?.b, c: e.matrix?.c, d: e.matrix?.d });
  const onTwips = (v: number) => Math.abs(v * 20 - Math.round(v * 20)) < 1e-9;

  it('removeTransformEnabled: true com pelo menos um grupo ou Drawing Object na seleção (transformado ou não, vários, com forma solta junto); false sem seleção, com groups vazio e com só forma solta', () => {
    expect(REMOVE_TRANSFORM_LABEL).toBe('Remove Transform');
    expect(removeTransformEnabled(null)).toBe(false);
    expect(removeTransformEnabled(groupsOnly(emptyShape(), []))).toBe(false);
    expect(removeTransformEnabled({ lifted: selectAll(loose), groups: [] })).toBe(false);
    expect(removeTransformEnabled(selAlone)).toBe(true);
    expect(removeTransformEnabled(groupsOnly(emptyShape(), [0, 1]))).toBe(true);
    expect(removeTransformEnabled({ lifted: selectAll(loose), groups: [0] })).toBe(true);
  });

  it('removeElementTransform: a, b, c, d voltam à identidade e o ponto do conteúdo no centro de groupBounds fica parado (translação P − M⁻¹(P) no twip); shape e elements são os mesmos objetos; não muta', () => {
    const turned = deepFreeze(withMatrix(group(rect(100, 100, 300, 200), [group(rect(120, 120, 140, 140))]), rotateAbout([100, 100], 30)));
    const p = centerOf(turned);
    const q = applyMatrix(invertOf(turned.matrix!), p); // o ponto do conteúdo que estava no centro da caixa
    const r = removeElementTransform(turned) as GroupElement;
    expect(linearPart(r)).toEqual(LINEAR);
    expect(r.shape).toBe(turned.shape);
    expect(r.elements).toBe(turned.elements);
    // Esse ponto continua em P, a 1 twip (a translação vai ao twip).
    const now = applyMatrix(r.matrix!, q);
    expect(Math.abs(now[0] - p[0])).toBeLessThanOrEqual(0.05 + 1e-9);
    expect(Math.abs(now[1] - p[1])).toBeLessThanOrEqual(0.05 + 1e-9);
    expect(onTwips(r.matrix!.tx) && onTwips(r.matrix!.ty)).toBe(true);
  });

  it('removeElementTransform: girado em volta do centro volta ao lugar sem a chave matrix; girado pelo canto fica centrado na caixa girada (61,6; 143,3); girado e movido +60,+40 fica movido (160,140); conteúdo assimétrico não vai ao centro da caixa', () => {
    const center = removeElementTransform(withMatrix(g200, rot30)) as GroupElement;
    expect('matrix' in center).toBe(false);
    expect(center.shape).toBe(g200.shape);

    const removed = removeElementTransform(withMatrix(g200, rotateAbout([100, 100], 30))) as GroupElement;
    expect(linearPart(removed)).toEqual(LINEAR);
    closeBox(groupBounds(removed), 61.6, 143.3, 261.6, 243.3);

    const moved = removeElementTransform(withMatrix(g200, compose(translation(60, 40), rot30))) as GroupElement;
    closeBox(groupBounds(moved), 160, 140, 360, 240);

    // Assimétrico: o conteúdo (forma à direita, grupo à esquerda) não é simétrico em volta do centro da caixa girada.
    const asym = withMatrix({ ...group(rect(250, 100, 300, 200)), elements: [group(rect(100, 100, 150, 120))] }, rotateAbout([100, 100], 30));
    const before = centerOf(asym);
    const asymRemoved = removeElementTransform(asym) as GroupElement;
    expect(linearPart(asymRemoved)).toEqual(LINEAR);
    const after = centerOf(asymRemoved);
    // O centro da caixa nova (do conteúdo reto) não é o P: só o ponto do conteúdo que estava em P ficou parado.
    expect(Math.abs(after[0] - before[0]) + Math.abs(after[1] - before[1])).toBeGreaterThan(0.5);
  });

  it('removeElementTransform: sem matriz ou já só translação no twip devolve o próprio elemento; o grupo de dentro mantém a matriz (o mesmo objeto); elemento vazio igual; matriz sem inversa leva o centro do conteúdo ao centro da caixa; nunca −0', () => {
    expect(removeElementTransform(g200)).toBe(g200);
    const shifted = withMatrix(g200, translation(60, 40));
    expect(removeElementTransform(shifted)).toBe(shifted);
    const inner = withMatrix(group(rect(150, 120, 170, 140)), rotateAbout([160, 130], 20));
    const outer = withMatrix(group(rect(100, 100, 300, 200), [inner]), rotateAbout([200, 150], 45));
    const r = removeElementTransform(outer) as GroupElement;
    expect(r.elements[0]).toBe(inner);
    expect(r.elements).toBe(outer.elements);
    const empty = withMatrix(group(emptyShape()), rot30);
    expect(removeElementTransform(empty)).toBe(empty);
    const flat = withMatrix(g200, { a: 1, b: 1, c: 1, d: 1, tx: 5, ty: 5 });
    const f = removeElementTransform(flat) as GroupElement;
    expect(linearPart(f)).toEqual(LINEAR);
    const [fx, fy] = centerOf(flat);
    expect(Math.abs(f.matrix!.tx + 200 - fx!)).toBeLessThanOrEqual(0.05 + 1e-9);
    expect(Math.abs(f.matrix!.ty + 150 - fy!)).toBeLessThanOrEqual(0.05 + 1e-9);
    for (const e of [f, removeElementTransform(withMatrix(g200, rotateAbout([200, 150], 180))) as GroupElement]) {
      expect(Object.is(e.matrix?.tx ?? 0, -0) || Object.is(e.matrix?.ty ?? 0, -0)).toBe(false);
    }
  });

  it('removeTransformOnFrame: cada elemento selecionado em volta da própria caixa (dois grupos), não selecionados e forma solta levantada intactos (o mesmo lifted), seleção igual; o ponto de transformação anda junto (canto 100,100 de um grupo girado 30° pelo canto → 61,6; 143,3); nada mudou → o mesmo content; null sem elemento; não muta', () => {
    const a = withMatrix(group(rect(0, 0, 100, 50)), rotateAbout([0, 0], 30));
    const b = withMatrix(group(rect(200, 200, 300, 250)), rotateAbout([200, 200], -20));
    const c = withMatrix(group(rect(400, 0, 450, 50)), rot30);
    const body = deepFreeze(content(loose, [a, b, c]));
    const lifted = selectAll(loose);
    const sel = deepFreeze<FrameSelection>({ lifted, groups: [0, 1] });
    const edit = removeTransformOnFrame(body, sel)!;
    expect(edit.selection).toEqual(sel);
    expect(edit.selection!.lifted).toBe(lifted);
    expect(edit.content.shape).toBe(loose);
    expect(edit.content.elements[2]).toBe(c);
    for (const [i, before] of [[0, a], [1, b]] as const) {
      const after = edit.content.elements[i] as GroupElement;
      expect(linearPart(after)).toEqual(LINEAR);
      // Cada um em volta da própria caixa: 100×50 centrado onde a caixa girada estava.
      const [cx, cy] = centerOf(before);
      closeBox(groupBounds(after), cx - 50, cy - 25, cx + 50, cy + 25, 0.06);
    }

    // O ponto de transformação no canto do conteúdo (100,100) vai junto.
    // O ponto é do elemento (coordenadas do conteúdo): não muda, e no palco anda com a matriz nova.
    const turned = { ...withMatrix(g200, rotateAbout([100, 100], 30)), pivot: [100, 100] as Point };
    const moved = removeTransformOnFrame(content(emptyShape(), [turned]), selAlone)!;
    expect(moved.content.elements[0]!.pivot).toEqual([100, 100]);
    const placedPivot = elementPivot(moved.content.elements[0]!)!;
    expect(placedPivot[0]).toBeCloseTo(61.6, 1);
    expect(placedPivot[1]).toBeCloseTo(143.3, 1);
    expect(moved.selection).toBe(selAlone);

    // Nada mudou: o mesmo content (o passo vazio é de quem chama).
    const plain = content(emptyShape(), [g200]);
    const same = removeTransformOnFrame(plain, selAlone)!;
    expect(same.content).toBe(plain);
    expect(same.selection).toBe(selAlone);

    // Sem elemento: null.
    expect(removeTransformOnFrame(plain, null)).toBeNull();
    expect(removeTransformOnFrame(body, { lifted, groups: [] })).toBeNull();
  });
});

describe('Remove Transform no replay (menu e Ctrl+Shift+Z)', () => {
  const OPTIONS: ReplayOptions = { menuItems: { 'Remove Transform': [545, 501] } };
  // Um grupo 200×100 em 100,100–300,200 escalado 150% e girado 30° pelo canto de cima à esquerda, por cima de um oval solto.
  const base: GroupUiScenario = {
    steps: [
      ['rect', [100, 100, 300, 200], '#ff0000', '#000000'],
      ['selectrect', [90, 90, 310, 210]],
      ['group'],
      ['deselect'],
      ['oval', [300, 250, 480, 380], '#0000ff', '#000000'],
      ['click', [150, 150]],
      ['transform', 1.5, 1.5, 30, 'top left'],
    ],
    actions: [],
  };
  const KEYS = { key: 'Z', ctrl: true, shift: true };
  const MENU = { clickWindow: [545, 501] };
  const UNDO = { key: 'Z', ctrl: true };
  const REDO = { key: 'Y', ctrl: true };
  const run = (actions: Record<string, unknown>[], scenario = base) => replayGroupScenario({ ...scenario, actions }, OPTIONS);
  const element = (r: ReturnType<typeof run>) => r.content.elements[0]!;

  it('menu e Ctrl+Shift+Z dão o mesmo conteúdo e a mesma seleção; é um passo: Ctrl+Z volta ao girado com o grupo selecionado e Ctrl+Y refaz', () => {
    const turned = run([]);
    expect(element(turned).matrix).toBeDefined();
    const byKeys = run([KEYS]);
    const byMenu = run([MENU]);
    expect(element(byKeys).matrix === undefined || (element(byKeys).matrix!.a === 1 && element(byKeys).matrix!.b === 0 && element(byKeys).matrix!.c === 0 && element(byKeys).matrix!.d === 1)).toBe(true);
    expect(byMenu.content).toEqual(byKeys.content);
    expect(byMenu.selection).toEqual(byKeys.selection);
    expect(byKeys.selection?.groups).toEqual([0]);
    // Um passo de Desfazer: volta ao girado, ainda selecionado; Ctrl+Y refaz.
    const undone = run([KEYS, UNDO]);
    expect(undone.content).toEqual(turned.content);
    expect(undone.selection?.groups).toEqual([0]);
    expect(run([KEYS, UNDO, REDO]).content).toEqual(byKeys.content);
    expect(run([MENU, UNDO]).content).toEqual(turned.content);
  });

  it('o segundo Ctrl+Shift+Z grava um passo vazio: o Ctrl+Z seguinte não muda nada e o outro devolve o giro', () => {
    const once = run([KEYS]);
    expect(run([KEYS, KEYS]).content).toEqual(once.content);
    expect(run([KEYS, KEYS, UNDO]).content).toEqual(once.content);
    expect(run([KEYS, KEYS, UNDO, UNDO]).content).toEqual(run([]).content);
  });

  it('sem elemento na seleção (nada, só forma solta, Ctrl+A só com formas) não grava passo: depois de uma seta, o Ctrl+Z desfaz a seta', () => {
    const loose: GroupUiScenario = { steps: [['oval', [300, 250, 480, 380], '#0000ff', '#000000']], actions: [] };
    const start = run([], loose);
    const picked = [{ click: [390, 315] }];
    expect(run([KEYS], loose).content, 'nada selecionado').toEqual(start.content);
    for (const select of [picked, [{ key: 'A', ctrl: true }]]) {
      const arrowed = run([...select, { vk: 39 }], loose);
      expect(arrowed.content, 'a seta mexeu').not.toEqual(start.content);
      expect(run([...select, { vk: 39 }, KEYS], loose).content, 'Ctrl+Shift+Z não muda nada').toEqual(arrowed.content);
      expect(run([...select, { vk: 39 }, KEYS, UNDO], loose).content, 'Ctrl+Z desfaz a seta').toEqual(start.content);
    }
  });
});

// ---------- Free Transform com vários elementos ----------

describe('Free Transform com vários elementos', () => {
  const G1 = group(rect(100, 100, 200, 180));
  const G2 = group(rect(250, 150, 350, 250));
  const two = content(emptyShape(), [G1, G2]);
  const selTwo = groupsOnly(emptyShape(), [0, 1]);
  const oval = rect(380, 250, 430, 300);
  const mixedContent = content(oval, [group(rect(100, 100, 250, 200))]);
  const mixedSel: FrameSelection = { lifted: selectAll(oval), groups: [0] };
  const quad = (l: number, t: number, r: number, b: number): Quad => [[l, t], [r, t], [r, b], [l, b]];

  it('isMultiTransform: dois elementos, ou parte solta + elemento; não com um elemento sozinho, só parte solta ou nada', () => {
    expect(isMultiTransform(selTwo)).toBe(true);
    expect(isMultiTransform(mixedSel)).toBe(true);
    expect(isMultiTransform(selAlone)).toBe(false);
    expect(isMultiTransform({ lifted: selectAll(oval), groups: [] })).toBe(false);
    expect(isMultiTransform(groupsOnly(emptyShape(), []))).toBe(false);
  });

  it('multiTransformView: caixa alinhada sem traço (traço 4 dá a mesma), ponto no centro; sel.box e sel.pivot quando existem; null num elemento sozinho', () => {
    const v = multiTransformView(two, selTwo)!;
    expect(v.box).toEqual(quad(100, 100, 350, 250));
    expect(v.pivot).toEqual([225, 175]);
    const thick4 = { color: '#000000', thickness: 4 };
    const thick = content(emptyShape(), [group(rect(100, 100, 200, 180, RED, thick4)), group(rect(250, 150, 350, 250, RED, thick4))]);
    expect(multiTransformView(thick, selTwo)!.box).toEqual(quad(100, 100, 350, 250));
    const own = quad(90, 90, 300, 300);
    const v2 = multiTransformView(two, { ...selTwo, box: own, pivot: [120, 130] })!;
    expect(v2.box).toBe(own);
    expect(v2.pivot).toEqual([120, 130]);
    expect(multiTransformView(alone, selAlone)).toBeNull();
    expect(multiTransformView(mixedContent, mixedSel)!.box).toEqual(quad(100, 100, 430, 300));
  });

  it('frameTransformView: elemento sozinho = elementTransformView (meio traço), seleção múltipla = multiTransformView', () => {
    expect(frameTransformView(alone, selAlone)).toEqual(elementTransformView(alone, selAlone));
    expect(frameTransformView(two, selTwo)).toEqual(multiTransformView(two, selTwo));
    expect(frameTransformView(content(oval), { lifted: selectAll(oval), groups: [] })).toBeNull();
  });

  it('Options: Distort e Envelope desabilitados com dois grupos e habilitados com grupo + forma solta', () => {
    expect(optionEnabled('distort', selectionHasShape(two, selTwo))).toBe(false);
    expect(optionEnabled('envelope', selectionHasShape(two, selTwo))).toBe(false);
    expect(optionEnabled('distort', selectionHasShape(mixedContent, mixedSel))).toBe(true);
    expect(optionEnabled('envelope', selectionHasShape(mixedContent, mixedSel))).toBe(true);
  });

  it('beginMultiGesture: null num elemento sozinho, só com parte solta e fora das zonas; o canto é o da caixa sem traço', () => {
    expect(beginMultiGesture(alone, selAlone, [300.5, 200.5], 1)).toBeNull();
    expect(beginMultiGesture(content(oval), { lifted: selectAll(oval), groups: [] }, [430, 300], 1)).toBeNull();
    expect(beginMultiGesture(two, selTwo, [1000, 1000], 1)).toBeNull();
    expect(beginMultiGesture(two, selTwo, [350, 250], 1)!.zone).toEqual({ kind: 'scale', handle: 'br' });
  });

  it('escala pelo canto +40,+20: mesma matriz 290/250 × 170/150 nos dois, (100,100) parado, conteúdo intacto; box nova e ponto no centro dela', () => {
    const frozen = deepFreeze(content(emptyShape(), [G1, G2]));
    const frozenSel = deepFreeze({ ...selTwo });
    const g = beginMultiGesture(frozen, frozenSel, [350, 250], 1)!;
    const out = elementGestureAt(g, [390, 270], NO_MODS);
    for (const i of [0, 1]) {
      const m = out.content.elements[i]!.matrix!;
      expect(close(m.a, 290 / 250) && close(m.d, 170 / 150) && close(m.b, 0) && close(m.c, 0)).toBe(true);
      expect(out.content.elements[i]!.shape).toBe([G1, G2][i]!.shape);
    }
    const f = applyMatrix(out.content.elements[0]!.matrix!, [100, 100]);
    expect(close(f[0], 100, 0.06) && close(f[1], 100, 0.06)).toBe(true);
    const box = out.selection!.box!;
    expect(close(box[0][0], 100, 0.06) && close(box[0][1], 100, 0.06) && close(box[2][0], 390, 0.06) && close(box[2][1], 270, 0.06)).toBe(true);
    expect(out.selection!.pivot).toBeUndefined();
    const mid = multiTransformView(out.content, out.selection!)!.pivot;
    expect(close(mid[0], 245, 0.06) && close(mid[1], 185, 0.06)).toBe(true);
    expect(elementGestureAt(g, [390, 270], NO_MODS).content).toEqual(out.content);
  });

  it('giro em volta do ponto e inclinação da borda de cima: a mesma afim em todos; a caixa gira/inclina junto', () => {
    const rot = elementGestureAt(beginMultiGesture(two, selTwo, [358, 92], 1)!, [379, 165], NO_MODS);
    const m0 = rot.content.elements[0]!.matrix!;
    expect(rot.content.elements[1]!.matrix).toEqual(m0);
    expect(close(m0.a * m0.a + m0.b * m0.b, 1, 1e-6)).toBe(true);
    const c = applyMatrix(m0, [225, 175]);
    expect(close(c[0], 225, 0.05) && close(c[1], 175, 0.05)).toBe(true);
    const want = applyMatrix(m0, [350, 100]);
    expect(close(rot.selection!.box![1][0], want[0], 1e-6) && close(rot.selection!.box![1][1], want[1], 1e-6)).toBe(true);
    const skew = elementGestureAt(beginMultiGesture(two, selTwo, [150, 100], 1)!, [190, 100], NO_MODS);
    const m = skew.content.elements[0]!.matrix!;
    expect(close(m.c, -40 / 150, 1e-6)).toBe(true);
    expect(skew.content.elements[1]!.matrix).toEqual(m);
    const fixed = applyMatrix(m, [300, 250]);
    expect(close(fixed[1], 250, 0.05)).toBe(true);
  });

  it('twipTranslation: tx, ty no twip; a, b, c, d iguais', () => {
    const m = twipTranslation({ a: 1.1, b: 0.2, c: -0.3, d: 0.9, tx: 10.0234, ty: -3.9777 });
    expect(m).toEqual({ a: 1.1, b: 0.2, c: -0.3, d: 0.9, tx: 10, ty: -4 });
  });

  it('grupo + forma solta: a forma solta fica levantada com a mesma afim (reshaped) e funde ao soltar', () => {
    const g = beginMultiGesture(mixedContent, mixedSel, [430, 300], 1)!;
    expect(g.zone).toEqual({ kind: 'scale', handle: 'br' });
    const out = elementGestureAt(g, [470, 320], NO_MODS);
    const m = out.content.elements[0]!.matrix!;
    expect(close(m.a, 370 / 330) && close(m.d, 220 / 200)).toBe(true);
    expect(out.selection!.lifted.transform!.reshaped).toBe(true);
    expect(out.selection!.groups).toEqual([0]);
    expect(out.content.shape).toBe(mixedContent.shape);
    const pv = multiTransformView(out.content, out.selection!)!.pivot;
    expect(close(pv[0], 285, 0.06) && close(pv[1], 210, 0.06)).toBe(true);
  });

  it('zona Move e ponto: mover translada grupos, parte solta, box e pivot; arrastar o ponto o põe no twip sem mudar caixa nem conteúdo', () => {
    const boxed: FrameSelection = { ...selTwo, box: quad(90, 90, 300, 300), pivot: [150, 150] };
    const moved = moveFrameSelection(two, boxed, 10.01, 5);
    expect(moved.selection!.box).toEqual([[100, 95], [310, 95], [310, 305], [100, 305]]);
    expect(moved.selection!.pivot).toEqual([160, 155]);
    const g = beginMultiGesture(two, selTwo, [225, 175], 1)!;
    expect(g.zone.kind).toBe('pivot');
    const out = elementGestureAt(g, [100.03, 100], NO_MODS);
    expect(out.content).toBe(two);
    expect(out.selection!.pivot).toEqual([100.05, 100]);
    expect(out.selection!.box).toBeUndefined();
  });

  it('Drawing Object na seleção múltipla recebe a matriz como o grupo', () => {
    const dobj: GroupElement = { ...G2, drawingObject: true };
    const c = content(emptyShape(), [G1, dobj]);
    const out = elementGestureAt(beginMultiGesture(c, selTwo, [350, 250], 1)!, [390, 270], NO_MODS);
    expect(out.content.elements[1]!.matrix).toEqual(out.content.elements[0]!.matrix);
    expect(out.content.elements[1]!.drawingObject).toBe(true);
  });

  it('depois de soltar a caixa continua transformada e o arraste seguinte usa os eixos dela, com o canto oposto parado', () => {
    const rot = elementGestureAt(beginMultiGesture(two, selTwo, [358, 92], 1)!, [379, 165], NO_MODS);
    const view = multiTransformView(rot.content, rot.selection!)!;
    expect(view.box).toBe(rot.selection!.box);
    const br = view.box[2];
    const g = beginMultiGesture(rot.content, rot.selection!, br, 1)!;
    expect(g.zone).toEqual({ kind: 'scale', handle: 'br' });
    const next = elementGestureAt(g, [br[0] + 10, br[1] + 10], NO_MODS);
    const tl = view.box[0];
    const nb = next.selection!.box!;
    expect(close(nb[0][0], tl[0], 0.06) && close(nb[0][1], tl[1], 0.06)).toBe(true);
    expect(next.content.elements[0]!.matrix).not.toEqual(rot.content.elements[0]!.matrix);
  });

  it('redoneSelection: a seleção múltipla volta sem box e sem pivot; elemento sozinho, parte solta sozinha e null: o mesmo objeto', () => {
    const boxed = { ...selTwo, box: quad(1, 1, 2, 2), pivot: [1, 1] as Point };
    const r = redoneSelection(boxed)!;
    expect('box' in r).toBe(false);
    expect('pivot' in r).toBe(false);
    expect(r.groups).toEqual([0, 1]);
    const one = { ...selAlone, pivot: [1, 1] as Point };
    expect(redoneSelection(one)).toBe(one);
    const loose = { lifted: selectAll(oval), groups: [] as number[] };
    expect(redoneSelection(loose)).toBe(loose);
    expect(redoneSelection(null)).toBeNull();
  });

  it('box acompanha a seleção entre as funções de seleção', () => {
    const b = quad(1, 2, 3, 4);
    const boxed: FrameSelection = { ...selTwo, box: b };
    expect(frameSelectionOf({ layer: 0, frame: 0, lifted: boxed.lifted, groups: [0, 1], box: b }).box).toBe(b);
    expect(placeFrameSelection({ layer: 0, frame: 0 }, boxed).box).toBe(b);
    expect('box' in placeFrameSelection({ layer: 0, frame: 0 }, selTwo)).toBe(false);
    const placed = { layer: 0, frame: 0, lifted: boxed.lifted, groups: [0, 1], box: b };
    expect(stageParts(placed)[0]!.selection.box).toBe(b);
    expect(placeStageSelection(0, [{ layer: 0, selection: boxed }], 0)!.box).toBe(b);
    expect('box' in placeStageSelection(0, [{ layer: 0, selection: boxed }, { layer: 1, selection: groupsOnly(emptyShape(), [0]) }], 0)!).toBe(false);
    const arr = arrangeSelection(two, { ...boxed, groups: [0] }, 'front')!;
    expect(arr.selection!.box).toBe(b);
    expect(resetElementPivot(two, { ...boxed, pivot: [1, 1] })!.selection).toEqual({ lifted: boxed.lifted, groups: [0, 1], box: b });
    expect(toggleGroup(boxed, 0)!.box).toBeUndefined();
    const tr = transformFrameSelectionBy(two, boxed, scaleAbout([0, 0], 2, 2));
    expect(tr.selection!.box).toEqual([[2, 4], [6, 4], [6, 8], [2, 8]]);
    const rm = removeTransformOnFrame(tr.content, { ...tr.selection!, pivot: [5, 5] })!;
    expect(rm.selection!.box).toBeUndefined();
    expect(rm.selection!.pivot).toBeUndefined();
  });

  it('Flip/Rotate 90° numa seleção múltipla com pivot gira em volta dele e leva a caixa', () => {
    const sel: FrameSelection = { ...selTwo, pivot: [100, 100], box: quad(100, 100, 350, 250) };
    const out = transformCommandOnFrame(two, sel, 'Rotate 90° CW')!;
    const b = out.selection!.box!;
    expect(close(b[0][0], 100) && close(b[0][1], 100)).toBe(true);
    expect(close(b[1][0], 100) && close(b[1][1], 350)).toBe(true);
  });
});

describe('um passo de Desfazer por arraste (replayGroupScenario)', () => {
  const scene: GroupUiScenario = {
    steps: [
      ['rect', [100, 100, 200, 180], '#ff0000', '#000000', 1],
      ['selectrect', [90, 90, 210, 190]],
      ['group'],
      ['deselect'],
      ['rect', [250, 150, 350, 250], '#0000ff', '#000000', 1],
      ['selectrect', [240, 140, 360, 260]],
      ['group'],
      ['deselect'],
    ],
    actions: [],
  };
  const OPTS: ReplayOptions = { optionsButton: [1603, 638] };
  const prefix = [{ click: [540, 390] }, { key: '\u001b' }, { key: 'V' }, { key: 'A', ctrl: true }, { key: 'Q' }];
  const run = (actions: Record<string, unknown>[]) => replayGroupScenario({ ...scene, actions: [...prefix, ...actions] }, OPTS);
  const drag = { path: [[350, 250], [370, 260], [390, 270]] };

  it('Ctrl+Z volta conteúdo, grupos e a caixa de antes; Ctrl+Y refaz o conteúdo com os dois selecionados e sem box (caixa alinhada)', () => {
    const before = run([]);
    const after = run([drag]);
    const undone = run([drag, { key: 'Z', ctrl: true }]);
    const redone = run([drag, { key: 'Z', ctrl: true }, { key: 'Y', ctrl: true }]);
    expect(after.content).not.toEqual(before.content);
    expect(after.selection!.box).toBeDefined();
    expect(undone.content).toEqual(before.content);
    expect(undone.selection!.groups).toEqual([0, 1]);
    expect(undone.selection!.box).toBeUndefined();
    expect(redone.content).toEqual(after.content);
    expect(redone.selection!.groups).toEqual([0, 1]);
    expect(redone.selection!.box).toBeUndefined();
    // Dois arrastes são dois passos: um Ctrl+Z desfaz só o último.
    const twice = run([drag, { path: [[390, 270], [400, 280]] }, { key: 'Z', ctrl: true }]);
    expect(twice.content).toEqual(after.content);
  });
});

// ---------- acertos das transformações ----------

describe('conta única de Flip e Rotate 90°', () => {
  const CMDS: TransformCommand[] = ['Flip Horizontal', 'Flip Vertical', 'Rotate 90° CW', 'Rotate 90° CCW'];

  it('transformCommandMatrix é a conta única de Flip e Rotate 90°: applyTransformCommand(sel, cmd) = transformSelection(sel, transformCommandMatrix(cmd, transformView(sel).pivot)) e transformCommandOnFrame de um elemento = transformFrameSelectionBy(content, sel, transformCommandMatrix(cmd, elementTransformView(content, sel).pivot)), nos quatro comandos; groupTransform.ts não define outra', () => {
    const loose = rect(100, 100, 200, 160);
    const lifted = selectAll(loose);
    const el = { ...group(rect(100, 100, 300, 200)), pivot: [120, 130] as Point };
    const c = content(emptyShape(), [el]);
    for (const cmd of CMDS) {
      expect(applyTransformCommand(lifted, cmd)).toEqual(transformSelection(lifted, transformCommandMatrix(cmd, transformView(lifted).pivot)));
      const pivot = elementTransformView(c, selAlone)!.pivot;
      expect(transformCommandOnFrame(c, selAlone, cmd)).toEqual(transformFrameSelectionBy(c, selAlone, transformCommandMatrix(cmd, pivot)));
    }
    expect(transformCommandMatrix('Flip Horizontal', [10, 0])).toEqual(scaleAbout([10, 0], -1, 1));
    expect(transformCommandMatrix('Rotate 90° CCW', [10, 5])).toEqual(rotateAbout([10, 5], -90));
    const text = readFileSync(new URL('./groupTransform.ts', import.meta.url), 'utf8');
    expect(text).not.toContain('function commandMatrix');
  });
});

describe('ponto de transformação do elemento', () => {
  const asymmetric = group(rect(100, 100, 300, 200), [group(rect(100, 100, 140, 130, BLUE))]);
  const onTwips = (v: number) => Math.abs(v * 20 - Math.round(v * 20)) < 1e-9;

  it('elementGestureAt na zona pivot de um elemento sozinho grava GroupElement.pivot nas coordenadas do conteúdo (quantize(M⁻¹·p)) e devolve a mesma seleção; na seleção múltipla continua em sel.pivot; não muta', () => {
    const turned = deepFreeze(content(emptyShape(), [withMatrix(asymmetric, rotateAbout([200, 150], 30))]));
    const g = beginElementGesture(turned, selAlone, [200, 150], 1)!;
    expect(g.zone).toEqual({ kind: 'pivot' });
    const out = elementGestureAt(g, [260, 190], NO_MODS);
    expect(out.selection).toBe(selAlone);
    const e = out.content.elements[0]!;
    const back = applyMatrix(turned.elements[0]!.matrix!, e.pivot!);
    expect(close(back[0], 260, 0.1) && close(back[1], 190, 0.1)).toBe(true);
    expect(e.pivot!.every((v) => onTwips(v))).toBe(true);
    expect(e.shape).toBe(asymmetric.shape);
    expect(e.matrix).toBe(turned.elements[0]!.matrix);
    // Seleção múltipla: o ponto fica em sel.pivot e o conteúdo é o mesmo.
    const two = content(emptyShape(), [g200, group(rect(400, 100, 500, 200, BLUE))]);
    const multi = groupsOnly(emptyShape(), [0, 1]);
    const mg = beginMultiGesture(two, multi, multiTransformView(two, multi)!.pivot, 1)!;
    const mo = elementGestureAt(mg, [310.03, 120], NO_MODS);
    expect(mo.content).toBe(two);
    expect(mo.selection!.pivot).toEqual([310.05, 120]);
  });

  it('elementTransformView usa elementPivot(e) = gridApply(M, pivot) e ignora sel.pivot num elemento sozinho; sem pivot, o centro da caixa', () => {
    const m = rotateAbout([200, 150], 30);
    const e = { ...withMatrix(g200, m), pivot: [120, 130] as Point };
    expect(elementPivot(e)).toEqual(gridApply(m, [120, 130]));
    expect(elementPivot(g200)).toBeNull();
    const view = elementTransformView(content(emptyShape(), [e]), { ...selAlone, pivot: [1, 1] })!;
    expect(view.pivot).toEqual(gridApply(m, [120, 130]));
    expect(elementTransformView(content(emptyShape(), [withMatrix(g200, m)]), selAlone)!.pivot[0]).toBeCloseTo(200, 6);
  });

  it('setElementPivot: pivot = quantize(M⁻¹·p); matriz sem inversa devolve o próprio elemento; não muta', () => {
    const e = deepFreeze(withMatrix(g200, scaleAbout([0, 0], 2, 2)));
    expect(setElementPivot(e, [300, 200]).pivot).toEqual([150, 100]);
    expect(setElementPivot(e, [300.1, 200]).pivot).toEqual([150.05, 100]);
    const flat = withMatrix(g200, { a: 0, b: 0, c: 0, d: 0, tx: 0, ty: 0 });
    expect(setElementPivot(flat, [1, 1])).toBe(flat);
  });

  it('transformCommandOnFrame gira e espelha em volta do ponto do elemento, que fica parado (CW e Flip H seguidos em volta de (300,200) → [200,0,300,200]); o ponto vale também depois de soltar (seleção nova sem pivot)', () => {
    const start = setElementPivot(asymmetric, [300, 200]);
    const c = content(emptyShape(), [start]);
    const cw = transformCommandOnFrame(c, selAlone, 'Rotate 90° CW')!;
    expect(groupBounds(cw.content.elements[0]!)).toEqual({ minX: 300, minY: 0, maxX: 400, maxY: 200 });
    const m = cw.content.elements[0]!.matrix!;
    expect([m.a, m.b, m.c, m.d].map((v) => v + 0)).toEqual([0, 1, -1, 0]);
    expect(elementPivot(cw.content.elements[0]!)).toEqual([300, 200]);
    // Seleção nova (soltou e selecionou de novo): o ponto continua no elemento.
    const fresh = groupsOnly(emptyShape(), [0]);
    const fh = transformCommandOnFrame(cw.content, fresh, 'Flip Horizontal')!;
    expect(groupBounds(fh.content.elements[0]!)).toEqual({ minX: 200, minY: 0, maxX: 300, maxY: 200 });
    const m2 = fh.content.elements[0]!.matrix!;
    expect([m2.a, m2.b, m2.c, m2.d].map((v) => v + 0)).toEqual([0, 1, 1, 0]);
  });
});

describe('W/H na grade do original', () => {
  const M0: Matrix = { a: 70945 / 65536, b: 40960 / 65536, c: -49152 / 65536, d: 85134 / 65536, tx: 1920 / 20, ty: -3397 / 20 };
  const turned = (): FrameContent => content(emptyShape(), [withMatrix(group(rect(100, 100, 300, 200, RED, null)), M0)]);
  const U = (v: number) => Math.round(v * 65536);

  it("resizeSelectionToTwips: W = 2000 no grupo [70945, 40960, −49152, 85134], tx 1920, ty −3397 dá f = 22482, a' = 24338, c' = −16861, tx' = 1372 e b, d, ty iguais; H com o topo; um eixo não muda o outro; identidade W = 100 em 200 → a = 0,5 e X igual; null com parte solta, alvo igual ou 0; não muta", () => {
    const c = deepFreeze(turned());
    const box0 = selectionBox(c, selAlone)!;
    expect([Math.round(box0.minX * 20), Math.round(box0.maxX * 20)]).toEqual([1085, 6915]);
    const w = resizeSelectionToTwips(c, selAlone, { w: 2000 })!;
    const m = w.content.elements[0]!.matrix!;
    expect([U(m.a), U(m.b), U(m.c), U(m.d), m.tx * 20, m.ty * 20]).toEqual([24338, 40960, -16861, 85134, 1372, -3397]);
    expect(w.selection).toEqual({ lifted: selAlone.lifted, groups: [0] });
    expect(w.content.elements[0]!.shape).toBe(c.elements[0]!.shape);
    // H usa o topo e não mexe em a, c.
    const top = Math.round(box0.minY * 20);
    const hh = Math.round(box0.maxY * 20) - top;
    const h = resizeSelectionToTwips(c, selAlone, { h: 2000 })!;
    const hm = h.content.elements[0]!.matrix!;
    const f = Math.round((65536 * 2000) / hh);
    expect([U(hm.a), U(hm.c)]).toEqual([70945, -49152]);
    expect(U(hm.b)).toBe(Math.round((f * 40960) / 65536));
    expect(U(hm.d)).toBe(Math.round((f * 85134) / 65536));
    // Os dois eixos de uma vez = um depois do outro.
    const both = resizeSelectionToTwips(c, selAlone, { w: 2000, h: 2000 })!;
    const bm = both.content.elements[0]!.matrix!;
    expect([U(bm.a), U(bm.c), bm.tx * 20]).toEqual([24338, -16861, 1372]);
    expect([U(bm.b), U(bm.d)]).toEqual([U(hm.b), U(hm.d)]);
    // Identidade: W = 100 em 200 dá a = 0,5 com X igual.
    const plain = content(emptyShape(), [g200]);
    const half = resizeSelectionToTwips(plain, selAlone, { w: 2000 })!;
    expect(half.content.elements[0]!.matrix!.a).toBe(0.5);
    expect(groupBounds(half.content.elements[0]!)!.minX).toBe(groupBounds(g200)!.minX);
    // null.
    const loose = rect(0, 0, 100, 100);
    expect(resizeSelectionToTwips(content(loose, [g200]), { lifted: selectAll(loose), groups: [0] }, { w: 1000 })).toBeNull();
    expect(resizeSelectionToTwips(c, selAlone, { w: 5830 })).toBeNull();
    expect(resizeSelectionToTwips(c, selAlone, { w: 0 })).toBeNull();
    expect(resizeSelectionToTwips(c, selAlone, {})).toBeNull();
    expect(resizeSelectionToTwips(c, groupsOnly(emptyShape(), []), { w: 100 })).toBeNull();
  });

  it('resizeSelectionTo com cadeado: a outra medida alvo é truncada a twips e cada eixo usa o seu fator; sem cadeado, W só mexe em a, c e tx', () => {
    const c = turned();
    const box = selectionBox(c, selAlone)!;
    const h0 = Math.round(box.maxY * 20) - Math.round(box.minY * 20);
    const w0 = Math.round(box.maxX * 20) - Math.round(box.minX * 20);
    const out = resizeSelectionTo(c, selAlone, 'w', 100, true)!;
    const wantH = Math.floor((h0 * 2000) / w0 + 1e-9);
    const m = out.content.elements[0]!.matrix!;
    expect(U(m.a)).toBe(24338);
    expect(U(m.b)).toBe(Math.round((Math.round((65536 * wantH) / h0) * 40960) / 65536));
    expect(U(m.d)).toBe(Math.round((Math.round((65536 * wantH) / h0) * 85134) / 65536));
    const free = resizeSelectionTo(c, selAlone, 'w', 100, false)!;
    expect(U(free.content.elements[0]!.matrix!.b)).toBe(40960);
  });
});

describe('W/H de um Graphic pela caixa medida', () => {
  it('resizeSelectionTo com a caixa medida escala pela união', async () => {
    const { loopingSceneOf } = await import('./loopingScenario');
    const { instanceSizeBox } = await import('./looping');
    const { frameContentAt } = await import('./document');
    const colors = ['#ff0000', '#ff8000', '#e0e000'];
    const doc = loopingSceneOf({
      colors,
      keyframes: [{ start: 1, duration: 4, elements: [{ type: 'instance', raw: '100 100 52 40 1 0 0 1 100 100', symbol: 'Num', symbolType: 'graphic', itemType: 'graphic', firstFrame: 1 }] }],
      symbols: [{ name: 'Num', itemType: 'graphic', layers: [{ name: 'Layer 1', keyframes: colors.map((_, k) => ({ start: k + 1, duration: 1, elements: [{ type: 'shape', raw: `${18 * k} 0 16 40 1 0 0 1 8 20` }] })) }] }],
    });
    const content = frameContentAt(doc, 0, 0)!;
    const sel = groupsOnly(content.shape, [0]);
    const measure = instanceSizeBox(content.elements[0]!, doc.library!)!;
    // A união dos três quadros: 52 × 40; a caixa do quadro 1 só tem 16 de largura.
    expect(measure.maxX - measure.minX).toBe(52);
    expect(selectionBox(content, sel)!.maxX - selectionBox(content, sel)!.minX).toBe(16);
    // W = 104 pela união: a escala é 2, o registro fica parado.
    const edit = resizeSelectionTo(content, sel, 'w', 104, false, measure)!;
    expect(edit.content.elements[0]!.matrix).toMatchObject({ a: 2, d: 1, tx: 100, ty: 100 });
    // Sem a medida o 104 seria 6,5 vezes: a conta de antes (a caixa do quadro 1).
    expect(resizeSelectionTo(content, sel, 'w', 104, false)!.content.elements[0]!.matrix!.a).toBe(6.5);
    // O mesmo valor da união não faz nada; H com o cadeado leva a largura junto.
    expect(resizeSelectionTo(content, sel, 'w', 52, false, measure)).toBeNull();
    const locked = resizeSelectionTo(content, sel, 'h', 80, true, measure)!;
    expect(locked.content.elements[0]!.matrix).toMatchObject({ a: 2, d: 2 });
    // Não muta o conteúdo de entrada.
    expect(content.elements[0]!.matrix).toMatchObject({ a: 1 });
  });
});

// ---------- W/H da forma solta e a afim acumulada que o painel Transform mostra ----------

describe('resizeLooseSelection: W e H do Properties numa forma solta', () => {
  const thick = { color: '#000000', thickness: 4 };
  const looseRect = rect(100, 100, 300, 200, RED, thick);
  const sel: FrameSelection = { lifted: selectAll(looseRect), groups: [] };
  const base = content(looseRect);
  const box = (s: FrameSelection | null) => {
    const b = shapeBounds({ edges: s!.lifted.floating.edges.map((e) => ({ ...e })) });
    return [b!.minX + s!.lifted.dx, b!.minY + s!.lifted.dy, b!.maxX + s!.lifted.dx, b!.maxY + s!.lifted.dy];
  };

  it('resizeLooseSelection: retângulo e oval de traço 4, W 100 e H 40, esquerda e topo parados, caixa sem traço, pontos na grade de twips, traço continua 4', () => {
    for (const shape of [looseRect, ovalShape({ left: 100, top: 100, right: 300, bottom: 200 }, RED, thick)]) {
      const s: FrameSelection = { lifted: selectAll(shape), groups: [] };
      const w = resizeLooseSelection(content(shape), s, 'w', 100, false)!;
      expect(box(w.selection)).toEqual([100, 100, 200, 200]);
      const h = resizeLooseSelection(content(shape), s, 'h', 40, false)!;
      expect(box(h.selection)).toEqual([100, 100, 300, 140]);
      for (const e of w.selection!.lifted.floating.edges) if (e.stroke) expect(e.stroke.thickness).toBe(4);
      for (const p of w.selection!.lifted.floating.edges.flatMap((e) => [e.seg.a, e.seg.b])) expect(close(p[0] * 20, Math.round(p[0] * 20), 1e-6) && close(p[1] * 20, Math.round(p[1] * 20), 1e-6)).toBe(true);
    }
    // O desenho do quadro só muda ao soltar.
    expect(resizeLooseSelection(base, sel, 'w', 100, false)!.content).toBe(base);
  });

  it('com o cadeado o outro lado acompanha (W 100 → H 50; H 40 → W 80), truncado no twip', () => {
    expect(box(resizeLooseSelection(base, sel, 'w', 100, true)!.selection)).toEqual([100, 100, 200, 150]);
    expect(box(resizeLooseSelection(base, sel, 'h', 40, true)!.selection)).toEqual([100, 100, 180, 140]);
    // 33,33 x 3 não cabe no twip: 33,3333... fica no twip de baixo.
    const odd = resizeLooseSelection(base, sel, 'w', 33.33, true)!.selection;
    expect(box(odd)[2]! - box(odd)[0]!).toBeCloseTo(33.3, 1);
  });

  it('só o preenchimento selecionado: os traços ficam, arestas novas sem traço (ao soltar)', () => {
    const fillOnly: FrameSelection = { lifted: marqueeSelect(looseRect, { left: 150, top: 120, right: 250, bottom: 180 }), groups: [] };
    const edit = resizeLooseSelection(base, fillOnly, 'w', 40, false);
    expect(edit).not.toBeNull();
    // O que o retângulo de seleção pegou (a parte de dentro, sem traço) é o que escala; o resto do desenho continua com o traço de 4.
    expect(edit!.selection!.lifted.rest.edges.some((e) => e.stroke?.thickness === 4)).toBe(true);
    for (const e of edit!.selection!.lifted.floating.edges) expect(e.stroke ?? null).toBeNull();
  });

  it('valor igual, <= 0 ou caixa 0: null', () => {
    expect(resizeLooseSelection(base, sel, 'w', 200, false)).toBeNull();
    expect(resizeLooseSelection(base, sel, 'h', 100, true)).toBeNull();
    expect(resizeLooseSelection(base, sel, 'w', 0, false)).toBeNull();
    expect(resizeLooseSelection(base, sel, 'w', -4, true)).toBeNull();
  });

  it('seleção mista: null (não conferida); resizeSelectionTo roteia a forma solta para resizeLooseSelection', () => {
    const g = group(rect(400, 100, 500, 200));
    const mixed: FrameSelection = { lifted: selectAll(looseRect), groups: [0] };
    expect(resizeSelectionTo(content(looseRect, [g]), mixed, 'w', 100, false)).toBeNull();
    const viaRoute = resizeSelectionTo(base, sel, 'w', 100, false)!;
    expect(box(viaRoute.selection)).toEqual([100, 100, 200, 200]);
  });
});

describe('applied: a afim acumulada da seleção', () => {
  it('transformFrameSelectionBy compõe applied só na seleção múltipla; transformSelection compõe transform.applied; redoneSelection tira applied; frameSelectionOf/placeFrameSelection copiam applied', () => {
    const a = group(rect(0, 0, 100, 100));
    const b = group(rect(200, 0, 300, 100));
    const c = content(emptyShape(), [a, b]);
    const m1 = scaleAbout([150, 50], 2, 1);
    const multi = transformFrameSelectionBy(c, groupsOnly(emptyShape(), [0, 1]), m1);
    expect(multi.selection!.applied).toMatchObject({ a: 2, b: 0, c: 0, d: 1, tx: 0, ty: 0 });
    const twice = transformFrameSelectionBy(multi.content, multi.selection!, scaleAbout([150, 50], 1, 3));
    expect(twice.selection!.applied).toMatchObject({ a: 2, d: 3 });
    // Um elemento sozinho guarda a escala na matriz dele, não em applied.
    const one = transformFrameSelectionBy(c, groupsOnly(emptyShape(), [0]), m1);
    expect(one.selection!.applied).toBeUndefined();
    // Identidade de volta: sem a chave.
    const back = transformFrameSelectionBy(twice.content, twice.selection!, scaleAbout([150, 50], 0.5, 1 / 3));
    expect(back.selection!.applied).toBeUndefined();
    // A parte solta: transformSelection.
    const loose = selectAll(rect(0, 0, 100, 100));
    const lt = transformSelection(loose, rotateAbout([50, 50], 90));
    expect(lt.transform!.applied).toMatchObject({ a: 0, b: 1, c: -1, d: 0, tx: 0, ty: 0 });
    expect(transformSelection(lt, rotateAbout([50, 50], -90)).transform!.applied).toBeUndefined();
    expect(transformSelection(loose, translation(10, 10)).transform!.applied).toBeUndefined();
    // redoneSelection, frameSelectionOf e placeFrameSelection.
    expect(redoneSelection(multi.selection)!.applied).toBeUndefined();
    const placed = placeFrameSelection({ layer: 0, frame: 0 }, multi.selection!);
    expect(placed.applied).toEqual(multi.selection!.applied);
    expect(frameSelectionOf(placed).applied).toEqual(multi.selection!.applied);
    // Mover não muda o que o painel mostra.
    expect(moveFrameSelection(multi.content, multi.selection!, 5, 5).selection!.applied).toEqual(multi.selection!.applied);
    // Não muta.
    const frozen = deepFreeze(content(emptyShape(), [a, b]));
    expect(() => transformFrameSelectionBy(frozen, deepFreeze(groupsOnly(emptyShape(), [0, 1])), m1)).not.toThrow();
  });
});

describe('modos da Free Transform em grupos e Drawing Objects', () => {
  const object = (shape: Shape): GroupElement => ({ ...group(shape), drawingObject: true });
  const instance = (shape: Shape): GroupElement => ({ ...group(shape), instance: { symbolId: 'S1', type: 'graphic' } });
  const only = (index = 0): FrameSelection => groupsOnly(emptyShape(), [index]);

  it('transformMenuState: Drawing Object sozinho habilita Distort e Envelope; grupo e instância sozinhos não', () => {
    const c = content(emptyShape(), [group(rect(0, 0, 100, 50)), object(rect(0, 0, 100, 50)), instance(rect(0, 0, 100, 50))]);
    expect(transformMenuState(c, only(0))).toEqual({ enabled: true, distortEnvelope: false });
    expect(transformMenuState(c, only(1))).toEqual({ enabled: true, distortEnvelope: true });
    expect(transformMenuState(c, only(2))).toEqual({ enabled: true, distortEnvelope: false });
    // Grupo + Drawing Object: tem forma, habilita. Sem seleção, nada.
    expect(transformMenuState(c, groupsOnly(emptyShape(), [0, 1])).distortEnvelope).toBe(true);
    expect(transformMenuState(c, null)).toEqual({ enabled: false, distortEnvelope: false });
    // As Options seguem a mesma regra pela tabela (selectionHasShape).
    expect(optionEnabled('distort', selectionHasShape(c, only(1)), true)).toBe(true);
    expect(optionEnabled('distort', selectionHasShape(c, only(0)), true)).toBe(false);
    expect(canDistortFrame(c, only(1))).toBe(true);
    expect(canDistortFrame(c, only(2))).toBe(false);
  });

  it('Distort de um Drawing Object: conteúdo refeito, matriz identidade; grupo e instância sozinhos não mudam; não muta', () => {
    const c = deepFreeze(content(emptyShape(), [object(rect(50, 50, 250, 150)), group(rect(300, 200, 400, 280))]));
    const sel = only(0);
    const mods = { shift: false, alt: false };
    // O canto de cima à direita da caixa com meio traço (250,5; 49,5), apertado em cima dele.
    let g = beginElementGesture(c, sel, [250, 50], 1, 'distort', mods)!;
    expect(g.zone).toEqual({ kind: 'distort', handle: 'tr' });
    expect(g.view.box[1]).toEqual([250.5, 49.5]);
    for (const q of [[260, 42], [290, 20]] as Point[]) g = stepElementGesture(g, q, mods);
    const edit = elementGestureAt(g, [290, 20], mods);
    const done = edit.content.elements[0]!;
    expect(done.matrix).toBeUndefined();
    expect(done.drawingObject).toBe(true);
    // Canto = canto da caixa + deslocamento: a caixa do desenho fica em (49,9; 20,4)–(289,5; 150,1), como no original (ftm-d-dobj: left 49,9, top 20,4, 239,6 x 129,7).
    const b = shapeBounds(done.shape)!;
    expect([b.minX, b.minY, b.maxX - b.minX, b.maxY - b.minY].map((v, i) => Math.abs(v - [49.9, 20.4, 239.6, 129.7][i]!)).every((d) => d <= 0.1)).toBe(true);
    // O outro elemento é o mesmo objeto.
    expect(edit.content.elements[1]).toBe(c.elements[1]);
    // Nenhum deslocamento aceito: a mesma seleção e o mesmo conteúdo.
    const idle = elementGestureAt(beginElementGesture(c, sel, [250, 50], 1, 'distort', mods)!, [290, 20], mods);
    expect(idle.content).toBe(c);
    // Grupo sozinho: o Distort não existe (canDistortFrame) e o gesto não muda nada.
    const lone = beginElementGesture(c, only(1), [400, 200], 1, 'distort', mods);
    const loneEdit = lone && elementGestureAt(stepElementGesture(lone, [440, 170], mods), [440, 170], mods);
    expect(loneEdit?.content ?? c).toBe(c);
  });

  it('Distort da seleção mista: só a forma solta e os Drawing Objects mudam; grupo e instância ficam; a caixa vira o quadrilátero', () => {
    const loose = rect(50, 50, 250, 150);
    const lifted = marqueeSelect(loose, { left: 30, top: 30, right: 280, bottom: 180 });
    const c = deepFreeze(content(loose, [group(rect(300, 200, 400, 280)), object(rect(300, 300, 380, 340))]));
    const sel: FrameSelection = { lifted, groups: [0, 1] };
    const mods = { shift: false, alt: false };
    const view = multiTransformView(c, sel)!;
    const tr = view.box[1];
    let g = beginMultiGesture(c, sel, tr, 1, 'distort', mods)!;
    expect(g.zone).toEqual({ kind: 'distort', handle: 'tr' });
    g = stepElementGesture(g, [tr[0] + 40, tr[1] - 30], mods);
    const edit = elementGestureAt(g, [tr[0] + 40, tr[1] - 30], mods);
    // O grupo comum fica o mesmo objeto; o Drawing Object é refeito; a seleção guarda o quadrilátero.
    expect(edit.content.elements[0]).toBe(c.elements[0]);
    expect(edit.content.elements[1]).not.toBe(c.elements[1]);
    expect(edit.content.elements[1]!.matrix).toBeUndefined();
    expect(edit.selection!.box![1]).toEqual([tr[0] + 40, tr[1] - 30]);
    expect(edit.selection!.lifted.transform?.distorted).toBe(true);
  });

  it('Ctrl no modo livre faz o Distort só com forma solta ou Drawing Object; alignDistortedFrameSelection devolve a caixa alinhada', () => {
    const c = content(emptyShape(), [object(rect(50, 50, 250, 150)), group(rect(300, 200, 400, 280))]);
    const ctrl = { shift: false, alt: false, ctrl: true };
    expect(beginElementGesture(c, only(0), [250, 50], 1, null, ctrl)!.zone).toEqual({ kind: 'distort', handle: 'tr' });
    // O grupo sozinho segue escalando com o Ctrl.
    expect(beginElementGesture(c, only(1), [400, 200], 1, null, ctrl)!.zone.kind).toBe('scale');
    const loose = rect(50, 50, 250, 150);
    const lifted = marqueeSelect(loose, { left: 30, top: 30, right: 280, bottom: 180 });
    const box: Quad = [[49.5, 49.5], [290, 20], [250.5, 150.5], [49.5, 150.5]];
    const sel = { lifted, groups: [0], box, pivot: [150, 100] as Point };
    const aligned = alignDistortedFrameSelection(sel)!;
    expect(aligned.box).toBeUndefined();
    expect(aligned.pivot).toBeUndefined();
    // Caixa paralelogramo (afim): o mesmo objeto.
    const affine = { lifted, groups: [0], box: [[0, 0], [10, 0], [10, 10], [0, 10]] as Quad };
    expect(alignDistortedFrameSelection(affine)).toBe(affine);
    expect(alignDistortedFrameSelection(null)).toBeNull();
  });
});

describe('Envelope em elementos', () => {
  const object = (shape: Shape): GroupElement => ({ ...group(shape), drawingObject: true });
  const bentBy = (box: { minX: number; minY: number; maxX: number; maxY: number }) => dragEnvelope(boxEnvelope(box), boxEnvelope(box), { kind: 'point', index: 2 }, [40, -30], false);

  it('envelopeFrameSelectionBy: Drawing Object refeito sem matriz e com beforeEnvelope; grupo e instância iguais; a parte solta deforma', () => {
    const dobj = withMatrix(object(rect(50, 50, 250, 150, RED, null)), translation(10, 0));
    const grp = group(rect(300, 300, 340, 340));
    const c = content(emptyShape(), [dobj, grp]);
    const sel = groupsOnly(emptyShape(), [0, 1]);
    const box = { minX: 60, minY: 50, maxX: 260, maxY: 150 };
    const env = bentBy(box);
    const edit = envelopeFrameSelectionBy(c, sel, box, env);
    const [out, same] = edit.content.elements;
    expect(same).toBe(grp);
    expect(out!.matrix).toBeUndefined();
    expect(out!.drawingObject).toBe(true);
    // O guardado é o conteúdo de antes, já nas coordenadas de fora (matriz assada).
    expect(shapeBounds(out!.beforeEnvelope!.shape)).toEqual({ minX: 60, minY: 50, maxX: 260, maxY: 150 });
    expect(shapeBounds(out!.shape)!.minY).toBeLessThan(25);
    // O 2º Envelope (sobre o já deformado) não troca o guardado: fica o do primeiro.
    const again = envelopeFrameSelectionBy({ ...edit.content, elements: [out!, grp] }, sel, shapeBounds(out!.shape)!, bentBy(shapeBounds(out!.shape)!));
    expect(again.content.elements[0]!.beforeEnvelope).toBe(out!.beforeEnvelope);
    // Não muta.
    const frozen = deepFreeze(c);
    expect(() => envelopeFrameSelectionBy(frozen, sel, box, env)).not.toThrow();
  });

  it('elementTransformView e elementGestureAt: Drawing Object sozinho tem Envelope na caixa com meio traço; grupo sozinho não; a sessão guarda as alças', () => {
    const dobj = object(rect(50, 50, 250, 150));
    const grp = group(rect(300, 300, 340, 340));
    const c = content(emptyShape(), [dobj, grp]);
    const sel = groupsOnly(emptyShape(), [0]);
    const view = elementTransformView(c, sel)!;
    expect(view.envelope?.box).toEqual({ minX: 49.5, minY: 49.5, maxX: 250.5, maxY: 150.5 });
    expect(view.envelope!.shown).toBe(view.envelope!.from);
    expect(elementTransformView(c, groupsOnly(emptyShape(), [1]))!.envelope).toBeUndefined();
    // Arraste do canto de cima à direita (250,5; 49,5) +40,-30.
    const g = beginElementGesture(c, sel, [250.5, 49.5], 1, 'envelope')!;
    expect(g.zone.kind).toBe('envelope');
    const first = elementGestureAt(g, [290.5, 19.5], { shift: false, alt: false });
    expect(first.content.elements[0]!.beforeEnvelope).toBeDefined();
    expect(first.selection!.envelope).toBeDefined();
    // O 2º arraste parte das alças do 1º.
    const v2 = elementTransformView(first.content, first.selection!)!;
    expect(v2.envelope!.shown.points[2]).toEqual([290.5, 19.5]);
    // Sem deslocamento: a mesma seleção.
    const still = elementGestureAt(g, [250.5, 49.5], { shift: false, alt: false });
    expect(still.content).toBe(c);
  });

  it('alignDistortedFrameSelection tira as sessões do Envelope (Ctrl+Z/Ctrl+Y)', () => {
    const dobj = object(rect(50, 50, 250, 150));
    const c = content(emptyShape(), [dobj]);
    const sel = groupsOnly(emptyShape(), [0]);
    const g = beginElementGesture(c, sel, [250.5, 49.5], 1, 'envelope')!;
    const done = elementGestureAt(g, [290.5, 19.5], { shift: false, alt: false });
    expect(done.selection!.envelope).toBeDefined();
    const aligned = alignDistortedFrameSelection(done.selection)!;
    expect(aligned.envelope).toBeUndefined();
    expect(aligned.groups).toEqual([0]);
    expect(alignDistortedFrameSelection(sel)).toBe(sel);
  });
});

describe('Remove Transform da forma solta', () => {
  it('removeSelectionTransform: a forma solta transformada volta, também sozinha numa camada; sem transformação é null', () => {
    const c = content(rect(100, 60, 300, 160));
    const loose: FrameSelection = { lifted: selectAll(c.shape), groups: [] };
    expect(removeSelectionTransform(c, loose)).toBeNull();
    const turned = { ...loose, lifted: applyTransformCommand(loose.lifted, 'Rotate 90° CW') };
    const back = removeSelectionTransform(c, turned)!;
    const b = shapeBounds(back.selection!.lifted.floating)!;
    closeBox(b, 100, 60, 300, 160);
    expect(removeSelectionTransform(c, back.selection)).toBeNull();
  });
});
