// Que pixel de origem cada pixel do desenho mostra num bitmap sem Allow smoothing, escalado e em posição com fração de pixel. Como o original (medido no
// palco a 100% e na exportação em PNG), não é o vizinho mais próximo do centro do pixel com a matriz exata; três arredondamentos mudam a coluna:
//   1. a posição de cada instância da cadeia (a do palco, a do bitmap dentro do símbolo) vai para a grade de 1/4 de pixel do dispositivo; o
//      preenchimento de bitmap não arredonda a dele;
//   2. o passo entre pixels é o inverso da escala em 16.16, arredondado, contado desde a origem do dispositivo;
//   3. a escala do palco é o 1/20 de twip em 16.16 (3277/65536 por twip), não 1.
// O documento de telas tem outra conta (view.screens): escala 1, a raiz a 1/4 truncado, as telas filhas e as instâncias ao 1/4 mais próximo, e o Movie Clip com filtro ou
// Cache as bitmap leva o buffer dele ao pixel inteiro mais próximo, pelo canto da caixa do conteúdo (bufferShift). Grupo e Drawing Object: no documento comum somam exato
// (o escalado leva a translação do preenchimento de dentro ao twip); numa tela a soma deles vai à grade de 1/4 uma vez, como mais uma instância.
// Código puro: quem desenha (contentDraw.ts) lê a matriz do canvas, escolhe a vista e copia o bloco amostrado.
import { compose, IDENTITY, type Matrix } from './affine.ts';
import type { FrameElement } from './document';
import type { RgbaImage } from './png';
import type { DeviceRect } from './stillEdit';

/** Um nível de um eixo, de fora para dentro: escala do nível (o 16.16 da matriz), posição em px e se ela vai para a grade de 1/4 de pixel do dispositivo. */
export interface SampleLevel {
  readonly scale: number;
  readonly t: number;
  readonly snap: boolean;
  /**
   * Grupo ou Drawing Object (sem `snap`). Os níveis `group` seguidos são uma sequência. Numa tela a soma deles vai à grade de 1/4 uma vez, no fim da sequência. No documento
   * comum somam exato, e o nível sem `snap` e sem `group` logo depois (o preenchimento) leva a translação dele, vezes a escala da sequência, ao twip.
   */
  readonly group?: true;
  /** Instância com buffer de pixels (filtro ligado ou Cache as bitmap): o canto da caixa do conteúdo dela neste eixo, em px do símbolo. Só conta numa tela. */
  readonly buffer?: number;
}

/** A vista num eixo: pixels do dispositivo por px do palco e o pixel do dispositivo onde cai o 0 do palco. */
export interface SampleView {
  readonly scale: number;
  readonly origin: number;
  /**
   * Documento de telas (ausente = documento comum, a regra de sempre): as translações das telas que o contexto já trouxe, da raiz para dentro, em px do palco.
   * Com ela a cadeia começa nessas telas, o 1º nível vai a 1/4 truncado para o zero, os outros ao 1/4 mais próximo, e as contas são relativas a
   * `origin − scale × soma(screens)` (o canto do palco), não à origem que já traz a soma das telas.
   */
  readonly screens?: readonly number[];
}
export interface SampleView2 {
  readonly x: SampleView;
  readonly y: SampleView;
}

/** A escala da vista do palco: twip → pixel do dispositivo em 16.16, vezes 20, arredondada para cima (a 100%: 3277 × 20 / 65536, 61 ppm acima de 1; a 50%: 1639 × 20 / 65536, acima de 1/2). */
export function stageSampleScale(deviceScale: number): number {
  return (Math.ceil((deviceScale * 65536) / 20) * 20) / 65536;
}

/** O fim da cadeia num eixo: onde o 0 do bitmap cai no dispositivo e quantos pixels do dispositivo vale um pixel de origem. */
export interface SampleAxis {
  readonly at: number;
  readonly scale: number;
}

