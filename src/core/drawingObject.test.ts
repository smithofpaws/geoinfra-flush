import { combineStageEnabled, combineStageObjects } from './drawingObject';
import { describe, expect, it } from 'vitest';
import { scaleAbout } from './affine';
import { createDocument, frameContentAt, setFrameContent, type Doc, type FrameContent, type GroupElement } from './document';
import {
  DRAWING_OBJECT_HIGHLIGHT_COLOR,
  COMBINE_COMMANDS,
  addDrawingObject,
  combineEnabled,
  combineObjects,
  deleteEnvelopeEnabled,
  deleteEnvelopeOnFrame,
  drawIntoObject,
  drawObjectOnLayer,
  eraseContent,
  eraseOnLayers,
  FACTORY_HIGHLIGHT_COLORS,
  highlightColor,
  stageHighlightColor,
  isDrawingObject,
  paintContent,
  paintSummary,
  penSegmentPlace,
  propertiesPanel,
  propertiesTarget,
  setObjectShape,
  type CombineCommand,
} from './drawingObject';
import { GROUP_HIGHLIGHT_COLOR, bakeElement, groupBounds, groupsOnly, selectAllContent, type FrameSelection } from './group';
import { emptyHistory, record, undo } from './history';
import { inkBottle, paintBucket } from './paint';
import { lift, marqueeSelect, noParts, selectAll } from './selection';
import { penInput, penSegmentShape, type PenPath, type PlacedPen } from './pen';
import { PROPERTIES_TOOLS } from './tools';
import { cleanupShape, emptyShape, fillAt, mergeShapes, ovalShape, rectangleShape, sameStroke, shapeBounds, type Rect, type Shape, type Stroke } from './shape';
import { buildFrameScene } from './frameScenario';
import { marqueeOnLayers, selectAllOnLayers, stageElementCount, stageSelectionBox } from './multiLayer';
import { partOn, stageParts } from './selection';
import { DEFAULT_ERASER_OPTIONS as ERASER_DEFAULTS } from './eraser';
import { stagePropertiesTarget, eraseOnLayers as eraseMulti } from './drawingObject';
import { multiFrameScene } from './multiFrameScenario';

const RED = { color: '#ff0000' };
const BLUE = { color: '#0000ff' };
const BLACK = { color: '#000000', thickness: 1 };

const rect = (left: number, top: number, right: number, bottom: number, fill = RED, stroke: typeof BLACK | null = BLACK): Shape => rectangleShape({ left, top, right, bottom }, fill, stroke);
const oval = (r: Rect, fill = BLUE, stroke: typeof BLACK | null = BLACK): Shape => ovalShape(r, fill, stroke);
const group = (shape: Shape, elements: GroupElement[] = []): GroupElement => ({ kind: 'group', shape, elements });
const object = (shape: Shape): GroupElement => ({ kind: 'group', shape, elements: [], drawingObject: true });
const content = (shape: Shape, elements: GroupElement[] = []): FrameContent => ({ shape, elements });
const docWith = (c: FrameContent): Doc => setFrameContent(createDocument(), 0, 0, c);

describe('highlightColor e isDrawingObject', () => {
  it('highlightColor: #605ca8 para Drawing Object e #1cbbb4 para grupo (amostras)', () => {
    expect(DRAWING_OBJECT_HIGHLIGHT_COLOR).toBe('#605ca8');
    expect(GROUP_HIGHLIGHT_COLOR).toBe('#1cbbb4');
    expect(highlightColor(object(rect(0, 0, 10, 10)))).toBe('#605ca8');
    expect(highlightColor(group(rect(0, 0, 10, 10)))).toBe('#1cbbb4');
    expect(isDrawingObject(object(rect(0, 0, 10, 10)))).toBe(true);
    expect(isDrawingObject(group(rect(0, 0, 10, 10)))).toBe(false);
  });
});

describe('stageHighlightColor', () => {
  const bitmap = { ...group(rect(0, 0, 10, 10)), bitmap: {} as never };
  const instance = { ...group(rect(0, 0, 10, 10)), instance: {} as never };
  const factory = { useLayerColor: false, highlight: FACTORY_HIGHLIGHT_COLORS };

  it('as amostras de fábrica são as do original e a cor do destaque sai da amostra do tipo (bitmap → Other elements, instância → Symbols)', () => {
    expect(FACTORY_HIGHLIGHT_COLORS).toEqual({ drawingObjects: '#605ca8', drawingPrimitives: '#a863a8', groups: '#1cbbb4', symbols: '#00a8ff', otherElements: '#0066ff' });
    expect(FACTORY_HIGHLIGHT_COLORS).toEqual({ drawingObjects: DRAWING_OBJECT_HIGHLIGHT_COLOR, drawingPrimitives: '#a863a8', groups: GROUP_HIGHLIGHT_COLOR, symbols: '#00a8ff', otherElements: '#0066ff' });
    const custom = { drawingObjects: '#010101', drawingPrimitives: '#020202', groups: '#ff0000', symbols: '#0000ff', otherElements: '#00ff00' };
    const p = { useLayerColor: false, highlight: custom };
    expect(stageHighlightColor(group(rect(0, 0, 10, 10)), p, '#4fff4f')).toBe('#ff0000');
    expect(stageHighlightColor(instance, p, '#4fff4f')).toBe('#0000ff');
    expect(stageHighlightColor(bitmap, p, '#4fff4f')).toBe('#00ff00');
    expect(stageHighlightColor(object(rect(0, 0, 10, 10)), p, '#4fff4f')).toBe('#010101');
  });

  it('Use layer color pinta todos os tipos na cor de contorno da camada', () => {
    const p = { useLayerColor: true, highlight: FACTORY_HIGHLIGHT_COLORS };
    for (const e of [group(rect(0, 0, 10, 10)), object(rect(0, 0, 10, 10)), instance, bitmap]) expect(stageHighlightColor(e, p, '#4fff4f')).toBe('#4fff4f');
  });

  it('highlightColor continua igual ao de hoje (amostras de fábrica, sem a cor da camada)', () => {
    for (const e of [group(rect(0, 0, 10, 10)), object(rect(0, 0, 10, 10)), instance, bitmap]) expect(highlightColor(e)).toBe(stageHighlightColor(e, factory, ''));
    expect(highlightColor(instance)).toBe('#00a8ff');
    expect(highlightColor(bitmap)).toBe('#0066ff');
  });
});

describe('desenhar um Drawing Object', () => {
  it('addDrawingObject: forma nova no topo de elements como Drawing Object, sem fundir com o solto nem com outro objeto da mesma cor, selecionada; não muta a entrada', () => {
    const loose = rect(50, 50, 150, 150);
    const first = object(rect(100, 100, 300, 200));
    const before = content(loose, [first]);
    const snapshot = JSON.stringify(before);
    // Oval da mesma cor que o retângulo do objeto de baixo, cruzando os dois.
    const drawn = oval({ left: 200, top: 120, right: 400, bottom: 280 }, RED);
    const edit = addDrawingObject(before, drawn)!;
    expect(edit.content.elements).toHaveLength(2);
    expect(edit.content.elements[0]).toBe(first);
    expect(edit.content.shape).toBe(loose);
    const added = edit.content.elements[1]!;
    expect(added).toMatchObject({ kind: 'group', drawingObject: true, elements: [] });
    // Não fundiu: o oval inteiro (8 arestas) e o retângulo inteiro (4 arestas).
    expect(added.shape.edges).toHaveLength(8);
    expect(first.shape.edges).toHaveLength(4);
    expect(added.shape).toEqual(mergeShapes(emptyShape(), drawn));
    expect(edit.selection!.groups).toEqual([1]);
    expect(edit.selection!.lifted.floating.edges).toHaveLength(0);
    // Imutável.
    expect(JSON.stringify(before)).toBe(snapshot);
    expect(before.elements).toHaveLength(1);
  });

  it('addDrawingObject: forma sem arestas → null', () => {
    expect(addDrawingObject(content(emptyShape()), emptyShape())).toBeNull();
  });

  it('addDrawingObject: com grupos na pilha o objeto vai por cima de todos, na ordem de criação', () => {
    const edit = addDrawingObject(content(emptyShape(), [group(rect(0, 0, 10, 10)), object(rect(20, 0, 30, 10))]), rect(40, 0, 50, 10))!;
    expect(edit.content.elements.map((e) => e.drawingObject === true)).toEqual([false, true, true]);
    expect(edit.selection!.groups).toEqual([2]);
  });

  it('drawObjectOnLayer: camada travada ou quadro além do fim → null; senão o documento novo, o índice e a seleção', () => {
    const doc = docWith(content(rect(10, 10, 20, 20), [object(rect(100, 100, 200, 200))]));
    const drawn = rect(300, 100, 400, 200);
    const out = drawObjectOnLayer(doc, 0, 0, drawn)!;
    expect(out.index).toBe(1);
    expect(frameContentAt(out.doc, 0, 0)!.elements).toHaveLength(2);
    expect(frameContentAt(out.doc, 0, 0)!.elements[1]!.drawingObject).toBe(true);
    expect(out.selection.groups).toEqual([1]);
    expect(frameContentAt(doc, 0, 0)!.elements).toHaveLength(1);
    // Os mesmos casos em que o drawOnLayer recusa.
    const layers = doc.timelines[0]!.layers;
    const locked: Doc = { ...doc, timelines: [{ ...doc.timelines[0]!, layers: [{ ...layers[0]!, locked: true }] }] };
    expect(drawObjectOnLayer(locked, 0, 0, drawn)).toBeNull();
    expect(drawObjectOnLayer(doc, 0, 5, drawn)).toBeNull();
    expect(drawObjectOnLayer(doc, 0, 0, emptyShape())).toBeNull();
    expect(drawObjectOnLayer(doc, 3, 0, drawn)).toBeNull();
  });

  it('drawIntoObject: o segmento seguinte da Pen funde dentro do mesmo objeto (2 arestas) e o resto não muda', () => {
    const stroke = { color: '#000000', thickness: 1 };
    const seg1 = penSegmentShape([[30, 30], [30, 30], [150, 45], [150, 45]], stroke)!;
    const seg2 = penSegmentShape([[150, 45], [150, 45], [250, 30], [250, 30]], stroke)!;
    const loose = rect(0, 100, 10, 110);
    const other = group(rect(300, 300, 320, 320));
    const first = addDrawingObject(content(loose, [other]), seg1)!;
    const before = first.content;
    const next = drawIntoObject(before, 1, seg2);
    expect(next.shape).toBe(loose);
    expect(next.elements[0]).toBe(other);
    expect(next.elements[1]!.drawingObject).toBe(true);
    expect(next.elements[1]!.shape.edges).toHaveLength(2);
    expect(next.elements[1]!.shape).toEqual(mergeShapes(before.elements[1]!.shape, seg2));
    // Imutável.
    expect(before.elements[1]!.shape.edges).toHaveLength(1);
  });
});

