import { describe, expect, it } from 'vitest';
import {
  DEFAULT_UNDO_LEVELS,
  crossedStep,
  discardFuture,
  emptyHistory,
  endMerge,
  historyPosition,
  historyRows,
  record,
  setUndoLevels,
  stepsForUndoLevels,
  swallowUndo,
  undoneSteps,
  redo,
  renameLastStep,
  travel,
  undo,
  unrecord,
  recordUndone,
  clearHistory,
  setLastReplay,
  type History,
  type StepRecord, mapStates
} from './history';
import type { ReplayOp } from './replayOp';

/** Congela o objeto inteiro: qualquer escrita nele passa a lançar (os módulos são ES e rodam em modo estrito). */
function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value as object)) deepFreeze(v);
  }
  return value;
}

/** Empilha estados 0..n-1 com os nomes dados. */
function stack(names: string[], limit = DEFAULT_UNDO_LEVELS): History<number> {
  return names.reduce((h, name, i) => record(h, i, { name }), emptyHistory<number>(limit));
}

describe('history', () => {
  it('desfaz e refaz na ordem certa', () => {
    let h = record(record(emptyHistory<string>(), 'a'), 'b');
    let present = 'c';
    const u1 = undo(h, present)!;
    expect(u1.present).toBe('b');
    const u2 = undo(u1.history, u1.present)!;
    expect(u2.present).toBe('a');
    expect(undo(u2.history, u2.present)).toBeNull();
    const r1 = redo(u2.history, u2.present)!;
    expect(r1.present).toBe('b');
    const r2 = redo(r1.history, r1.present)!;
    expect(r2.present).toBe('c');
    expect(redo(r2.history, r2.present)).toBeNull();
    h = r2.history;
    present = r2.present;
    expect(undo(h, present)!.present).toBe('b');
  });

  it('uma ação nova descarta o que foi desfeito', () => {
    const u = undo(record(emptyHistory<string>(), 'a'), 'b')!;
    const h = record(u.history, u.present);
    expect(h.future).toEqual([]);
    expect(redo(h, 'c')).toBeNull();
  });

  it('guarda no máximo o limite de passos', () => {
    let h = emptyHistory<number>(3);
    for (let i = 0; i < 5; i++) h = record(h, i);
    expect(h.past.map((s) => s.state)).toEqual([2, 3, 4]);
  });

  it('sem nome (replays de teste) o passo tem nome vazio e ids crescentes', () => {
    const h = record(record(emptyHistory<string>(), 'a'), 'b');
    expect(h.past.map((s) => [s.id, s.name])).toEqual([
      [0, ''],
      [1, ''],
    ]);
    expect(h.nextId).toBe(2);
    expect(h.merge).toBeNull();
  });
});

describe('painel History: nome do passo', () => {
  it('o passo guarda o nome; renameLastStep troca só o do último passo feito', () => {
    const h = stack(['Rectangle', 'Oval', 'Move']);
    expect(h.past.map((s) => s.name)).toEqual(['Rectangle', 'Oval', 'Move']);

    const renamed = renameLastStep(h, 'Duplicate');
    expect(renamed.past.map((s) => s.name)).toEqual(['Rectangle', 'Oval', 'Duplicate']);
    // Nem o estado, nem o id, nem a pilha dos desfeitos mudam: não cria nem apaga passo.
    expect(renamed.past.map((s) => [s.id, s.state])).toEqual(h.past.map((s) => [s.id, s.state]));
    expect(renamed.future).toBe(h.future);

    // Com um passo desfeito, o "último passo feito" é o de antes dele; o desfeito não muda de nome.
    const u = undo(h, 3)!;
    const r = renameLastStep(u.history, 'Delete');
    expect(r.past.map((s) => s.name)).toEqual(['Rectangle', 'Delete']);
    expect(r.future.map((s) => s.name)).toEqual(['Move']);

    // Sem nenhum passo feito: devolve o mesmo objeto.
    const empty = emptyHistory<number>();
    expect(renameLastStep(empty, 'Move')).toBe(empty);
  });

  it('o nome e o id seguem o passo ao desfazer e refazer', () => {
    const h = stack(['Rectangle', 'Oval']);
    const u = undo(h, 2)!;
    expect(u.history.future.map((s) => [s.id, s.name])).toEqual([[1, 'Oval']]);
    const r = redo(u.history, u.present)!;
    expect(r.history.past.map((s) => [s.id, s.name])).toEqual([
      [0, 'Rectangle'],
      [1, 'Oval'],
    ]);
  });
});

