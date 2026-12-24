// Painel Transform: o que ele mostra da seleção (largura e altura em %, Rotate e Skew), o que cada campo, o Reset, o Remove Transform, o
// Duplicate Selection and Transform e a janela Modify > Transform > Scale and Rotate... fazem, e o que o painel lembra entre uma edição e outra.
// Como o original elemento sozinho (grupo, Drawing Object, instância, bitmap) edita em valores
// ABSOLUTOS nos eixos do elemento; forma solta, vários elementos e várias camadas editam em valores RELATIVOS ao momento da seleção, nos eixos do palco.
// Código puro e imutável; a interface (transformPanelActions.ts, TransformPanel.tsx) só mostra e repassa.

import { applyMatrix, compose, IDENTITY, invert, isIdentity, rotateAbout, scaleAbout, type Matrix } from './affine';
import { frameContentAt, setFrameContent, type Doc, type FrameContent } from './document';
import { gridMatrix, roundHalfUp } from './fixedMatrix';
import { appliedOf, transformSelection, transformView } from './freeTransform';
import { quantize, type Point } from './geometry';
import { bottomLooseLayer, localBounds, placeFrameSelection, stageCommandCenter, stageSelectionBox, withoutMatrix, type FrameEdit, type FrameSelection } from './group';
import {
  elementTransformView,
  isMultiTransform,
  multiTransformView,
  removeTransformOnFrame,
  transformFrameSelectionBy,
  twipTranslation,
} from './groupTransform';
import type { StageEdit } from './multiLayer';
import { isMultiFrame, isMultiLayer, placeStageSelection, stageParts, type PlacedSelection, type StagePart } from './selection';
import { copyStage, pasteStage } from './stageClipboard';
import { NUMBER_ALERT } from './fieldAlerts';

export type TransformField = 'width' | 'height' | 'rotate' | 'skewH' | 'skewV';
export type TransformRadio = 'rotate' | 'skew';

/** O que o painel trata: largura e altura em %, os ângulos dos eixos em graus (y = Skew H, x = Skew V). Rotate = skewH quando sameAngle. */
export interface TransformValues {
  readonly width: number;
  readonly height: number;
  readonly skewH: number;
  readonly skewV: number;
}
export const IDENTITY_VALUES: TransformValues = { width: 100, height: 100, skewH: 0, skewV: 0 };

/** Tolerância de "mesmo ângulo" em graus (os eixos de um grupo girado na grade 16.16 diferem ~1e-3; o original ainda dá rotation). */
export const SAME_ANGLE_EPS = 0.01;
/** Mínimo de largura/altura (0 e texto): 0,25% (a = 164/65536). Máximo mostrado: 3000. Caixa máxima: 2880 px. */
export const MIN_SCALE_PERCENT = 0.25;
export const MAX_SHOWN_PERCENT = 3000;
export const MAX_EXTENT_PX = 2880;

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;

/** Uma volta por (−180, 180]. */
function normalizeAngle(deg: number): number {
  let d = deg % 360;
  if (d > 180) d -= 360;
  else if (d <= -180) d += 360;
  return d;
}

/**
 * Decomposição da parte linear de m: width = hypot(a, b)·100, height = hypot(c, d)·100, skewV = atan2(b, a), skewH = atan2(−c, d), em
 * graus em (−180, 180]. Não arredonda (a tela formata). m sem eixo (comprimento 0): ângulo 0.
 */
export function decomposeMatrix(m: Matrix): TransformValues {
  const angle = (y: number, x: number): number => (x === 0 && y === 0 ? 0 : normalizeAngle(Math.atan2(y, x) * DEG) + 0);
  return { width: Math.hypot(m.a, m.b) * 100, height: Math.hypot(m.c, m.d) * 100, skewH: angle(-m.c, m.d), skewV: angle(m.b, m.a) };
}

