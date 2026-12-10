// A cena de Classic Tween de um Classic Tween montada por API, refeita com as funções do core, para os
// testes que comparam o tween com o original. Só os testes usam este módulo.
// Símbolos da Library: Box (retângulo #3366cc 100×60 com o quadrado #ff0000 20×20 a 5 px do canto, registro em cima à esquerda), Box2 (oval #20a040 80×80) e
// Count (retângulo 60×60, o gráfico de cinco quadros do Sync: só a matriz importa aqui). Os keyframes de partida e de chegada saem de `frames` do JSON
// (matriz de `raw`, ponto `tp` e Color Effect lidos do F6) quando são instâncias; as cenas por passos (`via: 'prop'`) usam os passos
// `move`, `shape`, `group` e `dup`.

import type { Matrix } from './affine';
import { colorEffectFromRef, type RefColorEffect } from './colorEffectScenario';
import {
  blankKeyframe,
  createDocument,
  createLayer,
  withTweenPart,
  type ClassicRotate,
  type ClassicTweenOptions,
  type CustomEase,
  type EaseCurve,
  type Doc,
  type FrameContent,
  type FrameElement,
  type Keyframe,
  type SymbolItem,
} from './document';
import { mergeShapes, ovalShape, rectangleShape, emptyShape, translateShape } from './shape';
import { translateGroup } from './group';
import { resolveInstances } from './symbol';
import type { Point } from './geometry';

interface RefElement {
  type: string;
  raw?: string;
  symbol?: string;
  tp?: string;
  colorEffect?: RefColorEffect;
}
interface RefFrameProps {
  tweenEasing?: number;
  motionTweenRotate?: string;
  motionTweenRotateTimes?: number;
  motionTweenScale?: boolean;
  motionTweenSync?: boolean;
  motionTweenSnap?: boolean;
  hasCustomEase?: boolean;
  useSingleEaseCurve?: boolean;
  customEase?: Record<string, [number, number][]>;
}
export interface ClassicSceneJson {
  scene: { a?: unknown[][]; b?: unknown[][] | 'blank' | null; via?: string; sym?: string; hold?: number; lib?: boolean; ease?: number };
  end?: number;
  frames: Record<string, { elements: RefElement[] }>;
  created?: RefFrameProps;
  frameProps?: RefFrameProps;
}

const BOX_FILL = '#3366cc';

/** A Library das cenas, na ordem do JSON (Box, Box2, ...). */
function library(): SymbolItem[] {
  const box = mergeShapes(rectangleShape({ left: 0, top: 0, right: 100, bottom: 60 }, { color: BOX_FILL }, null), rectangleShape({ left: 5, top: 5, right: 25, bottom: 25 }, { color: '#ff0000' }, null));
  const shapes: [string, ReturnType<typeof rectangleShape>][] = [
    ['Box', box],
    ['Box2', ovalShape({ left: 0, top: 0, right: 80, bottom: 80 }, { color: '#20a040' }, null)],
    ['Count', rectangleShape({ left: 0, top: 0, right: 60, bottom: 60 }, { color: '#cc3333' }, null)],
  ];
  return shapes.map(([name, shape], i) => ({
    id: `sym-${i + 1}`,
    name,
    symbolType: 'graphic' as const,
    timeline: { name, layers: [{ ...createLayer(1), keyframes: [{ start: 0, duration: 1, tween: 'none' as const, shape, elements: [] }] }] },
  }));
}

const idOf = (name: string): string => `sym-${['Box', 'Box2', 'Count'].indexOf(name) + 1}`;

const numbers = (s: string): number[] => s.trim().split(/\s+/).map(Number);

/** A instância de um elemento do F6: matriz de `raw` (a–d em 16.16, tx e ty em px), ponto `tp` e efeito de cor. */
function instanceOf(e: RefElement): FrameElement {
  const m = numbers(e.raw!);
  const matrix: Matrix = { a: m[4]!, b: m[5]!, c: m[6]!, d: m[7]!, tx: m[8]!, ty: m[9]! };
  const identity = matrix.a === 1 && matrix.b === 0 && matrix.c === 0 && matrix.d === 1 && matrix.tx === 0 && matrix.ty === 0;
  const effect = colorEffectFromRef(e.colorEffect);
  const tp = numbers(e.tp ?? '0 0');
  return {
    kind: 'group',
    shape: emptyShape(),
    elements: [],
    instance: { symbolId: idOf(e.symbol ?? 'Box'), type: 'graphic', ...(effect ? { colorEffect: effect } : {}) },
    ...(identity ? {} : { matrix }),
    pivot: [tp[0]!, tp[1]!] as Point,
  };
}

/** A Box em (100, 100) com o ponto de transformação no centro, como o script a coloca. */
function baseBox(name = 'Box'): FrameElement {
  return {
    kind: 'group',
    shape: emptyShape(),
    elements: [],
    instance: { symbolId: idOf(name), type: 'graphic' },
    matrix: { a: 1, b: 0, c: 0, d: 1, tx: 100, ty: 100 },
    pivot: name === 'Count' ? [30, 30] : [50, 30],
  };
}

