// Formato de arquivo .nfl do Flush: o documento como JSON legível, espelhando o modelo
// (pixels na grade de twips, sem conversão). Leitura tolerante a campos opcionais ausentes e
// rígida com o que quebraria o modelo; nunca lança, porque o arquivo vem de fora.

import type { Matrix } from './affine';
import { embeddedFaceInfo, type EmbeddedFont } from './text/embeddedFonts';
import { FONT_SIZE_RANGE } from './text/textProps';
import type { CharacterPosition, TextAccessibility, TextAlignment, TextField, TextLineType, TextOrientation, TextRenderingMode, TextRun, TextType } from './text/field';
import { base64ToBytes, bytesToBase64 } from './base64';
import { jpegSize } from './bitmap';
import { documentHasVideo } from './embeddedVideo';
import { MP3_BIT_RATES } from './soundProperties';
import { canonicalColor } from './color';
import { isBlendMode, type BlendMode } from './blend';
import { filterFromJson, filterToJson, type Filter } from './filters';
import { ADVANCED_FIELD_ORDER, COLOR_EFFECT_FIELD_RANGE, type ColorEffect } from './colorEffect';
import { MAX_STOPS, MIN_STOPS, type Gradient, type GradientKind, type GradientOverflow } from './gradient';
import { gridMatrix } from './fixedMatrix';
import {
  createDocument,
  createLayer,
  type Doc,
  type Guide,
  type GridAccuracy,
  type GridSettings,
  type GuideAccuracy,
  type GuideSettings,
  type SnapAlignSettings,
  type RulerUnit,
  type PreviewMode,
  type GroupElement,
  type FrameElement,
  type FrameLabel,
  type FrameLabelType,
  type FrameSound,
  type SoundSync,
  type SoundEffect,
  type SoundEnvelopePoint,
  FACTORY_FRAME_SOUND,
  SOUND_REPEAT_MAX,
  BITMAP_SIDE_MAX,
  withFrameSound,
  type Keyframe,
  type Layer,
  type ShapeHint,
  type LayerCounters,
  type LayerHeight,
  type LayerType,
  type LibraryFolder,
  type BitmapItem,
  type SoundCompression,
  type MediaItem,
  type SymbolItem,
  type SymbolType,
  type Timeline,
  type Screen,
  type ScreenParam,
  type ScreenTree,
  type TweenKind,
  type ClassicTweenOptions,
  type CustomEase,
  type EaseCurve,
  type EaseProperty,
  classicOptionsOf,
  FACTORY_CLASSIC,
  withTweenPart,
} from './document';
import type { Cubic } from './cubic';
import { focusDocument, unfocusDocument, type EditScope } from './editInPlace';
import type { Point, Segment } from './geometry';
import { FACTORY_SNAP_ALIGN_SETTINGS, SNAP_ALIGN_FIELD_RANGE, sameSnapAlignSettings } from './editSnapping';
import { FACTORY_GRID_SETTINGS, GRID_ACCURACY_ITEMS, GRID_SPACING_RANGE, sameGridSettings } from './grid';
import { FACTORY_GUIDE_SETTINGS, normalizeGuideSettings, sameGuideSettings } from './guides';
import { checkDocument, documentDamagedText, SAVED_DOCUMENT_RULES } from './checkDocument';
import { checkLayerTree } from './layers';
import { commitStageSelection } from './multiLayer';
import { resolveInstances } from './symbol';
import type { PlacedSelection } from './selection';
import { BITMAP_FILL_SAMPLE, bitmapFill, hatchFill, type BitmapFill, type CapType, type CubicRun, type Edge, type Fill, type HatchFill, type JoinType, type Shape, type Stroke, type StrokePattern } from './shape';
import { HATCH_PRESETS } from './hatch';
import { withScreenHidden, screenTimelines } from './screenTree';
import { isRoughItem, ROUGH_LISTS, type RoughKind } from './roughParams';
import { FACTORY_PUBLISH, publishSettingsToJson, readPublishSettings } from './publish';
import { FACTORY_PAGE_SETUP, pageSetupToJson, readPageSetup } from './pageSetup';
import { EMPTY_FILE_INFO, fileInfoToJson, readFileInfo } from './fileInfo';
import { FACTORY_SWATCHES, sameSwatchList, type SwatchList } from './swatches';
import { APP_NAME } from './packaging';

export const NFL_FORMAT = 'flush-document';
/**
 * 2 desde o  (fontes embutidas e item de fonte). O arquivo só grava `version: 2` quando tem uma delas: um Flush de versão 1 daria "arquivo
 * danificado" no `media` de `kind: 'font'`; o resto continua `version: 1` e abre nas versões velhas.
 * 3 desde o  (telas): só o documento de telas grava `version: 3`; um Flush de versão 2 recusa o arquivo com "newer version" em vez de abrir sem as telas.
 * 4 desde a hachura (preenchimento ou símbolo Hatch): só o documento com hachura grava `version: 4`; um Flush de versão 3 recusa em vez de abrir sem ela e regravar sem ela.
 * 5 desde o som no keyframe: só o documento com som grava `version: 5`; um Flush de versão 4 recusa em vez de abrir sem ele e regravar sem ele.
 * 6 desde o vídeo embutido: só o documento com vídeo (item ou instância) grava `version: 6`; um Flush de versão 5 recusa em vez de abrir sem ele e regravar sem ele.
 * 7 desde o traço com bitmap: só o documento com um grava `version: 7`; um Flush de versão 6 recusa com "newer version" em vez de dizer que o arquivo está danificado.
 */
export const NFL_VERSION = 7;
export const NFL_EXTENSION = '.nfl';

export type NflErrorCode = 'invalid-json' | 'not-document' | 'newer-version' | 'invalid-content';
export interface NflError {
  code: NflErrorCode;
  message: string;
}
export type ParseResult = { ok: true; doc: Doc } | { ok: false; error: NflError };

// ---------- Gravar ----------

const num = (n: number) => (n === 0 ? 0 : n); // -0 vira 0

const point = (p: Point): [number, number] => [num(p[0]), num(p[1])];

/** O gradiente no arquivo: tipo, ponteiros [cor, posição], Overflow, Linear RGB e a matriz [a, b, c, d, tx, ty]. */
const gradientToJson = (g: Gradient) => ({
  type: g.kind,
  stops: g.stops.map((s) => [s.color, s.position]),
  overflow: g.overflow,
  linearRGB: g.linearRGB,
  matrix: [g.matrix.a, g.matrix.b, g.matrix.c, g.matrix.d, g.matrix.tx, g.matrix.ty].map(num),
  // O foco do radial; só quando ≠ 0 (arquivo de antes continua igual).
  ...(g.focalPoint ? { focalPoint: g.focalPoint } : {}),
});

/** A hachura no arquivo: `preset` (nome) ou `symbol` (id), a matriz [a, b, c, d, tx, ty] e a cor da pronta; o `recolor` é só de desenho e nunca vai. */
const hatchToJson = (h: HatchFill) => ({
  ...('preset' in h.source ? { preset: h.source.preset } : { symbol: h.source.symbolId }),
  matrix: [h.matrix.a, h.matrix.b, h.matrix.c, h.matrix.d, h.matrix.tx, h.matrix.ty].map(num),
  ...(h.color !== undefined ? { color: h.color } : {}),
});

/** Preenchimento ou traço: o objeto de sempre; só o que tem gradiente leva a chave `gradient` (sem ela o arquivo é o de antes). */
const paintToJson = <T extends { gradient?: Gradient; bitmap?: BitmapFill; hatch?: HatchFill } | null>(p: T) => {
  if (!p) return p;
  if (p.hatch) {
    const { hatch, ...rest } = p;
    return { ...rest, hatch: hatchToJson(hatch) };
  }
  // O preenchimento de bitmap leva `bitmap` (item, matriz, repetição); o `recolor` é só de desenho e nunca vai para o arquivo.
  if (p.bitmap) {
    const { bitmap, ...rest } = p;
    return { ...rest, bitmap: { mediaId: bitmap.mediaId, matrix: [bitmap.matrix.a, bitmap.matrix.b, bitmap.matrix.c, bitmap.matrix.d, bitmap.matrix.tx, bitmap.matrix.ty].map(num), ...(bitmap.clipped ? { clipped: true } : {}) } };
  }
  if (!p.gradient) return p;
  const { gradient, ...rest } = p;
  return { ...rest, gradient: gradientToJson(gradient) };
};

function edgeToJson(e: Edge, runs: ReadonlyMap<CubicRun, number>) {
  return {
    a: point(e.seg.a),
    c: point(e.seg.c),
    b: point(e.seg.b),
    line: e.seg.line,
    left: paintToJson(e.left),
    right: paintToJson(e.right),
    stroke: paintToJson(e.stroke),
    // Trecho cúbico de onde a aresta saiu: índice na tabela `runs` do keyframe (ausente = a própria aresta).
    ...(e.run ? { run: runs.get(e.run)! } : {}),
  };
}

/** Os trechos do desenho na ordem em que aparecem pela primeira vez nas arestas (a identidade vira o índice). */
function runTable(shape: Shape): Map<CubicRun, number> {
  const table = new Map<CubicRun, number>();
  for (const e of shape.edges) if (e.run && !table.has(e.run)) table.set(e.run, table.size);
  return table;
}

/** As alças livres dos trechos, pelo índice na tabela `runs`; só os trechos que têm alguma. */
function freeTable(runs: ReadonlyMap<CubicRun, number>) {
  const out: { run: number; start?: [number, number]; end?: [number, number] }[] = [];
  for (const [r, run] of runs) {
    if (!r.free?.start && !r.free?.end) continue;
    out.push({ run, ...(r.free.start ? { start: point(r.free.start) } : {}), ...(r.free.end ? { end: point(r.free.end) } : {}) });
  }
  return out;
}

/** A tabela `runs` e, se algum trecho tem alça livre, `freeHandles` (um Flush mais velho ignora a chave e perde só a alça). */
function runsToJson(runs: ReadonlyMap<CubicRun, number>): object {
  const free = freeTable(runs);
  return {
    ...(runs.size ? { runs: [...runs.keys()].map((r) => r.cubic.map(point)) } : {}),
    ...(free.length ? { freeHandles: free } : {}),
  };
}

/** O Color Effect de uma instância: o Style e o valor mostrado; os oito campos do Advanced vão na ordem de ADVANCED_FIELD_ORDER. */
function colorEffectToJson(e: ColorEffect): object {
  if (e.style === 'brightness') return { style: 'brightness', brightness: e.brightness };
  if (e.style === 'tint') return { style: 'tint', color: e.color, percent: e.percent };
  if (e.style === 'alpha') return { style: 'alpha', alpha: e.alpha };
  return { style: 'advanced', fields: ADVANCED_FIELD_ORDER.map((k) => e.fields[k]) };
}

/**
 * Um grupo gravado: `runs` próprios, arestas e grupos aninhados (de baixo para cima). Uma instância de símbolo grava só o
 * símbolo, o comportamento e o que é dela (matriz, trava, ponto): o conteúdo é o do símbolo, na `library`.
 */