describe('desfazer o desenho', () => {
  interface Snapshot {
    doc: Doc;
    sel: FrameSelection | null;
    pen: PlacedPen | null;
  }

  it('desenhar um Drawing Object é um passo: record + undo devolve o quadro sem ele e a seleção de antes', () => {
    const loose = rect(10, 10, 20, 20);
    const selectedBefore = groupsOnly(loose, []);
    const doc = docWith(content(loose, [object(rect(100, 100, 200, 200))]));
    const history = record(emptyHistory<Snapshot>(), { doc, sel: selectedBefore, pen: null });
    const drawn = drawObjectOnLayer(doc, 0, 0, oval({ left: 150, top: 150, right: 250, bottom: 250 }))!;
    expect(frameContentAt(drawn.doc, 0, 0)!.elements).toHaveLength(2);
    const back = undo(history, { doc: drawn.doc, sel: drawn.selection, pen: null })!;
    expect(back.present.doc).toBe(doc);
    expect(frameContentAt(back.present.doc, 0, 0)!.elements).toHaveLength(1);
    expect(back.present.sel).toBe(selectedBefore);
  });

  it('Pen com Object Drawing: o passo do primeiro segmento guarda o caminho sem objeto, o do segundo com object; undo do segundo deixa o objeto com um segmento', () => {
    const stroke = { color: '#000000', thickness: 1 };
    let doc = docWith(content(emptyShape()));
    let history = emptyHistory<Snapshot>();
    let path: PenPath | null = null;
    // O objeto do caminho aberto (o `object` do PlacedPen do App).
    let object: number | undefined;
    const placed = (p: PenPath): PlacedPen => ({ layer: 0, frame: 0, path: p, ...(object !== undefined ? { object } : {}) });
    const click = (x: number, y: number) => {
      const down = penInput(path, { kind: 'down', p: [x, y], shift: false, alt: false, ctrl: false }, { pixel: 1, newId: 1 });
      const up = penInput(down.path, { kind: 'up', p: [x, y], shift: false, alt: false }, { pixel: 1, newId: 1 });
      path = up.path;
      if (!up.commit) return;
      const shape = penSegmentShape(up.commit.segment, stroke)!;
      // O que o App faz: o passo grava o caminho de antes (com o objeto de antes), depois o desenho entra.
      history = record(history, { doc, sel: null, pen: placed(up.commit.before) });
      if (object !== undefined) doc = setFrameContent(doc, 0, 0, drawIntoObject(frameContentAt(doc, 0, 0)!, object, shape));
      else {
        const drawn = drawObjectOnLayer(doc, 0, 0, shape)!;
        doc = drawn.doc;
        object = drawn.index;
      }
    };
    click(30, 360);
    expect(frameContentAt(doc, 0, 0)!.elements).toHaveLength(0);
    click(150, 375);
    expect(frameContentAt(doc, 0, 0)!.elements).toHaveLength(1);
    click(250, 360);
    const [objectAfter] = frameContentAt(doc, 0, 0)!.elements;
    expect(objectAfter!.shape.edges).toHaveLength(2);
    expect(history.past).toHaveLength(2);
    // O passo do primeiro segmento: sem objeto (o caminho tinha só um ponto); o do segundo: com o objeto 0.
    expect(history.past[0]!.state.pen?.object).toBeUndefined();
    expect(history.past[1]!.state.pen?.object).toBe(0);
    expect(history.past[1]!.state.pen?.path.anchors).toHaveLength(2);
    // Undo do segundo: o objeto fica com um segmento e o caminho de antes volta com o objeto.
    const back = undo(history, { doc, sel: null, pen: placed(path!) })!;
    const restored = frameContentAt(back.present.doc, 0, 0)!.elements[0]!;
    expect(restored.shape.edges).toHaveLength(1);
    expect(back.present.pen!.object).toBe(0);
    // Undo do primeiro: sem objeto e sem o segmento.
    const first = undo(back.history, back.present)!;
    expect(frameContentAt(first.present.doc, 0, 0)!.elements).toHaveLength(0);
    expect(first.present.pen!.object).toBeUndefined();
    expect(groupBounds(restored)).toEqual(shapeBounds(restored.shape));
  });
});

