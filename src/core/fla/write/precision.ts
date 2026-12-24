// O documento como o .fla o guarda e o leitor o devolve: a prova de "grava e reabre igual" sem passar pelo próprio gravador.
import { applyMatrix, compose, IDENTITY, type Matrix } from '../../affine';
import { ArchiveReader } from '../archive';
import { filtersAsFla } from '../filterRecord';
import { flaFontEntryOf } from '../fontRecord';
import { fontItemFromFla, textFromFla } from '../libraryItems';
import { pivotFromFla } from '../matrices';
import { readTextRecord, writeTextRecord } from '../textRecord';
import { fontItemsOf } from '../../text/fontSymbol';
import type { TextField } from '../../text/field';
import { ArchiveWriter } from './archiveWriter';
import { IDENTITY_FLA_MATRIX } from './elements';
import { documentDifference } from '../../documentDiff';
import { type BitmapItem, type Doc, type GroupElement, type Keyframe, type Layer, type MediaItem, type SoundItem, type SymbolItem, type Timeline, type VideoItem, soundWithoutMedia, timelineFrameCount, withFrameSound } from '../../document';
import { layerCounters } from '../../layers';
import { FACTORY_PUBLISH, setPublishSettings } from '../../publish';
import type { BitmapFill, Edge, Fill, Shape, Stroke } from '../../shape';
import { strokePaintOf, withStrokePaint } from '../../shape';
import { MISSING_BITMAP_FILL_COLOR } from '../../bitmapFill';
import { resolveInstances } from '../../symbol';
import { flaSoundFieldsOf, previewOf, samplesFromPreview, previewStep, soundCompressionFromFla } from '../mediaRecord';
import { flaMediaWritable } from './media';
import { FLA_WRITES_CUSTOM_EASE } from './page';
import { flaTextOf } from './text';
import type { FlaSaveOmissions } from './omissions';

/** Tolerâncias do arquivo: ponto de aresta e controle 1/5120 px, a..d 1/65536, tx/ty e pivô 1 twip (0,05 px). */
export const FLA_RESAVE_TOLERANCE = { unit: 1 / 5120, linear: 1 / 65536, twip: 1 / 20 } as const;

const grid = (v: number, unit: number): number => {
  const g = Math.round(v * unit) / unit;
  return g === 0 ? 0 : g;
};
const quantMatrix = (m: Matrix): Matrix => ({ a: grid(m.a, 65536), b: grid(m.b, 65536), c: grid(m.c, 65536), d: grid(m.d, 65536), tx: grid(m.tx, 20), ty: grid(m.ty, 20) });

/** A matriz do preenchimento de bitmap no arquivo: a..d × 20 a 1/65536 (grade de 1/(20·65536)) e tx, ty ao twip (1/20 px). */
const quantFillMatrix = (m: Matrix): Matrix => ({ a: grid(m.a * 20, 65536) / 20, b: grid(m.b * 20, 65536) / 20, c: grid(m.c * 20, 65536) / 20, d: grid(m.d * 20, 65536) / 20, tx: grid(m.tx, 20), ty: grid(m.ty, 20) });

/**
 * O que o arquivo guarda de um preenchimento: o de bitmap cujo item o arquivo leva cita o item pelo id novo e leva a matriz na grade do arquivo; sem item volta como o
 * vermelho do item ausente.
 */
const fillOf = (f: Fill | null, ids: Ids): Fill | null => {
  if (f?.bitmap) {
    const mediaId = ids.media.get(f.bitmap.mediaId);
    if (mediaId === undefined) return { color: MISSING_BITMAP_FILL_COLOR };
    const { recolor: _r, ...bitmap } = f.bitmap;
    const out: BitmapFill = { ...bitmap, mediaId, matrix: quantFillMatrix(bitmap.matrix) };
    return { ...f, bitmap: out };
  }
  // A cor sólida que ficou sob o gradiente (Fill.solid, só para o painel Info) não vai no arquivo.
  if (f?.solid !== undefined) {
    const { solid: _s, ...rest } = f;
    return rest;
  }
  return f;
};

/** O arquivo guarda pontas, cantos e limite do canto sempre explícitos: o traço sem valor (os padrões do original) volta com eles. */
const strokeOf = (s: Stroke | null, ids: Ids): Stroke | null => {
  if (!s) return s;
  const styled = { ...s, cap: s.cap ?? 'round', join: s.join ?? 'round', miterLimit: s.miterLimit ?? 3 };
  return s.bitmap ? withStrokePaint(styled, fillOf(strokePaintOf(s), ids)!) : styled;
};

