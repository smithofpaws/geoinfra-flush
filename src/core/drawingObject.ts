// Drawing Objects (Object Drawing, J) e Modify > Combine Objects. Um Drawing Object é um grupo de um nível com a marca
// `drawingObject` (GroupElement): o que o original faz por dentro (no original, isGroup e isDrawingObject). Comportamento
// como o original. Código puro e imutável.

import type { TextType } from './text/field';
import { isBitmap } from './bitmap';
import { videoStreamInfo, type VideoStreamInfo } from './embeddedVideo';
import { displayView, type DisplayView } from './filters';
import { frameContentAt, pickableLayers, setFrameContent, type Doc, type FrameContent, type FrameElement, type MediaItem, type SymbolItem, type SymbolType } from './document';
import { colorEffectView, type ColorEffectView } from './colorEffect';
import type { ButtonTracking } from './document';
import { loopingView, type LoopingView } from './instanceProps';
import { instanceSizeBox } from './looping';
import { isEmptyGroup } from './editInPlace';
import { eraserPass, type EraserOptions } from './eraser';
import { quantize, type Box, type Point } from './geometry';
import type { Gradient } from './gradient';
import { bakeElement, bottomLooseLayer, groupAt, groupsOnly, hasShapeParts, instanceRegistration, isInstance, placeFrameSelection, selectionBox, stageSelectionBox, type FrameEdit, type FrameSelection } from './group';
import type { StageEdit } from './multiLayer';
import { commitSelection, cutSelect, floatingAtOffset, mainKeyFrame, partOn, placeStageSelection, stagePartFrame, stageParts, stagePartsBottomUp, withLayerPart, type PlacedSelection, type StagePart } from './selection';
import {
  cleanupShape,
  emptyShape,
  fillContour,
  mergeShapes,
  paintLook,
  strokeCap,
  strokeJoin,
  strokeMiter,
  strokeScale,
  strokeStyleItem,
  strokePaintOf,
  type CapType,
  type Fill,
  type JoinType,
  type Shape,
  type Stroke,
  type StrokeScale,
  type StrokeStyleItem,
} from './shape';
import { PROPERTIES_TOOLS, type ToolId } from './tools';

/** Cor do retângulo de destaque de um Drawing Object selecionado. */
export const DRAWING_OBJECT_HIGHLIGHT_COLOR = '#605ca8';

export const isDrawingObject = (e: FrameElement): boolean => e.drawingObject === true;

/** As cinco amostras de Highlight color de Preferences > General. */
export interface HighlightColors {
  readonly drawingObjects: string;
  readonly drawingPrimitives: string;
  readonly groups: string;
  readonly symbols: string;
  readonly otherElements: string;
}

/**
 * Fábrica: Drawing objects, Drawing primitives (fora do escopo, guardada), Groups, Symbols (instâncias) e Other elements (bitmap).
 * Os mesmos valores de DRAWING_OBJECT_/GROUP_/INSTANCE_/BITMAP_HIGHLIGHT_COLOR, em literais: os módulos de origem importam este (ciclo),
 * então uma constante lida aqui na carga pode ainda não existir; o teste confere a igualdade.
 */
export const FACTORY_HIGHLIGHT_COLORS: HighlightColors = {
  drawingObjects: '#605ca8',
  drawingPrimitives: '#a863a8',
  groups: '#1cbbb4',
  symbols: '#00a8ff',
  otherElements: '#0066ff',
};

/**
 * A cor do destaque no palco: com Use layer color a de contorno da camada (`layerOutline`); senão a amostra do tipo
 * (bitmap → Other elements, instância → Symbols, Drawing Object → Drawing objects, grupo → Groups).
 */
export function stageHighlightColor(e: FrameElement, p: { readonly useLayerColor: boolean; readonly highlight: HighlightColors }, layerOutline: string): string {
  if (p.useLayerColor) return layerOutline;
  const h = p.highlight;
  return isBitmap(e) || e.text !== undefined ? h.otherElements : isInstance(e) ? h.symbols : isDrawingObject(e) ? h.drawingObjects : h.groups;
}

/** Cor do destaque do elemento com as amostras de fábrica (a regra de hoje; o palco usa stageHighlightColor com as preferências). */
export const highlightColor = (e: FrameElement): string => stageHighlightColor(e, { useLayerColor: false, highlight: FACTORY_HIGHLIGHT_COLORS }, '');

// ---- Desenhar ----

/**
 * Um Drawing Object novo no topo de `elements`, com forma mergeShapes(emptyShape(), drawn) (o mesmo caminho do desenho
 * solto sobre um quadro vazio), selecionado (groupsOnly(content.shape, [índice novo])). O desenho solto e os outros
 * elementos não mudam: a forma nova não passa pelo desenho solto, por isso não funde com nada. null se `drawn` não tem
 * arestas.
 */
export function addDrawingObject(content: FrameContent, drawn: Shape): FrameEdit | null {
  if (drawn.edges.length === 0) return null;
  const added: FrameElement = { kind: 'group', drawingObject: true, shape: mergeShapes(emptyShape(), drawn), elements: [] };
  const elements = [...content.elements, added];
  return { content: { shape: content.shape, elements }, selection: groupsOnly(content.shape, [elements.length - 1]) };
}

/**
 * O segmento seguinte da Pen dentro do Drawing Object `index` do caminho: mergeShapes(forma dele, drawn). O resto igual.
 * Assume um objeto sem matriz (é o que a própria Pen criou; trocar de ferramenta termina o caminho, e entrar no objeto
 * incorpora a matriz).
 */
export function drawIntoObject(content: FrameContent, index: number, drawn: Shape): FrameContent {
  return setObjectShape(content, index, mergeShapes(content.elements[index]!.shape, drawn));
}

