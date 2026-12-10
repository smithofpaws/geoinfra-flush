// Os comandos do Shape Tween na Timeline: criar, tirar, Ease, Blend, habilitação, campo do Properties, F6 e F7 no meio do trecho, o que a grade
// desenha e o Reverse Frames com tween.
import { describe, expect, it } from 'vitest';
import { FACTORY_CLASSIC, isInterpolatedFrame, pickableLayers, type Doc, type Timeline } from './document';
import { frameContextMenu, frameMenuEnabled, reverseFrames } from './frameClipboard';
import { applyFrames, cellStageLayers, convertToKeyframes, insertFrames, insertKeyframeAt, removeFrames, rowMarks, type CellSelection, type FramesStageState } from './frames';
import { stepRecord } from './historyPanel';
import { drawingNotice, singleLayer } from './layers';
import { tweenState } from './shapeTween';
import { buildSymbolScene } from './symbolScenario';
import {
  classicStepOptions,
  classicTweenEnabled,
  clampEase,
  createClassicTween,
  createShapeTween,
  easeLabel,
  editTween,
  insertTweenMenu,
  keepTweenSymbols,
  keyframeForDrag,
  parseEase,
  parseTimes,
  planTweenCommand,
  planTweenEdit,
  removeTween,
  removeTweenEnabled,
  scrubEase,
  scrubTimes,
  setClassicTween,
  setKeyframeTween,
  shapeTweenEnabled,
  tweenField,
} from './tweenFrames';

/** Uma camada: retângulo no 1, oval no 20 (o original põe o keyframe de chegada em `end`). */
const RO = [['rect', [100, 100, 300, 250], '#ff0000', '#000000'], ['keyframe', 20], ['oval', [300, 100, 500, 300], '#0000ff', '#000000'], ['frame', 1]];
const docOf = (steps: unknown[][]): Doc => buildSymbolScene(steps).doc;
const tOf = (doc: Doc): Timeline => doc.timelines[0]!;
const rects = (t: Timeline, ...flat: number[]): CellSelection => {
  const rows: Record<string, { start: number; end: number }[]> = {};
  for (let i = 0; i < flat.length; i += 3) (rows[t.layers[flat[i]!]!.id] ??= []).push({ start: flat[i + 1]!, end: flat[i + 2]! });
  return { rows, anchor: null, origin: 'timeline' };
};
const must = <T>(v: T | null | undefined): T => {
  expect(v).not.toBeNull();
  expect(v).not.toBeUndefined();
  return v as T;
};

