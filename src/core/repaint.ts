// Repintar a seleção: o que Properties, Color, Swatches e as caixas do Tools mudam quando algo está
// selecionado, e a barra de ferramentas (a cor da próxima forma). Regras como o original
//. Código puro e imutável: só troca estilos de aresta, nunca a geometria, e nunca
// cria traço ou preenchimento onde não havia.

import type { FrameContent, FrameElement } from './document';
import { isDrawingObject, type PaintColors, type StrokeSummary } from './drawingObject';
import { isEmptyGroup } from './editInPlace';
import { groupsOnly, hasShapeParts, type FrameEdit, type FrameSelection } from './group';
import { IDENTITY } from './affine';
import { canonicalColor } from './color';
import { tidyRuns } from './text/edit';
import { ROUGH_DEFAULTS, type HatchedParams, type RaggedParams, type StippleParams } from './roughParams';
import { gradientLook, withMatrix, type Gradient } from './gradient';
import { centeredStrokeBitmap, fittedSideBitmapFills, fittedSideFills, wholeShapeStrokeGradient } from './gradientPlace';
import { barBitmapFill, MISSING_BITMAP_FILL_COLOR, NO_BITMAPS, type BarBitmap, type BitmapSizes } from './bitmapFill';
import type { MediaItem, SymbolItem } from './document';
import type { PickedStyle } from './paint';
import { commitSelection, reliftParts, toggleParts, type LiftedSelection, type SelectionParts } from './selection';
import {
  HAIRLINE_THICKNESS,
  bitmapFill,
  cleanupShape,
  gradientFill,
  hatchFill,
  sameFill,
  sameHatchFill,
  sameHatchSource,
  sameStroke,
  strokeCap,
  strokeJoin,
  strokeMiter,
  strokePaintOf,
  strokeScale,
  strokeStyleItem,
  withStrokePaint,
  withStrokeStyle,
  type CapType,
  type Edge,
  type Fill,
  type HatchSource,
  type JoinType,
  type Shape,
  type Stroke,
  type StrokePattern,
  type StrokeScale,
  type StrokeStyleItem,
} from './shape';
import { FILL_ONLY_TOOLS, STROKE_ONLY_TOOLS, type ToolId } from './tools';

/** Ajustes de traço da barra: espessura, pontas, cantos, limite do canto vivo e o estilo. */
export interface StrokeSettings {
  thickness: number;
  cap: CapType;
  join: JoinType;
  miterLimit: number;
  /** o item da lista Style da barra. Com 'hairline', `thickness` é a espessura de antes (volta ao escolher outro estilo). */
  style: StrokeStyleItem;
  /** os últimos parâmetros de cada estilo usados na barra (a lista os aplica). Fábrica 6/6 e 3, não passam de uma sessão para outra. */
  dash: { readonly dash: number; readonly gap: number };
  dotSpace: number;
  /** os últimos parâmetros de cada estilo dados na barra (janela, lista com seleção, Eyedropper). Fábrica: ROUGH_DEFAULTS. */
  ragged: RaggedParams;
  stipple: StippleParams;
  hatched: HatchedParams;
  sharpCorners: boolean;
  scale: StrokeScale;
  hinting: boolean;
}
/** Traço padrão do original: 1 px, round, round, miter 3, Solid, Dashed 6/6, Dotted 3, Scale Normal, sem Hinting nem Sharp corners. */
export const DEFAULT_STROKE_SETTINGS: StrokeSettings = {
  thickness: 1,
  cap: 'round',
  join: 'round',
  miterLimit: 3,
  style: 'solid',
  dash: { dash: 6, gap: 6 },
  dotSpace: 3,
  ragged: ROUGH_DEFAULTS.ragged,
  stipple: ROUGH_DEFAULTS.stipple,
  hatched: ROUGH_DEFAULTS.hatched,
  sharpCorners: false,
  scale: 'normal',
  hinting: false,
};

/** O gesto do Color que gerou a mudança: decide as linhas "Stroke Color" no History (paintStepLines). */
export type GradientGesture = 'typeFromSolid' | 'typeSwitch' | 'addStop' | 'dragStop' | 'removeStop' | 'linearRGB' | 'overflow' | 'stopColor' | 'sample';
/**
 * 'refit': cada alvo é ajustado de novo (Type, Swatches, seletor); 'keep': quem já tem gradiente mantém a matriz (ponteiros, cor, Overflow, Linear RGB);
 * 'others': cada região é ajustada de novo, menos a que já tem este gradiente (gradientLookKey igual), que fica inteira como está (Eyedropper).
 */
export type GradientFit = 'refit' | 'keep' | 'others';

/** Uma mudança pedida por um dos quatro caminhos (Properties, Color, Swatches, Tools). */
export type PaintChange =
  | { kind: 'fillColor'; color: string }
  | { kind: 'noFill' }
  | { kind: 'strokeColor'; color: string }
  | { kind: 'noStroke' }
  | { kind: 'thickness'; thickness: number }
  | { kind: 'cap'; cap: CapType }
  | { kind: 'join'; join: JoinType }
  | { kind: 'miterLimit'; miterLimit: number }
  /** lista Style: Solid (pattern null), Dashed ou Dotted; `thickness` = a que um Hairline selecionado recebe (a da barra). */
  | { kind: 'strokePattern'; pattern: StrokePattern | null; thickness: number }
  /** lista Style: Hairline (sem padrão, espessura HAIRLINE_THICKNESS). */
  | { kind: 'hairline' }
  /** OK da janela Stroke Style: padrão, espessura e Sharp corners em todos os traços. */
  | { kind: 'strokeDialog'; pattern: StrokePattern | null; thickness: number; sharpCorners: boolean }
  | { kind: 'strokeScale'; scale: StrokeScale }
  | { kind: 'strokeHinting'; hinting: boolean }
  | { kind: 'fillGradient'; gradient: Gradient; fit: GradientFit; gesture: GradientGesture; solid?: string }
  /** O Color em Type Bitmap (a lista ou o Type): o bitmap 1:1 centrado na caixa de cada região. 'others': a região que já tem o mesmo bitmap fica como está. */
  | { kind: 'fillBitmap'; bitmap: BarBitmap; fit?: 'others' }
  /** O traço inteiro (cor ou gradiente com a matriz que veio, espessura e estilo) em cada traço selecionado. Aresta sem traço continua sem. */
  | { kind: 'wholeStroke'; stroke: Stroke }
  /** O Color em Type Hatch (a lista ou o Type) ou a cor das linhas de uma pronta: a hachura, com a cor só da pronta. A região que já tem a mesma fonte mantém a matriz; as outras recebem a identidade. */
  | { kind: 'fillHatch'; source: HatchSource; color?: string }
  | { kind: 'strokeGradient'; gradient: Gradient; fit: GradientFit; gesture: GradientGesture }
  /** O Color em Type Bitmap na caixa do traço: o traço que já tem bitmap troca o item e mantém a matriz (sempre repetido); os outros recebem o 1:1 centrado na forma inteira. */
  | { kind: 'strokeBitmap'; bitmap: BarBitmap };

