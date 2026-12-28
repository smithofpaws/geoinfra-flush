// Ferramenta Selection no modo de fusão do original: o que um clique, duplo clique ou retângulo de seleção
// seleciona dentro de uma forma, e o que acontece ao mover, apagar e soltar a seleção.
// Comportamentos como o original.

import type { Matrix } from './affine';
import type { ClickAccuracy } from './preferences';
import { crossingsAtY, distanceToSegment, hullBox, intersect, pointAt, quantize, quantizeHalfTwip, samePoint, splitMany, tangentAt, type Box, type Point, type Segment } from './geometry';
import type { EnvelopeSession } from './envelope';
import type { FrameEnvelopeBase, FrameSelection, StageEnvelopeBase } from './group';
import { windingNumber } from './planar';
import {
  buildEdgeIndex,
  cleanupShape,
  fillAt,
  mergeShapes,
  mergeShapesAt,
  paintLook,
  rectangleShape,
  sameStroke,
  shapeFaces,
  sideKey,
  sideSamples,
  strokePaintOf,
  translateShape,
  type Edge,
  type EdgeSide,
  type Face,
  type Rect,
  type Shape,
} from './shape';

/** Partes selecionadas de uma forma: lados de arestas (preenchimentos) e arestas (traços). */
export interface SelectionParts {
  fills: ReadonlySet<string>;
  strokes: ReadonlySet<number>;
}

export const noParts = (): SelectionParts => ({ fills: new Set(), strokes: new Set() });
export const isEmptyParts = (p: SelectionParts) => p.fills.size === 0 && p.strokes.size === 0;

/**
 * Seleção "levantada": a forma original foi separada em `rest` (fica) e `floating` (selecionada),
 * que pode ser deslocada por (dx, dy). Só ao soltar a seleção as duas se fundem de novo.
 */
export interface LiftedSelection {
  original: Shape;
  parts: SelectionParts;
  rest: Shape;
  floating: Shape;
  dx: number;
  dy: number;
  /** Ausente = nenhum arraste da Free Transform ainda: caixa sem traço e ponto no centro. */
  transform?: SelectionTransform;
  /**
   * Índices de `original` que soltar sem mover não apaga, mesmo sem separar nada: as arestas que repintar deixou
   * com a mesma cor dos dois lados (o original não junta regiões ao repintar). Ausente =
   * nenhuma. Só `repaintLifted` a preenche; continua valendo com `moveSelection` e a Free Transform (mesmo `original`).
   */
  keep?: ReadonlySet<number>;
  /**
   * `repaintLifted` trocou estilos de `original`: o desenho do documento (`content.shape`) ainda tem as cores antigas, só a seleção tem as
   * novas. Marca em vez de comparar `original` com a forma do documento porque o retângulo e o laço também refazem o `original` sem repintar
   * nada. Ausente = nada repintado. Segue com `reliftParts` e com o Shift+laço.
   */
  repainted?: true;
  /**
   * A parte solta não saiu de `original`: é a cópia do Paste ou do Duplicate (e,, a parte nova do Expand Fill e do Soften Fill Edges). `original` e `rest` = o desenho solto do quadro antes
   * do Paste; `floating` = a cópia, já no lugar (dx = dy = 0 ao nascer). Soltar sempre a funde em `rest`, como desenhada por último
   * (commitSelection), mesmo parada; o palco a desenha depois dos elementos da camada. Ausente = saiu de `original`; nunca `false`. Todo
   * construtor que parte de `s` com spread (moveSelection, repaintLifted, a Free Transform) a mantém; reliftParts e o `add` do cutSelect
   * nunca a recebem (os chamadores exigem !selectionChanged).
   */
  pasted?: true;
}

/** Cantos da caixa da Free Transform pelos papéis da caixa original: tl, tr, br, bl. */
export type Quad = readonly [Point, Point, Point, Point];

/** Estado da Free Transform de uma seleção, em coordenadas da parte flutuante (antes de dx, dy). */
export interface SelectionTransform {
  /** Caixa vigente: depois do primeiro arraste, os limites com meia espessura do traço, transformados. */
  box: Quad;
  pivot: Point;
  /** A geometria mudou (escala, giro, inclinação, flip, 90°): soltar funde mesmo sem deslocamento. */
  reshaped: boolean;
  /** A afim acumulada por transformSelection desde o levantamento (só a parte linear conta para o painel Transform). Ausente = identidade. */
  applied?: Matrix;
  /**
   * A forma foi levada pelo Distort (projetiva): os vértices estão na grade de meio twip e, ao soltar, os cruzamentos com o resto do desenho
   * também vão para o meio twip (ftm-d-partial). Qualquer afim (transformSelection) o tira; ausente = nunca distorcida; nunca `false`.
   */
  distorted?: true;
  /**
   * A sessão do Envelope da parte solta sozinha, em coordenadas locais (antes de dx, dy): o 2º arraste parte das alças do 1º e refaz da
   * `base` (o floating de antes do 1º). Vale enquanto `floating` for o objeto que o último arraste deixou. Ausente = nenhuma.
   */
  envelope?: EnvelopeSession<Shape>;
}

