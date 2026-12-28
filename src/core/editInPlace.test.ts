import { describe, expect, it } from 'vitest';
import { compose, rotateAbout, scaleAbout } from './affine';
import { createDocument, drawOnLayer, frameContentAt, setFrameContent, type Doc, type FrameContent, type GroupElement } from './document';
import {
  canRestore,
  editBackdrop,
  enterGroup,
  enterNewGroup,
  editMenuState,
  editMenuTarget,
  EDIT_MENU_LABELS,
  enterNewGroupScope,
  enteringSelection,
  forgetContentSelections,
  rememberSelection,
  enterScope,
  exitLevels,
  exitScope,
  fadeColor,
  fadeContent,
  focusDocument,
  isEmptyGroup,
  layersAfterNudge,
  levelContent,
  newGroupUndoable,
  planHistoryStep,
  replaceLevelContent,
  scopeContent,
  scopeKinds,
  settleLevels,
  settleRestored,
  stageLayer,
  unfocusDocument,
  type EditLevel,
  type EditScope,
} from './editInPlace';
import { bakeElement, groupBounds, groupsOnly, hasShapeParts, selectAllContent, type FrameSelection } from './group';
import { commitSelection, lift, moveSelection, noParts, partsAt, selectAll, type PlacedSelection } from './selection';
import { emptyShape, mergeShapes, ovalShape, rectangleShape, shapeBounds, transformShape, type Shape } from './shape';
import { buildFrameScene } from './frameScenario';
import { replayGroupScenario, type GroupUiScenario } from './groupScenario';
import { marqueeOnLayers, moveStageSelection } from './multiLayer';
import { partOn } from './selection';
import { enterScope as enterScopeMulti } from './editInPlace';

const RED = { color: '#ff0000' };
const GREEN = { color: '#00ff00' };
const BLUE = { color: '#0000ff' };
const BLACK = { color: '#000000', thickness: 1 };

const rect = (left: number, top: number, right: number, bottom: number, fill = RED, stroke: typeof BLACK | null = BLACK): Shape => rectangleShape({ left, top, right, bottom }, fill, stroke);
const group = (shape: Shape, elements: GroupElement[] = []): GroupElement => ({ kind: 'group', shape, elements });
const content = (shape: Shape, elements: GroupElement[] = []): FrameContent => ({ shape, elements });
const level = (index: number, createdEmpty = false): EditLevel => ({ index, createdEmpty });
const docWith = (c: FrameContent): Doc => setFrameContent(createDocument(), 0, 0, c);

/** O mesmo retângulo no vermelho do original (traço preto) e o oval verde solto. */
const redGroup = group(rect(100, 100, 300, 200));
const looseOval = ovalShape({ left: 260, top: 160, right: 440, bottom: 300 }, GREEN, BLACK);

describe('caminho: levelContent e replaceLevelContent', () => {
  const inner = group(rect(110, 110, 150, 150, BLUE));
  const outer = group(rect(100, 100, 300, 200), [inner]);
  const other = group(rect(400, 10, 420, 30));
  const root = content(looseOval, [other, outer]);

  it('levelContent: [] devolve a raiz; desce por elements[index]; undefined se o caminho não existe', () => {
    expect(levelContent(root, [])).toBe(root);
    const one = levelContent(root, [level(1)])!;
    expect(one.shape).toBe(outer.shape);
    expect(one.elements).toBe(outer.elements);
    const two = levelContent(root, [level(1), level(0)])!;
    expect(two.shape).toBe(inner.shape);
    expect(levelContent(root, [level(5)])).toBeUndefined();
    expect(levelContent(root, [level(1), level(3)])).toBeUndefined();
  });

  it('replaceLevelContent: [] devolve o conteúdo novo; refaz só os grupos do caminho e o resto continua o mesmo objeto', () => {
    const fresh = content(rect(1, 1, 5, 5, GREEN), []);
    expect(replaceLevelContent(root, [], fresh)).toBe(fresh);
    const next = replaceLevelContent(root, [level(1), level(0)], fresh);
    expect(next.shape).toBe(root.shape);
    expect(next.elements[0]).toBe(other);
    const nextOuter = next.elements[1]!;
    expect(nextOuter).not.toBe(outer);
    expect(nextOuter.shape).toBe(outer.shape);
    expect(nextOuter.elements[0]!.shape).toBe(fresh.shape);
    // Imutável: a raiz de antes não mudou.
    expect(root.elements[1]).toBe(outer);
    expect(outer.elements[0]).toBe(inner);
  });

  it('isEmptyGroup: sem arestas e sem grupos dentro', () => {
    expect(isEmptyGroup(group(emptyShape()))).toBe(true);
    expect(isEmptyGroup(group(emptyShape(), [inner]))).toBe(false);
    expect(isEmptyGroup(inner)).toBe(false);
  });
});

describe('fadeColor e fadeContent', () => {
  it('fadeColor: (c + 255) / 2 com o meio para cima — #00ff00→#80ff80, #000000→#808080, #0000ff→#8080ff, #ff0000→#ff8080, #ffffff→#ffffff (amostras)', () => {
    expect(fadeColor('#00ff00')).toBe('#80ff80');
    expect(fadeColor('#000000')).toBe('#808080');
    expect(fadeColor('#0000ff')).toBe('#8080ff');
    expect(fadeColor('#ff0000')).toBe('#ff8080');
    expect(fadeColor('#ffffff')).toBe('#ffffff');
    // Maiúsculas e o preenchimento padrão da barra: #7b7b7b → #bdbdbd (0x7b = 123 → 189).
    expect(fadeColor('#7B7B7B')).toBe('#bdbdbd');
  });

  it('fadeContent: preenchimentos e traços esmaecidos, recursivo, geometria igual, mesmo objeto na segunda chamada', () => {
    const stroke = { color: '#000000', thickness: 3, cap: 'square' as const, join: 'miter' as const, miterLimit: 5 };
    const inner = group(rect(110, 110, 150, 150, BLUE, stroke));
    const c = content(looseOval, [group(rect(100, 100, 300, 200, RED, stroke), [inner])]);
    const faded = fadeContent(c);
    const colors = (s: Shape) => s.edges.flatMap((e) => [e.left?.color, e.right?.color, e.stroke?.color].filter((x): x is string => !!x));
    expect(new Set(colors(faded.shape))).toEqual(new Set(['#80ff80', '#808080']));
    const fadedGroup = faded.elements[0]!;
    expect(new Set(colors(fadedGroup.shape))).toEqual(new Set(['#ff8080', '#808080']));
    expect(new Set(colors(fadedGroup.elements[0]!.shape))).toEqual(new Set(['#8080ff', '#808080']));
    // O resto do traço e a geometria não mudam.
    expect(fadedGroup.shape.edges[0]!.stroke).toMatchObject({ thickness: 3, cap: 'square', join: 'miter', miterLimit: 5 });
    expect(faded.shape.edges.map((e) => e.seg)).toEqual(c.shape.edges.map((e) => e.seg));
    expect(groupBounds(fadedGroup)).toEqual(groupBounds(c.elements[0]!));
    // O original não foi mexido.
    expect(c.shape.edges.some((e) => e.left?.color === '#00ff00' || e.right?.color === '#00ff00')).toBe(true);
    // Cada forma e cada grupo esmaecem uma vez só (WeakMap).
    const again = fadeContent(c);
    expect(again.shape).toBe(faded.shape);
    expect(again.elements[0]).toBe(fadedGroup);
  });
});

