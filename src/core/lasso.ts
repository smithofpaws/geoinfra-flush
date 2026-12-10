// Ferramenta Lasso: o laço livre, o Polygon Mode e os trechos retos com Alt (uma máquina de estados pura),
// o corte da forma pelo contorno e o fim do arraste da seleção. A interface só traduz ponteiro e teclado em
// entradas daqui. Comportamentos como o original.

import { simplifyPath } from './freehand';
import { lineSeg, quantize, quantizeHalfTwip, samePoint, type Point, type Segment } from './geometry';
import { commitSelection, cutSelect, isEmptyParts, type LiftedSelection } from './selection';
import type { Shape } from './shape';

/** Cor do contorno já traçado. O elástico é desenhado invertido. */
export const LASSO_PATH_COLOR = '#000000';

/** Distância, em pixels de tela, que o mouse precisa passar (em x ou em y) para o aperto virar arraste da seleção. */
export const LASSO_DRAG_THRESHOLD_PX = 2;

export interface LassoGesture {
  /** Vértices e pontos do caminho até agora, em coordenadas do documento (sem arredondar). */
  points: readonly Point[];
  /** Onde o mouse está: ponta do elástico. */
  cursor: Point;
  /**
   * 'free': botão apertado, traçando livre. 'straight': trechos retos (Polygon Mode, ou Alt depois de
   * soltar o botão), elástico até `cursor`. 'closing': Alt solto com o botão apertado; o último vértice já
   * entrou, o movimento é ignorado e fecha ao soltar o botão.
   */
  phase: 'free' | 'straight' | 'closing';
  /** Polygon Mode: só o duplo clique fecha. false = laço livre (na fase reta, soltar o Alt fecha). */
  polygon: boolean;
  /** Botão apertado agora. */
  button: boolean;
}

export type LassoInput =
  | { kind: 'down'; p: Point }
  | { kind: 'move'; p: Point; alt: boolean }
  | { kind: 'up'; p: Point; alt: boolean }
  | { kind: 'double'; p: Point }
  | { kind: 'altUp' };

/** Laço em andamento, ou fechado com os pontos do contorno (sem a reta de volta, que é implícita). */
export type LassoStep = { gesture: LassoGesture } | { closed: readonly Point[] };

/** Primeiro aperto: laço livre (botão apertado, fase 'free') ou Polygon Mode (vértice p, fase 'straight'). */
export function startLasso(p: Point, polygonMode: boolean): LassoGesture {
  return { points: [p], cursor: p, phase: polygonMode ? 'straight' : 'free', polygon: polygonMode, button: true };
}

/** Acrescenta p, a menos que seja o mesmo ponto do último (o duplo clique repete o vértice do aperto). */
const withPoint = (points: readonly Point[], p: Point): readonly Point[] => (points.length && samePoint(points.at(-1)!, p) ? points : [...points, p]);

/**
 * Uma entrada do ponteiro ou do teclado. Regras:
 * - free: move acrescenta p; soltar sem Alt fecha com points + p; soltar com Alt passa a trechos retos
 *   (p entra se for novo). Alt apertado, ou solto com o botão apertado, não muda nada.
 * - straight: apertar acrescenta p; mover só leva o elástico; soltar o botão não acrescenta nada; o duplo
 *   clique acrescenta p e fecha. Sem Polygon Mode, soltar o Alt (altUp, ou move/up sem Alt, que é o keyup
 *   que não chegou) acrescenta o ponto do mouse e fecha, ou espera o botão soltar se ele está apertado.
 * - closing: move ignorado; soltar o botão fecha.
 * Puro: não muta `g`.
 */
