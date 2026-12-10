// O campo de texto como definição de SWF (swfText.ts). Fonte falsa: 1000 por em; A = 600, B = 500, espaço = 300 (twips a 12 px: 144, 120, 72).
import { describe, expect, it } from 'vitest';
import type { SwfEditTextDef, SwfTextDef } from '../swfMovie';
import { fakeEnvironment, fakeFont, sampleField, sampleRun, textElement } from './fixtures';
import { editTextHtml, embeddedCodes, isSwfEditText, swfTextOf } from './swfText';

const env = fakeEnvironment(fakeFont());
const run = (over = {}) => sampleRun({ face: 'Fake', postScript: 'Fake', fontKind: 0x40000000, characters: 'AB', ...over });
const field = (over = {}) => sampleField({ runs: [run()], area: { minX: 0, minY: 0, maxX: 50, maxY: 20 }, ...over });
const of = (f = field(), script: 1 | 2 | 3 = 3) => swfTextOf(textElement(f), env, script);

describe('swfText: Static', () => {
  it('Static vira DefineText com os registros do layout (fonte, cor, altura, avanços com kerning e Letter spacing)', () => {
    const { def, fonts } = of();
    expect(def.kind).toBe('text');
    const t = def as SwfTextDef;
    expect(t.records).toHaveLength(1);
    expect(t.records[0]).toMatchObject({ color: '#000000', height: 240 });
    expect(t.records[0]!.glyphs).toEqual([{ code: 65, advance: 144 }, { code: 66, advance: 120 }]);
    expect(fonts).toHaveLength(1);
    expect(fonts[0]!.codes).toEqual([65, 66]);
    expect(fonts[0]!.editOutlines).toBe(false);
  });

  it('o Letter spacing e o kerning entram no avanço', () => {
    const spaced = of(field({ runs: [run({ letterSpacing: 1 })] })).def as SwfTextDef;
    expect(spaced.records[0]!.glyphs.map((g) => g.advance)).toEqual([164, 140]);
    const kerned = swfTextOf(textElement(field()), fakeEnvironment(fakeFont({ kerning: { 'A,B': -50 } })), 3).def as SwfTextDef;
    expect(kerned.records[0]!.glyphs[0]!.advance).toBe(144 - 12);
  });

  it('a cor com alfa vira DefineText2', () => {
    expect((of(field({ runs: [run({ fillColor: '#ff000080' })] })).def as SwfTextDef).alpha).toBe(true);
    expect((of().def as SwfTextDef).alpha).toBe(false);
  });

  it('um registro novo a cada troca de cor, e y só quando a linha muda', () => {
    const t = of(field({ runs: [run({ characters: 'A' }), run({ characters: 'B', fillColor: '#ff0000' })] })).def as SwfTextDef;
    expect(t.records.map((r) => r.color)).toEqual(['#000000', '#ff0000']);
    // O 2º registro continua na mesma linha: não repete y, e x é o do cursor (sem x).
    expect(t.records[1]!.y).toBeUndefined();
    expect(t.records[1]!.x).toBeUndefined();
  });

  it('CSMTextSettings: readability gridFit 2, Custom com thickness e sharpness, animation e Bitmap sem a tag', () => {
    expect((of().def as SwfTextDef).csm).toEqual({ gridFit: 2, thickness: 0, sharpness: 0 });
    expect((of(field({ renderingMode: 'customThicknessSharpness', antiAliasThickness: -75, antiAliasSharpness: 150 })).def as SwfTextDef).csm).toEqual({ gridFit: 2, thickness: -75, sharpness: 150 });
    expect((of(field({ renderingMode: 'standard' })).def as SwfTextDef).csm).toBeUndefined();
    expect((of(field({ renderingMode: 'bitmap' })).def as SwfTextDef).csm).toBeUndefined();
  });

  it('Bitmap text: a fonte <família>_<tamanho>pt_st', () => {
    const { fonts } = of(field({ renderingMode: 'bitmap' }));
    expect(fonts[0]).toMatchObject({ name: 'Fake_12pt_st', bitmapSize: 12 });
  });

  it('Static com link, Selectable ou device vira DefineEditText wasStatic', () => {
    expect(isSwfEditText(field())).toBe(false);
    expect(isSwfEditText(field({ selectable: true }))).toBe(true);
    expect(isSwfEditText(field({ runs: [run({ url: 'http://a.b/c' })] }))).toBe(true);
    expect(isSwfEditText(field({ renderingMode: 'device' }))).toBe(true);
    const e = of(field({ selectable: true })).def as SwfEditTextDef;
    expect(e).toMatchObject({ kind: 'editText', wasStatic: true, readOnly: true, multiline: true, border: false, noSelect: false, useOutlines: true });
    expect((of(field({ runs: [run({ url: 'http://a.b/c' })] })).def as SwfEditTextDef).noSelect).toBe(true);
  });
});

