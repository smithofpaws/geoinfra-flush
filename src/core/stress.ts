// O documento de estresse e o que as medidas do core chamam. Tudo determinístico (mulberry32 por semente, nunca Math.random), tudo pelas funções do
// core: toda forma solta entra por mergeShapes, símbolos e Drawing Objects pelas funções deles. Nada aqui muda o que o Flush faz nem o que ele desenha.
import { compose, rotateAbout, scaleAbout, translation, type Matrix } from './affine';
import { STRESS_LIMITS, stressTweenEnd, type StressParams } from './bench';
import { blankKeyframe, createDocument, createLayer, FACTORY_DOCUMENT_DEFAULTS, frameContentAt, isInterpolatedFrame, keyframeAt, setFrameContent, timelineFrameCount, type Doc, type FrameContent, type FrameElement, type Keyframe, type Layer, type Timeline } from './document';
import { addDrawingObject } from './drawingObject';
import { shapeFromDrag } from './drawingTools';
import { brushStroke, brushSweep } from './brush';
import { BRUSH_SIZES } from './freehand';
import { paintBucket } from './paint';
import { commitSelection, deleteSelection, lift, partsAt } from './selection';
import type { Point } from './geometry';
import type { Gradient } from './gradient';
import { guideLayerOf } from './guidePath';
import { stageShownDoc } from './looping';
import { isTweenFrame, shownFrameAt, tweenFrameShape } from './shapeTween';
import { createEmptySymbol, resolveInstances } from './symbol';
import { defaultFilter, type Filter } from './filters';
import { emptyShape, fillAt, gradientFill, mergeShapes, rectangleShape, shapeBounds, translateShape, type Fill, type Shape, type Stroke } from './shape';
import { newTextFieldWithText, TEXT_TOOL_FACTORY } from './text/textTool';
import type { FontEnvironment } from './text/fonts';

/** mulberry32: [0, 1) determinístico. O gerador e os caminhos só sorteiam por aqui (nunca Math.random). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Sem fontes instaladas: o texto do documento de estresse usa a fonte de dispositivo `_sans`, igual no Windows e no Linux. */
export const STRESS_FONTS: FontEnvironment = { catalog: [], files: new Map(), mapping: [], defaultFont: '_sans' };

const hex2 = (n: number): string => Math.round(n).toString(16).padStart(2, '0');

/** A fatia de quadros de cada keyframe das camadas de conteúdo. */
const keyframeStep = (frames: number): number => Math.max(5, Math.ceil(frames / 4));

type Role = 'shapeTween' | 'classic' | 'content' | 'elements' | 'text';
/** O padrão de 8 camadas depois das fixas: os dois tweens primeiro (valem até com poucas camadas), conteúdo entre os especiais. */
const CYCLE: readonly Role[] = ['shapeTween', 'classic', 'content', 'elements', 'content', 'text', 'content', 'content'];

interface Paint {
  rand: () => number;
  width: number;
  height: number;
}

const between = (p: Paint, lo: number, hi: number): number => lo + p.rand() * (hi - lo);
const intBetween = (p: Paint, lo: number, hi: number): number => Math.floor(between(p, lo, hi + 1));
const color = (p: Paint): string => `#${hex2(between(p, 20, 235))}${hex2(between(p, 20, 235))}${hex2(between(p, 20, 235))}`;

function gradientOf(p: Paint, kind: 'linear' | 'radial'): Gradient {
  return { kind, stops: [{ color: color(p), position: 0 }, { color: color(p), position: 255 }], overflow: 'extend', linearRGB: false, matrix: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 } };
}

const solid = (p: Paint): Fill => ({ color: color(p) });
const outline = (p: Paint): Stroke => ({ color: color(p), thickness: intBetween(p, 1, 4) });

/** Uma forma solta sorteada (retângulo com traço, oval com gradiente ou curva de pincelada), numa caixa de `size` px em volta de um ponto do palco. */
function randomShape(p: Paint, size: [number, number]): Shape {
  const w = between(p, size[0], size[1]);
  const h = between(p, size[0], size[1]);
  const x = between(p, 8, Math.max(9, p.width - w - 8));
  const y = between(p, 8, Math.max(9, p.height - h - 8));
  const kind = p.rand();
  if (kind < 0.4) return shapeFromDrag('rectangle', [x, y], [x + w, y + h], false, { fill: solid(p), stroke: outline(p) }) ?? emptyShape();
  if (kind < 0.7) {
    const fill = gradientFill(gradientOf(p, p.rand() < 0.5 ? 'linear' : 'radial'));
    return shapeFromDrag('oval', [x, y], [x + w, y + h], false, { fill, stroke: p.rand() < 0.5 ? outline(p) : null }) ?? emptyShape();
  }
  // Curva: um passeio curto de 6 pontos, varrido pela ponta redonda do Brush (as arestas saem em quadráticas).
  const path: Point[] = [];
  let at: Point = [x + w / 2, y + h / 2];
  for (let i = 0; i < 6; i++) {
    path.push(at);
    at = [Math.min(p.width - 4, Math.max(4, at[0] + between(p, -28, 28))), Math.min(p.height - 4, Math.max(4, at[1] + between(p, -28, 28)))];
  }
  return brushSweep(path, { shape: 'round', size: intBetween(p, 8, 16) }, 50, solid(p), 1) ?? emptyShape();
}

