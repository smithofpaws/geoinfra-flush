// As regras do mergePieces que as propriedades da fusão (fusionProps.test.ts) pedem e que um caso pequeno prova sozinho.
import { describe, expect, it } from 'vitest';
import { unbalancedFillVertices } from './checkDocument';
import { SNAP, curveSeg, lineSeg, segmentLength } from './geometry';
import { cutParam, lineShape, mergeShapes, ovalShape, rectangleShape, roundedRectangleShape, shapeFaces, type Shape, type Stroke } from './shape';

const RED = { color: '#ff0000' };
const BLACK: Stroke = { color: '#000000', thickness: 1 };

describe('cutParam: o parâmetro do corte de uma curva', () => {
  const arc = curveSeg([0, 0], [10, 20], [20, 0]);

  it('cutParam: o corte no meio da curva vai para o parâmetro do ponto da grade, e o que já está numa ponta fica onde está', () => {
    // O ponto da grade (10, 10), o pico da curva: o parâmetro 0,5, mesmo que o cruzamento exato tenha dado outro.
    expect(cutParam(arc, [10, 10], 0.47, SNAP)).toBeCloseTo(0.5, 6);
    // Ponto longe da curva (mais que SNAP): vale o parâmetro do cruzamento.
    expect(cutParam(arc, [10, 12], 0.47, SNAP)).toBe(0.47);
    // Corte na ponta (arestas coincidentes): não procura o ponto mais perto, mesmo que ele caia no meio da curva (aqui o ponto do pico).
    expect(cutParam(arc, [10, 10], 0, SNAP)).toBe(0);
    expect(cutParam(arc, [10, 10], 1, SNAP)).toBe(1);
    expect(cutParam(arc, [10, 10], 1 - 1e-12, SNAP)).toBe(1 - 1e-12);
    // Na reta o parâmetro só ordena os cortes.
    expect(cutParam(lineSeg([0, 0], [20, 0]), [10, 0], 0.4, SNAP)).toBe(0.4);
  });
});

describe('mergeShapes: o que a fusão sobre o próprio desenho conserva', () => {
  const rect = { left: 10, top: 10, right: 90, bottom: 60 };
  const count = (shape: Shape, stroked: boolean): number => shape.edges.filter((e) => (e.stroke !== null) === stroked).length;

  it('traço e preenchimento sobre a mesma curva (arestas coincidentes): cada aresta fica uma vez, com o traço, e o preenchimento fecha', () => {
    const filled = roundedRectangleShape(rect, 12, RED, null);
    const merged = mergeShapes(filled, roundedRectangleShape(rect, 12, null, BLACK));
    expect(merged.edges).toHaveLength(filled.edges.length);
    expect(count(merged, true)).toBe(filled.edges.length);
    expect(unbalancedFillVertices(merged)).toEqual([]);
    // De novo sobre o resultado: o mesmo.
    expect(mergeShapes(merged, roundedRectangleShape(rect, 12, null, BLACK)).edges).toHaveLength(merged.edges.length);
  });

  it('o caminho que vai e volta pela mesma reta é uma aresta só: o traço fica uma vez e o preenchimento de baixo continua fechado', () => {
    const base = rectangleShape(rect, RED, null);
    // Dois traços no mesmo lugar, em sentidos opostos (o caminho fechado de dois pontos).
    const there = lineShape([10, 10], [10, 60], BLACK);
    const back = lineShape([10, 60], [10, 10], BLACK);
    const out = mergeShapes(base, { edges: [...there.edges, ...back.edges] });
    expect(count(out, true)).toBe(1);
    expect(unbalancedFillVertices(out)).toEqual([]);
    // Só um deles com traço: fica o do traço.
    const bare = { edges: [{ ...back.edges[0]!, stroke: null }] };
    expect(count(mergeShapes(base, { edges: [...bare.edges, ...there.edges] }), true)).toBe(1);
  });

  it('o preenchimento novo sobre o resultado da fusão dele mesmo: o lado de cada aresta vem do pedaço de baixo, que a grade deslocou', () => {
    // Um oval de traço sobre um triângulo que o corta: a segunda fusão amostrava de novo o lado a 0,004 px da curva de origem e, num pedaço já deslocado, o tirava do lado errado.
    const triangle: Shape = {
      edges: [
        { seg: lineSeg([0, 5], [5, 0]), left: RED, right: null, stroke: null },
        { seg: lineSeg([5, 0], [0, 0]), left: RED, right: null, stroke: null },
        { seg: lineSeg([0, 0], [0, 5]), left: RED, right: null, stroke: null },
      ],
    };
    const lens = ovalShape({ left: 0, top: 0, right: 5, bottom: 1 }, RED, BLACK);
    const once = mergeShapes(triangle, lens);
    const twice = mergeShapes(once, lens);
    expect(twice.edges).toHaveLength(once.edges.length);
    const sides = (shape: Shape): string[] => shape.edges.map((e) => `${e.left?.color ?? '-'}|${e.right?.color ?? '-'}`).sort();
    expect(sides(twice)).toEqual(sides(once));
    expect(unbalancedFillVertices(twice)).toEqual([]);
  });
});

