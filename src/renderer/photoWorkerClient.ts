// O lado da janela do Worker do filtro: um só para a sessão, criado no primeiro pedido. Se ele não nasce ou morre, os pedidos pendentes são
// filtrados na própria janela (o bitmap nunca some por isso) e o próximo pedido tenta outro.
import { filteredPhotoPixels } from '../core/photoDeblock';
import type { RgbaImage } from '../core/png';
import type { PhotoFilter } from './bitmapStore';
import type { PhotoWorkerReply, PhotoWorkerRequest } from './photoWorker';

interface Pending {
  readonly source: RgbaImage;
  readonly quality: number;
  readonly resolve: (image: RgbaImage) => void;
  readonly reject: (error: unknown) => void;
}

export function createPhotoFilter(spawn: () => Promise<Worker>, fallback: (source: RgbaImage, quality: number) => RgbaImage = filteredPhotoPixels): PhotoFilter {
  let worker: Promise<Worker> | null = null;
  const pending = new Map<number, Pending>();
  let next = 0;

  const local = (request: Pending): void => {
    try {
      request.resolve(fallback(request.source, request.quality));
    } catch (error) {
      request.reject(error);
    }
  };
  const drop = (dead: Promise<Worker>): void => {
    if (worker !== dead) return;
    worker = null;
    void dead.then((w) => w.terminate(), () => {});
    const waiting = [...pending.values()];
    pending.clear();
    waiting.forEach(local);
  };
  const start = (): Promise<Worker> => {
    const made: Promise<Worker> = spawn().then((w) => {
      w.onmessage = (e: MessageEvent<PhotoWorkerReply>) => {
        const request = pending.get(e.data.id);
        if (!request) return;
        pending.delete(e.data.id);
        if ('image' in e.data) request.resolve(e.data.image);
        else local(request);
      };
      w.onerror = () => drop(made);
      w.onmessageerror = () => drop(made);
      return w;
    });
    return made;
  };

  return (source, quality) =>
    new Promise<RgbaImage>((resolve, reject) => {
      const id = next++;
      pending.set(id, { source, quality, resolve, reject });
      const current = (worker ??= start());
      current.then(
        (w) => {
          // A origem vai copiada, nunca transferida: é o cache de quem pediu.
          if (pending.has(id)) w.postMessage({ id, source, quality } satisfies PhotoWorkerRequest);
        },
        () => drop(current),
      );
    });
}

export const filterPhotoInWorker: PhotoFilter = createPhotoFilter(async () => {
  const { default: PhotoWorker } = await import('./photoWorker.ts?worker&inline');
  return new PhotoWorker();
});