describe('Properties', () => {
  const MAGENTA = { color: '#ff00ff', thickness: 3 };
  /** O traço preto 1 como o Properties o resume: os cinco atributos, com os padrões do original nos que o traço não guarda. */
  const BLACK_SUMMARY = { color: '#000000', thickness: 1, cap: 'round', join: 'round', miterLimit: 3, style: 'solid', shown: expect.anything(), scale: 'normal', hinting: false };

  it('paintSummary: oval → preenchimento #0000ff, traço #000000 1; retângulo vermelho + oval azul → preenchimento mixed, traço #000000 1; sem traço → null', () => {
    const o = oval({ left: 200, top: 120, right: 400, bottom: 280 });
    expect(paintSummary([o])).toEqual({ fill: BLUE, stroke: BLACK_SUMMARY });
    expect(paintSummary([rect(100, 100, 300, 200), o])).toEqual({ fill: 'mixed', stroke: BLACK_SUMMARY });
    expect(paintSummary([oval({ left: 0, top: 0, right: 10, bottom: 10 }, BLUE, null)])).toEqual({ fill: BLUE, stroke: null });
    expect(paintSummary([rect(0, 0, 10, 10, RED, MAGENTA), o])).toEqual({ fill: 'mixed', stroke: { ...BLACK_SUMMARY, color: 'mixed', thickness: 'mixed' } });
    // Sem preenchimento (uma linha): nenhum.
    expect(paintSummary([rectangleShape({ left: 0, top: 0, right: 10, bottom: 10 }, null, BLACK)]).fill).toBeNull();
    // Duas formas com a mesma cor: comum.
    expect(paintSummary([rect(0, 0, 10, 10), rect(20, 0, 30, 10)]).fill).toEqual(RED);
    expect(paintSummary([]).fill).toBeNull();
  });

  it('paintSummary: cada atributo misturado por si (mesma cor e espessuras diferentes → cor comum e espessura mixed; Cap, Join e Miter também)', () => {
    const stroked = (s: Partial<Stroke>) => rect(0, 0, 10, 10, RED, { color: '#000000', thickness: 1, ...s });
    expect(paintSummary([stroked({}), stroked({ thickness: 3 })]).stroke).toEqual({ ...BLACK_SUMMARY, thickness: 'mixed' });
    expect(paintSummary([stroked({}), stroked({ color: '#cc0000' })]).stroke).toEqual({ ...BLACK_SUMMARY, color: 'mixed' });
    // Sem cap, join e miter o original lê round, round, 3: um Square ao lado de um sem valor é misturado.
    expect(paintSummary([stroked({}), stroked({ cap: 'square' })]).stroke).toEqual({ ...BLACK_SUMMARY, cap: 'mixed' });
    expect(paintSummary([stroked({ cap: 'round' }), stroked({})]).stroke).toEqual(BLACK_SUMMARY);
    expect(paintSummary([stroked({}), stroked({ join: 'bevel' })]).stroke).toEqual({ ...BLACK_SUMMARY, join: 'mixed' });
    expect(paintSummary([stroked({ miterLimit: 10 }), stroked({})]).stroke).toEqual({ ...BLACK_SUMMARY, miterLimit: 'mixed' });
    expect(paintSummary([stroked({ cap: 'square', join: 'miter', miterLimit: 10 })]).stroke).toMatchObject({ color: '#000000', thickness: 1, cap: 'square', join: 'miter', miterLimit: 10 });
    // Todos os atributos diferentes ao mesmo tempo.
    expect(paintSummary([stroked({}), stroked({ color: '#cc0000', thickness: 4, cap: 'none', join: 'miter', miterLimit: 8 })]).stroke).toMatchObject({
      color: 'mixed',
      thickness: 'mixed',
      cap: 'mixed',
      join: 'mixed',
      miterLimit: 'mixed',
    });
  });

  it('propertiesTarget: só o oval → drawingObject 200,120,400,280; dois objetos → caixa dos dois (100,100 280×200); grupo + objeto → group com a caixa dos dois; dois grupos comuns → null', () => {
    const ovalObject = object(oval({ left: 200, top: 120, right: 400, bottom: 280 }));
    const rectObject = object(rect(100, 100, 300, 200));
    const green = group(rect(100, 250, 200, 350, { color: '#00ff00' }));
    const other = group(rect(10, 10, 20, 20));
    const loose = rect(500, 10, 520, 30);
    const c = content(loose, [green, rectObject, ovalObject, other]);
    const pick = (...groups: number[]): FrameSelection => groupsOnly(loose, groups);
    expect(propertiesTarget(c, pick(2))).toEqual({
      kind: 'drawingObject',
      box: { minX: 200, minY: 120, maxX: 400, maxY: 280 },
      paint: { fill: BLUE, stroke: BLACK_SUMMARY },
    });
    const two = propertiesTarget(c, pick(1, 2))!;
    expect(two.kind).toBe('drawingObject');
    expect(two.box).toEqual({ minX: 100, minY: 100, maxX: 400, maxY: 280 });
    expect(two.kind === 'drawingObject' && two.paint.fill).toBe('mixed');
    // Grupo comum + objeto: Group, com a caixa dos dois.
    const both = propertiesTarget(c, pick(0, 2))!;
    expect(both.kind).toBe('group');
    expect(both.box).toEqual({ minX: 100, minY: 120, maxX: 400, maxY: 350 });
    // Um grupo comum sozinho.
    expect(propertiesTarget(c, pick(0))).toEqual({ kind: 'group', box: { minX: 100, minY: 250, maxX: 200, maxY: 350 } });
    // Dois grupos comuns: a regra (sem Properties de grupo).
    expect(propertiesTarget(c, pick(0, 3))).toBeNull();
    // Nada selecionado.
    expect(propertiesTarget(c, pick())).toBeNull();
  });

  it('propertiesTarget: parte solta → shape com selectionBox e paintSummary da parte solta e dos Drawing Objects', () => {
    const ovalObject = object(oval({ left: 200, top: 120, right: 400, bottom: 280 }, BLUE, MAGENTA));
    const rectObject = object(rect(100, 100, 300, 200));
    const green = group(rect(100, 250, 200, 350, { color: '#00ff00' }, { color: '#00cc00', thickness: 9 }));
    const loose = rect(500, 10, 520, 30);
    const c = content(loose, [green, rectObject, ovalObject]);
    const marquee = (groups: number[]): FrameSelection => ({ lifted: marqueeSelect(loose, { left: 490, top: 0, right: 530, bottom: 40 }), groups });
    // A parte solta sozinha: a caixa dela (sem traço) e os valores dela.
    expect(propertiesTarget(c, marquee([]))).toEqual({
      kind: 'shape',
      box: { minX: 500, minY: 10, maxX: 520, maxY: 30 },
      paint: { fill: RED, stroke: BLACK_SUMMARY },
    });
    // Com um grupo comum: a caixa inclui o grupo, mas os valores não (grupos comuns não contam).
    const withGroup = propertiesTarget(c, marquee([0]))!;
    expect(withGroup.kind).toBe('shape');
    expect(withGroup.box).toEqual({ minX: 100, minY: 10, maxX: 520, maxY: 350 });
    expect(withGroup.kind === 'shape' && withGroup.paint).toEqual({ fill: RED, stroke: BLACK_SUMMARY });
    // Com Drawing Objects: os valores deles entram (preenchimento misturado, cor e espessura do traço misturadas).
    const withObjects = propertiesTarget(c, marquee([1, 2]))!;
    expect(withObjects.kind === 'shape' && withObjects.paint).toEqual({ fill: 'mixed', stroke: { ...BLACK_SUMMARY, color: 'mixed', thickness: 'mixed' } });
    // Só traços da parte solta: sem preenchimento ("sem cor" na caixa); só região: sem traço.
    const strokesOnly: FrameSelection = { lifted: lift(loose, { fills: new Set(), strokes: new Set(loose.edges.map((_, i) => i)) }), groups: [] };
    expect(propertiesTarget(c, strokesOnly)).toMatchObject({ kind: 'shape', paint: { fill: null, stroke: BLACK_SUMMARY } });
    const fillsOnly: FrameSelection = { lifted: lift(loose, { fills: new Set(loose.edges.flatMap((e, i) => (e.right ? [`${i}R`] : []))), strokes: new Set() }), groups: [] };
    expect(propertiesTarget(c, fillsOnly)).toMatchObject({ kind: 'shape', paint: { fill: RED, stroke: null } });
    // Ctrl+A: forma solta e todos os elementos → shape (a regra vale também com tudo selecionado).
    const all = propertiesTarget(c, selectAllContent(c)!)!;
    expect(all.kind).toBe('shape');
    expect(all.box).toEqual({ minX: 100, minY: 10, maxX: 520, maxY: 350 });
  });
});

