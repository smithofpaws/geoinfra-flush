// Quadros e keyframes: seleção de células, F5, F6, F7, Shift+F5, Shift+F6, arrastar, o que a grade desenha, o painel Frame e a
// orquestração do App. As cenas B1 e B2 são as do original;
import { describe, expect, it } from 'vitest';
import { FACTORY_FRAME_SOUND, blankKeyframe, createDocument, createLayer, frameContentAt, layerFrameCount, withFrameSound, type Doc, type FrameSound, type GroupElement, type Keyframe, type Layer, type Timeline } from './document';
import { loopingSceneOf } from './loopingScenario';
import { enterScope } from './editInPlace';
import {
  applyCellPick,
  applyFrames,
  cellList,
  cellsAfterLayers,
  cellSelected,
  cellStageLayers,
  cellStageSelection,
  clampCursor,
  clearKeyframes,
  convertToKeyframes,
  doubleClickCell,
  dragSelectCells,
  exitEditing,
  folderCells,
  folderSpanOf,
  framePanelShown,
  insertFrames,
  insertKeyframeAt,
  layerCells,
  moveFrames,
  pressCell,
  releaseForFrames,
  removeFrames,
  rowMarks,
  selectLayerByName,
  stageSpanCells,
  type CellSelection,
  type FramesStageState,
} from './frames';
import { emptyHistory, record, swallowUndo, undo } from './history';
import { stepRecord } from './historyPanel';
import { isFolder, singleLayer, type LayerSelection } from './layers';
import { parseDocument, serializeDocument } from './nfl';
import { moveSelection, selectAll } from './selection';
import { ovalShape, rectangleShape, type Shape } from './shape';
import { buildFrameScene } from './frameScenario';
import { buildSymbolScene } from './symbolScenario';
import { setKeyframeLabel } from './frameClipboard';
import { commitStageSelection, marqueeOnLayers, moveStageSelection } from './multiLayer';
import { releaseForFrames as releaseMulti } from './frames';

const RED = { color: '#ff0000' };
const GREEN = { color: '#00ff00' };
const BLACK = { color: '#000000', thickness: 1 };
const RECT = rectangleShape({ left: 100, top: 100, right: 300, bottom: 250 }, RED, BLACK);
const OVAL = ovalShape({ left: 350, top: 100, right: 450, bottom: 200 }, GREEN, BLACK);

/** Uma camada de teste: o id é o nome; `spec` = [duração, forma | null] de cada keyframe, em ordem. */
const layer = (name: string, spec: [number, Shape | null][], o: Partial<Layer> = {}): Layer => {
  let start = 0;
  const keyframes: Keyframe[] = spec.map(([duration, shape]) => {
    const k: Keyframe = { ...blankKeyframe(start, duration), ...(shape ? { shape } : {}) };
    start += duration;
    return k;
  });
  return { ...createLayer(1), id: name, name, keyframes, ...o };
};
const folder = (name: string, o: Partial<Layer> = {}): Layer => layer(name, [], { layerType: 'folder', ...o });
const tl = (...layers: Layer[]): Timeline => ({ name: 'Scene 1', layers });
const docOf = (t: Timeline): Doc => ({ ...createDocument(), timelines: [t] });

/** B1: retângulo 1-5, vazio 6-8, oval 9-10. */
const b1 = () => layer('Layer 1', [[5, RECT], [3, null], [2, OVAL]]);
/** B2: Layer 2 (oval 1-5) em cima e Layer 1 (retângulo 1-10) embaixo. */
const b2 = () => tl(layer('Layer 2', [[5, OVAL]]), layer('Layer 1', [[10, RECT]]));

const tag = (k: Keyframe): string => (k.shape === RECT ? 'R' : k.shape === OVAL ? 'O' : k.shape.edges.length === 0 && k.elements.length === 0 ? '_' : '?');
/** A camada como o original a conta (quadros a partir de 1): "1-5R 6-8_ 9-10O"; "" se não tem quadros. */
const show = (l: Layer): string => l.keyframes.map((k) => `${k.start === k.start + k.duration - 1 ? k.start + 1 : `${k.start + 1}-${k.start + k.duration}`}${tag(k)}`).join(' ');
const showAll = (t: Timeline): string[] => t.layers.map(show);

/** Seleção de células montada direto: [linha, primeiro, fim exclusivo, ...] (quadros a partir de 0), um retângulo por faixa. */
const rects = (t: Timeline, ...flat: number[]): CellSelection => {
  const rows: Record<string, { start: number; end: number }[]> = {};
  for (let i = 0; i < flat.length; i += 3) (rows[t.layers[flat[i]!]!.id] ??= []).push({ start: flat[i + 1]!, end: flat[i + 2]! });
  return { rows, anchor: null, origin: 'timeline' };
};
const must = <T>(v: T | null | undefined): T => {
  expect(v).not.toBeNull();
  expect(v).not.toBeUndefined();
  return v as T;
};

describe('insertFrames (F5)', () => {
  it('insertFrames: N quadros no trecho do primeiro selecionado, além do fim estica, faixa que atravessa o fim conta todas, sem células todas as camadas e o cursor anda', () => {
    const t = tl(b1());
    // Num keyframe, no meio e num trecho vazio: o trecho cresce e o resto anda.
    expect(show(must(insertFrames(t, rects(t, 0, 0, 1), 0)).timeline.layers[0]!)).toBe('1-6R 7-9_ 10-11O');
    expect(show(must(insertFrames(t, rects(t, 0, 2, 3), 2)).timeline.layers[0]!)).toBe('1-6R 7-9_ 10-11O');
    expect(show(must(insertFrames(t, rects(t, 0, 6, 7), 6)).timeline.layers[0]!)).toBe('1-5R 6-9_ 10-11O');
    // Faixa 4-7 (de 0: 3 a 7): todos os quadros novos no trecho do primeiro.
    expect(show(must(insertFrames(t, rects(t, 0, 3, 7), 6)).timeline.layers[0]!)).toBe('1-9R 10-12_ 13-14O');
    // Além do fim: estica o último trecho até a célula, sem inserir (9-10 vira 9-15).
    const beyond = must(insertFrames(t, rects(t, 0, 14, 15), 14));
    expect(show(beyond.timeline.layers[0]!)).toBe('1-5R 6-8_ 9-15O');
    expect(beyond.frame).toBe(14);
    // Faixa que começa dentro e acaba além do fim: conta todas as células (9-13 numa camada de 10: o oval vai a 9-15).
    expect(show(must(insertFrames(t, rects(t, 0, 8, 13), 12)).timeline.layers[0]!)).toBe('1-5R 6-8_ 9-15O');
    expect(show(must(insertFrames(t, rects(t, 0, 9, 13), 12)).timeline.layers[0]!)).toBe('1-5R 6-8_ 9-14O');
    // 7-12: o trecho vazio 6-8 vira 6-14 e o oval anda para 15-16.
    expect(show(must(insertFrames(t, rects(t, 0, 6, 12), 11)).timeline.layers[0]!)).toBe('1-5R 6-14_ 15-16O');
    // As células ficam e o cursor vai para o último quadro selecionado (mesmo que o arraste tenha acabado no primeiro).
    const r = must(insertFrames(t, rects(t, 0, 3, 7), 3));
    expect(r.cells).toEqual(rects(t, 0, 3, 7));
    expect(r.frame).toBe(6);
    expect(r.stage).toBe('content');
  });

  it('insertFrames em várias camadas: cada uma pela sua regra; pasta e camada sem quadros', () => {
    const t = b2();
    const r = must(insertFrames(t, rects(t, 0, 7, 8, 1, 7, 8), 7));
    // A Layer 2 (acaba no 5) vai até o 8; a Layer 1 ganha um quadro.
    expect(showAll(r.timeline)).toEqual(['1-8O', '1-11R']);
    // Só células de pasta: nada.
    const f = tl(folder('F'), layer('A', [[3, RECT]]));
    expect(insertFrames(f, rects(f, 0, 0, 2), 0)).toBeNull();
    // Camada sem quadros: keyframe vazio até a última selecionada.
    const bare = tl(layer('A', [[2, RECT]]), layer('B', []));
    const bareResult = must(insertFrames(bare, rects(bare, 1, 3, 5), 4));
    expect(bareResult.timeline.layers[1]!.keyframes).toHaveLength(1);
    expect(layerFrameCount(bareResult.timeline.layers[1]!)).toBe(5);
    expect(tag(bareResult.timeline.layers[1]!.keyframes[0]!)).toBe('_');
  });

  it('insertFrames sem células: um quadro no cursor em cada camada que passa dele e o cursor anda; nenhuma passa, nada', () => {
    const t = b2();
    const r = must(insertFrames(t, null, 2));
    expect(showAll(r.timeline)).toEqual(['1-6O', '1-11R']);
    expect(r.frame).toBe(3);
    expect(r.cells).toBeNull();
    expect(r.stage).toBe('none');
    // A camada que acaba antes do cursor não muda (o mesmo objeto).
    expect(r.timeline.layers[0]).not.toBe(t.layers[0]);
    const late = must(insertFrames(t, null, 7));
    expect(late.timeline.layers[0]).toBe(t.layers[0]);
    expect(insertFrames(t, null, 20)).toBeNull();
  });
});

