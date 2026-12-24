// O contêiner MP4 (ISO BMFF, H.264) do Export Movie, escrito do zero pelas ISO/IEC 14496-12 e 14496-15: o escritor `muxMp4` (ftyp, moov antes do mdat,
// um bloco só de amostras; com som, blocos intercalados) e o leitor `readMp4`, que lê o que o escritor faz e qualquer MP4 com uma faixa de vídeo avc1.
// Puro e imutável.

import type { EncodedSound } from './videoSound';
import type { EncodedSample } from './videoExport';
import type { VideoColor } from './videoFile';

export interface EncodedVideo {
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  /** avcC (MP4); ignorado no WebM. */
  readonly description: Uint8Array | null;
  readonly color: VideoColor | null;
  readonly samples: readonly EncodedSample[];
}

/** timescale = max(1, round(fps·1000)); delta = round(timescale/fps) (decisão 11: exato para fps de até 3 casas). */
export function mp4Timing(fps: number): { readonly timescale: number; readonly delta: number } {
  const timescale = Math.max(1, Math.round(fps * 1000));
  return { timescale, delta: Math.round(timescale / fps) };
}

const U32_MAX = 0xffffffff;

/** stco e mdat de 32 bits até 2^32 − 1; acima, co64 e mdat de 64 bits. `headerBytes` = tudo antes das amostras (ftyp, moov, cabeçalho do mdat de 32 bits). */
export function mp4UsesLargeOffsets(headerBytes: number, payloadBytes: number): boolean {
  return headerBytes + payloadBytes > U32_MAX;
}

// ---- Escrita ----

