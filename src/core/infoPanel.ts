// Painel Info: o que W, H, X e Y mostram e editam da seleção (pelo canto ou registro, ou pelo ponto de transformação, conforme o botão), a memória dos
// textos, a leitura dos campos, a cor guardada do que está sob o mouse e o ponto do cursor. Como o original.
// Código puro e imutável; a interface (infoPanelActions.ts, infoCursor.ts, InfoPanel.tsx, StageArea.tsx) só mostra e repassa. Precedente: transformPanel.ts.

import { applyMatrix, compose, invert, scaleAbout, translation, type Matrix } from './affine';
import { alphaFieldText, parseColor } from './color';
import { frameContentAt, isInterpolatedFrame, keyframeAt, type Doc, type FrameElement } from './document';
import { stagePropertiesTarget } from './drawingObject';
import { distanceToSegment, type Box, type Point } from './geometry';
import { hasShapeParts, hitsGroup, instanceRegistration, isSymbolLike, parsePropertyValue, stageSelectionBox } from './group';
import { maskRoles } from './mask';
import type { StageEdit } from './multiLayer';
import { floatingAtOffset, isMultiFrame, partOn, selectionHoldsEdits, stagePartFrame, stageParts, type PlacedSelection } from './selection';
import { buildEdgeIndex, fillAt, strokePaintOf, type EdgeIndex, type Fill, type Shape } from './shape';
import type { SymbolLevel } from './symbolEdit';
import type { StepAction } from './historyPanel';
import { applyStageDelta, transformPanelView } from './transformPanel';

// ---------- A preferência do botão ----------

export type InfoMode = 'registration' | 'pivot';
export interface InfoPrefs {
  readonly mode: InfoMode;
}
/** Fábrica não como o original: o modo do registro (o do original). */
export const FACTORY_INFO_PREFS: InfoPrefs = { mode: 'registration' };

/** O texto de info-panel.json → preferência; null, JSON estragado, versão diferente de 1 ou modo desconhecido → FACTORY_INFO_PREFS. */
export function parseInfoPrefs(text: string | null): InfoPrefs {
  if (text === null) return FACTORY_INFO_PREFS;
  try {
    const o = JSON.parse(text) as { version?: unknown; mode?: unknown } | null;
    if (!o || typeof o !== 'object' || o.version !== 1) return FACTORY_INFO_PREFS;
    return o.mode === 'registration' || o.mode === 'pivot' ? { mode: o.mode } : FACTORY_INFO_PREFS;
  } catch {
    return FACTORY_INFO_PREFS;
  }
}

/** { "version": 1, "mode": ... } */
export const serializeInfoPrefs = (p: InfoPrefs): string => JSON.stringify({ version: 1, mode: p.mode }, null, 2);

// ---------- W, H, X e Y ----------

export type InfoField = 'w' | 'h' | 'x' | 'y';
/** A ordem do Tab. */
export const INFO_FIELDS: readonly InfoField[] = ['w', 'h', 'x', 'y'];
export type InfoTexts = Readonly<Record<InfoField, string>>;
export const NO_SELECTION_TEXT = '---';
const NO_TEXTS: InfoTexts = { w: NO_SELECTION_TEXT, h: NO_SELECTION_TEXT, x: NO_SELECTION_TEXT, y: NO_SELECTION_TEXT };

/** De onde vêm X e Y: o canto de cima à esquerda da caixa, o registro da instância ou do bitmap sozinhos, ou o ponto de transformação. */
export type InfoAnchor = 'corner' | 'registration' | 'pivot';
export interface InfoSelectionView {
  /** A caixa do Properties (a mesma de W/H lá): sem traço, em px, sem arredondar. */
  readonly box: Box;
  readonly anchor: InfoAnchor;
  /** O ponto de X e Y (e o ponto parado de W e H). */
  readonly point: Point;
}

/**
 * null: sem seleção, seleção vazia ou de vários quadros. "Uma coisa só" = um elemento sozinho (grupo, Drawing Object, instância, bitmap) sem
 * forma solta, ou só forma solta numa camada. Uma coisa só: modo do registro → registro se é instância ou bitmap, senão o canto; modo do ponto →
 * o ponto de transformação. Qualquer outra seleção (vários elementos, forma + elemento, várias camadas) → o canto, nos dois modos. Lê `doc` como as ferramentas o veem (focusDocument e symbolView já aplicados). Não muta.
 */
