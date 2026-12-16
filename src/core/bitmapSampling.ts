// Que pixel de origem cada pixel do desenho mostra num bitmap sem Allow smoothing, escalado e em posição com fração de pixel. Como o original (medido no
// palco a 100% e na exportação em PNG), não é o vizinho mais próximo do centro do pixel com a matriz exata; três arredondamentos mudam a coluna:
//   1. a posição de cada instância da cadeia (a do palco, a do bitmap dentro do símbolo) vai para a grade de 1/4 de pixel do dispositivo; o
//      preenchimento de bitmap não arredonda a dele;
//   2. o passo entre pixels é o inverso da escala em 16.16, arredondado, contado desde a origem do dispositivo;
//   3. a escala do palco é o 1/20 de twip em 16.16 (3277/65536 por twip), não 1.
// O documento de telas tem outra conta (view.screens): escala 1, a raiz a 1/4 truncado, as telas filhas e as instâncias ao 1/4 mais próximo, e o Movie Clip com filtro ou
// Cache as bitmap leva o buffer dele ao pixel inteiro mais próximo, pelo canto da caixa do conteúdo (bufferShift). Grupo e Drawing Object: no documento comum somam exato
// (o escalado leva a translação do preenchimento de dentro ao twip); numa tela a soma deles vai à grade de 1/4 uma vez, como mais uma instância.
// A imagem exportada de uma tela (view.exported) põe o buffer na posição exata, sem arredondar ao pixel inteiro: o conteúdo é amostrado no vizinho mais próximo dentro dele e o
// buffer é misturado com o pixel vizinho pela fração da posição, 1 nível mais escuro (SampleAxis.blends, AxisPlan.blends e a mistura em sampleBitmap).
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
  /** Só com `screens`: a imagem exportada da tela atual. O buffer de filtro ou de Cache as bitmap vai à posição exata, com mistura (ausente = o palco, buffer ao pixel inteiro). */
  readonly exported?: true;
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
  /**
   * Só na imagem exportada com algum nível com buffer: a fração da mistura de cada buffer, de fora para dentro (uma por nível com `buffer`). `at` é então onde o 0 do bitmap
   * cai na grade do buffer (com o deslocamento inteiro de cada buffer); a mistura o leva o resto do caminho.
   */
  readonly blends?: readonly number[];
}

/** Documento de telas: as translações das telas, da raiz até a atual (cada uma relativa à mãe), em px, por eixo. Vazia na exportação de uma tela. */
export interface ScreenChain {
  readonly x: readonly number[];
  readonly y: readonly number[];
  /** A imagem exportada da tela atual: o buffer de filtro ou de Cache as bitmap vai à posição exata, com mistura (ausente = o palco, buffer ao pixel inteiro). */
  readonly exported?: true;
}
/** A exportação da tela atual desenha a timeline dela nas coordenadas dela, sem as matrizes das telas, e põe o buffer dos filtros na posição exata. */
export const EXPORT_SCREEN_CHAIN: ScreenChain = { x: [], y: [], exported: true };

/** A vista de um eixo num documento de telas: as translações da cadeia nesse eixo e o `exported` dela (a chave só existe com ele). */
export function screenSampleView(chain: ScreenChain, axis: 'x' | 'y', scale: number, origin: number): SampleView {
  return { scale, origin, screens: chain[axis], ...(chain.exported ? { exported: true as const } : {}) };
}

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
  /** Só na imagem exportada: a fração da mistura de cada nível com buffer, de fora para dentro. */
  readonly blends: readonly number[];
}

