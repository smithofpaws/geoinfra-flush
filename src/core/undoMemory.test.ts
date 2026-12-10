import { describe, expect, it } from 'vitest';
import { emptyHistory, record, redo, travel, undo, type History } from './history';
import { STRESS_SIZES, type StressParams } from './bench';
import type { Doc } from './document';
import { seededRandom, stressDocument, stressUndoSteps } from './stress';
import {
  UNDO_CEILING_MIN_BYTES,
  dropOldestSteps,
  formatMemory,
  historyBytes,
  measureUnique,
  planUndoCeiling,
  sealSteps,
  shallowBytes,
  totalBytes,
  undoCeilingBytes,
  undoCeilingWarning,
  uniqueBytes,
} from './undoMemory';

const GIB = 1024 ** 3;
const cache = new Map<string, Doc>();
const make = (p: StressParams): Doc => {
  const key = JSON.stringify(p);
  if (!cache.has(key)) cache.set(key, stressDocument(p));
  return cache.get(key)!;
};

/** Os objetos que `root` alcança (conta ingênua, só no teste). */
function reach(root: unknown): Set<object> {
  const seen = new Set<object>();
  const stack: unknown[] = [root];
  while (stack.length) {
    const o = stack.pop();
    if (typeof o !== 'object' || o === null || seen.has(o)) continue;
    seen.add(o);
    const kids: object[] = [];
    shallowBytes(o, kids);
    stack.push(...kids);
  }
  return seen;
}
/** A conta ingênua: soma os objetos de `before` que `after` não alcança. */
function naiveUnique(before: unknown, after: unknown): number {
  const other = reach(after);
  let sum = 0;
  for (const o of reach(before)) if (!other.has(o)) sum += shallowBytes(o);
  return sum;
}

/** Um histórico com os bytes dos passos dados (o último fica sem medida, como o do App). */
function measuredHistory(bytes: number[], mergeLast = false): History<number> {
  let h = emptyHistory<number>();
  bytes.forEach((_, i) => (h = record(h, i, { name: `p${i}`, ...(mergeLast && i === bytes.length - 1 ? { merge: 'nudge' } : {}) })));
  return { ...h, past: h.past.map((s, i) => ({ ...s, bytes: i < bytes.length - 1 ? bytes[i]! : undefined })) };
}

