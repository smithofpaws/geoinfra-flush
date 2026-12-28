// Página de comparação: renderiza cada cenário de referência com o motor do Flush e
// compara pixel a pixel com o PNG exportado pelo original. O processo principal fornece os dados.
import { ensureBitmaps } from './bitmapCache';
import { colorEffectSceneOf } from '../core/colorEffectScenario';
import { filterSceneOf } from '../core/filterScenario';
import { createDocument, drawOnLayer, type Doc } from '../core/document';
import { dxfImportedFile, planImport } from '../core/importMedia';
import { readDxfBytes } from '../core/dxf/dxfImport';
import { convertToKeyframes, selectionOfEntries } from '../core/frames';
import { tweenSceneOf, type TweenScene } from '../core/shapeTweenScenario';
import { hintSceneOf, hintsFromJson } from '../core/shapeHintScenario';
import { classicSceneOf } from '../core/classicTweenScenario';
import { guideSceneOf, type GuideSceneJson } from '../core/guideScenario';
import { loopingSceneOf } from '../core/loopingScenario';
import { createClassicTween } from '../core/tweenFrames';
import { refAsShape, type RefElement, type RefShape } from '../core/refCompare';
import { styleFigureContent, type StyleSceneStep } from '../core/strokeStyleScenario';
import { aggregate, bandsOf, measureStrokes, type GroupMeasure, type MeasureStep } from '../core/strokeMeasure';
import { buildFrameScene } from '../core/frameScenario';
import { onionPlan, type OnionSkin } from '../core/onion';
import { buildSymbolScene } from '../core/symbolScenario';
import { buildScenario, type ScenarioStep } from '../core/scenario';
import { withProbeLayers } from '../core/layerScenario';
import { frameOutlineColor } from '../core/layers';
import { guideLayerOf } from '../core/guidePath';
import { shownFrameAt } from '../core/shapeTween';
import { exportCaseOf, type ExportEntryJson } from '../core/exportScenario';
import { exportPlan, exportSource, exportTimeline } from '../core/exportImage';
import { FACTORY_GIF_OPTIONS, type GifExportOptions } from '../core/exportDialog';
import { movieFrameSource, sceneLengths } from '../core/scenePlay';
import { importFla } from '../core/fla/import';
import { libraryPath } from '../core/library';
import { fadeContent, type BackdropContent } from '../core/editInPlace';
import { screenStage, switchScreen } from '../core/screens';
import { slideExportFrame, slideShowPlan, exportImageSource } from '../core/slideshow';
import { htmlCanvasPlan } from '../core/htmlCanvas/layout';
import { exportSvg } from '../core/svgExport';
import { publishSettingsOf, setPublishSettings, type PublishSettings } from '../core/publish';
import { composeGifFrames, readGif } from '../core/gif';
import { gifTimelineFrames, overBackground } from '../core/gifCompare';
import { gifOptionsOf, gifSceneOf, type GifEntryJson } from '../core/gifScenario';
import { encodeJpeg } from '../core/jpeg';
import { quantizeWebPalette, WEB_PALETTE, type RgbaImage } from '../core/png';
import { renderExportImage, withSourceVideo } from './exportImage';
import { beginVideoDraw, withVideoFrames } from './videoCache';
import { documentHasVideo } from '../core/embeddedVideo';
import { videoSceneDoc, type StageScene } from '../core/embeddedVideoScenario';
import { paintSlideFrame } from './framePaint';
import { gifBytes } from './gifBytes';
import { drawElements, drawFrame, drawOnionFrame, drawShape, drawShown, withScreenSampling, withStageSampling, withTextAuthoring, withVideoMedia } from './drawShape';
import { fontEnvironment, installFonts } from './fontCache';
import { withTrueFamilies } from '../core/text/fonts';
import { resolveTexts } from '../core/text/layout';
import { faceKey } from '../core/text/fonts';
import { parseFontFile, type FontFaceInfo, type FontFile } from '../core/text/sfnt';
import { paintLayers } from './maskPaint';