describe('Combine Objects', () => {
  const GREEN = { color: '#00ff00' };
  const MAGENTA = { color: '#ff00ff', thickness: 1 };
  const GREEN3 = { color: '#00ff00', thickness: 3 };
  const OVAL: Rect = { left: 200, top: 120, right: 400, bottom: 280 };
  const A = (): GroupElement => object(rect(100, 100, 300, 200));
  const B = (): GroupElement => object(oval(OVAL));
  const boxOf = (e: GroupElement) => groupBounds(e)!;
  const pick = (c: FrameContent, ...groups: number[]): FrameSelection => groupsOnly(c.shape, groups);
  const strokesOf = (s: Shape) => s.edges.map((e) => e.stroke);

  describe('Union', () => {
    it('combineObjects union: fusão na ordem da pilha com o solto primeiro, um objeto só no topo, selecionado; grupos comuns ficam no lugar e saem da seleção; não muta a entrada', () => {
      const [a, b] = [A(), B()];
      const yellow = group(rect(450, 10, 500, 60, { color: '#ffff00' }));
      const top = object(rect(20, 300, 60, 340));
      const c = content(emptyShape(), [a, yellow, b, top]);
      const snapshot = JSON.stringify(c);
      const edit = combineObjects(c, pick(c, 0, 1, 2), 'union')!;
      expect(edit.content.elements).toHaveLength(3);
      // Os que não entram ficam no lugar (mesmos objetos), e o novo vai para o fim, acima de todos.
      expect(edit.content.elements[0]).toBe(yellow);
      expect(edit.content.elements[1]).toBe(top);
      const merged = edit.content.elements[2]!;
      expect(merged).toMatchObject({ kind: 'group', drawingObject: true, elements: [] });
      expect(merged.shape).toEqual(mergeShapes(mergeShapes(emptyShape(), a.shape), b.shape));
      expect(boxOf(merged)).toEqual({ minX: 100, minY: 100, maxX: 400, maxY: 280 });
      // Só o objeto novo fica selecionado: o grupo comum sai da seleção.
      expect(edit.selection!.groups).toEqual([2]);
      expect(edit.selection!.lifted.floating.edges).toHaveLength(0);
      expect(JSON.stringify(c)).toBe(snapshot);
    });

    it('union só com forma solta: vira Drawing Object e o resto do solto fica; union de um objeto só sem parte solta → null', () => {
      const loose = rect(50, 150, 250, 350, GREEN);
      const a = A();
      // Solto sozinho: o mesmo desenho, agora num Drawing Object; o desenho solto fica vazio.
      const only = combineObjects(content(loose), { lifted: selectAll(loose), groups: [] }, 'union')!;
      expect(only.content.shape.edges).toHaveLength(0);
      expect(only.content.elements).toHaveLength(1);
      expect(only.content.elements[0]).toMatchObject({ drawingObject: true });
      expect(only.content.elements[0]!.shape).toEqual(cleanupShape(selectAll(loose).floating));
      expect(only.selection!.groups).toEqual([0]);
      // Solto + objeto: o solto primeiro, o de cima apaga o que cobre dele.
      const c = content(loose, [a]);
      const sel: FrameSelection = { lifted: selectAll(loose), groups: [0] };
      const both = combineObjects(c, sel, 'union')!;
      expect(both.content.shape).toBe(sel.lifted.rest);
      expect(both.content.elements).toHaveLength(1);
      expect(both.content.elements[0]!.shape).toEqual(mergeShapes(cleanupShape(sel.lifted.floating), a.shape));
      expect(boxOf(both.content.elements[0]!)).toEqual({ minX: 50, minY: 100, maxX: 300, maxY: 350 });
      expect(both.selection!.groups).toEqual([0]);
      // Parte solta só de uma região: o resto do solto continua solto.
      const two = rectangleShape({ left: 400, top: 10, right: 450, bottom: 60 }, GREEN, BLACK);
      const withTwo = mergeShapes(loose, two);
      const half: FrameSelection = { lifted: marqueeSelect(withTwo, { left: 380, top: 0, right: 470, bottom: 80 }), groups: [] };
      const partial = combineObjects(content(withTwo), half, 'union')!;
      expect(partial.content.shape).toBe(half.lifted.rest);
      expect(shapeBounds(partial.content.shape)).toMatchObject({ minX: 50, maxX: 250 });
      expect(boxOf(partial.content.elements[0]!)).toMatchObject({ minX: 400, maxX: 450 });
      // Um objeto só, sem parte solta: nada muda (null, sem passo). Também com um grupo junto.
      const one = content(emptyShape(), [A(), group(rect(0, 0, 10, 10))]);
      expect(combineObjects(one, pick(one, 0), 'union')).toBeNull();
      expect(combineObjects(one, pick(one, 0, 1), 'union')).toBeNull();
      expect(combineObjects(one, null, 'union')).toBeNull();
    });

    it('union com a parte solta já movida: entra no lugar novo', () => {
      const loose = rect(50, 150, 250, 350, GREEN);
      const lifted = { ...selectAll(loose), dx: 100, dy: 0 };
      const edit = combineObjects(content(loose, [A()]), { lifted, groups: [0] }, 'union')!;
      expect(boxOf(edit.content.elements[0]!)).toMatchObject({ minX: 100, maxX: 350 });
    });

    it('union junta objetos que não se tocam num objeto só com as duas partes', () => {
      const c = content(emptyShape(), [A(), object(oval({ left: 330, top: 220, right: 500, bottom: 350 }))]);
      const edit = combineObjects(c, pick(c, 0, 1), 'union')!;
      expect(edit.content.elements).toHaveLength(1);
      expect(edit.content.elements[0]!.shape.edges).toHaveLength(12);
    });

    it('union concatena os elementos de dentro dos objetos, de baixo para cima', () => {
      const inner1 = group(rect(0, 0, 5, 5));
      const inner2 = group(rect(10, 0, 15, 5));
      const c = content(emptyShape(), [{ ...A(), elements: [inner1] }, { ...B(), elements: [inner2] }]);
      const edit = combineObjects(c, pick(c, 0, 1), 'union')!;
      expect(edit.content.elements[0]!.elements).toEqual([inner1, inner2]);
    });
  });

  describe('Intersect, Punch e Crop', () => {
    const two = (a: GroupElement = A(), b: GroupElement = B()): FrameContent => content(emptyShape(), [a, b]);

    it('intersect: área comum com preenchimento e traço do de cima em todas as arestas, no lugar do de cima; sem área comum todos somem; de cima sem traço → nenhum traço', () => {
      const a = object(rect(100, 100, 300, 200, RED, GREEN3));
      const b = object(oval(OVAL, BLUE, MAGENTA));
      const unrelated = object(rect(20, 300, 60, 340));
      const c = content(emptyShape(), [a, unrelated, b]);
      const edit = combineObjects(c, pick(c, 0, 2), 'intersect')!;
      // O de baixo some; o resultado fica no lugar do de cima (acima do não selecionado).
      expect(edit.content.elements).toHaveLength(2);
      expect(edit.content.elements[0]).toBe(unrelated);
      const result = edit.content.elements[1]!;
      expect(result.drawingObject).toBe(true);
      expect(boxOf(result).minX).toBe(200);
      expect(boxOf(result).minY).toBeCloseTo(120, 5);
      expect(boxOf(result).maxX).toBe(300);
      expect(boxOf(result).maxY).toBe(200);
      expect(result.shape.edges.every((e) => sameStroke(e.stroke, MAGENTA))).toBe(true);
      const colors = new Set(result.shape.edges.flatMap((e) => [e.left?.color, e.right?.color]).filter(Boolean));
      expect([...colors]).toEqual(['#0000ff']);
      expect(edit.selection!.groups).toEqual([1]);
      // Sem área comum: todos os selecionados somem, nada fica selecionado.
      const apart = two(A(), object(oval({ left: 330, top: 220, right: 500, bottom: 350 })));
      const gone = combineObjects(apart, pick(apart, 0, 1), 'intersect')!;
      expect(gone.content.elements).toHaveLength(0);
      expect(gone.selection).toBeNull();
      // De cima sem traço: o resultado também fica sem traço.
      const bare = two(A(), object(oval(OVAL, BLUE, null)));
      const nostroke = combineObjects(bare, pick(bare, 0, 1), 'intersect')!;
      expect(strokesOf(nostroke.content.elements[0]!.shape).every((t) => t === null)).toBe(true);
      // Três objetos: a área comum aos três.
      const three = content(emptyShape(), [A(), object(rect(150, 170, 250, 300, GREEN)), B()]);
      const all = combineObjects(three, pick(three, 0, 1, 2), 'intersect')!;
      expect(boxOf(all.content.elements[0]!)).toEqual({ minX: 200, minY: 170, maxX: 250, maxY: 200 });
    });

    it('punch: o de cima some e tira a sua área de cada um; arestas novas sem traço, as do objeto com o traço dele; coberto some; não tocado fica; os que sobram selecionados no mesmo lugar', () => {
      const a = object(rect(100, 100, 300, 200, RED, GREEN3));
      const untouched = object(rect(430, 300, 520, 380, GREEN));
      const covered = object(rect(240, 170, 300, 220, GREEN));
      const b = object(oval(OVAL, BLUE, MAGENTA));
      const c = content(emptyShape(), [a, untouched, covered, b]);
      const snapshot = JSON.stringify(c);
      const edit = combineObjects(c, pick(c, 0, 1, 2, 3), 'punch')!;
      // O de cima e o coberto saem; o não tocado é o mesmo objeto; a ordem se mantém.
      expect(edit.content.elements).toHaveLength(2);
      const [punched, kept] = edit.content.elements as [GroupElement, GroupElement];
      expect(kept).toBe(untouched);
      expect(punched.drawingObject).toBe(true);
      expect(boxOf(punched)).toEqual({ minX: 100, minY: 100, maxX: 300, maxY: 200 });
      // O oval tirou um pedaço: faltam os pontos de dentro dele e existem arestas sem traço (as do contorno do de cima).
      expect(fillAt(punched.shape, [250, 150])).toBeNull();
      expect(fillAt(punched.shape, [150, 150])).toEqual(RED);
      expect(punched.shape.edges.some((e) => e.stroke === null)).toBe(true);
      expect(punched.shape.edges.filter((e) => e.stroke).every((e) => sameStroke(e.stroke, GREEN3))).toBe(true);
      expect(edit.selection!.groups).toEqual([0, 1]);
      expect(JSON.stringify(c)).toBe(snapshot);
    });

    it('crop: o de cima some; cada um fica com a parte dentro dele; arestas do contorno do de cima sem traço; não tocado some', () => {
      const a = object(rect(100, 100, 300, 200, RED, GREEN3));
      const untouched = object(rect(430, 300, 520, 380, GREEN));
      const b = object(oval(OVAL, BLUE, MAGENTA));
      const c = content(emptyShape(), [a, untouched, b]);
      const edit = combineObjects(c, pick(c, 0, 1, 2), 'crop')!;
      expect(edit.content.elements).toHaveLength(1);
      const cropped = edit.content.elements[0]!;
      expect(cropped.drawingObject).toBe(true);
      expect(boxOf(cropped)).toEqual({ minX: 200, minY: 120, maxX: 300, maxY: 200 });
      expect(fillAt(cropped.shape, [250, 150])).toEqual(RED);
      expect(fillAt(cropped.shape, [150, 150])).toBeNull();
      // O contorno do oval ficou sem traço; os lados do retângulo mantêm o dele (3 px verde).
      expect(cropped.shape.edges.filter((e) => e.stroke).every((e) => sameStroke(e.stroke, GREEN3))).toBe(true);
      expect(cropped.shape.edges.some((e) => e.stroke === null)).toBe(true);
      expect(edit.selection!.groups).toEqual([0]);
    });

    it('de cima sem preenchimento (uma linha): região vazia — Punch não tira nada, Crop apaga os de baixo, Intersect apaga todos', () => {
      const lineOnly = object({ edges: [{ seg: { a: [150, 150], c: [250, 150], b: [350, 150], line: true }, left: null, right: null, stroke: MAGENTA }] });
      const c = two(A(), lineOnly);
      const punch = combineObjects(c, pick(c, 0, 1), 'punch')!;
      expect(punch.content.elements).toHaveLength(1);
      expect(punch.content.elements[0]!.shape).toEqual(c.elements[0]!.shape);
      expect(combineObjects(c, pick(c, 0, 1), 'crop')!.content.elements).toHaveLength(0);
      expect(combineObjects(c, pick(c, 0, 1), 'intersect')!.content.elements).toHaveLength(0);
    });

    it('intersect, punch e crop com forma solta e grupo selecionados: os dois ficam de fora; o solto continua selecionado (levantado), o grupo sai da seleção', () => {
      const loose = rect(50, 250, 90, 300, GREEN);
      const yellow = group(rect(450, 10, 500, 60, { color: '#ffff00' }));
      const c = content(loose, [yellow, A(), B()]);
      const sel: FrameSelection = { lifted: selectAll(loose), groups: [0, 1, 2] };
      for (const cmd of ['intersect', 'punch', 'crop'] as const) {
        const edit = combineObjects(c, sel, cmd)!;
        expect(edit.content.shape, cmd).toBe(c.shape);
        expect(edit.content.elements[0], cmd).toBe(yellow);
        expect(edit.selection!.lifted, cmd).toBe(sel.lifted);
        const survivors = edit.selection!.groups;
        expect(survivors.every((i) => edit.content.elements[i]!.drawingObject), cmd).toBe(true);
        expect(survivors.includes(0), cmd).toBe(false);
      }
      // Sem sobrar objeto, mas com parte solta: ela continua selecionada.
      const apart = content(loose, [A(), object(oval({ left: 330, top: 220, right: 500, bottom: 350 }))]);
      const gone = combineObjects(apart, { lifted: selectAll(loose), groups: [0, 1] }, 'intersect')!;
      expect(gone.selection!.groups).toEqual([]);
      expect(gone.selection!.lifted.floating.edges.length).toBeGreaterThan(0);
    });
  });

  describe('combineEnabled', () => {
    const loose = rect(30, 250, 130, 350, GREEN);
    const g = group(rect(430, 40, 530, 140, { color: '#ffff00' }));
    const [d1, d2] = [A(), B()];
    const c = content(loose, [g, d1, d2]);
    const none = { union: false, intersect: false, punch: false, crop: false };
    const unionOnly = { union: true, intersect: false, punch: false, crop: false };
    const all = { union: true, intersect: true, punch: true, crop: true };
    const sel = (withLoose: boolean, ...groups: number[]): FrameSelection => ({ lifted: withLoose ? selectAll(loose) : lift(loose, noParts()), groups });

    it('combineEnabled: a tabela, sem seleção tudo false', () => {
      expect(combineEnabled(c, null)).toEqual(none);
      expect(combineEnabled(c, sel(false))).toEqual(none);
      expect(combineEnabled(c, sel(false, 1))).toEqual(unionOnly);
      expect(combineEnabled(c, sel(false, 1, 2))).toEqual(all);
      expect(combineEnabled(c, sel(true))).toEqual(unionOnly);
      expect(combineEnabled(c, sel(true, 1))).toEqual(unionOnly);
      expect(combineEnabled(c, sel(false, 0, 1))).toEqual(unionOnly);
      expect(combineEnabled(c, sel(false, 0))).toEqual(none);
      expect(combineEnabled(c, sel(true, 0))).toEqual(unionOnly);
      expect(combineEnabled(c, sel(true, 1, 2))).toEqual(all);
      expect(combineEnabled(c, sel(false, 0, 1, 2))).toEqual(all);
      expect(COMBINE_COMMANDS).toEqual(['union', 'intersect', 'punch', 'crop']);
    });

    it('combineObjects devolve null quando o comando está desabilitado', () => {
      for (const cmd of ['intersect', 'punch', 'crop'] as const) expect(combineObjects(c, sel(false, 1), cmd), cmd).toBeNull();
      expect(combineObjects(c, sel(false, 0), 'union')).toBeNull();
      expect(combineObjects(c, null, 'crop')).toBeNull();
    });
  });

  describe('desfazer', () => {
    interface Snapshot {
      content: FrameContent;
      sel: FrameSelection | null;
    }

    it('Union, Intersect, Punch e Crop: um passo cada; undo devolve os objetos e a seleção de antes; comando que devolve null não grava passo', () => {
      const c = content(emptyShape(), [A(), B()]);
      const before = pick(c, 0, 1);
      for (const cmd of COMBINE_COMMANDS as readonly CombineCommand[]) {
        const edit = combineObjects(c, before, cmd);
        expect(edit, cmd).not.toBeNull();
        // O App grava antes de mudar: o passo guarda o conteúdo e a seleção de antes.
        const history = record(emptyHistory<Snapshot>(), { content: c, sel: before });
        const back = undo(history, { content: edit!.content, sel: edit!.selection })!;
        expect(back.present.content, cmd).toBe(c);
        expect(back.present.sel, cmd).toBe(before);
        expect(back.history.past, cmd).toHaveLength(0);
      }
      // Union de um objeto só devolve null: nenhum passo.
      let history = emptyHistory<Snapshot>();
      const one = pick(c, 0);
      const nothing = combineObjects(c, one, 'union');
      if (nothing) history = record(history, { content: c, sel: one });
      expect(nothing).toBeNull();
      expect(history.past).toHaveLength(0);
    });
  });
});

