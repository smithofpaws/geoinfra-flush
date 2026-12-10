// Classic Tween: a interpolação da matriz e do Color Effect de um elemento entre dois keyframes, como o original a faz
//. Decomposição da matriz, diferença de ângulo pelo Rotate, a matriz do quadro (16.16 e
// twip pelo ponto de transformação), as frações por propriedade, a cor interpolada, o estado (funciona ou quebrado), o que o quadro do meio
// mostra e o elemento sob o mouse num quadro do meio. Código puro e imutável; os memos são WeakMap por Keyframe, que é imutável. Não importa
// symbol.ts, frames.ts nem shapeTween.ts (o despacho é feito por shapeTween.ts, que importa este módulo).

import { IDENTITY, isIdentity, type Matrix } from './affine';
import {
  applyColorEffects,
  colorTransformOf,
  isIdentityTransform,
  type ColorEffect,
  type ColorTransform,
} from './colorEffect';
import { classicOptionsOf, isBlankKeyframe, keyframeAt, type ClassicTweenOptions, type FrameContent, type FrameElement, type Keyframe, type Layer, type Timeline } from './document';
import { customEaseY, easeCurveFor, easedFraction } from './ease';
import { lerpFilterLists } from './filters';
import { gridApply, gridMatrix, FIXED_ONE } from './fixedMatrix';
import type { Point } from './geometry';
import { groupAt, localBounds } from './group';
import { guideLayerOf, guideRoute, routeAt, type GuideRoute } from './guidePath';
import { emptyShape, type Shape } from './shape';
import type { ClassicRotate } from './document';

// ---- Matriz ----

export interface MatrixParts {
  readonly sx: number;
  readonly sy: number;
  readonly rx: number;
  readonly ry: number;
}

/** sx = √(a² + b²), sy = √(c² + d²), ry = atan2(b, a) (o eixo x do símbolo) e rx = atan2(−c, d) (o eixo y); ângulos em radianos, horário na tela. */
export function decomposeMatrix(m: Matrix): MatrixParts {
  return { sx: Math.hypot(m.a, m.b), sy: Math.hypot(m.c, m.d), ry: Math.atan2(m.b, m.a), rx: Math.atan2(-m.c, m.d) };
}

const TAU = Math.PI * 2;
/** Folga contra o erro de ponto flutuante nos limites dos intervalos (180° exatos, diferença 0). */
const EPS = 1e-9;

/**
 * A diferença de ângulo percorrida: Auto (−π, π] (π exato e −π vão no sentido horário); CW [0, 2π) + 2π·n; CCW (−2π, 0] − 2π·n; None 0
 * (ct-rot*-auto, -cw*, -ccw*, -none).
 */
export function rotationDelta(from: number, to: number, rotate: ClassicRotate, times: number): number {
  if (rotate === 'none') return 0;
  const diff = to - from;
  if (rotate === 'auto') {
    let d = ((((diff + Math.PI) % TAU) + TAU) % TAU) - Math.PI;
    if (d <= -Math.PI + EPS) d = Math.PI;
    return Math.abs(d) < EPS ? 0 : d;
  }
  const cw = ((diff % TAU) + TAU) % TAU;
  const forward = cw >= TAU - EPS || cw < EPS ? 0 : cw;
  return rotate === 'cw' ? forward + TAU * times : -(forward === 0 ? 0 : TAU - forward) - TAU * times;
}

// ---- Frações ----

export interface ClassicFractions {
  readonly position: number;
  readonly rotation: number;
  readonly scale: number;
  readonly color: number;
  /** A fração dos filtros: o Ease, ou a curva 'filters' do Custom Ease. */
  readonly filters: number;
}

/** As frações do quadro `frame` no trecho de `key`: o Ease em todas, ou a curva de cada propriedade do Custom Ease (que ignora o Ease). */
export function classicFractions(key: Keyframe, frame: number): ClassicFractions {
  const t = (frame - key.start) / key.duration;
  const custom = classicOptionsOf(key).customEase;
  if (custom) {
    const y = (p: 'position' | 'rotation' | 'scale' | 'color' | 'filters'): number => customEaseY(easeCurveFor(custom, p), t);
    return { position: y('position'), rotation: y('rotation'), scale: y('scale'), color: y('color'), filters: y('filters') };
  }
  const f = easedFraction(t, key.ease ?? 0);
  return { position: f, rotation: f, scale: f, color: f, filters: f };
}