/** `count` formas sorteadas, fundidas em ordem sobre `base` (sobrepostas de propósito: a fusão do original corta umas nas outras). */
function drawn(p: Paint, base: Shape, count: number, size: [number, number] = [40, 140]): Shape {
  let shape = base;
  for (let i = 0; i < count; i++) shape = mergeShapes(shape, randomShape(p, size));
  return shape;
}

const quantizedMatrix = (m: Matrix): Matrix => ({ a: Math.round(m.a * 1000) / 1000, b: Math.round(m.b * 1000) / 1000, c: Math.round(m.c * 1000) / 1000, d: Math.round(m.d * 1000) / 1000, tx: Math.round(m.tx * 20) / 20, ty: Math.round(m.ty * 20) / 20 });

function instanceOf(symbolId: string, matrix: Matrix | null): FrameElement {
  return { kind: 'group', shape: emptyShape(), elements: [], instance: { symbolId, type: 'graphic' }, ...(matrix ? { matrix: quantizedMatrix(matrix) } : {}), pivot: [0, 0] };
}

function textOf(p: Paint, label: string): FrameElement {
  const start: Point = [Math.round(between(p, 10, p.width - 200)), Math.round(between(p, 30, p.height - 20))];
  return newTextFieldWithText({ ...TEXT_TOOL_FACTORY, face: '_sans', size: 14 }, color(p), STRESS_FONTS, start, label);
}

/** Reparte `total` entre os pesos pelo método dos maiores restos; cada vaga leva ao menos `min`. */
function split(total: number, weights: readonly number[], min: number): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum === 0) return weights.map(() => min);
  const exact = weights.map((w) => (total * w) / sum);
  const base = exact.map((e) => Math.floor(e));
  let left = total - base.reduce((a, b) => a + b, 0);
  const order = exact.map((e, i) => [e - Math.floor(e), i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let k = 0; left > 0 && k < order.length; k++, left--) base[order[k]![1]]!++;
  return base.map((n) => Math.max(min, n));
}

function checkParams(p: StressParams): void {
  for (const key of ['layers', 'shapes', 'frames', 'seed'] as const) {
    const [lo, hi] = STRESS_LIMITS[key];
    if (!Number.isInteger(p[key]) || p[key] < lo || p[key] > hi) throw new Error(`stressDocument: ${key} fora da faixa ${lo}..${hi} (veio ${String(p[key])})`);
  }
}

const withKeyframes = (index: number, over: Partial<Layer>, keyframes: Keyframe[]): Layer => ({ ...createLayer(index), ...over, keyframes });

/** Quadros-chave a cada `step`, o último indo até o fim. */
function keyframeStarts(frames: number, step: number): number[] {
  const starts: number[] = [];
  for (let s = 0; s < frames; s += step) starts.push(s);
  return starts;
}

const spanKeyframes = (starts: readonly number[], frames: number, make: (i: number) => Pick<Keyframe, 'shape' | 'elements'> & Partial<Keyframe>): Keyframe[] =>
  starts.map((start, i) => ({ start, duration: (starts[i + 1] ?? frames) - start, tween: 'none', ...make(i) }));