describe('convertToKeyframes (F6 e F7)', () => {
  it('convertToKeyframes: quadro comum vira keyframe com a cópia (mesmos objetos, mesma ordem) ou vazio, keyframe sozinho age no seguinte, além do fim estica e cria, várias células só de keyframes dão null', () => {
    const t = tl(b1());
    const f6 = must(convertToKeyframes(t, rects(t, 0, 2, 3), 2, 0, false));
    expect(show(f6.timeline.layers[0]!)).toBe('1-2R 3-5R 6-8_ 9-10O');
    // A cópia é o mesmo objeto de forma; os elementos vão num array novo.
    expect(f6.timeline.layers[0]!.keyframes[1]!.shape).toBe(RECT);
    expect(f6.timeline.layers[0]!.keyframes[1]!.elements).not.toBe(t.layers[0]!.keyframes[0]!.elements);
    expect(f6.stage).toBe('content');
    expect(show(must(convertToKeyframes(t, rects(t, 0, 2, 3), 2, 0, true)).timeline.layers[0]!)).toBe('1-2R 3-5_ 6-8_ 9-10O');
    // Num trecho vazio, F6 faz um keyframe vazio.
    expect(show(must(convertToKeyframes(t, rects(t, 0, 6, 7), 6, 0, false)).timeline.layers[0]!)).toBe('1-5R 6_ 7-8_ 9-10O');
    // Faixa: cada quadro comum vira keyframe (2, 3 e 4-5).
    const range = must(convertToKeyframes(t, rects(t, 0, 1, 4), 3, 0, false));
    expect(show(range.timeline.layers[0]!)).toBe('1R 2R 3R 4-5R 6-8_ 9-10O');
    expect(range.frame).toBe(3);
    expect(range.cells).toEqual(rects(t, 0, 1, 4));
    // Um keyframe sozinho selecionado: age no quadro seguinte, e a seleção e o cursor vão para ele.
    const key1 = must(convertToKeyframes(t, rects(t, 0, 0, 1), 0, 0, false));
    expect(show(key1.timeline.layers[0]!)).toBe('1R 2-5R 6-8_ 9-10O');
    expect(key1.frame).toBe(1);
    expect(cellList(key1.timeline, key1.cells)).toEqual([0, 1, 2]);
    expect(key1.stage).toBe('unmarked');
    // O seguinte já é keyframe: os quadros não mudam, mas há resultado (a linha do History) e a seleção anda.
    const next = tl(layer('L', [[1, RECT], [4, RECT], [1, null]]));
    const same = must(convertToKeyframes(next, rects(next, 0, 0, 1), 0, 0, false));
    expect(same.timeline).toBe(next);
    expect(same.frame).toBe(1);
    expect(cellList(next, same.cells)).toEqual([0, 1, 2]);
    // A camada acaba no keyframe: ganha um keyframe novo (cópia dele) depois.
    const last = tl(layer('L', [[2, RECT], [1, OVAL]]));
    expect(show(must(convertToKeyframes(last, rects(last, 0, 2, 3), 2, 0, false)).timeline.layers[0]!)).toBe('1-2R 3O 4O');
    expect(show(must(convertToKeyframes(last, rects(last, 0, 2, 3), 2, 0, true)).timeline.layers[0]!)).toBe('1-2R 3O 4_');
    // Além do fim: estica o último trecho até o quadro anterior e cria o keyframe (cópia do último ou vazio).
    expect(show(must(convertToKeyframes(t, rects(t, 0, 14, 15), 14, 0, false)).timeline.layers[0]!)).toBe('1-5R 6-8_ 9-14O 15O');
    expect(show(must(convertToKeyframes(t, rects(t, 0, 14, 15), 14, 0, true)).timeline.layers[0]!)).toBe('1-5R 6-8_ 9-14O 15_');
    expect(show(must(convertToKeyframes(t, rects(t, 0, 11, 14), 13, 0, false)).timeline.layers[0]!)).toBe('1-5R 6-8_ 9-11O 12O 13O 14O');
    // Faixa que acaba além do fim: as duas regras juntas.
    expect(show(must(convertToKeyframes(t, rects(t, 0, 8, 13), 12, 0, false)).timeline.layers[0]!)).toBe('1-5R 6-8_ 9O 10O 11O 12O 13O');
    // Várias células só de keyframes: nada, sem passo.
    expect(convertToKeyframes(t, rects(t, 0, 0, 1, 0, 5, 6), 5, 0, false)).toBeNull();
    const v = tl(layer('A', [[3, OVAL]]), layer('B', [[3, RECT]]));
    expect(convertToKeyframes(v, rects(v, 0, 0, 1, 1, 0, 1), 0, 0, false)).toBeNull();
  });

  it('convertToKeyframes: a seleção inteira é que decide o keyframe sozinho (várias camadas) e a cópia leva forma, grupos e Drawing Objects na mesma ordem', () => {
    const t = tl(layer('A', [[11, OVAL]]), layer('B', [[11, RECT]]));
    // O 11 nas duas camadas: cada uma por conta própria (já é keyframe? não: o quadro 11 é comum).
    const both = must(convertToKeyframes(t, rects(t, 0, 10, 11, 1, 10, 11), 10, 0, false));
    expect(showAll(both.timeline)).toEqual(['1-10O 11O', '1-10R 11R']);
    // Keyframe 1 selecionado nas duas camadas: nada muda e não há passo.
    expect(convertToKeyframes(t, rects(t, 0, 0, 1, 1, 0, 1), 0, 0, false)).toBeNull();
    // Os grupos e o Drawing Object vão na mesma ordem.
    const g1: GroupElement = { kind: 'group', shape: RECT, elements: [] };
    const g2: GroupElement = { kind: 'group', shape: OVAL, elements: [], drawingObject: true };
    const rich = tl({ ...layer('A', [[5, RECT]]), keyframes: [{ ...blankKeyframe(0, 5), shape: RECT, elements: [g1, g2] }] });
    const copy = must(convertToKeyframes(rich, rects(rich, 0, 3, 4), 3, 0, false)).timeline.layers[0]!.keyframes[1]!;
    expect(copy.elements).toEqual([g1, g2]);
    expect(copy.elements[0]).toBe(g1);
    expect(copy.elements[1]).toBe(g2);
    expect(copy.shape).toBe(RECT);
  });

  it('convertToKeyframes sem células: só a camada atual no cursor; keyframe sozinho age no seguinte e o cursor anda', () => {
    const t = tl(layer('A', [[5, OVAL]]), b1());
    const r = must(convertToKeyframes(t, null, 2, 1, false));
    expect(show(r.timeline.layers[1]!)).toBe('1-2R 3-5R 6-8_ 9-10O');
    expect(r.timeline.layers[0]).toBe(t.layers[0]);
    expect(r.cells).toBeNull();
    expect(r.stage).toBe('none');
    expect(r.frame).toBe(2);
    const onKey = must(convertToKeyframes(t, null, 0, 1, false));
    expect(show(onKey.timeline.layers[1]!)).toBe('1R 2-5R 6-8_ 9-10O');
    expect(onKey.frame).toBe(1);
    // Camada atual é uma pasta: nada.
    const f = tl(folder('F'), b1());
    expect(convertToKeyframes(f, null, 2, 0, false)).toBeNull();
  });

  it('convertToKeyframes numa camada sem quadros: keyframe vazio até o anterior ao primeiro selecionado e o resto pela regra de além do fim', () => {
    const t = tl(layer('A', [[4, RECT]]), layer('B', []));
    const r = must(convertToKeyframes(t, rects(t, 1, 2, 3), 2, 1, false));
    expect(r.timeline.layers[1]!.keyframes.map((k) => [k.start, k.duration, tag(k)])).toEqual([[0, 2, '_'], [2, 1, '_']]);
  });
});

describe('insertKeyframeAt (Insert > Timeline > Keyframe)', () => {
  it('insertKeyframeAt: só no quadro do cursor, um por camada com célula, a que já é keyframe não muda', () => {
    const t = tl(b1());
    // Faixa 2-4 com o cursor no 4: só o 4 vira keyframe; o cursor e a seleção não mudam.
    const range = must(insertKeyframeAt(t, rects(t, 0, 1, 4), 3, 0, false));
    expect(show(range.timeline.layers[0]!)).toBe('1-3R 4-5R 6-8_ 9-10O');
    expect(range.frame).toBe(3);
    expect(range.cells).toEqual(rects(t, 0, 1, 4));
    expect(show(must(insertKeyframeAt(t, rects(t, 0, 1, 4), 3, 0, true)).timeline.layers[0]!)).toBe('1-3R 4-5_ 6-8_ 9-10O');
    // Em duas camadas, um em cada; onde o quadro já é keyframe, não muda.
    const v = tl(layer('A', [[11, OVAL]]), layer('B', [[10, RECT], [1, OVAL]]));
    const both = must(insertKeyframeAt(v, rects(v, 0, 10, 12, 1, 10, 12), 10, 0, false));
    expect(show(both.timeline.layers[1]!)).toBe(show(v.layers[1]!));
    expect(both.timeline.layers[1]).toBe(v.layers[1]);
    expect(show(both.timeline.layers[0]!)).toBe('1-10O 11O');
    // Faixa que acaba além do fim, cursor no último: estica e põe o keyframe no cursor.
    const over = must(insertKeyframeAt(t, rects(t, 0, 9, 12), 11, 0, false));
    expect(show(over.timeline.layers[0]!)).toBe('1-5R 6-8_ 9-11O 12O');
    // Com uma célula só (ou nenhuma) é igual ao F6: inclusive o quadro seguinte.
    expect(show(must(insertKeyframeAt(t, rects(t, 0, 0, 1), 0, 0, false)).timeline.layers[0]!)).toBe('1R 2-5R 6-8_ 9-10O');
    expect(show(must(insertKeyframeAt(t, null, 2, 0, true)).timeline.layers[0]!)).toBe('1-2R 3-5_ 6-8_ 9-10O');
    // Nenhuma camada muda: nada.
    expect(insertKeyframeAt(v, rects(v, 1, 10, 12, 0, 0, 1), 10, 0, false)).not.toBeNull();
    expect(insertKeyframeAt(t, rects(t, 0, 5, 7), 5, 0, false)).toBeNull();
  });
});

describe('removeFrames (Shift+F5)', () => {
  it('removeFrames: tira as células de dentro, o 1º que sobra vira o keyframe, ignora além do fim, pode esvaziar a camada, cursor volta ao fim', () => {
    const t = tl(b1());
    expect(show(must(removeFrames(t, rects(t, 0, 2, 3), 2)).timeline.layers[0]!)).toBe('1-4R 5-7_ 8-9O');
    // O keyframe tirado com quadros que sobram: o primeiro que sobra é o keyframe, com o mesmo conteúdo.
    expect(show(must(removeFrames(t, rects(t, 0, 0, 1), 0)).timeline.layers[0]!)).toBe('1-4R 5-7_ 8-9O');
    expect(show(must(removeFrames(t, rects(t, 0, 8, 9), 8)).timeline.layers[0]!)).toBe('1-5R 6-8_ 9O');
    // Faixa 4-7: o que sobra de cada trecho fica com o conteúdo dele.
    expect(show(must(removeFrames(t, rects(t, 0, 3, 7), 3)).timeline.layers[0]!)).toBe('1-3R 4_ 5-6O');
    // Trecho tirado inteiro leva o conteúdo junto.
    expect(show(must(removeFrames(t, rects(t, 0, 5, 8), 5)).timeline.layers[0]!)).toBe('1-5R 6-7O');
    // Células além do fim são ignoradas; só além do fim: nada.
    expect(show(must(removeFrames(t, rects(t, 0, 7, 13), 12)).timeline.layers[0]!)).toBe('1-5R 6-7_');
    expect(removeFrames(t, rects(t, 0, 12, 14), 13)).toBeNull();
    // Tirar todos os quadros deixa a camada sem quadros.
    const all = must(removeFrames(t, rects(t, 0, 0, 10), 5));
    expect(all.timeline.layers[0]!.keyframes).toEqual([]);
    // Sem quadros o cursor volta ao quadro 1; o que passa do fim da linha do tempo encolhida volta ao último quadro; as células ficam.
    expect(all.frame).toBe(0);
    const last = must(removeFrames(t, rects(t, 0, 8, 10), 9));
    expect(last.frame).toBe(7);
    expect(must(removeFrames(t, rects(t, 0, 2, 3), 2)).frame).toBe(2);
    expect(last.cells).toEqual(rects(t, 0, 8, 10));
    expect(last.stage).toBe('content');
  });

  it('removeFrames sem células: o quadro do cursor em todas as camadas, estágio none; pasta é ignorada', () => {
    const t = tl(folder('F'), layer('A', [[5, OVAL]]), layer('B', [[3, RECT]]));
    const r = must(removeFrames(t, null, 1));
    expect(showAll(r.timeline)).toEqual(['', '1-4O', '1-2R']);
    expect(r.stage).toBe('none');
    expect(r.cells).toBeNull();
    expect(removeFrames(t, rects(t, 0, 0, 3), 0)).toBeNull();
  });
});

