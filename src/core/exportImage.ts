// Export Image: o que sai na imagem e em que tamanho. A fonte (a cena, ou um símbolo em edição, no quadro atual), a Timeline como é exportada,
// a caixa do Minimum Image Area e o plano (W × H e a matriz documento → imagem). Regra completa e.
// Puro e imutável; nada daqui entra no documento nem no Desfazer.

import { bitmapLocalBox } from './bitmap';
import { documentHasVideo, videoLocalBox } from './embeddedVideo';
import { EXPORT_SCREEN_CHAIN, type ScreenChain } from './bitmapSampling';
import { fieldBox } from './text/field';
import { DXF_FILTER_BASE_MARGIN, dxfFilterMargin, type DxfFilterMargin } from './dxf/dxfFilterMargin';
import type { Filter } from './filters';
import { applyMatrix, compose, IDENTITY, type Matrix } from './affine';
import {
  keyframeAt,
  timelineFrameCount,
  type Doc,
  type FrameContent,
  type FrameElement,
  type MediaItem,
  type SymbolItem,
  type Timeline,
} from './document';
import { curveSeg, lineSeg, segmentBounds, type Box, type Point, type Segment } from './geometry';
import { isEmptyInstance } from './group';
import { guideLayerOf } from './guidePath';
import { isFolder } from './layers';
import type { JpegExportOptions, PngExportOptions } from './exportDialog';
import { maskClipAt, maskRoles, type MaskClip, type MaskRole } from './mask';
import { shownLayerAt } from './looping';
import { isTweenFrame, type TweenFrame } from './shapeTween';
import type { Shape } from './shape';

export type ExportFormat = 'png' | 'jpeg' | 'svg' | 'dxf';
export type ExportArea = 'minimum' | 'full';

/** O pedido de uma exportação de imagem já conferido (o que o OK da janela dá); vinha do renderer, o plano do MCP o carrega. */
export type ExportRequest = { format: 'png'; options: PngExportOptions } | { format: 'jpeg'; options: JpegExportOptions } | { format: 'svg' } | { format: 'dxf' };

/** Uma tela de um slide: a fonte dela (a timeline, o quadro e a cadeia de translações para o bitmap sem suavização) e a translação dela no palco. */
export interface SlideScreenSource {
  readonly source: ExportSource;
  readonly matrix: Matrix;
}

/** O que sai: uma Timeline (a da cena ou a de um símbolo, em coordenadas dele) num quadro, com a Library e o tamanho e fundo do documento; ou um slide (`slide`). */
export interface ExportSource {
  readonly timeline: Timeline;
  /** Quadro atual da Timeline, a partir de 0. */
  readonly frame: number;
  readonly library: readonly SymbolItem[];
  readonly width: number;
  readonly height: number;
  /** #rrggbb do documento. */
  readonly background: string;
  /** A mídia do documento, só quando ele tem vídeo: de onde o desenho tira as streams. */
  readonly media?: readonly MediaItem[];
  /**
   * Documento de telas na tela atual: as translações das telas que o plano já soma na matriz, e os bitmaps sem suavização seguem a conta das telas (bitmapSampling.ts). A exportação
   * desenha a timeline da tela nas coordenadas dela, sem as matrizes das telas (EXPORT_SCREEN_CHAIN, o que exportSource põe, com o buffer dos filtros na posição exata e misturado);
   * a captura do palco soma a da tela atual na matriz e leva a cadeia dela (screenChain, buffer ao pixel inteiro). Ausente no documento comum e na edição de um símbolo.
   */
  readonly screens?: ScreenChain;
  /**
   * O slide de uma apresentação: as telas que ele mostra, de baixo para cima. Com ele, é isto que se mede, desenha e grava; `timeline` e `frame` ficam com os da tela do slide só para
   * a fonte continuar completa. As fontes de dentro nunca têm `slide`.
   */
  readonly slide?: readonly SlideScreenSource[];
}

/**
 * `doc` = o documento como o Save o grava (documentForSaveInSymbol: seleção levantada fundida, edição de grupo desfeita). `symbolId` = o símbolo em
 * edição (hostSymbol(levels), null na cena): sai a Timeline guardada do símbolo e `frame` é o quadro atual dela. Não muta; símbolo inexistente cai na cena.
 * `scene` = a cena atual (índice no documento real; padrão 0): na cena sai doc.timelines[scene] (o Minimum Image Area conta só ela).
 */
