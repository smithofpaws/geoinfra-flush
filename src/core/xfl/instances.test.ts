import { describe, expect, it } from 'vitest';
import { parseXml } from '../xml';
import type { XflExtraKind } from './elements';
import { fixed16, xflColorEffect, xflInstance, xflInstanceMatrix } from './instances';
import type { XflItems } from './library';

const el = (xml: string) => {
  const r = parseXml(xml);
  if (!r.ok) throw new Error(r.error.message);
  return r.root;
};
const instance = (attrs: string, inner = '') => `<DOMSymbolInstance libraryItemName="Pasta/Seta" ${attrs}>${inner}</DOMSymbolInstance>`;
const matrix = (attrs: string) => `<matrix><Matrix ${attrs}/></matrix>`;
const color = (attrs: string) => `<color><Color ${attrs}/></color>`;
const items: XflItems = { bitmapOf: () => 0, itemOf: (name) => (name === 'Pasta/Seta' ? 7 : 9) };
const tally = () => {
  const counts: Partial<Record<XflExtraKind, number>> = {};
  return { counts, count: (k: XflExtraKind, n = 1) => void (counts[k] = (counts[k] ?? 0) + n) };
};
const read = (attrs: string, inner = '') => {
  const t = tally();
  return { ...xflInstance(el(instance(attrs, inner)), items, t.count), counts: t.counts };
};

describe('fixed16 e a matriz da instância', () => {
  it('a..d no 1/65536 (−0.333541870117188 → −21859/65536); NaN e vazio = padrão; 1e30 = −32768', () => {
    expect(fixed16('-0.333541870117188', 1)).toBe(-21859 / 65536);
    expect(fixed16('0.5', 1)).toBe(0.5);
    expect(fixed16(undefined, 1)).toBe(1);
    expect(fixed16('', 1)).toBe(1);
    expect(fixed16('NaN', 1)).toBe(1);
    expect(fixed16('Infinity', 0)).toBe(0);
    expect(fixed16('1e30', 1)).toBe(-32768);
    expect(fixed16('-1e300', 1)).toBe(-32768);
    expect(fixed16('32768', 1)).toBe(-32768);
    expect(fixed16('32767.99999', 1)).toBe(2147483647 / 65536);
    expect(Object.is(fixed16('-0.000001', 1), 0)).toBe(true);
  });

  it('matriz: a..d por fixed16, tx/ty em px → twips inteiros; ausente = identidade; NaN, Infinity e 1e300 ficam finitos', () => {
    expect(xflInstanceMatrix(undefined)).toEqual([1, 0, 0, 1, 0, 0]);
    expect(xflInstanceMatrix(el(matrix('tx="105" ty="145.5"')))).toEqual([1, 0, 0, 1, 2100, 2910]);
    expect(xflInstanceMatrix(el(matrix('a="-0.3335418701171875" b="0.3335418701171875" tx="0.03" ty="-0.07"')))).toEqual([-21859 / 65536, 21859 / 65536, 0, 1, 1, -1]);
    expect(xflInstanceMatrix(el(matrix('a="NaN" d="NaN" tx="NaN"')))).toEqual([1, 0, 0, 1, 0, 0]);
    const wild = xflInstanceMatrix(el(matrix('a="1e300" b="-1e300" c="Infinity" d="-Infinity" tx="1e300" ty="-1e300"')));
    expect(wild.every(Number.isFinite)).toBe(true);
    expect(wild.slice(0, 4)).toEqual([-32768, -32768, 0, 1]);
  });
});

