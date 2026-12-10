// Ragged, Stipple e Hatched: as marcas de cada cadeia, a semente, a largura e o lote.
import { describe, expect, it } from 'vitest';
import type { Matrix } from './affine';
import type { FrameContent, GroupElement } from './document';
import { placedElement } from './group';
import { chainSeed, MAX_ROUGH_MARKS, roughLineWidth, roughMarks, roughPaint, roughPaintsOf, seededRandom, type RoughMarks } from './roughStroke';
import { ROUGH_DEFAULTS, type HatchedParams, type RaggedParams, type StippleParams } from './roughParams';
import { lineShape, mergeShapes, rectangleShape, translateShape, type Shape, type Stroke } from './shape';
import { strokeBatches, strokeChains } from './strokePaint';

const ragged = (over: Partial<RaggedParams> = {}, thickness = 4): Stroke => ({ color: '#000000', thickness, pattern: { kind: 'ragged', ...ROUGH_DEFAULTS.ragged, ...over } });
const stipple = (over: Partial<StippleParams> = {}, thickness = 4): Stroke => ({ color: '#000000', thickness, pattern: { kind: 'stipple', ...ROUGH_DEFAULTS.stipple, ...over } });
const hatched = (over: Partial<HatchedParams> = {}, thickness = 4): Stroke => ({ color: '#000000', thickness, pattern: { kind: 'hatched', ...ROUGH_DEFAULTS.hatched, ...over } });
const marksOf = (shape: Shape, toLocal?: Matrix): RoughMarks => {
  const chain = strokeChains(shape)[0]!;
  return roughMarks(chain, chain.edges[0]!.stroke!, toLocal);
};
const line = (x0: number, y0: number, x1: number, y1: number, s: Stroke) => lineShape([x0, y0], [x1, y1], s);
const rect = (l: number, t: number, r: number, b: number, s: Stroke) => rectangleShape({ left: l, top: t, right: r, bottom: b }, null, s);
const group = (shape: Shape, matrix: Matrix, extra: Partial<GroupElement> = {}): GroupElement => ({ kind: 'group', shape, elements: [], matrix, ...extra });
const scale2: Matrix = { a: 2, b: 0, c: 0, d: 2, tx: 0, ty: 0 };

describe('roughStroke: semente e marcas determinísticas', () => {
  it('seededRandom e chainSeed são determinísticos', () => {
    const a = seededRandom(7);
    const b = seededRandom(7);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
    expect(seededRandom(8)()).not.toBe(seededRandom(7)());
    const segs = strokeChains(line(0, 0, 100, 0, ragged()))[0]!.edges.map((e) => e.seg);
    expect(chainSeed(segs)).toBe(chainSeed(segs));
    expect(chainSeed(segs)).not.toBe(chainSeed([...segs].map((s) => ({ ...s, b: [s.b[0] + 1, s.b[1]] as const }))));
  });

  it('o mesmo traço dá as mesmas marcas (duas chamadas, cópia da forma, forma fundida com outra longe)', () => {
    for (const stroke of [ragged(), stipple(), hatched({ jiggle: 'wild', rotate: 'free', length: 'random' })]) {
      const shape = line(10, 20, 310, 20, stroke);
      const first = marksOf(shape);
      expect(marksOf(shape)).toEqual(first);
      expect(marksOf({ edges: [...shape.edges] })).toEqual(first);
      const merged = mergeShapes(shape, line(10, 200, 310, 260, { ...stroke, color: '#ff0000' }));
      const chain = strokeChains(merged).find((c) => c.edges[0]!.stroke!.color === '#000000')!;
      expect(roughMarks(chain, chain.edges[0]!.stroke!)).toEqual(first);
    }
  });

  it('deslocado 100 px ou ao contrário dá outras marcas; movido de volta, as mesmas', () => {
    for (const stroke of [ragged(), stipple()]) {
      const here = marksOf(line(10, 20, 310, 20, stroke));
      const shifted = marksOf(line(110, 20, 410, 20, stroke));
      const reversed = marksOf(line(310, 20, 10, 20, stroke));
      const shape = (m: RoughMarks) => JSON.stringify([m.lines, m.discs]);
      expect(shape(shifted)).not.toBe(shape(here));
      expect(shape(reversed)).not.toBe(shape(here));
      const back = translateShape(line(110, 20, 410, 20, stroke), -100, 0);
      expect(shape(marksOf(back))).toBe(shape(here));
    }
  });

  it('Hatched de fábrica é igual em qualquer lugar (translação)', () => {
    const a = marksOf(line(10, 20, 310, 20, hatched()));
    const b = marksOf(line(110, 20, 410, 20, hatched()));
    expect(b.lines.length).toBe(a.lines.length);
    b.lines.forEach((l, i) => l.points.forEach((p, k) => {
      expect(p[0] - 100).toBeCloseTo(a.lines[i]!.points[k]![0], 6);
      expect(p[1]).toBeCloseTo(a.lines[i]!.points[k]![1], 6);
    }));
  });

  it('marcas não dependem do pixel; Ragged de 1 px fica com 1 pixel de tela a 50% e Hatched Hairline com 1 pixel de tela a 200% e a 50%', () => {
    const r = ragged({}, 1);
    const h = hatched({}, 4);
    const shapeR = line(10, 20, 310, 20, r);
    const shapeH = line(10, 20, 310, 20, h);
    for (const pixel of [1, 0.5, 2]) {
      const batchR = strokeBatches(shapeR)[0]!;
      const batchH = strokeBatches(shapeH)[0]!;
      expect(roughPaint(shapeR, batchR, pixel).lines).toEqual(roughPaint(shapeR, batchR, 1).lines);
      // `pixel` = 1 / zoom: a 200% o Ragged de 1 px é 1 px do documento (2 de tela); a 50% sobe para 1 pixel de tela (2 do documento).
      expect(roughPaint(shapeR, batchR, pixel).lineWidth).toBeCloseTo(Math.max(1, pixel), 1);
      // O Hairline do Hatched é 1 pixel de tela em qualquer zoom.
      expect(roughPaint(shapeH, batchH, pixel).lineWidth).toBeCloseTo(pixel, 1);
    }
  });

  it('um RoughPaint por lote (alfa sem escurecer): cantos do mesmo estilo ficam num lote só', () => {
    const shape = rect(10, 10, 110, 60, { ...ragged(), color: '#00000080' });
    expect(roughPaintsOf({ shape, elements: [] }, 1)).toHaveLength(1);
    const two = mergeShapes(shape, line(200, 10, 300, 10, ragged()));
    expect(roughPaintsOf({ shape: two, elements: [] }, 1)).toHaveLength(2);
    // Traço Solid não entra.
    expect(roughPaintsOf({ shape: line(0, 0, 50, 0, { color: '#000000', thickness: 2 }), elements: [] }, 1)).toEqual([]);
  });
});

