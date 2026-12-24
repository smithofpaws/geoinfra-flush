// As contas do MP3 no SWF, como o original: taxa, canais e kbps de cada quadro, o atraso (SeekSamples), o número de quadros e os blocos do Stream.
// Nada depende do conteúdo do som, só do tamanho e da combinação. Só números; puro.

export type Mp3Quality = 'fast' | 'medium' | 'best';
export interface Mp3Output {
  /** O código de taxa do SWF: 11, 22 e 44 kHz. */
  readonly rate: 1 | 2 | 3;
  readonly channels: 1 | 2;
  /** Os kbps dos quadros, em ciclo: [24, 16] no Bit rate de 20. */
  readonly kbps: readonly number[];
}

const HZ = { 1: 11025, 2: 22050, 3: 44100 } as const;

// Bit rate escolhido -> kbps dos quadros, por taxa de saída e canais; o Bit rate é um teto, e acima do último vale o último.
type Limits = readonly (readonly [number, readonly number[]])[];
const same = (...k: number[]): Limits => k.map((n) => [n, [n]] as const);
const PAIR = [20, [24, 16]] as const;
const LIMITS: Readonly<Record<string, Limits>> = {
  '1m': [...same(8, 16), PAIR], '1s': [PAIR, ...same(24)],
  '2m': [...same(24, 32), [48, [40]]], '2s': same(48, 56, 64),
  '3m': same(64, 80, 112, 128), '3s': same(80, 112, 128, 160),
};

/** null = som de 5,5 kHz: não há MP3 nessa taxa. */
export function mp3OutputOf(source: { readonly rate: 0 | 1 | 2 | 3; readonly stereo: boolean }, kbps: number, mono: boolean): Mp3Output | null {
  if (source.rate === 0) return null;
  // A 32 kbps o estéreo pediria 22 kHz, que só o tem a partir de 48: sai mono. Num som de 11 kHz a taxa já é a do estéreo de 24, e ele fica.
  const two = source.stereo && !mono && kbps >= 20 && (kbps !== 32 || source.rate === 1);
  const wanted = two ? (kbps <= 24 ? 1 : kbps <= 64 ? 2 : 3) : kbps <= 20 ? 1 : kbps <= 56 ? 2 : 3;
  const rate = Math.min(wanted, source.rate) as Mp3Output['rate'];
  const list = LIMITS[`${rate}${two ? 's' : 'm'}`]!;
  let best = list[0]!;
  for (const l of list) if (l[0] <= kbps) best = l;
  return { rate, channels: two ? 2 : 1, kbps: best[1] };
}

/** [SeekSamples, entrada, cauda]: o atraso do codificador mais o do decodificador e os dois limites da conta dos quadros, medidos de 5 em 5 amostras. */
type Timing = readonly [number, number, number];
const FAST: Timing = [1633, 93, 1729];
const FAST_DOWN: Readonly<Record<number, Timing>> = { 1: [1661, 127, 1787], 2: [1669, 133, 1802] };
// Medium e Best, por código de taxa, canais e kbps gravados.
const FILTERED: Readonly<Record<string, Timing>> = {
  '1m8': [1685, 148, 1837], '1m16': [1669, 133, 1807], '1m20': [1663, 128, 1792], '1s20': [1674, 138, 1812], '1s24': [1670, 133, 1807],
  '2m24': [1681, 148, 1827], '2m32': [1672, 138, 1812], '2m40': [1673, 138, 1812], '2s48': [1674, 138, 1815], '2s56': [1670, 133, 1807], '2s64': [1670, 133, 1807],
  '3m64': [1695, 163, 1858], '3m80': [1683, 148, 1832], '3m112': [1679, 148, 1827], '3m128': [1677, 143, 1822],
  '3s80': [1702, 168, 1872], '3s112': [1690, 158, 1847], '3s128': [1685, 153, 1838], '3s160': [1673, 138, 1812],
};
// Nestas o SeekSamples é 1 a menos quando o som já está na taxa de saída.
const ONE_LESS = new Set(['1m8', '1m20', '1s20', '1s24', '2m24', '2m32']);