/**
 * O documento de estresse. Mesmos parâmetros → o mesmo documento (e o mesmo serializeDocument, byte a byte). Sem `now` (nenhum `modified`),
 * ids da Library por nextSymbolId, textos com STRESS_FONTS. Toda forma solta entra pela fusão do original (mergeShapes); nada de aresta montada à mão.
 * Composição, de baixo para cima (camada índice 0 = a de cima, como a Timeline):
 *  - "Fundo": um keyframe do quadro 1 ao fim, retângulo do palco inteiro, sólido, sem traço (todo clique do palco acerta desenho);
 *  - camadas "Formas N": keyframes a cada max(5, ⌈frames / 4⌉) quadros, cada um com a sua parte das `shapes` formas soltas sorteadas e sobrepostas;
 *  - a cada 8 camadas depois das fixas: uma de Shape Tween, uma de Classic Tween (instância de um Graphic da Library), uma de elementos (Drawing Objects,
 *    grupos, instâncias e texto) e uma de texto, com 4 de conteúdo entre elas;
 *  - com layers ≥ 8: uma pasta com duas camadas dentro e uma camada Mask sobre uma mascarada;
 *  - a de cima, "Desenho": um keyframe do quadro 1 ao fim, sem tween, com formas soltas: é onde o Brush e o Pencil do roteiro fundem.
 * A Library tem max(2, ⌈layers / 4⌉) Graphics com formas próprias. Todas as camadas vão até `frames`. Parâmetros fora de STRESS_LIMITS: erro.
 *
 * Os tweens ficam entre o quadro 1 e `stressTweenEnd(frames)` (0-based), o quadro de chegada: é onde o meio dos tweens cai (`stressMidFrame`).
 */
