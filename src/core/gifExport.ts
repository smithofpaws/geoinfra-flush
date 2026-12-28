// Export Movie como GIF animado: o filme (tamanho pela Resolution, quadros da linha do tempo, atraso e repetições), a redução de cores (Standard =
// paleta web; N colors = escolha + tabela com o preto de enchimento e a entrada k transparente), quadros seguidos iguais juntos, a caixa do que mudou, Transparent
// e Interlace, e o `encodeAnimatedGif`, que recebe os quadros já desenhados. Como o original; regra completa.
// O parar (next(true)) do passo a passo e o exportGif, que o Worker de exportação conduz com o gate da janela de progresso e do Cancel.
// Puro e imutável: nada daqui entra no documento nem no Desfazer.

import type { Doc } from './document';
import type { ExportPlan } from './exportImage';
import { exportPlan, exportSource } from './exportImage';
import type { GifColors, GifExportOptions } from './exportDialog';
import { GIF_TRAILER, gifHeader, gifImage, type GifImage } from './gif';
import { sceneLengths } from './scenePlay';
import { slideMovieCentiseconds, type SlideMovie } from './slideMovie';
import { quantizeWebPalette, webIndexOf, WEB_PALETTE, type RgbaImage } from './png';

/** O título da janela de progresso do GIF, sem a marca do original. */
export const GIF_PROGRESS_TITLE = 'Exporting Animated GIF';

/** O que a janela decidiu e o que vem do documento. Numa apresentação os quadros são os do filme de slides. Smooth e Dither não entram (não mudam o arquivo, decisão 12). */
export interface GifMovie {
  /** Pixels do GIF: exportPixels(largura e altura do documento, resolution). */
  readonly width: number;
  readonly height: number;
  /** Documento → imagem: exportPlan(exportSource(doc, null, 0), 'full', resolution). */
  readonly plan: ExportPlan;
  /** Os quadros do filme inteiro (todas as cenas em sequência, qualquer que seja a atual): a soma de sceneLengths(doc). */
  readonly frameCount: number;
  /** Centésimos por quadro da linha do tempo: gifFrameDelay(doc.frameRate). */
  readonly delay: number;
  /** Valor da NETSCAPE2.0: gifLoopValue(animation). */
  readonly loop: number | null;
  /** #rrggbb do documento. */
  readonly background: string;
  readonly colors: GifColors;
  readonly transparent: boolean;
  readonly interlace: boolean;
  /**
   * Só na apresentação: os centésimos desde o começo até o começo do quadro (0..frameCount). O atraso constante não serve: 5 s por slide a 24 fps durariam 4,8 s.
   */
  readonly centiseconds?: (frame: number) => number;
}

/** floor(100 / fps), preso a 0..65535 (24 → 4, 30 → 3, 7 → 14, 12 → 8, 120 → 0). */
export function gifFrameDelay(fps: number): number {
  if (!(fps > 0)) return 4;
  return Math.min(65535, Math.max(0, Math.floor(100 / fps)));
}

/** Animation → NETSCAPE: 0 → 0 (para sempre), 1 → null (sem a extensão: toca uma vez), N ≥ 2 → N − 1. */
export function gifLoopValue(animation: number): number | null {
  return animation === 1 ? null : animation === 0 ? 0 : animation - 1;
}

/** Assume `options.resolution` já conferida (1 a 1200). Todas as cenas em sequência (.gif); o plano é do tamanho do documento. `doc` é o documento como o Save o grava. */
export function gifMovieOf(doc: Doc, options: GifExportOptions, slides?: SlideMovie | null): GifMovie {
  const plan = exportPlan(exportSource(doc, null, 0), 'full', options.resolution);
  return {
    width: plan.width,
    height: plan.height,
    plan,
    frameCount: slides ? slides.frameCount : sceneLengths(doc).reduce((a, b) => a + b, 0),
    ...(slides ? { centiseconds: (frame: number) => slideMovieCentiseconds(slides, frame) } : {}),
    delay: gifFrameDelay(doc.frameRate),
    loop: gifLoopValue(options.animation),
    background: doc.backgroundColor,
    colors: options.colors,
    transparent: options.transparent,
    interlace: options.interlace,
  };
}

