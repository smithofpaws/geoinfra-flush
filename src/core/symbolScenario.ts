// A cena que os roteiros montam (e os `steps` do roteiro de ações sym-*.json), refeita com as funções do
// core, para os testes que comparam Convert to Symbol com o que o original exportou. Só testes usam este módulo.
// Passos: ['rect'|'oval', [l,t,r,b], fill|null, stroke|null, espessura?], ['on'], ['off'], ['layer'], ['lock', i], ['unlock'], ['all'],
// ['selectall'], ['move', dx, dy], ['marquee' | 'selectrect', [l,t,r,b]], ['click', [x,y], soma?], ['deselect'], ['group'], ['transform', sx, sy, graus],
// ['symbol', tipo, nome, registro], ['probe', nome]. Nome '' = o do contador; registro 'top left' … 'center'.
// Quadros e camadas: ['removeFrames', a, b], ['folder', n, nome?] e ['hide', i].
// Library: ['delete'] apaga a seleção do palco, ['libFolder', 'A' | 'A/B'] cria a pasta (fechada), ['libMove', pasta, item] move o item (caminhos; '' = raiz), ['duplicate'] põe uma
// cópia de cada elemento selecionado no topo da pilha (só para o Use Count; o Edit > Duplicate de verdade é) e ['sleep', ms] avança o relógio
// da cena (o Date Modified dos símbolos seguintes). O relógio começa em CLOCK_START.

import { compose, rotateAbout, scaleAbout, translation, type Matrix } from './affine';
import { blankKeyframe, createDocument, drawOnLayer, frameContentAt, setFrameContent, type BitmapItem, type Doc, type GroupElement, type LayerType, type SymbolType } from './document';
import { bitmapElement, mediaOf, nextMediaId } from './bitmap';
import { DEFAULT_TOOLBAR } from './repaint';
import { drawObjectOnLayer } from './drawingObject';
import { gridMatrix } from './fixedMatrix';
import { quantize, type Point } from './geometry';
import {
  frameSelectionOf,
  groupSelection,
  groupsInsideRect,
  groupsOnly,
  hasShapeParts,
  pickableGroupAt,
  placeFrameSelection,
  selectionBox,
  toggleGroup,
  type FrameEdit,
} from './group';
import { replayGroupScenario, type GroupReplay, type GroupUiScenario, type ReplayOptions } from './groupScenario';
import { setElementPivot, transformFrameSelectionBy } from './groupTransform';
import { alignStageRect, alignStageSelection, type AlignCommand } from './align';
import { gradientFromSpec, insertFolderAbove, isGradientSpec, strokeOf } from './frameScenario';
import { insertKeyframeAt, removeFrames } from './frames';
import { classicStepOptions, setClassicTween, setKeyframeTween } from './tweenFrames';
import { colorEffectOfStep } from './colorEffectScenario';
import { isBlendMode } from './blend';
import { filtersOfStep } from './filterScenario';
import { applyStageBlend, applyStageFilterEdit } from './filters';
import { applyInstanceChange } from './instanceProps';
import { updateSelectedColorEffects } from './colorEffect';
import { applyLayerProperties, insertLayer, layerPropertiesOf, singleLayer, type LayerSelection } from './layers';
import { commitStageSelection, deleteStageSelection, groupStageSelection, type StageCommandEdit, marqueeOnLayers, moveStageSelection, selectAllOnLayers } from './multiLayer';
import { lift, marqueeRect, partOn, partsAt, placeStageSelection, stageParts, type PlacedSelection } from './selection';
import { gradientFill, lineShape, ovalShape, rectangleShape, type Edge, type Fill, type Shape } from './shape';
import { curveSeg, lineSeg } from './geometry';
import { addMotionGuide } from './guide';
import { styleSpecStroke, type StyleSpec } from './strokeStyleScenario';
import type { LoopMode } from './document';
import { createLibraryFolder, libraryEntries, libraryPath, libraryFoldersOf, moveLibraryItem } from './library';
import { convertToSymbol, suggestedSymbolName, type RegistrationPoint } from './symbol';
import { placeLibraryItem } from './symbolEdit';

/** O relógio da cena, em segundos desde 1970: a hora que o Convert to Symbol grava no Date Modified (nada do `Date.now()` nos testes). */
export const CLOCK_START = 1_800_000_000;

/** O id do item (símbolo ou pasta) pelo caminho "A/B/nome" (sem diferenciar maiúsculas, como o original). */
export function libraryIdByPath(doc: Doc, path: string): string | undefined {
  return libraryEntries(doc).find((e) => libraryPath(doc, e.id).toLowerCase() === path.toLowerCase())?.id;
}

