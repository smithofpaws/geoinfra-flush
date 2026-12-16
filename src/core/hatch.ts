// Hachura (função do Flush, o original não tem): o ladrilho que se repete dentro da forma, em vetor. As oito prontas, o ladrilho de um símbolo
// Hatch, o plano de desenho (quais ladrilhos tocam a área), a guarda de ciclo, a miniatura e as caixas da Gradient Transform. Puro e imutável;
// quem pinta (contentDraw.ts) recebe o plano e põe as linhas.
import { applyMatrix, compose, invert, translation, type Matrix } from './affine';
import type { FrameContent, GroupElement, SymbolItem, Timeline } from './document';
import type { Box, Point } from './geometry';
import { strokePad } from './group';
import { symbolBox, symbolContent } from './symbol';
import { emptyShape, lineShape, mergeShapes, ovalShape, type Fill, type HatchFill, type HatchPreset, type HatchSource, type Shape, type Stroke } from './shape';

/** As oito prontas, na ordem da lista do painel Color. */
export const HATCH_PRESETS: readonly HatchPreset[] = ['diagonal', 'diagonalReverse', 'crosshatch', 'horizontal', 'vertical', 'grid', 'dots', 'brick'];

export const HATCH_PRESET_LABELS: Readonly<Record<HatchPreset, string>> = {
  diagonal: 'Diagonal',
  diagonalReverse: 'Diagonal Reverse',
  crosshatch: 'Crosshatch',
  horizontal: 'Horizontal',
  vertical: 'Vertical',
  grid: 'Grid',
  dots: 'Dots',
  brick: 'Brick',
};

/** A hachura que o Type Hatch escolhe na primeira vez. */
export const DEFAULT_HATCH: HatchSource = { preset: 'diagonal' };

/** O traço das linhas das prontas, em px do ladrilho (escala com a matriz e com o zoom). */
export const HATCH_LINE_PX = 1;
/** O raio do ponto da pronta Dots, em px do ladrilho. */
export const HATCH_DOT_RADIUS_PX = 1;
/** Acima disto o ladrilho vira um padrão (uma tela repetida): nessa conta cada ladrilho tem poucos pixels. */
export const HATCH_MAX_TILES = 4096;
/** Quantas hachuras de símbolo podem estar uma dentro da outra. */
export const HATCH_MAX_DEPTH = 3;
/** Um ladrilho de largura ou altura menor que um twip (0,05 px) não se desenha. */
const MIN_PERIOD = 0.05;

/** 'p:diagonal' ou 's:sym-3': a fonte como texto (chaves de cache). */
export const hatchSourceKey = (s: HatchSource): string => ('preset' in s ? `p:${s.preset}` : `s:${s.symbolId}`);

/** A geometria de uma pronta: período, linhas e pontos no espaço do ladrilho (px, grade de twips). Os .5 deixam a linha de 1 px nítida a 100%. */
export interface PresetHatch {
  readonly period: Box;
  readonly lines: readonly (readonly [Point, Point])[];
  readonly dots: readonly Point[];
}

const cell = (size: number): Box => ({ minX: 0, minY: 0, maxX: size, maxY: size });
const DIAGONAL: readonly [Point, Point] = [[0, 8], [8, 0]];
const DIAGONAL_REVERSE: readonly [Point, Point] = [[0, 0], [8, 8]];
const HORIZONTAL: readonly [Point, Point] = [[0, 3.5], [8, 3.5]];
const VERTICAL: readonly [Point, Point] = [[3.5, 0], [3.5, 8]];

export const PRESET_HATCHES: Readonly<Record<HatchPreset, PresetHatch>> = {
  diagonal: { period: cell(8), lines: [DIAGONAL], dots: [] },
  diagonalReverse: { period: cell(8), lines: [DIAGONAL_REVERSE], dots: [] },
  crosshatch: { period: cell(8), lines: [DIAGONAL, DIAGONAL_REVERSE], dots: [] },
  horizontal: { period: cell(8), lines: [HORIZONTAL], dots: [] },
  vertical: { period: cell(8), lines: [VERTICAL], dots: [] },
  grid: { period: cell(8), lines: [HORIZONTAL, VERTICAL], dots: [] },
  dots: { period: cell(8), lines: [], dots: [[4, 4]] },
  // Tijolo: duas juntas horizontais por período e as verticais alternadas; a ponta de baixo da vertical da direita (11,5; 16,5) cai na junta do ladrilho de baixo.
  brick: { period: cell(16), lines: [[[0, 0.5], [16, 0.5]], [[0, 8.5], [16, 8.5]], [[3.5, 0.5], [3.5, 8.5]], [[11.5, 8.5], [11.5, 16.5]]], dots: [] },
};

