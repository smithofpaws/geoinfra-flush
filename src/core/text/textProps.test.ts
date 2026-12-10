import { describe, expect, it } from 'vitest';
import type { TextEditSession } from './edit';
import { insertAtCaret } from './edit';
import { textOf, type TextField } from './field';
import { sampleField, sampleRun } from './fixtures';
import type { FontFaceInfo } from './sfnt';
import {
  applyTextChange, applyToToolAttributes, changeTextType, clampFontSize, clampLetterSpacing, clampParagraph, paragraphRange, pendingAfter, textChangeEnabled, textChangeStep, toggledValue,
  type TextChange,
} from './textProps';
import { TEXT_TOOL_FACTORY } from './textTool';

const face = (family: string, style: string, ps: string, bold = false, italic = false): FontFaceInfo => ({ file: `${ps}.ttf`, index: 0, family, style, postScript: ps, fullName: `${family} ${style}`, bold, italic, outlines: 'truetype' });
const catalog: FontFaceInfo[] = [
  face('Arial', 'Regular', 'ArialMT'), face('Arial', 'Bold', 'Arial-BoldMT', true), face('Arial', 'Italic', 'Arial-ItalicMT', false, true), face('Arial', 'Bold Italic', 'Arial-BoldItalicMT', true, true),
  face('Arial', 'Black', 'Arial-Black', true), face('Times New Roman', 'Regular', 'TimesNewRomanPSMT'),
];
const field = (text = 'Hello world', over: Partial<TextField> = {}): TextField => sampleField({ runs: [sampleRun({ characters: text, size: 20 })], ...over });
const apply = (f: TextField, c: TextChange, range: readonly [number, number] | null = null) => applyTextChange(f, c, range, catalog);

describe('textProps: limites', () => {
  it('Size de 0 a 2500 em vigésimos de ponto; NaN = null', () => {
    expect(clampFontSize(12.37)).toBe(12.35);
    expect(clampFontSize(3000)).toBe(2500);
    expect(clampFontSize(-5)).toBe(0);
    expect(clampFontSize(0)).toBe(0);
    expect(clampFontSize(Number.NaN)).toBeNull();
  });
  it('Letter spacing de −60 a 60, aceita 1,55; recuo, margens e entrelinha pelos limites da API', () => {
    expect(clampLetterSpacing(100)).toBe(60);
    expect(clampLetterSpacing(-61)).toBe(-60);
    expect(clampLetterSpacing(1.55)).toBe(1.55);
    expect(clampParagraph('indent', 900)).toBe(720);
    expect(clampParagraph('leftMargin', -900)).toBe(-720);
    expect(clampParagraph('lineSpacing', -400)).toBe(-360);
    expect(clampParagraph('lineSpacing', 800)).toBe(720);
  });
  it('o campo corta o que passa do limite e a mudança igual devolve o mesmo campo', () => {
    const f = field();
    expect(apply(f, { kind: 'size', size: 3000 }).runs[0]!.size).toBe(2500);
    expect(apply(f, { kind: 'size', size: 20 })).toBe(f);
    expect(apply(f, { kind: 'letterSpacing', value: 200 }).runs[0]!.letterSpacing).toBe(60);
    expect(apply(f, { kind: 'size', size: Number.NaN })).toBe(f);
  });
});