describe('swfText: Dynamic e Input', () => {
  const dyn = (over = {}) => field({ textType: 'dynamic', lineType: 'singleLine', selectable: true, ...over });

  it('Dynamic e Input: DefineEditText com HTML sempre, borda, Password, Multiline com e sem quebra, readOnly no Dynamic, noSelect sem Selectable, maxLength no Input', () => {
    const d = of(dyn({ border: true })).def as SwfEditTextDef;
    expect(d).toMatchObject({ kind: 'editText', readOnly: true, border: true, noSelect: false, wasStatic: false, wordWrap: false, multiline: false, password: false, useOutlines: false });
    expect(d.html).toBe('<p align="left"><font face="Fake" size="12" color="#000000" letterSpacing="0.000000" kerning="1">AB</font></p>');
    expect((of(dyn({ selectable: false })).def as SwfEditTextDef).noSelect).toBe(true);
    const input = of(dyn({ textType: 'input', lineType: 'password', maxCharacters: 5 })).def as SwfEditTextDef;
    expect(input).toMatchObject({ readOnly: false, password: true, maxLength: 5 });
    expect(of(dyn({ textType: 'input' })).def).not.toHaveProperty('maxLength');
    expect(of(dyn({ lineType: 'multiline' })).def).toMatchObject({ multiline: true, wordWrap: true });
    expect(of(dyn({ lineType: 'multilineNoWrap' })).def).toMatchObject({ multiline: true, wordWrap: false });
  });

  it('a caixa do campo tem 2 px além da área e o CSM do Dynamic é gridFit 1', () => {
    const d = of(dyn()).def as SwfEditTextDef;
    expect(d.bounds).toEqual({ minX: -2, minY: -2, maxX: 52, maxY: 22 });
    expect(d.csm).toEqual({ gridFit: 1, thickness: 0, sharpness: 0 });
  });

  it('Var vazio com ActionScript 3.0 e escrito com 1.0/2.0', () => {
    const f = dyn({ variableName: 'minhaVar' });
    expect((of(f, 3).def as SwfEditTextDef).variableName).toBe('');
    expect((of(f, 2).def as SwfEditTextDef).variableName).toBe('minhaVar');
    expect((of(f, 1).def as SwfEditTextDef).variableName).toBe('minhaVar');
  });

  it('useOutlines só com caracteres embutidos, e as letras embutidas entram na fonte', () => {
    expect((of(dyn()).def as SwfEditTextDef).useOutlines).toBe(false);
    expect(of(dyn()).fonts[0]!.codes).toEqual([]);
    const embedded = of(dyn({ embeddedCharacters: 'AB' }));
    expect((embedded.def as SwfEditTextDef).useOutlines).toBe(true);
    expect(embedded.fonts[0]).toMatchObject({ codes: [65, 66], editOutlines: true });
  });

  it('o layout leva o alinhamento, as margens, o recuo e a entrelinha em twips', () => {
    const d = of(dyn({ runs: [run({ alignment: 'center', leftMargin: 3, rightMargin: 2, indent: 1, lineSpacing: 2 })] })).def as SwfEditTextDef;
    expect(d.layout).toEqual({ align: 2, leftMargin: 60, rightMargin: 40, indent: 20, leading: 40 });
  });
});

describe('swfText: HTML e Character Embedding', () => {
  it('editTextHtml: campo vazio <p align="left"></p>', () => {
    expect(editTextHtml(field({ runs: [run({ characters: '' })] }))).toBe('<p align="left"></p>');
  });

  it('link no HTML: <a href target> com o target só quando escolhido', () => {
    const plain = editTextHtml(field({ runs: [run({ url: 'http://a.b/c' })] }));
    expect(plain).toContain('<a href="http://a.b/c">AB</a>');
    const blank = editTextHtml(field({ runs: [run({ url: 'http://a.b/c', target: '_blank' })] }));
    expect(blank).toContain('<a href="http://a.b/c" target = "_blank">AB</a>');
  });

  it('trechos: o primeiro com todos os atributos, os seguintes aninhados só com o que muda, e voltar ao de antes fecha o <font> de dentro', () => {
    const html = editTextHtml(field({ runs: [run({ characters: 'A', bold: true }), run({ characters: 'B', size: 18, fillColor: '#0000ff' }), run({ characters: 'C', size: 18, fillColor: '#0000ff' })] }));
    expect(html).toBe(
      '<p align="left"><font face="Fake" size="12" color="#000000" letterSpacing="0.000000" kerning="1"><b>A</b><font size="18" color="#0000ff">BC</font></font></p>',
    );
  });

  it('dois parágrafos: um <p> cada, com o alinhamento do trecho', () => {
    const html = editTextHtml(field({ runs: [run({ characters: 'A\rB', alignment: 'left' })] }));
    expect(html.match(/<p /g)).toHaveLength(2);
  });

  it('o texto vai com &, < e > escapados', () => {
    expect(editTextHtml(field({ runs: [run({ characters: 'A&B<C' })] }))).toContain('A&amp;B&lt;C');
  });

  it('embeddedCodes: Lowercase = espaço + a–z, mais os caracteres digitados, só os que a fonte tem', () => {
    const f = field({ textType: 'dynamic', embedRanges: [2] });
    const codes = embeddedCodes(f, null);
    expect(codes.length).toBe(27);
    expect(codes[0]).toBe(32);
    expect(codes.at(-1)).toBe(122);
    // Com a fonte falsa (só A, B, espaço e *) nada de a–z: sobra o espaço.
    expect(embeddedCodes(f, fakeFont())).toEqual([32]);
    expect(embeddedCodes(field({ embeddedCharacters: 'xAy' }), fakeFont())).toEqual([65]);
    expect(embeddedCodes(field({ embedRanges: [1, 3], embeddedCharacters: 'xyz' }), null)).toHaveLength(27 + 11 + 3);
  });
});
