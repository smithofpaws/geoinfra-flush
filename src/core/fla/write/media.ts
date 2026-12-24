// As streams `M n` do .fla no sentido de gravar: o inverso de readBitmapStream e readSoundStream. O JPEG vai como veio com a caixa de 16 bytes, o bitmap sem perda em
// pedaços zlib de no máximo 2048 bytes, o PCM como está e o MP3 com a prévia. Layout e o que o original exige.
import { jpegSize } from '../../bitmap';
import type { BitmapItem, MediaItem, SoundItem, VideoItem } from '../../document';
import { videoStreamInfo } from '../../embeddedVideo';
import { soundFormatOf } from '../../sound';
import { mp3Info } from '../../soundImport';
import { flaRowBytes, type FlaBitmapStream } from '../media';
import { FLA_MP3_FORMAT, previewOf } from '../mediaRecord';
import type { FlaMedia } from '../tree';
import { FlaWriteError } from './archiveWriter';

/** O maior pedaço zlib que o original aceita (o que ele mesmo grava). Maior derruba o original. */
export const FLA_ZLIB_CHUNK = 2048;
/** O maior lado de um bitmap sem perda que o leitor aceita. */
const MAX_SIDE = 8192;
/** A caixa em twips depois do JPEG e no cabeçalho do bitmap sem perda: int32 esquerda 0, direita = largura × 20, cima 0, baixo = altura × 20. */
const BOX_BYTES = 16;

type Natural = FlaBitmapStream['natural'];

/** A caixa em twips (esquerda, direita, topo, base): a de sempre ou, no bitmap colado do CS3, a natural guardada. */
const setBox = (out: Uint8Array, at: number, width: number, height: number, natural?: Natural): void => {
  const v = new DataView(out.buffer, out.byteOffset, out.byteLength);
  const left = natural?.left ?? 0;
  const top = natural?.top ?? 0;
  v.setInt32(at, left, true);
  v.setInt32(at + 4, left + Math.round(width * 20 * (natural?.scale[0] ?? 1)), true);
  v.setInt32(at + 8, top, true);
  v.setInt32(at + 12, top + Math.round(height * 20 * (natural?.scale[1] ?? 1)), true);
};

/** Cabeçalho zlib válido (`78 xx`, método 8, FCHECK, sem dicionário) com ao menos o byte do Adler-32 depois dele. */
const zlibHeaderOk = (z: Uint8Array): boolean => z.length >= 3 && (z[0]! & 0x0f) === 8 && ((z[0]! << 8) | z[1]!) % 31 === 0 && (z[1]! & 0x20) === 0;

/** Quantos pedaços o zlib vira: o 1º só com os 2 bytes do cabeçalho (como o original) e depois de até FLA_ZLIB_CHUNK. */
const chunkCount = (zlibLength: number): number => 1 + Math.ceil((zlibLength - 2) / FLA_ZLIB_CHUNK);

function losslessStream(width: number, height: number, hasAlpha: boolean, zlib: Uint8Array, natural?: Natural): Uint8Array {
  const chunks = chunkCount(zlib.length);
  const head = 2 + 2 + 2 + 2 + BOX_BYTES + 1 + 1;
  const out = new Uint8Array(head + chunks * 2 + zlib.length + 2);
  const v = new DataView(out.buffer);
  out[0] = 0x03;
  out[1] = 0x05;
  v.setUint16(2, flaRowBytes(32, width), true);
  v.setUint16(4, width, true);
  v.setUint16(6, height, true);
  setBox(out, 8, width, height, natural);
  out[24] = hasAlpha ? 1 : 0;
  out[25] = 0x01;
  let at = head;
  let from = 0;
  for (let i = 0; i < chunks; i++) {
    const n = i === 0 ? 2 : Math.min(FLA_ZLIB_CHUNK, zlib.length - from);
    v.setUint16(at, n, true);
    out.set(zlib.subarray(from, from + n), at + 2);
    at += 2 + n;
    from += n;
  }
  return out; // os 2 últimos bytes ficam 0: o pedaço de tamanho 0 que fecha a lista
}

function jpegStream(width: number, height: number, bytes: Uint8Array, natural?: Natural): Uint8Array {
  const out = new Uint8Array(bytes.length + BOX_BYTES);
  out.set(bytes);
  setBox(out, bytes.length, width, height, natural);
  return out;
}

/**
 * A stream `M n` de um item: JPEG + caixa de 16 bytes; sem perda `03 05` + cabeçalho + 1º pedaço com os 2 bytes do zlib + pedaços de 2048 + u16 0; PCM como está; MP3 + prévia.
 * Uma alocação do tamanho final; os bytes do documento só são lidos (nunca mudados).
 */
export function mediaStreamBytes(m: FlaMedia): Uint8Array {
  const info = m.entry.info;
  if (info.kind === 'bitmap') {
    const b = m.bitmap;
    if (!b) throw new FlaWriteError(`O bitmap "${m.entry.name}" não tem dados.`);
    return b.data.format === 'jpeg' ? jpegStream(b.width, b.height, b.data.bytes, b.natural) : losslessStream(b.width, b.height, b.data.hasAlpha, b.data.zlib, b.natural);
  }
  // O vídeo vai como veio: a stream que o leitor copiou.
  if (info.kind === 'video') {
    if (!m.video) throw new FlaWriteError(`O vídeo "${m.entry.name}" não tem dados.`);
    return m.video;
  }
  if (!m.samples) throw new FlaWriteError(`O som "${m.entry.name}" não tem dados.`);
  if ((info.format & FLA_MP3_FORMAT) === 0) return m.samples;
  if (!m.mp3) throw new FlaWriteError(`O som "${m.entry.name}" é MP3 sem o arquivo.`);
  const format = soundFormatOf(info.format & ~FLA_MP3_FORMAT);
  if (!format) throw new FlaWriteError(`Formato de som ${info.format} desconhecido.`);
  const preview = previewOf({ ...format, sampleCount: info.sampleCount, samples: m.samples });
  const out = new Uint8Array(m.mp3.length + preview.length);
  out.set(m.mp3);
  out.set(preview, m.mp3.length);
  return out;
}

/**
 * O item tem o que gravar: JPEG com tamanho legível igual ao do item; sem perda com cabeçalho zlib válido (78 xx) e lado de 1 a 8192; som com samples.length = sampleCount ×
 * canais × bytes e, no MP3, mp3Info legível. Fonte = false. Não infla nada (barato no bitmap enorme).
 */
export function flaMediaWritable(item: MediaItem): item is BitmapItem | SoundItem | VideoItem {
  if (item.kind === 'font') return false;
  // O vídeo só é gravado se o cabeçalho da stream se lê (senão o original não abriria o item).
  if (item.kind === 'video') return videoStreamInfo(item.stream) !== null;
  if (item.kind === 'bitmap') {
    if (!Number.isInteger(item.width) || !Number.isInteger(item.height) || item.width < 1 || item.height < 1) return false;
    if (item.data.format === 'jpeg') {
      const size = jpegSize(item.data.bytes);
      return size !== null && size.width === item.width && size.height === item.height;
    }
    return item.width <= MAX_SIDE && item.height <= MAX_SIDE && zlibHeaderOk(item.data.zlib);
  }
  const expected = item.sampleCount * (item.stereo ? 2 : 1) * (item.bits / 8);
  if (!Number.isInteger(item.sampleCount) || item.sampleCount < 1 || item.samples.length !== expected) return false;
  return item.mp3 === undefined || mp3Info(item.mp3) !== null;
}
