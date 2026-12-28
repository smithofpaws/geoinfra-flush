import { afterEach, describe, expect, it, vi } from 'vitest';
import { syntheticVideoStream } from '../core/embeddedVideoScenario';
import { createVideoDecoder } from './videoDecoder';
import { installFakeVideoPage, type FakeBitmap } from './videoPageScenario';
import type { VideoRequest } from './videoStore';

const a = syntheticVideoStream(4, 4, 10, 2, 12, 40);
const b = syntheticVideoStream(4, 4, 10, 2, 12, 40);
const request = (stream: Uint8Array, frame: number): VideoRequest => ({ mediaId: 'media-1', frame, stream, name: 'clip.flv' });

function start(have?: (want: VideoRequest) => boolean) {
  const page = installFakeVideoPage(vi.stubGlobal);
  const got: { stream: Uint8Array; frame: number; image: FakeBitmap | null }[] = [];
  const failures: number[] = [];
  const decoder = createVideoDecoder({
    deliver: (want, image) => void got.push({ stream: want.stream, frame: want.frame, image: image as unknown as FakeBitmap | null }),
    failed: (_name, frame) => void failures.push(frame),
    ...(have ? { have } : {}),
  });
  return { page, got, failures, decoder };
}

describe('o hospedeiro do decodificador de vídeo', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('dois vídeos de mesmo id usam players diferentes e cada entrega traz a stream certa', async () => {
    vi.useFakeTimers();
    const { page, got, decoder } = start();
    decoder.want([request(a, 0), request(b, 0)]);
    await vi.advanceTimersByTimeAsync(100);
    expect(new Set(page.decoded.map((d) => d.player)).size).toBe(2);
    expect(got.map((g) => [g.stream, g.image!.stream])).toEqual([[a, a], [b, b]]);
  });

  it('a página que não responde é trocada, o quadro sai na segunda tentativa e o já entregue não volta', async () => {
    vi.useFakeTimers();
    const given = new Set<number>();
    const { page, got, decoder } = start((want) => given.has(want.frame));
    decoder.want([request(a, 0)]);
    await vi.advanceTimersByTimeAsync(100);
    given.add(0);
    let swallowed = false;
    page.silent((r) => r.frame === 1 && !swallowed && (swallowed = true));
    decoder.want([request(a, 0), request(a, 1)]);
    await vi.advanceTimersByTimeAsync(60000);
    expect(page.pages()).toBe(2);
    expect(got.map((g) => [g.frame, g.image !== null])).toEqual([[0, true], [1, true]]);
  });

  it('um envio que lança falha o quadro e a fila anda', async () => {
    vi.useFakeTimers();
    const { page, got, failures, decoder } = start();
    page.throws((r) => r.stream === a);
    decoder.want([request(a, 0), request(b, 1)]);
    await vi.advanceTimersByTimeAsync(60000);
    expect(failures).toEqual([0]);
    expect(got.filter((g) => g.stream === a)).toEqual([{ stream: a, frame: 0, image: null }]);
    expect(got.filter((g) => g.stream === b && g.image).map((g) => g.frame)).toContain(1);
  });
});
