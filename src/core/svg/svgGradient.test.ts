// Os gradientes do SVG: as paradas do original (direto até 15, a redução acima), os servidores de pintura por id (href, paradas pela cascata) e a conversão de um gradiente do SVG
// no do original. O oráculo é a norma do SVG: `svgColorAt` abaixo é escrito dela, sem usar o svgGradient.ts, e os testes por atributo o comparam com o `gradientColorAt` do gradiente
// importado.
import v8 from 'node:v8';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { applyMatrix, compose, IDENTITY, invert, rotateAbout, scaleAbout, translation, type Matrix } from '../affine';
import { type Rgba, toColor } from '../color';
import type { Box, Point } from '../geometry';
import { gradientCanvasStops, gradientColorAt, gradientRamp, gradientRatio, MAX_STOPS, REPEAT_SCALE, type Gradient } from '../gradient';
import { attributeOf, parseXml, textOf, type XmlElement } from '../xml';
import {
  averageRampColor,
  reducedStops,
  gradientPeriods,
  paintServerTable,
  SVG_GRADIENT_MATRIX_LIMIT,
  SVG_GRADIENT_PERIOD_LIMIT,
  SVG_GRADIENT_TRANSLATE_LIMIT,
  SVG_STOP_REDUCTION_LIMIT,
  stopReducer,
  svgGradientPaint,
  type PaintServer,
  type SvgGradientDef,
  type SvgGradientUse,
  type SvgStop,
  type SvgTree,
} from './svgGradient';
import type { Viewport } from './svgGeometry';
import { parseStyleSheet, type CssRule } from './svgStyle';

/** O coletor de lixo do V8 (a bandeira liga na hora): só o teste de memória o usa. */
v8.setFlagsFromString('--expose-gc');
const gc = vm.runInNewContext('gc') as () => void;

const rgba = (r: number, g: number, b: number, a = 255): Rgba => ({ r, g, b, a });
const stop = (offset: number, color: Rgba): SvgStop => ({ offset, color });

// ---- O oráculo das paradas: a cor do SVG num offset ----

/** A cor das paradas num offset (norma): antes da primeira e depois da última, a delas; entre duas, a interpolação linear por canal (alfa incluído, sem pré-multiplicar); no offset de duas paradas vale a de depois. */
function stopsAt(stops: readonly SvgStop[], t: number): Rgba {
  let k = -1;
  for (let i = 0; i < stops.length; i++) if (stops[i]!.offset <= t) k = i;
  if (k < 0) return stops[0]!.color;
  if (k === stops.length - 1) return stops[k]!.color;
  const [a, b] = [stops[k]!, stops[k + 1]!];
  const f = (t - a.offset) / (b.offset - a.offset);
  const mix = (x: number, y: number): number => x + (y - x) * f;
  return { r: mix(a.color.r, b.color.r), g: mix(a.color.g, b.color.g), b: mix(a.color.b, b.color.b), a: mix(a.color.a, b.color.a) };
}
const roundedColor = (c: Rgba): Rgba => ({ r: Math.round(c.r), g: Math.round(c.g), b: Math.round(c.b), a: Math.round(c.a) });
/** As 256 amostras T[i] = a cor do SVG em i/255, arredondadas por canal. */
const samples = (stops: readonly SvgStop[]): Rgba[] => Array.from({ length: 256 }, (_, i) => roundedColor(stopsAt(stops, i / 255)));
const channels = (c: Rgba): number[] => [c.r, c.g, c.b, c.a];

/** O gradiente do original (Extend, sem Linear RGB, matriz de identidade) com os ponteiros que `reducedStops` devolveu. */
const refGradient = (out: ReturnType<typeof reducedStops>): Gradient => ({ kind: 'linear', stops: out.stops.map((s) => ({ color: toColor(s.color), position: s.position })), overflow: 'extend', linearRGB: false, matrix: IDENTITY });
/** O maior erro por canal entre a rampa do original dos ponteiros e as amostras. */
function rampError(out: ReturnType<typeof reducedStops>, target: readonly Rgba[]): number {
  const ramp = gradientRamp(refGradient(out));
  let worst = 0;
  for (let i = 0; i < 256; i++) worst = Math.max(worst, ...channels(ramp[i]!).map((v, k) => Math.abs(v - channels(target[i]!)[k]!)));
  return worst;
}

/** Um gerador pseudoaleatório fixo (as listas de paradas dos testes não mudam de uma rodada para outra). */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
const randomStops = (n: number, seed: number, alpha = false): SvgStop[] => {
  const next = seeded(seed);
  const offsets = Array.from({ length: n }, () => next()).sort((a, b) => a - b);
  return offsets.map((offset) => stop(offset, rgba(Math.floor(next() * 256), Math.floor(next() * 256), Math.floor(next() * 256), alpha ? Math.floor(next() * 256) : 255)));
};