describe('textProps: troca de tipo', () => {
  it('Static → Dynamic liga Selectable; → Input também; → Static desliga e apaga HTML e Var; o nome e o Scrollable voltam', () => {
    const base = field('Hello');
    const dyn = changeTextType(base, 'dynamic');
    expect(dyn).toMatchObject({ textType: 'dynamic', selectable: true });
    const rich = { ...dyn, name: 'inst1', variableName: 'v1', renderAsHTML: true, scrollable: true, border: true };
    const back = changeTextType(rich, 'static');
    expect(back).toMatchObject({ textType: 'static', selectable: false, renderAsHTML: false, variableName: '', name: 'inst1', scrollable: true, border: true });
    expect(changeTextType(back, 'dynamic')).toMatchObject({ name: 'inst1', scrollable: true, variableName: '' });
    expect(changeTextType(base, 'static')).toBe(base);
  });
  it('vertical volta a horizontal em Dynamic e Input; sobrescrito volta ao normal e o Link some no Input', () => {
    const v = field('Hello', { orientation: 'verticalLeftToRight' });
    expect(changeTextType(v, 'dynamic').orientation).toBe('horizontal');
    expect(changeTextType(v, 'input').orientation).toBe('horizontal');
    const s = field('Hello', { runs: [sampleRun({ characters: 'Hello', characterPosition: 'superscript', url: 'http://a.b/', target: '_blank' })] });
    const input = changeTextType(s, 'input');
    expect(input.runs[0]).toMatchObject({ characterPosition: 'normal', url: '', target: '_blank' });
    expect(changeTextType(s, 'dynamic').runs[0]).toMatchObject({ characterPosition: 'normal', url: 'http://a.b/' });
  });
  it('Input → Dynamic: Password vira Single line e Max chars 0', () => {
    const input = field('Hello', { textType: 'input', lineType: 'password', maxCharacters: 7 });
    expect(changeTextType(input, 'dynamic')).toMatchObject({ lineType: 'singleLine', maxCharacters: 0 });
  });
});