export interface CompareInput {
  name: string;
  /**
   * Cena de Ragged, Stipple ou Hatched (rsh-*): o desenho é aleatório, então os pixels diferentes não contam (servem de composto lado a lado) e a
   * medida (strokeMeasure: tinta por comprimento, meia largura e espaçamentos) do PNG do original e do canvas de verdade vai em `measures`.
   */
  measure?: { steps: MeasureStep[] };
  /** os passos de uma forma só. */
  steps?: ScenarioStep[];
  /** PNG exportado pelo original, como data URL. */
  refPng: string;
  /**
   * A cena de um roteiro (buildFrameScene), no zoom dado; `overlay`: as arestas do JSON exportado pelo original com o traço `stroke`, fundidas por
   * cima na camada atual (o traço do Pencil, que o buildFrameScene não refaz).
   */
  frame?: { steps: unknown[][]; zoom: number; overlay?: { shape: RefShape; stroke?: string } };
  /** As figuras de elemento de um (grupo, Drawing Object, instância e forma solta com a matriz exportada pelo original), no zoom dado. */
  styleScene?: { json: { steps: StyleSceneStep[]; elements: RefElement[] }; zoom: number; loose?: 'steps' | 'export' };
  /**
   * Cena `json` = o export (colorEffectSceneOf, quadro 1) ou `steps` = a montagem de um roteiro
   * (buildSymbolScene, no quadro em que ela termina); `onion` desenha com o Onion Skin de fábrica ligado (2 antes e 2 depois).
   */
  colorScene?: { json?: unknown; steps?: unknown[]; onion?: boolean };
  /**
   * Cena de Shape Tween por API (tweenSceneOf st-*.json › scene) desenhada no quadro `frame` (a partir de 1); `f6` faz
   * antes o Convert to Keyframes nesse quadro (o `st-*-k10.png`: o keyframe que o F6 cria no meio).
   */
  tween?: { scene: TweenScene; frame: number; f6?: true };
  /**
   * Cena de shape hints (hintSceneOf: os passos de os roteiro de ações<cena>.json ou a `scene` por API, com os hints em twips)
   * desenhada no quadro `frame` (a partir de 1).
   */
  hintScene?: { steps?: unknown[][]; scene?: TweenScene; hints: { start: [number, number]; end: [number, number] }[]; frame: number };
  /** O palco de um roteiro do roteiro de ações st-*.json (buildSymbolScene) no quadro `frame` (a partir de 1), com o onion de fábrica se pedido. */
  tweenStage?: { steps: unknown[][]; frame: number; onion?: 'fill' | 'outline'; classicAt?: number; f6At?: number };
  /**
   * Cena de Classic Tween por API (classicSceneOf ct-*.json) desenhada no quadro `frame` (a partir de 1). `tweenStage.classicAt`
   * (a partir de 1) faz antes o Create Classic Tween nessa célula de cada camada comum.
   */
  classicTween?: { scene: unknown; frame: number };
  /** Cena (loopingSceneOf: o export/) desenhada no quadro `frame` (a partir de 1) pelo Looping (drawFrame com a Library). */
  loopScene?: { json: unknown; frame: number };
  /**
   * Cena a montagem de um roteiro (buildSymbolScene) com o estado das camadas de um probe (withProbeLayers: tipo, vínculo, olho,
   * cadeado e contorno), no quadro do probe, com o zoom e o Onion Skin dados.
   */
  maskScene?: { steps: unknown[]; probe: unknown; zoom?: number; onion?: 'fill' | 'outline' };
  /**
   * Cena (guideSceneOf) no quadro `frame` (a partir de 1). `exported`: sem as linhas 'guide' (o exportPNG
   * gd-*-fNN.png); senão como o palco, com o Onion Skin de fábrica se pedido.
   */
  guideScene?: { json: unknown; frame: number; exported?: boolean; onion?: 'fill' };
  /**
   * Cena `json` = o export (filterSceneOf: Library, camadas e keyframes) ou `steps` = a montagem de um roteiro (buildSymbolScene);
   * `frame` (a partir de 1, 1 se ausente), `zoom` (1 se ausente: os filtros contam em pixels de tela) e `onion` (o de fábrica).
   */
  filterScene?: { json?: unknown; steps?: unknown[]; frame?: number; zoom?: number; onion?: boolean };
  /**
   * A imagem do Export Image pelo caminho do app (exportCaseOf: fonte, plano, desenho, codificação) para a entrada `entry`, com a
   * cena `json` dela; `format` 'svg' compara o SVG da mesma cena na área Full a 72 dpi com alfa (o PNG do original é o de referência). `encodeOnly` = o PNG de 24 bits do original
   * (data URL), que vai direto ao encodeJpeg (só o codificador). Os pixels vêm do Chromium (o JPEG e o SVG são decodificados por ele).
   */
  exportScene?: { json: unknown; entry: ExportEntryJson; format: 'png' | 'jpeg' | 'svg'; encodeOnly?: string };
  /**
   * O GIF do Flush pelo caminho do app (gifBytes da cena `json`, com as opções da entrada `entry`), lido e composto, no quadro
   * do GIF que mostra o quadro `frame` da linha do tempo (a partir de 1), sobre o fundo do documento.
   */
  gifScene?: { json: unknown; entry: GifEntryJson; frame: number };
  /**
   * O palco de um .fla (bytes em base64): abre com importFla e desenha o quadro atual pelo caminho do Export Image (exportSource, exportPlan 'full' a 72 dpi,
   * renderExportImage com fundo transparente), como o exportPNG do original que gerou `refPng`.
   */
  /** `frame`: o quadro a partir de 0; ausente = o de abertura do .fla. `screen`: o nome da tela de um documento de telas que vira a atual antes da exportação (a imagem exportada dela). */
  flaScene?: { fla: string; name: string; frame?: number; screen?: string; /** a fonte do menu numa apresentação (o slide atual com a raiz e as mães), sobre o fundo do documento e com as fontes; sem ele, só a timeline da tela. */ slide?: boolean; fonts?: { catalog: readonly FontFaceInfo[]; files: readonly { file: string; index: number; base64: string }[] } };
  /**
   * O palco de um .fla com Library, instâncias e bitmaps (bytes em base64) desenhado pelo caminho do palco (drawFrame com a Library, depois de decodificar
   * as mídias): `frame` a partir de 0 (ausente = o quadro de abertura). O Export Image não desenha bitmap, por isso o palco tem a sua entrada.
   */
  /**
   * Um DXF (bytes em base64) importado como o Import to Stage (grupo no centro do palco de 550 x 400, fundo branco) e desenhado como o palco: `fonts` são as faces dos textos (como as do flaStage).
   */
  dxfStage?: { dxf: string; name: string; fonts?: { catalog: readonly FontFaceInfo[]; files: readonly { file: string; index: number; base64: string }[] } };
  /**
   * O slide de uma apresentação (.fla em base64) na parada `stop` (índice nas paradas) e no tique `tick`, como o pintor da página o monta (slideShowPlan, slideExportFrame, paintSlideFrame a 100%), sobre o fundo do documento;
   * `fonts` são as faces dos textos (como as do flaStage).
   */
  flaSlide?: { fla: string; name: string; stop: number; tick: number; fonts?: { catalog: readonly FontFaceInfo[]; files: readonly { file: string; index: number; base64: string }[] } };
  /** Uma cena de vídeo embutido (`fla` em base64, ou `scene` com as `streams` por nome do item), o quadro a partir de 0 e o tamanho da referência. */
  videoStage?: { fla?: string; scene?: StageScene; streams?: Record<string, string>; frame: number; size: readonly [number, number] };
  flaStage?: { fla: string; name: string; /** o PNG de referência é o palco do original (e não o Export Image): os bitmaps sem suavização saem pela regra do palco; `origin` = o canto do palco na área de desenho do original. */ sampling?: { readonly origin: readonly [number, number] }; /** o nome da tela a escolher antes de desenhar (o palco dela: as mães esmaecidas e a tela no deslocamento dela). */ screen?: string; asExport?: boolean; /** Publish Settings aplicadas antes de desenhar (o perfil do .fla o importFla não lê). */ publish?: Partial<PublishSettings>; size?: readonly [number, number]; frame?: number; zoom?: number; crop?: readonly [number, number, number, number]; dotPhase?: readonly [number, number]; fonts?: { catalog: readonly FontFaceInfo[]; files: readonly { file: string; index: number; base64: string }[] };
    /** A cena (índice em doc.timelines; ausente = 0). */
    scene?: number;
    /** Desenha a timeline do item da Library cujo caminho (libraryPath) é `name`, deslocada por `offset` px. Pede `size` (o PNG do original); o quadro é `frame ?? 0`. */
    symbol?: { name: string; offset: readonly [number, number] };
  };
  /**
   * O .fla aberto e exportado como o GIF animado do Export Movie (gifBytes com as opções de fábrica, Standard colors), o primeiro quadro composto sobre o fundo do
   * documento (flaGif), ou o quadro que vai ao encoder do Windows AVI (flaVideo: o desenho do Export Image sobre o fundo do documento). Os bitmaps Photo saem comprimidos.
   */
  /** `frame` = o quadro da linha do tempo a partir de 1 (ausente = o 1º do GIF); `options` = o que muda das opções de fábrica (ex.: resolution 144). */
  flaGif?: { fla: string; name: string; frame?: number; options?: Partial<GifExportOptions> };
  /** `frame` = o quadro a partir de 0 (ausente = 0). */
  flaVideo?: { fla: string; name: string; frame?: number; resolution?: number };
  /** Uma imagem pronta (data URL de PNG, JPEG ou SVG) no lugar do desenho: o compareImages do e2e compara o arquivo gravado com a referência. */
  ours?: string;
  /**
   * Retângulos [x, y, largura, altura] (pixels da imagem) que não contam: nem entram em `mismatched` nem ficam vermelhos (a área do Movie Clip, que depende do tempo no
   * quadro parado do player). Os pixels ignorados vão em `ignored`.
   */
  ignore?: readonly (readonly [x: number, y: number, w: number, h: number])[];
  /** Conta todos os pixels com diferença maior que este limiar por canal, sem olhar vizinhança (os filtros e os modos mexem em tudo, não só nas bordas). */
  all?: number;
  /** Só pixels de miolo (vizinhança 3×3 do PNG do original uniforme a ±2 e opaca), com este limiar por canal; ausente = o de hoje (96, todos). */
  tolerance?: number;
  /** Só pixels lisos (vizinhança 5×5 opaca no PNG do original e a ±16 por canal do pixel), com este limiar por canal: o gradiente não tem miolo uniforme. */
  smooth?: number;
  /**
   * A média por canal dentro do retângulo do vídeo não pode passar de `maxMean`. `trim` = a fração dos pixels que mais diferem e fica fora da conta
   * (outra camada por cima do vídeo), com o motivo em `reason`.
   */
  video?: { rect: readonly [x: number, y: number, w: number, h: number]; maxMean: number; trim?: number; reason?: string };
}

