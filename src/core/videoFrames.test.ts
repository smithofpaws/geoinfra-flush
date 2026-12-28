import { describe, expect, it } from 'vitest';
import { videoStreamInfo } from './embeddedVideo';
import { videoDoc, videoAt, videoItem, syntheticVideoStream } from './embeddedVideoScenario';
import {
  decodeRun,
  deliveryLog,
  videoFrameBytes,
  elementsVideoWants,
  pickPlayer,
  shownVideoFrame,
  videoFailureLine,
  videoIndex,
  videoProblem,
  videoWantsAhead,
  VIDEO_BACK_BLOCK,
  MAX_VIDEO_FRAME_BYTES,
} from './videoFrames';

/** Zera o tamanho das entradas dadas (o tipo 0 do índice é a entrada de tamanho 0). */
function emptied(stream: Uint8Array, ...frames: number[]): Uint8Array {
  const out = stream.slice();
  const v = new DataView(out.buffer);
  for (const i of frames) {
    v.setUint32(76 + i * 17 + 4, 0, true);
    v.setUint32(76 + i * 17 + 12, 0, true);
  }
  return out;
}
const stream = (frames: number, codec = 2): Uint8Array => syntheticVideoStream(160, 120, frames, codec, 12, frames * 4);

describe('quadro do vídeo mostrado', () => {
  it('a posição passa do fim do vídeo e fica o último quadro', () => {
    const s = stream(24);
    expect([0, 1, 23, 24, 39].map((at) => shownVideoFrame(s, at))).toEqual([0, 1, 23, 23, 23]);
  });

  it('quadro sem dados mostra o último com dados, e no começo o primeiro com dados', () => {
    const s = emptied(stream(8), 0, 1, 4, 5);
    // Com dados: os quadros 2, 3, 6 e 7 do índice, que são os 0, 1, 2 e 3 da decodificação.
    expect(Array.from(videoIndex(s)!.shown)).toEqual([0, 0, 0, 1, 1, 1, 2, 3]);
    expect([0, 1, 4, 5, 6].map((at) => shownVideoFrame(s, at))).toEqual([0, 0, 1, 1, 2]);
  });

  it('o tipo 0 é a entrada de tamanho 0 e repete o quadro anterior', () => {
    const s = emptied(stream(4), 2);
    expect(videoIndex(s)!.data).toHaveLength(3);
    expect(shownVideoFrame(s, 2)).toBe(shownVideoFrame(s, 1));
  });

  it('um índice com deslocamento fora da stream não é lido', () => {
    const s = stream(4).slice();
    new DataView(s.buffer).setUint32(76 + 17, 0xfffffff0, true);
    expect(videoIndex(s)!.data).toHaveLength(3);
    expect(shownVideoFrame(s, 1)).toBe(0);
    for (const d of videoIndex(s)!.data) expect(d.at + d.size).toBeLessThanOrEqual(s.length);
  });

  it('o índice é guardado por stream', () => {
    const s = stream(3);
    expect(videoIndex(s)).toBe(videoIndex(s));
    expect(videoIndex(new Uint8Array(10))).toBeNull();
  });
});

describe('o que não se decodifica', () => {
  it('cada motivo', () => {
    expect(videoProblem(stream(3))).toBeNull();
    expect(videoProblem(new Uint8Array(4))).toBe('unreadable');
    expect(videoProblem(stream(3, 5))).toBe('codec');
    expect(videoProblem(emptied(stream(2), 0, 1))).toBe('noPicture');
    const huge = stream(2).slice();
    const v = new DataView(huge.buffer);
    v.setUint32(29, 8000, true);
    v.setUint32(33, 8000, true);
    expect(videoStreamInfo(huge)).not.toBeNull();
    expect((8000 + 2) * (8000 + 2) * 4).toBeGreaterThan(MAX_VIDEO_FRAME_BYTES);
    expect(videoProblem(huge)).toBe('tooLarge');
    expect(shownVideoFrame(huge, 0)).toBeNull();
  });

  it('a linha do Output diz se sobrou algum quadro bom', () => {
    expect(videoFailureLine('clip.flv', 11, true)).toBe('clip.flv: the picture could not be decoded from frame 12 on; the last good frame is kept.');
    expect(videoFailureLine('clip.flv', 0, false)).toBe('clip.flv: the video could not be decoded; it stays as an empty box.');
  });
});

