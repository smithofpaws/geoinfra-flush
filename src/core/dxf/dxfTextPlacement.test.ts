import { describe, expect, it } from 'vitest';
import { applyMatrix, IDENTITY, type Matrix } from '../affine';
import { createDocument, setFrameContent, type GroupElement } from '../document';
import { gridApply, gridMatrix } from '../fixedMatrix';
import { emptyShape, HAIRLINE_THICKNESS } from '../shape';
import { fakeFont } from '../text/fixtures';
import { faceKey, missingFonts, resolveFace, type FontEnvironment } from '../text/fonts';
import { layoutText } from '../text/layout';
import type { FontFaceInfo, FontFile } from '../text/sfnt';
import { dxfFile, mtext, style, text } from './dxfFixtures';
import { readDxf, type DxfDrawing, type DxfText } from './dxfImport';
import { dxfGroup, dxfTextNotes } from './dxfPlacement';
import { dxfFontMeasures, dxfRunFont, dxfTextElement } from './dxfTextPlacement';
import type { DxfFontRef } from './dxfText';

// A fonte falsa mede 1000 por em, o ascent é 800 e o descent 200; A (maiúscula) tem 800 de altura, x tem 500 e p desce 200: o tamanho é altura de maiúscula × 1,25.
const MEASURED = fakeFont({ advances: { 120: 500, 112: 500 }, boxes: { 65: [0, 0, 600, 800], 120: [0, 0, 500, 500], 112: [0, -200, 500, 500] } });
const envOf = (font: FontFile = MEASURED, over: Partial<FontEnvironment> = {}): FontEnvironment => ({
  catalog: [font.info],
  files: new Map([[faceKey(font.info), font]]),
  mapping: [],
  defaultFont: 'Fake',
  ...over,
});
const ENV = envOf();
const FAKE: DxfFontRef = { file: 'fake.ttf', family: '', bold: false, italic: false };

const run = (characters: string, over: Partial<DxfText['runs'][number]> = {}): DxfText['runs'][number] => ({ characters, font: FAKE, cap: 16, color: '#000000', underline: false, overline: false, strike: false, ...over });
/** Um TEXT de 'AB' (22 px de largura no tamanho 20, que a maiúscula de 16 px dá) ancorado em (100, 100). */
const textOf = (over: Partial<DxfText> = {}): DxfText => ({
  entity: 'TEXT',
  runs: [run('AB')],
  anchor: [100, 100],
  halign: 'left',
  valign: 'baseline',
  rotation: 0,
  widthFactor: 1,
  oblique: 0,
  mirrorX: false,
  mirrorY: false,
  fit: null,
  boxWidth: 0,
  lineSpacing: 0,
  frame: IDENTITY,
  ...over,
});
const mtextOf = (over: Partial<DxfText> = {}): DxfText => textOf({ entity: 'MTEXT', lineSpacing: 1, ...over });

const placed = (t: DxfText, env: FontEnvironment = ENV): GroupElement => {
  const element = dxfTextElement(t, env);
  if (!element) throw new Error('o texto não entrou');
  return element;
};
/** O campo de um elemento (o próprio, ou o de dentro do grupo com as linhas). */
const fieldOf = (element: GroupElement): GroupElement => (element.text ? element : element.elements[0]!);
const matrixOf = (t: DxfText, env: FontEnvironment = ENV): Matrix => fieldOf(placed(t, env)).matrix!;
const close = (actual: readonly number[], expected: readonly number[], digits = 4): void => expected.forEach((v, i) => expect(actual[i], String(i)).toBeCloseTo(v, digits));
const around = (m: Matrix, p: readonly [number, number]): readonly number[] => applyMatrix(m, [p[0], p[1]]);

/** O ponto do desenho (y para baixo) lido de um DXF com extensões 0 a 288 (a escala é 1). */
const drawingOf = (source: string): DxfDrawing => {
  const r = readDxf(source);
  if (!r.ok) throw new Error(`recusado: ${r.failure.kind}`);
  return r.drawing;
};
const group = (entities: string, vars: Parameters<typeof dxfFile>[3] = {}, env: FontEnvironment = ENV): GroupElement => {
  const g = dxfGroup(drawingOf(dxfFile(entities, [0, 0, 288, 288], [], vars)), env);
  if (!g) throw new Error('nada entrou');
  return g;
};

describe('dxfFontMeasures', () => {
  it('dxfFontMeasures pela caixa dos contornos de A, x e p; sem a face, a reserva', () => {
    const font = fakeFont({ advances: { 120: 500, 112: 500 }, boxes: { 65: [10, 0, 600, 750], 120: [0, -10, 500, 480], 112: [0, -210, 500, 500] } });
    // A base é o fundo do x (−10); a maiúscula e o x contam a partir dela; o descendente é a distância dela ao fundo do p.
    expect(dxfFontMeasures(font)).toEqual({ unitsPerEm: 1000, base: -10, cap: 760, x: 490, descender: 200 });
    expect(dxfFontMeasures(MEASURED)).toEqual({ unitsPerEm: 1000, base: 0, cap: 800, x: 500, descender: 200 });
    // Sem a face, ou sem um desses glifos (a fonte padrão dos testes não tem o x nem o p): a reserva da colocação vale.
    expect(dxfFontMeasures(null)).toBeNull();
    expect(dxfFontMeasures(fakeFont())).toBeNull();
    // Contorno vazio também.
    const hollow: FontFile = { ...MEASURED, outlineOf: () => [] };
    expect(dxfFontMeasures(hollow)).toBeNull();
  });
});

