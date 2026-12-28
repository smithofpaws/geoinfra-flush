// Grupos (Modify > Group): geometria, seleção e comandos sobre o conteúdo de um quadro (desenho solto + grupos).
// Comportamento como o original. Código puro e imutável.

import { compose, IDENTITY, isIdentity, translation, type Matrix } from './affine';
import { hasPixelBuffer, type ChainLevel } from './bitmapSampling';
import { gridApply } from './fixedMatrix';
import { frameContentAt, type Doc, type FrameContent, type FrameElement, type GroupElement } from './document';
import { bitmapBox, bitmapBreakShape, bitmapTouchesRect, hitsBitmap } from './bitmap';
import { hitsVideo, videoBox, videoTouchesRect } from './embeddedVideo';
import { hitsText, textBox, textTouchesRect } from './text/element';
import { breakApartTexts } from './text/breakApart';
import type { FontEnvironment } from './text/fonts';
import { windingNumber } from './planar';
import type { TweenFrame } from './shapeTween';
import type { EnvelopeSession } from './envelope';
import { distanceToSegment, hullBox, intersect, quantize, type Box, type Point, type Segment } from './geometry';
import {
  commitSelection,
  cutSelect,
  deleteSelection,
  floatingAtOffset,
  hitsFloating,
  lift,
  noParts,
  selectAll,
  isMultiFrame,
  stagePartFrame,
  stageParts,
  type LiftedSelection,
  type PlacedSelection,
  type Quad,
  type SelectionParts,
} from './selection';
import { buildEdgeIndex, cleanupShape, emptyShape, fillAt, fillContour, mergeShapes, rectangleShape, shapeBounds, transformShape, translateShape, type EdgeIndex, type Rect, type Shape } from './shape';

/** Cor do retângulo de destaque de um grupo selecionado (cor de destaque das preferências do original). */
export const GROUP_HIGHLIGHT_COLOR = '#1cbbb4';

/**
 * Seleção dentro de um conteúdo: a parte levantada do desenho solto e os grupos e Drawing Objects (índices crescentes em
 * `elements`). `pivot`: ponto da Free Transform de uma seleção múltipla, no nível do conteúdo, no twip; um elemento
 * sozinho guarda o dele em `GroupElement.pivot`. Ausente = centro da caixa. Toda seleção nova nasce sem ele.
 */
export interface FrameSelection {
  lifted: LiftedSelection;
  groups: readonly number[];
  pivot?: Point;
  /**
   * A caixa da Free Transform de uma seleção múltipla depois de um gesto, no nível do conteúdo, cantos tl, tr, br, bl sem
   * arredondar. Ausente = a caixa alinhada de selectionBox (sem traço). Toda seleção nova nasce sem ela; nunca `box: undefined`.
   */
  box?: Quad;
  /** A afim acumulada de uma seleção múltipla (compõe a cada gesto, como a `box`); só a parte linear conta. Ausente = identidade. */
  applied?: Matrix;
  /** A sessão do Envelope de Drawing Object sozinho ou da seleção mista numa camada (base 'frame'). Ausente = nenhuma. */
  envelope?: EnvelopeSession<FrameEnvelopeBase>;
}
/** O que o Envelope de uma seleção do quadro refaz a cada arraste: o conteúdo e a seleção de antes do 1º. */
export interface FrameEnvelopeBase {
  readonly kind: 'frame';
  readonly content: FrameContent;
  readonly sel: FrameSelection;
}
/** O mesmo em várias camadas: o documento e a seleção do palco de antes do 1º arraste. */
export interface StageEnvelopeBase {
  readonly kind: 'stage';
  readonly doc: Doc;
  readonly sel: PlacedSelection;
}
/** Resultado de um comando: o conteúdo novo e a seleção que fica (null = nada). */
export interface FrameEdit {
  content: FrameContent;
  selection: FrameSelection | null;
}

/** A seleção de um quadro (a do palco, sem camada e quadro). */
export const frameSelectionOf = (s: PlacedSelection): FrameSelection => ({ lifted: s.lifted, groups: s.groups ?? [], ...(s.pivot ? { pivot: s.pivot } : {}), ...(s.box ? { box: s.box } : {}), ...(s.applied ? { applied: s.applied } : {}), ...(s.envelope && s.envelope.base.kind === 'frame' ? { envelope: s.envelope as EnvelopeSession<FrameEnvelopeBase> } : {}) });

/** A seleção do palco a partir da do core; `groups` só existe quando há grupos selecionados. */
export const placeFrameSelection = (at: { layer: number; frame: number; keyFrame?: number }, f: FrameSelection): PlacedSelection => ({
  layer: at.layer,
  frame: at.frame,
  ...(at.keyFrame !== undefined && at.keyFrame !== at.frame ? { keyFrame: at.keyFrame } : {}),
  lifted: f.lifted,
  ...(f.groups.length ? { groups: f.groups } : {}),
  ...(f.pivot ? { pivot: f.pivot } : {}),
  ...(f.box ? { box: f.box } : {}),
  ...(f.applied ? { applied: f.applied } : {}),
  ...(f.envelope ? { envelope: f.envelope } : {}),
});

// ---- Geometria do grupo ----

interface Paint {
  /** Caixa das arestas (sem traço), recursiva. */
  box: Box | null;
  /** Maior meia espessura de traço dentro do grupo (para o pré-filtro dos cliques). */
  pad: number;
}
const paintCache = new WeakMap<GroupElement, Paint>();
const indexCache = new WeakMap<Shape, EdgeIndex>();
const placedCache = new WeakMap<GroupElement, GroupElement>();
const matrixCache = new WeakMap<GroupElement, boolean>();
const frameCache = new WeakMap<Shape, PlacedFrame>();
/** Elementos que estão dentro de uma instância de símbolo (a própria instância e os de dentro dela). */
const inInstanceSet = new WeakSet<object>();

/** De onde veio uma forma posta por placedElement: a matriz composta que a levou para fora e se está dentro de uma instância (qualquer nível). */
export interface PlacedFrame {
  readonly matrix: Matrix;
  readonly inInstance: boolean;
}
/** undefined = forma que não passou por bake (desenho solto, grupo sem matriz). Preenchido por placedElement. */
export const placedFrame = (shape: Shape): PlacedFrame | undefined => frameCache.get(shape);

