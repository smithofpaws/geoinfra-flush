// Advanced Smooth e Advanced Straighten: as duas janelas do Modify > Shape ajustam a seleção como o original.
// A geometria vive aqui, em TypeScript puro e imutável; a
// janela (advancedDialog.ts) só entrega os parâmetros. Sem zoom: as distâncias são do desenho.

import { cubicToSegments, type Cubic } from './cubic';
import type { FrameContent } from './document';
import { lineSeg, pointAt, quantize, segmentLength, splitMany, tAtLength, tangentAt, type Point, type Segment } from './geometry';
import type { FrameEdit, FrameSelection } from './group';
import { settleReshapeTracked } from './reshape';
import type { SelectionParts } from './selection';
import { sameFill, sameStroke, type Edge, type Fill, type Shape, type Stroke } from './shape';
import { adjustFrameSelectionWith, type AdjustedShape } from './smoothStraighten';

/** Os valores que o OK e o Preview aplicam (força e ângulos já truncados pela janela; aqui truncados de novo, por segurança). */
export interface AdvancedSmoothParams {
  readonly kind: 'smooth';
  /** "Smooth angle below" marcado: o limite; desmarcado: null. */
  readonly below: number | null;
  readonly above: number | null;
  /** 0 a 100, inteiro. */
  readonly strength: number;
}
export interface AdvancedStraightenParams {
  readonly kind: 'straighten';
  readonly strength: number;
}
export type AdvancedParams = AdvancedSmoothParams | AdvancedStraightenParams;

/** f(x) = a·x² + b·x³, x = força / 100 (ajuste das medidas; diferença aceita do original). */
export const ADV_CUT_FIT = { a: 0.71344, b: -0.2318 } as const;

/** A fração do comprimento de cada braço em que o canto começa: f(trunc(s) / 100); 0 com força 0. */
export function advancedCutFraction(strength: number): number {
  const x = Math.max(0, Math.min(100, Math.trunc(strength))) / 100;
  return ADV_CUT_FIT.a * x * x + ADV_CUT_FIT.b * x * x * x;
}

/** Giro (graus) até o qual a junção de duas arestas não é canto (bico): Ink e à mão têm junções de até 0,7° que nunca mudam. */
export const ADV_CORNER_MIN_TURN_DEG = 5;
/** Corte (sem arredondar) abaixo disto em qualquer braço: o canto não muda (V 20/20 com 5 corta 0,035 e não muda; 160 com 2 corta 0,046 e muda). */
export const ADV_MIN_CUT_PX = 0.04;
/** Tolerância da cúbica do canto em quadráticas (cubicToSegments; diferença aceita do original). */
export const ADV_SMOOTH_REFIT_PX = 0.2;
/** Limite do Straighten: altura ≤ base + perStrength × força (px do desenho; diferença aceita do original). */
export const ADV_STRAIGHTEN_LIMIT = { base: 1.015, perStrength: 0.185 } as const;
export const straightenLimitPx = (strength: number): number => ADV_STRAIGHTEN_LIMIT.base + ADV_STRAIGHTEN_LIMIT.perStrength * Math.max(0, Math.min(100, Math.trunc(strength)));

/** A maior distância da curva à corda (numa quadrática, metade da distância do controle à corda); reta = 0. */
export function curveHeight(seg: Segment): number {
  if (seg.line) return 0;
  const dx = seg.b[0] - seg.a[0];
  const dy = seg.b[1] - seg.a[1];
  const len = Math.hypot(dx, dy);
  if (len === 0) return Math.hypot(seg.c[0] - seg.a[0], seg.c[1] - seg.a[1]) / 2;
  return Math.abs(dx * (seg.c[1] - seg.a[1]) - dy * (seg.c[0] - seg.a[0])) / len / 2;
}

// ---------- Partes de uma aresta ----------

type Side = 'left' | 'right';
const other = (s: Side): Side => (s === 'left' ? 'right' : 'left');
/** Chave de vértice em meio twip (a mesma grade em que as arestas se encontram depois do remodelar). */
const key = (p: Point): string => `${Math.round(p[0] * 40)},${Math.round(p[1] * 40)}`;
const crossOf = (u: Point, v: Point): number => u[0] * v[1] - u[1] * v[0];

interface Flags {
  stroke: boolean;
  left: boolean;
  right: boolean;
}

