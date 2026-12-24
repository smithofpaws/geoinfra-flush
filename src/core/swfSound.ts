// As contas do som no SWF, só números: a troca de taxa, a mistura para mono, os 8 bits, o ADPCM e o Stream (as camadas somadas, com o envelope
// aplicado nas amostras). As mesmas contas do original, menos dois defeitos audíveis do Stream (o nível cheio que inverte o sinal na saída mono e o
// ponto do envelope que repete o começo do bloco). Formato: especificação pública do SWF. Puro e imutável.
import { SOUND_LEVEL_FULL, SOUND_OUT_END, type SoundEnvelopePoint, type SoundItem } from './document';
import { mp3Encoder, type Mp3Encoder } from './mp3/encoder';
import { mp3PcmOf } from './mp3/pcm';
import { mp3FrameBytes, mp3FrameCount, mp3FrameSamples, mp3SeekOf, mp3StreamSlot } from './mp3/plan';
import { mp3Info } from './soundImport';
import type { SwfSoundDefine, SwfSoundFormat, SwfTimelineSound } from './swfSoundPlan';

/** Amostras de 44,1 kHz por quadro: o múltiplo de 8 mais próximo, igual em todos os quadros. */
export function swfSamplesPerFrame(fps: number): number {
  return 8 * Math.max(1, Math.floor(44100 / fps / 8 + 0.5));
}

export interface SwfSoundData {
  readonly body: readonly Uint8Array[];
  readonly sampleCount: number;
}

/** A cada quantas amostras de entrada o codificador devolve o controle (o Cancel). */
const CHUNK = 1 << 20;
const PACKET = 4096;
/** Quadros MP3 codificados entre duas paradas: no pior caso uns 80 ms. */
const MP3_PIECE = 64;
const LOOP = 32767;

const average = (a: number, b: number): number => ((a + b) / 2) | 0;
const clamp = (v: number, max: number): number => (v > max ? max : v < -max - 1 ? -max - 1 : v);

/** A amostra `i` do canal `ch` como está no arquivo (8 bits: 0 a 255); o que falta é silêncio. */
function readerOf(item: SoundItem): (i: number, ch: number) => number {
  const channels = item.stereo ? 2 : 1;
  const bytes = item.samples;
  if (item.bits === 8) return (i, ch) => bytes[i * channels + ch] ?? 128;
  return (i, ch) => {
    const at = (i * channels + ch) * 2;
    return at + 1 < bytes.length ? ((bytes[at]! | (bytes[at + 1]! << 8)) << 16) >> 16 : 0;
  };
}

// ---------- ADPCM ----------

const STEPS = [
  7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449,
  494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442,
  11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767,
];
const INDEX: Readonly<Record<number, readonly number[]>> = { 2: [-1, 2], 3: [-1, -1, 2, 4], 4: [-1, -1, -1, -1, 2, 4, 6, 8], 5: [-1, -1, -1, -1, -1, -1, -1, -1, 1, 2, 4, 6, 8, 10, 13, 16] };

/** Os bytes de um ADPCM de `total` amostras por canal, escritos pacote a pacote num vetor do tamanho final. */
function adpcmWriter(bits: number, channels: number, total: number) {
  const packets = Math.ceil(total / PACKET);
  const size = 2 + packets * channels * 22 + Math.max(0, total - packets) * channels * bits;
  const out = new Uint8Array(Math.ceil(size / 8));
  let at = 0;
  let acc = 0;
  let n = 0;
  const put = (v: number, width: number): void => {
    for (let i = width - 1; i >= 0; i--) {
      acc = (acc << 1) | ((v >> i) & 1);
      if (++n === 8) {
        out[at++] = acc;
        acc = 0;
        n = 0;
      }
    }
  };
  put(bits - 2, 2);
  const sign = 1 << (bits - 1);
  const table = INDEX[bits]!;
  const value = [0, 0];
  const index = [0, 0];
  return {
    /** Um pacote de até 4096 amostras por canal: a primeira vai inteira, o índice é o menor passo que alcança o primeiro salto (até 63). */
    packet(data: readonly Int16Array[], length: number): void {
      for (let k = 0; k < channels; k++) {
        const c = data[k]!;
        const jump = length > 1 ? Math.abs(c[1]! - c[0]!) : 0;
        let i = 0;
        while (i < 63 && STEPS[i]! < jump) i++;
        value[k] = c[0]!;
        index[k] = i;
        put(c[0]! & 0xffff, 16);
        put(i, 6);
      }
      for (let i = 1; i < length; i++) {
        for (let k = 0; k < channels; k++) {
          let d = data[k]![i]! - value[k]!;
          let code = 0;
          if (d < 0) {
            code = sign;
            d = -d;
          }
          let step = STEPS[index[k]!]!;
          let diff = 0;
          for (let b = sign >> 1; b; b >>= 1) {
            if (d >= step) {
              code |= b;
              d -= step;
              diff += step;
            }
            step >>= 1;
          }
          diff += step;
          value[k] = clamp(code & sign ? value[k]! - diff : value[k]! + diff, 32767);
          const next = index[k]! + table[code & (sign - 1)]!;
          index[k] = next < 0 ? 0 : next > 88 ? 88 : next;
          put(code, bits);
        }
      }
    },
    bytes(): Uint8Array {
      if (n) out[at] = acc << (8 - n);
      return out;
    },
  };
}

