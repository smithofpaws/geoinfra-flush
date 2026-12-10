import { describe, expect, it } from 'vitest';
import {
  DEFAULT_OVAL_OPTIONS,
  OVAL_FIELDS,
  OVAL_FIELD_LABELS,
  OVAL_OPTIONS_TOOLS,
  formatOvalField,
  isPlainOval,
  ovalArcShape,
  ovalFieldValue,
  ovalPieceCount,
  ovalSliderPx,
  ovalSliderValue,
  ovalSpan,
  parseOvalField,
  resetOvalOptions,
  setOvalClosePath,
  setOvalField,
  type OvalOptions,
} from './ovalOptions';
import { fillAt, ovalShape, type Fill, type Stroke } from './shape';
import { shapeFromDrag } from './drawingTools';
import { rectangleDragTooSmall } from './drawingTools';

const opts = (startAngle: number, endAngle: number, innerRadius = 0, closePath = true): OvalOptions => ({ startAngle, endAngle, innerRadius, closePath });
const FILL: Fill = { color: '#ff0000' };
const STROKE: Stroke = { color: '#000000', thickness: 1 };
const BOX = { left: 50, top: 50, right: 250, bottom: 170 };

describe('Oval Options: estado', () => {
  it('fábrica: 0.00, 0.00, 0.00 e Close path marcada; rótulos e ordem Start angle, End angle, Inner radius', () => {
    expect(OVAL_FIELDS).toEqual(['startAngle', 'endAngle', 'innerRadius']);
    expect(OVAL_FIELDS.map((f) => OVAL_FIELD_LABELS[f])).toEqual(['Start angle:', 'End angle:', 'Inner radius:']);
    for (const f of OVAL_FIELDS) expect(formatOvalField(DEFAULT_OVAL_OPTIONS[f])).toBe('0.00');
    expect(DEFAULT_OVAL_OPTIONS.closePath).toBe(true);
  });

  it('a seção é só da Oval (OVAL_OPTIONS_TOOLS)', () => {
    expect([...OVAL_OPTIONS_TOOLS]).toEqual(['oval']);
  });

  it('ângulos: 400/1000/360 → 360, −10/−370 → 0, 2.5 → 2.50, 2.555 → 2.56, 359.99, 45.678 → 45.68, 720 → 360, −1 → 0', () => {
    const p = (t: string): number => parseOvalField('startAngle', t);
    for (const t of ['400', '1000', '360', '720']) expect(p(t)).toBe(360);
    for (const t of ['-10', '-370', '-1']) expect(p(t)).toBe(0);
    expect(formatOvalField(p('2.5'))).toBe('2.50');
    expect(p('2.555')).toBe(2.56);
    expect(p('359.99')).toBe(359.99);
    expect(parseOvalField('endAngle', '45.678')).toBe(45.68);
    expect(p('2,5')).toBe(2.5);
    expect(ovalFieldValue('startAngle', 359.999)).toBe(360);
    expect(Object.is(ovalFieldValue('endAngle', -0.001), 0)).toBe(true);
  });

  it('Inner radius: 100/150/99.5 → 99, −1 → 0, 2.5, 50', () => {
    const p = (t: string): number => parseOvalField('innerRadius', t);
    for (const t of ['100', '150', '99.5']) expect(p(t)).toBe(99);
    expect(p('-1')).toBe(0);
    expect(p('2.5')).toBe(2.5);
    expect(p('50')).toBe(50);
  });

  it("texto inválido e vazio → 0 (abc, '', ' ')", () => {
    for (const f of OVAL_FIELDS) for (const t of ['abc', '', ' ', '1e3', '--2']) expect(parseOvalField(f, t)).toBe(0);
  });

  it('sliders: px 1/26/53/104 → 3.40/88.30/180.00/353.21; Inner radius 53/104 → 49.50/97.13; além das pontas → 0 e máximo; polegar de 300 em 88 px e de 99 em 106', () => {
    expect([1, 26, 53, 104].map((px) => formatOvalField(ovalSliderValue('startAngle', px)))).toEqual(['3.40', '88.30', '180.00', '353.21']);
    expect([53, 104].map((px) => formatOvalField(ovalSliderValue('innerRadius', px)))).toEqual(['49.50', '97.13']);
    expect(ovalSliderValue('endAngle', -30)).toBe(0);
    expect(ovalSliderValue('endAngle', 300)).toBe(360);
    expect(ovalSliderValue('innerRadius', 300)).toBe(99);
    expect(ovalSliderPx(opts(300, 0), 'startAngle')).toBe(88);
    expect(ovalSliderPx(opts(0, 0, 99), 'innerRadius')).toBe(106);
    expect(ovalSliderPx(DEFAULT_OVAL_OPTIONS, 'endAngle')).toBe(0);
  });

  it('Close path não mexe nos campos', () => {
    const o = opts(30, 200, 40);
    expect(setOvalClosePath(o, false)).toEqual({ ...o, closePath: false });
    expect(setOvalField(o, 'innerRadius', 150)).toEqual(opts(30, 200, 99));
  });

  it('Reset: 0, 0, 0 e Close path marcada', () => {
    expect(resetOvalOptions()).toEqual(DEFAULT_OVAL_OPTIONS);
    expect(resetOvalOptions()).not.toBe(DEFAULT_OVAL_OPTIONS);
  });

  it('as funções não tocam o documento nem o History (OvalOptions fora de Doc; puras)', () => {
    const o = Object.freeze(opts(10, 20, 30, false));
    expect(setOvalField(o, 'startAngle', 99)).toEqual(opts(99, 20, 30, false));
    expect(o.startAngle).toBe(10);
    expect(Object.keys(o).sort()).toEqual(['closePath', 'endAngle', 'innerRadius', 'startAngle']);
  });
});

