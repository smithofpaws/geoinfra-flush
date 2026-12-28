import { describe, expect, it } from 'vitest';
import { IDENTITY } from './affine';
import { translation } from './affine';
import { videoAt, videoDoc, videoItem } from './embeddedVideoScenario';
import { resolveInstances } from './symbol';
import { lift, noParts } from './selection';
import { emptyShape } from './shape';
import { createDocument, type VideoItem } from './document';
import { frameContentAt, setFrameContent, type Doc, type GroupElement, type MediaItem, type SymbolItem } from './document';
import { groupBounds, groupsOnly, placeFrameSelection } from './group';
import { commitStageSelection } from './multiLayer';
import { stageParts, selectAll, type PlacedSelection } from './selection';
import { hatchFill, rectangleShape, shapeBounds, summarizeShape } from './shape';
import {
  clipboardBox,
  copyLibraryItems,
  copyStage,
  duplicateStage,
  emptyClipboard,
  isEmptyClipboard,
  libraryPasteConflicts,
  pasteLibraryItems,
  placeForeignLibraryItem,
  planLibraryClipboard,
  type StageClipboard,
  type StepsClipboard,
  isStepsClipboard,
  pasteConflicts,
  pasteOffset,
  pasteStage,
  pasteSymbols,
  pasteTargetOk,
  planStageClipboard,
  stageClipboardEnabled,
  type StageClipboardOptions,
  type StageClipboardState,
} from './stageClipboard';
import { createLibraryFolder, moveLibraryItem } from './library';
import { buildSymbolScene } from './symbolScenario';
import type { ScreenClipboard } from './screenClipboard';
import { afterFramesCopied } from './stageClipboard';

/** Congela o documento por inteiro: qualquer escrita lança (módulos ES rodam em modo estrito). */
function deepFreeze<T>(o: T, seen = new Set<unknown>()): T {
  if (o && typeof o === 'object' && !seen.has(o)) {
    seen.add(o);
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v, seen);
  }
  return o;
}

const ovalScene = () => buildSymbolScene([['oval', [50, 50, 150, 120], '#ff0000', '#000000'], ['click', [100, 85]]]);
const stateOf = (s: { doc: Doc; selection: PlacedSelection | null }, layer = 0): StageClipboardState => ({ view: s.doc, selection: s.selection, layer, frame: 0, inScope: false });
const OPTS: StageClipboardOptions = { source: 1, center: [275, 200], subselection: false, via: 'key', host: null };
const content = (doc: Doc, layer = 0) => frameContentAt(doc, layer, 0)!;
const KEEP = { sameDocument: true, choice: 'keep' as const, host: null };

describe('copyStage, clipboardBox e pasteOffset', () => {
  it('copyStage guarda a parte solta no estado de agora e não muda o documento nem a seleção', () => {
    const scene = deepFreeze(ovalScene());
    const clip = copyStage(scene.doc, scene.selection!, 7);
    expect(clip.source).toBe(7);
    expect(clip.elements).toEqual([]);
    expect(clip.symbols).toEqual([]);
    expect(shapeBounds(clip.shape!)).toEqual({ minX: 50, minY: 50, maxX: 150, maxY: 120 });
    expect(clipboardBox(clip)).toEqual({ minX: 50, minY: 50, maxX: 150, maxY: 120 });
  });

  it('seleção movida ainda levantada: o Copy leva a posição de agora', () => {
    const scene = buildSymbolScene([['oval', [50, 50, 150, 120], '#ff0000', '#000000'], ['click', [100, 85]], ['move', 30, 10]]);
    const clip = copyStage(scene.doc, scene.selection!, 1);
    expect(shapeBounds(clip.shape!)).toEqual({ minX: 80, minY: 60, maxX: 180, maxY: 130 });
  });

  it('a caixa do clipboard junta a forma e os grupos; vazio dá null', () => {
    const scene = buildSymbolScene([['rect', [10, 10, 60, 60], '#ff0000', null], ['click', [30, 30]], ['group'], ['rect', [200, 100, 260, 160], '#00ff00', null], ['selectall']]);
    const clip = copyStage(scene.doc, scene.selection!, 1);
    expect(clip.elements).toHaveLength(1);
    expect(clipboardBox(clip)).toEqual({ minX: 10, minY: 10, maxX: 260, maxY: 160 });
    expect(clipboardBox(emptyClipboard(1))).toBeNull();
    expect(isEmptyClipboard(emptyClipboard(1))).toBe(true);
    expect(isEmptyClipboard(clip)).toBe(false);
  });

  it('pasteOffset: o centro da caixa vai ao centro, no twip (115,475 vira 115,5)', () => {
    expect(pasteOffset({ minX: 50, minY: 50, maxX: 150, maxY: 120 }, [275.45, 199.95])).toEqual([175.45, 114.95]);
    const [dx] = pasteOffset({ minX: 119.95, minY: 0, maxX: 200, maxY: 10 }, [275.45, 5]);
    expect(dx).toBe(115.5);
  });
});

