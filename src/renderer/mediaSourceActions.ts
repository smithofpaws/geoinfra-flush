// A fiação do Update, do Import... e do Test das janelas Bitmap Properties e Sound Properties: lê o arquivo (main), decodifica pelo Chromium, codifica
// pelo core. Nenhuma regra mora aqui: o caminho relativo, a linha de compressão, o plano do SWF e o item do formulário são de core/bitmapProperties.ts,
// core/bitmapCompression.ts e core/soundProperties.ts. Nada daqui grava passo: só o OK da janela grava.
import {
  bitmapCompressionResult,
  bitmapCompressionText,
  bitmapLook,
  planNeedsPixels,
  swfBitmapPlan,
  type SwfBitmapData,
} from '../core/bitmapCompression';
import {
  BITMAP_IMPORT_FAILED,
  bitmapItemOfForm,
  QUALITY_INTEGER_TEXT,
  QUALITY_RANGE_TEXT,
  resolveSourcePath,
  type BitmapPropertiesForm,
} from '../core/bitmapProperties';
import type { BitmapItem } from '../core/document';
import { bitmapSourceOf, classifyImportFile, fileNameOf, IMPORT_UNKNOWN_ERROR, soundSourceOf, type ImportedFile } from '../core/importMedia';
import type { SoundPropertiesForm } from '../core/soundProperties';
import { bitmapCompressedImage, bitmapSourcePixels, bitmapStoredCanvas } from './bitmapCache';
import { deflate } from './importDecode';
import { decode, type Loaded } from './importActions';

export interface MediaSourceDeps {
  /** O caminho do documento aberto (para o caminho relativo da origem); null = ainda não salvo. */
  readonly documentPath: string | null;
  /** O aviso por cima da janela (só OK). */
  readonly tell: (text: string) => Promise<void>;
}

/** O que o Test e o preview mostram: a linha de baixo, os pixels guardados e, nos Photo, o JPEG comprimido. */
export type BitmapInspect =
  | { readonly warning: string }
  | { readonly text: string; readonly stored: CanvasImageSource; readonly compressed: CanvasImageSource | null };

/** Lê e decodifica um arquivo já lido como imagem ou som; lança se não for. */
async function decodeLoaded(path: string, bytes: Uint8Array, modified: number, want: 'image' | 'sound'): Promise<Extract<ImportedFile, { kind: typeof want }>> {
  const name = fileNameOf(path);
  const loaded: Loaded = { name, path, bytes, modified, cls: classifyImportFile(name, bytes) };
  if (loaded.cls.kind !== want) throw new Error(IMPORT_UNKNOWN_ERROR);
  const d = await decode(loaded, false, 'library');
  if (d === 'skipped' || d.kind !== want) throw new Error(IMPORT_UNKNOWN_ERROR);
  return d as Extract<ImportedFile, { kind: typeof want }>;
}

/** O arquivo no caminho (lido e decodificado); lança com o aviso do original se não é do tipo. */
async function readSource(path: string, want: 'image' | 'sound'): Promise<Extract<ImportedFile, { kind: typeof want }>> {
  const r = await window.host.readImportFile(path);
  if (!r.ok) throw new Error(IMPORT_UNKNOWN_ERROR);
  return decodeLoaded(path, r.bytes, r.modified, want);
}

type Form = BitmapPropertiesForm | SoundPropertiesForm;
interface Flow<F extends Form> {
  readonly kind: 'bitmap' | 'sound';
  readonly title: 'Import Bitmap' | 'Import Sound';
  readonly withSource: (form: F, file: ImportedFile) => F;
  readonly knownPath: (form: F) => string | undefined;
}

/** Escolhe um arquivo na janela "Import Bitmap"/"Import Sound" e o lê; null = Cancel; ilegível: o aviso do original (e, no Import... do bitmap, o "Bitmap import failed."). */
async function pick<F extends Form>(flow: Flow<F>, form: F, deps: MediaSourceDeps, importing: boolean): Promise<F | null> {
  const picked = await window.host.showImportDialog(flow.title);
  const path = picked?.[0];
  if (!path) return null;
  try {
    return flow.withSource(form, await readSource(path, flow.kind === 'bitmap' ? 'image' : 'sound'));
  } catch {
    await deps.tell(IMPORT_UNKNOWN_ERROR);
    if (importing && flow.kind === 'bitmap') await deps.tell(BITMAP_IMPORT_FAILED);
    return null;
  }
}

