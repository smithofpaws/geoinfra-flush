import { describe, expect, it } from 'vitest';
import { compose, IDENTITY, type Matrix } from './affine';
import type { GroupElement } from './document';
import { defaultFilter, type Filter } from './filters';
import {
  axisLevels,
  axisStep,
  bitmapSamplePlan,
  bufferShift,
  EXPORT_SCREEN_CHAIN,
  fillSamplePlan,
  hasPixelBuffer,
  sampleAxis,
  sampleBitmap,
  sourceIndexAt,
  stageSampleScale,
  type AxisPlan,
  type ChainLevel,
  type BitmapSamplePlan,
  type SampleLevel,
  type SampleOutcome,
  type SampleView,
  type SampleView2,
} from './bitmapSampling';
import type { RgbaImage } from './png';

/** A vista da exportação: um pixel do dispositivo por px, canto em 0. */
const EXPORT: SampleView = { scale: 1, origin: 0 };
const EXPORT2: SampleView2 = { x: EXPORT, y: EXPORT };
/** A vista do palco a 100%, sem deslocamento. */
const STAGE: SampleView = { scale: stageSampleScale(1), origin: 0 };
const STAGE2: SampleView2 = { x: STAGE, y: STAGE };

/** Uma cadeia de instâncias: todos os níveis na grade de 1/4 de pixel. */
const snapped = (...matrices: Matrix[]): ChainLevel[] => matrices.map((matrix) => ({ matrix, snap: true }));
const level = (scale: number, t: number, snap = true): SampleLevel => ({ scale, t, snap });
/** Um grupo ou Drawing Object: sem grade, e os que vêm seguidos são uma sequência. */
const grouped = (scale: number, t: number): SampleLevel => ({ scale, t, snap: false, group: true });
/** Uma instância com buffer de pixels (filtro ligado ou Cache as bitmap) cujo conteúdo começa em `corner` px do símbolo. */
const buffered = (scale: number, t: number, corner = 0): SampleLevel => ({ scale, t, snap: true, buffer: corner });
const scaled = (a: number, d: number, tx = 0, ty = 0): Matrix => ({ ...IDENTITY, a, d, tx, ty });
const everywhere = { x: -1000, y: -1000, w: 4000, h: 4000 };

/** A coluna de origem de cada pixel do dispositivo em [from, to) para uma instância posta em `t` com escala `scale`. */
function columns(view: SampleView, scale: number, t: number, from: number, to: number): number[] {
  const step = axisStep(sampleAxis(view, [level(scale, t)]));
  const out: number[] = [];
  for (let d = from; d < to; d++) out.push(sourceIndexAt(step, d));
  return out;
}

const planOf = (o: SampleOutcome): BitmapSamplePlan => {
  if (o.kind !== 'plan') throw new Error(`esperava um plano, veio ${o.kind}`);
  return o.plan;
};

describe('grade de 1/4 de pixel', () => {
  it('a posição de cada nível vai para a grade de 1/4 de pixel: 0 a 2 twips → 0, 3 a 7 → 1/4, 8 a 12 → 1/2, 13 a 17 → 3/4, 18 e 19 → 1', () => {
    const want = [0, 0, 0, 0.25, 0.25, 0.25, 0.25, 0.25, 0.5, 0.5, 0.5, 0.5, 0.5, 0.75, 0.75, 0.75, 0.75, 0.75, 1, 1];
    for (let twips = 0; twips < 20; twips++) {
      expect(sampleAxis(EXPORT, [level(1, twips / 20)]).at, `${twips} twips`).toBe(want[twips]);
    }
  });

  it('o nível do preenchimento não vai para a grade', () => {
    expect(sampleAxis(EXPORT, [level(1, 0.15, false)]).at).toBe(0.15);
    expect(sampleAxis(EXPORT, [level(1, 0.15, true)]).at).toBe(0.25);
  });

  it('cada nível da cadeia vai para a grade à parte, com a escala dos de fora', () => {
    // Fora: escala 0,5 e 0,15 px → 0,25; dentro: 0,15 px × 0,5 = 0,075 → 0,25 + 0,075 = 0,325 → 0,25.
    const axis = sampleAxis(EXPORT, [level(0.5, 0.15), level(2, 0.15)]);
    expect(axis.at).toBe(0.25);
    expect(axis.scale).toBe(1);
    // Só a translação composta daria 0,225 → 0,25 também; com 0,35: fora 0,25, dentro 0,175 → 0,425 → 0,5.
    expect(sampleAxis(EXPORT, [level(0.5, 0.35), level(1, 0.35)]).at).toBe(0.5);
  });

  it('a origem da vista entra antes do primeiro nível e a escala da vista multiplica as posições', () => {
    expect(sampleAxis({ scale: 2, origin: 10 }, [level(1, 0.15)]).at).toBe(10.25);
    expect(sampleAxis({ scale: 2, origin: 10 }, [level(1, 0.15)]).scale).toBe(2);
    expect(sampleAxis({ scale: 2, origin: 10 }, [level(0.5, 0.15)]).scale).toBe(1);
  });
});

describe('passo e coluna de origem', () => {
  it('o passo é o inverso da escala em 16.16, arredondado, e conta desde a origem do dispositivo', () => {
    const step = axisStep({ at: 10.25, scale: 0.33 });
    expect(step.step).toBe(Math.round(65536 / 0.33));
    expect(step.base).toBe(Math.round((-10.25 * 65536) / 0.33));
    // A conta usa o pixel do dispositivo inteiro (a base já traz a posição): o pixel 3 de um bitmap posto em 3 a 50% mostra a coluna 1, o 4 a 3, o 2 (antes da borda) a -1.
    const at3 = axisStep({ at: 3, scale: 0.5 });
    expect([2, 3, 4].map((d) => sourceIndexAt(at3, d))).toEqual([-1, 1, 3]);
    // A escala exata: 1 px de origem a cada 1/0,5 = 2 px do dispositivo.
    expect(axisStep({ at: 0, scale: 0.5 }).step).toBe(131072);
  });

  it('a vista do palco a 100% vale 3277/65536 por twip', () => {
    expect(stageSampleScale(1)).toBe((3277 * 20) / 65536);
    expect(stageSampleScale(1)).toBeCloseTo(1.000061, 6);
    // Em outra escala a conta é a mesma: o inteiro 16.16 acima de deviceScale × 65536 / 20. A 50% o inteiro mais próximo (1638) deixaria a escala abaixo de 1/2 e o palco
    // mostraria as colunas ímpares como a exportação; o original mostra as pares, o que só a escala acima de 1/2 (1639) dá.
    expect(stageSampleScale(2)).toBe((Math.ceil((2 * 65536) / 20) * 20) / 65536);
    expect(stageSampleScale(0.5)).toBe((1639 * 20) / 65536);
    expect(stageSampleScale(0.5)).toBeGreaterThan(0.5);
  });

  it('a 50% em posição inteira a exportação mostra as colunas ímpares e o palco as pares', () => {
    expect(columns(EXPORT, 0.5, 10, 10, 18)).toEqual([1, 3, 5, 7, 9, 11, 13, 15]);
    expect(columns(STAGE, 0.5, 10, 10, 18)).toEqual([0, 2, 4, 6, 8, 10, 12, 14]);
  });

  it('o pixel central do dispositivo cai na coluna floor(((D + 1/2) K + B) / 65536), sem limitar à imagem', () => {
    const step = axisStep({ at: 5, scale: 1 });
    expect(sourceIndexAt(step, 5)).toBe(0);
    expect(sourceIndexAt(step, 4)).toBe(-1);
    expect(sourceIndexAt(step, 9)).toBe(4);
  });
});

