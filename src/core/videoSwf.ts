// O SWF que o decodificador toca: um vídeo só, um quadro do filme por quadro com dados, e um `goto` pelo ExternalInterface que leva a qualquer
// quadro e devolve o número em que parou. Só o formato publicado; puro.
import { videoIndex, videoProblem } from './videoFrames';

export class VideoSwfError extends Error {}

/** O nome da função que o filme registra no ExternalInterface: goto(n), a partir de 1, devolve o quadro em que parou. */
export const VIDEO_GOTO = 'goto';

/** O formato conta os quadros em 16 bits. */
const MAX_FRAMES = 65535;

const u16 = (v: number): number[] => [v & 255, (v >> 8) & 255];
const u32 = (v: number): number[] => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
const cstr = (s: string): number[] => [...new TextEncoder().encode(s), 0];

function concat(parts: readonly ArrayLike<number>[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** O cabeçalho de uma tag (o tamanho longo a partir de 63 bytes) e os dados. */
function tag(out: ArrayLike<number>[], code: number, ...data: ArrayLike<number>[]): void {
  const size = data.reduce((n, d) => n + d.length, 0);
  out.push(size < 63 ? u16((code << 6) | size) : [...u16((code << 6) | 63), ...u32(size)], ...data);
}

/** ActionPush de textos, inteiros e null. */
function push(...items: (string | number | null)[]): number[] {
  const d = items.flatMap((i) => (i === null ? [2] : typeof i === 'string' ? [0, ...cstr(i)] : [7, ...u32(i)]));
  return [0x96, ...u16(d.length), ...d];
}

/** AS1 do quadro 1: ExternalInterface.addCallback com gotoAndStop(n), que devolve _currentframe; e stop(). */
function script(): number[] {
  const body = [...push('n'), 0x1c, ...push(1, '_root'), 0x1c, ...push('gotoAndStop'), 0x52, 0x17, ...push('_root'), 0x1c, ...push('_currentframe'), 0x4e, 0x3e];
  const fn = [...cstr(''), ...u16(1), ...cstr('n'), ...u16(body.length)];
  return [
    0x9b, ...u16(fn.length), ...fn, ...body,
    ...push(null, VIDEO_GOTO, 3, 'flash'), 0x1c, ...push('external'), 0x4e, ...push('ExternalInterface'), 0x4e, ...push('addCallback'), 0x52, 0x17,
    0x07, 0,
  ];
}

function rect(width: number, height: number): number[] {
  const n = Math.max((width * 20).toString(2).length, (height * 20).toString(2).length) + 1;
  let bits = n.toString(2).padStart(5, '0');
  for (const v of [0, width * 20, 0, height * 20]) bits += v.toString(2).padStart(n, '0');
  while (bits.length % 8) bits += '0';
  return bits.match(/.{8}/g)!.map((b) => parseInt(b, 2));
}

/** O SWF dos quadros com dados da stream. Lança VideoSwfError se o vídeo não se decodifica (videoProblem). */
export function buildVideoSwf(stream: Uint8Array): { readonly bytes: Uint8Array; readonly frames: number } {
  const problem = videoProblem(stream);
  if (problem) throw new VideoSwfError(problem);
  const index = videoIndex(stream)!;
  // O VP6 perde o byte de ajuste; o Spark e o Screen Video vão como o arquivo os guarda (o Screen com o byte de tipo e codec).
  const skip = index.codec === 4 ? 1 : 0;
  const data = index.data.slice(0, MAX_FRAMES).map((d) => stream.subarray(d.at + skip, d.at + d.size));
  const frames = data.length;
  // Um quadro só sai duas vezes: o filme precisa poder ir a outro e voltar para desenhar.
  if (frames === 1) data.push(data[0]!);
  const tags: ArrayLike<number>[] = [];
  tag(tags, 69, [0, 0, 0, 0]);
  tag(tags, 9, [255, 0, 255]);
  tag(tags, 12, script());
  tag(tags, 60, [...u16(1), ...u16(data.length), ...u16(index.width), ...u16(index.height), 0, index.codec]);
  data.forEach((frame, i) => {
    tag(tags, 61, [...u16(1), ...u16(i)], frame);
    // PlaceObject2: o quadro 1 põe (personagem, matriz identidade, ratio); os outros movem com o ratio.
    tag(tags, 26, i === 0 ? [0x16, ...u16(1), ...u16(1), 0, ...u16(i)] : [0x11, ...u16(1), ...u16(i)]);
    tag(tags, 1);
  });
  tag(tags, 0);
  const body = concat([rect(index.width, index.height), u16(12 * 256), u16(data.length), ...tags]);
  return { bytes: concat([[0x46, 0x57, 0x53, 8, ...u32(body.length + 8)], body]), frames };
}
