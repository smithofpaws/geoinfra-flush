// A ferramenta Text (puro): o campo novo (clique cresce, arraste fixa a largura), o plano do aperto, o cursor sob o mouse, a alça,
// sair da edição, o campo colado de fora e o duplo clique da Selection. Pontos em px de palco (o StageArea converte); `pixel` = 1 / zoom.
//
import { IDENTITY, applyMatrix, invert, type Matrix } from '../affine';
import { frameContentAt, setFrameContent, type Doc, type GroupElement } from '../document';
import { groupsOnly } from '../group';
import type { Preferences } from '../preferences';
import type { Box, Point } from '../geometry';
import { drawingNotice } from '../layers';
import { placeKeySelection } from '../multiFrame';
import type { ToolbarPaint } from '../repaint';
import type { PlacedSelection, Quad } from '../selection';
import { emptyShape } from '../shape';
import { indexAt } from './caret';
import { wordAt, type TextEditSession } from './edit';
import {
  DEVICE_FONT_KIND, fieldBox, textOf, type CharacterPosition, type TextAlignment, type TextField, type TextLineType, type TextOrientation, type TextRenderingMode, type TextRun, type TextType,
} from './field';
import { faceInFamily, isDeviceName, type FontEnvironment } from './fonts';
import { layoutText, lineMetricsOf } from './layout';
import type { FontFaceInfo } from './sfnt';
import { hitsText, textQuad } from './element';


/** O que o campo novo leva do Properties. A cor vem da barra. */
export interface TextToolAttributes {
  readonly textType: TextType;
  readonly face: string;
  readonly size: number;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly renderingMode: TextRenderingMode;
  readonly alignment: TextAlignment;
  readonly letterSpacing: number;
  readonly lineSpacing: number;
  readonly autoKern: boolean;
  // O resto do Character e do Paragraph (o Properties da Text); '' em postScript = o da face (runFace).
  readonly postScript: string;
  readonly characterPosition: CharacterPosition;
  readonly indent: number;
  readonly leftMargin: number;
  readonly rightMargin: number;
  readonly lineType: TextLineType; // o campo novo nasce com ele
  readonly orientation: TextOrientation;
  readonly rotation: boolean;
  readonly selectable: boolean;
  readonly renderAsHTML: boolean;
  readonly border: boolean;
  readonly antiAliasThickness: number;
  readonly antiAliasSharpness: number;
}

/** Valores de fábrica da Text (não como o original: o Size do original era 8 pt). O liga o editor. */
export const TEXT_TOOL_FACTORY: TextToolAttributes = {
  textType: 'static',
  face: 'Times New Roman',
  size: 12,
  bold: false,
  italic: false,
  renderingMode: 'advanced',
  alignment: 'left',
  letterSpacing: 0,
  lineSpacing: 2,
  autoKern: true,
  postScript: '',
  characterPosition: 'normal',
  indent: 0,
  leftMargin: 0,
  rightMargin: 0,
  lineType: 'multiline',
  orientation: 'horizontal',
  rotation: false,
  selectable: false,
  renderAsHTML: false,
  border: false,
  antiAliasThickness: 0,
  antiAliasSharpness: 0,
};

/** Os atributos com que a ferramenta começa ao abrir o programa: a fábrica com a orientação guardada (Preferences > Text e o Properties da Text). */
export const textToolStart = (p: Pick<Preferences, 'textToolOrientation'>): TextToolAttributes => (p.textToolOrientation === TEXT_TOOL_FACTORY.orientation ? TEXT_TOOL_FACTORY : { ...TEXT_TOOL_FACTORY, orientation: p.textToolOrientation });

export const FIXED_WIDTH_DRAG_FACTOR = 2;
const twips = (px: number): number => Math.round(px * 20);
const grid = (px: number): number => twips(px) / 20;

/** Largura fixa: o arraste para a direita com dx > 2 × size (px de palco); para a esquerda, vertical ou curto vale como clique. */
export function isFixedWidthDrag(start: Point, end: Point, size: number): boolean {
  return end[0] - start[0] > FIXED_WIDTH_DRAG_FACTOR * size;
}

/** A cor do texto novo: a última cor sólida da barra (também com gradiente ou No color). */
export const textColorOf = (toolbar: ToolbarPaint): string => toolbar.fillColor;

