// Do PCM aos quadros MPEG Layer III (ISO/IEC 11172-3 e 13818-3), escrito do padrão público: ataque e tipo de bloco, limiar por banda, o passo de
// cada banda direto do limiar, a busca do ganho que cabe, Huffman e o reservatório de bits. Quantos quadros, de que tamanho e com que atraso quem diz é
// o plano; aqui só entra o som. Puro: o mesmo PCM dá os mesmos bytes, e nenhum conteúdo faz lançar.
import { mdct, polyphase, type BlockType } from './filterbank';
import { mp3FrameBytes, mp3Key, type Mp3Output } from './plan';
import { BANDS, LSF_COUNTS, PAIRS, PRETAB, QUADS, SLEN } from './tables';

/** Escreve em `out[canal]` as próximas `length` amostras (−1 a 1). Pedida sempre em sequência; depois do fim, zeros. */
export type Mp3Source = (out: readonly Float64Array[], length: number) => void;
export interface Mp3Encoder {
  /** O quadro seguinte, inteiro. */
  next(): Uint8Array;
}

/** O atraso do par análise e síntese; o resto do atraso declarado são zeros na frente. */
const FILTER_DELAY = 1057;

const KBPS1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const KBPS2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
/** A banda que passa (Hz) em cada combinação de taxa, canais e kbps. */
const CUTOFF: Readonly<Record<string, number>> = {
  '1m8': 3000, '1m16': 4400, '1m20': 5100, '1s20': 3900, '1s24': 4300,
  '2m24': 6700, '2m32': 8100, '2m40': 9600, '2s48': 7700, '2s56': 8400, '2s64': 10500,
  '3m64': 13400, '3m80': 16200, '3m112': 17700, '3m128': 18400, '3s80': 11700, '3s112': 14300, '3s128': 15700, '3s160': 20200,
};

/** Até que frequência (Hz) o som passa nessa saída. */
export const mp3Cutoff = (o: Mp3Output): number => CUTOFF[mp3Key(o)]!;

// ---------- Huffman ----------

/** Por tabela: os bits de cada par (limitado a 15), com os sinais e os bits extras. */
const PAIR_BITS = PAIRS.map((p) => {
  if (!p) return null;
  const { side, len } = p.table;
  return Uint8Array.from({ length: 256 }, (_, i) => {
    const x = i >> 4;
    const y = i & 15;
    return x < side && y < side ? len[x * side + y]! + (x ? 1 : 0) + (y ? 1 : 0) + (x === 15 ? p.linbits : 0) + (y === 15 ? p.linbits : 0) : 0;
  });
});
/** As tabelas que alcançam cada máximo abaixo de 16. */
const SMALL: readonly (readonly number[])[] = [[0], [1], [2, 3], [5, 6], [7, 8, 9], [7, 8, 9], [10, 11, 12], [10, 11, 12], [13, 15], [13, 15], [13, 15], [13, 15], [13, 15], [13, 15], [13, 15], [13, 15]];
const LINBITS_16 = [1, 2, 3, 4, 6, 8, 10, 13];
const LINBITS_24 = [4, 5, 6, 7, 8, 9, 11, 13];
const QUAD_BITS = QUADS.map((q) => q.len.map((l, i) => l + ((i >> 3) & 1) + ((i >> 2) & 1) + ((i >> 1) & 1) + (i & 1)));

/** A tabela mais barata para os pares de [a, b) e quantos bits ela gasta. */
function tableFor(ix: Int32Array, a: number, b: number): [number, number] {
  let max = 0;
  for (let i = a; i < b; i++) if (ix[i]! > max) max = ix[i]!;
  if (!max) return [0, 0];
  const need = max - 15;
  const cand = max < 16 ? SMALL[max]! : [16 + LINBITS_16.findIndex((l) => need < 2 ** l), 24 + LINBITS_24.findIndex((l) => need < 2 ** l)];
  let best = 0;
  let bits = Infinity;
  for (const t of cand) {
    const len = PAIR_BITS[t]!;
    let s = 0;
    for (let i = a; i < b; i += 2) {
      const x = ix[i]!;
      const y = ix[i + 1]!;
      s += len[(x > 15 ? 15 : x) * 16 + (y > 15 ? 15 : y)]!;
    }
    if (s < bits) {
      bits = s;
      best = t;
    }
  }
  return [best, bits];
}