describe('createShapeTween e removeTween', () => {
  const t = tOf(docOf(RO));
  it('põe o tween no trecho de cada célula selecionada (no keyframe ou nos comuns), de Ease 0 e Distributive', () => {
    for (const frame of [0, 4, 18]) {
      const r = must(createShapeTween(t, rects(t, 0, frame, frame + 1), frame));
      expect(r.timeline.layers[0]!.keyframes.map((k) => k.tween)).toEqual(['shape', 'none']);
      expect(r.timeline.layers[0]!.keyframes[0]).not.toHaveProperty('ease');
      expect(r.stage).toBe('content');
      expect(r.cells).toEqual(rects(t, 0, frame, frame + 1));
    }
  });
  it('uma faixa 1 a 20 põe nos dois trechos e o do 20, de um quadro só, fica quebrado', () => {
    const r = must(createShapeTween(t, rects(t, 0, 0, 20), 0));
    expect(r.timeline.layers[0]!.keyframes.map((k) => k.tween)).toEqual(['shape', 'shape']);
    expect(tweenState(r.timeline.layers[0]!, 0)).toBe('shape');
    expect(tweenState(r.timeline.layers[0]!, 1)).toBe('broken');
  });
  it('shapeTweenEnabled exige fonte em todos os trechos tocados e nenhum com tween; sem célula e além do fim não', () => {
    expect(shapeTweenEnabled(t, null)).toBe(false);
    expect(shapeTweenEnabled(t, rects(t, 0, 30, 31))).toBe(false);
    expect(shapeTweenEnabled(t, rects(t, 0, 3, 4))).toBe(true);
    const grouped = tOf(docOf([['rect', [10, 10, 80, 80], '#ff0000', null], ['selectall'], ['group'], ['deselect'], ['keyframe', 20], ['frame', 1]]));
    expect(shapeTweenEnabled(grouped, rects(grouped, 0, 3, 4))).toBe(false);
    expect(classicTweenEnabled(grouped, rects(grouped, 0, 3, 4))).toBe(true);
    const empty = tOf(docOf([['keyframe', 20], ['frame', 1]]));
    expect(shapeTweenEnabled(empty, rects(empty, 0, 3, 4))).toBe(false);
    const done = must(createShapeTween(t, rects(t, 0, 3, 4), 3)).timeline;
    expect(shapeTweenEnabled(done, rects(done, 0, 3, 4))).toBe(false);
    expect(createShapeTween(done, rects(done, 0, 3, 4), 3)).toBeNull();
  });
  it('Remove Tween tira o tween e o Ease e o Blend de cada trecho tocado; sem tween é null', () => {
    const tweened = must(createShapeTween(t, rects(t, 0, 0, 1), 0)).timeline;
    const edited = must(editTween(tweened, rects(tweened, 0, 0, 1), 0, { kind: 'ease', value: 50 })).timeline;
    expect(removeTweenEnabled(edited, rects(edited, 0, 5, 6))).toBe(true);
    const gone = must(removeTween(edited, rects(edited, 0, 5, 6), 5)).timeline;
    expect(gone.layers[0]!.keyframes[0]!).not.toHaveProperty('tween', 'shape');
    expect(gone.layers[0]!.keyframes[0]).not.toHaveProperty('ease');
    expect(removeTween(t, rects(t, 0, 5, 6), 5)).toBeNull();
    const again = must(createShapeTween(gone, rects(gone, 0, 0, 1), 0)).timeline;
    expect(again.layers[0]!.keyframes[0]).not.toHaveProperty('ease');
  });
  it('insertTweenMenu e o menu da célula: com tween Remove Tween entra no lugar de Create Motion Tween e Shape e Classic desabilitam', () => {
    const cells = rects(t, 0, 5, 6);
    expect(insertTweenMenu(t, cells)).toEqual({ shapeTween: true, classicTween: true, removeTween: false });
    expect(frameContextMenu(t, cells)[0]).toBe('Create Motion Tween');
    expect(frameMenuEnabled(t, cells, false).has('Create Shape Tween')).toBe(true);
    const tweened = must(createShapeTween(t, cells, 5)).timeline;
    expect(insertTweenMenu(tweened, cells)).toEqual({ shapeTween: false, classicTween: false, removeTween: true });
    expect(frameContextMenu(tweened, cells)[0]).toBe('Remove Tween');
    expect(frameContextMenu(tweened, cells)).not.toContain('Create Motion Tween');
    const on = frameMenuEnabled(tweened, cells, false);
    expect(on.has('Remove Tween')).toBe(true);
    expect(on.has('Create Shape Tween')).toBe(false);
    expect(on.has('Create Classic Tween')).toBe(false);
  });
});

describe('Ease e Blend', () => {
  const tweened = must(createShapeTween(tOf(docOf(RO)), rects(tOf(docOf(RO)), 0, 0, 1), 0)).timeline;
  const cells = rects(tweened, 0, 5, 6);
  it('editTween: Ease preso a −100..100, Blend Angular, 0 e Distributive tiram a chave; o Enter sem mudança devolve resultado, sem tween null', () => {
    const k = (tl: Timeline) => tl.layers[0]!.keyframes[0]!;
    expect(k(must(editTween(tweened, cells, 5, { kind: 'ease', value: 250 })).timeline).ease).toBe(100);
    expect(k(must(editTween(tweened, cells, 5, { kind: 'ease', value: -40 })).timeline).ease).toBe(-40);
    const ang = must(editTween(tweened, cells, 5, { kind: 'blend', blend: 'angular' })).timeline;
    expect(k(ang).blend).toBe('angular');
    expect(k(must(editTween(ang, cells, 5, { kind: 'blend', blend: 'distributive' })).timeline)).not.toHaveProperty('blend');
    // O mesmo valor não grava, nos dois tipos de tween; 0 depois de outro valor tira a chave.
    expect(editTween(tweened, cells, 5, { kind: 'ease', value: 0 })).toBeNull();
    const eased = must(editTween(tweened, cells, 5, { kind: 'ease', value: -40 })).timeline;
    const back = must(editTween(eased, cells, 5, { kind: 'ease', value: 0 }));
    expect(k(back.timeline)).not.toHaveProperty('ease');
    expect(back.stage).toBe('keep');
    expect(editTween(tOf(docOf(RO)), rects(tOf(docOf(RO)), 0, 5, 6), 5, { kind: 'ease', value: 5 })).toBeNull();
  });
  it('clampEase, parseEase (inteiro para o zero, texto vale 0), scrubEase (1 por pixel, preso) e easeLabel', () => {
    expect([clampEase(250), clampEase(-250), clampEase(7)]).toEqual([100, -100, 7]);
    expect([parseEase('250'), parseEase('-3.9'), parseEase('3,9'), parseEase('abc'), parseEase(' 12 ')]).toEqual([100, -3, 3, 0, 12]);
    expect([scrubEase(10, 5.4), scrubEase(95, 20), scrubEase(-95, -20)]).toEqual([15, 100, -100]);
    expect([easeLabel(5), easeLabel(-5), easeLabel(0)]).toEqual(['out', 'in', null]);
  });
  it('tweenField: o primeiro trecho tocado com Shape Tween; null sem tween; quebrado marcado', () => {
    expect(tweenField(tweened, cells)).toEqual({ kind: 'shape', ease: 0, blend: 'distributive', broken: false });
    expect(tweenField(tOf(docOf(RO)), rects(tOf(docOf(RO)), 0, 5, 6))).toBeNull();
    const edited = must(editTween(tweened, cells, 5, { kind: 'ease', value: -30 })).timeline;
    expect(tweenField(edited, cells)).toEqual({ kind: 'shape', ease: -30, blend: 'distributive', broken: false });
    const broken = setKeyframeTween(tOf(docOf([['rect', [10, 10, 80, 80], '#ff0000', null], ['insertFrames', 19, 1], ['frame', 1]])), 0, 0, {});
    expect(tweenField(broken, rects(broken, 0, 5, 6))?.broken).toBe(true);
  });
  it('setKeyframeTween põe e tira o tween sem conferir a fonte', () => {
    const t = tOf(docOf(RO));
    const on = setKeyframeTween(t, 0, 7, { ease: 30, blend: 'angular' });
    expect(on.layers[0]!.keyframes[0]).toMatchObject({ tween: 'shape', ease: 30, blend: 'angular' });
    expect(setKeyframeTween(on, 0, 7, null).layers[0]!.keyframes[0]).toEqual(t.layers[0]!.keyframes[0]);
  });
});

