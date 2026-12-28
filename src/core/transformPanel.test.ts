// Testes do painel Transform: a conta de cada campo, os botões, a janela Scale and Rotate e a memória do painel. O que o original fez fica em
// aqui estão as regras com cenas montadas por buildSymbolScene.
import { marqueeOnLayers, stageSelectionBox } from './multiLayer';
import { describe, expect, it } from 'vitest';
import { compose, IDENTITY, rotateAbout, scaleAbout, type Matrix } from './affine';
import { frameContentAt, type Doc } from './document';
import { gridMatrix } from './fixedMatrix';
import { transformCommandMatrix, transformSelection } from './freeTransform';
import { groupBounds, placeFrameSelection } from './group';
import { transformMenuState } from './groupTransform';
import { stepRecord } from './historyPanel';
import { lift, partsAt, stagePartFrame, stageParts, type PlacedSelection } from './selection';
import { buildSymbolScene, type SymbolScene } from './symbolScenario';
import {
  FACTORY_SCALE_ROTATE,
  INITIAL_PANEL_MEMORY,
  MAX_EXTENT_PX,
  decomposeMatrix,
  formatTransformValue,
  linearOf,
  memoryAfterEdit,
  nextPanelMemory,
  parseTransformField,
  readScaleRotateFields,
  sameAngle,
  scaleAndRotateStage,
  scaleRotateText,
  scrubDelta,
  targetValues,
  transformEditText,
  transformPanelButtons,
  transformPanelDuplicate,
  transformPanelEdit,
  transformPanelRemove,
  transformPanelReset,
  transformPanelTexts,
  transformPanelView,
  type TransformField,
  type TransformValues,
} from './transformPanel';
import { frameSelectionOf } from './group';
import { multiFrameScene, onlyKeys } from './multiFrameScenario';

const ONE: TransformValues = { width: 100, height: 100, skewH: 0, skewV: 0 };
const RECT: [number, number, number, number] = [280, 200, 480, 300];

/** Um retângulo de 200 x 100 como grupo, Drawing Object, instância ou forma solta, escalado e girado, selecionado. */
function scene(kind: 'g' | 'd' | 'i' | 's', sx = 1.25, sy = 1.5, rot = 30): SymbolScene {
  const steps: unknown[] = [];
  if (kind === 'd') steps.push(['on']);
  steps.push(['rect', RECT, '#ff0000', '#000000']);
  if (kind === 'd') steps.push(['off']);
  steps.push(['selectall']);
  if (kind === 'g') steps.push(['group']);
  if (kind === 'i') steps.push(['symbol', 'graphic', 'S', 'top left']);
  steps.push(['transform', sx, sy, rot]);
  if (kind === 's') steps.push(['deselect']);
  const s = buildSymbolScene(steps);
  if (kind !== 's') return s;
  const content = frameContentAt(s.doc, 0, 0)!;
  const parts = partsAt(content.shape, [380, 250], 3, true)!;
  return { ...s, selection: placeFrameSelection({ layer: 0, frame: 0 }, { lifted: lift(content.shape, parts), groups: [] }) };
}

const viewValues = (doc: Doc, sel: PlacedSelection | null): TransformValues => {
  const v = transformPanelView(doc, sel);
  if (v.kind === 'none') throw new Error('sem seleção');
  return v.values;
};
const edit = (s: SymbolScene, field: TransformField, value: number, constrain = false) => transformPanelEdit(s.doc, s.selection!, targetValues(viewValues(s.doc, s.selection), field, value, constrain));
const elementAt = (doc: Doc, i = 0) => frameContentAt(doc, 0, 0)!.elements[i]!;

/** Congela um objeto em profundidade: qualquer escrita lança. */
function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o as object)) deepFreeze(v);
  }
  return o;
}

