// A apresentação tocando, do lado do documento: as paradas da navegação, as telas que cada parada mostra, o quadro de cada tela num tique (o que o pintor de exportação recebe para um
// slide) e o que a página não faz. É o oráculo da página do Export HTML Canvas de uma apresentação (a página traz o mesmo por tabelas pré-calculadas). A regra é a do filme de teste do original.
// Puro e imutável: não muta o documento.

import { translation, type Matrix } from './affine';
import type { ScreenChain } from './bitmapSampling';
import { timelineFrameCount, type Doc, type Screen, type Timeline } from './document';
import { exportFrameOf } from './exportImage';
import type { Box } from './geometry';
import { slideScreenFrame, type SlideExportFrame, type SlideScreenFrame } from './htmlCanvas/slides';
import { MAX_SCREEN_DEPTH, paramText, screenChain, screenMatrix, screenTimeline, screensKind } from './screenTree';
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
    const visible = screens.map((_, i) => ancestorsOf(screens, byId, i).every((a) => paramText(screens[a]!, 'visible') !== 'false'));
    const shown = stops.map((stop) => {
      const mothers = new Set(ancestorsOf(screens, byId, stop));
      return screens.flatMap((_, i) => ((mothers.has(i) || !slide(i)) && visible[i] ? [i] : []));
    });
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
 * O slide `stop` (índice em plan.stops) no tique `tick`, para o pintor: por tela mostrada, o quadro `tick` mod quadros da timeline dela (exportFrameOf, como o Export Image o monta, com
 * a cadeia de translações da tela para o bitmap sem suavização) e a translação dela no palco. Movie Clips no quadro 0, o estado do Export Image. Os objetos são os memos de exportFrameOf.
 * Lança com uma parada que não existe.
 */
export function slideExportFrame(doc: Doc, plan: SlideShowPlan, stop: number, tick: number): SlideExportFrame {
  const placements = placementsOf(doc, plan);
  const library = doc.library ?? [];
  const screens = stopShown(plan, stop).map((i): SlideScreenFrame => {
    const timeline = timelineOf(doc, plan.screens[i]!);
    const frame = exportFrameOf({
      timeline,
      frame: slideScreenFrame(Math.max(1, timelineFrameCount(timeline)), tick),
      library,
      width: doc.width,
      height: doc.height,
      background: doc.backgroundColor,
      screens: placements[i]!.chain,
    });
    return { frame, matrix: placements[i]!.matrix };
  });
  return { screens };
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