describe('painel History: ir até um passo', () => {
  it('travel leva até o passo: vários de uma vez, para trás e para frente, limitado às pontas, null sem andar', () => {
    // Estados antes de cada passo: 0, 1, 2, 3; presente 4.
    const h = stack(['a', 'b', 'c', 'd']);
    expect(historyPosition(h)).toBe(4);

    const back = travel(h, 4, 1)!;
    expect(back.present).toBe(1);
    expect(historyPosition(back.history)).toBe(1);
    expect(back.history.future.map((s) => s.name)).toEqual(['b', 'c', 'd']);
    // Refazer pelo travel devolve exatamente o presente de antes.
    const forward = travel(back.history, back.present, 3)!;
    expect(forward.present).toBe(3);
    expect(historyPosition(forward.history)).toBe(3);
    const end = travel(forward.history, forward.present, 4)!;
    expect(end.present).toBe(4);
    expect(end.history.future).toEqual([]);

    // Limitado às pontas: 0 desfaz tudo, e um valor acima do total refaz tudo.
    const top = travel(h, 4, -5)!;
    expect(top.present).toBe(0);
    expect(historyPosition(top.history)).toBe(0);
    const bottom = travel(top.history, top.present, 99)!;
    expect(bottom.present).toBe(4);
    expect(historyPosition(bottom.history)).toBe(4);

    // Sem andar nenhum passo (já está lá, ou fora do alcance): null.
    expect(travel(h, 4, 4)).toBeNull();
    expect(travel(h, 4, 99)).toBeNull();
    expect(travel(emptyHistory<number>(), 0, 3)).toBeNull();
  });

  it('travel para no primeiro passo que reachable recusa', () => {
    const h = stack(['a', 'b', 'c', 'd']);
    // Recusa o estado 1 (o alvo de desfazer o passo 'b'): para com 2 passos feitos.
    const seen: Array<[number, string]> = [];
    const stopped = travel(h, 4, 0, (target, direction) => {
      seen.push([target, direction]);
      return target !== 1;
    })!;
    expect(stopped.present).toBe(2);
    expect(historyPosition(stopped.history)).toBe(2);
    expect(seen).toEqual([
      [3, 'undo'],
      [2, 'undo'],
      [1, 'undo'],
    ]);

    // Recusa já o primeiro: nenhum passo andado.
    expect(travel(h, 4, 0, () => false)).toBeNull();

    // Refazer também passa pelo reachable, com o estado de depois do passo.
    const top = travel(h, 4, 0)!;
    const seenRedo: Array<[number, string]> = [];
    const partial = travel(top.history, top.present, 4, (target, direction) => {
      seenRedo.push([target, direction]);
      return target < 3;
    })!;
    expect(partial.present).toBe(2);
    expect(seenRedo).toEqual([
      [1, 'redo'],
      [2, 'redo'],
      [3, 'redo'],
    ]);
  });

  it('historyRows: feitos e depois desfeitos, com id e undone; Ctrl+Z/Ctrl+Y mudam historyPosition', () => {
    const h = stack(['Rectangle', 'Oval', 'Move']);
    expect(historyRows(h)).toEqual([
      { id: 0, name: 'Rectangle', undone: false },
      { id: 1, name: 'Oval', undone: false },
      { id: 2, name: 'Move', undone: false },
    ]);
    expect(historyPosition(h)).toBe(3);

    const u1 = undo(h, 3)!;
    expect(historyPosition(u1.history)).toBe(2);
    const u2 = undo(u1.history, u1.present)!;
    expect(historyRows(u2.history)).toEqual([
      { id: 0, name: 'Rectangle', undone: false },
      { id: 1, name: 'Oval', undone: true },
      { id: 2, name: 'Move', undone: true },
    ]);
    expect(historyPosition(u2.history)).toBe(1);

    const r = redo(u2.history, u2.present)!;
    expect(historyPosition(r.history)).toBe(2);
    expect(historyRows(r.history).map((row) => row.undone)).toEqual([false, false, true]);
    expect(historyRows(emptyHistory<number>())).toEqual([]);
    expect(historyPosition(emptyHistory<number>())).toBe(0);
  });
});

