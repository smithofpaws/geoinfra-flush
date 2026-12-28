// O feed e o decodificador de verdade, com a página de mentira e o guardado no papel do Worker: as mensagens vão e voltam com atraso.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { syntheticVideoStream, videoItem } from '../core/embeddedVideoScenario';
import type { ToExportWorker } from '../core/exportJob';
import type { VideoWant } from '../core/videoFrames';
import { createExportVideoFeed } from './exportVideoFeed';
import { installFakeVideoPage, type FakeBitmap } from './videoPageScenario';
import { deliverVideoFrame, holdVideoFrames, installVideoSource, resetVideoStore, setVideoBudget, videoImage } from './videoStore';

const item = videoItem('media-1', 'clip.flv', syntheticVideoStream(4, 4, 130, 2, 12, 520));
const media = [item];
const BYTES = 6 * 6 * 4;
const FRAMES = 120;
const later = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Um filme de `FRAMES` quadros desenhado pelo Worker; `offsets` = o mesmo vídeo em várias instâncias, defasadas. */
async function movie(budget: number, offsets: readonly number[]) {
  const page = installFakeVideoPage(vi.stubGlobal);
  resetVideoStore();
  setVideoBudget(budget);
  let seen = 0;
  const feed = createExportVideoFeed(
    media,
    (message) => {
      const m = message as Extract<ToExportWorker, { type: 'videoFrame' }>;
      void later().then(() => {
        seen = m.n;
        deliverVideoFrame(m, m.image as unknown as ImageBitmap, item.stream);
      });
    },
    () => undefined,
  );
  installVideoSource({
    want: (list) => {
      const wants = list.map(({ mediaId, frame }) => ({ mediaId, frame }));
      const at = seen;
      void later().then(() => feed.wanted(wants, at));
    },
  });
  const wantsOf = (k: number): VideoWant[] => offsets.map((o) => ({ mediaId: 'media-1', frame: k + o }));
  for (let k = 0; k < FRAMES; k++) {
    // Só se adianta o que cabe no teto junto com o quadro.
    const ahead = [1, 2, 3].flatMap((s) => (k + s < FRAMES && (s + 1) * offsets.length * BYTES <= budget ? wantsOf(k + s) : []));
    const release = await holdVideoFrames(wantsOf(k), media, ahead);
    for (const want of wantsOf(k)) {
      const picture = videoImage(media, want)!;
      expect(picture.exact).toBe(true);
      expect((picture.image as unknown as FakeBitmap).frame).toBe(want.frame);
    }
    release();
  }
  const result = { page, decodes: feed.decodes() };
  feed.close();
  return result;
}

describe('o vídeo de uma exportação', () => {
  afterEach(() => vi.unstubAllGlobals());

  const countsOf = (page: ReturnType<typeof installFakeVideoPage>): number[] => {
    const counts = new Map<number, number>();
    for (const d of page.decoded) counts.set(d.frame, (counts.get(d.frame) ?? 0) + 1);
    return [...counts.values()];
  };

  it('um filme de 120 quadros decodifica 120', async () => {
    const { page, decodes } = await movie(BYTES * 1000, [0]);
    expect(decodes).toBe(FRAMES);
    expect(countsOf(page).every((n) => n === 1)).toBe(true);
  });

  it('o mesmo vídeo em duas instâncias em quadros diferentes decodifica cada quadro uma vez', async () => {
    const { page } = await movie(BYTES * 1000, [0, 10]);
    expect(countsOf(page).every((n) => n === 1)).toBe(true);
    expect(page.decoded.length).toBeLessThanOrEqual(130);
  });

  it('com teto pequeno só volta a decodificar o que saiu do guardado', async () => {
    const { page } = await movie(BYTES * 3, [0, 10]);
    // Os quadros da instância de trás já tinham saído quando ela chega neles.
    expect(page.decoded.length).toBeGreaterThan(130);
    // As duas instâncias veem cada uma o seu quadro, mais o bloco de quem começa no meio do vídeo.
    expect(page.decoded.length).toBeLessThanOrEqual(FRAMES * 2 + 16);
  });

  it('depois de fechado, o quadro que chega é fechado e não enviado', async () => {
    const page = installFakeVideoPage(vi.stubGlobal);
    const posted: ToExportWorker[] = [];
    const feed = createExportVideoFeed(media, (m) => void posted.push(m), () => undefined);
    feed.wanted([{ mediaId: 'media-1', frame: 0 }], 0);
    for (let i = 0; i < 100 && !page.decoded.length; i++) await later();
    feed.close();
    await later();
    await later();
    expect(posted).toEqual([]);
  });
});