function groupToJson(g: GroupElement): object {
  // O campo de texto grava tudo o que o arquivo guarda (sem o recolor, que é só para desenhar), mais o que é do elemento.
  if (g.text) {
    const t = g.text;
    return {
      type: 'text',
      textType: t.textType,
      area: [t.area.minX, t.area.minY, t.area.maxX, t.area.maxY].map(num),
      autoExpand: t.autoExpand,
      orientation: t.orientation,
      lineType: t.lineType,
      renderingMode: t.renderingMode,
      antiAliasThickness: num(t.antiAliasThickness),
      antiAliasSharpness: num(t.antiAliasSharpness),
      selectable: t.selectable,
      renderAsHTML: t.renderAsHTML,
      border: t.border,
      scrollable: t.scrollable,
      name: t.name,
      variableName: t.variableName,
      maxCharacters: t.maxCharacters,
      embedRanges: [...t.embedRanges],
      embeddedCharacters: t.embeddedCharacters,
      ...(t.accessibility ? { accessibility: { ...t.accessibility } } : {}),
      ...(t.filters?.length ? { filters: t.filters.map(filterToJson) } : {}),
      runs: t.runs.map((r) => ({ ...r, size: num(r.size), letterSpacing: num(r.letterSpacing), lineSpacing: num(r.lineSpacing), indent: num(r.indent), leftMargin: num(r.leftMargin), rightMargin: num(r.rightMargin) })),
      ...(g.matrix ? { matrix: [g.matrix.a, g.matrix.b, g.matrix.c, g.matrix.d, g.matrix.tx, g.matrix.ty].map(num) } : {}),
      ...(g.locked ? { locked: true } : {}),
      ...(g.pivot ? { pivot: point(g.pivot) } : {}),
    };
  }
  // O bitmap grava só a mídia e o que é do elemento (matriz, trava, ponto); o tamanho vem do item da Library.
  if (g.bitmap) {
    return {
      type: 'bitmap',
      media: g.bitmap.mediaId,
      ...(g.matrix ? { matrix: [g.matrix.a, g.matrix.b, g.matrix.c, g.matrix.d, g.matrix.tx, g.matrix.ty].map(num) } : {}),
      ...(g.locked ? { locked: true } : {}),
      ...(g.pivot ? { pivot: point(g.pivot) } : {}),
    };
  }
  // O vídeo grava a mídia, a caixa (a da instância, não a do item) e o nome; o resto é do elemento.
  if (g.video) {
    return {
      type: 'video',
      media: g.video.mediaId,
      width: num(g.video.width),
      height: num(g.video.height),
      ...(g.video.name !== undefined ? { name: g.video.name } : {}),
      ...(g.matrix ? { matrix: [g.matrix.a, g.matrix.b, g.matrix.c, g.matrix.d, g.matrix.tx, g.matrix.ty].map(num) } : {}),
      ...(g.locked ? { locked: true } : {}),
      ...(g.pivot ? { pivot: point(g.pivot) } : {}),
    };
  }
  if (g.instance) {
    return {
      type: 'instance',
      symbol: g.instance.symbolId,
      behavior: g.instance.type,
      // Só o que não é padrão (Loop, First 1, Track as Button).
      ...(g.instance.loop ? { loop: g.instance.loop } : {}),
      ...(g.instance.firstFrame ? { firstFrame: g.instance.firstFrame } : {}),
      ...(g.instance.tracking ? { tracking: g.instance.tracking } : {}),
      ...(g.instance.colorEffect ? { colorEffect: colorEffectToJson(g.instance.colorEffect) } : {}),
      // Só o que não é padrão (sem filtros, Normal); o 'post' nunca vai para o arquivo.
      ...(g.instance.filters?.length ? { filters: g.instance.filters.map(filterToJson) } : {}),
      ...(g.instance.blendMode ? { blend: g.instance.blendMode } : {}),
      ...(g.instance.cacheAsBitmap ? { cacheAsBitmap: true } : {}),
      ...(g.matrix ? { matrix: [g.matrix.a, g.matrix.b, g.matrix.c, g.matrix.d, g.matrix.tx, g.matrix.ty].map(num) } : {}),
      ...(g.locked ? { locked: true } : {}),
      ...(g.pivot ? { pivot: point(g.pivot) } : {}),
    };
  }
  const runs = runTable(g.shape);
  return {
    type: 'group',
    // Só os Drawing Objects levam a chave: um Flush mais velho a ignora e abre o objeto como grupo.
    ...(g.drawingObject ? { drawingObject: true } : {}),
    // Só os elementos transformados levam a matriz: [a, b, c, d, tx, ty]; um Flush mais velho a ignora.
    ...(g.matrix ? { matrix: [g.matrix.a, g.matrix.b, g.matrix.c, g.matrix.d, g.matrix.tx, g.matrix.ty].map(num) } : {}),
    // Só os travados (Modify > Arrange > Lock) levam a chave; um Flush mais velho a ignora e abre o elemento destravado.
    ...(g.locked ? { locked: true } : {}),
    // Só quem teve o ponto de transformação movido: [x, y] nas coordenadas do conteúdo; um Flush mais velho a ignora.
    ...(g.pivot ? { pivot: point(g.pivot) } : {}),
    ...runsToJson(runs),
    edges: g.shape.edges.map((e) => edgeToJson(e, runs)),
    elements: g.elements.map(groupToJson),
  };
}

/**
 * Uma linha da Timeline gravada. Só os valores fora do padrão levam chave (`type` só nas pastas, `parent` só dentro de pasta, `expanded`
 * só na pasta fechada, `height` só se não é 100), e a pasta não tem `keyframes`: um Flush mais velho ignora as chaves novas e abre a
 * pasta como camada vazia.
 */
function layerToJson(l: Layer): object {
  const folder = l.layerType === 'folder';
  return {
    id: l.id,
    name: l.name,
    // A máscara e a mascarada gravam o tipo; o vínculo da mascarada é o `parent` (o id da máscara).
    ...(l.layerType !== 'normal' ? { type: l.layerType } : {}),
    ...(l.parentId !== null ? { parent: l.parentId } : {}),
    ...(folder && !l.expanded ? { expanded: false } : {}),
    // Alcance da pasta: só se existe; um Flush mais velho ignora a chave.
    ...(folder && l.folderSpan !== undefined ? { span: l.folderSpan } : {}),
    ...(l.height !== 100 ? { height: l.height } : {}),
    visible: l.visible,
    locked: l.locked,
    outline: l.outline,
    outlineColor: l.outlineColor,
    ...(folder ? {} : { keyframes: l.keyframes.map(keyframeToJson) }),
  };
}

/** Só o que difere de fábrica; as curvas do Custom Ease como `[[x, y], …]`. */
function classicToJson(o: ClassicTweenOptions): object {
  return {
    ...(o.rotate !== FACTORY_CLASSIC.rotate ? { rotate: o.rotate } : {}),
    ...(o.times !== 0 ? { times: o.times } : {}),
    ...(o.scale ? {} : { scale: false }),
    ...(o.sync ? {} : { sync: false }),
    ...(o.snap ? {} : { snap: false }),
    ...(o.orient ? { orient: true } : {}),
    ...(o.customEase
      ? { customEase: { single: o.customEase.single, curves: Object.fromEntries(Object.entries(o.customEase.curves).map(([k, c]) => [k, c.map(([x, y]) => [x, y])])) } }
      : {}),
  };
}

function soundToJson(s: FrameSound): object {
  return {
    ...(s.mediaId !== undefined ? { media: s.mediaId } : {}),
    sync: s.sync,
    repeat: s.repeat,
    effect: s.effect,
    envelope: s.envelope.map((p) => [p.at, p.left, p.right]),
    in: s.in,
    out: s.out,
    tail: s.tail,
  };
}

function keyframeToJson(k: Keyframe): object {
  const runs = runTable(k.shape);
  return {
    start: k.start,
    duration: k.duration,
    tween: k.tween,
    ...(k.tween !== 'none' && k.ease ? { ease: k.ease } : {}),
    ...(k.tween === 'shape' && k.blend ? { blend: k.blend } : {}),
    ...(k.tween === 'shape' && k.hints?.length ? { hints: k.hints.map((h) => ({ start: point(h.start), end: point(h.end) })) } : {}),
    ...(k.tween === 'classic' && k.classic ? { classic: classicToJson(classicOptionsOf(k)) } : {}),
    ...(k.label ? { label: { name: k.label.name, type: k.label.type } } : {}),
    ...(k.sound ? { sound: soundToJson(k.sound) } : {}),
    elements: k.elements.map(groupToJson),
    ...runsToJson(runs),
    edges: k.shape.edges.map((e) => edgeToJson(e, runs)),
  };
}

/** As guias da timeline (cena ou símbolo), na ordem de criação; só com guias. */
function guidesToJson(t: Timeline): object {
  return t.guides?.length ? { guides: t.guides.map((g) => ({ direction: g.direction, at: g.at })) } : {};
}

function symbolToJson(i: SymbolItem): object {
  return {
    id: i.id,
    name: i.name,
    type: i.symbolType,
    // O Type Hatch (um Graphic marcado) só vai quando há.
    ...(i.hatch ? { hatch: true } : {}),
    // A pasta e o Date Modified só vão quando existem; um Flush mais velho ignora as chaves e abre tudo na raiz.
    ...(i.folder !== undefined ? { folder: i.folder } : {}),
    ...(i.modified !== undefined ? { modified: i.modified } : {}),
    // Os contadores de nome das camadas do símbolo só vão depois do primeiro Insert Layer dentro dele.
    timeline: {
      name: i.timeline.name,
      ...(i.timeline.counters ? { counters: { layers: i.timeline.counters.layers, folders: i.timeline.counters.folders, created: i.timeline.counters.created } } : {}),
      ...guidesToJson(i.timeline),
      layers: i.timeline.layers.map(layerToJson),
    },
  };
}

/** Um bitmap ou som da Library, com os bytes em base64 (o zlib do bitmap sem perda fica como está). */
function mediaToJson(m: MediaItem): object {
  const place = { id: m.id, name: m.name, ...(m.folder !== undefined ? { folder: m.folder } : {}), ...(m.modified !== undefined ? { modified: m.modified } : {}), ...(m.kind !== 'font' && m.sourcePath !== undefined ? { source: m.sourcePath } : {}) };
  if (m.kind === 'font') {
    return { ...place, kind: 'font', family: m.family, font: m.font, style: m.style, fauxBold: m.fauxBold, fauxItalic: m.fauxItalic, bitmapText: m.bitmapText, size: m.size };
  }
  if (m.kind === 'sound') {
    return { ...place, kind: 'sound', rate: m.rate, bits: m.bits, stereo: m.stereo, samples: m.sampleCount, base64: bytesToBase64(m.samples), ...(m.mp3 ? { mp3: bytesToBase64(m.mp3) } : {}), ...(m.compression ? { compression: { ...m.compression } } : {}) };
  }
  if (m.kind === 'video') return { ...place, kind: 'video', base64: bytesToBase64(m.stream) };
  return {
    ...place,
    kind: 'bitmap',
    width: m.width,
    height: m.height,
    compression: m.compression,
    ...(m.quality !== undefined ? { quality: m.quality } : {}),
    ...(m.smoothing ? { smoothing: true } : {}),
    ...(m.deblocking ? { deblocking: true } : {}),
    data: m.data.format === 'jpeg' ? { format: 'jpeg', base64: bytesToBase64(m.data.bytes) } : { format: 'lossless', alpha: m.data.hasAlpha, base64: bytesToBase64(m.data.zlib) },
  };
}

function folderToJson(f: LibraryFolder): object {
  return { id: f.id, name: f.name, ...(f.folder !== undefined ? { folder: f.folder } : {}), ...(f.expanded ? { expanded: true } : {}) };
}

function timelineToJson(t: Timeline): object {
  return {
    name: t.name,
    // Os contadores de nome e cor só existem depois do primeiro Insert; vão no arquivo.
    ...(t.counters ? { counters: { layers: t.counters.layers, folders: t.counters.folders, created: t.counters.created } } : {}),
    ...guidesToJson(t),
    layers: t.layers.map(layerToJson),
  };
}

function screensToJson(tree: ScreenTree): object {
  return {
    sceneName: tree.sceneName,
    screens: tree.screens.map((s) => ({
      id: s.id,
      name: s.name,
      parent: s.parent,
      ...(s.screenType ? { screenType: s.screenType } : {}),
      ...(s.className ? { className: s.className } : {}),
      ...(s.instanceName !== undefined ? { instanceName: s.instanceName } : {}),
      matrix: [s.matrix.a, s.matrix.b, s.matrix.c, s.matrix.d, s.matrix.tx, s.matrix.ty].map(num),
      params: s.params.map((p) => ({ name: p.name, valueType: p.valueType, value: p.value, ...(p.listIndex !== undefined ? { listIndex: p.listIndex } : {}) })),
      ...(s.componentXml ? { componentXml: s.componentXml } : {}),
      ...(s.script ? { script: s.script } : {}),
      ...(s.hidden !== undefined ? { hidden: s.hidden } : {}),
      ...(s.timeline ? { timeline: timelineToJson(s.timeline) } : {}),
    })),
  };
}

const shapeHasHatch = (s: Shape): boolean => s.edges.some((e) => e.left?.hatch !== undefined || e.right?.hatch !== undefined);
const elementsHaveHatch = (list: readonly FrameElement[]): boolean => list.some((e) => !e.instance && !e.bitmap && !e.video && !e.text && (shapeHasHatch(e.shape) || elementsHaveHatch(e.elements)));
const timelineHasHatch = (t: Timeline): boolean => t.layers.some((l) => l.keyframes.some((k) => shapeHasHatch(k.shape) || elementsHaveHatch(k.elements)));

/** O documento tem hachura: um preenchimento (cenas, telas, símbolos e grupos) ou um símbolo Hatch. */
const documentHasHatch = (doc: Doc): boolean => !!doc.library?.some((i) => i.hatch === true || timelineHasHatch(i.timeline)) || [...doc.timelines, ...screenTimelines(doc)].some(timelineHasHatch);

