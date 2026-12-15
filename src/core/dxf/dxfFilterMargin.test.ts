import { describe, expect, it } from 'vitest';
import {
  defaultFilter,
  type BevelFilter,
  type BlurFilter,
  type DropShadowFilter,
  type Filter,
  type FilterQuality,
  type GlowFilter,
  type GradientFilter,
} from '../filters';
import { blurReach, dxfFilterMargin, shadowReach } from './dxfFilterMargin';

// As margens vêm do arquivo que o original grava para uma instância com cada filtro; aqui são {esquerda, direita, cima, baixo} em px.
const sides = (l: number, r: number, t: number, b: number) => ({ left: l, right: r, top: t, bottom: b });

const shadow = (over: Partial<DropShadowFilter> = {}): Filter => ({ ...(defaultFilter('dropShadow') as DropShadowFilter), ...over });
const blur = (over: Partial<BlurFilter> = {}): Filter => ({ ...(defaultFilter('blur') as BlurFilter), ...over });
const glow = (over: Partial<GlowFilter> = {}): Filter => ({ ...(defaultFilter('glow') as GlowFilter), ...over });
const bevel = (over: Partial<BevelFilter> = {}): Filter => ({ ...(defaultFilter('bevel') as BevelFilter), ...over });
const gradientGlow = (over: Partial<GradientFilter> = {}): Filter => ({ ...(defaultFilter('gradientGlow') as GradientFilter), ...over });
const gradientBevel = (over: Partial<GradientFilter> = {}): Filter => ({ ...(defaultFilter('gradientBevel') as GradientFilter), ...over });

describe('margem do DXF para filtros: o que liga e o que não muda a caixa', () => {
  it('sem filtro ou com todos desligados a caixa não cresce', () => {
    expect(dxfFilterMargin(undefined)).toBeNull();
    expect(dxfFilterMargin([])).toBeNull();
    expect(dxfFilterMargin([shadow({ enabled: false })])).toBeNull();
  });

  it('um filtro que não passa do objeto ainda deixa 2 px de cada lado', () => {
    expect(dxfFilterMargin([defaultFilter('adjustColor')])).toEqual(sides(2, 2, 2, 2));
    expect(dxfFilterMargin([shadow({ inner: true })])).toEqual(sides(2, 2, 2, 2));
    expect(dxfFilterMargin([glow({ inner: true })])).toEqual(sides(2, 2, 2, 2));
    expect(dxfFilterMargin([defaultFilter('bevel')])).toEqual(sides(2, 2, 2, 2));
    expect(dxfFilterMargin([defaultFilter('gradientBevel')])).toEqual(sides(2, 2, 2, 2));
    expect(dxfFilterMargin([gradientGlow({ type: 'inner' })])).toEqual(sides(2, 2, 2, 2));
  });

  it('uma lista com um filtro desligado e outro ligado conta só o ligado', () => {
    expect(dxfFilterMargin([shadow({ enabled: false }), glow()])).toEqual(sides(5, 5, 5, 5));
  });

  it('Strength, Knockout e Hide object não mudam a caixa', () => {
    const base = dxfFilterMargin([shadow()]);
    expect(dxfFilterMargin([shadow({ strength: 300 })])).toEqual(base);
    expect(dxfFilterMargin([shadow({ knockout: true })])).toEqual(base);
    expect(dxfFilterMargin([shadow({ hideObject: true })])).toEqual(base);
    expect(dxfFilterMargin([glow({ knockout: true })])).toEqual(dxfFilterMargin([glow()]));
  });
});

describe('margem do DXF para Drop Shadow: o lado para onde a sombra cai cresce, o oposto encolhe', () => {
  it('a sombra padrão (45 graus, 5 px, Blur 5) cai para a direita e para baixo', () => {
    expect(dxfFilterMargin([shadow()])).toEqual(sides(2, 8, 2, 8));
  });

  it.each([
    [0, sides(2, 10, 5, 5)],
    [90, sides(5, 5, 2, 10)],
    [135, sides(9, 2, 2, 8)],
    [180, sides(10, 2, 5, 5)],
    [225, sides(9, 2, 9, 2)],
    [270, sides(5, 5, 10, 2)],
    [315, sides(2, 8, 9, 2)],
  ])('o ângulo %i com a distância padrão', (angle, expected) => {
    expect(dxfFilterMargin([shadow({ angle })])).toEqual(expected);
  });

  it.each([
    [{ distance: 0 }, sides(5, 5, 5, 5)],
    [{ distance: 4 }, sides(3, 7, 3, 7)],
    [{ distance: 6 }, sides(2, 9, 2, 9)],
    [{ distance: 10 }, sides(2, 12, 2, 12)],
    [{ distance: 20, angle: 30 }, sides(2, 22, 2, 15)],
    [{ distance: 7, angle: 30 }, sides(2, 11, 2, 8)],
    [{ distance: 7, angle: 210 }, sides(12, 2, 9, 2)],
  ])('a distância e o ângulo %j: só a parte inteira do deslocamento conta, para baixo, também nos negativos', (over, expected) => {
    expect(dxfFilterMargin([shadow(over)])).toEqual(expected);
  });

  it('Blur X e Blur Y valem cada um no seu eixo', () => {
    expect(dxfFilterMargin([shadow({ blurX: 12, blurY: 3 })])).toEqual(sides(5, 11, 2, 7));
    expect(dxfFilterMargin([shadow({ blurX: 10, blurY: 2, distance: 0 })])).toEqual(sides(8, 8, 4, 4));
  });

  it('com Quality medium e high', () => {
    expect(dxfFilterMargin([shadow({ quality: 'medium' })])).toEqual(sides(5, 11, 5, 11));
    expect(dxfFilterMargin([shadow({ quality: 'high' })])).toEqual(sides(6, 12, 6, 12));
    expect(dxfFilterMargin([shadow({ quality: 'high', blurX: 10, blurY: 10 })])).toEqual(sides(13, 19, 13, 19));
  });
});

