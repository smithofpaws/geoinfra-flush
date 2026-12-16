// A conversão da hachura em vetor recortado: a tinta de uma célula, o mosaico das células, a troca na forma, o documento e a fonte da exportação.
import { describe, expect, it } from 'vitest';
import { IDENTITY, type Matrix } from './affine';
import { createDocument, createLayer, type Doc, type FrameElement, type Keyframe, type Layer, type SymbolItem } from './document';
import { checkDocument } from './checkDocument';
import { deepFreeze } from './deepFreeze';
import { lineSeg, type Box, type Point } from './geometry';
import { DEFAULT_GRADIENT } from './gradient';
import { HATCH_MAX_TILES, HATCH_PRESETS, NO_HATCH_LIBRARY, PRESET_HATCHES, hatchLookupOf } from './hatch';
import {
  HATCH_CONVERT_MAX_EDGES,
  HATCH_TILE_WORK_BUDGET,
  NO_HATCH_CONVERSION,
  convertHatchDocument,
  convertHatchShape,
  convertHatchSource,
  hatchCellInk,
  hatchOutputLines,
  hatchPieces,
  isEmptyHatchReport,
} from './hatchConvert';
import { buildEdgeIndex, fillAt, fillLoops, gradientFill, hatchFill, mergeShapes, ovalShape, pointKey, rectangleShape, shapeBounds, shapeFaces, sameFill, type Edge, type Fill, type HatchFill, type HatchPreset, type Shape } from './shape';
import { exportSource } from './exportImage';
import { withWorkBudget } from './workBudget';

const M = (a: number, b: number, c: number, d: number, tx: number, ty: number): Matrix => ({ a, b, c, d, tx, ty });
const box = (minX: number, minY: number, maxX: number, maxY: number): Box => ({ minX, minY, maxX, maxY });
const presetFill = (preset: HatchPreset, over: Partial<HatchFill> = {}): HatchFill => ({ source: { preset }, matrix: IDENTITY, color: '#000000', ...over });
const symbolFill = (symbolId: string, matrix: Matrix = IDENTITY): HatchFill => ({ source: { symbolId }, matrix });
const rect = (b: Box, fill: Fill | null, stroke: { color: string; thickness: number } | null = null): Shape => rectangleShape({ left: b.minX, top: b.minY, right: b.maxX, bottom: b.maxY }, fill, stroke);
const hatchRect = (b: Box, h: HatchFill, stroke: { color: string; thickness: number } | null = null): Shape => rect(b, hatchFill(h), stroke);
const symbol = (id: string, shape: Shape): SymbolItem => {
  const layer = createLayer(1);
  return { id, name: id, symbolType: 'graphic', hatch: true, timeline: { name: id, layers: [{ ...layer, keyframes: [{ ...layer.keyframes[0]!, shape }] }] } };
};
const onGrid = (v: number): boolean => Math.abs(v * 20 - Math.round(v * 20)) < 1e-9;

/** A tinta de `shape` num ponto, com o índice da forma montado uma vez. */
const sampler = (shape: Shape): ((p: Point) => boolean) => {
  const index = buildEdgeIndex(shape);
  return (p) => fillAt(shape, p, index) !== null;
};

// ---------- A geometria analítica de uma pronta no plano ----------

/** Um componente da pronta: o retângulo de uma linha de 1 px de ponta reta ou o disco de um ponto, no espaço do ladrilho e já levado pela célula (c, r). */
interface Part {
  /** Dentro (> 0), fora (< 0) e quão longe da borda: a distância com sinal à borda do componente. */
  signed(p: Point): number;
}
function partsOf(preset: HatchPreset, w: number, cols: readonly number[], rows: readonly number[]): Part[] {
  const g = PRESET_HATCHES[preset];
  const parts: Part[] = [];
  for (const r of rows) {
    for (const c of cols) {
      for (const [a0, b0] of g.lines) {
        const a: Point = [a0[0] + c * w, a0[1] + r * w];
        const b: Point = [b0[0] + c * w, b0[1] + r * w];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const [ux, uy] = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
        parts.push({
          signed: (p) => {
            const u = (p[0] - a[0]) * ux + (p[1] - a[1]) * uy;
            const v = (p[0] - a[0]) * -uy + (p[1] - a[1]) * ux;
            const inside = Math.min(u, len - u, 0.5 - Math.abs(v));
            if (inside >= 0) return inside;
            return -Math.hypot(Math.max(-u, 0, u - len), Math.max(Math.abs(v) - 0.5, 0));
          },
        });
      }
      for (const d of g.dots) parts.push({ signed: (p) => 1 - Math.hypot(p[0] - (d[0] + c * w), p[1] - (d[1] + r * w)) });
    }
  }
  return parts;
}

// ---------- A tinta da célula ----------

describe('a tinta da célula', () => {
  it('a tinta da célula de cada pronta é a das linhas e pontos do palco', () => {
    for (const preset of HATCH_PRESETS) {
      const ink = hatchCellInk(presetFill(preset), NO_HATCH_LIBRARY);
      if (ink === null || ink === 'missing' || ink === 'dense') throw new Error(`${preset}: sem tinta`);
      const w = ink.period.maxX - ink.period.minX;
      const parts = partsOf(preset, w, [-2, -1, 0, 1, 2], [-2, -1, 0, 1, 2]);
      const has = sampler(ink.shape);
      let checked = 0;
      for (let y = 0.11; y < w; y += 0.37) {
        for (let x = 0.13; x < w; x += 0.37) {
          const p: Point = [x, y];
          const signed = parts.map((q) => q.signed(p));
          // Longe do que for borda (a conta do traço, do disco e do recorte vai ao twip): 1 twip, com folga.
          if (signed.some((s) => Math.abs(s) < 0.07)) continue;
          expect(has(p), `${preset} (${x.toFixed(2)}, ${y.toFixed(2)})`).toBe(signed.some((s) => s > 0));
          checked++;
        }
      }
      expect(checked, preset).toBeGreaterThan(100);
    }
  });

  it('a tinta de uma pronta só tem preenchimento, na cor dela, e fica dentro do período', () => {
    for (const preset of HATCH_PRESETS) {
      const ink = hatchCellInk(presetFill(preset, { color: '#12345680' }), NO_HATCH_LIBRARY);
      if (ink === null || ink === 'missing' || ink === 'dense') throw new Error(`${preset}: sem tinta`);
      expect(ink.shape.edges.every((e) => e.stroke === null && (e.left === null || e.left.color === '#12345680') && (e.right === null || e.right.color === '#12345680')), preset).toBe(true);
      const b = shapeBounds(ink.shape)!;
      expect(b.minX).toBeGreaterThanOrEqual(ink.period.minX - 1e-9);
      expect(b.maxX).toBeLessThanOrEqual(ink.period.maxX + 1e-9);
      expect(b.minY).toBeGreaterThanOrEqual(ink.period.minY - 1e-9);
      expect(b.maxY).toBeLessThanOrEqual(ink.period.maxY + 1e-9);
      expect(ink.shape.edges.every((e) => [e.seg.a, e.seg.b].every((p) => p.every(onGrid))), preset).toBe(true);
    }
  });

  it('a tinta é a mesma para a mesma pronta e cor (memo), e muda com a cor', () => {
    const a = hatchCellInk(presetFill('grid'), NO_HATCH_LIBRARY);
    expect(hatchCellInk(presetFill('grid'), NO_HATCH_LIBRARY)).toBe(a);
    expect(hatchCellInk(presetFill('grid', { color: '#ff0000' }), NO_HATCH_LIBRARY)).not.toBe(a);
  });
});

// ---------- O mosaico ----------

