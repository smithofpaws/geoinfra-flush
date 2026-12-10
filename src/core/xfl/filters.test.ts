// Os filtros, o Blending e o Cache do XFL contra a regra do Animate: padrões do XML, força em fração, alfa, gradientes, fora da faixa.
import { describe, expect, it } from 'vitest';
import { filterFromJson, filterToJson, FILTER_FIELD_RANGE, type Filter } from '../filters';
import type { FlaElement } from '../fla/elements';
import { parseXml } from '../xml';
import type { XflExtraKind } from './elements';
import { xflBlendCode, xflFilter, xflFilterAlphaByte, xflFilters } from './filters';
import { xflInstance } from './instances';
import type { XflItems } from './library';
import { xflText } from './text';

const el = (xml: string) => {
  const r = parseXml(xml);
  if (!r.ok) throw new Error(r.error.message);
  return r.root;
};
const one = (xml: string): Filter => {
  const f = xflFilter(el(xml));
  if (!f) throw new Error('filtro desconhecido');
  return f.filter;
};
const list = (inner: string) => xflFilters(el(`<filters>${inner}</filters>`));
const items: XflItems = { bitmapOf: () => 0, itemOf: () => 3 };
const tally = () => {
  const counts: Partial<Record<XflExtraKind, number>> = {};
  return { counts, count: (k: XflExtraKind, n = 1) => void (counts[k] = (counts[k] ?? 0) + n) };
};
const instance = (attrs: string, inner = '') => {
  const t = tally();
  const e = xflInstance(el(`<DOMSymbolInstance libraryItemName="A" ${attrs}>${inner}</DOMSymbolInstance>`), items, t.count);
  return { e, counts: t.counts };
};
const stopsOf = (f: Filter) => (f as unknown as { stops: { color: string; position: number }[] }).stops;

