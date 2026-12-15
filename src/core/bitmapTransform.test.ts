// O ladrilho, as alças e o arraste de cada alça do preenchimento de bitmap.

import { describe, expect, it } from 'vitest';
import { applyMatrix, IDENTITY, type Matrix } from './affine';
import { gridBitmapMatrix } from './bitmapFill';
import {
  BITMAP_HANDLE_REACH_PX,
  MIN_BITMAP_SCALE,
  bitmapHandleAt,
  bitmapHandles,
  bitmapTileAt,
  dragBitmapHandle,
  type BitmapHandle,
  type BitmapTile,
} from './bitmapTransform';
import type { Point } from './geometry';

const M = (a: number, b: number, c: number, d: number, tx: number, ty: number): Matrix => ({ a, b, c, d, tx, ty });
const SIZE = { width: 120, height: 80 };
/** O azulejo 1:1 com a origem em (190, 160), o retângulo (100,80)-(400,320) e o clique em (150, 100): o ladrilho (70,80)-(190,160). */
const START = M(1, 0, 0, 1, 190, 160);
const tile = (m: Matrix = START, p: Point = [150, 100]): BitmapTile => bitmapTileAt(m, SIZE, p)!;
const near = (got: Point, want: Point, eps = 1e-9) => {
  expect(Math.abs(got[0] - want[0])).toBeLessThanOrEqual(eps);
  expect(Math.abs(got[1] - want[1])).toBeLessThanOrEqual(eps);
};

describe('o ladrilho do clique', () => {
  it('o ladrilho é o que contém o ponto, mesmo fora da região', () => {
    expect(tile()).toEqual({ col: -1, row: -1, width: 120, height: 80 });
    // Um ponto mais à frente cai noutro ladrilho (310,240)-(430,320), que passa da borda do retângulo.
    expect(bitmapTileAt(START, SIZE, [350, 280])).toEqual({ col: 1, row: 1, width: 120, height: 80 });
    // Na borda exata o ponto pertence ao ladrilho de baixo e da direita.
    expect(bitmapTileAt(START, SIZE, [190, 160])).toEqual({ col: 0, row: 0, width: 120, height: 80 });
    expect(bitmapTileAt(START, SIZE, [189.95, 159.95])).toEqual({ col: -1, row: -1, width: 120, height: 80 });
    // Com a escala e o giro da matriz.
    const scaled = M(2, 0, 0, 2, 0, 0);
    expect(bitmapTileAt(scaled, SIZE, [250, 170])).toEqual({ col: 1, row: 1, width: 120, height: 80 });
    expect(bitmapTileAt(M(0, 1, -1, 0, 0, 0), SIZE, [-30, 90])).toEqual({ col: 0, row: 0, width: 120, height: 80 });
    // Sem inversa: nenhum ladrilho.
    expect(bitmapTileAt(M(0, 0, 0, 0, 5, 5), SIZE, [1, 1])).toBeNull();
    expect(bitmapTileAt(M(1, 2, 2, 4, 0, 0), SIZE, [1, 1])).toBeNull();
  });

  it('as sete alças ficam nos cantos e meios do ladrilho', () => {
    const h = bitmapHandles(START, tile(), IDENTITY);
    expect(h.frame).toEqual([[70, 80], [190, 80], [190, 160], [70, 160]]);
    expect(h.center).toEqual([130, 120]);
    expect(h.skewH).toEqual([130, 80]);
    expect(h.rotate).toEqual([190, 80]);
    expect(h.skewV).toEqual([190, 120]);
    expect(h.width).toEqual([70, 120]);
    expect(h.height).toEqual([130, 160]);
    expect(h.size).toEqual([70, 160]);
    expect(h.axisU).toEqual([1, 0]);
    expect(h.axisV).toEqual([0, 1]);
    // A matriz de colocação do palco leva tudo junto (Drawing Object movido e dobrado de tamanho).
    const place = M(2, 0, 0, 2, 10, 20);
    const placed = bitmapHandles(START, tile(), place);
    expect(placed.center).toEqual([270, 260]);
    expect(placed.frame[2]).toEqual([390, 340]);
    // Girado: os eixos giram e a alça de giro acompanha o canto.
    const turned = bitmapHandles(M(0, 1, -1, 0, 0, 0), { col: 0, row: 0, width: 120, height: 80 }, IDENTITY);
    near(turned.axisU, [0, 1]);
    near(turned.axisV, [-1, 0]);
    near(turned.rotate, [0, 120]);
  });

  it('a alça sob o ponto respeita o alcance e a ordem; fora de todas, nenhuma', () => {
    const h = bitmapHandles(START, tile(), IDENTITY);
    expect(BITMAP_HANDLE_REACH_PX.center).toBe(4);
    for (const k of ['skewH', 'rotate', 'skewV', 'width', 'height', 'size'] as const) expect(BITMAP_HANDLE_REACH_PX[k]).toBe(5);
    const expectedAt: Record<BitmapHandle, Point> = { center: h.center, skewH: h.skewH, rotate: h.rotate, skewV: h.skewV, width: h.width, height: h.height, size: h.size };
    for (const [k, at] of Object.entries(expectedAt) as Array<[BitmapHandle, Point]>) expect(bitmapHandleAt(h, at, 1), k).toBe(k);
    expect(bitmapHandleAt(h, [h.center[0] + 4, h.center[1]], 1)).toBe('center');
    expect(bitmapHandleAt(h, [h.center[0] + 4.5, h.center[1]], 1)).toBeNull();
    expect(bitmapHandleAt(h, [h.width[0] - 5, h.width[1]], 1)).toBe('width');
    expect(bitmapHandleAt(h, [h.width[0] - 5.5, h.width[1]], 1)).toBeNull();
    // Com zoom o alcance é o mesmo em pixels de tela.
    expect(bitmapHandleAt(h, [h.width[0] - 2.5, h.width[1]], 0.5)).toBe('width');
    expect(bitmapHandleAt(h, [h.width[0] - 3, h.width[1]], 0.5)).toBeNull();
    // Num ladrilho minúsculo as alças se sobrepõem e vale a ordem: centro, giro, tamanho, largura, altura, inclinações.
    const tiny = bitmapHandles(M(0.01, 0, 0, 0.01, 0, 0), { col: 0, row: 0, width: 120, height: 80 }, IDENTITY);
    expect(bitmapHandleAt(tiny, [0.6, 0.4], 1)).toBe('center');
  });
});