/** Os níveis que levaram uma forma ou um bitmap para fora, de fora para dentro. Preenchido por placedElement. */
const levelsCache = new WeakMap<object, readonly ChainLevel[]>();
/**
 * Os níveis que puseram uma forma ou um bitmap pelo placedElement, de fora para dentro, com a matriz como está no documento (antes de compor): quem amostra os pixels de
 * um bitmap precisa da posição de cada nível à parte (a de cada instância vai para a grade de 1/4 de pixel do dispositivo), e o placedElement só guarda a composta.
 * O nível é de grade (`snap`) quando o elemento é instância ou bitmap; grupo e Drawing Object só deslocam o que têm dentro. A instância com buffer de pixels (filtro ligado ou
 * Cache as bitmap) traz também o canto da caixa do conteúdo dela (`buffer`), de onde o buffer anda num documento de telas, e é sempre de grade, mesmo sem matriz.
 * Forma posta: os dos elementos donos dela, o do mais de dentro por último. Bitmap posto: os dos de fora e o dele por último.
 * undefined = não passou por placedElement dentro de nada (forma solta; bitmap solto, cujo único nível é a matriz dele).
 */
export const placedLevels = (of: Shape | FrameElement): readonly ChainLevel[] | undefined => levelsCache.get(of);
function levelOf(e: FrameElement): ChainLevel {
  const matrix = e.matrix ?? IDENTITY;
  if (hasPixelBuffer(e)) return { matrix, snap: true, buffer: bufferCorner(e) };
  return { matrix, snap: !!e.matrix && !!(e.instance || e.bitmap || e.video) };
}
const cornerCache = new WeakMap<object, readonly [number, number]>();
/** O canto de cima à esquerda da caixa do conteúdo da instância, nas coordenadas do símbolo (sem a matriz dela, sem traço nem margem de filtro); [0, 0] se não há caixa. */
function bufferCorner(e: FrameElement): readonly [number, number] {
  let corner = cornerCache.get(e);
  if (!corner) {
    const box = groupBounds(withoutMatrix(e));
    cornerCache.set(e, (corner = box ? [box.minX, box.minY] : [0, 0]));
  }
  return corner;
}
const localBoundsCache = new WeakMap<GroupElement, Box | null>();
/** A caixa dos cantos de uma instância posta: ela vale no lugar da caixa justa das curvas, também dentro de grupos e símbolos. */
const cornerBoxCache = new WeakMap<GroupElement, Box | null>();

const unionBox = (a: Box | null, b: Box | null): Box | null =>
  a && b ? { minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) } : (a ?? b);

function paintOf(g: GroupElement): Paint {
  const cached = paintCache.get(g);
  if (cached) return cached;
  // Um bitmap é só a caixa do quadrilátero (sem traço); a matriz dele fica no elemento posto.
  if (g.bitmap) {
    const bitmapPaint = { box: bitmapBox(g), pad: 0 };
    paintCache.set(g, bitmapPaint);
    return bitmapPaint;
  }
  // O vídeo também: a caixa do quadrilátero, sem traço.
  if (g.video) {
    const videoPaint = { box: videoBox(g), pad: 0 };
    paintCache.set(g, videoPaint);
    return videoPaint;
  }
  // O campo de texto também é só a caixa do quadrilátero (a caixa do campo, com a margem de 2 px).
  if (g.text) {
    const textPaint = { box: textBox(g), pad: 0 };
    paintCache.set(g, textPaint);
    return textPaint;
  }
  // O grupo `masking` só tem de caixa o que a máscara deixa ver (a interseção da silhueta com as mascaradas); o traço da Mask não é desenhado.
  if (g.masking && g.elements.length > 0) {
    const maskedPaint = maskedPaintOf(g);
    paintCache.set(g, maskedPaint);
    return maskedPaint;
  }
  let box = shapeBounds(g.shape);
  let pad = 0;
  for (const e of g.shape.edges) if (e.stroke) pad = Math.max(pad, e.stroke.thickness / 2);
  for (const child of g.elements) {
    const c = paintOf(child);
    box = unionBox(box, c.box);
    pad = Math.max(pad, c.pad);
  }
  // Uma instância com matriz tem a caixa dos quatro cantos da caixa do símbolo levados pela matriz.
  if (cornerBoxCache.has(g)) box = cornerBoxCache.get(g)!;
  const paint = { box, pad };
  paintCache.set(g, paint);
  return paint;
}

/** O que corta: as partes desenhadas do elemento de baixo da máscara no quadro, já na posição do palco; só os preenchimentos contam. */
export interface MaskClip {
  /** Vazio = nada aparece (máscara só de traço, instância de símbolo vazio). */
  readonly parts: readonly (Shape | TweenFrame)[];
}

/** Qualquer preenchimento: a silhueta não é desenhada. */
const VIDEO_CLIP_FILL = { color: '#000000' }; // doc-color

/** A forma do elemento e a dos aninhados, com a matriz aplicada (o elemento de baixo da máscara corta com tudo o que tem de preenchimento). */
function elementParts(e: FrameElement): Shape[] {
  if (isEmptyInstance(e)) return [];
  // O vídeo como máscara vale o retângulo dele (uma forma só para cortar; a matriz já vem composta).
  if (e.video) {
    const box = rectangleShape({ left: 0, top: 0, right: e.video.width, bottom: e.video.height }, VIDEO_CLIP_FILL, null);
    return [e.matrix ? transformShape(box, e.matrix, 'products') : box];
  }
  const placed = placedElement(e);
  return [placed.shape, ...placed.elements.flatMap(elementParts)];
}

/**
 * O que corta num conteúdo (o fim do maskClipAt): a forma solta se tem arestas, senão as partes do elemento de baixo da pilha (grupo, Drawing Object ou instância, com os de dentro);
 * o campo de texto de baixo e o conteúdo vazio não cortam nada (null = sem corte). maskClipAt e o desenho da máscara de dentro de uma instância (maskPaint.ts) usam o mesmo.
 */
export function contentClip(content: FrameContent): MaskClip | null {
  if (content.shape.edges.length > 0) return { parts: [content.shape] };
  const bottom = content.elements[0];
  // O campo de texto de baixo não corta nada; a mascarada aparece inteira.
  if (bottom?.text) return null;
  return bottom ? { parts: elementParts(bottom) } : null;
}

