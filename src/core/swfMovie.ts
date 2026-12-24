// O que vai para o SWF, sem bytes: o documento vira um SwfMovie (definições + lista de exibição por quadro, com posições estáveis). A regra do
// O original: uma forma por corrida de camadas seguidas, Graphic posto na timeline de fora, Movie Clip como sprite,
// Button como botão, Classic Tween como a mesma instância andando, Shape Tween como morph com ratio, máscara como clip, Guide fora. Puro e imutável.

import { compose, IDENTITY, type Matrix } from './affine';
import type { BlendMode } from './blend';
import { composeColorTransforms, colorTransformOf, isIdentityTransform, type ColorTransform } from './colorEffect';
import { keyframeAt, timelineFrameCount, type Doc, type FontItem, type FrameContent, type FrameElement, type InstanceRef, type SymbolItem, type Timeline } from './document';
import type { FileInfo } from './fileInfo';
import type { Filter } from './filters';
import type { Box, Segment } from './geometry';
import type { Gradient } from './gradient';
import { bitmapQuad } from './bitmap';
import { bakeElement, isEmptyInstance, isLoopBlank } from './group';
import { guideLayerOf } from './guidePath';
import { convertHatchDocument } from './hatchConvert';
import { isFolder } from './layers';
import { buttonStateFrame, classicMiddleAt, shownLayerAt, shownSymbolFrame, symbolFrameCount, type ButtonState } from './looping';
import { maskClipAt, isTweenPart } from './mask';
import type { PlayerVersion, ScriptVersion } from './publish';
import { planSwfSound, soundCarriers, type SwfMovieSound, type SwfSoundSettings } from './swfSoundPlan';
import { emptyShape, type BitmapFill, type CapType, type JoinType, type Shape } from './shape';
import { isTweenFrame, pairTween, tweenFraction, tweenFrameShape, tweenSources, tweenState } from './shapeTween';
import { definitionKey, swfMorphOf, swfStyleGroups } from './swfShape';
import type { FontEnvironment } from './text/fonts';
import { withoutVideos } from './embeddedVideo';
import { swfFontsOf } from './text/swfFont';
import { swfTextOf, type SwfFontUse } from './text/swfText';

/** Posição estrutural de um item, estável entre quadros. */
export type SwfSlot = readonly number[];
export const slotKey = (s: SwfSlot): string => s.join('.');

/** O que pinta um morph: cor ou degradê (bitmap só pinta formas paradas). */
export type SwfPaint =
  | { readonly kind: 'solid'; readonly color: string }
  | { readonly kind: 'gradient'; readonly gradient: Gradient; readonly matrix: Matrix };
export type SwfFill =
  | SwfPaint
  /**
   * Preenchimento de bitmap: recortado (0x41, 0x43 sem suavização) como o de um bitmap solto no palco, ou `repeat` (0x40, 0x42 sem suavização) como o da forma preenchida
   * com um bitmap; `character` null = o id 65535 (o vazio que abre cada grupo); matriz em px (bitmap → nível).
   */
  | { readonly kind: 'bitmap'; readonly character: string | null; readonly matrix: Matrix; readonly smoothing: boolean; readonly repeat?: true };
