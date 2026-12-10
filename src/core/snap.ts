// Snap to Objects e Snap Align: para onde um ponto gruda nos pontos e arestas dos objetos, a horizontal e a vertical de onde
// um gesto saiu, o giro da Free Transform, o ponto de transformação e as linhas pontilhadas de alinhamento. A regra é a do original (2026-10-26). Código puro e imutável: o `StageArea` monta os alvos no aperto e
// chama estas funções com o mouse; nada aqui arredonda, salvo `MoveSnap.offset` (o twip do deslocamento).
// Todas as distâncias são de tela: quem chama passa o raio já multiplicado por `pixel` (1 / zoom).

import { frameContentAt, isInterpolatedFrame, type Doc, type FrameContent, type FrameElement, type SnapAlignSettings } from './document';
import { constrainBox, constrainLine } from './drawingTools';
import { closestPoint, hullBox, intersect, lineSeg, pointAt, quantize, samePoint, type Box, type Point, type Segment } from './geometry';
import { groupBounds, hasShapeParts, maskCovers, maskingClip, placedElement, selectionBox, stageSelectionBox, type FrameSelection } from './group';
import { elementTransformView } from './groupTransform';
import type { ConnectLines, DrawingLists } from './preferences';
import type { ReshapeTarget } from './reshape';
import { clickTolerancePx, floatingAtOffset, partOn, stagePartFrame, stageParts, type PlacedSelection, type Quad } from './selection';
import { HAIRLINE_THICKNESS, shapeBounds, type Shape, type Stroke } from './shape';
import { textQuad } from './text/element';

// ---------- Estado e distâncias ----------

/** Ímã (Snap to Objects) e Snap Align: preferência do programa, fora do documento e do Desfazer. */
export interface SnapSettings {
  snapToObjects: boolean;
  snapAlign: boolean;
}

/** De fábrica os dois ligados. */
export const FACTORY_SNAP_SETTINGS: SnapSettings = { snapToObjects: true, snapAlign: true };

/**
 * A cópia do documento da frente (manda no palco e na marca do View > Snapping) e o último valor escolhido (o ímã do Tools; o documento novo
 * começa com ele). Fora do documento, do arquivo e do Desfazer.
 */
export interface DocumentSnap {
  readonly document: SnapSettings;
  readonly lastChosen: SnapSettings;
}

/** Menu, ímã, Ctrl+Shift+/ e o OK do Edit Snapping: mudam a cópia do documento da frente e o último escolhido. */
export function chooseSnap(state: DocumentSnap, which: keyof SnapSettings, on: boolean): DocumentSnap {
  return { document: { ...state.document, [which]: on }, lastChosen: { ...state.lastChosen, [which]: on } };
}

/** O Snap de um documento novo: o último valor escolhido. */
export const newDocumentSnap = (lastChosen: SnapSettings): SnapSettings => ({ ...lastChosen });

/** Distâncias em pixels de tela (tabela); o raio de cada uma muda com Edit > Preferences > Drawing. */
export interface SnapDistances {
  /** Snap to Objects, horizontal/vertical da Line e do mover, ponto de transformação: gruda se d < objects. */
  objects: number;
  /** Giro da Free Transform (do canto até a posição no múltiplo de 15°): gruda se d < rotation. */
  rotation: number;
  /** Snap Align: gruda se d ≤ align. */
  align: number;
  /** Pontas do Pencil: gruda se d < pencil. */
  pencil: number;
  /** A busca do ponto da seleção que gruda ao mover tem raio R = sourceFactor × objects. */
  sourceFactor: number;
}

/** As distâncias com as preferências de desenho de fábrica (as cinco em Normal): as que o Flush usa. */
export const FACTORY_SNAP_DISTANCES: SnapDistances = { objects: 10, rotation: 10, align: 3, pencil: 6, sourceFactor: 4 };
/** As do original (Must be close, Off, Off, Off, Strict): em que as referências foram gravadas. */
export const SESSION_SNAP_DISTANCES: SnapDistances = { objects: 4, rotation: 10, align: 1, pencil: 3, sourceFactor: 4 };

/** Connect lines → raio do Snap to Objects (`objects`) e das pontas do Pencil (`pencil`), px de tela, "gruda se d < raio". */
export const CONNECT_LINES_PX: Readonly<Record<ConnectLines, { readonly objects: number; readonly pencil: number }>> = {
  mustBeClose: { objects: 4, pencil: 3 },
  normal: { objects: 10, pencil: 6 },
  canBeDistant: { objects: 16, pencil: 10 },
};

/**
 * As distâncias do snap com as listas de agora: `objects` e `pencil` do Connect lines; `align` = clickTolerancePx(clickAccuracy); `rotation`
 * 10 e `sourceFactor` 4 fixos (o giro não muda com nenhuma lista; "R = 4 × o raio" bate com Must be close e Can be distant). Normal nas
 * cinco = FACTORY_SNAP_DISTANCES; (mustBeClose, strict) = SESSION_SNAP_DISTANCES. Objeto novo a cada chamada.
 */
export function snapDistancesFor(lists: Pick<DrawingLists, 'connectLines' | 'clickAccuracy'>): SnapDistances {
  const connect = CONNECT_LINES_PX[lists.connectLines];
  return { objects: connect.objects, rotation: 10, align: clickTolerancePx(lists.clickAccuracy), pencil: connect.pencil, sourceFactor: 4 };
}

// Um pouco menos que o raio: "gruda se d < raio" não pode virar "gruda" por um arredondamento de ponto flutuante em d = raio.
const EPS = 1e-9;

// ---------- Alvos ----------

/** O que pode ser alvo, em coordenadas do palco (do nível editado, na edição no lugar). */
export interface SnapTargets {
  /** Pontas e meios das arestas retas, na ordem das arestas, sem repetir o mesmo ponto. */
  points: readonly Point[];
  /** Só as pontas das arestas retas (cantos, pontas de reta, cruzamentos): os pontos preferidos do Pencil, que não tem o meio das retas. */
  vertices: readonly Point[];
  /** Todas as arestas (retas e curvas, de traço ou só de preenchimento), na ordem: o desempate. */
  segments: readonly Segment[];
  /** Caixas sem traço para o Snap Align, de baixo para cima na pilha: o desenho solto de cada conteúdo, depois cada elemento. */
  boxes: readonly Box[];
}

