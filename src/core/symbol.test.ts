import { describe, expect, it } from 'vitest';
import { translation } from './affine';
import { videoElement } from './embeddedVideo';
import { videoAt, videoDoc, videoItem } from './embeddedVideoScenario';
import { blankKeyframe, createLayer, frameContentAt, setFrameContent, type Doc, type FrameContent, type FrameElement, type Layer, type SymbolItem } from './document';
import { eraseContent, highlightColor, paintContent, propertiesPanel, propertiesTarget, stagePropertiesTarget } from './drawingObject';
import { editMenuTarget, enterGroup, focusDocument, unfocusDocument, type EditScope } from './editInPlace';
import { arrangeSelection, lockFrameSelection } from './arrange';
import { breakApartSelection, groupBounds, groupsOnly, isInstance, moveFrameSelection, moveSelectionTo, placeFrameSelection, selectionBox, translateGroup, ungroupEnabled } from './group';
import type { Point } from './geometry';
import type { Quad } from './selection';
import { removeTransformOnFrame, resizeSelectionTo, resetElementPivot, transformFrameSelectionBy } from './groupTransform';
import { repaintFrameSelection } from './repaint';
import { rotateAbout } from './affine';
import { adjustFrameSelection } from './smoothStraighten';
import {
  centerPivot,
  checkSymbolName,
  compareLibraryNames,
  convertEnabled,
  convertToSymbol,
  deleteSymbol,
  findSymbol,
  instanceContentOf,
  instanceMarks,
  libraryCountText,
  libraryOf,
  libraryPreviewFit,
  librarySelectionAfter,
  registrationPoint,
  renameSymbol,
  resolveInstances,
  selectionAfterSymbolDelete,
  sortedLibrary,
  suggestedSymbolName,
  symbolContent,
  type ConvertOptions,
} from './symbol';
import { rectangleShape, emptyShape } from './shape';
import { libraryInstanceElement } from './symbolEdit';
import { buildSymbolScene } from './symbolScenario';

const item = (id: string, name: string): SymbolItem => ({ id, name, symbolType: 'graphic', timeline: { name, layers: [] } });
const OPTS: ConvertOptions = { name: 'Symbol 1', type: 'graphic', registration: 'tl' };

/** Um oval selecionado e convertido; devolve o documento, a seleção depois e o conteúdo da camada. */
function converted(registration: ConvertOptions['registration'] = 'tl', rest: unknown[][] = []) {
  const scene = buildSymbolScene([['oval', [150, 100, 350, 250], '#ff0000', '#000000'], ['all'], ['symbol', 'graphic', 'Symbol 1', registration === 'c' ? 'center' : 'top left'], ...rest]);
  const content = frameContentAt(scene.doc, 0, 0)!;
  return { scene, content, instance: content.elements[0]!, sel: groupsOnly(content.shape, [0]) };
}

describe('nomes, habilitação e histórico', () => {
  it('suggestedSymbolName: menor Symbol N livre, sem diferenciar maiúsculas', () => {
    expect(suggestedSymbolName([])).toBe('Symbol 1');
    expect(suggestedSymbolName([item('a', 'Symbol 1'), item('b', 'Symbol 3')])).toBe('Symbol 2');
    expect(suggestedSymbolName([item('a', 'symbol 1')])).toBe('Symbol 2');
    expect(suggestedSymbolName([item('a', 'Bola')])).toBe('Symbol 1');
  });

  it('checkSymbolName: vazio, repetido (sem maiúsculas, menos o próprio) e só espaços', () => {
    const lib = [item('a', 'Bola'), item('b', 'Symbol 2')];
    expect(checkSymbolName(lib, '')).toBe('empty');
    expect(checkSymbolName(lib, 'bola')).toBe('taken');
    expect(checkSymbolName(lib, 'BOLA', 'a')).toBe('ok');
    expect(checkSymbolName(lib, 'Bola 2')).toBe('ok');
    expect(checkSymbolName(lib, '   ')).toBe('ok');
  });

  it('convertEnabled: sem seleção, outro quadro, parte solta, elemento, várias camadas', () => {
    expect(convertEnabled(null, 0)).toBe(false);
    const oval = buildSymbolScene([['oval', [150, 100, 350, 250], '#ff0000', '#000000'], ['all']]);
    expect(convertEnabled(oval.selection, 0)).toBe(true);
    expect(convertEnabled(oval.selection, 1)).toBe(false);
    const layers = buildSymbolScene([['oval', [50, 50, 200, 150], '#ff0000', '#000000'], ['layer'], ['rect', [150, 100, 350, 250], '#0000ff', '#000000'], ['all']]);
    expect(convertEnabled(layers.selection, 0)).toBe(true);
    const group = buildSymbolScene([['rect', [100, 100, 300, 200], '#ff0000', '#000000'], ['all'], ['group']]);
    expect(convertEnabled(group.selection, 0)).toBe(true);
  });

  it('o resultado da conversão põe a instância no topo da pilha e deixa o que não estava selecionado', () => {
    const scene = buildSymbolScene([
      ['rect', [150, 100, 300, 200], '#0000ff', null],
      ['click', [290, 190]],
      ['group'],
      ['deselect'],
      ['oval', [50, 50, 200, 150], '#ff0000', null],
      ['click', [60, 100]],
      ['symbol', 'graphic', '', 'top left'],
    ]);
    const content = frameContentAt(scene.doc, 0, 0)!;
    expect(content.elements.map(isInstance)).toEqual([false, true]);
  });
});

