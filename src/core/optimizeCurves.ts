// Modify > Shape > Optimize...: o ajuste das curvas selecionadas em trechos cúbicos e a conta de curvas da mensagem de totais.
// Regra descrita; a do ajuste NÃO foi isolada no original: o Flush segue os próprios critérios
// (cadeias de curvas sem canto, ajuste guloso por cúbicas dentro de uma tolerância que cresce com a força) e compara por distância de curva e
// contagem (diferença aceita do original). TypeScript puro, imutável, sem zoom: as distâncias são do desenho.

import { closestOnCubic, cubicToSegments, fitCubic, REFIT_TOLERANCE_PX, type Cubic } from './cubic';
import type { FrameContent } from './document';
import { distanceToSegment, lineSeg, pointAt, reverse, tangentAt, type Point, type Segment } from './geometry';
import type { FrameEdit, FrameSelection } from './group';
import { settleReshapeTracked } from './reshape';
import type { SelectionParts } from './selection';
import { sameFill, sameStroke, type CubicRun, type Edge, type Fill, type Shape, type Stroke } from './shape';
import { adjustFrameSelectionWith, type AdjustedShape } from './smoothStraighten';

/** Os números da mensagem de totais ("had N curves", "has M curves"). */
export interface OptimizeTotals {
  readonly original: number;
  readonly optimized: number;
}
export const NO_TOTALS: OptimizeTotals = { original: 0, optimized: 0 };
export const addTotals = (a: OptimizeTotals, b: OptimizeTotals): OptimizeTotals => ({ original: a.original + b.original, optimized: a.optimized + b.optimized });

/**
 * A tolerância do ajuste (px do documento) de cada força 1..100: tolerância = base + perStrength × força; o zoom não conta. Medida contra as
 * contagens (diferença aceita 1): as curvas Ink caem de 100 para 75 a 61 arestas de 1 a 100.
 */
export const OPTIMIZE_TOLERANCE = { base: 0.03, perStrength: 0.02 } as const;
/** A tolerância de uma força inteira (truncada e presa em 0..100); 0 com força < 1. */
export function optimizeTolerancePx(strength: number): number {
  const s = Math.max(0, Math.min(100, Math.trunc(strength)));
  return s < 1 ? 0 : OPTIMIZE_TOLERANCE.base + OPTIMIZE_TOLERANCE.perStrength * s;
}
/** Giro (graus) acima do qual a junção de duas curvas é canto e termina a cadeia (as formas à mão guardam os cantos). */
export const OPTIMIZE_CORNER_DEG = 25;
/** O giro total (graus) que uma cúbica pode abranger: o oval nunca vira menos de 4 trechos (sem isso a força alta o achataria). */
export const OPTIMIZE_MAX_TURN_DEG = 100;
/** Quantas arestas de entrada uma só cúbica pode substituir: os traços de mão ficam com trechos curtos (as contagens do original, só saem assim). */
export const OPTIMIZE_MAX_GROUP = 3;
/** Desvio máximo (px) do resultado de uma cadeia em relação à cadeia original; acima disso a cadeia fica como estava. */
export const OPTIMIZE_MAX_DEVIATION_PX = 3;
/** Amostras por aresta e por cúbica nas medidas de erro. */
const SAMPLES = 6;

const key = (p: Point): string => `${Math.round(p[0] * 40)},${Math.round(p[1] * 40)}`;
const cubicKey = (c: Cubic): string => c.map((p) => `${p[0]},${p[1]}`).join('|');

/**
 * Quantas "curvas" a mensagem conta nas arestas dadas: cada trecho cúbico (`run`, por valor da cúbica, entre arestas seguidas do mesmo trecho)
 * conta 1, cada aresta sem trecho (curva ou reta) conta 1.
 */
export function curveCount(edges: readonly Edge[]): number {
  const runs = new Set<string>();
  let n = 0;
  for (const e of edges) {
    if (e.run) runs.add(cubicKey(e.run.cubic));
    else n++;
  }
  return n + runs.size;
}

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
const touchedOf = (f: Flags): boolean => f.stroke || f.left || f.right;

// ---------- Geometria ----------

const sub = (p: Point, q: Point): Point => [p[0] - q[0], p[1] - q[1]];
const angleBetween = (u: Point, v: Point): number => {
  const lu = Math.hypot(u[0], u[1]);
  const lv = Math.hypot(v[0], v[1]);
  if (lu === 0 || lv === 0) return 0;
  return Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / (lu * lv))));
};
const DEG = 180 / Math.PI;

/** A direção com que a aresta sai da ponta a (ou chega em b): a do controle, ou a da corda se o controle coincide. */
function leaving(s: Segment, from: 'a' | 'b'): Point {
  const p = from === 'a' ? s.a : s.b;
  const other = from === 'a' ? s.b : s.a;
  const v = sub(s.line ? other : s.c, p);
  return v[0] === 0 && v[1] === 0 ? sub(other, p) : v;
}

