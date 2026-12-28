// O desenho das exportações com mais vídeo à vista do que o teto do guardado: cada imagem sai com todos os quadros certos e o teto volta depois.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { syntheticVideoStream, videoAt, videoDoc, videoItem } from '../core/embeddedVideoScenario';
import { exportPlan, exportSource } from '../core/exportImage';
import { screensDocument } from '../core/screensScenario';
import { slideExportFrame, slideShowPlan } from '../core/slideshow';
import { exportPngOfPlan, exportPngOfSlide, movieFrames, renderExportImage, withSourceVideo } from './exportImage';
import { fakeCanvases, stubDrawingGlobals } from './fakeCanvasScenario';
import { deliverVideoFrame, installVideoSource, resetVideoStore, setVideoBudget, videoBytes, type VideoRequest } from './videoStore';

vi.mock('./canvasFactory', async () => (await import('./fakeCanvasScenario')).factory);

const BYTES = 6 * 6 * 4;
const videos = ['a', 'b', 'c', 'd', 'e'].map((n) => videoItem(n, `${n}.flv`, syntheticVideoStream(4, 4, 3, 2, 12, 12)));
const elements = videos.map((v) => videoAt(v));
const film = () => {
  const d = videoDoc(videos, elements);
  const t = d.timelines[0]!;
  return { ...d, timelines: [{ ...t, layers: t.layers.map((l, i) => (i === 0 ? { ...l, keyframes: [{ ...l.keyframes[0]!, duration: 3 }] } : l)) }] };
};
const asked: VideoRequest[][] = [];
/** Entrega um quadro por vez, com atraso; o quadro diz de que vídeo é. */
function source() {
  let queue: VideoRequest[] = [];
  let running = false;
  const pump = async () => {
    if (running) return;
    running = true;
    while (queue.length) {
      const r = queue.shift()!;
      await new Promise((resolve) => setTimeout(resolve, 0));
      deliverVideoFrame(r, fakeCanvases.bitmap(`${r.mediaId}${r.frame}`, 6, 6) as never, r.stream);
    }
    running = false;
  };
  installVideoSource({
    want: (list) => {
      asked.push([...list]);
      queue = [...list];
      void pump();
    },
  });
}
const tagsOf = (data: Uint8Array): string => new TextDecoder().decode(data.subarray(0, data.indexOf(0)));
const tagsAt = (k: number): string => videos.map((v) => `${v.id}${k}`).join(' ');

describe('a exportação com mais vídeo que o teto', () => {
  beforeAll(() => stubDrawingGlobals(vi.stubGlobal));
  afterAll(() => void vi.unstubAllGlobals());
  beforeEach(() => {
    resetVideoStore();
    setVideoBudget(BYTES * 3);
    asked.length = 0;
    fakeCanvases.reset();
    source();
  });

  it('a imagem e cada quadro do filme saem com os cinco vídeos certos com teto para três, e entre um quadro e outro o guardado cabe no teto', async () => {
    const doc = film();
    const still = exportSource(doc, null, 1);
    const plan = exportPlan(still, 'full', 72);
    expect(tagsOf((await withSourceVideo(still, () => renderExportImage(still, plan, null))).data)).toBe(tagsAt(1));
    await exportPngOfPlan(still, plan);
    expect(videoBytes()).toBeLessThanOrEqual(BYTES * 3);
    const frames = movieFrames(doc, null, plan, 3);
    for (let k = 0; k < 3; k++) {
      await frames.prepare!(k);
      expect(tagsOf(frames.render(k).data)).toBe(tagsAt(k));
      expect(videoBytes()).toBeLessThanOrEqual(BYTES * 3);
    }
    frames.close();
  });

  it('fechar o filme entre o pedido e o desenho solta os quadros', async () => {
    const doc = film();
    const frames = movieFrames(doc, null, exportPlan(exportSource(doc, null, 0), 'full', 72), 3);
    await frames.prepare!(0);
    expect(videoBytes()).toBe(BYTES * 5);
    frames.close();
    expect(videoBytes()).toBeLessThanOrEqual(BYTES * 3);
    const waiting = movieFrames(doc, null, exportPlan(exportSource(doc, null, 0), 'full', 72), 3);
    const prepared = waiting.prepare!(2);
    waiting.close();
    await prepared;
    expect(videoBytes()).toBeLessThanOrEqual(BYTES * 3);
  });

  it('o slide pede de uma vez os vídeos de todas as telas', async () => {
    const base = screensDocument(2);
    const t = base.timelines[0]!;
    const layers = t.layers.map((l) => ({ ...l, keyframes: [{ ...l.keyframes[0]!, elements }] }));
    const doc = { ...base, media: videos, timelines: [{ ...t, layers }] };
    const slide = slideExportFrame(doc, slideShowPlan(doc)!, 0, 0);
    await exportPngOfSlide(slide, exportPlan(exportSource(doc, null, 0), 'full', 72), doc.backgroundColor);
    expect(slide.screens.length).toBeGreaterThan(1);
    expect(asked[0]).toHaveLength(5);
    expect(videoBytes()).toBeLessThanOrEqual(BYTES * 3);
  });
});