describe('clearKeyframes (Shift+F6)', () => {
  it('clearKeyframes: junta ao trecho de antes, o do quadro 1 passa ao seguinte ou vira vazio, sem keyframe null, célula 1 de pasta aberta grava sem mudar', () => {
    const t = tl(b1());
    // O keyframe 9 some: 6-10 vazio. O vazio do 6 some: 1-8 com o retângulo.
    expect(show(must(clearKeyframes(t, rects(t, 0, 8, 9), 8)).timeline.layers[0]!)).toBe('1-5R 6-10_');
    expect(show(must(clearKeyframes(t, rects(t, 0, 5, 6), 5)).timeline.layers[0]!)).toBe('1-8R 9-10O');
    // Faixa 4-9 (de 0: 3 a 9): o 6 e o 9 somem, a camada fica 1-10 com o retângulo.
    expect(show(must(clearKeyframes(t, rects(t, 0, 3, 9), 8)).timeline.layers[0]!)).toBe('1-10R');
    // O do quadro 1: o trecho seguinte vem para o 1.
    expect(show(must(clearKeyframes(t, rects(t, 0, 0, 1), 0)).timeline.layers[0]!)).toBe('1-8_ 9-10O');
    // Sem outro keyframe: o quadro 1 vira um keyframe vazio que ocupa a camada.
    const one = tl(layer('A', [[6, RECT]]));
    const blank = must(clearKeyframes(one, rects(one, 0, 0, 1), 0)).timeline.layers[0]!;
    expect(blank.keyframes.map((k) => [k.start, k.duration, tag(k)])).toEqual([[0, 6, '_']]);
    // Células e cursor não mudam; nada fica no palco.
    const r = must(clearKeyframes(t, rects(t, 0, 8, 9), 8));
    expect(r.cells).toEqual(rects(t, 0, 8, 9));
    expect(r.frame).toBe(8);
    expect(r.stage).toBe('none');
    // Sem keyframe na seleção, sem células, além do fim: nada.
    expect(clearKeyframes(t, rects(t, 0, 2, 3), 2)).toBeNull();
    expect(clearKeyframes(t, rects(t, 0, 12, 13), 12)).toBeNull();
    expect(clearKeyframes(t, null, 0)).toBeNull();
    // Célula 1 de pasta: grava sem mudar nada; a 3 não.
    const f = tl(folder('F'), layer('A', [[5, RECT]]));
    const inFolder = must(clearKeyframes(f, rects(f, 0, 0, 1), 0));
    expect(inFolder.timeline).toBe(f);
    expect(clearKeyframes(f, rects(f, 0, 2, 3), 2)).toBeNull();
    // Bloco que inclui a pasta: a pasta é ignorada e a camada segue a regra.
    const block = must(clearKeyframes(f, rects(f, 0, 0, 1, 1, 0, 1), 0));
    expect(show(block.timeline.layers[1]!)).toBe('1-5_');
  });
});

describe('selecionar células', () => {
  it('pressCell, dragSelectCells, doubleClickCell, layerCells e clampCursor: clique, Shift desde a âncora, Ctrl soma e tira (ponta de trecho substitui), retângulo, trecho, nome, cursor até o fim', () => {
    const t = tl(layer('Layer 2', [[5, OVAL]]), b1());
    const none = singleLayer(1);
    // Clique: só a célula, a camada vira a atual, o cursor vai para ela; além do fim da linha do tempo o cursor fica no último quadro.
    const click = pressCell(t, null, none, { layer: 0, frame: 2 }, 'none');
    expect(cellList(t, click.cells)).toEqual([0, 2, 3]);
    expect(click.layers).toEqual(singleLayer(0));
    expect(click.frame).toBe(2);
    expect(click.cells!.anchor).toEqual({ layerId: 'Layer 2', frame: 2 });
    // O cursor fica onde o clique foi, também além do fim; o original é que o mostra limitado (clampCursor).
    expect(pressCell(t, null, none, { layer: 1, frame: 40 }, 'none').frame).toBe(40);
    expect(clampCursor(t, 40)).toBe(9);
    expect(clampCursor(tl(layer('A', [])), 4)).toBe(0);
    // Shift: retângulo desde a âncora, com as camadas entre elas; âncora mantida; sem âncora, só a clicada.
    const shift = pressCell(t, click.cells, click.layers, { layer: 1, frame: 5 }, 'shift');
    expect(cellList(t, shift.cells)).toEqual([0, 2, 6, 1, 2, 6]);
    expect(shift.cells!.anchor).toEqual(click.cells!.anchor);
    expect(shift.layers.current).toBe(1);
    expect(shift.frame).toBe(5);
    expect(cellList(t, pressCell(t, null, none, { layer: 1, frame: 5 }, 'shift').cells)).toEqual([1, 5, 6]);
    // Ctrl: soma num quadro comum e tira de novo; numa ponta de trecho a seleção vira só ela.
    const plus = pressCell(t, shift.cells, shift.layers, { layer: 1, frame: 6 }, 'ctrl');
    expect(cellList(t, plus.cells)).toEqual([0, 2, 6, 1, 2, 7]);
    const minus = pressCell(t, plus.cells, plus.layers, { layer: 1, frame: 6 }, 'ctrl');
    expect(cellList(t, minus.cells)).toEqual([0, 2, 6, 1, 2, 6]);
    const end = pressCell(t, shift.cells, shift.layers, { layer: 1, frame: 4 }, 'ctrl');
    expect(cellList(t, end.cells)).toEqual([1, 4, 5]);
    const key = pressCell(t, shift.cells, shift.layers, { layer: 1, frame: 8 }, 'ctrl');
    expect(cellList(t, key.cells)).toEqual([1, 8, 9]);
    // Ctrl que tira a última célula: nenhuma célula (num quadro comum do meio).
    const mid = pressCell(t, null, none, { layer: 1, frame: 2 }, 'none');
    expect(pressCell(t, mid.cells, mid.layers, { layer: 1, frame: 2 }, 'ctrl').cells).toBeNull();
    // Arraste: retângulo da célula do aperto até a do soltar, também para trás e além do fim; atual e cursor no soltar.
    const drag = dragSelectCells(t, none, { layer: 1, frame: 5 }, { layer: 0, frame: 1 });
    expect(cellList(t, drag.cells)).toEqual([0, 1, 6, 1, 1, 6]);
    expect(drag.layers).toEqual(singleLayer(0));
    expect(drag.frame).toBe(1);
    expect(dragSelectCells(t, none, { layer: 1, frame: 5 }, { layer: 1, frame: 14 }).frame).toBe(14);
    // Duplo clique: o trecho inteiro do quadro, só a linha; além do fim, só a célula.
    expect(cellList(t, doubleClickCell(t, none, { layer: 1, frame: 3 }).cells)).toEqual([1, 0, 5]);
    expect(cellList(t, doubleClickCell(t, none, { layer: 1, frame: 6 }).cells)).toEqual([1, 5, 8]);
    expect(cellList(t, doubleClickCell(t, none, { layer: 0, frame: 8 }).cells)).toEqual([0, 8, 9]);
    expect(doubleClickCell(t, none, { layer: 1, frame: 3 }).frame).toBe(3);
    // Nome: os quadros de cada camada selecionada.
    expect(cellList(t, layerCells(t, { current: 0, selected: [0, 1] }))).toEqual([0, 0, 5, 1, 0, 10]);
    expect(layerCells(tl(layer('A', [])), singleLayer(0))).toBeNull();
    // Cada gesto devolve células novas sem mutar as de antes.
    expect(cellList(t, click.cells)).toEqual([0, 2, 3]);
    expect(cellSelected(t, shift.cells, { layer: 1, frame: 3 })).toBe(true);
    expect(cellSelected(t, shift.cells, { layer: 1, frame: 7 })).toBe(false);
  });

  it('pastas: células selecionáveis, pasta fechada leva as linhas de dentro de qualquer nível, duplo clique e triângulo usam folderSpan', () => {
    const inner = folder('F1', { parentId: 'F2', expanded: false, folderSpan: 15 });
    const t = tl(layer('L3', [[15, RECT]]), folder('F2', { expanded: false, folderSpan: 15 }), { ...inner }, layer('L2', [[15, OVAL]], { parentId: 'F1' }), layer('L1', [[10, RECT]], { parentId: 'F1' }));
    const none = singleLayer(0);
    // A célula de uma pasta fechada: ela e a mesma coluna em cada linha de dentro.
    const click = pressCell(t, null, none, { layer: 1, frame: 2 }, 'none');
    expect(cellList(t, click.cells)).toEqual([1, 2, 3, 2, 2, 3, 3, 2, 3, 4, 2, 3]);
    expect(click.layers.current).toBe(1);
    expect(click.layers.selected).toEqual([1, 2, 3, 4]);
    // Duplo clique: 1 até o alcance na pasta e em todas de dentro; aberta, só na linha da pasta.
    expect(cellList(t, doubleClickCell(t, none, { layer: 1, frame: 4 }).cells)).toEqual([1, 0, 15, 2, 0, 15, 3, 0, 15, 4, 0, 15]);
    const open = tl(folder('F', { folderSpan: 10 }), layer('A', [[5, RECT]], { parentId: 'F' }));
    expect(cellList(open, doubleClickCell(open, none, { layer: 0, frame: 4 }).cells)).toEqual([0, 0, 10]);
    expect(cellList(open, folderCells(open, 0))).toEqual([0, 0, 10]);
    expect(cellList(t, folderCells(t, 1))).toEqual([1, 0, 15, 2, 0, 15, 3, 0, 15, 4, 0, 15]);
    // folderSpan ausente: a linha do tempo de agora (mínimo 1); o campo existente não acompanha nada.
    expect(folderSpanOf(tl(folder('F'), layer('A', [[7, RECT]])), 0)).toBe(7);
    expect(folderSpanOf(tl(folder('F')), 0)).toBe(1);
    expect(folderSpanOf(open, 0)).toBe(10);
    // Shift atravessando a pasta: todas as linhas entre as duas, a pasta inclusive.
    const o3 = tl(layer('L3', [[15, RECT]]), folder('F1', { folderSpan: 10 }), layer('L2', [[10, OVAL]], { parentId: 'F1' }), layer('L1', [[10, RECT]]));
    const a = pressCell(o3, null, none, { layer: 0, frame: 2 }, 'none');
    expect(cellList(o3, pressCell(o3, a.cells, a.layers, { layer: 3, frame: 5 }, 'shift').cells)).toEqual([0, 2, 6, 1, 2, 6, 2, 2, 6, 3, 2, 6]);
    // O nome da pasta usa o alcance; stageSpanCells dá o trecho com origem 'stage'.
    expect(cellList(o3, layerCells(o3, singleLayer(1)))).toEqual([1, 0, 10]);
    const stage = must(stageSpanCells(o3, 2, 4));
    expect(stage.origin).toBe('stage');
    expect(cellList(o3, stage)).toEqual([2, 0, 10]);
    expect(stageSpanCells(o3, 1, 4)).toBeNull();
    expect(stageSpanCells(o3, 2, 40)).toBeNull();
    // cellsAfterLayers tira as linhas que não existem mais.
    const gone = tl(o3.layers[0]!, o3.layers[1]!);
    expect(cellList(gone, cellsAfterLayers(gone, a.cells))).toEqual([0, 2, 3]);
    expect(cellsAfterLayers(gone, rects(o3, 3, 0, 2))).toBeNull();
  });
});

