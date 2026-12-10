import { describe, expect, it } from 'vitest';
import { checkDocument, DOCUMENT_RULES } from '../checkDocument';
import { IDENTITY } from '../affine';
import { createDocument, setFrameContent } from '../document';
import type { Box, Point } from '../geometry';
import { windingNumber } from '../planar';
import { emptyShape, fillAt, HAIRLINE_THICKNESS, shapeBounds, type Shape, type Stroke } from '../shape';
import { boxInside, clipRegionOf, clipShape, cutShape, EMPTY_REGION, intersectRegions, regionOfSubpaths, regionsToCut, unionRegions, type ClipRegion } from './svgClip';
import { drawableShape, parsePathData, pathSubpaths } from './svgGeometry';

const subpaths = (d: string) => pathSubpaths(parsePathData(d).commands, IDENTITY);
const region = (d: string, rule: 'nonzero' | 'evenodd' = 'nonzero'): ClipRegion => regionOfSubpaths(subpaths(d), rule);
const square = (x: number, y: number, size: number): string => `M${x} ${y} L${x + size} ${y} L${x + size} ${y + size} L${x} ${y + size} Z`;
const circle = (cx: number, cy: number, r: number): string => `M${cx + r} ${cy} A${r} ${r} 0 0 1 ${cx} ${cy + r} A${r} ${r} 0 0 1 ${cx - r} ${cy} A${r} ${r} 0 0 1 ${cx} ${cy - r} A${r} ${r} 0 0 1 ${cx + r} ${cy} Z`;
const inside = (r: ClipRegion, p: Point): boolean => windingNumber(r.contour, p) !== 0;
const box = (minX: number, minY: number, maxX: number, maxY: number): Box => ({ minX, minY, maxX, maxY });
const RED = { color: '#ff0000' };
const shapeOf = (d: string, fill: typeof RED | null, stroke: Stroke | null = null): Shape => drawableShape(subpaths(d), fill, 'nonzero', stroke);
const BLUE_STROKE: Stroke = { color: '#0000ff', thickness: 10, cap: 'none', join: 'miter', miterLimit: 4 };
const onGrid = (shape: Shape, step = 20): boolean => shape.edges.every((e) => [e.seg.a, e.seg.b].every((p) => p.every((v) => Math.abs(v * step - Math.round(v * step)) < 1e-6)));

describe('regiões de recorte', () => {
  it('regiões: regionOfSubpaths nonzero e evenodd, união, interseção e boxInside', () => {
    // Dois quadrados no mesmo sentido, o menor dentro do maior: nonzero é o maior inteiro; evenodd tem o buraco.
    const nested = `${square(0, 0, 100)} ${square(30, 30, 40)}`;
    const solid = region(nested, 'nonzero');
    const holed = region(nested, 'evenodd');
    expect(inside(solid, [50, 50])).toBe(true);
    expect(inside(holed, [50, 50])).toBe(false);
    expect(inside(holed, [10, 10])).toBe(true);
    expect(solid.segments).toBe(4);
    expect(holed.segments).toBe(8);
    expect(holed.box).toEqual(box(0, 0, 100, 100));
    // O corte `boxInside` vê o buraco: a caixa dentro dele não está dentro da região; a dentro do anel está; a que cruza a borda do buraco não está.
    expect(boxInside(box(40, 40, 60, 60), holed)).toBe(false);
    expect(boxInside(box(40, 40, 60, 60), solid)).toBe(true);
    expect(boxInside(box(5, 5, 20, 20), holed)).toBe(true);
    expect(boxInside(box(20, 20, 50, 50), holed)).toBe(false);
    // Caixa que passa da borda de fora, caixa que encosta nela e região vazia.
    expect(boxInside(box(-5, 10, 50, 50), solid)).toBe(false);
    expect(boxInside(box(0, 10, 50, 50), solid)).toBe(false);
    expect(boxInside(box(1, 1, 99, 99), solid)).toBe(true);
    expect(boxInside(box(1, 1, 2, 2), EMPTY_REGION)).toBe(false);
    // Subcaminho aberto fecha com a reta de volta para o preenchimento.
    expect(inside(region('M0 0 L100 0 L100 100'), [80, 20])).toBe(true);
    expect(inside(region('M0 0 L100 0 L100 100'), [20, 80])).toBe(false);
    // Sem nenhum subcaminho: vazia.
    expect(regionOfSubpaths([], 'nonzero')).toEqual(EMPTY_REGION);
    expect(clipRegionOf(emptyShape())).toEqual(EMPTY_REGION);

    // União de dois quadrados que se sobrepõem (e um terceiro vazio, que não conta): passa o que passa por algum.
    const a = region(square(0, 0, 60));
    const b = region(square(40, 40, 60));
    const union = unionRegions([a, EMPTY_REGION, b]);
    expect(inside(union, [10, 10])).toBe(true);
    expect(inside(union, [90, 90])).toBe(true);
    expect(inside(union, [50, 50])).toBe(true);
    expect(inside(union, [90, 10])).toBe(false);
    expect(union.box).toEqual(box(0, 0, 100, 100));
    // A borda de um quadrado dentro do outro some: só o contorno de fora (8 segmentos: dois quadrados que se cruzam em 2 pontos).
    expect(union.segments).toBe(8);
    expect(unionRegions([])).toBe(EMPTY_REGION);
    expect(unionRegions([a])).toBe(a);
    // Dois quadrados que só se encostam viram um retângulo de 4 lados (o trecho comum some e as retas alinhadas se juntam).
    const touching = unionRegions([region(square(0, 0, 50)), region(square(50, 0, 50))]);
    expect(inside(touching, [50, 25])).toBe(true);
    expect(touching.segments).toBe(4);
    // Interseção: só o que passa pelas duas.
    const both = intersectRegions(a, b);
    expect(inside(both, [50, 50])).toBe(true);
    expect(inside(both, [10, 10])).toBe(false);
    expect(inside(both, [90, 90])).toBe(false);
    expect(both.box).toEqual(box(40, 40, 60, 60));
    // Sem cruzamento, ou com uma vazia: vazia.
    expect(intersectRegions(a, region(square(200, 200, 10)))).toEqual(EMPTY_REGION);
    expect(intersectRegions(a, EMPTY_REGION)).toBe(EMPTY_REGION);
    expect(intersectRegions(EMPTY_REGION, a)).toBe(EMPTY_REGION);
    // Quadrado dentro do círculo: a interseção é o quadrado.
    expect(intersectRegions(region(circle(50, 50, 80)), a).segments).toBe(4);
    // Não muta o recebido.
    expect(a.segments).toBe(4);
  });
});