// ---------- DefineSound ----------

/** Um inteiro de 16 bits, o byte baixo primeiro. */
const word = (v: number): number[] => [v & 0xff, (v >> 8) & 0xff];

/** O trecho de um som no formato pedido; rende a cada pedaço de no máximo 2^20 amostras de entrada (no MP3, a cada 64 quadros). */
export function* encodeSoundSteps(def: SwfSoundDefine): Generator<void, SwfSoundData, void> {
  const { item, format } = def;
  if (format.kind === 'mp3Copy') {
    // Do primeiro quadro ao fim do arquivo, byte a byte, sem SeekSamples.
    const info = mp3Info(item.mp3!)!;
    return { body: [new Uint8Array(2), item.mp3!.subarray(info.start)], sampleCount: info.sampleCount };
  }
  const shift = 3 - item.rate;
  const first = Math.min(item.sampleCount, def.from >> shift);
  const last = def.to === SOUND_OUT_END ? item.sampleCount : Math.min(item.sampleCount, def.to >> shift);
  const length = Math.max(0, last - first);
  const steps = Math.max(0, item.rate - format.rate);
  if (format.kind === 'mp3') {
    const resampled = steps > 0;
    const seek = mp3SeekOf(format, format.quality, resampled);
    const frames = mp3FrameCount(format, format.quality, resampled, length / 2 ** steps);
    let size = 0;
    for (let i = 0; i < frames; i++) size += mp3FrameBytes(format, i);
    const data = new Uint8Array(size);
    const encoder = mp3Encoder(format, mp3PcmOf(item, first, last, format.rate, format.channels), seek, frames);
    for (let i = 0, at = 0; i < frames; i++) {
      const frame = encoder.next();
      data.set(frame, at);
      at += frame.length;
      if ((i + 1) % MP3_PIECE === 0) yield;
    }
    return { body: [Uint8Array.from(word(seek)), data], sampleCount: length >> steps };
  }
  const sources = item.stereo ? 2 : 1;
  const channels = format.channels;
  const mix = channels === 1 && sources === 2;
  const wide = item.bits === 8 && format.kind === 'adpcm';
  // Qualquer conversão (também virar 16 bits) anda em grupos de 8 amostras do som de origem e perde o resto; o número declarado continua o inteiro.
  const count = (steps || mix || wide ? length - (length % 8) : length) >> steps;
  const read = readerOf(item);
  const group = 1 << steps;
  const scratch = new Int32Array(group);
  /** A amostra `i` de saída do canal de origem `ch`: som estéreo tira a média de cada par, em cascata; mono fica com a primeira. */
  const sample = (i: number, ch: number): number => {
    const at = first + i * group;
    if (group === 1 || sources === 1) return read(at, ch);
    for (let k = 0; k < group; k++) scratch[k] = read(at + k, ch);
    for (let n = group >> 1; n; n >>= 1) for (let k = 0; k < n; k++) scratch[k] = average(scratch[2 * k]!, scratch[2 * k + 1]!);
    return scratch[0]!;
  };
  /** Em 8 bits a troca de taxa é nos valores sem sinal; o ADPCM vira 16 bits antes de misturar os canais. */
  const at = (i: number, ch: number): number => (wide ? (sample(i, ch) - 128) * 256 : sample(i, ch));
  const out = (i: number, ch: number): number => (mix ? average(at(i, 0), at(i, 1)) : at(i, ch));
  const perPiece = Math.max(1, CHUNK >> steps);
  let pending = 0;
  const sampleCount = length >> steps;

  if (format.kind === 'raw') {
    const width = format.bits / 8;
    const body = new Uint8Array(count * channels * width);
    let p = 0;
    for (let i = 0; i < count; i++) {
      for (let k = 0; k < channels; k++) {
        const v = out(i, k);
        body[p++] = v & 0xff;
        if (width === 2) body[p++] = (v >> 8) & 0xff;
      }
      if (++pending === perPiece) {
        pending = 0;
        yield;
      }
    }
    return { body: [body], sampleCount };
  }

  const writer = adpcmWriter(format.adpcmBits, channels, count);
  const packet = Array.from({ length: channels }, () => new Int16Array(PACKET));
  for (let start = 0; start < count; start += PACKET) {
    const size = Math.min(PACKET, count - start);
    for (let i = 0; i < size; i++) for (let k = 0; k < channels; k++) packet[k]![i] = out(start + i, k);
    writer.packet(packet, size);
    pending += size;
    if (pending >= perPiece) {
      pending = 0;
      yield;
    }
  }
  return { body: [writer.bytes()], sampleCount };
}