describe('painel History: ação nova e limite', () => {
  it('ação nova depois de voltar descarta as linhas desfeitas, e a linha azul que estava entre elas some (id fora das linhas)', () => {
    const h = stack(['Rectangle', 'Oval', 'Rectangle']);
    const selectedId = h.past[2]!.id;
    const back = travel(h, 3, 1)!;
    expect(historyRows(back.history).map((r) => r.undone)).toEqual([false, true, true]);

    const next = record(back.history, back.present, { name: 'Oval' });
    expect(historyRows(next)).toEqual([
      { id: 0, name: 'Rectangle', undone: false },
      { id: 3, name: 'Oval', undone: false },
    ]);
    // O id da linha que estava azul não existe mais (e nunca é reaproveitado por outra linha).
    expect(historyRows(next).some((r) => r.id === selectedId)).toBe(false);
    expect(next.future).toEqual([]);
  });

  it('guarda até 101 linhas com 100 níveis e a mais antiga sai', () => {
    // N níveis de Undo = N+1 passos (Preferences > General): com o padrão de 100 níveis, 101 linhas.
    let h = emptyHistory<number>();
    expect(h.limit).toBe(101);
    expect(stepsForUndoLevels(100)).toBe(101);
    for (let i = 0; i < 102; i++) h = record(h, i, { name: `passo ${i + 1}` });
    const rows = historyRows(h);
    expect(rows).toHaveLength(101);
    // A linha mais antiga (passo 1) saiu: a primeira é a do 2º passo.
    expect(rows[0]!.name).toBe('passo 2');
    expect(rows.at(-1)!.name).toBe('passo 102');

    // Com passos desfeitos, past + future nunca passa de 101.
    const back = travel(h, 102, 40)!;
    expect(back.history.past.length + back.history.future.length).toBe(101);
    const redone = redo(back.history, back.present)!;
    expect(redone.history.past.length + redone.history.future.length).toBe(101);
    const again = record(back.history, back.present, { name: 'novo' });
    expect(again.past.length + again.future.length).toBeLessThanOrEqual(101);
    expect(again.past).toHaveLength(41);
  });

  it('setUndoLevels troca o limite sem cortar; o próximo record corta e deixa N+1', () => {
    // 7 passos com o limite 3 ainda desfazem os 7; o passo novo deixa 4 (N+1).
    let h = emptyHistory<number>();
    for (let i = 0; i < 7; i++) h = record(h, i, { name: `p${i}` });
    const lowered = setUndoLevels(h, 3);
    expect(lowered.limit).toBe(4);
    expect(lowered.past).toHaveLength(7);
    let n = 0;
    let cur = { history: lowered, present: 7 };
    for (let u = undo(cur.history, cur.present); u; u = undo(u.history, u.present)) n++;
    expect(n).toBe(7);
    const next = record(lowered, 7, { name: 'novo' });
    expect(next.past).toHaveLength(4);
    expect(next.past.at(-1)!.name).toBe('novo');
    // Mesmo limite: o próprio objeto; e o objeto original não muda.
    expect(setUndoLevels(h, 100)).toBe(h);
    expect(h.limit).toBe(101);
  });
});

