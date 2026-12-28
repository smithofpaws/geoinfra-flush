// Export Image no renderer: desenha o plano numa tela à parte, sem seleção, destaque, onion nem esmaecido, e devolve os bytes do arquivo.
// A regra (o que sai, o tamanho, as tabelas, os codificadores) é do core; aqui só se desenha com o drawShown de sempre e se comprime com o CompressionStream.

import { exportFrameOf, type ExportPlan, type ExportRequest, type ExportSource } from '../core/exportImage';
import { exportImageFile } from '../core/exportImageFile';
import type { HatchConversionReport } from '../core/hatchConvert';
import { assemblePng, pngParts, type RgbaImage } from '../core/png';
import type { FontEnvironment } from '../core/text/fonts';
import { fontEnvironment } from './fontCache';
import { paintExportFrame, paintSlideFrame } from './framePaint';
import type { SlideExportFrame } from '../core/htmlCanvas/slides';
import type { Doc } from '../core/document';
import { movieFrameSource } from '../core/scenePlay';
import { slideFrameOf } from '../core/slideshow';
import { slideMovieFrame, slideMovieKey, type SlideMovie } from '../core/slideMovie';
import { context2d, newCanvas } from './canvasFactory';
import { movieVideoWants, sourceVideoWants } from '../core/exportJob';
import { documentHasVideo } from '../core/embeddedVideo';
import { exportFrameVideoWants, VIDEO_AHEAD } from '../core/videoFrames';
import { holdVideoFrames, videoBudget, withVideoFrames } from './videoStore';
import { deflateZlib } from './deflate';

export type { ExportRequest };

/** O desenho de `source` com os quadros de vídeo dele seguros (sem vídeo, só o desenho). */
export async function withSourceVideo<T>(source: ExportSource, draw: () => T | Promise<T>): Promise<T> {
  const media = source.media ?? source.slide?.[0]?.source.media;
  return media ? withVideoFrames(sourceVideoWants(source), media, draw) : draw();
}