/** As partes selecionadas de cada aresta (traço só conta se a aresta tem traço; lado só se tem preenchimento ali). */
function flagsOf(shape: Shape, parts: SelectionParts): Flags[] {
  return shape.edges.map((e, i) => ({
    stroke: parts.strokes.has(i) && !!e.stroke,
    left: parts.fills.has(`${i}L`) && !!e.left,
    right: parts.fills.has(`${i}R`) && !!e.right,
  }));
}

/** O preenchimento e a seleção de uma aresta pelo lado do CAMINHO (forward = o sentido a → b guardado é o do caminho). */
function atPathSide(e: Edge, f: Flags, forward: boolean, side: Side): { fill: Fill | null; selected: boolean } {
  const stored: Side = forward ? side : other(side);
  return { fill: e[stored], selected: f[stored] };
}

/** A direção com que a aresta sai da ponta `end` (a do controle, ou a da corda se o controle coincide). */
function leaving(s: Segment, end: 'a' | 'b'): Point {
  const from = end === 'a' ? s.a : s.b;
  const to = end === 'a' ? s.b : s.a;
  const c = s.line ? to : s.c;
  const v: Point = [c[0] - from[0], c[1] - from[1]];
  return v[0] === 0 && v[1] === 0 ? [to[0] - from[0], to[1] - from[1]] : v;
}

const angleDeg = (u: Point, v: Point): number => {
  const lu = Math.hypot(u[0], u[1]);
  const lv = Math.hypot(v[0], v[1]);
  if (lu === 0 || lv === 0) return 180;
  return (Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / (lu * lv)))) * 180) / Math.PI;
};

/** O que uma troca de geometria deixa de cada lado (regra da lasca). */
interface Sliver {
  /** Traço da geometria nova (null = sem traço). */
  stroke: Stroke | null;
  /** Preenchimento do lado de fora da lasca (o que não muda) e do lado dela, na geometria nova. */
  outside: Fill | null;
  inside: Fill | null;
  /** O traço e os preenchimentos dos pedaços velhos que ficam (lado da lasca e o outro). */
  oldStroke: Stroke | null;
  oldInside: Fill | null;
  oldOutside: Fill | null;
  /** Os pedaços velhos ficam sem traço e com o mesmo preenchimento dos dois lados (os dois andam, ou traço que andou sem preenchimento): saem inteiros. */
  dropOld: boolean;
}

/**
 * A regra da lasca (comum às duas janelas): uma geometria velha é trocada por uma nova entre as mesmas pontas e entre as duas fica a
 * lasca. `I` = preenchimento da velha do lado da lasca, `O` = o do outro lado, `S` = o traço. Com o preenchimento andando a lasca fica
 * com `O`, senão com `I`; o traço novo só existe se o traço andou (e o velho sai).
 */
function sliverRule(I: Fill | null, O: Fill | null, S: Stroke | null, fillSel: boolean, strokeSel: boolean): Sliver {
  const inside = fillSel ? O : I;
  return { stroke: strokeSel ? S : null, outside: I, inside, oldStroke: strokeSel ? null : S, oldInside: inside, oldOutside: O, dropOld: (strokeSel || S === null) && sameFill(inside, O) };
}

// ---------- Cantos (Advanced Smooth) ----------

interface Cut {
  t: number;
  point: Point;
  /** A ponta da aresta em que fica o canto. */
  at: 'a' | 'b';
  corner: Corner;
}

interface Corner {
  v: Point;
  /** Lado do caminho (A → V → B) que olha para dentro do ângulo (a corda AB). */
  inner: Side;
  sliver: Sliver;
  /** Seleção do lado de dentro e do de fora do ângulo (antes). */
  innerSel: boolean;
  outerSel: boolean;
  fillSel: boolean;
  strokeSel: boolean;
  /** As duas arestas, com o sentido em que o caminho as percorre, e o corte de cada braço. */
  arms: { index: number; end: 'a' | 'b'; forward: boolean; cut: Cut | null }[];
}

interface End {
  edge: number;
  end: 'a' | 'b';
}