interface Coded {
  /** Linhas em pares (big values) e onde os quádruplos acabam. */
  big: number;
  count1: number;
  quad: 0 | 1;
  tables: number[];
  r0: number;
  r1: number;
  bits: number;
}

/** Os bits dos coeficientes. `fine` procura a melhor divisão em três regiões. */
function countBits(ix: Int32Array, long: readonly number[], type: BlockType, fine: boolean, edge: number): Coded {
  let top = 576;
  while (top > 0 && !ix[top - 1] && !ix[top - 2]) top -= 2;
  let q = top;
  let a = 0;
  let b = 0;
  while (q >= 4 && ix[q - 1]! < 2 && ix[q - 2]! < 2 && ix[q - 3]! < 2 && ix[q - 4]! < 2) {
    const v = ix[q - 4]! * 8 + ix[q - 3]! * 4 + ix[q - 2]! * 2 + ix[q - 1]!;
    a += QUAD_BITS[0]![v]!;
    b += QUAD_BITS[1]![v]!;
    q -= 4;
  }
  const out: Coded = { big: q, count1: top, quad: b < a ? 1 : 0, tables: [0, 0, 0], r0: 0, r1: 0, bits: Math.min(a, b) };
  if (!q) return out;
  if (type !== 0) {
    const e0 = Math.min(q, edge);
    const [t0, b0] = tableFor(ix, 0, e0);
    const [t1, b1] = tableFor(ix, e0, q);
    out.tables = [t0, t1, 0];
    out.bits += b0 + b1;
    return out;
  }
  if (!fine) {
    let bands = 0;
    while (long[bands]! < q) bands++;
    const r0 = Math.max(0, Math.min(15, Math.round(bands / 3) - 1));
    const r1 = Math.max(0, Math.min(7, Math.round((2 * bands) / 3) - r0 - 2));
    const e0 = Math.min(q, long[r0 + 1]!);
    const e1 = Math.min(q, long[Math.min(22, r0 + r1 + 2)]!);
    const x = tableFor(ix, 0, e0);
    const y = tableFor(ix, e0, e1);
    const z = tableFor(ix, e1, q);
    out.tables = [x[0], y[0], z[0]];
    out.r0 = r0;
    out.r1 = r1;
    out.bits += x[1] + y[1] + z[1];
    return out;
  }
  const tail: [number, number][] = [];
  for (let e = 2; e <= 22; e++) tail[e] = tableFor(ix, Math.min(q, long[e]!), q);
  let best = Infinity;
  for (let r0 = 0; r0 < 16; r0++) {
    const e0 = Math.min(q, long[r0 + 1]!);
    const head = tableFor(ix, 0, e0);
    if (head[1] >= best) break;
    for (let r1 = 0; r1 < 8 && r0 + r1 + 2 <= 22; r1++) {
      const e1 = Math.min(q, long[r0 + r1 + 2]!);
      const last = tail[r0 + r1 + 2]!;
      if (head[1] + last[1] >= best) continue;
      const mid = tableFor(ix, e0, e1);
      const s = head[1] + mid[1] + last[1];
      if (s < best) {
        best = s;
        out.tables = [head[0], mid[0], last[0]];
        out.r0 = r0;
        out.r1 = r1;
      }
      if (e1 >= q) break;
    }
    if (e0 >= q) break;
  }
  out.bits += best;
  return out;
}

// ---------- Bits ----------

function bitWriter(size: number) {
  const bytes = new Uint8Array(size);
  let n = 0;
  return {
    put(v: number, width: number): void {
      for (let i = width - 1; i >= 0; i--, n++) if ((v >>> i) & 1) bytes[n >> 3]! |= 128 >> (n & 7);
    },
    bytes: (): Uint8Array => bytes.subarray(0, Math.ceil(n / 8)),
  };
}

// ---------- O que se ouve ----------

