import { describe, expect, it } from 'vitest';
import { summarizeShape, lineShape, mergeShapes, rectangleShape, type Shape } from './shape';

const R = (c: string) => ({ color: c });
const rect = (l: number, t: number, r: number, b: number, fill: string | null, stroke: string | null = null): Shape =>
  rectangleShape({ left: l, top: t, right: r, bottom: b }, fill ? R(fill) : null, stroke ? { color: stroke, thickness: 1 } : null);

describe('fusão com alfa', () => {
  it('mesma cor com alfa diferente não junta regiões nem apaga a aresta', () => {
    const merged = mergeShapes(rect(0, 0, 50, 50, '#ff0000'), rect(50, 0, 100, 50, '#ff000080'));
    // Duas regiões e a aresta comum continua (cores diferentes dos dois lados).
    const shared = merged.edges.filter((e) => e.seg.a[0] === 50 && e.seg.b[0] === 50);
    expect(shared).toHaveLength(1);
    expect(shared[0]!.left?.color).not.toBe(shared[0]!.right?.color);
    expect(summarizeShape(merged).fills).toBeDefined();
  });

  it('mesma cor e mesmo alfa junta as regiões', () => {
    const merged = mergeShapes(rect(0, 0, 50, 50, '#00aa0080'), rect(50, 0, 100, 50, '#00aa0080'));
    expect(merged.edges.filter((e) => e.seg.a[0] === 50 && e.seg.b[0] === 50)).toHaveLength(0);
  });

  it('retas em sequência: 100%+50% ficam duas, 50%+50% viram uma', () => {
    const a = lineShape([0, 0], [50, 0], { color: '#000000', thickness: 1 });
    const b100 = lineShape([50, 0], [100, 0], { color: '#00000080', thickness: 1 });
    const b50 = lineShape([50, 0], [100, 0], { color: '#000000', thickness: 1 });
    expect(mergeShapes(a, b100).edges).toHaveLength(2);
    expect(mergeShapes(a, b50).edges).toHaveLength(1);
    const c = lineShape([0, 0], [50, 0], { color: '#00000080', thickness: 1 });
    expect(mergeShapes(c, b100).edges).toHaveLength(1);
  });
});

import { buildFrameScene } from './frameScenario';
import { frameContentAt } from './document';

describe('cena com retas', () => {
  it("o passo 'line' desenha uma reta com a cor (e o alfa) e a espessura dadas", () => {
    const scene = buildFrameScene([['line', [[10, 10], [60, 10]], null, '#0000ff80', 4]]);
    const edges = frameContentAt(scene.doc, 0, 0)!.shape.edges;
    expect(edges).toHaveLength(1);
    expect(edges[0]!.stroke).toEqual({ color: '#0000ff80', thickness: 4 });
  });
});

import { selectionPaintShapes, firstPaintColors } from './drawingObject';
import { colorChangeFor, colorPanelColor, DEFAULT_TOOLBAR, repaintFrameSelection, swatchesChange, toolbarAfterEyedropper, toolbarStyle } from './repaint';
import { paintStepAction } from './historyPanel';
import { createDocument, drawOnLayer } from './document';
import { lift, partsAt } from './selection';
import { withAlpha } from './color';

describe('cor que o Color mostra', () => {
  it('firstPaintColors: a primeira cor na ordem das arestas', () => {
    const a = rect(0, 0, 40, 40, '#ff990080', '#00000080');
    const b = rect(100, 0, 140, 40, '#0000ff', null);
    expect(firstPaintColors([a, b])).toEqual({ fill: '#ff990080', stroke: '#00000080' });
    expect(firstPaintColors([b])).toEqual({ fill: '#0000ff', stroke: null });
    expect(firstPaintColors([])).toEqual({ fill: null, stroke: null });
  });

  it('colorPanelColor: a seleção com o atributo vence a barra', () => {
    expect(colorPanelColor('fill', { fill: '#ff000080', stroke: null }, '#00ff00')).toBe('#ff000080');
    expect(colorPanelColor('stroke', { fill: '#ff000080', stroke: null }, '#00ff0040')).toBe('#00ff0040');
    expect(colorPanelColor('fill', null, '#00ff00')).toBe('#00ff00');
    expect(colorPanelColor('fill', null, null)).toBeNull();
    expect(colorPanelColor('fill', { fill: '#112233', stroke: null }, null)).toBe('#112233');
  });

  it('toolbarAfterEyedropper leva o alfa', () => {
    const t = toolbarAfterEyedropper(DEFAULT_TOOLBAR, { kind: 'fill', fill: { color: '#ff00004d' } });
    expect(t.tool).toBe('paintBucket');
    expect(t.toolbar.fillColor).toBe('#ff00004d');
    const s = toolbarAfterEyedropper(DEFAULT_TOOLBAR, { kind: 'stroke', stroke: { color: '#0000ff4d', thickness: 6 } });
    expect(s.tool).toBe('inkBottle');
    expect(s.toolbar.strokeColor).toBe('#0000ff4d');
    expect(s.toolbar.stroke.thickness).toBe(6);
    // A barra devolve o alfa ao desenhar.
    expect(toolbarStyle(s.toolbar, 'inkBottle').stroke?.color).toBe('#0000ff4d');
  });
});

describe('Swatches', () => {
  it("swatchesChange: a amostra opaca volta a 100%; uma amostra com alfa (acrescentada pelo clique no vazio) o conserva; com o Color em 'sem cor', nada", () => {
    expect(swatchesChange('fill', '#ff000080', '#00ff00')).toEqual({ kind: 'fillColor', color: '#00ff00' });
    expect(swatchesChange('stroke', '#ff000080', '#00ff0040')).toEqual({ kind: 'strokeColor', color: '#00ff0040' });
    expect(swatchesChange('fill', null, '#00ff00')).toBeNull();
  });
});

describe('passo de Desfazer só com seleção que mudou', () => {
  const content = () => {
    const doc = drawOnLayer(createDocument(), 0, 0, rect(10, 10, 60, 60, '#ff0000', '#000000'));
    return doc.timelines[0]!.layers[0]!.keyframes[0]!;
  };
  const selected = () => {
    const k = content();
    const part = partsAt(k.shape, [30, 30], 3, false)!;
    return { content: { shape: k.shape, elements: k.elements }, sel: { lifted: lift(k.shape, part), groups: [] as number[] } };
  };

  it('mudar só o alfa da seleção dá passo Fill Color/Stroke Color; valor igual e só a barra não', () => {
    const { content: c, sel } = selected();
    const half = repaintFrameSelection(c, sel, colorChangeFor('fill', withAlpha('#ff0000', 128)));
    expect(half).not.toBeNull();
    expect(paintStepAction(colorChangeFor('fill', '#ff000080'))).toBe('paint.fillColor');
    expect(paintStepAction(colorChangeFor('stroke', '#00000080'))).toBe('paint.strokeColor');
    expect(repaintFrameSelection(c, sel, colorChangeFor('fill', '#ff0000'))).toBeNull();
    expect(selectionPaintShapes(c, sel)).toHaveLength(1);
    expect(firstPaintColors(selectionPaintShapes(c, sel)).fill).toBe('#ff0000');
  });
});