export const NO_SNAP_TARGETS: SnapTargets = { points: [], vertices: [], segments: [], boxes: [] };

/** Ponto devolvido pelo snap e se grudou (o anel grande). O ponto não é arredondado: quem o usa arredonda como hoje. */
export interface Snapped {
  point: Point;
  snapped: boolean;
}

const mid = (p: Point, q: Point): Point => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
const dist = (p: Point, q: Point) => Math.hypot(p[0] - q[0], p[1] - q[1]);

/** Pontos preferidos e arestas de uma forma ou de um grupo (e dos filhos): imutáveis, então guardados num WeakMap. */
interface Geometry {
  points: readonly Point[];
  vertices: readonly Point[];
  segments: readonly Segment[];
}
const shapeGeometry = new WeakMap<Shape, Geometry>();
const elementGeometry = new WeakMap<FrameElement, Geometry>();
const shapeBoxes = new WeakMap<Shape, Box | null>();

function geometryOfShape(shape: Shape): Geometry {
  let g = shapeGeometry.get(shape);
  if (!g) {
    const points: Point[] = [];
    const vertices: Point[] = [];
    const seen = new Set<string>();
    const add = (p: Point, into: Point[][]) => {
      const key = `${p[0]},${p[1]}`;
      if (!seen.has(key)) {
        seen.add(key);
        for (const list of into) list.push(p);
      }
    };
    // Os pontos preferidos são só os das arestas retas: a junção de duas curvas (as pontas do oval) não conta (snap-point-sweep).
    for (const e of shape.edges) {
      if (!e.seg.line) continue;
      add(e.seg.a, [points, vertices]);
      add(e.seg.b, [points, vertices]);
      add(mid(e.seg.a, e.seg.b), [points]);
    }
    g = { points, vertices, segments: shape.edges.map((e) => e.seg) };
    shapeGeometry.set(shape, g);
  }
  return g;
}

/** Os 4 cantos do quadrilátero do campo (textQuad) e o centro: pontos preferidos do snap. [] se não é texto. */
export function textSnapPoints(e: FrameElement): readonly Point[] {
  const quad = textQuad(e);
  if (!quad) return [];
  const center: Point = [(quad[0][0] + quad[2][0]) / 2, (quad[0][1] + quad[2][1]) / 2];
  return [...quad, center];
}

/** `e` já com as matrizes aplicadas (placedElement): a forma e os filhos nas coordenadas do nível de fora. */
function geometryOfPlaced(e: FrameElement): Geometry {
  let g = elementGeometry.get(e);
  if (!g) {
    const points: Point[] = [];
    const vertices: Point[] = [];
    const segments: Segment[] = [];
    // Os cantos e o centro da caixa do campo de texto são pontos preferidos (trs-snap2: grudou a 3,6 px e a 2,3 px, a 5 px não).
    const own = textSnapPoints(e);
    for (const p of own) {
      points.push(p);
      vertices.push(p);
    }
    // No grupo `masking` só entram as mascaradas (a Mask não é desenhada), e só o que a silhueta cobre.
    const clip = maskingClip(e);
    const children = e.masking ? e.elements.slice(0, -1) : e.elements;
    for (const part of [geometryOfShape(e.shape), ...children.map(geometryOfPlaced)]) {
      for (const p of part.points) if (maskCovers(clip, p)) points.push(p);
      for (const p of part.vertices) if (maskCovers(clip, p)) vertices.push(p);
      for (const s of part.segments) if (!clip || maskCovers(clip, pointAt(s, 0.5))) segments.push(s);
    }
    g = { points, vertices, segments };
    elementGeometry.set(e, g);
  }
  return g;
}

function boxOfShape(shape: Shape): Box | null {
  if (!shapeBoxes.has(shape)) shapeBoxes.set(shape, shapeBounds(shape));
  return shapeBoxes.get(shape)!;
}

/** Alvos de conteúdos, na ordem dada (de baixo para cima); os grupos entram com a matriz aplicada e recursivos. */
export function snapTargets(contents: readonly FrameContent[]): SnapTargets {
  const points: Point[] = [];
  const vertices: Point[] = [];
  const segments: Segment[] = [];
  const boxes: Box[] = [];
  const add = (g: Geometry) => {
    for (const p of g.points) points.push(p);
    for (const p of g.vertices) vertices.push(p);
    for (const s of g.segments) segments.push(s);
  };
  for (const content of contents) {
    add(geometryOfShape(content.shape));
    const loose = boxOfShape(content.shape);
    if (loose) boxes.push(loose);
    for (const element of content.elements) {
      add(geometryOfPlaced(placedElement(element)));
      const box = groupBounds(element);
      if (box) boxes.push(box);
    }
  }
  return { points, vertices, segments, boxes };
}

/** Só a seleção: a parte solta onde está (floatingAtOffset) e os grupos selecionados; a caixa é a da seleção. */
export function selectionSnapTargets(content: FrameContent, sel: FrameSelection): SnapTargets {
  const shape = hasShapeParts(sel) ? floatingAtOffset(sel.lifted) : { edges: [] };
  const elements = sel.groups.map((i) => content.elements[i]).filter((e): e is FrameElement => !!e);
  const t = snapTargets([{ shape, elements }]);
  const box = selectionBox(content, sel);
  return { points: t.points, vertices: t.vertices, segments: t.segments, boxes: box ? [box] : [] };
}

