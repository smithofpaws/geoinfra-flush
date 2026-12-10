// DOMRectangleObject e DOMOvalObject do XFL → FlaPrimitive (medidas, padrões do Animate, limites, estilos), com XML montado à mão.
import { describe, expect, it } from 'vitest';
import type { FlaPrimitive } from '../fla/elements';
import { parseXml, type XmlElement } from '../xml';
import type { XflItems } from './library';
import type { XflExtraKind } from './elements';
import { xflPrimitive, XFL_PRIMITIVE_LIMIT_PX } from './primitives';
import { xflFill, xflStroke } from './styles';

const root = (xml: string): XmlElement => {
  const r = parseXml(xml);
  if (!r.ok) throw new Error(r.error.message);
  return r.root;
};
const tally = () => {
  const counts: Partial<Record<XflExtraKind, number>> = {};
  return { counts, count: (k: XflExtraKind, n = 1) => void (counts[k] = (counts[k] ?? 0) + n) };
};
const read = (xml: string, items?: XflItems): { p: FlaPrimitive; counts: Partial<Record<XflExtraKind, number>> } => {
  const { counts, count } = tally();
  return { p: xflPrimitive(root(xml), count, items), counts };
};
const rect = (attrs: string, inner = '') => read(`<DOMRectangleObject ${attrs}>${inner}</DOMRectangleObject>`);
const oval = (attrs: string, inner = '') => read(`<DOMOvalObject ${attrs}>${inner}</DOMOvalObject>`);
const RED = '<fill><SolidColor color="#FF0000"/></fill>';

describe('xflPrimitive: padrões do Animate (ausente e não número), largura negativa = 0, trunc ao twip nas bordas, ângulos módulo 360, innerRadius, closePath, lockFlag, locked, matriz e ponto', () => {
  it('retângulo sem atributos: caixa vazia, raios 0, cadeado desligado, sem estilos', () => {
    const { p } = read('<DOMRectangleObject/>');
    expect(p).toMatchObject({
      kind: 'rectanglePrimitive',
      drawing: 'measures',
      locked: false,
      point: null,
      matrix: [1, 0, 0, 1, 0, 0],
      measures: { kind: 'rectangle', box: { left: 0, top: 0, right: 0, bottom: 0 }, radii: { topLeft: 0, topRight: 0, bottomLeft: 0, bottomRight: 0 }, lockFlag: false },
    });
    expect(p.data).toEqual({ edgeCount: 0, fills: [], strokes: [], edges: [], cubicRuns: [] });
  });

  it('as bordas vão ao twip cortando (50,013 → 1000; 49,99 → 999; direita 250,383 → 5007; baixo 170,03 → 3400) e o raio 10,33 vale 206', () => {
    const { p } = rect('objectWidth="200.37" objectHeight="120.04" x="50.013" y="49.99" topLeftRadius="10.33"');
    expect(p.measures).toMatchObject({ kind: 'rectangle', box: { left: 1000, top: 999, right: 5007, bottom: 3400 }, radii: { topLeft: 206 } });
    // 200,35 não é 4006,999… por ruído binário: vale 4007
    expect(rect('objectWidth="200.35" objectHeight="1"').p.measures).toMatchObject({ box: { right: 4007 } });
  });

  it('largura e altura negativas viram 0; texto que não é número vale o padrão; lockFlag, locked e raios por canto', () => {
    const { p } = rect('objectWidth="-5" objectHeight="abc" x="xyz" y="" lockFlag="true" locked="true" topRightRadius="5" bottomLeftRadius="-3" bottomRightRadius="1.5"');
    expect(p.measures).toMatchObject({ box: { left: 0, top: 0, right: 0, bottom: 0 }, lockFlag: true, radii: { topLeft: 0, topRight: 100, bottomLeft: -60, bottomRight: 30 } });
    expect(p.locked).toBe(true);
    expect(rect('lockFlag="maybe"').p.measures).toMatchObject({ lockFlag: false });
  });

  it('oval: padrões (endAngle 360 → 0, inner 0, closePath ligado), ângulos módulo 360 (400 → 40, −30 → 330, −0 → 0), innerRadius −20 → 0, closePath só desliga com false', () => {
    expect(oval('objectWidth="100" objectHeight="50"').p.measures).toEqual({ kind: 'oval', box: { left: 0, top: 0, right: 2000, bottom: 1000 }, startAngle: 0, endAngle: 0, innerRadius: 0, closePath: true });
    expect(oval('startAngle="400" endAngle="-30"').p.measures).toMatchObject({ startAngle: 40, endAngle: 330 });
    const zero = oval('startAngle="-0" endAngle="360"').p.measures;
    expect(Object.is((zero as { startAngle: number }).startAngle, 0)).toBe(true);
    expect(oval('innerRadius="-20"').p.measures).toMatchObject({ innerRadius: 0 });
    expect(oval('innerRadius="150"').p.measures).toMatchObject({ innerRadius: 150 });
    expect(oval('innerRadius="999999"').p.measures).toMatchObject({ innerRadius: 10_000 });
    expect(oval('closePath="maybe"').p.measures).toMatchObject({ closePath: true });
    expect(oval('closePath=" FALSE "').p.measures).toMatchObject({ closePath: false });
    expect(oval('closePath="false"').p.measures).toMatchObject({ closePath: false });
  });

  it('matriz e ponto de transformação: xflMatrix e pointOf', () => {
    const { p } = read('<DOMOvalObject objectWidth="10" objectHeight="10"><matrix><Matrix a="0" b="1" c="-1" d="0" tx="10" ty="20"/></matrix><transformationPoint><Point x="2" y="3"/></transformationPoint></DOMOvalObject>');
    expect(p.matrix).toEqual([0, 1, -1, 0, 200, 400]);
    // ponto (2, 3) px no conteúdo levado pela matriz, em twips: (−60 + 200, 40 + 400)
    expect(p.point).toEqual([140, 440]);
  });

  it('NaN, Infinity e 1e300 ficam limitados, sem exceção', () => {
    const { p } = rect('objectWidth="1e300" objectHeight="Infinity" x="-1e300" y="NaN" topLeftRadius="1e300"');
    const m = p.measures as { box: { left: number; top: number; right: number; bottom: number }; radii: { topLeft: number } };
    expect(m.box.left).toBe(-XFL_PRIMITIVE_LIMIT_PX * 20);
    expect(m.box.top).toBe(0);
    expect(m.box.right).toBe(Math.trunc((-XFL_PRIMITIVE_LIMIT_PX + XFL_PRIMITIVE_LIMIT_PX) * 20));
    expect(m.box.bottom).toBe(0);
    expect(m.radii.topLeft).toBe(XFL_PRIMITIVE_LIMIT_PX * 20);
  });
});

