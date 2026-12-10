// Instâncias de símbolo do XFL: DOMSymbolInstance → FlaElement de instância (tipo, matriz 16.16, ponto de transformação, Looping, Color Effect), o
// mesmo que o leitor do original produz. Regras como no original.
import { canonicalColor, opaqueColor } from '../color';
import type { FlaColorEffect, FlaElement, FlaMatrix, FlaTwips } from '../fla/elements';
import type { XmlElement } from '../xml';
import { attr, boolAttr, clamp, intAttr, kid, numAttr } from './dom';
import type { XflExtraKind } from './elements';
import { xflBlendCode, xflFilters } from './filters';
import type { XflItems } from './library';

type Count = (kind: XflExtraKind, n?: number) => void;

/** a..d do XFL: múltiplo de 1/65536 mais próximo; ausente, vazio ou não finito (NaN) = `fallback`; fora de [−32768, 32768) = −32768 (o 16.16 do sucessor). */
export function fixed16(text: string | undefined, fallback: number): number {
  if (text === undefined || text.trim() === '') return fallback;
  const n = Number(text);
  if (!Number.isFinite(n)) return fallback;
  if (n < -32768 || n >= 32768) return -32768;
  return Math.round(n * 65536) / 65536 + 0;
}

/** A matriz da instância (`<matrix>` ou `<Matrix>`): a..d por fixed16, tx e ty em px → twips inteiros; ausente = identidade. */
export function xflInstanceMatrix(el: XmlElement | undefined): FlaMatrix {
  const m = el && el.local === 'matrix' ? kid(el, 'Matrix') : el;
  const twips = (name: string): number => Math.round(clamp(numAttr(m, name, 0), -100_000_000, 100_000_000) * 20) + 0;
  return [fixed16(attr(m, 'a'), 1), fixed16(attr(m, 'b'), 0), fixed16(attr(m, 'c'), 0), fixed16(attr(m, 'd'), 1), twips('tx'), twips('ty')];
}

/** `<transformationPoint><Point x y/>` (px, locais) → palco pela matriz, em twips inteiros; ausente = null. */
export function pointOf(el: XmlElement, matrix: FlaMatrix): FlaTwips | null {
  const p = kid(kid(el, 'transformationPoint'), 'Point');
  if (!p) return null;
  const [x, y] = [numAttr(p, 'x', 0) * 20, numAttr(p, 'y', 0) * 20];
  return [Math.round(matrix[0] * x + matrix[2] * y + matrix[4]) + 0, Math.round(matrix[1] * x + matrix[3] * y + matrix[5]) + 0];
}

/**
 * DOMBitmapInstance → FlaElement de bitmap: o item pelo nome inteiro (0 = não existe: o `omittedCounts` conta `missingItem` e o `bitmapFromFla` a tira), matriz 16.16 e
 * ponto de transformação como a instância de símbolo. Sem o ponto, o `bitmapFromFla` deixa o centro do bitmap.
 */
export function xflBitmapInstance(el: XmlElement, items: XflItems): Extract<FlaElement, { kind: 'bitmap' }> {
  const matrix = xflInstanceMatrix(kid(el, 'matrix'));
  return { kind: 'bitmap', media: items.bitmapOf(attr(el, 'libraryItemName') ?? ''), matrix, point: pointOf(el, matrix), locked: boolAttr(el, 'locked', false) };
}

const NO_EFFECT: FlaColorEffect = { style: 0, value: 0, tint: '#000000', mult: [256, 256, 256, 256], add: [0, 0, 0, 0] };
const MULTIPLIERS = ['alphaMultiplier', 'redMultiplier', 'greenMultiplier', 'blueMultiplier'] as const;
const OFFSETS = ['alphaOffset', 'redOffset', 'greenOffset', 'blueOffset'] as const;

/**
 * `<color><Color>` → o FlaColorEffect do .fla (a mesma tabela do colorEffectFromFla): nada → 0; `brightness` → 1; `tintMultiplier` ou `tintColor` → 2; só
 * `alphaMultiplier` → 4 (Advanced só com o alfa é indistinguível de Alpha: desenho igual); qualquer outro multiplicador ou soma → 3, na ordem do arquivo (alfa,
 * vermelho, verde, azul), com os valores presos às faixas do Advanced.
 */