export function infoSelectionView(doc: Doc, sel: PlacedSelection | null, mode: InfoMode): InfoSelectionView | null {
  if (!sel || isMultiFrame(sel)) return null;
  const box = stagePropertiesTarget(doc, sel)?.box ?? stageSelectionBox(doc, sel);
  if (!box) return null;
  const corner: Point = [box.minX, box.minY];
  const parts = stageParts(sel);
  const only = parts.length === 1 ? parts[0]! : null;
  const f = only?.selection;
  const loneElement = f && f.groups.length === 1 && !hasShapeParts(f);
  const loneShape = f && f.groups.length === 0 && hasShapeParts(f);
  if (!only || !(loneElement || loneShape)) return { box, anchor: 'corner', point: corner };
  if (mode === 'pivot') {
    const view = transformPanelView(doc, sel);
    return view.kind === 'none' ? { box, anchor: 'corner', point: corner } : { box, anchor: 'pivot', point: view.pivot };
  }
  if (loneElement) {
    const e = frameContentAt(doc, only.layer, stagePartFrame(sel, only))?.elements[f.groups[0]!];
    if (e && isSymbolLike(e)) return { box, anchor: 'registration', point: instanceRegistration(e) };
  }
  return { box, anchor: 'corner', point: corner };
}

/** Uma casa como o original: (Math.round(px·20)/20 + 0).toFixed(1) (twip, depois uma casa); "-0.0" vira "0.0". */
export function formatInfoValue(px: number): string {
  const text = (Math.round(px * 20) / 20 + 0).toFixed(1);
  return text === '-0.0' ? '0.0' : text;
}

/** Os quatro textos da vista: w = largura da caixa, h = altura, x e y = o ponto; null → os quatro "---". */
export function infoTexts(view: InfoSelectionView | null): InfoTexts {
  if (!view) return NO_TEXTS;
  return {
    w: formatInfoValue(view.box.maxX - view.box.minX),
    h: formatInfoValue(view.box.maxY - view.box.minY),
    x: formatInfoValue(view.point[0]),
    y: formatInfoValue(view.point[1]),
  };
}

// ---------- A memória dos textos ----------

/** O que os campos mostram, chaveado pela identidade da seleção e pelo modo (o renderer guarda). */
export interface InfoTextsMemory {
  readonly selection: PlacedSelection | null;
  readonly mode: InfoMode;
  readonly texts: InfoTexts;
}
export const INITIAL_INFO_MEMORY: InfoTextsMemory = { selection: null, mode: 'registration', texts: NO_TEXTS };

/** Mesma seleção (===) e mesmo modo → `mem`; senão os textos da vista (selecionar de novo, as setas, Ctrl+Z, trocar o modo). */
export function nextInfoMemory(mem: InfoTextsMemory, sel: PlacedSelection | null, mode: InfoMode, view: InfoSelectionView | null): InfoTextsMemory {
  if (sel === mem.selection && mode === mem.mode) return mem;
  return { selection: sel, mode, texts: infoTexts(view) };
}

/**
 * Depois de aplicar (em twips): a seleção do resultado e os textos aplicados, uma casa com o meio para cima (12,37 → 247 twips → "12.4", mesmo com a
 * caixa em 12,35) até a seleção ser lida de novo; quem lê a caixa (formatInfoValue) usa o toFixed(1) do número, que dá "12.3".
 */
export function infoMemoryAfterEdit(sel: PlacedSelection | null, mode: InfoMode, applied: { w: number; h: number; x: number; y: number }): InfoTextsMemory {
  const text = (twips: number) => {
    const shown = (Math.sign(twips) * Math.round(Math.abs(twips) / 2)) / 10;
    return (shown + 0).toFixed(1);
  };
  return { selection: sel, mode, texts: { w: text(applied.w), h: text(applied.h), x: text(applied.x), y: text(applied.y) } };
}

// ---------- Ler e aplicar os campos ----------

/** Limite do valor digitado em px. */
export const INFO_LIMIT_PX = 5760;
/** W e H menores que 1 px viram 1 px (20 twips). */
export const INFO_MIN_SIZE_TWIPS = 20;
/** Texto do aviso (palavras próprias: o do original não foi lido). Só OK. */
export const INFO_RANGE_MESSAGE = 'Please enter a valid size or position.';