/** O quadro de `source` numa tela plan.width × plan.height: o ExportFrame do core (exportFrameOf) pintado por paintExportFrame (fundo, matriz do plano, máscaras e drawShown sem contorno), ou as telas do slide pelo pintor da página; null no fundo = transparente. */
export function renderExportImage(source: ExportSource, plan: ExportPlan, background: string | null): RgbaImage {
  if (source.slide) return renderSlideImage(slideFrameOf(source.slide), plan, background);
  const ctx = context2d(newCanvas(plan.width, plan.height), { willReadFrequently: true });
  paintExportFrame(ctx, exportFrameOf(source), plan, background);
  const data = ctx.getImageData(0, 0, plan.width, plan.height).data;
  return { width: plan.width, height: plan.height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
}

/**
 * Os bytes do arquivo: a regra é do core (exportImageFile: PNG, JPEG sobre o fundo do documento, SVG em UTF-8, DXF em CP-1252); aqui o desenho é o da janela e o gate, sempre 'go'.
 * O Worker de exportação roda o mesmo exportImageFile com o gate da janela de progresso; este é o caminho da janela (a sonda do e2e com o Worker desligado).
 */
export async function exportBytes(source: ExportSource, request: ExportRequest, fonts: FontEnvironment = fontEnvironment(), onHatch?: (report: HatchConversionReport) => void): Promise<Uint8Array> {
  const bytes = await withSourceVideo(source, () =>
    exportImageFile(source, request, { render: (plan, background) => renderExportImage(source, plan, background), deflate: deflateZlib, fonts, gate: () => 'go', progress: () => undefined, ...(onHatch ? { onHatch } : {}) }),
  );
  return bytes!;
}

/** O PNG de 24 bit de um plano já pronto (a captura do MCP): o mesmo desenho e o mesmo caminho do exportBytes, com o tamanho do plano. */
export async function exportPngOfPlan(source: ExportSource, plan: ExportPlan): Promise<Uint8Array> {
  return pngOfImage(await withSourceVideo(source, () => renderExportImage(source, plan, source.background)));
}

async function pngOfImage(image: RgbaImage): Promise<Uint8Array> {
  const { header, scanlines } = pngParts(image, { colors: 'bit24', filter: 'none', interlaced: false });
  return assemblePng(header, await deflateZlib(scanlines));
}

/** O slide de uma apresentação numa tela plan.width × plan.height, pelo mesmo pintor da página; null no fundo = transparente. */
export function renderSlideImage(slide: SlideExportFrame, plan: ExportPlan, background: string | null): RgbaImage {
  const ctx = context2d(newCanvas(plan.width, plan.height), { willReadFrequently: true });
  paintSlideFrame(ctx, slide, plan, background);
  const data = ctx.getImageData(0, 0, plan.width, plan.height).data;
  return { width: plan.width, height: plan.height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
}

/** O PNG de um slide de apresentação (a captura do MCP com `slide`): o mesmo pintor da página, no tamanho do plano. */
export async function exportPngOfSlide(slide: SlideExportFrame, plan: ExportPlan, background: string): Promise<Uint8Array> {
  // Um pedido só com os vídeos de todas as telas: o quadro de uma não tira o da outra.
  const media = slide.screens.find((screen) => screen.frame.media)?.frame.media;
  const draw = () => renderSlideImage(slide, plan, background);
  const wants = media ? slide.screens.flatMap((screen) => exportFrameVideoWants(screen.frame, media)) : [];
  return pngOfImage(media ? await withVideoFrames(wants, media, draw) : draw());
}

/**
 * O desenho do quadro k (a partir de 0) do filme de uma exportação. Numa apresentação (`slides`), um quadro igual ao anterior devolve a mesma RgbaImage, que é só de leitura: um
 * slide parado é desenhado uma vez.
 */
export function movieFrameRenderer(doc: Doc, slides: SlideMovie | null, plan: ExportPlan, background: string | null): (frame: number) => RgbaImage {
  if (!slides) return (k) => renderExportImage(movieFrameSource(doc, k), plan, background);
  let last: { readonly key: string; readonly image: RgbaImage } | null = null;
  return (k) => {
    const key = slideMovieKey(doc, slides, k);
    if (last?.key !== key) last = { key, image: renderSlideImage(slideMovieFrame(doc, slides, k), plan, background) };
    return last.image;
  };
}

/** Os quadros de um filme de exportação: `prepare(k)` espera e segura os vídeos do quadro k, `render(k)` desenha e solta. */
export interface MovieFrames {
  /** Ausente sem vídeo no documento (a ordem das chamadas é a de sempre). */
  readonly prepare?: (frame: number) => Promise<void>;
  readonly render: (frame: number) => RgbaImage;
  /** Solta o que um filme parado entre o prepare e o desenho deixou seguro. */
  close(): void;
}

export function movieFrames(doc: Doc, slides: SlideMovie | null, plan: ExportPlan, frameCount: number): MovieFrames {
  const draw = movieFrameRenderer(doc, slides, plan, doc.backgroundColor);
  if (!documentHasVideo(doc)) return { render: draw, close: () => undefined };
  let held: (() => void) | null = null;
  let closed = false;
  const release = (): void => {
    held?.();
    held = null;
  };
  return {
    async prepare(frame) {
      // Um quadro repetido do slide não desenha: o anterior é solto aqui.
      release();
      const { wants, now } = movieVideoWants(doc, slides, frame, frameCount, VIDEO_AHEAD.export, videoBudget());
      held = await holdVideoFrames(wants.slice(0, now), doc.media!, wants.slice(now));
      if (closed) release();
    },
    render(frame) {
      try {
        return draw(frame);
      } finally {
        release();
      }
    },
    close() {
      closed = true;
      release();
    },
  };
}
