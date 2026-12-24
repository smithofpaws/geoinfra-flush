import { describe, expect, it } from 'vitest';
import { FACTORY_PREFERENCES, rememberToolOrientation } from '../preferences';
import { createDocument, frameContentAt, type Doc, type GroupElement } from '../document';
import { DEFAULT_TOOLBAR } from '../repaint';
import type { TextEditSession } from './edit';
import { fakeEnvironment, sampleField, sampleRun, textElement } from './fixtures';
import { textOf } from './field';
import {
  PASTED_TEXT_AREA_WIDTH, TEXT_TOOL_FACTORY, addTextElement, enterByDoubleClick, exitTextEdit, growTextField, handleOf, hitsTextHandle, isFixedWidthDrag, newTextField, newTextRun,
  newTextFieldWithText, pastedTextField, planTextPress, refreshTextArea, resizeTextField, setSessionElement, setTextFieldWidth, textColorOf, textEditMarks, textHoverAt, textToolStart, type TextPressInput, type TextToolAttributes,
} from './textTool';

// Fonte falsa a 10 px: A 6 px, B 5 px; ascent 8 px (160 twips), descent 2 px; passo 12 px.
const env = fakeEnvironment();
const attrs: TextToolAttributes = { ...TEXT_TOOL_FACTORY, face: 'Fake', size: 10 };
const color = '#000000';

const withElement = (e: GroupElement, over: Partial<Doc['timelines'][0]['layers'][0]> = {}): Doc => {
  const d = createDocument('t.fla');
  const t = d.timelines[0]!;
  return { ...d, timelines: [{ ...t, layers: t.layers.map((l, i) => (i === 0 ? { ...l, ...over, keyframes: [{ ...l.keyframes[0]!, elements: [e] }] } : l)) }] };
};
const filled = (text: string, over = {}) => textElement(sampleField({ area: { minX: 0, minY: 0, maxX: 100, maxY: 10 }, autoExpand: false, runs: [sampleRun({ characters: text, face: 'Fake', postScript: 'Fake', size: 10 })], ...over }), { matrix: { a: 1, b: 0, c: 0, d: 1, tx: 50, ty: 50 } });
const session = (anchor = 0, caret = anchor): TextEditSession => ({ layer: 0, frame: 0, element: 0, anchor, caret });
const press = (view: Doc, p: [number, number], over: Partial<TextPressInput> = {}): TextPressInput => ({ view, layer: 0, frame: 0, hasSelection: false, session: null, p, pixel: 1, env, ...over });

describe('textTool: o campo novo', () => {
  it('newTextRun: tipo, família, tamanho e cor; o postScript vem do catálogo', () => {
    const run = newTextRun(attrs, '#ff0000', env.catalog);
    expect(run).toMatchObject({ characters: '', face: 'Fake', postScript: 'Fake', size: 10, fillColor: '#ff0000', lineSpacing: 2 });
  });

  it('newTextField: matrix = (x, y − ascent), área (0,0), cresce sem end e fixa com dx', () => {
    const grow = newTextField(attrs, color, env, [100, 100], null);
    expect(grow.matrix).toMatchObject({ tx: 100, ty: 92 });
    expect(grow.text).toMatchObject({ autoExpand: true, textType: 'static', lineType: 'multiline', selectable: false, orientation: 'horizontal' });
    expect(grow.text!.area).toMatchObject({ minX: 0, minY: 0 });
    expect(grow.text!.area.maxX).toBe(124 / 20); // o vazio que cresce: 6 px + 4 twips
    const fixed = newTextField(attrs, color, env, [100, 100], [150, 120]);
    expect(fixed.text!.autoExpand).toBe(false);
    expect(fixed.text!.area.maxX).toBe(50);
    expect(fixed.text!.area.maxY).toBe(10);
    expect(fixed.shape.edges).toHaveLength(0);
  });

  it('isFixedWidthDrag: dx > 2 × size; esquerda, vertical e curto valem clique', () => {
    expect(isFixedWidthDrag([0, 0], [20, 5], 10)).toBe(false);
    expect(isFixedWidthDrag([0, 0], [21, 5], 10)).toBe(true);
    expect(isFixedWidthDrag([100, 0], [0, 0], 10)).toBe(false);
    expect(isFixedWidthDrag([0, 0], [2, 100], 10)).toBe(false);
    const click = newTextField(attrs, color, env, [100, 100], [102, 180]);
    expect(click.text!.autoExpand).toBe(true);
    expect(click.matrix).toMatchObject({ tx: 100, ty: 92 });
  });

  it('textColorOf: a cor de preenchimento da barra, também com No color', () => {
    expect(textColorOf({ ...DEFAULT_TOOLBAR, fillColor: '#123456', noFill: true })).toBe('#123456');
  });

  it('pastedTextField: fixo 144, singleLine, border, centrado', () => {
    const e = pastedTextField('AB', attrs, color, env, [275, 200]);
    expect(PASTED_TEXT_AREA_WIDTH).toBe(144);
    expect(e.text).toMatchObject({ autoExpand: false, lineType: 'singleLine', border: true, textType: 'static' });
    expect(e.text!.area.maxX).toBe(144);
    expect(e.matrix!.tx).toBeCloseTo(275 - 71.55, 9);
    expect(e.matrix!.ty).toBeCloseTo(200 - e.text!.area.maxY / 2, 1);
    expect(textOf(e.text!)).toBe('AB');
  });
});

