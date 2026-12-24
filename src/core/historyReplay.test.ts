import { describe, expect, it } from 'vitest';
import { frameContentAt, type Doc } from './document';
import { buildFrameScene } from './frameScenario';
import { frameSelectionOf, selectAllContent } from './group';
import type { HistoryRow } from './history';
import {
  HISTORY_TEXTS,
  NO_PICK,
  canReplay,
  chooseHistoryView,
  dropLooseFills,
  historyMenuItems,
  historyRowTexts,
  historyViewOfLabel,
  isReplayableRow,
  pickRange,
  pickRow,
  planReplay,
  replayStepAction,
  runReplay,
  stepArguments,
  shiftPick,
  visiblePick,
} from './historyReplay';
import { commitStageSelection, selectAllOnLayers, stageSelectionBox, transformStageCommand } from './multiLayer';
import type { ReplayOp } from './replayOp';
import { lift, moveSelection, placeStageSelection, stageParts } from './selection';
import { summarizeShape } from './shape';

/** Congela o objeto inteiro: qualquer escrita nele passa a lançar. */
function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value as object)) deepFreeze(v);
  }
  return value;
}

const move = (dx: number, dy: number): ReplayOp => ({ kind: 'move', dx, dy });
const fill = (color: string): ReplayOp => ({ kind: 'fillColor', color });
const row = (name: string, replay?: readonly ReplayOp[], id = 0): HistoryRow => ({ id, name, undone: false, ...(replay ? { replay } : {}) });

/** O retângulo 120x100 com traço preto e preenchimento #3366cc, com tudo selecionado. */
function rectangleScene() {
  const { doc } = buildFrameScene([['rect', [300, 40, 420, 140], '#3366cc', '#000000']]);
  const picked = selectAllOnLayers(doc, 0);
  return { doc, selection: picked.selection! };
}
/** As cores de preenchimento do desenho depois de soltar a seleção (a cor repintada vive na seleção levantada até soltar). */
const fillsOf = (doc: Doc, sel: ReturnType<typeof rectangleScene>['selection'] | null) => Object.keys(summarizeShape(frameContentAt(commitStageSelection(doc, sel), 0, 0)!.shape).fills);
const strokeBox = (doc: Doc, sel: ReturnType<typeof rectangleScene>['selection']) => stageSelectionBox(doc, sel)!;

describe('escolher linhas', () => {
  it('pickRow: clique, Ctrl alterna, Shift estende da âncora', () => {
    let p = pickRow(NO_PICK, 2, { ctrl: false, shift: false });
    expect(p).toEqual({ rows: [2], anchor: 2 });
    p = pickRow(p, 5, { ctrl: true, shift: false });
    expect(p).toEqual({ rows: [2, 5], anchor: 5 });
    p = pickRow(p, 2, { ctrl: true, shift: false });
    expect(p).toEqual({ rows: [5], anchor: 2 });
    p = pickRow(pickRow(NO_PICK, 1, { ctrl: false, shift: false }), 4, { ctrl: false, shift: true });
    expect(p).toEqual({ rows: [1, 2, 3, 4], anchor: 1 });
    expect(pickRow(p, 0, { ctrl: false, shift: true })).toEqual({ rows: [0, 1], anchor: 1 });
    expect(pickRow(NO_PICK, 3, { ctrl: false, shift: true })).toEqual({ rows: [3], anchor: 3 });
  });
  it('pickRange em qualquer ordem', () => {
    expect(pickRange(1, 3)).toEqual({ rows: [1, 2, 3], anchor: 1 });
    expect(pickRange(3, 1)).toEqual({ rows: [1, 2, 3], anchor: 3 });
  });
  it('visiblePick tira posições que sumiram (ação nova com esmaecidas)', () => {
    const p = pickRange(1, 4);
    expect(visiblePick(p, 10)).toBe(p);
    expect(visiblePick(p, 3)).toEqual({ rows: [1, 2], anchor: 1 });
    expect(visiblePick(p, 1)).toEqual({ rows: [], anchor: null });
  });
});