export function exportSource(doc: Doc, symbolId: string | null, frame: number, scene = 0): ExportSource {
  const library = doc.library ?? [];
  const item = symbolId === null ? undefined : library.find((s) => s.id === symbolId);
  return {
    timeline: item ? item.timeline : (doc.timelines[scene] ?? doc.timelines[0]!),
    frame: Math.max(0, frame),
    library,
    width: doc.width,
    height: doc.height,
    background: doc.backgroundColor,
    ...(documentHasVideo(doc) ? { media: doc.media! } : {}),
    ...(doc.screens && !item ? { screens: EXPORT_SCREEN_CHAIN } : {}),
  };
}

const timelineMemo = new WeakMap<Timeline, Timeline>();

/**
 * A Timeline como sai: Guide com visible false (o conteúdo não sai, mas o caminho de movimento continua valendo para as presas), outline false em todas
 * (contorno sai preenchido), Mask e Masked com locked true (o corte vale mesmo destravado: o export do original é o render do SWF, escolha do Flush).
 * Escondidas continuam escondidas. Estável: a mesma Timeline dá o mesmo objeto.
 */
export function exportTimeline(t: Timeline): Timeline {
  const hit = timelineMemo.get(t);
  if (hit) return hit;
  let changed = false;
  const layers = t.layers.map((l) => {
    const visible = l.layerType === 'guide' ? false : l.visible;
    const locked = l.layerType === 'mask' || l.layerType === 'masked' ? true : l.locked;
    if (visible === l.visible && locked === l.locked && !l.outline) return l;
    changed = true;
    return { ...l, visible, locked, outline: false };
  });
  const out = changed ? { ...t, layers } : t;
  timelineMemo.set(t, out);
  return out;
}

const withoutEmptyInstances = (c: FrameContent): FrameContent => (c.elements.some(isEmptyInstance) ? { shape: c.shape, elements: c.elements.filter((e) => !isEmptyInstance(e)) } : c);

/** O conteúdo de uma camada no quadro, como o palco o mostra (shownLayerAt com a guia), sem as instâncias de símbolo vazio (decisão 14). */
export function exportShownLayer(t: Timeline, index: number, frame: number, library: readonly SymbolItem[]): FrameContent | TweenFrame | null {
  const layer = t.layers[index];
  if (!layer || isFolder(layer)) return null;
  const shown = shownLayerAt(layer, frame, library, frame, guideLayerOf(t, index));
  if (!shown) return null;
  return isTweenFrame(shown) ? shown : withoutEmptyInstances(shown);
}

/**
 * O quadro como o Export Image o pinta, sem desenho. `layers[i]` = o que a linha i pinta (exportShownLayer da Timeline exportada; null = pasta, escondida, Guide, papel 'hidden' ou nada
 * no quadro); `roles` = exportMaskRoles; `clips` = o corte de cada máscara que algum papel 'clipped' usa (maskClipAt; null = sem corte).
 */
export interface ExportFrame {
  readonly layers: readonly (FrameContent | TweenFrame | null)[];
  readonly roles: readonly MaskRole[];
  readonly clips: ReadonlyMap<number, MaskClip | null>;
  /** Copiado da fonte (ExportSource.screens): o pintor liga a conta das telas na amostragem do bitmap, com a cadeia de telas que o plano já trouxe (e, na exportação, a mistura do buffer). */
  readonly screens?: ScreenChain;
  /** A Library da fonte: o pintor desenha as hachuras de símbolo por ela (as prontas não precisam). Ausente = só as prontas (a página do HTML Canvas não tem a Library). */
  readonly library?: readonly SymbolItem[];
  /** Copiado da fonte (ExportSource.media). */
  readonly media?: readonly MediaItem[];
}

/**
 * O quadro `source.frame` da fonte, pronto para o pintor (paintExportFrame): o produtor único do que o Export Image desenha. Os objetos são os memos do palco (exportShownLayer,
 * maskClipAt), então o mesmo quadro dá os mesmos objetos. Não muta. Num slide é chamado em cada parte (`slide[i].source`), nunca na fonte do slide.
 */