/** "Sem cor": a mudança que apaga e solta a seleção (no original nada fica selecionado depois dela). */
export const isClearChange = (c: PaintChange): boolean => c.kind === 'noFill' || c.kind === 'noStroke';

/** Quais partes de uma aresta a mudança alcança: os dois lados do preenchimento e o traço. */
interface Reach {
  left: boolean;
  right: boolean;
  stroke: boolean;
}
const EVERYTHING: Reach = { left: true, right: true, stroke: true };

// A cor sólida nova tira o gradiente: só é "igual" quem não tem gradiente e já tem a cor.
const recolor = (f: Fill | null, color: string): Fill | null => (f && (f.gradient || f.bitmap || f.hatch || f.color !== color) ? { color } : f);

/** O traço com só o atributo da mudança trocado; o mesmo objeto quando o valor efetivo já é o pedido. */
function restyle(t: Stroke, c: PaintChange): Stroke | null {
  switch (c.kind) {
    case 'wholeStroke': {
      // O traço que já tem o bitmap pego mantém a matriz dele, como na troca pelo Color.
      const next = c.stroke.bitmap && t.bitmap?.mediaId === c.stroke.bitmap.mediaId ? { ...c.stroke, bitmap: t.bitmap } : c.stroke;
      return sameStroke(t, next) ? t : next;
    }
    case 'noStroke':
      return null;
    case 'strokeColor':
      return t.color === c.color && !t.gradient && !t.bitmap ? t : withStrokePaint(t, { color: c.color });
    case 'thickness':
      return t.thickness === c.thickness ? t : { ...t, thickness: c.thickness };
    case 'cap':
      return strokeCap(t) === c.cap ? t : { ...t, cap: c.cap };
    case 'join':
      return strokeJoin(t) === c.join ? t : { ...t, join: c.join };
    case 'miterLimit':
      return strokeMiter(t) === c.miterLimit ? t : { ...t, miterLimit: c.miterLimit };
    case 'strokePattern': {
      // Um Hairline selecionado recebe a espessura guardada na barra (escolha do Flush); os outros mantêm a deles.
      const base = strokeStyleItem(t) === 'hairline' ? { ...t, thickness: c.thickness } : t;
      return withStrokeStyle(base, { pattern: c.pattern });
    }
    case 'hairline':
      return t.thickness === HAIRLINE_THICKNESS && !t.pattern ? t : withStrokeStyle({ ...t, thickness: HAIRLINE_THICKNESS }, { pattern: null });
    case 'strokeDialog':
      return withStrokeStyle(t.thickness === c.thickness ? t : { ...t, thickness: c.thickness }, { pattern: c.pattern, sharpCorners: c.sharpCorners });
    case 'strokeScale':
      return withStrokeStyle(t, { scale: c.scale });
    case 'strokeHinting':
      return withStrokeStyle(t, { hinting: c.hinting });
    default:
      return t;
  }
}

/** Os gradientes já ajustados de uma mudança fillGradient/strokeGradient: o Fill de cada lado e o gradiente do traço. */
interface Fit {
  fills?: ReadonlyMap<string, Fill>;
  stroke?: Gradient;
  /** O traço da barra com o bitmap centrado na forma inteira, para quem não tinha bitmap. */
  tiled?: Fill;
  /** Os traços já trocados, um por traço de origem: as arestas de um mesmo traço continuam compartilhando o objeto. */
  inked: Map<Stroke, Stroke>;
  /** As hachuras já postas, um Fill por Fill de origem (as regiões que dividiam o objeto continuam dividindo). */
  hatched?: Map<Fill, Fill>;
}

/** O preenchimento com a hachura da mudança: a mesma fonte mantém a matriz (só a cor muda), outra fonte recebe a identidade; o mesmo Fill se nada muda. */
function hatchedFill(old: Fill, c: Extract<PaintChange, { kind: 'fillHatch' }>): Fill {
  const color = 'preset' in c.source && c.color !== undefined ? c.color : undefined;
  const matrix = old.hatch && sameHatchSource(old.hatch.source, c.source) ? old.hatch.matrix : IDENTITY;
  const next = { source: c.source, matrix, ...(color !== undefined ? { color } : {}) };
  return sameHatchFill(next, old.hatch) ? old : hatchFill(next);
}

/** O traço com a tinta em gradiente do Fit: com 'keep' quem já tem gradiente mantém a matriz dele. */
function inkedStroke(t: Stroke, c: Extract<PaintChange, { kind: 'strokeGradient' }>, fit: Fit): Stroke {
  let next = fit.inked.get(t);
  if (!next) {
    const g = c.fit === 'keep' && t.gradient ? withMatrix(c.gradient, t.gradient.matrix) : fit.stroke!;
    const made = withStrokePaint(t, gradientFill(g));
    fit.inked.set(t, (next = sameStroke(made, t) ? t : made));
  }
  return next;
}

/** O traço com o bitmap da mudança: quem já tem bitmap troca o item e mantém a matriz; os outros levam o do Fit. O mesmo objeto se nada muda. */
function tiledStroke(t: Stroke, c: Extract<PaintChange, { kind: 'strokeBitmap' }>, fit: Fit): Stroke {
  let next = fit.inked.get(t);
  if (!next) {
    const made = withStrokePaint(t, t.bitmap ? bitmapFill({ mediaId: c.bitmap.mediaId, matrix: t.bitmap.matrix }) : fit.tiled!);
    fit.inked.set(t, (next = sameStroke(made, t) ? t : made));
  }
  return next;
}