describe('planos', () => {
  const doc = docOf(RO);
  const state = (cells: CellSelection | null, d: Doc = doc): FramesStageState => ({
    doc: d,
    selection: null,
    subselection: null,
    pen: null,
    scope: null,
    layers: singleLayer(0),
    parked: [],
    frame: 4,
    cells,
  } as unknown as FramesStageState);
  it('planTweenCommand e planTweenEdit gravam tween.create, tween.remove, tween.ease e tween.blend; null sem passo', () => {
    const cells = rects(tOf(doc), 0, 4, 5);
    const create = must(planTweenCommand(state(cells), 'createShapeTween'));
    expect(create.action).toBe('tween.create');
    expect(stepRecord(create.action).name).toBe('Create Shape Tween');
    const next = applyFrames(create.released, create.result);
    expect(tOf(next.doc).layers[0]!.keyframes[0]!.tween).toBe('shape');
    expect(next.selection).toBeNull();
    const ease = must(planTweenEdit(state(cells, next.doc), { kind: 'ease', value: 10 }));
    expect([ease.action, stepRecord(ease.action).name]).toEqual(['tween.ease', 'Frame Property']);
    const blend = must(planTweenEdit(state(cells, next.doc), { kind: 'blend', blend: 'angular' }));
    expect([blend.action, stepRecord(blend.action).name]).toEqual(['tween.blend', 'Frame Property']);
    const remove = must(planTweenCommand(state(cells, next.doc), 'removeTween'));
    expect(stepRecord(remove.action).name).toBe('Remove Tween');
    expect(planTweenCommand(state(cells, next.doc), 'createShapeTween')).toBeNull();
    expect(planTweenCommand(state(cells), 'removeTween')).toBeNull();
    expect(planTweenEdit(state(cells), { kind: 'ease', value: 3 })).toBeNull();
    expect(planTweenCommand(state(null), 'createShapeTween')).toBeNull();
  });
});

