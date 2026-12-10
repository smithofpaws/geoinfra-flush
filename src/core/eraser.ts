// Eraser: a área varrida pela ponta, o que cada Eraser Mode apaga dentro dela e o Faucet. Regras como no original.
// Nada aqui conhece o ponteiro nem o zoom, a não
// ser pelo `pixel` (1 / zoom) que mede a ponta em pixels de tela.

import { frameContentAt, pickableLayers, setFrameContent, type Doc } from './document';
import { brushShape, simplifyPath } from './freehand';
import { convexHull, lineSeg, quantize, type Point, type Segment } from './geometry';
import { regionLocator, strokeChain } from './paint';
import { unionOfLoops } from './planar';
import { CLICK_TOLERANCE_PX, commitSelection, hitTest, type LiftedSelection } from './selection';
import { cleanupShape, emptyShape, loopArea, sideKey, type Edge, type Fill, type Shape } from './shape';
import { chosenFills, remainingSelection, rewriteInSweep } from './sweep';

export type EraserMode = 'normal' | 'fills' | 'lines' | 'selectedFills' | 'inside';

/** Modos na ordem do flyout do original, com o rótulo dele. */
export const ERASER_MODES: readonly { mode: EraserMode; label: string }[] = [
  { mode: 'normal', label: 'Erase Normal' },
  { mode: 'fills', label: 'Erase Fills' },
  { mode: 'lines', label: 'Erase Lines' },
  { mode: 'selectedFills', label: 'Erase Selected Fills' },
  { mode: 'inside', label: 'Erase Inside' },
];

export type EraserTipKind = 'round' | 'square';
/** `size`: diâmetro ou lado, em pixels de tela (com zoom 200% a marca fica com metade no desenho). */
export interface EraserTip {
  kind: EraserTipKind;
  size: number;
}

const TIP_SIZES = [5, 10, 15, 17.5, 20] as const;
/** As 10 pontas do flyout Eraser Shape: cinco redondas e depois cinco quadradas. */
export const ERASER_TIPS: readonly EraserTip[] = (['round', 'square'] as const).flatMap((kind) => TIP_SIZES.map((size): EraserTip => ({ kind, size })));

export interface EraserOptions {
  mode: EraserMode;
  tip: EraserTip;
  faucet: boolean;
}

/** O estado que o original do usuário tinha: Erase Normal, Faucet desligado e a redonda de 20 px. */
export const DEFAULT_ERASER_OPTIONS: EraserOptions = { mode: 'normal', tip: ERASER_TIPS[4]!, faucet: false };

/** Cor do rastro durante o arraste: sempre branco, nunca a cor de fundo do documento (como o original). */
export const ERASER_TRAIL_COLOR = '#ffffff';

// Marcador interno de uma chamada: nunca fica no resultado. Comparado por identidade.
const SWEEP_FILL: Fill = { color: '#sweep' };

/** Laço fechado de retas pelos pontos, em sentido horário na tela (área positiva), como o `unionOfLoops` pede. */
function polygon(points: Point[]): Segment[] {
  const loop = points.map((p, i) => lineSeg(p, points[(i + 1) % points.length]!));
  return loopArea(loop) > 0 ? loop : [...loop].reverse().map((s) => lineSeg(s.b, s.a));
}

/** Contorno da ponta quadrada (meio lado `half`) passando de `a` a `b`: o fecho dos dois quadrados, em sentido horário na tela. */
export function squareHull(a: Point, b: Point, half: number): Point[] {
  const corners = (p: Point): Point[] => [[p[0] - half, p[1] - half], [p[0] + half, p[1] - half], [p[0] + half, p[1] + half], [p[0] - half, p[1] + half]];
  return convexHull([...corners(a), ...corners(b)]);
}

/**
 * Área varrida pela ponta ao longo do caminho (já travado pelo Shift, se for o caso), como forma
 * fechada com um preenchimento marcador, sem traço. A redonda é a pincelada do Brush (o original ajusta
 * a borda apagada da mesma maneira); a quadrada é a união do fecho convexo dos dois quadrados de cada
 * trecho do caminho simplificado. `pixel` = 1 / zoom: o tamanho da ponta é de tela.
 */
