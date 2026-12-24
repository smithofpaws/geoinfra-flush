// Export HTML Canvas: o pré-cálculo. Cada timeline usada (as cenas e os símbolos alcançáveis) é avaliada quadro a quadro com as mesmas funções do palco (exportShownLayer, shownLayerAt,
// symbolFrameContent: tweens, easing, Shape Tween com hints, guias, Looping do Graphic) e vira tabelas sem repetição: cada caminho, cada pintura, cada forma, cada elemento e cada quadro uma vez só,
// com os números arredondados abaixo do visível (movie.ts). A página só escolhe o quadro de cada timeline e desenha. Não há o que comparar com o original (extensão do Flush).
// Puro: não muta o documento; o mesmo documento dá o mesmo JSON (a ordem das tabelas é a do primeiro uso).

import { exportMaskRoles, exportShownLayer, exportTimeline } from '../exportImage';
import { guideLayerOf } from '../guidePath';
import { isBlankKeyframe, timelineFrameCount, type Doc, type FrameContent, type FrameElement, type SymbolItem, type Timeline } from '../document';
import { isEmptyInstance, isLoopBlank } from '../group';
import { convertHatchDocument } from '../hatchConvert';
import { isFolder } from '../layers';
import { shownLayerAt, symbolFrameContent, symbolFrameCount } from '../looping';
import { screenTimeline } from '../screenTree';
import { isTweenFrame, type TweenFrame } from '../shapeTween';
import { slideShowNotes, slideShowPlan, type SlideShowPlan } from '../slideshow';
import { emptyShape } from '../shape';
import { clipSoundCarriers } from './sounds';
import type { Gradient } from '../gradient';
import type { Segment } from '../geometry';
import { MISSING_BITMAP_FILL_COLOR } from '../bitmapFill';
import { BITMAP_FILL_SAMPLE, type BitmapFill, type Fill, type Shape, type Stroke } from '../shape';
import type { TextField } from '../text/field';
import { withoutVideos } from '../embeddedVideo';
import {
  HTML_EXACT_CURVE,
  HTML_EXACT_LINE,
  HTML_MOVIE_VERSION,
  htmlPathAt,
  toCoord,
  toHtmlMatrix,
  type HtmlBirths,
  type HtmlBitmapPaint, type HtmlElement,
  type HtmlFillRecord,
  type HtmlGradient,
  type HtmlMovie,
  type HtmlPaint,
  type HtmlSlides,
  type HtmlStrokeRecord,
} from './movie';

/**
 * O que o filme não faz como o palco do original e o Output conta: Input vira texto parado, link não abre, Track as Menu Item age como botão, o tween de dentro de um símbolo mostra o keyframe,
 * o script de uma tela de apresentação não roda e a tela com parâmetros de navegação fora da fábrica toca com os de fábrica.
 */
export type HtmlApproximation = 'inputText' | 'textLink' | 'menuItem' | 'innerTween' | 'screenScript' | 'screenParams' | 'streamSound' | 'innerSound' | 'screenSound';

export interface HtmlBuildReport {
  /** Quadros do filme (Σ max(1, quadros) das cenas) e quadros guardados (frames.length). */
  readonly movieFrames: number;
  readonly storedFrames: number;
  readonly symbolFrames: number;
  /** As timelines do filme: as cenas e, numa apresentação, as telas. */
  readonly scenes: number;
  readonly paths: number;
  readonly paints: number;
  readonly approximations: Readonly<Partial<Record<HtmlApproximation, number>>>;
  /** Só numa apresentação: as paradas da navegação e as telas. */
  readonly slides?: { readonly stops: number; readonly screens: number };
}