/** Os passos `move`, `shape`, `group` e `dup` aplicados ao conteúdo (todo o conteúdo está selecionado, como no script). */
function applySteps(content: FrameContent, steps: readonly unknown[][]): FrameContent {
  let c = content;
  for (const s of steps) {
    if (s[0] === 'move') c = { shape: translateShape(c.shape, s[1] as number, s[2] as number), elements: c.elements.map((e) => translateGroup(e, s[1] as number, s[2] as number)) };
    else if (s[0] === 'shape') c = { shape: ovalShape({ left: 120, top: 100, right: 220, bottom: 170 }, { color: '#ff9900' }, { color: '#000000', thickness: 1 }), elements: [] };
    else if (s[0] === 'group') c = { shape: emptyShape(), elements: [{ kind: 'group', shape: c.shape, elements: c.elements }] };
    // O Duplicate do original põe a cópia a (−10, −10) do original e o script a anda por (dx, dy): ct-conv-two (caixa 90 100 110 130).
    else if (s[0] === 'dup') c = { ...c, elements: [...c.elements, translateGroup(c.elements.at(-1)!, (s[1] as number) - 10, (s[2] as number) - 10)] };
  }
  return c;
}

const ROTATE: Record<string, ClassicRotate> = { none: 'none', auto: 'auto', clockwise: 'cw', 'counter-clockwise': 'ccw', cw: 'cw', ccw: 'ccw' };

/** As opções do `frameProps` do JSON (o que o original leu depois de montar a cena). */
export function classicOptionsOfRef(p: RefFrameProps | undefined): { ease: number; options: ClassicTweenOptions } {
  const curves = p?.hasCustomEase && p.customEase ? p.customEase : null;
  const customEase: CustomEase | undefined = curves
    ? { single: p!.useSingleEaseCurve !== false, curves: Object.fromEntries(Object.entries(curves).map(([k, v]) => [k, v as EaseCurve])) }
    : undefined;
  return {
    ease: p?.tweenEasing ?? 0,
    options: {
      rotate: ROTATE[p?.motionTweenRotate ?? 'auto'] ?? 'auto',
      times: p?.motionTweenRotateTimes ?? 0,
      scale: p?.motionTweenScale ?? true,
      sync: p?.motionTweenSync ?? true,
      snap: p?.motionTweenSnap ?? true,
      ...(customEase ? { customEase } : {}),
    },
  };
}

export interface ClassicScene {
  doc: Doc;
  /** O quadro (a partir de 0) do keyframe de chegada. */
  end: number;
}

/**
 * O documento da cena: uma camada, keyframe 1 com a partida e o de chegada em `end` (vazio se `b` = 'blank', ausente se `b` = null, mais `hold` quadros
 * depois), com o Classic Tween do trecho de fábrica e as opções do `frameProps` (`tween: false` deixa o trecho sem tween: o teste chama o
 * createClassicTween de verdade).
 */
export function classicSceneOf(json: unknown, o: { tween?: boolean } = {}): ClassicScene {
  const j = json as ClassicSceneJson;
  const end = j.end ?? 20;
  const scene = j.scene;
  const byRaw = !scene.via && !scene.lib;
  const startBox = baseBox(scene.sym ?? 'Box');
  const first = j.frames['1']?.elements ?? [];
  const last = j.frames[String(end)]?.elements ?? [];

  const startContent: FrameContent = byRaw && first.every((e) => e.type === 'instance') && first.length > 0 ? { shape: emptyShape(), elements: first.map(instanceOf) } : applySteps({ shape: emptyShape(), elements: [startBox] }, (scene.a ?? []) as unknown[][]);
  let endContent: FrameContent | null;
  if (scene.b === null) endContent = null;
  else if (scene.b === 'blank') endContent = { shape: emptyShape(), elements: [] };
  else if (byRaw && last.length > 0 && last.every((e) => e.type === 'instance')) endContent = { shape: emptyShape(), elements: last.map(instanceOf) };
  else endContent = applySteps(startContent, (scene.b ?? []) as unknown[][]);

  const { ease, options } = classicOptionsOfRef(j.frameProps ?? j.created);
  const tween = o.tween !== false;
  const startKey: Keyframe = withTweenPart(
    { start: 0, duration: endContent ? end - 1 : end, tween: 'none', shape: startContent.shape, elements: [...startContent.elements] },
    tween ? { tween: 'classic', ease, classic: options } : null,
  );
  const keys: Keyframe[] = [startKey];
  if (endContent) {
    const blank = endContent.shape.edges.length === 0 && endContent.elements.length === 0;
    keys.push(blank ? blankKeyframe(end - 1, 1 + (scene.hold ?? 0)) : { start: end - 1, duration: 1 + (scene.hold ?? 0), tween: 'none', shape: endContent.shape, elements: [...endContent.elements] });
  }
  const base = createDocument();
  const timeline = { ...base.timelines[0]!, layers: [{ ...createLayer(1), keyframes: keys }] };
  const doc: Doc = resolveInstances({ ...base, timelines: [timeline], library: library() });
  return { doc, end: end - 1 };
}