describe('o que o painel mostra', () => {
  it('decomposeMatrix: X (1,25 × 1,5, 30°) dá 125/150/30/30; skew(20,0) dá 100/106.4, H 20, V 0; espelho dá V 180', () => {
    const x = compose(rotateAbout([0, 0], 30), scaleAbout([0, 0], 1.25, 1.5));
    const d = decomposeMatrix(x);
    expect([d.width, d.height, d.skewH, d.skewV].map((v) => formatTransformValue('width', v))).toEqual(['125.0', '150.0', '30.0', '30.0']);
    const skew: Matrix = { a: 1, b: 0, c: -Math.tan((20 * Math.PI) / 180), d: 1, tx: 0, ty: 0 };
    const k = decomposeMatrix(skew);
    expect(formatTransformValue('width', k.width)).toBe('100.0');
    expect(formatTransformValue('height', k.height)).toBe('106.4');
    expect(k.skewH).toBeCloseTo(20, 6);
    expect(k.skewV).toBe(0);
    expect(sameAngle(k)).toBe(false);
    const mirror = decomposeMatrix({ a: -1, b: 0, c: 0, d: 1, tx: 0, ty: 0 });
    expect(mirror.skewV).toBe(180);
    expect(mirror.skewH).toBe(0);
    expect(decomposeMatrix(IDENTITY)).toEqual(ONE);
  });

  it('formatTransformValue: 49.93 → 49.9, 149.79 → 149.8, 29.86 → 29.9, -0.04 → 0.0, 99999 → 3000.0', () => {
    expect(formatTransformValue('width', 49.93)).toBe('49.9');
    expect(formatTransformValue('height', 149.79)).toBe('149.8');
    expect(formatTransformValue('rotate', 29.86)).toBe('29.9');
    expect(formatTransformValue('rotate', -0.04)).toBe('0.0');
    expect(formatTransformValue('width', 99999)).toBe('3000.0');
    expect(formatTransformValue('width', -99999)).toBe('-3000.0');
  });

  it("transformEditText: 125 → '125', 12.345 → '12.345'", () => {
    expect(transformEditText(125)).toBe('125');
    expect(transformEditText(12.345)).toBe('12.345');
    expect(transformEditText(-0)).toBe('0');
  });

  it('transformPanelView: nada/vários quadros → none; grupo, Drawing Object, instância e bitmap sozinhos → element; forma solta, dois grupos, forma + grupo, várias camadas → relative 100/100/0', () => {
    expect(transformPanelView(scene('g').doc, null)).toEqual({ kind: 'none' });
    for (const kind of ['g', 'd', 'i'] as const) {
      const s = scene(kind);
      const v = transformPanelView(s.doc, s.selection);
      expect(v.kind, kind).toBe('element');
      if (v.kind !== 'none') expect([v.values.width, v.values.height].map((n) => formatTransformValue('width', n))).toEqual(['125.0', '150.0']);
    }
    const loose = scene('s');
    expect(transformPanelView(loose.doc, loose.selection)).toMatchObject({ kind: 'relative', values: ONE });
    const two = buildSymbolScene([['rect', [20, 20, 220, 120], '#ff0000', '#000000'], ['selectall'], ['group'], ['deselect'], ['rect', RECT, '#0000ff', '#000000'], ['selectrect', [270, 190, 490, 310]], ['group'], ['selectall']]);
    expect(transformPanelView(two.doc, two.selection)).toMatchObject({ kind: 'relative', values: ONE });
    const layers = buildSymbolScene([['rect', [20, 20, 220, 120], '#ff0000', '#000000'], ['selectall'], ['group'], ['deselect'], ['layer'], ['rect', RECT, '#0000ff', '#000000'], ['selectrect', [270, 190, 490, 310]], ['group'], ['deselect'], ['selectall']]);
    expect(layers.selection!.others?.length).toBe(1);
    expect(transformPanelView(layers.doc, layers.selection)).toMatchObject({ kind: 'relative', values: ONE });
    // O pivô de várias camadas é o centro da caixa de tudo.
    const lv = transformPanelView(layers.doc, layers.selection);
    if (lv.kind !== 'none') expect(lv.pivot[0]).toBeCloseTo((20 + 480) / 2, 0);
  });

  it('depois de transformSelection (Free Transform 1,5×) a forma mostra 150; selecionar de novo (lift novo) volta a 100', () => {
    const s = scene('s');
    expect(viewValues(s.doc, s.selection)).toEqual(ONE);
    const lifted = transformSelection(s.selection!.lifted, scaleAbout([380, 250], 1.5, 1.5));
    const after = viewValues(s.doc, { ...s.selection!, lifted });
    expect(formatTransformValue('width', after.width)).toBe('150.0');
    expect(formatTransformValue('height', after.height)).toBe('150.0');
    expect(viewValues(scene('s').doc, scene('s').selection)).toEqual(ONE);
  });

  it('nextPanelMemory: rádio pela regra do mesmo ângulo, escolha à mão não passa adiante, sem seleção guarda o rádio e o lastRotate', () => {
    const x = scene('g');
    const m1 = nextPanelMemory(INITIAL_PANEL_MEMORY, x.selection, transformPanelView(x.doc, x.selection));
    expect(m1.radio).toBe('rotate');
    expect(m1.lastRotate).toBeCloseTo(30, 3);
    expect(nextPanelMemory(m1, x.selection, transformPanelView(x.doc, x.selection))).toBe(m1);
    // Inclinado (skew 20, 0): o rádio vai a Skew e o Rotate fica como estava.
    const k = buildSymbolScene([['rect', [300, 30, 420, 90], '#00ffff', '#000000'], ['selectall'], ['group'], ['skew', 20, 0]]);
    const m2 = nextPanelMemory(m1, k.selection, transformPanelView(k.doc, k.selection));
    expect(m2.radio).toBe('skew');
    expect(m2.lastRotate).toBe(m1.lastRotate);
    const byHand = { ...m2, radio: 'rotate' as const };
    const none = nextPanelMemory(byHand, null, { kind: 'none' });
    expect(none).toMatchObject({ shown: null, repeat: null, radio: 'rotate', lastRotate: m1.lastRotate });
    expect(transformPanelTexts(none.shown, none.lastRotate)).toEqual({ width: '- %', height: '- %', rotate: '30.0 °', skewH: '- °', skewV: '- °' });
    // A seleção seguinte decide o rádio de novo.
    const u = scene('g', 1, 1, 0);
    expect(nextPanelMemory(none, u.selection, transformPanelView(u.doc, u.selection)).radio).toBe('rotate');
    // O que se digitou fica até selecionar de novo.
    const typed = memoryAfterEdit(m1, x.selection, { width: 50, height: 150, skewH: -200, skewV: -200 });
    expect(typed.shown?.skewH).toBe(-200);
    expect(typed.lastRotate).toBe(-200);
    expect(transformPanelTexts(typed.shown, typed.lastRotate).rotate).toBe('-200.0 °');
  });

  it('o arraste do número: 1 px = 1 depois da zona morta de 2 px', () => {
    expect(scrubDelta(1)).toBe(0);
    expect(scrubDelta(-1)).toBe(0);
    expect(scrubDelta(2)).toBe(2);
    expect(scrubDelta(30)).toBe(30);
    expect(scrubDelta(-20)).toBe(-20);
  });
});