export interface CompareResult {
  name: string;
  width: number;
  height: number;
  /** Pixels cuja diferença em algum canal passa do limiar (diferenças de antisserrilhado ficam abaixo). */
  mismatched: number;
  /** A diferença média por canal (0–255) em todos os pixels. */
  mean?: number;
  /** Só com `ignore`: quantos pixels caíram nas áreas ignoradas. */
  ignored?: number;
  /** Só com `tolerance`: os pixels contados são os de miolo. */
  interior?: boolean;
  /** Só com `smooth`: os pixels contados são os lisos. */
  smooth?: boolean;
  /** Só com `video`: média e máxima por canal no retângulo, a média com o corte e se passou de `maxMean` (com o corte, quando há). */
  video?: { mean: number; max: number; trimmed?: number; over: boolean; reason?: string };
  /** Imagem lado a lado: o original | Flush | diferenças em vermelho. */
  composite: string;
  /** O tamanho da imagem do Flush, só quando difere do do original (conta como tudo diferente). */
  ourSize?: [number, number];
  /** Pixels de miolo (3×3 do alfa do original uniforme a ±2) com diferença de alfa maior que 3; só nas entradas com alfa. */
  alphaMismatched?: number;
  /** Só com `measure`: as medidas da 1ª faixa de cada espessura (duas retas, oval e retângulo) no original e no Flush. */
  measures?: Record<'t1' | 't4' | 't10', { ref: GroupMeasure; ours: GroupMeasure }>;
}

const THRESHOLD = 96;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

/** O palco do Flush: cada camada de baixo para cima com os quadros de onion de baixo, o quadro e os de cima (a ordem do StageArea). */
function drawColorScene(ctx: CanvasRenderingContext2D, doc: Doc, frame: number, onion: boolean | 'fill' | 'outline'): void {
  const timeline = doc.timelines[0]!;
  if (!onion) return drawFrame(ctx, timeline, frame, 1);
  const skin: OnionSkin = { mode: onion === 'outline' ? 'outline' : 'fill', before: 2, after: 2, anchor: null };
  const plan = onionPlan(timeline, frame, skin);
  for (let i = timeline.layers.length - 1; i >= 0; i--) {
    plan[i]!.below.forEach((d) => drawOnionFrame(ctx, d, 1));
    if (!plan[i]!.replacesCurrent) drawFrame(ctx, { ...timeline, layers: [timeline.layers[i]!] }, frame, 1);
    plan[i]!.above.forEach((d) => drawOnionFrame(ctx, d, 1));
  }
}

/** O palco de uma cena de filtros: como drawColorScene, no zoom dado (os filtros e o Blending contam em pixels de tela). */
function drawFilterScene(ctx: CanvasRenderingContext2D, scene: NonNullable<CompareInput['filterScene']>): void {
  const built = scene.steps ? buildSymbolScene(scene.steps) : null;
  const doc: Doc = built ? built.doc : filterSceneOf(scene.json);
  const frame = scene.frame !== undefined ? scene.frame - 1 : (built?.frame ?? 0);
  const zoom = scene.zoom ?? 1;
  const pixel = 1 / zoom;
  const timeline = doc.timelines[0]!;
  ctx.save();
  ctx.scale(zoom, zoom);
  if (!scene.onion) drawFrame(ctx, timeline, frame, pixel, doc.library);
  else {
    const plan = onionPlan(timeline, frame, { mode: 'fill', before: 2, after: 2, anchor: null });
    for (let i = timeline.layers.length - 1; i >= 0; i--) {
      plan[i]!.below.forEach((d) => drawOnionFrame(ctx, d, pixel));
      if (!plan[i]!.replacesCurrent) drawFrame(ctx, { ...timeline, layers: [timeline.layers[i]!] }, frame, pixel, doc.library);
      plan[i]!.above.forEach((d) => drawOnionFrame(ctx, d, pixel));
    }
  }
  ctx.restore();
}

/** O palco de uma cena com máscara: as camadas por paintLayers (o corte da mascarada), cada uma com o onion de baixo, o quadro e o onion de cima. */
function drawMaskScene(ctx: CanvasRenderingContext2D, scene: NonNullable<CompareInput['maskScene']>): void {
  const doc = withProbeLayers(buildSymbolScene(scene.steps).doc, scene.probe);
  const timeline = doc.timelines[0]!;
  const frame = (scene.probe as { frame: number }).frame - 1;
  const zoom = scene.zoom ?? 1;
  const pixel = 1 / zoom;
  ctx.save();
  ctx.scale(zoom, zoom);
  if (!scene.onion) drawFrame(ctx, timeline, frame, pixel);
  else {
    const plan = onionPlan(timeline, frame, { mode: scene.onion, before: 2, after: 2, anchor: null });
    paintLayers(ctx, timeline, frame, (target, i) => {
      const layer = timeline.layers[i]!;
      if (layer.layerType === 'folder' || !layer.visible) return;
      plan[i]!.below.forEach((d) => drawOnionFrame(target, d, pixel));
      const shown = plan[i]!.replacesCurrent ? null : shownFrameAt(layer, frame, guideLayerOf(timeline, i));
      if (shown) drawShown(target, shown, pixel, layer.outline ? frameOutlineColor(layer, frame) : undefined);
      plan[i]!.above.forEach((d) => drawOnionFrame(target, d, pixel));
    });
  }
  ctx.restore();
}