export function exportFrameOf(source: ExportSource): ExportFrame {
  const t = exportTimeline(source.timeline);
  const roles = exportMaskRoles(t);
  const layers = t.layers.map((layer, i) => (isFolder(layer) || !layer.visible || roles[i]!.kind === 'hidden' ? null : exportShownLayer(t, i, source.frame, source.library)));
  const clips = new Map<number, MaskClip | null>();
  for (const role of roles) if (role.kind === 'clipped' && !clips.has(role.mask)) clips.set(role.mask, maskClipAt(t, role.mask, source.frame, source.library));
  return { layers, roles, clips, library: source.library, ...(source.media ? { media: source.media } : {}), ...(source.screens ? { screens: source.screens } : {}) };
}

// ---- Caixa do Minimum Image Area ----

const union = (a: Box | null, b: Box | null): Box | null => (!a ? b : !b ? a : { minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) });
const grow = (b: Box, by: number): Box => ({ minX: b.minX - by, minY: b.minY - by, maxX: b.maxX + by, maxY: b.maxY + by });

function moved(s: Segment, m: Matrix | null): Segment {
  if (!m) return s;
  const [a, c, b] = [applyMatrix(m, s.a), applyMatrix(m, s.c), applyMatrix(m, s.b)] as [Point, Point, Point];
  return s.line ? lineSeg(a, b) : curveSeg(a, c, b);
}

/** A caixa de uma forma levada por `m`, cada aresta aumentada da meia espessura do próprio traço (o traço não escala). */
function shapeBox(shape: Shape, m: Matrix | null): Box | null {
  let box: Box | null = null;
  for (const e of shape.edges) {
    const b = segmentBounds(moved(e.seg, m));
    box = union(box, e.stroke ? grow(b, e.stroke.thickness / 2) : b);
  }
  return box;
}

function tweenBox(frame: TweenFrame, m: Matrix | null): Box | null {
  let box = shapeBox(frame.strokes, m);
  for (const f of frame.fills) for (const loop of f.loops) for (const s of loop) box = union(box, segmentBounds(moved(s, m)));
  return box;
}

/** As opções de caixa já com o padrão (nenhuma ligada): o que a recursão carrega. */
type BoxOptions = Required<Omit<ContentBoxOptions, 'filters'>> & Pick<ContentBoxOptions, 'filters'>;
const PLAIN_BOX: BoxOptions = { skipHidden: false, bitmapAtOrigin: false, filters: undefined, texts: false };

/** A caixa alinhada aos eixos dos quatro cantos de `box` levados por `m` (sem matriz: a própria caixa). */
function movedBox(box: Box, m: Matrix | null): Box {
  const corners: Point[] = [
    [box.minX, box.minY],
    [box.maxX, box.minY],
    [box.maxX, box.maxY],
    [box.minX, box.maxY],
  ];
  const moved = m ? corners.map((p) => applyMatrix(m, p)) : corners;
  return { minX: Math.min(...moved.map((p) => p[0])), minY: Math.min(...moved.map((p) => p[1])), maxX: Math.max(...moved.map((p) => p[0])), maxY: Math.max(...moved.map((p) => p[1])) };
}

/** O pixel inteiro do twip mais perto (o erro de ponto flutuante de 351,9999999 não vira 351). */
const floorPixel = (v: number): number => Math.floor(Math.round(v * 20) / 20);

/**
 * A caixa de um elemento com filtro ligado no Match Contents e no Minimum Image Area: a margem (`pad`, de `dxfFilterMargin`, pixels do palco) entra sobre a
 * caixa em pixels inteiros, não somada de cada lado como no DXF. Com (L, T, R, B) = `box` a caixa começa em (L − (pad.left − 2), T − (pad.top − 2)), com o canto
 * 2 px para dentro (os 2 da base ficam dentro do elemento), e mede ⌊R⌋ − ⌊L⌋ + pad.left + pad.right por ⌊B⌋ − ⌊T⌋ + pad.top + pad.bottom. O canto não é
 * arredondado (o Match Contents leva ao twip depois; o plano da exportação conta o lado em twips). Puro.
 */
export function imageFilterBox(box: Box, pad: DxfFilterMargin): Box {
  const minX = box.minX - (pad.left - DXF_FILTER_BASE_MARGIN);
  const minY = box.minY - (pad.top - DXF_FILTER_BASE_MARGIN);
  const width = floorPixel(box.maxX) - floorPixel(box.minX) + pad.left + pad.right;
  const height = floorPixel(box.maxY) - floorPixel(box.minY) + pad.top + pad.bottom;
  return { minX, minY, maxX: minX + width, maxY: minY + height };
}

