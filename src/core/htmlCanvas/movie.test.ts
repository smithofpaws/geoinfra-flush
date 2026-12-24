// Os dados da página do Export HTML Canvas: as grades de arredondamento e a leitura que confere a versão e a forma.
import { describe, expect, it } from 'vitest';
import { IDENTITY } from '../affine';
import { fromCoord, fromHtmlMatrix, HTML_MOVIE_VERSION, readHtmlMovie, toCoord, toHtmlMatrix, type HtmlMovie, type HtmlSlides } from './movie';

/** O menor filme válido: uma cena de um quadro com uma forma de um segmento, uma pintura e um grupo. */
export const tinyMovie = (): HtmlMovie => ({
  v: HTML_MOVIE_VERSION,
  width: 550,
  height: 400,
  frameRate: 24,
  background: '#ffffff',
  fit: true,
  paths: [[1, 0, 0, 10000, 0]],
  paints: [{ fill: { color: '#ff0000' } }],
  shapes: [{ p: 0, s: [0, 1, 0] }],
  tweens: [],
  texts: [],
  elements: [{ k: 'g', c: 0 }],
  contents: [{ s: 0, e: [] }],
  symbols: [],
  scenes: [{ name: 'Scene 1', roles: [-1], drawn: [1], frames: [0] }],
  frames: [{ l: [1] }],
  bitmaps: [],
  fonts: { mapping: [], defaultFont: '_sans', defaultStyle: '', faces: [], embedded: [] },
});

describe('readHtmlMovie', () => {
  it('readHtmlMovie recusa outra versão, dados sem v e índices fora das tabelas', () => {
    expect(readHtmlMovie(tinyMovie())).toEqual({ ok: true, movie: tinyMovie() });
    // Versão: outra, ausente, e o que nem é objeto.
    const other = readHtmlMovie({ ...tinyMovie(), v: HTML_MOVIE_VERSION + 1 });
    expect(other.ok).toBe(false);
    expect(!other.ok && other.message).toContain('version');
    const { v: _v, ...noVersion } = tinyMovie();
    expect(readHtmlMovie(noVersion).ok).toBe(false);
    expect(readHtmlMovie(null).ok).toBe(false);
    expect(readHtmlMovie([]).ok).toBe(false);
    expect(readHtmlMovie('x').ok).toBe(false);
    // Índices fora das tabelas, um de cada tipo.
    const bad = (patch: Partial<Record<keyof HtmlMovie, unknown>>): boolean => readHtmlMovie({ ...tinyMovie(), ...patch }).ok;
    expect(bad({ shapes: [{ p: 3, s: [0, 1, 0] }] })).toBe(false); // caminho que não existe
    expect(bad({ shapes: [{ p: 0, s: [0, 2, 0] }] })).toBe(false); // pintura que não existe
    expect(bad({ shapes: [{ p: 0, s: [0, 1] }] })).toBe(false); // faltam os lados de uma aresta
    expect(bad({ contents: [{ s: 4, e: [] }] })).toBe(false);
    expect(bad({ contents: [{ s: 0, e: [9] }] })).toBe(false);
    expect(bad({ elements: [{ k: 'g', c: 5 }] })).toBe(false);
    expect(bad({ elements: [{ k: 'b', b: 0 }] })).toBe(false); // bitmap que não existe
    expect(bad({ elements: [{ k: 'i', id: 's', r: { type: 'movieClip' }, t: 0 }] })).toBe(false); // símbolo que não existe
    expect(bad({ elements: [{ k: 'i', id: 's', r: { type: 'graphic' } }] })).toBe(false); // nem conteúdo nem símbolo
    expect(bad({ elements: [{ k: 'g', c: 0 }], contents: [{ s: 0, e: [0] }] })).toBe(false); // um grupo que se contém
    expect(bad({ frames: [{ l: [2] }] })).toBe(false); // conteúdo que não existe
    expect(bad({ frames: [{ l: [-1] }] })).toBe(false); // tween que não existe
    expect(bad({ frames: [{ l: [1, 1] }] })).toBe(false); // linhas demais para a cena
    expect(bad({ scenes: [{ name: 'S', roles: [-1], drawn: [1], frames: [4] }] })).toBe(false);
    expect(bad({ scenes: [{ name: 'S', roles: [3], drawn: [1], frames: [0] }] })).toBe(false); // máscara que não é linha
    expect(bad({ scenes: [] })).toBe(false);
    expect(bad({ paths: [[1, 0, 0, 1.5, 0]] })).toBe(false); // coordenada fora da grade inteira
    expect(bad({ paths: [[7, 0]] })).toBe(false);
    expect(bad({ paints: [{}] })).toBe(false);
    expect(bad({ tweens: [{ f: [[0, 7]], s: 0 }] })).toBe(false);
    expect(bad({ symbols: [{ id: 's', frames: [0, 5], births: [{}, {}] }] })).toBe(false);
    expect(bad({ symbols: [{ id: 's', frames: [0, -1], births: [{}] }] })).toBe(false);
    expect(bad({ symbols: [{ id: 's', frames: [0, -1], births: [{}, {}] }] })).toBe(true);
    expect(bad({ width: 0 })).toBe(false);
    expect(bad({ frameRate: -1 })).toBe(false);
    expect(bad({ fonts: null })).toBe(false);
  });
});