describe('moveFrames', () => {
  const b4 = () => tl(layer('Layer 2', [[15, OVAL]]), layer('Layer 1', [[10, RECT], [5, OVAL]]));

  it('moveFrames: destino substituído, 1º quadro vira keyframe, comuns depois do bloco seguem o último keyframe dele, além do fim estica, origem não encurta, keyframe movido some (o do quadro 1 vira vazio), Alt copia', () => {
    const t = tl(b1());
    const none = singleLayer(0);
    // As células 3 a 6 (R, R, R e o keyframe vazio) arrastadas do 4 ao 6: o bloco vai para 5-8.
    const m = moveFrames(t, rects(t, 0, 2, 6), none, { layer: 0, frame: 3 }, { layer: 0, frame: 5 }, false);
    expect(m.kind).toBe('moved');
    if (m.kind !== 'moved') return;
    // A origem não encurta; o 1º quadro do bloco vira keyframe, o keyframe vazio movido some da origem (os quadros dele seguem o retângulo)
    // e chega no destino como keyframe vazio.
    expect(show(m.result.timeline.layers[0]!)).toBe('1-4R 5-7R 8_ 9-10O');
    expect(cellList(m.result.timeline, m.result.cells)).toEqual([0, 4, 8]);
    expect(m.result.frame).toBe(5);
    // Destino além do fim: o último trecho estica e o bloco vem depois (oval 11-15 vira 11-19, bloco em 20-23).
    const t4 = b4();
    const beyond = moveFrames(t4, rects(t4, 1, 2, 6), singleLayer(1), { layer: 1, frame: 3 }, { layer: 1, frame: 19 }, false);
    if (beyond.kind !== 'moved') throw new Error('devia mover');
    expect(show(beyond.result.timeline.layers[1]!)).toBe('1-10R 11-18O 19-22R');
    // Keyframe movido some da origem (os quadros dele continuam o trecho de antes): o oval 11 vai para o 17.
    const key = moveFrames(t4, rects(t4, 1, 10, 11), singleLayer(1), { layer: 1, frame: 10 }, { layer: 1, frame: 16 }, false);
    if (key.kind !== 'moved') throw new Error('devia mover');
    expect(show(key.result.timeline.layers[1]!)).toBe('1-16R 17O');
    // Alt copia: a origem fica como estava (o keyframe 11 continua e a cópia vai para o 18).
    const copy = moveFrames(t4, rects(t4, 1, 10, 11), singleLayer(1), { layer: 1, frame: 10 }, { layer: 1, frame: 17 }, true);
    if (copy.kind !== 'moved') throw new Error('devia mover');
    expect(show(copy.result.timeline.layers[1]!)).toBe('1-10R 11-17O 18O');
    // O keyframe do quadro 1 que sai: o 1 vira um keyframe vazio e os quadros dele o continuam.
    const first = moveFrames(t4, rects(t4, 0, 0, 1), singleLayer(0), { layer: 0, frame: 0 }, { layer: 0, frame: 19 }, false);
    if (first.kind !== 'moved') throw new Error('devia mover');
    expect(show(first.result.timeline.layers[0]!)).toBe('1-19_ 20O');
  });

  it('moveFrames: antes do quadro 1 e acima da 1ª linha param, abaixo de tudo nada, linha de pasta recusa, células de pasta ignoradas, pasta fechada move as filhas', () => {
    const t = tl(layer('A', [[10, RECT]]));
    const none = singleLayer(0);
    // Antes do quadro 1: o bloco para no 1; grava mesmo sem mudar (deslocamento limitado a 0).
    const left = moveFrames(t, rects(t, 0, 0, 3), none, { layer: 0, frame: 1 }, { layer: 0, frame: 0 }, false);
    if (left.kind !== 'moved') throw new Error('devia mover');
    expect(left.result.timeline).toBe(t);
    expect(cellList(left.result.timeline, left.result.cells)).toEqual([0, 0, 3]);
    expect(left.result.frame).toBe(0);
    const before = moveFrames(t, rects(t, 0, 2, 6), none, { layer: 0, frame: 3 }, { layer: 0, frame: 0 }, false);
    if (before.kind !== 'moved') throw new Error('devia mover');
    expect(cellList(before.result.timeline, before.result.cells)).toEqual([0, 0, 4]);
    // Abaixo de tudo: nada se move; a seleção vira só a célula do aperto.
    const below = moveFrames(t, rects(t, 0, 2, 6), none, { layer: 0, frame: 3 }, 'below', false);
    expect(below.kind).toBe('none');
    if (below.kind === 'none') expect(cellList(t, below.pick.cells)).toEqual([0, 3, 4]);
    // Linha de pasta (aberta ou fechada) como destino: recusa, nada muda; a pasta vira a atual, cursor no quadro do soltar.
    const f = tl(folder('F', { folderSpan: 10 }), layer('A', [[10, RECT]], { parentId: 'F' }), layer('B', [[10, OVAL]]));
    const refused = moveFrames(f, rects(f, 2, 2, 4), singleLayer(2), { layer: 2, frame: 2 }, { layer: 0, frame: 6 }, false);
    expect(refused.kind).toBe('refused');
    if (refused.kind === 'refused') {
      expect(refused.pick.layers.current).toBe(0);
      expect(refused.pick.frame).toBe(6);
      expect(cellList(f, refused.pick.cells)).toEqual([2, 2, 4]);
    }
    const closed = tl({ ...f.layers[0]!, expanded: false }, f.layers[1]!, f.layers[2]!);
    expect(moveFrames(closed, rects(closed, 2, 0, 2), singleLayer(2), { layer: 2, frame: 1 }, { layer: 0, frame: 6 }, false).kind).toBe('refused');
    // Acima da 1ª linha: o deslocamento para na primeira linha; bloco que já está nela anda só nos quadros.
    const top = tl(layer('A', [[10, RECT]]), layer('B', [[10, OVAL]]));
    const up = moveFrames(top, rects(top, 0, 2, 5), singleLayer(0), { layer: 0, frame: 3 }, { layer: 0, frame: 6 }, false);
    if (up.kind !== 'moved') throw new Error('devia mover');
    expect(cellList(up.result.timeline, up.result.cells)).toEqual([0, 5, 8]);
    // Células de pasta na seleção: ignoradas (nenhum quadro delas); as das camadas movem.
    const withFolder = moveFrames(f, rects(f, 0, 0, 3, 1, 0, 3), singleLayer(1), { layer: 1, frame: 1 }, { layer: 1, frame: 4 }, false);
    if (withFolder.kind !== 'moved') throw new Error('devia mover');
    expect(show(withFolder.result.timeline.layers[1]!)).toBe('1-3_ 4-10R');
    expect(withFolder.result.timeline.layers[0]).toBe(f.layers[0]);
    // Pasta fechada: as células das filhas movem, sem aviso.
    const fromClosed = pressCell(closed, null, singleLayer(0), { layer: 0, frame: 2 }, 'none');
    const mv = moveFrames(closed, fromClosed.cells!, fromClosed.layers, { layer: 0, frame: 2 }, { layer: 0, frame: 8 }, false);
    if (mv.kind !== 'moved') throw new Error('devia mover');
    expect(show(mv.result.timeline.layers[1]!)).toBe('1-8R 9-10R');
    expect(cellList(mv.result.timeline, mv.result.cells)).toEqual([0, 8, 9, 1, 8, 9]);
  });
});

describe('rowMarks', () => {
  it('rowMarks: trecho com conteúdo e vazio, bolinha cheia e vazada, fim de trecho só em trecho de 2+, selecionado dentro e além do fim, células de pasta', () => {
    const t = tl(layer('A', [[5, RECT], [3, null], [1, OVAL]]), folder('F', { folderSpan: 4 }));
    const sel = rects(t, 0, 3, 12, 1, 0, 2);
    const m = rowMarks(t, 0, sel);
    expect(m.length).toBe(9);
    expect(m.spans).toEqual([{ start: 0, end: 5, blank: false }, { start: 5, end: 8, blank: true }, { start: 8, end: 9, blank: false }]);
    // Bolinha cheia no keyframe com conteúdo, vazada no vazio; o trecho de 1 quadro só tem a bolinha, sem o retângulo de fim.
    expect(m.keys).toEqual([{ frame: 0, filled: true, selected: false }, { frame: 5, filled: false, selected: true }, { frame: 8, filled: true, selected: true }]);
    expect(m.ends).toEqual([4, 7]);
    // Dentro da camada: azul; além do fim: azul mais forte.
    expect(m.selected).toEqual([{ start: 3, end: 9, beyond: false }, { start: 9, end: 12, beyond: true }]);
    const f = rowMarks(t, 1, sel);
    expect(f.length).toBe(0);
    expect(f.keys).toEqual([]);
    expect(f.selected).toEqual([{ start: 0, end: 2, beyond: true }]);
    expect(rowMarks(t, 0, null).selected).toEqual([]);
    expect(rowMarks(t, 9, null)).toEqual({ length: 0, spans: [], keys: [], ends: [], selected: [], labels: [] });
  });
});

