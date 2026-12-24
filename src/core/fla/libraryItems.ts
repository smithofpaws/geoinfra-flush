// Library, instâncias, bitmaps e campos de tween do .fla no modelo do Flush. Recebe só registros já validados e é total (nunca
// lança): item que falta vira `null` e é contado em `refs.missing`. Sem fusão: o arquivo já é o resultado do original.
import { type Matrix } from '../affine';
import type { BlendMode } from '../blend';
import { type AdvancedFields, type ColorEffect } from '../colorEffect';
import {
  FACTORY_CLASSIC,
  soundWithoutMedia,
  type FrameSound,
  type BitmapItem,
  type FontItem,
  type GroupElement,
  type InstanceRef,
  type Keyframe,
  type LibraryFolder,
  type MediaItem,
  type SoundItem,
  type SymbolItem,
  type SymbolType,
  type Timeline,
  type TweenPart,
  type VideoItem,
} from '../document';
import { soundFormatOf } from '../sound';
import { FLA_MP3_FORMAT, soundCompressionFromFla } from './mediaRecord';
import { FONT_SIZE_RANGE } from '../text/textProps';
import type { TextAlignment, TextField, TextLineType, TextOrientation, TextRenderingMode, TextRun } from '../text/field';
import { emptyShape } from '../shape';
import type { FlaItemId } from './contents';
import type { FlaColorEffect, FlaElement, FlaTextRun } from './elements';
import { type FlaFontEntry, fontStyleFromFlags } from './fontRecord';
import type { FlaFrameSound, FlaKeyframe, FlaPage } from './page';
import { soundEffectFromCode, soundSyncFromCode } from '../frameSound';
import { flaMatrix, pivotFromFla, relativeMatrix } from './matrices';
import type { FlaBitmapStream } from './media';
import type { FlaTree } from './tree';

/** Para onde cada `n` do arquivo aponta no modelo, e quantos elementos citaram um item que não está na Library. */
export interface FlaRefs {
  readonly symbol: ReadonlyMap<number, string>;
  /** Só os bitmaps (som não vira instância). */
  readonly media: ReadonlyMap<number, string>;
  /** Onde a imagem fica no espaço da matriz (FlaBitmapStream.natural) dos bitmaps que não têm a caixa de sempre (o colado de outro programa no CS3), por `n`. */
  /** n da stream `M n` → id do SoundItem (só os sons lidos). */
  readonly sound?: ReadonlyMap<number, string>;
  /** n da stream `M n` → id do VideoItem. */
  readonly video?: ReadonlyMap<number, string>;
  readonly mediaNatural?: ReadonlyMap<number, NonNullable<FlaBitmapStream['natural']>>;
  readonly missing: { count: number };
}

const px = (twips: number): number => twips / 20;

/** O som do modelo a partir do registro: mídia que não está em refs.sound → soundWithoutMedia (e refs.missing.count++ quando n ≠ 0). */
export function frameSoundFromFla(r: FlaFrameSound | undefined, refs: FlaRefs): FrameSound | null {
  if (!r) return null;
  const mediaId = r.media === 0 ? undefined : refs.sound?.get(r.media);
  if (r.media !== 0 && mediaId === undefined) refs.missing.count++;
  const s: FrameSound = {
    ...(mediaId !== undefined ? { mediaId } : {}),
    sync: soundSyncFromCode(r.sync),
    repeat: r.repeat,
    effect: soundEffectFromCode(r.effect),
    envelope: r.points.map(([at, left, right]) => ({ at, left, right })),
    in: r.in,
    out: r.out,
    tail: r.tail,
  };
  return mediaId === undefined ? soundWithoutMedia(s) : s;
}

// ---- Color Effect ----

/** O Color Effect do arquivo no modelo: None → ausente; no Advanced a porcentagem é round(m / 2,56) e a soma vem de cada canal. */
export function colorEffectFromFla(c: FlaColorEffect): ColorEffect | undefined {
  switch (c.style) {
    case 0:
      return undefined;
    case 1:
      return { style: 'brightness', brightness: c.value };
    case 2:
      return { style: 'tint', color: c.tint.slice(0, 7), percent: c.value };
    case 4:
      return { style: 'alpha', alpha: c.value };
    default: {
      const pct = (m: number): number => Math.round(m / 2.56) || 0;
      const [ma, mr, mg, mb] = c.mult;
      const [aa, ar, ag, ab] = c.add;
      const fields: AdvancedFields = {
        alphaPercent: pct(ma),
        alphaAmount: aa,
        redPercent: pct(mr),
        redAmount: ar,
        greenPercent: pct(mg),
        greenAmount: ag,
        bluePercent: pct(mb),
        blueAmount: ab,
      };
      return { style: 'advanced', fields };
    }
  }
}

