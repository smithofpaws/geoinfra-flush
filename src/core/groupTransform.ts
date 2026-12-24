// Transformar grupos e Drawing Objects: a caixa da Free Transform de um elemento, o gesto no palco, Modify >
// Transform (Flip, Rotate 90°) em elementos e na seleção mista, o que o submenu habilita e W/H do Properties. A
// transformação fica na matriz do elemento (`GroupElement.matrix`): o conteúdo não é refeito, como no original
//. Código puro e imutável; o gesto reusa as zonas e as
// matrizes (freeTransform.ts).

import { applyMatrix, compose, IDENTITY, invert, isIdentity, scaleAbout, translation, type Matrix } from './affine';
import type { FrameContent, FrameElement } from './document';
import { applyProjective, distortQuad, distortShape, isStrictlyConvex, projectiveFromQuads, quadOrientation, type Projective } from './distort';
import {
  alignDistortedBox,
  appliedOf,
  applyTransformCommand,
  ctrlDistortZone,
  distortLifted,
  envelopeAfterDrag,
  envelopeLifted,
  transformCommandMatrix,
  transformSelection,
  zoneAt,
  zoneMatrix,
  type EnvelopeView,
  type TransformCommand,
  type TransformModifiers,
  type TransformView,
  type TransformZone,
} from './freeTransform';
import { boxEnvelope, coonsPoint, envelopeShape, sessionHolds, type Envelope } from './envelope';
import { FIXED_ONE, gridApply, gridMatrix } from './fixedMatrix';
import { quantize, type Box, type Point } from './geometry';
import {
  bakeElement,
  groupBounds,
  hasShapeParts,
  isMatrixOnly,
  isSymbolLike,
  localBounds,
  moveFrameSelection,
  selectionBox,
  strokePad,
  transformElement,
  withoutMatrix,
  type FrameEdit,
  type FrameEnvelopeBase,
  type FrameSelection,
} from './group';
import { floatingAtOffset, type LiftedSelection, type Quad } from './selection';
import { shapeBounds } from './shape';
import type { FreeTransformMode } from './toolOptions';

const mid = (p: Point, q: Point): Point => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];

/**
 * Caixa da Free Transform de um elemento: a caixa do conteúdo (nas coordenadas dele) aumentada da meia espessura do maior
 * traço de cada lado, com os cantos tl, tr, br, bl levados pela matriz dele, sem arredondar. Existe desde antes do primeiro
 * arraste (diferente da forma solta) e gira junto com o elemento. null se o elemento está vazio.
 */
export function elementBox(e: FrameElement): Quad | null {
  const b = localBounds(e);
  if (!b) return null;
  // A caixa de uma instância não leva meio traço; a de grupo e Drawing Object leva.
  const pad = isMatrixOnly(e) ? 0 : strokePad(e);
  const corners: Point[] = [
    [b.minX - pad, b.minY - pad],
    [b.maxX + pad, b.minY - pad],
    [b.maxX + pad, b.maxY + pad],
    [b.minX - pad, b.maxY + pad],
  ];
  const m = e.matrix;
  const [tl, tr, br, bl] = m ? corners.map((c) => applyMatrix(m, c)) : corners;
  return [tl!, tr!, br!, bl!];
}

/** O único elemento selecionado (sem parte solta), ou null. */
function onlyElement(content: FrameContent, sel: FrameSelection): FrameElement | null {
  if (sel.groups.length !== 1 || hasShapeParts(sel)) return null;
  return content.elements[sel.groups[0]!] ?? null;
}

/** O ponto de transformação de um elemento no nível de fora: gridApply(e.matrix ?? IDENTITY, e.pivot); null sem `pivot`. */
export function elementPivot(e: FrameElement): Point | null {
  return e.pivot ? gridApply(e.matrix ?? IDENTITY, e.pivot) : null;
}

/**
 * `e` com o ponto de transformação em `p` (nível de fora): pivot = quantize(M⁻¹·p) nas coordenadas do conteúdo (M = e.matrix ??
 * IDENTITY). M sem inversa: o próprio `e`. Não muta.
 */
export function setElementPivot(e: FrameElement, p: Point): FrameElement {
  const inv = e.matrix ? invert(e.matrix) : IDENTITY;
  if (!inv) return e;
  return { ...e, pivot: quantize(applyMatrix(inv, p)) };
}

/**
 * A vista da Free Transform quando a seleção é um elemento sozinho (groups.length === 1, sem parte solta): box =
 * elementBox, pivot = elementPivot(e) ?? centro da caixa (o ponto é do elemento; `sel.pivot` não conta aqui). null em
 * qualquer outro caso (o chamador segue como hoje).
 */
export function elementTransformView(content: FrameContent, sel: FrameSelection): TransformView | null {
  const e = onlyElement(content, sel);
  const box = e && elementBox(e);
  if (!e || !box) return null;
  const view: TransformView = { box, pivot: elementPivot(e) ?? mid(box[0], box[2]) };
  // O Drawing Object aceita o Envelope, na caixa com meio traço (alinhada, no nível de fora); grupo e instância sozinhos não.
  if (e.drawingObject === true) {
    const b = groupBounds(e);
    if (b) {
      const pad = strokePad(e);
      return { ...view, envelope: frameEnvelopeView(content, sel, { minX: b.minX - pad, minY: b.minY - pad, maxX: b.maxX + pad, maxY: b.maxY + pad }) };
    }
  }
  return view;
}