/** A parte linear dos valores: a = w/100·cos V, b = w/100·sin V, c = −h/100·sin H, d = h/100·cos H, tx = ty = 0. linearOf(decomposeMatrix(L)) = L. */
export function linearOf(v: TransformValues): Matrix {
  const [w, h] = [v.width / 100, v.height / 100];
  const [cv, sv, ch, sh] = [Math.cos(v.skewV * RAD), Math.sin(v.skewV * RAD), Math.cos(v.skewH * RAD), Math.sin(v.skewH * RAD)];
  return { a: w * cv, b: w * sv, c: -h * sh, d: h * ch, tx: 0, ty: 0 };
}

/** |skewH − skewV| (normalizado a (−180, 180]) < SAME_ANGLE_EPS. */
export function sameAngle(v: TransformValues): boolean {
  return Math.abs(normalizeAngle(v.skewH - v.skewV)) < SAME_ANGLE_EPS;
}

// ---------- Texto e campos ----------

/** "125.0": uma casa, meio para cima (roundHalfUp de fixedMatrix), sem "-0.0"; width/height presos a ±MAX_SHOWN_PERCENT. Sem a unidade. */
export function formatTransformValue(field: TransformField, v: number): string {
  const shown = field === 'width' || field === 'height' ? Math.max(-MAX_SHOWN_PERCENT, Math.min(MAX_SHOWN_PERCENT, v)) : v;
  const text = (roundHalfUp(shown * 10) / 10).toFixed(1);
  return text === '-0.0' ? '0.0' : text;
}

/** O texto que o campo abre: o número sem zeros à direita ("125", "12.345"). */
export const transformEditText = (v: number): string => String(Math.round(v * 1e6) / 1e6 + 0);

const NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)$/;

/**
 * Lê o texto do campo. width/height: não-número ou 0 → MIN_SCALE_PERCENT; 0 < |v| < MIN → sinal·MIN (não conferido); negativo fica (espelha).
 * rotate: preso a [−360, 360]; não-número → 0 (não conferido). skewH/skewV: o número, não-número → 0 (não conferido).
 */
export function parseTransformField(field: TransformField, text: string): number {
  const t = text.trim();
  const v = NUMBER.test(t) ? Number(t) : null;
  if (field === 'width' || field === 'height') {
    if (v === null || v === 0) return MIN_SCALE_PERCENT;
    return Math.abs(v) < MIN_SCALE_PERCENT ? Math.sign(v) * MIN_SCALE_PERCENT : v;
  }
  if (v === null) return 0;
  return field === 'rotate' ? Math.max(-360, Math.min(360, v)) : v;
}

/** A zona morta do arraste do número (o primeiro movimento de ~2 px não conta; depois 1 px = 1). */
export const SCRUB_DEAD_ZONE_PX = 2;
/** O quanto o valor anda com o mouse `dx` pixels à direita do aperto (1 px = 1 % ou 1 grau, depois da zona morta). */
export const scrubDelta = (dx: number): number => (Math.abs(dx) < SCRUB_DEAD_ZONE_PX ? 0 : dx);

/** Os textos dos cinco campos com a unidade ("125.0 %"); "-" onde o original mostra traço. `shown` null = nada selecionado (o Rotate fica com o último valor). */
export interface TransformPanelTexts {
  width: string;
  height: string;
  rotate: string;
  skewH: string;
  skewV: string;
}
export function transformPanelTexts(shown: TransformValues | null, lastRotate: number): TransformPanelTexts {
  if (!shown) return { width: '- %', height: '- %', rotate: `${formatTransformValue('rotate', lastRotate)} °`, skewH: '- °', skewV: '- °' };
  return {
    width: `${formatTransformValue('width', shown.width)} %`,
    height: `${formatTransformValue('height', shown.height)} %`,
    rotate: sameAngle(shown) ? `${formatTransformValue('rotate', shown.skewH)} °` : '- °',
    skewH: `${formatTransformValue('skewH', shown.skewH)} °`,
    skewV: `${formatTransformValue('skewV', shown.skewV)} °`,
  };
}

/**
 * Os valores-alvo de uma edição a partir dos mostrados: width/height trocam o campo e, com `constrain`, o outro vai a
 * outro·valor/campoMostrado (campo mostrado 0: só o campo); rotate põe skewH = skewV = valor; skewH/skewV trocam o próprio.
 */
