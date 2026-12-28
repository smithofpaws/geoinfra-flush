// Só do e2e: a mistura esperada, feita direto dos arquivos WAV, e a comparação com o que foi gravado da saída. De propósito não usa a agenda nem o
// PCM do programa: um erro neles não pode passar nos dois lados. Puro.

import { SOUND_LEAD } from './soundClock';
import { SOUND_RATE_HZ } from './sound';
import { soundRateCode, type parseWav } from './soundImport';

/** Um som esperado, em segundos desde o primeiro som da gravação. */
export interface ExpectedSound {
  readonly file: string;
  readonly at: number;
  readonly from: number;
  readonly seconds: number;
  /** Trecho do arquivo que se repete, [início, fim] em s. Ausente = inteiro. */
  readonly clip?: readonly [number, number];
  /** Volume [t, esquerdo, direito] (t em s desde o começo do trecho, 1 = 100%), reta entre eles, sem recomeçar nas repetições. */
  readonly envelope?: readonly (readonly [number, number, number])[];
  /** Numa saída rápida, o quadro dele cai antes de a saída aceitar som: o motor o começa atrasado, numa amostra inteira do arquivo. */
  readonly late?: true;
}

/** O volume de um canal (1 ou 2 na lista) no instante `t`: antes do primeiro ponto e depois do último o nível fica. */
function volumeAt(points: NonNullable<ExpectedSound['envelope']>, t: number, ch: 1 | 2): number {
  let k = -1;
  while (k + 1 < points.length && points[k + 1]![0] <= t) k++;
  const a = points[Math.max(0, k)]!;
  const b = points[k + 1];
  if (k < 0 || !b) return a[ch];
  return a[ch] + ((b[ch] - a[ch]) * (t - a[0])) / (b[0] - a[0]);
}

/** Um som esperado numa apresentação: `visit` (a partir de 1) = a chegada a um slide de cujo começo `at` é contado; `until` = a chegada que o corta (ausente = a seguinte; false = não corta). */
export interface VisitSound extends ExpectedSound {
  readonly visit?: number;
  /** Com `visit`: `at` conta da imagem da chegada (um quadro que a timeline da tela alcança depois), não do primeiro som. Antes de uma saída lenta aceitar som, o dele espera por ela e guarda a distância da chegada. */
  readonly image?: true;
  readonly until?: number | false;
}

/** Os sons de uma apresentação no relógio da gravação, com as chegadas dela (`at` = a imagem, `from` = o primeiro instante em que um som pôde começar). Sem `visit` o som vai como veio. */
export function slideVisitSounds(sounds: readonly VisitSound[], visits: readonly { readonly at: number; readonly from: number }[], lead = 0): readonly ExpectedSound[] {
  return sounds.flatMap(({ visit, until, image, ...s }) => {
    if (visit === undefined) return [s];
    const arrival = visits[visit - 1];
    if (!arrival) throw new Error(`sem a visita ${visit}`);
    // Até FIRST_TURN_LIMIT é o quadro da própria chegada (fromFirstTurn o empurra até aí): ele só espera a saída.
    const early = !!image && arrival.at + s.at < arrival.from;
    const own = !!image && s.at <= FIRST_TURN_LIMIT;
    // Na saída rápida o quadro seguinte sai no instante dele, sem o começo que já passou.
    const waits = !image || (early && (own || lead > SOUND_LEAD));
    const at = waits ? arrival.from + (own ? 0 : s.at) : arrival.at + s.at;
    const late = early && !waits ? { late: true as const } : {};
    const leave = until === false ? Infinity : (visits[(until ?? visit + 1) - 1]?.at ?? Infinity);
    const seconds = Math.min(s.seconds, leave - at);
    return seconds > 0 ? [{ ...s, at, seconds, ...late }] : [];
  });
}

/** O piso e o teto (s) do trecho entre a imagem de uma chegada e o som que fica fora da comparação. */
export const CUT_FLOOR = 0.2;
export const CUT_CEILING = 0.3;

export interface ArrivalCuts {
  readonly cuts: readonly (readonly [number, number])[];
  readonly limit: number;
  /** O limite passa do teto: a saída é lenta demais para a gravação servir de medida. */
  readonly slow: boolean;
  readonly problem: string | null;
}

/**
 * O corte pedido por um avanço só sai entre a imagem da chegada e o primeiro instante que a saída ainda aceita: esse trecho não conta. O tamanho dele
 * acompanha o atraso medido da saída (`latency`), mais a antecedência do motor (`lead`) e dois quadros da tela. Uma chegada de antes de a saída abrir
 * (`since`) não se ouve.
 */