const bark = (hz: number): number => 13 * Math.atan(0.00076 * hz) + 3.5 * Math.atan((hz / 7500) ** 2);
/** O limiar de audição (dB), com a plena escala em 96 dB. */
const hearing = (hz: number): number => {
  const k = Math.max(0.05, hz / 1000);
  return 3.64 * k ** -0.8 - 6.5 * Math.exp(-0.6 * (k - 3.3) ** 2) + 0.001 * k ** 4;
};

/** O que um tipo de bloco precisa saber das suas bandas. */
interface BandSet {
  /** Onde cada banda começa nas 576 linhas codificadas (nos curtos, as três janelas de cada banda em seguida). */
  readonly start: readonly number[];
  /** Quanto a energia de uma banda se espalha nas outras, por janela. */
  readonly spread: readonly (readonly number[])[];
  /** Quanto abaixo da energia espalhada o ruído fica. */
  readonly offset: readonly number[];
  /** O limiar de audição de cada banda. */
  readonly quiet: readonly number[];
  readonly windows: 1 | 3;
}
function bandSet(edges: readonly number[], lines: number, rate: number, windows: 1 | 3): BandSet {
  const count = edges.length - 1;
  const hz = (line: number): number => (line * rate) / (2 * lines);
  const at = Array.from({ length: count }, (_, b) => bark(hz((edges[b]! + edges[b + 1]!) / 2)));
  // 15 dB por Bark para cima, 27 para baixo.
  const spread = at.map((i) => at.map((j) => (i >= j ? 10 ** ((-15 * (i - j)) / 10) : 10 ** ((27 * (i - j)) / 10))));
  // De 20 dB no grave a 5 dB no agudo.
  const offset = at.map((z) => 10 ** (-(20 - 15 * Math.min(1, z / 24)) / 10));
  const quiet = Array.from({ length: count }, (_, b) => {
    let min = Infinity;
    for (let i = edges[b]!; i < edges[b + 1]!; i++) min = Math.min(min, hearing(hz(i + 0.5)));
    return 10 ** ((min - 96) / 10) * (edges[b + 1]! - edges[b]!) * 0.01;
  });
  const start = [0];
  for (let b = 0; b < count; b++) for (let w = 0; w < windows; w++) start.push(start[start.length - 1]! + edges[b + 1]! - edges[b]!);
  return { start, spread, offset, quiet, windows };
}

interface Masking {
  readonly energy: Float64Array;
  readonly limit: Float64Array;
}
function maskingOf(x: Float64Array, set: BandSet): Masking {
  const { start, spread, offset, quiet, windows } = set;
  const n = start.length - 1;
  const energy = new Float64Array(n);
  const limit = new Float64Array(n);
  for (let b = 0; b < n; b++) {
    let s = 0;
    for (let i = start[b]!; i < start[b + 1]!; i++) s += x[i]! * x[i]!;
    energy[b] = s;
  }
  for (let w = 0; w < windows; w++) {
    for (let b = 0; b < offset.length; b++) {
      const row = spread[b]!;
      let s = 0;
      for (let k = 0; k < offset.length; k++) s += row[k]! * energy[k * windows + w]!;
      limit[b * windows + w] = Math.max(s * offset[b]!, quiet[b]!);
    }
  }
  return { energy, limit };
}
/** Quantos bits o grânulo pede: meio bit por linha para cada dobro da energia sobre o limiar. */
function demandOf({ energy, limit }: Masking, set: BandSet): number {
  let s = 0;
  for (let b = 0; b < energy.length; b++) if (energy[b]! > limit[b]!) s += (set.start[b + 1]! - set.start[b]!) * 0.5 * Math.log2(energy[b]! / limit[b]!);
  return s;
}

// ---------- Quantização ----------

interface Granule {
  type: BlockType;
  x: Float64Array;
  ix: Int32Array;
  coded: Coded;
  gain: number;
  sf: Int32Array;
  scale: 0 | 1;
  pre: 0 | 1;
  sub: number[];
  /** Bits dos fatores de escala, o scalefac_compress e os grupos com a largura de cada um. */
  sfBits: number;
  compress: number;
  widths: number[];
  counts: readonly number[];
}

/** O maior valor que uma tabela de Huffman escreve. */
const IX_MAX = 8206;
const ROUND = 0.38;

// ---------- O codificador ----------

