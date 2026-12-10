import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GroupElement } from '../core/document';
import type { RasterPlan } from '../core/filterRaster';
import { drawRasterElement } from './filterPaint';

// A tela de rascunho que guarda o raster de uma instância com filtro herda o willReadFrequently do destino (a tela da exportação é frequente, a do
// palco não), senão a composição fica na GPU na janela e na CPU no Worker e a borda suavizada sai diferente. Sem DOM: telas e contexto são falsos.
vi.mock('./drawShape', () => ({ drawElements: () => {}, drawShape: () => {}, drawTextAlpha: () => {} }));
vi.mock('../core/group', async (original) => ({
  ...(await original<typeof import('../core/group')>()),
  groupBounds: () => ({ minX: 0, minY: 0, maxX: 10, maxY: 10 }),
  placedElement: (e: unknown) => e,
  strokePad: () => 0,
}));

interface FakeCanvas {
  width: number;
  height: number;
  /** As opções de cada getContext('2d', …) que a tela recebeu, na ordem. */
  asked: unknown[];
  getContext: (kind: string, settings?: unknown) => unknown;
}

const NORMAL: RasterPlan = { filters: [], blend: 'normal' };
const element = (): GroupElement => ({ shape: { edges: [] }, elements: [] }) as unknown as GroupElement;

/** O destino do drawImage: `frequent` é o willReadFrequently da tela dele; `drawn` guarda as telas que ele recebeu. */
function destination(frequent: boolean) {
  const drawn: FakeCanvas[] = [];
  const ctx = {
    canvas: { width: 64, height: 64 },
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    getContextAttributes: () => ({ willReadFrequently: frequent }),
    save: () => {},
    restore: () => {},
    setTransform: () => {},
    drawImage: (canvas: FakeCanvas) => drawn.push(canvas),
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, drawn };
}

function stubDom(): FakeCanvas[] {
  const made: FakeCanvas[] = [];
  vi.stubGlobal('document', {
    createElement: () => {
      const canvas: FakeCanvas = {
        width: 300,
        height: 150,
        asked: [],
        getContext: (_kind, settings) => {
          canvas.asked.push(settings);
          return {
            setTransform: () => {},
            getImageData: (_x: number, _y: number, w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
            putImageData: () => {},
          };
        },
      };
      made.push(canvas);
      return canvas;
    },
  });
  vi.stubGlobal('ImageData', class { constructor(public data: Uint8ClampedArray, public width: number, public height: number) {} });
  return made;
}

describe('a tela de rascunho do raster herda o willReadFrequently do destino', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('na exportação (destino frequente) a tela que recebe o putImageData é pedida com willReadFrequently', () => {
    stubDom();
    const { ctx, drawn } = destination(true);
    drawRasterElement(ctx, element(), NORMAL, 1, false);
    expect(drawn).toHaveLength(1);
    expect(drawn[0]!.asked).toEqual([{ willReadFrequently: true }]);
  });

  it('no palco (destino sem opções) a tela de rascunho segue sem willReadFrequently', () => {
    stubDom();
    const { ctx, drawn } = destination(false);
    drawRasterElement(ctx, element(), NORMAL, 1, false);
    expect(drawn).toHaveLength(1);
    expect(drawn[0]!.asked).toEqual([undefined]);
  });

  it('o mesmo elemento na mesma transformação não divide a tela entre o palco e a exportação: cada valor tem a sua', () => {
    stubDom();
    const el = element();
    const stage = destination(false);
    const exported = destination(true);
    drawRasterElement(stage.ctx, el, NORMAL, 1, false);
    drawRasterElement(exported.ctx, el, NORMAL, 1, false);
    expect(exported.drawn[0]).not.toBe(stage.drawn[0]);
    expect(exported.drawn[0]!.asked).toEqual([{ willReadFrequently: true }]);
    expect(stage.drawn[0]!.asked).toEqual([undefined]);
  });

  it('com o mesmo valor e a mesma transformação a tela vem do cache (nada é redesenhado)', () => {
    const made = stubDom();
    const el = element();
    const first = destination(true);
    drawRasterElement(first.ctx, el, NORMAL, 1, false);
    const count = made.length;
    const second = destination(true);
    drawRasterElement(second.ctx, el, NORMAL, 1, false);
    expect(made).toHaveLength(count);
    expect(second.drawn[0]).toBe(first.drawn[0]);
  });
});
