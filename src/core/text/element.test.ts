// O campo de texto como objeto do palco e um passo de Desfazer com o nome do History por gesto.
import { describe, expect, it } from 'vitest';
import { applyColorEffects } from '../colorEffect';
import { type FrameContent, type FrameElement } from '../document';
import { arrangeSelection } from '../arrange';
import { highlightColor, propertiesTarget, stageHighlightColor, FACTORY_HIGHLIGHT_COLORS } from '../drawingObject';
import { duplicateFrameSelection } from '../duplicate';
import { editMenuTarget, enterGroup, fadeContent, isEmptyGroup } from '../editInPlace';
import { arrangeStepAction, freeTransformStepAction, STEP_ACTIONS } from '../historyPanel';
import { breakApartSelection, deleteFrameSelection, groupBounds, groupTouchesRect, hitsGroup, moveFrameSelection, pickableGroupAt, translateGroup, ungroupEnabled, type FrameSelection } from '../group';
import { beginElementGesture, elementGestureAt, elementBox } from '../groupTransform';
import { createDocument, frameContentAt, setFrameContent } from '../document';
import { lift, noParts, type PlacedSelection } from '../selection';
import { clipboardBox, copyStage, pasteStage } from '../stageClipboard';
import { emptyShape } from '../shape';
import { sampleField, sampleRun, textElement } from './fixtures';
import { hitsText, isTextField, textBox, textMarks, textQuad, TEXT_CORNER_SQUARE_PX, TEXT_HIGHLIGHT_COLOR } from './element';
import { fieldBox } from './field';

const field = sampleField({ area: { minX: 2, minY: 0, maxX: 52, maxY: 20 } }); // caixa 0..54 × -2..22
const content = (...elements: FrameElement[]): FrameContent => ({ shape: emptyShape(), elements });
const sel = (...groups: number[]): FrameSelection => ({ lifted: lift(emptyShape(), noParts()), groups });
const at = (tx: number, ty: number) => ({ a: 1, b: 0, c: 0, d: 1, tx, ty });

