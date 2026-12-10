// A cena de Classic Tween com camada guia montada por API, refeita
// com as funções do core, para os testes que comparam o tween com o original. Só os testes usam este
// módulo. Símbolo da Library: Car (corpo #3366cc 0,0–40,20 com o nariz #ff0000 30,6–38,14, sem traço, registro em cima à esquerda).

import type { Matrix } from './affine';
import { classicOptionsOfRef } from './classicTweenScenario';
import {
  blankKeyframe,
  createDocument,
  createLayer,
  withTweenPart,
  type Doc,
  type FrameElement,
  type Keyframe,
  type Layer,
  type SymbolItem,
} from './document';
import type { Edge } from './shape';
import { emptyShape, mergeShapes, ovalShape, rectangleShape, type Shape } from './shape';
import { resolveInstances } from './symbol';
import type { Point, Segment } from './geometry';

/** Uma entrada (scenes[nome]). */
export interface GuideSceneJson {
  scene: { path?: unknown[]; a?: [number, number]; b?: [number, number]; guide?: 'motion' | 'plain' | 'none'; guideBlank?: number; kind?: 'shape'; end?: number; orient?: boolean };
  end: number;
  frameProps: {
    tweenEasing?: number;
    motionTweenRotate?: string;
    motionTweenRotateTimes?: number;
    motionTweenScale?: boolean;
    motionTweenSync?: boolean;
    motionTweenSnap?: boolean;
    motionTweenOrientToPath?: boolean;
  };
  layers: { name: string; layerType: string; parent: string | null; visible: boolean; locked: boolean }[];
  keyElements: { start: { type: string; raw: string; tp?: string }[]; end: { type: string; raw: string; tp?: string }[] };
  guideEdges: { points: [number, number][]; stroke: boolean }[];
  frames: { matrix: number[]; tp?: [number, number] }[];
}

const STROKE = { color: '#000000', thickness: 1 };
const CAR_ID = 'sym-car';

function library(): SymbolItem[] {
  const car = mergeShapes(rectangleShape({ left: 0, top: 0, right: 40, bottom: 20 }, { color: '#3366cc' }, null), rectangleShape({ left: 30, top: 6, right: 38, bottom: 14 }, { color: '#ff0000' }, null));
  return [
    {
      id: CAR_ID,
      name: 'Car',
      symbolType: 'graphic',
      timeline: { name: 'Car', layers: [{ ...createLayer(1), keyframes: [{ start: 0, duration: 1, tween: 'none', shape: car, elements: [] }] }] },
    },
  ];
}

const numbers = (s: string): number[] => s.trim().split(/\s+/).map(Number);

/** A instância de um elemento do F6: matriz de `raw` (a–d, tx e ty em px) e o ponto `tp`. */
function carOf(e: { raw: string; tp?: string }): FrameElement {
  const m = numbers(e.raw);
  const matrix: Matrix = { a: m[4]!, b: m[5]!, c: m[6]!, d: m[7]!, tx: m[8]!, ty: m[9]! };
  const tp = numbers(e.tp ?? '20 10');
  return { kind: 'group', shape: emptyShape(), elements: [], instance: { symbolId: CAR_ID, type: 'graphic' }, matrix, pivot: [tp[0]!, tp[1]!] as Point };
}

/** As arestas do guia como o original as deu: três pontos (começo, controle, fim); o controle no meio exato = reta. */
function guideShape(edges: GuideSceneJson['guideEdges']): Shape {
  return {
    edges: edges.map((e): Edge => {
      const [a, c, b] = e.points as unknown as [Point, Point, Point];
      const line = Math.abs(c[0] - (a[0] + b[0]) / 2) < 0.006 && Math.abs(c[1] - (a[1] + b[1]) / 2) < 0.006;
      const seg: Segment = { a, c: line ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] : c, b, line };
      return { seg, left: null, right: null, stroke: e.stroke ? STROKE : null };
    }),
  };
}

/**
 * A cena no Flush: a Library com o Car; as linhas de `layers` (tipo, vínculo pelo nome, olho, cadeado); a guia com um keyframe de `end` quadros cuja
 * forma tem as `guideEdges` (e o keyframe vazio de `guideBlank`, 1 a partir do quadro dele); a camada da instância com a partida de `keyElements.start`
 * no quadro 0 e a chegada de `end` em end − 1, Classic Tween com as opções de `frameProps` (Orient incluso). `kind: 'shape'`: o Shape Tween entre uma
 * forma e outra no lugar do Classic Tween (a guia é ignorada).
 */
export function guideSceneOf(json: GuideSceneJson): Doc {
  const end = json.end;
  const ids = new Map(json.layers.map((l, i) => [l.name, `layer-${i + 1}`]));
  const { ease, options } = classicOptionsOfRef(json.frameProps);
  const classic = { ...options, ...(json.frameProps.motionTweenOrientToPath ? { orient: true as const } : {}) };
  const shapeKind = json.scene.kind === 'shape';
  const layers: Layer[] = json.layers.map((l, i) => {
    const base: Layer = {
      ...createLayer(json.layers.length - i),
      id: ids.get(l.name)!,
      name: l.name,
      layerType: l.layerType as Layer['layerType'],
      parentId: l.parent === null ? null : (ids.get(l.parent) ?? null),
      visible: l.visible,
      locked: l.locked,
    };
    // A instância está na última linha (guiada, normal sob a guia comum ou única); as de cima desenham o guia.
    if (i < json.layers.length - 1) {
      const blankAt = json.scene.guideBlank;
      const shape = guideShape(json.guideEdges);
      const keys: Keyframe[] =
        blankAt && blankAt > 1
          ? [{ ...blankKeyframe(0, blankAt - 1), shape }, blankKeyframe(blankAt - 1, end - blankAt + 1)]
          : [{ ...blankKeyframe(0, end), shape }];
      return { ...base, keyframes: keys };
    }
    const start = shapeKind
      ? ovalShape({ left: 80, top: 100, right: 200, bottom: 200 }, { color: '#3366cc' }, null)
      : emptyShape();
    const finish = shapeKind ? rectangleShape({ left: 430, top: 90, right: 470, bottom: 110 }, { color: '#3366cc' }, null) : emptyShape();
    const startKey: Keyframe = withTweenPart(
      {
        start: 0,
        duration: end - 1,
        tween: 'none',
        shape: start,
        elements: shapeKind ? [] : json.keyElements.start.filter((e) => e.type === 'instance').map(carOf),
      },
      shapeKind ? { tween: 'shape' } : { tween: 'classic', ease, classic },
    );
    const endKey: Keyframe = { start: end - 1, duration: 1, tween: 'none', shape: finish, elements: shapeKind ? [] : json.keyElements.end.filter((e) => e.type === 'instance').map(carOf) };
    return { ...base, keyframes: [startKey, endKey] };
  });
  return resolveInstances({ ...createDocument(), timelines: [{ name: 'Scene 1', layers }], library: library() });
}
