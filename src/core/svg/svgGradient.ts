// Os gradientes do SVG: as paradas do original, os servidores de pintura por id (href, paradas pela cascata) e a conversão de um `linearGradient` ou `radialGradient` no
// `Gradient` do original (matriz, foco, Overflow). Puro e determinístico: nada lança, nada muta o que recebe e nenhuma função recursa (a cadeia de `href` e a árvore de ancestrais
// são percorridas por laço). 
import { compose, IDENTITY, type Matrix } from '../affine';
import { toColor, type Rgba } from '../color';
import { gridMatrix, roundHalfUp } from '../fixedMatrix';
import type { Box } from '../geometry';
import { FOCAL_POINT_MAX, GRADIENT_HALF_PX, GRADIENT_SIZE_PX, gradientRamp, gradientSpan, MAX_STOPS, REPEAT_SCALE, type Gradient, type GradientOverflow } from '../gradient';
import { attributeOf, type XmlElement, type XmlNode } from '../xml';
import { parseTransform, readLength, resolveLength, type ReadLength, type Viewport } from './svgGeometry';
import { computeStyle, INITIAL_SVG_STYLE, type CssRule, type SvgStyle } from './svgStyle';

const SVG_NS = 'http://www.w3.org/2000/svg';
const XLINK_NS = 'http://www.w3.org/1999/xlink';

/** Parada normalizada: offset 0–1 não decrescente; cor com o alfa (0–255, pode ser fracionário) já multiplicado pela stop-opacity. */
export interface SvgStop {
  readonly offset: number;
  readonly color: Rgba;
}

/** Quantas listas distintas de mais de 15 paradas de um arquivo usam a escolha ótima (a conta custa dezenas de ms cada): as outras, a uniforme. */
export const SVG_STOP_REDUCTION_LIMIT = 64;

// ---- Os servidores de pintura por id ----

export type SvgSpread = 'pad' | 'reflect' | 'repeat';
export type SvgGradientAttribute = 'x1' | 'y1' | 'x2' | 'y2' | 'cx' | 'cy' | 'r' | 'fx' | 'fy' | 'fr';

/** O gradiente resolvido (href seguido, inválidos descartados), ainda no espaço dele; a geometria fica lida uma vez (a % só se resolve no uso, que sabe as unidades e o viewport), nunca relida por uso. */
export interface SvgGradientDef {
  readonly id: string;
  readonly kind: 'linear' | 'radial';
  readonly units: 'objectBoundingBox' | 'userSpaceOnUse';
  readonly transform: Matrix;
  readonly spread: SvgSpread;
  readonly stops: readonly SvgStop[];
  /** Só o que o arquivo especificou (com comprimento que lê): o que falta vale o padrão da norma, na conta do uso. */
  readonly geometry: Readonly<Partial<Record<SvgGradientAttribute, ReadLength>>>;
  /** `color-interpolation` computada do elemento (só a nota, o Linear RGB do original não é ligado por ela). */
  readonly linearRGB: boolean;
}

export type PaintServer = { readonly kind: 'gradient'; readonly def: SvgGradientDef } | { readonly kind: 'unsupported' } | { readonly kind: 'missing' };

/** O que o `collect` juntou numa passada: o primeiro elemento de cada id (namespace SVG ou nenhum) e o pai de cada elemento. */
export interface SvgTree {
  readonly ids: ReadonlyMap<string, XmlElement>;
  readonly parents: ReadonlyMap<XmlElement, XmlElement>;
}

/** Não lidos (nota `paint`): o servidor existe, mas é de outro ou fora do escopo. */
const UNSUPPORTED_SERVERS = new Set(['pattern', 'meshgradient', 'meshGradient', 'hatch']);
const LINEAR_ATTRIBUTES: readonly SvgGradientAttribute[] = ['x1', 'y1', 'x2', 'y2'];
const RADIAL_ATTRIBUTES: readonly SvgGradientAttribute[] = ['cx', 'cy', 'r', 'fx', 'fy', 'fr'];
/** O viewport do espaço da caixa unitária (objectBoundingBox): a % é a fração dela. */
const UNIT_BOX_VIEWPORT: Viewport = { width: 1, height: 1 };
const isGradientElement = (el: XmlElement): boolean => (el.ns === null || el.ns === SVG_NS) && (el.local === 'linearGradient' || el.local === 'radialGradient');
const isStopElement = (el: XmlNode): el is XmlElement => el.kind === 'element' && el.local === 'stop' && (el.ns === null || el.ns === SVG_NS);