describe('roughStroke: grupo, Drawing Object e instância', () => {
  const content = (g: GroupElement): FrameContent => ({ shape: { edges: [] }, elements: [g] });
  const width = (g: GroupElement) => roughPaintsOf(content(g), 1)[0]!.lineWidth;

  it('grupo 2×: onda e tracinhos transformados, largura das linhas igual; Stipple com os pontos transformados', () => {
    const base = rect(-50, -30, 50, 30, hatched({ space: 'very-distant' }, 4));
    const plain = roughPaintsOf({ shape: base, elements: [] }, 1)[0]!;
    const scaled = roughPaintsOf(content(group(base, scale2)), 1)[0]!;
    // O padrão é medido nas coordenadas do conteúdo e transformado: o mesmo número de tracinhos, com espaçamento e comprimento dobrados, e a largura igual.
    expect(Math.abs(scaled.lines.length - plain.lines.length)).toBeLessThanOrEqual(1);
    const len = (l: { points: readonly (readonly [number, number])[] }) => Math.hypot(l.points[l.points.length - 1]![0] - l.points[0]![0], l.points[l.points.length - 1]![1] - l.points[0]![1]);
    expect(len(scaled.lines[0]!)).toBeCloseTo(2 * len(plain.lines[0]!), 3);
    expect(scaled.lineWidth).toBeCloseTo(plain.lineWidth, 6);
    const dots = rect(-50, -30, 50, 30, stipple({}, 4));
    const stippled = roughPaintsOf(content(group(dots, scale2, { drawingObject: true })), 1)[0]!;
    expect(stippled.linear).toEqual([2, 0, 0, 2]);
    expect(stippled.discs.length).toBeGreaterThan(0);
  });

  it('instância 2×: largura × fator Normal também com Scale None', () => {
    const g = (stroke: Stroke) => group(rect(-50, -30, 50, 30, stroke), scale2, { instance: { symbolId: 's', type: 'graphic' } });
    const normal = width(g(ragged({}, 4)));
    expect(normal).toBeCloseTo(8, 6);
    expect(width(g({ ...ragged({}, 4), scale: 'none' }))).toBeCloseTo(normal, 6);
    // Grupo comum não engrossa.
    expect(width(group(rect(-50, -30, 50, 30, ragged({}, 4)), scale2))).toBeCloseTo(4, 6);
    // roughLineWidth é a mesma conta.
    const placed = placedElement(g(ragged({}, 4)));
    expect(roughLineWidth(ragged({}, 4), undefined, 1)).toBe(4);
    expect(placed.shape.edges.length).toBeGreaterThan(0);
  });

  it('Hairline e espessura 0,1 dão linha de 1 pixel de tela (Ragged e Hatched)', () => {
    expect(roughLineWidth(ragged({}, 0.05), undefined, 1)).toBe(1);
    expect(roughLineWidth(ragged({}, 0.05), undefined, 0.5)).toBe(0.5);
    expect(roughLineWidth(stipple(), undefined, 1)).toBe(0);
    expect(roughLineWidth(hatched({ hatchThickness: 'hairline' }, 10), undefined, 0.5)).toBeCloseTo(0.5, 1);
    // Thick: ~1,4 px com 10 px de espessura (rsh-measures: ink 4,13 contra 2,56); com 4 px cai no mínimo de 1 pixel.
    expect(roughLineWidth(hatched({ hatchThickness: 'thick' }, 10), undefined, 1)).toBeCloseTo(1.43, 6);
    expect(roughLineWidth(hatched({ hatchThickness: 'thick' }, 4), undefined, 1)).toBe(1);
  });
});