/** O trecho novo: atributos + cor, com o postScript da face (família + estilo) do catálogo; fontKind 0x40000000 e pitchFamily 0 (não conferido). */
/** A face do catálogo para família + negrito/itálico: a exata, senão a Regular, senão a primeira da família. */
export function runFace(face: string, bold: boolean, italic: boolean, catalog: readonly FontFaceInfo[]): FontFaceInfo | undefined {
  const faces = catalog.filter((f) => faceInFamily(f, face));
  return faces.find((f) => f.bold === bold && f.italic === italic) ?? faces.find((f) => !f.bold && !f.italic) ?? faces[0];
}

export function newTextRun(attrs: TextToolAttributes, color: string, catalog: readonly FontFaceInfo[]): TextRun {
  const exact = runFace(attrs.face, attrs.bold, attrs.italic, catalog);
  return {
    characters: '',
    face: attrs.face,
    postScript: attrs.postScript !== '' ? attrs.postScript : isDeviceName(attrs.face) ? attrs.face : (exact?.postScript ?? ''),
    fontKind: isDeviceName(attrs.face) ? DEVICE_FONT_KIND : 0x40000000,
    pitchFamily: 0,
    size: attrs.size,
    bold: attrs.bold,
    italic: attrs.italic,
    fillColor: color,
    letterSpacing: attrs.letterSpacing,
    lineSpacing: attrs.lineSpacing,
    alignment: attrs.alignment,
    indent: attrs.indent,
    leftMargin: attrs.leftMargin,
    rightMargin: attrs.rightMargin,
    autoKern: attrs.autoKern,
    characterPosition: attrs.characterPosition,
    rotation: attrs.rotation,
    url: '',
    target: '',
  };
}

const baseField = (attrs: TextToolAttributes, run: TextRun, area: Box, autoExpand: boolean): TextField => ({
  textType: attrs.textType,
  area,
  autoExpand,
  orientation: attrs.orientation,
  lineType: attrs.lineType,
  renderingMode: attrs.renderingMode,
  antiAliasThickness: attrs.antiAliasThickness,
  antiAliasSharpness: attrs.antiAliasSharpness,
  selectable: attrs.selectable,
  renderAsHTML: attrs.renderAsHTML,
  border: attrs.border,
  scrollable: false,
  name: '',
  variableName: '',
  maxCharacters: 0,
  embedRanges: [],
  embeddedCharacters: '',
  runs: [run],
});

/** A área de um campo novo: a altura das linhas (e a largura de quem cresce) pelo layout de edição, medido como Static. */
function measuredArea(field: TextField, env: FontEnvironment, editing: boolean): Box {
  if (field.textType === 'static') return layoutText(field, env, { editing }).area;
  const { area } = layoutText({ ...field, textType: 'static' }, env, { editing });
  return field.autoExpand ? area : { ...area, maxX: field.area.maxX };
}

/**
 * O campo novo (vazio, em edição): `end` null ou !isFixedWidthDrag = cresce; senão largura fixa dx. matrix = translate(start.x, start.y − ascent) na
 * grade de twips; área (0, 0)-(largura, altura da linha) pelo layout de edição. Static horizontal multiline, Selectable desligado.
 */
export function newTextField(attrs: TextToolAttributes, color: string, env: FontEnvironment, start: Point, end: Point | null): GroupElement {
  const run = newTextRun(attrs, color, env.catalog);
  const metrics = lineMetricsOf(run, env);
  const fixed = end !== null && isFixedWidthDrag(start, end, attrs.size);
  const width = fixed ? Math.max(grid(end![0] - start[0]), 0.05) : 0;
  const draft = baseField(attrs, run, { minX: 0, minY: 0, maxX: width, maxY: 0 }, !fixed);
  const area = measuredArea(draft, env, true);
  const matrix: Matrix = { ...IDENTITY, tx: grid(start[0]), ty: grid(start[1] - metrics.ascentExact / 20) };
  return { kind: 'group', shape: emptyShape(), elements: [], text: { ...draft, area }, matrix };
}

/**
 * O campo que a Text deixa depois de criar em `start` (começo da linha de base), digitar `text` e sair (MCP): o campo que cresce, com o
 * texto (as quebras de linha viram "\r", como a digitação) e a área de fora da edição. `text` não vazio (quem chama confere). Puro.
 */
export function newTextFieldWithText(attrs: TextToolAttributes, color: string, env: FontEnvironment, start: Point, text: string): GroupElement {
  const empty = newTextField(attrs, color, env, start, null);
  const field = empty.text!;
  const characters = text.replace(/\r\n|\n/g, '\r');
  const filled: GroupElement = { ...empty, text: { ...field, runs: field.runs.map((run, i) => (i === 0 ? { ...run, characters } : run)) } };
  return refreshTextArea(filled, env, false);
}