/**
 * Update: relê o arquivo pelo caminho relativo à pasta do documento (ou o absoluto de um Update ou Import... de antes). Achando, o formulário ganha a origem nova;
 * ausente: abre a janela de abrir; ilegível: o aviso e depois a janela de abrir. null = nada mudou.
 */
async function update<F extends Form>(flow: Flow<F>, current: string | undefined, form: F, deps: MediaSourceDeps): Promise<F | null> {
  const known = flow.knownPath(form) ?? current;
  const path = known ? resolveSourcePath(known, deps.documentPath) : null;
  if (path) {
    const r = await window.host.readImportFile(path);
    if (r.ok) {
      try {
        return flow.withSource(form, await decodeLoaded(path, r.bytes, r.modified, flow.kind === 'bitmap' ? 'image' : 'sound'));
      } catch {
        await deps.tell(IMPORT_UNKNOWN_ERROR);
      }
    }
  }
  return pick(flow, form, deps, false);
}

const bitmapFlow: Flow<BitmapPropertiesForm> = {
  kind: 'bitmap',
  title: 'Import Bitmap',
  withSource: (form, file) => ({ ...form, source: bitmapSourceOf(file as Extract<ImportedFile, { kind: 'image' }>) }),
  knownPath: (form) => form.source?.sourcePath,
};
const soundFlow: Flow<SoundPropertiesForm> = {
  kind: 'sound',
  title: 'Import Sound',
  withSource: (form, file) => ({ ...form, source: soundSourceOf(file as Extract<ImportedFile, { kind: 'sound' }>) }),
  knownPath: (form) => form.source?.sourcePath,
};

export const updateBitmap = (item: BitmapItem, form: BitmapPropertiesForm, deps: MediaSourceDeps): Promise<BitmapPropertiesForm | null> => update(bitmapFlow, item.sourcePath, form, deps);
export const importBitmap = (form: BitmapPropertiesForm, deps: MediaSourceDeps): Promise<BitmapPropertiesForm | null> => pick(bitmapFlow, form, deps, true);
export const updateSound = (sourcePath: string | undefined, form: SoundPropertiesForm, deps: MediaSourceDeps): Promise<SoundPropertiesForm | null> => update(soundFlow, sourcePath, form, deps);
export const importSound = (form: SoundPropertiesForm, deps: MediaSourceDeps): Promise<SoundPropertiesForm | null> => pick(soundFlow, form, deps, true);

/**
 * O Test e a linha de baixo da Bitmap Properties: o item que o formulário descreve, o plano do SWF dele (swfBitmapPlan com os pixels do bitmapCache), a linha e
 * o preview (os pixels guardados e, nos Photo, o JPEG comprimido). A qualidade inválida volta como aviso.
 */
export async function inspectBitmap(item: BitmapItem, form: BitmapPropertiesForm, documentQuality: number): Promise<BitmapInspect> {
  const virtual = bitmapItemOfForm(item, form);
  if ('invalid' in virtual) return { warning: virtual.invalid === 'range' ? QUALITY_RANGE_TEXT : QUALITY_INTEGER_TEXT };
  const stored = await bitmapStoredCanvas(virtual);
  let text = bitmapCompressionText(bitmapCompressionResult(virtual, null), virtual.width, virtual.height);
  if (bitmapCompressionResult(virtual, null).kind !== 'document') {
    const pixels = planNeedsPixels(virtual) ? await bitmapSourcePixels(virtual) : null;
    const { toDeflate, ...rest } = swfBitmapPlan(virtual, documentQuality, () => pixels!);
    const data: SwfBitmapData = toDeflate ? { ...rest, zlib: await deflate(toDeflate) } : rest;
    text = bitmapCompressionText(bitmapCompressionResult(virtual, data), virtual.width, virtual.height);
  }
  const look = bitmapLook(virtual, documentQuality);
  const compressed = look.kind === 'jpeg' ? await bitmapCompressedImage(virtual, look.quality, look.deblocking) : null;
  return { text, stored, compressed };
}