/** Documento de telas: as translações das telas, da raiz até a atual (cada uma relativa à mãe), em px, por eixo. Vazia na exportação de uma tela. */
export interface ScreenChain {
  readonly x: readonly number[];
  readonly y: readonly number[];
}
/** A exportação da tela atual desenha a timeline dela nas coordenadas dela, sem as matrizes das telas. */
export const EXPORT_SCREEN_CHAIN: ScreenChain = { x: [], y: [] };

// Os arredondamentos do documento de telas, com uma folga de 1e-9 de pixel: uma soma de twips em ponto flutuante (475,6 + 9,9 = 485,49999999999994) não pode
// cair do outro lado de uma borda da grade nem de um empate de meio pixel.
const TOLERANCE = 1e-9;
const round4 = (v: number): number => Math.floor(v * 4 + 0.5 + TOLERANCE) / 4;
const floor4 = (v: number): number => Math.floor(v * 4 + TOLERANCE) / 4;
const trunc4 = (v: number): number => (v < 0 ? -floor4(-v) : floor4(v));
const roundHalfDown = (v: number): number => Math.ceil(v - 0.5 - TOLERANCE);
/** O valor ao 1/20 de pixel (o twip do original): a translação de dentro de um grupo escalado e o canto do conteúdo de um buffer são postos assim. */
const twips = (v: number): number => Math.round(v * 20) / 20;

interface ScreenWalk {
  readonly rel: number;
  readonly exact: number;
  readonly k: number;
  readonly shift: number;
}

/**
 * A cadeia de um documento de telas num eixo, das telas para dentro, com as posições relativas ao canto do palco: `rel` com cada instância na grade (a primeira da cadeia,
 * a raiz, a 1/4 truncado para o zero; as outras ao mais próximo; o nível sem `snap` soma exato), `exact` a soma sem arredondar, `k` a escala do que vem depois e `shift` a
 * soma dos deslocamentos dos buffers. A sequência de níveis `group` vai à grade uma vez, quando fecha (no próximo nível que não é grupo ou no fim da cadeia).
 * O buffer de uma instância calcula o deslocamento dela sobre a cadeia já deslocada pelos buffers de fora.
 */
function walkScreens(view: SampleView, levels: readonly SampleLevel[]): ScreenWalk {
  const chain: readonly SampleLevel[] = [...(view.screens ?? []).map((t): SampleLevel => ({ scale: 1, t, snap: true })), ...levels];
  let rel = 0;
  let exact = 0;
  let k = view.scale;
  let shift = 0;
  let run: { sum: number; first: boolean } | null = null;
  const close = (): void => {
    if (!run) return;
    rel = run.first ? trunc4(run.sum) : round4(rel + run.sum);
    run = null;
  };
  for (const [i, l] of chain.entries()) {
    const step = k * l.t;
    if (l.group) {
      run ??= { sum: 0, first: i === 0 };
      run.sum += step;
      exact += step;
      k *= l.scale;
      continue;
    }
    close();
    if (l.buffer !== undefined) shift += bufferStep(exact, step, rel, shift, twips(k * l.scale * l.buffer));
    exact += step;
    rel = !l.snap ? rel + step : i === 0 ? trunc4(step) : round4(rel + step);
    k *= l.scale;
  }
  close();
  return { rel, exact, k, shift };
}

/**
 * O deslocamento do buffer de uma instância: ele fica na posição de sempre e o buffer, com origem em floor4(E), anda até o pixel inteiro mais próximo de E (meio pixel vai
 * para baixo). `E` é a posição exata da instância (`exact` de fora mais o `step` dela) corrigida pelo quanto a soma arredondada de fora passa da cadeia (`rel` mais o que os
 * buffers de fora já andaram), mais o canto da caixa do conteúdo (`corner`, no twip). De −1/2 a +1/2 pixel, múltiplo de 1/4.
 */
function bufferStep(exact: number, step: number, rel: number, shift: number, corner: number): number {
  const e = exact + step - (round4(exact) - (rel + shift)) + corner;
  return roundHalfDown(e) - floor4(e);
}