/** O que um elemento da cadeia de `href` especifica (só o válido); `stopsFrom` é o elemento quando ele tem algum filho `stop`. */
interface Specified {
  readonly units?: SvgGradientDef['units'];
  readonly transform?: Matrix;
  readonly spread?: SvgSpread;
  readonly geometry: Readonly<Partial<Record<SvgGradientAttribute, ReadLength>>>;
  readonly stopsFrom?: XmlElement;
}
const NOTHING: Specified = { geometry: {} };

/** `top` na frente de `below`: o que o de cima especifica vale, o resto é do de baixo. */
function inFront(top: Specified, below: Specified): Specified {
  const units = top.units ?? below.units;
  const transform = top.transform ?? below.transform;
  const spread = top.spread ?? below.spread;
  const stopsFrom = top.stopsFrom ?? below.stopsFrom;
  return {
    ...(units !== undefined ? { units } : {}),
    ...(transform !== undefined ? { transform } : {}),
    ...(spread !== undefined ? { spread } : {}),
    geometry: { ...below.geometry, ...top.geometry },
    ...(stopsFrom !== undefined ? { stopsFrom } : {}),
  };
}

/** O que `el` especifica (atributos válidos; a geometria só a do tipo dele). */
function specifiedBy(el: XmlElement): Specified {
  const word = <T extends string>(name: string, ...allowed: T[]): T | undefined => {
    const value = attributeOf(el, name)?.trim();
    return allowed.find((w) => w === value);
  };
  const units = word('gradientUnits', 'objectBoundingBox', 'userSpaceOnUse');
  const spread = word('spreadMethod', 'pad', 'reflect', 'repeat');
  const text = attributeOf(el, 'gradientTransform');
  const transform = text === undefined ? null : parseTransform(text);
  const geometry: Partial<Record<SvgGradientAttribute, ReadLength>> = {};
  for (const name of el.local === 'linearGradient' ? LINEAR_ATTRIBUTES : RADIAL_ATTRIBUTES) {
    // O texto é lido aqui, uma vez por elemento: o uso só resolve a %, sem reler o atributo (um atributo de megabytes usado por milhares de elementos).
    const length = readLength(attributeOf(el, name));
    // r e fr negativos são inválidos (a norma); comprimento que não é finito também.
    if (length !== null && Number.isFinite(length.value) && !((name === 'r' || name === 'fr') && length.value < 0)) geometry[name] = length;
  }
  return {
    ...(units !== undefined ? { units } : {}),
    ...(transform !== null ? { transform } : {}),
    ...(spread !== undefined ? { spread } : {}),
    geometry,
    ...(el.children.some((c) => isStopElement(c)) ? { stopsFrom: el } : {}),
  };
}

const NUMBER_OR_PERCENT = /^\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)(%?)\s*$/;
/** O `offset` de uma parada: número ou porcentagem; inválido vale 0. Quem chama o prende em 0–1 e o impede de descer. */
function stopOffset(text: string | undefined): number {
  const m = text === undefined ? null : NUMBER_OR_PERCENT.exec(text);
  if (!m) return 0;
  const value = Number(m[1]) / (m[2] === '%' ? 100 : 1);
  return Number.isFinite(value) ? value : 0;
}

/** O estilo computado de um elemento do arquivo (extraído do paintServerTable): os ancestrais, da raiz para baixo, memorizados; as notas de propriedade ignorada saem no desenho, aqui ficam mudas. */
export function treeStyleTable(tree: SvgTree, sheet: readonly CssRule[]): (el: XmlElement) => SvgStyle {
  const styles = new Map<XmlElement, SvgStyle>();
  return (el) => {
    const chain: XmlElement[] = [];
    let at: XmlElement | undefined = el;
    while (at !== undefined && !styles.has(at)) {
      chain.push(at);
      at = tree.parents.get(at);
    }
    let style = at === undefined ? INITIAL_SVG_STYLE : styles.get(at)!;
    for (let k = chain.length - 1; k >= 0; k--) {
      style = computeStyle(chain[k]!, style, sheet, () => {});
      styles.set(chain[k]!, style);
    }
    return styles.get(el)!;
  };
}

/** O `href` do elemento: o sem namespace vence o `xlink:href`; sem espaços nas pontas. */
export function hrefOf(el: XmlElement): string | undefined {
  return (attributeOf(el, 'href') ?? attributeOf(el, 'href', XLINK_NS))?.trim();
}