// ---- Instâncias e bitmaps ----

/** 1 Normal, 2 Layer, 3 Multiply, 4 Screen, 5 Lighten, 6 Darken, 7 Difference, 8 Add, 9 Subtract, 10 Invert, 11 Alpha, 12 Erase, 13 Overlay, 14 Hard Light. */
export const BLEND_BY_CODE: readonly (BlendMode | undefined)[] = [
  undefined, 'normal', 'layer', 'multiply', 'screen', 'lighten', 'darken', 'difference', 'add', 'subtract', 'invert', 'alpha', 'erase', 'overlay', 'hardlight',
];

const SYMBOL_TYPE: Readonly<Record<'graphic' | 'movieClip' | 'button', SymbolType>> = { graphic: 'graphic', movieClip: 'movieClip', button: 'button' };

/**
 * Uma instância de símbolo: `type` = a classe do arquivo; `loop` só no Graphic com modo diferente de Loop (1 Play Once, 2 Single Frame) e
 * `firstFrame` só diferente de 0; `tracking` só no Button com Menu Item; `filters`, `blendMode` e `cacheAsBitmap` só no Movie Clip e no Button (ausentes quando
 * vazios, Normal e desligado); Color Effect como colorEffectFromFla. Matriz, trava e ponto de transformação como os grupos. O conteúdo (`shape` e
 * `elements`) fica vazio: resolveInstances o põe a partir do símbolo. Item que não está na Library: null e conta em `refs.missing`.
 */
export function instanceFromFla(el: Extract<FlaElement, { kind: 'graphic' | 'movieClip' | 'button' }>, parent: Matrix, refs: FlaRefs): GroupElement | null {
  const symbolId = refs.symbol.get(el.libraryItem);
  if (symbolId === undefined) {
    refs.missing.count++;
    return null;
  }
  const absolute = flaMatrix(el.matrix);
  const matrix = relativeMatrix(parent, absolute);
  const pivot = pivotFromFla(el.point, absolute);
  const colorEffect = colorEffectFromFla(el.color);
  const graphic = el.kind === 'graphic';
  const display = el.kind !== 'graphic';
  const blend = BLEND_BY_CODE[el.blend];
  const instance: InstanceRef = {
    symbolId,
    type: SYMBOL_TYPE[el.kind],
    ...(colorEffect ? { colorEffect } : {}),
    ...(graphic && el.loop.mode === 1 ? { loop: 'playOnce' as const } : {}),
    ...(graphic && el.loop.mode === 2 ? { loop: 'singleFrame' as const } : {}),
    ...(graphic && el.loop.first !== 0 ? { firstFrame: el.loop.first } : {}),
    ...(el.kind === 'button' && el.tracking ? { tracking: el.tracking } : {}),
    ...(display && el.filters.length > 0 ? { filters: el.filters } : {}),
    ...(display && blend && blend !== 'normal' ? { blendMode: blend } : {}),
    ...(display && el.cacheAsBitmap ? { cacheAsBitmap: true as const } : {}),
  };
  return {
    kind: 'group',
    shape: emptyShape(),
    elements: [],
    instance,
    ...(matrix ? { matrix } : {}),
    ...(el.locked ? { locked: true as const } : {}),
    ...(pivot ? { pivot } : {}),
  };
}