/** As áreas que os campos ligados da janela usam: as duas iguais ao documento (o Include é escondido, sempre Full Document Size). */
export function gifAreas(doc: Doc): { readonly full: { readonly w: number; readonly h: number }; readonly minimum: { readonly w: number; readonly h: number } } {
  const size = { w: doc.width, h: doc.height };
  return { full: size, minimum: size };
}

// ---- Tabela de cores ----

/** A tabela e como cada cor web (0..215) vira índice. */
export interface GifColorTable {
  /** 3 bytes por entrada; `size` entradas. */
  readonly palette: Uint8Array;
  readonly size: number;
  /** Standard: 216; N colors: k (o número de cores escolhidas). */
  readonly transparentIndex: number;
  /** 216 entradas: o índice de cada cor web. */
  readonly lut: Uint8Array;
}

/**
 * Standard (`chosen` ignorado): as 216 cores web, #ffffff no 216 (transparente), preto até 256; lut = identidade.
 * N colors: `chosen` = as k cores web escolhidas, na ordem; tamanho = max(2, menor potência de 2 ≥ k + 1); entradas k.. pretas;
 * lut[w] = a entrada mais perto de w (distância RGB ao quadrado, desempate pelo menor índice) **com o preto de enchimento incluído**;
 * depois a entrada k vira #ffffff. Assume k ≤ N − 1.
 */
export function gifColorTable(colors: GifColors, chosen: readonly number[] | null): GifColorTable {
  if (colors === 'standard' || chosen === null) {
    const palette = new Uint8Array(256 * 3);
    palette.set(WEB_PALETTE);
    palette.set([255, 255, 255], 216 * 3);
    return { palette, size: 256, transparentIndex: 216, lut: Uint8Array.from({ length: 216 }, (_, i) => i) };
  }
  const k = chosen.length;
  let size = 2;
  while (size < k + 1) size *= 2;
  const palette = new Uint8Array(size * 3);
  chosen.forEach((w, i) => palette.set(WEB_PALETTE.subarray(w * 3, w * 3 + 3), i * 3));
  const lut = new Uint8Array(216);
  for (let w = 0; w < 216; w++) {
    let best = 0;
    let bestDistance = Infinity;
    for (let e = 0; e < size; e++) {
      const d = [0, 1, 2].reduce((sum, c) => sum + (WEB_PALETTE[w * 3 + c]! - palette[e * 3 + c]!) ** 2, 0);
      if (d < bestDistance) {
        bestDistance = d;
        best = e;
      }
    }
    lut[w] = best;
  }
  palette.set([255, 255, 255], k * 3);
  return { palette, size, transparentIndex: k, lut };
}

const channelsOf = (web: number): readonly [number, number, number] => [web % 6, Math.floor(web / 6) % 6, Math.floor(web / 36)];

/**
 * As cores de uma tabela de `max` (= N − 1) a partir do histograma das cores web (216 contagens), decisão 7:
 * - presentes (contagem > 0) ≤ max: todas, por contagem decrescente, desempate pelo índice web crescente;
 * - senão, corte na mediana: começa com uma caixa com todas as presentes; enquanto houver menos de `max` caixas, divide a caixa
 *   (com 2 cores ou mais) de maior extensão de canal (max − min de R, G ou B; empate: maior contagem total, depois a primeira da
 *   lista) pelo canal de maior extensão (empate: R, G, B): cores ordenadas por esse canal (empate: índice web), corte na primeira
 *   posição p (1 ≤ p < n) em que a contagem acumulada das p primeiras chega à metade do total da caixa (2·acumulada ≥ total; se
 *   não chegar antes, p = n − 1); as duas metades tomam o lugar dela na lista;
 * - cada caixa vira a sua cor mais frequente (empate: menor índice web); resultado por contagem total da caixa decrescente
 *   (empate: índice web crescente).
 */