/** px → twips truncados para o zero: sinal·floor(|v|·20 + 1e-7) (12,345 → 246; 12,37 → 247; 10,06 → 201; 10,04 → 200; 4,35 → 87). */
export function infoTwips(px: number): number {
  return Math.sign(px) * Math.floor(Math.abs(px) * 20 + 1e-7);
}

/**
 * Um texto de campo. Não é número → 'revert'. w/h negativo ou acima de INFO_LIMIT_PX → 'refused'; senão max(INFO_MIN_SIZE_TWIPS, twips truncados).
 * x/y: acima de ±INFO_LIMIT_PX → 'refused'; senão os twips truncados. O limite é do valor digitado (5760 aceito, 5761 recusado).
 */
export type InfoFieldRead = { readonly kind: 'value'; readonly twips: number } | { readonly kind: 'revert' } | { readonly kind: 'refused' };
export function readInfoField(field: InfoField, text: string): InfoFieldRead {
  const v = parsePropertyValue(text);
  if (v === null) return { kind: 'revert' };
  if (field === 'w' || field === 'h') {
    if (v < 0 || v > INFO_LIMIT_PX) return { kind: 'refused' };
    return { kind: 'value', twips: Math.max(INFO_MIN_SIZE_TWIPS, infoTwips(v)) + 0 };
  }
  if (Math.abs(v) > INFO_LIMIT_PX) return { kind: 'refused' };
  return { kind: 'value', twips: infoTwips(v) + 0 };
}

const EPS = 1e-9;
const isUnit = (m: Matrix): boolean => Math.abs(m.a - 1) < EPS && Math.abs(m.b) < EPS && Math.abs(m.c) < EPS && Math.abs(m.d - 1) < EPS && Math.abs(m.tx) < EPS && Math.abs(m.ty) < EPS;

/**
 * Aplica o alvo (em twips, os quatro campos juntos como o original): a escala fx, fy = (alvo / medida atual) por eixo (medida 0: 1) em volta do ponto
 * de referência do modo, e o ponto vai a (X, Y) do alvo. Forma solta sozinha pela afim exata (continua levantada); elementos e várias camadas pela
 * matriz na grade 16.16 (applyStageDelta, sem criar ponto de transformação novo). null = nada a fazer. current = null. Não muta.
 */
export function infoEdit(doc: Doc, sel: PlacedSelection, mode: InfoMode, target: { w: number; h: number; x: number; y: number }): StageEdit | null {
  const view = infoSelectionView(doc, sel, mode);
  if (!view) return null;
  const [w, h] = [view.box.maxX - view.box.minX, view.box.maxY - view.box.minY];
  const fx = w > 0 ? target.w / 20 / w : 1;
  const fy = h > 0 ? target.h / 20 / h : 1;
  const p = view.point;
  const delta = compose(translation(target.x / 20 - p[0], target.y / 20 - p[1]), scaleAbout(p, fx, fy));
  if (isUnit(delta)) return null;
  return applyStageDelta(doc, sel, delta, null);
}

/** O que Enter, Tab e perder o foco de um campo resolvem (o renderer grava o passo, avisa ou devolve o campo). */
export type InfoCommit =
  | { readonly kind: 'apply'; readonly edit: StageEdit; readonly action: StepAction; readonly applied: { w: number; h: number; x: number; y: number } }
  | { readonly kind: 'none' }
  | { readonly kind: 'revert' }
  | { readonly kind: 'refused'; readonly message: string };

/**
 * `shown` = os textos que os campos mostram (a memória); `text` = o digitado no campo `field`. Não é número → revert; fora da faixa → refused (nada
 * muda; o aviso abre uma vez e o campo volta a shown[field]); o mesmo valor do campo → none; senão os outros três de `shown` lidos do mesmo jeito
 * e infoEdit (nada a fazer → none). W e H gravam 'info.size' (Scale), X e Y 'info.position' (Move).
 */