describe('xflPrimitive: estilos', () => {
  it('SolidColor e SolidStroke', () => {
    const { p, counts } = rect('objectWidth="10" objectHeight="10"', `${RED}<stroke><SolidStroke weight="2"><fill><SolidColor color="#00FF00"/></fill></SolidStroke></stroke>`);
    expect(p.data.fills).toEqual([{ color: '#ff0000', gradient: null }]);
    expect(p.data.strokes).toHaveLength(1);
    expect(p.data.strokes[0]).toMatchObject({ color: '#00ff00', thickness: 40 });
    expect(counts).toEqual({});
  });

  it('LinearGradient com matriz, DashedStroke e stroke sem fill', () => {
    const grad = '<fill><LinearGradient><matrix><Matrix a="0.1" d="0.1"/></matrix><GradientEntry color="#FF0000" ratio="0"/><GradientEntry color="#0000FF" ratio="1"/></LinearGradient></fill>';
    const { p } = rect('objectWidth="10" objectHeight="10"', `${grad}<stroke><DashedStroke dash1="4" dash2="2" weight="1"><fill><SolidColor/></fill></DashedStroke></stroke>`);
    expect(p.data.fills[0]!.gradient).toMatchObject({ kind: 'linear' });
    expect(p.data.strokes[0]!.style.pattern).toEqual({ kind: 'dashed', dash: 80, gap: 40 });
  });

  it('sem <fill> e sem <stroke>: listas vazias', () => {
    const { p } = oval('objectWidth="10" objectHeight="10"');
    expect([p.data.fills, p.data.strokes]).toEqual([[], []]);
  });

  it('BitmapFill sem Library conta bitmapFill e fica sem preenchimento; com Library lê o item', () => {
    const bitmap = '<fill><BitmapFill bitmapPath="a.png"/></fill>';
    const without = rect('objectWidth="10" objectHeight="10"', bitmap);
    expect(without.p.data.fills).toEqual([]);
    expect(without.counts).toEqual({ bitmapFill: 1 });
    const items: XflItems = { itemOf: () => 0, bitmapOf: (n) => (n === 'a.png' ? 7 : 0) };
    const withItems = read(`<DOMRectangleObject objectWidth="10" objectHeight="10">${bitmap}</DOMRectangleObject>`, items);
    expect(withItems.p.data.fills[0]!.bitmap).toMatchObject({ media: 7 });
    expect(withItems.counts).toEqual({});
  });

  it('elemento de fill desconhecido e perfil de largura variável contam laterFeature e variableWidth', () => {
    const { counts } = rect('objectWidth="10" objectHeight="10"', '<fill><Odd/></fill><stroke><SolidStroke weight="1"><fill><SolidColor/></fill><widthProfile/></SolidStroke></stroke>');
    expect(counts).toEqual({ laterFeature: 1, variableWidth: 1 });
  });

  it('xflFill e xflStroke de nada = null', () => {
    expect(xflFill(undefined)).toEqual({ fill: null, bitmap: 0, unknown: 0 });
    expect(xflStroke(undefined)).toEqual({ stroke: null, variableWidth: 0, unknown: 0 });
    expect(xflStroke(root('<stroke/>')).stroke).toBeNull();
  });
});