/** Um bitmap no palco: referência à mídia pelo `n`; sem o tamanho (resolveInstances o põe). Mídia que não é bitmap ou não existe: null. */
export function bitmapFromFla(el: Extract<FlaElement, { kind: 'bitmap' }>, parent: Matrix, refs: FlaRefs): GroupElement | null {
  const mediaId = refs.media.get(el.media);
  if (mediaId === undefined) {
    refs.missing.count++;
    return null;
  }
  const flat = flaMatrix(el.matrix);
  const natural = refs.mediaNatural?.get(el.media);
  // A matriz leva a caixa do bitmap (em twips) ao palco: o pixel da imagem vale (caixa ÷ 20 ÷ largura) px e o canto da caixa, em twips, desloca a origem.
  const absolute = natural
    ? {
        a: flat.a * natural.scale[0],
        b: flat.b * natural.scale[0],
        c: flat.c * natural.scale[1],
        d: flat.d * natural.scale[1],
        tx: flat.tx + (flat.a * natural.left + flat.c * natural.top) / 20,
        ty: flat.ty + (flat.b * natural.left + flat.d * natural.top) / 20,
      }
    : flat;
  const matrix = relativeMatrix(parent, absolute);
  const pivot = pivotFromFla(el.point, absolute);
  return {
    kind: 'group',
    shape: emptyShape(),
    elements: [],
    bitmap: { mediaId, width: 0, height: 0 },
    ...(matrix ? { matrix } : {}),
    ...(el.locked ? { locked: true as const } : {}),
    ...(pivot ? { pivot } : {}),
  };
}

/**
 * Uma instância de vídeo no palco: referência ao item pelo `n`; a caixa vem do registro da instância (largura e altura em twips ÷ 20), não da stream.
 * A matriz absoluta leva o canto da caixa (esquerda, cima) para a translação, como o bitmap faz com o `natural` (o canto foi 0 em tudo que se viu).
 * Item que não existe: null. Nome só se não vazio.
 */
export function videoFromFla(el: Extract<FlaElement, { kind: 'video' }>, parent: Matrix, refs: FlaRefs): GroupElement | null {
  const mediaId = refs.video?.get(el.media);
  if (mediaId === undefined) {
    refs.missing.count++;
    return null;
  }
  const flat = flaMatrix(el.matrix);
  const [left, right, top, bottom] = el.box;
  const absolute = left === 0 && top === 0 ? flat : { ...flat, tx: flat.tx + (flat.a * left + flat.c * top) / 20, ty: flat.ty + (flat.b * left + flat.d * top) / 20 };
  const matrix = relativeMatrix(parent, absolute);
  const pivot = pivotFromFla(el.point, absolute);
  return {
    kind: 'group',
    shape: emptyShape(),
    elements: [],
    video: { mediaId, width: (right - left) / 20, height: (bottom - top) / 20, ...(el.name !== '' ? { name: el.name } : {}) },
    ...(matrix ? { matrix } : {}),
    ...(el.locked ? { locked: true as const } : {}),
    ...(pivot ? { pivot } : {}),
  };
}

// ---- Texto ----

const ALIGNMENTS: readonly TextAlignment[] = ['left', 'right', 'center', 'justify'];

const runFromFla = (r: FlaTextRun): TextRun => ({
  characters: r.characters,
  face: r.face,
  postScript: r.postScript,
  fontKind: r.fontKind,
  pitchFamily: r.pitchFamily,
  ...(r.charSet !== 0 ? { charSet: r.charSet } : {}),
  size: r.sizeTwips / 20,
  bold: r.bold,
  italic: r.italic,
  fillColor: r.color,
  letterSpacing: r.letterSpacing / 20,
  lineSpacing: r.lineSpacing / 20,
  alignment: ALIGNMENTS[r.align]!,
  indent: r.indent / 20,
  leftMargin: r.leftMargin / 20,
  rightMargin: r.rightMargin / 20,
  autoKern: r.autoKern,
  characterPosition: r.position === 1 ? 'superscript' : r.position === 2 ? 'subscript' : 'normal',
  rotation: r.rotate,
  url: r.url,
  target: r.target,
});

/**
 * Um campo do arquivo como GroupElement: matrix = relativeMatrix(parent, flaMatrix(record.matrix)), pivot = pivotFromFla, locked; area = record.area / 20;
 * campos do trecho de px = twips / 20; orientation/renderingMode/thickness/sharpness do 1º trecho (ou do emptyStyle); campo vazio = um trecho
 * com characters '' e o estilo do bloco; embedRanges = bits 0x0200..0x1000 ∪ CString ∪ (0x0020 → 1..4). Total, nunca lança.
 */