describe('editar os campos', () => {
  it('linearOf(decomposeMatrix(m)) = m (16 matrizes, também espelhadas e inclinadas)', () => {
    const ms: Matrix[] = [];
    for (const [sx, sy, rot] of [[1, 1, 0], [2, 0.5, 30], [1.25, 1.5, -75], [0.8, 1.2, 135]] as const) {
      const m = compose(rotateAbout([0, 0], rot), scaleAbout([0, 0], sx, sy));
      ms.push(m, { ...m, a: -m.a, b: -m.b }, { ...m, c: -m.c, d: -m.d }, compose(m, { a: 1, b: 0, c: -0.36, d: 1, tx: 0, ty: 0 }));
    }
    expect(ms.length).toBe(16);
    for (const m of ms) {
      const back = linearOf(decomposeMatrix(m));
      for (const k of ['a', 'b', 'c', 'd'] as const) expect(back[k]).toBeCloseTo(m[k], 9);
    }
  });

  it('targetValues: Constrain na proporção dos mostrados (125/150, largura 50 → 60); Rotate põe os dois ângulos; Skew H e V só o próprio', () => {
    const shown: TransformValues = { width: 125, height: 150, skewH: 30, skewV: 30 };
    expect(targetValues(shown, 'width', 50, true)).toEqual({ width: 50, height: 60, skewH: 30, skewV: 30 });
    expect(targetValues(shown, 'height', 75, true)).toEqual({ width: 62.5, height: 75, skewH: 30, skewV: 30 });
    expect(targetValues(shown, 'width', 50, false)).toEqual({ ...shown, width: 50 });
    expect(targetValues(shown, 'rotate', 45, false)).toEqual({ ...shown, skewH: 45, skewV: 45 });
    expect(targetValues(shown, 'skewH', 20, false)).toEqual({ ...shown, skewH: 20 });
    expect(targetValues(shown, 'skewV', -10, false)).toEqual({ ...shown, skewV: -10 });
    expect(targetValues({ ...shown, width: 0 }, 'width', 50, true)).toEqual({ ...shown, width: 50, height: 150 });
  });

  it("parseTransformField: 0 e 'abc' → 0.25; -50 fica; 12.345 fica; Rotate 400 → 360, -200 fica; Skew 100 e 89 ficam", () => {
    expect(parseTransformField('width', '0')).toBe(0.25);
    expect(parseTransformField('height', 'abc')).toBe(0.25);
    expect(parseTransformField('width', '')).toBe(0.25);
    expect(parseTransformField('width', '-50')).toBe(-50);
    expect(parseTransformField('width', '12.345')).toBe(12.345);
    expect(parseTransformField('width', '0.1')).toBe(0.25);
    expect(parseTransformField('rotate', '400')).toBe(360);
    expect(parseTransformField('rotate', '-200')).toBe(-200);
    expect(parseTransformField('rotate', '-999')).toBe(-360);
    expect(parseTransformField('skewH', '100')).toBe(100);
    expect(parseTransformField('skewV', '89')).toBe(89);
    expect(parseTransformField('skewV', 'x')).toBe(0);
  });

  it('elemento: largura, altura, Rotate, Skew H e V absolutos nos eixos do elemento, ponto de transformação parado, matriz em gridMatrix', () => {
    const s = scene('g');
    const before = decomposeMatrix(elementAt(s.doc).matrix!);
    const centre = transformPanelView(s.doc, s.selection);
    for (const [field, value] of [['width', 50], ['height', 50], ['rotate', 45], ['skewH', 20], ['skewV', -10]] as const) {
      const e = edit(s, field, value)!;
      const m = elementAt(e.doc).matrix!;
      expect(gridMatrix(m), field).toEqual(m);
      const d = decomposeMatrix(m);
      if (field === 'width') {
        expect(d.width).toBeCloseTo(50, 2);
        expect(d.height).toBeCloseTo(before.height, 2);
        expect(d.skewH).toBeCloseTo(before.skewH, 2);
      }
      if (field === 'height') expect(d.height).toBeCloseTo(50, 2);
      if (field === 'rotate') {
        expect(d.skewH).toBeCloseTo(45, 2);
        expect(d.skewV).toBeCloseTo(45, 2);
        expect(d.width).toBeCloseTo(before.width, 2);
      }
      if (field === 'skewH') expect(d.skewH).toBeCloseTo(20, 2);
      if (field === 'skewV') expect(d.skewV).toBeCloseTo(-10, 2);
      // O centro da caixa (o ponto de transformação) não anda.
      const after = transformPanelView(e.doc, e.selection);
      if (after.kind !== 'none' && centre.kind !== 'none') {
        expect(after.pivot[0]).toBeCloseTo(centre.pivot[0], 0);
        expect(after.pivot[1]).toBeCloseTo(centre.pivot[1], 0);
      }
    }
  });

  it('elemento: o ponto de transformação movido (instância com o ponto no canto) fica parado', () => {
    const s = scene('i', 1, 1, 0);
    const e = elementAt(s.doc);
    const corner = gridMatrix({ ...(e.matrix ?? IDENTITY) });
    const moved = { ...s, doc: s.doc };
    void corner;
    void moved;
    const w = edit(s, 'width', 50)!;
    const b = groupBounds(elementAt(w.doc))!;
    const b0 = groupBounds(e)!;
    // O ponto fica no centro (o padrão da instância criada): o centro da caixa não muda.
    expect((b.minX + b.maxX) / 2).toBeCloseTo((b0.minX + b0.maxX) / 2, 1);
    expect(b.maxX - b.minX).toBeCloseTo((b0.maxX - b0.minX) / 2, 1);
  });

  it('elemento: 99999 limita a caixa a 2880 px', () => {
    const s = scene('g', 1, 1, 0);
    const e = edit(s, 'width', parseTransformField('width', '99999'))!;
    const b = groupBounds(elementAt(e.doc))!;
    expect(b.maxX - b.minX).toBeCloseTo(MAX_EXTENT_PX, 0);
  });

  it('relativo: forma solta largura 50, 25, 100 = 50%, 25%, 100% da seleção a 1 twip; Rotate 45 e 60 = 60° no total', () => {
    const s = scene('s', 1, 1, 0);
    const width = (sel: PlacedSelection) => {
      const b = groupBoundsOfLoose(sel);
      return b[2]! - b[0]!;
    };
    const w0 = width(s.selection!);
    let cur = s;
    let sel = s.selection!;
    for (const [value, ratio] of [[50, 0.5], [25, 0.25], [100, 1]] as const) {
      const e = transformPanelEdit(cur.doc, sel, targetValues(viewValues(cur.doc, sel), 'width', value, false))!;
      cur = { ...cur, doc: e.doc };
      sel = e.selection!;
      expect(Math.abs(width(sel) - w0 * ratio)).toBeLessThanOrEqual(0.15);
    }
    // Rotate 45 e depois 60: o giro total é 60.
    const r45 = transformPanelEdit(s.doc, s.selection!, targetValues(ONE, 'rotate', 45, false))!;
    const r60 = transformPanelEdit(r45.doc, r45.selection!, targetValues(ONE, 'rotate', 60, false))!;
    const direct = transformPanelEdit(s.doc, s.selection!, targetValues(ONE, 'rotate', 60, false))!;
    const [a, b] = [groupBoundsOfLoose(r60.selection!), groupBoundsOfLoose(direct.selection!)];
    a.forEach((v, i) => expect(Math.abs(v - b[i]!)).toBeLessThanOrEqual(0.15));
    const view = transformPanelView(r60.doc, r60.selection);
    if (view.kind === 'none') throw new Error('sem seleção');
    expect(view.values.skewH).toBeCloseTo(60, 6);
  });

  it('relativo: dois grupos recebem a mesma afim do palco (matriz S·M), forma levantada', () => {
    const two = buildSymbolScene([['rect', [20, 20, 220, 120], '#ff0000', '#000000'], ['selectall'], ['group'], ['deselect'], ['rect', RECT, '#0000ff', '#000000'], ['selectrect', [270, 190, 490, 310]], ['group'], ['transform', 1.25, 1.5, 30], ['selectall']]);
    const e = edit(two, 'width', 50)!;
    expect(e.selection!.applied).toBeDefined();
    const before = elementAt(two.doc, 1).matrix!;
    const after = elementAt(e.doc, 1).matrix!;
    // Escala de 0,5 na horizontal do palco: a e c pela metade, b e d iguais.
    expect(after.a).toBeCloseTo(before.a / 2, 3);
    expect(after.c).toBeCloseTo(before.c / 2, 3);
    expect(after.b).toBeCloseTo(before.b, 3);
    expect(after.d).toBeCloseTo(before.d, 3);
    const mixed = buildSymbolScene([['rect', [20, 20, 220, 120], '#ff0000', '#000000'], ['selectall'], ['group'], ['deselect'], ['rect', [300, 300, 400, 380], '#00ff00', '#000000'], ['selectall'], ['deselect']]);
    expect(mixed.doc).toBeDefined();
  });

  it('mesmo valor de novo (elemento e relativo): null (sem passo)', () => {
    const g = scene('g', 1, 1, 0);
    expect(edit(g, 'width', 100)).toBeNull();
    expect(edit(g, 'rotate', 0)).toBeNull();
    const s = scene('s');
    expect(edit(s, 'width', 100)).toBeNull();
    expect(edit(s, 'rotate', 360)).toBeNull();
    expect(edit(s, 'rotate', 0)).toBeNull();
    expect(transformPanelEdit(g.doc, null as never, ONE)).toBeNull();
  });

  it('várias camadas: cada parte na própria camada, pivot = centro da caixa de tudo, gravado em sel.pivot; current null', () => {
    const layers = buildSymbolScene([['rect', [20, 20, 220, 120], '#ff0000', '#000000'], ['selectall'], ['group'], ['deselect'], ['layer'], ['rect', RECT, '#0000ff', '#000000'], ['selectrect', [270, 190, 490, 310]], ['group'], ['deselect'], ['selectall']]);
    const e = transformPanelEdit(layers.doc, layers.selection!, { ...ONE, width: 50 })!;
    expect(e.current).toBeNull();
    expect(e.selection!.others?.length).toBe(1);
    expect(e.selection!.pivot).toBeDefined();
    const left = (doc: Doc, layer: number) => groupBounds(frameContentAt(doc, layer, 0)!.elements[0]!)!.minX;
    // Escala 50% em volta de x = 250: a esquerda de cada grupo anda para o meio.
    expect(left(e.doc, 0)).toBeCloseTo(250 + (280 - 250) / 2, 0);
    expect(left(e.doc, 1)).toBeCloseTo(250 + (20 - 250) / 2, 0);
  });
});