/** O filme sem bitmaps nem fontes (as dependências do renderer as acrescentam), os bitmaps e os campos usados, e o relatório. */
export interface HtmlBuild {
  /** Numa apresentação, `slides` ainda sem `number` (é opção da exportação, não do documento). */
  readonly movie: Omit<HtmlMovie, 'bitmaps' | 'fonts' | 'fit' | 'slides'> & { readonly slides?: Omit<HtmlSlides, 'number'> };
  /** Os ids das mídias de bitmap usadas, na ordem de `movie.bitmaps` (o índice de um elemento 'b'). */
  readonly bitmapIds: readonly string[];
  /** Os campos de texto da tabela `texts`, na mesma ordem. */
  readonly fields: readonly TextField[];
  readonly report: HtmlBuildReport;
}

const findItem = (library: readonly SymbolItem[], id: string): SymbolItem | undefined => library.find((i) => i.id === id);
const hasContent = (c: FrameContent): boolean => c.shape.edges.length > 0 || c.elements.length > 0;

/**
 * As timelines do filme, na ordem: as cenas do documento comum e, numa apresentação, a de cada tela na pré-ordem (a atual é doc.timelines[0]). `name` = o da cena ou o da tela. Cada uma toca por
 * si: numa apresentação todas ao mesmo tempo, em loop.
 */
function movieTimelines(doc: Doc, plan: SlideShowPlan | null): readonly { readonly name: string; readonly timeline: Timeline }[] {
  if (!plan) return doc.timelines.map((timeline) => ({ name: timeline.name, timeline }));
  return plan.screens.map((s) => ({ name: s.name, timeline: screenTimeline(doc, s.id) ?? { name: s.name, layers: [] } }));
}

/** Algum quadro do símbolo tem desenho (o quadro vazio de um símbolo assim não desenha nada; símbolo sem desenho algum continua com o circulinho). */
const symbolDrawsSomewhere = (item: SymbolItem): boolean => item.timeline.layers.some((l) => !isFolder(l) && l.keyframes.some((k) => !isBlankKeyframe(k)));

/** A instância é um Movie Clip ou um Button (o tipo da instância) de um símbolo que existe: o conteúdo dela vem da tabela de símbolos. */
const isTabled = (e: FrameElement, library: readonly SymbolItem[]): boolean => !!e.instance && e.instance.type !== 'graphic' && !!findItem(library, e.instance.symbolId);

/**
 * Os Movie Clips vivos de uma lista de elementos: caminho → símbolo. Entra em grupos, Drawing Objects e no conteúdo mostrado dos Graphics; o conteúdo de um Movie Clip ou Button
 * vem da tabela de símbolos (o player o percorre quadro a quadro).
 */
function clipsIn(elements: readonly FrameElement[], base: string, library: readonly SymbolItem[], out: Map<string, string>): void {
  elements.forEach((e, j) => {
    if (e.bitmap || e.text) return;
    const path = htmlPathAt(base, j);
    if (isTabled(e, library)) {
      if (e.instance!.type === 'movieClip') out.set(path, e.instance!.symbolId);
      return;
    }
    clipsIn(e.elements, path, library, out);
  });
}

/** Os símbolos (Movie Clip ou Button) que uma lista de elementos usa, na ordem de aparição, através de grupos e conteúdos de Graphic. */
function tabledIn(elements: readonly FrameElement[], library: readonly SymbolItem[], out: Set<string>): void {
  for (const e of elements) {
    if (e.bitmap || e.text) continue;
    if (isTabled(e, library)) out.add(e.instance!.symbolId);
    else tabledIn(e.elements, library, out);
  }
}

/** As linhas de uma cena que o filme guarda: as que o Export Image pinta e as máscaras de que algum papel 'clipped' tira o corte. */
interface SceneRows {
  readonly exported: ReturnType<typeof exportTimeline>;
  readonly roles: readonly number[];
  readonly drawn: readonly (0 | 1)[];
  readonly maskSource: ReadonlySet<number>;
  readonly count: number;
}