/** A aresta repintada só no que `reach` alcança; a mesma aresta se nada mudou. */
function paintEdge(e: Edge, c: PaintChange, reach: Reach, index: number, fit: Fit): Edge {
  let { left, right, stroke } = e;
  if (c.kind === 'fillGradient' || c.kind === 'fillBitmap') {
    const pick = (old: Fill | null, key: string): Fill | null => {
      const next = old && fit.fills?.get(key);
      return next && !sameFill(next, old) ? next : old;
    };
    if (reach.left) left = pick(left, `${index}L`);
    if (reach.right) right = pick(right, `${index}R`);
  } else if (c.kind === 'fillHatch') {
    const pick = (old: Fill | null): Fill | null => {
      if (!old) return old;
      let next = fit.hatched!.get(old);
      if (!next) fit.hatched!.set(old, (next = hatchedFill(old, c)));
      return next;
    };
    if (reach.left) left = pick(left);
    if (reach.right) right = pick(right);
  } else if (c.kind === 'strokeGradient') {
    if (reach.stroke && stroke) stroke = inkedStroke(stroke, c, fit);
  } else if (c.kind === 'strokeBitmap') {
    if (reach.stroke && stroke) stroke = tiledStroke(stroke, c, fit);
  } else if (c.kind === 'fillColor') {
    if (reach.left) left = recolor(left, c.color);
    if (reach.right) right = recolor(right, c.color);
  } else if (c.kind === 'noFill') {
    if (reach.left) left = null;
    if (reach.right) right = null;
  } else if (reach.stroke && stroke) stroke = restyle(stroke, c);
  return left === e.left && right === e.right && stroke === e.stroke ? e : { ...e, left, right, stroke };
}

/** A forma com cada aresta repintada em `reach(i)`; a própria forma se nenhuma mudou. Não mexe na geometria nem em `run`. */
function paintEdges(shape: Shape, c: PaintChange, reach: (i: number) => Reach, fit: Fit): Shape {
  let changed = false;
  const edges = shape.edges.map((e, i) => {
    const next = paintEdge(e, c, reach(i), i, fit);
    if (next !== e) changed = true;
    return next;
  });
  return changed ? { edges } : shape;
}

/**
 * A mudança aplicada a TODA a forma (um Drawing Object inteiro; a parte flutuante, que só tem o selecionado):
 * fillColor troca a cor de cada lado com preenchimento (lado vazio continua vazio); noFill esvazia todos os lados;
 * strokeColor, thickness, cap, join e miterLimit trocam só o próprio atributo de cada aresta com traço (aresta sem traço
 * continua sem); noStroke tira todos os traços. Aresta que não muda (valor efetivo igual) mantém a identidade; nada mudou
 * → devolve o próprio `shape`. Não limpa nem funde.
 */
export function repaintShape(shape: Shape, change: PaintChange, whole: Shape = shape): Shape {
  return paintEdges(shape, change, () => EVERYTHING, fitFor(shape, change, 'all', whole));
}

/**
 * Os gradientes de `change` ajustados: cada região à sua caixa (os lados de `sides` em `shape`) e o traço à forma inteira
 * `whole` (todo o desenho solto, com a espessura). Outras mudanças não precisam de ajuste.
 */
function fitFor(shape: Shape, change: PaintChange, sides: ReadonlySet<string> | 'all', whole: Shape): Fit {
  if (change.kind === 'fillGradient') return { fills: fittedSideFills(shape, sides, change.gradient, change.fit === 'keep', change.solid, change.fit === 'others'), inked: new Map() };
  if (change.kind === 'fillBitmap') return { fills: fittedSideBitmapFills(shape, sides, change.bitmap, change.fit === 'others'), inked: new Map() };
  if (change.kind === 'strokeGradient') return { stroke: wholeShapeStrokeGradient(whole, change.gradient), inked: new Map() };
  if (change.kind === 'fillHatch') return { hatched: new Map(), inked: new Map() };
  if (change.kind === 'strokeBitmap') {
    return { tiled: strokePaintOf(centeredStrokeBitmap(barStrokePaint(change.bitmap), whole)), inked: new Map() };
  }
  return { inked: new Map() };
}

/** O bitmap escolhido como tinta de traço, na base da barra (a origem). */
const barStrokePaint = (bitmap: BarBitmap): Stroke => ({ ...barBitmapFill(bitmap), thickness: 0 });

/** A aresta separa alguma coisa: tem traço ou cores diferentes dos dois lados (o que `cleanupShape` mantém). */
const separates = (e: Edge): boolean => !!e.stroke || !sameFill(e.left, e.right);

/**
 * A seleção levantada repintada: em `original`, só os lados de `parts.fills` (mudanças de preenchimento) ou as arestas de
 * `parts.strokes` (mudanças de traço); `floating` inteira por repaintShape (no lugar: o deslocamento e a Free Transform
 * continuam valendo). `rest`, `parts`, `dx`, `dy` e `transform` não mudam. Em fillColor, `keep` ganha os índices de
 * `original` que deixaram de separar algo por causa desta mudança (antes: traço ou cores diferentes; depois: sem traço e a
 * mesma cor dos dois lados), para `commitSelection` parada não juntar as regiões.
 * A seleção repintada leva `repainted` (o documento ainda não tem as cores novas: a Subselection a solta antes de editar).
 * null = nada mudou (a seleção não tem o atributo, ou o valor é o mesmo).
 */
export function repaintLifted(s: LiftedSelection, change: PaintChange): LiftedSelection | null {
  // o traço em gradiente é ajustado à forma inteira do desenho solto, a mesma matriz em `original` e em `floating`.
  const fit = fitFor(s.original, change, s.parts.fills, s.original);
  const original = paintEdges(s.original, change, (i) => ({ left: s.parts.fills.has(`${i}L`), right: s.parts.fills.has(`${i}R`), stroke: s.parts.strokes.has(i) }), fit);
  const floating = repaintShape(s.floating, change, s.original);
  if (original === s.original && floating === s.floating) return null;
  const { keep: _old, ...rest } = s;
  let keep = s.keep;
  if (isClearChange(change) && keep) {
    // "Sem cor" apaga na hora a aresta que ficou sem nada: o keep de uma repintura anterior não a segura.
    const next = new Set([...keep].filter((i) => {
      const e = original.edges[i];
      return !e || !!e.stroke || !!e.left || !!e.right;
    }));
    keep = next.size ? next : undefined;
  }
  if (change.kind === 'fillColor' || change.kind === 'fillGradient' || change.kind === 'fillBitmap' || change.kind === 'fillHatch') {
    const next = new Set(s.keep);
    s.original.edges.forEach((e, i) => {
      const painted = original.edges[i]!;
      if (painted !== e && separates(e) && !separates(painted)) next.add(i);
    });
    keep = next.size ? next : undefined;
  }
  return { ...rest, original, floating, repainted: true, ...(keep ? { keep } : {}) };
}

/** O que de uma seleção a mudança alcança: só os campos de texto, ou só a parte solta e os Drawing Objects. */
export type RepaintTarget = 'text' | 'shapes';

/** só o fillColor (sólido, com alfa) pinta o texto. O mesmo elemento quando nada muda. */
function repaintText(e: FrameElement, change: PaintChange): FrameElement {
  if (change.kind !== 'fillColor' || !e.text) return e;
  const color = canonicalColor(change.color);
  if (color === undefined || e.text.runs.every((r) => r.fillColor === color)) return e;
  return { ...e, text: { ...e.text, runs: tidyRuns(e.text.runs.map((r) => (r.fillColor === color ? r : { ...r, fillColor: color })), e.text.runs[0]!) } };
}

