// Vídeo embutido: cabeçalho da stream, caixa como a do bitmap e documento sem vídeo para as exportações.
import { describe, expect, it } from 'vitest';
import { rotateAbout, translation } from './affine';
import { bitmapBox, bitmapElement, bitmapQuad, hitsBitmap, bitmapTouchesRect } from './bitmap';
import type { BitmapItem } from './document';
import { documentHasVideo, hitsVideo, isVideo, videoBox, videoElement, videoLocalBox, videoOf, videoQuad, videoStreamInfo, videoTouchesRect, withoutVideos } from './embeddedVideo';
import { syntheticVideoStream, videoAt, videoDoc, videoItem } from './embeddedVideoScenario';
import { exportSource, IMAGE_CONTENT_BOX, timelineContentBox } from './exportImage';
import { buildHtmlMovie } from './htmlCanvas/build';
import { exportSvg } from './svgExport';
import { buildSwfMovie } from './swfMovie';

describe('cabeçalho da stream do vídeo', () => {
  it('o cabeçalho da stream dá codec, tamanho, taxa, duração e quadros', () => {
    const info = videoStreamInfo(syntheticVideoStream(160, 120, 24, 3));
    expect(info).toEqual({ codec: 3, fps: 12, width: 160, height: 120, seconds: 23 / 12, frames: 24 });
  });

  it('stream cortada, de outro tipo ou com tamanho absurdo dá null', () => {
    const ok = syntheticVideoStream(160, 120, 4);
    expect(videoStreamInfo(new Uint8Array(0))).toBeNull();
    expect(videoStreamInfo(ok.slice(0, 75))).toBeNull();
    // Cortada no meio do índice: falta a entrada que acaba em 0.
    expect(videoStreamInfo(ok.slice(0, 76 + 17 * 2 + 5))).toBeNull();
    const other = ok.slice();
    other[0] = 4;
    expect(videoStreamInfo(other)).toBeNull();
    const dirty = ok.slice();
    dirty[3] = 1;
    expect(videoStreamInfo(dirty)).toBeNull();
    const huge = ok.slice();
    new DataView(huge.buffer).setUint32(29, 100000, true);
    expect(videoStreamInfo(huge)).toBeNull();
    const zero = ok.slice();
    new DataView(zero.buffer).setUint32(33, 0, true);
    expect(videoStreamInfo(zero)).toBeNull();
    const nan = ok.slice();
    new DataView(nan.buffer).setFloat64(5, Number.NaN, true);
    expect(videoStreamInfo(nan)).toBeNull();
  });

  it('um índice sem fim termina no tamanho da stream, sem travar', () => {
    const s = syntheticVideoStream(8, 8, 3);
    for (let at = 76; at + 17 <= s.length; at += 17) s[at + 16] = 1;
    expect(videoStreamInfo(s)).toBeNull();
  });

  it('o resultado é o mesmo objeto para a mesma stream', () => {
    const s = syntheticVideoStream(8, 8);
    expect(videoStreamInfo(s)).toBe(videoStreamInfo(s));
  });
});