function sceneRows(timeline: Doc['timelines'][number]): SceneRows {
  const exported = exportTimeline(timeline);
  const kinds = exportMaskRoles(exported);
  const maskSource = new Set<number>();
  const roles = kinds.map((role) => {
    if (role.kind === 'clipped') {
      maskSource.add(role.mask);
      return role.mask;
    }
    return role.kind === 'hidden' ? -2 : -1;
  });
  const drawn = exported.layers.map((layer, i): 0 | 1 => (!isFolder(layer) && layer.visible && kinds[i]!.kind !== 'hidden' ? 1 : 0));
  return { exported, roles, drawn, maskSource, count: Math.max(1, timelineFrameCount(timeline)) };
}

/** O que a linha `i` guarda no quadro `f`: o que o Export Image pinta; na máscara que só corta, o conteúdo sem a limpeza das instâncias vazias (o que o maskClipAt vê). */
function rowShown(rows: SceneRows, i: number, f: number, library: readonly SymbolItem[]): FrameContent | TweenFrame | null {
  if (rows.drawn[i]) return exportShownLayer(rows.exported, i, f, library);
  const layer = rows.exported.layers[i]!;
  return rows.maskSource.has(i) && !isFolder(layer) ? shownLayerAt(layer, f, library) : null;
}

type Carries = ReturnType<typeof clipSoundCarriers>;

/** As instâncias sem desenho no quadro `f` da linha `i` que levam som de Movie Clip: o Export Image as tira, e sem elas o clipe não tocaria. */
function silentRow(rows: SceneRows, i: number, f: number, library: readonly SymbolItem[], carries: Carries): FrameContent | null {
  const layer = rows.exported.layers[i]!;
  const shown = shownLayerAt(layer, f, library, f, guideLayerOf(rows.exported, i));
  if (!shown || isTweenFrame(shown)) return null;
  const elements = shown.elements.filter((e) => e.instance && isEmptyInstance(e) && carries(e.instance.symbolId, e.instance.type));
  return elements.length > 0 ? { shape: emptyShape(), elements } : null;
}

/** As linhas desenhadas que ganham, no fim, uma linha a mais que não se pinta (a máscara que só corta já guarda as vazias). Sem `carries`, nenhuma. */
function silentRows(rows: SceneRows, library: readonly SymbolItem[], carries: Carries | null): number[] {
  if (!carries) return [];
  return rows.exported.layers.flatMap((layer, i) => {
    const may = rows.drawn[i] && layer.keyframes.some((k) => k.elements.some((e) => e.instance && carries(e.instance.symbolId, e.instance.type)));
    if (!may) return [];
    for (let f = 0; f < rows.count; f++) if (silentRow(rows, i, f, library, carries)) return [i];
    return [];
  });
}

const carriersFor = (doc: Doc, clipSounds: boolean): Carries | null => (clipSounds ? clipSoundCarriers(doc) : null);

/** Quantos passos o buildHtmlMovieSteps dá, por documento: o percurso dos símbolos alcançáveis é o mesmo do build, sem montar as tabelas. */
const stepsMemo = new WeakMap<Doc, number>();
const soundStepsMemo = new WeakMap<Doc, number>();

/** Os quadros da raiz + os dos símbolos alcançáveis usados como Movie Clip ou Button. */
export function htmlBuildSteps(doc: Doc, clipSounds = false): number {
  const memo = clipSounds ? soundStepsMemo : stepsMemo;
  const hit = memo.get(doc);
  if (hit !== undefined) return hit;
  const library = doc.library ?? [];
  let steps = 0;
  const seen = new Set<string>();
  const queue: string[] = [];
  const found = new Set<string>();
  const plan = slideShowPlan(doc);
  const carries = carriersFor(doc, clipSounds);
  for (const { timeline } of movieTimelines(doc, plan)) {
    const rows = sceneRows(timeline);
    steps += rows.count;
    for (const i of silentRows(rows, library, carries)) {
      for (let f = 0; f < rows.count; f++) tabledIn(silentRow(rows, i, f, library, carries!)?.elements ?? [], library, found);
    }
    for (let f = 0; f < rows.count; f++) {
      for (let i = 0; i < rows.exported.layers.length; i++) {
        const shown = rowShown(rows, i, f, library);
        if (shown && !isTweenFrame(shown)) tabledIn(shown.elements, library, found);
      }
      for (const id of found) if (!seen.has(id)) (seen.add(id), queue.push(id));
      found.clear();
    }
  }
  for (let q = 0; q < queue.length; q++) {
    const item = findItem(library, queue[q]!)!;
    const n = symbolFrameCount(item);
    steps += n;
    for (let p = 0; p < n; p++) tabledIn(symbolFrameContent(item, p, library).elements, library, found);
    for (const id of found) if (!seen.has(id)) (seen.add(id), queue.push(id));
    found.clear();
  }
  memo.set(doc, steps);
  return steps;
}

