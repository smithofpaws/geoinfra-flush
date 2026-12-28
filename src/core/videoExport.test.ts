import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { createDocument, FACTORY_FRAME_SOUND, SOUND_LOOP, type Doc } from './document';
import { movieSoundOf } from './movieSound';
import { SOUND_PADDING } from './videoSound';
import { exportSource } from './exportImage';
import type { RgbaImage } from './png';
import {
  VIDEO_CODECS,
  VIDEO_TITLES,
  encodedVideoSize,
  exportVideo,
  isVideoKeyFrame,
  mp4SizeAccepted,
  videoBitrate,
  videoEncoderSettings,
  videoFrameDuration,
  videoFrameTimestamp,
  videoMovieOf,
  videoPlan,
  type EncodedSample,
  type VideoExportDeps,
  type VideoMovie,
  type VideoSoundDeps,
} from './videoExport';
import { readVideoFile } from './videoFile';
import { screensDocument } from './screensScenario';
import { slideMovieOf } from './slideMovie';

const AVCC = Uint8Array.of(1, 0x64, 0x00, 0x33, 0xff, 0xe0, 0x00);
const docOf = (frames: number, over: Partial<Doc> = {}): Doc => {
  const base = createDocument();
  const layer = base.timelines[0]!.layers[0]!;
  const last = { ...layer.keyframes.at(-1)!, duration: frames };
  const timelines = [{ ...base.timelines[0]!, layers: [{ ...layer, keyframes: [...layer.keyframes.slice(0, -1), last] }, ...base.timelines[0]!.layers.slice(1)] }, ...base.timelines.slice(1)];
  return { ...base, timelines, ...over } as Doc;
};

const image = (w: number, h: number, v = 0): RgbaImage => ({ width: w, height: h, data: new Uint8Array(w * h * 4).fill(v) });

/** Um encoder falso: uma amostra por quadro entregue com o número do quadro nos bytes; registra a ordem das chamadas. */
function fake(movie: VideoMovie, over: Partial<VideoExportDeps> = {}) {
  const log: string[] = [];
  const delivered: { frame: number; key: boolean }[] = [];
  const deps: VideoExportDeps = {
    render: (k) => {
      log.push(`render ${k}`);
      return image(movie.width, movie.height, k);
    },
    encode: async (img, k, key) => {
      log.push(`encode ${k}`);
      delivered.push({ frame: k, key });
      expect(img.data[0]).toBe(k);
    },
    finish: async () => ({
      samples: delivered.map((d): EncodedSample => ({ data: Uint8Array.of(d.frame, 1, 2), key: d.key })),
      description: movie.format === 'mp4' ? AVCC : null,
      color: null,
    }),
    gate: () => 'go',
    progress: (done, total) => log.push(`progress ${done}/${total}`),
    ...over,
  };
  return { deps, log, delivered };
}

describe('videoMovieOf', () => {
  it('um quadro por quadro da linha do tempo da cena, fps do documento, plano esticado; MP4 sobe o lado ímpar, WebM exato', () => {
    const doc = docOf(20);
    const mp4 = videoMovieOf(doc, 'mp4', { width: 320, height: 233 }, 100);
    expect(mp4).toMatchObject({ format: 'mp4', width: 320, height: 234, frameCount: 20, fps: 24, quality: 100 });
    expect(mp4.plan.matrix).toMatchObject({ a: 320 / 550, d: 234 / 400, b: 0, c: 0, tx: 0, ty: 0 });
    expect(mp4.plan.pixel).toBeCloseTo(1 / Math.sqrt((320 / 550) * (234 / 400)), 12);
    const webm = videoMovieOf(doc, 'webm', { width: 551, height: 401 }, 50);
    expect([webm.width, webm.height]).toEqual([551, 401]);
  });

  it('videoMovieOf conta os quadros de todas as cenas', () => {
    const one = docOf(4);
    const two = { ...one, timelines: [one.timelines[0]!, docOf(7).timelines[0]!] } as Doc;
    expect(videoMovieOf(two, 'webm', { width: 100, height: 50 }, 0).frameCount).toBe(11);
    expect(videoMovieOf(one, 'webm', { width: 100, height: 50 }, 0).frameCount).toBe(4);
  });

  it('documento de um quadro: 1; fps vem do documento', () => {
    expect(videoMovieOf(createDocument(), 'webm', { width: 100, height: 50 }, 0).frameCount).toBe(1);
    expect(videoMovieOf(docOf(6, { frameRate: 60 }), 'mp4', { width: 100, height: 50 }, 0)).toMatchObject({ frameCount: 6, fps: 60 });
  });
});

