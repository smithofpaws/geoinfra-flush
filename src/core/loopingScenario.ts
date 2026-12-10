// As cenas refeitas com as funções do core, para os testes que comparam o Looping e o Button com
// o original e a fixture do e2e. O export do original traz só as caixas (`raw`); o preenchimento
// de cada bloco vem das cores do roteiro (`colors`, a cor k é a do quadro k do símbolo Num). Só os testes e a fixture usam este módulo.

import type { Matrix } from './affine';
import {
  blankKeyframe,
  createDocument,
  createLayer,
  type Doc,
  type FrameElement,
  type InstanceRef,
  type Keyframe,
  type Layer,
  type SymbolItem,
  type SymbolType,
} from './document';
import { emptyShape, mergeShapes, rectangleShape, type Shape } from './shape';
import { resolveInstances } from './symbol';

/** Cores dos símbolos de botão (o export não traz o preenchimento): Up vermelho, Over verde, Down azul, Hit preto. */
const STATES = ['#ff0000', '#00c000', '#0000ff', '#000000'] as const;
export const LOOPING_BUTTON_COLORS: Readonly<Record<string, readonly (string | null)[]>> = {
  Btn: STATES,
  BtnNoDown: STATES,
  BtnHitBlank: STATES,
  BtnUp: STATES,
};
/** A barra do símbolo Lay. */
const BAR_COLOR = '#999999';

interface JsonElement {
  type: string;
  raw?: string;
  symbol?: string;
  symbolType?: string;
  loop?: string;
  firstFrame?: number;
  buttonTracking?: string;
}
interface JsonKeyframe {
  start: number;
  duration: number;
  elements: JsonElement[];
  tweenType?: string;
}
interface JsonLayer {
  name: string;
  keyframes: JsonKeyframe[];
}
interface JsonSymbol {
  name: string;
  itemType: SymbolType;
  layers: JsonLayer[];
}
interface JsonScene {
  colors: string[];
  keyframes: JsonKeyframe[];
  symbols: JsonSymbol[];
}

const nums = (raw: string): number[] => raw.split(/\s+/).map(Number);

/** Uma instância do símbolo `id` com a matriz de `raw` (left top width height a b c d tx ty), o tipo, o Looping e o Tracking do export. */
function instanceOf(el: JsonElement, ids: ReadonlyMap<string, string>): FrameElement {
  const [, , , , a, b, c, d, tx, ty] = nums(el.raw!) as [number, number, number, number, number, number, number, number, number, number];
  const matrix: Matrix = { a, b, c, d, tx, ty };
  const identity = a === 1 && b === 0 && c === 0 && d === 1 && tx === 0 && ty === 0;
  const instance: InstanceRef = {
    symbolId: ids.get(el.symbol!)!,
    type: (el.symbolType as SymbolType) ?? 'graphic',
    ...(el.loop === 'play once' ? { loop: 'playOnce' as const } : el.loop === 'single frame' ? { loop: 'singleFrame' as const } : {}),
    ...(el.firstFrame ? { firstFrame: el.firstFrame } : {}),
    ...(el.buttonTracking === 'menu' ? { tracking: 'menuItem' as const } : {}),
  };
  return { kind: 'group', shape: emptyShape(), elements: [], instance, ...(identity ? {} : { matrix }) };
}

/** O keyframe do JSON: as formas viram retângulos da caixa de `raw` na cor dada, as instâncias vão para `elements`. */
function keyframeOf(k: JsonKeyframe, ids: ReadonlyMap<string, string>, color: string | null): Keyframe {
  let shape: Shape = emptyShape();
  const elements: FrameElement[] = [];
  for (const el of k.elements) {
    if (el.type === 'instance') elements.push(instanceOf(el, ids));
    else if (el.type === 'shape' && color) {
      const [left, top, w, h] = nums(el.raw!) as [number, number, number, number];
      shape = mergeShapes(shape, rectangleShape({ left, top, right: left + w, bottom: top + h }, { color }, null));
    }
  }
  return { start: k.start - 1, duration: k.duration, tween: k.tweenType === 'motion' ? 'classic' : 'none', shape, elements };
}

/** Os keyframes de uma camada sem buracos (o JSON só lista os que existem). */
function filled(keys: Keyframe[]): Keyframe[] {
  const out: Keyframe[] = [];
  for (const k of keys) {
    const end = out.at(-1) ? out.at(-1)!.start + out.at(-1)!.duration : 0;
    if (k.start > end) out.push(blankKeyframe(end, k.start - end));
    out.push(k);
  }
  return out.length ? out : [blankKeyframe(0)];
}

/**
 * O documento de um export (`keyframes`, `symbols`, `colors`): cada símbolo com as camadas e keyframes dele; cada `shape` vira o
 * retângulo da caixa de `raw` sem traço, na cor do quadro (Num e os blocos do Lay: colors[k]; a barra do Lay: #999999; botões: LOOPING_BUTTON_COLORS);
 * `instance` vira a instância do símbolo pelo nome, com a matriz de `raw`, o tipo de `symbolType`, `loop` e `firstFrame`, e `buttonTracking`. Keyframe
 * com `tweenType: 'motion'` → Classic Tween de fábrica. Depois resolveInstances.
 */
export function loopingSceneOf(json: unknown, opts: { frameRate?: number } = {}): Doc {
  const scene = json as JsonScene;
  const ids = new Map(scene.symbols.map((s, i) => [s.name, `sym-${i + 1}`]));
  const library: SymbolItem[] = scene.symbols.map((s) => ({
    id: ids.get(s.name)!,
    name: s.name,
    symbolType: s.itemType,
    timeline: {
      name: s.name,
      layers: s.layers.map((l, i): Layer => ({
        ...createLayer(i + 1),
        name: l.name,
        keyframes: filled(
          l.keyframes.map((k) => {
            const color = LOOPING_BUTTON_COLORS[s.name] ? (LOOPING_BUTTON_COLORS[s.name]![k.start - 1] ?? null) : l.name === 'bar' ? BAR_COLOR : (scene.colors[k.start - 1] ?? null);
            return keyframeOf(k, ids, color);
          }),
        ),
      })),
    },
  }));
  const base = createDocument('looping');
  const layer: Layer = { ...base.timelines[0]!.layers[0]!, keyframes: filled(scene.keyframes.map((k) => keyframeOf(k, ids, null))) };
  const doc: Doc = {
    ...base,
    ...(opts.frameRate ? { frameRate: opts.frameRate } : {}),
    timelines: [{ ...base.timelines[0]!, layers: [layer] }],
    library,
  };
  return resolveInstances(doc);
}
