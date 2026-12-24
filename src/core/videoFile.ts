// O que o MP4 e o WebM têm em comum: a tradução das cores do encoder para os códigos da ISO/IEC 23091-2 e o leitor `readVideoFile`, que reconhece o
// contêiner pela assinatura e devolve o que o VideoDecoder e o teste precisam. Puro; o leitor serve ao e2e (compareVideo) e aos testes, não ao programa.

import { readMp4 } from './mp4';
import { readWebm } from './webm';

/** Códigos da ISO/IEC 23091-2 (os mesmos do colr nclx e do Colour do Matroska). */
export interface VideoColor {
  readonly primaries: number;
  readonly transfer: number;
  readonly matrix: number;
  readonly fullRange: boolean;
}

const PRIMARIES: Readonly<Record<string, number>> = { bt709: 1, bt470bg: 5, smpte170m: 6, bt2020: 9, smpte432: 12 };
const TRANSFER: Readonly<Record<string, number>> = { bt709: 1, smpte170m: 6, linear: 8, 'iec61966-2-1': 13, pq: 16, hlg: 18 };
const MATRIX: Readonly<Record<string, number>> = { rgb: 0, bt709: 1, bt470bg: 5, smpte170m: 6, 'bt2020-ncl': 9 };

const nameOf = (table: Readonly<Record<string, number>>, code: number): string => Object.keys(table).find((k) => table[k] === code) ?? '';

/** Do VideoColorSpaceInit do WebCodecs (nomes) para os códigos; algum nome desconhecido ou ausente: null (decisão 15). */
export function videoColorOf(cs: { primaries?: string | null; transfer?: string | null; matrix?: string | null; fullRange?: boolean | null } | null | undefined): VideoColor | null {
  if (!cs || !cs.primaries || !cs.transfer || !cs.matrix) return null;
  const [primaries, transfer, matrix] = [PRIMARIES[cs.primaries], TRANSFER[cs.transfer], MATRIX[cs.matrix]];
  if (primaries === undefined || transfer === undefined || matrix === undefined) return null;
  return { primaries, transfer, matrix, fullRange: cs.fullRange === true };
}

/** O caminho de volta, para o VideoDecoder do e2e (null → null). */
export function colorSpaceOf(c: VideoColor | null): { primaries: string; transfer: string; matrix: string; fullRange: boolean } | null {
  if (!c) return null;
  return { primaries: nameOf(PRIMARIES, c.primaries), transfer: nameOf(TRANSFER, c.transfer), matrix: nameOf(MATRIX, c.matrix), fullRange: c.fullRange };
}

export interface VideoFileSound {
  readonly codec: 'mp4a.40.2' | 'opus';
  readonly hz: number;
  readonly channels: number;
  readonly packets: number;
  /** Sem o que o tocador descarta na frente e no fim. */
  readonly durationSeconds: number;
}

export interface VideoFileInfo {
  /** A faixa de som; null = o arquivo não tem. */
  readonly sound: VideoFileSound | null;
  readonly container: 'mp4' | 'webm';
  /** Para o VideoDecoder: o do avcC no MP4; V_VP9 → "vp09.00.10.08" no WebM. */
  readonly codec: string;
  readonly description: Uint8Array | null;
  readonly color: VideoColor | null;
  readonly width: number;
  readonly height: number;
  readonly frames: number;
  /** MP4: timescale / delta da primeira amostra; WebM: 10^9 / DefaultDuration. */
  readonly fps: number;
  /** MP4: duração do mdhd / timescale; WebM: Duration · TimestampScale / 10^9. */
  readonly durationSeconds: number;
  /** Índices (de 0) dos quadros-chave. */
  readonly keyFrames: readonly number[];
  /** Os dados de cada quadro (subarray do arquivo), com o tempo em µs. */
  readonly samples: readonly { readonly data: Uint8Array; readonly key: boolean; readonly timestampUs: number; readonly durationUs: number }[];
}

/** Pela assinatura: "ftyp" nos bytes 4..7 → readMp4; 1A 45 DF A3 → readWebm; outra → erro. */
export function readVideoFile(bytes: Uint8Array): VideoFileInfo {
  const text = String.fromCharCode(...bytes.subarray(4, 8));
  if (bytes.length >= 8 && text === 'ftyp') {
    const m = readMp4(bytes);
    let at = 0;
    const samples = m.samples.map((s) => {
      const timestampUs = Math.round((at * 1e6) / m.timescale);
      at += s.duration;
      return { data: bytes.subarray(s.offset, s.offset + s.size), key: s.key, timestampUs, durationUs: Math.round((s.duration * 1e6) / m.timescale) };
    });
    return {
      container: 'mp4',
      codec: m.codec,
      description: m.avcC,
      color: m.color,
      width: m.width,
      height: m.height,
      frames: m.samples.length,
      fps: m.samples.length ? m.timescale / m.samples[0]!.duration : 0,
      durationSeconds: m.duration / m.timescale,
      keyFrames: m.samples.flatMap((s, i) => (s.key ? [i] : [])),
      samples,
      sound: m.sound && {
        codec: 'mp4a.40.2',
        hz: m.sound.hz,
        channels: m.sound.channels,
        packets: m.sound.samples.length,
        durationSeconds: (m.sound.duration - m.sound.skip) / m.sound.hz,
      },
    };
  }
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    const w = readWebm(bytes);
    if (w.codecId !== 'V_VP9') throw new Error(`Codec ${w.codecId} do WebM não é suportado`);
    const toUs = (ticks: number) => (ticks * w.timestampScale) / 1000;
    const nominalUs = w.defaultDuration !== null ? w.defaultDuration / 1000 : 0;
    const samples = w.blocks.map((b, i) => {
      const next = w.blocks[i + 1];
      return {
        data: bytes.subarray(b.offset, b.offset + b.size),
        key: b.key,
        timestampUs: Math.round(toUs(b.time)),
        durationUs: Math.round(next ? toUs(next.time - b.time) : nominalUs),
      };
    });
    return {
      container: 'webm',
      codec: 'vp09.00.10.08',
      description: null,
      color: w.color,
      width: w.width,
      height: w.height,
      frames: w.blocks.length,
      fps: w.defaultDuration ? 1e9 / w.defaultDuration : 0,
      durationSeconds: (w.duration * w.timestampScale) / 1e9,
      keyFrames: w.blocks.flatMap((b, i) => (b.key ? [i] : [])),
      samples,
      sound: w.sound && {
        codec: 'opus',
        hz: w.sound.hz,
        channels: w.sound.channels,
        packets: w.sound.blocks.length,
        // Os pacotes que o muxWebm escreve têm 20 ms.
        durationSeconds: w.sound.blocks.length * 0.02 - (w.sound.codecDelay + w.sound.discardPadding) / 1e9,
      },
    };
  }
  throw new Error('Arquivo de vídeo desconhecido (nem MP4 nem WebM)');
}