export const PASTED_TEXT_AREA_WIDTH = 144;

/** Ctrl+V fora da edição com texto do sistema: Static fixo de 144, singleLine, border, centrado em `center` (tx = cx − 71,55; ty = cy − h/2 para baixo na grade). */
export function pastedTextField(text: string, attrs: TextToolAttributes, color: string, env: FontEnvironment, center: Point): GroupElement {
  const run = { ...newTextRun(attrs, color, env.catalog), characters: text };
  const draft: TextField = { ...baseField({ ...attrs, textType: 'static' }, run, { minX: 0, minY: 0, maxX: PASTED_TEXT_AREA_WIDTH, maxY: 0 }, false), lineType: 'singleLine', border: true, textType: 'static' };
  const area = measuredArea(draft, env, false);
  const matrix: Matrix = { ...IDENTITY, tx: grid(center[0] - 71.55), ty: Math.floor((center[1] - area.maxY / 2) * 20) / 20 };
  return { kind: 'group', shape: emptyShape(), elements: [], text: { ...draft, area }, matrix };
}

// ---- O aperto e o cursor ----

/** O aperto da Text no palco, nesta ordem. */
export type TextPress =
  | { readonly kind: 'blocked' }
  | { readonly kind: 'interpolated' }
  | { readonly kind: 'exit' }
  | { readonly kind: 'caret'; readonly index: number }
  | { readonly kind: 'handle' }
  | { readonly kind: 'deselect' }
  | { readonly kind: 'enter'; readonly layer: number; readonly element: number; readonly index: number }
  | { readonly kind: 'create' };

export interface TextPressInput {
  readonly view: Doc;
  readonly layer: number;
  readonly frame: number;
  readonly hasSelection: boolean;
  readonly session: TextEditSession | null;
  readonly p: Point;
  /** 1 / zoom: a alça e a tolerância são em px de tela. */
  readonly pixel: number;
  readonly env: FontEnvironment;
}

const TEXT_HIT_TOLERANCE_PX = 1;
/** A alça tem 8 px de tela de lado; acerta a 5 px do centro. */
const HANDLE_HIT_PX = 5;

const sessionElement = (view: Doc, s: TextEditSession): GroupElement | undefined => frameContentAt(view, s.layer, s.frame)?.elements[s.element];

/** p nas coordenadas do campo (antes da matriz do elemento). */
function toField(e: GroupElement, p: Point): Point | null {
  const inv = invert(e.matrix ?? IDENTITY);
  return inv ? applyMatrix(inv, p) : null;
}

/** A posição de texto sob p no campo `e` (layout de edição). */
function indexUnder(e: GroupElement, p: Point, env: FontEnvironment, editing: boolean): number {
  const local = toField(e, p);
  if (!local || !e.text) return 0;
  return indexAt(e.text, layoutText(e.text, env, { editing }), env, local);
}

/** O campo de texto solto do nível mais de cima sob p: a camada atual primeiro, depois as outras visíveis e destravadas. */
function textUnder(view: Doc, layer: number, frame: number, p: Point, tolerance: number): { layer: number; element: number } | null {
  const layers = view.timelines[0]!.layers;
  const order = [layer, ...layers.map((_, i) => i).filter((i) => i !== layer)];
  for (const li of order) {
    const l = layers[li];
    if (!l || l.layerType === 'folder' || l.locked || !l.visible) continue;
    const content = frameContentAt(view, li, frame);
    if (!content) continue;
    for (let i = content.elements.length - 1; i >= 0; i--) {
      const e = content.elements[i]!;
      if (e.text && !e.locked && hitsText(e, p, tolerance)) return { layer: li, element: i };
    }
  }
  return null;
}

export function planTextPress(input: TextPressInput): TextPress {
  const { view, layer, frame, session, p, pixel, env } = input;
  const notice = drawingNotice(view.timelines[0]!.layers[layer], frame);
  if (notice) return { kind: notice };
  if (session) {
    const e = sessionElement(view, session);
    if (e?.text) {
      if (hitsTextHandle(e, p, pixel)) return { kind: 'handle' };
      if (hitsText(e, p, TEXT_HIT_TOLERANCE_PX * pixel)) return { kind: 'caret', index: indexUnder(e, p, env, true) };
    }
    return { kind: 'exit' };
  }
  if (input.hasSelection) return { kind: 'deselect' };
  const hit = textUnder(view, layer, frame, p, TEXT_HIT_TOLERANCE_PX * pixel);
  if (hit) {
    const e = frameContentAt(view, hit.layer, frame)!.elements[hit.element]!;
    return { kind: 'enter', layer: hit.layer, element: hit.element, index: indexUnder(e, p, env, false) };
  }
  return { kind: 'create' };
}