/**
 * A mudança na seleção de um quadro: a parte solta por repaintLifted; cada Drawing Object selecionado inteiro por
 * repaintShape na forma dele, sem incorporar a matriz (o traço não escala, a geometria não muda); grupos comuns intactos
 * (o original os ignora). Mudança comum: `content.shape` não muda (a parte solta repintada fica na seleção levantada até soltar)
 * e a seleção continua com as mesmas partes e os mesmos `groups`. isClearChange: a parte solta é solta já repintada
 * (`content.shape = commitSelection(...)`, que apaga as arestas sem nada), o Drawing Object passa por cleanupShape e some se
 * ficar sem arestas, e `selection` é null. null = nada mudou em nada (só grupos, atributo ausente, valor igual): quem chama
 * não grava passo de Desfazer. `only`: só os campos de texto, ou só a parte solta e os Drawing Objects; ausente = tudo.
 */
export function repaintFrameSelection(content: FrameContent, sel: FrameSelection, change: PaintChange, only?: RepaintTarget): FrameEdit | null {
  const clear = isClearChange(change);
  const loose = only !== 'text' && hasShapeParts(sel) ? repaintLifted(sel.lifted, change) : null;
  const picked = new Set(sel.groups);
  let objectChanged = false;
  const elements = content.elements.flatMap((e, i): FrameElement[] => {
    // o campo de texto escolhido recebe a cor de preenchimento em todas as letras; gradiente, sem cor e traço não mexem no texto.
    if (picked.has(i) && e.text) {
      if (only === 'shapes') return [e];
      const painted = repaintText(e, change);
      if (painted !== e) objectChanged = true;
      return [painted];
    }
    if (only === 'text' || !picked.has(i) || !isDrawingObject(e)) return [e];
    const painted = repaintShape(e.shape, change);
    if (painted === e.shape) return [e];
    objectChanged = true;
    const shape = clear ? cleanupShape(painted) : painted;
    const next: FrameElement = { ...e, shape };
    return clear && isEmptyGroup(next) ? [] : [next];
  });
  if (!loose && !objectChanged) return null;
  // O mesmo objeto de conteúdo quando nada nele mudou (mudança comum só na parte solta): quem chama não precisa regravar o quadro.
  const framed = (shape: Shape): FrameContent => (shape === content.shape && !objectChanged ? content : { shape, elements: objectChanged ? elements : content.elements });
  if (!clear) return { content: framed(content.shape), selection: { ...sel, lifted: loose ?? sel.lifted } };
  const shape = hasShapeParts(sel) ? commitSelection(loose ?? sel.lifted) : content.shape;
  return { content: framed(shape), selection: null };
}

/**
 * Shift+clique numa parte do desenho solto com a seleção parada: alterna `clicked` nas partes selecionadas (toggleParts) e refaz a
 * seleção sobre o mesmo `original`, então a marca de repintada continua. Sobrando parte solta, só troca a seleção e o conteúdo é o
 * mesmo objeto. Tirou a última: a cor repintada só existe na seleção levantada de antes (`content.shape` ainda tem as cores antigas,
 * e quem trata "só grupos" ou nada selecionado toma o desenho solto como já gravado), então a seleção é solta (commitSelection) e
 * funde no desenho, sem passo de Desfazer: a repintura já gravou o dela. Os grupos selecionados seguem (groupsOnly sobre a forma
 * fundida); sem eles, `selection` é null. Pré-condição: a seleção não foi movida nem transformada (o StageArea só chama assim).
 */
export function toggleSelectedParts(content: FrameContent, sel: FrameSelection, clicked: SelectionParts): FrameEdit {
  const next: FrameSelection = { lifted: reliftParts(sel.lifted, toggleParts(sel.lifted.parts, clicked)), groups: sel.groups };
  if (hasShapeParts(next)) return { content, selection: next };
  const shape = commitSelection(sel.lifted);
  return { content: { shape, elements: content.elements }, selection: sel.groups.length ? groupsOnly(shape, sel.groups) : null };
}

/** A barra de ferramentas: a cor guardada continua quando "No color" está ligado (o Brush e o Paint Bucket a usam). */
export interface ToolbarPaint {
  fillColor: string;
  noFill: boolean;
  strokeColor: string;
  noStroke: boolean;
  stroke: StrokeSettings;
  /** o preenchimento da barra é este gradiente (o Color e o Swatches dão identidade; o Eyedropper, a matriz da origem). Ausente = `fillColor`. */
  fillGradient?: Gradient;
  strokeGradient?: Gradient;
  /** O traço da barra é este bitmap. Nunca junto de `strokeGradient`. Ausente = `strokeColor` ou `strokeGradient`. */
  strokeBitmap?: BarBitmap;
  /** o último gradiente do Color (Solid → Linear parte dele); ausente = DEFAULT_GRADIENT. */
  lastGradient?: Gradient;
  /** O preenchimento da barra é este bitmap (Color: Type ou célula da lista). Nunca junto de `fillGradient`. Ausente = `fillColor` ou `fillGradient`. */
  fillBitmap?: BarBitmap;
  /** O último bitmap escolhido (o Type Bitmap volta a ele, também depois de Solid ou de um gradiente). Ausente = o primeiro da lista. */
  lastBitmap?: string;
  /** O preenchimento da barra é esta hachura (com a identidade; a cor das linhas da pronta é `fillColor`). Nunca junto de `fillGradient` nem de `fillBitmap`. */
  fillHatch?: HatchSource;
  /** A última hachura escolhida (o Type Hatch volta a ela). Ausente = DEFAULT_HATCH. */
  lastHatch?: HatchSource;
}
/** Barra de um documento novo: preenchimento #7b7b7b, traço #000000 e DEFAULT_STROKE_SETTINGS. */
export const DEFAULT_TOOLBAR: ToolbarPaint = { fillColor: '#7b7b7b', noFill: false, strokeColor: '#000000', noStroke: false, stroke: DEFAULT_STROKE_SETTINGS };

/**
 * o fillGradient sem `solid` leva a cor sólida da barra naquele momento (o original a guarda no estilo quando o gradiente é posto;
 * o painel Info a mostra). As outras mudanças voltam iguais; o App passa toda mudança por aqui antes de repintar.
 */
export function withBarSolid(change: PaintChange, t: ToolbarPaint): PaintChange {
  return change.kind === 'fillGradient' && change.solid === undefined ? { ...change, solid: t.fillColor } : change;
}

/**
 * A barra depois da mudança: só o atributo mudado (fillColor → cor e noFill false; noFill → noFill true, a cor fica;
 * strokeColor → cor e noStroke false; noStroke → noStroke true; thickness, cap, join e miterLimit → só o ajuste, noStroke
 * como estava). Vale com ou sem seleção e mesmo quando nada foi repintado.
 */
