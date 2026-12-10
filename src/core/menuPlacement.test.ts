import { describe, expect, it } from 'vitest';
import { popupPlacement, submenuPlacement } from './menuPlacement';

const area = { width: 1600, height: 1032 };

describe('popupPlacement: embaixo, para cima, encostado na borda de baixo (690 px a 671 em 1032 → 342), à esquerda sem espaço à direita', () => {
  it('abre com o canto no mouse quando cabe', () => {
    expect(popupPlacement({ x: 100, y: 200 }, { w: 219, h: 297 }, area)).toEqual({ x: 100, y: 200 });
  });
  it('sem espaço embaixo abre para cima (canto de baixo no ponto)', () => {
    expect(popupPlacement({ x: 100, y: 900 }, { w: 219, h: 297 }, area)).toEqual({ x: 100, y: 603 });
  });
  it('sem espaço nem para cima encosta na borda de baixo (o menu de 690 px aberto a 671 px fica em 342)', () => {
    expect(popupPlacement({ x: 100, y: 671 }, { w: 277, h: 690 }, area)).toEqual({ x: 100, y: 342 });
  });
  it('menu mais alto que a janela fica em 0', () => {
    expect(popupPlacement({ x: 0, y: 500 }, { w: 100, h: 2000 }, area)).toEqual({ x: 0, y: 0 });
  });
  it('cabendo por justo embaixo, fica embaixo', () => {
    expect(popupPlacement({ x: 0, y: 735 }, { w: 100, h: 297 }, area).y).toBe(735);
  });
  it('sem espaço à direita abre à esquerda do ponto, nunca antes de 0', () => {
    expect(popupPlacement({ x: 1500, y: 10 }, { w: 277, h: 100 }, area)).toEqual({ x: 1223, y: 10 });
    expect(popupPlacement({ x: 100, y: 10 }, { w: 277, h: 100 }, { width: 200, height: 500 }).x).toBe(0);
  });
});

describe('submenuPlacement: à direita, à esquerda e subindo até caber', () => {
  const item = { x: 1000, y: 300, w: 277, h: 22 };
  it('abre à direita do item, com o topo no do item', () => {
    expect(submenuPlacement(item, { w: 180, h: 150 }, area)).toEqual({ x: 1277, y: 300 });
  });
  it('sem espaço à direita abre à esquerda do menu', () => {
    expect(submenuPlacement({ ...item, x: 1400 }, { w: 180, h: 150 }, area)).toEqual({ x: 1220, y: 300 });
  });
  it('sem espaço embaixo sobe até caber', () => {
    expect(submenuPlacement({ ...item, y: 1000 }, { w: 180, h: 150 }, area)).toEqual({ x: 1277, y: 882 });
  });
});