export function chooseGifColors(histogram: ArrayLike<number>, max: number): number[] {
  const present: number[] = [];
  for (let w = 0; w < 216; w++) if ((histogram[w] ?? 0) > 0) present.push(w);
  const count = (w: number) => histogram[w] ?? 0;
  if (present.length <= max) return present.sort((a, b) => count(b) - count(a) || a - b);

  const total = (box: readonly number[]) => box.reduce((s, w) => s + count(w), 0);
  const extents = (box: readonly number[]): [number, number, number] => {
    const out: [number, number, number] = [0, 0, 0];
    for (let c = 0; c < 3; c++) {
      const values = box.map((w) => channelsOf(w)[c]!);
      out[c] = Math.max(...values) - Math.min(...values);
    }
    return out;
  };
  let boxes: number[][] = [present];
  while (boxes.length < max) {
    let pick = -1;
    let pickExtent = -1;
    let pickTotal = -1;
    boxes.forEach((box, i) => {
      if (box.length < 2) return;
      const extent = Math.max(...extents(box));
      const t = total(box);
      if (extent > pickExtent || (extent === pickExtent && t > pickTotal)) {
        pick = i;
        pickExtent = extent;
        pickTotal = t;
      }
    });
    if (pick < 0) break;
    const box = boxes[pick]!;
    const e = extents(box);
    const channel = e[0] >= e[1] && e[0] >= e[2] ? 0 : e[1] >= e[2] ? 1 : 2;
    const sorted = [...box].sort((a, b) => channelsOf(a)[channel]! - channelsOf(b)[channel]! || a - b);
    const sum = total(sorted);
    let cut = sorted.length - 1;
    let acc = 0;
    for (let p = 1; p < sorted.length; p++) {
      acc += count(sorted[p - 1]!);
      if (2 * acc >= sum) {
        cut = p;
        break;
      }
    }
    boxes = [...boxes.slice(0, pick), sorted.slice(0, cut), sorted.slice(cut), ...boxes.slice(pick + 1)];
  }
  const chosen = boxes.map((box) => ({ web: box.reduce((best, w) => (count(w) > count(best) || (count(w) === count(best) && w < best) ? w : best), box[0]!), total: total(box) }));
  return chosen.sort((a, b) => b.total - a.total || a.web - b.web).map((c) => c.web);
}

// ---- Quadros ----