export interface SwfLine {
  /** px; Hairline = 0,05 (1 twip). */
  readonly width: number;
  readonly paint: SwfFill;
  readonly cap: CapType;
  readonly join: JoinType;
  readonly miter: number;
  readonly noHScale: boolean;
  readonly noVScale: boolean;
  readonly hinting: boolean;
}
export type SwfMorphLine = SwfLine & { readonly paint: SwfPaint };
/** Índices 1-based nas listas do grupo; 0 = nada. fill0 = lado esquerdo e fill1 = lado direito no sentido a→b, y para baixo. */
export interface SwfEdge {
  readonly seg: Segment;
  readonly fill0: number;
  readonly fill1: number;
  readonly line: number;
}
/** Um grupo de estilos (NewStyles): uma forma do documento; desenhado por cima dos anteriores do mesmo personagem. */
export interface SwfStyleGroup {
  readonly fills: readonly SwfFill[];
  readonly lines: readonly SwfLine[];
  readonly edges: readonly SwfEdge[];
}
export interface SwfShapeDef {
  readonly kind: 'shape';
  readonly groups: readonly SwfStyleGroup[];
}
export interface SwfMorphPath {
  readonly start: readonly Segment[];
  readonly end: readonly Segment[];
  readonly fill?: readonly [SwfPaint, SwfPaint];
  readonly line?: readonly [SwfMorphLine, SwfMorphLine];
}
export interface SwfMorphDef {
  readonly kind: 'morph';
  readonly paths: readonly SwfMorphPath[];
}
export interface SwfSpriteDef {
  readonly kind: 'sprite';
  readonly frames: readonly SwfFrame[];
}
export interface SwfButtonRecord {
  readonly states: readonly ButtonState[];
  readonly character: string;
  readonly slot: SwfSlot;
  readonly matrix: Matrix;
  readonly cxform?: ColorTransform;
  readonly filters?: readonly Filter[];
  readonly blend?: Exclude<BlendMode, 'normal'>;
}
export interface SwfButtonDef {
  readonly kind: 'button';
  readonly trackAsMenu: boolean;
  readonly records: readonly SwfButtonRecord[];
}
/** Um bitmap da Library (chave `bitmap:<mediaId>`); os bytes vêm de quem monta o arquivo (swfBitmapPlan). */
export interface SwfBitmapDef {
  readonly kind: 'bitmap';
  readonly mediaId: string;
}
/** Um glifo da fonte do SWF. `contours`: laços fechados em unidades da DefineFont3 (20480 por em), y para baixo, na ordem e no sentido da fonte. */
export interface SwfGlyph {
  /** A unidade UTF-16 (o emoji são duas). */
  readonly code: number;
  readonly contours: readonly (readonly Segment[])[];
  /** Unidades da DefineFont3 (só vai com layout). */
  readonly advance: number;
}
/** A zona de um glifo (DefineFontAlignZones): [coordenada, faixa] de cada eixo; null = o eixo sem zona (máscara desligada). */
export interface SwfAlignZone {
  readonly x: readonly [number, number] | null;
  readonly y: readonly [number, number] | null;
}
export interface SwfFontDef {
  readonly kind: 'font';
  /** "Arial", "Arial_12pt_st", "_sans", "MS PGothic". */
  readonly name: string;
  readonly bold: boolean;
  readonly italic: boolean;
  /** Bitmap text. */
  readonly smallText: boolean;
  /** 1 = Latin, como o original grava. */
  readonly language: number;
  /** Ordem crescente de código, sem repetir; [] na de dispositivo e na só de Dynamic/Input sem embutidos. */
  readonly glyphs: readonly SwfGlyph[];
  /** null = sem o bloco de layout (nenhum DefineEditText desenha por contornos com ela). Kerning: [esquerdo, direito, valor] por código. */
  readonly layout: { readonly ascent: number; readonly descent: number; readonly leading: number; readonly kerning: readonly (readonly [left: number, right: number, value: number])[] } | null;
  /** Uma por glifo, na ordem de `glyphs`. */
  readonly zones: readonly SwfAlignZone[];
  /** DefineFontName: o nome completo e os direitos; null sem glifos. */
  readonly copyright: { readonly name: string; readonly text: string } | null;
}
/** Um registro do DefineText: `font` é a chave da SwfFontDef; x e y em twips só quando mudam (como o original grava). */
export interface SwfTextRecord {
  readonly font: string;
  /** #rrggbb ou #rrggbbaa. */
  readonly color: string;
  readonly x?: number;
  readonly y?: number;
  /** Twips. */
  readonly height: number;
  /** O índice no DefineText sai da posição do código em `SwfFontDef.glyphs` (o escritor resolve). */
  readonly glyphs: readonly { readonly code: number; readonly advance: number }[];
}
export interface SwfCsm {
  readonly gridFit: 0 | 1 | 2;
  readonly thickness: number;
  readonly sharpness: number;
}
export interface SwfTextDef {
  readonly kind: 'text';
  /** px. */
  readonly bounds: Box;
  /** px: o DefineText traz a sua (o tx é a esquerda da área). */
  readonly matrix: Matrix;
  /** DefineText2. */
  readonly alpha: boolean;
  readonly records: readonly SwfTextRecord[];
  readonly csm?: SwfCsm;
}
export interface SwfEditTextDef {
  readonly kind: 'editText';
  /** px: a caixa do campo (2 px além da área), nas coordenadas do campo. */
  readonly bounds: Box;
  /** Chave da SwfFontDef. */
  readonly font: string;
  /** Twips. */
  readonly height: number;
  /** #rrggbbaa. */
  readonly color: string;
  readonly wordWrap: boolean;
  readonly multiline: boolean;
  readonly password: boolean;
  readonly readOnly: boolean;
  readonly noSelect: boolean;
  readonly border: boolean;
  readonly wasStatic: boolean;
  readonly useOutlines: boolean;
  readonly maxLength?: number;
  readonly layout: { readonly align: 0 | 1 | 2 | 3; readonly leftMargin: number; readonly rightMargin: number; readonly indent: number; readonly leading: number };
  /** '' com ActionScript 3.0. */
  readonly variableName: string;
  readonly html: string;
  readonly csm?: SwfCsm;
}
export type SwfDefinition = SwfShapeDef | SwfMorphDef | SwfSpriteDef | SwfButtonDef | SwfBitmapDef | SwfFontDef | SwfTextDef | SwfEditTextDef;

