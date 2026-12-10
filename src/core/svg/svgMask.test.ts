import { describe, expect, it } from 'vitest';
import { IDENTITY } from '../affine';
import { checkDocument, DOCUMENT_RULES } from '../checkDocument';
import { createDocument, setFrameContent } from '../document';
import type { Point } from '../geometry';
import { fillAt, gradientFill, HAIRLINE_THICKNESS, shapeBounds, type Fill, type Shape, type Stroke } from '../shape';
import { drawableShape, parsePathData, pathSubpaths } from './svgGeometry';
import { maskSilhouette, maskValue, SVG_MASK_THRESHOLD } from './svgMask';

const shapeOf = (d: string, fill: Fill | null, stroke: Stroke | null = null): Shape => drawableShape(pathSubpaths(parsePathData(d).commands, IDENTITY), fill, 'nonzero', stroke);
const square = (x: number, y: number, size: number): string => `M${x} ${y} L${x + size} ${y} L${x + size} ${y + size} L${x} ${y + size} Z`;
const WHITE: Fill = { color: '#ffffff' };
const BLACK: Fill = { color: '#000000' };
const passes = (shape: Shape, p: Point): boolean => fillAt(shape, p) !== null;
const ramp = (from: string, to: string): Fill => gradientFill({ kind: 'linear', stops: [{ color: from, position: 0 }, { color: to, position: 255 }], overflow: 'extend', linearRGB: false, matrix: IDENTITY });

describe('maskValue', () => {
  it('maskValue: luminância e alfa, branco e preto opacos exatos, cinza e alfa parcial aproximados, gradiente pela cor média', () => {
    expect(SVG_MASK_THRESHOLD).toBe(0.5);
    // Branco e preto opacos: 1 e 0, exatos nos dois tipos.
    expect(maskValue(WHITE, 'luminance')).toEqual({ value: 1, exact: true });
    expect(maskValue(BLACK, 'luminance')).toEqual({ value: 0, exact: true });
    expect(maskValue(WHITE, 'alpha')).toEqual({ value: 1, exact: true });
    // No modo alpha a cor não conta: o preto opaco é 1.
    expect(maskValue(BLACK, 'alpha')).toEqual({ value: 1, exact: true });
    // Transparente: 0 nos dois.
    expect(maskValue({ color: '#ffffff00' }, 'luminance')).toEqual({ value: 0, exact: true });
    expect(maskValue({ color: '#00000000' }, 'alpha')).toEqual({ value: 0, exact: true });
    // A luminância pesa os canais (0,2125, 0,7154, 0,0721): o verde puro quase acende, o azul puro quase não; vermelho opaco no modo alpha é 1 (exato).
    const green = maskValue({ color: '#00ff00' }, 'luminance');
    expect(green.value).toBeCloseTo(0.7154, 4);
    expect(green.exact).toBe(false);
    expect(maskValue({ color: '#0000ff' }, 'luminance').value).toBeCloseTo(0.0721, 4);
    expect(maskValue({ color: '#ff0000' }, 'luminance').value).toBeCloseTo(0.2125, 4);
    expect(maskValue({ color: '#ff0000' }, 'alpha')).toEqual({ value: 1, exact: true });
    // Cinza e alfa parcial: aproximados. O alfa multiplica a luminância (branco a 50% de alfa: 0,5).
    const gray = maskValue({ color: '#808080' }, 'luminance');
    expect(gray.value).toBeCloseTo(128 / 255, 6);
    expect(gray.exact).toBe(false);
    const half = maskValue({ color: '#ffffff80' }, 'luminance');
    expect(half.value).toBeCloseTo(128 / 255, 6);
    expect(half.exact).toBe(false);
    const halfAlpha = maskValue({ color: '#00000080' }, 'alpha');
    expect(halfAlpha.value).toBeCloseTo(128 / 255, 6);
    expect(halfAlpha.exact).toBe(false);
    // Gradiente: pela cor média da rampa, nunca exato (de preto a branco: perto de 0,5; de branco a branco: 1, mas ainda inexato).
    const middle = maskValue(ramp('#000000', '#ffffff'), 'luminance');
    expect(middle.value).toBeCloseTo(0.5, 1);
    expect(middle.exact).toBe(false);
    expect(maskValue(ramp('#ffffff', '#ffffff'), 'luminance')).toEqual({ value: 1, exact: false });
    expect(maskValue(ramp('#000000', '#00000000'), 'alpha').value).toBeCloseTo(0.5, 1);
  });
});