describe('painel History: a soma das setas', () => {
  const nudge: StepRecord = { name: 'Move', merge: 'nudge' };

  it('a seta soma no passo aberto pela mesma chave; outro passo, endMerge, undo, redo e travel encerram; um Ctrl+Z desfaz a linha inteira; sem chave nunca soma', () => {
    // A primeira seta abre a linha; a 2ª e a 3ª entram nela: o estado de antes é o do 1º toque.
    let h = record(emptyHistory<number>(), 100, nudge);
    const first = h;
    h = record(h, 101, nudge);
    expect(h).toBe(first);
    h = record(h, 102, nudge);
    expect(h).toBe(first);
    expect(h.past.map((s) => [s.state, s.name])).toEqual([[100, 'Move']]);
    expect(h.merge).toBe('nudge');

    // Um Ctrl+Z desfaz a linha inteira, de volta ao estado antes do 1º toque.
    const u = undo(h, 103)!;
    expect(u.present).toBe(100);
    expect(u.history.merge).toBeNull();

    // Outro passo (arrastar) encerra: a seta seguinte abre linha nova, e a 2ª soma nela.
    let g = record(emptyHistory<number>(), 100, nudge);
    g = record(g, 101, { name: 'Move' });
    expect(g.merge).toBeNull();
    g = record(g, 120, nudge);
    expect(g.past).toHaveLength(3);
    const same = g;
    g = record(g, 121, nudge);
    expect(g).toBe(same);

    // endMerge: a próxima seta abre linha nova; e devolve o mesmo objeto se já não havia soma.
    const closed = endMerge(g);
    expect(closed.merge).toBeNull();
    expect(closed.past).toBe(g.past);
    expect(endMerge(closed)).toBe(closed);
    expect(record(closed, 122, nudge).past).toHaveLength(4);

    // Sem chave nunca soma, nem com o mesmo nome nem com a soma aberta.
    const plain = record(record(emptyHistory<number>(), 1, { name: 'Move' }), 2, { name: 'Move' });
    expect(plain.past).toHaveLength(2);
    const open = record(emptyHistory<number>(), 1, nudge);
    expect(record(open, 2, { name: 'Move' }).past).toHaveLength(2);
    // Chave diferente também não soma.
    expect(record(open, 2, { name: 'Move', merge: 'outra' }).past).toHaveLength(2);

    // Undo, redo e travel encerram a soma.
    const afterUndo = undo(open, 5)!;
    expect(afterUndo.history.merge).toBeNull();
    const afterRedo = redo(afterUndo.history, afterUndo.present)!;
    expect(afterRedo.history.merge).toBeNull();
    const afterTravel = travel(open, 5, 0)!;
    expect(afterTravel.history.merge).toBeNull();
  });

  it('soma não ressuscita depois de refazer', () => {
    // Move por setas, Ctrl+Z, Ctrl+Y, seta: a seta abre linha nova.
    const open = record(emptyHistory<number>(), 100, nudge);
    const u = undo(open, 101)!;
    const r = redo(u.history, u.present)!;
    const next = record(r.history, r.present, nudge);
    expect(next.past).toHaveLength(2);
    expect(historyRows(next).map((row) => row.name)).toEqual(['Move', 'Move']);
    // E a 2ª seta depois dessa soma na linha nova.
    expect(record(next, 102, nudge)).toBe(next);

    // Com passo desfeito, nem a mesma chave soma: o record descarta o future e abre a linha nova.
    const undone = undo(record(emptyHistory<number>(), 100, nudge), 101)!;
    const fresh = record(undone.history, undone.present, nudge);
    expect(fresh.past).toHaveLength(1);
    expect(fresh.past[0]!.state).toBe(100);
    expect(fresh.past[0]!.id).not.toBe(0);
  });
});

describe('history: imutabilidade', () => {
  it('nenhuma função muda o History, os passos ou as listas recebidas', () => {
    const base = stack(['a', 'b', 'c']);
    const open = record(emptyHistory<number>(), 1, { name: 'Move', merge: 'nudge' });
    const done = undo(base, 3)!.history;
    for (const h of [base, open, done]) deepFreeze(h);

    expect(() => {
      record(base, 9, { name: 'x' });
      record(open, 9, { name: 'Move', merge: 'nudge' });
      record(done, 9, { name: 'y', merge: 'nudge' });
      undo(base, 3);
      redo(done, 2);
      endMerge(open);
      renameLastStep(base, 'z');
      renameLastStep(done, 'z');
      travel(base, 3, 0);
      travel(done, 2, 3);
      historyRows(base);
      historyPosition(done);
    }).not.toThrow();
  });
});