// ---- Elemento ----

const twips = (v: number): number => Math.round(v * 20);

/** O ponto de transformação de um elemento nas coordenadas do conteúdo: `pivot` ou o centro da caixa (cada eixo em floor de twips); (0, 0) sem caixa. */
export function localPivot(e: FrameElement): Point {
  if (e.pivot) return e.pivot;
  const b = localBounds(e);
  if (!b) return [0, 0];
  return [Math.floor((twips(b.minX) + twips(b.maxX)) / 2) / 20, Math.floor((twips(b.minY) + twips(b.maxY)) / 2) / 20];
}

const lerp = (a: number, b: number, f: number): number => a + (b - a) * f;
const round = (v: number): number => Math.floor(v + 0.5 + 1e-7);

/**
 * A matriz do quadro: as quatro partes em linha reta (Scale desligado segura a escala da partida; Rotate None, os ângulos), a–d em 16.16 e tx, ty no
 * twip para o ponto local da partida cair em P0 + (P1 − P0)·fPos (o da chegada é o ponto dela). Com `route` (camada guia) o ponto
 * cai em routeAt(route, fPos) em vez da reta e, com opts.orient, o giro é a tangente do caminho mais o desvio que vai em linha reta de
 * (giro − tangente) na partida até na chegada (gd-*-orient); sem tangente (caminho parado) o giro é o de sempre.
 */
export function classicMatrix(from: FrameElement, to: FrameElement, opts: ClassicTweenOptions, f: ClassicFractions, route?: GuideRoute | null): Matrix {
  const [m0, m1] = [from.matrix ?? IDENTITY, to.matrix ?? IDENTITY];
  const [d0, d1] = [decomposeMatrix(m0), decomposeMatrix(m1)];
  const [q0, q1] = [localPivot(from), localPivot(to)];
  const [p0, p1] = [gridApply(m0, q0), gridApply(m1, q1)];
  const sx = opts.scale ? lerp(d0.sx, d1.sx, f.scale) : d0.sx;
  const sy = opts.scale ? lerp(d0.sy, d1.sy, f.scale) : d0.sy;
  const along = route ? routeAt(route, f.position) : null;
  const [start, end] = route && opts.orient ? [routeAt(route, 0).angle, routeAt(route, 1).angle] : [null, null];
  /** O giro de um eixo: o de sempre, ou (Orient) a tangente mais o desvio da partida à chegada, cada eixo com o próprio desvio. */
  const turn = (a: number, b: number): number => {
    if (!along || along.angle === null || start === null || end === null) return a + rotationDelta(a, b, opts.rotate, opts.times) * f.rotation;
    const [e0, e1] = [a - start, b - end];
    return along.angle + e0 + rotationDelta(e0, e1, opts.rotate, opts.times) * f.rotation;
  };
  const [ry, rx] = [turn(d0.ry, d1.ry), turn(d0.rx, d1.rx)];
  const g = gridMatrix({ a: sx * Math.cos(ry), b: sx * Math.sin(ry), c: -sy * Math.sin(rx), d: sy * Math.cos(rx), tx: 0, ty: 0 });
  const [A, B, C, D] = [round(g.a * FIXED_ONE), round(g.b * FIXED_ONE), round(g.c * FIXED_ONE), round(g.d * FIXED_ONE)];
  const [X, Y] = [q0[0] * 20, q0[1] * 20];
  const target: Point = along ? along.point : [p0[0] + (p1[0] - p0[0]) * f.position, p0[1] + (p1[1] - p0[1]) * f.position];
  const tx = round(target[0] * 20) - round((A * X) / FIXED_ONE) - round((C * Y) / FIXED_ONE);
  const ty = round(target[1] * 20) - round((B * X) / FIXED_ONE) - round((D * Y) / FIXED_ONE);
  return { ...g, tx: tx / 20, ty: ty / 20 };
}

// ---- Cor ----

const z = (n: number): number => n || 0;

