import { describe, expect, it } from 'vitest';
import type { RgbaImage } from './png';
import {
  contrastRatio, dimmedTone, hueAngle, hueTokens, ICON_CHROMA, ICON_DISABLED_FRACTION, ICON_FACE_ID, ICON_HUES, ICON_OWN_COLOR_PAINTS, ICON_VOLUME_PAINTS, ICON_VOLUME_TOKENS, iconToneProblems, iconToneSet, iconToneStats,
  type IconRgb,
} from './uiIcons';

/** Imagem w × h cheia de `bg` com os pixels de `dots` ([x, y, cor]) por cima. */
function image(w: number, h: number, bg: IconRgb, dots: readonly (readonly [number, number, IconRgb])[] = []): RgbaImage {
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([bg[0], bg[1], bg[2], 255], i * 4);
  for (const [x, y, c] of dots) data.set([c[0], c[1], c[2], 255], (y * w + x) * 4);
  return { width: w, height: h, data };
}
const BG: IconRgb = [0xd6, 0xd6, 0xd6];
const INK: IconRgb = [0, 0, 0];

describe('dimmedTone', () => {
  it('fundo + fração × (tinta − fundo), por canal e arredondado', () => {
    expect(dimmedTone(BG, INK, 0.5)).toEqual([107, 107, 107]); // #6b6b6b, o preto do Tools desabilitado
    expect(dimmedTone(BG, INK, 1)).toEqual([0, 0, 0]);
    expect(dimmedTone(BG, INK, 0)).toEqual([...BG]);
    expect(dimmedTone([0xd8, 0xd8, 0xd8], INK, ICON_DISABLED_FRACTION.layerVisibility)).toEqual([162, 162, 162]); // #a2a2a2
    expect(dimmedTone([10, 20, 30], [110, 120, 130], 0.25)).toEqual([35, 45, 55]);
  });
});

describe('ICON_DISABLED_FRACTION', () => {
  it('guarda a fração de cada família de botão', () => {
    expect(ICON_DISABLED_FRACTION).toEqual({ tools: 0.5, timelineToggle: 0.5, layerVisibility: 0.25, delete: 0.25, layerNew: 0.06, libraryNew: 0.11, libraryProperties: 0.28 });
  });
});

describe('contrastRatio', () => {
  it('é a razão de luminância relativa, de 1 a 21, igual nos dois sentidos', () => {
    expect(contrastRatio([255, 255, 255], [0, 0, 0])).toBeCloseTo(21, 5);
    expect(contrastRatio(BG, BG)).toBeCloseTo(1, 5);
    expect(contrastRatio(INK, BG)).toBeCloseTo(14.45, 2);
    expect(contrastRatio([0x26, 0x26, 0x26], BG)).toBeCloseTo(10.41, 2);
    expect(contrastRatio(BG, INK)).toBe(contrastRatio(INK, BG));
    expect(contrastRatio([0x6b, 0x6b, 0x6b], BG)).toBeCloseTo(3.67, 2);
  });
});

describe('iconToneStats', () => {
  it('conta as cores dentro da caixa, o fundo pelo anel da borda e os pixels desenhados', () => {
    const img = image(8, 8, BG, [[3, 3, INK], [4, 3, INK], [3, 4, INK]]);
    const s = iconToneStats(img, { x: 1, y: 1, w: 6, h: 6 }, {});
    expect(s.colors).toEqual({ '#d6d6d6': 33, '#000000': 3 });
    expect(s.background).toBe('#d6d6d6');
    expect(s.drawn).toBe(3);
    expect(s.offTone).toBe(0);
    // (3,3) é par; (4,3) e (3,4) são ímpares.
    expect(s.oddDrawn).toBe(2);
  });

  it('com a tinta, o pixel fora de fundo + fração × (tinta − fundo) ±2 conta como fora do tom', () => {
    const half = dimmedTone(BG, INK, 0.5);
    const img = image(6, 6, BG, [[2, 2, half], [3, 2, [half[0] + 2, half[1] - 2, half[2]]], [2, 3, [half[0] + 3, half[1], half[2]]], [3, 3, INK]]);
    const s = iconToneStats(img, { x: 0, y: 0, w: 6, h: 6 }, { ink: INK, fraction: 0.5 });
    expect(s.drawn).toBe(4);
    expect(s.offTone).toBe(2);
    // Sem fração a tinta é cheia.
    expect(iconToneStats(img, { x: 0, y: 0, w: 6, h: 6 }, { ink: INK }).offTone).toBe(3);
  });

  it('o fundo dado vale no lugar do anel', () => {
    const img = image(4, 4, INK, [[1, 1, BG]]);
    expect(iconToneStats(img, { x: 0, y: 0, w: 4, h: 4 }, {}).drawn).toBe(1);
    expect(iconToneStats(img, { x: 0, y: 0, w: 4, h: 4 }, { background: BG }).drawn).toBe(15);
  });

  it('caixa fora da imagem é recortada e caixa vazia dá drawn 0', () => {
    const img = image(4, 4, BG, [[3, 3, INK]]);
    const cut = iconToneStats(img, { x: 2, y: 2, w: 10, h: 10 }, {});
    expect(cut.colors).toEqual({ '#d6d6d6': 3, '#000000': 1 });
    expect(cut.drawn).toBe(1);
    const empty = iconToneStats(img, { x: 20, y: 20, w: 4, h: 4 }, {});
    expect(empty.drawn).toBe(0);
    expect(empty.colors).toEqual({});
    expect(iconToneStats(img, { x: 1, y: 1, w: 0, h: 3 }, {}).drawn).toBe(0);
  });
});