describe('mergeShapes: o preenchimento de cada lado vem do próprio pedaço, não de pontos ao lado dele', () => {
  // O arco esquerdo do oval é tangente a x = 0 na ponta (0, 32,5) e corre a menos de 0,004 px do lado reto do retângulo arredondado numa faixa de ~7 px: uma amostra tirada
  // 0,004 px para o lado de fora da curva cai do outro lado do lado reto e dava "vermelho de um lado só" onde o oval está dentro do retângulo (o K1; o original deixa o contorno limpo).
  const oval = { left: 0, top: 0, right: 5, bottom: 65 };
  const rounded = { left: 0, top: 0, right: 10, bottom: 40 };

  it('oval tangente ao lado reto de um retângulo arredondado: o vermelho fecha e é uma região só, nas duas ordens', () => {
    const a = mergeShapes(ovalShape(oval, RED, null), roundedRectangleShape(rounded, 6, RED, null));
    const b = mergeShapes(roundedRectangleShape(rounded, 6, RED, null), ovalShape(oval, RED, null));
    for (const merged of [a, b]) {
      expect(unbalancedFillVertices(merged)).toEqual([]);
      const faces = shapeFaces(merged);
      expect(faces).toHaveLength(1);
      // Como o original: 475,34 px².
      expect(faces[0]!.area).toBeCloseTo(475.34, 0);
      // Nenhuma aresta de borda sobrou dentro do desenho: todo lado com vermelho tem do outro lado o vazio.
      expect(merged.edges.every((e) => (e.left === null) !== (e.right === null))).toBe(true);
    }
  });

  it('o oval de traço sobre o retângulo arredondado que o cobre: o traço dentro do retângulo some, e o de fora fica', () => {
    const merged = mergeShapes(ovalShape(oval, RED, BLACK), roundedRectangleShape(rounded, 6, RED, null));
    expect(unbalancedFillVertices(merged)).toEqual([]);
    expect(shapeFaces(merged)).toHaveLength(1);
    // O traço de fora (a parte do oval de baixo do retângulo e a de cima) sobra; o de dentro não.
    const length = merged.edges.reduce((sum, e) => sum + (e.stroke ? segmentLength(e.seg) : 0), 0);
    expect(length).toBeGreaterThan(40);
    expect(length).toBeLessThan(ovalShape(oval, RED, BLACK).edges.reduce((sum, e) => sum + segmentLength(e.seg), 0));
  });
});

describe('mergeShapes: dois pedaços da forma nova no mesmo lugar somam os lados', () => {
  it('o laço preenchido que vai e volta pela mesma reta (uma ponta de área zero): o pedaço que fica tem o vermelho dos dois lados e o laço fecha', () => {
    // Um retângulo com uma ponta que sai do canto (0, 0) até (-5, 0) e volta pela mesma reta, cada pedaço com o preenchimento à direita dele: a reta tem o vermelho dos dois lados.
    // Os dois pedaços são um só na fusão; ficar só com o primeiro tirava o lado do outro e o preenchimento não fechava em (0, 0) e (-5, 0).
    const box = rectangleShape({ left: 0, top: 0, right: 10, bottom: 10 }, RED, BLACK);
    const spike: Shape = {
      edges: [
        ...box.edges,
        { seg: lineSeg([0, 0], [-5, 0]), left: null, right: RED, stroke: BLACK },
        { seg: lineSeg([-5, 0], [0, 0]), left: null, right: RED, stroke: BLACK },
      ],
    };
    expect(unbalancedFillVertices(spike)).toEqual([]);
    const merged = mergeShapes({ edges: [] }, spike);
    expect(unbalancedFillVertices(merged)).toEqual([]);
    const wire = merged.edges.filter((e) => e.seg.a[0] <= 0 && e.seg.b[0] <= 0 && e.seg.a[1] === 0 && e.seg.b[1] === 0 && e.seg.a[0] !== e.seg.b[0]);
    expect(wire).toHaveLength(1);
    expect(wire[0]!.left?.color).toBe('#ff0000');
    expect(wire[0]!.right?.color).toBe('#ff0000');
    // O mesmo sobre o resultado dele mesmo.
    expect(unbalancedFillVertices(mergeShapes(merged, spike))).toEqual([]);
  });
});
