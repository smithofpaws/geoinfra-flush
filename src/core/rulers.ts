// Réguas: o passo e a altura das marcas, a lista de marcas de uma régua e onde fica o zero. Como o original em 101 capturas
//. Puro: o `Rulers.tsx` só desenha o que `rulerTicks` devolve.

import type { RulerUnit } from './document';
import { RULER_UNITS } from './documentProperties';
import type { Point } from './geometry';
import type { SymbolLevel } from './symbolEdit';
import { showAllSource } from './view';

export type { RulerUnit } from './document';

/** Espessura das réguas e do canto. */
export const RULER_PX = 16;
/** Altura da marca principal (a que tem número), de ponta a ponta menos a linha clara. */
export const MAJOR_TICK_PX = 15;

export interface RulerScheme {
  /** O passo da marca principal, em unidades. */
  readonly major: number;
  /** [passo em unidades, altura em px], do maior para o menor (a principal não entra: vale MAJOR_TICK_PX). */
  readonly levels: readonly (readonly [number, number])[];
}

/** px de tela por unidade do documento: Pixels e Points 1, Inches 72, Centimeters 28,5, Millimeters 2,85 (os da janela Document Properties). */
export const pxPerUnit = (unit: RulerUnit): number => RULER_UNITS.find((u) => u.id === unit)!.px;

/** A principal só desce a 30 px de tela. */
const MIN_MAJOR_PX = 30;
/** 4/3 × 72 e 4/3 × 28,5 caem no limite em ponto flutuante: a comparação com os 30 px, os 24 px e os 3 px aceita este resto. */
const EDGE = 1e-3;
const DECIMAL_MAJORS = [2, 5, 10, 20, 50, 100, 500] as const;

/** As subdivisões de cada principal da família decimal. */
const DECIMAL_LEVELS: Readonly<Record<number, readonly (readonly [number, number])[]>> = {
  500: [[100, 4], [50, 2]],
  100: [[50, 4], [10, 3]],
  50: [[10, 4], [5, 2]],
  20: [[10, 4], [2, 2]],
  10: [[5, 4], [1, 3]],
  5: [[1, 4], [0.5, 2]],
  2: [[1, 4], [0.2, 3]],
};

/** Alturas das subdivisões em metades (1/2, 1/4, ...) de Inches pelo número de níveis (3: 4, 3, 2; 4: 6, 4, 3, 2; 5: 9, 6, 4, 3, 2; 6: 9, 7, 5, 4, 3, 2). */
const INCH_HEIGHTS: Readonly<Record<number, readonly number[]>> = {
  1: [4],
  2: [4, 2],
  3: [4, 3, 2],
  4: [6, 4, 3, 2],
  5: [9, 6, 4, 3, 2],
  6: [9, 7, 5, 4, 3, 2],
};

/** Entre 1 polegada já com 24 px e a 1/64: as frações binárias. */
const INCH_MAJOR_PX = 24;
const INCH_MIN_STEP_PX = 3;
const INCH_MAX_LEVELS = 6;

/**
 * Passo e alturas das marcas para `s` px de tela por unidade. Família decimal (Pixels, Points, Inches (decimal), Centimeters, Millimeters): a
 * principal é a menor de 2, 5, 10, 20, 50, 100, 500 com pelo menos 30 px de tela (1 se uma unidade já tem 30 px) e cada uma tem as subdivisões da
 * tabela; Inches usa frações binárias. Entre 7,68 e 24 px por polegada o original não foi medido: vale o caso medido a 7,68.
 */