export function textFromFla(el: Extract<FlaElement, { kind: 'text' }>, parent: Matrix): GroupElement {
  const t = el.record;
  const absolute = flaMatrix(t.matrix);
  const matrix = relativeMatrix(parent, absolute);
  const pivot = pivotFromFla(el.point, absolute);
  const first = t.runs[0] ?? t.emptyStyle;
  const runs = t.runs.length > 0 ? t.runs : t.emptyStyle ? [t.emptyStyle] : [];
  const dynamicLike = (t.marks & 1) !== 0;
  const orientation: TextOrientation = !first?.vertical ? 'horizontal' : first.rightToLeft ? 'verticalRightToLeft' : 'verticalLeftToRight';
  const lineType: TextLineType = (t.marks & 0x0004) !== 0 ? 'password' : (t.marks & 0x0008) !== 0 ? 'multiline' : (t.marks & 0x0010) !== 0 ? 'multilineNoWrap' : 'singleLine';
  const renderingMode: TextRenderingMode =
    (t.marks2 & 2) !== 0 ? 'device' : first?.bitmapText ? 'bitmap' : first?.mode === 1 ? 'advanced' : first?.mode === 2 ? 'customThicknessSharpness' : 'standard';
  const ranges = new Set<number>();
  [0x0200, 0x0400, 0x0800, 0x1000].forEach((bit, i) => {
    if ((t.marks & bit) !== 0) ranges.add(i + 1);
  });
  if ((t.marks & 0x0020) !== 0) [1, 2, 3, 4].forEach((n) => ranges.add(n));
  for (const part of t.ranges.split('|')) {
    const n = Number(part);
    if (part !== '' && Number.isInteger(n) && n > 0) ranges.add(n);
  }
  const field: TextField = {
    textType: el.textType,
    area: { minX: t.area[0] / 20, minY: t.area[2] / 20, maxX: t.area[1] / 20, maxY: t.area[3] / 20 },
    autoExpand: t.autoExpand,
    orientation,
    lineType,
    renderingMode,
    antiAliasThickness: first?.thickness ?? 0,
    antiAliasSharpness: first?.sharpness ?? 0,
    selectable: dynamicLike ? (t.marks & 0x0080) === 0 : (t.marks2 & 1) !== 0,
    renderAsHTML: (t.marks & 0x8000) !== 0,
    border: (t.marks & 0x0040) !== 0,
    scrollable: t.scrollable,
    name: t.name,
    variableName: t.variable,
    maxCharacters: t.maxChars,
    embedRanges: [...ranges].sort((a, b) => a - b),
    embeddedCharacters: t.embeddedChars ?? '',
    ...(t.accessibility ? { accessibility: t.accessibility } : {}),
    runs: runs.map(runFromFla),
    ...(t.filters.length > 0 ? { filters: t.filters } : {}),
  };
  return {
    kind: 'group',
    shape: emptyShape(),
    elements: [],
    text: field,
    ...(matrix ? { matrix } : {}),
    ...(el.locked ? { locked: true as const } : {}),
    ...(pivot ? { pivot } : {}),
  };
}

// ---- Tweens ----

/** O tween do keyframe (tipo, Ease, Rotate, Scale, Sync, Snap, Orient to path, Custom Ease) e os shape hints, normalizados como withTweenPart. */
export function keyframeTweenFromFla(k: FlaKeyframe): TweenPart & Pick<Keyframe, 'hints'> {
  const f = k.tweenFields;
  if ((k.tween !== 'classic' && k.tween !== 'shape') || !f) return { tween: 'none' };
  if (k.tween === 'shape') {
    const hints = k.hints.map((h) => ({ start: [px(h.start[0]), px(h.start[1])] as const, end: [px(h.end[0]), px(h.end[1])] as const }));
    return { tween: 'shape', ...(f.ease ? { ease: f.ease } : {}), ...(f.blend === 'angular' ? { blend: 'angular' as const } : {}), ...(hints.length > 0 ? { hints } : {}) };
  }
  const classic = {
    rotate: f.rotate,
    times: f.times,
    scale: f.scale,
    sync: f.sync,
    snap: f.snap,
    ...(f.customEase ? { customEase: f.customEase } : {}),
    ...(f.orient ? { orient: true as const } : {}),
  };
  const factory = classic.rotate === FACTORY_CLASSIC.rotate && classic.times === FACTORY_CLASSIC.times && classic.scale === FACTORY_CLASSIC.scale && classic.sync === FACTORY_CLASSIC.sync && classic.snap === FACTORY_CLASSIC.snap && !f.customEase && !f.orient;
  return { tween: 'classic', ...(f.ease ? { ease: f.ease } : {}), ...(factory ? {} : { classic }) };
}