describe('Oval Options: geometria', () => {
  it('0/0 e 0/360 com Inner radius 0 = ovalShape byte a byte (toEqual), com Close path ligado ou não', () => {
    const plain = ovalShape(BOX, FILL, STROKE);
    for (const o of [opts(0, 0), opts(0, 360), opts(0, 0, 0, false), opts(0, 360, 0, false)]) {
      expect(isPlainOval(o)).toBe(true);
      expect(ovalArcShape(BOX, o, FILL, STROKE)).toEqual(plain);
    }
    expect(isPlainOval(opts(30, 30))).toBe(false);
    expect(isPlainOval(opts(0, 0, 1))).toBe(false);
  });

  it('ovalPieceCount: 30/45 → 1, 46/60/90 → 2, 91/134/135 → 3, 136/180 → 4, 270 → 6, 315 → 7, 316/359/360 → 8', () => {
    const want: Array<[number[], number]> = [[[30, 45], 1], [[46, 60, 90], 2], [[91, 134, 135], 3], [[136, 180], 4], [[270], 6], [[315], 7], [[316, 359, 360], 8]];
    for (const [spans, n] of want) for (const s of spans) expect(ovalPieceCount(s)).toBe(n);
  });

  it('ovalSpan: Start > End passa pelo 0 (300/60 → 120, 359/0 → 1), Start = End → 360', () => {
    expect(ovalSpan(opts(300, 60))).toBe(120);
    expect(ovalSpan(opts(359, 0))).toBe(1);
    expect(ovalSpan(opts(30, 30))).toBe(360);
    expect(ovalSpan(opts(0, 360))).toBe(360);
    expect(ovalSpan(opts(0, 90))).toBe(90);
  });

  it('ângulo paramétrico, 0° à direita, 90° embaixo (0/90 numa 200 × 120: (250,110) → (150,170))', () => {
    const s = ovalArcShape(BOX, opts(0, 90), FILL, STROKE)!;
    expect(s.edges[0]!.seg.a).toEqual([250, 110]);
    expect(s.edges[1]!.seg.b).toEqual([150, 170]);
    expect(s.edges[1]!.seg.a).toEqual([220.7, 152.4]);
  });

  it('fatia: arcos mais duas retas pelo centro, preenchimento à direita', () => {
    const s = ovalArcShape(BOX, opts(0, 90), FILL, STROKE)!;
    expect(s.edges.length).toBe(4);
    expect(s.edges.every((e) => e.right === FILL && e.left === null)).toBe(true);
    expect(s.edges[2]!.seg.b).toEqual([150, 110]);
    expect(s.edges[3]!.seg.b).toEqual([250, 110]);
    expect(fillAt(s, [200, 130])).toBe(FILL);
    expect(fillAt(s, [100, 100])).toBeNull();
  });

  it('vão de 180°: uma reta End → Start', () => {
    const s = ovalArcShape(BOX, opts(270, 90), FILL, STROKE)!;
    expect(s.edges.length).toBe(5);
    const line = s.edges[4]!.seg;
    expect(line.line).toBe(true);
    expect(line.a).toEqual([150, 170]);
    expect(line.b).toEqual([150, 50]);
  });

  it('Close path desligado: só arcos, sem preenchimento; sem traço → null', () => {
    const s = ovalArcShape(BOX, opts(45, 315, 0, false), FILL, STROKE)!;
    expect(s.edges.length).toBe(6);
    expect(s.edges.every((e) => e.left === null && e.right === null && e.stroke === STROKE && !e.seg.line)).toBe(true);
    expect(ovalArcShape(BOX, opts(45, 315, 0, false), FILL, null)).toBeNull();
    expect(ovalArcShape(BOX, opts(45, 315, 50, false), null, null)).toBeNull();
    const ring = ovalArcShape(BOX, opts(0, 90, 50, false), FILL, STROKE)!;
    expect(ring.edges.length).toBe(4);
  });

  it('anel: miolo sem preenchimento (fillAt no centro null, no anel o fill)', () => {
    const s = ovalArcShape(BOX, opts(0, 0, 50)!, FILL, STROKE)!;
    expect(s.edges.length).toBe(16);
    expect(fillAt(s, [150, 110])).toBeNull();
    expect(fillAt(s, [60, 110])).toBe(FILL);
    // Close path não muda nada na volta inteira.
    expect(ovalArcShape(BOX, opts(0, 0, 50, false), FILL, STROKE)).toEqual(s);
  });

  it('setor de anel: duas retas radiais e o buraco fora', () => {
    const s = ovalArcShape(BOX, opts(0, 90, 50), FILL, STROKE)!;
    expect(s.edges.length).toBe(6);
    expect(fillAt(s, [230, 130])).toBe(FILL);
    expect(fillAt(s, [160, 120])).toBeNull();
  });

  it('traço, sem traço, sem preenchimento: os mesmos pontos', () => {
    const pts = (f: Fill | null, s: Stroke | null) => ovalArcShape(BOX, opts(0, 90, 50), f, s)!.edges.map((e) => e.seg);
    expect(pts(null, STROKE)).toEqual(pts(FILL, STROKE));
    expect(pts(FILL, null)).toEqual(pts(FILL, STROKE));
    expect(pts(FILL, { color: '#000000', thickness: 5 })).toEqual(pts(FILL, STROKE));
  });
});