/** Os objetos que a sessão do Envelope compara: a parte levantada e os elementos selecionados, nesta ordem. */
export function envelopeObjects(content: FrameContent, sel: { lifted: LiftedSelection; groups: readonly number[] }): readonly object[] {
  return [sel.lifted, ...sel.groups.map((i) => content.elements[i]).filter((e): e is FrameElement => !!e)];
}

/** O Envelope da seleção do quadro: o da sessão que vale, ou o reto da caixa `box` (from = shown). */
function frameEnvelopeView(content: FrameContent, sel: FrameSelection, box: Box): EnvelopeView {
  const session = sel.envelope;
  if (session && sessionHolds(session, envelopeObjects(content, sel))) return { box: session.box, from: session.envelope, shown: session.envelope };
  const env = boxEnvelope(box);
  return { box, from: env, shown: env };
}

/**
 * A afim `m` (no nível do conteúdo) aplicada à seleção inteira: cada elemento selecionado por transformElement (a matriz
 * nova entra à esquerda); a parte solta por transformSelection(lifted, m) (continua levantada e funde ao soltar); o
 * sel.pivot, se existe, passa por m e vai ao twip. Ordem e índices iguais. Usado por Modify > Transform, pelo gesto da Free
 * Transform, pelo W/H e pelo replay de API.
 */
export function transformFrameSelectionBy(content: FrameContent, sel: FrameSelection, m: Matrix): FrameEdit {
  const picked = new Set(sel.groups);
  const elements = content.elements.map((e, i) => (picked.has(i) ? transformElement(e, m) : e));
  const lifted = hasShapeParts(sel) ? transformSelection(sel.lifted, m) : sel.lifted;
  const pivot = sel.pivot && quantize(applyMatrix(m, sel.pivot));
  // A caixa da seleção múltipla vai pela mesma afim, sem arredondar (como a caixa).
  const box = sel.box && (sel.box.map((c) => applyMatrix(m, c)) as unknown as Quad);
  // O painel Transform mostra a afim acumulada da seleção múltipla (a de um elemento sozinho é a matriz dele).
  const applied = isMultiTransform(sel) ? appliedOf(m, sel.applied) : {};
  return { content: { shape: content.shape, elements }, selection: { lifted, groups: sel.groups, ...(pivot ? { pivot } : {}), ...(box ? { box } : {}), ...applied } };
}

/**
 * Modify > Transform (Flip Horizontal/Vertical, Rotate 90° CW/CCW). Só parte solta: { content (o mesmo objeto), seleção com
 * applyTransformCommand(lifted, cmd) } — o mesmo comando de antes, sem mudança. Um elemento sozinho: em volta de
 * elementTransformView(...).pivot. Outros casos (vários elementos; parte solta + elementos): em volta do centro de
 * selectionBox(content, sel), como o original. null = nada selecionado.
 */
export function transformCommandOnFrame(content: FrameContent, sel: FrameSelection | null, cmd: TransformCommand): FrameEdit | null {
  if (!sel) return null;
  if (sel.groups.length === 0) {
    if (!hasShapeParts(sel)) return null;
    return { content, selection: { ...sel, lifted: applyTransformCommand(sel.lifted, cmd) } };
  }
  const view = frameTransformView(content, sel);
  const box = view ? null : selectionBox(content, sel);
  const center = view ? view.pivot : box && mid([box.minX, box.minY], [box.maxX, box.maxY]);
  if (!center) return null;
  return transformFrameSelectionBy(content, sel, transformCommandMatrix(cmd, center));
}

/**
 * O que o submenu Modify > Transform habilita: `enabled` false = tudo desabilitado (sem seleção); `distortEnvelope` false
 * com só elementos selecionados (um ou mais, sem parte solta).
 */
export interface TransformMenuState {
  enabled: boolean;
  distortEnvelope: boolean;
}

/**
 * O Distort (e o Envelope) só aceita forma solta ou algum Drawing Object na seleção: grupo e instância sozinhos não
 *. O mesmo que selectionHasShape de toolOptions, sem importá-lo (ele puxa o Brush e o Pencil).
 */
export function canDistortFrame(content: FrameContent, sel: FrameSelection): boolean {
  return hasShapeParts(sel) || sel.groups.some((i) => content.elements[i]?.drawingObject === true);
}

/** `content` null = sem conteúdo à mão: só a parte solta habilita o Distort (o Drawing Object sozinho precisa do conteúdo). */
export function transformMenuState(content: FrameContent | null, sel: FrameSelection | null): TransformMenuState {
  const parts = !!sel && hasShapeParts(sel);
  return { enabled: !!sel && (parts || sel.groups.length > 0), distortEnvelope: !!sel && (parts || (!!content && canDistortFrame(content, sel))) };
}

// ---------- Gesto da Free Transform num elemento ----------

/** Um arraste da Free Transform num elemento: tudo calculado a partir do conteúdo, da seleção e da vista do começo. */
export interface ElementGesture {
  zone: TransformZone;
  start: Point;
  content: FrameContent;
  sel: FrameSelection;
  view: TransformView;
  pixel: number;
  /** Só no Distort: o último deslocamento aceito (quadrilátero estritamente convexo). Ausente = nenhum ainda. */
  accepted?: Point;
}