export interface SwfPlacement {
  readonly slot: SwfSlot;
  /** Chave estrutural da definição em SwfMovie.definitions (a mesma geometria e estilos → a mesma chave). */
  readonly character: string;
  /** Personagem → palco (ou → timeline do sprite), em px. */
  readonly matrix: Matrix;
  readonly cxform?: ColorTransform;
  /** 0–65535, só morph. */
  readonly ratio?: number;
  /** Clip de máscara: corta os itens cujo slot começa com `prefix` e cujo componente seguinte está em [from, to]. */
  readonly clips?: { readonly prefix: SwfSlot; readonly from: number; readonly to: number };
  readonly filters?: readonly Filter[];
  readonly blend?: Exclude<BlendMode, 'normal'>;
  /** Cache as bitmap ligado (Movie Clip e Button, Player ≥ 8). */
  readonly cache?: true;
  /** O nome da instância do campo de texto (PlaceObject2 `name`); ausente = sem nome. */
  readonly name?: string;
}
/** De baixo para cima. */
export interface SwfFrame {
  readonly placements: readonly SwfPlacement[];
  readonly label?: { readonly name: string; readonly anchor: boolean };
}
export interface SwfMovie {
  readonly width: number;
  readonly height: number;
  readonly frameRate: number;
  readonly background: string;
  /** As cenas na ordem do documento e o quadro de começo de cada uma no filme (a partir de 0). */
  readonly scenes: readonly { readonly name: string; readonly start: number }[];
  /** Raiz: os quadros de todas as cenas em sequência (cada cena max(1, timelineFrameCount)). */
  readonly frames: readonly SwfFrame[];
  readonly definitions: ReadonlyMap<string, SwfDefinition>;
  /** O File Info do documento (ausente sem File Info); vai na XMP da tag Metadata. */
  readonly fileInfo?: FileInfo;
  /** Ausente = o filme não leva som. */
  readonly sound?: SwfMovieSound;
}
export interface SwfBuildOptions {
  /** As escolhas de som das Publish Settings; ausente = o filme sai mudo (a captura de um quadro, as faces de dispositivo). */
  readonly sound?: SwfSoundSettings;
  readonly includeHiddenLayers: boolean;
  /** Player: abaixo de 8 os filtros e o Blending não vão (decisão 5). */
  readonly player: PlayerVersion;
  /** O ambiente de fontes (layout, contornos, embutidas). Obrigatório quando o documento tem texto: sem ele, buildSwfMovie lança. */
  readonly fonts?: FontEnvironment;
  /** A versão do ActionScript (o Var só vai no 1 e no 2). Ausente = 3 (o de fábrica). */
  readonly script?: ScriptVersion;
}

const compareSlots = (a: SwfSlot, b: SwfSlot): number => {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i]! - b[i]!;
  return a.length - b.length;
};

/** As profundidades de uma timeline (raiz ou sprite): o posto de cada slot que aparece em algum quadro, na ordem lexicográfica, + 1. */
export function assignDepths(frames: readonly SwfFrame[]): ReadonlyMap<string, number> {
  const slots = new Map<string, SwfSlot>();
  for (const f of frames) for (const p of f.placements) slots.set(slotKey(p.slot), p.slot);
  const sorted = [...slots.values()].sort(compareSlots);
  return new Map(sorted.map((s, i) => [slotKey(s), i + 1]));
}

const covers = (clip: NonNullable<SwfPlacement['clips']>, slot: SwfSlot): boolean => {
  if (slot.length <= clip.prefix.length) return false;
  for (let i = 0; i < clip.prefix.length; i++) if (slot[i] !== clip.prefix[i]) return false;
  const k = slot[clip.prefix.length]!;
  return k >= clip.from && k <= clip.to;
};

/** O clipDepth de cada clip: a maior profundidade entre os slots que ele cobre (em qualquer quadro); sem nenhum, a do próprio clip. */
export function clipDepths(frames: readonly SwfFrame[], depths: ReadonlyMap<string, number>): ReadonlyMap<string, number> {
  const out = new Map<string, number>();
  for (const f of frames) {
    for (const p of f.placements) {
      if (!p.clips) continue;
      const key = slotKey(p.slot);
      let max = out.get(key) ?? depths.get(key)!;
      for (const q of f.placements) if (covers(p.clips, q.slot)) max = Math.max(max, depths.get(slotKey(q.slot))!);
      out.set(key, max);
    }
  }
  return out;
}

/** Um filme de um quadro só com a lista de exibição do quadro `frame` (a partir de 0): a captura do Ruffle no swf-check. */
export function swfSnapshot(movie: SwfMovie, frame: number): SwfMovie {
  const at = Math.max(0, Math.min(frame, movie.frames.length - 1));
  // O quadro é de uma cena só; a tag de cenas do filme de um quadro tem essa cena em 0.
  const scene = [...movie.scenes].reverse().find((s) => s.start <= at) ?? movie.scenes[0];
  const { sound: _sound, ...silent } = movie;
  return { ...silent, scenes: [{ name: scene?.name ?? 'Scene 1', start: 0 }], frames: [movie.frames[at] ?? { placements: [] }] };
}

/** A caixa de todos os quadros de cada sprite de mais de um quadro, levada pela matriz e aumentada de 2 px (a área que depende do tempo). */
export function timeDependentAreas(movie: SwfMovie, frame: number): readonly Box[] {
  const f = movie.frames[frame];
  if (!f) return [];
  const boxes: Box[] = [];
  for (const p of f.placements) {
    const def = movie.definitions.get(p.character);
    // Um sprite de um quadro só não muda com o tempo: o desenho dele conta.
    if (def?.kind !== 'sprite' || def.frames.length < 2) continue;
    let box: Box | null = null;
    const grow = (b: Box | null): void => {
      if (b) box = box ? { minX: Math.min(box.minX, b.minX), minY: Math.min(box.minY, b.minY), maxX: Math.max(box.maxX, b.maxX), maxY: Math.max(box.maxY, b.maxY) } : b;
    };
    for (const sf of def.frames) for (const q of sf.placements) grow(placementBox(movie, q, p.matrix));
    if (box) {
      const b: Box = box;
      boxes.push({ minX: b.minX - 2, minY: b.minY - 2, maxX: b.maxX + 2, maxY: b.maxY + 2 });
    }
  }
  return boxes;
}