/** Os cantos que entram (ângulo, partes selecionadas, corte longo o bastante) e os cortes de cada aresta. */
function smoothCorners(shape: Shape, flags: Flags[], p: { below: number | null; above: number | null; strength: number }): { corners: Corner[]; cuts: Map<number, Cut[]> } {
  const corners: Corner[] = [];
  const cuts = new Map<number, Cut[]>();
  const fraction = advancedCutFraction(p.strength);
  if (fraction <= 0) return { corners, cuts };
  const at = new Map<string, End[]>();
  const add = (pt: Point, end: End) => {
    const k = key(pt);
    const list = at.get(k);
    if (list) list.push(end);
    else at.set(k, [end]);
  };
  shape.edges.forEach((e, i) => {
    add(e.seg.a, { edge: i, end: 'a' });
    add(e.seg.b, { edge: i, end: 'b' });
  });

  for (const list of at.values()) {
    // Vértice de 3 ou mais arestas nunca é canto; nem o de uma aresta só (laço).
    if (list.length !== 2 || list[0]!.edge === list[1]!.edge) continue;
    const [x, y] = list as [End, End];
    const e1 = shape.edges[x.edge]!;
    const e2 = shape.edges[y.edge]!;
    const v = x.end === 'a' ? e1.seg.a : e1.seg.b;
    const l1 = leaving(e1.seg, x.end);
    const l2 = leaving(e2.seg, y.end);
    const theta = angleDeg(l1, l2);
    if (180 - theta <= ADV_CORNER_MIN_TURN_DEG) continue;
    // Limites estritos: o ângulo exatamente no limite não entra.
    if (!((p.below !== null && theta < p.below) || (p.above !== null && theta > p.above))) continue;
    const f1 = flags[x.edge]!;
    const f2 = flags[y.edge]!;
    const fillSel = (f1.left || f1.right) && (f2.left || f2.right);
    const strokeSel = f1.stroke && f2.stroke && sameStroke(e1.stroke, e2.stroke);
    if (!fillSel && !strokeSel) continue;

    // O caminho A → V → B: a primeira aresta chega em V (a percorre a → b se V é a ponta b), a segunda sai.
    const fwd1 = x.end === 'b';
    const fwd2 = y.end === 'a';
    // y para baixo: virar para a direita (cruzamento > 0) deixa o lado de dentro do ângulo à direita.
    const inner: Side = crossOf([-l1[0], -l1[1]], l2) > 0 ? 'right' : 'left';
    const a1 = atPathSide(e1, f1, fwd1, inner);
    const o1 = atPathSide(e1, f1, fwd1, other(inner));
    const a2 = atPathSide(e2, f2, fwd2, inner);
    const o2 = atPathSide(e2, f2, fwd2, other(inner));
    // Preenchimentos diferentes dos dois lados: a lasca fica com o do lado de fora do ângulo.
    const same = sameFill(a1.fill, a2.fill) && sameFill(o1.fill, o2.fill);
    const sliver = sliverRule(a1.fill, o1.fill, e1.stroke, same ? fillSel : true, strokeSel);
    const corner: Corner = {
      v,
      inner,
      sliver,
      innerSel: a1.selected || a2.selected,
      outerSel: o1.selected || o2.selected,
      fillSel: same ? fillSel : true,
      strokeSel,
      arms: [
        { index: x.edge, end: x.end, forward: fwd1, cut: null },
        { index: y.edge, end: y.end, forward: fwd2, cut: null },
      ],
    };

    // O corte de cada braço: f(s) × comprimento do próprio braço, medido do vértice (curva: por comprimento de arco).
    const made: Cut[] = [];
    for (const arm of corner.arms) {
      const seg = shape.edges[arm.index]!.seg;
      const total = segmentLength(seg);
      const d = fraction * total;
      if (d < ADV_MIN_CUT_PX) break;
      const t = tAtLength(seg, arm.end === 'a' ? d : total - d);
      made.push({ t, point: quantize(pointAt(seg, t)), at: arm.end, corner });
    }
    if (made.length < 2) continue;
    corner.arms.forEach((arm, k) => (arm.cut = made[k]!));
    corner.arms.forEach((arm, k) => {
      const lst = cuts.get(arm.index);
      if (lst) lst.push(made[k]!);
      else cuts.set(arm.index, [made[k]!]);
    });
    corners.push(corner);
  }
  return { corners, cuts };
}

