import { describe, expect, it } from 'vitest';
import { emptyHistory, record, redo, undo } from './history';
import { stepRecord } from './historyPanel';
import { clickScreenRow, collapseScreenChoice, screenPressTiming, sessionWithChoice, type ScreenClickKeys } from './screenChoice';
import { deleteScreens, moveScreens, setScreensHidden, type ScreenEdit } from './screenEdit';
import { screensDocument } from './screensScenario';
import { chosenScreens, currentScreen, screenChoiceOf, screenOutlineRows, type ScreenChoice } from './screenTree';
import { initialScreenSession } from './screens';

// screensDocument: 1 presentation, 2 slide1, 3 slide2, 4 slide2a, 5 slide2a1, 6 slide2b, 7 tela_ação.
const id = (n: number) => `screen-${n}`;
const ids = (...n: number[]) => n.map(id);
const plain: ScreenClickKeys = { shift: false, ctrl: false };
const shift: ScreenClickKeys = { shift: true, ctrl: false };
const ctrl: ScreenClickKeys = { shift: false, ctrl: true };
const both: ScreenClickKeys = { shift: true, ctrl: true };

/** O clique na tela `x` com a atual `current` e a escolha `chosen` (null = só a atual): o que passa a estar escolhido. */
function click(current: number, chosen: number[] | null, x: number, keys: ScreenClickKeys, collapsed: number[] = []) {
  const doc = screensDocument(current);
  const choice: ScreenChoice = chosen ? new Set(ids(...chosen)) : null;
  const out = clickScreenRow(screenOutlineRows(doc, new Set(ids(...collapsed)), choice), id(x), keys);
  return out.kind === 'pick' ? { pick: out.id } : { chosen: chosenScreens(doc, out.choice) };
}

describe('a escolha de telas', () => {
  it('a escolha vazia ou só com a atual é null', () => {
    expect(screenChoiceOf(id(2), [])).toBeNull();
    expect(screenChoiceOf(id(2), ids(2, 2))).toBeNull();
    expect(screenChoiceOf(id(2), ids(3))).toEqual(new Set(ids(3)));
  });
  it('as escolhidas saem na ordem do painel, sem ids que não existem; sem nenhuma, a atual', () => {
    const doc = screensDocument(2);
    expect(chosenScreens(doc, null)).toEqual(ids(2));
    expect(chosenScreens(doc, new Set(['nope', id(6), id(3)]))).toEqual(ids(3, 6));
    expect(chosenScreens(doc, new Set(['nope']))).toEqual(ids(2));
  });
  it('clique, Shift, Ctrl e os dois juntos sobre as linhas visíveis', () => {
    expect(click(2, [2, 7], 3, plain)).toEqual({ pick: id(3) });
    expect(click(3, [3, 7], 5, shift)).toEqual({ chosen: ids(3, 4, 5) });
    expect(click(5, null, 3, shift)).toEqual({ chosen: ids(3, 4, 5) });
    // As filhas escondidas não entram na faixa.
    expect(click(2, null, 7, shift, [3])).toEqual({ chosen: ids(2, 3, 7) });
    expect(click(2, null, 6, ctrl)).toEqual({ chosen: ids(2, 6) });
    expect(click(2, [2, 6], 6, ctrl)).toEqual({ chosen: ids(2) });
    expect(click(2, [2, 6], 3, both)).toEqual({ chosen: ids(2, 3, 6) });
  });
  it('a atual sai da escolha e volta', () => {
    expect(click(2, [2, 6], 2, ctrl)).toEqual({ chosen: ids(6) });
    expect(click(2, [6], 2, ctrl)).toEqual({ chosen: ids(2, 6) });
    expect(click(2, [6], 3, ctrl)).toEqual({ chosen: ids(2, 3, 6) });
    expect(click(2, [6], 3, both)).toEqual({ chosen: ids(2, 3, 6) });
    expect(click(2, null, 2, ctrl)).toEqual({ chosen: ids(2) });
  });
  it('aperto com tecla ou em linha de fora vale já; numa escolhida, na soltura', () => {
    expect(screenPressTiming({ chosen: false }, plain)).toBe('press');
    expect(screenPressTiming({ chosen: true }, shift)).toBe('press');
    expect(screenPressTiming({ chosen: true }, ctrl)).toBe('press');
    expect(screenPressTiming({ chosen: true }, plain)).toBe('release');
  });
  it('recolher a mãe de uma escolhida ou da atual põe a mãe como atual', () => {
    const doc = screensDocument(2);
    const out = collapseScreenChoice(doc, new Set(ids(2, 4, 7)), id(3))!;
    expect(out.current).toBe(id(3));
    expect(chosenScreens(doc, out.choice)).toEqual(ids(2, 3, 7));
    expect(collapseScreenChoice(screensDocument(4), null, id(3))).toEqual({ current: id(3), choice: null });
    expect(collapseScreenChoice(doc, new Set(ids(2, 7)), id(3))).toBeNull();
  });
  it('a sessão abre as mães recolhidas das escolhidas', () => {
    const doc = screensDocument(2);
    const session = { ...initialScreenSession(), collapsed: new Set(ids(3, 4)) };
    const choice = new Set(ids(5));
    const out = sessionWithChoice(doc, session, choice);
    expect(out.choice).toBe(choice);
    expect([...out.collapsed]).toEqual([]);
    const still = initialScreenSession();
    expect(sessionWithChoice(doc, still, null)).toBe(still);
  });
  it('desfazer e refazer cada ação com várias devolve as telas, a escolha e a tela atual', () => {
    const doc = screensDocument(2);
    const choice = new Set(ids(2, 4));
    const actions: (() => ScreenEdit | null)[] = [
      () => deleteScreens(doc, [...choice]),
      () => moveScreens(doc, [...choice], { kind: 'end' }),
      () => setScreensHidden(doc, [...choice], false),
    ];
    for (const act of actions) {
      const edit = act()!;
      const before = { doc, choice: choice as ScreenChoice };
      const after = { doc: edit.doc, choice: null as ScreenChoice };
      const undone = undo(record(emptyHistory<typeof before>(), before, stepRecord(edit.action)), after)!;
      expect(undone.present.doc).toBe(doc);
      expect(currentScreen(undone.present.doc)!.id).toBe(id(2));
      expect(sessionWithChoice(undone.present.doc, initialScreenSession(), undone.present.choice).choice).toBe(choice);
      expect(redo(undone.history, undone.present)!.present).toEqual(after);
    }
  });
});
