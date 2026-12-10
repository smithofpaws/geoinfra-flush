// Export HTML Canvas: onde a página põe o canvas. Fit to window: o palco inteiro na janela, com a proporção, centrado; sem ele, 100% (a página rola se o palco não cabe). A tela de
// desenho tem a densidade da tela (devicePixelRatio), e o tamanho em pixels sai da mesma conta do Export Image (exportPixels), para a página dar os mesmos pixels. Puro.

import type { Point } from '../geometry';
import { exportPixels, exportPlan, type ExportPlan, type ExportSource } from '../exportImage';

export interface HtmlCanvasLayout {
  /** Escala px do palco → px do dispositivo. */
  readonly scale: number;
  /** Tamanho da tela de desenho em px do dispositivo: exportPixels(lado, 72 × scale). */
  readonly pixelWidth: number;
  readonly pixelHeight: number;
  /** Caixa do canvas em px CSS (pixel / dpr), centrada na janela. */
  readonly cssWidth: number;
  readonly cssHeight: number;
  readonly left: number;
  readonly top: number;
}

/**
 * Fit: k = min(janela.largura / palco.largura, janela.altura / palco.altura) (palco inteiro, proporção mantida); sem fit, k = 1 (rola se não cabe: a caixa fica em 0 em vez de negativa).
 * scale = k × dpr. A janela é a área útil em px CSS.
 */
export function htmlCanvasLayout(stage: { width: number; height: number }, viewport: { width: number; height: number }, dpr: number, fit: boolean): HtmlCanvasLayout {
  const k = fit ? Math.min(viewport.width / stage.width, viewport.height / stage.height) : 1;
  const scale = k * dpr;
  const pixelWidth = exportPixels(stage.width, 72 * scale);
  const pixelHeight = exportPixels(stage.height, 72 * scale);
  const cssWidth = pixelWidth / dpr;
  const cssHeight = pixelHeight / dpr;
  return { scale, pixelWidth, pixelHeight, cssWidth, cssHeight, left: Math.max(0, (viewport.width - cssWidth) / 2), top: Math.max(0, (viewport.height - cssHeight) / 2) };
}

/**
 * O ponto CSS da janela em px do palco (o inverso da caixa e da escala). `layout.left`/`top` são do documento (o canvas é `position: absolute`) e `clientX`/`clientY` são da janela: sem Fit
 * to window a página rola, então a rolagem (`scrollX`/`scrollY`, px CSS) entra para os dois ficarem na mesma origem. Sem rolagem (Fit, ou o palco cabe) ela é [0, 0].
 */
export function htmlCanvasPoint(layout: HtmlCanvasLayout, dpr: number, clientX: number, clientY: number, scroll: Point = [0, 0]): Point {
  return [((clientX + scroll[0] - layout.left) * dpr) / layout.scale, ((clientY + scroll[1] - layout.top) * dpr) / layout.scale];
}

/** O plano do Export Image (Full, 72 × scale dpi) do palco: o mesmo desenho, a mesma matriz e o mesmo tamanho que a exportação de imagem dá (a página pinta por ele, o teste compara). */
export function htmlCanvasPlan(stage: { width: number; height: number }, scale: number): ExportPlan {
  const source: ExportSource = { timeline: { name: '', layers: [] }, frame: 0, library: [], width: stage.width, height: stage.height, background: '#ffffff' };
  return exportPlan(source, 'full', 72 * scale);
}
