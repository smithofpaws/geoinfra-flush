// Os pixels dos bitmaps do documento (o estado sem React, que a página do Export HTML Canvas também leva — bitmapCache.ts põe o hook por cima): decodifica cada mídia uma vez (zlib pelo DecompressionStream, JPEG pelo createImageBitmap) e
// guarda uma tela por item e por recolorir (Color Effect e esmaecido, só para desenhar). Nada vai para o documento nem para o Desfazer.
// O que o palco mostra de um Photo é o JPEG que vai no SWF (bitmapLook: o JPEG do core decodificado pelo Chromium; com o deblocking, os coeficientes
// decodificados e filtrados pelo core); a miniatura da Library segue com os pixels guardados (bitmapStoredImage).
import { bitmapPixels, recolorPixels } from '../core/bitmap';
import { bitmapEncoderPixels, bitmapLook, photoShownPixels, type BitmapLook, type DocumentJpeg } from '../core/bitmapCompression';
import type { BitmapItem, BitmapRecolor, Doc } from '../core/document';
import { filteredPhotoPixels } from '../core/photoDeblock';
import { encodePhotoJpeg } from '../core/photoJpeg';
import type { RgbaImage } from '../core/png';
import { FACTORY_PUBLISH, publishSettingsOf } from '../core/publish';
import { context2d, newCanvas, type ScratchCanvas } from './canvasFactory';

interface Decoded {
  readonly canvas: ScratchCanvas;
  readonly rgba: RgbaImage;
  /** Os bytes A,R,G,B pré-multiplicados como o arquivo guarda (só o lossless), para o painel Info mostrar a cor guardada do pixel. */
  readonly stored?: Uint8Array;
}

const decoded = new WeakMap<BitmapItem, Decoded>();
const pending = new Map<BitmapItem, Promise<void>>();
const failed = new WeakSet<BitmapItem>();
const recolored = new WeakMap<Decoded, Map<string, ScratchCanvas>>();
/** Os pixels recoloridos (a amostragem do palco lê pixels, não a tela), por imagem e recolor. */
const recoloredPixels = new WeakMap<Decoded, Map<string, RgbaImage>>();
/** O que o palco mostra de um item comprimido (por chave do look: qualidade e deblocking). */
const shown = new WeakMap<BitmapItem, Map<string, Decoded>>();
const shownPending = new WeakMap<BitmapItem, Map<string, Promise<void>>>();
/** A última imagem pronta de cada mídia: o palco a desenha enquanto a nova comprime (sem piscar depois do OK). */
const lastShown = new Map<string, Decoded>();
/** A JPEG Quality e o Enable JPEG deblocking das Publish Settings do documento (os Photo sem Custom de itens sem perda os usam). */
let documentJpeg: DocumentJpeg = FACTORY_PUBLISH;

export type PhotoFilter = (source: RgbaImage, quality: number) => Promise<RgbaImage>;
let photoFilter: PhotoFilter = async (source, quality) => filteredPhotoPixels(source, quality);

/** A janela troca o filtro síncrono do core pelo Worker; a página exportada, o Worker de exportação e o compare ficam com o síncrono. */
export function installPhotoFilter(filter: PhotoFilter): void {
  photoFilter = filter;
}
/** Os bitmaps do documento na tela (o desenho só tem o id da mídia). */
let active = new Map<string, BitmapItem>();
const listeners = new Set<() => void>();
let tick = 0;

const notify = (): void => {
  tick++;
  for (const l of listeners) l();
};

