import { describe, expect, it } from 'vitest';
import {
  FACTORY_INTERFACE_SCALE, INTERFACE_SCALES, INTERFACE_SCALE_CAPTION, interfaceScaleLabel, minWindowSizeOf, parseInterfaceScale, testMovieContentSize,
  titleBarHeightOf, viewPoint, viewRect, zoomFactorOf,
} from './interfaceScale';

describe('Interface scale', () => {
  it('valores na ordem, 100% de fábrica e os textos', () => {
    expect(INTERFACE_SCALES).toEqual([75, 100, 125, 150, 175, 200]);
    expect(FACTORY_INTERFACE_SCALE).toBe(100);
    expect(INTERFACE_SCALE_CAPTION).toBe('Interface scale:');
    expect(INTERFACE_SCALES.map(interfaceScaleLabel)).toEqual(['75%', '100%', '125%', '150%', '175%', '200%']);
    expect(zoomFactorOf(150)).toBe(1.5);
  });

  it('parseInterfaceScale aceita só a lista', () => {
    for (const s of INTERFACE_SCALES) expect(parseInterfaceScale(s)).toBe(s);
    for (const bad of ['100', 110, NaN, null, undefined, {}, [], 0, 250]) expect(parseInterfaceScale(bad)).toBeNull();
  });

  it('titleBarHeightOf de 75 a 200', () => {
    expect([75, 100, 150, 200].map((s) => titleBarHeightOf(s as 75))).toEqual([20, 27, 41, 54]);
  });

  it('minWindowSizeOf cresce com a escala e para na área de trabalho', () => {
    const big = { w: 3000, h: 2000 };
    expect(minWindowSizeOf(100, big)).toEqual({ w: 1024, h: 640 });
    expect(minWindowSizeOf(200, big)).toEqual({ w: 2048, h: 1280 });
    expect(minWindowSizeOf(75, big)).toEqual({ w: 768, h: 480 });
    expect(minWindowSizeOf(200, { w: 1920, h: 1040 })).toEqual({ w: 1920, h: 1040 });
  });

  it('viewPoint e viewRect: × fator, a caixa cobre a de px CSS', () => {
    expect(viewPoint({ x: 10, y: 21 }, 1.5)).toEqual({ x: 15, y: 32 });
    expect(viewPoint({ x: 10, y: 20 }, 1)).toEqual({ x: 10, y: 20 });
    expect(viewRect({ x: 1, y: 1, width: 3, height: 3 }, 1.5)).toEqual({ x: 1, y: 1, width: 5, height: 5 });
    const r = viewRect({ x: 10.3, y: 5.5, width: 100.4, height: 50 }, 0.75);
    expect(r.x).toBe(7);
    expect(r.x + r.width).toBe(Math.ceil(110.7 * 0.75));
  });

  it('testMovieContentSize escala a área do filme', () => {
    expect(testMovieContentSize({ width: 550, height: 400 }, 200)).toEqual({ width: 1100, height: 800 });
    expect(testMovieContentSize({ width: 1, height: 1 }, 75)).toEqual({ width: 1, height: 1 });
  });

  it('Test Movie com a parte inteira do palco', () => {
    expect(testMovieContentSize({ width: 397.85, height: 133.45 }, 100)).toEqual({ width: 397, height: 133 });
    expect(testMovieContentSize({ width: 397.85, height: 133.45 }, 200)).toEqual({ width: 794, height: 266 });
    expect(testMovieContentSize({ width: 550, height: 400 }, 200)).toEqual({ width: 1100, height: 800 });
    expect(testMovieContentSize({ width: 1.05, height: 2879.95 }, 100)).toEqual({ width: 1, height: 2879 });
  });
});