export interface SymbolSceneState {
  doc: Doc;
  selection: PlacedSelection | null;
  layers: LayerSelection;
}

export interface SymbolScene extends SymbolSceneState {
  /** O quadro (a partir de 0) onde a montagem termina: o cursor da Timeline depois de `frame` e `insertKeyframe`. */
  frame: number;
  /** `['probe', nome]`: o estado naquele passo. */
  probes: Record<string, SymbolSceneState>;
}

const REGISTRATIONS: Readonly<Record<string, RegistrationPoint>> = {
  'top left': 'tl',
  'top center': 't',
  'top right': 'tr',
  'center left': 'l',
  center: 'c',
  'center right': 'r',
  'bottom left': 'bl',
  'bottom center': 'b',
  'bottom right': 'br',
};
const TYPES: Readonly<Record<string, SymbolType>> = { graphic: 'graphic', 'movie clip': 'movieClip', button: 'button' };
const TOLERANCE = 3;

/** O comando de um passo ['align', modo, estagio] / ['distribute', modo, estagio] / ['match', largura, altura, estagio] / ['space', eixo, estagio] e se vale To stage. */
export function alignStepCommand(s: readonly unknown[]): { cmd: AlignCommand; toStage: boolean } | null {
  const edge = (mode: unknown): string => String(mode).replace(' edge', '').replace('horizontal center', 'hcenter').replace('vertical center', 'vcenter');
  if (s[0] === 'align') return { cmd: ('al-' + edge(s[1])) as AlignCommand, toStage: s[2] === true };
  if (s[0] === 'distribute') return { cmd: ('di-' + edge(s[1])) as AlignCommand, toStage: s[2] === true };
  if (s[0] === 'match') return { cmd: s[1] && s[2] ? 'ma-wh' : s[1] ? 'ma-w' : 'ma-h', toStage: s[3] === true };
  if (s[0] === 'space') return { cmd: s[1] === 'horizontal' ? 'sp-h' : 'sp-v', toStage: s[2] === true };
  return null;
}

/** SkewSelection do original em volta de c (o mesmo de groupScenario.ts): { a: 1, b: tan(y), c: −tan(x), d: 1 }. */
function skewAbout(c: Point, xDegrees: number, yDegrees: number): Matrix {
  const tan = (degrees: number) => Math.tan((degrees * Math.PI) / 180);
  return compose(translation(c[0], c[1]), compose({ a: 1, b: tan(yDegrees), c: -tan(xDegrees), d: 1, tx: 0, ty: 0 }, translation(-c[0], -c[1])));
}

/** O que a montagem pede de fora (só testes). */
export interface SceneIO {
  /**
   * A cor sólida da barra no começo (o toolbar.fill do roteiro). Cada rect/oval/poly sólido a troca. Só com ela os gradientes nascem com `solid` (sem ela as cenas
   * de antes, e os .nfl que elas geram, continuam iguais); a barra de fábrica é DEFAULT_TOOLBAR.fillColor.
   */
  readonly barFill?: string;
  /** O item da Library de ['import', caminho, x, y] e de ['importLib', caminho]; sem ele, os passos são ignorados. */
  readonly bitmap?: (path: string) => BitmapItem;
  /** O ['group'] age em todas as camadas selecionadas, um grupo em cada (o group() do original depois do selectall). Ausente = só na atual. */
  readonly groupEveryLayer?: boolean;
  /**
   * O campo do passo ['text', ...]: o teste o monta (precisa de fontes) com a caixa pedida (l, t, r, b), o texto e o tamanho. Sem ele o passo lança erro
   * (o teste pula antes, por falta de fontes).
   */
  readonly text?: (spec: { readonly l: number; readonly t: number; readonly r: number; readonly b: number; readonly s: string; readonly size: number }) => GroupElement;
}

/**
 * `start`: o documento de onde a montagem parte (o swfScenario monta a timeline de um símbolo nele); sem ele, um documento novo.
 * ['outline', i] põe a camada i em contorno (0 = a de cima, como no original); ['import', caminho, x, y] põe o bitmap de `io.bitmap` no topo da
 * camada atual com o centro em (x, y); ['importLib', caminho, manter?] só o põe na raiz da Library (id nextMediaId, nada no palco; o `manter` do original, que
 * não mexe na compressão, não muda nada aqui) e, como ['import'], é ignorado sem `io.bitmap`; ['libExpand', pasta] e ['docsize', l, a] só mudam a tela e são ignorados;
 * os gradientes nascem com a cor sólida da barra (`solid`, o que o Info mostra sobre eles).
 */