describe('iconToneProblems', () => {
  const box = { x: 0, y: 0, w: 6, h: 6 };

  it('ícone vazio, cores a mais, tom fora da fração e pixel ímpar no xadrez, cada um numa frase que abre com o nome', () => {
    const empty = iconToneStats(image(6, 6, BG), box, {});
    expect(iconToneProblems('Line', empty, {})).toEqual(['Line: ícone vazio (nenhum pixel diferente do fundo #d6d6d6)']);

    const tones = iconToneStats(image(6, 6, BG, [[2, 2, INK], [3, 2, [90, 90, 90]], [2, 3, [30, 30, 30]]]), box, { maxColors: 2 });
    const many = iconToneProblems('Pen', tones, { maxColors: 2 });
    expect(many).toHaveLength(1);
    expect(many[0]).toMatch(/^Pen: 4 cores, no máximo 2 \(#d6d6d6 33, /);

    const off = iconToneStats(image(6, 6, BG, [[2, 2, INK], [3, 3, INK]]), box, { ink: INK, fraction: 0.5 });
    const wrong = iconToneProblems('Zoom', off, { ink: INK, fraction: 0.5 });
    expect(wrong).toEqual(['Zoom: 2 pixels fora do tom #6b6b6b (fração 0.5 da tinta #000000 sobre #d6d6d6), ±2']);

    const odd = iconToneStats(image(6, 6, BG, [[2, 2, INK], [3, 2, INK]]), box, { checker: true });
    expect(iconToneProblems('Align left', odd, { checker: true })).toEqual(['Align left: 1 pixel com x + y ímpar no xadrez']);
  });

  it('sem problema devolve vazio, e sem regra só a medida (ícone vazio ainda vale)', () => {
    const ok = iconToneStats(image(6, 6, BG, [[2, 2, INK], [3, 3, INK]]), box, { maxColors: 2, ink: INK, checker: true });
    expect(iconToneProblems('Line', ok, { maxColors: 2, ink: INK, checker: true })).toEqual([]);
    const many = iconToneStats(image(6, 6, BG, [[2, 2, INK], [3, 2, [90, 90, 90]], [2, 3, [30, 30, 30]]]), box, {});
    expect(iconToneProblems('Pen', many, {})).toEqual([]);
  });
});

describe('palette', () => {
  const box = { x: 0, y: 0, w: 6, h: 6 };
  const RED: IconRgb = [0xc0, 0x20, 0x30];
  const EDGE: IconRgb = [0x40, 0x10, 0x18];

  it('pixel desenhado fora das cores dadas vira problema', () => {
    const rule = { palette: [RED, EDGE] };
    const ok = iconToneStats(image(6, 6, BG, [[2, 2, RED], [3, 2, EDGE], [2, 3, [RED[0] + 2, RED[1] - 2, RED[2]]]]), box, rule);
    expect(ok.offPalette).toBe(0);
    expect(iconToneProblems('Ruby', ok, rule)).toEqual([]);
    // Uma cor de fora e outra a 3 do vermelho: as duas contam.
    const bad = iconToneStats(image(6, 6, BG, [[2, 2, RED], [3, 2, [0, 255, 0]], [2, 3, [RED[0] + 3, RED[1], RED[2]]]]), box, rule);
    expect(bad.offPalette).toBe(2);
    expect(iconToneProblems('Ruby', bad, rule)).toEqual(['Ruby: 2 pixels fora das cores #c02030, #401018 (±2)']);
    const one = iconToneStats(image(6, 6, BG, [[2, 2, [1, 2, 3]]]), box, rule);
    expect(iconToneProblems('Ruby', one, rule)).toEqual(['Ruby: 1 pixel fora das cores #c02030, #401018 (±2)']);
  });

  it('o fundo não conta e, sem palette, nada muda', () => {
    const img = image(6, 6, BG, [[2, 2, RED]]);
    expect(iconToneStats(img, box, { palette: [RED] }).offPalette).toBe(0);
    expect(iconToneStats(img, box, { palette: [EDGE] }).offPalette).toBe(1);
    expect(iconToneStats(img, box, {}).offPalette).toBe(0);
    expect(iconToneProblems('Ruby', iconToneStats(img, box, {}), {})).toEqual([]);
  });

  it('a paleta pode ser a do fundo dado no lugar do anel', () => {
    const img = image(4, 4, INK, [[1, 1, RED]]);
    expect(iconToneStats(img, { x: 0, y: 0, w: 4, h: 4 }, { background: INK, palette: [RED] }).offPalette).toBe(0);
    expect(iconToneStats(img, { x: 0, y: 0, w: 4, h: 4 }, { background: BG, palette: [RED] }).offPalette).toBe(15);
  });
});

describe('matizes e tokens do volume', () => {
  it('os nove matizes e os tokens de cada um', () => {
    expect([...ICON_HUES]).toEqual(['purple', 'red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'violet', 'brown']);
    expect(hueTokens('blue')).toEqual({ hi: '--icon-hue-blue-hi', lo: '--icon-hue-blue-lo', ink: '--icon-hue-blue-ink' });
    expect(ICON_VOLUME_TOKENS.light).toBe('--icon-highlight');
    expect(ICON_FACE_ID).toBe('icon-face');
  });

  it('as tintas declaradas: o volume pinta com a tinta, o degradê e os tokens do volume; o ícone de cor própria soma os seus tokens', () => {
    for (const paint of ['none', 'currentColor', 'url(#icon-face)', 'var(--icon-highlight)', 'var(--icon-shadow)', 'var(--icon-shadow-soft)', 'var(--icon-flat)']) {
      expect(ICON_VOLUME_PAINTS.has(paint), paint).toBe(true);
      expect(ICON_OWN_COLOR_PAINTS.has(paint), paint).toBe(true);
    }
    expect(ICON_VOLUME_PAINTS.has('var(--icon-red)')).toBe(false);
    expect(ICON_VOLUME_PAINTS.has('#000000')).toBe(false);
    for (const paint of ['var(--icon-paper)', 'var(--no-color-slash)', 'var(--slider-ruby-edge)', 'var(--ksh-warning)', 'var(--tween-warning-mark)']) expect(ICON_OWN_COLOR_PAINTS.has(paint), paint).toBe(true);
  });

  it('iconToneSet: o cinza traz a tinta, o liso, o realce, as duas sombras e o degradê da face; o matiz traz a tinta, hi e lo dele e o degradê hi → lo', () => {
    const gray = iconToneSet('gray');
    expect([...gray.palette].sort()).toEqual(['--icon-flat', '--icon-highlight', '--icon-ink', '--icon-shadow', '--icon-shadow-soft']);
    expect(gray.ramps).toEqual([['--icon-face-hi', '--icon-face-lo']]);
    const blue = iconToneSet('hue:blue');
    expect([...blue.palette].sort()).toEqual(['--icon-highlight', '--icon-hue-blue-hi', '--icon-hue-blue-ink', '--icon-hue-blue-lo', '--icon-shadow', '--icon-shadow-soft']);
    expect(blue.ramps).toEqual([['--icon-hue-blue-hi', '--icon-hue-blue-lo']]);
  });

  it('hueAngle: o matiz em graus, e null para cinza', () => {
    expect(hueAngle([255, 0, 0])).toBe(0);
    expect(hueAngle([0, 255, 0])).toBe(120);
    expect(hueAngle([0, 0, 255])).toBe(240);
    expect(hueAngle([255, 255, 0])).toBe(60);
    expect(hueAngle([255, 0, 255])).toBe(300);
    expect(hueAngle([0x7e, 0x1a, 0x93])).toBeCloseTo(289.6, 0);
    expect(hueAngle([128, 128, 128])).toBeNull();
    expect(ICON_CHROMA).toBe(40);
  });
});

describe('degradês, contorno, contraste e croma', () => {
  const box = { x: 0, y: 0, w: 8, h: 8 };
  const WHITE: IconRgb = [255, 255, 255];
  const GRAY: IconRgb = [0xaa, 0xaa, 0xaa];
  const mid: IconRgb = [0xd5, 0xd5, 0xd5];

  it('um pixel no meio do degradê passa e um fora dele não (com a folga de 3 por canal)', () => {
    const rule = { ramps: [[WHITE, GRAY]] };
    const ok = iconToneStats(image(8, 8, BG, [[2, 2, WHITE], [3, 2, mid], [4, 2, GRAY], [5, 2, [mid[0] + 3, mid[1] - 3, mid[2]]]]), box, rule);
    expect(ok.offPalette).toBe(0);
    expect(iconToneProblems('Rectangle', ok, rule)).toEqual([]);
    // Um cinza abaixo da última parada, um tom de outro matiz e um a 6 do segmento num canal (a folga é de 3).
    const bad = iconToneStats(image(8, 8, BG, [[2, 2, [0x80, 0x80, 0x80]], [3, 2, [0xd5, 0xd5, 0x80]], [4, 2, [mid[0] + 9, mid[1], mid[2]]]]), box, rule);
    expect(bad.offPalette).toBe(3);
    expect(iconToneProblems('Rectangle', bad, rule)[0]).toBe('Rectangle: 3 pixels fora das cores #ffffff→#aaaaaa (±3)');
  });

  it('com palette e ramps, o pixel vale se casa um ou outro; com mais de dois degraus a conta é por segmento', () => {
    const rule = { palette: [INK], ramps: [[WHITE, GRAY]] };
    const s = iconToneStats(image(8, 8, BG, [[2, 2, INK], [3, 2, mid], [4, 2, [0x40, 0x40, 0x40]]]), box, rule);
    expect(s.offPalette).toBe(1);
    const three = { ramps: [[WHITE, GRAY, INK]] };
    expect(iconToneStats(image(8, 8, BG, [[2, 2, [0x55, 0x55, 0x55]]]), box, three).offPalette).toBe(0);
    expect(iconToneStats(image(8, 8, BG, [[2, 2, [0x55, 0xaa, 0x55]]]), box, three).offPalette).toBe(1);
  });

  it('com fração, as paradas do degradê, a paleta e o contorno valem apagados sobre o fundo', () => {
    const half = (c: IconRgb): IconRgb => dimmedTone(BG, c, 0.5);
    const rule = { ramps: [[WHITE, GRAY]], palette: [INK], contour: INK, fraction: 0.5 };
    const ok = iconToneStats(image(8, 8, BG, [[2, 2, half(INK)], [3, 2, half(mid)], [4, 2, half(GRAY)]]), box, rule);
    expect(ok.offPalette).toBe(0);
    expect(ok.contourPixels).toBe(1);
    // O tom cheio, sem apagar, já não vale.
    const full = iconToneStats(image(8, 8, BG, [[2, 2, INK]]), box, rule);
    expect(full.offPalette).toBe(1);
    expect(full.contourPixels).toBe(0);
  });

  it('o contorno ausente, o contraste de pico baixo e o croma fora da faixa viram frase', () => {
    const img = image(8, 8, BG, [[2, 2, [0x66, 0x66, 0x66]], [3, 2, [0xff, 0x30, 0x30]]]);
    const s = iconToneStats(img, box, { contour: INK });
    expect(s.contourPixels).toBe(0);
    expect(s.chromaPixels).toBe(1);
    expect(s.peakContrast).toBeCloseTo(contrastRatio([0x66, 0x66, 0x66], BG), 5);
    expect(iconToneProblems('Pen', s, { contour: INK })).toEqual(['Pen: 0 pixels na tinta do contorno #000000, no mínimo 1']);
    expect(iconToneProblems('Pen', s, { contour: INK, contourMin: 3 })).toEqual(['Pen: 0 pixels na tinta do contorno #000000, no mínimo 3']);
    expect(iconToneProblems('Pen', s, { minContrast: 12 })).toEqual([`Pen: contraste de pico ${s.peakContrast.toFixed(2)}:1 sobre #d6d6d6, no mínimo 12.00:1`]);
    expect(iconToneProblems('Pen', s, { chroma: { min: 2 } })).toEqual(['Pen: 1 pixel com cor (croma de 40 ou mais), no mínimo 2']);
    expect(iconToneProblems('Pen', s, { chroma: { max: 0 } })).toEqual(['Pen: 1 pixel com cor (croma de 40 ou mais), no máximo 0']);
    // Tudo dentro: o contorno aparece, o pico passa e o croma cabe.
    const rule = { contour: INK, minContrast: 12, chroma: { min: 1, max: 1 } };
    const ink = iconToneStats(image(8, 8, BG, [[2, 2, INK], [3, 2, [0xff, 0x30, 0x30]]]), box, rule);
    expect(iconToneProblems('Pen', ink, rule)).toEqual([]);
    // O contorno com a tolerância de 2.
    expect(iconToneStats(image(8, 8, BG, [[2, 2, [2, 1, 0]]]), box, { contour: INK }).contourPixels).toBe(1);
    expect(iconToneStats(image(8, 8, BG, [[2, 2, [3, 0, 0]]]), box, { contour: INK }).contourPixels).toBe(0);
  });

  it('sem nenhuma regra nova a medida só soma o pico, o croma e o contorno, e o ícone vazio tem pico 0', () => {
    const empty = iconToneStats(image(8, 8, BG), box, {});
    expect(empty).toMatchObject({ drawn: 0, peakContrast: 0, chromaPixels: 0, contourPixels: 0, offPalette: 0 });
  });
});
