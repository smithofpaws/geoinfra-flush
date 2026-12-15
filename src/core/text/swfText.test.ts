// O campo de texto como definição de SWF (swfText.ts). Fonte falsa: 1000 por em; A = 600, B = 500, espaço = 300 (twips a 12 px: 144, 120, 72).
import { describe, expect, it } from 'vitest';
import type { SwfEditTextDef, SwfTextDef } from '../swfMovie';
import { fakeEnvironment, fakeEnvironmentOf, fakeFont, sampleField, sampleRun, textElement } from './fixtures';
import { layoutText } from './layout';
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

describe('swfText: tipo de fonte do trecho', () => {
  it('Static com trecho de tipo 1 de família comum vira DefineText; Static todo em _sans com 0x40000000 vira DefineEditText wasStatic', () => {
    for (const fontKind of [0x40000000, 1]) {
      const common = field({ runs: [run({ fontKind, characters: 'A' }), run({ fontKind, characters: 'B' })] });
      expect(isSwfEditText(common)).toBe(false);
      expect(of(common).def.kind).toBe('text');
      // O mesmo campo com tipo 1 ou 0x40000000 sai com os mesmos registros e as mesmas fontes.
      expect(of(common)).toEqual(of(field({ runs: [run({ fontKind: 0x40000000, characters: 'A' }), run({ fontKind: 0x40000000, characters: 'B' })] })));
      const device = field({ runs: [run({ fontKind, face: '_sans', postScript: '_sans' })] });
      expect(isSwfEditText(device)).toBe(true);
      expect(of(device).def).toMatchObject({ kind: 'editText', wasStatic: true });
    }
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

  describe('fontes de símbolo', () => {
    // Symbol falsa (a, b e é; o é não é procurado nela) e Times falsa (a, é e espaço), a 10 px.
    const symbolFont = fakeFont({ family: 'Symbol', symbol: true, familyClass: 0x0c03, serifStyle: 5, codePages: 0x80000000, advances: { 97: 700, 98: 650, 233: 900 } });
    const timesFont = fakeFont({ family: 'Times New Roman', advances: { 97: 450, 233: 440 } });
    const symbolEnv = fakeEnvironmentOf([timesFont, symbolFont]);
    const times = (characters: string, over = {}) => run({ characters, face: 'Times New Roman', postScript: 'Times New Roman', size: 10, ...over });
    const symbol = (characters: string, over = {}) => run({ characters, face: 'Symbol', postScript: 'Symbol', size: 10, ...over });
    const withLayout = (f: ReturnType<typeof field>): string => editTextHtml(f, layoutText(f, symbolEnv));
    const dynamic = { textType: 'dynamic', renderAsHTML: true, autoExpand: false } as const;
    const open = (face: string): string => `<p align="left"><font face="${face}" size="10" color="#000000" letterSpacing="0.000000" kerning="1">`;

    it('editTextHtml com o layout: família do 1º trecho no Dynamic com HTML e a da substituta na letra que saiu da fonte de símbolo; sem layout, como antes', () => {
      // O trecho em Symbol desenha na Times (a do 1º trecho); só o é, que o Symbol não procura, ganha a face da substituta (mesmo igual à do pai)
      const f = field({ ...dynamic, runs: [times('a '), symbol('aé'), times(' a')] });
      expect(withLayout(f)).toBe(`${open('Times New Roman')}a a<font face="Times New Roman">é</font> a</font></p>`);
      // Symbol primeiro: o resto do parágrafo sai do Symbol e o é, da Times
      expect(withLayout(field({ ...dynamic, runs: [symbol('a'), times(' aé')] }))).toBe(`${open('Symbol')}a a<font face="Times New Roman">é</font></font></p>`);
      // sem o layout, a face de cada trecho como antes
      expect(editTextHtml(f)).toBe(`${open('Times New Roman')}a <font face="Symbol">aé</font> a</font></p>`);
    });

    it('editTextHtml com o layout: sem HTML (um formato só) cada trecho leva a sua família, e a letra da substituta, a dela', () => {
      // o campo inteiro em Symbol: o é abre o <font> com a Times e o resto do Symbol vai aninhado
      expect(withLayout(field({ textType: 'dynamic', renderAsHTML: false, autoExpand: false, runs: [symbol('éa')] }))).toBe(`${open('Times New Roman')}é<font face="Symbol">a</font></font></p>`);
      // o Static não muda de regra: cada trecho com a sua família
      expect(withLayout(field({ runs: [times('a'), symbol('a')] }))).toBe(`${open('Times New Roman')}a<font face="Symbol">a</font></font></p>`);
    });

    it('editTextHtml com o layout: dois parágrafos têm cada um a família do seu 1º trecho; negrito e link seguem o trecho', () => {
      const f = field({ ...dynamic, runs: [symbol('a\r'), times('a', { bold: true })] });
      const html = withLayout(f);
      expect(html).toBe(`${open('Symbol')}a</font></p><p align="left"><font face="Times New Roman" size="10" color="#000000" letterSpacing="0.000000" kerning="1"><b>a</b></font></p>`);
    });

    it('swfTextOf passa o layout: o HTML do DefineEditText leva a família da letra', () => {
      const f = field({ ...dynamic, runs: [times('a '), symbol('aé')] });
      const { def } = swfTextOf(textElement(f), symbolEnv, 3);
      expect((def as SwfEditTextDef).html).toBe(`${open('Times New Roman')}a a<font face="Times New Roman">é</font></font></p>`);
    });

    it('a fonte do DefineEditText é a da 1ª letra: a substituta quando o campo abre com uma letra que a fonte de símbolo não procura', () => {
      const plain = { textType: 'dynamic', renderAsHTML: false, autoExpand: false } as const;
      expect((swfTextOf(textElement(field({ ...plain, runs: [symbol('éa')] })), symbolEnv, 3).def as SwfEditTextDef).font).toContain('Times New Roman');
      expect((swfTextOf(textElement(field({ ...plain, runs: [symbol('aé')] })), symbolEnv, 3).def as SwfEditTextDef).font).toContain('Symbol');
    });

    it('o campo rolável leva o HTML do texto inteiro com a família de cada letra, também das linhas que o layout corta', () => {
      // 10 px de altura: só a 1ª linha aparece; o é da 2ª ainda ganha a face da substituta no HTML
      const f = field({ ...dynamic, scrollable: true, lineType: 'multiline', area: { minX: 0, minY: 0, maxX: 50, maxY: 10 }, runs: [times('a\r'), symbol('aé')] });
      const { def } = swfTextOf(textElement(f), symbolEnv, 3);
      expect((def as SwfEditTextDef).html).toContain('a<font face="Times New Roman">é</font></font></p>');
    });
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