/** Os pontos, arestas e caixa de toda a seleção do palco (joinSnapTargets de selectionSnapTargets de cada parte; boxes = [caixa de tudo]). */
export function stageSelectionSnapTargets(doc: Doc, sel: PlacedSelection): SnapTargets {
  let all: SnapTargets = { points: [], vertices: [], segments: [], boxes: [] };
  for (const part of stageParts(sel)) {
    const content = frameContentAt(doc, part.layer, stagePartFrame(sel, part));
    if (content) all = joinSnapTargets(all, selectionSnapTargets(content, part.selection));
  }
  const box = stageSelectionBox(doc, sel);
  return { ...all, boxes: box ? [box] : [] };
}

/** a e depois b (pontos, arestas e caixas). */
export function joinSnapTargets(a: SnapTargets, b: SnapTargets): SnapTargets {
  return { points: [...a.points, ...b.points], vertices: [...a.vertices, ...b.vertices], segments: [...a.segments, ...b.segments], boxes: [...a.boxes, ...b.boxes] };
}

/** O desenho sem as arestas com uma ponta em algum de `points`: as que andam com o canto remodelado ou com os pontos da Subselection. */
export function withoutEdgesAt(shape: Shape, points: readonly Point[]): Shape {
  const at = (p: Point) => points.some((q) => samePoint(p, q, 1e-6));
  return { edges: shape.edges.filter((e) => !(at(e.seg.a) || at(e.seg.b))) };
}

export interface StageSnapOptions {
  /** A seleção levantada no palco: a parte solta pode estar movida ou transformada e o documento ainda tem a original. */
  selection: PlacedSelection | null;
  /** false: a seleção não é alvo (mover). true: entra onde está no palco (ponto de transformação, desenho). */
  includeSelection: boolean;
  /** Troca o desenho solto de uma camada pelo do aperto, já sem as arestas que andam (remodelar, Subselection). */
  replaceShape?: { layer: number; shape: Shape };
}

/**
 * Alvos do que o palco mostra no quadro `frame`: camadas visíveis (trancadas também), de baixo para cima; na edição no lugar só
 * `editedLayer` (no documento focado ela tem o conteúdo do grupo; o esmaecido não é alvo).
 */
export function stageSnapTargets(doc: Doc, frame: number, editedLayer: number | null, opts: StageSnapOptions): SnapTargets {
  const layers = doc.timelines[0]!.layers;
  const contents: FrameContent[] = [];
  // A camada 0 é a do topo: de baixo para cima é do último índice para o primeiro.
  for (let i = layers.length - 1; i >= 0; i--) {
    if (editedLayer !== null && i !== editedLayer) continue;
    if (!layers[i]!.visible || isInterpolatedFrame(layers[i]!, frame)) continue;
    const content = frameContentAt(doc, i, frame);
    if (!content) continue;
    let shape = content.shape;
    let elements = content.elements;
    const sel = opts.selection;
    if (opts.replaceShape && opts.replaceShape.layer === i) shape = opts.replaceShape.shape;
    // Cada camada com parte da seleção tira ou põe a sua.
    const mine = partOn(sel, i, frame);
    if (mine) {
      const lifted = mine.lifted;
      if (!(opts.replaceShape && opts.replaceShape.layer === i) && lifted.floating.edges.length > 0) {
        shape = opts.includeSelection ? { edges: [...lifted.rest.edges, ...floatingAtOffset(lifted).edges] } : lifted.rest;
      }
      if (!opts.includeSelection && mine.groups.length) {
        const picked = new Set(mine.groups);
        elements = elements.filter((_, k) => !picked.has(k));
      }
    }
    contents.push({ shape, elements });
  }
  return snapTargets(contents);
}

// ---------- Snap to Objects: um ponto ----------

/** O ponto de `s` mais perto de `p`; nas retas horizontais e verticais a coordenada fixa sai exata (sem o resto do ponto flutuante). */
function nearestOn(s: Segment, p: Point): { point: Point; distance: number } {
  const c = closestPoint(s, p);
  if (!s.line) return { point: c.point, distance: c.distance };
  const point: Point = [s.a[0] === s.b[0] ? s.a[0] : c.point[0], s.a[1] === s.b[1] ? s.a[1] : c.point[1]];
  return { point, distance: dist(point, p) };
}

/** Pré-filtro: a caixa do segmento, alargada pelo raio, contém p. */
function mayReach(s: Segment, p: Point, radius: number): boolean {
  const b = hullBox(s);
  return p[0] >= b.minX - radius && p[0] <= b.maxX + radius && p[1] >= b.minY - radius && p[1] <= b.maxY + radius;
}

/**
 * Snap to Objects de p com raio `radius` (unidades do palco): um ponto preferido (ponta ou meio de aresta reta) a menos do raio
 * ganha de uma aresta mais perto; senão o ponto da aresta mais perto; senão p. Empate: o primeiro na ordem (diferença aceita 2).
 * `preferred` 'vertices': só as pontas são preferidas (o Pencil: o meio de uma reta a 5,9 px não ganhou da aresta a 3 px).
 */
export function snapToTargets(targets: SnapTargets, p: Point, radius: number, preferred: 'points' | 'vertices' = 'points', grid?: GridSnap): Snapped {
  const limit = radius - EPS;
  let best: Point | null = null;
  let bestDistance = limit;
  for (const q of targets[preferred]) {
    const d = dist(q, p);
    if (d < bestDistance) [best, bestDistance] = [q, d];
  }
  if (best) return { point: best, snapped: true };
  // Os cruzamentos das arestas com a linha da grade ficam abaixo dos vértices e acima do ponto da aresta.
  const crossing = grid ? gridCrossing(targets, p, radius, grid) : null;
  if (crossing) return { point: crossing, snapped: true };
  bestDistance = limit;
  for (const s of targets.segments) {
    if (!mayReach(s, p, radius)) continue;
    const c = nearestOn(s, p);
    if (c.distance < bestDistance) [best, bestDistance] = [c.point, c.distance];
  }
  return best ? { point: best, snapped: true } : { point: p, snapped: false };
}

