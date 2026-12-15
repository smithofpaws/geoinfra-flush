// O pintor único do quadro de exportação. O Export Image (renderExportImage) e a página do Export HTML Canvas pintam por aqui: o fundo, a matriz do plano e as linhas de baixo para
// cima (com o corte das máscaras) pelo drawShown de sempre. O que se pinta é o ExportFrame do core (o Export Image o monta por exportFrameOf, a página pelo player).

import type { ExportFrame, ExportPlan } from '../core/exportImage';
import { drawShown, withExactText, withScreenSampling } from './contentDraw';
import { paintLayerStack } from './maskPaint';

/** `frame` no contexto de uma tela plan.width × plan.height: `background` (null = transparente), a matriz do plano, withExactText e paintLayerStack + drawShown(…, plan.pixel, sem contorno). */
export function paintExportFrame(ctx: CanvasRenderingContext2D, frame: ExportFrame, plan: ExportPlan, background: string | null): void {
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, plan.width, plan.height);
  }
  const m = plan.matrix;
  ctx.setTransform(m.a, m.b, m.c, m.d, m.tx, m.ty);
  // Documento de telas: os bitmaps seguem a conta das telas com a cadeia que a fonte traz (vazia na exportação, a da tela atual na captura do palco).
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
  );
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}
