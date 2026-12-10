import { describe, expect, it } from 'vitest';
import type { Matrix } from './affine';
import { HAIRLINE_THICKNESS, joinCollinear, lineShape, mergeShapes, ovalShape, rectangleShape, sameStroke, strokeStyleItem, type Shape, type Stroke, type StrokePattern } from './shape';
import { ROUGH_DEFAULTS, type RaggedParams } from './roughParams';
import { paintSummary } from './drawingObject';
import { partsAt } from './selection';
import { strokeChains } from './strokePaint';
import {
  confirmStrokeDialog,
  drawnThickness,
  openStrokeDialog,
  snapCoord,
  straightRaster,
  STROKE_DIALOG_ALERTS,
  STROKE_DIALOG_TYPES,
  STROKE_PREVIEW_PATH,
  STROKE_SCALE_LIST,
  STROKE_STYLE_LIST,
  strokeDialogPreview,
  strokeMarks,
  strokeScaleFactor,
  strokeStyleControls,
  type DashMark,
  type StrokeDialogFields,
} from './strokeStyle';


const dashed = (dash: number, gap: number, thickness = 4): Stroke => ({ color: '#000000', thickness, pattern: { kind: 'dashed', dash, gap } });
const dotted = (space: number, thickness = 4): Stroke => ({ color: '#000000', thickness, pattern: { kind: 'dotted', space } });
const chainsOf = (shape: Shape) => strokeChains(shape);

/** Os trechos de um traço reto horizontal como pares [x0, x1] (em x), na ordem em que saem. */
const spans = (dashes: readonly DashMark[]) => dashes.map((d) => [d.segs[0]!.a[0], d.segs.at(-1)!.b[0]].map((x) => Math.round(x * 1000) / 1000));