/** O giro total (graus) ao longo de uma sequência encadeada: cada quadrática pelo giro dela e cada junção pelo ângulo entre as tangentes. */
function totalTurnDeg(segs: readonly Segment[]): number {
  let turn = 0;
  segs.forEach((s, i) => {
    turn += angleBetween(tangentAt(s, 0), tangentAt(s, 1)) * DEG;
    if (i > 0) turn += angleBetween(tangentAt(segs[i - 1]!, 1), tangentAt(s, 0)) * DEG;
  });
  return turn;
}

const samplesOf = (s: Segment): Point[] => Array.from({ length: SAMPLES + 1 }, (_, k) => pointAt(s, k / SAMPLES));
const cubicSamples = (c: Cubic, n: number): Point[] => {
  const out: Point[] = [];
  for (let k = 0; k <= n; k++) {
    const t = k / n;
    const u = 1 - t;
    const [w0, w1, w2, w3] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
    out.push([w0 * c[0][0] + w1 * c[1][0] + w2 * c[2][0] + w3 * c[3][0], w0 * c[0][1] + w1 * c[1][1] + w2 * c[2][1] + w3 * c[3][1]]);
  }
  return out;
};

/** O maior desvio (px) entre a cúbica e as quadráticas encadeadas, nos dois sentidos (amostras). */
function fitError(cubic: Cubic, segs: readonly Segment[]): number {
  let worst = 0;
  for (const s of segs) for (const p of samplesOf(s)) worst = Math.max(worst, closestOnCubic(cubic, p).distance);
  for (const p of cubicSamples(cubic, Math.max(8, segs.length * SAMPLES))) {
    let best = Infinity;
    for (const s of segs) best = Math.min(best, distanceToSegment(s, p));
    worst = Math.max(worst, best);
  }
  return worst;
}

/** A maior distância dos pontos das quadráticas à corda a → b da sequência (uma sequência quase reta vira reta). */
function chordHeight(segs: readonly Segment[]): number {
  const a = segs[0]!.a;
  const b = segs.at(-1)!.b;
  const chord = lineSeg(a, b);
  let worst = 0;
  for (const s of segs) for (const p of samplesOf(s)) worst = Math.max(worst, distanceToSegment(chord, p));
  return worst;
}

// ---------- Cadeias ----------

/** Uma aresta da cadeia no sentido do caminho. */
interface Link {
  index: number;
  seg: Segment;
  stroke: Stroke | null;
  left: Fill | null;
  right: Fill | null;
  flags: Flags;
}

/** O que cada ponta (a, b) de uma aresta tem do outro lado do vértice: a aresta e a ponta dela, ou null. */
type Neighbor = { index: number; end: 'a' | 'b' } | null;

function linkOf(shape: Shape, flags: readonly Flags[], index: number, forward: boolean): Link {
  const e = shape.edges[index]!;
  const f = flags[index]!;
  return forward
    ? { index, seg: e.seg, stroke: e.stroke, left: e.left, right: e.right, flags: f }
    : { index, seg: reverse(e.seg), stroke: e.stroke, left: e.right, right: e.left, flags: { stroke: f.stroke, left: f.right, right: f.left } };
}

const sameFlags = (a: Flags, b: Flags): boolean => a.stroke === b.stroke && a.left === b.left && a.right === b.right;

/**
 * As cadeias de arestas curvas tocadas: ligadas num vértice de grau 2 na forma inteira, com o mesmo traço, os mesmos preenchimentos dos dois lados
 * (no sentido do caminho), as mesmas marcas de seleção e giro entre as tangentes até OPTIMIZE_CORNER_DEG. Cada cadeia sai com as arestas no sentido do
 * caminho; um laço sem canto é uma cadeia fechada (começa na aresta de menor índice).
 */
