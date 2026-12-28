// O Worker do filtro do deblocking: um bitmap grande passa de 100 ms, fora da thread da interface. A regra é do core.
import { filteredPhotoPixels } from '../core/photoDeblock';
import type { RgbaImage } from '../core/png';

export interface PhotoWorkerRequest {
  readonly id: number;
  readonly source: RgbaImage;
  readonly quality: number;
}
export type PhotoWorkerReply = { readonly id: number; readonly image: RgbaImage } | { readonly id: number; readonly error: string };

const scope = self as unknown as { onmessage: ((e: MessageEvent<PhotoWorkerRequest>) => void) | null; postMessage: (reply: PhotoWorkerReply, transfer?: Transferable[]) => void };

scope.onmessage = (e) => {
  const { id, source, quality } = e.data;
  try {
    const image = filteredPhotoPixels(source, quality);
    scope.postMessage({ id, image }, [image.data.buffer as ArrayBuffer]);
  } catch (error) {
    scope.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
};
