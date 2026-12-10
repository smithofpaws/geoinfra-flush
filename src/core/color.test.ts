import { describe, expect, it } from 'vitest';
import { parseHex, toHex, withChannel } from './color';

describe('cores', () => {
  it('lê hex com e sem #, curto e longo', () => {
    expect(parseHex('#7B7B7B')).toEqual({ r: 123, g: 123, b: 123 });
    expect(parseHex('ff0080')).toEqual({ r: 255, g: 0, b: 128 });
    expect(parseHex('#fff')).toEqual({ r: 255, g: 255, b: 255 });
    expect(parseHex('#12345')).toBeUndefined();
    expect(parseHex('xyz')).toBeUndefined();
  });

  it('escreve hex em minúsculas, limitando os canais a 0–255', () => {
    expect(toHex({ r: 123, g: 123, b: 123 })).toBe('#7b7b7b');
    expect(toHex({ r: 300, g: -5, b: 15.6 })).toBe('#ff0010');
  });

  it('troca um canal', () => {
    expect(withChannel('#7b7b7b', 'r', 255)).toBe('#ff7b7b');
  });
});

import {
  ALPHA_DRAG_PX,
  ALPHA_RANGE_MESSAGE,
  acceptsAlphaText,
  alphaFieldText,
  alphaFromField,
  alphaOf,
  alphaPercent,
  canonicalColor,
  draggedAlpha,
  draggedAlphaPercent,
  opaqueColor,
  parseColor,
  toColor,
  typedAlpha,
  withAlpha,
} from './color';

describe('cor com alfa', () => {
  it('lê e escreve #rrggbbaa na forma canônica', () => {
    expect(parseColor('#ff000080')).toEqual({ r: 255, g: 0, b: 0, a: 128 });
    expect(parseColor('FF0000')).toEqual({ r: 255, g: 0, b: 0, a: 255 });
    expect(parseColor('#12345')).toBeUndefined();
    expect(toColor({ r: 255, g: 0, b: 0, a: 255 })).toBe('#ff0000');
    expect(toColor({ r: 255, g: 0, b: 0, a: 0 })).toBe('#ff000000');
    expect(canonicalColor('#FF0000FF')).toBe('#ff0000');
    expect(canonicalColor('#FF000080')).toBe('#ff000080');
    expect(canonicalColor('xyz')).toBeUndefined();
  });

  it('alphaOf, withAlpha e opaqueColor', () => {
    expect(alphaOf('#ff0000')).toBe(255);
    expect(alphaOf('#ff000080')).toBe(128);
    expect(alphaOf('nada')).toBe(255);
    expect(withAlpha('#ff0000', 128)).toBe('#ff000080');
    expect(withAlpha('#ff000080', 255)).toBe('#ff0000');
    expect(opaqueColor('#ff000080')).toBe('#ff0000');
  });

  it('withChannel mantém o alfa', () => {
    expect(withChannel('#7b7b7b80', 'r', 200)).toBe('#c87b7b80');
  });

  it('porcentagem digitada ceil, arrastada floor, mostrada round', () => {
    expect(typedAlpha(50)).toBe(128);
    expect(typedAlpha(37)).toBe(95);
    expect(typedAlpha(100)).toBe(255);
    expect(typedAlpha(0)).toBe(0);
    expect(draggedAlpha(85)).toBe(216);
    expect(draggedAlpha(70)).toBe(178);
    expect(alphaPercent(127)).toBe(50);
    expect(alphaPercent(128)).toBe(50);
    expect(alphaPercent(1)).toBe(0);
    expect(alphaPercent(254)).toBe(100);
    expect(alphaFieldText(128)).toBe('50%');
  });

  it("campo Alpha: só algarismos, '-' e '%'; fora de 0–100 ou não inteiro é null", () => {
    expect(acceptsAlphaText('60%')).toBe(true);
    expect(acceptsAlphaText('-5')).toBe(true);
    expect(acceptsAlphaText('abc')).toBe(false);
    expect(acceptsAlphaText('3.7')).toBe(false);
    expect(alphaFromField('60%')).toBe(typedAlpha(60));
    expect(alphaFromField('0')).toBe(0);
    expect(alphaFromField('100')).toBe(255);
    expect(alphaFromField('-5')).toBeNull();
    expect(alphaFromField('101')).toBeNull();
    expect(alphaFromField('150')).toBeNull();
    expect(alphaFromField('')).toBeNull();
    expect(alphaFromField('3.7')).toBeNull();
    expect(ALPHA_RANGE_MESSAGE).toBe('Type a whole number from 0 to 100.');
  });

  it('número do seletor: 2 px por ponto, preso entre 0 e 100', () => {
    expect(ALPHA_DRAG_PX).toBe(2);
    expect(draggedAlphaPercent(100, -40)).toBe(80);
    expect(draggedAlphaPercent(80, 66)).toBe(100);
    expect(draggedAlphaPercent(10, -100)).toBe(0);
    expect(draggedAlphaPercent(50, 3)).toBe(51);
    expect(draggedAlphaPercent(50, -3)).toBe(49);
  });
});