/** addDrawingObject na camada e no quadro; null como o drawOnLayer: camada travada, quadro além do fim, forma vazia. */
export function drawObjectOnLayer(
  doc: Doc,
  layer: number,
  frame: number,
  drawn: Shape,
): { doc: Doc; index: number; selection: FrameSelection } | null {
  const root = frameContentAt(doc, layer, frame);
  if (!root || doc.timelines[0]!.layers[layer]!.locked) return null;
  const edit = addDrawingObject(root, drawn);
  if (!edit) return null;
  return { doc: setFrameContent(doc, layer, frame, edit.content), index: edit.content.elements.length - 1, selection: edit.selection! };
}

// ---- Pintar e apagar sem entrar ----

/**
 * Troca a forma do Drawing Object `index`, que vem nas coordenadas do palco: um objeto transformado é gravado incorporado
 * (sem matriz: pintar ou apagar age na geometria posta); sem arestas, o objeto sai de `elements` (os de cima descem um índice).
 */
export function setObjectShape(content: FrameContent, index: number, shape: Shape): FrameContent {
  const elements =
    shape.edges.length === 0 ? content.elements.filter((_, i) => i !== index) : content.elements.map((e, i) => (i === index ? { ...bakeElement(e), shape } : e));
  return { shape: content.shape, elements };
}

export type PaintResult =
  /** Nada sob p: a camada de baixo pode tentar. */
  | { kind: 'none' }
  /** Um grupo comum (ou um objeto que não aceitou) está em cima: ninguém pinta. */
  | { kind: 'blocked' }
  | { kind: 'painted'; content: FrameContent; changed: boolean };

/**
 * Paint Bucket e Ink Bottle num quadro: o elemento de cima sob p (groupAt) decide. Drawing Object: `paint(forma dele)`,
 * gravado com setObjectShape, sem entrar. Grupo comum: blocked (como nas versões anteriores: só dentro da
 * edição no lugar). Nada: `paint(content.shape)`. `changed` false quando a forma voltou igual (mesma cor).
 */
export function paintContent(content: FrameContent, p: Point, tolerance: number, paint: (shape: Shape) => Shape | null): PaintResult {
  const index = groupAt(content.elements, p, tolerance);
  if (index !== null) {
    const g = content.elements[index]!;
    // Um objeto transformado é pintado na geometria posta.
    const placed = bakeElement(g).shape;
    const shape = isDrawingObject(g) ? paint(placed) : null;
    if (!shape) return { kind: 'blocked' };
    return shape === placed ? { kind: 'painted', content, changed: false } : { kind: 'painted', content: setObjectShape(content, index, shape), changed: true };
  }
  const shape = paint(content.shape);
  if (!shape) return { kind: 'none' };
  return shape === content.shape ? { kind: 'painted', content, changed: false } : { kind: 'painted', content: { shape, elements: content.elements }, changed: true };
}

/**
 * Uma passada da Eraser: eraserPass no desenho solto (com a parte solta de `sel`) e em cada Drawing Object (sem seleção),
 * cada um no seu nível e sem entrar; objeto vazio some; grupos comuns intactos. Erase Selected Fills
 * não apaga Drawing Objects. A seleção que fica é só a parte solta que sobrou (groups: [], a regra de antes). null se
 * nada foi apagado.
 */
export function eraseContent(
  content: FrameContent,
  sel: FrameSelection | null,
  points: readonly Point[],
  options: Pick<EraserOptions, 'mode' | 'tip'>,
  pixel: number,
): FrameEdit | null {
  const looseSelection = sel && hasShapeParts(sel) ? sel.lifted : null;
  const loose = eraserPass({ shape: content.shape, selection: looseSelection }, points, options, pixel);
  let changed = loose !== null;
  const elements =
    options.mode === 'selectedFills'
      ? content.elements
      : content.elements.flatMap((e) => {
          if (!isDrawingObject(e)) return [e];
          // Um objeto transformado é apagado na geometria posta e gravado incorporado.
          const placed = bakeElement(e);
          const erased = eraserPass({ shape: placed.shape, selection: null }, points, options, pixel);
          if (!erased) return [e];
          changed = true;
          const next: FrameElement = { ...placed, shape: erased.shape };
          return isEmptyGroup(next) ? [] : [next];
        });
  if (!changed) return null;
  const remaining = loose ? loose.selection : looseSelection;
  return { content: { shape: loose ? loose.shape : content.shape, elements }, selection: remaining && { lifted: remaining, groups: [] } };
}

/**
 * Uma passada da Eraser em cada camada de pickableLayers(frame) (a Eraser age em toda camada visível e destravada, com a
 * atual escondida, travada ou livre): eraseContent em cada uma, com a parte solta de `selection` na camada dela (partOn). null se nada foi
 * apagado. `changes` só das camadas que mudaram; `selection` é o que sobrou na camada da seleção (ou a seleção de antes, se a camada
 * dela não mudou).
 */
export function eraseOnLayers(
  doc: Doc,
  frame: number,
  selection: PlacedSelection | null,
  points: readonly Point[],
  options: Pick<EraserOptions, 'mode' | 'tip'>,
  pixel: number,
): { changes: { layer: number; content: FrameContent }[]; selection: PlacedSelection | null } | null {
  const changes: { layer: number; content: FrameContent }[] = [];
  let kept = selection;
  for (const layer of pickableLayers(doc.timelines[0]!, frame)) {
    const content = frameContentAt(doc, layer, frame)!;
    const mine = partOn(selection, layer, frame);
    const edit = eraseContent(content, mine, points, options, pixel);
    if (!edit) continue;
    changes.push({ layer, content: edit.content });
    // Cada camada apagada troca a parte dela; as outras partes da seleção continuam selecionadas.
    if (mine) kept = withLayerPart(kept, frame, layer, edit.selection, selection!.layer);
  }
  return changes.length ? { changes, selection: kept } : null;
}