/** O cursor da Text sob o mouse: 'create' (cruz com T), 'text' (I-beam: campo solto ou a borda da caixa), 'handle' (seta dupla, só na edição). */
export function textHoverAt(input: Omit<TextPressInput, 'hasSelection'>): 'create' | 'text' | 'handle' {
  const { view, layer, frame, session, p, pixel } = input;
  if (session) {
    const e = sessionElement(view, session);
    if (e?.text) {
      if (hitsTextHandle(e, p, pixel)) return 'handle';
      if (hitsText(e, p, TEXT_HIT_TOLERANCE_PX * pixel)) return 'text';
    }
  }
  return textUnder(view, layer, frame, p, TEXT_HIT_TOLERANCE_PX * pixel) ? 'text' : 'create';
}

// ---- A alça e a caixa de edição ----

export type TextHandle = 'round' | 'square' | 'scroll';
/** Rolável (Dynamic/Input) = quadrado preto cheio; cresce = alça redonda; largura fixa = quadrada vazada. */
export const handleOf = (field: TextField): TextHandle => (isScrollable(field) ? 'scroll' : field.autoExpand ? 'round' : 'square');

/** O campo rola: Scrollable ligado num Dynamic ou Input (no Static o original guarda mas não usa). */
export const isScrollable = (field: TextField): boolean => field.scrollable && field.textType !== 'static';

/**
 * A caixa de edição: o quadrilátero, a alça, os quadradinhos dos três outros cantos e a forma da alça (px de palco). A alça fica no canto de cima à
 * direita no Static e **de baixo à direita** no Dynamic e no Input.
 */
export function textEditMarks(element: GroupElement): { readonly box: Quad; readonly handle: Point; readonly corners: readonly Point[]; readonly kind: TextHandle } | null {
  const box = textQuad(element);
  if (!box || !element.text) return null;
  const below = element.text.textType !== 'static';
  return { box, handle: below ? box[2] : box[1], corners: below ? [box[0], box[1], box[3]] : [box[0], box[2], box[3]], kind: handleOf(element.text) };
}

export function hitsTextHandle(element: GroupElement, p: Point, pixel: number): boolean {
  const marks = textEditMarks(element);
  if (!marks) return false;
  const r = HANDLE_HIT_PX * pixel;
  return Math.abs(p[0] - marks.handle[0]) <= r && Math.abs(p[1] - marks.handle[1]) <= r;
}

/** Refaz a área depois de uma mudança (layout com `editing`), mantendo a matriz. Devolve o mesmo elemento se a área não mudou. */
export function refreshTextArea(element: GroupElement, env: FontEnvironment, editing: boolean): GroupElement {
  const t = element.text;
  if (!t || t.orientation !== 'horizontal') return element;
  const measured = measuredArea(t, env, editing);
  // O campo rolável guarda a altura: o texto que passa dela é cortado, não aumenta a caixa.
  const area = isScrollable(t) ? { ...measured, maxY: t.area.maxY } : measured;
  const same = area.minX === t.area.minX && area.minY === t.area.minY && area.maxX === t.area.maxX && area.maxY === t.area.maxY;
  return same ? element : { ...element, text: { ...t, area } };
}

/**
 * Arrastar a alça até p: largura fixa, caixa da esquerda até p.x (área = p.x − boxLeft − 4, ≥ 1 px), área refeita. No campo rolável também a altura
 * (área = p.y − topo da caixa − 4, ≥ 1 px). Mesmo resultado = null (sem passo).
 */