/**
 * O que se desenha de um ladrilho: a pronta (geometria e cor) ou o conteúdo do símbolo. `period` é a caixa que se repete e `ink`, a caixa de tinta
 * (com o traço que passa do período), as duas no espaço do ladrilho.
 */
export type HatchTile =
  | { readonly kind: 'preset'; readonly period: Box; readonly ink: Box; readonly preset: PresetHatch; readonly color: string }
  | { readonly kind: 'symbol'; readonly period: Box; readonly ink: Box; readonly content: FrameContent };

/** O símbolo da Library pelo id. */
export type HatchLookup = (symbolId: string) => SymbolItem | undefined;
/** Sem Library: as hachuras de símbolo não se desenham, as prontas sim. */
export const NO_HATCH_LIBRARY: HatchLookup = () => undefined;

const lookups = new WeakMap<readonly SymbolItem[], HatchLookup>();
/** A busca por id numa Library (um mapa por lista, feito na primeira busca). */
export function hatchLookupOf(library: readonly SymbolItem[]): HatchLookup {
  let lookup = lookups.get(library);
  if (!lookup) {
    let byId: Map<string, SymbolItem> | undefined;
    lookup = (id) => (byId ??= new Map(library.map((i) => [i.id, i]))).get(id);
    lookups.set(library, lookup);
  }
  return lookup;
}

/** A caixa de uma pronta com o traço das linhas e o raio dos pontos: o período e o que passa dele. */
function presetInk(g: PresetHatch): Box {
  let { minX, minY, maxX, maxY } = g.period;
  const grow = (p: Point, pad: number): void => {
    minX = Math.min(minX, p[0] - pad);
    minY = Math.min(minY, p[1] - pad);
    maxX = Math.max(maxX, p[0] + pad);
    maxY = Math.max(maxY, p[1] + pad);
  };
  for (const [a, b] of g.lines) {
    grow(a, HATCH_LINE_PX / 2);
    grow(b, HATCH_LINE_PX / 2);
  }
  for (const d of g.dots) grow(d, HATCH_DOT_RADIUS_PX);
  return { minX, minY, maxX, maxY };
}

const presetTiles = new WeakMap<HatchFill, HatchTile>();
const symbolTiles = new WeakMap<Timeline, HatchTile | null>();

/** O ladrilho de um símbolo: o quadro 1 e a caixa sem traço dele (período) com a tinta do traço; null se vazio ou menor que um twip. */
function symbolTile(item: SymbolItem): HatchTile | null {
  if (symbolTiles.has(item.timeline)) return symbolTiles.get(item.timeline)!;
  const period = symbolBox(item);
  let tile: HatchTile | null = null;
  if (period && period.maxX - period.minX >= MIN_PERIOD && period.maxY - period.minY >= MIN_PERIOD) {
    const content = symbolContent(item);
    const group: GroupElement = { kind: 'group', shape: content.shape, elements: content.elements };
    const pad = strokePad(group);
    tile = { kind: 'symbol', period, ink: { minX: period.minX - pad, minY: period.minY - pad, maxX: period.maxX + pad, maxY: period.maxY + pad }, content };
  }
  symbolTiles.set(item.timeline, tile);
  return tile;
}

/**
 * O ladrilho de uma hachura: a pronta sempre (sem cor, em preto); o símbolo pelo quadro 1 de agora. 'missing' = o símbolo não está na Library; null = o ladrilho
 * é vazio ou menor que um twip (não desenha nada). Memo por hachura (pronta) e por timeline (símbolo): editar o símbolo muda o timeline e o ladrilho.
 */
export function hatchTileFor(fill: HatchFill, lookup: HatchLookup): HatchTile | 'missing' | null {
  const source = fill.source;
  if ('preset' in source) {
    let tile = presetTiles.get(fill);
    if (!tile) {
      const preset = PRESET_HATCHES[source.preset];
      presetTiles.set(fill, (tile = { kind: 'preset', period: preset.period, ink: presetInk(preset), preset, color: fill.color ?? '#000000' }));
    }
    return tile;
  }
  const item = lookup(source.symbolId);
  return item ? symbolTile(item) : 'missing';
}