/** O documento tem traço com tinta de bitmap (cenas, telas, símbolos e grupos). */
const documentHasStrokeBitmap = (doc: Doc): boolean => {
  const inShape = (s: Shape): boolean => s.edges.some((e) => e.stroke?.bitmap !== undefined);
  const inList = (list: readonly FrameElement[]): boolean => list.some((e) => !e.instance && !e.bitmap && !e.video && !e.text && (inShape(e.shape) || inList(e.elements)));
  const has = (t: Timeline): boolean => t.layers.some((l) => l.keyframes.some((k) => inShape(k.shape) || inList(k.elements)));
  return !!doc.library?.some((i) => has(i.timeline)) || [...doc.timelines, ...screenTimelines(doc)].some(has);
};

/** O documento tem som em algum keyframe (cenas, telas e símbolos). */
const documentHasFrameSound = (doc: Doc): boolean => {
  const has = (t: Timeline): boolean => t.layers.some((l) => l.keyframes.some((k) => k.sound !== undefined));
  return !!doc.library?.some((i) => has(i.timeline)) || [...doc.timelines, ...screenTimelines(doc)].some(has);
};

/** Texto JSON do arquivo .nfl (2 espaços de indentação, terminado em "\n"). Não grava `doc.name`. */
export function serializeDocument(doc: Doc, fonts: readonly EmbeddedFont[] = doc.embeddedFonts ?? []): string {
  // As fontes só vão com Embed fonts ligado e com pelo menos uma; o item de fonte também pede a versão 2.
  const embedded = doc.embedFonts && fonts.length > 0 ? fonts : [];
  const needsV2 = embedded.length > 0 || !!doc.media?.some((m) => m.kind === 'font');
  const file = {
    format: NFL_FORMAT,
    version: documentHasStrokeBitmap(doc) ? 7 : documentHasVideo(doc) ? 6 : documentHasFrameSound(doc) ? 5 : documentHasHatch(doc) ? 4 : doc.screens ? 3 : needsV2 ? 2 : 1,
    width: doc.width,
    height: doc.height,
    frameRate: doc.frameRate,
    backgroundColor: doc.backgroundColor,
    // Control > Loop Playback é do documento; só vai no arquivo quando ligado.
    ...(doc.loopPlayback ? { loopPlayback: true } : {}),
    // Control > Play All Scenes também é do documento; só vai ligado.
    ...(doc.playAllScenes ? { playAllScenes: true } : {}),
    // Control > Enable Simple Buttons também é do documento; só vai ligado.
    ...(doc.simpleButtons ? { simpleButtons: true } : {}),
    // Control > Mute Sounds: idem.
    ...(doc.soundsMuted ? { soundsMuted: true } : {}),
    // View > Preview Mode e Pasteboard são do documento; o padrão (Anti-Alias Text, ligado) não vai.
    ...(doc.previewMode ? { previewMode: doc.previewMode } : {}),
    ...(doc.pasteboardOff ? { pasteboardOff: true } : {}),
    ...(doc.embedFonts ? { embedFonts: true } : {}),
    ...(embedded.length > 0 ? { fonts: embedded.map((f) => ({ postScript: f.postScript, family: f.family, style: f.style, base64: bytesToBase64(f.bytes) })) } : {}),
    // Ruler units é do documento; Pixels (o padrão) não vai.
    ...(doc.rulerUnits ? { rulerUnits: doc.rulerUnits } : {}),
    // View > Rulers e os valores da janela Edit Guides são do documento; réguas desligadas e valores de fábrica não vão.
    ...(doc.rulers ? { rulers: true } : {}),
    ...(doc.guideSettings ? { guideSettings: { color: doc.guideSettings.color, show: doc.guideSettings.show, lock: doc.guideSettings.lock, snap: doc.guideSettings.snap, accuracy: doc.guideSettings.accuracy } } : {}),
    // A grade e os valores avançados da Edit Snapping são do documento; os de fábrica não vão.
    ...(doc.gridSettings ? { gridSettings: { color: doc.gridSettings.color, show: doc.gridSettings.show, snap: doc.gridSettings.snap, horizontal: doc.gridSettings.horizontal, vertical: doc.gridSettings.vertical, accuracy: doc.gridSettings.accuracy } } : {}),
    ...(doc.snapAlignSettings ? { snapAlignSettings: { stageBorder: doc.snapAlignSettings.stageBorder, spacingH: doc.snapAlignSettings.spacingH, spacingV: doc.snapAlignSettings.spacingV, hCenter: doc.snapAlignSettings.hCenter, vCenter: doc.snapAlignSettings.vCenter } } : {}),
    // O contador de cenas ("Scene N") só vai depois do primeiro gesto de cena; sem ele a leitura deriva dos nomes.
    ...(doc.nextSceneNumber !== undefined ? { nextSceneNumber: doc.nextSceneNumber } : {}),
    // As Publish Settings só vão com o que difere da fábrica.
    ...(doc.publish && publishSettingsToJson(doc.publish) ? { publishSettings: publishSettingsToJson(doc.publish) } : {}),
    // O Page Setup e o File Info só vão com o que difere da fábrica / do vazio.
    ...(doc.pageSetup && pageSetupToJson(doc.pageSetup) ? { pageSetup: pageSetupToJson(doc.pageSetup) } : {}),
    ...(doc.fileInfo && fileInfoToJson(doc.fileInfo) ? { fileInfo: fileInfoToJson(doc.fileInfo) } : {}),
    // A lista do Swatches só vai quando difere da fábrica; a forma canônica da cor é a guardada.
    ...(doc.swatches && !sameSwatchList(doc.swatches, FACTORY_SWATCHES) ? { swatches: { colors: doc.swatches.colors, gradients: doc.swatches.gradients.map(gradientToJson) } } : {}),
    // A Library só vai no arquivo com itens; um Flush mais velho a ignora (mas recusa as instâncias, que não conhece).
    ...(doc.library?.length ? { library: doc.library.map(symbolToJson) } : {}),
    // As pastas da Library, na ordem de criação; só com pastas.
    ...(doc.libraryFolders?.length ? { libraryFolders: doc.libraryFolders.map(folderToJson) } : {}),
    // Bitmaps e sons, só com itens; um Flush mais velho os ignora (mas recusa os elementos de bitmap, que não conhece).
    ...(doc.media?.length ? { media: doc.media.map(mediaToJson) } : {}),
    timelines: doc.timelines.map(timelineToJson),
    // As telas (a tela atual é a única sem `timeline`: a dela é `timelines[0]`).
    ...(doc.screens ? { screens: screensToJson(doc.screens) } : {}),
  };
  return JSON.stringify(file, null, 2) + '\n';
}

/**
 * O documento como aparece na tela: com a seleção levantada fundida onde está. Durante a edição no lugar (`scope`) a
 * seleção está nas coordenadas do grupo editado: solta-se dentro dele e grava-se o documento inteiro, com o grupo como
 * está (como o original: o arquivo salvo no meio da edição tem o grupo com o conteúdo de então).
 */
export function documentForSave(doc: Doc, selection: PlacedSelection | null, scope?: EditScope | null): Doc {
  if (scope) return unfocusDocument(doc, scope, documentForSave(focusDocument(doc, scope), selection));
  // Cada parte solta funde na própria camada; só grupos selecionados: grupos não ficam levantados, o desenho solto já é o do documento.
  return commitStageSelection(doc, selection);
}

// ---------- Ler ----------

/** Conteúdo quebrado; vira `invalid-content` com a mensagem dizendo onde. */
class Damaged extends Error {}
const bad = (where: string, what: string): never => {
  throw new Damaged(`The document is damaged: ${where} ${what}.`);
};

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const HEX = /^#[0-9a-fA-F]{6}$/;

const asObj = (v: unknown, where: string): Obj => (isObj(v) ? v : bad(where, 'must be an object'));
const asArray = (v: unknown, where: string): unknown[] => (Array.isArray(v) ? v : bad(where, 'must be a list'));
const asBool = (v: unknown, where: string): boolean => (typeof v === 'boolean' ? v : bad(where, 'must be true or false'));
const RULER_UNIT_NAMES: readonly RulerUnit[] = ['inches', 'inchesDecimal', 'points', 'centimeters', 'millimeters', 'pixels'];
const PREVIEW_MODE_NAMES: readonly PreviewMode[] = ['outlines', 'fast', 'antiAlias', 'antiAliasText', 'full'];
const asPreviewMode = (v: unknown, where: string): PreviewMode => (PREVIEW_MODE_NAMES.includes(v as PreviewMode) ? (v as PreviewMode) : bad(where, 'must be outlines, fast, antiAlias, antiAliasText or full'));
const asRulerUnit = (v: unknown, where: string): RulerUnit => (RULER_UNIT_NAMES.includes(v as RulerUnit) ? (v as RulerUnit) : bad(where, 'must be inches, inchesDecimal, points, centimeters, millimeters or pixels'));
const asText = (v: unknown, where: string): string => (typeof v === 'string' ? v : bad(where, 'must be text'));
const asColor = (v: unknown, where: string): string => (typeof v === 'string' && HEX.test(v) ? v : bad(where, 'must be a color like #rrggbb'));
// Cor de preenchimento e de traço: aceita #rrggbbaa (alfa) e guarda a forma canônica (sem "ff" no fim).
const PAINT_HEX = /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/;
const asPaintColor = (v: unknown, where: string): string =>
  typeof v === 'string' && PAINT_HEX.test(v) ? canonicalColor(v)! : bad(where, 'must be a color like #rrggbb or #rrggbbaa');
const asPositive = (v: unknown, where: string): number => (isNum(v) && v > 0 ? v : bad(where, 'must be a number greater than 0'));
// O Size do trecho de texto aceita 0 (o Properties da Text do original aceita): o arquivo que o programa grava com Size 0 tem de reabrir.
const asNotNegative = (v: unknown, where: string): number => (isNum(v) && v >= 0 ? v : bad(where, 'must be a number of at least 0'));
const asInt = (v: unknown, where: string, min: number): number =>
  isNum(v) && Number.isInteger(v) && v >= min ? v : bad(where, `must be a whole number of at least ${min}`);

/** Campo opcional: ausente (ou undefined) dá o padrão. */
function field<T>(o: Obj, key: string, where: string, read: (v: unknown, where: string) => T, fallback: () => T): T {
  return o[key] === undefined ? fallback() : read(o[key], where ? `${where}.${key}` : key);
}

function asPoint(v: unknown, where: string): Point {
  return Array.isArray(v) && v.length === 2 && isNum(v[0]) && isNum(v[1]) ? [v[0], v[1]] : bad(where, 'must be a pair of numbers');
}

const GRADIENT_KINDS: readonly GradientKind[] = ['linear', 'radial'];
const GRADIENT_OVERFLOWS: readonly GradientOverflow[] = ['extend', 'reflect', 'repeat'];

/** O gradiente de um preenchimento ou traço: 2 a 15 ponteiros em ordem, posição inteira 0–255, matriz de 6 números. */
function readGradient(v: unknown, where: string): Gradient {
  const o = asObj(v, where);
  const kind = GRADIENT_KINDS.includes(o.type as GradientKind) ? (o.type as GradientKind) : bad(`${where}.type`, 'must be linear or radial');
  const overflow = GRADIENT_OVERFLOWS.includes(o.overflow as GradientOverflow) ? (o.overflow as GradientOverflow) : bad(`${where}.overflow`, 'must be extend, reflect or repeat');
  const raw = asArray(o.stops, `${where}.stops`);
  if (raw.length < MIN_STOPS || raw.length > MAX_STOPS) bad(`${where}.stops`, `must have from ${MIN_STOPS} to ${MAX_STOPS} color stops`);
  let last = 0;
  const stops = raw.map((item, i) => {
    const at = `${where}.stops[${i}]`;
    const pair = asArray(item, at);
    if (pair.length !== 2) bad(at, 'must be a color and a position');
    const position = pair[1];
    if (!isNum(position) || !Number.isInteger(position) || position < 0 || position > 255) bad(`${at}[1]`, 'must be a whole number from 0 to 255');
    if ((position as number) < last) bad(`${at}[1]`, 'must not be smaller than the previous stop');
    last = position as number;
    return { color: asPaintColor(pair[0], `${at}[0]`), position: position as number };
  });
  const linearRGB = asBool(o.linearRGB, `${where}.linearRGB`);
  const focal = o.focalPoint;
  if (focal !== undefined && (!isNum(focal) || !Number.isInteger(focal) || focal < -255 || focal > 255)) bad(`${where}.focalPoint`, 'must be a whole number from -255 to 255');
  return { kind, stops, overflow, linearRGB, matrix: gridMatrix(asMatrix(o.matrix, `${where}.matrix`)), ...(focal ? { focalPoint: focal as number } : {}) };
}