// ---- Properties ----

/** Um valor só entre os selecionados, ou 'mixed' ("---" na caixa, campo Stroke vazio, Cap e Join "—"). */
export type Mixed<T> = T | 'mixed';

/** O traço dos selecionados atributo por atributo: cada um é o valor comum ou 'mixed', um não depende do outro. */
export interface StrokeSummary {
  color: Mixed<string>;
  /** Presente quando todos os traços têm a mesma aparência de gradiente (sem olhar a matriz). */
  gradient?: Gradient;
  /** O item do traço de bitmap, quando algum dos traços tem um. */
  bitmap?: Mixed<string>;
  thickness: Mixed<number>;
  cap: Mixed<CapType>;
  join: Mixed<JoinType>;
  miterLimit: Mixed<number>;
  /** O estilo de UM traço, o primeiro das formas resumidas (o original nunca mostra "---" no Style). */
  style: StrokeStyleItem;
  /** O traço cujo estilo `style` mostra: a janela Custom abre com ele. */
  shown: Stroke;
  scale: Mixed<StrokeScale>;
  hinting: Mixed<boolean>;
}

export interface PaintSummary {
  /** Preenchimento comum dos lados com preenchimento; null = nenhum; 'mixed' = mais de um ("---"). */
  fill: Fill | null | 'mixed';
  /** null = nenhuma aresta com traço; senão cada atributo comum (strokeCap, strokeJoin e strokeMiter dão os padrões) ou 'mixed'. */
  stroke: StrokeSummary | null;
}

/** O valor comum a todos (iguais por `===`) ou 'mixed'; `values` não pode estar vazio. */
function commonValue<T>(values: readonly T[]): Mixed<T> {
  const first = values[0]!;
  return values.every((v) => v === first) ? first : 'mixed';
}

/**
 * O que o FILL AND STROKE do Properties mostra: o resumo de todas as arestas das formas dadas (a parte flutuante só tem o
 * selecionado; um Drawing Object conta inteiro). Cada atributo do traço é misturado por si: a mesma cor com espessuras
 * diferentes mostra a cor e deixa a espessura vazia.
 */
export function paintSummary(shapes: readonly Shape[]): PaintSummary {
  const edges = shapes.flatMap((s) => s.edges);
  const fills = edges.flatMap((e) => [e.left, e.right]).filter((f): f is Fill => f !== null);
  const strokes = edges.map((e) => e.stroke).filter((t): t is Stroke => t !== null);
  const first = fills[0];
  // A aparência (paintLook), não a matriz: duas regiões repintadas pelo mesmo gradiente mostram o gradiente, não "---".
  const fill = first === undefined ? null : fills.every((f) => paintLook(f) === paintLook(first)) ? first : 'mixed';
  const looks = strokes.map((t) => paintLook(strokePaintOf(t)));
  const sameLook = looks.every((l) => l === looks[0]);
  const stroke: StrokeSummary | null = strokes.length
    ? {
        color: sameLook ? strokes[0]!.color : 'mixed',
        ...(sameLook && strokes[0]!.gradient ? { gradient: strokes[0]!.gradient } : {}),
        ...(strokes.some((t) => t.bitmap) ? { bitmap: commonValue(strokes.map((t) => t.bitmap?.mediaId ?? '')) } : {}),
        thickness: commonValue(strokes.map((t) => t.thickness)),
        cap: commonValue(strokes.map(strokeCap)),
        join: commonValue(strokes.map(strokeJoin)),
        miterLimit: commonValue(strokes.map(strokeMiter)),
        style: strokeStyleItem(strokes[0]!),
        shown: strokes[0]!,
        scale: commonValue(strokes.map(strokeScale)),
        hinting: commonValue(strokes.map((t) => !!t.hinting)),
      }
    : null;
  return { fill, stroke };
}

export type PropertiesTarget =
  /** Parte solta selecionada (também com grupos ou Drawing Objects junto): "Shape". */
  | { kind: 'shape'; box: Box; paint: PaintSummary }
  | { kind: 'drawingObject'; box: Box; paint: PaintSummary }
  | { kind: 'group'; box: Box }
  /** Uma instância sozinha: X/Y = `position` (o registro), W/H = `box`; `type` é o da instância, `symbolType` o do símbolo. */
  | { kind: 'instance'; box: Box; paint: PaintSummary; position: Point; symbolName: string; type: SymbolType; symbolType: SymbolType; colorEffect: ColorEffectView; looping: LoopingView | null; tracking: ButtonTracking | null; display: DisplayView | null }
  /** Duas ou mais instâncias e nada mais: X/Y/W/H da caixa, tipo vazio, "Instance of: ---". */
  | { kind: 'instances'; box: Box; paint: PaintSummary; colorEffect: ColorEffectView; display: DisplayView | null }
  /**
   * Um bitmap sozinho: X/Y = `position` (o registro, a translação da matriz), W/H = `box`; `itemName` é o nome do item da Library.
   * Dois ou mais bitmaps e nada mais: o mesmo painel com o nome do primeiro na pilha, a caixa da união, X/Y no canto de cima à esquerda dela
   * e `single` falso (o Swap... fica desabilitado).
   */
  | { kind: 'bitmap'; box: Box; paint: PaintSummary; position: Point; itemName: string; single: boolean }
  /**
   * Só vídeos embutidos: como o bitmap (X/Y no registro, W/H na caixa), com o nome da instância (só do primeiro, vazio sem nome) e o cabeçalho da stream do item
   * (null quando não se lê). O Swap... fica desabilitado.
   */
  | { kind: 'video'; box: Box; paint: PaintSummary; position: Point; itemName: string; name: string; single: boolean; info: VideoStreamInfo | null }
  /** Só campos de texto (um ou mais): X/Y = canto da caixa; textType null = tipos misturados (lista vazia); name só num Dynamic/Input sozinho. */
  | { kind: 'text'; box: Box; paint: PaintSummary; position: Point; textType: TextType | null; name: string | null; single: boolean };

