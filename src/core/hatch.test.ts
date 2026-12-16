// A regra da hachura: as oito prontas, o ladrilho de um símbolo, o plano de desenho (quais ladrilhos tocam a área), a guarda de ciclo e a miniatura.
import { describe, expect, it } from 'vitest';
import { IDENTITY, applyMatrix, type Matrix } from './affine';
import { createLayer, type SymbolItem } from './document';
import type { Box, Point } from './geometry';
import {
  DEFAULT_HATCH,
  HATCH_LINE_PX,
  HATCH_MAX_DEPTH,
  HATCH_MAX_TILES,
  HATCH_PRESETS,
  HATCH_PRESET_LABELS,
  NO_HATCH_BOXES,
  NO_HATCH_LIBRARY,
  PRESET_HATCHES,
  hatchBoxesOf,
  hatchCellRange,
  hatchCornerMatrix,
  hatchFillPlan,
  hatchLookupOf,
  hatchSourceKey,
  hatchThumbMatrix,
  hatchTileFor,
  hatchTileMatrix,
  nextHatchStack,
  presetTileShape,
  type HatchTile,
} from './hatch';
import { fillAt, rectangleShape, shapeBounds, type HatchFill, type HatchPreset, type Shape } from './shape';

const M = (a: number, b: number, c: number, d: number, tx: number, ty: number): Matrix => ({ a, b, c, d, tx, ty });
const box = (minX: number, minY: number, maxX: number, maxY: number): Box => ({ minX, minY, maxX, maxY });
const presetFill = (preset: HatchPreset, over: Partial<HatchFill> = {}): HatchFill => ({ source: { preset }, matrix: IDENTITY, color: '#ff0000', ...over });
const symbolFill = (symbolId: string, matrix: Matrix = IDENTITY): HatchFill => ({ source: { symbolId }, matrix });
const symbol = (id: string, shape: Shape): SymbolItem => {
  const layer = createLayer(1);
  return { id, name: id, symbolType: 'graphic', hatch: true, timeline: { name: id, layers: [{ ...layer, keyframes: [{ ...layer.keyframes[0]!, shape }] }] } };
};
const square = (x0: number, y0: number, x1: number, y1: number): Shape => rectangleShape({ left: x0, top: y0, right: x1, bottom: y1 }, { color: '#00ff00' }, null);
const stroked = (x0: number, y0: number, x1: number, y1: number, thickness: number): Shape => rectangleShape({ left: x0, top: y0, right: x1, bottom: y1 }, { color: '#00ff00' }, { color: '#000000', thickness });
const tileOf = (f: HatchFill, library: readonly SymbolItem[] = []): HatchTile => {
  const t = hatchTileFor(f, hatchLookupOf(library));
  if (!t || t === 'missing') throw new Error('esperado um ladrilho');
  return t;
};
const onGrid = (v: number): boolean => Math.abs(v * 20 - Math.round(v * 20)) < 1e-9;