describe('axisLevels', () => {
  const chain = (matrix: Matrix, snap = true, buffer?: readonly [number, number]): ChainLevel => ({ matrix, snap, ...(buffer ? { buffer } : {}) });

  it('separa os dois eixos: x lê a e tx, y lê d e ty; o nível sem grade é grupo, o da instância e do bitmap não', () => {
    const lv = axisLevels([chain(scaled(0.5, 2, 3, 4)), chain(scaled(3, 0.25, 5, 6), false)])!;
    expect(lv.x).toEqual([level(0.5, 3, true), grouped(3, 5)]);
    expect(lv.y).toEqual([level(2, 4, true), grouped(0.25, 6)]);
  });

  it('axisLevels marca o nível sem grade como grupo e leva o canto do buffer de cada eixo', () => {
    const lv = axisLevels([chain(scaled(1, 1, 3, 4), true, [0.35, -2]), chain(scaled(1, 1, 1, 1), false), chain(scaled(1, 1, 1, 1))])!;
    expect(lv.x).toEqual([buffered(1, 3, 0.35), grouped(1, 1), level(1, 1)]);
    expect(lv.y).toEqual([buffered(1, 4, -2), grouped(1, 1), level(1, 1)]);
    // Sem buffer a chave não existe (nunca `buffer: undefined`).
    expect('buffer' in lv.x[2]!).toBe(false);
    expect('group' in lv.x[0]!).toBe(false);
  });

  it('giro, inclinação, espelho ou escala nula ficam de fora', () => {
    const one = (m: Matrix) => axisLevels([chain(m)]);
    expect(one({ ...IDENTITY, b: 0.1 })).toBeNull();
    expect(one({ ...IDENTITY, c: 0.1 })).toBeNull();
    expect(one(scaled(-1, 1))).toBeNull();
    expect(one(scaled(1, -1))).toBeNull();
    expect(one(scaled(0, 1))).toBeNull();
    expect(one(scaled(1, 0))).toBeNull();
    expect(one(scaled(1, NaN))).toBeNull();
    expect(axisLevels([chain(IDENTITY), chain(scaled(1, -1))])).toBeNull();
  });
});

describe('bitmapSamplePlan', () => {
  it('borda: esquerda na grade, direita arredondada a 1/4 depois da largura, cobertura 1/4, 1/2 e 3/4', () => {
    // Esquerda em 10,15 → 10,25 (o pixel 10 fica com 3/4); direita: round(4 × (10,25 + 8)) / 4 = 18,25 (o pixel 18 fica com 1/4).
    const a = planOf(bitmapSamplePlan(EXPORT2, snapped(scaled(1, 1, 10.15, 0)), [8, 4], everywhere));
    expect(a.x.first).toBe(10);
    expect(a.x.source.length).toBe(9);
    expect(a.x.cover![0]).toBe(0.75);
    expect(a.x.cover![8]).toBe(0.25);
    expect(Array.from(a.x.cover!.slice(1, 8))).toEqual([1, 1, 1, 1, 1, 1, 1]);
    // O eixo y não tem fração: cobertura toda 1.
    expect(a.y.cover).toBeNull();
    expect(a.y.first).toBe(0);
    expect(a.y.source.length).toBe(4);
    // A direita a 1/2: 33% de 10 px a partir de 10,25 → 13,55 → 13,5.
    const b = planOf(bitmapSamplePlan(EXPORT2, snapped(scaled(0.33, 1, 10.25, 0)), [10, 1], everywhere));
    expect(b.x.first).toBe(10);
    expect(b.x.source.length).toBe(4);
    expect(b.x.cover![3]).toBe(0.5);
    expect(b.x.cover![0]).toBe(0.75);
    // A direita a 3/4: 75% de 9 px a partir de 10 → 16,75.
    const c = planOf(bitmapSamplePlan(EXPORT2, snapped(scaled(0.75, 1, 10, 0)), [9, 1], everywhere));
    expect(c.x.source.length).toBe(7);
    expect(c.x.cover![0]).toBe(1);
    expect(c.x.cover![6]).toBe(0.75);
  });

  it('as colunas de origem de cada pixel seguem a regra e ficam dentro do bitmap', () => {
    const plan = planOf(bitmapSamplePlan(EXPORT2, snapped(scaled(0.5, 1, 10)), [16, 1], everywhere));
    expect(plan.x.first).toBe(10);
    expect(Array.from(plan.x.source)).toEqual([1, 3, 5, 7, 9, 11, 13, 15]);
    // O pixel de borda cuja conta cai fora da imagem usa a coluna mais próxima (aqui o da direita, meio pixel de sobra).
    const edge = planOf(bitmapSamplePlan(EXPORT2, snapped(scaled(1, 1, 10.5)), [4, 1], everywhere));
    expect(edge.x.first).toBe(10);
    expect(Array.from(edge.x.source)).toEqual([0, 1, 2, 3, 3]);
    const stage = planOf(bitmapSamplePlan(STAGE2, snapped(scaled(0.5, 1, 10)), [16, 1], everywhere));
    expect(Array.from(stage.x.source)).toEqual([0, 2, 4, 6, 8, 10, 12, 14]);
  });

  it('a cadeia aninhada vai nível por nível: cada instância na grade', () => {
    // Fora 0,5 em 10,15 (→ 10,25); dentro escala 1 em 0,3 → 10,25 + 0,5 × 0,3 = 10,4 → 10,5.
    const nested = planOf(bitmapSamplePlan(EXPORT2, snapped(scaled(0.5, 1, 10.15), scaled(1, 1, 0.3)), [20, 1], everywhere));
    expect(nested.x.first).toBe(10);
    expect(nested.x.cover![0]).toBe(0.5);
    // Só a translação composta (10,15 + 0,15 = 10,3 → 10,25) daria outra borda esquerda.
    const flat = planOf(bitmapSamplePlan(EXPORT2, snapped(scaled(0.5, 1, 10.3)), [20, 1], everywhere));
    expect(flat.x.cover![0]).toBe(0.75);
  });

  it('só a área visível entra no plano; nada visível é vazio', () => {
    const wide = snapped(scaled(1, 1, 10));
    const plan = planOf(bitmapSamplePlan(EXPORT2, wide, [8, 4], { x: 12, y: 0, w: 3, h: 100 }));
    expect(plan.x.first).toBe(12);
    expect(plan.x.source.length).toBe(3);
    expect(Array.from(plan.x.source)).toEqual([2, 3, 4]);
    // A fração da borda só aparece se a borda está na faixa visível.
    expect(plan.x.cover).toBeNull();
    expect(bitmapSamplePlan(EXPORT2, wide, [8, 4], { x: 30, y: 0, w: 5, h: 5 }).kind).toBe('empty');
    expect(bitmapSamplePlan(EXPORT2, wide, [8, 4], { x: 0, y: 0, w: 5, h: 5 }).kind).toBe('empty');
    expect(bitmapSamplePlan(EXPORT2, wide, [8, 4], { x: 0, y: 0, w: 0, h: 5 }).kind).toBe('empty');
    // Um bitmap enorme ampliado: o plano só tem a faixa visível, não o bitmap inteiro.
    const huge = planOf(bitmapSamplePlan(EXPORT2, snapped(scaled(20, 20, 0, 0)), [4000, 4000], { x: 0, y: 0, w: 50, h: 40 }));
    expect(huge.x.source.length).toBe(50);
    expect(huge.y.source.length).toBe(40);
  });

  it('largura nula ou invertida é vazio', () => {
    expect(bitmapSamplePlan(EXPORT2, snapped(scaled(1, 1, 5)), [0, 4], everywhere).kind).toBe('empty');
  });

  it('giro, inclinação, espelho ou escala nula ficam de fora do plano', () => {
    const none = (m: Matrix) => bitmapSamplePlan(EXPORT2, snapped(m), [8, 8], everywhere).kind;
    expect(none({ ...IDENTITY, b: 0.5 })).toBe('unaligned');
    expect(none({ ...IDENTITY, c: -0.5 })).toBe('unaligned');
    expect(none(scaled(-1, 1, 20))).toBe('unaligned');
    expect(none(scaled(1, -1, 0, 20))).toBe('unaligned');
    expect(none(scaled(0, 1))).toBe('unaligned');
    expect(none(scaled(1, 1))).toBe('plan');
  });
});