export function arrivalCuts(arrivals: readonly { readonly at: number; readonly from: number }[], since: number, output: { readonly latency: number; readonly lead: number }): ArrivalCuts {
  const limit = Math.max(CUT_FLOOR, output.latency + output.lead + 2 / 60);
  const cuts: [number, number][] = [];
  let problem: string | null = null;
  arrivals.forEach(({ at, from }, k) => {
    if (at < since) return;
    if (from - at <= limit) cuts.push([at, from]);
    else problem ??= `o som da chegada ${k + 1} saiu ${(from - at).toFixed(3)} s depois da imagem (limite ${limit.toFixed(3)} s)`;
  });
  return { cuts, limit, slow: limit > CUT_CEILING, problem };
}

/** A maior volta de animação (s) em que o som da primeira imagem ainda pode começar; além dela o relógio do começo está errado. */
const FIRST_TURN_LIMIT = 0.02;

/**
 * O som da primeira imagem começa na primeira volta de animação da página, até uma volta depois da origem: os que começariam antes dela (`delay`, s
 * desde a origem) começam nela. Vai antes de slideVisitSounds, para o corte pela saída do slide ficar onde está.
 */
export function fromFirstTurn(sounds: readonly VisitSound[], delay: number): readonly VisitSound[] {
  if (!(delay > 0 && delay <= FIRST_TURN_LIMIT)) return sounds;
  return sounds.map((s) => ((s.visit === undefined || (s.image && s.visit === 1)) && s.at < delay ? { ...s, at: delay } : s));
}

/**
 * O esperado com o primeiro trecho (1 s) de cada som atrasado começando `samples` amostras antes. O trecho termina no fim nominal, e o que vem depois
 * fica no lugar: deslocar o fim junto deixaria uma amostra errada na emenda.
 */
export function shiftLateStart(sounds: readonly ExpectedSound[], samples: number, rateHz: number): readonly ExpectedSound[] {
  if (samples === 0) return sounds;
  const by = samples / rateHz;
  return sounds.flatMap((s) => {
    if (!s.late) return [s];
    const first = { ...s, at: s.at - by, seconds: Math.min(1, s.seconds) + by };
    return s.seconds > 1 ? [first, { ...s, at: s.at + 1, from: s.from + 1, seconds: s.seconds - 1 }] : [first];
  });
}

/** O que se ouve dos sons esperados quando a saída só abre em `since`: o que já acabou sai, o que soa entra no ponto. */
export function audibleFrom(sounds: readonly ExpectedSound[], since: number): readonly ExpectedSound[] {
  return sounds.flatMap((s) => {
    const end = s.at + s.seconds;
    if (end <= since) return [];
    if (s.at >= since) return [s];
    return [{ ...s, at: since, from: s.from + since - s.at, seconds: end - since }];
  });
}

export type WavSource = NonNullable<ReturnType<typeof parseWav>>;

type Stereo = readonly [Float32Array, Float32Array];

/**
 * A mistura a `rateHz`: interpolação linear entre amostras, passadas emendadas, soma simples. A taxa de cada WAV é a do modelo
 * (8000 Hz toca a 5512,5).
 */
export function mixExpected(sounds: readonly ExpectedSound[], files: ReadonlyMap<string, WavSource>, rateHz: number): Stereo {
  const length = Math.max(0, ...sounds.map((s) => Math.round((s.at + s.seconds) * rateHz)));
  const out: Stereo = [new Float32Array(length), new Float32Array(length)];
  for (const s of sounds) {
    const wav = files.get(s.file);
    if (!wav) throw new Error(`sem o arquivo ${s.file}`);
    const rate = SOUND_RATE_HZ[soundRateCode(wav.rateHz)];
    const bytes = wav.bits / 8;
    const frames = wav.samples.length / (bytes * wav.channels);
    const view = new DataView(wav.samples.buffer, wav.samples.byteOffset, wav.samples.byteLength);
    const [head, tail] = s.clip ? [Math.round(s.clip[0] * rate), Math.min(frames, Math.round(s.clip[1] * rate))] : [0, frames];
    const sample = (i: number, ch: number): number => {
      const at = ((head + (i % (tail - head))) * wav.channels + ch) * bytes;
      return wav.bits === 16 ? view.getInt16(at, true) / 32768 : (wav.samples[at]! - 128) / 128;
    };
    const first = Math.round(s.at * rateHz);
    for (let n = first; n < Math.round((s.at + s.seconds) * rateHz); n++) {
      const pos = ((n - first) / rateHz + s.from) * rate;
      const i = Math.floor(pos);
      const frac = pos - i;
      for (let ch = 0; ch < 2; ch++) {
        const c = Math.min(ch, wav.channels - 1);
        const volume = s.envelope?.length ? volumeAt(s.envelope, (n - first) / rateHz + s.from, ch === 0 ? 1 : 2) : 1;
        out[ch]![n]! += (sample(i, c) * (1 - frac) + sample(i + 1, c) * frac) * volume;
      }
    }
  }
  return out;
}

