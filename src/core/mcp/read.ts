// As ferramentas de leitura do MCP: funções puras sobre o McpWorld. Coordenadas em px do palco na grade de twips, como o Info; as
// caixas são as de groupBounds/shapeBounds (sem o traço). Nada aqui muda o documento. Puro (sem DOM, Electron nem Node).
import { ENVELOPE_HZ } from '../soundEnvelope';
import type { Matrix } from '../affine';
import { keyframeAt, SOUND_LOOP, SOUND_LEVEL_FULL, SOUND_OUT_END, timelineFrameCount, type Doc, type FrameContent, type FrameSound, type GroupElement, type Keyframe, type Timeline } from '../document';
import { alphaPercent, parseColor } from '../color';
import { segmentBounds, type Box, type Point } from '../geometry';
import { floatingAtOffset, stageParts, stagePartFrame } from '../selection';
import { groupBounds, hasShapeParts, instanceRegistration, selectionBox } from '../group';
import { isFolder } from '../layers';
import { libraryFoldersOf, libraryPath, mediaItemsOf } from '../library';
import { shownLayerAt } from '../looping';
import { documentPathOf } from '../session';
import { isTweenFrame, type TweenFrame } from '../shapeTween';
import { sameFill, sameStroke, shapeBounds, strokeStyleItem, type Fill, type Shape, type Stroke } from '../shape';
import { libraryOf, symbolBox } from '../symbol';
import { currentScreen, sceneNames } from '../screenTree';
import { MCP_READ_TOOLS, checkToolArguments } from './tools';
import type { McpToolResult } from './protocol';
import { editorView, failOutcome, okOutcome, resolveDocument, resolveLayerArg, resolveTarget, savedDoc, type McpOutcome, type McpTarget, type McpWorld } from './world';
import { guideLayerOf } from '../guidePath';

type Args = Readonly<Record<string, unknown>>;
type Json = Record<string, unknown>;

// ---- Arredondamento só na saída ----

/** O twip mais próximo; nunca -0 (o JSON e o toEqual separam -0 de 0). */
const r = (v: number): number => Math.round(v * 20) / 20 + 0;
const r4 = (v: number): number => Math.round(v * 1e4) / 1e4 + 0;
const pt = (p: Point): [number, number] => [r(p[0]), r(p[1])];

const boxOut = (b: Box | null): Json | null => (b ? { x: r(b.minX), y: r(b.minY), width: r(b.maxX - b.minX), height: r(b.maxY - b.minY) } : null);
const unionBox = (a: Box | null, b: Box | null): Box | null => (a && b ? { minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) } : a ?? b);
const matrixOut = (m: Matrix): Json => ({ a: r4(m.a), b: r4(m.b), c: r4(m.c), d: r4(m.d), tx: r(m.tx), ty: r(m.ty) });

const timelineOut = (t: McpTarget): Json => ({ kind: t.kind, name: t.timeline.name });

// ---- Cores, preenchimentos e traços ----

function colorOut(color: string): { color: string; alpha: number } {
  const c = parseColor(color);
  if (!c) return { color, alpha: 100 };
  const hex = (n: number) => n.toString(16).padStart(2, '0');
  return { color: `#${hex(c.r)}${hex(c.g)}${hex(c.b)}`, alpha: alphaPercent(c.a) };
}

function gradientOut(g: NonNullable<Fill['gradient']>): Json {
  return { type: g.kind, stops: g.stops.map((s) => ({ ratio: s.position, ...colorOut(s.color) })) };
}

const fillOut = (f: Fill): Json => (f.gradient ? { gradient: gradientOut(f.gradient) } : colorOut(f.color));
const strokeOut = (s: Stroke): Json => ({
  ...colorOut(s.color),
  thickness: r(s.thickness),
  style: strokeStyleItem(s),
  ...(s.gradient ? { gradient: gradientOut(s.gradient) } : {}),
});