describe('xflFilter: padrões do XML', () => {
  it('cada um dos sete sem atributos = os padrões do XML (desfoque 5, distância 5, ângulo 45, 100%, low, Glow #ff0000, inner)', () => {
    const base = { enabled: true, blurX: 5, blurY: 5, strength: 100, quality: 'low' };
    expect(one('<DropShadowFilter/>')).toEqual({ name: 'dropShadow', ...base, angle: 45, distance: 5, knockout: false, inner: false, hideObject: false, color: '#000000' });
    expect(one('<BlurFilter/>')).toEqual({ name: 'blur', enabled: true, blurX: 5, blurY: 5, quality: 'low' });
    expect(one('<GlowFilter/>')).toEqual({ name: 'glow', ...base, color: '#ff0000', knockout: false, inner: false });
    expect(one('<BevelFilter/>')).toEqual({ name: 'bevel', ...base, shadowColor: '#000000', highlightColor: '#ffffff', angle: 45, distance: 5, knockout: false, type: 'inner' });
    const gg = one('<GradientGlowFilter/>');
    expect(gg).toMatchObject({ name: 'gradientGlow', ...base, angle: 45, distance: 5, knockout: false, type: 'inner' });
    expect(stopsOf(gg).length).toBe(2);
    const gb = one('<GradientBevelFilter/>');
    expect(gb).toMatchObject({ name: 'gradientBevel', type: 'inner' });
    expect(stopsOf(gb).length).toBe(3);
    expect(one('<AdjustColorFilter/>')).toEqual({ name: 'adjustColor', enabled: true, brightness: 0, contrast: 0, saturation: 0, hue: 0 });
  });

  it('strength 10 → 1000%, 1.5 → 150%, 0.333 → 33%; quality 1/2/3/0; blurX 2.55 → fround; alfa 0,5 → 80, 0,1 → 1a, 2 → fe, −1 → 02; isEnabled false; ordem da lista', () => {
    expect(one('<GlowFilter strength="10"/>')).toMatchObject({ strength: 1000 });
    expect(one('<GlowFilter strength="1.5"/>')).toMatchObject({ strength: 150 });
    expect(one('<GlowFilter strength="0.333"/>')).toMatchObject({ strength: 33 });
    expect(['1', '2', '3', '0', '9'].map((q) => (one(`<BlurFilter quality="${q}"/>`) as { quality: string }).quality)).toEqual(['low', 'medium', 'high', 'low', 'low']);
    expect((one('<BlurFilter blurX="2.55"/>') as { blurX: number }).blurX).toBe(Math.fround(2.55));
    expect(one('<GlowFilter color="#00FF00" alpha="0.5"/>')).toMatchObject({ color: '#00ff0080' });
    expect(one('<GlowFilter color="#00FF00" alpha="0.1"/>')).toMatchObject({ color: '#00ff001a' });
    expect(one('<GlowFilter color="#00FF00" alpha="2"/>')).toMatchObject({ color: '#00ff00fe' });
    expect(one('<GlowFilter color="#00FF00" alpha="-1"/>')).toMatchObject({ color: '#00ff0002' });
    expect(one('<GlowFilter color="#00FF00" alpha="1"/>')).toMatchObject({ color: '#00ff00' });
    expect(one('<GlowFilter isEnabled="false"/>')).toMatchObject({ enabled: false });
    const r = list('<GlowFilter blurX="10" isEnabled="false"/><DropShadowFilter blurX="4"/><BlurFilter/>');
    expect(r.filters.map((f) => f.name)).toEqual(['glow', 'dropShadow', 'blur']);
    expect(r.lost).toBe(false);
  });

  it('o byte do alfa: trunc(alpha × 255 + 0,5) em 8 bits', () => {
    expect([0.5, 0.1, 2, -1, 0, 1, 0.501960784313725].map(xflFilterAlphaByte)).toEqual([0x80, 0x1a, 0xfe, 0x02, 0, 0xff, 0x80]);
  });

  it('bevel: sombra e realce com o alfa próprio, type outer e full', () => {
    expect(one('<BevelFilter shadowColor="#000080" shadowAlpha="0.5" highlightColor="#FFFF00" highlightAlpha="0.1" type="outer"/>')).toMatchObject({ shadowColor: '#00008080', highlightColor: '#ffff001a', type: 'outer' });
    expect(one('<BevelFilter type="full"/>')).toMatchObject({ type: 'full' });
    expect(one('<BevelFilter type="qualquer"/>')).toMatchObject({ type: 'inner' });
  });

  it('gradiente: entradas com ratio 0,50196… → 128, ordem 0,8 antes de 0,2 fica, sem entradas e com uma = rampa de fábrica, 16 entradas → 15', () => {
    const g = one('<GradientBevelFilter><GradientEntry color="#FFFFFF" ratio="0"/><GradientEntry color="#FF0000" alpha="0" ratio="0.501960784313725"/><GradientEntry ratio="1"/></GradientBevelFilter>');
    expect(stopsOf(g)).toEqual([
      { color: '#ffffff', position: 0 },
      { color: '#ff000000', position: 128 },
      { color: '#000000', position: 255 },
    ]);
    const odd = one('<GradientGlowFilter><GradientEntry color="#FF0000" ratio="0.8"/><GradientEntry color="#00FF00" ratio="0.2"/></GradientGlowFilter>');
    expect(stopsOf(odd).map((s) => s.position)).toEqual([204, 51]);
    const ramp = [{ color: '#ffffff00', position: 0 }, { color: '#000000', position: 255 }];
    expect(stopsOf(one('<GradientGlowFilter/>'))).toEqual(ramp);
    expect(stopsOf(one('<GradientGlowFilter><GradientEntry color="#FF0000" ratio="0.5"/></GradientGlowFilter>'))).toEqual(ramp);
    const many = Array.from({ length: 16 }, (_, i) => `<GradientEntry color="#0000FF" ratio="${i / 16}"/>`).join('');
    expect(stopsOf(one(`<GradientGlowFilter>${many}</GradientGlowFilter>`)).length).toBe(15);
  });

  it('fora da faixa: blurX 300 e blurY −5 → 4, distance 1000 → 4, strength 300 → 100%, angle −30 e 400 → 45; Adjust Color 200 → 100 e lost', () => {
    expect(one('<DropShadowFilter blurX="300" blurY="-5" distance="1000" strength="300" angle="-30"/>')).toMatchObject({ blurX: 4, blurY: 4, distance: 4, strength: 100, angle: 45 });
    expect(one('<DropShadowFilter angle="400"/>')).toMatchObject({ angle: 45 });
    expect(one('<DropShadowFilter angle="134.999996584906"/>')).toMatchObject({ angle: 135 });
    expect(one('<DropShadowFilter blurX="NaN" distance="Infinity"/>')).toMatchObject({ blurX: 5, distance: 5 });
    const adj = xflFilter(el('<AdjustColorFilter brightness="200" contrast="-300" hue="400"/>'))!;
    expect(adj.filter).toMatchObject({ brightness: 100, contrast: -100, hue: 180 });
    expect(adj.clamped).toBe(true);
    expect(list('<AdjustColorFilter brightness="200"/>').lost).toBe(true);
    expect(xflFilter(el('<AdjustColorFilter brightness="20" hue="-180"/>'))!.clamped).toBe(false);
  });

  it('ConvolutionFilter ignorado e lost', () => {
    expect(xflFilter(el('<ConvolutionFilter/>'))).toBeNull();
    const r = list('<ConvolutionFilter/><BlurFilter/>');
    expect(r.filters.map((f) => f.name)).toEqual(['blur']);
    expect(r.lost).toBe(true);
    expect(xflFilters(undefined)).toEqual({ filters: [], lost: false });
  });

  it('todo filtro lido passa pelo filterFromJson (o .nfl o reabre) e fica na faixa', () => {
    const r = list(
      '<DropShadowFilter blurX="9999" strength="-4" angle="999" distance="-9999"/><GlowFilter strength="25500"/><GradientBevelFilter angle="1e300"/><AdjustColorFilter brightness="1e30" hue="-1e30"/>',
    );
    for (const f of r.filters) {
      expect(filterFromJson(filterToJson(f))).toEqual(f);
      for (const [k, v] of Object.entries(f)) {
        const range = FILTER_FIELD_RANGE[k as keyof typeof FILTER_FIELD_RANGE];
        if (range) {
          expect(v as number).toBeGreaterThanOrEqual(range.min);
          expect(v as number).toBeLessThanOrEqual(range.max);
        }
      }
    }
  });
});

