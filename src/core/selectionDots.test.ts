// A medida dos pontos do destaque do preenchimento entre a captura do palco sem seleção e a com seleção. Imagens sintéticas pequenas: o que o original
// mostra (o ponto só troca a cor do preenchimento, 255 − P, e o contorno fica como estava) e o que o Flush mostrava antes (ponto sobre o contorno).
import { describe, expect, it } from 'vitest';
import type { RgbaImage } from './png';
import { doubleClickSpread, dotProblems, dotStats, shareOf, type DotRgb, type DotRule } from './selectionDots';

const WHITE: DotRgb = [255, 255, 255];
const BLACK: DotRgb = [0, 0, 0];
const BLUE: DotRgb = [0, 0, 255];
const rule: DotRule = { stroke: BLACK, fills: [BLUE], background: WHITE };

function solid(w: number, h: number, rgb: DotRgb): RgbaImage {
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([...rgb, 255], i * 4);
  return { width: w, height: h, data };
}

function put(image: RgbaImage, x: number, y: number, rgb: DotRgb, alpha = 255): void {
  image.data.set([...rgb, alpha], (y * image.width + x) * 4);
}

function at(image: RgbaImage, x: number, y: number): DotRgb {
  const i = (y * image.width + x) * 4;
  return [image.data[i]!, image.data[i + 1]!, image.data[i + 2]!];
}

function copy(image: RgbaImage): RgbaImage {
  return { width: image.width, height: image.height, data: new Uint8Array(image.data) };
}

/** 16 × 16 branco com um retângulo azul de x e y de 3 a 12, e o contorno preto de 1 px na volta dele (miolo de 4 a 11). */
function scene(): RgbaImage {
  const image = solid(16, 16, WHITE);
  for (let y = 3; y <= 12; y++) {
    for (let x = 3; x <= 12; x++) put(image, x, y, x === 3 || x === 12 || y === 3 || y === 12 ? BLACK : BLUE);
  }
  return image;
}

/** Os oito pontos no miolo, nas duas fases diagonais da grade 4 × 4: (0, 0) e (2, 2). */
const DOTS: readonly [number, number][] = [[4, 4], [4, 8], [8, 4], [8, 8], [6, 6], [6, 10], [10, 6], [10, 10]];

/** Copia `none` com o pixel de cada ponto invertido (255 − cor), como o original faz no miolo. */
function withDots(none: RgbaImage, dots: readonly [number, number][] = DOTS): RgbaImage {
  const out = copy(none);
  for (const [x, y] of dots) put(out, x, y, at(none, x, y).map((v) => 255 - v) as unknown as DotRgb);
  return out;
}

describe('shareOf', () => {
  it('a fração do preenchimento que inverte: (0, 0, 63) vira (63, 63, 0) sobre o azul', () => {
    expect(shareOf([0, 0, 63], [63, 63, 0], [0, 0, 255])).toBeCloseTo(0.247, 2);
  });

  it('o pixel inteiro é a fração 1', () => {
    expect(shareOf([0, 0, 255], [255, 255, 0], [0, 0, 255])).toBe(1);
  });

  it('canais que não concordam com a mesma fração: null', () => {
    expect(shareOf([0, 0, 63], [63, 200, 0], [0, 0, 255])).toBeNull();
  });
});