/** O palco de uma cena com guia: as camadas pelo paintLayers, com o onion de fábrica se pedido; exportado, as linhas 'guide' não são desenhadas (o caminho vale). */
function drawGuideScene(ctx: CanvasRenderingContext2D, scene: NonNullable<CompareInput['guideScene']>): void {
  const doc = guideSceneOf(scene.json as GuideSceneJson);
  const t0 = doc.timelines[0]!;
  // A guia escondida continua guiando (guideLayerOf só olha o tipo); o export do original não a leva.
  const timeline = scene.exported ? { ...t0, layers: t0.layers.map((l) => (l.layerType === 'guide' ? { ...l, visible: false } : l)) } : t0;
  const frame = scene.frame - 1;
  if (!scene.onion) {
    drawFrame(ctx, timeline, frame, 1, doc.library);
    return;
  }
  const plan = onionPlan(timeline, frame, { mode: scene.onion, before: 2, after: 2, anchor: null });
  paintLayers(ctx, timeline, frame, (target, i) => {
    const layer = timeline.layers[i]!;
    if (layer.layerType === 'folder' || !layer.visible) return;
    plan[i]!.below.forEach((d) => drawOnionFrame(target, d, 1));
    const shown = plan[i]!.replacesCurrent ? null : shownFrameAt(layer, frame, guideLayerOf(timeline, i));
    if (shown) drawShown(target, shown, 1, layer.outline ? frameOutlineColor(layer, frame) : undefined);
    plan[i]!.above.forEach((d) => drawOnionFrame(target, d, 1));
  });
}

/** Bytes → data URL (em pedaços: String.fromCharCode(...bytes) estoura a pilha nos arquivos grandes). */
function dataUrl(type: string, bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return 'data:' + type + ';base64,' + btoa(text);
}

/** Os pixels RGBA de uma imagem carregada, sem compor sobre nada (o alfa fica). */
function rawOf(img: HTMLImageElement): ImageData {
  const c = Object.assign(document.createElement('canvas'), { width: img.naturalWidth, height: img.naturalHeight });
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0);
  return g.getImageData(0, 0, c.width, c.height);
}

/**
 * A imagem do Flush para uma entrada de Export Image, pelo caminho do app: o plano, o desenho e a codificação (o JPEG e o SVG passam pelo Chromium,
 * que os decodifica). `ours` (uma imagem pronta) só é carregada. Devolve os pixels sem compor sobre o branco.
 */
const gifMemo = new Map<string, { composed: RgbaImage[]; runs: readonly { first: number; count: number }[]; background: string }>();

/** O quadro composto do nosso GIF (memo por arquivo), sobre o fundo do documento. */
function gifFrameImage(g: NonNullable<CompareInput['gifScene']>): ImageData {
  let m = gifMemo.get(g.entry.file);
  if (!m) {
    const doc = gifSceneOf(g.json);
    const made = gifBytes(doc, gifOptionsOf(g.entry));
    m = { composed: composeGifFrames(readGif(made.bytes)), runs: made.runs, background: doc.backgroundColor };
    gifMemo.set(g.entry.file, m);
  }
  const i = m.runs.findIndex((r) => g.frame - 1 >= r.first && g.frame - 1 < r.first + r.count);
  const image = overBackground(m.composed[i < 0 ? m.composed.length - 1 : i]!, m.background);
  return new ImageData(new Uint8ClampedArray(image.data), image.width, image.height);
}

/** O DXF lido e posto no palco como o Import to Stage (o centro do palco do documento padrão) e o quadro desenhado como o palco, sem seleção. */
function dxfStageImage(f: NonNullable<CompareInput['dxfStage']>): ImageData {
  if (f.fonts) {
    const parsed = new Map<string, FontFile>();
    for (const file of f.fonts.files) {
      const font = parseFontFile(Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0)), file.index, file.file);
      if (font) parsed.set(faceKey(file), font);
    }
    installFonts(f.fonts.catalog, parsed);
  }
  const read = readDxfBytes(Uint8Array.from(atob(f.dxf), (c) => c.charCodeAt(0)));
  const doc = createDocument(f.name);
  // O arquivo que o original recusa não põe nada: o palco fica como estava.
  const imported = read.ok ? dxfImportedFile(f.name, '', undefined, read, fontEnvironment()) : null;
  const plan = imported?.file && planImport({ view: doc, selection: null, layer: 0, frame: 0, inScope: false }, [imported.file], { target: 'stage', center: [275.45, 199.95], sequence: false, now: 0, fps: doc.frameRate, choice: 'keep' });
  const shown = plan && plan.kind === 'step' ? plan.doc : doc;
  const canvas = Object.assign(document.createElement('canvas'), { width: doc.width, height: doc.height });
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = doc.backgroundColor;
  ctx.fillRect(0, 0, doc.width, doc.height);
  withTextAuthoring(() => drawFrame(ctx, shown.timelines[0]!, 0, 1, shown.library), undefined, false);
  return ctx.getImageData(0, 0, doc.width, doc.height);
}

/** Os arquivos grandes que o main manda uma vez só (`fla` = '@<i>' cita o i-ésimo). */
let sharedFiles: readonly string[] = [];
const flaBase64 = (fla: string): string => (fla.startsWith('@') ? (sharedFiles[Number(fla.slice(1))] ?? '') : fla);

/** O texto: as fontes que o main leu, a família verdadeira e a área dos Static como ao abrir (sem a janela Font Mapping: a que falta vai para a padrão). */
function withCompareFonts(doc: Doc, fonts: { catalog: readonly FontFaceInfo[]; files: readonly { file: string; index: number; base64: string }[] } | undefined): Doc {
  if (!fonts) return doc;
  const parsed = new Map<string, FontFile>();
  for (const file of fonts.files) {
    const font = parseFontFile(Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0)), file.index, file.file);
    if (font) parsed.set(faceKey(file), font);
  }
  installFonts(fonts.catalog, parsed);
  return resolveTexts(withTrueFamilies(doc, fonts.catalog), fontEnvironment());
}

