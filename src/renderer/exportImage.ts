// Export Image no renderer: desenha o plano numa tela à parte, sem seleção, destaque, onion nem esmaecido, e devolve os bytes do arquivo.
// A regra (o que sai, o tamanho, as tabelas, os codificadores) é do core; aqui só se desenha com o drawShown de sempre e se comprime com o CompressionStream.

import { exportFrameOf, type ExportPlan, type ExportRequest, type ExportSource } from '../core/exportImage';
import { exportImageFile } from '../core/exportImageFile';
import type { HatchConversionReport } from '../core/hatchConvert';
import { assemblePng, pngParts, type RgbaImage } from '../core/png';
import type { FontEnvironment } from '../core/text/fonts';
import { fontEnvironment } from './fontCache';
import { paintExportFrame } from './framePaint';
import { context2d, newCanvas } from './canvasFactory';
import { deflateZlib } from './deflate';

export type { ExportRequest };

/** O quadro de `source` numa tela plan.width × plan.height: o ExportFrame do core (exportFrameOf) pintado por paintExportFrame (fundo, matriz do plano, máscaras e drawShown sem contorno); null no fundo = transparente. */
export function renderExportImage(source: ExportSource, plan: ExportPlan, background: string | null): RgbaImage {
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
  const bytes = await exportImageFile(source, request, { render: (plan, background) => renderExportImage(source, plan, background), deflate: deflateZlib, fonts, gate: () => 'go', progress: () => undefined, ...(onHatch ? { onHatch } : {}) });
  return bytes!;
}

/** O PNG de 24 bit de um plano já pronto (a captura do MCP): o mesmo desenho e o mesmo caminho do exportBytes, com o tamanho do plano. */
export async function exportPngOfPlan(source: ExportSource, plan: ExportPlan): Promise<Uint8Array> {
  const image = renderExportImage(source, plan, source.background);
  const { header, scanlines } = pngParts(image, { colors: 'bit24', filter: 'none', interlaced: false });
  return assemblePng(header, await deflateZlib(scanlines));
}