describe('Pintar e apagar sem entrar', () => {
  const GREEN = { color: '#00ff00' };
  const MAGENTA4 = { color: '#ff00ff', thickness: 4 };
  const TIP = { mode: 'normal', tip: { kind: 'round', size: 20 } } as const;

  it('edge setObjectShape: forma sem arestas tira o objeto e os de cima descem um índice', () => {
    const [a, b, c] = [object(rect(0, 0, 10, 10)), object(rect(20, 0, 30, 10)), group(rect(40, 0, 50, 10))];
    const before = content(emptyShape(), [a, b, c]);
    const next = setObjectShape(before, 1, rect(20, 0, 60, 10, BLUE));
    expect(next.elements).toHaveLength(3);
    expect(next.elements[0]).toBe(a);
    expect(next.elements[1]).toMatchObject({ drawingObject: true });
    expect(next.elements[1]!.shape).toEqual(rect(20, 0, 60, 10, BLUE));
    expect(next.elements[2]).toBe(c);
    const removed = setObjectShape(before, 1, emptyShape());
    expect(removed.elements).toEqual([a, c]);
    expect(removed.elements[1]).toBe(c);
    expect(before.elements).toHaveLength(3);
  });

  it('edge paintContent: num Drawing Object pinta a forma dele (painted); num grupo comum blocked; fora de tudo pinta o solto; mesma cor → changed false', () => {
    const loose = rect(50, 250, 150, 350, BLUE);
    const obj = object(rect(100, 100, 300, 200));
    const grp = group(rect(400, 100, 500, 200));
    const c = content(loose, [obj, grp]);
    const bucket = (fill: { color: string }) => (s: Shape) => paintBucket(s, [150, 150], fill);
    // Sobre o objeto: pinta a forma dele e grava com setObjectShape; o solto e o grupo não mudam.
    const onObject = paintContent(c, [150, 150], 3, (s) => paintBucket(s, [150, 150], GREEN));
    expect(onObject.kind).toBe('painted');
    if (onObject.kind !== 'painted') return;
    expect(onObject.changed).toBe(true);
    expect(onObject.content.shape).toBe(loose);
    expect(onObject.content.elements[1]).toBe(grp);
    expect(onObject.content.elements[0]).toMatchObject({ drawingObject: true });
    expect(fillAt(onObject.content.elements[0]!.shape, [150, 150])).toEqual(GREEN);
    expect(fillAt(obj.shape, [150, 150])).toEqual(RED);
    // Mesma cor: o balde devolve a mesma forma, nada muda.
    const same = paintContent(c, [150, 150], 3, bucket(RED));
    expect(same).toMatchObject({ kind: 'painted', changed: false });
    // Num grupo comum: ninguém pinta (nem o solto escondido embaixo).
    expect(paintContent(c, [450, 150], 3, (s) => paintBucket(s, [450, 150], GREEN))).toEqual({ kind: 'blocked' });
    // Fora de tudo (sem elementos ali): pinta o desenho solto.
    const onLoose = paintContent(c, [100, 300], 3, (s) => paintBucket(s, [100, 300], GREEN));
    expect(onLoose.kind === 'painted' && fillAt(onLoose.content.shape, [100, 300])).toEqual(GREEN);
    expect(onLoose.kind === 'painted' && onLoose.content.elements).toBe(c.elements);
    // Nada sob o ponto: a camada de baixo pode tentar.
    expect(paintContent(c, [10, 10], 3, (s) => paintBucket(s, [10, 10], GREEN))).toEqual({ kind: 'none' });
    // O Ink Bottle no objeto: os quatro lados do retângulo trocam de traço.
    const ink = paintContent(c, [150, 150], 3, (s) => inkBottle(s, [150, 150], MAGENTA4, 3));
    expect(ink.kind === 'painted' && ink.content.elements[0]!.shape.edges.every((e) => sameStroke(e.stroke, MAGENTA4))).toBe(true);
    // Um objeto que não aceitou (clique na tolerância do traço, fora da região): blocked.
    expect(paintContent(c, [302, 150], 3, (s) => paintBucket(s, [302, 150], GREEN))).toEqual({ kind: 'blocked' });
  });

  it('edge eraseContent: apaga o solto e cada Drawing Object, objeto vazio some, grupo comum intacto, seleção só com a parte solta que sobrou; nada apagado → null', () => {
    const loose = rect(50, 100, 350, 200, BLUE);
    const obj = object(rect(100, 100, 300, 200));
    const tiny = object(rect(150, 145, 170, 155));
    const grp = group(rect(100, 100, 300, 200));
    const c = content(loose, [obj, tiny, grp]);
    const snapshot = JSON.stringify(c);
    const edit = eraseContent(c, null, [[120, 150], [320, 150]], TIP, 1)!;
    expect(edit).not.toBeNull();
    expect(edit.content.shape).not.toBe(loose);
    expect(fillAt(edit.content.shape, [200, 150])).toBeNull();
    // O objeto continua Drawing Object, cortado em duas regiões; o pequeno, coberto, some; o grupo fica o mesmo.
    expect(edit.content.elements).toHaveLength(2);
    expect(edit.content.elements[0]).toMatchObject({ drawingObject: true });
    expect(edit.content.elements[0]!.shape.edges.length).toBeGreaterThan(4);
    expect(fillAt(edit.content.elements[0]!.shape, [200, 150])).toBeNull();
    expect(fillAt(edit.content.elements[0]!.shape, [105, 105])).toEqual(RED);
    expect(edit.content.elements[1]).toBe(grp);
    expect(edit.selection).toBeNull();
    expect(JSON.stringify(c)).toBe(snapshot);
    // Só o objeto atingido: o solto continua o mesmo objeto.
    const onlyObject = eraseContent(content(emptyShape(), [obj]), null, [[150, 150], [250, 150]], TIP, 1)!;
    expect(onlyObject.content.elements).toHaveLength(1);
    // Nada apagado: null.
    expect(eraseContent(c, null, [[400, 300], [450, 300]], TIP, 1)).toBeNull();
    expect(eraseContent(content(emptyShape(), [grp]), null, [[150, 150], [250, 150]], TIP, 1)).toBeNull();
    // A seleção que fica é só a parte solta que sobrou: Erase Selected Fills com a parte solta selecionada.
    const sel: FrameSelection = { lifted: selectAll(loose), groups: [0] };
    const selected = eraseContent(c, sel, [[120, 150], [320, 150]], { mode: 'selectedFills', tip: TIP.tip }, 1)!;
    expect(selected.selection!.groups).toEqual([]);
    expect(selected.selection!.lifted.floating.edges.length).toBeGreaterThan(0);
    // Erase Selected Fills não apaga Drawing Objects.
    expect(selected.content.elements[0]).toBe(obj);
    // Erase Selected Fills sem seleção da parte solta: nada.
    expect(eraseContent(c, groupsOnly(loose, [0]), [[120, 150], [320, 150]], { mode: 'selectedFills', tip: TIP.tip }, 1)).toBeNull();
  });
});

