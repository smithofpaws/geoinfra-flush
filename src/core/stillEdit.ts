// A regra pura do palco em camadas depois de uma edição. Uma edição numa camada deixa as de baixo como estavam: o palco guarda uma imagem delas
// (a "imagem de baixo") e, fora da região que a edição mudou, o desenho do quadro anterior vale. Aqui ficam: que camadas vão para a imagem de baixo e quais
// se redesenham (`stillSplit`), que mudança do documento o quadro de edição aceita (`singleLayerEdit`), quando a imagem de baixo continua valendo
// (`belowStill`), o que a edição pinta de diferente (`editRegion`) e onde isso cai na tela (`deviceRegion`). Só lê o que recebe: nada é mudado.
import { applyMatrix, type Matrix } from './affine';
import type { Doc, Keyframe, Timeline } from './document';
import { keyframeAt } from './document';
import type { Box } from './geometry';
import { segmentBounds } from './geometry';
import { guideLayerOf } from './guidePath';
import { maskRoles, type MaskRole } from './mask';
import { fillLoops, paintKey, sameStroke, type Edge, type Shape, type Stroke } from './shape';
import { shownFrameAt } from './shapeTween';
import { strokeBatches, type StrokeBatch } from './strokePaint';
import { CULL_MARGIN_PX, elementPaintBox, fillGroupBox, shapePaintBox, strokeBatchBox, strokeOverflow, type LayoutOf, type PaintBox } from './viewCull';
import { placedFrame } from './group';

/** Um retângulo da tela em pixels do dispositivo, inteiro. */
export interface DeviceRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

// ---- memórias por forma (o desenho do palco usa as mesmas: a forma nova não é refeita duas vezes) ----

const loopsMemo = new WeakMap<Shape, ReturnType<typeof fillLoops>>();
const batchesMemo = new WeakMap<Shape, StrokeBatch[]>();

/** fillLoops(shape), guardado por forma (formas são imutáveis). */
export function loopsOf(shape: Shape): ReturnType<typeof fillLoops> {
  let hit = loopsMemo.get(shape);
  if (!hit) loopsMemo.set(shape, (hit = fillLoops(shape)));
  return hit;
}
/** strokeBatches(shape), guardado por forma. */
export function batchesOf(shape: Shape): StrokeBatch[] {
  let hit = batchesMemo.get(shape);
  if (!hit) batchesMemo.set(shape, (hit = strokeBatches(shape)));
  return hit;
}

// ---- o que vai para a imagem de baixo ----

/**
 * Para a camada `layer` (índice da timeline que o palco desenha): `below` são os índices desenhados antes dela (maiores, de baixo para cima,
 * sem os de papel 'hidden') e `above` os desenhados depois (menores, na ordem do desenho). null: índice fora da lista, pasta, ou a própria
 * camada com papel 'hidden' (o palco não passa por ela e não há onde fotografar).
 */
export function stillSplit(t: Timeline, layer: number, roles?: readonly MaskRole[]): { readonly layer: number; readonly below: readonly number[]; readonly above: readonly number[] } | null {
  const l = t.layers[layer];
  if (!l || l.layerType === 'folder') return null;
  const r = roles ?? maskRoles(t);
  if (r[layer]?.kind === 'hidden') return null;
  const below: number[] = [];
  for (let i = t.layers.length - 1; i > layer; i--) if (r[i]?.kind !== 'hidden') below.push(i);
  const above: number[] = [];
  for (let i = layer - 1; i >= 0; i--) if (r[i]?.kind !== 'hidden') above.push(i);
  return { layer, below, above };
}

/** Comparação rasa de todas as chaves de dois objetos, menos as de `skip`. */
function sameKeys(a: object, b: object, skip: readonly string[]): boolean {
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
  for (const k of keys) if (!skip.includes(k) && !Object.is(x[k], y[k])) return false;
  return true;
}

/** O documento menos a timeline 0 (`layers` à parte): as outras timelines, a biblioteca, o fundo e o tamanho iguais, e o mesmo número de camadas. */
function sameFrameOfDoc(a: Doc, b: Doc): boolean {
  if (!sameKeys(a, b, ['timelines']) || a.timelines.length !== b.timelines.length) return false;
  for (let t = 1; t < a.timelines.length; t++) if (!Object.is(a.timelines[t], b.timelines[t])) return false;
  const x = a.timelines[0]!;
  const y = b.timelines[0]!;
  return x === y || (sameKeys(x, y, ['layers']) && x.layers.length === y.layers.length);
}