/** Uma apresentação de três telas (a raiz, uma mãe e uma filha) sobre o filme mínimo: uma timeline por tela, a parada na filha e o número ligado. */
export const slidesMovie = (over: Partial<HtmlSlides> = {}): HtmlMovie => ({
  ...tinyMovie(),
  scenes: ['presentation', 'slide1', 'slide1a'].map((name) => ({ name, roles: [-1], drawn: [1], frames: [0] })),
  slides: {
    screens: [
      { name: 'presentation', parent: -1, scene: 0, m: [1, 0, 0, 1, 275, 180] },
      { name: 'slide1', parent: 0, scene: 1, m: [1, 0, 0, 1, -25.05, 40] },
      { name: 'slide1a', parent: 1, scene: 2, m: [1, 0, 0, 1, 0.1 + 0.2, 0] },
    ],
    stops: [{ s: 2, shown: [0, 1, 2] }],
    number: true,
    ...over,
  },
});

describe('readHtmlMovie com apresentação', () => {
  it('readHtmlMovie lê os slides e recusa a versão 1 e a 2', () => {
    expect(HTML_MOVIE_VERSION).toBe(4);
    const read = readHtmlMovie(slidesMovie());
    expect(read.ok).toBe(true);
    expect(read.ok && read.movie.slides).toEqual(slidesMovie().slides);
    // O dado de uma página da versão anterior não passa (a página leva o player do mesmo build).
    const old = readHtmlMovie({ ...slidesMovie(), v: 1 });
    expect(old.ok).toBe(false);
    expect(!old.ok && old.message).toContain('version 1');
    // A versão 2 (sem a parada do começo) também não passa: a página sempre leva o player do mesmo build.
    const second = readHtmlMovie({ ...slidesMovie(), v: 2 });
    expect(second.ok).toBe(false);
    expect(!second.ok && second.message).toContain('version 2');
    // Sem slides continua sendo um filme comum.
    expect(readHtmlMovie(tinyMovie()).ok).toBe(true);
  });

  it('readHtmlMovie lê a parada do começo e recusa a que fica fora das paradas', () => {
    const base = slidesMovie().slides!;
    const stops = [{ s: 1, shown: [0, 1] }, { s: 2, shown: [0, 1, 2] }];
    const read = (start: unknown) => readHtmlMovie({ ...slidesMovie(), slides: { ...base, stops, start } });
    // Ausente vale a primeira parada; as que existem passam.
    expect(readHtmlMovie({ ...slidesMovie(), slides: { ...base, stops } }).ok).toBe(true);
    for (const ok of [0, 1]) {
      const r = read(ok);
      expect(r.ok && r.movie.slides!.start).toBe(ok);
    }
    // Fora das paradas, negativa, fracionária ou de outro tipo: recusada.
    for (const bad of [2, -1, 1.5, '1', null, Number.NaN]) {
      const r = read(bad);
      expect(r.ok, String(bad)).toBe(false);
      expect(!r.ok && r.message).toBe('Slide start is not valid.');
    }
  });

  it('as matrizes das telas voltam bit a bit pelo JSON', () => {
    const back = JSON.parse(JSON.stringify(slidesMovie())) as HtmlMovie;
    expect(back.slides!.screens[2]!.m[4]).toBe(0.1 + 0.2);
    expect(readHtmlMovie(back).ok).toBe(true);
  });

  it('readHtmlMovie recusa slides com índice fora, mãe depois da filha ou parada sem a tela', () => {
    const base = slidesMovie().slides!;
    const bad = (slides: unknown): string | null => {
      const r = readHtmlMovie({ ...slidesMovie(), slides });
      return r.ok ? null : r.message;
    };
    const screen = (i: number, over: object) => ({ ...base.screens[i]!, ...over });
    expect(bad({ ...base, screens: [] })).toContain('no screens');
    expect(bad({ ...base, screens: [screen(0, { parent: 0 }), base.screens[1], base.screens[2]] })).toBe('Slide screen 0 is not valid.'); // a raiz sem mãe
    expect(bad({ ...base, screens: [base.screens[0], screen(1, { parent: -1 }), base.screens[2]] })).toBe('Slide screen 1 is not valid.'); // outra raiz
    expect(bad({ ...base, screens: [base.screens[0], screen(1, { parent: 2 }), base.screens[2]] })).toBe('Slide screen 1 is not valid.'); // mãe depois da filha
    expect(bad({ ...base, screens: [base.screens[0], screen(1, { parent: 1 }), base.screens[2]] })).toBe('Slide screen 1 is not valid.'); // mãe de si mesma
    expect(bad({ ...base, screens: [base.screens[0], base.screens[1], screen(2, { scene: 3 })] })).toBe('Slide screen 2 is not valid.'); // timeline que não existe
    expect(bad({ ...base, screens: [base.screens[0], base.screens[1], screen(2, { m: [1, 0, 0, 1, 0] })] })).toBe('Slide screen 2 is not valid.');
    expect(bad({ ...base, screens: [base.screens[0], base.screens[1], screen(2, { m: [1, 0, 0, 1, Number.NaN, 0] })] })).toBe('Slide screen 2 is not valid.');
    expect(bad({ ...base, screens: [base.screens[0], base.screens[1], screen(2, { name: 5 })] })).toBe('Slide screen 2 is not valid.');
    expect(bad({ ...base, stops: [] })).toContain('no stops');
    expect(bad({ ...base, stops: [{ s: 3, shown: [0, 3] }] })).toBe('Slide stop 0 is not valid.'); // tela que não existe
    expect(bad({ ...base, stops: [{ s: 2, shown: [0, 1] }] })).toBe('Slide stop 0 is not valid.'); // a parada fora do que aparece
    expect(bad({ ...base, stops: [{ s: 2, shown: [0, 2, 1] }] })).toBe('Slide stop 0 is not valid.'); // fora de ordem
    expect(bad({ ...base, stops: [{ s: 2, shown: [0, 2, 2] }] })).toBe('Slide stop 0 is not valid.'); // repetida
    expect(bad({ ...base, stops: [{ s: 2, shown: [-1, 2] }] })).toBe('Slide stop 0 is not valid.');
    expect(bad({ ...base, stops: [{ s: 2 }] })).toBe('Slide stop 0 is not valid.');
    expect(bad({ ...base, number: 1 })).toBe('The slide data is not valid.');
    expect(bad(null)).toBe('The slide data is not valid.');
    expect(bad([])).toBe('The slide data is not valid.');
    expect(bad({ ...base, screens: 'x' })).toBe('The slide data is not valid.');
  });
});