/**
 * A cadeia de um documento de telas num eixo, das telas para dentro, com as posições relativas ao canto do palco: `rel` com cada instância na grade (a primeira da cadeia,
 * a raiz, a 1/4 truncado para o zero; as outras ao mais próximo; o nível sem `snap` soma exato), `exact` a soma sem arredondar, `k` a escala do que vem depois e `shift` a
 * soma dos deslocamentos dos buffers. A sequência de níveis `group` vai à grade uma vez, quando fecha (no próximo nível que não é grupo ou no fim da cadeia).
 * O buffer de uma instância calcula o deslocamento dela sobre a cadeia já deslocada pelos buffers de fora. Na imagem exportada (`view.exported`) o buffer não vai ao pixel inteiro:
 * a instância fica ao 1/4 mais próximo (também no primeiro nível), o conteúdo anda `floor(E) − trunc4(E)` e a fração de `E` vira a mistura do buffer (`blends`).
 */
function walkScreens(view: SampleView, levels: readonly SampleLevel[]): ScreenWalk {
  const chain: readonly SampleLevel[] = [...(view.screens ?? []).map((t): SampleLevel => ({ scale: 1, t, snap: true })), ...levels];
  let rel = 0;
  let exact = 0;
  let k = view.scale;
  let shift = 0;
  const blends: number[] = [];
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
    const buffered = l.buffer !== undefined;
    if (buffered) {
      const e = bufferPoint(exact, step, rel, shift, twips(k * l.scale * l.buffer!));
      if (view.exported) {
        const placed = exportedBuffer(e);
        shift += placed.shift;
        blends.push(placed.blend);
      } else shift += bufferStep(e);
    }
    exact += step;
    rel = !l.snap ? rel + step : i === 0 && !(buffered && view.exported) ? trunc4(step) : round4(rel + step);
    k *= l.scale;
  }
  close();
  return { rel, exact, k, shift, blends };
}

/**
 * A posição exata `E` do buffer de uma instância: a soma exata de fora (`exact`) mais o `step` dela, corrigida pelo quanto a soma arredondada de fora passa da cadeia (`rel` mais o que
 * os buffers de fora já andaram), mais o canto da caixa do conteúdo (`corner`, no twip).
 */
function bufferPoint(exact: number, step: number, rel: number, shift: number, corner: number): number {
  return exact + step - (round4(exact) - (rel + shift)) + corner;
}

/**
 * O deslocamento do buffer de uma instância no palco: ele fica na posição de sempre e o buffer, com origem em floor4(E), anda até o pixel inteiro mais próximo de E (meio pixel vai
 * para baixo). De −1/2 a +1/2 pixel, múltiplo de 1/4.
 */
function bufferStep(e: number): number {
  return roundHalfDown(e) - floor4(e);
}

/**
 * O buffer na imagem exportada: o conteúdo é amostrado dentro dele a partir de `trunc4(E)` (para o zero) e o buffer é posto em `E` sem arredondar: o inteiro `floor(E) − trunc4(E)`
 * (de −3/4 a 0 com E positivo, múltiplo de 1/4) anda o conteúdo e a fração de `E` é o peso do pixel vizinho na mistura.
 */
function exportedBuffer(e: number): { readonly shift: number; readonly blend: number } {
  const whole = Math.floor(e + TOLERANCE);
  return { shift: whole - trunc4(e), blend: Math.max(0, e - whole) };
}

/**
 * Percorre os níveis de fora para dentro; a posição de cada instância vai para a grade de 1/4 de pixel antes de entrar na escala do próximo. Documento comum: o grupo soma exato
 * e, se a sequência de grupos tem escala, o nível sem grade que vem logo depois (o preenchimento) leva a translação dele, vezes a escala da sequência, ao twip. Documento de telas
 * (`view.screens`): `walkScreens`, com a sequência de grupos na grade uma vez e o deslocamento dos buffers somado; quem chama não soma deslocamento nenhum à vista. Na imagem exportada
 * (`view.exported`) com algum buffer, `blends` leva a mistura de cada um; sem mistura a chave não existe.
 */