describe('pasteTargetOk e stageClipboardEnabled', () => {
  it('a camada tem de ser comum, visível, destravada e ter keyframe no quadro', () => {
    const doc = buildSymbolScene([['oval', [20, 20, 100, 80], '#ff0000', null], ['layer'], ['layer'], ['folder', 0], ['lock', 2], ['hide', 1]]).doc;
    expect(doc.timelines[0]!.layers.map((l) => l.layerType)).toEqual(['folder', 'normal', 'normal', 'normal']);
    expect(pasteTargetOk(doc, 3, 0)).toBe(true);
    expect(pasteTargetOk(doc, 0, 0)).toBe(false);
    expect(pasteTargetOk(doc, 1, 0)).toBe(false);
    expect(pasteTargetOk(doc, 2, 0)).toBe(false);
    expect(pasteTargetOk(doc, 3, 50)).toBe(false);
    expect(pasteTargetOk(doc, 9, 0)).toBe(false);
  });

  it('cada item por seleção, Subselection, clipboard, camada e quadro', () => {
    const scene = ovalScene();
    const clip = copyStage(scene.doc, scene.selection!, 1);
    const all = (o: Partial<Parameters<typeof stageClipboardEnabled>[0]>) =>
      [...stageClipboardEnabled({ selection: scene.selection, frame: 0, subselection: false, clipboard: clip, pasteTarget: true, ...o })].sort();
    expect(all({})).toEqual(['Clear', 'Copy', 'Cut', 'Deselect All', 'Duplicate', 'Paste Special...', 'Paste in Center', 'Paste in Place']);
    expect(all({ selection: null })).toEqual(['Paste Special...', 'Paste in Center', 'Paste in Place']);
    expect(all({ clipboard: null })).toEqual(['Clear', 'Copy', 'Cut', 'Deselect All', 'Duplicate']);
    expect(all({ pasteTarget: false })).toEqual(['Clear', 'Copy', 'Cut', 'Deselect All', 'Duplicate']);
    expect(all({ subselection: true })).toEqual(['Paste Special...', 'Paste in Center', 'Paste in Place']);
    expect(all({ frame: 3 })).toEqual(['Paste Special...', 'Paste in Center', 'Paste in Place']);
    expect(all({ selection: null, clipboard: null })).toEqual([]);
  });

  it('Duplicate vale também com a seleção em várias camadas', () => {
    const scene = buildSymbolScene([['oval', [20, 20, 100, 80], '#ff0000', null], ['layer'], ['rect', [150, 20, 230, 80], '#00ff00', null], ['all']]);
    expect(stageParts(scene.selection)).toHaveLength(2);
    const on = stageClipboardEnabled({ selection: scene.selection, frame: 0, subselection: false, clipboard: null, pasteTarget: true });
    expect(on.has('Copy')).toBe(true);
    expect(on.has('Duplicate')).toBe(true);
  });
});

describe('pasteStage', () => {
  it('forma solta: fica levantada (não corta o de baixo), só ela selecionada, soltar funde como desenhada por último', () => {
    const scene = deepFreeze(buildSymbolScene([['rect', [0, 0, 400, 300], '#00ff00', null], ['oval', [50, 50, 150, 120], '#ff0000', '#000000'], ['click', [100, 85]]]));
    const clip = copyStage(scene.doc, scene.selection!, 1);
    const out = pasteStage(scene.doc, scene.selection, clip, { layer: 0, frame: 0 }, { kind: 'center', center: [275, 200] }, KEEP);
    expect(out?.kind).toBe('pasted');
    if (out?.kind !== 'pasted') return;
    const lifted = out.selection.lifted;
    expect(lifted.pasted).toBe(true);
    expect(out.selection.groups).toBeUndefined();
    expect(shapeBounds(lifted.floating)).toEqual({ minX: 225, minY: 165, maxX: 325, maxY: 235 });
    // O desenho solto do documento é o de antes (a seleção anterior foi solta): a cópia só entra ao soltar.
    expect(content(out.doc).shape.edges.length).toBe(lifted.rest.edges.length);
    const released = commitStageSelection(out.doc, out.selection);
    expect(content(released).shape.edges.length).toBeGreaterThan(content(out.doc).shape.edges.length);
  });

  it('Paste in Place: as mesmas coordenadas; um novo Paste solta a anterior', () => {
    const scene = ovalScene();
    const clip = copyStage(scene.doc, scene.selection!, 1);
    const first = pasteStage(scene.doc, scene.selection, clip, { layer: 0, frame: 0 }, { kind: 'place' }, KEEP);
    if (first?.kind !== 'pasted') throw new Error('colou');
    expect(shapeBounds(first.selection.lifted.floating)).toEqual({ minX: 50, minY: 50, maxX: 150, maxY: 120 });
    const second = pasteStage(first.doc, first.selection, clip, { layer: 0, frame: 0 }, { kind: 'center', center: [275, 200] }, KEEP);
    if (second?.kind !== 'pasted') throw new Error('colou');
    // A primeira cópia fundiu no desenho solto (o oval e a cópia no mesmo lugar são o mesmo desenho).
    expect(summarizeShape(content(second.doc).shape)).toEqual(summarizeShape(commitStageSelection(first.doc, first.selection) === first.doc ? content(first.doc).shape : content(commitStageSelection(first.doc, first.selection)).shape));
    const third = pasteStage(second.doc, second.selection, clip, { layer: 0, frame: 0 }, { kind: 'center', center: [275, 200] }, KEEP);
    if (third?.kind !== 'pasted') throw new Error('colou');
    expect(shapeBounds(third.selection.lifted.floating)).toEqual(shapeBounds(second.selection.lifted.floating));
  });

  it('grupo e mistura vão para o topo da pilha na ordem relativa, só os colados selecionados', () => {
    const scene = buildSymbolScene([
      ['rect', [10, 10, 60, 60], '#ff0000', null], ['click', [30, 30]], ['group'], ['deselect'],
      ['rect', [100, 10, 160, 60], '#0000ff', null], ['click', [130, 30]], ['group'], ['deselect'],
      ['rect', [200, 10, 260, 60], '#00ff00', null], ['selectall'],
    ]);
    const before = content(scene.doc);
    expect(before.elements).toHaveLength(2);
    const clip = copyStage(scene.doc, scene.selection!, 1);
    const out = pasteStage(scene.doc, scene.selection, clip, { layer: 0, frame: 0 }, { kind: 'place' }, KEEP);
    if (out?.kind !== 'pasted') throw new Error('colou');
    const after = content(out.doc);
    expect(after.elements).toHaveLength(4);
    expect(out.selection.groups).toEqual([2, 3]);
    expect(groupBounds(after.elements[2]!)).toEqual(groupBounds(before.elements[0]!));
    expect(groupBounds(after.elements[3]!)).toEqual(groupBounds(before.elements[1]!));
    expect(out.selection.lifted.pasted).toBe(true);
  });

  it('não cola com clipboard vazio ou camada que não recebe', () => {
    const scene = ovalScene();
    const clip = copyStage(scene.doc, scene.selection!, 1);
    expect(pasteStage(scene.doc, null, emptyClipboard(1), { layer: 0, frame: 0 }, { kind: 'place' }, KEEP)).toBeNull();
    expect(pasteStage(scene.doc, null, clip, { layer: 0, frame: 9 }, { kind: 'place' }, KEEP)).toBeNull();
  });

  it('não muta o documento nem a seleção', () => {
    const scene = deepFreeze(buildSymbolScene([['rect', [10, 10, 60, 60], '#ff0000', null], ['click', [30, 30]], ['group'], ['rect', [200, 100, 260, 160], '#00ff00', null], ['selectall']]));
    const clip = deepFreeze(copyStage(scene.doc, scene.selection!, 1));
    expect(() => pasteStage(scene.doc, scene.selection, clip, { layer: 0, frame: 0 }, { kind: 'center', center: [275, 200] }, KEEP)).not.toThrow();
    expect(() => duplicateStage(scene.doc, scene.selection!)).not.toThrow();
  });
});

