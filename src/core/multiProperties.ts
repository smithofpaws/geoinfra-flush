// As janelas de propriedades de dois ou mais itens da Library (Editing Properties for N Bitmaps, Sounds ou Symbols): que janela a
// seleção abre, os formulários de fábrica, a caixa que se marca ao mexer no campo, o que o OK aplica, o que o Stage Preview deixa depois
// do Cancel e quando o asterisco entra. Regra do original. Código puro e imutável: o mesmo `doc` = nada mudou.
import { bitmapItemOfForm, bitmapPropertiesForm, bitmapQualityControls, parseBitmapQuality, sameBitmapSettings, type BitmapDialogControls } from './bitmapProperties';
import type { BitmapItem, Doc, MediaItem, SoundCompression, SoundItem, SymbolItem } from './document';
import { findLibraryEntry, type LibraryEntry } from './library';
import { FACTORY_SOUND_COMPRESSION, soundControlsFor, withSoundCompression, type SoundDialogControls } from './soundProperties';
import { symbolKindOf, withSymbolKind, type SymbolKind } from './symbol';

export type MultiPropertiesKind = 'bitmaps' | 'sounds' | 'symbols' | 'mixed';

export interface MultiPropertiesTarget {
  readonly kind: MultiPropertiesKind;
  /** Os itens que existem, na ordem da seleção; a pasta conta (o que está dentro dela não). */
  readonly ids: readonly string[];
  /** "Editing Properties for 2 Bitmaps" | "... Sounds" | "... Symbols" (símbolos e mistura). */
  readonly title: string;
  /** Algum item é um símbolo Graphic (o Hatch é um). */
  readonly hasGraphic: boolean;
  /** Só com 'bitmaps': todos vieram de JPEG, também o que hoje tem Custom. */
  readonly allJpeg: boolean;
  /** Só com 'sounds': todos vieram de MP3. */
  readonly allMp3: boolean;
}

const kindOfEntry = (e: LibraryEntry): MultiPropertiesKind => {
  if (e.kind === 'symbol') return 'symbols';
  if (e.kind === 'media' && e.item.kind === 'bitmap') return 'bitmaps';
  if (e.kind === 'media' && e.item.kind === 'sound') return 'sounds';
  return 'mixed';
};

/** null com menos de dois itens que existem: vale o caminho de um item. */
export function multiPropertiesTarget(doc: Doc, ids: readonly string[]): MultiPropertiesTarget | null {
  const found = [...new Set(ids)].flatMap((id) => {
    const entry = findLibraryEntry(doc, id);
    return entry ? [{ id, entry }] : [];
  });
  if (found.length < 2) return null;
  const first = kindOfEntry(found[0]!.entry);
  const kind = found.every((f) => kindOfEntry(f.entry) === first) ? first : 'mixed';
  const every = (test: (item: MediaItem) => boolean): boolean => found.every((f) => f.entry.kind === 'media' && test(f.entry.item));
  return {
    kind,
    ids: found.map((f) => f.id),
    title: `Editing Properties for ${found.length} ${kind === 'bitmaps' ? 'Bitmaps' : kind === 'sounds' ? 'Sounds' : 'Symbols'}`,
    hasGraphic: found.some((f) => f.entry.kind === 'symbol' && f.entry.item.symbolType === 'graphic'),
    allJpeg: kind === 'bitmaps' && every((m) => m.kind === 'bitmap' && m.data.format === 'jpeg'),
    allMp3: kind === 'sounds' && every((m) => m.kind === 'sound' && !!m.mp3),
  };
}

/** O OK liga o asterisco: alguma caixa marcada, ou um Graphic na seleção. */
export function multiMarksDocument(target: MultiPropertiesTarget, anyFieldOn: boolean): boolean {
  return anyFieldOn || target.hasGraphic;
}

/** O que os controles inertes mostram marcado em No: Linkage e Sharing com um Graphic na seleção ou no Type marcado; 9-slice com o Type marcado em outro que não Movie Clip. */
export function multiInertLook(target: MultiPropertiesTarget, symbol?: MultiSymbolForm): { readonly linkageNo: boolean; readonly sliceNo: boolean } {
  const chosen = symbol?.typeOn ? symbol.type : undefined;
  return {
    linkageNo: target.hasGraphic || chosen === 'graphic' || chosen === 'hatch',
    sliceNo: chosen !== undefined && chosen !== 'movieClip',
  };
}

