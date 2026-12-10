// Cenários de referência montados com as funções do core: a
// mesma sequência de desenhos e seleções refeita no Flush, para comparar com o original.
import { rotateAbout, scaleAbout, type Matrix } from './affine';
import { setPivot, transformSelection, transformView } from './freeTransform';
import type { Point } from './geometry';
import {
  commitSelection,
  deleteSelection,
  floatingAtOffset,
  lift,
  marqueeSelect,
  moveSelection,
  noParts,
  partsAt,
  selectAll,
  toggleParts,
  type LiftedSelection,
} from './selection';
import { emptyShape, lineShape, mergeShapes, ovalShape, rectangleShape, shapeBounds, type CapType, type JoinType, type Rect, type Shape, type Stroke } from './shape';

/** Traço de um cenário: só a cor (espessura 1) ou o traço completo. */
export type ScenarioStroke = string | { color: string; thickness: number; cap: CapType; join: JoinType; miter: number };

/** Onde fica o ponto parado de um passo do original (omitido = o ponto de transformação). */
export type ScenarioWhere = 'top left' | 'bottom left' | 'bottom center';

export type ScenarioStep =
  | ['rect' | 'oval', Rect, string | null, ScenarioStroke | null]
  | ['line', [Point, Point], null, ScenarioStroke]
  | ['click' | 'shiftclick' | 'dblclick', Point]
  | ['marquee', Rect]
  | ['move', Point]
  | ['delete']
  | ['deselect']
  // Passos (API do original: selectAll, scaleSelection, rotateSelection...).
  | ['selectall']
  | ['scale', number, number, ScenarioWhere?]
  | ['rotate', number, ScenarioWhere?]
  | ['skew', number, number, ScenarioWhere?]
  | ['pivot', number, number];

/** Tolerância de clique em pixels do palco, a 100% de zoom. */
const CLICK_TOLERANCE = 2;

/** A forma que um passo 'rect', 'oval' ou 'line' desenha (antes de fundir com o que já existe). */
export function stepShape(step: Extract<ScenarioStep, { 0: 'rect' | 'oval' | 'line' }>): Shape {
  const spec = step[3];
  const stroke: Stroke | null =
    typeof spec === 'string'
      ? { color: spec, thickness: 1 }
      : spec && { color: spec.color, thickness: spec.thickness, cap: spec.cap, join: spec.join, miterLimit: spec.miter };
  if (step[0] === 'line') return lineShape(step[1][0], step[1][1], stroke!);
  const fill = step[2] ? { color: step[2] } : null;
  return (step[0] === 'rect' ? rectangleShape : ovalShape)(step[1], fill, stroke);
}

/** O canto da caixa sem traço (limites da geometria) que o original usa como ponto parado, ou o ponto de transformação. */
function anchorOf(sel: LiftedSelection, where: ScenarioWhere | undefined): Point {
  const bounds = shapeBounds(floatingAtOffset(sel));
  if (!where || !bounds) return transformView(sel).pivot;
  if (where === 'top left') return [bounds.minX, bounds.minY];
  if (where === 'bottom left') return [bounds.minX, bounds.maxY];
  return [(bounds.minX + bounds.maxX) / 2, bounds.maxY];
}

/** Inclinação do original: x' = x + tan(ax)·(âncora.y − y), y' = y + tan(ay)·(âncora.x − x) (confere com js-oval-skew-20). */
function skewAbout(origin: Point, xDegrees: number, yDegrees: number): Matrix {
  const tx = Math.tan((xDegrees * Math.PI) / 180);
  const ty = Math.tan((yDegrees * Math.PI) / 180);
  return { a: 1, b: -ty, c: -tx, d: 1, tx: tx * origin[1], ty: ty * origin[0] };
}

export function buildScenario(steps: ScenarioStep[]): Shape {
  let shape = emptyShape();
  let selection: LiftedSelection | null = null;
  const deselect = () => {
    if (selection) shape = commitSelection(selection);
    selection = null;
  };

  for (const step of steps) {
    switch (step[0]) {
      case 'rect':
      case 'oval':
      case 'line': {
        deselect();
        shape = mergeShapes(shape, stepShape(step));
        break;
      }
      case 'click':
      case 'dblclick': {
        deselect();
        const parts = partsAt(shape, step[1], CLICK_TOLERANCE, step[0] === 'dblclick');
        if (parts) selection = lift(shape, parts);
        break;
      }
      case 'shiftclick': {
        const current: LiftedSelection | null = selection;
        const base = current ? current.original : shape;
        const parts = partsAt(base, step[1], CLICK_TOLERANCE, false);
        if (parts) selection = lift(base, toggleParts(current?.parts ?? noParts(), parts));
        break;
      }
      case 'marquee':
        deselect();
        selection = marqueeSelect(shape, step[1]);
        break;
      case 'move':
        if (selection) selection = moveSelection(selection, step[1][0], step[1][1]);
        break;
      case 'delete':
        if (selection) shape = deleteSelection(selection);
        selection = null;
        break;
      case 'deselect':
        deselect();
        break;
      case 'selectall':
        deselect();
        if (shape.edges.length) selection = selectAll(shape);
        break;
      case 'scale':
        if (selection) {
          const at = anchorOf(selection, step[3]);
          selection = transformSelection(selection, scaleAbout(at, step[1], step[2]));
        }
        break;
      case 'rotate':
        if (selection) selection = transformSelection(selection, rotateAbout(anchorOf(selection, step[2]), step[1]));
        break;
      case 'skew':
        if (selection) selection = transformSelection(selection, skewAbout(anchorOf(selection, step[3]), step[1], step[2]));
        break;
      case 'pivot':
        if (selection) selection = setPivot(selection, [step[1], step[2]]);
        break;
    }
  }
  deselect();
  return shape;
}

/**
 * Os pontos pelos quais o mouse de verdade passou num `path`: o os roteiro de ações anda em pixels inteiros de tela, a
 * cada ~4 px, com a parte da diferença truncada (`a + (b - a) * k / n` em inteiros). A varredura da Eraser segue
 * esse caminho quebrado, não a reta entre os extremos.
 */
export function driverPath(points: readonly Point[]): Point[] {
  // O ruído de ponto flutuante de pontos com o desvio de 1 twip do mouse (299,95 − 309,95 = −9,999999999999943) não pode virar um pixel a menos no truncamento.
  const step = (delta: number, k: number, n: number) => Math.trunc(Math.round(((delta * k) / n) * 1e6) / 1e6);
  const out: Point[] = [points[0]!];
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1]!, points[i]!];
    const n = Math.max(1, Math.floor(Math.hypot(b[0] - a[0], b[1] - a[1]) / 4));
    for (let k = 1; k <= n; k++) out.push([a[0] + step(b[0] - a[0], k, n), a[1] + step(b[1] - a[1], k, n)]);
  }
  return out;
}