describe('editBackdrop', () => {
  /** Três camadas (0 = a de cima). A do meio tem forma solta e três grupos; o do meio (índice 1) é o editado. */
  const top = content(rect(0, 0, 10, 10, RED), []);
  const bottom = content(rect(500, 300, 520, 320, BLUE), []);
  const [gA, gB, gC] = [group(rect(20, 20, 40, 40)), group(rect(50, 50, 90, 90)), group(rect(100, 100, 140, 140))];
  const middle = content(looseOval, [gA, gB, gC]);
  const build = (): Doc => {
    let doc = createDocument();
    doc = { ...doc, timelines: [{ ...doc.timelines[0]!, layers: [doc.timelines[0]!.layers[0]!, { ...doc.timelines[0]!.layers[0]!, id: 'l1', name: 'L1' }, { ...doc.timelines[0]!.layers[0]!, id: 'l2', name: 'L2' }] }] };
    doc = setFrameContent(doc, 0, 0, top);
    doc = setFrameContent(doc, 1, 0, middle);
    return setFrameContent(doc, 2, 0, bottom);
  };

  it('editBackdrop: abaixo e acima do conteúdo editado na ordem de desenho; camadas ocultas fora; o conteúdo editado não aparece', () => {
    const doc = build();
    const scope: EditScope = { layer: 1, frame: 0, levels: [level(1)] };
    const { below, above } = editBackdrop(doc, scope);
    // Abaixo: a camada de baixo inteira; depois, na camada editada, a forma solta e os grupos abaixo do editado.
    expect(below).toHaveLength(2);
    expect(below[0]!.shape).toBe(bottom.shape);
    expect(below[1]!.shape).toBe(looseOval);
    expect(below[1]!.elements).toEqual([gA]);
    // Acima: os grupos acima do editado (sem forma solta) e depois a camada de cima inteira.
    expect(above).toHaveLength(2);
    expect(above[0]!.shape.edges).toHaveLength(0);
    expect(above[0]!.elements).toEqual([gC]);
    expect(above[1]!.shape).toBe(top.shape);
    // O que está sendo editado (a forma do grupo B) não está em nenhum item.
    for (const item of [...below, ...above]) {
      expect(item.shape).not.toBe(gB.shape);
      expect(item.elements.includes(gB)).toBe(false);
    }
  });

  it('editBackdrop: camada oculta ou sem quadro no scope.frame não entra', () => {
    const doc = build();
    const hidden = { ...doc, timelines: [{ ...doc.timelines[0]!, layers: doc.timelines[0]!.layers.map((l, i) => (i === 0 ? { ...l, visible: false } : l)) }] };
    const { below, above } = editBackdrop(hidden, { layer: 1, frame: 0, levels: [level(1)] });
    expect(above).toHaveLength(1);
    expect(below).toHaveLength(2);
    // Quadro além do fim da camada de baixo: ela não tem keyframe ali.
    const long = setFrameContent(doc, 1, 0, middle);
    const layers = long.timelines[0]!.layers.map((l, i) => (i === 1 ? { ...l, keyframes: [{ ...l.keyframes[0]!, duration: 5 }] } : l));
    const cut = editBackdrop({ ...long, timelines: [{ ...long.timelines[0]!, layers }] }, { layer: 1, frame: 3, levels: [level(1)] });
    expect(cut.below).toHaveLength(1);
    expect(cut.above).toHaveLength(1);
  });

  it('editBackdrop aninhado: o resto do grupo de fora e a cena aparecem uma vez cada (esmaecem uma vez)', () => {
    const inner = group(rect(110, 110, 150, 150, BLUE));
    const innerAbove = group(rect(160, 110, 190, 150, GREEN));
    const outer = group(rect(100, 100, 300, 200), [inner, innerAbove]);
    const sceneAbove = group(rect(400, 10, 420, 30));
    const doc = docWith(content(looseOval, [outer, sceneAbove]));
    const { below, above } = editBackdrop(doc, { layer: 0, frame: 0, levels: [level(0), level(0)] });
    // Do fora para dentro: forma da cena (nada abaixo do grupo de fora); forma do grupo de fora (nada abaixo do de dentro).
    expect(below.map((b) => b.shape)).toEqual([looseOval, outer.shape]);
    expect(below.every((b) => b.elements.length === 0)).toBe(true);
    // De dentro para fora: o grupo acima do de dentro, depois o grupo acima do de fora.
    expect(above.map((a) => a.elements)).toEqual([[innerAbove], [sceneAbove]]);
    expect(above.every((a) => a.shape.edges.length === 0)).toBe(true);
  });
});

describe('focusDocument e unfocusDocument', () => {
  const inner = group(rect(110, 110, 150, 150, BLUE));
  const edited = group(rect(100, 100, 300, 200), [inner]);
  const content0 = content(looseOval, [edited]);
  const scope: EditScope = { layer: 0, frame: 0, levels: [level(0)] };

  const twoLayers = (): Doc => {
    const doc = docWith(content0);
    const l0 = doc.timelines[0]!.layers[0]!;
    return { ...doc, timelines: [{ ...doc.timelines[0]!, layers: [l0, { ...l0, id: 'l1', name: 'L1' }] }] };
  };

  it('focusDocument: o quadro da camada editada tem o conteúdo do grupo e as outras camadas ficam travadas; unfocusDocument escreve só no grupo e devolve o mesmo doc sem mudança', () => {
    const doc = twoLayers();
    const focused = focusDocument(doc, scope);
    const shown = frameContentAt(focused, 0, 0)!;
    expect(shown.shape).toBe(edited.shape);
    expect(shown.elements).toEqual([inner]);
    expect(focused.timelines[0]!.layers.map((l) => l.locked)).toEqual([false, true]);
    // O documento de verdade não foi travado nem trocado.
    expect(doc.timelines[0]!.layers.every((l) => !l.locked)).toBe(true);
    expect(frameContentAt(doc, 0, 0)!.elements).toEqual([edited]);
    // Sem mudança, volta o mesmo documento.
    expect(unfocusDocument(doc, scope, focused)).toBe(doc);
    // Desenhar no documento focado funde só no conteúdo do grupo.
    const drawn = drawOnLayer(focused, 0, 0, ovalShape({ left: 200, top: 130, right: 380, bottom: 260 }, BLUE, BLACK));
    expect(drawn).not.toBe(focused);
    const back = unfocusDocument(doc, scope, drawn);
    const root = frameContentAt(back, 0, 0)!;
    expect(root.shape).toBe(looseOval);
    expect(root.elements).toHaveLength(1);
    expect(root.elements[0]!.shape.edges.length).toBeGreaterThan(edited.shape.edges.length);
    expect(root.elements[0]!.elements[0]).toBe(inner);
    // Nem as travas voltam para o documento de verdade.
    expect(back.timelines[0]!.layers.every((l) => !l.locked)).toBe(true);
    // A outra camada não é tocada.
    expect(back.timelines[0]!.layers[1]).toBe(doc.timelines[0]!.layers[1]);
  });

  it('focusDocument: camada travada que não é a do scope continua travada, a do scope fica como está; desenho nas travadas não entra', () => {
    const doc = twoLayers();
    const focused = focusDocument(doc, scope);
    const added = ovalShape({ left: 5, top: 5, right: 30, bottom: 30 }, BLUE, BLACK);
    expect(drawOnLayer(focused, 1, 0, added)).toBe(focused);
  });

  it('scopeContent: o conteúdo do grupo editado; undefined se o caminho não existe', () => {
    const doc = docWith(content0);
    expect(scopeContent(doc, scope)!.shape).toBe(edited.shape);
    expect(scopeContent(doc, { layer: 0, frame: 0, levels: [level(7)] })).toBeUndefined();
    expect(scopeContent(doc, { layer: 3, frame: 0, levels: [level(0)] })).toBeUndefined();
  });
});

describe('camadas na edição no lugar', () => {
  const inner = group(rect(110, 110, 150, 150, BLUE));
  const edited = group(rect(100, 100, 300, 200), [inner]);
  const scope: EditScope = { layer: 0, frame: 0, levels: [level(0)] };
  const build = (flags: Partial<Layer0> = {}, otherFlags: Partial<Layer0> = {}): Doc => {
    const doc = docWith(content(looseOval, [edited]));
    const l0 = doc.timelines[0]!.layers[0]!;
    return { ...doc, timelines: [{ ...doc.timelines[0]!, layers: [{ ...l0, ...flags }, { ...l0, id: 'l1', name: 'L1', outlineColor: '#ff800a', ...otherFlags }] }] };
  };
  type Layer0 = Doc['timelines'][0]['layers'][0];

  it('focusDocument mostra a camada editada visível e sem contorno; editBackdrop marca as de fora em contorno', () => {
    // Esconder ou pôr em contorno a camada editada não muda o desenho do grupo.
    const hiddenOutlined = build({ visible: false, outline: true });
    const focused = focusDocument(hiddenOutlined, scope);
    expect(focused.timelines[0]!.layers[0]).toMatchObject({ visible: true, outline: false });
    // A trava da própria camada editada fica (o desenho continua pedindo o aviso).
    expect(focusDocument(build({ locked: true }), scope).timelines[0]!.layers[0]!.locked).toBe(true);
    // As outras camadas continuam travadas, como estão (escondidas continuam escondidas).
    expect(focused.timelines[0]!.layers[1]).toMatchObject({ locked: true, visible: true });
    expect(focusDocument(build({}, { visible: false }), scope).timelines[0]!.layers[1]).toMatchObject({ locked: true, visible: false });
    // O conteúdo mostrado é o do grupo, como sempre, e o documento de verdade não muda.
    expect(frameContentAt(focused, 0, 0)!.shape).toBe(edited.shape);
    expect(hiddenOutlined.timelines[0]!.layers[0]).toMatchObject({ visible: false, outline: true });
    // Sem cópia à toa: a outra camada que já estava travada continua o mesmo objeto.
    const already = build({}, { locked: true });
    expect(focusDocument(already, scope).timelines[0]!.layers[1]).toBe(already.timelines[0]!.layers[1]);

    // O fundo: a camada de fora em contorno leva a cor trocada (vermelho e azul) para ser desenhada em contorno e esmaecida.
    const body = content(rect(0, 0, 10, 10), []);
    const { below, above } = editBackdrop(setFrameContent(build({}, { outline: true }), 1, 0, body), scope);
    // Embaixo da editada: a camada 1, com a cor trocada de #ff800a, e depois o resto do quadro da camada editada.
    expect(below.map((b) => b.outline)).toEqual(['#0a80ff', undefined]);
    expect(above.map((b) => b.outline)).toEqual([undefined]);
    // Camada de fora sem contorno: sem a chave.
    const normal = editBackdrop(setFrameContent(build(), 1, 0, body), scope);
    for (const item of [...normal.below, ...normal.above]) expect(Object.hasOwn(item, 'outline')).toBe(false);
  });
});