describe('shiftPick', () => {
  it('shiftPick: as linhas azuis sobem com o corte; as que saíram somem', () => {
    const p = pickRange(1, 4);
    expect(shiftPick(p, 0)).toBe(p);
    expect(shiftPick(p, 2)).toEqual({ rows: [0, 1, 2], anchor: null });
    expect(shiftPick(pickRange(3, 5), 2)).toEqual({ rows: [1, 2, 3], anchor: 1 });
    expect(shiftPick(p, 9)).toEqual({ rows: [], anchor: null });
  });
});

describe('o que dá para repetir', () => {
  const rows = [row('Fill Color', [fill('#ff0000')]), row('Pencil', [move(1, 1)]), row('Rectangle'), row('Move', [move(21, 10)])];
  it('isReplayableRow: sem o × e com replay', () => {
    expect(rows.map(isReplayableRow)).toEqual([true, false, false, true]);
  });
  it('canReplay falso só com linhas do × ou sem replay', () => {
    expect(canReplay(rows, pickRow(NO_PICK, 1, { ctrl: false, shift: false }))).toBe(false);
    expect(canReplay(rows, pickRow(NO_PICK, 2, { ctrl: false, shift: false }))).toBe(false);
    expect(canReplay(rows, pickRange(0, 2))).toBe(true);
    expect(canReplay(rows, NO_PICK)).toBe(false);
    expect(canReplay(rows, { rows: [40], anchor: null })).toBe(false);
  });
  it('planReplay: uma linha dá o nome do passo, duas dão Replay Steps, skipped conta as puladas', () => {
    expect(planReplay(rows, pickRow(NO_PICK, 0, { ctrl: false, shift: false }))).toEqual({ ops: [fill('#ff0000')], skipped: 0, action: 'paint.fillColor' });
    expect(planReplay(rows, pickRow(NO_PICK, 3, { ctrl: false, shift: false }))?.action).toBe('selection.move');
    const two = planReplay(rows, { rows: [0, 3], anchor: 3 })!;
    expect(two.action).toBe('history.replay');
    expect(two.ops).toEqual([fill('#ff0000'), move(21, 10)]);
    expect(two.skipped).toBe(0);
    expect(planReplay(rows, pickRange(0, 3))).toMatchObject({ skipped: 2, action: 'history.replay' });
    expect(planReplay(rows, pickRow(NO_PICK, 1, { ctrl: false, shift: false }))).toBeNull();
  });
  it('planReplay do Copy Steps pula as linhas do × e conta skipped', () => {
    const plan = planReplay(rows, { rows: [0, 1, 3], anchor: 0 })!;
    expect(plan.skipped).toBe(1);
    expect(plan.ops).toEqual([fill('#ff0000'), move(21, 10)]);
  });
  it('replayStepAction por tipo de op', () => {
    expect(replayStepAction(move(1, 1))).toBe('selection.move');
    expect(replayStepAction(fill('#000000'))).toBe('paint.fillColor');
    expect(replayStepAction({ kind: 'transform', command: 'Rotate 90° CW' })).toBe('transform.rotate90CW');
    expect(replayStepAction({ kind: 'transform', command: 'Flip Horizontal' })).toBe('transform.flipHorizontal');
  });
});