describe('as hachuras prontas', () => {
  it('as oito prontas e os rótulos seguem a ordem da lista', () => {
    expect(HATCH_PRESETS).toEqual(['diagonal', 'diagonalReverse', 'crosshatch', 'horizontal', 'vertical', 'grid', 'dots', 'brick']);
    expect(HATCH_PRESETS.map((p) => HATCH_PRESET_LABELS[p])).toEqual(['Diagonal', 'Diagonal Reverse', 'Crosshatch', 'Horizontal', 'Vertical', 'Grid', 'Dots', 'Brick']);
    expect(DEFAULT_HATCH).toEqual({ preset: 'diagonal' });
    expect(HATCH_LINE_PX).toBe(1);
    expect(hatchSourceKey({ preset: 'diagonal' })).toBe('p:diagonal');
    expect(hatchSourceKey({ symbolId: 'sym-3' })).toBe('s:sym-3');
  });

  it('as prontas têm os pontos na grade de twips e o período da tabela', () => {
    const period = (p: HatchPreset): Box => PRESET_HATCHES[p].period;
    for (const p of HATCH_PRESETS) {
      const g = PRESET_HATCHES[p];
      for (const [a, b] of g.lines) for (const v of [...a, ...b]) expect(onGrid(v), `${p} ${v}`).toBe(true);
      for (const d of g.dots) for (const v of d) expect(onGrid(v), `${p} ponto ${v}`).toBe(true);
      expect(period(p).minX).toBe(0);
      expect(period(p).minY).toBe(0);
    }
    for (const p of HATCH_PRESETS) expect(period(p)).toEqual(p === 'brick' ? box(0, 0, 16, 16) : box(0, 0, 8, 8));
    expect(PRESET_HATCHES.diagonal.lines).toEqual([[[0, 8], [8, 0]]]);
    expect(PRESET_HATCHES.diagonalReverse.lines).toEqual([[[0, 0], [8, 8]]]);
    expect(PRESET_HATCHES.crosshatch.lines).toHaveLength(2);
    expect(PRESET_HATCHES.horizontal.lines).toEqual([[[0, 3.5], [8, 3.5]]]);
    expect(PRESET_HATCHES.vertical.lines).toEqual([[[3.5, 0], [3.5, 8]]]);
    expect(PRESET_HATCHES.grid.lines).toHaveLength(2);
    expect(PRESET_HATCHES.dots.dots).toEqual([[4, 4]]);
    expect(PRESET_HATCHES.dots.lines).toEqual([]);
    expect(PRESET_HATCHES.brick.lines).toHaveLength(4);
  });

  it('toda ponta de linha de uma pronta continua no ladrilho vizinho ou cai sobre outra linha', () => {
    const near = (a: Point, b: Point): boolean => Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;
    const dir = (a: Point, b: Point): Point => [b[0] - a[0], b[1] - a[1]];
    const cross = (u: Point, v: Point): number => u[0] * v[1] - u[1] * v[0];
    for (const p of HATCH_PRESETS) {
      const g = PRESET_HATCHES[p];
      const w = g.period.maxX - g.period.minX;
      const h = g.period.maxY - g.period.minY;
      const shifts: Point[] = [[0, 0], [w, 0], [-w, 0], [0, h], [0, -h], [w, h], [w, -h], [-w, h], [-w, -h]];
      for (const [a, b] of g.lines) {
        for (const end of [a, b]) {
          // Continua: outra linha (de outro ladrilho) colinear com ponta nesse ponto.
          const continues = g.lines.some(([c, d]) =>
            shifts.some(([sx, sy]) => {
              if (sx === 0 && sy === 0 && c === a && d === b) return false;
              const c2: Point = [c[0] + sx, c[1] + sy];
              const d2: Point = [d[0] + sx, d[1] + sy];
              const touches = near(c2, end) || near(d2, end);
              return touches && Math.abs(cross(dir(c2, d2), dir(a, b))) < 1e-9;
            }),
          );
          // Ou cai sobre outra linha da rede (o T do Brick): horizontal ou vertical que passa pelo ponto.
          const onLine = g.lines.some(([c, d]) =>
            [-1, 0, 1].some((k) =>
              [-1, 0, 1].some((m) => {
                if (k === 0 && m === 0 && c === a && d === b) return false;
                const c2: Point = [c[0] + k * w, c[1] + m * h];
                const d2: Point = [d[0] + k * w, d[1] + m * h];
                const between = (v: number, lo: number, hi: number): boolean => v >= Math.min(lo, hi) - 1e-9 && v <= Math.max(lo, hi) + 1e-9;
                const collinear = Math.abs(cross(dir(c2, d2), dir(c2, end))) < 1e-9;
                return collinear && between(end[0], c2[0], d2[0]) && between(end[1], c2[1], d2[1]);
              }),
            ),
          );
          expect(continues || onLine, `${p}: ponta ${end}`).toBe(true);
        }
      }
    }
  });

  it('o ladrilho de uma pronta leva a cor e uma caixa de tinta que cobre o traço de 1 px', () => {
    const t = tileOf(presetFill('diagonal', { color: '#336699' }));
    expect(t.kind).toBe('preset');
    if (t.kind !== 'preset') return;
    expect(t.color).toBe('#336699');
    expect(t.period).toEqual(box(0, 0, 8, 8));
    expect(t.ink.minX).toBeLessThanOrEqual(-HATCH_LINE_PX / 2);
    expect(t.ink.maxY).toBeGreaterThanOrEqual(8 + HATCH_LINE_PX / 2);
    // Sem cor a pronta desenha em preto.
    const noColor = tileOf({ source: { preset: 'dots' }, matrix: IDENTITY });
    expect(noColor.kind === 'preset' && noColor.color).toBe('#000000');
    // O mesmo objeto de hachura dá o mesmo ladrilho (memo).
    const f = presetFill('grid');
    expect(hatchTileFor(f, NO_HATCH_LIBRARY)).toBe(hatchTileFor(f, NO_HATCH_LIBRARY));
  });
});