/** As arestas deitadas sobre uma divisa entre células (x ou y múltiplo de `size` que não é a borda de fora do mosaico). */
function edgesOnInnerBorders(shape: Shape, size: number, outer: Box): Edge[] {
  const onLine = (a: number, b: number, lo: number, hi: number): boolean => Math.abs(a - b) < 1e-9 && a > lo + 1e-9 && a < hi - 1e-9 && Math.abs(a / size - Math.round(a / size)) < 1e-9;
  return shape.edges.filter((e) => e.seg.line && (onLine(e.seg.a[0], e.seg.b[0], outer.minX, outer.maxX) || onLine(e.seg.a[1], e.seg.b[1], outer.minY, outer.maxY)));
}

describe('o mosaico de células', () => {
  const AREA = box(0, 0, 24, 24);

  it('as células de uma pronta emendam sem aresta na borda', () => {
    for (const preset of HATCH_PRESETS) {
      const pieces = hatchPieces(presetFill(preset), NO_HATCH_LIBRARY, AREA);
      if (pieces === null || pieces === 'dense' || pieces === 'missing') throw new Error(`${preset}: sem pedaços`);
      const size = PRESET_HATCHES[preset].period.maxX;
      const border = edgesOnInnerBorders(pieces, size, shapeBounds(pieces)!);
      // O tijolo tem a borda de cima da junta (y = 0,5 ± 0,5) sobre a divisa: ali a aresta é de verdade (tinta só de um lado). Nas outras sete a trama não tem aresta na divisa.
      if (preset !== 'brick') expect(border, preset).toHaveLength(0);
      else for (const e of border) expect([fillAt(pieces, [(e.seg.a[0] + e.seg.b[0]) / 2, e.seg.a[1] - 0.1]), fillAt(pieces, [(e.seg.a[0] + e.seg.b[0]) / 2, e.seg.a[1] + 0.1])].filter((f) => f !== null)).toHaveLength(1);
    }
  });

  it('a Grid num quadrado vira uma região com as casas como buracos', () => {
    const pieces = hatchPieces(presetFill('grid'), NO_HATCH_LIBRARY, box(0, 0, 80, 80));
    if (pieces === null || pieces === 'dense' || pieces === 'missing') throw new Error('sem pedaços');
    const faces = shapeFaces(pieces);
    // Uma região só (as barras se cruzam) e as casas entre as barras: 11 colunas de células, 10 casas por eixo.
    expect(faces).toHaveLength(1);
    expect(faces[0]!.loops.length - 1).toBe(100);
  });

  it('a Horizontal vira uma região por linha, sem corte entre ladrilhos', () => {
    const pieces = hatchPieces(presetFill('horizontal'), NO_HATCH_LIBRARY, box(0, 0, 24, 24));
    if (pieces === null || pieces === 'dense' || pieces === 'missing') throw new Error('sem pedaços');
    const faces = shapeFaces(pieces);
    // Quatro linhas de células (0..3, a área termina na divisa de baixo) e cada barra é um retângulo só: quatro arestas, as de cima e de baixo inteiras.
    expect(faces.length).toBe(4);
    expect(faces.every((f) => f.loops.length === 1)).toBe(true);
    expect(pieces.edges).toHaveLength(16);
    const b = shapeBounds(pieces)!;
    expect(pieces.edges.filter((e) => Math.abs(e.seg.a[1] - e.seg.b[1]) < 1e-9 && Math.abs(e.seg.a[0] - e.seg.b[0]) > b.maxX - b.minX - 1e-9)).toHaveLength(8);
  });

  it('pontas e controles dos pedaços ficam na grade de twips', () => {
    const turn30 = M(Math.cos(Math.PI / 6), Math.sin(Math.PI / 6), -Math.sin(Math.PI / 6), Math.cos(Math.PI / 6), 13.37, -4.21);
    for (const preset of HATCH_PRESETS) {
      const pieces = hatchPieces(presetFill(preset, { matrix: turn30 }), NO_HATCH_LIBRARY, box(0, 0, 60, 40));
      if (pieces === null || pieces === 'dense' || pieces === 'missing') throw new Error(`${preset}: sem pedaços`);
      for (const e of pieces.edges) for (const p of e.seg.line ? [e.seg.a, e.seg.b] : [e.seg.a, e.seg.c, e.seg.b]) expect(p.every(onGrid), `${preset} ${p}`).toBe(true);
    }
  });

  it('a pronta girada pela matriz sai girada', () => {
    // 90 graus: (u, v) → (−v, u). A Horizontal (barras em v = 3,5) vira barras verticais em x = −3,5 − 8k.
    const turn = M(0, 1, -1, 0, 0, 0);
    const pieces = hatchPieces(presetFill('horizontal', { matrix: turn }), NO_HATCH_LIBRARY, box(-40, 0, 0, 40));
    if (pieces === null || pieces === 'dense' || pieces === 'missing') throw new Error('sem pedaços');
    const has = sampler(pieces);
    expect(has([-3.5, 10])).toBe(true);
    expect(has([-11.5, 25.3])).toBe(true);
    expect(has([-7.5, 10])).toBe(false);
    expect(has([-3.5 + 8, 10])).toBe(false); // fora da área (x > 0 não é pedido), a conta dos pedaços não passa muito dela
    // Toda aresta fica na vertical ou na horizontal (a rotação de 90 graus não deixa inclinação).
    expect(pieces.edges.every((e) => Math.abs(e.seg.a[0] - e.seg.b[0]) < 1e-9 || Math.abs(e.seg.a[1] - e.seg.b[1]) < 1e-9)).toBe(true);
  });

  it('a cor das linhas da pronta vira a cor dos pedaços, com o alfa', () => {
    const pieces = hatchPieces(presetFill('dots', { color: '#ff000080' }), NO_HATCH_LIBRARY, AREA);
    if (pieces === null || pieces === 'dense' || pieces === 'missing') throw new Error('sem pedaços');
    const colors = new Set(pieces.edges.flatMap((e) => [e.left?.color, e.right?.color]).filter((c) => c !== undefined));
    expect([...colors]).toEqual(['#ff000080']);
  });

  it('a Dots na área do palco dá um disco de oito arestas por célula', () => {
    const pieces = hatchPieces(presetFill('dots'), NO_HATCH_LIBRARY, box(0, 0, 550, 400));
    if (pieces === null || pieces === 'dense' || pieces === 'missing') throw new Error('sem pedaços');
    // As células de 0 a 550 e de 0 a 400: a que só encosta na área também conta (a linha 50 começa em y = 400).
    expect(pieces.edges).toHaveLength(8 * 69 * 51);
  });

  it('acima do teto o pedido é denso, e abaixo dele sai o que foi pedido', () => {
    expect(HATCH_CONVERT_MAX_EDGES).toBe(300_000);
    expect(hatchPieces(presetFill('dots'), NO_HATCH_LIBRARY, box(0, 0, 8 * 400, 8 * 400))).toBe('dense');
    expect(hatchPieces(presetFill('dots'), NO_HATCH_LIBRARY, box(0, 0, 1920, 1080))).not.toBe('dense');
    expect(HATCH_MAX_TILES).toBe(4096);
  });

  it('sem inversa nada se desenha, e o símbolo que falta é missing', () => {
    expect(hatchPieces(presetFill('grid', { matrix: M(0, 0, 0, 1, 0, 0) }), NO_HATCH_LIBRARY, AREA)).toBeNull();
    expect(hatchPieces(symbolFill('sym-9'), NO_HATCH_LIBRARY, AREA)).toBe('missing');
  });
});

// ---------- A troca na forma ----------

const LOOKUP = NO_HATCH_LIBRARY;
const convert = (shape: Shape, lookup = LOOKUP) => convertHatchShape(shape, lookup);