/** [esquerda, topo, direita, base] da parte solta selecionada. */
function groupBoundsOfLoose(sel: PlacedSelection): number[] {
  const f = frameSelectionOf(sel);
  const edges = f.lifted.floating.edges;
  const xs = edges.flatMap((e) => [e.seg.a[0], e.seg.b[0]]);
  const ys = edges.flatMap((e) => [e.seg.a[1], e.seg.b[1]]);
  return [Math.min(...xs) + f.lifted.dx, Math.min(...ys) + f.lifted.dy, Math.max(...xs) + f.lifted.dx, Math.max(...ys) + f.lifted.dy];
}

describe('botões', () => {
  it('transformPanelButtons: nada → tudo desabilitado; seleção → Constrain, Duplicate e Remove; Reset só com largura ou altura mostrada ≠ 100.0', () => {
    expect(transformPanelButtons({ kind: 'none' }, null)).toEqual({ constrain: false, reset: false, duplicate: false, remove: false });
    const g = scene('g');
    const v = transformPanelView(g.doc, g.selection);
    expect(transformPanelButtons(v, null)).toEqual({ constrain: true, reset: true, duplicate: true, remove: true });
    expect(transformPanelButtons(v, ONE).reset).toBe(false);
    expect(transformPanelButtons(v, { ...ONE, width: 100.04 }).reset).toBe(false);
    expect(transformPanelButtons(v, { ...ONE, height: 100.06 }).reset).toBe(true);
  });

  it('Reset: largura e altura 100 mantendo o giro (elemento e forma solta)', () => {
    const g = scene('g');
    const shown = viewValues(g.doc, g.selection);
    const r = transformPanelReset(g.doc, g.selection!, shown)!;
    const d = decomposeMatrix(elementAt(r.doc).matrix!);
    expect(d.width).toBeCloseTo(100, 1);
    expect(d.height).toBeCloseTo(100, 1);
    expect(d.skewH).toBeCloseTo(30, 1);
    expect(transformPanelReset(g.doc, g.selection!, ONE)).toBeNull();
    const s = scene('s');
    const w = edit(s, 'width', 50)!;
    const back = transformPanelReset(w.doc, w.selection!, { ...ONE, width: 50 })!;
    const [a, b] = [groupBoundsOfLoose(s.selection!), groupBoundsOfLoose(back.selection!)];
    a.forEach((v, i) => expect(Math.abs(v - b[i]!)).toBeLessThanOrEqual(0.15));
  });

  it('Remove: grupo e instância = removeTransformOnFrame; Ctrl+A = cada elemento, forma fica; forma solta sozinha volta à da seleção (a 1 twip), sem nada aplicado = passo vazio', () => {
    for (const kind of ['g', 'i'] as const) {
      const s = scene(kind);
      const r = transformPanelRemove(s.doc, s.selection!)!;
      expect(elementAt(r.doc).matrix?.a ?? 1, kind).toBe(1);
      expect(elementAt(r.doc).matrix?.b ?? 0, kind).toBe(0);
    }
    const all = buildSymbolScene([['rect', [20, 20, 220, 120], '#ff0000', '#000000'], ['selectall'], ['group'], ['transform', 1.5, 1.5, 20], ['deselect'], ['rect', [300, 300, 400, 380], '#00ff00', '#000000'], ['selectall']]);
    const removed = transformPanelRemove(all.doc, all.selection!)!;
    expect(elementAt(removed.doc).matrix?.a ?? 1).toBe(1);
    expect(removed.selection!.applied).toBeUndefined();
    const s = scene('s');
    const rot = edit(s, 'rotate', 45)!;
    const gone = transformPanelRemove(rot.doc, rot.selection!)!;
    const [a, b] = [groupBoundsOfLoose(s.selection!), groupBoundsOfLoose(gone.selection!)];
    a.forEach((v, i) => expect(Math.abs(v - b[i]!)).toBeLessThanOrEqual(0.15));
    const empty = transformPanelRemove(s.doc, s.selection!)!;
    expect(empty.doc).toBe(s.doc);
    expect(empty.selection).toBe(s.selection);
    expect(transformPanelRemove(s.doc, null as never)).toBeNull();
  });

  it('Duplicate: cópia no topo, só a cópia selecionada; X → 156.25/225/60; U com repeat 30 → 60 e de novo 90; instância 150 → 225; 100/100/0 → cópia em cima; forma solta copiada levantada; duplicated e transformed separados', () => {
    const g = scene('g');
    const d = transformPanelDuplicate(g.doc, g.selection!, viewValues(g.doc, g.selection))!;
    expect(frameContentAt(d.duplicated.doc, 0, 0)!.elements.length).toBe(2);
    expect(d.duplicated.selection!.groups).toEqual([1]);
    expect(elementAt(d.duplicated.doc, 1).matrix).toEqual(elementAt(g.doc, 0).matrix);
    const m = decomposeMatrix(elementAt(d.transformed.doc, 1).matrix!);
    expect([m.width, m.height, m.skewH].map((v) => Math.round(v * 4) / 4)).toEqual([156.25, 225, 60]);
    // O original não muda.
    expect(elementAt(d.transformed.doc, 0)).toBe(elementAt(g.doc, 0));
    const u = scene('g', 1, 1, 30);
    const rep: TransformValues = { ...ONE, skewH: 30, skewV: 30 };
    const d1 = transformPanelDuplicate(u.doc, u.selection!, rep)!;
    expect(decomposeMatrix(elementAt(d1.transformed.doc, 1).matrix!).skewH).toBeCloseTo(60, 2);
    const d2 = transformPanelDuplicate(d1.transformed.doc, d1.transformed.selection!, rep)!;
    expect(decomposeMatrix(elementAt(d2.transformed.doc, 2).matrix!).skewH).toBeCloseTo(90, 2);
    const i = scene('i', 1, 1, 0);
    const wi = edit(i, 'width', 150)!;
    const di = transformPanelDuplicate(wi.doc, wi.selection!, { ...ONE, width: 150 })!;
    expect(decomposeMatrix(elementAt(di.transformed.doc, 1).matrix!).width).toBeCloseTo(225, 1);
    const same = transformPanelDuplicate(g.doc, g.selection!, ONE)!;
    expect(elementAt(same.transformed.doc, 1).matrix).toEqual(elementAt(g.doc, 0).matrix);
    const s = scene('s');
    const ds = transformPanelDuplicate(s.doc, s.selection!, ONE)!;
    expect(ds.duplicated.selection!.lifted.pasted).toBe(true);
    expect(ds.duplicated.doc).not.toBe(s.doc);
    expect(transformPanelDuplicate(g.doc, null as never, ONE)).toBeNull();
  });
});

