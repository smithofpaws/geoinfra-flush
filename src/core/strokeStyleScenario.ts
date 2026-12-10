// As cenas do (`sty-*`, montadas por) refeitas no Flush: os passos
// do JSON viram formas fundidas por mergeShapes (retas, polilinhas, retângulos e ovais só de traço) ou elementos com a matriz que o original
// exportou. Servem aos testes.

import type { GroupElement, FrameContent } from './document';
import { refAsShape, type RefElement } from './refCompare';
import type { Point } from './geometry';
import { roughParamsFromJsfl } from './roughParams';
import { HAIRLINE_THICKNESS, lineShape, mergeShapes, ovalShape, rectangleShape, withStrokeStyle, type CapType, type JoinType, type Shape, type Stroke, type StrokePattern, type StrokeScale } from './shape';

/** O traço de um passo do original: { style: 'solid'|'dashed'|'dotted'|'hairline', t, d1, d2, dot, sharp, scale, hint, cap, join, color }. */
export interface StyleSpec {
  style: 'solid' | 'dashed' | 'dotted' | 'hairline' | 'ragged' | 'stipple' | 'hatched';
  t: number;
  d1?: number;
  d2?: number;
  dot?: number;
  sharp?: boolean;
  scale?: StrokeScale;
  hint?: boolean;
  cap?: CapType;
  join?: JoinType;
  color?: string;
  /** Os parâmetros do passo rsh-* em texto do original (pattern, waveHeight, dotSize, hatchThickness...). */
  p?: Readonly<Record<string, string>>;
}

function specPattern(spec: StyleSpec): StrokePattern | null {
  switch (spec.style) {
    case 'dashed':
      return { kind: 'dashed', dash: spec.d1 ?? 6, gap: spec.d2 ?? 6 };
    case 'dotted':
      return { kind: 'dotted', space: spec.dot ?? 3 };
    case 'ragged':
    case 'stipple':
    case 'hatched':
      return { kind: spec.style, ...roughParamsFromJsfl(spec.style, spec.p ?? {}) } as StrokePattern;
    default:
      return null;
  }
}

/** O traço do passo como o nosso Stroke (normalizado). O Hairline é o Solid de 1 twip, qualquer que seja `t`. */
export function styleSpecStroke(spec: StyleSpec): Stroke {
  const base: Stroke = {
    color: spec.color ?? '#000000',
    thickness: spec.style === 'hairline' ? HAIRLINE_THICKNESS : spec.t,
    ...(spec.cap ? { cap: spec.cap } : {}),
    ...(spec.join ? { join: spec.join } : {}),
  };
  return withStrokeStyle(base, {
    pattern: specPattern(spec),
    sharpCorners: !!spec.sharp,
    scale: spec.scale ?? 'normal',
    hinting: !!spec.hint,
  });
}

export type StyleSceneStep =
  | ['line', [Point, Point], StyleSpec]
  | ['poly', Point[], StyleSpec]
  | ['rect' | 'oval', [number, number, number, number], StyleSpec]
  | ['curve', Point[], StyleSpec]
  | ['fig', 'group' | 'dobj' | 'symbol' | 'raw', [number, number, number, number], StyleSpec, number, number, number, [number, number]?];

const rectOf = ([left, top, right, bottom]: readonly [number, number, number, number]) => ({ left, top, right, bottom });

/** Uma forma só de traço por passo (retas, polilinhas, retângulos e ovais); `curve` e `fig` ficam de fora. */
function stepShape(step: StyleSceneStep): Shape | null {
  switch (step[0]) {
    case 'line':
      return lineShape(step[1][0], step[1][1], styleSpecStroke(step[2]));
    case 'poly':
      return step[1].slice(1).reduce<Shape>((acc, p, i) => mergeShapes(acc, lineShape(step[1][i]!, p, styleSpecStroke(step[2]))), { edges: [] });
    case 'rect':
      return rectangleShape(rectOf(step[1]), null, styleSpecStroke(step[2]));
    case 'oval':
      return ovalShape(rectOf(step[1]), null, styleSpecStroke(step[2]));
    default:
      return null;
  }
}

/** As retas, polilinhas, retângulos e ovais sem preenchimento fundidos em ordem por mergeShapes ('curve' e 'fig' ficam de fora). */
export function buildStyleScene(steps: readonly StyleSceneStep[]): Shape {
  return steps.reduce<Shape>((acc, step) => {
    const shape = stepShape(step);
    return shape ? mergeShapes(acc, shape) : acc;
  }, { edges: [] });
}

/**
 * A cena dos `fig`: cada figura é o retângulo sem preenchimento do passo com o traço dele, posto com a matriz que o original
 * exportou para o elemento: grupo e instância com o retângulo centrado na origem (a matriz leva o centro de volta), Drawing Object com o
 * retângulo no lugar (`drawingObject`); a instância é de um símbolo gráfico de mentira (`placedElement` não consulta a Library); 'raw' vem
 * da forma solta (as figuras 'raw' fundidas). Os elementos exportados são, na ordem: a forma solta e um por figura que não é 'raw'.
 */
export function styleFigureContent(json: { steps: readonly StyleSceneStep[]; elements: readonly RefElement[] }, looseMode: 'steps' | 'export' = 'steps'): FrameContent {
  let loose: Shape = { edges: [] };
  // O desenho solto é o exportado pelo original (retas com alfa e gradiente, figuras 'raw'): refAsShape do 1º elemento.
  const exported = looseMode === 'export' && json.elements[0]?.shape;
  if (exported) loose = refAsShape(exported);
  const matrices = json.elements.slice(1).map((e) => e.matrix);
  let next = 0;
  const elements: GroupElement[] = [];
  for (const step of json.steps) {
    if (step[0] !== 'fig') continue;
    const [, kind, rect, spec] = step;
    const stroke = styleSpecStroke(spec);
    if (kind === 'raw') {
      if (!exported) loose = mergeShapes(loose, rectangleShape(rectOf(rect), null, stroke));
      continue;
    }
    const m = matrices[next++];
    const local = kind === 'dobj' ? rect : ([-(rect[2] - rect[0]) / 2, -(rect[3] - rect[1]) / 2, (rect[2] - rect[0]) / 2, (rect[3] - rect[1]) / 2] as const);
    elements.push({
      kind: 'group',
      shape: rectangleShape(rectOf(local), null, stroke),
      elements: [],
      ...(kind === 'dobj' ? { drawingObject: true as const } : {}),
      ...(kind === 'symbol' ? { instance: { symbolId: 'sty-fake', type: 'graphic' as const } } : {}),
      ...(m ? { matrix: { a: m[0]!, b: m[1]!, c: m[2]!, d: m[3]!, tx: m[4]!, ty: m[5]! } } : {}),
    });
  }
  return { shape: loose, elements };
}
