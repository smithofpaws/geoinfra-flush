// Ctrl+V de uma imagem copiada em outro programa: de onde ela veio, o nome do item, o lugar no palco e o plano inteiro (item novo na
// Library e instância selecionada no palco, uma linha "Paste"). Como o original (
// "Imagem copiada em outro programa"). O main só lê a área de transferência e o renderer decodifica pelo mesmo caminho do File > Import; a regra é toda daqui.
// Código puro e imutável: nenhuma função muda o que recebe; `null` quer dizer "nada muda, sem passo de Desfazer".
import { translation } from './affine';
import { bitmapElement, mediaOf, nextMediaId } from './bitmap';
import { frameContentAt, setFrameContent, type BitmapItem, type Doc } from './document';
import type { Point } from './geometry';
import { groupsOnly, placeFrameSelection } from './group';
import { classifyImportFile, importCompression, type ImportedFrame } from './importMedia';
import { libraryFoldersOf } from './library';
import { commitStageSelection } from './multiLayer';
import { isMultiFrame } from './selection';
import { pasteOffset, pasteTargetOk, type StageClipboardPlan, type StageClipboardState } from './stageClipboard';
import { libraryOf, resolveInstances } from './symbol';

/** De onde a imagem da área de transferência veio: o formato "PNG" de um programa ('png') ou só um bitmap que o Chromium converteu ('dib'). */
export type PastedImageOrigin = 'png' | 'dib';

/** O nome que o original dá ao item colado pelo formato "PNG" (sempre o mesmo, repetido sem aviso). */
export const PASTED_PNG_NAME = 'flush0.png';

/**
 * `types` = ClipboardItem.types do Electron (o item que tem 'image/png'). Só 'image/png' → 'dib' (o Chromium montou o PNG de um bitmap); qualquer
 * outro tipo junto (HTML do navegador, OLE do Paint, formatos da Ferramenta de Captura) → 'png'.
 */
export function pastedImageOrigin(types: readonly string[]): PastedImageOrigin {
  return types.length > 0 && types.every((t) => t === 'image/png') ? 'dib' : 'png';
}

/**
 * 'png' → PASTED_PNG_NAME. 'dib' → "Bitmap N", N = itens de bitmap de `doc.media` (em qualquer pasta) + 1; se o nome já está na raiz da Library
 * (símbolo, pasta ou mídia, sem maiúsculas), o próximo N livre.
 */
export function pastedBitmapName(doc: Doc, origin: PastedImageOrigin): string {
  if (origin === 'png') return PASTED_PNG_NAME;
  const root = new Set(
    [...libraryOf(doc).filter((i) => i.folder === undefined).map((i) => i.name), ...libraryFoldersOf(doc).filter((f) => f.folder === undefined).map((f) => f.name), ...mediaOf(doc).filter((m) => m.folder === undefined).map((m) => m.name)].map((n) =>
      n.toLowerCase(),
    ),
  );
  let n = mediaOf(doc).filter((m) => m.kind === 'bitmap').length + 1;
  while (root.has(`bitmap ${n}`)) n++;
  return `Bitmap ${n}`;
}

/**
 * O deslocamento do canto (0, 0) da imagem w×h: pasteOffset da caixa [0,w]×[0,h] para `center`; no eixo em que w > stage.width (h > stage.height)
 * a coordenada é 0. Fronteira (igual ao palco) não conferida: estrito.
 */
export function pastedImageOffset(width: number, height: number, center: Point, stage: { readonly width: number; readonly height: number }): Point {
  const [dx, dy] = pasteOffset({ minX: 0, minY: 0, maxX: width, maxY: height }, center);
  return [width > stage.width ? 0 : dx, height > stage.height ? 0 : dy];
}

/** classifyImportFile(PASTED_PNG_NAME, bytes) restrito ao PNG: 'image' com o tamanho do IHDR, ou 'unreadable' (cabeçalho ruim, vazio, lado acima de BITMAP_SIDE_MAX ou acima de MAX_IMPORT_PIXELS). Não decodifica. */
export function classifyPastedImage(bytes: Uint8Array): { readonly kind: 'image'; readonly width: number; readonly height: number } | { readonly kind: 'unreadable' } {
  const cls = classifyImportFile(PASTED_PNG_NAME, bytes);
  return cls.kind === 'image' && cls.format === 'png' ? { kind: 'image', width: cls.width, height: cls.height } : { kind: 'unreadable' };
}

/** O que o renderer entrega: a origem e o quadro decodificado pelo mesmo `decode` do Import (rgbaToLossless + zlib). */
export interface PastedImage {
  readonly origin: PastedImageOrigin;
  readonly frame: ImportedFrame;
}

/**
 * O Ctrl+V de imagem de fora. null (nada, sem passo) quando: !pasteTargetOk(view, layer, frame), seleção de vários quadros, ou `center` null.
 * Senão: commitStageSelection; BitmapItem novo no fim de `media` (nome pastedBitmapName, sem folder, sourcePath, modified, smoothing nem quality;
 * compression = importCompression('png', ...) para 'png' e 'photo' para 'dib'); bitmapElement no topo de (layer, frame), na posição de
 * pastedImageOffset; resolveInstances. Plano 'step' do stageClipboard: linha "Paste", seleção = só a instância nova, sem clipboard.
 */
export function planPasteImage(state: StageClipboardState, image: PastedImage, opts: { readonly center: Point | null }): Extract<StageClipboardPlan, { kind: 'step' }> | null {
  const { view, layer, frame } = state;
  if (!opts.center || !pasteTargetOk(view, layer, frame) || isMultiFrame(state.selection)) return null;
  const { frame: pixels } = image;
  const released = commitStageSelection(view, state.selection);
  const item: BitmapItem = {
    kind: 'bitmap',
    id: nextMediaId(released),
    name: pastedBitmapName(released, image.origin),
    width: pixels.width,
    height: pixels.height,
    // O original importa o PNG da área de transferência como o arquivo (mesma escolha Lossless ou Photo); o bitmap sem PNG é sempre Photo.
    compression: image.origin === 'dib' ? 'photo' : importCompression('png', pixels.width, pixels.height, pixels.data.format === 'lossless' ? pixels.data.zlib.length : 0),
    data: pixels.data,
  };
  const [dx, dy] = pastedImageOffset(pixels.width, pixels.height, opts.center, view);
  const content = frameContentAt(released, layer, frame)!;
  const element = bitmapElement(item, dx === 0 && dy === 0 ? undefined : translation(dx, dy));
  const withItem: Doc = { ...released, media: [...mediaOf(released), item] };
  const doc = resolveInstances(setFrameContent(withItem, layer, frame, { shape: content.shape, elements: [...content.elements, element] }));
  const selection = placeFrameSelection({ layer, frame }, groupsOnly(content.shape, [content.elements.length]));
  return { kind: 'step', action: 'edit.pasteInCenter', doc, selection, current: null };
}