/** Distância, em pixels de tela, em que um clique ainda pega um traço. */
export const CLICK_TOLERANCE_PX = 3;

/**
 * Click accuracy (Edit > Preferences > Drawing) → a tolerância do clique em px de tela, na regra de sempre ("d − meia espessura ≤ t" no traço,
 * "d ≤ t" no ponto e na alça): o original pega a 1 / 3 / 7 e não a 2 / 4 / 8 (pd-k, pd-kh2).
 */
export const CLICK_ACCURACY_PX: Readonly<Record<ClickAccuracy, number>> = { strict: 1, normal: CLICK_TOLERANCE_PX, tolerant: 7 };

export const clickTolerancePx = (accuracy: ClickAccuracy): number => CLICK_ACCURACY_PX[accuracy];

/** Uma camada a mais da seleção do palco; ou outro keyframe da mesma ou de outra camada. Sem `pivot` nem `unmarked`. */
export interface LayerPart {
  layer: number;
  /** O quadro que identifica o keyframe da parte (keyFrameId) quando não é o do quadro atual. Ausente = sel.frame; nunca igual a sel.frame. */
  frame?: number;
  lifted: LiftedSelection;
  /** Índices crescentes em Keyframe.elements; ausente = nenhum (nunca []). */
  groups?: readonly number[];
}

/** Seleção levantada e onde ela está: camada e quadro. */
export interface PlacedSelection {
  layer: number;
  frame: number;
  /**
   * O keyframe da parte principal quando não é o do quadro atual (keyFrameId; `frame` é sempre o cursor em que a seleção foi feita).
   * Ausente = `frame`; nunca igual a `frame`. Só existe com o Edit Multiple Frames.
   */
  keyFrame?: number;
  lifted: LiftedSelection;
  /** Grupos selecionados junto: índices crescentes em `Keyframe.elements`. Ausente = nenhum. */
  groups?: readonly number[];
  /** Ponto de transformação da Free Transform num grupo ou Drawing Object sozinho, no nível do conteúdo. Ausente = centro da caixa. */
  pivot?: Point;
  /** A caixa da Free Transform de uma seleção múltipla depois de um gesto (FrameSelection.box). Ausente = alinhada. também com `others` (várias camadas, stageTransformView). */
  box?: Quad;
  /**
   * A afim acumulada de uma seleção múltipla (FrameSelection.applied) ou de várias camadas (gravada pelo painel Transform), só a parte linear conta.
   * Ausente = identidade; nasce ausente em toda seleção nova. Com `others`, `pivot` e `applied` só existem quando o painel Transform os gravou.
   */
  applied?: Matrix;
  /** A sessão do Envelope de Drawing Object sozinho, seleção mista numa camada (base 'frame') ou várias camadas ('stage'). Ausente = nenhuma. */
  envelope?: EnvelopeSession<FrameEnvelopeBase | StageEnvelopeBase>;
  /**
   * Selecionada sem destaque: o palco não desenha pontinhos, traço grosso nem a caixa do grupo, mas a seleção vale (setas, Delete,
   * Properties). Depois de F6/F7/Insert Keyframe que levam o cursor a um keyframe novo, ao entrar num grupo com o cursor no meio do trecho e
   * no clique no nome de outra camada na edição no lugar. `placeFrameSelection` nunca o copia: a primeira edição devolve o destaque
   *. Ausente = com destaque; nunca `false`.
   */
  unmarked?: true;
  /**
   * Seleção de várias camadas: as partes das OUTRAS camadas do mesmo `frame`, em ordem crescente de `layer`, cada uma com parte
   * solta ou grupo; também as de outros keyframes (`LayerPart.frame`), da mesma camada ou de outra, em ordem crescente de (camada,
   * quadro da parte). A principal (`layer`, `lifted`, `groups`) é a parte da camada atual no quadro atual quando ela tem parte, senão a de
   * cima (placeStageSelection). Ausente = uma parte só; nunca `[]`.
   */
  others?: readonly LayerPart[];
}