describe('caixa do vídeo', () => {
  const bmp: BitmapItem = { kind: 'bitmap', id: 'media-2', name: 'b.png', width: 160, height: 120, compression: 'lossless', data: { format: 'lossless', hasAlpha: false, zlib: new Uint8Array(0) } };
  const item = videoItem();
  const matrix = { ...rotateAbout([0, 0], 30), tx: 40, ty: 25 };

  it('o quadrilátero e a caixa do vídeo são os do bitmap de mesmo tamanho e matriz', () => {
    const v = videoAt(item, matrix);
    const b = bitmapElement(bmp, matrix);
    expect(videoQuad(v)).toEqual(bitmapQuad(b));
    expect(videoBox(v)).toEqual(bitmapBox(b));
    expect(videoLocalBox(v)).toEqual({ minX: 0, minY: 0, maxX: 160, maxY: 120 });
  });

  it('o clique dentro acerta o vídeo e fora não, com a tolerância por eixo', () => {
    const v = videoAt(item, translation(100, 50));
    expect(hitsVideo(v, [180, 110], 0)).toBe(true);
    expect(hitsVideo(v, [99, 110], 0)).toBe(false);
    expect(hitsVideo(v, [99, 110], 2)).toBe(true);
    const b = bitmapElement(bmp, matrix);
    const turned = videoAt(item, matrix);
    for (const p of [[60, 60], [0, 0], [150, 20], [30, 90]] as const) expect(hitsVideo(turned, [...p], 3)).toBe(hitsBitmap(b, [...p], 3));
    expect(hitsVideo(videoAt(item, { a: 0, b: 0, c: 0, d: 0, tx: 5, ty: 5 }), [5, 5], 1)).toBe(false);
    expect(hitsVideo(bitmapElement(bmp), [1, 1], 1)).toBe(false);
  });

  it('o retângulo de seleção pega o vídeo que toca', () => {
    const v = videoAt(item, translation(100, 50));
    expect(videoTouchesRect(v, { minX: 0, minY: 0, maxX: 99, maxY: 49 })).toBe(false);
    expect(videoTouchesRect(v, { minX: 0, minY: 0, maxX: 120, maxY: 60 })).toBe(true);
    // O retângulo inteiro dentro da caixa.
    expect(videoTouchesRect(v, { minX: 150, minY: 90, maxX: 160, maxY: 100 })).toBe(true);
    const b = bitmapElement(bmp, matrix);
    const turned = videoAt(item, matrix);
    for (const r of [{ minX: 0, minY: 0, maxX: 30, maxY: 30 }, { minX: 500, minY: 500, maxX: 600, maxY: 600 }, { minX: 50, minY: 50, maxX: 60, maxY: 60 }]) {
      expect(videoTouchesRect(turned, r)).toBe(bitmapTouchesRect(b, r));
    }
  });

  it('o elemento do vídeo é vazio e só a matriz, o ponto e a trava são dele', () => {
    const e = videoElement({ mediaId: 'media-1', width: 160, height: 120, name: 'vid' }, translation(1, 2), { locked: true, pivot: [3, 4] });
    expect(isVideo(e)).toBe(true);
    expect(e.elements).toEqual([]);
    expect(e.shape.edges).toEqual([]);
    expect(e.locked).toBe(true);
    expect(e.pivot).toEqual([3, 4]);
    expect(isVideo(bitmapElement(bmp))).toBe(false);
    expect(videoQuad(bitmapElement(bmp))).toBeNull();
  });

  it('videoOf acha só o item de vídeo', () => {
    const doc = videoDoc([item]);
    expect(videoOf(doc, 'media-1')).toBe(item);
    expect(videoOf(doc, 'media-9')).toBeUndefined();
    expect(documentHasVideo(doc)).toBe(true);
    expect(documentHasVideo({ ...doc, media: [bmp] })).toBe(false);
  });
});

describe('withoutVideos', () => {
  it('devolve o mesmo objeto sem vídeo e tira as instâncias do documento com vídeo', () => {
    const item = videoItem();
    const plain = videoDoc([], []);
    expect(withoutVideos(plain)).toBe(plain);
    const doc = videoDoc([item], [videoAt(item, translation(1, 1)), videoAt(item, translation(5, 5), 'dois')]);
    const out = withoutVideos(doc);
    expect(out).not.toBe(doc);
    expect(out.timelines[0]!.layers[0]!.keyframes[0]!.elements).toEqual([]);
    // O documento de entrada não é mutado.
    expect(doc.timelines[0]!.layers[0]!.keyframes[0]!.elements.length).toBe(2);
    expect(out.media).toBe(doc.media);
  });

  it('tira o vídeo de dentro de grupo', () => {
    const item = videoItem();
    const group = { kind: 'group' as const, shape: { edges: [] }, elements: [videoAt(item)] };
    const out = withoutVideos(videoDoc([item], [group]));
    expect(out.timelines[0]!.layers[0]!.keyframes[0]!.elements[0]!.elements).toEqual([]);
  });
});

describe('o vídeo embutido no SWF, no SVG e no HTML Canvas', () => {
  const item = videoItem();
  const group = { kind: 'group' as const, shape: { edges: [] }, elements: [videoAt(item, translation(3, 4))] };
  const withVideo = videoDoc([item], [videoAt(item, translation(10, 10)), group]);
  const withoutInstances = videoDoc([item], [{ ...group, elements: [] }]);

  it('o SWF, o SVG e o HTML Canvas saem iguais aos do documento sem as instâncias', () => {
    const opts = { includeHiddenLayers: false, player: 10 } as const;
    expect(buildSwfMovie(withVideo, opts)).toEqual(buildSwfMovie(withoutInstances, opts));
    expect(exportSvg(exportSource(withVideo, null, 0))).toBe(exportSvg(exportSource(withoutInstances, null, 0)));
    expect(buildHtmlMovie(withVideo)).toEqual(buildHtmlMovie(withoutInstances));
  });

  it('a caixa do conteúdo (Export Image) conta o vídeo pelos quatro cantos', () => {
    const only = videoDoc([item], [videoAt(item, translation(500, 500))]);
    expect(timelineContentBox(only.timelines[0]!, [], IMAGE_CONTENT_BOX)).toEqual({ minX: 500, minY: 500, maxX: 660, maxY: 620 });
  });
});