describe('edge Drawing Object transformado e as ferramentas que pintam', () => {
  const GREEN = { color: '#00ff00' };
  const TIP = { mode: 'normal', tip: { kind: 'round', size: 20 } } as const;
  // Escala 2× na horizontal em volta de x = 200: o retângulo 100..300 passa a 0..400 na tela; o conteúdo guardado continua 100..300.
  const wide = scaleAbout([200, 150], 2, 1);
  const stretched = (shape: Shape): GroupElement => ({ ...object(shape), matrix: wide });

  it('edge Paint Bucket, Eraser e Combine Objects num Drawing Object transformado agem na geometria posta e gravam o objeto sem matriz; sem mudança o objeto original (com a matriz) continua', () => {
    const obj = stretched(rect(100, 100, 300, 200));
    const c = content(emptyShape(), [obj]);
    // Paint Bucket: x = 50 só existe depois da escala (o conteúdo guardado vai de 100 a 300).
    const painted = paintContent(c, [50, 150], 3, (s) => paintBucket(s, [50, 150], GREEN));
    expect(painted.kind).toBe('painted');
    if (painted.kind !== 'painted') return;
    expect(painted.changed).toBe(true);
    const out = painted.content.elements[0]!;
    expect('matrix' in out).toBe(false);
    expect(out.drawingObject).toBe(true);
    expect(fillAt(out.shape, [50, 150])).toEqual(GREEN);
    expect(shapeBounds(out.shape)).toMatchObject({ minX: 0, maxX: 400 });
    // Mesma cor: nada muda e o objeto é o original, com a matriz.
    const same = paintContent(c, [50, 150], 3, (s) => paintBucket(s, [50, 150], RED));
    expect(same).toMatchObject({ kind: 'painted', changed: false });
    expect(same.kind === 'painted' && same.content.elements[0]).toBe(obj);
    expect(obj.matrix).toBe(wide);
  });

  it('edge Eraser num Drawing Object transformado: apaga na geometria posta; o que a borracha não toca fica o objeto original', () => {
    const hit = stretched(rect(100, 100, 300, 200));
    const far = { ...stretched(rect(100, 300, 300, 350)) };
    const c = content(emptyShape(), [hit, far]);
    const snapshot = JSON.stringify(c);
    // A passada vai de x = 20 a x = 100 (já fora do conteúdo guardado): só existe na geometria posta.
    const edit = eraseContent(c, null, [[20, 150], [100, 150]], TIP, 1)!;
    expect(edit).not.toBeNull();
    const erased = edit.content.elements[0]!;
    expect('matrix' in erased).toBe(false);
    expect(erased.drawingObject).toBe(true);
    expect(fillAt(erased.shape, [60, 150])).toBeNull();
    expect(fillAt(erased.shape, [200, 150])).toEqual(RED);
    expect(edit.content.elements[1]).toBe(far);
    expect(JSON.stringify(c)).toBe(snapshot);
  });

  it('edge Combine Objects num Drawing Object transformado: os objetos usados entram incorporados e o resultado não tem matriz; um Punch que não toca deixa o objeto original', () => {
    const a = stretched(rect(100, 100, 300, 200));
    const b = object(rect(350, 120, 450, 180, BLUE));
    const c = content(emptyShape(), [a, b]);
    const union = combineObjects(c, groupsOnly(emptyShape(), [0, 1]), 'union')!;
    expect(union.content.elements).toHaveLength(1);
    expect('matrix' in union.content.elements[0]!).toBe(false);
    expect(union.content.elements[0]!.shape).toEqual(mergeShapes(mergeShapes(emptyShape(), bakeElement(a).shape), b.shape));
    // Punch: o de cima (b) não toca o transformado (que vai até x = 400... o de cima começa em 350 e toca). Usa um que não toca.
    const away = object(rect(500, 120, 540, 180, BLUE));
    const punch = combineObjects(content(emptyShape(), [a, away]), groupsOnly(emptyShape(), [0, 1]), 'punch')!;
    expect(punch.content.elements).toHaveLength(1);
    expect(punch.content.elements[0]).toBe(a);
    // Punch que corta: o de baixo sai incorporado (o furo está em x = 350..400, que só existe depois da escala).
    const cut = combineObjects(c, groupsOnly(emptyShape(), [0, 1]), 'punch')!;
    const remaining = cut.content.elements[0]!;
    expect('matrix' in remaining).toBe(false);
    expect(fillAt(remaining.shape, [380, 150])).toBeNull();
    expect(fillAt(remaining.shape, [300, 150])).toEqual(RED);
    // Intersect: a área comum, geometria posta.
    const both = combineObjects(c, groupsOnly(emptyShape(), [0, 1]), 'intersect')!;
    expect(both.content.elements[0]).toMatchObject({ drawingObject: true });
    expect('matrix' in both.content.elements[0]!).toBe(false);
  });
});

describe('onde entra um segmento da Pen', () => {
  it('penSegmentPlace: desligado → solto (também com objeto no caminho); ligado → o objeto do caminho ou um novo (primeiro segmento, primeiro da continuação, primeiro depois de ligar pelo botão)', () => {
    // O botão das Options desligou no meio do caminho: os segmentos seguintes saem soltos, mesmo com objeto (dobj-ui-btn-pen-on-off).
    expect(penSegmentPlace(undefined, false)).toEqual({ kind: 'loose' });
    expect(penSegmentPlace(3, false)).toEqual({ kind: 'loose' });
    expect(penSegmentPlace(0, false)).toEqual({ kind: 'loose' });
    // Ligado: o Drawing Object do caminho, ou um novo quando o caminho ainda não tem (primeiro segmento, primeiro da continuação e o
    // primeiro depois de ligar pelo botão no meio de um caminho solto: dobj-ui-btn-pen-off-on).
    expect(penSegmentPlace(3, true)).toEqual({ kind: 'object', index: 3 });
    expect(penSegmentPlace(0, true)).toEqual({ kind: 'object', index: 0 });
    expect(penSegmentPlace(undefined, true)).toEqual({ kind: 'newObject' });
  });
});