// ---- Bitmaps ----

export interface MultiBitmapForm {
  readonly smoothingOn: boolean;
  readonly smoothing: boolean;
  /** A caixa da Compression: leva junto Quality e Enable deblocking. */
  readonly compressionOn: boolean;
  readonly compression: 'photo' | 'lossless';
  readonly qualityMode: 'default' | 'custom';
  readonly customText: string;
  readonly deblocking: boolean;
}

export const FACTORY_MULTI_BITMAP_FORM: MultiBitmapForm = {
  smoothingOn: false,
  smoothing: false,
  compressionOn: false,
  compression: 'photo',
  qualityMode: 'default',
  customText: '50',
  deblocking: false,
};

/** Mexer num campo: o valor novo e a caixa dele marcada. Marcar ou desmarcar a caixa em si é `{ ...form, compressionOn }`. */
export function editMultiBitmap(form: MultiBitmapForm, patch: Partial<Omit<MultiBitmapForm, 'smoothingOn' | 'compressionOn'>>): MultiBitmapForm {
  const { smoothing, ...quality } = patch;
  return {
    ...form,
    ...patch,
    ...(smoothing !== undefined ? { smoothingOn: true } : {}),
    ...(Object.keys(quality).length > 0 ? { compressionOn: true } : {}),
  };
}

export function multiBitmapControls(target: MultiPropertiesTarget, form: MultiBitmapForm, documentQuality: number): BitmapDialogControls {
  return bitmapQualityControls(target.allJpeg, form, documentQuality);
}

/** A Quality que o OK recusa: só com Photo e Custom à vista, mesmo com a caixa da Compression desmarcada. */
export function multiBitmapInvalid(form: MultiBitmapForm): 'range' | 'integer' | null {
  if (form.compression !== 'photo' || form.qualityMode !== 'custom') return null;
  const parsed = parseBitmapQuality(form.customText);
  return typeof parsed === 'string' ? parsed : null;
}

/** O formulário como o Stage Preview o aplica, sem deixar valor inválido no item: o inteiro fora da faixa vai a 0 ou 100; o que não é inteiro desmarca a Compression. */
export function stagePreviewForm(form: MultiBitmapForm): MultiBitmapForm {
  const invalid = multiBitmapInvalid(form);
  if (invalid === null) return form;
  if (invalid === 'integer') return { ...form, compressionOn: false };
  return { ...form, customText: Number(form.customText.trim()) < 0 ? '0' : '100' };
}

/** O que fica nos itens: os Stage Previews menos o último e, no OK, o formulário por cima. */
export function keptBitmapForms(previews: readonly MultiBitmapForm[], ok?: MultiBitmapForm): readonly MultiBitmapForm[] {
  const kept = previews.slice(0, -1);
  return ok ? [...kept, ok] : kept;
}

function bitmapWithForms(item: BitmapItem, forms: readonly MultiBitmapForm[]): BitmapItem {
  let out = item;
  for (const f of forms) {
    if (!f.smoothingOn && !f.compressionOn) continue;
    const next = bitmapItemOfForm(out, {
      ...bitmapPropertiesForm(out),
      ...(f.smoothingOn ? { smoothing: f.smoothing } : {}),
      ...(f.compressionOn ? { compression: f.compression, qualityMode: f.qualityMode, customText: f.customText, deblocking: f.deblocking } : {}),
    });
    if (!('invalid' in next) && !sameBitmapSettings(next, out)) out = next;
  }
  return out;
}

/**
 * Aplica `forms`, em ordem, aos bitmaps `ids` de um documento. Nada marcado ou nada mudou: o mesmo `doc`; item que não mudou: o mesmo
 * objeto. A função devolvida lembra o que já converteu: a mesma lista `media` dá a mesma lista nova, para os estados do Desfazer
 * continuarem dividindo memória.
 */