export function toolbarAfter(t: ToolbarPaint, change: PaintChange): ToolbarPaint {
  switch (change.kind) {
    case 'fillGradient': {
      const { fillBitmap: _b, fillHatch: _h, ...rest } = t;
      return { ...rest, fillGradient: gradientLook(change.gradient), lastGradient: gradientLook(change.gradient), noFill: false };
    }
    case 'fillBitmap': {
      const { fillGradient: _g, fillHatch: _h, ...rest } = t;
      return { ...rest, fillBitmap: change.bitmap, lastBitmap: change.bitmap.mediaId, noFill: false };
    }
    case 'fillHatch': {
      const { fillGradient: _g, fillBitmap: _b, ...rest } = t;
      return { ...rest, fillHatch: change.source, lastHatch: change.source, fillColor: change.color ?? t.fillColor, noFill: false };
    }
    case 'strokeGradient': {
      const { strokeBitmap: _t, ...rest } = t;
      return { ...rest, strokeGradient: gradientLook(change.gradient), lastGradient: gradientLook(change.gradient), noStroke: false };
    }
    case 'strokeBitmap': {
      const { strokeGradient: _g, ...rest } = t;
      return { ...rest, strokeBitmap: change.bitmap, lastBitmap: change.bitmap.mediaId, noStroke: false };
    }
    case 'wholeStroke':
      return toolbarWithStroke(t, change.stroke);
    case 'fillColor': {
      const { fillGradient: _g, fillBitmap: _b, fillHatch: _h, ...rest } = t;
      return { ...rest, fillColor: change.color, noFill: false };
    }
    case 'noFill':
      return { ...t, noFill: true };
    case 'strokeColor': {
      const { strokeGradient: _g, strokeBitmap: _t, ...rest } = t;
      return { ...rest, strokeColor: change.color, noStroke: false };
    }
    case 'noStroke':
      return { ...t, noStroke: true };
    case 'thickness':
      // Digitar uma espessura com o Hairline escolhido vira Solid com ela.
      return { ...t, stroke: { ...t.stroke, thickness: change.thickness, ...(t.stroke.style === 'hairline' ? { style: 'solid' as const } : {}) } };
    case 'cap':
      return { ...t, stroke: { ...t.stroke, cap: change.cap } };
    case 'join':
      return { ...t, stroke: { ...t.stroke, join: change.join } };
    case 'miterLimit':
      return { ...t, stroke: { ...t.stroke, miterLimit: change.miterLimit } };
    case 'strokePattern':
      return {
        ...t,
        stroke: {
          ...t.stroke,
          style: change.pattern ? patternItem(change.pattern) : 'solid',
          ...rememberPattern(change.pattern),
        },
      };
    case 'hairline':
      return { ...t, stroke: { ...t.stroke, style: 'hairline' } };
    case 'strokeDialog': {
      const hairline = !change.pattern && change.thickness === HAIRLINE_THICKNESS;
      return {
        ...t,
        stroke: {
          ...t.stroke,
          style: change.pattern ? patternItem(change.pattern) : hairline ? 'hairline' : 'solid',
          ...rememberPattern(change.pattern),
          // A espessura de antes do Hairline fica guardada na barra.
          ...(hairline ? {} : { thickness: change.thickness }),
          sharpCorners: change.sharpCorners,
        },
      };
    }
    case 'strokeScale':
      return { ...t, stroke: { ...t.stroke, scale: change.scale } };
    case 'strokeHinting':
      return { ...t, stroke: { ...t.stroke, hinting: change.hinting } };
  }
}

/** A barra com o Hinting do traço trocado (o padrão das Preferences); o mesmo objeto quando já é esse. Só o Hinting muda. */
export const toolbarWithHinting = (t: ToolbarPaint, hinting: boolean): ToolbarPaint => (t.stroke.hinting === hinting ? t : toolbarAfter(t, { kind: 'strokeHinting', hinting }));

/** O item da lista Style de um padrão (o Stipple é "Stippled" na lista). */
const patternItem = (p: StrokePattern): StrokeStyleItem => (p.kind === 'stipple' ? 'stippled' : p.kind);

/** o que a memória da barra guarda de um padrão: os parâmetros do estilo dele (cada estilo com os seus). */
function rememberPattern(p: StrokePattern | null | undefined): Partial<StrokeSettings> {
  if (!p) return {};
  switch (p.kind) {
    case 'dashed':
      return { dash: { dash: p.dash, gap: p.gap } };
    case 'dotted':
      return { dotSpace: p.space };
    case 'ragged':
      return { ragged: { pattern: p.pattern, waveHeight: p.waveHeight, waveLength: p.waveLength } };
    case 'stipple':
      return { stipple: { dotSize: p.dotSize, variation: p.variation, density: p.density } };
    case 'hatched':
      return { hatched: { hatchThickness: p.hatchThickness, space: p.space, jiggle: p.jiggle, rotate: p.rotate, curve: p.curve, length: p.length } };
  }
}

/** O padrão do item da lista Style com os parâmetros da memória da barra; null para Solid e Hairline. */
function itemPattern(s: StrokeSettings, item: StrokeStyleItem): StrokePattern | null {
  switch (item) {
    case 'dashed':
      return { kind: 'dashed', dash: s.dash.dash, gap: s.dash.gap };
    case 'dotted':
      return { kind: 'dotted', space: s.dotSpace };
    case 'ragged':
      return { kind: 'ragged', ...s.ragged };
    case 'stippled':
      return { kind: 'stipple', ...s.stipple };
    case 'hatched':
      return { kind: 'hatched', ...s.hatched };
    default:
      return null;
  }
}

/**
 * O traço da barra (sem a cor "No color"): o Hairline vira HAIRLINE_THICKNESS sem padrão; Dashed e Dotted levam os parâmetros
 * da memória da barra; normalizado por withStrokeStyle (sem chaves para Solid, Scale normal e os desligados). todo lugar
 * que monta um traço da barra passa por aqui (espalhar `t.stroke` num Stroke levaria os campos da barra para o documento).
 */
export function toolbarStroke(t: ToolbarPaint): Stroke {
  const s = t.stroke;
  const pattern = itemPattern(s, s.style);
  const base: Stroke = { color: t.strokeColor, thickness: s.style === 'hairline' ? HAIRLINE_THICKNESS : s.thickness, cap: s.cap, join: s.join, miterLimit: s.miterLimit };
  return withStrokeStyle(base, { pattern, sharpCorners: s.sharpCorners, scale: s.scale, hinting: s.hinting });
}