describe('a forma com a hachura em vetor', () => {
  it('os pedaços ficam dentro da região e terminam na borda dela', () => {
    const region = box(10, 10, 50, 30);
    const { shape, report } = convert(hatchRect(region, presetFill('horizontal')));
    expect(report).toEqual({ converted: 1, tweens: 0, dense: 0 });
    const has = sampler(shape);
    for (let y = 0.05; y < 40; y += 0.31) {
      for (let x = 0.07; x < 60; x += 0.41) {
        const p: Point = [x, y];
        const inRegion = x > region.minX && x < region.maxX && y > region.minY && y < region.maxY;
        const phase = ((y % 8) + 8) % 8;
        const bar = phase > 3 && phase < 4;
        const onEdge = Math.min(Math.abs(phase - 3), Math.abs(phase - 4), Math.abs(x - region.minX), Math.abs(x - region.maxX), Math.abs(y - region.minY), Math.abs(y - region.maxY)) < 0.06;
        if (onEdge) continue;
        expect(has(p), `(${x.toFixed(2)}, ${y.toFixed(2)})`).toBe(inRegion && bar);
      }
    }
    // Nenhum pedaço passa da região.
    const b = shapeBounds(shape)!;
    expect(b.minX).toBeGreaterThanOrEqual(10 - 1e-9);
    expect(b.maxX).toBeLessThanOrEqual(50 + 1e-9);
  });

  it('o traço da forma fica inteiro por cima dos pedaços', () => {
    const stroke = { color: '#0000ff', thickness: 2 };
    const original = hatchRect(box(10, 10, 50, 30), presetFill('grid'), stroke);
    const { shape } = convert(original);
    const length = (s: Shape): number => s.edges.filter((e) => e.stroke).reduce((sum, e) => sum + Math.hypot(e.seg.b[0] - e.seg.a[0], e.seg.b[1] - e.seg.a[1]), 0);
    expect(length(shape)).toBeCloseTo(length(original), 6);
    expect(shape.edges.filter((e) => e.stroke).every((e) => e.stroke!.color === '#0000ff' && e.stroke!.thickness === 2)).toBe(true);
  });

  it('o vão entre os pedaços fica vazio, sem a amostra transparente nem hachura', () => {
    const { shape } = convert(hatchRect(box(0, 0, 40, 40), presetFill('diagonal')));
    expect(shape.edges.some((e) => e.left?.hatch || e.right?.hatch || e.left?.color === '#00000000' || e.right?.color === '#00000000')).toBe(false);
    expect(fillAt(shape, [2, 2])).toBeNull();
    expect(fillAt(shape, [4, 4.0])).not.toBeNull(); // a diagonal passa por (4, 4)
  });

  it('não muda o que recebe', () => {
    const shape = hatchRect(box(0, 0, 40, 40), presetFill('crosshatch'), { color: '#ff0000', thickness: 1 });
    const symbolItem = symbol('sym-1', rect(box(0, 0, 4, 4), { color: '#00ff00' }));
    const lookup = hatchLookupOf([symbolItem]);
    deepFreeze(shape);
    deepFreeze(symbolItem);
    expect(() => convertHatchShape(shape, lookup)).not.toThrow();
    const withSymbol = hatchRect(box(0, 0, 40, 40), symbolFill('sym-1'));
    deepFreeze(withSymbol);
    expect(() => convertHatchShape(withSymbol, lookup)).not.toThrow();
  });

  it('as formas convertidas passam pela regra de preenchimento fechado', () => {
    for (const preset of HATCH_PRESETS) {
      for (const matrix of [IDENTITY, M(0.866, 0.5, -0.5, 0.866, 3.3, 1.7)]) {
        const { shape } = convert(hatchRect(box(7.3, 5.1, 61.7, 43.9), presetFill(preset, { matrix })));
        const base = createDocument('t');
        const doc: Doc = { ...base, timelines: [{ ...base.timelines[0]!, layers: [{ ...base.timelines[0]!.layers[0]!, keyframes: [{ ...base.timelines[0]!.layers[0]!.keyframes[0]!, shape }] }] }] };
        expect(checkDocument(doc, 5), `${preset} ${matrix.a}`).toEqual([]);
        // Nenhuma aresta sem traço com o mesmo preenchimento dos dois lados.
        expect(shape.edges.filter((e) => !e.stroke && sameFill(e.left, e.right)), preset).toHaveLength(0);
      }
    }
  });
});

// ---------- A região de borda curva ----------

const TURN_30 = M(Math.cos(Math.PI / 6), Math.sin(Math.PI / 6), -Math.sin(Math.PI / 6), Math.cos(Math.PI / 6), 3.3, 1.7);
const GREEN: Fill = { color: '#00aa00' };
const RED_LINE = { color: '#ff0000', thickness: 1 };

/** Quantos laços de preenchimento não fecham: o último segmento não chega onde o primeiro começa (o SVG, o DXF e o SWF fecham cada um com uma corda reta). */
const openLoops = (shape: Shape): number => fillLoops(shape).reduce((n, f) => n + f.loops.filter((loop) => pointKey(loop.at(-1)!.b) !== pointKey(loop[0]!.a)).length, 0);
/** A área das regiões de uma cor (as casas de uma hachura entram como buracos). */
const colorArea = (shape: Shape, color: string): number => shapeFaces(shape).filter((f) => f.fill.color === color).reduce((sum, f) => sum + f.area, 0);
const asDocument = (shape: Shape): Doc => {
  const base = createDocument('t');
  return { ...base, timelines: [{ ...base.timelines[0]!, layers: [{ ...base.timelines[0]!.layers[0]!, keyframes: [{ ...base.timelines[0]!.layers[0]!.keyframes[0]!, shape }] }] }] };
};

describe('a hachura numa região de borda curva', () => {
  const OVALS = [
    { left: 12.3, top: 7.1, right: 61.9, bottom: 44.7 },
    { left: 5.5, top: 9.9, right: 48.1, bottom: 63.7 },
    { left: 20.8, top: 19.3, right: 66.4, bottom: 67.8 },
  ];

  it('o oval com cada pronta, reta ou girada, com ou sem traço, fecha todos os laços', () => {
    for (const preset of HATCH_PRESETS) {
      for (const matrix of [IDENTITY, TURN_30]) {
        for (const stroke of [null, RED_LINE]) {
          for (const r of OVALS) {
            const { shape, report } = convert(ovalShape(r, hatchFill(presetFill(preset, { matrix, color: '#0000ff' })), stroke));
            const label = `${preset} ${matrix === IDENTITY ? 'reta' : 'girada'} ${stroke ? 'com traço' : 'sem traço'} ${r.left}`;
            expect(report.converted, label).toBe(1);
            expect(openLoops(shape), label).toBe(0);
            expect(checkDocument(asDocument(shape), 5), label).toEqual([]);
            // Toda aresta sem traço separa duas pinturas diferentes.
            expect(shape.edges.filter((e) => !e.stroke && sameFill(e.left, e.right)), label).toHaveLength(0);
            // Os pedaços ficam dentro do oval.
            const b = shapeBounds(shape)!;
            expect(b.minX, label).toBeGreaterThanOrEqual(r.left - 0.05);
            expect(b.maxX, label).toBeLessThanOrEqual(r.right + 0.05);
            expect(b.minY, label).toBeGreaterThanOrEqual(r.top - 0.05);
            expect(b.maxY, label).toBeLessThanOrEqual(r.bottom + 0.05);
          }
        }
      }
    }
  });

  it('o círculo com traço por cima da região deixa o verde fechado, do mesmo tamanho, e o traço inteiro', () => {
    const circle = { left: 11.75, top: 45.15, right: 34.75, bottom: 68.15 };
    for (const preset of HATCH_PRESETS) {
      for (const matrix of [IDENTITY, TURN_30]) {
        for (const stroke of [RED_LINE, null]) {
          const drawn = mergeShapes(
            rectangleShape({ left: 10.55, top: 14.6, right: 56.8, bottom: 70.55 }, hatchFill(presetFill(preset, { matrix, color: '#0000ff' })), null),
            ovalShape(circle, GREEN, stroke),
          );
          const { shape } = convert(drawn);
          const label = `${preset} ${matrix === IDENTITY ? 'reta' : 'girada'} ${stroke ? 'com traço' : 'sem traço'}`;
          expect(openLoops(shape), label).toBe(0);
          expect(checkDocument(asDocument(shape), 5), label).toEqual([]);
          // O verde não ganha nem perde área (o corte leva as pontas à grade de twips: décimos de pixel quadrado) nem se parte.
          expect(Math.abs(colorArea(shape, GREEN.color) - colorArea(drawn, GREEN.color)), label).toBeLessThan(1);
          expect(shapeFaces(shape).filter((f) => f.fill.color === GREEN.color), label).toHaveLength(1);
          expect(shape.edges.filter((e) => !e.stroke && sameFill(e.left, e.right)), label).toHaveLength(0);
          // O traço continua todo vermelho e dá a volta no círculo.
          const lines = shape.edges.filter((e) => e.stroke);
          expect(lines.every((e) => e.stroke!.color === '#ff0000' && e.stroke!.thickness === 1), label).toBe(true);
          expect(lines.length > 0, label).toBe(stroke !== null);
        }
      }
    }
  });

  it('um quadrado de outra cor dentro do buraco da hachura fica fechado e do mesmo tamanho', () => {
    // Um quadrado verde dentro da região: as faixas da hachura cruzam as arestas dele.
    const drawn = mergeShapes(rectangleShape({ left: 10, top: 10, right: 60, bottom: 50 }, hatchFill(presetFill('diagonal', { color: '#0000ff' })), null), rectangleShape({ left: 22, top: 20, right: 40, bottom: 38 }, GREEN, null));
    const { shape } = convert(drawn);
    expect(openLoops(shape)).toBe(0);
    expect(colorArea(shape, GREEN.color)).toBeCloseTo(18 * 18, 6);
    expect(shapeFaces(shape).filter((f) => f.fill.color === GREEN.color)).toHaveLength(1);
  });
});