function shapeOf(s: Shape, ids: Ids): Shape {
  return { ...s, edges: s.edges.map((e): Edge => ({ ...e, left: fillOf(e.left, ids), right: fillOf(e.right, ids), stroke: strokeOf(e.stroke, ids) })) };
}

interface Ids {
  readonly symbol: ReadonlyMap<string, string>;
  readonly folder: ReadonlyMap<string, string>;
  /** Os bitmaps e sons que o arquivo leva: o id do documento → `media-N` na ordem gravada. */
  readonly media: ReadonlyMap<string, string>;
}

/**
 * O ponto de transformação como o arquivo o devolve: o gravador guarda o ponto no palco ao twip, a partir da matriz absoluta exata, e o leitor volta ao
 * conteúdo do elemento pela inversa da absoluta já na grade do arquivo (pivotFromFla). Num elemento aninhado isso muda o ponto até 1 twip.
 */
function pivotOf(pivot: readonly [number, number], absolute: Matrix): readonly [number, number] {
  const p = applyMatrix(absolute, [pivot[0], pivot[1]]);
  return pivotFromFla([Math.round(p[0] * 20), Math.round(p[1] * 20)], quantMatrix(absolute)) ?? [grid(pivot[0], 20), grid(pivot[1], 20)];
}

/**
 * O campo como o arquivo o devolve: a ida e volta do registro (área e medidas ao twip, floats de 32 bits, trechos cortados em 512 e relidos, filtros pelo codec) e os
 * trechos vizinhos de mesmos atributos juntados (o original os parte e o Flush os relê partidos; os dois lados da comparação passam por aqui). `recolor` fica de fora.
 */
function textAsFla(field: TextField): TextField {
  const w = new ArchiveWriter();
  writeTextRecord(w, flaTextOf(field, IDENTITY_FLA_MATRIX));
  const record = readTextRecord(new ArchiveReader(w.finish()));
  const back = textFromFla({ kind: 'text', textType: field.textType, length: 0, record, point: null, locked: false }, IDENTITY).text!;
  const runs: TextField['runs'][number][] = [];
  for (const run of back.runs) {
    const last = runs[runs.length - 1];
    if (last && JSON.stringify({ ...last, characters: '' }) === JSON.stringify({ ...run, characters: '' })) runs[runs.length - 1] = { ...last, characters: last.characters + run.characters };
    else runs.push(run);
  }
  return { ...back, runs };
}

const isIdentity = (m: Matrix): boolean => m.a === 1 && m.b === 0 && m.c === 0 && m.d === 1 && m.tx === 0 && m.ty === 0;

function elementOf(g: GroupElement, ids: Ids, parent: Matrix): GroupElement | null {
  const { instance, matrix, pivot, ...rest } = g;
  const absolute = compose(parent, matrix ?? IDENTITY);
  // A matriz identidade (depois da grade do arquivo) o leitor não traz: relativeMatrix devolve nada.
  const quantized = matrix ? quantMatrix(matrix) : null;
  const q = quantized && !isIdentity(quantized) ? { matrix: quantized } : {};
  const p = pivot ? { pivot: pivotOf(pivot, absolute) } : {};
  if (g.text) {
    const { lastSelection: _l, beforeEnvelope: _e, ...plain } = rest;
    return { ...plain, text: textAsFla(g.text), ...q, ...p } as GroupElement;
  }
  if (g.bitmap) {
    // A instância de um bitmap que o arquivo leva volta citando o item pelo id novo; sem item, some (o leitor também a tira).
    const mediaId = ids.media.get(g.bitmap.mediaId);
    if (mediaId === undefined) return null;
    const { lastSelection: _l, beforeEnvelope: _e, ...plain } = rest;
    return { ...plain, bitmap: { mediaId, width: g.bitmap.width, height: g.bitmap.height }, ...q, ...p } as GroupElement;
  }
  if (g.video) {
    // A instância de um vídeo que o arquivo leva volta citando o item pelo id novo, com a caixa no twip; sem item, some (o leitor também a tira).
    const mediaId = ids.media.get(g.video.mediaId);
    if (mediaId === undefined) return null;
    const { lastSelection: _l, beforeEnvelope: _e, ...plain } = rest;
    const twip = (px: number): number => Math.round(px * 20) / 20;
    return { ...plain, video: { mediaId, width: twip(g.video.width), height: twip(g.video.height), ...(g.video.name ? { name: g.video.name } : {}) }, ...q, ...p } as GroupElement;
  }
  if (instance) {
    // Filters, Blending e Cache as bitmap vão no arquivo (só no Movie Clip e no Button: o modelo não os guarda no Graphic); filtros pelo codec, Normal e desligado como ausentes.
    const { filters, blendMode, cacheAsBitmap, ...kept } = instance;
    const display = instance.type !== 'graphic';
    const flaFilters = display && filters && filters.length > 0 ? filtersAsFla(filters) : null;
    const extra = {
      ...(flaFilters ? { filters: flaFilters } : {}),
      ...(display && blendMode ? { blendMode } : {}),
      ...(display && cacheAsBitmap ? { cacheAsBitmap: true as const } : {}),
    };
    return { ...rest, ...q, ...p, instance: { ...kept, ...extra, symbolId: ids.symbol.get(instance.symbolId) ?? instance.symbolId } } as GroupElement;
  }
  const { lastSelection: _l, beforeEnvelope: _e, ...plain } = rest;
  const elements = g.elements.flatMap((c) => elementOf(c, ids, absolute) ?? []);
  // O leitor não traz grupo sem aresta nem filho (groupFromFla): o que sobrou vazio depois do texto e do bitmap tirados some.
  if (g.shape.edges.length === 0 && elements.length === 0) return null;
  return { ...plain, shape: shapeOf(g.shape, ids), elements, ...q, ...p } as GroupElement;
}