describe('dotStats', () => {
  it('miolo do preenchimento: o ponto é 255 − P', () => {
    const none = scene();
    const stats = dotStats(none, withDots(none), rule);
    expect(stats.changed).toBe(8);
    expect(stats.whole).toBe(8);
    expect(stats.interiorOff).toBe(0);
    expect(stats.strokeChanged).toBe(0);
    expect(stats.backgroundChanged).toBe(0);
    expect(stats.offGrid).toBe(0);
    expect(stats.phases).toEqual({ '0,0': 4, '2,2': 4 });
    expect(dotProblems(stats)).toEqual([]);
  });

  it('miolo que muda e não vira 255 − P é problema', () => {
    const none = scene();
    const selected = withDots(none);
    put(selected, 4, 4, [200, 200, 0]);
    const stats = dotStats(none, selected, rule);
    expect(stats.interiorOff).toBe(1);
    expect(dotProblems(stats)).toEqual([expect.stringContaining('miolo')]);
  });

  it('pixel com a cor exata do contorno que muda é problema', () => {
    const none = scene();
    const selected = withDots(none);
    // (4, 3) é do contorno de cima: o ponto do Flush caía aqui.
    put(selected, 4, 3, WHITE);
    const stats = dotStats(none, selected, rule);
    expect(stats.strokeChanged).toBe(1);
    expect(dotProblems(stats)).toEqual(expect.arrayContaining([expect.stringContaining('contorno')]));
  });

  it('com tolerância, o contorno que muda pouco ainda conta como igual', () => {
    const none = scene();
    const selected = withDots(none);
    put(selected, 4, 3, [2, 1, 0]);
    expect(dotStats(none, selected, { ...rule, tolerance: 0 }).strokeChanged).toBe(1);
    expect(dotStats(none, selected, { ...rule, tolerance: 2 }).strokeChanged).toBe(0);
  });

  it('o fundo não muda', () => {
    const none = scene();
    const selected = withDots(none);
    put(selected, 1, 1, BLACK);
    const stats = dotStats(none, selected, rule);
    expect(stats.backgroundChanged).toBe(1);
    expect(dotProblems(stats)).toEqual(expect.arrayContaining([expect.stringContaining('fundo')]));
  });

  it('pixel de borda: parte do preenchimento e parte do pixel composto', () => {
    const none = scene();
    // Azul 25% sobre preto: o original inverte só a parte do preenchimento, (0, 0, 63) vira (63, 63, 0).
    put(none, 8, 8, [0, 0, 63]);
    const selected = withDots(none, DOTS.filter(([x, y]) => x !== 8 || y !== 8));
    put(selected, 8, 8, [63, 63, 0]);
    // Metade do pixel composto (100, 100, 255) invertida: o Flush mistura 50% de 255 − N.
    put(none, 10, 10, [100, 100, 255]);
    put(selected, 10, 10, [128, 128, 128]);
    // Nenhuma das duas regras.
    put(none, 6, 10, [10, 20, 30]);
    put(selected, 6, 10, [200, 10, 50]);
    const stats = dotStats(none, selected, rule);
    expect(stats.changed).toBe(8);
    expect(stats.whole).toBe(5);
    expect(stats.fillShare).toBe(1);
    expect(stats.composedShare).toBe(1);
    expect(stats.other).toBe(1);
    // A borda e o que não segue regra nenhuma não são barrados.
    expect(dotProblems(stats)).toEqual([]);
  });

  it('com tolerância, o pixel de borda a 1% do preenchimento ou do fundo não é miolo nem fundo: a parte que inverte não é problema', () => {
    const none = scene();
    // Azul a 99% sobre o preto, (0, 0, 253): a parte do preenchimento inverte e o ponto vira (253, 253, 0), a 2 de 255 − P = (255, 255, 0).
    put(none, 8, 8, [0, 0, 253]);
    // Branco a 99% de fundo, (253, 253, 255) na borda de fora: a parte do preenchimento que inverte leva o ponto a (250, 250, 252) (1,2% do pixel composto invertido).
    put(none, 0, 0, [253, 253, 255]);
    const selected = withDots(none, DOTS.filter(([x, y]) => x !== 8 || y !== 8));
    put(selected, 8, 8, [253, 253, 0]);
    put(selected, 0, 0, [250, 250, 252]);
    const stats = dotStats(none, selected, { ...rule, tolerance: 2 });
    expect(stats.changed).toBe(9);
    expect(stats.interiorOff).toBe(0);
    expect(stats.backgroundChanged).toBe(0);
    expect(stats.fillShare).toBe(1);
    expect(stats.composedShare).toBe(1);
    expect(stats.offGrid).toBe(0);
    expect(dotProblems(stats)).toEqual([]);
  });

  it('com tolerância, o miolo e o fundo exatos que mudam continuam problema', () => {
    const none = scene();
    const selected = withDots(none);
    put(selected, 4, 4, [200, 200, 0]);
    put(selected, 1, 1, [250, 250, 250]);
    const stats = dotStats(none, selected, { ...rule, tolerance: 2 });
    expect(stats.interiorOff).toBe(1);
    expect(stats.backgroundChanged).toBe(1);
  });

  it('ponto fora das duas fases diagonais da grade 4 × 4 é problema', () => {
    const none = scene();
    const stats = dotStats(none, withDots(none, [...DOTS, [5, 4]]), rule);
    expect(stats.changed).toBe(9);
    expect(stats.offGrid).toBe(1);
    expect(dotProblems(stats)).toEqual([expect.stringContaining('grade')]);
  });

  it('a grade pode ter qualquer fase, desde que sejam duas e diagonais', () => {
    const none = scene();
    const shifted = DOTS.map(([x, y]) => [x + 1, y] as [number, number]);
    const stats = dotStats(none, withDots(none, shifted), rule);
    expect(stats.phases).toEqual({ '1,0': 4, '3,2': 4 });
    expect(stats.offGrid).toBe(0);
  });

  it('pixel transparente não conta', () => {
    const none = scene();
    const selected = withDots(none);
    put(selected, 1, 1, BLACK, 0);
    const stats = dotStats(none, selected, rule);
    expect(stats.compared).toBe(16 * 16 - 1);
    expect(stats.backgroundChanged).toBe(0);
    expect(stats.changed).toBe(8);
  });

  it('nenhum ponto é problema', () => {
    const none = scene();
    const stats = dotStats(none, copy(none), rule);
    expect(stats.changed).toBe(0);
    expect(dotProblems(stats)).toEqual([expect.stringContaining('nenhum')]);
  });

  it('o contorno nulo não vigia pixel nenhum', () => {
    const none = scene();
    const selected = withDots(none);
    put(selected, 4, 3, WHITE);
    expect(dotStats(none, selected, { ...rule, stroke: null }).strokeChanged).toBe(0);
  });

  it('faixa de pixels mudados: fora dela é problema', () => {
    const none = scene();
    const stats = dotStats(none, withDots(none), rule);
    expect(dotProblems(stats, { changed: [8, 8] })).toEqual([]);
    expect(dotProblems(stats, { changed: [9, 12] })).toEqual([expect.stringContaining('8')]);
  });

  it('tamanhos diferentes lançam erro', () => {
    expect(() => dotStats(solid(4, 4, WHITE), solid(5, 4, WHITE), rule)).toThrow(/4x4.*5x4/);
  });

  it('não muda as imagens recebidas', () => {
    const none = scene();
    const selected = withDots(none);
    const noneBytes = new Uint8Array(none.data);
    const selectedBytes = new Uint8Array(selected.data);
    dotStats(none, selected, rule);
    expect(none.data).toEqual(noneBytes);
    expect(selected.data).toEqual(selectedBytes);
  });
});