export const isTweenPart = (part: Shape | TweenFrame): part is TweenFrame => 'kind' in part;

/** O ponto está dentro da silhueta (null = sem corte = sempre). Forma: o ponto tem preenchimento; quadro interpolado: par-ímpar dos laços de cada cor. */
export function maskCovers(clip: MaskClip | null, p: Point): boolean {
  if (!clip) return true;
  return clip.parts.some((part) => {
    if (!isTweenPart(part)) return fillAt(part, p) !== null;
    return part.fills.some((f) => Math.abs(f.loops.reduce((sum, loop) => sum + windingNumber(loop as readonly Segment[], p), 0)) % 2 === 1);
  });
}

const maskingClipCache = new WeakMap<GroupElement, MaskClip | null>();

/**
 * A silhueta da Mask de um grupo `masking` já posto (o contentClip do último dos `elements`); null se `g` não é `masking`, não tem elementos ou a Mask não corta
 * (sem preenchimento embaixo, ou texto embaixo). Guardada num WeakMap (o grupo é imutável). Assume `g` posto (placedElement): os de dentro sem matriz.
 */
export function maskingClip(g: GroupElement): MaskClip | null {
  if (!g.masking) return null;
  if (maskingClipCache.has(g)) return maskingClipCache.get(g)!;
  const last = g.elements.at(-1);
  const clip = last ? contentClip(last) : null;
  maskingClipCache.set(g, clip);
  return clip;
}

const intersectBox = (a: Box, b: Box): Box | null => {
  const box = { minX: Math.max(a.minX, b.minX), minY: Math.max(a.minY, b.minY), maxX: Math.min(a.maxX, b.maxX), maxY: Math.min(a.maxY, b.maxY) };
  return box.minX <= box.maxX && box.minY <= box.maxY ? box : null;
};

/** A caixa e o traço do grupo `masking` posto: o das mascaradas (e do solto) cortado pela caixa da silhueta da Mask; sem silhueta, as mascaradas inteiras. */
function maskedPaintOf(g: GroupElement): Paint {
  let inner = shapeBounds(g.shape);
  let pad = 0;
  for (const e of g.shape.edges) if (e.stroke) pad = Math.max(pad, e.stroke.thickness / 2);
  for (const child of g.elements.slice(0, -1)) {
    const c = paintOf(child);
    inner = unionBox(inner, c.box);
    pad = Math.max(pad, c.pad);
  }
  const clip = maskingClip(g);
  if (!clip || !inner) return { box: inner, pad };
  let clipBox: Box | null = null;
  for (const part of clip.parts) if (!isTweenPart(part)) clipBox = unionBox(clipBox, shapeBounds(part));
  return { box: clipBox ? intersectBox(inner, clipBox) : null, pad };
}

const contentBoundsCache = new WeakMap<GroupElement, Box | null>();
/** De onde veio a caixa dos cantos de uma instância posta: o elemento com a matriz (para contentBounds refazer a conta com a caixa cheia). */
const cornerSource = new WeakMap<GroupElement, FrameElement>();

/**
 * A caixa de tudo o que o grupo tem, sem o corte da Mask de dentro (o grupo `masking` = a união de todos os de dentro, a Mask inclusive); sem traço. A prévia da Library cabe por ela
 * e o contorno do palco (que desenha a Mask e as mascaradas inteiras) a usa para descartar o que está fora da tela.
 */
export function contentBounds(g: GroupElement): Box | null {
  const placed = placedElement(g);
  if (contentBoundsCache.has(placed)) return contentBoundsCache.get(placed)!;
  let box: Box | null;
  if (placed.bitmap || placed.video || placed.text) box = paintOf(placed).box;
  else {
    box = shapeBounds(placed.shape);
    for (const child of placed.elements) box = unionBox(box, contentBounds(child));
    const source = cornerSource.get(placed);
    if (source) box = cornerBoxOf(source.matrix!, contentBounds(withoutMatrix(source)));
  }
  contentBoundsCache.set(placed, box);
  return box;
}

/** O elemento sem a chave `matrix` (nunca `matrix: undefined`: o toEqual dos arquivos lidos). */
export function withoutMatrix(e: GroupElement): GroupElement {
  const { matrix: _matrix, ...rest } = e;
  return rest;
}

/** Há matriz neste elemento ou em algum de dentro (WeakMap: o elemento é imutável). */
function hasMatrix(e: GroupElement): boolean {
  let has = matrixCache.get(e);
  if (has === undefined) {
    has = !!e.matrix || e.elements.some(hasMatrix);
    matrixCache.set(e, has);
  }
  return has;
}

/**
 * Incorpora a matriz de um nível: a forma passa por transformShape (twips, o traço não escala) e cada filho leva a matriz
 * composta (a do pai depois da dele); o resultado não tem a chave `matrix`. Sem matriz devolve o próprio `e`. Não funde nem
 * limpa (contrato de transformShape).
 */
export function bakeElement(e: FrameElement): FrameElement {
  const m = e.matrix;
  // O bitmap nunca é assado (a matriz fica; o conteúdo é a mídia); o vídeo e o campo de texto também não.
  if (!m || e.bitmap || e.video || e.text) return e;
  return {
    ...withoutMatrix(e),
    // O elemento é posto como o original põe (cada produto da matriz arredondado à parte, fixedMatrix.ts).
    shape: transformShape(e.shape, m, 'products'),
    elements: e.elements.map((c) => ({ ...c, matrix: c.matrix ? compose(m, c.matrix) : m })),
    ...(e.pivot ? { pivot: gridApply(m, e.pivot) } : {}),
    // O conteúdo de antes do Envelope também sai da matriz (o Delete Envelope o põe de volta já nas coordenadas de fora).
    ...(e.beforeEnvelope
      ? {
          beforeEnvelope: {
            shape: transformShape(e.beforeEnvelope.shape, m, 'products'),
            elements: e.beforeEnvelope.elements.map((c) => ({ ...c, matrix: c.matrix ? compose(m, c.matrix) : m })),
          },
        }
      : {}),
  };
}

/**
 * O elemento com a matriz aplicada, recursiva (composta nos aninhados, um arredondamento só): forma e grupos de dentro nas
 * coordenadas do nível de fora e nenhum `matrix` em nível nenhum. Devolve o próprio `e` quando não há matriz em lugar
 * nenhum dentro dele. Guardado num WeakMap (o elemento é imutável).
 */