describe('registro e conversão', () => {
  it('registrationPoint e centerPivot: meio twip truncado para o zero e centro para baixo', () => {
    const box = { minX: 150, minY: 100, maxX: 350.15, maxY: 250.15 };
    expect(registrationPoint(box, 'tl')).toEqual([150, 100]);
    expect(registrationPoint(box, 'br')).toEqual([350.15, 250.15]);
    // 150 + 350,15 = 500,15 px = 10003 twips: metade 5001,5 → 5001 twips = 250,05.
    expect(registrationPoint(box, 'c')).toEqual([250.05, 175.05]);
    expect(registrationPoint(box, 'tr')).toEqual([350.15, 100]);
    expect(registrationPoint(box, 't')).toEqual([250.05, 100]);
    expect(centerPivot(box)).toEqual([250.05, 175.05]);
    // Caixa toda negativa: −2000,5 twips. O registro trunca para o zero, o ponto arredonda para baixo.
    const neg = { minX: -150.05, minY: -80.05, maxX: -50, maxY: -30 };
    expect(registrationPoint(neg, 'c')).toEqual([-100.025 + 0.025, -55.025 + 0.025].map((v) => Math.round(v * 20) / 20));
    expect(centerPivot(neg)[0]).toBe(-100.05);
    expect(registrationPoint({ minX: -50.05, minY: 10, maxX: 50, maxY: 30.05 }, 't')[0]).toBe(0);
    expect(centerPivot({ minX: -50.05, minY: 10, maxX: 50, maxY: 30.05 })[0]).toBe(-0.05);
  });

  it('convertToSymbol não muta o documento nem a seleção recebidos', () => {
    const scene = buildSymbolScene([['oval', [150, 100, 350, 250], '#ff0000', '#000000'], ['all']]);
    const before = JSON.stringify(scene.doc);
    const selectionBefore = scene.selection;
    const result = convertToSymbol(scene.doc, scene.selection!, OPTS)!;
    expect(JSON.stringify(scene.doc)).toBe(before);
    expect(scene.selection).toBe(selectionBefore);
    expect(result.doc).not.toBe(scene.doc);
    expect(result.doc.library).toHaveLength(1);
    const instance = frameContentAt(result.doc, 0, 0)!.elements[0]!;
    expect(instance.instance).toEqual({ symbolId: result.symbolId, type: 'graphic' });
    expect(instance.matrix).toEqual(translation(150, 100));
    expect(instance.pivot).toEqual([100, 75]);
    expect(instance.shape).toBe(symbolContent(result.doc.library![0]!).shape);
    expect(result.selection.groups).toEqual([0]);
    expect(convertToSymbol(scene.doc, { ...scene.selection!, frame: 3 }, OPTS)).toBeNull();
  });
});

