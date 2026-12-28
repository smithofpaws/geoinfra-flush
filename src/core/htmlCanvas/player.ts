// Export HTML Canvas: o player. O que a página faz entre um quadro e outro, sem DOM: o estado (cena, quadro, tocando, playhead de cada Movie Clip, Button sob o ponteiro e apertado), o
// tique do relógio, o ponteiro, a área de Hit dos Buttons e o quadro que o pintor desenha (um ExportFrame, o mesmo tipo que o Export Image pinta). Os quadros já vieram prontos da exportação
// (build.ts); aqui só se escolhe o quadro de cada timeline e se remonta o conteúdo a partir das tabelas (os estáticos montados uma vez). (D2 a D4).
// Numa apresentação (`movie.slides`) as timelines são as das telas: cada uma espera no segundo quadro até aparecer pela primeira vez e daí toca em loop, também fora da tela; a parada escolhe
// quais aparecem.
// Puro e imutável: cada função devolve um estado novo; os memos são do `PlayerMovie`.

import { applyMatrix, compose, IDENTITY, invert, translation, type Matrix } from '../affine';
import type { ScreenChain } from '../bitmapSampling';
import type { FrameContent, GroupElement, InstanceRef } from '../document';
import type { ExportFrame } from '../exportImage';
import { curveSeg, lineSeg, type Point, type Segment } from '../geometry';
import { hitsGroup, isLoopBlank, markLoopBlank } from '../group';
import { buttonStateFrame, type ButtonState } from '../looping';
import { shownClip, type MaskClip, type MaskRole } from '../mask';
import type { BitmapFill, Edge, Fill, Shape, Stroke } from '../shape';
import type { TweenFill, TweenFrame } from '../shapeTween';
import { fromCoord, fromHtmlMatrix, HTML_EXACT_LINE, htmlInstanceKey, htmlPathAt, type HtmlBirths, type HtmlBitmapPaint, type HtmlElement, type HtmlFillRecord, type HtmlGradient, type HtmlMovie, type HtmlSlides, type HtmlStrokeRecord } from './movie';
import { slideGo, slideScreenFrame, type SlideCommand, type SlideExportFrame, type SlideScreenFrame } from './slides';

/** O que o player lembra das paradas de uma apresentação. */
export interface SlideShowState {
  /** A parada na tela desde o último tique (`PlayerState.stop` é a pedida) e o tique em que ela entrou. */
  readonly stop: number;
  readonly since: number;
  /** Por tela: o tique em que apareceu pela primeira vez, ou -1. */
  readonly first: readonly number[];
}

export interface PlayerState {
  /** null fora de uma apresentação. */
  readonly show: SlideShowState | null;
  /** A cena (índice) e o quadro dela, a partir de 0. Numa apresentação não são usados (cada tela toca a própria timeline pelo tique). */
  readonly scene: number;
  readonly frame: number;
  /** A parada (índice em slides.stops); 0 sem apresentação. */
  readonly stop: number;
  /** Tiques desde o começo do filme (em todos os modos): numa apresentação o quadro de cada tela é o tique mod os quadros dela. */
  readonly tick: number;
  /** false = nada anda (só a API de teste da página para). */
  readonly playing: boolean;
  /** O quadro (a partir de 0) de cada Movie Clip vivo: chave = caminho desde a cena + símbolo + nascimento, aninhados por "/". */
  readonly clips: ReadonlyMap<string, number>;
  /** O ponteiro em px do palco; null fora da página. */
  readonly pointer: Point | null;
  /** O Button sob o ponteiro (o de cima cuja área de Hit tem o ponto), pela chave; null = nenhum. */
  readonly over: string | null;
  /** O aperto: null solto; a chave do Button onde começou; 'outside' começou fora de qualquer Button (nenhum reage até soltar). */
  readonly down: string | 'outside' | null;
}

export type PlayerPointerEvent = { readonly kind: 'move' | 'down' | 'up'; readonly at: Point } | { readonly kind: 'leave' };

/** De onde um elemento vem: a chave de quem o contém (vazia na cena), o caminho-base dos índices e os nascimentos dos Movie Clips da lista. */
interface Scope {
  readonly prefix: string;
  readonly base: string;
  readonly births: HtmlBirths | undefined;
}

/** Uma tela da apresentação pronta para o player: a timeline dela, a translação composta no palco (a de screenMatrix) e a cadeia de translações de cada tela até ela (a de screenChain). */
export interface PlayerSlideScreen {
  readonly name: string;
  readonly scene: number;
  readonly matrix: Matrix;
  readonly chain: ScreenChain;
}

