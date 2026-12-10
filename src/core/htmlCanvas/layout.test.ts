// O lugar do canvas na página do Export HTML Canvas: Fit to window e a densidade da tela.
import { describe, expect, it } from 'vitest';
import { createDocument } from '../document';
import { exportPlan, exportSource } from '../exportImage';
import type { Point } from '../geometry';
import { htmlCanvasLayout, htmlCanvasPlan, htmlCanvasPoint } from './layout';

const STAGE = { width: 550, height: 400 };

describe('layout', () => {
  it('Fit to window: palco inteiro com a proporção, centrado, na densidade da tela; sem fit, 100%', () => {
    // Janela que é o dobro do palco: escala 2, ocupa tudo.
    expect(htmlCanvasLayout(STAGE, { width: 1100, height: 800 }, 1, true)).toEqual({ scale: 2, pixelWidth: 1100, pixelHeight: 800, cssWidth: 1100, cssHeight: 800, left: 0, top: 0 });
    // Janela mais larga que o palco: manda a altura, o palco fica no meio na horizontal.
    const wide = htmlCanvasLayout(STAGE, { width: 1500, height: 800 }, 1, true);
    expect([wide.scale, wide.pixelWidth, wide.pixelHeight, wide.left, wide.top]).toEqual([2, 1100, 800, 200, 0]);
    // Janela mais alta: manda a largura, centrado na vertical. A proporção do palco se mantém (dentro de um pixel).
    const tall = htmlCanvasLayout(STAGE, { width: 1000, height: 900 }, 1, true);
    expect(tall.pixelWidth).toBe(1000);
    expect(tall.pixelHeight).toBe(727);
    expect(tall.top).toBeCloseTo((900 - 727) / 2, 9);
    expect(Math.abs(tall.pixelWidth / tall.pixelHeight - 550 / 400)).toBeLessThan(0.002);
    // Densidade da tela 2: a tela de desenho tem o dobro de pixels e a caixa CSS continua a mesma.
    const dense = htmlCanvasLayout(STAGE, { width: 1000, height: 800 }, 2, true);
    expect([dense.scale, dense.pixelWidth, dense.pixelHeight]).toEqual([(1000 / 550) * 2, 2000, 1455]);
    expect([dense.cssWidth, dense.cssHeight]).toEqual([1000, 727.5]);
    // Sem Fit: 100% (um pixel do palco é um pixel CSS), centrado; sem caber, a caixa fica em 0 (a página rola).
    const plain = htmlCanvasLayout(STAGE, { width: 800, height: 600 }, 1, false);
    expect([plain.scale, plain.pixelWidth, plain.pixelHeight, plain.left, plain.top]).toEqual([1, 550, 400, 125, 100]);
    const small = htmlCanvasLayout(STAGE, { width: 300, height: 200 }, 1, false);
    expect([small.pixelWidth, small.left, small.top]).toEqual([550, 0, 0]);
    expect(htmlCanvasLayout(STAGE, { width: 300, height: 200 }, 2, false)).toMatchObject({ scale: 2, pixelWidth: 1100, cssWidth: 550 });
  });

  it('o ponto da janela em px do palco e o plano do Export Image', () => {
    const layout = htmlCanvasLayout(STAGE, { width: 1500, height: 800 }, 1, true);
    // O canto de cima à esquerda do canvas é a origem do palco; o do outro lado é o fim dele.
    expect(htmlCanvasPoint(layout, 1, layout.left, layout.top)).toEqual([0, 0]);
    const far = htmlCanvasPoint(layout, 1, layout.left + layout.cssWidth, layout.top + layout.cssHeight);
    expect(far[0]).toBeCloseTo(550, 9);
    expect(far[1]).toBeCloseTo(400, 9);
    const dense = htmlCanvasLayout(STAGE, { width: 1000, height: 800 }, 2, true);
    expect(htmlCanvasPoint(dense, 2, 500, 300)[0]).toBeCloseTo(275, 9);
    // O plano é exatamente o do Export Image (Full a 72 × escala dpi): a mesma matriz e o mesmo tamanho.
    for (const scale of [1, 2, 1000 / 550, (1000 / 550) * 2]) {
      const doc = createDocument();
      expect(htmlCanvasPlan(STAGE, scale)).toEqual(exportPlan(exportSource({ ...doc, width: 550, height: 400 }, null, 0), 'full', 72 * scale));
    }
  });

  it('o ponteiro com a página rolada (sem Fit to window o corpo rola): clientX é da janela, left/top são do documento', () => {
    // Palco 1280 x 720 numa janela 800 x 600, sem Fit: o canvas fica em 0,0 do documento, a 100%, e a página rola.
    const big = { width: 1280, height: 720 };
    const layout = htmlCanvasLayout(big, { width: 800, height: 600 }, 1, false);
    expect([layout.left, layout.top, layout.scale]).toEqual([0, 0, 1]);
    // Rolada 300 px à direita e 80 para baixo: o ponto (100, 50) da janela é o (400, 130) do palco; sem rolagem seria o (100, 50).
    expect(htmlCanvasPoint(layout, 1, 100, 50, [300, 80])).toEqual([400, 130]);
    expect(htmlCanvasPoint(layout, 1, 100, 50)).toEqual([100, 50]);
    expect(htmlCanvasPoint(layout, 1, 100, 50, [0, 0])).toEqual([100, 50]);
    // Ida e volta: o ponto do palco vai para a janela (caixa + escala - rolagem) e volta ao mesmo ponto, em várias densidades, com o canvas centrado (palco menor que a janela, sem rolagem) e com ele rolado.
    const cases: { stage: { width: number; height: number }; view: { width: number; height: number }; dpr: number; fit: boolean; scroll: Point }[] = [
      { stage: big, view: { width: 800, height: 600 }, dpr: 1, fit: false, scroll: [300, 80] },
      { stage: big, view: { width: 800, height: 600 }, dpr: 2, fit: false, scroll: [480, 120] },
      { stage: big, view: { width: 800, height: 900 }, dpr: 1.5, fit: false, scroll: [123.5, 0] },
      { stage: STAGE, view: { width: 1000, height: 700 }, dpr: 1, fit: false, scroll: [0, 0] },
      { stage: STAGE, view: { width: 1000, height: 700 }, dpr: 2, fit: true, scroll: [0, 0] },
    ];
    for (const c of cases) {
      const l = htmlCanvasLayout(c.stage, c.view, c.dpr, c.fit);
      for (const p of [[0, 0], [140, 120], [c.stage.width / 2, c.stage.height - 1], [c.stage.width, c.stage.height]] as Point[]) {
        const clientX = l.left + (p[0] * l.scale) / c.dpr - c.scroll[0];
        const clientY = l.top + (p[1] * l.scale) / c.dpr - c.scroll[1];
        const back = htmlCanvasPoint(l, c.dpr, clientX, clientY, c.scroll);
        expect(back[0]).toBeCloseTo(p[0], 9);
        expect(back[1]).toBeCloseTo(p[1], 9);
      }
    }
  });
});