describe('dxfRunFont', () => {
  const face = (over: Partial<FontFaceInfo>): FontFaceInfo => ({ file: 'C:\\Windows\\Fonts\\arial.ttf', index: 0, family: 'Arial', style: 'Regular', postScript: 'ArialMT', fullName: 'Arial', bold: false, italic: false, outlines: 'truetype', ...over });
  const CATALOG: readonly FontFaceInfo[] = [
    face({}),
    face({ file: 'C:\\Windows\\Fonts\\arialbd.ttf', style: 'Bold', postScript: 'Arial-BoldMT', fullName: 'Arial Bold', bold: true }),
    face({ file: 'C:\\Windows\\Fonts\\cour.ttf', family: 'Courier New', postScript: 'CourierNewPSMT', fullName: 'Courier New' }),
    face({ file: 'C:\\Windows\\Fonts\\times.ttf', family: 'Times New Roman', postScript: 'TimesNewRomanPSMT', fullName: 'Times New Roman' }),
    face({ file: 'C:\\Windows\\Fonts\\cambria.ttc', index: 0, family: 'Cambria', postScript: 'Cambria', fullName: 'Cambria' }),
    face({ file: 'C:\\Windows\\Fonts\\cambria.ttc', index: 1, family: 'Cambria Math', postScript: 'CambriaMath', fullName: 'Cambria Math' }),
  ];
  const catalogEnv = { catalog: CATALOG, mapping: [], defaultFont: '_sans' };
  const ref = (over: Partial<DxfFontRef>): DxfFontRef => ({ file: '', family: '', bold: false, italic: false, ...over });

  it('STYLE com arquivo TrueType instalado vira a família da face pelo nome do arquivo, também quando a família tem outro nome', () => {
    // cour.ttf é a Courier New; o nome do arquivo não diferencia maiúsculas; o negrito e o itálico são os da face exata (o XDATA não conta).
    expect(dxfRunFont(ref({ file: 'cour.ttf' }), catalogEnv)).toEqual({ face: 'Courier New', postScript: 'CourierNewPSMT', fontKind: 0x40000000, bold: false, italic: false, missing: null });
    expect(dxfRunFont(ref({ file: 'COUR.TTF', bold: true, italic: true }), catalogEnv)).toMatchObject({ face: 'Courier New', bold: false, italic: false, missing: null });
    expect(dxfRunFont(ref({ file: 'arialbd.ttf' }), catalogEnv)).toMatchObject({ face: 'Arial', postScript: 'Arial-BoldMT', bold: true, missing: null });
    // A coleção: só o índice 0 vale pelo nome do arquivo.
    expect(dxfRunFont(ref({ file: 'cambria.ttc' }), catalogEnv)).toMatchObject({ face: 'Cambria', postScript: 'Cambria', missing: null });
  });

  it('família do XDATA e do \\f com negrito e itálico acham a face; .shx, arquivo sem extensão e fonte que falta levam o nome à Font Mapping com a nota', () => {
    expect(dxfRunFont(ref({ family: 'Arial', bold: true }), catalogEnv)).toMatchObject({ face: 'Arial', postScript: 'Arial-BoldMT', bold: true, italic: false, missing: null });
    // O arquivo que não está instalado cai na família; o itálico que a família não tem fica como pedido (o layout o inclina).
    expect(dxfRunFont(ref({ file: 'Outra.ttf', family: 'Times New Roman', italic: true }), catalogEnv)).toMatchObject({ face: 'Times New Roman', postScript: 'TimesNewRomanPSMT', italic: true, missing: null });
    // `.shx`, nome sem extensão e a fonte que falta: o nome (a família, senão o arquivo sem os diretórios) é a face e o PostScript, e a lista de fontes que faltam o recebe.
    expect(dxfRunFont(ref({ file: 'romans.shx' }), catalogEnv)).toEqual({ face: 'romans.shx', postScript: 'romans.shx', fontKind: 0x40000000, bold: false, italic: false, missing: 'romans.shx' });
    expect(dxfRunFont(ref({ file: 'txt' }), catalogEnv)).toMatchObject({ face: 'txt', postScript: 'txt', missing: 'txt' });
    expect(dxfRunFont(ref({ file: 'x.ttf', family: 'Fonte Inexistente' }), catalogEnv)).toMatchObject({ face: 'Fonte Inexistente', postScript: 'Fonte Inexistente', missing: 'Fonte Inexistente' });
    expect(dxfRunFont(ref({ file: 'MinhaFonte.ttf' }), catalogEnv)).toMatchObject({ face: 'MinhaFonte.ttf', missing: 'MinhaFonte.ttf' });
    // Sem arquivo nem família: a fonte `txt` do formato.
    expect(dxfRunFont(ref({}), catalogEnv)).toMatchObject({ face: 'txt', missing: 'txt' });
    // Um nome sem extensão igual a uma família instalada desenha nela e não conta como falta.
    expect(dxfRunFont(ref({ file: 'Arial' }), catalogEnv)).toMatchObject({ face: 'Arial', postScript: 'Arial', missing: null });
  });

  it('a mesma referência dá o mesmo resultado em qualquer ordem (o índice do catálogo é memorizado sem mudar o que se acha)', () => {
    const refs = [ref({ file: 'cour.ttf' }), ref({ family: 'Arial', bold: true }), ref({ file: 'romans.shx' }), ref({ file: 'cour.ttf' })];
    const first = refs.map((r) => dxfRunFont(r, catalogEnv));
    expect(refs.map((r) => dxfRunFont(r, { ...catalogEnv })).reverse().reverse()).toEqual(first);
    expect(first[0]).toEqual(first[3]);
  });
});

