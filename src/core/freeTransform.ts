// Ferramenta Free Transform: a caixa da seleção, as zonas em volta dela (medidas em pixels de tela), a
// matriz de cada gesto (escala, giro, inclinação) e os comandos Flip e Rotate 90°. Regras do original, com o Snap to Objects desligado; o ímã entra por
// `rotationSnapPx` (o giro vai para múltiplos de 15°) e por snapPivot (o ponto de transformação, chamado por quem tem o mouse).
// Tudo recebe e devolve valores novos; `pixel` (tamanho de um pixel de tela em unidades do palco) entra
// como parâmetro, então zonas e o mínimo de 4 px são testáveis sem DOM.

import { applyMatrix, compose, IDENTITY, invert, isIdentity, rotateAbout, scaleAbout, translation, type Matrix } from './affine';
import { applyProjective, distortQuad, distortShape, isStrictlyConvex, localProjective, projectiveFromQuads, quadOrientation, type DistortHandle, type Projective } from './distort';
import { boxEnvelope, dragEnvelope, envelopeHandleAt, envelopeShape, insideEnvelope, sessionHolds, translateEnvelope, type Envelope, type EnvelopeHandle } from './envelope';
import { quantize, type Box, type Point } from './geometry';
import { shapeBounds, transformShape, type Shape } from './shape';
import type { LiftedSelection, Quad } from './selection';
import { snapRotation } from './snap';
import type { FreeTransformMode } from './toolOptions';

export const HANDLE_SIZE_PX = 5; // alça preta
export const HANDLE_MARGIN_PX = 2; // margem branca em volta
export const PIVOT_DIAMETER_PX = 9;
export const PIVOT_GRAB_PX = 7; // zonas
export const CORNER_GRAB_PX = 7;
export const SIDE_GRAB_PX = 6;
export const ROTATE_REACH_PX = 20;
export const SKEW_BAND_PX = 6;
export const MIN_EXTENT_PX = 4;

// O original mede as zonas em pixels inteiros de tela: um alcance de N px vale até N + meio pixel, e a
// área das alças fica meio pixel para a direita da posição da alça (o círculo do canto e o quadrado do
// lado têm centro em x + 0,5; ver os casos -7/+7 dos testes).
const HALF = 0.5;
const GRAB_SHIFT_X = 0.5;
const EPS = 1e-6;

export type Corner = 'tl' | 'tr' | 'br' | 'bl';
export type BoxSide = 't' | 'r' | 'b' | 'l';
export type TransformZone =
  | { kind: 'pivot' }
  /** `proportional`: o canto no modo Scale escala pelo menor fator e o Shift tira a proporção (no modo livre é o contrário). */
  | { kind: 'scale'; handle: Corner | BoxSide; proportional?: true }
  | { kind: 'rotate'; corner: Corner }
  | { kind: 'skew'; side: BoxSide }
  /** O canto move o canto e o meio move o lado (modo Distort, ou Ctrl no modo livre). */
  | { kind: 'distort'; handle: DistortHandle }
  /** Uma alça do Envelope (ponto ou tangente); o arraste só muda a seleção ao soltar. */
  | { kind: 'envelope'; handle: EnvelopeHandle }
  | { kind: 'move' };
export interface TransformModifiers {
  shift: boolean;
  alt: boolean;
  /** No modo livre, o Ctrl sobre uma alça faz o Distort (ftm-d-ctrl). Ausente = solto. */
  ctrl?: boolean;
}

/** O Envelope de uma seleção, no palco: `box` = caixa do Coons, `from` = o vigente, `shown` = o que a tela mostra. */
export interface EnvelopeView {
  readonly box: Box;
  readonly from: Envelope;
  readonly shown: Envelope;
}

/** Caixa e ponto em coordenadas do palco (com dx, dy). `envelope` ausente = a seleção não aceita o Envelope (grupo, instância, bitmap sozinhos). */
export interface TransformView {
  box: Quad;
  pivot: Point;
  envelope?: EnvelopeView;
}

const CORNERS: readonly Corner[] = ['tl', 'tr', 'br', 'bl'];
const CORNER_INDEX: Record<Corner, number> = { tl: 0, tr: 1, br: 2, bl: 3 };
const SIDES: readonly BoxSide[] = ['t', 'r', 'b', 'l'];

const mid = (p: Point, q: Point): Point => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
const sub = (p: Point, q: Point): Point => [p[0] - q[0], p[1] - q[1]];
const dot = (p: Point, q: Point) => p[0] * q[0] + p[1] * q[1];
const len = (p: Point) => Math.hypot(p[0], p[1]);
const centerOf = (box: Quad): Point => mid(box[0], box[2]);

/** Caixa alinhada aos eixos de uma forma, `grow` para fora de cada lado; null se a forma estiver vazia. */
function boundsQuad(sel: LiftedSelection, grow: number): Quad | null {
  const b = shapeBounds(sel.floating);
  if (!b) return null;
  return [
    [b.minX - grow, b.minY - grow],
    [b.maxX + grow, b.minY - grow],
    [b.maxX + grow, b.maxY + grow],
    [b.minX - grow, b.maxY + grow],
  ];
}

const ZERO_BOX: Quad = [[0, 0], [0, 0], [0, 0], [0, 0]];