/** O ponto da horizontal ou da vertical por `origin` mais perto de p, se a menos de `radius` (empate: a horizontal); null se nenhum. */
export function snapToAxes(origin: Point, p: Point, radius: number): Point | null {
  const horizontal = Math.abs(p[1] - origin[1]);
  const vertical = Math.abs(p[0] - origin[0]);
  const limit = radius - EPS;
  if (horizontal <= vertical) return horizontal < limit ? [p[0], origin[1]] : null;
  return vertical < limit ? [origin[0], p[1]] : null;
}

/**
 * O ponto da horizontal ou da vertical como resultado do snap. Só conta como grudado (o anel grande) se o ponto andou: com o mouse exatamente sobre o
 * eixo o anel fica livre (a reta de 24 px sem desvio, círculo de 6×6); o eixo conta como ter grudado para o Snap Align mesmo assim.
 */
const onAxis = (axis: Point, p: Point): Snapped => ({ point: axis, snapped: Math.abs(axis[0] - p[0]) > 1e-9 || Math.abs(axis[1] - p[1]) > 1e-9 });

// ---------- Snap to Guides ----------

/** As guias que atraem, na coordenada da vista; radius = px da precisão × pixel (unidades da vista). */
export interface GuideSnap {
  readonly horizontal: readonly number[];
  readonly vertical: readonly number[];
  readonly radius: number;
}

/** A guia mais perto de `v` a menos de `radius` (estrito, como o original: d < raio); empate: a primeira. null = nenhuma. */
function nearestGuide(list: readonly number[], v: number, radius: number): number | null {
  let best: number | null = null;
  let bestDistance = radius - EPS;
  for (const g of list) {
    const d = Math.abs(g - v);
    if (d < bestDistance) [best, bestDistance] = [g, d];
  }
  return best;
}

/**
 * Por eixo, a guia mais perto a menos de `radius` (rg-snap-acc0/1/2: d < 4, 10 ou 16 px de tela); horizontais mexem em y e verticais em x, e
 * perto do cruzamento grudam os dois. `x`/`y` dizem o que grudou. null ou undefined = nada.
 */
export function snapToGuides(guides: GuideSnap | null | undefined, p: Point): { readonly point: Point; readonly x: boolean; readonly y: boolean } {
  if (!guides) return { point: p, x: false, y: false };
  const gx = nearestGuide(guides.vertical, p[0], guides.radius);
  const gy = nearestGuide(guides.horizontal, p[1], guides.radius);
  return { point: [gx ?? p[0], gy ?? p[1]], x: gx !== null, y: gy !== null };
}

// ---------- Snap to Grid e Snap to Pixels ----------

/** Snap to Grid de um gesto, em unidades da vista. `origin` = onde fica o canto do palco; radius = px da Snap accuracy × pixel; null = Always Snap. */
export interface GridSnap {
  readonly origin: Point;
  readonly horizontal: number;
  readonly vertical: number;
  readonly radius: number | null;
}
/** Snap to Pixels: 0.5 = centro do pixel (traço ímpar), 0 = inteiro. */
export interface PixelSnap {
  readonly offset: 0 | 0.5;
}
/** Tudo o que gruda além dos alvos dos objetos. */
export interface PointSnaps {
  readonly guides?: GuideSnap;
  readonly grid?: GridSnap;
  readonly pixels?: PixelSnap;
}

/** A linha da grade mais perto de `v` num eixo (k = floor((v − o)/s + 0,5): o meio exato vai para a maior), no twip; null se a mais de `radius` (null = sempre). */
function gridLine(v: number, origin: number, spacing: number, radius: number | null): number | null {
  const k = Math.floor((v - origin) / spacing + 0.5);
  // O espaçamento é guardado no twip: k·s em twips inteiros tira o resto do ponto flutuante (12,35 · 3 = 37,05000000000001).
  const line = origin + Math.round(k * spacing * 20) / 20;
  return radius === null || Math.abs(line - v) < radius - EPS ? line : null;
}

/**
 * Por eixo, a linha mais perto a menos do raio (d < 4, 10 ou 16 px de tela, conforme gridAccuracy); perto de um cruzamento vão as
 * duas coordenadas; Always Snap (radius null) vai sempre ao cruzamento mais perto, o meio exato para a maior. Vale com a grade escondida e em
 * todo o plano. `x`/`y` dizem o que grudou.
 */
export function snapToGrid(grid: GridSnap | null | undefined, p: Point): { readonly point: Point; readonly x: boolean; readonly y: boolean } {
  if (!grid) return { point: p, x: false, y: false };
  const gx = gridLine(p[0], grid.origin[0], grid.horizontal, grid.radius);
  const gy = gridLine(p[1], grid.origin[1], grid.vertical, grid.radius);
  return { point: [gx ?? p[0], gy ?? p[1]], x: gx !== null, y: gy !== null };
}

/** offset 0,5: ceil(v) − 0,5 (10 → 9,5; 10,1..11 → 10,5); offset 0: floor(v + 0,5) (10,45 → 10; 10,5 → 11). Sem raio e em qualquer zoom. */
export function snapToPixels(pixels: PixelSnap, p: Point): Point {
  const one = (v: number) => (pixels.offset === 0.5 ? Math.ceil(v) - 0.5 : Math.floor(v + 0.5)) + 0;
  return [one(p[0]), one(p[1])];
}

/** O traço atual → o offset: hairline ou espessura arredondada ímpar (mínimo 1) → 0,5 (cobre o pixel inteiro); par ou sem traço → 0. */
export function pixelSnapOffset(stroke: Pick<Stroke, 'thickness'> | null | undefined): 0 | 0.5 {
  if (!stroke) return 0;
  if (stroke.thickness <= HAIRLINE_THICKNESS + 1e-9) return 0.5;
  return Math.max(1, Math.round(stroke.thickness)) % 2 === 1 ? 0.5 : 0;
}

/**
 * Os cruzamentos das arestas com a linha da grade mais perto de cada eixo (a menos do raio da grade naquele eixo): o ponto mais perto de `p`, a
 * menos de `radius` (o do Snap to Objects; distância comum, não por eixo). A coordenada da linha sai exata. null = nenhum.
 */