describe('o campo de um TEXT', () => {
  it('TEXT nos alinhamentos da norma: esquerda, centro e direita na linha de base, embaixo, no meio e no topo da maiúscula e Middle pela altura de x caem no ponto', () => {
    // 'AB' no tamanho 20 mede 22 px; a linha de base do campo cai em 16 (o ascent 800 de 1000 a 20 px); a maiúscula tem 16 px, o x 10 e o descendente 4.
    const m = (over: Partial<DxfText>): Matrix => matrixOf(textOf(over));
    expect(m({})).toMatchObject({ a: 1, b: 0, c: 0, d: 1, tx: 100, ty: 84 });
    expect(m({ halign: 'center' })).toMatchObject({ tx: 89, ty: 84 });
    expect(m({ halign: 'right' })).toMatchObject({ tx: 78, ty: 84 });
    expect(m({ valign: 'bottom' })).toMatchObject({ tx: 100, ty: 80 });
    expect(m({ valign: 'middle', halign: 'center' })).toMatchObject({ tx: 89, ty: 92 });
    expect(m({ valign: 'top', halign: 'right' })).toMatchObject({ tx: 78, ty: 100 });
    expect(m({ valign: 'xmiddle', halign: 'center' })).toMatchObject({ tx: 89, ty: 89 });
    // O campo: Static que cresce, sem Selectable, Anti-alias for animation, com a face e o tamanho da maiúscula.
    const field = fieldOf(placed(textOf())).text!;
    expect(field).toMatchObject({ textType: 'static', autoExpand: true, orientation: 'horizontal', lineType: 'multiline', renderingMode: 'standard', selectable: false, renderAsHTML: false, border: false, scrollable: false, maxCharacters: 0 });
    expect(field.runs[0]).toMatchObject({ characters: 'AB', face: 'Fake', postScript: 'Fake', fontKind: 0x40000000, size: 20, fillColor: '#000000', alignment: 'left', autoKern: false, letterSpacing: 0, bold: false, italic: false });
    expect(field.area.maxX - field.area.minX).toBeCloseTo(22.2, 5);
  });

  it('Aligned estica nos dois eixos e Fit só na largura entre os dois pontos, girados pelo vetor; o fator de largura não soma', () => {
    // O comprimento entre os pontos é 44 e o texto mede 22: o dobro. O centro do texto vai para o meio dos pontos.
    const aligned = matrixOf(textOf({ halign: 'center', fit: { length: 44, uniform: true }, widthFactor: 0.5 }));
    expect(aligned).toMatchObject({ a: 2, b: 0, c: 0, d: 2 });
    close(around(aligned, [11, 16]), [100, 100], 2);
    const fit = matrixOf(textOf({ halign: 'center', fit: { length: 44, uniform: false }, widthFactor: 0.5 }));
    expect(fit).toMatchObject({ a: 2, b: 0, c: 0, d: 1 });
    // Girado 90°: o eixo do texto aponta para cima na tela e a escala fica no eixo do texto.
    const turned = matrixOf(textOf({ halign: 'center', fit: { length: 44, uniform: false }, rotation: 90 }));
    close([turned.a, turned.b, turned.c, turned.d], [0, -2, 1, 0]);
    close(around(turned, [11, 16]), [100, 100], 2);
    // Menor que o natural: encolhe.
    expect(matrixOf(textOf({ halign: 'center', fit: { length: 11, uniform: false } })).a).toBe(0.5);
  });

  it('giro, fator de largura como escala horizontal, inclinação como skew e espelho em x e em y na matriz, na grade do original', () => {
    close(Object.values(matrixOf(textOf({ rotation: 30 }))).slice(0, 4), [Math.cos(Math.PI / 6), -0.5, 0.5, Math.cos(Math.PI / 6)], 4);
    expect(matrixOf(textOf({ widthFactor: 2 }))).toMatchObject({ a: 2, b: 0, c: 0, d: 1 });
    // O texto pende para a direita com a inclinação positiva: o topo da maiúscula (y 0 no campo) anda tan(15°) × 16 para a direita da linha de base.
    const slanted = matrixOf(textOf({ oblique: 15 }));
    close([around(slanted, [0, 0])[0]! - around(slanted, [0, 16])[0]!], [Math.tan((15 * Math.PI) / 180) * 16], 2);
    expect(around(slanted, [0, 0])[1]).toBeCloseTo(around(slanted, [0, 16])[1]! - 16, 3);
    // Deitado (85° ou mais) conta 0.
    expect(matrixOf(textOf({ oblique: 85 })).c).toBe(0);
    expect(matrixOf(textOf({ oblique: -90 })).c).toBe(0);
    // Espelho: em x o texto vai para a esquerda do ponto; em y, para cima.
    expect(matrixOf(textOf({ mirrorX: true }))).toMatchObject({ a: -1, d: 1, tx: 100, ty: 84 });
    expect(matrixOf(textOf({ mirrorY: true }))).toMatchObject({ a: 1, d: -1, tx: 100, ty: 116 });
    // A matriz de qualquer combinação cai na grade (a..d em 1/65536, tx e ty no twip).
    const m = matrixOf(textOf({ rotation: 33.3, widthFactor: 1.7, oblique: 12.3, halign: 'center', anchor: [101.234, 88.777], mirrorX: true }));
    expect(gridMatrix(m)).toEqual(m);
    // O sistema do símbolo (y para baixo) com o giro de 90° anti-horário: o fim do texto vai para cima.
    const up = matrixOf(textOf({ rotation: 90 }));
    close(around(up, [22, 16]), [100, 78], 3);
  });

  it('a inclinação gira em torno da linha de base da 1ª linha, e não do ponto do alinhamento (a letra de baixo não sai do lugar)', () => {
    for (const valign of ['top', 'middle', 'bottom'] as const) {
      for (const make of [textOf, mtextOf]) {
        const flat = placed(make({ valign, oblique: 0 }));
        const slanted = placed(make({ valign, oblique: 15 }));
        const baseline = layoutText(fieldOf(flat).text!, ENV).lines[0]!.baseline / 20;
        // O ponto do campo sobre a linha de base cai no mesmo lugar com e sem a inclinação; o topo da maiúscula anda para o lado.
        const [at, was] = [around(fieldOf(slanted).matrix!, [3, baseline]), around(fieldOf(flat).matrix!, [3, baseline])];
        expect(Math.abs(at[0]! - was[0]!), `${make === textOf ? 'TEXT' : 'MTEXT'} ${valign}`).toBeLessThan(0.3);
        expect(at[1]!).toBeCloseTo(was[1]!, 3);
        const top = [around(fieldOf(slanted).matrix!, [3, baseline - 16]), around(fieldOf(flat).matrix!, [3, baseline - 16])];
        expect(top[0]![0]! - top[1]![0]!).toBeGreaterThan(3);
      }
    }
  });

  it('extrusão (0, 0, −1) espelha o texto inteiro em x; inclinada entra plana com a nota de texto 3D; nula não entra', () => {
    // A extrusão invertida espelha em x o ponto e o texto: com o ponto (10, 20), o desenho põe o texto a partir de x = −10, para a esquerda.
    const flipped = group(text('AB', 10, 20, 16, { style: 'Standard', normal: [0, 0, -1] }), { styles: [style('Standard', { font: 'fake.ttf' })] }).elements[0]!;
    expect(flipped.matrix).toMatchObject({ a: -1, d: 1 });
    expect(flipped.matrix!.tx).toBeCloseTo(-10, 3);
    expect(flipped.matrix!.ty).toBeCloseTo(288 - 20 - 16, 3);
    // Inclinada: o texto entra plano (a matriz sem espelho) e a leitura avisa; a extrusão deitada no plano (o texto de pé, que a vista de cima projeta numa reta) também entra plana.
    for (const normal of [[1, 0, 0], [0, 1, 0]] as const) {
      const drawing = drawingOf(dxfFile(text('AB', 10, 20, 16, { normal }), [0, 0, 288, 288]));
      const [inclined] = dxfGroup(drawing, ENV)!.elements;
      expect(inclined!.matrix).toMatchObject({ a: 1, b: 0, c: 0, d: 1 });
      expect(inclined!.matrix!.tx).toBeCloseTo(10, 3);
      expect(drawing.notes).toEqual([{ kind: 'text3d', type: 'TEXT', count: 1 }]);
    }
    // Pouco inclinada (a projeção quase não muda nada): a vista de cima leva o texto, e a nota também.
    const mild = drawingOf(dxfFile(text('AB', 10, 20, 16, { normal: [0.01, 0, 1] }), [0, 0, 288, 288]));
    expect(dxfGroup(mild, ENV)!.elements[0]!.matrix!.a).toBeCloseTo(1, 3);
    expect(mild.notes).toEqual([{ kind: 'text3d', type: 'TEXT', count: 1 }]);
    // Nula: não entra.
    expect(dxfGroup(drawingOf(dxfFile(text('AB', 10, 20, 16, { normal: [0, 0, 0] }), [0, 0, 288, 288])), ENV)).toBeNull();
    // O frame do MTEXT com Z negativo espelha em y.
    expect(matrixOf(mtextOf({ frame: { a: 1, b: 0, c: 0, d: -1, tx: 0, ty: 0 } }))).toMatchObject({ a: 1, d: -1 });
  });

  it('o tamanho pela altura de maiúscula da face instalada e pelo 1,4 da que falta; altura 0 usa a do estilo e depois a $TEXTSIZE', () => {
    const sizeOf = (entities: string, vars: Parameters<typeof dxfFile>[3] = {}): number => group(entities, vars).elements[0]!.text!.runs[0]!.size;
    const fake = [style('Standard', { font: 'fake.ttf' })];
    // Instalada (a fonte falsa tem a maiúscula de 0,8 em): 16 px de maiúscula dão 20; 10,3 dão 12,875 → 12,85 (os vigésimos, para baixo).
    expect(sizeOf(text('AB', 10, 100, 16), { styles: fake })).toBe(20);
    expect(sizeOf(text('AB', 10, 100, 10.3), { styles: fake })).toBe(12.85);
    // A que falta (a Font Mapping desenha): o 1,4 do original, qualquer que seja a face que a substitua.
    expect(sizeOf(text('AB', 10, 100, 10), { styles: [style('Standard', { font: 'romans.shx' })] })).toBe(14);
    expect(sizeOf(text('AB', 10, 100, 10))).toBe(14);
    // A face instalada sem os glifos medidos (a fonte padrão dos testes não tem o x): a reserva 1,4.
    expect(sizeOf(text('AB', 10, 100, 10), { styles: fake }) / 10).toBe(1.25);
    const unmeasured = envOf(fakeFont());
    expect(group(text('AB', 10, 100, 10), { styles: fake }, unmeasured).elements[0]!.text!.runs[0]!.size).toBe(14);
    // Altura 0: a do estilo, senão a $TEXTSIZE, senão 2,5 (o padrão métrico).
    expect(sizeOf(text('AB', 10, 100, 0), { styles: [style('Standard', { font: 'fake.ttf', height: 8 })], textSize: 4 })).toBe(10);
    expect(sizeOf(text('AB', 10, 100, 0), { styles: fake, textSize: 4 })).toBe(5);
    expect(sizeOf(text('AB', 10, 100, 0), { styles: fake })).toBe(3.1);
  });

  it('acima de 2500 todos os trechos encolhem pelo mesmo fator e a matriz o devolve; o fora do alcance sai com a nota textRange', () => {
    const big = textOf({ runs: [run('AB', { cap: 4000 }), run('AB', { cap: 2000 })] });
    const element = placed(big);
    const sizes = element.text!.runs.map((r) => r.size);
    expect(sizes).toEqual([2500, 1250]);
    // O fator é 1/2: a matriz dobra.
    expect(element.matrix).toMatchObject({ a: 2, d: 2 });
    // Absurdo: a matriz passa de 32768, o texto não entra e a nota diz.
    const absurd = textOf({ runs: [run('AB', { cap: 1e12 })] });
    expect(dxfTextElement(absurd, ENV)).toBeNull();
    expect(dxfTextElement(textOf({ runs: [run('AB', { cap: Infinity })] }), ENV)).toBeNull();
    expect(dxfTextElement(textOf({ anchor: [1e9, 0] }), ENV)).toBeNull();
    expect(dxfTextElement(textOf({ rotation: NaN }), ENV)).toBeNull();
    const notes = dxfTextNotes({ extents: true, shape: emptyShape(), texts: [textOf(), absurd, absurd, mtextOf({ anchor: [1e9, 0] })], items: [], graphics: [], notes: [] }, ENV);
    expect(notes).toEqual([
      { kind: 'textRange', type: 'TEXT', count: 2 },
      { kind: 'textRange', type: 'MTEXT', count: 1 },
    ]);
  });

  it('trecho de tamanho zero não entra e o texto que fica sem letra não entra', () => {
    expect(dxfTextElement(textOf({ runs: [run('AB', { cap: 0.001 })] }), ENV)).toBeNull();
    const mixed = placed(textOf({ runs: [run('A'), run('x', { cap: 0.001 }), run('B')] }));
    expect(mixed.text!.runs.map((r) => r.characters)).toEqual(['A', 'B']);
    expect(dxfTextElement(textOf({ runs: [run('  ')] }), ENV)).toBeNull();
  });
});

