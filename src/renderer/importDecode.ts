// A decodificação do Import pelo Chromium: imagens (PNG, JPEG, GIF, BMP) em RGBA sem pré-multiplicar, o zlib do bitmap sem perda e o PCM de um MP3
// (só para a onda do preview). Nenhuma regra mora aqui (o que vira item, a compressão, o lugar): está em core/importMedia.ts. Todas lançam em falha e
// quem chama a vira o aviso de erro desconhecido do original.
import type { Doc } from '../core/document';
import type { ImageFormat } from '../core/importMedia';
import { mp3Info, withMp3Samples } from '../core/soundImport';
import { decodePng, pngImageData, type RgbaImage } from '../core/png';

const MIME: Readonly<Record<ImageFormat, string>> = { png: 'image/png', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp' };

/** O pedaço de WebCodecs que o Import usa (o TypeScript do projeto não traz os tipos). */
interface DecodedFrame {
  readonly codedWidth: number;
  readonly codedHeight: number;
  allocationSize(options: { format: 'RGBA' }): number;
  copyTo(destination: Uint8Array, options: { format: 'RGBA' }): Promise<unknown>;
  close(): void;
}
interface ImageDecoderLike {
  readonly tracks: { readonly ready: Promise<unknown>; readonly selectedTrack: { readonly frameCount: number } | null };
  decode(options: { frameIndex: number }): Promise<{ readonly image: DecodedFrame }>;
  close(): void;
}
type ImageDecoderConstructor = (new (init: { data: Uint8Array; type: string; premultiplyAlpha: 'none'; colorSpaceConversion: 'none' }) => ImageDecoderLike) & {
  isTypeSupported?(type: string): Promise<boolean>;
};

/** O ImageDecoder do Chromium: um quadro por RGBA, já compostos no GIF animado. */
async function viaImageDecoder(Decoder: ImageDecoderConstructor, bytes: Uint8Array, format: ImageFormat, allFrames: boolean): Promise<RgbaImage[]> {
  const decoder = new Decoder({ data: bytes, type: MIME[format], premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  try {
    await decoder.tracks.ready;
    const count = allFrames ? (decoder.tracks.selectedTrack?.frameCount ?? 1) : 1;
    const out: RgbaImage[] = [];
    for (let i = 0; i < count; i++) {
      const { image } = await decoder.decode({ frameIndex: i });
      const data = new Uint8Array(image.allocationSize({ format: 'RGBA' }));
      await image.copyTo(data, { format: 'RGBA' });
      out.push({ width: image.codedWidth, height: image.codedHeight, data });
      image.close();
    }
    return out;
  } finally {
    decoder.close();
  }
}

/** O PNG lido pelo core (decodePng) com o zlib descomprimido pelo DecompressionStream: não passa pelas telas do Chromium, então não tem o limite de lado delas. */
async function viaCorePng(bytes: Uint8Array): Promise<RgbaImage[]> {
  const stream = new Blob([pngImageData(bytes) as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));
  const raw = new Uint8Array(await new Response(stream).arrayBuffer());
  return [decodePng(bytes, () => raw)];
}

/** O primeiro quadro pelo createImageBitmap. */
async function viaBitmap(bytes: Uint8Array, format: ImageFormat): Promise<RgbaImage[]> {
  const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: MIME[format] }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0);
  const px = ctx.getImageData(0, 0, canvas.width, canvas.height);
  bitmap.close();
  return [{ width: canvas.width, height: canvas.height, data: new Uint8Array(px.data.buffer) }];
}

/**
 * Um quadro por RGBA. O ImageDecoder é o primeiro; se o Chromium não o tem para o tipo (BMP) ou o recusa (o PNG de 40000×4, que o original
 * aceita: "Failed to decode frame"), o PNG de 8 bits vai pelo decodificador do core e o resto pelo createImageBitmap (primeiro quadro).
 */
export async function decodeImage(bytes: Uint8Array, format: ImageFormat, allFrames: boolean): Promise<RgbaImage[]> {
  const Decoder = (globalThis as unknown as { ImageDecoder?: ImageDecoderConstructor }).ImageDecoder;
  try {
    if (Decoder && (!Decoder.isTypeSupported || (await Decoder.isTypeSupported(MIME[format])))) return await viaImageDecoder(Decoder, bytes, format, allFrames);
  } catch {
    // cai para os caminhos abaixo
  }
  if (format === 'png') {
    try {
      return await viaCorePng(bytes);
    } catch {
      // PNG fora dos formatos do core (16 bits, por exemplo): o createImageBitmap
    }
  }
  return viaBitmap(bytes, format);
}

/** zlib (o formato do bitmap sem perda) pelo CompressionStream('deflate') do Chromium, como o PNG do Export Image. */
export async function deflate(raw: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([raw as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** O PCM do MP3, um Float32Array por canal, na taxa do arquivo (OfflineAudioContext). */
export async function decodeMp3(bytes: Uint8Array, rateHz: number, channels: number, sampleCount: number): Promise<Float32Array[]> {
  const context = new OfflineAudioContext(channels, Math.max(1, sampleCount), rateHz);
  const buffer = await context.decodeAudioData(bytes.slice().buffer);
  return Array.from({ length: buffer.numberOfChannels }, (_, c) => new Float32Array(buffer.getChannelData(c)));
}

/**
 * Os sons MP3 de um documento aberto do .fla (que traz só o MP3 e a prévia) com o PCM decodificado pelo Chromium, como o Import os deixa. O que não decodifica
 * fica com o PCM provisório da prévia.
 */
export async function withDecodedMp3(doc: Doc): Promise<Doc> {
  const pcm = new Map<string, Float32Array[]>();
  for (const item of doc.media ?? []) {
    if (item.kind !== 'sound' || !item.mp3) continue;
    const info = mp3Info(item.mp3);
    if (!info) continue;
    try {
      pcm.set(item.id, await decodeMp3(item.mp3, info.rateHz, info.channels, info.sampleCount));
    } catch {
      // Sem decodificador (ou arquivo que o Chromium não abre): o PCM da prévia fica.
    }
  }
  return pcm.size === 0 ? doc : withMp3Samples(doc, (item) => pcm.get(item.id) ?? null);
}