describe('caminhos exatos do Shape Tween', () => {
  /** O filme mínimo com mais um caminho (o índice 1), sem forma que o use: só a leitura do caminho é conferida. */
  const withPath = (path: unknown[]): boolean => readHtmlMovie({ ...tinyMovie(), paths: [[1, 0, 0, 10000, 0], path] }).ok;

  it('as operações 3 e 4 levam números finitos em px (reta e curva); as de grade (1 e 2) seguem pedindo inteiros', () => {
    expect(withPath([3, 69.92865636147442, 215.6837098692033, 96.23775267538645, 200.55172413793105])).toBe(true);
    expect(withPath([4, 1.5, 2.5, 3.25, 4.75, 5.125, 6.0625, 0])).toBe(true);
    // Um laço do Shape Tween: várias arestas exatas e o fim do laço.
    expect(withPath([3, 0.1, 0.2, 0.3, 0.4, 4, 0.3, 0.4, 0.5, 0.6, 0.7, 0.2, 0])).toBe(true);
    // Truncada, com número que não é finito ou que não é número, e o que nem é operação.
    expect(withPath([3, 0.5, 1, 2])).toBe(false);
    expect(withPath([4, 0.5, 1, 2, 3, 4])).toBe(false);
    expect(withPath([3, 0.5, 1, Number.NaN, 2])).toBe(false);
    expect(withPath([3, 0.5, 1, Number.POSITIVE_INFINITY, 2])).toBe(false);
    expect(withPath([3, 0.5, 1, '2', 2])).toBe(false);
    expect(withPath([5, 0, 0])).toBe(false);
    expect(withPath([1.5, 0, 0, 1, 1])).toBe(false);
    // A grade continua inteira: a coordenada fora dela é recusada nas operações 1 e 2.
    expect(withPath([1, 0, 0, 1.5, 0])).toBe(false);
    expect(withPath([2, 0, 0, 1, 1, 2, 2.5])).toBe(false);
    expect(withPath([2, 0, 0, 1, 1, 2, 2])).toBe(true);
  });

  it('um número exato volta bit a bit pelo JSON da página (a vírgula decimal mais curta que devolve o mesmo double)', () => {
    const values = [69.92865636147442, 215.6837098692033, 0.1 + 0.2, 1 / 3, -544.0000000000001, 123456.78901234567, 5e-7];
    const path = [3, values[0]!, values[1]!, values[2]!, values[3]!, 4, values[4]!, values[5]!, values[6]!, 1, 2, 3, 4];
    const back = (JSON.parse(JSON.stringify({ ...tinyMovie(), paths: [path] })) as HtmlMovie).paths[0]!;
    expect(back).toEqual(path);
  });
});

