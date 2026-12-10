import { describe, expect, it } from 'vitest';
import { createDocument, createLayer, drawOnLayer, type Doc, type Timeline } from './document';
import { FACTORY_PAGE_SETUP, type PageSetup } from './pageSetup';
import { printFrames, printHtml, printPageSvg, printPlan, printTimeline } from './printLayout';
import { rectangleShape } from './shape';

const withScenes = (counts: number[]): Doc => {
  const base = createDocument('t');
  const timelines: Timeline[] = counts.map((n, i) => {
    const layer = createLayer(1);
    return { name: `Scene ${i + 1}`, layers: [{ ...layer, keyframes: [{ ...layer.keyframes[0]!, duration: n }] }] };
  });
  return { ...base, timelines };
};
const setup = (over: Partial<PageSetup>): PageSetup => ({ ...FACTORY_PAGE_SETUP, ...over });

describe('impressão', () => {
  it('printFrames: First Frame Only = quadro 1 de cada cena; All frames = todos, cenas em ordem; documento vazio = uma', () => {
    const doc = withScenes([3, 1]);
    expect(printFrames(doc, 'first')).toEqual([{ scene: 0, frame: 0 }, { scene: 1, frame: 0 }]);
    expect(printFrames(doc, 'all').map((f) => `${f.scene}.${f.frame}`)).toEqual(['0.0', '0.1', '0.2', '1.0']);
    expect(printFrames(createDocument('e'), 'all')).toEqual([{ scene: 0, frame: 0 }]);
  });

  it('printTimeline: Guide nunca, escondida só com showHidden, contorno cheio', () => {
    const doc = createDocument('t');
    const t = doc.timelines[0]!;
    const hidden = { ...createLayer(1), visible: false };
    const guide = { ...createLayer(2), layerType: 'guide' as const, visible: false };
    const outline = { ...createLayer(3), outline: true };
    const tl: Timeline = { ...t, layers: [hidden, guide, outline] };
    expect(printTimeline(tl, false).layers[0]!.visible).toBe(false);
    expect(printTimeline(tl, true).layers[0]!.visible).toBe(true);
    expect(printTimeline(tl, true).layers[1]!.visible).toBe(false);
    expect(printTimeline(tl, true)).toBe(printTimeline(tl, true));
    expect(printTimeline(tl, false)).toBe(printTimeline(tl, false));
    // O contorno sai cheio quando passa pelo SVG.
    const drawn = drawOnLayer({ ...doc, timelines: [{ ...t, layers: [outline] }] }, 0, 0, rectangleShape({ left: 0, top: 0, right: 10, bottom: 10 }, { color: '#ff0000' }, null));
    const page = printPlan(drawn, setup({ layout: 'fit' }))[0]!;
    expect(printPageSvg(drawn, page, 0)).toContain('fill="#ff0000"');
  });

  it('Actual Size: folhas por quadro com teto(x − 1e-9) e todas com a mesma célula; Fit = uma', () => {
    const doc = { ...withScenes([2]), width: 550, height: 400 };
    // 550 / 559.32 cabe: 1 folha por quadro.
    expect(printPlan(doc, setup({ frames: 'all' }))).toHaveLength(2);
    // Margens de 1 in: 550 / 451.32 pede 2 folhas por quadro, todas com a célula igual.
    const m1 = printPlan(doc, setup({ margins: { left: 1, right: 1, top: 1, bottom: 1 } }));
    expect(m1).toHaveLength(2);
    expect(m1[0]!.cells[0]).toEqual(m1[1]!.cells[0]);
    const big = { ...doc, width: 1100, height: 800 };
    expect(printPlan(big, setup({ orientation: 'landscape' }))).toHaveLength(4);
    expect(printPlan(big, setup({ layout: 'fit', orientation: 'landscape' }))).toHaveLength(1);
    // O canto (0, 0) do palco no canto do papel, recorte nas margens.
    const cell = printPlan(doc, setup({ layout: 'fit' }))[0]!.cells[0]!;
    expect([cell.matrix.tx, cell.matrix.ty, cell.matrix.a]).toEqual([0, 0, 559.32 / 550]);
    expect(cell.clip).toEqual({ minX: 18, minY: 18, maxX: 577.32, maxY: 823.92 });
  });

  it('Storyboard: caixas, N linhas por folha, passo, molduras, linhas do Grid e legendas', () => {
    const doc = withScenes([12]);
    const boxes = printPlan(doc, setup({ frames: 'all', layout: 'boxes' }));
    expect(boxes).toHaveLength(1);
    expect(boxes[0]!.cells).toHaveLength(12);
    expect(boxes[0]!.boxes).toHaveLength(12);
    expect(boxes[0]!.lines).toHaveLength(0);
    const w = (559.32 - 2 * 9) / 3;
    expect(boxes[0]!.boxes[0]).toEqual({ minX: 18, minY: 18, maxX: 18 + w, maxY: 18 + (w * 400) / 550 });
    // n = 5, g = 0: 9 linhas por folha, 12 quadros = 1 folha; n = 1: uma por folha.
    expect(printPlan(doc, setup({ frames: 'all', layout: 'boxes', framesAcross: 1 }))).toHaveLength(12);
    const grid = printPlan(doc, setup({ frames: 'all', layout: 'grid' }))[0]!;
    expect(grid.boxes).toHaveLength(0);
    expect(grid.lines).toHaveLength(2 + 4);
    const blank = printPlan(doc, setup({ frames: 'all', layout: 'blank' }))[0]!;
    expect([blank.boxes.length, blank.lines.length]).toEqual([0, 0]);
    const labels = printPlan(doc, setup({ frames: 'all', layout: 'boxes', labelFrames: true }))[0]!;
    expect(labels.cells[0]!.label).toEqual({ text: 'Scene 1 - 1', at: [21, 18 + (w * 400) / 550 + 11] });
    expect(labels.cells[0]!.showHidden).toBe(true);
    // Primeira cena só: uma caixa por cena.
    expect(printPlan(withScenes([3, 2]), setup({ layout: 'boxes' }))[0]!.cells).toHaveLength(2);
  });

  it('printPageSvg: Preview Mode do documento não muda a folha; ids prefixados por folha e célula', () => {
    const doc = drawOnLayer(withScenes([2]), 0, 0, rectangleShape({ left: 0, top: 0, right: 50, bottom: 50 }, { color: '#00ff00' }, null));
    const pages = printPlan(doc, setup({ layout: 'boxes', frames: 'all' }));
    const svg = printPageSvg(doc, pages[0]!, 3);
    expect(svg).toContain('id="p3c0-clip"');
    expect(svg).toContain('id="p3c1-clip"');
    expect(svg).toContain('clip-path="url(#p3c1-clip)"');
    expect(svg).toMatch(/^<svg [^>]*width="595.32pt" height="841.92pt" viewBox="0 0 595.32 841.92"/);
    expect(svg).not.toMatch(/<rect[^>]*fill="#ffffff"/i);
    expect(printPageSvg({ ...doc, previewMode: 'outlines' }, pages[0]!, 3)).toBe(svg);
  });

  it('printHtml: @page do papel, uma .sheet por folha', () => {
    const doc = withScenes([3]);
    const pages = printPlan(doc, setup({ layout: 'fit', frames: 'all' }));
    const html = printHtml(doc, pages, 'a & <b>');
    expect(html).toContain('@page { size: 595.32pt 841.92pt; margin: 0; }');
    expect(html.match(/<div class="sheet">/g)).toHaveLength(3);
    expect(html).toContain('<title>a &amp; &lt;b&gt;</title>');
  });
});