/** Os campos de texto sem `recolor` (só desenho, nunca no documento): o que a página guarda e a chave da tabela. */
const withoutRecolor = (field: TextField): TextField => {
  if (!field.recolor) return field;
  const { recolor: _recolor, ...rest } = field;
  return rest;
};

/** Um símbolo tem um trecho de tween (Classic ou Shape) que o palco do original interpolaria e o Flush mostra pelo keyframe (symbolFrameContent). */
const hasInnerTween = (item: SymbolItem): boolean => item.timeline.layers.some((l) => !isFolder(l) && l.layerType !== 'guide' && l.keyframes.some((k) => k.tween !== 'none' && k.duration > 1));

/** As tabelas em montagem: cada entrada primeiro pela identidade do objeto (WeakMap) e depois pela forma já arredondada (chave em texto). */
class Tables {
  readonly paths: number[][] = [];
  readonly paints: HtmlPaint[] = [];
  readonly shapes: { p: number; s: number[] }[] = [];
  readonly tweens: { f: [number, number][]; s: number }[] = [];
  readonly texts: TextField[] = [];
  readonly elements: HtmlElement[] = [];
  readonly contents: { s: number; e: number[] }[] = [];
  readonly symbols: { id: string; frames: number[]; births: HtmlBirths[] }[] = [];
  readonly bitmapIds: string[] = [];
  readonly used = new Set<string>();
  readonly queue: number[] = [];

  private readonly pathKeys = new Map<string, number>();
  private readonly paintKeys = new Map<string, number>();
  private readonly paintObjects = new WeakMap<object, number>();
  private readonly shapeKeys = new Map<string, number>();
  private readonly shapeObjects = new WeakMap<Shape, number>();
  private readonly exactShapeObjects = new WeakMap<Shape, number>();
  private readonly tweenKeys = new Map<string, number>();
  private readonly tweenObjects = new WeakMap<TweenFrame, number>();
  private readonly textKeys = new Map<string, number>();
  private readonly textObjects = new WeakMap<TextField, number>();
  private readonly elementKeys = new Map<string, number>();
  private readonly elementObjects = new WeakMap<FrameElement, number>();
  private readonly contentKeys = new Map<string, number>();
  private readonly contentObjects = new WeakMap<object, number>();
  private readonly symbolKeys = new Map<string, number>();
  private readonly bitmapKeys = new Map<string, number>();

  constructor(
    private readonly library: readonly SymbolItem[],
    private readonly media: ReadonlySet<string>,
  ) {}

  /** Põe `value` na tabela pela chave (a forma arredondada) e devolve o índice. */
  private intern<T>(table: T[], keys: Map<string, number>, key: string, value: () => T): number {
    const hit = keys.get(key);
    if (hit !== undefined) return hit;
    table.push(value());
    keys.set(key, table.length - 1);
    return table.length - 1;
  }

  private gradient(g: Gradient): HtmlGradient {
    return { kind: g.kind, stops: g.stops, overflow: g.overflow, linearRGB: g.linearRGB, matrix: toHtmlMatrix(g.matrix), ...(g.focalPoint ? { focalPoint: g.focalPoint } : {}) };
  }