describe('a instância no palco', () => {
  it('a instância só muda de matriz: translateGroup, moveFrameSelection, transformFrameSelectionBy, resize, Remove Transform, repintar, Smooth, Combine, Paint Bucket e Eraser não tocam o conteúdo', () => {
    const { content, instance, sel } = converted('tl');
    const original = instance.shape;
    const originalElements = instance.elements;
    const keeps = (e: FrameElement | undefined) => {
      expect(e && isInstance(e)).toBe(true);
      expect(e!.shape).toBe(original);
      expect(e!.elements).toBe(originalElements);
    };
    keeps(translateGroup(instance, 10, 5));
    keeps(translateGroup({ ...instance, matrix: undefined } as unknown as FrameElement, 10, 5));
    keeps(moveFrameSelection(content, sel, 7, 3).content.elements[0]);
    keeps(transformFrameSelectionBy(content, sel, rotateAbout([250, 175], 30)).content.elements[0]);
    keeps(resizeSelectionTo(content, sel, 'w', 100, false)!.content.elements[0]);
    keeps(removeTransformOnFrame(content, sel)!.content.elements[0]);
    keeps(arrangeSelection({ shape: content.shape, elements: [instance, instance] }, sel, 'front')?.content.elements[0] ?? instance);
    keeps(lockFrameSelection(content, sel)!.content.elements[0]);
    // Repintar, Smooth e Combine só agem em forma solta e Drawing Object.
    const painted = repaintFrameSelection(content, sel, { kind: 'fillColor', color: '#00ff00' });
    keeps((painted?.content ?? content).elements[0]);
    keeps((adjustFrameSelection(content, sel, 'smooth', 1)?.content ?? content).elements[0]);
    // Paint Bucket e Eraser sobre a instância não mudam nada nela.
    const bucket = paintContent(content, [200, 175], 3, () => ({ edges: [] }));
    expect(bucket.kind).toBe('blocked');
    const erased = eraseContent(content, null, [[200, 175], [300, 175]], { mode: 'normal', tip: { size: 5, shape: 'round' } } as never, 1);
    keeps((erased?.content ?? content).elements[0]);
  });

  it('enterGroup e editMenuTarget não entram numa instância', () => {
    const { content, sel } = converted('tl');
    expect(enterGroup(content, [], 0, null)).toBeNull();
    expect(editMenuTarget(content, sel, 'editSelected')).toBeNull();
    expect(editMenuTarget(content, sel, 'editInPlace')).toBeNull();
  });

  it('ungroupEnabled desabilita com instância selecionada', () => {
    const { content, sel } = converted('tl');
    expect(ungroupEnabled(content, sel)).toBe(false);
    expect(ungroupEnabled(content, null)).toBe(false);
    const grouped = buildSymbolScene([['rect', [100, 100, 300, 200], '#ff0000', '#000000'], ['all'], ['group']]);
    const gc = frameContentAt(grouped.doc, 0, 0)!;
    expect(ungroupEnabled(gc, groupsOnly(gc.shape, [0]))).toBe(true);
    // Instância junto com grupo: desabilitado (não conferido,.
    expect(ungroupEnabled({ shape: gc.shape, elements: [gc.elements[0]!, converted().instance] }, { lifted: groupsOnly(gc.shape, [0, 1]).lifted, groups: [0, 1] })).toBe(false);
  });

  it('Break Apart de uma instância devolve o conteúdo ao palco e o símbolo continua na Library', () => {
    const { scene, content, sel } = converted('tl');
    const edit = breakApartSelection(content, sel)!;
    expect(edit.content.elements).toHaveLength(0);
    expect(edit.content.shape.edges.length).toBeGreaterThan(0);
    expect(scene.doc.library).toHaveLength(1);
  });

  it('instanceMarks: quadrilátero, cruz e círculo de uma instância girada', () => {
    const { instance, content, sel } = converted('c');
    const plain = instanceMarks(instance)!;
    expect(plain.registration).toEqual([250, 175]);
    expect(plain.pivot).toEqual([250, 175]);
    expect(plain.quad[0]).toEqual([150, 100]);
    expect(plain.quad[2]).toEqual([350, 250]);
    const rotated = transformFrameSelectionBy(content, sel, rotateAbout([250, 175], 90)).content.elements[0]!;
    const marks = instanceMarks(rotated)!;
    expect(marks.registration[0]).toBeCloseTo(250, 6);
    expect(marks.quad[0][0]).toBeCloseTo(325, 6);
    expect(marks.quad[0][1]).toBeCloseTo(75, 6);
    expect(highlightColor(instance)).toBe('#00a8ff');
  });

  it('a caixa da instância girada é a dos quatro cantos da caixa do símbolo (248,2 × 229,9)', () => {
    const { instance, content, sel } = converted('c');
    expect(groupBounds(instance)).toEqual({ minX: 150, minY: 100, maxX: 350, maxY: 250 });
    const rotated = transformFrameSelectionBy(content, sel, rotateAbout([250, 175], 30)).content.elements[0]!;
    const box = groupBounds(rotated)!;
    expect(box.maxX - box.minX).toBeCloseTo(248.2, 1);
    expect(box.maxY - box.minY).toBeCloseTo(229.9, 1);
    expect(selectionBox({ shape: content.shape, elements: [rotated] }, groupsOnly(content.shape, [0]))).toEqual(box);
  });

  it('X/Y de uma instância sozinha são o registro e W/H deixam a translação parada; o duplo clique no ponto o leva ao registro', () => {
    const { content, sel } = converted('c');
    const moved = moveSelectionTo(content, sel, 50, 60)!;
    expect(moved.content.elements[0]!.matrix).toMatchObject({ tx: 50, ty: 60 });
    const wide = resizeSelectionTo(content, sel, 'w', 100, false)!;
    const m = wide.content.elements[0]!.matrix!;
    expect(m.tx).toBe(250);
    expect(m.ty).toBe(175);
    expect(m.a).toBeCloseTo(0.5, 4);
    // Registro no centro: o ponto já está nele (sem passo). Registro no canto: o ponto estava no centro e volta ao registro.
    expect(resetElementPivot(content, sel)).toBeNull();
    const { content: tl, sel: tlSel } = converted('tl');
    const pivoted = resetElementPivot(tl, tlSel)!;
    expect(pivoted.content.elements[0]!.pivot).toEqual([0, 0]);
    expect(resetElementPivot(pivoted.content, pivoted.selection!)).toBeNull();
  });
});

