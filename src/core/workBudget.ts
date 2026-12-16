// O orçamento de trabalho: uma conta que pode explodir (fusão de formas, Convert Lines to Fills) desconta operações enquanto roda e, quando o limite passa, é
// interrompida. Conta operações e não tempo: a mesma conta com o mesmo limite gasta o mesmo e para no mesmo ponto em qualquer máquina. Sem medidor ativo o desconto
// não faz nada, então quem não pede orçamento (o desenho, o Paint Bucket) tem o custo de sempre.

/** O resultado de uma conta medida: terminou (valor e gasto) ou o orçamento acabou no meio (gasto até ali, já acima do limite). */
export type WorkRun<T> =
  | { readonly done: true; readonly value: T; readonly spent: number }
  | { readonly done: false; readonly spent: number };

interface Meter {
  readonly limit: number;
  spent: number;
}

/** A interrupção: privada do módulo, só `withWorkBudget` a reconhece. Leva o medidor que passou do limite. */
class Exhausted {
  constructor(readonly meter: Meter) {}
}

const meters: Meter[] = [];

/**
 * Roda `run` com um orçamento de `limit` unidades. Medidores se empilham: cada `spendWork` desconta de TODOS os ativos; quando algum passa do limite, a conta é interrompida
 * no medidor mais de fora que passou. O medidor interrompido devolve `{ done: false, spent }`; a interrupção de um medidor de fora atravessa os de dentro. `limit = Infinity` só
 * mede. O medidor sai da pilha sempre, também quando `run` lança outra exceção (que segue adiante).
 */
export function withWorkBudget<T>(limit: number, run: () => T): WorkRun<T> {
  const meter: Meter = { limit, spent: 0 };
  meters.push(meter);
  try {
    const value = run();
    return { done: true, value, spent: meter.spent };
  } catch (error) {
    if (error instanceof Exhausted && error.meter === meter) return { done: false, spent: meter.spent };
    throw error;
  } finally {
    meters.splice(meters.lastIndexOf(meter), 1);
  }
}

/** Há medidor ativo? Para quem precisa de trabalho extra só para medir: sem medidor, esse trabalho não roda e o custo é o de sempre. */
export function workBudgetActive(): boolean {
  return meters.length > 0;
}

/**
 * Desconta `units` de todos os medidores ativos e interrompe a conta se algum passou do limite. Sem medidor ativo: não faz nada. Quem chama desconta ANTES de fazer o
 * trabalho que a unidade representa (o laço de N pares desconta N e depois roda).
 */
export function spendWork(units: number): void {
  if (meters.length === 0) return;
  let over: Meter | null = null;
  for (const meter of meters) {
    meter.spent += units;
    if (over === null && meter.spent > meter.limit) over = meter;
  }
  if (over) throw new Exhausted(over);
}