describe('textProps: campo inteiro, trecho e parágrafo', () => {
  it('Bold e Italic alternam e escolhem o PostScript da face; Family mantém as marcas', () => {
    const bold = apply(field(), { kind: 'toggleBold' });
    expect(bold.runs[0]).toMatchObject({ bold: true, postScript: 'Arial-BoldMT' });
    expect(apply(bold, { kind: 'toggleBold' }).runs[0]).toMatchObject({ bold: false, postScript: 'ArialMT' });
    const tnr = apply(bold, { kind: 'family', face: 'Times New Roman', via: 'panel' });
    expect(tnr.runs[0]).toMatchObject({ face: 'Times New Roman', bold: true, postScript: 'TimesNewRomanPSMT' });
    const dev = apply(field(), { kind: 'family', face: '_sans', via: 'panel' });
    expect(dev.runs[0]).toMatchObject({ face: '_sans', postScript: '_sans', fontKind: 1 });
  });
  it('Style pelo nome: Bold Italic, Regular e um estilo que só a face conhece (Black)', () => {
    expect(apply(field(), { kind: 'fontStyle', style: 'Bold Italic', via: 'panel' }).runs[0]).toMatchObject({ bold: true, italic: true, postScript: 'Arial-BoldItalicMT' });
    expect(apply(field(), { kind: 'fontStyle', style: 'Black', via: 'panel' }).runs[0]).toMatchObject({ bold: true, postScript: 'Arial-Black' });
    const menu = apply(field(), { kind: 'fontStyle', style: 'Bold', via: 'menu', face: 'Times New Roman' });
    expect(menu.runs[0]).toMatchObject({ face: 'Times New Roman', bold: true });
  });
  it('Size num trecho muda só ele e junta os vizinhos iguais; Size no campo muda todos', () => {
    const f = apply(field('Hello world'), { kind: 'size', size: 30 }, [6, 11]);
    expect(f.runs.map((r) => [r.characters, r.size])).toEqual([['Hello ', 20], ['world', 30]]);
    expect(apply(f, { kind: 'size', size: 30 }).runs.map((r) => r.size)).toEqual([30]);
    const back = apply(f, { kind: 'size', size: 20 }, [6, 11]);
    expect(back.runs).toHaveLength(1);
  });
  it('Align vale para o parágrafo que o trecho toca; o campo inteiro com range null', () => {
    const f = field('Hello world\rSecond line');
    const right = apply(f, { kind: 'alignment', alignment: 'right' }, [14, 14]);
    expect(right.runs.map((r) => [r.characters, r.alignment])).toEqual([['Hello world\r', 'left'], ['Second line', 'right']]);
    expect(apply(f, { kind: 'alignment', alignment: 'center' }).runs.every((r) => r.alignment === 'center')).toBe(true);
    expect(paragraphRange(f, [0, 0])).toEqual([0, 12]);
    expect(paragraphRange(f, [0, 12])).toEqual([0, 12]);
    expect(paragraphRange(f, [5, 15])).toEqual([0, 23]);
  });
  it('Letter Spacing: Increase, Decrease e Reset de 1 px, com o corte', () => {
    const f = field();
    const up = apply(f, { kind: 'letterSpacingStep', step: 'increase' });
    expect(up.runs[0]!.letterSpacing).toBe(1);
    expect(apply(up, { kind: 'letterSpacingStep', step: 'decrease' }).runs[0]!.letterSpacing).toBe(0);
    expect(apply(up, { kind: 'letterSpacingStep', step: 'reset' }).runs[0]!.letterSpacing).toBe(0);
    expect(apply(f, { kind: 'letterSpacingStep', step: 'reset' })).toBe(f);
    const top = { ...f, runs: [{ ...f.runs[0]!, letterSpacing: 60 }] };
    expect(apply(top, { kind: 'letterSpacingStep', step: 'increase' })).toBe(top);
  });
  it('cor aceita alfa (#rrggbbaa); anti-alias com Custom corta Thickness e Sharpness', () => {
    expect(apply(field(), { kind: 'fillColor', color: '#FF000080' }).runs[0]!.fillColor).toBe('#ff000080');
    const custom = apply(field(), { kind: 'renderingMode', mode: 'customThicknessSharpness', thickness: 500, sharpness: -900 });
    expect(custom).toMatchObject({ renderingMode: 'customThicknessSharpness', antiAliasThickness: 200, antiAliasSharpness: -400 });
  });
  it('Behavior: o Static só aceita Single line e Multiline; Password só no Input; Orientation só no Static', () => {
    const st = field();
    expect(apply(st, { kind: 'lineType', lineType: 'password' })).toBe(st);
    expect(apply(st, { kind: 'lineType', lineType: 'multilineNoWrap' })).toBe(st);
    expect(apply(st, { kind: 'lineType', lineType: 'singleLine' }).lineType).toBe('singleLine');
    const dyn = field('x', { textType: 'dynamic' });
    expect(apply(dyn, { kind: 'lineType', lineType: 'password' })).toBe(dyn);
    expect(apply({ ...dyn, textType: 'input' }, { kind: 'lineType', lineType: 'password' }).lineType).toBe('password');
    expect(apply(dyn, { kind: 'orientation', orientation: 'verticalLeftToRight' })).toBe(dyn);
    expect(apply(st, { kind: 'orientation', orientation: 'verticalLeftToRight' }).orientation).toBe('verticalLeftToRight');
  });
  it('Options: Max chars só no Input, nome e Var não no Static, Scrollable não no Static; Character Embedding ordena as faixas', () => {
    const st = field();
    const dyn = field('x', { textType: 'dynamic' });
    expect(apply(st, { kind: 'instanceName', name: 'a' })).toBe(st);
    expect(apply(st, { kind: 'variableName', name: 'a' })).toBe(st);
    expect(apply(st, { kind: 'scrollable', on: true })).toBe(st);
    expect(apply(dyn, { kind: 'maxCharacters', value: 5 })).toBe(dyn);
    expect(apply({ ...dyn, textType: 'input' }, { kind: 'maxCharacters', value: 5.9 }).maxCharacters).toBe(5);
    expect(apply(dyn, { kind: 'embedding', ranges: [3, 1, 1], characters: 'ab' })).toMatchObject({ embedRanges: [1, 3], embeddedCharacters: 'ab' });
    expect(apply(dyn, { kind: 'embedding', ranges: [], characters: '' })).toBe(dyn);
  });
  it('imutável: a mudança não altera o campo de origem', () => {
    const f = field();
    const copy = JSON.stringify(f);
    apply(f, { kind: 'size', size: 40 }, [0, 3]);
    expect(JSON.stringify(f)).toBe(copy);
  });
});