export function targetValues(shown: TransformValues, field: TransformField, value: number, constrain: boolean): TransformValues {
  if (field === 'rotate') return { ...shown, skewH: value, skewV: value };
  if (field === 'skewH') return { ...shown, skewH: value };
  if (field === 'skewV') return { ...shown, skewV: value };
  const [own, other] = field === 'width' ? (['width', 'height'] as const) : (['height', 'width'] as const);
  const next = { ...shown, [own]: value };
  if (constrain && shown[own] !== 0) next[other] = (shown[other] * value) / shown[own];
  return next;
}

// ---------- A vista do painel ----------

/** Como o painel trata a seleção: 'element' = um grupo/Drawing Object/instância/bitmap sozinho numa camada, sem forma solta; 'relative' = o resto. */
export type TransformPanelKind = 'element' | 'relative';
export type TransformPanelView =
  | { readonly kind: 'none' }
  | {
      readonly kind: TransformPanelKind;
      /** Elemento: decomposeMatrix(e.matrix ?? IDENTITY). Relativo: decomposeMatrix(aplicado ?? IDENTITY). */
      readonly values: TransformValues;
      /** O ponto de transformação no palco (o do elemento; transformView da parte solta; multiTransformView; com várias camadas sel.pivot ?? centro da caixa). */
      readonly pivot: Point;
    };

const NONE: TransformPanelView = { kind: 'none' };
/** A vista de uma seleção que existe. */
type ActiveView = Exclude<TransformPanelView, { kind: 'none' }>;
const mid = (p: Point, q: Point): Point => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];

/** As partes da seleção com o conteúdo de cada uma (o quadro atual; a seleção de vários quadros não chega aqui). */
function contents(doc: Doc, sel: PlacedSelection): { part: StagePart; content: FrameContent }[] {
  const out: { part: StagePart; content: FrameContent }[] = [];
  for (const part of stageParts(sel)) {
    const content = frameContentAt(doc, part.layer, sel.frame);
    if (content) out.push({ part, content });
  }
  return out;
}

/** A primeira (e, no elemento sozinho, única) parte com o conteúdo dela. */
function firstPart(doc: Doc, sel: PlacedSelection): { part: StagePart; content: FrameContent } {
  return contents(doc, sel)[0]!;
}

/** null, seleção vazia ou de vários quadros (isMultiFrame) → 'none'. Não muta. */
export function transformPanelView(doc: Doc, sel: PlacedSelection | null): TransformPanelView {
  if (!sel || isMultiFrame(sel)) return NONE;
  const parts = contents(doc, sel);
  if (parts.length === 0) return NONE;
  if (parts.length === 1) {
    const { part, content } = parts[0]!;
    const f = part.selection;
    const lone = f.groups.length === 1 && f.lifted.floating.edges.length === 0 ? content.elements[f.groups[0]!] : undefined;
    if (lone) {
      const view = elementTransformView(content, f);
      if (!view) return NONE;
      return { kind: 'element', values: decomposeMatrix(lone.matrix ?? IDENTITY), pivot: view.pivot };
    }
    if (f.groups.length === 0 && f.lifted.floating.edges.length === 0) return NONE;
    const multi = isMultiTransform(f) ? multiTransformView(content, f) : null;
    if (multi) return { kind: 'relative', values: decomposeMatrix(f.applied ?? IDENTITY), pivot: multi.pivot };
    return { kind: 'relative', values: decomposeMatrix(f.lifted.transform?.applied ?? IDENTITY), pivot: transformView(f.lifted).pivot };
  }
  const box = stageSelectionBox(doc, sel);
  const pivot = sel.pivot ?? (box ? mid([box.minX, box.minY], [box.maxX, box.maxY]) : null);
  if (!pivot) return NONE;
  return { kind: 'relative', values: decomposeMatrix(sel.applied ?? IDENTITY), pivot };
}

// ---------- As contas ----------