describe('Library', () => {
  it('compareLibraryNames e sortedLibrary: decrescente, sem maiúsculas, sem ordem numérica', () => {
    const names = ['Zeta', 'Symbol 2', 'Symbol 10', 'Symbol 1', 'bola', 'Bola 2', 'apple', '9 b', '_x'];
    const crescent = [...names].sort(compareLibraryNames);
    expect(crescent).toEqual(['_x', '9 b', 'apple', 'bola', 'Bola 2', 'Symbol 1', 'Symbol 10', 'Symbol 2', 'Zeta']);
    expect(sortedLibrary(names.map((n, i) => item(`i${i}`, n))).map((i) => i.name)).toEqual([...crescent].reverse());
    expect(compareLibraryNames('A', 'a')).toBe(0);
  });

  it('libraryCountText', () => {
    expect([0, 1, 2, 12].map(libraryCountText)).toEqual(['Empty library', '1 item', '2 items', '12 items']);
  });

  it('deleteSymbol tira as instâncias do palco, dos grupos, das camadas travadas e dos outros símbolos', () => {
    // Inner dentro de Outer; uma instância de Inner num grupo, outra numa camada travada.
    const inner = buildSymbolScene([['oval', [150, 100, 350, 250], '#ff0000', '#000000'], ['all'], ['symbol', 'graphic', 'Inner', 'top left'], ['deselect'],
      ['rect', [10, 10, 60, 60], '#0000ff', '#000000'], ['click', [30, 30]], ['all'], ['symbol', 'graphic', 'Outer', 'top left']]);
    expect(inner.doc.library).toHaveLength(2);
    const innerId = inner.doc.library![0]!.id;
    const outerId = inner.doc.library![1]!.id;
    // Outer contém o rect e a instância de Inner (Ctrl+A pegou os dois).
    expect(symbolContent(findSymbol(inner.doc, outerId)!).elements.some((e) => e.instance?.symbolId === innerId)).toBe(true);
    const after = deleteSymbol(inner.doc, innerId);
    expect(libraryOf(after).map((i) => i.id)).toEqual([outerId]);
    expect(symbolContent(findSymbol(after, outerId)!).elements.some((e) => e.instance?.symbolId === innerId)).toBe(false);
    // A instância de Outer no palco tem o conteúdo novo (o mesmo objeto do símbolo) e o registro fica.
    const outerInstance = frameContentAt(after, 0, 0)!.elements[0]!;
    expect(outerInstance.shape).toBe(symbolContent(findSymbol(after, outerId)!).shape);
    expect(outerInstance.elements).toBe(symbolContent(findSymbol(after, outerId)!).elements);
    // Apagar o último tira a chave; id inexistente devolve o mesmo documento.
    const empty = deleteSymbol(after, outerId);
    expect('library' in empty).toBe(false);
    expect(frameContentAt(empty, 0, 0)!.elements).toHaveLength(0);
    expect(deleteSymbol(after, 'nada')).toBe(after);
    // Camada travada e grupo: a instância sai também (a trava não protege).
    const locked = buildSymbolScene([['oval', [150, 100, 350, 250], '#ff0000', '#000000'], ['all'], ['symbol', 'graphic', 'A', 'top left'], ['deselect'], ['lock', 0]]);
    const cleared = deleteSymbol(locked.doc, locked.doc.library![0]!.id);
    expect(frameContentAt(cleared, 0, 0)!.elements).toHaveLength(0);
    const grouped = buildSymbolScene([['oval', [150, 100, 350, 250], '#ff0000', '#000000'], ['all'], ['symbol', 'graphic', 'A', 'top left'], ['group']]);
    const inGroup = deleteSymbol(grouped.doc, grouped.doc.library![0]!.id);
    expect(frameContentAt(inGroup, 0, 0)!.elements).toHaveLength(0);
  });

  it('selectionAfterSymbolDelete: a seleção do palco fica, sem os elementos que saem e com os índices novos', () => {
    // A (oval) e B (retângulo) convertidos, um grupo com uma instância de A, e o oval cinza solto por cima de tudo.
    const scene = buildSymbolScene([
      ['oval', [10, 10, 60, 60], '#ff0000', '#000000'], ['all'], ['symbol', 'graphic', 'A', 'top left'], ['deselect'],
      ['rect', [100, 10, 160, 60], '#0000ff', '#000000'], ['click', [130, 30]], ['symbol', 'graphic', 'B', 'top left'], ['deselect'],
      ['click', [30, 30]], ['group'], ['deselect'],
      ['oval', [300, 250, 400, 330], '#999999', '#000000'], ['click', [350, 290]],
    ]);
    const [a, b] = libraryOf(scene.doc).map((i) => i.id) as [string, string];
    const content = frameContentAt(scene.doc, 0, 0)!;
    // Pilha: B (instância), o grupo com a instância de A.
    expect(content.elements.map((e) => e.instance?.symbolId ?? 'grupo')).toEqual([b, 'grupo']);
    // O oval solto selecionado continua selecionado, o mesmo objeto levantado.
    const loose = selectionAfterSymbolDelete(scene.doc, scene.selection, a)!;
    expect(loose.lifted).toBe(scene.selection!.lifted);
    expect(loose.groups ?? []).toEqual([]);
    // Tudo selecionado: o grupo que só tinha a instância de A sai com ela; B fica no índice 0.
    const all = { ...scene.selection!, groups: [0, 1] };
    expect(selectionAfterSymbolDelete(scene.doc, all, a)!.groups).toEqual([0]);
    // Apagar B: o grupo desce para o índice 0.
    expect(selectionAfterSymbolDelete(scene.doc, all, b)!.groups).toEqual([0]);
    // Só a instância que sai selecionada: nada sobra.
    const onlyB = placeFrameSelection({ layer: 0, frame: 0 }, groupsOnly(content.shape, [0]));
    expect(selectionAfterSymbolDelete(scene.doc, onlyB, b)).toBeNull();
    // A caixa e o ponto de uma seleção múltipla da Free Transform caem quando um elemento sai; ficam quando nenhum sai.
    const boxed = { ...all, box: [[0, 0], [1, 0], [1, 1], [0, 1]] as Quad, pivot: [5, 5] as Point };
    expect(selectionAfterSymbolDelete(scene.doc, boxed, a)).not.toHaveProperty('box');
    expect(selectionAfterSymbolDelete(scene.doc, boxed, a)).not.toHaveProperty('pivot');
    expect(selectionAfterSymbolDelete(scene.doc, boxed, 'nada')).toMatchObject({ box: boxed.box, pivot: [5, 5], groups: [0, 1] });
    expect(selectionAfterSymbolDelete(scene.doc, null, a)).toBeNull();
  });

  it('renameSymbol: nome novo, vazio, repetido e o mesmo nome', () => {
    const { scene } = converted('tl');
    const id = scene.doc.library![0]!.id;
    const renamed = renameSymbol(scene.doc, id, 'Bola');
    expect(renamed && 'doc' in renamed && renamed.doc.library![0]).toMatchObject({ name: 'Bola', timeline: { name: 'Bola' } });
    expect(renameSymbol(scene.doc, id, '')).toEqual({ refused: 'empty' });
    expect(renameSymbol(scene.doc, id, 'Symbol 1')).toBeNull();
    expect(renameSymbol(scene.doc, id, 'SYMBOL 1')).toBeNull();
    const two = convertToSymbol(buildSymbolScene([['rect', [10, 10, 60, 60], '#0000ff', '#000000'], ['all']]).doc, buildSymbolScene([['rect', [10, 10, 60, 60], '#0000ff', '#000000'], ['all']]).selection!, OPTS);
    expect(two).not.toBeNull();
    const withTwo: Doc = { ...scene.doc, library: [...scene.doc.library!, item('x', 'Outro')] };
    expect(renameSymbol(withTwo, id, 'outro')).toEqual({ refused: 'taken' });
  });

  it('resolveInstances devolve os mesmos objetos quando nada mudou', () => {
    const { scene } = converted('tl');
    expect(resolveInstances(scene.doc)).toBe(scene.doc);
    const stale = setFrameContent(scene.doc, 0, 0, { shape: frameContentAt(scene.doc, 0, 0)!.shape, elements: [{ ...frameContentAt(scene.doc, 0, 0)!.elements[0]!, shape: { edges: [] }, elements: [] }] });
    const fixed = resolveInstances(stale);
    expect(fixed).not.toBe(stale);
    expect(frameContentAt(fixed, 0, 0)!.elements[0]!.shape).toBe(symbolContent(fixed.library![0]!).shape);
    // Ciclo: o símbolo contém uma instância dele mesmo.
    const cyclic: Doc = {
      ...scene.doc,
      library: [{ ...scene.doc.library![0]!, timeline: { name: 'Symbol 1', layers: [{ ...scene.doc.library![0]!.timeline.layers[0]!, keyframes: [{ ...scene.doc.library![0]!.timeline.layers[0]!.keyframes[0]!, elements: [frameContentAt(scene.doc, 0, 0)!.elements[0]!] }] }] } }],
    };
    expect(() => resolveInstances(cyclic)).toThrow();
  });

  it('libraryPreviewFit reduz para caber, não amplia e não depende do zoom', () => {
    const big = libraryPreviewFit({ minX: 0, minY: 0, maxX: 400, maxY: 200 }, 100, 100);
    expect(big.scale).toBe(0.25);
    expect(big.dx).toBe(0);
    expect(big.dy).toBe(25);
    const small = libraryPreviewFit({ minX: -10, minY: -10, maxX: 10, maxY: 10 }, 100, 100);
    expect(small.scale).toBe(1);
    expect(small.dx).toBe(50);
    expect(small.dy).toBe(50);
    expect(libraryPreviewFit({ minX: 0, minY: 0, maxX: 0, maxY: 0 }, 100, 100).scale).toBe(1);
  });
});

