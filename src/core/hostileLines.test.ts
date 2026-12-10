import { describe, expect, it } from 'vitest';
import { crossedLines, mergeLines, staggeredLines } from './hostileLines';

// A fusão de retas hostis não pode ficar lenta. Com o `splitOverlaps` em todo par de colineares (correção do K35), 2000 colineares levavam 3,3 s e 4000, 17 s
// (O(N²)): o `splitOverlaps` indexado gastava 24 ms, o estágio quadrático era o `joinCollinear`. Agora o `joinCollinear` é O(E log E) e o `splitOverlaps` só corta
// os pares com um pedaço cortado. Medido no HEAD das versões anteriores (2026-12-05, quente, mediana): 400 cruzadas ~45 ms (frio ~85 ms), 2000 colineares ~8 ms, 4000 ~18 ms. Os limites
// têm folga para máquina carregada (razão 4000/2000 até 3: linear dá ~2 a 2,7 com a suíte em paralelo, O(N²) dá 4) e são apertados o bastante para pegar a volta do O(N²).
// O mínimo de `runs` chamadas de cada tamanho, intercaladas (a carga da máquina pega os dois do mesmo jeito) depois de uma de aquecimento.
const minTimes = (sizes: readonly number[], runs: number): number[] => {
  const inputs = sizes.map((n) => staggeredLines(n));
  inputs.forEach((l) => mergeLines(l));
  const best = sizes.map(() => Infinity);
  for (let r = 0; r < runs; r++) {
    inputs.forEach((l, k) => {
      const t = performance.now();
      mergeLines(l);
      best[k] = Math.min(best[k]!, performance.now() - t);
    });
  }
  return best;
};

describe('fusão de retas hostis pela mergeShapes', () => {
  it('400 retas cruzadas fundem em menos de 1 s e a fusão continua dividindo nos cruzamentos', () => {
    const lines = crossedLines();
    const t = performance.now();
    const out = mergeLines(lines);
    expect(performance.now() - t).toBeLessThan(1000);
    expect(out.edges.length).toBeGreaterThan(lines.edges.length);
  }, 120000);
  it('colineares escalonadas: 4000 em no máximo 3x as 2000, e tetos de 300 ms e 600 ms', () => {
    const [t2000, t4000] = minTimes([2000, 4000], 21) as [number, number];
    expect(t2000).toBeLessThan(300);
    expect(t4000).toBeLessThan(600);
    expect(t4000 / t2000).toBeLessThanOrEqual(3);
    expect(mergeLines(staggeredLines(2000)).edges.length).toBeGreaterThan(0);
  }, 180000);
});