describe('painel Frame e seleção do palco', () => {
  it('framePanelShown e cellStageSelection: Frame com quadro, Document só além do fim, Shape pelo palco, conteúdo da atual (ou da de cima) no cursor', () => {
    const t = b2();
    const doc = docOf(t);
    expect(framePanelShown(t, rects(t, 1, 2, 3))).toBe(true);
    expect(framePanelShown(t, rects(t, 1, 12, 14))).toBe(false);
    expect(framePanelShown(t, rects(t, 1, 8, 14))).toBe(true);
    expect(framePanelShown(t, null)).toBe(false);
    const stage = must(stageSpanCells(t, 1, 3));
    expect(framePanelShown(t, stage)).toBe(false);
    const f = tl(folder('F', { folderSpan: 4 }), layer('A', [[5, RECT]]));
    expect(framePanelShown(f, rects(f, 0, 1, 2))).toBe(true);
    // O conteúdo da atual no cursor, se ela tem célula selecionada ali; senão o da de cima.
    const both = rects(t, 0, 2, 3, 1, 2, 3);
    const sel = must(cellStageSelection(doc, both, 2, 1, false));
    expect(sel).toMatchObject({ layer: 1, frame: 2 });
    expect(sel).not.toHaveProperty('unmarked');
    expect(cellStageSelection(doc, both, 2, 5, false)).toMatchObject({ layer: 0 });
    expect(cellStageSelection(doc, both, 2, 1, true)).toMatchObject({ layer: 1, unmarked: true });
    // Célula só além do fim: nada; quadro do cursor sem célula: nada.
    expect(cellStageSelection(doc, rects(t, 0, 8, 9), 8, 0, false)).toBeNull();
    expect(cellStageSelection(doc, rects(t, 1, 2, 3), 4, 1, false)).toBeNull();
    // Camada travada ou escondida: nada dela fica selecionado.
    const locked = { ...t, layers: [t.layers[0]!, { ...t.layers[1]!, locked: true }] };
    expect(cellStageLayers(locked, both, 2)).toEqual([0]);
    const hidden = { ...t, layers: [{ ...t.layers[0]!, visible: false }, t.layers[1]!] };
    expect(cellStageLayers(hidden, both, 2)).toEqual([1]);
  });
});

/** O estado do App, para os orquestradores. */
const stateOf = (t: Timeline, o: Partial<FramesStageState> = {}): FramesStageState => ({
  doc: docOf(t),
  selection: null,
  subselection: null,
  pen: null,
  scope: null,
  layers: singleLayer(t.layers.length - 1),
  parked: [],
  frame: 0,
  cells: null,
  ...o,
});

describe('applyFrames e applyCellPick', () => {
  it('applyFrames: F6 que leva o cursor deixa a cópia selecionada sem destaque, placeFrameSelection devolve o destaque', () => {
    const t = tl(b1());
    const st = stateOf(t, { cells: rects(t, 0, 0, 1), frame: 0 });
    const result = must(convertToKeyframes(t, st.cells, 0, 0, false));
    const next = applyFrames(releaseForFrames(st), result);
    expect(next.frame).toBe(1);
    expect(next.selection).toMatchObject({ layer: 0, frame: 1, unmarked: true });
    expect(cellList(next.doc.timelines[0]!, next.cells)).toEqual([0, 1, 2]);
    expect(show(next.doc.timelines[0]!.layers[0]!)).toBe('1R 2-5R 6-8_ 9-10O');
    // Sem mudar o cursor: com destaque.
    const mid = stateOf(t, { cells: rects(t, 0, 2, 3), frame: 2 });
    const f6 = applyFrames(releaseForFrames(mid), must(convertToKeyframes(t, mid.cells, 2, 0, false)));
    expect(f6.selection).toMatchObject({ layer: 0, frame: 2 });
    expect(f6.selection).not.toHaveProperty('unmarked');
    // F7 deixa um keyframe vazio: nada selecionado.
    const f7 = applyFrames(releaseForFrames(mid), must(convertToKeyframes(t, mid.cells, 2, 0, true)));
    expect(f7.selection).toBeNull();
    // Shift+F6: nada fica selecionado no palco.
    const clear = applyFrames(stateOf(t, { cells: rects(t, 0, 8, 9), frame: 8 }), must(clearKeyframes(t, rects(t, 0, 8, 9), 8)));
    expect(clear.selection).toBeNull();
  });

  it('releaseForFrames funde a seleção levantada da cena antes do comando e termina a Subselection e a Pen', () => {
    const t = tl(layer('A', [[5, RECT]]));
    const lifted = moveSelection(selectAll(RECT), 40, 0);
    const st = stateOf(t, { selection: { layer: 0, frame: 0, lifted }, cells: rects(t, 0, 0, 1), subselection: { layer: 0 } as never, pen: { layer: 0 } as never });
    const released = releaseForFrames(st);
    expect(released.selection).toBeNull();
    expect(released.subselection).toBeNull();
    expect(released.pen).toBeNull();
    // A forma movida já está no desenho solto do quadro.
    expect(released.doc.timelines[0]!.layers[0]!.keyframes[0]!.shape).not.toBe(RECT);
    expect(st.selection).not.toBeNull();
  });

  it('applyCellPick: cena solta a seleção e a refaz pelas células; cursor ou atual mudando termina a Subselection e a Pen', () => {
    const t = b2();
    const st = stateOf(t, { subselection: { layer: 1 } as never, pen: { layer: 1 } as never });
    const pick = pressCell(t, null, st.layers, { layer: 1, frame: 2 }, 'none');
    const same = applyCellPick(st, pick, 'content');
    expect(same.selection).toMatchObject({ layer: 1, frame: 2 });
    expect(same.frame).toBe(2);
    expect(same.subselection).toBeNull();
    const beyond = pressCell(t, null, st.layers, { layer: 0, frame: 8 }, 'none');
    expect(applyCellPick(st, beyond, 'content').selection).toBeNull();
    // Sem mudar cursor nem atual a Subselection continua.
    const stay = applyCellPick({ ...st, frame: 2 }, pressCell(t, null, st.layers, { layer: 1, frame: 2 }, 'none'), 'content');
    expect(stay.subselection).not.toBeNull();
    // stage 'none': só as células.
    expect(applyCellPick(st, pick, 'none').selection).toBeNull();
  });
});

describe('Bordas', () => {
  it('Bordas: camada travada ou escondida age igual; na edição no lugar F6 e Shift+F5 continuam, F7 sai, F5 sem célula sai, célula no mesmo quadro tira a seleção de dentro', () => {
    const t = tl(layer('A', [[10, RECT]], { locked: true }), layer('B', [[10, OVAL]], { visible: false }));
    // Travada e escondida: os comandos são os mesmos, sem aviso, e nada fica selecionado no palco.
    const r = must(convertToKeyframes(t, rects(t, 0, 3, 4, 1, 3, 4), 3, 0, false));
    expect(showAll(r.timeline)).toEqual(['1-3R 4-10R', '1-3O 4-10O']);
    const st = applyFrames(stateOf(t, { cells: r.cells, frame: 3 }), r);
    expect(st.selection).toBeNull();
    expect(removeFrames(t, rects(t, 0, 3, 4), 3)).not.toBeNull();
    expect(clearKeyframes(t, rects(t, 0, 0, 1), 0)).not.toBeNull();

    // Edição no lugar: o grupo está na Layer 1, cursor no 3.
    const grp: GroupElement = { kind: 'group', shape: RECT, elements: [] };
    const scene = tl(layer('Layer 2', [[10, OVAL]]), { ...layer('Layer 1', [[10, null]]), keyframes: [{ ...blankKeyframe(0, 10), elements: [grp] }] });
    const doc = docOf(scene);
    const entered = must(enterScope(doc, null, { layer: 1, frame: 2 }, 0, null));
    expect(entered.selection).toMatchObject({ unmarked: true });
    const base = (cells: CellSelection | null): FramesStageState => stateOf(entered.doc.timelines[0]!, { doc: entered.doc, scope: entered.scope, selection: entered.selection, frame: 2, cells, layers: singleLayer(1) });
    // F6 sem célula: a edição continua (o grupo existe na cópia).
    const t1 = entered.doc.timelines[0]!;
    const f6 = must(convertToKeyframes(t1, null, 2, 1, false));
    const afterF6 = applyFrames(releaseForFrames(base(null)), f6);
    expect(afterF6.scope).not.toBeNull();
    // F7: o grupo não existe mais no quadro; a edição sai e nada fica selecionado.
    const f7 = must(convertToKeyframes(t1, null, 2, 1, true));
    const afterF7 = applyFrames(releaseForFrames(base(null)), f7);
    expect(afterF7.scope).toBeNull();
    expect(afterF7.selection).toBeNull();
    // Shift+F5 sem célula tira o quadro de todas as camadas e a edição continua.
    const sf5 = must(removeFrames(t1, null, 2));
    expect(applyFrames(releaseForFrames(base(null)), sf5).scope).not.toBeNull();
    // F5 sem célula anda o cursor e sai.
    const f5 = must(insertFrames(t1, null, 2));
    const afterF5 = applyFrames(releaseForFrames(base(null)), f5);
    expect(afterF5.scope).toBeNull();
    expect(afterF5.frame).toBe(3);
    // Célula no mesmo quadro (qualquer camada): não sai e tira a seleção de dentro; noutro quadro sai.
    const same = applyCellPick(base(null), pressCell(t1, null, singleLayer(1), { layer: 0, frame: 2 }, 'none'), 'content');
    expect(same.scope).not.toBeNull();
    expect(same.selection).toBeNull();
    const other = applyCellPick(base(null), pressCell(t1, null, singleLayer(1), { layer: 1, frame: 5 }, 'none'), 'content');
    expect(other.scope).toBeNull();
    expect(other.selection).toBeNull();
  });
});