describe('qual painel o Properties mostra', () => {
  const box = { minX: 60, minY: 60, maxX: 450, maxY: 320 };
  const paint = { fill: null, stroke: null };
  const shape = { kind: 'shape', box, paint } as const;
  const drawingObject = { kind: 'drawingObject', box, paint } as const;
  const groupTarget = { kind: 'group', box } as const;

  it('propertiesPanel: a seleção vence a ferramenta de desenho (grupo, forma, Drawing Object com a Rectangle ativa); sem seleção, tool em PROPERTIES_TOOLS e document fora; com a Subselection a seleção também vence', () => {
    for (const tool of ['rectangle', 'oval', 'pen', 'brush', 'selection'] as const) {
      expect(propertiesPanel(groupTarget, tool), `grupo com ${tool}`).toBe('group');
      expect(propertiesPanel(shape, tool), `forma com ${tool}`).toBe('shape');
      expect(propertiesPanel(drawingObject, tool), `objeto com ${tool}`).toBe('drawingObject');
    }
    // Sem seleção: o painel da ferramenta, ou o do documento (a Selection e as ferramentas sem painel próprio).
    for (const tool of PROPERTIES_TOOLS) expect(propertiesPanel(null, tool), tool).toBe('tool');
    for (const tool of ['selection', 'lasso', 'freeTransform', 'eraser', 'hand', 'zoom'] as const) expect(propertiesPanel(null, tool), tool).toBe('document');
    // A Subselection guarda a seleção sem destaque, mas o Properties a mostra; sem seleção, o painel do documento.
    expect(propertiesPanel(groupTarget, 'subselection')).toBe('group');
    expect(propertiesPanel(shape, 'subselection')).toBe('shape');
    expect(propertiesPanel(drawingObject, 'subselection')).toBe('drawingObject');
    expect(propertiesPanel(null, 'subselection')).toBe('document');
  });

  it('propertiesPanel: a Text sem nada escolhido mostra o painel dela (textTool); com seleção a seleção vence; o quadro vence tudo', () => {
    expect(propertiesPanel(null, 'text')).toBe('textTool');
    expect(propertiesPanel(groupTarget, 'text')).toBe('group');
    expect(propertiesPanel(null, 'text', true)).toBe('frame');
  });
});

describe('eraseOnLayers', () => {
  const TIP = { mode: 'normal', tip: { kind: 'round', size: 20 } } as const;
  const SWEEP: [number, number][] = [[120, 150], [320, 150]];
  /** Três camadas com um retângulo no mesmo lugar (a passada pega as três). */
  const three = (): Doc => {
    const base = createDocument();
    const l = base.timelines[0]!.layers[0]!;
    let doc: Doc = { ...base, timelines: [{ ...base.timelines[0]!, layers: [{ ...l, id: 'a', name: 'A' }, { ...l, id: 'b', name: 'B' }, { ...l, id: 'c', name: 'C' }] }] };
    doc = setFrameContent(doc, 0, 0, content(rect(100, 100, 300, 200), []));
    doc = setFrameContent(doc, 1, 0, content(rect(100, 100, 300, 200, BLUE), []));
    return setFrameContent(doc, 2, 0, content(rect(100, 100, 300, 200), []));
  };
  const withFlags = (doc: Doc, layer: number, flags: { locked?: boolean; visible?: boolean }): Doc => ({
    ...doc,
    timelines: [{ ...doc.timelines[0]!, layers: doc.timelines[0]!.layers.map((l, i) => (i === layer ? { ...l, ...flags } : l)) }],
  });

  it('eraseOnLayers apaga em toda camada visível e destravada e mantém a seleção na camada dela', () => {
    const doc = three();
    const all = eraseOnLayers(doc, 0, null, SWEEP, TIP, 1)!;
    expect(all.changes.map((c) => c.layer)).toEqual([0, 1, 2]);
    for (const c of all.changes) expect(fillAt(c.content.shape, [200, 150])).toBeNull();
    expect(all.selection).toBeNull();
    // Escondida e travada ficam como estão (a passada não as toca).
    expect(eraseOnLayers(withFlags(doc, 1, { locked: true }), 0, null, SWEEP, TIP, 1)!.changes.map((c) => c.layer)).toEqual([0, 2]);
    expect(eraseOnLayers(withFlags(doc, 1, { visible: false }), 0, null, SWEEP, TIP, 1)!.changes.map((c) => c.layer)).toEqual([0, 2]);
    // Só as camadas que mudaram entram: aqui a passada só encosta no retângulo de baixo.
    const mixed = setFrameContent(doc, 0, 0, content(rect(400, 300, 440, 340), []));
    expect(eraseOnLayers(mixed, 0, null, SWEEP, TIP, 1)!.changes.map((c) => c.layer)).toEqual([1, 2]);
    // Nada apagado: null (sem passo de Desfazer).
    expect(eraseOnLayers(doc, 0, null, [[500, 300], [540, 300]], TIP, 1)).toBeNull();
    expect(eraseOnLayers(withFlags(withFlags(doc, 0, { locked: true }), 1, { visible: false }), 0, null, [[500, 300], [540, 300]], TIP, 1)).toBeNull();
    // Quadro sem keyframe: nenhuma camada.
    expect(eraseOnLayers(doc, 5, null, SWEEP, TIP, 1)).toBeNull();

    // A seleção da camada 2 fica na camada dela: o que sobrou do selecionado; outra camada atingida não a solta.
    const placed = { layer: 2, frame: 0, lifted: selectAll(frameContentAt(doc, 2, 0)!.shape) };
    const kept = eraseOnLayers(doc, 0, placed, SWEEP, TIP, 1)!;
    expect(kept.changes.map((c) => c.layer)).toEqual([0, 1, 2]);
    // Erase Selected Fills: só a camada da seleção muda, e a seleção fica nela com o que sobrou.
    const selectedOnly = eraseOnLayers(doc, 0, placed, SWEEP, { mode: 'selectedFills', tip: TIP.tip }, 1)!;
    expect(selectedOnly.changes.map((c) => c.layer)).toEqual([2]);
    expect(selectedOnly.selection).toMatchObject({ layer: 2, frame: 0 });
    expect(selectedOnly.selection!.lifted.floating.edges.length).toBeGreaterThan(0);
    // A passada que não toca a camada da seleção deixa a mesma seleção.
    const away = setFrameContent(doc, 2, 0, content(rect(400, 300, 440, 340), []));
    const awayPlaced = { layer: 2, frame: 0, lifted: selectAll(frameContentAt(away, 2, 0)!.shape) };
    const untouched = eraseOnLayers(away, 0, awayPlaced, SWEEP, TIP, 1)!;
    expect(untouched.changes.map((c) => c.layer)).toEqual([0, 1]);
    expect(untouched.selection).toBe(awayPlaced);
    // Não muta o documento.
    expect(fillAt(frameContentAt(doc, 0, 0)!.shape, [200, 150])).toEqual(RED);
  });
});

describe('Properties com quadro selecionado', () => {
  const box = { minX: 60, minY: 60, maxX: 450, maxY: 320 };
  const shape = { kind: 'shape', box, paint: { fill: null, stroke: null } } as const;

  it('propertiesPanel: quadro selecionado pela Timeline mostra Frame acima da seleção e da ferramenta', () => {
    for (const tool of ['selection', 'rectangle', 'pen', 'hand', 'subselection'] as const) {
      expect(propertiesPanel(null, tool, true), tool).toBe('frame');
      expect(propertiesPanel(shape, tool, true), tool).toBe('frame');
      expect(propertiesPanel(shape, tool, false), tool).not.toBe('frame');
    }
  });
});

const TWO_RECTS = [['rect', [100, 100, 300, 250], '#ff0000', '#000000'], ['layer'], ['rect', [200, 150, 400, 300], '#00ff00', '#000000']];
const twoLayerSelection = () => {
  const { doc } = buildFrameScene(TWO_RECTS);
  const sel = marqueeOnLayers(doc, 0, { left: 150, top: 50, right: 350, bottom: 280 }, null).selection!;
  return { doc, sel };
};

describe('seleção de várias camadas', () => {
  it('eraseOnLayers mantém as outras partes da seleção e stagePropertiesTarget mostra Shape com a caixa de tudo', () => {
    const { doc, sel } = twoLayerSelection();
    // A varredura passa só pela Layer 1 (índice 1), fora da parte da Layer 2 (R2 começa em y 150): a parte da Layer 1 perde o que foi apagado, a outra continua.
    const erased = eraseMulti(doc, 0, sel, [[160, 105], [190, 140]], ERASER_DEFAULTS, 1);
    expect(erased).not.toBeNull();
    expect(erased!.changes.map((c) => c.layer)).toEqual([1]);
    expect(stageParts(erased!.selection).map((p) => p.layer)).toContain(0);
    expect(partOn(erased!.selection, 0, 0)!.lifted).toBe(partOn(sel, 0, 0)!.lifted);
    // Properties: Shape, caixa das duas partes e preenchimentos diferentes → "mixed".
    const target = stagePropertiesTarget(doc, sel)!;
    expect(target.kind).toBe('shape');
    expect(target.kind === 'shape' && target.paint.fill).toBe('mixed');
    expect(stageElementCount(sel)).toBe(2);
    expect(target.box.minX).toBeLessThan(160);
    expect(target.box.maxX).toBeGreaterThan(340);
  });
});