/**
 * A mudança de um item da lista Style com a barra de agora (os parâmetros da memória, a espessura guardada). `selected` = a lista
 * está mostrando uma seleção com traço: Ragged, Stippled e Hatched aplicam os de fábrica; sem seleção,
 * a memória da barra. Os outros itens.
 */
export function styleListChange(t: ToolbarPaint, item: StrokeStyleItem, selected = false): PaintChange {
  const s = t.stroke;
  if (item === 'hairline') return { kind: 'hairline' };
  const from = selected && (item === 'ragged' || item === 'stippled' || item === 'hatched') ? { ...s, ragged: ROUGH_DEFAULTS.ragged, stipple: ROUGH_DEFAULTS.stipple, hatched: ROUGH_DEFAULTS.hatched } : s;
  return { kind: 'strokePattern', pattern: itemPattern(from, item), thickness: s.thickness };
}

/** O valor que o campo e o slider Stroke mostram: abaixo de STROKE_THICKNESS_LIMITS.min (o Hairline), o mínimo (0.10). */
export const shownThickness = (thickness: number): number => (thickness < STROKE_THICKNESS_LIMITS.min ? STROKE_THICKNESS_LIMITS.min : thickness);

/** O resumo que o Properties de uma ferramenta mostra (a barra), no formato de paintSummary. */
export function toolbarStrokeSummary(t: ToolbarPaint): StrokeSummary {
  const shown = toolbarStroke(t);
  return {
    color: t.strokeColor,
    ...(t.strokeGradient ? { gradient: t.strokeGradient } : {}),
    ...(t.strokeBitmap ? { bitmap: t.strokeBitmap.mediaId } : {}),
    thickness: shown.thickness,
    cap: strokeCap(shown),
    join: strokeJoin(shown),
    miterLimit: strokeMiter(shown),
    style: strokeStyleItem(shown),
    shown,
    scale: strokeScale(shown),
    hinting: !!shown.hinting,
  };
}

/**
 * O estilo que a ferramenta `tool` usa para desenhar (e o que as caixas mostram): "No color" do traço não vale para as de
 * STROKE_ONLY_TOOLS e o do preenchimento não vale para as de FILL_ONLY_TOOLS (como o original com no-color*.json). O
 * traço leva os quatro ajustes.
 */
export function toolbarStyle(t: ToolbarPaint, tool: ToolId): { fill: Fill | null; stroke: Stroke | null } {
  const fill = t.noFill && !FILL_ONLY_TOOLS.has(tool) ? null : t.fillBitmap ? barBitmapFill(t.fillBitmap) : t.fillHatch ? barHatchFill(t.fillHatch, t.fillColor) : t.fillGradient ? gradientFill(t.fillGradient, t.fillColor) : { color: t.fillColor };
  const base: Stroke = toolbarStroke(t);
  const paint = t.strokeBitmap ? barBitmapFill(t.strokeBitmap) : t.strokeGradient ? gradientFill(t.strokeGradient) : null;
  const stroke = t.noStroke && !STROKE_ONLY_TOOLS.has(tool) ? null : paint ? withStrokePaint(base, paint) : base;
  return { fill, stroke };
}

/** O preenchimento da barra com a hachura escolhida: a identidade (o desenho fica preso à origem); a pronta leva a cor das linhas, a de símbolo não tem cor. */
const barHatchFill = (source: HatchSource, color: string): Fill => hatchFill({ source, matrix: IDENTITY, ...('preset' in source ? { color } : {}) });

/** Limites da espessura do traço no Properties (campo e slider): 0,1 a 200 px. Única fonte; o SidePanels importa daqui. */
export const STROKE_THICKNESS_LIMITS = { min: 0.1, max: 200 } as const;
/** Limites do Miter no Properties (0, -4 e letra viram 1; 100 vira 60). */
export const MITER_LIMITS = { min: 1, max: 60 } as const;

/** O que o Properties aceita na espessura do traço: 0,1 a 200 px, com duas casas. */
export const clampThickness = (v: number): number => Math.min(STROKE_THICKNESS_LIMITS.max, Math.max(STROKE_THICKNESS_LIMITS.min, Math.round(v * 100) / 100));
/** O que o Properties aceita no Miter: 1 a 60. Não arredonda: o original guarda os decimais. */
export const clampMiterLimit = (v: number): number => Math.min(MITER_LIMITS.max, Math.max(MITER_LIMITS.min, v));

/**
 * O texto confirmado no campo Miter vira o valor guardado: vírgula vale ponto; o que não é número
 * finito (letra, vazio) vira o mínimo; o resto passa por clampMiterLimit, com os decimais.
 */
export function parseMiterText(text: string): number {
  const n = Number(text.trim().replace(',', '.'));
  return Number.isFinite(n) && text.trim() !== '' ? clampMiterLimit(n) : MITER_LIMITS.min;
}

/** O texto do número Miter no Properties: o inteiro mais próximo (2,4 vira "2", 2,5 e 2,6 viram "3"); misturado, vazio. */
export const miterFieldText = (v: number | 'mixed'): string => (v === 'mixed' ? '' : String(Math.round(v)));

/** Um gesto no campo Miter do Properties. `text` null = confirmado sem ter digitado nada. */
export type MiterFieldGesture = { kind: 'open' } | { kind: 'confirm'; text: string | null } | { kind: 'cancel' };

/**
 * O que o gesto grava e muda, como no original: abrir grava um passo "Filter Order" vazio; confirmar grava
 * outro, mesmo com o valor igual; o Esc não grava nada. `records` só vale com seleção: quem chama não grava passo sem ela.
 */
export function miterFieldStep(g: MiterFieldGesture): { records: boolean; change: PaintChange | null } {
  if (g.kind === 'open') return { records: true, change: null };
  if (g.kind === 'cancel') return { records: false, change: null };
  return { records: true, change: g.text === null ? null : { kind: 'miterLimit', miterLimit: parseMiterText(g.text) } };
}

// ---- Alfa de cor: quem decide a cor que o Color mostra e aplica ----

export type PaintTarget = 'fill' | 'stroke';

/** A cor `color` no atributo `target`; null = "sem cor" (noFill/noStroke). */
export const colorChangeFor = (target: PaintTarget, color: string | null): PaintChange =>
  color === null ? { kind: target === 'fill' ? 'noFill' : 'noStroke' } : { kind: target === 'fill' ? 'fillColor' : 'strokeColor', color };

/**
 * A cor que o painel Color mostra e de onde partem Alpha, R, G e B: a da seleção (`selection`, firstPaintColors) quando ela
 * tem o atributo; senão a da barra para a ferramenta ativa (`bar`, a cor de toolbarStyle; null = "sem cor").
 */