/** A matriz do ladrilho (col, row): matrix · T(col·w, row·h), w × h o período. Exata: os ladrilhos emendam, arredondar abriria fresta. */
export function hatchTileMatrix(matrix: Matrix, period: Box, col: number, row: number): Matrix {
  return compose(matrix, translation(col * (period.maxX - period.minX), row * (period.maxY - period.minY)));
}

/** A matriz do canto do período ao espaço da forma: matrix · T(period.minX, period.minY) (a Gradient Transform e o padrão usam). */
export function hatchCornerMatrix(matrix: Matrix, period: Box): Matrix {
  return compose(matrix, translation(period.minX, period.minY));
}

export type HatchFillPlan =
  | { readonly kind: 'none' }
  | { readonly kind: 'tiles'; readonly cols: readonly [number, number]; readonly rows: readonly [number, number]; readonly count: number }
  | { readonly kind: 'pattern' };

const finiteMatrix = (m: Matrix): boolean => [m.a, m.b, m.c, m.d, m.tx, m.ty].every(Number.isFinite);

/**
 * Os ladrilhos cuja caixa de tinta, levada pela matriz, toca `area` (espaço da forma): a caixa de `area` levada pela inversa, colunas de
 * (B.minX − ink.maxX)/w até (B.maxX − ink.minX)/w sem contar quem só encosta, o mesmo nas linhas. 'none' sem inversa, com número que não é finito,
 * com período menor que um twip ou sem nenhum ladrilho; 'pattern' acima de HATCH_MAX_TILES.
 */
export function hatchFillPlan(matrix: Matrix, tile: HatchTile, area: Box): HatchFillPlan {
  const w = tile.period.maxX - tile.period.minX;
  const h = tile.period.maxY - tile.period.minY;
  if (!(w >= MIN_PERIOD) || !(h >= MIN_PERIOD) || !finiteMatrix(matrix)) return { kind: 'none' };
  const inverse = invert(matrix);
  if (!inverse) return { kind: 'none' };
  const corners = [applyMatrix(inverse, [area.minX, area.minY]), applyMatrix(inverse, [area.maxX, area.minY]), applyMatrix(inverse, [area.minX, area.maxY]), applyMatrix(inverse, [area.maxX, area.maxY])];
  const us = corners.map((p) => p[0]);
  const vs = corners.map((p) => p[1]);
  if (![...us, ...vs].every(Number.isFinite)) return { kind: 'none' };
  const [minU, maxU, minV, maxV] = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)];
  // `+ 0` tira o -0 do arredondamento.
  const c0 = Math.floor((minU - tile.ink.maxX) / w) + 1 + 0;
  const c1 = Math.ceil((maxU - tile.ink.minX) / w) - 1 + 0;
  const r0 = Math.floor((minV - tile.ink.maxY) / h) + 1 + 0;
  const r1 = Math.ceil((maxV - tile.ink.minY) / h) - 1 + 0;
  if (!Number.isFinite(c0 + c1 + r0 + r1) || c1 < c0 || r1 < r0) return { kind: 'none' };
  const count = (c1 - c0 + 1) * (r1 - r0 + 1);
  if (count > HATCH_MAX_TILES) return { kind: 'pattern' };
  return { kind: 'tiles', cols: [c0, c1], rows: [r0, r1], count };
}

/** As células do período (espaço do ladrilho) que cobrem uma área; sem o teto de ladrilhos do palco, porque quem pede (a conversão em vetor) tem o próprio teto. */
export interface HatchCellRange {
  readonly cols: readonly [number, number];
  readonly rows: readonly [number, number];
  readonly count: number;
}

/**
 * As células do período cuja caixa, levada pela matriz, pode tocar `area` (espaço da forma): a caixa de `area` levada pela inversa, colunas de
 * floor((minU − period.minX) / w) até floor((maxU − period.minX) / w), o mesmo nas linhas. Um pouco mais larga que `hatchFillPlan` (conta também a
 * célula que só encosta na área e não olha a tinta que passa do período: a tinta de cada célula já foi recortada por ela). null sem inversa, com
 * número que não é finito ou com período menor que um twip. Sem teto.
 */