describe('maskSilhouette', () => {
  it('maskSilhouette: a de cima vence, fica o que passa do limiar com a cor de cima; traço do conteúdo entra como preenchimento', () => {
    // Retângulo branco com um círculo preto em cima: o círculo vira furo (a de cima vence), tudo exato.
    const hole = maskSilhouette([shapeOf(square(0, 0, 100), WHITE), shapeOf('M70 50 A20 20 0 0 1 50 70 A20 20 0 0 1 30 50 A20 20 0 0 1 50 30 A20 20 0 0 1 70 50 Z', BLACK)], 'luminance');
    expect(hole.approx).toBe(false);
    expect(passes(hole.shape, [10, 10])).toBe(true);
    expect(passes(hole.shape, [50, 50])).toBe(false);
    expect(passes(hole.shape, [150, 50])).toBe(false);
    // A cor que fica é uma só: as arestas entre faces que ficam somem, e o preenchimento do desenho não vaza.
    expect(new Set(hole.shape.edges.flatMap((e) => [e.left?.color, e.right?.color]).filter((c) => c !== undefined)).size).toBe(1);
    // A ordem manda: o preto embaixo e o branco em cima passa (o branco de cima vence).
    const order = maskSilhouette([shapeOf(square(0, 0, 100), BLACK), shapeOf(square(20, 20, 50), WHITE)], 'luminance');
    expect(passes(order.shape, [30, 30])).toBe(true);
    expect(passes(order.shape, [10, 10])).toBe(false);
    expect(order.approx).toBe(false);
    // Dois brancos que se encostam viram uma face só: a aresta entre eles some.
    const touching = maskSilhouette([shapeOf(square(0, 0, 50), WHITE), shapeOf(square(50, 0, 50), { color: '#fefefe' })], 'luminance');
    expect(passes(touching.shape, [50, 25])).toBe(true);
    expect(touching.shape.edges).toHaveLength(4);
    expect(touching.approx).toBe(true);
    // No modo alpha a cor não conta: o preto opaco passa.
    const alpha = maskSilhouette([shapeOf(square(0, 0, 100), BLACK)], 'alpha');
    expect(passes(alpha.shape, [50, 50])).toBe(true);
    expect(alpha.approx).toBe(false);
    // Cinza abaixo do limiar sai e acima fica, os dois aproximados (as faces cinza não eram 0 nem 1).
    const grays = maskSilhouette([shapeOf(square(0, 0, 50), { color: '#404040' }), shapeOf(square(50, 0, 50), { color: '#c0c0c0' })], 'luminance');
    expect(passes(grays.shape, [25, 25])).toBe(false);
    expect(passes(grays.shape, [75, 25])).toBe(true);
    expect(grays.approx).toBe(true);
    // Gradiente: pela cor média, aproximado.
    const gradient = maskSilhouette([shapeOf(square(0, 0, 100), ramp('#ffffff', '#ffffff'))], 'luminance');
    expect(passes(gradient.shape, [50, 50])).toBe(true);
    expect(gradient.approx).toBe(true);
    // Branco a 25% de alfa fica abaixo do limiar; o fundo sem nada (valor 0 exato) não aproxima nada por si só.
    const faint = maskSilhouette([shapeOf(square(0, 0, 100), { color: '#ffffff40' })], 'luminance');
    expect(passes(faint.shape, [50, 50])).toBe(false);
    expect(faint.shape.edges).toEqual([]);
    expect(faint.approx).toBe(true);

    // O traço do conteúdo entra como preenchimento (o traço também conta na máscara do SVG); o Hairline não tem área e não conta.
    const stroke: Stroke = { color: '#ffffff', thickness: 10, cap: 'none', join: 'miter', miterLimit: 4 };
    const stroked = maskSilhouette([shapeOf(square(20, 20, 60), null, stroke)], 'luminance');
    expect(stroked.shape.edges.every((e) => e.stroke === null)).toBe(true);
    expect(passes(stroked.shape, [20, 50])).toBe(true);
    expect(passes(stroked.shape, [50, 50])).toBe(false);
    const bounds = shapeBounds(stroked.shape)!;
    expect([bounds.minX, bounds.minY, bounds.maxX, bounds.maxY]).toEqual([15, 15, 85, 85]);
    expect(stroked.approx).toBe(false);
    const hairline = maskSilhouette([shapeOf(square(20, 20, 60), null, { ...stroke, thickness: HAIRLINE_THICKNESS })], 'luminance');
    expect(hairline.shape.edges).toEqual([]);
    // Sem forma, ou só formas vazias: silhueta vazia.
    expect(maskSilhouette([], 'luminance')).toEqual({ shape: { edges: [] }, approx: false });
    expect(maskSilhouette([{ edges: [] }], 'alpha').shape.edges).toEqual([]);
    // A silhueta passa nas regras do documento (nenhum preenchimento aberto).
    const doc = setFrameContent(createDocument(), 0, 0, { shape: hole.shape, elements: [] });
    expect(checkDocument(doc, 10, DOCUMENT_RULES)).toEqual([]);
  });

  it('maskSilhouette: tinta de alfa 0 por cima não cobre a de baixo (nenhum buraco), nos dois tipos, e não aproxima nada', () => {
    const clear: Fill = { color: '#00000000' };
    for (const type of ['luminance', 'alpha'] as const) {
      // O branco inteiro com um quadrado transparente em cima (fill-opacity 0, a área de clique): o branco fica inteiro, só o contorno de fora.
      const over = maskSilhouette([shapeOf(square(0, 0, 100), WHITE), shapeOf(square(20, 20, 40), clear)], type);
      expect(passes(over.shape, [40, 40]), type).toBe(true);
      expect(over.shape.edges, type).toHaveLength(4);
      expect(over.approx, type).toBe(false);
      // A mesma coisa com o transparente por baixo, e com o traço transparente de um elemento que também tem preenchimento.
      const under = maskSilhouette([shapeOf(square(20, 20, 40), clear), shapeOf(square(0, 0, 100), WHITE)], type);
      expect(under.shape.edges, type).toHaveLength(4);
      const stroke: Stroke = { color: '#00000000', thickness: 10, cap: 'none', join: 'miter', miterLimit: 4 };
      const stroked = maskSilhouette([shapeOf(square(0, 0, 100), WHITE), shapeOf(square(20, 20, 40), clear, stroke)], type);
      expect(stroked.shape.edges, type).toHaveLength(4);
    }
    // Só tinta de alfa 0: silhueta vazia; o alfa parcial por cima continua valendo (a de cima vence, aproximado).
    expect(maskSilhouette([shapeOf(square(0, 0, 100), clear)], 'luminance')).toEqual({ shape: { edges: [] }, approx: false });
    const faint = maskSilhouette([shapeOf(square(0, 0, 100), WHITE), shapeOf(square(20, 20, 40), { color: '#ffffff40' })], 'luminance');
    expect(passes(faint.shape, [40, 40])).toBe(false);
    expect(faint.approx).toBe(true);
  });
});