  private fillRecord(f: Fill): HtmlFillRecord {
    // A hachura vai inteira (a página desenha a pronta como o palco); a de símbolo já chegou aqui como forma (buildHtmlMovieSteps).
    if (f.bitmap) return this.bitmapRecord(f.bitmap);
    return { color: f.color, ...(f.gradient ? { gradient: this.gradient(f.gradient) } : {}), ...(f.hatch ? { hatch: f.hatch } : {}) };
  }

  /** Sem o item na Library a pintura vai em vermelho sólido, como o palco a mostra. */
  private bitmapRecord({ mediaId, matrix: m, clipped }: BitmapFill): { color: string; bitmap?: HtmlBitmapPaint } {
    if (!this.media.has(mediaId)) return { color: MISSING_BITMAP_FILL_COLOR };
    return { color: BITMAP_FILL_SAMPLE, bitmap: { b: this.bitmapIndex(mediaId), m: [m.a, m.b, m.c, m.d, m.tx, m.ty], ...(clipped ? { clipped: true as const } : {}) } };
  }

  private strokeRecord(s: Stroke): HtmlStrokeRecord {
    const { gradient, bitmap, ...rest } = s;
    if (bitmap) return { ...rest, ...this.bitmapRecord(bitmap) };
    return { ...rest, ...(gradient ? { gradient: this.gradient(gradient) } : {}) };
  }

  /** O índice (mais 1) da pintura de uma face da aresta: 0 = nada. */
  private fillSide(f: Fill | null): number {
    if (!f) return 0;
    const hit = this.paintObjects.get(f);
    if (hit !== undefined) return hit + 1;
    const paint: HtmlPaint = { fill: this.fillRecord(f) };
    const index = this.intern(this.paints, this.paintKeys, JSON.stringify(paint), () => paint);
    this.paintObjects.set(f, index);
    return index + 1;
  }

  private strokeSide(s: Stroke | null): number {
    if (!s) return 0;
    const hit = this.paintObjects.get(s);
    if (hit !== undefined) return hit + 1;
    const paint: HtmlPaint = { stroke: this.strokeRecord(s) };
    const index = this.intern(this.paints, this.paintKeys, JSON.stringify(paint), () => paint);
    this.paintObjects.set(s, index);
    return index + 1;
  }

  /** Na grade de 1/1000 px (operações 1 e 2) ou, nos quadros de Shape Tween, com os números do modelo (HTML_EXACT_LINE e HTML_EXACT_CURVE). */
  private pushSegment(path: number[], s: Segment, exact = false): void {
    if (exact) {
      if (s.line) path.push(HTML_EXACT_LINE, s.a[0], s.a[1], s.b[0], s.b[1]);
      else path.push(HTML_EXACT_CURVE, s.a[0], s.a[1], s.c[0], s.c[1], s.b[0], s.b[1]);
    } else if (s.line) path.push(1, toCoord(s.a[0]), toCoord(s.a[1]), toCoord(s.b[0]), toCoord(s.b[1]));
    else path.push(2, toCoord(s.a[0]), toCoord(s.a[1]), toCoord(s.c[0]), toCoord(s.c[1]), toCoord(s.b[0]), toCoord(s.b[1]));
  }

  private pathIndex(path: number[]): number {
    return this.intern(this.paths, this.pathKeys, path.join(','), () => path);
  }

  shapeIndex(shape: Shape, exact = false): number {
    const objects = exact ? this.exactShapeObjects : this.shapeObjects;
    const hit = objects.get(shape);
    if (hit !== undefined) return hit;
    const path: number[] = [];
    const sides: number[] = [];
    for (const e of shape.edges) {
      this.pushSegment(path, e.seg, exact);
      sides.push(this.fillSide(e.left), this.fillSide(e.right), this.strokeSide(e.stroke));
    }
    const p = this.pathIndex(path);
    const index = this.intern(this.shapes, this.shapeKeys, `${p}|${sides.join(',')}`, () => ({ p, s: sides }));
    objects.set(shape, index);
    return index;
  }

