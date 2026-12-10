import { describe, expect, it } from 'vitest';
import type { Matrix } from '../affine';
import type { RgbaImage } from '../png';
import { fakeEnvironment, sampleField, sampleRun, textElement } from './fixtures';
import { layoutText } from './layout';
import { compositeText, dottedBlack, drawTextFrame, framePixels, glyphBitmap, rasterizeText, textFrame, type TextRaster } from './raster';
import type { TextField, TextRenderingMode } from './field';

// A fonte falsa desenha toda letra como um retângulo de 700 por (avanço) por 1000: o "A" a 10 px é um retângulo de 6 × 7 px com a linha de base em y = 8.
const field = (mode: TextRenderingMode, over: Partial<TextField> = {}): TextField =>
  sampleField({ renderingMode: mode, area: { minX: 0, minY: 0, maxX: 30, maxY: 20 }, runs: [sampleRun({ characters: 'A', face: 'Fake', postScript: 'Fake', fontKind: 0x40000000, size: 10, lineSpacing: 2 })], ...over });
const env = fakeEnvironment();
const at = (zoom: number, tx = 0, ty = 0): Matrix => ({ a: zoom, b: 0, c: 0, d: zoom, tx, ty });
const raster = (f: TextField, zoom = 1, tx = 0, ty = 0): TextRaster => rasterizeText(f, layoutText(f, env), env, at(zoom, tx, ty), zoom);
const px = (r: TextRaster, x: number, y: number): number[] => {
  const i = ((y - r.y) * r.width + (x - r.x)) * 3;
  return x < r.x || y < r.y || x >= r.x + r.width || y >= r.y + r.height ? [0, 0, 0] : [r.coverage[i]!, r.coverage[i + 1]!, r.coverage[i + 2]!];
};
const white = (w: number, h: number): RgbaImage => ({ width: w, height: h, data: new Uint8Array(w * h * 4).fill(255) });

describe('raster: modos', () => {
  it('animation: cinza (os três canais iguais) e cobertura exata de um retângulo alinhado à grade', () => {
    const r = raster(field('standard'));
    expect(px(r, 0, 1)).toEqual([255, 255, 255]);
    expect(px(r, 5, 7)).toEqual([255, 255, 255]);
    expect(px(r, 6, 4)).toEqual([0, 0, 0]);
    expect(px(r, 2, 0)).toEqual([0, 0, 0]);
    const half = px(raster(field('standard'), 1, 0.5, 0), 0, 3);
    expect(half[0]).toBeGreaterThan(120);
    expect(half[0]).toBeLessThan(135);
    expect(half[0]).toBe(half[1]);
  });

  it('readability: a borda de dentro do pixel tem canais diferentes (subpixel); o miolo é cheio', () => {
    const r = raster(field('advanced'), 1, 0.4, 0);
    const edge = px(r, 0, 3);
    expect(new Set(edge).size).toBeGreaterThan(1);
    expect(px(r, 3, 4)).toEqual([255, 255, 255]);
  });

  it('Custom: a espessura engrossa a borda', () => {
    const thin = px(raster(field('customThicknessSharpness', { antiAliasThickness: -200 }), 1, 0.5, 0), 6, 4);
    const thick = px(raster(field('customThicknessSharpness', { antiAliasThickness: 200 }), 1, 0.5, 0), 6, 4);
    expect(thick[1]).toBeGreaterThan(thin[1]!);
  });

  it('device: subpixel com filtro mais largo que o da readability', () => {
    const dev = px(raster(field('device'), 1, 0.4, 0), 6, 4);
    const rd = px(raster(field('advanced'), 1, 0.4, 0), 6, 4);
    expect(dev).not.toEqual(rd);
  });

  it('Bitmap text: sem tons (0 ou 255) e limiar no centro do pixel', () => {
    const r = raster(field('bitmap'), 1, 0.4, 0);
    const values = new Set<number>();
    for (let i = 0; i < r.coverage.length; i++) values.add(r.coverage[i]!);
    expect([...values].sort()).toEqual([0, 255]);
    // com a borda de dentro em x = 0,4 o centro do pixel 0 (0,5) cai dentro; o do pixel 6 (6,5) cai fora (a borda de fora está em 6,4)
    expect(px(r, 0, 3)[0]).toBe(255);
    expect(px(r, 6, 3)[0]).toBe(0);
  });

  it('Bitmap text: zoom 8 = blocos 8 × 8 do 100%; zoom 0,25 = média 4 × 4', () => {
    const base = raster(field('bitmap'), 1, 0.4, 0);
    const z8 = raster(field('bitmap'), 8, 0.4 * 8, 0);
    for (const [x, y] of [[0, 3], [5, 6], [6, 3], [2, 0], [3, 8]] as const) {
      const block = px(z8, x * 8 + 3, y * 8 + 5);
      expect(block).toEqual(px(base, x, y));
      expect(px(z8, x * 8, y * 8)).toEqual(block);
      expect(px(z8, x * 8 + 7, y * 8 + 7)).toEqual(block);
    }
    const z025 = raster(field('bitmap'), 0.25, 0.4 * 0.25, 0);
    // 4 × 4 pixels do 100% a (0,0)..(3,3): linhas 1 a 3 cheias (x 0 a 3 cheios menos o 0, que o limiar deixa dentro) → 3/4 de linhas
    const v = px(z025, 0, 0)[0]!;
    expect(v).toBeGreaterThan(0);
    expect(v).toBeLessThan(255);
    expect(px(z025, 0, 0)).toEqual([v, v, v]);
  });

  it('sublinhado do link e sobrescrito geram tinta; letra sem arquivo de fonte não quebra', () => {
    const f = field('standard', { runs: [sampleRun({ characters: 'A', face: 'Fake', postScript: 'Fake', size: 10, url: 'x', characterPosition: 'superscript' })] });
    expect(raster(f).width).toBeGreaterThan(0);
    const missing = { ...env, files: new Map() };
    expect(rasterizeText(f, layoutText(f, missing), missing, at(1), 1).width).toBe(0);
  });

  it('a cor com Color Effect e esmaecido muda a tinta', () => {
    const plain = raster(field('standard', { runs: [sampleRun({ characters: 'A', face: 'Fake', postScript: 'Fake', size: 10, fillColor: '#000000' })] }));
    const faded = raster(field('standard', { recolor: { faded: true }, runs: [sampleRun({ characters: 'A', face: 'Fake', postScript: 'Fake', size: 10, fillColor: '#000000' })] }));
    const i = ((4 - plain.y) * plain.width + 2) * 3;
    expect(plain.ink[i]).toBe(0);
    expect(faded.ink[i]).toBeGreaterThan(100);
  });
});