describe('xflBlendCode', () => {
  it('as 14 palavras, hardLight e "nenhum" = 1', () => {
    const words = ['normal', 'layer', 'multiply', 'screen', 'lighten', 'darken', 'difference', 'add', 'subtract', 'invert', 'alpha', 'erase', 'overlay', 'hardlight'];
    expect(words.map(xflBlendCode)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
    expect(xflBlendCode('hardLight')).toBe(1);
    expect(xflBlendCode('nenhum')).toBe(1);
    expect(xflBlendCode(undefined)).toBe(1);
  });
});

describe('instância: filtros, Blending e Cache', () => {
  const flt = '<filters><GlowFilter blurX="2" blurY="2" strength="10" quality="3" color="#FFFFFF"/></filters>';

  it('Movie Clip e Button levam filtros, blendMode e cacheAsBitmap ao FlaElement', () => {
    for (const type of ['movie clip', 'button']) {
      const { e, counts } = instance(`symbolType="${type}" blendMode="hardlight" cacheAsBitmap="true"`, flt);
      expect(e.filters).toEqual([{ name: 'glow', enabled: true, blurX: 2, blurY: 2, strength: 1000, quality: 'high', color: '#ffffff', knockout: false, inner: false }]);
      expect(e.blend).toBe(14);
      expect(e.cacheAsBitmap).toBe(true);
      expect(counts).toEqual({});
    }
    expect(instance('').e).toMatchObject({ filters: [], blend: 1, cacheAsBitmap: false });
  });

  it('Graphic: o filtro lê e conta filters; Blending e Cache somem sem contar', () => {
    const { e, counts } = instance('symbolType="graphic" blendMode="multiply" cacheAsBitmap="true"', flt);
    expect(e.kind).toBe('graphic');
    expect(e.filters.length).toBe(1);
    expect(counts).toEqual({ filters: 1 });
    expect(instance('symbolType="graphic" blendMode="multiply" cacheAsBitmap="true" isVisible="false"').counts).toEqual({});
  });

  it('tipo de filtro desconhecido e Adjust Color preso contam filters uma vez por elemento', () => {
    expect(instance('', '<filters><ConvolutionFilter/><BlurFilter/></filters>').counts).toEqual({ filters: 1 });
    expect(instance('', '<filters><AdjustColorFilter brightness="500"/><ConvolutionFilter/></filters>').counts).toEqual({ filters: 1 });
  });

  it('isVisible false e bits32 false com cache contam laterFeature (só Movie Clip e Button)', () => {
    expect(instance('isVisible="false"').counts).toEqual({ laterFeature: 1 });
    expect(instance('symbolType="button" isVisible="false"').counts).toEqual({ laterFeature: 1 });
    expect(instance('cacheAsBitmap="true" bits32="false"').counts).toEqual({ laterFeature: 1 });
    expect(instance('bits32="false"').counts).toEqual({});
    expect(instance('symbolType="graphic" cacheAsBitmap="true" bits32="false"').counts).toEqual({});
  });
});

describe('texto: só os filtros', () => {
  it('filtros lidos, blendMode/cacheAsBitmap/isVisible ignorados', () => {
    const t = tally();
    const text = xflText(
      el(
        '<DOMStaticText blendMode="multiply" cacheAsBitmap="true" isVisible="false"><textRuns><DOMTextRun><characters>A</characters><textAttrs><DOMTextAttrs face="ArialMT"/></textAttrs></DOMTextRun></textRuns><filters><GlowFilter/></filters></DOMStaticText>',
      ),
      t.count,
    ) as Extract<FlaElement, { kind: 'text' }>;
    expect(text.record.filters.map((f) => f.name)).toEqual(['glow']);
    expect(t.counts).toEqual({});
    const lost = tally();
    xflText(el('<DOMStaticText><filters><ConvolutionFilter/></filters></DOMStaticText>'), lost.count);
    expect(lost.counts).toEqual({ filters: 1 });
  });
});