/** Os oito números em linha reta, cada um arredondado (Alpha 100 → 0 no quadro 2 dá 243). */
export function lerpColorTransform(a: ColorTransform, b: ColorTransform, f: number): ColorTransform {
  const one = (x: number, y: number): number => z(round(lerp(x, y, f)));
  return {
    mult: a.mult.map((m, i) => one(m, b.mult[i]!)) as unknown as ColorTransform['mult'],
    add: a.add.map((s, i) => one(s, b.add[i]!)) as unknown as ColorTransform['add'],
  };
}

/** O Color Effect que o F6 grava: undefined (None) na identidade, senão Advanced com porcentagem round(m·25/64) e as somas. */
export function colorEffectOfTransform(t: ColorTransform): ColorEffect | undefined {
  if (isIdentityTransform(t)) return undefined;
  const pct = (m: number): number => z(round((m * 25) / 64));
  return {
    style: 'advanced',
    fields: {
      redPercent: pct(t.mult[0]),
      greenPercent: pct(t.mult[1]),
      bluePercent: pct(t.mult[2]),
      alphaPercent: pct(t.mult[3]),
      redAmount: t.add[0],
      greenAmount: t.add[1],
      blueAmount: t.add[2],
      alphaAmount: t.add[3],
    },
  };
}

// ---- Estado ----

export type ClassicState = 'classic' | 'broken';

/** null sem Classic Tween; 'broken' sem keyframe seguinte, com partida ou chegada vazia ou com duração 1. */
export function classicTweenState(layer: Layer, index: number): ClassicState | null {
  const k = layer.keyframes[index];
  if (!k || k.tween !== 'classic') return null;
  const next = layer.keyframes[index + 1];
  return next && !isBlankKeyframe(k) && !isBlankKeyframe(next) && k.duration >= 2 ? 'classic' : 'broken';
}

// ---- O quadro do meio ----

export interface Middle {
  readonly content: FrameContent;
  readonly shown: FrameContent;
  /**
   * Só num trecho válido: os elementos sem a transformação de cor (o que se move, com matriz e ponto, e os fantasmas) e a transformação exata do
   * que se move (os oito números internos, sem passar pelas porcentagens do Color Effect), para o SWF pôr o mesmo personagem com o efeito no PlaceObject.
   */
  readonly placed?: { readonly elements: readonly FrameElement[]; readonly transform: ColorTransform };
}
interface Memo {
  readonly next: Keyframe | undefined;
  /** A forma solta da guia no começo do trecho: a guia mudada refaz o trecho. */
  readonly guide: Shape | undefined;
  readonly frames: Map<number, Middle>;
}
const memos = new WeakMap<Keyframe, Memo>();

const contentOf = (k: Keyframe): FrameContent => ({ shape: k.shape, elements: [...k.elements] });

/** O elemento com a matriz, o ponto e o efeito dados; sem as marcas que só valem no keyframe (lastSelection, locked). */
function withPlacement(e: FrameElement, m: Matrix, pivot: Point, effect: ColorEffect | undefined): FrameElement {
  const { matrix: _m, lastSelection: _l, locked: _k, instance, ...rest } = e;
  let out: FrameElement = { ...rest, ...(isIdentity(m) ? {} : { matrix: m }), pivot };
  if (instance) {
    const { colorEffect: _c, ...bare } = instance;
    out = { ...out, instance: effect ? { ...bare, colorEffect: effect } : bare };
  }
  return out;
}

const effectOf = (e: FrameElement): ColorEffect | undefined => e.instance?.colorEffect;

