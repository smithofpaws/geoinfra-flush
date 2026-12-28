import { beforeEach, describe, expect, it } from 'vitest';
import { syntheticVideoStream, videoItem } from '../core/embeddedVideoScenario';
import type { VideoWant } from '../core/videoFrames';
import {
  beginVideoDraw,
  createVideoViewer,
  deliverVideoFrame,
  holdsVideoFrame,
  holdVideoFrames,
  installVideoSource,
  resetVideoStore,
  setVideoBudget,
  videoBytes,
  videoImage,
  videoStats,
  type VideoRequest,
  type VideoViewer,
} from './videoStore';

const item = videoItem('media-1', 'clip.flv', syntheticVideoStream(4, 4, 10, 2, 12, 40));
const media = [item];
const BYTES = 6 * 6 * 4;
const closed: number[] = [];
const bitmap = (frame: number) => ({ width: 6, height: 6, close: () => void closed.push(frame) }) as never;
const want = (frame: number) => ({ mediaId: 'media-1', frame });
const give = (frame: number) => deliverVideoFrame(want(frame), bitmap(frame), item.stream);
const asked: number[][] = [];
/** O desenho de um consumidor que pede um quadro e não o tem guardado. */
const draw = (viewer: VideoViewer, frame: number) => {
  const done = beginVideoDraw();
  videoImage(media, want(frame));
  viewer.drew(done(), media);
};

beforeEach(() => {
  resetVideoStore();
  setVideoBudget(BYTES * 3);
  closed.length = 0;
  asked.length = 0;
  installVideoSource({ want: (list) => void asked.push(list.map((w) => w.frame)) });
});

describe('imagens dos quadros do vídeo', () => {
  it('a soma das imagens não passa do teto e a que sai é fechada', () => {
    for (let f = 0; f < 5; f++) give(f);
    expect(videoBytes()).toBeLessThanOrEqual(BYTES * 3);
    expect(closed).toEqual([0, 1]);
    give(4);
    expect(closed).toEqual([0, 1, 4]);
  });

  it('enquanto o quadro não chega fica o mais perto, marcado como provisório', () => {
    expect(videoImage(media, want(5))).toBeNull();
    give(7);
    expect(videoImage(media, want(5))?.exact).toBe(false);
    give(2);
    give(3);
    const near = videoImage(media, want(5))!;
    expect(near.exact).toBe(false);
    expect(near.width).toBe(4);
    give(5);
    expect(videoImage(media, want(5))?.exact).toBe(true);
  });

  it('o aviso do consumidor só sobe quando chega um quadro que o desenho dele não teve', () => {
    const stage = createVideoViewer('stage');
    give(1);
    expect(stage.tick()).toBe(0);
    draw(stage, 2);
    give(2);
    expect(stage.tick()).toBe(1);
  });

  it('o quadro de um desenho substituído não fica pendente', () => {
    const stage = createVideoViewer('stage');
    draw(stage, 2);
    expect(videoStats().pending).toBe(1);
    draw(stage, 8);
    expect(videoStats().pending).toBe(1);
    give(8);
    expect(videoStats().pending).toBe(0);
  });

  it('um quadro que falha mostra o último bom', () => {
    give(2);
    deliverVideoFrame(want(4), null, item.stream);
    const shown = videoImage(media, want(4))!;
    expect(shown.exact).toBe(true);
    deliverVideoFrame(want(0), null, item.stream);
    expect(videoImage(media, want(0))).toBeNull();
  });

  it('o desenho com quadro faltando avisa quem guarda', () => {
    give(1);
    let done = beginVideoDraw();
    videoImage(media, want(1));
    expect(done()).toEqual({ wants: [want(1)], missing: false });
    done = beginVideoDraw();
    videoImage(media, want(3));
    expect(done()).toEqual({ wants: [want(3)], missing: true });
  });

  it('quem espera resolve quando todos chegam ou falham, também com o que falha no meio de um pedido maior que o teto', async () => {
    let release: (() => void) | null = null;
    const waiting = holdVideoFrames([0, 1, 2, 3, 4].map(want), media).then((r) => void (release = r));
    createVideoViewer('stage').drew({ wants: [want(8)], missing: true }, media);
    expect(asked.at(-1)).toEqual([0, 1, 2, 3, 4, 8]);
    for (const f of [0, 1]) give(f);
    deliverVideoFrame(want(2), null, item.stream);
    give(3);
    await Promise.resolve();
    expect(release).toBeNull();
    give(4);
    await waiting;
    release!();
    release!();
    expect(videoBytes()).toBeLessThanOrEqual(BYTES * 3);
  });

  it('o que já está guardado não é pedido de novo', () => {
    give(1);
    draw(createVideoViewer('stage'), 1);
    expect(asked).toEqual([]);
  });
});