/** A lista do Swatches: cores #rrggbb ou #rrggbbaa e gradientes, cada parte com pelo menos um item. */
function readSwatches(v: unknown, where: string): SwatchList {
  const o = asObj(v, where);
  const colors = asArray(o.colors, `${where}.colors`).map((c, i) => asPaintColor(c, `${where}.colors[${i}]`));
  const gradients = asArray(o.gradients, `${where}.gradients`).map((g, i) => readGradient(g, `${where}.gradients[${i}]`));
  if (colors.length === 0) bad(`${where}.colors`, 'must have at least one color');
  if (gradients.length === 0) bad(`${where}.gradients`, 'must have at least one gradient');
  return { colors, gradients };
}

/** A hachura: `preset` da lista ou `symbol` (id não vazio; um id que não nomeia símbolo vale, o desenho pinta de vermelho), a matriz e a cor só da pronta. */
function readHatch(v: unknown, where: string): Fill {
  const h = asObj(v, where);
  if ((h.preset === undefined) === (h.symbol === undefined)) bad(where, 'must name a preset or a symbol');
  const matrix = asMatrix(h.matrix, `${where}.matrix`);
  if (h.preset !== undefined) {
    if (!HATCH_PRESETS.includes(h.preset as never)) bad(`${where}.preset`, `must be one of ${HATCH_PRESETS.join(', ')}`);
    const color = h.color === undefined ? undefined : asPaintColor(h.color, `${where}.color`);
    return hatchFill({ source: { preset: h.preset as (typeof HATCH_PRESETS)[number] }, matrix, ...(color !== undefined ? { color } : {}) });
  }
  const symbolId = asText(h.symbol, `${where}.symbol`);
  if (symbolId === '') bad(`${where}.symbol`, 'must not be empty');
  if (h.color !== undefined) bad(`${where}.color`, 'only a preset has a color');
  return hatchFill({ source: { symbolId }, matrix });
}

function readBitmap(v: unknown, where: string): BitmapFill {
  const b = asObj(v, where);
  const mediaId = asText(b.mediaId, `${where}.mediaId`);
  if (mediaId === '') bad(`${where}.mediaId`, 'must not be empty');
  if (b.clipped !== undefined && b.clipped !== true) bad(`${where}.clipped`, 'must be true when present');
  return { mediaId, matrix: asMatrix(b.matrix, `${where}.matrix`), ...(b.clipped === true ? { clipped: true as const } : {}) };
}

function readFill(v: unknown, where: string): Fill | null {
  if (v === null || v === undefined) return null;
  const o = asObj(v, where);
  if (o.hatch !== undefined) {
    // Preenchimento de hachura; a `color` do preenchimento é só a amostra e não é lida (a da pronta fica em `hatch.color`).
    if (o.gradient !== undefined) bad(`${where}.hatch`, 'cannot be combined with a gradient');
    if (o.bitmap !== undefined) bad(`${where}.hatch`, 'cannot be combined with a bitmap');
    return readHatch(o.hatch, `${where}.hatch`);
  }
  if (o.bitmap !== undefined) {
    // Preenchimento de bitmap; a `color` gravada é só a amostra e não é lida.
    if (o.gradient !== undefined) bad(`${where}.bitmap`, 'cannot be combined with a gradient');
    return bitmapFill(readBitmap(o.bitmap, `${where}.bitmap`));
  }
  if (o.gradient === undefined) return { color: asPaintColor(o.color, `${where}.color`) };
  // Com gradiente a cor é a do 1º ponteiro (a amostra), seja qual for a gravada.
  const gradient = readGradient(o.gradient, `${where}.gradient`);
  // A cor sólida lembrada do estilo (arquivo antigo: sem a chave; sem gradiente ela é ignorada).
  return { color: gradient.stops[0]!.color, gradient, ...(o.solid !== undefined ? { solid: asPaintColor(o.solid, `${where}.solid`) } : {}) };
}

const CAPS: readonly CapType[] = ['none', 'round', 'square'];
const JOINS: readonly JoinType[] = ['miter', 'round', 'bevel'];

/** Ragged, Stipple e Hatched: cada campo da lista é obrigatório e confere com os itens (o objeto leva só os campos conhecidos). */
function readRoughPattern(p: Record<string, unknown>, where: string): StrokePattern {
  const kind = p.kind as RoughKind;
  const out: Record<string, string> = {};
  for (const list of ROUGH_LISTS[kind]) {
    const id = p[list.field];
    out[list.field] = isRoughItem(kind, list.field, id) ? (id as string) : bad(`${where}.${list.field}`, `must be one of ${list.items.map((i) => i.id).join(', ')}`);
  }
  return { kind, ...out } as unknown as StrokePattern;
}

function readStroke(v: unknown, where: string): Stroke | null {
  if (v === null || v === undefined) return null;
  const o = asObj(v, where);
  if (o.bitmap !== undefined && o.gradient !== undefined) bad(`${where}.bitmap`, 'cannot be combined with a gradient');
  if (o.hatch !== undefined) bad(`${where}.hatch`, 'a stroke cannot be painted with a hatch');
  const thickness = o.thickness;
  const gradient = o.gradient === undefined ? null : readGradient(o.gradient, `${where}.gradient`);
  // Traço de bitmap: a mesma chave e a mesma amostra do preenchimento.
  const bitmap = o.bitmap === undefined ? null : readBitmap(o.bitmap, `${where}.bitmap`);
  const stroke: Stroke = {
    color: bitmap ? BITMAP_FILL_SAMPLE : gradient ? gradient.stops[0]!.color : asPaintColor(o.color, `${where}.color`),
    ...(gradient ? { gradient } : {}),
    ...(bitmap ? { bitmap } : {}),
    thickness: isNum(thickness) && thickness >= 0 ? thickness : bad(`${where}.thickness`, 'must be a number of at least 0'),
  };
  if (o.cap !== undefined) stroke.cap = CAPS.includes(o.cap as CapType) ? (o.cap as CapType) : bad(`${where}.cap`, 'must be none, round or square');
  if (o.join !== undefined) stroke.join = JOINS.includes(o.join as JoinType) ? (o.join as JoinType) : bad(`${where}.join`, 'must be miter, round or bevel');
  if (o.miterLimit !== undefined) stroke.miterLimit = isNum(o.miterLimit) && o.miterLimit >= 1 ? o.miterLimit : bad(`${where}.miterLimit`, 'must be a number of at least 1');
  // Estilo do traço. Valor padrão (Solid, desligado, normal) vira ausente: nunca `false` nem 'normal' explícito.
  if (o.pattern !== undefined) {
    const p = asObj(o.pattern, `${where}.pattern`);
    if (p.kind === 'dashed') {
      const { dash, gap } = p;
      stroke.pattern = {
        kind: 'dashed',
        dash: isNum(dash) && dash > 0 ? dash : bad(`${where}.pattern.dash`, 'must be a number above 0'),
        gap: isNum(gap) && gap >= 0 ? gap : bad(`${where}.pattern.gap`, 'must be a number of at least 0'),
      };
    } else if (p.kind === 'dotted') {
      const { space } = p;
      stroke.pattern = { kind: 'dotted', space: isNum(space) && space >= 0 ? space : bad(`${where}.pattern.space`, 'must be a number of at least 0') };
    } else if (p.kind === 'ragged' || p.kind === 'stipple' || p.kind === 'hatched') stroke.pattern = readRoughPattern(p, `${where}.pattern`);
    else bad(`${where}.pattern.kind`, 'must be dashed, dotted, ragged, stipple or hatched');
  }
  if (o.sharpCorners !== undefined && (typeof o.sharpCorners !== 'boolean' ? bad(`${where}.sharpCorners`, 'must be true or false') : o.sharpCorners)) stroke.sharpCorners = true;
  if (o.scale !== undefined) {
    if (!['normal', 'horizontal', 'vertical', 'none'].includes(o.scale as string)) bad(`${where}.scale`, 'must be normal, horizontal, vertical or none');
    if (o.scale !== 'normal') stroke.scale = o.scale as 'horizontal' | 'vertical' | 'none';
  }
  if (o.hinting !== undefined && (typeof o.hinting !== 'boolean' ? bad(`${where}.hinting`, 'must be true or false') : o.hinting)) stroke.hinting = true;
  return stroke;
}

function readRuns(v: unknown, where: string): CubicRun[] {
  return asArray(v, where).map((item, i) => {
    const list = asArray(item, `${where}[${i}]`);
    if (list.length !== 4) bad(`${where}[${i}]`, 'must be 4 points');
    return { cubic: list.map((p, k) => asPoint(p, `${where}[${i}][${k}]`)) as unknown as Cubic };
  });
}

/**
 * A tabela `runs` do keyframe ou do grupo `o`, com as alças livres (`freeHandles`) já postas nos trechos: elas
 * entram antes das arestas, para a identidade do trecho continuar uma só.
 */
function readRunTable(o: Obj, where: string): CubicRun[] {
  const runs = field(o, 'runs', where, readRuns, () => []);
  field(
    o,
    'freeHandles',
    where,
    (v, w) => {
      asArray(v, w).forEach((item, i) => {
        const at = `${w}[${i}]`;
        const entry = asObj(item, at);
        const index = asInt(entry.run, `${at}.run`, 0);
        if (index >= runs.length) bad(`${at}.run`, `must be a segment index below ${runs.length}`);
        const start = entry.start === undefined ? null : asPoint(entry.start, `${at}.start`);
        const end = entry.end === undefined ? null : asPoint(entry.end, `${at}.end`);
        if (start || end) runs[index] = { cubic: runs[index]!.cubic, free: { ...(start ? { start } : {}), ...(end ? { end } : {}) } };
      });
    },
    () => undefined,
  );
  return runs;
}

function readEdge(v: unknown, where: string, runs: readonly CubicRun[]): Edge {
  const o = asObj(v, where);
  const a = asPoint(o.a, `${where}.a`);
  const b = asPoint(o.b, `${where}.b`);
  const c = asPoint(o.c, `${where}.c`);
  // Sem `line`, vale reta se o controle está no ponto médio (como lineSeg).
  const line = field(o, 'line', where, asBool, () => c[0] === (a[0] + b[0]) / 2 && c[1] === (a[1] + b[1]) / 2);
  const seg: Segment = { a, c, b, line };
  const edge: Edge = { seg, left: readFill(o.left, `${where}.left`), right: readFill(o.right, `${where}.right`), stroke: readStroke(o.stroke, `${where}.stroke`) };
  if (o.run !== undefined) {
    const index = asInt(o.run, `${where}.run`, 0);
    if (index >= runs.length) bad(`${where}.run`, `must be a segment index below ${runs.length}`);
    edge.run = runs[index]!;
  }
  return edge;
}

/** Um valor inteiro do Color Effect dentro da faixa do campo; fora dela o arquivo está danificado. */
function asEffectInt(v: unknown, where: string, field: keyof typeof COLOR_EFFECT_FIELD_RANGE): number {
  const { min, max } = COLOR_EFFECT_FIELD_RANGE[field];
  return isNum(v) && Number.isInteger(v) && v >= min && v <= max ? v : bad(where, `must be a whole number from ${min} to ${max}`);
}

function readColorEffect(v: unknown, where: string): ColorEffect {
  const o = asObj(v, where);
  if (o.style === 'brightness') return { style: 'brightness', brightness: asEffectInt(o.brightness, `${where}.brightness`, 'brightness') };
  if (o.style === 'alpha') return { style: 'alpha', alpha: asEffectInt(o.alpha, `${where}.alpha`, 'alpha') };
  if (o.style === 'tint') {
    const color = asColor(o.color, `${where}.color`).toLowerCase();
    return { style: 'tint', color, percent: asEffectInt(o.percent, `${where}.percent`, 'tintPercent') };
  }
  if (o.style === 'advanced') {
    const list = asArray(o.fields, `${where}.fields`);
    if (list.length !== ADVANCED_FIELD_ORDER.length) bad(`${where}.fields`, 'must be a list of 8 numbers');
    const fields = Object.fromEntries(ADVANCED_FIELD_ORDER.map((k, i) => [k, asEffectInt(list[i], `${where}.fields[${i}]`, k)])) as unknown as Extract<ColorEffect, { style: 'advanced' }>['fields'];
    return { style: 'advanced', fields };
  }
  return bad(`${where}.style`, 'must be brightness, tint, alpha or advanced');
}

/** Matriz do elemento: lista de 6 números finitos, nesta ordem: a, b, c, d, tx, ty. */
function asMatrix(v: unknown, where: string): Matrix {
  if (!Array.isArray(v) || v.length !== 6 || !v.every(isNum)) return bad(where, 'must be a list of 6 numbers');
  const [a, b, c, d, tx, ty] = v as number[];
  return { a: a!, b: b!, c: c!, d: d!, tx: tx!, ty: ty! };
}