describe('runReplay', () => {
  it('Fill Color solta o preenchimento e o traço fica', () => {
    const { doc, selection } = rectangleScene();
    const run = runReplay(doc, selection, [fill('#ff0000')]);
    expect(fillsOf(run.doc, run.selection)).toEqual(['#ff0000']);
    const parts = stageParts(run.selection);
    expect(parts).toHaveLength(1);
    expect(parts[0]!.selection.lifted.parts.fills.size).toBe(0);
    expect(parts[0]!.selection.lifted.parts.strokes.size).toBeGreaterThan(0);
    expect(run.missingSelection).toBe(false);
  });
  it('Fill Color + Move: o preenchimento fica no lugar e só o traço anda', () => {
    const { doc, selection } = rectangleScene();
    const before = strokeBox(doc, selection);
    const run = runReplay(doc, selection, [fill('#ff0000'), move(21, 10)]);
    expect(fillsOf(run.doc, run.selection)).toEqual(['#ff0000']);
    const after = stageSelectionBox(run.doc, run.selection!)!;
    expect(after.minX - before.minX).toBeCloseTo(21, 5);
    expect(after.minY - before.minY).toBeCloseTo(10, 5);
    // O preenchimento não andou: o desenho solto do quadro ainda o tem onde estava.
    const area = Object.values(summarizeShape(frameContentAt(commitStageSelection(run.doc, run.selection), 0, 0)!.shape).fills)[0]!.area;
    expect(area).toBeCloseTo(12000, 0);
  });
  it('só o preenchimento escolhido deixa a seleção vazia e a Move falta seleção', () => {
    const { doc, selection } = rectangleScene();
    const original = selection.lifted.original;
    const only = placeStageSelection(0, [{ layer: 0, selection: { lifted: lift(original, { fills: selection.lifted.parts.fills, strokes: new Set<number>() }), groups: [] } }], 0)!;
    const run = runReplay(doc, only, [fill('#ff0000'), move(20, 0)]);
    expect(run.selection).toBeNull();
    expect(run.missingSelection).toBe(true);
    expect(fillsOf(run.doc, run.selection)).toEqual(['#ff0000']);
  });
  it('sem seleção: Fill Color não muda nada, Move marca missingSelection', () => {
    const { doc } = rectangleScene();
    const fillOnly = runReplay(doc, null, [fill('#ff0000')]);
    expect(fillOnly.doc).toBe(doc);
    expect(fillOnly.selection).toBeNull();
    expect(fillOnly.missingSelection).toBe(false);
    const withMove = runReplay(doc, null, [fill('#ff0000'), move(20, 0), move(1, 1)]);
    expect(withMove.doc).toBe(doc);
    expect(withMove.missingSelection).toBe(true);
    expect(runReplay(doc, null, [{ kind: 'transform', command: 'Rotate 90° CW' }]).missingSelection).toBe(true);
  });
  it('com grupo: Fill Color não muda o grupo', () => {
    const { doc } = buildFrameScene([['rect', [300, 40, 420, 140], '#3366cc', '#000000'], ['selectall'], ['group']]);
    const picked = selectAllOnLayers(doc, 0);
    const run = runReplay(doc, picked.selection, [fill('#ff0000')]);
    expect(run.doc).toBe(doc);
    expect(run.selection).toBe(picked.selection);
  });
  it('Rotate 90 gira a seleção', () => {
    const { doc, selection } = rectangleScene();
    const before = stageSelectionBox(doc, selection)!;
    const run = runReplay(doc, selection, [{ kind: 'transform', command: 'Rotate 90° CW' }]);
    const after = stageSelectionBox(run.doc, run.selection!)!;
    expect(after.maxX - after.minX).toBeCloseTo(before.maxY - before.minY, 1);
    expect(after.maxY - after.minY).toBeCloseTo(before.maxX - before.minX, 1);
  });
  it('dropLooseFills numa seleção movida assenta antes', () => {
    const { doc, selection } = rectangleScene();
    const content = frameContentAt(doc, 0, 0)!;
    const sel = frameSelectionOf(selection);
    const moved = { ...sel, lifted: moveSelection(sel.lifted, 30, 0) };
    const edit = dropLooseFills(content, moved);
    expect(edit.content.shape).not.toBe(content.shape);
    expect(edit.selection!.lifted.parts.fills.size).toBe(0);
    expect(edit.selection!.lifted.parts.strokes.size).toBeGreaterThan(0);
    // Sem preenchimento escolhido: tudo igual.
    const strokeOnly = { ...sel, lifted: { ...sel.lifted, parts: { fills: new Set<string>(), strokes: sel.lifted.parts.strokes } } };
    expect(dropLooseFills(content, strokeOnly)).toEqual({ content, selection: strokeOnly });
    void selectAllContent;
  });
  it('não muda o que recebe', () => {
    const { doc, selection } = rectangleScene();
    deepFreeze(doc);
    deepFreeze(selection);
    expect(() => runReplay(doc, selection, [fill('#ff0000'), move(21, 10), { kind: 'transform', command: 'Flip Horizontal' }])).not.toThrow();
  });
});