describe('F6, F7 e os outros comandos dentro do trecho', () => {
  const base = setKeyframeTween(tOf(docOf(RO)), 0, 0, { ease: 40, blend: 'angular' });
  it('F6 no 10 cria um keyframe com a forma interpolada, leva tipo, Ease e Blend e os dois trechos continuam com tween', () => {
    const r = must(convertToKeyframes(base, rects(base, 0, 9, 10), 9, 0, false));
    const keys = r.timeline.layers[0]!.keyframes;
    expect(keys.map((k) => [k.start, k.duration, k.tween])).toEqual([[0, 9, 'shape'], [9, 10, 'shape'], [19, 1, 'none']]);
    expect(keys[1]).toMatchObject({ ease: 40, blend: 'angular' });
    expect(keys[1]!.shape.edges.length).toBeGreaterThan(8);
    expect(keys[2]).not.toHaveProperty('ease');
    expect(tweenState(r.timeline.layers[0]!, 0)).toBe('shape');
  });
  it('F7 no 10 cria um keyframe vazio com o tween: os dois lados ficam quebrados', () => {
    const r = must(convertToKeyframes(base, rects(base, 0, 9, 10), 9, 0, true));
    const l = r.timeline.layers[0]!;
    expect(l.keyframes[1]!.shape.edges).toEqual([]);
    expect(l.keyframes[1]!.tween).toBe('shape');
    expect(tweenState(l, 0)).toBe('broken');
    expect(tweenState(l, 1)).toBe('broken');
  });
  it('F6 numa faixa do meio usa o tween original em cada quadro, pela camada de antes do comando', () => {
    const r = must(convertToKeyframes(base, rects(base, 0, 5, 8), 7, 0, false));
    const keys = r.timeline.layers[0]!.keyframes;
    expect(keys.filter((k) => k.tween === 'shape')).toHaveLength(4);
    const shapes = keys.slice(1, 4).map((k) => k.shape);
    expect(new Set(shapes).size).toBe(3);
  });
  it('Insert Keyframe no meio também leva o tween; F6 além do fim depois de um tween sem chegada fica sem tween nem Ease', () => {
    const r = must(insertKeyframeAt(base, rects(base, 0, 9, 10), 9, 0, false));
    expect(r.timeline.layers[0]!.keyframes[1]!.tween).toBe('shape');
    const noEnd = setKeyframeTween(tOf(docOf([['rect', [10, 10, 80, 80], '#ff0000', null], ['insertFrames', 19, 1], ['frame', 1]])), 0, 0, { ease: 20 });
    const out = must(convertToKeyframes(noEnd, rects(noEnd, 0, 25, 26), 25, 0, false));
    expect(out.timeline.layers[0]!.keyframes.at(-1)).toMatchObject({ start: 25, tween: 'none' });
    expect(out.timeline.layers[0]!.keyframes.at(-1)).not.toHaveProperty('ease');
  });
  it('F5 e Shift+F5 alongam e encurtam o trecho e o tween continua', () => {
    const grown = must(insertFrames(base, rects(base, 0, 9, 10), 9)).timeline.layers[0]!;
    expect(grown.keyframes.map((k) => [k.start, k.duration, k.tween])).toEqual([[0, 20, 'shape'], [20, 1, 'none']]);
    const shrunk = must(removeFrames(base, rects(base, 0, 9, 10), 9)).timeline.layers[0]!;
    expect(shrunk.keyframes.map((k) => [k.start, k.duration, k.tween])).toEqual([[0, 18, 'shape'], [18, 1, 'none']]);
  });
});

describe('a grade e o quadro interpolado', () => {
  const t = setKeyframeTween(tOf(docOf(RO)), 0, 0, {});
  it('rowMarks: o trecho com Shape Tween leva o estado e não tem o retângulo do último quadro; o quebrado também', () => {
    const marks = rowMarks(t, 0, null);
    expect(marks.spans.map((s) => s.tween)).toEqual(['shape', undefined]);
    expect(marks.ends).toEqual([]);
    const plain = rowMarks(tOf(docOf(RO)), 0, null);
    expect(plain.ends).toEqual([18]);
    const broken = setKeyframeTween(tOf(docOf([['rect', [10, 10, 80, 80], '#ff0000', null], ['insertFrames', 19, 1], ['frame', 1]])), 0, 0, {});
    expect(rowMarks(broken, 0, null).spans[0]!.tween).toBe('broken');
  });
  it('isInterpolatedFrame e pickableLayers: o meio do trecho não é pego; o keyframe e o de chegada sim', () => {
    const l = t.layers[0]!;
    expect([0, 1, 9, 18, 19].map((f) => isInterpolatedFrame(l, f))).toEqual([false, true, true, true, false]);
    expect([0, 9, 19].map((f) => pickableLayers(t, f))).toEqual([[0], [], [0]]);
    expect(cellStageLayers(t, rects(t, 0, 9, 10), 9)).toEqual([]);
    expect(cellStageLayers(t, rects(t, 0, 0, 1), 0)).toEqual([0]);
  });
  it('drawingNotice: o quadro interpolado abre o aviso só com OK; a camada travada vem primeiro', () => {
    const l = t.layers[0]!;
    expect(drawingNotice(l, 9)).toBe('interpolated');
    expect(drawingNotice(l, 0)).toBeNull();
    expect(drawingNotice({ ...l, locked: true }, 9)).toBe('blocked');
    expect(drawingNotice(undefined, 9)).toBeNull();
  });
});