/** Uma camada da seleção e a seleção dentro dela (a principal ou uma de `others`). */
export interface StagePart {
  layer: number;
  /** Como LayerPart.frame. Ausente = o quadro da seleção. */
  frame?: number;
  selection: FrameSelection;
}

/** O quadro (keyFrameId, ou o do cursor) em que a parte vive. */
export const stagePartFrame = (sel: PlacedSelection, part: StagePart): number => part.frame ?? sel.frame;
/** O keyframe da parte principal. */
export const mainKeyFrame = (sel: PlacedSelection): number => sel.keyFrame ?? sel.frame;

/** Todas as partes, a principal incluída (com o `pivot` dela), em ordem crescente de (camada, quadro da parte). null → []. */
export function stageParts(sel: PlacedSelection | null): StagePart[] {
  if (!sel) return [];
  const main: StagePart = {
    layer: sel.layer,
    ...(sel.keyFrame !== undefined ? { frame: sel.keyFrame } : {}),
    selection: { lifted: sel.lifted, groups: sel.groups ?? [], ...(sel.pivot ? { pivot: sel.pivot } : {}), ...(sel.box ? { box: sel.box } : {}), ...(sel.applied ? { applied: sel.applied } : {}) },
  };
  const rest = (sel.others ?? []).map((o): StagePart => ({ layer: o.layer, ...(o.frame !== undefined ? { frame: o.frame } : {}), selection: { lifted: o.lifted, groups: o.groups ?? [] } }));
  return [main, ...rest].sort((a, b) => a.layer - b.layer || stagePartFrame(sel, a) - stagePartFrame(sel, b));
}

/** As partes na ordem da pilha: a camada de baixo primeiro; na mesma camada, o keyframe mais cedo primeiro. [] sem seleção. */
export function stagePartsBottomUp(sel: PlacedSelection | null): StagePart[] {
  if (!sel) return [];
  return stageParts(sel).sort((a, b) => b.layer - a.layer || stagePartFrame(sel, a) - stagePartFrame(sel, b));
}

/** A parte da camada `layer` no keyframe identificado por `frame` (principal ou outra), ou null. Com o quadro atual é a de sempre. */
export function partOn(sel: PlacedSelection | null, layer: number, frame: number): FrameSelection | null {
  if (!sel) return null;
  return stageParts(sel).find((p) => p.layer === layer && stagePartFrame(sel, p) === frame)?.selection ?? null;
}

/** Alguma parte está noutro keyframe (keyFrame ou um `others[i].frame`). null → false. */
export const isMultiFrame = (sel: PlacedSelection | null): boolean => !!sel && (sel.keyFrame !== undefined || !!sel.others?.some((o) => o.frame !== undefined));

/** A seleção tem mais de uma parte, ou a principal está noutro keyframe: os atalhos de uma parte só (sel.layer, sel.frame) não valem. */
export const isMultiLayer = (sel: PlacedSelection | null): boolean => !!sel && (!!sel.others?.length || sel.keyFrame !== undefined);
/** Mais de uma parte (camada ou keyframe). Falso para uma parte só, também a que está noutro keyframe (isMultiLayer é verdade nela). */
export const hasOtherParts = (sel: PlacedSelection | null): boolean => !!sel?.others?.length;

const emptyPart = (f: FrameSelection): boolean => f.lifted.floating.edges.length === 0 && f.groups.length === 0;

/**
 * A seleção do palco no quadro `frame` a partir das partes (as vazias — sem parte solta e sem grupos — saem; a mesma camada
 * duas vezes é erro de quem chama). Principal = a parte da camada `current`, se houver; senão a de menor índice. Uma parte só:
 * o mesmo objeto que placeFrameSelection({ layer, frame }, selection) daria (sem a chave `others`, `pivot` mantido). Várias:
 * `pivot` e `unmarked` não ficam. null se não sobra parte.
 */