/** A apresentação lida: as telas, as paradas (a tela parada e as que aparecem, de baixo para cima), se a página mostra o número e a parada em que ela começa. */
export interface PlayerSlides {
  readonly screens: readonly PlayerSlideScreen[];
  readonly stops: readonly { readonly s: number; readonly shown: readonly number[] }[];
  readonly number: boolean;
  readonly start: number;
}

/** O filme lido, com os memos da reconstrução (formas, conteúdos e elementos estáticos montados uma vez). */
export interface PlayerMovie {
  readonly movie: HtmlMovie;
  /** Quadros do filme: a soma dos quadros das cenas (numa apresentação, das telas). */
  readonly total: number;
  /** Os quadros de cada cena (numa apresentação, de cada tela). */
  readonly lengths: readonly number[];
  /** Só numa apresentação. */
  readonly slides: PlayerSlides | null;
  readonly memo: PlayerMemo;
}

interface PlayerMemo {
  readonly empty: Shape;
  readonly fills: (Fill | undefined)[];
  readonly strokes: (Stroke | undefined)[];
  readonly shapes: (Shape | undefined)[];
  readonly tweens: (TweenFrame | undefined)[];
  readonly dynamicElements: (boolean | undefined)[];
  readonly dynamicContents: (boolean | undefined)[];
  readonly staticElements: (GroupElement | undefined)[];
  readonly staticContents: (FrameContent | undefined)[];
  /** Um Movie Clip ou Button de símbolo estático num quadro (e estado) dele: o elemento montado uma vez. */
  readonly tabled: Map<string, GroupElement>;
  readonly roles: (readonly MaskRole[] | undefined)[];
  readonly frames: Map<string, ExportFrame>;
}

/**
 * As telas com a translação composta e a cadeia de cada uma: as mesmas contas de screenMatrix e screenChain (a matriz de cada tela dentro da da mãe, da raiz para dentro), sobre os números
 * exatos dos dados. Só a translação vai ao pintor (o palco das telas é assim).
 */
function openSlides(slides: HtmlSlides): PlayerSlides {
  const composed: Matrix[] = [];
  const chains: ScreenChain[] = [];
  const screens = slides.screens.map((s, i): PlayerSlideScreen => {
    const own: Matrix = { a: s.m[0], b: s.m[1], c: s.m[2], d: s.m[3], tx: s.m[4], ty: s.m[5] };
    const full = compose(s.parent >= 0 ? composed[s.parent]! : IDENTITY, own);
    const before = s.parent >= 0 ? chains[s.parent]! : { x: [], y: [] };
    const chain: ScreenChain = { x: [...before.x, own.tx], y: [...before.y, own.ty] };
    composed[i] = full;
    chains[i] = chain;
    return { name: s.name, scene: s.scene, matrix: translation(full.tx, full.ty), chain };
  });
  return { screens, stops: slides.stops, number: slides.number, start: slides.start ?? 0 };
}

export function openHtmlMovie(movie: HtmlMovie): PlayerMovie {
  const lengths = movie.scenes.map((s) => s.frames.length);
  return {
    movie,
    total: lengths.reduce((a, b) => a + b, 0),
    lengths,
    slides: movie.slides ? openSlides(movie.slides) : null,
    memo: {
      empty: { edges: [] },
      fills: [],
      strokes: [],
      shapes: [],
      tweens: [],
      dynamicElements: [],
      dynamicContents: [],
      staticElements: [],
      staticContents: [],
      tabled: new Map(),
      roles: [],
      frames: new Map(),
    },
  };
}

// ---- Reconstrução ----

const pointOf = (x: number, y: number): Point => [fromCoord(x), fromCoord(y)];
/** Os pontos exatos (operações 3 e 4): já são px. */
const exactPointOf = (x: number, y: number): Point => [x, y];

/** Os segmentos de um caminho achatado, em laços (o [0] fecha um laço); sem [0] é um laço só. As operações 1 e 2 estão na grade de 1/1000 px; a 3 e a 4, em px. */
function segmentsOf(path: readonly number[]): Segment[][] {
  const loops: Segment[][] = [];
  let loop: Segment[] = [];
  for (let at = 0; at < path.length; ) {
    const op = path[at]!;
    if (op === 0) {
      loops.push(loop);
      loop = [];
      at += 1;
    } else if (op === 1 || op === HTML_EXACT_LINE) {
      const point = op === 1 ? pointOf : exactPointOf;
      loop.push(lineSeg(point(path[at + 1]!, path[at + 2]!), point(path[at + 3]!, path[at + 4]!)));
      at += 5;
    } else {
      const point = op === 2 ? pointOf : exactPointOf;
      loop.push(curveSeg(point(path[at + 1]!, path[at + 2]!), point(path[at + 3]!, path[at + 4]!), point(path[at + 5]!, path[at + 6]!)));
      at += 7;
    }
  }
  if (loop.length > 0) loops.push(loop);
  return loops;
}