describe('roughStroke: bordas', () => {
  it('MAX_ROUGH_MARKS segura uma reta de 100 000 px com Hatched Very Close', () => {
    const m = marksOf(line(0, 0, 100000, 0, hatched({ space: 'very-close' }, 4)));
    expect(m.lines.length).toBeLessThanOrEqual(MAX_ROUGH_MARKS);
    expect(m.lines.length).toBeGreaterThan(1000);
  });

  it('Ragged com Sharp corners passa pelos cantos e usa junção em ponta', () => {
    const sharp: Stroke = { ...ragged({ waveHeight: 'wild' }, 4), sharpCorners: true };
    const shape = rect(10, 10, 110, 60, sharp);
    const paint = roughPaintsOf({ shape, elements: [] }, 1)[0]!;
    expect(paint.join).toBe('miter');
    const corners: [number, number][] = [[10, 10], [110, 10], [110, 60], [10, 60]];
    for (const c of corners) {
      const near = paint.lines.some((l) => l.points.some((p) => Math.hypot(p[0] - c[0], p[1] - c[1]) < 1.5));
      expect(near, `canto ${c}`).toBe(true);
    }
    expect(roughPaintsOf({ shape: rect(10, 10, 110, 60, ragged({ waveHeight: 'wild' }, 4)), elements: [] }, 1)[0]!.join).toBe('round');
  });

  it('Hatched com Sharp corners recomeça o espaçamento em cada aresta', () => {
    const h = hatched({}, 4);
    const sharpStroke: Stroke = { ...h, sharpCorners: true };
    const withSharp = marksOf(rect(0, 0, 102, 50, sharpStroke));
    // Cada lado começa com um tracinho no canto (4 lados, 4 cantos de partida).
    const corners: [number, number][] = [[0, 0], [102, 0], [102, 50], [0, 50]];
    const starts = withSharp.lines.filter((l) => corners.some((c) => Math.hypot(l.points[1]![0] - c[0], l.points[1]![1] - c[1]) < 0.3 || Math.hypot(l.points[0]![0] - c[0], l.points[0]![1] - c[1]) < 2.2));
    expect(starts.length).toBeGreaterThanOrEqual(4);
    // 102 não é múltiplo de 4: sem Sharp corners o lado de baixo não recomeça no canto.
    const plain = marksOf(rect(0, 0, 102, 50, h));
    expect(plain.lines.length).not.toBe(withSharp.lines.length);
  });

  it('traço mais curto que o espaçamento: Hatched com um tracinho, Ragged com um pedaço', () => {
    expect(marksOf(line(0, 0, 3, 0, hatched())).lines).toHaveLength(1);
    const r = marksOf(line(0, 0, 2, 0, ragged({ pattern: 'simple' }, 4)));
    expect(r.lines).toHaveLength(1);
  });

  it('Stipple e Hatched marcam a aresta de onde saíram', () => {
    const shape = rect(0, 0, 100, 50, stipple());
    const m = marksOf(shape);
    expect(m.discs.length).toBeGreaterThan(10);
    for (const d of m.discs) expect(d.edge).toBeGreaterThanOrEqual(0);
    const h = marksOf(rect(0, 0, 100, 50, hatched()));
    for (const l of h.lines) expect(l.edges.length).toBeGreaterThan(0);
  });
});