describe('Move Frames engole o 1º Ctrl+Z', () => {
  const armed = () => record(stack(['a', 'b']), 5, { name: 'Move Frames', swallowsUndo: true });

  it('Move Frames engole o 1º Ctrl+Z uma vez; outro passo, desfazer e refazer que andam desarmam; travel não engole', () => {
    const h = armed();
    expect(h.swallowUndo).toBe(true);
    // O engolido só desarma: a pilha não anda.
    const s = swallowUndo(h)!;
    expect(s).not.toBeNull();
    expect(s.swallowUndo).toBeFalsy();
    expect(s.past).toEqual(h.past);
    expect(swallowUndo(s)).toBeNull();
    // Sem Move Frames não engole nada.
    expect(swallowUndo(stack(['a']))).toBeNull();
    // Outro passo desarma o anterior.
    expect(record(h, 6, { name: 'Move' }).swallowUndo).toBeFalsy();
    // Desfazer e refazer que andaram devolvem desarmado; os que dão null não mexem.
    expect(undo(h, 9)!.history.swallowUndo).toBeFalsy();
    const done = undo(h, 9)!;
    expect(redo(done.history, 1)!.history.swallowUndo).toBeFalsy();
    expect(undo(emptyHistory<number>(), 1)).toBeNull();
    // O trilho do painel (travel) não engole e desarma.
    expect(travel(h, 9, 0)!.history.swallowUndo).toBeFalsy();
    // Somar (merge) não muda o armado de um passo que não engole.
    const m = record(record(emptyHistory<number>(), 1, { name: 'Move', merge: 'nudge' }), 2, { name: 'Move', merge: 'nudge' });
    expect(m.swallowUndo).toBeFalsy();
  });
});

describe('restoresLayers', () => {
  it('record guarda restoresLayers; undo, redo e travel o mantêm; crossedStep devolve o passo atravessado', () => {
    // Sem a marca os passos continuam iguais aos de hoje (nenhuma chave nova).
    expect(record(emptyHistory<number>(), 0, { name: 'a' }).past[0]).toEqual({ id: 0, state: 0, name: 'a' });
    let h = record(emptyHistory<number>(), 0, { name: 'a' });
    h = record(h, 1, { name: 'Eraser', restoresLayers: true });
    expect(h.past[1]!.restoresLayers).toBe(true);
    expect(h.past[0]!.restoresLayers).toBeUndefined();

    const u = undo(h, 2)!;
    expect(u.history.future[0]!.restoresLayers).toBe(true);
    expect(crossedStep(u.history, 'undo')!.name).toBe('Eraser');
    expect(crossedStep(u.history, 'undo')!.restoresLayers).toBe(true);

    const r = redo(u.history, u.present)!;
    expect(r.history.past[1]!.restoresLayers).toBe(true);
    expect(crossedStep(r.history, 'redo')!.restoresLayers).toBe(true);

    const t = travel(h, 2, 0)!;
    expect(t.history.future.map((s) => s.restoresLayers)).toEqual([undefined, true]);
    expect(crossedStep(t.history, 'undo')!.name).toBe('a');
    expect(crossedStep(emptyHistory<number>(), 'undo')).toBeUndefined();
    expect(crossedStep(emptyHistory<number>(), 'redo')).toBeUndefined();
  });
});

describe('unrecord', () => {
  it('unrecord devolve o histórico de antes do passo (desfeitos, soma); com outro passo depois ou soma, nada', () => {
    const base = stack(['a', 'b']);
    // Um desfeito antes: o passo novo o descartou, e unrecord o traz de volta.
    const undone = undo(base, 2)!.history;
    expect(undone.future).toHaveLength(1);
    const after = record(undone, 5, { name: 'Move' });
    expect(after.future).toHaveLength(0);
    expect(unrecord(after, undone)).toBe(undone);

    // Outro passo depois: o último não é o gravado, não age.
    const later = record(after, 6, { name: 'Other' });
    expect(unrecord(later, undone)).toBe(later);

    // Soma (setas): o record devolve h igual, nextId não andou.
    const nudged = record(base, 3, { name: 'Move', merge: 'nudge' });
    const summed = record(nudged, 4, { name: 'Move', merge: 'nudge' });
    expect(summed).toBe(nudged);
    expect(unrecord(summed, nudged)).toBe(summed);

    // Sem desfeitos: volta ao de antes.
    expect(unrecord(record(base, 9, { name: 'x' }), base)).toBe(base);
  });
});

