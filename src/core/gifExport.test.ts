import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { IDENTITY } from './affine';
import { createDocument } from './document';
import { FACTORY_GIF_OPTIONS } from './exportDialog';
import { exportPixels } from './exportImage';
import { composeGifFrames, readGif } from './gif';
import { changedBox, chooseGifColors, emptyAnimatedGif, encodeAnimatedGif, encodeAnimatedGifSteps, exportGif, gifAreas, gifColorTable, gifFrameDelay, gifLoopValue, gifMovieOf, gifStepsTotal, GIF_PROGRESS_TITLE, type GifEncodeResult, type GifExportDeps, type GifMovie } from './gifExport';
import { gifSceneOf } from './gifScenario';
import type { RgbaImage } from './png';
import { quantizeWebPalette, WEB_PALETTE, webIndexOf } from './png';
import { screensDocument } from './screensScenario';
import { slideMovieOf, slideMovieStopAt } from './slideMovie';

const W = 6;
const H = 4;
const movieOf = (over: Partial<GifMovie> = {}): GifMovie => ({
  width: W, height: H, plan: { width: W, height: H, matrix: IDENTITY, pixel: 1 }, frameCount: 3, delay: 4, loop: 0, background: '#ffffff',
  colors: 'standard', transparent: false, interlace: false, ...over,
});
/** Imagem opaca W x H com a cor de cada pixel dada por `fn(x, y)` ([r, g, b]). */
const image = (fn: (x: number, y: number) => readonly [number, number, number], w = W, h = H): RgbaImage => {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([...fn(x, y), 255], (y * w + x) * 4);
  return { width: w, height: h, data };
};
const WHITE = [255, 255, 255] as const;
const RED = [255, 0, 0] as const;
const BLUE = [0, 0, 255] as const;
const BLACK = [0, 0, 0] as const;
const GREEN = [0, 255, 0] as const;
/** Um quadrado de 2 x 2 colorido em (cx, 1) sobre branco. */
const square = (cx: number, color: readonly [number, number, number]) => image((x, y) => (x >= cx && x < cx + 2 && y >= 1 && y < 3 ? color : WHITE));
const read = (movie: GifMovie, frames: (k: number) => RgbaImage) => readGif(encodeAnimatedGif(movie, frames).bytes);

describe('gifFrameDelay e gifLoopValue', () => {
  it('gifFrameDelay: 24 → 4, 30 → 3, 7 → 14, 12 → 8, 120 → 0, preso a 65535', () => {
    expect([24, 30, 7, 12, 120].map(gifFrameDelay)).toEqual([4, 3, 14, 8, 0]);
    expect(gifFrameDelay(0.001)).toBe(65535);
    expect(gifFrameDelay(0)).toBe(4);
  });
  it('gifLoopValue: 0 → 0, 1 → null, 3 → 2', () => {
    expect([0, 1, 2, 3, 30000].map(gifLoopValue)).toEqual([0, null, 1, 2, 29999]);
  });
});

describe('gifMovieOf', () => {
  it('tamanho pelo exportPixels, frameCount mínimo 1, plano Full, atraso pelo fps do documento e repetições', () => {
    const doc = createDocument('x');
    const one = gifMovieOf(doc, FACTORY_GIF_OPTIONS);
    expect([one.width, one.height, one.frameCount, one.delay, one.loop, one.colors, one.background]).toEqual([550, 400, 1, 4, 0, 'standard', '#ffffff']);
    expect(one.plan.matrix.a).toBe(1);
    const big = gifMovieOf(doc, { ...FACTORY_GIF_OPTIONS, resolution: 144, animation: 3, colors: 16, transparent: true, interlace: true });
    expect([big.width, big.height, big.plan.width, big.plan.matrix.a, big.loop, big.colors, big.transparent, big.interlace]).toEqual([1100, 800, 1100, 2, 2, 16, true, true]);
    expect(big.width).toBe(exportPixels(550, 144));
    const anim = gifSceneOf({ steps: [['rect', [20, 100, 80, 160], '#3366cc', '#000000', 1], ['frames', 5]], frameRate: 30 });
    const m = gifMovieOf(anim, FACTORY_GIF_OPTIONS);
    expect([m.frameCount, m.delay]).toEqual([5, 3]);
  });
  it('gifMovieOf conta os quadros de todas as cenas', () => {
    const base = gifSceneOf({ steps: [['rect', [20, 100, 80, 160], '#3366cc', '#000000', 1], ['frames', 5]], frameRate: 2 });
    const t = base.timelines[0]!;
    const three = { ...base, timelines: [t, { ...t, name: 'Scene 2' }, { ...t, name: 'Scene 3' }] };
    expect(gifMovieOf(three, FACTORY_GIF_OPTIONS).frameCount).toBe(15);
    expect(gifMovieOf(three, FACTORY_GIF_OPTIONS).delay).toBe(50);
    // O plano e o tamanho continuam os do documento.
    expect([gifMovieOf(three, FACTORY_GIF_OPTIONS).width, gifMovieOf(three, FACTORY_GIF_OPTIONS).height]).toEqual([550, 400]);
  });
  it('gifAreas: as duas áreas iguais ao documento', () => {
    expect(gifAreas(createDocument('x'))).toEqual({ full: { w: 550, h: 400 }, minimum: { w: 550, h: 400 } });
  });
});