describe('fillSamplePlan', () => {
  const row = { x: 0, y: 0, w: 12, h: 1 };

  it('preenchimento limitado repete a última coluna e o ladrilhado repete o bitmap', () => {
    const fill = scaled(1, 1, 5, 0);
    const clamped = planOf(fillSamplePlan(EXPORT2, [], fill, [4, 4], 'clamped', row));
    expect(clamped.x.first).toBe(0);
    expect(Array.from(clamped.x.source)).toEqual([0, 0, 0, 0, 0, 0, 1, 2, 3, 3, 3, 3]);
    const tiled = planOf(fillSamplePlan(EXPORT2, [], fill, [4, 4], 'tiled', row));
    expect(Array.from(tiled.x.source)).toEqual([3, 0, 1, 2, 3, 0, 1, 2, 3, 0, 1, 2]);
    expect(tiled.x.cover).toBeNull();
    expect(tiled.y.cover).toBeNull();
  });

  it('o nível do preenchimento não vai para a grade, mas o das instâncias de fora vai', () => {
    // Sem nível de fora: translação de 0,15 px fica exata (a coluna 0 começa em 0,15; o pixel 0 tem o centro em 0,5 → coluna 0).
    const loose = planOf(fillSamplePlan(EXPORT2, [], scaled(0.5, 1, 3.15), [20, 1], 'clamped', { x: 0, y: 0, w: 14, h: 1 }));
    const tx3 = 3.15;
    const exactStep = axisStep(sampleAxis(EXPORT, [level(0.5, tx3, false)]));
    const snappedStep = axisStep(sampleAxis(EXPORT, [level(0.5, tx3, true)]));
    expect(exactStep.base).not.toBe(snappedStep.base);
    for (let d = 0; d < 14; d++) {
      const i = Math.min(Math.max(sourceIndexAt(exactStep, d), 0), 19);
      expect(loose.x.source[d], `d = ${d}`).toBe(i);
    }
    // Dentro de uma instância a 0,5 em 10,15 (→ 10,25), o preenchimento (posto como compose(instância, preenchimento)) fica a t = 0,15 exato do canto da instância.
    const outer = scaled(0.5, 1, 10.15, 0);
    const inner = scaled(2, 1, 0.15, 0);
    const placed: Matrix = {
      a: outer.a * inner.a,
      b: 0,
      c: 0,
      d: 1,
      tx: outer.a * inner.tx + outer.tx,
      ty: 0,
    };
    const nested = planOf(fillSamplePlan(EXPORT2, snapped(outer), placed, [30, 1], 'clamped', { x: 0, y: 0, w: 30, h: 1 }));
    const nestedStep = axisStep(sampleAxis(EXPORT, [level(0.5, 10.15, true), level(2, 0.15, false)]));
    for (let d = 0; d < 30; d++) {
      const i = Math.min(Math.max(sourceIndexAt(nestedStep, d), 0), 29);
      expect(nested.x.source[d], `d = ${d}`).toBe(i);
    }
  });

  it('o nível de um grupo ou Drawing Object não vai para a grade, só o da instância', () => {
    const outer = scaled(1.0583648681640625, 1, 10.25, 0);
    const shift = scaled(1, 1, -12, 0);
    const own = scaled(0.7442649841308594, 1, 10.15, 0);
    const placed = compose(compose(outer, shift), own);
    const levels: ChainLevel[] = [
      { matrix: outer, snap: true },
      { matrix: shift, snap: false },
    ];
    const plan = planOf(fillSamplePlan(EXPORT2, levels, placed, [768, 1], 'clamped', { x: 0, y: 0, w: 300, h: 1 }));
    const step = (snapShift: boolean) => axisStep(sampleAxis(EXPORT, [level(outer.a, 10.25, true), level(1, -12, snapShift), level(own.a, 10.15, false)]));
    const free = step(false);
    const onGrid = step(true);
    let differ = 0;
    for (let d = 0; d < 300; d++) {
      expect(plan.x.source[d], `d = ${d}`).toBe(Math.min(Math.max(sourceIndexAt(free, d), 0), 767));
      if (sourceIndexAt(free, d) !== sourceIndexAt(onGrid, d)) differ++;
    }
    // Com a grade no grupo a fase seria outra: a conta distingue os dois.
    expect(differ).toBeGreaterThan(5);
  });

  it('a região visível limita o plano; fora dela é vazio', () => {
    const plan = planOf(fillSamplePlan(EXPORT2, [], scaled(1, 1, 0, 0), [4, 4], 'tiled', { x: 5, y: 7, w: 3, h: 2 }));
    expect(plan.x.first).toBe(5);
    expect(plan.y.first).toBe(7);
    expect(plan.x.source.length).toBe(3);
    expect(plan.y.source.length).toBe(2);
    expect(fillSamplePlan(EXPORT2, [], IDENTITY, [4, 4], 'tiled', { x: 5, y: 7, w: 0, h: 2 }).kind).toBe('empty');
  });

  it('giro, inclinação ou espelho no preenchimento ou nos níveis de fora ficam de fora', () => {
    expect(fillSamplePlan(EXPORT2, [], { ...IDENTITY, b: 0.2 }, [4, 4], 'tiled', row).kind).toBe('unaligned');
    expect(fillSamplePlan(EXPORT2, [], scaled(-1, 1), [4, 4], 'tiled', row).kind).toBe('unaligned');
    expect(fillSamplePlan(EXPORT2, snapped({ ...IDENTITY, c: 0.2 }), IDENTITY, [4, 4], 'tiled', row).kind).toBe('unaligned');
    expect(fillSamplePlan(EXPORT2, snapped(scaled(0, 1)), IDENTITY, [4, 4], 'tiled', row).kind).toBe('unaligned');
  });
});

