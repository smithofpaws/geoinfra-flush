// A regra pura do pulo fora da vista. A caixa nunca é menor que o que o desenho pinta; encostar na vista desenha.
import { describe, expect, it } from 'vitest';
import { IDENTITY, rotateAbout, translation, type Matrix } from './affine';
import { bitmapElement } from './bitmap';
import type { BitmapItem, GroupElement } from './document';
import { defaultFilter, type Filter } from './filters';
import { filterPadding } from './filterRaster';
import type { Box } from './geometry';
import { markLoopBlank } from './group';
import { emptyShape, mergeShapes, rectangleShape, type Shape, type Stroke } from './shape';
import { strokeBatches } from './strokePaint';
import { STRESS_FONTS } from './stress';
import { newTextFieldWithText, TEXT_TOOL_FACTORY } from './text/textTool';
import { layoutText, type TextLayout } from './text/layout';
import { textBox } from './text/element';
import { canSkipElement, CULL_MARGIN_PX, elementPaintBox, fillGroupBox, outsideView, shapePaintBox, strokeBatchBox, strokeOverflow, viewBoxOf, viewBoxOfRect } from './viewCull';

const rect = (l: number, t: number, r: number, b: number, stroke: Stroke | null = null): Shape => mergeShapes(emptyShape(), rectangleShape({ left: l, top: t, right: r, bottom: b }, { color: '#ff0000' }, stroke));
const group = (shape: Shape, elements: GroupElement[] = [], extra: Partial<GroupElement> = {}): GroupElement => ({ kind: 'group', shape, elements, ...extra });
const instance = (shape: Shape, extra: Partial<GroupElement> = {}, filters?: readonly Filter[]): GroupElement => group(shape, [], { instance: { symbolId: 'sym-1', type: 'movieClip', ...(filters ? { filters } : {}) }, ...extra });
const view: Box = { minX: 0, minY: 0, maxX: 100, maxY: 100 };
const bounded = (b: ReturnType<typeof elementPaintBox>): Box => {
  expect(b).not.toBeNull();
  expect(b).not.toBe('unbounded');
  return b as Box;
};

describe('viewBoxOfRect', () => {
  it('viewBoxOfRect: pedaço da tela e a tela inteira igual a viewBoxOf', () => {
    const m: Matrix = { a: 8, b: 0, c: 0, d: 8, tx: -80, ty: -40 };
    expect(viewBoxOfRect(m, { x: 0, y: 0, w: 800, h: 400 })).toEqual(viewBoxOf(m, 800, 400));
    // O quadrante de baixo à direita: x de 400 a 800 (60 a 110) e y de 200 a 400 (30 a 55).
    expect(viewBoxOfRect(m, { x: 400, y: 200, w: 400, h: 200 })).toEqual({ minX: 60, minY: 30, maxX: 110, maxY: 55 });
    expect(viewBoxOfRect(m, { x: 0, y: 0, w: 0, h: 10 })).toBeNull();
    expect(viewBoxOfRect({ a: 0, b: 0, c: 0, d: 0, tx: 0, ty: 0 }, { x: 0, y: 0, w: 10, h: 10 })).toBeNull();
  });
});

describe('viewBoxOf', () => {
  it('viewBoxOf: a vista é o canvas levado pela inversa (zoom 4, escala de tela 2, rolagem)', () => {
    // zoom 4 × escala de tela 2 = 8 pixels por unidade; o palco rolado em (-80, -40): 800 × 400 px viram 100 × 50 unidades a partir de (10, 5).
    const m: Matrix = { a: 8, b: 0, c: 0, d: 8, tx: -80, ty: -40 };
    expect(viewBoxOf(m, 800, 400)).toEqual({ minX: 10, minY: 5, maxX: 110, maxY: 55 });
  });

  it('viewBoxOf: matriz sem inversa dá null', () => {
    expect(viewBoxOf({ a: 0, b: 0, c: 0, d: 0, tx: 0, ty: 0 }, 100, 100)).toBeNull();
    expect(viewBoxOf(IDENTITY, 0, 100)).toBeNull();
  });
});

