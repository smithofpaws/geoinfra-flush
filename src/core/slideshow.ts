// A apresentação tocando, do lado do documento: as paradas da navegação, as telas que cada parada mostra, o quadro de cada tela num tique (o que o pintor de exportação recebe para um
// slide) e o que a página não faz. É o oráculo da página do Export HTML Canvas de uma apresentação (a página traz o mesmo por tabelas pré-calculadas). A regra é a do filme de teste do original.
// Puro e imutável: não muta o documento.

import { translation, type Matrix } from './affine';
import type { ScreenChain } from './bitmapSampling';
import { timelineFrameCount, type Doc, type Screen, type Timeline } from './document';
import { documentHasVideo } from './embeddedVideo';
import { exportFrameOf, exportSource, type ExportSource, type SlideScreenSource } from './exportImage';
import type { Box } from './geometry';
import { slideScreenFrame, type SlideExportFrame, type SlideScreenFrame } from './htmlCanvas/slides';
import { currentScreen, MAX_SCREEN_DEPTH, paramText, screenChain, screenMatrix, screenTimeline, screensKind } from './screenTree';
import { textBoxesIn } from './text/element';

export interface SlideShowPlan {
  /** As telas na pré-ordem (doc.screens.screens): a ordem de pintura. */
  readonly screens: readonly Screen[];
  /** As paradas: índices em `screens`, na pré-ordem. Nunca vazia (sem Slide folha: [0], a raiz). */
  readonly stops: readonly number[];
  /** Por parada, as telas que aparecem, de baixo para cima (índices em `screens`, crescentes; inclui a parada). */
  readonly shown: readonly (readonly number[])[];
}

const planMemo = new WeakMap<Doc, SlideShowPlan | null>();

/** Sobe pelas mães de `at` (índices em `screens`), com o teto de profundidade das telas. */
function ancestorsOf(screens: readonly Screen[], byId: ReadonlyMap<string, number>, at: number): number[] {
  const out: number[] = [];
  for (let cur: number | undefined = at, n = 0; cur !== undefined && n <= MAX_SCREEN_DEPTH; n++) {
    out.push(cur);
    const parent: string | null = screens[cur]!.parent;
    cur = parent === null ? undefined : byId.get(parent);
  }
  return out;
}

/** As telas que aparecem quando `at` é a tela mostrada: ela, as mães e as que não são Slide, sem as escondidas por `visible`. Índices crescentes. */
function shownWith(screens: readonly Screen[], byId: ReadonlyMap<string, number>, at: number): number[] {
  const mothers = new Set(ancestorsOf(screens, byId, at));
  const visible = (i: number): boolean => ancestorsOf(screens, byId, i).every((a) => paramText(screens[a]!, 'visible') !== 'false');
  return screens.flatMap((s, i) => ((mothers.has(i) || s.screenType !== 'Slide') && visible(i) ? [i] : []));
}

/**
 * null sem telas e no formulário (raiz Form). Paradas: só as telas Slide sem filha Slide, na pré-ordem (uma mãe nunca é parada; só a raiz: ela é a parada). Cada parada mostra ela e as mães
 * até a raiz, todas inteiras, e toda tela que não é Slide (sem tipo, e a Form de dentro de uma apresentação, que age como sem tipo); as outras Slide ficam escondidas. O parâmetro `visible`
 * "false" em qualquer tela do caminho de uma tela a esconde.
 */
export function slideShowPlan(doc: Doc): SlideShowPlan | null {
  if (planMemo.has(doc)) return planMemo.get(doc) ?? null;
  const screens = doc.screens?.screens;
  let plan: SlideShowPlan | null = null;
  if (screens && screens.length > 0 && screensKind(doc) === 'presentation') {
    const byId = new Map(screens.map((s, i) => [s.id, i]));
    const slide = (i: number): boolean => screens[i]!.screenType === 'Slide';
    const hasSlideChild = screens.map(() => false);
    screens.forEach((s, i) => {
      const parent = s.parent === null ? undefined : byId.get(s.parent);
      if (parent !== undefined && slide(i)) hasSlideChild[parent] = true;
    });
    const stops = screens.flatMap((_, i) => (slide(i) && !hasSlideChild[i] ? [i] : []));
    if (stops.length === 0) stops.push(0);
    const shown = stops.map((stop) => shownWith(screens, byId, stop));
    plan = { screens, stops, shown };
  }
  planMemo.set(doc, plan);
  return plan;
}

/** O Export HTML Canvas aceita o documento: o comum ou a apresentação; o formulário não. */
export function htmlCanvasExportable(doc: Doc): boolean {
  return screensKind(doc) !== 'application';
}

