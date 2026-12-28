// O pedido do filtro vai ao Worker; a janela só filtra quando ele falha.
import { describe, expect, it, vi } from 'vitest';
import type { RgbaImage } from '../core/png';
import type { PhotoWorkerReply, PhotoWorkerRequest } from './photoWorker';
import { createPhotoFilter } from './photoWorkerClient';

const image = (v: number): RgbaImage => ({ width: 1, height: 1, data: Uint8Array.from([v, v, v, 255]) });

class FakeWorker {
  readonly posted: PhotoWorkerRequest[] = [];
  onmessage: ((e: { data: PhotoWorkerReply }) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessageerror: (() => void) | null = null;
  terminated = false;
  postMessage(request: PhotoWorkerRequest): void {
    this.posted.push(request);
  }
  terminate(): void {
    this.terminated = true;
  }
  answer(at: number, v: number): void {
    this.onmessage!({ data: { id: this.posted[at]!.id, image: image(v) } });
  }
}

const tick = (): Promise<void> => new Promise((done) => setTimeout(done, 0));
function setup() {
  const workers: FakeWorker[] = [];
  const fallback = vi.fn((): RgbaImage => image(99));
  const filter = createPhotoFilter(async () => {
    const w = new FakeWorker();
    workers.push(w);
    return w as unknown as Worker;
  }, fallback);
  return { workers, fallback, filter };
}

describe('o Worker do filtro', () => {
  it('o pedido vai ao Worker e a janela não filtra', async () => {
    const { workers, fallback, filter } = setup();
    const source = image(7);
    const result = filter(source, 30);
    await tick();
    expect(workers[0]!.posted).toEqual([{ id: 0, source, quality: 30 }]);
    workers[0]!.answer(0, 1);
    expect(await result).toEqual(image(1));
    expect(fallback).not.toHaveBeenCalled();
  });

  it('um Worker para vários pedidos, cada resposta no seu', async () => {
    const { workers, filter } = setup();
    const a = filter(image(1), 10);
    const b = filter(image(2), 20);
    await tick();
    expect(workers).toHaveLength(1);
    workers[0]!.answer(1, 22);
    workers[0]!.answer(0, 11);
    expect([await a, await b]).toEqual([image(11), image(22)]);
  });

  it('Worker que falha: o filtro roda na janela e o próximo pedido cria outro', async () => {
    const { workers, fallback, filter } = setup();
    const a = filter(image(1), 10);
    await tick();
    workers[0]!.onerror!();
    expect(await a).toEqual(image(99));
    expect(fallback).toHaveBeenCalledTimes(1);
    await tick();
    expect(workers[0]!.terminated).toBe(true);
    const b = filter(image(2), 20);
    await tick();
    expect(workers).toHaveLength(2);
    workers[1]!.answer(0, 5);
    expect(await b).toEqual(image(5));
  });

  it('Worker que não nasce: o pedido é filtrado na janela', async () => {
    const fallback = vi.fn((): RgbaImage => image(99));
    const filter = createPhotoFilter(() => Promise.reject(new Error('sem Worker')), fallback);
    expect(await filter(image(1), 10)).toEqual(image(99));
    expect(await filter(image(1), 10)).toEqual(image(99));
  });
});