function placementBox(movie: SwfMovie, p: SwfPlacement, outer: Matrix): Box | null {
  const def = movie.definitions.get(p.character);
  const m = compose(outer, p.matrix);
  const pts: [number, number][] = [];
  const add = (x: number, y: number): void => void pts.push([m.a * x + m.c * y + m.tx, m.b * x + m.d * y + m.ty]);
  if (def?.kind === 'shape') for (const g of def.groups) for (const e of g.edges) [e.seg.a, e.seg.c, e.seg.b].forEach((q) => add(q[0], q[1]));
  else if (def?.kind === 'morph') for (const path of def.paths) for (const s of path.start) [s.a, s.c, s.b].forEach((q) => add(q[0], q[1]));
  else if (def?.kind === 'text' || def?.kind === 'editText') [[def.bounds.minX, def.bounds.minY], [def.bounds.maxX, def.bounds.minY], [def.bounds.maxX, def.bounds.maxY], [def.bounds.minX, def.bounds.maxY]].forEach((q) => add(q[0]!, q[1]!));
  else if (def?.kind === 'sprite') {
    let box: Box | null = null;
    for (const f of def.frames) for (const q of f.placements) {
      const b = placementBox(movie, q, m);
      if (b) box = box ? { minX: Math.min(box.minX, b.minX), minY: Math.min(box.minY, b.minY), maxX: Math.max(box.maxX, b.maxX), maxY: Math.max(box.maxY, b.maxY) } : b;
    }
    return box;
  }
  if (!pts.length) return null;
  return { minX: Math.min(...pts.map((q) => q[0])), minY: Math.min(...pts.map((q) => q[1])), maxX: Math.max(...pts.map((q) => q[0])), maxY: Math.max(...pts.map((q) => q[1])) };
}

// ---------- A construção ----------

interface Ctx {
  readonly library: readonly SymbolItem[];
  readonly opts: SwfBuildOptions;
  readonly definitions: Map<string, SwfDefinition>;
  readonly sprites: Map<string, string>;
  readonly buttons: Map<string, string>;
  /** Allow smoothing de cada bitmap da Library (pelo id da mídia). */
  readonly smoothing: ReadonlyMap<string, boolean>;
  /** O elemento que anda num quadro do meio de um Classic Tween e a transformação de cor exata dele (Middle.placed). */
  exact: { readonly element: FrameElement; readonly transform: ColorTransform } | null;
  /** O tempo do keyframe que se emite (quadro menos o começo dele): o Looping dos Graphic de dentro. */
  time: number;
  /** O que cada campo de texto pede das fontes (a união vira as DefineFont3 no fim) e os símbolos de fonte da Library. */
  readonly fontUses: SwfFontUse[];
  readonly fontItems: readonly FontItem[];
  /** A instância sem desenho que vai ao filme pelo som (soundCarriers); null = filme sem som. */
  readonly carries: ReturnType<typeof soundCarriers> | null;
}

/** Onde o conteúdo está: a base do slot, a matriz e o efeito acumulados dos Graphic de fora, e a corrida de formas aberta. */
interface Level {
  base: number[];
  readonly matrix: Matrix;
  readonly cxform: ColorTransform | null;
  readonly inInstance: boolean;
  run: { slot: SwfSlot; groups: SwfStyleGroup[] } | null;
  readonly out: SwfPlacement[];
}

const cxOrUndefined = (c: ColorTransform | null): { cxform?: ColorTransform } => (c && !isIdentityTransform(c) ? { cxform: c } : {});
const instanceFilters = (e: FrameElement, ctx: Ctx): { filters?: readonly Filter[]; blend?: Exclude<BlendMode, 'normal'>; cache?: true } => {
  if (ctx.opts.player < 8 || !e.instance) return {};
  const filters = e.instance.filters?.filter((f) => f.enabled);
  // A marca de cache só vai em Movie Clip e Button (Graphic vira forma e nem passa por aqui; a guarda fica explícita). Abaixo do Player 8 não vai, como os filtros.
  const cache = e.instance.cacheAsBitmap && e.instance.type !== 'graphic';
  return { ...(filters?.length ? { filters } : {}), ...(e.instance.blendMode ? { blend: e.instance.blendMode } : {}), ...(cache ? { cache: true as const } : {}) };
};

function register(ctx: Ctx, key: string, def: SwfDefinition): string {
  if (!ctx.definitions.has(key)) ctx.definitions.set(key, def);
  return key;
}