/** Os preenchimentos e traços distintos de um desenho, na ordem em que aparecem nas arestas. */
function paintsOf(shape: Shape): { fills: Fill[]; strokes: Stroke[] } {
  const fills: Fill[] = [];
  const strokes: Stroke[] = [];
  for (const e of shape.edges) {
    for (const f of [e.left, e.right]) if (f && !fills.some((x) => sameFill(x, f))) fills.push(f);
    if (e.stroke && !strokes.some((x) => sameStroke(x, e.stroke))) strokes.push(e.stroke);
  }
  return { fills, strokes };
}

function shapeObject(shape: Shape, id: string, includeEdges: boolean): Json {
  const { fills, strokes } = paintsOf(shape);
  const out: Json = { kind: 'shape', id, box: boxOut(shapeBounds(shape)), fills: fills.map(fillOut), strokes: strokes.map(strokeOut), edgeCount: shape.edges.length };
  if (includeEdges) {
    out.edges = shape.edges.map((e) => ({
      from: pt(e.seg.a),
      control: pt(e.seg.c),
      to: pt(e.seg.b),
      fillLeft: e.left ? fills.findIndex((f) => sameFill(f, e.left)) : null,
      fillRight: e.right ? fills.findIndex((f) => sameFill(f, e.right)) : null,
      stroke: e.stroke ? strokes.findIndex((s) => sameStroke(s, e.stroke)) : null,
    }));
  }
  return out;
}

/** O quadro do meio de um Shape Tween: só o que se vê, sem arestas nem id. */
function tweenObject(frame: TweenFrame): Json {
  const strokes = paintsOf(frame.strokes).strokes;
  let box: Box | null = shapeBounds(frame.strokes);
  for (const f of frame.fills) for (const loop of f.loops) for (const seg of loop) box = unionBox(box, segmentBounds(seg));
  return { kind: 'shape', id: null, box: boxOut(box), fills: frame.fills.map((f) => fillOut(f.fill)), strokes: strokes.map(strokeOut) };
}

// ---- Objetos do quadro ----

interface ObjectContext {
  readonly doc: Doc;
  readonly includeEdges: boolean;
}

function elementObject(e: GroupElement, id: string, cx: ObjectContext): Json {
  const box = boxOut(groupBounds(e));
  if (e.text) {
    const first = e.text.runs[0];
    return {
      kind: 'text',
      id,
      box,
      textType: e.text.textType,
      text: e.text.runs.map((run) => run.characters).join('').replace(/\r\n?/g, '\n'),
      font: first?.face ?? '',
      size: first?.size ?? 0,
      color: first ? first.fillColor : '#000000',
      ...(e.matrix ? { matrix: matrixOut(e.matrix) } : {}),
    };
  }
  if (e.bitmap) {
    const item = mediaItemsOf(cx.doc).find((m) => m.id === e.bitmap!.mediaId);
    return {
      kind: 'bitmap',
      id,
      box,
      item: { id: e.bitmap.mediaId, name: item?.name ?? '' },
      width: e.bitmap.width,
      height: e.bitmap.height,
      matrix: matrixOut(e.matrix ?? { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 }),
    };
  }
  if (e.video) {
    const item = mediaItemsOf(cx.doc).find((m) => m.id === e.video!.mediaId);
    return {
      kind: 'video',
      id,
      box,
      item: { id: e.video.mediaId, name: item?.name ?? '' },
      width: e.video.width,
      height: e.video.height,
      ...(e.video.name !== undefined ? { name: e.video.name } : {}),
      matrix: matrixOut(e.matrix ?? { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 }),
    };
  }
  if (e.instance) {
    const ref = e.instance;
    const item = libraryOf(cx.doc).find((s) => s.id === ref.symbolId);
    return {
      kind: 'instance',
      id,
      box,
      symbol: { id: ref.symbolId, name: item?.name ?? '' },
      symbolType: ref.type,
      matrix: matrixOut(e.matrix ?? { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 }),
      registration: pt(instanceRegistration(e)),
      ...(ref.colorEffect ? { colorEffect: ref.colorEffect } : {}),
      ...(ref.loop ? { loop: ref.loop } : {}),
      ...(ref.firstFrame !== undefined ? { firstFrame: ref.firstFrame + 1 } : {}),
      ...(ref.filters && ref.filters.length > 0 ? { filters: ref.filters.length } : {}),
      ...(ref.blendMode ? { blendMode: ref.blendMode } : {}),
    };
  }
  const objects: Json[] = [];
  if (e.shape.edges.length > 0) objects.push(shapeObject(e.shape, `${id}.shape`, cx.includeEdges));
  e.elements.forEach((child, j) => objects.push(elementObject(child, `${id}.${j}`, cx)));
  return { kind: e.drawingObject ? 'drawingObject' : 'group', id, box, ...(e.matrix ? { matrix: matrixOut(e.matrix) } : {}), ...(e.locked ? { locked: true } : {}), objects };
}