describe('enterGroup', () => {
  it('enterGroup: entra com um EditLevel novo e todo o conteúdo do grupo selecionado', () => {
    const root = content(looseOval, [redGroup]);
    const entered = enterGroup(root, [], 0, null)!;
    expect(entered.levels).toHaveLength(1);
    expect(entered.levels[0]).toEqual({ index: 0, createdEmpty: false });
    expect(entered.root).toBe(root);
    const sel = entered.selection!;
    expect(hasShapeParts(sel)).toBe(true);
    expect(shapeBounds(sel.lifted.floating)).toEqual(shapeBounds(redGroup.shape));
    // Duas entradas no mesmo grupo são edições diferentes (a identidade do nível).
    expect(enterGroup(root, [], 0, null)!.levels[0]).not.toBe(entered.levels[0]);
  });

  it('enterGroup: grupo vazio entra sem seleção; índice inexistente dá null', () => {
    const root = content(looseOval, [group(emptyShape())]);
    expect(enterGroup(root, [], 0, null)!.selection).toBeNull();
    expect(enterGroup(root, [], 4, null)).toBeNull();
    expect(enterGroup(root, [level(3)], 0, null)).toBeNull();
  });

  it('enterGroup: solta antes a parte solta da seleção do nível atual (movida, funde no lugar novo)', () => {
    const shape = rect(10, 10, 60, 60);
    const root = content(shape, [redGroup]);
    const sel: FrameSelection = { lifted: moveSelection(selectAll(shape), 100, 0), groups: [] };
    const entered = enterGroup(root, [], 0, sel)!;
    expect(shapeBounds(entered.root.shape)).toMatchObject({ minX: 110, maxX: 160 });
    expect(entered.root.elements).toEqual(root.elements);
  });

  it('enterGroup: num grupo de dentro soma um nível', () => {
    const inner = group(rect(110, 110, 150, 150, BLUE));
    const outer = group(rect(100, 100, 300, 200), [inner]);
    const root = content(emptyShape(), [outer]);
    const first = enterGroup(root, [], 0, null)!;
    const second = enterGroup(first.root, first.levels, 0, null)!;
    expect(second.levels).toHaveLength(2);
    expect(second.levels[0]).toBe(first.levels[0]);
    expect(shapeBounds(second.selection!.lifted.floating)).toEqual(shapeBounds(inner.shape));
  });
});

describe('enterNewGroup', () => {
  it('enterNewGroup: grupo vazio no topo do nível e nível createdEmpty; enterNewGroupScope não faz nada em camada travada, oculta ou sem quadro', () => {
    const root = content(looseOval, [redGroup]);
    const out = enterNewGroup(root, []);
    expect(out.root.elements).toHaveLength(2);
    expect(out.root.elements[0]).toBe(redGroup);
    expect(isEmptyGroup(out.root.elements[1]!)).toBe(true);
    expect(out.levels).toEqual([{ index: 1, createdEmpty: true }]);
    expect(root.elements).toHaveLength(1);
    // Dentro de um grupo: o grupo novo vai para o conteúdo do grupo editado.
    const entered = enterGroup(out.root, [], 0, null)!;
    const inside = enterNewGroup(entered.root, entered.levels);
    expect(levelContent(inside.root, inside.levels)!.elements).toHaveLength(0);
    expect(levelContent(inside.root, inside.levels.slice(0, 1))!.elements).toHaveLength(1);
    expect(inside.levels).toHaveLength(2);
    expect(inside.levels[0]).toBe(entered.levels[0]);

    const doc = docWith(content(looseOval, [redGroup]));
    const at = { layer: 0, frame: 0 };
    const ok = enterNewGroupScope(doc, null, at)!;
    expect(ok.scope).toMatchObject({ layer: 0, frame: 0 });
    expect(ok.scope.levels).toEqual([{ index: 1, createdEmpty: true }]);
    expect(frameContentAt(ok.doc, 0, 0)!.elements).toHaveLength(2);
    const layerWith = (patch: object): Doc => ({ ...doc, timelines: [{ ...doc.timelines[0]!, layers: [{ ...doc.timelines[0]!.layers[0]!, ...patch }] }] });
    expect(enterNewGroupScope(layerWith({ locked: true }), null, at)).toBeNull();
    expect(enterNewGroupScope(layerWith({ visible: false }), null, at)).toBeNull();
    expect(enterNewGroupScope(doc, null, { layer: 0, frame: 9 })).toBeNull();
    expect(enterNewGroupScope(doc, null, { layer: 4, frame: 0 })).toBeNull();
    // Com scope, `at` precisa ser o do scope.
    expect(enterNewGroupScope(ok.doc, ok.scope, { layer: 0, frame: 1 })).toBeNull();
  });
});

describe('exitLevels', () => {
  const inner = group(rect(110, 110, 150, 150, BLUE));
  const outer = group(rect(100, 100, 300, 200), [inner]);
  const root = content(looseOval, [outer]);
  const entered = (): { root: FrameContent; levels: EditLevel[] } => {
    const a = enterGroup(root, [], 0, null)!;
    return enterGroup(a.root, a.levels, 0, null)!;
  };

  it('exitLevels: entrou por duplo clique, grupo selecionado; createdEmpty, nada selecionado', () => {
    const a = enterGroup(root, [], 0, null)!;
    const out = exitLevels(a.root, a.levels, 0, a.selection);
    expect(out.levels).toEqual([]);
    expect(out.selection!.groups).toEqual([0]);
    expect(hasShapeParts(out.selection!)).toBe(false);
    // A forma de fora não muda: o grupo continua grupo (soltar sem mover devolve a forma de dentro como estava).
    expect(out.root).toEqual(a.root);
    // Grupo do Ctrl+G sem seleção, com algo desenhado dentro.
    const created = enterNewGroup(root, []);
    const drawn = replaceLevelContent(created.root, created.levels, content(rect(1, 1, 9, 9), []));
    const exited = exitLevels(drawn, created.levels, 0, null);
    expect(exited.selection).toBeNull();
    expect(exited.root.elements).toHaveLength(2);
    expect(exited.root.elements[1]!.shape.edges.length).toBeGreaterThan(0);
  });

  it('exitLevels: grupo vazio sai do nível de fora, nada selecionado; os grupos de cima descem um índice', () => {
    const above = group(rect(400, 10, 420, 30));
    const base = content(looseOval, [group(emptyShape()), above]);
    const a = enterGroup(base, [], 0, null)!;
    expect(a.selection).toBeNull();
    const out = exitLevels(a.root, a.levels, 0, a.selection);
    expect(out.selection).toBeNull();
    expect(out.root.elements).toEqual([above]);
    expect(out.levels).toEqual([]);
  });

  it('exitLevels: Delete em todo o conteúdo e sair tira o grupo (o conteúdo apagado deixa o grupo vazio)', () => {
    const a = enterGroup(content(looseOval, [redGroup]), [], 0, null)!;
    const emptied = replaceLevelContent(a.root, a.levels, content(emptyShape(), []));
    const out = exitLevels(emptied, a.levels, 0, null);
    expect(out.root.elements).toHaveLength(0);
    expect(out.selection).toBeNull();
  });

  it('exitLevels de dois níveis para a cena: seleciona o de fora; um de dentro vazio some antes', () => {
    const e = entered();
    const toScene = exitLevels(e.root, e.levels, 0, e.root && selectAllContent(levelContent(e.root, e.levels)!));
    expect(toScene.levels).toEqual([]);
    expect(toScene.selection!.groups).toEqual([0]);
    expect(toScene.root.elements[0]!.elements).toHaveLength(1);
    // De dois para um: só o grupo de dentro selecionado, no conteúdo do de fora.
    const toOne = exitLevels(e.root, e.levels, 1, null);
    expect(toOne.levels).toEqual([e.levels[0]]);
    expect(toOne.selection!.groups).toEqual([0]);
    expect(hasShapeParts(toOne.selection!)).toBe(false);
    // Interno vazio: some antes; o de fora, que tinha só ele e a forma, continua.
    const hollow = replaceLevelContent(e.root, e.levels, content(emptyShape(), []));
    const out = exitLevels(hollow, e.levels, 0, null);
    expect(out.root.elements).toHaveLength(1);
    expect(out.root.elements[0]!.elements).toHaveLength(0);
    expect(out.selection!.groups).toEqual([0]);
    // Se o de fora só tinha o de dentro, e este esvazia, os dois somem.
    const bare = content(looseOval, [group(emptyShape(), [group(rect(1, 1, 5, 5))])]);
    const a = enterGroup(bare, [], 0, null)!;
    const b = enterGroup(a.root, a.levels, 0, null)!;
    const hollow2 = replaceLevelContent(b.root, b.levels, content(emptyShape(), []));
    const both = exitLevels(hollow2, b.levels, 0, null);
    expect(both.root.elements).toHaveLength(0);
    expect(both.selection).toBeNull();
  });

  it('exitLevels: solta antes a parte solta da seleção (movida, funde no lugar novo); depth >= níveis não faz nada', () => {
    const a = enterGroup(content(emptyShape(), [redGroup]), [], 0, null)!;
    const moved: FrameSelection = { lifted: moveSelection(a.selection!.lifted, 50, 0), groups: [] };
    const out = exitLevels(a.root, a.levels, 0, moved);
    expect(shapeBounds(out.root.elements[0]!.shape)).toMatchObject({ minX: 150, maxX: 350 });
    // Sem sair: a raiz, os níveis e a seleção voltam iguais.
    const same = exitLevels(a.root, a.levels, 1, moved);
    expect(same.root).toBe(a.root);
    expect(same.levels).toEqual(a.levels);
    expect(same.selection).toBe(moved);
  });
});