export function colorPanelColor(target: PaintTarget, selection: PaintColors | null, bar: string | null): string | null {
  const own = selection ? selection[target] : null;
  return own ?? bar;
}

/**
 * Clique numa amostra do Swatches: a cor da amostra, com o alfa dela, no atributo do Color; null (nada muda) com o Color em "sem cor".
 * As amostras de fábrica são opacas (a regra conferida "volta a 100%" vale para elas); uma amostra com alfa acrescentada pelo clique no vazio o conserva.
 */
export function swatchesChange(target: PaintTarget, shown: string | null, swatch: string): PaintChange | null {
  return shown === null ? null : colorChangeFor(target, canonicalColor(swatch) ?? swatch);
}

/** A barra com o traço inteiro pego pelo Eyedropper. */
function toolbarWithStroke(t: ToolbarPaint, picked: Stroke): ToolbarPaint {
  const { color, thickness, cap = 'round', join = 'round', miterLimit = 3, gradient, pattern } = picked;
  const item = strokeStyleItem(picked);
  // o gradiente do traço pego vai para a barra com a matriz da origem (o original a mostra assim).
  // Um traço de bitmap não traz o tamanho do item: a tinta da barra fica (o Eyedropper a põe antes, com o tamanho).
  const { strokeBitmap: _t, ...untiled } = t;
  const painted: ToolbarPaint = gradient
    ? { ...untiled, strokeGradient: gradient, lastGradient: gradientLook(gradient), noStroke: false }
    : picked.bitmap
      ? { ...t, noStroke: false }
      : toolbarAfter(t, { kind: 'strokeColor', color });
  // leva também o estilo, o parâmetro do padrão (na memória da barra), Sharp corners, Scale e Hinting; do Hairline fica a espessura de antes.
  const stroke: StrokeSettings = {
    ...t.stroke,
    thickness: item === 'hairline' ? t.stroke.thickness : thickness,
    cap,
    join,
    miterLimit,
    style: item,
    ...rememberPattern(pattern),
    sharpCorners: !!picked.sharpCorners,
    scale: strokeScale(picked),
    hinting: !!picked.hinting,
  };
  return { ...painted, stroke };
}

/**
 * Eyedropper: o estilo pego vai para a barra, com o alfa (a cor inteira), e a ferramenta seguinte é o Ink Bottle ou o Paint Bucket. Preenchimento de bitmap:
 * a barra fica com { mediaId, width, height } do item (`bitmaps`), repetido, sem gradiente nem hachura e com o preenchimento ligado; o último bitmap escolhido na
 * lista (`lastBitmap`) e a cor sólida da barra não mudam (a matriz da origem vai para o Lock Fill). Item que não existe: sólido MISSING_BITMAP_FILL_COLOR, como
 * o original o deixa. Pixel de um bitmap não separado: a cor sólida dele, com o alfa. O padrão de `bitmaps` não acha item nenhum: quem pode pegar bitmap passa o dele.
 */
export function toolbarAfterEyedropper(
  t: ToolbarPaint,
  picked: PickedStyle,
  hatchOn = true,
  bitmaps: BitmapSizes = NO_BITMAPS,
): { toolbar: ToolbarPaint; tool: 'inkBottle' | 'paintBucket' | 'text' } {
  if (picked.kind === 'stroke') {
    const tile = picked.stroke.bitmap;
    let bar = t;
    if (tile) {
      const size = bitmaps(tile.mediaId);
      if (!size) return { toolbar: toolbarAfter(t, { kind: 'wholeStroke', stroke: withStrokePaint(picked.stroke, { color: MISSING_BITMAP_FILL_COLOR }) }), tool: 'inkBottle' };
      // Só o item, na identidade: o original mostra a matriz da origem, mas nenhuma ferramenta a usa.
      const { strokeGradient: _g, ...rest } = t;
      bar = { ...rest, strokeBitmap: { mediaId: tile.mediaId, width: size.width, height: size.height } };
    }
    return { toolbar: toolbarAfter(bar, { kind: 'wholeStroke', stroke: picked.stroke }), tool: 'inkBottle' };
  }
  if (picked.kind === 'text') return { toolbar: toolbarAfter(t, { kind: 'fillColor', color: picked.color }), tool: 'text' };
  if (picked.kind === 'pixel') return { toolbar: toolbarAfter(t, { kind: 'fillColor', color: picked.color }), tool: 'paintBucket' };
  const bitmap = picked.fill.bitmap;
  if (bitmap) {
    const size = bitmaps(bitmap.mediaId);
    if (!size) return { toolbar: toolbarAfter(t, { kind: 'fillColor', color: MISSING_BITMAP_FILL_COLOR }), tool: 'paintBucket' };
    const { fillGradient: _g, fillHatch: _h, ...rest } = t;
    return { toolbar: { ...rest, fillBitmap: { mediaId: bitmap.mediaId, width: size.width, height: size.height }, noFill: false }, tool: 'paintBucket' };
  }
  // (decisão 10): a barra do preenchimento fica com a aparência (identidade); a matriz da origem vai para o Lock Fill (lockFillAfterEyedropper).
  if (picked.fill.gradient) {
    const { fillBitmap: _b, fillHatch: _h, ...rest } = t;
    return { toolbar: { ...rest, fillGradient: gradientLook(picked.fill.gradient), lastGradient: gradientLook(picked.fill.gradient), noFill: false }, tool: 'paintBucket' };
  }
  const hatch = picked.fill.hatch;
  // A hachura pega com as opções do Flush marcadas: a barra a recebe (a pronta com a cor das linhas). Desmarcadas, a cor é a das linhas da pronta ou a amostra.
  if (hatch && hatchOn) return { toolbar: toolbarAfter(t, { kind: 'fillHatch', source: hatch.source, ...(hatch.color !== undefined ? { color: hatch.color } : {}) }), tool: 'paintBucket' };
  return { toolbar: toolbarAfter(t, { kind: 'fillColor', color: hatch?.color ?? picked.fill.color }), tool: 'paintBucket' };
}

/** A cor sólida de uma pintura pega com o Shift: a da cor sólida; do gradiente, a lembrada (`solid`) ou a do 1º ponteiro; do bitmap, a lembrada no registro dele; da hachura, a das linhas da pronta (a de símbolo, a do bitmap). */
function solidOfPaint(fill: Fill): string {
  if (fill.bitmap) return MISSING_BITMAP_FILL_COLOR;
  if (fill.gradient) return fill.solid ?? fill.color;
  if (fill.hatch) return fill.hatch.color ?? ('symbolId' in fill.hatch.source ? MISSING_BITMAP_FILL_COLOR : fill.color);
  return fill.color;
}