describe('textProps: vários campos e a ferramenta', () => {
  it('Bold em vários: nem todos têm → todos ganham; todos têm → todos perdem; Sub/Super: o 1º decide', () => {
    const a = apply(field('a'), { kind: 'toggleBold' });
    const b = field('b');
    expect(toggledValue([a, b], { kind: 'toggleBold' })).toBe(true);
    expect(toggledValue([a, a], { kind: 'toggleBold' })).toBe(false);
    const sup = apply(field('s'), { kind: 'toggleCharacterPosition', position: 'superscript' });
    expect(sup.runs[0]!.characterPosition).toBe('superscript');
    expect(toggledValue([sup, b], { kind: 'toggleCharacterPosition', position: 'superscript' })).toBe(false);
    expect(toggledValue([b, sup], { kind: 'toggleCharacterPosition', position: 'superscript' })).toBe(true);
    expect(applyTextChange(b, { kind: 'toggleBold' }, null, catalog, true).runs[0]!.bold).toBe(true);
  });
  it('a Text: Size, Style e Align mudam o próximo campo; Link, nome e Scrollable não; o tipo segue as regras da troca', () => {
    const a = TEXT_TOOL_FACTORY;
    expect(applyToToolAttributes(a, { kind: 'size', size: 30 }, catalog).size).toBe(30);
    expect(applyToToolAttributes(a, { kind: 'fontStyle', style: 'Bold', via: 'panel' }, catalog)).toMatchObject({ bold: true });
    expect(applyToToolAttributes(a, { kind: 'alignment', alignment: 'center' }, catalog).alignment).toBe('center');
    expect(applyToToolAttributes(a, { kind: 'instanceName', name: 'x' }, catalog)).toBe(a);
    expect(applyToToolAttributes(a, { kind: 'scrollable', on: true }, catalog)).toBe(a);
    expect(applyToToolAttributes(a, { kind: 'textType', textType: 'dynamic' }, catalog)).toMatchObject({ textType: 'dynamic', selectable: true });
    expect(applyToToolAttributes(a, { kind: 'size', size: a.size }, catalog)).toBe(a);
    const dyn = applyToToolAttributes(a, { kind: 'textType', textType: 'dynamic' }, catalog);
    expect(applyToToolAttributes(dyn, { kind: 'textType', textType: 'static' }, catalog)).toMatchObject({ textType: 'static', selectable: false });
  });
  it('habilitação: Letter Spacing com 2+ campos ou sem campo cinza; Scrollable só com Dynamic/Input; Sub/Super cinza com Dynamic/Input', () => {
    const st = field();
    const dyn = field('x', { textType: 'dynamic' });
    const inc: TextChange = { kind: 'letterSpacingStep', step: 'increase' };
    expect(textChangeEnabled({ kind: 'fields', fields: [st] }, inc)).toBe(true);
    expect(textChangeEnabled({ kind: 'fields', fields: [st, dyn] }, inc)).toBe(false);
    expect(textChangeEnabled(null, inc)).toBe(false);
    expect(textChangeEnabled({ kind: 'tool', attrs: TEXT_TOOL_FACTORY }, inc)).toBe(false);
    expect(textChangeEnabled({ kind: 'fields', fields: [st] }, { kind: 'scrollable', on: true })).toBe(false);
    expect(textChangeEnabled({ kind: 'fields', fields: [st, dyn] }, { kind: 'scrollable', on: true })).toBe(true);
    expect(textChangeEnabled({ kind: 'fields', fields: [dyn] }, { kind: 'toggleCharacterPosition', position: 'superscript' })).toBe(false);
    expect(textChangeEnabled({ kind: 'fields', fields: [st] }, { kind: 'toggleCharacterPosition', position: 'superscript' })).toBe(true);
    expect(textChangeEnabled(null, { kind: 'size', size: 12 })).toBe(true);
  });
});

