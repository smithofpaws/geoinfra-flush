// Filtros e Blending do XFL: <filters> → Filter[] do modelo, blendMode → o código do FlaElement. Padrões do XML, força em fração, alfa e o que cai fora da faixa:
// Nada aqui lança: valor não finito vale o padrão e todo filtro sai dentro de FILTER_FIELD_RANGE (o .nfl o reabre).
import { canonicalColor, opaqueColor } from '../color';
import { defaultFilter, FILTER_FIELD_RANGE, type BevelType, type Filter, type FilterQuality } from '../filters';
import type { GradientStop } from '../gradient';
import { MAX_STOPS, MIN_STOPS } from '../gradient';
import type { XmlElement } from '../xml';
import { attr, boolAttr, clamp, elementKids, kids, numAttr } from './dom';

export interface XflFiltersRead {
  /** Na ordem da lista. */
  readonly filters: readonly Filter[];
  /** Tipo desconhecido ou Adjust Color preso à faixa: quem chama conta `filters` uma vez. */
  readonly lost: boolean;
}

/** O byte do alfa da cor do filtro: trunc(alpha × 255 + 0,5) em 8 bits (0,5 → 0x80, 0,1 → 0x1a, 2 → 0xfe, −1 → 0x02). */
export function xflFilterAlphaByte(alpha: number): number {
  return Math.trunc(alpha * 255 + 0.5) & 0xff;
}

/** `#rrggbb` (alfa 255) ou `#rrggbbaa`; cor ausente ou inválida = a de fábrica do filtro. */
function filterColor(color: string | undefined, alpha: number, fallback: string): string {
  const parsed = color === undefined ? undefined : canonicalColor(color);
  const rgb = parsed === undefined ? fallback : opaqueColor(parsed);
  const byte = Number.isFinite(alpha) ? xflFilterAlphaByte(alpha) : 255;
  return byte === 255 ? rgb : rgb + byte.toString(16).padStart(2, '0');
}

const QUALITIES: Readonly<Record<string, FilterQuality>> = { '1': 'low', '2': 'medium', '3': 'high' };

/** Desfoque e distância fora da faixa voltam a 4, como o Animate; o desfoque fica em float de 32 bits (como o .fla). */
const blurOf = (el: XmlElement, name: 'blurX' | 'blurY'): number => {
  const v = numAttr(el, name, 5);
  const { min, max } = FILTER_FIELD_RANGE[name];
  return v < min || v > max ? 4 : Math.fround(v);
};
const distanceOf = (el: XmlElement): number => {
  const v = numAttr(el, 'distance', 5);
  const { min, max } = FILTER_FIELD_RANGE.distance;
  return v < min || v > max ? 4 : v;
};
/** A força guardada em fração (1 = 100%); fora de 0..25500% volta a 100%. */
const strengthOf = (el: XmlElement): number => {
  const pct = Math.round(numAttr(el, 'strength', 1) * 100) + 0;
  const { min, max } = FILTER_FIELD_RANGE.strength;
  return pct < min || pct > max ? 100 : pct;
};
/** Ângulo fora de 0..360 volta a 45; arredondado a 1e-4 grau, como o `degrees` do .fla. */
const angleOf = (el: XmlElement): number => {
  const v = numAttr(el, 'angle', 45);
  return v < 0 || v > 360 ? 45 : Math.round(v * 1e4) / 1e4 + 0;
};
const qualityOf = (el: XmlElement): FilterQuality => QUALITIES[(attr(el, 'quality') ?? '1').trim()] ?? 'low';
const bevelTypeOf = (el: XmlElement): BevelType => {
  const t = attr(el, 'type');
  return t === 'outer' || t === 'full' ? t : 'inner';
};

/** `<GradientEntry color alpha ratio>` na ordem do arquivo; menos de 2 entradas = a rampa de fábrica; mais de 15 = as 15 primeiras. */
function stopsOf(el: XmlElement, name: 'gradientGlow' | 'gradientBevel'): readonly GradientStop[] {
  const entries = kids(el, 'GradientEntry');
  if (entries.length < MIN_STOPS) return (defaultFilter(name) as { stops: readonly GradientStop[] }).stops;
  return entries.slice(0, MAX_STOPS).map((e) => ({
    color: filterColor(attr(e, 'color'), numAttr(e, 'alpha', 1), '#000000'),
    position: clamp(Math.round(numAttr(e, 'ratio', 0) * 255), 0, 255) + 0,
  }));
}