  tweenIndex(frame: TweenFrame): number {
    const hit = this.tweenObjects.get(frame);
    if (hit !== undefined) return hit;
    const f: [number, number][] = frame.fills.map(({ fill, loops }) => {
      const path: number[] = [];
      for (const loop of loops) {
        for (const s of loop) this.pushSegment(path, s, true);
        path.push(0);
      }
      return [this.fillSide(fill) - 1, this.pathIndex(path)];
    });
    const s = this.shapeIndex(frame.strokes, true);
    const index = this.intern(this.tweens, this.tweenKeys, JSON.stringify([f, s]), () => ({ f, s }));
    this.tweenObjects.set(frame, index);
    return index;
  }

  private textIndex(field: TextField): number {
    const hit = this.textObjects.get(field);
    if (hit !== undefined) return hit;
    const bare = withoutRecolor(field);
    const index = this.intern(this.texts, this.textKeys, JSON.stringify(bare), () => bare);
    this.textObjects.set(field, index);
    return index;
  }

  private bitmapIndex(mediaId: string): number {
    return this.intern(this.bitmapIds, this.bitmapKeys, mediaId, () => mediaId);
  }

  private symbolIndex(id: string): number {
    const hit = this.symbolKeys.get(id);
    if (hit !== undefined) return hit;
    this.symbols.push({ id, frames: [], births: [] });
    this.symbolKeys.set(id, this.symbols.length - 1);
    this.queue.push(this.symbols.length - 1);
    return this.symbols.length - 1;
  }

  /** O conteúdo (forma e elementos) de um grupo, de uma instância Graphic ou de um quadro; o objeto, se já visto, sai pela identidade. */
  contentIndex(c: { readonly shape: Shape; readonly elements: readonly FrameElement[] }): number {
    const hit = this.contentObjects.get(c);
    if (hit !== undefined) return hit;
    const s = this.shapeIndex(c.shape);
    const e = c.elements.map((x) => this.elementIndex(x));
    const index = this.intern(this.contents, this.contentKeys, `${s}|${e.join(',')}`, () => ({ s, e }));
    this.contentObjects.set(c, index);
    return index;
  }

  elementIndex(e: FrameElement): number {
    const hit = this.elementObjects.get(e);
    if (hit !== undefined) return hit;
    const m = e.matrix ? { m: toHtmlMatrix(e.matrix) } : {};
    let encoded: HtmlElement;
    if (e.bitmap) encoded = { k: 'b', b: this.bitmapIndex(e.bitmap.mediaId), ...m };
    else if (e.text) encoded = { k: 't', t: this.textIndex(e.text), ...m };
    else if (e.instance) {
      const { symbolId, post: _post, ...r } = e.instance;
      this.used.add(symbolId);
      const blank = isLoopBlank(e) ? { z: 1 as const } : {};
      encoded = isTabled(e, this.library) ? { k: 'i', id: symbolId, r, t: this.symbolIndex(symbolId), ...m, ...blank } : { k: 'i', id: symbolId, r, c: this.contentIndex(e), ...m, ...blank };
    } else {
      encoded = {
        k: 'g',
        c: this.contentIndex(e),
        ...m,
        ...(e.drawingObject ? { o: 1 as const } : {}),
        ...(e.masking ? { x: 1 as const } : {}),
        ...(isLoopBlank(e) ? { z: 1 as const } : {}),
      };
    }
    const index = this.intern(this.elements, this.elementKeys, JSON.stringify(encoded), () => encoded);
    this.elementObjects.set(e, index);
    return index;
  }

  /** O valor de uma linha no quadro: conteúdo + 1, −(tween + 1) ou 0. */
  shownValue(shown: FrameContent | TweenFrame | null): number {
    if (!shown) return 0;
    return isTweenFrame(shown) ? -(this.tweenIndex(shown) + 1) : this.contentIndex(shown) + 1;
  }
}