/** O slide da parada e do tique pedidos, pelo mesmo pintor da página (a 100%, o fundo do documento). */
async function flaSlideImage(f: NonNullable<CompareInput['flaSlide']>): Promise<ImageData> {
  const opened = importFla(Uint8Array.from(atob(f.fla), (c) => c.charCodeAt(0)), f.name);
  if (!opened.ok) throw new Error(`${f.name}: ${opened.error.message}`);
  await ensureBitmaps(opened.doc);
  const doc = withCompareFonts(opened.doc, f.fonts);
  const plan = slideShowPlan(doc);
  if (!plan) throw new Error(`${f.name}: não é uma apresentação`);
  if (f.stop < 0 || f.stop >= plan.stops.length) throw new Error(`${f.name}: a parada ${f.stop} não existe (são ${plan.stops.length})`);
  const pixels = htmlCanvasPlan({ width: doc.width, height: doc.height }, 1);
  const canvas = Object.assign(document.createElement('canvas'), { width: pixels.width, height: pixels.height });
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  paintSlideFrame(ctx, slideExportFrame(doc, plan, f.stop, f.tick), pixels, doc.backgroundColor);
  return ctx.getImageData(0, 0, pixels.width, pixels.height);
}

/** O .fla aberto pelo importFla, os bitmaps decodificados e o quadro desenhado como o palco (fundo do documento, sem seleção). */
async function flaStageImage(f: NonNullable<CompareInput['flaStage']>): Promise<ImageData> {
  const bytes = Uint8Array.from(atob(flaBase64(f.fla)), (c) => c.charCodeAt(0));
  const opened = importFla(bytes, f.name);
  if (!opened.ok) throw new Error(`${f.name}: ${opened.error.message}`);
  const published = f.publish ? setPublishSettings(opened.doc, { ...publishSettingsOf(opened.doc), ...f.publish }) : opened.doc;
  await ensureBitmaps(published);
  const doc = withCompareFonts(published, f.fonts);
  const zoom = f.zoom ?? 1;
  // size: o exportPNG do original dos arquivos do usuário dá 1736 × 659 ao palco de 1735,45 × 658,75 mas 319 × 200 ao de 319,45 × 199,55 (regra não medida); o tamanho do PNG de referência vale, como compareOne exige.

  const width = f.size?.[0] ?? Math.round(doc.width * zoom);
  const height = f.size?.[1] ?? Math.round(doc.height * zoom);
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = doc.backgroundColor;
  ctx.fillRect(0, 0, width, height);
  ctx.setTransform(zoom, 0, 0, zoom, 0, 0);
  // asExport: o PNG de referência é do exportador do sucessor (máscara recorta mesmo destravada, guia some): a Timeline como o Export a manda (exportTimeline).
  const sceneTimeline = doc.timelines[f.scene ?? 0]!;
  // A timeline de um item da Library (o caminho com a pasta), deslocada; item que não existe falha em vez de comparar vazio.
  const item = f.symbol ? (doc.library ?? []).find((s) => libraryPath(doc, s.id) === f.symbol!.name) : undefined;
  if (f.symbol && !item) throw new Error(`${f.name}: item "${f.symbol.name}" não está na Library`);
  if (f.symbol) ctx.translate(f.symbol.offset[0], f.symbol.offset[1]);
  const timeline = item ? item.timeline : f.asExport ? exportTimeline(sceneTimeline) : sceneTimeline;
  // Com `screen`, o palco da tela como o do editor (screenStage, fadeContent): o fundo de baixo, a tela no deslocamento dela e o fundo de cima.
  const picked = f.screen !== undefined ? doc.screens?.screens.find((t) => t.name === f.screen) : undefined;
  if (f.screen !== undefined && !picked) throw new Error(`${f.name}: a tela "${f.screen}" não existe`);
  const shown = picked ? switchScreen(doc, picked.id) : doc;
  const onStage = picked ? screenStage(shown) : null;
  const faded = (contents: readonly BackdropContent[]) => {
    for (const c of contents) {
      const fc = fadeContent(c);
      drawShape(ctx, fc.shape, 1 / zoom);
      drawElements(ctx, fc.elements, 1 / zoom);
    }
  };
  const paint = (): void => {
    if (onStage) faded(onStage.backdrop.below);
    if (onStage) ctx.translate(onStage.offset[0], onStage.offset[1]);
    // A tela atual segue a conta das telas (as translações da raiz até ela); o fundo esmaecido, desenhado fora da translação dela, fica na do palco comum.
    withTextAuthoring(
      () => withScreenSampling(onStage?.sampling ?? null, () => drawFrame(ctx, picked ? shown.timelines[0]! : timeline, f.frame ?? (item ? 0 : opened.view.frame), 1 / zoom, doc.library)),
      f.dotPhase,
      picked !== undefined,
    );
    if (onStage) {
      ctx.translate(-onStage.offset[0], -onStage.offset[1]);
      faded(onStage.backdrop.above);
    }
  };
  const draw = (): void => {
    ctx.save();
    if (f.sampling) withStageSampling(paint, f.sampling.origin);
    else paint();
    ctx.restore();
  };
  await paintWithVideo(documentHasVideo(doc) ? doc.media : undefined, draw, () => {
    // O segundo passo desenha do zero, sobre o fundo.
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = doc.backgroundColor;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  });
  const [cx, cy, cw, ch] = f.crop ?? [0, 0, width, height];
  return ctx.getImageData(cx, cy, cw, ch);
}

/** O .fla aberto com os bitmaps prontos (decodificados e comprimidos). */
async function openedFla(f: { fla: string; name: string }): Promise<ReturnType<typeof importFla> & { ok: true }> {
  const bytes = Uint8Array.from(atob(flaBase64(f.fla)), (c) => c.charCodeAt(0));
  const opened = importFla(bytes, f.name);
  if (!opened.ok) throw new Error(`${f.name}: ${opened.error.message}`);
  await ensureBitmaps(opened.doc);
  return opened;
}

/** O primeiro quadro do GIF animado do .fla, composto sobre o fundo do documento. */
async function flaGifImage(f: NonNullable<CompareInput['flaGif']>): Promise<ImageData> {
  const opened = await openedFla(f);
  const made = gifBytes(opened.doc, { ...FACTORY_GIF_OPTIONS, ...f.options });
  const gif = readGif(made.bytes);
  const total = sceneLengths(opened.doc).reduce((a, b) => a + b, 0);
  const at = f.frame === undefined ? 0 : (gifTimelineFrames(gif, total, opened.doc.frameRate)[f.frame - 1] ?? 0);
  const image = overBackground(composeGifFrames(gif)[at]!, opened.doc.backgroundColor);
  return new ImageData(new Uint8ClampedArray(image.data), image.width, image.height);
}