describe('modelo de bytes', () => {
  it('totalBytes segue o modelo (objeto, array de números, string, Smi e número de 12, Map, Set, ArrayBuffer)', () => {
    expect(totalBytes({})).toBe(12);
    expect(totalBytes({ a: 1, b: 2 })).toBe(12 + 8);
    // Número fora do Smi (decimal ou ≥ 2^30) custa 12 no campo.
    expect(totalBytes({ a: 1.5 })).toBe(12 + 4 + 12);
    expect(totalBytes({ a: 2 ** 30 })).toBe(12 + 4 + 12);
    expect(totalBytes({ a: -(2 ** 30) })).toBe(12 + 4);
    expect(totalBytes({ a: true, b: null, c: undefined })).toBe(12 + 12);
    // Array: 24 + 4n; só de números: 24 + 8n (e os números não custam mais nada).
    expect(totalBytes([])).toBe(24);
    expect(totalBytes([1, 2, 3])).toBe(24 + 24);
    expect(totalBytes([1.5, 2.5])).toBe(24 + 16);
    expect(totalBytes([1, 'a'])).toBe(24 + 8 + 16);
    // Strings: latim-1 arredonda o tamanho para cima de 4; o resto tem 2 bytes por caractere.
    expect(totalBytes({ s: 'abcd' })).toBe(16 + 16);
    expect(totalBytes({ s: 'abcde' })).toBe(16 + 12 + 8);
    expect(totalBytes({ s: '中' })).toBe(16 + 12 + 4);
    expect(totalBytes({ s: '' })).toBe(16 + 12);
    // Filhos contam por si.
    expect(totalBytes({ a: {}, b: [] })).toBe(12 + 8 + 12 + 24);
    expect(totalBytes(new Map([[1, 2]]))).toBe(28 + 12);
    expect(totalBytes(new Set([1, 2]))).toBe(28 + 16);
    expect(totalBytes(new ArrayBuffer(100))).toBe(148);
    const buf = new ArrayBuffer(8);
    expect(totalBytes(new Uint8Array(buf))).toBe(48 + 56);
    // Dois views do mesmo buffer contam o buffer uma vez.
    expect(totalBytes([new Uint8Array(buf), new Uint8Array(buf)])).toBe(24 + 8 + 48 + 48 + 56);
    expect(totalBytes(() => 1)).toBe(0);
    expect(totalBytes('abc')).toBe(16);
    expect(totalBytes(7)).toBe(0);
  });

  it('measureUnique: o que é compartilhado por identidade não conta; o mesmo objeto por dois caminhos conta uma vez', () => {
    const shared = { x: 1, y: 2, z: 3 };
    const only = { w: 1 };
    const before = { a: shared, b: only };
    const after = { a: shared, c: 5 };
    expect(uniqueBytes(before, after)).toBe(shallowBytes(before) + shallowBytes(only));
    expect(uniqueBytes(before, before)).toBe(0);
    expect(measureUnique(before, before)).toEqual({ bytes: 0, visited: 0 });
    // O mesmo objeto por dois caminhos conta uma vez.
    const twice = { p: only, q: only };
    expect(totalBytes(twice)).toBe(shallowBytes(twice) + shallowBytes(only));
    // Ciclo não trava.
    const loop: { self?: unknown } = {};
    loop.self = loop;
    expect(totalBytes(loop)).toBe(16);
    // Objeto de before que after alcança mais fundo também não conta.
    const deep = { k: 1 };
    expect(uniqueBytes({ top: deep }, { other: { inner: { deep } } })).toBe(16);
  });

  it('measureUnique é igual à conta ingênua por conjuntos nos passos do grande e nunca menor em grafos sorteados', () => {
    const doc = make(STRESS_SIZES.grande);
    for (const s of stressUndoSteps(doc)) {
      expect(uniqueBytes(s.before, s.after), s.id).toBe(naiveUnique(s.before, s.after));
      expect(uniqueBytes(s.after, s.before), s.id).toBe(naiveUnique(s.after, s.before));
    }
    const rand = seededRandom(155);
    for (let round = 0; round < 200; round++) {
      const pool: Record<string, unknown>[] = Array.from({ length: 14 }, (_, i) => ({ id: i, n: rand() < 0.3 ? 1.5 : 2 }));
      for (const o of pool) {
        const links = Math.floor(rand() * 3);
        for (let k = 0; k < links; k++) o[`l${k}`] = pool[Math.floor(rand() * pool.length)];
        if (rand() < 0.3) o.list = [pool[Math.floor(rand() * pool.length)], pool[Math.floor(rand() * pool.length)]];
      }
      const a = pool[Math.floor(rand() * pool.length)];
      const b = pool[Math.floor(rand() * pool.length)];
      const exact = naiveUnique(a, b);
      const got = uniqueBytes(a, b);
      expect(got).toBeGreaterThanOrEqual(exact);
      expect(got).toBeLessThanOrEqual(totalBytes(a));
    }
  });
});

describe('uniqueBytes no documento grande', () => {
  it('uniqueBytes: mover uma forma no documento grande custa pouco (< 16 KB e < 2% do documento)', () => {
    const doc = make(STRESS_SIZES.grande);
    const move = stressUndoSteps(doc).find((s) => s.id === 'passo-mover')!;
    const bytes = uniqueBytes(move.before, move.after);
    expect(bytes).toBeGreaterThan(0);
    expect(bytes).toBeLessThan(16 * 1024);
    expect(bytes).toBeLessThan(0.02 * totalBytes(doc));
  });

  it('uniqueBytes: apagar tudo custa o documento inteiro (≥ 90% de totalBytes)', () => {
    const doc = make(STRESS_SIZES.grande);
    const empty = { ...doc, timelines: [], library: [] } as unknown as Doc;
    expect(uniqueBytes(doc, empty)).toBeGreaterThanOrEqual(0.9 * totalBytes(doc));
  });

  it('bytes por passo no grande: mover, pintar, apagar e desenhar abaixo de 16 KB', () => {
    const doc = make(STRESS_SIZES.grande);
    const steps = stressUndoSteps(doc);
    expect(steps.map((s) => s.id)).toEqual(['passo-mover', 'passo-pintar', 'passo-apagar', 'passo-desenhar']);
    for (const s of steps) {
      const bytes = uniqueBytes(s.before, s.after);
      expect(bytes, s.id).toBeGreaterThan(0);
      expect(bytes, s.id).toBeLessThan(16 * 1024);
    }
  });

  it('nenhum passo pequeno copia o documento: cada passo de stressUndoSteps < 5% de totalBytes, no médio e no grande', () => {
    for (const params of [STRESS_SIZES.medio, STRESS_SIZES.grande]) {
      const doc = make(params);
      const total = totalBytes(doc);
      for (const s of stressUndoSteps(doc)) expect(uniqueBytes(s.before, s.after), s.id).toBeLessThan(0.05 * total);
    }
  });

  it('measureUnique visita pouco num passo pequeno (visited < 10% dos objetos do grande)', () => {
    const doc = make(STRESS_SIZES.grande);
    const objects = reach(doc).size;
    for (const s of stressUndoSteps(doc)) expect(measureUnique(s.before, s.after).visited, s.id).toBeLessThan(0.1 * objects);
  });
});