/** Os objetos de um conteúdo, de baixo para cima: o desenho solto e depois os elementos. `base` = "<camada>/<keyframe>". */
function contentObjects(content: FrameContent, base: string, cx: ObjectContext): Json[] {
  const out: Json[] = [];
  if (content.shape.edges.length > 0) out.push(shapeObject(content.shape, `${base}/shape`, cx.includeEdges));
  content.elements.forEach((e, i) => out.push(elementObject(e, `${base}/${i}`, cx)));
  return out;
}

// ---- As ferramentas ----

export function listDocuments(world: McpWorld): McpOutcome {
  return okOutcome({ documents: world.documents.map((d) => ({ id: d.id, name: d.file.name, path: documentPathOf(d.file), modified: d.file.dirty, front: d.id === world.front })) });
}

export function getDocument(world: McpWorld, args: Args): McpOutcome {
  const t = resolveTarget(world, args, { frame: false });
  if (!t.ok) return t;
  const { entry, doc, timeline } = t.value;
  const editing = t.value.symbolId === null ? null : libraryOf(doc).find((s) => s.id === t.value.symbolId)?.name ?? null;
  return okOutcome({
    id: entry.id,
    name: entry.file.name,
    path: documentPathOf(entry.file),
    modified: entry.file.dirty,
    width: doc.width,
    height: doc.height,
    backgroundColor: doc.backgroundColor,
    frameRate: doc.frameRate,
    sceneCount: sceneNames(doc).length,
    currentScene: doc.screens ? sceneNames(doc)[0]! : (doc.timelines[entry.editor.scenes.current] ?? doc.timelines[0]!).name,
    // Só no documento de telas, o nome da tela atual (a cena é a que guarda a raiz).
    ...(doc.screens ? { currentScreen: currentScreen(doc)!.name } : {}),
    editingSymbol: editing,
    currentFrame: t.value.frame + 1,
    frameCount: timelineFrameCount(timeline),
  });
}

export function listScenes(world: McpWorld, args: Args): McpOutcome {
  const found = resolveDocument(world, args);
  if (!found.ok) return found;
  const doc = savedDoc(found.value.editor);
  const current = found.value.editor.scenes.current;
  // No documento de telas a cena é uma só (a da raiz); as telas não são cenas.
  if (doc.screens) return okOutcome({ scenes: [{ name: doc.screens.sceneName, frameCount: timelineFrameCount(doc.timelines[0]!), layerCount: doc.timelines[0]!.layers.length, current: true }] });
  return okOutcome({ scenes: doc.timelines.map((t, i) => ({ name: t.name, frameCount: timelineFrameCount(t), layerCount: t.layers.length, current: i === current })) });
}

const tweenName = (k: Keyframe): string => k.tween;

const decimals = (v: number, n: number): number => Math.round(v * 10 ** n) / 10 ** n;