describe('strokeMarks', () => {
  it('reta de 200 px 6/6: traços em 22–28 … 214–220 (ancorado no fim)', () => {
    const s = dashed(6, 6);
    const shape = lineShape([20, 50], [220, 50], s);
    const { dashes } = strokeMarks(chainsOf(shape)[0]!, s);
    const list = spans(dashes).map(([a, b]) => [Math.min(a!, b!), Math.max(a!, b!)]).sort((p, q) => p[0]! - q[0]!);
    expect(list[0]).toEqual([22, 28]);
    expect(list.at(-1)).toEqual([214, 220]);
    expect(list).toHaveLength(17);
  });

  it('a mesma reta ao contrário: 212–218 … 20–26', () => {
    const s = dashed(6, 6);
    const shape = lineShape([220, 50], [20, 50], s);
    const { dashes } = strokeMarks(chainsOf(shape)[0]!, s);
    const list = spans(dashes).map(([a, b]) => [Math.min(a!, b!), Math.max(a!, b!)]).sort((p, q) => p[0]! - q[0]!);
    expect(list[0]).toEqual([20, 26]);
    expect(list.at(-1)).toEqual([212, 218]);
  });

  it('Dotted: centros no fim e a cada espessura + espaço, nada antes do começo', () => {
    const s = dotted(3, 4);
    const shape = lineShape([0, 10], [30, 10], s);
    const { dots, dashes } = strokeMarks(chainsOf(shape)[0]!, s);
    expect(dashes).toHaveLength(0);
    dots.map((d) => d.center[0]).forEach((x, i) => expect(x).toBeCloseTo([30, 23, 16, 9, 2][i]!, 6));
    expect(dots).toHaveLength(5);
  });

  it('Dot spacing 0 encosta os pontos (a cada espessura; o do primeiro ponto exato não é pintado)', () => {
    const s = dotted(0, 2);
    const { dots } = strokeMarks(chainsOf(lineShape([0, 0], [10, 0], s))[0]!, s);
    dots.map((d) => d.center[0]).forEach((x, i) => expect(x).toBeCloseTo([10, 8, 6, 4, 2][i]!, 6));
    expect(dots).toHaveLength(5);
  });

  it('o padrão atravessa o canto (V) e para na junção de 3 arestas', () => {
    const s = dashed(10, 5);
    // V: (0,0) -> (10,0) -> (10,30); o traço do fim (25 a 30... de 40) cobre só a segunda aresta; o seguinte atravessa o canto.
    const v = mergeShapes(lineShape([0, 0], [10, 0], s), lineShape([10, 0], [10, 30], s));
    const marks = strokeMarks(chainsOf(v)[0]!, s);
    // comprimento 40: traços em [30,40], [15,25], [0,10] (cortado em 0): o de [0,10] fica na 1ª aresta, o de [15,25] na 2ª
    expect(marks.dashes).toHaveLength(3);
    const crossing = dashed(10, 2);
    const m2 = strokeMarks(chainsOf(v)[0]!, crossing);
    expect(m2.dashes.some((d) => d.segs.length === 2)).toBe(true);
    // junção de 3 arestas: uma cruz vira 4 cadeias (cada braço ancorado no próprio fim)
    const cross = mergeShapes(lineShape([0, 50], [100, 50], s), lineShape([50, 0], [50, 100], s));
    expect(chainsOf(cross).length).toBeGreaterThanOrEqual(4);
  });

  it('Sharp corners recomeça em cada aresta (8 no oval)', () => {
    const s: Stroke = { ...dashed(6, 6), sharpCorners: true };
    const oval = ovalShape({ left: 0, top: 0, right: 100, bottom: 60 }, null, s);
    const chain = chainsOf(oval)[0]!;
    const plain = strokeMarks(chain, { ...s, sharpCorners: undefined } as Stroke);
    const sharp = strokeMarks(chain, s);
    // cada aresta termina num traço (ancorada no próprio fim): o primeiro traço de cada aresta termina no vértice
    const ends = new Set(sharp.dashes.map((d) => d.segs.at(-1)!.b.join(',')));
    for (const e of chain.edges) expect(ends.has(e.seg.b.join(','))).toBe(true);
    expect(sharp.dashes.length).toBeGreaterThanOrEqual(plain.dashes.length);
    expect(new Set(sharp.dashes.flatMap((d) => d.edges)).size).toBe(8);
  });

  it('retângulo começa no canto de cima à esquerda, oval na ponta direita', () => {
    const r = rectangleShape({ left: 0, top: 0, right: 10, bottom: 10 }, null, dashed(6, 6, 1));
    expect(chainsOf(r)[0]!.edges[0]!.seg.a).toEqual([0, 0]);
    const o = ovalShape({ left: 0, top: 0, right: 10, bottom: 10 }, null, dashed(6, 6, 1));
    expect(chainsOf(o)[0]!.edges[0]!.seg.a).toEqual([10, 5]);
  });

  it('toLocal: grupo 3× em X mede o traço no conteúdo (18 px na tela)', () => {
    const s = dashed(6, 6, 1);
    // A forma posta (no palco) tem 300 px de comprimento; no conteúdo, 100: o padrão 6/6 mede 100 px de conteúdo.
    const placed = lineShape([0, 0], [300, 0], s);
    const toLocal: Matrix = { a: 1 / 3, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
    const { dashes } = strokeMarks(chainsOf(placed)[0]!, s, toLocal);
    const widths = dashes.map((d) => Math.abs(d.segs[0]!.b[0] - d.segs[0]!.a[0]));
    expect(widths[0]).toBeCloseTo(18, 6);
  });

  it('sem padrão não há marcas', () => {
    const s: Stroke = { color: '#000000', thickness: 1 };
    const m = strokeMarks(chainsOf(lineShape([0, 0], [50, 0], s))[0]!, s);
    expect(m.dashes).toHaveLength(0);
    expect(m.dots).toHaveLength(0);
  });
});

describe('Scale e encaixe', () => {
  const x3: Matrix = { a: 3, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
  it('strokeScaleFactor: 3× em X → Normal 2,236, Horizontal 3, Vertical 1, None 1', () => {
    expect(strokeScaleFactor('normal', x3)).toBeCloseTo(2.236, 3);
    expect(strokeScaleFactor('horizontal', x3)).toBe(3);
    expect(strokeScaleFactor('vertical', x3)).toBe(1);
    expect(strokeScaleFactor('none', x3)).toBe(1);
  });
  it('giro de 30°: Horizontal 0,37, Vertical 1,37', () => {
    const k = Math.PI / 6;
    const r: Matrix = { a: Math.cos(k), b: Math.sin(k), c: -Math.sin(k), d: Math.cos(k), tx: 0, ty: 0 };
    expect(strokeScaleFactor('horizontal', r)).toBeCloseTo(0.366, 3);
    expect(strokeScaleFactor('vertical', r)).toBeCloseTo(1.366, 3);
  });
  it('drawnThickness só multiplica dentro de instância', () => {
    const s: Stroke = { color: '#000000', thickness: 4, scale: 'horizontal' };
    expect(drawnThickness(s, undefined)).toBe(4);
    expect(drawnThickness(s, { matrix: x3, inInstance: false })).toBe(4);
    expect(drawnThickness(s, { matrix: x3, inInstance: true })).toBe(12);
    expect(drawnThickness({ ...s, scale: 'none' }, { matrix: x3, inInstance: true })).toBe(4);
    expect(drawnThickness({ color: '#000000', thickness: 4 }, { matrix: x3, inInstance: true })).toBeCloseTo(4 * 2.236, 2);
  });
  it('straightRaster/snapCoord: 1 px em 20,5, 40,25 e 60,75 → linha 20, 40, 60', () => {
    const r = straightRaster(1, false, false);
    expect(r).toMatchObject({ widthPx: 1, snap: true });
    expect([20.5, 40.25, 60.75].map((c) => Math.floor(snapCoord(c, 1, 1)))).toEqual([20, 40, 60]);
  });
  it('3 px em 100,5 → 99–101; 2 px encaixa na borda', () => {
    const c = snapCoord(100.5, 3, 1);
    expect([c - 1.5, c + 1.5]).toEqual([99, 102]);
    expect(snapCoord(30.75, 2, 1)).toBe(31);
  });
  it('1,5 px sem Hinting não encaixa, com Hinting vira 1; 4 px de tela sem Hinting não encaixa, com Hinting encaixa', () => {
    expect(straightRaster(1.5, false, false).snap).toBe(false);
    expect(straightRaster(1.5, true, false)).toMatchObject({ widthPx: 1, snap: true });
    expect(straightRaster(4, false, false).snap).toBe(false);
    expect(straightRaster(4, true, false)).toMatchObject({ widthPx: 4, snap: true });
  });
  it('tracejado de 1 px: pontas secas; reta de 1 px com Hinting: pontas secas e a ponta anda meio pixel', () => {
    expect(straightRaster(1, false, true).butt).toBe(true);
    expect(straightRaster(1, false, false).butt).toBe(false);
    const h = straightRaster(1, true, false);
    expect(h.butt).toBe(true);
    expect([300, 500].map((c) => snapCoord(c, h.widthPx, 1))).toEqual([300.5, 500.5]);
  });
  it('o snapCoord leva o zoom em conta (pixel = 0,5 a 200%)', () => {
    // 2 px de tela a 200%: largura 2 px, par: borda do pixel de tela (múltiplos de 0,5)
    expect(snapCoord(30.75, 2, 0.5)).toBe(31);
    expect(snapCoord(30.7, 2, 0.5)).toBe(30.5);
  });
});

describe('listas e janela Stroke Style', () => {
  const open = (shown: Stroke) => openStrokeDialog(shown, { dash: { dash: 6, gap: 6 }, dotSpace: 3 });
  const hair: Stroke = { color: '#000000', thickness: HAIRLINE_THICKNESS };

  it('STROKE_STYLE_LIST: sete itens na ordem do original, todos habilitados', () => {
    expect(STROKE_STYLE_LIST.map((i) => i.label)).toEqual(['Hairline', 'Solid', 'Dashed', 'Dotted', 'Ragged', 'Stippled', 'Hatched']);
    expect(STROKE_STYLE_LIST.every((i) => i.enabled)).toBe(true);
  });

  it('STROKE_DIALOG_TYPES sem Hairline, com Stipple sem o d', () => {
    expect(STROKE_DIALOG_TYPES.map((t) => t.label)).toEqual(['Solid', 'Dashed', 'Dotted', 'Ragged', 'Stipple', 'Hatched']);
    expect(STROKE_DIALOG_TYPES.every((t) => t.enabled), 'STROKE_DIALOG_TYPES: seis tipos habilitados').toBe(true);
    expect(STROKE_SCALE_LIST.map((t) => t.label)).toEqual(['Normal', 'Horizontal', 'Vertical', 'None']);
  });

  it('strokeStyleControls: Dashed e Dotted desabilitam Scale, Hinting, Cap e Join', () => {
    expect(strokeStyleControls('dashed')).toEqual({ scale: false, hinting: false, capJoin: false });
    expect(strokeStyleControls('dotted')).toEqual({ scale: false, hinting: false, capJoin: false });
    expect(strokeStyleControls('solid')).toEqual({ scale: true, hinting: true, capJoin: true });
    expect(strokeStyleControls('hairline')).toEqual({ scale: true, hinting: true, capJoin: true });
  });

  it('openStrokeDialog do Hairline: Type Solid, Thickness 0.10; Dashed abre com os parâmetros dele; sem padrão, os da memória', () => {
    expect(open(hair).fields).toMatchObject({ type: 'solid', thickness: '0.10', dash: '6', gap: '6', dotSpace: '3', zoom4x: false, sharpCorners: false });
    const d = open({ color: '#000000', thickness: 2, pattern: { kind: 'dashed', dash: 10.5, gap: 4 }, sharpCorners: true });
    expect(d.fields).toMatchObject({ type: 'dashed', thickness: '2.00', dash: '10.5', gap: '4', sharpCorners: true });
    expect(openStrokeDialog({ color: '#000000', thickness: 1 }, { dash: { dash: 10, gap: 4 }, dotSpace: 8 }).fields).toMatchObject({ dash: '10', gap: '4', dotSpace: '8' });
  });

  it('confirmStrokeDialog: limites e avisos (0,2 / 0,25 / 300 / 301 / 0 / 250 / texto)', () => {
    const o = open({ color: '#000000', thickness: 1 });
    const dashed = (dash: string, gap = '6'): StrokeDialogFields => ({ ...o.fields, type: 'dashed', dash, gap });
    const dotted = (dotSpace: string): StrokeDialogFields => ({ ...o.fields, type: 'dotted', dotSpace });
    expect(confirmStrokeDialog(dashed('0.2'), o)).toEqual({ alert: STROKE_DIALOG_ALERTS.dash });
    expect(confirmStrokeDialog(dashed('0.25'), o)).toMatchObject({ pattern: { kind: 'dashed', dash: 0.25, gap: 6 } });
    expect(confirmStrokeDialog(dashed('300'), o)).toMatchObject({ pattern: { kind: 'dashed', dash: 300 } });
    expect(confirmStrokeDialog(dashed('301'), o)).toEqual({ alert: STROKE_DIALOG_ALERTS.dash });
    expect(confirmStrokeDialog(dashed('6', '301'), o)).toEqual({ alert: STROKE_DIALOG_ALERTS.dash });
    expect(confirmStrokeDialog(dotted('0'), o)).toMatchObject({ pattern: { kind: 'dotted', space: 0 } });
    expect(confirmStrokeDialog(dotted('300'), o)).toMatchObject({ pattern: { kind: 'dotted', space: 300 } });
    expect(confirmStrokeDialog(dotted('301'), o)).toEqual({ alert: STROKE_DIALOG_ALERTS.dotSpace });
    expect(confirmStrokeDialog(dotted('-1'), o)).toEqual({ alert: STROKE_DIALOG_ALERTS.dotSpace });
    expect(confirmStrokeDialog(dashed('abc'), o)).toEqual({ alert: STROKE_DIALOG_ALERTS.number });
    expect(confirmStrokeDialog(dotted(''), o)).toEqual({ alert: STROKE_DIALOG_ALERTS.number });
    expect(confirmStrokeDialog(dashed('2,5'), o)).toMatchObject({ pattern: { dash: 2.5 } });
    // Só os campos do tipo escolhido contam: texto ruim no Dash não importa num Dotted.
    expect(confirmStrokeDialog({ ...o.fields, type: 'dotted', dash: 'xx' }, o)).toMatchObject({ pattern: { kind: 'dotted' } });
    // Thickness: 0 e acima de 200 avisam, texto avisa "number"; 0,05 vira o Hairline; duas casas.
    expect(confirmStrokeDialog({ ...o.fields, thickness: '0' }, o)).toEqual({ alert: STROKE_DIALOG_ALERTS.thickness });
    expect(confirmStrokeDialog({ ...o.fields, thickness: '250' }, o)).toEqual({ alert: STROKE_DIALOG_ALERTS.thickness });
    expect(confirmStrokeDialog({ ...o.fields, thickness: 'x' }, o)).toEqual({ alert: STROKE_DIALOG_ALERTS.number });
    expect(confirmStrokeDialog({ ...o.fields, thickness: '0.05' }, o)).toMatchObject({ thickness: HAIRLINE_THICKNESS });
    expect(confirmStrokeDialog({ ...o.fields, thickness: '2.345' }, o)).toMatchObject({ thickness: 2.35 });
    expect(confirmStrokeDialog({ ...o.fields, thickness: '200' }, o)).toMatchObject({ thickness: 200 });
  });

  it('confirmStrokeDialog sem editar a espessura mantém o Hairline', () => {
    const o = open(hair);
    expect(confirmStrokeDialog({ ...o.fields, type: 'dashed' }, o)).toMatchObject({ thickness: HAIRLINE_THICKNESS, pattern: { kind: 'dashed', dash: 6, gap: 6 } });
    expect(confirmStrokeDialog(o.fields, o)).toEqual({ kind: 'strokeDialog', pattern: null, thickness: HAIRLINE_THICKNESS, sharpCorners: false });
  });

  it('strokeDialogPreview fica no último válido', () => {
    const o = open({ color: '#000000', thickness: 4 });
    const last: Stroke = { color: '#000000', thickness: 4, pattern: { kind: 'dashed', dash: 6, gap: 6 } };
    const good = strokeDialogPreview({ ...o.fields, type: 'dashed', dash: '10', gap: '4' }, o, last);
    expect(good.pattern).toEqual({ kind: 'dashed', dash: 10, gap: 4 });
    expect(strokeDialogPreview({ ...o.fields, type: 'dashed', dash: '10x', gap: '4' }, o, good)).toBe(good);
    expect(STROKE_PREVIEW_PATH.edges.length).toBeGreaterThan(2);
  });
});

describe('seleção e Properties com estilos', () => {
  it('clique no vão de um tracejado pega a aresta (partsAt)', () => {
    const s = dashed(6, 6, 1);
    const shape = lineShape([20, 50], [220, 50], s);
    // x = 33 cai no vão entre dois traços (traços em 22–28 e 34–40).
    const parts = partsAt(shape, [33, 50], 2, false);
    expect(parts?.strokes.size).toBe(1);
  });

  it('o duplo clique no traço pega só os ligados do mesmo estilo (um parâmetro diferente já corta)', () => {
    const a = dashed(6, 6, 1);
    const same = mergeShapes(lineShape([0, 0], [100, 0], a), lineShape([100, 0], [100, 80], a));
    expect(partsAt(same, [50, 0], 2, true)?.strokes.size).toBe(2);
    for (const other of [dashed(6, 7, 1), { ...a, sharpCorners: true as const }, { ...a, hinting: true as const }, { ...a, scale: 'none' as const }, { color: '#000000', thickness: 1 }]) {
      const mixed = mergeShapes(lineShape([0, 0], [100, 0], a), lineShape([100, 0], [100, 80], other));
      expect(partsAt(mixed, [50, 0], 2, true)?.strokes.size, JSON.stringify(other)).toBe(1);
    }
  });

  it('retas colineares em sequência só viram uma aresta com o traço idêntico em tudo', () => {
    const a = dashed(6, 6, 1);
    expect(mergeShapes(lineShape([0, 0], [50, 0], a), lineShape([50, 0], [100, 0], a)).edges).toHaveLength(1);
    expect(mergeShapes(lineShape([0, 0], [50, 0], a), lineShape([50, 0], [100, 0], dashed(6, 7, 1))).edges).toHaveLength(2);
    expect(mergeShapes(lineShape([0, 0], [50, 0], a), lineShape([50, 0], [100, 0], { ...a, hinting: true })).edges).toHaveLength(2);
  });

  it('paintSummary: style do primeiro traço, Scale e Hinting misturados', () => {
    const solid: Stroke = { color: '#000000', thickness: 1 };
    const d = dashed(6, 6, 1);
    const summary = paintSummary([lineShape([0, 0], [10, 0], solid), lineShape([0, 10], [10, 10], { ...d, scale: 'none', hinting: true })]).stroke!;
    expect(summary.style).toBe('solid');
    expect(summary.shown).toBe(solid);
    expect(summary.scale).toBe('mixed');
    expect(summary.hinting).toBe('mixed');
    const same = paintSummary([lineShape([0, 0], [10, 0], d), lineShape([0, 10], [10, 10], d)]).stroke!;
    expect(same.style).toBe('dashed');
    expect(same.scale).toBe('normal');
    expect(same.hinting).toBe(false);
    expect(paintSummary([lineShape([0, 0], [10, 0], { color: '#000000', thickness: HAIRLINE_THICKNESS })]).stroke!.style).toBe('hairline');
  });
});

describe('janela Stroke Style com Ragged, Stipple e Hatched', () => {
  const open = (shown: Stroke) => openStrokeDialog(shown, { dash: { dash: 6, gap: 6 }, dotSpace: 3 });

  it('strokeStyleControls: Ragged, Stippled e Hatched desabilitam Scale, Hinting, Cap e Join', () => {
    for (const item of ['ragged', 'stippled', 'hatched'] as const) expect(strokeStyleControls(item)).toEqual({ scale: false, hinting: false, capJoin: false });
  });

  it('openStrokeDialog: parâmetros do traço mostrado ou da memória da barra', () => {
    expect(open({ color: '#000000', thickness: 1 }).fields).toMatchObject({ ragged: ROUGH_DEFAULTS.ragged, stipple: ROUGH_DEFAULTS.stipple, hatched: ROUGH_DEFAULTS.hatched });
    const wild = { pattern: 'random', waveHeight: 'wild', waveLength: 'long' } as const;
    expect(open({ color: '#000000', thickness: 4, pattern: { kind: 'ragged', ...wild } }).fields).toMatchObject({ type: 'ragged', ragged: wild, stipple: ROUGH_DEFAULTS.stipple });
    const memory = { dash: { dash: 6, gap: 6 }, dotSpace: 3, stipple: { dotSize: 'tiny', variation: 'one-size', density: 'dense' } } as const;
    expect(openStrokeDialog({ color: '#000000', thickness: 1 }, memory).fields.stipple).toEqual(memory.stipple);
  });

  it('confirmStrokeDialog: Type Ragged/Stipple/Hatched grava o padrão com as listas', () => {
    const o = open({ color: '#000000', thickness: 1 });
    const hatched = { hatchThickness: 'thick', space: 'close', jiggle: 'wild', rotate: 'free', curve: 'very-curved', length: 'random' } as const;
    expect(confirmStrokeDialog({ ...o.fields, type: 'ragged' }, o)).toMatchObject({ pattern: { kind: 'ragged', ...ROUGH_DEFAULTS.ragged } });
    expect(confirmStrokeDialog({ ...o.fields, type: 'stipple', stipple: { dotSize: 'large', variation: 'random-sizes', density: 'very-sparse' } }, o)).toMatchObject({ pattern: { kind: 'stipple', dotSize: 'large', density: 'very-sparse' } });
    expect(confirmStrokeDialog({ ...o.fields, type: 'hatched', hatched }, o)).toMatchObject({ pattern: { kind: 'hatched', ...hatched }, sharpCorners: false });
  });

  it('samePattern/sameStroke: cada parâmetro de Ragged, Stipple e Hatched diferente separa', () => {
    const base = (pattern: StrokePattern): Stroke => ({ color: '#000000', thickness: 4, pattern });
    const r = { kind: 'ragged', ...ROUGH_DEFAULTS.ragged } as const;
    expect(sameStroke(base(r), base({ ...r }))).toBe(true);
    for (const patch of [{ pattern: 'random' }, { waveHeight: 'wild' }, { waveLength: 'long' }]) expect(sameStroke(base(r), base({ ...r, ...patch } as StrokePattern))).toBe(false);
    const s = { kind: 'stipple', ...ROUGH_DEFAULTS.stipple } as const;
    for (const patch of [{ dotSize: 'tiny' }, { variation: 'one-size' }, { density: 'dense' }]) expect(sameStroke(base(s), base({ ...s, ...patch } as StrokePattern))).toBe(false);
    const h = { kind: 'hatched', ...ROUGH_DEFAULTS.hatched } as const;
    for (const patch of [{ hatchThickness: 'thin' }, { space: 'close' }, { jiggle: 'bounce' }, { rotate: 'slight' }, { curve: 'slight-curve' }, { length: 'random' }]) expect(sameStroke(base(h), base({ ...h, ...patch } as StrokePattern))).toBe(false);
    expect(sameStroke(base(r), base(s))).toBe(false);
    expect(strokeStyleItem(base(s))).toBe('stippled');
  });

  it('joinCollinear: retas seguidas com o mesmo Ragged viram uma aresta, com Pattern diferente ficam duas', () => {
    const stroke = (pattern: RaggedParams['pattern']): Stroke => ({ color: '#000000', thickness: 4, pattern: { kind: 'ragged', ...ROUGH_DEFAULTS.ragged, pattern } });
    const same = joinCollinear(mergeShapes(lineShape([0, 0], [50, 0], stroke('simple')), lineShape([50, 0], [100, 0], stroke('simple'))));
    expect(same.edges).toHaveLength(1);
    const diff = joinCollinear(mergeShapes(lineShape([0, 0], [50, 0], stroke('simple')), lineShape([50, 0], [100, 0], stroke('random'))));
    expect(diff.edges).toHaveLength(2);
  });

  it('duplo clique para no lado com outro parâmetro (partsAt duplo)', () => {
    const a: Stroke = { color: '#000000', thickness: 4, pattern: { kind: 'hatched', ...ROUGH_DEFAULTS.hatched } };
    const b: Stroke = { ...a, pattern: { kind: 'hatched', ...ROUGH_DEFAULTS.hatched, space: 'close' } };
    const shape = mergeShapes(lineShape([0, 0], [50, 0], a), lineShape([50, 0], [50, 50], b));
    const single = partsAt(shape, [25, 0], 3, false);
    const dbl = partsAt(shape, [25, 0], 3, true);
    expect(dbl?.strokes.size).toBe(single?.strokes.size);
    expect(dbl?.strokes.size).toBe(1);
  });

  it('strokeMarks é vazio para os três estilos (não são tracejado)', () => {
    const s: Stroke = { color: '#000000', thickness: 4, pattern: { kind: 'ragged', ...ROUGH_DEFAULTS.ragged } };
    const chain = strokeChains(lineShape([0, 0], [100, 0], s))[0]!;
    expect(strokeMarks(chain, s)).toEqual({ dashes: [], dots: [] });
  });
});