function keyframeOf(k: Keyframe, ids: Ids): Keyframe {
  const { classic, hints: _h, sound, ...rest } = k;
  const kept = classic && !FLA_WRITES_CUSTOM_EASE ? (({ customEase: _c, ...o }) => o)(classic) : classic;
  // O som volta com o id do item como o arquivo o numera; item que o arquivo não leva: só Sync e Repeat.
  const mediaId = sound?.mediaId === undefined ? undefined : ids.media.get(sound.mediaId);
  const kfSound = sound ? (mediaId === undefined ? soundWithoutMedia(sound) : { ...sound, mediaId }) : null;
  return { ...withFrameSound(rest as Keyframe, kfSound), ...(kept ? { classic: kept } : {}), shape: shapeOf(k.shape, ids), elements: k.elements.flatMap((g) => elementOf(g, ids, IDENTITY) ?? []) };
}

function timelineOf(t: Timeline, name: string, ids: Ids, nextId: () => string): Timeline {
  const bare = layerCounters({ ...t, counters: undefined } as Timeline);
  const counters = t.counters ?? bare;
  const span = Math.max(1, timelineFrameCount(t));
  const newIds = t.layers.map(nextId);
  const index = new Map(t.layers.map((l, i) => [l.id, i]));
  const layers = t.layers.map((l, i): Layer => {
    const folder = l.layerType === 'folder';
    return {
      ...l,
      id: newIds[i]!,
      parentId: l.parentId === null ? null : (newIds[index.get(l.parentId) ?? -1] ?? null),
      expanded: true,
      ...(folder ? { folderSpan: Math.max(1, l.folderSpan ?? span) } : {}),
      keyframes: folder ? [] : l.keyframes.map((k) => keyframeOf(k, ids)),
    };
  });
  const lay = Math.max(counters.layers, bare.layers);
  const fol = Math.max(counters.folders, bare.folders);
  return { ...t, name, layers, counters: { layers: lay, folders: fol, created: Math.max(bare.created, lay + fol) } };
}

/** O item de Library como o arquivo o guarda e o leitor o devolve: id novo, pasta remapeada, o que o registro não leva (data 0, origem vazia, qualidade fora do Photo) tirado. */
function mediaOf(m: BitmapItem | SoundItem | VideoItem, id: string, ids: Ids): MediaItem {
  const { folder, modified, sourcePath, ...rest } = m;
  const f = folder ? ids.folder.get(folder) : undefined;
  const place = { id, ...(f ? { folder: f } : {}), ...(modified ? { modified } : {}), ...(sourcePath ? { sourcePath } : {}) };
  if (m.kind === 'video') return { ...(rest as Omit<VideoItem, 'folder' | 'modified' | 'sourcePath'>), ...place } as VideoItem;
  if (m.kind === 'bitmap') {
    const { quality: _q, ...bitmap } = rest as Omit<BitmapItem, 'folder' | 'modified' | 'sourcePath'>;
    return { ...bitmap, ...place, ...(m.compression === 'photo' && m.quality !== undefined ? { quality: m.quality } : {}) } as BitmapItem;
  }
  // A Compression passa pelo codec do registro (A, B e a caixa); o MP3 volta com o PCM provisório da prévia, como o leitor o devolve.
  const { compression: _c, ...sound } = rest as Omit<SoundItem, 'folder' | 'modified' | 'sourcePath'>;
  const fields = flaSoundFieldsOf(m);
  const compression = soundCompressionFromFla(fields.a, fields.b, fields.useImported, m);
  const samples = m.mp3 ? samplesFromPreview(previewOf(m), m.stereo, previewStep(m.rate), m.sampleCount) : m.samples;
  return { ...sound, ...place, samples, ...(compression ? { compression } : {}) } as SoundItem;
}