describe('as grades', () => {
  it('números: grade de twips e 16.16 voltam exatas; fora da grade, até 0,0005 px e 1/131072', () => {
    // Todo múltiplo de 1/20 px (os twips) volta exato.
    for (let twips = -40000; twips <= 40000; twips += 7) expect(fromCoord(toCoord(twips / 20))).toBe(twips / 20);
    // Todo múltiplo de 1/65536 volta exato.
    for (let n = -200000; n <= 200000; n += 997) {
      const m = fromHtmlMatrix(toHtmlMatrix({ a: n / 65536, b: -n / 65536, c: (n * 3) / 65536, d: 1 + n / 65536, tx: n / 20, ty: -n / 20 }));
      expect(m).toEqual({ a: n / 65536, b: -n / 65536, c: (n * 3) / 65536, d: 1 + n / 65536, tx: n / 20, ty: -n / 20 });
    }
    // Fora da grade, o erro é meia unidade no máximo.
    for (const px of [0.1234567, -33.3333333, 1e3 / 7, 0.0004, 549.99999]) expect(Math.abs(fromCoord(toCoord(px)) - px)).toBeLessThanOrEqual(0.0005 + 1e-12);
    for (const v of [0.3333333, -0.7071067, 1.4142135, 0.00001]) {
      const back = fromHtmlMatrix(toHtmlMatrix({ ...IDENTITY, a: v, d: v }));
      expect(Math.abs(back.a - v)).toBeLessThanOrEqual(1 / 131072 + 1e-15);
      expect(Math.abs(back.d - v)).toBeLessThanOrEqual(1 / 131072 + 1e-15);
    }
    // Os números da matriz são inteiros (vão no JSON sem decimais).
    expect(toHtmlMatrix({ a: 1, b: 0, c: 0, d: 1, tx: 12.5, ty: -3 })).toEqual([65536, 0, 0, 65536, 12500, -3000]);
  });
});

describe('pintura com bitmap', () => {
  it('recusa pintura com bitmap fora da tabela ou com matriz que não é de seis números', () => {
    const bitmaps = [{ id: 'media-1', w: 4, h: 3, smooth: false, uri: '' }];
    const withPaint = (bitmap: unknown) => readHtmlMovie({ ...tinyMovie(), bitmaps, paints: [{ fill: { color: '#00000000', bitmap } }] });
    expect(withPaint({ b: 0, m: [1, 0, 0, 1, 0.5, 0] }).ok).toBe(true);
    expect(withPaint({ b: 1, m: [1, 0, 0, 1, 0, 0] }).ok).toBe(false);
    expect(withPaint({ b: 0, m: [1, 0, 0, 1, 0] }).ok).toBe(false);
    expect(withPaint({ b: 0, m: [1, 0, 0, 1, 0, 'x'] }).ok).toBe(false);
  });
});