describe('encodeAnimatedGif: quadros', () => {
  it('quadro 1 inteiro; os seguintes na caixa dos índices que mudaram, descarte 1, os sem mudança com o índice transparente', () => {
    const frames = [square(0, RED), square(1, RED), square(1, BLUE)];
    const g = read(movieOf(), (k) => frames[k]!);
    expect(g.frames).toHaveLength(3);
    expect(g.frames.map((f) => [f.left, f.top, f.width, f.height, f.delay, f.disposal, f.transparentIndex])).toEqual([
      [0, 0, W, H, 4, 1, 216],
      [0, 1, 3, 2, 4, 1, 216],
      [1, 1, 2, 2, 4, 1, 216],
    ]);
    // Quadro 2: o quadrado foi de x 0-1 para x 1-2: a coluna 1 não mudou (vermelho nos dois) e vira transparente.
    const second = g.frames[1]!.indices;
    expect(second[1]).toBe(216);
    expect(second[4]).toBe(216);
    const composed = composeGifFrames(g);
    const expected = [square(0, RED), square(1, RED), square(1, BLUE)];
    composed.forEach((c, k) => {
      for (let i = 0; i < W * H; i++) expect(Array.from(c.data.subarray(i * 4, i * 4 + 3))).toEqual(Array.from(expected[k]!.data.subarray(i * 4, i * 4 + 3)));
    });
    expect(g.version).toBe('GIF89a');
    expect(g.loop).toBe(0);
    expect(g.backgroundIndex).toBe(215);
  });

  it('quadros seguidos iguais juntam com os atrasos somados', () => {
    const frames = [square(0, RED), square(0, RED), square(0, RED), square(2, RED), square(2, RED)];
    const r = encodeAnimatedGif(movieOf({ frameCount: 5, delay: 3 }), (k) => frames[k]!);
    const g = readGif(r.bytes);
    expect(g.frames.map((f) => f.delay)).toEqual([9, 6]);
    expect(r.runs).toEqual([{ first: 0, count: 3 }, { first: 3, count: 2 }]);
  });

  it('acima de 65535 o quadro fecha ali e um quadro 1 x 1 transparente em (0, 0) leva o resto', () => {
    const n = 70000;
    const r = encodeAnimatedGif(movieOf({ frameCount: 1, delay: 1 }), () => square(0, RED));
    expect(readGif(r.bytes).frames.map((f) => f.delay)).toEqual([1]);
    const movie = movieOf({ frameCount: 3, delay: 30000 });
    const same = readGif(encodeAnimatedGif(movie, () => square(0, RED)).bytes);
    expect(same.frames.map((f) => [f.width, f.height, f.left, f.top, f.delay, f.transparentIndex])).toEqual([
      [W, H, 0, 0, 65535, 216],
      [1, 1, 0, 0, 24465, 216],
    ]);
    expect(Array.from(same.frames[1]!.indices)).toEqual([216]);
    expect(n).toBeGreaterThan(65535);
    // Com Transparent a imagem se repete (o descarte 2 apagaria a anterior).
    const t = readGif(encodeAnimatedGif({ ...movie, transparent: true }, () => square(0, RED)).bytes);
    expect(t.frames.map((f) => [f.width, f.height, f.delay, f.disposal])).toEqual([[W, H, 65535, 2], [W, H, 24465, 2]]);
  });

  it('documento de um quadro: um quadro, NETSCAPE e o atraso', () => {
    const g = read(movieOf({ frameCount: 1 }), () => square(0, RED));
    expect(g.frames).toHaveLength(1);
    expect([g.loop, g.frames[0]!.delay, g.frames[0]!.left, g.frames[0]!.width]).toEqual([0, 4, 0, W]);
  });

  it('Animation 1 sai sem a extensão NETSCAPE e N repete N − 1 vezes', () => {
    expect(read(movieOf({ loop: gifLoopValue(1) }), (k) => square(k, RED)).loop).toBeNull();
    expect(read(movieOf({ loop: gifLoopValue(3) }), (k) => square(k, RED)).loop).toBe(2);
  });

  it('runs: o primeiro quadro e quantos cada quadro do GIF junta', () => {
    const frames = [square(0, RED), square(1, RED), square(1, RED)];
    expect(encodeAnimatedGif(movieOf(), (k) => frames[k]!).runs).toEqual([{ first: 0, count: 1 }, { first: 1, count: 2 }]);
  });

  it('frameAt: uma chamada por quadro com Standard e duas com N colors; tamanho errado é erro', () => {
    const calls: number[] = [];
    const frame = (k: number) => {
      calls.push(k);
      return square(k % 3, RED);
    };
    encodeAnimatedGif(movieOf(), frame);
    expect(calls).toEqual([0, 1, 2]);
    calls.length = 0;
    encodeAnimatedGif(movieOf({ colors: 16 }), frame);
    expect(calls).toEqual([0, 1, 2, 0, 1, 2]);
    expect(() => encodeAnimatedGif(movieOf(), () => image(() => WHITE, 3, 3))).toThrow(/esperado 6x4/);
  });
});