/** O som do keyframe: o item da Library (null = None), Sync, Loop, Repeat, Effect, In e Out (s; out null = até o fim) e os pontos (s do In, volume em %). */
function soundOut(s: FrameSound, doc: Doc): Json {
  const item = mediaItemsOf(doc).find((m) => m.kind === 'sound' && m.id === s.mediaId);
  return {
    item: item ? { id: item.id, name: item.name } : null, sync: s.sync, loop: s.repeat === SOUND_LOOP, repeat: s.repeat === SOUND_LOOP ? 1 : s.repeat, effect: s.effect,
    // 6 casas em 44,1 kHz e 4 em 32768 níveis: devolvidos ao set_frame_sound dão os mesmos inteiros.
    in: decimals(s.in / ENVELOPE_HZ, 6),
    out: s.out === SOUND_OUT_END ? null : decimals(s.out / ENVELOPE_HZ, 6),
    envelope: s.envelope.map((p) => ({ time: decimals(p.at / ENVELOPE_HZ, 6), left: decimals((p.left / SOUND_LEVEL_FULL) * 100, 4), right: decimals((p.right / SOUND_LEVEL_FULL) * 100, 4) })),
  };
}

export function getTimeline(world: McpWorld, args: Args): McpOutcome {
  const t = resolveTarget(world, args, { frame: false });
  if (!t.ok) return t;
  const { timeline } = t.value;
  const layers = timeline.layers.map((l, index) => {
    const parentIndex = l.parentId === null ? -1 : timeline.layers.findIndex((p) => p.id === l.parentId);
    return {
      index,
      id: l.id,
      name: l.name,
      type: l.layerType,
      visible: l.visible,
      locked: l.locked,
      outline: l.outline,
      parent: parentIndex >= 0 ? { index: parentIndex, name: timeline.layers[parentIndex]!.name } : null,
      keyframes: isFolder(l)
        ? []
        : l.keyframes.map((k) => ({
            frame: k.start + 1,
            duration: k.duration,
            tween: tweenName(k),
            ...(k.ease !== undefined ? { ease: k.ease } : {}),
            ...(k.label ? { label: { name: k.label.name, type: k.label.type } } : {}),
            ...(k.sound ? { sound: soundOut(k.sound, t.value.doc) } : {}),
            empty: k.shape.edges.length === 0 && k.elements.length === 0,
          })),
    };
  });
  return okOutcome({ timeline: timelineOut(t.value), frameCount: timelineFrameCount(timeline), layers });
}

export function listLibrary(world: McpWorld, args: Args): McpOutcome {
  const found = resolveDocument(world, args);
  if (!found.ok) return found;
  const doc = savedDoc(found.value.editor);
  const items: Json[] = [];
  for (const f of libraryFoldersOf(doc)) items.push({ id: f.id, name: f.name, path: libraryPath(doc, f.id), kind: 'folder' });
  for (const s of libraryOf(doc)) {
    const box = symbolBox(s);
    items.push({
      id: s.id,
      name: s.name,
      path: libraryPath(doc, s.id),
      kind: s.symbolType,
      frameCount: timelineFrameCount(s.timeline),
      ...(box ? { width: r(box.maxX - box.minX), height: r(box.maxY - box.minY) } : {}),
    });
  }
  for (const m of mediaItemsOf(doc)) {
    items.push({ id: m.id, name: m.name, path: libraryPath(doc, m.id), kind: m.kind, ...(m.kind === 'bitmap' ? { width: m.width, height: m.height } : {}) });
  }
  items.sort((a, b) => String(a.path).localeCompare(String(b.path), 'en', { sensitivity: 'base' }));
  return okOutcome({ items });
}

/** As camadas pedidas por `layer` (índice ou nome) ou todas as que não são pasta. */
function pickLayers(timeline: Timeline, layer: unknown): McpOutcome<number[]> {
  if (typeof layer === 'number' || typeof layer === 'string') {
    const one = resolveLayerArg(timeline, layer);
    return one.ok ? okOutcome([one.value]) : one;
  }
  return okOutcome(timeline.layers.flatMap((l, i) => (isFolder(l) ? [] : [i])));
}