export function hatchCellRange(matrix: Matrix, period: Box, area: Box): HatchCellRange | null {
  const w = period.maxX - period.minX;
  const h = period.maxY - period.minY;
  if (!(w >= MIN_PERIOD) || !(h >= MIN_PERIOD) || !finiteMatrix(matrix)) return null;
  const inverse = invert(matrix);
  if (!inverse) return null;
  const corners = [applyMatrix(inverse, [area.minX, area.minY]), applyMatrix(inverse, [area.maxX, area.minY]), applyMatrix(inverse, [area.minX, area.maxY]), applyMatrix(inverse, [area.maxX, area.maxY])];
  const us = corners.map((p) => p[0]);
  const vs = corners.map((p) => p[1]);
  if (![...us, ...vs].every(Number.isFinite)) return null;
  // `+ 0` tira o -0 do arredondamento.
  const c0 = Math.floor((Math.min(...us) - period.minX) / w) + 0;
  const c1 = Math.floor((Math.max(...us) - period.minX) / w) + 0;
  const r0 = Math.floor((Math.min(...vs) - period.minY) / h) + 0;
  const r1 = Math.floor((Math.max(...vs) - period.minY) / h) + 0;
  if (!Number.isFinite(c0 + c1 + r0 + r1)) return null;
  return { cols: [c0, c1], rows: [r0, r1], count: (c1 - c0 + 1) * (r1 - r0 + 1) };
}

/**
 * A pronta como forma (espaço do ladrilho), a mesma geometria que o palco desenha: cada linha de PRESET_HATCHES um traço de HATCH_LINE_PX de ponta reta na `color`
 * e cada ponto um disco de raio HATCH_DOT_RADIUS_PX preenchido, fundidos (as linhas que se cruzam dividem as arestas, como as da Grid e da Crosshatch).
 */
export function presetTileShape(preset: HatchPreset, color: string): Shape {
  const geometry = PRESET_HATCHES[preset];
  const stroke: Stroke = { color, thickness: HATCH_LINE_PX, cap: 'none' };
  const fill: Fill = { color };
  let shape = emptyShape();
  for (const [a, b] of geometry.lines) shape = mergeShapes(shape, lineShape(a, b, stroke));
  for (const [x, y] of geometry.dots) {
    const r = HATCH_DOT_RADIUS_PX;
    shape = mergeShapes(shape, ovalShape({ left: x - r, top: y - r, right: x + r, bottom: y + r }, fill, null));
  }
  return shape;
}

/** A pilha de hachuras em desenho depois de entrar em `source`: null = ciclo (o símbolo já está na pilha) ou fundo demais. A pronta não entra na pilha. */
export function nextHatchStack(stack: readonly string[], source: HatchSource): readonly string[] | null {
  if ('preset' in source) return stack;
  if (stack.includes(source.symbolId) || stack.length >= HATCH_MAX_DEPTH) return null;
  return [...stack, source.symbolId];
}

/** O lado da célula da lista do Color (miniatura de 26 px). */
const THUMB_CELL_PX = 26;

/** A matriz da miniatura: escala min(1, metade da célula / maior lado) (pelo menos dois ladrilhos na célula) e o canto do período na origem dela. */
export function hatchThumbMatrix(period: Box, cellPx = THUMB_CELL_PX): Matrix {
  const side = Math.max(period.maxX - period.minX, period.maxY - period.minY);
  const s = side > 0 ? Math.min(1, cellPx / 2 / side) : 1;
  return { a: s, b: 0, c: 0, d: s, tx: 0 - s * period.minX, ty: 0 - s * period.minY };
}

/** A caixa do ladrilho (o período) de uma hachura, para as alças da Gradient Transform; undefined = sem símbolo ou vazio (conta como sólido). */
export type HatchBoxes = (fill: HatchFill) => Box | undefined;
/** Sem Library: só as prontas têm caixa. */
export const NO_HATCH_BOXES: HatchBoxes = (fill) => ('preset' in fill.source ? PRESET_HATCHES[fill.source.preset].period : undefined);

/** As caixas pela Library: o período da pronta ou o do símbolo (a caixa sem traço do quadro 1). */
export function hatchBoxesOf(library: readonly SymbolItem[]): HatchBoxes {
  const lookup = hatchLookupOf(library);
  return (fill) => {
    const tile = hatchTileFor(fill, lookup);
    return tile && tile !== 'missing' ? tile.period : undefined;
  };
}