/** A zona do aperto: Ctrl no modo livre sobre uma alça faz o Distort, se a seleção o aceita (ctrlDistortZone). */
function pressedZone(zone: TransformZone, mode: FreeTransformMode | null | undefined, mods: TransformModifiers | undefined, canDistort: boolean): TransformZone {
  const free = !mode;
  return mods?.ctrl && free ? ctrlDistortZone(zone, canDistort) : zone;
}

/**
 * Ctrl no canto de um texto sozinho não faz nada: a zona vira a do Distort, que o texto não aceita e que
 * não grava passo (distortFrameGesture devolve a seleção intacta).
 */
function pressedFor(zone: TransformZone, mode: FreeTransformMode | null | undefined, mods: TransformModifiers | undefined, content: FrameContent, sel: FrameSelection): TransformZone {
  if (mods?.ctrl && !mode && zone.kind === 'scale' && onlyElement(content, sel)?.text) return { kind: 'distort', handle: zone.handle };
  return pressedZone(zone, mode, mods, canDistortFrame(content, sel));
}

/**
 * null = a seleção não é um elemento sozinho, ou p está fora das zonas (zoneAt da vista): o chamador segue como a
 * Selection. `pixel` = tamanho de um pixel de tela em unidades do palco (1 / zoom). `mode` = o modo da Free Transform ligado nas
 * Options; `mods.ctrl` faz o Distort no modo livre.
 */
export function beginElementGesture(content: FrameContent, sel: FrameSelection, p: Point, pixel: number, mode?: FreeTransformMode | null, mods?: TransformModifiers): ElementGesture | null {
  const view = elementTransformView(content, sel);
  const zone = view && zoneAt(view, p, pixel, mode);
  const pressed = zone && pressedFor(zone, mode, mods, content, sel);
  return view && pressed ? { zone: pressed, start: p, content, sel, view, pixel } : null;
}

/** O gesto depois do mouse em p: no Distort guarda o deslocamento se o quadrilátero fica estritamente convexo; nos outros devolve g. */
export function stepElementGesture(g: ElementGesture, p: Point, mods: TransformModifiers): ElementGesture {
  if (g.zone.kind !== 'distort') return g;
  const delta: Point = [p[0] - g.start[0], p[1] - g.start[1]];
  const quad = distortQuad(g.view.box, g.view.box, g.zone.handle, delta, mods.shift);
  return isStrictlyConvex(quad, quadOrientation(g.view.box)) ? { ...g, accepted: delta } : g;
}

/** Um Drawing Object com a matriz incorporada e o conteúdo levado pela projetiva (matriz identidade); os outros elementos ficam. */
function distortElement(e: FrameElement, h: Projective, at: Point): FrameElement {
  if (e.drawingObject !== true) return e;
  const baked = bakeElement(e);
  return { ...baked, shape: distortShape(baked.shape, h, at), ...(baked.pivot ? { pivot: quantize(applyProjective(h, baked.pivot)) } : {}) };
}

/**
 * O Distort de um gesto (ftm-d-dobj, ftm-d-mixed): a caixa da vista é a de origem e a mostrada; a projetiva leva a caixa ao
 * quadrilátero do último deslocamento aceito. Drawing Object sozinho: conteúdo refeito, matriz identidade. Seleção múltipla: a parte
 * solta e os Drawing Objects selecionados mudam, grupos e instâncias ficam, sel.box = o quadrilátero. Sem deslocamento aceito ou
 * sem o que distorcer: a mesma seleção.
 */
function distortFrameGesture(g: ElementGesture, shift: boolean): FrameEdit {
  const unchanged: FrameEdit = { content: g.content, selection: g.sel };
  const zone = g.zone;
  if (zone.kind !== 'distort' || !canDistortFrame(g.content, g.sel) || !g.accepted) return unchanged;
  if (g.accepted[0] === 0 && g.accepted[1] === 0) return unchanged;
  const box = g.view.box;
  const quad = distortQuad(box, box, zone.handle, g.accepted, shift);
  const h = projectiveFromQuads(box, quad);
  if (!h) return unchanged;
  const at = mid(box[0], box[2]);
  const edit = distortFrameSelectionBy(g.content, g.sel, h, at);
  if (!isMultiTransform(g.sel)) return { content: edit.content, selection: g.sel };
  return { content: edit.content, selection: { ...edit.selection!, box: quad } };
}

/**
 * A seleção levada pela projetiva `h` (`at` = o centro da caixa de origem): a parte solta (distortLifted) e os Drawing Objects selecionados
 * (conteúdo refeito, matriz identidade); grupos e instâncias ficam. `sel.pivot`, se existe, vai pela projetiva; `box` e `applied` ficam como
 * estavam (quem chama põe o quadrilátero novo). Não muta.
 */
export function distortFrameSelectionBy(content: FrameContent, sel: FrameSelection, h: Projective, at: Point): FrameEdit {
  const picked = new Set(sel.groups);
  const elements = content.elements.map((e, i) => (picked.has(i) ? distortElement(e, h, at) : e));
  const lifted = hasShapeParts(sel) ? distortLifted(sel.lifted, h, at) : sel.lifted;
  const pivot = sel.pivot && quantize(applyProjective(h, sel.pivot));
  return { content: { shape: content.shape, elements }, selection: { lifted, groups: sel.groups, ...(pivot ? { pivot } : {}), ...(sel.box ? { box: sel.box } : {}), ...(sel.applied ? { applied: sel.applied } : {}) } };
}