/** A tangente unitária no ponto de corte, apontando para o vértice. */
function towardVertex(seg: Segment, cut: Cut): Point {
  const t = tangentAt(seg, cut.t);
  const sign = cut.at === 'b' ? 1 : -1;
  const len = Math.hypot(t[0], t[1]) || 1;
  return [(sign * t[0]) / len, (sign * t[1]) / len];
}

/**
 * O canto como a cúbica A, A + uA·|AB|/2, B + uB·|AB|/2, B (as duas alças com metade da corda, qualquer que seja o ângulo e a diferença entre os
 * braços: ajuste às quadráticas; a regra de (A+V)/2 só vale com braços iguais)
 */
function cornerSegments(shape: Shape, corner: Corner): Segment[] {
  const [arm1, arm2] = corner.arms as [Corner['arms'][number], Corner['arms'][number]];
  const A = arm1.cut!.point;
  const B = arm2.cut!.point;
  const uA = towardVertex(shape.edges[arm1.index]!.seg, arm1.cut!);
  const uB = towardVertex(shape.edges[arm2.index]!.seg, arm2.cut!);
  const dA = Math.hypot(A[0] - B[0], A[1] - B[1]) / 2;
  const dB = dA;
  const cubic: Cubic = [A, [A[0] + uA[0] * dA, A[1] + uA[1] * dA], [B[0] + uB[0] * dB, B[1] + uB[1] * dB], B];
  return cubicToSegments(cubic, { tolerance: ADV_SMOOTH_REFIT_PX });
}

// ---------- O ajuste ----------

interface PreEdge {
  edge: Edge;
  flags: Flags & { keep: boolean };
}

/**
 * O OK (ou o Preview) de uma janela Advanced nas arestas alcançadas por `parts`. null = nada mudou. Não muda o recebido. `keep` = o da
 * seleção levantada (repintar), levado aos índices novos como em adjustShape. Não depende de zoom. `scale` = a da matriz do Drawing Object (1 solto).
 */
