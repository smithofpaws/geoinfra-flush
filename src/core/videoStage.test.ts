// O vídeo embutido nas regras que o desenho atravessa: a posição no keyframe, o efeito de cor, o esmaecido, a caixa do conteúdo e os pedidos das exportações.
import { describe, expect, it } from 'vitest';
import { translation } from './affine';
import type { FrameElement, Keyframe } from './document';
import { videoDoc, videoAt, videoItem, syntheticVideoStream } from './embeddedVideoScenario';
import { videoElement, videosLeftOut, videoLeftOutLines } from './embeddedVideo';
import { applyColorEffects, colorTransformOf, composeColorTransforms, type ColorEffect } from './colorEffect';
import { placedElement, maskingClip } from './group';
import { emptyShape } from './shape';
import { fadeContent } from './editInPlace';
import { exportFrameOf, exportSource, IMAGE_CONTENT_BOX, timelineContentBox } from './exportImage';
import { jobVideosLeftOut, movieVideoWants, sourceVideoWants, type ExportJob } from './exportJob';
import { loopKeyframe, NO_SYMBOLS, stageShownDoc } from './looping';
import { screensDocument } from './screensScenario';
import { slideExportFrame, slideShowPlan, slideSource } from './slideshow';
import { swfOutputLines } from './swfExport';
import { FACTORY_GIF_OPTIONS } from './exportDialog';
import { exportGif, gifMovieOf } from './gifExport';
import { exportFrameVideoWants, videoFrameBytes } from './videoFrames';

const item = videoItem('media-1', 'a.flv', syntheticVideoStream(160, 120, 30, 2, 12, 240));
const element = videoAt(item, translation(10, 10));
const keyframe = (start: number, duration: number, elements: FrameElement[]): Keyframe => ({ ...videoDoc([item]).timelines[0]!.layers[0]!.keyframes[0]!, start, duration, elements });
const long = () => {
  const d = videoDoc([item], [element]);
  const t = d.timelines[0]!;
  return { ...d, timelines: [{ ...t, layers: [{ ...t.layers[0]!, keyframes: [keyframe(0, 10, [element]), keyframe(10, 20, [element])] }, ...t.layers.slice(1)] }] };
};
const atOf = (elements: readonly FrameElement[]): number => elements[0]!.video!.at ?? 0;

describe('o vídeo embutido no quadro mostrado', () => {
  it('cada keyframe recomeça o vídeo, um quadro do vídeo por quadro do documento', () => {
    const d = long();
    const frames = [0, 5, 9, 10, 13].map((f) => exportFrameVideoWants(exportFrameOf(exportSource(d, null, f)), d.media!)[0]!.frame);
    expect(frames).toEqual([0, 5, 9, 0, 3]);
  });

  it('o quadro 1 devolve o mesmo keyframe, e o mesmo quadro devolve o mesmo elemento', () => {
    const k = keyframe(0, 10, [element]);
    expect(loopKeyframe(k, 0, NO_SYMBOLS)).toBe(k);
    expect(loopKeyframe(k, 4, NO_SYMBOLS).elements[0]).toBe(loopKeyframe(k, 4, NO_SYMBOLS).elements[0]);
  });

  it('o grupo passa a posição ao vídeo de dentro', () => {
    const group = { kind: 'group' as const, shape: { edges: [] }, elements: [element] } as unknown as FrameElement;
    const out = loopKeyframe(keyframe(0, 10, [group]), 6, NO_SYMBOLS).elements[0]!;
    expect(atOf(out.elements)).toBe(6);
  });

  it('o vídeo de cada keyframe do intervalo mostra o quadro mais perto do cursor', () => {
    const d = long();
    const shown = stageShownDoc(d, 14, { range: { start: 2, end: 20 } });
    const [first, second] = shown.timelines[0]!.layers[0]!.keyframes;
    expect([atOf(first!.elements), atOf(second!.elements)]).toEqual([9, 4]);
  });

  it('a caixa do conteúdo conta o vídeo pelos quatro cantos', () => {
    const d = videoDoc([item], [element]);
    expect(timelineContentBox(d.timelines[0]!, [], IMAGE_CONTENT_BOX)).toEqual({ minX: 10, minY: 10, maxX: 170, maxY: 130 });
  });

  it('o vídeo de fora do símbolo aberto fica esmaecido', () => {
    const faded = fadeContent({ shape: { edges: [] }, elements: [element] });
    expect(faded.elements[0]!.video!.recolor?.faded).toBe(true);
  });
});