export function lassoInput(g: LassoGesture, input: LassoInput): LassoStep {
  if (g.phase === 'free') {
    if (input.kind === 'move') return { gesture: { ...g, points: withPoint(g.points, input.p), cursor: input.p } };
    if (input.kind === 'up') {
      const points = withPoint(g.points, input.p);
      if (!input.alt) return { closed: points };
      return { gesture: { ...g, points, cursor: input.p, phase: 'straight', button: false } };
    }
    return { gesture: { ...g } };
  }
  if (g.phase === 'closing') {
    if (input.kind === 'up') return { closed: g.points };
    return { gesture: { ...g } };
  }
  // straight: o Alt solto fecha o laço sem Polygon Mode.
  const altReleased = !g.polygon && (input.kind === 'altUp' || ((input.kind === 'move' || input.kind === 'up') && !input.alt));
  if (altReleased) {
    const at = input.kind === 'move' || input.kind === 'up' ? input.p : g.cursor;
    const points = withPoint(g.points, at);
    if (!g.button || input.kind === 'up') return { closed: points };
    return { gesture: { ...g, points, cursor: at, phase: 'closing' } };
  }
  switch (input.kind) {
    case 'down':
      return { gesture: { ...g, points: withPoint(g.points, input.p), cursor: input.p, button: true } };
    case 'move':
      return { gesture: { ...g, cursor: input.p } };
    case 'up':
      return { gesture: { ...g, button: false } };
    case 'double':
      return { closed: withPoint(g.points, input.p) };
    default:
      return { gesture: { ...g } };
  }
}

/** O que desenhar agora: o caminho (preto) e o elástico (invertido) do último ponto até o mouse, só na fase 'straight'. */
export function lassoPreview(g: LassoGesture): { path: readonly Point[]; elastic: readonly [Point, Point] | null } {
  return { path: g.points, elastic: g.phase === 'straight' ? [g.points.at(-1)!, g.cursor] : null };
}

/**
 * Contorno fechado (retas, o último ponto ligado ao primeiro): pontos simplificados com meio pixel de
 * tela, levados ao twip, sem repetidos seguidos nem o
 * fechamento repetido. Menos de 3 pontos distintos (clique, arraste mínimo, polígono de dois pontos) é null.
 */
export function lassoContour(points: readonly Point[], pixel: number): Segment[] | null {
  const pts: Point[] = [];
  for (const p of simplifyPath([...points], pixel / 2)) {
    const q = quantize(p);
    if (!pts.length || !samePoint(pts.at(-1)!, q)) pts.push(q);
  }
  while (pts.length > 1 && samePoint(pts[0]!, pts.at(-1)!)) pts.pop();
  if (pts.length < 3) return null;
  return pts.map((p, i) => lineSeg(p, pts[(i + 1) % pts.length]!));
}

/**
 * O laço fechado sobre o desenho. null = nada selecionado (contorno null, ou nenhuma parte dentro e sem
 * `add`); quem chama desfaz a seleção. Com `add` e nada novo dentro, devolve a união (as partes de `add`).
 */
export function lassoSelect(shape: Shape, points: readonly Point[], pixel: number, add?: LiftedSelection | null): LiftedSelection | null {
  const contour = lassoContour(points, pixel);
  if (!contour) return add ?? null;
  const cut = cutSelect(shape, contour, quantizeHalfTwip, add ?? undefined);
  if (isEmptyParts(cut.parts)) return add ?? null;
  return cut;
}

/** O mouse já saiu mais de LASSO_DRAG_THRESHOLD_PX de tela de `from`, em x ou em y? */
export function exceedsDragThreshold(from: Point, to: Point, pixel: number): boolean {
  const limit = LASSO_DRAG_THRESHOLD_PX * pixel + 1e-9;
  return Math.abs(to[0] - from[0]) > limit || Math.abs(to[1] - from[1]) > limit;
}

/** Fim do aperto sobre a seleção com o Lasso. */
export type LassoMoveEnd =
  /** Moveu: um passo de Desfazer, gravado com `before` (a seleção do começo, parada onde estava). */
  | { kind: 'moved'; selection: LiftedSelection; before: LiftedSelection }
  /** Não moveu (nunca passou do limite): é um clique do Lasso. Sem passo; a seleção é desfeita e a forma volta. */
  | { kind: 'click'; shape: Shape };

/**
 * `dx, dy`: deslocamento líquido desde o aperto, já no twip; `started`: o limite foi passado em algum
 * momento. started e (dx, dy) diferente de zero é movido; senão é clique, e a forma volta como estava.
 */
export function endLassoMove(start: LiftedSelection, dx: number, dy: number, started: boolean): LassoMoveEnd {
  if (started && (dx !== 0 || dy !== 0)) return { kind: 'moved', selection: { ...start, dx: start.dx + dx, dy: start.dy + dy }, before: start };
  return { kind: 'click', shape: commitSelection(start) };
}