/** Instância não tem preenchimento nem traço próprios (o original nunca os põe, props-*): o resumo vazio deixa os controles de pintura inertes. */
const NO_PAINT: PaintSummary = { fill: null, stroke: null };

/**
 * A regra de grupos e instâncias (sem parte solta). Só instâncias: uma → 'instance', mais → 'instances'; instância junto com grupo ou
 * Drawing Object → null (o painel da ferramenta, como dois grupos). Sem instância: só Drawing Objects → 'drawingObject'; um grupo
 * comum → 'group'; mais de um → null.
 */
function elementsTarget(picked: readonly FrameElement[], box: Box, shapes: () => Shape[], library: readonly SymbolItem[], media: readonly MediaItem[]): PropertiesTarget | null {
  // Um bitmap sozinho tem painel próprio; junto com qualquer outra coisa, o painel da ferramenta (como instância + grupo).
  // Só bitmaps (um ou mais) tem o painel "Bitmap"; com mais de um, o canto da união e o nome do primeiro.
  if (picked.some(isBitmap)) {
    if (!picked.every(isBitmap)) return null;
    const first = picked[0]!;
    const itemName = media.find((m) => m.id === first.bitmap!.mediaId)?.name ?? '';
    const single = picked.length === 1;
    return { kind: 'bitmap', box, paint: NO_PAINT, position: single ? instanceRegistration(first) : [box.minX, box.minY], itemName, single };
  }
  // Só vídeos: o painel "Embedded Video"; junto com qualquer outra coisa, o painel da ferramenta.
  if (picked.some((e) => e.video)) {
    if (!picked.every((e) => e.video)) return null;
    const first = picked[0]!;
    const item = media.find((m) => m.id === first.video!.mediaId);
    const single = picked.length === 1;
    return {
      kind: 'video',
      box,
      paint: NO_PAINT,
      position: single ? instanceRegistration(first) : [box.minX, box.minY],
      itemName: item?.name ?? '',
      name: first.video!.name ?? '',
      single,
      info: item?.kind === 'video' ? videoStreamInfo(item.stream) : null,
    };
  }
  // Só campos de texto tem o painel "T"; junto com qualquer outra coisa, o painel da ferramenta.
  if (picked.some((e) => e.text)) {
    if (!picked.every((e) => e.text)) return null;
    const types = new Set(picked.map((e) => e.text!.textType));
    const textType = types.size === 1 ? picked[0]!.text!.textType : null;
    const single = picked.length === 1;
    return { kind: 'text', box, paint: NO_PAINT, position: [box.minX, box.minY], textType, name: single && textType !== 'static' ? picked[0]!.text!.name : null, single };
  }
  const instances = picked.filter(isInstance);
  if (instances.length > 0) {
    if (instances.length !== picked.length) return null;
    const colorEffect = colorEffectView(instances.map((e) => e.instance!.colorEffect));
    // Display e Filters (null = alguma instância é Graphic, que não os tem).
    const display = displayView(instances.map((e) => e.instance!));
    if (instances.length > 1) return { kind: 'instances', box, paint: NO_PAINT, colorEffect, display };
    const only = instances[0]!;
    const symbol = library.find((i) => i.id === only.instance!.symbolId);
    // W/H = a caixa do Looping (a união dos quadros num Graphic); Single Frame além do fim mostra 1.00 × 1.00 no registro.
    const [rx, ry] = instanceRegistration(only);
    const sized = instanceSizeBox(only, library) ?? { minX: rx, minY: ry, maxX: rx + 1, maxY: ry + 1 };
    return {
      kind: 'instance',
      box: sized,
      paint: NO_PAINT,
      position: [rx, ry],
      symbolName: symbol?.name ?? '',
      type: only.instance!.type,
      symbolType: symbol?.symbolType ?? only.instance!.type,
      colorEffect,
      looping: loopingView(only.instance!),
      tracking: only.instance!.type === 'button' ? (only.instance!.tracking ?? 'button') : null,
      display,
    };
  }
  const objects = picked.filter(isDrawingObject);
  const plain = picked.length - objects.length;
  if (plain === 0) return { kind: 'drawingObject', box, paint: paintSummary(shapes()) };
  return plain === 1 ? { kind: 'group', box } : null;
}

/**
 * O que o Properties mostra para a seleção. Parte solta selecionada → 'shape' (caixa = selectionBox;
 * paint = paintSummary da parte flutuante e das formas dos Drawing Objects selecionados; grupos comuns não contam). Sem parte
 * solta: só Drawing Objects → 'drawingObject' (caixa de todos, paintSummary das formas); um grupo comum, com ou sem Drawing
 * Objects → 'group' (caixa de todos); nada ou mais de um grupo comum → null.
 */