function gridCrossing(targets: SnapTargets, p: Point, radius: number, grid: GridSnap): Point | null {
  const limit = radius - EPS;
  const far = 1e6;
  const lx = gridLine(p[0], grid.origin[0], grid.horizontal, grid.radius);
  const ly = gridLine(p[1], grid.origin[1], grid.vertical, grid.radius);
  let best: Point | null = null;
  let bestDistance = limit;
  const lines: { line: number; vertical: boolean }[] = [];
  if (lx !== null) lines.push({ line: lx, vertical: true });
  if (ly !== null) lines.push({ line: ly, vertical: false });
  for (const { line, vertical } of lines) {
    const ray = vertical ? lineSeg([line, -far], [line, far]) : lineSeg([-far, line], [far, line]);
    for (const s of targets.segments) {
      if (!mayReach(s, p, radius)) continue;
      for (const hit of intersect(s, ray)) {
        const q: Point = vertical ? [line, hit.point[1]] : [hit.point[0], line];
        const d = dist(q, p);
        if (d < bestDistance) [best, bestDistance] = [q, d];
      }
    }
  }
  return best;
}

/**
 * A prioridade: (1) as guias a menos do raio decidem os eixos e a grade disputa só esses eixos (a mais perto
 * ganha, empate da grade; no outro eixo ela não age); (2) `objects()`; (3) a grade sozinha; (4) os pixels, só se nada grudou (sem mudar `snapped`).
 */
export function snapPointWith(snaps: PointSnaps | null | undefined, p: Point, objects: () => Snapped): Snapped {
  const g = snapToGuides(snaps?.guides, p);
  if (g.x || g.y) {
    const grid = snapToGrid(snaps?.grid, p);
    const x = grid.x && Math.abs(grid.point[0] - p[0]) <= Math.abs(g.point[0] - p[0]) + 1e-9 ? grid.point[0] : g.point[0];
    const y = grid.y && Math.abs(grid.point[1] - p[1]) <= Math.abs(g.point[1] - p[1]) + 1e-9 ? grid.point[1] : g.point[1];
    return { point: [g.x ? x : p[0], g.y ? y : p[1]], snapped: true };
  }
  const object = objects();
  if (object.snapped) return object;
  const grid = snapToGrid(snaps?.grid, p);
  if (grid.x || grid.y) return { point: grid.point, snapped: true };
  return snaps?.pixels ? { point: snapToPixels(snaps.pixels, p), snapped: false } : object;
}

/** Guia primeiro (rg-snap-priority): se um eixo grudou, o resultado é o das guias e o objeto não é consultado em eixo nenhum; senão `objects()`. */
export function guideFirst(guides: GuideSnap | null | undefined, p: Point, objects: () => Snapped): Snapped {
  return snapPointWith(guides ? { guides } : null, p, objects);
}

// ---------- Desenho ----------

/** O snap de um gesto de desenho; null = nem ímã nem guias. */
export interface DrawSnap {
  targets: SnapTargets;
  distances: SnapDistances;
  pixel: number;
  /** False = Snap to Objects desligado (os alvos e o eixo da Line não agem). Ausente = ligado. */
  objects?: false;
  /** Snap to Guides; ausente = sem guias. */
  guides?: GuideSnap;
  /** Snap to Grid; ausente = sem grade. */
  grid?: GridSnap;
  /** Snap to Pixels; ausente = desligado. */
  pixels?: PixelSnap;
}

const free = (p: Point): Snapped => ({ point: p, snapped: false });

/** O Snap to Objects de um ponto no DrawSnap (nada com `objects: false`). */
const drawObjects = (snap: DrawSnap, p: Point): Snapped => (snap.objects === false ? free(p) : snapToTargets(snap.targets, p, snap.distances.objects * snap.pixel, 'points', snap.grid));

const drawSnaps = (snap: DrawSnap): PointSnaps => ({ guides: snap.guides, grid: snap.grid, pixels: snap.pixels });

/** Começo da Line, do Rectangle e do Oval e cada clique da Pen: as guias, os objetos, a grade e os pixels (snapPointWith). */
export function snapDrawStart(snap: DrawSnap | null, p: Point): Snapped {
  return snap ? snapPointWith(drawSnaps(snap), p, () => drawObjects(snap, p)) : free(p);
}

/**
 * Com Shift o fim da Line está preso a um múltiplo de 45° (`held`). Se alguma aresta fica a menos do raio dele, o fim escorrega pelo raio
 * até o cruzamento com ela, o mais perto de `held` (de (340,62) o fim foi para (300; 101,95), no lado, e não para o canto
 * (300,100), que está fora do raio de 45°). null = nenhum cruzamento.
 */
function slideAlongRay(targets: SnapTargets, start: Point, held: Point, p: Point, radius: number): Point | null {
  // Sem o mouse ter saído do começo não há raio: um clique com Shift não desenha nada.
  if (dist(start, p) < 1e-9) return null;
  // A direção é o múltiplo de 45° exato (não a de `held`, que constrainLine arredonda em 1e-6).
  const step = Math.PI / 4;
  const angle = Math.round(Math.atan2(p[1] - start[1], p[0] - start[0]) / step) * step;
  const dir: Point = [Math.cos(angle), Math.sin(angle)];
  const far = 1e5;
  const ray = lineSeg([start[0] - dir[0] * far, start[1] - dir[1] * far], [start[0] + dir[0] * far, start[1] + dir[1] * far]);
  let best: Point | null = null;
  let bestDistance = Infinity;
  for (const s of targets.segments) {
    if (!mayReach(s, held, radius) || nearestOn(s, held).distance >= radius - EPS) continue;
    // Uma reta paralela ao raio (o lado sobre o qual ele corre) não tem cruzamento: só as pontas dela, que não são onde o raio "encontra" a aresta.
    if (s.line && Math.abs(dir[0] * (s.b[1] - s.a[1]) - dir[1] * (s.b[0] - s.a[0])) < 1e-9 * Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1])) continue;
    for (const hit of intersect(s, ray)) {
      const d = dist(hit.point, held);
      if (d < bestDistance) [best, bestDistance] = [hit.point, d];
    }
  }
  return best;
}