describe('reducedStops e stopReducer', () => {
  it('até 15 paradas: posição round(offset × 255) na ordem; acima, a escolha que minimiza o maior erro nas 256 células', () => {
    // Até MAX_STOPS: uma para uma, posição round(offset × 255) com o meio para cima, a ordem e as cores como vieram (o alfa fracionário fica).
    const few = reducedStops([stop(0, rgba(255, 0, 0)), stop(0.5, rgba(0, 255, 0, 127.5)), stop(1, rgba(0, 0, 255))]);
    expect(few).toEqual({ stops: [{ position: 0, color: rgba(255, 0, 0) }, { position: 128, color: rgba(0, 255, 0, 127.5) }, { position: 255, color: rgba(0, 0, 255) }], reduced: false });
    expect(reducedStops([stop(0.2, rgba(1, 2, 3)), stop(0.2, rgba(4, 5, 6)), stop(0.99999, rgba(7, 8, 9))]).stops.map((s) => s.position)).toEqual([51, 51, 255]);
    expect(reducedStops([stop(0.001, rgba(1, 2, 3)), stop(0.002, rgba(4, 5, 6))]).stops.map((s) => s.position)).toEqual([0, 1]);
    // Exatamente MAX_STOPS ainda é direto; o 16º dispara a redução.
    const fifteen = Array.from({ length: MAX_STOPS }, (_, k) => stop(k / 14, rgba(k * 17, 0, 0)));
    expect(reducedStops(fifteen)).toMatchObject({ reduced: false });
    expect(reducedStops(fifteen).stops).toHaveLength(15);
    expect(reducedStops([...fifteen, stop(1, rgba(0, 0, 0))])).toMatchObject({ reduced: true });
    // Acima de 15 paradas: no máximo 15 posições distintas, crescentes, dentro de 0–255, com as cores inteiras da amostra.
    const many = randomStops(40, 7, true);
    const out = reducedStops(many);
    expect(out.reduced).toBe(true);
    expect(out.stops.length).toBeLessThanOrEqual(MAX_STOPS);
    expect(out.stops.length).toBeGreaterThanOrEqual(2);
    out.stops.forEach((s, k) => {
      expect(Number.isInteger(s.position) && s.position >= 0 && s.position <= 255).toBe(true);
      if (k > 0) expect(s.position).toBeGreaterThan(out.stops[k - 1]!.position);
      expect(channels(s.color).every((v) => Number.isInteger(v) && v >= 0 && v <= 255)).toBe(true);
    });
    // Cada parada reproduz a amostra do SVG na posição dela.
    const target = samples(many);
    out.stops.forEach((s) => expect(s.color).toEqual(target[s.position]));
    // O erro que a escolha deixa não é maior que o da uniforme, e é o que o código diz: o menor que se acha numa busca ao acaso (200 conjuntos de 15 posições mais passos de melhora).
    const uniform = reducedStops(many, false);
    expect(uniform.reduced).toBe(true);
    expect(uniform.stops.map((s) => s.position)).toEqual(Array.from({ length: 15 }, (_, k) => Math.round((k * 255) / 14)));
    uniform.stops.forEach((s) => expect(s.color).toEqual(target[s.position]));
    const best = rampError(out, target);
    expect(best).toBeLessThanOrEqual(rampError(uniform, target));
    const next = seeded(99);
    const fromPositions = (positions: readonly number[]) => ({ stops: positions.map((position) => ({ position, color: target[position]! })), reduced: true });
    let searched = Infinity;
    for (let round = 0; round < 200; round++) {
      let positions = [...new Set(Array.from({ length: 15 }, () => Math.floor(next() * 256)))].sort((a, b) => a - b);
      let error = rampError(fromPositions(positions), target);
      for (let step = 0; step < 30; step++) {
        const k = Math.floor(next() * positions.length);
        const moved = [...new Set(positions.map((p, i) => (i === k ? Math.max(0, Math.min(255, p + Math.floor(next() * 21) - 10)) : p)))].sort((a, b) => a - b);
        const e = rampError(fromPositions(moved), target);
        if (e <= error) [positions, error] = [moved, e];
      }
      searched = Math.min(searched, error);
    }
    expect(best).toBeLessThanOrEqual(searched);
    // A mesma entrada dá a mesma saída (determinístico), e a escolha não muda o que recebe.
    const copy = JSON.stringify(many);
    expect(reducedStops(many)).toEqual(out);
    expect(JSON.stringify(many)).toBe(copy);
    // Rampa que uma só cor cobre: uma parada ótima vira duas iguais, em 0 e 255.
    const flat = Array.from({ length: 20 }, (_, k) => stop(k / 19, rgba(10, 20, 30, 200)));
    expect(reducedStops(flat)).toEqual({ stops: [{ position: 0, color: rgba(10, 20, 30, 200) }, { position: 255, color: rgba(10, 20, 30, 200) }], reduced: true });
    // Preto a branco em 20 paradas: a reta cabe em duas paradas (0 e 255); o erro que sobra é o do truncamento da rampa contra o arredondamento da amostra.
    const grey = Array.from({ length: 20 }, (_, k) => stop(k / 19, rgba(Math.round((255 * k) / 19), Math.round((255 * k) / 19), Math.round((255 * k) / 19))));
    const line = reducedStops(grey);
    expect(rampError(line, samples(grey))).toBeLessThanOrEqual(1);
  });

  it('a redução devolve a mesma rampa de um gradiente do original de até 15 ponteiros amostrado em degraus de 1/256', () => {
    // O que o exportSvg grava: um degrau por célula da rampa (dois offsets por célula, a 5 casas), 512 paradas.
    const next = seeded(2026);
    for (const count of [2, 3, 5, 9, 15]) {
      for (let round = 0; round < 4; round++) {
        // Nas duas primeiras voltas as pontas ficam em 0 e 255; nas outras os ponteiros ficam soltos no meio (a rampa antes do 1º e depois do último é uma cor só).
        const positions = new Set<number>(round < 2 ? [0, 255] : []);
        while (positions.size < count) positions.add(Math.floor(next() * 256));
        const sorted = [...positions].sort((a, b) => a - b);
        const g: Gradient = {
          kind: 'linear',
          stops: sorted.map((position) => ({ color: toColor(rgba(Math.floor(next() * 256), Math.floor(next() * 256), Math.floor(next() * 256), round % 2 === 0 ? 255 : Math.floor(next() * 256))), position })),
          overflow: 'extend',
          linearRGB: false,
          matrix: IDENTITY,
        };
        const staircase = gradientCanvasStops(g, 0, 1).map((s) => {
          const m = /^rgba\((\d+),(\d+),(\d+),([\d.eE+-]+)\)$/.exec(s.color)!;
          return stop(Number(s.offset.toFixed(5)), rgba(Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]) * 255));
        });
        expect(staircase).toHaveLength(512);
        const back = reducedStops(staircase);
        expect(back.reduced).toBe(true);
        // A mesma rampa, célula por célula (o erro 0 existe e é o que a escolha acha).
        expect(gradientRamp(refGradient(back)).map((c) => channels(c))).toEqual(gradientRamp(g).map((c) => channels(c)));
        expect(back.stops.length).toBeLessThanOrEqual(count);
      }
    }
  });

  it('stopReducer: lista igual é reduzida uma vez; só as primeiras SVG_STOP_REDUCTION_LIMIT listas distintas usam a escolha ótima, as outras a uniforme', () => {
    expect(SVG_STOP_REDUCTION_LIMIT).toBe(64);
    const reduce = stopReducer(2);
    const a = randomStops(30, 1);
    const b = randomStops(30, 2);
    const c = randomStops(30, 3);
    const first = reduce(a);
    expect(first).toEqual(reducedStops(a));
    // A mesma lista (outro objeto, o mesmo conteúdo) volta o mesmo resultado, sem contar de novo.
    expect(reduce(a.map((s) => ({ ...s })))).toBe(first);
    expect(reduce(b)).toEqual(reducedStops(b));
    // A terceira lista distinta passa do teto: a uniforme, com a mesma marca; e continua a mesma da próxima vez.
    const third = reduce(c);
    expect(third).toEqual(reducedStops(c, false));
    expect(third.reduced).toBe(true);
    expect(reduce(c)).toBe(third);
    expect(reduce(a)).toBe(first);
    // Até 15 paradas não gastam do teto.
    const small = reduce([stop(0, rgba(1, 2, 3)), stop(1, rgba(4, 5, 6))]);
    expect(small.reduced).toBe(false);
    expect(reduce(randomStops(30, 4))).toEqual(reducedStops(randomStops(30, 4), false));
  });

  it('stopReducer com remap: a lista é reduzida uma vez (sem o remap) e os ponteiros reduzidos vão para 255 × (remap + posição/255 × (1 − remap)), com as mesmas cores', () => {
    const reduce = stopReducer();
    const list = randomStops(40, 11, true);
    const base = reduce(list);
    expect(base).toEqual(reducedStops(list));
    // Remap 0,2: a conta é 51 + 0,8 × posição, que nunca cai no meio de dois inteiros (o resultado não depende do arredondamento da máquina).
    const moved = reduce(list, 0.2);
    expect(moved.reduced).toBe(true);
    expect(moved.stops.map((s) => s.position)).toEqual(base.stops.map((s) => Math.round(51 + 0.8 * s.position)));
    expect(moved.stops.map((s) => s.color)).toEqual(base.stops.map((s) => s.color));
    // A sem remap (ausente ou 0) é a de antes e é uma só, pela identidade e pelo conteúdo; o remap não muda a lista que veio.
    expect(reduce(list)).toBe(base);
    expect(reduce(list, 0)).toBe(base);
    expect(reduce(list.map((s) => ({ ...s })), 0.2)).toEqual(moved);
    // Posição entre 0 e 255 e não decrescente em qualquer remap (dois ponteiros a menos de uma célula um do outro caem na mesma posição: o corte seco do original).
    for (const remap of [0.001, 0.2, 0.5, 0.9, 0.999]) {
      const out = reduce(list, remap);
      expect(out.stops, `${remap}`).toHaveLength(base.stops.length);
      out.stops.forEach((s, k) => {
        expect(Number.isInteger(s.position) && s.position >= 0 && s.position <= 255, `${remap}`).toBe(true);
        expect(Math.abs(s.position - (255 * remap + base.stops[k]!.position * (1 - remap))), `${remap}`).toBeLessThanOrEqual(0.5);
        if (k > 0) expect(s.position, `${remap}`).toBeGreaterThanOrEqual(out.stops[k - 1]!.position);
      });
      expect(out.stops.map((s) => s.color), `${remap}`).toEqual(base.stops.map((s) => s.color));
    }
    // Uma lista de uma só cor reduz a duas paradas iguais em 0 e 255: com remap, a de baixo vai para 255 × remap.
    const flat = Array.from({ length: 20 }, (_, k) => stop(k / 19, rgba(10, 20, 30, 200)));
    expect(reduce(flat, 0.2).stops.map((s) => s.position)).toEqual([51, 255]);
    // Até 15 paradas, direto e exato (a posição sai do offset remapeado, sem passar pela redução), também com remap.
    const few = list.slice(0, 5);
    expect(reduce(few, 0.3)).toEqual(reducedStops(few.map((s) => ({ offset: 0.3 + s.offset * 0.7, color: s.color }))));
    expect(reduce(few, 0.3).reduced).toBe(false);
  });

  it('stopReducer com remap: numa rampa suave, a rampa do original fica a poucos níveis da conta de antes (a segunda quantização da posição é a aproximação aceita)', () => {
    const reduce = stopReducer();
    const smooth = Array.from({ length: 120 }, (_, k) => {
      const t = k / 119;
      return stop(t, rgba(Math.round(127.5 + 127.5 * Math.sin(3 * t)), Math.round(255 * t * t), Math.round(255 * (1 - t)), 255));
    });
    for (const remap of [0.05, 0.2, 0.4, 0.75]) {
      const remapped = smooth.map((s) => ({ offset: remap + s.offset * (1 - remap), color: s.color }));
      const target = samples(remapped);
      const out = reduce(smooth, remap);
      expect(out.reduced).toBe(true);
      // A conta de antes reduzia a lista já remapeada (as posições escolhidas na própria rampa); a de agora desloca as da lista sem remap e erra mais por isso, pouco (medido: 2 a 4 níveis por canal contra 1).
      expect(rampError(out, target), `remap ${remap}`).toBeLessThanOrEqual(rampError(reducedStops(remapped), target) + 4);
    }
  });

  it('stopReducer com remap que muda a cada uso (r em %, fr em px, um viewport por uso): nada que dependa da lista de paradas fica guardado por uso', () => {
    const list = randomStops(5000, 5);
    const def: SvgGradientDef = { ...defOf(GRADIENT('gradientUnits="userSpaceOnUse" r="50%" fr="2"', 'radialGradient'), 'g'), stops: list };
    const reduce = stopReducer();
    const USES = 2000;
    gc();
    const before = process.memoryUsage().heapUsed;
    const started = Date.now();
    const firstPositions = new Set<number>();
    for (let k = 0; k < USES; k++) {
      // r = 50% de um viewport de lado 10 + k: o remap é 2 / r, um por uso.
      const { paint, notes } = svgGradientPaint(def, { ctm: IDENTITY, box: null, viewport: { width: 10 + k, height: 10 + k }, opacity: 1 }, reduce);
      expect(paint.kind).toBe('gradient');
      expect(notes).toEqual(['stops']);
      if (paint.kind === 'gradient') firstPositions.add(paint.gradient.stops[0]!.position);
    }
    // Cada uso tem mesmo um remap diferente (a primeira parada anda de 102 até 0) e custa O(15), não O(5.000): antes da correção, ~4 ms por uso.
    expect(firstPositions.size).toBeGreaterThan(40);
    expect(Date.now() - started).toBeLessThan(4000);
    gc();
    // Antes da correção, o `done` guardava a chave inteira (~170 KB para 5.000 paradas) por remap: ~340 MB para 2.000 usos. Agora é uma chave só.
    expect(process.memoryUsage().heapUsed - before).toBeLessThan(60 * 1024 * 1024);
    expect(reduce(list)).toBe(reduce(list));
  }, 60_000);

  it('stopReducer: o mesmo gradiente grande usado muitas vezes não anda pela lista de paradas de novo, com ou sem fr', () => {
    const list = randomStops(500, 7);
    let reads = 0;
    // Conta as leituras por índice: o uso que refaz a chave ou a lista remapeada lê as 500 paradas.
    const watched = new Proxy(list, {
      get(target, key, receiver) {
        if (typeof key === 'string' && /^\d+$/.test(key)) reads++;
        return Reflect.get(target, key, receiver);
      },
    });
    for (const attrs of ['', 'fr="10"']) {
      const body = GRADIENT(`gradientUnits="userSpaceOnUse" cx="100" cy="100" r="50" ${attrs}`, 'radialGradient');
      const def: SvgGradientDef = { ...defOf(body, 'g'), stops: watched };
      const reduce = stopReducer();
      const use: SvgGradientUse = { ctm: IDENTITY, box: null, viewport: VIEWPORT, opacity: 1 };
      const first = svgGradientPaint(def, use, reduce);
      expect(first.paint.kind, attrs).toBe('gradient');
      expect(first.notes, attrs).toEqual(['stops']);
      reads = 0;
      const USES = 1000;
      for (let k = 0; k < USES; k++) expect(svgGradientPaint(def, use, reduce)).toEqual(first);
      // Só a última parada (a cor sólida de reserva) é lida por uso.
      expect(reads, attrs).toBeLessThanOrEqual(USES);
    }
  });

  it('a escolha ótima de 256 células leva dezenas de milissegundos; 64 delas cabem em poucos segundos', () => {
    const started = Date.now();
    const reduce = stopReducer();
    for (let k = 0; k < SVG_STOP_REDUCTION_LIMIT; k++) reduce(randomStops(100, 500 + k, true));
    expect(Date.now() - started).toBeLessThan(15_000);
  }, 60_000);
});

// ---- Os servidores de pintura por id ----

const SVG = 'xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"';

/** A árvore (ids do namespace SVG ou nenhum, o primeiro de cada id; o pai de cada elemento) e a folha de estilo de um texto SVG, como o `collect` do import as junta. */
function treeOf(body: string, attrs = ''): { tree: SvgTree; sheet: CssRule[] } {
  const parsed = parseXml(`<svg ${SVG} ${attrs}>${body}</svg>`);
  if (!parsed.ok) throw new Error(`XML do teste não lê: ${parsed.error.message}`);
  const ids = new Map<string, XmlElement>();
  const parents = new Map<XmlElement, XmlElement>();
  const sheets: string[] = [];
  const walk = (el: XmlElement): void => {
    if (el.ns === null || el.ns === 'http://www.w3.org/2000/svg') {
      const id = attributeOf(el, 'id');
      if (id !== undefined && !ids.has(id)) ids.set(id, el);
      if (el.local === 'style') sheets.push(textOf(el));
    }
    for (const c of el.children) {
      if (c.kind !== 'element') continue;
      parents.set(c, el);
      walk(c);
    }
  };
  walk(parsed.root);
  return { tree: { ids, parents }, sheet: [...parseStyleSheet(sheets.join('\n')).rules] };
}
const serverOf = (body: string, id: string, attrs = ''): PaintServer => {
  const { tree, sheet } = treeOf(body, attrs);
  return paintServerTable(tree, sheet)(id);
};
const defOf = (body: string, id: string, attrs = ''): SvgGradientDef => {
  const server = serverOf(body, id, attrs);
  if (server.kind !== 'gradient') throw new Error(`o id ${id} não é um gradiente (${server.kind})`);
  return server.def;
};
/** A geometria lida de volta em texto (o número, com `%` quando é porcentagem): os casos abaixo só usam números puros e %, que voltam iguais ao que o arquivo escreveu. */
const texts = (geometry: SvgGradientDef['geometry']): Record<string, string> => Object.fromEntries(Object.entries(geometry).map(([name, length]) => [name, `${length.value}${length.percent ? '%' : ''}`]));
const TWO = '<stop offset="0" stop-color="#f00"/><stop offset="1" stop-color="#00f"/>';