/**
 * O Envelope de uma seleção do quadro: a parte solta (envelopeLifted, no palco) e cada Drawing Object selecionado (bakeElement, shape =
 * envelopeShape, matriz nenhuma, pivot pelo Coons no twip, beforeEnvelope = o que já tinha ?? o conteúdo assado de antes); grupos e
 * instâncias iguais. `sel.pivot` pelo Coons; `box` tirada (a vista volta à alinhada); `applied` fica. Não muta.
 */
export function envelopeFrameSelectionBy(content: FrameContent, sel: FrameSelection, box: Box, env: Envelope): FrameEdit {
  const picked = new Set(sel.groups);
  const elements = content.elements.map((e, i) => {
    if (!picked.has(i) || e.drawingObject !== true) return e;
    const baked = bakeElement(e);
    const before = baked.beforeEnvelope ?? { shape: baked.shape, elements: baked.elements };
    const { pivot: _pivot, ...rest } = baked;
    return {
      ...rest,
      shape: envelopeShape(baked.shape, box, env),
      beforeEnvelope: before,
      ...(baked.pivot ? { pivot: quantize(coonsPoint(box, env, baked.pivot)) } : {}),
    };
  });
  const lifted = hasShapeParts(sel) ? envelopeLifted(sel.lifted, box, env) : sel.lifted;
  const pivot = sel.pivot && quantize(coonsPoint(box, env, sel.pivot));
  return { content: { shape: content.shape, elements }, selection: { lifted, groups: sel.groups, ...(pivot ? { pivot } : {}), ...(sel.applied ? { applied: sel.applied } : {}) } };
}

function withoutEnvelope(sel: FrameSelection): FrameSelection {
  const { envelope: _envelope, ...rest } = sel;
  return rest;
}

/** O gesto do Envelope (soltar): refaz da base da sessão (ou do começo), com a sessão nova na seleção. Sem deslocamento: a mesma seleção. */
function envelopeFrameGesture(g: ElementGesture, p: Point, mods: TransformModifiers): FrameEdit {
  const unchanged: FrameEdit = { content: g.content, selection: g.sel };
  const view = g.view.envelope;
  if (!view || !canDistortFrame(g.content, g.sel)) return unchanged;
  const env = envelopeAfterDrag(view, g.zone, g.start, p, mods);
  if (!env || (p[0] === g.start[0] && p[1] === g.start[1])) return unchanged;
  const session = g.sel.envelope;
  const base: FrameEnvelopeBase = session && sessionHolds(session, envelopeObjects(g.content, g.sel)) ? session.base : { kind: 'frame', content: g.content, sel: withoutEnvelope(g.sel) };
  const edit = envelopeFrameSelectionBy(base.content, base.sel, view.box, env);
  const selection: FrameSelection = { ...edit.selection!, envelope: { box: view.box, envelope: env, base, after: envelopeObjects(edit.content, edit.selection!) } };
  return { content: edit.content, selection };
}

/**
 * O resultado com o mouse em p: zona 'pivot' → seleção múltipla: sel.pivot = quantize(p) e conteúdo igual; elemento sozinho:
 * o ponto vai para o elemento (setElementPivot) e a seleção é a mesma; 'move' →
 * moveFrameSelection(content, sel, p − start) (só a translação; o ponto vai junto); escala, giro e inclinação →
 * transformFrameSelectionBy(content, sel, zoneMatrix(view, zone, p − start, mods, pixel, rotationSnapPx)). `rotationSnapPx` é o raio do
 * giro do Snap to Objects em pixels de tela (0 = ímã desligado); o ponto de transformação grudado já vem em `p` (snapPivot).
 */
export function elementGestureAt(g: ElementGesture, p: Point, mods: TransformModifiers, rotationSnapPx = 0): FrameEdit {
  const { zone } = g;
  if (zone.kind === 'distort') return distortFrameGesture(g, mods.shift);
  if (zone.kind === 'envelope') return envelopeFrameGesture(g, p, mods);
  if (zone.kind === 'pivot') {
    if (isMultiTransform(g.sel)) return { content: g.content, selection: { ...g.sel, pivot: quantize(p) } }; // a `box` fica
    const i = g.sel.groups[0]!;
    const elements = g.content.elements.map((e, k) => (k === i ? setElementPivot(e, p) : e));
    return { content: { shape: g.content.shape, elements }, selection: g.sel };
  }
  const delta: Point = [p[0] - g.start[0], p[1] - g.start[1]];
  if (zone.kind === 'move') return moveFrameSelection(g.content, g.sel, delta[0], delta[1]);
  // Numa instância sozinha as alças escalam em volta do ponto e o Alt vai para a borda oposta: o contrário do grupo.
  const loneInstance = onlyElement(g.content, g.sel);
  // O mesmo vale para a inclinação do meio do lado no Rotate and Skew (ftm-c-inst-rs: o lado anda e o oposto vai ao contrário, em volta do ponto).
  const effective = (zone.kind === 'scale' || zone.kind === 'skew') && loneInstance && isMatrixOnly(loneInstance) ? { ...mods, alt: !mods.alt } : mods;
  const m = zoneMatrix(g.view, zone, delta, effective, g.pixel, rotationSnapPx);
  // Na seleção múltipla a caixa vigente é a da vista e a translação vai ao twip (a forma solta funde como o original).
  if (isMultiTransform(g.sel)) return transformFrameSelectionBy(g.content, { ...g.sel, box: g.view.box }, twipTranslation(m));
  return transformFrameSelectionBy(g.content, g.sel, m);
}

