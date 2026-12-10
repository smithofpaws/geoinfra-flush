// Export HTML Canvas: documentos montados no teste (e só nele): forma parada, Classic Tween de instância, Movie Clip de quatro quadros, Movie Clip dentro de Movie Clip, Button dentro de
// Movie Clip, campo Input e campo com link. Nada daqui entra no app.
import { IDENTITY, type Matrix } from '../affine';
import { blankKeyframe, createDocument, createLayer, type Doc, type FrameElement, type InstanceRef, type Keyframe, type Layer, type SymbolItem, type SymbolType, type Timeline } from '../document';
import { resolveInstances } from '../symbol';
import { emptyShape, rectangleShape, type Shape } from '../shape';
import { sampleField, sampleRun } from '../text/fixtures';
import type { TextField } from '../text/field';

export const rect = (left: number, top: number, right: number, bottom: number, color = '#ff0000', stroke: { color: string; thickness: number } | null = null): Shape =>
  rectangleShape({ left, top, right, bottom }, { color }, stroke);

/** Um keyframe de `duration` quadros a partir de `start`, com o desenho solto e os elementos. */
export const key = (start: number, duration: number, shape: Shape = emptyShape(), elements: FrameElement[] = [], over: Partial<Keyframe> = {}): Keyframe => ({ ...blankKeyframe(start, duration), shape, elements, ...over });

/** Uma camada comum com os keyframes dados. */
export const layer = (n: number, keyframes: Keyframe[], over: Partial<Layer> = {}): Layer => ({ ...createLayer(n), keyframes, ...over });

export const timeline = (name: string, ...layers: Layer[]): Timeline => ({ name, layers });

/** A instância de um símbolo (o conteúdo é posto por resolveInstances). */
export const instance = (symbolId: string, type: SymbolType, matrix?: Matrix, ref: Partial<InstanceRef> = {}): FrameElement => ({
  kind: 'group',
  shape: emptyShape(),
  elements: [],
  instance: { symbolId, type, ...ref },
  ...(matrix ? { matrix } : {}),
});

export const textElement = (field: TextField): FrameElement => ({ kind: 'group', shape: emptyShape(), elements: [], text: field });

export const symbol = (id: string, type: SymbolType, ...layers: Layer[]): SymbolItem => ({ id, name: id, symbolType: type, timeline: timeline(id, ...layers) });

export const at = (tx: number, ty = 0): Matrix => ({ ...IDENTITY, tx, ty });

/** O documento com as timelines e a Library dadas (550 × 400, 24 fps) e as instâncias resolvidas. */
export function documentOf(timelines: Timeline[], library: SymbolItem[] = []): Doc {
  return resolveInstances({ ...createDocument('teste'), timelines, ...(library.length ? { library } : {}) });
}

/** Uma camada, um keyframe de `frames` quadros com um retângulo vermelho com traço. */
export const stillDocument = (frames = 50): Doc => documentOf([timeline('Scene 1', layer(1, [key(0, frames, rect(10, 10, 60, 60, '#ff0000', { color: '#000000', thickness: 1 }))]))]);

/** Um símbolo Graphic (retângulo) e uma instância dele com Classic Tween de x = 0 a x = 100 em `frames` quadros. */
export function tweenDocument(frames = 10): Doc {
  const sym = symbol('sym-1', 'graphic', layer(1, [key(0, 1, rect(0, 0, 40, 40, '#00aa00', { color: '#000000', thickness: 2 }))]));
  const root = layer(1, [
    key(0, frames, emptyShape(), [instance('sym-1', 'graphic', at(0, 20))], { tween: 'classic' }),
    key(frames, 1, emptyShape(), [instance('sym-1', 'graphic', at(100, 20))]),
  ]);
  return documentOf([timeline('Scene 1', root)], [sym]);
}

/** Um Movie Clip de quatro quadros (um retângulo de cor diferente em cada um) numa cena de `frames` quadros. */
export function clipDocument(frames = 8): Doc {
  const colors = ['#ff0000', '#00ff00', '#0000ff', '#ffff00'];
  const mc = symbol('mc-1', 'movieClip', layer(1, colors.map((c, i) => key(i, 1, rect(0, 0, 30, 30, c)))));
  return documentOf([timeline('Scene 1', layer(1, [key(0, frames, emptyShape(), [instance('mc-1', 'movieClip', at(50, 50))])]))], [mc]);
}

/** O Movie Clip externo (dois quadros) tem o interno (três quadros) no quadro 1; um Button dentro do externo no quadro 2; um Button com os quatro estados na cena. */
export function nestedDocument(frames = 6): Doc {
  const inner = symbol('mc-in', 'movieClip', layer(1, ['#ff0000', '#00ff00', '#0000ff'].map((c, i) => key(i, 1, rect(0, 0, 10, 10, c)))));
  const button = symbol('btn-1', 'button', layer(1, ['#111111', '#222222', '#333333', '#444444'].map((c, i) => key(i, 1, rect(0, 0, 20, 20, c)))));
  const outer = symbol('mc-out', 'movieClip', layer(1, [key(0, 1, emptyShape(), [instance('mc-in', 'movieClip', at(5, 5))]), key(1, 1, emptyShape(), [instance('btn-1', 'button', at(10, 10))])]));
  const root = layer(1, [key(0, frames, emptyShape(), [instance('mc-out', 'movieClip', at(100, 100))])]);
  const own = layer(2, [key(0, frames, emptyShape(), [instance('btn-1', 'button', at(300, 100))])]);
  return documentOf([timeline('Scene 1', root, own)], [inner, button, outer]);
}

/** Um campo Input e um com link (um trecho com url) numa cena de um quadro. */
export function textDocument(): Doc {
  const input = sampleField({ textType: 'input' });
  const link = sampleField({ runs: [sampleRun({ characters: 'link', url: 'https://example.com/' })] });
  return documentOf([timeline('Scene 1', layer(1, [key(0, 1, emptyShape(), [textElement(input), textElement(link)])]))]);
}