describe('texto como objeto: caixa, clique e destaque', () => {
  it('destaque #0066ff com os quadrados 5 × 5 nos quatro cantos', () => {
    expect(TEXT_HIGHLIGHT_COLOR).toBe('#0066ff');
    expect(TEXT_CORNER_SQUARE_PX).toBe(5);
    expect(stageHighlightColor(textElement(field), { useLayerColor: false, highlight: FACTORY_HIGHLIGHT_COLORS }, '#fff')).toBe(FACTORY_HIGHLIGHT_COLORS.otherElements);
    expect(highlightColor(textElement(field))).toBe(FACTORY_HIGHLIGHT_COLORS.otherElements);
    const marks = textMarks(textElement(field, { matrix: at(10, 20) }))!;
    expect(marks.corners).toEqual([[10 - 0, 20 - 2], [10 + 54, 20 - 2], [10 + 54, 20 + 22], [10, 20 + 22]].map(([x, y]) => [x! - 0, y!]).map(([x, y]) => [x, y]));
    expect(marks.quad).toHaveLength(4);
  });

  it('clique em todo o campo (não só nas letras) e retângulo pelo quadrilátero', () => {
    const e = textElement(field, { matrix: at(100, 100) });
    expect(isTextField(e)).toBe(true);
    expect(hitsText(e, [120, 110], 0)).toBe(true); // no vão entre as letras
    expect(hitsText(e, [99.5, 110], 0)).toBe(false);
    expect(hitsText(e, [99.5, 110], 1)).toBe(true);
    expect(hitsGroup(e, [120, 110], 0)).toBe(true);
    expect(groupTouchesRect(e, { left: 0, top: 0, right: 101, bottom: 101 })).toBe(true);
    expect(groupTouchesRect(e, { left: 0, top: 0, right: 50, bottom: 50 })).toBe(false);
    // um retângulo todo dentro do campo também o pega
    expect(groupTouchesRect(e, { left: 110, top: 100, right: 112, bottom: 102 })).toBe(true);
    expect(textBox(e)).toEqual({ minX: 100, minY: 98, maxX: 154, maxY: 122 });
    expect(groupBounds(e)).toEqual(textBox(e));
    expect(pickableGroupAt([e], [120, 110], 0)).toBe(0);
  });

  it('girado: o quadrilátero acompanha a matriz e o clique usa a inversa', () => {
    const rot = textElement(field, { matrix: { a: 0, b: 1, c: -1, d: 0, tx: 100, ty: 100 } });
    const q = textQuad(rot)!;
    expect(q[0]).toEqual([102, 100]);
    expect(hitsText(rot, [90, 130], 0)).toBe(true);
    expect(hitsText(rot, [120, 110], 0)).toBe(false);
  });

  it('Break Apart, Ungroup e Edit Selected desabilitados com texto; duplo clique não entra; o campo nunca é "grupo vazio"', () => {
    const c = content(textElement(field));
    expect(ungroupEnabled(c, sel(0))).toBe(false);
    expect(breakApartSelection(c, sel(0))).toBeNull();
    expect(editMenuTarget(c, sel(0), 'editSelected')).toBeNull();
    expect(editMenuTarget(c, sel(0), 'editInPlace')).toBeNull();
    expect(enterGroup(c, [], 0, sel(0))).toBeNull();
    expect(isEmptyGroup(textElement(field))).toBe(false);
  });

  it('Properties: só texto vira o painel "T" (X/Y = canto da caixa), misturado com forma volta ao da ferramenta', () => {
    const e = textElement(sampleField({ textType: 'dynamic', name: 'campo', area: { minX: 2, minY: 0, maxX: 52, maxY: 20 } }), { matrix: at(100, 100) });
    const c = content(e);
    const target = propertiesTarget(c, sel(0));
    expect(target).toMatchObject({ kind: 'text', textType: 'dynamic', name: 'campo', single: true, position: [100, 98] });
    const two = propertiesTarget(content(e, textElement(field)), sel(0, 1));
    expect(two).toMatchObject({ kind: 'text', textType: null, name: null, single: false });
  });

  it('Color Effect e esmaecido seguem até as letras (só para desenhar)', () => {
    const faded = fadeContent(content(textElement(field)));
    expect(faded.elements[0]!.text!.recolor).toEqual({ faded: true });
    expect(textElement(field).text!.recolor).toBeUndefined();
    void applyColorEffects;
  });
});

