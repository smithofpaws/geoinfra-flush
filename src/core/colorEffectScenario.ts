// A ponte entre o que o original exportou (o `colorEffect` de cada instância, as cenas por API) e o modelo do
// Flush. Só testes usam este módulo.

import type { Matrix } from './affine';
import {
  ADVANCED_FIELD_ORDER,
  type AdvancedFields,
  type ColorEffect,
} from './colorEffect';
import { createDocument, createLayer, setFrameContent, type Doc, type FrameElement, type SymbolItem, type SymbolType } from './document';
import { refAsShape, type RefShape } from './refCompare';
import { emptyShape } from './shape';
import { resolveInstances } from './symbol';

/** O `colorEffect` do export. */
export interface RefColorEffect {
  colorMode: 'none' | 'brightness' | 'tint' | 'alpha' | 'advanced';
  brightness?: number;
  tintColor?: string;
  tintPercent?: number;
  colorAlphaPercent: number;
  colorAlphaAmount: number;
  colorRedPercent: number;
  colorRedAmount: number;
  colorGreenPercent: number;
  colorGreenAmount: number;
  colorBluePercent: number;
  colorBlueAmount: number;
}

/** Os oito campos como o original os leu (para comparar com advancedFieldsOf). */
export function refFieldsOf(fx: RefColorEffect): AdvancedFields {
  return {
    alphaPercent: fx.colorAlphaPercent, alphaAmount: fx.colorAlphaAmount,
    redPercent: fx.colorRedPercent, redAmount: fx.colorRedAmount,
    greenPercent: fx.colorGreenPercent, greenAmount: fx.colorGreenAmount,
    bluePercent: fx.colorBluePercent, blueAmount: fx.colorBlueAmount,
  };
}

/** none → undefined; brightness → brightness; tint → tintColor e tintPercent; alpha → colorAlphaPercent; advanced → os oito. */
export function colorEffectFromRef(fx: RefColorEffect | undefined): ColorEffect | undefined {
  if (!fx || fx.colorMode === 'none') return undefined;
  if (fx.colorMode === 'brightness') return { style: 'brightness', brightness: fx.brightness ?? 0 };
  if (fx.colorMode === 'tint') return { style: 'tint', color: fx.tintColor ?? '#000000', percent: fx.tintPercent ?? 0 };
  if (fx.colorMode === 'alpha') return { style: 'alpha', alpha: fx.colorAlphaPercent };
  return { style: 'advanced', fields: refFieldsOf(fx) };
}

/** O passo ['cfx', estilo...] o 5º item do ['place'...]/ → ColorEffect (literal, sem o desvio do script). */
export function colorEffectOfStep(args: readonly unknown[] | null | undefined): ColorEffect | undefined {
  if (!args) return undefined;
  // O passo do ui-setup traz o 'cfx' na frente; o 5º item do place, não.
  const a = args[0] === 'cfx' ? args.slice(1) : args;
  const style = a[0];
  if (style === 'brightness') return { style: 'brightness', brightness: a[1] as number };
  if (style === 'tint') return { style: 'tint', color: a[1] as string, percent: a[2] as number };
  if (style === 'alpha') return { style: 'alpha', alpha: a[1] as number };
  if (style === 'advanced') {
    const list = a[1] as number[];
    return { style: 'advanced', fields: Object.fromEntries(ADVANCED_FIELD_ORDER.map((k, i) => [k, list[i]!])) as unknown as AdvancedFields };
  }
  return undefined;
}

interface ExportedElement {
  type: string;
  matrix?: number[];
  symbol?: string;
  symbolType?: SymbolType;
  shape?: RefShape;
  colorEffect?: RefColorEffect;
}
interface ExportedItem {
  name: string;
  itemType: SymbolType;
  layers: { elements?: ExportedElement[] }[];
}

const isIdentity = (m: number[]): boolean => m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1 && m[4] === 0 && m[5] === 0;

/**
 * O documento de um export: cada item da `library` vira símbolo (forma por
 * refAsShape; instâncias de dentro pelo nome, com matriz e efeito), o palco recebe `elements` na camada 1 e resolveInstances.
 */
export function colorEffectSceneOf(json: unknown): Doc {
  const j = json as { library?: ExportedItem[]; elements?: ExportedElement[] };
  const items = j.library ?? [];
  const ids = new Map(items.map((it, i) => [it.name, `sym-${i + 1}`]));
  const element = (e: ExportedElement): FrameElement | null => {
    if (e.type !== 'instance' || !e.symbol || !ids.has(e.symbol)) return null;
    const effect = colorEffectFromRef(e.colorEffect);
    const m = e.matrix ?? [1, 0, 0, 1, 0, 0];
    const matrix: Matrix = { a: m[0]!, b: m[1]!, c: m[2]!, d: m[3]!, tx: m[4]!, ty: m[5]! };
    return {
      kind: 'group',
      shape: emptyShape(),
      elements: [],
      instance: { symbolId: ids.get(e.symbol)!, type: e.symbolType ?? 'graphic', ...(effect ? { colorEffect: effect } : {}) },
      ...(isIdentity(m) ? {} : { matrix }),
    };
  };
  const content = (list: readonly ExportedElement[]) => {
    const shape = list.find((e) => e.shape);
    return { shape: shape?.shape ? refAsShape(shape.shape) : emptyShape(), elements: list.flatMap((e) => element(e) ?? []) };
  };
  const library: SymbolItem[] = items.map((it, i) => {
    const key = { start: 0, duration: 1, tween: 'none' as const, ...content(it.layers[0]?.elements ?? []) };
    return { id: `sym-${i + 1}`, name: it.name, symbolType: it.itemType, timeline: { name: it.name, layers: [{ ...createLayer(1), keyframes: [key] }] } };
  });
  const base = { ...createDocument(), library };
  return resolveInstances(setFrameContent(base, 0, 0, content(j.elements ?? [])));
}