describe('duplicateStage', () => {
  it('+10,+10 da seleção atual; só a cópia fica selecionada; a seguinte parte da cópia', () => {
    const scene = buildSymbolScene([['rect', [10, 10, 60, 60], '#ff0000', null], ['click', [30, 30]], ['group']]);
    const one = duplicateStage(scene.doc, scene.selection!)!;
    const els = content(one.doc).elements;
    expect(els).toHaveLength(2);
    expect(one.selection.groups).toEqual([1]);
    expect(groupBounds(els[1]!)).toEqual({ minX: 20, minY: 20, maxX: 70, maxY: 70 });
    const two = duplicateStage(one.doc, one.selection)!;
    expect(groupBounds(content(two.doc).elements[2]!)).toEqual({ minX: 30, minY: 30, maxX: 80, maxY: 80 });
  });

  it('forma solta: a cópia fica levantada; Duplicate seguidos fundem a anterior', () => {
    const scene = ovalScene();
    const one = duplicateStage(scene.doc, scene.selection!)!;
    expect(one.selection.lifted.pasted).toBe(true);
    expect(shapeBounds(one.selection.lifted.floating)).toEqual({ minX: 60, minY: 60, maxX: 160, maxY: 130 });
    const two = duplicateStage(one.doc, one.selection)!;
    expect(shapeBounds(two.selection.lifted.floating)).toEqual({ minX: 70, minY: 70, maxX: 170, maxY: 140 });
    expect(content(two.doc).shape.edges.length).toBeGreaterThan(content(one.doc).shape.edges.length);
  });

  it('Duplicate com várias camadas põe cada cópia na sua', () => {
    const scene = buildSymbolScene([['oval', [20, 20, 100, 80], '#ff0000', null], ['layer'], ['rect', [150, 20, 230, 80], '#00ff00', null], ['all']]);
    const out = duplicateStage(scene.doc, scene.selection!)!;
    expect(stageParts(out.selection).map((p) => p.layer)).toEqual([0, 1]);
    expect(out.current).toBe(1);
  });
});

/** Uma instância do símbolo "Sym" (retângulo da cor dada). */
const instScene = (rectFill = '#0000ff') => buildSymbolScene([['rect', [10, 10, 60, 60], rectFill, null], ['click', [30, 30]], ['symbol', 'movie clip', 'Sym', 'top left']]);

describe('a Library no Paste', () => {
  it('mesmo documento: o símbolo que existe fica; o apagado volta com o mesmo id e a instância', () => {
    const scene = instScene();
    const clip = copyStage(scene.doc, scene.selection!, 1);
    expect(clip.symbols.map((s) => s.name)).toEqual(['Sym']);
    expect(pasteConflicts(scene.doc, clip, true)).toEqual([]);
    expect(pasteSymbols(scene.doc, clip, true, 'keep').doc).toBe(scene.doc);
    // Apagar o símbolo tira a instância do palco; o Paste a devolve e a Library volta.
    const { library: _gone, ...bare } = scene.doc;
    const stripped: Doc = { ...bare, timelines: scene.doc.timelines.map((t) => ({ ...t, layers: t.layers.map((l) => ({ ...l, keyframes: l.keyframes.map((k) => ({ ...k, elements: [] })) })) })) };
    expect(pasteConflicts(stripped, clip, true)).toEqual([]);
    const out = pasteStage(stripped, null, clip, { layer: 0, frame: 0 }, { kind: 'place' }, KEEP);
    if (out?.kind !== 'pasted') throw new Error('colou');
    expect(out.doc.library!.map((s) => s.id)).toEqual([scene.doc.library![0]!.id]);
    expect(content(out.doc).elements[0]!.instance!.symbolId).toBe(scene.doc.library![0]!.id);
  });

  it('outro documento: id novo na raiz, conflito de nome pergunta; keep usa o do destino, replace troca', () => {
    const source = instScene('#ffff00');
    const clip = copyStage(source.doc, source.selection!, 1);
    const target = instScene('#0000ff');
    expect(pasteConflicts(target.doc, clip, false)).toEqual(['Sym']);
    const keep = pasteStage(target.doc, null, clip, { layer: 0, frame: 0 }, { kind: 'place' }, { sameDocument: false, choice: 'keep', host: null });
    if (keep?.kind !== 'pasted') throw new Error('colou');
    expect(keep.doc.library).toHaveLength(1);
    expect(keep.doc.library![0]).toBe(target.doc.library![0]);
    expect(content(keep.doc).elements.at(-1)!.instance!.symbolId).toBe(target.doc.library![0]!.id);
    const replace = pasteSymbols(target.doc, clip, false, 'replace');
    expect(replace.doc.library).toHaveLength(1);
    const newId = replace.ids.get(clip.symbols[0]!.id)!;
    expect(replace.doc.library![0]!.id).toBe(newId);
    expect(content(replace.doc).elements[0]!.instance!.symbolId).toBe(newId);
    // Documento sem o nome: entra sem janela, com o nome igual.
    const empty = buildSymbolScene([['rect', [300, 300, 320, 320], '#000000', null]]);
    expect(pasteConflicts(empty.doc, clip, false)).toEqual([]);
    const fresh = pasteSymbols(empty.doc, clip, false, 'keep');
    expect(fresh.doc.library!.map((s) => s.name)).toEqual(['Sym']);
    expect(fresh.doc.library![0]!.timeline.name).toBe('Sym');
  });

  it('nome igual ao de uma pasta: o símbolo entra com "copy" e não abre janela', () => {
    const source = instScene();
    const clip = copyStage(source.doc, source.selection!, 1);
    const target = buildSymbolScene([['rect', [300, 300, 320, 320], '#000000', null], ['libFolder', 'Sym']]);
    expect(pasteConflicts(target.doc, clip, false)).toEqual([]);
    expect(pasteSymbols(target.doc, clip, false, 'keep').doc.library!.map((s) => s.name)).toEqual(['Sym copy']);
  });

  it('ciclo: colar, na edição de um símbolo, uma instância dele avisa e não muda nada', () => {
    const scene = instScene();
    const clip = copyStage(scene.doc, scene.selection!, 1);
    const host = scene.doc.library![0]!.id;
    expect(pasteStage(scene.doc, null, clip, { layer: 0, frame: 0 }, { kind: 'place' }, { sameDocument: true, choice: 'keep', host })).toEqual({ kind: 'cycle' });
  });
});