export function advancedAdjustShape(shape: Shape, parts: SelectionParts, params: AdvancedParams, keep?: ReadonlySet<number>, scale = 1): AdjustedShape | null {
  const flags = flagsOf(shape, parts);
  const pre: PreEdge[] = [];
  const moved = new Set<number>();
  const push = (edge: Edge, fl: Flags, isKeep: boolean, isMoved = false) => {
    if (isMoved) moved.add(pre.length);
    pre.push({ edge, flags: { ...fl, keep: isKeep } });
  };
  const strength = Math.max(0, Math.min(100, Math.trunc(params.strength)));

  if (params.kind === 'straighten') {
    // Dentro de um Drawing Object com matriz o limite anda com a escala dela (as curvas de altura 0,8 viram reta e as de 1,6 ficam com escala 0,5 e força 10).
    const limit = straightenLimitPx(strength) * scale;
    let changed = false;
    shape.edges.forEach((e, i) => {
      const f = flags[i]!;
      const fillSel = f.left || f.right;
      if (!(f.stroke || fillSel) || e.seg.line || curveHeight(e.seg) > limit) {
        push(e, f, !!keep?.has(i));
        return;
      }
      changed = true;
      // O lado do caminho a → b que olha para a corda (o oposto ao controle) é o da lasca da curva velha.
      const controlRight = crossOf([e.seg.b[0] - e.seg.a[0], e.seg.b[1] - e.seg.a[1]], [e.seg.c[0] - e.seg.a[0], e.seg.c[1] - e.seg.a[1]]) > 0;
      const chordSide: Side = controlRight ? 'left' : 'right';
      const I = atPathSide(e, f, true, chordSide);
      const O = atPathSide(e, f, true, other(chordSide));
      const rule = sliverRule(I.fill, O.fill, e.stroke, fillSel, f.stroke);
      // A reta nova: o lado da corda (de fora da lasca) leva o que não muda; o do controle, a lasca.
      const line: Edge = { seg: lineSeg(e.seg.a, e.seg.b), stroke: rule.stroke, left: null, right: null };
      line[chordSide] = rule.outside;
      line[other(chordSide)] = rule.inside;
      const lf: Flags = { stroke: f.stroke, left: false, right: false };
      lf[chordSide] = I.selected;
      lf[other(chordSide)] = fillSel ? O.selected : I.selected;
      push(line, lf, false, true);
      if (rule.dropOld) return;
      // O que sobra da curva velha: o traço (se não andou) e a lasca de um lado, o que havia do outro.
      const old: Edge = { seg: e.seg, stroke: rule.oldStroke, left: null, right: null };
      old[chordSide] = rule.oldInside;
      old[other(chordSide)] = rule.oldOutside;
      const of: Flags = { stroke: f.stroke && rule.oldStroke !== null, left: false, right: false };
      of[chordSide] = fillSel ? false : I.selected;
      of[other(chordSide)] = O.selected;
      push(old, of, false);
    });
    return changed ? finish(pre, moved) : null;
  }

  const { corners, cuts } = smoothCorners(shape, flags, params);
  if (corners.length === 0) return null;

  shape.edges.forEach((e, i) => {
    const list = cuts.get(i);
    const f = flags[i]!;
    if (!list) {
      push(e, f, !!keep?.has(i));
      return;
    }
    const cutA = list.find((c) => c.at === 'a');
    const cutB = list.find((c) => c.at === 'b');
    const pieces = splitMany(e.seg, list.map((c) => ({ t: c.t, point: c.point })));
    pieces.forEach((piece, k) => {
      const corner = k === 0 && cutA ? cutA.corner : k === pieces.length - 1 && cutB ? cutB.corner : null;
      if (!corner) {
        // O meio do braço fica como estava (sem o trecho cúbico: a aresta foi dividida).
        push({ seg: piece.seg, stroke: e.stroke, left: e.left, right: e.right }, f, false);
        return;
      }
      // O pedaço velho do braço (do corte ao vértice): o que o canto deixa nele.
      if (corner.sliver.dropOld) return;
      const arm = corner.arms.find((a) => a.index === i)!;
      const storedInner: Side = arm.forward ? corner.inner : other(corner.inner);
      const old: Edge = { seg: piece.seg, stroke: corner.sliver.oldStroke, left: null, right: null };
      old[storedInner] = corner.sliver.oldInside;
      old[other(storedInner)] = corner.sliver.oldOutside;
      const of: Flags = { stroke: f.stroke && corner.sliver.oldStroke !== null, left: false, right: false };
      of[storedInner] = false;
      of[other(storedInner)] = corner.outerSel;
      push(old, of, false);
    });
  });
  for (const corner of corners) {
    for (const seg of cornerSegments(shape, corner)) {
      // No caminho A → V → B o lado de dentro do ângulo é o da corda (o que não muda); o de fora olha a lasca.
      const edge: Edge = { seg, stroke: corner.sliver.stroke, left: null, right: null };
      edge[corner.inner] = corner.sliver.outside;
      edge[other(corner.inner)] = corner.sliver.inside;
      const fl: Flags = { stroke: corner.strokeSel, left: false, right: false };
      fl[corner.inner] = corner.innerSel;
      fl[other(corner.inner)] = corner.fillSel ? corner.outerSel : corner.innerSel;
      push(edge, fl, false, true);
    }
  }
  return finish(pre, moved);
}

/** Escrita (como adjustShape): cruzamentos em meio twip e as partes selecionadas levadas pela origem de cada aresta. */
function finish(pre: PreEdge[], moved: ReadonlySet<number>): AdjustedShape {
  const t = settleReshapeTracked({ edges: pre.map((p) => p.edge) }, moved);
  const fills = new Set<string>();
  const strokes = new Set<number>();
  const kept = new Set<number>();
  t.shape.edges.forEach((e, k) => {
    const f = pre[t.origin[k]!]!.flags;
    if (f.stroke && e.stroke) strokes.add(k);
    if (f.left && e.left) fills.add(`${k}L`);
    if (f.right && e.right) fills.add(`${k}R`);
    if (f.keep && t.keep.has(k)) kept.add(k);
  });
  return { shape: t.shape, parts: { fills, strokes }, ...(kept.size ? { keep: kept } : {}) };
}

/** adjustFrameSelectionWith com advancedAdjustShape: sempre FrameEdit quando há parte solta ou Drawing Object (também sem mudança). */
export function advancedFrameSelection(content: FrameContent, sel: FrameSelection, params: AdvancedParams): FrameEdit | null {
  return adjustFrameSelectionWith(content, sel, (s, p, k, scale) => advancedAdjustShape(s, p, params, k, scale));
}