export function placeStageSelection(frame: number, parts: readonly StagePart[], current: number): PlacedSelection | null {
  // `frame` igual ao do cursor vale como ausente; a ordem é (camada, quadro da parte).
  const kept = parts
    .filter((p) => !emptyPart(p.selection))
    .map((p): StagePart => (p.frame === frame ? { layer: p.layer, selection: p.selection } : p))
    .sort((a, b) => a.layer - b.layer || (a.frame ?? frame) - (b.frame ?? frame));
  if (kept.length === 0) return null;
  // Principal: a de `current` no quadro atual; a de menor camada no quadro atual; a de `current` de menor quadro; a primeira.
  const now = kept.filter((p) => p.frame === undefined);
  const main = kept.length === 1 ? kept[0]! : (now.find((p) => p.layer === current) ?? now[0] ?? kept.find((p) => p.layer === current) ?? kept[0]!);
  const f = main.selection;
  const key = main.frame !== undefined ? { keyFrame: main.frame } : {};
  if (kept.length === 1) {
    return { layer: main.layer, frame, ...key, lifted: f.lifted, ...(f.groups.length ? { groups: f.groups } : {}), ...(f.pivot ? { pivot: f.pivot } : {}), ...(f.box ? { box: f.box } : {}), ...(f.applied ? { applied: f.applied } : {}) };
  }
  const others = kept
    .filter((p) => p !== main)
    .map((p): LayerPart => ({ layer: p.layer, ...(p.frame !== undefined ? { frame: p.frame } : {}), lifted: p.selection.lifted, ...(p.selection.groups.length ? { groups: p.selection.groups } : {}) }));
  return { layer: main.layer, frame, ...key, lifted: f.lifted, ...(f.groups.length ? { groups: f.groups } : {}), others };
}

/**
 * `sel` com a parte da camada `layer` trocada por `part` (null ou vazia: tirada, SEM soltar — só para quem já reescreveu o
 * desenho dessa camada, como a Eraser e a Subselection). `sel` null cria a seleção no quadro `frame`. As outras partes são os
 * mesmos objetos. Principal pela regra de placeStageSelection com `current`.
 */
export function withLayerPart(sel: PlacedSelection | null, frame: number, layer: number, part: FrameSelection | null, current: number): PlacedSelection | null {
  // Só a parte do quadro atual troca; as da mesma camada noutros keyframes ficam.
  const base = sel && sel.frame === frame ? stageParts(sel).filter((p) => !(p.layer === layer && p.frame === undefined)) : [];
  return placeStageSelection(frame, part ? [...base, { layer, selection: part }] : base, current);
}

export type HitResult = { kind: 'stroke'; edge: number } | { kind: 'fill'; face: Face } | null;

/** Lado de aresta que delimita a região onde está p (mesmo raio de `fillAt`). */
function edgeSideAt(shape: Shape, p: Point): EdgeSide | null {
  const y = p[1] + 1.37e-6;
  let bestX = Infinity;
  let best: EdgeSide | null = null;
  shape.edges.forEach((e, edge) => {
    for (const t of crossingsAtY(e.seg, y)) {
      const x = pointAt(e.seg, t)[0];
      const dy = tangentAt(e.seg, t)[1];
      if (x <= p[0] || x >= bestX || dy === 0) continue;
      bestX = x;
      best = { edge, side: dy > 0 ? 'right' : 'left' };
    }
  });
  return best;
}

/** O que está sob o ponto: um traço (dentro da tolerância) tem prioridade sobre o preenchimento. */
export function hitTest(shape: Shape, p: Point, tolerance: number): HitResult {
  let bestEdge = -1;
  let bestDist = Infinity;
  shape.edges.forEach((e, i) => {
    if (!e.stroke) return;
    const d = distanceToSegment(e.seg, p) - e.stroke.thickness / 2;
    if (d <= tolerance && d < bestDist) {
      bestDist = d;
      bestEdge = i;
    }
  });
  if (bestEdge >= 0) return { kind: 'stroke', edge: bestEdge };
  const es = edgeSideAt(shape, p);
  if (!es || !shape.edges[es.edge]![es.side]) return null;
  const key = sideKey(es);
  const face = shapeFaces(shape).find((f) => f.loops.some((loop) => loop.some((s) => sideKey(s) === key)));
  return face ? { kind: 'fill', face } : null;
}

const faceSideKeys = (face: Face) => face.loops.flatMap((loop) => loop.map(sideKey));

/** Arestas com traço que tocam o vértice p. */
function strokedAt(shape: Shape, p: Point): number[] {
  const out: number[] = [];
  shape.edges.forEach((e, i) => {
    if (e.stroke && (samePoint(e.seg.a, p, 1e-6) || samePoint(e.seg.b, p, 1e-6))) out.push(i);
  });
  return out;
}

const SMOOTH_JOIN = (3 * Math.PI) / 180;

function angleBetween(u: Point, v: Point): number {
  const dot = u[0] * v[0] + u[1] * v[1];
  const cross = u[0] * v[1] - u[1] * v[0];
  return Math.abs(Math.atan2(cross, dot));
}

/**
 * Clique simples num traço: seleciona o trecho até um canto ou cruzamento. Continua por vértices onde
 * só dois traços iguais se encontram sem dobra (o oval inteiro; um lado só do retângulo).
 */
