// O vídeo de uma exportação, do lado da janela: decodifica o que o Worker pede, com um decodificador à parte do do palco, e manda cada quadro uma vez.
// Cada entrega é numerada, e o Worker diz no pedido até que número já viu: um quadro repetido no pedido está a caminho (não se decodifica) ou saiu do
// guardado dele (decodifica de novo).

import type { MediaItem } from '../core/document';
import type { ToExportWorker } from '../core/exportJob';
import { deliveryLog, videoItemOf, type VideoWant } from '../core/videoFrames';
import { createVideoDecoder, type VideoDecoderEvents } from './videoDecoder';

export function createExportVideoFeed(
  media: readonly MediaItem[],
  post: (message: ToExportWorker, transfer: Transferable[]) => void,
  failed: VideoDecoderEvents['failed'],
): {
  wanted(wants: readonly VideoWant[], seen: number): void;
  /** Imagens decodificadas até agora (a sonda do e2e). */
  decodes(): number;
  /** Descarta a página; o que ainda chegar é fechado, não enviado. */
  close(): void;
} {
  const log = deliveryLog();
  let decoder: ReturnType<typeof createVideoDecoder> | null = null;
  let decodes = 0;
  let closed = false;
  return {
    wanted(wants, seen) {
      if (closed) return;
      decoder ??= createVideoDecoder({
        deliver: (want, image) => {
          if (closed) return image?.close();
          if (image) decodes++;
          post({ type: 'videoFrame', mediaId: want.mediaId, frame: want.frame, image, n: log.sent(want) }, image ? [image] : []);
        },
        failed,
        have: (want) => log.has(want),
      });
      decoder.want(
        log.open(wants, seen).flatMap((want) => {
          const item = videoItemOf(media, want.mediaId);
          return item ? [{ ...want, stream: item.stream, name: item.name }] : [];
        }),
      );
    },
    decodes: () => decodes,
    close() {
      closed = true;
      decoder?.dispose();
    },
  };
}