describe('discardFuture', () => {
  it('discardFuture joga fora os passos desfeitos e devolve o mesmo histórico sem futuro', () => {
    const h = stack(['a', 'b', 'c']);
    const undone = undo(h, 3)!;
    expect(undone.history.future).toHaveLength(1);
    const cut = discardFuture(undone.history);
    expect(cut.future).toEqual([]);
    expect(cut.past).toBe(undone.history.past);
    expect(redo(cut, undone.present)).toBeNull();
    // Sem futuro: o próprio histórico.
    expect(discardFuture(h)).toBe(h);
  });
});

describe('undoneSteps e keepsLibrary', () => {
  const stepOf = (n: number) => ({ name: `passo ${n}` });
  it('devolve os passos que o undo mandou para o futuro, do mais antigo ao mais novo, com o estado de antes e o de depois', () => {
    let h = emptyHistory<number>();
    h = record(h, 0, stepOf(1));
    h = record(h, 1, stepOf(2));
    h = record(h, 2, stepOf(3));
    const one = undo(h, 3)!;
    expect(undoneSteps(h, one.history, one.present).map((u) => [u.step.name, u.before, u.after])).toEqual([['passo 3', 2, 3]]);
    const two = undo(one.history, one.present)!;
    expect(undoneSteps(one.history, two.history, two.present).map((u) => [u.step.name, u.before, u.after])).toEqual([['passo 2', 1, 2]]);
    const back = travel(h, 3, 1)!;
    expect(undoneSteps(h, back.history, back.present).map((u) => [u.step.name, u.before, u.after])).toEqual([['passo 2', 1, 2], ['passo 3', 2, 3]]);
  });

  it('refazer e nada desfeito dão []; keepsLibrary segue o passo no undo, no redo e no travel', () => {
    let h = emptyHistory<number>();
    h = record(h, 0, { name: 'Create Classic Tween', keepsLibrary: true });
    expect(h.past[0]!.keepsLibrary).toBe(true);
    const u = undo(h, 1)!;
    expect(u.history.future[0]!.keepsLibrary).toBe(true);
    const r = redo(u.history, u.present)!;
    expect(undoneSteps(u.history, r.history, r.present)).toEqual([]);
    expect(r.history.past[0]!.keepsLibrary).toBe(true);
    expect(undoneSteps(h, h, 1)).toEqual([]);
    expect(record(emptyHistory<number>(), 0, { name: 'x' }).past[0]).not.toHaveProperty('keepsLibrary');
  });
});

describe('recordUndone', () => {
  it('recordUndone: o passo vira o único desfeito, os feitos não mudam, nextId sobe, merge null e swallowUndo false; redo devolve `after`', () => {
    let h = stack(['a', 'b', 'c']);
    h = undo(h, 3)!.history; // 'c' desfeito: os desfeitos de antes saem
    h = { ...h, merge: 'nudge', swallowUndo: true };
    const frozen = deepFreeze(h);
    const next = recordUndone(frozen, 9, { name: 'Smooth' });
    expect(next.past.map((s) => s.name)).toEqual(['a', 'b']);
    expect(next.future.map((s) => [s.name, s.state])).toEqual([['Smooth', 9]]);
    expect(next.nextId).toBe(frozen.nextId + 1);
    expect(next.merge).toBeNull();
    expect(next.swallowUndo).toBe(false);
    expect(historyRows(next).at(-1)).toMatchObject({ name: 'Smooth', undone: true });
    const r = redo(next, 5)!;
    expect(r.present).toBe(9);
    expect(r.history.past.map((s) => s.name)).toEqual(['a', 'b', 'Smooth']);
    // o undo seguinte desfaz o último passo feito de antes
    const u = undo(next, 5)!;
    expect(u.present).toBe(1);
    expect(u.history.future.map((s) => s.name)).toEqual(['b', 'Smooth']);
  });
});

