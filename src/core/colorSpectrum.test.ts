import { describe, expect, it } from 'vitest';
import {
  barAt,
  barPress,
  brightnessPointerRow,
  onBrightnessBar,
  onSpectrum,
  positionsFromColor,
  spectrumAt,
  spectrumColor,
  spectrumGestureColor,
  spectrumMarker,
  spectrumPanelKey,
  spectrumRecordsUnchanged,
  syncSpectrumPanel,
} from './colorSpectrum';

const P = (mx: number, my: number, ly: number) => ({ mx, my, ly });

describe('spectrumColor', () => {
  it('spectrumColor: matiz 6·mx, saturação 1 − my/60, luminosidade 1 − ly/60, meio para cima sem erro de ponto flutuante', () => {
    expect(spectrumColor(P(0, 0, 30))).toBe('#ff0000');
    expect(spectrumColor(P(10, 0, 30))).toBe('#ffff00');
    expect(spectrumColor(P(20, 0, 30))).toBe('#00ff00');
    expect(spectrumColor(P(40, 0, 30))).toBe('#0000ff');
    expect(spectrumColor(P(60, 0, 30))).toBe('#ff0000');
    expect(spectrumColor(P(0, 60, 30))).toBe('#808080');
    expect(spectrumColor(P(0, 0, 0))).toBe('#ffffff');
    expect(spectrumColor(P(0, 0, 60))).toBe('#000000');
    // 0,1·255 = 25,4999… em ponto flutuante: o original arredonda o meio para cima
    expect(spectrumColor(P(0, 0, 15))).toBe('#ff8080');
    expect(spectrumColor(P(0, 1, 15))).toBe('#fe8181');
  });

  it('positionsFromColor: marca floor(H/6) e 1 + floor(59·(1 − S)), cinza, preto e branco em (0, 60)', () => {
    expect(positionsFromColor('#ff0000')).toEqual(P(0, 1, 30));
    expect(positionsFromColor('#ff8000')).toEqual(P(5, 1, 30));
    expect(positionsFromColor('#00ff00')).toEqual(P(20, 1, 30));
    expect(positionsFromColor('#3366cc')).toEqual(P(36, 24, 30));
    expect(positionsFromColor('#808080')).toEqual(P(0, 60, 30));
    expect(positionsFromColor('#000000')).toEqual(P(0, 60, 60));
    expect(positionsFromColor('#ffffff')).toEqual(P(0, 60, 0));
    expect(positionsFromColor('#3366cc80')).toEqual(P(36, 24, 30));
  });
});

describe('espectro e barra', () => {
  it('spectrumAt e onSpectrum: borda de 1 px presa a 0..60, 2 px fora não é do espectro, ly mantido', () => {
    expect(onSpectrum(-1, -1)).toBe(true);
    expect(onSpectrum(60, 60)).toBe(true);
    expect(onSpectrum(-2, 20)).toBe(false);
    expect(onSpectrum(61, 20)).toBe(false);
    expect(onSpectrum(20, 61)).toBe(false);
    expect(spectrumAt(P(3, 4, 25), -1, 60)).toEqual(P(0, 60, 25));
    expect(spectrumAt(P(3, 4, 25), 120, -40)).toEqual(P(60, 0, 25));
    expect(spectrumAt(P(3, 4, 25), 17, 9)).toEqual(P(17, 9, 25));
  });

  it('barPress e barAt: alça a 3 px, 4 px move, arraste da alça mantém a distância, preso a 0..60', () => {
    const near = barPress(P(2, 3, 17), 20);
    expect(near.handle).toBe(true);
    expect(near.start.ly).toBe(17);
    expect(barAt(near, 20)).toEqual(P(2, 3, 17));
    expect(barAt(near, 30).ly).toBe(27);
    expect(barAt(near, 500).ly).toBe(60);
    expect(barAt(near, -500).ly).toBe(0);
    const far = barPress(P(2, 3, 17), 21);
    expect(far.handle).toBe(false);
    expect(barAt(far, 21)).toEqual(P(2, 3, 21));
    expect(barAt(far, 70).ly).toBe(60);
    expect(barAt(far, -1).ly).toBe(0);
    expect(onBrightnessBar(-1, -1)).toBe(true);
    expect(onBrightnessBar(24, 60)).toBe(true);
    expect(onBrightnessBar(25, 30)).toBe(false);
    expect(onBrightnessBar(5, 61)).toBe(false);
  });

  it('spectrumMarker: duas cruzes de braços de 4 px a 2 px do centro, cortadas pelo miolo', () => {
    const m = spectrumMarker(P(30, 30, 30));
    expect(m).toHaveLength(8);
    expect(m.filter((r) => r.tone === 'light')).toHaveLength(4);
    expect(m).toContainEqual({ x: 32, y: 30, w: 4, h: 1, tone: 'dark' });
    expect(m).toContainEqual({ x: 25, y: 30, w: 4, h: 1, tone: 'dark' });
    expect(m).toContainEqual({ x: 30, y: 32, w: 1, h: 4, tone: 'dark' });
    expect(m).toContainEqual({ x: 29, y: 24, w: 1, h: 4, tone: 'light' });
    const corner = spectrumMarker(P(0, 0, 30));
    expect(corner.every((r) => r.x >= 0 && r.y >= 0 && r.x + r.w <= 60 && r.y + r.h <= 60)).toBe(true);
    expect(corner).toContainEqual({ x: 2, y: 0, w: 4, h: 1, tone: 'dark' });
    expect(corner.some((r) => r.tone === 'light' && r.x === 1 && r.y === 0)).toBe(false);
    expect(spectrumMarker(P(60, 60, 30)).every((r) => r.tone === 'light')).toBe(true);
    expect(brightnessPointerRow(30)).toBe(29);
  });
});

describe('painel', () => {
  it('syncSpectrumPanel: cor de fora vira posições; a mesma chave mantém as posições (preto e branco guardam matiz e saturação)', () => {
    const key = spectrumPanelKey('fill', null, '#ff0000');
    const a = syncSpectrumPanel(null, key, '#ff0000');
    expect(a.positions).toEqual(P(0, 1, 30));
    const moved = { key, positions: P(5, 7, 60) };
    expect(syncSpectrumPanel(moved, key, '#ff0000')).toBe(moved);
    const other = syncSpectrumPanel(moved, spectrumPanelKey('stroke', null, '#ff0000'), '#ff0000');
    expect(other.positions).toEqual(P(0, 1, 30));
    expect(spectrumPanelKey('fill', 1, '#ff000080')).toBe(spectrumPanelKey('fill', 1, '#ff0000'));
    expect(spectrumPanelKey('fill', 1, '#ff0000')).not.toBe(spectrumPanelKey('fill', 0, '#ff0000'));
  });

  it('spectrumGestureColor mantém o alfa da cor mostrada', () => {
    expect(spectrumGestureColor(P(20, 0, 30), '#ff000080')).toBe('#00ff0080');
    expect(spectrumGestureColor(P(20, 0, 30), '#ff0000')).toBe('#00ff00');
  });

  it('spectrumRecordsUnchanged: grava sem mudança só com o atributo na seleção', () => {
    expect(spectrumRecordsUnchanged(null)).toBe(false);
    expect(spectrumRecordsUnchanged({ color: '#000000' })).toBe(true);
  });
});