const gradientOf = (g: HtmlGradient) => ({ ...g, matrix: fromHtmlMatrix(g.matrix) });

const bitmapOf = (m: PlayerMovie, { b, m: [a, sb, c, d, tx, ty], clipped }: HtmlBitmapPaint): BitmapFill => ({
  mediaId: m.movie.bitmaps[b]!.id,
  matrix: { a, b: sb, c, d, tx, ty },
  ...(clipped ? { clipped } : {}),
});

function fillOf(m: PlayerMovie, paint: number): Fill {
  let fill = m.memo.fills[paint];
  if (!fill) {
    const record = (m.movie.paints[paint] as { fill: HtmlFillRecord }).fill;
    fill = {
      color: record.color,
      ...(record.evenOdd ? { evenOdd: record.evenOdd } : {}),
      ...(record.gradient ? { gradient: gradientOf(record.gradient) } : {}),
      ...(record.hatch ? { hatch: record.hatch } : {}),
      ...(record.bitmap ? { bitmap: bitmapOf(m, record.bitmap) } : {}),
    };
    m.memo.fills[paint] = fill;
  }
  return fill;
}

function strokeOf(m: PlayerMovie, paint: number): Stroke {
  let stroke = m.memo.strokes[paint];
  if (!stroke) {
    const { gradient, bitmap, ...rest } = (m.movie.paints[paint] as { stroke: HtmlStrokeRecord }).stroke;
    stroke = { ...rest, ...(gradient ? { gradient: gradientOf(gradient) } : {}), ...(bitmap ? { bitmap: bitmapOf(m, bitmap) } : {}) };
    m.memo.strokes[paint] = stroke;
  }
  return stroke;
}

/** A forma `index` da tabela, uma vez só (os caminhos guardados do desenho são por identidade de forma). */
function shapeOf(m: PlayerMovie, index: number): Shape {
  let shape = m.memo.shapes[index];
  if (!shape) {
    const { p, s } = m.movie.shapes[index]!;
    const edges: Edge[] = [];
    // Um laço só: as arestas de uma forma em sequência (sem [0]).
    const segments = segmentsOf(m.movie.paths[p]!).flat();
    segments.forEach((seg, k) => {
      const [left, right, stroke] = [s[k * 3]!, s[k * 3 + 1]!, s[k * 3 + 2]!];
      edges.push({ seg, left: left ? fillOf(m, left - 1) : null, right: right ? fillOf(m, right - 1) : null, stroke: stroke ? strokeOf(m, stroke - 1) : null });
    });
    shape = { edges };
    m.memo.shapes[index] = shape;
  }
  return shape;
}

function tweenOf(m: PlayerMovie, index: number): TweenFrame {
  let frame = m.memo.tweens[index];
  if (!frame) {
    const { f, s } = m.movie.tweens[index]!;
    const fills: TweenFill[] = f.map(([paint, path]) => ({ fill: fillOf(m, paint), loops: segmentsOf(m.movie.paths[path]!) }));
    frame = { kind: 'tween', fills, strokes: shapeOf(m, s) };
    m.memo.tweens[index] = frame;
  }
  return frame;
}

function isDynamicElement(m: PlayerMovie, index: number): boolean {
  let dynamic = m.memo.dynamicElements[index];
  if (dynamic === undefined) {
    const e = m.movie.elements[index]!;
    dynamic = e.k === 'i' && e.t !== undefined ? true : (e.k === 'g' || e.k === 'i') && e.c !== undefined && isDynamicContent(m, e.c);
    m.memo.dynamicElements[index] = dynamic;
  }
  return dynamic;
}

function isDynamicContent(m: PlayerMovie, index: number): boolean {
  let dynamic = m.memo.dynamicContents[index];
  if (dynamic === undefined) {
    dynamic = m.movie.contents[index]!.e.some((ei) => isDynamicElement(m, ei));
    m.memo.dynamicContents[index] = dynamic;
  }
  return dynamic;
}

/** O símbolo não tem Movie Clip nem Button dentro em quadro nenhum: o elemento dele depende só do quadro (e do estado). */
function isStaticSymbol(m: PlayerMovie, t: number): boolean {
  return m.movie.symbols[t]!.frames.every((ci) => ci < 0 || !isDynamicContent(m, ci));
}