function chainsOf(shape: Shape, flags: readonly Flags[]): { links: Link[]; closed: boolean }[] {
  const candidate = (i: number) => touchedOf(flags[i]!) && !shape.edges[i]!.seg.line;
  const ends = new Map<string, { index: number; end: 'a' | 'b' }[]>();
  shape.edges.forEach((e, i) => {
    for (const end of ['a', 'b'] as const) {
      const k = key(end === 'a' ? e.seg.a : e.seg.b);
      const list = ends.get(k);
      if (list) list.push({ index: i, end });
      else ends.set(k, [{ index: i, end }]);
    }
  });
  const neighbor = (i: number, end: 'a' | 'b'): Neighbor => {
    if (!candidate(i)) return null;
    const e = shape.edges[i]!;
    const list = ends.get(key(end === 'a' ? e.seg.a : e.seg.b))!;
    if (list.length !== 2) return null;
    const other = list[0]!.index === i && list[0]!.end === end ? list[1]! : list[0]!;
    if (other.index === i || !candidate(other.index)) return null;
    // O caminho chega ao vértice por `end` de i e sai pelo `other.end` do vizinho.
    const a = linkOf(shape, flags, i, end === 'b');
    const b = linkOf(shape, flags, other.index, other.end === 'a');
    if (!sameStroke(a.stroke, b.stroke) || !sameFill(a.left, b.left) || !sameFill(a.right, b.right) || !sameFlags(a.flags, b.flags)) return null;
    const tIn = end === 'b' ? leaving(shape.edges[i]!.seg, 'b') : leaving(shape.edges[i]!.seg, 'a');
    const tOut = other.end === 'a' ? leaving(shape.edges[other.index]!.seg, 'a') : leaving(shape.edges[other.index]!.seg, 'b');
    // `leaving` aponta para dentro da aresta: a chegada é o oposto da saída pela ponta de chegada.
    const turn = angleBetween([-tIn[0], -tIn[1]], tOut) * DEG;
    return turn <= OPTIMIZE_CORNER_DEG ? other : null;
  };

  const used = new Set<number>();
  const chains: { links: Link[]; closed: boolean }[] = [];
  const walk = (start: number, entry: 'a' | 'b') => {
    const links: Link[] = [];
    let i: number | null = start;
    let from: 'a' | 'b' = entry;
    let closed = false;
    while (i !== null && !used.has(i)) {
      used.add(i);
      links.push(linkOf(shape, flags, i, from === 'a'));
      const exit: 'a' | 'b' = from === 'a' ? 'b' : 'a';
      const next: Neighbor = neighbor(i, exit);
      if (!next) {
        i = null;
        break;
      }
      if (next.index === start && links.length > 1) {
        closed = true;
        i = null;
        break;
      }
      i = next.index;
      from = next.end;
    }
    chains.push({ links, closed });
  };
  // Primeiro as abertas, a partir de uma ponta sem vizinho; o que sobrar são laços.
  shape.edges.forEach((_, i) => {
    if (!candidate(i) || used.has(i)) return;
    if (!neighbor(i, 'a')) walk(i, 'a');
    else if (!neighbor(i, 'b')) walk(i, 'b');
  });
  shape.edges.forEach((_, i) => {
    if (candidate(i) && !used.has(i)) walk(i, 'a');
  });
  return chains;
}

/** Um trecho [from, to) da cadeia e como ele vira: reta, cúbica ou as próprias arestas. */
interface Group {
  from: number;
  to: number;
  line: boolean;
  cubic: Cubic | null;
}

/**
 * O ajuste guloso de uma cadeia: a partir da primeira aresta, estende o trecho enquanto a cúbica que passa pelas quadráticas (fitCubic) fica a
 * `tol` px de todas as amostras (nos dois sentidos) e o giro total não passa de OPTIMIZE_MAX_TURN_DEG; um trecho quase reto vira reta.
 */
function fitChain(segs: readonly Segment[], tol: number): Group[] {
  const groups: Group[] = [];
  let i = 0;
  while (i < segs.length) {
    let best: Group = { from: i, to: i + 1, line: false, cubic: null };
    let misses = 0;
    for (let j = i + 1; j <= segs.length && misses < 2; j++) {
      const slice = segs.slice(i, j);
      if (totalTurnDeg(slice) > OPTIMIZE_MAX_TURN_DEG || slice.length > OPTIMIZE_MAX_GROUP) break;
      if (chordHeight(slice) <= tol && Math.hypot(slice.at(-1)!.b[0] - slice[0]!.a[0], slice.at(-1)!.b[1] - slice[0]!.a[1]) > 0) {
        best = { from: i, to: j, line: true, cubic: null };
        misses = 0;
        continue;
      }
      if (j - i < 2) continue;
      const cubic = fitCubic(slice);
      if (fitError(cubic, slice) <= tol) {
        best = { from: i, to: j, line: false, cubic };
        misses = 0;
      } else misses++;
    }
    groups.push(best);
    i = best.to;
  }
  return groups;
}

/** O desvio máximo (px) entre duas listas de arestas (amostras, nos dois sentidos). */
function maxDeviation(a: readonly Segment[], b: readonly Segment[]): number {
  let worst = 0;
  const one = (from: readonly Segment[], to: readonly Segment[]) => {
    for (const s of from) {
      for (const p of samplesOf(s)) {
        let best = Infinity;
        for (const t of to) best = Math.min(best, distanceToSegment(t, p));
        worst = Math.max(worst, best);
      }
    }
  };
  one(a, b);
  one(b, a);
  return worst;
}

// ---------- O ajuste ----------

interface PreEdge {
  edge: Edge;
  flags: Flags & { keep: boolean };
  touched: boolean;
}