describe('textProps: cursor sem trecho e o passo de Desfazer', () => {
  const session = (caret: number): TextEditSession => ({ layer: 0, frame: 0, element: 0, anchor: caret, caret });
  it('cursor sem trecho: a mudança de caractere fica pendente e vai no que for digitado; mover o cursor a descarta', () => {
    const f = field('abc');
    const s1 = pendingAfter(session(1), f, { kind: 'toggleBold' }, catalog)!;
    expect(s1.pending).toMatchObject({ bold: true });
    const s2 = pendingAfter(s1, f, { kind: 'size', size: 30 }, catalog)!;
    expect(s2.pending).toMatchObject({ bold: true, size: 30 });
    const typed = insertAtCaret(f, s2, 'X')!;
    expect(typed.field.runs.map((r) => [r.characters, r.bold, r.size])).toEqual([['a', false, 20], ['X', true, 30], ['bc', false, 20]]);
    // voltar ao valor de origem tira o pendente
    const s3 = pendingAfter(s1, f, { kind: 'toggleBold' }, catalog)!;
    expect(s3.pending).toEqual({});
    // o que não é caractere vai ao documento; com trecho também
    expect(pendingAfter(session(1), f, { kind: 'alignment', alignment: 'right' })).toBeNull();
    expect(pendingAfter({ ...session(1), caret: 2 }, f, { kind: 'toggleBold' })).toBeNull();
    // sem efeito = a mesma sessão
    const s0 = session(1);
    expect(pendingAfter(s0, f, { kind: 'size', size: 20 })).toBe(s0);
  });

  it('cada mudança tem a linha do History da tabela', () => {
    const step = (c: TextChange) => textChangeStep(c);
    expect(step({ kind: 'size', size: 9 })).toBe('text.fontSize');
    expect(step({ kind: 'family', face: 'Arial', via: 'panel' })).toBe('text.applyFont');
    expect(step({ kind: 'family', face: 'Arial', via: 'menu' })).toBe('text.removeItalic');
    expect(step({ kind: 'fontStyle', style: 'Bold', via: 'panel' })).toBe('text.applyFont');
    expect(step({ kind: 'toggleBold' })).toBe('text.applyFont');
    expect(step({ kind: 'fillColor', color: '#000000' })).toBe('text.fillColor');
    expect(step({ kind: 'autoKern', on: false })).toBe('text.autoKern');
    expect(step({ kind: 'renderingMode', mode: 'bitmap' })).toBe('text.renderingMode');
    expect(step({ kind: 'instanceName', name: 'a' })).toBe('text.instanceName');
    for (const c of [{ kind: 'textType', textType: 'input' }, { kind: 'alignment', alignment: 'left' }, { kind: 'letterSpacing', value: 1 }, { kind: 'scrollable', on: true }] as TextChange[]) expect(step(c)).toBe('text.property');
  });

  it('o texto do campo não muda por nenhuma mudança de propriedade', () => {
    const f = field('Hello');
    for (const c of [{ kind: 'toggleBold' }, { kind: 'size', size: 50 }, { kind: 'alignment', alignment: 'right' }] as TextChange[]) expect(textOf(apply(f, c, [1, 3]))).toBe('Hello');
  });
});

// ---- O gesto inteiro: alvo, passo e Desfazer (TextPropsSim) ----
import { fakeEnvironment } from './fixtures';
import { key, TextPropsSim } from './textScenario';