export function strokeRun(shape: Shape, start: number): Set<number> {
  const run = new Set([start]);
  const queue = [start];
  while (queue.length) {
    const i = queue.pop()!;
    const e = shape.edges[i]!;
    for (const end of [0, 1] as const) {
      const p = end === 0 ? e.seg.a : e.seg.b;
      const others = strokedAt(shape, p).filter((k) => k !== i);
      if (others.length !== 1) continue;
      const k = others[0]!;
      const o = shape.edges[k]!;
      if (run.has(k) || paintLook(strokePaintOf(o.stroke!)) !== paintLook(strokePaintOf(e.stroke!)) || o.stroke!.thickness !== e.stroke!.thickness) continue;
      // Direções saindo do vértice compartilhado: devem ser opostas para a junção ser lisa.
      const outE = end === 0 ? tangentAt(e.seg, 0) : scale(tangentAt(e.seg, 1), -1);
      const atStart = samePoint(o.seg.a, p, 1e-6);
      const outO = atStart ? tangentAt(o.seg, 0) : scale(tangentAt(o.seg, 1), -1);
      if (Math.PI - angleBetween(outE, outO) > SMOOTH_JOIN) continue;
      run.add(k);
      queue.push(k);
    }
  }
  return run;
}

const scale = (v: Point, k: number): Point => [v[0] * k, v[1] * k];

/**
 * Duplo clique num traço: todos os traços ligados a ele por vértices que têm o mesmo estilo (cor, espessura, pontas e cantos): um
 * traço vermelho 4 que cruza o retângulo preto 1 fica de fora (como o original).
 */
export function connectedStrokes(shape: Shape, start: number): Set<number> {
  const style = shape.edges[start]!.stroke;
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length) {
    const e = shape.edges[queue.pop()!]!;
    for (const p of [e.seg.a, e.seg.b]) {
      for (const k of strokedAt(shape, p)) {
        if (!seen.has(k) && sameStroke(shape.edges[k]!.stroke, style)) {
          seen.add(k);
          queue.push(k);
        }
      }
    }
  }
  return seen;
}

/** Partes selecionadas por um clique (ou duplo clique) em p, ou null se não houver nada ali. */
export function partsAt(shape: Shape, p: Point, tolerance: number, double: boolean): SelectionParts | null {
  const hit = hitTest(shape, p, tolerance);
  if (!hit) return null;
  if (hit.kind === 'stroke') {
    return { fills: new Set(), strokes: double ? connectedStrokes(shape, hit.edge) : strokeRun(shape, hit.edge) };
  }
  const fills = new Set(faceSideKeys(hit.face));
  if (!double) return { fills, strokes: new Set() };
  // Duplo clique no preenchimento: a região e os traços da sua borda.
  const strokes = new Set(hit.face.loops.flat().map((es) => es.edge).filter((i) => shape.edges[i]!.stroke));
  return { fills, strokes };
}

/** Camada em contorno: o clique pega a borda de um preenchimento sem traço de 2 px de tela para dentro até 1 px para fora. */
const OUTLINE_INSIDE_PX = 2;
const OUTLINE_OUTSIDE_PX = 1;

/**
 * Clique ou duplo clique numa camada em contorno: o traço seleciona como em `partsAt`
 * (strokeRun, ou connectedStrokes no duplo clique); sem traço, a região de preenchimento só se o clique está a até 2 px de tela de uma
 * aresta da borda dela (dentro dela) ou a até 1 px fora; no miolo, null (também com duplo clique). `pixel` = 1 / zoom.
 */
export function outlinePartsAt(shape: Shape, p: Point, tolerance: number, pixel: number, double: boolean): SelectionParts | null {
  const hit = hitTest(shape, p, tolerance);
  if (hit?.kind === 'stroke') return partsAt(shape, p, tolerance, double);
  let face: Face | undefined;
  if (hit?.kind === 'fill') {
    const nearEdge = hit.face.loops.some((loop) => loop.some((es) => distanceToSegment(shape.edges[es.edge]!.seg, p) <= OUTLINE_INSIDE_PX * pixel));
    if (nearEdge) face = hit.face;
  } else {
    // Fora de qualquer região: a aresta com preenchimento mais perto, a até 1 px, diz qual.
    let best = OUTLINE_OUTSIDE_PX * pixel;
    let near: EdgeSide | null = null;
    shape.edges.forEach((e, edge) => {
      const d = distanceToSegment(e.seg, p);
      if (d > best) return;
      const side = e.left ? 'left' : e.right ? 'right' : null;
      if (!side) return;
      best = d;
      near = { edge, side };
    });
    if (near) {
      const key = sideKey(near);
      face = shapeFaces(shape).find((f) => f.loops.some((loop) => loop.some((s) => sideKey(s) === key)));
    }
  }
  if (!face) return null;
  const fills = new Set(faceSideKeys(face));
  if (!double) return { fills, strokes: new Set() };
  return { fills, strokes: new Set(face.loops.flat().map((es) => es.edge).filter((i) => shape.edges[i]!.stroke)) };
}