/**
 * Duplo clique no ponto. Elemento sozinho com `pivot` → content com o elemento sem a chave `pivot` e a seleção igual; seleção
 * múltipla com `sel.pivot` → content o mesmo e a seleção sem `pivot` (como nas versões anteriores). null = já estava no centro (sem passo).
 */
export function resetElementPivot(content: FrameContent, sel: FrameSelection): FrameEdit | null {
  if (isMultiTransform(sel)) {
    if (!sel.pivot) return null;
    return { content, selection: { lifted: sel.lifted, groups: sel.groups, ...(sel.box ? { box: sel.box } : {}), ...(sel.applied ? { applied: sel.applied } : {}) } };
  }
  const e = onlyElement(content, sel);
  if (e && isSymbolLike(e)) {
    // O ponto de uma instância (e de um bitmap) volta ao ponto de registro (a origem do símbolo), não ao centro da caixa.
    if (e.pivot && e.pivot[0] === 0 && e.pivot[1] === 0) return null;
    const i = sel.groups[0]!;
    return { content: { shape: content.shape, elements: content.elements.map((x, k) => (k === i ? { ...e, pivot: [0, 0] as Point } : x)) }, selection: sel };
  }
  if (!e?.pivot) return null;
  const { pivot: _pivot, ...rest } = e;
  const i = sel.groups[0]!;
  return { content: { shape: content.shape, elements: content.elements.map((x, k) => (k === i ? rest : x)) }, selection: sel };
}

// ---------- Free Transform com vários elementos ----------

/** Seleção múltipla para a Free Transform: dois ou mais elementos, ou parte solta + pelo menos um elemento. */
export function isMultiTransform(sel: { lifted: LiftedSelection; groups?: readonly number[] }): boolean {
  const n = sel.groups?.length ?? 0;
  return n >= 2 || (n === 1 && hasShapeParts(sel as FrameSelection));
}

/**
 * A vista da Free Transform de uma seleção múltipla: caixa = sel.box ?? a alinhada de selectionBox (sem traço, mesmo no
 * primeiro arraste), ponto = sel.pivot ?? centro da caixa. null se a seleção não é múltipla ou está vazia.
 */
export function multiTransformView(content: FrameContent, sel: FrameSelection): TransformView | null {
  if (!isMultiTransform(sel)) return null;
  let box: Quad | undefined = sel.box;
  if (!box) {
    const b = selectionBox(content, sel);
    if (!b) return null;
    box = [[b.minX, b.minY], [b.maxX, b.minY], [b.maxX, b.maxY], [b.minX, b.maxY]];
  }
  const view: TransformView = { box, pivot: sel.pivot ?? mid(box[0], box[2]) };
  if (!canDistortFrame(content, sel)) return view;
  // A caixa do Envelope é a alinhada de tudo, sem traço (env-d-mixed).
  const aligned = selectionBox(content, sel);
  return aligned ? { ...view, envelope: frameEnvelopeView(content, sel, aligned) } : view;
}

/** A vista da Free Transform de uma seleção com elementos; null = só parte solta (o chamador usa transformView) ou nada. */
export function frameTransformView(content: FrameContent, sel: FrameSelection): TransformView | null {
  return elementTransformView(content, sel) ?? multiTransformView(content, sel);
}

/** `m` com tx, ty no twip mais próximo; a, b, c, d iguais. A forma solta da seleção múltipla funde com essa translação, como o original. */
export function twipTranslation(m: Matrix): Matrix {
  const [tx, ty] = quantize([m.tx, m.ty]);
  return { ...m, tx, ty };
}

/** O gesto da Free Transform numa seleção múltipla; null se não é múltipla ou p está fora das zonas. */
export function beginMultiGesture(content: FrameContent, sel: FrameSelection, p: Point, pixel: number, mode?: FreeTransformMode | null, mods?: TransformModifiers): ElementGesture | null {
  const view = multiTransformView(content, sel);
  const zone = view && zoneAt(view, p, pixel, mode);
  const pressed = zone && pressedFor(zone, mode, mods, content, sel);
  return view && pressed ? { zone: pressed, start: p, content, sel, view, pixel } : null;
}

/**
 * Ctrl+Y (e o trilho do History para a frente): a seleção múltipla volta sem `box` e sem `pivot` (caixa alinhada, ponto no
 * centro). Qualquer outra seleção: o mesmo objeto.
 */
export function redoneSelection<S extends { lifted: LiftedSelection; groups?: readonly number[]; box?: Quad; pivot?: Point; applied?: Matrix }>(sel: S | null): S | null {
  if (!sel || !isMultiTransform(sel)) return sel;
  if (!sel.box && !sel.pivot && !sel.applied) return sel;
  const { box: _box, pivot: _pivot, applied: _applied, ...rest } = sel;
  return rest as unknown as S;
}

/**
 * Depois de Ctrl+Z e Ctrl+Y: a seleção com a caixa de um Distort (a que não é paralelogramo) volta alinhada: a parte solta
 * (também as das outras camadas) por alignDistortedBox e, na seleção múltipla, sem `box` e sem `pivot`. Qualquer outra: o mesmo objeto.
 */