describe('o ladrilho de um símbolo', () => {
  it('o ladrilho do símbolo é a caixa sem traço com o registro na origem', () => {
    const sym = symbol('sym-1', square(-10, -5, 10, 5));
    const t = tileOf(symbolFill('sym-1'), [sym]);
    expect(t.kind).toBe('symbol');
    expect(t.period).toEqual(box(-10, -5, 10, 5));
    expect(t.ink).toEqual(box(-10, -5, 10, 5));
  });

  it('a caixa de tinta conta o traço que passa do período', () => {
    const sym = symbol('sym-1', stroked(0, 0, 10, 10, 4));
    const t = tileOf(symbolFill('sym-1'), [sym]);
    expect(t.period).toEqual(box(0, 0, 10, 10));
    expect(t.ink).toEqual(box(-2, -2, 12, 12));
  });

  it('o ladrilho é o conteúdo de agora do símbolo', () => {
    const a = symbol('sym-1', square(0, 0, 10, 10));
    const b = symbol('sym-1', square(0, 0, 30, 10));
    const ta = tileOf(symbolFill('sym-1'), [a]);
    const tb = tileOf(symbolFill('sym-1'), [b]);
    expect(ta.period).toEqual(box(0, 0, 10, 10));
    expect(tb.period).toEqual(box(0, 0, 30, 10));
    expect(tb).not.toBe(ta);
    // A mesma Library dá o mesmo ladrilho (memo por timeline).
    expect(tileOf(symbolFill('sym-1'), [a])).toBe(ta);
  });

  it('símbolo apagado é missing e símbolo vazio não desenha', () => {
    const empty = symbol('sym-2', { edges: [] });
    const thin = symbol('sym-3', square(0, 0, 0.02, 10));
    const lookup = hatchLookupOf([empty, thin]);
    expect(hatchTileFor(symbolFill('sym-9'), lookup)).toBe('missing');
    expect(hatchTileFor(symbolFill('sym-9'), NO_HATCH_LIBRARY)).toBe('missing');
    expect(hatchTileFor(symbolFill('sym-2'), lookup)).toBeNull();
    // Menos de um twip (0,05 px) de largura: nada.
    expect(hatchTileFor(symbolFill('sym-3'), lookup)).toBeNull();
  });

  it('a busca por id usa a Library dada', () => {
    const sym = symbol('sym-1', square(0, 0, 4, 4));
    const lookup = hatchLookupOf([sym]);
    expect(lookup('sym-1')).toBe(sym);
    expect(lookup('x')).toBeUndefined();
    const library = [sym];
    expect(hatchLookupOf(library)).toBe(hatchLookupOf(library));
    expect(NO_HATCH_LIBRARY('sym-1')).toBeUndefined();
  });
});

describe('as matrizes do ladrilho', () => {
  it('hatchTileMatrix é matrix · T(col·w, row·h) exata', () => {
    expect(hatchTileMatrix(IDENTITY, box(-10, -5, 10, 5), 3, -2)).toEqual(M(1, 0, 0, 1, 60, -20));
    expect(hatchTileMatrix(M(2, 0, 0, 2, 1, 1), box(0, 0, 8, 8), 1, 1)).toEqual(M(2, 0, 0, 2, 17, 17));
    const turned = M(0, 1, -1, 0, 5, 5);
    const m = hatchTileMatrix(turned, box(0, 0, 8, 4), 1, 0);
    expect(applyMatrix(m, [0, 0])).toEqual(applyMatrix(turned, [8, 0]));
  });

  it('hatchCornerMatrix leva o canto do período', () => {
    const c = hatchCornerMatrix(M(2, 0, 0, 3, 1, 1), box(-10, -5, 10, 5));
    expect(applyMatrix(c, [0, 0])).toEqual([-19, -14]);
    expect(hatchCornerMatrix(IDENTITY, box(0, 0, 8, 8))).toEqual(IDENTITY);
  });
});