export function bitmapFormsWriter(ids: readonly string[], forms: readonly MultiBitmapForm[]): (doc: Doc) => Doc {
  const wanted = new Set(ids);
  const items = new WeakMap<BitmapItem, BitmapItem>();
  const lists = new WeakMap<readonly MediaItem[], readonly MediaItem[]>();
  const write = (item: MediaItem): MediaItem => {
    if (item.kind !== 'bitmap' || !wanted.has(item.id)) return item;
    let next = items.get(item);
    if (!next) items.set(item, (next = bitmapWithForms(item, forms)));
    return next;
  };
  return (doc) => {
    const media = doc.media;
    if (!media) return doc;
    let next = lists.get(media);
    if (!next) {
      const mapped = media.map(write);
      lists.set(media, (next = mapped.some((m, i) => m !== media[i]) ? mapped : media));
    }
    return next === media ? doc : { ...doc, media: next };
  };
}

// ---- Sons ----

export interface MultiSoundForm {
  readonly compressionOn: boolean;
  readonly compression: SoundCompression;
}

/** Default com as opções de fábrica; Use imported MP3 quality já ligado quando todos vieram de MP3 (só aparece ao escolher MP3). */
export function multiSoundForm(target: MultiPropertiesTarget): MultiSoundForm {
  return { compressionOn: false, compression: { ...FACTORY_SOUND_COMPRESSION, useImportedMp3: target.allMp3 } };
}

export function editMultiSound(form: MultiSoundForm, patch: Partial<SoundCompression>): MultiSoundForm {
  return { compressionOn: true, compression: { ...form.compression, ...patch } };
}

export function multiSoundControls(target: MultiPropertiesTarget, c: SoundCompression): SoundDialogControls {
  return soundControlsFor(target.allMp3, c);
}

/** A compressão da janela num item: Default são as opções de fábrica; o Convert obrigatório grava mono; Use imported só em item de MP3. */
function soundCompressionFor(item: SoundItem, c: SoundCompression): SoundCompression {
  if (c.kind === 'default') return FACTORY_SOUND_COMPRESSION;
  const useImportedMp3 = c.useImportedMp3 && !!item.mp3;
  const forced = soundControlsFor(!!item.mp3, { ...c, useImportedMp3 }).convert === 'forced';
  return { ...c, useImportedMp3, mono: forced || c.mono };
}

export function applyMultiSound(doc: Doc, ids: readonly string[], form: MultiSoundForm): Doc {
  if (!form.compressionOn || !doc.media) return doc;
  const wanted = new Set(ids);
  const media = doc.media.map((m) => (m.kind === 'sound' && wanted.has(m.id) ? withSoundCompression(m, soundCompressionFor(m, form.compression)) : m));
  return media.some((m, i) => m !== doc.media![i]) ? { ...doc, media } : doc;
}

// ---- Símbolos ----

export interface MultiSymbolForm {
  readonly typeOn: boolean;
  readonly type: SymbolKind;
}

export const FACTORY_MULTI_SYMBOL_FORM: MultiSymbolForm = { typeOn: false, type: 'movieClip' };

export function editMultiSymbol(form: MultiSymbolForm, type: SymbolKind): MultiSymbolForm {
  return { ...form, typeOn: true, type };
}

/** O tipo dos N itens. As instâncias mantêm `instance.type`, como na Symbol Properties de um item. */
export function applyMultiSymbols(doc: Doc, ids: readonly string[], form: MultiSymbolForm): Doc {
  if (!form.typeOn || !doc.library) return doc;
  const wanted = new Set(ids);
  const library = doc.library.map((i: SymbolItem) => (wanted.has(i.id) && symbolKindOf(i) !== form.type ? withSymbolKind(i, form.type) : i));
  return library.some((i, n) => i !== doc.library![n]) ? { ...doc, library } : doc;
}

/** O que a janela devolve no OK, por tipo. */
export type MultiPropertiesForm =
  | { readonly kind: 'bitmaps'; readonly form: MultiBitmapForm }
  | { readonly kind: 'sounds'; readonly form: MultiSoundForm }
  | { readonly kind: 'symbols'; readonly form: MultiSymbolForm }
  | { readonly kind: 'mixed' };
