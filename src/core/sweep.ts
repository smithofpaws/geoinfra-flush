// O que a Eraser e o Brush têm em comum: cortar o desenho pelo contorno da passada (a área varrida pela ponta) e reescrever, dentro dela, os
// lados de cada aresta e os traços. A Eraser apaga; o Brush pinta. Nada aqui conhece o ponteiro nem o zoom.

import { distanceToSegment, hullBox, pointAt, reverse, type Box, type Point, type Segment } from './geometry';
import { floatingAtOffset, lift, type LiftedSelection, type SelectionParts } from './selection';
import { buildEdgeIndex, cleanupShape, fillAt, mergeShapes, sameFill, sameStroke, shapeBounds, sideKey, sideSamples, type Edge, type EdgeIndex, type Fill, type Shape, type Stroke } from './shape';

/** Marcador interno de uma chamada: o traço do cortador nunca fica no resultado. Comparado por identidade. */
const CUT_STROKE: Stroke = { color: '#cut', thickness: 0.001 };

/**
 * Distância das amostras que se comparam com o desenho de ANTES do corte (`rules.side` e `remainingSelection`) à aresta: 1 twip, o dobro do
 * maior erro do arredondamento dos cortes. Os pedaços cortados ficam até meio twip fora da curva de antes: uma amostra a 0,004 px deles, numa
 * curva, cai do outro lado da aresta de antes e o lado sai com a região (a cor) errada (laços de preenchimento abertos).
 */
const REMAINING_SAMPLE_EPS = 0.05;

/** Até onde um pedaço do contorno ainda é da reta da passada (o arredondamento dos cortes o tira até meio twip dela) e quanto o ângulo pode variar (um pedaço curto muda mais). */
const ON_SWEEP_LINE = 0.1;
const SAME_DIRECTION = 0.02;

/**
 * Diz se um pedaço do contorno saiu virado do `mergeShapes` (o lado de dentro é o esquerdo): o pedaço reto vem na direção contrária à da reta da passada que passa por ele (o cortador
 * leva a área varrida à direita). Pela reta, sem lançar raio: o contorno denso (a hachura em vetor) tem milhares de arestas por faixa e cada raio custa dezenas de vezes mais. O pedaço sem
 * reta paralela por perto (curto demais para ter direção) é decidido por uma amostra dos dois lados, longe da borda. Curva nunca é juntada pelo `joinCollinear`, nunca vira.
 */
function turnedFinder(sweep: Shape, index: EdgeIndex, inside: (p: Point) => boolean): (piece: Segment) => boolean {
  const boxes = sweep.edges.map((e) => hullBox(e.seg));
  return (piece) => {
    if (!piece.line) return false;
    const mid = pointAt(piece, 0.5);
    const [dx, dy] = [piece.b[0] - piece.a[0], piece.b[1] - piece.a[1]];
    for (const j of index.bands[Math.floor((mid[1] - index.minY) / index.band)] ?? []) {
      const s = sweep.edges[j]!;
      const h = boxes[j]!;
      if (!s.seg.line || mid[0] < h.minX - ON_SWEEP_LINE || mid[0] > h.maxX + ON_SWEEP_LINE) continue;
      const [sx, sy] = [s.seg.b[0] - s.seg.a[0], s.seg.b[1] - s.seg.a[1]];
      if (Math.abs(dx * sy - dy * sx) > SAME_DIRECTION * Math.hypot(dx, dy) * Math.hypot(sx, sy) || distanceToSegment(s.seg, mid) > ON_SWEEP_LINE) continue;
      return (dx * sx + dy * sy) * (s.right ? 1 : -1) < 0;
    }
    const far = sideSamples(piece, 0.5, REMAINING_SAMPLE_EPS);
    return !inside(far.right) && inside(far.left);
  };
}

/** O que fazer com cada pedaço de aresta já cortado pelo contorno da passada (cada pedaço está inteiro dentro ou fora). */
export interface SweepRules {
  /** Lado dentro da passada (amostra logo ao lado da aresta): o preenchimento novo (devolver `current` = não muda). */
  side: (sample: Point, current: Fill | null) => Fill | null;
  /** Traço dentro da passada: sai (true) ou fica? `left`/`right` = amostras dos dois lados. */
  stroke: (edge: Edge, left: Point, right: Point) => boolean;
  /**
   * A aresta de baixo que a passada corta sem mudar nenhum pedaço volta inteira (`restoreUntouched`). É o que o original faz no Brush
   * Só o Brush liga.
   */
  restoreUntouched?: boolean;
}

/**
 * Corta `shape` pelo contorno de `sweep` (cortador só de traço, por `mergeShapes`; o trecho do contorno que coincide com aresta de baixo
 * devolve o traço de baixo e é só borda) e aplica `rules` aos lados e traços de dentro; o lado de dentro dos pedaços do contorno é o
 * direito. Fecha com `cleanupShape`. null = nada mudou. É o `eraseWith` de antes, com a regra de lado generalizada (a Eraser devolve null ou
 * `current`; o Brush devolve `fill`), e passa a tratar também lados vazios. Não muda `shape` nem `sweep`.
 *
 * O desenho é cortado antes pelo contorno da passada (um cortador só de traço, que não cobre nada: `mergeShapes` só divide as arestas de
 * baixo e dá aos lados novos o preenchimento de baixo). Depois cada pedaço está inteiro dentro ou inteiro fora da passada, e reescrever
 * lados e traços seguido de `cleanupShape` é o mesmo caminho do Paint Bucket.
 */