// ---- Library ----

const SYMBOL_TYPES: readonly SymbolType[] = ['graphic', 'button', 'movieClip'];

/** Pastas que ficariam dentro de si mesmas (arquivo estragado) vão para a raiz. */
function breakCycles(folders: readonly LibraryFolder[]): readonly LibraryFolder[] {
  const parentOf = new Map(folders.map((f) => [f.id, f.folder]));
  return folders.map((f) => {
    const seen = new Set<string>([f.id]);
    for (let p = f.folder; p !== undefined; p = parentOf.get(p)) {
      if (seen.has(p)) {
        const { folder: _drop, ...rest } = f;
        return rest;
      }
      seen.add(p);
    }
    return f;
  });
}

function mediaItemFromFla(entry: FlaTree['media'][number], id: string, folder: string | undefined): MediaItem | null {
  const e = entry.entry;
  const common = { id, name: e.name, ...(folder ? { folder } : {}), ...(e.modified ? { modified: e.modified } : {}), ...(e.sourcePath ? { sourcePath: e.sourcePath } : {}) };
  if (e.info.kind === 'bitmap') {
    if (!entry.bitmap) return null;
    const item: BitmapItem = {
      kind: 'bitmap',
      ...common,
      width: entry.bitmap.width,
      height: entry.bitmap.height,
      compression: e.info.compression === 1 ? 'lossless' : 'photo',
      ...(e.info.compression === 2 ? { quality: e.info.quality } : {}),
      ...(e.info.smoothing ? { smoothing: true as const } : {}),
      ...(e.info.deblocking ? { deblocking: true as const } : {}),
      ...(entry.bitmap.natural ? { natural: entry.bitmap.natural } : {}),
      data: entry.bitmap.data,
    };
    return item;
  }
  if (e.info.kind === 'video') {
    // O item existe mesmo com a stream ruim (bytes vazios): o aviso conta o que não se lê.
    const video: VideoItem = { kind: 'video', ...common, stream: entry.video ?? new Uint8Array(0) };
    return video;
  }
  const format = soundFormatOf(e.info.format & ~FLA_MP3_FORMAT);
  if (!entry.samples || !format) return null;
  // O MP3 importado (formato com 0x20) leva o arquivo e o PCM provisório da prévia (a interface o troca pelo decodificado); a Compression vem do registro.
  const compression = soundCompressionFromFla(e.info.a, e.info.b, e.info.useImported, { mp3: entry.mp3, stereo: format.stereo });
  const sound: SoundItem = {
    kind: 'sound',
    ...common,
    ...format,
    sampleCount: e.info.sampleCount,
    samples: entry.samples,
    ...(entry.mp3 ? { mp3: entry.mp3 } : {}),
    ...(compression ? { compression } : {}),
  };
  return sound;
}

/**
 * O símbolo de fonte do registro: family = a face, font = o PostScript, size = Size em twips / 20, Bitmap text, style pelos flags de negrito e itálico (Regular, Bold,
 * Italic, Bold Italic; '' nas de dispositivo), sem Faux (o leitor não tem o catálogo: resolveFontItems acerta ao abrir), modified = a data (> 0), pasta pelo id (desconhecida: raiz).
 */
export function fontItemFromFla(f: FlaFontEntry, id: string, folder: string | undefined): FontItem {
  const a = f.attributes;
  return {
    kind: 'font',
    id,
    name: f.name,
    ...(folder ? { folder } : {}),
    ...(f.time > 0 ? { modified: f.time } : {}),
    family: a.face,
    font: a.postScript,
    style: fontStyleFromFlags(a),
    fauxBold: false,
    fauxItalic: false,
    bitmapText: a.bitmapText,
    // O u16 do registro vai até 3276,75 pt e o do XFL pode dar a volta (size negativo): o modelo para em FONT_SIZE_RANGE, senão o checkDocument recusaria o arquivo.
    size: Math.min(a.sizeTwips / 20, FONT_SIZE_RANGE[1]),
  };
}