describe('Properties de uma instância', () => {
  it('propertiesTarget: uma instância (registro e caixa), duas instâncias, instância com forma solta e com grupo', () => {
    const { scene, content, sel } = converted('c');
    const target = propertiesTarget(content, sel, scene.doc.library)!;
    expect(target).toMatchObject({ kind: 'instance', position: [250, 175], symbolName: 'Symbol 1', type: 'graphic', symbolType: 'graphic' });
    expect(target.box).toEqual({ minX: 150, minY: 100, maxX: 350, maxY: 250 });
    expect(propertiesPanel(target, 'selection')).toBe('instance');
    const two: FrameContent = { shape: content.shape, elements: [content.elements[0]!, translateGroup(content.elements[0]!, 100, 0)] };
    const both = propertiesTarget(two, { lifted: sel.lifted, groups: [0, 1] }, scene.doc.library)!;
    expect(both.kind).toBe('instances');
    expect(propertiesPanel(both, 'selection')).toBe('instances');
    const group = buildSymbolScene([['rect', [10, 10, 60, 60], '#0000ff', '#000000'], ['all'], ['group']]);
    const gc = frameContentAt(group.doc, 0, 0)!;
    const mixed: FrameContent = { shape: gc.shape, elements: [content.elements[0]!, gc.elements[0]!] };
    expect(propertiesTarget(mixed, { lifted: sel.lifted, groups: [0, 1] }, scene.doc.library)).toBeNull();
    // Com forma solta junto, vale "Shape".
    const withLoose = buildSymbolScene([['oval', [150, 100, 350, 250], '#ff0000', '#000000'], ['all'], ['symbol', 'graphic', 'A', 'top left'], ['deselect'], ['rect', [10, 10, 60, 60], '#0000ff', '#000000'], ['all']]);
    expect(stagePropertiesTarget(withLoose.doc, withLoose.selection!)!.kind).toBe('shape');
    const stage = stagePropertiesTarget(scene.doc, scene.selection!)!;
    expect(stage.kind).toBe('instance');
  });
});