/**
 * Os servidores de pintura por id (D1, D2, D5), memorizados; nunca lança e não recursa. O id acha o primeiro elemento do documento com ele: `linearGradient` e `radialGradient` viram o
 * gradiente resolvido; `pattern`, malhas e `hatch` são `unsupported`; qualquer outra coisa (ou nada) é `missing`. O `href` (sem namespace vence o `xlink:href`; só vale para outro gradiente)
 * é seguido por laço e para no primeiro elemento repetido (ciclo): `gradientUnits`, `gradientTransform` e `spreadMethod` herdam de qualquer tipo, as paradas do primeiro que tem alguma, a
 * geometria só do mesmo tipo; valor inválido é como ausente. A cadeia toda custa uma passada: o resolvido de cada elo fica guardado.
 */
export function paintServerTable(tree: SvgTree, sheet: readonly CssRule[]): (id: string) => PaintServer {
  const servers = new Map<string, PaintServer>();
  const resolved = new Map<XmlElement, Specified>();
  const stopLists = new Map<XmlElement, readonly SvgStop[]>();

  const styleOf = treeStyleTable(tree, sheet);

  /** O gradiente para onde o `href` de `el` aponta, ou undefined (sem `href`, de outro arquivo, id que falta ou que não é gradiente). */
  const next = (el: XmlElement): XmlElement | undefined => {
    const href = hrefOf(el);
    if (href === undefined || !href.startsWith('#')) return undefined;
    const target = tree.ids.get(href.slice(1));
    return target !== undefined && isGradientElement(target) ? target : undefined;
  };

  /** O que a cadeia de `href` de `start` especifica, os mais perto na frente. */
  const specifiedAlong = (start: XmlElement): Specified => {
    const had = resolved.get(start);
    if (had) return had;
    const path: XmlElement[] = [];
    const where = new Map<XmlElement, number>();
    let at: XmlElement | undefined = start;
    while (at !== undefined && !resolved.has(at) && !where.has(at)) {
      where.set(at, path.length);
      path.push(at);
      at = next(at);
    }
    let base = NOTHING;
    let tail = path.length;
    if (at !== undefined && where.has(at)) {
      // Um ciclo (de `at` até o fim do caminho): cada elo o vê a partir dele mesmo, e o que fica antes do laço (a cauda) entra pelo primeiro elo do laço.
      const ring = path.slice(where.get(at)!);
      const own = ring.map(specifiedBy);
      const after: Specified[] = new Array(ring.length + 1);
      after[ring.length] = NOTHING;
      for (let k = ring.length - 1; k >= 0; k--) after[k] = inFront(own[k]!, after[k + 1]!);
      let before = NOTHING;
      for (let k = 0; k < ring.length; k++) {
        resolved.set(ring[k]!, inFront(after[k]!, before));
        before = inFront(before, own[k]!);
      }
      tail = where.get(at)!;
      base = resolved.get(ring[0]!)!;
    } else if (at !== undefined) base = resolved.get(at)!;
    for (let k = tail - 1; k >= 0; k--) {
      base = inFront(specifiedBy(path[k]!), base);
      resolved.set(path[k]!, base);
    }
    return resolved.get(start)!;
  };

  /** As paradas de um gradiente (só os filhos `stop` dele), com a cascata: `stop-color` e `stop-opacity` não herdam, a `color` vem do gradiente e dos ancestrais dele. */
  const stopsOf = (gradient: XmlElement): readonly SvgStop[] => {
    const had = stopLists.get(gradient);
    if (had) return had;
    const parent = styleOf(gradient);
    const out: SvgStop[] = [];
    let last = 0;
    for (const child of gradient.children) {
      if (!isStopElement(child)) continue;
      const style = computeStyle(child, parent, sheet, () => {});
      last = Math.max(last, Math.min(1, Math.max(0, stopOffset(attributeOf(child, 'offset')))));
      out.push({ offset: last, color: { ...style.stopColor, a: style.stopColor.a * style.stopOpacity } });
    }
    stopLists.set(gradient, out);
    return out;
  };

  return (id) => {
    const had = servers.get(id);
    if (had) return had;
    const el = tree.ids.get(id);
    let server: PaintServer = { kind: 'missing' };
    if (el !== undefined && isGradientElement(el)) {
      const spec = specifiedAlong(el);
      const kind = el.local === 'linearGradient' ? 'linear' : 'radial';
      const own = kind === 'linear' ? LINEAR_ATTRIBUTES : RADIAL_ATTRIBUTES;
      const geometry: Partial<Record<SvgGradientAttribute, ReadLength>> = {};
      for (const name of own) if (spec.geometry[name] !== undefined) geometry[name] = spec.geometry[name]!;
      server = {
        kind: 'gradient',
        def: {
          id,
          kind,
          units: spec.units ?? 'objectBoundingBox',
          transform: spec.transform ?? IDENTITY,
          spread: spec.spread ?? 'pad',
          stops: spec.stopsFrom ? stopsOf(spec.stopsFrom) : [],
          geometry,
          linearRGB: styleOf(el).linearRGB,
        },
      };
    } else if (el !== undefined && (el.ns === null || el.ns === SVG_NS) && UNSUPPORTED_SERVERS.has(el.local)) server = { kind: 'unsupported' };
    servers.set(id, server);
    return server;
  };
}

