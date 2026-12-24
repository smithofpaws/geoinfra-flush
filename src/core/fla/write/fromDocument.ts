// Do documento do Flush à árvore do .fla: o inverso de documentFromFlaTree. Tira o que o gravador ainda não grava e conta em `omissions`.
import { applyMatrix, compose, IDENTITY, type Matrix } from '../../affine';
import type { ColorEffect } from '../../colorEffect';
import {
  type BitmapItem,
  type Doc,
  type GroupElement,
  type Keyframe,
  type Layer,
  type LayerType,
  type SoundItem,
  type VideoItem,
  type SymbolItem,
  type Timeline,
  classicOptionsOf,
  timelineFrameCount,
} from '../../document';
import { convertHatchDocument, type HatchConversionReport } from '../../hatchConvert';
import { layerCounters } from '../../layers';
import { fontItemsOf } from '../../text/fontSymbol';
import { publishSettingsOf } from '../../publish';
import { flaSoundCodes } from '../../publishSound';
import { derivedNextSceneNumber } from '../../scenes';
import type { FlaItemId, FlaFolderEntry, FlaMediaEntry } from '../contents';
import type { FlaColorEffect, FlaElement, FlaMatrix, FlaTwips } from '../elements';
import { flaFontEntryOf } from '../fontRecord';
import { BLEND_BY_CODE } from '../libraryItems';
import type { OmittedKind } from '../omitted';
import type { FlaKeyframe, FlaLayer, FlaPage, FlaTweenFields } from '../page';
import type { FlaOpenView } from '../flaDocument';
import type { FlaMedia, FlaScene, FlaSymbol, FlaTree } from '../tree';
import { flaBitmapFieldsOf, flaSoundFieldsOf } from '../mediaRecord';
import type { BlendMode } from '../../blend';
import { NO_COLOR_EFFECT } from './elements';
import { type FlaSaveOmissions, unsavedSettings } from './omissions';
import { FLA_WRITES_CUSTOM_EASE } from './page';
import { flaMediaWritable } from './media';
import { isFactorySoundRecord, type FlaFrameSound } from '../page';
import { frameSoundOf, soundWithoutMedia } from '../../document';
import { soundEffectCode, soundSyncCode } from '../../frameSound';
import { type FlaBitmapRefs, flaGeometryOf } from './shapeData';
import { flaTextOf } from './text';

/** O instante que os ids dos itens levam quando o item não tem data (fixo: o arquivo sai igual a cada gravação). */
const ITEM_TIME = 0x6ae49b14;

const itemId = (time: number, counter: number): FlaItemId => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setUint32(0, time >>> 0, true);
  new DataView(b.buffer).setUint32(4, counter, true);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
};

/** O código do Blending no arquivo (a tabela do leitor ao contrário): 1 Normal a 14 Hard Light. */
const BLEND_CODE: Readonly<Record<BlendMode, number>> = Object.fromEntries(BLEND_BY_CODE.flatMap((b, code) => (b ? [[b, code]] : []))) as Record<BlendMode, number>;

const flaMatrixOf = (m: Matrix): FlaMatrix => [m.a, m.b, m.c, m.d, m.tx * 20, m.ty * 20];

/** O Color Effect no registro do arquivo: multiplicadores em 1/256 e somas em 0..255 de cada canal. */
function colorEffectOf(c: ColorEffect | undefined): FlaColorEffect {
  if (!c) return NO_COLOR_EFFECT;
  const m256 = (pct: number): number => Math.round((pct * 256) / 100);
  switch (c.style) {
    case 'brightness': {
      const keep = m256(100 - Math.abs(c.brightness));
      const plus = c.brightness > 0 ? Math.round((c.brightness * 255) / 100) : 0;
      return { style: 1, value: c.brightness, tint: '#ffffffff', mult: [256, keep, keep, keep], add: [0, plus, plus, plus] };
    }
    case 'tint': {
      const n = parseInt(c.color.slice(1), 16);
      const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
      const keep = m256(100 - c.percent);
      const add = (v: number): number => Math.round((v * c.percent) / 100);
      return { style: 2, value: c.percent, tint: `${c.color}ff`, mult: [256, keep, keep, keep], add: [0, add(r!), add(g!), add(b!)] };
    }
    case 'alpha':
      return { style: 4, value: c.alpha, tint: '#ffffffff', mult: [m256(c.alpha), 256, 256, 256], add: [0, 0, 0, 0] };
    default: {
      const f = c.fields;
      return {
        style: 3,
        value: 0,
        tint: '#ffffffff',
        mult: [m256(f.alphaPercent), m256(f.redPercent), m256(f.greenPercent), m256(f.bluePercent)],
        add: [f.alphaAmount, f.redAmount, f.greenAmount, f.blueAmount],
      };
    }
  }
}

