// Export HTML Canvas: a sonda do roteiro e2e. Só é instalada com `?e2e` na URL (o processo principal carrega a página assim em modo e2e), como as outras sondas. Devolve o quadro do filme do
// documento da frente como o Export Image o pinta (renderExportImage), em qualquer quadro e escala, e com um Button num estado: é o que a ação htmlCanvasCompare compara, pixel a pixel, com o
// quadro que a página (CanvasPlayer.renderFrame) pinta. Numa apresentação, `slide` devolve o slide de uma parada e de um tique como o pintor de exportação o monta (slideExportFrame), o que a
// página (CanvasPlayer.renderSlide) compara pixel a pixel. Não muda o documento.

import type { Doc } from '../core/document';
import { exportFrameOf } from '../core/exportImage';
import { htmlCanvasPlan } from '../core/htmlCanvas/layout';
import { buttonStateElement } from '../core/looping';
import { slideExportFrame, slideShowPlan } from '../core/slideshow';
import { isTweenFrame } from '../core/shapeTween';
import { movieFrameSource, sceneLengths } from '../core/scenePlay';
import { paintExportFrame, paintSlideFrame } from './framePaint';
import { renderExportImage } from './exportImage';
import { context2d, newCanvas } from './canvasFactory';
import { base64Of } from './htmlCanvas/base64Of';

export interface HtmlProbeRequest {
  readonly movieFrame: number;
  readonly scale: number;
  /** O Button [layer][index] do quadro no estado dado (buttonStateElement, o que o Enable Simple Buttons mostra no palco). */
  readonly button?: { readonly layer: number; readonly index: number; readonly state: 'over' | 'down' };
}

declare global {
  interface Window {
    probeHtmlCanvas?: {
      frame(request: HtmlProbeRequest): { width: number; height: number; rgba: string };
      /** Quantos quadros tem o filme do documento da frente (a soma das cenas). */
      total(): number;
      /** Só numa apresentação: o slide da parada (índice nas paradas) e do tique dados, como o pintor de exportação o monta; lança se o documento da frente não é uma apresentação. */
      slide(request: { readonly stop: number; readonly tick: number; readonly scale: number }): { width: number; height: number; rgba: string };
      /** Os nomes das telas que são paradas, na ordem ([] num documento sem apresentação). */
      slides(): { stops: string[] };
    };
  }
}

/** Instala window.probeHtmlCanvas (só com `?e2e`); `doc` dá o documento da frente como o Save o grava. Devolve o que desfaz. */
export function installHtmlCanvasProbe(doc: () => Doc): () => void {
  if (!new URLSearchParams(window.location.search).has('e2e')) return () => undefined;
  window.probeHtmlCanvas = {
    frame({ movieFrame, scale, button }) {
      const d = doc();
      const source = movieFrameSource(d, movieFrame);
      const plan = htmlCanvasPlan({ width: d.width, height: d.height }, scale);
      let image;
      if (!button) image = renderExportImage(source, plan, d.backgroundColor);
      else {
        // O Button no estado: o conteúdo da camada com o elemento trocado pelo que o palco mostra (buttonStateElement), pintado pelo mesmo pintor do Export Image.
        const frame = exportFrameOf(source);
        const shown = frame.layers[button.layer];
        const layers = frame.layers.map((content, i) =>
          i === button.layer && content && !isTweenFrame(content)
            ? { shape: content.shape, elements: content.elements.map((e, k) => (k === button.index ? buttonStateElement(e, button.state, source.library) : e)) }
            : content,
        );
        if (!shown || isTweenFrame(shown)) throw new Error('A linha do Button não tem conteúdo de keyframe neste quadro.');
        const ctx = context2d(newCanvas(plan.width, plan.height), { willReadFrequently: true });
        paintExportFrame(ctx, { ...frame, layers }, plan, d.backgroundColor);
        const data = ctx.getImageData(0, 0, plan.width, plan.height).data;
        image = { width: plan.width, height: plan.height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
      }
      return { width: image.width, height: image.height, rgba: base64Of(image.data) };
    },
    total: () => sceneLengths(doc()).reduce((a, b) => a + b, 0),
    slide({ stop, tick, scale }) {
      const d = doc();
      const plan = slideShowPlan(d);
      if (!plan) throw new Error('O documento da frente não é uma apresentação.');
      const pixels = htmlCanvasPlan({ width: d.width, height: d.height }, scale);
      const ctx = context2d(newCanvas(pixels.width, pixels.height), { willReadFrequently: true });
      paintSlideFrame(ctx, slideExportFrame(d, plan, stop, tick), pixels, d.backgroundColor);
      const data = ctx.getImageData(0, 0, pixels.width, pixels.height).data;
      return { width: pixels.width, height: pixels.height, rgba: base64Of(new Uint8Array(data.buffer, data.byteOffset, data.byteLength)) };
    },
    slides() {
      const d = doc();
      const plan = slideShowPlan(d);
      return { stops: plan ? plan.stops.map((i) => plan.screens[i]!.name) : [] };
    },
  };
  return () => {
    delete window.probeHtmlCanvas;
  };
}