describe('reverseFrames com tween', () => {
  const t = setKeyframeTween(tOf(docOf(RO)), 0, 0, { ease: 25 });
  const show = (tl: Timeline) => tl.layers[0]!.keyframes.map((k) => `${k.start + 1}+${k.duration}${k.tween === 'shape' ? 'T' : ''}`).join(' ');
  it('1 a 20: o trecho do 1 vira o do 20 com o tween na chegada antiga e a mesma duração (19)', () => {
    const r = must(reverseFrames(t, rects(t, 0, 0, 20), 0));
    expect(show(r.timeline)).toBe('1+19T 20+1');
    const [first, last] = r.timeline.layers[0]!.keyframes;
    expect(first!.ease).toBe(25);
    expect(first!.shape).toBe(t.layers[0]!.keyframes[1]!.shape);
    expect(last!.shape).toBe(t.layers[0]!.keyframes[0]!.shape);
    expect(last!.tween).toBe('none');
  });
  it('a chegada com mais de um quadro deixa o começo parado e o tween no último quadro dela', () => {
    const long = tOf(docOf([['rect', [100, 100, 300, 250], '#ff0000', '#000000'], ['keyframe', 11], ['oval', [300, 100, 500, 300], '#0000ff', '#000000'], ['insertFrames', 4, 11], ['frame', 1]]));
    const tw = setKeyframeTween(long, 0, 0, {});
    expect(show(tw)).toBe('1+10T 11+5');
    const r = must(reverseFrames(tw, rects(tw, 0, 0, 15), 0));
    expect(show(r.timeline)).toBe('1+4 5+10T 15+1');
  });
  it('tween com a chegada fora do intervalo inverte como trecho comum, sem o tween; sem tween é o de sempre', () => {
    const three = tOf(docOf([['rect', [10, 10, 50, 50], '#ff0000', null], ['keyframe', 5], ['oval', [60, 10, 100, 50], '#00ff00', null], ['keyframe', 10], ['rect', [10, 60, 50, 100], '#0000ff', null], ['frame', 1]]));
    const tw = setKeyframeTween(three, 0, 4, {});
    expect(show(tw)).toBe('1+4 5+5T 10+1');
    const r = must(reverseFrames(tw, rects(tw, 0, 0, 5), 0));
    expect(show(r.timeline)).toBe('1+5 6+4 10+1');
    expect(r.timeline.layers[0]!.keyframes.every((k) => k.tween === 'none')).toBe(true);
    const plain = must(reverseFrames(three, rects(three, 0, 0, 10), 0));
    expect(show(plain.timeline)).toBe('1+1 2+5 7+4');
  });
});

// ---- Classic Tween ----