/** Um elemento de `<filters>`; null = tipo desconhecido. `clamped` = o Adjust Color foi preso à faixa do modelo. */
export function xflFilter(el: XmlElement): { readonly filter: Filter; readonly clamped: boolean } | null {
  const enabled = boolAttr(el, 'isEnabled', true);
  const color = (name: string, alphaName: string, fallback: string): string => filterColor(attr(el, name), numAttr(el, alphaName, 1), fallback);
  const common = () => ({ enabled, blurX: blurOf(el, 'blurX'), blurY: blurOf(el, 'blurY'), strength: strengthOf(el), quality: qualityOf(el) });
  const knockout = boolAttr(el, 'knockout', false);
  switch (el.local) {
    case 'DropShadowFilter':
      return {
        filter: { name: 'dropShadow', ...common(), angle: angleOf(el), distance: distanceOf(el), knockout, inner: boolAttr(el, 'inner', false), hideObject: boolAttr(el, 'hideObject', false), color: color('color', 'alpha', '#000000') },
        clamped: false,
      };
    case 'BlurFilter':
      return { filter: { name: 'blur', enabled, blurX: blurOf(el, 'blurX'), blurY: blurOf(el, 'blurY'), quality: qualityOf(el) }, clamped: false };
    case 'GlowFilter':
      return { filter: { name: 'glow', ...common(), color: color('color', 'alpha', '#ff0000'), knockout, inner: boolAttr(el, 'inner', false) }, clamped: false };
    case 'BevelFilter':
      return {
        filter: {
          name: 'bevel',
          ...common(),
          shadowColor: color('shadowColor', 'shadowAlpha', '#000000'),
          highlightColor: color('highlightColor', 'highlightAlpha', '#ffffff'),
          angle: angleOf(el),
          distance: distanceOf(el),
          knockout,
          type: bevelTypeOf(el),
        },
        clamped: false,
      };
    case 'GradientGlowFilter':
    case 'GradientBevelFilter': {
      const name = el.local === 'GradientGlowFilter' ? 'gradientGlow' : 'gradientBevel';
      return { filter: { name, ...common(), angle: angleOf(el), distance: distanceOf(el), knockout, type: bevelTypeOf(el), stops: stopsOf(el, name) }, clamped: false };
    }
    case 'AdjustColorFilter': {
      let clamped = false;
      const field = (name: 'brightness' | 'contrast' | 'saturation' | 'hue'): number => {
        const v = numAttr(el, name, 0);
        const { min, max } = FILTER_FIELD_RANGE[name];
        if (v < min || v > max) clamped = true;
        return clamp(v, min, max) + 0;
      };
      const [brightness, contrast, saturation, hue] = [field('brightness'), field('contrast'), field('saturation'), field('hue')];
      return { filter: { name: 'adjustColor', enabled, brightness, contrast, saturation, hue }, clamped };
    }
    default:
      return null;
  }
}

/** `<filters>` → a lista na ordem do arquivo; o tipo desconhecido é ignorado e o Adjust Color preso à faixa conta como `lost`. */
export function xflFilters(filters: XmlElement | undefined): XflFiltersRead {
  const out: Filter[] = [];
  let lost = false;
  for (const el of elementKids(filters)) {
    const read = xflFilter(el);
    if (!read) lost = true;
    else {
      out.push(read.filter);
      if (read.clamped) lost = true;
    }
  }
  return { filters: out, lost };
}

/** 1 Normal, 2 Layer, 3 Multiply, 4 Screen, 5 Lighten, 6 Darken, 7 Difference, 8 Add, 9 Subtract, 10 Invert, 11 Alpha, 12 Erase, 13 Overlay, 14 Hard Light. */
const BLEND_WORDS: readonly string[] = ['normal', 'layer', 'multiply', 'screen', 'lighten', 'darken', 'difference', 'add', 'subtract', 'invert', 'alpha', 'erase', 'overlay', 'hardlight'];

/** `blendMode` (minúsculo exato) → o código do FlaElement; ausente ou desconhecido = 1 (Normal). */
export function xflBlendCode(text: string | undefined): number {
  const at = text === undefined ? -1 : BLEND_WORDS.indexOf(text);
  return at < 0 ? 1 : at + 1;
}