export function stressDocument(params: StressParams): Doc {
  checkParams(params);
  const { layers: layerTotal, shapes, frames, seed } = params;
  const base = createDocument(`estresse-${layerTotal}-${shapes}-${frames}-${seed}`, FACTORY_DOCUMENT_DEFAULTS);
  const paint: Paint = { rand: seededRandom(seed), width: base.width, height: base.height };

  // Library: Graphics com formas próprias (a camada da Timeline do símbolo recebe a forma pelo mergeShapes).
  const symbolCount = Math.max(2, Math.ceil(layerTotal / 4));
  let doc = base;
  const symbolIds: string[] = [];
  for (let s = 0; s < symbolCount; s++) {
    const made = createEmptySymbol(doc, { name: `Grafico ${s + 1}`, type: 'graphic' });
    const item = made.doc.library!.find((i) => i.id === made.symbolId)!;
    const shape = drawn({ ...paint, width: 120, height: 120 }, emptyShape(), 3, [30, 80]);
    const layer = item.timeline.layers[0]!;
    const timeline: Timeline = { ...item.timeline, layers: [{ ...layer, keyframes: [{ ...layer.keyframes[0]!, shape }] }] };
    doc = { ...made.doc, library: made.doc.library!.map((i) => (i === item ? { ...item, timeline } : i)) };
    symbolIds.push(made.symbolId);
  }

  // O plano das camadas, de cima para baixo.
  const withFolder = layerTotal >= 8;
  const fixed = 2 + (withFolder ? 5 : 0);
  const roles: Role[] = Array.from({ length: layerTotal - fixed }, (_, i) => CYCLE[i % CYCLE.length]!);
  const step = keyframeStep(frames);
  const starts = keyframeStarts(frames, step);
  const tweenEnd = stressTweenEnd(frames);

  // As formas soltas repartidas por vaga (um keyframe de camada de conteúdo, mascarada e de dentro da pasta; o Desenho pesa o de duas camadas). A soma é `shapes`
  // (mais as 2 + 2 de cada Shape Tween): com poucas formas, vários keyframes ficam em branco.
  const contentSlots = roles.filter((r) => r === 'content').length + (withFolder ? 3 : 0);
  const slotWeights = [...Array.from({ length: contentSlots * starts.length }, () => 1), ...Array.from({ length: 1 }, () => starts.length * 2)];
  const slotShapes = split(shapes, slotWeights, 0);
  let slot = 0;
  const nextShapes = () => slotShapes[slot++]!;
  const desenhoShapes = slotShapes[slotShapes.length - 1]!;

  // Os elementos (Drawing Objects, grupos, instâncias e texto) das camadas de elementos: 0,8 por forma, menos o que as camadas de Classic Tween e de texto já levam.
  const elementLayers = roles.filter((r) => r === 'elements').length;
  const classicLayers = roles.filter((r) => r === 'classic').length;
  const textLayers = roles.filter((r) => r === 'text').length;
  const elementTarget = Math.round(shapes * 0.8) - classicLayers * 2 - textLayers * 2;
  const perElementKeyframe = elementLayers > 0 ? Math.max(1, Math.round(elementTarget / (elementLayers * starts.length))) : 0;

  const contentLayer = (index: number, name: string, over: Partial<Layer> = {}): Layer =>
    withKeyframes(index, { name, ...over }, spanKeyframes(starts, frames, () => ({ shape: drawn(paint, emptyShape(), nextShapes()), elements: [] })));

  const out: Layer[] = [];
  const add = (make: (index: number) => Layer): Layer => {
    const layer = make(out.length + 1);
    out.push(layer);
    return layer;
  };

  add((i) => withKeyframes(i, { name: 'Desenho' }, [{ ...blankKeyframe(0, frames), shape: drawn(paint, emptyShape(), desenhoShapes) }]));

  if (withFolder) {
    const folder = add((i) => ({ ...createLayer(i), name: 'Pasta', layerType: 'folder', keyframes: [], folderSpan: frames }));
    add((i) => contentLayer(i, 'Formas na pasta 1', { parentId: folder.id }));
    add((i) => contentLayer(i, 'Formas na pasta 2', { parentId: folder.id }));
    const mask = add((i) => withKeyframes(i, { name: 'Mascara', layerType: 'mask' }, [{ ...blankKeyframe(0, frames), shape: mergeShapes(emptyShape(), shapeFromDrag('oval', [60, 40], [360, 280], false, { fill: solid(paint), stroke: null }) ?? emptyShape()) }]));
    add((i) => contentLayer(i, 'Mascarada', { layerType: 'masked', parentId: mask.id }));
  }

  const counts = { shapeTween: 0, classic: 0, content: 0, elements: 0, text: 0 };
  for (const role of roles) {
    const n = ++counts[role];
    if (role === 'content') add((i) => contentLayer(i, `Formas ${n}`));
    else if (role === 'shapeTween') {
      // Duas formas separadas por quadro-chave (uma em cada metade do palco), para o tween parear sem cortes; a de chegada é outra cena.
      const keyframeShapes = (): Shape => {
        let shape = emptyShape();
        for (let k = 0; k < 2; k++) {
          const half = { ...paint, width: paint.width / 2 - 20, height: paint.height - 20 };
          const piece = randomShape(half, [40, 120]);
          shape = mergeShapes(shape, k === 0 ? piece : translateShape(piece, paint.width / 2, 0));
        }
        return shape;
      };
      const from = keyframeShapes();
      const to = keyframeShapes();
      add((i) => withKeyframes(i, { name: `Shape Tween ${n}` }, [{ start: 0, duration: tweenEnd, tween: 'shape', shape: from, elements: [] }, { start: tweenEnd, duration: frames - tweenEnd, tween: 'none', shape: to, elements: [] }]));
    } else if (role === 'classic') {
      const id = symbolIds[(n - 1) % symbolIds.length]!;
      const there = compose(translation(between(paint, 300, 420), between(paint, 120, 240)), compose(scaleAbout([0, 0], 1.5, 1.5), rotateAbout([0, 0], 35)));
      add((i) =>
        withKeyframes(i, { name: `Classic Tween ${n}` }, [
          { start: 0, duration: tweenEnd, tween: 'classic', shape: emptyShape(), elements: [instanceOf(id, translation(between(paint, 20, 120), between(paint, 20, 120)))] },
          { start: tweenEnd, duration: frames - tweenEnd, tween: 'none', shape: emptyShape(), elements: [instanceOf(id, there)] },
        ]),
      );
    } else if (role === 'elements') {
      add((i) =>
        withKeyframes(i, { name: `Elementos ${n}` }, spanKeyframes(starts, frames, () => {
          let content: FrameContent = { shape: emptyShape(), elements: [] };
          for (let k = 0; k < perElementKeyframe; k++) {
            const kind = k % 4;
            if (kind === 0 || kind === 3) {
              // Drawing Object: não funde com nada, fica no próprio elemento.
              content = addDrawingObject(content, randomShape(paint, [40, 110]))?.content ?? content;
            } else if (kind === 1) {
              // Grupo: formas fundidas entre si, dentro do grupo.
              content = { shape: content.shape, elements: [...content.elements, { kind: 'group', shape: drawn(paint, emptyShape(), 2, [30, 90]), elements: [] }] };
            } else {
              content = { shape: content.shape, elements: [...content.elements, instanceOf(symbolIds[k % symbolIds.length]!, translation(between(paint, 10, paint.width - 130), between(paint, 10, paint.height - 130)))] };
            }
          }
          if (perElementKeyframe >= 4) content = { shape: content.shape, elements: [...content.elements, textOf(paint, `Rotulo ${n}`)] };
          return { shape: content.shape, elements: [...content.elements] };
        })),
      );
    } else {
      add((i) => withKeyframes(i, { name: `Texto ${n}` }, [{ ...blankKeyframe(0, frames), elements: [textOf(paint, `Estresse ${n} a`), textOf(paint, `Estresse ${n} b`)] }]));
    }
  }

  add((i) => withKeyframes(i, { name: 'Fundo' }, [{ ...blankKeyframe(0, frames), shape: mergeShapes(emptyShape(), rectangleShape({ left: 0, top: 0, right: paint.width, bottom: paint.height }, { color: '#d8e6f2' }, null)) }]));

  // Fecha a árvore de camadas (todas com ids próprios por posição) e põe o conteúdo dos símbolos nas instâncias.
  const timeline: Timeline = { name: 'Scene 1', layers: out };
  return resolveInstances({ ...doc, timelines: [timeline] });
}