const step = (h: History<number>, n: number): History<number> => record(h, n, { name: `p${n}` });
/** O custo de um passo nos testes do selo: o par vira a diferença (não depende do modelo de bytes). */
const diff = (a: number, b: number): number => 10 * Math.abs(b - a);

describe('o teto', () => {
  it('undoCeilingBytes: 1/4 da RAM, no mínimo 512 MB; desconhecido = 512 MB', () => {
    expect(UNDO_CEILING_MIN_BYTES).toBe(512 * 1024 * 1024);
    expect(undoCeilingBytes(16 * GIB)).toBe(4 * GIB);
    expect(undoCeilingBytes(32 * GIB)).toBe(8 * GIB);
    expect(undoCeilingBytes(1 * GIB)).toBe(512 * 1024 * 1024);
    expect(undoCeilingBytes(2 * GIB)).toBe(512 * 1024 * 1024);
    for (const bad of [undefined, null, 0, -5, Number.NaN, Number.POSITIVE_INFINITY]) expect(undoCeilingBytes(bad)).toBe(512 * 1024 * 1024);
  });

  it('formatMemory: base 1024, uma casa, sem ",0"', () => {
    expect(formatMemory(512 * 1024 * 1024)).toBe('512 MB');
    expect(formatMemory(4 * GIB)).toBe('4 GB');
    expect(formatMemory(1536)).toBe('1.5 KB');
    expect(formatMemory(1000)).toBe('1000 bytes');
    expect(formatMemory(0)).toBe('0 bytes');
  });

  it('sealSteps: mede todos menos o último, uma vez; o par segue o passo no undo e no redo', () => {
    const h = step(step(step(emptyHistory<number>(), 1), 3), 7);
    const calls: [number, number][] = [];
    const measure = (a: number, b: number): number => (calls.push([a, b]), diff(a, b));
    const sealed = sealSteps(h, measure);
    expect(sealed.past.map((s) => s.bytes)).toEqual([20, 40, undefined]);
    expect(calls).toEqual([[1, 3], [3, 7]]);
    // Selar de novo não mede nada e devolve o próprio histórico.
    expect(sealSteps(sealed, measure)).toBe(sealed);
    expect(calls).toHaveLength(2);
    // O histórico de antes não foi mudado.
    expect(h.past.every((s) => s.bytes === undefined)).toBe(true);
    // Desfazer e refazer levam o campo.
    const u = undo(sealed, 9)!;
    expect(u.history.future[0]!.bytes).toBeUndefined();
    const u2 = undo(u.history, u.present)!;
    expect(u2.history.past.map((s) => s.bytes)).toEqual([20]);
    expect(u2.history.future[0]!.bytes).toBe(40);
    const r = redo(u2.history, u2.present)!;
    expect(r.history.past.map((s) => s.bytes)).toEqual([20, 40]);
    expect(sealSteps(r.history, measure)).toBe(r.history);
  });

  it('planUndoCeiling: abaixo do teto não corta; acima tira as linhas mais antigas até caber', () => {
    const h = measuredHistory([100, 100, 100, 100, 100]);
    const doc = { id: 1, name: 'A', history: h };
    const under = planUndoCeiling([doc], 1, 400, new Set());
    expect(under.removed.size).toBe(0);
    expect(under.lines).toEqual([]);
    expect(under.histories.size).toBe(0);
    // Soma 400, teto 250: saem os 2 mais antigos (sobram 200).
    const over = planUndoCeiling([doc], 1, 250, new Set());
    expect(over.removed.get(1)).toBe(2);
    expect(over.histories.get(1)!.past.map((s) => s.name)).toEqual(['p2', 'p3', 'p4']);
    // Corta só o necessário: teto 300 tira só 1.
    expect(planUndoCeiling([doc], 1, 300, new Set()).removed.get(1)).toBe(1);
    // O histórico de entrada sem selar é selado no caminho.
    const raw = step(step(step(emptyHistory<number>(), 1), 3), 7);
    const sealedPlan = planUndoCeiling([{ id: 9, name: 'B', history: raw }], 9, 1_000_000, new Set());
    expect(sealedPlan.histories.get(9)!.past.map((s) => s.bytes !== undefined)).toEqual([true, true, false]);
  });

  it('planUndoCeiling: nunca tira o passo atual, nem no meio de setas somadas (merge continua)', () => {
    const h = measuredHistory([100, 100, 100, 100], true);
    expect(h.merge).toBe('nudge');
    const cut = planUndoCeiling([{ id: 1, name: 'A', history: h }], 1, 150, new Set());
    // Soma 300, teto 150: sobram 1 selado (100) e o atual.
    expect(cut.histories.get(1)!.past.map((s) => s.name)).toEqual(['p2', 'p3']);
    expect(cut.removed.get(1)).toBe(2);
    expect(cut.histories.get(1)!.merge).toBe('nudge');
    // Teto zero: só o passo atual fica, e ele nunca sai.
    const zero = planUndoCeiling([{ id: 1, name: 'A', history: h }], 1, 0, new Set()).histories.get(1)!;
    expect(zero.past.map((s) => s.name)).toEqual(['p3']);
    expect(zero.merge).toBe('nudge');
    // Setas somadas depois do corte continuam somando.
    expect(record(zero, 99, { name: 'x', merge: 'nudge' })).toBe(zero);
  });

  it('planUndoCeiling: avisa no Output uma vez por documento', () => {
    const h = measuredHistory([100, 100, 100]);
    const first = planUndoCeiling([{ id: 4, name: 'Untitled-1', history: h }], 4, 50, new Set());
    expect(first.lines).toEqual([undoCeilingWarning('Untitled-1', 50)]);
    expect(first.lines[0]).toBe('Undo: Untitled-1 passed the memory limit of 50 bytes; the oldest steps were removed.');
    expect([...first.warned]).toEqual([4]);
    // De novo, com o id já avisado: corta e não repete a linha; o conjunto continua o mesmo objeto.
    const again = planUndoCeiling([{ id: 4, name: 'Untitled-1', history: h }], 4, 50, first.warned);
    expect(again.removed.get(4)).toBe(2);
    expect(again.lines).toEqual([]);
    expect(again.warned).toBe(first.warned);
    // Sem corte, sem aviso.
    expect(planUndoCeiling([{ id: 4, name: 'U', history: h }], 4, 10_000, new Set()).lines).toEqual([]);
  });

  it('planUndoCeiling: vários documentos somam juntos; os de trás perdem primeiro, o maior primeiro', () => {
    const front = { id: 1, name: 'Frente', history: measuredHistory([100, 100, 100]) };
    const small = { id: 2, name: 'Pequeno', history: measuredHistory([10, 10, 10]) };
    const big = { id: 3, name: 'Grande', history: measuredHistory([500, 500, 500]) };
    // Soma: frente 200 + pequeno 20 + grande 1000 = 1220. Teto 750: só o grande perde (um passo de 500).
    const plan = planUndoCeiling([front, small, big], 1, 750, new Set());
    expect(plan.removed.get(3)).toBe(1);
    expect(plan.removed.has(1)).toBe(false);
    expect(plan.removed.has(2)).toBe(false);
    expect(plan.lines).toEqual([undoCeilingWarning('Grande', 750)]);
    // Teto 100: os de trás vão até o último passo; só então a frente perde.
    const low = planUndoCeiling([front, small, big], 1, 100, new Set());
    expect(low.histories.get(3)!.past).toHaveLength(1);
    expect(low.histories.get(2)!.past).toHaveLength(1);
    expect(low.histories.get(1)!.past).toHaveLength(2);
    expect(low.removed.get(1)).toBe(1);
    // Só passos atuais sobram: a soma pode ficar acima do teto.
    const floor = planUndoCeiling([front, small, big], 1, 0, new Set());
    for (const id of [1, 2, 3]) expect(floor.histories.get(id)!.past).toHaveLength(1);
  });

  it('depois do corte, desfazer até o começo para no passo mais antigo que ficou', () => {
    let h = emptyHistory<number>();
    for (const n of [0, 1, 2, 3, 4]) h = step(h, n);
    h = { ...h, past: h.past.map((s, i) => ({ ...s, bytes: i < 4 ? 100 : undefined })) };
    const cut = dropOldestSteps(h, 2);
    expect(cut.past.map((s) => s.state)).toEqual([2, 3, 4]);
    const back = travel(cut, 5, 0)!;
    expect(back.present).toBe(2);
    expect(back.history.past).toHaveLength(0);
    expect(back.history.future).toHaveLength(3);
    expect(undo(back.history, back.present)).toBeNull();
    // Limites do count.
    expect(dropOldestSteps(h, 0)).toBe(h);
    expect(dropOldestSteps(h, 99).past.map((s) => s.state)).toEqual([4]);
    expect(dropOldestSteps(emptyHistory<number>(), 3).past).toEqual([]);
  });

  it('historyBytes: soma o past, passo sem medida conta 0', () => {
    expect(historyBytes(measuredHistory([5, 6, 7]))).toBe(11);
    expect(historyBytes(emptyHistory<number>())).toBe(0);
  });
});