describe('encodeAnimatedGif: Transparent, Interlace, Dither, Smooth', () => {
  const frames = [square(0, RED), square(1, BLUE), square(2, GREEN)];
  const draw = (k: number) => frames[k]!;

  it('Transparent: todos inteiros com os próprios índices, descarte 2, fundo = transparente', () => {
    const g = read(movieOf({ transparent: true }), draw);
    expect(g.frames.map((f) => [f.left, f.top, f.width, f.height, f.disposal, f.transparentIndex])).toEqual([[0, 0, W, H, 2, 216], [0, 0, W, H, 2, 216], [0, 0, W, H, 2, 216]]);
    expect(g.backgroundIndex).toBe(216);
    // Nenhum pixel transparente com Standard; os quadros compostos são os mesmos do sem Transparent.
    for (const f of g.frames) expect(f.indices.includes(216)).toBe(false);
    const plain = composeGifFrames(read(movieOf(), draw));
    composeGifFrames(g).forEach((c, k) => expect(Array.from(c.data)).toEqual(Array.from(plain[k]!.data)));
  });

  it('Transparent com quadros iguais também junta', () => {
    const g = read(movieOf({ transparent: true }), () => square(0, RED));
    expect(g.frames).toHaveLength(1);
    expect(g.frames[0]!.delay).toBe(12);
  });

  it('Interlace marca todos os quadros e os pixels continuam os mesmos', () => {
    const a = read(movieOf({ interlace: true }), draw);
    const b = read(movieOf(), draw);
    expect(a.frames.every((f) => f.interlace)).toBe(true);
    expect(b.frames.some((f) => f.interlace)).toBe(false);
    a.frames.forEach((f, i) => expect(Array.from(f.indices)).toEqual(Array.from(b.frames[i]!.indices)));
  });

  it('Dither e Smooth não mudam os bytes (não estão no filme)', () => {
    const doc = createDocument('x');
    const a = gifMovieOf(doc, FACTORY_GIF_OPTIONS);
    const b = gifMovieOf(doc, { ...FACTORY_GIF_OPTIONS, dither: true, smooth: false });
    expect(b).toEqual(a);
  });

  it('índice de fundo pela lut sem Transparent: a cor de fundo do documento', () => {
    expect(read(movieOf({ background: '#336699' }), draw).backgroundIndex).toBe(1 + 6 * 2 + 36 * 3);
    expect(read(movieOf({ background: '#000000' }), draw).backgroundIndex).toBe(0);
  });
});

describe('gifColorTable', () => {
  it('Standard: 256 entradas, 216 transparente e branco, preto depois; lut identidade', () => {
    const t = gifColorTable('standard', null);
    expect([t.size, t.transparentIndex, t.palette.length]).toEqual([256, 216, 768]);
    expect(Array.from(t.palette.subarray(0, 6))).toEqual([0, 0, 0, 51, 0, 0]);
    expect(Array.from(t.palette.subarray(215 * 3, 217 * 3))).toEqual([255, 255, 255, 255, 255, 255]);
    expect(Array.from(t.palette.subarray(217 * 3))).toEqual(new Array(39 * 3).fill(0));
    expect(Array.from(t.lut)).toEqual(Array.from({ length: 216 }, (_, i) => i));
  });
  it('N colors: potência de 2 que cabe k + 1, entrada k branca e transparente, preto de enchimento depois', () => {
    for (const [k, size] of [[1, 2], [2, 4], [3, 4], [4, 8], [7, 8], [8, 16], [15, 16], [60, 64], [200, 256]] as const) {
      const chosen = Array.from({ length: k }, (_, i) => 215 - i);
      const t = gifColorTable(256, chosen);
      expect([t.size, t.transparentIndex]).toEqual([size, k]);
      expect(Array.from(t.palette.subarray(k * 3, k * 3 + 3))).toEqual([255, 255, 255]);
      expect(Array.from(t.palette.subarray((k + 1) * 3))).toEqual(new Array((size - k - 1) * 3).fill(0));
      expect(Array.from(t.palette.subarray(0, 3))).toEqual([255, 255, 255]);
    }
  });
  it('N colors: a entrada mais perto com desempate pelo menor índice; o preto de enchimento atrai o preto', () => {
    // Escolhidas: branco (215) e vermelho (5). k = 2, tabela de 4: 0 branco, 1 vermelho, 2 preto (vira branco transparente), 3 preto.
    const t = gifColorTable(4, [215, 5]);
    expect(t.size).toBe(4);
    expect(t.lut[215]).toBe(0);
    expect(t.lut[5]).toBe(1);
    // O preto está mais perto do preto de enchimento (entrada 2, a transparente) do que do vermelho.
    expect(t.lut[0]).toBe(2);
    // Um azul escuro (0,0,102): mais perto do preto de enchimento que do vermelho.
    expect(t.lut[2 * 36]).toBe(2);
    // Cinza escuro (102,102,102) está mais perto do preto de enchimento; cinza claro (153,153,153), do branco.
    expect(t.lut[2 + 6 * 2 + 36 * 2]).toBe(2);
    expect(t.lut[3 + 6 * 3 + 36 * 3]).toBe(0);
    expect(Array.from(t.palette.subarray(0, 6))).toEqual([255, 255, 255, 255, 0, 0]);
    // O preto web escolhido (índice 0) ganha do enchimento pelo menor índice.
    const withBlack = gifColorTable(4, [215, 0]);
    expect(withBlack.lut[0]).toBe(1);
  });
  it('N colors: cada entrada da paleta é a cor web escolhida', () => {
    const t = gifColorTable(8, [215, 5, 30, 40]);
    [215, 5, 30, 40].forEach((w, i) => expect(Array.from(t.palette.subarray(i * 3, i * 3 + 3))).toEqual(Array.from(WEB_PALETTE.subarray(w * 3, w * 3 + 3))));
  });
});

