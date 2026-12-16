// O orçamento de trabalho: medidor com escopo dinâmico e o desconto das contas que podem explodir.
import { describe, expect, it } from 'vitest';
import { crossedLines, mergeLines, staggeredLines } from './hostileLines';
import { spendWork, withWorkBudget } from './workBudget';

describe('o orçamento de trabalho', () => {
  it('o orçamento conta operações: a mesma conta gasta o mesmo e para no mesmo ponto', () => {
    const count = (limit: number): { steps: number; spent: number; done: boolean } => {
      let steps = 0;
      const run = withWorkBudget(limit, () => {
        for (let i = 0; i < 100; i++) {
          spendWork(3);
          steps++;
        }
      });
      return { steps, spent: run.spent, done: run.done };
    };
    expect(count(Infinity)).toEqual({ steps: 100, spent: 300, done: true });
    expect(count(300)).toEqual({ steps: 100, spent: 300, done: true });
    const stopped = count(100);
    expect(stopped).toEqual(count(100));
    // 34 × 3 = 102 passa de 100: o desconto vem antes do trabalho, então o 34º passo não roda.
    expect(stopped).toEqual({ steps: 33, spent: 102, done: false });
  });

  it('devolve o valor e o gasto quando a conta termina', () => {
    expect(withWorkBudget(10, () => {
      spendWork(4);
      return 'pronto';
    })).toEqual({ done: true, value: 'pronto', spent: 4 });
  });

  it('orçamento dentro de orçamento: o de dentro acaba sozinho e a interrupção do de fora atravessa o de dentro', () => {
    const outer = withWorkBudget(100, () => {
      const inner = withWorkBudget(10, () => spendWork(50));
      expect(inner).toEqual({ done: false, spent: 50 });
      // O de dentro gastou 50 do de fora também: sobram 50.
      const second = withWorkBudget(1000, () => spendWork(60));
      expect(second.done).toBe(false);
      return 'não chega aqui';
    });
    expect(outer.done).toBe(false);
    expect(outer.spent).toBe(110);
  });

  it('a pilha fica vazia depois de uma conta interrompida ou que lançou outro erro', () => {
    withWorkBudget(1, () => spendWork(5));
    expect(() => withWorkBudget(10, () => {
      throw new Error('outro erro');
    })).toThrow('outro erro');
    // Sem medidor ativo nada interrompe, por maior que seja o desconto.
    expect(() => spendWork(1e12)).not.toThrow();
    // E um medidor novo começa do zero.
    expect(withWorkBudget(5, () => spendWork(5))).toEqual({ done: true, value: undefined, spent: 5 });
  });

  it('sem orçamento ativo o desconto não faz nada e a fusão dá a mesma forma que dentro de um orçamento folgado', () => {
    for (const lines of [crossedLines(), staggeredLines()]) {
      const bare = mergeLines(lines);
      const run = withWorkBudget(Infinity, () => mergeLines(lines));
      expect(run.done).toBe(true);
      if (run.done) expect(run.value).toEqual(bare);
    }
  });
});