/** Os dados de uma construção: o filme, o estado do player e de onde o elemento vem. */
interface Build {
  readonly m: PlayerMovie;
  readonly s: PlayerState;
  readonly scope: Scope;
}

const instanceOf = (e: Extract<HtmlElement, { k: 'i' }>): InstanceRef => ({ symbolId: e.id, ...e.r });

/** O grupo (ou instância) com o conteúdo pronto: os campos do elemento sem o que a página não desenha. */
function groupOf(e: HtmlElement, content: FrameContent): GroupElement {
  const el: GroupElement = {
    kind: 'group',
    shape: content.shape,
    elements: content.elements,
    ...(e.k !== 'b' && e.k !== 't' && e.m ? { matrix: fromHtmlMatrix(e.m) } : {}),
    ...(e.k === 'g' && e.o ? { drawingObject: true as const } : {}),
    ...(e.k === 'g' && e.x ? { masking: true as const } : {}),
    ...(e.k === 'i' ? { instance: instanceOf(e) } : {}),
  };
  return (e.k === 'g' || e.k === 'i') && e.z ? markLoopBlank(el) : el;
}

function contentOf(b: Build, index: number): FrameContent {
  const { m } = b;
  if (!isDynamicContent(m, index)) {
    let content = m.memo.staticContents[index];
    if (!content) {
      const c = m.movie.contents[index]!;
      content = { shape: shapeOf(m, c.s), elements: c.e.map((ei, j) => elementOf({ ...b, scope: { prefix: '', base: '', births: undefined } }, ei, j)) };
      m.memo.staticContents[index] = content;
    }
    return content;
  }
  const c = m.movie.contents[index]!;
  return { shape: shapeOf(m, c.s), elements: c.e.map((ei, j) => elementOf(b, ei, j)) };
}

/** O estado que um Button mostra: pelo aperto e o ponteiro (nenhum aperto: Over sob o ponteiro; apertado nele e ainda sobre ele: Down; o resto Up). */
export function buttonStateIn(s: Pick<PlayerState, 'over' | 'down'>, key: string): ButtonState {
  if (s.down !== null) return s.down === key && s.over === key ? 'down' : 'up';
  return s.over === key ? 'over' : 'up';
}

/** A chave de um Movie Clip (o nascimento entra: outro nascimento é outro clipe) ou de um Button (sem nascimento). */
/** O símbolo de um Button a partir da chave dele (a parte depois do último `@`). */
export const buttonSymbolOf = (key: string): string => key.slice(key.lastIndexOf('@') + 1);

function tabledKeyOf(scope: Scope, path: string, symbol: string, clip: boolean): string {
  return htmlInstanceKey(scope.prefix, path, symbol, clip ? (scope.births?.[path] ?? 0) : undefined);
}

/** O elemento `ei` na posição `j` da lista de `b.scope`. `override`: o Button no estado dado (a área de Hit). */
function elementOf(b: Build, ei: number, j: number, override?: ButtonState): GroupElement {
  const { m } = b;
  const e = m.movie.elements[ei]!;
  if (e.k === 'b' || e.k === 't') {
    let el = m.memo.staticElements[ei];
    if (!el) {
      const matrix = e.m ? { matrix: fromHtmlMatrix(e.m) } : {};
      el =
        e.k === 'b'
          ? { kind: 'group', shape: m.memo.empty, elements: [], bitmap: { mediaId: m.movie.bitmaps[e.b]!.id, width: m.movie.bitmaps[e.b]!.w, height: m.movie.bitmaps[e.b]!.h }, ...matrix }
          : { kind: 'group', shape: m.memo.empty, elements: [], text: m.movie.texts[e.t]!, ...matrix };
      m.memo.staticElements[ei] = el;
    }
    return el;
  }
  const path = htmlPathAt(b.scope.base, j);
  if (e.k === 'g' || e.t === undefined) {
    const ci = e.c!;
    if (!isDynamicContent(m, ci)) {
      let el = m.memo.staticElements[ei];
      if (!el) m.memo.staticElements[ei] = el = groupOf(e, contentOf(b, ci));
      return el;
    }
    return groupOf(e, contentOf({ ...b, scope: { ...b.scope, base: path } }, ci));
  }
  // Movie Clip ou Button: o conteúdo vem do quadro do símbolo.
  const symbol = m.movie.symbols[e.t]!;
  const n = symbol.frames.length;
  const clip = e.r.type === 'movieClip';
  const key = tabledKeyOf(b.scope, path, symbol.id, clip);
  const frame = clip ? Math.min(Math.max(0, b.s.clips.get(key) ?? 0), n - 1) : buttonStateFrame(override ?? buttonStateIn(b.s, key), n);
  const memoKey = `${ei}|${frame}`;
  const isStatic = isStaticSymbol(m, e.t);
  if (isStatic) {
    const hit = m.memo.tabled.get(memoKey);
    if (hit) return hit;
  }
  const ci = symbol.frames[frame]!;
  let el: GroupElement;
  if (ci < 0) el = groupOf({ ...e, z: 1 }, { shape: m.memo.empty, elements: [] });
  else el = groupOf(e, contentOf({ ...b, scope: { prefix: `${key}/`, base: '', births: symbol.births[frame] } }, ci));
  if (isStatic) m.memo.tabled.set(memoKey, el);
  return el;
}