/** Meia espessura do maior traço selecionado: o quanto a caixa cresce depois do primeiro arraste. */
function halfStroke(sel: LiftedSelection): number {
  let max = 0;
  for (const e of sel.floating.edges) if (e.stroke) max = Math.max(max, e.stroke.thickness);
  return max / 2;
}

/** Estado local da Free Transform: o guardado, ou o de antes do primeiro arraste (caixa sem traço, ponto no centro). */
function localState(sel: LiftedSelection): { box: Quad; pivot: Point } {
  if (sel.transform) return sel.transform;
  const box = boundsQuad(sel, 0) ?? ZERO_BOX;
  return { box, pivot: centerOf(box) };
}

/** O estado que a seleção passa a ter no primeiro arraste: a caixa com meia espessura do traço de cada lado. */
function withTransform(sel: LiftedSelection): LiftedSelection {
  if (sel.transform) return sel;
  const { pivot } = localState(sel);
  return { ...sel, transform: { box: boundsQuad(sel, halfStroke(sel)) ?? ZERO_BOX, pivot, reshaped: false } };
}

export function transformView(sel: LiftedSelection): TransformView {
  const { box, pivot } = localState(sel);
  const off = (p: Point): Point => [p[0] + sel.dx, p[1] + sel.dy];
  const view: TransformView = { box: [off(box[0]), off(box[1]), off(box[2]), off(box[3])], pivot: off(pivot) };
  // O Envelope só é montado quando alguém o lê (a vista é refeita a cada movimento do mouse): propriedade preguiçosa e fora do toEqual.
  let envelope: EnvelopeView | null | undefined;
  Object.defineProperty(view, 'envelope', {
    enumerable: false,
    get: () => (envelope === undefined ? (envelope = looseEnvelopeView(sel)) : envelope) ?? undefined,
  });
  return view;
}

/** Centros das 8 alças (cantos e meios dos lados do paralelogramo), em coordenadas do palco. */
export function handlePoints(view: TransformView): Record<Corner | BoxSide, Point> {
  const [tl, tr, br, bl] = view.box;
  return { tl, tr, br, bl, t: mid(tl, tr), r: mid(tr, br), b: mid(bl, br), l: mid(tl, bl) };
}

// A seta de escala sobre uma alça tem só quatro direções, como o original. No meio de um lado ela segue a perpendicular ao lado; no canto, a
// bissetriz do canto, a soma dos vetores unitários dos dois lados que saem dele. Os vetores são unitários, então a proporção da caixa não
// conta (num campo de texto largo o canto continua na diagonal), e a seta gira junto com a caixa, de 45 em 45°. É uma reta: não tem sentido.

/** Direção da seta de escala sobre uma alça, como reta em graus de tela (y para baixo): 0 horizontal, 45 ↖↘, 90 vertical, 135 ↗↙. */
export type HandleArrow = 0 | 45 | 90 | 135;

/** A seta da caixa sem giro quando a geometria não dá direção nenhuma: canto na diagonal, meio de lado na perpendicular. */
const UPRIGHT_ARROW: Record<Corner | BoxSide, number> = { tl: 45, br: 45, tr: 135, bl: 135, t: 90, b: 90, l: 0, r: 0 };

const unit = (p: Point): Point => {
  const l = len(p);
  return l < EPS ? [0, 0] : [p[0] / l, p[1] / l];
};

/** A caixa em que a conta é feita: a própria, ou, se faltar um eixo, a "engrossada" no sentido do `boxFrame` (reta) ou sem giro (ponto). */
function arrowBox(box: Quad): Quad {
  const [tl, tr, , bl] = box;
  const e1 = sub(tr, tl);
  const e2 = sub(bl, tl);
  const flatX = len(e1) < EPS;
  const flatY = len(e2) < EPS;
  if (flatX && flatY) return [tl, [tl[0] + 1, tl[1]], [tl[0] + 1, tl[1] + 1], [tl[0], tl[1] + 1]];
  if (flatY) {
    const l = len(e1);
    const n: Point = [-e1[1] / l, e1[0] / l];
    return [tl, tr, [tr[0] + n[0], tr[1] + n[1]], [tl[0] + n[0], tl[1] + n[1]]];
  }
  if (flatX) {
    const l = len(e2);
    const n: Point = [e2[1] / l, -e2[0] / l];
    return [tl, [tl[0] + n[0], tl[1] + n[1]], [bl[0] + n[0], bl[1] + n[1]], bl];
  }
  return box;
}

/**
 * A reta exata da seta sobre a alça, em graus de tela em [0, 180), antes de arredondar: no meio de lado, a perpendicular ao lado; no
 * canto, a soma dos vetores unitários dos dois lados que saem dele. Usa os lados de verdade do quadrilátero (vale para a caixa do Distort).
 * Caixa de altura ou largura zero: o lado que falta é o eixo perpendicular de comprimento 1, no sentido do `boxFrame`; caixa de um ponto: a de
 * uma caixa sem giro.
 */