describe('desfazer', () => {
  const [l0, l1, other] = [level(0), level(0), level(0)];

  it('canRestore: na cena todo passo; dentro, só os da edição atual ou de níveis de dentro já fechados; outra entrada no mesmo grupo não alcança', () => {
    expect(canRestore([], [])).toBe(true);
    expect(canRestore([], [l0])).toBe(true);
    expect(canRestore([], [l0, l1])).toBe(true);
    expect(canRestore([l0], [l0])).toBe(true);
    expect(canRestore([l0], [l0, l1])).toBe(true);
    expect(canRestore([l0, l1], [l0, l1])).toBe(true);
    // Passo da cena ou de um nível de fora: não alcança.
    expect(canRestore([l0], [])).toBe(false);
    expect(canRestore([l0, l1], [l0])).toBe(false);
    // Outra entrada no mesmo grupo (objeto diferente com o mesmo índice).
    expect(canRestore([l0], [other])).toBe(false);
    expect(canRestore([l0, l1], [l0, other])).toBe(false);
  });

  const base = (): { root: FrameContent; levels: EditLevel[] } => {
    const a = enterGroup(content(looseOval, [redGroup]), [], 0, null)!;
    return { root: a.root, levels: a.levels };
  };

  it('settleLevels: passo de dentro restaurado na cena solta a seleção gravada (parte movida não se perde), sai e seleciona o grupo', () => {
    const { root, levels } = base();
    const inside = levelContent(root, levels)!;
    const sel: FrameSelection = { lifted: moveSelection(selectAll(inside.shape), 40, 0), groups: [] };
    const out = settleLevels(root, levels, sel, 0);
    expect(shapeBounds(out.root.elements[0]!.shape)).toMatchObject({ minX: 140, maxX: 340 });
    expect(out.selection!.groups).toEqual([0]);
    expect(hasShapeParts(out.selection!)).toBe(false);
    // Restaurado no mesmo nível: volta como foi gravado.
    const same = settleLevels(root, levels, sel, 1);
    expect(same.root).toBe(root);
    expect(same.selection).toBe(sel);
  });

  it('settleLevels: passo de dentro do grupo do Ctrl+G restaurado na cena tira o grupo vazio, nada selecionado', () => {
    const created = enterNewGroup(content(looseOval, [redGroup]), []);
    const out = settleLevels(created.root, created.levels, null, 0);
    expect(out.root.elements).toEqual([redGroup]);
    expect(out.selection).toBeNull();
    // Com desenho dentro: o grupo fica, nada selecionado.
    const drawn = replaceLevelContent(created.root, created.levels, content(rect(1, 1, 9, 9), []));
    const kept = settleLevels(drawn, created.levels, null, 0);
    expect(kept.root.elements).toHaveLength(2);
    expect(kept.selection).toBeNull();
  });

  it('settleRestored no documento: camada e quadro do passo, seleção posta', () => {
    const { root, levels } = base();
    const doc = docWith(root);
    const recorded: EditScope = { layer: 0, frame: 0, levels };
    const inside = levelContent(root, levels)!;
    const placed: PlacedSelection = { layer: 0, frame: 0, lifted: selectAll(inside.shape) };
    const out = settleRestored(doc, recorded, placed, null);
    expect(out.selection).toMatchObject({ layer: 0, frame: 0, groups: [0] });
    expect(out.selection!.lifted.floating.edges).toHaveLength(0);
    expect(frameContentAt(out.doc, 0, 0)!.elements).toEqual([redGroup]);
    // Sem scope gravado ou no mesmo nível: volta como está.
    expect(settleRestored(doc, null, placed, null)).toEqual({ doc, selection: placed });
    const same = settleRestored(doc, recorded, placed, recorded);
    expect(same.doc).toBe(doc);
    expect(same.selection).toBe(placed);
  });

  it('newGroupUndoable: só com o nível de dentro createdEmpty e ainda vazio', () => {
    const created = enterNewGroup(content(looseOval, [redGroup]), []);
    expect(newGroupUndoable(created.root, created.levels)).toBe(true);
    const drawn = replaceLevelContent(created.root, created.levels, content(rect(1, 1, 9, 9), []));
    expect(newGroupUndoable(drawn, created.levels)).toBe(false);
    expect(newGroupUndoable(created.root, [])).toBe(false);
    const entered = enterGroup(content(looseOval, [group(emptyShape())]), [], 0, null)!;
    expect(newGroupUndoable(entered.root, entered.levels)).toBe(false);
    // Dentro de outro grupo.
    const a = enterGroup(content(emptyShape(), [redGroup]), [], 0, null)!;
    const nested = enterNewGroup(a.root, a.levels);
    expect(newGroupUndoable(nested.root, nested.levels)).toBe(true);
  });
});

describe('enterScope e exitScope (no documento)', () => {
  const doc = docWith(content(looseOval, [redGroup]));
  const at = { layer: 0, frame: 0 };

  it('enterScope: entra, põe o scope, seleciona todo o conteúdo do grupo; exitScope volta com o grupo selecionado', () => {
    const entered = enterScope(doc, null, at, 0, null)!;
    expect(entered.scope).toMatchObject({ layer: 0, frame: 0 });
    expect(entered.scope.levels).toHaveLength(1);
    expect(entered.selection).toMatchObject({ layer: 0, frame: 0 });
    expect(hasShapeParts(entered.selection ? { lifted: entered.selection.lifted, groups: [] } : groupsOnly(emptyShape(), []))).toBe(true);
    const exited = exitScope(entered.doc, entered.scope, 0, entered.selection);
    expect(exited.scope).toBeNull();
    expect(exited.selection).toMatchObject({ layer: 0, frame: 0, groups: [0] });
    expect(frameContentAt(exited.doc, 0, 0)!.elements).toEqual([redGroup]);
  });

  it('enterScope: com scope, só a partir da camada e do quadro dele; sem grupo no índice dá null', () => {
    const entered = enterScope(doc, null, at, 0, null)!;
    expect(enterScope(entered.doc, entered.scope, { layer: 0, frame: 1 }, 0, null)).toBeNull();
    expect(enterScope(doc, null, at, 3, null)).toBeNull();
    expect(enterScope(doc, null, { layer: 5, frame: 0 }, 0, null)).toBeNull();
  });

  it('enterScope: seleção solta de outra camada é fundida no documento ao entrar (não se perde)', () => {
    const twoLayers: Doc = (() => {
      const l0 = doc.timelines[0]!.layers[0]!;
      return { ...doc, timelines: [{ ...doc.timelines[0]!, layers: [l0, { ...l0, id: 'l1', name: 'L1', keyframes: [{ ...l0.keyframes[0]!, shape: rect(10, 10, 50, 50), elements: [] }] }] }] };
    })();
    const moved: PlacedSelection = { layer: 1, frame: 0, lifted: moveSelection(selectAll(rect(10, 10, 50, 50)), 200, 0) };
    const out = enterScope(twoLayers, null, at, 0, moved)!;
    expect(shapeBounds(frameContentAt(out.doc, 1, 0)!.shape)).toMatchObject({ minX: 210, maxX: 250 });
  });

  it('exitScope: sair por um nível da barra volta até ele; scope null na cena', () => {
    const inner = group(rect(110, 110, 150, 150, BLUE));
    const outer = group(rect(100, 100, 300, 200), [inner]);
    const d = docWith(content(looseOval, [outer]));
    const a = enterScope(d, null, at, 0, null)!;
    const b = enterScope(a.doc, a.scope, at, 0, a.selection)!;
    expect(b.scope.levels).toHaveLength(2);
    const toOne = exitScope(b.doc, b.scope, 1, b.selection);
    expect(toOne.scope!.levels).toEqual([a.scope.levels[0]]);
    expect(toOne.selection).toMatchObject({ layer: 0, frame: 0, groups: [0] });
    const toScene = exitScope(b.doc, b.scope, 0, b.selection);
    expect(toScene.scope).toBeNull();
    expect(toScene.selection!.groups).toEqual([0]);
  });

  it('settleRestored: um passo de dentro de dois níveis, restaurado dentro do primeiro, sobe um nível', () => {
    const inner = group(rect(110, 110, 150, 150, BLUE));
    const outer = group(rect(100, 100, 300, 200), [inner]);
    const d = docWith(content(looseOval, [outer]));
    const a = enterScope(d, null, at, 0, null)!;
    const b = enterScope(a.doc, a.scope, at, 0, a.selection)!;
    const out = settleRestored(b.doc, b.scope, b.selection, a.scope);
    expect(out.selection).toMatchObject({ groups: [0] });
    expect(out.selection!.lifted.floating.edges).toHaveLength(0);
  });
});