export function placedElement(e: FrameElement): FrameElement {
  if (!hasMatrix(e)) return e;
  let placed = placedCache.get(e);
  if (!placed) {
    const own = levelsCache.get(e) ?? (e.matrix ? [levelOf(e)] : []);
    const baked = bakeElement(e);
    const inInstance = !!e.instance || inInstanceSet.has(e);
    if (inInstance) baked.elements.forEach((c) => inInstanceSet.add(c));
    if (e.matrix) {
      frameCache.set(baked.shape, { matrix: e.matrix, inInstance });
      levelsCache.set(baked.shape, own);
      // O bake cria filhos novos, um por filho de e (a matriz deles já é a composta): cada um leva os níveis de fora e a matriz que o filho tinha antes.
      baked.elements.forEach((c, i) => levelsCache.set(c, [...own, levelOf(e.elements[i]!)]));
    }
    placed = { ...baked, elements: baked.elements.map(placedElement) };
    levelsCache.set(placed, own);
    if (e.instance && e.matrix) {
      cornerBoxCache.set(placed, cornerBoxOf(e.matrix, groupBounds(withoutMatrix(e))));
      cornerSource.set(placed, e);
    }
    placedCache.set(e, placed);
  }
  return placed;
}

/** Os quatro cantos da caixa do conteúdo da instância (nas coordenadas dela) levados por `m`, como caixa alinhada aos eixos. */
function cornerBoxOf(m: Matrix, local: Box | null): Box | null {
  if (!local) return null;
  const corners: Point[] = (
    [
      [local.minX, local.minY],
      [local.maxX, local.minY],
      [local.maxX, local.maxY],
      [local.minX, local.maxY],
    ] as Point[]
  ).map((c) => gridApply(m, c));
  return {
    minX: Math.min(...corners.map((c) => c[0])),
    minY: Math.min(...corners.map((c) => c[1])),
    maxX: Math.max(...corners.map((c) => c[0])),
    maxY: Math.max(...corners.map((c) => c[1])),
  };
}

const loopBlank = new WeakSet<object>();
/** Marca o elemento mostrado de uma instância sem nada a mostrar (looping.ts): não é desenhado nem pego no clique. Devolve o próprio `e`. */
export function markLoopBlank(e: FrameElement): FrameElement {
  loopBlank.add(e);
  return e;
}
export const isLoopBlank = (e: FrameElement): boolean => loopBlank.has(e);

/** O elemento é uma instância de símbolo. */
export const isInstance = (e: FrameElement): boolean => e.instance !== undefined;

/** Instância de símbolo ou bitmap: só a matriz muda, sem meio traço, escala em volta do ponto, X/Y no registro. */
export const isSymbolLike = (e: FrameElement): boolean => e.instance !== undefined || e.bitmap !== undefined || e.video !== undefined;

/** Instância, bitmap ou texto: o conteúdo nunca é assado nem refeito; só a matriz muda (caixa sem meio traço, escala e inclinação em volta do ponto com o Alt invertido). */
export const isMatrixOnly = (e: FrameElement): boolean => e.instance !== undefined || e.bitmap !== undefined || e.video !== undefined || e.text !== undefined;

/**
 * Caixa da instância, sem traço: a alinhada aos eixos dos quatro cantos da caixa do símbolo levados pela matriz dela (gridApply);
 * sem matriz é a caixa do conteúdo. null se o símbolo está vazio ou `e` não é instância.: oval 200×150 girado
 * 30° → 248,2 × 229,9.
 */
export const instanceBounds = (e: FrameElement): Box | null => (isInstance(e) ? groupBounds(e) : null);

/** O ponto de registro da instância no nível de fora (a translação da matriz): o X/Y do Properties. */
export const instanceRegistration = (e: FrameElement): Point => [e.matrix?.tx ?? 0, e.matrix?.ty ?? 0];

/** Instância de um símbolo sem conteúdo (Ctrl+F8 sem desenhar): sem caixa; vale no registro. */
export const isEmptyInstance = (e: FrameElement): boolean => e.instance !== undefined && e.shape.edges.length === 0 && e.elements.length === 0;

/** O ponto de registro quando a seleção é uma instância sozinha (sem parte solta); null em qualquer outro caso. */
export function loneInstanceRegistration(content: FrameContent, sel: FrameSelection): Point | null {
  const lone = sel.groups.length === 1 && !hasShapeParts(sel) ? content.elements[sel.groups[0]!] : undefined;
  return lone && isInstance(lone) ? instanceRegistration(lone) : null;
}

/** `e` com `m` (no nível de fora) composta à esquerda: matrix = compose(m, e.matrix ?? IDENTITY), conteúdo intacto. Volta à identidade: sem a chave. */
export function transformElement(e: FrameElement, m: Matrix): FrameElement {
  const next = compose(m, e.matrix ?? IDENTITY);
  return isIdentity(next) ? withoutMatrix(e) : { ...e, matrix: next };
}

/** Caixa das arestas do grupo, recursiva, sem a espessura do traço; null se vazio. Guardada num WeakMap (o grupo é imutável). */
export const groupBounds = (g: GroupElement): Box | null => paintOf(placedElement(g)).box;

/** Caixa do conteúdo nas coordenadas do próprio elemento (sem a matriz dele; os filhos com as deles), sem traço. */
export function localBounds(e: FrameElement): Box | null {
  if (!localBoundsCache.has(e)) localBoundsCache.set(e, groupBounds(e.matrix ? withoutMatrix(e) : e));
  return localBoundsCache.get(e)!;
}

/** Maior meia espessura de traço dentro do elemento, recursiva (o traço não escala: a matriz não muda isso). */
export const strokePad = (e: FrameElement): number => paintOf(placedElement(e)).pad;

/**
 * O grupo deslocado. Com matriz, a translação é composta nela e o conteúdo fica intacto (o original só muda a translação);
 * sem matriz o conteúdo é deslocado, recursivamente (um filho com matriz compõe a translação).
 */