describe('paintServerTable', () => {
  it('href e xlink:href: paradas, unidades, transform, spread e a geometria do mesmo tipo; href sem namespace vence; ciclo para; href para o que não é gradiente é ignorado', () => {
    // Sem nada: os padrões da norma e nenhuma parada.
    expect(defOf('<linearGradient id="g"/>', 'g')).toEqual({ id: 'g', kind: 'linear', units: 'objectBoundingBox', transform: IDENTITY, spread: 'pad', stops: [], geometry: {}, linearRGB: false });
    expect(defOf('<radialGradient id="g"/>', 'g')).toMatchObject({ kind: 'radial', units: 'objectBoundingBox', spread: 'pad', geometry: {} });
    // O que o próprio elemento especifica vale; o resto vem do href (o mais perto que especifica).
    const chain =
      `<linearGradient id="a" xlink:href="#b" x2="50%" spreadMethod="repeat"/>` +
      `<linearGradient id="b" xlink:href="#c" gradientUnits="userSpaceOnUse" x1="10" y2="5" x2="99" spreadMethod="reflect"/>` +
      `<linearGradient id="c" gradientTransform="rotate(90)" gradientUnits="objectBoundingBox" y1="7">${TWO}</linearGradient>`;
    const a = defOf(chain, 'a');
    expect(a.units).toBe('userSpaceOnUse');
    expect(a.spread).toBe('repeat');
    expect(texts(a.geometry)).toEqual({ x1: '10', y1: '7', x2: '50%', y2: '5' });
    expect(a.transform.a).toBeCloseTo(0, 12);
    expect(a.transform.b).toBeCloseTo(1, 12);
    expect(a.stops).toEqual([stop(0, rgba(255, 0, 0)), stop(1, rgba(0, 0, 255))]);
    // As paradas: as do primeiro da cadeia que tem algum filho stop (o do meio, sem nenhuma, não as esconde; o que tem as suas vence o de baixo).
    const stops = `<linearGradient id="top" href="#mid"/><linearGradient id="mid" href="#low"><desc/></linearGradient><linearGradient id="low">${TWO}</linearGradient>`;
    expect(defOf(stops, 'top').stops).toHaveLength(2);
    expect(defOf(`${stops}<linearGradient id="own" href="#low"><stop offset="0.5" stop-color="#0f0"/></linearGradient>`, 'own').stops).toEqual([stop(0.5, rgba(0, 255, 0))]);
    // O tipo do href não importa para as paradas, as unidades, o transform e o spread; a geometria só vem do mesmo tipo.
    const mixed =
      `<radialGradient id="r" href="#l" cx="30%"/>` +
      `<linearGradient id="l" href="#r2" gradientUnits="userSpaceOnUse" spreadMethod="reflect" x1="3" y2="4" cx="9" r="7">${TWO}</linearGradient>` +
      `<radialGradient id="r2" x1="1" cx="11" cy="12" r="13" fx="14" fy="15" fr="16" gradientTransform="scale(2)"/>`;
    const r = defOf(mixed, 'r');
    expect(r).toMatchObject({ kind: 'radial', units: 'userSpaceOnUse', spread: 'reflect' });
    expect(r.stops).toHaveLength(2);
    expect(r.transform).toMatchObject({ a: 2, d: 2 });
    // O elo do meio (linear) não leva a geometria do radial de baixo; o radial de cima só junta com o que é radial (o cx dele e o resto do r2, sem passar pelo linear).
    expect(texts(r.geometry)).toEqual({ cx: '30%', cy: '12', r: '13', fx: '14', fy: '15', fr: '16' });
    expect(texts(defOf(mixed, 'l').geometry)).toEqual({ x1: '3', y2: '4' });
    // href sem namespace vence o xlink:href; o que aponta para algo que não é gradiente (ou não existe) é ignorado, e o xlink:href não é tentado no lugar dele.
    const both = `<linearGradient id="a" href="#b" xlink:href="#c"/><linearGradient id="b" x1="1">${TWO}</linearGradient><linearGradient id="c" x1="2"><stop offset="0.5"/></linearGradient>`;
    expect(texts(defOf(both, 'a').geometry)).toEqual({ x1: '1' });
    expect(defOf(both, 'a').stops).toHaveLength(2);
    expect(defOf(`<rect id="b" x1="1"/><linearGradient id="a" href="#b" xlink:href="#c"/><linearGradient id="c" x1="2">${TWO}</linearGradient>`, 'a')).toMatchObject({ stops: [], geometry: {} });
    expect(texts(defOf(`<linearGradient id="a" href="#nada" x1="4"/>`, 'a').geometry)).toEqual({ x1: '4' });
    expect(texts(defOf(`<linearGradient id="a" href="outro.svg#b" x1="4"/>`, 'a').geometry)).toEqual({ x1: '4' });
    expect(defOf(`<pattern id="p" x1="1">${TWO}</pattern><linearGradient id="a" href="#p"/>`, 'a')).toMatchObject({ stops: [], geometry: {} });
    // O xlink:href vale quando não há href.
    expect(texts(defOf(`<linearGradient id="a" xlink:href=" #b "/><linearGradient id="b" x1="1"/>`, 'a').geometry)).toEqual({ x1: '1' });
    // Ciclos (a → b → a, a → a, uma cauda que entra no laço) param no primeiro id repetido e usam o que juntaram; cada elo vê o laço a partir dele.
    const loop = `<linearGradient id="a" href="#b" x1="1"/><linearGradient id="b" href="#a" x1="2" y1="3"/>`;
    expect(texts(defOf(loop, 'a').geometry)).toEqual({ x1: '1', y1: '3' });
    expect(texts(defOf(loop, 'b').geometry)).toEqual({ x1: '2', y1: '3' });
    expect(texts(defOf('<linearGradient id="a" href="#a" x1="5"/>', 'a').geometry)).toEqual({ x1: '5' });
    const tail = `<linearGradient id="t" href="#a"/><linearGradient id="a" href="#b" x1="1"/><linearGradient id="b" href="#c" y1="2" x1="9"/><linearGradient id="c" href="#a" y1="8" y2="4">${TWO}</linearGradient>`;
    expect(texts(defOf(tail, 't').geometry)).toEqual({ x1: '1', y1: '2', y2: '4' });
    expect(texts(defOf(tail, 'b').geometry)).toEqual({ x1: '9', y1: '2', y2: '4' });
    expect(texts(defOf(tail, 'c').geometry)).toEqual({ x1: '1', y1: '8', y2: '4' });
    expect(defOf(tail, 'c').stops).toHaveLength(2);
    expect(defOf(tail, 'a').stops).toHaveLength(2);
    // Valor inválido é não especificado: segue o href e depois o padrão.
    const bad =
      `<linearGradient id="a" href="#b" gradientUnits="bogus" spreadMethod="Reflect" gradientTransform="rotate(" x1="abc" x2="10qq" y1="" y2="-5%"/>` +
      `<linearGradient id="b" gradientUnits="userSpaceOnUse" spreadMethod="reflect" gradientTransform="translate(5 6)" x1="2" x2="3"/>`;
    const b = defOf(bad, 'a');
    expect(b).toMatchObject({ units: 'userSpaceOnUse', spread: 'reflect', transform: { a: 1, d: 1, tx: 5, ty: 6 } });
    expect(texts(b.geometry)).toEqual({ x1: '2', x2: '3', y2: '-5%' });
    // r e fr negativos são inválidos (0 vale); lista de transform com um erro é ignorada inteira.
    expect(texts(defOf('<radialGradient id="a" r="-1" fr="-0.1"/>', 'a').geometry)).toEqual({});
    expect(texts(defOf('<radialGradient id="a" r="0" fr="0%"/>', 'a').geometry)).toEqual({ r: '0', fr: '0%' });
    expect(defOf('<linearGradient id="a" gradientTransform="scale(2) bogus(1)"/>', 'a').transform).toEqual(IDENTITY);
  });

  it('stop: offset em número e %, preso em 0–1 e não decrescente; stop-color e stop-opacity pela cascata e currentColor da cadeia do gradiente', () => {
    const stopsOf = (body: string, extra = '', attrs = ''): SvgStop[] => defOf(`${extra}<linearGradient id="g">${body}</linearGradient>`, 'g', attrs).stops as SvgStop[];
    // offset: número, %, espaços, expoente; inválido vale 0; preso em 0–1; nunca menor que o anterior.
    const offsets = (list: string) => stopsOf(list.split(',').map((o) => `<stop offset="${o}"/>`).join('')).map((s) => s.offset);
    expect(offsets('0,0.25,50%,1')).toEqual([0, 0.25, 0.5, 1]);
    expect(offsets(' 0.3 ,.5,1e-1,100%')).toEqual([0.3, 0.5, 0.5, 1]);
    expect(offsets('-1,2,0.5')).toEqual([0, 1, 1]);
    expect(offsets('0.5,abc,0.2,10px,0.9')).toEqual([0.5, 0.5, 0.5, 0.5, 0.9]);
    expect(stopsOf('<stop/><stop offset="0.5"/>').map((s) => s.offset)).toEqual([0, 0.5]);
    // Cor e opacidade: o padrão é preto opaco; atributo, folha de estilo, style inline e !important; o alfa da cor multiplica a stop-opacity.
    expect(stopsOf('<stop/>')[0]!.color).toEqual(rgba(0, 0, 0));
    expect(stopsOf('<stop stop-color="#f00" stop-opacity="0.5"/>')[0]!.color).toEqual(rgba(255, 0, 0, 127.5));
    expect(stopsOf('<stop class="s"/><stop class="s" stop-color="#00f"/><stop class="s" style="stop-color:#ff0"/>', '<style>.s{stop-color:#0f0;stop-opacity:50%}</style>').map((s) => s.color)).toEqual([
      rgba(0, 255, 0, 127.5),
      rgba(0, 255, 0, 127.5),
      rgba(255, 255, 0, 127.5),
    ]);
    expect(stopsOf('<stop stop-color="rgba(0,0,0,0.5)" stop-opacity="0.5"/>')[0]!.color.a).toBeCloseTo(63.75, 9);
    expect(stopsOf('<stop style="stop-color:#0f0" stop-color="#f00"/>', '<style>stop{stop-color:#00f !important}</style>')[0]!.color).toEqual(rgba(0, 0, 255));
    // As duas não são herdadas: o gradiente (e o g de fora) com stop-color não pinta as paradas, salvo com inherit.
    const wrapped = (inner: string) => `<g stop-color="#f00" stop-opacity="0.5">${inner}</g>`;
    expect(defOf(wrapped(`<linearGradient id="g" stop-color="#0f0">${'<stop/><stop stop-color="inherit" stop-opacity="inherit"/>'}</linearGradient>`), 'g').stops.map((s) => s.color)).toEqual([rgba(0, 0, 0), rgba(0, 255, 0, 255)]);
    // currentColor é a `color` da parada: a dela, a do gradiente, a de um g de fora (a cadeia de ancestrais, do arquivo todo) ou, sem nenhuma, o preto.
    const current = (inner: string, attrs = '') => defOf(`<g color="#112233"><defs>${inner}</defs></g>`, 'g', attrs).stops.map((s) => s.color);
    expect(current('<linearGradient id="g"><stop stop-color="currentColor"/></linearGradient>')).toEqual([rgba(17, 34, 51)]);
    expect(current('<linearGradient id="g" color="#0f0"><stop stop-color="currentColor"/><stop stop-color="currentColor" color="#00f"/></linearGradient>')).toEqual([rgba(0, 255, 0), rgba(0, 0, 255)]);
    expect(defOf('<linearGradient id="g"><stop stop-color="currentColor"/></linearGradient>', 'g').stops[0]!.color).toEqual(rgba(0, 0, 0));
    expect(defOf('<linearGradient id="g"><stop stop-color="currentColor"/></linearGradient>', 'g', 'color="#abcdef"').stops[0]!.color).toEqual(rgba(0xab, 0xcd, 0xef));
    // Com a cor de um estilo do arquivo sobre um ancestral (a folha vale na cadeia do gradiente).
    expect(defOf('<style>.c{color:#0a0b0c}</style><g class="c"><linearGradient id="g"><stop stop-color="currentColor"/></linearGradient></g>', 'g').stops[0]!.color).toEqual(rgba(10, 11, 12));
    // Só os filhos diretos `stop` do SVG contam: o aninhado em outro elemento, o `stop` de outro namespace e o comentário não.
    expect(stopsOf('<g><stop offset="0.3"/></g><x:stop xmlns:x="urn:x" offset="0.1"/><!-- <stop/> --><stop offset="0.7"/>')).toHaveLength(1);
    // O estilo da parada vem do gradiente que tem as paradas (o do href), não do que as usa.
    const inherited = defOf(`<linearGradient id="top" href="#low" color="#f00"/><linearGradient id="low" color="#00f"><stop stop-color="currentColor"/></linearGradient>`, 'top');
    expect(inherited.stops[0]!.color).toEqual(rgba(0, 0, 255));
    // O color-interpolation é o do elemento que usa (herdado pelos ancestrais): só serve de nota.
    expect(defOf('<linearGradient id="g" color-interpolation="linearRGB"/>', 'g').linearRGB).toBe(true);
    expect(defOf('<g color-interpolation="linearRGB"><linearGradient id="g"/><linearGradient id="h" color-interpolation="sRGB"/></g>', 'g').linearRGB).toBe(true);
    expect(defOf('<g color-interpolation="linearRGB"><linearGradient id="g"/><linearGradient id="h" color-interpolation="sRGB"/></g>', 'h').linearRGB).toBe(false);
    expect(defOf('<linearGradient id="g" href="#h"/><linearGradient id="h" color-interpolation="linearRGB"/>', 'g').linearRGB).toBe(false);
  });

  it('o id que falta, o que não é servidor de pintura e os servidores não lidos (pattern, malhas, hatch) dão missing e unsupported; o primeiro elemento do id vale', () => {
    // Aqui só a tabela: id que não existe, que não é gradiente e os servidores que não são lidos (a cor sólida e o none saem do svgGradientPaint, abaixo).
    expect(serverOf('<linearGradient id="g"/>', 'nada')).toEqual({ kind: 'missing' });
    expect(serverOf('<rect id="r"/><g id="x"/>', 'r')).toEqual({ kind: 'missing' });
    expect(serverOf('<g id="x"/>', 'x')).toEqual({ kind: 'missing' });
    for (const tag of ['pattern', 'meshgradient', 'meshGradient', 'hatch']) expect(serverOf(`<${tag} id="p"/>`, 'p'), tag).toEqual({ kind: 'unsupported' });
    // O primeiro elemento do documento com o id vale, de qualquer tipo (a ordem do arquivo); em outro namespace, o elemento não conta.
    expect(serverOf(`<rect id="g"/><linearGradient id="g">${TWO}</linearGradient>`, 'g')).toEqual({ kind: 'missing' });
    expect(defOf(`<linearGradient id="g" x1="1"/><radialGradient id="g" r="2"/>`, 'g')).toMatchObject({ kind: 'linear', geometry: { x1: { value: 1, percent: false } } });
    expect(serverOf('<x:linearGradient xmlns:x="urn:x" id="g"/>', 'g')).toEqual({ kind: 'missing' });
    // O mesmo id, de novo, dá o mesmo objeto (a tabela é memorizada).
    const { tree, sheet } = treeOf(`<linearGradient id="g">${TWO}</linearGradient>`);
    const table = paintServerTable(tree, sheet);
    expect(table('g')).toBe(table('g'));
  });

  it('cadeia de 100.000 href não recursa e o laço de 50.000 elos pedido elo a elo custa o laço (linear)', () => {
    const N = 100_000;
    const chain = Array.from({ length: N }, (_, k) => `<linearGradient id="g${k}" href="#g${k + 1}"${k % 1000 === 0 ? ` x1="${k}"` : ''}/>`).join('') + `<linearGradient id="g${N}" y2="7">${TWO}</linearGradient>`;
    const started = Date.now();
    const { tree, sheet } = treeOf(chain);
    const table = paintServerTable(tree, sheet);
    // Pedido da ponta (a cadeia toda) e, depois, de cada elo: um passo só por elo.
    expect(table('g0')).toMatchObject({ kind: 'gradient', def: { geometry: { x1: { value: 0, percent: false }, y2: { value: 7, percent: false } } } });
    for (let k = 0; k <= N; k += 997) expect(table(`g${k}`).kind).toBe('gradient');
    expect(Date.now() - started).toBeLessThan(5000);
    // Um laço de 50.000 elos, cada um pedido: o resultado de cada um é o do laço visto a partir dele, sem refazer a conta.
    const M = 50_000;
    const ring = Array.from({ length: M }, (_, k) => `<linearGradient id="r${k}" href="#r${(k + 1) % M}"${k === 10 ? ' x1="10"' : ''}${k === 20 ? ' x1="20"' : ''}${k === 30 ? ' y1="30"' : ''}/>`).join('');
    const loopStarted = Date.now();
    const rings = treeOf(ring);
    const rt = paintServerTable(rings.tree, rings.sheet);
    for (let k = 0; k < M; k++) {
      const def = (rt(`r${k}`) as { kind: 'gradient'; def: SvgGradientDef }).def;
      // x1: o primeiro do laço, a partir do elo k, que tem (10 até o elo 10; 20 até o 20; depois volta ao 10); y1 só existe no 30.
      const expectedX1 = k <= 10 ? 10 : k <= 20 ? 20 : 10;
      if (def.geometry.x1?.value !== expectedX1 || def.geometry.y1?.value !== 30) throw new Error(`r${k}: ${JSON.stringify(def.geometry)}`);
    }
    expect(Date.now() - loopStarted).toBeLessThan(5000);
  }, 60_000);
});