/**
 * O documento como o .fla o guarda e o leitor o devolve: ids renumerados na ordem da leitura (símbolos primeiro), o que `omissions` lista tirado (bitmap e texto
 * fora só o que não tem item gravado, filtros, Blending e Cache as bitmap tirados, preenchimento de bitmap sem item em vermelho, fontes e mídia sem dados fora), estado de vista normalizado (expanded, counters, folderSpan) e as
 * configurações listadas de volta ao documento novo. Matrizes e pivôs na grade do arquivo.
 */
export function canonicalForFla(doc: Doc, _omissions?: FlaSaveOmissions): Doc {
  const library: readonly SymbolItem[] = doc.library ?? [];
  const folders = doc.libraryFolders ?? [];
  const kept = (doc.media ?? []).filter(flaMediaWritable);
  const ids: Ids = {
    symbol: new Map(library.map((s, i) => [s.id, `sym-${i + 1}`])),
    folder: new Map(folders.map((f, i) => [f.id, `fld-${i + 1}`])),
    media: new Map(kept.map((m, i) => [m.id, `media-${i + 1}`])),
  };
  let n = 0;
  const nextId = (): string => `layer-${++n}`;
  const symbols = library.map((s, i): SymbolItem => {
    const { folder, ...rest } = s;
    const f = folder ? ids.folder.get(folder) : undefined;
    return { ...rest, id: `sym-${i + 1}`, ...(f ? { folder: f } : {}), timeline: timelineOf(s.timeline, s.name, ids, nextId) };
  });
  const timelines = doc.timelines.map((t) => timelineOf(t, t.name, ids, nextId));
  // O símbolo de fonte volta como o leitor o devolve (estilo pelos flags, sem Faux, Size na grade de 1/20 pt), depois dos bitmaps e sons, em ordem de criação.
  const fonts = fontItemsOf(doc).map((f, k) => fontItemFromFla(flaFontEntryOf(f, k + 1, '', ''), `media-${kept.length + k + 1}`, f.folder ? ids.folder.get(f.folder) : undefined));
  const media = [...kept.map((m, i) => mediaOf(m, `media-${i + 1}`, ids)), ...fonts];
  const {
    media: _m, loopPlayback: _a, playAllScenes: _b, simpleButtons: _c, previewMode: _d, pasteboardOff: _e, pageSetup: _f, fileInfo: _g, swatches: _h, rulerUnits: _i, embedFonts: _j, embeddedFonts: _k, publish, library: _l, libraryFolders: _n,
    ...rest
  } = doc;
  const out: Doc = {
    ...rest,
    timelines,
    ...(media.length > 0 ? { media } : {}),
    ...(symbols.length > 0 ? { library: symbols } : {}),
    ...(folders.length > 0
      ? { libraryFolders: folders.map((f, i) => ({ id: `fld-${i + 1}`, name: f.name, ...(f.folder && ids.folder.get(f.folder) ? { folder: ids.folder.get(f.folder)! } : {}) })) }
      : {}),
  };
  const withPublish = publish ? setPublishSettings(out, { ...FACTORY_PUBLISH, script: publish.script, audioStream: publish.audioStream, audioEvent: publish.audioEvent, overrideSounds: publish.overrideSounds }) : out;
  return resolveInstances(withPublish);
}

/** null = iguais: documentDifference exato entre o original canônico e o relido, com as matrizes na grade do arquivo. */
export function flaResaveDifference(original: Doc, reread: Doc, omissions: FlaSaveOmissions): string | null {
  return documentDifference(canonicalForFla(original, omissions), canonicalForFla(reread, omissions));
}