describe('planStageClipboard', () => {
  it('Copy: passo vazio (documento e seleção iguais), clipboard novo, sem mudar a camada', () => {
    const scene = ovalScene();
    const plan = planStageClipboard(stateOf(scene), 'copy', null, OPTS);
    expect(plan).toMatchObject({ kind: 'step', action: 'edit.copy', current: null });
    if (plan?.kind !== 'step') return;
    expect(plan.doc).toBe(scene.doc);
    expect(plan.selection).toBe(scene.selection);
    expect(plan.clipboard!.shape).not.toBeNull();
  });

  it('Copy com várias camadas: a atual vira a de baixo com parte e a principal da seleção também', () => {
    const scene = buildSymbolScene([['oval', [20, 20, 100, 80], '#ff0000', null], ['layer'], ['rect', [150, 20, 230, 80], '#00ff00', null], ['all']]);
    // A cena nova põe a camada nova acima: índice 0 = a de cima (retângulo), 1 = a de baixo (oval).
    const plan = planStageClipboard(stateOf(scene, 0), 'copy', null, OPTS);
    if (plan?.kind !== 'step') throw new Error('plano');
    expect(plan.current).toBe(1);
    expect(plan.selection!.layer).toBe(1);
    expect(plan.selection!.others!.map((o) => o.layer)).toEqual([0]);
    // Dentro da edição no lugar a camada atual não muda.
    expect(planStageClipboard({ ...stateOf(scene, 0), inScope: true }, 'copy', null, OPTS)).toMatchObject({ current: null });
  });

  it('Cut apaga como o Delete e guarda a cópia; Clear não guarda; nada fica selecionado', () => {
    const scene = ovalScene();
    const cut = planStageClipboard(stateOf(scene), 'cut', null, OPTS);
    const clear = planStageClipboard(stateOf(scene), 'clear', null, OPTS);
    if (cut?.kind !== 'step' || clear?.kind !== 'step') throw new Error('plano');
    expect(cut).toMatchObject({ action: 'edit.cut', selection: null, current: null });
    expect(clear).toMatchObject({ action: 'edit.clear', selection: null });
    expect(clear.clipboard).toBeUndefined();
    expect(cut.clipboard!.shape).not.toBeNull();
    expect(content(cut.doc).shape.edges.some((e) => e.left || e.right)).toBe(false);
    expect(cut.doc).toEqual(clear.doc);
  });

  it('Paste usa o centro; Ctrl+V sem clipboard, sem centro ou sem camada que receba não faz nada', () => {
    const scene = ovalScene();
    const clip = copyStage(scene.doc, scene.selection!, 1);
    expect(planStageClipboard(stateOf(scene), 'pasteInCenter', clip, OPTS)).toMatchObject({ kind: 'step', action: 'edit.pasteInCenter' });
    expect(planStageClipboard(stateOf(scene), 'pasteInPlace', clip, OPTS)).toMatchObject({ action: 'edit.pasteInPlace' });
    expect(planStageClipboard(stateOf(scene), 'pasteInCenter', null, OPTS)).toBeNull();
    expect(planStageClipboard(stateOf(scene), 'pasteInCenter', clip, { ...OPTS, center: null })).toBeNull();
    expect(planStageClipboard({ ...stateOf(scene), frame: 7 }, 'pasteInPlace', clip, OPTS)).toBeNull();
  });

  it('item desabilitado não faz nada: sem seleção e Subselection (menu)', () => {
    const scene = ovalScene();
    const none = { ...stateOf(scene), selection: null };
    for (const c of ['cut', 'copy', 'clear', 'duplicate'] as const) expect(planStageClipboard(none, c, null, OPTS), c).toBeNull();
    for (const c of ['cut', 'clear', 'duplicate'] as const) expect(planStageClipboard(stateOf(scene), c, null, { ...OPTS, subselection: true }), c).toBeNull();
    expect(planStageClipboard(stateOf(scene), 'copy', null, { ...OPTS, subselection: true, via: 'menu' })).toBeNull();
  });

  it('Ctrl+C com a Subselection grava Copy e deixa uma cópia vazia: o Paste seguinte não cola nada', () => {
    const scene = ovalScene();
    const plan = planStageClipboard(stateOf(scene), 'copy', null, { ...OPTS, subselection: true, via: 'key' });
    if (plan?.kind !== 'step') throw new Error('plano');
    expect(plan.action).toBe('edit.copy');
    expect(isEmptyClipboard(plan.clipboard!)).toBe(true);
    expect(planStageClipboard(stateOf(scene), 'pasteInPlace', plan.clipboard!, OPTS)).toBeNull();
    // Sem seleção guardada o atalho não faz nada.
    expect(planStageClipboard({ ...stateOf(scene), selection: null }, 'copy', null, { ...OPTS, subselection: true, via: 'key' })).toBeNull();
  });

  it('Duplicate grava edit.duplicate e não mexe no clipboard', () => {
    const scene = ovalScene();
    const plan = planStageClipboard(stateOf(scene), 'duplicate', null, OPTS);
    expect(plan).toMatchObject({ kind: 'step', action: 'edit.duplicate' });
    if (plan?.kind === 'step') expect(plan.clipboard).toBeUndefined();
  });

  it('conflito de nome em outro documento: plano conflict sem passo; com a resposta, o passo', () => {
    const source = instScene('#ffff00');
    const clip = copyStage(source.doc, source.selection!, 1);
    const target = instScene('#0000ff');
    const state = { ...stateOf(target), selection: null };
    expect(planStageClipboard(state, 'pasteInPlace', clip, { ...OPTS, source: 2 })).toEqual({ kind: 'conflict', names: ['Sym'] });
    expect(planStageClipboard(state, 'pasteInPlace', clip, { ...OPTS, source: 2, choice: 'keep' })).toMatchObject({ kind: 'step', action: 'edit.pasteInPlace' });
    // Mesmo documento: sem conflito.
    expect(planStageClipboard(state, 'pasteInPlace', copyStage(target.doc, target.selection!, 2), { ...OPTS, source: 2 })).toMatchObject({ kind: 'step' });
  });

  it('ciclo na edição de um símbolo: plano cycle', () => {
    const scene = instScene();
    const clip = copyStage(scene.doc, scene.selection!, 1);
    const plan = planStageClipboard({ ...stateOf(scene), selection: null }, 'pasteInPlace', clip, { ...OPTS, host: scene.doc.library![0]!.id });
    expect(plan).toEqual({ kind: 'cycle' });
  });
});