// ---- Os Movie Clips vivos ----

const rowScope = (births: HtmlBirths | undefined, row: number, prefix = ''): Scope => ({ prefix, base: `L${row}`, births });

/** A chave de uma tela da apresentação: o prefixo das chaves dos Movie Clips dela. */
const screenPrefix = (screen: number): string => `S${screen}/`;

/**
 * Os Movie Clips vivos no quadro `frame` da cena `scene`: chave → quadro dele, dado por `pOf(chave, quadros)`. Entra nos conteúdos mostrados (a raiz inteira, os Movie Clips pelo quadro de agora, os
 * Buttons pelo estado de `s`). `prefix` abre as chaves (numa apresentação, a da tela).
 */
function liveClips(m: PlayerMovie, scene: number, frame: number, s: PlayerState, pOf: (key: string, frames: number) => number, prefix = ''): Map<string, number> {
  const out = new Map<string, number>();
  const data = m.movie.scenes[scene]!;
  const entry = m.movie.frames[data.frames[frame]!]!;
  const walkContent = (ci: number, scope: Scope): void => {
    if (!isDynamicContent(m, ci)) return;
    m.movie.contents[ci]!.e.forEach((ei, j) => walkElement(ei, scope, j));
  };
  const walkElement = (ei: number, scope: Scope, j: number): void => {
    const e = m.movie.elements[ei]!;
    if (e.k === 'b' || e.k === 't') return;
    const path = htmlPathAt(scope.base, j);
    if (e.k === 'g' || e.t === undefined) return walkContent(e.c!, { ...scope, base: path });
    const symbol = m.movie.symbols[e.t]!;
    const clip = e.r.type === 'movieClip';
    const key = tabledKeyOf(scope, path, symbol.id, clip);
    const n = symbol.frames.length;
    let at: number;
    if (clip) {
      at = Math.min(Math.max(0, pOf(key, n)), n - 1);
      out.set(key, at);
    } else at = buttonStateFrame(buttonStateIn(s, key), n);
    const ci = symbol.frames[at]!;
    if (ci >= 0) walkContent(ci, { prefix: `${key}/`, base: '', births: symbol.births[at] });
  };
  entry.l.forEach((value, row) => {
    if (value > 0) walkContent(value - 1, rowScope(entry.b, row, prefix));
  });
  return out;
}

/** Os Movie Clips vivos de todas as telas da apresentação no tique `tick`: cada tela no quadro dela, sem importar se aparece. */
function slideClips(m: PlayerMovie, s: PlayerState, tick: number, pOf: (key: string, frames: number) => number): Map<string, number> {
  const out = new Map<string, number>();
  m.slides!.screens.forEach((screen, i) => {
    for (const [key, at] of liveClips(m, screen.scene, playerScreenFrame(m, s, i, tick), s, pOf, screenPrefix(i))) out.set(key, at);
  });
  return out;
}

const positionAt = (m: PlayerMovie, movieFrame: number): { scene: number; frame: number } => {
  let rest = Math.max(0, Math.min(Math.trunc(movieFrame), m.total - 1));
  for (let scene = 0; scene < m.lengths.length; scene++) {
    if (rest < m.lengths[scene]!) return { scene, frame: rest };
    rest -= m.lengths[scene]!;
  }
  return { scene: 0, frame: 0 };
};

// ---- O estado ----

/** O ponteiro guardado refaz o Button de cima sob ele. */
function refreshed(m: PlayerMovie, s: PlayerState): PlayerState {
  const over = s.pointer ? playerButtonAt(m, s, s.pointer) : null;
  return over === s.over ? s : { ...s, over };
}

/** A parada que entra na tela no tique `tick`: as telas dela que nunca tinham aparecido anotam o tique. O mesmo objeto se a parada é a de antes. */
function showAt(m: PlayerMovie, show: SlideShowState, stop: number, tick: number): SlideShowState {
  if (stop === show.stop) return show;
  const first = [...show.first];
  for (const i of stopOf(m, { stop }).shown) if (first[i]! < 0) first[i] = tick;
  return { stop, since: tick, first };
}