/** O quadro 1 que vai ao encoder do vídeo: o desenho do Export Image no tamanho do documento sobre o fundo dele. */
async function flaVideoImage(f: NonNullable<CompareInput['flaVideo']>): Promise<ImageData> {
  const opened = await openedFla(f);
  const source = movieFrameSource(opened.doc, f.frame ?? 0);
  const image = await withSourceVideo(source, () => renderExportImage(source, exportPlan(source, 'full', f.resolution ?? 72), opened.doc.backgroundColor));
  return new ImageData(new Uint8ClampedArray(image.data), image.width, image.height);
}

/** O .fla aberto pelo importFla e exportado como o Export Image (PNG Full, 72 dpi, fundo transparente). */
async function flaSceneImage(f: NonNullable<CompareInput['flaScene']>): Promise<ImageData> {
  const opened = await openedFla(f);
  // Com `screen`, a tela escolhida pelo nome vira a atual antes da fonte: a imagem exportada de cada tela sozinha, sem passar pelo menu de exportação (que leva as mães).
  const picked = f.screen !== undefined ? opened.doc.screens?.screens.find((t) => t.name === f.screen) : undefined;
  if (f.screen !== undefined && !picked) throw new Error(`${f.name}: a tela "${f.screen}" não existe`);
  const switched = picked ? switchScreen(opened.doc, picked.id) : opened.doc;
  const doc = f.slide ? withCompareFonts(switched, f.fonts) : switched;
  const source = (f.slide ? exportImageSource : exportSource)(doc, null, f.frame ?? opened.view.frame, opened.view.scene);
  const image = await withSourceVideo(source, () => renderExportImage(source, exportPlan(source, 'full', 72), f.slide ? doc.backgroundColor : null));
  return new ImageData(new Uint8ClampedArray(image.data), image.width, image.height);
}

/** Desenha com os vídeos embutidos: a primeira passada anota os quadros que faltam; com eles prontos, limpa e desenha de novo. */
async function paintWithVideo(media: Doc['media'], draw: () => void, clear: () => void): Promise<void> {
  if (!media) return draw();
  const done = beginVideoDraw();
  withVideoMedia(media, draw);
  const { wants, missing } = done();
  if (!missing) return;
  await withVideoFrames(wants, media, () => {
    clear();
    withVideoMedia(media, draw);
  });
}