export function alignDistortedFrameSelection<S extends { lifted: LiftedSelection; box?: Quad; pivot?: Point; others?: readonly { lifted: LiftedSelection }[] }>(sel: S | null): S | null {
  if (!sel) return sel;
  const lifted = alignDistortedBox(sel.lifted);
  const others = sel.others?.map((o) => {
    const l = alignDistortedBox(o.lifted);
    return l === o.lifted ? o : { ...o, lifted: l };
  });
  const sameOthers = !others || others.every((o, i) => o === sel.others![i]);
  const distortedBox = !!sel.box && !isParallelogramBox(sel.box);
  // A sessão do Envelope some depois de Ctrl+Z/Ctrl+Y (o modo já zerou).
  const session = !!(sel as { envelope?: unknown }).envelope;
  if (lifted === sel.lifted && sameOthers && !distortedBox && !session) return sel;
  const { envelope: _envelope, ...keep } = sel as S & { envelope?: unknown };
  const { box: _box, pivot: _pivot, ...rest } = keep;
  return { ...(distortedBox ? rest : keep), lifted, ...(others ? { others } : {}) } as S;
}

const isParallelogramBox = (box: Quad): boolean =>
  Math.abs(box[0][0] + box[2][0] - box[1][0] - box[3][0]) < 1e-6 && Math.abs(box[0][1] + box[2][1] - box[1][1] - box[3][1]) < 1e-6;

// ---------- W/H do Properties ----------

export type SizeAxis = 'w' | 'h';

/** Arredondamento do original (meio para cima), o mesmo de fixedMatrix.ts. */
const roundHalfUp = (v: number): number => Math.floor(v + 0.5 + 1e-7);

/**
 * A conta 16.16 do W/H num elemento: fx/fy = fator em 1/65536 (null = eixo parado), left/top = a borda da caixa em twips; `keepTranslation` = o
 * ponto de registro fica (instância sozinha). Identidade → sem a chave `matrix`.
 */
export function scaleElementFixed(e: FrameElement, fx: number | null, fy: number | null, left: number, top: number, keepTranslation = false): FrameElement {
  const g = gridMatrix(e.matrix ?? IDENTITY);
  let [A, B, C, D] = [g.a, g.b, g.c, g.d].map((v) => roundHalfUp(v * FIXED_ONE)) as [number, number, number, number];
  let [TX, TY] = [roundHalfUp(g.tx * 20), roundHalfUp(g.ty * 20)];
  if (fx !== null) {
    A = roundHalfUp((fx * A) / FIXED_ONE);
    C = roundHalfUp((fx * C) / FIXED_ONE);
    if (!keepTranslation) TX = roundHalfUp((fx * TX) / FIXED_ONE) + left - roundHalfUp((fx * left) / FIXED_ONE);
  }
  if (fy !== null) {
    B = roundHalfUp((fy * B) / FIXED_ONE);
    D = roundHalfUp((fy * D) / FIXED_ONE);
    if (!keepTranslation) TY = roundHalfUp((fy * TY) / FIXED_ONE) + top - roundHalfUp((fy * top) / FIXED_ONE);
  }
  const next: Matrix = { a: A / FIXED_ONE, b: B / FIXED_ONE, c: C / FIXED_ONE, d: D / FIXED_ONE, tx: TX / 20, ty: TY / 20 };
  return isIdentity(next) ? withoutMatrix(e) : { ...e, matrix: next };
}

/**
 * W/H na conta do original, alvos em twips inteiros: `target.w`/`target.h` = largura/altura alvo da caixa da seleção
 * (selectionBox). Para cada eixo pedido e diferente do atual, f = arred(65536·alvo/atual) e, em cada elemento selecionado, com
 * A..D, TX, TY = gridMatrix(e.matrix ?? IDENTITY) em unidades: W → A' = arred(f·A/65536), C' = arred(f·C/65536),
 * TX' = arred(f·TX/65536) + L − arred(f·L/65536) (L = borda esquerda em twips); H → B', D', TY' com o topo T. A matriz nova
 * sai inteira na grade (os coeficientes que o eixo não muda são os de gridMatrix); identidade → sem a chave. Os dois eixos de
 * uma vez = um depois do outro (W não muda alturas nem o topo). `sel.box`/`sel.pivot` (seleção múltipla) vão por
 * scaleAbout([L/20, T/20], fx/65536, fy/65536). `measure` substitui selectionBox como a caixa medida (a união dos quadros de um Graphic). null = parte solta, nenhum elemento, alvo <= 0, medida atual 0, ou nada mudou.
 */