/** `l` (só a parte linear) em volta de `p`: o ponto p fica parado. */
function aboutPoint(l: Matrix, p: Point): Matrix {
  return { a: l.a, b: l.b, c: l.c, d: l.d, tx: p[0] - (l.a * p[0] + l.c * p[1]), ty: p[1] - (l.b * p[0] + l.d * p[1]) };
}

const EPS = 1e-9;
const linearIdentity = (m: Matrix): boolean => Math.abs(m.a - 1) < EPS && Math.abs(m.b) < EPS && Math.abs(m.c) < EPS && Math.abs(m.d - 1) < EPS;

/** O elemento com a matriz nova (identidade: sem a chave). */
const withMatrix = (e: FrameContent['elements'][number], m: Matrix) => (isIdentity(m) ? withoutMatrix(e) : { ...e, matrix: m });

const sameMatrix = (p: Matrix, q: Matrix): boolean => p.a === q.a && p.b === q.b && p.c === q.c && p.d === q.d && p.tx === q.tx && p.ty === q.ty;

/** doc com o conteúdo da camada trocado, só se mudou. */
const withContent = (doc: Doc, layer: number, frame: number, from: FrameContent, to: FrameContent): Doc =>
  to.shape === from.shape && to.elements === from.elements ? doc : setFrameContent(doc, layer, frame, to);

/** A escala `v` (em %) limitada para a caixa local de `extent` px caber em MAX_EXTENT_PX, com o mínimo de MIN_SCALE_PERCENT. */
function limitScale(v: number, extent: number): number {
  const max = extent > 0 ? Math.min(MAX_SHOWN_PERCENT * 100, (MAX_EXTENT_PX / extent) * 100) : MAX_SHOWN_PERCENT * 100;
  const mag = Math.max(MIN_SCALE_PERCENT, Math.min(Math.abs(v), max));
  return v < 0 ? -mag : mag;
}

/**
 * Edição absoluta de um elemento sozinho (nos eixos dele), com o ponto de transformação parado. null = a matriz não muda. Devolve uma cópia
 * da seleção: a identidade dela é a chave da memória do painel (nextPanelMemory) e o Ctrl+Z/Ctrl+Y restauram o objeto de antes.
 */
function editElement(doc: Doc, sel: PlacedSelection, view: ActiveView, target: TransformValues): StageEdit | null {
  const { part, content } = firstPart(doc, sel);
  const i = part.selection.groups[0]!;
  const e = content.elements[i]!;
  const local = localBounds(e);
  const limited: TransformValues = { ...target, width: limitScale(target.width, local ? local.maxX - local.minX : 0), height: limitScale(target.height, local ? local.maxY - local.minY : 0) };
  const centre: Point = e.pivot ?? (local ? mid([local.minX, local.minY], [local.maxX, local.maxY]) : [0, 0]);
  const l = linearOf(limited);
  const next = gridMatrix({ ...l, tx: view.pivot[0] - (l.a * centre[0] + l.c * centre[1]), ty: view.pivot[1] - (l.b * centre[0] + l.d * centre[1]) });
  if (sameMatrix(next, gridMatrix(e.matrix ?? IDENTITY))) return null;
  const elements = content.elements.map((x, k) => (k === i ? withMatrix(x, next) : x));
  return { doc: setFrameContent(doc, part.layer, sel.frame, { shape: content.shape, elements }), selection: { ...sel }, current: null };
}

/** Os elementos tocados com a matriz na grade do original (16.16 e twips). */
function onGrid(content: FrameContent, groups: readonly number[], elements: FrameContent['elements']): FrameContent['elements'] {
  const picked = new Set(groups);
  return elements.map((e, k) => (picked.has(k) && e.matrix && e !== content.elements[k] ? { ...e, matrix: gridMatrix(e.matrix) } : e));
}

/**
 * A afim `delta` do palco aplicada a cada parte da seleção (relativa, nos eixos do palco): forma solta por transformSelection (continua levantada),
 * elementos pela matriz (transformFrameSelectionBy, matriz na grade). Uma parte só: a seleção (caixa e ponto vão junto); várias camadas:
 * `pivot` e `applied` gravados na seleção (a principal leva, a da camada `main`); a camada atual não muda. `pivot` null (o painel Info) não cria ponto
 * novo na seleção de várias camadas: o `sel.pivot` que existia anda pela afim (twip), e sem ele a seleção continua sem ponto.
 */