export interface StressStats {
  readonly layers: number;
  readonly folders: number;
  readonly keyframes: number;
  readonly frames: number;
  /** Arestas das formas soltas da Timeline 0. */
  readonly edges: number;
  readonly symbolEdges: number;
  readonly elements: number;
  readonly instances: number;
  readonly texts: number;
  readonly groups: number;
  readonly drawingObjects: number;
  readonly shapeTweens: number;
  readonly classicTweens: number;
  readonly symbols: number;
  readonly gradientFills: number;
  readonly solidFills: number;
  readonly strokedEdges: number;
  readonly curvedEdges: number;
}

/** Contagem que o confere (vale para qualquer Doc, inclusive o Aula 02 aberto). */
export function stressStats(doc: Doc): StressStats {
  const timeline = doc.timelines[0];
  const layers = timeline?.layers ?? [];
  const keyframes = layers.flatMap((l) => l.keyframes);
  const loose = keyframes.flatMap((k) => k.shape.edges);
  const elements = keyframes.flatMap((k) => k.elements);
  const sides = loose.flatMap((e) => [e.left, e.right]).filter((f): f is Fill => f !== null);
  const symbolEdges = (doc.library ?? []).reduce((sum, item) => sum + item.timeline.layers.reduce((s, l) => s + l.keyframes.reduce((n, k) => n + k.shape.edges.length + k.elements.reduce((m, e) => m + e.shape.edges.length, 0), 0), 0), 0);
  return {
    layers: layers.length,
    folders: layers.filter((l) => l.layerType === 'folder').length,
    keyframes: keyframes.length,
    frames: timeline ? timelineFrameCount(timeline) : 0,
    edges: loose.length,
    symbolEdges,
    elements: elements.length,
    instances: elements.filter((e) => e.instance).length,
    texts: elements.filter((e) => e.text).length,
    groups: elements.filter((e) => !e.instance && !e.text && !e.bitmap && !e.drawingObject).length,
    drawingObjects: elements.filter((e) => e.drawingObject).length,
    shapeTweens: keyframes.filter((k) => k.tween === 'shape').length,
    classicTweens: keyframes.filter((k) => k.tween === 'classic').length,
    symbols: (doc.library ?? []).length,
    gradientFills: sides.filter((f) => f.gradient).length,
    solidFills: sides.filter((f) => !f.gradient).length,
    strokedEdges: loose.filter((e) => e.stroke).length,
    curvedEdges: loose.filter((e) => !e.seg.line).length,
  };
}

/** Só para medida: o documento com cópias novas de cada Layer e Keyframe (os memos por identidade — looping, shapeTween, classicTween — não acertam). */
export function withFreshKeyframes(doc: Doc): Doc {
  const fresh = (t: Timeline): Timeline => ({ ...t, layers: t.layers.map((l) => ({ ...l, keyframes: l.keyframes.map((k) => ({ ...k })) })) });
  return { ...doc, timelines: doc.timelines.map(fresh), ...(doc.library ? { library: doc.library.map((item) => ({ ...item, timeline: fresh(item.timeline) })) } : {}) };
}

/**
 * Só para medida: o que o core calcula antes de o palco pintar o quadro `frame` (0-based, como o resto do core) — stageShownDoc, e em cada camada desenhada
 * shownFrameAt com guideLayerOf e, num quadro de Shape Tween, tweenFrameShape. Devolve quantas camadas mostram algo (para o laço não ser jogado fora).
 */
export function stageFrameWork(doc: Doc, frame: number): number {
  const shown = stageShownDoc(doc, frame);
  const timeline = shown.timelines[0];
  if (!timeline) return 0;
  let drawnLayers = 0;
  timeline.layers.forEach((layer, i) => {
    if (layer.layerType === 'folder') return;
    const content = shownFrameAt(layer, frame, guideLayerOf(timeline, i));
    if (!content) return;
    if (isTweenFrame(content)) tweenFrameShape(content);
    drawnLayers++;
  });
  return drawnLayers;
}

/**
 * O quadro (1-based, como o campo da Timeline) do meio dos quadros em que alguma camada está no meio de um Classic Tween e outra no meio de um Shape Tween.
 * 0 se o documento não tem os dois. O core usa quadros de 0: quem chama o stageFrameWork e o onionPlan passa `midTweenFrame(doc) - 1`.
 */