// ---- A conversão de um gradiente do SVG no do original ----

const BOX: Box = { minX: 10, minY: 20, maxX: 110, maxY: 70 };
const VIEWPORT: Viewport = { width: 550, height: 400 };
const REDUCE = stopReducer();
const GRADIENT = (attrs: string, kind: 'linearGradient' | 'radialGradient' = 'linearGradient', stops = TWO): string => `<${kind} id="g" ${attrs}>${stops}</${kind}>`;

function paintOf(body: string, use: Partial<SvgGradientUse> = {}): ReturnType<typeof svgGradientPaint> {
  return svgGradientPaint(defOf(body, 'g'), { ctm: IDENTITY, box: BOX, viewport: VIEWPORT, opacity: 1, ...use }, REDUCE);
}
function gradientOf(body: string, use: Partial<SvgGradientUse> = {}): Gradient {
  const { paint } = paintOf(body, use);
  if (paint.kind !== 'gradient') throw new Error(`esperava um gradiente, veio ${paint.kind}`);
  return paint.gradient;
}
/** A matriz com a tolerância da grade do original: a–d a 1/65536 (2e-5), tx e ty a meio twip (0,03). */
function expectMatrix(actual: Matrix, expected: Matrix): void {
  for (const k of ['a', 'b', 'c', 'd'] as const) expect(Math.abs(actual[k] - expected[k]), `${k}: ${actual[k]} contra ${expected[k]}`).toBeLessThan(2e-5);
  for (const k of ['tx', 'ty'] as const) expect(Math.abs(actual[k] - expected[k]), `${k}: ${actual[k]} contra ${expected[k]}`).toBeLessThan(0.03);
}
const U = 1 / 1638.4;
const R = 1 / 819.2;