describe('doubleClickSpread', () => {
  it('duplo clique: mudança longe do traço é contada', () => {
    const none = scene();
    const click = withDots(none);
    const dbl = copy(click);
    // O traço engrossado cobre o pixel junto dele (4, 5), a 1 px do contorno; (7, 8) está a 4 px do mais perto.
    put(dbl, 4, 5, BLACK);
    expect(doubleClickSpread(none, click, dbl, rule, 3)).toBe(0);
    put(dbl, 7, 8, BLACK);
    expect(doubleClickSpread(none, click, dbl, rule, 3)).toBe(1);
  });

  it('a faixa em pixels: a 3 px de um pixel de traço ainda é perto, a 4 px não', () => {
    const none = scene();
    const click = withDots(none);
    // O contorno está em x e y = 3 e 12: (6, 6) fica a 3 px do de cima e do da esquerda, (7, 7) a 4 px do mais perto.
    const near = copy(click);
    put(near, 6, 6, BLACK);
    const far = copy(click);
    put(far, 7, 7, BLACK);
    expect(doubleClickSpread(none, click, near, rule, 3)).toBe(0);
    expect(doubleClickSpread(none, click, far, rule, 3)).toBe(1);
    expect(doubleClickSpread(none, click, far, rule, 4)).toBe(0);
  });

  it('o clique igual ao duplo clique: nada longe do traço', () => {
    const none = scene();
    const click = withDots(none);
    expect(doubleClickSpread(none, click, copy(click), rule, 3)).toBe(0);
  });

  it('tamanhos diferentes lançam erro', () => {
    expect(() => doubleClickSpread(solid(4, 4, WHITE), solid(4, 4, WHITE), solid(4, 5, WHITE), rule, 3)).toThrow(/4x5/);
  });

  it('o problema do duplo clique entra em dotProblems', () => {
    const none = scene();
    const stats = dotStats(none, withDots(none), rule);
    expect(dotProblems(stats, { spread: 2 })).toEqual([expect.stringContaining('duplo clique')]);
    expect(dotProblems(stats, { spread: 0 })).toEqual([]);
  });
});