export function handleArrowAngle(box: Quad, handle: Corner | BoxSide): number {
  const q = arrowBox(box);
  let d: Point;
  if (handle === 'tl' || handle === 'tr' || handle === 'br' || handle === 'bl') {
    const i = CORNER_INDEX[handle];
    const from = q[i]!;
    const u = unit(sub(q[(i + 1) % 4]!, from));
    const v = unit(sub(q[(i + 3) % 4]!, from));
    d = [u[0] + v[0], u[1] + v[1]];
    // Quadrilátero achatado: os dois lados se anulam, então a seta fica na perpendicular a um deles.
    if (len(d) < EPS) d = [-u[1], u[0]];
  } else {
    const [a, b] = handle === 't' ? [q[0], q[1]] : handle === 'r' ? [q[1], q[2]] : handle === 'b' ? [q[3], q[2]] : [q[0], q[3]];
    const e = sub(b, a);
    d = [-e[1], e[0]];
  }
  if (len(d) < EPS) return UPRIGHT_ARROW[handle];
  return ((((Math.atan2(d[1], d[0]) * 180) / Math.PI) % 180) + 180) % 180;
}

/** A seta da alça: `handleArrowAngle` arredondada à direção mais perto (fronteiras em 22,5° + k·45°); na fronteira exata, o eixo (0 ou 90). */
export function handleArrow(box: Quad, handle: Corner | BoxSide): HandleArrow {
  const t = handleArrowAngle(box, handle) / 45;
  const floor = Math.floor(t);
  // O original, na fronteira exata (a bissetriz a 67,5° ou 157,5°), mostrou o eixo e não a diagonal.
  const k = Math.abs(t - floor - 0.5) < EPS / 45 ? (floor % 2 === 0 ? floor : floor + 1) : Math.round(t);
  return ((k % 4) * 45) as HandleArrow;
}

/** Distância com sinal (em unidades do palco) de p à reta da borda de a para b; positiva por fora do polígono horário. */
function edgeSide(a: Point, b: Point, p: Point): { dist: number; along: number; length: number } {
  const e = sub(b, a);
  const length = len(e);
  if (length < EPS) return { dist: len(sub(p, a)), along: 0, length };
  const w = sub(p, a);
  // Normal para fora: a caixa é horária na tela (tl, tr, br, bl), então a esquerda de a→b é o fora.
  return { dist: (e[0] * w[1] - e[1] * w[0]) / -length, along: dot(w, e) / length, length };
}

/**
 * Zona sob p; `pixel` = tamanho de um pixel de tela em unidades do palco (1 / zoom). null = fora. `mode`: null ou ausente = o
 * modo livre de sempre; Envelope = envelopeZoneAt (sem ponto, sem anel, sem faixa); nos três modos o anel de giro some (fora do canto = null), a faixa da borda vira
 * `move`, o canto e o meio do lado fazem o que o modo diz e no Distort o ponto não existe.
 */
export function zoneAt(view: TransformView, p: Point, pixel: number, mode?: FreeTransformMode | null): TransformZone | null {
  const px = (v: number) => v / pixel;
  const handles = handlePoints(view);
  const from = (q: Point, shiftX: number): Point => [px(p[0] - q[0]) - shiftX, px(p[1] - q[1])];
  // O Envelope não tem ponto, anel nem faixa: só as alças, o miolo (mover) e o fora.
  if (mode === 'envelope') return view.envelope ? envelopeZoneAt(view.envelope, p, pixel) : null;
  const active = mode === 'rotateSkew' || mode === 'scale' || mode === 'distort' ? mode : null;

  if (active !== 'distort' && len([px(p[0] - view.pivot[0]), px(p[1] - view.pivot[1])]) <= PIVOT_GRAB_PX + EPS) return { kind: 'pivot' };

  let best: { corner: Corner; d: number } | null = null;
  for (const corner of CORNERS) {
    const d = len(from(handles[corner], GRAB_SHIFT_X));
    if (d <= CORNER_GRAB_PX - HALF + EPS && (!best || d < best.d)) best = { corner, d };
  }
  if (best) {
    if (active === 'rotateSkew') return { kind: 'rotate', corner: best.corner };
    if (active === 'distort') return { kind: 'distort', handle: best.corner };
    return active === 'scale' ? { kind: 'scale', handle: best.corner, proportional: true } : { kind: 'scale', handle: best.corner };
  }

  for (const side of SIDES) {
    const [dx, dy] = from(handles[side], GRAB_SHIFT_X);
    if (Math.abs(dx) <= SIDE_GRAB_PX + HALF + EPS && Math.abs(dy) <= SIDE_GRAB_PX + HALF + EPS) {
      if (active === 'rotateSkew') return { kind: 'skew', side };
      if (active === 'distort') return { kind: 'distort', handle: side };
      return { kind: 'scale', handle: side };
    }
  }

  // Distâncias de p às quatro bordas (positivas por fora), em pixels de tela. Depois de um espelho a
  // caixa fica anti-horária e o "fora" de cada borda troca de lado.
  const [tl, tr, , bl] = view.box;
  const orientation = sub(tr, tl)[0] * sub(bl, tl)[1] - sub(tr, tl)[1] * sub(bl, tl)[0] < 0 ? -1 : 1;
  const sides = SIDES.map((side, i) => {
    const e = edgeSide(view.box[i]!, view.box[(i + 1) % 4]!, p);
    return { side, dist: px(e.dist) * orientation, along: px(e.along), length: px(e.length) };
  });
  const degenerate = sides.every((s) => s.length < EPS);
  const outside = degenerate || sides.some((s) => s.dist > EPS);

  // Giro: por fora da caixa, até ~20 px de um canto (nos modos o anel não existe).
  if (outside && !active) {
    let near: { corner: Corner; d: number } | null = null;
    for (const corner of CORNERS) {
      const d = len(from(handles[corner], 0));
      if (d <= ROTATE_REACH_PX + EPS && (!near || d < near.d)) near = { corner, d };
    }
    if (near) return { kind: 'rotate', corner: near.corner };
  }

  // Inclinação: faixa de ±6 px de cada lado da borda, entre os cantos.
  let skew: { side: BoxSide; d: number } | null = null;
  for (const s of sides) {
    if (s.length < EPS || s.along < -EPS || s.along > s.length + EPS) continue;
    const d = Math.abs(s.dist);
    if (d <= SKEW_BAND_PX + HALF + EPS && (!skew || d < skew.d)) skew = { side: s.side, d };
  }
  // Nos modos a faixa da borda não inclina: é zona de mover.
  if (skew) return active ? { kind: 'move' } : { kind: 'skew', side: skew.side };

  return outside ? null : { kind: 'move' };
}