describe('margem do DXF para Blur, Glow, Bevel e os de gradiente', () => {
  it('Blur sozinho dá a margem igual nos quatro lados, cada eixo pelo seu valor', () => {
    expect(dxfFilterMargin([blur()])).toEqual(sides(5, 5, 5, 5));
    expect(dxfFilterMargin([blur({ blurX: 10, blurY: 2 })])).toEqual(sides(7, 7, 3, 3));
    expect(dxfFilterMargin([blur({ blurX: 2, blurY: 10 })])).toEqual(sides(3, 3, 7, 7));
    expect(dxfFilterMargin([blur({ quality: 'high' })])).toEqual(sides(9, 9, 9, 9));
  });

  it('Glow cresce igual nos quatro lados', () => {
    expect(dxfFilterMargin([glow()])).toEqual(sides(5, 5, 5, 5));
    expect(dxfFilterMargin([glow({ blurX: 10, blurY: 10 })])).toEqual(sides(8, 8, 8, 8));
    expect(dxfFilterMargin([glow({ blurX: 10, blurY: 2 })])).toEqual(sides(8, 8, 4, 4));
  });

  it('Bevel por fora ou inteiro cresce a mesma coisa nos dois lados de cada eixo', () => {
    expect(dxfFilterMargin([bevel({ type: 'outer' })])).toEqual(sides(8, 8, 8, 8));
    expect(dxfFilterMargin([bevel({ type: 'full' })])).toEqual(sides(8, 8, 8, 8));
    expect(dxfFilterMargin([bevel({ type: 'full', angle: 0 })])).toEqual(sides(10, 10, 5, 5));
    expect(dxfFilterMargin([bevel({ type: 'outer', distance: 0, blurX: 10, blurY: 10 })])).toEqual(sides(8, 8, 8, 8));
    expect(dxfFilterMargin([gradientBevel({ type: 'outer' })])).toEqual(sides(8, 8, 8, 8));
    expect(dxfFilterMargin([gradientBevel({ type: 'full' })])).toEqual(sides(8, 8, 8, 8));
  });

  it('Gradient Glow por fora ou inteiro cai como a sombra', () => {
    expect(dxfFilterMargin([defaultFilter('gradientGlow')])).toEqual(sides(2, 8, 2, 8));
    expect(dxfFilterMargin([gradientGlow({ type: 'full' })])).toEqual(sides(2, 8, 2, 8));
  });

  it('os filtros da lista somam, cada um sobre o resultado do anterior', () => {
    expect(dxfFilterMargin([shadow(), blur()])).toEqual(sides(5, 11, 5, 11));
    expect(dxfFilterMargin([defaultFilter('adjustColor'), blur()])).toEqual(sides(5, 5, 5, 5));
    expect(dxfFilterMargin([blur(), blur()])).toEqual(sides(8, 8, 8, 8));
  });
});

describe('alcance do desfoque por valor e Quality', () => {
  const values = [0, 1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20];
  it('Blur low é metade do valor para cima, no mínimo 1', () => {
    expect(values.map((v) => blurReach(v, 'low'))).toEqual([1, 1, 1, 2, 2, 3, 3, 4, 5, 6, 8, 10]);
    expect([40, 100, 255].map((v) => blurReach(v, 'low'))).toEqual([20, 50, 128]);
  });

  it('Blur medium e high, medidos de 0 a 100', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 10, 12, 20, 40, 100].map((v) => blurReach(v, 'medium'))).toEqual([1, 1, 2, 3, 4, 5, 7, 11, 13, 21, 42, 105]);
    expect([0, 1, 2, 3, 4, 5, 6, 10, 12, 20, 40, 100].map((v) => blurReach(v, 'high'))).toEqual([2, 2, 3, 4, 6, 7, 8, 14, 16, 27, 54, 135]);
  });

  it('sombra e brilho em Quality low: 1 px a mais nos valores 2, 6, 10, 14 e 18', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 14, 15, 18, 20].map((v) => shadowReach(v, 'low'))).toEqual([1, 2, 2, 2, 3, 4, 4, 4, 5, 6, 6, 8, 8, 10, 10]);
    expect([2.5, 6.5, 7.5, 10.5, 11, 13].map((v) => shadowReach(v, 'low'))).toEqual([2, 4, 4, 6, 6, 7]);
  });

  it.each<[FilterQuality, number[]]>([
    ['medium', [2, 3, 4, 5, 6, 7, 9, 11, 13, 21]],
    ['high', [2, 3, 5, 6, 7, 9, 11, 14, 17, 28]],
  ])('sombra e brilho em Quality %s para 1, 2, 3, 4, 5, 6, 8, 10, 12 e 20', (quality, expected) => {
    expect([1, 2, 3, 4, 5, 6, 8, 10, 12, 20].map((v) => shadowReach(v, quality))).toEqual(expected);
  });
});
