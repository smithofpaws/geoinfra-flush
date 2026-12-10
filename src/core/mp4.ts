// O contêiner MP4 (ISO BMFF, H.264) do Export Movie, escrito do zero pelas ISO/IEC 14496-12 e 14496-15: o escritor `muxMp4` (ftyp, moov antes do mdat,
// um bloco só de amostras) e o leitor `readMp4`, que lê o que o escritor faz e qualquer MP4 de uma faixa de vídeo avc1. Puro e imutável.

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

/** Uma data de criação/modificação: 0 (o original e os players não a exigem). */
const stamp = (v1: boolean): Uint8Array => (v1 ? concat([u64(0), u64(0)]) : concat([u32(0), u32(0)]));

const MATRIX = concat([u32(0x10000), u32(0), u32(0), u32(0), u32(0x10000), u32(0), u32(0), u32(0), u32(0x40000000)]);

function moov(video: EncodedVideo, timescale: number, delta: number, offset: number, large: boolean): Uint8Array {
  const n = video.samples.length;
  const duration = n * delta;
  const v1 = duration > U32_MAX;
  const dur = v1 ? u64(duration) : u32(duration);
  const mvhd = fullBox('mvhd', v1 ? 1 : 0, 0, stamp(v1), u32(timescale), dur, u32(0x10000), u16(0x100), zeros(2), zeros(8), MATRIX, zeros(24), u32(2));
  const tkhd = fullBox('tkhd', v1 ? 1 : 0, 3, stamp(v1).subarray(0, v1 ? 16 : 8), u32(1), zeros(4), dur, zeros(8), u16(0), u16(0), u16(0), u16(0), MATRIX, u32(video.width * 0x10000), u32(video.height * 0x10000));
  const mdhd = fullBox('mdhd', v1 ? 1 : 0, 0, stamp(v1), u32(timescale), dur, u16(0x55c4), u16(0));
  const hdlr = fullBox('hdlr', 0, 0, zeros(4), text('vide'), zeros(12), text('VideoHandler'), u8(0));
  const vmhd = fullBox('vmhd', 0, 1, zeros(8));
  const dinf = box('dinf', fullBox('dref', 0, 0, u32(1), fullBox('url ', 0, 1)));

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
  const stss = fullBox('stss', 0, 0, u32(keys.length), ...keys.map(u32));
  const stsc = fullBox('stsc', 0, 0, u32(1), u32(1), u32(n), u32(1));
  const stsz = fullBox('stsz', 0, 0, u32(0), u32(n), ...video.samples.map((s) => u32(s.data.length)));
  const stco = large ? fullBox('co64', 0, 0, u32(1), u64(offset)) : fullBox('stco', 0, 0, u32(1), u32(offset));
  const stbl = box('stbl', stsd, stts, stss, stsc, stsz, stco);
  const minf = box('minf', vmhd, dinf, stbl);
  return box('moov', mvhd, box('trak', tkhd, box('mdia', mdhd, hdlr, minf)));
}

/**
 * ftyp (isom, minor 0x200; isom, iso2, avc1, mp41) → moov (mvhd; trak: tkhd flags 3, track 1; mdia: mdhd, hdlr 'vide', minf: vmhd, dinf, stbl: stsd com avc1 + avcC
 * + colr nclx (se color), stts, stss, stsc, stsz, stco/co64 com um bloco) → mdat com as amostras em ordem. Versão 1 de mvhd/tkhd/mdhd quando a duração passa de 2^32 − 1.
 */
export function muxMp4(video: EncodedVideo): Uint8Array {
  if (video.samples.length === 0) throw new Error('MP4 sem amostras');
  if (!video.description || video.description.length === 0) throw new Error('MP4 sem avcC (description do encoder)');
  if (!video.samples[0]!.key) throw new Error('A primeira amostra do MP4 tem de ser um quadro-chave');
  const { timescale, delta } = mp4Timing(video.fps);
  const ftyp = box('ftyp', text('isom'), u32(0x200), text('isom'), text('iso2'), text('avc1'), text('mp41'));
  const payload = video.samples.reduce((n, s) => n + s.data.length, 0);

  let large = false;
  let moovBytes = moov(video, timescale, delta, 0, false);
  if (mp4UsesLargeOffsets(ftyp.length + moovBytes.length + 8, payload)) {
    large = true;
    moovBytes = moov(video, timescale, delta, 0, true);
  }
  const mdatHeader = large ? concat([u32(1), text('mdat'), u64(payload + 16)]) : concat([u32(payload + 8), text('mdat')]);
  const first = ftyp.length + moovBytes.length + mdatHeader.length;
  moovBytes = moov(video, timescale, delta, first, large);
  return concat([ftyp, moovBytes, mdatHeader, ...video.samples.map((s) => s.data)]);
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
  readonly samples: readonly { readonly offset: number; readonly size: number; readonly duration: number; readonly key: boolean }[];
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

/** Lê o que o muxMp4 escreve (e qualquer MP4 de uma faixa de vídeo avc1 com stsc/stco genéricos); erro com a caixa que falta. */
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
  const trak = child(moovBox, 'trak');
  const mdia = child(trak, 'mdia');
  const mdhd = child(mdia, 'mdhd');
  const v1 = bytes[mdhd.body] === 1;
  const timescale = view.getUint32(mdhd.body + (v1 ? 20 : 12));
  const duration = v1 ? view.getUint32(mdhd.body + 24) * 0x100000000 + view.getUint32(mdhd.body + 28) : view.getUint32(mdhd.body + 16);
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

  // Tamanhos, durações, chaves e posições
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
  const chunks = Array.from({ length: view.getUint32(offsetsBox.body + 4) }, (_, i) => (wide ? view.getUint32(offsetsBox.body + 8 + 8 * i) * 0x100000000 + view.getUint32(offsetsBox.body + 12 + 8 * i) : view.getUint32(offsetsBox.body + 8 + 4 * i)));

  const samples: { offset: number; size: number; duration: number; key: boolean }[] = [];
  for (let c = 0; c < chunks.length && samples.length < count; c++) {
    const run = [...runs].reverse().find((r) => r.first <= c + 1);
    let at = chunks[c]!;
    for (let k = 0; k < (run?.perChunk ?? 0) && samples.length < count; k++) {
      const i = samples.length;
      samples.push({ offset: at, size: sizes[i]!, duration: durations[i] ?? durations.at(-1) ?? 0, key: keys ? keys.has(i) : true });
      at += sizes[i]!;
    }
  }
  return { brands, timescale, duration, width, height, codec, avcC, color, topBoxes: top.map((b) => b.type), samples };
}