// ---------- Stream ----------

/** O nível do envelope em `p` (posições na taxa de saída): inteiro, para baixo, com a inclinação cortada em 1/32768 por amostra. */
function levelAt(points: readonly (readonly [number, number])[], p: number): number {
  if (!points.length || p < points[0]![0]) return points[0]?.[1] ?? SOUND_LEVEL_FULL;
  for (let i = 1; i < points.length; i++) {
    const [p0, a] = points[i - 1]!;
    const [p1, b] = points[i]!;
    if (p < p1) return a + Math.floor((Math.trunc(((b - a) * 32768) / (p1 - p0)) * (p - p0)) / 32768);
  }
  return points[points.length - 1]![1];
}

/** Os pontos de um canal de saída na taxa dele; em mono o nível é a média dos dois. */
const channelPoints = (points: readonly SoundEnvelopePoint[], channel: number, channels: number, rate: number): readonly (readonly [number, number])[] =>
  [...points].sort((a, b) => a.at - b.at).map((p) => [p.at >> (3 - rate), channels === 1 ? (p.left + p.right) >> 1 : channel ? p.right : p.left] as const);

/** O PCM de um quadro de uma linha do tempo, na taxa e nos canais do Stream; null = nenhum som ali. Puro. */
function streamPcm(stream: NonNullable<SwfTimelineSound['stream']>, fps: number) {
  const format: SwfSoundFormat = stream.format;
  const S = swfSamplesPerFrame(fps);
  const size = S >> (3 - format.rate);
  const channels = format.channels;
  const bits = format.kind === 'raw' ? format.bits : 16;
  const top = bits === 8 ? 127 : 32767;
  const sounds = stream.parts.map(({ item, start, end, span, sound }) => {
    const shift = 3 - item.rate;
    const from = sound.in >> shift;
    const to = Math.min(item.sampleCount, sound.out === SOUND_OUT_END ? item.sampleCount : sound.out >> shift);
    const whole = to - from;
    const passes = sound.repeat || 1;
    // Repetido, cada passada dura no máximo o trecho do keyframe, medido em blocos como no original (e não em tempo: a 24 fps o bloco não é a conta
    // exata). O som que acaba junto com o trecho conta como cortado: Repeat N acaba depois de N trechos, pelo mesmo caminho do corte.
    const count = S >> shift;
    const short = passes > 1 && span * count <= whole;
    const length = short ? span * count : whole;
    const stop = short && passes < LOOP ? Math.min(end, start + span * passes) : end;
    const total = short || passes >= LOOP ? Infinity : length * passes;
    const levels = sound.envelope.length ? Array.from({ length: channels }, (_, k) => channelPoints(sound.envelope, k, channels, format.rate)) : null;
    return { item, start, end: stop, from, length, total, read: readerOf(item), levels };
  });

  const at = (frame: number): Int32Array[] | null => {
    let mix: Int32Array[] | null = null;
    for (const s of sounds) {
      // Cortado, ainda entrega um bloco de zeros na taxa dele (subindo de taxa, a última amostra desce em rampa).
      const cut = frame === s.end;
      if (frame < s.start || frame > s.end) continue;
      const shift = 3 - s.item.rate;
      const count = S >> shift;
      const offset = (frame - s.start) * count;
      if (s.length <= 0 || offset >= s.total) continue;
      const sources = s.item.stereo ? 2 : 1;
      const wide = s.item.bits === 8 && bits === 16;
      const zero = s.item.bits === 8 ? 128 : 0;
      // 8 bits que vão virar 16 convertem cada canal antes de misturar; em 8 bits a saída trabalha sem sinal até o fim.
      const widen = (v: number): number => (wide ? (v - 128) * 256 : v);
      const source = (i: number, ch: number): number => (cut || offset + i >= s.total ? zero : s.read(s.from + ((offset + i) % s.length), ch));
      const down = Math.max(0, s.item.rate - format.rate);
      const group = 1 << down;
      const mixed = channels === 1 && sources === 2;
      const scratch = new Int32Array(group);
      const lower = (i: number, ch: number): number => {
        if (group === 1 || sources === 1) return widen(source(i * group, ch));
        for (let k = 0; k < group; k++) scratch[k] = source(i * group + k, ch);
        for (let n = group >> 1; n; n >>= 1) for (let k = 0; k < n; k++) scratch[k] = average(scratch[2 * k]!, scratch[2 * k + 1]!);
        return widen(scratch[0]!);
      };
      const before = (ch: number): number => widen(s.read(s.from + (offset ? (offset - 1) % s.length : 0), ch));
      const up = 1 << Math.max(0, format.rate - s.item.rate);
      const kept = mixed ? 1 : sources;
      const converted = Array.from({ length: kept }, (_, ch) => {
        let x = new Int32Array(count >> down);
        for (let i = 0; i < x.length; i++) x[i] = mixed ? average(lower(i, 0), lower(i, 1)) : lower(i, ch);
        // Som de taxa menor sobe por duplicação: entre duas amostras entra a média delas, uma vez por degrau.
        const previous = mixed ? average(before(0), before(1)) : before(ch);
        for (let k = up; k > 1; k >>= 1) {
          const y = new Int32Array(x.length * 2);
          let last = previous;
          for (let i = 0; i < x.length; i++) {
            y[2 * i] = average(x[i]!, last);
            y[2 * i + 1] = last = x[i]!;
          }
          x = y;
        }
        if (s.item.bits === 8 && !wide) for (let i = 0; i < x.length; i++) x[i]! -= 128;
        return x;
      });
      const pos = (frame - s.start) * size;
      const gained = Array.from({ length: channels }, (_, k) => {
        const x = converted[k] ?? converted[0]!;
        const points = s.levels?.[k];
        if (!points) return x;
        const out = new Int32Array(size);
        for (let i = 0; i < size; i++) {
          const level = levelAt(points, pos + i);
          out[i] = level === SOUND_LEVEL_FULL ? x[i]! : Math.floor((x[i]! * level) / 32768);
        }
        return out;
      });
      mix = mix ? mix.map((c, k) => c.map((v, i) => clamp(v + gained[k]![i]!, top))) : gained;
    }
    return mix;
  };
  // O primeiro e o último quadro com PCM.
  let from = Infinity;
  let to = -Infinity;
  for (const s of sounds) {
    const count = S >> (3 - s.item.rate);
    if (s.length <= 0 || s.total <= 0 || !count) continue;
    from = Math.min(from, s.start);
    to = Math.max(to, Math.min(s.end, s.start + Math.ceil(s.total / count) - 1));
  }
  return { at, size, channels, from, to };
}