describe('svgGradientPaint', () => {
  it('linearGradient: x1, y1, x2 e y2 com os padrões, em número e %, em objectBoundingBox e userSpaceOnUse', () => {
    const linear = (attrs: string, use: Partial<SvgGradientUse> = {}) => gradientOf(GRADIENT(attrs), use);
    // Os padrões (x1 = y1 = y2 = 0%, x2 = 100%) em objectBoundingBox: a caixa 100 × 50 em (10, 20) dá o exemplo na grade do original.
    const standard = linear('');
    expect(standard.matrix).toEqual({ a: 4000 / 65536, b: 0, c: 0, d: 2000 / 65536, tx: 60, ty: 20 });
    expect(standard).toMatchObject({ kind: 'linear', overflow: 'extend', linearRGB: false, stops: [{ color: '#ff0000', position: 0 }, { color: '#0000ff', position: 255 }] });
    expect('focalPoint' in standard).toBe(false);
    // Número e % dão o mesmo; o vetor 20% a 80% é 60% do comprimento, centrado em 50%.
    expect(linear('x1="0.2" x2="0.8"').matrix).toEqual(linear('x1="20%" x2="80%"').matrix);
    expect(linear('x1="20%" x2="80%"').matrix).toEqual({ a: 2400 / 65536, b: 0, c: 0, d: 1200 / 65536, tx: 60, ty: 20 });
    // Vertical (y1 = 0, y2 = 1, x2 = 0): o eixo x do gradiente aponta para baixo.
    expectMatrix(linear('x2="0" y2="1"').matrix, { a: 0, b: 50 * U, c: -100 * U, d: 0, tx: 10, ty: 45 });
    // Ao contrário (x1 = 1, x2 = 0): o vetor invertido, a matriz também.
    expectMatrix(linear('x1="1" x2="0"').matrix, { a: -100 * U, b: 0, c: 0, d: -50 * U, tx: 60, ty: 20 });
    // userSpaceOnUse: o vetor em unidades do usuário, sem a caixa; o centro dele é a translação e o comprimento a escala.
    expect(linear('gradientUnits="userSpaceOnUse" x1="20" y1="30" x2="180" y2="90"', { box: null }).matrix).toEqual({ a: 6400 / 65536, b: 2400 / 65536, c: -2400 / 65536, d: 6400 / 65536, tx: 100, ty: 60 });
    // Em % do viewport (550 × 400): x2 padrão é 100% = 550; y vai pela altura.
    expect(linear('gradientUnits="userSpaceOnUse"', { box: null }).matrix).toEqual({ a: 22000 / 65536, b: 0, c: 0, d: 22000 / 65536, tx: 275, ty: 0 });
    expectMatrix(linear('gradientUnits="userSpaceOnUse" x1="0%" y1="0%" x2="0%" y2="50%"', { box: null }).matrix, { a: 0, b: 200 * U, c: -200 * U, d: 0, tx: 0, ty: 100 });
    // A CTM do elemento (o transform dele e dos contêineres) leva o vetor ao documento.
    expectMatrix(linear('gradientUnits="userSpaceOnUse" x1="0" x2="100"', { ctm: compose(translation(5, 7), scaleAbout([0, 0], 2, 2)), box: null }).matrix, { a: 200 * U, b: 0, c: 0, d: 200 * U, tx: 105, ty: 7 });
    // Unidades de comprimento no vetor (userSpaceOnUse): 1in = 96 px.
    expectMatrix(linear('gradientUnits="userSpaceOnUse" x2="1in"', { box: null }).matrix, { a: 96 * U, b: 0, c: 0, d: 96 * U, tx: 48, ty: 0 });
    // O vetor com valor que não lê é o padrão (a tabela descarta o atributo): x2 = "abc" volta aos 100%.
    expect(linear('x2="abc"').matrix).toEqual(standard.matrix);
  });

  it('radialGradient: cx, cy e r com os padrões; fx e fy herdam os cx e cy resolvidos', () => {
    const radial = (attrs: string, use: Partial<SvgGradientUse> = {}) => gradientOf(GRADIENT(attrs, 'radialGradient'), use);
    // Os padrões (cx = cy = r = 50%) em objectBoundingBox: o círculo inscrito na caixa (uma elipse numa caixa que não é quadrada).
    const standard = radial('');
    expect(standard.matrix).toEqual({ a: 4000 / 65536, b: 0, c: 0, d: 2000 / 65536, tx: 60, ty: 45 });
    expect(standard).toMatchObject({ kind: 'radial', overflow: 'extend', linearRGB: false });
    expect('focalPoint' in standard).toBe(false);
    // cx, cy e r em % e em número.
    expect(radial('cx="30%" cy="70%" r="25%"').matrix).toEqual({ a: 2000 / 65536, b: 0, c: 0, d: 1000 / 65536, tx: 40, ty: 55 });
    expect(radial('cx="0.3" cy="0.7" r="0.25"').matrix).toEqual(radial('cx="30%" cy="70%" r="25%"').matrix);
    // userSpaceOnUse: o círculo em unidades do usuário; r em % é do raio do viewport √((w² + h²)/2).
    expect(radial('gradientUnits="userSpaceOnUse" cx="100" cy="80" r="40"', { box: null }).matrix).toEqual({ a: 3200 / 65536, b: 0, c: 0, d: 3200 / 65536, tx: 100, ty: 80 });
    expectMatrix(radial('gradientUnits="userSpaceOnUse" cx="10%" cy="20%" r="10%"', { box: null }).matrix, { a: (Math.sqrt(231250) / 10) * R, b: 0, c: 0, d: (Math.sqrt(231250) / 10) * R, tx: 55, ty: 80 });
    expectMatrix(radial('gradientUnits="userSpaceOnUse"', { box: null }).matrix, { a: (Math.sqrt(231250) / 2) * R, b: 0, c: 0, d: (Math.sqrt(231250) / 2) * R, tx: 275, ty: 200 });
    // fx e fy sem valor são o cx e o cy resolvidos (também os que vieram do href): nenhum foco.
    expect('focalPoint' in radial('cx="0.3" cy="0.7"')).toBe(false);
    const inherited = gradientOf(`<radialGradient id="g" href="#b" fx="0.3"/><radialGradient id="b" cx="0.3" cy="0.7">${TWO}</radialGradient>`);
    expect('focalPoint' in inherited).toBe(false);
    // fx a 0,1 do centro (r = 0,5): o foco a 20% do raio, no eixo x; fy a 0,2 abaixo: a 40%, e o eixo x do gradiente gira para ele (90°).
    expect(radial('cx="0.3" cy="0.7" fx="0.4"').focalPoint).toBe(51);
    expect(radial('fy="0.7"').focalPoint).toBe(102);
    expectMatrix(radial('fy="0.7"').matrix, { a: 0, b: 50 * 0.5 * R, c: -100 * 0.5 * R, d: 0, tx: 60, ty: 45 });
    // Foco no centro dado explicitamente: sem foco e sem giro.
    expect(radial('cx="0.3" cy="0.7" fx="0.3" fy="0.7"').matrix).toEqual(radial('cx="0.3" cy="0.7"').matrix);
    // Um r de 0 é a cor da última parada; r negativo (que a tabela descarta) volta ao padrão.
    expect(paintOf(GRADIENT('r="0"', 'radialGradient')).paint).toEqual({ kind: 'color', rgba: { r: 0, g: 0, b: 255, a: 255 } });
    expect(radial('r="-1"').matrix).toEqual(standard.matrix);
  });

  it('gradientUnits: objectBoundingBox usa a caixa justa do elemento, userSpaceOnUse o espaço do usuário e o viewport; caixa sem largura ou altura dá degenerate', () => {
    const linear = GRADIENT('');
    // Outra caixa, outra matriz; a caixa é a do elemento no espaço do usuário dele (a CTM vem depois).
    expect(gradientOf(linear, { box: { minX: 0, minY: 0, maxX: 200, maxY: 100 } }).matrix).toEqual({ a: 8000 / 65536, b: 0, c: 0, d: 4000 / 65536, tx: 100, ty: 0 });
    expectMatrix(gradientOf(linear, { box: { minX: 0, minY: 0, maxX: 200, maxY: 100 }, ctm: translation(30, 40) }).matrix, { a: 200 * U, b: 0, c: 0, d: 100 * U, tx: 130, ty: 40 });
    expectMatrix(gradientOf(linear, { box: { minX: 0, minY: 0, maxX: 200, maxY: 100 }, ctm: rotateAbout([0, 0], 90) }).matrix, { a: 0, b: 200 * U, c: -100 * U, d: 0, tx: 0, ty: 100 });
    // O userSpaceOnUse não olha a caixa, nem a falta dela.
    const user = GRADIENT('gradientUnits="userSpaceOnUse" x2="50"');
    expect(gradientOf(user, { box: null }).matrix).toEqual(gradientOf(user, { box: BOX }).matrix);
    // Sem área (a linha horizontal, a caixa que falta, caixa que não é finita): degenerate e sem nota.
    for (const box of [{ minX: 0, minY: 5, maxX: 100, maxY: 5 }, { minX: 3, minY: 0, maxX: 3, maxY: 50 }, null, { minX: 0, minY: 0, maxX: NaN, maxY: 10 }, { minX: 0, minY: 0, maxX: Infinity, maxY: 10 }]) {
      expect(paintOf(linear, { box }), JSON.stringify(box)).toEqual({ paint: { kind: 'degenerate' }, notes: [] });
    }
    // Teto do original: a matriz com algum de a–d acima de SVG_GRADIENT_MATRIX_LIMIT ou a translação acima de SVG_GRADIENT_TRANSLATE_LIMIT não é aplicada.
    expect(SVG_GRADIENT_MATRIX_LIMIT).toBe(32768);
    expect(SVG_GRADIENT_TRANSLATE_LIMIT).toBe(1_000_000);
    expect(paintOf(GRADIENT('gradientUnits="userSpaceOnUse" x1="-30000000" x2="30000000"')).paint.kind).toBe('degenerate');
    expect(paintOf(GRADIENT('gradientUnits="userSpaceOnUse" x1="-25000000" x2="25000000"')).paint.kind).toBe('gradient');
    expect(paintOf(GRADIENT('gradientUnits="userSpaceOnUse" x1="3000000" x2="3000100"')).paint.kind).toBe('degenerate');
    expect(paintOf(GRADIENT('gradientUnits="userSpaceOnUse" x2="50"'), { ctm: translation(2_000_000, 0) }).paint.kind).toBe('degenerate');
    expect(paintOf(GRADIENT('gradientUnits="userSpaceOnUse" x2="50"'), { ctm: { a: NaN, b: 0, c: 0, d: 1, tx: 0, ty: 0 } }).paint.kind).toBe('degenerate');
    // Um gradiente menor que ~0,0125 px some na grade do original (a matriz teria determinante 0): a cor da última parada, sem nota.
    expect(paintOf(GRADIENT('gradientUnits="userSpaceOnUse" x2="0.01"'))).toEqual({ paint: { kind: 'color', rgba: { r: 0, g: 0, b: 255, a: 255 } }, notes: [] });
    expect(paintOf(GRADIENT('gradientUnits="userSpaceOnUse" x2="0.5"')).paint.kind).toBe('gradient');
  });

  it('gradientTransform: matrix, rotate, scale e skewX entram na matriz; inválido não é especificado; singular dá degenerate', () => {
    const user = (transform: string, extra = '') => gradientOf(GRADIENT(`gradientUnits="userSpaceOnUse" x2="100" gradientTransform="${transform}" ${extra}`), { box: null });
    // O gradiente de 0 a 100 em x e as matrizes depois dele (G · N): translate, scale, rotate, skewX e matrix.
    expectMatrix(user('translate(10 5)').matrix, { a: 100 * U, b: 0, c: 0, d: 100 * U, tx: 60, ty: 5 });
    expectMatrix(user('scale(2)').matrix, { a: 200 * U, b: 0, c: 0, d: 200 * U, tx: 100, ty: 0 });
    expectMatrix(user('rotate(90)').matrix, { a: 0, b: 100 * U, c: -100 * U, d: 0, tx: 0, ty: 50 });
    expectMatrix(user('skewX(45)').matrix, { a: 100 * U, b: 0, c: 100 * U, d: 100 * U, tx: 50, ty: 0 });
    expectMatrix(user('matrix(2 0 0 3 4 5)').matrix, { a: 200 * U, b: 0, c: 0, d: 300 * U, tx: 104, ty: 5 });
    // A ordem da lista: a de fora primeiro (translate depois rotate gira em torno da origem do gradiente).
    expectMatrix(user('translate(10 0) rotate(90)').matrix, { a: 0, b: 100 * U, c: -100 * U, d: 0, tx: 10, ty: 50 });
    // Em objectBoundingBox o transform age no espaço da caixa unitária, antes da caixa: a rotação de 90° vira uma inclinação do vetor na caixa não quadrada.
    const rotated = gradientOf(GRADIENT('gradientTransform="rotate(90)"'));
    expectMatrix(rotated.matrix, { a: 0, b: 50 * U, c: -100 * U, d: 0, tx: 10, ty: 45 });
    // Transform inválido é não especificado: a identidade (a tabela descarta), e herda o do href.
    expect(gradientOf(GRADIENT('gradientTransform="rotate("')).matrix).toEqual(gradientOf(GRADIENT('')).matrix);
    expect(gradientOf(`<linearGradient id="g" href="#b" gradientTransform="oops"/><linearGradient id="b" gradientTransform="translate(0 10)">${TWO}</linearGradient>`).matrix.ty).toBeCloseTo(20 + 10 * 50, 1);
    // Singular (determinante ~0), com escala 0, não finita ou que estoura o teto: degenerate.
    for (const transform of ['scale(0)', 'matrix(1 2 2 4 0 0)', 'scale(1e-300)', 'scale(1e300)', 'matrix(0 0 0 0 1 1)', 'translate(5000000 0)', 'scale(1e999)']) {
      expect(paintOf(GRADIENT(`gradientTransform="${transform}"`)), transform).toEqual({ paint: { kind: 'degenerate' }, notes: [] });
    }
    // Um transform pequeno mas invertível (determinante 1e-6) ainda vale.
    expect(paintOf(GRADIENT('gradientUnits="userSpaceOnUse" x2="100000" gradientTransform="scale(0.001)"')).paint.kind).toBe('gradient');
  });

  it('spreadMethod: pad, reflect e repeat viram Extend, Reflect e Repeat; Reflect e Repeat dividem a matriz por REPEAT_SCALE', () => {
    const body = (spread: string, kind: 'linearGradient' | 'radialGradient' = 'linearGradient') => GRADIENT(`spreadMethod="${spread}"`, kind);
    for (const kind of ['linearGradient', 'radialGradient'] as const) {
      const pad = gradientOf(body('pad', kind));
      expect(pad.overflow).toBe('extend');
      expect(gradientOf(GRADIENT('', kind)).overflow).toBe('extend');
      for (const [word, overflow] of [['reflect', 'reflect'], ['repeat', 'repeat']] as const) {
        const g = gradientOf(body(word, kind));
        expect(g.overflow).toBe(overflow);
        // O Flush desenha M × REPEAT_SCALE em Reflect e Repeat: a matriz guardada é a do SVG dividida por ele, e a conta de volta dá o desenho do Extend.
        expect(Math.abs(g.matrix.a * REPEAT_SCALE - pad.matrix.a)).toBeLessThan(2e-5);
        expect(Math.abs(g.matrix.d * REPEAT_SCALE - pad.matrix.d)).toBeLessThan(2e-5);
        expect(Math.abs(g.matrix.tx * REPEAT_SCALE - pad.matrix.tx)).toBeLessThan(0.05);
        expect(Math.abs(g.matrix.ty * REPEAT_SCALE - pad.matrix.ty)).toBeLessThan(0.05);
        // O ponto do palco que cai a meio caminho do vetor (no radial, o centro) cai no mesmo s, com ou sem o fator (a ida e volta do desenho; a translação vai ao twip).
        const p: Point = [60, 45];
        expect(gradientRatio(g, p)).toBeCloseTo(gradientRatio(pad, p), 2);
      }
    }
    // spreadMethod que não lê é pad; o do href vale.
    expect(gradientOf(body('bogus')).overflow).toBe('extend');
    expect(gradientOf(`<linearGradient id="g" href="#b"/><linearGradient id="b" spreadMethod="repeat">${TWO}</linearGradient>`).overflow).toBe('repeat');
  });

  it('fx e fy viram o ponto focal: giro, sinal e arredondamento; foco fora do círculo vai para a borda com a nota focal', () => {
    // Um círculo em userSpaceOnUse (centro (100, 100), r 50): o foco a ρ do raio, na direção dele.
    const radial = (attrs: string, use: Partial<SvgGradientUse> = {}) => paintOf(GRADIENT(`gradientUnits="userSpaceOnUse" cx="100" cy="100" r="50" ${attrs}`, 'radialGradient'), { box: null, ...use });
    const gradient = (attrs: string) => {
      const r = radial(attrs);
      if (r.paint.kind !== 'gradient') throw new Error(r.paint.kind);
      return r.paint.gradient;
    };
    // À direita: ρ = 0,5 → 127,5 arredonda para 128; sem giro. À esquerda: o mesmo, com o sinal negativo e sem giro (o giro fica em (−90°, 90°]).
    expect(gradient('fx="125"').focalPoint).toBe(128);
    expect(gradient('fx="75"').focalPoint).toBe(-128);
    expectMatrix(gradient('fx="125"').matrix, { a: 50 * R, b: 0, c: 0, d: 50 * R, tx: 100, ty: 100 });
    expectMatrix(gradient('fx="75"').matrix, { a: 50 * R, b: 0, c: 0, d: 50 * R, tx: 100, ty: 100 });
    // Para baixo: 90° e foco positivo; para cima: −90° vira 90° com o foco negativo; na diagonal 45°, 135° vira −45° com o sinal trocado.
    const down = gradient('fy="120"');
    expect(down.focalPoint).toBe(102);
    expectMatrix(down.matrix, { a: 0, b: 50 * R, c: -50 * R, d: 0, tx: 100, ty: 100 });
    const up = gradient('fy="80"');
    expect(up.focalPoint).toBe(-102);
    expectMatrix(up.matrix, { a: 0, b: 50 * R, c: -50 * R, d: 0, tx: 100, ty: 100 });
    const diagonal = gradient('fx="110" fy="110"');
    expect(diagonal.focalPoint).toBe(Math.round((255 * Math.hypot(10, 10)) / 50));
    expectMatrix(diagonal.matrix, { a: 50 * R * Math.SQRT1_2, b: 50 * R * Math.SQRT1_2, c: -50 * R * Math.SQRT1_2, d: 50 * R * Math.SQRT1_2, tx: 100, ty: 100 });
    const back = gradient('fx="90" fy="90"');
    expect(back.focalPoint).toBe(-Math.round((255 * Math.hypot(10, 10)) / 50));
    expectMatrix(back.matrix, diagonal.matrix);
    // Foco no centro: sem a chave. Foco que arredonda para 0 (a menos de 1/510 do raio): sem a chave e sem giro.
    expect('focalPoint' in gradient('fx="100" fy="100"')).toBe(false);
    expect('focalPoint' in gradient('fx="100.04" fy="100.02"')).toBe(false);
    expectMatrix(gradient('fx="100.04" fy="100.02"').matrix, { a: 50 * R, b: 0, c: 0, d: 50 * R, tx: 100, ty: 100 });
    // Na borda exata (ρ = 1): 255, sem a nota. Fora do círculo: o foco vai para a borda, na mesma direção, e a nota focal diz.
    expect(radial('fx="150"')).toMatchObject({ paint: { gradient: { focalPoint: 255 } }, notes: [] });
    const outside = radial('fx="400" fy="100"');
    expect(outside.notes).toEqual(['focal']);
    expect((outside.paint as { gradient: Gradient }).gradient.focalPoint).toBe(255);
    const outsideDiagonal = radial('fx="0" fy="0"');
    expect(outsideDiagonal.notes).toEqual(['focal']);
    expect((outsideDiagonal.paint as { gradient: Gradient }).gradient.focalPoint).toBe(-255);
    expectMatrix((outsideDiagonal.paint as { gradient: Gradient }).gradient.matrix, diagonal.matrix);
    // O foco numa elipse (objectBoundingBox): ρ vem do espaço da caixa unitária, não do tamanho dela.
    expect(gradientOf(GRADIENT('fx="0.75"', 'radialGradient')).focalPoint).toBe(128);
  });

  it('fr: com pad, o ápice do cone e as paradas remapeadas; com reflect ou repeat, ou fr >= r, aproximado com a nota focalRadius', () => {
    const radial = (attrs: string, stops = TWO) => paintOf(GRADIENT(`gradientUnits="userSpaceOnUse" cx="100" cy="100" r="50" ${attrs}`, 'radialGradient', stops), { box: null });
    const positions = (r: ReturnType<typeof radial>) => (r.paint as { gradient: Gradient }).gradient.stops.map((s) => s.position);
    // fr = 10 (t0 = 0,2) com o foco no centro: o ápice é o centro e as paradas vão para 0,2 + offset × 0,8 (51 e 255).
    const concentric = radial('fr="10"');
    expect(concentric.notes).toEqual([]);
    expect(positions(concentric)).toEqual([51, 255]);
    expect('focalPoint' in (concentric.paint as { gradient: Gradient }).gradient).toBe(false);
    expect(positions(radial('fr="10"', '<stop offset="0" stop-color="#f00"/><stop offset="0.5" stop-color="#0f0"/><stop offset="1" stop-color="#00f"/>'))).toEqual([51, 153, 255]);
    // fr com o foco fora do centro: o ápice A = F + s0 (C − F), s0 = −fr/(r − fr) = −0,25. F a 20 à esquerda do centro: A a 25 à esquerda (ρ = 0,5): foco −128.
    const off = radial('fr="10" fx="80" fy="100"');
    expect(off.notes).toEqual([]);
    expect((off.paint as { gradient: Gradient }).gradient.focalPoint).toBe(-128);
    // fr em % do raio do viewport e fr = 0 explícito (o foco puro).
    expect(radial('fr="0"')).toEqual(radial(''));
    // Reflect e Repeat: o período do SVG é em s e o do original em t, então a conta é aproximada, com a nota.
    for (const spread of ['reflect', 'repeat']) {
      const r = radial(`fr="10" spreadMethod="${spread}"`);
      expect(r.notes).toEqual(['focalRadius']);
      expect(positions(r)).toEqual([51, 255]);
    }
    // fr maior ou igual a r é ignorado (0), com a nota; fr = r também.
    for (const fr of ['50', '80']) {
      const r = radial(`fr="${fr}"`);
      expect(r.notes, fr).toEqual(['focalRadius']);
      expect(positions(r)).toEqual([0, 255]);
    }
    // Foco com fr: o círculo do foco fora do círculo final (|C − F| > r − fr) leva o foco à borda, com a nota focal.
    expect(radial('fr="10" fx="150" fy="100"').notes).toEqual(['focal']);
    expect(radial('fr="10" fx="130" fy="100"').notes).toEqual([]);
  });

  it('stop-opacity, fill-opacity, stroke-opacity e opacity multiplicam o alfa de cada ponteiro, com um arredondamento', () => {
    const stops = '<stop offset="0" stop-color="#f00"/><stop offset="0.5" stop-color="#0f0" stop-opacity="0.5"/><stop offset="1" stop-color="#00f" stop-opacity="0.25"/>';
    const colors = (opacity: number) => (gradientOf(GRADIENT('', 'linearGradient', stops), { opacity }).stops).map((s) => s.color);
    // Sem opacidade de uso: a stop-opacity de cada parada (127,5 → 128; 63,75 → 64).
    expect(colors(1)).toEqual(['#ff0000', '#00ff0080', '#0000ff40']);
    // Com a do uso (fill-opacity × opacity das cadeias): um produto e um arredondamento só, e o alfa 0 entra.
    expect(colors(0.5)).toEqual(['#ff000080', '#00ff0040', '#0000ff20']);
    expect(colors(0)).toEqual(['#ff000000', '#00ff0000', '#0000ff00']);
    // Um arredondamento só, no fim: 255 × 0,3 × 0,5 = 38,25 → 38 (0x26); arredondar a stop-opacity antes (76,5 → 77) daria 38,5 → 39.
    expect(gradientOf(GRADIENT('', 'linearGradient', '<stop stop-color="#000" stop-opacity="0.3"/><stop offset="1" stop-color="#fff" stop-opacity="0.3"/>'), { opacity: 0.5 }).stops.map((s) => s.color)).toEqual(['#00000026', '#ffffff26']);
    // A cor com alfa (rgba) e a stop-opacity se multiplicam antes: 255 × 0,5 × 0,5 × 0,5 = 31,875 → 32.
    expect(gradientOf(GRADIENT('', 'linearGradient', '<stop stop-color="rgba(0,0,0,0.5)" stop-opacity="0.5"/><stop offset="1"/>'), { opacity: 0.5 }).stops[0]!.color).toBe('#00000020');
    // A cor sólida que sai de um gradiente (uma parada, vetor zero) também leva a opacidade, arredondada uma vez.
    expect(paintOf(GRADIENT('', 'linearGradient', '<stop stop-color="#123456" stop-opacity="0.5"/>'), { opacity: 0.5 }).paint).toEqual({ kind: 'color', rgba: { r: 0x12, g: 0x34, b: 0x56, a: 64 } });
    expect(paintOf(GRADIENT('x2="0"', 'linearGradient', `${TWO}`), { opacity: 0.5 }).paint).toEqual({ kind: 'color', rgba: { r: 0, g: 0, b: 255, a: 128 } });
    // O uso não muda o que recebe: a lista de paradas da definição fica como estava.
    const def = defOf(GRADIENT('', 'linearGradient', stops), 'g');
    const before = JSON.stringify(def);
    svgGradientPaint(def, { ctm: IDENTITY, box: BOX, viewport: VIEWPORT, opacity: 0.1 }, REDUCE);
    expect(JSON.stringify(def)).toBe(before);
  });

  it('nenhuma parada é none; uma parada, vetor zero e raio zero dão a cor sólida (a última parada)', () => {
    // Nenhuma parada: nada (nem a reserva, quem chama decide), sem nota.
    expect(paintOf('<linearGradient id="g"/>')).toEqual({ paint: { kind: 'none' }, notes: [] });
    expect(paintOf('<radialGradient id="g"><desc/></radialGradient>')).toEqual({ paint: { kind: 'none' }, notes: [] });
    // Uma parada: a cor dela; a opacidade do uso entra.
    expect(paintOf(GRADIENT('', 'linearGradient', '<stop stop-color="#0a0b0c"/>')).paint).toEqual({ kind: 'color', rgba: { r: 10, g: 11, b: 12, a: 255 } });
    // Vetor zero (x1 = x2 e y1 = y2) no linear, r = 0 no radial: a cor da última parada (a norma).
    const three = '<stop offset="0" stop-color="#f00"/><stop offset="0.5" stop-color="#0f0"/><stop offset="1" stop-color="#00f" stop-opacity="0.5"/>';
    for (const attrs of ['x1="0.3" x2="0.3"', 'x1="0.3" y1="0.2" x2="0.3" y2="0.2"']) {
      expect(paintOf(GRADIENT(attrs, 'linearGradient', three)).paint, attrs).toEqual({ kind: 'color', rgba: { r: 0, g: 0, b: 255, a: 128 } });
    }
    expect(paintOf(GRADIENT('r="0"', 'radialGradient', three)).paint).toEqual({ kind: 'color', rgba: { r: 0, g: 0, b: 255, a: 128 } });
    // Só uma componente igual não é vetor zero (o vertical é um gradiente de verdade).
    expect(paintOf(GRADIENT('x1="0.3" x2="0.3" y2="0.5"', 'linearGradient', three)).paint.kind).toBe('gradient');
    expect(paintOf(GRADIENT('x1="0.3" x2="0.4"', 'linearGradient', three)).paint.kind).toBe('gradient');
    // Sem nota para nenhuma delas, nem a de color-interpolation (o gradiente não chega a ser desenhado como tal).
    expect(paintOf(GRADIENT('r="0" color-interpolation="linearRGB"', 'radialGradient', three)).notes).toEqual([]);
  });

  it('notas por gradiente: stops, focal, focalRadius e colorInterpolation, na ordem; color-interpolation não liga o Linear RGB', () => {
    const many = Array.from({ length: 20 }, (_, k) => `<stop offset="${k / 19}" stop-color="rgb(${k * 12},${255 - k * 12},0)"/>`).join('');
    const r = paintOf(GRADIENT('gradientUnits="userSpaceOnUse" cx="100" cy="100" r="50" fx="400" fr="10" spreadMethod="repeat" color-interpolation="linearRGB"', 'radialGradient', many), { box: null });
    expect(r.notes).toEqual(['stops', 'focal', 'focalRadius', 'colorInterpolation']);
    const g = (r.paint as { gradient: Gradient }).gradient;
    expect(g.linearRGB).toBe(false);
    expect(g.stops.length).toBeLessThanOrEqual(15);
    // Até 15 paradas: nenhuma nota; as posições são as do offset.
    expect(paintOf(GRADIENT('', 'linearGradient', many.split('<stop').slice(1, 16).map((s) => `<stop${s}`).join(''))).notes).toEqual([]);
    expect(paintOf(GRADIENT('color-interpolation="linearRGB"')).notes).toEqual(['colorInterpolation']);
    expect(paintOf(GRADIENT('color-interpolation="sRGB"')).notes).toEqual([]);
  });
});