export function applyStageDelta(doc: Doc, sel: PlacedSelection, delta: Matrix, pivot: Point | null, main: number = sel.layer): StageEdit {
  const parts = contents(doc, sel);
  const single = parts.length === 1;
  let out = doc;
  const placed: StagePart[] = [];
  for (const { part, content } of parts) {
    const f = part.selection;
    let edit: FrameEdit;
    if (f.groups.length === 0) {
      // Uma forma solta sozinha: a afim exata, como a Free Transform; com várias partes, no twip como o.
      edit = { content, selection: { ...f, lifted: transformSelection(f.lifted, single ? delta : twipTranslation(delta)) } };
    } else {
      const base: FrameSelection = single ? (isMultiTransform(f) ? { ...f, box: multiTransformView(content, f)!.box } : f) : { lifted: f.lifted, groups: f.groups };
      const done = transformFrameSelectionBy(content, base, twipTranslation(delta));
      edit = { content: { shape: done.content.shape, elements: onGrid(content, f.groups, done.content.elements) }, selection: done.selection };
    }
    out = withContent(out, part.layer, sel.frame, content, edit.content);
    placed.push({ layer: part.layer, selection: edit.selection! });
  }
  if (single) return { doc: out, selection: placeFrameSelection({ layer: parts[0]!.part.layer, frame: sel.frame }, placed[0]!.selection), current: null };
  const next = placeStageSelection(sel.frame, placed, main);
  const applied = appliedOf(delta, sel.applied);
  const kept = pivot ?? (sel.pivot ? quantize(applyMatrix(delta, sel.pivot)) : null);
  return { doc: out, selection: next && { ...next, ...(kept ? { pivot: kept } : {}), ...applied }, current: null };
}

/** Δ para chegar a `target` a partir de `view` (relativo): linearOf(target)·inverse(linearOf(view.values)) em volta do ponto. null = sem inversa ou nada a fazer. */
function relativeDelta(view: ActiveView, target: TransformValues): Matrix | null {
  const inv = invert(linearOf(view.values));
  if (!inv) return null;
  const l = compose(linearOf(target), inv);
  return linearIdentity(l) ? null : aboutPoint(l, view.pivot);
}

/**
 * Aplica valores-alvo. 'element': L' = linearOf(target) com |largura| e |altura| limitadas para a caixa local caber em MAX_EXTENT_PX;
 * t' tal que o ponto do elemento (e.pivot no conteúdo, ou o centro da caixa local) fica no mesmo lugar do palco; matriz =
 * gridMatrix(...) (identidade → sem a chave). 'relative': Δ = linearOf(target)·inverse(linearOf(view.values)) em volta de view.pivot; cada
 * parte por transformFrameSelectionBy(content, part, twipTranslation(Δ)) (forma solta sozinha: transformSelection, como no original); com várias
 * camadas grava sel.pivot = view.pivot e sel.applied. null = nada a fazer: 'none', matriz final igual à atual (elemento) ou Δ identidade
 * (relativo) — quem chama não grava passo. current = null (a camada atual não muda). Não muta.
 */
export function transformPanelEdit(doc: Doc, sel: PlacedSelection, target: TransformValues): StageEdit | null {
  const view = transformPanelView(doc, sel);
  if (view.kind === 'none') return null;
  if (view.kind === 'element') return editElement(doc, sel, view, target);
  const delta = relativeDelta(view, target);
  return delta && applyStageDelta(doc, sel, delta, view.pivot);
}

/** Reset: transformPanelEdit com width = height = 100 e os ângulos dos valores mostrados. null quando os dois já são 100 (desabilitado). */
export function transformPanelReset(doc: Doc, sel: PlacedSelection, shown: TransformValues): StageEdit | null {
  if (formatTransformValue('width', shown.width) === '100.0' && formatTransformValue('height', shown.height) === '100.0') return null;
  return transformPanelEdit(doc, sel, { ...shown, width: 100, height: 100 });
}

