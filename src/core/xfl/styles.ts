// Estilos do XFL: FillStyle e StrokeStyle → FlaFill e FlaStroke, as mesmas unidades do leitor do original (twips, 1/256 de ratio). Como no original:
// Nada aqui lança.
import { opaqueColor, parseColor, toColor, withAlpha } from '../color';
import type { FlaFill, FlaGradient, FlaMatrix, FlaStroke, FlaStrokePattern, FlaStrokeStyle } from '../fla/elements';
import { BITMAP_FILL_SAMPLE } from '../shape';
import { ROUGH_DEFAULTS, ROUGH_LISTS, roughParamsFromJsfl, type RoughKind } from '../roughParams';
import type { XmlElement } from '../xml';
import { attr, boolAttr, clamp, elementKids, kid, kids, numAttr } from './dom';
import type { XflItems } from './library';

const BLACK = '#000000';

/** `<Matrix a b c d tx ty>` (px; também aceita o `<matrix>` que o envolve) → a..d na grade de 1/65536 e tx, ty em twips inteiros; ausente = identidade. */
export function xflMatrix(el: XmlElement | undefined): FlaMatrix {
  const m = el && el.local === 'matrix' ? kid(el, 'Matrix') : el;
  const grid = (name: string, fallback: number): number => Math.round(clamp(numAttr(m, name, fallback), -32767, 32767) * 65536) / 65536 + 0;
  const twips = (name: string): number => Math.round(clamp(numAttr(m, name, 0), -100_000_000, 100_000_000) * 20) + 0;
  return [grid('a', 1), grid('b', 0), grid('c', 0), grid('d', 1), twips('tx'), twips('ty')];
}

/** `color` (padrão preto) + `alpha` de 0 a 1 → round(alpha × 255). */
function colorOf(el: XmlElement | undefined): string {
  const text = attr(el, 'color');
  const base = text !== undefined && parseColor(text) ? toColor({ ...parseColor(text)!, a: 255 }) : BLACK;
  const alpha = Math.round(clamp(numAttr(el, 'alpha', 1), 0, 1) * 255);
  return withAlpha(base, alpha);
}

interface Stop {
  readonly position: number;
  readonly color: string;
}

/** A cor do gradiente no ratio 128, pela interpolação dos canais (o que o sucessor pinta sem `<matrix>`, com até 2 níveis de diferença: diferença aceita 5). */
function colorAt(stops: readonly Stop[], at: number): string {
  const first = stops[0]!;
  if (at <= first.position) return first.color;
  for (let i = 1; i < stops.length; i++) {
    const [a, b] = [stops[i - 1]!, stops[i]!];
    if (at > b.position) continue;
    const span = b.position - a.position;
    const t = span === 0 ? 1 : (at - a.position) / span;
    const [ca, cb] = [parseColor(a.color)!, parseColor(b.color)!];
    const mix = (x: number, y: number): number => Math.round(x + (y - x) * t);
    return toColor({ r: mix(ca.r, cb.r), g: mix(ca.g, cb.g), b: mix(ca.b, cb.b), a: mix(ca.a, cb.a) });
  }
  return stops[stops.length - 1]!.color;
}

/**
 * `ink` = a tinta de um traço: o gradiente sem `<matrix>` continua gradiente, com a matriz identidade (o sucessor não grava matriz no traço; o `.fla` do original de onde ele veio tem a identidade); no preenchimento
 * a falta da matriz vira uma cor só (o sucessor pinta uma cor só).
 */
function gradientOf(el: XmlElement, kind: 'linear' | 'radial', ink: boolean): FlaFill {
  const stops: Stop[] = kids(el, 'GradientEntry')
    .map((e) => ({ position: Math.round(clamp(numAttr(e, 'ratio', 0), 0, 1) * 255), color: colorOf(e) }))
    .sort((a, b) => a.position - b.position)
    .slice(0, 15);
  const remembered = stops.length > 0 ? opaqueColor(stops[0]!.color) : BLACK;
  const matrixEl = kid(el, 'matrix');
  const matrix: FlaMatrix = xflMatrix(matrixEl);
  // Sem `<matrix>` (ou com matriz sem inversa) o sucessor pinta o preenchimento de uma cor só; o modelo não sabe inverter a matriz zero.
  const flat = !ink && (!matrixEl || matrix[0] * matrix[3] - matrix[1] * matrix[2] === 0);
  if (stops.length < 2 || flat) return { color: stops.length === 0 ? BLACK : colorAt(stops, 128), gradient: null };
  const spread = attr(el, 'spreadMethod');
  const gradient: FlaGradient = {
    kind,
    matrix,
    stops,
    focalPoint: kind === 'radial' ? Math.round(clamp(numAttr(el, 'focalPointRatio', 0), -1, 1) * 255) : 0,
    linearRGB: attr(el, 'interpolationMethod') === 'linearRGB',
    overflow: spread === 'reflect' ? 'reflect' : spread === 'repeat' ? 'repeat' : 'extend',
  };
  return { color: remembered, gradient };
}