describe('sampleBitmap', () => {
  const image = (w: number, h: number, pixel: (x: number, y: number) => [number, number, number, number]): RgbaImage => {
    const data = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(pixel(x, y), (y * w + x) * 4);
    return { width: w, height: h, data };
  };
  const axis = (first: number, source: number[], cover: number[] | null = null): AxisPlan => ({ first, source: Int32Array.from(source), cover: cover ? Float64Array.from(cover) : null });
  const planFrom = (x: AxisPlan, y: AxisPlan): BitmapSamplePlan => ({ x, y, key: 'teste' });

  it('o bloco tem as colunas e linhas do plano, com o pixel de origem de cada uma', () => {
    const src = image(4, 3, (x, y) => [x * 10, y * 10, 7, 255]);
    const out = sampleBitmap(src, planFrom(axis(0, [3, 1, 1]), axis(0, [2, 0])));
    expect(out.width).toBe(3);
    expect(out.height).toBe(2);
    expect(Array.from(out.data.slice(0, 4))).toEqual([30, 20, 7, 255]);
    expect(Array.from(out.data.slice(4, 8))).toEqual([10, 20, 7, 255]);
    expect(Array.from(out.data.slice(12, 16))).toEqual([30, 0, 7, 255]);
  });

  it('sampleBitmap multiplica o alfa pela cobertura e não muta a origem', () => {
    const src = image(2, 2, () => [200, 100, 50, 255]);
    const before = Uint8Array.from(src.data);
    const out = sampleBitmap(src, planFrom(axis(0, [0, 1], [0.5, 1]), axis(0, [0, 1], [1, 0.25])));
    // Alfa 255 × cobertura x × cobertura y, arredondado, e a cor intacta (sem pré-multiplicar).
    expect(out.data[3]).toBe(Math.round(255 * 0.5));
    expect(out.data[7]).toBe(255);
    expect(out.data[11]).toBe(Math.round(255 * 0.5 * 0.25));
    expect(out.data[15]).toBe(Math.round(255 * 0.25));
    expect(Array.from(out.data.slice(0, 3))).toEqual([200, 100, 50]);
    expect(Array.from(src.data)).toEqual(Array.from(before));
    expect(out.data).not.toBe(src.data);
  });

  it('o alfa do bitmap também entra na conta', () => {
    const src = image(1, 1, () => [10, 20, 30, 128]);
    const out = sampleBitmap(src, planFrom(axis(0, [0], [0.5]), axis(0, [0])));
    expect(out.data[3]).toBe(Math.round(128 * 0.5));
  });
});

describe('chave do plano', () => {
  const key = (matrix: Matrix, view: SampleView2 = EXPORT2, visible = everywhere) => planOf(bitmapSamplePlan(view, snapped(matrix), [16, 4], visible)).key;

  it('a chave do plano muda com o passo, a base, o primeiro pixel e as coberturas', () => {
    const base = key(scaled(0.5, 1, 10));
    expect(key(scaled(0.5, 1, 10))).toBe(base);
    expect(key(scaled(0.5, 1, 11))).not.toBe(base); // a base e o primeiro pixel
    expect(key(scaled(0.4, 1, 10))).not.toBe(base); // o passo
    expect(key(scaled(0.5, 1, 10.25))).not.toBe(base); // a cobertura da borda esquerda
    expect(key(scaled(0.5, 1, 10), EXPORT2, { x: 12, y: -1000, w: 4000, h: 4000 })).not.toBe(base); // o primeiro pixel visível
    expect(key(scaled(0.5, 1, 10), STAGE2)).not.toBe(base); // a escala da vista muda o passo
    expect(key(scaled(0.5, 2, 10))).not.toBe(base); // o outro eixo
  });

  it('o tamanho do bitmap e a repetição do preenchimento entram na chave', () => {
    const fill = (size: [number, number], repeat: 'clamped' | 'tiled') => planOf(fillSamplePlan(EXPORT2, [], IDENTITY, size, repeat, { x: 0, y: 0, w: 8, h: 8 })).key;
    expect(fill([4, 4], 'tiled')).toBe(fill([4, 4], 'tiled'));
    expect(fill([4, 4], 'clamped')).not.toBe(fill([4, 4], 'tiled'));
    expect(fill([4, 4], 'tiled')).not.toBe(fill([5, 4], 'tiled'));
    expect(fill([4, 4], 'tiled')).not.toBe(fill([4, 5], 'tiled'));
  });
});