describe('tamanho, limite e taxa de bits', () => {
  it('encodedVideoSize: MP4 sobe o lado ímpar; WebM fica', () => {
    expect(encodedVideoSize('mp4', { width: 321, height: 233 })).toEqual({ width: 322, height: 234 });
    expect(encodedVideoSize('mp4', { width: 320, height: 240 })).toEqual({ width: 320, height: 240 });
    expect(encodedVideoSize('webm', { width: 321, height: 233 })).toEqual({ width: 321, height: 233 });
  });

  it('mp4SizeAccepted nos limites medidos', () => {
    const ok = (w: number, h: number) => mp4SizeAccepted(encodedVideoSize('mp4', { width: w, height: h }));
    expect([ok(4096, 2304), ok(3072, 3072), ok(4000, 2352), ok(15, 100), ok(16, 16)]).toEqual([true, true, true, true, true]);
    expect([ok(4000, 2354), ok(4000, 2910), ok(14, 100), ok(100, 10)]).toEqual([false, false, false, false]);
  });

  it('videoBitrate: 575 078, 101 660 e 17 971 bps em 320 x 234 a 24 fps com 100, 50 e 0; preso a 10 000 e a 240 000 000', () => {
    expect(videoBitrate(320, 234, 24, 100)).toBe(575078);
    expect(Math.abs(videoBitrate(320, 234, 24, 50) - 101660)).toBeLessThan(3);
    expect(videoBitrate(320, 234, 24, 0)).toBe(17971);
    expect(videoBitrate(10, 10, 1, 0)).toBe(10000);
    expect(videoBitrate(4000, 4000, 60, 100)).toBe(240000000);
  });

  it('videoEncoderSettings: codec, prefer-software, quality, variable, avc só no MP4', () => {
    const doc = docOf(20);
    const mp4 = videoEncoderSettings(videoMovieOf(doc, 'mp4', { width: 320, height: 233 }, 100));
    expect(mp4).toEqual({
      codec: 'avc1.640033', width: 320, height: 234, bitrate: 575078, framerate: 24, bitrateMode: 'variable', latencyMode: 'quality', hardwareAcceleration: 'prefer-software', avc: { format: 'avc' },
    });
    const webm = videoEncoderSettings(videoMovieOf(doc, 'webm', { width: 321, height: 233 }, 100));
    expect(webm.codec).toBe(VIDEO_CODECS.webm);
    expect(webm).not.toHaveProperty('avc');
    expect(VIDEO_TITLES.mp4).toEqual({ dialog: 'Export MP4 Video', progress: 'Exporting MP4 Movie' });
  });

  it('videoPlan: escala por lado sem translação', () => {
    expect(videoPlan({ width: 200, height: 100 }, { width: 320, height: 160 }).matrix).toMatchObject({ a: 1.6, d: 1.6, tx: 0, ty: 0 });
  });
});

describe('tempos e quadros-chave', () => {
  it('videoFrameTimestamp e videoFrameDuration a 24, 60, 1 e 29,97 fps', () => {
    expect([0, 1, 2, 24].map((k) => videoFrameTimestamp(k, 24))).toEqual([0, 41667, 83333, 1000000]);
    expect(videoFrameDuration(24)).toBe(41667);
    expect(videoFrameDuration(60)).toBe(16667);
    expect(videoFrameTimestamp(3, 1)).toBe(3000000);
    expect(videoFrameDuration(29.97)).toBe(33367);
  });
  it('isVideoKeyFrame: 0, 15, 30', () => {
    expect([0, 1, 14, 15, 16, 30].map(isVideoKeyFrame)).toEqual([true, false, false, true, false, true]);
  });
});