/** A cor sólida do que foi pego: a que o Shift põe nas duas caixas. */
export function solidOfPicked(picked: PickedStyle): string {
  if (picked.kind === 'pixel' || picked.kind === 'text') return picked.color;
  return picked.kind === 'stroke' ? solidOfPaint(strokePaintOf(picked.stroke)) : solidOfPaint(picked.fill);
}

/**
 * Eyedropper com o Shift: a ferramenta fica (quem chama não troca) e a mesma cor sólida vai para o traço e o preenchimento, sem gradiente, bitmap, hachura nem
 * "No color" nas duas caixas; a espessura e o estilo do traço não mudam. A cor: pixel → a dele; sólida → a dela; bitmap → MISSING_BITMAP_FILL_COLOR (a lembrada no
 * registro do preenchimento, a mesma de quando o item some); gradiente → a sólida lembrada, senão a do 1º ponteiro; hachura → a das linhas da pronta, a de símbolo
 * MISSING_BITMAP_FILL_COLOR; traço → a cor dele.
 */
export function toolbarAfterEyedropperShift(t: ToolbarPaint, picked: PickedStyle): ToolbarPaint {
  const color = solidOfPicked(picked);
  return toolbarAfter(toolbarAfter(t, { kind: 'fillColor', color }), { kind: 'strokeColor', color });
}

// ---------- Trocar as cores, preto e branco, documento novo e bitmap apagado ----------

/**
 * Swap colors: o traço e o preenchimento trocam a cor, o gradiente, o bitmap e o "No color" de caixa; o último bitmap escolhido continua lembrado.
 * A hachura sai da barra (o traço não a guarda).
 */
export function toolbarAfterSwap(t: ToolbarPaint): ToolbarPaint {
  const { fillGradient, strokeGradient, fillBitmap, strokeBitmap, fillHatch: _h, ...rest } = t;
  return {
    ...rest,
    strokeColor: t.fillColor,
    fillColor: t.strokeColor,
    noStroke: t.noFill,
    noFill: t.noStroke,
    ...(fillGradient ? { strokeGradient: fillGradient } : {}),
    ...(strokeGradient ? { fillGradient: strokeGradient } : {}),
    ...(fillBitmap ? { strokeBitmap: fillBitmap } : {}),
    ...(strokeBitmap ? { fillBitmap: strokeBitmap } : {}),
  };
}

/** Black and white: traço preto e preenchimento branco, opacos, sem gradiente, bitmap nem hachura. */
export function toolbarAfterBlackWhite(t: ToolbarPaint): ToolbarPaint {
  const { fillGradient: _f, strokeGradient: _s, fillBitmap: _b, strokeBitmap: _t, fillHatch: _h, ...rest } = t;
  return { ...rest, strokeColor: '#000000', fillColor: '#ffffff', noStroke: false, noFill: false }; // doc-color: Black and white: o preto e o branco de fábrica
}

/** Preenchimento sólido a que a barra volta quando o bitmap dela some (documento novo, outra aba, item apagado). */
const BAR_AFTER_BITMAP = '#000000'; // doc-color: o preto de fábrica da barra

/**
 * Outro documento ativo (aba, New, Open, fechar): os ids de mídia são de cada documento, então a barra em bitmap volta a sólido
 * #000000 e o último bitmap é esquecido. O mesmo objeto quando nada disso estava na barra.
 */
export function toolbarAfterDocumentSwitch(t: ToolbarPaint): ToolbarPaint {
  // A hachura de símbolo é de um documento (o id); a pronta serve em qualquer um.
  const symbolHatch = t.fillHatch !== undefined && 'symbolId' in t.fillHatch;
  const symbolLast = t.lastHatch !== undefined && 'symbolId' in t.lastHatch;
  if (!t.fillBitmap && !t.strokeBitmap && t.lastBitmap === undefined && !symbolHatch && !symbolLast) return t;
  const { fillBitmap, strokeBitmap, lastBitmap: _l, fillHatch, lastHatch, ...rest } = t;
  return {
    ...rest,
    ...(fillBitmap ? { fillColor: BAR_AFTER_BITMAP } : {}),
    ...(strokeBitmap ? { strokeColor: BAR_AFTER_BITMAP } : {}),
    ...(fillHatch && !symbolHatch ? { fillHatch } : {}),
    ...(lastHatch && !symbolLast ? { lastHatch } : {}),
  };
}

/** Um símbolo de hachura que a Library não oferece mais: apagado ou que deixou de ser Hatch. */
const hatchSymbolGone = (s: HatchSource | undefined, library: readonly SymbolItem[]): boolean => s !== undefined && 'symbolId' in s && !library.some((i) => i.id === s.symbolId && i.hatch);

/**
 * A Library perdeu um símbolo Hatch (`library` é o que ficou): a barra com a hachura dele volta a sólido (a cor da barra fica) e a última hachura que
 * a Library não oferece mais é esquecida. O mesmo objeto quando nada muda.
 */
export function toolbarAfterHatchDelete(t: ToolbarPaint, library: readonly SymbolItem[]): ToolbarPaint {
  const barGone = hatchSymbolGone(t.fillHatch, library);
  const lastGone = hatchSymbolGone(t.lastHatch, library);
  if (!barGone && !lastGone) return t;
  const { fillHatch, lastHatch, ...rest } = t;
  return { ...rest, ...(fillHatch && !barGone ? { fillHatch } : {}), ...(lastHatch && !lastGone ? { lastHatch } : {}) };
}

/** As opções do Flush desmarcadas: a hachura sai da barra (a cor fica) e a última continua lembrada. O mesmo objeto sem hachura. */
export function toolbarWithoutHatch(t: ToolbarPaint): ToolbarPaint {
  if (t.fillHatch === undefined) return t;
  const { fillHatch: _h, ...rest } = t;
  return rest;
}

/**
 * Um bitmap saiu da Library (`media` é o que ficou): a barra em bitmap volta a sólido #000000 (o original voltou também com o outro
 * bitmap na barra) e o último bitmap que não está mais em `media` é esquecido. O mesmo objeto quando nada muda.
 */
export function toolbarAfterBitmapDelete(t: ToolbarPaint, media: readonly MediaItem[]): ToolbarPaint {
  const gone = t.lastBitmap !== undefined && !media.some((m) => m.kind === 'bitmap' && m.id === t.lastBitmap);
  if (!t.fillBitmap && !t.strokeBitmap && !gone) return t;
  const { fillBitmap, strokeBitmap, lastBitmap, ...rest } = t;
  return { ...rest, ...(fillBitmap ? { fillColor: BAR_AFTER_BITMAP } : {}), ...(strokeBitmap ? { strokeColor: BAR_AFTER_BITMAP } : {}), ...(gone || lastBitmap === undefined ? {} : { lastBitmap }) };
}