describe('documento de telas', () => {
  /** A vista de uma tela: escala 1, as translações das telas da raiz para dentro e o canto do palco em `corner` (a origem que o contexto traz soma as telas). */
  const sum = (v: readonly number[]): number => v.reduce((a, b) => a + b, 0);
  const inScreens = (screens: readonly number[], corner = 0): SampleView => ({ scale: 1, origin: corner + sum(screens), screens });
  /** A posição de uma instância posta em `t` dentro das telas, sem filtro e com o buffer do filtro (px a partir do canto do palco). */
  const placed = (screens: readonly number[], t: number): { plain: number; buffered: number } => {
    const view = inScreens(screens);
    const plain = sampleAxis(view, [level(1, t)]).at;
    return { plain, buffered: plain + bufferShift(view, [level(1, t)]) };
  };

  it('a raiz vai a 1/4 truncado e as telas filhas e as instâncias ao 1/4 mais próximo, com a escala exata da vista', () => {
    // Raiz 475,6 → 475,5 (para baixo); filha 0,05 → 0 (ao mais próximo); instância 10,15 → 10,25.
    const axis = sampleAxis(inScreens([475.6, 0.05]), [level(1, 10.15)]);
    expect(axis.at).toBe(485.75);
    expect(axis.scale).toBe(1);
    // A raiz a 0,95 (19 twips) não sobe ao pixel seguinte como o ao mais próximo faria: 463,95 → 463,75.
    expect(sampleAxis(inScreens([463.95]), [level(1, 0)]).at).toBe(463.75);
    // A filha a 0,15 sobe a 0,25 e a instância a 0,1 fica em 0.
    expect(sampleAxis(inScreens([100, 0.15]), [level(1, 0.1)]).at).toBe(100.25);
    // Sem os 61 ppm da vista do palco: a escala é a da vista, 1 (a conta do palco comum daria 475,03).
    expect(sampleAxis(inScreens([475.5]), [level(1, 0)]).at).toBe(475.5);
  });

  it('a escala da vista multiplica as posições e a escala dos níveis entra no que vem depois', () => {
    // A 200%: a raiz de 10,3 px vale 20,6 px do dispositivo → 20,5; a instância a 1,3 px vale mais 2,6 → 23,1 → 23 (ao 1/4 mais próximo, no dispositivo).
    const view: SampleView = { scale: 2, origin: 2 * 10.3, screens: [10.3] };
    const axis = sampleAxis(view, [level(1, 1.3)]);
    expect(axis.at).toBe(23);
    expect(axis.scale).toBe(2);
    expect(sampleAxis(view, [level(0.5, 1.3), level(1, 2.6)]).scale).toBe(1);
  });

  it('a soma das telas que o contexto trouxe sai da origem: a conta é relativa ao canto do palco', () => {
    // O canto do palco no dispositivo é 44; o contexto já anda 475,65 (as telas somadas) e traz origem 44 + 475,65: a posição sai 44 + 485,75, sem erro de soma.
    const view = inScreens([475.6, 0.05], 44);
    expect(sampleAxis(view, [level(1, 10.15)]).at).toBeCloseTo(44 + 485.75, 10);
    // Um erro de 1e-13 na origem (a soma composta pelo contexto) não muda o arredondamento.
    expect(sampleAxis({ ...view, origin: view.origin + 1e-13 }, [level(1, 10.15)]).at).toBeCloseTo(44 + 485.75, 10);
    expect(sampleAxis({ ...view, origin: view.origin - 1e-13 }, [level(1, 10.15)]).at).toBeCloseTo(44 + 485.75, 10);
  });

  it('na exportação de uma tela o primeiro nível vai a 1/4 truncado para o zero (−453,95 vai a −453,75)', () => {
    const exported: SampleView = { scale: 1, origin: 0, screens: EXPORT_SCREEN_CHAIN.x };
    expect(sampleAxis(exported, [level(1, -453.95)]).at).toBe(-453.75);
    expect(sampleAxis(exported, [level(1, 10.15)]).at).toBe(10);
    expect(sampleAxis(exported, [level(1, 10.2)]).at).toBe(10);
    expect(sampleAxis(exported, [level(1, 10.25)]).at).toBe(10.25);
    expect(sampleAxis(exported, [level(1, -10.2)]).at).toBe(-10);
    // Só o primeiro nível é truncado: o seguinte vai ao mais próximo (10 + 0,15 → 10,25).
    expect(sampleAxis(exported, [level(1, 10), level(1, 0.15)]).at).toBe(10.25);
    expect(EXPORT_SCREEN_CHAIN).toEqual({ x: [], y: [] });
  });

  it('um nível sem grade soma a posição sem arredondar, também no primeiro lugar', () => {
    expect(sampleAxis(inScreens([475.5]), [level(1, 10.15), level(0.5, 0.15, false)]).at).toBe(485.75 + 0.15);
    expect(sampleAxis({ scale: 1, origin: 0, screens: [] }, [level(1, 0.15, false)]).at).toBe(0.15);
  });

  it('o buffer anda até o pixel inteiro mais próximo, meio pixel para baixo', () => {
    // Raiz sozinha: sem filtro a posição é 1/4 de pixel; com filtro o buffer vai ao inteiro mais próximo da posição exata.
    expect(placed([475.5], 10.05)).toEqual({ plain: 485.5, buffered: 486 });
    expect(placed([475.5], 10.15)).toEqual({ plain: 485.75, buffered: 486.25 });
    expect(placed([475.5], 10.55)).toEqual({ plain: 486, buffered: 486 });
    expect(placed([463.95], 10.1)).toEqual({ plain: 473.75, buffered: 474 });
    expect(placed([463.95], 10.65)).toEqual({ plain: 474.5, buffered: 474.25 });
    // Com tela filha: a soma exata (475,65) passa 1/4 da cadeia arredondada (475,5), e a posição exata corrigida cai 1/4 abaixo.
    expect(placed([475.6, 0.05], 10)).toEqual({ plain: 485.5, buffered: 485.25 });
    expect(placed([475.6, 0.05], 10.15)).toEqual({ plain: 485.75, buffered: 486.25 });
  });

  it('o deslocamento do buffer é de −1/2 a +1/2 pixel, em múltiplos de 1/4', () => {
    for (let twips = 0; twips < 20; twips++) {
      for (const root of [475.5, 475.55, 475.6, 475.65, 475.7, 475.75, 475.8, 475.85, 475.9, 475.95]) {
        const shift = bufferShift(inScreens([root]), [level(1, 10 + twips / 20)]);
        expect(Math.abs(shift), `${root} + ${twips}`).toBeLessThanOrEqual(0.5);
        expect(shift * 4, `${root} + ${twips}`).toBe(Math.round(shift * 4));
      }
    }
  });

  it('na exportação de uma tela o buffer segue a mesma regra sobre a cadeia sem telas', () => {
    const exported: SampleView = { scale: 1, origin: 0, screens: [] };
    expect(bufferShift(exported, [level(1, 10.1)])).toBe(0);
    expect(bufferShift(exported, [level(1, 10.65)])).toBe(0.5);
    expect(bufferShift(exported, [level(1, 10.5)])).toBe(-0.5);
  });

  it('sem telas o deslocamento é zero e a cadeia é a de sempre', () => {
    expect(bufferShift(EXPORT, [level(1, 10.65)])).toBe(0);
    expect(bufferShift(inScreens([475.5]), [])).toBe(0);
    // A vista do palco comum, sem `screens`, continua na grade de sempre (round do JS, escala 3277 × 20 / 65536).
    expect(sampleAxis(STAGE, [level(1, 0.15)]).at).toBe(0.25);
    expect(sampleAxis(STAGE, [level(1, 0.15)]).scale).toBe(STAGE.scale);
  });

  it('somas de twips em ponto flutuante não mudam o arredondamento a 1/4', () => {
    // 475,6 + 9,9 cai no meio exato do pixel (485,5): a soma em ponto flutuante pode dar 485,49999999999994, e o empate continua indo para baixo. O mesmo em 100,1 + 0,4.
    expect(placed([475.6], 9.9)).toEqual({ plain: 485.5, buffered: 485 });
    expect(placed([100.1], 0.4)).toEqual({ plain: 100.5, buffered: 100 });
    // Cada nível vai à grade à parte: 100 + 0,1 → 100; mais 0,2 → 100,25.
    expect(sampleAxis(inScreens([100, 0.1]), [level(1, 0.2)]).at).toBe(100.25);
    // 0,15 (3 twips) sobe a 0,25 mesmo vindo de uma soma com erro (0,05 + 0,1 = 0,15000000000000002).
    expect(sampleAxis(inScreens([100, 0.05 + 0.1]), [level(1, 0)]).at).toBe(100.25);
  });

  it('o buffer anda pelo canto da caixa do conteúdo, levado ao twip: raiz 475,5, instância a 1,09874 em 10,1 com o conteúdo a 0,35 px dá 485,5 (pelo canto exato 485,75, pela origem 486)', () => {
    const view = inScreens([475.5]);
    // 1,09874 × 0,35 = 0,3846 px vale 8 twips (0,4): E = 485,6 + 0,4 = 486 e o buffer não anda.
    expect(sampleAxis(view, [buffered(1.09874, 10.1, 0.35)]).at).toBe(485.5);
    // O canto exato (0,3846, sem o twip) daria E = 485,9846 e o buffer subiria 1/4 (485,75); pela origem do Movie Clip (canto 0) E = 485,6 e ele sobe 1/2 (486).
    expect(sampleAxis(view, [buffered(1.09874, 10.1, 0)]).at).toBe(486);
    // Conteúdo a 0,2 px do símbolo: 0,2197 px vale 4 twips (0,2) e E = 485,8 sobe 1/4.
    expect(sampleAxis(view, [buffered(1.09874, 10.1, 0.2)]).at).toBe(485.75);
    // Canto negativo: o conteúdo começa antes da origem do símbolo (E = 485,4 e o buffer desce 1/4).
    expect(sampleAxis(view, [buffered(1, 10.1, -0.2)]).at).toBe(485.25);
  });

  it('o buffer de dentro de outro conta o deslocamento do de fora: raiz 475,5, W em 10,05 e M em 0,15, os dois com buffer, dão 486,25 (sem contar o de fora, 486,75)', () => {
    const view = inScreens([475.5]);
    // W: E = 485,55, o buffer anda de 485,5 a 486 (+1/2). M: a cadeia já está em 486 e E = 486,2, que não anda mais; a posição de M é round4(485,5 + 0,15) + 1/2.
    expect(sampleAxis(view, [buffered(1, 10.05), buffered(1, 0.15)]).at).toBe(486.25);
    expect(bufferShift(view, [level(1, 10.05), level(1, 0.15)])).toBe(0.5);
    expect(bufferShift(view, [buffered(1, 10.05), level(1, 0.15)])).toBe(0);
  });

  it('sampleAxis soma o deslocamento dos níveis com buffer e bufferShift dá o do último: quem chama não soma nada à vista', () => {
    const view = inScreens([475.5]);
    expect(sampleAxis(view, [level(1, 10.15)]).at).toBe(485.75);
    expect(sampleAxis(view, [buffered(1, 10.15)]).at).toBe(486.25);
    expect(bufferShift(view, [buffered(1, 10.15)])).toBe(0.5);
    // O buffer do último nível vem do canto dele (`buffer`, ausente = 0).
    expect(bufferShift(view, [buffered(1.09874, 10.1, 0.35)])).toBe(0);
    expect(bufferShift(view, [level(1.09874, 10.1)])).toBe(0.5);
    // Um buffer no meio da cadeia desloca o que vem depois, sem arredondar de novo o deslocamento (múltiplo de 1/4).
    expect(sampleAxis(view, [buffered(1, 10.15), level(1, 0.25)]).at).toBe(486.5);
  });

  it('no documento comum o nível com buffer segue a grade de 1/4 como sem buffer', () => {
    for (const view of [EXPORT, STAGE]) {
      expect(sampleAxis(view, [buffered(1, 0.15, 5)])).toEqual(sampleAxis(view, [level(1, 0.15)]));
      expect(sampleAxis(view, [buffered(0.5, 10.15, -3), buffered(2, 0.15, 1)])).toEqual(sampleAxis(view, [level(0.5, 10.15), level(2, 0.15)]));
    }
    expect(bufferShift(STAGE, [buffered(1, 10.65, 2)])).toBe(0);
  });

  it('fillSamplePlan com uma instância com buffer na cadeia: o plano já vem deslocado numa tela e igual ao de sempre no documento comum', () => {
    const matrix = scaled(1, 1, 10.15, 10.65);
    const chain: ChainLevel[] = [{ matrix, snap: true, buffer: [0, 0] }];
    const region = { x: 470, y: 460, w: 30, h: 30 };
    const screens: SampleView2 = { x: inScreens([475.5]), y: inScreens([463.95]) };
    // x: raiz 475,5 e 10,15 → 485,75 com o buffer subindo 1/2: o 0 do bitmap cai em 486,25 (a coluna do pixel d é d − 486).
    // y: raiz 463,95 → 463,75, E = 474,35 e o buffer desce 1/4: o 0 do bitmap cai em 474,25 (a coluna é d − 474).
    const onScreen = planOf(fillSamplePlan(screens, chain, matrix, [16, 16], 'clamped', region));
    expect(onScreen.x.source[486 - region.x]).toBe(0);
    expect(onScreen.x.source[490 - region.x]).toBe(4);
    expect(onScreen.y.source[474 - region.y]).toBe(0);
    expect(onScreen.y.source[480 - region.y]).toBe(6);
    // Sem buffer na cadeia o plano de x começa 1/2 pixel antes (485,75): a 50% a coluna do pixel muda.
    const half = scaled(0.5, 0.5, 10.15, 10.65);
    const deslocado = planOf(fillSamplePlan(screens, [{ matrix: half, snap: true, buffer: [0, 0] }], half, [64, 64], 'clamped', region));
    const plain = planOf(fillSamplePlan(screens, snapped(half), half, [64, 64], 'clamped', region));
    expect(deslocado.x.source[490 - region.x]).toBe(8);
    expect(plain.x.source[490 - region.x]).toBe(9);
    // No documento comum o buffer não muda nada.
    const comum = planOf(fillSamplePlan(EXPORT2, chain, matrix, [16, 16], 'clamped', { x: 0, y: 0, w: 30, h: 30 }));
    const comumPlain = planOf(fillSamplePlan(EXPORT2, snapped(matrix), matrix, [16, 16], 'clamped', { x: 0, y: 0, w: 30, h: 30 }));
    expect(Array.from(comum.x.source)).toEqual(Array.from(comumPlain.x.source));
    expect(comum.key).toBe(comumPlain.key);
  });

  it('giro, inclinação ou espelho na cadeia com buffer deixam o plano de fora', () => {
    const view: SampleView2 = { x: inScreens([475.5]), y: inScreens([463.95]) };
    const kind = (m: Matrix) => fillSamplePlan(view, [{ matrix: m, snap: true, buffer: [0, 0] }], m, [4, 4], 'tiled', everywhere).kind;
    expect(kind(scaled(1, 1, 10.15, 10.65))).toBe('plan');
    expect(kind({ ...IDENTITY, b: 0.1, tx: 10.15, ty: 10.65 })).toBe('unaligned');
    expect(kind({ ...IDENTITY, c: 0.1, tx: 10.15, ty: 10.65 })).toBe('unaligned');
    expect(kind(scaled(-1, 1, 10.15, 10.65))).toBe('unaligned');
    expect(kind(scaled(1, 0, 10.15, 10.65))).toBe('unaligned');
  });

  it('o plano do bitmap numa tela segue a cadeia: raiz truncada e instância ao 1/4 mais próximo', () => {
    // Raiz 475,5 e instância em 10,15 → 485,75: o pixel 485 fica com 1/4 e a largura de 16 termina em 501,75.
    const v = inScreens([475.5]);
    const plan = planOf(bitmapSamplePlan({ x: v, y: v }, snapped(scaled(1, 1, 10.15, 10.15)), [16, 16], { x: 480, y: 480, w: 40, h: 40 }));
    expect(plan.x.first).toBe(485);
    expect(plan.x.cover![0]).toBe(0.25);
    expect(plan.x.source.length).toBe(17);
    expect(plan.x.cover![16]).toBe(0.75);
  });

  const inst = (instance: GroupElement['instance']): GroupElement => ({ kind: 'group', shape: { edges: [] }, elements: [], ...(instance ? { instance } : {}) });
  const f = (name: Parameters<typeof defaultFilter>[0], patch: Record<string, unknown> = {}): Filter => ({ ...defaultFilter(name), ...patch }) as Filter;

  it('hasPixelBuffer: Movie Clip e Button com filtro ligado ou Cache as bitmap; filtro desligado, Graphic e só Blending não', () => {
    expect(hasPixelBuffer(inst({ symbolId: 's', type: 'movieClip', filters: [f('dropShadow')] }))).toBe(true);
    expect(hasPixelBuffer(inst({ symbolId: 's', type: 'button', filters: [f('blur')] }))).toBe(true);
    expect(hasPixelBuffer(inst({ symbolId: 's', type: 'movieClip', cacheAsBitmap: true }))).toBe(true);
    expect(hasPixelBuffer(inst({ symbolId: 's', type: 'button', cacheAsBitmap: true }))).toBe(true);
    // Dois filtros, só um ligado.
    expect(hasPixelBuffer(inst({ symbolId: 's', type: 'movieClip', filters: [f('blur', { enabled: false }), f('glow')] }))).toBe(true);
    expect(hasPixelBuffer(inst({ symbolId: 's', type: 'movieClip', filters: [f('dropShadow', { enabled: false })] }))).toBe(false);
    expect(hasPixelBuffer(inst({ symbolId: 's', type: 'movieClip' }))).toBe(false);
    expect(hasPixelBuffer(inst({ symbolId: 's', type: 'movieClip', blendMode: 'multiply' }))).toBe(false);
    expect(hasPixelBuffer(inst({ symbolId: 's', type: 'graphic', filters: [f('blur')] }))).toBe(false);
    expect(hasPixelBuffer(inst(undefined))).toBe(false);
  });
});