export function xflColorEffect(color: XmlElement | undefined): FlaColorEffect {
  const c = color && color.local === 'Color' ? color : kid(color, 'Color');
  if (!c) return NO_EFFECT;
  const has = (name: string): boolean => attr(c, name) !== undefined;
  if (has('brightness')) return { ...NO_EFFECT, style: 1, value: clamp(Math.round(numAttr(c, 'brightness', 0) * 100), -100, 100) + 0 };
  if (has('tintMultiplier') || has('tintColor')) {
    const tint = canonicalColor(attr(c, 'tintColor') ?? '');
    return { ...NO_EFFECT, style: 2, value: clamp(Math.round(numAttr(c, 'tintMultiplier', 0) * 100), 0, 100) + 0, tint: tint ? opaqueColor(tint) : '#000000' };
  }
  const multiplied = MULTIPLIERS.some(has);
  const offset = OFFSETS.some(has);
  if (!multiplied && !offset) return NO_EFFECT;
  if (has('alphaMultiplier') && !MULTIPLIERS.slice(1).some(has) && !offset) {
    return { ...NO_EFFECT, style: 4, value: clamp(Math.round(numAttr(c, 'alphaMultiplier', 1) * 100), 0, 100) + 0 };
  }
  const mult = MULTIPLIERS.map((n) => clamp(Math.round(numAttr(c, n, 1) * 256), -256, 256) + 0) as [number, number, number, number];
  const add = OFFSETS.map((n) => clamp(Math.round(numAttr(c, n, 0)), -255, 255) + 0) as [number, number, number, number];
  return { ...NO_EFFECT, style: 3, mult, add };
}

const LOOP_MODES: Readonly<Record<string, 0 | 1 | 2>> = { loop: 0, 'play once': 1, 'single frame': 2 };

/**
 * DOMSymbolInstance → FlaElement de instância. O tipo é o da instância (sem `symbolType`, Movie Clip), independente do item; `libraryItem` pelo nome inteiro do item
 * (item que não existe vira o Movie Clip vazio do sucessor, em `items`). `<filters>`, `blendMode` (minúsculo exato; outro = Normal) e `cacheAsBitmap` entram no FlaElement; o Graphic
 * lê filtro (conta `filters`: o Flush só guarda filtro em Movie Clip e Button) e não lê Blending nem Cache (o sucessor também não os desenha). `isVisible="false"` e o fundo opaco
 * (`bits32="false"` com Cache) só existem do sucessor: contam `laterFeature` no Movie Clip e no Button. `centerPoint3DX/Y` não muda o desenho 2D.
 */
export function xflInstance(el: XmlElement, items: XflItems, count: Count): Extract<FlaElement, { kind: 'graphic' | 'movieClip' | 'button' }> {
  const type = attr(el, 'symbolType');
  const kind = type === 'graphic' ? 'graphic' : type === 'button' ? 'button' : 'movieClip';
  const matrix = xflInstanceMatrix(kid(el, 'matrix'));
  const loopText = attr(el, 'loop');
  const mode = loopText === undefined ? 0 : LOOP_MODES[loopText];
  if (mode === undefined) count('laterFeature');
  const first = intAttr(el, 'firstFrame');
  const read = xflFilters(kid(el, 'filters'));
  // Um aviso por elemento que perdeu algo: tipo desconhecido, Adjust Color preso à faixa ou filtro num Graphic.
  if (read.lost || (kind === 'graphic' && read.filters.length > 0)) count('filters');
  const cache = attr(el, 'cacheAsBitmap') === 'true';
  if (kind !== 'graphic') {
    if (attr(el, 'isVisible') === 'false') count('laterFeature');
    if (cache && kind === 'movieClip' && attr(el, 'bits32') === 'false') count('laterFeature');
  }
  const name = attr(el, 'name');
  return {
    kind,
    libraryItem: items.itemOf(attr(el, 'libraryItemName') ?? ''),
    matrix,
    point: pointOf(el, matrix),
    locked: boolAttr(el, 'locked', false),
    loop: { first: first !== undefined && first > 0 ? first : 0, mode: mode ?? 0 },
    color: xflColorEffect(kid(el, 'color')),
    filters: read.filters,
    blend: kind === 'graphic' ? 0 : xflBlendCode(attr(el, 'blendMode')),
    cacheAsBitmap: kind !== 'graphic' && cache,
    ...(name !== undefined && name !== '' ? { name } : {}),
  };
}
