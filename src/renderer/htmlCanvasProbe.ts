// Export HTML Canvas: a sonda do roteiro e2e. Só é instalada com `?e2e` na URL (o processo principal carrega a página assim em modo e2e), como as outras sondas. Devolve o quadro do filme do
// documento da frente como o Export Image o pinta (renderExportImage), em qualquer quadro e escala, e com um Button num estado: é o que a ação htmlCanvasCompare compara, pixel a pixel, com o
// quadro que a página (CanvasPlayer.renderFrame) pinta. Não muda o documento.

import type { Doc } from '../core/document';
import { exportFrameOf } from '../core/exportImage';
import { htmlCanvasPlan } from '../core/htmlCanvas/layout';
import { buttonStateElement } from '../core/looping';
import { isTweenFrame } from '../core/shapeTween';
import { movieFrameSource, sceneLengths } from '../core/scenePlay';
import { paintExportFrame } from './framePaint';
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
  };
  return () => {
    delete window.probeHtmlCanvas;
  };
}