interface Context {
  readonly symbolN: ReadonlyMap<string, number>;
  /** Os bitmaps da Library que o arquivo leva, por id: o `n` e o Allow smoothing. */
  readonly bitmaps: FlaBitmapRefs;
  /** Os sons da Library que o arquivo leva, por id: o `n` da stream (o mesmo contador dos bitmaps). */
  readonly sounds: ReadonlyMap<string, number>;
  /** Os vídeos da Library que o arquivo leva, por id: o `n` da stream. */
  readonly videos: ReadonlyMap<string, number>;
  readonly counts: Partial<Record<OmittedKind, number>>;
}

const add = (ctx: Context, kind: OmittedKind, n = 1): void => {
  if (n > 0) ctx.counts[kind] = (ctx.counts[kind] ?? 0) + n;
};

/** Quantos preenchimentos e traços de bitmap sem item gravado tem a forma (um por objeto de pintura, como o aviso de abrir conta): vão em vermelho. */
function countBitmapFills(ctx: Context, shape: GroupElement['shape']): void {
  const seen = new Set<unknown>();
  for (const e of shape.edges) for (const f of [e.left, e.right, e.stroke]) if (f?.bitmap && !seen.has(f) && !ctx.bitmaps.has(f.bitmap.mediaId)) (seen.add(f), add(ctx, 'bitmapFill'));
}

/** O ponto de transformação do elemento no palco, em twips (null = nunca definido). */
const pointOf = (g: GroupElement, absolute: Matrix): FlaTwips | null => {
  if (!g.pivot) return null;
  const p = applyMatrix(absolute, g.pivot);
  return [Math.round(p[0] * 20), Math.round(p[1] * 20)];
};

/** O inverso do que bitmapFromFla faz com a caixa natural: tira a escala (px do palco por pixel da imagem) e o canto da caixa (twips) da matriz. */
function withoutNatural(m: Matrix, n: NonNullable<BitmapItem['natural']>): Matrix {
  const [a, b, c, d] = [m.a / n.scale[0], m.b / n.scale[0], m.c / n.scale[1], m.d / n.scale[1]];
  return { a, b, c, d, tx: m.tx - (a * n.left + c * n.top) / 20, ty: m.ty - (b * n.left + d * n.top) / 20 };
}

function elementOf(g: GroupElement, parent: Matrix, ctx: Context): FlaElement | null {
  const absolute = compose(parent, g.matrix ?? IDENTITY);
  const matrix = flaMatrixOf(absolute);
  const point = pointOf(g, absolute);
  const locked = g.locked === true;
  if (g.text) {
    // O campo vai como CPicText com a matriz absoluta; os trechos saem cortados em 512 letras (o que o original abre).
    const record = flaTextOf(g.text, matrix);
    return { kind: 'text', textType: g.text.textType, length: record.runs[0]?.characters.length ?? 0, ...(record.name ? { name: record.name } : {}), record, point, locked };
  }
  if (g.bitmap) {
    // A instância de um bitmap gravado vai como CPicBitmap (o `n` do item e a matriz absoluta); sem item gravado, fica de fora e conta.
    const ref = ctx.bitmaps.get(g.bitmap.mediaId);
    if (!ref) {
      add(ctx, 'bitmap');
      return null;
    }
    // O bitmap de caixa natural (colado no CS3) entra no modelo com a escala e o canto da caixa dentro da matriz; o arquivo guarda a caixa no item e a matriz sem eles.
    return { kind: 'bitmap', media: ref.n, matrix: ref.natural ? flaMatrixOf(withoutNatural(absolute, ref.natural)) : matrix, point, locked };
  }
  if (g.video) {
    // Sem item gravado a instância fica de fora (o item já conta como vídeo ilegível). A caixa é a da instância, em twips.
    const n = ctx.videos.get(g.video.mediaId);
    if (n === undefined) return null;
    return { kind: 'video', media: n, matrix, box: [0, Math.round(g.video.width * 20), 0, Math.round(g.video.height * 20)], name: g.video.name ?? '', point, locked };
  }
  if (g.instance) {
    const i = g.instance;
    const n = ctx.symbolN.get(i.symbolId);
    if (n === undefined) throw new Error(`Instância do símbolo "${i.symbolId}", que não está na Library.`);
    const display = i.type !== 'graphic';
    return {
      kind: i.type === 'graphic' ? 'graphic' : i.type === 'button' ? 'button' : 'movieClip',
      libraryItem: n,
      matrix,
      point,
      locked,
      loop: { first: i.type === 'graphic' ? (i.firstFrame ?? 0) : 0, mode: i.type === 'graphic' ? (i.loop === 'playOnce' ? 1 : i.loop === 'singleFrame' ? 2 : 0) : 0 },
      color: colorEffectOf(i.colorEffect),
      // Filters, Blending e Cache as bitmap só no Movie Clip e no Button (o modelo não os guarda no Graphic).
      filters: display ? (i.filters ?? []) : [],
      blend: display ? BLEND_CODE[i.blendMode ?? 'normal'] : 1,
      cacheAsBitmap: display && i.cacheAsBitmap === true,
      ...(i.type === 'button' && i.tracking ? { tracking: i.tracking } : {}),
    };
  }
  countBitmapFills(ctx, g.shape);
  const children: FlaElement[] = [];
  for (const c of g.elements) {
    const el = elementOf(c, absolute, ctx);
    if (el) children.push(el);
  }
  return { kind: g.drawingObject ? 'drawingObject' : 'group', data: flaGeometryOf(g.shape, ctx.bitmaps), children, matrix, point, locked };
}