// ---- As paradas do original ----

/** Ponteiros do original ainda sem a opacidade do uso: posição inteira 0–255 não decrescente; cor RGBA (na redução, os quatro canais inteiros; direto, o alfa pode ser fracionário). */
export interface ReducedStops {
  readonly stops: readonly { readonly position: number; readonly color: Rgba }[];
  readonly reduced: boolean;
}

const CELLS = 256;
/** As MAX_STOPS posições da escolha uniforme: `round(k × 255 / 14)`. */
const uniformPositions = (): number[] => Array.from({ length: MAX_STOPS }, (_, k) => Math.round((k * (CELLS - 1)) / (MAX_STOPS - 1)));
/** Maior que qualquer erro (por canal, no máximo 255): "impossível" na programação dinâmica. */
const NO_FIT = 1000;

/** A cor de uma amostra (r, g, b, a) em `t` (norma: interpolação linear por canal, alfa incluído, sem pré-multiplicar; no offset de duas paradas vale a de depois), arredondada por canal. */
function sampleRamp(stops: readonly SvgStop[]): Int32Array {
  const out = new Int32Array(CELLS * 4);
  let k = -1;
  for (let i = 0; i < CELLS; i++) {
    const t = i / (CELLS - 1);
    // O ponteiro anda junto com `t`: a lista inteira é lida uma vez (200.000 paradas custam o mesmo que 200.000 passos).
    while (k + 1 < stops.length && stops[k + 1]!.offset <= t) k++;
    const first = stops[0]!.color;
    const [a, b] = k < 0 ? [{ offset: 0, color: first }, { offset: 0, color: first }] : [stops[k]!, stops[Math.min(k + 1, stops.length - 1)]!];
    const f = k >= 0 && k + 1 < stops.length ? (t - a.offset) / (b.offset - a.offset) : 0;
    const mix = (x: number, y: number): number => Math.round(x + (y - x) * f);
    out.set([mix(a.color.r, b.color.r), mix(a.color.g, b.color.g), mix(a.color.b, b.color.b), mix(a.color.a, b.color.a)], i * 4);
  }
  return out;
}

/**
 * As posições (até MAX_STOPS, distintas e crescentes) que minimizam o maior erro por canal entre a rampa do original (a mesma truncagem de `gradientRamp`; antes da primeira posição a cor
 * dela, depois da última a da última) e as amostras. Programação dinâmica sobre o erro de cada trecho (a, b), calculado uma vez. Empate: menos paradas, depois as posições menores.
 */