/** Uma fonte que entrega um quadro por vez, com atraso, e conta quantas vezes cada um foi pedido. */
function slowSource() {
  const count = new Map<string, number>();
  let queue: VideoRequest[] = [];
  let running = false;
  const pump = async () => {
    if (running) return;
    running = true;
    while (queue.length) {
      const request = queue.shift()!;
      await new Promise((r) => setTimeout(r, 0));
      if (holdsVideoFrame(request.stream, request.frame)) continue;
      const id = `${request.name}:${request.frame}`;
      count.set(id, (count.get(id) ?? 0) + 1);
      deliverVideoFrame(request, bitmap(request.frame), request.stream);
    }
    running = false;
  };
  installVideoSource({
    want: (list) => {
      queue = [...list];
      void pump();
    },
  });
  const idle = async () => {
    for (let i = 0; i < 100 && (running || queue.length); i++) await new Promise((r) => setTimeout(r, 0));
  };
  return { count, idle };
}

const many = ['a', 'b', 'c', 'd', 'e'].map((n) => videoItem(n, `${n}.flv`, syntheticVideoStream(4, 4, 10, 2, 12, 40)));
const five = many.map((m) => ({ mediaId: m.id, frame: 0 }));

/** O desenho de um consumidor pelas imagens guardadas. */
function paint(viewer: VideoViewer, list: readonly VideoWant[], from = many, partial = false) {
  const done = beginVideoDraw();
  for (const w of list) videoImage(from, w);
  const drawn = done();
  viewer.drew(drawn, from, { partial });
  return drawn;
}

describe('quem desenha segura o que precisa', () => {
  it('um desenho com mais vídeo que o teto recebe todos os quadros, cada um pedido uma vez, e ao soltar o guardado volta ao teto', async () => {
    const fake = slowSource();
    const release = await holdVideoFrames(five, many);
    expect(five.every((w) => videoImage(many, w)?.exact)).toBe(true);
    expect(videoBytes()).toBe(BYTES * 5);
    expect([...fake.count.values()]).toEqual([1, 1, 1, 1, 1]);
    release();
    expect(videoBytes()).toBeLessThanOrEqual(BYTES * 3);
  });

  it('o palco com mais vídeo que o teto se completa e para de pedir, também com uma prévia do mesmo vídeo ao lado', async () => {
    const fake = slowSource();
    const stage = createVideoViewer('stage');
    const preview = createVideoViewer('preview');
    const redraw = () => [paint(stage, five), paint(preview, five.slice(0, 1))];
    let seen = [-1, -1];
    let last: boolean[] = [];
    for (let i = 0; i < 20 && (seen[0] !== stage.tick() || seen[1] !== preview.tick()); i++) {
      seen = [stage.tick(), preview.tick()];
      last = redraw().map((d) => d.missing);
      await fake.idle();
    }
    // Parado, o desenho inteiro saiu e nada mais é pedido.
    expect(last).toEqual([false, false]);
    expect([...fake.count.values()]).toEqual([1, 1, 1, 1, 1]);
    expect(videoBytes()).toBeLessThanOrEqual(BYTES * 3);
    expect(videoStats().pending).toBe(0);
  });

  it('um redesenho parcial não solta o quadro que falta', async () => {
    const fake = slowSource();
    const stage = createVideoViewer('stage');
    paint(stage, five);
    stage.drew({ wants: [], missing: false }, many, { partial: true });
    await fake.idle();
    expect(paint(stage, five).missing).toBe(false);
  });

  it('quem espera recebe os quadros do documento dele enquanto outro, com o mesmo id de mídia, redesenha', async () => {
    const fake = slowSource();
    const front = [videoItem('media-1', 'front.flv', syntheticVideoStream(4, 4, 10, 2, 12, 40))];
    const stage = createVideoViewer('stage');
    const waiting = holdVideoFrames([want(1)], media);
    paint(stage, [want(1)], front);
    const release = await waiting;
    expect(videoImage(media, want(1))?.exact).toBe(true);
    release();
    await fake.idle();
    expect([...fake.count.keys()].sort()).toEqual(['clip.flv:1', 'front.flv:1']);
  });

  it('a prévia e o palco pedem cada um a sua stream', () => {
    const streams: Uint8Array[] = [];
    installVideoSource({ want: (list) => void list.forEach((r) => streams.push(r.stream)) });
    const front = [videoItem('media-1', 'front.flv', syntheticVideoStream(4, 4, 10, 2, 12, 40))];
    paint(createVideoViewer('preview'), [want(1)], media);
    paint(createVideoViewer('stage'), [want(1)], front);
    expect(new Set(streams)).toEqual(new Set([item.stream, front[0]!.stream]));
  });

  it('a espera termina mesmo que ninguém mais tenha a mídia dela', async () => {
    const fake = slowSource();
    const preview = createVideoViewer('preview');
    paint(preview, [want(3)], media);
    const waiting = holdVideoFrames([want(3), want(4)], media);
    preview.clear();
    (await waiting)();
    await fake.idle();
    expect([...fake.count.keys()].sort()).toEqual(['clip.flv:3', 'clip.flv:4']);
  });

  it('a prévia só redesenha quando chega o quadro dela', () => {
    const [a, b] = [createVideoViewer('preview'), createVideoViewer('preview')];
    draw(a, 1);
    draw(b, 2);
    give(1);
    expect([a.tick(), b.tick()]).toEqual([1, 0]);
  });
});