function firstShow(m: PlayerMovie, stop: number): SlideShowState {
  const shown = new Set(stopOf(m, { stop }).shown);
  return { stop, since: 0, first: m.slides!.screens.map((_, i) => (shown.has(i) ? 0 : -1)) };
}

/** O quadro (a partir de 0) da tela `i` no tique `tick`. Exportado: o som da página anda pelo mesmo quadro que o desenho. */
export function playerScreenFrame(m: PlayerMovie, s: Pick<PlayerState, 'show'>, i: number, tick: number): number {
  return slideScreenFrame(m.lengths[m.slides!.screens[i]!.scene]!, tick, s.show!.first[i]!);
}

/** Cena 0, quadro 0, tique 0, tocando, Movie Clips no quadro 0 (numa apresentação, os de todas as telas), sem ponteiro; a parada é a dos dados (slides.start; a primeira se ausente), 0 sem apresentação. */
export function initialPlayerState(m: PlayerMovie): PlayerState {
  const stop = m.slides?.start ?? 0;
  const base: PlayerState = { show: m.slides ? firstShow(m, stop) : null, scene: 0, frame: 0, stop, tick: 0, playing: true, clips: new Map(), pointer: null, over: null, down: null };
  return { ...base, clips: m.slides ? slideClips(m, base, 0, () => 0) : liveClips(m, 0, 0, base, () => 0) };
}

/**
 * Um período: a raiz anda um quadro (do último da última cena volta ao 0 da primeira); cada Movie Clip que continua vivo anda um (mod N), o que nasce começa em 0, o que sumiu sai; na virada de cena
 * todos recomeçam em 0 (scp-mc). `over` refeito com o ponteiro guardado. `playing` false: o mesmo estado.
 */
export function playerTick(m: PlayerMovie, s: PlayerState): PlayerState {
  if (!s.playing) return s;
  if (m.slides) {
    // As telas já vistas, também as escondidas, seguem em loop: o Movie Clip que continua vivo anda um (mod N) e o que nasce começa em 0.
    const tick = s.tick + 1;
    const next: PlayerState = { ...s, tick, show: showAt(m, s.show!, s.stop, tick) };
    return refreshed(m, { ...next, clips: slideClips(m, next, tick, (key, n) => (s.clips.has(key) ? (s.clips.get(key)! + 1) % n : 0)) });
  }
  let scene = s.scene;
  let frame = s.frame + 1;
  if (frame >= m.lengths[scene]!) {
    frame = 0;
    scene = (scene + 1) % m.lengths.length;
  }
  const changed = scene !== s.scene;
  const clips = liveClips(m, scene, frame, s, (key, n) => (changed || !s.clips.has(key) ? 0 : (s.clips.get(key)! + 1) % n));
  return refreshed(m, { ...s, scene, frame, tick: s.tick + 1, clips });
}

/** A API de teste: vai ao quadro do filme; `clips: 'first'` põe todo Movie Clip vivo no 0 (o estado que o Export Image mostra), 'keep' guarda os que já tocavam. */
export function playerSeek(m: PlayerMovie, s: PlayerState, movieFrame: number, clips: 'first' | 'keep'): PlayerState {
  // Numa apresentação não há quadro do filme para ir: a parada e o tique são de playerSeekSlide.
  if (m.slides) return s;
  const at = positionAt(m, movieFrame);
  const live = liveClips(m, at.scene, at.frame, s, (key) => (clips === 'first' ? 0 : (s.clips.get(key) ?? 0)));
  return refreshed(m, { ...s, scene: at.scene, frame: at.frame, tick: Math.max(0, Math.min(Math.trunc(movieFrame), m.total - 1)), clips: live });
}

/** move: pointer e over; down: down = over ?? 'outside'; up: down = null, over refeito; leave: pointer e over null (down fica até o up). */
export function playerPointer(m: PlayerMovie, s: PlayerState, e: PlayerPointerEvent): PlayerState {
  if (e.kind === 'leave') return { ...s, pointer: null, over: null };
  const moved: PlayerState = { ...s, pointer: e.at };
  const over = playerButtonAt(m, moved, e.at);
  if (e.kind === 'down') return { ...moved, over, down: over ?? 'outside' };
  if (e.kind === 'up') return { ...moved, over, down: null };
  return { ...moved, over };
}

// ---- A área de Hit ----