export function midTweenFrame(doc: Doc): number {
  const timeline = doc.timelines[0];
  if (!timeline) return 0;
  const inTween = (kind: 'classic' | 'shape', frame: number) => timeline.layers.some((l) => { const k = keyframeAt(l, frame); return !!k && k.tween === kind && isInterpolatedFrame(l, frame); });
  const both: number[] = [];
  for (let f = 0; f < timelineFrameCount(timeline); f++) if (inTween('classic', f) && inTween('shape', f)) both.push(f + 1);
  return both.length > 0 ? both[both.length >> 1]! : 0;
}

/** Os pontos (do palco) de uma passada longa de Brush ou Pencil sobre a camada "Desenho", sorteados por `seed`: um zigue-zague com tremor. */
export function stressStroke(doc: Doc, seed: number, points = 120): Point[] {
  const rand = seededRandom(seed);
  const [w, h] = [doc.width, doc.height];
  return Array.from({ length: points }, (_, i): Point => {
    const t = points > 1 ? i / (points - 1) : 0;
    const x = 20 + t * (w - 40) + (rand() - 0.5) * 6;
    const y = h / 2 + (i % 2 === 0 ? -1 : 1) * (40 + rand() * 40) + (rand() - 0.5) * 6;
    return [Math.round(x * 20) / 20, Math.round(y * 20) / 20];
  });
}