export function commitInfoField(doc: Doc, sel: PlacedSelection | null, mode: InfoMode, shown: InfoTexts, field: InfoField, text: string): InfoCommit {
  if (!sel || !infoSelectionView(doc, sel, mode)) return { kind: 'none' };
  const read = readInfoField(field, text);
  if (read.kind === 'revert') return { kind: 'revert' };
  if (read.kind === 'refused') return { kind: 'refused', message: INFO_RANGE_MESSAGE };
  const own = readInfoField(field, shown[field]);
  if (own.kind === 'value' && own.twips === read.twips) return { kind: 'none' };
  const applied = { w: 0, h: 0, x: 0, y: 0 };
  for (const f of INFO_FIELDS) {
    const r = f === field ? read : readInfoField(f, shown[f]);
    if (r.kind !== 'value') return { kind: 'none' };
    applied[f] = r.twips;
  }
  const edit = infoEdit(doc, sel, mode, applied);
  if (!edit) return { kind: 'none' };
  return { kind: 'apply', edit, action: field === 'w' || field === 'h' ? 'info.size' : 'info.position', applied };
}

// ---------- Cor sob o mouse ----------

/** Canais 0–255 como estão guardados (RGB do preenchimento ou traço; no bitmap lossless, o RGB pré-multiplicado). */
export interface InfoColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
}
/** O pixel guardado do bitmap `mediaId` em (x, y) inteiros locais: [r, g, b, a]; null = ainda não decodificado. */
export type PixelSource = (mediaId: string, x: number, y: number) => readonly [number, number, number, number] | null;
export interface InfoColorContext {
  /** O quadro atual da vista. */
  readonly frame: number;
  /** A seleção do App: a parte levantada com edição (moveu, transformou, repintou ou colou) é lida no lugar novo, não o desenho do documento. */
  readonly selection: PlacedSelection | null;
  /** Edição no lugar de grupo: só esta camada conta (as outras estão esmaecidas: "-"). Ausente = todas. */
  readonly onlyLayer?: number;
  /** 1 px de tela em px do documento (1/zoom): o Hairline é pego a meio pixel de tela. */
  readonly pixel: number;
  readonly pixelOf?: PixelSource;
}

/** A cor que o Info mostra de uma pintura: sólida → a cor; gradiente → a cor sólida lembrada (`solid`) ou null sem ela. */
export function fillShownColor(paint: Fill): InfoColor | null {
  const text = paint.gradient ? paint.solid : paint.color;
  return text ? (parseColor(text) ?? null) : null;
}

const indexCache = new WeakMap<Shape, EdgeIndex>();
function indexOf(shape: Shape): EdgeIndex {
  let index = indexCache.get(shape);
  if (!index) indexCache.set(shape, (index = buildEdgeIndex(shape)));
  return index;
}

/** Acerto numa forma: o traço primeiro (a meia espessura, no mínimo meio pixel de tela), depois o preenchimento. undefined = nada; null = acertou algo sem cor. */
function shapeColorAt(shape: Shape, p: Point, pixel: number, outline: boolean): InfoColor | null | undefined {
  for (const e of shape.edges) {
    if (!e.stroke) continue;
    const reach = outline ? pixel / 2 : Math.max(e.stroke.thickness, pixel) / 2;
    if (distanceToSegment(e.seg, p) <= reach) return fillShownColor(strokePaintOf(e.stroke));
  }
  if (outline || shape.edges.length === 0) return undefined;
  const fill = fillAt(shape, p, indexOf(shape));
  return fill ? fillShownColor(fill) : undefined;
}

/** Um elemento do quadro: grupo e instância tapam ("-"); Drawing Object dá a cor da forma dele; bitmap o pixel guardado. undefined = o ponto não está nele. */
function elementColorAt(e: FrameElement, p: Point, ctx: InfoColorContext, outline: boolean): InfoColor | null | undefined {
  if (!hitsGroup(e, p, 0)) return undefined;
  const inv = invert(e.matrix ?? { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 });
  if (e.bitmap) {
    if (!ctx.pixelOf || !inv) return null;
    const [x, y] = applyMatrix(inv, p);
    const px = ctx.pixelOf(e.bitmap.mediaId, Math.min(e.bitmap.width - 1, Math.max(0, Math.floor(x))), Math.min(e.bitmap.height - 1, Math.max(0, Math.floor(y))));
    return px ? { r: px[0], g: px[1], b: px[2], a: px[3] } : null;
  }
  if (!e.drawingObject || e.instance || !inv) return null;
  // A forma do Drawing Object está em coordenadas do conteúdo: o ponto volta por inversa da matriz; o traço não escala, a tolerância de tela sim.
  const scale = Math.sqrt(Math.abs(inv.a * inv.d - inv.b * inv.c));
  return shapeColorAt(e.shape, applyMatrix(inv, p), ctx.pixel * scale, outline) ?? null;
}