export function propertiesTarget(content: FrameContent, sel: FrameSelection, library: readonly SymbolItem[] = [], media: readonly MediaItem[] = []): PropertiesTarget | null {
  const picked = sel.groups.flatMap((i) => (content.elements[i] ? [content.elements[i]!] : []));
  const loose = hasShapeParts(sel);
  if (!loose && picked.length === 0) return null;
  const box = selectionBox(content, sel);
  if (!box) return null;
  if (loose) return { kind: 'shape', box, paint: paintSummary(selectionPaintShapes(content, sel)) };
  return elementsTarget(picked, box, () => selectionPaintShapes(content, sel), library, media);
}

/** As formas cujo FILL AND STROKE o Properties resume (parte flutuante + Drawing Objects selecionados); [] quando o alvo é 'group' ou null. */
export function selectionPaintShapes(content: FrameContent, sel: FrameSelection): Shape[] {
  const picked = sel.groups.flatMap((i) => (content.elements[i] ? [content.elements[i]!] : []));
  const objects = picked.filter(isDrawingObject);
  if (hasShapeParts(sel)) return [sel.lifted.floating, ...objects.map((e) => e.shape)];
  return picked.length > 0 && picked.length === objects.length ? objects.map((e) => e.shape) : [];
}

/** O mesmo para a seleção do palco (várias camadas, como stagePropertiesTarget). */
export function stagePaintShapes(doc: Doc, sel: PlacedSelection): Shape[] {
  const parts = stageParts(sel);
  if (parts.length === 1) {
    const content = frameContentAt(doc, sel.layer, mainKeyFrame(sel));
    return content ? selectionPaintShapes(content, parts[0]!.selection) : [];
  }
  const picked: FrameElement[] = [];
  const floating: Shape[] = [];
  for (const part of parts) {
    const content = frameContentAt(doc, part.layer, stagePartFrame(sel, part));
    if (!content) continue;
    for (const i of part.selection.groups) if (content.elements[i]) picked.push(content.elements[i]!);
    if (hasShapeParts(part.selection)) floating.push(part.selection.lifted.floating);
  }
  const objects = picked.filter(isDrawingObject);
  if (floating.length) return [...floating, ...objects.map((e) => e.shape)];
  return picked.length > 0 && picked.length === objects.length ? objects.map((e) => e.shape) : [];
}

/** A primeira pintura de preenchimento e de traço, com o gradiente; null = nenhuma. */
export interface FirstPaints {
  fill: Fill | null;
  stroke: Fill | null;
}

/** Como firstPaintColors, com a pintura inteira (cor e gradiente): é o que o Color mostra quando a seleção tem o atributo. */
export function firstPaints(shapes: readonly Shape[]): FirstPaints {
  const edges = shapes.flatMap((s) => s.edges);
  const fill = edges.flatMap((e) => [e.left, e.right]).find((f) => f !== null) ?? null;
  const stroke = edges.find((e) => e.stroke !== null)?.stroke;
  return { fill, stroke: stroke ? strokePaintOf(stroke) : null };
}

/** A primeira cor de preenchimento e de traço; null = nenhuma. */
export interface PaintColors {
  fill: string | null;
  stroke: string | null;
}

/** A cor do primeiro lado com preenchimento e do primeiro traço, na ordem do paintSummary. É o que o Color mostra (mixed, mixrgb). */
export function firstPaintColors(shapes: readonly Shape[]): PaintColors {
  const edges = shapes.flatMap((s) => s.edges);
  const fill = edges.flatMap((e) => [e.left, e.right]).find((f) => f !== null);
  const stroke = edges.find((e) => e.stroke !== null)?.stroke;
  return { fill: fill?.color ?? null, stroke: stroke?.color ?? null };
}

/**
 * O Properties para a seleção do palco. Uma camada: propertiesTarget(conteúdo, parte) de hoje. Várias: alguma parte solta →
 * 'shape' (caixa = stageSelectionBox; paint = paintSummary das partes flutuantes e das formas dos Drawing Objects de todas as
 * partes; grupos comuns não contam); sem parte solta, a regra de propertiesTarget sobre todos os elementos das partes (só
 * Drawing Objects → 'drawingObject'; um ou mais grupos comuns → 'group').
 */
export function stagePropertiesTarget(doc: Doc, sel: PlacedSelection): PropertiesTarget | null {
  const parts = stageParts(sel);
  if (parts.length === 1) {
    const content = frameContentAt(doc, sel.layer, mainKeyFrame(sel));
    return content ? propertiesTarget(content, parts[0]!.selection, doc.library, doc.media) : null;
  }
  const picked: FrameElement[] = [];
  const floating: Shape[] = [];
  for (const part of parts) {
    const content = frameContentAt(doc, part.layer, stagePartFrame(sel, part));
    if (!content) continue;
    for (const i of part.selection.groups) if (content.elements[i]) picked.push(content.elements[i]!);
    if (hasShapeParts(part.selection)) floating.push(part.selection.lifted.floating);
  }
  const box = stageSelectionBox(doc, sel);
  if (!box || (floating.length === 0 && picked.length === 0)) return null;
  const objects = picked.filter(isDrawingObject);
  if (floating.length) return { kind: 'shape', box, paint: paintSummary([...floating, ...objects.map((e) => e.shape)]) };
  const target = elementsTarget(picked, box, () => objects.map((e) => e.shape), doc.library ?? [], doc.media ?? []);
  // Dois ou mais grupos comuns em camadas diferentes: o original mostra Group com a caixa de todos (numa camada só a regra de propertiesTarget dá nada).
  if (!target && picked.every((e) => isDrawingObject(e) || !(e.bitmap || e.video || e.text || e.instance))) return { kind: 'group', box };
  return target;
}

// ---- Combine Objects ----

export type CombineCommand = 'union' | 'intersect' | 'punch' | 'crop';
export const COMBINE_COMMANDS: readonly CombineCommand[] = ['union', 'intersect', 'punch', 'crop'];