describe('exportVideo', () => {
  const movieOf = (format: 'mp4' | 'webm', frames: number): VideoMovie => videoMovieOf(docOf(frames), format, { width: 64, height: 48 }, 100);

  it('entrega os quadros na ordem com keyFrame nos múltiplos de 15 e progress(k, N); o arquivo tem N amostras (N/fps)', async () => {
    for (const format of ['mp4', 'webm'] as const) {
      const movie = movieOf(format, 20);
      const { deps, log, delivered } = fake(movie);
      const r = await exportVideo(movie, deps);
      expect(r.complete).toBe(true);
      expect(r.frames).toBe(20);
      expect(delivered.map((d) => d.key).filter(Boolean)).toHaveLength(2);
      expect(log.slice(0, 4)).toEqual(['render 0', 'encode 0', 'progress 1/20', 'render 1']);
      expect(log.at(-1)).toBe('progress 20/20');
      const file = readVideoFile(r.bytes!);
      expect(file.container).toBe(format);
      expect(file.frames).toBe(20);
      expect(file.durationSeconds).toBeCloseTo(20 / 24, 9);
      expect(file.keyFrames).toEqual([0, 15]);
    }
  });

  it('amostras a menos ou a primeira não chave é erro; imagem de outro tamanho é erro', async () => {
    const movie = movieOf('webm', 3);
    const a = fake(movie);
    await expect(exportVideo(movie, { ...a.deps, finish: async () => ({ samples: [{ data: Uint8Array.of(1), key: true }], description: null, color: null }) })).rejects.toThrow(/amostras/);
    const b = fake(movie);
    await expect(exportVideo(movie, { ...b.deps, finish: async () => ({ samples: [0, 1, 2].map(() => ({ data: Uint8Array.of(1), key: false })), description: null, color: null }) })).rejects.toThrow(/chave/);
    const c = fake(movie);
    await expect(exportVideo(movie, { ...c.deps, render: () => image(10, 10) })).rejects.toThrow(/esperado/);
  });

  it('com o gate pendente nenhum quadro novo é desenhado nem entregue; "go" depois da pausa continua e o arquivo sai completo', async () => {
    const movie = movieOf('mp4', 4);
    let release!: (v: 'go' | 'stop') => void;
    let calls = 0;
    const { deps, log } = fake(movie, {
      gate: () => (++calls === 3 ? new Promise<'go' | 'stop'>((r) => (release = r)) : 'go'),
    });
    const done = exportVideo(movie, deps);
    await new Promise((r) => setTimeout(r, 20));
    expect(log.filter((l) => l.startsWith('render'))).toEqual(['render 0', 'render 1']);
    expect(log.filter((l) => l.startsWith('encode'))).toEqual(['encode 0', 'encode 1']);
    release('go');
    const r = await done;
    expect(r.complete).toBe(true);
    expect(readVideoFile(r.bytes!).frames).toBe(4);
  });

  it('"stop" depois de k quadros fecha um arquivo válido com k amostras nos dois formatos (complete false)', async () => {
    for (const format of ['mp4', 'webm'] as const) {
      const movie = movieOf(format, 10);
      let calls = 0;
      const { deps } = fake(movie, { gate: () => (++calls === 5 ? 'stop' : 'go') });
      const r = await exportVideo(movie, deps);
      expect(r).toMatchObject({ frames: 4, complete: false });
      const file = readVideoFile(r.bytes!);
      expect(file.frames).toBe(4);
      expect(file.durationSeconds).toBeCloseTo(4 / 24, 9);
    }
  });

  it('"stop" antes do primeiro quadro: bytes null', async () => {
    const movie = movieOf('mp4', 10);
    const { deps, log } = fake(movie, { gate: () => 'stop' });
    expect(await exportVideo(movie, deps)).toEqual({ bytes: null, frames: 0, complete: false });
    expect(log).toEqual([]);
  });

  it('erro do encoder no meio rejeita sem bytes', async () => {
    const movie = movieOf('webm', 6);
    const { deps } = fake(movie, {
      encode: async (_i, k) => {
        if (k === 3) throw new Error('encoder quebrou');
      },
    });
    await expect(exportVideo(movie, deps)).rejects.toThrow('encoder quebrou');
  });

  it('videoMovieOf e exportVideo (render pelo exportSource de verdade e um encoder falso) não mudam o documento e dão os mesmos bytes duas vezes', async () => {
    const doc = docOf(5);
    const clone = structuredClone(doc);
    const run = async () => {
      const movie = videoMovieOf(doc, 'webm', { width: 32, height: 24 }, 100);
      const { deps } = fake(movie, {
        render: (k) => {
          const src = exportSource(doc, null, k);
          expect(src.width).toBe(doc.width);
          return image(movie.width, movie.height, k);
        },
      });
      return (await exportVideo(movie, deps)).bytes!;
    };
    const [a, b] = [await run(), await run()];
    expect(Array.from(a)).toEqual(Array.from(b));
    expect(doc).toEqual(clone);
  });
});