describe('Oval: arraste', () => {
  const style = { fill: FILL, stroke: STROKE };

  it('shapeFromDrag da Oval: Shift círculo do lado maior, Alt do centro, Alt+Shift', () => {
    const o = opts(0, 90);
    const shift = shapeFromDrag('oval', [50, 50], [250, 170], true, style, { oval: o, mouse: true })!;
    expect(shift.edges[0]!.seg.a).toEqual([250, 150]);
    const alt = shapeFromDrag('oval', [300, 200], [400, 260], false, style, { oval: o, alt: true, mouse: true })!;
    // Centro no aperto, semieixos 100 e 60: o 0° fica em (400,200).
    expect(alt.edges[0]!.seg.a).toEqual([400, 200]);
    const both = shapeFromDrag('oval', [300, 200], [400, 260], true, style, { oval: o, alt: true, mouse: true })!;
    expect(both.edges[0]!.seg.a).toEqual([400, 200]);
    expect(both.edges[1]!.seg.b).toEqual([300, 300]);
  });

  it('arraste pequeno da Oval (mouse: true): 4×4, 2×2, 3×2, 0×30 nada; 5×4, 4×5, 1×30 desenham', () => {
    const at = (w: number, h: number) => shapeFromDrag('oval', [50, 50], [50 + w, 50 + h], false, style, { mouse: true });
    for (const [w, h] of [[4, 4], [2, 2], [3, 2], [0, 30]] as const) expect(at(w, h)).toBeNull();
    for (const [w, h] of [[5, 4], [4, 5], [1, 30]] as const) expect(at(w, h)).not.toBeNull();
    expect(rectangleDragTooSmall({ left: 0, top: 0, right: 4, bottom: 4 })).toBe(true);
  });

  it('sem opções a Oval sai igual à de antes', () => {
    const shape = shapeFromDrag('oval', [50, 50], [250, 170], false, style);
    expect(shape!.edges.map((e) => e.seg)).toEqual(ovalShape(BOX, FILL, STROKE).edges.map((e) => e.seg));
    const withDefault = shapeFromDrag('oval', [50, 50], [250, 170], false, style, { oval: DEFAULT_OVAL_OPTIONS, mouse: true });
    expect(withDefault).toEqual(shape);
  });

  it('arco aberto sem traço não desenha', () => {
    expect(shapeFromDrag('oval', [50, 50], [250, 170], false, { fill: FILL, stroke: null }, { oval: opts(0, 90, 0, false), mouse: true })).toBeNull();
  });
});