describe('o plano de desenho', () => {
  const plan = (matrix: Matrix, t: HatchTile, area: Box) => hatchFillPlan(matrix, t, area);

  it('os ladrilhos do plano cobrem a área sem buraco e sem ladrilho de fora', () => {
    const t = tileOf(presetFill('diagonal'));
    const p = plan(IDENTITY, t, box(-3, 5, 30, 17));
    expect(p).toEqual({ kind: 'tiles', cols: [-1, 3], rows: [0, 2], count: 15 });
    // Símbolo com período (-10,-5)-(10,5): os ladrilhos entram em col·20 exatos.
    const sym = symbol('sym-1', square(-10, -5, 10, 5));
    const st = tileOf(symbolFill('sym-1'), [sym]);
    const sp = plan(IDENTITY, st, box(0, 0, 45, 6));
    expect(sp).toMatchObject({ kind: 'tiles', cols: [0, 2], rows: [0, 1] });
    if (sp.kind !== 'tiles') return;
    expect(hatchTileMatrix(IDENTITY, st.period, sp.cols[1], sp.rows[0]).tx).toBe(40);
    // Cada ladrilho do plano toca a área e o vizinho de fora não toca.
    const area = box(0, 0, 45, 6);
    const touches = (col: number, row: number): boolean => {
      const m = hatchTileMatrix(IDENTITY, st.period, col, row);
      return m.tx + st.ink.maxX > area.minX && m.tx + st.ink.minX < area.maxX && m.ty + st.ink.maxY > area.minY && m.ty + st.ink.minY < area.maxY;
    };
    for (let c = sp.cols[0] - 1; c <= sp.cols[1] + 1; c++) {
      for (let r = sp.rows[0] - 1; r <= sp.rows[1] + 1; r++) {
        const inside = c >= sp.cols[0] && c <= sp.cols[1] && r >= sp.rows[0] && r <= sp.rows[1];
        expect(inside, `col ${c} linha ${r}`).toBe(touches(c, r));
      }
    }
  });

  it('o plano com a matriz girada pega todo ladrilho que toca a área', () => {
    const t = tileOf(presetFill('grid'));
    const turn = M(0, 1, -1, 0, 0, 0); // 90 graus: (u, v) → (-v, u)
    const area = box(-20, 0, 20, 30);
    const p = plan(turn, t, area);
    expect(p.kind).toBe('tiles');
    if (p.kind !== 'tiles') return;
    // Todo ladrilho cujo quadrado levado pela matriz toca a área está no plano.
    for (let c = -10; c <= 10; c++) {
      for (let r = -10; r <= 10; r++) {
        const m = hatchTileMatrix(turn, t.period, c, r);
        const corners = [[0, 0], [8, 0], [0, 8], [8, 8]].map((q) => applyMatrix(m, [q[0]!, q[1]!]));
        const xs = corners.map((q) => q[0]);
        const ys = corners.map((q) => q[1]);
        const touchesArea = Math.max(...xs) > area.minX && Math.min(...xs) < area.maxX && Math.max(...ys) > area.minY && Math.min(...ys) < area.maxY;
        const inPlan = c >= p.cols[0] && c <= p.cols[1] && r >= p.rows[0] && r <= p.rows[1];
        if (touchesArea) expect(inPlan, `col ${c} linha ${r}`).toBe(true);
      }
    }
  });

  it('acima do limite o plano pede o padrão', () => {
    const t = tileOf(presetFill('dots'));
    // 8 px: 64 × 64 = 4096 ladrilhos ainda desenha; 65 × 64 passa do limite.
    const ok = plan(IDENTITY, t, box(0, 0, 8 * 64 - 1, 8 * 64 - 1));
    expect(ok).toMatchObject({ kind: 'tiles', count: HATCH_MAX_TILES });
    const over = plan(IDENTITY, t, box(0, 0, 8 * 65, 8 * 64));
    expect(over).toEqual({ kind: 'pattern' });
    expect(plan(IDENTITY, t, box(-1e9, -1e9, 1e9, 1e9))).toEqual({ kind: 'pattern' });
  });

  it('matriz sem inversa ou período menor que um twip não desenha', () => {
    const t = tileOf(presetFill('diagonal'));
    expect(plan(M(0, 0, 0, 1, 0, 0), t, box(0, 0, 10, 10))).toEqual({ kind: 'none' });
    expect(plan(M(Number.NaN, 0, 0, 1, 0, 0), t, box(0, 0, 10, 10))).toEqual({ kind: 'none' });
    expect(plan(IDENTITY, t, box(0, 0, Number.POSITIVE_INFINITY, 10))).toEqual({ kind: 'none' });
    const tiny: HatchTile = { kind: 'preset', period: box(0, 0, 0.04, 8), ink: box(0, 0, 0.04, 8), preset: PRESET_HATCHES.dots, color: '#000000' };
    expect(plan(IDENTITY, tiny, box(0, 0, 10, 10))).toEqual({ kind: 'none' });
    // Área sem largura sobre a divisa de dois ladrilhos: nenhum ladrilho a toca por dentro.
    expect(plan(IDENTITY, tileOf(presetFill('dots')), box(8, 8, 8, 8))).toEqual({ kind: 'none' });
  });

  it('o plano depende só da matriz, do ladrilho e da área', () => {
    const t = tileOf(presetFill('grid'));
    const area = box(3, 4, 301, 199);
    const a = plan(IDENTITY, t, area);
    const b = plan(IDENTITY, tileOf(presetFill('grid')), { ...area });
    expect(b).toEqual(a);
  });
});