describe('o arraste de cada alça', () => {
  const drag = (handle: BitmapHandle, to: Point, m: Matrix = START, t: BitmapTile = tile(m), place: Matrix = IDENTITY): Matrix => dragBitmapHandle(m, t, place, handle, to);
  // A matriz na unidade em que 20 é um pixel do bitmap por pixel: a..d × 20.
  const jsfl = (m: Matrix): number[] => [m.a * 20, m.b * 20, m.c * 20, m.d * 20, m.tx, m.ty];

  it('o centro vai ao mouse sem mudar a escala', () => {
    expect(jsfl(drag('center', [150, 135]))).toEqual([20, 0, 0, 20, 210, 175]);
    // Agarrado fora do meio, o centro vai ao ponto do mouse e não à diferença do arraste.
    expect(jsfl(drag('center', [153, 137]))).toEqual([20, 0, 0, 20, 213, 177]);
    // Sem mexer, a mesma matriz.
    expect(drag('center', [130, 120])).toEqual(START);
  });

  it('a largura só conta a projeção no eixo', () => {
    expect(jsfl(drag('width', [40, 120]))).toEqual([30, 0, 0, 20, 220, 160]);
    // Fora do eixo conta só a projeção (a altura do mouse não importa).
    expect(jsfl(drag('width', [40, 100]))).toEqual([30, 0, 0, 20, 220, 160]);
    // Para dentro do pivô a largura encolhe pelo mesmo módulo.
    expect(jsfl(drag('width', [100, 130]))).toEqual([10, 0, 0, 20, 160, 160]);
    // A altura é o mesmo no outro eixo.
    expect(jsfl(drag('height', [130, 200]))).toEqual([20, 0, 0, 40, 190, 200]);
    expect(jsfl(drag('height', [10, 200]))).toEqual([20, 0, 0, 40, 190, 200]);
  });

  it('o tamanho usa o menor dos dois fatores', () => {
    expect(jsfl(drag('size', [40, 180]))).toEqual([30, 0, 0, 30, 220, 180]);
    // 1,5 na largura e 2 na altura: vale 1,5.
    expect(jsfl(drag('size', [40, 200]))).toEqual([30, 0, 0, 30, 220, 180]);
    // Só num eixo: o outro fator é 1 e nada muda.
    expect(drag('size', [40, 160])).toEqual(START);
    expect(drag('size', [70, 200])).toEqual(START);
    // Encolhendo: o mesmo menor fator.
    const smaller = drag('size', [100, 140]);
    expect(jsfl(smaller)[0]).toBeCloseTo(10, 6);
    expect(jsfl(smaller)[3]).toBeCloseTo(10, 6);
  });

  it('o giro gira em volta do centro do ladrilho pelo ângulo do mouse', () => {
    const turned = drag('rotate', [210, 120]);
    const angle = Math.atan2(turned.b, turned.a) * (180 / Math.PI);
    expect(angle).toBeCloseTo(33.69, 2);
    expect(Math.hypot(turned.a, turned.b)).toBeCloseTo(1, 5);
    // O centro do ladrilho (o pivô) fica parado.
    near(applyMatrix(turned, [-60, -40]), [130, 120], 0.03);
    expect(turned.c).toBeCloseTo(-turned.b, 5);
    // Outro ladrilho gira em volta do centro dele: 40,82 graus.
    const other = drag('rotate', [450, 290], START, tile(START, [350, 280]));
    expect(Math.atan2(other.b, other.a) * (180 / Math.PI)).toBeCloseTo(40.82, 2);
    near(applyMatrix(other, [180, 120]), [370, 280], 0.03);
  });

  it('a inclinação vertical e a horizontal seguem a distância à meia largura e à meia altura', () => {
    expect(jsfl(drag('skewV', [190, 150]))).toEqual([20, 10, 0, 20, 190, 190]);
    const h = drag('skewH', [170, 80]);
    expect(h.c * 20).toBeCloseTo(-20, 3);
    expect(h.tx).toBeCloseTo(150, 3);
    expect(h.a).toBe(1);
    expect(h.ty).toBe(160);
  });

  it('com a matriz de colocação o mouse do palco vai para a forma antes da conta', () => {
    const place = M(2, 0, 0, 2, 10, 20);
    const t = tile();
    const stageCenter = bitmapHandles(START, t, place).center;
    // O mesmo gesto no palco dá a mesma matriz que na forma.
    const onShape = drag('width', [40, 120]);
    const onStage = dragBitmapHandle(START, t, place, 'width', applyMatrix(place, [40, 120]));
    expect(onStage).toEqual(onShape);
    expect(dragBitmapHandle(START, t, place, 'center', applyMatrix(place, [150, 135])).tx).toBe(210);
    expect(stageCenter).toEqual([270, 260]);
    // Place singular: a matriz fica.
    expect(dragBitmapHandle(START, t, M(0, 0, 0, 0, 5, 5), 'width', [40, 120])).toBe(START);
  });

  it('todo arraste passa pela grade do arquivo', () => {
    for (const handle of ['center', 'width', 'height', 'size', 'rotate', 'skewH', 'skewV'] as const) {
      const out = drag(handle, [133.37, 141.13]);
      expect(gridBitmapMatrix(out), handle).toEqual(out);
    }
    // Só depende do ponto: o mesmo ponto dá o mesmo resultado qualquer que seja o caminho.
    expect(drag('rotate', [210, 120])).toEqual(drag('rotate', [210, 120]));
  });

  it('nenhum arraste tira a inversa da matriz', () => {
    const t = tile();
    const pivot = bitmapHandles(START, t, IDENTITY).center;
    const det = (m: Matrix) => m.a * m.d - m.b * m.c;
    for (const handle of ['center', 'width', 'height', 'size', 'rotate', 'skewH', 'skewV'] as const) {
      for (const to of [pivot, [pivot[0] + 1e-9, pivot[1]], [pivot[0] + 1e9, pivot[1] - 1e9], [0, 0], [-1e6, 5]] as Point[]) {
        const out = drag(handle, to);
        expect(Object.values(out).every(Number.isFinite), `${handle} ${to}`).toBe(true);
        expect(Math.abs(det(out)), `${handle} ${to}`).toBeGreaterThan(0);
      }
    }
    // A escala cai no mínimo e fica nele (um arraste ao centro).
    const flat = drag('width', pivot);
    expect(Math.hypot(flat.a, flat.b)).toBeGreaterThanOrEqual(MIN_BITMAP_SCALE * 0.99);
    expect(Math.hypot(flat.a, flat.b)).toBeLessThan(1e-3);
    // Uma matriz sem inversa não é mexida.
    const dead = M(0, 0, 0, 0, 3, 3);
    expect(dragBitmapHandle(dead, { col: 0, row: 0, width: 120, height: 80 }, IDENTITY, 'width', [1, 1])).toBe(dead);
  });
});