/**
 * Onde cada bloco gravado entra, em amostras desde o primeiro, e os trechos que faltam. O worklet às vezes repete o número do bloco anterior num bloco
 * novo (nenhum se perde: o contador dele segue inteiro): o repetido vai logo depois do anterior, em vez de cobri-lo e deixar um buraco.
 */
export function placeBlocks(frames: readonly number[], size: number): { readonly starts: readonly number[]; readonly length: number; readonly lost: readonly [number, number][] } {
  const starts: number[] = [];
  const lost: [number, number][] = [];
  let end = 0;
  for (const frame of frames) {
    const start = Math.max(frame - frames[0]!, end);
    if (start > end) lost.push([end, start]);
    starts.push(start);
    end = start + size;
  }
  return { starts, length: end, lost };
}

/** Silêncio que separa dois trechos de som. */
const GAP_SECONDS = 0.02;

/** Quantos trechos de som separados por silêncio a gravação tem. */
export function soundBursts(recorded: Stereo, rateHz: number): number {
  const gap = Math.round(GAP_SECONDS * rateHz);
  let count = 0;
  let quiet = gap;
  for (let i = 0; i < recorded[0].length; i++) {
    if (Math.abs(recorded[0][i]!) > NOISE || Math.abs(recorded[1][i]!) > NOISE) {
      if (quiet >= gap) count++;
      quiet = 0;
    } else quiet++;
  }
  return count;
}

export interface SoundComparison {
  readonly ok: boolean;
  readonly offsetSamples: number;
  /** Erro RMS da pior janela como fração do pico RMS do esperado. */
  readonly worstWindowError: number;
  readonly worstWindowAt: number;
  readonly problem: string | null;
}

const WINDOW_SECONDS = 0.01;
const ERROR_LIMIT = 0.02;
const EDGE_LIMIT = 0.1;
const SEARCH = 256;
const NEAR_SEARCH = 4;
/** Acima disto de amostras perdidas (do primeiro som esperado em diante) a gravação não serve de medida. */
const LOST_LIMIT = 0.02;
/** Abaixo disto a amostra é silêncio. */
const NOISE = 1e-4;

const firstSound = (s: Stereo): number => {
  for (let i = 0; i < s[0].length; i++) if (Math.abs(s[0][i]!) > NOISE || Math.abs(s[1][i]!) > NOISE) return i;
  return -1;
};

const at = (data: Float32Array, i: number): number => (i >= 0 && i < data.length ? data[i]! : 0);

/**
 * Alinha pelo primeiro som e compara em janelas de 10 ms. `edges` = os começos e fins de som (s), cujas janelas têm mais folga; `ignore` = trechos
 * [de, até] (s) que não entram na conta: o instante de um corte dado por um gesto só se sabe por alto.
 */