export function eraserSweep(path: readonly Point[], tip: EraserTip, pixel = 1): Shape | null {
  if (path.length === 0) return null;
  if (tip.kind === 'round') return brushShape([...path], tip.size, SWEEP_FILL, pixel);
  const h = (tip.size * pixel) / 2;
  const spine = simplifyPath([...path], 0.5 * pixel).filter((p, i, all) => i === 0 || p[0] !== all[i - 1]![0] || p[1] !== all[i - 1]![1]);
  const hulls = spine.length === 1 ? [squareHull(spine[0]!, spine[0]!, h)] : spine.slice(1).map((p, i) => squareHull(spine[i]!, p, h));
  const loops = hulls.map((pts) => polygon(pts.map(quantize)));
  const shape = unionOfLoops(loops, SWEEP_FILL);
  return shape.edges.length ? shape : null;
}

/** Cada parte do que a Eraser apaga numa aresta dividida pelo contorno da passada. */
interface EraseRules {
  /** Este lado (pela amostra logo ao lado da aresta, já sabida dentro da passada) perde o preenchimento? */
  fill: (sample: Point) => boolean;
  /** Este traço perde o traço? `left` e `right` são as amostras dos dois lados. */
  stroke: (edge: Edge, left: Point, right: Point) => boolean;
}

/**
 * Apaga em `shape` o que as regras mandam dentro de `sweep`: o corte pelo contorno da passada e a reescrita dos lados e traços de dentro
 * são de `rewriteInSweep` (sweep.ts), que o Brush também usa; aqui só se diz o que se apaga (lado com preenchimento que a regra manda
 * perder). Lados vazios não mudam.
 */
function eraseWith(shape: Shape, sweep: Shape, rules: EraseRules): Shape | null {
  return rewriteInSweep(shape, sweep, { side: (sample, current) => (current && rules.fill(sample) ? null : current), stroke: rules.stroke });
}

/**
 * Apaga em `shape` o que o modo manda dentro de `sweep` (resultado de `eraserSweep`). `start` é o
 * primeiro ponto da passada (só o Erase Inside usa). Devolve null quando nada foi apagado.
 * Não aceita 'selectedFills' (ver `eraseSelectedFills`). Não muda `shape`.
 *
 * - normal: preenchimento e traço na área; as arestas novas não têm traço.
 * - fills: só preenchimento; os traços ficam inteiros, com vértice onde a borda da faixa os encontra.
 * - lines: só traços, cortados; o preenchimento fica uma região só.
 * - inside: só na região (não na cor) onde a passada começou; o traço da borda dessa região some
 *   quando do outro lado há preenchimento e fica quando o outro lado é vazio.
 */
export function eraseArea(shape: Shape, sweep: Shape, mode: Exclude<EraserMode, 'selectedFills'>, start: Point): Shape | null {
  if (!shape.edges.length) return null;
  if (mode === 'normal') return eraseWith(shape, sweep, { fill: () => true, stroke: () => true });
  if (mode === 'fills') return eraseWith(shape, sweep, { fill: () => true, stroke: () => false });
  if (mode === 'lines') return eraseWith(shape, sweep, { fill: () => false, stroke: () => true });
  // Inside: a região de partida vem do desenho de antes (o vazio de fora é a região 'outside').
  const locate = regionLocator(shape);
  const from = locate(start);
  return eraseWith(shape, sweep, {
    fill: (sample) => locate(sample) === from,
    stroke: (e, left, right) => (e.left !== null && locate(right) === from) || (e.right !== null && locate(left) === from),
  });
}

/**
 * Erase Selected Fills: apaga em `sweep` só os preenchimentos da seleção (traço nunca). Devolve a
 * seleção nova, parada (dx = dy = 0), cujo `original` é o desenho inteiro já apagado e cujas partes são
 * o que sobrou do preenchimento selecionado mais os traços que estavam selecionados; null = nada
 * apagado. Seleção movida apaga no lugar em que aparece. Não muda `sel`.
 */
export function eraseSelectedFills(sel: LiftedSelection, sweep: Shape): LiftedSelection | null {
  const chosen = chosenFills(sel);
  const erased = eraseWith(commitSelection(sel), sweep, { fill: chosen.has, stroke: () => false });
  return erased && remainingSelection(erased, chosen.shape);
}