describe('o ciclo e a profundidade', () => {
  it('a hachura dentro dela mesma não entra na pilha e a profundidade para em três', () => {
    expect(nextHatchStack([], { preset: 'grid' })).toEqual([]);
    expect(nextHatchStack(['a'], { preset: 'grid' })).toEqual(['a']);
    expect(nextHatchStack([], { symbolId: 'a' })).toEqual(['a']);
    expect(nextHatchStack(['a'], { symbolId: 'a' })).toBeNull();
    expect(nextHatchStack(['a', 'b'], { symbolId: 'a' })).toBeNull();
    expect(HATCH_MAX_DEPTH).toBe(3);
    expect(nextHatchStack(['a', 'b'], { symbolId: 'c' })).toEqual(['a', 'b', 'c']);
    expect(nextHatchStack(['a', 'b', 'c'], { symbolId: 'd' })).toBeNull();
    // A pronta não conta na profundidade.
    expect(nextHatchStack(['a', 'b', 'c'], { preset: 'dots' })).toEqual(['a', 'b', 'c']);
  });
});

describe('a miniatura e as caixas da Gradient Transform', () => {
  it('a miniatura mostra ao menos dois ladrilhos', () => {
    // Ladrilho pequeno: escala 1 (8 px), três ladrilhos e um pouco.
    expect(hatchThumbMatrix(box(0, 0, 8, 8))).toEqual(M(1, 0, 0, 1, 0, 0));
    // Ladrilho grande: encolhe até caber duas vezes na célula de 26 px.
    const big = hatchThumbMatrix(box(0, 0, 100, 40));
    expect(big.a).toBe(0.13);
    expect(big.d).toBe(0.13);
    expect(100 * big.a * 2).toBeLessThanOrEqual(26);
    // O canto do período vai para a origem da célula.
    const m = hatchThumbMatrix(box(-10, -5, 10, 5));
    const corner = applyMatrix(m, [-10, -5]);
    expect(corner[0]).toBeCloseTo(0, 9);
    expect(corner[1]).toBeCloseTo(0, 9);
  });

  it('hatchBoxesOf devolve o período da pronta e do símbolo e nada do que falta', () => {
    const sym = symbol('sym-1', square(-10, -5, 10, 5));
    const empty = symbol('sym-2', { edges: [] });
    const boxes = hatchBoxesOf([sym, empty]);
    expect(boxes(presetFill('brick'))).toEqual(box(0, 0, 16, 16));
    expect(boxes(symbolFill('sym-1'))).toEqual(box(-10, -5, 10, 5));
    expect(boxes(symbolFill('sym-2'))).toBeUndefined();
    expect(boxes(symbolFill('sym-9'))).toBeUndefined();
    expect(NO_HATCH_BOXES(symbolFill('sym-1'))).toBeUndefined();
    expect(NO_HATCH_BOXES(presetFill('dots'))).toEqual(box(0, 0, 8, 8));
  });
});