describe('grupo e Drawing Object', () => {
  const sum = (v: readonly number[]): number => v.reduce((a, b) => a + b, 0);
  const inScreens = (screens: readonly number[]): SampleView => ({ scale: 1, origin: sum(screens), screens });

  it('no documento comum o grupo escalado leva a translação do preenchimento de dentro ao twip: 1,09874 × 319,25 = 350,7727 vira 350,75 (grupo em −31,45: 319,3, não 319,3227)', () => {
    const levels = [grouped(1.09874, -31.45), level(0.5, 319.25, false)];
    const axis = sampleAxis(EXPORT, levels);
    expect(axis.at).toBeCloseTo(319.3, 10);
    expect(Math.abs(axis.at - (-31.45 + 1.09874 * 319.25))).toBeGreaterThan(0.02);
    expect(axis.scale).toBeCloseTo(1.09874 * 0.5, 12);
    // No palco o twip vale na escala de fora do grupo: a da vista.
    expect(sampleAxis(STAGE, levels).at).toBeCloseTo(STAGE.scale * 319.3, 9);
    // Dentro de uma instância escalada também: o twip é do que fica dentro do grupo, e a escala de fora o multiplica depois.
    expect(sampleAxis(EXPORT, [level(2, 10), ...levels]).at).toBeCloseTo(10 + 2 * 319.3, 9);
  });

  it('no documento comum sem escala na sequência de grupos o preenchimento soma exato, como antes', () => {
    expect(sampleAxis(EXPORT, [grouped(1, -31.45), level(0.5, 319.2727, false)]).at).toBeCloseTo(-31.45 + 319.2727, 10);
    expect(sampleAxis(EXPORT, [grouped(1, 0.1), grouped(1, 0.1), level(1, 0.33, false)]).at).toBeCloseTo(0.53, 10);
    // Sem grupo nenhum o nível sem grade tampouco é levado ao twip.
    expect(sampleAxis(EXPORT, [level(1.09874, 0.2), level(0.5, 319.2727, false)]).at).toBeCloseTo(0.25 + 1.09874 * 319.2727, 9);
  });

  it('no documento comum a sequência de grupos soma exata e o twip só entra no preenchimento depois dela', () => {
    // Grupo escalado dentro de grupo: G = −10 + 2 × 3 = −4 e gs = 2 × 1,5 = 3; o preenchimento a 0,333 vale 3 × 0,333 = 0,999 → 20 twips, 1.
    const levels = [grouped(2, -10), grouped(1.5, 3), level(1, 0.333, false)];
    expect(sampleAxis(EXPORT, levels).at).toBeCloseTo(-3, 10);
    // Uma instância no meio fecha a sequência: o preenchimento depois dela soma exato (1 + 2 × 0,15 = 1,3 → 1,25 na grade, mais 2 × 0,333).
    expect(sampleAxis(EXPORT, [grouped(2, 1), level(1, 0.15), level(1, 0.333, false)]).at).toBeCloseTo(1.25 + 2 * 0.333, 9);
  });

  it('numa tela a sequência de grupos vai à grade de 1/4 uma vez: raiz 466,1, Movie Clip a 1,09874 em 234,85, grupo em 0,75 e preenchimento em −0,4 põem o 0 do bitmap em 701,06 (sem a grade, 701,13)', () => {
    const view = inScreens([466.1]);
    // Raiz 466,1 → 466; instância 700,85 → 700,75; grupo 700,75 + 0,824 = 701,574 → 701,5; preenchimento: 701,5 − 1,09874 × 0,4.
    const grouped1 = sampleAxis(view, [level(1.09874, 234.85), grouped(1, 0.75), level(0.5, -0.4, false)]);
    expect(grouped1.at).toBeCloseTo(701.5 - 1.09874 * 0.4, 10);
    expect(grouped1.at).toBeCloseTo(701.06, 2);
    // Sem a grade: 700,75 + 0,824 − 0,4395.
    const flat = sampleAxis(view, [level(1.09874, 234.85), level(1, 0.75, false), level(0.5, -0.4, false)]);
    expect(flat.at).toBeCloseTo(701.13, 2);
  });

  it('numa tela grupo dentro de grupo vai à grade pela soma: 100 + 0,1 + 0,1 dá 100,25 (cada um à parte daria 100)', () => {
    const view = inScreens([100]);
    expect(sampleAxis(view, [grouped(1, 0.1), grouped(1, 0.1)]).at).toBe(100.25);
    expect(sampleAxis(view, [level(1, 0.1), level(1, 0.1)]).at).toBe(100);
    // O preenchimento depois da sequência soma exato.
    expect(sampleAxis(view, [grouped(1, 0.1), grouped(1, 0.1), level(1, 0.3, false)]).at).toBeCloseTo(100.55, 10);
  });

  it('numa tela a escala do grupo entra exata: grupo a 1,09874 e preenchimento em 319,25 dão 350,7727 depois do grupo', () => {
    const axis = sampleAxis(inScreens([0]), [grouped(1.09874, 0), level(0.5, 319.25, false)]);
    expect(axis.at).toBeCloseTo(1.09874 * 319.25, 9);
    expect(Math.abs(axis.at - 350.75)).toBeGreaterThan(0.02);
  });

  it('a sequência de grupos no começo da cadeia vai a 1/4 truncado', () => {
    const exported: SampleView = { scale: 1, origin: 0, screens: [] };
    expect(sampleAxis(exported, [grouped(1, 10.2)]).at).toBe(10);
    expect(sampleAxis(exported, [grouped(1, -10.2)]).at).toBe(-10);
    expect(sampleAxis(exported, [grouped(1, 10.2), grouped(1, 0.1)]).at).toBe(10.25);
    // O nível seguinte já vai ao mais próximo: 10 + 0,15 → 10,25.
    expect(sampleAxis(exported, [grouped(1, 10.2), level(1, 0.15)]).at).toBe(10.25);
  });

  it('a sequência fecha antes da próxima instância e no fim da cadeia, e entre duas instâncias é uma instância a mais', () => {
    const view = inScreens([100]);
    // instância 0,05 → 100; grupo 100,15 → 100,25; instância 100,25 + 0 → 100,25.
    expect(sampleAxis(view, [level(1, 0.05), grouped(1, 0.15), level(1, 0)]).at).toBe(100.25);
    // Dois grupos separados por uma instância não somam: cada sequência vai à grade à parte (0,1 → 100 duas vezes).
    expect(sampleAxis(view, [grouped(1, 0.1), level(1, 0), grouped(1, 0.1)]).at).toBe(100);
    // A escala de cada grupo entra exata no que vem depois dele.
    expect(sampleAxis(view, [grouped(2, 0.1), level(1, 0.1)]).scale).toBe(2);
  });

  it('um grupo escalado na cadeia muda a escala do que vem depois, nos dois documentos', () => {
    expect(sampleAxis(EXPORT, [grouped(2, 1), level(0.5, 0, false)]).scale).toBe(1);
    expect(sampleAxis(inScreens([0]), [grouped(2, 1), level(0.5, 0, false)]).scale).toBe(1);
  });

  it('fillSamplePlan: o grupo escalado do documento comum leva a translação do preenchimento ao twip, e numa tela entra exata', () => {
    const group = scaled(1.09874, 1, -31.45, 0);
    const own = scaled(0.5, 1, 319.25, 0);
    const placed = compose(group, own);
    const levels: ChainLevel[] = [{ matrix: group, snap: false }];
    const region = { x: 0, y: 0, w: 700, h: 1 };
    const comum = planOf(fillSamplePlan(EXPORT2, levels, placed, [768, 1], 'clamped', region));
    const expected = axisStep(sampleAxis(EXPORT, [grouped(1.09874, -31.45), level(0.5, 319.25, false)]));
    for (let d = 0; d < 700; d += 7) expect(comum.x.source[d], `d = ${d}`).toBe(Math.min(Math.max(sourceIndexAt(expected, d), 0), 767));
    const exact = axisStep({ at: -31.45 + 1.09874 * 319.25, scale: 1.09874 * 0.5 });
    expect(expected.base).not.toBe(exact.base);
    // Numa tela, com a vista da raiz em 0: o grupo vai à grade (−31,45 → −31,5) e o preenchimento fica exato.
    const view = inScreens([0]);
    const tela = planOf(fillSamplePlan({ x: view, y: view }, levels, placed, [768, 1], 'clamped', region));
    const wanted = axisStep(sampleAxis(view, [grouped(1.09874, -31.45), level(0.5, 319.25, false)]));
    for (let d = 0; d < 700; d += 7) expect(tela.x.source[d], `d = ${d}`).toBe(Math.min(Math.max(sourceIndexAt(wanted, d), 0), 767));
  });
});