describe('gradientPeriods e averageRampColor', () => {
  it('gradientPeriods: 1 no Extend; no Repeat e no Reflect, os períodos que cobrem a caixa; o que não é finito é infinito', () => {
    const user = (attrs: string) => gradientOf(GRADIENT(`gradientUnits="userSpaceOnUse" ${attrs}`), { box: null });
    const box: Box = { minX: 0, minY: 0, maxX: 100, maxY: 100 };
    expect(gradientPeriods(user('x2="1000" spreadMethod="pad"'), box)).toBe(1);
    // Um período de 12 px numa caixa de 100: de s = 0 a 8,33, 9 períodos (ceil(to) − floor(from)).
    expect(gradientPeriods(user('x2="12" spreadMethod="repeat"'), box)).toBe(9);
    expect(gradientPeriods(user('x2="12" spreadMethod="reflect"'), box)).toBe(9);
    // Um período maior que a caixa conta 1; o que começa no meio de um período conta o período inteiro (de floor(from) a ceil(to)).
    expect(gradientPeriods(user('x2="1000" spreadMethod="repeat"'), box)).toBe(1);
    expect(gradientPeriods(user('x1="-5" x2="5" spreadMethod="repeat"'), box)).toBeGreaterThan(10);
    // Períodos de 0,5 px numa caixa de 100 px são centenas (a grade do original arredonda a escala: umas unidades de folga).
    expect(gradientPeriods(user('x2="0.5" spreadMethod="repeat"'), box)).toBeGreaterThanOrEqual(199);
    expect(gradientPeriods(user('x2="0.5" spreadMethod="repeat"'), box)).toBeLessThanOrEqual(202);
    expect(gradientPeriods({ ...user('x2="10" spreadMethod="repeat"'), matrix: { a: NaN, b: 0, c: 0, d: 1, tx: 0, ty: 0 } }, box)).toBe(Infinity);
    expect(SVG_GRADIENT_PERIOD_LIMIT).toBe(256);
  });

  it('averageRampColor: a média por canal das 256 cores da rampa, arredondada', () => {
    const black = { kind: 'linear' as const, stops: [{ color: '#000000', position: 0 }, { color: '#ffffff', position: 255 }], overflow: 'repeat' as const, linearRGB: false, matrix: IDENTITY };
    // A rampa preto-branco tem o canal i em 0..255: a média é 127,5 → 128 (o original trunca a rampa: 0..255 exato).
    expect(averageRampColor(black)).toEqual({ r: 128, g: 128, b: 128, a: 255 });
    const faded = { ...black, stops: [{ color: '#ff000000', position: 0 }, { color: '#ff0000ff', position: 255 }] };
    expect(averageRampColor(faded)).toEqual({ r: 255, g: 0, b: 0, a: 128 });
    expect(averageRampColor({ ...black, stops: [{ color: '#102030', position: 0 }, { color: '#102030', position: 255 }] })).toEqual({ r: 16, g: 32, b: 48, a: 255 });
  });
});