/** O que o Test Movie toca: 'swf' (documento sem telas, o de sempre), 'slides' (apresentação: a página do player, sem SWF) ou null (formulário: nada a tocar, o item fica cinza). */
export function testMovieKind(doc: Doc): 'swf' | 'slides' | null {
  const kind = screensKind(doc);
  return kind === null ? 'swf' : kind === 'presentation' ? 'slides' : null;
}

/**
 * A parada (índice em plan.stops) em que a apresentação começa a partir da tela `id`: a primeira parada na pré-ordem a partir dela, ou seja, a primeira cujo índice em plan.screens
 * é >= o da tela. A própria tela, se é parada; numa mãe, a primeira folha Slide dela; na raiz, a primeira parada; numa tela sem tipo, a parada seguinte; sem parada depois dela, a última.
 * `id` null ou inexistente: 0. O original não tem este começo (o Test Movie dele sempre parte da primeira parada); é do Flush.
 */
export function slideStopFrom(plan: SlideShowPlan, id: string | null): number {
  const at = id === null ? -1 : plan.screens.findIndex((s) => s.id === id);
  if (at < 0) return 0;
  const stop = plan.stops.findIndex((screen) => screen >= at);
  return stop < 0 ? plan.stops.length - 1 : stop;
}

// ---- Onde cada tela fica ----

/** Onde uma tela fica no palco (só a translação da matriz composta, como o palco do editor) e a cadeia de translações dela para a amostragem do bitmap. */
interface Placement {
  readonly matrix: Matrix;
  readonly chain: ScreenChain;
}

const placementMemo = new WeakMap<SlideShowPlan, readonly Placement[]>();

function placementsOf(doc: Doc, plan: SlideShowPlan): readonly Placement[] {
  let hit = placementMemo.get(plan);
  if (!hit) {
    hit = plan.screens.map((s) => {
      const m = screenMatrix(doc, s.id);
      return { matrix: translation(m.tx, m.ty), chain: screenChain(doc, s.id) };
    });
    placementMemo.set(plan, hit);
  }
  return hit;
}

const NO_TIMELINE: Timeline = { name: '', layers: [] };
const timelineOf = (doc: Doc, screen: Screen): Timeline => screenTimeline(doc, screen.id) ?? NO_TIMELINE;

function stopShown(plan: SlideShowPlan, stop: number): readonly number[] {
  const shown = plan.shown[stop];
  if (!Number.isInteger(stop) || !shown) throw new RangeError(`A parada ${stop} não existe (há ${plan.stops.length}).`);
  return shown;
}

/**
 * O slide `stop` (índice em plan.stops) no tique `tick`, para o pintor: por tela mostrada, o quadro `tick` mod quadros da timeline dela (com `first`, o da página para uma tela que só apareceu depois) (exportFrameOf, como o Export Image o monta, com
 * a cadeia de translações da tela para o bitmap sem suavização) e a translação dela no palco. Movie Clips no quadro 0, o estado do Export Image. Os objetos são os memos de exportFrameOf.
 * Lança com uma parada que não existe.
 */
export function slideExportFrame(doc: Doc, plan: SlideShowPlan, stop: number, tick: number, first?: readonly number[]): SlideExportFrame {
  return screensFrame(doc, plan, stopShown(plan, stop), tick, first);
}

/** As telas que aparecem com `at` mostrada: as da parada, ou a mesma escolha para uma tela que não é parada. */
function shownAt(plan: SlideShowPlan, at: number): readonly number[] {
  const stop = plan.stops.indexOf(at);
  return stop >= 0 ? plan.shown[stop]! : shownWith(plan.screens, new Map(plan.screens.map((s, i) => [s.id, i])), at);
}

/** O slide `id` no tique `tick` como a página o mostra. Numa parada, igual a slideExportFrame; noutra tela, ela, as mães e as sem tipo. null: id inexistente. */
export function slideViewFrame(doc: Doc, plan: SlideShowPlan, id: string, tick: number): SlideExportFrame | null {
  const at = plan.screens.findIndex((s) => s.id === id);
  return at < 0 ? null : screensFrame(doc, plan, shownAt(plan, at), tick);
}

/** A fonte de cada tela mostrada, no quadro dela. `first` = por tela, o tique em que apareceu pela primeira vez (slideScreenFrame); ausente = todas à vista desde o começo. */
function screenSources(doc: Doc, plan: SlideShowPlan, shown: readonly number[], tick: number, first?: readonly number[]): SlideScreenSource[] {
  const placements = placementsOf(doc, plan);
  const library = doc.library ?? [];
  return shown.map((i): SlideScreenSource => {
    const timeline = timelineOf(doc, plan.screens[i]!);
    const source: ExportSource = {
      timeline,
      frame: slideScreenFrame(Math.max(1, timelineFrameCount(timeline)), tick, first?.[i] ?? 0),
      library,
      width: doc.width,
      height: doc.height,
      background: doc.backgroundColor,
      screens: placements[i]!.chain,
      ...(documentHasVideo(doc) ? { media: doc.media! } : {}),
    };
    return { source, matrix: placements[i]!.matrix };
  });
}

