import { describe, expect, it } from 'vitest';
import { deepFreeze } from '../deepFreeze';
import { DXF_FONT_NAME_LIMIT, type DxfTextStyle } from './dxfParse';
import { DXF_MTEXT_DEPTH_LIMIT, mtextRuns, styleFontRef, textRuns, type DxfFontRef, type DxfTextFormat, type DxfTextRun } from './dxfText';

const ARIAL: DxfFontRef = { file: 'arial.ttf', family: '', bold: false, italic: false };
const BASE: DxfTextFormat = { font: ARIAL, height: 2.5, color: '#00ff00', underline: false, overline: false, strike: false };
const ANSI = 'windows-1252';
const COLORS: Readonly<Record<number, string>> = { 1: '#ff0000', 5: '#0000ff', 7: '#ffffff' };
const colorOf = (aci: number): string | null => COLORS[aci] ?? null;

const chars = (runs: readonly DxfTextRun[]): string => runs.map((r) => r.characters).join('|');
const mtext = (raw: string, base: DxfTextFormat = BASE) => mtextRuns(raw, base, ANSI, colorOf);

describe('styleFontRef', () => {
  it('o arquivo vem sem os diretórios (barra e barra invertida) e a família e os flags do XDATA vêm junto', () => {
    const style: DxfTextStyle = { font: 'C:\\Windows\\Fonts\\arial.ttf', family: ' Arial ', bold: true, italic: false, height: 0, widthFactor: 1, oblique: 0, vertical: false };
    expect(styleFontRef(style)).toEqual({ file: 'arial.ttf', family: 'Arial', bold: true, italic: false });
    expect(styleFontRef({ ...style, font: '/usr/share/fonts/times.ttf', family: '', bold: false }).file).toBe('times.ttf');
  });

  it('o estilo ausente (arquivo sem tabela) é a fonte txt, a de todo desenho antigo', () => {
    expect(styleFontRef(undefined)).toEqual({ file: 'txt', family: '', bold: false, italic: false });
  });

  it('o estilo sem arquivo nem família fica vazio (a colocação cai na fonte que falta)', () => {
    expect(styleFontRef({ font: '', family: '', bold: false, italic: false, height: 0, widthFactor: 1, oblique: 0, vertical: false })).toEqual({ file: '', family: '', bold: false, italic: false });
  });
});