export function buildSymbolScene(steps: readonly unknown[], start?: Doc, io: SceneIO = {}): SymbolScene {
  let doc = start ?? createDocument();
  let layers = singleLayer(0);
  let selection: PlacedSelection | null = null;
  let objectDrawing = false;
  let barFill = io.barFill ?? DEFAULT_TOOLBAR.fillColor;
  /** O preenchimento do passo: um gradiente leva a cor sólida da barra naquele momento; um sólido a troca. */
  const fillOf = (v: unknown): Fill | null => {
    if (isGradientSpec(v)) return gradientFill(gradientFromSpec(v), io.barFill === undefined ? undefined : barFill);
    if (!v) return null;
    barFill = v as string;
    return { color: v as string };
  };
  let clock = CLOCK_START;
  let frame = 0;
  const probes: SymbolScene['probes'] = {};

  const content = () => frameContentAt(doc, layers.current, frame)!;
  const apply = (edit: FrameEdit) => {
    doc = setFrameContent(doc, layers.current, frame, edit.content);
    selection = edit.selection && placeFrameSelection({ layer: layers.current, frame }, edit.selection);
  };
  const commit = () => {
    doc = commitStageSelection(doc, selection);
    selection = null;
  };
  const onlyPart = () => (selection ? partOn(selection, layers.current, frame) : null);
  // O original transforma em volta do centro da caixa (a de uma instância é a dos cantos) e a matriz fica na grade do original.
  const transform = (make: (c: Point) => Matrix) => {
    const part = onlyPart();
    if (!part) return;
    const box = selectionBox(content(), part);
    if (!box) return;
    const edit = transformFrameSelectionBy(content(), part, make([(box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2]));
    const picked = new Set(part.groups);
    apply({ ...edit, content: { shape: edit.content.shape, elements: edit.content.elements.map((e, i) => (picked.has(i) && e.matrix ? { ...e, matrix: gridMatrix(e.matrix) } : e)) } });
  };

  for (const s of steps as unknown[][]) {
    const kind = s[0];
    if (kind === 'rect' || kind === 'oval') {
      commit();
      const [left, top, right, bottom] = s[1] as number[];
      // O preenchimento pode ser um gradiente (o GradientSpec dos roteiros, como no frameScenario).
      const fill = fillOf(s[2]);
      const stroke = strokeOf(s[3], (s[4] as number | undefined) ?? 1);
      const shape = (kind === 'rect' ? rectangleShape : ovalShape)({ left: left!, top: top!, right: right!, bottom: bottom! }, fill, stroke);
      doc = objectDrawing ? drawObjectOnLayer(doc, layers.current, frame, shape)!.doc : drawOnLayer(doc, layers.current, frame, shape);
    } else if (kind === 'poly' || kind === 'line') {
      // ['poly', [[x,y]...], fill, stroke, espessura?] (fl.drawingLayer.newPath fechado, preenchimento à direita no sentido
      // horário da tela) e ['line', [[x,y],[x,y]], null, stroke, espessura?].
      commit();
      const pts = s[1] as Point[];
      const fill = fillOf(s[2]);
      const stroke = strokeOf(s[3], (s[4] as number | undefined) ?? 1);
      let shape: Shape;
      if (kind === 'line') shape = lineShape(pts[0]!, pts[1]!, stroke ?? { color: '#000000', thickness: 1 });
      else {
        const area = pts.reduce((sum, p, i) => sum + (p[0] * pts[(i + 1) % pts.length]![1] - pts[(i + 1) % pts.length]![0] * p[1]), 0);
        const ring = area < 0 ? [...pts].reverse() : pts;
        const edges: Edge[] = ring.map((p, i) => ({ seg: lineSeg(p, ring[(i + 1) % ring.length]!), left: null, right: fill, stroke }));
        shape = { edges };
      }
      doc = objectDrawing ? drawObjectOnLayer(doc, layers.current, frame, shape)!.doc : drawOnLayer(doc, layers.current, frame, shape);
    } else if (kind === 'on') objectDrawing = true;
    else if (kind === 'off') objectDrawing = false;
    else if (kind === 'layer') {
      const edit = insertLayer(doc.timelines[0]!, layers, 'normal');
      doc = { ...doc, timelines: [edit.timeline] };
      layers = edit.layers;
    } else if (kind === 'layerType') {
      // ['layerType', i, tipo]: muda só o tipo da camada i (o original não prende nem trava); masked prende à máscara de cima.
      const t = doc.timelines[0]!;
      const next = applyLayerProperties(t, s[1] as number, { ...layerPropertiesOf(t.layers[s[1] as number]!), layerType: s[2] as LayerType });
      if (next) doc = { ...doc, timelines: [next] };
    } else if (kind === 'outline') {
      // ['outline', i]: a camada i (0 = a de cima) em contorno.
      const t = doc.timelines[0]!;
      doc = { ...doc, timelines: [{ ...t, layers: t.layers.map((l, i) => (i === s[1] ? { ...l, outline: true } : l)) }] };
    } else if (kind === 'import') {
      // ['import', caminho, x, y]: o bitmap entra na Library e no topo da camada atual com o centro da caixa em (x, y), como o addItemToDocument.
      if (!io.bitmap) continue;
      commit();
      const item = { ...io.bitmap(s[1] as string), id: nextMediaId(doc) };
      const [tx, ty] = quantize([(s[2] as number) - item.width / 2, (s[3] as number) - item.height / 2]);
      const c = content();
      doc = setFrameContent({ ...doc, media: [...mediaOf(doc), item] }, layers.current, frame, { shape: c.shape, elements: [...c.elements, bitmapElement(item, translation(tx, ty))] });
    } else if (kind === 'text') {
      // ['text', [l,t,r,b], texto, tamanho]: campo estático de largura fixa (r − l + 2; Arial preto, tamanho 12 se faltar) com o canto da caixa em (l, t), no topo da camada atual.
      if (!io.text) throw new Error("o passo 'text' precisa de SceneIO.text");
      commit();
      const [l, t, r, b] = s[1] as number[];
      // O campo sai 2 px mais largo que a caixa pedida: a caixa de 440 a 530 fica com 92 de largura.
      const field = io.text({ l: l!, t: t!, r: r! + 2, b: b!, s: s[2] as string, size: (s[3] as number | undefined) || 12 });
      const c = content();
      doc = setFrameContent(doc, layers.current, frame, { shape: c.shape, elements: [...c.elements, field] });
    } else if (kind === 'placeBitmap') {
      // ['placeBitmap', nome, [a,b,c,d,tx,ty]]: uma instância do item da Library (o de importLib) no topo da camada atual, com a matriz dada na grade.
      const item = mediaOf(doc).find((m): m is BitmapItem => m.kind === 'bitmap' && m.name === s[1]);
      if (!item) continue;
      commit();
      const m = s[2] as number[];
      const c = content();
      doc = setFrameContent(doc, layers.current, frame, { shape: c.shape, elements: [...c.elements, bitmapElement(item, gridMatrix({ a: m[0]!, b: m[1]!, c: m[2]!, d: m[3]!, tx: m[4]!, ty: m[5]! }))] });
    } else if (kind === 'importLib') {
      if (!io.bitmap) continue;
      doc = { ...doc, media: [...mediaOf(doc), { ...io.bitmap(s[1] as string), id: nextMediaId(doc) }] };
    } else if (kind === 'lock') {
      const t = doc.timelines[0]!;
      doc = { ...doc, timelines: [{ ...t, layers: t.layers.map((l, i) => (i === s[1] ? { ...l, locked: true } : l)) }] };
    } else if (kind === 'unlock') {
      const t = doc.timelines[0]!;
      doc = { ...doc, timelines: [{ ...t, layers: t.layers.map((l) => ({ ...l, locked: false })) }] };
    } else if (kind === 'all' || kind === 'selectall') {
      commit();
      const pick = selectAllOnLayers(doc, frame);
      selection = pick.selection;
      if (pick.current !== null) layers = singleLayer(pick.current);
    } else if (kind === 'marquee' || kind === 'selectrect') {
      commit();
      const [l, t, r, b] = s[1] as number[];
      const rect = { left: l!, top: t!, right: r!, bottom: b! };
      // setSelectionRect do original corta a forma solta como o retângulo do mouse, mas só pega os elementos inteiros dentro (groupsInsideRect, como
      // o `selectrect` do groupScenario); o retângulo do mouse pega todo elemento que ele toca (o grupo novo encosta na instância).
      const pick = marqueeOnLayers(doc, frame, rect, null);
      const parts = stageParts(pick.selection).map((p) => {
        const inside = new Set(groupsInsideRect(frameContentAt(doc, p.layer, frame)!.elements, marqueeRect(rect)));
        return { layer: p.layer, selection: { lifted: p.selection.lifted, groups: p.selection.groups.filter((i) => inside.has(i)) } };
      });
      const kept = parts.filter((p) => hasShapeParts(p.selection) || p.selection.groups.length > 0).map((p) => p.layer);
      const current = kept.length ? Math.min(...kept) : null;
      selection = current === null ? null : placeStageSelection(frame, parts, current);
      if (current !== null) layers = singleLayer(current);
    } else if (kind === 'click') {
      const p = s[1] as Point;
      const additive = s[2] === true && onlyPart();
      if (!additive) commit();
      const g = pickableGroupAt(content().elements, p, TOLERANCE);
      if (g !== null) {
        const part = onlyPart();
        const next = additive && part ? toggleGroup(part, g) : groupsOnly(content().shape, [g]);
        selection = next && placeFrameSelection({ layer: layers.current, frame }, next);
      } else if (!additive) {
        const parts = partsAt(content().shape, p, TOLERANCE, false);
        selection = parts ? placeFrameSelection({ layer: layers.current, frame }, { lifted: lift(content().shape, parts), groups: [] }) : null;
      }
    } else if (kind === 'move') {
      if (!selection) continue;
      const moved = moveStageSelection(doc, selection, s[1] as number, s[2] as number);
      doc = moved.doc;
      selection = moved.selection;
    } else if (kind === 'deselect') commit();
    else if (kind === 'tp') {
      // ['tp', x, y] (setTransformationPoint do original) no elemento selecionado sozinho.
      const part = onlyPart();
      if (!part || part.groups.length !== 1) continue;
      const only = part.groups[0]!;
      const c = content();
      doc = setFrameContent(doc, layers.current, frame, { shape: c.shape, elements: c.elements.map((e, i) => (i === only ? setElementPivot(e, [s[1] as number, s[2] as number]) : e)) });
    } else if (alignStepCommand(s)) {
      // Os quatro comandos do Align na cena (a seleção do palco, todas as camadas), com e sem To stage.
      if (!selection) continue;
      const { cmd, toStage } = alignStepCommand(s)!;
      const edit = alignStageSelection(doc, selection, cmd, toStage ? alignStageRect(doc, false) : null, { library: doc.library ?? [] });
      if (!edit) continue;
      doc = edit.doc;
      selection = edit.selection;
      if (edit.current !== null) layers = singleLayer(edit.current);
    } else if (kind === 'group' && io.groupEveryLayer) {
      const edit: StageCommandEdit | null = selection && groupStageSelection(doc, selection);
      if (edit) {
        doc = edit.doc;
        selection = edit.selection;
        if (edit.current !== null) layers = singleLayer(edit.current);
      }
    } else if (kind === 'group') {
      const edit = groupSelection(content(), onlyPart() && frameSelectionOf(selection!));
      if (edit) apply(edit);
    } else if (kind === 'transform') {
      const [sx, sy, degrees] = [s[1] as number, s[2] as number, s[3] as number];
      if (sx !== 1 || sy !== 1) transform((c) => scaleAbout(c, sx, sy));
      if (degrees) transform((c) => rotateAbout(c, degrees));
    } else if (kind === 'skew') {
      // ['skew', x, y] é o skewSelection (o K inclinado), em volta do centro da caixa.
      transform((c) => skewAbout(c, s[1] as number, s[2] as number));
    } else if (kind === 'symbol') {
      if (!selection) continue;
      const name = (s[2] as string) || suggestedSymbolName(doc.library ?? []);
      const result = convertToSymbol(doc, selection, { name, type: TYPES[s[1] as string] ?? 'movieClip', registration: REGISTRATIONS[s[3] as string] ?? 'tl' }, clock);
      if (!result) continue;
      doc = result.doc;
      selection = result.selection;
      if (result.currentLayer !== null) layers = singleLayer(result.currentLayer);
    } else if (kind === 'setMatrix' || kind === 'dupSelect' || kind === 'selectGroup' || kind === 'loopMode') {
      // Os gestos sobre instâncias. ['setMatrix', [a,b,c,d,tx,ty]] troca a matriz da instância selecionada (setMatrix do original,
      // na grade do original); ['dupSelect'] duplica a seleção e seleciona a cópia (duplicateSelection); ['selectGroup', i] seleciona o elemento i do quadro; ['loopMode', modo, First]
      // põe o Looping (First a partir de 0, como o `firstFrame` do original).
      if (kind === 'selectGroup') {
        commit();
        const next = groupsOnly(content().shape, [s[1] as number]);
        selection = next && placeFrameSelection({ layer: layers.current, frame }, next);
        continue;
      }
      const part = onlyPart();
      if (!part) continue;
      const c = content();
      if (kind === 'dupSelect') {
        doc = setFrameContent(doc, layers.current, frame, { shape: c.shape, elements: [...c.elements, ...part.groups.map((i) => c.elements[i]!)] });
        const next = groupsOnly(c.shape, [c.elements.length]);
        selection = next && placeFrameSelection({ layer: layers.current, frame }, next);
      } else if (kind === 'setMatrix') {
        const m = s[1] as number[];
        const matrix = gridMatrix({ a: m[0]!, b: m[1]!, c: m[2]!, d: m[3]!, tx: m[4]!, ty: m[5]! });
        const picked = new Set(part.groups);
        doc = setFrameContent(doc, layers.current, frame, { shape: c.shape, elements: c.elements.map((e, i) => (picked.has(i) ? { ...e, matrix } : e)) });
      } else if (selection) {
        const modes: Record<string, LoopMode> = { loop: 'loop', 'play once': 'playOnce', 'single frame': 'singleFrame' };
        doc = applyInstanceChange(doc, selection, { kind: 'loop', mode: modes[s[1] as string] ?? 'loop' }) ?? doc;
        if (s[2]) doc = applyInstanceChange(doc, selection, { kind: 'firstFrame', first: (s[2] as number) + 1 }) ?? doc;
      }
    } else if (kind === 'styledLine' || kind === 'styledRect') {
      // ['styledLine', [a, b], StyleSpec] e ['styledRect', [l,t,r,b], fill|null, StyleSpec]: o traço com estilo.
      commit();
      const spec = (kind === 'styledLine' ? s[2] : s[3]) as StyleSpec;
      const stroke = styleSpecStroke(spec);
      let shape: Shape;
      if (kind === 'styledLine') shape = lineShape((s[1] as Point[])[0]!, (s[1] as Point[])[1]!, stroke);
      else {
        const [left, top, right, bottom] = s[1] as number[];
        shape = rectangleShape({ left: left!, top: top!, right: right!, bottom: bottom! }, s[2] ? { color: s[2] as string } : null, stroke);
      }
      doc = drawOnLayer(doc, layers.current, frame, shape);
    } else if (kind === 'quad') {
      // ['quad', p0, c, p1, cor, espessura?] é o path.addCurve do original: uma quadrática só de traço.
      commit();
      const stroke = { color: s[4] as string, thickness: (s[5] as number | undefined) ?? 1 };
      doc = drawOnLayer(doc, layers.current, frame, { edges: [{ seg: curveSeg(s[1] as Point, s[2] as Point, s[3] as Point), left: null, right: null, stroke }] });
    } else if (kind === 'motionGuide') {
      // ['motionGuide'] é o addMotionGuide do original na camada atual: a guia nova vira a atual.
      const edit = addMotionGuide(doc.timelines[0]!, layers.current);
      if (edit) {
        doc = { ...doc, timelines: [edit.timeline, ...doc.timelines.slice(1)] };
        layers = edit.layers;
      }
    } else if (kind === 'libFolder') {
      // 'A/B' cria o que falta no caminho, uma pasta por vez, cada uma dentro da anterior.
      let parent: string | undefined;
      for (const name of (s[1] as string).split('/')) {
        const there = libraryFoldersOf(doc).find((f) => f.folder === parent && f.name.toLowerCase() === name.toLowerCase());
        if (there) parent = there.id;
        else {
          const made = createLibraryFolder(doc, parent, name);
          doc = made.doc;
          parent = made.id;
        }
      }
    } else if (kind === 'libMove') {
      const target = s[1] === '' ? undefined : libraryIdByPath(doc, s[1] as string);
      const id = libraryIdByPath(doc, s[2] as string);
      const moved = id && (s[1] === '' || target) ? moveLibraryItem(doc, id, target) : null;
      if (moved) doc = moved.doc;
    } else if (kind === 'duplicate') {
      const part = onlyPart();
      if (!part) continue;
      const c = content();
      doc = setFrameContent(doc, layers.current, frame, { shape: c.shape, elements: [...c.elements, ...part.groups.map((i) => c.elements[i]!)] });
    } else if (kind === 'delete') {
      if (!selection) continue;
      doc = deleteStageSelection(doc, selection);
      selection = null;
    } else if (kind === 'place') {
      // ['place', nome, x, y] arrasta o item da Library para o ponto (x, y) do palco (placeLibraryItem, centro da caixa no ponto).
      const item = (doc.library ?? []).find((i) => i.name.toLowerCase() === (s[1] as string).toLowerCase());
      if (!item) continue;
      const placed = placeLibraryItem(doc, selection, { layer: layers.current, frame }, item.id, [s[2] as number, s[3] as number], null);
      if ('refused' in placed) continue;
      doc = placed.doc;
      selection = placed.selection;
      // O 5º item é o Color Effect da instância nova (['tint', cor, p], ['alpha', a]…), como nas cenas
      // Ou um objeto { f: [[filtro, campos]…], b: modo, fx: [...] } (cenas flt-*).
      const opts = s[4] && !Array.isArray(s[4]) ? (s[4] as { f?: [string, Record<string, unknown>][]; b?: string; fx?: unknown[] }) : null;
      const effect = colorEffectOfStep((opts ? opts.fx : (s[4] as unknown[] | null | undefined)) ?? null);
      if (effect) doc = updateSelectedColorEffects(doc, selection, () => effect) ?? doc;
      if (opts?.f?.length) doc = applyStageFilterEdit(doc, selection, { kind: 'replace', filters: filtersOfStep(opts.f) }) ?? doc;
      if (opts?.b && isBlendMode(opts.b)) doc = applyStageBlend(doc, selection, opts.b) ?? doc;
    } else if (kind === 'filters') {
      // ['filters', [[nome, { campo: valor }], ...]] põe a lista de filtros na instância selecionada.
      if (!selection) continue;
      doc = applyStageFilterEdit(doc, selection, { kind: 'replace', filters: filtersOfStep(s[1] as [string, Record<string, unknown>][]) }) ?? doc;
    } else if (kind === 'blend') {
      if (!selection) continue;
      if (isBlendMode(s[1])) doc = applyStageBlend(doc, selection, s[1]) ?? doc;
    } else if (kind === 'symtype') {
      // ['symtype', tipo] muda o tipo da instância selecionada (Properties > tipo; filtros e Blending seguem changeInstanceRef).
      if (!selection) continue;
      doc = applyInstanceChange(doc, selection, { kind: 'type', type: TYPES[s[1] as string] ?? (s[1] as SymbolType) }) ?? doc;
    } else if (kind === 'cfx') {
      // ['cfx', estilo, ...] muda o Color Effect da instância selecionada.
      if (!selection) continue;
      const effect = colorEffectOfStep(s);
      doc = updateSelectedColorEffects(doc, selection, () => effect) ?? doc;
    } else if (kind === 'insertKeyframe') {
      // ['insertKeyframe', n]: keyframe com a cópia do anterior no quadro n da camada atual, e o cursor vai para ele (como o frameScenario).
      const t = doc.timelines[0]!;
      const at = (s[1] as number) - 1;
      const cells = { rows: { [t.layers[layers.current]!.id]: [{ start: at, end: at + 2 }] }, anchor: null, origin: 'timeline' as const };
      const r = insertKeyframeAt(t, cells, at, layers.current, false, doc.library ?? []);
      if (r) doc = { ...doc, timelines: [r.timeline] };
      frame = at;
    } else if (kind === 'tween') {
      // ['tween', n, ease?, blend?]: Shape Tween no trecho que contém o quadro n da camada atual; o cursor não muda.
      const t = doc.timelines[0]!;
      doc = { ...doc, timelines: [setKeyframeTween(t, layers.current, (s[1] as number) - 1, { ease: (s[2] as number | undefined) ?? 0, blend: (s[3] as 'distributive' | 'angular' | undefined) ?? 'distributive' }), ...doc.timelines.slice(1)] };
    } else if (kind === 'ctween') {
      // ['ctween', n, opções?]: Classic Tween (com a conversão em "Tween N") no trecho que contém o quadro n da camada atual; o cursor não muda.
      doc = setClassicTween(doc, layers.current, (s[1] as number) - 1, classicStepOptions(s[2] as Parameters<typeof classicStepOptions>[0]));
      selection = null;
    } else if (kind === 'currentLayer') layers = singleLayer(s[1] as number);
    else if (kind === 'frame') frame = (s[1] as number) - 1;
    else if (kind === 'insertFrames') {
      // ['insertFrames', quantos, n] (insertFrames do original): na camada atual, `quantos` quadros no quadro n (1 = primeiro): o keyframe que o cobre cresce.
      const t = doc.timelines[0]!;
      const at = Math.max(0, (s[2] as number) - 1);
      const layer = t.layers[layers.current]!;
      const covering = layer.keyframes.find((k) => at >= k.start && at < k.start + k.duration) ?? layer.keyframes.at(-1);
      if (covering) {
        const keyframes = layer.keyframes.map((k) => (k === covering ? { ...k, duration: k.duration + (s[1] as number) } : k.start > covering.start ? { ...k, start: k.start + (s[1] as number) } : k));
        doc = { ...doc, timelines: [{ ...t, layers: t.layers.map((l, i) => (i === layers.current ? { ...l, keyframes } : l)) }] };
      }
    } else if (kind === 'keyframe') {
      // ['keyframe', n] (insertBlankKeyframe do original): na camada atual, keyframe vazio no quadro n (1 = primeiro); o cursor vai para ele e o que vem depois desenha nele.
      const t = doc.timelines[0]!;
      const at = (s[1] as number) - 1;
      const layer = t.layers[layers.current]!;
      const key = layer.keyframes.find((k) => at >= k.start && at < k.start + k.duration);
      const last = layer.keyframes.at(-1);
      let keyframes = layer.keyframes;
      if (key && key.start !== at) keyframes = layer.keyframes.flatMap((k) => (k === key ? [{ ...k, duration: at - k.start }, blankKeyframe(at, k.start + k.duration - at)] : [k]));
      // Além do fim da camada: o último keyframe se estende até o quadro anterior e o novo fecha a camada.
      else if (!key && last) keyframes = [...layer.keyframes.slice(0, -1), { ...last, duration: at - last.start }, blankKeyframe(at, 1)];
      doc = { ...doc, timelines: [{ ...t, layers: t.layers.map((l, i) => (i === layers.current ? { ...l, keyframes } : l)) }] };
      frame = at;
    } else if (kind === 'hide') {
      const t = doc.timelines[0]!;
      doc = { ...doc, timelines: [{ ...t, layers: t.layers.map((l, i) => (i === s[1] ? { ...l, visible: false } : l)) }] };
    } else if (kind === 'folder') {
      // ['folder', n, nome?]: uma pasta acima da camada atual com as n linhas de baixo dentro; vira a atual.
      const made = insertFolderAbove(doc.timelines[0]!, layers.current, s[1] as number, s[2] as string | undefined);
      doc = { ...doc, timelines: [made.timeline] };
      layers = made.layers;
    } else if (kind === 'removeFrames') {
      // ['removeFrames', a, b] (removeFrames(a - 1, b) do original): tira os quadros a a b da camada atual.
      const t = doc.timelines[0]!;
      const cells = { rows: { [t.layers[layers.current]!.id]: [{ start: (s[1] as number) - 1, end: s[2] as number }] }, anchor: null, origin: 'timeline' as const };
      const r = removeFrames(t, cells, 0);
      if (r) doc = { ...doc, timelines: [r.timeline] };
    } else if (kind === 'sleep') clock += (s[1] as number) / 1000;
    else if (kind === 'probe') probes[s[1] as string] = { doc, selection, layers };
  }
  return { doc, selection, layers, frame, probes };
}

/** Um roteiro do roteiro de ações sym-*.json: a montagem (`steps`, com o passo `symbol`) e as ações de teclado e mouse do original. */
export interface SymbolUiScenario {
  steps: readonly unknown[];
  toolbar?: GroupUiScenario['toolbar'];
  actions: Record<string, unknown>[];
}

/**
 * Um roteiro de uma camada só: a montagem por buildSymbolScene e as ações por replayGroupScenario sobre o conteúdo da Layer 1 (a instância é
 * um GroupElement: os gestos que o StageArea e o App fazem com ela são os do grupo, com as regras dela no core). A Library é a da montagem: as
 * ações não a mudam (a cópia do Alt+arrastar e o Delete só mexem no quadro).
 */
export function replaySymbolScenario(s: SymbolUiScenario, opts: ReplayOptions = {}): { scene: SymbolScene; replay: GroupReplay } {
  const scene = buildSymbolScene(s.steps);
  const start = frameContentAt(scene.doc, 0, 0)!;
  return { scene, replay: replayGroupScenario({ steps: [], ...(s.toolbar ? { toolbar: s.toolbar } : {}), actions: s.actions }, { ...opts, start }) };
}