describe('textTool: alças', () => {
  it('handleOf e textEditMarks: redonda quando cresce, quadrada quando fixa; alça no canto de cima à direita', () => {
    const grow = newTextField(attrs, color, env, [100, 100], null);
    expect(handleOf(grow.text!)).toBe('round');
    const fixed = newTextField(attrs, color, env, [100, 100], [200, 100]);
    const marks = textEditMarks(fixed)!;
    expect(marks.kind).toBe('square');
    expect(marks.handle).toEqual(marks.box[1]);
    expect(marks.corners).toHaveLength(3);
    expect(marks.box[1][0]).toBe(100 + 100 + 2);
    expect(hitsTextHandle(fixed, [marks.handle[0] + 2, marks.handle[1] - 2], 1)).toBe(true);
    expect(hitsTextHandle(fixed, [marks.handle[0] - 30, marks.handle[1]], 1)).toBe(false);
    expect(textEditMarks({ ...textElement(), text: undefined })).toBeNull();
  });

  it('resizeTextField e growTextField: largura fixa até x, mínimo 1 px, mesmo resultado = null, duplo clique volta a crescer', () => {
    const grow = { ...newTextField(attrs, color, env, [100, 100], null), text: { ...newTextField(attrs, color, env, [100, 100], null).text!, runs: [sampleRun({ characters: 'AB', face: 'Fake', postScript: 'Fake', size: 10 })] } };
    const resized = resizeTextField(grow, [300, 0], env)!;
    expect(resized.text!.autoExpand).toBe(false);
    // a caixa vai da esquerda (98) até x (300): a área tem 300 − 98 − 4
    expect(resized.text!.area.maxX - resized.text!.area.minX).toBe(198);
    expect(resizeTextField(resized, [300, 0], env)).toBeNull();
    expect(resizeTextField(resized, [90, 0], env)!.text!.area.maxX).toBe(1);
    const back = growTextField(resized, env)!;
    expect(back.text!.autoExpand).toBe(true);
    expect(back.text!.area.maxX).toBe((220 + 4) / 20);
    expect(growTextField(back, env)).toBeNull();
  });

  it('refreshTextArea devolve o mesmo elemento quando a área não muda', () => {
    const e = newTextField(attrs, color, env, [10, 10], null);
    expect(refreshTextArea(e, env, true)).toBe(e);
  });
});

describe('textTool: planTextPress e textHoverAt', () => {
  const view = withElement(filled('AB'));
  it('create no vazio; enter num campo solto com o cursor no limite de letra', () => {
    expect(planTextPress(press(view, [300, 300])).kind).toBe('create');
    expect(planTextPress(press(view, [53.5, 55]))).toEqual({ kind: 'enter', layer: 0, element: 0, index: 1 });
  });
  it('deselect com algo selecionado; blocked e interpolated vêm primeiro', () => {
    expect(planTextPress(press(view, [300, 300], { hasSelection: true })).kind).toBe('deselect');
    expect(planTextPress(press(withElement(filled('AB'), { locked: true }), [300, 300])).kind).toBe('blocked');
    expect(planTextPress(press(withElement(filled('AB'), { visible: false }), [53, 55])).kind).toBe('blocked');
  });
  it('em edição: caret no campo, handle na alça, exit fora', () => {
    const s = session();
    expect(planTextPress(press(view, [55, 55], { session: s })).kind).toBe('caret');
    const marks = textEditMarks(frameContentAt(view, 0, 0)!.elements[0]!)!;
    expect(planTextPress(press(view, [marks.handle[0], marks.handle[1]], { session: s })).kind).toBe('handle');
    expect(planTextPress(press(view, [400, 300], { session: s })).kind).toBe('exit');
  });
  it('camada travada de outro nível não atrapalha: o campo de camada travada não entra', () => {
    const locked = withElement(filled('AB'), { locked: true });
    expect(planTextPress({ ...press(locked, [53, 55]), layer: 0 }).kind).toBe('blocked');
  });
  it('textHoverAt: cruz no vazio, I-beam no campo e na borda, seta dupla na alça', () => {
    expect(textHoverAt(press(view, [300, 300]))).toBe('create');
    expect(textHoverAt(press(view, [53, 55]))).toBe('text');
    expect(textHoverAt(press(view, [48.5, 49]))).toBe('text'); // a margem de 2 px ao redor da área
    const marks = textEditMarks(frameContentAt(view, 0, 0)!.elements[0]!)!;
    expect(textHoverAt(press(view, [marks.handle[0], marks.handle[1]], { session: session() }))).toBe('handle');
    expect(textHoverAt(press(view, [marks.handle[0], marks.handle[1]]))).toBe('text');
  });
});