/** Índices (crescentes) dos Drawing Objects selecionados: o que os comandos usam; forma solta e grupos comuns ficam de fora. */
const selectedObjects = (content: FrameContent, sel: FrameSelection): number[] =>
  [...sel.groups].sort((a, b) => a - b).filter((i) => content.elements[i] && isDrawingObject(content.elements[i]!));

/**
 * Union com parte solta selecionada ou pelo menos um Drawing Object; os outros com pelo menos dois Drawing
 * Objects (o resto da seleção não importa). Sem seleção: tudo false.
 */
export function combineEnabled(content: FrameContent, sel: FrameSelection | null): Record<CombineCommand, boolean> {
  if (!sel) return { union: false, intersect: false, punch: false, crop: false };
  const objects = selectedObjects(content, sel).length;
  const two = objects >= 2;
  return { union: hasShapeParts(sel) || objects >= 1, intersect: two, punch: two, crop: two };
}

export interface Rebuilt {
  elements: FrameElement[];
  /** Índice antigo → índice novo, só dos que ficaram. */
  index: ReadonlyMap<number, number>;
}

/** Os elementos sem os índices de `gone` e com `replaced` no lugar dos antigos; os que não mudam continuam o mesmo objeto. */
export function rebuild(elements: readonly FrameElement[], gone: ReadonlySet<number>, replaced: ReadonlyMap<number, FrameElement>): Rebuilt {
  const out: FrameElement[] = [];
  const index = new Map<number, number>();
  elements.forEach((e, i) => {
    if (gone.has(i)) return;
    index.set(i, out.length);
    out.push(replaced.get(i) ?? e);
  });
  return { elements: out, index };
}

/** Uma peça do Union: a forma e os elementos que ela leva para dentro do objeto novo. */
interface UnionPiece {
  readonly shape: Shape;
  readonly elements: readonly FrameElement[];
}

/** O Drawing Object do Union: a fusão normal de `base` com as peças, de baixo para cima. */
function unionPieces(base: Shape, pieces: readonly UnionPiece[]): FrameElement {
  const shape = pieces.reduce((acc, p) => mergeShapes(acc, p.shape), base);
  return { kind: 'group', drawingObject: true, shape, elements: pieces.flatMap((p) => p.elements) };
}

/** Union: a fusão normal das formas na ordem da pilha (o solto primeiro, depois cada objeto de baixo para cima), no topo da pilha. */
function unionObjects(content: FrameContent, sel: FrameSelection, objects: readonly number[], loose: Shape | null): FrameEdit | null {
  // Um objeto só e nenhuma parte solta: nada muda (o original deixa o Union habilitado, mas o resultado é o mesmo objeto).
  if (objects.length < 2 && !loose) return null;
  const merged = unionPieces(loose ?? emptyShape(), objects.map((i) => bakeElement(content.elements[i]!)));
  const { elements } = rebuild(content.elements, new Set(objects), new Map());
  elements.push(merged);
  const rest = loose ? sel.lifted.rest : content.shape;
  return { content: { shape: rest, elements }, selection: groupsOnly(rest, [elements.length - 1]) };
}

/** A seleção depois de Intersect, Punch ou Crop: a parte solta continua levantada e os objetos que sobraram ficam selecionados. */
function finish(content: FrameContent, sel: FrameSelection, out: Rebuilt, survivors: readonly number[]): FrameEdit {
  const groups = survivors.map((i) => out.index.get(i)!).sort((a, b) => a - b);
  const selection = groups.length || hasShapeParts(sel) ? { lifted: sel.lifted, groups } : null;
  return { content: { shape: content.shape, elements: out.elements }, selection };
}

/** Intersect: só a área comum a todos, com o preenchimento e o traço do de cima, no lugar do de cima. */
function intersectStack(objects: readonly FrameElement[]): (FrameElement | null)[] {
  const top = bakeElement(objects.at(-1)!);
  // De cima sem preenchimento (uma linha): a área comum é vazia e todos somem.
  let result = fillContour(top.shape).length ? top.shape : emptyShape();
  for (const object of objects.slice(0, -1).reverse()) {
    const contour = fillContour(bakeElement(object).shape);
    // As arestas do corte já saem com o preenchimento do de cima (cutSelect usa fillAt da forma cortada).
    result = contour.length ? cleanupShape(cutSelect(result, contour, quantize).floating) : emptyShape();
  }
  // O traço do de cima é o da primeira aresta com traço dele.
  const stroke = top.shape.edges.find((e) => e.stroke)?.stroke ?? null;
  result = cleanupShape({ edges: result.edges.map((e) => ({ ...e, stroke })) });
  const kept: FrameElement = { ...top, shape: result };
  return objects.map((_, k) => (k === objects.length - 1 && !isEmptyGroup(kept) ? kept : null));
}

/**
 * A conta de Intersect, Punch e Crop sobre os Drawing Objects de baixo para cima (o último é o de cima), sem saber de quadro nem de camada.
 * Para cada um: o mesmo objeto (não mudou), o objeto novo, ou null (some). No Punch (o de baixo fica com o que o de cima não cobre) e no
 * Crop (fica com a parte de dentro) o de cima some e corta cada um dos outros.
 */