const text = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0));
const u8 = (...n: number[]): Uint8Array => Uint8Array.from(n);
const u16 = (n: number): Uint8Array => u8((n >>> 8) & 255, n & 255);
const u32 = (n: number): Uint8Array => u8(Math.floor(n / 0x1000000) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
const u64 = (n: number): Uint8Array => {
  const hi = Math.floor(n / 0x100000000);
  return concat([u32(hi), u32(n - hi * 0x100000000)]);
};

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const box = (type: string, ...payload: Uint8Array[]): Uint8Array => {
  const body = concat(payload);
  return concat([u32(body.length + 8), text(type), body]);
};
const fullBox = (type: string, version: number, flags: number, ...payload: Uint8Array[]): Uint8Array => box(type, u8(version, (flags >>> 16) & 255, (flags >>> 8) & 255, flags & 255), ...payload);
const zeros = (n: number): Uint8Array => new Uint8Array(n);

/** Uma tabela de u32 num buffer só: um argumento por amostra estoura a pilha em filme longo. */
function u32s(values: readonly number[]): Uint8Array {
  const out = new Uint8Array(values.length * 4);
  const view = new DataView(out.buffer);
  values.forEach((n, i) => view.setUint32(i * 4, n));
  return out;
}

/** Uma data de criação/modificação: 0 (o original e os players não a exigem). */
const stamp = (v1: boolean): Uint8Array => (v1 ? concat([u64(0), u64(0)]) : concat([u32(0), u32(0)]));

const MATRIX = concat([u32(0x10000), u32(0), u32(0), u32(0), u32(0x10000), u32(0), u32(0), u32(0), u32(0x40000000)]);

/** Um bloco do mdat: quantas amostras seguidas de uma faixa (0 = imagem, 1 = som). */
interface Chunk {
  readonly track: 0 | 1;
  readonly first: number;
  readonly count: number;
}

/** Sem som, um bloco só. Com som, quadros inteiros até 1 s (no mínimo um) e, em seguida, os pacotes que começam antes do fim deles; o último leva o resto. */
function chunksOf(video: EncodedVideo, sound: EncodedSound | undefined): Chunk[] {
  const n = video.samples.length;
  if (!sound) return [{ track: 0, first: 0, count: n }];
  const perChunk = Math.max(1, Math.floor(video.fps + 1e-9));
  const out: Chunk[] = [];
  let packet = 0;
  for (let frame = 0; frame < n; frame += perChunk) {
    const count = Math.min(perChunk, n - frame);
    out.push({ track: 0, first: frame, count });
    const end = (frame + count) / video.fps;
    let next = packet;
    if (frame + count >= n) next = sound.packets.length;
    else while (next < sound.packets.length && (next * sound.packetSamples - sound.skip) / sound.hz < end) next++;
    if (next > packet) out.push({ track: 1, first: packet, count: next - packet });
    packet = next;
  }
  return out;
}

/** stsc, stsz e stco/co64 de uma faixa: as entradas do stsc só mudam quando muda o número de amostras por bloco. */
function tableBoxes(chunks: readonly Chunk[], offsets: readonly number[], track: 0 | 1, sizes: readonly number[], large: boolean): Uint8Array[] {
  const own = chunks.flatMap((c, i) => (c.track === track ? [{ count: c.count, offset: offsets[i]! }] : []));
  const runs = own.flatMap((c, i) => (i === 0 || own[i - 1]!.count !== c.count ? [[i + 1, c.count, 1]] : []));
  const stsc = fullBox('stsc', 0, 0, u32(runs.length), u32s(runs.flat()));
  const stsz = fullBox('stsz', 0, 0, u32(0), u32(sizes.length), u32s(sizes));
  const stco = large
    ? fullBox('co64', 0, 0, u32(own.length), u32s(own.flatMap((c) => [Math.floor(c.offset / 0x100000000), c.offset % 0x100000000])))
    : fullBox('stco', 0, 0, u32(own.length), u32s(own.map((c) => c.offset)));
  return [stsc, stsz, stco];
}

const DINF = (): Uint8Array => box('dinf', fullBox('dref', 0, 0, u32(1), fullBox('url ', 0, 1)));
const hdlrBox = (type: string, name: string): Uint8Array => fullBox('hdlr', 0, 0, zeros(4), text(type), zeros(12), text(name), u8(0));
const tkhdBox = (v1: boolean, id: number, duration: Uint8Array, volume: number, width: number, height: number): Uint8Array =>
  fullBox('tkhd', v1 ? 1 : 0, 3, stamp(v1).subarray(0, v1 ? 16 : 8), u32(id), zeros(4), duration, zeros(8), u16(0), u16(0), u16(volume), u16(0), MATRIX, u32(width * 0x10000), u32(height * 0x10000));

/** Descritor do MPEG-4 (ISO/IEC 14496-1): tag, comprimento (todos aqui cabem num byte) e conteúdo. */
const descriptor = (tag: number, ...body: Uint8Array[]): Uint8Array => {
  const data = concat(body);
  return concat([u8(tag, data.length), data]);
};

function esds(sound: EncodedSound): Uint8Array {
  const rate = u32(96000 * sound.channels);
  const config = descriptor(4, u8(0x40, 0x15, 0, 0, 0), rate, rate, descriptor(5, sound.description));
  return fullBox('esds', 0, 0, descriptor(3, u16(0), u8(0), config, descriptor(6, u8(2))));
}

/** A faixa de som: a lista de edição descarta a frente e a última duração é encurtada até `skip + samples`. */
function soundTrak(sound: EncodedSound, timescale: number, chunks: readonly Chunk[], offsets: readonly number[], large: boolean): Uint8Array {
  const n = sound.packets.length;
  const media = sound.skip + sound.samples;
  const shown = Math.round((sound.samples * timescale) / sound.hz);
  const v1 = shown > U32_MAX || media > U32_MAX;
  const dur = (value: number) => (v1 ? u64(value) : u32(value));
  const edit = fullBox('elst', v1 ? 1 : 0, 0, u32(1), dur(shown), v1 ? u64(sound.skip) : u32(sound.skip), u16(1), u16(0));
  const mdhd = fullBox('mdhd', v1 ? 1 : 0, 0, stamp(v1), u32(sound.hz), dur(media), u16(0x55c4), u16(0));
  const mp4a = box('mp4a', zeros(6), u16(1), zeros(8), u16(sound.channels), u16(16), zeros(4), u32(sound.hz * 0x10000), esds(sound));
  const last = media - (n - 1) * sound.packetSamples;
  const durations = n > 1 ? [u32(n - 1), u32(sound.packetSamples), u32(1), u32(last)] : [u32(1), u32(last)];
  const stbl = box(
    'stbl',
    fullBox('stsd', 0, 0, u32(1), mp4a),
    fullBox('stts', 0, 0, u32(n > 1 ? 2 : 1), ...durations),
    ...tableBoxes(chunks, offsets, 1, sound.packets.map((p) => p.length), large),
  );
  const minf = box('minf', fullBox('smhd', 0, 0, zeros(4)), DINF(), stbl);
  return box('trak', tkhdBox(v1, 2, dur(shown), 0x100, 0, 0), box('edts', edit), box('mdia', mdhd, hdlrBox('soun', 'SoundHandler'), minf));
}

function moov(video: EncodedVideo, sound: EncodedSound | undefined, chunks: readonly Chunk[], offsets: readonly number[], large: boolean): Uint8Array {
  const { timescale, delta } = mp4Timing(video.fps);
  const n = video.samples.length;
  const duration = n * delta;
  const v1 = duration > U32_MAX;
  const dur = v1 ? u64(duration) : u32(duration);
  const mvhd = fullBox('mvhd', v1 ? 1 : 0, 0, stamp(v1), u32(timescale), dur, u32(0x10000), u16(0x100), zeros(2), zeros(8), MATRIX, zeros(24), u32(sound ? 3 : 2));
  const tkhd = tkhdBox(v1, 1, dur, 0, video.width, video.height);
  const mdhd = fullBox('mdhd', v1 ? 1 : 0, 0, stamp(v1), u32(timescale), dur, u16(0x55c4), u16(0));
  const vmhd = fullBox('vmhd', 0, 1, zeros(8));

  const colr = video.color ? [box('colr', text('nclx'), u16(video.color.primaries), u16(video.color.transfer), u16(video.color.matrix), u8(video.color.fullRange ? 0x80 : 0))] : [];
  const avc1 = box(
    'avc1',
    zeros(6), u16(1), zeros(16), u16(video.width), u16(video.height), u32(0x480000), u32(0x480000), zeros(4), u16(1), zeros(32), u16(0x18), u16(0xffff),
    box('avcC', video.description!),
    ...colr,
  );
  const stsd = fullBox('stsd', 0, 0, u32(1), avc1);
  const stts = fullBox('stts', 0, 0, u32(1), u32(n), u32(delta));
  const keys = video.samples.flatMap((s, i) => (s.key ? [i + 1] : []));
  const stss = fullBox('stss', 0, 0, u32(keys.length), u32s(keys));
  const stbl = box('stbl', stsd, stts, stss, ...tableBoxes(chunks, offsets, 0, video.samples.map((s) => s.data.length), large));
  const minf = box('minf', vmhd, DINF(), stbl);
  const trak = box('trak', tkhd, box('mdia', mdhd, hdlrBox('vide', 'VideoHandler'), minf));
  return box('moov', mvhd, trak, ...(sound ? [soundTrak(sound, timescale, chunks, offsets, large)] : []));
}

/**
 * ftyp (isom, minor 0x200; isom, iso2, avc1, mp41) → moov (mvhd; trak: tkhd flags 3, track 1; mdia: mdhd, hdlr 'vide', minf: vmhd, dinf, stbl: stsd com avc1 + avcC
 * + colr nclx (se color), stts, stss, stsc, stsz, stco/co64) → mdat com as amostras em ordem, num bloco só. Versão 1 de mvhd/tkhd/mdhd quando a duração passa de
 * 2^32 − 1. Com `sound`, uma segunda faixa (AAC: mp4a + esds, lista de edição) e os blocos das duas intercalados.
 */
export function muxMp4(video: EncodedVideo, sound?: EncodedSound): Uint8Array {
  if (video.samples.length === 0) throw new Error('MP4 sem amostras');
  if (!video.description || video.description.length === 0) throw new Error('MP4 sem avcC (description do encoder)');
  if (!video.samples[0]!.key) throw new Error('A primeira amostra do MP4 tem de ser um quadro-chave');
  const ftyp = box('ftyp', text('isom'), u32(0x200), text('isom'), text('iso2'), text('avc1'), text('mp41'));
  const chunks = chunksOf(video, sound);
  const data = chunks.map((c) => (c.track === 0 ? video.samples.slice(c.first, c.first + c.count).map((s) => s.data) : sound!.packets.slice(c.first, c.first + c.count)));
  const sizes = data.map((parts) => parts.reduce((n, p) => n + p.length, 0));
  const payload = sizes.reduce((n, size) => n + size, 0);

  const none = chunks.map(() => 0);
  let large = false;
  let moovBytes = moov(video, sound, chunks, none, false);
  if (mp4UsesLargeOffsets(ftyp.length + moovBytes.length + 8, payload)) {
    large = true;
    moovBytes = moov(video, sound, chunks, none, true);
  }
  const mdatHeader = large ? concat([u32(1), text('mdat'), u64(payload + 16)]) : concat([u32(payload + 8), text('mdat')]);
  let at = ftyp.length + moovBytes.length + mdatHeader.length;
  const offsets = sizes.map((size) => {
    const here = at;
    at += size;
    return here;
  });
  moovBytes = moov(video, sound, chunks, offsets, large);
  return concat([ftyp, moovBytes, mdatHeader, ...data.flat()]);
}

// ---- Leitura ----

export interface Mp4Info {
  readonly brands: readonly string[];
  readonly timescale: number;
  readonly duration: number;
  readonly width: number;
  readonly height: number;
  /** "avc1." + perfil, restrições e nível do avcC em hexadecimal (o que o VideoDecoder pede). */
  readonly codec: string;
  readonly avcC: Uint8Array;
  readonly color: VideoColor | null;
  /** A ordem das caixas do nível de cima ("ftyp", "moov", "mdat"). */
  readonly topBoxes: readonly string[];
  readonly samples: readonly Mp4Sample[];
  /** A faixa de som, se houver. */
  readonly sound: Mp4Sound | null;
}

export interface Mp4Sample {
  readonly offset: number;
  readonly size: number;
  readonly duration: number;
  readonly key: boolean;
}

export interface Mp4Sound {
  readonly hz: number;
  readonly channels: number;
  /** Amostras descartadas na frente (media_time da lista de edição). */
  readonly skip: number;
  /** Duração da mídia (mdhd), com o que se descarta na frente. */
  readonly duration: number;
  /** O AudioSpecificConfig do esds. */
  readonly config: Uint8Array;
  /** O bloco de cada pacote, na ordem. */
  readonly samples: readonly Mp4Sample[];
}

interface Box {
  readonly type: string;
  /** Começo do conteúdo e fim da caixa. */
  readonly body: number;
  readonly end: number;
}

function boxesIn(view: DataView, bytes: Uint8Array, start: number, end: number): Box[] {
  const out: Box[] = [];
  let at = start;
  while (at + 8 <= end) {
    let size = view.getUint32(at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    let header = 8;
    if (size === 1) {
      size = view.getUint32(at + 8) * 0x100000000 + view.getUint32(at + 12);
      header = 16;
    } else if (size === 0) size = end - at;
    if (size < header || at + size > end) throw new Error(`Caixa "${type}" do MP4 com tamanho inválido`);
    out.push({ type, body: at + header, end: at + size });
    at += size;
  }
  return out;
}

/** Lê o que o muxMp4 escreve (e qualquer MP4 com uma faixa de vídeo avc1 e stsc/stco genéricos); erro com a caixa que falta. */
export function readMp4(bytes: Uint8Array): Mp4Info {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const top = boxesIn(view, bytes, 0, bytes.length);
  const child = (parent: Box, type: string, skip = 0): Box => {
    const found = boxesIn(view, bytes, parent.body + skip, parent.end).find((b) => b.type === type);
    if (!found) throw new Error(`MP4 sem a caixa "${type}"`);
    return found;
  };
  const maybe = (parent: Box, type: string): Box | null => boxesIn(view, bytes, parent.body, parent.end).find((b) => b.type === type) ?? null;

  const ftyp = top.find((b) => b.type === 'ftyp');
  if (!ftyp) throw new Error('MP4 sem a caixa "ftyp"');
  const brands = [String.fromCharCode(...bytes.subarray(ftyp.body, ftyp.body + 4))];
  for (let at = ftyp.body + 8; at + 4 <= ftyp.end; at += 4) brands.push(String.fromCharCode(...bytes.subarray(at, at + 4)));

  const moovBox = top.find((b) => b.type === 'moov');
  if (!moovBox) throw new Error('MP4 sem a caixa "moov"');
  // As faixas pelo tipo (hdlr), não pela ordem.
  const traks = boxesIn(view, bytes, moovBox.body, moovBox.end).filter((b) => b.type === 'trak');
  const handlerOf = (trak: Box): string => {
    const hdlr = child(child(trak, 'mdia'), 'hdlr');
    return String.fromCharCode(...bytes.subarray(hdlr.body + 8, hdlr.body + 12));
  };
  const long = (at: number): number => view.getUint32(at) * 0x100000000 + view.getUint32(at + 4);
  const headerOf = (mdia: Box): { timescale: number; duration: number } => {
    const mdhd = child(mdia, 'mdhd');
    const v1 = bytes[mdhd.body] === 1;
    return { timescale: view.getUint32(mdhd.body + (v1 ? 20 : 12)), duration: v1 ? long(mdhd.body + 24) : view.getUint32(mdhd.body + 16) };
  };

  /** Tamanhos, durações, chaves e posições das amostras de uma faixa. */
  const samplesIn = (stbl: Box): Mp4Sample[] => {
    const stsz = child(stbl, 'stsz');
    const fixed = view.getUint32(stsz.body + 4);
    const count = view.getUint32(stsz.body + 8);
    const sizes = Array.from({ length: count }, (_, i) => (fixed !== 0 ? fixed : view.getUint32(stsz.body + 12 + 4 * i)));

    const stts = child(stbl, 'stts');
    const durations: number[] = [];
    for (let i = 0, entries = view.getUint32(stts.body + 4); i < entries; i++) {
      const n = view.getUint32(stts.body + 8 + 8 * i);
      const d = view.getUint32(stts.body + 12 + 8 * i);
      for (let k = 0; k < n; k++) durations.push(d);
    }
    const stss = maybe(stbl, 'stss');
    const keys = stss ? new Set(Array.from({ length: view.getUint32(stss.body + 4) }, (_, i) => view.getUint32(stss.body + 8 + 4 * i) - 1)) : null;

    const stsc = child(stbl, 'stsc');
    const runs = Array.from({ length: view.getUint32(stsc.body + 4) }, (_, i) => ({
      first: view.getUint32(stsc.body + 8 + 12 * i),
      perChunk: view.getUint32(stsc.body + 12 + 12 * i),
    }));
    const offsetsBox = maybe(stbl, 'stco') ?? maybe(stbl, 'co64');
    if (!offsetsBox) throw new Error('MP4 sem a caixa "stco"');
    const wide = offsetsBox.type === 'co64';
    const chunks = Array.from({ length: view.getUint32(offsetsBox.body + 4) }, (_, i) => (wide ? long(offsetsBox.body + 8 + 8 * i) : view.getUint32(offsetsBox.body + 8 + 4 * i)));

    const samples: Mp4Sample[] = [];
    for (let c = 0, run = 0; c < chunks.length && samples.length < count; c++) {
      while (run + 1 < runs.length && runs[run + 1]!.first <= c + 1) run++;
      let at = chunks[c]!;
      for (let k = 0; k < (runs[run]?.perChunk ?? 0) && samples.length < count; k++) {
        const i = samples.length;
        samples.push({ offset: at, size: sizes[i]!, duration: durations[i] ?? durations.at(-1) ?? 0, key: keys ? keys.has(i) : true });
        at += sizes[i]!;
      }
    }
    return samples;
  };

  /** A faixa de som: mp4a (cabeçalho de 28 bytes) → esds → AudioSpecificConfig, e a lista de edição. */
  const soundOf = (trak: Box): Mp4Sound => {
    const mdia = child(trak, 'mdia');
    const stbl = child(child(mdia, 'minf'), 'stbl');
    const mp4a = child(child(stbl, 'stsd'), 'mp4a', 8);
    const es = child(mp4a, 'esds', 28);
    // Os descritores aninhados: 3 (ES) → 4 (DecoderConfig) → 5 (DecoderSpecificInfo).
    let at = es.body + 4;
    for (;;) {
      const tag = bytes[at]!;
      if (tag === 3) at += 2 + 3;
      else if (tag === 4) at += 2 + 13;
      else if (tag === 5) break;
      else throw new Error('MP4 sem a configuração do AAC no esds');
    }
    const config = bytes.slice(at + 2, at + 2 + bytes[at + 1]!);
    const edts = maybe(trak, 'edts');
    const elst = edts ? maybe(edts, 'elst') : null;
    const skip = !elst ? 0 : bytes[elst.body] === 1 ? long(elst.body + 16) : view.getUint32(elst.body + 12);
    const { timescale: hz, duration } = headerOf(mdia);
    return { hz, channels: view.getUint16(mp4a.body + 16), skip, duration, config, samples: samplesIn(stbl) };
  };

  const trak = traks.find((t) => handlerOf(t) === 'vide');
  if (!trak) throw new Error('MP4 sem a caixa "trak" de vídeo');
  const audio = traks.find((t) => handlerOf(t) === 'soun');
  const mdia = child(trak, 'mdia');
  const { timescale, duration } = headerOf(mdia);
  const stbl = child(child(mdia, 'minf'), 'stbl');

  // stsd → avc1 (cabeçalho de 78 bytes) → avcC e colr
  const stsd = child(stbl, 'stsd');
  const avc1 = child(stsd, 'avc1', 8);
  const width = view.getUint16(avc1.body + 24);
  const height = view.getUint16(avc1.body + 26);
  const avcBox = child(avc1, 'avcC', 78);
  const avcC = bytes.slice(avcBox.body, avcBox.end);
  const colr = maybe({ type: 'avc1', body: avc1.body + 78, end: avc1.end }, 'colr');
  const color: VideoColor | null =
    colr && String.fromCharCode(...bytes.subarray(colr.body, colr.body + 4)) === 'nclx'
      ? { primaries: view.getUint16(colr.body + 4), transfer: view.getUint16(colr.body + 6), matrix: view.getUint16(colr.body + 8), fullRange: (bytes[colr.body + 10]! & 0x80) !== 0 }
      : null;
  const hex = (n: number) => n.toString(16).padStart(2, '0');
  const codec = `avc1.${hex(avcC[1]!)}${hex(avcC[2]!)}${hex(avcC[3]!)}`;

  return { brands, timescale, duration, width, height, codec, avcC, color, topBoxes: top.map((b) => b.type), samples: samplesIn(stbl), sound: audio ? soundOf(audio) : null };
}