// ---------- Gestos ----------

type Frame = { b: Matrix; inv: Matrix; zeroU: boolean; zeroV: boolean; lenU: number; lenV: number };

/**
 * Referencial da caixa: origem em tl, eixos tr − tl (u) e bl − tl (v), de modo que a caixa é o quadrado
 * unitário. Um eixo de extensão zero (linha) é trocado por um perpendicular de comprimento 1 e marcado,
 * para o gesto não escalar nem inclinar nele.
 */
function boxFrame(box: Quad): Frame | null {
  const [tl, tr, , bl] = box;
  let e1 = sub(tr, tl);
  let e2 = sub(bl, tl);
  const lenU = len(e1);
  const lenV = len(e2);
  const zeroU = lenU < EPS;
  const zeroV = lenV < EPS;
  if (zeroU && zeroV) return null;
  if (zeroU) e1 = [e2[1] / lenV, -e2[0] / lenV];
  if (zeroV) e2 = [-e1[1] / len(e1), e1[0] / len(e1)];
  const b: Matrix = { a: e1[0], b: e1[1], c: e2[0], d: e2[1], tx: tl[0], ty: tl[1] };
  const inv = invert(b);
  return inv ? { b, inv, zeroU, zeroV, lenU, lenV } : null;
}

/** Leva uma transformação feita nas coordenadas (u, v) da caixa para o palco. */
const inFrame = (f: Frame, uv: Matrix): Matrix => compose(f.b, compose(uv, f.inv));

const HANDLE_UV: Record<Corner | BoxSide, Point> = {
  tl: [0, 0], tr: [1, 0], br: [1, 1], bl: [0, 1],
  t: [0.5, 0], r: [1, 0.5], b: [0.5, 1], l: [0, 0.5],
};
const OPPOSITE: Record<Corner, Corner> = { tl: 'br', tr: 'bl', br: 'tl', bl: 'tr' };

/**
 * Novo fator de escala de um eixo: o ponto agarrado (g, relativo à âncora, em pixels de tela) vai para
 * g + m, mas o tamanho nunca fica abaixo de MIN_EXTENT_PX: até a âncora (ou 2 px antes) fica com 4 px do
 * lado de partida; além dela, espelhado com pelo menos 4 px.
 */
function axisFactor(g: number, m: number): number {
  if (Math.abs(g) < EPS) return 1;
  const s0 = Math.sign(g);
  let w = (g + m) * s0;
  if (Math.abs(w) < MIN_EXTENT_PX) w = w >= 0 ? MIN_EXTENT_PX : -MIN_EXTENT_PX;
  return (w * s0) / g;
}

function scaleMatrix(view: TransformView, handle: Corner | BoxSide, delta: Point, mods: TransformModifiers, pixel: number, proportional = false): Matrix {
  const f = boxFrame(view.box);
  if (!f) return IDENTITY;
  const [cu, cv] = HANDLE_UV[handle];
  const isCorner = handle.length === 2;
  const sides = isCorner ? null : handle;
  // Quais eixos o gesto escala: o canto, os dois; o lado, só o perpendicular a ele.
  const useU = isCorner || sides === 'l' || sides === 'r';
  const useV = isCorner || sides === 't' || sides === 'b';
  const pivotUv = applyMatrix(f.inv, view.pivot);
  const anchor: Point = mods.alt ? pivotUv : isCorner ? HANDLE_UV[OPPOSITE[handle as Corner]] : sides === 'l' ? [1, 0] : sides === 'r' ? [0, 0] : sides === 't' ? [0, 1] : [0, 0];
  const duv = applyMatrix({ ...f.inv, tx: 0, ty: 0 }, delta);
  let su = 1;
  let sv = 1;
  if (useU && !f.zeroU) su = axisFactor(((cu - anchor[0]) * f.lenU) / pixel, (duv[0] * f.lenU) / pixel);
  if (useV && !f.zeroV) sv = axisFactor(((cv - anchor[1]) * f.lenV) / pixel, (duv[1] * f.lenV) / pixel);
  // Shift num canto: o menor fator em valor absoluto nos dois eixos (cada um com o seu sinal). No modo Scale é o contrário:
  // o canto já é proporcional e o Shift tira a proporção.
  if (isCorner && (proportional ? !mods.shift : mods.shift) && !f.zeroU && !f.zeroV) {
    const m = Math.min(Math.abs(su), Math.abs(sv));
    su = Math.sign(su) * m;
    sv = Math.sign(sv) * m;
  }
  const ax = useU && !f.zeroU ? anchor[0] : 0;
  const ay = useV && !f.zeroV ? anchor[1] : 0;
  return inFrame(f, scaleAbout([ax, ay], su, sv));
}