/** A caixa dos pixels em que `next` difere de `prev` (os dois largura × altura); null se iguais. */
export function changedBox(prev: Uint8Array, next: Uint8Array, width: number, height: number): { left: number; top: number; width: number; height: number } | null {
  let [minX, minY, maxX, maxY] = [width, height, -1, -1];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (prev[y * width + x] === next[y * width + x]) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return maxX < 0 ? null : { left: minX, top: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

export interface GifEncodeResult {
  readonly bytes: Uint8Array;
  /** Um por imagem do GIF: o primeiro quadro da linha do tempo que ela mostra (a partir de 0) e quantos seguidos (iguais) ela junta. */
  readonly runs: readonly { readonly first: number; readonly count: number }[];
}

const same = (a: Uint8Array, b: Uint8Array): boolean => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};

interface Run {
  readonly indices: Uint8Array;
  readonly first: number;
  count: number;
}

/**
 * O cabeçalho do GIF para a tabela dada: tela lógica, tabela global e a NETSCAPE2.0 pela Animation. Índice de fundo: Transparent → o transparente; senão a entrada
 * da cor de fundo do documento pela lut. Comum ao GIF inteiro e ao GIF sem imagem, para a conta do fundo não existir duas vezes.
 */
function headerOf(movie: GifMovie, table: GifColorTable): Uint8Array {
  const [br, bg, bb] = [1, 3, 5].map((i) => parseInt(movie.background.slice(i, i + 2), 16)) as [number, number, number];
  return gifHeader({ width: movie.width, height: movie.height, palette: table.palette, backgroundIndex: movie.transparent ? table.transparentIndex : table.lut[webIndexOf(br, bg, bb)]!, loop: movie.loop });
}

/**
 * O GIF sem imagem, do Yes dado antes da 1ª imagem (o original deixa no disco só o começo do GIF: cabeçalho, tela lógica, tabela global e a extensão de repetições;
 * o Flush grava de uma vez e acrescenta o trailer, a mesma diferença aceita do Yes no meio). A tabela é uma decisão do Flush, que o original não mostra em imagem
 * nenhuma: Standard = a web (`seen` é ignorado); N colors = a escolhida do histograma (216 contagens) dos quadros que a 1ª passada já olhou, ausente ou vazio = a tabela
 * mínima de 2 entradas. Com o histograma completo, os bytes são tudo o que o encodeAnimatedGif grava antes da 1ª imagem, mais o trailer.
 */
export function emptyAnimatedGif(movie: GifMovie, seen?: ArrayLike<number>): Uint8Array {
  const table = movie.colors === 'standard' ? gifColorTable('standard', null) : gifColorTable(movie.colors, chooseGifColors(seen ?? new Float64Array(216), movie.colors - 1));
  const header = headerOf(movie, table);
  const bytes = new Uint8Array(header.length + GIF_TRAILER.length);
  bytes.set(header);
  bytes.set(GIF_TRAILER, header.length);
  return bytes;
}

/**
 * O GIF animado. `frameAt(k)` (k = 0..frameCount−1) devolve o quadro k já desenhado, opaco sobre o fundo, com movie.width × movie.height
 * (outro tamanho: erro). Cada quadro passa por quantizeWebPalette; Standard usa os índices web, N colors passa pela lut (o histograma vem de
 * uma primeira passada por todos os quadros, decisão 15: `frameAt` é chamado uma vez por quadro com Standard e duas com N colors).
 * Quadros seguidos com os mesmos índices juntam (atraso n × delay; acima de 65535, decisão 9). Sem Transparent: o 1º quadro do GIF inteiro, os
 * seguintes na changedBox contra o anterior emitido, os pixels sem mudança da caixa com o índice transparente, descarte 1. Com Transparent:
 * todos inteiros com os próprios índices, descarte 2. Todos declaram o índice transparente; todos entrelaçados com Interlace.
 * Índice de fundo: Transparent → o transparente; senão lut[webIndexOf(fundo)].
 */
export function encodeAnimatedGif(movie: GifMovie, frameAt: (frame: number) => RgbaImage): GifEncodeResult {
  const steps = encodeAnimatedGifSteps(movie, frameAt);
  for (;;) {
    const next = steps.next();
    if (next.done) return next.value;
  }
}

/**
 * O mesmo algoritmo do encodeAnimatedGif em passos: cede (yield) depois de cada chamada a `frameAt`, com quantas já foram feitas; o return é o
 * GifEncodeResult. Quem chama decide o que fazer entre os passos (o MCP cede a vez à interface); os bytes são os de sempre.
 * O valor de `next(true)` depois de um yield pede para parar. O quadro desenhado naquele passo conta (o progresso dele já saiu). Na 2ª passada (ou na única,
 * Standard) fecha o grupo de quadros iguais pendente com os atrasos dos quadros feitos, põe o trailer e devolve; na 1ª passada do N colors (o histograma) devolve o
 * GIF sem imagem (emptyAnimatedGif, com o histograma até ali), com `runs` vazio.
 */
export function* encodeAnimatedGifSteps(movie: GifMovie, frameAt: (frame: number) => RgbaImage): Generator<number, GifEncodeResult, boolean | undefined> {
  const { width, height } = movie;
  let drawn = 0;
  // O último yield pediu para parar (next(true)).
  let stopped = false;
  // A mesma imagem de novo (um slide parado) não é quantizada outra vez.
  let last: { readonly image: RgbaImage; readonly web: Uint8Array } | null = null;
  const webOf = (k: number): Uint8Array => {
    const image = frameAt(k);
    if (last?.image === image) return last.web;
    if (image.width !== width || image.height !== height) throw new Error(`Quadro ${k + 1} do GIF com ${image.width}x${image.height} (esperado ${width}x${height})`);
    last = { image, web: quantizeWebPalette(image) };
    return last.web;
  };
  /** Desenha o quadro k e cede a vez em seguida. */
  function* drawStep(k: number): Generator<number, Uint8Array, boolean | undefined> {
    const web = webOf(k);
    stopped = (yield ++drawn) === true;
    return web;
  }
  const join = (parts: readonly Uint8Array[]): Uint8Array => {
    const bytes = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
      bytes.set(p, at);
      at += p.length;
    }
    return bytes;
  };

  let table: GifColorTable;
  if (movie.colors === 'standard') table = gifColorTable('standard', null);
  else {
    const histogram = new Float64Array(216);
    for (let k = 0; k < movie.frameCount; k++) {
      for (const w of yield* drawStep(k)) histogram[w]!++;
      if (stopped) return { bytes: emptyAnimatedGif(movie, histogram), runs: [] };
    }
    table = gifColorTable(movie.colors, chooseGifColors(histogram, movie.colors - 1));
  }
  const { lut, transparentIndex } = table;
  function* indicesOf(k: number): Generator<number, Uint8Array, boolean | undefined> {
    const web = yield* drawStep(k);
    const out = new Uint8Array(web.length);
    for (let i = 0; i < web.length; i++) out[i] = lut[web[i]!]!;
    return out;
  }

  const parts: Uint8Array[] = [headerOf(movie, table)];
  const runs: { first: number; count: number }[] = [];
  let emitted: Uint8Array | null = null;

  const put = (image: Omit<GifImage, 'interlace' | 'transparentIndex'>) => parts.push(gifImage({ ...image, interlace: movie.interlace, transparentIndex }, table.size));

  // Um grupo de quadros iguais: as imagens com o atraso somado. Acima de 65535 a imagem fecha ali e o resto vem depois (decisão 9).
  const at = movie.centiseconds;
  // Quadros sem imagem própria no começo (atraso 0), que entram na primeira.
  let carried = 0;
  const flush = (group: Run, final: boolean) => {
    const run: Run = { indices: group.indices, first: group.first - carried, count: group.count + carried };
    const total = at ? at(run.first + run.count) - at(run.first) : run.count * movie.delay;
    // Acima de 100 fps um grupo pode não chegar a um centésimo: não vira imagem e os quadros dele contam no anterior.
    if (at && total === 0 && (runs.length > 0 || !final)) {
      if (runs.length > 0) runs.at(-1)!.count += run.count;
      else carried = run.count;
      return;
    }
    carried = 0;
    const first = Math.min(total, 65535);
    let box = { left: 0, top: 0, width, height };
    let indices = run.indices;
    if (!movie.transparent && emitted) {
      box = changedBox(emitted, run.indices, width, height) ?? box;
      indices = new Uint8Array(box.width * box.height);
      for (let y = 0; y < box.height; y++) {
        for (let x = 0; x < box.width; x++) {
          const at = (box.top + y) * width + box.left + x;
          indices[y * box.width + x] = emitted[at] === run.indices[at] ? transparentIndex : run.indices[at]!;
        }
      }
    }
    put({ ...box, indices, delay: first, disposal: movie.transparent ? 2 : 1 });
    /** Quantos quadros, a partir de `from`, cabem em `delay`. */
    const covered = (from: number, delay: number): number => {
      if (!at) return movie.delay > 0 ? Math.round(delay / movie.delay) : run.count;
      let n = 0;
      while (from + n < run.first + run.count && at(from + n + 1) - at(from) <= delay) n++;
      return n;
    };
    runs.push({ first: run.first, count: total <= first ? run.count : Math.min(run.count, covered(run.first, first)) });
    let rest = total - first;
    let done = runs.at(-1)!.count;
    while (rest > 0) {
      const delay = Math.min(rest, 65535);
      // Sem Transparent, um quadro de 1 x 1 sem pixel visível leva o resto (nada muda na tela); com Transparent o descarte 2 apagaria a imagem, então ela se repete.
      if (movie.transparent) put({ left: 0, top: 0, width, height, indices: run.indices, delay, disposal: 2 });
      else put({ left: 0, top: 0, width: 1, height: 1, indices: Uint8Array.of(transparentIndex), delay, disposal: 1 });
      const n = rest <= delay ? run.count - done : Math.min(run.count - done, covered(run.first + done, delay));
      runs.push({ first: run.first + done, count: n });
      done += n;
      rest -= delay;
    }
    emitted = run.indices;
  };

  let pending: Run | null = null;
  for (let k = 0; k < movie.frameCount; k++) {
    const indices = yield* indicesOf(k);
    if (pending && same(pending.indices, indices)) pending.count++;
    else {
      if (pending) flush(pending, false);
      pending = { indices, first: k, count: 1 };
    }
    if (stopped) break;
  }
  if (pending) flush(pending, true);
  parts.push(GIF_TRAILER);
  return { bytes: join(parts), runs };
}