/** Um ponto sobre um preenchimento da camada "Desenho" (o clique que seleciona e o fillAt acham algo); o centro do desenho se nada servir. */
export function stressClickPoint(doc: Doc): Point {
  const layer = doc.timelines[0]?.layers.find((l) => l.name === 'Desenho');
  const shape = layer?.keyframes[0]?.shape;
  if (!shape || shape.edges.length === 0) return [doc.width / 2, doc.height / 2];
  const box = shapeBounds(shape)!;
  const rand = seededRandom(135);
  for (let i = 0; i < 400; i++) {
    const p: Point = [Math.round((box.minX + rand() * (box.maxX - box.minX)) * 20) / 20, Math.round((box.minY + rand() * (box.maxY - box.minY)) * 20) / 20];
    if (fillAt(shape, p)) return p;
  }
  return [(box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2];
}

/**
 * O documento dos casos de borda do pulo (550 × 400, 24 fps, 1 quadro, determinístico, toda forma solta por mergeShapes): instâncias Movie Clip com
 * Blur, Glow e Drop Shadow com distância (a geometria fora da vista do Ctrl+4, o efeito dentro); um retângulo de traço 20 com Miter (limite 10) cujo canto
 * entra na vista e outro com join round à mesma distância (fica fora); um Hairline encostado na borda; uma instância girada 30°; um campo Static e um Dynamic
 * com borda cruzando a borda; um grupo e um Drawing Object fora e cruzando; uma camada Mask cuja forma está fora da vista e a mascarada embaixo com desenho
 * dentro da vista (fica escondida); e, longe (≥ 150 px do palco da vista), uma cópia de cada um, para o pulo acontecer. Posições relativas ao centro do palco
 * (o que o Ctrl+4 mostra no e2e).
 */
export function cullEdgeDocument(): Doc {
  const [cx, cy] = [275, 200];
  let doc = createDocument('borda', FACTORY_DOCUMENT_DEFAULTS);
  const box = (l: number, t: number, w: number, h: number, stroke: Stroke | null = null, color = '#cc3322'): Shape =>
    mergeShapes(emptyShape(), shapeFromDrag('rectangle', [l, t], [l + w, t + h], false, { fill: { color }, stroke }) ?? emptyShape());
  const symbol = (shape: Shape, type: 'movieClip' | 'graphic'): string => {
    const made = createEmptySymbol(doc, { name: `Simbolo ${(doc.library?.length ?? 0) + 1}`, type });
    const item = made.doc.library!.find((i) => i.id === made.symbolId)!;
    const layer = item.timeline.layers[0]!;
    const timeline: Timeline = { ...item.timeline, layers: [{ ...layer, keyframes: [{ ...layer.keyframes[0]!, shape }] }] };
    doc = { ...made.doc, library: made.doc.library!.map((i) => (i === item ? { ...item, timeline } : i)) };
    return made.symbolId;
  };
  const clip = (id: string, at: Point, over: Partial<NonNullable<FrameElement['instance']>> = {}, rotate = 0): FrameElement => ({
    kind: 'group',
    shape: emptyShape(),
    elements: [],
    instance: { symbolId: id, type: 'movieClip', ...over },
    matrix: quantizedMatrix(compose(translation(at[0], at[1]), rotateAbout([0, 0], rotate))),
    pivot: [0, 0],
  });
  const glowSymbol = symbol(box(0, 0, 50, 30), 'movieClip');
  const blurSymbol = symbol(box(0, 0, 50, 30, null, '#2244aa'), 'movieClip');
  const shadowSymbol = symbol(box(0, 0, 50, 30, null, '#22aa44'), 'movieClip');
  const turnedSymbol = symbol(box(0, 0, 80, 20, { color: '#000000', thickness: 3 }, '#ddaa22'), 'graphic');
  const inner = symbol(box(0, 0, 30, 30), 'graphic');
  const blur = { ...defaultFilter('blur'), blurX: 40, blurY: 40 } as Filter;
  const glow = { ...defaultFilter('glow'), blurX: 30, blurY: 30 } as Filter;
  const shadow = { ...defaultFilter('dropShadow'), blurX: 6, blurY: 6, angle: 0, distance: 70 } as Filter;
  void inner;

  // Os casos em volta do centro: a geometria fica fora da vista do Ctrl+4 e o efeito (ou o canto) entra nela.
  const shapes = (dx: number, dy: number): Shape => {
    let s = emptyShape();
    s = mergeShapes(s, translateShape(box(-330, -150, 60, 40, { color: '#202020', thickness: 20, join: 'miter', miterLimit: 10 }), dx, dy));
    s = mergeShapes(s, translateShape(box(250, -150, 60, 40, { color: '#202020', thickness: 20, join: 'round' }), dx, dy));
    s = mergeShapes(s, translateShape(box(-60, 150, 120, 30, { color: '#aa0000', thickness: 0.05 }), dx, dy));
    return s;
  };
  const elementsAt = (dx: number, dy: number): FrameElement[] => {
    const at = (x: number, y: number): Point => [cx + x + dx, cy + y + dy];
    const group = (x: number, y: number): FrameElement => ({ kind: 'group', shape: translateShape(box(0, 0, 60, 40), cx + x + dx, cy + y + dy), elements: [] });
    const drawingObject = (x: number, y: number): FrameElement => ({ kind: 'group', shape: translateShape(box(0, 0, 60, 40, { color: '#000000', thickness: 4 }, '#22aaaa'), cx + x + dx, cy + y + dy), elements: [], drawingObject: true });
    const staticText = newTextFieldWithText({ ...TEXT_TOOL_FACTORY, face: '_sans', size: 18 }, '#000000', STRESS_FONTS, at(-150, -20), 'Borda estatica');
    const dynamicText = newTextFieldWithText({ ...TEXT_TOOL_FACTORY, face: '_sans', size: 18, textType: 'dynamic', border: true }, '#000000', STRESS_FONTS, at(60, 30), 'Borda dinamica');
    return [
      clip(blurSymbol, at(-230, -60), { filters: [blur] }),
      clip(glowSymbol, at(190, -60), { filters: [glow] }),
      clip(shadowSymbol, at(-190, 60), { filters: [shadow] }),
      clip(turnedSymbol, at(100, 90), {}, 30),
      group(-120, -120),
      group(140, 100),
      drawingObject(-40, -130),
      drawingObject(220, 130),
      staticText,
      dynamicText,
    ];
  };

  const frames = 1;
  const loose = (dx: number, dy: number): Keyframe => ({ ...blankKeyframe(0, frames), shape: shapes(cx + dx, cy + dy), elements: [] });
  const near = loose(0, 0);
  const far = loose(900, 700);
  const looseShape = mergeShapes(near.shape, far.shape);
  const content: Keyframe = { ...blankKeyframe(0, frames), elements: [...elementsAt(0, 0), ...elementsAt(900, 700)] };
  const maskLayer = withKeyframes(3, { name: 'Mascara', layerType: 'mask' }, [{ ...blankKeyframe(0, frames), shape: box(cx - 330, cy - 60, 120, 120, null, '#808080') }]);
  const masked = withKeyframes(4, { name: 'Mascarada', layerType: 'masked', parentId: maskLayer.id }, [{ ...blankKeyframe(0, frames), shape: box(cx - 40, cy - 40, 80, 80, null, '#ee3399') }]);
  const layers: Layer[] = [
    withKeyframes(1, { name: 'Elementos' }, [content]),
    withKeyframes(2, { name: 'Formas' }, [{ ...blankKeyframe(0, frames), shape: looseShape }]),
    maskLayer,
    masked,
    withKeyframes(5, { name: 'Fundo' }, [{ ...blankKeyframe(0, frames), shape: mergeShapes(emptyShape(), rectangleShape({ left: 0, top: 0, right: doc.width, bottom: doc.height }, { color: '#e8eef4' }, null)) }]),
  ];
  return resolveInstances({ ...doc, timelines: [{ name: 'Scene 1', layers }] });
}

/**
 * Para o roteiro `estresse`: a camada de conteúdo ('Formas N') mais perto do meio da pilha com face no quadro 1, um ponto dentro de uma face dela cuja cor não é a do
 * preenchimento de fábrica (o Paint Bucket muda algo) e um traço curto (20 pontos) que cruza essa face. Coordenadas do palco. Determinístico. Sem camada com face, o centro da
 * camada do meio e um traço pelo centro do palco.
 */
export function stressEditVars(doc: Doc): { readonly midLayer: string; readonly bucketPoint: readonly [number, number]; readonly editStroke: readonly (readonly [number, number])[] } {
  const layers = doc.timelines[0]?.layers ?? [];
  const middle = (layers.length - 1) / 2;
  const rand = seededRandom(139);
  const snap = (v: number): number => Math.round(v * 20) / 20;
  const inside = (p: Point): Point => [snap(Math.min(doc.width - 6, Math.max(6, p[0]))), snap(Math.min(doc.height - 6, Math.max(6, p[1])))];
  const found: { index: number; point: Point }[] = [];
  layers.forEach((l, index) => {
    if (!/^Formas \d+$/.test(l.name)) return;
    const shape = keyframeAt(l, 0)?.shape;
    const box = shape ? shapeBounds(shape) : null;
    if (!shape || !box) return;
    for (let i = 0; i < 400; i++) {
      const p: Point = [snap(box.minX + rand() * (box.maxX - box.minX)), snap(box.minY + rand() * (box.maxY - box.minY))];
      const fill = fillAt(shape, p);
      if (fill && fill.color !== '#7b7b7b') {
        found.push({ index, point: p });
        return;
      }
    }
  });
  const pick = [...found].sort((a, b) => Math.abs(a.index - middle) - Math.abs(b.index - middle) || a.index - b.index)[0];
  const index = pick?.index ?? Math.round(middle);
  const centre = inside(pick?.point ?? [doc.width / 2, doc.height / 2]);
  const editStroke = Array.from({ length: 20 }, (_, i): Point => {
    const t = i / 19;
    return inside([centre[0] - 40 + 80 * t, centre[1] + (i % 2 === 0 ? -3 : 3)]);
  });
  return { midLayer: layers[index]?.name ?? '', bucketPoint: centre, editStroke };
}

export type UndoStepId = 'passo-mover' | 'passo-pintar' | 'passo-apagar' | 'passo-desenhar';

/**
 * Os quatro passos pequenos medidos no documento de estresse, na camada de stressEditVars (midLayer) e no ponto dela (bucketPoint),
 * quadro 1: mover (partsAt + lift, dx 10, commitSelection), pintar (paintBucket com uma cor que não está lá), apagar (deleteSelection
 * do mesmo lift) e desenhar (brushStroke pela editStroke). Cada um com o documento de antes (o próprio `doc`) e o de depois
 * (setFrameContent). Determinístico.
 */
export function stressUndoSteps(doc: Doc): readonly { readonly id: UndoStepId; readonly before: Doc; readonly after: Doc }[] {
  const vars = stressEditVars(doc);
  const layerIndex = Math.max(0, (doc.timelines[0]?.layers ?? []).findIndex((l) => l.name === vars.midLayer));
  const content = frameContentAt(doc, layerIndex, 0);
  if (!content) throw new Error('o documento de estresse não tem o quadro 1 na camada do meio');
  const point: Point = [vars.bucketPoint[0], vars.bucketPoint[1]];
  const parts = partsAt(content.shape, point, 3, false);
  if (!parts) throw new Error('o ponto do Paint Bucket não seleciona nada na camada do meio');
  const lifted = lift(content.shape, parts);
  const result = (shape: Shape): Doc => setFrameContent(doc, layerIndex, 0, { shape, elements: content.elements });
  const painted = paintBucket(content.shape, point, { color: '#12ab34' });
  const stroke = brushStroke(content, null, vars.editStroke.map((p): Point => [p[0], p[1]]), { mode: 'normal', shape: 'round', size: BRUSH_SIZES[3], smoothing: 50 }, { color: '#cc3300' }, 1, false);
  if (!painted || !stroke) throw new Error('o Paint Bucket ou o Brush não mudou nada na camada do meio');
  return [
    { id: 'passo-mover', before: doc, after: result(commitSelection({ ...lifted, dx: 10 })) },
    { id: 'passo-pintar', before: doc, after: result(painted) },
    { id: 'passo-apagar', before: doc, after: result(deleteSelection(lifted)) },
    { id: 'passo-desenhar', before: doc, after: setFrameContent(doc, layerIndex, 0, stroke.content) },
  ];
}