const normalizeDegrees = (deg: number) => {
  let d = deg % 360;
  if (d > 180) d -= 360;
  else if (d <= -180) d += 360;
  return d;
};

/**
 * O giro. Com `rotationSnapPx` > 0 (Snap to Objects ligado: o raio em pixels de tela) e sem Shift, o ângulo livre vai para o múltiplo
 * de 15° mais perto se o canto agarrado com o deslocamento ficar a menos desse raio da posição dele nesse ângulo (snapRotation).
 */
function rotateMatrix(view: TransformView, corner: Corner, delta: Point, mods: TransformModifiers, pixel: number, rotationSnapPx: number): Matrix {
  const p = view.box[CORNER_INDEX[corner]]!;
  const center = mods.alt ? view.box[CORNER_INDEX[OPPOSITE[corner]]]! : view.pivot;
  const from = sub(p, center);
  if (len(from) < EPS) return IDENTITY;
  const to = sub([p[0] + delta[0], p[1] + delta[1]], center);
  let degrees = normalizeDegrees(((Math.atan2(to[1], to[0]) - Math.atan2(from[1], from[0])) * 180) / Math.PI);
  if (mods.shift) degrees = Math.round(degrees / 45) * 45;
  else if (rotationSnapPx > 0) degrees = snapRotation(p, center, delta, degrees, rotationSnapPx * pixel);
  return degrees === 0 ? IDENTITY : rotateAbout(center, degrees);
}

function skewMatrix(view: TransformView, side: BoxSide, delta: Point, mods: TransformModifiers): Matrix {
  const f = boxFrame(view.box);
  if (!f || f.zeroU || f.zeroV) return IDENTITY;
  const horizontal = side === 't' || side === 'b';
  const axis: Point = horizontal ? [f.b.a / f.lenU, f.b.b / f.lenU] : [f.b.c / f.lenV, f.b.d / f.lenV];
  // Deslocamento do mouse ao longo da borda, em unidades da própria borda.
  const k = dot(delta, axis) / (horizontal ? f.lenU : f.lenV);
  const pivotUv = applyMatrix(f.inv, view.pivot);
  // `at`: coordenada (no eixo perpendicular) da borda agarrada; `fixed`: onde a deformação é nula.
  const at = side === 't' || side === 'l' ? 0 : 1;
  const fixed = mods.alt ? (horizontal ? pivotUv[1] : pivotUv[0]) : 1 - at;
  const span = at - fixed;
  if (Math.abs(span) < EPS) return IDENTITY;
  const g = k / span;
  // u' = u + g·(v − fixed)  (bordas de cima e de baixo)  ou  v' = v + g·(u − fixed)  (lados).
  const uv: Matrix = horizontal ? { a: 1, b: 0, c: g, d: 1, tx: -g * fixed, ty: 0 } : { a: 1, b: g, c: 0, d: 1, tx: 0, ty: -g * fixed };
  return inFrame(f, uv);
}

/**
 * Matriz (no palco) de um gesto de escala, giro ou inclinação, dado o deslocamento do mouse. `rotationSnapPx`: o raio do giro do Snap
 * to Objects em pixels de tela (0 = ímã desligado, o giro livre de sempre).
 */
export function zoneMatrix(
  view: TransformView,
  zone: Extract<TransformZone, { kind: 'scale' | 'rotate' | 'skew' }>,
  delta: Point,
  mods: TransformModifiers,
  pixel: number,
  rotationSnapPx = 0,
): Matrix {
  if (zone.kind === 'scale') return scaleMatrix(view, zone.handle, delta, mods, pixel, !!zone.proportional);
  if (zone.kind === 'rotate') return rotateMatrix(view, zone.corner, delta, mods, pixel, rotationSnapPx);
  return skewMatrix(view, zone.side, delta, mods);
}

// ---------- Aplicar à seleção ----------

/**
 * A afim acumulada depois de `m` (só a parte linear interessa ao painel Transform: a translação não é escala nem giro). Linear identidade:
 * sem a chave, como a seleção nova.
 */
export function appliedOf(m: Matrix, before: Matrix | undefined): { applied?: Matrix } {
  const next = compose(m, before ?? IDENTITY);
  const linear: Matrix = { a: next.a, b: next.b, c: next.c, d: next.d, tx: 0, ty: 0 };
  return isIdentity(linear) ? {} : { applied: linear };
}

/**
 * Aplica m (no palco) à seleção: floating por transformShape (conjugando com dx, dy), caixa
 * (a vigente, ou a de meia espessura se ainda não havia `transform`) e ponto (arredondado ao twip)
 * pela mesma matriz; marca `reshaped` se m não for a identidade.
 */