function flush(lv: Level, ctx: Ctx): void {
  const run = lv.run;
  if (!run) return;
  lv.run = null;
  if (!run.groups.length) return;
  const def: SwfDefinition = { kind: 'shape', groups: run.groups };
  lv.out.push({ slot: run.slot, character: register(ctx, definitionKey(def), def), matrix: lv.matrix, ...cxOrUndefined(lv.cxform) });
}

/** O preenchimento de bitmap de uma forma como o SWF o grava: o bitmap da Library definido antes da forma e o estilo repetido (ou recortado, se o preenchimento é); sem o item, o transparente de antes. */
function shapeBitmapFill(b: BitmapFill, ctx: Ctx): SwfFill | null {
  if (!ctx.smoothing.has(b.mediaId)) return null;
  const key = `bitmap:${b.mediaId}`;
  register(ctx, key, { kind: 'bitmap', mediaId: b.mediaId });
  return { kind: 'bitmap', character: key, matrix: b.matrix, smoothing: ctx.smoothing.get(b.mediaId)!, ...(b.clipped ? {} : { repeat: true as const }) };
}

function addShape(lv: Level, shape: Shape, segment: number, ctx: Ctx): void {
  const groups = swfStyleGroups(shape, { inInstance: lv.inInstance, bitmap: (b) => shapeBitmapFill(b, ctx) });
  if (!groups.length) return;
  if (!lv.run) lv.run = { slot: [...lv.base, segment], groups: [] };
  lv.run.groups.push(...groups);
}

function ensureSprite(ctx: Ctx, item: SymbolItem): string {
  const hit = ctx.sprites.get(item.id);
  if (hit) return hit;
  const frames = buildTimeline(ctx, item.timeline, symbolFrameCount(item), false);
  const key = `sprite:${item.id}`;
  ctx.sprites.set(item.id, key);
  ctx.definitions.set(key, { kind: 'sprite', frames });
  return key;
}

function ensureButton(ctx: Ctx, item: SymbolItem, trackAsMenu: boolean): string {
  const key = `button:${item.id}:${trackAsMenu ? 'menu' : 'button'}`;
  if (ctx.buttons.has(key)) return key;
  ctx.buttons.set(key, key);
  const n = symbolFrameCount(item);
  const records: { states: ButtonState[]; placement: SwfPlacement }[] = [];
  for (const state of ['up', 'over', 'down', 'hit'] as const) {
    const frame = buildFrame(ctx, item.timeline, buttonStateFrame(state, n), false);
    for (const placement of frame.placements) {
      const sig = JSON.stringify([placement.slot, placement.character, placement.matrix, placement.cxform, placement.filters, placement.blend]);
      const same = records.find((r) => JSON.stringify([r.placement.slot, r.placement.character, r.placement.matrix, r.placement.cxform, r.placement.filters, r.placement.blend]) === sig);
      if (same) same.states.push(state);
      else records.push({ states: [state], placement });
    }
  }
  records.sort((a, b) => compareSlots(a.placement.slot, b.placement.slot));
  const def: SwfButtonDef = {
    kind: 'button',
    trackAsMenu,
    records: records.map((r) => ({ states: r.states, character: r.placement.character, slot: r.placement.slot, matrix: r.placement.matrix, ...cxOrUndefined(r.placement.cxform ?? null), ...(r.placement.filters ? { filters: r.placement.filters } : {}), ...(r.placement.blend ? { blend: r.placement.blend } : {}) })),
  };
  ctx.definitions.set(key, def);
  return key;
}

/** Os oito números do efeito como o SWF do original os grava: igual ao palco, menos o Tint, cujo multiplicador é cortado (40% → 153, não 154; swf-static). */
function swfEffectOf(effect: NonNullable<InstanceRef['colorEffect']>): ColorTransform {
  const t = colorTransformOf(effect);
  if (effect.style !== 'tint') return t;
  const m = Math.floor((256 * (100 - effect.percent)) / 100);
  return { mult: [m, m, m, t.mult[3]], add: t.add };
}

function emitInstance(e: FrameElement, lv: Level, ctx: Ctx, slotTail: readonly number[]): void {
  const ref = e.instance!;
  const item = ctx.library.find((s) => s.id === ref.symbolId);
  if (!item) return;
  flush(lv, ctx);
  const matrix = e.matrix ? compose(lv.matrix, e.matrix) : lv.matrix;
  const exact = ctx.exact && ctx.exact.element === e ? ctx.exact.transform : null;
  const effect = exact ?? (ref.colorEffect ? swfEffectOf(ref.colorEffect) : null);
  const cxform = effect ? (lv.cxform ? composeColorTransforms(lv.cxform, effect) : effect) : lv.cxform;
  const slot = [...lv.base, ...slotTail];
  if (ref.type === 'graphic') {
    // Graphic não existe no SWF: o quadro que ele mostra vai direto, com a matriz e o efeito compostos (nada de dentro funde com a corrida de fora).
    // O conteúdo vem da timeline do símbolo no quadro que o Looping mostra (com os tweens, as máscaras e os Graphic de dentro dele), não do instantâneo do keyframe.
    const shownFrame = shownSymbolFrame(ref, symbolFrameCount(item), ctx.time);
    if (shownFrame === null) return;
    const inner: Level = { base: slot, matrix, cxform, inInstance: true, run: null, out: lv.out };
    const outerTime = ctx.time;
    emitTimeline(ctx, item.timeline, shownFrame, inner, false);
    ctx.time = outerTime;
    flush(inner, ctx);
    return;
  }
  const character = ref.type === 'button' ? ensureButton(ctx, item, ref.tracking === 'menuItem') : ensureSprite(ctx, item);
  lv.out.push({ slot, character, matrix, ...cxOrUndefined(cxform), ...instanceFilters(e, ctx) });
}