export function resizeTextField(element: GroupElement, p: Point, env: FontEnvironment): GroupElement | null {
  const t = element.text;
  if (!t) return null;
  const m = element.matrix ?? IDENTITY;
  const scale = m.a || 1;
  const box = fieldBox(t);
  const left = m.tx + box.minX * scale;
  const width = Math.max(grid((p[0] - left) / scale - 4), 1);
  const maxX = t.area.minX + width;
  let maxY = t.area.maxY;
  if (isScrollable(t)) {
    const top = m.ty + box.minY * (m.d || 1);
    maxY = t.area.minY + Math.max(grid((p[1] - top) / (m.d || 1) - 4), 1);
  }
  if (!t.autoExpand && maxX === t.area.maxX && maxY === t.area.maxY) return null;
  const next: GroupElement = { ...element, text: { ...t, autoExpand: false, area: { ...t.area, maxX, maxY } } };
  return refreshTextArea(next, env, true);
}

/**
 * O W/H do Properties num campo: a caixa passa a ter `width` px de largura no palco com o canto de cima à esquerda parado; a área sai pela conta de
 * resizeTextField (área = width/escala − 4, no grid, ≥ 1 px), largura fixa, área refeita. A altura acompanha a quebra (no rolável fica a guardada).
 * Mesma largura → o mesmo elemento.
 */
export function setTextFieldWidth(element: GroupElement, width: number, env: FontEnvironment): GroupElement {
  const t = element.text;
  if (!t) return element;
  const m = element.matrix ?? IDENTITY;
  const box = fieldBox(t);
  const left = m.tx + box.minX * (m.a || 1);
  const top = m.ty + box.minY * (m.d || 1);
  // O ponto da alça que dá a largura pedida; no rolável a altura guardada fica.
  const y = top + (t.area.maxY - t.area.minY + 4) * (m.d || 1);
  return resizeTextField(element, [left + width, y], env) ?? element;
}

/** Duplo clique na alça quadrada: volta a crescer (autoExpand), área refeita. Já cresce = null. */
export function growTextField(element: GroupElement, env: FontEnvironment): GroupElement | null {
  const t = element.text;
  if (!t || t.autoExpand) return null;
  return refreshTextArea({ ...element, text: { ...t, autoExpand: true } }, env, true);
}

// ---- O documento ----

/** Põe o campo novo no topo dos elementos de (layer, frame) do view; devolve o índice. */
export function addTextElement(view: Doc, layer: number, frame: number, element: GroupElement): { readonly doc: Doc; readonly element: number } {
  const content = frameContentAt(view, layer, frame);
  if (!content) return { doc: view, element: -1 };
  return { doc: setFrameContent(view, layer, frame, { shape: content.shape, elements: [...content.elements, element] }), element: content.elements.length };
}

/** Troca o elemento da sessão (texto editado, alça), mantendo a pilha. */
export function setSessionElement(view: Doc, s: TextEditSession, element: GroupElement): Doc {
  const content = frameContentAt(view, s.layer, s.frame);
  if (!content || !content.elements[s.element]) return view;
  return setFrameContent(view, s.layer, s.frame, { shape: content.shape, elements: content.elements.map((e, i) => (i === s.element ? element : e)) });
}

/**
 * Sai da edição: campo vazio sai do documento; senão a área volta a ser a de fora da edição. `select`: Esc → a seleção do campo; clique fora e
 * troca de ferramenta → null. Não grava passo.
 */
export function exitTextEdit(view: Doc, s: TextEditSession, env: FontEnvironment, select: boolean): { readonly doc: Doc; readonly selection: PlacedSelection | null } {
  const content = frameContentAt(view, s.layer, s.frame);
  const element = content?.elements[s.element];
  if (!content || !element?.text) return { doc: view, selection: null };
  if (textOf(element.text) === '') {
    return { doc: setFrameContent(view, s.layer, s.frame, { shape: content.shape, elements: content.elements.filter((_, i) => i !== s.element) }), selection: null };
  }
  const doc = setSessionElement(view, s, refreshTextArea(element, env, false));
  const selection = select ? placeKeySelection(s.frame, { layer: s.layer, frame: s.frame }, groupsOnly(content.shape, [s.element])) : null;
  return { doc, selection };
}

/** Entrar pelo duplo clique da Selection: cursor no fim (campo não selecionado) ou a palavra sob p (campo já selecionado). */
export function enterByDoubleClick(view: Doc, layer: number, frame: number, element: number, p: Point, wasSelected: boolean, env: FontEnvironment): TextEditSession {
  const e = frameContentAt(view, layer, frame)?.elements[element];
  const text = e?.text ? textOf(e.text) : '';
  if (!wasSelected || !e?.text) return { layer, frame, element, anchor: text.length, caret: text.length };
  const [a, b] = wordAt(text, indexUnder(e, p, env, false));
  return { layer, frame, element, anchor: a, caret: b };
}