export function rulerScheme(unit: RulerUnit, s: number): RulerScheme {
  if (unit === 'inches') {
    if (s < INCH_MAJOR_PX - EDGE) return { major: 5, levels: [[1, 4], [0.5, 2]] };
    const levels: [number, number][] = [];
    let step = 0.5;
    while (levels.length < INCH_MAX_LEVELS && step * s >= INCH_MIN_STEP_PX - EDGE) {
      levels.push([step, 0]);
      step /= 2;
    }
    const heights = INCH_HEIGHTS[levels.length]!;
    return { major: 1, levels: levels.map(([st], i) => [st, heights[i]!] as const) };
  }
  if (s >= MIN_MAJOR_PX - EDGE) {
    if (s < 60 - EDGE) return { major: 1, levels: [[0.5, 4], [0.1, 3]] };
    if (s < 150 - EDGE) return { major: 1, levels: [[0.5, 6], [0.1, 4], [0.05, 2]] };
    return { major: 1, levels: [[0.5, 6], [0.1, 4], [0.02, 2]] };
  }
  const major = DECIMAL_MAJORS.find((m) => m * s >= MIN_MAJOR_PX - EDGE) ?? 500;
  return { major, levels: DECIMAL_LEVELS[major]! };
}

export interface RulerTick {
  /** Coluna (ou linha) na régua. */
  readonly at: number;
  readonly height: number;
  /** Só nas principais: o valor absoluto inteiro ("50" dos dois lados da origem). */
  readonly label: string | null;
}

/** A posição de uma marca de valor `v` a `s` px por unidade: o deslocamento vai ao inteiro de cada lado da origem para longe do zero (149% e 299%). */
const offsetOf = (v: number, s: number): number => Math.sign(v) * Math.round(Math.abs(v) * s);

/**
 * As marcas de 0 a length − 1 de uma régua. `screenScale` = px de tela por px do documento (já com o 4/3 das unidades físicas) e `origin` = a posição
 * (px de tela, pode ser fracionária) do valor 0 na régua. Cada marca leva a altura do maior nível de que é múltipla; a conta é em inteiros (o índice
 * do menor passo), sem resto de ponto flutuante. A marca principal tem o número inteiro, sem sinal.
 */
export function rulerTicks(unit: RulerUnit, screenScale: number, origin: number, length: number): RulerTick[] {
  const s = screenScale * pxPerUnit(unit);
  if (!(s > 0) || length <= 0) return [];
  const scheme = rulerScheme(unit, s);
  const all: readonly (readonly [number, number])[] = [[scheme.major, MAJOR_TICK_PX], ...scheme.levels];
  // O menor passo é a unidade do índice k; cada nível é um múltiplo inteiro dele.
  const unitStep = all.at(-1)![0];
  const ratios = all.map(([step]) => Math.round(step / unitStep));
  const perUnit = s * unitStep;
  const first = Math.floor((0 - origin) / perUnit) - 1;
  const last = Math.ceil((length - origin) / perUnit) + 1;
  const out: RulerTick[] = [];
  for (let k = first; k <= last; k++) {
    const level = ratios.findIndex((r) => k % r === 0);
    if (level < 0) continue;
    const v = k * unitStep;
    const at = Math.round(origin) + offsetOf(v, s);
    if (at < 0 || at >= length) continue;
    out.push({ at, height: all[level]![1], label: level === 0 ? String(Math.round(Math.abs(v))) : null });
  }
  return out;
}

/**
 * Onde fica o 0 das réguas, na coordenada da vista: a cena, a edição de grupo e a de instância no lugar têm o zero no canto do palco; a edição
 * isolada, no registro do símbolo.
 */
export function rulerOrigin(levels: readonly SymbolLevel[]): Point {
  const source = showAllSource(levels).offset;
  const inner = levels.at(-1);
  const view: Point = inner ? [inner.view.tx, inner.view.ty] : [0, 0];
  return [source[0] - view[0], source[1] - view[1]];
}

/** As duas bordas de uma caixa na régua (as "linhas da seleção" do arraste de mover): o que a Rulers desenha em `difference`. */
export interface RulerSelectionLines {
  readonly horizontal: readonly [number, number];
  readonly vertical: readonly [number, number];
}

/** A caixa movida → as colunas (régua de cima) e as linhas (régua da esquerda) das bordas, na coordenada da vista. */
export function selectionLines(box: { minX: number; minY: number; maxX: number; maxY: number }): RulerSelectionLines {
  return { horizontal: [box.minX, box.maxX], vertical: [box.minY, box.maxY] };
}