// ---- O oráculo da norma: a cor do SVG num ponto do documento ----

/** A descrição de um gradiente do SVG para a conta da norma, escrita à parte do código sob teste: o vetor ou os círculos no espaço do gradiente e a matriz dele para o documento. */
interface NormSpec {
  readonly kind: 'linear' | 'radial';
  /** Do espaço do gradiente (o do vetor: o do usuário ou o da caixa unitária) ao documento: CTM · caixa · gradientTransform. */
  readonly toDocument: Matrix;
  readonly p1?: Point;
  readonly p2?: Point;
  readonly center?: Point;
  readonly r?: number;
  readonly focus?: Point;
  readonly fr?: number;
  readonly spread: 'pad' | 'reflect' | 'repeat';
  readonly stops: readonly SvgStop[];
}

/** O `s` do ponto (SVG 1.1 e `fr` do 2): linear, a projeção no vetor; radial, o maior s do cone de dois círculos com raio ≥ 0. null = o ponto fica fora do cone. */
function normRatio(spec: NormSpec, p: Point): number | null {
  const inv = invert(spec.toDocument)!;
  const q = applyMatrix(inv, p);
  if (spec.kind === 'linear') {
    const [u, w] = [[spec.p2![0] - spec.p1![0], spec.p2![1] - spec.p1![1]], [q[0] - spec.p1![0], q[1] - spec.p1![1]]];
    return (w[0]! * u[0]! + w[1]! * u[1]!) / (u[0]! * u[0]! + u[1]! * u[1]!);
  }
  const [f, c, r0, r1] = [spec.focus!, spec.center!, spec.fr ?? 0, spec.r!];
  const [cd, pd, dr] = [[c[0] - f[0], c[1] - f[1]], [q[0] - f[0], q[1] - f[1]], r1 - r0];
  const a = cd[0]! * cd[0]! + cd[1]! * cd[1]! - dr * dr;
  const b = pd[0]! * cd[0]! + pd[1]! * cd[1]! + r0 * dr;
  const k = pd[0]! * pd[0]! + pd[1]! * pd[1]! - r0 * r0;
  const roots = Math.abs(a) < 1e-12 ? (b === 0 ? [] : [k / (2 * b)]) : (() => {
    const disc = b * b - a * k;
    return disc < 0 ? [] : [(b + Math.sqrt(disc)) / a, (b - Math.sqrt(disc)) / a];
  })();
  const valid = roots.filter((s) => r0 + s * dr >= 0);
  return valid.length === 0 ? null : Math.max(...valid);
}
/** O s depois do spread: pad prende, repeat toma a parte fracionária, reflect espelha os períodos ímpares. */
function afterSpread(s: number, spread: NormSpec['spread']): number {
  if (spread === 'pad') return Math.min(1, Math.max(0, s));
  const k = Math.floor(s);
  const f = s - k;
  return spread === 'repeat' || k % 2 === 0 ? f : 1 - f;
}
/** A cor do SVG no ponto do documento; `seam` = perto de uma emenda do Repeat (o original e o SVG discordam por uma célula de 1/256). */
function svgColorAt(spec: NormSpec, p: Point): { color: Rgba; seam: boolean } | null {
  const s = normRatio(spec, p);
  if (s === null) return null;
  const f = s - Math.floor(s);
  return { color: stopsAt(spec.stops, afterSpread(s, spec.spread)), seam: spec.spread === 'repeat' && (f < 0.02 || f > 0.98) };
}