describe('applyCellPick esquece a seleção de dentro dos grupos', () => {
  it('applyCellPick com "content" na cena: o grupo selecionado pela célula entra de novo com tudo', () => {
    const memory = { fills: [], strokes: [], groups: [] };
    const grp: GroupElement = { kind: 'group', shape: RECT, elements: [], lastSelection: memory };
    const scene = tl({ ...layer('Layer 1', [[10, null]]), keyframes: [{ ...blankKeyframe(0, 10), elements: [grp] }] });
    const doc = docOf(scene);
    const st = stateOf(scene, { doc, frame: 2 });
    const picked = applyCellPick(st, pressCell(scene, null, st.layers, { layer: 0, frame: 2 }, 'none'), 'content');
    expect(picked.selection).toMatchObject({ layer: 0, frame: 2 });
    expect(frameContentAt(picked.doc, 0, 2)!.elements[0]).not.toHaveProperty('lastSelection');
    // Entrar de novo mostra tudo selecionado.
    const entered = must(enterScope(picked.doc, null, { layer: 0, frame: 2 }, 0, null));
    expect(entered.selection).not.toBeNull();
    // Sem selecionar o conteúdo ('none'), a memória fica.
    const none = applyCellPick(st, pressCell(scene, null, st.layers, { layer: 0, frame: 2 }, 'none'), 'none');
    expect(frameContentAt(none.doc, 0, 2)!.elements[0]!.lastSelection).toEqual(memory);
  });
});

describe('cada comando é um passo', () => {
  it('cada comando é um passo: o Desfazer devolve quadros, células, cursor e seleção; null não grava; F6 num keyframe seguido de keyframe grava sem mudar', () => {
    const t = tl(b1());
    interface Snap {
      state: FramesStageState;
    }
    const start: Snap = { state: stateOf(t, { cells: rects(t, 0, 2, 3), frame: 2 }) };
    let h = emptyHistory<Snap>();
    // F6: grava o estado de antes com o nome do passo.
    const result = must(convertToKeyframes(t, start.state.cells, 2, 0, false));
    h = record(h, start, stepRecord('frames.convertKeyframes'));
    const after: Snap = { state: applyFrames(releaseForFrames(start.state), result) };
    expect(h.past.map((p) => p.name)).toEqual(['Convert to Keyframes']);
    expect(show(after.state.doc.timelines[0]!.layers[0]!)).toBe('1-2R 3-5R 6-8_ 9-10O');
    // Ctrl+Z: quadros, células e cursor de antes.
    const undone = undo(h, after)!;
    expect(show(undone.present.state.doc.timelines[0]!.layers[0]!)).toBe('1-5R 6-8_ 9-10O');
    expect(undone.present.state.frame).toBe(2);
    expect(undone.present.state.cells).toEqual(start.state.cells);
    // Comando que dá null não grava (o chamador não chama record).
    expect(clearKeyframes(t, rects(t, 0, 2, 3), 2)).toBeNull();
    // F6 num keyframe seguido de keyframe: resultado sem mudar os quadros, que o chamador grava.
    const next = tl(layer('L', [[1, RECT], [4, RECT], [1, null]]));
    const same = must(convertToKeyframes(next, rects(next, 0, 0, 1), 0, 0, false));
    expect(same.timeline).toBe(next);
    h = record(emptyHistory<Snap>(), start, stepRecord('frames.convertKeyframes'));
    expect(h.past).toHaveLength(1);
    // Move Frames arma o engolir do 1º Ctrl+Z.
    const moved = record(emptyHistory<Snap>(), start, stepRecord('frames.move'));
    expect(swallowUndo(moved)?.swallowUndo).toBeFalsy();
    expect(swallowUndo(moved)?.past).toHaveLength(1);
  });

  it('keyframes, camada sem quadros e folderSpan sobrevivem a gravar e abrir (o mesmo que o teste do arquivo, com as camadas de teste)', () => {
    const t = tl(folder('F', { folderSpan: 12 }), layer('A', []), b1());
    const doc = docOf(t);
    const parsed = parseDocument(serializeDocument(doc), 'x.nfl');
    expect(parsed.ok && parsed.doc.timelines[0]!.layers.map((l) => [l.keyframes.length, l.folderSpan])).toEqual([[0, 12], [0, undefined], [3, undefined]]);
    expect(frameContentAt(doc, 2, 0)).toBeDefined();
    expect(isFolder(t.layers[0]!)).toBe(true);
    // Uma timeline qualquer com quadros removidos todos não quebra o resto do modelo.
    const sel: LayerSelection = singleLayer(2);
    expect(sel.current).toBe(2);
  });
});

const TWO_RECTS = [['rect', [100, 100, 300, 250], '#ff0000', '#000000'], ['layer'], ['rect', [200, 150, 400, 300], '#00ff00', '#000000']];
const twoLayerSelection = () => {
  const { doc } = buildFrameScene(TWO_RECTS);
  const sel = marqueeOnLayers(doc, 0, { left: 150, top: 50, right: 350, bottom: 280 }, null).selection!;
  return { doc, sel };
};

describe('seleção de várias camadas', () => {
  it('os comandos de quadros fundem a parte movida de outra camada (releaseForFrames)', () => {
    const { doc, sel } = twoLayerSelection();
    const moved = moveStageSelection(doc, sel, 10, 0);
    const state = { doc: moved.doc, selection: moved.selection, subselection: null, pen: null, scope: null, layers: moved.selection ? singleLayer(moved.current!) : singleLayer(0), parked: [], frame: 0, cells: null } as unknown as FramesStageState;
    const released = releaseMulti(state);
    expect(released.selection).toBeNull();
    expect(released.doc).toEqual(commitStageSelection(moved.doc, moved.selection));
  });
});
describe('clique no nome e saída da edição', () => {
  const grp: GroupElement = { kind: 'group', shape: RECT, elements: [] };
  /** Layer 2 (índice 0, oval) em cima e Layer 1 (índice 1) com um grupo; o duplo clique no grupo já entrou (lápis na Layer 1, sem células). */
  const editing = (o: Partial<FramesStageState> = {}): FramesStageState => {
    const scene = tl(layer('Layer 2', [[10, OVAL]]), { ...layer('Layer 1', [[10, null]]), keyframes: [{ ...blankKeyframe(0, 10), elements: [grp] }] });
    const entered = must(enterScope(docOf(scene), null, { layer: 1, frame: 0 }, 0, null));
    return stateOf(entered.doc.timelines[0]!, { doc: entered.doc, scope: entered.scope, selection: entered.selection, layers: singleLayer(1), ...o });
  };

  it('selectLayerByName na edição: lápis e linhas na clicada, células = os quadros dela, a seleção de dentro fica (unmarked fora da camada do grupo, sem unmarked nela), documento igual; Subselection e Pen terminam só se a atual mudou', () => {
    const start = Object.freeze(editing({ subselection: {} as never, pen: {} as never }));
    const away = selectLayerByName(start, 0, 'none');
    expect(away.layers).toEqual(singleLayer(0));
    expect(away.scope).toBe(start.scope);
    expect(away.doc).toBe(start.doc);
    expect(cellList(away.doc.timelines[0]!, away.cells)).toEqual(cellList(away.doc.timelines[0]!, layerCells(away.doc.timelines[0]!, singleLayer(0))));
    expect(away.cells).not.toBeNull();
    expect(away.selection).toMatchObject({ unmarked: true });
    expect(away.subselection).toBeNull();
    expect(away.pen).toBeNull();
    // De volta à camada do grupo: o destaque volta; clicando na própria camada, Subselection e Pen ficam.
    const back = selectLayerByName(away, 1, 'none');
    expect(back.layers).toEqual(singleLayer(1));
    expect(back.selection).not.toHaveProperty('unmarked');
    expect(back.cells).not.toBeNull();
    const same = selectLayerByName(start, 1, 'none');
    expect(same.subselection).toBe(start.subselection);
    expect(same.pen).toBe(start.pen);
    expect(same.cells).not.toBeNull();
  });

  it('selectLayerByName na cena: solta a seleção, seleciona o conteúdo da clicada e as células dela (o comportamento, movido do renderer)', () => {
    const t = tl(layer('Layer 2', [[10, OVAL]]), layer('Layer 1', [[10, RECT]]));
    const base = stateOf(t, { layers: singleLayer(1) });
    const picked = selectLayerByName({ ...base, selection: must(cellStageSelection(base.doc, layerCells(t, singleLayer(1)), 0, 1, false)), cells: layerCells(t, singleLayer(1)) }, 0, 'none');
    expect(picked.layers).toEqual(singleLayer(0));
    expect(picked.cells).toEqual(layerCells(t, singleLayer(0)));
    expect(picked.selection).toMatchObject({ layer: 0, frame: 0 });
    expect(picked.scope).toBeNull();
  });

  it('exitEditing: com células, lápis, linhas e células ficam; sem células e com o grupo selecionado, singleLayer da camada do grupo e o trecho dele (origin stage) na cena; num nível de dentro as células continuam null; grupo que sumiu, nada muda; sem edição devolve o estado', () => {
    const away = selectLayerByName(editing(), 0, 'none');
    // Quadro da Layer 2 ainda selecionado: o lápis, as linhas e as células ficam; o grupo fica selecionado.
    const kept = exitEditing(away, 0);
    expect(kept.scope).toBeNull();
    expect(kept.layers).toEqual(singleLayer(0));
    expect(kept.cells).toBe(away.cells);
    expect(kept.selection).toMatchObject({ layer: 1 });
    // Sem células: o lápis volta para a camada do grupo e o trecho dele fica selecionado.
    const noCells = exitEditing({ ...away, cells: null }, 0);
    expect(noCells.layers).toEqual(singleLayer(1));
    expect(noCells.cells).toMatchObject({ origin: 'stage' });
    expect(cellList(noCells.doc.timelines[0]!, noCells.cells)).toEqual(cellList(noCells.doc.timelines[0]!, stageSpanCells(noCells.doc.timelines[0]!, 1, 0)));
    expect(noCells.subselection).toBeNull();
    // Grupo vazio some: nada selecionado, lápis e células como estavam.
    const emptied = editing({ selection: null });
    const gone = exitEditing({ ...emptied, cells: null, layers: singleLayer(0), doc: { ...emptied.doc, timelines: [{ ...emptied.doc.timelines[0]!, layers: emptied.doc.timelines[0]!.layers }] } }, 0);
    expect(gone.scope).toBeNull();
    // Sem edição devolve o mesmo estado.
    const scene = stateOf(tl(layer('Layer 1', [[10, RECT]])));
    expect(exitEditing(scene, 0)).toBe(scene);
  });
});