describe('xflInstance', () => {
  it('symbolType da instância (sem ele Movie Clip), independente do item; libraryItem pelo índice', () => {
    expect(read('').kind).toBe('movieClip');
    expect(read('symbolType="graphic"').kind).toBe('graphic');
    expect(read('symbolType="button"').kind).toBe('button');
    expect(read('symbolType="movie clip"').kind).toBe('movieClip');
    expect(read('').libraryItem).toBe(7);
    expect(xflInstance(el('<DOMSymbolInstance libraryItemName="Outro"/>'), items, () => undefined).libraryItem).toBe(9);
  });

  it('transformationPoint pela matriz (a ausência fica null); centerPoint3D ignorado; trava e nome', () => {
    const m = matrix('a="0" b="1" c="-1" d="0" tx="100" ty="50"');
    const withPoint = read('centerPoint3DX="12" centerPoint3DY="34" locked="true" name="seta"', m + '<transformationPoint><Point x="10" y="20"/></transformationPoint>');
    // (10, 20) → a·x + c·y + tx = −20 + 100 = 80; b·x + d·y + ty = 10 + 50 = 60 px
    expect(withPoint.point).toEqual([1600, 1200]);
    expect(withPoint.locked).toBe(true);
    expect(withPoint.name).toBe('seta');
    expect(read('', m).point).toBeNull();
    expect(read('', m + '<transformationPoint><Point/></transformationPoint>').point).toEqual([2000, 1000]);
    expect(read('').name).toBeUndefined();
    expect(read('name=""').name).toBeUndefined();
  });

  it('loop e firstFrame a partir de 0', () => {
    expect(read('symbolType="graphic"').loop).toEqual({ first: 0, mode: 0 });
    expect(read('symbolType="graphic" loop="play once" firstFrame="7"').loop).toEqual({ first: 7, mode: 1 });
    expect(read('symbolType="graphic" loop="single frame" firstFrame="4"').loop).toEqual({ first: 4, mode: 2 });
    expect(read('symbolType="graphic" firstFrame="-3"').loop.first).toBe(0);
    expect(read('symbolType="graphic" firstFrame="x"').loop.first).toBe(0);
    const odd = read('symbolType="graphic" loop="bounce"');
    expect(odd.loop.mode).toBe(0);
    expect(odd.counts).toEqual({ laterFeature: 1 });
  });

  it('filtro, Blending e Cache chegam ao FlaElement sem contar (Movie Clip); só o que se perde conta', () => {
    const r = read('symbolType="movie clip" blendMode="screen" cacheAsBitmap="true"', '<filters><BlurFilter/></filters>');
    expect(r.counts).toEqual({});
    expect(r).toMatchObject({ filters: [{ name: 'blur' }], blend: 4, cacheAsBitmap: true });
    expect(read('symbolType="movie clip"', '<filters><ConvolutionFilter/></filters>').counts).toEqual({ filters: 1 });
  });
});

describe('xflColorEffect', () => {
  const effect = (attrs: string) => xflColorEffect(el(color(attrs)));

  it('nada → None', () => {
    expect(xflColorEffect(undefined).style).toBe(0);
    expect(xflColorEffect(el('<color/>')).style).toBe(0);
    expect(effect('').style).toBe(0);
  });

  it('Brightness: fração → %, preso a −100..100', () => {
    expect(effect('brightness="-0.99"')).toMatchObject({ style: 1, value: -99 });
    expect(effect('brightness="2"')).toMatchObject({ style: 1, value: 100 });
  });

  it('Tint: multiplicador e cor (sem cor, preto); a cor sai opaca', () => {
    expect(effect('tintMultiplier="0.5" tintColor="#FF0000"')).toMatchObject({ style: 2, value: 50, tint: '#ff0000' });
    expect(effect('tintMultiplier="0.25"')).toMatchObject({ style: 2, value: 25, tint: '#000000' });
    expect(effect('tintColor="#00ff00"')).toMatchObject({ style: 2, value: 0, tint: '#00ff00' });
  });

  it('Alpha: só alphaMultiplier', () => {
    expect(effect('alphaMultiplier="0.5"')).toMatchObject({ style: 4, value: 50 });
    expect(effect('alphaMultiplier="1.5"')).toMatchObject({ style: 4, value: 100 });
  });

  it('Advanced: frações → 256 avos (alfa, vermelho, verde, azul), somas presas', () => {
    const e = effect('redMultiplier="0.5" greenMultiplier="-0.5" redOffset="100" blueOffset="-100" greenOffset="900"');
    expect(e.style).toBe(3);
    expect(e.mult).toEqual([256, 128, -128, 256]);
    expect(e.add).toEqual([0, 100, 255, -100]);
    const withAlpha = effect('alphaMultiplier="0.30078125" blueMultiplier="-1" alphaOffset="-50" greenOffset="255"');
    expect(withAlpha.mult).toEqual([77, 256, 256, -256]);
    expect(withAlpha.add).toEqual([-50, 0, 255, 0]);
    // alfa + soma do alfa não é Alpha puro.
    expect(effect('alphaMultiplier="0.5" alphaOffset="10"').style).toBe(3);
  });
});