/**
 * Quando cada Movie Clip nasceu: a corrida contínua de quadros em que um caminho tem um Movie Clip do mesmo símbolo começa no primeiro deles. `previous` guarda a corrida do quadro de antes
 * e é trocado pela deste quadro; devolve os nascimentos (caminho → quadro de partida) deste quadro.
 */
function bornAt(previous: Map<string, { sym: string; start: number }>, live: ReadonlyMap<string, string>, frame: number): HtmlBirths {
  const next = new Map<string, { sym: string; start: number }>();
  const births: Record<string, number> = {};
  for (const [path, sym] of live) {
    const before = previous.get(path);
    const start = before && before.sym === sym ? before.start : frame;
    next.set(path, { sym, start });
    births[path] = start;
  }
  previous.clear();
  for (const [k, v] of next) previous.set(k, v);
  return births;
}

/** As telas (nome, mãe, timeline e matriz exata) e as paradas da apresentação, para a página. A timeline de cada tela é a cena de mesmo índice. */
function slidesOf(plan: SlideShowPlan): Omit<HtmlSlides, 'number'> {
  const index = new Map(plan.screens.map((s, i) => [s.id, i]));
  return {
    screens: plan.screens.map((s, i) => ({
      name: s.name,
      parent: s.parent === null ? -1 : (index.get(s.parent) ?? -1),
      scene: i,
      m: [s.matrix.a, s.matrix.b, s.matrix.c, s.matrix.d, s.matrix.tx, s.matrix.ty],
    })),
    stops: plan.stops.map((s, k) => ({ s, shown: plan.shown[k]! })),
  };
}

/**
 * Um yield por quadro avaliado (os quadros da raiz, depois os quadros dos símbolos usados como Movie Clip ou Button); o valor é quantos já foram. Determinístico: o mesmo documento dá o mesmo
 * JSON. Cada cena: exportTimeline, papéis exportMaskRoles e, por quadro e linha, o que o Export Image pintaria (exportShownLayer); cada símbolo alcançável: symbolFrameContent de 0 a N − 1.
 * `source` é o documento como o Save o grava (savedDoc/documentForSave). Não muta nada.
 */
