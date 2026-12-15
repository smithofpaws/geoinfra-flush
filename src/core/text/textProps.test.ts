import { describe, expect, it } from 'vitest';
import type { TextEditSession } from './edit';
import { insertAtCaret } from './edit';
import { textOf, type TextField } from './field';
import { fakeEnvironmentOf, fakeFont, sampleField, sampleRun } from './fixtures';
import type { FontEnvironment } from './fonts';
import type { FontFaceInfo, FontFile } from './sfnt';
import { layoutText } from './layout';
import { textPropsFaces } from './textFlow';
import { textMenuChange } from './textMenu';
import {
  applyTextChange, applyToToolAttributes, changeTextType, clampFontSize, clampLetterSpacing, clampParagraph, paragraphRange, pendingAfter, textChangeEcho, textChangeEnabled, textChangeStep, toggledValue,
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

describe('textProps: fontes de símbolo e o formato único do Dynamic', () => {
  // Symbol falsa (tabela de símbolo, classe Symbolic) e Times falsa: o catálogo é o do ambiente, a escolha da família acha o PostScript nele.
  const symbolFont = fakeFont({ family: 'Symbol', symbol: true, familyClass: 0x0c03, serifStyle: 5, codePages: 0x80000000, advances: { 97: 700, 98: 650, 103: 600, 100: 600 } });
  const timesFont = fakeFont({ family: 'Times New Roman', advances: { 97: 450, 98: 500, 103: 500, 100: 500, 109: 700, 120: 500 } });
  const attrs = { ...TEXT_TOOL_FACTORY, face: 'Times New Roman', size: 10 };
  /** Um campo "Area = abg m2" já digitado e deixado em edição com a palavra abg selecionada (de 7 a 10). */
  const editing = (over: Partial<typeof attrs> = {}): TextPropsSim => {
    const s = new TextPropsSim(fakeEnvironmentOf([timesFont, symbolFont]), { ...attrs, ...over });
    s.textPress([100, 100]);
    s.type('Area = abg m2');
    s.press(key('Escape'));
    s.selectionDoubleClick(0, [101, 101]);
    s.press(key('Home'));
    for (let i = 0; i < 7; i++) s.press(key('ArrowRight'));
    for (let i = 0; i < 3; i++) s.press(key('ArrowRight', { shift: true }));
    return s;
  };
  const runs = (s: TextPropsSim): [string, string][] => s.edited()!.text!.runs.map((r) => [r.characters, r.face]);
  const symbolChange: TextChange = { kind: 'family', face: 'Symbol', via: 'panel' };

  it('Static: família escolhida com trecho selecionado muda só ele; a letra digitada logo depois entra no trecho e a do fim segue o último', () => {
    const s = editing();
    const rows = s.rows().length;
    expect(s.change(symbolChange)).toBe(true);
    expect(runs(s)).toEqual([['Area = ', 'Times New Roman'], ['abg', 'Symbol'], [' m2', 'Times New Roman']]);
    expect(s.edited()!.text!.runs[1]).toMatchObject({ postScript: 'Symbol' });
    expect(s.rows().slice(rows)).toEqual(['Apply Font']);
    // o cursor logo depois do trecho: a letra digitada fica em Symbol, com o código comum
    s.press(key('ArrowRight'));
    s.type('d');
    expect(runs(s)).toEqual([['Area = ', 'Times New Roman'], ['abgd', 'Symbol'], [' m2', 'Times New Roman']]);
    // no fim do campo: na fonte do último trecho
    s.press(key('End'));
    s.type('x');
    expect(runs(s)).toEqual([['Area = ', 'Times New Roman'], ['abgd', 'Symbol'], [' m2x', 'Times New Roman']]);
    expect(s.undo()).toBe(true);
  });

  it('Dynamic sem Render as HTML: mudança de letra com trecho ou com o cursor vale para o campo inteiro, num passo; com HTML e no Static só o trecho', () => {
    // com a palavra selecionada: o campo inteiro em Symbol, um passo
    const s = editing({ textType: 'dynamic' });
    const rows = s.rows().length;
    expect(s.change(symbolChange)).toBe(true);
    expect(runs(s)).toEqual([['Area = abg m2', 'Symbol']]);
    expect(s.rows().slice(rows)).toEqual(['Apply Font']);
    expect(s.undo()).toBe(true);
    expect(runs(s)).toEqual([['Area = abg m2', 'Times New Roman']]);
    // só com o cursor: também no documento (não fica pendente) e no campo inteiro
    s.press(key('ArrowRight'));
    expect(s.change(symbolChange)).toBe(true);
    expect(runs(s)).toEqual([['Area = abg m2', 'Symbol']]);
    expect(s.state.session!.pending).toBeUndefined();
    // outra mudança de letra segue a mesma regra (tamanho de um trecho vale para o campo)
    s.press(key('Home'));
    s.press(key('ArrowRight', { shift: true }));
    expect(s.change({ kind: 'size', size: 30 })).toBe(true);
    expect(s.edited()!.text!.runs.map((r) => [r.characters, r.size])).toEqual([['Area = abg m2', 30]]);
    // com Render as HTML o campo guarda os trechos: só o selecionado muda
    const html = editing({ textType: 'dynamic', renderAsHTML: true });
    expect(html.change(symbolChange)).toBe(true);
    expect(runs(html)).toEqual([['Area = ', 'Times New Roman'], ['abg', 'Symbol'], [' m2', 'Times New Roman']]);
    // o Input fica como era (cada trecho com o seu formato)
    const input = editing({ textType: 'input' });
    expect(input.change(symbolChange)).toBe(true);
    expect(runs(input)).toEqual([['Area = ', 'Times New Roman'], ['abg', 'Symbol'], [' m2', 'Times New Roman']]);
  });

  it('applyTextChange e pendingAfter: formato único só no Dynamic sem HTML, e só nas mudanças de letra', () => {
    const plain = field('Hello world', { textType: 'dynamic', renderAsHTML: false });
    const withRuns = { ...plain, runs: [sampleRun({ characters: 'Hello ', size: 20 }), sampleRun({ characters: 'world', size: 20, bold: true })] };
    // trecho, cursor e campo inteiro dão o mesmo resultado
    for (const range of [[0, 3], [2, 2], null] as const) expect(apply(withRuns, { kind: 'size', size: 40 }, range).runs.map((r) => [r.characters, r.size])).toEqual([['Hello world'.slice(0, 6), 40], ['world', 40]]);
    // a de parágrafo e a do campo não mudam de regra
    expect(apply(withRuns, { kind: 'alignment', alignment: 'right' }, [0, 3]).runs.map((r) => r.alignment)).toEqual(['right', 'right']);
    const session: TextEditSession = { layer: 0, frame: 0, element: 0, anchor: 1, caret: 1 };
    expect(pendingAfter(session, plain, { kind: 'toggleBold' }, catalog)).toBeNull();
    // com HTML e no Static o cursor segue pendente e o trecho só o trecho
    const html = { ...withRuns, renderAsHTML: true };
    expect(pendingAfter(session, html, { kind: 'toggleBold' }, catalog)?.pending).toMatchObject({ bold: true });
    expect(apply(html, { kind: 'size', size: 40 }, [0, 3]).runs.map((r) => [r.characters, r.size])).toEqual([['Hel', 40], ['lo ', 20], ['world', 20]]);
    const stat = { ...withRuns, textType: 'static' as const };
    expect(apply(stat, { kind: 'size', size: 40 }, [0, 3]).runs.map((r) => [r.characters, r.size])).toEqual([['Hel', 40], ['lo ', 20], ['world', 20]]);
    expect(pendingAfter(session, stat, { kind: 'toggleBold' }, catalog)?.pending).toMatchObject({ bold: true });
  });
});

describe('textFlow: as faces que a mudança pede antes de aplicar', () => {
  // O catálogo conhece as faces (o Properties as lista); o ambiente só tem o arquivo das que já foram lidas.
  const times = fakeFont({ family: 'Times New Roman', postScript: 'TimesNewRomanPSMT', advances: { 97: 450, 98: 500, 103: 500, 109: 700, 50: 500 } });
  const timesBold = fakeFont({ family: 'Times New Roman', postScript: 'TimesNewRomanPS-BoldMT', bold: true, advances: { 97: 500, 98: 550, 103: 500, 109: 800, 50: 500 } });
  const arial = fakeFont({ family: 'Arial', postScript: 'ArialMT', advances: { 97: 600, 98: 600, 103: 600, 109: 900, 50: 600 } });
  const arialBold = fakeFont({ family: 'Arial', postScript: 'Arial-BoldMT', bold: true, advances: { 97: 700, 98: 700, 103: 700, 109: 1000, 50: 700 } });
  const symbolFont = fakeFont({ family: 'Symbol', postScript: 'Symbol', symbol: true, familyClass: 0x0c03, serifStyle: 5, codePages: 0x80000000, advances: { 97: 700, 98: 650, 103: 600 } });
  const full = fakeEnvironmentOf([times, timesBold, arial, arialBold, symbolFont]);
  const lacking = (...fonts: readonly FontFile[]) => ({ ...full, files: new Map([...full.files].filter(([, f]) => !fonts.includes(f))) });
  const attrs = { ...TEXT_TOOL_FACTORY, face: 'Times New Roman', size: 10 };
  const arialChange: TextChange = { kind: 'family', face: 'Arial', via: 'panel' };
  const familyNames = (faces: readonly FontFaceInfo[]): string[] => faces.map((f) => f.fullName);

  /** "Area = abg m2" em Times, o campo em edição com a palavra abg escolhida (de 7 a 10), com o ambiente `env`. */
  const editing = (env: FontEnvironment, over: Partial<typeof attrs> = {}): TextPropsSim => {
    const s = new TextPropsSim(env, { ...attrs, ...over });
    s.textPress([100, 100]);
    s.type('Area = abg m2');
    s.press(key('Escape'));
    s.selectionDoubleClick(0, [101, 101]);
    s.press(key('Home'));
    for (let i = 0; i < 7; i++) s.press(key('ArrowRight'));
    for (let i = 0; i < 3; i++) s.press(key('ArrowRight', { shift: true }));
    return s;
  };
  const faces = (s: TextPropsSim, change: TextChange, env: FontEnvironment = s.env) => textPropsFaces(s.state, change, env);
  const width = (s: TextPropsSim): number => s.box(s.edited()!)[2];

  it('a família nova sem arquivo é pedida; com o arquivo, nada', () => {
    const s = editing(lacking(arial));
    expect(familyNames(faces(s, arialChange))).toEqual(['Arial']);
    expect(faces(s, arialChange, full)).toEqual([]);
    // a Symbol lida e a Arial não: só a que falta
    expect(familyNames(faces(s, { kind: 'family', face: 'Symbol', via: 'panel' }))).toEqual([]);
    expect(familyNames(faces(editing(lacking(symbolFont)), { kind: 'family', face: 'Symbol', via: 'panel' }))).toEqual(['Symbol']);
    // a mudança que não muda nada (a família que o trecho já tem) não pede face
    expect(faces(s, { kind: 'family', face: 'Times New Roman', via: 'panel' })).toEqual([]);
  });

  it('sem o arquivo da face o campo perderia as letras do trecho na caixa', () => {
    const s = editing(lacking(arial));
    const before = width(s);
    // é por isso que a face é pedida antes de aplicar
    expect(familyNames(faces(s, arialChange))).toEqual(['Arial']);
    s.change(arialChange);
    // a face não lida deixa o trecho sem medida: "abg" sai da caixa, que encolhe
    expect(width(s)).toBeLessThan(before);
    // com o arquivo lido (a face pedida chegou) a caixa cobre o texto todo e cresce
    const ready = editing(full);
    ready.change(arialChange);
    expect(width(ready)).toBeGreaterThan(before);
    expect(faces(ready, arialChange)).toEqual([]);
  });

  it('Bold pede a face negrita da família; Size e Letter spacing não pedem nada', () => {
    const s = editing(lacking(timesBold));
    expect(familyNames(faces(s, { kind: 'toggleBold' }))).toEqual(['Times New Roman Bold']);
    expect(familyNames(faces(s, { kind: 'fontStyle', style: 'Bold', via: 'panel' }))).toEqual(['Times New Roman Bold']);
    expect(faces(s, { kind: 'size', size: 30 })).toEqual([]);
    expect(faces(s, { kind: 'letterSpacing', value: 5 })).toEqual([]);
    // com a negrita lida, Bold não pede nada
    expect(faces(s, { kind: 'toggleBold' }, full)).toEqual([]);
  });

  it('Text > Font pede a face da família e do estilo', () => {
    const s = editing(lacking(arial, arialBold));
    expect(familyNames(faces(s, textMenuChange({ kind: 'font', family: 'Arial', style: null })))).toEqual(['Arial']);
    expect(familyNames(faces(s, textMenuChange({ kind: 'font', family: 'Arial', style: 'Bold' })))).toEqual(['Arial Bold']);
    // o estilo que a família não tem pede só a face da família
    expect(familyNames(faces(s, textMenuChange({ kind: 'font', family: 'Arial', style: 'Light' })))).toEqual(['Arial']);
  });

  it('cursor sem trecho: a face do estilo pendente; a Text sem campo: nada', () => {
    const s = editing(lacking(arial));
    s.press(key('ArrowRight')); // o trecho recolhe: o cursor sem trecho
    expect(s.state.session!.anchor).toBe(s.state.session!.caret);
    expect(familyNames(faces(s, arialChange))).toEqual(['Arial']);
    expect(faces(s, arialChange, full)).toEqual([]);
    // mudança que não muda o estilo pendente
    expect(faces(s, { kind: 'family', face: 'Times New Roman', via: 'panel' })).toEqual([]);
    // sem campo: a Text guarda só os atributos do próximo campo
    const tool = new TextPropsSim(lacking(arial), attrs);
    expect(faces(tool, arialChange)).toEqual([]);
  });

  it('campos escolhidos: a face de cada campo que muda', () => {
    const s = editing(lacking(arial));
    s.press(key('Escape'));
    expect(s.state.selection).not.toBeNull();
    expect(familyNames(faces(s, arialChange))).toEqual(['Arial']);
    expect(faces(s, { kind: 'size', size: 30 })).toEqual([]);
  });

  it('Dynamic e Input: a face do trecho também', () => {
    for (const textType of ['dynamic', 'input'] as const) {
      const s = editing(lacking(arial), { textType, renderAsHTML: true });
      expect(familyNames(faces(s, arialChange))).toEqual(['Arial']);
    }
    // o Dynamic sem HTML muda o campo inteiro, e os trechos de antes também precisam do arquivo
    const plain = editing(lacking(arial, times), { textType: 'dynamic' });
    expect(familyNames(faces(plain, arialChange))).toEqual(['Arial']);
  });

  it('é pura: não muda o estado nem o ambiente', () => {
    const s = editing(lacking(arial));
    const before = s.state;
    faces(s, arialChange);
    expect(s.state).toBe(before);
  });
});

describe('textFlow: a caixa acompanha a letra do trecho', () => {
  const times = fakeFont({ family: 'Times New Roman', postScript: 'TimesNewRomanPSMT', advances: { 97: 450, 98: 500, 103: 500, 109: 700, 50: 500 } });
  const arial = fakeFont({ family: 'Arial', postScript: 'ArialMT', advances: { 97: 600, 98: 600, 103: 600, 109: 900, 50: 600 } });
  // A Verdana falsa sobe e desce mais que as outras: a linha fica mais alta e a linha de base desce.
  const verdana = fakeFont({ family: 'Verdana', postScript: 'Verdana', win: [1000, 300], advances: { 97: 700, 98: 700, 103: 700, 109: 1100, 50: 700 } });
  const env = fakeEnvironmentOf([times, arial, verdana]);
  const attrs = { ...TEXT_TOOL_FACTORY, face: 'Times New Roman', size: 10 };
  const change = (face: string): TextChange => ({ kind: 'family', face, via: 'panel' });

  /** "Area = abg m2" em Times; sem `drag` o campo cresce, com `drag` é de largura fixa. O trecho escolhido [from, to) (abg = 7 a 10). */
  const editing = (drag: [number, number] | null = null, range: readonly [number, number] = [7, 10]): TextPropsSim => {
    const s = new TextPropsSim(env, attrs);
    s.textPress([100, 100], drag);
    s.type('Area = abg m2');
    s.press(key('Escape'));
    s.selectionDoubleClick(0, [101, 101]);
    s.press(key('Home'));
    for (let i = 0; i < range[0]; i++) s.press(key('ArrowRight'));
    for (let i = range[0]; i < range[1]; i++) s.press(key('ArrowRight', { shift: true }));
    return s;
  };
  const box = (s: TextPropsSim) => s.box(s.edited()!);
  const baseline = (s: TextPropsSim): number => layoutText(s.edited()!.text!, env, { editing: true }).lines[0]!.baseline / 20;
  const selected = (s: TextPropsSim): [number, number] => [s.state.session!.anchor, s.state.session!.caret];

  it('mudar a família de um trecho refaz o campo que cresce na hora: a caixa cobre o texto todo, cresce e encolhe', () => {
    const s = editing();
    const [x0, y0, w0, h0] = box(s);
    expect(s.change(change('Arial'))).toBe(true);
    const [x1, y1, w1, h1] = box(s);
    // "abg" passa de 14,5 a 18 px: a linha inteira (inclusive " m2") fica dentro da caixa
    expect(w1 - w0).toBeCloseTo(3.5, 6);
    expect([x1, y1, h1]).toEqual([x0, y0, h0]);
    // outra família mais larga ainda: cresce de novo; a Times de volta encolhe até a caixa de antes
    expect(s.change(change('Verdana'))).toBe(true);
    expect(box(s)[2] - w0).toBeCloseTo(6.5, 6);
    expect(s.change(change('Times New Roman'))).toBe(true);
    expect(box(s)[2]).toBeCloseTo(w0, 6);
    // Ctrl+A e a mudança no texto inteiro: a caixa acompanha as letras todas
    s.press(key('a', { ctrl: true }));
    s.change(change('Arial'));
    const whole = box(s)[2];
    const alone = editing();
    alone.press(key('a', { ctrl: true }));
    alone.change(change('Arial'));
    expect(whole).toBe(box(alone)[2]);
  });

  it('X e Y ficam; a linha de base desce o que a maior subida da linha pedir', () => {
    const s = editing();
    const [x0, y0, , h0] = box(s);
    const base0 = baseline(s);
    s.change(change('Verdana'));
    const [x1, y1, , h1] = box(s);
    expect([x1, y1]).toEqual([x0, y0]);
    // a Verdana sobe 2 px mais (win 1000 contra 800 em 10 px) e desce 1 px mais: a linha de base desce 2 e a caixa ganha 3
    expect(baseline(s) - base0).toBeCloseTo(2, 6);
    expect(h1 - h0).toBeCloseTo(3, 6);
    // a linha de uma família menor devolve a caixa
    s.change(change('Times New Roman'));
    expect(baseline(s)).toBeCloseTo(base0, 6);
    expect(box(s)[3]).toBeCloseTo(h0, 6);
  });

  it('largura fixa: a largura fica, a quebra e a altura acompanham', () => {
    const s = editing([164, 100]);
    const [, , w0, h0] = box(s);
    expect(s.edited()!.text!.autoExpand).toBe(false);
    s.change(change('Verdana')); // 6,5 px a mais na linha (61 para 67,5 em 64): o " m2" desce para a 2ª linha
    const [, , w1, h1] = box(s);
    expect(w1).toBe(w0);
    expect(h1).toBeGreaterThan(h0);
    expect(layoutText(s.edited()!.text!, env, { editing: true }).lines).toHaveLength(2);
    s.change(change('Times New Roman'));
    expect(box(s)[2]).toBe(w0);
    expect(box(s)[3]).toBeCloseTo(h0, 6);
  });

  it('Desfazer volta a letra e a caixa juntas com o trecho escolhido; Refazer igual', () => {
    const s = editing();
    const before = box(s);
    const rows = s.rows().length;
    s.change(change('Arial'));
    const after = box(s);
    expect(s.rows().slice(rows)).toEqual(['Apply Font']);
    expect(s.undo()).toBe(true);
    expect(box(s)).toEqual(before);
    expect(selected(s)).toEqual([7, 10]);
    expect(s.edited()!.text!.runs.map((r) => r.face)).toEqual(['Times New Roman']);
    expect(s.redo()).toBe(true);
    expect(box(s)).toEqual(after);
    expect(selected(s)).toEqual([7, 10]);
    expect(s.edited()!.text!.runs.map((r) => [r.characters, r.face])).toEqual([['Area = ', 'Times New Roman'], ['abg', 'Arial'], [' m2', 'Times New Roman']]);
  });

  it('a família digitada com Enter grava a mesma linha duas vezes: o primeiro Desfazer não muda nada', () => {
    const s = editing();
    const before = box(s);
    const rows = s.rows().length;
    s.change({ kind: 'family', face: 'Arial', via: 'typed' });
    const after = box(s);
    expect(s.rows().slice(rows)).toEqual(['Apply Font', 'Apply Font']);
    s.undo();
    expect(box(s)).toEqual(after);
    expect(s.edited()!.text!.runs.map((r) => r.face)).toContain('Arial');
    s.undo();
    expect(box(s)).toEqual(before);
    expect(selected(s)).toEqual([7, 10]);
    // a escolhida na lista grava uma só
    const listed = editing();
    const n = listed.rows().length;
    listed.change(change('Arial'));
    expect(listed.rows().slice(n)).toEqual(['Apply Font']);
  });

  it('a mudança digitada só repete a linha na edição; nos campos escolhidos e na Text é uma só', () => {
    const typed: TextChange = { kind: 'family', face: 'Arial', via: 'typed' };
    expect(textChangeEcho(typed)).toBe('text.applyFont');
    expect(textChangeEcho(change('Arial'))).toBeNull();
    expect(textChangeEcho({ kind: 'family', face: 'Arial', via: 'menu' })).toBeNull();
    expect(textChangeEcho({ kind: 'size', size: 9 })).toBeNull();
    const s = editing();
    s.press(key('Escape'));
    const rows = s.rows().length;
    s.change(typed);
    expect(s.rows().slice(rows)).toEqual(['Apply Font']);
    const tool = new TextPropsSim(env, attrs);
    tool.change(typed);
    expect(tool.rows()).toEqual([]);
  });
});