/** Os ids dos símbolos da Library do arquivo sendo lido: uma instância tem de apontar para um deles. A leitura é síncrona. */
let knownSymbols: ReadonlySet<string> = new Set();
/** Os ids dos bitmaps da Library, para os elementos de bitmap. */
let knownBitmaps: ReadonlySet<string> = new Set();
/** Os ids dos vídeos da Library, para os elementos de vídeo. */
let knownVideos: ReadonlySet<string> = new Set();
const SYMBOL_TYPES_JSON: readonly SymbolType[] = ['movieClip', 'button', 'graphic'];
const asSymbolType = (v: unknown, where: string): SymbolType => (SYMBOL_TYPES_JSON.includes(v as SymbolType) ? (v as SymbolType) : bad(where, 'must be movieClip, button or graphic'));

function readFilters(v: unknown, where: string): readonly Filter[] {
  if (!Array.isArray(v)) return bad(where, 'must be a list of filters');
  return v.map((x, i) => filterFromJson(x) ?? bad(`${where}[${i}]`, 'must be a valid filter'));
}

const oneOf =
  <T extends string>(names: readonly T[]) =>
  (v: unknown, where: string): T =>
    names.includes(v as T) ? (v as T) : bad(where, `must be ${names.join(', ')}`);
const TEXT_TYPES: readonly TextType[] = ['static', 'dynamic', 'input'];
const TEXT_ORIENTATIONS: readonly TextOrientation[] = ['horizontal', 'verticalRightToLeft', 'verticalLeftToRight'];
const TEXT_LINE_TYPES: readonly TextLineType[] = ['singleLine', 'multiline', 'multilineNoWrap', 'password'];
const TEXT_MODES: readonly TextRenderingMode[] = ['device', 'bitmap', 'standard', 'advanced', 'customThicknessSharpness'];
const TEXT_ALIGNMENTS: readonly TextAlignment[] = ['left', 'right', 'center', 'justify'];
const TEXT_POSITIONS: readonly CharacterPosition[] = ['normal', 'superscript', 'subscript'];
const asNumber = (v: unknown, where: string): number => (isNum(v) ? v : bad(where, 'must be a number'));
/** Um campo obrigatório de um objeto, com o caminho no erro. */
const need = <T>(o: Obj, key: string, where: string, read: (v: unknown, where: string) => T): T => (o[key] === undefined ? bad(`${where}.${key}`, 'is missing') : read(o[key], `${where}.${key}`));

function readTextRun(v: unknown, where: string): TextRun {
  const o = asObj(v, where);
  const charSet = field(o, 'charSet', where, (x, p) => (isNum(x) && Number.isInteger(x) && x >= 0 && x <= 255 ? x : bad(p, 'must be a whole number from 0 to 255')), () => 0);
  return {
    characters: need(o, 'characters', where, asText),
    face: need(o, 'face', where, asText),
    postScript: need(o, 'postScript', where, asText),
    fontKind: need(o, 'fontKind', where, (x, p) => asInt(x, p, 0)),
    pitchFamily: need(o, 'pitchFamily', where, (x, p) => (isNum(x) && Number.isInteger(x) && x >= 0 && x <= 255 ? x : bad(p, 'must be a whole number from 0 to 255'))),
    ...(charSet ? { charSet } : {}),
    size: need(o, 'size', where, asNotNegative),
    bold: need(o, 'bold', where, asBool),
    italic: need(o, 'italic', where, asBool),
    fillColor: need(o, 'fillColor', where, asPaintColor),
    letterSpacing: need(o, 'letterSpacing', where, asNumber),
    lineSpacing: need(o, 'lineSpacing', where, asNumber),
    alignment: need(o, 'alignment', where, oneOf(TEXT_ALIGNMENTS)),
    indent: need(o, 'indent', where, asNumber),
    leftMargin: need(o, 'leftMargin', where, asNumber),
    rightMargin: need(o, 'rightMargin', where, asNumber),
    autoKern: need(o, 'autoKern', where, asBool),
    characterPosition: need(o, 'characterPosition', where, oneOf(TEXT_POSITIONS)),
    rotation: need(o, 'rotation', where, asBool),
    url: need(o, 'url', where, asText),
    target: need(o, 'target', where, asText),
  };
}

/** O campo de texto gravado: tipos, faixas e listas validados; devolve o TextField igual ao gravado. */
function readTextField(o: Obj, where: string): TextField {
  const area = need(o, 'area', where, (x, p) => {
    const a = asArray(x, p);
    if (a.length !== 4 || !a.every(isNum)) return bad(p, 'must be four numbers');
    return { minX: a[0] as number, minY: a[1] as number, maxX: a[2] as number, maxY: a[3] as number };
  });
  const embedRanges = need(o, 'embedRanges', where, (x, p) => {
    const list = asArray(x, p).map((n, i) => asInt(n, `${p}[${i}]`, 1));
    return list.every((n, i) => i === 0 || n > list[i - 1]!) ? list : bad(p, 'must be in increasing order');
  });
  const runs = need(o, 'runs', where, (x, p) => {
    const list = asArray(x, p).map((r, i) => readTextRun(r, `${p}[${i}]`));
    return list.length > 0 ? list : bad(p, 'must have at least one run');
  });
  const accessibility = field<TextAccessibility | null>(
    o,
    'accessibility',
    where,
    (x, p) => {
      const a = asObj(x, p);
      return { silent: need(a, 'silent', p, asBool), name: need(a, 'name', p, asText), description: need(a, 'description', p, asText), shortcut: need(a, 'shortcut', p, asText), tabIndex: need(a, 'tabIndex', p, asText) };
    },
    () => null,
  );
  const filters = field<readonly Filter[]>(o, 'filters', where, readFilters, () => []);
  return {
    textType: need(o, 'textType', where, oneOf(TEXT_TYPES)),
    area,
    autoExpand: need(o, 'autoExpand', where, asBool),
    orientation: need(o, 'orientation', where, oneOf(TEXT_ORIENTATIONS)),
    lineType: need(o, 'lineType', where, oneOf(TEXT_LINE_TYPES)),
    renderingMode: need(o, 'renderingMode', where, oneOf(TEXT_MODES)),
    antiAliasThickness: need(o, 'antiAliasThickness', where, asNumber),
    antiAliasSharpness: need(o, 'antiAliasSharpness', where, asNumber),
    selectable: need(o, 'selectable', where, asBool),
    renderAsHTML: need(o, 'renderAsHTML', where, asBool),
    border: need(o, 'border', where, asBool),
    scrollable: need(o, 'scrollable', where, asBool),
    name: need(o, 'name', where, asText),
    variableName: need(o, 'variableName', where, asText),
    maxCharacters: need(o, 'maxCharacters', where, (x, p) => asInt(x, p, 0)),
    embedRanges,
    embeddedCharacters: need(o, 'embeddedCharacters', where, asText),
    ...(accessibility ? { accessibility } : {}),
    // Filtros do campo; valor inválido é arquivo danificado, como na instância.
    ...(filters.length ? { filters } : {}),
    runs,
  };
}

function readGroup(v: unknown, where: string): GroupElement {
  const o = asObj(v, where);
  if (o.type === 'text') {
    const text = readTextField(o, where);
    const matrix = field<Matrix | null>(o, 'matrix', where, asMatrix, () => null);
    const locked = field(o, 'locked', where, asBool, () => false);
    const pivot = field<Point | null>(o, 'pivot', where, asPoint, () => null);
    return {
      kind: 'group',
      shape: { edges: [] },
      elements: [],
      text,
      ...(matrix ? { matrix } : {}),
      ...(locked ? { locked: true as const } : {}),
      ...(pivot ? { pivot } : {}),
    };
  }
  if (o.type === 'bitmap') {
    const mediaId = asText(o.media, `${where}.media`);
    if (!knownBitmaps.has(mediaId)) bad(`${where}.media`, 'must name a library bitmap');
    const matrix = field<Matrix | null>(o, 'matrix', where, asMatrix, () => null);
    const locked = field(o, 'locked', where, asBool, () => false);
    const pivot = field<Point | null>(o, 'pivot', where, asPoint, () => null);
    // O tamanho vem do item da Library, de resolveInstances.
    return {
      kind: 'group',
      shape: { edges: [] },
      elements: [],
      bitmap: { mediaId, width: 0, height: 0 },
      ...(matrix ? { matrix } : {}),
      ...(locked ? { locked: true as const } : {}),
      ...(pivot ? { pivot } : {}),
    };
  }
  if (o.type === 'video') {
    const mediaId = asText(o.media, `${where}.media`);
    if (!knownVideos.has(mediaId)) bad(`${where}.media`, 'must name a library video');
    const width = isNum(o.width) ? o.width : bad(`${where}.width`, 'must be a number');
    const height = isNum(o.height) ? o.height : bad(`${where}.height`, 'must be a number');
    const name = field<string | undefined>(o, 'name', where, asText, () => undefined);
    const matrix = field<Matrix | null>(o, 'matrix', where, asMatrix, () => null);
    const locked = field(o, 'locked', where, asBool, () => false);
    const pivot = field<Point | null>(o, 'pivot', where, asPoint, () => null);
    return {
      kind: 'group',
      shape: { edges: [] },
      elements: [],
      video: { mediaId, width, height, ...(name ? { name } : {}) },
      ...(matrix ? { matrix } : {}),
      ...(locked ? { locked: true as const } : {}),
      ...(pivot ? { pivot } : {}),
    };
  }
  if (o.type === 'instance') {
    const symbolId = asText(o.symbol, `${where}.symbol`);
    if (!knownSymbols.has(symbolId)) bad(`${where}.symbol`, 'must name a library symbol');
    const type = asSymbolType(o.behavior, `${where}.behavior`);
    const matrix = field<Matrix | null>(o, 'matrix', where, asMatrix, () => null);
    const locked = field(o, 'locked', where, asBool, () => false);
    const pivot = field<Point | null>(o, 'pivot', where, asPoint, () => null);
    const colorEffect = field<ColorEffect | null>(o, 'colorEffect', where, readColorEffect, () => null);
    const loop = field<'playOnce' | 'singleFrame' | null>(o, 'loop', where, (x, p) => (x === 'playOnce' || x === 'singleFrame' ? x : bad(p, 'must be playOnce or singleFrame')), () => null);
    const firstFrame = field(o, 'firstFrame', where, (x, p) => (isNum(x) && Number.isInteger(x) && x >= 0 && x <= 2147483646 ? x : bad(p, 'must be a whole number from 0 to 2147483646')), () => 0);
    const tracking = field<'menuItem' | null>(o, 'tracking', where, (x, p) => (x === 'menuItem' ? x : bad(p, 'must be menuItem')), () => null);
    // Filtros e Blending só valem em Movie Clip e Button; num Graphic as chaves são ignoradas. Valor inválido é arquivo danificado.
    const filters = field<readonly Filter[]>(o, 'filters', where, readFilters, () => []);
    const blend = field<Exclude<BlendMode, 'normal'> | null>(o, 'blend', where, (x, p) => (isBlendMode(x) && x !== 'normal' ? x : bad(p, 'must be a blend mode')), () => null);
    // Cache as bitmap, `true` ou ausente; outro valor é arquivo danificado. Num Graphic a chave é ignorada.
    const cache = field<true | null>(o, 'cacheAsBitmap', where, (x, p) => (x === true ? true : bad(p, 'must be true')), () => null);
    const accepts = type !== 'graphic';
    // O conteúdo vem depois, de resolveInstances.
    return {
      kind: 'group',
      shape: { edges: [] },
      elements: [],
      instance: {
        symbolId,
        type,
        ...(colorEffect ? { colorEffect } : {}),
        ...(loop ? { loop } : {}),
        ...(firstFrame ? { firstFrame } : {}),
        ...(tracking ? { tracking } : {}),
        ...(accepts && filters.length ? { filters } : {}),
        ...(accepts && blend ? { blendMode: blend } : {}),
        ...(accepts && cache ? { cacheAsBitmap: true as const } : {}),
      },
      ...(matrix ? { matrix } : {}),
      ...(locked ? { locked: true as const } : {}),
      ...(pivot ? { pivot } : {}),
    };
  }
  if (o.type !== 'group') bad(`${where}.type`, 'must be group, instance, bitmap, video or text');
  const runs = readRunTable(o, where);
  const drawingObject = field(o, 'drawingObject', where, asBool, () => false);
  const matrix = field<Matrix | null>(o, 'matrix', where, asMatrix, () => null);
  const locked = field(o, 'locked', where, asBool, () => false);
  const pivot = field<Point | null>(o, 'pivot', where, asPoint, () => null);
  return {
    kind: 'group',
    shape: { edges: field(o, 'edges', where, (x, p) => asArray(x, p).map((e, j) => readEdge(e, `${p}[${j}]`, runs)), () => []) },
    elements: field(o, 'elements', where, (x, p) => asArray(x, p).map((g, j) => readGroup(g, `${p}[${j}]`)), () => []),
    ...(drawingObject ? { drawingObject: true as const } : {}),
    ...(matrix ? { matrix } : {}),
    ...(locked ? { locked: true as const } : {}),
    ...(pivot ? { pivot } : {}),
  };
}