describe('textRuns: caracteres de uma linha de TEXT', () => {
  it('%%c, %%d, %%p e %%% viram Ø, °, ± e %; %%u, %%o e %%k ligam e desligam as linhas; %%nnn pela página de código; outro %% fica', () => {
    expect(chars(textRuns('%%c25 %%D %%P %%% %%C', BASE, ANSI))).toBe('Ø25 ° ± % Ø');
    // Sublinhado: o código divide o trecho e some do texto; ligar de novo desliga.
    const under = textRuns('a%%ub%%uc', BASE, ANSI);
    expect(under.map((r) => [r.characters, r.underline])).toEqual([
      ['a', false],
      ['b', true],
      ['c', false],
    ]);
    const lines = textRuns('%%oA%%kB%%OC%%KD', BASE, ANSI);
    expect(lines.map((r) => [r.characters, r.overline, r.strike])).toEqual([
      ['A', true, false],
      ['B', true, true],
      ['C', false, true],
      ['D', false, false],
    ]);
    // Três dígitos de 000 a 255: o byte pela página de código do arquivo.
    expect(chars(textRuns('caf%%233 %%176', BASE, 'windows-1252'))).toBe('café °');
    expect(chars(textRuns('%%192%%224', BASE, 'windows-1251'))).toBe('Аа');
    // Outro %% fica como está: dois dígitos, valor acima de 255, letra desconhecida, o % sozinho e o fim do texto.
    expect(chars(textRuns('%%12 %%999 %%x 5% %%', BASE, ANSI))).toBe('%%12 %%999 %%x 5% %%');
  });

  it('\\U+XXXX vira o caractere, também em par substituto; circunflexo vira o caractere de controle; \\M+ fica como texto', () => {
    expect(chars(textRuns('caf\\U+00E9 \\u+00e9 \\U+00e9', BASE, ANSI))).toBe('café \\u+00e9 é');
    // Exatamente quatro dígitos hexadecimais; com menos, o texto fica como veio.
    expect(chars(textRuns('\\U+E9 \\U+00G9', BASE, ANSI))).toBe('\\U+E9 \\U+00G9');
    expect(chars(textRuns('\\U+D83D\\U+DE00', BASE, ANSI))).toBe('\u{1F600}');
    // `^I` é a tabulação, `^J` o LF (os dois viram espaço numa linha só), `^ ` o próprio circunflexo; os demais são `(código − 64) mod 126`.
    expect(chars(textRuns('a^Ib^Jc^ d', BASE, ANSI))).toBe('a b c^d');
    expect(chars(textRuns('x^A', BASE, ANSI))).toBe('x ');
    expect(chars(textRuns('\\M+1234a', BASE, ANSI))).toBe('\\M+1234a');
  });

  it('uma linha só: LF, CR e tabulação viram espaço; o texto vazio não dá trecho; a cor, a fonte e a altura vêm da base', () => {
    expect(chars(textRuns('a\nb\tc\rd', BASE, ANSI))).toBe('a b c d');
    expect(textRuns('', BASE, ANSI)).toEqual([]);
    const [run] = textRuns('Abc', { ...BASE, color: '#12345678' }, ANSI);
    expect(run).toEqual({ ...BASE, color: '#12345678', characters: 'Abc' });
  });

  it('não muta a base nem os trechos de antes, e devolve a mesma coisa na segunda leitura', () => {
    const base: DxfTextFormat = { ...BASE, font: { ...ARIAL } };
    deepFreeze(base);
    const first = textRuns('a%%ub%%c', base, ANSI);
    expect(textRuns('a%%ub%%c', base, ANSI)).toEqual(first);
    expect(base.underline).toBe(false);
  });
});