describe('createClassicTween', () => {
  const INST = [['rect', [100, 100, 200, 160], '#3366cc', null], ['selectall'], ['symbol', 'graphic', 'Box', 'top left'], ['insertKeyframe', 20], ['frame', 1]];
  const hasInstance = (doc: Doc, frame: number): boolean => tOf(doc).layers[0]!.keyframes.find((k) => k.start === frame)!.elements.every((e) => !!e.instance);

  it('uma instância em cada ponta: o tween entra como está, de fábrica, sem símbolo novo', () => {
    const doc = docOf(INST);
    const t = tOf(doc);
    const made = must(createClassicTween(doc, rects(t, 0, 4, 5), 4));
    expect(made.doc.library).toHaveLength(1);
    const k = tOf(made.doc).layers[0]!.keyframes[0]!;
    expect(k.tween).toBe('classic');
    expect(k).not.toHaveProperty('classic');
    expect(k).not.toHaveProperty('ease');
    expect(made.result.stage).toBe('content');
    expect(made.result.timeline).toBe(tOf(made.doc));
  });

  it('forma solta nas duas pontas: viram "Tween 1" e "Tween 2" (gráficos, registro no centro da caixa sem traço, ponto no centro)', () => {
    const doc = docOf([['oval', [120, 100, 220, 170], '#ff9900', '#000000'], ['keyframe', 20], ['oval', [320, 100, 420, 170], '#ff9900', '#000000'], ['frame', 1]]);
    const made = must(createClassicTween(doc, rects(tOf(doc), 0, 0, 1), 0));
    expect((made.doc.library ?? []).map((i) => [i.name, i.symbolType])).toEqual([['Tween 1', 'graphic'], ['Tween 2', 'graphic']]);
    const [a, b] = tOf(made.doc).layers[0]!.keyframes;
    expect(a!.shape.edges).toHaveLength(0);
    expect(a!.elements).toHaveLength(1);
    expect(a!.elements[0]!.matrix).toEqual({ a: 1, b: 0, c: 0, d: 1, tx: 170, ty: 135 });
    expect(a!.elements[0]!.pivot).toEqual([0, 0]);
    expect(b!.elements[0]!.matrix!.tx).toBe(370);
    expect(a!.tween).toBe('classic');
  });

  it('partida vazia converte só a chegada; camada travada e escondida também convertem', () => {
    const doc = docOf([['insertFrames', 19, 1], ['keyframe', 20], ['rect', [10, 10, 80, 80], '#ff0000', null], ['frame', 1]]);
    const made = must(createClassicTween(doc, rects(tOf(doc), 0, 3, 4), 3));
    expect((made.doc.library ?? []).map((i) => i.name)).toEqual(['Tween 1']);
    expect(hasInstance(made.doc, 19)).toBe(true);
    const locked = docOf([['rect', [10, 10, 80, 80], '#ff0000', null], ['keyframe', 20], ['rect', [10, 10, 80, 80], '#ff0000', null], ['frame', 1]]);
    const t = tOf(locked);
    const hidden = { ...locked, timelines: [{ ...t, layers: [{ ...t.layers[0]!, locked: true, visible: false }] }] };
    expect(must(createClassicTween(hidden, rects(t, 0, 0, 1), 0)).doc.library).toHaveLength(2);
  });

  it('o nome é o menor "Tween N" livre; trecho com tween, sem célula e além do fim: null', () => {
    const doc = docOf([['oval', [120, 100, 220, 170], '#ff9900', null], ['keyframe', 20], ['oval', [320, 100, 420, 170], '#ff9900', null], ['frame', 1]]);
    const t = tOf(doc);
    const taken = { ...doc, library: [{ id: 'sym-9', name: 'tween 1', symbolType: 'graphic' as const, timeline: { name: 'tween 1', layers: [] } }] };
    expect((must(createClassicTween(taken, rects(t, 0, 0, 1), 0)).doc.library ?? []).map((i) => i.name)).toEqual(['tween 1', 'Tween 2', 'Tween 3']);
    const made = must(createClassicTween(doc, rects(t, 0, 0, 1), 0));
    expect(createClassicTween(made.doc, rects(tOf(made.doc), 0, 3, 4), 3)).toBeNull();
    expect(createClassicTween(doc, null, 0)).toBeNull();
    expect(createClassicTween(doc, rects(t, 0, 30, 31), 30)).toBeNull();
  });

  it('removeTween tira o tween e todas as opções', () => {
    const doc = docOf(INST);
    const classic = setClassicTween(doc, 0, 0, { rotate: 'cw', times: 2, ease: 30 });
    expect(tOf(classic).layers[0]!.keyframes[0]).toMatchObject({ tween: 'classic', ease: 30, classic: { rotate: 'cw', times: 2 } });
    const r = must(removeTween(tOf(classic), rects(tOf(classic), 0, 3, 4), 3));
    const k = r.timeline.layers[0]!.keyframes[0]!;
    expect(k.tween).toBe('none');
    expect(k).not.toHaveProperty('classic');
    expect(k).not.toHaveProperty('ease');
  });

  it('insertTweenMenu e frameMenuEnabled: Classic Tween habilitado com conteúdo, Remove Tween só com tween', () => {
    const doc = docOf(INST);
    const t = tOf(doc);
    expect(insertTweenMenu(t, rects(t, 0, 4, 5))).toEqual({ shapeTween: false, classicTween: true, removeTween: false });
    const made = must(createClassicTween(doc, rects(t, 0, 4, 5), 4));
    expect(insertTweenMenu(tOf(made.doc), rects(tOf(made.doc), 0, 4, 5))).toEqual({ shapeTween: false, classicTween: false, removeTween: true });
    expect(frameMenuEnabled(t, rects(t, 0, 4, 5), false).has('Create Classic Tween')).toBe(true);
  });
});