describe('textFlow: cada mudança é um passo', () => {
  const attrs = { ...TEXT_TOOL_FACTORY, face: 'Fake', size: 10 };
  const sim = (type: 'static' | 'dynamic' = 'static') => {
    const s = new TextPropsSim(fakeEnvironment(), { ...attrs, textType: type });
    s.textPress([100, 100]);
    s.type('AB');
    s.press(key('Escape'));
    return s;
  };
  const sizes = (s: TextPropsSim) => s.edited() ?? s.elements().filter((e) => e.text).map((e) => e.text!.runs.map((r) => r.size));

  it('Desfazer volta o campo; mudança igual e item cinza não gravam; a linha é a da tabela', () => {
    const s = sim();
    const rows0 = s.rows().length;
    expect(s.change({ kind: 'size', size: 10 })).toBe(false);
    expect(s.change({ kind: 'letterSpacingStep', step: 'increase' })).toBe(true);
    expect(s.change({ kind: 'size', size: 30 })).toBe(true);
    expect(sizes(s)).toEqual([[30]]);
    expect(s.rows().slice(rows0)).toEqual(['Text Property', 'Font Size']);
    expect(s.undo()).toBe(true);
    expect(sizes(s)).toEqual([[10]]);
    expect(s.redo()).toBe(true);
    expect(sizes(s)).toEqual([[30]]);
    // Sub/Super é do Static: com um Dynamic fica cinza e não grava
    const d = sim('dynamic');
    const rows = d.rows().length;
    expect(d.change({ kind: 'toggleCharacterPosition', position: 'superscript' })).toBe(false);
    expect(d.rows()).toHaveLength(rows);
  });

  it('vários campos: uma linha só para todos; Letter Spacing cinza com dois', () => {
    const s = sim();
    s.textPress([100, 200]); // com o campo selecionado o gesto só tira a seleção
    s.textPress([100, 200]);
    s.type('CD');
    s.press(key('Escape'));
    s.selectFields(0, 1);
    const rows0 = s.rows().length;
    expect(s.change({ kind: 'toggleBold' })).toBe(true);
    expect(s.elements().filter((e) => e.text).map((e) => e.text!.runs[0]!.bold)).toEqual([true, true]);
    expect(s.rows().slice(rows0)).toEqual(['Apply Font']);
    expect(s.change({ kind: 'letterSpacingStep', step: 'increase' })).toBe(false);
    s.undo();
    expect(s.elements().filter((e) => e.text).map((e) => e.text!.runs[0]!.bold)).toEqual([false, false]);
  });

  it('na edição: o trecho muda só ele; o cursor sem trecho deixa o estilo pendente e não grava', () => {
    const s = sim();
    s.selectionDoubleClick(0, [101, 101]);
    s.press(key('a', { ctrl: true }));
    s.press(key('ArrowLeft'));
    s.press(key('ArrowRight', { shift: true }));
    expect(s.change({ kind: 'size', size: 30 })).toBe(true);
    expect(s.edited()!.text!.runs.map((r) => [r.characters, r.size])).toEqual([['A', 30], ['B', 10]]);
    const rows = s.rows().length;
    s.press(key('End'));
    expect(s.change({ kind: 'toggleBold' })).toBe(true); // pendente: sem passo
    expect(s.rows()).toHaveLength(rows);
    expect(s.state.session!.pending).toMatchObject({ bold: true });
    s.type('C');
    expect(s.edited()!.text!.runs.map((r) => [r.characters, r.bold])).toEqual([['A', false], ['B', false], ['C', true]]);
  });

  it('sem nada escolhido a mudança vale para a Text; Esc ou mudar a Text não grava passo', () => {
    const s = new TextPropsSim(fakeEnvironment(), attrs);
    const rows = s.rows().length;
    expect(s.change({ kind: 'size', size: 24 })).toBe(true);
    expect(s.change({ kind: 'alignment', alignment: 'center' })).toBe(true);
    expect(s.attrs).toMatchObject({ size: 24, alignment: 'center' });
    expect(s.rows()).toHaveLength(rows);
    expect(s.change({ kind: 'instanceName', name: 'x' })).toBe(false);
    s.textPress([50, 50]);
    expect(s.edited()!.text!.runs[0]).toMatchObject({ size: 24, alignment: 'center' });
  });

  it('Shift+duplo clique na alça liga o Scrollable do Dynamic em edição (Text Property); no Static, já rolável ou fora da edição nada', () => {
    const s = sim('dynamic');
    expect(s.scrollHandle()).toBe(false); // fora da edição
    s.selectionDoubleClick(0, [101, 101]);
    const rows = s.rows().length;
    expect(s.scrollHandle()).toBe(true);
    expect(s.edited()!.text!.scrollable).toBe(true);
    expect(s.rows().slice(rows)).toEqual(['Text Property']);
    expect(s.scrollHandle()).toBe(false);
    const st = sim();
    st.selectionDoubleClick(0, [101, 101]);
    expect(st.scrollHandle()).toBe(false);
  });
});