/** Grupo ou Drawing Object: a matriz vai para a geometria (o traço não escala) e os de dentro seguem a mesma regra. */
function emitGroup(e: FrameElement, lv: Level, ctx: Ctx, seg: number, path: readonly number[]): void {
  const baked = bakeElement(e);
  addShape(lv, baked.shape, seg, ctx);
  baked.elements.forEach((c, i) => emitElement(c, lv, ctx, seg, [...path, i]));
}

/** Um bitmap vira, na corrida de formas, um grupo de estilos com o quadrilátero da caixa e um preenchimento recortado (o vazio 65535 abre o grupo). */
function addBitmap(e: FrameElement, lv: Level, ctx: Ctx, seg: number): void {
  const ref = e.bitmap!;
  const quad = bitmapQuad(e)!;
  const matrix = e.matrix ?? IDENTITY;
  const smoothing = ctx.smoothing.get(ref.mediaId) ?? false;
  const key = `bitmap:${ref.mediaId}`;
  register(ctx, key, { kind: 'bitmap', mediaId: ref.mediaId });
  // O sentido TL, TR, BR, BL deixa o preenchimento à direita (y para baixo); uma matriz que inverte a caixa o põe à esquerda.
  let area = 0;
  for (let i = 0; i < 4; i++) area += quad[i]![0] * quad[(i + 1) % 4]![1] - quad[(i + 1) % 4]![0] * quad[i]![1];
  const edges: SwfEdge[] = quad.map((a, i) => {
    const b = quad[(i + 1) % 4]!;
    return { seg: { a, c: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], b, line: true }, fill0: area < 0 ? 2 : 0, fill1: area < 0 ? 0 : 2, line: 0 };
  });
  const group: SwfStyleGroup = {
    fills: [
      { kind: 'bitmap', character: null, matrix: IDENTITY, smoothing },
      { kind: 'bitmap', character: key, matrix, smoothing },
    ],
    lines: [],
    edges,
  };
  if (!lv.run) lv.run = { slot: [...lv.base, seg], groups: [] };
  lv.run.groups.push(group);
}

/** Um campo de texto é uma colocação com slot próprio (quebra a corrida de formas, como a instância); a definição é a mesma para o mesmo texto em outra cena. */
function emitText(e: FrameElement, lv: Level, ctx: Ctx, slotTail: readonly number[]): void {
  const env = ctx.opts.fonts;
  if (!env) throw new Error('buildSwfMovie: o documento tem texto e faltam as fontes (opts.fonts)');
  flush(lv, ctx);
  const { def, fonts } = swfTextOf(e, env, ctx.opts.script ?? 3, ctx.fontItems);
  ctx.fontUses.push(...fonts);
  const key = 't:' + JSON.stringify(def);
  register(ctx, key, def);
  const matrix = e.matrix ? compose(lv.matrix, e.matrix) : lv.matrix;
  const filters = ctx.opts.player >= 8 ? e.text!.filters?.filter((f) => f.enabled) : undefined;
  lv.out.push({ slot: [...lv.base, ...slotTail], character: key, matrix, ...cxOrUndefined(lv.cxform), ...(filters?.length ? { filters } : {}), ...(e.text!.name !== '' ? { name: e.text!.name } : {}) });
}

/** `seg` é o número do segmento do nível (o da corrida de formas que o elemento abre) e `path` o caminho de índices dentro de grupos (o slot de uma instância). */
function emitElement(e: FrameElement, lv: Level, ctx: Ctx, seg: number, path: readonly number[]): void {
  if (isLoopBlank(e) || (isEmptyInstance(e) && !ctx.carries?.(e.instance!.symbolId, e.instance!.type))) return;
  if (e.text) emitText(e, lv, ctx, [seg, ...path]);
  else if (e.bitmap) addBitmap(e, lv, ctx, seg);
  else if (e.instance) emitInstance(e, lv, ctx, [seg, ...path]);
  else emitGroup(e, lv, ctx, seg, path);
}

function emitContent(content: FrameContent, lv: Level, ctx: Ctx): void {
  if (content.shape.edges.length) addShape(lv, content.shape, 0, ctx);
  // Segmentos: o desenho solto e os grupos até a primeira instância são o 0; cada instância, índice + 1; os grupos depois de uma instância, o índice do primeiro + 1.
  let afterInstance = false;
  content.elements.forEach((e, idx) => {
    if (e.instance || e.text) {
      emitElement(e, lv, ctx, idx + 1, []);
      afterInstance = true;
    } else emitElement(e, lv, ctx, afterInstance ? idx + 1 : 0, []);
  });
}