/** O nome da combinação: código de taxa, canais e kbps (o par 24 e 16 conta como 20). */
export const mp3Key = (o: Mp3Output): string => `${o.rate}${o.channels === 2 ? 's' : 'm'}${o.kbps.length === 2 ? 20 : o.kbps[0]}`;

function timingOf(o: Mp3Output, quality: Mp3Quality, resampled: boolean): Timing {
  if (quality === 'fast') return resampled ? FAST_DOWN[o.rate]! : FAST;
  const key = mp3Key(o);
  const t = FILTERED[key]!;
  if (resampled || !ONE_LESS.has(key)) return t;
  return [t[0] - 1, key === '1m8' ? 151 : t[1], t[2]];
}

export const mp3SeekOf = (o: Mp3Output, quality: Mp3Quality, resampled: boolean): number => timingOf(o, quality, resampled)[0];

/**
 * Quantos quadros levam `n` amostras (na taxa de saída; fração quando a taxa cai). Conta em grupos de 576: os que saem enquanto o som entra e mais 3;
 * se ainda falta cauda do filtro, mais 2.
 */
export function mp3FrameCount(o: Mp3Output, quality: Mp3Quality, resampled: boolean, n: number): number {
  const [, ahead, tail] = timingOf(o, quality, resampled);
  let groups = Math.floor((n + ahead) / 576) + 3;
  if (576 * groups - n < tail) groups += 2;
  if (o.rate === 3) return Math.floor(groups / 2) + 1;
  return o.kbps.length === 2 ? groups + (groups & 1) : groups;
}

export const mp3FrameSamples = (rate: 1 | 2 | 3): 576 | 1152 => (rate === 3 ? 1152 : 576);

/** Os bytes do quadro `index`: sem enchimento e sem CRC. */
export const mp3FrameBytes = (o: Mp3Output, index: number): number => Math.floor(((o.rate === 3 ? 144 : 72) * 1000 * o.kbps[index % o.kbps.length]!) / HZ[o.rate]);

export interface Mp3StreamSlot {
  /** O primeiro quadro MP3 do bloco. */
  readonly first: number;
  readonly frames: number;
  readonly samples: number;
  readonly seek: number;
}
const EMPTY: Mp3StreamSlot = { first: 0, frames: 0, samples: 0, seek: 0 };

/** O bloco do quadro `index` do filme, contado do primeiro com som. Quadro de um grupo sem bloco próprio: tudo zero. */
export function mp3StreamSlot(rate: 1 | 2 | 3, latency: number, fps: number, index: number): Mp3StreamSlot {
  const F = mp3FrameSamples(rate);
  const S = Math.floor(HZ[rate] / fps);
  const P = Math.max(1, Math.ceil(F / S));
  // O PCM entregue por quadro é múltiplo de 8 a 44,1 kHz; a 10 e 12 fps em 22 e 44 kHz fica menor que o declarado, e do segundo bloco em diante
  // tudo atrasa um quadro do filme.
  const fed = (8 * Math.max(1, Math.floor(44100 / fps / 8 + 0.5)) * HZ[rate]) / 44100;
  const late = rate > 1 && fed < S;
  const at = late && index > 0 ? index - 1 : index;
  if (at % P !== 0 || (late && index > 0 && at === 0)) return EMPTY;
  const g = at / P;
  /** Os quadros entregues antes do grupo `n`: os que cabem no que já passou. */
  const before = (n: number): number => (n ? Math.floor((latency + n * P * S - 1) / F) : 0);
  const first = before(g);
  const frames = before(g + 1) - first;
  return { first, frames, samples: frames * F, seek: latency + g * P * S - first * F };
}