describe('os pedidos de quadros das exportações', () => {
  it('o pedido de um quadro do filme leva o quadro e os seguintes, sem passar do fim', () => {
    const d = long();
    const got = movieVideoWants(d, null, 8, 30, 3);
    expect(got.wants.map((w) => w.frame)).toEqual([8, 9, 0, 1]);
    expect(got.now).toBe(1);
    expect(movieVideoWants(d, null, 29, 30, 3).wants).toHaveLength(1);
    expect(movieVideoWants(videoDoc([]), null, 0, 1, 3)).toEqual({ wants: [], now: 0 });
  });

  it('o pedido do filme leva sempre o quadro inteiro e só adianta o que cabe', () => {
    const d = long();
    const bytes = videoFrameBytes(item.stream);
    expect(movieVideoWants(d, null, 0, 30, 3, 0).wants.map((w) => w.frame)).toEqual([0]);
    expect(movieVideoWants(d, null, 0, 30, 3, bytes * 3).wants.map((w) => w.frame)).toEqual([0, 1, 2]);
  });

  it('a imagem pede os quadros do quadro da fonte', () => {
    expect(sourceVideoWants(exportSource(long(), null, 12)).map((w) => w.frame)).toEqual([2]);
  });

  it('o vídeo que ficou de fora sai numa linha só por exportação; sem vídeo na cena não há linha', () => {
    const d = videoDoc([item], [element, videoAt(item, translation(1, 1))]);
    expect(videosLeftOut(d, 'swf')).toBe(1);
    expect(swfOutputLines('a.swf', { videoLeftOut: 1 })).toEqual(videoLeftOutLines('a.swf', 1));
    expect(videosLeftOut(videoDoc([item]), 'html')).toBe(0);
    expect(swfOutputLines('a.swf', {})).toEqual([]);
  });
});

describe('os quadros de vídeo antes de cada desenho da exportação', () => {
  it('no GIF, prepare vem depois do gate e antes do desenho; sem prepare, os bytes são os mesmos', async () => {
    const d = long();
    const movie = gifMovieOf(d, FACTORY_GIF_OPTIONS, null);
    const run = async (prepare: boolean) => {
      const calls: string[] = [];
      const result = await exportGif(movie, {
        render: (k) => (calls.push(`render ${k}`), { width: movie.plan.width, height: movie.plan.height, data: new Uint8Array(movie.plan.width * movie.plan.height * 4).fill(255) }),
        gate: () => (calls.push('gate'), 'go'),
        ...(prepare ? { prepare: (k: number) => void calls.push(`prepare ${k}`) } : {}),
        progress: () => {},
      });
      return { calls, bytes: result.bytes };
    };
    const [without, withIt] = [await run(false), await run(true)];
    expect(withIt.bytes).toEqual(without.bytes);
    expect(withIt.calls.filter((c) => !c.startsWith('prepare'))).toEqual(without.calls);
    expect(withIt.calls.slice(0, 3)).toEqual(['gate', 'prepare 0', 'render 0']);
  });
});

describe('o vídeo num slide de apresentação', () => {
  it('a fonte do slide leva a mídia: o quadro é pedido e desenhado nas exportações de imagem', () => {
    const base = screensDocument(2);
    const t = base.timelines[0]!;
    const layers = t.layers.map((l) => ({ ...l, keyframes: [{ ...l.keyframes[0]!, elements: [videoAt(item)] }] }));
    const doc = { ...base, media: [item], timelines: [{ ...t, layers }] };
    const source = slideSource(doc, 'screen-2', 0)!;
    expect(source.media).toBe(doc.media);
    expect(sourceVideoWants(source)).toEqual([{ mediaId: item.id, frame: 0 }]);
    for (const part of source.slide!) expect(exportFrameOf(part.source).media).toBe(doc.media);
    // O filme (GIF, MP4, WebM) monta as telas por slideExportFrame.
    for (const part of slideExportFrame(doc, slideShowPlan(doc)!, 0, 0).screens) expect(part.frame.media).toBe(doc.media);
  });
});

const other = videoItem('media-2', 'b.flv', syntheticVideoStream(20, 20));
type Layers = ReturnType<typeof videoDoc>['timelines'][number]['layers'];
const layerOf = (elements: FrameElement[], patch: object = {}): Layers[number] => {
  const base = videoDoc([item]).timelines[0]!.layers[0]!;
  return { ...base, ...patch, keyframes: [{ ...base.keyframes[0]!, elements }] };
};
const docWith = (layers: Layers) => {
  const d = videoDoc([item, other]);
  return { ...d, timelines: [{ ...d.timelines[0]!, layers }] };
};
const svgJob = (doc: ReturnType<typeof videoDoc>): ExportJob => ({ kind: 'image', doc, source: exportSource(doc, null, 0), request: { format: 'svg' } as never });
const groupOf = (elements: FrameElement[], patch: object = {}): FrameElement => ({ kind: 'group', shape: emptyShape(), elements, ...patch }) as FrameElement;
// Os elementos do grupo `masking` são o conteúdo de cada camada; o último é o da Mask.
const masking = (mask: FrameElement, ...under: FrameElement[]) => groupOf([...under, groupOf([mask])], { masking: true });