describe('textTool: sair e entrar', () => {
  it('exitTextEdit tira o campo vazio sem passo; Esc seleciona o campo cheio; os outros não', () => {
    const empty = withElement(filled(''));
    const out = exitTextEdit(empty, session(), env, true);
    expect(frameContentAt(out.doc, 0, 0)!.elements).toHaveLength(0);
    expect(out.selection).toBeNull();
    const full = withElement(filled('AB'));
    const esc = exitTextEdit(full, session(), env, true);
    expect(frameContentAt(esc.doc, 0, 0)!.elements).toHaveLength(1);
    expect(esc.selection).toMatchObject({ layer: 0, groups: [0] });
    expect(exitTextEdit(full, session(), env, false).selection).toBeNull();
  });
  it('a área volta a ser a de fora da edição (sem a linha vazia do \\r final)', () => {
    const e = filled('A\r', { autoExpand: true });
    const view = withElement(refreshTextArea(e, env, true));
    const editing = frameContentAt(view, 0, 0)!.elements[0]!.text!.area.maxY;
    const out = exitTextEdit(view, session(), env, false);
    expect(frameContentAt(out.doc, 0, 0)!.elements[0]!.text!.area.maxY).toBeLessThan(editing);
  });
  it('enterByDoubleClick: fim no não selecionado, palavra no selecionado', () => {
    const view = withElement(filled('AB BA'));
    expect(enterByDoubleClick(view, 0, 0, 0, [51, 55], false, env)).toEqual({ layer: 0, frame: 0, element: 0, anchor: 5, caret: 5 });
    expect(enterByDoubleClick(view, 0, 0, 0, [51, 55], true, env)).toMatchObject({ anchor: 0, caret: 2 });
  });
  it('addTextElement põe no topo e setSessionElement troca o da sessão', () => {
    const base = withElement(filled('AB'));
    const added = addTextElement(base, 0, 0, filled('BA'));
    expect(added.element).toBe(1);
    const swapped = setSessionElement(added.doc, { ...session(), element: 1 }, filled('AA'));
    expect(textOf(frameContentAt(swapped, 0, 0)!.elements[1]!.text!)).toBe('AA');
    expect(textOf(frameContentAt(base, 0, 0)!.elements[0]!.text!)).toBe('AB'); // imutável
  });
});

describe('textTool: alça do Dynamic/Input e rolável', () => {
  const dynamic = () => ({ ...newTextField({ ...attrs, textType: 'dynamic' }, color, env, [100, 100], [200, 100]), });
  it('a alça do Dynamic/Input fica embaixo à direita; rolável = scroll', () => {
    const d = dynamic();
    const marks = textEditMarks(d)!;
    expect(marks.handle).toEqual(marks.box[2]);
    expect(marks.corners).toEqual([marks.box[0], marks.box[1], marks.box[3]]);
    const scroll = { ...d, text: { ...d.text!, scrollable: true } };
    expect(handleOf(scroll.text!)).toBe('scroll');
    // no Static o Scrollable é só dado: a alça continua quadrada e em cima
    const st = { ...newTextField(attrs, color, env, [100, 100], [200, 100]) };
    expect(handleOf({ ...st.text!, scrollable: true })).toBe('square');
    expect(textEditMarks(st)!.handle).toEqual(textEditMarks(st)!.box[1]);
  });

  it('resizeTextField no rolável muda a altura (p.y − topo da caixa − 4, ≥ 1 px) e refreshTextArea a guarda', () => {
    const d = dynamic();
    const scroll = { ...d, text: { ...d.text!, scrollable: true } };
    const top = scroll.matrix!.ty + scroll.text!.area.minY - 2;
    const resized = resizeTextField(scroll, [300, top + 54], env)!;
    expect(resized.text!.area.maxY - resized.text!.area.minY).toBe(50);
    expect(resizeTextField(resized, [300, top + 54], env)).toBeNull();
    expect(refreshTextArea(resized, env, true)).toBe(resized);
    // não rolável: a altura não muda pelo arraste
    expect(resizeTextField(d, [300, 400], env)!.text!.area.maxY).toBe(d.text!.area.maxY);
  });
});