describe('chooseGifColors', () => {
  const hist = (entries: Record<number, number>): number[] => {
    const h = new Array<number>(216).fill(0);
    for (const [w, n] of Object.entries(entries)) h[Number(w)] = n;
    return h;
  };
  it('presentes ≤ N − 1: todas por contagem, desempate pelo índice web', () => {
    expect(chooseGifColors(hist({ 215: 100, 5: 10, 30: 10, 0: 1 }), 5)).toEqual([215, 5, 30, 0]);
    expect(chooseGifColors(hist({ 215: 100, 5: 10, 30: 10, 0: 1 }), 4)).toEqual([215, 5, 30, 0]);
  });
  it('mais presentes que N − 1: corte na mediana, determinístico, só cores presentes, por contagem das caixas', () => {
    const h = hist({ 215: 1000, 0: 400, 5: 50, 30: 50, 35: 20, 180: 20, 210: 5, 100: 5 });
    const a = chooseGifColors(h, 3);
    expect(a).toEqual(chooseGifColors(h, 3));
    expect(a).toHaveLength(3);
    for (const w of a) expect(h[w]).toBeGreaterThan(0);
    // Cada caixa vira a sua cor mais frequente: o branco domina uma caixa e o preto outra.
    expect(a).toContain(215);
    expect(a).toContain(0);
    expect(a[0]).toBe(215);
    // Com tantas caixas quanto cores presentes todas ficam.
    expect(chooseGifColors(h, 8).slice().sort((x, y) => x - y)).toEqual([0, 5, 30, 35, 100, 180, 210, 215]);
  });
  it('max 1: uma cor só, a mais frequente da caixa única', () => {
    expect(chooseGifColors(hist({ 215: 10, 0: 20, 5: 3 }), 1)).toEqual([0]);
  });
});

describe('encodeAnimatedGif: N colors', () => {
  it('a tabela é a menor potência de 2 que cabe as presentes + 1, o índice transparente é k e o fundo cai na entrada do branco', () => {
    const frames = [square(0, RED), square(1, BLUE)];
    const g = read(movieOf({ colors: 256, frameCount: 2 }), (k) => frames[k]!);
    // Cores presentes: branco, vermelho, azul → k = 3, tabela de 4.
    expect([g.globalTable!.size, g.frames[0]!.transparentIndex, g.backgroundIndex]).toEqual([4, 3, 0]);
    expect(g.globalTable!.colors[0]).toBe('#ffffff');
    expect(g.globalTable!.colors[3]).toBe('#ffffff');
    const composed = composeGifFrames(g);
    expect(Array.from(composed[0]!.data.subarray(0, 4))).toEqual([255, 255, 255, 255]);
  });
  /** Uma linha de cores soltas (branco domina) para forçar mais cores que a tabela. */
  const mixed = (fifth: readonly [number, number, number]) => image((x, y) => (x === 4 ? (y === 0 ? fifth : WHITE) : x >= 1 && x <= 3 && y < 3 ? [WHITE, RED, BLUE, GREEN][x]! : WHITE));
  it('com mais de N − 1 cores o preto vai para o índice transparente (consequência do original)', () => {
    // 4 colors: 3 cores escolhidas + a transparente. Presentes: branco, vermelho, azul, verde e preto.
    const g = read(movieOf({ colors: 4, frameCount: 1 }), () => mixed(BLACK));
    expect(g.globalTable!.size).toBe(4);
    expect(g.globalTable!.colors.slice(0, 3)).not.toContain('#000000');
    const row = Array.from(g.frames[0]!.indices.subarray(0, W));
    // O preto (x = 4) foi para a entrada mais perto, o preto de enchimento = a transparente (3).
    expect(row[4]).toBe(3);
    expect(row[0]).toBe(row[5]);
  });
  it('quadros diferentes que dão os mesmos índices também juntam', () => {
    // Dois quase pretos web diferentes caem os dois na entrada transparente: os índices dos dois quadros são os mesmos.
    const r = encodeAnimatedGif(movieOf({ colors: 4, frameCount: 2 }), (k) => mixed(k === 0 ? BLACK : [51, 51, 0]));
    expect(readGif(r.bytes).frames).toHaveLength(1);
    expect(r.runs).toEqual([{ first: 0, count: 2 }]);
  });
  it('16 colors + Transparent: quadros inteiros, descarte 2, fundo k', () => {
    const frames = [square(0, RED), square(1, BLUE)];
    const g = read(movieOf({ colors: 16, transparent: true, frameCount: 2 }), (k) => frames[k]!);
    expect(g.frames.map((f) => [f.disposal, f.transparentIndex, f.width, f.height])).toEqual([[2, 3, W, H], [2, 3, W, H]]);
    expect(g.backgroundIndex).toBe(3);
  });
});

describe('changedBox', () => {
  it('a caixa dos pixels que mudaram; null se iguais', () => {
    const a = new Uint8Array(12);
    const b = a.slice();
    expect(changedBox(a, b, 4, 3)).toBeNull();
    b[1 * 4 + 2] = 1;
    expect(changedBox(a, b, 4, 3)).toEqual({ left: 2, top: 1, width: 1, height: 1 });
    b[0] = 1;
    b[2 * 4 + 3] = 1;
    expect(changedBox(a, b, 4, 3)).toEqual({ left: 0, top: 0, width: 4, height: 3 });
  });
});