/** Os filtros ligados esticam a caixa pela margem de `dxfFilterMargin` (pixels do palco), pela regra pedida: 'dxf' soma a margem de cada lado; 'image' é a `imageFilterBox`. */
function filtered(box: Box, filters: readonly Filter[] | undefined, options: BoxOptions): Box {
  const pad = options.filters ? dxfFilterMargin(filters) : null;
  if (!pad) return box;
  if (options.filters === 'image') return imageFilterBox(box, pad);
  return { minX: box.minX - pad.left, minY: box.minY - pad.top, maxX: box.maxX + pad.right, maxY: box.maxY + pad.bottom };
}

function elementBox(e: FrameElement, outer: Matrix | null, library: readonly SymbolItem[], options: BoxOptions): Box | null {
  const m = e.matrix ? (outer ? compose(outer, e.matrix) : e.matrix) : outer;
  // O DXF conta o bitmap pela caixa dele sem a posição: de (0, 0) até o tamanho, sem matriz nenhuma.
  if (e.bitmap && options.bitmapAtOrigin) return bitmapLocalBox(e);
  // O campo de texto: a caixa do campo (a área com a margem de 2 px), levada pela matriz pelos quatro cantos; o filtro ligado a estica.
  // O vídeo conta pelos quatro cantos, como o bitmap; o DXF não o leva.
  if (e.video) return options.bitmapAtOrigin ? null : movedBox(videoLocalBox(e)!, m);
  if (e.text) return options.texts ? filtered(movedBox(fieldBox(e.text), m), e.text.filters, options) : null;
  // O bitmap conta pela caixa dos quatro cantos levados pela matriz (Export Image "content").
  if (e.bitmap) {
    const local = bitmapLocalBox(e)!;
    const corners: Point[] = [[local.minX, local.minY], [local.maxX, local.minY], [local.maxX, local.maxY], [local.minX, local.maxY]];
    const moved = m ? corners.map((p) => applyMatrix(m, p)) : corners;
    return { minX: Math.min(...moved.map((p) => p[0])), minY: Math.min(...moved.map((p) => p[1])), maxX: Math.max(...moved.map((p) => p[0])), maxY: Math.max(...moved.map((p) => p[1])) };
  }
  if (e.instance) {
    const item = library.find((s) => s.id === e.instance!.symbolId);
    const box = item ? symbolBoxWith(item, library, options) : null;
    if (!box) return null;
    return filtered(movedBox(box, m), e.instance.filters, options);
  }
  return contentBox({ shape: e.shape, elements: e.elements }, m, library, options);
}

function contentBox(c: FrameContent, m: Matrix | null, library: readonly SymbolItem[], options: BoxOptions): Box | null {
  let box = shapeBox(c.shape, m);
  for (const e of c.elements) box = union(box, elementBox(e, m, library, options));
  return box;
}

/** Como o filtro ligado de uma instância ou de um campo estica a caixa: 'dxf' soma a margem de cada lado (o arquivo DXF); 'image' é a do Match Contents e do Minimum Image Area (`imageFilterBox`). */
export type FilterBoxRule = 'dxf' | 'image';

/**
 * Os ajustes da caixa de todos os quadros. Sem nenhum o resultado é o da caixa das formas, dos bitmaps e dos símbolos sem filtro (Show All, miniatura);
 * o DXF liga `bitmapAtOrigin`, `filters: 'dxf'` e `texts`; o Match Contents e o Minimum Image Area ligam `IMAGE_CONTENT_BOX`.
 */
export interface ContentBoxOptions {
  /** A camada escondida não conta (o Match Contents). */
  readonly skipHidden?: boolean;
  /** Bitmap pela caixa local, de (0, 0) até o tamanho, sem a matriz de posição. */
  readonly bitmapAtOrigin?: boolean;
  /** Instância e campo de texto com filtro ligado esticam a caixa pela margem de `dxfFilterMargin`, pela regra dada. Ausente: o filtro não mexe na caixa. */
  readonly filters?: FilterBoxRule;
  /** O campo de texto entra pela caixa dele (com a margem), levada pela matriz. */
  readonly texts?: boolean;
}

/** As opções do Minimum Image Area (`exportContentBox`) e, com `skipHidden`, do Match Contents: o campo conta pela caixa dele e o filtro estica pela regra da imagem. */
export const IMAGE_CONTENT_BOX: ContentBoxOptions = { texts: true, filters: 'image' };

/**
 * A caixa de todos os quadros de uma Timeline (camadas que não são pasta nem Guide; escondidas entram, menos com `skipHidden`, que é o Match
 * Contents), com meio traço.
 */