function tweenFieldsOf(k: Keyframe, ctx: Context): FlaTweenFields | null {
  if (k.tween === 'shape') {
    add(ctx, 'shapeHint', k.hints?.length ?? 0);
    return { ease: k.ease ?? 0, orient: false, scale: true, rotate: 'none', times: 0, sync: false, snap: false, customEase: null, blend: k.blend ?? 'distributive' };
  }
  if (k.tween !== 'classic') return null;
  const o = classicOptionsOf(k);
  let customEase = o.customEase ?? null;
  if (customEase && !FLA_WRITES_CUSTOM_EASE) {
    add(ctx, 'customEase');
    customEase = null;
  }
  return { ease: k.ease ?? 0, orient: o.orient === true, scale: o.scale, rotate: o.rotate, times: o.times, sync: o.sync, snap: o.snap, customEase, blend: 'distributive' };
}

/** O registro do som do keyframe como o arquivo o guarda; undefined quando é o de fábrica. Som cujo item o arquivo não leva guarda só Sync e Repeat. */
function soundRecordOf(k: Keyframe, ctx: Context): FlaFrameSound | undefined {
  const own = frameSoundOf(k);
  const n = own.mediaId === undefined ? undefined : ctx.sounds.get(own.mediaId);
  const s = n === undefined ? soundWithoutMedia(own) : own;
  const record: FlaFrameSound = {
    media: n ?? 0,
    points: s.envelope.map((p) => [p.at, p.left, p.right] as const),
    repeat: s.repeat,
    sync: soundSyncCode(s.sync),
    in: s.in,
    out: s.out,
    tail: s.tail,
    effect: soundEffectCode(s.effect),
  };
  return isFactorySoundRecord(record) ? undefined : record;
}

function keyframeOf(k: Keyframe, ctx: Context): FlaKeyframe {
  countBitmapFills(ctx, k.shape);
  const elements: FlaElement[] = [];
  if (k.shape.edges.length > 0) elements.push({ kind: 'shape', data: flaGeometryOf(k.shape, ctx.bitmaps) });
  for (const g of k.elements) {
    const el = elementOf(g, IDENTITY, ctx);
    if (el) elements.push(el);
  }
  const sound = soundRecordOf(k, ctx);
  return { start: k.start, duration: k.duration, label: k.label ?? null, tween: k.tween, script: '', sound: (sound?.media ?? 0) !== 0, ...(sound ? { soundRecord: sound } : {}), elements, tweenFields: tweenFieldsOf(k, ctx), hints: [] };
}

const TYPE_CODE: Readonly<Record<LayerType, number>> = { normal: 0, masked: 0, guided: 0, guide: 1, folder: 3, mask: 4 };

