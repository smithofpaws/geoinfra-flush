import { describe, expect, it } from 'vitest';
import { DXF_ACI_COLORS, DXF_TOP_PAINT, dxfBlockPaint, dxfPaint, isByBlockAlpha, isByBlockColor, nearestDxfColor } from './dxfColors';

describe('a pintura BYBLOCK', () => {
  const red = { rgb: 0xff0000, alpha: 255 };
  const ghost = { rgb: 0x0000ff, alpha: 0x40 };

  it('BYBLOCK toma a cor e a transparência do INSERT e, no arquivo, fica preto e opaco', () => {
    // A cor: 62 = 0 sem cor verdadeira.
    expect(dxfPaint({ color: 0 }, red)).toBe('#ff0000');
    // A cor BYBLOCK sozinha não leva o alfa do INSERT: a transparência da entidade é a dela.
    expect(dxfPaint({ color: 0 }, ghost)).toBe('#0000ff');
    expect(dxfPaint({ color: 0, transparency: 0x01000000 }, ghost)).toBe('#0000ff40');
    // A transparência BYBLOCK (440 de tipo 1) tem o alfa do INSERT, e a cor segue o 62 da entidade.
    expect(dxfPaint({ color: 1, transparency: 0x01000000 }, ghost)).toBe('#ff000040');
    // No arquivo (sem INSERT em volta) é como era: preto e opaco, e o 440 de tipo 1 é opaco.
    expect(dxfPaint({ color: 0 })).toBe('#000000');
    expect(dxfPaint({ color: 0 }, DXF_TOP_PAINT)).toBe('#000000');
    expect(dxfPaint({ color: 1, transparency: 0x01000000 })).toBe('#ff0000');
    expect(dxfPaint({ color: 1, transparency: 0x01000000 }, DXF_TOP_PAINT)).toBe('#ff0000');
  });

  it('a cor verdadeira e a transparência por valor mandam sobre o que o INSERT passa', () => {
    expect(dxfPaint({ color: 0, rgb: 0x00ff00 }, red)).toBe('#00ff00');
    expect(dxfPaint({ color: 0, transparency: 0x02000080 }, red)).toBe('#ff000080');
    expect(dxfPaint({ color: 5 }, red)).toBe('#0000ff');
  });

  it('BYLAYER, ausente e o que sai da faixa não tomam o que o INSERT passa', () => {
    for (const color of [256, null, 300, -1]) expect(dxfPaint({ color }, red), String(color)).toBe('#000000');
    expect(dxfPaint({ color: null, transparency: 0 }, ghost)).toBe('#000000');
  });

  it('quem passa a pintura adiante resolve o BYBLOCK dele pelo que veio de fora', () => {
    expect(dxfBlockPaint({ color: 0 }, red)).toEqual(red);
    expect(dxfBlockPaint({ color: 0, transparency: 0x01000000 }, ghost)).toEqual(ghost);
    expect(dxfBlockPaint({ color: 3, transparency: 0x02000010 }, red)).toEqual({ rgb: 0x00ff00, alpha: 0x10 });
    expect(dxfBlockPaint({ color: 1, rgb: 0x123456 }, ghost)).toEqual({ rgb: 0x123456, alpha: 255 });
    // No arquivo, o BYBLOCK do INSERT é preto e opaco.
    expect(dxfBlockPaint({ color: 0, transparency: 0x01000000 }, DXF_TOP_PAINT)).toEqual({ rgb: 0, alpha: 255 });
  });

  it('o que conta como BYBLOCK: 62 = 0 sem 420, 440 de tipo 1', () => {
    expect(isByBlockColor({ color: 0 })).toBe(true);
    expect(isByBlockColor({ color: 0, rgb: 0x112233 })).toBe(false);
    expect(isByBlockColor({ color: 256 })).toBe(false);
    expect(isByBlockColor({ color: null })).toBe(false);
    expect(isByBlockAlpha({ color: null, transparency: 0x01000000 })).toBe(true);
    expect(isByBlockAlpha({ color: null, transparency: 0x02000040 })).toBe(false);
    expect(isByBlockAlpha({ color: null, transparency: 0 })).toBe(false);
    expect(isByBlockAlpha({ color: null })).toBe(false);
  });
});

describe('a cor mais perto da tabela (a gravação)', () => {
  it('cada cor da tabela volta ao menor índice que a tem: o vermelho é 1, não 10', () => {
    DXF_ACI_COLORS.forEach((color, i) => {
      expect(nearestDxfColor(color), color).toBe(DXF_ACI_COLORS.indexOf(color) + 1);
      expect(DXF_ACI_COLORS.indexOf(color)).toBeLessThanOrEqual(i);
    });
    expect(nearestDxfColor('#ff0000')).toBe(1);
    expect(nearestDxfColor('#0000ff')).toBe(5);
    expect(nearestDxfColor('#ffffff')).toBe(255);
  });

  it('a distância é a soma das diferenças de R, G e B, o alfa não conta e o empate fica no menor índice', () => {
    expect(nearestDxfColor('#ff8000')).toBe(30);
    expect(nearestDxfColor('#999999')).toBe(252);
    expect(nearestDxfColor('#0a0a0a')).toBe(7);
    // #101010 está à mesma distância (28) das cores 19, 99 e 179: vale a de menor índice.
    expect(nearestDxfColor('#101010')).toBe(19);
    expect(nearestDxfColor('#ff000000')).toBe(1);
    expect(nearestDxfColor('#ff000080')).toBe(1);
    expect(nearestDxfColor('#FF00FF')).toBe(nearestDxfColor('#ff00ff'));
  });

  it('o que não é cor hexadecimal vira o preto (7)', () => {
    for (const bad of ['', 'red', '#fff', '#gggggg', 'ff0000', '#ff00']) expect(nearestDxfColor(bad), bad).toBe(7);
  });
});