describe('raster: composição', () => {
  it('dst_c = dst_c × (1 − cobertura_c) + tinta_c por canal', () => {
    const r: TextRaster = { x: 1, y: 0, width: 1, height: 1, coverage: Uint8Array.from([255, 128, 0]), ink: Uint8Array.from([0, 50, 0]) };
    const out = compositeText(white(3, 1), r);
    expect([...out.data.slice(4, 8)]).toEqual([0, Math.round(255 * (1 - 128 / 255) + 50), 255, 255]);
    expect([...out.data.slice(0, 4)]).toEqual([255, 255, 255, 255]);
  });

  it('fundo transparente: o subpixel vira cinza (cobertura média como alfa)', () => {
    const r: TextRaster = { x: 0, y: 0, width: 1, height: 1, coverage: Uint8Array.from([255, 0, 0]), ink: Uint8Array.from([0, 0, 0]) };
    const out = compositeText({ width: 1, height: 1, data: new Uint8Array(4) }, r);
    expect(out.data[3]).toBe(85);
    expect([out.data[0], out.data[1], out.data[2]]).toEqual([0, 0, 0]);
  });
});

describe('raster: caixa do Dynamic e do Input', () => {
  const dyn = (border: boolean) => textElement(sampleField({ textType: 'dynamic', border, area: { minX: 2, minY: 0, maxX: 61, maxY: 20 } }), { matrix: { a: 1, b: 0, c: 0, d: 1, tx: 5, ty: 2 } });

  it('Static não tem caixa', () => {
    expect(textFrame(textElement(), at(1))).toBeNull();
  });

  it('linhas da caixa em zoom × esquerda/topo/direita/baixo (caixa 75, 2, 59 × 20 → 600, 16, 1072, 176)', () => {
    // area 2..57 × 2..18 mais 2 px de cada lado = 0..59 × 0..20; a matriz põe o canto em 75, 2 (a caixa)
    const el = textElement(sampleField({ textType: 'dynamic', border: true, area: { minX: 2, minY: 2, maxX: 57, maxY: 18 } }), { matrix: { a: 1, b: 0, c: 0, d: 1, tx: 75, ty: 2 } });
    const frame = textFrame(el, at(8))!;
    expect(frame.kind).toBe('border');
    const img = drawTextFrame(white(1100, 200), frame, true);
    const black = (x: number, y: number) => img.data[(y * img.width + x) * 4] === 0;
    expect(black(600, 100)).toBe(true);
    expect(black(1072, 100)).toBe(true);
    expect(black(700, 16)).toBe(true);
    expect(black(700, 176)).toBe(true);
    expect(black(601, 100)).toBe(false);
  });

  it('borda pinta branco por dentro e preto nas linhas; pontilhado 2/2 deixa os vãos e só aparece na autoria', () => {
    const bg: RgbaImage = { width: 80, height: 30, data: new Uint8Array(80 * 30 * 4).fill(0).map((_, i) => (i % 4 === 3 ? 255 : 100)) };
    const border = drawTextFrame(bg, textFrame(dyn(true), at(1))!, true);
    expect([border.data[(10 * 80 + 40) * 4], border.data[(10 * 80 + 40) * 4 + 1]]).toEqual([255, 255]);
    const dotted = textFrame(dyn(false), at(1))!;
    expect(dotted.kind).toBe('dotted');
    expect(drawTextFrame(bg, dotted, false)).toBe(bg);
    const out = drawTextFrame(bg, dotted, true);
    const top = Array.from({ length: 8 }, (_, k) => out.data[(0 * 80 + 5 + k) * 4]);
    // xadrez de blocos 2 × 2 preso à tela: na linha y = 0 (A falso) pinta x com x mod 4 em {0, 3}; os vãos deixam o fundo aparecer
    expect(top.slice(0, 4)).toEqual([100, 100, 0, 0]);
    expect(out.data[(10 * 80 + 40) * 4]).toBe(100);
  });

  it('readability girado ou espelhado: os três canais iguais (cinza)', () => {
    const rot = (m: Matrix): TextRaster => rasterizeText(field('advanced'), layoutText(field('advanced'), env), env, m, 1);
    const equalChannels = (r: TextRaster): boolean => {
      for (let i = 0; i < r.coverage.length; i += 3) if (r.coverage[i] !== r.coverage[i + 1] || r.coverage[i] !== r.coverage[i + 2]) return false;
      return true;
    };
    const rad = (0.2 * Math.PI) / 180;
    const turned = rot({ a: Math.cos(rad), b: Math.sin(rad), c: -Math.sin(rad), d: Math.cos(rad), tx: 0.4, ty: 0 });
    expect(turned.width).toBeGreaterThan(0);
    expect(equalChannels(turned)).toBe(true);
    expect(equalChannels(rot({ a: -1, b: 0, c: 0, d: 1, tx: 20.4, ty: 0 }))).toBe(true);
    // de pé, a mesma letra tem cor nas bordas
    expect(equalChannels(raster(field('advanced'), 1, 0.4, 0))).toBe(false);
    // o device (ClearType) não perde a cor com a rotação (não como o original)
    const dev = rasterizeText(field('device'), layoutText(field('device'), env), env, { a: Math.cos(rad), b: Math.sin(rad), c: -Math.sin(rad), d: Math.cos(rad), tx: 0.4, ty: 0 }, 1);
    expect(equalChannels(dev)).toBe(false);
  });

  it('pontilhado: preto quando A(x + ox) = A(y + oy); o padrão fica parado quando o campo anda 1 px e muda com a fase', () => {
    // A(t): t mod 4 em {1, 2}
    expect(dottedBlack(1, 1, [0, 0])).toBe(true);
    expect(dottedBlack(1, 3, [0, 0])).toBe(false);
    expect(dottedBlack(0, 3, [0, 0])).toBe(true);
    expect(dottedBlack(-1, 3, [0, 0])).toBe(true); // -1 e 3 são a mesma classe mod 4
    expect(dottedBlack(-1, 1, [0, 0])).toBe(false);
    expect(dottedBlack(-3, 1, [0, 0])).toBe(true);
    // (ox, oy) e (ox + 2, oy + 2) dão o mesmo desenho
    for (let x = 0; x < 8; x++) for (let y = 0; y < 8; y++) expect(dottedBlack(x, y, [2, 2])).toBe(dottedBlack(x, y, [0, 0]));
    expect(dottedBlack(0, 1, [0, 0])).toBe(false);
    expect(dottedBlack(0, 1, [1, 0])).toBe(true);
    // a caixa andando 1 px: o mesmo pixel da tela continua com a mesma cor (o que anda é o conjunto das linhas)
    const at0 = new Map(framePixels(textFrame(dyn(false), at(1))!).black.map(([x, y]) => [`${x},${y}`, true]));
    const moved = textFrame(textElement(sampleField({ textType: 'dynamic', border: false, area: { minX: 2, minY: 0, maxX: 61, maxY: 20 } }), { matrix: { a: 1, b: 0, c: 0, d: 1, tx: 6, ty: 2 } }), at(1))!;
    for (const [x, y] of framePixels(moved).black) expect(dottedBlack(x, y, [0, 0]), `${x},${y}`).toBe(true);
    expect(at0.size).toBeGreaterThan(0);
    const shifted = framePixels(textFrame(dyn(false), at(1))!, [1, 0]).black;
    for (const [x, y] of shifted) expect(dottedBlack(x, y, [1, 0])).toBe(true);
    expect(shifted.map((p) => p.join())).not.toEqual(framePixels(textFrame(dyn(false), at(1))!).black.map((p) => p.join()));
  });

  it('pontilhado: o canto de baixo à direita fica de fora com a caixa em pixels inteiros e entra com meio pixel', () => {
    // dyn(false): caixa 5..68 × 0..24 em pixels inteiros; o canto de baixo à direita é o pixel (68, 24), onde A(68) = A(24) (os dois falsos): sem a regra seria preto
    expect(dottedBlack(68, 24, [0, 0])).toBe(true);
    const whole = framePixels(textFrame(dyn(false), at(1))!).black.map((p) => p.join());
    expect(whole).not.toContain('68,24');
    expect(whole).toContain('68,23'); // o resto do lado direito é pintado
    // com meio pixel nos dois (68,5 × 24,5) o mesmo pixel aparece
    const half = textElement(sampleField({ textType: 'dynamic', border: false, area: { minX: 2, minY: 0, maxX: 61.5, maxY: 20.5 } }), { matrix: { a: 1, b: 0, c: 0, d: 1, tx: 5, ty: 2 } });
    expect(framePixels(textFrame(half, at(1))!).black.map((p) => p.join())).toContain('68,24');
    // sem repetir pixel
    expect(new Set(whole).size).toBe(whole.length);
  });
});