function pageOf(t: Timeline, view: { readonly layer: number; readonly frame: number }, ctx: Context): FlaPage {
  const index = new Map(t.layers.map((l, i) => [l.id, i]));
  const counters = t.counters ?? layerCounters(t);
  const layers = t.layers.map((l: Layer, i): FlaLayer => {
    const folder = l.layerType === 'folder';
    const span = l.folderSpan ?? Math.max(1, timelineFrameCount(t));
    const keyframes: FlaKeyframe[] = folder
      ? [{ start: 0, duration: span, label: null, tween: 'none', script: '', sound: false, elements: [], tweenFields: null, hints: [] }]
      : l.keyframes.map((k) => keyframeOf(k, ctx));
    return {
      name: l.name,
      typeCode: TYPE_CODE[l.layerType],
      parent: l.parentId === null ? null : (index.get(l.parentId) ?? null),
      current: i === Math.min(view.layer, t.layers.length - 1),
      visible: l.visible,
      locked: l.locked,
      outline: l.outline,
      color: l.outlineColor,
      height: l.height,
      keyframes,
    };
  });
  return {
    layers,
    currentFrame: view.frame,
    nextLayerNumber: counters.layers + 1,
    nextFolderNumber: counters.folders + 1,
    resynced: 0,
    guides: t.guides ?? [],
  };
}

/** Um bitmap ou som da Library como a árvore o guarda: o registro (os campos próprios vêm do codec do leitor) e os dados que a stream `M n` leva. */
function mediaOf(item: BitmapItem | SoundItem | VideoItem, n: number, counter: number, folderIds: ReadonlyMap<string, FlaItemId>): FlaMedia {
  const entry: Omit<FlaMediaEntry, 'info'> = {
    stream: `M ${n} ${n}`,
    n,
    name: item.name,
    sourcePath: item.sourcePath ?? '',
    modified: item.modified ?? 0,
    folder: item.folder ? (folderIds.get(item.folder) ?? '') : '',
    id: itemId(item.modified ?? ITEM_TIME, counter),
  };
  if (item.kind === 'video') return { entry: { ...entry, info: { kind: 'video' } }, video: item.stream };
  if (item.kind === 'bitmap') return { entry: { ...entry, info: { kind: 'bitmap', ...flaBitmapFieldsOf(item) } }, bitmap: { width: item.width, height: item.height, ...(item.natural ? { natural: item.natural } : {}), data: item.data } };
  return { entry: { ...entry, info: { kind: 'sound', ...flaSoundFieldsOf(item) } }, samples: item.samples, ...(item.mp3 ? { mp3: item.mp3 } : {}) };
}

/** A recusa de gravar .fla de um documento de telas (o texto vai à usuário pelo "Could not save"). */
export const FLA_SCREENS_REFUSAL = "This document has screens, which can't be saved in a FLA file yet. Save it as a Flush document instead.";

/**
 * O inverso de documentFromFlaTree. O documento chega resolvido ou não: só `instance.symbolId` importa. Os símbolos levam n = 1.. na ordem de doc.library; as
 * pastas da Library viram pastas com id próprio. A hachura (o arquivo não a tem) vira formas recortadas antes de tudo (`convertHatchDocument`: uma cópia, o documento não
 * muda) e `hatch` diz o que foi convertido. Não muda `source`.
 */