describe('exportVideo com som', () => {
  /** Um documento de `frames` quadros a 24 fps com um Event em Loop. */
  const soundDoc = (frames: number): Doc => {
    const doc = docOf(frames);
    const item = { kind: 'sound', id: 's', name: 's', rate: 3, bits: 8, stereo: false, sampleCount: 4410, samples: new Uint8Array(4410).fill(192) } as const;
    const [layer, ...rest] = doc.timelines[0]!.layers;
    const keyframes = layer!.keyframes.map((k, i) => (i === 0 ? { ...k, sound: { ...FACTORY_FRAME_SOUND, mediaId: 's', repeat: SOUND_LOOP } } : k));
    return { ...doc, media: [item], timelines: [{ ...doc.timelines[0]!, layers: [{ ...layer!, keyframes }, ...rest] }] };
  };

  /** Um encoder de áudio falso: guarda o PCM entregue e devolve um pacote por bloco do codec. */
  function fakeSound(doc: Doc, format: 'mp4' | 'webm') {
    const pcm: number[] = [];
    const sizes: number[] = [];
    const head = Uint8Array.from([...'OpusHead'].map((c) => c.charCodeAt(0)).concat([1, 2, 312 & 255, 312 >> 8, 0x44, 0xac, 0, 0, 0, 0, 0]));
    const deps: VideoSoundDeps = {
      sound: movieSoundOf(doc, 2),
      encode: async ([left]) => {
        sizes.push(left!.length);
        for (const v of left!) pcm.push(v);
      },
      finish: async () => ({ packets: Array.from({ length: Math.ceil(pcm.length / 900) + 2 }, () => Uint8Array.of(1)), description: format === 'mp4' ? Uint8Array.of(0x12, 0x10) : head }),
    };
    return { deps, pcm, sizes };
  }

  it('o som vai quadro a quadro, depois da imagem, com o silêncio da frente e o de trás', async () => {
    for (const format of ['mp4', 'webm'] as const) {
      const doc = soundDoc(12);
      const movie = videoMovieOf(doc, format, { width: 64, height: 48 }, 100);
      const audio = fakeSound(doc, format);
      const r = await exportVideo(movie, { ...fake(movie).deps, sound: audio.deps });
      const { lead, tail } = SOUND_PADDING[format];
      expect(audio.pcm.length).toBe(lead + 22050 + tail);
      expect([audio.pcm[lead], audio.pcm[lead + 22049]]).toEqual([0.5, 0.5]);
      expect([...audio.pcm.slice(0, lead), ...audio.pcm.slice(lead + 22050)].every((v) => v === 0)).toBe(true);
      const file = readVideoFile(r.bytes!);
      expect(file.sound!.durationSeconds).toBeCloseTo(0.5, 4);
      expect(file.sound!.channels).toBe(2);
    }
  });

  it('um quadro longo é entregue em pedaços de até 1 s', async () => {
    const doc = { ...soundDoc(1), frameRate: 0.4 };
    const movie = videoMovieOf(doc, 'webm', { width: 64, height: 48 }, 100);
    const audio = fakeSound(doc, 'webm');
    await exportVideo(movie, { ...fake(movie).deps, sound: audio.deps });
    expect(audio.sizes).toEqual([44100, 44100, 22050, 1764]);
  });

  it('parado no meio, o som vai até o fim do último quadro entregue', async () => {
    const doc = soundDoc(48);
    const movie = videoMovieOf(doc, 'mp4', { width: 64, height: 48 }, 100);
    const audio = fakeSound(doc, 'mp4');
    let calls = 0;
    const r = await exportVideo(movie, { ...fake(movie, { gate: () => (++calls === 13 ? 'stop' : 'go') }).deps, sound: audio.deps });
    expect(audio.pcm.length).toBe(1024 + 22050 + 1024);
    const file = readVideoFile(r.bytes!);
    expect([file.frames, file.sound!.durationSeconds]).toEqual([12, 0.5]);
  });

  it('parado antes do primeiro quadro não sai arquivo nem vai som ao encoder', async () => {
    const doc = soundDoc(5);
    const movie = videoMovieOf(doc, 'mp4', { width: 64, height: 48 }, 100);
    const audio = fakeSound(doc, 'mp4');
    const r = await exportVideo(movie, { ...fake(movie, { gate: () => 'stop' }).deps, sound: audio.deps });
    expect([r.bytes, audio.pcm.length]).toEqual([null, 0]);
  });

  it('sem som as chamadas são as mesmas', async () => {
    const movie = videoMovieOf(soundDoc(3), 'mp4', { width: 64, height: 48 }, 100);
    const { deps, log } = fake(movie);
    const r = await exportVideo(movie, deps);
    expect(log).toEqual(['render 0', 'encode 0', 'progress 1/3', 'render 1', 'encode 1', 'progress 2/3', 'render 2', 'encode 2', 'progress 3/3']);
    expect(readVideoFile(r.bytes!).sound).toBeNull();
  });
});