describe('clipShape', () => {
  it('clipShape corta o preenchimento pela borda na grade de twips; forma inteira dentro volta a mesma', () => {
    const disc = region(circle(50, 50, 30));
    const rect = shapeOf(square(0, 0, 100), RED);
    const cut = clipShape(rect, [disc]);
    // Sobra o círculo: o centro é vermelho, o canto não tem nada; a caixa é a do círculo.
    expect(fillAt(cut, [50, 50])?.color).toBe('#ff0000');
    expect(fillAt(cut, [5, 5])).toBeNull();
    expect(fillAt(cut, [50, 90])).toBeNull();
    const bounds = shapeBounds(cut)!;
    expect([bounds.minX, bounds.minY, bounds.maxX, bounds.maxY].map(Math.round)).toEqual([20, 20, 80, 80]);
    expect(onGrid(cut)).toBe(true);
    // O recebido não muda.
    expect(rect.edges).toHaveLength(4);
    // Retângulo cortado de lado: os cruzamentos da borda vão para a grade de twips.
    const slanted = clipShape(shapeOf(square(0, 0, 100), RED), [region('M13.37 -10 L77.77 -10 L120.31 61.13 L-4.19 61.13 Z')]);
    expect(onGrid(slanted)).toBe(true);
    expect(fillAt(slanted, [50, 30])?.color).toBe('#ff0000');
    expect(fillAt(slanted, [50, 80])).toBeNull();
    // A forma inteira dentro: o mesmo objeto, sem refazer nada.
    const small = shapeOf(square(40, 40, 20), RED);
    expect(clipShape(small, [disc])).toBe(small);
    expect(clipShape(small, [])).toBe(small);
    // Dentro de uma e cruzando outra: só a segunda corta.
    expect(clipShape(small, [disc, region(square(0, 0, 50))]).edges.length).toBeGreaterThan(0);
    expect(fillAt(clipShape(small, [disc, region(square(0, 0, 50))]), [55, 55])).toBeNull();
    expect(fillAt(clipShape(small, [disc, region(square(0, 0, 50))]), [45, 45])?.color).toBe('#ff0000');
    // Várias regiões: a interseção delas.
    const two = clipShape(rect, [disc, region(square(0, 0, 50))]);
    expect(fillAt(two, [40, 40])?.color).toBe('#ff0000');
    expect(fillAt(two, [60, 60])).toBeNull();
    // Forma fora da região, região vazia, forma vazia.
    expect(clipShape(shapeOf(square(200, 200, 10), RED), [disc]).edges).toEqual([]);
    expect(clipShape(rect, [EMPTY_REGION]).edges).toEqual([]);
    expect(clipShape(rect, [disc, EMPTY_REGION]).edges).toEqual([]);
    const none = emptyShape();
    expect(clipShape(none, [disc])).toBe(none);
    // O resultado passa nas regras do documento (inclusive nenhum preenchimento aberto).
    const doc = setFrameContent(createDocument(), 0, 0, { shape: cut, elements: [] });
    expect(checkDocument(doc, 10, DOCUMENT_RULES)).toEqual([]);
  });

  it('clipShape: traço cortado vira preenchimento (Convert Lines to Fills) e é cortado; Hairline é cortado na linha', () => {
    const half = region(square(0, 0, 100));
    // Um traço de 10 px sobre o lado direito do quadrado 0..100, cortado pelo x = 100: o traço vira preenchimento, e o que passa de x = 100 sai.
    const outline = shapeOf('M100 -50 L100 150', null, BLUE_STROKE);
    const wide = clipShape(outline, [half]);
    expect(wide.edges.every((e) => e.stroke === null)).toBe(true);
    expect(wide.edges.length).toBeGreaterThan(0);
    const bounds = shapeBounds(wide)!;
    expect(bounds.maxX).toBeCloseTo(100, 1);
    expect(bounds.minX).toBeCloseTo(95, 1);
    expect(bounds.minY).toBeCloseTo(0, 1);
    expect(bounds.maxY).toBeCloseTo(100, 1);
    expect(fillAt(wide, [97, 50])?.color).toBe('#0000ff');
    expect(fillAt(wide, [103, 50])).toBeNull();
    // O preenchimento do traço fica na grade de meio twip (a do Convert Lines to Fills).
    expect(onGrid(wide, 40)).toBe(true);
    // Preenchimento com traço: os dois cortados, o traço sobre o fundo vira fundo azul.
    const both = clipShape(shapeOf(square(50, 50, 100), RED, BLUE_STROKE), [half]);
    expect(fillAt(both, [70, 70])?.color).toBe('#ff0000');
    expect(fillAt(both, [52, 70])?.color).toBe('#0000ff');
    expect(fillAt(both, [120, 70])).toBeNull();
    expect(both.edges.every((e) => e.stroke === null)).toBe(true);
    // O traço que não toca a borda e cabe inteiro: a forma volta a mesma (o traço continua traço).
    const inner = shapeOf(square(30, 30, 40), null, BLUE_STROKE);
    expect(clipShape(inner, [half])).toBe(inner);
    // Hairline: cortado na linha, o pedaço de dentro continua um traço (nada vira preenchimento).
    const hair: Stroke = { color: '#00ff00', thickness: HAIRLINE_THICKNESS, cap: 'none', join: 'miter', miterLimit: 4 };
    const cutHair = clipShape(shapeOf('M-50 50 L150 50', null, hair), [half]);
    expect(cutHair.edges).toHaveLength(1);
    expect(cutHair.edges[0]!.stroke).toEqual(hair);
    expect(cutHair.edges[0]!.seg.a[0]).toBe(0);
    expect(cutHair.edges[0]!.seg.b[0]).toBe(100);
    // Hairline do outro lado da borda: nada.
    expect(clipShape(shapeOf('M-50 150 L150 150', null, hair), [half]).edges).toEqual([]);
    // O resultado passa nas regras do documento.
    const doc = setFrameContent(createDocument(), 0, 0, { shape: both, elements: [] });
    expect(checkDocument(doc, 10, DOCUMENT_RULES)).toEqual([]);
  });

  it('regionsToCut: só as regiões que a caixa da forma não dispensa; cutShape com elas dá o mesmo que clipShape', () => {
    const disc = region(circle(50, 50, 30));
    const corner = region(square(0, 0, 50));
    const small = shapeOf(square(40, 40, 20), RED);
    const rect = shapeOf(square(0, 0, 100), RED);
    // Dentro do círculo e cruzando o canto: só o canto corta (quem cobra o custo do corte conta os segmentos dele).
    expect(regionsToCut(small, [disc, corner])).toEqual([corner]);
    expect(regionsToCut(small, [disc])).toEqual([]);
    expect(regionsToCut(small, [])).toEqual([]);
    expect(regionsToCut(rect, [disc, corner])).toEqual([disc, corner]);
    // O traço grosso conta no alcance: o quadrado cabe no círculo, mas o traço de 10 px não.
    const stroked = shapeOf(square(35, 35, 30), null, BLUE_STROKE);
    expect(regionsToCut(shapeOf(square(35, 35, 30), RED), [disc])).toEqual([]);
    expect(regionsToCut(stroked, [region(square(32, 32, 36))])).toHaveLength(1);
    // Forma vazia: nada a cortar. Região vazia: ela sempre entra (tira a forma toda).
    expect(regionsToCut(emptyShape(), [disc])).toEqual([]);
    expect(regionsToCut(small, [EMPTY_REGION])).toEqual([EMPTY_REGION]);
    // cutShape com as pendentes é o clipShape: o mesmo desenho (e a mesma forma quando nada corta, e vazia com região vazia).
    for (const regions of [[disc, corner], [disc], [corner], [EMPTY_REGION]]) {
      for (const shape of [small, rect, stroked]) {
        expect(cutShape(shape, regionsToCut(shape, regions))).toEqual(clipShape(shape, regions));
      }
    }
    expect(cutShape(small, [])).toBe(small);
    expect(cutShape(rect, [EMPTY_REGION]).edges).toEqual([]);
  });
});