/**
 * Remove Transform do painel. Com algum elemento: removeTransformOnFrame em cada parte (as formas soltas ficam; a seleção sai sem
 * box/pivot/applied). Forma solta sozinha (uma ou várias camadas sem elemento): Δ = inverso da parte linear aplicada, em volta do ponto
 * (aplicado identidade → o mesmo doc e a mesma seleção: passo vazio, como o). null só com 'none'.
 */
export function transformPanelRemove(doc: Doc, sel: PlacedSelection): StageEdit | null {
  const view = transformPanelView(doc, sel);
  if (view.kind === 'none') return null;
  const parts = contents(doc, sel);
  if (parts.some(({ part }) => part.selection.groups.length > 0)) {
    let out = doc;
    const placed: StagePart[] = [];
    for (const { part, content } of parts) {
      const edit = part.selection.groups.length > 0 ? removeTransformOnFrame(content, part.selection) : null;
      if (!edit) {
        placed.push(part);
        continue;
      }
      out = withContent(out, part.layer, sel.frame, content, edit.content);
      placed.push({ layer: part.layer, selection: edit.selection! });
    }
    if (parts.length === 1) return { doc: out, selection: placeFrameSelection({ layer: parts[0]!.part.layer, frame: sel.frame }, placed[0]!.selection), current: null };
    return { doc: out, selection: placeStageSelection(sel.frame, placed, sel.layer), current: null };
  }
  const inv = invert(linearOf(view.values));
  if (linearIdentity(linearOf(view.values)) || !inv) return { doc, selection: sel, current: null };
  return applyStageDelta(doc, sel, aboutPoint(inv, view.pivot), view.pivot);
}

/** A cópia de cada parte, na própria camada, no lugar, no topo da pilha (forma solta levantada por cima de tudo); só as cópias selecionadas. */
function duplicateParts(doc: Doc, sel: PlacedSelection): StageEdit | null {
  const parts = stageParts(sel);
  // As cópias saem antes de soltar a seleção (copyStage lê a parte solta no lugar em que ela está).
  const clips = parts.map((part) => copyStage(doc, placeStageSelection(sel.frame, [part], part.layer)!, 0));
  let out = doc;
  const placed: StagePart[] = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    // A primeira colagem solta a seleção inteira (pasteStage); as outras já partem do documento solto.
    const pasted = pasteStage(out, i === 0 ? sel : null, clips[i]!, { layer: part.layer, frame: sel.frame }, { kind: 'place' }, { sameDocument: true, choice: 'keep', host: null });
    if (!pasted || pasted.kind !== 'pasted') return null;
    out = pasted.doc;
    placed.push(...stageParts(pasted.selection));
  }
  return { doc: out, selection: placeStageSelection(sel.frame, placed, sel.layer), current: null };
}

/**
 * Duplicate Selection and Transform, em dois resultados (duas linhas no History). `duplicated`: em cada parte, copyStage + pasteStage
 * com { kind: 'place' } na própria camada (elementos no topo da pilha; forma solta levantada por cima de tudo); só as cópias
 * selecionadas. `transformed`: sobre `duplicated`, os `values` aplicados de novo como relativos — cópia 'element' com matriz M:
 * linear' = linearOf({100, 100, values.skewH, values.skewV}) · L(M) · diag(values.width/100, values.height/100), ponto parado, gridMatrix;
 * cópia 'relative': Δ = linearOf(values) em volta do ponto, como transformPanelEdit. null com 'none'.
 */