function optimalPositions(sample: Int32Array): number[] {
  const diff = (i: number, j: number): number => Math.max(Math.abs(sample[i * 4]! - sample[j * 4]!), Math.abs(sample[i * 4 + 1]! - sample[j * 4 + 1]!), Math.abs(sample[i * 4 + 2]! - sample[j * 4 + 2]!), Math.abs(sample[i * 4 + 3]! - sample[j * 4 + 3]!));
  /** O erro das células entre as posições a < b quando elas são ponteiros vizinhos (a interpolação truncada de `gradientRamp`); a conta para na célula que passa de `cap` e devolve cap + 1. */
  const segment = (a: number, b: number, cap: number): number => {
    const m = b - a;
    let worst = 0;
    for (let channel = 0; channel < 4; channel++) {
      const from = sample[a * 4 + channel]!;
      const delta = sample[b * 4 + channel]! - from;
      for (let i = a + 1; i < b; i++) {
        const e = Math.abs(from + Math.trunc((delta * (i - a)) / m) - sample[i * 4 + channel]!);
        if (e > worst) {
          worst = e;
          if (worst > cap) return cap + 1;
        }
      }
    }
    return worst;
  };
  const before: number[] = Array.from({ length: CELLS }, (_, q) => {
    let worst = 0;
    for (let i = 0; i < q; i++) worst = Math.max(worst, diff(i, q));
    return worst;
  });
  const after: number[] = Array.from({ length: CELLS }, (_, q) => {
    let worst = 0;
    for (let i = q + 1; i < CELLS; i++) worst = Math.max(worst, diff(i, q));
    return worst;
  });
  // O teto de erro de um trecho: o da escolha uniforme. A ótima nunca erra mais que ela, então um trecho acima disso não entra em solução nenhuma e a conta dele pode parar cedo
  // (nas rampas suaves, que são as de verdade, quase todos os trechos longos).
  const spread = uniformPositions();
  let cap = Math.max(before[spread[0]!]!, after[spread[spread.length - 1]!]!);
  for (let k = 0; k + 1 < spread.length; k++) cap = Math.max(cap, segment(spread[k]!, spread[k + 1]!, Infinity));
  // O erro de cada trecho (a, b), calculado uma vez.
  const between = new Uint16Array(CELLS * CELLS);
  for (let a = 0; a < CELLS - 2; a++) for (let b = a + 2; b < CELLS; b++) between[a * CELLS + b] = segment(a, b, cap);
  // fit[k][a]: o menor maior erro de `k` ponteiros que começam em a (inclusive) até o fim da rampa.
  const fit: Int16Array[] = [new Int16Array(CELLS).fill(NO_FIT), Int16Array.from(after)];
  for (let k = 2; k <= MAX_STOPS; k++) {
    const row = new Int16Array(CELLS).fill(NO_FIT);
    const previous = fit[k - 1]!;
    for (let a = 0; a < CELLS; a++) {
      let best = NO_FIT;
      for (let b = a + 1; b < CELLS; b++) {
        const e = Math.max(between[a * CELLS + b]!, previous[b]!);
        if (e < best) best = e;
      }
      row[a] = best;
    }
    fit.push(row);
  }
  // O número de ponteiros de menor erro; empate, o menor número.
  let [bestCount, bestError] = [1, NO_FIT];
  for (let k = 1; k <= MAX_STOPS; k++) {
    let errorK = NO_FIT;
    for (let q = 0; q < CELLS; q++) errorK = Math.min(errorK, Math.max(before[q]!, fit[k]![q]!));
    if (errorK < bestError) [bestCount, bestError] = [k, errorK];
  }
  // As posições menores que cumprem o erro ótimo: a primeira, depois cada seguinte, sempre a menor que ainda deixa o resto caber.
  const positions: number[] = [];
  for (let q = 0; q < CELLS; q++) {
    if (Math.max(before[q]!, fit[bestCount]![q]!) <= bestError) {
      positions.push(q);
      break;
    }
  }
  for (let remaining = bestCount - 1; remaining >= 1; remaining--) {
    const last = positions[positions.length - 1]!;
    for (let b = last + 1; b < CELLS; b++) {
      if (between[last * CELLS + b]! <= bestError && fit[remaining]![b]! <= bestError) {
        positions.push(b);
        break;
      }
    }
  }
  return positions;
}

/**
 * Os ponteiros do original de uma lista de paradas do SVG (2 ou mais). Até MAX_STOPS, um por um, na posição `round(offset × 255)` (meio para cima; posições iguais valem: o corte seco). Acima,
 * a lista é amostrada em offset i/255 (i = 0 a 255) e fica com no máximo MAX_STOPS posições: a escolha ótima (`optimal`, padrão true), a que minimiza o maior erro por canal contra a amostra,
 * ou a uniforme (`round(k × 255/14)`, k = 0 a 14). Uma só posição ótima vira duas iguais, em 0 e 255.
 */
export function reducedStops(stops: readonly SvgStop[], optimal = true): ReducedStops {
  if (stops.length <= MAX_STOPS) {
    const direct = stops.map((s) => ({ position: Math.max(0, Math.min(255, roundHalfUp(s.offset * 255))), color: s.color }));
    return { stops: direct.length === 1 ? [direct[0]!, { position: 255, color: direct[0]!.color }] : direct, reduced: false };
  }
  const sample = sampleRamp(stops);
  const colorAt = (position: number): Rgba => ({ r: sample[position * 4]!, g: sample[position * 4 + 1]!, b: sample[position * 4 + 2]!, a: sample[position * 4 + 3]! });
  const positions = optimal ? optimalPositions(sample) : uniformPositions();
  const chosen = positions.map((position) => ({ position, color: colorAt(position) }));
  return { stops: chosen.length === 1 ? [{ position: 0, color: chosen[0]!.color }, { position: 255, color: chosen[0]!.color }] : chosen, reduced: true };
}