/** O que mudou entre dois documentos, quando foi uma camada só, no keyframe do quadro. */
export interface LayerEdit {
  readonly layer: number;
  readonly before: Keyframe;
  readonly after: Keyframe;
  /** A camada aparece no palco (visible e papel ≠ 'hidden'). false = a mudança não pinta nada. */
  readonly visible: boolean;
}

/**
 * A camada que mudou de `before` para `after` (timeline 0), se só ela mudou e só no keyframe que vale em `frame`, nos campos `shape` e
 * `elements`. null se:
 *  - o documento menos `timelines`, as outras timelines, a timeline 0 menos `layers` ou o número de camadas mudou;
 *  - nenhuma ou mais de uma camada é outro objeto (com `only`, só a camada `only` conta e as outras são ignoradas: na edição de grupo o
 *    focusDocument refaz as outras com `locked: true` e o palco não as desenha);
 *  - a camada mudou em campo que não seja `keyframes` (olho, cadeado, contorno, tipo, pai: mudam papéis e guias);
 *  - o número de keyframes mudou ou outro keyframe que não o de `frame` mudou, ou o keyframe mudou em campo que não seja shape/elements;
 *  - `frame` é quadro interpolado nessa camada antes ou depois (shownFrameAt ≠ keyframeAt);
 *  - `opts.onion` e o keyframe entra ou sai de um tween (tween ≠ 'none' nele ou no keyframe de antes): o onion interpolado muda fora da região;
 *  - a camada é Motion Guide de alguma camada (guideLayerOf(t, i) === ela para algum i): o caminho das guiadas muda inteiro.
 * before === after → null (não é edição; quem chama trata como "nada mudou").
 */
export function singleLayerEdit(before: Doc, after: Doc, frame: number, opts: { readonly onion: boolean; readonly only?: number }): LayerEdit | null {
  if (before === after) return null;
  if (!sameFrameOfDoc(before, after)) return null;
  const bt = before.timelines[0]!;
  const at = after.timelines[0]!;
  let changed = -1;
  if (opts.only !== undefined) {
    if (Object.is(bt.layers[opts.only], at.layers[opts.only])) return null;
    changed = opts.only;
  } else {
    for (let i = 0; i < at.layers.length; i++) {
      if (Object.is(bt.layers[i], at.layers[i])) continue;
      if (changed >= 0) return null;
      changed = i;
    }
    if (changed < 0) return null;
  }
  const bl = bt.layers[changed];
  const al = at.layers[changed];
  if (!bl || !al) return null;
  if (!sameKeys(bl, al, ['keyframes']) || bl.keyframes.length !== al.keyframes.length) return null;
  const ak = keyframeAt(al, frame);
  const bk = keyframeAt(bl, frame);
  if (!ak || !bk) return null;
  const index = al.keyframes.indexOf(ak);
  if (index < 0 || bl.keyframes[index] !== bk) return null;
  for (let j = 0; j < al.keyframes.length; j++) if (j !== index && !Object.is(al.keyframes[j], bl.keyframes[j])) return null;
  if (!sameKeys(bk, ak, ['shape', 'elements'])) return null;
  if (shownFrameAt(bl, frame, guideLayerOf(bt, changed)) !== bk || shownFrameAt(al, frame, guideLayerOf(at, changed)) !== ak) return null;
  if (opts.onion && (ak.tween !== 'none' || bk.tween !== 'none')) return null;
  for (let i = 0; i < at.layers.length; i++) if (guideLayerOf(at, i) === al) return null;
  const roles = maskRoles(at);
  return { layer: changed, before: bk, after: ak, visible: al.visible && roles[changed]?.kind !== 'hidden' };
}

/**
 * A imagem de baixo de `layer`, desenhada com o documento `built`, continua valendo em `now`:
 *  - o documento menos `timelines`, as outras timelines e a timeline 0 menos `layers` iguais (biblioteca, fundo, tamanho);
 *  - toda camada de índice > layer é o mesmo objeto;
 *  - o papel (maskRoles) de cada camada > layer é o mesmo e, se é 'clipped' por uma máscara de índice ≤ layer, essa máscara é o mesmo objeto;
 *  - a guia (guideLayerOf) de cada camada > layer, se tem índice ≤ layer, é o mesmo objeto.
 * Com `only` (edição de grupo): só a primeira condição (o palco não desenha as camadas do documento focado além de `only`; o fundo da edição
 * é comparado por sameEditingView no renderer).
 */