/**
 * A Library do arquivo: ids `sym-N`, `fld-N` e `media-N` na ordem do Contents; pastas montadas pelos ids do bloco de lugar; `timelineOf`
 * converte a página de cada símbolo (com os `refs`, para as instâncias de dentro). Página que não abriu entra como símbolo vazio.
 */
export function libraryFromFla(
  tree: FlaTree,
  timelineOf: (page: FlaPage, name: string, refs: FlaRefs) => Timeline,
): { library: SymbolItem[]; libraryFolders: LibraryFolder[]; media: MediaItem[]; refs: FlaRefs } {
  const folderId = new Map<FlaItemId, string>(tree.folders.map((f, i) => [f.id, `fld-${i + 1}`]));
  const symbolId = tree.symbols.map((_, i) => `sym-${i + 1}`);
  const mediaId = tree.media.map((_, i) => `media-${i + 1}`);
  const mediaItems = tree.media.map((m, i) => mediaItemFromFla(m, mediaId[i]!, m.entry.folder === '' ? undefined : folderId.get(m.entry.folder)));
  // Os símbolos de fonte vêm depois dos bitmaps e sons, na ordem de criação (o arquivo guarda o mais novo primeiro), com ids a partir de media-(M + 1).
  const fontItems = [...tree.fonts].reverse().map((f, k) => fontItemFromFla(f, `media-${tree.media.length + k + 1}`, f.folder === '' ? undefined : folderId.get(f.folder)));
  const refs: FlaRefs = {
    symbol: new Map(tree.symbols.map((s, i) => [s.entry.n, symbolId[i]!])),
    media: new Map(tree.media.flatMap((m, i) => (mediaItems[i]?.kind === 'bitmap' ? [[m.entry.n, mediaId[i]!] as const] : []))),
    sound: new Map(tree.media.flatMap((m, i) => (mediaItems[i]?.kind === 'sound' ? [[m.entry.n, mediaId[i]!] as const] : []))),
    video: new Map(tree.media.flatMap((m, i) => (mediaItems[i]?.kind === 'video' ? [[m.entry.n, mediaId[i]!] as const] : []))),
    mediaNatural: new Map(tree.media.flatMap((m, i) => (mediaItems[i]?.kind === 'bitmap' && m.bitmap?.natural ? [[m.entry.n, m.bitmap.natural] as const] : []))),
    missing: { count: 0 },
  };
  const folderOf = (parent: FlaItemId): string | undefined => (parent === '' ? undefined : folderId.get(parent));
  const libraryFolders = breakCycles(
    tree.folders.map((f, i): LibraryFolder => {
      const folder = folderOf(f.folder);
      return { id: `fld-${i + 1}`, name: f.name, ...(folder ? { folder } : {}) };
    }),
  );
  const library = tree.symbols.map((s, i): SymbolItem => {
    const folder = folderOf(s.entry.folder);
    const timeline = s.ok ? timelineOf(s, s.entry.name, refs) : emptySymbolTimeline(s.entry.name, timelineOf);
    return {
      id: symbolId[i]!,
      name: s.entry.name,
      symbolType: SYMBOL_TYPES[s.entry.symbolType] ?? 'graphic',
      timeline: { ...timeline, name: s.entry.name },
      ...(folder ? { folder } : {}),
    };
  });
  return { library, libraryFolders: [...libraryFolders], media: [...mediaItems.filter((m): m is MediaItem => m !== null), ...fontItems], refs };
}

/** Símbolo cuja página não abriu: "Layer 1" com um keyframe vazio. */
function emptySymbolTimeline(name: string, timelineOf: (page: FlaPage, name: string, refs: FlaRefs) => Timeline): Timeline {
  const page: FlaPage = {
    layers: [
      { name: 'Layer 1', typeCode: 0, parent: null, current: true, visible: true, locked: false, outline: false, color: '#4fff4f', height: 100, keyframes: [{ start: 0, duration: 1, label: null, tween: 'none', script: '', sound: false, elements: [], tweenFields: null, hints: [] }] },
    ],
    currentFrame: 0,
    nextLayerNumber: 2,
    nextFolderNumber: 1,
    resynced: 0,
    guides: [],
  };
  return timelineOf(page, name, { symbol: new Map(), media: new Map(), missing: { count: 0 } });
}