/**
 * Percorre os níveis de fora para dentro; a posição de cada instância vai para a grade de 1/4 de pixel antes de entrar na escala do próximo. Documento comum: o grupo soma exato
 * e, se a sequência de grupos tem escala, o nível sem grade que vem logo depois (o preenchimento) leva a translação dele, vezes a escala da sequência, ao twip. Documento de telas
 * (`view.screens`): `walkScreens`, com a sequência de grupos na grade uma vez e o deslocamento dos buffers somado; quem chama não soma deslocamento nenhum à vista.
 */
export function sampleAxis(view: SampleView, levels: readonly SampleLevel[]): SampleAxis {
  if (view.screens) {
    const { rel, k, shift } = walkScreens(view, levels);
    return { at: view.origin - view.scale * view.screens.reduce((a, b) => a + b, 0) + rel + shift, scale: k };
  }
  let scale = view.scale;
  let at = view.origin;
  // Dentro de uma sequência de grupos: a escala de fora dela e o produto das escalas dos grupos.
  let outside = 0;
  let inside = 1;
  let open = false;
  for (const l of levels) {
    if (l.group) {
      if (!open) {
        open = true;
        outside = scale;
        inside = 1;
      }
      at += scale * l.t;
      inside *= l.scale;
    } else {
      if (!l.snap && open && inside !== 1) at += outside * twips(inside * l.t);
      else {
        at += scale * l.t;
        if (l.snap) at = Math.round(at * 4) / 4;
      }
      open = false;
    }
    scale *= l.scale;
  }
  return { at, scale };
}

/**
 * O deslocamento do buffer do **último** nível de `levels` (tratado como uma instância com buffer; o canto dele é `buffer`, 0 se falta), na vista de um documento de telas: 0 sem
 * `view.screens` ou sem níveis. Conta os deslocamentos dos níveis de fora que têm `buffer`. `sampleAxis` já soma o deslocamento de cada nível com `buffer`; esta serve a quem monta a
 * cadeia à mão, sem o canto.
 */
export function bufferShift(view: SampleView, levels: readonly SampleLevel[]): number {
  const last = levels[levels.length - 1];
  if (!view.screens || !last) return 0;
  const before = walkScreens(view, levels.slice(0, -1));
  return bufferStep(before.exact, before.k * last.t, before.rel, before.shift, twips(before.k * last.scale * (last.buffer ?? 0)));
}

/** K = round(65536 / scale) e B = round(−at × 65536 / scale), em 1/65536 de pixel de origem. */
export interface AxisStep {
  readonly step: number;
  readonly base: number;
}
export function axisStep(axis: SampleAxis): AxisStep {
  return { step: Math.round(65536 / axis.scale), base: Math.round((-axis.at * 65536) / axis.scale) };
}

/** floor(((device + 1/2) × K + B) / 65536): a coluna (linha) de origem do pixel `device`, sem limitar à imagem. */
export function sourceIndexAt(step: AxisStep, device: number): number {
  return Math.floor(((device + 0.5) * step.step + step.base) / 65536);
}

/**
 * Uma matriz da cadeia de fora para dentro e se a posição dela vai para a grade de 1/4 de pixel: a instância e o bitmap sim; o grupo e o Drawing Object não (a translação
 * deles só desloca a forma e o preenchimento de dentro, como se fosse uma só com a do preenchimento).
 */
export interface ChainLevel {
  readonly matrix: Matrix;
  readonly snap: boolean;
  /** Instância com buffer de pixels (filtro ligado ou Cache as bitmap): o canto (x, y) de cima à esquerda da caixa do conteúdo dela, nas coordenadas do símbolo. */
  readonly buffer?: readonly [number, number];
}

/** A matriz só tem escala e translação, com a escala positiva e tudo finito (a regra só vale para matriz alinhada aos eixos). */
const aligned = (m: Matrix): boolean => m.b === 0 && m.c === 0 && m.a > 0 && m.d > 0 && [m.a, m.d, m.tx, m.ty].every(Number.isFinite);