export function compareRecording(
  recorded: Stereo,
  expected: Stereo,
  rateHz: number,
  edges: readonly number[] = [],
  ignore: readonly (readonly [number, number])[] = [],
  lost: readonly (readonly [number, number])[] = [],
  near?: number,
): SoundComparison {
  const size = Math.round(WINDOW_SECONDS * rateHz);
  const r0 = firstSound(recorded);
  const e0 = firstSound(expected);
  const fail = (problem: string, offsetSamples = 0): SoundComparison => ({ ok: false, offsetSamples, worstWindowError: 1, worstWindowAt: 0, problem });
  if (e0 < 0) return r0 < 0 ? { ok: true, offsetSamples: 0, worstWindowError: 0, worstWindowAt: 0, problem: null } : fail('esperado silêncio e há som gravado');
  if (r0 < 0) return fail('nada foi gravado');
  // O que se perdeu antes do lugar do primeiro som não muda o que se compara.
  const opens = (near ?? r0 - e0) + e0 - size;
  const lostSamples = lost.reduce((n, [a, b]) => (b <= opens ? n : n + b - a), 0);
  const lostShare = lostSamples / recorded[0].length;
  if (lostShare > LOST_LIMIT) return fail(`a gravação perdeu ${(lostShare * 100).toFixed(1)}% das amostras`);
  const missing = (from: number, to: number): boolean => lost.some(([a, b]) => from < b && to > a);

  // O deslocamento que melhor casa o começo vale para todos os sons: um som fora do tempo reprova.
  // `near` = o deslocamento que quem gravou já sabe: um tom que se repete casa igual a cada período e o primeiro som não decide.
  let offset = near ?? r0 - e0;
  let best = Infinity;
  // Amostras perdidas no começo do som atrasam o primeiro som gravado: a busca recua o tanto delas.
  const lead = lost.reduce((n, [a, b]) => (b >= r0 - size && a <= r0 ? n + b - a : n), 0);
  const [low, high] = near === undefined ? [r0 - e0 - SEARCH - lead, r0 - e0 + SEARCH] : [near - NEAR_SEARCH, near + NEAR_SEARCH];
  for (let o = low; o <= high; o++) {
    let sum = 0;
    let counted = 0;
    for (let i = e0; i < e0 + size * 10 && (lost.length > 0 || sum < best); i++) {
      if (lost.length > 0 && missing(i + o, i + o + 1)) continue;
      sum += (at(recorded[0], i + o) - at(expected[0], i)) ** 2 + (at(recorded[1], i + o) - at(expected[1], i)) ** 2;
      counted++;
    }
    // Com perdas, a média: um deslocamento não ganha por comparar menos amostras.
    const score = lost.length > 0 ? sum / Math.max(1, counted) : sum;
    if (score < best) {
      best = score;
      offset = o;
    }
  }

  const rms = (data: Float32Array, start: number): number => {
    let sum = 0;
    for (let i = start; i < start + size; i++) sum += at(data, i) ** 2;
    return Math.sqrt(sum / size);
  };
  let peak = 0;
  for (let ch = 0; ch < 2; ch++) for (let w = 0; w < expected[ch]!.length; w += size) peak = Math.max(peak, rms(expected[ch]!, w));
  const edgeSamples = edges.map((t) => Math.round(t * rateHz));

  let worst = 0;
  let worstAt = 0;
  let problem: string | null = null;
  const end = Math.max(expected[0].length, recorded[0].length - offset);
  for (let w = Math.min(0, -offset); w < end; w += size) {
    if (ignore.some(([from, to]) => w + size > from * rateHz && w < to * rateHz)) continue;
    if (missing(w + offset, w + offset + size)) continue;
    const limit = edgeSamples.some((e) => e >= w - SEARCH && e <= w + size + SEARCH) ? EDGE_LIMIT : ERROR_LIMIT;
    for (let ch = 0; ch < 2; ch++) {
      let sum = 0;
      for (let i = w; i < w + size; i++) sum += (at(recorded[ch]!, i + offset) - at(expected[ch]!, i)) ** 2;
      const error = Math.sqrt(sum / size) / peak;
      if (error > worst) {
        worst = error;
        worstAt = w / rateHz;
      }
      if (error > limit && !problem) problem = `canal ${ch === 0 ? 'esquerdo' : 'direito'} difere ${(error * 100).toFixed(1)}% aos ${(w / rateHz).toFixed(3)} s`;
    }
  }
  return { ok: problem === null, offsetSamples: offset, worstWindowError: worst, worstWindowAt: worstAt, problem };
}

/** Uma volta da tela durante uma abertura: performance.now (ms), a leitura do relógio da saída e, com o som aberto, a diferença em vigor e o começo dele (s). */
export interface OpeningTurn {
  readonly now: number;
  readonly contextTime: number;
  readonly performanceTime: number;
  readonly offset: number | null;
  readonly since: number | null;
}

export interface PageOpening {
  /** ms: a diferença menos a firme, a pior entre a com que os sons da abertura foram marcados e as em vigor desde que o primeiro se ouve. */
  readonly off: number;
  /** ms do gesto ao primeiro som ouvido. */
  readonly wait: number;
  /** Quantas aberturas foram desfeitas. */
  readonly redone: number;
}

/** Desta distância do gesto (ms) em diante a saída já se encheu: a mediana das leituras daí é a firme. */
const FIRM_AFTER_MS = 1000;

/** `gesture` em ms. null = o som não abriu, ou não há leitura de 1 s depois do gesto em diante. */
export function pageOpening(gesture: number, turns: readonly OpeningTurn[]): PageOpening | null {
  const readings = turns
    .filter((t) => t.now >= gesture + FIRM_AFTER_MS && t.contextTime > 0)
    .map((t) => t.contextTime - t.performanceTime / 1000)
    .sort((a, b) => a - b);
  const firm = readings[readings.length >> 1];
  if (firm === undefined) return null;
  let off: number | null = null;
  let since: number | null = null;
  let redone = 0;
  // A diferença da primeira volta de um começo é a dos sons marcados na abertura: trocada depois, eles continuam onde estavam.
  let marked = 0;
  for (const t of turns) {
    if (t.offset === null || t.since === null) continue;
    // Refeita na mesma volta, a abertura só se vê pelo começo, que muda.
    if (since !== null && t.since !== since) redone++;
    if (t.since !== since) marked = (t.offset - firm) * 1000;
    since = t.since;
    if (t.now / 1000 + firm < t.since) continue;
    const by = (t.offset - firm) * 1000;
    if (off === null || Math.abs(by) > Math.abs(off)) off = by;
  }
  if (off !== null && Math.abs(marked) > Math.abs(off)) off = marked;
  return off === null || since === null ? null : { off, wait: (since - firm) * 1000 - gesture, redone };
}