/** Uma cena de vídeo embutido no palco: o .fla dela, ou a montada pelas camadas com as streams dadas. */
async function videoStageImage(f: NonNullable<CompareInput['videoStage']>): Promise<ImageData> {
  const bytesOf = (b64: string): Uint8Array => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  let doc: Doc;
  if (f.fla !== undefined) {
    const opened = importFla(bytesOf(f.fla), 'video.fla');
    if (!opened.ok) throw new Error(opened.error.message);
    await ensureBitmaps(opened.doc);
    doc = opened.doc;
  } else doc = videoSceneDoc(f.scene!, (item) => bytesOf(f.streams![item]!));
  const canvas = Object.assign(document.createElement('canvas'), { width: f.size[0], height: f.size[1] });
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const clear = (): void => {
    ctx.fillStyle = doc.backgroundColor;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  };
  clear();
  await paintWithVideo(doc.media, () => withStageSampling(() => drawFrame(ctx, exportTimeline(doc.timelines[0]!), f.frame, 1, doc.library), [0, 0]), clear);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

async function exportedImage(input: CompareInput): Promise<ImageData> {
  if (input.flaScene) return flaSceneImage(input.flaScene);
  if (input.flaGif) return flaGifImage(input.flaGif);
  if (input.flaVideo) return flaVideoImage(input.flaVideo);
  if (input.flaStage) return flaStageImage(input.flaStage);
  if (input.videoStage) return videoStageImage(input.videoStage);
  if (input.flaSlide) return flaSlideImage(input.flaSlide);
  if (input.dxfStage) return dxfStageImage(input.dxfStage);
  if (input.gifScene) return gifFrameImage(input.gifScene);
  if (input.ours) return rawOf(await loadImage(input.ours));
  const e = input.exportScene!;
  if (e.encodeOnly) {
    // Só o codificador: o PNG de 24 bits do original entra no encodeJpeg com as opções da entrada.
    const raw = rawOf(await loadImage(e.encodeOnly));
    const o = exportCaseOf(e.json, e.entry).jpeg!;
    const jpeg = encodeJpeg({ width: raw.width, height: raw.height, data: new Uint8Array(raw.data.buffer, raw.data.byteOffset, raw.data.byteLength) }, { quality: o.quality, progressive: o.progressive, dpi: o.resolution });
    return rawOf(await loadImage(dataUrl('image/jpeg', jpeg)));
  }
  if (e.format === 'svg') {
    return rawOf(await loadImage(dataUrl('image/svg+xml', new TextEncoder().encode(exportSvg(exportCaseOf(e.json, e.entry).source)))));
  }
  const c = exportCaseOf(e.json, e.entry);
  const o = (c.png ?? c.jpeg)!;
  const plan = exportPlan(c.source, o.include, o.resolution);
  if (c.jpeg) {
    const image = renderExportImage(c.source, plan, c.source.background);
    return rawOf(await loadImage(dataUrl('image/jpeg', encodeJpeg(image, { quality: c.jpeg.quality, progressive: c.jpeg.progressive, dpi: o.resolution }))));
  }
  const png = c.png!;
  const image: RgbaImage = renderExportImage(c.source, plan, png.colors === 'bit24alpha' ? null : c.source.background);
  if (png.colors === 'bit8') {
    // O 8 bit é a paleta web: os pixels que o arquivo teria.
    const index = quantizeWebPalette(image);
    const data = new Uint8ClampedArray(image.width * image.height * 4);
    index.forEach((p, i) => data.set([WEB_PALETTE[p * 3]!, WEB_PALETTE[p * 3 + 1]!, WEB_PALETTE[p * 3 + 2]!, 255], i * 4));
    return new ImageData(data, image.width, image.height);
  }
  return new ImageData(new Uint8ClampedArray(image.data), image.width, image.height);
}

async function compareOne(input: CompareInput): Promise<CompareResult> {
  const refImage = await loadImage(input.refPng);
  const { width, height } = refImage;
  const canvas = (w: number) => Object.assign(document.createElement('canvas'), { width: w, height });

  const ref = canvas(width);
  const refCtx = ref.getContext('2d')!;
  // O alfa do PNG do original, antes de compor sobre o branco: a vizinhança dos pixels de miolo tem de ser opaca.
  const raw = canvas(width).getContext('2d')!;
  raw.drawImage(refImage, 0, 0);
  const rawData = raw.getImageData(0, 0, width, height).data;
  // O original exporta o PNG com fundo transparente; compomos sobre o branco do palco.
  refCtx.fillStyle = '#ffffff'; // doc-color: fundo branco da página de compare (ferramenta)
  refCtx.fillRect(0, 0, width, height);
  refCtx.drawImage(refImage, 0, 0);

  const ours = canvas(width);
  const ctx = ours.getContext('2d')!;
  ctx.fillStyle = '#ffffff'; // doc-color: fundo branco da página de compare (ferramenta)
  ctx.fillRect(0, 0, width, height);
  // O Export Image; um tamanho diferente do do original conta como tudo diferente.
  let oursRaw: ImageData | null = null;
  let ourSize: [number, number] | undefined;
  if (input.exportScene || input.ours || input.gifScene || input.flaScene || input.flaStage || input.flaSlide || input.dxfStage || input.flaGif || input.flaVideo || input.videoStage) {
    oursRaw = await exportedImage(input);
    if (oursRaw.width !== width || oursRaw.height !== height) ourSize = [oursRaw.width, oursRaw.height];
    else {
      const tmp = Object.assign(document.createElement('canvas'), { width, height });
      tmp.getContext('2d')!.putImageData(oursRaw, 0, 0);
      ctx.drawImage(tmp, 0, 0);
    }
  } else if (input.frame) {
    const scene = buildFrameScene(input.frame.steps);
    let doc = scene.doc;
    const overlay = input.frame.overlay;
    if (overlay) {
      const inked = refAsShape(overlay.shape);
      // Sem `stroke`, a forma inteira do original (os gradientes já vêm no preenchimento e no traço).
      const pencil = { edges: overlay.stroke ? inked.edges.filter((e) => e.stroke?.color === overlay.stroke) : inked.edges };
      doc = drawOnLayer(doc, scene.layers.current, scene.frame, pencil);
    }
    ctx.save();
    ctx.scale(input.frame.zoom, input.frame.zoom);
    drawFrame(ctx, doc.timelines[0]!, scene.frame, 1 / input.frame.zoom);
    ctx.restore();
  } else if (input.tween) {
    let doc = tweenSceneOf(input.tween.scene);
    if (input.tween.f6) {
      const t = doc.timelines[0]!;
      const at = input.tween.frame - 1;
      const cells = selectionOfEntries(t, new Map([[0, [{ start: at, end: at + 1 }]]]), { layer: 0, frame: at });
      const r = convertToKeyframes(t, cells, at, 0, false);
      if (r) doc = { ...doc, timelines: [r.timeline] };
    }
    drawFrame(ctx, doc.timelines[0]!, input.tween.frame - 1, 1);
  } else if (input.hintScene) {
    const s = input.hintScene;
    const doc = hintSceneOf(s.steps ? { steps: s.steps } : { scene: s.scene! }, hintsFromJson(s.hints));
    drawFrame(ctx, doc.timelines[0]!, s.frame - 1, 1);
  } else if (input.tweenStage) {
    let doc = buildSymbolScene(input.tweenStage.steps).doc;
    const at = input.tweenStage.classicAt;
    if (at !== undefined) {
      const t = doc.timelines[0]!;
      const cells = selectionOfEntries(t, new Map(t.layers.map((_, i) => [i, [{ start: at - 1, end: at }]] as const)), null);
      const made = createClassicTween(doc, cells, at - 1);
      if (made) doc = made.doc;
    }
    // O arraste no 10 deixa o keyframe do F6 ali (o primeiro Ctrl+Z só devolve a posição): `f6At` faz o Convert to Keyframes nesse quadro.
    const f6 = input.tweenStage.f6At;
    if (f6 !== undefined) {
      const t = doc.timelines[0]!;
      const cells = selectionOfEntries(t, new Map([[0, [{ start: f6 - 1, end: f6 }]]]), { layer: 0, frame: f6 - 1 });
      const r = convertToKeyframes(t, cells, f6 - 1, 0, false);
      if (r) doc = { ...doc, timelines: [r.timeline] };
    }
    drawColorScene(ctx, doc, input.tweenStage.frame - 1, input.tweenStage.onion ?? false);
  } else if (input.classicTween) {
    // As (lib) saem sem tween e o Create Classic Tween de verdade o põe (com a conversão em Tween N).
    const lib = !!(input.classicTween.scene as { scene: { lib?: boolean } }).scene.lib;
    let { doc } = classicSceneOf(input.classicTween.scene, { tween: !lib });
    if (lib) {
      const t = doc.timelines[0]!;
      const made = createClassicTween(doc, selectionOfEntries(t, new Map([[0, [{ start: 0, end: 1 }]]]), null), 0);
      if (made) doc = made.doc;
    }
    drawColorScene(ctx, doc, input.classicTween.frame - 1, false);
  } else if (input.maskScene) {
    drawMaskScene(ctx, input.maskScene);
  } else if (input.guideScene) {
    drawGuideScene(ctx, input.guideScene);
  } else if (input.loopScene) {
    const doc = loopingSceneOf(input.loopScene.json);
    drawFrame(ctx, doc.timelines[0]!, input.loopScene.frame - 1, 1, doc.library);
  } else if (input.filterScene) {
    drawFilterScene(ctx, input.filterScene);
  } else if (input.colorScene) {
    const scene = input.colorScene;
    const built = scene.steps ? buildSymbolScene(scene.steps) : null;
    const doc: Doc = built ? built.doc : colorEffectSceneOf(scene.json);
    drawColorScene(ctx, doc, built?.frame ?? 0, !!scene.onion);
  } else if (input.styleScene) {
    const content = styleFigureContent(input.styleScene.json, input.styleScene.loose);
    ctx.save();
    ctx.scale(input.styleScene.zoom, input.styleScene.zoom);
    drawShape(ctx, content.shape, 1 / input.styleScene.zoom);
    drawElements(ctx, content.elements, 1 / input.styleScene.zoom);
    ctx.restore();
  } else drawShape(ctx, buildScenario(input.steps!));

  const a = refCtx.getImageData(0, 0, width, height).data;
  const b = ctx.getImageData(0, 0, width, height).data;
  const diff = new ImageData(width, height);
  let mismatched = 0;
  let ignored = 0;
  const inIgnored = (x: number, y: number): boolean => !!input.ignore?.some(([rx, ry, rw, rh]) => x >= rx && x < rx + rw && y >= ry && y < ry + rh);
  const threshold = input.all ?? input.smooth ?? input.tolerance ?? THRESHOLD;
  let sum = 0;
  /** Pixel liso: o 5×5 em volta dele, no PNG do original, é opaco e varia no máximo ±16 por canal. */
  const smooth = (x: number, y: number): boolean => {
    if (x < 2 || y < 2 || x >= width - 2 || y >= height - 2) return false;
    const c = (y * width + x) * 4;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const n = ((y + dy) * width + x + dx) * 4;
        if (rawData[n + 3] !== 255) return false;
        for (let k = 0; k < 3; k++) if (Math.abs(rawData[n + k]! - rawData[c + k]!) > 16) return false;
      }
    }
    return true;
  };
  /** Pixel de miolo: o 3×3 em volta dele, no PNG do original, é opaco e uniforme a ±2 (fora disso o antisserrilhado das bordas decide). */
  const interior = (x: number, y: number): boolean => {
    if (x < 1 || y < 1 || x >= width - 1 || y >= height - 1) return false;
    const c = (y * width + x) * 4;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const n = ((y + dy) * width + x + dx) * 4;
        if (rawData[n + 3] !== 255) return false;
        for (let k = 0; k < 3; k++) if (Math.abs(rawData[n + k]! - rawData[c + k]!) > 2) return false;
      }
    }
    return true;
  };
  for (let i = 0; i < a.length; i += 4) {
    const d = Math.max(Math.abs(a[i]! - b[i]!), Math.abs(a[i + 1]! - b[i + 1]!), Math.abs(a[i + 2]! - b[i + 2]!));
    const pixel = i / 4;
    const x = pixel % width;
    const y = Math.floor(pixel / width);
    // O desenho dos estilos aleatórios não é o do original pixel a pixel: o composto fica, a contagem não.
    sum += Math.abs(a[i]! - b[i]!) + Math.abs(a[i + 1]! - b[i + 1]!) + Math.abs(a[i + 2]! - b[i + 2]!);
    const skipped = input.ignore !== undefined && inIgnored(x, y);
    if (skipped) ignored++;
    const bad = !skipped && !input.measure && d > threshold && (input.all !== undefined ? true : input.smooth !== undefined ? smooth(x, y) : input.tolerance === undefined || interior(x, y));
    if (bad) mismatched++;
    diff.data.set(bad ? [255, 0, 0, 255] : [255 - d, 255 - d, 255 - d, 255], i);
  }

  // As medidas do PNG do original (o alfa) e do canvas de verdade (preto sobre branco), pela mesma função; a 1ª faixa de cada espessura.
  let measures: CompareResult['measures'];
  if (input.measure && input.measure.steps.length > 0) {
    const refImage = { width, height, data: new Uint8Array(rawData.buffer.slice(rawData.byteOffset, rawData.byteOffset + rawData.byteLength)) };
    const oursImage = { width, height, data: new Uint8Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)) };
    const refM = measureStrokes(refImage, input.measure.steps);
    const oursM = measureStrokes(oursImage, input.measure.steps);
    const band = (ms: ReturnType<typeof measureStrokes>, t: number) => aggregate(bandsOf(ms, t)[0] ?? []);
    measures = {
      t1: { ref: band(refM, 1), ours: band(oursM, 1) },
      t4: { ref: band(refM, 4), ours: band(oursM, 4) },
      t10: { ref: band(refM, 10), ours: band(oursM, 10) },
    };
  }

  // O alfa dos pixels de miolo (o 3×3 do alfa do original uniforme a ±2) contra o do arquivo; só quando o original gravou alfa.
  let alphaMismatched: number | undefined;
  if (oursRaw && !ourSize && rawData.some((v, i) => i % 4 === 3 && v < 255)) {
    alphaMismatched = 0;
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const c0 = rawData[(y * width + x) * 4 + 3]!;
        let uniform = true;
        for (let dy = -1; dy <= 1 && uniform; dy++) for (let dx = -1; dx <= 1; dx++) if (Math.abs(rawData[((y + dy) * width + x + dx) * 4 + 3]! - c0) > 2) uniform = false;
        if (uniform && Math.abs(c0 - oursRaw.data[(y * width + x) * 4 + 3]!) > 3) alphaMismatched++;
      }
    }
  }
  if (ourSize) mismatched = width * height;
  const video = input.video && videoMeasure(a, b, width, height, input.video);

  const composite = canvas(width * 3);
  const c = composite.getContext('2d')!;
  c.drawImage(ref, 0, 0);
  c.drawImage(ours, width, 0);
  c.putImageData(diff, width * 2, 0);
  return { name: input.name, width, height, mismatched, ...(input.ignore ? { ignored } : {}), ...(ourSize ? { ourSize } : {}), ...(alphaMismatched !== undefined ? { alphaMismatched } : {}), mean: sum / (width * height * 3), ...(video ? { video } : {}), ...(measures ? { measures } : {}), ...(input.smooth !== undefined ? { smooth: true } : input.tolerance === undefined ? {} : { interior: true }), composite: composite.toDataURL('image/png') };
}