describe('a hachura de símbolo', () => {
  // Um quadrado verde de 3 px, e um azul de 3 px com traço preto de 1 px (a caixa sem traço, o período, é 8 × 8).
  const tile = (): SymbolItem =>
    symbol('sym-1', { edges: [...rect(box(0, 0, 3, 3), { color: '#00ff00' }).edges, ...rect(box(5, 5, 8, 8), { color: '#0000ff' }, { color: '#000000', thickness: 1 }).edges] });

  it('a hachura de um símbolo Hatch da Library vira o conteúdo do quadro 1 recortado, com os traços em preenchimento', () => {
    const lookup = hatchLookupOf([tile()]);
    const { shape, report } = convertHatchShape(hatchRect(box(0, 0, 40, 40), symbolFill('sym-1')), lookup);
    expect(report.converted).toBe(1);
    expect(shape.edges.every((e) => e.stroke === null)).toBe(true);
    for (const [cx, cy] of [[16, 24], [8, 8]] as const) {
      expect(fillAt(shape, [cx + 1.5, cy + 1.5])?.color, 'verde').toBe('#00ff00');
      expect(fillAt(shape, [cx + 6.5, cy + 6.5])?.color, 'azul').toBe('#0000ff');
      // O traço de 1 px do quadrado azul, por dentro e por fora dele, em preenchimento.
      expect(fillAt(shape, [cx + 4.7, cy + 6.5])?.color, 'traço de fora').toBe('#000000');
      expect(fillAt(shape, [cx + 5.3, cy + 6.5])?.color, 'traço de dentro').toBe('#000000');
      // Entre o verde e o azul, nada.
      expect(fillAt(shape, [cx + 3.8, cy + 3.8])).toBeNull();
    }
    // O recorte pela região tira o que passa dela (o traço do ladrilho da primeira coluna fica fora).
    expect(fillAt(shape, [-0.3, 6.5])).toBeNull();
    expect(shapeBounds(shape)!.minX).toBeGreaterThanOrEqual(0 - 1e-9);
  });

  it('o símbolo que falta vira o vermelho; vazio, ciclo e fundo demais não deixam nada', () => {
    const lost = convertHatchShape(hatchRect(box(0, 0, 20, 20), symbolFill('nao-existe')), LOOKUP);
    expect(lost.report.converted).toBe(1);
    expect(fillAt(lost.shape, [10, 10])?.color).toBe('#ff0000');
    expect(lost.shape.edges.some((e) => e.left?.hatch || e.right?.hatch)).toBe(false);
    // Vazio: o palco não desenha nada.
    const empty = symbol('sym-e', { edges: [] });
    const gone = convertHatchShape(hatchRect(box(0, 0, 20, 20), symbolFill('sym-e')), hatchLookupOf([empty]));
    expect(gone.shape.edges).toHaveLength(0);
    // Ciclo: um símbolo cuja hachura é ele mesmo desenha o que tem e nada do que está dentro de si.
    const loop = symbol('sym-c', { edges: [...rect(box(0, 0, 4, 4), { color: '#00ff00' }).edges, ...rect(box(0, 0, 4, 4), hatchFill(symbolFill('sym-c'))).edges] });
    const looped = convertHatchShape(hatchRect(box(0, 0, 20, 20), symbolFill('sym-c')), hatchLookupOf([loop]));
    expect(looped.shape.edges.some((e) => e.left?.hatch || e.right?.hatch)).toBe(false);
  });
});

describe('a hachura de símbolo com pintura presa ao ladrilho', () => {
  // Um quadrado de 8 px, o período inteiro: a divisa entre células só existe se a pintura de um lado é diferente da do outro.
  const cellOf = (paint: Fill): SymbolItem => symbol('sym-p', rect(box(0, 0, 8, 8), paint));
  const piecesOf = (paint: Fill, area: Box): Shape => {
    const out = hatchPieces(symbolFill('sym-p'), hatchLookupOf([cellOf(paint)]), area);
    if (out === null || out === 'dense' || out === 'missing') throw new Error('sem pedaços');
    return out;
  };

  it('o gradiente anda com a célula: cada coluna leva a matriz dele deslocada por c·w, e a divisa entre elas fica', () => {
    const paint = gradientFill({ ...DEFAULT_GRADIENT, matrix: M(0.005, 0, 0, 0.005, 4, 4) });
    const pieces = piecesOf(paint, box(0, 0, 24, 8));
    const at = (x: number, y: number): Fill => {
      const f = fillAt(pieces, [x, y]);
      if (!f?.gradient) throw new Error(`sem gradiente em (${x}, ${y})`);
      return f;
    };
    // O palco desenha cada ladrilho com a matriz da hachura · T(c·w, r·h): o centro do gradiente acompanha a célula (4, 12, 20 e 28).
    for (const c of [0, 1, 2, 3]) {
      const g = at(c * 8 + 4, 4).gradient!;
      expect(g.matrix.tx, `coluna ${c}`).toBeCloseTo(4 + c * 8, 6);
      expect(g.matrix.ty, `coluna ${c}`).toBeCloseTo(4, 6);
      expect(g.matrix.a, `coluna ${c}`).toBeCloseTo(0.005, 4);
    }
    // Cada célula é uma região: as divisas entre colunas não somem como as de uma tinta que continua.
    expect(edgesOnInnerBorders(pieces, 8, shapeBounds(pieces)!).length).toBeGreaterThanOrEqual(3);
    expect(new Set(pieces.edges.flatMap((e) => [e.left?.gradient?.matrix.tx, e.right?.gradient?.matrix.tx]).filter((v) => v !== undefined)).size).toBeGreaterThanOrEqual(4);
  });

  it('a região com uma pintura por célula (muitas passadas) também sai com os laços fechados', () => {
    const paint = gradientFill({ ...DEFAULT_GRADIENT, matrix: M(0.005, 0, 0, 0.005, 4, 4) });
    const { shape, report } = convertHatchShape(hatchRect(box(0, 0, 80, 80), symbolFill('sym-p')), hatchLookupOf([cellOf(paint)]));
    expect(report.converted).toBe(1);
    const centers = new Set(shape.edges.flatMap((e) => [e.left, e.right]).flatMap((f) => (f?.gradient ? [`${f.gradient.matrix.tx},${f.gradient.matrix.ty}`] : [])));
    expect(centers.size).toBeGreaterThan(24);
    expect(openLoops(shape)).toBe(0);
    expect(shape.edges.some((e) => e.left?.hatch || e.right?.hatch)).toBe(false);
  });

  it('a mesma pintura sólida continua pelas células, sem divisa', () => {
    const pieces = piecesOf({ color: '#00ff00' }, box(0, 0, 24, 8));
    expect(edgesOnInnerBorders(pieces, 8, shapeBounds(pieces)!)).toHaveLength(0);
    expect(shapeFaces(pieces)).toHaveLength(1);
  });

  it('o bitmap anda com a célula também nas linhas de baixo', () => {
    const paint: Fill = { color: '#00000000', bitmap: { mediaId: 'm-1', matrix: M(1, 0, 0, 1, 2, 3) } };
    const pieces = piecesOf(paint, box(0, 0, 16, 16));
    for (const [c, r] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
      const b = fillAt(pieces, [c * 8 + 4, r * 8 + 4])?.bitmap;
      expect(b?.matrix.tx, `(${c}, ${r})`).toBe(2 + c * 8);
      expect(b?.matrix.ty, `(${c}, ${r})`).toBe(3 + r * 8);
    }
  });
});