/** Shift+clique: alterna as partes clicadas na seleção atual. */
export function toggleParts(current: SelectionParts, clicked: SelectionParts): SelectionParts {
  const toggle = <T>(cur: ReadonlySet<T>, add: ReadonlySet<T>) => {
    const out = new Set(cur);
    const allIn = [...add].every((k) => cur.has(k));
    for (const k of add) {
      if (allIn) out.delete(k);
      else out.add(k);
    }
    return out;
  };
  return { fills: toggle(current.fills, clicked.fills), strokes: toggle(current.strokes, clicked.strokes) };
}

/**
 * Shift+duplo clique: soma `added` à seleção atual (a união; nada sai). Os dois Shift+cliques que vêm antes do duplo se desfazem
 * entre si (alternam as mesmas partes duas vezes), então só resta somar o que o duplo clique pegaria.
 */
export function unionParts(current: SelectionParts, added: SelectionParts): SelectionParts {
  return { fills: new Set([...current.fills, ...added.fills]), strokes: new Set([...current.strokes, ...added.strokes]) };
}

/**
 * Separa a forma em parte selecionada e restante. `keep` (índices de `original`) só é guardado quando não vazio: a chave
 * não aparece, nem como `undefined` (os toEqual dos testes de hoje).
 */
export function lift(original: Shape, parts: SelectionParts, keep?: ReadonlySet<number>): LiftedSelection {
  const has = (i: number, side: 'L' | 'R') => parts.fills.has(`${i}${side}`);
  const floating: Edge[] = [];
  const rest: Edge[] = [];
  original.edges.forEach((e, i) => {
    // As duas partes levam o trecho da aresta original (a identidade continua valendo como "mesmo trecho").
    const f: Edge = { ...e, left: has(i, 'L') ? e.left : null, right: has(i, 'R') ? e.right : null, stroke: parts.strokes.has(i) ? e.stroke : null };
    if (f.left || f.right || f.stroke) floating.push(f);
    rest.push({ ...e, left: has(i, 'L') ? null : e.left, right: has(i, 'R') ? null : e.right, stroke: parts.strokes.has(i) ? null : e.stroke });
  });
  return { original, parts, rest: cleanupShape({ edges: rest }), floating: { edges: floating }, dx: 0, dy: 0, ...(keep && keep.size ? { keep } : {}) };
}

/**
 * A mesma seleção com outras partes (o Shift+clique que alterna ou soma): refeita sobre o mesmo `original`, então `keep` e `repainted`
 * continuam valendo.
 */
export function reliftParts(s: LiftedSelection, parts: SelectionParts): LiftedSelection {
  return { ...lift(s.original, parts, s.keep), ...(s.repainted ? { repainted: true as const } : {}) };
}

/**
 * Corta `shape` pela borda dos laços fechados de `contour` e levanta o que ficou dentro pela regra não
 * nulo (`windingNumber(contour, p) !== 0`). Cruzamentos (do contorno com a forma e do contorno com ele
 * mesmo) vão para `grid`; nada mais é arredondado (controles de curvas divididas inclusive).
 *
 * - Pedaço de aresta da forma com o ponto médio dentro: lados com preenchimento e traço selecionados.
 *   Ponto médio sobre o contorno: cada lado selecionado se a amostra desse lado está dentro; o traço não.
 * - Pedaço do contorno: vira aresta sem traço, com a cor do desenho dos dois lados, só se houver
 *   preenchimento ali e se de um lado a quantidade de voltas for zero e do outro não (o pentágono da
 *   estrela, dentro dos dois lados, não entra). O lado de dentro fica selecionado.
 * - `add` (Shift): seleção parada de `shape` (`add.original === shape`); cada pedaço herda o que a aresta
 *   de origem tinha em `add.parts`, e num pedaço do contorno um lado também fica selecionado se
 *   `add.floating` tem preenchimento ali. É a união.
 *
 * Devolve a seleção levantada; `original` tem as arestas do corte, que `commitSelection` sem mover tira.
 */