describe('Drawing Object na edição no lugar', () => {
  const object: GroupElement = { ...group(rect(100, 100, 300, 200)), drawingObject: true };

  it('replaceLevelContent e fadeContent mantêm drawingObject (editar não vira grupo)', () => {
    const root = content(emptyShape(), [object]);
    const next = replaceLevelContent(root, [level(0)], content(rect(110, 110, 150, 150, BLUE)));
    expect(next.elements[0]!.drawingObject).toBe(true);
    // Dois níveis: o de fora é grupo comum (sem a chave), o de dentro é Drawing Object.
    const outer = group(emptyShape(), [object]);
    const deep = replaceLevelContent(content(emptyShape(), [outer]), [level(0), level(0)], content(rect(1, 1, 5, 5, GREEN)));
    expect('drawingObject' in deep.elements[0]!).toBe(false);
    expect(deep.elements[0]!.elements[0]!.drawingObject).toBe(true);
    const faded = fadeContent(root);
    expect(faded.elements[0]!.drawingObject).toBe(true);
    expect(fadeContent(content(emptyShape(), [redGroup])).elements[0]).not.toHaveProperty('drawingObject');
  });

  it('enterGroup num Drawing Object: nada selecionado (num grupo, tudo); exitLevels seleciona o objeto; objeto que ficou vazio some', () => {
    const root = content(looseOval, [redGroup, object]);
    const inObject = enterGroup(root, [], 1, null)!;
    expect(inObject.selection).toBeNull();
    expect(inObject.levels).toEqual([level(1)]);
    // Num grupo comum, o conteúdo todo.
    expect(enterGroup(root, [], 0, null)!.selection).not.toBeNull();
    // Entrar num Drawing Object solta a parte solta da seleção atual, como num grupo.
    const moved: FrameSelection = { lifted: moveSelection(selectAll(looseOval), 10, 0), groups: [] };
    const released = enterGroup(root, [], 1, moved)!;
    expect(shapeBounds(released.root.shape)!.minX).toBe(shapeBounds(looseOval)!.minX + 10);
    expect(released.selection).toBeNull();
    // Sair seleciona o objeto editado.
    const out = exitLevels(inObject.root, inObject.levels, 0, null);
    expect(out.selection).toMatchObject({ groups: [1] });
    expect(out.root.elements[1]!.drawingObject).toBe(true);
    // Objeto que ficou vazio (Delete em tudo dentro) some ao sair; o de baixo continua.
    const emptied = replaceLevelContent(inObject.root, inObject.levels, content(emptyShape()));
    const gone = exitLevels(emptied, inObject.levels, 0, null);
    expect(gone.root.elements).toHaveLength(1);
    expect(gone.root.elements[0]).toBe(redGroup);
    expect(gone.selection).toBeNull();
  });

  it('scopeKinds: "drawingObject" no nível de um Drawing Object e "group" no de um grupo, de fora para dentro', () => {
    const inner = group(rect(110, 110, 150, 150, BLUE));
    const outerObject: GroupElement = { ...group(rect(100, 100, 300, 200), [inner]), drawingObject: true };
    const mixed = group(emptyShape(), [outerObject, object]);
    const doc = docWith(content(looseOval, [redGroup, mixed]));
    expect(scopeKinds(doc, { layer: 0, frame: 0, levels: [] })).toEqual([]);
    expect(scopeKinds(doc, { layer: 0, frame: 0, levels: [level(0)] })).toEqual(['group']);
    expect(scopeKinds(doc, { layer: 0, frame: 0, levels: [level(1)] })).toEqual(['group']);
    expect(scopeKinds(doc, { layer: 0, frame: 0, levels: [level(1), level(0)] })).toEqual(['group', 'drawingObject']);
    expect(scopeKinds(doc, { layer: 0, frame: 0, levels: [level(1), level(0), level(0)] })).toEqual(['group', 'drawingObject', 'group']);
    expect(scopeKinds(doc, { layer: 0, frame: 0, levels: [level(1), level(1)] })).toEqual(['group', 'drawingObject']);
  });
});

describe('edge enterGroup num grupo transformado', () => {
  const rot30 = rotateAbout([200, 150], 30);
  const turned: GroupElement = { ...redGroup, matrix: rot30 };

  it('edge enterGroup num grupo transformado incorpora a matriz ao conteúdo (bakeElement) antes de selecionar tudo; os grupos de dentro ficam com a matriz composta; exitLevels não devolve matriz', () => {
    const childM = scaleAbout([0, 0], 2, 1);
    const child: GroupElement = { ...group(rect(10, 10, 20, 20, BLUE)), matrix: childM };
    const outer: GroupElement = { ...group(rect(100, 100, 300, 200), [child]), matrix: rot30 };
    const root = content(looseOval, [outer]);
    const entered = enterGroup(root, [], 0, null)!;
    // O elemento do nível de fora já sem matriz, com o conteúdo posto; o de dentro com a matriz composta.
    const baked = entered.root.elements[0]!;
    expect('matrix' in baked).toBe(false);
    expect(baked.shape).toEqual(transformShape(outer.shape, rot30));
    expect(baked.elements[0]!.matrix).toEqual(compose(rot30, childM));
    expect(baked.elements[0]!.shape).toBe(child.shape);
    // A seleção ao entrar é a do conteúdo já incorporado (a forma posta e o grupo de dentro).
    const sel = entered.selection!;
    expect(shapeBounds(sel.lifted.floating)).toEqual(shapeBounds(transformShape(outer.shape, rot30)));
    expect(sel.groups).toEqual([0]);
    // A raiz de fora não é a mesma, mas o resto dela (o desenho solto) continua o mesmo objeto.
    expect(entered.root.shape).toBe(root.shape);
    // O nível editado vê o conteúdo incorporado e sem matriz no caminho.
    expect(levelContent(entered.root, entered.levels)!.shape).toBe(baked.shape);
    // Sair: a matriz não volta.
    const out = exitLevels(entered.root, entered.levels, 0, entered.selection);
    expect('matrix' in out.root.elements[0]!).toBe(false);
    // Soltar a seleção funde a forma de novo (commitSelection): a mesma geometria, não o mesmo objeto.
    expect(out.root.elements[0]!.shape).toEqual(baked.shape);
    expect(out.selection!.groups).toEqual([0]);
  });

  it('edge enterGroup num grupo transformado: a entrada não muta a raiz e o grupo sem matriz continua o mesmo objeto (a raiz também)', () => {
    const root = content(looseOval, [turned]);
    const snapshot = JSON.stringify(root);
    const entered = enterGroup(root, [], 0, null)!;
    expect(JSON.stringify(root)).toBe(snapshot);
    expect(root.elements[0]!.matrix).toBe(rot30);
    expect(entered.root).not.toBe(root);
    const plain = content(looseOval, [redGroup]);
    expect(enterGroup(plain, [], 0, null)!.root).toBe(plain);
  });

  it('edge enterGroup num Drawing Object transformado incorpora a matriz e continua Drawing Object sem seleção; num nível de dentro também', () => {
    const object: GroupElement = { ...group(rect(100, 100, 300, 200)), drawingObject: true, matrix: rot30 };
    const entered = enterGroup(content(emptyShape(), [object]), [], 0, null)!;
    expect(entered.selection).toBeNull();
    expect(entered.root.elements[0]).toMatchObject({ drawingObject: true });
    expect('matrix' in entered.root.elements[0]!).toBe(false);
    expect(entered.root.elements[0]!.shape).toEqual(transformShape(object.shape, rot30));
    // Dois níveis: o de fora já foi incorporado ao entrar, o de dentro leva a matriz composta e é incorporada ao entrar nele.
    const inner: GroupElement = { ...group(rect(110, 110, 150, 150, BLUE)), matrix: rotateAbout([130, 130], 10) };
    const outer: GroupElement = { ...group(rect(100, 100, 300, 200), [inner]), matrix: rot30 };
    const first = enterGroup(content(emptyShape(), [outer]), [], 0, null)!;
    const second = enterGroup(first.root, first.levels, 0, null)!;
    const innerBaked = levelContent(second.root, first.levels)!.elements[0]!;
    expect('matrix' in innerBaked).toBe(false);
    expect(innerBaked.shape).toEqual(transformShape(inner.shape, compose(rot30, inner.matrix!)));
  });
});