describe('o teto de densidade', () => {
  it('acima do teto a hachura fica como está e conta como densa', () => {
    const original = hatchRect(box(0, 0, 8 * 400, 8 * 400), presetFill('dots'));
    const { shape, report } = convert(original);
    expect(report).toEqual({ converted: 0, tweens: 0, dense: 1 });
    expect(shape).toBe(original);
  });

  it('as linhas do Output só existem para a hachura densa', () => {
    expect(hatchOutputLines('a.fla', { converted: 3, tweens: 1, dense: 0 })).toEqual([]);
    expect(hatchOutputLines('a.fla', { converted: 0, tweens: 0, dense: 1 })).toEqual(['1 hatch fill in "a.fla" had too many tiles to become shapes and stayed empty.']);
    expect(hatchOutputLines('b.swf', { converted: 0, tweens: 0, dense: 2 })).toEqual(['2 hatch fills in "b.swf" had too many tiles to become shapes and stayed empty.']);
    expect(isEmptyHatchReport(NO_HATCH_CONVERSION)).toBe(true);
    expect(isEmptyHatchReport({ converted: 0, tweens: 0, dense: 1 })).toBe(false);
  });
});

describe('o orçamento de trabalho do ladrilho de símbolo', () => {
  const PEN = { color: '#000000', thickness: 1 };
  // O orçamento esgota em cerca de meio segundo numa máquina parada, e a suíte inteira em paralelo multiplica isso por até cinco: o limite separa a conta que para da que leva de dezenas de segundos a minutos.
  const FAST_MS = 6000;
  /** `n` ovais lado a lado num ladrilho de 40 × 40, com traço de 1 px ou só preenchimento. */
  const ovals = (n: number, stroked: boolean): Shape => {
    const side = Math.ceil(Math.sqrt(n));
    const step = 38 / side;
    const edges: Edge[] = [];
    for (let i = 0; i < n; i++) {
      const [x, y] = [1 + (i % side) * step, 1 + Math.floor(i / side) * step];
      edges.push(...ovalShape({ left: x, top: y, right: x + step * 0.9, bottom: y + step * 0.9 }, stroked ? null : { color: '#cc0000' }, stroked ? PEN : null).edges);
    }
    return { edges };
  };
  /** `n` retas de traço de 1 px entre pontos sorteados (sempre os mesmos) no ladrilho de 40 × 40, mais a moldura dele. */
  const crossingLines = (n: number): Shape => {
    let seed = 7;
    const next = (): number => Math.round(((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 800) / 20;
    const edges: Edge[] = [...rect(box(0, 0, 40, 40), null, PEN).edges];
    for (let i = 0; i < n; i++) edges.push({ seg: lineSeg([next(), next()], [next(), next()]), left: null, right: null, stroke: PEN });
    return { edges };
  };
  // O menor entre o relógio e a CPU do processo: com a suíte inteira em paralelo o relógio conta a espera pelo processador e a CPU conta as linhas de apoio do motor (coleta de lixo, compilação), e
  // o que se mede aqui é a conta.
  const timed = <T,>(run: () => T): { out: T; ms: number } => {
    const [wall, cpu] = [performance.now(), process.cpuUsage()];
    const out = run();
    const used = process.cpuUsage(cpu);
    return { out, ms: Math.min(performance.now() - wall, (used.user + used.system) / 1000) };
  };

  it('seiscentas ovais com traço: o orçamento acaba, a hachura é densa e o relatório conta uma densa', () => {
    const lookup = hatchLookupOf([symbol('sym-o', ovals(600, true))]);
    const { out, ms } = timed(() => hatchPieces(symbolFill('sym-o'), lookup, box(0, 0, 80, 80)));
    expect(out).toBe('dense');
    expect(ms).toBeLessThan(FAST_MS);
    const original = hatchRect(box(0, 0, 80, 80), symbolFill('sym-o'));
    const done = timed(() => convertHatchShape(original, lookup));
    expect(done.out.report).toEqual({ converted: 0, tweens: 0, dense: 1 });
    expect(done.out.shape).toBe(original);
    expect(done.ms).toBeLessThan(FAST_MS);
    expect(hatchCellInk(symbolFill('sym-o'), lookup)).toBe('dense');
  });

  it('duzentas retas que se cruzam, com traço: o orçamento acaba em vez de minutos de tinta', () => {
    const lookup = hatchLookupOf([symbol('sym-l', crossingLines(200))]);
    const { out, ms } = timed(() => hatchPieces(symbolFill('sym-l'), lookup, box(0, 0, 40, 40)));
    expect(out).toBe('dense');
    expect(ms).toBeLessThan(FAST_MS);
  });

  it('trezentos grupos de uma oval com traço, todos no mesmo lugar, cabem no orçamento e convertem', () => {
    const edges = ovals(1, true).edges;
    const content = { ...createLayer(1).keyframes[0]!, shape: { edges: [] } as Shape, elements: Array.from({ length: 300 }, () => element({ edges })) };
    const layer = createLayer(1);
    const item: SymbolItem = { id: 'sym-g', name: 'sym-g', symbolType: 'graphic', hatch: true, timeline: { name: 'sym-g', layers: [{ ...layer, keyframes: [content] }] } };
    const { out, ms } = timed(() => hatchPieces(symbolFill('sym-g'), hatchLookupOf([item]), box(0, 0, 40, 40)));
    expect(typeof out).toBe('object');
    expect(ms).toBeLessThan(FAST_MS);
  });

  it('a hachura de dentro do ladrilho, já em pedaços, entra na conta: o traço junto com ela passa do orçamento', () => {
    // Quatro arestas e um traço no papel; com a Dots de dentro convertida são milhares de arestas sob Convert Lines to Fills.
    const inner = hatchRect(box(0, 0, 400, 400), presetFill('dots'));
    const tile = symbol('sym-n', { edges: [...inner.edges, { seg: lineSeg([0, 0], [400, 0]), left: null, right: null, stroke: PEN }] });
    const { out, ms } = timed(() => hatchPieces(symbolFill('sym-n'), hatchLookupOf([tile]), box(0, 0, 400, 400)));
    expect(out).toBe('dense');
    expect(ms).toBeLessThan(FAST_MS * 4);
  });

  it('sem traço a tinta cabe no orçamento: seiscentas ovais só de preenchimento convertem', () => {
    const lookup = hatchLookupOf([symbol('sym-f', ovals(600, false))]);
    const { out, ms } = timed(() => hatchPieces(symbolFill('sym-f'), lookup, box(0, 0, 40, 40)));
    expect(typeof out).toBe('object');
    expect(ms).toBeLessThan(FAST_MS * 4);
  });

  it('um ladrilho de poucos traços (doze ovais) cabe no orçamento e converte', () => {
    const lookup = hatchLookupOf([symbol('sym-s', ovals(12, true))]);
    const out = hatchPieces(symbolFill('sym-s'), lookup, box(0, 0, 80, 80));
    expect(out).not.toBe('dense');
    expect(typeof out).toBe('object');
    expect(convertHatchShape(hatchRect(box(0, 0, 80, 80), symbolFill('sym-s')), lookup).report).toEqual({ converted: 1, tweens: 0, dense: 0 });
  });

  // Os casos abaixo não se tocam nem se cruzam como os de cima: cada traço é solto, ou cada barra é um grupo. A conta de antes só via os pares que se tocam e as arestas de entrada.
  const FINE = { color: '#000000', thickness: 0.1 };
  /** Um ladrilho de 400 × 400 com a moldura cinza e `n` retas de 0,1 px de ponta a ponta, uma a cada 400 / n px a partir de `from`. */
  const looseLines = (n: number, from = 0.5): Shape => ({
    edges: [...rect(box(0, 0, 400, 400), { color: '#cccccc' }).edges, ...Array.from({ length: n }, (_, i): Edge => {
      const y = from + (i * (400 - 2 * from)) / n;
      return { seg: lineSeg([0, y], [400, y]), left: null, right: null, stroke: FINE };
    })],
  });
  /** `n` traços curtos soltos, em grade, no ladrilho de 400 × 400. */
  const shortStrokes = (n: number): Shape => {
    const side = Math.ceil(Math.sqrt(n));
    const step = 400 / side;
    return {
      edges: [...rect(box(0, 0, 400, 400), { color: '#cccccc' }).edges, ...Array.from({ length: n }, (_, i): Edge => {
        const [x, y] = [(i % side) * step + 1, Math.floor(i / side) * step + step / 2];
        return { seg: lineSeg([x, y], [x + step * 0.6, y]), left: null, right: null, stroke: FINE };
      })],
    };
  };
  const tileOf = (id: string, shape: Shape, elements: FrameElement[] = []): SymbolItem => {
    const layer = createLayer(1);
    return { id, name: id, symbolType: 'graphic', hatch: true, timeline: { name: id, layers: [{ ...layer, keyframes: [{ ...layer.keyframes[0]!, shape, elements }] }] } };
  };
  /** `n` barras de cores diferentes que se cruzam num ladrilho de 40 × 40 (metade horizontais, metade verticais), uma por grupo. */
  const crossingBars = (n: number): FrameElement[] => {
    const half = n / 2;
    const step = 40 / half;
    const hex = (v: number): string => (v % 200 + 20).toString(16).padStart(2, '0');
    return Array.from({ length: n }, (_, k): FrameElement => {
      const i = k >> 1;
      const [left, top, right, bottom] = k % 2 === 0 ? [0, i * step, 40, i * step + step / 2] : [i * step, 0, i * step + step / 2, 40];
      return element(rect(box(left, top, right, bottom), { color: k % 2 === 0 ? `#${hex(i * 37 + 11)}0000` : `#00${hex(i * 53 + 7)}00` }));
    });
  };
  /** O mesmo, mas as barras horizontais fundidas numa forma só e as verticais em outra: duas fusões grandes que se cruzam, num passo. */
  const barsInTwoGroups = (n: number): FrameElement[] => {
    const bars = crossingBars(n);
    const [horizontal, vertical] = [0, 1].map((side) => bars.filter((_, k) => k % 2 === side).reduce((merged, bar) => mergeShapes(merged, bar.shape), { edges: [] } as Shape));
    return [element(horizontal!), element(vertical!)];
  };
  const SLOW_MS = FAST_MS * 3;

  it('setecentas retas soltas de 0,1 px: o orçamento acaba e a hachura sai densa em pouco tempo', () => {
    const lookup = hatchLookupOf([tileOf('sym-r', looseLines(700))]);
    const { out, ms } = timed(() => hatchPieces(symbolFill('sym-r'), lookup, box(0, 0, 400, 400)));
    expect(out).toBe('dense');
    expect(ms).toBeLessThan(FAST_MS);
  });

  it('setecentos traços curtos soltos em grade: o orçamento acaba e a hachura sai densa', () => {
    const lookup = hatchLookupOf([tileOf('sym-c', shortStrokes(700))]);
    const { out, ms } = timed(() => hatchPieces(symbolFill('sym-c'), lookup, box(0, 0, 400, 400)));
    expect(out).toBe('dense');
    expect(ms).toBeLessThan(FAST_MS);
  });

  it('o traço que passa da borda nos dois eixos multiplica o preenchimento pelas cópias da trama: 60 retas esgotam o orçamento, 20 convertem', () => {
    // A reta de cima passa 0,05 px da moldura para cima e as pontas passam dos lados: nove cópias, e cada reta vira cerca de doze arestas de preenchimento.
    const heavy = hatchLookupOf([tileOf('sym-w', looseLines(60, 0))]);
    const { out, ms } = timed(() => hatchPieces(symbolFill('sym-w'), heavy, box(0, 0, 400, 400)));
    expect(out).toBe('dense');
    expect(ms).toBeLessThan(FAST_MS);
    const light = hatchLookupOf([tileOf('sym-v', looseLines(20, 0))]);
    expect(typeof hatchPieces(symbolFill('sym-v'), light, box(0, 0, 400, 400))).toBe('object');
  });

  it('trezentas e vinte barras sobrepostas sem traço, cada uma um grupo: densa em pouco tempo', () => {
    const lookup = hatchLookupOf([tileOf('sym-b', { edges: [] }, crossingBars(320))]);
    const { out, ms } = timed(() => hatchPieces(symbolFill('sym-b'), lookup, box(0, 0, 40, 40)));
    expect(out).toBe('dense');
    expect(ms).toBeLessThan(FAST_MS);
    const original = hatchRect(box(0, 0, 80, 80), symbolFill('sym-b'));
    expect(convertHatchShape(original, lookup).report).toEqual({ converted: 0, tweens: 0, dense: 1 });
    expect(convertHatchShape(original, lookup).shape).toBe(original);
  });

  it('dois grupos de oitenta barras que se cruzam (a explosão vem numa fusão só): densa em pouco tempo', () => {
    const lookup = hatchLookupOf([tileOf('sym-t', { edges: [] }, barsInTwoGroups(160))]);
    const { out, ms } = timed(() => hatchPieces(symbolFill('sym-t'), lookup, box(0, 0, 40, 40)));
    expect(out).toBe('dense');
    expect(ms).toBeLessThan(FAST_MS);
  });

  it('o que cruza pouco converte: quarenta barras em grupos e dois grupos de dezesseis barras', () => {
    const few = hatchLookupOf([tileOf('sym-q', { edges: [] }, crossingBars(40))]);
    const grouped = hatchLookupOf([tileOf('sym-p', { edges: [] }, barsInTwoGroups(32))]);
    for (const [id, lookup] of [['sym-q', few], ['sym-p', grouped]] as const) {
      const { out, ms } = timed(() => hatchPieces(symbolFill(id), lookup, box(0, 0, 40, 40)));
      expect(typeof out, id).toBe('object');
      expect(ms, id).toBeLessThan(SLOW_MS);
    }
  });

  it('cem retas finas cortadas por vinte barras de grupo no achatamento: densa em pouco tempo', () => {
    const bars = Array.from({ length: 20 }, (_, i) => element(rect(box(i * 20, 0, i * 20 + 5, 400), { color: `#${(i * 20 + 40).toString(16)}0000` })));
    const lookup = hatchLookupOf([tileOf('sym-k', looseLines(100), bars)]);
    const { out, ms } = timed(() => hatchPieces(symbolFill('sym-k'), lookup, box(0, 0, 400, 400)));
    expect(out).toBe('dense');
    expect(ms).toBeLessThan(FAST_MS);
  });

  it('uma aresta Dotted de ponta a ponta do ladrilho de 400 px: densa em pouco tempo', () => {
    const dotted = { color: '#000000', thickness: 0.2, pattern: { kind: 'dotted' as const, space: 0.1 } };
    for (const width of [400, 1600]) {
      const shape: Shape = { edges: [...rect(box(0, 0, width, 400), { color: '#cccccc' }).edges, { seg: lineSeg([0, 200], [width, 200]), left: null, right: null, stroke: dotted }] };
      const lookup = hatchLookupOf([tileOf('sym-d', shape)]);
      const { out, ms } = timed(() => hatchPieces(symbolFill('sym-d'), lookup, box(0, 0, width, 400)));
      expect(out, `largura ${width}`).toBe('dense');
      expect(ms, `largura ${width}`).toBeLessThan(FAST_MS);
    }
  });

  it('uma faixa de quatro arestas sobre cinco mil barras finas de uma forma só: densa em pouco tempo', () => {
    // As barras entram aresta a aresta, sem mergeShapes (que levaria o mesmo tempo para montar): o custo medido é o da tinta.
    const slats: Shape = { edges: Array.from({ length: 5000 }, (_, i) => rect(box(0, i * 0.08, 400, i * 0.08 + 0.05), { color: '#cc0000' }).edges).flat() };
    const lookup = hatchLookupOf([tileOf('sym-f5', slats, [element(rect(box(0, 100, 400, 300), { color: '#0000cc' }))])]);
    const { out, ms } = timed(() => hatchPieces(symbolFill('sym-f5'), lookup, box(0, 0, 400, 400)));
    expect(out).toBe('dense');
    expect(ms).toBeLessThan(FAST_MS);
  });

  it('dois grupos de mil e quinhentos retângulos de 40 × 0,05 px empilhados e intercalados: densa em pouco tempo', () => {
    const stack = (offset: number, color: string): FrameElement =>
      element({ edges: Array.from({ length: 1500 }, (_, i) => rect(box(0, i * 0.1 + offset, 40, i * 0.1 + offset + 0.05), { color }).edges).flat() });
    const lookup = hatchLookupOf([tileOf('sym-s2', { edges: [] }, [stack(0, '#cc0000'), stack(0.05, '#0000cc')])]);
    const { out, ms } = timed(() => hatchPieces(symbolFill('sym-s2'), lookup, box(0, 0, 40, 150)));
    expect(out).toBe('dense');
    expect(ms).toBeLessThan(FAST_MS);
  });

  it('o mosaico de cento e cinquenta retângulos de cores diferentes com moldura de 1 px converte', () => {
    const cells = Array.from({ length: 150 }, (_, i) => {
      const [x, y] = [(i % 15) * 10, Math.floor(i / 15) * 10];
      return rect(box(x, y, x + 10, y + 10), { color: `#${(i * 1700 + 0x101010).toString(16).padStart(6, '0')}` }).edges;
    }).flat();
    const lookup = hatchLookupOf([tileOf('sym-m', { edges: [...cells, ...rect(box(0, 0, 150, 100), null, PEN).edges] })]);
    const { out, ms } = timed(() => hatchPieces(symbolFill('sym-m'), lookup, box(0, 0, 150, 100)));
    if (typeof out !== 'object' || out === null) throw new Error('o mosaico não converteu');
    expect(new Set(out.edges.flatMap((e) => [e.left?.color, e.right?.color]).filter((c) => c !== undefined)).size).toBeGreaterThanOrEqual(150);
    expect(ms).toBeLessThan(FAST_MS);
  });

  it('depois de uma hachura densa a forma volta a mesma e a seguinte começa com orçamento novo', () => {
    const lookup = hatchLookupOf([tileOf('sym-x', looseLines(700)), tileOf('sym-y', looseLines(20, 0))]);
    const dense = hatchRect(box(0, 0, 400, 400), symbolFill('sym-x'));
    const first = convertHatchShape(dense, lookup);
    expect(first.report).toEqual({ converted: 0, tweens: 0, dense: 1 });
    expect(first.shape).toBe(dense);
    // Nenhum medidor sobra: um de fora, folgado, mede o gasto só da conta seguinte.
    const next = withWorkBudget(Infinity, () => convertHatchShape(hatchRect(box(0, 0, 400, 400), symbolFill('sym-y')), lookup));
    expect(next.done).toBe(true);
    if (next.done) expect(next.value.report).toEqual({ converted: 1, tweens: 0, dense: 0 });
    expect(next.spent).toBeLessThan(HATCH_TILE_WORK_BUDGET);
  });

  it('a mesma hachura densa em duas formas: a tinta se faz uma vez e as duas contam como densas', () => {
    const doc = docOf([layerWith([keyframe(0, 1, hatchRect(box(0, 0, 400, 400), symbolFill('sym-r')), { elements: [element(hatchRect(box(0, 0, 200, 200), symbolFill('sym-r')))] })])], [tileOf('sym-r', looseLines(700))]);
    const first = timed(() => convertHatchDocument(doc));
    expect(first.out.report.dense).toBe(2);
    // Outra forma com a mesma hachura no mesmo documento de símbolo: a tinta vem do memo.
    const again = timed(() => hatchPieces(symbolFill('sym-r'), hatchLookupOf(doc.library!), box(0, 0, 400, 400)));
    expect(again.out).toBe('dense');
    expect(again.ms).toBeLessThan(20);
  });

  it('o símbolo que falta vira o vermelho sem gastar orçamento', () => {
    const run = withWorkBudget(Infinity, () => hatchPieces(symbolFill('nao-existe'), LOOKUP, box(0, 0, 20, 20)));
    expect(run).toEqual({ done: true, value: 'missing', spent: 0 });
  });

  it('a hachura de dentro já calculada cobra da de fora o mesmo custo de quando é calculada', () => {
    const PEN2 = { color: '#000000', thickness: 1 };
    const inner = (): SymbolItem => tileOf('sym-in', { edges: ovalShape({ left: 1, top: 1, right: 7, bottom: 7 }, { color: '#cc0000' }, PEN2).edges });
    const outer = (): SymbolItem => tileOf('sym-out', hatchRect(box(0, 0, 40, 40), symbolFill('sym-in')));
    const area = box(0, 0, 80, 80);
    const cold = hatchLookupOf([outer(), inner()]);
    const a = withWorkBudget(Infinity, () => hatchPieces(symbolFill('sym-out'), cold, area));
    const warm = hatchLookupOf([outer(), inner()]);
    // A de dentro entra na pilha da de fora ('sym-out'): é a chave do memo dela.
    const warmUp = withWorkBudget(Infinity, () => hatchCellInk(symbolFill('sym-in'), warm, ['sym-out']));
    expect(warmUp.spent).toBeGreaterThan(0);
    const b = withWorkBudget(Infinity, () => hatchPieces(symbolFill('sym-out'), warm, area));
    expect(a.done && b.done).toBe(true);
    expect(b.spent).toBe(a.spent);
    if (a.done && b.done) expect(JSON.stringify(b.value)).toBe(JSON.stringify(a.value));
  });
});

// ---------- O documento e a fonte ----------

const layerWith = (keyframes: Keyframe[], over: Partial<Layer> = {}): Layer => ({ ...createLayer(1), keyframes, ...over });
const keyframe = (start: number, duration: number, shape: Shape, over: Partial<Keyframe> = {}): Keyframe => ({ start, duration, tween: 'none', shape, elements: [], ...over });
const docOf = (layers: Layer[], library?: SymbolItem[]): Doc => {
  const base = createDocument('t');
  return { ...base, timelines: [{ ...base.timelines[0]!, layers }], ...(library ? { library } : {}) };
};
const hasHatch = (s: Shape): boolean => s.edges.some((e) => e.left?.hatch || e.right?.hatch);
const element = (shape: Shape, over: Partial<FrameElement> = {}): FrameElement => ({ kind: 'group', shape, elements: [], ...over });

describe('o documento convertido', () => {
  const grid = (b: Box = box(0, 0, 40, 40)) => hatchRect(b, presetFill('grid'));

  it('documento sem hachura volta o mesmo objeto', () => {
    const doc = docOf([layerWith([keyframe(0, 1, rect(box(0, 0, 10, 10), { color: '#ff0000' }))])]);
    const done = convertHatchDocument(doc);
    expect(done.doc).toBe(doc);
    expect(done.report).toBe(NO_HATCH_CONVERSION);
    expect(convertHatchDocument(doc, 'symbol').doc).toBe(doc);
  });

  it('o Shape Tween com hachura vira um keyframe por quadro, cada um convertido', () => {
    const from = keyframe(0, 4, grid(), { tween: 'shape', ease: 20 });
    const to = keyframe(4, 1, hatchRect(box(20, 0, 60, 40), presetFill('grid')));
    const doc = docOf([layerWith([from, to])]);
    const { doc: out, report } = convertHatchDocument(doc);
    expect(report.tweens).toBe(1);
    const frames = out.timelines[0]!.layers[0]!.keyframes;
    // Cinco quadros, cinco keyframes de um quadro, nenhum com tween e nenhum com hachura.
    expect(frames.map((k) => [k.start, k.duration, k.tween])).toEqual([[0, 1, 'none'], [1, 1, 'none'], [2, 1, 'none'], [3, 1, 'none'], [4, 1, 'none']]);
    expect(frames.every((k) => !hasHatch(k.shape))).toBe(true);
    expect(frames[2]!.shape.edges.length).toBeGreaterThan(0);
    expect(frames[0]!.ease).toBeUndefined();
    // O quadro do meio está entre os dois: a região vai de [0, 40] a [20, 60].
    const b = shapeBounds(frames[2]!.shape)!;
    expect(b.minX).toBeGreaterThan(0);
    expect(b.minX).toBeLessThan(20);
  });

  it('a hachura de camada de máscara fica como está', () => {
    const maskShape = grid();
    const doc = docOf([layerWith([keyframe(0, 1, maskShape)], { layerType: 'mask' })]);
    const { doc: out, report } = convertHatchDocument(doc);
    expect(out).toBe(doc);
    expect(report).toBe(NO_HATCH_CONVERSION);
    expect(out.timelines[0]!.layers[0]!.keyframes[0]!.shape).toBe(maskShape);
  });

  it('grupos, Drawing Objects e símbolos da Library também convertem', () => {
    const inner = element(grid(), { drawingObject: true });
    const outer = element(rect(box(0, 0, 5, 5), { color: '#ff0000' }), { elements: [inner] });
    const item = symbol('sym-2', grid());
    const doc = docOf([layerWith([keyframe(0, 1, rect(box(0, 0, 5, 5), null), { elements: [outer] })])], [item]);
    const { doc: out, report } = convertHatchDocument(doc);
    expect(report.converted).toBe(2);
    const k = out.timelines[0]!.layers[0]!.keyframes[0]!;
    expect(hasHatch(k.elements[0]!.elements[0]!.shape)).toBe(false);
    expect(k.elements[0]!.elements[0]!.drawingObject).toBe(true);
    expect(hasHatch(out.library![0]!.timeline.layers[0]!.keyframes[0]!.shape)).toBe(false);
    // O que não tem hachura continua o mesmo objeto.
    expect(k.elements[0]!.shape).toBe(outer.shape);
  });

  it('o escopo de símbolo deixa as prontas', () => {
    const item = symbol('sym-1', rect(box(0, 0, 4, 4), { color: '#00ff00' }));
    const withBoth = { ...hatchRect(box(0, 0, 40, 40), presetFill('grid')), edges: [...hatchRect(box(0, 0, 40, 40), presetFill('grid')).edges, ...hatchRect(box(100, 0, 140, 40), symbolFill('sym-1')).edges] };
    const doc = docOf([layerWith([keyframe(0, 1, withBoth)])], [item]);
    const all = convertHatchDocument(doc, 'all');
    expect(all.doc.timelines[0]!.layers[0]!.keyframes[0]!.shape.edges.some((e) => e.left?.hatch || e.right?.hatch)).toBe(false);
    const only = convertHatchDocument(doc, 'symbol');
    const shape = only.doc.timelines[0]!.layers[0]!.keyframes[0]!.shape;
    const sources = shape.edges.flatMap((e) => [e.left?.hatch?.source, e.right?.hatch?.source]).filter((x) => x !== undefined);
    expect(sources.some((x) => 'preset' in x)).toBe(true);
    expect(sources.some((x) => 'symbolId' in x)).toBe(false);
    // Sem hachura de símbolo, o escopo de símbolo é o mesmo documento.
    const presetsOnly = docOf([layerWith([keyframe(0, 1, grid())])]);
    expect(convertHatchDocument(presetsOnly, 'symbol').doc).toBe(presetsOnly);
  });

  it('não muda o documento que recebe e o resultado fica no memo', () => {
    const doc = docOf([layerWith([keyframe(0, 1, grid())])]);
    deepFreeze(doc);
    const a = convertHatchDocument(doc);
    expect(convertHatchDocument(doc)).toBe(a);
    expect(a.doc).not.toBe(doc);
    expect(hasHatch(doc.timelines[0]!.layers[0]!.keyframes[0]!.shape)).toBe(true);
  });
});

describe('a fonte da exportação convertida', () => {
  it('a fonte sem hachura volta a mesma, e a com hachura leva a timeline e a Library convertidas', () => {
    const clean = docOf([layerWith([keyframe(0, 1, rect(box(0, 0, 10, 10), { color: '#ff0000' }))])]);
    const source = exportSource(clean, null, 0);
    expect(convertHatchSource(source).source).toBe(source);
    expect(convertHatchSource(source).report).toBe(NO_HATCH_CONVERSION);
    const item = symbol('sym-2', hatchRect(box(0, 0, 40, 40), presetFill('grid')));
    const doc = docOf([layerWith([keyframe(0, 1, hatchRect(box(0, 0, 40, 40), presetFill('grid')))])], [item]);
    const { source: out, report } = convertHatchSource(exportSource(doc, null, 3));
    expect(report.converted).toBe(2);
    expect(out.frame).toBe(3);
    expect(hasHatch(out.timeline.layers[0]!.keyframes[0]!.shape)).toBe(false);
    expect(hasHatch(out.library[0]!.timeline.layers[0]!.keyframes[0]!.shape)).toBe(false);
  });

  it('o documento sem Library converte uma vez, qualquer que seja o quadro pedido', () => {
    const doc = docOf([layerWith([keyframe(0, 1, hatchRect(box(0, 0, 40, 40), presetFill('grid'))), keyframe(1, 1, hatchRect(box(0, 0, 40, 40), presetFill('dots')))])]);
    // Cada fonte traz um `[]` novo, e a conversão não pode refazer tudo por isso.
    const [a, b] = [exportSource(doc, null, 0), exportSource(doc, null, 1)];
    expect(a.library).not.toBe(b.library);
    const first = convertHatchSource(a);
    const second = convertHatchSource(b);
    expect(second.source.timeline).toBe(first.source.timeline);
    expect(first.source.timeline).not.toBe(a.timeline);
    expect(first.report.converted).toBe(2);
    expect(hasHatch(first.source.timeline.layers[0]!.keyframes[0]!.shape)).toBe(false);
    expect(second.source.frame).toBe(1);
    expect(second.source.library).toBe(b.library);
  });
});