export function transformPanelDuplicate(doc: Doc, sel: PlacedSelection, values: TransformValues): { duplicated: StageEdit; transformed: StageEdit } | null {
  const before = transformPanelView(doc, sel);
  if (before.kind === 'none') return null;
  const duplicated = duplicateParts(doc, sel);
  if (!duplicated || !duplicated.selection) return null;
  const view = transformPanelView(duplicated.doc, duplicated.selection);
  if (view.kind === 'none') return { duplicated, transformed: duplicated };
  if (view.kind === 'element') {
    const { part, content } = firstPart(duplicated.doc, duplicated.selection);
    const i = part.selection.groups[0]!;
    const e = content.elements[i]!;
    const local = localBounds(e);
    const centre: Point = e.pivot ?? (local ? mid([local.minX, local.minY], [local.maxX, local.maxY]) : [0, 0]);
    const m = e.matrix ?? IDENTITY;
    const scale: Matrix = { a: values.width / 100, b: 0, c: 0, d: values.height / 100, tx: 0, ty: 0 };
    const l = compose(linearOf({ width: 100, height: 100, skewH: values.skewH, skewV: values.skewV }), compose({ ...m, tx: 0, ty: 0 }, scale));
    const next = gridMatrix({ ...l, tx: view.pivot[0] - (l.a * centre[0] + l.c * centre[1]), ty: view.pivot[1] - (l.b * centre[0] + l.d * centre[1]) });
    const elements = content.elements.map((x, k) => (k === i ? withMatrix(x, next) : x));
    return { duplicated, transformed: { doc: setFrameContent(duplicated.doc, part.layer, duplicated.selection.frame, { shape: content.shape, elements }), selection: { ...duplicated.selection }, current: null } };
  }
  return { duplicated, transformed: applyStageDelta(duplicated.doc, duplicated.selection, aboutPoint(linearOf(values), view.pivot), view.pivot) };
}

/**
 * Scale and Rotate: Δ = R(rotate)·S(scale/100, scale/100) em volta do ponto, aplicado como relativo também a um elemento sozinho
 * (matriz' = gridMatrix(Δ·M), ponto parado). null = sem seleção, ou Δ identidade (100 e múltiplo de 360: sem passo).
 */
export function scaleAndRotateStage(doc: Doc, sel: PlacedSelection, scale: number, rotate: number): StageEdit | null {
  const view = transformPanelView(doc, sel);
  if (view.kind === 'none' || isMultiFrame(sel)) return null;
  const s = scale / 100;
  const l = compose(rotateAbout([0, 0], rotate), scaleAbout([0, 0], s, s));
  if (linearIdentity(l)) return null;
  // Várias camadas: em volta do centro da caixa de tudo, truncado ao twip (o ponto movido não vale); a atual vai para a mais de baixo com forma solta.
  if (isMultiLayer(sel)) {
    const center = stageCommandCenter(doc, sel);
    if (!center) return null;
    const { pivot: _pivot, ...base } = sel;
    const current = bottomLooseLayer(sel);
    // A principal acompanha a atual nova: desfazer um comando seguinte volta a ela.
    return { ...applyStageDelta(doc, base, aboutPoint(l, center), null, current ?? sel.layer), current };
  }
  const delta = aboutPoint(l, view.pivot);
  if (view.kind === 'relative') return applyStageDelta(doc, sel, delta, view.pivot);
  const { part, content } = firstPart(doc, sel);
  const i = part.selection.groups[0]!;
  const e = content.elements[i]!;
  const next = gridMatrix(compose(delta, e.matrix ?? IDENTITY));
  const elements = content.elements.map((x, k) => (k === i ? withMatrix(x, next) : x));
  return { doc: setFrameContent(doc, part.layer, sel.frame, { shape: content.shape, elements }), selection: { ...sel }, current: null };
}

/** Habilitação: none → tudo false; com seleção constrain/duplicate/remove true e reset = formatado(width) ≠ "100.0" || formatado(height) ≠ "100.0". */
export function transformPanelButtons(view: TransformPanelView, shown: TransformValues | null): { constrain: boolean; reset: boolean; duplicate: boolean; remove: boolean } {
  if (view.kind === 'none') return { constrain: false, reset: false, duplicate: false, remove: false };
  const v = shown ?? view.values;
  return { constrain: true, reset: formatTransformValue('width', v.width) !== '100.0' || formatTransformValue('height', v.height) !== '100.0', duplicate: true, remove: true };
}

// ---------- A memória do painel ----------

