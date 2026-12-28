import { describe, expect, it } from 'vitest';
import { syntheticVideoStream } from './embeddedVideoScenario';
import { videoIndex } from './videoFrames';
import { buildVideoSwf, VideoSwfError } from './videoSwf';

/** Os dados de cada VideoFrame, o número de quadros do filme e o tamanho do vídeo definido. */
function read(bytes: Uint8Array) {
  const v = new DataView(bytes.buffer);
  const frames = new Map<number, Uint8Array>();
  let shown = 0;
  let size: number[] = [];
  const rectBytes = Math.ceil((5 + 4 * (bytes[8]! >> 3)) / 8);
  for (let p = 8 + rectBytes + 4; p + 2 <= bytes.length; ) {
    const head = v.getUint16(p, true);
    p += 2;
    let length = head & 63;
    if (length === 63) {
      length = v.getUint32(p, true);
      p += 4;
    }
    const code = head >> 6;
    if (code === 61) frames.set(v.getUint16(p + 2, true), bytes.subarray(p + 4, p + length));
    if (code === 60) size = [v.getUint16(p + 4, true), v.getUint16(p + 6, true)];
    if (code === 1) shown++;
    p += length;
  }
  return { frames, shown, size };
}

const zeroed = (stream: Uint8Array, frame: number): Uint8Array => {
  const out = stream.slice();
  new DataView(out.buffer).setUint32(76 + frame * 17 + 4, 0, true);
  return out;
};
const bytesOfFrame = (stream: Uint8Array, i: number) => {
  const d = videoIndex(stream)!.data[i]!;
  return Array.from(stream.subarray(d.at, d.at + d.size));
};

describe('o SWF de um vídeo só', () => {
  it('os quadros vazios saem e os outros são renumerados', () => {
    const stream = zeroed(syntheticVideoStream(160, 120, 4, 2, 12, 16), 1);
    const made = buildVideoSwf(stream);
    const swf = read(made.bytes);
    expect(made.frames).toBe(3);
    expect(swf.shown).toBe(3);
    expect([...swf.frames.keys()]).toEqual([0, 1, 2]);
    expect(Array.from(swf.frames.get(1)!)).toEqual(bytesOfFrame(stream, 1));
    expect(swf.size).toEqual([160, 120]);
    expect(String.fromCharCode(...made.bytes.subarray(0, 3))).toBe('FWS');
  });

  it('o VP6 perde o byte de ajuste e o Screen vai com o byte de tipo e codec', () => {
    const vp6 = syntheticVideoStream(160, 120, 2, 4, 12, 16);
    expect(Array.from(read(buildVideoSwf(vp6).bytes).frames.get(0)!)).toEqual(bytesOfFrame(vp6, 0).slice(1));
    const screen = syntheticVideoStream(160, 120, 2, 3, 12, 16);
    expect(Array.from(read(buildVideoSwf(screen).bytes).frames.get(0)!)).toEqual(bytesOfFrame(screen, 0));
  });

  it('um quadro só sai duas vezes', () => {
    const made = buildVideoSwf(syntheticVideoStream(16, 16, 1, 2, 12, 8));
    expect(made.frames).toBe(1);
    expect(read(made.bytes).shown).toBe(2);
  });

  it('o que não se decodifica é recusado', () => {
    expect(() => buildVideoSwf(syntheticVideoStream(16, 16, 2, 7))).toThrow(VideoSwfError);
  });
});