export function timelineContentBox(t: Timeline, library: readonly SymbolItem[], opts?: ContentBoxOptions): Box | null {
  const options: BoxOptions = opts ? { ...PLAIN_BOX, ...opts } : PLAIN_BOX;
  const exported = exportTimeline(t);
  let box: Box | null = null;
  const frames = timelineFrameCount(t);
  exported.layers.forEach((layer, i) => {
    if (isFolder(layer) || layer.layerType === 'guide' || (options.skipHidden && !layer.visible)) return;
    const seen = new Set<unknown>();
    for (let f = 0; f < frames; f++) {
      // Um keyframe sem tween mostra sempre o mesmo conteúdo: conta uma vez.
      const k = keyframeAt(layer, f);
      if (!k) continue;
      if (k.tween === 'none') {
        if (seen.has(k)) continue;
        seen.add(k);
      }
      const shown = exportShownLayer(exported, i, f, library);
      if (!shown) continue;
      box = union(box, isTweenFrame(shown) ? tweenBox(shown, null) : contentBox(shown, null, library, options));
    }
  });
  return box;
}

/**
 * Caixa do Minimum Image Area: união, em todos os quadros e em todas as camadas que não são pasta nem Guide (escondidas dentro), do conteúdo mostrado:
 * cada aresta pela segmentBounds da geometria (levada pela matriz acumulada dos grupos de fora) aumentada da meia espessura do próprio traço (sem
 * escalar); instância = os 4 cantos da caixa do símbolo (com traço, todos os quadros) levados pela matriz acumulada; campo de texto = os 4 cantos da
 * caixa do campo; o filtro ligado de uma instância ou de um campo estica a caixa (`imageFilterBox`). Num slide, a união das telas que ele mostra,
 * cada uma no lugar dela no palco. null se vazio.
 */
export function exportContentBox(source: ExportSource): Box | null {
  if (!source.slide) return timelineContentBox(source.timeline, source.library, IMAGE_CONTENT_BOX);
  return source.slide.reduce<Box | null>((box, part) => {
    const own = exportContentBox(part.source);
    return own ? union(box, movedBox(own, part.matrix)) : box;
  }, null);
}

/**
 * Show All: a caixa (com meio traço) do quadro `frame` de todas as camadas que não são pasta (escondidas e Guide entram: o original conta tudo o que
 * o quadro tem), levada por `place`. null se vazio. Os contornos e as travas não mudam a caixa, então a Timeline entra como está.
 */
export function frameContentBox(t: Timeline, frame: number, library: readonly SymbolItem[], place?: Matrix | null): Box | null {
  let box: Box | null = null;
  t.layers.forEach((layer, i) => {
    if (isFolder(layer)) return;
    const shown = exportShownLayer(t, i, frame, library);
    if (!shown) return;
    box = union(box, isTweenFrame(shown) ? tweenBox(shown, place ?? null) : contentBox(shown, place ?? null, library, PLAIN_BOX));
  });
  return box;
}

/**
 * Miniatura do Preview da Timeline: a caixa (com meio traço) do que a camada `index` mostra no quadro `frame`, de qualquer tipo de camada e
 * também escondida ou travada (o original mostra a miniatura nas duas). null se a linha é pasta, o quadro não existe ou está vazio.
 */
export function layerFrameContentBox(t: Timeline, index: number, frame: number, library: readonly SymbolItem[]): Box | null {
  const shown = exportShownLayer(t, index, frame, library);
  if (!shown) return null;
  return isTweenFrame(shown) ? tweenBox(shown, null) : contentBox(shown, null, library, PLAIN_BOX);
}

const symbolBoxMemo = new WeakMap<Timeline, WeakMap<readonly SymbolItem[], Map<string, Box | null>>>();

/** Com as opções que mudam a caixa: a chave do memo (o padrão é a chave vazia). */
const optionsKey = (o: BoxOptions): string => [o.bitmapAtOrigin && 'b', o.filters && 'f' + o.filters, o.texts && 't'].filter(Boolean).join('');