export function cutSelect(shape: Shape, contour: readonly Segment[], grid: (p: Point) => Point, add?: LiftedSelection): LiftedSelection {
  const boxes = contour.map(hullBox);
  type Cut = { t: number; point: Point };
  const shapeCuts: Cut[][] = shape.edges.map(() => []);
  const contourCuts: Cut[][] = contour.map(() => []);
  const shapeBoxes = shape.edges.map((e) => hullBox(e.seg));
  const overlap = (a: Box, b: Box) => !(a.maxX < b.minX || b.maxX < a.minX || a.maxY < b.minY || b.maxY < a.minY);
  contour.forEach((c, j) => {
    shape.edges.forEach((e, i) => {
      if (!overlap(boxes[j]!, shapeBoxes[i]!)) return;
      for (const hit of intersect(e.seg, c)) {
        const point = grid(hit.point);
        shapeCuts[i]!.push({ t: hit.t1, point });
        contourCuts[j]!.push({ t: hit.t2, point });
      }
    });
    // O contorno que cruza a si mesmo (laço em 8, estrela) também é cortado nos cruzamentos.
    for (let k = j + 1; k < contour.length; k++) {
      if (!overlap(boxes[j]!, boxes[k]!)) continue;
      for (const hit of intersect(c, contour[k]!)) {
        const point = grid(hit.point);
        contourCuts[j]!.push({ t: hit.t1, point });
        contourCuts[k]!.push({ t: hit.t2, point });
      }
    }
  });

  // As voltas e o "sobre o contorno" valem para o contorno já cortado: os cruzamentos foram para a grade e
  // os pedaços saem um pouco da reta original (até meio twip), mais que a distância das amostras laterais.
  const pieces = contour.flatMap((c, j) => splitMany(c, contourCuts[j]!).map((piece) => piece.seg));
  const pieceBoxes = pieces.map(hullBox);
  const windAt = (p: Point) => windingNumber(pieces, p, pieceBoxes);
  const onContour = (p: Point) =>
    pieces.some((c, k) => {
      const b = pieceBoxes[k]!;
      return p[0] >= b.minX - 1e-6 && p[0] <= b.maxX + 1e-6 && p[1] >= b.minY - 1e-6 && p[1] <= b.maxY + 1e-6 && distanceToSegment(c, p) < 1e-6;
    });

  const edges: Edge[] = [];
  const fills = new Set<string>();
  const strokes = new Set<number>();
  const inherited = add && add.original === shape ? add.parts : null;
  shape.edges.forEach((e, i) => {
    for (const piece of splitMany(e.seg, shapeCuts[i]!)) {
      const k = edges.push({ ...e, seg: piece.seg }) - 1;
      const t = (piece.t0 + piece.t1) / 2;
      const mid = pointAt(e.seg, t);
      let left = inherited?.fills.has(`${i}L`) ?? false;
      let right = inherited?.fills.has(`${i}R`) ?? false;
      let stroke = inherited?.strokes.has(i) ?? false;
      if (onContour(mid)) {
        const sides = sideSamples(e.seg, t);
        left ||= windAt(sides.left) !== 0;
        right ||= windAt(sides.right) !== 0;
      } else if (windAt(mid) !== 0) {
        left = right = stroke = true;
      }
      if (e.left && left) fills.add(`${k}L`);
      if (e.right && right) fills.add(`${k}R`);
      if (e.stroke && stroke) strokes.add(k);
    }
  });
  // Cada pedaço do contorno pergunta o preenchimento da forma no ponto médio: com o índice de faixas o raio não varre a forma inteira (a hachura em vetor tem centenas de milhares de arestas).
  const index = pieces.length > 8 ? buildEdgeIndex(shape) : undefined;
  for (const seg of pieces) {
    if (seg.line && samePoint(seg.a, seg.b)) continue;
    const fill = fillAt(shape, pointAt(seg, 0.5), index);
    if (!fill || edges.some((e) => sameGeometryLoose(e, seg))) continue;
    const sides = sideSamples(seg);
    const [inLeft, inRight] = [windAt(sides.left) !== 0, windAt(sides.right) !== 0];
    if (inLeft === inRight) continue;
    const k = edges.push({ seg, left: fill, right: fill, stroke: null }) - 1;
    if (inLeft || (inherited && fillAt(add!.floating, sides.left))) fills.add(`${k}L`);
    if (inRight || (inherited && fillAt(add!.floating, sides.right))) fills.add(`${k}R`);
  }
  return { ...lift({ edges }, { fills, strokes }), ...(inherited && add!.repainted ? { repainted: true as const } : {}) };
}