export function transformSelection(sel: LiftedSelection, m: Matrix): LiftedSelection {
  const base = withTransform(sel);
  const t = base.transform!;
  // m age no palco; a parte flutuante está em coordenadas locais (antes de dx, dy).
  const local = compose(translation(-sel.dx, -sel.dy), compose(m, translation(sel.dx, sel.dy)));
  const map = (p: Point) => applyMatrix(local, p);
  return {
    ...base,
    floating: transformShape(sel.floating, local),
    transform: {
      box: [map(t.box[0]), map(t.box[1]), map(t.box[2]), map(t.box[3])],
      pivot: quantize(map(t.pivot)),
      reshaped: t.reshaped || !isIdentity(m),
      ...appliedOf(m, t.applied),
    },
  };
}

/** Ponto de transformação em p (palco, arredondado ao twip); cria `transform` se não houver. */
export function setPivot(sel: LiftedSelection, p: Point): LiftedSelection {
  const base = withTransform(sel);
  return { ...base, transform: { ...base.transform!, pivot: quantize([p[0] - sel.dx, p[1] - sel.dy]) } };
}

/** Duplo clique no ponto: volta ao centro da caixa vigente. */
export function resetPivot(sel: LiftedSelection): LiftedSelection {
  // Sem arraste ainda o ponto já está no centro: nada a fazer (e a caixa continua a sem traço).
  if (!sel.transform) return sel;
  return { ...sel, transform: { ...sel.transform, pivot: quantize(centerOf(sel.transform.box)) } };
}

export type TransformCommand = 'Flip Horizontal' | 'Flip Vertical' | 'Rotate 90° CW' | 'Rotate 90° CCW';
export const TRANSFORM_COMMANDS: ReadonlySet<string> = new Set<TransformCommand>([
  'Flip Horizontal',
  'Flip Vertical',
  'Rotate 90° CW',
  'Rotate 90° CCW',
]);

/** Flip Horizontal/Vertical (escala −1 num eixo) e Rotate 90° CW/CCW em volta de `pivot`: a conta única do Modify > Transform. */
export function transformCommandMatrix(cmd: TransformCommand, pivot: Point): Matrix {
  return cmd === 'Flip Horizontal'
    ? scaleAbout(pivot, -1, 1)
    : cmd === 'Flip Vertical'
      ? scaleAbout(pivot, 1, -1)
      : rotateAbout(pivot, cmd === 'Rotate 90° CW' ? 90 : -90);
}

/** Em torno do ponto de transformação (o centro, se não foi movido). */
export function applyTransformCommand(sel: LiftedSelection, cmd: TransformCommand): LiftedSelection {
  return transformSelection(sel, transformCommandMatrix(cmd, transformView(sel).pivot));
}

// ---------- Distort ----------

/** O quadrilátero de origem do Distort no palco: a caixa vigente (a sem traço antes do 1º arraste vira a de meio traço, como withTransform). */
function distortSource(sel: LiftedSelection): Quad {
  const box = withTransform(sel).transform!.box;
  return box.map((c): Point => [c[0] + sel.dx, c[1] + sel.dy]) as unknown as Quad;
}

/**
 * Ctrl no modo livre sobre uma alça (canto ou meio) = Distort da mesma alça (ftm-d-ctrl); qualquer outra zona fica. `canDistort` =
 * a seleção aceita o Distort (a parte solta sempre aceita; grupo e instância sozinhos não).
 */
export function ctrlDistortZone(zone: TransformZone, canDistort: boolean): TransformZone {
  return canDistort && zone.kind === 'scale' ? { kind: 'distort', handle: zone.handle } : zone;
}

/**
 * A parte solta pela projetiva da caixa de origem S (a de meio traço, como withTransform) ao quadrilátero do Distort: floating =
 * distortShape, transform.box = o quadrilátero, ponto = imagem projetiva dele no twip, reshaped = true, applied igual (a projetiva não
 * é afim). `delta` = mouse − aperto; `shift` afunila no eixo maior. Quadrilátero degenerado: a mesma seleção.
 */
export function distortSelection(sel: LiftedSelection, handle: DistortHandle, delta: Point, shift: boolean): LiftedSelection {
  const base = withTransform(sel);
  const t = base.transform!;
  const source = distortSource(sel);
  const shown = transformView(sel).box;
  const to = distortQuad(source, shown, handle, delta, shift);
  const h = projectiveFromQuads(source, to);
  if (!h) return sel;
  const local = localProjective(h, sel.dx, sel.dy);
  const center = centerOf(t.box);
  const box = to.map((c): Point => [c[0] - sel.dx, c[1] - sel.dy]) as unknown as Quad;
  return {
    ...base,
    floating: distortShape(sel.floating, local, center),
    transform: { ...t, box, pivot: quantize(applyProjective(local, t.pivot)), reshaped: true, distorted: true },
  };
}

/**
 * A parte levantada pela projetiva `h` (do palco; `at` = o centro da caixa de origem, no palco): a forma, o ponto de transformação e a
 * caixa vigente passam por ela, `reshaped` fica ligado. É o que o Distort da seleção múltipla e de várias camadas faz em cada parte solta.
 */
