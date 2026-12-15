import { describe, expect, it } from 'vitest';
import type { RgbaImage } from './png';
import { pixelRectOf, textBackdropProblems, textBackdropStats, type BackdropShot, type PixelRect, type Rgb } from './textBackdrop';

// Imagens sintéticas de 64 x 24: o cinza à esquerda (x < 32) e o palco branco à direita (x >= 32); o mesmo campo está nos dois, a `dx` = 32 pixels um do outro.
const W = 64;
const H = 24;
const DX = 32;
const BOX: PixelRect = { x: 4, y: 4, w: 20, h: 12 };

/** Cobertura (0 a 1) da letra no pixel (i, j) do campo: duas barras, uma cheia e uma pela metade. */
const coverage = (i: number, j: number): number => (i >= 6 && i <= 8 && j >= 3 && j <= 8 ? 1 : i >= 12 && i <= 14 && j >= 3 && j <= 8 ? 0.5 : 0);

type Painter = (i: number, j: number, onGray: boolean, gray: Rgb) => Rgb | null;

/** Uma captura: o cinza `gray` fora do palco, o branco no palco, e `paint` decide o pixel do campo (null deixa o fundo). */
function shotOf(gray: Rgb, paint: Painter): BackdropShot {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const onGray = x < DX;
      const c = onGray ? gray : ([255, 255, 255] as const);
      const i = (y * W + x) * 4;
      data.set([c[0], c[1], c[2], 255], i);
    }
  }
  for (const onGray of [true, false]) {
    for (let j = 0; j < BOX.h; j++) {
      for (let i = 0; i < BOX.w; i++) {
        const c = paint(i, j, onGray, gray);
        if (!c) continue;
        const x = BOX.x + i + (onGray ? 0 : DX);
        const y = BOX.y + j;
        data.set([c[0], c[1], c[2], 255], (y * W + x) * 4);
      }
    }
  }
  const image: RgbaImage = { width: W, height: H, data };
  return { image, gray };
}

/** A regra do original: pixel = fundo × (1 − cobertura) + tinta × cobertura, canal a canal. */
const mixed =
  (ink: Rgb): Painter =>
  (i, j, onGray, gray) => {
    const cov = coverage(i, j);
    const back = onGray ? gray : ([255, 255, 255] as const);
    return [0, 1, 2].map((c) => Math.round(back[c]! * (1 - cov) + ink[c]! * cov)) as unknown as Rgb;
  };

/** O defeito: a caixa inteira sai opaca, com a cobertura sobre branco, no cinza e no palco. */
const whiteBox: Painter = (i, j) => {
  const cov = coverage(i, j);
  const v = Math.round(255 * (1 - cov));
  return [v, v, v];
};

const DARK: Rgb = [60, 60, 60];
const LIGHT: Rgb = [212, 212, 212];
const BLACK: Rgb = [0, 0, 0];