export function getFrameObjects(world: McpWorld, args: Args): McpOutcome {
  const t = resolveTarget(world, args, { frame: true });
  if (!t.ok) return t;
  const { doc, timeline, frame } = t.value;
  const picked = pickLayers(timeline, args.layer);
  if (!picked.ok) return picked;
  const cx: ObjectContext = { doc, includeEdges: args.includeEdges === true };
  const library = libraryOf(doc);
  const layers = picked.value.map((index) => {
    const layer = timeline.layers[index]!;
    const k = keyframeAt(layer, frame);
    const shown = k ? shownLayerAt(layer, frame, library, frame, guideLayerOf(timeline, index)) : null;
    const interpolated = !!k && k.tween !== 'none' && frame > k.start;
    const objects = !k || !shown ? [] : isTweenFrame(shown) ? [tweenObject(shown)] : contentObjects(shown, `${layer.id}/${k.start + 1}`, cx);
    return { index, name: layer.name, type: layer.layerType, keyframe: k ? k.start + 1 : null, interpolated, objects };
  });
  return okOutcome({ timeline: timelineOut(t.value), frame: frame + 1, layers });
}

export function getSelection(world: McpWorld, args: Args): McpOutcome {
  const found = resolveDocument(world, args);
  if (!found.ok) return found;
  const { editor, id } = found.value;
  const sel = editor.stage.selection;
  if (!sel) return okOutcome({ document: id, selection: null });
  const view = editorView(editor);
  const timeline = view.timelines[0]!;
  const doc = savedDoc(editor);
  const cx: ObjectContext = { doc, includeEdges: false };
  const host = editor.symbolLevels.at(-1)?.symbolId ?? null;
  const objects: Json[] = [];
  let box: Box | null = null;
  for (const part of stageParts(sel)) {
    const layer = timeline.layers[part.layer];
    const at = stagePartFrame(sel, part);
    const k = layer ? keyframeAt(layer, at) : undefined;
    if (!layer || !k) continue;
    const content: FrameContent = { shape: k.shape, elements: k.elements };
    const base = `${layer.id}/${k.start + 1}`;
    box = unionBox(box, selectionBox(content, part.selection));
    if (hasShapeParts(part.selection)) {
      const floating = floatingAtOffset(part.selection.lifted);
      objects.push({ ...shapeObject(floating, `${base}/shape`, false), layer: part.layer, frame: k.start + 1, partial: true });
    }
    for (const i of part.selection.groups) {
      const e = k.elements[i];
      if (e) objects.push({ ...elementObject(e, `${base}/${i}`, cx), layer: part.layer, frame: k.start + 1 });
    }
  }
  return okOutcome({
    document: id,
    timeline: { kind: host === null ? 'scene' : 'symbol', name: timeline.name },
    frame: sel.frame + 1,
    box: boxOut(box),
    objects,
  });
}

/** Despacho das sete (capture_stage fica de fora: devolve null, como nome desconhecido). Confere os argumentos antes. */
export function runReadTool(world: McpWorld, name: string, args: Args): McpOutcome | null {
  const def = MCP_READ_TOOLS.find((t) => t.name === name);
  if (!def || name === 'capture_stage') return null;
  const bad = checkToolArguments(def, args);
  if (bad !== null) return failOutcome(bad);
  switch (name) {
    case 'list_documents':
      return listDocuments(world);
    case 'get_document':
      return getDocument(world, args);
    case 'list_scenes':
      return listScenes(world, args);
    case 'get_timeline':
      return getTimeline(world, args);
    case 'list_library':
      return listLibrary(world, args);
    case 'get_frame_objects':
      return getFrameObjects(world, args);
    case 'get_selection':
      return getSelection(world, args);
    default:
      return null;
  }
}

/** ok → o JSON como texto e como structuredContent; erro → o texto e isError. */
export function outcomeResult(o: McpOutcome): McpToolResult {
  if (!o.ok) return { content: [{ type: 'text', text: o.message }], isError: true };
  return { content: [{ type: 'text', text: JSON.stringify(o.value) }], structuredContent: o.value as Record<string, unknown> };
}