/** Um bloco de Raw ou ADPCM. */
function pcmBlock(format: SwfSoundFormat, mix: readonly Int32Array[]): Uint8Array {
  const size = mix[0]!.length;
  const channels = mix.length;
  if (format.kind === 'adpcm') {
    // Cada bloco é uma sequência completa: cabeçalho e pacotes próprios.
    const writer = adpcmWriter(format.adpcmBits, channels, size);
    for (let start = 0; start < size; start += PACKET) {
      const length = Math.min(PACKET, size - start);
      writer.packet(mix.map((c) => Int16Array.from(c.subarray(start, start + length))), length);
    }
    return writer.bytes();
  }
  const width = format.kind === 'raw' ? format.bits / 8 : 2;
  const body = new Uint8Array(size * channels * width);
  let p = 0;
  for (let i = 0; i < size; i++) {
    for (let k = 0; k < channels; k++) {
      const v = mix[k]![i]!;
      if (width === 1) body[p++] = v + 128;
      else {
        body[p++] = v & 0xff;
        body[p++] = (v >> 8) & 0xff;
      }
    }
  }
  return body;
}

/**
 * Os blocos em MP3: um codificador só, do primeiro som ao fim (o buraco entre dois sons é silêncio codificado), e cada bloco com as amostras, o seek
 * e quadros inteiros. Termina no bloco que entrega a última amostra.
 */
