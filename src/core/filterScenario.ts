// A ponte entre o que o original exportou (o `filters` e o `blendMode` de cada instância, as cenas por API) e o
// modelo do Flush. Só os testes usam este módulo.

import type { Matrix } from './affine';
import { isBlendMode, type BlendMode } from './blend';
import { canonicalColor } from './color';
import { colorEffectFromRef, type RefColorEffect } from './colorEffectScenario';
import { createDocument, createLayer, type Doc, type FrameElement, type Keyframe, type Layer, type SymbolItem, type SymbolType } from './document';
import { defaultFilter, type Filter, type FilterName } from './filters';
import { refAsShape, type RefShape } from './refCompare';
import type { GradientStop } from './gradient';
import { emptyShape } from './shape';
import { resolveInstances } from './symbol';

const REF_FILTER_NAMES: Readonly<Record<string, FilterName>> = {
  dropShadowFilter: 'dropShadow',
  blurFilter: 'blur',
  glowFilter: 'glow',
  bevelFilter: 'bevel',
  gradientGlowFilter: 'gradientGlow',
  gradientBevelFilter: 'gradientBevel',
  adjustColorFilter: 'adjustColor',
};

/** `colorArray` e `posArray` do original → os ponteiros do filtro. */
function stopsOf(o: Record<string, unknown>): GradientStop[] | undefined {
  const colors = o.colorArray as string[] | undefined;
  const pos = o.posArray as number[] | undefined;
  if (!colors || !pos) return undefined;
  return colors.map((c, i) => ({ color: canonicalColor(c) ?? c, position: pos[i]! }));
}

/** O filtro do export (`dropShadowFilter`, …, `colorArray`/`posArray`) → Filter. */
export function filterFromRef(o: Record<string, unknown>): Filter {
  const name = REF_FILTER_NAMES[o.name as string];
  if (!name) throw new Error(`Filtro do original desconhecido: ${String(o.name)}`);
  const out: Record<string, unknown> = { ...defaultFilter(name) };
  for (const [k, v] of Object.entries(o)) {
    if (k === 'name' || k === 'colorArray' || k === 'posArray') continue;
    if (k in out) out[k] = typeof v === 'string' && /^#/.test(v) ? (canonicalColor(v) ?? v) : v;
  }
  const stops = stopsOf(o);
  if (stops) out.stops = stops;
  return out as unknown as Filter;
}

/** A opção `f` dos passos: defaultFilter + os campos dados. */
export function filtersOfStep(spec: readonly (readonly [string, Record<string, unknown>])[]): readonly Filter[] {
  return spec.map(([name, props]) => filterFromRef({ name, ...props }));
}

interface ExportedElement {
  type: string;
  matrix?: number[];
  symbol?: string;
  symbolType?: SymbolType;
  shape?: RefShape;
  colorEffect?: RefColorEffect;
  filters?: Record<string, unknown>[];
  blendMode?: string;
}
interface ExportedItem {
  name: string;
  itemType: SymbolType;
  layers: { elements?: ExportedElement[] }[];
}
interface ExportedFrame {
  frame: number;
  duration: number;
  tweenType?: string;
  elements?: ExportedElement[];
}

const isIdentity = (m: number[]): boolean => m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1 && m[4] === 0 && m[5] === 0;

/**
 * O documento de um export cada item da `library` vira símbolo (forma por refAsShape; instâncias de dentro pelo
 * nome, com matriz, efeito, filtros e Blending), as camadas de `layers` (de cima para baixo: forma solta e instâncias) e, com
 * `keyframes`, os keyframes de cada camada (tweenType "motion" → Classic Tween).
 */
export function filterSceneOf(json: unknown): Doc {
  const j = json as {
    library?: ExportedItem[];
    layers?: { name?: string; elements?: ExportedElement[] }[];
    keyframes?: { name?: string; frames: ExportedFrame[] }[];
    elements?: ExportedElement[];
  };
  const items = j.library ?? [];
  const ids = new Map(items.map((it, i) => [it.name, `sym-${i + 1}`]));
  const element = (e: ExportedElement): FrameElement | null => {
    if (e.type !== 'instance' || !e.symbol || !ids.has(e.symbol)) return null;
    const effect = colorEffectFromRef(e.colorEffect);
    const type = e.symbolType ?? 'graphic';
    const filters = (e.filters ?? []).map(filterFromRef);
    const blend = e.blendMode && isBlendMode(e.blendMode) && e.blendMode !== 'normal' ? (e.blendMode as Exclude<BlendMode, 'normal'>) : undefined;
    const m = e.matrix ?? [1, 0, 0, 1, 0, 0];
    const matrix: Matrix = { a: m[0]!, b: m[1]!, c: m[2]!, d: m[3]!, tx: m[4]!, ty: m[5]! };
    return {
      kind: 'group',
      shape: emptyShape(),
      elements: [],
      instance: {
        symbolId: ids.get(e.symbol)!,
        type,
        ...(effect ? { colorEffect: effect } : {}),
        ...(type !== 'graphic' && filters.length ? { filters } : {}),
        ...(type !== 'graphic' && blend ? { blendMode: blend } : {}),
      },
      ...(isIdentity(m) ? {} : { matrix }),
    };
  };
  const content = (list: readonly ExportedElement[]) => {
    const shape = list.find((e) => e.shape);
    return { shape: shape?.shape ? refAsShape(shape.shape) : emptyShape(), elements: list.flatMap((e) => element(e) ?? []) };
  };
  const library: SymbolItem[] = items.map((it, i) => {
    const key: Keyframe = { start: 0, duration: 1, tween: 'none', ...content(it.layers[0]?.elements ?? []) };
    return { id: `sym-${i + 1}`, name: it.name, symbolType: it.itemType, timeline: { name: it.name, layers: [{ ...createLayer(1), keyframes: [key] }] } };
  });
  const base = createDocument();
  const layerList: Layer[] = [];
  const source = j.keyframes?.length ? j.keyframes : (j.layers ?? [{ elements: j.elements ?? [] }]).map((l) => ({ name: l.name, frames: [{ frame: 1, duration: 1, elements: l.elements ?? [] } as ExportedFrame] }));
  source.forEach((l, i) => {
    const keyframes: Keyframe[] = l.frames.map((f) => ({
      start: f.frame - 1,
      duration: f.duration,
      tween: f.tweenType === 'motion' ? ('classic' as const) : ('none' as const),
      ...content(f.elements ?? []),
    }));
    layerList.push({ ...createLayer(i + 1), name: l.name ?? `Layer ${i + 1}`, keyframes });
  });
  const doc: Doc = { ...base, library, timelines: [{ ...base.timelines[0]!, layers: layerList }, ...base.timelines.slice(1)] };
  return resolveInstances(doc);
}