describe('documento e Desfazer', () => {
  it('gifMovieOf e encodeAnimatedGif não mudam o documento (toEqual ao clone) nem as imagens dos quadros e dão os mesmos bytes duas vezes', () => {
    const doc = gifSceneOf({ steps: [['rect', [20, 100, 80, 160], '#3366cc', '#000000', 1], ['keyframe', 2], ['rect', [80, 100, 140, 160], '#3366cc', '#000000', 1], ['frames', 3]], frameRate: 12 });
    const before = structuredClone(doc);
    const options = { ...FACTORY_GIF_OPTIONS, colors: 16 as const };
    const movie = gifMovieOf(doc, options);
    expect(doc).toEqual(before);
    const frames = [0, 1, 2].map((k) => image((x, y) => (x + y + k) % 2 === 0 ? RED : WHITE, movie.width, movie.height));
    const copies = frames.map((f) => ({ ...f, data: f.data.slice() }));
    const small = { ...movie, width: movie.width, height: movie.height, frameCount: 3 };
    const one = encodeAnimatedGif(small, (k) => frames[k]!);
    const two = encodeAnimatedGif(small, (k) => frames[k]!);
    expect(Array.from(one.bytes)).toEqual(Array.from(two.bytes));
    frames.forEach((f, i) => expect(Array.from(f.data)).toEqual(Array.from(copies[i]!.data)));
    expect(doc).toEqual(before);
  });
});

describe('encodeAnimatedGifSteps', () => {
  const frame = (k: number) => square(k % 3, k % 2 === 0 ? RED : BLUE);
  const drain = (g: Generator<number, ReturnType<typeof encodeAnimatedGif>, boolean | undefined>) => {
    const steps: number[] = [];
    for (;;) {
      const r = g.next();
      if (r.done) return { steps, result: r.value };
      steps.push(r.value);
    }
  };

  it('encodeAnimatedGifSteps dá os mesmos bytes do encodeAnimatedGif e cede uma vez por quadro desenhado (duas passadas com N colors)', () => {
    const standard = drain(encodeAnimatedGifSteps(movieOf(), frame));
    expect(standard.steps).toEqual([1, 2, 3]);
    expect(Array.from(standard.result.bytes)).toEqual(Array.from(encodeAnimatedGif(movieOf(), frame).bytes));
    expect(standard.result.runs).toEqual(encodeAnimatedGif(movieOf(), frame).runs);
    const reduced = drain(encodeAnimatedGifSteps(movieOf({ colors: 16 }), frame));
    expect(reduced.steps).toEqual([1, 2, 3, 4, 5, 6]);
    expect(Array.from(reduced.result.bytes)).toEqual(Array.from(encodeAnimatedGif(movieOf({ colors: 16 }), frame).bytes));
  });
});