describe('editTween e tweenField do Classic', () => {
  const INST = [['rect', [100, 100, 200, 160], '#3366cc', null], ['selectall'], ['symbol', 'graphic', 'Box', 'top left'], ['insertKeyframe', 20], ['frame', 1], ['ctween', 1]];
  const t0 = tOf(docOf(INST));
  const cells = rects(t0, 0, 4, 5);
  const k = (t: Timeline) => t.layers[0]!.keyframes[0]!;

  it('o campo mostra as opções de fábrica; quebrado marcado', () => {
    expect(tweenField(t0, cells)).toEqual({ kind: 'classic', ease: 0, custom: false, rotate: 'auto', times: 0, scale: true, sync: true, snap: true, orient: false, broken: false, duration: 19 });
    const noEnd = tOf(docOf([['rect', [10, 10, 80, 80], null, '#000000'], ['selectall'], ['symbol', 'graphic', 'B', 'top left'], ['insertFrames', 19, 1], ['frame', 1], ['ctween', 1]]));
    expect((tweenField(noEnd, rects(noEnd, 0, 4, 5)) as { broken: boolean }).broken).toBe(true);
  });

  it('Rotate: CW com 0 voltas põe 1, CCW mantém, None e Auto põem 0', () => {
    const cw = must(editTween(t0, cells, 4, { kind: 'rotate', rotate: 'cw' })).timeline;
    expect(k(cw).classic).toMatchObject({ rotate: 'cw', times: 1 });
    const ccw = must(editTween(cw, cells, 4, { kind: 'rotate', rotate: 'ccw' })).timeline;
    expect(k(ccw).classic).toMatchObject({ rotate: 'ccw', times: 1 });
    const two = must(editTween(ccw, cells, 4, { kind: 'times', value: 2 })).timeline;
    expect(k(must(editTween(two, cells, 4, { kind: 'rotate', rotate: 'cw' })).timeline).classic).toMatchObject({ rotate: 'cw', times: 2 });
    expect(k(must(editTween(two, cells, 4, { kind: 'rotate', rotate: 'none' })).timeline).classic).toMatchObject({ rotate: 'none', times: 0 });
    const auto = must(editTween(cw, cells, 4, { kind: 'rotate', rotate: 'auto' })).timeline;
    expect(k(auto)).not.toHaveProperty('classic');
    expect(editTween(t0, cells, 4, { kind: 'times', value: 3 })).toBeNull();
    expect(editTween(t0, cells, 4, { kind: 'rotate', rotate: 'auto' })).toBeNull();
  });

  it('Scale, Sync e Snap; o mesmo valor não grava', () => {
    const off = must(editTween(t0, cells, 4, { kind: 'scale', on: false })).timeline;
    expect(k(off).classic).toMatchObject({ scale: false });
    expect(editTween(off, cells, 4, { kind: 'scale', on: false })).toBeNull();
    expect(editTween(t0, cells, 4, { kind: 'sync', on: true })).toBeNull();
    expect(k(must(editTween(t0, cells, 4, { kind: 'snap', on: false })).timeline).classic).toMatchObject({ snap: false });
  });

  it('Ease desliga o Custom Ease e o campo mostra "-" (custom) com ele ligado; o OK do Custom Ease sempre grava', () => {
    const ce = { single: true, curves: { all: [[0, 0], [0.25, 0], [0.4, 0.5], [0.5, 0.5], [0.6, 0.5], [0.75, 1], [1, 1]] as const } };
    const withCe = must(editTween(t0, cells, 4, { kind: 'customEase', ease: ce as never })).timeline;
    expect(tweenField(withCe, cells)).toMatchObject({ kind: 'classic', custom: true });
    expect(must(editTween(withCe, cells, 4, { kind: 'customEase', ease: ce as never })).stage).toBe('keep');
    const eased = must(editTween(withCe, cells, 4, { kind: 'ease', value: 0 })).timeline;
    expect(k(eased)).not.toHaveProperty('classic');
    expect(editTween(t0, cells, 4, { kind: 'ease', value: 0 })).toBeNull();
    expect(k(must(editTween(t0, cells, 4, { kind: 'ease', value: 250 })).timeline).ease).toBe(100);
  });

  it('o Blend não vale no Classic; parseTimes e scrubTimes', () => {
    expect(editTween(t0, cells, 4, { kind: 'blend', blend: 'angular' })).toBeNull();
    expect([parseTimes('2'), parseTimes('-3'), parseTimes('2,9'), parseTimes('x'), parseTimes('5000')]).toEqual([2, 0, 2, 0, 999]);
    expect([scrubTimes(1, 3.4), scrubTimes(1, -5), scrubTimes(998, 5)]).toEqual([4, 0, 999]);
  });
});