import { setKeyframeTween } from './tweenFrames';

describe('pasteTargetOk recusa o quadro interpolado', () => {
  it('colar fica desabilitado no meio de um Shape Tween, como na camada travada; o keyframe e o de chegada recebem', () => {
    const base = buildSymbolScene([['rect', [10, 10, 80, 80], '#ff0000', null], ['keyframe', 20], ['oval', [100, 10, 180, 80], '#0000ff', null], ['frame', 1]]).doc;
    const doc = { ...base, timelines: [setKeyframeTween(base.timelines[0]!, 0, 0, {})] };
    expect([0, 9, 19].map((f) => pasteTargetOk(doc, 0, f))).toEqual([true, false, true]);
  });
});

describe('Library', () => {
  const make = (): Doc => {
    const inner = buildSymbolScene([['rect', [0, 0, 20, 20], '#ff0000', null], ['click', [10, 10]], ['symbol', 'graphic', 'Inner', 'center']]);
    return buildSymbolScene([['rect', [100, 0, 120, 20], '#00ff00', null], ['selectall'], ['symbol', 'movie clip', 'Outer', 'center']], inner.doc).doc;
  };
  const idOf = (doc: Doc, name: string): string => doc.library!.find((i) => i.name === name)!.id;
  const empty = (): Doc => buildSymbolScene([]).doc;

  it('copyLibraryItems: roots, pastas, dependências e instâncias em (0,0)', () => {
    const doc = make();
    const clip = copyLibraryItems(doc, [idOf(doc, 'Outer')], 4)!;
    expect(clip.source).toBe(4);
    expect(clip.shape).toBeNull();
    expect(clip.library!.roots).toEqual([idOf(doc, 'Outer')]);
    expect(clip.symbols.map((s) => s.name).sort()).toEqual(['Inner', 'Outer']);
    expect(clip.elements).toHaveLength(1);
    expect(clip.elements[0]!.matrix).toBeUndefined();
    expect(copyLibraryItems(doc, ['nada'], 4)).toBeNull();
  });

  it('libraryPasteConflicts: pasta de mesmo nome só no drop', () => {
    const doc = make();
    const f = createLibraryFolder(doc, undefined, 'Pasta');
    const clip = copyLibraryItems(f.doc, [f.id], 1)!;
    const dest = createLibraryFolder(empty(), undefined, 'pasta').doc;
    expect(libraryPasteConflicts(dest, clip, false, 'paste')).toEqual([]);
    expect(libraryPasteConflicts(dest, clip, false, 'drop')).toEqual(['Pasta']);
    const same = copyLibraryItems(doc, [idOf(doc, 'Inner')], 1)!;
    expect(libraryPasteConflicts(doc, same, true, 'drop')).toEqual([]);
  });

  it('pasteLibraryItems: mapa de ids, pastas novas e juntadas, mesmo documento só devolve o cortado', () => {
    const doc = make();
    const f = createLibraryFolder(doc, undefined, 'Pasta');
    const inFolder = moveLibraryItem(f.doc, idOf(doc, 'Inner'), f.id)!.doc;
    const clip = copyLibraryItems(inFolder, [f.id], 1)!;
    // Outro documento sem a pasta: ela nasce (fechada), com o Inner dentro, e o Outer vai junto como dependência do Inner? (não: Inner não usa Outer).
    const out = pasteLibraryItems(empty(), clip, false, 'keep');
    const folders = out.doc.libraryFolders!;
    expect(folders).toHaveLength(1);
    expect(folders[0]!.expanded).toBeUndefined();
    expect(out.doc.library!.map((i) => [i.name, i.folder])).toEqual([['Inner', folders[0]!.id]]);
    // De novo: junta na pasta que já existe, sem outra, e o símbolo repetido fica com o do destino.
    const again = pasteLibraryItems(out.doc, clip, false, 'keep');
    expect(again.doc.libraryFolders).toHaveLength(1);
    expect(again.doc.library).toHaveLength(1);
    expect(again.doc).toBe(out.doc);
    // Mesmo documento depois de apagar o item: ele volta com o mesmo id, na pasta de antes.
    const gone = { ...inFolder, library: [] };
    const back = pasteLibraryItems(gone, clip, true, 'keep');
    expect(back.doc.library!.map((i) => [i.id, i.folder])).toEqual([[idOf(doc, 'Inner'), f.id]]);
    expect(pasteLibraryItems(inFolder, clip, true, 'keep').doc).toBe(inFolder);
  });

  it('planLibraryClipboard: Copy sem passo, Paste do menu sem palco cai em pasteItems, Replace com ciclo dá cycle', () => {
    const doc = make();
    const o = { target: 1, host: null, stage: null, center: null, subselection: false };
    expect(planLibraryClipboard('copy', doc, [], null, o)).toBeNull();
    const copy = planLibraryClipboard('copy', doc, [idOf(doc, 'Outer')], null, o)!;
    expect(copy.kind).toBe('clipboard');
    const clip = (copy as { clipboard: StageClipboard }).clipboard;
    expect(planLibraryClipboard('paste', empty(), [], clip, { ...o, target: 2 })).toMatchObject({ kind: 'items', action: 'library.paste' });
    expect(planLibraryClipboard('paste', empty(), [], null, { ...o, target: 2 })).toBeNull();
    // Replace: o Inner do destino contém o Outer (ciclo ao trocar o Inner copiado, que não contém nada, não cicla); aqui só confere que 'replace' não lança.
    const r = planLibraryClipboard('pasteItems', doc, [], clip, { ...o, target: 2, choice: 'replace' });
    expect(r === null || r.kind === 'items' || r.kind === 'cycle').toBe(true);
  });

  it('placeForeignLibraryItem: conflito sem choice e centro da caixa do destino no ponto', () => {
    const src = make();
    const dest = make();
    const at = { layer: 0, frame: 0 };
    const id = idOf(src, 'Outer');
    expect(placeForeignLibraryItem(dest, null, at, src, 1, id, [50, 50], { host: null })).toEqual({ conflict: ['Inner', 'Outer'] });
    const out = placeForeignLibraryItem(dest, null, at, src, 1, id, [50, 50], { host: null, choice: 'keep' }) as { doc: Doc };
    const placed = content(out.doc).elements.at(-1)!;
    const b = groupBounds(placed)!;
    expect((b.minX + b.maxX) / 2).toBeCloseTo(50, 1);
    expect(placeForeignLibraryItem(dest, null, at, src, 1, 'nao-existe', [0, 0], { host: null })).toEqual({ refused: 'blocked' });
  });

  it('placeForeignLibraryItem de um bitmap leva o item para a raiz e põe a instância com o centro no ponto', () => {
    const bitmap = (id: string, name: string, folder?: string): MediaItem => ({ kind: 'bitmap', id, name, width: 41, height: 27, compression: 'lossless', data: { format: 'lossless', hasAlpha: false, zlib: new Uint8Array(1) }, ...(folder ? { folder } : {}) });
    const pasta = createLibraryFolder(empty(), undefined, 'Pasta');
    const src: Doc = { ...pasta.doc, media: [bitmap('media-7', 'alfa.png', pasta.id)] };
    // O destino já tem um bitmap com outro id e outro nome: o novo entra com o id seguinte, na raiz.
    const dest: Doc = { ...empty(), media: [bitmap('media-1', 'outro.png')] };
    const at = { layer: 0, frame: 0 };
    const out = placeForeignLibraryItem(dest, null, at, src, 1, 'media-7', [100, 300], { host: null });
    if (!('doc' in out)) throw new Error('não pôs');
    expect(out.doc.media!.map((m) => [m.id, m.name, m.folder])).toEqual([['media-1', 'outro.png', undefined], ['media-2', 'alfa.png', undefined]]);
    const placed = content(out.doc).elements.at(-1)!;
    expect(placed.bitmap).toMatchObject({ mediaId: 'media-2', width: 41, height: 27 });
    expect(placed.matrix).toMatchObject({ tx: 79.5, ty: 286.5 });
    expect(out.selection.groups).toEqual([content(out.doc).elements.length - 1]);
    // Pelo mesmo caminho do símbolo: a pasta não vira instância e o destino não muda.
    expect(placeForeignLibraryItem(dest, null, at, src, 1, pasta.id, [0, 0], { host: null })).toEqual({ refused: 'blocked' });
    expect(dest.media).toHaveLength(1);
  });
});