/** A ordem de desenho das linhas (de baixo para cima), com cada máscara logo antes das mascaradas dela. */
function drawOrder(t: Timeline): { index: number; role: 'plain' | 'mask'; masked: number[] }[] {
  const out: { index: number; role: 'plain' | 'mask'; masked: number[] }[] = [];
  const maskOf = (i: number): number => {
    const l = t.layers[i]!;
    return l.layerType === 'masked' ? t.layers.findIndex((x) => x.id === l.parentId && x.layerType === 'mask') : -1;
  };
  for (let i = t.layers.length - 1; i >= 0; i--) {
    const l = t.layers[i]!;
    if (isFolder(l) || l.layerType === 'guide') continue;
    if (l.layerType === 'masked' && maskOf(i) >= 0) continue;
    if (l.layerType === 'mask') {
      const masked = t.layers.map((_x, k) => k).filter((k) => maskOf(k) === i).sort((a, b) => b - a);
      out.push({ index: i, role: 'mask', masked });
    } else out.push({ index: i, role: 'plain', masked: [] });
  }
  return out;
}

/**
 * O quadro `frame` da timeline `t` no nível `lv` (a base do slot, a matriz e o efeito de fora: a raiz, um sprite ou um Graphic de dentro de outro nível); as colocações vão
 * para `lv.out`, de baixo para cima. Devolve o rótulo do quadro.
 */
function emitTimeline(ctx: Ctx, t: Timeline, frame: number, lv: Level, isRoot: boolean): SwfFrame['label'] {
  const out = lv.out;
  const prefix = lv.base;
  let pos = 0;
  let label: SwfFrame['label'];
  const layerContent = (index: number): void => {
    const layer = t.layers[index]!;
    lv.base = [...prefix, pos];
    const k = keyframeAt(layer, frame);
    if (!k) return;
    // O tempo do keyframe (quadro menos o começo dele) é o que o Looping de um Graphic de dentro conta.
    ctx.time = frame - k.start;
    if (!label && isRoot && k.label && k.start === frame && k.label.type !== 'comment') label = { name: k.label.name, anchor: k.label.type === 'anchor' };
    const ki = layer.keyframes.indexOf(k);
    if (k.tween === 'shape' && tweenState(layer, ki) === 'shape') {
      flush(lv, ctx);
      const next = layer.keyframes[ki + 1]!;
      const def = swfMorphOf(pairTween(tweenSources(k), tweenSources(next), k.hints ?? []));
      const ratio = frame === k.start ? 0 : Math.round(tweenFraction(k, frame) * 65535);
      out.push({ slot: [...prefix, pos, 0], character: register(ctx, definitionKey(def), def), matrix: lv.matrix, ...cxOrUndefined(lv.cxform), ratio });
      return;
    }
    const guide = guideLayerOf(t, index);
    // Quadro do meio do Classic Tween: o mesmo personagem andando, com a transformação de cor exata (o original a grava no PlaceObject, não nas cores da forma).
    const mid = k.tween === 'classic' && frame > k.start ? classicMiddleAt(layer, frame, ctx.library, guide) : undefined;
    if (mid?.placed) {
      ctx.exact = { element: mid.placed.elements[0]!, transform: mid.placed.transform };
      emitContent({ shape: emptyShape(), elements: mid.placed.elements }, lv, ctx);
      ctx.exact = null;
      return;
    }
    const shown = shownLayerAt(layer, frame, ctx.library, frame, guide);
    if (!shown || isTweenFrame(shown)) return;
    emitContent(shown, lv, ctx);
  };
  for (const entry of drawOrder(t)) {
    const layer = t.layers[entry.index]!;
    if (entry.role === 'plain') {
      if (layer.visible || ctx.opts.includeHiddenLayers) layerContent(entry.index);
      pos++;
      continue;
    }
    // Máscara: o conteúdo vira clip (só os preenchimentos) posto antes das mascaradas, que vêm logo depois, na ordem delas.
    flush(lv, ctx);
    const maskPos = pos++;
    const maskShown = layer.visible || ctx.opts.includeHiddenLayers;
    const clip = maskShown ? maskClipAt(t, entry.index, frame, ctx.library) : null;
    const firstMasked = pos;
    const maskedPositions = entry.masked.map(() => pos++);
    if (clip) {
      const groups = clip.parts.flatMap((part) => swfStyleGroups(isTweenPart(part) ? tweenFrameShape(part) : part, { clipOnly: true }));
      const def: SwfDefinition = { kind: 'shape', groups: groups.length ? groups : [{ fills: [], lines: [], edges: [] }] };
      out.push({ slot: [...prefix, maskPos, 0], character: register(ctx, definitionKey(def), def), matrix: lv.matrix, clips: { prefix, from: firstMasked, to: Math.max(firstMasked, firstMasked + entry.masked.length - 1) } });
    }
    entry.masked.forEach((mi, k) => {
      if (!(t.layers[mi]!.visible || ctx.opts.includeHiddenLayers)) return;
      const saved = pos;
      pos = maskedPositions[k]!;
      layerContent(mi);
      flush(lv, ctx);
      pos = saved;
    });
  }
  flush(lv, ctx);
  lv.base = prefix;
  return label;
}