function middleOf(key: Keyframe, next: Keyframe | undefined, frame: number, guide: Shape | undefined): Middle {
  const whole = contentOf(key);
  if (isBlankKeyframe(key)) return { content: whole, shown: whole };
  const from = key.elements[0];
  if (!from) return { content: whole, shown: whole };
  const to = next?.elements[0];
  const state = next && !isBlankKeyframe(next) && key.duration >= 2;
  if (!state) return { content: whole, shown: whole };
  if (!to) {
    // Chegada só com forma solta (ct-shape-end): o elemento da partida fica parado.
    const parked: FrameContent = { shape: emptyShape(), elements: [from] };
    return { content: parked, shown: { shape: emptyShape(), elements: [...applyColorEffects([from])] } };
  }
  const opts = classicOptionsOf(key);
  const f = classicFractions(key, frame);
  // Com guia, o caminho entre os pontos de transformação dos dois keyframes (reta se algum fica longe do traço, a guia está vazia...).
  const route = guide && guide.edges.length > 0 ? guideRoute(guide, gridApply(from.matrix ?? IDENTITY, localPivot(from)), gridApply(to.matrix ?? IDENTITY, localPivot(to))) : null;
  const matrix = classicMatrix(from, to, opts, f, route);
  const pivot = localPivot(from);
  const t = lerpColorTransform(colorTransformOf(effectOf(from)), colorTransformOf(effectOf(to)), f.color);
  // Os filtros do quadro do meio vêm da lista interpolada; o Blending é o da partida (já em withPlacement).
  const filters = from.instance ? lerpFilterLists(from.instance.filters ?? [], to.instance?.filters ?? [], f.filters) : [];
  const withFilters = (e: FrameElement): FrameElement => {
    if (!e.instance) return e;
    const { filters: _f, ...rest } = e.instance;
    return { ...e, instance: filters.length ? { ...rest, filters } : rest };
  };
  const content: FrameContent = { shape: emptyShape(), elements: [withFilters(withPlacement(from, matrix, pivot, colorEffectOfTransform(t)))] };
  const bare = withFilters(withPlacement(from, matrix, pivot, undefined));
  // Mais de uma instância na partida (ct-two-start): o F6 e a lista do original só têm a de baixo, mas o original desenha as outras no
  // quadro do meio sem a matriz (símbolo na origem do palco, com o próprio efeito de cor).
  const ghosts = key.elements.slice(1).filter((e) => e.instance).map((e) => {
    const { matrix: _g, lastSelection: _s, locked: _l, ...rest } = e;
    return rest as FrameElement;
  });
  const moving = isIdentityTransform(t) ? [bare] : [...applyColorEffects([bare], t)];
  const shown: FrameContent = { shape: emptyShape(), elements: [...moving, ...applyColorEffects(ghosts)] };
  return { content, shown, placed: { elements: [bare, ...ghosts], transform: t } };
}

/**
 * O quadro do meio `frame` (start < frame < start + duration) de um trecho com Classic Tween: `content` é o que o F6 grava (grade do documento:
 * matriz 16.16/twip, pivot = ponto da partida, Color Effect por colorEffectOfTransform) e `shown` o que o palco desenha (o mesmo com a transformação
 * de cor exata já aplicada, sem colorEffect). Quebrado ou sem elemento: os dois = o conteúdo de partida (ou só o elemento da partida, se a chegada
 * não tem elemento). undefined fora do meio de um Classic Tween. Memo por (keyframe, keyframe seguinte, forma da guia, quadro): o mesmo objeto a cada
 * desenho. `guide` = guideLayerOf da camada: o ponto de transformação anda pela forma solta da guia no quadro em que o trecho começa.
 */
export function classicFrameAt(layer: Layer, frame: number, guide?: Layer): Middle | undefined {
  const key = keyframeAt(layer, frame);
  if (!key || key.tween !== 'classic' || frame <= key.start) return undefined;
  const next = layer.keyframes[layer.keyframes.indexOf(key) + 1];
  const guideShape = guide ? keyframeAt(guide, key.start)?.shape : undefined;
  let memo = memos.get(key);
  if (!memo || memo.next !== next || memo.guide !== guideShape) memos.set(key, (memo = { next, guide: guideShape, frames: new Map() }));
  let out = memo.frames.get(frame);
  if (!out) memo.frames.set(frame, (out = middleOf(key, next, frame, guideShape)));
  return out;
}

/**
 * A camada (índice em `t.layers`, de cima para baixo) visível e destravada cujo quadro do meio de Classic Tween mostra um elemento sob `p`
 * (groupAt, com a tolerância em unidades do palco); null se nenhuma.
 */
export function interpolatedElementAt(t: Timeline, frame: number, p: Point, tolerance: number): number | null {
  for (let i = 0; i < t.layers.length; i++) {
    const l = t.layers[i]!;
    if (l.layerType === 'folder' || !l.visible || l.locked) continue;
    const mid = classicFrameAt(l, frame, guideLayerOf(t, i));
    if (mid && groupAt(mid.shown.elements, p, tolerance) !== null) return i;
  }
  return null;
}