describe('texto como objeto: gestos e History', () => {
  const base = content(textElement(field, { matrix: at(100, 100) }));

  it('cada gesto num campo devolve uma edição e a StepAction com o nome do History do original (Move, Duplicate, Delete, Cut, Copy, Paste, Arrange, Scale, Rotate, Skew)', () => {
    const moved = moveFrameSelection(base, sel(0), 10, 5);
    expect(moved.content.elements[0]!.matrix).toMatchObject({ tx: 110, ty: 105 });
    expect(moved.content.elements[0]!.text).toBe(base.elements[0]!.text);
    expect(STEP_ACTIONS['selection.move']).toBe('Move');
    expect(STEP_ACTIONS['selection.nudge']).toBe('Move');

    const dup = duplicateFrameSelection(base, sel(0), 10, 0)!;
    expect(dup.content.elements).toHaveLength(2);
    expect(STEP_ACTIONS['selection.duplicate']).toBe('Duplicate');

    expect(deleteFrameSelection(base, sel(0)).elements).toHaveLength(0);
    expect(STEP_ACTIONS['selection.delete']).toBe('Delete');
    expect(STEP_ACTIONS['edit.cut']).toBe('Cut');
    expect(STEP_ACTIONS['edit.copy']).toBe('Copy');
    expect(STEP_ACTIONS['edit.pasteInCenter']).toBe('Paste');
    expect(STEP_ACTIONS['edit.pasteInPlace']).toBe('Paste');

    const two = content(textElement(field), textElement(field, { matrix: at(50, 0) }));
    const front = arrangeSelection(two, sel(0), 'front')!;
    expect(front.content.elements[1]!.matrix).toBeUndefined();
    expect(STEP_ACTIONS[arrangeStepAction('front')]).toBe('Arrange');

    expect(STEP_ACTIONS[freeTransformStepAction('scale')]).toBe('Scale');
    expect(STEP_ACTIONS[freeTransformStepAction('rotate')]).toBe('Rotate');
    expect(STEP_ACTIONS[freeTransformStepAction('skew')]).toBe('Skew');
  });

  it('Copy leva o campo inteiro (a área e os trechos como estão) e o Paste no centro o põe com a matriz deslocada', () => {
    const e = textElement(field, { matrix: at(100, 100) });
    const doc = setFrameContent(createDocument(), 0, 0, content(e));
    const selection: PlacedSelection = { layer: 0, frame: 0, lifted: lift(emptyShape(), noParts()), groups: [0] };
    const clip = copyStage(doc, selection, 1);
    expect(clip.elements).toEqual([e]);
    expect(clip.elements[0]!.text).toBe(e.text);
    expect(clipboardBox(clip)).toEqual({ minX: 100, minY: 98, maxX: 154, maxY: 122 });
    const out = pasteStage(doc, selection, clip, { layer: 0, frame: 0 }, { kind: 'center', center: [300, 200] }, { sameDocument: true, choice: 'keep', host: null });
    expect(out?.kind).toBe('pasted');
    if (out?.kind !== 'pasted') return;
    const pasted = frameContentAt(out.doc, 0, 0)!.elements;
    expect(pasted).toHaveLength(2);
    expect(pasted[1]!.text).toBe(e.text);
    // o centro da caixa copiada (127, 110) vai para o centro da vista (300, 200)
    expect(textBox(pasted[1]!)).toEqual({ minX: 273, minY: 188, maxX: 327, maxY: 212 });
    const placed = pasteStage(doc, selection, clip, { layer: 0, frame: 0 }, { kind: 'place' }, { sameDocument: true, choice: 'keep', host: null });
    expect(placed?.kind === 'pasted' && textBox(frameContentAt(placed.doc, 0, 0)!.elements[1]!)).toEqual({ minX: 100, minY: 98, maxX: 154, maxY: 122 });
  });

  it('translateGroup compõe a matriz e nunca refaz o conteúdo (a área do campo não muda)', () => {
    const e = textElement(field);
    const t = translateGroup(e, 3, 4);
    expect(t.matrix).toMatchObject({ tx: 3, ty: 4 });
    expect(t.text).toBe(e.text);
    expect(fieldBox(t.text!)).toEqual(fieldBox(e.text!));
  });

  it('Free Transform: a caixa não leva meio traço e o Ctrl no canto não faz nada (sem passo)', () => {
    const c = content(textElement(field, { matrix: at(100, 100) }));
    const q = elementBox(c.elements[0]!)!;
    expect(q[0]).toEqual([100, 98]);
    const corner = beginElementGesture(c, sel(0), [100, 98], 1, null, { ctrl: true, alt: false, shift: false });
    expect(corner).not.toBeNull();
    const out = elementGestureAt(corner!, [130, 120], { ctrl: true, alt: false, shift: false });
    expect(out.content).toBe(c);
    // sem o Ctrl o canto escala em volta do ponto de transformação, como a instância (o Alt invertido)
    const scaled = beginElementGesture(c, sel(0), [154, 122], 1, null, { ctrl: false, alt: false, shift: false });
    const after = elementGestureAt(scaled!, [174, 142], { ctrl: false, alt: false, shift: false });
    expect(after.content.elements[0]!.text).toBe(c.elements[0]!.text);
    expect(after.content.elements[0]!.matrix!.a).toBeGreaterThan(1);
  });

  it('run com texto de outro tipo de letra segue como veio (o campo é só dado)', () => {
    const e = textElement(sampleField({ runs: [sampleRun({ characters: 'Ab' }), sampleRun({ characters: 'Cd', bold: true })] }));
    expect(e.text!.runs).toHaveLength(2);
  });
});
