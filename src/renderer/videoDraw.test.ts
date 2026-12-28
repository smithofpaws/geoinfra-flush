// O vídeo com efeito de cor e como máscara no pintor das exportações, numa tela de mentira: o que foi amostrado, com que transparência e com que corte.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { translation } from '../core/affine';
import { applyColorEffects, colorTransformOf, type ColorEffect } from '../core/colorEffect';
import type { FrameElement } from '../core/document';
import { syntheticVideoStream, videoAt, videoDoc, videoItem } from '../core/embeddedVideoScenario';
import { exportFrameOf, exportPlan, exportSource } from '../core/exportImage';
import { fakeCanvases, stubDrawingGlobals } from './fakeCanvasScenario';
import { drawElements, withVideoMedia } from './contentDraw';
import { paintExportFrame } from './framePaint';
import { deliverVideoFrame, resetVideoStore } from './videoStore';

vi.mock('./canvasFactory', async () => (await import('./fakeCanvasScenario')).factory);

const item = videoItem('media-1', 'a.flv', syntheticVideoStream(4, 4, 3, 2, 12, 12));
const element = videoAt(item, translation(10, 5)) as FrameElement & { video: object };
const effect = (e: ColorEffect) => applyColorEffects([{ ...element, video: { ...element.video, recolor: undefined } } as never], colorTransformOf(e));

describe('o vídeo no pintor das exportações', () => {
  beforeAll(() => stubDrawingGlobals(vi.stubGlobal));
  afterAll(() => void vi.unstubAllGlobals());
  beforeEach(() => {
    resetVideoStore();
    fakeCanvases.reset();
  });

  const picture = () => {
    const bitmap = fakeCanvases.bitmap('quadro', 6, 6);
    deliverVideoFrame({ mediaId: item.id, frame: 0 }, bitmap as never, item.stream);
    return bitmap;
  };
  const draw = (elements: Parameters<typeof drawElements>[1]) => {
    const screen = fakeCanvases.screen(100, 100);
    withVideoMedia([item], () => drawElements(screen.ctx, elements, 1));
    return screen.painted;
  };

  it('Tint muda os pixels do quadro do vídeo e Alpha só a transparência do desenho', () => {
    const original = picture();
    const tinted = draw(effect({ style: 'tint', color: '#ff0000', percent: 100 }) as never);
    expect(tinted).toHaveLength(1);
    expect(tinted[0]!.image).not.toBe(original);
    expect(tinted[0]!.image.pixels!.slice(0, 3)).toEqual([255, 0, 0]);
    expect(tinted[0]!.alpha).toBe(1);
    const faded = draw(effect({ style: 'alpha', alpha: 40 }) as never);
    expect(faded[0]!.image).toBe(original);
    expect(faded[0]!.alpha).toBeCloseTo(0.4, 2);
  });

  it('a mascarada por um vídeo é cortada pelo retângulo dele na exportação', () => {
    picture();
    const base = videoDoc([item]);
    const layer = base.timelines[0]!.layers[0]!;
    const layerOf = (patch: object, elements: FrameElement[]) => ({ ...layer, ...patch, keyframes: [{ ...layer.keyframes[0]!, elements }] });
    const doc = { ...base, timelines: [{ ...base.timelines[0]!, layers: [layerOf({ id: 'M', layerType: 'mask', locked: true }, [element]), layerOf({ id: 'A', layerType: 'masked', parentId: 'M', locked: true }, [element])] }] };
    const source = exportSource(doc, null, 0);
    const screen = fakeCanvases.screen(100, 100);
    paintExportFrame(screen.ctx, exportFrameOf(source), exportPlan(source, 'full', 72), null);
    // A silhueta é o retângulo do vídeo levado pela matriz, e é ela que corta a camada antes de compor.
    expect(fakeCanvases.paths).toContainEqual([[10, 5], [14, 5], [14, 9], [10, 9]]);
    expect(fakeCanvases.composites).toContain('destination-in');
  });
});