/**
 * Os níveis dos dois eixos de uma cadeia: `snap` como está, o nível sem `snap` vira `group` (grupo, Drawing Object ou instância sem matriz, de translação nula) e o canto do buffer
 * vai por eixo. null se algum nível gira, inclina, espelha ou tem escala nula.
 */
export function axisLevels(levels: readonly ChainLevel[]): { readonly x: readonly SampleLevel[]; readonly y: readonly SampleLevel[] } | null {
  const x: SampleLevel[] = [];
  const y: SampleLevel[] = [];
  for (const l of levels) {
    const m = l.matrix;
    if (!aligned(m)) return null;
    const mark = l.snap ? {} : ({ group: true } as const);
    x.push({ scale: m.a, t: m.tx, snap: l.snap, ...mark, ...(l.buffer ? { buffer: l.buffer[0] } : {}) });
    y.push({ scale: m.d, t: m.ty, snap: l.snap, ...mark, ...(l.buffer ? { buffer: l.buffer[1] } : {}) });
  }
  return { x, y };
}

/** A instância desenha o conteúdo num buffer de pixels: Movie Clip ou Button com algum filtro ligado ou Cache as bitmap (só o que foi medido; Blending e Graphic não). */
export function hasPixelBuffer(e: FrameElement): boolean {
  const ref = e.instance;
  if (!ref || ref.type === 'graphic') return false;
  return ref.cacheAsBitmap === true || !!ref.filters?.some((f) => f.enabled);
}

/** Um eixo do desenho: o primeiro pixel do dispositivo, a coluna (linha) de origem de cada pixel, já em [0, tamanho), e a cobertura (null = toda 1). */
export interface AxisPlan {
  readonly first: number;
  readonly source: Int32Array;
  readonly cover: Float64Array | null;
}
/** `key`: dois planos com a mesma chave dão o mesmo bloco da mesma imagem (primeiro pixel, quantidade, K, B, tamanho, repetição e as coberturas das pontas, por eixo). */
export interface BitmapSamplePlan {
  readonly x: AxisPlan;
  readonly y: AxisPlan;
  readonly key: string;
}

export type SampleOutcome =
  | { readonly kind: 'plan'; readonly plan: BitmapSamplePlan }
  | { readonly kind: 'empty' } // nada cai na área visível: não desenha
  | { readonly kind: 'unaligned' }; // giro, inclinação, espelho ou escala nula: o desenho de antes

type Repeat = 'clamped' | 'tiled';

interface AxisResult {
  readonly plan: AxisPlan;
  readonly key: string;
}

/**
 * Um eixo. `edges`: a instância tem borda (esquerda na grade, direita a 1/4 de pixel depois da largura, com a fração coberta nos pixels das pontas); o preenchimento
 * não tem: o recorte do caminho faz a borda e a faixa é toda a região. A faixa nunca passa de [from, from + count): um zoom enorme não aloca o bitmap inteiro.
 */
function axisPlanOf(view: SampleView, levels: readonly SampleLevel[], size: number, from: number, count: number, edges: boolean, repeat: Repeat): AxisResult | null {
  if (!(size >= 1)) return null;
  const axis = sampleAxis(view, levels);
  const step = axisStep(axis);
  const left = axis.at;
  const right = edges ? Math.round(4 * (left + axis.scale * size)) / 4 : Infinity;
  if (edges && !(right > left)) return null;
  const lo = edges ? Math.max(Math.floor(left), from) : from;
  const hi = edges ? Math.min(Math.ceil(right), from + count) : from + count;
  if (!(hi > lo) || !Number.isFinite(lo) || !Number.isFinite(hi)) return null;
  const n = hi - lo;
  const source = new Int32Array(n);
  let cover: Float64Array | null = null;
  for (let i = 0; i < n; i++) {
    const d = lo + i;
    const index = sourceIndexAt(step, d);
    source[i] = repeat === 'clamped' ? Math.min(Math.max(index, 0), size - 1) : ((index % size) + size) % size;
    if (edges) {
      const c = Math.min(d + 1, right) - Math.max(d, left);
      if (c !== 1) (cover ??= new Float64Array(n).fill(1))[i] = c;
    }
  }
  const ends = cover ? `${cover[0]}/${cover[n - 1]}` : '1';
  return { plan: { first: lo, source, cover }, key: `${lo}:${n}:${step.step}:${step.base}:${size}:${repeat === 'tiled' ? 't' : 'c'}:${ends}` };
}