export function belowStill(built: Doc, now: Doc, layer: number, opts?: { readonly only?: boolean }): boolean {
  if (built === now) return true;
  if (!sameFrameOfDoc(built, now)) return false;
  if (opts?.only) return true;
  const bt = built.timelines[0]!;
  const nt = now.timelines[0]!;
  if (bt === nt) return true;
  for (let i = layer + 1; i < nt.layers.length; i++) if (!Object.is(bt.layers[i], nt.layers[i])) return false;
  const br = maskRoles(bt);
  const nr = maskRoles(nt);
  for (let i = layer + 1; i < nt.layers.length; i++) {
    const a = br[i]!;
    const b = nr[i]!;
    if (a.kind !== b.kind) return false;
    if (a.kind === 'clipped' && b.kind === 'clipped') {
      if (a.mask !== b.mask) return false;
      if (a.mask <= layer && !Object.is(bt.layers[a.mask], nt.layers[a.mask])) return false;
    }
    const ga = guideLayerOf(bt, i);
    const gb = guideLayerOf(nt, i);
    if (!Object.is(ga, gb)) return false;
    if (gb) {
      const gi = nt.layers.indexOf(gb);
      if (gi <= layer && !Object.is(bt.layers[gi], gb)) return false;
    }
  }
  return true;
}

// ---- a região ----

const unionBox = (a: Box | null, b: Box | null): Box | null =>
  a && b ? { minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) } : (a ?? b);
const grown = (b: Box, by: number): Box => ({ minX: b.minX - by, minY: b.minY - by, maxX: b.maxX + by, maxY: b.maxY + by });
const unionPaint = (a: PaintBox | null, b: PaintBox | null): PaintBox | null => (a === 'unbounded' || b === 'unbounded' ? 'unbounded' : unionBox(a, b));

/** Os pontos em comum aparecem na mesma ordem relativa nas duas listas de chaves? */
function sameRelativeOrder(a: readonly string[], b: readonly string[]): boolean {
  const inB = new Map<string, number>();
  b.forEach((k, i) => inB.set(k, i));
  let last = -1;
  for (const k of a) {
    const at = inB.get(k);
    if (at === undefined) continue;
    if (at < last) return false;
    last = at;
  }
  return true;
}

/** A chave de uma aresta para o multiconjunto: pontos, tipo, preenchimentos dos dois lados, traço e a cúbica de origem. */
function edgeKey(e: Edge, strokes: Stroke[]): string {
  let s = -1;
  if (e.stroke) {
    s = strokes.findIndex((x) => sameStroke(x, e.stroke));
    if (s < 0) s = strokes.push(e.stroke) - 1;
  }
  const g = e.seg;
  return `${g.a[0]},${g.a[1]}|${g.c[0]},${g.c[1]}|${g.b[0]},${g.b[1]}|${g.line ? 1 : 0}|${e.left ? paintKey(e.left) : ''}|${e.right ? paintKey(e.right) : ''}|${s}|${e.run ? JSON.stringify(e.run) : ''}`;
}

/** Aresta que só existe de um lado (multiconjunto pela chave). */
function changedEdges(before: Shape, after: Shape): Edge[] {
  if (before === after) return [];
  const inAfter = new Set<Edge>(after.edges);
  const inBefore = new Set<Edge>(before.edges);
  const bOnly = before.edges.filter((e) => !inAfter.has(e));
  const aOnly = after.edges.filter((e) => !inBefore.has(e));
  if (bOnly.length === 0 && aOnly.length === 0) return [];
  const strokes: Stroke[] = [];
  const pending = new Map<string, Edge[]>();
  for (const e of bOnly) {
    const k = edgeKey(e, strokes);
    const list = pending.get(k);
    if (list) list.push(e);
    else pending.set(k, [e]);
  }
  const rest: Edge[] = [];
  for (const e of aOnly) {
    const list = pending.get(edgeKey(e, strokes));
    if (list && list.length > 0) list.pop();
    else rest.push(e);
  }
  for (const list of pending.values()) rest.push(...list);
  return rest;
}