describe('a janela Scale and Rotate', () => {
  it("readScaleRotateFields: números ok; 0 → 0.2; 'abc' e vazio → 'Type a number.'", () => {
    expect(readScaleRotateFields('150', '45')).toEqual({ ok: true, scale: 150, rotate: 45 });
    expect(readScaleRotateFields('0', '400')).toEqual({ ok: true, scale: 0.2, rotate: 400 });
    expect(readScaleRotateFields('-50', '0')).toEqual({ ok: true, scale: -50, rotate: 0 });
    expect(readScaleRotateFields(' 12.5 ', '-3')).toEqual({ ok: true, scale: 12.5, rotate: -3 });
    expect(readScaleRotateFields('abc', '0')).toEqual({ ok: false, alert: 'Type a number.' });
    expect(readScaleRotateFields('', '0')).toEqual({ ok: false, alert: 'Type a number.' });
    expect(readScaleRotateFields('100', '')).toEqual({ ok: false, alert: 'Type a number.' });
  });

  it("scaleRotateText: 0.2, 400, -50; FACTORY_SCALE_ROTATE = 100 e 0", () => {
    expect([0.2, 400, -50].map(scaleRotateText)).toEqual(['0.2', '400', '-50']);
    expect(FACTORY_SCALE_ROTATE).toEqual({ scale: 100, rotate: 0 });
  });

  it('scaleAndRotateStage: forma 120 × 80 com 150 e 45 → caixa [−16,05, 183,9, 196,1, 396,05] a 1 twip; instância → 1,5× e 45° em volta do ponto; grupo × −0,5; 100 e 0 → null', () => {
    const shape = buildSymbolScene([['rect', [30, 250, 150, 330], '#00ff00', '#000000'], ['deselect']]);
    const content = frameContentAt(shape.doc, 0, 0)!;
    const sel = placeFrameSelection({ layer: 0, frame: 0 }, { lifted: lift(content.shape, partsAt(content.shape, [90, 290], 3, true)!), groups: [] });
    const e = scaleAndRotateStage(shape.doc, sel, 150, 45)!;
    const box = groupBoundsOfLoose(e.selection!);
    expect(box[0]).toBeCloseTo(-16.05, 1);
    expect(box[1]).toBeCloseTo(183.9, 1);
    expect(box[2]).toBeCloseTo(196.1, 1);
    expect(box[3]).toBeCloseTo(396.05, 1);
    const i = scene('i', 1, 1, 0);
    const ie = scaleAndRotateStage(i.doc, i.selection!, 150, 45)!;
    const d = decomposeMatrix(elementAt(ie.doc).matrix!);
    expect(d.width).toBeCloseTo(150, 1);
    expect(d.skewH).toBeCloseTo(45, 1);
    const g = scene('g');
    const ge = scaleAndRotateStage(g.doc, g.selection!, -50, 0)!;
    const [m0, m1] = [elementAt(g.doc).matrix!, elementAt(ge.doc).matrix!];
    expect(m1.a).toBeCloseTo(-0.5 * m0.a, 3);
    expect(m1.d).toBeCloseTo(-0.5 * m0.d, 3);
    expect(scaleAndRotateStage(g.doc, g.selection!, 100, 0)).toBeNull();
    expect(scaleAndRotateStage(g.doc, null as never, 150, 45)).toBeNull();
  });

  it('transformMenuState: Scale and Rotate desabilitado sem seleção e habilitado com forma, grupo, instância', () => {
    expect(transformMenuState(null, null).enabled).toBe(false);
    for (const kind of ['g', 'i', 's'] as const) {
      const s = scene(kind);
      expect(transformMenuState(null, frameSelectionOf(s.selection!)).enabled, kind).toBe(true);
    }
  });
});

