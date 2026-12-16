// O arquivo do Export Image (PNG, JPEG, SVG e DXF) em passos, para o Worker de exportação conduzir com a janela de progresso e o Cancel. A regra (qual codificador,
// qual fundo) é a do exportBytes de antes; o desenho (que precisa de tela) e o deflate entram por parâmetro. Fica num módulo próprio porque svgExport.ts já importa exportImage.ts.
// Puro: nada daqui muda o documento nem o Desfazer.

import { exportDxf } from './dxf/dxfExport';
import { exportPlan, type ExportPlan, type ExportRequest, type ExportSource } from './exportImage';
import { convertHatchSource, isEmptyHatchReport, type HatchConversionReport } from './hatchConvert';
import { encodeJpeg } from './jpeg';
import { assemblePng, pngParts, type RgbaImage } from './png';
import { exportSvg } from './svgExport';
import type { FontEnvironment } from './text/fonts';

/** O título da janela de progresso do Export Image, o mesmo no PNG, no JPEG, no SVG e no DXF. */
export const IMAGE_PROGRESS_TITLE = 'Exporting';

/** PNG 3 (desenhar, filtrar, comprimir), JPEG 2 (desenhar, codificar), SVG e DXF 1 (montar). */
export function imageStepsTotal(request: ExportRequest): number {
  return request.format === 'png' ? 3 : request.format === 'jpeg' ? 2 : 1;
}

export interface ImageExportDeps {
  /** O quadro de `source` no plano, sobre `background` (null = transparente): renderExportImage(source, plan, background). */
  render(plan: ExportPlan, background: string | null): RgbaImage;
  deflate(raw: Uint8Array): Promise<Uint8Array>;
  /** As fontes do SVG e do DXF (o ambiente do documento). */
  readonly fonts: FontEnvironment;
  /** Antes de cada passo: 'go' segue, 'stop' para sem arquivo; pendente = a pergunta aberta, nada anda. */
  gate(): 'go' | 'stop' | Promise<'go' | 'stop'>;
  /** Depois de cada passo: done de 1 a imageStepsTotal(request). */
  progress(done: number, total: number): void;
  /**
   * O que a conversão da hachura fez (o SVG e o DXF levam os pedaços; o PNG e o JPEG desenham a hachura como o palco), chamado uma vez com o relatório não vazio antes do 1º passo: o Output do programa avisa a hachura que passou do teto de densidade.
   * Sem hachura, nunca é chamado.
   */
  onHatch?(report: HatchConversionReport): void;
}

/**
 * A regra do exportBytes de antes:
 * - SVG: exportSvg(source, fonts) em UTF-8;
 * - DXF: exportDxf(source, fonts), um passo e sem desenho em tela (as medidas do original em twips);
 * - JPEG: encodeJpeg(render(plan, source.background), { quality, progressive, dpi });
 * - PNG: render(plan, colors === 'bit24alpha' ? null : source.background), pngParts, deflate e assemblePng.
 * Gate antes de cada passo, progress depois. null = parado por um Yes. Sem stop, os bytes de antes. Não muta.
 */
export async function exportImageFile(source: ExportSource, request: ExportRequest, deps: ImageExportDeps): Promise<Uint8Array | null> {
  const total = imageStepsTotal(request);
  const go = async (): Promise<boolean> => (await deps.gate()) === 'go';
  if (deps.onHatch && (request.format === 'svg' || request.format === 'dxf')) {
    const { report } = convertHatchSource(source);
    if (!isEmptyHatchReport(report)) deps.onHatch(report);
  }
  // O SVG de um documento de trás usa as fontes dele (o MCP exporta qualquer documento aberto).
  if (request.format === 'svg') {
    if (!(await go())) return null;
    const bytes = new TextEncoder().encode(exportSvg(source, deps.fonts));
    deps.progress(1, total);
    return bytes;
  }
  if (request.format === 'dxf') {
    if (!(await go())) return null;
    const bytes = exportDxf(source, deps.fonts);
    deps.progress(1, total);
    return bytes;
  }
  const o = request.options;
  const plan = exportPlan(source, o.include, o.resolution);
  if (request.format === 'jpeg') {
    if (!(await go())) return null;
    const image = deps.render(plan, source.background);
    deps.progress(1, total);
    if (!(await go())) return null;
    const bytes = encodeJpeg(image, { quality: request.options.quality, progressive: request.options.progressive, dpi: o.resolution });
    deps.progress(2, total);
    return bytes;
  }
  const png = request.options;
  // 24 bit with alpha channel: fundo transparente; 24 bit e 8 bit: sobre a cor de fundo do documento.
  if (!(await go())) return null;
  const image = deps.render(plan, png.colors === 'bit24alpha' ? null : source.background);
  deps.progress(1, total);
  if (!(await go())) return null;
  const { header, scanlines } = pngParts(image, { colors: png.colors, filter: png.filter, interlaced: png.interlaced });
  deps.progress(2, total);
  if (!(await go())) return null;
  const bytes = assemblePng(header, await deps.deflate(scanlines));
  deps.progress(3, total);
  return bytes;
}