export function resizeSelectionToTwips(content: FrameContent, sel: FrameSelection, target: { w?: number; h?: number }, measure?: Box): FrameEdit | null {
  if (hasShapeParts(sel) || !sel.groups.some((i) => content.elements[i])) return null;
  const box = measure ?? selectionBox(content, sel);
  if (!box) return null;
  const left = roundHalfUp(box.minX * 20);
  const top = roundHalfUp(box.minY * 20);
  const factor = (want: number | undefined, current: number): number | null => {
    if (want === undefined) return null;
    if (!(want > 0) || current <= 0 || want === current) return null;
    return roundHalfUp((FIXED_ONE * want) / current);
  };
  const fx = factor(target.w, roundHalfUp(box.maxX * 20) - left);
  const fy = factor(target.h, roundHalfUp(box.maxY * 20) - top);
  if (fx === null && fy === null) return null;
  const picked = new Set(sel.groups);
  // Numa instância sozinha o ponto de registro (a translação) fica parado.
  const only = sel.groups.length === 1 ? content.elements[sel.groups[0]!] : undefined;
  const registrationStays = !!only && isSymbolLike(only);
  const elements = content.elements.map((e, i) => (picked.has(i) ? scaleElementFixed(e, fx, fy, left, top, registrationStays) : e));
  if (elements.every((e, i) => e === content.elements[i])) return null;
  // A seleção múltipla leva a caixa e o ponto pela mesma escala, com o canto de cima à esquerda parado.
  const about = scaleAbout([left / 20, top / 20], (fx ?? FIXED_ONE) / FIXED_ONE, (fy ?? FIXED_ONE) / FIXED_ONE);
  const pivot = sel.pivot && quantize(applyMatrix(about, sel.pivot));
  const selBox = sel.box && (sel.box.map((c) => applyMatrix(about, c)) as unknown as Quad);
  // A escala do W/H entra na afim acumulada que o painel Transform mostra.
  const applied = isMultiTransform(sel) ? appliedOf(about, sel.applied) : {};
  return { content: { shape: content.shape, elements }, selection: { lifted: sel.lifted, groups: sel.groups, ...(pivot ? { pivot } : {}), ...(selBox ? { box: selBox } : {}), ...applied } };
}

/**
 * Properties W/H: V = Math.round(value·20). Sem cadeado, só o eixo; com cadeado, o outro eixo vai a
 * Math.floor(outra·V/atual + 1e-9) (twips, truncado: sr30-lock). null = nada a fazer: parte solta ou nenhum elemento,
 * value <= 0, a medida atual é 0, ou value igual à atual no twip. A conta é a de resizeSelectionToTwips.
 */
export function resizeSelectionTo(content: FrameContent, sel: FrameSelection, axis: SizeAxis, value: number, keepRatio: boolean, measure?: Box): FrameEdit | null {
  // Só parte solta (nenhum elemento): o W/H da forma solta; mista: não conferida.
  if (hasShapeParts(sel) && sel.groups.length === 0) return resizeLooseSelection(content, sel, axis, value, keepRatio);
  if (hasShapeParts(sel) || !sel.groups.some((i) => content.elements[i]) || !(value > 0)) return null;
  const box = measure ?? selectionBox(content, sel);
  if (!box) return null;
  const [w, h] = [roundHalfUp(box.maxX * 20) - roundHalfUp(box.minX * 20), roundHalfUp(box.maxY * 20) - roundHalfUp(box.minY * 20)];
  const current = axis === 'w' ? w : h;
  const v = Math.round(value * 20);
  if (current <= 0 || v === current) return null;
  if (!keepRatio) return resizeSelectionToTwips(content, sel, axis === 'w' ? { w: v } : { h: v }, measure);
  const other = Math.floor(((axis === 'w' ? h : w) * v) / current + 1e-9);
  return resizeSelectionToTwips(content, sel, axis === 'w' ? { w: v, h: other } : { h: v, w: other }, measure);
}

/**
 * Properties W/H de uma seleção só de forma solta: a caixa é a da parte selecionada SEM traço (shapeBounds), L, T,
 * W, H em twips meio para cima; V = Math.round(value·20); com o cadeado a outra medida vai a floor(outra·V/atual + 1e-9). A
 * escala é em volta do canto de cima à esquerda (esquerda e topo parados) pela mesma conta da Free Transform (transformSelection: pontos e controles
 * na grade de twips, traço não escala) e a seleção continua levantada. null = value <= 0, medida atual 0, ou alvo igual ao atual nos dois eixos.
 */
export function resizeLooseSelection(content: FrameContent, sel: FrameSelection, axis: SizeAxis, value: number, keepRatio: boolean): FrameEdit | null {
  if (!hasShapeParts(sel) || sel.groups.length > 0 || !(value > 0)) return null;
  const box = shapeBounds(floatingAtOffset(sel.lifted));
  if (!box) return null;
  const [left, top] = [roundHalfUp(box.minX * 20), roundHalfUp(box.minY * 20)];
  const [w, h] = [roundHalfUp(box.maxX * 20) - left, roundHalfUp(box.maxY * 20) - top];
  const current = axis === 'w' ? w : h;
  const v = Math.round(value * 20);
  if (current <= 0 || v === current) return null;
  const other = keepRatio ? Math.floor(((axis === 'w' ? h : w) * v) / current + 1e-9) : axis === 'w' ? h : w;
  const [tw, th] = axis === 'w' ? [v, other] : [other, v];
  const fx = w > 0 ? tw / w : 1;
  const fy = h > 0 ? th / h : 1;
  if (fx === 1 && fy === 1) return null;
  return { content, selection: { ...sel, lifted: transformSelection(sel.lifted, scaleAbout([left / 20, top / 20], fx, fy)) } };
}

// ---------- Remove Transform ----------

/** O rótulo do item Modify > Transform > Remove Transform: o App, o replay, o menu e o portão da reprodução roteiam por ele. */
export const REMOVE_TRANSFORM_LABEL = 'Remove Transform';

/**
 * Remove Transform habilitado: pelo menos um grupo ou Drawing Object na seleção, transformado ou não, com ou sem forma solta
 * junto. Sem seleção, sem elemento ou só forma solta: desabilitado.
 */
export const removeTransformEnabled = (sel: FrameSelection | null): boolean => !!sel && sel.groups.length > 0;