describe('exportGif e o stop do encodeAnimatedGifSteps', () => {
  const frame = (k: number) => square(k % 3, k % 2 === 0 ? RED : BLUE);
  /** Quatro cores diferentes por quadro: nenhum quadro igual ao anterior (uma imagem por quadro). */
  const distinct = (k: number) => image((x, y) => (x === k % W && y === k % H ? RED : x === (k + 3) % W && y === (k + 1) % H ? BLUE : WHITE));
  const deps = (over: Partial<GifExportDeps> = {}): GifExportDeps => ({ render: frame, gate: () => 'go', progress: () => undefined, ...over });
  const eq = (a: Uint8Array, b: Uint8Array) => expect(Array.from(a)).toEqual(Array.from(b));

  it('gifStepsTotal: um passo por quadro com Standard e dois com N colors (a 1ª passada é o histograma)', () => {
    expect(gifStepsTotal(movieOf({ frameCount: 5 }))).toBe(5);
    expect(gifStepsTotal(movieOf({ frameCount: 5, colors: 16 }))).toBe(10);
  });

  it('GIF_PROGRESS_TITLE é o título da janela do original sem a marca', () => {
    expect(GIF_PROGRESS_TITLE).toBe('Exporting Animated GIF');
  });

  it('exportGif sem parar dá os mesmos bytes do encodeAnimatedGif (Standard, 16 colors, Transparent)', async () => {
    for (const over of [{}, { colors: 16 as const }, { transparent: true }, { colors: 4 as const, transparent: true, interlace: true }]) {
      const movie = movieOf({ frameCount: 7, ...over });
      const done: [number, number][] = [];
      const r = await exportGif(movie, deps({ progress: (d, t) => done.push([d, t]) }));
      const base = encodeAnimatedGif(movie, frame);
      eq(r.bytes, base.bytes);
      expect(r).toMatchObject({ frames: 7, complete: true });
      const total = gifStepsTotal(movie);
      expect(done.map((d) => d[0])).toEqual(Array.from({ length: total }, (_, i) => i + 1));
      expect(done.every((d) => d[1] === total)).toBe(true);
    }
  });

  it('exportGif: Yes no quadro k grava as imagens até k com o trailer', async () => {
    const movie = movieOf({ frameCount: 8 });
    let calls = 0;
    // O gate 'stop' vem antes do passo 4: três quadros prontos.
    const r = await exportGif(movie, deps({ render: distinct, gate: () => (++calls === 4 ? 'stop' : 'go') }));
    expect(r).toMatchObject({ frames: 3, complete: false });
    const shorter = encodeAnimatedGif(movieOf({ frameCount: 3 }), distinct);
    eq(r.bytes, shorter.bytes);
    expect(r.bytes.at(-1)).toBe(0x3b);
    expect(readGif(r.bytes).frames).toHaveLength(3);
  });

  it('exportGif: Yes junta o atraso dos quadros iguais já feitos antes de fechar', async () => {
    const movie = movieOf({ frameCount: 9 });
    // Quadros 0..4 iguais (uma imagem de 5 × 4 centésimos), depois outros: o stop vem com 4 quadros feitos, todos iguais.
    const same = () => square(0, RED);
    let calls = 0;
    const r = await exportGif(movie, deps({ render: same, gate: () => (++calls === 5 ? 'stop' : 'go') }));
    expect(r).toMatchObject({ frames: 4, complete: false });
    const gif = readGif(r.bytes);
    expect(gif.frames.map((f) => f.delay)).toEqual([16]);
    expect(r.bytes.at(-1)).toBe(0x3b);
  });

  it('exportGif: Yes com N colors na 2ª passada fecha com a tabela da 1ª e os quadros feitos', async () => {
    const movie = movieOf({ frameCount: 4, colors: 16 });
    let calls = 0;
    // Passos 1..4 = histograma; 5 e 6 = os dois primeiros quadros; o stop vem antes do passo 7.
    const r = await exportGif(movie, deps({ render: distinct, gate: () => (++calls === 7 ? 'stop' : 'go') }));
    expect(r).toMatchObject({ frames: 2, complete: false });
    const part = readGif(r.bytes);
    expect(part.frames).toHaveLength(2);
    const whole = readGif(encodeAnimatedGif(movie, distinct).bytes);
    expect(part.globalTable?.colors).toEqual(whole.globalTable?.colors);
    expect(part.trailer).toBe(true);
  });

  it('exportGif: parar na 1ª passada do N colors grava o GIF sem imagem com a tabela dos quadros já olhados', async () => {
    const movie = movieOf({ frameCount: 4, colors: 16 });
    // Os dois primeiros quadros são só vermelhos, os outros só verdes: o stop vem antes do passo 3, e a tabela não pode ter o verde.
    const halves = (k: number) => image(() => (k < 2 ? RED : GREEN));
    let calls = 0;
    const drawn: number[] = [];
    const r = await exportGif(movie, deps({ render: (k) => (drawn.push(k), halves(k)), gate: () => (++calls === 3 ? 'stop' : 'go') }));
    expect(r).toMatchObject({ frames: 0, complete: false });
    expect(drawn).toEqual([0, 1]);
    const seen = new Float64Array(216);
    seen[webIndexOf(255, 0, 0)] = 2 * W * H;
    eq(r.bytes, emptyAnimatedGif(movie, seen));
    const gif = readGif(r.bytes);
    expect(gif.frames).toHaveLength(0);
    expect(gif.trailer).toBe(true);
    expect(gif.globalTable?.colors).toEqual(['#ff0000', '#ffffff']);
  });

  it('exportGif: Yes entre as passadas do N colors dá o começo do GIF inteiro, sem imagem, e o trailer', async () => {
    for (const over of [{ colors: 16 as const }, { colors: 4 as const, transparent: true }, { colors: 64 as const, loop: null }]) {
      const movie = movieOf({ frameCount: 4, ...over });
      let calls = 0;
      // Passos 1..4 = o histograma; o stop vem antes do passo 5, o 1º da 2ª passada.
      const r = await exportGif(movie, deps({ render: distinct, gate: () => (++calls === 5 ? 'stop' : 'go') }));
      expect(r).toMatchObject({ frames: 0, complete: false });
      const whole = encodeAnimatedGif(movie, distinct).bytes;
      // Tudo antes da 1ª imagem é igual ao GIF inteiro; depois vem só o trailer.
      eq(r.bytes.subarray(0, -1), whole.subarray(0, r.bytes.length - 1));
      expect(r.bytes.at(-1)).toBe(0x3b);
      const gif = readGif(r.bytes);
      expect(gif.frames).toHaveLength(0);
      expect(gif.globalTable?.colors).toEqual(readGif(whole).globalTable?.colors);
    }
  });

  it('exportGif: stop antes do 1º passo não desenha nada e grava o GIF sem imagem', async () => {
    const drawn: number[] = [];
    for (const over of [{}, { colors: 16 as const }]) {
      const movie = movieOf(over);
      const r = await exportGif(movie, deps({ render: (k) => (drawn.push(k), frame(k)), gate: () => 'stop' }));
      expect(r).toMatchObject({ frames: 0, complete: false });
      eq(r.bytes, emptyAnimatedGif(movie));
      expect(r.bytes.at(-1)).toBe(0x3b);
      expect(readGif(r.bytes).frames).toHaveLength(0);
    }
    expect(drawn).toEqual([]);
  });

  it('emptyAnimatedGif: Standard com a tabela web, N colors com a tabela do histograma (vazio: 2 entradas), NETSCAPE pela Animation, trailer', () => {
    // Standard: as 216 cores web, #ffffff no 216 e preto até 256; o histograma é ignorado.
    const standard = movieOf();
    const seen = new Float64Array(216);
    seen[webIndexOf(255, 0, 0)] = 9;
    eq(emptyAnimatedGif(standard, seen), emptyAnimatedGif(standard));
    const s = readGif(emptyAnimatedGif(standard));
    expect([s.version, s.width, s.height, s.frames.length, s.trailer, s.loop]).toEqual(['GIF89a', W, H, 0, true, 0]);
    expect(s.globalTable?.size).toBe(256);
    expect(s.globalTable?.colors[webIndexOf(255, 0, 0)]).toBe('#ff0000');
    expect(s.globalTable?.colors[216]).toBe('#ffffff');
    // Fundo: a cor do documento pela tabela; com Transparent, o índice transparente.
    expect(s.backgroundIndex).toBe(webIndexOf(255, 255, 255));
    expect(readGif(emptyAnimatedGif(movieOf({ transparent: true }))).backgroundIndex).toBe(216);
    // N colors com histograma: as cores escolhidas por contagem, a entrada k branca (transparente), o resto preto.
    const reduced = movieOf({ colors: 16 });
    const hist = new Float64Array(216);
    hist[webIndexOf(255, 0, 0)] = 5;
    hist[webIndexOf(0, 0, 255)] = 3;
    const r = readGif(emptyAnimatedGif(reduced, hist));
    expect(r.globalTable?.colors).toEqual(['#ff0000', '#0000ff', '#ffffff', '#000000']);
    expect(r.frames).toHaveLength(0);
    // Sem histograma (ou vazio): a tabela mínima de 2 entradas.
    for (const none of [emptyAnimatedGif(reduced), emptyAnimatedGif(reduced, new Float64Array(216))]) {
      expect(readGif(none).globalTable?.size).toBe(2);
    }
    // Animation: 1 → sem a extensão; 3 → 2 repetições; 0 → para sempre.
    expect([movieOf({ loop: null }), movieOf({ loop: 2 }), movieOf({ loop: 0 })].map((m) => readGif(emptyAnimatedGif(m)).loop)).toEqual([null, 2, 0]);
    expect(emptyAnimatedGif(reduced, hist).at(-1)).toBe(0x3b);
  });

  it('emptyAnimatedGif com o histograma completo é o começo do encodeAnimatedGif seguido do trailer', () => {
    const frames = [0, 1, 2, 3].map(distinct);
    for (const over of [{}, { colors: 16 as const }, { colors: 4 as const, transparent: true, interlace: true }, { colors: 64 as const, loop: null }]) {
      const movie = movieOf({ frameCount: 4, ...over });
      const hist = new Float64Array(216);
      for (const f of frames) for (const w of quantizeWebPalette(f)) hist[w]!++;
      const empty = emptyAnimatedGif(movie, hist);
      const whole = encodeAnimatedGif(movie, (k) => frames[k]!).bytes;
      eq(empty.subarray(0, -1), whole.subarray(0, empty.length - 1));
      expect(empty.at(-1)).toBe(0x3b);
    }
  });

  it('exportGif: gate pendente não desenha o passo seguinte; go depois da pausa continua e o arquivo sai inteiro', async () => {
    const movie = movieOf({ frameCount: 4 });
    const drawn: number[] = [];
    let release!: (v: 'go' | 'stop') => void;
    let calls = 0;
    const done = exportGif(movie, deps({
      render: (k) => (drawn.push(k), frame(k)),
      gate: () => (++calls === 3 ? new Promise<'go' | 'stop'>((r) => (release = r)) : 'go'),
    }));
    await new Promise((r) => setTimeout(r, 20));
    expect(drawn).toEqual([0, 1]);
    release('go');
    const r = await done;
    expect(r.complete).toBe(true);
    eq(r.bytes, encodeAnimatedGif(movie, frame).bytes);
  });

  it('exportGif: stop com a pergunta aberta (gate pendente resolvido em stop) fecha com os quadros feitos', async () => {
    const movie = movieOf({ frameCount: 6 });
    let release!: (v: 'go' | 'stop') => void;
    let calls = 0;
    const done = exportGif(movie, deps({ render: distinct, gate: () => (++calls === 3 ? new Promise<'go' | 'stop'>((r) => (release = r)) : 'go') }));
    await new Promise((r) => setTimeout(r, 10));
    release('stop');
    const r = await done;
    expect(r).toMatchObject({ frames: 2, complete: false });
    eq(r.bytes, encodeAnimatedGif(movieOf({ frameCount: 2 }), distinct).bytes);
  });

  it('exportGif rejeita com o erro do desenho e quadro de outro tamanho é erro', async () => {
    await expect(exportGif(movieOf(), deps({ render: (k) => { if (k === 1) throw new Error('desenho quebrou'); return frame(k); } }))).rejects.toThrow('desenho quebrou');
    await expect(exportGif(movieOf(), deps({ render: () => image(() => WHITE, 3, 3) }))).rejects.toThrow(/esperado/);
  });

  it('encodeAnimatedGifSteps: next(true) depois de um yield fecha o GIF; sem next(true) os bytes são os de sempre', () => {
    const g = encodeAnimatedGifSteps(movieOf({ frameCount: 5 }), distinct);
    expect(g.next().value).toBe(1);
    expect(g.next().value).toBe(2);
    const end = g.next(true);
    expect(end.done).toBe(true);
    const result = end.value as GifEncodeResult;
    eq(result.bytes, encodeAnimatedGif(movieOf({ frameCount: 2 }), distinct).bytes);
    expect(result.runs).toEqual([{ first: 0, count: 1 }, { first: 1, count: 1 }]);
  });

  it('encodeAnimatedGifSteps: next(true) na 1ª passada do N colors devolve o GIF sem imagem (runs vazio) com a tabela do histograma até ali', () => {
    const movie = movieOf({ frameCount: 5, colors: 16 });
    const g = encodeAnimatedGifSteps(movie, distinct);
    g.next();
    g.next();
    const end = g.next(true);
    expect(end.done).toBe(true);
    const result = end.value as GifEncodeResult;
    expect(result.runs).toEqual([]);
    const seen = new Float64Array(216);
    for (const k of [0, 1]) for (const w of quantizeWebPalette(distinct(k))) seen[w]!++;
    eq(result.bytes, emptyAnimatedGif(movie, seen));
  });

  it('exportGif não muda o filme nem as imagens', async () => {
    const movie = movieOf({ frameCount: 3 });
    const before = structuredClone(movie);
    const images = [0, 1, 2].map(frame);
    const copies = images.map((i) => ({ ...i, data: new Uint8Array(i.data) }));
    await exportGif(movie, deps({ render: (k) => images[k]! }));
    expect(movie).toEqual(before);
    images.forEach((im, i) => eq(im.data, copies[i]!.data));
  });
});