/** A caixa de um símbolo pelas opções (memo por Timeline, Library e opções): o símbolo dentro de um símbolo usa as mesmas. */
function symbolBoxWith(item: SymbolItem, library: readonly SymbolItem[], options: BoxOptions): Box | null {
  let byLibrary = symbolBoxMemo.get(item.timeline);
  if (!byLibrary) symbolBoxMemo.set(item.timeline, (byLibrary = new WeakMap()));
  let byOptions = byLibrary.get(library);
  if (!byOptions) byLibrary.set(library, (byOptions = new Map()));
  const key = optionsKey(options);
  if (!byOptions.has(key)) byOptions.set(key, timelineContentBox(item.timeline, library, { ...options, skipHidden: false }));
  return byOptions.get(key)!;
}

/** A caixa com meio traço de todos os quadros de um símbolo, nas coordenadas dele (a mesma regra, recursiva, memo por Timeline e Library). */
export function symbolExportBox(item: SymbolItem, library: readonly SymbolItem[]): Box | null {
  return symbolBoxWith(item, library, PLAIN_BOX);
}

// ---- Tamanho e plano ----

type Areas = Readonly<Record<ExportArea, { readonly w: number; readonly h: number }>>;

/** Largura e altura (px do documento, a 72 dpi) da área de cada Include: full = o documento; minimum = exportContentBox (com os campos de texto e o filtro), ou 72 × 72 (1 polegada) se vazio. */
export function exportAreaSizes(source: ExportSource): Areas {
  const box = exportContentBox(source);
  return {
    full: { w: source.width, h: source.height },
    minimum: box ? { w: box.maxX - box.minX, h: box.maxY - box.minY } : { w: 72, h: 72 },
  };
}

/** Lado em pixels: arredonda(lado × dpi / 72) com meio para cima, contado em twips (sem erro de ponto flutuante no ,5); no mínimo 1. */
export function exportPixels(side: number, resolution: number): number {
  const twips = Math.round(side * 20);
  return Math.max(1, Math.floor((twips * resolution + 720) / 1440));
}

export const MAX_EXPORT_PX = 8000;

export interface ExportPlan {
  readonly width: number;
  readonly height: number;
  /** Documento → imagem. Full: escala dpi/72. Minimum: escala W/largura e H/altura da caixa, origem no canto dela. */
  readonly matrix: Matrix;
  /** Tamanho de um pixel da imagem em unidades do documento (72/dpi), o `pixel` do drawShown. */
  readonly pixel: number;
}

/** Assume `resolution` já conferido (1 a 1200) por quem chama. */
export function exportPlan(source: ExportSource, include: ExportArea, resolution: number): ExportPlan {
  const pixel = 72 / resolution;
  if (include === 'full') {
    const [width, height] = [exportPixels(source.width, resolution), exportPixels(source.height, resolution)];
    // Com o palco decimal (397.85 × 133.45) o original estica o desenho ao tamanho inteiro da imagem (398 × 133): o quadrado até o canto sai de borda seca (pd-png-full-72). Com lado inteiro a escala é dpi/72, como sempre.
    const a = source.width > 0 ? width / source.width : resolution / 72;
    const d = source.height > 0 ? height / source.height : resolution / 72;
    return { width, height, matrix: { ...IDENTITY, a, d }, pixel };
  }
  const box = exportContentBox(source) ?? { minX: 0, minY: 0, maxX: 72, maxY: 72 };
  const [bw, bh] = [box.maxX - box.minX, box.maxY - box.minY];
  const [width, height] = [exportPixels(bw, resolution), exportPixels(bh, resolution)];
  // Uma caixa de largura ou altura 0 (reta fina sem traço) não tem escala: usa a de 72 dpi.
  const a = bw > 0 ? width / bw : resolution / 72;
  const d = bh > 0 ? height / bh : resolution / 72;
  return { width, height, matrix: { a, b: 0, c: 0, d, tx: -box.minX * a, ty: -box.minY * d }, pixel };
}

export const exportTooLarge = (plan: ExportPlan): boolean => plan.width > MAX_EXPORT_PX || plan.height > MAX_EXPORT_PX;

/**
 * Os papéis de máscara das exportações de imagem e filme (Export Image PNG/JPEG/SVG, GIF, vídeo), para uma Timeline já passada por
 * exportTimeline (Mask e Masked travadas): a máscara escondida corta como a visível (mshid: GIF, AVI e exportPNG iguais); a mascarada escondida
 * fica 'clipped' mas quem desenha a pula pelo olho; o conteúdo da máscara nunca sai ('hidden').
 */
export function exportMaskRoles(exported: Timeline): readonly MaskRole[] {
  return maskRoles(exported, { hiddenMaskClips: true });
}