describe('Library depois do Desfazer', () => {
  it('librarySelectionAfter: Ctrl+Z do Convert, do Delete e do Rename, Ctrl+Y do Convert', () => {
    const a = item('a', 'A');
    const b = item('b', 'B');
    // Ctrl+Z do Convert: o item some e nada fica selecionado.
    expect(librarySelectionAfter([a, b], [a], 'b')).toBeNull();
    // Ctrl+Z de um Delete: o item volta e fica selecionado.
    expect(librarySelectionAfter([a], [a, b], null)).toBe('b');
    // Ctrl+Y do Convert: o item volta selecionado.
    expect(librarySelectionAfter([], [a], null)).toBe('a');
    // Rename: o mesmo id, a seleção continua.
    expect(librarySelectionAfter([a, b], [a, { ...b, name: 'C' }], 'b')).toBe('b');
    expect(librarySelectionAfter([a], [a], null)).toBeNull();
  });
});

describe('a edição no lugar leva a Library', () => {
  it('F8 dentro de um grupo: unfocusDocument leva a Library do documento focado', () => {
    const scene = buildSymbolScene([['rect', [100, 100, 300, 200], '#ff0000', '#000000'], ['all'], ['group']]);
    const scope: EditScope = { layer: 0, frame: 0, levels: [{ index: 0, createdEmpty: false }] };
    const entered = enterGroup(frameContentAt(scene.doc, 0, 0)!, [], 0, null)!;
    const doc = setFrameContent(scene.doc, 0, 0, entered.root);
    const focused = focusDocument(doc, scope);
    // O documento focado ganhou um símbolo (o F8 dentro da edição): a saída o leva para o documento de verdade.
    const withLibrary: Doc = { ...focused, library: [item('z', 'Z')] };
    expect(unfocusDocument(doc, scope, withLibrary).library).toEqual(withLibrary.library);
    // Nada mudou: o mesmo documento.
    expect(unfocusDocument(doc, scope, focused)).toBe(doc);
  });
});