describe('o campo de um MTEXT', () => {
  it('MTEXT com caixa vira campo de largura fixa que quebra na largura; sem caixa cresce e só quebra no \\P', () => {
    const lines = (t: DxfText): number => {
      const field = placed(t).text!;
      return layoutText(field, ENV).lines.length;
    };
    // 'AB AB AB' mede 22 + 6 + 22 + 6 + 22 = 78 px: numa caixa de 30 quebra a cada palavra.
    const boxed = placed(mtextOf({ runs: [run('AB AB AB')], boxWidth: 30 })).text!;
    expect(boxed.autoExpand).toBe(false);
    expect(boxed.area.maxX - boxed.area.minX).toBe(30);
    expect(layoutText(boxed, ENV).lines).toHaveLength(3);
    // Numa caixa de 60 cabem duas palavras na linha.
    expect(lines(mtextOf({ runs: [run('AB AB AB')], boxWidth: 60 }))).toBe(2);
    // Sem caixa o campo cresce: uma linha por parágrafo, nunca por largura.
    const growing = placed(mtextOf({ runs: [run('AB AB AB\rAB')], boxWidth: 0 })).text!;
    expect(growing.autoExpand).toBe(true);
    expect(layoutText(growing, ENV).lines).toHaveLength(2);
    // O campo do MTEXT é Static, sem Selectable, no modo do texto do SVG.
    expect(growing).toMatchObject({ textType: 'static', lineType: 'multiline', renderingMode: 'standard', selectable: false });
    // A caixa de largura fixa entra na grade do original.
    expect(placed(mtextOf({ boxWidth: 30.123 })).text!.area.maxX).toBe(30.1);
  });

  it('MTEXT com caixa e fator de largura do estilo: quebra na caixa dividida pelo fator, e a linha mais larga cabe na caixa depois da matriz', () => {
    const words = run('AB AB AB AB AB AB AB AB');
    const lines = (t: DxfText): number => layoutText(placed(t).text!, ENV).lines.length;
    /** A largura da linha mais larga depois da matriz do campo (a escala em x é a da matriz). */
    const widest = (t: DxfText): number => {
      const element = fieldOf(placed(t));
      const layout = layoutText(element.text!, ENV);
      const spans = layout.lines.map((l) => (layout.glyphs[l.first + l.count - 1]!.x + layout.glyphs[l.first + l.count - 1]!.advance - layout.glyphs[l.first]!.x) / 20);
      return Math.max(...spans) * element.matrix!.a;
    };
    // O fator 0,5 numa caixa de 60 deixa o campo com 120 de largura: quebra como a caixa de 120 sem fator (duas linhas), e a linha mais larga encolhe para a metade e cabe nos 60.
    const narrow = mtextOf({ runs: [words], boxWidth: 60, widthFactor: 0.5 });
    expect(lines(narrow)).toBe(lines(mtextOf({ runs: [words], boxWidth: 120 })));
    expect(lines(narrow)).toBe(2);
    expect(placed(narrow).text!.area.maxX).toBe(120);
    expect(widest(narrow)).toBeLessThanOrEqual(60);
    expect(widest(narrow)).toBeGreaterThan(45);
    // O fator 2 faz o contrário: o campo fica com 30 e cada palavra quebra sozinha, o que dobrado ainda cabe nos 60 (com o campo de 60 as linhas passavam dos 100).
    const wide = mtextOf({ runs: [words], boxWidth: 60, widthFactor: 2 });
    expect(placed(wide).text!.area.maxX).toBe(30);
    expect(lines(wide)).toBe(8);
    expect(widest(wide)).toBeLessThanOrEqual(60);
    // O fator 1 não muda nada.
    expect(placed(mtextOf({ runs: [words], boxWidth: 60 })).text!.area.maxX).toBe(60);
    // A caixa continua com a borda no ponto do alinhamento: o centro da caixa de 60 cai no ponto, qualquer que seja o fator.
    const centered = fieldOf(placed(mtextOf({ runs: [words], boxWidth: 60, widthFactor: 0.5, halign: 'center' })));
    expect(around(centered.matrix!, [60, 0])[0]).toBeCloseTo(100, 1);
  });

  it('MTEXT com fator de largura minúsculo não lança nem deixa a largura do campo passar de um limite finito', () => {
    for (const widthFactor of [1e-300, 5e-324, 1e-9]) {
      const t = mtextOf({ runs: [run('AB AB AB')], boxWidth: 60, widthFactor });
      let element: GroupElement | null = null;
      expect(() => (element = dxfTextElement(t, ENV)), String(widthFactor)).not.toThrow();
      if (element) expect(Number.isFinite((element as GroupElement).text!.area.maxX), String(widthFactor)).toBe(true);
    }
  });

  it('MTEXT: os nove anexos põem o topo, o meio e a base do bloco e a esquerda, o centro e a direita da caixa no ponto', () => {
    // Uma linha de 'AB' (maiúscula de 16 px, linha de base em 16) numa caixa de 100 de largura: o ponto cai em x = 0, 50 ou 100 e em y = 0, 8 ou 16 do campo.
    const columns = ['left', 'center', 'right'] as const;
    const rows = ['top', 'middle', 'bottom'] as const;
    rows.forEach((valign, r) => {
      columns.forEach((halign, c) => {
        const element = placed(mtextOf({ runs: [run('AB')], boxWidth: 100, anchor: [200, 200], halign, valign }));
        const m = element.matrix!;
        expect(m.tx, `${valign} ${halign}`).toBeCloseTo(200 - 50 * c, 3);
        expect(m.ty, `${valign} ${halign}`).toBeCloseTo(200 - 8 * r, 3);
        // A coluna do anexo é o alinhamento de todos os trechos.
        expect(element.text!.runs[0]!.alignment).toBe(halign);
      });
    });
    // Um bloco de duas linhas: o meio e a base contam desde o topo da maiúscula da primeira linha até a linha de base da última.
    const two = mtextOf({ runs: [run('AB\rAB')], boxWidth: 100, anchor: [200, 200] });
    const baselines = layoutText(placed(two).text!, ENV).lines.map((l) => l.baseline / 20);
    const height = baselines[1]! - (baselines[0]! - 16);
    expect(matrixOf({ ...two, valign: 'top' }).ty).toBeCloseTo(200, 3);
    expect(matrixOf({ ...two, valign: 'middle' }).ty).toBeCloseTo(200 - height / 2, 3);
    expect(matrixOf({ ...two, valign: 'bottom' }).ty).toBeCloseTo(200 - height, 3);
    // Sem caixa a esquerda é a esquerda do texto, o centro e a direita são os da linha mais larga (22 px): o começo da linha cai a 0, 11 ou 22 px antes do ponto.
    const start = (halign: 'left' | 'center' | 'right'): number => {
      const field = placed(mtextOf({ runs: [run('AB')], boxWidth: 0, anchor: [200, 200], halign }));
      const layout = layoutText(field.text!, ENV);
      return applyMatrix(field.matrix!, [layout.lines[0]!.x / 20, layout.lines[0]!.baseline / 20])[0]!;
    };
    expect(start('left')).toBeCloseTo(200, 3);
    expect(start('center')).toBeCloseTo(200 - 11, 1);
    expect(start('right')).toBeCloseTo(200 - 22, 1);
  });

  it('MTEXT: o topo do bloco é o da maiúscula mais alta da 1ª linha, mesmo quando o trecho maior não é o primeiro', () => {
    const field = fieldOf(placed(mtextOf({ runs: [run('AB'), run('AB', { cap: 24 })] })));
    const baseline = layoutText(field.text!, ENV).lines[0]!.baseline / 20;
    // O ponto é (100, 100): o topo da maiúscula de 24 (acima da linha de base) cai em y 100, e a menor fica abaixo dele.
    expect(Math.abs(field.matrix!.ty + baseline - 24 - 100)).toBeLessThanOrEqual(0.06);
  });

  it('MTEXT: direção pelo vetor ou pelo ângulo, entrelinha de 1,667 vezes a maiúscula vezes o fator, largura e inclinação do estilo', () => {
    // O passo entre as linhas de base é 1,667 × 16 = 26,67 (o layout põe a linha na parte inteira), e o fator 1,5 o leva a 40.
    const baselines = (factor: number): number[] => layoutText(placed(mtextOf({ runs: [run('AB\rAB\rAB')], lineSpacing: factor })).text!, ENV).lines.map((l) => l.baseline / 20);
    const one = baselines(1);
    expect(one[1]! - one[0]!).toBeGreaterThanOrEqual(26);
    expect(one[1]! - one[0]!).toBeLessThanOrEqual(27);
    expect(one[2]! - one[0]!).toBeGreaterThanOrEqual(53);
    expect(one[2]! - one[0]!).toBeLessThanOrEqual(54);
    const half = baselines(1.5);
    expect(half[1]! - half[0]!).toBeGreaterThanOrEqual(39);
    expect(half[1]! - half[0]!).toBeLessThanOrEqual(40);
    // O pedido de entrelinha do campo é a diferença para a altura da linha da face (1 em = 20 px).
    expect(placed(mtextOf({ lineSpacing: 1 })).text!.runs[0]!.lineSpacing).toBeCloseTo(1.667 * 16 - 20, 1);
    // A direção (o giro que a leitura calculou do vetor ou do `50`) gira a matriz; o estilo põe a largura e a inclinação.
    const turned = matrixOf(mtextOf({ rotation: 90, widthFactor: 0.8, oblique: 15 }));
    close([turned.a, turned.b], [0, -0.8], 4);
    // A inclinação gira com o texto: o eixo dos y do texto vai para a esquerda e ganha o componente da inclinação.
    close([turned.c, turned.d], [1, Math.tan((15 * Math.PI) / 180)], 3);
    const styled = matrixOf(mtextOf({ widthFactor: 0.8, oblique: 15 }));
    expect(styled.a).toBeCloseTo(0.8, 4);
    expect(styled.c).toBeCloseTo(-Math.tan((15 * Math.PI) / 180), 4);
  });
});