/** Um preenchimento: SolidColor, LinearGradient ou RadialGradient (o `bitmap` e o `unknown` contam o resto). */
function fillOf(el: XmlElement | undefined, tally: { bitmap: number; unknown: number }, ink = false, items?: XflItems): FlaFill | null {
  if (!el) return null;
  switch (el.local) {
    case 'SolidColor':
      return { color: colorOf(el), gradient: null };
    case 'LinearGradient':
      return gradientOf(el, 'linear', ink);
    case 'RadialGradient':
      return gradientOf(el, 'radial', ink);
    case 'BitmapFill':
      // Com a Library o preenchimento é lido: o nome do item, a matriz (a..d em 1/20 px por pixel do bitmap, tx e ty em twips) e se repete. Sem ela, conta e fica vazio.
      if (items) return { color: BITMAP_FILL_SAMPLE, gradient: null, bitmap: { media: items.bitmapOf(attr(el, 'bitmapPath') ?? ''), matrix: xflMatrix(kid(el, 'matrix')), clipped: boolAttr(el, 'bitmapIsClipped', false) } };
      tally.bitmap++;
      return null;
    default:
      tally.unknown++;
      return null;
  }
}

/** Índice de estilo: inteiro de 1 a 65535 (o de uma tabela e o de uma aresta seguem a mesma regra). */
export function styleIndex(text: string | undefined): number | undefined {
  const t = text?.trim();
  if (t === undefined || !/^[+-]?\d{1,15}$/.test(t)) return undefined;
  const n = Number(t);
  return n >= 1 && n <= 65535 ? n : undefined;
}

/** `<fills>`: o mapa index → FlaFill (sólido ou gradiente); `bitmap` conta BitmapFill, `unknown` conta outro elemento. */
export function xflFills(fills: XmlElement | undefined, items?: XflItems): { readonly byIndex: ReadonlyMap<number, FlaFill | null>; readonly bitmap: number; readonly unknown: number } {
  const byIndex = new Map<number, FlaFill | null>();
  const tally = { bitmap: 0, unknown: 0 };
  for (const style of kids(fills, 'FillStyle')) {
    const index = styleIndex(attr(style, 'index'));
    if (index === undefined || byIndex.has(index)) continue;
    byIndex.set(index, fillOf(elementKids(style)[0], tally, false, items));
  }
  return { byIndex, ...tally };
}

function enumOf<T extends string>(text: string | undefined, allowed: readonly T[], fallback: T): T {
  return allowed.find((v) => v === text) ?? fallback;
}

/** Os textos de `length` do XFL (Equal, Slight, Medium Variation, Random) nos do original que o `roughParamsFromJsfl` lê (o dele é deslocado). */
const LENGTH_FROM_XFL: Readonly<Record<string, string>> = { slight: 'slight', 'medium variation': 'variation', random: 'medium variation' };

/** Os campos do estilo: o atributo ausente vale o de fábrica (o sucessor omite o que é igual a ele), o texto desconhecido o primeiro item da lista. */
function roughOf(el: XmlElement, kind: RoughKind): FlaStrokePattern {
  const fields: Record<string, string> = {};
  for (const list of ROUGH_LISTS[kind]) {
    const text = attr(el, list.field);
    const factory = (ROUGH_DEFAULTS[kind] as unknown as Record<string, string>)[list.field]!;
    fields[list.field] = text === undefined ? list.items.find((i) => i.id === factory)!.jsfl : kind === 'hatched' && list.field === 'length' ? (LENGTH_FROM_XFL[text] ?? text) : text;
  }
  return { kind, ...roughParamsFromJsfl(kind, fields) } as FlaStrokePattern;
}