describe('planos, keyframeForDrag e keepTweenSymbols', () => {
  const state = (doc: Doc, cells: CellSelection, frame: number): FramesStageState => ({
    doc, selection: null, subselection: null, pen: null, scope: null, layers: singleLayer(0), parked: [], frame, cells,
  });
  const SHAPES = [['oval', [120, 100, 220, 170], '#ff9900', null], ['keyframe', 20], ['oval', [320, 100, 420, 170], '#ff9900', null], ['frame', 1]];

  it('planTweenCommand: Create Classic Tween grava ctween.create (keepsLibrary) com a Library nova em released.doc; Remove Tween, tween.remove; sem passo: null', () => {
    const doc = docOf(SHAPES);
    const plan = must(planTweenCommand(state(doc, rects(tOf(doc), 0, 3, 4), 3), 'createClassicTween', 1_800_000_000));
    expect(plan.action).toBe('ctween.create');
    expect(stepRecord(plan.action).keepsLibrary).toBe(true);
    expect(plan.released.doc.library).toHaveLength(2);
    expect(plan.released.doc.library![0]!.modified).toBe(1_800_000_000);
    const applied = applyFrames(plan.released, plan.result);
    const rm = must(planTweenCommand(state(applied.doc, rects(tOf(applied.doc), 0, 3, 4), 3), 'removeTween'));
    expect(rm.action).toBe('tween.remove');
    expect(planTweenCommand(state(applied.doc, rects(tOf(applied.doc), 0, 3, 4), 3), 'createClassicTween')).toBeNull();
  });

  it('planTweenEdit: ease → tween.ease, rotate/times/scale/sync/snap → ctween.property, customEase → ctween.customEase', () => {
    const doc = setClassicTween(docOf(SHAPES), 0, 0, {});
    const s = state(doc, rects(tOf(doc), 0, 3, 4), 3);
    expect(planTweenEdit(s, { kind: 'ease', value: 30 })!.action).toBe('tween.ease');
    expect(planTweenEdit(s, { kind: 'rotate', rotate: 'ccw' })!.action).toBe('ctween.property');
    expect(planTweenEdit(s, { kind: 'snap', on: false })!.action).toBe('ctween.property');
    expect(planTweenEdit(s, { kind: 'customEase', ease: { single: true, curves: {} } })!.action).toBe('ctween.customEase');
    expect(planTweenEdit(s, { kind: 'ease', value: 0 })).toBeNull();
  });

  it('keyframeForDrag: o keyframe do F6 no quadro do meio com o elemento selecionado; fora do meio de um Classic Tween, null', () => {
    const doc = setClassicTween(docOf(SHAPES), 0, 0, {});
    const mid = must(keyframeForDrag(state(doc, rects(tOf(doc), 0, 9, 10), 9), 0));
    expect(mid.action).toBe('ctween.dragKeyframe');
    const l = tOf(mid.state.doc).layers[0]!;
    expect(l.keyframes.map((k) => [k.start, k.tween])).toEqual([[0, 'classic'], [9, 'classic'], [19, 'none']]);
    expect(l.keyframes[1]!.elements).toHaveLength(1);
    expect(mid.state.selection).not.toBeNull();
    expect(mid.state.selection!.groups).toEqual([0]);
    expect(keyframeForDrag(state(doc, rects(tOf(doc), 0, 0, 1), 0), 0)).toBeNull();
    expect(keyframeForDrag(state(docOf(RO), rects(tOf(docOf(RO)), 0, 5, 6), 5), 0)).toBeNull();
  });

  it('keepTweenSymbols devolve os itens do passo com keepsLibrary e nenhum outro', () => {
    const doc = docOf(SHAPES);
    const made = must(createClassicTween(doc, rects(tOf(doc), 0, 0, 1), 0));
    const undone = [{ before: doc, after: made.doc, keepsLibrary: true as const }];
    const kept = keepTweenSymbols(doc, undone);
    expect((kept.library ?? []).map((i) => i.name)).toEqual(['Tween 1', 'Tween 2']);
    expect(keepTweenSymbols(kept, undone)).toBe(kept);
    expect(keepTweenSymbols(doc, [{ before: doc, after: made.doc }])).toBe(doc);
    expect(keepTweenSymbols(doc, [])).toBe(doc);
  });
});

describe('Orient to path: editTween, tweenField e o F6 no meio de um trecho guiado', () => {
  const INST = [['rect', [100, 100, 200, 160], '#3366cc', null], ['selectall'], ['symbol', 'graphic', 'Box', 'top left'], ['insertKeyframe', 20], ['frame', 1], ['ctween', 1]];
  const t0 = tOf(docOf(INST));
  const cells = rects(t0, 0, 4, 5);

  it('a caixa liga e desliga: grava Frame Property, a chave só existe ligada e desligar volta ao de fábrica', () => {
    const on = must(editTween(t0, cells, 4, { kind: 'orient', on: true }));
    expect(on.timeline.layers[0]!.keyframes[0]!.classic).toEqual({ ...FACTORY_CLASSIC, orient: true });
    expect(tweenField(on.timeline, cells)).toMatchObject({ kind: 'classic', orient: true });
    const off = must(editTween(on.timeline, cells, 4, { kind: 'orient', on: false }));
    expect(off.timeline.layers[0]!.keyframes[0]).not.toHaveProperty('classic');
    // O mesmo valor não grava.
    expect(editTween(t0, cells, 4, { kind: 'orient', on: false })).toBeNull();
    expect(editTween(on.timeline, cells, 4, { kind: 'orient', on: true })).toBeNull();
  });

  it('o passo é Frame Property e o passo ctween aceita orient', () => {
    const state = { doc: docOf(INST), cells, frame: 4 } as unknown as FramesStageState;
    const planned = planTweenEdit(state, { kind: 'orient', on: true });
    expect(planned && stepRecord(planned.action).name).toBe('Frame Property');
    expect(setClassicTween(docOf(INST.slice(0, -1)), 0, 0, classicStepOptions({ orient: true })).timelines[0]!.layers[0]!.keyframes[0]!.classic).toMatchObject({ orient: true });
    expect(classicStepOptions({ orient: false })).toEqual({});
  });
});
