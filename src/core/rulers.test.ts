// Réguas: passo, alturas, marcas e origem, em números redondos. A comparação com as 101 medidas do original fica no teste de rulers.
import { describe, expect, it } from 'vitest';
import { translation } from './affine';
import { MAJOR_TICK_PX, RULER_PX, rulerOrigin, rulerScheme, rulerTicks, selectionLines } from './rulers';
import type { SymbolLevel } from './symbolEdit';

const level = (mode: 'isolated' | 'inPlace', tx: number, ty: number): SymbolLevel => ({ symbolId: 's', mode, entry: 1, view: translation(tx, ty), outer: {} as never });

describe('rulerScheme: tabela da família decimal e das frações de Inches', () => {
  it('Pixels a 100%: 1 unidade já tem 30 px? não; a principal é a menor com 30 px (50 → 50 px)', () => {
    expect(rulerScheme('pixels', 1)).toEqual({ major: 50, levels: [[10, 4], [5, 2]] });
    expect(rulerScheme('pixels', 2)).toEqual({ major: 20, levels: [[10, 4], [2, 2]] });
    expect(rulerScheme('pixels', 0.3).major).toBe(100);
    expect(rulerScheme('pixels', 0.06).major).toBe(500);
    expect(rulerScheme('pixels', 0.001).major).toBe(500);
  });

  it('com uma unidade em 30 px ou mais a principal é 1 e as subdivisões dependem de s', () => {
    expect(rulerScheme('pixels', 30)).toEqual({ major: 1, levels: [[0.5, 4], [0.1, 3]] });
    expect(rulerScheme('centimeters', 59.9).major).toBe(1);
    expect(rulerScheme('pixels', 60).levels).toEqual([[0.5, 6], [0.1, 4], [0.05, 2]]);
    expect(rulerScheme('pixels', 149.9).levels).toEqual([[0.5, 6], [0.1, 4], [0.05, 2]]);
    expect(rulerScheme('pixels', 150).levels).toEqual([[0.5, 6], [0.1, 4], [0.02, 2]]);
  });

  it('Inches: frações binárias até 3 px, no máximo 1/64; abaixo de 24 px por polegada o caso medido a 7,68', () => {
    expect(rulerScheme('inches', 7.68)).toEqual({ major: 5, levels: [[1, 4], [0.5, 2]] });
    expect(rulerScheme('inches', 24)).toEqual({ major: 1, levels: [[0.5, 4], [0.25, 3], [0.125, 2]] });
    expect(rulerScheme('inches', 48).levels).toEqual([[0.5, 6], [0.25, 4], [0.125, 3], [0.0625, 2]]);
    expect(rulerScheme('inches', 96).levels).toEqual([[0.5, 9], [0.25, 6], [0.125, 4], [0.0625, 3], [0.03125, 2]]);
    expect(rulerScheme('inches', 1000).levels).toEqual([[0.5, 9], [0.25, 7], [0.125, 5], [0.0625, 4], [0.03125, 3], [0.015625, 2]]);
  });

  it('Inches (decimal) usa a família decimal, com o mesmo px por unidade (72)', () => {
    expect(rulerScheme('inchesDecimal', 96).major).toBe(1);
    expect(rulerScheme('inchesDecimal', 96).levels).toEqual([[0.5, 6], [0.1, 4], [0.05, 2]]);
  });

  it('o resto de ponto flutuante de 4/3 × 72 não derruba a conta do limite (24 px, 3 px)', () => {
    expect(rulerScheme('inches', (4 / 3) * 72).levels).toHaveLength(5);
    expect(rulerScheme('inches', 1.333333 * 72).levels).toHaveLength(5);
  });
});