describe('as células do período que cobrem uma área', () => {
  const period = box(0, 0, 8, 8);

  it('a faixa de colunas e linhas na identidade é a das divisas do período', () => {
    expect(hatchCellRange(IDENTITY, period, box(-3, 5, 30, 17))).toEqual({ cols: [-1, 3], rows: [0, 2], count: 15 });
    // O período com origem fora de zero (símbolo com o registro no meio): as células começam na caixa dele.
    expect(hatchCellRange(IDENTITY, box(-10, -5, 10, 5), box(0, 0, 45, 6))).toEqual({ cols: [0, 2], rows: [0, 1], count: 6 });
    // Uma área dentro de uma célula só.
    expect(hatchCellRange(IDENTITY, period, box(1, 1, 7, 7))).toEqual({ cols: [0, 0], rows: [0, 0], count: 1 });
  });

  it('a área girada pega toda célula que a matriz leva a tocá-la', () => {
    const turn = M(0, 1, -1, 0, 0, 0); // (u, v) → (-v, u)
    const area = box(-20, 0, 20, 30);
    const range = hatchCellRange(turn, period, area)!;
    for (let c = -10; c <= 10; c++) {
      for (let r = -10; r <= 10; r++) {
        const m = hatchTileMatrix(turn, period, c, r);
        const xs = [[0, 0], [8, 0], [0, 8], [8, 8]].map((q) => applyMatrix(m, [q[0]!, q[1]!])[0]);
        const ys = [[0, 0], [8, 0], [0, 8], [8, 8]].map((q) => applyMatrix(m, [q[0]!, q[1]!])[1]);
        const touches = Math.max(...xs) > area.minX && Math.min(...xs) < area.maxX && Math.max(...ys) > area.minY && Math.min(...ys) < area.maxY;
        const inside = c >= range.cols[0] && c <= range.cols[1] && r >= range.rows[0] && r <= range.rows[1];
        if (touches) expect(inside, `col ${c} linha ${r}`).toBe(true);
      }
    }
  });

  it('não tem o teto do palco: uma área enorme devolve a conta inteira', () => {
    const r = hatchCellRange(IDENTITY, period, box(0, 0, 8 * 100, 8 * 100))!;
    expect(r.count).toBeGreaterThan(HATCH_MAX_TILES);
    expect(r.count).toBe((r.cols[1] - r.cols[0] + 1) * (r.rows[1] - r.rows[0] + 1));
  });

  it('sem inversa, com número que não é finito ou com período menor que um twip dá null', () => {
    expect(hatchCellRange(M(0, 0, 0, 1, 0, 0), period, box(0, 0, 10, 10))).toBeNull();
    expect(hatchCellRange(M(Number.NaN, 0, 0, 1, 0, 0), period, box(0, 0, 10, 10))).toBeNull();
    expect(hatchCellRange(IDENTITY, period, box(0, 0, Number.POSITIVE_INFINITY, 10))).toBeNull();
    expect(hatchCellRange(IDENTITY, box(0, 0, 0.04, 8), box(0, 0, 10, 10))).toBeNull();
  });
});

describe('a pronta como forma', () => {
  it('cada linha é um traço de 1 px de ponta reta na cor, e cada ponto um disco de raio 1 px', () => {
    const diagonal = presetTileShape('diagonal', '#ff0000');
    expect(diagonal.edges.length).toBeGreaterThan(0);
    expect(diagonal.edges.every((e) => e.stroke !== null && e.stroke.thickness === 1 && e.stroke.cap === 'none' && e.stroke.color === '#ff0000')).toBe(true);
    const dots = presetTileShape('dots', '#ff000080');
    expect(dots.edges).toHaveLength(8);
    expect(dots.edges.every((e) => e.stroke === null && (e.left?.color === '#ff000080' || e.right?.color === '#ff000080'))).toBe(true);
    const b = shapeBounds(dots)!;
    expect([b.minX, b.minY, b.maxX, b.maxY]).toEqual([3, 3, 5, 5]);
    expect(fillAt(dots, [4, 4])).toEqual({ color: '#ff000080' });
    expect(fillAt(dots, [6.5, 4])).toBeNull();
  });

  it('as pontas de cada linha da tabela são pontas de aresta, e o cruzamento divide as linhas', () => {
    for (const p of HATCH_PRESETS) {
      const shape = presetTileShape(p, '#ff0000');
      const ends = new Set(shape.edges.flatMap((e) => [`${e.seg.a}`, `${e.seg.b}`]));
      for (const [a, b] of PRESET_HATCHES[p].lines) {
        expect(ends.has(`${a}`), `${p} ${a}`).toBe(true);
        expect(ends.has(`${b}`), `${p} ${b}`).toBe(true);
      }
    }
    expect(presetTileShape('crosshatch', '#000000').edges).toHaveLength(4);
    expect(presetTileShape('grid', '#000000').edges).toHaveLength(4);
    expect(presetTileShape('horizontal', '#000000').edges).toHaveLength(1);
  });
});