describe('a orientação de partida da ferramenta Text', () => {
  it('textToolStart pela orientação guardada', () => {
    expect(textToolStart({ textToolOrientation: 'horizontal' })).toBe(TEXT_TOOL_FACTORY);
    expect(textToolStart({ textToolOrientation: 'verticalRightToLeft' })).toEqual({ ...TEXT_TOOL_FACTORY, orientation: 'verticalRightToLeft' });
    expect(textToolStart({ textToolOrientation: 'verticalLeftToRight' }).orientation).toBe('verticalLeftToRight');
  });

  it('trocar a orientação da ferramenta substitui a partida', () => {
    const p = rememberToolOrientation({ ...FACTORY_PREFERENCES, textToolOrientation: 'verticalLeftToRight' }, 'horizontal');
    expect(textToolStart(p)).toBe(TEXT_TOOL_FACTORY);
  });
});

describe('newTextFieldWithText', () => {
  it('newTextFieldWithText: área de fora da edição e \n vira \r', () => {
    const el = newTextFieldWithText(attrs, '#222222', env, [100, 100], 'AB\nBA\r\nA');
    expect(textOf(el.text!)).toBe('AB\rBA\rA');
    expect(el.text!.runs[0]).toMatchObject({ face: 'Fake', size: 10, fillColor: '#222222' });
    expect(el.text!.textType).toBe('static');
    expect(el.matrix).toMatchObject({ tx: 100, ty: 92 });
    // A área é a de refreshTextArea fora da edição, três linhas.
    expect(el.text!.area).toEqual(refreshTextArea(el, env, false).text!.area);
    const one = newTextFieldWithText(attrs, color, env, [100, 100], 'A');
    expect(el.text!.area.maxY).toBeGreaterThan(one.text!.area.maxY);
    expect(one.shape.edges).toHaveLength(0);
  });
});

describe('textTool: fora do palco', () => {
  // O core não sabe onde fica o palco: o cinza (x e y negativos, ou além do tamanho) é ponto do documento como os outros.
  const at = (text: string, tx: number): GroupElement => ({ ...filled(text), matrix: { a: 1, b: 0, c: 0, d: 1, tx, ty: 50 } });

  it('newTextField em x e y negativos: matriz (x, y − ascent) na grade de twips', () => {
    expect(newTextField(attrs, color, env, [-200, -40], null).matrix).toMatchObject({ tx: -200, ty: -48 });
    expect(newTextField(attrs, color, env, [-200.03, -40.01], null).matrix).toMatchObject({ tx: -200.05, ty: -48 });
  });

  it('planTextPress fora do palco: create no vazio, enter no campo com o cursor no limite de letra mais perto, exit com a edição aberta', () => {
    const view = withElement(at('AB', -100));
    expect(planTextPress(press(view, [-250, -100])).kind).toBe('create');
    expect(planTextPress(press(view, [-95, 55]))).toEqual({ kind: 'enter', layer: 0, element: 0, index: 1 });
    expect(planTextPress(press(view, [-250, -100], { session: session() })).kind).toBe('exit');
    expect(planTextPress(press(view, [-250, -100], { hasSelection: true })).kind).toBe('deselect');
  });

  it('textHoverAt fora do palco: cruz no vazio, I-beam nos dois lados de um campo que cruza x = 0', () => {
    expect(textHoverAt(press(withElement(at('AB', -100)), [-250, -100]))).toBe('create');
    const crossing = withElement(at('AB', -3));
    expect(textHoverAt(press(crossing, [-1, 55]))).toBe('text');
    expect(textHoverAt(press(crossing, [5, 55]))).toBe('text');
  });
});

describe('setTextFieldWidth', () => {
  it('a caixa vai à largura pedida com o canto parado, largura fixa, mínimo 1 px; a mesma largura devolve o mesmo elemento', () => {
    const e = filled('AB', { autoExpand: true });
    const w = setTextFieldWidth(e, 56, env);
    // caixa = área + 4 px: largura 56 → área 52
    expect(w.text!.autoExpand).toBe(false);
    expect(w.text!.area.maxX - w.text!.area.minX).toBe(52);
    expect(w.matrix).toBe(e.matrix);
    expect(setTextFieldWidth(w, 56, env)).toBe(w);
    expect(setTextFieldWidth(w, 1, env).text!.area.maxX - w.text!.area.minX).toBe(1);
    const scaled = { ...e, matrix: { a: 2, b: 0, c: 0, d: 2, tx: 50, ty: 50 } };
    expect(setTextFieldWidth(scaled, 56, env).text!.area.maxX - scaled.text!.area.minX).toBe(24);
  });
});