describe('planHistoryStep', () => {
  const [l0, l1, other] = [level(0), level(0), level(0)];

  it('planHistoryStep na cena: restaura qualquer passo (deeper só se gravado dentro de uma edição); pilha vazia → none', () => {
    const root = content(looseOval, [redGroup]);
    for (const direction of ['undo', 'redo'] as const) {
      expect(planHistoryStep(direction, [], [], undefined)).toEqual({ kind: 'restore', deeper: false });
      expect(planHistoryStep(direction, [l0], [], undefined)).toEqual({ kind: 'restore', deeper: true });
      expect(planHistoryStep(direction, [l0, l1], [], undefined)).toEqual({ kind: 'restore', deeper: true });
      expect(planHistoryStep(direction, undefined, [], undefined)).toEqual({ kind: 'none' });
      // Na cena não há grupo do Ctrl+G para desfazer, com ou sem raiz.
      expect(planHistoryStep(direction, undefined, [], root)).toEqual({ kind: 'none' });
    }
  });

  it('planHistoryStep dentro da edição: restaura os passos da edição atual e os de níveis de dentro já fechados (deeper); passo da cena ou de outra entrada no mesmo grupo → none', () => {
    const entered = enterGroup(content(looseOval, [redGroup]), [], 0, null)!;
    const here = entered.levels;
    for (const direction of ['undo', 'redo'] as const) {
      expect(planHistoryStep(direction, here, here, entered.root)).toEqual({ kind: 'restore', deeper: false });
      expect(planHistoryStep(direction, [...here, l1], here, entered.root)).toEqual({ kind: 'restore', deeper: true });
      // Passo da cena ou de uma entrada anterior no mesmo grupo: o Ctrl+Z para no começo da edição.
      expect(planHistoryStep(direction, [], here, entered.root)).toEqual({ kind: 'none' });
      expect(planHistoryStep(direction, [other], here, entered.root)).toEqual({ kind: 'none' });
      expect(planHistoryStep(direction, undefined, here, entered.root)).toEqual({ kind: 'none' });
    }
  });

  it('planHistoryStep: sem passo alcançável, o Ctrl+Z no grupo do Ctrl+G ainda vazio → exitNewGroup; o Ctrl+Y e o grupo já com desenho → none', () => {
    const created = enterNewGroup(content(looseOval, [redGroup]), []);
    // Pilha vazia ou só com passos da cena: o Ctrl+Z desfaz o Ctrl+G.
    expect(planHistoryStep('undo', undefined, created.levels, created.root)).toEqual({ kind: 'exitNewGroup' });
    expect(planHistoryStep('undo', [], created.levels, created.root)).toEqual({ kind: 'exitNewGroup' });
    expect(planHistoryStep('redo', undefined, created.levels, created.root)).toEqual({ kind: 'none' });
    // Um passo alcançável vence: restaura primeiro.
    expect(planHistoryStep('undo', created.levels, created.levels, created.root)).toEqual({ kind: 'restore', deeper: false });
    // Com desenho dentro, o grupo deixa de ser "do Ctrl+G ainda vazio".
    const drawn = replaceLevelContent(created.root, created.levels, content(rect(1, 1, 9, 9), []));
    expect(planHistoryStep('undo', undefined, created.levels, drawn)).toEqual({ kind: 'none' });
    // Sem a raiz do quadro (a cena) nunca há o que desfazer aqui.
    expect(planHistoryStep('undo', undefined, created.levels, undefined)).toEqual({ kind: 'none' });
  });
});

describe('camadas durante a edição', () => {
  const scope: EditScope = { layer: 1, frame: 0, levels: [level(0)] };

  it('layersAfterNudge: na edição com o lápis noutra camada volta para a do grupo e soma as linhas em ordem; com o lápis na camada do grupo e na cena devolve o mesmo objeto; não muta a entrada', () => {
    // Lápis na Layer 2 (índice 0) com o grupo na Layer 1 (índice 1): volta e as duas ficam selecionadas.
    const away = Object.freeze({ current: 0, selected: Object.freeze([0]) as readonly number[] });
    expect(layersAfterNudge(scope, away)).toEqual({ current: 1, selected: [0, 1] });
    // As linhas já selecionadas ficam, sem repetir a do grupo, em ordem.
    expect(layersAfterNudge(scope, { current: 2, selected: [2, 1] })).toEqual({ current: 1, selected: [1, 2] });
    expect(away).toEqual({ current: 0, selected: [0] });
    // O lápis já na camada do grupo e a cena: o mesmo objeto.
    const home = { current: 1, selected: [1] };
    expect(layersAfterNudge(scope, home)).toBe(home);
    expect(layersAfterNudge(null, away)).toBe(away);
  });

  it('stageLayer: a camada do grupo na edição, a do lápis na cena', () => {
    expect(stageLayer(scope, 0)).toBe(1);
    expect(stageLayer(scope, 1)).toBe(1);
    expect(stageLayer(null, 0)).toBe(0);
    expect(stageLayer(null, 3)).toBe(3);
  });
});

describe('enterScope sem destaque no meio do trecho', () => {
  const base = docWith(content(looseOval, [redGroup]));
  const layer = base.timelines[0]!.layers[0]!;
  const long: Doc = { ...base, timelines: [{ ...base.timelines[0]!, layers: [{ ...layer, keyframes: [{ ...layer.keyframes[0]!, duration: 5 }] }] }] };

  it('enterScope com o cursor no meio do trecho seleciona o conteúdo sem destaque', () => {
    const mid = enterScope(long, null, { layer: 0, frame: 2 }, 0, null)!;
    expect(mid.selection).toMatchObject({ layer: 0, frame: 2, unmarked: true });
    // No quadro do keyframe, como antes: com destaque.
    const head = enterScope(long, null, { layer: 0, frame: 0 }, 0, null)!;
    expect(head.selection).not.toBeNull();
    expect(head.selection).not.toHaveProperty('unmarked');
  });
});


describe('seleção de várias camadas', () => {
  it('enterScope solta as partes das outras camadas antes de entrar', () => {
    const groupScene = [['oval', [330, 40, 430, 120], '#0000ff', '#000000'], ['selectall'], ['group'], ['deselect'], ['layer'], ['rect', [200, 150, 400, 300], '#00ff00', '#000000']];
    const { doc } = buildFrameScene(groupScene);
    const picked = marqueeOnLayers(doc, 0, { left: 150, top: 20, right: 460, bottom: 280 }, null);
    const moved = moveStageSelection(doc, picked.selection!, 10, 0);
    // Entra no grupo da Layer 1 (índice 1): a parte solta da Layer 2 (índice 0) é fundida onde está.
    const entered = enterScopeMulti(moved.doc, null, { layer: 1, frame: 0 }, 0, moved.selection);
    expect(entered).not.toBeNull();
    const otherPart = partOn(moved.selection, 0, 0)!;
    expect(frameContentAt(entered!.doc, 0, 0)!.shape).toEqual(commitSelection(otherPart.lifted));
    expect(entered!.scope.layer).toBe(1);
  });
});
// ---- Edit > Edit Selected, Edit in Place e Edit All; a seleção de dentro lembrada por grupo ----

/** Dois retângulos soltos e separados no mesmo grupo. */
const twoRects = (): Shape => mergeShapes(rect(100, 100, 200, 180), rect(230, 100, 330, 180, BLUE));
const clickFill = (shape: Shape, p: [number, number]): FrameSelection => ({ lifted: lift(shape, partsAt(shape, p, 4, false)!), groups: [] });
const allSides = (shape: Shape) => selectAll(shape).parts;

describe('rememberSelection', () => {
  const shape = twoRects();
  const released = content(shape, [group(rect(1, 1, 9, 9)), group(rect(20, 20, 30, 30))]);

  it('rememberSelection: null → vazio; parada → as partes; tudo → undefined', () => {
    expect(rememberSelection(released, null)).toEqual({ fills: [], strokes: [], groups: [] });
    const onlyA = clickFill(shape, [150, 140]);
    const mem = rememberSelection(released, onlyA)!;
    expect(mem.fills.length).toBeGreaterThan(0);
    expect(mem.fills.length).toBeLessThan(allSides(shape).fills.size);
    expect(mem.groups).toEqual([]);
    // Os grupos selecionados entram.
    expect(rememberSelection(released, { lifted: lift(shape, noParts()), groups: [1] })!.groups).toEqual([1]);
    // Tudo selecionado: sem memória (o grupo fica como um recém-criado).
    expect(rememberSelection(released, selectAllContent(released))).toBeUndefined();
  });

  it('rememberSelection: forma solta inteira movida → tudo da forma; parte movida → só os elementos', () => {
    const whole = selectAll(shape);
    const moved: FrameSelection = { lifted: moveSelection(whole, 7, 0), groups: [0] };
    const movedRelease = content(commitSelection(moved.lifted), [...released.elements]);
    const mem = rememberSelection(movedRelease, moved);
    // Tudo da forma + um dos dois elementos: não é "tudo".
    expect(mem!.fills.length).toBe(allSides(movedRelease.shape).fills.size);
    expect(mem!.groups).toEqual([0]);
    const part = clickFill(shape, [150, 140]);
    const partMoved: FrameSelection = { lifted: moveSelection(part.lifted, 7, 0), groups: [1] };
    const partRelease = content(commitSelection(partMoved.lifted), [...released.elements]);
    expect(rememberSelection(partRelease, partMoved)).toEqual({ fills: [], strokes: [], groups: [1] });
  });
});