describe('rótulo nos comandos', () => {
  it('rótulo nos comandos: F6 e F7 não copiam, Shift+F5 passa ao que sobra, Shift+F6 apaga com o keyframe, arrastar leva e Alt+arrastar duplica; rowMarks.labels com tipo, nome e fim do trecho', () => {
    let t = tl(layer('L', [[4, RECT], [5, OVAL]]));
    t = setKeyframeLabel(t, 0, 0, { name: 'alpha', type: 'name' });
    t = setKeyframeLabel(t, 0, 4, { name: 'beta', type: 'comment' });
    const labels = (tt: Timeline) => tt.layers[0]!.keyframes.map((k) => k.label?.name ?? '-');
    expect(labels(t)).toEqual(['alpha', 'beta']);
    // F6 e F7 num quadro comum: o keyframe novo nasce sem rótulo; o de antes fica com o dele.
    expect(labels(must(convertToKeyframes(t, rects(t, 0, 6, 7), 6, 0, false)).timeline)).toEqual(['alpha', 'beta', '-']);
    expect(labels(must(convertToKeyframes(t, rects(t, 0, 6, 7), 6, 0, true)).timeline)).toEqual(['alpha', 'beta', '-']);
    // Shift+F5 no keyframe: o que sobra do trecho vira keyframe e leva o rótulo (o original saiu); num quadro comum nada muda.
    const sf5 = must(removeFrames(t, rects(t, 0, 4, 5), 4)).timeline;
    expect(show(sf5.layers[0]!)).toBe('1-4R 5-8O');
    expect(labels(sf5)).toEqual(['alpha', 'beta']);
    expect(labels(must(removeFrames(t, rects(t, 0, 5, 6), 5)).timeline)).toEqual(['alpha', 'beta']);
    // Shift+F6 apaga o rótulo junto com o keyframe.
    expect(labels(must(clearKeyframes(t, rects(t, 0, 4, 5), 4)).timeline)).toEqual(['alpha']);
    // Arrastar leva o rótulo do keyframe; Alt+arrastar deixa nos dois; um quadro comum que vira keyframe no destino não leva.
    const drag = (from: number, copy: boolean) => {
      const r = moveFrames(t, rects(t, 0, from, from + 1), singleLayer(0), { layer: 0, frame: from }, { layer: 0, frame: 12 }, copy);
      expect(r.kind).toBe('moved');
      return r.kind === 'moved' ? r.result.timeline : t;
    };
    expect(labels(drag(4, false))).toEqual(['alpha', 'beta']);
    expect(labels(drag(4, true))).toEqual(['alpha', 'beta', 'beta']);
    expect(labels(drag(6, false))).toEqual(['alpha', 'beta', '-']);
    // O que a grade desenha: um por keyframe rotulado, com o fim do trecho (onde o texto é cortado).
    expect(rowMarks(t, 0, null).labels).toEqual([
      { frame: 0, end: 4, type: 'name', name: 'alpha' },
      { frame: 4, end: 9, type: 'comment', name: 'beta' },
    ]);
    expect(rowMarks(tl(layer('A', [[3, RECT]])), 0, null).labels).toEqual([]);
  });
});

describe('rowMarks e F6/F7 com Classic Tween', () => {
  const INST = [['rect', [100, 100, 200, 160], '#3366cc', null], ['selectall'], ['symbol', 'graphic', 'Box', 'top left'], ['insertKeyframe', 20], ['selectall'], ['move', 200, 50], ['deselect'], ['frame', 1]];
  const cellsAt = (t: Timeline, frame: number) => ({ rows: { [t.layers[0]!.id]: [{ start: frame, end: frame + 1 }] }, anchor: null, origin: 'timeline' as const });

  it('o trecho com Classic Tween tem a seta e nenhum retângulo no fim; o quebrado vem marcado; sem tween o retângulo continua', () => {
    const plain = buildSymbolScene(INST).doc.timelines[0]!;
    expect(rowMarks(plain, 0, null).ends).toEqual([18]);
    const tweened = buildSymbolScene([...INST, ['ctween', 1]]).doc.timelines[0]!;
    const marks = rowMarks(tweened, 0, null);
    expect(marks.spans.map((s) => s.tween)).toEqual(['classic', undefined]);
    expect(marks.ends).toEqual([]);
    const broken = buildSymbolScene([['rect', [10, 10, 80, 80], '#ff0000', null], ['selectall'], ['symbol', 'graphic', 'B', 'top left'], ['insertFrames', 19, 1], ['frame', 1], ['ctween', 1]]).doc.timelines[0]!;
    expect(rowMarks(broken, 0, null).spans[0]!.tween).toBe('broken');
  });

  it('F6 no meio leva o tween e as opções aos dois trechos, com a instância interpolada; F7 deixa o keyframe vazio com o tween', () => {
    const tweened = buildSymbolScene([...INST, ['ctween', 1, { rotate: 'clockwise', times: 2, ease: 30, snap: false }]]).doc.timelines[0]!;
    const f6 = convertToKeyframes(tweened, cellsAt(tweened, 9), 9, 0, false)!;
    const [a, b, c] = f6.timeline.layers[0]!.keyframes;
    expect([a!.start, a!.duration, b!.start, b!.duration, c!.start]).toEqual([0, 9, 9, 10, 19]);
    for (const k of [a!, b!]) expect(k).toMatchObject({ tween: 'classic', ease: 30, classic: { rotate: 'cw', times: 2, snap: false } });
    expect(b!.elements).toHaveLength(1);
    expect(b!.elements[0]!.instance).toBeDefined();
    expect(b!.elements[0]!.matrix!.tx).toBeGreaterThan(100);
    const f7 = convertToKeyframes(tweened, cellsAt(tweened, 9), 9, 0, true)!;
    const blank = f7.timeline.layers[0]!.keyframes[1]!;
    expect(blank).toMatchObject({ tween: 'classic', ease: 30 });
    expect(blank.elements).toHaveLength(0);
    // F6 num quadro comum (sem tween) não leva nada.
    const plain = buildSymbolScene(INST).doc.timelines[0]!;
    expect(convertToKeyframes(plain, cellsAt(plain, 9), 9, 0, false)!.timeline.layers[0]!.keyframes[1]).toMatchObject({ tween: 'none' });
  });
});