/**
 * Faucet: preenchimento sob p, a região inteira perde o preenchimento (os traços ficam); traço sob p
 * (tolerância como no Ink Bottle), a cadeia de `strokeChain` perde o traço (passa por cantos, para em
 * cruzamento, junção em T e troca de estilo). Arestas que sobram sem nada somem. null = nada sob p.
 */
export function faucet(shape: Shape, p: Point, tolerance: number): Shape | null {
  const hit = hitTest(shape, p, tolerance);
  if (!hit) return null;
  if (hit.kind === 'stroke') {
    const chain = strokeChain(shape, hit.edge);
    return cleanupShape({ edges: shape.edges.map((e, i) => (chain.has(i) ? { ...e, stroke: null } : e)) });
  }
  const keys = new Set(hit.face.loops.flat().map(sideKey));
  return cleanupShape({
    edges: shape.edges.map((e, i) => ({
      ...e,
      left: keys.has(`${i}L`) ? null : e.left,
      right: keys.has(`${i}R`) ? null : e.right,
    })),
  });
}

/** O desenho da camada atual e a seleção levantada nela (null se não houver). */
export interface EraseTarget {
  shape: Shape;
  selection: LiftedSelection | null;
}

/** Sobre o que a passada age: a seleção levantada é solta (fundida no lugar) e vira parte do desenho. */
const baseOf = (target: EraseTarget): Shape => (target.selection ? commitSelection(target.selection) : target.shape);

/**
 * Uma passada inteira, como o StageArea a aplica ao soltar o botão. Em 'selectedFills' sem seleção, ou
 * sem nada selecionado sob a passada, devolve null; senão a seleção nova volta em `selection`. Nos
 * outros modos a base é a seleção solta (ou o desenho) e `selection` volta null. null = nada apagado
 * (nenhum passo de undo; a seleção fica como estava). `pixel` = 1 / zoom.
 */
export function eraserPass(target: EraseTarget, path: readonly Point[], options: Pick<EraserOptions, 'mode' | 'tip'>, pixel: number): EraseTarget | null {
  const sweep = eraserSweep(path, options.tip, pixel);
  if (!sweep) return null;
  if (options.mode === 'selectedFills') {
    if (!target.selection) return null;
    const selection = eraseSelectedFills(target.selection, sweep);
    return selection && { shape: selection.original, selection };
  }
  const shape = eraseArea(baseOf(target), sweep, options.mode, path[0]!);
  return shape && { shape, selection: null };
}

/** Um clique do Faucet sobre a camada atual (a base é a mesma de `eraserPass`). null = nada sob p. */
export function faucetClick(target: EraseTarget, p: Point, tolerance: number): EraseTarget | null {
  const shape = faucet(baseOf(target), p, tolerance);
  return shape && { shape, selection: null };
}

/** Tolerância de clique do Faucet em pixels do palco com o zoom dado. */
export const faucetTolerance = (pixel: number, clickPx = CLICK_TOLERANCE_PX) => clickPx * pixel;

/** O duplo clique no botão da Eraser: o documento sem o conteúdo apagado e a camada atual depois (null = não muda). */
export interface EraseAllResult {
  doc: Doc;
  current: number | null;
}

/**
 * Duplo clique no botão da Eraser: esvazia o keyframe que vale em `frame` de cada camada visível e
 * destravada (pickableLayers). O keyframe fica, só sem conteúdo; os outros quadros e as camadas travadas ou escondidas não mudam. A
 * seleção não conta (quem chama a solta antes). Depois, se algum grupo ou Drawing Object sumiu, a atual vira a camada mais de baixo
 * entre as que tinham um (só formas soltas: não muda). null = nada a apagar, quem chama não grava passo.
 */
export function eraseAllOnLayers(doc: Doc, frame: number): EraseAllResult | null {
  let out = doc;
  let current: number | null = null;
  for (const layer of pickableLayers(doc.timelines[0]!, frame)) {
    const content = frameContentAt(doc, layer, frame);
    if (!content || (content.shape.edges.length === 0 && content.elements.length === 0)) continue;
    out = setFrameContent(out, layer, frame, { shape: emptyShape(), elements: [] });
    if (content.elements.length > 0) current = Math.max(current ?? layer, layer);
  }
  return out === doc ? null : { doc: out, current };
}