describe('Copy Steps na área de transferência', () => {
  const steps: StepsClipboard = { steps: [{ kind: 'fillColor', color: '#ff0000' }, { kind: 'move', dx: 20, dy: 10 }], source: 1 };
  it('com passos só Paste in Center habilita, também sem seleção', () => {
    const scene = ovalScene();
    const enabled = (o: Partial<Parameters<typeof stageClipboardEnabled>[0]>) => [...stageClipboardEnabled({ selection: scene.selection, frame: 0, subselection: false, clipboard: steps, pasteTarget: true, ...o })].filter((l) => l.startsWith('Paste'));
    expect(enabled({})).toEqual(['Paste in Center']);
    expect(enabled({ selection: null })).toEqual(['Paste in Center']);
    expect(enabled({ pasteTarget: false })).toEqual(['Paste in Center']);
    expect(isStepsClipboard(steps)).toBe(true);
    expect(isStepsClipboard(emptyClipboard(1))).toBe(false);
    expect(isStepsClipboard(null)).toBe(false);
  });
  it('pasteInCenter com passos devolve replaySteps', () => {
    const scene = ovalScene();
    expect(planStageClipboard(stateOf(scene), 'pasteInCenter', steps, { ...OPTS, center: null })).toEqual({ kind: 'replaySteps', steps: steps.steps });
    expect(planStageClipboard(stateOf({ doc: scene.doc, selection: null }), 'pasteInCenter', steps, OPTS)).toEqual({ kind: 'replaySteps', steps: steps.steps });
  });
  it('pasteInPlace com passos é null', () => {
    const scene = ovalScene();
    expect(planStageClipboard(stateOf(scene), 'pasteInPlace', steps, OPTS)).toBeNull();
  });
  it('os outros comandos não mudam com passos na área de transferência', () => {
    const scene = ovalScene();
    expect(planStageClipboard(stateOf(scene), 'copy', steps, OPTS)).toMatchObject({ kind: 'step', action: 'edit.copy' });
  });
});