/**
 * A memória do painel, chaveada pela identidade da seleção (o renderer a guarda). `shown` = o que os campos mostram; `repeat` = o que o
 * Duplicate aplica (u-dup1 → 60, u-dup2 → 90: o Duplicate não muda `repeat`). `radio` = o rádio ao selecionar.
 */
export interface TransformPanelMemory {
  readonly selection: PlacedSelection | null;
  readonly shown: TransformValues | null;
  readonly repeat: TransformValues | null;
  readonly radio: TransformRadio;
  readonly lastRotate: number;
}
export const INITIAL_PANEL_MEMORY: TransformPanelMemory = { selection: null, shown: null, repeat: null, radio: 'rotate', lastRotate: 0 };

const rotateOf = (v: TransformValues, before: number): number => (sameAngle(v) ? v.skewH : before);

/**
 * A memória para a seleção de agora: mesma seleção → a mesma memória; outra → shown = repeat = view.values, radio = sameAngle ? rotate :
 * skew; sem seleção → shown/repeat null, radio e lastRotate ficam (o Rotate esmaecido mostra lastRotate).
 */
export function nextPanelMemory(mem: TransformPanelMemory, sel: PlacedSelection | null, view: TransformPanelView): TransformPanelMemory {
  if (sel === mem.selection && (sel === null || mem.shown !== null)) return mem;
  if (!sel || view.kind === 'none') return { ...mem, selection: sel, shown: null, repeat: null };
  return { selection: sel, shown: view.values, repeat: view.values, radio: sameAngle(view.values) ? 'rotate' : 'skew', lastRotate: rotateOf(view.values, mem.lastRotate) };
}

/** Depois de uma edição do painel (campo, Reset, Remove): selection = a nova, shown = repeat = alvo (o digitado, -200 continua -200), lastRotate. */
export function memoryAfterEdit(mem: TransformPanelMemory, sel: PlacedSelection | null, target: TransformValues): TransformPanelMemory {
  return { ...mem, selection: sel, shown: target, repeat: target, lastRotate: rotateOf(target, mem.lastRotate) };
}

/** Depois do Duplicate: selection = a da cópia, shown = view da cópia, repeat igual. */
export function memoryAfterDuplicate(mem: TransformPanelMemory, sel: PlacedSelection | null, view: TransformPanelView): TransformPanelMemory {
  if (view.kind === 'none') return { ...mem, selection: sel, shown: null };
  return { ...mem, selection: sel, shown: view.values, lastRotate: rotateOf(view.values, mem.lastRotate) };
}

// ---------- Janela Scale and Rotate ----------

export const SCALE_AND_ROTATE_LABEL = 'Scale and Rotate...';
export interface ScaleRotateMemory {
  readonly scale: number;
  readonly rotate: number;
}
export const FACTORY_SCALE_ROTATE: ScaleRotateMemory = { scale: 100, rotate: 0 };
export const SCALE_ROTATE_ALERT = NUMBER_ALERT;
/** O menor Scale que a janela aceita: 0 volta como 0.2 (escala 0,002). */
export const MIN_DIALOG_SCALE = 0.2;

/** Os textos dos campos: números → { ok, scale, rotate } com scale 0 → 0.2 (|s| < 0.2 → sinal·0.2, não conferido); qualquer não-número (também vazio) → { ok: false, alert }. */
export function readScaleRotateFields(scaleText: string, rotateText: string): { ok: true; scale: number; rotate: number } | { ok: false; alert: string } {
  const [s, r] = [scaleText.trim(), rotateText.trim()];
  if (!NUMBER.test(s) || !NUMBER.test(r)) return { ok: false, alert: SCALE_ROTATE_ALERT };
  const scale = Number(s);
  return { ok: true, scale: Math.abs(scale) < MIN_DIALOG_SCALE ? (scale < 0 ? -MIN_DIALOG_SCALE : MIN_DIALOG_SCALE) : scale, rotate: Number(r) };
}

/** O texto que a janela abre: String(valor) ("0.2", "400", "-50"). */
export const scaleRotateText = (v: number): string => String(v + 0);