function planFrom(x: AxisResult | null, y: AxisResult | null): SampleOutcome {
  return x && y ? { kind: 'plan', plan: { x: x.plan, y: y.plan, key: `${x.key}|${y.key}` } } : { kind: 'empty' };
}

/** O bitmap posto: `levels` = a cadeia de fora para dentro (o último nível é o do bitmap). `visible`: a área do dispositivo que interessa. */
export function bitmapSamplePlan(view: SampleView2, levels: readonly ChainLevel[], size: readonly [number, number], visible: DeviceRect): SampleOutcome {
  const lv = axisLevels(levels);
  if (!lv) return { kind: 'unaligned' };
  return planFrom(
    axisPlanOf(view.x, lv.x, size[0], visible.x, visible.w, true, 'clamped'),
    axisPlanOf(view.y, lv.y, size[1], visible.y, visible.h, true, 'clamped'),
  );
}

/**
 * O preenchimento de bitmap: `levels` = a cadeia dos elementos donos da forma ([] na forma solta), `fill` = a matriz do preenchimento como está na forma posta
 * (a composta dos níveis com a do preenchimento). O nível do preenchimento sai da divisão pela composta e não vai para a grade; `region` é a faixa do dispositivo
 * que o caminho pinta.
 */
export function fillSamplePlan(view: SampleView2, levels: readonly ChainLevel[], fill: Matrix, size: readonly [number, number], repeat: Repeat, region: DeviceRect): SampleOutcome {
  const outerLevels = axisLevels(levels);
  if (!outerLevels) return { kind: 'unaligned' };
  const outer = levels.reduce((acc, l) => compose(acc, l.matrix), IDENTITY);
  if (fill.b !== 0 || fill.c !== 0 || !(fill.a > 0) || !(fill.d > 0)) return { kind: 'unaligned' };
  const own: Matrix = { a: fill.a / outer.a, b: 0, c: 0, d: fill.d / outer.d, tx: (fill.tx - outer.tx) / outer.a, ty: (fill.ty - outer.ty) / outer.d };
  if (!aligned(own)) return { kind: 'unaligned' };
  // O nível do preenchimento não é grupo nem vai à grade: a translação dele soma exata (ao twip, se vem depois de um grupo escalado no documento comum).
  return planFrom(
    axisPlanOf(view.x, [...outerLevels.x, { scale: own.a, t: own.tx, snap: false }], size[0], region.x, region.w, false, repeat),
    axisPlanOf(view.y, [...outerLevels.y, { scale: own.d, t: own.ty, snap: false }], size[1], region.y, region.h, false, repeat),
  );
}

/** Os pixels do plano: RGBA sem pré-multiplicar, como o ImageData, com alfa × cobertura x × cobertura y (arredondado). Imagem nova; não muta `src`. */
export function sampleBitmap(src: RgbaImage, plan: BitmapSamplePlan): RgbaImage {
  const { x, y } = plan;
  const w = x.source.length;
  const h = y.source.length;
  const data = new Uint8Array(w * h * 4);
  for (let j = 0; j < h; j++) {
    const row = y.source[j]! * src.width;
    const coverY = y.cover ? y.cover[j]! : 1;
    for (let i = 0; i < w; i++) {
      const from = (row + x.source[i]!) * 4;
      const to = (j * w + i) * 4;
      data[to] = src.data[from]!;
      data[to + 1] = src.data[from + 1]!;
      data[to + 2] = src.data[from + 2]!;
      const cover = (x.cover ? x.cover[i]! : 1) * coverY;
      data[to + 3] = cover === 1 ? src.data[from + 3]! : Math.round(src.data[from + 3]! * cover);
    }
  }
  return { width: w, height: h, data };
}