/** Quem reduz as paradas de um gradiente (`stopReducer`); `remap` > 0 as leva para `remap + offset × (1 − remap)` (o `fr` do SVG), sem o chamador refazer a lista a cada uso. */
export type StopReducer = (stops: readonly SvgStop[], remap?: number) => ReducedStops;

/** Leva ponteiros do original já reduzidos para `remap + posição × (1 − remap)`: as cores ficam e só a posição passa por mais um arredondamento (meio para cima); O(15), nada guardado por remap. */
function remapReduced(base: ReducedStops, remap: number): ReducedStops {
  return { reduced: base.reduced, stops: base.stops.map((s) => ({ position: Math.max(0, Math.min(255, roundHalfUp(255 * remap + s.position * (1 - remap)))), color: s.color })) };
}

/**
 * `reducedStops` memorizado, com o teto de reduções ótimas distintas (as demais usam a uniforme); um por leitura de arquivo. A memória é por duas chaves: a identidade da lista (o mesmo
 * gradiente usado muitas vezes custa uma consulta, não a lista inteira de novo) e, quando ela falha, o conteúdo (gradientes distintos com a mesma lista reduzem uma vez). O `remap` do `fr`
 * nunca entra na memória: muda a cada uso (a % do `r` depende do viewport, o `fr` em px não), então a lista se reduz sem ele e o remap só desloca as até 15 posições já reduzidas.
 */
export function stopReducer(limit = SVG_STOP_REDUCTION_LIMIT): StopReducer {
  const done = new Map<string, ReducedStops>();
  const byList = new WeakMap<readonly SvgStop[], ReducedStops>();
  let optimal = 0;
  const reduced = (stops: readonly SvgStop[]): ReducedStops => {
    const seen = byList.get(stops);
    if (seen) return seen;
    const key = stops.map((s) => `${s.offset},${s.color.r},${s.color.g},${s.color.b},${s.color.a}`).join(';');
    let made = done.get(key);
    if (!made) {
      const useOptimal = optimal < limit;
      if (useOptimal) optimal++;
      made = reducedStops(stops, useOptimal);
      done.set(key, made);
    }
    byList.set(stops, made);
    return made;
  };
  return (stops, remap = 0) => {
    // Até 15 paradas já são O(15) e exatas: o offset remapeado vai direto à posição, sem a segunda quantização.
    if (stops.length <= MAX_STOPS) return reducedStops(remap > 0 ? stops.map((s) => ({ offset: remap + s.offset * (1 - remap), color: s.color })) : stops);
    const base = reduced(stops);
    return remap > 0 ? remapReduced(base, remap) : base;
  };
}

// ---- A conversão no gradiente do original ----

/** Repeat/Reflect com mais períodos que isto sobre o que pintam viram a cor média da rampa (senão o palco montaria milhões de paradas). */
export const SVG_GRADIENT_PERIOD_LIMIT = 256;
/** O teto da escala (a–d) da matriz do gradiente: o do ponto fixo 16.16. */
export const SVG_GRADIENT_MATRIX_LIMIT = 32768;
/** O teto da translação (tx, ty) da matriz do gradiente, em px. */
export const SVG_GRADIENT_TRANSLATE_LIMIT = 1_000_000;

/** Onde o gradiente é usado. */
export interface SvgGradientUse {
  /** O espaço do usuário do elemento (com o `transform` dele) para o documento. */
  readonly ctm: Matrix;
  /** A caixa justa do elemento no espaço do usuário dele (`commandsBox`); só o `objectBoundingBox` a usa. */
  readonly box: Box | null;
  /** O viewport das porcentagens do `userSpaceOnUse`. */
  readonly viewport: Viewport;
  /** `fill-opacity` (ou `stroke-opacity`) vezes o produto das `opacity` das cadeias (D7): multiplica o alfa de cada ponteiro, com um arredondamento só. */
  readonly opacity: number;
}
export type SvgGradientNote = 'stops' | 'focal' | 'focalRadius' | 'colorInterpolation';
export type SvgGradientPaint =
  /** Os ponteiros canônicos (`toColor`), a matriz na grade, `focalPoint` só quando ≠ 0 e Linear RGB desligado. */
  | { readonly kind: 'gradient'; readonly gradient: Gradient }
  /** Uma parada só, vetor ou raio zero, ou a matriz que some na grade do original: a cor sólida (o alfa já leva a opacidade). */
  | { readonly kind: 'color'; readonly rgba: Rgba }
  /** Nenhuma parada: não pinta nada (nem a reserva). */
  | { readonly kind: 'none' }
  /** Sem área (caixa sem largura ou altura, `gradientTransform` singular, matriz fora do teto): quem chama usa a reserva ou nada. */
  | { readonly kind: 'degenerate' };