describe('outsideView', () => {
  it('outsideView: encostar na borda da vista desenha; passar da margem pula', () => {
    const at = (minX: number): Box => ({ minX, minY: 10, maxX: minX + 10, maxY: 20 });
    expect(outsideView(at(100), view, 1)).toBe(false); // encosta
    expect(outsideView(at(100 + CULL_MARGIN_PX), view, 1)).toBe(false); // na margem
    expect(outsideView(at(100 + CULL_MARGIN_PX + 0.01), view, 1)).toBe(true);
    expect(outsideView(at(-10 - CULL_MARGIN_PX - 0.01), view, 1)).toBe(true);
    // A margem é em pixels do dispositivo: 4× mais perto no zoom 400%.
    expect(outsideView(at(100 + CULL_MARGIN_PX / 4 + 0.01), view, 1 / 4)).toBe(true);
    expect(outsideView({ minX: 10, minY: 100 + CULL_MARGIN_PX + 0.01, maxX: 20, maxY: 120 }, view, 1)).toBe(true);
  });

  it("outsideView: null pula, 'unbounded' nunca pula", () => {
    expect(outsideView(null, view, 1)).toBe(true);
    expect(outsideView('unbounded', view, 1)).toBe(false);
  });
});

describe('shapePaintBox', () => {
  it('shapePaintBox: preenchimento sem traço é a caixa das arestas', () => {
    expect(shapePaintBox(rect(10, 20, 50, 60), 1)).toEqual({ minX: 10, minY: 20, maxX: 50, maxY: 60 });
    expect(shapePaintBox(emptyShape(), 1)).toBeNull();
    expect(fillGroupBox([])).toBeNull();
    const shape = rect(10, 20, 50, 60);
    expect(fillGroupBox([shape.edges.map((e) => e.seg)])).toEqual({ minX: 10, minY: 20, maxX: 50, maxY: 60 });
  });
});

describe('strokeOverflow', () => {
  it('strokeOverflow: metade do traço com o canto Miter (limite 10) e a ponta square', () => {
    const miter: Stroke = { color: '#000000', thickness: 20, join: 'miter', miterLimit: 10 };
    // largura 20 + 1 pixel, meia = 10,5, vezes o limite 10, mais 1 pixel.
    expect(strokeOverflow(miter, undefined, 1)).toBeCloseTo(10.5 * 10 + 1, 9);
    const round: Stroke = { color: '#000000', thickness: 20 };
    expect(strokeOverflow(round, undefined, 1)).toBeCloseTo(10.5 * Math.SQRT2 + 1, 9);
  });

  it('strokeOverflow: Hairline de 1 pixel no zoom 100% e 400%', () => {
    const hair: Stroke = { color: '#000000', thickness: 0.05 };
    expect(strokeOverflow(hair, undefined, 1)).toBeCloseTo(0.5 * Math.SQRT2 + 1, 9);
    expect(strokeOverflow(hair, undefined, 0.25)).toBeCloseTo(0.125 * Math.SQRT2 + 0.25, 9);
  });

  it('strokeOverflow: traço de instância com Scale normal usa a espessura desenhada', () => {
    const stroke: Stroke = { color: '#000000', thickness: 2 };
    const inside = instance(rect(0, 0, 10, 10, stroke), { matrix: { a: 3, b: 0, c: 0, d: 3, tx: 0, ty: 0 } });
    const box = bounded(elementPaintBox(inside, 1));
    // O traço desenhado tem 2 × 3 = 6: a sobra é maior que a de um traço de 2 solto.
    const loose = bounded(shapePaintBox(rect(0, 0, 30, 30, stroke), 1));
    expect(box.minX).toBeLessThan(loose.minX);
    expect(box.minX).toBeLessThanOrEqual(-(6 + 1) / 2 - 1e-9);
  });

  it("strokeBatchBox: Dashed, Dotted e os aleatórios são 'unbounded'", () => {
    for (const pattern of [{ kind: 'dashed', dash: 4, gap: 4 }, { kind: 'dotted', space: 4 }] as const) {
      const shape = rect(0, 0, 10, 10, { color: '#000000', thickness: 2, pattern });
      const batches = strokeBatches(shape);
      expect(strokeBatchBox(batches[0]!, undefined, 1)).toBe('unbounded');
      expect(shapePaintBox(shape, 1)).toBe('unbounded');
    }
  });
});

describe('strokeBatchBox', () => {
  it('strokeBatchBox: o canto Miter de um traço 20 entra na vista e o round à mesma distância não', () => {
    const wide = (join: 'miter' | 'round'): Shape => rect(200, 40, 260, 80, { color: '#000000', thickness: 20, join, ...(join === 'miter' ? { miterLimit: 10 } : {}) });
    const miter = strokeBatchBox(strokeBatches(wide('miter'))[0]!, undefined, 1) as Box;
    const round = strokeBatchBox(strokeBatches(wide('round'))[0]!, undefined, 1) as Box;
    // A vista termina em x = 100: o canto Miter (até 105 de sobra) chega nela, o round (até ~16) não.
    expect(outsideView(miter, { minX: 0, minY: 0, maxX: 100, maxY: 400 }, 1)).toBe(false);
    expect(outsideView(round, { minX: 0, minY: 0, maxX: 100, maxY: 400 }, 1)).toBe(true);
  });
});