describe('mtextRuns: o MTEXT', () => {
  it('MTEXT: \\P e LF quebram parágrafo, \\~ é espaço sem quebra, escapes e tabulação; os \\P do fim somem', () => {
    const { runs, columns, codes } = mtext('um\\Pdois\ntrês\\~quatro\\\\ \\{x\\} a\tb^Ic');
    expect(chars(runs)).toBe('um\rdois\rtrês\u00a0quatro\\ {x} a b c');
    expect(columns).toBe(false);
    expect(codes).toEqual([]);
    // Os \P do fim e o LF do fim não acrescentam linha; os do começo ficam (um parágrafo vazio no topo).
    expect(chars(mtext('abc\\P\\P\\P').runs)).toBe('abc');
    expect(chars(mtext('\\P\\Pabc\\P').runs)).toBe('\r\rabc');
    expect(mtext('\\P\\P').runs).toEqual([]);
    expect(mtext('').runs).toEqual([]);
    // \N (quebra de coluna) vira quebra de parágrafo e avisa que havia colunas.
    expect(mtext('a\\Nb')).toMatchObject({ columns: true });
    expect(chars(mtext('a\\Nb').runs)).toBe('a\rb');
    // Barra no fim do texto e caractere de controle: a barra fica, o controle vira espaço.
    expect(chars(mtext('fim\\').runs)).toBe('fim\\');
    expect(chars(mtext('a\u0001b').runs)).toBe('a b');
  });

  it('MTEXT: \\f com família, negrito e itálico, \\F com arquivo, \\H absoluto e relativo, \\C pelo índice, \\c em BGR, sublinhado, sobrelinha e tachado, chaves guardam e devolvem o formato', () => {
    // Fonte: a família com negrito e itálico pelas partes `|b1` e `|i1` (as partes c e p não contam), o arquivo sem diretórios, o nome vazio não muda.
    const fonts = mtext('\\fArial|b1|i1|c0|p34;A\\fTimes New Roman|i1;B\\f;C\\FC:\\Fonts\\cour.ttf;D\\Fromans.shx|c0;E');
    expect(fonts.runs.map((r) => [r.characters, r.font])).toEqual([
      ['A', { file: '', family: 'Arial', bold: true, italic: true }],
      ['BC', { file: '', family: 'Times New Roman', bold: false, italic: true }],
      ['D', { file: 'cour.ttf', family: '', bold: false, italic: true }],
      ['E', { file: 'romans.shx', family: '', bold: false, italic: true }],
    ]);
    // Altura: absoluta em unidades do desenho, relativa com `x` (vezes a de agora); 0 e o sinal: o valor absoluto, 0 não muda.
    const heights = mtext('a\\H5;b\\H2x;c\\H0;d\\H-3;e\\H0.5x;f');
    expect(heights.runs.map((r) => [r.characters, r.height])).toEqual([
      ['a', 2.5],
      ['b', 5],
      ['cd', 10],
      ['e', 3],
      ['f', 1.5],
    ]);
    // Cor: o índice pela tabela do chamador; 0, 256 e o índice sem cor valem a cor da entidade; o valor acima de 256 não muda nada.
    const colors = mtext('a\\C1;b\\C5;c\\C0;d\\C1;e\\C256;f\\C9;g\\C300;h');
    expect(colors.runs.map((r) => [r.characters, r.color])).toEqual([
      ['a', '#00ff00'],
      ['b', '#ff0000'],
      ['c', '#0000ff'],
      ['d', '#00ff00'],
      ['e', '#ff0000'],
      ['fgh', '#00ff00'],
    ]);
    // \c é a cor verdadeira com a ordem invertida do formato (0xBBGGRR): 16711680 = 0xFF0000 é azul; o alfa da entidade vale em todos os trechos.
    expect(mtext('\\c16711680;azul').runs[0]!.color).toBe('#0000ff');
    expect(mtext('\\c255;vermelho').runs[0]!.color).toBe('#ff0000');
    expect(mtext('\\c65280;verde').runs[0]!.color).toBe('#00ff00');
    expect(mtext('\\c255;x', { ...BASE, color: '#00ff0080' }).runs[0]!.color).toBe('#ff000080');
    expect(mtext('\\c99999999;fora').runs[0]!.color).toBe('#00ff00');
    // Sublinhado, sobrelinha e tachado: ligam com a maiúscula e desligam com a minúscula.
    const lines = mtext('\\Lu\\lx\\Oo\\ox\\Kk\\kx\\L\\O\\Kall');
    expect(lines.runs.map((r) => [r.characters, r.underline, r.overline, r.strike])).toEqual([
      ['u', true, false, false],
      ['x', false, false, false],
      ['o', false, true, false],
      ['x', false, false, false],
      ['k', false, false, true],
      ['x', false, false, false],
      ['all', true, true, true],
    ]);
    // As chaves guardam o formato e o devolvem no `}`; aninhadas, uma de cada vez; o `}` sem par não faz nada.
    const braces = mtext('a{\\C1;b{\\L c}d}e}f');
    expect(braces.runs.map((r) => [r.characters, r.color, r.underline])).toEqual([
      ['a', '#00ff00', false],
      ['b', '#ff0000', false],
      [' c', '#ff0000', true],
      ['d', '#ff0000', false],
      ['ef', '#00ff00', false],
    ]);
    // Formato igual seguido vira um trecho só.
    expect(mtext('a\\C0;b{c}d').runs).toHaveLength(1);
  });

  it('MTEXT: \\S, \\A, \\Q, \\T, \\W e \\p viram texto plano e entram em codes; letra desconhecida fica como texto; chaves além do limite não fazem nada', () => {
    const all = mtext('\\S1/2; \\S3#4; \\S5^6; \\A1;a\\Q15;b\\T2;c\\W0.5;d\\pi1,l1;e\\Xf');
    expect(chars(all.runs)).toBe('1/2 3/4 5 6 abcdef');
    expect(all.codes).toEqual(['\\S', '\\A', '\\Q', '\\T', '\\W', '\\p']);
    // Cada código entra uma vez, na ordem da primeira aparição.
    expect(mtext('\\Q1;\\S1/2;\\Q2;\\S2/3;').codes).toEqual(['\\Q', '\\S']);
    // Letra desconhecida: a barra e a letra ficam.
    expect(chars(mtext('a\\Zb\\9').runs)).toBe('a\\Zb\\9');
    expect(mtext('a\\Zb').codes).toEqual([]);
    // O \S sem `;` consome o resto como a fração; o `;` ausente do \f e do \p não passa do fim.
    expect(chars(mtext('\\S1/2').runs)).toBe('1/2');
    expect(chars(mtext('x\\pi1').runs)).toBe('x');
    expect(chars(mtext('x\\fArial').runs)).toBe('x');
    // Além do limite de níveis, o `{` e o `}` que o fecha não fazem nada: o \L de dentro vale até o `}` do nível guardado.
    const deep = '{'.repeat(DXF_MTEXT_DEPTH_LIMIT + 1) + '\\La}b';
    expect(mtext(deep).runs.map((r) => [r.characters, r.underline])).toEqual([['ab', true]]);
    expect(mtext(deep + '}c').runs.map((r) => [r.characters, r.underline])).toEqual([
      ['ab', true],
      ['c', false],
    ]);
  });

  it('um % no MTEXT segue a regra do TEXT e os \\U+XXXX viram o caractere; os circunflexos viram controle (LF quebra parágrafo)', () => {
    const { runs } = mtext('Ø%%c \\U+00E9 %%u_%%u 5%% a^Jb');
    expect(runs.map((r) => [r.characters, r.underline])).toEqual([
      ['ØØ é ', false],
      ['_', true],
      [' 5%% a\rb', false],
    ]);
    expect(chars(mtext('\\U+12').runs)).toBe('\\U+12');
  });

  it('não muta a base, devolve o mesmo na segunda leitura e a base de fonte nunca é compartilhada com o trecho alterado', () => {
    const base: DxfTextFormat = { ...BASE, font: { ...ARIAL } };
    deepFreeze(base);
    const raw = '{\\fArial|b1;\\C1;x\\H4;}y\\Lz';
    const first = mtextRuns(raw, base, ANSI, colorOf);
    expect(mtextRuns(raw, base, ANSI, colorOf)).toEqual(first);
    expect(first.runs[1]!.font).toEqual(ARIAL);
  });

  it('o texto de 100 000 letras com o formato trocado a cada uma, com e sem `;`, lê em tempo linear', () => {
    const letters = 'ab'.repeat(25_000);
    let raw = '';
    for (const ch of letters) raw += `\\C${ch === 'a' ? 1 : 5};${ch}`;
    const started = performance.now();
    const { runs } = mtext(raw);
    // Cada \f sem `;` consome o resto: uma busca só, não uma por código.
    mtext('\\f'.repeat(50_000));
    mtext('\\pxx'.repeat(25_000));
    expect(runs).toHaveLength(50_000);
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it('o nome da fonte do \\f e do \\F fica no limite: a família perde o fim e o arquivo perde o começo do caminho, como no STYLE', () => {
    const long = 'x'.repeat(DXF_FONT_NAME_LIMIT * 40);
    const [family, file] = mtext(`\\f${long}|b1;a\\F${'D'.repeat(1000)}\\${long}y.ttf;b`).runs;
    expect(family!.font.family).toBe('x'.repeat(DXF_FONT_NAME_LIMIT));
    expect(family!.font.bold).toBe(true);
    // O arquivo é o fim do caminho (sem os diretórios): o nome que passa do limite guarda o fim, onde fica a extensão.
    expect(file!.font.file).toBe(`${'x'.repeat(DXF_FONT_NAME_LIMIT - 5)}y.ttf`);
    // Dentro do limite o nome fica inteiro.
    const exact = 'F'.repeat(DXF_FONT_NAME_LIMIT);
    expect(mtext(`\\f${exact};a`).runs[0]!.font.family).toBe(exact);
    expect(mtext(`\\F${exact};a`).runs[0]!.font.file).toBe(exact);
  });
});