const SOUND_SYNC_NAMES: readonly SoundSync[] = ['event', 'start', 'stop', 'stream'];
const SOUND_EFFECT_NAMES: readonly SoundEffect[] = ['none', 'left', 'right', 'fadeRight', 'fadeLeft', 'fadeIn', 'fadeOut', 'custom'];
const asUint = (v: unknown, where: string, max: number): number => (isNum(v) && Number.isInteger(v) && v >= 0 && v <= max ? v : bad(where, `must be a whole number from 0 to ${max}`));

/** O som do keyframe: ausente ou null = sem som; campo ausente = o da fábrica. A referência do item é conferida pelo checkDocument. */
function readSound(o: Obj, where: string): FrameSound | undefined {
  if (o.sound === undefined || o.sound === null) return undefined;
  const w = `${where}.sound`;
  const s = asObj(o.sound, w);
  const media = field<string | undefined>(s, 'media', w, (x, p) => (typeof x === 'string' && x !== '' ? x : bad(p, 'must name a library item')), () => undefined);
  const envelope = field<SoundEnvelopePoint[]>(
    s,
    'envelope',
    w,
    (x, p) =>
      asArray(x, p).map((pt, i) => {
        const q = `${p}[${i}]`;
        if (!Array.isArray(pt) || pt.length !== 3) return bad(q, 'must be three numbers');
        return { at: asUint(pt[0], q, 0xffffffff), left: asUint(pt[1], q, 65535), right: asUint(pt[2], q, 65535) };
      }),
    () => [],
  );
  const known = <T,>(names: readonly T[], what: string) => (x: unknown, p: string): T => (names.includes(x as T) ? (x as T) : bad(p, what));
  return {
    ...(media !== undefined ? { mediaId: media } : {}),
    sync: field(s, 'sync', w, known(SOUND_SYNC_NAMES, 'must be event, start, stop or stream'), () => FACTORY_FRAME_SOUND.sync),
    repeat: field(s, 'repeat', w, (x, p) => asUint(x, p, SOUND_REPEAT_MAX), () => FACTORY_FRAME_SOUND.repeat),
    effect: field(s, 'effect', w, known(SOUND_EFFECT_NAMES, 'must be a sound effect'), () => FACTORY_FRAME_SOUND.effect),
    envelope,
    in: field(s, 'in', w, (x, p) => asUint(x, p, 0xffffffff), () => FACTORY_FRAME_SOUND.in),
    out: field(s, 'out', w, (x, p) => asUint(x, p, 0xffffffff), () => FACTORY_FRAME_SOUND.out),
    tail: field(s, 'tail', w, (x, p) => asUint(x, p, 65535), () => FACTORY_FRAME_SOUND.tail),
  };
}

const TWEENS: readonly TweenKind[] = ['none', 'classic', 'shape'];

/** O rótulo do keyframe: ausente = sem rótulo; `name` texto não vazio e `type` da lista. */
function readLabel(o: Obj, where: string): FrameLabel | undefined {
  if (o.label === undefined || o.label === null) return undefined;
  const w = `${where}.label`;
  const l = asObj(o.label, w);
  const name = field(l, 'name', w, asText, () => '');
  if (name === '') bad(`${w}.name`, 'must not be empty');
  const type = field<FrameLabelType>(l, 'type', w, (x, p) => (x === 'name' || x === 'comment' || x === 'anchor' ? x : bad(p, 'must be name, comment or anchor')), () => 'name');
  return { name, type };
}

const EASE_PROPERTIES: readonly ('all' | EaseProperty)[] = ['all', 'position', 'rotation', 'scale', 'color', 'filters'];

/** Uma curva do Custom Ease: 3k + 1 pontos (k ≥ 1) de números, de (0, 0) a (1, 1) com o x das pontas crescente. */
function readEaseCurve(v: unknown, where: string): EaseCurve {
  const list = asArray(v, where).map((p, i) => asPoint(p, `${where}[${i}]`));
  if (list.length < 4 || (list.length - 1) % 3 !== 0) bad(where, 'must have 3k + 1 points, with k at least 1');
  const [first, last] = [list[0]!, list.at(-1)!];
  if (first[0] !== 0 || first[1] !== 0 || last[0] !== 1 || last[1] !== 1) bad(where, 'must go from (0, 0) to (1, 1)');
  for (let i = 3; i < list.length; i += 3) if (list[i]![0] < list[i - 3]![0]) bad(`${where}[${i}]`, 'must not be left of the previous point');
  return list;
}

function readClassic(v: unknown, where: string): ClassicTweenOptions {
  const o = asObj(v, where);
  const rotate = field<ClassicTweenOptions['rotate']>(
    o,
    'rotate',
    where,
    (x, p) => (x === 'none' || x === 'auto' || x === 'cw' || x === 'ccw' ? x : bad(p, 'must be none, auto, cw or ccw')),
    () => FACTORY_CLASSIC.rotate,
  );
  const times = field(o, 'times', where, (x, p) => (isNum(x) && Number.isInteger(x) && x >= 0 && x <= 999 ? x : bad(p, 'must be a whole number from 0 to 999')), () => 0);
  let customEase: CustomEase | undefined;
  if (o.customEase !== undefined && o.customEase !== null) {
    const w = `${where}.customEase`;
    const c = asObj(o.customEase, w);
    const curvesObj = asObj(c.curves ?? {}, `${w}.curves`);
    const curves: Partial<Record<'all' | EaseProperty, EaseCurve>> = {};
    for (const key of EASE_PROPERTIES) if (curvesObj[key] !== undefined) curves[key] = readEaseCurve(curvesObj[key], `${w}.curves.${key}`);
    customEase = { single: field(c, 'single', w, asBool, () => true), curves };
  }
  return {
    rotate,
    times,
    scale: field(o, 'scale', where, asBool, () => true),
    sync: field(o, 'sync', where, asBool, () => true),
    snap: field(o, 'snap', where, asBool, () => true),
    ...(field(o, 'orient', where, asBool, () => false) ? { orient: true as const } : {}),
    ...(customEase ? { customEase } : {}),
  };
}

function readKeyframes(v: unknown, where: string): Keyframe[] {
  const list = asArray(v, where);
  // Camada comum sem quadros (Shift+F5 em todos): [] vale; só a chave ausente dá o keyframe vazio padrão.
  let expectedStart = 0;
  return list.map((item, i) => {
    const w = `${where}[${i}]`;
    const o = asObj(item, w);
    const start = field(o, 'start', w, (x, p) => asInt(x, p, 0), () => expectedStart);
    if (start !== expectedStart) bad(`${w}.start`, `must be ${expectedStart} (keyframes cannot overlap or leave gaps)`);
    const duration = field(o, 'duration', w, (x, p) => asInt(x, p, 1), () => 1);
    expectedStart = start + duration;
    const runs = readRunTable(o, w);
    const label = readLabel(o, w);
    const sound = readSound(o, w);
    const tween = field(o, 'tween', w, (x, p) => (TWEENS.includes(x as TweenKind) ? (x as TweenKind) : bad(p, 'must be none, classic or shape')), () => 'none' as TweenKind);
    // Ease e Blend só valem com tween (e o Blend só no Shape Tween); sem tween são descartados.
    const ease = field(o, 'ease', w, (x, p) => (typeof x === 'number' && Number.isInteger(x) && x >= -100 && x <= 100 ? x : bad(p, 'must be an integer from -100 to 100')), () => 0);
    const blend = field<'distributive' | 'angular'>(o, 'blend', w, (x, p) => (x === 'distributive' || x === 'angular' ? x : bad(p, 'must be distributive or angular')), () => 'distributive');
    // As opções do Classic Tween só valem com tween 'classic'; ausentes = de fábrica. withTweenPart normaliza o resto.
    const classic = tween === 'classic' && o.classic !== undefined && o.classic !== null ? readClassic(o.classic, `${w}.classic`) : undefined;
    // Shape hints (só no Shape Tween; `[]` = ausente, tween ≠ shape descarta).
    const hints = field<ShapeHint[]>(o, 'hints', w, readHints, () => []);
    const base: Keyframe = {
      start,
      duration,
      tween: 'none',
      ...(label ? { label } : {}),
      shape: { edges: field(o, 'edges', w, (x, p) => asArray(x, p).map((e, j) => readEdge(e, `${p}[${j}]`, runs)), () => []) },
      elements: field(o, 'elements', w, (x, p) => asArray(x, p).map((g, j) => readGroup(g, `${p}[${j}]`)), () => []),
    };
    const made = withFrameSound(withTweenPart(base, tween === 'none' ? null : { tween, ease, ...(blend === 'angular' ? { blend: 'angular' as const } : {}), ...(classic ? { classic } : {}) }), sound ?? null);
    return tween === 'shape' && hints.length > 0 ? { ...made, hints } : made;
  });
}

function readHints(v: unknown, where: string): ShapeHint[] {
  const list = asArray(v, where);
  if (list.length > 26) bad(where, 'must have at most 26 shape hints');
  return list.map((item, i) => {
    const o = asObj(item, `${where}[${i}]`);
    return { start: asPoint(o.start, `${where}[${i}].start`), end: asPoint(o.end, `${where}[${i}].end`) };
  });
}

function readLayer(v: unknown, where: string, index: number): Layer {
  const o = asObj(v, where);
  const d = createLayer(index + 1);
  const layerType = field<LayerType>(o, 'type', where, (x, p) => (x === 'normal' || x === 'folder' || x === 'mask' || x === 'masked' || x === 'guide' || x === 'guided' ? x : bad(p, 'must be normal, folder, mask, masked, guide or guided')), () => 'normal');
  const folder = layerType === 'folder';
  const expanded = field(o, 'expanded', where, asBool, () => true);
  const span = folder ? field<number | undefined>(o, 'span', where, (x, p) => asInt(x, p, 1), () => undefined) : undefined;
  return {
    id: field(o, 'id', where, asText, () => d.id),
    name: field(o, 'name', where, asText, () => d.name),
    layerType,
    parentId: o.parent === undefined || o.parent === null ? null : asText(o.parent, `${where}.parent`),
    // Só a pasta abre e fecha: numa camada comum a chave não vale.
    expanded: folder ? expanded : true,
    height: field<LayerHeight>(o, 'height', where, (x, p) => (x === 100 || x === 200 || x === 300 ? x : bad(p, 'must be 100, 200 or 300')), () => 100),
    visible: field(o, 'visible', where, asBool, () => d.visible),
    locked: field(o, 'locked', where, asBool, () => d.locked),
    outline: field(o, 'outline', where, asBool, () => d.outline),
    outlineColor: field(o, 'outlineColor', where, asColor, () => d.outlineColor),
    // A pasta não tem quadros: a chave, se vier, é ignorada.
    keyframes: folder ? [] : field(o, 'keyframes', where, readKeyframes, () => d.keyframes),
    ...(span !== undefined ? { folderSpan: span } : {}),
  };
}

const GUIDE_DIRECTIONS: readonly Guide['direction'][] = ['horizontal', 'vertical'];
const GUIDE_ACCURACIES: readonly GuideAccuracy[] = ['mustBeClose', 'normal', 'canBeDistant'];

/** A lista de guias de uma timeline (posição em px, finita). */
function readGuides(v: unknown, where: string): Guide[] {
  return asArray(v, where).map((item, i) => {
    const o = asObj(item, `${where}[${i}]`);
    const direction = GUIDE_DIRECTIONS.includes(o.direction as Guide['direction']) ? (o.direction as Guide['direction']) : bad(`${where}[${i}].direction`, 'must be horizontal or vertical');
    return { direction, at: isNum(o.at) ? o.at : bad(`${where}[${i}].at`, 'must be a number') };
  });
}

/** Show, Lock, Snap, cor e Snap accuracy da janela Edit Guides; a cor canônica. */
function readGuideSettings(v: unknown, where: string): GuideSettings {
  const o = asObj(v, where);
  const accuracy = GUIDE_ACCURACIES.includes(o.accuracy as GuideAccuracy) ? (o.accuracy as GuideAccuracy) : bad(`${where}.accuracy`, 'must be mustBeClose, normal or canBeDistant');
  return normalizeGuideSettings({
    color: asPaintColor(o.color, `${where}.color`),
    show: asBool(o.show, `${where}.show`),
    lock: asBool(o.lock, `${where}.lock`),
    snap: asBool(o.snap, `${where}.snap`),
    accuracy,
  });
}