/** A caixa de um grupo de preenchimento ou lote com gradiente que perdeu ou ganhou aresta: a inteira, antes ∪ depois. */
function gradientBoxes(before: Shape, after: Shape, pixel: number): PaintBox | null {
  let box: PaintBox | null = null;
  const fills = (s: Shape) => new Map(loopsOf(s).map((g) => [paintKey(g.fill), g] as const));
  const bf = fills(before);
  const af = fills(after);
  for (const k of new Set([...bf.keys(), ...af.keys()])) {
    const b = bf.get(k);
    const a = af.get(k);
    if (!(b ?? a)!.fill.gradient) continue;
    const bb = b ? fillGroupBox(b.loops) : null;
    const ab = a ? fillGroupBox(a.loops) : null;
    if (b && a && b.loops.length === a.loops.length && bb && ab && bb.minX === ab.minX && bb.minY === ab.minY && bb.maxX === ab.maxX && bb.maxY === ab.maxY) continue;
    box = unionPaint(box, unionBox(bb, ab));
  }
  for (const [bb, aa] of batchPairs(before, after)) {
    if (!(bb ?? aa)!.stroke.gradient) continue;
    const bbox = bb ? strokeBatchBox(bb, placedFrame(before), pixel) : null;
    const abox = aa ? strokeBatchBox(aa, placedFrame(after), pixel) : null;
    box = unionPaint(box, unionPaint(bbox, abox));
  }
  return box;
}

/** Os lotes de traço das duas formas, emparelhados por estilo (sameStroke). */
function batchPairs(before: Shape, after: Shape): (readonly [StrokeBatch | undefined, StrokeBatch | undefined])[] {
  const bb = batchesOf(before);
  const ab = batchesOf(after);
  const out: (readonly [StrokeBatch | undefined, StrokeBatch | undefined])[] = [];
  const used = new Set<StrokeBatch>();
  for (const b of bb) {
    const a = ab.find((x) => !used.has(x) && sameStroke(x.stroke, b.stroke));
    if (a) used.add(a);
    out.push([b, a]);
  }
  for (const a of ab) if (!used.has(a)) out.push([undefined, a]);
  return out;
}

/** A ordem dos grupos de preenchimento ou dos lotes de traço, em chaves; a das chaves comuns mudou? */
function orderChanged(before: Shape, after: Shape): boolean {
  const fb = loopsOf(before).map((g) => paintKey(g.fill));
  const fa = loopsOf(after).map((g) => paintKey(g.fill));
  if (!sameRelativeOrder(fb, fa)) return true;
  const bb = batchesOf(before);
  const ab = batchesOf(after);
  const ia = (b: StrokeBatch) => ab.findIndex((x) => sameStroke(x.stroke, b.stroke));
  let last = -1;
  for (const b of bb) {
    const at = ia(b);
    if (at < 0) continue;
    if (at < last) return true;
    last = at;
  }
  return false;
}

/** O que a mudança da forma pinta de diferente. */
function shapeRegion(before: Shape, after: Shape, pixel: number): PaintBox | null {
  if (before === after) return null;
  if (orderChanged(before, after)) return unionPaint(shapePaintBox(before, pixel), shapePaintBox(after, pixel));
  const frame = placedFrame(after);
  let box: PaintBox | null = null;
  for (const e of changedEdges(before, after)) {
    const b = segmentBounds(e.seg);
    if (!e.stroke) {
      box = unionPaint(box, b);
      continue;
    }
    const over = strokeOverflow(e.stroke, frame, pixel);
    if (over === Infinity) return 'unbounded';
    box = unionPaint(box, unionBox(b, grown(b, over)));
  }
  if (box === null) return null;
  return unionPaint(box, gradientBoxes(before, after, pixel));
}

/**
 * O que a mudança de um keyframe pinta de diferente, em unidades do desenho da camada. null: nada (mesmo conteúdo). 'unbounded': a tela toda.
 * Forma:
 *  - grupos de preenchimento (ordem de fillLoops) e lotes de traço (ordem de strokeBatches) com as chaves comuns em outra ordem relativa →
 *    shapePaintBox(antes) ∪ shapePaintBox(depois) (a ordem decide a costura antisserrilhada e quem fica por cima num cruzamento);
 *  - senão, as arestas que estão só de um lado (multiconjunto pela chave: a, c, b, line, paintKey da esquerda e da direita, traço, run):
 *    segmentBounds, crescida por strokeOverflow quando tem traço (Infinity → 'unbounded');
 *  - mais a caixa inteira (antes ∪ depois, fillGroupBox / strokeBatchBox) de todo grupo ou lote com gradiente que perdeu ou ganhou aresta
 *    (o gradiente é montado pela caixa do grupo, gradientSpan).
 * Elementos (os mostrados, `opts.shownBefore/After`, quando dados; mesmos índices que os crus):
 *  - os que estão só de um lado (por identidade dos crus): elementPaintBox do mostrado;
 *  - os comuns em outra ordem relativa: todos os elementos dos dois lados.
 * Camada em contorno usa as mesmas caixas (são maiores que a linha de 1 px).
 */