export function rewriteInSweep(shape: Shape, sweep: Shape, rules: SweepRules): Shape | null {
  // Cada aresta do cortador é orientada com a área varrida à direita: o `mergeShapes` mantém o sentido dos
  // pedaços, então o lado de dentro dos pedaços do contorno é o direito, sem depender de amostras
  // (um ponto de cruzamento arredondado ao twip desvia a reta mais que a amostra de 0,004 px); só o pedaço que o
  // `joinCollinear` vira (adiante) é conferido por amostra.
  const cutter: Shape = { edges: sweep.edges.map((e) => ({ seg: e.right ? e.seg : reverse(e.seg), left: null, right: null, stroke: CUT_STROKE })) };
  const cut = mergeShapes(shape, cutter);

  // Trecho do contorno que coincide com um pedaço de aresta de baixo: o `mergeShapes` fica com a aresta
  // nova e perde o traço de baixo; devolve-se o traço e o trecho passa a ser só borda, nunca "dentro".
  const lies = (piece: Segment, base: Segment) => [piece.a, pointAt(piece, 0.5), piece.b].every((p) => distanceToSegment(base, p) < 1e-3);
  const border = new Set<number>();
  const contour = new Set<number>();
  const edges: Edge[] = cut.edges.map((e, i) => {
    if (e.stroke !== CUT_STROKE) return e;
    contour.add(i);
    const box = hullBox(e.seg);
    const base = shape.edges.find((b) => {
      const h = hullBox(b.seg);
      return h.maxX >= box.minX - 1e-3 && h.minX <= box.maxX + 1e-3 && h.maxY >= box.minY - 1e-3 && h.minY <= box.maxY + 1e-3 && lies(e.seg, b.seg);
    });
    if (!base) return e;
    border.add(i);
    return { ...e, stroke: base.stroke };
  });

  const index = buildEdgeIndex(sweep);
  const inside = (p: Point) => fillAt(sweep, p, index) !== null;
  const turnedContour = turnedFinder(sweep, index, inside);
  const box = shapeBounds(sweep)!;
  const margin = 1e-3;
  let changed = false;
  const touched = new Set<number>();
  const out: Edge[] = edges.map((e, i) => {
    const b = hullBox(e.seg);
    if (b.maxX < box.minX - margin || b.minX > box.maxX + margin || b.maxY < box.minY - margin || b.minY > box.maxY + margin) return e;
    // `samples` (a 0,004 px) diz de que lado da passada a aresta está. A regra compara a amostra dela com o desenho de ANTES: um pedaço dele (ou
    // do contorno que coincide com ele) fica até meio twip fora da aresta de antes, e a amostra tem de passar disso (1 twip). Um pedaço do
    // contorno que não coincide com aresta nenhuma é geometria da própria passada, e a 1 twip dele, perto de um cruzamento, a amostra já cai
    // do outro lado da curva de antes: ali vale a de 0,004 px (com a de 1 twip em todos, 3 de 1200 pinceladas saíam com laço aberto sem sair antes).
    const samples = sideSamples(e.seg);
    const ruleSamples = contour.has(i) && !border.has(i) ? samples : sideSamples(e.seg, 0.5, REMAINING_SAMPLE_EPS);
    const onContour = contour.has(i);
    // O `mergeShapes` mantém o sentido do pedaço do contorno, menos quando o `joinCollinear` junta dois pedaços exatamente alinhados (o corte leva os cruzamentos à grade de
    // twips, e dois trechos de uma linha quebrada passam a cair na mesma reta) e o vira: o lado de dentro passa a ser o esquerdo.
    const turned = onContour && turnedContour(e.seg);
    let { left, right, stroke } = e;
    if (turned || (!onContour && inside(samples.left))) {
      left = rules.side(ruleSamples.left, e.left);
      if (!sameFill(left, e.left)) changed = true;
    }
    if (onContour ? !turned : inside(samples.right)) {
      right = rules.side(ruleSamples.right, e.right);
      if (!sameFill(right, e.right)) changed = true;
    }
    if (e.stroke === CUT_STROKE) stroke = null;
    else if (stroke && !border.has(i) && inside(samples.mid) && rules.stroke(e, samples.left, samples.right)) [stroke, changed] = [null, true];
    if (!sameFill(left, e.left) || !sameFill(right, e.right) || stroke !== e.stroke) touched.add(i);
    return left === e.left && right === e.right && stroke === e.stroke ? e : { ...e, left, right, stroke };
  });
  return changed ? cleanupShape({ edges: rules.restoreUntouched ? restoreUntouched(shape, out, contour, border, touched, box) : out }) : null;
}