describe('um documento comum dá os bytes de antes', () => {
  it('GIF: Standard, 16 colors, Transparent, 7 e 120 fps', () => {
    const doc = createDocument('x');
    const frameOf = (w: number, h: number) => (k: number): RgbaImage => image((x, y) => (x >= k && x < k + 40 && y < 40 ? (k % 3 === 0 ? RED : BLUE) : k > 5 && y > 300 ? GREEN : WHITE), w, h);
    const shaOf = (fps: number, over: Partial<typeof FACTORY_GIF_OPTIONS>) => {
      const base = gifMovieOf({ ...doc, frameRate: fps, width: 100, height: 340 }, { ...FACTORY_GIF_OPTIONS, ...over });
      const movie = { ...base, frameCount: 12 };
      return createHash('sha256').update(encodeAnimatedGif(movie, frameOf(movie.width, movie.height)).bytes).digest('hex').slice(0, 16);
    };
    expect([shaOf(24, {}), shaOf(24, { colors: 16 }), shaOf(24, { transparent: true }), shaOf(7, {}), shaOf(120, {})]).toEqual(['7c0f3426ca29db71', '5e2764a375b5223a', 'b3ae1752c80ed118', '66ff22d3fe59fa37', '555d1b7fc9451a48']);
  });
});

describe('o GIF de uma apresentação', () => {
  const colors = [RED, BLUE, GREEN, BLACK] as const;
  const gifOf = (fps: number, seconds: number, choice: 'standard' | 16, frameOf?: (stop: number) => RgbaImage) => {
    const doc = { ...screensDocument(), frameRate: fps };
    const slides = slideMovieOf(doc, seconds)!;
    const movie = { ...gifMovieOf(doc, { ...FACTORY_GIF_OPTIONS, colors: choice }, slides), width: W, height: H };
    const images = colors.map((c) => image(() => c));
    const result = encodeAnimatedGif(movie, (k) => (frameOf ?? ((s) => images[s]!))(slideMovieStopAt(slides, k)));
    return { movie, result, gif: readGif(result.bytes) };
  };

  it('os atrasos somam paradas × tempo, com a troca no instante certo', () => {
    for (const fps of [24, 12.5, 120]) {
      for (const seconds of [5, 2.3]) {
        for (const choice of ['standard', 16] as const) {
          const { movie, result, gif } = gifOf(fps, seconds, choice);
          expect(movie.frameCount).toBe(Math.round(4 * seconds * fps));
          expect(gif.frames.map((f) => f.delay)).toEqual(Array(4).fill(Math.round(100 * seconds)));
          expect(result.runs.reduce((n, r) => n + r.count, 0)).toBe(movie.frameCount);
        }
      }
    }
  });

  it('um grupo acima de 65535 centésimos vem em mais de uma imagem, sem perder quadro', () => {
    const red = image(() => RED);
    const { movie, result, gif } = gifOf(24, 600, 'standard', () => red);
    expect(gif.frames.map((f) => f.delay)).toEqual([65535, 65535, 65535, 43395]);
    expect(result.runs.reduce((n, r) => n + r.count, 0)).toBe(movie.frameCount);
    expect(result.runs.map((r) => r.first)).toEqual([0, 15728, 31456, 47184]);
  });

  it('acima de 100 fps um quadro sem um centésimo entra no anterior', () => {
    const doc = { ...screensDocument(), frameRate: 240 };
    const slides = slideMovieOf(doc, 0.1)!;
    const movie = { ...gifMovieOf(doc, FACTORY_GIF_OPTIONS, slides), width: W, height: H };
    const result = encodeAnimatedGif(movie, (k) => image(() => colors[k % 4]!));
    expect(readGif(result.bytes).frames.reduce((n, f) => n + f.delay!, 0)).toBe(40);
    expect(result.runs.reduce((n, r) => n + r.count, 0)).toBe(movie.frameCount);
  });

  it('a imagem repetida dá os mesmos bytes que imagens iguais', () => {
    const images = colors.map((c) => image(() => c));
    const same = gifOf(24, 1, 16, (s) => images[s]!).result.bytes;
    const fresh = gifOf(24, 1, 16, (s) => image(() => colors[s]!)).result.bytes;
    expect(same).toEqual(fresh);
  });
});