describe('o aviso dos formatos sem vídeo', () => {
  it('o aviso do SVG conta só os vídeos do quadro: nada com ele em outro quadro, em camada escondida, em guia ou só como máscara', () => {
    const later = docWith([{ ...layerOf([]), keyframes: [keyframe(0, 1, []), keyframe(1, 1, [element])] }]);
    expect(jobVideosLeftOut(svgJob(later))).toBe(0);
    expect(jobVideosLeftOut(svgJob(docWith([layerOf([element], { visible: false })])))).toBe(0);
    expect(jobVideosLeftOut(svgJob(docWith([layerOf([element], { layerType: 'guide' })])))).toBe(0);
    const mask = layerOf([element], { id: 'M', layerType: 'mask', locked: true });
    const under = layerOf([], { id: 'A', layerType: 'masked', parentId: 'M', locked: true });
    expect(jobVideosLeftOut(svgJob(docWith([mask, under])))).toBe(0);
    expect(jobVideosLeftOut(svgJob(docWith([layerOf([masking(element)])])))).toBe(0);
    expect(jobVideosLeftOut(svgJob(docWith([layerOf([element])])))).toBe(1);
  });

  it('conta uma vez o vídeo repetido, dentro de grupo, de símbolo e de slide', () => {
    const second = videoAt(other);
    const d = docWith([layerOf([element, groupOf([videoAt(item), second]), groupOf([second], { instance: { symbolId: 's', type: 'graphic' } })])]);
    expect(jobVideosLeftOut(svgJob(d))).toBe(2);
    const base = screensDocument(2);
    const t = base.timelines[0]!;
    const screens = { ...base, media: [item], timelines: [{ ...t, layers: t.layers.map((l) => ({ ...l, keyframes: [{ ...l.keyframes[0]!, elements: [videoAt(item)] }] })) }] };
    const source = slideSource(screens, 'screen-2', 0)!;
    expect(jobVideosLeftOut({ kind: 'image', doc: screens, source, request: { format: 'svg' } as never })).toBe(1);
  });

  it('SWF e HTML Canvas continuam contando os do documento', () => {
    const d = docWith([layerOf([element], { visible: false })]);
    expect(jobVideosLeftOut({ kind: 'html', doc: d, options: {} as never, player: '' })).toBe(1);
    expect(jobVideosLeftOut({ kind: 'swf', doc: d, settings: {} as never, deviceFaces: false })).toBe(1);
    expect(jobVideosLeftOut({ kind: 'gif', doc: d, options: FACTORY_GIF_OPTIONS })).toBe(0);
    expect(jobVideosLeftOut({ kind: 'image', doc: d, source: exportSource(d, null, 0), request: { format: 'dxf' } as never })).toBe(0);
  });
});

describe('o vídeo como máscara e com efeito de cor', () => {
  const boxOf = (clip: ReturnType<typeof maskingClip>) => {
    const points = clip!.parts.flatMap((part) => ('edges' in part ? part.edges.flatMap((e) => [e.seg.a, e.seg.b]) : []));
    return [Math.min(...points.map((p) => p[0])), Math.min(...points.map((p) => p[1])), Math.max(...points.map((p) => p[0])), Math.max(...points.map((p) => p[1]))];
  };

  it('o vídeo na camada Mask corta a mascarada pelo retângulo dele levado pela matriz, e não é pintado', () => {
    const mask = layerOf([element], { id: 'M', layerType: 'mask', locked: true });
    const under = layerOf([], { id: 'A', layerType: 'masked', parentId: 'M', locked: true });
    const frame = exportFrameOf(exportSource(docWith([mask, under]), null, 0));
    expect(boxOf(frame.clips.get(0)!)).toEqual([10, 10, 170, 130]);
    expect(frame.layers[0]).toBeNull();
  });

  it('o vídeo como máscara dentro de grupo e de símbolo corta igual', () => {
    for (const g of [masking(element), masking(groupOf([element])), masking(groupOf([element], { instance: { symbolId: 's', type: 'graphic' } }))]) {
      expect(boxOf(maskingClip(placedElement(g) as never))).toEqual([10, 10, 170, 130]);
    }
  });

  it('o efeito de cor da instância chega ao vídeo de dentro, composto com o de fora, e o documento não muda', () => {
    const tint: ColorEffect = { style: 'tint', color: '#ff0000', percent: 50 };
    const alpha: ColorEffect = { style: 'alpha', alpha: 40 };
    const video = videoElement({ mediaId: item.id, width: 160, height: 120 });
    const inner = groupOf([video], { instance: { symbolId: 'b', type: 'graphic', colorEffect: alpha } });
    const outer = groupOf([inner], { instance: { symbolId: 'a', type: 'graphic', colorEffect: tint } });
    const [applied] = applyColorEffects([outer]);
    const got = applied!.elements[0]!.elements[0]!.video!.recolor!.transform;
    expect(got).toEqual(composeColorTransforms(colorTransformOf(tint), colorTransformOf(alpha)));
    expect(video.video!.recolor).toBeUndefined();
  });
});