export function distortLifted(sel: LiftedSelection, h: Projective, at: Point): LiftedSelection {
  const base = withTransform(sel);
  const t = base.transform!;
  const local = localProjective(h, sel.dx, sel.dy);
  const map = (p: Point) => applyProjective(local, p);
  return {
    ...base,
    floating: distortShape(sel.floating, local, [at[0] - sel.dx, at[1] - sel.dy]),
    transform: { ...t, box: t.box.map(map) as unknown as Quad, pivot: quantize(map(t.pivot)), reshaped: true, distorted: true },
  };
}

const isParallelogram = (box: Quad): boolean =>
  Math.abs(box[0][0] + box[2][0] - box[1][0] - box[3][0]) < 1e-6 && Math.abs(box[0][1] + box[2][1] - box[1][1] - box[3][1]) < 1e-6;

/**
 * Depois de Ctrl+Z ou Ctrl+Y: a caixa que não é paralelogramo (o quadrilátero de um Distort) volta à alinhada com meia espessura do traço
 * e o ponto ao centro; `reshaped` e `applied` ficam (ftm-d-twice). Qualquer outra seleção: o mesmo objeto.
 */
export function alignDistortedBox(sel: LiftedSelection): LiftedSelection {
  const t = sel.transform;
  if (!t) return sel;
  // Depois de Ctrl+Z/Ctrl+Y a sessão do Envelope some (o modo já zerou); a caixa alinhada que ele deixa já é paralelogramo.
  const { envelope: session, ...plain } = t;
  if (isParallelogram(t.box)) return session ? { ...sel, transform: plain } : sel;
  const box = boundsQuad(sel, halfStroke(sel));
  if (!box) return sel;
  return { ...sel, transform: { ...plain, box, pivot: quantize(centerOf(box)) } };
}

// ---------- Envelope ----------

const toBox = (q: Quad): Box => ({ minX: q[0][0], minY: q[0][1], maxX: q[2][0], maxY: q[2][1] });

/** O Envelope da parte solta em coordenadas locais (antes de dx, dy): a sessão que vale, ou a caixa de meio traço (e a das linhas, se há preenchimento). */
function localEnvelope(sel: LiftedSelection): { box: Box; from: Envelope; shown: Envelope } | null {
  const session = sel.transform?.envelope;
  if (session && sessionHolds(session, [sel.floating])) return { box: session.box, from: session.envelope, shown: session.envelope };
  const withStroke = boundsQuad(sel, halfStroke(sel));
  const lines = boundsQuad(sel, 0);
  if (!withStroke || !lines) return null;
  const from = boxEnvelope(toBox(withStroke));
  // Retângulo cheio solto: as alças aparecem na caixa das linhas; só traço (e Drawing Object): na com meio traço (env-f-stroke, env-f-zoom2).
  const filled = sel.floating.edges.some((e) => e.left || e.right);
  return { box: toBox(withStroke), from, shown: filled ? boxEnvelope(toBox(lines)) : from };
}

/**
 * O Envelope da parte solta sozinha. Sessão que vale (sessionHolds): box e from = shown = os dela. Senão: box = limites da forma + meia
 * espessura do maior traço, from = boxEnvelope(box), shown = boxEnvelope(limites sem traço) se alguma aresta tem preenchimento de algum
 * lado, senão = from. Tudo + (dx, dy). null = forma vazia.
 */
export function looseEnvelopeView(sel: LiftedSelection): EnvelopeView | null {
  const local = localEnvelope(sel);
  if (!local) return null;
  const { dx, dy } = sel;
  return {
    box: { minX: local.box.minX + dx, minY: local.box.minY + dy, maxX: local.box.maxX + dx, maxY: local.box.maxY + dy },
    from: translateEnvelope(local.from, dx, dy),
    shown: translateEnvelope(local.shown, dx, dy),
  };
}

/** O que o modo Envelope faz sob p: alça → { kind: 'envelope' }; dentro do contorno → move; fora → null. Sem ponto de transformação. */
export function envelopeZoneAt(view: EnvelopeView, p: Point, pixel: number): TransformZone | null {
  const handle = envelopeHandleAt(view.shown, p, pixel);
  if (handle) return { kind: 'envelope', handle };
  return insideEnvelope(view.shown, p) ? { kind: 'move' } : null;
}

/**
 * O Envelope novo de um arraste (a prévia tracejada e o que o soltar aplica): dragEnvelope(view.from, view.shown, handle, p − start,
 * mods.alt). null se a zona não é de Envelope.
 */
export function envelopeAfterDrag(view: EnvelopeView, zone: TransformZone, start: Point, p: Point, mods: TransformModifiers): Envelope | null {
  if (zone.kind !== 'envelope') return null;
  return dragEnvelope(view.from, view.shown, zone.handle, sub(p, start), mods.alt);
}

/**
 * A parte solta sozinha depois de um arraste do Envelope: base = sessão que vale ? sessão.base : sel.floating; floating =
 * envelopeShape(base, box, env) (box e env locais); transform = { box: alinhada de floating com meia espessura, pivot: centro no twip,
 * reshaped: true, applied e distorted como estavam, envelope: sessão nova }. Deslocamento nulo: a mesma seleção.
 */