export function translateGroup(g: GroupElement, dx: number, dy: number): GroupElement {
  // O conteúdo de uma instância é o do símbolo; ela só anda pela matriz (com ou sem matriz de antes).
  if (g.matrix || g.instance || g.bitmap || g.video || g.text) return transformElement(g, translation(dx, dy));
  // O ponto de transformação do elemento anda junto com o conteúdo (com matriz ele fica, nas coordenadas do conteúdo).
  return { ...g, shape: translateShape(g.shape, dx, dy), elements: g.elements.map((c) => translateGroup(c, dx, dy)), ...(g.pivot ? { pivot: [g.pivot[0] + dx, g.pivot[1] + dy] as Point } : {}),
    // O conteúdo guardado do Envelope anda junto (como o ponto).
    ...(g.beforeEnvelope ? { beforeEnvelope: { shape: translateShape(g.beforeEnvelope.shape, dx, dy), elements: g.beforeEnvelope.elements.map((c) => translateGroup(c, dx, dy)) } } : {}) };
}

const insideBox = (b: Box, p: Point, pad: number) => p[0] >= b.minX - pad && p[0] <= b.maxX + pad && p[1] >= b.minY - pad && p[1] <= b.maxY + pad;

/** p está num ponto pintado do grupo: traço a até `tolerance` (+ meia espessura) ou preenchimento; recursivo; pré-filtro pela caixa. Sem shapeFaces (rápido). */
export function hitsGroup(element: GroupElement, p: Point, tolerance: number): boolean {
  // O quadro mostrado da instância está vazio: nada a pegar.
  if (isLoopBlank(element)) return false;
  if (element.bitmap) return hitsBitmap(element, p, tolerance);
  if (element.video) return hitsVideo(element, p, tolerance);
  if (element.text) return hitsText(element, p, tolerance);
  // Instância de símbolo vazio não tem caixa; ela é clicável no registro.
  if (isEmptyInstance(element)) {
    const [rx, ry] = instanceRegistration(element);
    return Math.hypot(p[0] - rx, p[1] - ry) <= tolerance;
  }
  const g = placedElement(element);
  const { box, pad } = paintOf(g);
  if (!box || !insideBox(box, p, pad + tolerance)) return false;
  // No grupo `masking` só o que a máscara cobre (a borda da silhueta não estica com a tolerância); a Mask não é desenhada, então não é pega.
  if (g.masking && g.elements.length > 0) {
    if (!maskCovers(maskingClip(g), p)) return false;
    return hitsInnerShape(g, p, tolerance) || g.elements.slice(0, -1).some((c) => hitsGroup(c, p, tolerance));
  }
  if (hitsInnerShape(g, p, tolerance)) return true;
  return g.elements.some((c) => hitsGroup(c, p, tolerance));
}

/** A forma própria do grupo posto tem p: traço a até `tolerance` (+ meia espessura) ou preenchimento. */
function hitsInnerShape(g: GroupElement, p: Point, tolerance: number): boolean {
  for (const e of g.shape.edges) {
    if (e.stroke && distanceToSegment(e.seg, p) <= tolerance + e.stroke.thickness / 2) return true;
  }
  if (g.shape.edges.length) {
    let index = indexCache.get(g.shape);
    if (!index) indexCache.set(g.shape, (index = buildEdgeIndex(g.shape)));
    if (fillAt(g.shape, p, index)) return true;
  }
  return false;
}

/** O elemento está travado (Modify > Arrange > Lock). */
export const isLocked = (e: FrameElement): boolean => e.locked === true;

/** Índice do grupo de cima que tem p pintado, ou null. Vê também os travados: a Selection usa pickableGroupAt. */
export function groupAt(elements: readonly FrameElement[], p: Point, tolerance: number): number | null {
  for (let i = elements.length - 1; i >= 0; i--) if (hitsGroup(elements[i]!, p, tolerance)) return i;
  return null;
}

/**
 * O índice do elemento de cima sob p que a Selection pega: o groupAt sem os travados (o clique passa para o que está
 * embaixo, outro elemento ou o desenho solto). null = nenhum.
 */
export function pickableGroupAt(elements: readonly FrameElement[], p: Point, tolerance: number): number | null {
  for (let i = elements.length - 1; i >= 0; i--) if (!isLocked(elements[i]!) && hitsGroup(elements[i]!, p, tolerance)) return i;
  return null;
}

const overlapBoxRect = (b: Box, r: Rect) => !(b.maxX < r.left || r.right < b.minX || b.maxY < r.top || r.bottom < b.minY);
const inRect = (p: Point, r: Rect) => p[0] >= r.left && p[0] <= r.right && p[1] >= r.top && p[1] <= r.bottom;

/** O retângulo (já ampliado por marqueeRect) toca o desenho do grupo: alguma aresta entra ou cruza o retângulo, ou o retângulo está dentro de um preenchimento. Recursivo. */
export function groupTouchesRect(element: GroupElement, rect: Rect): boolean {
  if (element.bitmap) return bitmapTouchesRect(element, { minX: rect.left, minY: rect.top, maxX: rect.right, maxY: rect.bottom });
  if (element.video) return videoTouchesRect(element, { minX: rect.left, minY: rect.top, maxX: rect.right, maxY: rect.bottom });
  if (element.text) return textTouchesRect(element, { minX: rect.left, minY: rect.top, maxX: rect.right, maxY: rect.bottom });
  // Instância vazia: o registro dentro do retângulo.
  if (isEmptyInstance(element)) return inRect(instanceRegistration(element), rect);
  const g = placedElement(element);
  const box = paintOf(g).box;
  if (!box || !overlapBoxRect(box, rect)) return false;
  // No grupo `masking` o retângulo precisa cruzar a caixa cortada (acima) e tocar uma
  // mascarada; a forma da Mask não conta (o canto da caixa fora do disco pega a instância, a parte escondida fora da caixa não).
  if (g.masking && g.elements.length > 0) return touchesOwnShape(g, rect) || g.elements.slice(0, -1).some((c) => groupTouchesRect(c, rect));
  return touchesOwnShape(g, rect) || g.elements.some((c) => groupTouchesRect(c, rect));
}