function mp3Blocks(format: Extract<SwfSoundFormat, { kind: 'mp3' }>, pcm: ReturnType<typeof streamPcm>, fps: number): (frame: number) => Generator<void, Uint8Array | null, void> {
  const latency = mp3SeekOf(format, format.quality, false);
  const perFrame = mp3FrameSamples(format.rate);
  const last = latency + (pcm.to - pcm.from + 1) * pcm.size;
  let encoder: Mp3Encoder | null = null;
  let made = 0;
  let sincePause = 0;
  const open = (): Mp3Encoder => {
    let frame = pcm.from;
    let held: Int32Array[] | null = null;
    let used = pcm.size;
    return mp3Encoder(format, (out, length) => {
      for (let n = 0; n < length; ) {
        if (used === pcm.size) {
          held = frame <= pcm.to ? pcm.at(frame) : null;
          frame++;
          used = 0;
        }
        const take = Math.min(length - n, pcm.size - used);
        out.forEach((c, k) => {
          for (let i = 0; i < take; i++) c[n + i] = held ? held[k]![used + i]! / 32768 : 0;
        });
        n += take;
        used += take;
      }
    }, latency);
  };
  return function* (frame) {
    const index = frame - pcm.from;
    if (!(index >= 0)) return null;
    let at = index;
    let slot = mp3StreamSlot(format.rate, latency, fps, at);
    while (!slot.frames && at > 0) slot = mp3StreamSlot(format.rate, latency, fps, --at);
    // O quadro do filme sem bloco próprio, no meio do Stream, leva um bloco vazio.
    if (at !== index) return (slot.first + slot.frames) * perFrame >= last ? null : new Uint8Array(4);
    if (slot.first * perFrame >= last) return null;
    if (!encoder || made > slot.first) {
      encoder = open();
      made = 0;
    }
    const frames: Uint8Array[] = [];
    while (made < slot.first + slot.frames) {
      const data = encoder.next();
      if (made++ >= slot.first) frames.push(data);
      if (++sincePause === MP3_PIECE) {
        sincePause = 0;
        yield;
      }
    }
    const body = new Uint8Array(4 + frames.reduce((n, f) => n + f.length, 0));
    body.set([...word(Math.min(0xffff, slot.samples)), ...word(slot.seek)]);
    let p = 4;
    for (const f of frames) {
      body.set(f, p);
      p += f.length;
    }
    return body;
  };
}

/** Os blocos de uma linha do tempo, sob demanda; null = quadro sem bloco. Puro: o mesmo quadro dá sempre os mesmos bytes. */
export function streamBlockSteps(stream: NonNullable<SwfTimelineSound['stream']>, fps: number): (frame: number) => Generator<void, Uint8Array | null, void> {
  const pcm = streamPcm(stream, fps);
  const { format } = stream;
  if (format.kind === 'mp3') return mp3Blocks(format, pcm, fps);
  // eslint-disable-next-line require-yield
  return function* (frame) {
    const mix = pcm.at(frame);
    return mix && pcmBlock(format, mix);
  };
}