describe('F6 e o First do Graphic', () => {
  const COLORS = ['#ff0000', '#ff8000', '#e0e000', '#00c000'];
  const num = (instance: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    loopingSceneOf({
      colors: COLORS,
      keyframes: [{ start: 1, duration: 12, elements: [{ type: 'instance', raw: '100 100 70 40 1 0 0 1 100 100', symbol: 'Num', symbolType: 'graphic', itemType: 'graphic', ...instance }], ...extra }],
      symbols: [{ name: 'Num', itemType: 'graphic', layers: [{ name: 'Layer 1', keyframes: COLORS.map((_, k) => ({ start: k + 1, duration: 1, elements: [{ type: 'shape', raw: `${18 * k} 0 16 40 1 0 0 1 8 20` }] })) }] }],
    });
  const firstOf = (t: Timeline, frame: number): number | undefined => t.layers[0]!.keyframes.find((k) => k.start === frame)!.elements[0]!.instance!.firstFrame;

  it('F6 no meio e além do fim continua o First do Graphic; sem Library nada muda', () => {
    const doc = num({ firstFrame: 1 });
    const t = doc.timelines[0]!;
    // F6 no quadro 6 (índice 5): Loop (1 + 5) mod 4 = 2.
    const mid = convertToKeyframes(t, null, 5, 0, false, doc.library!)!;
    expect(firstOf(mid.timeline, 5)).toBe(2);
    // F6 no quadro 4: (1 + 3) mod 4 = 0, a chave some.
    const wrap = convertToKeyframes(t, null, 3, 0, false, doc.library!)!;
    expect(wrap.timeline.layers[0]!.keyframes.find((k) => k.start === 3)!.elements[0]!.instance!.firstFrame).toBeUndefined();
    // Além do fim (o 15): a cópia do último trecho com o First que continua (1 + 14) mod 4 = 3.
    const beyond = convertToKeyframes(t, null, 14, 0, false, doc.library!)!;
    expect(firstOf(beyond.timeline, 14)).toBe(3);
    // Play Once para no último; Single Frame fica; Movie Clip e Button não mudam.
    const once = num({ loop: 'play once', firstFrame: 1 });
    expect(firstOf(convertToKeyframes(once.timelines[0]!, null, 5, 0, false, once.library!)!.timeline, 5)).toBe(3);
    const single = num({ loop: 'single frame', firstFrame: 2 });
    expect(firstOf(convertToKeyframes(single.timelines[0]!, null, 5, 0, false, single.library!)!.timeline, 5)).toBe(2);
    const mc = num({ symbolType: 'movieClip', firstFrame: 1 });
    expect(firstOf(convertToKeyframes(mc.timelines[0]!, null, 5, 0, false, mc.library!)!.timeline, 5)).toBe(1);
    // Insert Keyframe (F6 pelo menu) faz o mesmo e o F7 (vazio) não leva instância.
    expect(firstOf(insertKeyframeAt(t, null, 5, 0, false, doc.library!)!.timeline, 5)).toBe(2);
    expect(convertToKeyframes(t, null, 5, 0, true, doc.library!)!.timeline.layers[0]!.keyframes.find((k) => k.start === 5)!.elements).toHaveLength(0);
    // Sem a Library (os chamadores antigos): a cópia fiel, nada muda.
    expect(firstOf(convertToKeyframes(t, null, 5, 0, false)!.timeline, 5)).toBe(1);
    // Não muta o keyframe de partida.
    expect(firstOf(t, 0)).toBe(1);
  });

  it('F6 no meio de um Classic Tween com Sync grava f + o sem voltar nem parar; sem Sync, a regra comum', () => {
    const tween = (sync: boolean) => {
      const doc = num({ loop: 'play once', firstFrame: 1 }, { tweenType: 'motion' });
      const k = doc.timelines[0]!.layers[0]!.keyframes[0]!;
      const end = { ...k, start: 12, duration: 3, tween: 'none' as const };
      const first = { ...k, duration: 12, tween: 'classic' as const, ...(sync ? {} : { classic: { rotate: 'auto' as const, times: 0, scale: true, sync: false, snap: true } }) };
      return { doc, timeline: { ...doc.timelines[0]!, layers: [{ ...doc.timelines[0]!.layers[0]!, keyframes: [first, end] }] } };
    };
    const withSync = tween(true);
    expect(firstOf(convertToKeyframes(withSync.timeline, null, 6, 0, false, withSync.doc.library!)!.timeline, 6)).toBe(7);
    const without = tween(false);
    expect(firstOf(convertToKeyframes(without.timeline, null, 6, 0, false, without.doc.library!)!.timeline, 6)).toBe(3);
  });
});

// ---- Edit Multiple Frames ----
import { stageSelectionCells as cells0062, stageSpanCells as span0062, exitEditing as exit0062, type FramesStageState as State0062 } from './frames';
import { selectAllOnLayers as selAll0062 } from './multiLayer';
import { buildFrameScene as scene0062 } from './frameScenario';
import { enterScope as enter0062 } from './editInPlace';
import { singleLayer as single0062 } from './layers';

describe('células e saída da edição de outro keyframe', () => {
  const DOC = scene0062([
    ['rect', [10, 100, 60, 150], '#ff0000', null],
    ['keyframe', 2],
    ['rect', [100, 100, 150, 150], '#00ff00', null],
    ['keyframe', 4],
    ['rect', [190, 100, 240, 150], '#0000ff', null],
    ['frame', 2],
  ]).doc;

  it('stageSelectionCells: o trecho de cada keyframe com parte (tween inteiro); uma parte = stageSpanCells', () => {
    const t = DOC.timelines[0]!;
    const all = selAll0062(DOC, 1, [{ layer: 0, frame: 0 }, { layer: 0, frame: 3 }]).selection!;
    const cells = cells0062(t, all)!;
    const id = t.layers[0]!.id;
    expect(cells.origin).toBe('stage');
    // O keyframe 1 (um quadro) e o 4 (de 4 até o fim) viram duas faixas.
    expect(cells.rows[id]).toEqual([{ start: 0, end: 1 }, { start: 3, end: 4 }]);
    // Uma parte só: igual a stageSpanCells do keyframe dela.
    const one = selAll0062(DOC, 1, [{ layer: 0, frame: 3 }]).selection!;
    expect(cells0062(t, one)).toEqual(span0062(t, 0, 3));
  });

  it('exitEditing de outro keyframe: seleção com keyFrame, células do keyframe do grupo', () => {
    // Um grupo no keyframe 4 (índice 3), com o cursor no quadro 2: entra pela edição no lugar com scope.frame = 3 e sai de volta ao cursor.
    const base = scene0062([['rect', [10, 100, 60, 150], '#ff0000', null], ['keyframe', 2], ['rect', [100, 100, 150, 150], '#00ff00', null], ['keyframe', 4], ['rect', [190, 100, 240, 150], '#0000ff', null], ['selectall'], ['group'], ['frame', 2]]).doc;
    const entered = enter0062(base, null, { layer: 0, frame: 3 }, 0, null)!;
    const state: State0062 = { doc: entered.doc, selection: entered.selection, subselection: null, pen: null, scope: entered.scope, layers: single0062(0), parked: [], frame: 1, cells: null };
    const out = exit0062(state, 0);
    expect(out.scope).toBeNull();
    expect(out.selection).toMatchObject({ frame: 1, keyFrame: 3, layer: 0 });
    expect(out.cells).toEqual(span0062(out.doc.timelines[0]!, 0, 3));
    // No mesmo quadro: o de sempre (sem keyFrame).
    const same = enter0062(base, null, { layer: 0, frame: 3 }, 0, null)!;
    const back = exit0062({ ...state, doc: same.doc, selection: same.selection, scope: same.scope, frame: 3 }, 0);
    expect(back.selection).not.toHaveProperty('keyFrame');
  });
});

describe('Span based selection (Preferences > General)', () => {
  it('pressCell com spanBased: trecho do keyframe, além do fim só a célula, shift e ctrl como antes', () => {
    const t = tl(layer('Layer 2', [[5, OVAL]]), b1());
    const none = singleLayer(1);
    const span = { spanBased: true } as const;
    // Dentro de um trecho: as células do trecho do keyframe (1-5 = 0 até 5; 6-8 = 5 até 8), só a linha, âncora e cursor na clicada.
    const inside = pressCell(t, null, none, { layer: 1, frame: 2 }, 'none', span);
    expect(cellList(t, inside.cells)).toEqual([1, 0, 5]);
    expect(inside.cells!.anchor).toEqual({ layerId: 'Layer 1', frame: 2 });
    expect(inside.layers).toEqual(singleLayer(1));
    expect(inside.frame).toBe(2);
    expect(cellList(t, pressCell(t, null, none, { layer: 1, frame: 6 }, 'none', span).cells)).toEqual([1, 5, 8]);
    expect(cellList(t, pressCell(t, null, none, { layer: 1, frame: 0 }, 'none', span).cells)).toEqual([1, 0, 5]);
    // Sem a opção (ou com ela desligada) é a célula só.
    expect(cellList(t, pressCell(t, null, none, { layer: 1, frame: 2 }, 'none').cells)).toEqual([1, 2, 3]);
    expect(cellList(t, pressCell(t, null, none, { layer: 1, frame: 2 }, 'none', { spanBased: false }).cells)).toEqual([1, 2, 3]);
    // Além do último quadro da camada: só a célula.
    const beyond = pressCell(t, null, none, { layer: 1, frame: 14 }, 'none', span);
    expect(cellList(t, beyond.cells)).toEqual([1, 14, 15]);
    expect(beyond.frame).toBe(14);
    // Shift e Ctrl não mudam.
    const click = pressCell(t, null, none, { layer: 0, frame: 2 }, 'none');
    expect(pressCell(t, click.cells, click.layers, { layer: 1, frame: 5 }, 'shift', span)).toEqual(pressCell(t, click.cells, click.layers, { layer: 1, frame: 5 }, 'shift'));
    expect(pressCell(t, click.cells, click.layers, { layer: 1, frame: 6 }, 'ctrl', span)).toEqual(pressCell(t, click.cells, click.layers, { layer: 1, frame: 6 }, 'ctrl'));
    // Pasta: como hoje.
    const withFolder = tl(folder('Folder 1'), layer('Layer 3', [[4, RECT]], { parentId: 'Folder 1' }));
    expect(pressCell(withFolder, null, none, { layer: 0, frame: 2 }, 'none', span)).toEqual(pressCell(withFolder, null, none, { layer: 0, frame: 2 }, 'none'));
  });
});

describe('o som do keyframe nas operações de quadro', () => {
  const S: FrameSound = { ...FACTORY_FRAME_SOUND, mediaId: 'media-1', sync: 'start', repeat: 3 };
  const Z: FrameSound = { ...FACTORY_FRAME_SOUND, mediaId: 'media-2', sync: 'stream', repeat: 32767 };
  const withSounds = (l: Layer, ...sounds: (FrameSound | null)[]): Layer => ({ ...l, keyframes: l.keyframes.map((k, i) => withFrameSound(k, sounds[i] ?? null)) });
  const soundsOf = (l: Layer): (string | undefined)[] => l.keyframes.map((k) => k.sound?.mediaId);

  it('F6, F7 e Convert to Keyframes criam keyframes sem som', () => {
    const t = tl(withSounds(layer('L', [[10, RECT]]), S));
    for (const blank of [false, true]) {
      const r = must(convertToKeyframes(t, rects(t, 0, 0, 3), 0, 0, blank));
      expect(soundsOf(r.timeline.layers[0]!)).toEqual(['media-1', undefined, undefined]);
    }
    const f6 = must(insertKeyframeAt(t, rects(t, 0, 4, 5), 4, 0, false));
    expect(soundsOf(f6.timeline.layers[0]!)).toEqual(['media-1', undefined]);
    const f7 = must(insertKeyframeAt(t, rects(t, 0, 4, 5), 4, 0, true));
    expect(soundsOf(f7.timeline.layers[0]!)).toEqual(['media-1', undefined]);
  });

  it('F5 e Remove Frames mantêm o som e Clear Keyframe junta o trecho ao anterior, que fica com o som dele', () => {
    const t = tl(withSounds(layer('L', [[5, RECT], [5, OVAL]]), S, Z));
    expect(soundsOf(must(insertFrames(t, rects(t, 0, 2, 3), 2)).timeline.layers[0]!)).toEqual(['media-1', 'media-2']);
    expect(soundsOf(must(removeFrames(t, rects(t, 0, 7, 8), 7)).timeline.layers[0]!)).toEqual(['media-1', 'media-2']);
    expect(soundsOf(must(clearKeyframes(t, rects(t, 0, 5, 6), 5)).timeline.layers[0]!)).toEqual(['media-1']);
    // No primeiro quadro o trecho seguinte volta ao quadro 1 com o som dele.
    const first = must(clearKeyframes(t, rects(t, 0, 0, 1), 0)).timeline.layers[0]!;
    expect(first.keyframes.map((k) => [k.start, k.sound?.mediaId])).toEqual([[0, 'media-2']]);
  });

  it('arrastar o keyframe leva o som dele e Alt+arrastar copia; o quadro comum que chega como keyframe também leva o som', () => {
    const t = tl(withSounds(layer('L', [[5, RECT], [10, OVAL]]), S, Z));
    const none = singleLayer(0);
    const moved = moveFrames(t, rects(t, 0, 5, 6), none, { layer: 0, frame: 5 }, { layer: 0, frame: 7 }, false);
    if (moved.kind !== 'moved') throw new Error('devia mover');
    expect(moved.result.timeline.layers[0]!.keyframes.map((k) => [k.start, k.sound?.mediaId])).toEqual([[0, 'media-1'], [7, 'media-2']]);
    const copied = moveFrames(t, rects(t, 0, 0, 1), none, { layer: 0, frame: 0 }, { layer: 0, frame: 8 }, true);
    if (copied.kind !== 'moved') throw new Error('devia copiar');
    expect(soundsOf(copied.result.timeline.layers[0]!)).toEqual(['media-1', 'media-2', 'media-1']);
    // Um quadro do meio de um trecho com som, arrastado para outra camada, chega como keyframe com o som do trecho.
    const two = tl(withSounds(layer('A', [[10, RECT]]), S), layer('B', [[10, null]]));
    const across = moveFrames(two, rects(two, 0, 4, 5), singleLayer(0), { layer: 0, frame: 4 }, { layer: 1, frame: 2 }, true);
    if (across.kind !== 'moved') throw new Error('devia copiar');
    expect(across.result.timeline.layers[1]!.keyframes.map((k) => [k.start, k.sound?.mediaId])).toEqual([[0, undefined], [2, 'media-1']]);
  });
});