/**
 * O fim do arraste de uma ferramenta de desenho, com o Shift de agora. Line: o objeto; senão a horizontal ou a vertical por `start`;
 * com Shift, preso em 45° e escorregando até a aresta que está a menos do raio dele. Rectangle e Oval: só o objeto (sem eixo); com
 * Shift o Shift decide e o fim não gruda. Nunca alinha caixas. `snap` null = ímã desligado: o ponto, preso pelo Shift.
 */
export function snapDrawEnd(snap: DrawSnap | null, tool: 'line' | 'rectangle' | 'oval', start: Point, p: Point, shift: boolean): Snapped {
  const held = shift ? (tool === 'line' ? constrainLine(start, p) : constrainBox(start, p)) : p;
  if (!snap) return { point: held, snapped: false };
  const radius = snap.distances.objects * snap.pixel;
  // Com Shift o Shift decide (as guias não agem, como os alvos; nem a grade nem os pixels); sem Shift a guia vence o objeto e o eixo.
  if (tool !== 'line') return shift ? { point: held, snapped: false } : snapPointWith(drawSnaps(snap), p, () => drawObjects(snap, p));
  if (shift) {
    const slid = snap.objects === false ? null : slideAlongRay(snap.targets, start, held, p, radius);
    return slid ? { point: slid, snapped: true } : { point: held, snapped: false };
  }
  // Guia → objeto → grade → eixo de onde saiu → pixels (o eixo só age sem nada antes e deixa os pixels de fora).
  const first = snapPointWith({ guides: snap.guides, grid: snap.grid }, p, () => drawObjects(snap, p));
  if (first.snapped) return first;
  const axis = snap.objects === false ? null : snapToAxes(start, p, radius);
  if (axis) return onAxis(axis, p);
  return snap.pixels ? { point: snapToPixels(snap.pixels, p), snapped: false } : free(p);
}

// ---------- Mover com a Selection ----------

const centerOf = (b: Box): Point => [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2];
/** O centro de uma caixa. */
export const boxCenter = centerOf;

/**
 * O ponto da seleção que gruda ao mover, procurado no aperto perto do mouse (`press`) com o raio R maior que o do snap: (1) o ponto
 * preferido de `own` mais perto, se a menos de R; (2) senão o mais perto entre o ponto das arestas de `own` e `center` (o centro da
 * caixa), se a menos de R; (3) senão o próprio mouse.
 */
export function moveSnapSource(own: SnapTargets, center: Point | null, press: Point, radius: number): Point {
  const limit = radius - EPS;
  let best: Point | null = null;
  let bestDistance = limit;
  for (const q of own.points) {
    const d = dist(q, press);
    if (d < bestDistance) [best, bestDistance] = [q, d];
  }
  if (best) return best;
  bestDistance = limit;
  for (const s of own.segments) {
    if (!mayReach(s, press, radius)) continue;
    const c = nearestOn(s, press);
    if (c.distance < bestDistance) [best, bestDistance] = [c.point, c.distance];
  }
  if (center && dist(center, press) < bestDistance) best = center;
  return best ?? press;
}

/**
 * A seleção é exatamente uma instância (sem parte solta, um elemento com `instance`): o ponto que gruda ao mover é o ponto de transformação dela
 * no palco, de onde quer que o mouse a pegue (drag-corner). null nos outros casos (o chamador segue com moveSnapSource).
 */
export function instanceMoveSource(content: FrameContent, sel: FrameSelection): Point | null {
  if (sel.groups.length !== 1 || hasShapeParts(sel)) return null;
  if (!content.elements[sel.groups[0]!]?.instance) return null;
  return elementTransformView(content, sel)?.pivot ?? null;
}

/** Uma linha do Snap Align: horizontal ou vertical, em coordenadas do palco. */
export interface AlignGuide {
  from: Point;
  to: Point;
}

interface AlignCandidate {
  /** O que a seleção anda para a borda dela encostar na do outro. */
  diff: number;
  /** Onde fica a linha. */
  line: number;
  /** O outro objeto (null = a borda do palco). */
  other: Box | null;
  /** Alinhamento dos centros (a linha passa só 10 px de tela além dos dois objetos). */
  center?: true;
}

/** Linhas que passam o comprimento dos dois objetos juntos em 20%, no mínimo 20 px de tela. */
const GUIDE_EXTRA = 0.2;
const GUIDE_MIN_PX = 20;
/** A linha dos centros passa 10 px de tela além dos dois objetos (os dois casos medidos). */
const CENTER_EXTRA_PX = 10;

/**
 * Snap Align da caixa da seleção já deslocada: por eixo uma linha, a da borda mais perto (até `tolerance`), contra as bordas dos outros
 * objetos (mesmo lado e lado oposto) e contra a borda do palco; centros não (padrão da caixa Edit Snapping). Empate de distância: a
 * borda de cima ou da esquerda; vários objetos na mesma borda: o primeiro da pilha; um objeto no mesmo eixo ganha do palco. Devolve o
 * deslocamento que encosta as bordas e as linhas; `pixel` só dá o mínimo de tela do comprimento delas. `align` (Edit Snapping avançado):
 * Stage border B troca a borda do palco pela linha a B px dela, Object spacing H/V acrescenta uma posição a H/V px da borda oposta do outro
 * objeto (o encosto continua) e os centros alinham como mais um candidato; sem `align` é o de antes.
 */
/** O palco do Snap Align: tamanho e, com a vista deslocada (edição no lugar de símbolo), onde fica o canto dele. */
export interface StageEdges {
  readonly width: number;
  readonly height: number;
  readonly origin?: Point;
}

