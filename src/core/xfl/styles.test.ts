import { describe, expect, it } from 'vitest';
import { parseXml, type XmlElement } from '../xml';
import { kid } from './dom';
import { xflFills, xflMatrix, xflStrokes } from './styles';

const root = (xml: string): XmlElement => {
  const r = parseXml(xml);
  if (!r.ok) throw new Error(r.error.message);
  return r.root;
};
const fills = (inner: string) => xflFills(root(`<fills>${inner}</fills>`));
const strokes = (inner: string) => xflStrokes(root(`<strokes>${inner}</strokes>`));
const stroke = (attrs: string, tag = 'SolidStroke', inside = '<fill><SolidColor/></fill>') => strokes(`<StrokeStyle index="1"><${tag} ${attrs}>${inside}</${tag}></StrokeStyle>`).byIndex.get(1)!;

describe('xflMatrix', () => {
  it('a..d na grade de 1/65536, translação em twips inteiros, ausente = identidade', () => {
    expect(xflMatrix(undefined)).toEqual([1, 0, 0, 1, 0, 0]);
    expect(xflMatrix(root('<Matrix a="0.1" d="1.41421508789" tx="35.5" ty="-0.05"/>'))).toEqual([Math.round(0.1 * 65536) / 65536, 0, 0, Math.round(1.41421508789 * 65536) / 65536, 710, -1]);
    const wrapped = root('<matrix><Matrix tx="100"/></matrix>');
    expect(xflMatrix(wrapped)).toEqual([1, 0, 0, 1, 2000, 0]);
    expect(kid(wrapped, 'Matrix')).toBeDefined();
  });
});

describe('xflFills', () => {
  it('SolidColor: alfa round(×255), cor padrão preta', () => {
    const f = fills('<FillStyle index="1"><SolidColor color="#FF0000" alpha="0.5"/></FillStyle><FillStyle index="2"><SolidColor/></FillStyle><FillStyle index="3"><SolidColor color="#00aa00"/></FillStyle>');
    expect(f.byIndex.get(1)).toEqual({ color: '#ff000080', gradient: null });
    expect(f.byIndex.get(2)).toEqual({ color: '#000000', gradient: null });
    expect(f.byIndex.get(3)).toEqual({ color: '#00aa00', gradient: null });
  });

  it('o índice vale, não a posição; índice fora de 1..65535 é ignorado', () => {
    const f = fills('<FillStyle index="2"><SolidColor color="#00AA00"/></FillStyle><FillStyle index="1"><SolidColor color="#FF0000"/></FillStyle><FillStyle index="0"><SolidColor/></FillStyle><FillStyle index="70000"><SolidColor/></FillStyle><FillStyle><SolidColor/></FillStyle>');
    expect([...f.byIndex.keys()]).toEqual([2, 1]);
  });

  it('gradientes: ratio, foco, spread, linearRGB, matriz 1/65536; sem matriz = sólido do meio', () => {
    const lin = fills(
      '<FillStyle index="1"><LinearGradient spreadMethod="reflect" interpolationMethod="linearRGB"><matrix><Matrix a="0.0244140625" d="0.0244140625" tx="160" ty="60"/></matrix><GradientEntry color="#FF0000" ratio="0.25"/><GradientEntry color="#0000FF" alpha="0.5" ratio="0.75"/></LinearGradient></FillStyle>',
    ).byIndex.get(1)!;
    expect(lin.gradient).toEqual({ kind: 'linear', matrix: [0.0244140625, 0, 0, 0.0244140625, 3200, 1200], stops: [{ position: 64, color: '#ff0000' }, { position: 191, color: '#0000ff80' }], focalPoint: 0, linearRGB: true, overflow: 'reflect' });
    expect(lin.color).toBe('#ff0000');
    const rad = fills('<FillStyle index="1"><RadialGradient focalPointRatio="0.75" spreadMethod="repeat"><matrix><Matrix a="0.05" d="0.05"/></matrix><GradientEntry color="#FFFF00" ratio="0"/><GradientEntry ratio="1"/></RadialGradient></FillStyle><FillStyle index="2"><RadialGradient focalPointRatio="-0.5"><matrix><Matrix a="0.05" d="0.05"/></matrix><GradientEntry ratio="0"/><GradientEntry ratio="1"/></RadialGradient></FillStyle>');
    expect(rad.byIndex.get(1)!.gradient).toMatchObject({ kind: 'radial', focalPoint: 191, overflow: 'repeat', linearRGB: false });
    expect(rad.byIndex.get(2)!.gradient!.focalPoint).toBe(-127);
    const flat = fills('<FillStyle index="1"><LinearGradient><GradientEntry color="#FFFF00" ratio="0"/><GradientEntry ratio="1"/></LinearGradient></FillStyle>').byIndex.get(1)!;
    expect(flat).toEqual({ color: '#7f7f00', gradient: null });
  });

  it('bitmap e elemento desconhecido contam e ficam sem preenchimento', () => {
    const f = fills('<FillStyle index="1"><BitmapFill bitmapPath="a.png"/></FillStyle><FillStyle index="2"><Mystery/></FillStyle>');
    expect([f.bitmap, f.unknown]).toEqual([1, 1]);
    expect(f.byIndex.get(1)).toBeNull();
  });
});