describe('um documento comum dá os bytes de antes', () => {
  it('MP4 e WebM com o encoder falso', async () => {
    const out: string[] = [];
    for (const format of ['mp4', 'webm'] as const) {
      const movie = videoMovieOf(docOf(20), format, { width: 64, height: 48 }, 80);
      const r = await exportVideo(movie, fake(movie).deps);
      out.push(createHash('sha256').update(r.bytes!).digest('hex').slice(0, 16));
    }
    expect(out).toEqual(['685f5e2f1ca800e0', '2b1e7a18104acb1f']);
  });
});

describe('o vídeo de uma apresentação', () => {
  it('um quadro codificado por quadro do filme e a duração no arquivo', async () => {
    const doc = screensDocument();
    const slides = slideMovieOf(doc, 1.3)!;
    for (const format of ['mp4', 'webm'] as const) {
      const movie = videoMovieOf(doc, format, { width: 64, height: 48 }, 80, slides);
      expect([movie.frameCount, movie.fps]).toEqual([125, 24]);
      const r = await exportVideo(movie, { ...fake(movie).deps, render: () => image(movie.width, movie.height, 7), encode: async () => undefined, finish: async () => ({ samples: Array.from({ length: movie.frameCount }, (_, k) => ({ data: Uint8Array.of(k, 1), key: k % 15 === 0 })), description: format === 'mp4' ? AVCC : null, color: null }) });
      const file = readVideoFile(r.bytes!);
      expect(file.frames).toBe(125);
      expect(file.durationSeconds).toBeCloseTo(125 / 24, 2);
    }
  });
});
