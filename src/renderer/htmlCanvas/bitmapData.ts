// Export HTML Canvas: os bytes de um bitmap como a página os recebe. O JPEG que o palco mostra como está guardado (um Photo importado sem compressão própria) vai como está; o resto vai como
// PNG de 32 bit dos pixels que o palco mostra (bitmapShownPixels: o Photo comprimido do original e o Lossless, exatos). Roda na janela e no Worker (só usa o deflate e o estado dos bitmaps).

import type { BitmapItem } from '../../core/document';
import { assemblePng, pngParts } from '../../core/png';
import { bitmapShownPixels } from '../bitmapStore';
import { deflateZlib } from '../deflate';

export async function htmlBitmapData(item: BitmapItem): Promise<{ readonly mime: 'image/png' | 'image/jpeg'; readonly bytes: Uint8Array }> {
  // bitmapLook: sem perda ou JPEG sem qualidade própria = o palco mostra o que está guardado.
  const showsStored = item.compression === 'lossless' || item.quality === undefined;
  if (item.data.format === 'jpeg' && showsStored) return { mime: 'image/jpeg', bytes: item.data.bytes };
  const pixels = bitmapShownPixels(item);
  if (!pixels) throw new Error(`O bitmap "${item.name}" não tem pixels prontos.`);
  const { header, scanlines } = pngParts(pixels, { colors: 'bit24alpha', filter: 'none', interlaced: false });
  return { mime: 'image/png', bytes: assemblePng(header, await deflateZlib(scanlines)) };
}