/** A diferença dentro do retângulo do vídeo (cortado na imagem). Retângulo vazio conta como reprovado. */
function videoMeasure(a: Uint8ClampedArray, b: Uint8ClampedArray, width: number, height: number, v: NonNullable<CompareInput['video']>): NonNullable<CompareResult['video']> {
  const [x, y, w, h] = v.rect;
  const sums: number[] = [];
  let max = 0;
  for (let py = Math.max(0, Math.ceil(y)); py < Math.min(height, Math.floor(y + h)); py++) {
    for (let px = Math.max(0, Math.ceil(x)); px < Math.min(width, Math.floor(x + w)); px++) {
      const i = (py * width + px) * 4;
      const d = [Math.abs(a[i]! - b[i]!), Math.abs(a[i + 1]! - b[i + 1]!), Math.abs(a[i + 2]! - b[i + 2]!)] as const;
      sums.push(d[0] + d[1] + d[2]);
      max = Math.max(max, ...d);
    }
  }
  const meanOf = (n: number): number => sums.slice(0, n).reduce((t, s) => t + s, 0) / (n * 3);
  const mean = meanOf(sums.length);
  let trimmed: number | undefined;
  if (v.trim) {
    sums.sort((p, q) => p - q);
    trimmed = meanOf(Math.floor(sums.length * (1 - v.trim)));
  }
  return { mean, max, ...(trimmed !== undefined ? { trimmed } : {}), over: !((trimmed ?? mean) <= v.maxMean), ...(v.reason ? { reason: v.reason } : {}) };
}

declare global {
  interface Window {
    runCompare: (inputs: CompareInput[], files?: readonly string[]) => Promise<CompareResult[]>;
  }
}

window.runCompare = async (inputs, files = []) => {
  sharedFiles = files;
  const results: CompareResult[] = [];
  for (const input of inputs) results.push(await compareOne(input));
  return results;
};

// Window.runVideoCompare (o vídeo gravado contra o desenho do documento), usado pela ação e2e compareVideo.
import './videoCompare';