/**
 * O OK (ou o Preview) do Optimize nas arestas tocadas por `parts` (traço selecionado ou um dos lados com preenchimento selecionado).
 * Devolve a forma ajustada (null = nada mudou) e os totais da mensagem dessas arestas (força < 1: optimized = 0). Não muda o recebido;
 * `keep` levado como em adjustShape. Não depende de zoom nem de `scale`.
 *
 * Como decide: as arestas curvas tocadas viram cadeias (chainsOf); cada cadeia é ajustada por cúbicas (fitChain) dentro de optimizeTolerancePx;
 * a cadeia nova só entra se tem menos curvas que a de antes e não se afasta dela mais que OPTIMIZE_MAX_DEVIATION_PX; as cúbicas voltam
 * em quadráticas (cubicToSegments) com `run` em todas, como o original guarda; a escrita é a do remodelar (settleReshapeTracked).
 */
export function optimizeShape(shape: Shape, parts: SelectionParts, strength: number, keep?: ReadonlySet<number>): { readonly adjusted: AdjustedShape | null; readonly totals: OptimizeTotals } {
  const flags = flagsOf(shape, parts);
  const touchedEdges = shape.edges.filter((_, i) => touchedOf(flags[i]!));
  const original = curveCount(touchedEdges);
  const tol = optimizeTolerancePx(strength);
  if (tol <= 0) return { adjusted: null, totals: { original, optimized: 0 } };

  // Qual cadeia (e que arestas novas) substitui cada aresta de entrada.
  const replaced = new Map<number, { first: boolean; made: Edge[]; flags: Flags }>();
  for (const chain of chainsOf(shape, flags)) {
    const segs = chain.links.map((l) => l.seg);
    const groups = fitChain(segs, tol);
    const made: Edge[] = [];
    const first = chain.links[0]!;
    const base = { stroke: first.stroke, left: first.left, right: first.right };
    for (const g of groups) {
      if (g.to - g.from === 1 && !g.line) {
        // Uma quadrática sozinha continua como estava (no sentido do caminho).
        const l = chain.links[g.from]!;
        made.push({ seg: l.seg, stroke: l.stroke, left: l.left, right: l.right, ...(shape.edges[l.index]!.run ? { run: shape.edges[l.index]!.run } : {}) });
        continue;
      }
      const slice = segs.slice(g.from, g.to);
      if (g.line) {
        made.push({ seg: lineSeg(slice[0]!.a, slice.at(-1)!.b), ...base });
        continue;
      }
      const run: CubicRun = { cubic: g.cubic! };
      for (const seg of cubicToSegments(g.cubic!, { tolerance: REFIT_TOLERANCE_PX })) made.push({ seg, ...base, run });
    }
    const before = chain.links.map((l) => shape.edges[l.index]!);
    if (curveCount(made) >= curveCount(before) || maxDeviation(segs, made.map((e) => e.seg)) > OPTIMIZE_MAX_DEVIATION_PX) continue;
    chain.links.forEach((l, k) => replaced.set(l.index, { first: k === 0, made, flags: first.flags }));
  }

  if (replaced.size === 0) return { adjusted: null, totals: { original, optimized: original } };

  const pre: PreEdge[] = [];
  const moved = new Set<number>();
  shape.edges.forEach((e, i) => {
    const r = replaced.get(i);
    if (!r) {
      pre.push({ edge: e, flags: { ...flags[i]!, keep: !!keep?.has(i) }, touched: touchedOf(flags[i]!) });
      return;
    }
    if (!r.first) return;
    for (const made of r.made) {
      moved.add(pre.length);
      pre.push({ edge: made, flags: { ...r.flags, keep: false }, touched: true });
    }
  });
  const adjusted = finish(pre, moved);
  const optimized = curveCount(pre.filter((p) => p.touched).map((p) => p.edge));
  return { adjusted, totals: { original, optimized } };
}

/** Escrita (como o ajuste do Advanced): cruzamentos em meio twip e as partes selecionadas levadas pela origem de cada aresta. */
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

/**
 * adjustFrameSelectionWith com optimizeShape (seleção movida fundida antes; Drawing Object inteiro com a mesma matriz; grupo intacto):
 * sempre FrameEdit quando há parte solta ou Drawing Object (também sem mudança e com força 0), e os totais somados de tudo o que o ajuste
 * tocou. null = nada a ajustar.
 */
export function optimizeFrameSelection(content: FrameContent, sel: FrameSelection, strength: number): { readonly edit: FrameEdit; readonly totals: OptimizeTotals } | null {
  let totals = NO_TOTALS;
  const edit = adjustFrameSelectionWith(content, sel, (s, p, k) => {
    const r = optimizeShape(s, p, strength, k);
    totals = addTotals(totals, r.totals);
    return r.adjusted;
  });
  return edit ? { edit, totals } : null;
}