describe('Modify FLA Document no histórico', () => {
  it('desfazer/refazer de Modify FLA Document devolve os campos do documento', async () => {
    const { createDocument } = await import('./document');
    const { applyDocumentProperties } = await import('./documentProperties');
    const { stepRecord } = await import('./historyPanel');
    const start = createDocument();
    const changes = [{ width: 300 }, { frameRate: 12 }, { backgroundColor: '#ff0000' }, { rulerUnits: 'centimeters' as const }] as const;
    let present = start;
    let h = emptyHistory<typeof start>();
    for (const change of changes) {
      h = record(h, present, stepRecord('document.modify'));
      present = applyDocumentProperties(present, change);
    }
    expect(historyRows(h).map((r) => r.name)).toEqual(Array(4).fill('Modify FLA Document'));
    expect([present.width, present.frameRate, present.backgroundColor, present.rulerUnits]).toEqual([300, 12, '#ff0000', 'centimeters']);
    const states: unknown[] = [];
    for (let i = 0; i < 4; i++) {
      const u = undo(h, present)!;
      h = u.history;
      present = u.present;
      states.push([present.width, present.frameRate, present.backgroundColor, present.rulerUnits]);
    }
    expect(states).toEqual([
      [300, 12, '#ff0000', undefined],
      [300, 12, '#ffffff', undefined],
      [300, 24, '#ffffff', undefined],
      [550, 24, '#ffffff', undefined],
    ]);
    expect(present).toEqual(start);
    expect(redo(h, present)!.present.width).toBe(300);
  });
});

describe('history: replay e Clear History', () => {
  const move = (dx: number, dy: number): ReplayOp => ({ kind: 'move', dx, dy });
  const fill: ReplayOp = { kind: 'fillColor', color: '#ff0000' };

  it('a soma das setas soma o replay do passo', () => {
    let h = record(emptyHistory<number>(), 0, { name: 'Move', merge: 'nudge', replay: [move(1, 0)] });
    h = record(h, 1, { name: 'Move', merge: 'nudge', replay: [move(10, 0)] });
    expect(h.past).toHaveLength(1);
    expect(h.past[0]!.replay).toEqual([move(11, 0)]);
    expect(h.past[0]!.state).toBe(0);
  });
  it('soma sem replay deixa a pilha como está', () => {
    const h = record(emptyHistory<number>(), 0, { name: 'Move', merge: 'nudge', replay: [move(1, 0)] });
    expect(record(h, 1, { name: 'Move', merge: 'nudge' })).toBe(h);
  });
  it('setLastReplay troca o do último passo', () => {
    const h = record(record(emptyHistory<number>(), 0, { name: 'A', replay: [fill] }), 1, { name: 'Move' });
    const next = setLastReplay(h, [move(5, 5)]);
    expect(next.past.map((s) => s.replay)).toEqual([[fill], [move(5, 5)]]);
    expect(h.past[1]!.replay).toBeUndefined();
    const empty = emptyHistory<number>();
    expect(setLastReplay(empty, [fill])).toBe(empty);
  });
  it('undo, redo e travel levam o replay junto', () => {
    const h = record(record(emptyHistory<number>(), 0, { name: 'A', replay: [fill] }), 1, { name: 'B', replay: [move(2, 2)] });
    const u = undo(h, 2)!;
    expect(u.history.future[0]!.replay).toEqual([move(2, 2)]);
    expect(redo(u.history, u.present)!.history.past[1]!.replay).toEqual([move(2, 2)]);
    const t = travel(h, 2, 0)!;
    expect(t.history.future.map((s) => s.replay)).toEqual([[fill], [move(2, 2)]]);
    expect(renameLastStep(h, 'X').past[1]!.replay).toEqual([move(2, 2)]);
  });
  it('historyRows copia o replay só quando existe', () => {
    const h = record(record(emptyHistory<number>(), 0, { name: 'A', replay: [fill] }), 1, { name: 'B' });
    const rows = historyRows(h);
    expect(rows[0]).toEqual({ id: 0, name: 'A', undone: false, replay: [fill] });
    expect(rows[1]).toEqual({ id: 1, name: 'B', undone: false });
  });
  it('recordUndone leva o replay do passo', () => {
    const h = recordUndone(emptyHistory<number>(), 5, { name: 'A', replay: [fill] });
    expect(h.future[0]!.replay).toEqual([fill]);
  });
  it('clearHistory esvazia past e future, mantém nextId e limit', () => {
    let h = stack(['a', 'b', 'c'], 7);
    h = undo(h, 3)!.history;
    const cleared = clearHistory(h);
    expect(cleared.past).toEqual([]);
    expect(cleared.future).toEqual([]);
    expect(cleared.merge).toBeNull();
    expect(cleared.nextId).toBe(3);
    expect(cleared.limit).toBe(7);
    expect(h.past).toHaveLength(2);
  });
  it('depois do clearHistory undo e redo devolvem null', () => {
    const cleared = clearHistory(undo(stack(['a', 'b']), 2)!.history);
    expect(undo(cleared, 0)).toBeNull();
    expect(redo(cleared, 0)).toBeNull();
  });
  it('passo novo depois do clear é a 1ª linha e o id não é reaproveitado', () => {
    const cleared = clearHistory(stack(['a', 'b']));
    const h = record(cleared, 9, { name: 'novo' });
    expect(historyRows(h)).toEqual([{ id: 2, name: 'novo', undone: false }]);
    expect(historyPosition(h)).toBe(1);
  });
  it('clearHistory já vazio devolve o mesmo objeto', () => {
    const h = emptyHistory<number>();
    expect(clearHistory(h)).toBe(h);
  });
});

