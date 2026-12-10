// A borda do palco (retângulo em pixels inteiros e medida dos anéis de pixels em volta). Imagens sintéticas: o que o original mostra (fundo, cinza liso)
// e o que o Flush mostrava antes (linha preta de 1 px, sombra de 3 px em baixo e à direita, coluna de antialias).
import { describe, expect, it } from 'vitest';
import type { RgbaImage } from './png';
import { measureStageRings, stageBorderProblems, stageCornerSheet, stageDeviceBox, type PixelBox } from './stageBorder';

const PASTE = '#d4d4d4';
const WHITE = '#ffffff';

function hexRgb(hex: string): [number, number, number] {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

/** Imagem w × h toda de `fill`. */
function solid(w: number, h: number, fill: string): RgbaImage {
  const data = new Uint8Array(w * h * 4);
  const [r, g, b] = hexRgb(fill);
  for (let i = 0; i < w * h; i++) data.set([r, g, b, 255], i * 4);
  return { width: w, height: h, data };
}

/** Pinta o retângulo (x, y, w, h) de `color` na imagem (que cada teste cria nova). */
function paint(image: RgbaImage, x: number, y: number, w: number, h: number, color: string): void {
  const [r, g, b] = hexRgb(color);
  for (let py = y; py < y + h; py++) for (let px = x; px < x + w; px++) image.data.set([r, g, b, 255], (py * image.width + px) * 4);
}

const STAGE: PixelBox = { x: 20, y: 15, w: 60, h: 40 };
const ALL: PixelBox = { x: 0, y: 0, w: 120, h: 90 };

/** Palco branco em volta de cinza liso (o original). */
function clean(): RgbaImage {
  const image = solid(120, 90, PASTE);
  paint(image, STAGE.x, STAGE.y, STAGE.w, STAGE.h, WHITE);
  return image;
}

const expectClean = { inside: WHITE, rings: [PASTE, PASTE, PASTE] };

describe('stageDeviceBox', () => {
  it('arredonda o palco no zoom fracionário: 550 × 400 a 1,83 = 1007 × 732', () => {
    expect(stageDeviceBox(152, 288, 550 * 1.83, 400 * 1.83, 1)).toEqual({ x: 152, y: 288, w: 1007, h: 732 });
  });

  it('com dpr 1,25 e 1,5 arredonda o produto em pixels de dispositivo', () => {
    expect(stageDeviceBox(10, 20, 550 * 1.83, 400 * 1.83, 1.25)).toEqual({ x: 10, y: 20, w: Math.round(550 * 1.83 * 1.25), h: Math.round(400 * 1.83 * 1.25) });
    expect(stageDeviceBox(10, 20, 550, 400, 1.5)).toEqual({ x: 10, y: 20, w: 825, h: 600 });
    expect(stageDeviceBox(0, 0, 275.5, 100.3, 1.5)).toEqual({ x: 0, y: 0, w: 413, h: 150 });
  });

  it('nunca devolve menos de 1 pixel', () => {
    expect(stageDeviceBox(5, 5, 0.1, 0.2, 1)).toEqual({ x: 5, y: 5, w: 1, h: 1 });
  });
});

describe('measureStageRings', () => {
  it('conta o anel 0 (a volta de dentro) e os anéis de fora, cantos inclusos', () => {
    const r = measureStageRings(clean(), STAGE, ALL, 3);
    expect(r.inside).toEqual({ [WHITE]: 2 * 60 + 2 * (40 - 2) });
    expect(r.rings).toHaveLength(3);
    // anel k = retângulo de (60 + 2k) × (40 + 2k) menos o de k - 1.
    expect(r.rings[0]).toEqual({ [PASTE]: 62 * 42 - 60 * 40 });
    expect(r.rings[1]).toEqual({ [PASTE]: 64 * 44 - 62 * 42 });
    expect(r.rings[2]).toEqual({ [PASTE]: 66 * 46 - 64 * 44 });
    expect(r.sides).toEqual(['left', 'right', 'top', 'bottom']);
  });

  it('lado fora da vista não é medido', () => {
    // A vista corta o palco à esquerda e embaixo: só o lado direito e o de cima têm borda nela.
    const view: PixelBox = { x: 40, y: 0, w: 80, h: 40 };
    const r = measureStageRings(clean(), STAGE, view, 2);
    expect(r.sides).toEqual(['right', 'top']);
    // Só entram os pixels da vista: o anel 0 tem o lado direito (25 linhas de 15 a 39) e o de cima (40 colunas de 40 a 79).
    expect(r.inside).toEqual({ [WHITE]: 25 + 40 - 1 });
  });

  it('palco inteiramente fora da vista não tem lado', () => {
    const r = measureStageRings(clean(), STAGE, { x: 0, y: 70, w: 120, h: 20 }, 2);
    expect(r.sides).toEqual([]);
  });
});

describe('stageBorderProblems', () => {
  it('borda limpa não tem problema', () => {
    expect(stageBorderProblems(clean(), STAGE, ALL, expectClean)).toEqual([]);
  });

  it('acha a linha preta de 1 px', () => {
    const image = clean();
    paint(image, STAGE.x - 1, STAGE.y - 1, STAGE.w + 2, 1, '#000000');
    paint(image, STAGE.x - 1, STAGE.y + STAGE.h, STAGE.w + 2, 1, '#000000');
    paint(image, STAGE.x - 1, STAGE.y, 1, STAGE.h, '#000000');
    paint(image, STAGE.x + STAGE.w, STAGE.y, 1, STAGE.h, '#000000');
    const problems = stageBorderProblems(image, STAGE, ALL, expectClean);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('anel 1');
    expect(problems[0]).toContain('#000000');
  });

  it('acha a sombra deslocada em baixo e à direita', () => {
    const image = clean();
    // 1 px de linha em volta e 3 px de sombra a mais em baixo e à direita (a regra antiga do .stage).
    paint(image, STAGE.x - 1, STAGE.y - 1, STAGE.w + 5, STAGE.h + 5, '#707070');
    paint(image, STAGE.x, STAGE.y, STAGE.w, STAGE.h, WHITE);
    const problems = stageBorderProblems(image, STAGE, ALL, expectClean);
    expect(problems.map((p) => p.slice(0, 6))).toEqual(['anel 1', 'anel 2', 'anel 3']);
  });

  it('coluna de antialias é problema', () => {
    const image = clean();
    paint(image, STAGE.x + STAGE.w, STAGE.y, 1, STAGE.h, '#eaeaea'); // mistura de branco com cinza na coluna logo depois do palco
    const problems = stageBorderProblems(image, STAGE, ALL, expectClean);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('anel 1');
    expect(problems[0]).toContain('#eaeaea');
    expect(problems[0]).toContain(`${STAGE.x + STAGE.w}, ${STAGE.y}`);
  });

  it('acha o antialias por dentro (anel 0 diferente do fundo)', () => {
    const image = clean();
    paint(image, STAGE.x, STAGE.y, STAGE.w, 1, '#f0f0f0');
    const problems = stageBorderProblems(image, STAGE, ALL, expectClean);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('anel 0');
  });

  it('canto conta no anel', () => {
    const image = clean();
    image.data.set([0, 0, 0, 255], ((STAGE.y - 1) * image.width + (STAGE.x - 1)) * 4); // só o pixel do canto de fora
    const problems = stageBorderProblems(image, STAGE, ALL, expectClean);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('anel 1');
    expect(problems[0]).toContain('1 pixel');
  });

  it('lado fora da vista não é medido', () => {
    const image = clean();
    paint(image, STAGE.x - 1, STAGE.y, 1, STAGE.h, '#000000'); // linha só no lado esquerdo
    const view: PixelBox = { x: 40, y: 0, w: 80, h: 90 }; // a vista começa depois do lado esquerdo
    expect(stageBorderProblems(image, STAGE, view, expectClean)).toEqual([]);
  });

  it('diz quando nenhum lado do palco está na vista', () => {
    const problems = stageBorderProblems(clean(), STAGE, { x: 0, y: 70, w: 120, h: 20 }, expectClean);
    expect(problems).toEqual(['nenhum lado do palco na vista']);
  });

  it('fundo do documento escuro e cinza diferente do pasteboard: o esperado vale por anel', () => {
    const image = solid(120, 90, '#3c3c3c');
    paint(image, STAGE.x, STAGE.y, STAGE.w, STAGE.h, '#000000');
    expect(stageBorderProblems(image, STAGE, ALL, { inside: '#000000', rings: ['#3c3c3c', '#3c3c3c'] })).toEqual([]);
    expect(stageBorderProblems(image, STAGE, ALL, { inside: '#000000', rings: ['#3c3c3c', '#d4d4d4'] })).toHaveLength(1);
  });

  it('não muda a imagem', () => {
    const image = clean();
    const before = Uint8Array.from(image.data);
    stageBorderProblems(image, STAGE, ALL, expectClean);
    measureStageRings(image, STAGE, ALL, 3);
    expect([...image.data]).toEqual([...before]);
  });
});

describe('stageCornerSheet', () => {
  it('monta os quatro cantos ampliados, 2 × 2, com o pixel de dentro e o de fora de cada canto', () => {
    const sheet = stageCornerSheet(clean(), STAGE, 4, 3);
    const cell = 4 * 3;
    expect(sheet.width).toBeGreaterThanOrEqual(2 * cell);
    expect(sheet.height).toBeGreaterThanOrEqual(2 * cell);
    const at = (x: number, y: number) => [...sheet.data.slice((y * sheet.width + x) * 4, (y * sheet.width + x) * 4 + 3)];
    // Canto de cima à esquerda: o quadrante de baixo à direita da célula é o palco; o de cima à esquerda é o pasteboard.
    expect(at(0, 0)).toEqual(hexRgb(PASTE));
    expect(at(cell - 1, cell - 1)).toEqual(hexRgb(WHITE));
  });
});