/** O retângulo do mouse normalizado e ampliado em 1 twip de cada lado. */
export function marqueeRect(rect: Rect): Rect {
  const twips = (v: number) => Math.round(v * 20);
  return {
    left: (twips(Math.min(rect.left, rect.right)) - 1) / 20,
    right: (twips(Math.max(rect.left, rect.right)) + 1) / 20,
    top: (twips(Math.min(rect.top, rect.bottom)) - 1) / 20,
    bottom: (twips(Math.max(rect.top, rect.bottom)) + 1) / 20,
  };
}

/**
 * Retângulo de seleção: o original corta a forma pelo retângulo ampliado em 1 twip de cada lado e
 * seleciona tudo o que fica dentro. As arestas do corte não têm traço. Com `add` (Shift sobre a seleção parada desta camada), `shape`
 * é `add.original` e o resultado é a união (como `lassoSelect`).
 */
export function marqueeSelect(shape: Shape, rect: Rect, add?: LiftedSelection): LiftedSelection {
  const cut = marqueeRect(rect);
  return cutSelect(shape, rectangleShape(cut, null, null).edges.map((e) => e.seg), quantize, add);
}

function sameGeometryLoose(e: Edge, seg: Edge['seg']) {
  return (samePoint(e.seg.a, seg.a) && samePoint(e.seg.b, seg.b)) || (samePoint(e.seg.a, seg.b) && samePoint(e.seg.b, seg.a));
}

/** Seleção de várias partes de uma vez (Selecionar tudo). */
export function selectAll(shape: Shape): LiftedSelection {
  const fills = new Set<string>();
  const strokes = new Set<number>();
  shape.edges.forEach((e, i) => {
    if (e.left) fills.add(`${i}L`);
    if (e.right) fills.add(`${i}R`);
    if (e.stroke) strokes.add(i);
  });
  return lift(shape, { fills, strokes });
}

export const moveSelection = (s: LiftedSelection, dx: number, dy: number): LiftedSelection => ({ ...s, dx: s.dx + dx, dy: s.dy + dy });

/**
 * A seleção levantada de uma cópia colada sobre `base` (o desenho solto do quadro de destino): `lift(base, noParts())` com `floating` = `piece`
 * e a marca `pasted`. `piece` já está na grade de twips e no lugar. Não muta nada.
 */
export const pastedSelection = (base: Shape, piece: Shape): LiftedSelection => ({ ...lift(base, noParts()), floating: piece, pasted: true });

/** A seleção saiu do lugar ou mudou de forma (deslocada ou `transform.reshaped`), ou é a cópia de um Paste (ainda fora do desenho). */
export const selectionChanged = (s: LiftedSelection): boolean => s.dx !== 0 || s.dy !== 0 || !!s.transform?.reshaped || !!s.pasted;

/**
 * Soltar a seleção mudaria o desenho: ela saiu do lugar, foi transformada ou foi repintada. Quem edita o desenho sem a seleção (a
 * Subselection) a solta antes; a que só está guardada, parada e igual ao documento, fica como está.
 */
export const selectionHoldsEdits = (s: LiftedSelection): boolean => selectionChanged(s) || !!s.repainted;

/**
 * Solta a seleção: parada e sem remodelar, a forma volta a ser a original; movida ou transformada,
 * funde-se no lugar novo (a escalada no lugar também funde, como no original). Parada, as arestas de `keep` ficam.
 */
export function commitSelection(s: LiftedSelection): Shape {
  if (!selectionChanged(s)) return cleanupShape(s.original, s.keep);
  const floating = translateShape(s.floating, s.dx, s.dy);
  // O soltar de um Distort põe os cruzamentos na grade de meio twip, como o Lasso e o remodelar (ftm-d-partial).
  return s.transform?.distorted ? mergeShapesAt(s.rest, floating, quantizeHalfTwip) : mergeShapes(s.rest, floating);
}

/** Apaga a parte selecionada. */
export const deleteSelection = (s: LiftedSelection): Shape => s.rest;

/** A parte selecionada no lugar em que está sendo mostrada. */
export const floatingAtOffset = (s: LiftedSelection): Shape => translateShape(s.floating, s.dx, s.dy);

/** O ponto p está sobre a parte selecionada (para começar a arrastá-la)? */
export function hitsFloating(s: LiftedSelection, p: Point, tolerance: number): boolean {
  const local: Point = [p[0] - s.dx, p[1] - s.dy];
  if (fillAt(s.floating, local)) return true;
  return s.floating.edges.some((e) => e.stroke && distanceToSegment(e.seg, local) <= tolerance + e.stroke.thickness / 2);
}