/** `delay`: o SeekSamples que o SWF declara, a posição da amostra 0 da fonte no som decodificado. `total`: quantos quadros serão pedidos, se se sabe. */
export function mp3Encoder(o: Mp3Output, source: Mp3Source, delay: number, total = Infinity): Mp3Encoder {
  const channels = o.channels;
  const lsf = o.rate !== 3;
  const rate = o.rate * 11025 + (o.rate === 3 ? 11025 : 0);
  const perFrame = lsf ? 1 : 2;
  const bands = BANDS[rate]!;
  const cutLine = Math.min(576, Math.round((mp3Cutoff(o) / (rate / 2)) * 576));
  const subbands = Math.min(32, Math.ceil(cutLine / 18) + 1);
  const side = lsf ? (channels === 1 ? 9 : 17) : channels === 1 ? 17 : 32;
  const maxBack = lsf ? 255 : 511;
  const longSet = bandSet(bands.long, 576, rate, 1);
  const shortSet = bandSet(bands.short, 192, rate, 3);
  /** Nos curtos, de que linha da MDCT vem cada linha codificada. */
  const shortOrder = new Int32Array(576);
  let p = 0;
  for (let b = 0; b < 13; b++) for (let w = 0; w < 3; w++) for (let j = bands.short[b]!; j < bands.short[b + 1]!; j++) shortOrder[p++] = 3 * j + w;

  // ----- A entrada, grânulo a grânulo -----

  const banks = Array.from({ length: channels }, polyphase);
  const input = Array.from({ length: channels }, () => new Float64Array(576));
  /** As subbandas dos três últimos grânulos de cada canal: o anterior, o que se codifica e o seguinte. */
  const ring = Array.from({ length: channels }, () => [new Float64Array(576)]);
  let lead = delay - FILTER_DELAY;
  const feed = (): void => {
    const zeros = Math.min(576, Math.max(0, lead));
    lead -= zeros;
    for (const c of input) c.fill(0);
    if (zeros < 576) source(zeros ? input.map((c) => c.subarray(zeros)) : input, 576 - zeros);
    ring.forEach((list, c) => {
      const out = list.length === 3 ? list.shift()! : new Float64Array(576);
      banks[c]!(input[c]!, out);
      list.push(out);
    });
  };

  // Ataque: a energia das subbandas acima da primeira, em terços de grânulo, contra a média recente.
  const average = new Array<number>(channels).fill(0);
  /** O terço do ataque no grânulo mais novo, ou −1. */
  const attackOf = (): number => {
    let found = -1;
    for (let c = 0; c < channels; c++) {
      const g = ring[c]![ring[c]!.length - 1]!;
      for (let third = 0; third < 3; third++) {
        let e = 1e-9;
        for (let sb = 1; sb < 32; sb++) for (let t = 6 * third; t < 6 * third + 6; t++) e += g[sb * 18 + t]! ** 2;
        if (e > 2 * average[c]! && e > 1e-5 && found < 0) found = third;
        average[c] = Math.max(e * 0.4, average[c]! * 0.6 + e * 0.4);
      }
    }
    return found;
  };
  let attack = -1;
  let attackNext = -1;
  let wasShort = false;
  let forced = false;
  let primed = false;
  /** O tipo e as linhas do próximo grânulo de cada canal. Os dois canais têm sempre o mesmo tipo. */
  const analyse = (): { type: BlockType; x: Float64Array[] } => {
    // Ataque nos dois primeiros terços: o próprio grânulo é curto; no último, o seguinte.
    const short = forced || (attack >= 0 && attack < 2);
    const nextShort = attack === 2 || (attackNext >= 0 && attackNext < 2);
    const type: BlockType = short || (wasShort && nextShort) ? 2 : wasShort ? 3 : nextShort ? 1 : 0;
    forced = attack === 2;
    wasShort = type === 2;
    const x = ring.map((list) => {
      const lines = new Float64Array(576);
      mdct(list[0]!, list[1]!, type, subbands, lines);
      if (type !== 2) return lines.fill(0, cutLine);
      const sorted = new Float64Array(576);
      for (let i = 0; i < 576; i++) if (shortOrder[i]! < cutLine) sorted[i] = lines[shortOrder[i]!]!;
      return sorted;
    });
    feed();
    attack = attackNext;
    attackNext = attackOf();
    return { type, x };
  };

  // ----- A quantização de um grânulo -----

  const root = new Float64Array(576);
  let lastGain = 180;
  /** Quantiza com o passo que o limiar pede em cada banda, em no máximo `target` bits. */
  const quantize = (x: Float64Array, type: BlockType, mask: Masking, target: number): Granule => {
    const set = type === 2 ? shortSet : longSet;
    const { start } = set;
    const count = start.length - 1;
    const factors = type === 2 ? 36 : 21;
    const gr: Granule = { type, x, ix: new Int32Array(576), coded: { big: 0, count1: 0, quad: 0, tables: [0, 0, 0], r0: 0, r1: 0, bits: 0 }, gain: 100, sf: new Int32Array(39), scale: 0, pre: 0, sub: [0, 0, 0], sfBits: 0, compress: 0, widths: [0, 0, 0, 0], counts: [] };
    let peak = 0;
    for (let i = 0; i < 576; i++) {
      const a = Math.abs(x[i]!);
      root[i] = Math.sqrt(a * Math.sqrt(a));
      if (a > peak) peak = a;
    }
    if (peak < 1e-7) return gr;

    // O passo pedido por banda (em log2): o ruído fica entre o limiar dela e a média geométrica das bandas.
    let mean = 0;
    let weight = 0;
    for (let b = 0; b < count; b++) {
      if (mask.energy[b]! <= 0) continue;
      const w = start[b + 1]! - start[b]!;
      mean += w * Math.log2(mask.limit[b]! / w);
      weight += w;
    }
    mean /= weight || 1;
    const want = new Float64Array(count).fill(NaN);
    let top = -Infinity;
    const own = type === 2 ? 0.8 : 0.6;
    for (let b = 0; b < count; b++) {
      const w = start[b + 1]! - start[b]!;
      let form = 0;
      for (let i = start[b]!; i < start[b + 1]!; i++) form += Math.sqrt(Math.abs(x[i]!));
      if (!form) continue;
      const noise = own * Math.log2(mask.limit[b]! / w) + (1 - own) * mean;
      want[b] = (2 / 3) * (noise + Math.log2(27 / 4) - Math.log2(form / w));
      if (want[b]! > top) top = want[b]!;
    }

    // Os fatores de escala (e, nos curtos, o ganho por janela).
    const limitOf = (b: number): number => (b < (type === 2 ? 18 : 11) ? 15 : 7);
    /** Devolve quanto os fatores passaram do que cabe no campo. */
    const factorsFor = (mult: number): number => {
      let over = 0;
      gr.sub = [0, 0, 0];
      if (type === 2) {
        for (let w = 0; w < 3; w++) {
          let max = -Infinity;
          for (let b = 0; b < 13; b++) if (want[b * 3 + w]! > max) max = want[b * 3 + w]!;
          gr.sub[w] = max === -Infinity ? 0 : Math.max(0, Math.min(7, Math.floor((top - max) / 2)));
        }
      }
      for (let b = 0; b < factors; b++) {
        const d = Number.isNaN(want[b]!) ? 0 : (top - want[b]! - (type === 2 ? 2 * gr.sub[b % 3]! : 0)) / mult;
        let v = Math.max(0, Math.round(d));
        if (v > limitOf(b)) {
          over += v - limitOf(b);
          v = limitOf(b);
        }
        gr.sf[b] = v;
      }
      return over;
    };
    if (factorsFor(0.5) > 0) {
      gr.scale = 1;
      factorsFor(1);
    }
    const mult = gr.scale ? 1 : 0.5;

    const largest = (a: number, b: number): number => {
      let m = 0;
      for (let i = a; i < b; i++) if (gr.sf[i]! > m) m = gr.sf[i]!;
      return m;
    };
    const widthOf = (m: number): number => (m ? 32 - Math.clz32(m) : 0);
    for (;;) {
      gr.pre = 0;
      if (type !== 2 && !lsf) {
        let fits = true;
        for (let b = 11; b < 21; b++) if (gr.sf[b]! < PRETAB[b]!) fits = false;
        if (fits) {
          gr.pre = 1;
          for (let b = 11; b < 21; b++) gr.sf[b]! -= PRETAB[b]!;
        }
      }
      let best = Infinity;
      if (!lsf) {
        const cut = type === 2 ? 18 : 11;
        const low = widthOf(largest(0, cut));
        const high = widthOf(largest(cut, factors));
        SLEN.forEach(([a, b], k) => {
          const bits = cut * a! + (factors - cut) * b!;
          if (a! >= low && b! >= high && bits < best) {
            best = bits;
            gr.compress = k;
            gr.widths = [a!, b!];
          }
        });
        gr.counts = [cut, factors - cut];
      } else {
        for (let block = 0; block < 2; block++) {
          const counts = LSF_COUNTS[block]![type === 2 ? 1 : 0]!;
          let at = 0;
          let bits = 0;
          let ok = true;
          const w = counts.map((n, i) => {
            const v = widthOf(largest(at, at + n));
            at += n;
            bits += n * v;
            if (v > (i < 2 ? 4 : 3) || (block === 1 && i === 3 && v)) ok = false;
            return v;
          });
          if (!ok || bits >= best) continue;
          best = bits;
          gr.widths = w;
          gr.counts = counts;
          gr.compress = block === 0 ? ((w[0]! * 5 + w[1]!) << 4) | (w[2]! << 2) | w[3]! : 400 + (((w[0]! * 5 + w[1]!) << 2) | w[2]!);
        }
      }
      gr.sfBits = best;
      // Os fatores não levam mais que 30% dos bits do grânulo.
      if (best <= 0.3 * target || !best) break;
      if (gr.pre) for (let b = 11; b < 21; b++) gr.sf[b]! += PRETAB[b]!;
      for (let b = 0; b < factors; b++) gr.sf[b] = gr.sf[b]! >> 1;
    }

    // O passo de cada banda em relação ao ganho.
    const rel = new Float64Array(count);
    for (let b = 0; b < count; b++) rel[b] = -(b < factors ? mult * (gr.sf[b]! + (gr.pre ? PRETAB[b]! : 0)) : 0) - (type === 2 ? 2 * gr.sub[b % 3]! : 0);
    /** O menor ganho em que nenhum valor passa do que as tabelas escrevem. */
    let floor = 0;
    for (let b = 0; b < count; b++) {
      let max = 0;
      for (let i = start[b]!; i < start[b + 1]!; i++) if (root[i]! > max) max = root[i]!;
      if (max) floor = Math.max(floor, Math.ceil(210 - 4 * rel[b]! + (16 / 3) * Math.log2(max / (IX_MAX - 0.5))));
    }
    floor = Math.min(255, floor);
    const edge = type === 2 ? bands.short[3]! * 3 : lsf ? bands.long[8]! : 36;
    const run = (gain: number, fine: boolean): number => {
      const ix = gr.ix;
      for (let b = 0; b < count; b++) {
        const f = 2 ** (-0.75 * ((gain - 210) / 4 + rel[b]!));
        for (let i = start[b]!; i < start[b + 1]!; i++) {
          const v = (root[i]! * f + ROUND) | 0;
          ix[i] = v > IX_MAX ? IX_MAX : v;
        }
      }
      gr.coded = countBits(ix, bands.long, type, fine, edge);
      return gr.coded.bits;
    };

    // O menor ganho que cabe, procurado a partir do grânulo anterior.
    const room = Math.min(4095, target) - gr.sfBits;
    let lo = floor;
    let hi = 255;
    let probe = Math.max(floor, Math.min(255, lastGain));
    for (let step = 2; lo < hi; step *= 2) {
      if (run(probe, false) <= room) {
        hi = probe;
        if (probe - step <= lo) break;
        probe -= step;
      } else {
        lo = probe + 1;
        if (probe + step >= hi) break;
        probe += step;
      }
    }
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (run(mid, false) > room) lo = mid + 1;
      else hi = mid;
    }
    // Com a divisão fina em regiões talvez caiba um passo menor.
    while (lo > floor && run(lo - 1, true) <= room) lo--;
    gr.gain = lo;
    lastGain = lo;
    // Um grânulo sempre cabe: se nem assim, vai em zeros.
    if (run(lo, true) > room) {
      gr.ix.fill(0);
      gr.coded = countBits(gr.ix, bands.long, type, false, edge);
    }
    return gr;
  };

  // ----- A escrita -----

  /** Os quadros começados e ainda não entregues: o cabeçalho e onde o espaço de dados cai na sequência de todos. */
  const pending: { head: Uint8Array; at: number; body: Uint8Array }[] = [];
  let encoded = 0;
  /** Até onde os dados já foram escritos, e onde começa o espaço do quadro seguinte. */
  let mainEnd = 0;
  let bodyStart = 0;
  let averageDemand = 0;

  const writeGranule = (main: ReturnType<typeof bitWriter>, head: ReturnType<typeof bitWriter>, q: Granule): void => {
    const { big, count1, quad, tables, r0, r1 } = q.coded;
    head.put(q.sfBits + q.coded.bits, 12);
    head.put(big >> 1, 9);
    head.put(q.gain, 8);
    head.put(q.compress, lsf ? 9 : 4);
    head.put(q.type ? 1 : 0, 1);
    if (q.type) {
      head.put(q.type, 2);
      head.put(0, 1);
      head.put(tables[0]!, 5);
      head.put(tables[1]!, 5);
      for (const v of q.sub) head.put(v, 3);
    } else {
      for (const t of tables) head.put(t, 5);
      head.put(r0, 4);
      head.put(r1, 3);
    }
    if (!lsf) head.put(q.pre, 1);
    head.put(q.scale, 1);
    head.put(quad, 1);

    let at = 0;
    q.counts.forEach((n, i) => {
      for (let j = 0; j < n; j++) main.put(q.sf[at++]!, q.widths[i]!);
    });
    const e0 = q.type ? (q.type === 2 ? bands.short[3]! * 3 : lsf ? bands.long[8]! : 36) : bands.long[r0 + 1]!;
    const e1 = q.type ? 576 : bands.long[Math.min(22, r0 + r1 + 2)]!;
    for (let i = 0; i < big; i += 2) {
      const t = tables[i < e0 ? 0 : i < e1 ? 1 : 2]!;
      if (!t) continue;
      const { table, linbits } = PAIRS[t]!;
      const a = q.ix[i]!;
      const b = q.ix[i + 1]!;
      const ca = Math.min(15, a);
      const cb = Math.min(15, b);
      const n = ca * table.side + cb;
      main.put(table.code[n]!, table.len[n]!);
      if (ca === 15 && linbits) main.put(a - 15, linbits);
      if (a) main.put(q.x[i]! < 0 ? 1 : 0, 1);
      if (cb === 15 && linbits) main.put(b - 15, linbits);
      if (b) main.put(q.x[i + 1]! < 0 ? 1 : 0, 1);
    }
    for (let i = big; i < count1; i += 4) {
      const v = q.ix[i]! * 8 + q.ix[i + 1]! * 4 + q.ix[i + 2]! * 2 + q.ix[i + 3]!;
      main.put(QUADS[quad]!.code[v]!, QUADS[quad]!.len[v]!);
      for (let j = 0; j < 4; j++) if (q.ix[i + j]) main.put(q.x[i + j]! < 0 ? 1 : 0, 1);
    }
  };

  const encodeFrame = (): void => {
    if (!primed) {
      primed = true;
      feed();
      attack = attackOf();
      feed();
      attackNext = attackOf();
    }
    const size = mp3FrameBytes(o, encoded);
    const length = size - 4 - side;
    const granules = Array.from({ length: perFrame }, analyse);
    const sets = granules.map((g) => (g.type === 2 ? shortSet : longSet));
    let masks = granules.map((g, k) => g.x.map((x) => maskingOf(x, sets[k]!)));
    let lines = granules.map((g) => g.x);
    let demands = masks.map((row, k) => row.map((m) => demandOf(m, sets[k]!)));
    // MS no quadro inteiro quando M e S pedem menos que L e R; o limiar dos dois é o menor.
    let ms = false;
    if (channels === 2) {
      const mixed = granules.map(({ x }) => {
        const m = new Float64Array(576);
        const s = new Float64Array(576);
        for (let i = 0; i < 576; i++) {
          m[i] = (x[0]![i]! + x[1]![i]!) * Math.SQRT1_2;
          s[i] = (x[0]![i]! - x[1]![i]!) * Math.SQRT1_2;
        }
        return [m, s];
      });
      const mixedMasks = mixed.map((pair, k) => {
        const own = pair.map((x) => maskingOf(x, sets[k]!));
        const [l, r] = masks[k]!;
        for (let i = 0; i < own[0]!.limit.length; i++) own[0]!.limit[i] = own[1]!.limit[i] = Math.min(l!.limit[i]!, r!.limit[i]!);
        return own;
      });
      const mixedDemands = mixedMasks.map((row, k) => row.map((m) => demandOf(m, sets[k]!)));
      const sum = (d: number[][]): number => d.flat().reduce((a, b) => a + b, 0);
      if (sum(mixedDemands) < sum(demands)) {
        ms = true;
        lines = mixed;
        masks = mixedMasks;
        demands = mixedDemands;
      }
    }

    // Os dados do quadro começam no que sobrou dos anteriores (o reservatório).
    const start = Math.max(mainEnd, bodyStart - maxBack);
    let available = (bodyStart + length - start) * 8;
    const share = (length * 8) / perFrame;
    const cap = maxBack * 8;
    const main = bitWriter(4096);
    const head = bitWriter(4 + side);
    head.put(0x7ff, 11);
    head.put(o.rate === 3 ? 3 : o.rate === 2 ? 2 : 0, 2);
    head.put(1, 2);
    head.put(1, 1);
    head.put((lsf ? KBPS2 : KBPS1).indexOf(o.kbps[encoded % o.kbps.length]!), 4);
    head.put(0, 4);
    head.put(channels === 1 ? 3 : 1, 2);
    head.put(ms ? 2 : 0, 2);
    head.put(0, 4);
    head.put(bodyStart - start, lsf ? 8 : 9);
    head.put(0, lsf ? channels : channels === 1 ? 5 : 3);
    if (!lsf) head.put(0, 4 * channels);

    granules.forEach(({ type }, k) => {
      const demand = demands[k]!.map((d) => d + 1);
      const all = demand.reduce((a, b) => a + b, 0);
      if (!averageDemand) averageDemand = all;
      const spare = available - (perFrame - 1 - k) * share - share;
      // O grânulo curto puxa do reservatório até 70% dele; os outros, conforme a demanda contra a média. O nível alvo é 80%.
      const extra = (type === 2 ? 0.7 * spare : 0) + (all / averageDemand - 1) * share * 0.7 + (spare - cap * 0.8) * 0.15;
      let target = share + Math.max(-0.6 * share, Math.min(spare * 0.8, extra));
      if (spare + share - target > cap) target = spare + share - cap;
      averageDemand += (all - averageDemand) * 0.03;
      let left = target;
      for (let c = 0; c < channels; c++) {
        const rest = demand.slice(c).reduce((a, b) => a + b, 0);
        const want = channels === 1 ? target : c === channels - 1 ? left : left * Math.min(0.9, Math.max(0.1, demand[c]! / rest));
        const q = quantize(lines[k]![c]!, type, masks[k]![c]!, Math.floor(want));
        writeGranule(main, head, q);
        left -= q.sfBits + q.coded.bits;
        available -= q.sfBits + q.coded.bits;
      }
    });

    pending.push({ head: head.bytes(), at: bodyStart, body: new Uint8Array(length) });
    const data = main.bytes();
    for (const f of pending) {
      const from = Math.max(start, f.at);
      const to = Math.min(start + data.length, f.at + f.body.length);
      if (from < to) f.body.set(data.subarray(from - start, to - start), from - f.at);
    }
    mainEnd = start + data.length;
    bodyStart += length;
    encoded++;
  };

  return {
    next(): Uint8Array {
      // Um quadro só está pronto quando nada mais pode cair no espaço dele.
      while (!pending.length || (encoded < total && pending[0]!.at + pending[0]!.body.length > Math.max(mainEnd, bodyStart - maxBack))) encodeFrame();
      const f = pending.shift()!;
      mainEnd = Math.max(mainEnd, f.at + f.body.length);
      const out = new Uint8Array(f.head.length + f.body.length);
      out.set(f.head);
      out.set(f.body, f.head.length);
      return out;
    },
  };
}