function patternOf(el: XmlElement): FlaStrokePattern {
  switch (el.local) {
    case 'DashedStroke':
      return { kind: 'dashed', dash: Math.round(clamp(numAttr(el, 'dash1', 6), 0.25, 300) * 20), gap: Math.round(clamp(numAttr(el, 'dash2', 6), 0, 300) * 20) };
    case 'DottedStroke':
      return { kind: 'dotted', space: Math.round(clamp(numAttr(el, 'dotSpace', 3), 0, 300) * 20) };
    case 'RaggedStroke':
      return roughOf(el, 'ragged');
    case 'StippleStroke':
      return roughOf(el, 'stipple');
    case 'HatchedStroke':
      return roughOf(el, 'hatched');
    default:
      return { kind: 'solid' };
  }
}

const KNOWN_STROKES = new Set(['SolidStroke', 'DashedStroke', 'DottedStroke', 'RaggedStroke', 'StippleStroke', 'HatchedStroke']);

/** O miolo de um `<StrokeStyle>`: o elemento do traço (SolidStroke, DashedStroke…) → FlaStroke; `variableWidth` e `unknown` valem 0 ou 1 (contagem do chamador). */
function strokeOf(el: XmlElement): { readonly stroke: FlaStroke; readonly variableWidth: number; readonly unknown: number } {
  // Perfil de largura variável (CS5.5 em diante): qualquer filho que não seja o `<fill>` faz o traço valer pela largura de base.
  const variableWidth = elementKids(el).some((c) => c.local !== 'fill') ? 1 : 0;
  const hairline = attr(el, 'solidStyle') === 'hairline';
  const tally = { bitmap: 0, unknown: 0 };
  const ink = fillOf(elementKids(kid(el, 'fill'))[0], tally, true) ?? { color: BLACK, gradient: null };
  const style10: FlaStrokeStyle = {
    pattern: patternOf(el),
    sharpCorners: boolAttr(el, 'sharpCorners', false),
    hinting: boolAttr(el, 'pixelHinting', false),
    // Sem `scaleMode` o sucessor lê None (conferido), diferente do padrão do original que grava.
    scale: enumOf(attr(el, 'scaleMode'), ['normal', 'horizontal', 'vertical'] as const, 'none'),
    cap: enumOf(attr(el, 'caps'), ['none', 'square'] as const, 'round'),
    join: enumOf(attr(el, 'joints'), ['miter', 'bevel'] as const, 'round'),
    miter: clamp(numAttr(el, 'miterLimit', 3), 0, 255),
  };
  const stroke: FlaStroke = { color: ink.color, thickness: hairline ? 1 : Math.round(clamp(numAttr(el, 'weight', 1), 0, 200) * 20), style: style10, fill: ink };
  return { stroke, variableWidth, unknown: KNOWN_STROKES.has(el.local) ? 0 : 1 };
}

/** `<strokes>`: index → FlaStroke; `variableWidth` conta traço com perfil de largura (lido pela largura de base); `unknown` conta outro elemento (lido como SolidStroke do `weight`). */
export function xflStrokes(strokes: XmlElement | undefined): { readonly byIndex: ReadonlyMap<number, FlaStroke>; readonly variableWidth: number; readonly unknown: number } {
  const byIndex = new Map<number, FlaStroke>();
  let variableWidth = 0;
  let unknown = 0;
  for (const style of kids(strokes, 'StrokeStyle')) {
    const index = styleIndex(attr(style, 'index'));
    const el = elementKids(style)[0];
    if (index === undefined || byIndex.has(index) || !el) continue;
    const read = strokeOf(el);
    unknown += read.unknown;
    variableWidth += read.variableWidth;
    byIndex.set(index, read.stroke);
  }
  return { byIndex, variableWidth, unknown };
}

/** O `<stroke>` de um primitivo (SolidStroke, DashedStroke… dentro), como cada StrokeStyle de `xflStrokes`; null = sem traço. */
export function xflStroke(stroke: XmlElement | undefined): { readonly stroke: FlaStroke | null; readonly variableWidth: number; readonly unknown: number } {
  const el = elementKids(stroke)[0];
  if (!el) return { stroke: null, variableWidth: 0, unknown: 0 };
  return strokeOf(el);
}

/** O `<fill>` de um primitivo (um SolidColor, LinearGradient, RadialGradient ou BitmapFill dentro); null = sem preenchimento ou não lido. */
export function xflFill(fill: XmlElement | undefined, items?: XflItems): { readonly fill: FlaFill | null; readonly bitmap: number; readonly unknown: number } {
  const tally = { bitmap: 0, unknown: 0 };
  const read = fillOf(elementKids(fill)[0], tally, false, items);
  return { fill: read, ...tally };
}