export function snapAlign(
  box: Box,
  others: readonly Box[],
  stage: StageEdges | null,
  tolerance: number,
  pixel: number,
  align?: SnapAlignSettings,
): { shift: Point; guides: AlignGuide[] } {
  // Null = sem borda de palco (edição isolada); `origin` = o canto do palco nas coordenadas da vista (no lugar).
  const [ox, oy] = stage?.origin ?? [0, 0];
  // Stage border B encolhe a caixa do palco em B (com B > 0 a borda em 0 deixa de alinhar).
  const b = align?.stageBorder ?? 0;
  const stageBox: Box | null = stage ? { minX: ox + b, minY: oy + b, maxX: ox + stage.width - b, maxY: oy + stage.height - b } : null;
  const axis = (horizontalLine: boolean): AlignCandidate | null => {
    const [lo, hi] = horizontalLine ? [box.minY, box.maxY] : [box.minX, box.maxX];
    const edgesOf = (b: Box) => (horizontalLine ? [b.minY, b.maxY] : [b.minX, b.maxX]);
    const spacing = horizontalLine ? (align?.spacingV ?? 0) : (align?.spacingH ?? 0);
    const centers = horizontalLine ? !!align?.hCenter : !!align?.vCenter;
    const best = (list: readonly Box[], isStage: boolean): AlignCandidate | null => {
      let found: AlignCandidate | null = null;
      const offer = (own: number, edge: number, other: Box, center?: true) => {
        const diff = edge - own;
        if (Math.abs(diff) > tolerance + EPS) return;
        const better =
          !found ||
          Math.abs(diff) < Math.abs(found.diff) - 1e-6 ||
          (Math.abs(Math.abs(diff) - Math.abs(found.diff)) <= 1e-6 && edge < found.line - 1e-6);
        if (better) found = { diff, line: edge, other: isStage ? null : other, ...(center ? { center } : {}) };
      };
      for (const other of list) {
        for (const edge of edgesOf(other)) {
          for (const own of [lo, hi]) offer(own, edge, other);
        }
        if (isStage) continue;
        const [olo, ohi] = edgesOf(other);
        // Object spacing: a borda de cá a `spacing` da borda oposta do outro (o encosto, 0 px, continua valendo acima).
        if (spacing > 0) {
          offer(lo, ohi! + spacing, other);
          offer(hi, olo! - spacing, other);
        }
        if (centers) offer((lo + hi) / 2, (olo! + ohi!) / 2, other, true);
      }
      return found;
    };
    return best(others, false) ?? (stageBox ? best([stageBox], true) : null);
  };
  // A linha horizontal alinha o eixo y (topo e base); a vertical, o eixo x.
  const y = axis(true);
  const x = axis(false);
  const shift: Point = [x?.diff ?? 0, y?.diff ?? 0];
  const aligned: Box = { minX: box.minX + shift[0], minY: box.minY + shift[1], maxX: box.maxX + shift[0], maxY: box.maxY + shift[1] };
  const extend = (lo: number, hi: number, center?: true) => (center ? CENTER_EXTRA_PX * pixel : Math.max(GUIDE_EXTRA * (hi - lo), GUIDE_MIN_PX * pixel));
  const guides: AlignGuide[] = [];
  if (x) {
    const lo = Math.min(aligned.minY, x.other?.minY ?? Infinity);
    const hi = Math.max(aligned.maxY, x.other?.maxY ?? -Infinity);
    const more = extend(lo, hi, x.center);
    guides.push({ from: [x.line, lo - more], to: [x.line, hi + more] });
  }
  if (y) {
    const lo = Math.min(aligned.minX, y.other?.minX ?? Infinity);
    const hi = Math.max(aligned.maxX, y.other?.maxX ?? -Infinity);
    const more = extend(lo, hi, y.center);
    guides.push({ from: [lo - more, y.line], to: [hi + more, y.line] });
  }
  return { shift, guides };
}

export interface MoveSnapInput {
  /** Tudo menos a seleção. */
  others: SnapTargets;
  /** `moveSnapSource` do aperto: o ponto da seleção que gruda. */
  source: Point;
  /** `selectionBox` do aperto (sem o deslocamento). */
  box: Box | null;
  stage: StageEdges | null;
  /** Mouse − aperto. */
  delta: Point;
  settings: SnapSettings;
  distances: SnapDistances;
  pixel: number;
  /** Gruda `source + delta` antes do Snap to Objects; com guia o Snap Align não age. */
  guides?: GuideSnap;
  /** Snap to Grid (depois do eixo de onde saiu; grudada, o Snap Align não age). */
  grid?: GridSnap;
  /** Snap to Pixels (só quando nada mais grudou nem alinhou). */
  pixels?: PixelSnap;
  /** Stage border, Object spacing e centros do Snap Align. */
  align?: SnapAlignSettings;
}

export interface MoveSnap {
  /** No twip: o que vai para moveFrameSelection e duplicateFrameSelection. */
  offset: Point;
  /** source + offset; `snapped` = o Snap to Objects (ou o eixo) grudou. */
  ring: Snapped;
  /** Só quando o Snap Align agiu. */
  guides: readonly AlignGuide[];
}

/**
 * `source + delta` gruda nos alvos (Snap to Objects); senão na horizontal ou na vertical de `source` (o arraste quase reto anda só no
 * eixo); se nada grudou e o Snap Align está ligado, as bordas da caixa deslocada alinham (com o ímã ligado o Snap Align só
 * age quando o Snap to Objects não grudou, e o eixo conta como ter grudado).
 */