describe('textBackdropStats', () => {
  it('caixa branca em volta das letras conta em nearWhite', () => {
    const stats = textBackdropStats([shotOf(LIGHT, whiteBox)], BOX, null);
    expect(stats.nearWhite).toBeGreaterThan(100);
    expect(textBackdropProblems(stats, 'glyphs')).toEqual([expect.stringContaining('branco')]);
  });

  it('letra preta sobre o cinza pela mistura do palco passa', () => {
    const stats = textBackdropStats([shotOf(LIGHT, mixed(BLACK))], BOX, DX);
    expect(stats.nearWhite).toBe(0);
    expect(stats.outOfRange).toBe(0);
    // O miolo é a caixa menos 2 px de cada lado.
    expect(stats.pixels).toBe((BOX.w - 4) * (BOX.h - 4));
    expect(stats.twinError).toBeNull();
    expect(textBackdropProblems(stats, 'glyphs')).toEqual([]);
  });

  it('o mesmo campo medido com o tema escuro e o claro prevê o palco pelas duas capturas', () => {
    const shots = [shotOf(DARK, mixed(BLACK)), shotOf(LIGHT, mixed(BLACK))];
    const stats = textBackdropStats(shots, BOX, DX);
    expect(stats.twinError).not.toBeNull();
    expect(stats.twinError!).toBeLessThanOrEqual(3);
    expect(stats.outOfRange).toBe(0);
    expect(textBackdropProblems(stats, 'glyphs')).toEqual([]);
    // Uma tinta com alfa (azul a 50%): cada canal segue a sua própria conta.
    const blue = [shotOf(DARK, mixed([0, 0, 255])), shotOf(LIGHT, mixed([0, 0, 255]))];
    const blueStats = textBackdropStats(blue, BOX, DX);
    expect(blueStats.twinError!).toBeLessThanOrEqual(3);
    expect(textBackdropProblems(blueStats, 'glyphs')).toEqual([]);
  });

  it('cor que não é a mistura aparece no twinError com dois cinzas', () => {
    // A letra sai igual nos dois cinzas (não mistura com o fundo): a previsão do palco erra muito.
    const fixed: Painter = (i, j, onGray, gray) => (onGray ? (coverage(i, j) > 0 ? [90, 90, 90] : gray) : mixed(BLACK)(i, j, onGray, gray));
    const stats = textBackdropStats([shotOf(DARK, fixed), shotOf(LIGHT, fixed)], BOX, DX);
    expect(stats.twinError!).toBeGreaterThan(20);
    expect(textBackdropProblems(stats, 'glyphs').join(' ')).toContain('twinError');
    // A tolerância é o teto do twinError: com uma folga enorme ele deixa de ser problema (o outOfRange segue).
    expect(textBackdropProblems(stats, 'glyphs', 1000).join(' ')).not.toContain('twinError');
  });

  it('pixel do cinza fora de qualquer mistura com cobertura de 0 a 1 conta em outOfRange', () => {
    // Mais claro que o palco onde o palco tem a letra preta: palco - cinza muito abaixo de zero.
    const lighter: Painter = (i, j, onGray, gray) => (onGray && coverage(i, j) === 1 ? [250, 250, 250] : mixed(BLACK)(i, j, onGray, gray));
    const stats = textBackdropStats([shotOf(LIGHT, lighter)], BOX, DX);
    expect(stats.outOfRange).toBeGreaterThan(0);
    expect(textBackdropProblems(stats, 'glyphs').join(' ')).toContain('outOfRange');
    // Mais escuro que o cinza menos o que o palco admite (palco - cinza passa de 255 - cinza).
    const darker: Painter = (i, j, onGray, gray) => (onGray && coverage(i, j) === 0 ? [gray[0] - 5, gray[1] - 5, gray[2] - 5] : mixed(BLACK)(i, j, onGray, gray));
    expect(textBackdropStats([shotOf(LIGHT, darker)], BOX, DX).outOfRange).toBeGreaterThan(0);
  });

  it('a tolerância do outOfRange (padrão 2) vale nos dois extremos', () => {
    // Os 18 pixels de cobertura 1 têm preto no palco (0): palco - cinza = -v.
    const solid = (v: number): Painter => (i, j, onGray, gray) => (onGray && coverage(i, j) === 1 ? [v, v, v] : mixed(BLACK)(i, j, onGray, gray));
    expect(textBackdropStats([shotOf(LIGHT, solid(2))], BOX, DX).outOfRange).toBe(0);
    expect(textBackdropStats([shotOf(LIGHT, solid(3))], BOX, DX).outOfRange).toBe(18);
    expect(textBackdropStats([shotOf(LIGHT, solid(3))], BOX, DX, 3).outOfRange).toBe(0);
    // O fundo (cobertura 0, palco 255): palco - cinza = 255 - cinza no máximo; 2 abaixo do cinza ainda passa, 3 não.
    const back = (d: number): Painter => (i, j, onGray, gray) => (onGray && coverage(i, j) === 0 ? [gray[0] - d, gray[1] - d, gray[2] - d] : mixed(BLACK)(i, j, onGray, gray));
    expect(textBackdropStats([shotOf(LIGHT, back(2))], BOX, DX).outOfRange).toBe(0);
    expect(textBackdropStats([shotOf(LIGHT, back(3))], BOX, DX).outOfRange).toBeGreaterThan(0);
  });

  it('fundo opaco igual ao do palco é opaque', () => {
    const stats = textBackdropStats([shotOf(LIGHT, whiteBox)], BOX, DX);
    expect(stats.sameAsTwin).toBe(stats.pixels);
    expect(textBackdropProblems(stats, 'opaque')).toEqual([]);
    // O fundo que mistura com o cinza não é igual ao par.
    const glyphs = textBackdropStats([shotOf(LIGHT, mixed(BLACK))], BOX, DX);
    expect(glyphs.sameAsTwin).toBeLessThan(glyphs.pixels);
    expect(textBackdropProblems(glyphs, 'opaque').join(' ')).toContain('igual');
  });

  it('opaque sem dx não tem com o que comparar e avisa', () => {
    const stats = textBackdropStats([shotOf(LIGHT, whiteBox)], BOX, null);
    expect(textBackdropProblems(stats, 'opaque').join(' ')).toContain('dx');
  });

  it('a caixa fora da imagem não mede nada e vira problema', () => {
    const stats = textBackdropStats([shotOf(LIGHT, mixed(BLACK))], { x: 100, y: 100, w: 10, h: 10 }, DX);
    expect(stats.pixels).toBe(0);
    expect(textBackdropProblems(stats, 'glyphs').join(' ')).toContain('fora');
  });

  it('o par fora da imagem não conta e a caixa pela metade mede só o que tem par', () => {
    // O miolo vai de x = 22 a 37; o par (x + 32) passa da largura (64) a partir de x = 32.
    const wide: PixelRect = { x: 20, y: 4, w: 20, h: 12 };
    const stats = textBackdropStats([shotOf(LIGHT, mixed(BLACK))], wide, DX);
    expect(stats.pixels).toBe(10 * (wide.h - 4));
  });

  it('não muda as imagens', () => {
    const a = shotOf(LIGHT, mixed(BLACK));
    const before = Array.from(a.image.data);
    textBackdropStats([a, shotOf(DARK, mixed(BLACK))], BOX, DX);
    expect(Array.from(a.image.data)).toEqual(before);
  });
});

describe('pixelRectOf', () => {
  it('leva a caixa do documento a pixels da imagem: floor em cima, ceil embaixo', () => {
    expect(pixelRectOf([-340, 15, 93.1, 26.35], [366, 165], 1)).toEqual({ x: 26, y: 180, w: 94, h: 27 });
    // Escala 2 (zoom 200%): a caixa cresce e a origem não.
    expect(pixelRectOf([10, 5, 20.25, 10], [100, 50], 2)).toEqual({ x: 120, y: 60, w: 41, h: 20 });
    // Caixa que começa antes da origem.
    expect(pixelRectOf([-0.5, -0.5, 1, 1], [10, 10], 1)).toEqual({ x: 9, y: 9, w: 2, h: 2 });
  });
});