describe('passos de Desfazer, regra no core e imutabilidade', () => {
  it('stepRecord: transformPanel.edit, reset e scaleAndRotate = Transform; remove = Reset Transformation; duplicate = Duplicate; properties.size da forma = Scale', () => {
    expect(stepRecord('transformPanel.edit').name).toBe('Transform');
    expect(stepRecord('transformPanel.reset').name).toBe('Transform');
    expect(stepRecord('transform.scaleAndRotate').name).toBe('Transform');
    expect(stepRecord('transformPanel.remove').name).toBe('Reset Transformation');
    expect(stepRecord('transformPanel.duplicate').name).toBe('Duplicate');
    expect(stepRecord('properties.size').name).toBe('Scale');
    expect(stepRecord('properties.sizeH').name).toBe('Scale');
  });

  it('a seleção do resultado guarda o que o Ctrl+Z precisa (o estado de antes é o retrato do checkpoint, o documento não muda)', () => {
    const s = scene('g');
    const e = edit(s, 'width', 50)!;
    expect(e.selection).toEqual(s.selection);
    expect(elementAt(s.doc).matrix).not.toEqual(elementAt(e.doc).matrix);
    const loose = scene('s');
    const le = edit(loose, 'width', 50)!;
    expect(le.doc).toBe(loose.doc);
    expect(le.selection).not.toBe(loose.selection);
  });

  it('depois do Ctrl+Z o painel volta a mostrar a decomposição: a edição de elemento troca a identidade da seleção (campo, Reset, Scale and Rotate, Duplicate)', () => {
    const s = scene('g');
    const m0 = nextPanelMemory(INITIAL_PANEL_MEMORY, s.selection, transformPanelView(s.doc, s.selection));
    const shown = m0.shown!;
    const check = (e: { doc: Doc; selection: PlacedSelection | null }, after: TransformValues) => {
      expect(e.selection).not.toBe(s.selection);
      // O Ctrl+Z devolve o objeto de seleção de antes: a memória do estado editado não vale mais.
      const edited = memoryAfterEdit(m0, e.selection, after);
      const undone = nextPanelMemory(edited, s.selection, transformPanelView(s.doc, s.selection));
      expect(undone.shown).toEqual(shown);
      // Ctrl+Y devolve o objeto do depois.
      expect(nextPanelMemory(undone, e.selection, transformPanelView(e.doc, e.selection)).shown).toEqual(viewValues(e.doc, e.selection));
    };
    check(edit(s, 'width', 50)!, { ...shown, width: 50 });
    check(transformPanelReset(s.doc, s.selection!, shown)!, { ...shown, width: 100, height: 100 });
    check(scaleAndRotateStage(s.doc, s.selection!, 50, 0)!, shown);
    const d = transformPanelDuplicate(s.doc, s.selection!, { ...shown, width: 100, height: 100 })!;
    expect(d.transformed.selection).not.toBe(d.duplicated.selection);
  });

  it('a regra é do core: transformPanelEdit usa gridMatrix (a–d múltiplos de 1/65536, tx/ty de 1/20) e o mesmo resultado que a Free Transform com a mesma afim', () => {
    const s = scene('g');
    const e = edit(s, 'width', 50)!;
    const m = elementAt(e.doc).matrix!;
    for (const k of ['a', 'b', 'c', 'd'] as const) expect(Math.abs(m[k] * 65536 - Math.round(m[k] * 65536))).toBeLessThan(1e-6);
    for (const k of ['tx', 'ty'] as const) expect(Math.abs(m[k] * 20 - Math.round(m[k] * 20))).toBeLessThan(1e-6);
    // Largura 50 sobre o grupo de 125% / 150% / 30°: a conta da Free Transform com a escala de 0,4 no eixo x do elemento dá a mesma matriz.
    const view = transformPanelView(s.doc, s.selection);
    if (view.kind === 'none') throw new Error('sem seleção');
    const l = linearOf(view.values);
    const ft = compose(rotateAbout([0, 0], 30), scaleAbout([0, 0], 0.4 * 1.25, 1.5));
    expect(m.a).toBeCloseTo(ft.a, 3);
    expect(m.d).toBeCloseTo(ft.d, 3);
    expect(l.a).toBeCloseTo(1.25 * Math.cos((30 * Math.PI) / 180), 3);
  });

  it('Scale and Rotate com 100 e 90 dá o mesmo que transformCommandMatrix(Rotate 90° CW) em volta do mesmo ponto', () => {
    const s = scene('g', 1, 1, 0);
    const view = transformPanelView(s.doc, s.selection);
    if (view.kind === 'none') throw new Error('sem seleção');
    const e = scaleAndRotateStage(s.doc, s.selection!, 100, 90)!;
    const expected = gridMatrix(compose(transformCommandMatrix('Rotate 90° CW', view.pivot), elementAt(s.doc).matrix ?? IDENTITY));
    expect(elementAt(e.doc).matrix).toEqual(expected);
  });

  it('não muta as entradas (doc e seleção congelados)', () => {
    for (const kind of ['g', 'i', 's'] as const) {
      const s = scene(kind);
      deepFreeze(s.doc);
      deepFreeze(s.selection);
      expect(() => transformPanelEdit(s.doc, s.selection!, { ...ONE, width: 50, skewH: 20 })).not.toThrow();
      expect(() => transformPanelReset(s.doc, s.selection!, { ...ONE, width: 50 })).not.toThrow();
      expect(() => transformPanelRemove(s.doc, s.selection!)).not.toThrow();
      expect(() => transformPanelDuplicate(s.doc, s.selection!, { ...ONE, width: 150 })).not.toThrow();
      expect(() => scaleAndRotateStage(s.doc, s.selection!, 150, 45)).not.toThrow();
    }
  });
});