describe('xflStrokes', () => {
  it('traço: caps, joints, miter, scaleMode ausente = none, hinting, sharp, hairline, os cinco estilos', () => {
    expect(stroke('scaleMode="normal" weight="10" caps="none"')).toMatchObject({ thickness: 200, style: { cap: 'none', join: 'round', scale: 'normal', miter: 3, hinting: false, sharpCorners: false, pattern: { kind: 'solid' } } });
    expect(stroke('caps="square" joints="miter" miterLimit="10"').style).toMatchObject({ cap: 'square', join: 'miter', miter: 10, scale: 'none' });
    expect(stroke('joints="bevel" scaleMode="horizontal"').style).toMatchObject({ join: 'bevel', scale: 'horizontal' });
    expect(stroke('scaleMode="vertical" pixelHinting="true" sharpCorners="true"').style).toMatchObject({ scale: 'vertical', hinting: true, sharpCorners: true });
    expect(stroke('').thickness).toBe(20);
    expect(stroke('weight="2.5"').thickness).toBe(50);
    expect(stroke('weight="0.05" solidStyle="hairline"').thickness).toBe(1);
    expect(stroke('dash1="10" dash2="4" weight="2"', 'DashedStroke').style.pattern).toEqual({ kind: 'dashed', dash: 200, gap: 80 });
    expect(stroke('', 'DashedStroke').style.pattern).toEqual({ kind: 'dashed', dash: 120, gap: 120 });
    expect(stroke('dotSpace="8"', 'DottedStroke').style.pattern).toEqual({ kind: 'dotted', space: 160 });
    expect(stroke('pattern="random dotted" waveHeight="wild" waveLength="very short"', 'RaggedStroke').style.pattern).toEqual({ kind: 'ragged', pattern: 'random-dotted', waveHeight: 'wild', waveLength: 'very-short' });
    expect(stroke('dotSize="large" variation="random sizes" density="very dense"', 'StippleStroke').style.pattern).toEqual({ kind: 'stipple', dotSize: 'large', variation: 'random-sizes', density: 'very-dense' });
    expect(stroke('hatchThickness="thick" space="close" jiggle="wild" rotate="free" curve="very curved" length="random"', 'HatchedStroke').style.pattern).toEqual({
      kind: 'hatched',
      hatchThickness: 'thick',
      space: 'close',
      jiggle: 'wild',
      rotate: 'free',
      curve: 'very-curved',
      length: 'random',
    });
    expect(stroke('length="slight"', 'HatchedStroke').style.pattern).toMatchObject({ length: 'slight-variation' });
    expect(stroke('length="medium variation"', 'HatchedStroke').style.pattern).toMatchObject({ length: 'medium-variation' });
  });

  it('a tinta vem do fill: cor, alfa e gradiente; sem fill, preto', () => {
    const red = stroke('', 'SolidStroke', '<fill><SolidColor color="#FF0000" alpha="0.5"/></fill>');
    expect(red.color).toBe('#ff000080');
    expect(red.fill).toEqual({ color: '#ff000080', gradient: null });
    expect(stroke('', 'SolidStroke', '').fill.color).toBe('#000000');
    const grad = stroke('', 'SolidStroke', '<fill><LinearGradient><matrix><Matrix a="0.1" d="0.1" tx="200" ty="50"/></matrix><GradientEntry color="#FF0000" ratio="0"/><GradientEntry color="#0000FF" ratio="1"/></LinearGradient></fill>');
    expect(grad.fill.gradient?.kind).toBe('linear');
  });

  it('perfil de largura: largura de base e contado', () => {
    const s = strokes('<StrokeStyle index="1"><SolidStroke weight="6"><fill><SolidColor/></fill><widthProfile><Point x="0" y="1"/></widthProfile></SolidStroke></StrokeStyle><StrokeStyle index="2"><SolidStroke weight="1"><fill><SolidColor/></fill></SolidStroke></StrokeStyle><StrokeStyle index="3"><FancyStroke weight="2"/></StrokeStyle>');
    expect(s.variableWidth).toBe(1);
    expect(s.unknown).toBe(1);
    expect(s.byIndex.get(1)!.thickness).toBe(120);
    expect(s.byIndex.get(3)!.thickness).toBe(40);
  });
});