export function onBitmapsDecoded(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** O contador que sobe quando uma mídia termina de decodificar (o useBitmapTick de bitmapCache.ts o lê). */
export const bitmapTick = (): number => tick;

async function inflate(zlib: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([zlib as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** O maior lado de tela de desenho que o Chromium aceita com folga; um bitmap mais largo ou alto (40000×4) usa uma tela reduzida nesse eixo. */
const MAX_CANVAS_SIDE = 16384;

/**
 * A tela de um bitmap. Com um lado acima de MAX_CANVAS_SIDE a tela é reduzida só nesse eixo (vizinho mais próximo) e quem desenha a estica de volta ao
 * tamanho do item (drawImage com a largura e a altura do bitmap); o documento guarda os pixels inteiros.
 */
function canvasOf(image: RgbaImage, frequent = false): ScratchCanvas {
  const cw = Math.min(image.width, MAX_CANVAS_SIDE);
  const ch = Math.min(image.height, MAX_CANVAS_SIDE);
  const canvas = newCanvas(cw, ch);
  let pixels = new Uint8ClampedArray(image.data);
  if (cw !== image.width || ch !== image.height) {
    pixels = new Uint8ClampedArray(cw * ch * 4);
    for (let y = 0; y < ch; y++) {
      const sy = Math.min(image.height - 1, Math.floor((y * image.height) / ch));
      for (let x = 0; x < cw; x++) {
        const sx = Math.min(image.width - 1, Math.floor((x * image.width) / cw));
        pixels.set(image.data.subarray((sy * image.width + sx) * 4, (sy * image.width + sx) * 4 + 4), (y * cw + x) * 4);
      }
    }
  }
  context2d(canvas, frequent ? { willReadFrequently: true } : undefined).putImageData(new ImageData(pixels, cw, ch), 0, 0);
  return canvas;
}

/** Os pixels de um JPEG (o arquivo ou o que o codificador gravou) pelo decodificador do Chromium, sem pré-multiplicar nem converter a cor. */
async function decodeJpeg(bytes: Uint8Array): Promise<Decoded> {
  const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: 'image/jpeg' }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const canvas = newCanvas(bitmap.width, bitmap.height);
  const ctx = context2d(canvas, { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0);
  const px = ctx.getImageData(0, 0, canvas.width, canvas.height);
  bitmap.close();
  return { canvas, rgba: { width: canvas.width, height: canvas.height, data: new Uint8Array(px.data.buffer) } };
}

/** Os pixels guardados de um item (sem cache): o JPEG decodificado ou o zlib sem perda descomprimido. */
async function decodeStored(item: BitmapItem): Promise<Decoded> {
  if (item.data.format === 'jpeg') return decodeJpeg(item.data.bytes);
  const raw = await inflate(item.data.zlib);
  const rgba = bitmapPixels(item, () => raw);
  if (!rgba) throw new Error('bitmap sem dados');
  return { canvas: canvasOf(rgba), rgba, stored: raw };
}

async function decode(item: BitmapItem): Promise<void> {
  try {
    decoded.set(item, await decodeStored(item));
  } catch {
    failed.add(item);
  }
}

function start(item: BitmapItem): Promise<void> {
  let p = pending.get(item);
  if (!p) {
    p = decode(item).then(() => {
      pending.delete(item);
      notify();
    });
    pending.set(item, p);
  }
  return p;
}

const lookKey = (look: Extract<BitmapLook, { kind: 'jpeg' }>): string => `${look.quality}|${look.deblocking ? 'd' : ''}`;

/** Os pixels de que o codificador parte: os guardados (pré-multiplicados) de um item sem perda, o JPEG decodificado do item de JPEG. */
function encoderSource(item: BitmapItem, base: Decoded): RgbaImage {
  return bitmapEncoderPixels(item, () => base.stored!) ?? base.rgba;
}

/** Os pixels de um look JPEG, com a cor dividida pelo alfa: o filtrado parte dos coeficientes; o sem filtro é o JPEG decodificado pelo Chromium. */
async function lookPixels(source: RgbaImage, look: Extract<BitmapLook, { kind: 'jpeg' }>): Promise<RgbaImage> {
  if (look.deblocking) return photoFilter(source, look.quality);
  const jpeg = await decodeJpeg(encodePhotoJpeg(source, look.quality, false));
  return photoShownPixels(jpeg.rgba, source);
}

/** Comprime o item no look e guarda; resolve quando pronto. */
function startLook(item: BitmapItem, look: Extract<BitmapLook, { kind: 'jpeg' }>, base: Decoded): Promise<void> {
  const key = lookKey(look);
  let pend = shownPending.get(item);
  if (!pend) shownPending.set(item, (pend = new Map()));
  let p = pend.get(key);
  if (!p) {
    const pending = pend;
    p = (async () => {
      try {
        const rgba = await lookPixels(encoderSource(item, base), look);
        const entry: Decoded = { canvas: canvasOf(rgba), rgba };
        let map = shown.get(item);
        if (!map) shown.set(item, (map = new Map()));
        map.set(key, entry);
        lastShown.set(item.id, entry);
      } catch {
        failed.add(item);
      } finally {
        pending.delete(key);
        notify();
      }
    })();
    pend.set(key, p);
  }
  return p;
}

/** O que o palco desenha do item agora: os pixels guardados, ou o JPEG comprimido; null enquanto nada está pronto (pede o que falta). */
function displayed(item: BitmapItem): Decoded | null {
  const base = decoded.get(item);
  if (!base) {
    if (!failed.has(item)) void start(item);
    // Um item novo da mesma mídia (depois do OK, do Update, do Desfazer): a última imagem pronta fica na tela até a nova decodificar.
    return lastShown.get(item.id) ?? null;
  }
  const look = bitmapLook(item, documentJpeg);
  if (look.kind === 'stored') {
    lastShown.set(item.id, base);
    return base;
  }
  const hit = shown.get(item)?.get(lookKey(look));
  if (hit) {
    lastShown.set(item.id, hit);
    return hit;
  }
  if (!failed.has(item)) void startLook(item, look, base);
  return lastShown.get(item.id) ?? null;
}

/**
 * Decodifica todas as mídias de bitmap do documento e comprime as que o palco mostra como JPEG; resolve quando todas estão prontas. Idempotente.
 * `onScreen`: o documento é o da tela. O palco já desenhou com os itens anteriores quando isto roda, e voltar a itens prontos (Cancel depois de um
 * Stage Preview, Desfazer) não decodifica nada: o aviso é a própria troca.
 */
export async function ensureBitmaps(doc: Doc, onScreen = false): Promise<void> {
  const items = (doc.media ?? []).filter((m): m is BitmapItem => m.kind === 'bitmap');
  const replaced = onScreen && (items.length !== active.size || items.some((m) => active.get(m.id) !== m));
  active = new Map(items.map((m) => [m.id, m]));
  const { jpegQuality, jpegDeblocking } = publishSettingsOf(doc);
  const changed = jpegQuality !== documentJpeg.jpegQuality || jpegDeblocking !== documentJpeg.jpegDeblocking;
  documentJpeg = { jpegQuality, jpegDeblocking };
  if (replaced) notify();
  await Promise.all(items.filter((i) => !decoded.has(i) && !failed.has(i)).map(start));
  await Promise.all(
    items.map((i) => {
      const base = decoded.get(i);
      const look = bitmapLook(i, documentJpeg);
      if (!base || look.kind === 'stored' || shown.get(i)?.has(lookKey(look))) return undefined;
      return startLook(i, look, base);
    }),
  );
  if (changed) notify();
}

/** O item de bitmap do documento na tela com este id. */
export const activeBitmap = (mediaId: string): BitmapItem | undefined => active.get(mediaId);

/**
 * O pixel (x, y) inteiro do bitmap como está guardado: [r, g, b, a], o lossless com o RGB pré-multiplicado pelo alfa (o que o Info do original mostra),
 * o JPEG com alfa 255. null enquanto o bitmap decodifica (a decodificação é pedida) ou se não existe.
 */
export function bitmapStoredPixel(mediaId: string, x: number, y: number): readonly [number, number, number, number] | null {
  const item = active.get(mediaId);
  if (!item) return null;
  const d = decoded.get(item);
  if (!d) {
    if (!failed.has(item)) void start(item);
    return null;
  }
  if (d.stored) {
    const at = (y * item.width + x) * 4;
    return [d.stored[at + 1]!, d.stored[at + 2]!, d.stored[at + 3]!, d.stored[at]!];
  }
  const at = (y * d.rgba.width + x) * 4;
  return [d.rgba.data[at]!, d.rgba.data[at + 1]!, d.rgba.data[at + 2]!, 255];
}

/** A tela dos pixels de `base` pedida com willReadFrequently (memória comum), a que o desenho de uma tela assim usa; a do palco segue sendo a de `base.canvas`. */
const readback = new WeakMap<Decoded, ScratchCanvas>();

const recolorKey = (recolor: BitmapRecolor): string => `${recolor.transform ? `${recolor.transform.mult.join(',')};${recolor.transform.add.join(',')}` : ''}|${recolor.faded ? 'f' : ''}`;

/**
 * Os pixels que o palco desenha do item agora, com o recolor (Color Effect, esmaecido) aplicado; em cache por imagem e recolor, como bitmapImage; null enquanto decodifica (pede o
 * redesenho). A base é a que o palco mostra (o JPEG de publicação de um Photo), e não os pixels guardados.
 */
export function bitmapShownRgba(item: BitmapItem, recolor?: BitmapRecolor): RgbaImage | null {
  const base = displayed(item);
  if (!base) return null;
  if (!recolor || (!recolor.transform && !recolor.faded)) return base.rgba;
  const key = recolorKey(recolor);
  let per = recoloredPixels.get(base);
  if (!per) recoloredPixels.set(base, (per = new Map()));
  let out = per.get(key);
  if (!out) per.set(key, (out = recolorPixels(base.rgba, recolor)));
  return out;
}

/**
 * A imagem pronta do palco (com o recolor aplicado, em cache por imagem e recolor), ou null enquanto decodifica (pede redesenho quando termina).
 * `frequent` (o destino é uma tela willReadFrequently: as exportações, na janela e no Worker) devolve uma tela da mesma memória comum, nos dois lados: um
 * bitmap na GPU num lado e na CPU no outro dá borda suavizada diferente entre a exportação da janela e a do Worker.
 */
export function bitmapImage(item: BitmapItem, recolor?: BitmapRecolor, frequent = false): CanvasImageSource | null {
  const base = displayed(item);
  if (!base) return null;
  if (!recolor || (!recolor.transform && !recolor.faded)) {
    if (!frequent) return base.canvas;
    let own = readback.get(base);
    if (!own) readback.set(base, (own = canvasOf(base.rgba, true)));
    return own;
  }
  const key = `${recolorKey(recolor)}${frequent ? '|m' : ''}`;
  let per = recolored.get(base);
  if (!per) recolored.set(base, (per = new Map()));
  let out = per.get(key);
  if (!out) per.set(key, (out = canvasOf(recolorPixels(base.rgba, recolor), frequent)));
  return out;
}

/** Os pixels guardados do item: a miniatura da Library mostra o bitmap sem a compressão nem o filtro, como o original. */
export function bitmapStoredImage(item: BitmapItem): CanvasImageSource | null {
  const base = decoded.get(item);
  if (!base) {
    if (!failed.has(item)) void start(item);
    return null;
  }
  return base.canvas;
}

/** A tela dos pixels guardados de um item (o preview das janelas); aceita um item que não está no documento (o do formulário). */
export async function bitmapStoredCanvas(item: BitmapItem): Promise<CanvasImageSource> {
  let base = decoded.get(item);
  if (!base) {
    base = await decodeStored(item);
    decoded.set(item, base);
  }
  return base.canvas;
}

/** Os pixels de que o codificador parte (SWF e Test): os guardados de um item sem perda ou o JPEG decodificado. Aceita um item que não está no documento (o do formulário). */
export async function bitmapSourcePixels(item: BitmapItem): Promise<RgbaImage> {
  let base = decoded.get(item);
  if (!base) {
    base = await decodeStored(item);
    decoded.set(item, base);
  }
  return encoderSource(item, base);
}

/** O item num look JPEG como o palco o mostraria (o preview da janela), com o alfa de volta. */
export async function bitmapCompressedImage(item: BitmapItem, look: Extract<BitmapLook, { kind: 'jpeg' }>): Promise<CanvasImageSource> {
  return canvasOf(await lookPixels(await bitmapSourcePixels(item), look));
}

/**
 * Os pixels que o palco mostra do item agora (o que o Export HTML Canvas guarda no arquivo): os guardados de um item sem perda ou o JPEG comprimido do look, em RGBA como
 * a tela os recebe. null enquanto nada está pronto (ensureBitmaps espera).
 */
export const bitmapShownPixels = (item: BitmapItem): RgbaImage | null => displayed(item)?.rgba ?? null;

/**
 * A página do Export HTML Canvas põe os pixels já prontos (o que bitmapShownPixels guardou na exportação): o item é só o necessário para desenhar (id, tamanho e Allow smoothing),
 * sem compressão nem dados; o desenho o pega pelo id da mídia como o de um bitmap decodificado.
 */
export function installShownBitmap(mediaId: string, info: { readonly width: number; readonly height: number; readonly smooth: boolean }, rgba: RgbaImage): void {
  const item: BitmapItem = {
    kind: 'bitmap',
    id: mediaId,
    name: mediaId,
    width: info.width,
    height: info.height,
    compression: 'lossless',
    ...(info.smooth ? { smoothing: true as const } : {}),
    data: { format: 'lossless', hasAlpha: true, zlib: new Uint8Array(0) },
  };
  decoded.set(item, { canvas: canvasOf(rgba), rgba });
  active.set(mediaId, item);
  notify();
}