/** Quantos passos (chamadas a frameAt) a exportação dá: frameCount com Standard, 2 × frameCount com N colors (a 1ª passada é o histograma). */
export function gifStepsTotal(movie: GifMovie): number {
  return movie.colors === 'standard' ? movie.frameCount : 2 * movie.frameCount;
}

/** O que o exportGif usa de fora: o desenho, a pergunta do Cancel e o progresso (o Worker liga ao desenho do palco; os testes, a falsos). */
export interface GifExportDeps {
  /** O quadro k desenhado, opaco, movie.width × movie.height. */
  render(frame: number): RgbaImage;
  /** Antes de cada passo: 'go' segue, 'stop' fecha com o que foi feito. Pendente = a pergunta aberta: nada anda. */
  gate(): 'go' | 'stop' | Promise<'go' | 'stop'>;
  /** Antes de desenhar o quadro, depois do gate (os quadros de vídeo que ele mostra). Ausente = nada a esperar. */
  prepare?(frame: number): void | Promise<void>;
  /** Depois de cada passo (1..gifStepsTotal). */
  progress(done: number, total: number): void;
}
export interface GifExportResult {
  /** Sempre um GIF válido, com o trailer; parado antes da 1ª imagem é o GIF sem imagem (emptyAnimatedGif). Nunca null. */
  readonly bytes: Uint8Array;
  /** Quadros da linha do tempo cobertos pelas imagens emitidas (soma de runs[].count); 0 = GIF sem imagem. */
  readonly frames: number;
  /** frames === movie.frameCount. */
  readonly complete: boolean;
}

/**
 * Conduz o encodeAnimatedGifSteps: gate antes de cada passo (stop fecha o GIF com os quadros feitos; stop antes do 1º passo não desenha nada e dá o GIF sem imagem), progress depois.
 * Cede (await) a cada passo. Rejeita com o erro do desenho. Sem stop, os bytes são os do encodeAnimatedGif.
 */
export async function exportGif(movie: GifMovie, deps: GifExportDeps): Promise<GifExportResult> {
  const total = gifStepsTotal(movie);
  const steps = encodeAnimatedGifSteps(movie, deps.render);
  let done = 0;
  for (;;) {
    const stop = (await deps.gate()) === 'stop';
    if (stop && done === 0) return { bytes: emptyAnimatedGif(movie), frames: 0, complete: false };
    // O passo seguinte desenha o quadro done % N (o histograma e depois as imagens).
    if (!stop && done < total && deps.prepare) await deps.prepare(done % movie.frameCount);
    const step = stop ? steps.next(true) : steps.next();
    if (step.done) {
      const frames = step.value.runs.reduce((n, r) => n + r.count, 0);
      return { bytes: step.value.bytes, frames, complete: frames === movie.frameCount };
    }
    done = step.value;
    deps.progress(done, total);
  }
}