describe('stagePropertiesTarget com grupos em várias camadas', () => {
  it('stagePropertiesTarget: grupos comuns em camadas diferentes mostram Group com a caixa de todos', () => {
    const { doc } = buildFrameScene([
      ['oval', [330, 40, 430, 120], '#0000ff', '#000000'], ['selectall'], ['group'], ['deselect'],
      ['layer'],
      ['oval', [40, 280, 140, 360], '#ffcc00', '#000000'], ['selectall'], ['group'], ['deselect'],
    ]);
    const sel = selectAllOnLayers(doc, 0).selection!;
    expect(stageParts(sel)).toHaveLength(2);
    const target = stagePropertiesTarget(doc, sel)!;
    expect(target.kind).toBe('group');
    expect(target.box).toEqual(stageSelectionBox(doc, sel));
  });
});

describe('Delete Envelope', () => {
  const before = rect(50, 50, 250, 150, RED, null);
  const bent = rect(50, 20, 290, 150, RED, null);
  const enveloped = (extra: Partial<GroupElement> = {}): GroupElement => ({ ...object(bent), beforeEnvelope: { shape: before, elements: [] }, ...extra });
  const pick = (c: FrameContent, ...picked: number[]): FrameSelection => groupsOnly(c.shape, picked);

  it('deleteEnvelopeEnabled: só com a Selection e um Drawing Object com beforeEnvelope', () => {
    const c = content(emptyShape(), [enveloped(), object(before), group(before)]);
    expect(deleteEnvelopeEnabled(c, pick(c, 0), 'selection')).toBe(true);
    expect(deleteEnvelopeEnabled(c, pick(c, 0, 1), 'selection')).toBe(true);
    expect(deleteEnvelopeEnabled(c, pick(c, 0), 'freeTransform')).toBe(false);
    expect(deleteEnvelopeEnabled(c, pick(c, 1), 'selection')).toBe(false);
    expect(deleteEnvelopeEnabled(c, pick(c, 2), 'selection')).toBe(false);
    expect(deleteEnvelopeEnabled(c, null, 'selection')).toBe(false);
  });

  it('deleteEnvelopeOnFrame: devolve o conteúdo guardado com a matriz atual, sem pivô, seleção vazia; desabilitado = null', () => {
    const e = enveloped({ matrix: scaleAbout([0, 0], 2, 2), pivot: [1, 2] });
    const c = content(emptyShape(), [e, group(before)]);
    const edit = deleteEnvelopeOnFrame(c, pick(c, 0), 'selection')!;
    const out = edit.content.elements[0]!;
    expect(out.shape).toBe(before);
    expect(out.matrix).toEqual(scaleAbout([0, 0], 2, 2));
    expect(out.drawingObject).toBe(true);
    expect(Object.hasOwn(out, 'beforeEnvelope')).toBe(false);
    expect(Object.hasOwn(out, 'pivot')).toBe(false);
    expect(edit.selection).toBeNull();
    expect(edit.content.elements[1]).toBe(c.elements[1]);
    // Depois do próprio Delete o item não habilita mais.
    expect(deleteEnvelopeEnabled(edit.content, pick(edit.content, 0), 'selection')).toBe(false);
    expect(deleteEnvelopeOnFrame(c, pick(c, 0), 'freeTransform')).toBeNull();
    expect(deleteEnvelopeOnFrame(c, pick(c, 1), 'selection')).toBeNull();
    expect(deleteEnvelopeOnFrame(c, null, 'selection')).toBeNull();
  });
});

describe('propertiesPanel com tela', () => {
  it('propertiesPanel: frame > alvo > tela > ferramenta de texto > documento', () => {
    expect(propertiesPanel(null, 'selection', false, true)).toBe('screen');
    expect(propertiesPanel(null, 'text', false, true)).toBe('screen');
    expect(propertiesPanel(null, 'selection', true, true)).toBe('frame');
    expect(propertiesPanel(null, 'selection', false, false)).toBe('document');
  });
});

describe('Combine Objects com a seleção em várias camadas', () => {
  const stacked = (...layers: FrameContent[]): Doc => {
    const base = buildFrameScene(layers.slice(1).map(() => ['layer'])).doc;
    return layers.reduce((d, c, i) => setFrameContent(d, i, 0, c), base);
  };
  const picked = (doc: Doc) => selectAllOnLayers(doc, 0).selection!;
  const red = () => object(rect(100, 100, 200, 200, RED, null));
  const blue = () => object(rect(150, 150, 250, 250, BLUE, null));
  const at = (doc: Doc, i: number) => frameContentAt(doc, i, 0)!;

  it('combineStageEnabled: soma os Drawing Objects de todas as camadas; só grupos desabilita', () => {
    const two = stacked(content(emptyShape(), [red()]), content(emptyShape(), [blue()]));
    expect(combineStageEnabled(two, picked(two))).toEqual({ union: true, intersect: true, punch: true, crop: true });
    const groups = stacked(content(emptyShape(), [group(rect(0, 0, 10, 10))]), content(emptyShape(), [group(rect(20, 0, 30, 10))]));
    expect(combineStageEnabled(groups, picked(groups))).toEqual({ union: false, intersect: false, punch: false, crop: false });
  });

  it('combineStageObjects Union: nasce na camada mais de cima com forma solta ou Drawing Object, por cima da pilha; grupos ficam e saem da seleção', () => {
    const g = group(rect(0, 0, 10, 10));
    const doc = stacked(content(emptyShape(), [g]), content(emptyShape(), [red()]), content(rect(300, 300, 350, 350, BLUE, null)));
    const edit = combineStageObjects(doc, picked(doc), 'union')!;
    expect(at(edit.doc, 0).elements).toEqual([g]);
    expect(at(edit.doc, 1).elements).toHaveLength(1);
    expect(at(edit.doc, 2).shape.edges).toHaveLength(0);
    expect(stageParts(edit.selection).map((p) => p.layer)).toEqual([1]);
    expect(edit.current).toBe(2);
  });

  it('combineStageObjects Punch e Crop: só o de cima de todos some e cada um dos outros fica na própria camada', () => {
    const doc = stacked(content(emptyShape(), [red()]), content(emptyShape(), [blue()]), content(emptyShape(), [object(rect(90, 90, 170, 170, BLUE, null))]));
    for (const cmd of ['punch', 'crop'] as const) {
      const edit = combineStageObjects(doc, picked(doc), cmd)!;
      expect([0, 1, 2].map((i) => at(edit.doc, i).elements.length)).toEqual([0, 1, 1]);
      expect(stageParts(edit.selection).map((p) => p.layer)).toEqual([1, 2]);
      expect(edit.current).toBeNull();
    }
  });

  it('combineStageObjects Intersect sem área comum: tudo some, seleção vazia e camada com quadro-chave vazio', () => {
    const doc = stacked(content(emptyShape(), [red()]), content(emptyShape(), [object(rect(400, 100, 450, 150, BLUE, null))]));
    const edit = combineStageObjects(doc, picked(doc), 'intersect')!;
    expect(edit.selection).toBeNull();
    for (const i of [0, 1]) expect(at(edit.doc, i)).toEqual({ shape: at(edit.doc, i).shape, elements: [] });
  });
});

describe('Combine Objects com vários keyframes', () => {
  // Três Drawing Objects que se cruzam, um por keyframe de uma camada.
  const THREE: unknown[][] = [
    ['on'], ['rect', [100, 100, 200, 200], '#ff0000', null], ['off'],
    ['keyframe', 2], ['selectall'], ['delete'], ['on'], ['rect', [150, 120, 260, 220], '#00ff00', null], ['off'],
    ['keyframe', 3], ['selectall'], ['delete'], ['on'], ['rect', [180, 80, 240, 240], '#0000ff', null], ['off'],
    ['frame', 1],
  ];
  const at = (doc: Doc, frame: number) => frameContentAt(doc, 0, frame)!.elements;
  const boxes = (doc: Doc) => [0, 1, 2].map((f) => at(doc, f).map((e) => { const b = groupBounds(e)!; return [b.minX, b.minY, b.maxX, b.maxY]; }));

  it('na mesma camada o keyframe mais tarde fica por cima e o quadro atual não conta', () => {
    for (const cursor of [0, 2]) {
      const { doc, sel } = multiFrameScene(THREE, cursor);
      const edit = combineStageObjects(doc, sel, 'intersect')!;
      expect(boxes(edit.doc).flat()).toEqual([[180, 120, 200, 200]]);
      expect(at(edit.doc, 2)).toHaveLength(1);
    }
  });
  it('Union nasce no keyframe do objeto de cima e os outros ficam vazios', () => {
    const { doc, sel } = multiFrameScene(THREE);
    const edit = combineStageObjects(doc, sel, 'union')!;
    expect(boxes(edit.doc)).toEqual([[], [], [[100, 80, 260, 240]]]);
  });
  it('Punch e Crop tiram só o objeto de cima e cada um fica no próprio keyframe', () => {
    const { doc, sel } = multiFrameScene(THREE);
    for (const cmd of ['punch', 'crop'] as const) {
      const edit = combineStageObjects(doc, sel, cmd)!;
      expect(boxes(edit.doc).map((b) => b.length), cmd).toEqual([1, 1, 0]);
    }
  });
});