export function editRegion(before: Keyframe, after: Keyframe, pixel: number, opts?: { readonly shownBefore?: Keyframe; readonly shownAfter?: Keyframe; readonly layoutOf?: LayoutOf }): PaintBox | null {
  let box = shapeRegion(before.shape, after.shape, pixel);
  if (box === 'unbounded') return box;
  const sb = opts?.shownBefore ?? before;
  const sa = opts?.shownAfter ?? after;
  const boxOf = (shown: Keyframe, i: number): PaintBox | null => {
    const e = shown.elements[i];
    return e ? elementPaintBox(e, pixel, opts?.layoutOf) : null;
  };
  const bEls = before.elements;
  const aEls = after.elements;
  if (bEls.length !== aEls.length || bEls.some((e, i) => !Object.is(e, aEls[i]))) {
    const inAfter = new Set<object>(aEls);
    const inBefore = new Set<object>(bEls);
    const orderBefore = bEls.filter((e) => inAfter.has(e));
    const orderAfter = aEls.filter((e) => inBefore.has(e));
    const reordered = orderBefore.length !== orderAfter.length || orderBefore.some((e, i) => e !== orderAfter[i]);
    if (reordered) {
      for (let i = 0; i < bEls.length; i++) box = unionPaint(box, boxOf(sb, i));
      for (let i = 0; i < aEls.length; i++) box = unionPaint(box, boxOf(sa, i));
    } else {
      bEls.forEach((e, i) => {
        if (!inAfter.has(e)) box = unionPaint(box, boxOf(sb, i));
      });
      aEls.forEach((e, i) => {
        if (!inBefore.has(e)) box = unionPaint(box, boxOf(sa, i));
      });
    }
  }
  return box;
}

/** Pixels do dispositivo somados à região antes de arredondar (CULL_MARGIN_PX + 1). */
export const REGION_MARGIN_PX = CULL_MARGIN_PX + 1;

/**
 * A região levada à tela por `m` (a transformação em que a camada é desenhada, com a translação da edição no lugar), crescida
 * REGION_MARGIN_PX, arredondada para fora (floor/ceil) e cortada em (0, 0, width, height). 'unbounded' → a tela inteira; vazio → null.
 */
export function deviceRegion(box: PaintBox | null, m: Matrix, width: number, height: number): DeviceRect | null {
  if (box === null) return null;
  if (box === 'unbounded') return width > 0 && height > 0 ? { x: 0, y: 0, w: width, h: height } : null;
  const pts = [applyMatrix(m, [box.minX, box.minY]), applyMatrix(m, [box.maxX, box.minY]), applyMatrix(m, [box.maxX, box.maxY]), applyMatrix(m, [box.minX, box.maxY])];
  const x0 = Math.max(0, Math.floor(Math.min(...pts.map((p) => p[0])) - REGION_MARGIN_PX));
  const y0 = Math.max(0, Math.floor(Math.min(...pts.map((p) => p[1])) - REGION_MARGIN_PX));
  const x1 = Math.min(width, Math.ceil(Math.max(...pts.map((p) => p[0])) + REGION_MARGIN_PX));
  const y1 = Math.min(height, Math.ceil(Math.max(...pts.map((p) => p[1])) + REGION_MARGIN_PX));
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

// ---- o quadro de edição ----

/** O quadro anterior e o de agora, no que o quadro de edição exige do lado da vista. */
export interface EditFrameSide {
  readonly frame: number;
  readonly selection: boolean; // seleção não nula
  readonly copy: boolean; // prévia do Alt
  readonly ghost: boolean; // fantasma da Free Transform
  readonly multiFrame: boolean;
  readonly outlines: boolean; // Preview Mode Outlines
  readonly textSession: boolean;
  readonly playing: boolean;
}

/** Mesmo quadro, nada disso ligado em nenhum dos dois. */
export function editFrameReady(before: EditFrameSide, now: EditFrameSide): boolean {
  if (before.frame !== now.frame) return false;
  const off = (s: EditFrameSide) => !s.selection && !s.copy && !s.ghost && !s.multiFrame && !s.outlines && !s.textSession && !s.playing;
  return off(before) && off(now);
}