describe('sublinhado, sobrelinha e tachado', () => {
  it('sublinhado, sobrelinha e tachado viram traços finos num grupo com o campo, na cor do trecho, que acompanham a matriz', () => {
    const t = textOf({ runs: [run('AB', { underline: true, color: '#ff0000' }), run('AB', { overline: true, strike: true, color: '#0000ff' })] });
    const element = placed(t);
    // O grupo leva as linhas como forma e o campo como único elemento; sem matriz própria (não é Drawing Object).
    expect(element.matrix).toBeUndefined();
    expect(element.elements).toHaveLength(1);
    expect(element.elements[0]!.text).toBeDefined();
    const field = element.elements[0]!;
    // 'ABAB' = 44 px; a maiúscula tem 16 px; a linha de base do campo fica em 16.
    const mapped = (x: number, y: number): readonly number[] => gridApply(field.matrix!, [x, y]);
    const segs = element.shape.edges.map((e) => ({ color: e.stroke!.color, thickness: e.stroke!.thickness, ends: [e.seg.a, e.seg.b].sort((p, q) => p[0] - q[0]) }));
    expect(segs).toHaveLength(3);
    for (const s of segs) expect(s.thickness).toBe(HAIRLINE_THICKNESS);
    // Sublinhado do 1º trecho: 16 + 16/5 = 19,2 (abaixo da base), de x 0 a 22, em vermelho.
    expect(segs).toContainEqual({ color: '#ff0000', thickness: HAIRLINE_THICKNESS, ends: [mapped(0, 19.2), mapped(22, 19.2)] });
    // Sobrelinha do 2º: 16 − 16 − 3,2 = −3,2; tachado: 16 − 8 = 8; de x 22 a 44, em azul.
    expect(segs).toContainEqual({ color: '#0000ff', thickness: HAIRLINE_THICKNESS, ends: [mapped(22, -3.2), mapped(44, -3.2)] });
    expect(segs).toContainEqual({ color: '#0000ff', thickness: HAIRLINE_THICKNESS, ends: [mapped(22, 8), mapped(44, 8)] });
    // Acompanham o giro, o espelho e a largura do campo: as pontas são as do campo levadas pela matriz, na grade.
    const turned = placed(textOf({ rotation: 30, mirrorX: true, widthFactor: 1.5, runs: [run('AB', { underline: true })] }));
    const m = turned.elements[0]!.matrix!;
    const [edge] = turned.shape.edges;
    const ends = [edge!.seg.a, edge!.seg.b].sort((p, q) => p[0] - q[0]);
    expect(ends).toEqual([gridApply(m, [0, 19.2]), gridApply(m, [22, 19.2])].sort((p, q) => p[0] - q[0]));
    // Letras sem marca não ganham grupo: o campo vem sozinho.
    expect(placed(textOf()).text).toBeDefined();
  });

  it('o traço atravessa os espaços entre letras marcadas, termina onde a marca termina e não passa de uma linha do layout para outra', () => {
    // 'A B' marcado inteiro: uma linha só, de x 0 a 6 + 6 + 10 ... o avanço de A (12), do espaço (6) e de B (10).
    const one = placed(textOf({ runs: [run('A B', { underline: true })] }));
    expect(one.shape.edges).toHaveLength(1);
    const [a, b] = [one.shape.edges[0]!.seg.a, one.shape.edges[0]!.seg.b].sort((p, q) => p[0] - q[0]);
    expect(b![0] - a![0]).toBeCloseTo(28, 3);
    // Duas linhas de MTEXT marcadas: um traço por linha.
    const two = placed(mtextOf({ runs: [run('AB\rAB', { underline: true })] }));
    expect(two.shape.edges).toHaveLength(2);
    // Só a segunda palavra marcada: o traço cobre só ela.
    const part = placed(textOf({ runs: [run('A '), run('B', { underline: true })] }));
    const [p, q] = [part.shape.edges[0]!.seg.a, part.shape.edges[0]!.seg.b].sort((u, v) => u[0] - v[0]);
    expect(q![0] - p![0]).toBeCloseTo(10, 3);
  });
});