/** A grade; o espaçamento é um múltiplo do twip de 1 a 288 px e a cor canônica. */
function readGridSettings(v: unknown, where: string): GridSettings {
  const o = asObj(v, where);
  const accuracy = GRID_ACCURACY_ITEMS.some((i) => i.id === o.accuracy) ? (o.accuracy as GridAccuracy) : bad(`${where}.accuracy`, 'must be mustBeClose, normal, canBeDistant or alwaysSnap');
  const spacing = (x: unknown, at: string): number =>
    isNum(x) && x >= GRID_SPACING_RANGE.min && x <= GRID_SPACING_RANGE.max && Math.abs(x * 20 - Math.round(x * 20)) < 1e-6 ? x : bad(at, `must be a multiple of 0.05 between ${GRID_SPACING_RANGE.min} and ${GRID_SPACING_RANGE.max}`);
  return {
    color: asPaintColor(o.color, `${where}.color`),
    show: asBool(o.show, `${where}.show`),
    snap: asBool(o.snap, `${where}.snap`),
    horizontal: spacing(o.horizontal, `${where}.horizontal`),
    vertical: spacing(o.vertical, `${where}.vertical`),
    accuracy,
  };
}

/** Stage border, Object spacing e centros (inteiros de 0 a 1440). */
function readSnapAlignSettings(v: unknown, where: string): SnapAlignSettings {
  const o = asObj(v, where);
  const px = (x: unknown, at: string): number => (isNum(x) && Number.isInteger(x) && x >= SNAP_ALIGN_FIELD_RANGE.min && x <= SNAP_ALIGN_FIELD_RANGE.max ? x : bad(at, `must be a whole number between ${SNAP_ALIGN_FIELD_RANGE.min} and ${SNAP_ALIGN_FIELD_RANGE.max}`));
  return {
    stageBorder: px(o.stageBorder, `${where}.stageBorder`),
    spacingH: px(o.spacingH, `${where}.spacingH`),
    spacingV: px(o.spacingV, `${where}.spacingV`),
    hCenter: asBool(o.hCenter, `${where}.hCenter`),
    vCenter: asBool(o.vCenter, `${where}.vCenter`),
  };
}

function readCounters(v: unknown, where: string): LayerCounters {
  const o = asObj(v, where);
  return { layers: asInt(o.layers, `${where}.layers`, 0), folders: asInt(o.folders, `${where}.folders`, 0), created: asInt(o.created, `${where}.created`, 0) };
}

function readTimeline(v: unknown, where: string, index: number): Timeline {
  const o = asObj(v, where);
  const layers = field(
    o,
    'layers',
    where,
    (x, p) => {
      const list = asArray(x, p);
      if (list.length === 0) bad(p, 'must have at least one layer');
      const read = list.map((l, i) => readLayer(l, `${p}[${i}]`, i));
      // Ids únicos, pai que é uma pasta de cima com as filhas em bloco, pasta sem quadros.
      const broken = checkLayerTree(read);
      if (broken) throw new Damaged(`The document is damaged: ${p}${broken}.`);
      return read;
    },
    () => [createLayer(1)],
  );
  const counters = field<LayerCounters | null>(o, 'counters', where, readCounters, () => null);
  const guides = field<Guide[]>(o, 'guides', where, readGuides, () => []);
  return { name: field(o, 'name', where, asText, () => `Scene ${index + 1}`), layers, ...(counters ? { counters } : {}), ...(guides.length ? { guides } : {}) };
}

/** As telas. As regras da árvore (raiz, mãe antes da filha, nomes, uma tela atual) são do checkDocument; aqui só a forma de cada campo. */
function readScreens(root: Obj): ScreenTree | undefined {
  if (root.screens === undefined) return undefined;
  const o = asObj(root.screens, 'screens');
  const list = asArray(o.screens, 'screens.screens');
  const screens = list.map((item, i): Screen => {
    const w = `screens.screens[${i}]`;
    const x = asObj(item, w);
    const screenType = field<'Slide' | 'Form' | undefined>(x, 'screenType', w, (v, p) => (v === 'Slide' || v === 'Form' ? v : bad(p, 'must be Slide or Form')), () => undefined);
    const className = field<string | undefined>(x, 'className', w, asText, () => undefined);
    const instanceName = field<string | undefined>(x, 'instanceName', w, asText, () => undefined);
    const componentXml = field<string | undefined>(x, 'componentXml', w, asText, () => undefined);
    const script = field<string | undefined>(x, 'script', w, asText, () => undefined);
    const params = field<ScreenParam[]>(
      x,
      'params',
      w,
      (v, p) =>
        asArray(v, p).map((q, j): ScreenParam => {
          const pw = `${p}[${j}]`;
          const po = asObj(q, pw);
          const value = Array.isArray(po.value) ? po.value.map((t, k) => asText(t, `${pw}.value[${k}]`)) : asText(po.value, `${pw}.value`);
          const listIndex = field<number | undefined>(po, 'listIndex', pw, (n, np) => asInt(n, np, 0), () => undefined);
          return { name: asText(po.name, `${pw}.name`), valueType: asText(po.valueType, `${pw}.valueType`), value, ...(listIndex !== undefined ? { listIndex } : {}) };
        }),
      () => [],
    );
    const timeline = x.timeline === undefined ? undefined : readTimeline(x.timeline, `${w}.timeline`, i);
    const hidden = field<boolean | undefined>(x, 'hidden', w, asBool, () => undefined);
    const screen: Screen = {
      id: asText(x.id, `${w}.id`),
      name: asText(x.name, `${w}.name`),
      parent: x.parent === null ? null : asText(x.parent, `${w}.parent`),
      ...(screenType ? { screenType } : {}),
      ...(className ? { className } : {}),
      ...(instanceName !== undefined ? { instanceName } : {}),
      matrix: asMatrix(x.matrix, `${w}.matrix`),
      params,
      ...(componentXml ? { componentXml } : {}),
      ...(script ? { script } : {}),
      ...(timeline ? { timeline } : {}),
    };
    return hidden === undefined ? screen : withScreenHidden(screen, hidden);
  });
  return { sceneName: asText(o.sceneName, 'screens.sceneName'), screens };
}

/** As pastas da Library: ids únicos (também contra os símbolos, lidos depois), `folder` que nomeia uma pasta e nenhuma pasta dentro de si. */
function readFolders(root: Obj): LibraryFolder[] {
  if (root.libraryFolders === undefined) return [];
  const list = asArray(root.libraryFolders, 'libraryFolders');
  const ids = new Set<string>();
  list.forEach((item, i) => {
    const id = asText(asObj(item, `libraryFolders[${i}]`).id, `libraryFolders[${i}].id`);
    if (ids.has(id)) bad(`libraryFolders[${i}].id`, 'must be unique');
    ids.add(id);
  });
  const folders = list.map((item, i): LibraryFolder => {
    const w = `libraryFolders[${i}]`;
    const o = asObj(item, w);
    const folder = field<string | undefined>(o, 'folder', w, asText, () => undefined);
    if (folder !== undefined && !ids.has(folder)) bad(`${w}.folder`, 'must name a library folder');
    const expanded = field(o, 'expanded', w, asBool, () => false);
    return { id: asText(o.id, `${w}.id`), name: asText(o.name, `${w}.name`), ...(folder !== undefined ? { folder } : {}), ...(expanded ? { expanded: true as const } : {}) };
  });
  const parents = new Map(folders.map((f) => [f.id, f.folder]));
  folders.forEach((f, i) => {
    const seen = new Set<string>();
    for (let at: string | undefined = f.id; at !== undefined; at = parents.get(at)) {
      if (seen.has(at)) bad(`libraryFolders[${i}].folder`, 'must not contain itself');
      seen.add(at);
    }
  });
  return folders;
}

function readLibrary(root: Obj, folders: readonly LibraryFolder[]): SymbolItem[] {
  if (root.library === undefined) return [];
  const list = asArray(root.library, 'library');
  const ids = new Set<string>(folders.map((f) => f.id));
  const folderIds = new Set(folders.map((f) => f.id));
  // Os ids vêm antes de qualquer conteúdo: uma instância pode apontar para um símbolo que vem depois na lista.
  list.forEach((item, i) => {
    const id = asText(asObj(item, `library[${i}]`).id, `library[${i}].id`);
    if (ids.has(id)) bad(`library[${i}].id`, 'must be unique');
    ids.add(id);
  });
  knownSymbols = new Set(list.map((item) => (item as Obj).id as string));
  return list.map((item, i) => {
    const w = `library[${i}]`;
    const o = asObj(item, w);
    const name = asText(o.name, `${w}.name`);
    const folder = field<string | undefined>(o, 'folder', w, asText, () => undefined);
    if (folder !== undefined && !folderIds.has(folder)) bad(`${w}.folder`, 'must name a library folder');
    const modified = field<number | undefined>(o, 'modified', w, (v, where) => (isNum(v) ? v : bad(where, 'must be a number')), () => undefined);
    const timeline = readTimeline(o.timeline, `${w}.timeline`, 0);
    const symbolType = asSymbolType(o.type, `${w}.type`);
    // O Type Hatch é um Graphic marcado: a marca só vale `true` e só num Graphic.
    if (o.hatch !== undefined && (o.hatch !== true || symbolType !== 'graphic')) bad(`${w}.hatch`, 'must be true and only on a graphic');
    return {
      id: asText(o.id, `${w}.id`),
      name,
      symbolType,
      ...(o.hatch === true ? { hatch: true as const } : {}),
      timeline: { ...timeline, name },
      ...(folder !== undefined ? { folder } : {}),
      ...(modified !== undefined ? { modified } : {}),
    };
  });
}

const wholeNumber = (min: number, max: number) => (x: unknown, p: string): number => (isNum(x) && Number.isInteger(x) && x >= min && x <= max ? x : bad(p, `must be a whole number from ${min} to ${max}`));

/** Os bytes em base64 de um item de mídia; texto que não é base64 é arquivo danificado. */
const asBytes = (x: unknown, p: string): Uint8Array => base64ToBytes(asText(x, p)) ?? bad(p, 'must be base64');

/** Os ids de bitmap antes de qualquer conteúdo: um elemento pode apontar para uma mídia que vem depois na lista. */
function bitmapIdsOf(root: Obj): Set<string> {
  if (root.media === undefined) return new Set();
  return new Set(asArray(root.media, 'media').flatMap((item, i) => (asObj(item, `media[${i}]`).kind === 'bitmap' ? [asText((item as Obj).id, `media[${i}].id`)] : [])));
}

/** Os ids de vídeo antes de qualquer conteúdo, como os de bitmap. */
function videoIdsOf(root: Obj): Set<string> {
  if (root.media === undefined) return new Set();
  return new Set(asArray(root.media, 'media').flatMap((item, i) => (asObj(item, `media[${i}]`).kind === 'video' ? [asText((item as Obj).id, `media[${i}].id`)] : [])));
}

/**
 * Bitmaps e sons. Ids únicos entre símbolos, pastas e mídias; `folder` que nomeia uma pasta; largura e altura inteiras de 1 em
 * diante; JPEG que começa com ff d8 e tem SOF; PCM com o tamanho exato; base64 válido.
 */