export function envelopeSelection(sel: LiftedSelection, handle: EnvelopeHandle, delta: Point, alt: boolean): LiftedSelection {
  const local = localEnvelope(sel);
  if (!local || (delta[0] === 0 && delta[1] === 0)) return sel;
  const env = dragEnvelope(local.from, local.shown, handle, delta, alt);
  const session = sel.transform?.envelope;
  const base = session && sessionHolds(session, [sel.floating]) ? session.base : sel.floating;
  const done = reEnvelope(sel, base, local.box, env);
  return { ...done, transform: { ...done.transform!, envelope: { box: local.box, envelope: env, base, after: [done.floating] } } };
}

/** A parte solta com `base` refeita pelo Coons (box e env locais): a caixa volta alinhada com meio traço e o ponto ao centro, sem sessão. */
function reEnvelope(sel: LiftedSelection, base: Shape, box: Box, env: Envelope): LiftedSelection {
  const next: LiftedSelection = { ...sel, floating: envelopeShape(base, box, env) };
  const aligned = boundsQuad(next, halfStroke(next)) ?? ZERO_BOX;
  const t = sel.transform;
  return {
    ...next,
    transform: {
      box: aligned,
      pivot: quantize(centerOf(aligned)),
      reshaped: true,
      ...(t?.applied ? { applied: t.applied } : {}),
      ...(t?.distorted ? { distorted: true as const } : {}),
    },
  };
}

/**
 * A parte solta de uma seleção do quadro pelo Envelope (`box` e `env` no palco; groupTransform e multiLayer): como envelopeSelection, sem
 * sessão própria (quem guarda é a seleção do quadro).
 */
export function envelopeLifted(sel: LiftedSelection, box: Box, env: Envelope): LiftedSelection {
  const { dx, dy } = sel;
  return reEnvelope(sel, sel.floating, { minX: box.minX - dx, minY: box.minY - dy, maxX: box.maxX - dx, maxY: box.maxY - dy }, translateEnvelope(env, -dx, -dy));
}

// ---------- Arraste ----------

/** Um arraste com a Free Transform: tudo é calculado a partir de `base` (a seleção no começo). */
export interface TransformGesture {
  zone: TransformZone;
  start: Point;
  base: LiftedSelection;
  pixel: number;
  /** Só no Distort: o último deslocamento aceito (quadrilátero estritamente convexo). Ausente = nenhum movimento aceito ainda. */
  accepted?: Point;
}

/**
 * null = o ponto está fora de todas as zonas (o chamador solta a seleção e começa a selecionar). `mode` = o modo ligado nas Options;
 * Ctrl em `mods`, no modo livre, faz o Distort pelas alças (a parte solta sempre pode ser distorcida).
 */
export function beginGesture(sel: LiftedSelection, p: Point, pixel: number, mode?: FreeTransformMode | null, mods?: TransformModifiers): TransformGesture | null {
  const zone = zoneAt(transformView(sel), p, pixel, mode);
  if (!zone) return null;
  const free = !mode;
  return { zone: mods?.ctrl && free ? ctrlDistortZone(zone, true) : zone, start: p, base: sel, pixel };
}

/**
 * O gesto depois do mouse em p. No Distort monta-se o quadrilátero com a caixa mostrada no lugar da de origem e, se ele é estritamente
 * convexo, `accepted` passa a ser o deslocamento; senão o movimento é ignorado e vale o último aceito (o Distort não dobra). Nos outros gestos devolve g.
 */
export function stepGesture(g: TransformGesture, p: Point, mods: TransformModifiers): TransformGesture {
  const { zone } = g;
  if (zone.kind !== 'distort') return g;
  const delta = sub(p, g.start);
  const view = transformView(g.base).box;
  const quad = distortQuad(view, view, zone.handle, delta, mods.shift);
  return isStrictlyConvex(quad, quadOrientation(view)) ? { ...g, accepted: delta } : g;
}

/**
 * A seleção com o mouse em p: move (deslocamento no twip), ponto, ou transformSelection(base, zoneMatrix); no Distort, distortSelection
 * com o último deslocamento aceito (nenhum: a seleção do começo). `rotationSnapPx` (0 = ímã desligado) é o raio do giro do Snap to
 * Objects em pixels de tela; o ponto de transformação grudado já vem em `p` (snapPivot).
 */
export function gestureAt(g: TransformGesture, p: Point, mods: TransformModifiers, rotationSnapPx = 0): LiftedSelection {
  const { base, zone } = g;
  if (zone.kind === 'pivot') return setPivot(base, p);
  if (zone.kind === 'envelope') return envelopeSelection(base, zone.handle, sub(p, g.start), mods.alt);
  if (zone.kind === 'distort') {
    const [dx, dy] = g.accepted ?? [0, 0];
    return dx === 0 && dy === 0 ? base : distortSelection(base, zone.handle, [dx, dy], mods.shift);
  }
  const delta = sub(p, g.start);
  if (zone.kind === 'move') {
    const [dx, dy] = quantize([base.dx + delta[0], base.dy + delta[1]]);
    return { ...withTransform(base), dx, dy };
  }
  return transformSelection(base, zoneMatrix(transformView(base), zone, delta, mods, g.pixel, rotationSnapPx));
}

/** Gestos em que a original fica desenhada esmaecida até soltar o botão. */
export const SHOWS_ORIGINAL_WHILE_DRAGGING: ReadonlySet<TransformZone['kind']> = new Set(['move', 'rotate']);
