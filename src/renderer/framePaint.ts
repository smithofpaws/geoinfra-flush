// O pintor único do quadro de exportação. O Export Image (renderExportImage) e a página do Export HTML Canvas pintam por aqui: o fundo, a matriz do plano e as linhas de baixo para
// cima (com o corte das máscaras) pelo drawShown de sempre. O que se pinta é o ExportFrame do core (o Export Image o monta por exportFrameOf, a página pelo player).

import { compose } from '../core/affine';
import type { ExportFrame, ExportPlan } from '../core/exportImage';
import type { SlideExportFrame } from '../core/htmlCanvas/slides';
import { drawShown, withExactText, withScreenSampling, withVideoMedia } from './contentDraw';
import { withHatchLibrary } from './hatchStore';
import { paintLayerStack } from './maskPaint';

/** `frame` no contexto de uma tela plan.width × plan.height: `background` (null = transparente), a matriz do plano, withExactText e paintLayerStack + drawShown(…, plan.pixel, sem contorno). */
export function paintExportFrame(ctx: CanvasRenderingContext2D, frame: ExportFrame, plan: ExportPlan, background: string | null): void {
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, plan.width, plan.height);
  }
  const m = plan.matrix;
  ctx.setTransform(m.a, m.b, m.c, m.d, m.tx, m.ty);
  // Documento de telas: os bitmaps seguem a conta das telas com a cadeia que a fonte traz (vazia na exportação, que também liga a mistura do buffer dos filtros; a da tela atual na captura do palco).
  // A Library da fonte: a hachura de símbolo sai como no palco.
  withVideoMedia(frame.media, () => withHatchLibrary(frame.library, () =>
    withScreenSampling(frame.screens ?? null, () =>
      withExactText(() =>
        paintLayerStack(
          ctx,
          frame.roles,
          (mask) => frame.clips.get(mask) ?? null,
          (target, i) => {
            const shown = frame.layers[i];
            if (shown) drawShown(target, shown, plan.pixel);
          },
        ),
      ),
    ),
  ));
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

/**
 * O slide de uma apresentação: o fundo uma vez e cada tela, de baixo para cima, pelo mesmo paintExportFrame com a translação dela na matriz do plano (e a cadeia de translações dela na
 * amostragem do bitmap), sem fundo próprio. `background` null = transparente.
 */
export function paintSlideFrame(ctx: CanvasRenderingContext2D, frame: SlideExportFrame, plan: ExportPlan, background: string | null): void {
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, plan.width, plan.height);
  }
  for (const screen of frame.screens) paintExportFrame(ctx, screen.frame, { ...plan, matrix: compose(plan.matrix, screen.matrix) }, null);
}