/** O quadro `frame` da timeline `t`: as colocações de baixo para cima e o rótulo. */
function buildFrame(ctx: Ctx, t: Timeline, frame: number, isRoot: boolean): SwfFrame {
  const out: SwfPlacement[] = [];
  const lv: Level = { base: [], matrix: IDENTITY, cxform: null, inInstance: false, run: null, out };
  const label = emitTimeline(ctx, t, frame, lv, isRoot);
  return { placements: out, ...(label ? { label } : {}) };
}

function buildTimeline(ctx: Ctx, t: Timeline, count: number, isRoot: boolean): SwfFrame[] {
  return Array.from({ length: Math.max(1, count) }, (_, f) => buildFrame(ctx, t, f, isRoot));
}

const NO_FONTS = {};
const memo = new WeakMap<Doc, WeakMap<object, Map<string, SwfMovie>>>();

/**
 * O mesmo filme do buildSwfMovie, montado com um yield por quadro do filme (todas as cenas, na ordem; o valor é quantos já foram montados). As fontes e o memo entram
 * no passo final (o return). Memo: se o filme (doc, opts) já está nele, devolve-o sem yield; senão monta e o guarda no fim. Puro; não muta o documento.
 */
export function* buildSwfMovieSteps(source: Doc, opts: SwfBuildOptions): Generator<number, SwfMovie, void> {
  // O vídeo embutido não vai ao filme (nem a profundidade dos objetos o conta): o documento sem ele é o que se exporta.
  const doc = withoutVideos(source);
  const key = `${opts.includeHiddenLayers}|${opts.player}|${opts.script ?? 3}|${opts.sound ? JSON.stringify(opts.sound) : ''}`;
  let byEnv = memo.get(doc);
  if (!byEnv) memo.set(doc, (byEnv = new WeakMap()));
  let byOpts = byEnv.get(opts.fonts ?? NO_FONTS);
  if (!byOpts) byEnv.set(opts.fonts ?? NO_FONTS, (byOpts = new Map()));
  const hit = byOpts.get(key);
  if (hit) return hit;
  const smoothing = new Map((doc.media ?? []).flatMap((m) => (m.kind === 'bitmap' ? [[m.id, m.smoothing === true] as const] : [])));
  // O arquivo não tem hachura: ela entra como o vetor recortado (a cópia convertida; o memo acima segue pelo documento de partida).
  const flat = convertHatchDocument(doc).doc;
  const ctx: Ctx = { library: flat.library ?? [], opts, definitions: new Map(), sprites: new Map(), buttons: new Map(), smoothing, exact: null, time: 0, fontUses: [], fontItems: (doc.media ?? []).filter((m): m is FontItem => m.kind === 'font'), carries: opts.sound ? soundCarriers(doc, opts.sound, opts.includeHiddenLayers) : null };
  // As cenas em sequência (as definições são do filme todo): o rótulo de cada quadro vem da cena dele e o índice em `frames` já é o quadro do filme.
  const frames: SwfFrame[] = [];
  const scenes: { name: string; start: number }[] = [];
  for (const t of flat.timelines) {
    scenes.push({ name: t.name, start: frames.length });
    for (let f = 0, count = Math.max(1, timelineFrameCount(t)); f < count; f++) {
      frames.push(buildFrame(ctx, t, f, true));
      yield frames.length;
    }
  }
  // As fontes: a união dos usos do filme todo, montada depois de percorrer tudo (a letra de uma cena aparece na fonte uma vez só).
  if (ctx.fontUses.length) for (const [fontKey, font] of swfFontsOf(ctx.fontUses, opts.fonts!)) ctx.definitions.set(fontKey, font);
  const used = { sprites: new Set(ctx.sprites.values()), buttons: new Set(ctx.buttons.keys()) };
  const sound = opts.sound ? planSwfSound(doc, used, opts.sound, opts.includeHiddenLayers) : null;
  const movie: SwfMovie = { width: doc.width, height: doc.height, frameRate: doc.frameRate, background: doc.backgroundColor, scenes, frames, definitions: ctx.definitions, ...(doc.fileInfo ? { fileInfo: doc.fileInfo } : {}), ...(sound ? { sound } : {}) };
  // Outra montagem do mesmo filme pode ter terminado enquanto esta estava parada: o primeiro a entrar no memo fica, como no buildSwfMovie de antes.
  const raced = byOpts.get(key);
  if (raced) return raced;
  byOpts.set(key, movie);
  return movie;
}

/** O documento (todas as Timelines, na ordem, e a Library) como o SWF o mostra. Puro, memo por documento; não muta. O dreno do buildSwfMovieSteps. */
export function buildSwfMovie(doc: Doc, opts: SwfBuildOptions): SwfMovie {
  const steps = buildSwfMovieSteps(doc, opts);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

/** Os ids das mídias de bitmap que o filme usa, na ordem do primeiro uso. */
export function swfMovieBitmaps(movie: SwfMovie): readonly string[] {
  const ids = new Set<string>();
  for (const def of movie.definitions.values()) if (def.kind === 'bitmap') ids.add(def.mediaId);
  return [...ids];
}