describe('redoWith: o Refazer com campos trocados', () => {
  interface S { sel: string; cur: number }
  it('o Refazer devolve o estado de depois com os campos trocados e o Desfazer seguinte guarda esse estado', () => {
    const before: S = { sel: 'a', cur: 0 };
    const after: S = { sel: 'b', cur: 2 };
    const h = record(emptyHistory<S>(), before, { name: 'Break Apart', redoWith: { sel: 'tudo', cur: 1 } });
    const u = undo(h, after)!;
    expect(u.present).toEqual(before);
    const r = redo(u.history, u.present)!;
    expect(r.present).toEqual({ sel: 'tudo', cur: 1 });
    // o passo segue com o estado de antes e o redoWith; desfazer de novo volta ao de antes
    expect(undo(r.history, r.present)!.present).toEqual(before);
    expect(crossedStep(r.history, 'redo')!.redoWith).toEqual({ sel: 'tudo', cur: 1 });
  });
  it('o travel refaz pelo mesmo caminho e passo sem redoWith devolve o estado de depois', () => {
    const h0 = record(emptyHistory<S>(), { sel: 'a', cur: 0 }, { name: 'x', redoWith: { cur: 3 } });
    const h1 = record(h0, { sel: 'b', cur: 3 }, { name: 'y' });
    const back = travel(h1, { sel: 'c', cur: 4 }, 0)!;
    const fwd = travel(back.history, back.present, 2)!;
    expect(fwd.present).toEqual({ sel: 'c', cur: 4 });
    const mid = travel(back.history, back.present, 1)!;
    expect(mid.present).toEqual({ sel: 'b', cur: 3 });
  });
});

describe('mapStates', () => {
  it('mapStates troca o estado dos passos feitos e desfeitos e mantém nome, id e soma', () => {
    let h = record(record(emptyHistory<string>(), 'a', { name: 'um' }), 'b', { name: 'dois', merge: 'n' });
    h = undo(record(h, 'c', { name: 'tres' }), 'd')!.history;
    const out = mapStates(h, (s) => s.toUpperCase());
    expect(out.past.map((p) => [p.id, p.name, p.state])).toEqual([[0, 'um', 'A'], [1, 'dois', 'B']]);
    expect(out.future.map((p) => [p.id, p.name, p.state])).toEqual([[2, 'tres', 'D']]);
    expect([out.merge, out.nextId, out.limit]).toEqual([h.merge, h.nextId, h.limit]);
    expect(mapStates(h, (s) => s)).toBe(h);
  });
});