/** O retângulo toca a forma própria do grupo posto: uma aresta entra ou cruza, ou ele está dentro de um preenchimento. */
function touchesOwnShape(g: GroupElement, rect: Rect): boolean {
  const sides = rectangleShape(rect, null, null).edges.map((e) => e.seg);
  for (const e of g.shape.edges) {
    if (!overlapBoxRect(hullBox(e.seg), rect)) continue;
    if (inRect(e.seg.a, rect) || inRect(e.seg.b, rect)) return true;
    if (sides.some((s: Segment) => intersect(e.seg, s).length > 0)) return true;
  }
  return g.shape.edges.length > 0 && fillAt(g.shape, [(rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2]) !== null;
}

/** Índices (crescentes) dos grupos que o retângulo de seleção do mouse pega (o travado não). */
export const groupsTouchedBy = (elements: readonly FrameElement[], rect: Rect): number[] =>
  elements.flatMap((g, i) => (!isLocked(g) && groupTouchesRect(g, rect) ? [i] : []));

/** Índices (crescentes) dos grupos inteiros dentro do retângulo ampliado: a regra do setSelectionRect do original, só para a montagem dos roteiros. */
export function groupsInsideRect(elements: readonly FrameElement[], rect: Rect): number[] {
  return elements.flatMap((g, i) => {
    const b = groupBounds(g);
    return b && b.minX >= rect.left && b.maxX <= rect.right && b.minY >= rect.top && b.maxY <= rect.bottom ? [i] : [];
  });
}

// ---- Seleção ----

export const hasShapeParts = (sel: FrameSelection): boolean => sel.lifted.floating.edges.length > 0;

/** Só grupos selecionados: lifted = lift(shape, noParts()). */
export const groupsOnly = (shape: Shape, groups: readonly number[]): FrameSelection => ({ lifted: lift(shape, noParts()), groups });

/** Shift+clique num grupo: soma se não está, tira se está. Devolve null se não sobrar nada (nem grupo, nem parte solta). */
export function toggleGroup(sel: FrameSelection, index: number): FrameSelection | null {
  const groups = sel.groups.includes(index) ? sel.groups.filter((i) => i !== index) : [...sel.groups, index].sort((a, b) => a - b);
  // Seleção nova nasce sem o ponto de transformação (Free Transform de um elemento sozinho).
  const next: FrameSelection = { lifted: sel.lifted, groups };
  return groups.length === 0 && !hasShapeParts(next) ? null : next;
}

/** p está sobre algo selecionado (parte levantada ou grupo selecionado): apertar ali arrasta a seleção toda. */
export function selectionHit(content: FrameContent, sel: FrameSelection, p: Point, tolerance: number): boolean {
  if (hasShapeParts(sel) && hitsFloating(sel.lifted, p, tolerance)) return true;
  return sel.groups.some((i) => {
    const g = content.elements[i];
    return !!g && hitsGroup(g, p, tolerance);
  });
}

/** Edit > Select All: todo o desenho solto e todos os grupos destravados; null se não há aresta nem elemento destravado. */
export function selectAllContent(content: FrameContent): FrameSelection | null {
  const groups = content.elements.flatMap((e, i) => (isLocked(e) ? [] : [i]));
  if (content.shape.edges.length === 0 && groups.length === 0) return null;
  const lifted = content.shape.edges.length ? selectAll(content.shape) : lift(content.shape, noParts());
  return { lifted, groups };
}

// ---- Comandos ----

/** Translada os grupos `groups` em (dx, dy); os outros elementos e a ordem não mudam. */
export function moveGroups(elements: readonly FrameElement[], groups: readonly number[], dx: number, dy: number): FrameElement[] {
  const picked = new Set(groups);
  return elements.map((g, i) => (picked.has(i) ? translateGroup(g, dx, dy) : g));
}

/** Setas e arraste: a parte solta anda (moveSelection) só se existe; os grupos selecionados são transladados no conteúdo. */
export function moveFrameSelection(content: FrameContent, sel: FrameSelection, dx: number, dy: number): FrameEdit {
  let lifted = sel.lifted;
  if (hasShapeParts(sel)) {
    const [nx, ny] = quantize([lifted.dx + dx, lifted.dy + dy]);
    lifted = { ...lifted, dx: nx, dy: ny };
  }
  const [gx, gy] = quantize([dx, dy]);
  const elements = sel.groups.length ? moveGroups(content.elements, sel.groups, gx, gy) : content.elements;
  const pivot: Point | undefined = sel.pivot && [sel.pivot[0] + gx, sel.pivot[1] + gy];
  // A caixa da seleção múltipla anda junto, no mesmo deslocamento do twip dos grupos.
  const box: Quad | undefined = sel.box && (sel.box.map((c) => [c[0] + gx, c[1] + gy]) as unknown as Quad);
  return { content: { shape: content.shape, elements }, selection: { lifted, groups: sel.groups, ...(pivot ? { pivot } : {}), ...(box ? { box } : {}), ...(sel.applied ? { applied: sel.applied } : {}) } };
}

/**
 * Modify > Group (Ctrl+G). null = nada selecionado, sem passo: o grupo vazio do Ctrl+G sem seleção não nasce aqui, quem o
 * cria é o App (enterNewGroupScope).
 */
export function groupSelection(content: FrameContent, sel: FrameSelection | null): FrameEdit | null {
  if (!sel) return null;
  const parts = hasShapeParts(sel);
  const picked = sel.groups.map((i) => content.elements[i]).filter((g): g is GroupElement => !!g);
  if (!parts && picked.length === 0) return null;
  // A parte levantada vai para o grupo no lugar em que está (já movida); o resto fica com a aresta do corte sem traço.
  const inside = parts ? cleanupShape(floatingAtOffset(sel.lifted)) : emptyShape();
  const rest = parts ? sel.lifted.rest : content.shape;
  const group: GroupElement = { kind: 'group', shape: inside, elements: picked };
  const keep = content.elements.filter((_, i) => !sel.groups.includes(i));
  const elements = [...keep, group];
  return { content: { shape: rest, elements }, selection: groupsOnly(rest, [elements.length - 1]) };
}

/**
 * Seleciona em `merged` o que veio de `contents` (a forma que saiu dos grupos): corta pela borda das regiões
 * preenchidas dele e levanta o de dentro, mais os traços de `merged` que estão sobre traços do conteúdo.
 */
function liftContent(merged: Shape, contents: Shape): LiftedSelection {
  const contour = fillContour(contents);
  const cut = contour.length ? cutSelect(merged, contour, quantize) : lift(merged, noParts());
  const onContentStroke = (seg: Segment) => {
    const mid: Point = [(seg.a[0] + seg.b[0]) / 2, (seg.a[1] + seg.b[1]) / 2];
    // O ponto médio da corda pode sair da curva: amostra a própria curva.
    const p: Point = seg.line ? mid : [0.25 * seg.a[0] + 0.5 * seg.c[0] + 0.25 * seg.b[0], 0.25 * seg.a[1] + 0.5 * seg.c[1] + 0.25 * seg.b[1]];
    return contents.edges.some((c) => c.stroke && distanceToSegment(c.seg, p) < 0.01);
  };
  const strokes = new Set(cut.parts.strokes);
  cut.original.edges.forEach((e, i) => {
    if (e.stroke && onContentStroke(e.seg)) strokes.add(i);
  });
  const parts: SelectionParts = { fills: cut.parts.fills, strokes };
  return lift(cut.original, parts);
}

/**
 * O conteúdo de uma instância com Mask e mascaradas traz um grupo `masking` (o desenho corta pela silhueta; instanceContentOf). Ele nunca chega a um keyframe: o Break Apart o desfaz e põe
 * os grupos de dentro como grupos soltos, na ordem, cada um com a matriz do grupo `masking` composta na dele (o resultado das versões anteriores, um grupo por camada).
 */
function withoutMasking(list: readonly FrameElement[]): FrameElement[] {
  return list.flatMap((child) => (child.masking ? child.elements.map((c) => (child.matrix ? { ...c, matrix: c.matrix ? compose(child.matrix, c.matrix) : child.matrix } : c)) : [child]));
}

export interface BreakApartOptions {
  /**
   * A forma solta selecionada continua selecionada junto com o que saiu (o Refazer do Break Apart e o Ungroup com várias camadas). Só muda a seleção:
   * o conteúdo é o mesmo sem a opção. Sem elemento a separar e com forma solta: a forma é solta (commitSelection) e levantada de novo, em vez de null.
   * No caminho do texto a opção só passa adiante para os grupos.
   */
  readonly keepLoose?: boolean;
}

/** Modify > Ungroup (Ctrl+Shift+G) e Break Apart (Ctrl+B) nos grupos selecionados. null = nenhum grupo selecionado. */
export function breakApartSelection(content: FrameContent, sel: FrameSelection | null, env?: FontEnvironment, opts?: BreakApartOptions): FrameEdit | null {
  const keepLoose = opts?.keepLoose === true;
  if (sel && sel.groups.length === 0 && keepLoose && hasShapeParts(sel)) {
    const shape = commitSelection(sel.lifted);
    return { content: { shape, elements: content.elements }, selection: { lifted: liftContent(shape, floatingAtOffset(sel.lifted)), groups: [] } };
  }
  if (!sel || sel.groups.length === 0) return null;
  // O campo de texto quebra pela regra própria (letras e depois forma); o que sobra da seleção segue pela regra dos grupos.
  if (sel.groups.some((i) => content.elements[i]?.text)) {
    if (!env) return null;
    const texts = breakApartTexts(content, sel, env);
    if (!texts) return null;
    const rest = texts.selection;
    if (!rest || rest.groups.every((i) => texts.content.elements[i]?.text)) return texts;
    // Grupos e campos no mesmo Break Apart: os grupos desagrupam depois dos campos, no mesmo passo, e as letras continuam selecionadas com o que saiu
    // (achadas por identidade: o Break Apart dos grupos passa adiante os campos como o mesmo objeto).
    const plain = { ...rest, groups: rest.groups.filter((i) => !texts.content.elements[i]?.text) };
    const edit = breakApartSelection(texts.content, plain, env, opts);
    if (!edit) return texts;
    if (!edit.selection) return edit;
    const letters = rest.groups.filter((i) => texts.content.elements[i]?.text).map((i) => edit.content.elements.indexOf(texts.content.elements[i]!)).filter((i) => i >= 0);
    return { content: edit.content, selection: { ...edit.selection, groups: [...edit.selection.groups, ...letters].sort((x, y) => x - y) } };
  }
  const hadParts = hasShapeParts(sel);
  const base = hadParts ? commitSelection(sel.lifted) : content.shape;
  const chosen = new Set(sel.groups);
  // O bitmap vira a forma preenchida com ele; o que a matriz achata não vira nada e fica como está.
  const bitmapPieces = new Map<number, Shape>();
  for (const i of chosen) {
    const piece = content.elements[i]?.bitmap ? bitmapBreakShape(content.elements[i]!) : null;
    if (piece) bitmapPieces.set(i, piece);
  }
  const withBitmap = bitmapPieces.size > 0;
  // Só bitmaps (que não viram forma) e vídeos: nada muda, sem passo.
  if (!withBitmap && sel.groups.every((i) => content.elements[i]?.bitmap || content.elements[i]?.video)) return null;
  let shape = base;
  // Com bitmap na seleção a parte solta selecionada continua selecionada: o original a deixa com o que saiu dos elementos (sem bitmap ela se perde).
  let contents = hadParts && (withBitmap || keepLoose) ? floatingAtOffset(sel.lifted) : emptyShape();
  const elements: FrameElement[] = [];
  const inner: number[] = [];
  content.elements.forEach((element, i) => {
    if (!chosen.has(i)) {
      elements.push(element);
      return;
    }
    // O vídeo fica como está (virar forma vazia o faria sumir).
    if (element.video) {
      elements.push(element);
      return;
    }
    if (element.bitmap) {
      const piece = bitmapPieces.get(i);
      if (!piece) {
        elements.push(element);
        return;
      }
      // Na ordem da pilha, como o grupo: o de cima funde por último e corta o de baixo.
      shape = mergeShapes(shape, piece);
      contents = mergeShapes(contents, piece);
      return;
    }
    // O conteúdo sai com a transformação do grupo aplicada; o de dentro leva a matriz composta.
    const g = bakeElement(element);
    // O de baixo funde primeiro, para o de cima ganhar.
    shape = mergeShapes(shape, g.shape);
    contents = mergeShapes(contents, g.shape);
    for (const child of withoutMasking(g.elements)) {
      // O travado sai travado e fora da seleção (escolha 3).
      if (!isLocked(child)) inner.push(elements.length);
      elements.push(child);
    }
  });
  const next: FrameContent = { shape, elements };
  if (hadParts && !withBitmap && !keepLoose) return { content: next, selection: null };
  const lifted = liftContent(shape, contents);
  return { content: next, selection: { lifted, groups: inner } };
}

/**
 * Ungroup de uma camada com a regra de várias camadas: separa só os grupos e Drawing Objects selecionados (os que não são isMatrixOnly) com
 * breakApartSelection(..., { keepLoose: true }); os selecionados isMatrixOnly (instância, texto, bitmap, vídeo) ficam no conteúdo e na seleção, com o
 * índice novo (achados por identidade: o Break Apart os passa adiante como o mesmo objeto). null = nenhum grupo nem Drawing Object selecionado.
 */
export function ungroupFrameSelection(content: FrameContent, sel: FrameSelection, env?: FontEnvironment): FrameEdit | null {
  const split = sel.groups.filter((i) => content.elements[i] && !isMatrixOnly(content.elements[i]!));
  if (split.length === 0) return null;
  const stay = sel.groups.filter((i) => content.elements[i] && isMatrixOnly(content.elements[i]!)).map((i) => content.elements[i]!);
  const edit = breakApartSelection(content, { ...sel, groups: split }, env, { keepLoose: true });
  if (!edit?.selection) return edit;
  const kept = stay.map((e) => edit.content.elements.indexOf(e)).filter((i) => i >= 0);
  return { content: edit.content, selection: { ...edit.selection, groups: [...edit.selection.groups, ...kept].sort((a, b) => a - b) } };
}

/** Ungroup habilitado: algum elemento selecionado e nenhuma instância entre eles. */
export function ungroupEnabled(content: FrameContent, sel: FrameSelection | null): boolean {
  if (!sel || sel.groups.length === 0) return false;
  // Como no original, o Ungroup fica desabilitado no bitmap e na instância (o Break Apart é que os separa; o do bitmap é o que dá a forma preenchida com ele).
  // Texto também desabilita o Ungroup (o Break Apart de texto é outro comando).
  return !sel.groups.some((i) => content.elements[i] && isMatrixOnly(content.elements[i]!));
}

/** Delete: apaga a parte solta selecionada e os grupos selecionados. */
export function deleteFrameSelection(content: FrameContent, sel: FrameSelection): FrameContent {
  const shape = hasShapeParts(sel) ? deleteSelection(sel.lifted) : content.shape;
  return { shape, elements: content.elements.filter((_, i) => !sel.groups.includes(i)) };
}

/** Caixa de tudo o que está selecionado (parte solta no deslocamento atual + grupos), sem traço; null se nada. */
export function selectionBox(content: FrameContent, sel: FrameSelection): Box | null {
  let box = hasShapeParts(sel) ? shapeBounds(floatingAtOffset(sel.lifted)) : null;
  for (const i of sel.groups) {
    const g = content.elements[i];
    if (g) box = unionBox(box, groupBounds(g));
  }
  return box;
}

/** Properties X/Y: desloca a seleção para a caixa começar em (x, y) (o que for undefined não muda), no twip. null = já está lá. */
export function moveSelectionTo(content: FrameContent, sel: FrameSelection, x: number | undefined, y: number | undefined): FrameEdit | null {
  // Uma instância sozinha: X/Y do Properties são o ponto de registro, não o canto da caixa.
  const registration = loneInstanceRegistration(content, sel);
  if (registration) {
    const [rx, ry] = registration;
    const [dx, dy] = quantize([x === undefined ? 0 : x - rx, y === undefined ? 0 : y - ry]);
    return dx === 0 && dy === 0 ? null : moveFrameSelection(content, sel, dx, dy);
  }
  const box = selectionBox(content, sel);
  if (!box) return null;
  const [dx, dy] = quantize([x === undefined ? 0 : x - box.minX, y === undefined ? 0 : y - box.minY]);
  if (dx === 0 && dy === 0) return null;
  return moveFrameSelection(content, sel, dx, dy);
}

// ---- Properties ----

/** Valor mostrado no Properties: duas casas ("100.00", "99.95"). */
export const formatPropertyValue = (v: number): string => (Math.round(v * 100) / 100 + 0).toFixed(2);

/** Texto do campo ao começar a editar: o número no twip, sem zeros à direita ("100", "99.95"). */
export const propertyEditText = (v: number): string => String(Math.round(v * 20) / 20 + 0);

/** O que foi digitado, ou null se não é número (o campo volta ao valor de antes). */
export function parsePropertyValue(text: string): number | null {
  const t = text.trim();
  return /^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(t) ? Number(t) : null;
}

/**
 * Centro da caixa de toda a seleção (stageSelectionBox, sem traço), truncado para baixo ao twip em cada eixo, como o original usa no Flip,
 * no Rotate 90° e no Scale and Rotate com várias camadas. O epsilon (1e-6 twip) impede que um centro já na grade desça um twip por erro de
 * ponto flutuante. null = nada selecionado.
 */
export function stageCommandCenter(doc: Doc, sel: PlacedSelection): Point | null {
  const box = stageSelectionBox(doc, sel);
  const cut = (v: number): number => Math.floor(v * 20 + 1e-6) / 20;
  return box && [cut((box.minX + box.maxX) / 2), cut((box.minY + box.maxY) / 2)];
}

/** A camada de maior índice (a mais de baixo) cuja parte tem forma solta: a que vira a atual nos comandos do palco. null = nenhuma (a atual não muda). */
export function bottomLooseLayer(sel: PlacedSelection): number | null {
  const layers = stageParts(sel).flatMap((p) => (hasShapeParts(p.selection) ? [p.layer] : []));
  return layers.length ? Math.max(...layers) : null;
}

/** A atual depois de um gesto ou painel com a seleção de vários quadros: a de baixo com forma solta; num quadro só a atual não muda (null). */
export const multiFrameCurrent = (sel: PlacedSelection): number | null => (isMultiFrame(sel) ? bottomLooseLayer(sel) : null);

/** Caixa de tudo o que está selecionado no palco (a união de selectionBox de cada camada), sem traço; null se nada. */
export function stageSelectionBox(doc: Doc, sel: PlacedSelection): Box | null {
  let box: Box | null = null;
  for (const part of stageParts(sel)) {
    const content = frameContentAt(doc, part.layer, stagePartFrame(sel, part));
    if (content) box = unionBox(box, selectionBox(content, part.selection));
  }
  return box;
}