function readMedia(root: Obj, folders: readonly LibraryFolder[], library: readonly SymbolItem[]): MediaItem[] {
  if (root.media === undefined) return [];
  const list = asArray(root.media, 'media');
  const ids = new Set<string>([...folders.map((f) => f.id), ...library.map((i) => i.id)]);
  const folderIds = new Set(folders.map((f) => f.id));
  return list.map((item, i): MediaItem => {
    const w = `media[${i}]`;
    const o = asObj(item, w);
    const id = asText(o.id, `${w}.id`);
    if (ids.has(id)) bad(`${w}.id`, 'must be unique');
    ids.add(id);
    const name = asText(o.name, `${w}.name`);
    const folder = field<string | undefined>(o, 'folder', w, asText, () => undefined);
    if (folder !== undefined && !folderIds.has(folder)) bad(`${w}.folder`, 'must name a library folder');
    const modified = field<number | undefined>(o, 'modified', w, (v, where) => (isNum(v) ? v : bad(where, 'must be a number')), () => undefined);
    const sourcePath = field<string | undefined>(o, 'source', w, asText, () => undefined);
    const place = { id, name, ...(folder !== undefined ? { folder } : {}), ...(modified !== undefined ? { modified } : {}), ...(sourcePath !== undefined ? { sourcePath } : {}) };
    if (o.kind === 'font') {
      const size = isNum(o.size) ? o.size : bad(`${w}.size`, 'must be a number');
      if (size < FONT_SIZE_RANGE[0] || size > FONT_SIZE_RANGE[1]) bad(`${w}.size`, `must be from ${FONT_SIZE_RANGE[0]} to ${FONT_SIZE_RANGE[1]}`);
      return {
        kind: 'font',
        id,
        name,
        ...(folder !== undefined ? { folder } : {}),
        ...(modified !== undefined ? { modified } : {}),
        family: asText(o.family, `${w}.family`),
        font: asText(o.font, `${w}.font`),
        style: typeof o.style === 'string' ? o.style : bad(`${w}.style`, 'must be text'),
        fauxBold: field(o, 'fauxBold', w, asBool, () => false),
        fauxItalic: field(o, 'fauxItalic', w, asBool, () => false),
        bitmapText: field(o, 'bitmapText', w, asBool, () => false),
        size,
      };
    }
    if (o.kind === 'sound') {
      const rate = wholeNumber(0, 3)(o.rate, `${w}.rate`) as 0 | 1 | 2 | 3;
      const bits = o.bits === 8 || o.bits === 16 ? o.bits : bad(`${w}.bits`, 'must be 8 or 16');
      const stereo = field(o, 'stereo', w, asBool, () => false);
      const sampleCount = wholeNumber(0, 2147483647)(o.samples, `${w}.samples`);
      const samples = asBytes(o.base64, `${w}.base64`);
      if (samples.length !== sampleCount * (stereo ? 2 : 1) * (bits / 8)) bad(`${w}.base64`, 'must have exactly the samples of the sound');
      // O MP3 como veio, só quando o item o tem.
      const mp3 = field<Uint8Array | undefined>(o, 'mp3', w, asBytes, () => undefined);
      const compression = o.compression === undefined ? undefined : readSoundCompression(asObj(o.compression, `${w}.compression`), `${w}.compression`);
      return { kind: 'sound', ...place, rate, bits, stereo, sampleCount, samples, ...(mp3 ? { mp3 } : {}), ...(compression ? { compression } : {}) };
    }
    if (o.kind === 'video') return { kind: 'video', ...place, stream: asBytes(o.base64, `${w}.base64`) };
    if (o.kind !== 'bitmap') return bad(`${w}.kind`, 'must be bitmap, sound, font or video');
    const width = wholeNumber(1, BITMAP_SIDE_MAX)(o.width, `${w}.width`);
    const height = wholeNumber(1, BITMAP_SIDE_MAX)(o.height, `${w}.height`);
    const compression = o.compression === 'photo' || o.compression === 'lossless' ? o.compression : bad(`${w}.compression`, 'must be photo or lossless');
    const quality = field<number | undefined>(o, 'quality', w, wholeNumber(0, 100), () => undefined);
    const smoothing = field(o, 'smoothing', w, asBool, () => false);
    const deblocking = field(o, 'deblocking', w, asBool, () => false);
    const data = asObj(o.data, `${w}.data`);
    const bytes = asBytes(data.base64, `${w}.data.base64`);
    let pixels: BitmapItem['data'];
    if (data.format === 'jpeg') {
      if (!jpegSize(bytes)) bad(`${w}.data.base64`, 'must be a JPEG file');
      pixels = { format: 'jpeg', bytes };
    } else if (data.format === 'lossless') {
      if (bytes.length === 0) bad(`${w}.data.base64`, 'must not be empty');
      pixels = { format: 'lossless', hasAlpha: field(data, 'alpha', `${w}.data`, asBool, () => false), zlib: bytes };
    } else return bad(`${w}.data.format`, 'must be jpeg or lossless');
    return { kind: 'bitmap', ...place, width, height, compression, ...(quality !== undefined ? { quality } : {}), ...(smoothing ? { smoothing: true as const } : {}), ...(deblocking ? { deblocking: true as const } : {}), data: pixels };
  });
}

/** A compressão do som; valor fora da lista é erro de arquivo como os outros campos. */
function readSoundCompression(o: Obj, w: string): SoundCompression {
  const kind = ['default', 'adpcm', 'mp3', 'raw', 'speech'].includes(o.kind as string) ? (o.kind as SoundCompression['kind']) : bad(`${w}.kind`, 'must be default, adpcm, mp3, raw or speech');
  const rate = wholeNumber(0, 3)(o.rate, `${w}.rate`) as 0 | 1 | 2 | 3;
  const adpcmBits = [2, 3, 4, 5].includes(o.adpcmBits as number) ? (o.adpcmBits as 2 | 3 | 4 | 5) : bad(`${w}.adpcmBits`, 'must be 2, 3, 4 or 5');
  const kbps = MP3_BIT_RATES.includes(o.kbps as number) ? (o.kbps as number) : bad(`${w}.kbps`, 'must be an MP3 bit rate');
  const mp3Quality = ['fast', 'medium', 'best'].includes(o.mp3Quality as string) ? (o.mp3Quality as SoundCompression['mp3Quality']) : bad(`${w}.mp3Quality`, 'must be fast, medium or best');
  return { kind, mono: field(o, 'mono', w, asBool, () => false), rate, adpcmBits, kbps, mp3Quality, useImportedMp3: field(o, 'useImportedMp3', w, asBool, () => false) };
}

/** As fontes embutidas; base64 inválido ou bytes que não dão exatamente uma face é arquivo danificado. */
function readEmbeddedFonts(root: Obj): EmbeddedFont[] {
  if (root.fonts === undefined) return [];
  return asArray(root.fonts, 'fonts').map((item, i): EmbeddedFont => {
    const w = `fonts[${i}]`;
    const o = asObj(item, w);
    const font: EmbeddedFont = {
      postScript: asText(o.postScript, `${w}.postScript`),
      family: asText(o.family, `${w}.family`),
      style: typeof o.style === 'string' ? o.style : bad(`${w}.style`, 'must be text'),
      bytes: asBytes(o.base64, `${w}.base64`),
    };
    if (!embeddedFaceInfo(font)) bad(`${w}.base64`, 'must be one font file');
    return font;
  });
}

function readDocument(root: Obj, name: string): Doc {
  const d = createDocument(name);
  const loop = field(root, 'loopPlayback', '', asBool, () => false);
  const playAll = field(root, 'playAllScenes', '', asBool, () => false);
  const simpleButtons = field(root, 'simpleButtons', '', asBool, () => false);
  const soundsMuted = field(root, 'soundsMuted', '', asBool, () => false);
  const previewMode = field(root, 'previewMode', '', asPreviewMode, () => 'antiAliasText' as PreviewMode);
  const pasteboardOff = field(root, 'pasteboardOff', '', asBool, () => false);
  const rulerUnits = field(root, 'rulerUnits', '', asRulerUnit, () => 'pixels' as RulerUnit);
  const rulers = field(root, 'rulers', '', asBool, () => false);
  const embedFonts = field(root, 'embedFonts', '', asBool, () => false);
  const embeddedFonts = readEmbeddedFonts(root);
  const guideSettings = field<GuideSettings>(root, 'guideSettings', '', readGuideSettings, () => FACTORY_GUIDE_SETTINGS);
  const gridSettings = field<GridSettings>(root, 'gridSettings', '', readGridSettings, () => FACTORY_GRID_SETTINGS);
  const snapAlignSettings = field<SnapAlignSettings>(root, 'snapAlignSettings', '', readSnapAlignSettings, () => FACTORY_SNAP_ALIGN_SETTINGS);
  const swatches = field<SwatchList | undefined>(root, 'swatches', '', readSwatches, () => undefined);
  const publish = readPublishSettings(root.publishSettings);
  if ('error' in publish) throw new Damaged(`The document is damaged: ${publish.error}.`);
  const pageSetup = readPageSetup(root.pageSetup);
  if ('error' in pageSetup) throw new Damaged(`The document is damaged: ${pageSetup.error}.`);
  const fileInfo = readFileInfo(root.fileInfo);
  if ('error' in fileInfo) throw new Damaged(`The document is damaged: ${fileInfo.error}.`);
  knownSymbols = new Set();
  knownBitmaps = bitmapIdsOf(root);
  knownVideos = videoIdsOf(root);
  const folders = readFolders(root);
  const library = readLibrary(root, folders);
  const media = readMedia(root, folders, library);
  const timelines = field(
    root,
    'timelines',
    '',
    (x, p) => {
      const list = asArray(x, p);
      if (list.length === 0) bad(p, 'must have at least one scene');
      return list.map((t, i) => readTimeline(t, `${p}[${i}]`, i));
    },
    () => d.timelines,
  );
  const screens = readScreens(root);
  // O próximo número de cena vem depois de todas as cenas; menos que isso é arquivo danificado.
  const nextSceneNumber = field(root, 'nextSceneNumber', '', (v, w) => asInt(v, w, timelines.length + 1), () => undefined as number | undefined);
  const doc: Doc = {
    name,
    width: field(root, 'width', '', asPositive, () => d.width),
    height: field(root, 'height', '', asPositive, () => d.height),
    frameRate: field(root, 'frameRate', '', asPositive, () => d.frameRate),
    backgroundColor: field(root, 'backgroundColor', '', asColor, () => d.backgroundColor),
    timelines,
    ...(loop ? { loopPlayback: true as const } : {}),
    ...(playAll ? { playAllScenes: true as const } : {}),
    ...(simpleButtons ? { simpleButtons: true as const } : {}),
    ...(soundsMuted ? { soundsMuted: true as const } : {}),
    ...(previewMode !== 'antiAliasText' ? { previewMode } : {}),
    ...(pasteboardOff ? { pasteboardOff: true as const } : {}),
    ...(rulerUnits !== 'pixels' ? { rulerUnits } : {}),
    ...(rulers ? { rulers: true as const } : {}),
    ...(embedFonts ? { embedFonts: true as const } : {}),
    ...(embeddedFonts.length ? { embeddedFonts } : {}),
    ...(!sameGuideSettings(guideSettings, FACTORY_GUIDE_SETTINGS) ? { guideSettings } : {}),
    ...(!sameGridSettings(gridSettings, FACTORY_GRID_SETTINGS) ? { gridSettings } : {}),
    ...(!sameSnapAlignSettings(snapAlignSettings, FACTORY_SNAP_ALIGN_SETTINGS) ? { snapAlignSettings } : {}),
    ...(nextSceneNumber !== undefined ? { nextSceneNumber } : {}),
    ...(publish !== FACTORY_PUBLISH ? { publish } : {}),
    ...(pageSetup !== FACTORY_PAGE_SETUP ? { pageSetup } : {}),
    ...(fileInfo !== EMPTY_FILE_INFO ? { fileInfo } : {}),
    ...(swatches && !sameSwatchList(swatches, FACTORY_SWATCHES) ? { swatches } : {}),
    ...(library.length ? { library } : {}),
    ...(folders.length ? { libraryFolders: folders } : {}),
    ...(media.length ? { media } : {}),
    ...(screens ? { screens } : {}),
  };
  // As instâncias nasceram vazias; o parseDocument confere o documento (checkDocument) e só então põe nelas o conteúdo do símbolo.
  return doc;
}

const fail = (code: NflErrorCode, message: string): ParseResult => ({ ok: false, error: { code, message } });

/**
 * Lê um .nfl. Nunca lança: qualquer entrada (JSON inválido, outro programa, versão mais nova,
 * conteúdo quebrado) vira { ok: false } com mensagem para o usuário. `name` vira `doc.name`.
 */
export function parseDocument(text: string, name: string): ParseResult {
  let root: unknown;
  try {
    root = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch {
    return fail('invalid-json', 'The file is not valid JSON.');
  }
  if (!isObj(root) || root.format !== NFL_FORMAT) return fail('not-document', `This is not a ${APP_NAME} document.`);
  const version = root.version;
  if (!isNum(version) || !Number.isInteger(version) || version < 1) {
    return fail('invalid-content', 'The document is damaged: version must be a whole number of at least 1.');
  }
  if (version > NFL_VERSION) {
    return fail('newer-version', `This document was saved in format version ${version}, newer than this ${APP_NAME} can read (version ${NFL_VERSION}).`);
  }
  try {
    const read = readDocument(root, name);
    // O que o leitor aceitou ainda passa pelas regras do modelo (números finitos, twips, ciclos, profundidade) antes de virar aba. Sem a `loops`: o
    // arquivo que o programa grava depois do Envelope sobre uma face pode ter preenchimento aberto e tem de reabrir (SAVED_DOCUMENT_RULES).
    const [problem] = checkDocument(read, 1, SAVED_DOCUMENT_RULES);
    if (problem) return fail('invalid-content', documentDamagedText(problem));
    // As instâncias nasceram vazias: o conteúdo é o do símbolo dela (um símbolo que se contém já foi recusado acima; o try é por segurança).
    try {
      return { ok: true, doc: resolveInstances(read) };
    } catch {
      return fail('invalid-content', 'The document is damaged: library must not contain a symbol that contains itself.');
    }
  } catch (err) {
    return fail('invalid-content', err instanceof Damaged ? err.message : 'The document is damaged.');
  }
}