/** As telas de uma fonte de slide como o pintor as recebe (exportFrameOf de cada uma). */
export function slideFrameOf(slide: readonly SlideScreenSource[]): SlideExportFrame {
  return { screens: slide.map((part): SlideScreenFrame => ({ frame: exportFrameOf(part.source), matrix: part.matrix })) };
}

function screensFrame(doc: Doc, plan: SlideShowPlan, shown: readonly number[], tick: number, first?: readonly number[]): SlideExportFrame {
  return slideFrameOf(screenSources(doc, plan, shown, tick, first));
}

/** A fonte do slide `id` no quadro `frame` (a partir de 0), como a página o mostra: a parada ou, noutra tela, ela, as mães e as telas sem tipo. null: sem apresentação ou id inexistente. */
export function slideSource(doc: Doc, id: string, frame: number): ExportSource | null {
  const plan = slideShowPlan(doc);
  const at = plan ? plan.screens.findIndex((s) => s.id === id) : -1;
  if (!plan || at < 0) return null;
  const slide = screenSources(doc, plan, shownAt(plan, at), Math.max(0, frame));
  const timeline = timelineOf(doc, plan.screens[at]!);
  return {
    timeline,
    frame: slideScreenFrame(Math.max(1, timelineFrameCount(timeline)), Math.max(0, frame), 0),
    // Uma Library só: a mesma referência das partes, também no documento sem Library.
    library: slide[0]?.source.library ?? doc.library ?? [],
    width: doc.width,
    height: doc.height,
    background: doc.backgroundColor,
    ...(documentHasVideo(doc) ? { media: doc.media! } : {}),
    slide,
  };
}

/**
 * O que o Export Image do menu exporta: o símbolo em edição; numa apresentação, o slide atual no quadro atual; nos outros, a cena (exportSource). `symbolId` que não existe conta como nenhum.
 */
export function exportImageSource(doc: Doc, symbolId: string | null, frame: number, scene?: number): ExportSource {
  const editing = symbolId !== null && (doc.library ?? []).some((s) => s.id === symbolId);
  const screen = editing ? null : currentScreen(doc);
  return (screen ? slideSource(doc, screen.id, frame) : null) ?? exportSource(doc, symbolId, frame, scene);
}

/**
 * As caixas dos campos de texto das telas que a parada mostra, em coordenadas do palco, em todos os quadros das timelines delas (a parada não sabe o tique): o `ignore` da comparação
 * com o filme de teste do original, que desenha o texto à parte. Lança com uma parada que não existe.
 */
export function slideTextBoxes(doc: Doc, plan: SlideShowPlan, stop: number): readonly Box[] {
  const placements = placementsOf(doc, plan);
  const boxes: Box[] = [];
  for (const i of stopShown(plan, stop)) {
    for (const layer of timelineOf(doc, plan.screens[i]!).layers) {
      if (!layer.visible || layer.layerType === 'folder' || layer.layerType === 'guide') continue;
      for (const k of layer.keyframes) boxes.push(...textBoxesIn(k.elements, placements[i]!.matrix));
    }
  }
  return boxes;
}

/** Os quadros do filme da apresentação: Σ max(1, quadros) das timelines das telas (o que o relatório da exportação conta). */
export function slideShowFrames(doc: Doc, plan: SlideShowPlan): number {
  return plan.screens.reduce((n, s) => n + Math.max(1, timelineFrameCount(timelineOf(doc, s))), 0);
}

/**
 * O que a página não faz e o Output conta: as telas com script e as telas com um parâmetro de navegação fora da fábrica (`autoKeyNav` "false", `overlayChildren` "true", `playHidden`
 * "false"). Sem apresentação, zeros.
 */
export function slideShowNotes(doc: Doc): { readonly scripts: number; readonly params: number } {
  const plan = slideShowPlan(doc);
  let scripts = 0;
  let params = 0;
  for (const s of plan?.screens ?? []) {
    if (s.script !== undefined && s.script.trim() !== '') scripts++;
    if (paramText(s, 'autoKeyNav') === 'false' || paramText(s, 'overlayChildren') === 'true' || paramText(s, 'playHidden') === 'false') params++;
  }
  return { scripts, params };
}