describe('rulerTicks: posição arredondada, alturas, rótulo absoluto dos dois lados da origem', () => {
  it('Pixels a 100% com origem em 100: principal a cada 50 px com 15 px, minors de 4 e 2', () => {
    const t = rulerTicks('pixels', 1, 100, 400);
    const major = t.filter((x) => x.height === MAJOR_TICK_PX);
    expect(major.map((x) => x.at)).toEqual([0, 50, 100, 150, 200, 250, 300, 350]);
    expect(t.find((x) => x.at === 110)).toMatchObject({ height: 4, label: null });
    expect(t.find((x) => x.at === 105)).toMatchObject({ height: 2, label: null });
    expect(t.find((x) => x.at === 101)).toBeUndefined();
  });

  it('o número é o valor absoluto inteiro: à esquerda da origem "50", "100", sem sinal', () => {
    const t = rulerTicks('pixels', 1, 150, 400);
    const labels = t.filter((x) => x.label !== null).map((x) => [x.at, x.label]);
    expect(labels).toEqual([[0, '150'], [50, '100'], [100, '50'], [150, '0'], [200, '50'], [250, '100'], [300, '150'], [350, '200']]);
  });

  it('o deslocamento de cada marca vai ao inteiro para longe do zero (149%: -74,5 → -75 e 74,5 → 75)', () => {
    const t = rulerTicks('pixels', 1.49, 200, 400);
    // 50 × 1,49 = 74,5: nos dois lados vai a 75 px de distância da origem.
    expect(t.filter((x) => x.label === '50').map((x) => x.at)).toEqual([125, 275]);
  });

  it('o corte é [0, length): nada fora; origem fora da régua ainda dá as marcas de dentro', () => {
    const t = rulerTicks('pixels', 1, -1000, 200);
    expect(t.every((x) => x.at >= 0 && x.at < 200)).toBe(true);
    expect(t.length).toBeGreaterThan(0);
    expect(rulerTicks('pixels', 0, 0, 100)).toEqual([]);
    expect(rulerTicks('pixels', 1, 0, 0)).toEqual([]);
  });

  it('centímetros a 100% (escala 4/3 × 28,5 = 38 px por cm): uma marca principal por cm com o número do cm', () => {
    const t = rulerTicks('centimeters', 4 / 3, 0, 200);
    expect(t.filter((x) => x.height === 15).map((x) => [x.at, x.label])).toEqual([[0, '0'], [38, '1'], [76, '2'], [114, '3'], [152, '4'], [190, '5']]);
    expect(t.find((x) => x.at === 19)).toMatchObject({ height: 4 });
  });

  it('a altura é a do maior nível de que a marca é múltipla (conta em inteiros: 0,1 e 0,5 não somem por ponto flutuante)', () => {
    const t = rulerTicks('pixels', 100, 0, 1000);
    const heightOf = (px: number) => t.find((x) => x.at === px)?.height;
    expect(heightOf(0)).toBe(15);
    expect(heightOf(100)).toBe(15);
    expect(heightOf(50)).toBe(6);
    expect(heightOf(10)).toBe(4);
    expect(heightOf(30)).toBe(4);
    expect(heightOf(5)).toBe(2);
    expect(heightOf(15)).toBe(2);
  });
});

describe('rulerOrigin: cena, grupo, no lugar = canto do palco; isolada = registro', () => {
  it('na cena a origem é (0, 0); o grupo editado no lugar usa a da cena (os níveis não mudam)', () => {
    expect(rulerOrigin([])).toEqual([0, 0]);
  });
  it('instância editada no lugar: o canto do palco, que na vista fica atrás da translação da instância', () => {
    expect(rulerOrigin([level('inPlace', 100, 290)])).toEqual([-100, -290]);
  });
  it('edição isolada: o registro do símbolo, que é o (0, 0) da vista', () => {
    expect(rulerOrigin([level('isolated', 275, 200)])).toEqual([0, 0]);
  });
  it('instância no lugar dentro de símbolo isolado: o registro do símbolo de fora', () => {
    expect(rulerOrigin([level('isolated', 275, 200), level('inPlace', 300, 230)])).toEqual([-25, -30]);
  });
});

describe('as linhas da seleção arrastada', () => {
  it('as bordas da caixa: colunas na régua de cima e linhas na da esquerda', () => {
    expect(selectionLines({ minX: 10, minY: 20, maxX: 30, maxY: 60 })).toEqual({ horizontal: [10, 30], vertical: [20, 60] });
  });
  it('a espessura das réguas e do canto é 16', () => {
    expect(RULER_PX).toBe(16);
  });
});