export function snapMove(input: MoveSnapInput): MoveSnap {
  const { source, delta, settings, distances, pixel } = input;
  const target: Point = [source[0] + delta[0], source[1] + delta[1]];
  let offset: Point = delta;
  let ring: Snapped = { point: target, snapped: false };
  // `grabbed`: o Snap to Objects (ou o eixo, mesmo sem andar) agiu; então o Snap Align não age.
  let grabbed = false;
  const guide = snapToGuides(input.guides, target);
  if (guide.x || guide.y) {
    // A guia vence o Snap to Objects e o Snap Align; o eixo que não grudou fica livre. a grade disputa os eixos da guia.
    ring = snapPointWith({ guides: input.guides, grid: input.grid }, target, () => free(target));
    grabbed = true;
    offset = [ring.point[0] - source[0], ring.point[1] - source[1]];
  } else {
    if (settings.snapToObjects) {
      const radius = distances.objects * pixel;
      const object = snapToTargets(input.others, target, radius, 'points', input.grid);
      const axis = object.snapped ? null : snapToAxes(source, target, radius);
      if (object.snapped) ring = object;
      else if (axis) ring = onAxis(axis, target);
      grabbed = object.snapped || !!axis;
    }
    // A grade vem depois do eixo de onde saiu; ter grudado nela conta como ter grudado (o Snap Align não age).
    const grid = grabbed ? null : snapToGrid(input.grid, target);
    if (grid && (grid.x || grid.y)) {
      ring = { point: grid.point, snapped: true };
      grabbed = true;
    }
    if (grabbed) offset = [ring.point[0] - source[0], ring.point[1] - source[1]];
  }
  let guides: readonly AlignGuide[] = [];
  if (!grabbed && settings.snapAlign && input.box) {
    const moved: Box = { minX: input.box.minX + delta[0], minY: input.box.minY + delta[1], maxX: input.box.maxX + delta[0], maxY: input.box.maxY + delta[1] };
    const align = snapAlign(moved, input.others.boxes, input.stage, distances.align * pixel, pixel, input.align);
    offset = [delta[0] + align.shift[0], delta[1] + align.shift[1]];
    guides = align.guides;
  }
  // Snap to Pixels, sem raio, só quando nada grudou nem alinhou; o anel continua o pequeno (snapped não muda).
  if (!grabbed && !guides.length && input.pixels) {
    const point = snapToPixels(input.pixels, target);
    offset = [point[0] - source[0], point[1] - source[1]];
  }
  const quantized = quantize(offset);
  return { offset: quantized, ring: { point: [source[0] + quantized[0], source[1] + quantized[1]], snapped: ring.snapped }, guides };
}

// ---------- Free Transform ----------

/** O passo do giro que o ímã procura (a cada 15°). */
const ROTATION_STEP = 15;

/**
 * Giro: k é o múltiplo de 15° mais perto de `degrees`; se o mouse (`corner + delta`) ficar a menos de `radius` da posição que ele teria
 * girado até k em volta de `center` (mesma distância do centro: o limite é em pixels, não em graus), vale k; senão
 * `degrees`. `corner` é o canto agarrado e `degrees` o ângulo livre que o gesto daria.
 */
export function snapRotation(corner: Point, center: Point, delta: Point, degrees: number, radius: number): number {
  const k = Math.round(degrees / ROTATION_STEP) * ROTATION_STEP;
  if (k === degrees) return degrees;
  const to: Point = [corner[0] + delta[0] - center[0], corner[1] + delta[1] - center[1]];
  const turn = ((k - degrees) * Math.PI) / 180;
  const held: Point = [to[0] * Math.cos(turn) - to[1] * Math.sin(turn), to[0] * Math.sin(turn) + to[1] * Math.cos(turn)];
  return dist(held, to) < radius - EPS ? k : degrees;
}

/**
 * Ponto de transformação: os alvos mais o centro e os meios dos lados de `box` (pontos preferidos); senão a aresta mais perto; senão a
 * horizontal ou a vertical de `from` (onde o ponto saiu); senão p.
 */
export function snapPivot(targets: SnapTargets, box: Quad, from: Point, p: Point, radius: number, snaps?: PointSnaps): Snapped {
  const [tl, tr, br, bl] = box;
  const extra: Point[] = [mid(tl, br), mid(tl, tr), mid(tr, br), mid(bl, br), mid(tl, bl)];
  // Guia → objeto → grade → eixo de onde saiu → pixels (a grade ganha do eixo, como na Line).
  const first = snapPointWith({ guides: snaps?.guides, grid: snaps?.grid }, p, () => snapToTargets({ ...targets, points: [...targets.points, ...extra] }, p, radius, 'points', snaps?.grid));
  if (first.snapped) return first;
  const axis = snapToAxes(from, p, radius);
  if (axis) return onAxis(axis, p);
  return snaps?.pixels ? { point: snapToPixels(snaps.pixels, p), snapped: false } : free(p);
}

// ---------- Remodelar ----------

/** O desenho sem o que anda no remodelar: no canto, as arestas com ponta nele; na borda, a aresta entortada (as vizinhas ficam e são alvo). */
export function reshapeSnapShape(base: Shape, target: ReshapeTarget): Shape {
  if (target.kind === 'vertex') return withoutEdgesAt(base, [target.vertex]);
  return { edges: base.edges.filter((_, i) => i !== target.edge) };
}

/**
 * Remodelar: o canto (vertex + delta) ou o ponto agarrado da borda (o da aresta em `t`, o mesmo que entortar move) gruda; devolve o
 * delta corrigido. `targets` já está sem as arestas que andam (`reshapeSnapShape`). `ring` só no canto (ao entortar não há círculo).
 */
export function snapReshape(base: Shape, target: ReshapeTarget, delta: Point, targets: SnapTargets, radius: number, snaps?: PointSnaps): { delta: Point; ring: Snapped | null } {
  const grabbed = target.kind === 'vertex' ? target.vertex : pointAt(base.edges[target.edge]!.seg, target.t);
  const mouse: Point = [grabbed[0] + delta[0], grabbed[1] + delta[1]];
  const s = snapPointWith(snaps, mouse, () => snapToTargets(targets, mouse, radius, 'points', snaps?.grid));
  // Os pixels movem o ponto sem `snapped`: o delta segue o ponto, não o anel.
  const moved = s.snapped || s.point[0] !== mouse[0] || s.point[1] !== mouse[1];
  const next: Point = moved ? [s.point[0] - grabbed[0], s.point[1] - grabbed[1]] : delta;
  return { delta: next, ring: target.kind === 'vertex' ? s : null };
}