describe('enteringSelection', () => {
  const shape = twoRects();
  const baseGroup = group(shape, [group(rect(1, 1, 9, 9))]);

  it('enteringSelection: sem memória → tudo; com memória → ela, validada', () => {
    const all = enteringSelection(baseGroup, baseGroup)!;
    expect(all.groups).toEqual([0]);
    expect(all.lifted.parts.fills.size).toBe(allSides(shape).fills.size);
    const mem = rememberSelection({ shape, elements: baseGroup.elements }, clickFill(shape, [150, 140]))!;
    const g = { ...baseGroup, lastSelection: mem };
    const sel = enteringSelection(g, g)!;
    expect(sel.groups).toEqual([]);
    expect(shapeBounds(sel.lifted.floating)).toMatchObject({ minX: 100, maxX: 200 });
    // Nada lembrado: null. Índices fora do alcance e lados sem preenchimento saem.
    expect(enteringSelection({ ...baseGroup, lastSelection: { fills: [], strokes: [], groups: [] } }, baseGroup)).toBeNull();
    const bad = { ...baseGroup, lastSelection: { fills: ['99L'], strokes: [99], groups: [5] } };
    expect(enteringSelection(bad, bad)).toBeNull();
  });

  it('enteringSelection: matriz espelhada troca L e R; aresta colapsada descarta a parte solta; Drawing Object → null', () => {
    const only = group(rect(100, 100, 200, 180, RED, null));
    const side = only.shape.edges.findIndex((e) => e.left || e.right);
    const key = only.shape.edges[side]!.left ? `${side}L` : `${side}R`;
    const g: GroupElement = { ...only, matrix: scaleAbout([0, 0], -1, 1), lastSelection: { fills: [key], strokes: [], groups: [] } };
    const baked = bakeElement(g) as GroupElement;
    const sel = enteringSelection(g, baked)!;
    const flipped = key.endsWith('L') ? `${side}R` : `${side}L`;
    expect([...sel.lifted.parts.fills]).toEqual([flipped]);
    // Contagem de arestas diferente: a parte solta é descartada.
    const collapsed = { ...baked, shape: { edges: baked.shape.edges.slice(1) } };
    expect(enteringSelection(g, collapsed)).toBeNull();
    // Drawing Object nunca lembra (nem com a memória forjada).
    const dobj: GroupElement = { ...baseGroup, drawingObject: true, lastSelection: { fills: [], strokes: [], groups: [0] } };
    expect(enteringSelection(dobj, dobj)).toBeNull();
  });
});

describe('enterGroup/exitLevels', () => {
  const shape = twoRects();
  const inner = group(rect(110, 110, 150, 150, BLUE));
  const g = group(shape, [inner]);

  it('sair grava lastSelection e a próxima entrada a mostra; tudo selecionado não grava a chave', () => {
    const root = content(looseOval, [g]);
    const a = enterGroup(root, [], 0, null)!;
    // Tudo selecionado ao sair: o grupo fica sem a chave.
    expect(exitLevels(a.root, a.levels, 0, a.selection).root).toEqual(a.root);
    expect(exitLevels(a.root, a.levels, 0, a.selection).root.elements[0]).not.toHaveProperty('lastSelection');
    // Nada selecionado ao sair: a próxima entrada começa sem nada.
    const none = exitLevels(a.root, a.levels, 0, null);
    expect(none.root.elements[0]!.lastSelection).toEqual({ fills: [], strokes: [], groups: [] });
    expect(enterGroup(none.root, [], 0, null)!.selection).toBeNull();
    // Só A: a próxima entrada mostra só A.
    const onlyA = clickFill(shape, [150, 140]);
    const out = exitLevels(a.root, a.levels, 0, onlyA);
    const again = enterGroup(out.root, [], 0, null)!;
    expect(shapeBounds(again.selection!.lifted.floating)).toMatchObject({ minX: 100, maxX: 200 });
    // O grupo antigo não foi mutado.
    expect(a.root.elements[0]).not.toHaveProperty('lastSelection');
  });

  it('reselect devolve A e B ao sair e só é gravado quando não é [index]', () => {
    const b = group(rect(400, 10, 420, 30));
    const root = content(looseOval, [g, b]);
    const two = enterGroup(root, [], 1, null, [0, 1])!;
    expect(two.levels[0]).toEqual({ index: 1, createdEmpty: false, reselect: [0, 1] });
    expect(exitLevels(two.root, two.levels, 0, two.selection).selection!.groups).toEqual([0, 1]);
    const one = enterGroup(root, [], 1, null, [1])!;
    expect(one.levels[0]).toEqual({ index: 1, createdEmpty: false });
    expect(exitLevels(one.root, one.levels, 0, one.selection).selection!.groups).toEqual([1]);
  });

  it('aninhado: o de fora lembra o grupo de dentro selecionado', () => {
    const root = content(emptyShape(), [g]);
    const a = enterGroup(root, [], 0, null)!;
    const b = enterGroup(a.root, a.levels, 0, null)!;
    const out = exitLevels(b.root, b.levels, 0, b.selection);
    expect(out.root.elements[0]!.lastSelection).toEqual({ fills: [], strokes: [], groups: [0] });
    const again = enterGroup(out.root, [], 0, null)!;
    expect(again.selection!.groups).toEqual([0]);
    expect(hasShapeParts(again.selection!)).toBe(false);
  });

  it('grupo vazio com reselect sai da lista e os outros voltam selecionados (índices descem um)', () => {
    const empty = group(emptyShape());
    const b = group(rect(400, 10, 420, 30));
    const c = group(rect(500, 10, 520, 30));
    const root = content(emptyShape(), [b, empty, c]);
    const e = enterGroup(root, [], 1, null, [0, 1, 2])!;
    const out = exitLevels(e.root, e.levels, 0, null);
    expect(out.root.elements).toEqual([b, c]);
    expect(out.selection!.groups).toEqual([0, 1]);
  });
});

describe('Drawing Object não lembra', () => {
  it('exitLevels não grava lastSelection num Drawing Object; enterGroup com memória forjada entra sem nada', () => {
    const dobj: GroupElement = { ...group(rect(10, 10, 60, 60)), drawingObject: true };
    const root = content(emptyShape(), [dobj]);
    const a = enterGroup(root, [], 0, null)!;
    expect(a.selection).toBeNull();
    const out = exitLevels(a.root, a.levels, 0, selectAllContent(levelContent(a.root, a.levels)!));
    expect(out.root.elements[0]).not.toHaveProperty('lastSelection');
    const forged = content(emptyShape(), [{ ...dobj, lastSelection: { fills: [], strokes: [], groups: [] } }]);
    expect(enterGroup(forged, [], 0, null)!.selection).toBeNull();
    expect(out.selection!.groups).toEqual([0]);
  });
});

describe('Edit All', () => {
  it('exitLevels(…, 0, …) de dois níveis entrados pelo menu: cena, reselect do primeiro nível', () => {
    const inner = group(rect(110, 110, 150, 150, BLUE));
    const outer = group(rect(100, 100, 300, 200), [inner]);
    const other = group(rect(400, 10, 420, 30));
    const root = content(emptyShape(), [outer, other]);
    const b = enterGroup(root, [], 0, null, [0, 1])!;
    const c = enterGroup(b.root, b.levels, 0, null, [0])!;
    expect(b.levels[0]!.reselect).toEqual([0, 1]);
    const out = exitLevels(c.root, c.levels, 0, c.selection);
    expect(out.levels).toEqual([]);
    // O primeiro nível foi entrado com A e B selecionados (Edit in Place): os dois voltam.
    expect(out.selection!.groups).toEqual([0, 1]);
    // De dois níveis para um: só o grupo de dentro, no conteúdo do de fora.
    const toOne = exitLevels(c.root, c.levels, 1, c.selection);
    expect(toOne.levels).toEqual([b.levels[0]]);
    expect(toOne.selection!.groups).toEqual([0]);
  });
});

describe('forgetContentSelections', () => {
  it('tira lastSelection dos grupos selecionados e dos de dentro; sem memória devolve o mesmo doc', () => {
    const mem = { fills: [], strokes: [], groups: [] };
    const inner: GroupElement = { ...group(rect(110, 110, 150, 150, BLUE)), lastSelection: mem };
    const outer: GroupElement = { ...group(rect(100, 100, 300, 200), [inner]), lastSelection: mem };
    const untouched: GroupElement = { ...group(rect(400, 10, 420, 30)), lastSelection: mem };
    const doc = docWith(content(looseOval, [outer, untouched]));
    const sel = { layer: 0, frame: 0, lifted: lift(emptyShape(), noParts()), groups: [0] } as PlacedSelection;
    const out = forgetContentSelections(doc, sel);
    const els = frameContentAt(out, 0, 0)!.elements;
    expect(els[0]).not.toHaveProperty('lastSelection');
    expect(els[0]!.elements[0]).not.toHaveProperty('lastSelection');
    expect(els[1]!.lastSelection).toEqual(mem);
    // Nada para esquecer: o mesmo documento.
    expect(forgetContentSelections(out, sel)).toBe(out);
    expect(forgetContentSelections(doc, null)).toBe(doc);
  });
});