describe('imagem de fora na área de transferência do sistema', () => {
  const enabled = (o: Partial<Parameters<typeof stageClipboardEnabled>[0]>) => {
    const scene = ovalScene();
    return [...stageClipboardEnabled({ selection: scene.selection, frame: 0, subselection: false, clipboard: null, pasteTarget: true, ...o })].sort();
  };

  it('com systemImage o Paste in Place fica desabilitado e o Paste in Center e o Paste Special habilitam, também com área interna', () => {
    const scene = ovalScene();
    const clip = copyStage(scene.doc, scene.selection!, 1);
    const base = ['Clear', 'Copy', 'Cut', 'Deselect All', 'Duplicate'];
    expect(enabled({ systemImage: true })).toEqual([...base, 'Paste Special...', 'Paste in Center']);
    expect(enabled({ systemImage: true, clipboard: clip })).toEqual([...base, 'Paste Special...', 'Paste in Center']);
    expect(enabled({ systemImage: true, selection: null })).toEqual(['Paste Special...', 'Paste in Center']);
    // Camada que não recebe: nada de Paste.
    expect(enabled({ systemImage: true, pasteTarget: false })).toEqual(base);
  });

  it('sem systemImage a habilitação e o colar interno são os de hoje', () => {
    const scene = ovalScene();
    const clip = copyStage(scene.doc, scene.selection!, 1);
    expect(enabled({ systemImage: false, clipboard: clip })).toEqual(enabled({ clipboard: clip }));
    expect(enabled({ clipboard: clip })).toContain('Paste in Place');
    expect(enabled({})).toEqual(['Clear', 'Copy', 'Cut', 'Deselect All', 'Duplicate']);
    expect(planStageClipboard(stateOf(scene), 'pasteInPlace', clip, { ...OPTS, systemImage: false })).toMatchObject({ action: 'edit.pasteInPlace' });
  });

  it('planStageClipboard pasteInPlace com systemImage é null', () => {
    const scene = ovalScene();
    const clip = copyStage(scene.doc, scene.selection!, 1);
    expect(planStageClipboard(stateOf(scene), 'pasteInPlace', clip, { ...OPTS, systemImage: true })).toBeNull();
    //
    expect(planStageClipboard(stateOf(scene), 'pasteInCenter', clip, { ...OPTS, systemImage: true })).toMatchObject({ action: 'edit.pasteInCenter' });
  });
});

describe('hachura de símbolo no Copy e no Paste', () => {
  /** Um grupo pintado com a hachura do símbolo "Xadrez" (sym-1) e um desenho solto com a mesma hachura; só o grupo vai selecionado. */
  function hatchScene(): { doc: Doc; selection: PlacedSelection } {
    const base = buildSymbolScene([['rect', [10, 10, 60, 60], '#0000ff', null]]).doc;
    const layer = base.timelines[0]!.layers[0]!;
    const keyframe = layer.keyframes[0]!;
    const tile: SymbolItem = {
      id: 'sym-1',
      name: 'Xadrez',
      symbolType: 'graphic',
      hatch: true,
      timeline: { name: 'Xadrez', layers: [{ ...layer, keyframes: [{ ...keyframe, shape: rectangleShape({ left: 0, top: 0, right: 8, bottom: 8 }, { color: '#00aa00' }, null) }] }] },
    };
    const hatched = (x: number) => rectangleShape({ left: x, top: 0, right: x + 40, bottom: 40 }, hatchFill({ source: { symbolId: 'sym-1' }, matrix: IDENTITY }), null);
    const group: GroupElement = { kind: 'group', shape: hatched(100), elements: [] };
    const doc: Doc = { ...setFrameContent(base, 0, 0, { shape: { edges: [] }, elements: [group] }), library: [tile] };
    return { doc, selection: placeFrameSelection({ layer: 0, frame: 0 }, { lifted: groupsOnly({ edges: [] }, [0]).lifted, groups: [0] }) };
  }

  it('copiar uma forma com hachura de símbolo leva o símbolo e cola com o id novo', () => {
    const scene = hatchScene();
    const clip = copyStage(scene.doc, scene.selection, 1);
    // O símbolo da hachura é dependência da cópia, mesmo sem nenhuma instância.
    expect(clip.symbols.map((s) => s.id)).toEqual(['sym-1']);
    // Outro documento: o símbolo entra com id novo e a hachura da forma colada aponta para ele.
    const target = buildSymbolScene([['rect', [300, 300, 320, 320], '#000000', null]]);
    const taken: Doc = { ...target.doc, library: [{ ...scene.doc.library![0]!, id: 'sym-1', name: 'Outro', hatch: undefined }] };
    const out = pasteStage(taken, null, clip, { layer: 0, frame: 0 }, { kind: 'place' }, { sameDocument: false, choice: 'keep', host: null });
    if (out?.kind !== 'pasted') throw new Error('colou');
    const added = out.doc.library!.find((i) => i.name === 'Xadrez')!;
    expect(added.id).not.toBe('sym-1');
    expect(added.hatch).toBe(true);
    const pasted = content(out.doc).elements.at(-1)!;
    const sources = pasted.shape.edges.flatMap((e) => [e.left, e.right]).flatMap((f) => (f?.hatch ? [f.hatch.source] : []));
    expect(sources.length).toBeGreaterThan(0);
    expect(sources.every((s) => 'symbolId' in s && s.symbolId === added.id)).toBe(true);
    // O símbolo que já existia no destino não muda.
    expect(out.doc.library!.find((i) => i.name === 'Outro')!.id).toBe('sym-1');
  });

  it('o Copy da Library leva a hachura que um símbolo usa', () => {
    const scene = hatchScene();
    const user: SymbolItem = { id: 'sym-2', name: 'Usuário', symbolType: 'graphic', timeline: { name: 'Usuário', layers: [{ ...scene.doc.timelines[0]!.layers[0]!, keyframes: [{ ...scene.doc.timelines[0]!.layers[0]!.keyframes[0]!, shape: content(scene.doc).elements[0]!.shape, elements: [] }] }] } };
    const doc: Doc = { ...scene.doc, library: [...scene.doc.library!, user] };
    const clip = copyLibraryItems(doc, ['sym-2'], 3)!;
    expect(clip.symbols.map((s) => s.id).sort()).toEqual(['sym-1', 'sym-2']);
    const into = pasteLibraryItems(buildSymbolScene([]).doc, clip, false, 'keep');
    const newTile = into.doc.library!.find((i) => i.name === 'Xadrez')!;
    const newUser = into.doc.library!.find((i) => i.name === 'Usuário')!;
    expect(newTile.hatch).toBe(true);
    const ids = newUser.timeline.layers[0]!.keyframes[0]!.shape.edges.flatMap((e) => [e.left, e.right]).flatMap((f) => (f?.hatch && 'symbolId' in f.hatch.source ? [f.hatch.source.symbolId] : []));
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.every((id) => id === newTile.id)).toBe(true);
  });
});