function combineStack(objects: readonly FrameElement[], cmd: 'intersect' | 'punch' | 'crop'): (FrameElement | null)[] {
  if (cmd === 'intersect') return intersectStack(objects);
  const contour = fillContour(bakeElement(objects.at(-1)!).shape);
  return objects.map((original, k) => {
    if (k === objects.length - 1) return null;
    const g = bakeElement(original);
    // O contorno vazio (uma linha em cima) não tem região: nada sai no Punch e tudo sai no Crop.
    const cut = contour.length ? cutSelect(g.shape, contour, quantize) : null;
    let shape: Shape;
    // Punch de um objeto que o de cima não toca: continua o mesmo objeto. Crop do mesmo objeto: `floating` vazio, forma vazia, some.
    if (cmd === 'punch') shape = cut && cut.floating.edges.length ? cut.rest : g.shape;
    else shape = cut ? cleanupShape(cut.floating) : emptyShape();
    // Sem mudança, continua o objeto original (com a matriz, se tinha).
    const next: FrameElement = shape === g.shape ? original : { ...g, shape };
    return isEmptyGroup(next) ? null : next;
  });
}

/** Os elementos `objects` do conteúdo com o resultado de combineStack no lugar; `survivors` = os índices antigos dos que ficaram. */
function applyResults(content: FrameContent, objects: readonly number[], results: readonly (FrameElement | null)[]): { out: Rebuilt; survivors: number[] } {
  const gone = new Set<number>();
  const replaced = new Map<number, FrameElement>();
  const survivors: number[] = [];
  objects.forEach((i, k) => {
    const next = results[k];
    if (!next) gone.add(i);
    else {
      survivors.push(i);
      if (next !== content.elements[i]) replaced.set(i, next);
    }
  });
  return { out: rebuild(content.elements, gone, replaced), survivors };
}

/**
 * Modify > Combine Objects. null = desabilitado (combineEnabled) ou nada muda (Union de um objeto só, sem parte solta):
 * sem passo de Desfazer. "Objetos" = os Drawing Objects de sel.groups, de baixo para cima; "de cima" = o último. Forma solta
 * e grupos comuns ficam de fora (só o Union usa a parte solta); os grupos saem da seleção.
 */
export function combineObjects(content: FrameContent, sel: FrameSelection | null, cmd: CombineCommand): FrameEdit | null {
  if (!sel || !combineEnabled(content, sel)[cmd]) return null;
  const objects = selectedObjects(content, sel);
  if (cmd === 'union') {
    // A parte solta entra no lugar em que está (já movida), como o Ctrl+G.
    const loose = hasShapeParts(sel) ? cleanupShape(floatingAtOffset(sel.lifted)) : null;
    return unionObjects(content, sel, objects, loose);
  }
  const { out, survivors } = applyResults(content, objects, combineStack(objects.map((i) => content.elements[i]!), cmd));
  return finish(content, sel, out, survivors);
}

/** combineEnabled somando as partes de todas as camadas: Union com forma solta ou um Drawing Object; os outros com dois ou mais Drawing Objects. */
export function combineStageEnabled(doc: Doc, sel: PlacedSelection | null): Record<CombineCommand, boolean> {
  let objects = 0;
  let loose = false;
  if (sel) {
    for (const part of stageParts(sel)) {
      const content = frameContentAt(doc, part.layer, stagePartFrame(sel, part));
      if (content) objects += selectedObjects(content, part.selection).length;
      loose ||= hasShapeParts(part.selection);
    }
  }
  const two = objects >= 2;
  return { union: loose || objects >= 1, intersect: two, punch: two, crop: two };
}

/**
 * Combine Objects com a seleção do palco como uma pilha só (camadas de baixo para cima; em cada uma, a solta e depois os elementos).
 * current = a mais de baixo com forma solta. Union: o objeto nasce na camada mais de cima com forma solta ou Drawing Object, no topo da
 * pilha dela; as formas soltas saem do desenho de cada camada e só o resultado fica selecionado. Intersect, Punch e Crop: cada objeto que
 * fica continua na própria camada e posição. Seleção null = nada sobrou (o passo entra). null = desabilitado, ou Union de um objeto só
 * sem forma solta.
 */
export function combineStageObjects(doc: Doc, sel: PlacedSelection, cmd: CombineCommand): StageEdit | null {
  if (!combineStageEnabled(doc, sel)[cmd]) return null;
  const list = stageParts(sel).flatMap((part) => {
    const content = frameContentAt(doc, part.layer, stagePartFrame(sel, part));
    return content ? [{ part, content, objects: selectedObjects(content, part.selection) }] : [];
  });
  const current = bottomLooseLayer(sel);
  if (list.length === 1) {
    const { part, content } = list[0]!;
    const edit = combineObjects(content, part.selection, cmd);
    if (!edit) return null;
    const keyFrame = stagePartFrame(sel, part);
    const selection = edit.selection && placeFrameSelection({ layer: part.layer, frame: sel.frame, keyFrame }, edit.selection);
    return { doc: setFrameContent(doc, part.layer, keyFrame, edit.content), selection, current };
  }
  // De baixo para cima: a camada de maior índice primeiro; na mesma camada o keyframe mais tarde por cima (o quadro atual não conta).
  const bottomUp = stagePartsBottomUp(sel).flatMap((p) => list.filter((l) => l.part.layer === p.layer && l.part.frame === p.frame));
  let out = doc;
  const parts: StagePart[] = [];
  if (cmd === 'union') {
    const pieces: UnionPiece[] = [];
    const used: StagePart[] = [];
    for (const { part, content, objects } of bottomUp) {
      const loose = hasShapeParts(part.selection);
      if (loose) pieces.push({ shape: cleanupShape(floatingAtOffset(part.selection.lifted)), elements: [] });
      pieces.push(...objects.map((i) => bakeElement(content.elements[i]!)));
      if (loose || objects.length) used.push(part);
    }
    if (used.length === 0 || (!list.some((l) => hasShapeParts(l.part.selection)) && pieces.length < 2)) return null;
    const target = used.at(-1)!;
    const merged = unionPieces(emptyShape(), pieces);
    for (const { part, content, objects } of list) {
      if (!used.includes(part)) continue;
      const shape = hasShapeParts(part.selection) ? part.selection.lifted.rest : content.shape;
      const { elements } = rebuild(content.elements, new Set(objects), new Map());
      if (part === target) {
        elements.push(merged);
        parts.push({ ...part, selection: groupsOnly(shape, [elements.length - 1]) });
      }
      out = setFrameContent(out, part.layer, stagePartFrame(sel, part), { shape, elements });
    }
  } else {
    const stack = bottomUp.flatMap(({ content, objects }) => objects.map((i) => content.elements[i]!));
    const results = combineStack(stack, cmd);
    let next = 0;
    for (const { part, content, objects } of bottomUp) {
      const mine = results.slice(next, next + objects.length);
      next += objects.length;
      const { out: rebuilt, survivors } = applyResults(content, objects, mine);
      const edit = finish(content, part.selection, rebuilt, survivors);
      if (objects.length) out = setFrameContent(out, part.layer, stagePartFrame(sel, part), edit.content);
      if (edit.selection) parts.push({ ...part, selection: edit.selection });
    }
  }
  return { doc: out, selection: placeStageSelection(sel.frame, parts, current ?? sel.layer), current };
}