describe('elementPaintBox', () => {
  it('elementPaintBox: grupo e Drawing Object somam a forma e os de dentro', () => {
    const inner = group(rect(300, 300, 320, 320));
    const outer = group(rect(10, 10, 20, 20), [inner]);
    expect(bounded(elementPaintBox(outer, 1))).toEqual(expect.objectContaining({ minX: 10, minY: 10, maxX: 320, maxY: 320 }));
    const drawing = group(rect(0, 0, 40, 40), [], { drawingObject: true });
    expect(bounded(elementPaintBox(drawing, 1))).toEqual({ minX: 0, minY: 0, maxX: 40, maxY: 40 });
  });

  it('elementPaintBox: instância girada 30° cobre os quatro cantos', () => {
    const m = rotateAbout([0, 0], 30);
    const e = instance(rect(0, 0, 100, 40), { matrix: m });
    const box = bounded(elementPaintBox(e, 1));
    const rad = (30 * Math.PI) / 180;
    // O canto (100, 40) gira para (100 cos − 40 sin, 100 sin + 40 cos).
    expect(box.maxY).toBeGreaterThanOrEqual(100 * Math.sin(rad) + 40 * Math.cos(rad) - 0.1);
    expect(box.minX).toBeLessThanOrEqual(-40 * Math.sin(rad) + 0.1);
  });

  it('canSkipElement: instância girada fora pela caixa alinhada mas com canto na vista é desenhada', () => {
    const e = instance(rect(0, 0, 200, 4), { matrix: rotateAbout([0, 0], 45) });
    // A caixa alinhada passa de 140 em x e em y; o ponto (60, 60) da barra está na vista.
    expect(canSkipElement(e, { minX: 50, minY: 50, maxX: 70, maxY: 70 }, 1)).toBe(false);
    expect(canSkipElement(e, { minX: 400, minY: 400, maxX: 500, maxY: 500 }, 1)).toBe(true);
  });

  it('elementPaintBox: instância vazia é o circulinho no registro; a do Looping sem nada é null', () => {
    const empty = instance(emptyShape(), { matrix: translation(50, 60) });
    const box = bounded(elementPaintBox(empty, 0.5));
    expect(box).toEqual({ minX: 47, minY: 57, maxX: 53, maxY: 63 });
    expect(elementPaintBox(markLoopBlank(instance(emptyShape())), 1)).toBeNull();
  });

  it('elementPaintBox: Blur cresce a caixa pela margem do filtro', () => {
    const blur = defaultFilter('blur');
    const plain = bounded(elementPaintBox(instance(rect(100, 100, 120, 120)), 1));
    const blurred = bounded(elementPaintBox(instance(rect(100, 100, 120, 120), {}, [blur]), 1));
    const pad = filterPadding([blur], 1);
    expect(blurred.minX).toBeLessThanOrEqual(plain.minX - pad.left);
    expect(blurred.maxX).toBeGreaterThanOrEqual(plain.maxX + pad.right);
    // No zoom 400% o mesmo desfoque ocupa o mesmo número de pixels de tela: a margem em unidades do palco é 4× menor.
    const zoomed = bounded(elementPaintBox(instance(rect(100, 100, 120, 120), {}, [blur]), 0.25));
    expect(plain.minX - zoomed.minX).toBeLessThan(plain.minX - blurred.minX);
  });

  it('elementPaintBox: Glow', () => {
    const glow = { ...defaultFilter('glow'), blurX: 40, blurY: 40 } as Filter;
    const box = bounded(elementPaintBox(instance(rect(100, 100, 120, 120), {}, [glow]), 1));
    const pad = filterPadding([glow], 1);
    expect(box.minX).toBeLessThanOrEqual(100 - pad.left);
    expect(box.maxY).toBeGreaterThanOrEqual(120 + pad.bottom);
  });

  it('elementPaintBox: Drop Shadow com distância cresce mais do lado da sombra', () => {
    const shadow = { ...defaultFilter('dropShadow'), blurX: 4, blurY: 4, angle: 0, distance: 50 } as Filter;
    const box = bounded(elementPaintBox(instance(rect(100, 100, 120, 120), {}, [shadow]), 1));
    // Folga dos dois lados (o padding é simétrico), com ao menos a distância da sombra à direita.
    expect(box.maxX).toBeGreaterThanOrEqual(120 + 50);
  });

  it('elementPaintBox: filtro desligado não cresce', () => {
    const off = { ...defaultFilter('blur'), enabled: false } as Filter;
    const a = bounded(elementPaintBox(instance(rect(100, 100, 120, 120), {}, [off]), 1));
    const b = bounded(elementPaintBox(instance(rect(100, 100, 120, 120)), 1));
    expect(a).toEqual(b);
  });

  it('elementPaintBox: filtro de uma instância de dentro cresce a de fora', () => {
    const glow = { ...defaultFilter('glow'), blurX: 40, blurY: 40 } as Filter;
    const inner = instance(rect(500, 500, 520, 520), {}, [glow]);
    const outer = group(rect(0, 0, 10, 10), [inner]);
    const box = bounded(elementPaintBox(outer, 1));
    expect(box.maxX).toBeGreaterThanOrEqual(520 + filterPadding([glow], 1).right);
  });

  it('elementPaintBox: texto sem layout é a caixa do campo com 1 pixel', () => {
    const text = newTextFieldWithText({ ...TEXT_TOOL_FACTORY, face: '_sans', size: 14 }, '#000000', STRESS_FONTS, [100, 100], 'abc');
    const box = bounded(elementPaintBox(text, 1));
    const field = textBox(text)!;
    expect(box.minX).toBeCloseTo(field.minX - 1, 9);
    expect(box.maxY).toBeCloseTo(field.maxY + 1, 9);
  });

  it('elementPaintBox: texto com layout cobre o glifo que passa do campo', () => {
    const text = newTextFieldWithText({ ...TEXT_TOOL_FACTORY, face: '_sans', size: 14 }, '#000000', STRESS_FONTS, [100, 100], 'abc');
    const layout = layoutText(text.text!, STRESS_FONTS);
    // Sem fontes instaladas o layout vem sem letras: uma letra de 14 px que passa 500 px do campo entra à mão.
    const glyph = { face: '_sans', glyph: 1, code: 97, x: 20 * 500, y: 20 * 10, size: 280, color: '#000000', syntheticBold: false, syntheticItalic: false, rotated: false, run: 0, index: 0, advance: 140 };
    const wide: TextLayout = { ...layout, glyphs: [glyph] as unknown as TextLayout['glyphs'] };
    const box = bounded(elementPaintBox(text, 1, () => wide));
    expect(box.maxX).toBeGreaterThanOrEqual(500 + 14 + 7 + (text.matrix?.tx ?? 0) - 1e-9);
    // O layout novo (outro objeto) refaz a caixa guardada.
    const plain = bounded(elementPaintBox(text, 1, () => layout));
    expect(plain.maxX).toBeLessThan(box.maxX);
  });

  it('elementPaintBox: texto com filtro', () => {
    const base = newTextFieldWithText({ ...TEXT_TOOL_FACTORY, face: '_sans', size: 14 }, '#000000', STRESS_FONTS, [100, 100], 'abc');
    const filtered: GroupElement = { ...base, text: { ...base.text!, filters: [{ ...defaultFilter('glow'), blurX: 30, blurY: 30 } as Filter] } };
    const a = bounded(elementPaintBox(base, 1));
    const b = bounded(elementPaintBox(filtered, 1));
    expect(b.minX).toBeLessThanOrEqual(a.minX - 15);
  });

  it('elementPaintBox: bitmap é o quadrilátero pela matriz', () => {
    const item: BitmapItem = { kind: 'bitmap', id: 'media-1', name: 'b', width: 100, height: 50, compression: 'lossless' } as BitmapItem;
    const e = bitmapElement(item, translation(200, 300));
    const box = bounded(elementPaintBox(e, 1));
    expect(box.minX).toBeLessThanOrEqual(200);
    expect(box.maxX).toBeGreaterThanOrEqual(300);
    expect(box.maxY).toBeGreaterThanOrEqual(350);
    expect(canSkipElement(e, view, 1)).toBe(true);
  });

  it('elementPaintBox: não muda o elemento', () => {
    const e = instance(rect(1, 2, 30, 40, { color: '#000000', thickness: 3 }), { matrix: rotateAbout([5, 5], 10) }, [defaultFilter('blur')]);
    const before = JSON.stringify(e);
    elementPaintBox(e, 1);
    elementPaintBox(e, 0.25);
    expect(JSON.stringify(e)).toBe(before);
  });
});