describe('o menu do painel e o View', () => {
  const labels = (items: ReturnType<typeof historyMenuItems>) => items.map((i) => (i === 'separator' ? '-' : i.label));
  it('historyMenuItems: três primeiros desabilitados sem linha repetível', () => {
    expect(labels(historyMenuItems(false, 'default'))).toEqual(['Replay Steps', 'Copy Steps', 'Save As Command...', '-', 'View', '-', 'Clear History', '-', 'Help', '-', 'Close', 'Close Group']);
    const off = historyMenuItems(false, 'default');
    expect(off.slice(0, 3).every((i) => i !== 'separator' && i.disabled)).toBe(true);
    const on = historyMenuItems(true, 'default');
    expect(on.slice(0, 3).some((i) => i !== 'separator' && i.disabled)).toBe(false);
    const save = on[2];
    expect(save !== 'separator' && save!.inert).toBe(true);
    const clear = on[6];
    expect(clear !== 'separator' && clear!.disabled).toBeUndefined();
  });
  it('o View traz as cinco opções com a marca na escolhida', () => {
    const view = historyMenuItems(true, 'argumentsInTooltip')[4];
    if (!view || view === 'separator' || !view.submenu) throw new Error('sem View');
    expect(labels(view.submenu)).toEqual(['Default', 'Arguments in Panel', 'JavaScript in Panel', '-', 'Arguments in Tooltip', 'JavaScript in Tooltip']);
    const marked = view.submenu.filter((i) => i !== 'separator' && i.checked).map((i) => (i as { label: string }).label);
    expect(marked).toEqual(['Arguments in Tooltip']);
    expect(historyViewOfLabel('Arguments in Panel')).toBe('argumentsInPanel');
    expect(historyViewOfLabel('Clear History')).toBeUndefined();
  });
  it('chooseHistoryView: JavaScript inertes', () => {
    expect(chooseHistoryView('default', 'argumentsInPanel')).toBe('argumentsInPanel');
    expect(chooseHistoryView('argumentsInPanel', 'argumentsInTooltip')).toBe('argumentsInTooltip');
    expect(chooseHistoryView('argumentsInPanel', 'javascriptInPanel')).toBe('argumentsInPanel');
    expect(chooseHistoryView('default', 'javascriptInTooltip')).toBe('default');
  });
  it('stepArguments: Move e Fill Color', () => {
    expect(stepArguments(row('Move', [move(21, 10)]))).toBe('Move: {x:21, y:10}');
    expect(stepArguments(row('Move', [move(20.5, 0.25)]))).toBe('Move: {x:20.5, y:0.25}');
    expect(stepArguments(row('Fill Color', [fill('#FF0000')]))).toBe("Fill Color: '#ff0000'");
    expect(stepArguments(row('Rectangle'))).toBe('Rectangle');
    expect(stepArguments(row('Replay Steps', [fill('#ff0000'), move(1, 1)]))).toBe('Replay Steps');
    expect(stepArguments(row('Rotate', [{ kind: 'transform', command: 'Rotate 90° CW' }]))).toBe('Rotate');
  });
  it('historyRowTexts por modo', () => {
    const r = row('Move', [move(21, 10)]);
    expect(historyRowTexts(r, 'default')).toEqual({ label: 'Move', tip: 'Move: {x:21, y:10}' });
    expect(historyRowTexts(r, 'argumentsInPanel')).toEqual({ label: 'Move: {x:21, y:10}', tip: 'Move' });
    expect(historyRowTexts(r, 'argumentsInTooltip')).toEqual({ label: 'Move', tip: 'Move: {x:21, y:10}' });
    expect(historyRowTexts(r, 'javascriptInPanel')).toEqual(historyRowTexts(r, 'default'));
  });
  it('os textos existem', () => {
    expect(HISTORY_TEXTS.skip.length).toBeGreaterThan(0);
    expect(HISTORY_TEXTS.clear.length).toBeGreaterThan(0);
    expect(HISTORY_TEXTS.needsSelection.length).toBeGreaterThan(0);
  });
});

describe('Replay de Flip com várias camadas', () => {
  it('Replay de Flip com várias camadas: a transformação do palco e a camada atual', () => {
    const doc = deepFreeze(buildFrameScene([['rect', [10, 10, 60, 60], '#ff0000', '#000000'], ['layer'], ['rect', [100, 10, 160, 90], '#00ff00', '#000000']]).doc);
    const sel = selectAllOnLayers(doc, 0).selection!;
    const run = runReplay(doc, sel, [{ kind: 'transform', command: 'Flip Horizontal' }]);
    const direct = transformStageCommand(doc, sel, 'Flip Horizontal')!;
    expect(run.doc).toEqual(direct.doc);
    expect(run.selection).toEqual(direct.selection);
    expect(run.current).toBe(1);
  });
});