describe('política de decodificação', () => {
  const none = () => false;
  it('para a frente vai do próximo ao pedido, sem capturar mais que um bloco', () => {
    expect(decodeRun(0, 0, none)).toEqual({ from: 0, to: 0 });
    expect(decodeRun(5, 7, none)).toEqual({ from: 5, to: 7 });
    expect(decodeRun(0, 200, none)).toEqual({ from: 200 - VIDEO_BACK_BLOCK + 1, to: 200 });
  });

  it('voltar decodifica o bloco que termina no quadro pedido', () => {
    expect(decodeRun(100, 40, none)).toEqual({ from: 40 - VIDEO_BACK_BLOCK + 1, to: 40 });
    expect(decodeRun(100, 3, none)).toEqual({ from: 0, to: 3 });
    // Os que já estão guardados ficam de fora do começo do bloco.
    expect(decodeRun(100, 40, (f) => f < 38)).toEqual({ from: 38, to: 40 });
  });

  it('o pedido usa o player mais perto antes dele', () => {
    const a = stream(4);
    const b = stream(4);
    const players = [
      { video: a, position: 3, use: 4 },
      { video: a, position: 9, use: 1 },
      { video: a, position: 30, use: 3 },
      { video: null, position: 0, use: 0 },
    ];
    expect(pickPlayer(players, a, 10)).toBe(1);
    expect(pickPlayer(players, b, 0)).toBe(3);
    expect(pickPlayer(players.slice(0, 3), b, 0)).toBe(1);
  });

  it('o que está a caminho não é pedido de novo, e o visto e pedido outra vez volta a faltar', () => {
    const log = deliveryLog();
    const want = (frame: number) => ({ mediaId: 'm', frame });
    expect(log.sent(want(1))).toBe(1);
    expect(log.sent(want(2))).toBe(2);
    expect(log.open([want(1), want(2), want(3)], 1)).toEqual([want(1), want(3)]);
    expect(log.has(want(1))).toBe(false);
    expect(log.has(want(2))).toBe(true);
  });
});

describe('quadros que um desenho pede', () => {
  const item = videoItem('media-1', 'clip.flv', stream(10));
  const at = (n: number) => {
    const e = videoAt(item) as ReturnType<typeof videoAt> & { video: object };
    return { ...e, video: { ...e.video, at: n } };
  };

  it('pelos elementos mostrados, sem repetir', () => {
    const list = [videoAt(item), at(3), at(3), { ...videoAt(item), video: undefined, elements: [at(20)] }] as never;
    expect(elementsVideoWants(list, [item])).toEqual([
      { mediaId: 'media-1', frame: 0 },
      { mediaId: 'media-1', frame: 3 },
      { mediaId: 'media-1', frame: 9 },
    ]);
  });

  it('o adiantamento dá a volta no Loop e não repete quadro', () => {
    const d = videoDoc([item], [videoAt(item)]);
    const doc = { ...d, timelines: d.timelines.map((t, i) => (i ? t : { ...t, layers: t.layers.map((l) => ({ ...l, keyframes: [{ ...l.keyframes[0]!, duration: 6 }] })) })) };
    const frames = (from: number, ahead: number, loop: boolean) => videoWantsAhead(doc, from, ahead, loop).map((w) => w.frame);
    expect(frames(4, 3, false)).toEqual([4, 5]);
    expect(frames(4, 3, true)).toEqual([4, 5, 0, 1]);
    expect(frames(0, 20, true)).toEqual([0, 1, 2, 3, 4, 5]);
  });
});

describe('o adiantamento e o teto de memória', () => {
  const item = videoItem('media-1', 'clip.flv', stream(10));
  const frames = (n: number, start = 0) => {
    const d = videoDoc([item], [videoAt(item)]);
    const t = d.timelines[0]!;
    const layers = t.layers.map((l, i) => (i === 0 ? { ...l, keyframes: [{ ...l.keyframes[0]!, duration: n }] } : l));
    return { doc: { ...d, timelines: [{ ...t, layers }] }, start };
  };

  it('o adiantamento só leva quadro do documento que cabe inteiro no teto, contando o que já foi desenhado', () => {
    const { doc } = frames(8);
    const bytes = videoFrameBytes(item.stream);
    expect(bytes).toBe(162 * 122 * 4);
    const drawn = [{ mediaId: 'media-1', frame: 0 }];
    expect(videoWantsAhead(doc, 0, 4, false, { bytes: bytes * 3, drawn }).map((w) => w.frame)).toEqual([1, 2]);
    expect(videoWantsAhead(doc, 0, 4, false, { bytes, drawn })).toEqual([]);
    expect(videoWantsAhead(doc, 0, 2, false).map((w) => w.frame)).toEqual([0, 1, 2]);
    expect(videoFrameBytes(new Uint8Array(3))).toBe(0);
  });
});