export function flaTreeFromDocument(source: Doc, view?: FlaOpenView): { readonly tree: FlaTree; readonly omissions: FlaSaveOmissions; readonly hatch: HatchConversionReport } {
  // O gravador só escreve doc.timelines (a tela atual): gravaria um arquivo sem as outras telas, em silêncio. Gravar telas é.
  if (source.screens) throw new Error(FLA_SCREENS_REFUSAL);
  const { doc, report: hatch } = convertHatchDocument(source);
  const library: readonly SymbolItem[] = doc.library ?? [];
  const folders = doc.libraryFolders ?? [];
  const counts: Partial<Record<OmittedKind, number>> = {};
  // Bitmaps e sons que têm o que gravar, na ordem de doc.media; o `n` sai do mesmo contador dos símbolos (depois deles).
  const written = (doc.media ?? []).filter(flaMediaWritable);
  const bitmaps = new Map(written.flatMap((m, i) => (m.kind === 'bitmap' ? [[m.id, { n: library.length + i + 1, smoothing: m.smoothing === true, ...(m.natural ? { natural: m.natural } : {}) }] as const] : [])));
  const sounds = new Map(written.flatMap((m, i) => (m.kind === 'sound' ? [[m.id, library.length + i + 1] as const] : [])));
  const videos = new Map(written.flatMap((m, i) => (m.kind === 'video' ? [[m.id, library.length + i + 1] as const] : [])));
  const ctx: Context = { symbolN: new Map(library.map((s, i) => [s.id, i + 1])), bitmaps, sounds, videos, counts };
  const sceneViews = doc.timelines.map((_, i) => view?.sceneViews[i] ?? { layer: 0, frame: 0 });
  const folderIds = new Map(folders.map((f, i) => [f.id, itemId(ITEM_TIME, library.length + i + 1)]));
  const scenes: FlaScene[] = doc.timelines.map((t, i) => ({ ...pageOf(t, sceneViews[i]!, ctx), name: t.name, stream: `P ${i + 1} ${i + 1}` }));
  const symbols: FlaSymbol[] = library.map((s, i) => ({
    ...pageOf(s.timeline, { layer: 0, frame: 0 }, ctx),
    entry: {
      stream: `S ${i + 1} ${i + 1}`,
      n: i + 1,
      name: s.name,
      symbolType: s.symbolType === 'graphic' ? 0 : s.symbolType === 'button' ? 1 : 2,
      folder: s.folder ? (folderIds.get(s.folder) ?? '') : '',
      id: itemId(s.modified ?? ITEM_TIME, i + 1),
    },
    ok: true,
  }));
  const folderEntries: FlaFolderEntry[] = folders.map((f) => ({ name: f.name, folder: f.folder ? (folderIds.get(f.folder) ?? '') : '', id: folderIds.get(f.id)! }));
  add(ctx, 'hatchFill', hatch.converted);
  add(ctx, 'hatchTween', hatch.tweens);
  add(ctx, 'hatchDense', hatch.dense);
  // Bitmap ou som que não tem o que gravar (só citado, zlib quebrado, PCM de tamanho errado) conta como mídia ilegível; o símbolo de fonte sempre se grava.
  add(ctx, 'unreadableMedia', (doc.media ?? []).filter((m) => m.kind !== 'font' && m.kind !== 'video' && !flaMediaWritable(m)).length);
  // O vídeo de cabeçalho ilegível não vai ao arquivo (as instâncias dele também ficam de fora).
  add(ctx, 'unreadableVideo', (doc.media ?? []).filter((m) => m.kind === 'video' && !flaMediaWritable(m)).length);
  const media = written.map((m, i) => mediaOf(m, library.length + i + 1, library.length + folders.length + doc.timelines.length + i + 1, folderIds));
  // Os símbolos de fonte vão em ordem DECRESCENTE de n (o original grava o mais novo primeiro); n = a posição em doc.media + 1, depois das mídias no contador de ids.
  const fontItems = fontItemsOf(doc);
  const fonts = fontItems
    .map((f, i) => flaFontEntryOf(f, i + 1, f.folder ? (folderIds.get(f.folder) ?? '') : '', itemId(f.modified ?? ITEM_TIME, library.length + folders.length + doc.timelines.length + written.length + i + 1)))
    .reverse();
  const current = Math.min(view?.scene ?? 0, doc.timelines.length - 1);
  const tree: FlaTree = {
    document: { width: doc.width, height: doc.height, frameRate: doc.frameRate, backgroundColor: doc.backgroundColor },
    view: { rulers: doc.rulers === true, soundsMuted: doc.soundsMuted === true, guides: doc.guideSettings ?? null, grid: doc.gridSettings ?? null, snapAlign: doc.snapAlignSettings ?? null },
    scenesState: { current, next: doc.nextSceneNumber ?? derivedNextSceneNumber(doc) },
    actionScript: publishSettingsOf(doc).script,
    publishSound: {
      stream: flaSoundCodes('stream', publishSettingsOf(doc).audioStream),
      event: flaSoundCodes('event', publishSettingsOf(doc).audioEvent),
      override: publishSettingsOf(doc).overrideSounds,
    },
    writtenBy: 'self',
    scenes,
    symbols,
    screenPages: [],
    media,
    folders: folderEntries,
    fonts,
    unreadable: [],
    orphans: [],
  };
  return { tree, omissions: { counts, settings: unsavedSettings(source) }, hatch };
}

/** = flaTreeFromDocument(doc).omissions (uma fonte só: o que a conversão tira é o que o aviso diz). */
export const flaSaveOmissions = (doc: Doc): FlaSaveOmissions => flaTreeFromDocument(doc).omissions;