describe('a fonte que falta', () => {
  it('a fonte que falta desenha pelo mapeamento lembrado ou pelo padrão, e missingFonts do documento a lista', () => {
    const arial = fakeFont({ boxes: { 65: [0, 0, 600, 800] } });
    const courier: FontFile = { ...arial, info: { ...arial.info, file: 'cour.ttf', family: 'Courier New', postScript: 'CourierNewPSMT', fullName: 'Courier New' } };
    const catalog = [arial.info, courier.info];
    const files = new Map([[faceKey(arial.info), arial], [faceKey(courier.info), courier]]);
    const missingRef: DxfFontRef = { file: 'romans.shx', family: '', bold: false, italic: false };
    const t = textOf({ runs: [run('AB', { font: missingRef })] });
    const element = (env: FontEnvironment): GroupElement => placed(t, env);
    // Sem mapeamento lembrado, a Font mapping default (a fonte falsa, o destino da padrão).
    const byDefault: FontEnvironment = { catalog, files, mapping: [], defaultFont: 'Fake' };
    const field = element(byDefault).text!;
    expect(field.runs[0]).toMatchObject({ face: 'romans.shx', postScript: 'romans.shx', fontKind: 0x40000000 });
    expect(resolveFace(field.runs[0]!, byDefault)).toMatchObject({ missing: true, info: { postScript: 'Fake' } });
    // O tamanho não depende da face que substitui: 16 px de maiúscula dão 22,4 (o 1,4 do original).
    expect(field.runs[0]!.size).toBe(22.4);
    // Com o mapeamento lembrado para esse nome, a substituta é a escolhida.
    const mapped: FontEnvironment = { ...byDefault, mapping: [{ missing: 'romans.shx', to: 'CourierNewPSMT', style: 'Regular' }] };
    expect(resolveFace(element(mapped).text!.runs[0]!, mapped)).toMatchObject({ missing: true, info: { postScript: 'CourierNewPSMT' } });
    // A janela Font Mapping do documento lista o nome.
    const doc = setFrameContent(createDocument(), 0, 0, { shape: emptyShape(), elements: [{ kind: 'group', shape: emptyShape(), elements: [element(byDefault)] }] });
    expect(missingFonts(doc, catalog)).toEqual(['romans.shx']);
    // A face instalada não aparece nessa lista.
    const installed = placed(textOf(), envOf(arial));
    const doc2 = setFrameContent(createDocument(), 0, 0, { shape: emptyShape(), elements: [{ kind: 'group', shape: emptyShape(), elements: [installed] }] });
    expect(missingFonts(doc2, [arial.info])).toEqual([]);
  });

  it('a nota de fonte que falta é uma por entidade (com algum trecho que falta), somada por tipo na ordem do arquivo', () => {
    const missing = run('AB', { font: { file: 'txt', family: '', bold: false, italic: false } });
    const drawing: DxfDrawing = {
      extents: true,
      shape: emptyShape(),
      texts: [textOf(), mtextOf({ runs: [missing, run('AB')] }), textOf({ runs: [missing, missing] }), textOf({ runs: [missing] }), mtextOf({ runs: [missing] })],
      items: [],
      graphics: [],
      notes: [],
    };
    expect(dxfTextNotes(drawing, ENV)).toEqual([
      { kind: 'missingFont', type: 'MTEXT', count: 2 },
      { kind: 'missingFont', type: 'TEXT', count: 2 },
    ]);
    expect(dxfTextNotes({ ...drawing, texts: [textOf()] }, ENV)).toEqual([]);
  });
});

describe('mtext e text do arquivo pelo dxfGroup', () => {
  it('o MTEXT do arquivo com estilo, caixa e anexo entra como campo de largura fixa no ponto', () => {
    const g = group(mtext('AB AB AB', 100, 200, 16, { width: 30, attachment: 7, style: 'Corpo' }), { styles: [style('Corpo', { font: 'fake.ttf' })] });
    const field = g.elements[0]!;
    expect(field.text!.autoExpand).toBe(false);
    expect(field.text!.area.maxX).toBe(30);
    expect(field.text!.runs[0]).toMatchObject({ face: 'Fake', size: 20, alignment: 'left' });
    // Anexo 7 (embaixo à esquerda): a linha de base da última linha cai em y = 288 − 200 = 88; a esquerda da caixa em x = 100.
    const lines = layoutText(field.text!, ENV).lines;
    const bottom = lines[lines.length - 1]!.baseline / 20;
    expect(field.matrix!.tx).toBeCloseTo(100, 3);
    expect(field.matrix!.ty + bottom).toBeCloseTo(88, 3);
  });
});