describe('máscara dentro de símbolo: o conteúdo da instância', () => {
  const box = (x: number) => rectangleShape({ left: x, top: 0, right: x + 10, bottom: 10 }, { color: '#ff0000' }, null);
  /** Uma linha com o desenho solto `x` no keyframe 0 (o id é o nome). */
  const row = (index: number, name: string, over: Partial<Layer>, x: number | null): Layer => ({ ...createLayer(index), id: name, name, ...over, keyframes: [x === null ? blankKeyframe(0) : { ...blankKeyframe(0), shape: box(x) }] });
  const itemOf = (...layers: Layer[]): SymbolItem => ({ id: 'sym-1', name: 'S', symbolType: 'graphic', timeline: { name: 'S', layers } });

  it('symbolContent: Mask com mascaradas vira um grupo masking (mascaradas de baixo para cima, a máscara por último), sem olhar cadeado nem olho', () => {
    // De cima para baixo: a máscara (escondida, destravada), duas mascaradas (destravadas) e uma camada comum.
    const mask = row(4, 'M', { layerType: 'mask', visible: false, locked: false }, 0);
    const above = row(3, 'A', { layerType: 'masked', parentId: 'M', locked: false }, 20);
    const below = row(2, 'B', { layerType: 'masked', parentId: 'M', locked: false }, 40);
    const plain = row(1, 'P', {}, 60);
    const s = itemOf(mask, above, below, plain);
    const content = symbolContent(s);
    // Desenho solto vazio; embaixo o grupo da camada comum; em cima o grupo masking com as mascaradas de baixo para cima e a máscara por último.
    expect(content.shape).toEqual(emptyShape());
    expect(content.elements).toHaveLength(2);
    expect(content.elements[0]!.masking).toBeUndefined();
    expect(content.elements[0]!.shape).toBe(plain.keyframes[0]!.shape);
    const masking = content.elements[1]!;
    expect(masking).toMatchObject({ kind: 'group', masking: true });
    expect(masking.shape).toEqual(emptyShape());
    expect(masking.elements.map((g) => g.shape)).toEqual([below.keyframes[0]!.shape, above.keyframes[0]!.shape, mask.keyframes[0]!.shape]);
    // Os mesmos objetos de sempre, só embrulhados; cada elemento de dentro é um grupo comum de uma camada.
    expect(masking.elements.every((g) => g.masking === undefined && g.elements.length === 0)).toBe(true);
    // Cache por Timeline: o mesmo objeto, e a instância o recebe pelo resolveInstances.
    expect(symbolContent(s)).toBe(content);
    expect(libraryInstanceElement(s).elements).toBe(content.elements);
    // O resolveInstances põe esse conteúdo na instância do palco (um símbolo vazio na instância guardada: ela é refeita).
    const placed = setFrameContent({ ...frameDoc(), library: [s] }, 0, 0, { shape: emptyShape(), elements: [{ ...libraryInstanceElement(s), shape: emptyShape(), elements: [] }] });
    const resolved = frameContentAt(resolveInstances(placed), 0, 0)!.elements[0]!;
    expect(resolved.elements).toBe(content.elements);
    expect(resolved.elements[1]!.masking).toBe(true);
    // Só a máscara e uma mascarada: o grupo masking é o único elemento.
    const pair = symbolContent(itemOf(row(2, 'M', { layerType: 'mask' }, 0), row(1, 'A', { layerType: 'masked', parentId: 'M' }, 20)));
    expect(pair.elements).toHaveLength(1);
    expect(pair.elements[0]!.masking).toBe(true);
    expect(pair.elements[0]!.elements).toHaveLength(2);
    // Sem mascarada com conteúdo (vazia, de outra máscara ou comum): como antes, um grupo por camada, sem masking.
    for (const other of [row(1, 'A', { layerType: 'masked', parentId: 'M' }, null), row(1, 'A', { layerType: 'masked', parentId: 'outra' }, 20), row(1, 'A', {}, 20)]) {
      const plain2 = symbolContent(itemOf(row(2, 'M', { layerType: 'mask' }, 0), other));
      expect(plain2.elements.every((g) => g.masking === undefined), other.parentId ?? 'comum').toBe(true);
    }
    expect(symbolContent(itemOf(row(2, 'M', { layerType: 'mask' }, 0), row(1, 'A', { layerType: 'masked', parentId: 'M' }, 20))).elements.length).toBe(1);
    expect(symbolContent(itemOf(row(2, 'M', { layerType: 'mask' }, 0), row(1, 'A', { layerType: 'masked', parentId: 'M' }, null))).shape).toEqual(box(0));
    // Uma camada só: o conteúdo dela, os mesmos objetos; nenhuma: vazio. A pasta não conta.
    const one = itemOf(row(1, 'P', {}, 5));
    expect(symbolContent(one).shape).toBe(one.timeline.layers[0]!.keyframes[0]!.shape);
    expect(symbolContent(itemOf()).elements).toEqual([]);
    expect(symbolContent(itemOf(row(2, 'F', { layerType: 'folder', keyframes: [] }, null), row(1, 'P', {}, 5))).elements).toEqual([]);
  });

  it('instanceContentOf: quem monta o conteúdo a partir do de cada camada (null = sem conteúdo)', () => {
    const t = { name: 'S', layers: [row(3, 'M', { layerType: 'mask' }, 0), row(2, 'A', { layerType: 'masked', parentId: 'M' }, 20), row(1, 'P', {}, 40)] };
    const layerContents: (FrameContent | null)[] = t.layers.map((l) => ({ shape: l.keyframes[0]!.shape, elements: [] }));
    const wrapped = instanceContentOf(t, layerContents);
    expect(wrapped.elements.map((e) => e.masking === true)).toEqual([false, true]);
    // Sem a mascarada (null): nada a recortar, um grupo por camada.
    expect(instanceContentOf(t, [layerContents[0]!, null, layerContents[2]!]).elements.map((e) => e.masking)).toEqual([undefined, undefined]);
    // Tudo null: vazio.
    expect(instanceContentOf(t, [null, null, null])).toEqual({ shape: emptyShape(), elements: [] });
  });
});