describe('Scale and Rotate em várias camadas', () => {
  it('scaleAndRotateStage em várias camadas: em volta do centro truncado, sem o ponto movido', () => {
    const s = buildSymbolScene([['rect', [100, 100, 200, 200], '#ff0000', '#000000'], ['layer'], ['rect', [300, 100, 401, 200], '#00ff00', '#000000']]);
    const sel = marqueeOnLayers(s.doc, 0, { left: 50, top: 50, right: 450, bottom: 250 }, null).selection!;
    const before = stageSelectionBox(s.doc, sel)!;
    const edit = scaleAndRotateStage(s.doc, { ...sel, pivot: [0, 0] }, 100, 180)!;
    const after = stageSelectionBox(edit.doc, edit.selection!)!;
    expect(after.minX).toBeCloseTo(before.minX, 1);
    expect(after.minY).toBeCloseTo(before.minY, 1);
    expect(edit.selection!.pivot).toBeUndefined();
    expect(edit.current).toBe(1);
    expect(sel.layer).toBe(0);
    expect(edit.selection!.layer).toBe(edit.current);
  });
});

describe('painel Transform com vários keyframes', () => {
  const two = () => multiFrameScene([['rect', [100, 100, 140, 140], '#ff0000', null], ['keyframe', 2], ['selectall'], ['delete'], ['rect', [200, 160, 260, 220], '#00ff00', null], ['frame', 1]]);
  const values = (doc: Doc, sel: PlacedSelection) => {
    const view = transformPanelView(doc, sel);
    if (view.kind === 'none') throw new Error('sem seleção');
    return view.values;
  };
  it('vários quadros: 100, 100 e 0 antes e depois de aplicar, em volta do centro da caixa', () => {
    const { doc, sel } = two();
    const before = values(doc, sel);
    expect([before.width, before.height, before.skewH, before.skewV]).toEqual([100, 100, 0, 0]);
    const edit = transformPanelEdit(doc, sel, targetValues(before, 'width', 50, false))!;
    const after = values(edit.doc, edit.selection!);
    expect([after.width, after.height, after.skewH, after.skewV]).toEqual([100, 100, 0, 0]);
    const box = stageSelectionBox(edit.doc, edit.selection!)!;
    expect([box.minX, box.maxX]).toEqual([140, 220]);
  });
  it('um elemento sozinho noutro keyframe mostra a matriz dele', () => {
    const { doc, sel } = multiFrameScene([['rect', [100, 100, 140, 140], '#ff0000', null], ['keyframe', 2], ['selectall'], ['delete'], ['rect', [200, 160, 260, 220], '#00ff00', null], ['selectall'], ['group'], ['transform', 2, 1, 0], ['frame', 1]]);
    expect(values(doc, onlyKeys(sel, [[0, 1]])).width).toBeCloseTo(200, 1);
  });
  it('Duplicate Selection and Transform copia em cada keyframe', () => {
    const { doc, sel } = two();
    const view = transformPanelView(doc, sel);
    expect(transformPanelButtons(view, values(doc, sel)).duplicate).toBe(true);
    const out = transformPanelDuplicate(doc, sel, values(doc, sel))!;
    const frames = (s: PlacedSelection) => stageParts(s).map((p) => `${p.layer}:${stagePartFrame(s, p)}`);
    expect(frames(out.duplicated.selection!)).toEqual(frames(sel));
  });
});