const OVERFLOWS: Readonly<Record<SvgSpread, GradientOverflow>> = { pad: 'extend', reflect: 'reflect', repeat: 'repeat' };

/**
 * O gradiente do SVG num uso (D3, D4, D7, D9): a matriz que leva o quadrado do original (±819,2) ao documento (`CTM · caixa · gradientTransform · gradiente`, uma vez na grade do original), o foco,
 * o ápice do cone com `fr`, as paradas (direto ou reduzidas, com a opacidade) e o Overflow; as notas dizem o que foi aproximado. Puro: nada lança e o que recebe não muda.
 */
export function svgGradientPaint(def: SvgGradientDef, use: SvgGradientUse, reduce: StopReducer): { readonly paint: SvgGradientPaint; readonly notes: readonly SvgGradientNote[] } {
  const done = (paint: SvgGradientPaint, notes: readonly SvgGradientNote[] = []) => ({ paint, notes });
  const degenerate = done({ kind: 'degenerate' });
  if (def.stops.length === 0) return done({ kind: 'none' });
  const last = def.stops[def.stops.length - 1]!.color;
  const solid = done({ kind: 'color', rgba: { r: last.r, g: last.g, b: last.b, a: Math.max(0, Math.min(255, Math.round(last.a * use.opacity))) } });
  if (def.stops.length === 1) return solid;

  // O espaço do vetor: a caixa unitária (objectBoundingBox) ou o do usuário.
  const boxed = def.units === 'objectBoundingBox';
  const viewport = boxed ? UNIT_BOX_VIEWPORT : use.viewport;
  // O que o arquivo não especificou vale o padrão da norma, sempre em % (`fallback`); o que especificou já vem lido.
  const length = (name: SvgGradientAttribute, axis: 'x' | 'y' | 'other', fallback: number): number => resolveLength(def.geometry[name] ?? { value: fallback, percent: true }, axis, viewport);
  let place: Matrix = use.ctm;
  if (boxed) {
    const box = use.box;
    if (!box || !Number.isFinite(box.minX + box.minY + box.maxX + box.maxY)) return degenerate;
    const [w, h] = [box.maxX - box.minX, box.maxY - box.minY];
    if (!(w > 0) || !(h > 0)) return degenerate;
    place = compose(place, { a: w, b: 0, c: 0, d: h, tx: box.minX, ty: box.minY });
  }
  const g = def.transform;
  if (!(Math.abs(g.a * g.d - g.b * g.c) >= 1e-12)) return degenerate;
  place = compose(place, g);

  let gradientSpace: Matrix;
  let focal = 0;
  let focalOutside = false;
  let approximated = false;
  let remap = 0;
  if (def.kind === 'linear') {
    const [x1, y1, x2, y2] = [length('x1', 'x', 0), length('y1', 'y', 0), length('x2', 'x', 100), length('y2', 'y', 0)];
    const [ux, uy] = [x2 - x1, y2 - y1];
    if (ux === 0 && uy === 0) return solid;
    // O quadrado do original vai de P1 a P2 em x, e as linhas de mesma cor ficam perpendiculares ao vetor.
    gradientSpace = { a: ux / GRADIENT_SIZE_PX, b: uy / GRADIENT_SIZE_PX, c: -uy / GRADIENT_SIZE_PX, d: ux / GRADIENT_SIZE_PX, tx: (x1 + x2) / 2, ty: (y1 + y2) / 2 };
  } else {
    const [cx, cy, r] = [length('cx', 'x', 50), length('cy', 'y', 50), length('r', 'other', 50)];
    if (r === 0) return solid;
    const fx = def.geometry.fx !== undefined ? length('fx', 'x', 50) : cx;
    const fy = def.geometry.fy !== undefined ? length('fy', 'y', 50) : cy;
    let fr = length('fr', 'other', 0);
    if (fr >= r) {
      fr = 0;
      approximated = true;
    }
    // O cone do SVG (círculo do foco de raio fr até o círculo de raio r) é, reparametrizado, o do original com o foco no ápice A, onde o raio zera.
    let [ax, ay] = [fx, fy];
    if (fr > 0) {
      const s0 = -fr / (r - fr);
      [ax, ay] = [fx + s0 * (cx - fx), fy + s0 * (cy - fy)];
      remap = fr / r;
      if (def.spread !== 'pad') approximated = true;
    }
    let [dx, dy] = [ax - cx, ay - cy];
    let rho = Math.hypot(dx, dy) / r;
    if (rho > 1 + 1e-9) {
      // Foco fora do círculo: a borda, na mesma direção (SVG 1.1).
      focalOutside = true;
      [dx, dy] = [dx / rho, dy / rho];
    }
    rho = Math.min(rho, 1);
    focal = Math.min(FOCAL_POINT_MAX, Math.round(FOCAL_POINT_MAX * rho));
    let theta = 0;
    if (focal !== 0) {
      theta = Math.atan2(dy, dx);
      // O eixo x do gradiente aponta para o foco; o giro fica em (−90°, 90°] e o outro lado é o foco negativo.
      if (theta > Math.PI / 2) [theta, focal] = [theta - Math.PI, -focal];
      else if (theta <= -Math.PI / 2) [theta, focal] = [theta + Math.PI, -focal];
    }
    const k = r / GRADIENT_HALF_PX;
    gradientSpace = { a: k * Math.cos(theta), b: k * Math.sin(theta), c: -k * Math.sin(theta), d: k * Math.cos(theta), tx: cx, ty: cy };
  }
  let m = compose(place, gradientSpace);
  // O Flush desenha Reflect e Repeat com a matriz inteira vezes REPEAT_SCALE: guardada dividida, o desenho fica o do SVG (e a ida e volta com o exportSvg fecha).
  if (def.spread !== 'pad') m = { a: m.a / REPEAT_SCALE, b: m.b / REPEAT_SCALE, c: m.c / REPEAT_SCALE, d: m.d / REPEAT_SCALE, tx: m.tx / REPEAT_SCALE, ty: m.ty / REPEAT_SCALE };
  if (![m.a, m.b, m.c, m.d, m.tx, m.ty].every(Number.isFinite) || [m.a, m.b, m.c, m.d].some((v) => Math.abs(v) >= SVG_GRADIENT_MATRIX_LIMIT) || [m.tx, m.ty].some((v) => Math.abs(v) > SVG_GRADIENT_TRANSLATE_LIMIT)) return degenerate;
  const matrix = gridMatrix(m);
  // Um gradiente menor que ~0,0125 px some na grade (determinante 0): a cor da última parada.
  if (Math.abs(matrix.a * matrix.d - matrix.b * matrix.c) < 1e-12) return solid;

  // O remap (fr) vai ao `reduce`, que o aplica às até 15 paradas já reduzidas: ele muda por uso (a % do r depende do viewport), então refazer ou guardar a lista por remap custaria O(paradas) por uso.
  const reduced = reduce(def.stops, remap);
  const gradient: Gradient = {
    kind: def.kind,
    stops: reduced.stops.map((s) => ({ color: toColor({ r: s.color.r, g: s.color.g, b: s.color.b, a: s.color.a * use.opacity }), position: s.position })),
    overflow: OVERFLOWS[def.spread],
    linearRGB: false,
    matrix,
    ...(focal !== 0 ? { focalPoint: focal } : {}),
  };
  const notes: SvgGradientNote[] = [];
  if (reduced.reduced) notes.push('stops');
  if (focalOutside) notes.push('focal');
  if (approximated) notes.push('focalRadius');
  if (def.linearRGB) notes.push('colorInterpolation');
  return done({ kind: 'gradient', gradient }, notes);
}

/** D8: os períodos que o Repeat ou o Reflect cobre na caixa (do documento); 1 no Extend; o que não é finito, Infinity. */
export function gradientPeriods(g: Gradient, box: Box): number {
  if (g.overflow === 'extend') return 1;
  const { from, to } = gradientSpan(g, box);
  const periods = Math.max(1, Math.ceil(to) - Math.floor(from));
  return Number.isFinite(periods) ? periods : Infinity;
}

/** D8: a média por canal das 256 cores da rampa, arredondada. */
export function averageRampColor(g: Gradient): Rgba {
  const sum = { r: 0, g: 0, b: 0, a: 0 };
  for (const c of gradientRamp(g)) {
    sum.r += c.r;
    sum.g += c.g;
    sum.b += c.b;
    sum.a += c.a;
  }
  return { r: Math.round(sum.r / CELLS), g: Math.round(sum.g / CELLS), b: Math.round(sum.b / CELLS), a: Math.round(sum.a / CELLS) };
}