/**
 * O que está mais em cima em p, pela cor **guardada** (não o pixel desenhado): camadas de cima (índice 0) para baixo, pulando pasta, escondida,
 * a Mask ativa, a que não é `onlyLayer` e a que está no meio de um tween; em cada camada, de cima para baixo: a parte colada da seleção, os
 * elementos (do último ao primeiro), a parte levantada com edição e o desenho solto. null = "-" (nada, ou grupo/instância/gradiente sem cor). Não muta.
 */
export function infoColorAt(doc: Doc, p: Point, ctx: InfoColorContext): InfoColor | null {
  const timeline = doc.timelines[0]!;
  const roles = maskRoles(timeline);
  for (let i = 0; i < timeline.layers.length; i++) {
    const layer = timeline.layers[i]!;
    if (layer.layerType === 'folder' || !layer.visible || roles[i]!.kind === 'hidden') continue;
    if (ctx.onlyLayer !== undefined && i !== ctx.onlyLayer) continue;
    if (isInterpolatedFrame(layer, ctx.frame)) continue;
    const key = keyframeAt(layer, ctx.frame);
    if (!key) continue;
    const outline = layer.outline;
    const lifted = ctx.selection ? partOn(ctx.selection, i, ctx.frame) : null;
    const floating = lifted && hasShapeParts(lifted) ? lifted.lifted : null;
    const found = (c: InfoColor | null | undefined): c is InfoColor | null => c !== undefined;
    if (floating?.pasted) {
      const hit = shapeColorAt(floatingAtOffset(floating), p, ctx.pixel, outline);
      if (found(hit)) return hit;
    }
    for (let k = key.elements.length - 1; k >= 0; k--) {
      const hit = elementColorAt(key.elements[k]!, p, ctx, outline);
      if (found(hit)) return hit;
    }
    const shapes: Shape[] = floating && !floating.pasted && selectionHoldsEdits(floating) ? [floatingAtOffset(floating), floating.rest] : [key.shape];
    for (const shape of shapes) {
      const hit = shapeColorAt(shape, p, ctx.pixel, outline);
      if (found(hit)) return hit;
    }
  }
  return null;
}

/** R, G, B em decimal e A = alphaFieldText ("50%"); null → "-" nos quatro. */
export function infoColorTexts(c: InfoColor | null): { r: string; g: string; b: string; a: string } {
  if (!c) return { r: '-', g: '-', b: '-', a: '-' };
  return { r: String(c.r), g: String(c.g), b: String(c.b), a: alphaFieldText(c.a) };
}

// ---------- Cursor ----------

/** Os textos do cursor na partida do programa ("100" e "100", sem casa). */
export const INFO_CURSOR_AT_START: { readonly x: string; readonly y: string } = { x: '100', y: '100' };

/** (v + 0).toFixed(1), sem "-0.0" (0,125 → "0.1"; 10,25 → "10.3"; 20,375 → "20.4"; 50,625 → "50.6"). */
export function formatInfoCursor(v: number): string {
  const text = (v + 0).toFixed(1);
  return text === '-0.0' ? '0.0' : text;
}

/**
 * O ponto que o Info mostra a partir do ponto da vista (o `toStage` do StageArea: o do palco menos o deslocamento da edição de símbolo). Sem edição
 * de símbolo: o próprio. Com: viewPoint + offset − (isolated ?? [0, 0]): na edição no lugar volta à cena; na isolada (e no lugar dentro de uma
 * isolada) fica nas coordenadas do símbolo isolado.
 */
export function infoCursorPoint(viewPoint: Point, editing: { offset: Point; isolated: Point | null } | null): Point {
  if (!editing) return viewPoint;
  const iso = editing.isolated ?? [0, 0];
  return [viewPoint[0] + editing.offset[0] - iso[0], viewPoint[1] + editing.offset[1] - iso[1]];
}

/** A translação da vista do nível isolado mais de dentro, ou null sem nível isolado. */
export function isolatedOrigin(levels: readonly SymbolLevel[]): Point | null {
  for (let k = levels.length - 1; k >= 0; k--) {
    const level = levels[k]!;
    if (level.mode === 'isolated') return [level.view.tx, level.view.ty];
  }
  return null;
}