// ---- Pen e Properties ----

/** Onde entra um segmento pronto da Pen: no Drawing Object do caminho, num objeto novo ou no desenho solto. */
export type PenSegmentPlace = { kind: 'object'; index: number } | { kind: 'newObject' } | { kind: 'loose' };

/**
 * Onde entra o segmento que o aperto da Pen acabou de fechar. Decide pelo modo **de agora**: o botão Object Drawing
 * das Options no meio do caminho não o termina, mas muda o lugar dos segmentos seguintes. `object` é o Drawing Object do caminho (o de
 * antes do aperto). Desligado: solto, também num caminho que já tem objeto (-on-off). Ligado: no objeto do caminho, ou num novo quando
 * ele não tem (o primeiro segmento, o primeiro da continuação, e o primeiro depois de ligar pelo botão, -off-on). A tecla
 * J termina o caminho antes, então nunca chega aqui no meio de um.
 */
export function penSegmentPlace(object: number | undefined, objectDrawing: boolean): PenSegmentPlace {
  if (!objectDrawing) return { kind: 'loose' };
  return object !== undefined ? { kind: 'object', index: object } : { kind: 'newObject' };
}

/** O painel que o Properties mostra: o da seleção (forma, Drawing Object, grupo), o da ferramenta ou o do documento. */
export type PropertiesPanelKind = PropertiesTarget['kind'] | 'tool' | 'textTool' | 'document' | 'frame' | 'screen';

/**
 * Qual painel o Properties mostra. A seleção vence a ferramenta ativa: com a Rectangle ativa, um grupo selecionado mostra "Group", uma
 * forma solta "Shape" e um Drawing Object "Drawing object" (dobj-ui-props-group, -v-r); sem seleção, o painel da ferramenta (as de
 * PROPERTIES_TOOLS) ou o do documento; com `frame`, o painel do quadro. A Subselection guarda a seleção sem destaque, mas o Properties continua mostrando o painel dela.
 */
export function propertiesPanel(target: PropertiesTarget | null, tool: ToolId, frame = false, screen = false): PropertiesPanelKind {
  // Quadro selecionado pela Timeline (framePanelShown): "Frame" vence a seleção do palco e a ferramenta.
  if (frame) return 'frame';
  if (target) return target.kind;
  // Uma tela escolhida no Screen Outline e nada clicado no palco: o painel "Screen" (vence a ferramenta e o documento).
  if (screen) return 'screen';
  // A Text sem nada escolhido mostra o painel dela (Text Tool: Character e Paragraph).
  if (tool === 'text') return 'textTool';
  return PROPERTIES_TOOLS.has(tool) ? 'tool' : 'document';
}

// ---------- Delete Envelope ----------

export const DELETE_ENVELOPE_LABEL = 'Delete Envelope';

/**
 * Só com a Selection ativa (`tool`) e algum Drawing Object selecionado com `beforeEnvelope` (env-c-delete, env-c-loose, env-c-reopen):
 * com a Free Transform fica desabilitado mesmo com o objeto deformado selecionado, e a forma solta deformada não habilita.
 */
export function deleteEnvelopeEnabled(content: FrameContent, sel: FrameSelection | null, tool: ToolId): boolean {
  if (!sel || tool !== 'selection') return false;
  return selectedObjects(content, sel).some((i) => !!content.elements[i]!.beforeEnvelope);
}

/**
 * Cada Drawing Object selecionado com `beforeEnvelope`: shape e elements = os guardados, matriz e marcas iguais, sem `beforeEnvelope` e sem
 * `pivot` (o ponto volta ao centro); a parte solta, se houver, funde (commitSelection); seleção null. Desabilitado: null.
 */
export function deleteEnvelopeOnFrame(content: FrameContent, sel: FrameSelection | null, tool: ToolId): FrameEdit | null {
  if (!sel || !deleteEnvelopeEnabled(content, sel, tool)) return null;
  const picked = new Set(selectedObjects(content, sel));
  const elements = content.elements.map((e, i) => {
    if (!picked.has(i) || !e.beforeEnvelope) return e;
    const { beforeEnvelope, pivot: _pivot, ...rest } = e;
    return { ...rest, shape: beforeEnvelope.shape, elements: beforeEnvelope.elements };
  });
  const shape = hasShapeParts(sel) ? commitSelection(sel.lifted) : content.shape;
  return { content: { shape, elements }, selection: null };
}