export function sampleAxis(view: SampleView, levels: readonly SampleLevel[]): SampleAxis {
  if (view.screens) {
    const { rel, k, shift, blends } = walkScreens(view, levels);
    return { at: view.origin - view.scale * view.screens.reduce((a, b) => a + b, 0) + rel + shift, scale: k, ...(blends.length ? { blends } : {}) };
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
 * cadeia à mão, sem o canto. Na imagem exportada (`view.exported`) é `floor(E) − trunc4(E)`; a fração de `E` sai de `sampleAxis(...).blends`.
 */
export function bufferShift(view: SampleView, levels: readonly SampleLevel[]): number {
  const last = levels[levels.length - 1];
  if (!view.screens || !last) return 0;
  const before = walkScreens(view, levels.slice(0, -1));
  const e = bufferPoint(before.exact, before.k * last.t, before.rel, before.shift, twips(before.k * last.scale * (last.buffer ?? 0)));
  return view.exported ? exportedBuffer(e).shift : bufferStep(e);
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
 * O valor de um canal no pixel `device` de um eixo pela regra do desenho: `channel(origem)` em cada pixel do buffer (a coluna de origem do vizinho mais próximo) e as misturas de dentro
 * para fora, cada uma com floor e 1 nível a menos. `channel` dá o valor do canal na coluna (linha) de origem (quem chama limita ao bitmap). Sem `blends` é só o canal da origem.
 */
export function axisChannelAt(axis: SampleAxis, channel: (sourceIndex: number) => number, device: number): number {
  const step = axisStep(axis);
  const blends = axis.blends ?? [];
  const at = (level: number, pixel: number): number => {
    if (level === blends.length) return channel(sourceIndexAt(step, pixel));
    const f = blends[level]!;
    return Math.max(0, Math.floor((1 - f) * at(level + 1, pixel) + f * at(level + 1, pixel - 1) + TOLERANCE) - 1);
  };
  return at(0, device);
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

/**
 * Um eixo do desenho: o primeiro pixel do dispositivo, a coluna (linha) de origem de cada pixel do buffer, já em [0, tamanho), e a cobertura (null = toda 1, o mesmo comprimento de `source`).
 * Com mistura (`blends`, a imagem exportada com buffer) `source` começa um pixel por buffer antes de `first` (a mistura lê o vizinho da esquerda) e sai o tamanho do desenho depois dela.
 */
export interface AxisPlan {
  readonly first: number;
  readonly source: Int32Array;
  readonly cover: Float64Array | null;
  /** As frações de `SampleAxis.blends`, de fora para dentro; ausente = sem mistura. */
  readonly blends?: readonly number[];
}
/** `key`: dois planos com a mesma chave dão o mesmo bloco da mesma imagem (primeiro pixel, quantidade, K, B, tamanho, repetição, as coberturas das pontas e as frações da mistura, por eixo). */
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
 * Com mistura (`pad` = os buffers da imagem exportada) cada pixel do desenho lê também o vizinho da esquerda: a coluna de origem vem de `first − pad`, e o bitmap solto, que tem borda, ganha
 * até `pad` pixels à direita dela (o vizinho que ainda o toca), com cobertura 0 fora dela.
 */
function axisPlanOf(view: SampleView, levels: readonly SampleLevel[], size: number, from: number, count: number, edges: boolean, repeat: Repeat): AxisResult | null {
  if (!(size >= 1)) return null;
  const axis = sampleAxis(view, levels);
  const blends = axis.blends;
  const pad = blends?.length ?? 0;
  const step = axisStep(axis);
  const left = axis.at;
  const right = edges ? Math.round(4 * (left + axis.scale * size)) / 4 : Infinity;
  if (edges && !(right > left)) return null;
  const lo = edges ? Math.max(Math.floor(left), from) : from;
  const hi = edges ? Math.min(Math.ceil(right) + pad, from + count) : from + count;
  if (!(hi > lo) || !Number.isFinite(lo) || !Number.isFinite(hi)) return null;
  const n = hi - lo;
  const total = n + pad;
  const source = new Int32Array(total);
  let cover: Float64Array | null = null;
  for (let i = 0; i < total; i++) {
    const d = lo - pad + i;
    const index = sourceIndexAt(step, d);
    source[i] = repeat === 'clamped' ? Math.min(Math.max(index, 0), size - 1) : ((index % size) + size) % size;
    if (edges) {
      const c = Math.min(Math.max(Math.min(d + 1, right) - Math.max(d, left), 0), 1);
      if (c !== 1) (cover ??= new Float64Array(total).fill(1))[i] = c;
    }
  }
  const ends = cover ? `${cover[0]}/${cover[total - 1]}` : '1';
  const key = `${lo}:${n}:${step.step}:${step.base}:${size}:${repeat === 'tiled' ? 't' : 'c'}:${ends}${pad > 0 ? `:b${blends!.join(',')}` : ''}`;
  return { plan: { first: lo, source, cover, ...(pad > 0 ? { blends } : {}) }, key };
}

function planFrom(x: AxisResult | null, y: AxisResult | null): SampleOutcome {
  if (!x || !y) return { kind: 'empty' };
  // Os dois eixos vêm da mesma cadeia de níveis, então têm os mesmos buffers: pixels a mais num eixo só deixariam o bloco torto.
  if ((x.plan.blends?.length ?? 0) !== (y.plan.blends?.length ?? 0)) throw new Error('os eixos do plano têm buffers diferentes');
  return { kind: 'plan', plan: { x: x.plan, y: y.plan, key: `${x.key}|${y.key}` } };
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

/**
 * Os pixels do plano: RGBA sem pré-multiplicar, como o ImageData, com alfa × cobertura x × cobertura y (arredondado). Imagem nova; não muta `src`. Com mistura (`blends`) o bloco amostrado
 * é o do buffer, um pixel maior à esquerda e em cima por buffer, e cada buffer, de dentro para fora, o mistura com o vizinho (blendBuffer) e tira essa coluna e linha.
 */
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
  const levels = x.blends?.length ?? 0;
  if ((y.blends?.length ?? 0) !== levels) throw new Error('os eixos do plano têm buffers diferentes');
  let block: RgbaImage = { width: w, height: h, data };
  for (let j = levels - 1; j >= 0; j--) block = blendBuffer(block, x.blends![j]!, y.blends![j]!);
  return block;
}

/**
 * Um buffer posto fora do pixel inteiro: cada pixel de saída mistura o do buffer com o vizinho à esquerda, o de cima e o da diagonal, pelos pesos (1 − fx)(1 − fy), fx (1 − fy), (1 − fx) fy e
 * fx fy, e sai 1 nível mais escuro (floor da mistura menos 1, nunca abaixo de 0; o alfa não escurece). O buffer é pré-multiplicado, então a cor pesa pelo alfa. Tira a primeira coluna e linha.
 */
function blendBuffer(block: RgbaImage, fx: number, fy: number): RgbaImage {
  const w = Math.max(0, block.width - 1);
  const h = Math.max(0, block.height - 1);
  const data = new Uint8Array(w * h * 4);
  const [w0, w1, w2, w3] = [(1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy] as const;
  const src = block.data;
  const row = block.width * 4;
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      // Os quatro pixels do bloco: (i + 1, j + 1), (i, j + 1), (i + 1, j) e (i, j).
      const p0 = (j + 1) * row + (i + 1) * 4;
      const p1 = p0 - 4;
      const p2 = p0 - row;
      const p3 = p2 - 4;
      const c0 = w0 * src[p0 + 3]!;
      const c1 = w1 * src[p1 + 3]!;
      const c2 = w2 * src[p2 + 3]!;
      const c3 = w3 * src[p3 + 3]!;
      const alpha = c0 + c1 + c2 + c3;
      if (!(alpha > 0)) continue;
      const to = (j * w + i) * 4;
      for (let c = 0; c < 3; c++) {
        const sum = c0 * src[p0 + c]! + c1 * src[p1 + c]! + c2 * src[p2 + c]! + c3 * src[p3 + c]!;
        data[to + c] = Math.max(0, Math.floor(sum / alpha + TOLERANCE) - 1);
      }
      data[to + 3] = Math.floor(alpha + TOLERANCE);
    }
  }
  return { width: w, height: h, data };
}