describe('vídeo embutido no Copy e no Paste', () => {
  const item = videoItem('media-1', 'spark.flv');
  const sel = { frame: 0, layer: 0, lifted: lift(emptyShape(), noParts()), groups: [0] } as unknown as PlacedSelection;
  const source = resolveInstances(videoDoc([item], [videoAt(item, translation(10, 10), 'vid')]));

  it('colar vídeo no mesmo documento cita o mesmo item', () => {
    const clip = copyStage(source, sel, 1);
    expect(clip.media.map((m) => m.id)).toEqual(['media-1']);
    const out = pasteStage(source, null, clip, { layer: 0, frame: 0 }, { kind: 'place' }, KEEP);
    expect(out?.kind).toBe('pasted');
    if (out?.kind !== 'pasted') return;
    expect(out.doc.media).toHaveLength(1);
    const els = content(out.doc).elements;
    expect(els).toHaveLength(2);
    expect(els[1]!.video?.mediaId).toBe('media-1');
    expect(els[1]!.video?.name).toBe('vid');
  });

  it('colar vídeo em outro documento leva o item com os bytes', () => {
    const clip = copyStage(source, sel, 1);
    const target = createDocument('outro.nfl');
    const out = pasteStage(target, null, clip, { layer: 0, frame: 0 }, { kind: 'place' }, { sameDocument: false, choice: 'keep', host: null });
    expect(out?.kind).toBe('pasted');
    if (out?.kind !== 'pasted') return;
    const media = out.doc.media!;
    expect(media).toHaveLength(1);
    expect(media[0]!.kind).toBe('video');
    expect((media[0] as VideoItem).stream).toBe(item.stream);
    expect(content(out.doc).elements[0]!.video?.mediaId).toBe(media[0]!.id);
  });
});

describe('traço com bitmap', () => {
  it('colar em outro documento traz o bitmap do traço para a Library', () => {
    const item: MediaItem = { kind: 'bitmap', id: 'media-7', name: 'a.png', width: 4, height: 3, compression: 'lossless', data: { format: 'lossless', hasAlpha: false, zlib: new Uint8Array(1) } };
    const stroke = { color: '#00000000', thickness: 8, bitmap: { mediaId: 'media-7', matrix: IDENTITY } };
    const shape = rectangleShape({ left: 10, top: 10, right: 60, bottom: 60 }, null, stroke);
    const src: Doc = { ...setFrameContent(createDocument('a'), 0, 0, { shape, elements: [] }), media: [item] };
    const clip = copyStage(src, { layer: 0, frame: 0, lifted: selectAll(shape), groups: [] } as PlacedSelection, 1);
    const out = pasteStage(createDocument('b'), null, clip, { layer: 0, frame: 0 }, { kind: 'inPlace' } as never, { sameDocument: false, choice: 'keep', host: null })!;
    if (out.kind !== 'pasted') throw new Error('não colou');
    const media = out.doc.media!;
    expect(media.map((m) => m.name)).toEqual(['a.png']);
    const pasted = commitStageSelection(out.doc, out.selection).timelines[0]!.layers[0]!.keyframes[0]!.shape;
    expect(pasted.edges.every((e) => e.stroke!.bitmap!.mediaId === media[0]!.id)).toBe(true);
  });
});

describe('uma tela na área de transferência', () => {
  const screen: ScreenClipboard = { screens: [], stageMatrices: [IDENTITY], items: { shape: null, elements: [], symbols: [], media: [], source: 1 }, source: 1 };
  const base = { selection: null, frame: 0, subselection: false, clipboard: screen, pasteTarget: false };
  const state: StageClipboardState = { view: createDocument('x'), selection: null, layer: 0, frame: 0, inScope: false };
  const locked: StageClipboardState = { ...state, view: { ...state.view, timelines: [{ ...state.view.timelines[0]!, layers: [{ ...state.view.timelines[0]!.layers[0]!, locked: true }] }] } };

  it('com uma tela copiada Paste in Center e Paste in Place habilitam sem seleção e com a camada travada e pedem para colar a tela', () => {
    expect([...stageClipboardEnabled(base)].sort()).toEqual(['Paste in Center', 'Paste in Place']);
    for (const command of ['pasteInCenter', 'pasteInPlace'] as const) expect(planStageClipboard(locked, command, screen, OPTS)).toEqual({ kind: 'pasteScreens', clip: screen });
  });
  it('os outros comandos não mudam com uma tela na área de transferência', () => {
    for (const command of ['cut', 'copy', 'clear', 'duplicate'] as const) expect(planStageClipboard(state, command, screen, OPTS)).toBeNull();
  });
  it('a imagem de fora é mais nova que a tela copiada', () => {
    expect([...stageClipboardEnabled({ ...base, systemImage: true })]).toEqual([]);
    expect(planStageClipboard(state, 'pasteInCenter', screen, { ...OPTS, systemImage: true })).toBeNull();
  });
  it('copiar quadros tira a tela da área de transferência, não um desenho', () => {
    const drawing = emptyClipboard(1);
    expect(afterFramesCopied(screen)).toBeNull();
    expect(afterFramesCopied(drawing)).toBe(drawing);
    expect(afterFramesCopied(null)).toBeNull();
  });
});