/** A que distância do desenho de baixo um pedaço cortado (com as pontas na grade de twips) ainda é pedaço da aresta de baixo. */
const PIECE_TOLERANCE = 0.06;

/**
 * O original só divide uma aresta onde a passada muda alguma coisa junto dela (conferido: o oval que a passada atravessa no Paint Inside que
 * começou no retângulo fica com os 8 trechos de sempre): a aresta de `shape` cortada pelo contorno da passada cujos pedaços não mudaram
 * (nem lados, nem traço) volta inteira, no lugar deles. `edges` são as arestas depois da reescrita, `contour` os índices que são do contorno
 * (`border`: os que coincidem com uma aresta de baixo, que já a representam ali) e `touched` os que a regra mudou.
 */
function restoreUntouched(shape: Shape, edges: readonly Edge[], contour: ReadonlySet<number>, border: ReadonlySet<number>, touched: ReadonlySet<number>, sweepBox: Box): Edge[] {
  const lies = (piece: Segment, base: Segment) => [piece.a, pointAt(piece, 0.5), piece.b].every((p) => distanceToSegment(base, p) < PIECE_TOLERANCE);
  const meets = (a: Box, b: Box) => a.maxX >= b.minX - PIECE_TOLERANCE && a.minX <= b.maxX + PIECE_TOLERANCE && a.maxY >= b.minY - PIECE_TOLERANCE && a.minY <= b.maxY + PIECE_TOLERANCE;
  // Só o que toca a caixa da passada pode ter sido cortado: o resto (o desenho todo, numa pincelada curta) nem entra na conta.
  const pieces = edges.flatMap((e, i) => {
    if (contour.has(i)) return [];
    const box = hullBox(e.seg);
    return meets(box, sweepBox) ? [{ i, box }] : [];
  });
  const borders = [...border].map((i) => edges[i]!.seg);
  const gone = new Set<number>();
  const whole: Edge[] = [];
  for (const base of shape.edges) {
    const box = hullBox(base.seg);
    if (!meets(box, sweepBox)) continue;
    const mine = pieces.filter((piece) => !gone.has(piece.i) && meets(piece.box, box) && lies(edges[piece.i]!.seg, base.seg)).map((piece) => piece.i);
    // Um trecho do contorno que coincide com a aresta já a representa ali: ela não volta por cima.
    if (borders.some((seg) => lies(seg, base.seg))) continue;
    const same = (e: Edge) => sameFill(e.left, base.left) && sameFill(e.right, base.right) && sameStroke(e.stroke, base.stroke);
    if (mine.length < 2 || !mine.every((i) => !touched.has(i) && same(edges[i]!))) continue;
    mine.forEach((i) => gone.add(i));
    whole.push(base);
  }
  return [...edges.filter((_, i) => !gone.has(i)), ...whole];
}

/**
 * A seleção que sobra depois de uma passada que mexeu só no preenchimento selecionado (Erase Selected Fills, Paint Selection): `done` é o
 * desenho inteiro já mexido, `chosen` o que estava selecionado (no lugar em que aparecia). As partes são os lados que ainda estão no
 * preenchimento selecionado, menos os que `skip` diz (a tinta nova do Brush não entra na seleção), mais os traços que estavam selecionados.
 * A seleção volta parada, com `done` como `original`.
 */
export function remainingSelection(done: Shape, chosen: Shape, skip?: (sample: Point) => boolean): LiftedSelection {
  const chosenIndex = buildEdgeIndex(chosen);
  const fills = new Set<string>();
  const strokes = new Set<number>();
  const selectedStrokes = chosen.edges.filter((e) => e.stroke);
  const selected = (p: Point) => fillAt(chosen, p, chosenIndex) !== null && !skip?.(p);
  done.edges.forEach((e, i) => {
    // `done` já foi cortado e arredondado para a grade de twips, e `chosen` e a passada não: os pedaços ficam até meio twip fora da curva de
    // antes, e o corte, fora da borda da passada. A amostra tem de passar disso (1 twip) para cair do lado certo (senão a seleção perde arestas).
    const samples = sideSamples(e.seg, 0.5, REMAINING_SAMPLE_EPS);
    if (e.right && selected(samples.right)) fills.add(sideKey({ edge: i, side: 'right' }));
    if (e.left && selected(samples.left)) fills.add(sideKey({ edge: i, side: 'left' }));
    if (e.stroke && selectedStrokes.some((s) => distanceToSegment(s.seg, samples.mid) < 1e-6)) strokes.add(i);
  });
  const parts: SelectionParts = { fills, strokes };
  return lift(done, parts);
}

/** O preenchimento selecionado no lugar em que é mostrado, com o índice pronto para consultar muitas amostras. */
export function chosenFills(sel: LiftedSelection): { shape: Shape; has: (p: Point) => boolean } {
  const shape = floatingAtOffset(sel);
  const index = buildEdgeIndex(shape);
  return { shape, has: (p) => fillAt(shape, p, index) !== null };
}