export function* buildHtmlMovieSteps(source: Doc, clipSounds = false): Generator<number, HtmlBuild, void> {
  // A página desenha as hachuras prontas como o palco; a de símbolo (a página não tem a Library) entra como o vetor recortado.
  // O vídeo embutido não vai à página: o documento sem ele é o que se exporta.
  const doc = convertHatchDocument(withoutVideos(source), 'symbol').doc;
  const plan = slideShowPlan(doc);
  const library = doc.library ?? [];
  const tables = new Tables(library, new Set((doc.media ?? []).filter((m) => m.kind === 'bitmap').map((m) => m.id)));
  const carries = carriersFor(doc, clipSounds);
  let done = 0;
  let movieFrames = 0;

  const scenes: HtmlMovie['scenes'][number][] = [];
  const frames: { l: number[]; b?: HtmlBirths }[] = [];
  const frameKeys = new Map<string, number>();

  for (const { name, timeline } of movieTimelines(doc, plan)) {
    const rows = sceneRows(timeline);
    movieFrames += rows.count;
    const silent = silentRows(rows, library, carries);
    const sceneFrames: number[] = [];
    const previous = new Map<string, { sym: string; start: number }>();
    for (let f = 0; f < rows.count; f++) {
      const l: number[] = [];
      const live = new Map<string, string>();
      for (let i = 0; i < rows.exported.layers.length; i++) {
        const shown = rowShown(rows, i, f, library);
        l.push(tables.shownValue(shown));
        if (shown && !isTweenFrame(shown)) clipsIn(shown.elements, `L${i}`, library, live);
      }
      for (const i of silent) {
        const shown = silentRow(rows, i, f, library, carries!);
        if (shown) clipsIn(shown.elements, `L${l.length}`, library, live);
        l.push(tables.shownValue(shown));
      }
      const births = bornAt(previous, live, f);
      const entry = Object.keys(births).length > 0 ? { l, b: births } : { l };
      const key = JSON.stringify(entry);
      let at = frameKeys.get(key);
      if (at === undefined) {
        frames.push(entry);
        at = frames.length - 1;
        frameKeys.set(key, at);
      }
      sceneFrames.push(at);
      yield ++done;
    }
    scenes.push({ name, roles: [...rows.roles, ...silent.map(() => -2)], drawn: [...rows.drawn, ...silent.map((): 0 => 0)], frames: sceneFrames });
  }

  // Os símbolos alcançáveis, na ordem em que apareceram (a fila cresce enquanto os de dentro são lidos).
  let symbolFrames = 0;
  for (let q = 0; q < tables.queue.length; q++) {
    const entry = tables.symbols[tables.queue[q]!]!;
    const item = findItem(library, entry.id)!;
    const n = symbolFrameCount(item);
    const draws = symbolDrawsSomewhere(item);
    const previous = new Map<string, { sym: string; start: number }>();
    for (let p = 0; p < n; p++) {
      const content = symbolFrameContent(item, p, library);
      // Quadro vazio de um símbolo que desenha em outro quadro: nada a mostrar (a marca do Looping); de um símbolo que não desenha em nenhum, o circulinho do registro.
      entry.frames.push(!hasContent(content) && draws ? -1 : tables.contentIndex(content));
      const live = new Map<string, string>();
      clipsIn(content.elements, '', library, live);
      entry.births.push(bornAt(previous, live, p));
      symbolFrames++;
      yield ++done;
    }
  }

  let inputText = 0;
  let textLink = 0;
  for (const field of tables.texts) {
    if (field.textType === 'input') inputText++;
    if (field.runs.some((r) => r.url !== '')) textLink++;
  }
  const menuItem = tables.elements.filter((e) => e.k === 'i' && e.r.type === 'button' && e.r.tracking === 'menuItem').length;
  let innerTween = 0;
  for (const id of tables.used) {
    const item = findItem(library, id);
    if (item && hasInnerTween(item)) innerTween++;
  }
  const approximations: Partial<Record<HtmlApproximation, number>> = {};
  if (inputText) approximations.inputText = inputText;
  if (textLink) approximations.textLink = textLink;
  if (menuItem) approximations.menuItem = menuItem;
  if (innerTween) approximations.innerTween = innerTween;
  const notes = slideShowNotes(doc);
  if (notes.scripts) approximations.screenScript = notes.scripts;
  if (notes.params) approximations.screenParams = notes.params;

  return {
    movie: {
      v: HTML_MOVIE_VERSION,
      width: doc.width,
      height: doc.height,
      frameRate: doc.frameRate,
      background: doc.backgroundColor,
      paths: tables.paths,
      paints: tables.paints,
      shapes: tables.shapes,
      tweens: tables.tweens,
      texts: tables.texts,
      elements: tables.elements,
      contents: tables.contents,
      symbols: tables.symbols,
      scenes,
      frames,
      ...(plan ? { slides: slidesOf(plan) } : {}),
    },
    bitmapIds: tables.bitmapIds,
    fields: tables.texts,
    report: {
      movieFrames,
      storedFrames: frames.length,
      symbolFrames,
      scenes: scenes.length,
      paths: tables.paths.length,
      paints: tables.paints.length,
      approximations,
      ...(plan ? { slides: { stops: plan.stops.length, screens: plan.screens.length } } : {}),
    },
  };
}

/** O filme de uma vez (os testes e quem não precisa de progresso). */
export function buildHtmlMovie(doc: Doc, clipSounds = false): HtmlBuild {
  const steps = buildHtmlMovieSteps(doc, clipSounds);
  for (;;) {
    const next = steps.next();
    if (next.done) return next.value;
  }
}
