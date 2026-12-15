import { describe, expect, it } from 'vitest';
import { IDENTITY, type Matrix } from '../affine';
import type { FrameElement } from '../document';
import type { Point } from '../geometry';
import type { FontEnvironment } from '../text/fonts';
import { newTextFieldWithText, TEXT_TOOL_FACTORY } from '../text/textTool';
import { dxfTextLines } from './dxfExportText';

const NO_FONTS: FontEnvironment = { catalog: [], files: new Map(), mapping: [], defaultFont: '_sans' };
/** O ponto do palco (px) no arquivo de 4000 twips de altura: twips inteiros e o y de baixo para cima. */
const toDxf = (p: Point): Point => [Math.round(p[0] * 20), 4000 - Math.round(p[1] * 20)];

const field = (text: string, size = 14, color = '#ff0000'): FrameElement => newTextFieldWithText({ ...TEXT_TOOL_FACTORY, size }, color, NO_FONTS, [100, 80], text);
const lines = (e: FrameElement, matrix: Matrix = e.matrix ?? IDENTITY) => dxfTextLines(e, matrix, NO_FONTS, toDxf);

describe('o texto do arquivo', () => {
  it('um TEXT por linha do campo, na ordem, com a altura de 1/1,4 do tamanho em twips e a cor da 1ª letra', () => {
    const got = lines(field('Ola\rMundo'));
    expect(got.map((l) => l.text)).toEqual(['Ola', 'Mundo']);
    // 14 px = 280 twips: a altura é 280 / 1,4 = 200.
    expect(got.map((l) => l.height)).toEqual([200, 200]);
    expect(got.map((l) => l.color)).toEqual(['#ff0000', '#ff0000']);
    expect(got.map((l) => l.rotation)).toEqual([0, 0]);
  });

  it('o ponto é o da linha de base (a subida da fonte, 0,9 do tamanho sem fonte) e cada linha desce um passo', () => {
    const got = lines(field('Ola\rMundo'));
    expect(got.map((l) => l.x)).toEqual([2000, 2000]);
    // A linha de base de cima em 80 px (1600 twips) vira 4000 - 1600 = 2400 no arquivo; a de baixo desce 280 + 2 x 20 de entrelinha.
    expect(got.map((l) => l.y)).toEqual([2400, 2080]);
  });

  it('a escala da matriz multiplica a altura e o giro vira o ângulo do arquivo com o sinal trocado, em milésimos', () => {
    const e = field('Ola');
    expect(lines(e, { a: 2, b: 0, c: 0, d: 2, tx: 100, ty: 80 })[0]!.height).toBe(400);
    const turned = lines(e, { a: Math.cos(Math.PI / 6), b: Math.sin(Math.PI / 6), c: -Math.sin(Math.PI / 6), d: Math.cos(Math.PI / 6), tx: 100, ty: 80 });
    expect(turned[0]!.rotation).toBe(-30);
    expect(turned[0]!.height).toBe(200);
  });

  it('linha vazia não sai, e o campo vertical e o que não é texto também não', () => {
    expect(lines(field('Ola\r\rMundo')).map((l) => l.text)).toEqual(['Ola', 'Mundo']);
    const e = field('Ola');
    expect(lines({ ...e, text: { ...e.text!, orientation: 'verticalRightToLeft' } })).toEqual([]);
    expect(lines({ ...e, text: undefined })).toEqual([]);
  });

  it('não muda o campo nem a matriz', () => {
    const e = field('Ola\rMundo');
    const before = JSON.stringify(e);
    lines(e);
    expect(JSON.stringify(e)).toBe(before);
  });
});