/**
 * O Button de cima cuja área de Hit (o quadro Hit, buttonStateFrame) tem `p` (hitsGroup com a matriz acumulada, tolerância 0); Movie Clips e Graphics entram, Buttons de dentro de Buttons não.
 * Quadro Hit vazio não reage. O que cobre o botão, o cadeado e a máscara não contam (decisão 5).
 */
export function playerButtonAt(m: PlayerMovie, s: PlayerState, p: Point): string | null {
  if (!m.slides) return buttonInScene(m, s, p, s.scene, s.frame, '', IDENTITY);
  // De cima para baixo: a tela de cima é a última das que aparecem, e cada uma leva a translação dela no palco.
  const shown = stopOf(m, s).shown;
  for (let k = shown.length - 1; k >= 0; k--) {
    const screen = m.slides.screens[shown[k]!]!;
    const found = buttonInScene(m, s, p, screen.scene, playerScreenFrame(m, s, shown[k]!, s.tick), screenPrefix(shown[k]!), screen.matrix);
    if (found) return found;
  }
  return null;
}

/** O Button de cima da cena `scene` no quadro `frame` que tem `p`; `base` leva o ponto da cena ao palco (a identidade, ou a translação da tela). */
function buttonInScene(m: PlayerMovie, s: PlayerState, p: Point, scene: number, frame: number, prefix: string, base: Matrix): string | null {
  const data = m.movie.scenes[scene]!;
  const entry = m.movie.frames[data.frames[frame]!]!;
  const inContent = (ci: number, scope: Scope, acc: Matrix): string | null => {
    if (!isDynamicContent(m, ci)) return null;
    const list = m.movie.contents[ci]!.e;
    for (let j = list.length - 1; j >= 0; j--) {
      const found = inElement(list[j]!, scope, j, acc);
      if (found) return found;
    }
    return null;
  };
  const inElement = (ei: number, scope: Scope, j: number, acc: Matrix): string | null => {
    const e = m.movie.elements[ei]!;
    if (e.k === 'b' || e.k === 't') return null;
    const path = htmlPathAt(scope.base, j);
    const own = e.m ? compose(acc, fromHtmlMatrix(e.m)) : acc;
    if (e.k === 'g' || e.t === undefined) return inContent(e.c!, { ...scope, base: path }, own);
    const symbol = m.movie.symbols[e.t]!;
    const n = symbol.frames.length;
    if (e.r.type === 'button') {
      const key = tabledKeyOf(scope, path, symbol.id, false);
      const hit = elementOf({ m, s, scope }, ei, j, 'hit');
      if (isLoopBlank(hit) || (hit.shape.edges.length === 0 && hit.elements.length === 0)) return null;
      const inverse = invert(acc);
      const local = inverse ? applyMatrix(inverse, p) : null;
      return local && hitsGroup(hit, local, 0) ? key : null;
    }
    const key = tabledKeyOf(scope, path, symbol.id, true);
    const at = Math.min(Math.max(0, s.clips.get(key) ?? 0), n - 1);
    const ci = symbol.frames[at]!;
    return ci < 0 ? null : inContent(ci, { prefix: `${key}/`, base: '', births: symbol.births[at] }, own);
  };
  for (let row = 0; row < entry.l.length; row++) {
    const value = entry.l[row]!;
    if (!data.drawn[row] || value <= 0) continue;
    const found = inContent(value - 1, rowScope(entry.b, row, prefix), base);
    if (found) return found;
  }
  return null;
}

// ---- O quadro para o pintor ----

function rolesOf(m: PlayerMovie, scene: number): readonly MaskRole[] {
  let roles = m.memo.roles[scene];
  if (!roles) {
    roles = m.movie.scenes[scene]!.roles.map((r): MaskRole => (r === -2 ? { kind: 'hidden' } : r >= 0 ? { kind: 'clipped', mask: r } : { kind: 'plain' }));
    m.memo.roles[scene] = roles;
  }
  return roles;
}

/** A parada do estado (o índice fica dentro das paradas, mesmo com um estado montado à mão). */
function stopOf(m: PlayerMovie, s: Pick<PlayerState, 'stop'>): PlayerSlides['stops'][number] {
  const stops = m.slides!.stops;
  return stops[Math.min(Math.max(0, s.stop), stops.length - 1)]!;
}

/**
 * O quadro `frame` da cena `scene` para o pintor: as linhas da cena com os Movie Clips no quadro do estado e os Buttons no estado deles; os cortes por shownClip das máscaras montadas (o
 * conteúdo da máscara que só corta vem do mesmo quadro). Um quadro sem Movie Clip nem Button é montado uma vez. `prefix` abre as chaves dos clipes (numa apresentação, o da tela).
 */
