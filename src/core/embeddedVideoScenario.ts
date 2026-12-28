// Montagem de documentos com vídeo embutido para os testes: uma stream sintética no formato que o arquivo guarda (cabeçalho, índice,
// quadros e bloco de som sem som) e o documento com o item na Library e a instância no primeiro keyframe.
import { translation, type Matrix } from './affine';
import { colorEffectOfStep } from './colorEffectScenario';
import { blankKeyframe, createDocument, createLayer, type Doc, type FrameElement, type Layer, type SymbolItem, type VideoItem } from './document';
import { videoElement } from './embeddedVideo';
import { emptyShape, ovalShape, rectangleShape } from './shape';
import { resolveInstances } from './symbol';

/** Uma stream de vídeo válida: `codec` do FLV, `frames` entradas no índice e `dataBytes` de quadros. */
export function syntheticVideoStream(width: number, height: number, frames = 3, codec = 2, fps = 12, dataBytes = 16): Uint8Array {
  const header = 76;
  const total = header + frames * 17 + 4 + dataBytes + 13 + 1 + 4;
  const out = new Uint8Array(total);
  const v = new DataView(out.buffer);
  out[0] = 3;
  out[1] = codec;
  v.setFloat64(5, fps, true);
  v.setUint32(29, width, true);
  v.setUint32(33, height, true);
  v.setFloat64(37, (frames - 1) / fps, true);
  for (let i = 0; i < frames; i++) {
    const at = header + i * 17;
    v.setUint32(at, i * 4, true);
    v.setUint32(at + 4, 4, true);
    v.setUint32(at + 8, 1, true);
    v.setUint32(at + 12, i === 0 ? 5 : 4, true);
    out[at + 16] = i === frames - 1 ? 0 : 1;
  }
  v.setUint32(header + frames * 17, dataBytes, true);
  for (let i = 0; i < dataBytes; i++) out[header + frames * 17 + 4 + i] = (i * 7 + 1) & 255;
  return out;
}

export function videoItem(id = 'media-1', name = 'clip.flv', stream: Uint8Array = syntheticVideoStream(160, 120), extra: Partial<VideoItem> = {}): VideoItem {
  return { kind: 'video', id, name, stream, ...extra };
}

/** Documento com `items` na Library e `elements` no primeiro keyframe da primeira camada. */
export function videoDoc(items: readonly VideoItem[], elements: readonly FrameElement[] = []): Doc {
  const d = createDocument('v.nfl');
  const timelines = d.timelines.map((t, i) =>
    i === 0 ? { ...t, layers: t.layers.map((l, li) => (li === 0 ? { ...l, keyframes: [{ ...l.keyframes[0]!, elements: [...elements] }] } : l)) } : t,
  );
  return { ...d, timelines, media: [...items] };
}

/** A instância de vídeo do item na posição dada. */
export function videoAt(item: VideoItem, matrix?: Matrix, name?: string): FrameElement {
  const info = new DataView(item.stream.buffer, item.stream.byteOffset, item.stream.byteLength);
  const width = item.stream.length >= 76 ? info.getUint32(29, true) : 1;
  const height = item.stream.length >= 76 ? info.getUint32(33, true) : 1;
  return videoElement({ mediaId: item.id, width, height, ...(name ? { name } : {}) }, matrix);
}

/** Uma cena descrita como o original a listou: camadas, keyframes e elementos (stage-map das amostras do palco). */
export interface StageSceneElement {
  readonly type: string;
  readonly box: readonly number[];
  readonly matrix?: readonly number[];
  readonly instanceType?: string;
  readonly item?: string | null;
  readonly symbolType?: string;
  readonly loop?: string | null;
  readonly firstFrame?: number | null;
  readonly isGroup?: boolean;
}
export interface StageScene {
  readonly fps: number;
  readonly size: readonly number[];
  readonly frameCount: number;
  readonly colorEffect?: readonly unknown[];
  readonly layers: readonly {
    readonly name: string;
    readonly type: string;
    readonly keyframes: readonly { readonly frame: number; readonly duration: number; readonly elements: readonly StageSceneElement[] }[];
  }[];
}

const SYMBOL_ID = 'sym-1';
const GREEN = { color: '#00aa00' }; // doc-color
const BLACK = { color: '#000000', thickness: 1 }; // doc-color