describe('editMenuTarget e editMenuState', () => {
  const a = group(rect(100, 100, 200, 180));
  const b = group(rect(230, 100, 330, 180, BLUE));
  const dobj: GroupElement = { ...group(rect(400, 10, 420, 30)), drawingObject: true };
  const loose = rect(10, 10, 60, 60);
  const c = content(loose, [a, b, dobj]);
  const picked = (groups: number[], parts = false): FrameSelection => ({ lifted: parts ? selectAll(loose) : lift(loose, noParts()), groups });

  it('editMenuTarget: Edit Selected só com um grupo comum; Edit in Place pelo de menor índice e entra no de maior; parte solta, Drawing Object embaixo, nada → null', () => {
    expect(editMenuTarget(c, picked([0]), 'editSelected')).toEqual({ index: 0, reselect: [0] });
    expect(editMenuTarget(c, picked([0]), 'editInPlace')).toEqual({ index: 0, reselect: [0] });
    expect(editMenuTarget(c, picked([0, 1]), 'editSelected')).toBeNull();
    expect(editMenuTarget(c, picked([0, 1]), 'editInPlace')).toEqual({ index: 1, reselect: [0, 1] });
    // Grupo comum embaixo e Drawing Object em cima: entra no de cima.
    expect(editMenuTarget(c, picked([1, 2]), 'editInPlace')).toEqual({ index: 2, reselect: [1, 2] });
    // Drawing Object embaixo, sozinho ou com outro: desabilitado.
    expect(editMenuTarget(c, picked([2]), 'editSelected')).toBeNull();
    expect(editMenuTarget(c, picked([2]), 'editInPlace')).toBeNull();
    const dobjBelow = content(loose, [dobj, a]);
    expect(editMenuTarget(dobjBelow, picked([0, 1]), 'editInPlace')).toBeNull();
    // Parte solta selecionada (ela fica sempre embaixo) e nada selecionado.
    expect(editMenuTarget(c, picked([0], true), 'editSelected')).toBeNull();
    expect(editMenuTarget(c, picked([0, 1], true), 'editInPlace')).toBeNull();
    expect(editMenuTarget(c, null, 'editInPlace')).toBeNull();
    expect(editMenuTarget(c, picked([]), 'editSelected')).toBeNull();
  });

  it('editMenuState: content null desabilita os dois primeiros; Edit All = editing ou camada atual bloqueada', () => {
    expect(editMenuState(c, picked([0]), false, false)).toEqual({ editSelected: true, editInPlace: true, editAll: false });
    expect(editMenuState(c, picked([0, 1]), false, false)).toEqual({ editSelected: false, editInPlace: true, editAll: false });
    expect(editMenuState(null, picked([0]), false, false)).toEqual({ editSelected: false, editInPlace: false, editAll: false });
    expect(editMenuState(c, null, true, false)).toEqual({ editSelected: false, editInPlace: false, editAll: true });
    expect(editMenuState(c, picked([0]), true, false)).toEqual({ editSelected: true, editInPlace: true, editAll: true });
    expect(editMenuState(c, null, false, true).editAll).toBe(true);
    expect(EDIT_MENU_LABELS).toEqual({ editSelected: 'Edit Selected', editInPlace: 'Edit in Place', editAll: 'Edit All' });
  });
});

describe('entrar e sair pelo menu não grava passo (replay)', () => {
  const MENU: Record<string, [number, number]> = { 'Edit Selected': [150, 416], 'Edit in Place': [150, 438], 'Edit All': [150, 460] };
  const steps = [['rect', [100, 100, 300, 200], '#ff0000', '#000000'], ['selectall'], ['group'], ['deselect'], ['oval', [260, 160, 440, 300], '#00ff00', '#000000']] as GroupUiScenario['steps'];
  const run = (actions: Record<string, unknown>[]) =>
    replayGroupScenario({ steps, toolbar: { fill: '#0000ff', stroke: '#000000' }, actions }, { menuItems: MENU, editBar: { back: [18, 265], crumbs: [[70, 265], [150, 265]] } });
  const ctrlZ = { key: 'Z', ctrl: true };
  const edit = (label: string) => ({ clickWindow: MENU[label] });

  it('Ctrl+Z logo depois de Edit Selected não sai nem desfaz nada (depth 1)', () => {
    const r = run([{ click: [150, 150] }, edit('Edit Selected'), { probe: 'in' }, ctrlZ, { probe: 'z' }]);
    expect(r.editProbes.in!.depth).toBe(1);
    expect(r.editProbes.z!.depth).toBe(1);
    expect(r.levels).toHaveLength(1);
  });

  it('depois de desenhar dentro e sair por Edit All, um Ctrl+Z tira o desenho de dentro sem voltar para a edição, com o grupo selecionado', () => {
    const r = run([{ click: [150, 150] }, edit('Edit Selected'), { key: 'O' }, { path: [[200, 130], [380, 260]] }, { key: 'V' }, edit('Edit All'), { probe: 'out' }, ctrlZ, { probe: 'z' }]);
    expect(r.editProbes.out!.depth).toBe(0);
    expect(r.editProbes.z!.depth).toBe(0);
    expect(r.editProbes.z!.rect).not.toBeNull();
    expect(r.probes.z!.groups).toHaveLength(1);
    // O grupo voltou a ter só o retângulo (10 arestas a menos que com o oval).
    expect(r.content.elements[0]!.shape.edges.length).toBeLessThan(10);
  });

  it('Edit in Place + Edit All sem nada no meio deixam o Ctrl+Z desfazer o passo de antes da entrada', () => {
    const r = run([{ click: [400, 260], double: true }, { vk: 39 }, { click: [500, 380] }, { click: [150, 150] }, edit('Edit in Place'), edit('Edit All'), ctrlZ, { probe: 'z' }]);
    // O passo gravado antes da entrada (a seta no oval) é o desfeito; o grupo continua na cena.
    expect(r.editProbes.z!.depth).toBe(0);
    expect(r.content.elements).toHaveLength(1);
    // O oval solto voltou ao lugar de antes da seta (o Ctrl+Z desfez o passo da cena, não a entrada).
    expect(shapeBounds(r.content.shape)!.minX).toBe(260);
  });
});

describe('esmaecido com alfa', () => {
  it('fadeColor mantém o alfa (#ff000080 → #ff808080)', () => {
    expect(fadeColor('#ff000080')).toBe('#ff808080');
    expect(fadeColor('#00ff0000')).toBe('#80ff8000');
  });
});

// ---- Edit Multiple Frames ----
import { buildFrameScene as scene0062 } from './frameScenario';
import { editBackdrop as backdrop0062, enterScope as enter0062 } from './editInPlace';
import { multiFrameView } from './multiFrame';

const EMF_ALL = { mode: 'off', before: 5, after: 5, anchor: null, editMultiple: true } as const;

describe('editBackdrop com a vista de vários quadros', () => {
  it('editBackdrop com a vista de vários quadros: os outros keyframes da camada do grupo antes e depois do caminho, as outras camadas com todos os keyframes', () => {
    // Layer 1 (embaixo): keyframes 1, 2 e 3 (um quadrado cada, o 2 num grupo); Layer 2 (em cima): um quadrado só nos quadros 1-3.
    const doc = scene0062([
      ['rect', [10, 100, 60, 150], '#ff0000', null],
      ['keyframe', 2],
      ['rect', [100, 100, 150, 150], '#00ff00', null],
      ['selectall'],
      ['group'],
      ['keyframe', 3],
      ['rect', [190, 100, 240, 150], '#0000ff', null],
      ['frame', 1],
      ['layer'],
      ['rect', [10, 200, 60, 250], '#00aa00', null],
    ]).doc;
    const layers = doc.timelines[0]!.layers;
    const entered = enter0062(doc, null, { layer: 1, frame: 1 }, 0, null)!;
    const plain = backdrop0062(entered.doc, entered.scope);
    const view = multiFrameView(entered.doc.timelines[0]!, 1, EMF_ALL)!;
    expect(view.drawn).toEqual([[1], [0, 1, 2]]);
    const multi = backdrop0062(entered.doc, entered.scope, view);
    // O keyframe 1 da camada do grupo vai antes do caminho, o 3 depois e a Layer 2 inteira por cima.
    expect(multi.below.length).toBe(plain.below.length + 1);
    expect(multi.above.length).toBe(plain.above.length + 1);
    expect(multi.below.some((c) => c.shape === layers[1]!.keyframes[0]!.shape)).toBe(true);
    expect(multi.above.some((c) => c.shape === layers[1]!.keyframes[2]!.shape)).toBe(true);
    // As camadas de cima ficam por último.
    expect(multi.above.at(-1)!.shape).toBe(layers[0]!.keyframes[0]!.shape);
  });
});

describe('editBackdrop com a vista de vários quadros e camada travada', () => {
  it('editBackdrop com a vista de vários quadros: a camada travada em volta aparece como com o modo desligado, no quadro do cursor, interpolada, também quando o grupo é de outro keyframe', () => {
    // Layer 1 (embaixo): um grupo no quadro 1 e outro desenho no 2; Layer 2 (em cima, travada): Shape Tween do quadro 1 ao 5.
    const doc = scene0062([
      ['rect', [10, 100, 60, 150], '#ff0000', null],
      ['selectall'],
      ['group'],
      ['keyframe', 2],
      ['frame', 1],
      ['layer'],
      ['rect', [10, 200, 60, 250], '#00aa00', null],
      ['keyframe', 5],
      ['rect', [400, 200, 450, 250], '#00aa00', null],
      ['tween', 1],
      ['frame', 1],
    ]).doc;
    const entered = enter0062(doc, null, { layer: 1, frame: 0 }, 0, null)!;
    const t = entered.doc.timelines[0]!;
    const locked: Doc = { ...entered.doc, timelines: [{ ...t, layers: t.layers.map((l, i) => (i === 0 ? { ...l, locked: true } : l)) }] };
    // Cursor no quadro 3 (índice 2): o drawn da travada é o próprio quadro, e o grupo editado é o do quadro 1.
    const view = multiFrameView(locked.timelines[0]!, 2, EMF_ALL)!;
    expect(view.drawn[0]).toEqual([2]);
    const { above } = backdrop0062(locked, entered.scope, view);
    expect(above.length).toBeGreaterThan(0);
    const around = above.at(-1)!;
    const left = shapeBounds(around.shape)!.minX;
    expect(left).toBeGreaterThan(100);
    expect(left).toBeLessThan(300);
    expect(around.shape).toEqual(backdrop0062(locked, { ...entered.scope, frame: 2 }).above.at(-1)!.shape);
  });
});