/** `+ 0` troca −0 por 0 (a translação nunca sai −0). */
const noNegativeZero = (v: number): number => v + 0;

/**
 * O elemento com a parte linear da matriz desfeita (a, b, c, d = identidade), com o ponto do conteúdo que está no centro P
 * da caixa dele (groupBounds, alinhada aos eixos, sem traço) parado no palco: t = quantize(P − M⁻¹(P)). Como no original,
 * o conteúdo guardado não muda (shape e elements são os mesmos objetos; o grupo de dentro mantém a matriz dele). Matriz sem
 * inversa: M⁻¹(P) é o centro da caixa local.
 */
export function removeElementTransform(e: FrameElement): FrameElement {
  const m = e.matrix;
  const box = m && groupBounds(e);
  if (!m || !box) return e;
  const p: Point = [(box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2];
  const inv = invert(m);
  const local = localBounds(e);
  const q: Point = inv ? applyMatrix(inv, p) : local ? [(local.minX + local.maxX) / 2, (local.minY + local.maxY) / 2] : p;
  const [tx, ty] = quantize([p[0] - q[0], p[1] - q[1]]).map(noNegativeZero) as [number, number];
  if (tx === 0 && ty === 0) return withoutMatrix(e);
  if (m.a === 1 && m.b === 0 && m.c === 0 && m.d === 1 && m.tx === tx && m.ty === ty) return e;
  return { ...e, matrix: { a: 1, b: 0, c: 0, d: 1, tx, ty } };
}

/** A inversa da parte linear; null se é a identidade (a sobra de ponto flutuante de um Remove Transform também) ou não tem inversa. */
function undoableLinear(m: Matrix): Matrix | null {
  const near = Math.abs(m.a - 1) < 1e-9 && Math.abs(m.b) < 1e-9 && Math.abs(m.c) < 1e-9 && Math.abs(m.d - 1) < 1e-9;
  return near ? null : invert({ ...m, tx: 0, ty: 0 });
}

/**
 * A parte solta levantada volta à forma do momento da seleção: o inverso da parte linear da transformação aplicada depois
 * (`lifted.transform.applied`), em volta do centro da caixa dela (sem traço) truncado para baixo ao twip. O mesmo objeto se não há nada
 * aplicado, se a aplicada é a identidade ou não tem inversa.
 */
export function removeLooseTransform(content: FrameContent, sel: FrameSelection): LiftedSelection {
  const applied = sel.lifted.transform?.applied;
  if (!applied) return sel.lifted;
  const inv = undoableLinear(applied);
  const box = inv && selectionBox(content, { lifted: sel.lifted, groups: [] });
  if (!inv || !box) return sel.lifted;
  const cut = (v: number): number => Math.floor(v * 20 + 1e-6) / 20;
  const [cx, cy] = [cut((box.minX + box.maxX) / 2), cut((box.minY + box.maxY) / 2)];
  return transformSelection(sel.lifted, compose(translation(cx, cy), compose(inv, translation(-cx, -cy))));
}

/** Alguma parte solta levantada tem transformação aplicada que removeLooseTransform desfaz. */
export function looseTransformed(sel: FrameSelection | null): boolean {
  const applied = sel && hasShapeParts(sel) ? sel.lifted.transform?.applied : undefined;
  return !!applied && !!undoableLinear(applied);
}

/**
 * Remove Transform numa camada: removeTransformOnFrame nos elementos e removeLooseTransform na forma solta. null = nem elemento nem forma
 * solta transformada. Nada a desfazer: o mesmo `content` e a mesma seleção (quem chama grava o passo vazio).
 */
export function removeSelectionTransform(content: FrameContent, sel: FrameSelection | null): FrameEdit | null {
  if (!sel || (!removeTransformEnabled(sel) && !looseTransformed(sel))) return null;
  const elements = removeTransformOnFrame(content, sel) ?? { content, selection: sel };
  if (!looseTransformed(sel)) return elements;
  const lifted = removeLooseTransform(content, sel);
  return { content: elements.content, selection: { ...elements.selection!, lifted } };
}

/**
 * Modify > Transform > Remove Transform (menu e Ctrl+Shift+Z) num nível. null = desabilitado (sem passo). Cada elemento
 * selecionado volta em volta da própria caixa; o resto (ordem, forma solta, parte levantada) não muda. O ponto de
 * transformação (só com um elemento sozinho) anda junto com o conteúdo. Nada mudou: o mesmo `content` (quem chama grava o
 * passo vazio mesmo assim, como o original).
 */
export function removeTransformOnFrame(content: FrameContent, sel: FrameSelection | null): FrameEdit | null {
  if (!sel || !removeTransformEnabled(sel)) return null;
  const picked = new Set(sel.groups);
  let changed = false;
  const elements = content.elements.map((e, i) => {
    if (!picked.has(i)) return e;
    const next = removeElementTransform(e);
    if (next !== e) changed = true;
    return next;
  });
  if (!changed) return { content, selection: sel };
  // Numa seleção múltipla a caixa volta alinhada e o ponto ao centro.
  if (isMultiTransform(sel)) return { content: { shape: content.shape, elements }, selection: { lifted: sel.lifted, groups: sel.groups } };
  // O ponto de um elemento sozinho é dele, nas coordenadas do conteúdo: fica e anda no palco com a matriz nova.
  return { content: { shape: content.shape, elements }, selection: sel };
}