describe('raster: glyphBitmap e fundo transparente', () => {
  it('glyphBitmap: o "A" da fonte falsa a 10 px é um retângulo de 6 × 7 pixels com a base na linha de base (y para baixo)', () => {
    const font = env.files.get('fake.ttf#0')!;
    const g = glyphBitmap(font, font.glyphOf(65), 10);
    expect(g).toMatchObject({ x: 0, y: -7, width: 6, height: 7 });
    expect([...g.on].every((v) => v === 1)).toBe(true);
    // Glifo sem contorno (.notdef da fonte falsa): caixa vazia.
    expect(glyphBitmap(font, 0, 10).width).toBe(0);
  });

  it('compositeText sobre fundo transparente: alfa = cobertura média e, achatado sobre o fundo, o mesmo que sobre o fundo opaco (±1 por canal)', () => {
    // Cinza (animation): cada canal igual ao do fundo opaco. Readability (cor de subpixel): o fundo transparente guarda só a cobertura média, então a média dos canais é a que vale.
    for (const mode of ['standard', 'advanced'] as const) {
      const r = raster(field(mode));
      const opaque = compositeText(white(30, 20), r);
      const clear = compositeText({ width: 30, height: 20, data: new Uint8Array(30 * 20 * 4) }, r);
      for (let i = 0; i < 30 * 20; i++) {
        const a = clear.data[i * 4 + 3]! / 255;
        const flat = (ch: number): number => clear.data[i * 4 + ch]! * a + 255 * (1 - a);
        if (mode === 'standard') for (let ch = 0; ch < 3; ch++) expect(Math.abs(flat(ch) - opaque.data[i * 4 + ch]!), `pixel ${i} canal ${ch}`).toBeLessThanOrEqual(1.5);
        else expect(Math.abs((flat(0) + flat(1) + flat(2)) / 3 - (opaque.data[i * 4]! + opaque.data[i * 4 + 1]! + opaque.data[i * 4 + 2]!) / 3), `pixel ${i}`).toBeLessThanOrEqual(1.5);
      }
      // Dentro da letra o alfa é 255; longe dela, 0.
      expect(clear.data[(3 * 30 + 3) * 4 + 3]).toBe(255);
      expect(clear.data[(19 * 30 + 29) * 4 + 3]).toBe(0);
    }
  });
});

describe('raster: andar a vista em múltiplos do zoom só desloca o raster', () => {
  // O palco guarda o raster pela translação reduzida ao resto do zoom e o desloca (fontCache.textRasterOf): isso só vale se o raster não mudar de conteúdo.
  const modes: TextRenderingMode[] = ['standard', 'advanced', 'device', 'bitmap'];
  for (const mode of modes) {
    it(`${mode}: zoom 4, translação 0,3 + 4 × k é a de 0,3 deslocada em 4 × k pixels`, () => {
      const f = field(mode);
      const base = raster(f, 4, 0.3, 0.7);
      const moved = raster(f, 4, 0.3 + 4 * 25, 0.7 - 4 * 3);
      expect(moved.width).toBe(base.width);
      expect(moved.height).toBe(base.height);
      expect(moved.x).toBe(base.x + 100);
      expect(moved.y).toBe(base.y - 12);
      expect(Array.from(moved.coverage)).toEqual(Array.from(base.coverage));
      expect(Array.from(moved.ink)).toEqual(Array.from(base.ink));
    });
  }
});