const matrixOf = (m: readonly number[]): Matrix => ({ a: m[0]!, b: m[1]!, c: m[2]!, d: m[3]!, tx: m[4]!, ty: m[5]! });

/** O símbolo das cenas: o vídeo na origem por 24 quadros, ou (com a matriz do meio) 3 quadros vazios e dois keyframes de 24 com ele. */
function sceneSymbol(video: FrameElement, mid: boolean): SymbolItem {
  const key = (start: number, duration: number, elements: FrameElement[]) => ({ ...blankKeyframe(start), duration, elements });
  const keyframes = mid ? [key(0, 3, []), key(3, 24, [video]), key(27, 24, [video])] : [key(0, 24, [video])];
  return { id: SYMBOL_ID, name: 'Simbolo', symbolType: 'graphic', timeline: { name: 'Simbolo', layers: [{ ...createLayer(1), keyframes }] } };
}

/** O documento da cena; `streamOf` dá a stream de cada vídeo citado. */
export function videoSceneDoc(scene: StageScene, streamOf: (item: string) => Uint8Array): Doc {
  const items = new Map<string, VideoItem>();
  const itemOf = (name: string): VideoItem => {
    let item = items.get(name);
    if (!item) items.set(name, (item = videoItem(`media-${items.size + 1}`, name, streamOf(name))));
    return item;
  };
  let symbol: SymbolItem | undefined;
  const effect = colorEffectOfStep(scene.colorEffect);
  const mid = scene.frameCount === 45;

  const element = (e: StageSceneElement, layerType: string): FrameElement => {
    const matrix = e.matrix ? matrixOf(e.matrix) : undefined;
    if (e.instanceType === 'embedded video') return videoAt(itemOf(e.item!), matrix);
    if (e.instanceType === 'symbol') {
      // O vídeo do símbolo é o da amostra de tela.
      symbol ??= sceneSymbol(videoAt(itemOf('screen.flv')), mid);
      const type = e.symbolType === 'movie clip' ? 'movieClip' : 'graphic';
      const loop = e.loop === 'play once' ? 'playOnce' : e.loop === 'single frame' ? 'singleFrame' : undefined;
      return {
        kind: 'group',
        shape: emptyShape(),
        elements: [],
        instance: {
          symbolId: SYMBOL_ID,
          type,
          ...(loop ? { loop } : {}),
          ...(e.firstFrame ? { firstFrame: e.firstFrame } : {}),
          ...(effect ? { colorEffect: effect } : {}),
        },
        ...(matrix ? { matrix } : {}),
      };
    }
    // O grupo com o vídeo: a posição do grupo é o centro dele, e o vídeo de 160 x 120 fica em volta.
    if (e.isGroup) return { kind: 'group', shape: emptyShape(), elements: [videoAt(itemOf('screen.flv'), translation(-80, -60))], matrix: matrix! };
    // A forma verde: o oval que corta o vídeo (camada Mask) ou o retângulo que o vídeo corta.
    const [left, top, width, height] = e.box as [number, number, number, number];
    const rect = { left, top, right: left + width, bottom: top + height };
    return {
      kind: 'group',
      shape: layerType === 'mask' ? ovalShape(rect, GREEN, null) : rectangleShape(rect, GREEN, BLACK),
      elements: [],
      drawingObject: true,
    } as FrameElement;
  };

  let mask = '';
  const layers = scene.layers.map((l, i): Layer => {
    const layer = createLayer(i + 1);
    if (l.type === 'mask') mask = layer.id;
    return {
      ...layer,
      name: l.name,
      layerType: l.type === 'mask' ? 'mask' : l.type === 'masked' ? 'masked' : 'normal',
      parentId: l.type === 'masked' ? mask : null,
      keyframes: l.keyframes.map((k) => ({ ...blankKeyframe(k.frame - 1), duration: k.duration, elements: k.elements.map((e) => element(e, l.type)) })),
    };
  });
  const d = createDocument('v.nfl');
  return resolveInstances({
    ...d,
    width: scene.size[0]!,
    height: scene.size[1]!,
    frameRate: scene.fps,
    timelines: [{ name: 'Scene 1', layers }],
    media: [...items.values()],
    ...(symbol ? { library: [symbol] } : {}),
  });
}