function frameOf(m: PlayerMovie, s: PlayerState, scene: number, frame: number, prefix: string): ExportFrame {
  const data = m.movie.scenes[scene]!;
  const index = data.frames[frame]!;
  const entry = m.movie.frames[index]!;
  const dynamic = entry.l.some((v) => v > 0 && isDynamicContent(m, v - 1));
  const memoKey = `${scene}:${index}`;
  if (!dynamic) {
    const hit = m.memo.frames.get(memoKey);
    if (hit) return hit;
  }
  const shown = (row: number): FrameContent | TweenFrame | null => {
    const value = entry.l[row]!;
    if (value === 0) return null;
    if (value < 0) return tweenOf(m, -value - 1);
    return contentOf({ m, s, scope: rowScope(entry.b, row, prefix) }, value - 1);
  };
  const layers = data.drawn.map((drawn, row) => (drawn ? shown(row) : null));
  const roles = rolesOf(m, scene);
  const clips = new Map<number, MaskClip | null>();
  for (const role of roles) if (role.kind === 'clipped' && !clips.has(role.mask)) clips.set(role.mask, shownClip(shown(role.mask)));
  const result: ExportFrame = { layers, roles, clips };
  if (!dynamic) m.memo.frames.set(memoKey, result);
  return result;
}

/** O quadro para o pintor de um filme sem apresentação: a cena e o quadro do estado. */
export function playerFrame(m: PlayerMovie, s: PlayerState): ExportFrame {
  return frameOf(m, s, s.scene, s.frame, '');
}

// ---- A apresentação ----

/**
 * O comando muda a parada (slideGo) e refaz o Button sob o ponteiro; o tique e os clipes ficam (todas as telas seguem tocando). O mesmo objeto se a parada não muda (avançar no último, voltar
 * no primeiro) ou se o filme não é uma apresentação.
 */
export function playerSlide(m: PlayerMovie, s: PlayerState, command: SlideCommand): PlayerState {
  if (!m.slides) return s;
  const stop = slideGo(s.stop, m.slides.stops.length, command);
  return stop === s.stop ? s : refreshed(m, { ...s, stop });
}

/**
 * O botão principal solto: o `up` do ponteiro e, se o aperto não começou sobre um Button que reage (`down` 'outside'), o slide seguinte. O aperto sobre um Button deixa o slide onde está: o
 * Button faz o que fazia. Sem aperto registrado (`down` null), nada avança.
 */
export function playerClick(m: PlayerMovie, s: PlayerState, at: Point): PlayerState {
  const released = playerPointer(m, s, { kind: 'up', at });
  return s.down === 'outside' ? playerSlide(m, released, 'next') : released;
}

/**
 * O slide da parada no tique do estado: por tela que aparece, de baixo para cima, o ExportFrame dela (a mesma montagem de playerFrame, com as chaves dos clipes da tela e a cadeia de translações
 * dela para o bitmap sem suavização) e a translação dela no palco. Sem apresentação, nenhuma tela.
 */
export function playerSlideFrame(m: PlayerMovie, s: PlayerState): SlideExportFrame {
  if (!m.slides) return { screens: [] };
  const screens = stopOf(m, s).shown.map((i): SlideScreenFrame => {
    const screen = m.slides!.screens[i]!;
    const frame = frameOf(m, s, screen.scene, playerScreenFrame(m, s, i, s.tick), screenPrefix(i));
    return { frame: { ...frame, screens: screen.chain }, matrix: screen.matrix };
  });
  return { screens };
}

/**
 * A API de teste: a parada e o tique dados (a parada dentro das que existem). `clips: 'first'` põe todo Movie Clip de todas as telas no 0 (o estado de slideExportFrame); 'keep' guarda os que
 * já tocavam. Sem apresentação, o mesmo estado.
 */
export function playerSeekSlide(m: PlayerMovie, s: PlayerState, stop: number, tick: number, clips: 'first' | 'keep'): PlayerState {
  if (!m.slides) return s;
  const at = Math.min(Math.max(0, Math.trunc(stop)), m.slides.stops.length - 1);
  const t = Math.max(0, Math.trunc(tick));
  // Todas as telas como vistas desde o começo: o quadro de cada uma é o tique mod os quadros dela, o mesmo de slideExportFrame.
  const next: PlayerState = { ...s, stop: at, tick: t, show: { stop: at, since: t, first: m.slides.screens.map(() => 0) } };
  const live = slideClips(m, next, t, (key) => (clips === 'first' ? 0 : (s.clips.get(key) ?? 0)));
  return refreshed(m, { ...next, clips: live });
}