const boxMatrix = (b: Box): Matrix => ({ a: b.maxX - b.minX, b: 0, c: 0, d: b.maxY - b.minY, tx: b.minX, ty: b.minY });
const skewX = (degrees: number): Matrix => ({ ...IDENTITY, c: Math.tan((degrees * Math.PI) / 180) });
const THREE = '<stop offset="0" stop-color="#c0392b"/><stop offset="0.45" stop-color="#e0b030" stop-opacity="0.6"/><stop offset="1" stop-color="#2c5f7c"/>';
const THREE_STOPS: SvgStop[] = [stop(0, rgba(0xc0, 0x39, 0x2b)), stop(0.45, rgba(0xe0, 0xb0, 0x30, 153)), stop(1, rgba(0x2c, 0x5f, 0x7c))];

interface NormCase {
  readonly name: string;
  readonly markup: string;
  readonly use?: Partial<SvgGradientUse>;
  readonly norm: NormSpec;
  /** Onde o caso é conferido (o documento todo por padrão). Com Reflect e Repeat, a caixa do elemento: a grade de 1/65536 da matriz soma erro a cada período, e o desenho que importa é o do elemento. */
  readonly area?: Box;
}
const AROUND_BOX: Box = { minX: 0, minY: 10, maxX: 130, maxY: 80 };
const WIDE: Box = { minX: 0, minY: 0, maxX: 120, maxY: 60 };
const CASES: readonly NormCase[] = [
  { name: 'linear padrão na caixa', markup: GRADIENT('', 'linearGradient', THREE), norm: { kind: 'linear', toDocument: boxMatrix(BOX), p1: [0, 0], p2: [1, 0], spread: 'pad', stops: THREE_STOPS } },
  { name: 'linear na diagonal da caixa', markup: GRADIENT('x1="0.1" y1="0.2" x2="0.9" y2="0.8"', 'linearGradient', THREE), norm: { kind: 'linear', toDocument: boxMatrix(BOX), p1: [0.1, 0.2], p2: [0.9, 0.8], spread: 'pad', stops: THREE_STOPS } },
  { name: 'linear userSpaceOnUse', markup: GRADIENT('gradientUnits="userSpaceOnUse" x1="20" y1="30" x2="180" y2="90"', 'linearGradient', THREE), use: { box: null }, norm: { kind: 'linear', toDocument: IDENTITY, p1: [20, 30], p2: [180, 90], spread: 'pad', stops: THREE_STOPS } },
  {
    name: 'linear com rotate e skewX no gradientTransform',
    markup: GRADIENT('gradientUnits="userSpaceOnUse" x1="20" y1="0" x2="160" y2="40" gradientTransform="rotate(30) skewX(20)"', 'linearGradient', THREE),
    use: { box: null },
    norm: { kind: 'linear', toDocument: compose(rotateAbout([0, 0], 30), skewX(20)), p1: [20, 0], p2: [160, 40], spread: 'pad', stops: THREE_STOPS },
  },
  { name: 'linear reflect', markup: GRADIENT('x2="0.3" spreadMethod="reflect"', 'linearGradient', THREE), area: AROUND_BOX, norm: { kind: 'linear', toDocument: boxMatrix(BOX), p1: [0, 0], p2: [0.3, 0], spread: 'reflect', stops: THREE_STOPS } },
  { name: 'linear repeat', markup: GRADIENT('x1="0.1" x2="0.4" y2="0.1" spreadMethod="repeat"', 'linearGradient', THREE), area: AROUND_BOX, norm: { kind: 'linear', toDocument: boxMatrix(BOX), p1: [0.1, 0], p2: [0.4, 0.1], spread: 'repeat', stops: THREE_STOPS } },
  { name: 'radial na elipse da caixa', markup: GRADIENT('', 'radialGradient', THREE), use: { box: WIDE }, norm: { kind: 'radial', toDocument: boxMatrix(WIDE), center: [0.5, 0.5], r: 0.5, focus: [0.5, 0.5], spread: 'pad', stops: THREE_STOPS } },
  {
    name: 'radial com foco dentro, na elipse',
    markup: GRADIENT('cx="0.5" cy="0.5" r="0.5" fx="0.65" fy="0.4"', 'radialGradient', THREE),
    use: { box: WIDE },
    norm: { kind: 'radial', toDocument: boxMatrix(WIDE), center: [0.5, 0.5], r: 0.5, focus: [0.65, 0.4], spread: 'pad', stops: THREE_STOPS },
  },
  {
    name: 'radial com foco do lado negativo e gradientTransform girado',
    markup: GRADIENT('gradientUnits="userSpaceOnUse" cx="100" cy="100" r="60" fx="85" fy="115" gradientTransform="rotate(-25)"', 'radialGradient', THREE),
    use: { box: null },
    norm: { kind: 'radial', toDocument: rotateAbout([0, 0], -25), center: [100, 100], r: 60, focus: [85, 115], spread: 'pad', stops: THREE_STOPS },
  },
  {
    name: 'radial com fr',
    markup: GRADIENT('gradientUnits="userSpaceOnUse" cx="100" cy="100" r="60" fr="15" fx="90" fy="100"', 'radialGradient', THREE),
    use: { box: null },
    norm: { kind: 'radial', toDocument: IDENTITY, center: [100, 100], r: 60, fr: 15, focus: [90, 100], spread: 'pad', stops: THREE_STOPS },
  },
  {
    name: 'radial com fr concêntrico',
    markup: GRADIENT('gradientUnits="userSpaceOnUse" cx="100" cy="100" r="60" fr="20"', 'radialGradient', THREE),
    use: { box: null },
    norm: { kind: 'radial', toDocument: IDENTITY, center: [100, 100], r: 60, fr: 20, focus: [100, 100], spread: 'pad', stops: THREE_STOPS },
  },
  {
    name: 'radial reflect',
    area: { minX: 40, minY: 40, maxX: 160, maxY: 160 },
    markup: GRADIENT('gradientUnits="userSpaceOnUse" cx="100" cy="100" r="30" spreadMethod="reflect"', 'radialGradient', THREE),
    use: { box: null },
    norm: { kind: 'radial', toDocument: IDENTITY, center: [100, 100], r: 30, focus: [100, 100], spread: 'reflect', stops: THREE_STOPS },
  },
  { name: 'radial repeat na caixa', markup: GRADIENT('r="0.2" spreadMethod="repeat"', 'radialGradient', THREE), area: AROUND_BOX, norm: { kind: 'radial', toDocument: boxMatrix(BOX), center: [0.5, 0.5], r: 0.2, focus: [0.5, 0.5], spread: 'repeat', stops: THREE_STOPS } },
  {
    name: 'radial com matrix no gradientTransform',
    markup: GRADIENT('gradientUnits="userSpaceOnUse" cx="90" cy="80" r="50" gradientTransform="matrix(1 0.3 -0.2 0.9 10 -5)"', 'radialGradient', THREE),
    use: { box: null },
    norm: { kind: 'radial', toDocument: { a: 1, b: 0.3, c: -0.2, d: 0.9, tx: 10, ty: -5 }, center: [90, 80], r: 50, focus: [90, 80], spread: 'pad', stops: THREE_STOPS },
  },
  {
    name: 'a caixa sob uma CTM girada e escalada',
    markup: GRADIENT('x1="0.1" x2="0.9" y2="0.3"', 'linearGradient', THREE),
    use: { ctm: compose(translation(50, 40), compose(rotateAbout([0, 0], 20), scaleAbout([0, 0], 1.5, 0.8))) },
    norm: { kind: 'linear', toDocument: compose(compose(translation(50, 40), compose(rotateAbout([0, 0], 20), scaleAbout([0, 0], 1.5, 0.8))), boxMatrix(BOX)), p1: [0.1, 0], p2: [0.9, 0.3], spread: 'pad', stops: THREE_STOPS },
  },
];

describe('as cores do gradiente importado contra a norma do SVG', () => {
  it('as cores batem com a norma do SVG em pontos do elemento (linear, radial, elipse, foco, fr, Reflect, Repeat, transform, caixa)', () => {
    for (const c of CASES) {
      const g = gradientOf(c.markup, c.use);
      let compared = 0;
      let worst = 0;
      let worstAt = '';
      const area = c.area ?? { minX: -30, minY: -30, maxX: 260, maxY: 230 };
      for (let y = area.minY; y <= area.maxY; y += 4) {
        for (let x = area.minX; x <= area.maxX; x += 4) {
          const want = svgColorAt(c.norm, [x, y]);
          if (!want || want.seam) continue;
          // O foco e o centro têm a cor numa ponta de agulha: fora a vizinhança de 2 px.
          const focus = c.norm.focus ? applyMatrix(c.norm.toDocument, c.norm.focus) : null;
          if (focus && Math.hypot(x - focus[0], y - focus[1]) < 2) continue;
          const got = gradientColorAt(g, [x, y]);
          const error = Math.max(...channels(got).map((v, k) => Math.abs(v - channels(want.color)[k]!)));
          compared++;
          if (error > worst) [worst, worstAt] = [error, `(${x}, ${y}) quer ${JSON.stringify(channels(want.color).map(Math.round))} veio ${JSON.stringify(channels(got))}`];
        }
      }
      // Centenas de pontos de cada caso entram na conta, e nenhum passa de 3 por canal.
      expect(compared, c.name).toBeGreaterThan(300);
      expect(worst, `${c.name}: ${worstAt}`).toBeLessThanOrEqual(3);
    }
  });

  it('o avaliador da norma enxerga o erro: uma matriz um pixel fora, ou outro spread, passa de 3', () => {
    const c = CASES[0]!;
    const g = gradientOf(c.markup, c.use);
    const worstWith = (norm: NormSpec): number => {
      let worst = 0;
      for (let y = 10; y <= 80; y += 5) {
        for (let x = 0; x <= 120; x += 5) {
          const want = svgColorAt(norm, [x, y]);
          if (!want) continue;
          worst = Math.max(worst, ...channels(gradientColorAt(g, [x, y])).map((v, k) => Math.abs(v - channels(want.color)[k]!)));
        }
      }
      return worst;
    };
    expect(worstWith(c.norm)).toBeLessThanOrEqual(3);
    expect(worstWith({ ...c.norm, toDocument: { ...c.norm.toDocument, tx: c.norm.toDocument.tx + 4 } })).toBeGreaterThan(3);
    expect(worstWith({ ...c.norm, spread: 'repeat', p2: [0.5, 0] })).toBeGreaterThan(3);
  });
});