/** Um documento mínimo (uma camada vazia). */
function frameDoc(): Doc {
  return { ...buildSymbolScene([['rect', [10, 10, 20, 20], '#ff0000', '#000000']]).doc };
}

describe('vídeo embutido em resolveInstances', () => {
  it('instância de vídeo sem item sai no resolveInstances', () => {
    const item = videoItem();
    const keep = videoAt(item, translation(1, 1));
    const lost = videoElement({ mediaId: 'media-9', width: 10, height: 10 });
    const doc = videoDoc([item], [keep, lost]);
    const out = resolveInstances(doc);
    expect(out.timelines[0]!.layers[0]!.keyframes[0]!.elements).toEqual([keep]);
    // Item de outro tipo com o mesmo id também não vale.
    const bitmap = { kind: 'bitmap' as const, id: 'media-1', name: 'b', width: 1, height: 1, compression: 'lossless' as const, data: { format: 'lossless' as const, hasAlpha: false, zlib: new Uint8Array(0) } };
    expect(resolveInstances({ ...doc, media: [bitmap] }).timelines[0]!.layers[0]!.keyframes[0]!.elements).toEqual([]);
    // Tudo no lugar: o mesmo documento.
    expect(resolveInstances(videoDoc([item], [keep]))).toBeDefined();
    const ok = videoDoc([item], [keep]);
    expect(resolveInstances(ok)).toBe(ok);
  });
});
